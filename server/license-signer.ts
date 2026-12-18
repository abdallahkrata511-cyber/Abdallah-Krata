// Server-side Ed25519 License Signer, Persistent Store & Trial Verification API for "الصادق".
// IMPORTANT: Deploy ONLY on a private Node.js backend / serverless host.
// NEVER import this file into frontend browser/APK bundles (uses node:crypto, node:fs & process.env secrets).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { formatLicensePayload, type LicenseCertificate } from '../src/services/ed25519';

export const TRIAL_DURATION_DAYS = 7;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;

export interface IssueLicenseInput {
  deviceId: string;
  merchantName?: string;
  plan?: 'permanent' | 'commercial_lifetime';
  notes?: string;
  licenseId?: string;
  issuedAt?: string;
}

export interface TrialRecord {
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt: number;
  lastSeenAt: number;
  updatedAt: string;
}

export interface SignerServerOptions {
  privateKeyPem?: string;
  adminToken?: string;
  allowedOrigins?: string[];
  /** Directory path for atomic JSON persistence (trials & certificates survive restarts) */
  dataDir?: string;
  /** Optional clock provider for deterministic tests */
  nowProvider?: () => number;
  /** Optional persistence hook backed by external DB */
  onCertificateIssued?: (cert: LicenseCertificate) => Promise<void> | void;
  /** Optional lookup hook for POST /api/licenses/activate & GET /api/licenses/verify */
  findCertificateByDeviceOrCode?: (params: {
    deviceId: string;
    activationCode?: string;
  }) => Promise<LicenseCertificate | null> | LicenseCertificate | null;
  /** Optional custom trial lookup hook */
  findTrialRecord?: (params: {
    deviceId: string;
    hardwareToken?: string;
  }) => Promise<TrialRecord | null> | TrialRecord | null;
  /** Optional custom trial save hook */
  saveTrialRecord?: (record: TrialRecord) => Promise<void> | void;
}

const DEVICE_ID_REGEX = /^ASQ-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/;
const HARDWARE_TOKEN_REGEX = /^HWD-[A-F0-9]{24}$/;

export function parsePrivateKeyFromEnv(pemOrBase64?: string): crypto.KeyObject {
  const raw = (pemOrBase64 || process.env.LICENSE_ED25519_PRIVATE_KEY || '').trim();
  if (!raw) {
    throw new Error('LICENSE_ED25519_PRIVATE_KEY environment variable is not configured.');
  }
  const normalizedPem = raw.includes('BEGIN PRIVATE KEY')
    ? raw.replace(/\\n/g, '\n')
    : `-----BEGIN PRIVATE KEY-----\n${raw}\n-----END PRIVATE KEY-----`;
  return crypto.createPrivateKey({ key: normalizedPem, format: 'pem' });
}

export function extractRawEd25519PublicKeyHex(privateKey: crypto.KeyObject): string {
  const publicKey = crypto.createPublicKey(privateKey);
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  // Ed25519 SPKI header is 12 bytes (30 2a 30 05 06 03 2b 65 70 03 21 00), raw key is trailing 32 bytes
  return spkiDer.subarray(spkiDer.length - 32).toString('hex');
}

