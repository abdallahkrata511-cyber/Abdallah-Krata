import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  LicenseCertificate,
  verifySignedCertificate,
} from './ed25519';

export const TRIAL_DURATION_DAYS = 7;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;
export const CLOCK_ROLLBACK_TOLERANCE_MS = 60 * 60 * 1000; // 1 hour grace for DST/NTP

export type LicenseAccessStatus =
  | 'licensed'
  | 'trial'
  | 'trial_unverified'
  | 'expired'
  | 'tampered';

export interface LicenseState {
  status: LicenseAccessStatus;
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt: number;
  trialExpiresAt: number;
  daysRemaining: number;
  hoursRemaining: number;
  clockTampered: boolean;
  trialVerifiedByServer: boolean;
  isLicensed: boolean;
  isBlocked: boolean;
  certificate: LicenseCertificate | null;
  badgeText: string;
  verificationError?: string;
}

interface NativeGuardRawState {
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt: number;
  lastSeenAt: number;
  now: number;
  clockTampered: boolean;
  trialVerifiedByServer?: boolean;
  licenseCertJson: string;
}

interface NativeLicenseGuardPlugin {
  getState(): Promise<NativeGuardRawState>;
  saveTrialSync(options: { serverTrialStartedAt: number; serverNow: number }): Promise<{ saved: boolean }>;
  saveLicenseCertificate(options: { certJson: string }): Promise<{ saved: boolean }>;
  clearLicenseCertificate(): Promise<{ cleared: boolean }>;
}

const NativeLicenseGuard = registerPlugin<NativeLicenseGuardPlugin>('LicenseGuard');

// Isolated web/Node guard storage — completely separate from accounting SQLite/STORAGE_KEYS backups
const WEB_GUARD_STORAGE_KEY = 'alsadiq_guard_v1';
let memoryGuardStore: {
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt: number;
  lastSeenAt: number;
  trialVerifiedByServer: boolean;
  licenseCertJson: string;
} | null = null;

