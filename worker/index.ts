// Cloudflare Worker + D1 Commercial Licensing & Trial Verification API for "الصادق"
// Zero Node.js built-ins; uses Web Fetch API, Web Crypto Ed25519, and Cloudflare D1.

import { formatLicensePayload, type LicenseCertificate } from '../src/services/ed25519';
import {
  generateLicenseId,
  hashIdentifier,
  signEd25519Base64,
  timingSafeTokenMatches,
} from './crypto';
import type { D1Database, WorkerEnv } from './types';

export const TRIAL_DURATION_DAYS = 7;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;

const DEVICE_ID_REGEX = /^ASQ-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/;
const HARDWARE_TOKEN_REGEX = /^HWD-[A-F0-9]{24}$/;

const PUBLIC_WINDOW_MS = 60 * 1000;
const PUBLIC_MAX_REQUESTS = 30;
const ADMIN_FAIL_WINDOW_MS = 15 * 60 * 1000;
const ADMIN_FAIL_MAX_ATTEMPTS = 10;

export interface WorkerRuntimeOptions {
  nowProvider?: () => number;
}

const DEFAULT_ALLOWED_ORIGINS = ['https://alsadiq-activator.pages.dev'];
const SELFTEST_NONCE_REGEX = /^[a-fA-F0-9]{16,64}$/;
export const SELFTEST_MESSAGE_PREFIX = 'ALSADIQ-SELFTEST-V1';

function normalizeOrigin(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function generateServerNonceHex(byteLength: number = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function resolveAllowedOrigin(request: Request, configuredOrigins?: string): string | null {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  const normalizedIncoming = normalizeOrigin(origin);

  const list = [
    ...DEFAULT_ALLOWED_ORIGINS,
    ...(configuredOrigins || '')
      .split(',')
      .map(normalizeOrigin)
      .filter(Boolean),
  ];

  if (list.includes(normalizedIncoming)) {
    return normalizedIncoming;
  }

  try {
    const reqOrigin = normalizeOrigin(new URL(request.url).origin);
    if (normalizedIncoming === reqOrigin) {
      return normalizedIncoming;
    }
  } catch {
    return null;
  }
  return null;
}

function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  if (!allowedOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function jsonResponse(
  status: number,
  body: Record<string, unknown>,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
    },
  });
}

async function readJsonSafely(request: Request): Promise<Record<string, any> | null> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader && Number(contentLengthHeader) > 16 * 1024) {
    return null;
  }
  try {
    const text = await request.text();
    if (text.length > 16 * 1024) return null;
    if (!text.trim()) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function getClientIpHash(request: Request): Promise<string> {
  const rawIp =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown-client';
  return await hashIdentifier(rawIp);
}

async function checkAndIncrementRateLimit(
  db: D1Database,
  bucketKey: string,
  nowMs: number,
  windowMs: number,
  maxCount: number,
  lockOnThreshold: boolean = false
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const existing = await db
    .prepare(
      'SELECT window_start, request_count, blocked_until FROM rate_limit_buckets WHERE bucket_key = ? LIMIT 1'
    )
    .bind(bucketKey)
    .first<{ window_start: number; request_count: number; blocked_until: number }>();

  if (existing && existing.blocked_until > nowMs) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.blocked_until - nowMs) / 1000)),
    };
  }

  const inSameWindow = existing && nowMs - existing.window_start < windowMs;
  const nextCount = inSameWindow ? existing.request_count + 1 : 1;
  const nextWindowStart = inSameWindow ? existing.window_start : nowMs;
  const shouldBlock = lockOnThreshold ? nextCount >= maxCount : nextCount > maxCount;
  const nextBlockedUntil = shouldBlock ? nowMs + windowMs : 0;

  await db
    .prepare(
      `INSERT INTO rate_limit_buckets (bucket_key, window_start, request_count, blocked_until, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         window_start = excluded.window_start,
         request_count = excluded.request_count,
         blocked_until = excluded.blocked_until,
         updated_at = excluded.updated_at`
    )
    .bind(bucketKey, nextWindowStart, nextCount, nextBlockedUntil, nowMs)
    .run();

  if (nextBlockedUntil > nowMs) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