export function issueSignedCertificate(
  input: IssueLicenseInput,
  privateKeyPem?: string
): LicenseCertificate {
  const normalizedDeviceId = (input.deviceId || '').trim().toUpperCase();
  if (!DEVICE_ID_REGEX.test(normalizedDeviceId)) {
    throw new Error('Invalid deviceId format. Expected ASQ-XXXX-XXXX-XXXX-XXXX.');
  }

  const plan: LicenseCertificate['plan'] =
    input.plan === 'commercial_lifetime' ? 'commercial_lifetime' : 'permanent';
  const licenseId =
    input.licenseId?.trim() ||
    `LIC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const issuedAt = input.issuedAt?.trim() || new Date().toISOString();
  const merchantName = (input.merchantName || '').trim().slice(0, 120);
  const notes = (input.notes || '').trim().slice(0, 240);

  const payload = formatLicensePayload({
    licenseId,
    deviceId: normalizedDeviceId,
    plan,
    issuedAt,
    merchantName,
    notes,
  });

  const privateKey = parsePrivateKeyFromEnv(privateKeyPem);
  const signature = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey).toString('base64');

  return {
    product: 'alsadiq',
    version: 1,
    licenseId,
    deviceId: normalizedDeviceId,
    plan,
    issuedAt,
    ...(merchantName ? { merchantName } : {}),
    ...(notes ? { notes } : {}),
    signature,
  };
}

function timingSafeTokenMatches(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const h1 = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const h2 = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(h1, h2);
}

function resolveAllowedOrigin(req: IncomingMessage, configuredOrigins?: string[]): string | null {
  const origin = req.headers.origin;
  if (!origin) return null;

  const list = configuredOrigins && configuredOrigins.length > 0
    ? configuredOrigins
    : (process.env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  if (list.includes(origin)) {
    return origin;
  }

  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString();
  try {
    const parsedOrigin = new URL(origin);
    if (host && parsedOrigin.host === host) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 16 * 1024) {
      throw new Error('Payload too large');
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, any>): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

interface PersistedDbShape {
  certificatesByDevice: Record<string, LicenseCertificate>;
  trialsByDevice: Record<string, TrialRecord>;
  trialsByHardware: Record<string, TrialRecord>;
}

function createPersistentStore(dataDir?: string) {
  const certMap = new Map<string, LicenseCertificate>();
  const trialByDevice = new Map<string, TrialRecord>();
  const trialByHardware = new Map<string, TrialRecord>();

  const resolvedDir = (dataDir || '').trim();
  const dbPath = resolvedDir ? path.join(resolvedDir, 'licenses-db.json') : '';

  if (dbPath) {
    try {
      fs.mkdirSync(resolvedDir, { recursive: true });
      if (fs.existsSync(dbPath)) {
        const raw = fs.readFileSync(dbPath, 'utf8').trim();
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<PersistedDbShape>;
          if (parsed.certificatesByDevice) {
            for (const [k, v] of Object.entries(parsed.certificatesByDevice)) {
              if (v && v.deviceId) certMap.set(k, v);
            }
          }
          if (parsed.trialsByDevice) {
            for (const [k, v] of Object.entries(parsed.trialsByDevice)) {
              if (v && typeof v.trialStartedAt === 'number') trialByDevice.set(k, v);
            }
          }
          if (parsed.trialsByHardware) {
            for (const [k, v] of Object.entries(parsed.trialsByHardware)) {
              if (v && typeof v.trialStartedAt === 'number') trialByHardware.set(k, v);
            }
          }
        }
      }
    } catch (err) {
      console.warn('[license-server] Warning: could not read persisted store, starting fresh:', err);
    }
  }

  const flushToDisk = () => {
    if (!dbPath) return;
    try {
      const payload: PersistedDbShape = {
        certificatesByDevice: Object.fromEntries(certMap.entries()),
        trialsByDevice: Object.fromEntries(trialByDevice.entries()),
        trialsByHardware: Object.fromEntries(trialByHardware.entries()),
      };
      const tmpPath = `${dbPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmpPath, dbPath);
    } catch (err) {
      console.warn('[license-server] Warning: failed to persist store to disk:', err);
    }
  };

  return {
    certMap,
    trialByDevice,
    trialByHardware,
    setCert(deviceId: string, cert: LicenseCertificate) {
      certMap.set(deviceId, cert);
      flushToDisk();
    },
    upsertTrial(record: TrialRecord) {
      trialByDevice.set(record.deviceId, record);
      if (record.hardwareToken) {
        trialByHardware.set(record.hardwareToken, record);
      }
      flushToDisk();
    },
    findTrial(deviceId: string, hardwareToken?: string): TrialRecord | null {
      const byDev = trialByDevice.get(deviceId) || null;
      const byHw = hardwareToken ? trialByHardware.get(hardwareToken) || null : null;
      if (byDev && byHw) {
        return byDev.trialStartedAt <= byHw.trialStartedAt ? byDev : byHw;
      }
      return byDev || byHw || null;
    },
  };
}

/**
 * Node HTTP handler supporting:
 * - GET  /api/licenses/health       (Non-secret readiness check)
 * - POST /api/licenses/trial/sync   (Server-authoritative 7-day trial tracking across reinstalls)
 * - POST /api/licenses/issue        (Admin-authenticated via Authorization: Bearer ACTIVATOR_ADMIN_TOKEN)
 * - POST /api/licenses/activate     (Device-facing online lookup & certificate retrieval)
 * - GET  /api/licenses/verify       (Background device verification by deviceId)
 */