function generateWebDeviceId(): string {
  const randomBytes = new Uint8Array(8);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < 8; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(randomBytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
  return `ASQ-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

function readWebGuardStore(nowMs: number): {
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt: number;
  lastSeenAt: number;
  trialVerifiedByServer: boolean;
  licenseCertJson: string;
} {
  let raw: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') {
      raw = localStorage.getItem(WEB_GUARD_STORAGE_KEY);
    }
  } catch {
    raw = null;
  }

  let parsed = memoryGuardStore;
  if (raw) {
    try {
      const candidate = JSON.parse(raw);
      if (candidate && typeof candidate === 'object') {
        parsed = candidate;
      }
    } catch {
      // ignore corrupted web store
    }
  }

  const next = {
    deviceId:
      parsed?.deviceId && /^ASQ-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(parsed.deviceId)
        ? parsed.deviceId
        : generateWebDeviceId(),
    hardwareToken:
      parsed?.hardwareToken && /^HWD-[A-F0-9]{24}$/.test(parsed.hardwareToken)
        ? parsed.hardwareToken
        : undefined,
    trialStartedAt:
      typeof parsed?.trialStartedAt === 'number' && parsed.trialStartedAt > 0
        ? parsed.trialStartedAt
        : nowMs,
    lastSeenAt:
      typeof parsed?.lastSeenAt === 'number' && parsed.lastSeenAt > 0
        ? parsed.lastSeenAt
        : nowMs,
    trialVerifiedByServer: Boolean(parsed?.trialVerifiedByServer),
    licenseCertJson:
      typeof parsed?.licenseCertJson === 'string' ? parsed.licenseCertJson : '',
  };

  memoryGuardStore = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WEB_GUARD_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

function writeWebGuardStore(next: {
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt: number;
  lastSeenAt: number;
  trialVerifiedByServer: boolean;
  licenseCertJson: string;
}): void {
  memoryGuardStore = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(WEB_GUARD_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
}

export function resetWebGuardForTests(): void {
  memoryGuardStore = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(WEB_GUARD_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function setWebGuardIdentityForTests(identity: {
  deviceId: string;
  hardwareToken?: string;
  trialStartedAt?: number;
  trialVerifiedByServer?: boolean;
}): void {
  const existing = readWebGuardStore(Date.now());
  writeWebGuardStore({
    ...existing,
    deviceId: identity.deviceId,
    hardwareToken: identity.hardwareToken,
    trialStartedAt: identity.trialStartedAt ?? existing.trialStartedAt,
    trialVerifiedByServer: identity.trialVerifiedByServer ?? existing.trialVerifiedByServer,
  });
}

async function fetchRawGuardState(nowOverrideMs?: number): Promise<NativeGuardRawState> {
  if (Capacitor.isNativePlatform()) {
    try {
      const nativeState = await NativeLicenseGuard.getState();
      if (nowOverrideMs !== undefined) {
        return {
          ...nativeState,
          now: nowOverrideMs,
        };
      }
      return nativeState;
    } catch (err) {
      console.warn('Native LicenseGuard fallback activated:', err);
    }
  }

  const now = nowOverrideMs ?? Date.now();
  const stored = readWebGuardStore(now);
  let clockTampered = false;
  let updatedLastSeen = stored.lastSeenAt;

  if (stored.lastSeenAt > 0 && now + CLOCK_ROLLBACK_TOLERANCE_MS < stored.lastSeenAt) {
    clockTampered = true;
  } else if (now > stored.lastSeenAt) {
    updatedLastSeen = now;
    writeWebGuardStore({ ...stored, lastSeenAt: updatedLastSeen });
  }

  return {
    deviceId: stored.deviceId,
    hardwareToken: stored.hardwareToken,
    trialStartedAt: stored.trialStartedAt,
    lastSeenAt: updatedLastSeen,
    now,
    clockTampered,
    trialVerifiedByServer: stored.trialVerifiedByServer,
    licenseCertJson: stored.licenseCertJson,
  };
}

export function getConfiguredLicenseApiUrl(overrideUrl?: string): string {
  if (overrideUrl && overrideUrl.trim()) {
    return overrideUrl.trim().replace(/\/+$/, '');
  }
  try {
    const val = (import.meta as any)?.env?.VITE_LICENSE_API_URL;
    if (typeof val === 'string' && val.trim()) {
      return val.trim().replace(/\/+$/, '');
    }
  } catch {
    // ignore
  }
  if (typeof process !== 'undefined' && process.env?.VITE_LICENSE_API_URL) {
    return process.env.VITE_LICENSE_API_URL.trim().replace(/\/+$/, '');
  }
  return '';
}

export function getConfiguredSupportWhatsApp(): string {
  try {
    const val = (import.meta as any)?.env?.VITE_SUPPORT_WHATSAPP;
    if (typeof val === 'string' && val.trim()) {
      return val.replace(/[^0-9]/g, '');
    }
  } catch {
    // ignore
  }
  if (typeof process !== 'undefined' && process.env?.VITE_SUPPORT_WHATSAPP) {
    return process.env.VITE_SUPPORT_WHATSAPP.replace(/[^0-9]/g, '');
  }
  return '';
}

export function buildWhatsAppActivationUrl(deviceId: string, merchantName?: string): string {
  const storeText = merchantName?.trim() ? `\nاسم المتجر: ${merchantName.trim()}` : '';
  const msg = `السلام عليكم، أرغب بتفعيل النسخة التجارية الدائمة من تطبيق الصادق.\nمعرف الجهاز: ${deviceId}${storeText}`;
  const phone = getConfiguredSupportWhatsApp();
  const base = phone ? `https://wa.me/${phone}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(msg)}`;
}

export const LicensingService = {
  async getLicenseState(options?: {
    nowMs?: number;
    publicKeyHex?: string;
    apiUrl?: string;
    skipServerTrialRequirement?: boolean;
  }): Promise<LicenseState> {
    const raw = await fetchRawGuardState(options?.nowMs);
    const trialStartedAt = raw.trialStartedAt || raw.now;
    const trialExpiresAt = trialStartedAt + TRIAL_DURATION_MS;
    const trialVerifiedByServer = Boolean(raw.trialVerifiedByServer);

    let verifiedCert: LicenseCertificate | null = null;
    let verificationError: string | undefined;

    if (raw.licenseCertJson && raw.licenseCertJson.trim()) {
      try {
        const parsed = JSON.parse(raw.licenseCertJson);
        const check = verifySignedCertificate(parsed, raw.deviceId, options?.publicKeyHex);
        if (check.valid && check.certificate) {
          verifiedCert = check.certificate;
        } else {
          verificationError = check.reason;
        }
      } catch {
        verificationError = 'ملف الترخيص المحفوظ غير صالح.';
      }
    }

    if (verifiedCert) {
      return {
        status: 'licensed',
        deviceId: raw.deviceId,
        hardwareToken: raw.hardwareToken,
        trialStartedAt,
        trialExpiresAt,
        daysRemaining: 9999,
        hoursRemaining: 9999,
        clockTampered: false,
        trialVerifiedByServer: true,
        isLicensed: true,
        isBlocked: false,
        certificate: verifiedCert,
        badgeText: 'مرخّص بالكامل • نسخة دائمة',
      };
    }

    if (raw.clockTampered) {
      return {
        status: 'tampered',
        deviceId: raw.deviceId,
        hardwareToken: raw.hardwareToken,
        trialStartedAt,
        trialExpiresAt,
        daysRemaining: 0,
        hoursRemaining: 0,
        clockTampered: true,
        trialVerifiedByServer,
        isLicensed: false,
        isBlocked: true,
        certificate: null,
        badgeText: 'مقفل • تم رصد تغيير في ساعة الجهاز',
        verificationError:
          verificationError ||
          'تم رصد إرجاع لتاريخ وساعة الجهاز أثناء الفترة التجريبية. أعد ضبط الوقت التلقائي أو فعّل الترخيص الدائم.',
      };
    }

    const hasServerApi = Boolean(getConfiguredLicenseApiUrl(options?.apiUrl));
    if (hasServerApi && !trialVerifiedByServer && !options?.skipServerTrialRequirement) {
      return {
        status: 'trial_unverified',
        deviceId: raw.deviceId,
        hardwareToken: raw.hardwareToken,
        trialStartedAt,
        trialExpiresAt,
        daysRemaining: 0,
        hoursRemaining: 0,
        clockTampered: false,
        trialVerifiedByServer: false,
        isLicensed: false,
        isBlocked: true,
        certificate: null,
        badgeText: 'بانتظار تفعيل التجربة لأول مرة',
        verificationError,
      };
    }

    const msRemaining = Math.max(0, trialExpiresAt - raw.now);
    const isExpired = msRemaining <= 0;
    const hoursRemaining = isExpired ? 0 : Math.ceil(msRemaining / (60 * 60 * 1000));
    const daysRemaining = isExpired ? 0 : Math.ceil(msRemaining / (24 * 60 * 60 * 1000));

    if (isExpired) {
      return {
        status: 'expired',
        deviceId: raw.deviceId,
        hardwareToken: raw.hardwareToken,
        trialStartedAt,
        trialExpiresAt,
        daysRemaining: 0,
        hoursRemaining: 0,
        clockTampered: false,
        trialVerifiedByServer,
        isLicensed: false,
        isBlocked: true,
        certificate: null,
        badgeText: 'انتهت الفترة التجريبية (7 أيام)',
        verificationError,
      };
    }

    return {
      status: 'trial',
      deviceId: raw.deviceId,
      hardwareToken: raw.hardwareToken,
      trialStartedAt,
      trialExpiresAt,
      daysRemaining,
      hoursRemaining,
      clockTampered: false,
      trialVerifiedByServer,
      isLicensed: false,
      isBlocked: false,
      certificate: null,
      badgeText: `تجريبي • متبقي ${daysRemaining} ${daysRemaining === 1 ? 'يوم' : 'أيام'}`,
      verificationError,
    };
  },

  async syncTrialWithServer(options?: {
    apiUrl?: string;
    publicKeyHex?: string;
  }): Promise<{ synced: boolean; message?: string; state?: LicenseState }> {
    const apiUrl = getConfiguredLicenseApiUrl(options?.apiUrl);
    if (!apiUrl) {
      return {
        synced: false,
        message: 'رابط خادم الترخيص غير مهيأ.',
        state: await this.getLicenseState(options),
      };
    }

    const raw = await fetchRawGuardState();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;

    try {
      const response = await fetch(`${apiUrl}/api/licenses/trial/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: raw.deviceId,
          hardwareToken: raw.hardwareToken || '',
        }),
        signal: controller?.signal,
      });

      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          synced: false,
          message: body?.error || `تعذر التحقق من الخادم (${response.status}).`,
        };
      }

      if (body?.certificate) {
        const applied = await this.activateWithCertificate(JSON.stringify(body.certificate), {
          publicKeyHex: options?.publicKeyHex,
        });
        if (applied.success && applied.state) {
          return { synced: true, message: applied.message, state: applied.state };
        }
      }

      const serverTrialStartedAt = Number(body?.trialStartedAt || 0);
      const serverNow = Number(body?.serverNow || Date.now());

      if (serverTrialStartedAt > 0) {
        if (Capacitor.isNativePlatform()) {
          await NativeLicenseGuard.saveTrialSync({ serverTrialStartedAt, serverNow });
        } else {
          const store = readWebGuardStore(serverNow);
          const authoritativeStart =
            store.trialStartedAt > 0 && store.trialStartedAt < serverTrialStartedAt
              ? store.trialStartedAt
              : serverTrialStartedAt;
          writeWebGuardStore({
            ...store,
            trialStartedAt: authoritativeStart,
            lastSeenAt: Math.max(store.lastSeenAt, serverNow),
            trialVerifiedByServer: true,
          });
        }
      }

      const nextState = await this.getLicenseState({
        nowMs: serverNow,
        publicKeyHex: options?.publicKeyHex,
        apiUrl,
      });
      return {
        synced: true,
        state: nextState,
        message: nextState.isBlocked
          ? 'انتهت الفترة التجريبية المسجلة مسبقاً لهذا الجهاز.'
          : 'تم التحقق من الفترة التجريبية بنجاح — يمكنك الآن العمل أوفلاين.',
      };
    } catch (err: any) {
      return {
        synced: false,
        message:
          err?.name === 'AbortError'
            ? 'انتهت مهلة الاتصال بخادم التحقق.'
            : 'يرجى التأكد من اتصال الإنترنت لإتمام التحقق الأولي من الخادم.',
      };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  },

  async activateWithCertificate(
    rawCertText: string,
    options?: { publicKeyHex?: string; nowMs?: number; apiUrl?: string }
  ): Promise<{ success: boolean; message: string; state?: LicenseState }> {
    const trimmed = (rawCertText || '').trim();
    if (!trimmed) {
      return { success: false, message: 'يرجى لصق نص شهادة الترخيص أو اختيار ملف الشهادة.' };
    }

    let parsed: any;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { success: false, message: 'تعذر قراءة الشهادة: الصيغة ليست JSON صالحة.' };
    }

    const raw = await fetchRawGuardState(options?.nowMs);
    const check = verifySignedCertificate(parsed, raw.deviceId, options?.publicKeyHex);
    if (!check.valid || !check.certificate) {
      return {
        success: false,
        message: check.reason || 'فشل التحقق الرقمي من شهادة الترخيص.',
      };
    }

    const canonicalJson = JSON.stringify(check.certificate);
    if (Capacitor.isNativePlatform()) {
      await NativeLicenseGuard.saveLicenseCertificate({ certJson: canonicalJson });
    } else {
      const store = readWebGuardStore(options?.nowMs ?? Date.now());
      writeWebGuardStore({ ...store, licenseCertJson: canonicalJson });
    }

    const state = await this.getLicenseState(options);
    return {
      success: true,
      message: 'تم تفعيل النسخة التجارية الدائمة بنجاح! شكراً لثقتكم بتطبيق الصادق.',
      state,
    };
  },

  async activateOnline(options?: {
    apiUrl?: string;
    activationCode?: string;
    merchantName?: string;
    publicKeyHex?: string;
  }): Promise<{ success: boolean; message: string; state?: LicenseState }> {
    const apiUrl = getConfiguredLicenseApiUrl(options?.apiUrl);
    if (!apiUrl) {
      return {
        success: false,
        message:
          'خادم التفعيل الأونلاين غير مهيأ في هذه النسخة. يمكنك التفعيل أوفلاين بلصق شهادة الترخيص الموقعة.',
      };
    }

    const raw = await fetchRawGuardState();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 10000) : null;

    try {
      const response = await fetch(`${apiUrl}/api/licenses/activate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId: raw.deviceId,
          hardwareToken: raw.hardwareToken || '',
          activationCode: options?.activationCode?.trim() || '',
          merchantName: options?.merchantName?.trim() || '',
        }),
        signal: controller?.signal,
      });

      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        return {
          success: false,
          message: body?.error || `تعذر التفعيل عبر الخادم (رمز الحالة ${response.status}).`,
        };
      }

      const certCandidate = body?.certificate || body;
      return await this.activateWithCertificate(JSON.stringify(certCandidate), {
        publicKeyHex: options?.publicKeyHex,
        apiUrl,
      });
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      return {
        success: false,
        message: isAbort
          ? 'انتهت مهلة الاتصال بخادم الترخيص. تأكد من الإنترنت أو استخدم شهادة التفعيل أوفلاين.'
          : 'لا يوجد اتصال بالخادم حالياً. يمكنك استخدام التفعيل الأوفلاين بشهادة الترخيص الموقعة.',
      };
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  },

  async refreshLicenseOnlineNonBlocking(options?: {
    apiUrl?: string;
    publicKeyHex?: string;
  }): Promise<LicenseState | null> {
    const apiUrl = getConfiguredLicenseApiUrl(options?.apiUrl);
    if (!apiUrl || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return null;
    }

    try {
      const syncRes = await this.syncTrialWithServer(options);
      if (syncRes.synced && syncRes.state) {
        return syncRes.state;
      }

      const raw = await fetchRawGuardState();
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), 5000) : null;
      try {
        const res = await fetch(
          `${apiUrl}/api/licenses/verify?deviceId=${encodeURIComponent(raw.deviceId)}`,
          { signal: controller?.signal }
        );
        if (!res.ok) return null;
        const body = await res.json().catch(() => null);
        if (body?.certificate) {
          const applied = await this.activateWithCertificate(JSON.stringify(body.certificate), {
            publicKeyHex: options?.publicKeyHex,
            apiUrl,
          });
          return applied.state || null;
        }
        return null;
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
    } catch {
      return null;
    }
  },
};