async function isRateLimitBlocked(
  db: D1Database,
  bucketKey: string,
  nowMs: number
): Promise<boolean> {
  const row = await db
    .prepare('SELECT blocked_until FROM rate_limit_buckets WHERE bucket_key = ? LIMIT 1')
    .bind(bucketKey)
    .first<{ blocked_until: number }>();
  return Boolean(row && row.blocked_until > nowMs);
}

export function createWorkerHandler(options: WorkerRuntimeOptions = {}) {
  const getNow = options.nowProvider || (() => Date.now());

  return async (request: Request, env: WorkerEnv): Promise<Response> => {
    const allowedOrigin = resolveAllowedOrigin(request, env.ALLOWED_ORIGINS);
    const corsHeaders = buildCorsHeaders(allowedOrigin);

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: allowedOrigin ? 204 : 403,
        headers: corsHeaders,
      });
    }

    if (!env.DB) {
      return jsonResponse(
        503,
        { error: 'قاعدة بيانات D1 غير مربوطة مع Worker (binding: DB).' },
        corsHeaders
      );
    }

    const reqUrl = new URL(request.url);
    const pathname = reqUrl.pathname;
    const nowMs = getNow();
    const ipHash = await getClientIpHash(request);

    // 1. Health Endpoint
    if (request.method === 'GET' && (pathname === '/' || pathname === '/api/licenses/health')) {
      let dbReady = false;
      try {
        const probe = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
        dbReady = probe?.ok === 1;
      } catch {
        dbReady = false;
      }
      return jsonResponse(
        dbReady ? 200 : 503,
        {
          ok: dbReady,
          service: 'alsadiq-license-worker',
          storage: 'cloudflare-d1',
          privateKeyConfigured: Boolean((env.LICENSE_ED25519_PRIVATE_KEY || '').trim()),
          adminTokenConfigured: Boolean((env.ACTIVATOR_ADMIN_TOKEN || '').trim()),
        },
        corsHeaders
      );
    }

    // 2. Trial Sync Endpoint (prevents fresh 7-day trials after uninstall/reinstall)
    if (request.method === 'POST' && pathname === '/api/licenses/trial/sync') {
      const rateCheck = await checkAndIncrementRateLimit(
        env.DB,
        `pub:${ipHash}`,
        nowMs,
        PUBLIC_WINDOW_MS,
        PUBLIC_MAX_REQUESTS
      );
      if (!rateCheck.allowed) {
        return jsonResponse(
          429,
          { error: 'تم تجاوز الحد المسموح من الطلبات. حاول بعد دقيقة.', retryAfterSec: rateCheck.retryAfterSec },
          { ...corsHeaders, 'Retry-After': String(rateCheck.retryAfterSec) }
        );
      }

      const body = await readJsonSafely(request);
      if (!body) {
        return jsonResponse(400, { error: 'بيانات الطلب غير صالحة.' }, corsHeaders);
      }

      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        return jsonResponse(400, { error: 'صيغة معرف الجهاز غير صالحة.' }, corsHeaders);
      }

      const rawHw = typeof body.hardwareToken === 'string' ? body.hardwareToken.trim().toUpperCase() : '';
      const hardwareToken = HARDWARE_TOKEN_REGEX.test(rawHw) ? rawHw : null;

      // Return active certificate immediately if device is already licensed
      const licenseRow = await env.DB
        .prepare('SELECT certificate_json FROM licenses WHERE device_id = ? AND status = ? LIMIT 1')
        .bind(deviceId, 'active')
        .first<{ certificate_json: string }>();

      if (licenseRow?.certificate_json) {
        try {
          const certificate = JSON.parse(licenseRow.certificate_json);
          return jsonResponse(
            200,
            {
              deviceId,
              licensed: true,
              certificate,
              serverNow: nowMs,
              expired: false,
              daysRemaining: 9999,
            },
            corsHeaders
          );
        } catch {
          // Fall through to trial check if malformed
        }
      }

      const existingByDevice = await env.DB
        .prepare(
          'SELECT trial_started_at, hardware_token, last_seen_at FROM device_trials WHERE device_id = ? LIMIT 1'
        )
        .bind(deviceId)
        .first<{ trial_started_at: number; hardware_token: string | null; last_seen_at: number }>();

      let existingAnchor: { trial_started_at: number } | null = null;
      let existingByHwTrial: { trial_started_at: number } | null = null;

      const effectiveHw = hardwareToken || existingByDevice?.hardware_token || null;
      if (effectiveHw) {
        existingAnchor = await env.DB
          .prepare('SELECT trial_started_at FROM hardware_trial_anchors WHERE hardware_token = ? LIMIT 1')
          .bind(effectiveHw)
          .first<{ trial_started_at: number }>();

        existingByHwTrial = await env.DB
          .prepare(
            'SELECT MIN(trial_started_at) AS trial_started_at FROM device_trials WHERE hardware_token = ?'
          )
          .bind(effectiveHw)
          .first<{ trial_started_at: number }>();
      }

      const candidates = [
        existingByDevice?.trial_started_at,
        existingAnchor?.trial_started_at,
        existingByHwTrial?.trial_started_at,
      ].filter((v): v is number => typeof v === 'number' && v > 0);

      const matchedExisting = candidates.length > 0;
      const authoritativeStart = matchedExisting ? Math.min(...candidates) : nowMs;
      const trialExpiresAt = authoritativeStart + TRIAL_DURATION_MS;
      const msRemaining = Math.max(0, trialExpiresAt - nowMs);
      const expired = msRemaining <= 0;
      const daysRemaining = expired ? 0 : Math.ceil(msRemaining / (24 * 60 * 60 * 1000));
      const isoNow = new Date(nowMs).toISOString();

      const batchStatements = [];
      if (effectiveHw) {
        batchStatements.push(
          env.DB
            .prepare(
              `INSERT INTO hardware_trial_anchors (
                 hardware_token, first_device_id, trial_started_at, trial_expires_at, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(hardware_token) DO UPDATE SET
                 trial_started_at = MIN(hardware_trial_anchors.trial_started_at, excluded.trial_started_at),
                 trial_expires_at = MIN(hardware_trial_anchors.trial_expires_at, excluded.trial_expires_at),
                 updated_at = excluded.updated_at`
            )
            .bind(effectiveHw, deviceId, authoritativeStart, trialExpiresAt, isoNow, isoNow)
        );
      }

      batchStatements.push(
        env.DB
          .prepare(
            `INSERT INTO device_trials (
               device_id, hardware_token, trial_started_at, trial_expires_at, last_seen_at, sync_count, is_blocked, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
             ON CONFLICT(device_id) DO UPDATE SET
               hardware_token = COALESCE(device_trials.hardware_token, excluded.hardware_token),
               trial_started_at = MIN(device_trials.trial_started_at, excluded.trial_started_at),
               trial_expires_at = MIN(device_trials.trial_expires_at, excluded.trial_expires_at),
               last_seen_at = MAX(device_trials.last_seen_at, excluded.last_seen_at),
               sync_count = device_trials.sync_count + 1,
               is_blocked = CASE
                 WHEN MAX(device_trials.last_seen_at, excluded.last_seen_at) >= MIN(device_trials.trial_expires_at, excluded.trial_expires_at)
                 THEN 1 ELSE 0
               END,
               updated_at = excluded.updated_at`
          )
          .bind(
            deviceId,
            effectiveHw,
            authoritativeStart,
            trialExpiresAt,
            nowMs,
            expired ? 1 : 0,
            isoNow,
            isoNow
          )
      );

      await env.DB.batch(batchStatements);

      return jsonResponse(
        200,
        {
          deviceId,
          licensed: false,
          matchedExisting,
          trialStartedAt: authoritativeStart,
          trialExpiresAt,
          serverNow: nowMs,
          expired,
          daysRemaining,
        },
        corsHeaders
      );
    }

    // 2b. Safe Admin Self-Test Signing Endpoint (NO license created, ZERO D1 writes on valid calls)
    if (request.method === 'POST' && pathname === '/api/licenses/test-sign') {
      const failBucketKey = `adm_fail:${ipHash}`;
      if (await isRateLimitBlocked(env.DB, failBucketKey, nowMs)) {
        return jsonResponse(
          429,
          { error: 'تم حظر المحاولات المتكررة مؤقتاً لحماية لوحة الإدارة.' },
          corsHeaders
        );
      }

      const expectedAdminToken = (env.ACTIVATOR_ADMIN_TOKEN || '').trim();
      if (!expectedAdminToken) {
        return jsonResponse(
          503,
          { error: 'خادم التوقيع غير مكتمل الإعداد (ACTIVATOR_ADMIN_TOKEN مفقود).' },
          corsHeaders
        );
      }

      const authHeader = request.headers.get('authorization') || '';
      const providedToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const tokenMatches = await timingSafeTokenMatches(providedToken, expectedAdminToken);
      if (!tokenMatches) {
        await checkAndIncrementRateLimit(
          env.DB,
          failBucketKey,
          nowMs,
          ADMIN_FAIL_WINDOW_MS,
          ADMIN_FAIL_MAX_ATTEMPTS,
          true
        );
        return jsonResponse(
          401,
          { error: 'رمز الإدارة (Admin Token) غير صحيح أو غير مصرح به.' },
          corsHeaders
        );
      }

      // Only accept a strict hex nonce for replay protection; ignore any payload/deviceId fields
      // so this endpoint can NEVER be abused to sign a real ALSADIQ-LIC-V1 license certificate.
      const body = await readJsonSafely(request);
      if (!body) {
        return jsonResponse(400, { error: 'بيانات الطلب غير صالحة.' }, corsHeaders);
      }
      const rawNonce = typeof body.nonce === 'string' ? body.nonce.trim().toLowerCase() : '';
      const clientNonce = SELFTEST_NONCE_REGEX.test(rawNonce) ? rawNonce : '';
      const serverNonce = generateServerNonceHex(16);
      const testedAt = new Date(nowMs).toISOString();
      const testMessage = [
        SELFTEST_MESSAGE_PREFIX,
        testedAt,
        serverNonce,
        ...(clientNonce ? [clientNonce] : []),
      ].join('|');

      let signature: string;
      try {
        signature = await signEd25519Base64(testMessage, env.LICENSE_ED25519_PRIVATE_KEY);
      } catch (err: any) {
        return jsonResponse(
          503,
          { error: err?.message || 'تعذر استخدام مفتاح التوقيع الخاص في الخادم.' },
          corsHeaders
        );
      }

      return jsonResponse(
        200,
        {
          ok: true,
          mode: 'selftest_no_license',
          algorithm: 'Ed25519',
          message: testMessage,
          signature,
          testedAt,
          dbWritten: false,
        },
        corsHeaders
      );
    }

    // 3. Admin License Issuance Endpoint (strictly authenticated via Cloudflare Secret)
    if (request.method === 'POST' && pathname === '/api/licenses/issue') {
      const failBucketKey = `adm_fail:${ipHash}`;
      if (await isRateLimitBlocked(env.DB, failBucketKey, nowMs)) {
        return jsonResponse(
          429,
          { error: 'تم حظر المحاولات المتكررة مؤقتاً لحماية لوحة الإدارة.' },
          corsHeaders
        );
      }

      const expectedAdminToken = (env.ACTIVATOR_ADMIN_TOKEN || '').trim();
      if (!expectedAdminToken) {
        return jsonResponse(
          503,
          { error: 'خادم التوقيع غير مكتمل الإعداد (ACTIVATOR_ADMIN_TOKEN مفقود).' },
          corsHeaders
        );
      }

      const authHeader = request.headers.get('authorization') || '';
      const providedToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const tokenMatches = await timingSafeTokenMatches(providedToken, expectedAdminToken);
      if (!tokenMatches) {
        await checkAndIncrementRateLimit(
          env.DB,
          failBucketKey,
          nowMs,
          ADMIN_FAIL_WINDOW_MS,
          ADMIN_FAIL_MAX_ATTEMPTS,
          true
        );
        return jsonResponse(
          401,
          { error: 'رمز الإدارة (Admin Token) غير صحيح أو غير مصرح به.' },
          corsHeaders
        );
      }

      const body = await readJsonSafely(request);
      if (!body) {
        return jsonResponse(400, { error: 'بيانات الطلب غير صالحة.' }, corsHeaders);
      }

      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        return jsonResponse(
          400,
          { error: 'صيغة معرف الجهاز غير صالحة. المتوقع ASQ-XXXX-XXXX-XXXX-XXXX.' },
          corsHeaders
        );
      }

      const allowReissue = body.allowReissue === true;
      const existingLicense = await env.DB
        .prepare('SELECT certificate_json, status FROM licenses WHERE device_id = ? LIMIT 1')
        .bind(deviceId)
        .first<{ certificate_json: string; status: string }>();

      if (existingLicense && existingLicense.status === 'active' && !allowReissue) {
        let parsedExisting: LicenseCertificate | null = null;
        try {
          parsedExisting = JSON.parse(existingLicense.certificate_json);
        } catch {
          parsedExisting = null;
        }
        return jsonResponse(
          409,
          {
            error:
              'يوجد ترخيص فعّال مسجّل مسبقاً لهذا الجهاز. لمنع الإصدار المكرر بالخطأ، فعّل خيار إعادة الإصدار إذا أردت استبداله.',
            alreadyIssued: true,
            existingCertificate: parsedExisting,
          },
          corsHeaders
        );
      }

      const plan: LicenseCertificate['plan'] =
        body.plan === 'commercial_lifetime' ? 'commercial_lifetime' : 'permanent';
      const merchantName = (typeof body.merchantName === 'string' ? body.merchantName : '')
        .trim()
        .slice(0, 120);
      const notes = (typeof body.notes === 'string' ? body.notes : '').trim().slice(0, 240);
      const licenseId = generateLicenseId(nowMs);
      const issuedAt = new Date(nowMs).toISOString();

      const payload = formatLicensePayload({
        licenseId,
        deviceId,
        plan,
        issuedAt,
        merchantName,
        notes,
      });

      let signature: string;
      try {
        signature = await signEd25519Base64(payload, env.LICENSE_ED25519_PRIVATE_KEY);
      } catch (err: any) {
        return jsonResponse(
          503,
          { error: err?.message || 'تعذر استخدام مفتاح التوقيع الخاص في الخادم.' },
          corsHeaders
        );
      }

      const certificate: LicenseCertificate = {
        product: 'alsadiq',
        version: 1,
        licenseId,
        deviceId,
        plan,
        issuedAt,
        ...(merchantName ? { merchantName } : {}),
        ...(notes ? { notes } : {}),
        signature,
      };
      const certificateJson = JSON.stringify(certificate);
      const isReplacement = Boolean(existingLicense);

      if (!allowReissue) {
        const insertRes = await env.DB
          .prepare(
            `INSERT INTO licenses (
               device_id, license_id, plan, merchant_name, notes, issued_at, certificate_json, status, reissued_count, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)
             ON CONFLICT(device_id) DO NOTHING`
          )
          .bind(
            deviceId,
            licenseId,
            plan,
            merchantName,
            notes,
            issuedAt,
            certificateJson,
            issuedAt,
            issuedAt
          )
          .run();

        if ((insertRes.meta?.changes ?? 0) === 0) {
          return jsonResponse(
            409,
            {
              error: 'تم إصدار ترخيص لهذا الجهاز بالفعل في طلب متزامن.',
              alreadyIssued: true,
            },
            corsHeaders
          );
        }

        await env.DB
          .prepare(
            `INSERT INTO license_issuance_logs (
               license_id, device_id, action, plan, merchant_name, notes, actor, ip_hash, created_at
             ) VALUES (?, ?, 'issue', ?, ?, ?, 'admin_activator', ?, ?)`
          )
          .bind(licenseId, deviceId, plan, merchantName, notes, ipHash, issuedAt)
          .run();
      } else {
        await env.DB.batch([
          env.DB
            .prepare(
              `INSERT INTO licenses (
                 device_id, license_id, plan, merchant_name, notes, issued_at, certificate_json, status, reissued_count, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, ?)
               ON CONFLICT(device_id) DO UPDATE SET
                 license_id = excluded.license_id,
                 plan = excluded.plan,
                 merchant_name = excluded.merchant_name,
                 notes = excluded.notes,
                 issued_at = excluded.issued_at,
                 certificate_json = excluded.certificate_json,
                 status = 'active',
                 reissued_count = licenses.reissued_count + 1,
                 updated_at = excluded.updated_at`
            )
            .bind(
              deviceId,
              licenseId,
              plan,
              merchantName,
              notes,
              issuedAt,
              certificateJson,
              issuedAt,
              issuedAt
            ),
          env.DB
            .prepare(
              `INSERT INTO license_issuance_logs (
                 license_id, device_id, action, plan, merchant_name, notes, actor, ip_hash, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, 'admin_activator', ?, ?)`
            )
            .bind(
              licenseId,
              deviceId,
              isReplacement ? 'reissue' : 'issue',
              plan,
              merchantName,
              notes,
              ipHash,
              issuedAt
            ),
        ]);
      }

      return jsonResponse(200, { certificate, reissued: isReplacement && allowReissue }, corsHeaders);
    }

    // 4. Online Device Activation Lookup
    if (request.method === 'POST' && pathname === '/api/licenses/activate') {
      const rateCheck = await checkAndIncrementRateLimit(
        env.DB,
        `pub:${ipHash}`,
        nowMs,
        PUBLIC_WINDOW_MS,
        PUBLIC_MAX_REQUESTS
      );
      if (!rateCheck.allowed) {
        return jsonResponse(
          429,
          { error: 'تم تجاوز الحد المسموح من الطلبات. حاول بعد دقيقة.', retryAfterSec: rateCheck.retryAfterSec },
          { ...corsHeaders, 'Retry-After': String(rateCheck.retryAfterSec) }
        );
      }

      const body = await readJsonSafely(request);
      if (!body) {
        return jsonResponse(400, { error: 'بيانات الطلب غير صالحة.' }, corsHeaders);
      }

      const deviceId = String(body.deviceId || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        return jsonResponse(400, { error: 'صيغة معرف الجهاز غير صالحة.' }, corsHeaders);
      }

      const row = await env.DB
        .prepare('SELECT certificate_json FROM licenses WHERE device_id = ? AND status = ? LIMIT 1')
        .bind(deviceId, 'active')
        .first<{ certificate_json: string }>();

      if (!row?.certificate_json) {
        return jsonResponse(404, { error: 'لا يوجد ترخيص صادر لهذا الجهاز بعد.' }, corsHeaders);
      }

      return jsonResponse(200, { certificate: JSON.parse(row.certificate_json) }, corsHeaders);
    }

    // 5. Background Device Verify Endpoint
    if (request.method === 'GET' && pathname === '/api/licenses/verify') {
      const rateCheck = await checkAndIncrementRateLimit(
        env.DB,
        `pub:${ipHash}`,
        nowMs,
        PUBLIC_WINDOW_MS,
        PUBLIC_MAX_REQUESTS
      );
      if (!rateCheck.allowed) {
        return jsonResponse(
          429,
          { error: 'تم تجاوز الحد المسموح من الطلبات.', retryAfterSec: rateCheck.retryAfterSec },
          { ...corsHeaders, 'Retry-After': String(rateCheck.retryAfterSec) }
        );
      }

      const deviceId = (reqUrl.searchParams.get('deviceId') || '').trim().toUpperCase();
      if (!DEVICE_ID_REGEX.test(deviceId)) {
        return jsonResponse(400, { error: 'صيغة معرف الجهاز غير صالحة.' }, corsHeaders);
      }

      const row = await env.DB
        .prepare('SELECT certificate_json FROM licenses WHERE device_id = ? AND status = ? LIMIT 1')
        .bind(deviceId, 'active')
        .first<{ certificate_json: string }>();

      if (!row?.certificate_json) {
        return jsonResponse(404, { licensed: false }, corsHeaders);
      }

      return jsonResponse(
        200,
        { licensed: true, certificate: JSON.parse(row.certificate_json) },
        corsHeaders
      );
    }

    return jsonResponse(404, { error: 'Endpoint not found' }, corsHeaders);
  };
}

const defaultWorkerHandler = createWorkerHandler();

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return defaultWorkerHandler(request, env);
  },
};
