import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import {
  decodeKeyOrSigBytes,
  formatLicensePayload,
  verifyEd25519Signature,
  verifySignedCertificate,
} from '../services/ed25519';
import {
  generateLocalEd25519Credentials,
  generateLocalEd25519CredentialsWebCrypto,
  verifyKeyPairCompatibility,
} from '../services/ed25519Keygen';
import {
  LicensingService,
  resetWebGuardForTests,
  setWebGuardIdentityForTests,
} from '../services/licensing';
import { createWorkerHandler } from '../../worker/index';
import { signEd25519Base64 } from '../../worker/crypto';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  WorkerEnv,
} from '../../worker/types';

/**
 * Real SQLite-backed Cloudflare D1 adapter powered by sql.js.
 * Executes actual SQL migrations, PRIMARY KEYs, ON CONFLICT DO UPDATE/NOTHING,
 * CHECK constraints, and atomic batch() transactions.
 */
function createSqlJsD1Adapter(sqlDb: SqlJsDatabase): D1Database {
  const bindStatement = (query: string, boundValues: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]): D1PreparedStatement {
      return bindStatement(query, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqlDb.prepare(query);
      try {
        if (boundValues.length > 0) {
          stmt.bind(boundValues as any);
        }
        if (!stmt.step()) return null;
        const row = stmt.getAsObject() as Record<string, unknown>;
        if (colName) {
          return (row[colName] as T) ?? null;
        }
        return row as T;
      } finally {
        stmt.free();
      }
    },
    async run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      const stmt = sqlDb.prepare(query);
      try {
        if (boundValues.length > 0) {
          stmt.bind(boundValues as any);
        }
        stmt.step();
        const changes = sqlDb.getRowsModified();
        return { success: true, meta: { changes } };
      } finally {
        stmt.free();
      }
    },
    async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      const stmt = sqlDb.prepare(query);
      const rows: T[] = [];
      try {
        if (boundValues.length > 0) {
          stmt.bind(boundValues as any);
        }
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as T);
        }
        return { success: true, results: rows, meta: { changes: 0 } };
      } finally {
        stmt.free();
      }
    },
  });

  return {
    prepare(query: string): D1PreparedStatement {
      return bindStatement(query);
    },
    async batch<T = Record<string, unknown>>(
      statements: D1PreparedStatement[]
    ): Promise<D1Result<T>[]> {
      sqlDb.run('BEGIN TRANSACTION');
      try {
        const results: D1Result<T>[] = [];
        for (const s of statements) {
          results.push(await s.run<T>());
        }
        sqlDb.run('COMMIT');
        return results;
      } catch (err) {
        try {
          sqlDb.run('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
  };
}

async function runTests() {
  console.log('\n============================================================');
  console.log('☁️  CLOUDFLARE WORKER + D1 + ED25519 LICENSING VERIFICATION');
  console.log('============================================================\n');

  // 1. Initialize real SQLite DB and apply D1 SQL migration 0001_init.sql
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const migrationSql = fs.readFileSync(path.resolve('migrations/0001_init.sql'), 'utf8');
  sqlDb.exec(migrationSql);
  const d1Db = createSqlJsD1Adapter(sqlDb);

  // Generate fresh ephemeral Ed25519 credentials (zero hardcoded secrets)
  const creds = generateLocalEd25519Credentials();
  const allowedOrigin = 'https://activator.alsadiq.test';
  const env: WorkerEnv = {
    DB: d1Db,
    LICENSE_ED25519_PRIVATE_KEY: creds.privateKeyBase64,
    ACTIVATOR_ADMIN_TOKEN: creds.adminToken,
    ALLOWED_ORIGINS: allowedOrigin,
  };

  let nowMs = Date.UTC(2026, 6, 1, 9, 0, 0);
  let workerFetch = createWorkerHandler({ nowProvider: () => nowMs });

  const callWorker = async (
    method: string,
    pathname: string,
    headers: Record<string, string> = {},
    bodyObj?: unknown,
    customFetch = workerFetch
  ) => {
    const req = new Request(`https://alsadiq-license-worker.example.workers.dev${pathname}`, {
      method,
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': headers['cf-connecting-ip'] || '203.0.113.10',
        ...headers,
      },
      ...(bodyObj !== undefined ? { body: JSON.stringify(bodyObj) } : {}),
    });
    const res = await customFetch(req, env);
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, headers: res.headers, body: json };
  };

  // Health check
  const health = await callWorker('GET', '/api/licenses/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);
  assert.equal(health.body.storage, 'cloudflare-d1');
  assert.equal(health.body.privateKeyConfigured, true);
  assert.equal(health.body.adminTokenConfigured, true);
  console.log('✓ [1/8] D1 migration applied & Worker /api/licenses/health ready');

  // 2. Trial start, 7-day expiry, and anti-reinstall hardwareToken tracking
  const deviceA1 = 'ASQ-1111-2222-3333-4444';
  const deviceA2AfterReinstall = 'ASQ-AAAA-BBBB-CCCC-DDDD';
  const hwTokenA = 'HWD-00112233445566778899AABB';

  const syncDay0 = await callWorker('POST', '/api/licenses/trial/sync', {}, {
    deviceId: deviceA1,
    hardwareToken: hwTokenA,
  });
  assert.equal(syncDay0.status, 200);
  assert.equal(syncDay0.body.matchedExisting, false);
  assert.equal(syncDay0.body.expired, false);
  assert.equal(syncDay0.body.daysRemaining, 7);

  // Advance server clock by 8 days
  nowMs += 8 * 24 * 60 * 60 * 1000;

  // Simulate Worker cold-restart with a brand-new handler instance backed by the same D1 DB!
  workerFetch = createWorkerHandler({ nowProvider: () => nowMs });

  const syncReinstallDay8 = await callWorker('POST', '/api/licenses/trial/sync', {}, {
    deviceId: deviceA2AfterReinstall,
    hardwareToken: hwTokenA,
  });
  assert.equal(syncReinstallDay8.status, 200);
  assert.equal(syncReinstallDay8.body.matchedExisting, true, 'Hardware anchor matches after reinstall');
  assert.equal(syncReinstallDay8.body.expired, true, 'Reinstall does NOT grant another 7-day trial');
  assert.equal(syncReinstallDay8.body.daysRemaining, 0);
  assert.equal(syncReinstallDay8.body.trialStartedAt, syncDay0.body.trialStartedAt);
  console.log('✓ [2/8] Server-time 7-day trial expiry & anti-reinstall D1 hardware anchor verified');

  // 3. Unauthorized access rejection, CORS checks, and brute-force rate limit
  const badCors = await callWorker('OPTIONS', '/api/licenses/issue', {
    origin: 'https://evil-site.example.com',
  });
  assert.equal(badCors.status, 403, 'Disallowed CORS origin rejected');

  const unauthIssue = await callWorker('POST', '/api/licenses/issue', {}, { deviceId: deviceA1 });
  assert.equal(unauthIssue.status, 401, 'Missing Bearer token rejected');

  for (let i = 0; i < 10; i++) {
    const r = await callWorker(
      'POST',
      '/api/licenses/issue',
      { authorization: 'Bearer wrong-token', 'cf-connecting-ip': '198.51.100.77' },
      { deviceId: deviceA1 }
    );
    assert.equal(r.status, 401);
  }
  const lockedAttempt = await callWorker(
    'POST',
    '/api/licenses/issue',
    { authorization: `Bearer ${creds.adminToken}`, 'cf-connecting-ip': '198.51.100.77' },
    { deviceId: deviceA1 }
  );
  assert.equal(lockedAttempt.status, 429, 'Brute-force admin attempts trigger temporary IP rate-limit');
  console.log('✓ [3/8] Unauthorized requests, CORS policy & brute-force rate-limiting verified');

  // 4. Web Crypto Ed25519 issuance, duplicate-issuance prevention, intentional reissue & logs
  const issueRes = await callWorker(
    'POST',
    '/api/licenses/issue',
    { authorization: `Bearer ${creds.adminToken}`, origin: allowedOrigin },
    { deviceId: deviceA1, merchantName: 'مركز الأمل التجاري', plan: 'commercial_lifetime', notes: 'دفعة أولى' }
  );
  assert.equal(issueRes.status, 200);
  assert.equal(issueRes.headers.get('access-control-allow-origin'), allowedOrigin);
  const cert = issueRes.body.certificate;

  // Client offline Ed25519 verification on target device matches
  const verifyDeviceA = verifySignedCertificate(cert, deviceA1, creds.publicKeyHex);
  assert.equal(verifyDeviceA.valid, true, 'Web Crypto signature verifies cleanly in client offline verifier');

  // Different device MUST fail verification!
  const otherDevice = 'ASQ-DEAD-BEEF-1122-3344';
  const verifyDeviceB = verifySignedCertificate(cert, otherDevice, creds.publicKeyHex);
  assert.equal(verifyDeviceB.valid, false, 'Certificate cannot be used on a different device');

  // Accidental second issue without allowReissue MUST be blocked (409)
  const dupAttempt = await callWorker(
    'POST',
    '/api/licenses/issue',
    { authorization: `Bearer ${creds.adminToken}` },
    { deviceId: deviceA1, merchantName: 'اسم مختلف' }
  );
  assert.equal(dupAttempt.status, 409, 'Blocks accidental duplicate license issuance for same device');
  assert.equal(dupAttempt.body.alreadyIssued, true);
  assert.equal(dupAttempt.body.existingCertificate.licenseId, cert.licenseId);

  // Intentional replacement with allowReissue: true succeeds and logs reissue
  nowMs += 60 * 1000;
  workerFetch = createWorkerHandler({ nowProvider: () => nowMs });
  const reissueRes = await callWorker(
    'POST',
    '/api/licenses/issue',
    { authorization: `Bearer ${creds.adminToken}` },
    { deviceId: deviceA1, merchantName: 'مركز الأمل المحدث', plan: 'permanent', allowReissue: true }
  );
  assert.equal(reissueRes.status, 200);
  assert.equal(reissueRes.body.reissued, true);

  const licenseRow = await d1Db
    .prepare('SELECT reissued_count FROM licenses WHERE device_id = ?')
    .bind(deviceA1)
    .first<{ reissued_count: number }>();
  assert.equal(licenseRow?.reissued_count, 1);

  const logsRes = await d1Db
    .prepare('SELECT action FROM license_issuance_logs WHERE device_id = ? ORDER BY id ASC')
    .bind(deviceA1)
    .all<{ action: string }>();
  assert.deepEqual(
    (logsRes.results || []).map((r) => r.action),
    ['issue', 'reissue'],
    'Audit logs capture issue and reissue actions atomically'
  );
  console.log('✓ [4/8] Ed25519 signing, cross-device rejection, 409 guard & audit log verified');

  // 5. Worker restart persistence check for /activate & /verify
  const freshWorkerAfterRestart = createWorkerHandler({ nowProvider: () => nowMs });
  const activateCheck = await callWorker(
    'POST',
    '/api/licenses/activate',
    {},
    { deviceId: deviceA1 },
    freshWorkerAfterRestart
  );
  assert.equal(activateCheck.status, 200);
  assert.equal(activateCheck.body.certificate.licenseId, reissueRes.body.certificate.licenseId);

  const verifyOther = await callWorker(
    'GET',
    `/api/licenses/verify?deviceId=${otherDevice}`,
    {},
    undefined,
    freshWorkerAfterRestart
  );
  assert.equal(verifyOther.status, 404);
  console.log('✓ [5/8] D1 persistence across Worker restarts verified');

  // 6. End-to-end LicensingService <-> Cloudflare Worker compatibility via real fetch bridge
  nowMs = Date.now();
  const originalFetch = globalThis.fetch;
  try {
    (globalThis as any).fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input.toString(), init);
      return await freshWorkerAfterRestart(req, env);
    };

    resetWebGuardForTests();
    const deviceClient = 'ASQ-5555-6666-7777-8888';
    const hwClient = 'HWD-FFEEDDCCBBAA998877665544';
    setWebGuardIdentityForTests({
      deviceId: deviceClient,
      hardwareToken: hwClient,
      trialVerifiedByServer: false,
    });

    const apiBase = 'https://alsadiq-license-worker.example.workers.dev';
    const syncRes = await LicensingService.syncTrialWithServer({
      apiUrl: apiBase,
      publicKeyHex: creds.publicKeyHex,
    });
    assert.equal(syncRes.synced, true);
    assert.equal(syncRes.state?.status, 'trial');
    assert.equal(syncRes.state?.daysRemaining, 7);

    // Issue permanent cert on Worker then activate online via LicensingService
    await callWorker(
      'POST',
      '/api/licenses/issue',
      { authorization: `Bearer ${creds.adminToken}` },
      { deviceId: deviceClient, merchantName: 'تاجر التوافق' },
      freshWorkerAfterRestart
    );

    const onlineAct = await LicensingService.activateOnline({
      apiUrl: apiBase,
      publicKeyHex: creds.publicKeyHex,
    });
    assert.equal(onlineAct.success, true);
    assert.equal(onlineAct.state?.status, 'licensed');

    // Simulate going 100% offline -> permanent license still stays valid!
    (globalThis as any).fetch = async () => {
      throw new Error('Offline!');
    };
    const offlineState = await LicensingService.getLicenseState({
      apiUrl: apiBase,
      publicKeyHex: creds.publicKeyHex,
    });
    assert.equal(offlineState.status, 'licensed');
    assert.equal(offlineState.isLicensed, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log('✓ [6/8] App LicensingService <-> Worker API & 100% offline post-activation verified');

  // 7. Backup export/restore isolation (accounting backups stay clean & never reset expired trials)
  await SqliteService.initInMemoryDatabase();
  await LocalDatabase.init(true);
  LocalDatabase.resetToDefault();

  const backupJson = LocalDatabase.exportBackup();
  assert(!backupJson.includes('alsadiq_guard_v1'), 'Backup JSON excludes trial/license guard storage');
  assert(!backupJson.includes(creds.privateKeyBase64), 'Backup JSON contains no private key');

  resetWebGuardForTests();
  const expiredStart = nowMs - 10 * 24 * 60 * 60 * 1000;
  setWebGuardIdentityForTests({
    deviceId: 'ASQ-2222-3333-4444-5555',
    trialStartedAt: expiredStart,
    trialVerifiedByServer: true,
  });
  const restoreRes = LocalDatabase.importBackup(backupJson);
  assert.equal(restoreRes.success, true);
  const stateAfterRestore = await LicensingService.getLicenseState({
    nowMs,
    publicKeyHex: creds.publicKeyHex,
  });
  assert.equal(stateAfterRestore.status, 'expired', 'Restoring backup cannot reset an expired trial');
  assert.ok(LocalDatabase.exportBackup().length > 20, 'Data export remains available even when expired');
  console.log('✓ [7/8] Accounting backup isolation & post-expiry export verified');

  // 8. Static security audit: zero Node built-ins in worker/ and zero secret leaks in src/ or wrangler.jsonc
  const workerFiles = ['worker/index.ts', 'worker/crypto.ts', 'worker/types.ts'];
  for (const rel of workerFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert(!src.includes('node:fs') && !src.includes('node:http') && !src.includes('node:crypto'), `${rel} uses zero Node.js built-ins`);
  }
  const wranglerRaw = fs.readFileSync(path.resolve('wrangler.jsonc'), 'utf8');
  assert(!wranglerRaw.includes('BEGIN PRIVATE KEY') && !wranglerRaw.includes('alsadiq_adm_'), 'wrangler.jsonc contains zero secrets');

  const keygenSrc = fs.readFileSync(path.resolve('src/services/ed25519Keygen.ts'), 'utf8');
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'localStorage', 'sessionStorage', 'console.log']) {
    assert(!keygenSrc.includes(forbidden), `ed25519Keygen.ts must not contain ${forbidden}`);
  }
  console.log('✓ [8/9] Worker Node-free check & zero-secret / zero-leak audit passed');

  // 9. Native Web Crypto API Ed25519 keygen -> PKCS8 Base64 + 64-char Hex -> Worker sign -> Client verify
  const wcCreds = await generateLocalEd25519CredentialsWebCrypto();
  assert.equal(wcCreds.engine, 'webcrypto', 'Uses native Web Crypto API Ed25519 generation');
  assert.equal(wcCreds.selfVerified, true, 'Generated keypair passes real local self-verification');
  assert.match(wcCreds.publicKeyHex, /^[0-9a-f]{64}$/, 'Public key is 64-char lowercase hex');
  const pkcs8Decoded = Buffer.from(wcCreds.privateKeyBase64, 'base64');
  assert.equal(pkcs8Decoded.length, 48, 'PKCS8 DER Ed25519 private key is 48 bytes');
  assert.equal(
    pkcs8Decoded.subarray(0, 16).toString('hex'),
    '302e020100300506032b657004220420',
    'PKCS8 header matches RFC 8410 Ed25519'
  );
  assert.equal(
    wcCreds.privateKeyBase64.includes('\n'),
    false,
    'Private key is exported as clean single-line PKCS8 Base64'
  );

  // Real Worker signing using the exported PKCS8 Base64 private key
  const testDeviceId = 'ASQ-2468-ACE0-1357-9BDF';
  const testCertData = {
    licenseId: 'LIC-20261224-ABCD1234',
    deviceId: testDeviceId,
    plan: 'permanent' as const,
    issuedAt: '2026-12-24T14:00:00.000Z',
    merchantName: 'اختبار حقيقي للتوافق',
    notes: 'Web Crypto Ed25519',
  };
  const testSig = await signEd25519Base64(formatLicensePayload(testCertData), wcCreds.privateKeyBase64);
  const realCert = { product: 'alsadiq' as const, version: 1 as const, ...testCertData, signature: testSig };

  assert.equal(
    verifySignedCertificate(realCert, testDeviceId, wcCreds.publicKeyHex).valid,
    true,
    'Client offline verifier accepts signature from Web Crypto generated PKCS8 key'
  );
  assert.equal(
    verifySignedCertificate({ ...realCert, merchantName: 'تعديل مزور' }, testDeviceId, wcCreds.publicKeyHex).valid,
    false,
    'Client offline verifier rejects tampered payload'
  );
  assert.equal(
    verifySignedCertificate(realCert, 'ASQ-0000-1111-2222-3333', wcCreds.publicKeyHex).valid,
    false,
    'Client offline verifier rejects wrong deviceId'
  );
  const otherWcCreds = await generateLocalEd25519CredentialsWebCrypto();
  assert.equal(
    verifySignedCertificate(realCert, testDeviceId, otherWcCreds.publicKeyHex).valid,
    false,
    'Client offline verifier rejects signature under a different public key'
  );
  assert.equal(
    await verifyKeyPairCompatibility(wcCreds.privateKeyBase64, wcCreds.publicKeyHex),
    true,
    'verifyKeyPairCompatibility accepts matching keypair'
  );
  assert.equal(
    await verifyKeyPairCompatibility(wcCreds.privateKeyBase64, otherWcCreds.publicKeyHex),
    false,
    'verifyKeyPairCompatibility rejects mismatched keypair'
  );
  console.log('✓ [9/10] Native Web Crypto Ed25519 keygen, PKCS8 export & Worker/Client real signing verified');

  // 10. Safe non-issuing POST /api/licenses/test-sign & CORS https://alsadiq-activator.pages.dev
  const pagesOrigin = 'https://alsadiq-activator.pages.dev';
  const pagesCorsEmptyEnv = await workerFetch(
    new Request('https://alsadiq-license-worker.abdallahkrata5-11.workers.dev/api/licenses/test-sign', {
      method: 'OPTIONS',
      headers: { origin: pagesOrigin },
    }),
    { ...env, ALLOWED_ORIGINS: '' }
  );
  assert.equal(pagesCorsEmptyEnv.status, 204, 'Allows https://alsadiq-activator.pages.dev even if ALLOWED_ORIGINS unset');
  assert.equal(pagesCorsEmptyEnv.headers.get('access-control-allow-origin'), pagesOrigin);

  const pagesCorsSlash = await workerFetch(
    new Request('https://alsadiq-license-worker.abdallahkrata5-11.workers.dev/api/licenses/health', {
      method: 'GET',
      headers: { origin: pagesOrigin },
    }),
    { ...env, ALLOWED_ORIGINS: 'https://alsadiq-activator.pages.dev/' }
  );
  assert.equal(pagesCorsSlash.status, 200);
  assert.equal(pagesCorsSlash.headers.get('access-control-allow-origin'), pagesOrigin);

  const testSignUnauth = await callWorker('POST', '/api/licenses/test-sign', {
    origin: pagesOrigin,
  }, { nonce: '0123456789abcdef0123456789abcdef' });
  assert.equal(testSignUnauth.status, 401, 'test-sign rejects missing admin Bearer token');

  // Snapshot ALL D1 table counts & wrap DB with a write spy before calling valid test-sign
  const countTable = async (table: string) => {
    const row = await d1Db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).first<{ c: number }>();
    return Number(row?.c ?? 0);
  };
  const tables = ['licenses', 'license_issuance_logs', 'device_trials', 'hardware_trial_anchors', 'rate_limit_buckets'];
  const countsBefore = await Promise.all(tables.map(countTable));

  let writeCalls = 0;
  const spyDb: D1Database = {
    prepare(query: string): D1PreparedStatement {
      const inner = d1Db.prepare(query);
      const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement => ({
        bind(...values: unknown[]) {
          return wrapStmt(stmt.bind(...values));
        },
        first: (col?: string) => stmt.first(col),
        all: () => stmt.all(),
        async run() {
          writeCalls += 1;
          return await stmt.run();
        },
      });
      return wrapStmt(inner);
    },
    async batch(statements: D1PreparedStatement[]) {
      writeCalls += 1;
      return await d1Db.batch(statements);
    },
  };

  const clientNonce = 'aabbccddeeff00112233445566778899';
  const spoofedPayload = formatLicensePayload({
    licenseId: 'LIC-FAKE-0001',
    deviceId: 'ASQ-9999-8888-7777-6666',
    plan: 'commercial_lifetime',
    issuedAt: '2026-12-24T16:00:00.000Z',
    merchantName: 'محاولة تزوير',
  });
  const testSignRes = await workerFetch(
    new Request('https://alsadiq-license-worker.abdallahkrata5-11.workers.dev/api/licenses/test-sign', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${creds.adminToken}`,
        origin: pagesOrigin,
        'cf-connecting-ip': '203.0.113.55',
      },
      body: JSON.stringify({
        nonce: clientNonce,
        payload: spoofedPayload,
        deviceId: 'ASQ-9999-8888-7777-6666',
        plan: 'commercial_lifetime',
      }),
    }),
    { ...env, DB: spyDb }
  );
  assert.equal(testSignRes.status, 200);
  assert.equal(testSignRes.headers.get('access-control-allow-origin'), pagesOrigin);
  assert.equal(writeCalls, 0, 'Valid POST /api/licenses/test-sign executes ZERO D1 writes');

  const testSignBody = await testSignRes.json() as any;
  assert.equal(testSignBody.ok, true);
  assert.equal(testSignBody.mode, 'selftest_no_license');
  assert.equal(testSignBody.dbWritten, false);
  assert.equal(testSignBody.certificate, undefined, 'Must never return a license certificate object');
  assert.equal(testSignBody.message.startsWith('ALSADIQ-SELFTEST-V1|'), true);
  assert.equal(testSignBody.message.includes(clientNonce), true, 'Includes client nonce for replay protection');
  assert.equal(testSignBody.message.includes('ALSADIQ-LIC-V1'), false, 'Ignores spoofed license payload');
  assert.equal(testSignBody.message.includes('ASQ-9999-8888-7777-6666'), false, 'Ignores spoofed deviceId');

  const countsAfter = await Promise.all(tables.map(countTable));
  assert.deepEqual(countsAfter, countsBefore, 'Zero rows modified across all D1 tables');

  const sigBytes = decodeKeyOrSigBytes(testSignBody.signature, 64);
  const pubBytes = decodeKeyOrSigBytes(creds.publicKeyHex, 32);
  assert.ok(sigBytes && pubBytes);
  const msgBytes = new TextEncoder().encode(testSignBody.message);
  assert.equal(verifyEd25519Signature(msgBytes, sigBytes, pubBytes), true, 'Test signature verifies with matching public key');
  assert.equal(
    verifyEd25519Signature(new TextEncoder().encode(`${testSignBody.message}|TAMPERED`), sigBytes, pubBytes),
    false,
    'Tampered test message is rejected'
  );
  assert.equal(
    verifyEd25519Signature(msgBytes, sigBytes, decodeKeyOrSigBytes(otherWcCreds.publicKeyHex, 32)!),
    false,
    'Wrong public key rejects test signature'
  );

  // Even if an attacker tries to wrap the test-sign signature into a certificate, verifySignedCertificate MUST reject it
  const forgedCertCheck = verifySignedCertificate(
    {
      product: 'alsadiq',
      version: 1,
      licenseId: 'LIC-FAKE-0001',
      deviceId: 'ASQ-9999-8888-7777-6666',
      plan: 'commercial_lifetime',
      issuedAt: '2026-12-24T16:00:00.000Z',
      merchantName: 'محاولة تزوير',
      signature: testSignBody.signature,
    },
    'ASQ-9999-8888-7777-6666',
    creds.publicKeyHex
  );
  assert.equal(forgedCertCheck.valid, false, 'Test signature cannot be forged into a license certificate');

  // Verify config files match required Worker URL and Pages origin
  const wranglerCheck = JSON.parse(fs.readFileSync(path.resolve('wrangler.jsonc'), 'utf8'));
  assert.equal(wranglerCheck.vars?.ALLOWED_ORIGINS, pagesOrigin);
  const activatorSrc = fs.readFileSync(path.resolve('src/components/licensing/AlSadiqActivatorView.tsx'), 'utf8');
  assert.ok(activatorSrc.includes('https://alsadiq-license-worker.abdallahkrata5-11.workers.dev'));
  assert.ok(activatorSrc.includes('/api/licenses/health'));
  assert.ok(activatorSrc.includes('/api/licenses/test-sign'));
  assert.ok(activatorSrc.includes('getConfiguredPublicKeyHex'));
  assert.ok(activatorSrc.includes('verifyEd25519Signature'));
  console.log('✓ [10/10] Safe /api/licenses/test-sign (zero D1 writes), CORS origin & anti-forgery verified');

  console.log('\n============================================================');
  console.log('🏁 ALL CLOUDFLARE WORKER + D1 + ED25519 TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Cloudflare Worker + D1 test suite failed:', err);
  process.exit(1);
});
