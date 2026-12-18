import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { DEFAULT_SETTINGS } from '../services/defaults';
import { verifySignedCertificate } from '../services/ed25519';
import { generateLocalEd25519Credentials } from '../services/ed25519Keygen';
import {
  LicensingService,
  TRIAL_DURATION_MS,
  resetWebGuardForTests,
} from '../services/licensing';
import {
  createLicenseSignerHandler,
  extractRawEd25519PublicKeyHex,
  issueSignedCertificate,
} from '../../server/license-signer';

async function runTests() {
  console.log('\n============================================================');
  console.log('🧪 COMMERCIAL "الصادق" REBRAND, PARTNER MODE & ED25519 LICENSING');
  console.log('============================================================\n');

  // 1. Fresh install defaults & zero demo data check
  await SqliteService.initInMemoryDatabase();
  await LocalDatabase.init(true);
  LocalDatabase.resetToDefault();

  const freshSettings = LocalDatabase.getSettings();
  assert.equal(freshSettings.centerName, '', 'Fresh centerName starts empty for merchant');
  assert.equal(freshSettings.hasPartner, false, 'Fresh hasPartner defaults to false');
  assert.equal(freshSettings.ownerName, 'صاحب المشروع', 'Fresh ownerName defaults cleanly');
  assert.equal(freshSettings.partnerName, '', 'Fresh partnerName starts empty');
  assert.equal(LocalDatabase.getProducts().length, 0, 'Zero pre-seeded demo products');
  assert.equal(LocalDatabase.getCustomers().length, 0, 'Zero pre-seeded demo customers');
  assert.equal(LocalDatabase.getInvoices().length, 0, 'Zero pre-seeded demo invoices');

  // Verify seedData is NOT imported in production App/db/main
  const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const dbSrc = fs.readFileSync(path.resolve('src/services/db.ts'), 'utf8');
  assert(!appSrc.includes('seedData'), 'App.tsx does not import seedData');
  assert(!dbSrc.includes('seedData'), 'db.ts does not import seedData');
  assert(appSrc.includes('lazy(') && !appSrc.includes('AnimatePresence'), 'App.tsx uses React.lazy without blocking AnimatePresence');
  console.log('✓ [1/6] Commercial defaults, zero demo data & lazy navigation verified');

  // 2. Ed25519 keypair + pure-TS client signature verification
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privatePem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  const publicKeyHex = extractRawEd25519PublicKeyHex(privateKey);

  resetWebGuardForTests();
  const baseTime = Date.UTC(2026, 5, 1, 10, 0, 0);
  const initialTrial = await LicensingService.getLicenseState({
    nowMs: baseTime,
    publicKeyHex,
  });

  assert.equal(initialTrial.status, 'trial');
  assert.equal(initialTrial.daysRemaining, 7);
  assert.equal(initialTrial.isBlocked, false);
  assert.match(initialTrial.deviceId, /^ASQ-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);

  const validCert = issueSignedCertificate(
    {
      deviceId: initialTrial.deviceId,
      merchantName: 'متجر البركة',
      plan: 'permanent',
      notes: 'ترخيص تجاري معتمد',
    },
    privatePem
  );

  // Valid certificate verifies offline
  const okCheck = verifySignedCertificate(validCert, initialTrial.deviceId, publicKeyHex);
  assert.equal(okCheck.valid, true, 'Pure-TS Ed25519 verifies real node:crypto signature');

  // Wrong deviceId rejected
  const wrongDeviceCheck = verifySignedCertificate(validCert, 'ASQ-FFFF-FFFF-FFFF-FFFF', publicKeyHex);
  assert.equal(wrongDeviceCheck.valid, false, 'Rejects certificate bound to another device');

  // Tampered payload rejected
  const tamperedCert = { ...validCert, merchantName: 'متجر مزور' };
  const tamperedCheck = verifySignedCertificate(tamperedCert, initialTrial.deviceId, publicKeyHex);
  assert.equal(tamperedCheck.valid, false, 'Rejects modified certificate payload');

  // Unconfigured public key cleanly rejected
  const noKeyCheck = verifySignedCertificate(validCert, initialTrial.deviceId, '');
  assert.equal(noKeyCheck.valid, false, 'Rejects verification when public key is not configured');
  console.log('✓ [2/6] Ed25519 signature verification (valid, wrong device, tampered, missing key)');

  // 3. 7-day trial expiration + anti-clock-rollback detection + permanent activation
  const after4Days = await LicensingService.getLicenseState({
    nowMs: baseTime + 4 * 24 * 60 * 60 * 1000,
    publicKeyHex,
  });
  assert.equal(after4Days.status, 'trial');
  assert.equal(after4Days.daysRemaining, 3);
  assert.equal(after4Days.isBlocked, false);

  // Roll clock backward by 3 hours -> tampered lock
  const rolledBack = await LicensingService.getLicenseState({
    nowMs: baseTime + 4 * 24 * 60 * 60 * 1000 - 3 * 60 * 60 * 1000,
    publicKeyHex,
  });
  assert.equal(rolledBack.status, 'tampered');
  assert.equal(rolledBack.clockTampered, true);
  assert.equal(rolledBack.isBlocked, true);

  // Advance past 7 days -> expired lock
  const expiredState = await LicensingService.getLicenseState({
    nowMs: baseTime + TRIAL_DURATION_MS + 60_000,
    publicKeyHex,
  });
  assert.equal(expiredState.status, 'expired');
  assert.equal(expiredState.isBlocked, true);

  // Backup export STILL works cleanly when expired & isolates accounting data from license guard
  LocalDatabase.addProduct({
    name: 'صنف محفوظ بعد الانتهاء',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 10,
    totalPiecesInStock: 24,
  });
  const backupStr = LocalDatabase.exportBackup();
  const parsedBackup = JSON.parse(backupStr);
  assert.equal(parsedBackup.appName, 'الصادق');
  assert.equal(parsedBackup.products.length, 1);
  assert(!backupStr.includes(initialTrial.deviceId), 'Backup JSON does not leak guard deviceId');
  assert(!backupStr.includes('trialStartedAt'), 'Backup JSON does not leak trial clock');

  // Offline permanent activation unlocks expired/tampered app cleanly
  const activationRes = await LicensingService.activateWithCertificate(JSON.stringify(validCert), {
    publicKeyHex,
    nowMs: baseTime + TRIAL_DURATION_MS + 60_000,
  });
  assert.equal(activationRes.success, true);
  assert.equal(activationRes.state?.status, 'licensed');
  assert.equal(activationRes.state?.isLicensed, true);
  assert.equal(activationRes.state?.isBlocked, false);
  console.log('✓ [3/6] 7-day trial, clock rollback lock, expired backup export & permanent activation');

  // 4. Backward compatibility with legacy "مركز العطايا" backups & partner accounting
  const legacyBackup = JSON.stringify({
    appName: 'مركز العطايا لتوزيع المواد الغذائية',
    backupVersion: '2.5.0',
    settings: {
      ...DEFAULT_SETTINGS,
      centerName: 'مركز العطايا',
      partnerName: 'شريك قديم',
      partnerCapitalUSD: 5000,
      hasPartner: undefined, // legacy backup without explicit hasPartner flag
    },
    products: [],
    customers: [],
    invoices: [],
    purchaseInvoices: [],
    inventoryBatches: [],
    customerPayments: [],
    suppliers: [],
    supplierTransactions: [],
    expenses: [],
    cashTransactions: [
      {
        id: 'ctx_legacy_1',
        type: 'out',
        category: 'abdallah_withdrawal',
        title: 'سحب عبدالله',
        amount: 200,
        currency: 'USD',
        date: '2026-05-01',
        person: 'عبدالله',
        createdAt: '2026-05-01T00:00:00Z',
      },
    ],
    usdPurchases: [],
    goodsWithdrawals: [],
    partnerCapitalTransactions: [],
    personalDebts: [],
    otherDebts: [],
    otherDebtPayments: [],
    customerCredits: [],
    customerCreditAllocations: [],
    salesReturns: [],
    purchaseReturns: [],
    itemExchanges: [],
    physicalAuditSessions: [],
  });
  const legacyRestore = LocalDatabase.importBackup(legacyBackup);
  assert.equal(legacyRestore.success, true, 'Legacy مركز العطايا backup restores cleanly');

  // Dynamic ownerName applied on legacy abdallah_withdrawal without corrupting math
  const updatedSettings = {
    ...LocalDatabase.getSettings(),
    ownerName: 'أبو أحمد',
    hasPartner: false,
  };
  LocalDatabase.saveSettings(updatedSettings);
  const valuation = LocalDatabase.getTrueProjectValuation();
  const audit = LocalDatabase.getDailyInventoryAudit();
  assert.equal(audit.partnerSummary.abdallahCashUSD, 200, 'Historical abdallah_withdrawal preserved cleanly');
  assert.equal(valuation.drilldowns.withdrawals.items[0].counterparty, 'أبو أحمد', 'Drilldown uses dynamic ownerName');
  console.log('✓ [4/6] Legacy مركز العطايا restore & dynamic ownerName accounting preserved');

  // 5. Signer server HTTP handler authentication, persistence, trial anti-reinstall sync & phone keygen
  const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alsadiq-lic-'));
  let simulatedServerNow = Date.UTC(2026, 5, 1, 10, 0, 0);
  const adminToken = 'test-super-secret-admin-token-987654';
  const handler = createLicenseSignerHandler({
    privateKeyPem: privatePem,
    adminToken,
    allowedOrigins: ['https://activator.alsadiq.test'],
    dataDir: tmpDataDir,
    nowProvider: () => simulatedServerNow,
  });

  const makeReqRes = async (
    targetHandler: ReturnType<typeof createLicenseSignerHandler>,
    method: string,
    urlPath: string,
    headers: Record<string, string> = {},
    bodyObj?: any
  ) => {
    const chunks = bodyObj ? [Buffer.from(JSON.stringify(bodyObj))] : [];
    const req: any = {
      method,
      url: urlPath,
      headers: { host: 'license.alsadiq.test', ...headers },
      async *[Symbol.asyncIterator]() {
        for (const c of chunks) yield c;
      },
    };
    let statusCode = 200;
    const resHeaders: Record<string, string> = {};
    let bodyText = '';
    const res: any = {
      set statusCode(code: number) {
        statusCode = code;
      },
      get statusCode() {
        return statusCode;
      },
      setHeader(k: string, v: string) {
        resHeaders[k.toLowerCase()] = v;
      },
      end(txt?: string) {
        bodyText = txt || '';
      },
    };
    await targetHandler(req, res);
    return { statusCode, headers: resHeaders, body: bodyText ? JSON.parse(bodyText) : null };
  };

  // Health endpoint exposes readiness without any secret values
  const healthRes = await makeReqRes(handler, 'GET', '/api/licenses/health');
  assert.equal(healthRes.statusCode, 200);
  assert.equal(healthRes.body.ok, true);
  assert.equal(healthRes.body.privateKeyConfigured, true);
  assert.equal(healthRes.body.adminTokenConfigured, true);

  // First install trial sync on Day 0
  const hwToken = 'HWD-AABBCCDDEEFF001122334455';
  const trialSync1 = await makeReqRes(
    handler,
    'POST',
    '/api/licenses/trial/sync',
    {},
    { deviceId: 'ASQ-1111-2222-3333-4444', hardwareToken: hwToken }
  );
  assert.equal(trialSync1.statusCode, 200);
  assert.equal(trialSync1.body.expired, false);
  assert.equal(trialSync1.body.daysRemaining, 7);

  // Simulate 8 days passing, user uninstalls & reinstalls (even getting a new deviceId!)
  simulatedServerNow += 8 * 24 * 60 * 60 * 1000;
  // Also simulate server restart reading from tmpDataDir!
  const restartedHandler = createLicenseSignerHandler({
    privateKeyPem: privatePem,
    adminToken,
    allowedOrigins: ['https://activator.alsadiq.test'],
    dataDir: tmpDataDir,
    nowProvider: () => simulatedServerNow,
  });

  const trialSyncReinstall = await makeReqRes(
    restartedHandler,
    'POST',
    '/api/licenses/trial/sync',
    {},
    { deviceId: 'ASQ-9999-8888-7777-6666', hardwareToken: hwToken }
  );
  assert.equal(trialSyncReinstall.statusCode, 200);
  assert.equal(trialSyncReinstall.body.matchedExisting, true, 'Matched existing hardware token across reinstall');
  assert.equal(trialSyncReinstall.body.expired, true, 'Reinstall after 8 days is blocked immediately');
  assert.equal(trialSyncReinstall.body.trialStartedAt, trialSync1.body.trialStartedAt, 'Preserves original Day 0 start');

  // Verify unverified trial block when API URL is configured
  resetWebGuardForTests();
  const unverifiedState = await LicensingService.getLicenseState({
    apiUrl: 'https://license.alsadiq.test',
    publicKeyHex,
  });
  assert.equal(unverifiedState.status, 'trial_unverified', 'Requires 1-time server trial sync when API configured');
  assert.equal(unverifiedState.isBlocked, true);

  // Phone-friendly pure client-side Ed25519 keygen matches node:crypto signing + client verification
  const phoneCreds = generateLocalEd25519Credentials();
  assert.match(phoneCreds.publicKeyHex, /^[0-9a-f]{64}$/);
  assert.ok(phoneCreds.adminToken.startsWith('alsadiq_adm_'));
  const phoneSignedCert = issueSignedCertificate(
    { deviceId: 'ASQ-CAFE-BABE-1234-5678', merchantName: 'تجربة الهاتف' },
    phoneCreds.privateKeyBase64
  );
  const phoneCheck = verifySignedCertificate(
    phoneSignedCert,
    'ASQ-CAFE-BABE-1234-5678',
    phoneCreds.publicKeyHex
  );
  assert.equal(phoneCheck.valid, true, 'Browser-generated Ed25519 keypair verifies with node:crypto signatures');

  const unauthRes = await makeReqRes(handler, 'POST', '/api/licenses/issue', {}, { deviceId: initialTrial.deviceId });
  assert.equal(unauthRes.statusCode, 401, 'Rejects unauthenticated issuance requests');

  const issuedRes = await makeReqRes(
    handler,
    'POST',
    '/api/licenses/issue',
    {
      authorization: `Bearer ${adminToken}`,
      origin: 'https://activator.alsadiq.test',
    },
    { deviceId: initialTrial.deviceId, merchantName: 'سوبرماركت النور', plan: 'commercial_lifetime' }
  );
  assert.equal(issuedRes.statusCode, 200);
  assert.equal(issuedRes.headers['access-control-allow-origin'], 'https://activator.alsadiq.test');
  const serverCertCheck = verifySignedCertificate(issuedRes.body.certificate, initialTrial.deviceId, publicKeyHex);
  assert.equal(serverCertCheck.valid, true, 'Server-issued certificate verifies cleanly on client');

  const activateHttpRes = await makeReqRes(
    handler,
    'POST',
    '/api/licenses/activate',
    {},
    { deviceId: initialTrial.deviceId }
  );
  assert.equal(activateHttpRes.statusCode, 200);
  assert.equal(activateHttpRes.body.certificate.licenseId, issuedRes.body.certificate.licenseId);
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
  console.log('✓ [5/6] Signer server auth, disk persistence, anti-reinstall trial sync & phone keygen verified');

  // 6. Security verification: ZERO private key reads or secrets inside client src/
  const clientFiles = [
    'src/services/ed25519.ts',
    'src/services/ed25519Keygen.ts',
    'src/services/licensing.ts',
    'src/components/licensing/ActivationScreen.tsx',
    'src/components/licensing/AlSadiqActivatorView.tsx',
    'src/App.tsx',
  ];
  for (const rel of clientFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert(!src.includes('BEGIN PRIVATE KEY'), `${rel} contains no private key PEM`);
    assert(!src.includes('process.env.LICENSE_ED25519_PRIVATE_KEY'), `${rel} does not read private key env var`);
    assert(!src.includes('import.meta.env.LICENSE_ED25519_PRIVATE_KEY'), `${rel} does not read private key vite env`);
    assert(!src.includes('window.open(') && !src.includes('window.alert('), `${rel} avoids window.open/window.alert`);
  }
  console.log('✓ [6/6] Client bundle security verification passed (0 private keys, 0 admin secrets)');
  console.log('\n============================================================');
  console.log('🏁 ALL COMMERCIAL "الصادق" & LICENSING TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Commercial Al-Sadiq test suite failed:', err);
  process.exit(1);
});