export function createLicenseSignerHandler(options: SignerServerOptions = {}) {
  const store = createPersistentStore(options.dataDir);
  const getNow = options.nowProvider || (() => Date.now());

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const allowedOrigin = resolveAllowedOrigin(req, options.allowedOrigins);
    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }

    if (req.method === 'OPTIONS') {
      res.statusCode = allowedOrigin ? 204 : 403;
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (req.method === 'GET' && (reqUrl.pathname === '/' || reqUrl.pathname === '/api/licenses/health')) {
      const hasPrivateKey = Boolean((options.privateKeyPem || process.env.LICENSE_ED25519_PRIVATE_KEY || '').trim());
      const hasAdminToken = Boolean((options.adminToken || process.env.ACTIVATOR_ADMIN_TOKEN || '').trim());
      sendJson(res, 200, {
        ok: true,
        service: 'alsadiq-license-server',
        privateKeyConfigured: hasPrivateKey,
        adminTokenConfigured: hasAdminToken,
        persistentStorage: Boolean(options.dataDir),
      });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/licenses/trial/sync') {
      let body: Record<string, any>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: 'بيانات الطلب غير صالحة.' });
        return;
      }

      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        sendJson(res, 400, { error: 'صيغة معرف الجهاز غير صالحة.' });
        return;
      }

      const rawHw = typeof body.hardwareToken === 'string' ? body.hardwareToken.trim().toUpperCase() : '';
      const hardwareToken = HARDWARE_TOKEN_REGEX.test(rawHw) ? rawHw : undefined;
      const serverNow = getNow();

      const existingCert =
        (options.findCertificateByDeviceOrCode
          ? await options.findCertificateByDeviceOrCode({ deviceId })
          : null) || store.certMap.get(deviceId) || null;

      if (existingCert) {
        sendJson(res, 200, {
          deviceId,
          licensed: true,
          certificate: existingCert,
          serverNow,
          expired: false,
          daysRemaining: 9999,
        });
        return;
      }

      const existingTrial =
        (options.findTrialRecord
          ? await options.findTrialRecord({ deviceId, hardwareToken })
          : null) || store.findTrial(deviceId, hardwareToken);

      const authoritativeStart = existingTrial
        ? existingTrial.trialStartedAt
        : serverNow;

      const updatedRecord: TrialRecord = {
        deviceId,
        ...(hardwareToken || existingTrial?.hardwareToken
          ? { hardwareToken: hardwareToken || existingTrial?.hardwareToken }
          : {}),
        trialStartedAt: authoritativeStart,
        lastSeenAt: Math.max(serverNow, existingTrial?.lastSeenAt || 0),
        updatedAt: new Date(serverNow).toISOString(),
      };

      store.upsertTrial(updatedRecord);
      if (options.saveTrialRecord) {
        await options.saveTrialRecord(updatedRecord);
      }

      const trialExpiresAt = authoritativeStart + TRIAL_DURATION_MS;
      const msRemaining = Math.max(0, trialExpiresAt - serverNow);
      const expired = msRemaining <= 0;
      const daysRemaining = expired ? 0 : Math.ceil(msRemaining / (24 * 60 * 60 * 1000));

      sendJson(res, 200, {
        deviceId,
        licensed: false,
        matchedExisting: Boolean(existingTrial),
        trialStartedAt: authoritativeStart,
        trialExpiresAt,
        serverNow,
        expired,
        daysRemaining,
      });
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/licenses/issue') {
      const expectedAdminToken = (options.adminToken || process.env.ACTIVATOR_ADMIN_TOKEN || '').trim();
      if (!expectedAdminToken) {
        sendJson(res, 503, { error: 'خادم التوقيع غير مكتمل الإعداد (ACTIVATOR_ADMIN_TOKEN مفقود).' });
        return;
      }

      const authHeader = (req.headers.authorization || '').toString();
      const providedToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!timingSafeTokenMatches(providedToken, expectedAdminToken)) {
        sendJson(res, 401, { error: 'رمز الإدارة (Admin Token) غير صحيح أو غير مصرح به.' });
        return;
      }

      let body: Record<string, any>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: 'بيانات الطلب غير صالحة.' });
        return;
      }

      try {
        const certificate = issueSignedCertificate(
          {
            deviceId: String(body.deviceId || ''),
            merchantName: typeof body.merchantName === 'string' ? body.merchantName : undefined,
            plan: body.plan === 'commercial_lifetime' ? 'commercial_lifetime' : 'permanent',
            notes: typeof body.notes === 'string' ? body.notes : undefined,
          },
          options.privateKeyPem
        );
        store.setCert(certificate.deviceId, certificate);
        if (options.onCertificateIssued) {
          await options.onCertificateIssued(certificate);
        }
        sendJson(res, 200, { certificate });
      } catch (err: any) {
        sendJson(res, 400, { error: err?.message || 'تعذر إصدار الشهادة.' });
      }
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/api/licenses/activate') {
      let body: Record<string, any>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: 'بيانات الطلب غير صالحة.' });
        return;
      }

      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        sendJson(res, 400, { error: 'صيغة معرف الجهاز غير صالحة.' });
        return;
      }

      const found =
        (options.findCertificateByDeviceOrCode
          ? await options.findCertificateByDeviceOrCode({
              deviceId,
              activationCode: typeof body.activationCode === 'string' ? body.activationCode.trim() : undefined,
            })
          : null) || store.certMap.get(deviceId) || null;

      if (!found) {
        sendJson(res, 404, { error: 'لا يوجد ترخيص صادر لهذا الجهاز بعد.' });
        return;
      }

      sendJson(res, 200, { certificate: found });
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/api/licenses/verify') {
      const deviceId = (reqUrl.searchParams.get('deviceId') || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        sendJson(res, 400, { error: 'صيغة معرف الجهاز غير صالحة.' });
        return;
      }

      const found =
        (options.findCertificateByDeviceOrCode
          ? await options.findCertificateByDeviceOrCode({ deviceId })
          : null) || store.certMap.get(deviceId) || null;

      if (!found) {
        sendJson(res, 404, { licensed: false });
        return;
      }
      sendJson(res, 200, { licensed: true, certificate: found });
      return;
    }

    sendJson(res, 404, { error: 'Endpoint not found' });
  };
}
