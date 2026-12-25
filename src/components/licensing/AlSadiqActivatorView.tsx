import React, { useState } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  Download,
  Send,
  ArrowRight,
  Eye,
  EyeOff,
  AlertCircle,
  MessageCircle,
  Activity,
  CheckCircle2,
  XCircle,
  Loader2,
} from 'lucide-react';
import {
  LicenseCertificate,
  decodeKeyOrSigBytes,
  getConfiguredPublicKeyHex,
  verifyEd25519Signature,
} from '../../services/ed25519';
import {
  generateLocalEd25519CredentialsWebCrypto,
  verifyKeyPairCompatibility,
  type GeneratedWebCryptoEd25519Credentials,
} from '../../services/ed25519Keygen';
import { getConfiguredLicenseApiUrl } from '../../services/licensing';

const DEFAULT_WORKER_API_URL = 'https://alsadiq-license-worker.abdallahkrata5-11.workers.dev';
const SELFTEST_MESSAGE_PREFIX = 'ALSADIQ-SELFTEST-V1|';

interface IssuedRecord {
  certificate: LicenseCertificate;
  createdAt: string;
}

interface SelfTestStep {
  status: 'pass' | 'fail' | 'skipped';
  label: string;
  detail: string;
}

interface ServerSelfTestReport {
  overallOk: boolean;
  testedAt: string;
  keySource: 'VITE_LICENSE_PUBLIC_KEY' | 'manual' | 'missing';
  keyFingerprint?: string;
  steps: {
    connectivity: SelfTestStep;
    signing: SelfTestStep;
    verification: SelfTestStep;
  };
}

function generateClientNonceHex(byteLength: number = 16): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function maskPublicKey(hex: string): string {
  const clean = hex.trim().toLowerCase();
  if (clean.length < 16) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-6)}`;
}

export const AlSadiqActivatorView: React.FC<{ onExit?: () => void }> = ({ onExit }) => {
  // SECURITY: Admin Bearer Token & API URL remain strictly in React memory state (never localStorage/sessionStorage).
  const envPublicKeyHex = getConfiguredPublicKeyHex();
  const [apiUrl, setApiUrl] = useState<string>(
    () => getConfiguredLicenseApiUrl() || DEFAULT_WORKER_API_URL
  );
  const [adminToken, setAdminToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [manualPublicKeyHex, setManualPublicKeyHex] = useState('');

  const [deviceId, setDeviceId] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [plan, setPlan] = useState<'permanent' | 'commercial_lifetime'>('permanent');
  const [notes, setNotes] = useState('');
  const [allowReissue, setAllowReissue] = useState(false);

  const [isIssuing, setIsIssuing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [issuedCert, setIssuedCert] = useState<LicenseCertificate | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [sessionHistory, setSessionHistory] = useState<IssuedRecord[]>([]);

  // Local admin-only key generator state (strictly in React RAM, never persisted or sent)
  const [isKeygenOpen, setIsKeygenOpen] = useState(false);
  const [isGeneratingKeys, setIsGeneratingKeys] = useState(false);
  const [isVerifyingKeys, setIsVerifyingKeys] = useState(false);
  const [generatedKeys, setGeneratedKeys] = useState<GeneratedWebCryptoEd25519Credentials | null>(null);
  const [revealPrivateKeys, setRevealPrivateKeys] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Safe non-issuing Worker connectivity + Ed25519 sign/verify diagnostic state
  const [isTestingServer, setIsTestingServer] = useState(false);
  const [selfTestReport, setSelfTestReport] = useState<ServerSelfTestReport | null>(null);

  const handleTestServerAndSignature = async () => {
    setErrorMsg(null);
    setSelfTestReport(null);

    const cleanBase = apiUrl.trim().replace(/\/+$/, '');
    if (!cleanBase) {
      setErrorMsg('يرجى إدخال رابط خادم التوقيع (Cloudflare Worker URL).');
      return;
    }

    const activePublicKeyHex = envPublicKeyHex || manualPublicKeyHex.trim().toLowerCase();
    const keySource: ServerSelfTestReport['keySource'] = envPublicKeyHex
      ? 'VITE_LICENSE_PUBLIC_KEY'
      : manualPublicKeyHex.trim()
      ? 'manual'
      : 'missing';

    setIsTestingServer(true);

    const makeAbort = (ms: number) => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), ms) : null;
      return { signal: controller?.signal, clear: () => timer && clearTimeout(timer) };
    };

    try {
      // Step 1: Health check (read-only)
      let healthBody: any = null;
      const healthReq = makeAbort(10000);
      try {
        const healthRes = await fetch(`${cleanBase}/api/licenses/health`, {
          method: 'GET',
          signal: healthReq.signal,
        });
        healthBody = await healthRes.json().catch(() => null);
        if (!healthRes.ok || !healthBody?.ok) {
          setSelfTestReport({
            overallOk: false,
            testedAt: new Date().toISOString(),
            keySource,
            keyFingerprint: activePublicKeyHex ? maskPublicKey(activePublicKeyHex) : undefined,
            steps: {
              connectivity: {
                status: 'fail',
                label: 'اتصال Worker وقاعدة D1',
                detail: healthBody?.error || `فشل الفحص (HTTP ${healthRes.status}). تحقق من الرابط وCORS.`,
              },
              signing: {
                status: 'skipped',
                label: 'اختبار التوقيع عبر الخادم',
                detail: 'تم الإيقاف لحين نجاح الاتصال بـ Worker.',
              },
              verification: {
                status: 'skipped',
                label: 'التحقق بالمفتاح العام',
                detail: 'لم يتم التنفيذ.',
              },
            },
          });
          return;
        }
      } catch (err: any) {
        setSelfTestReport({
          overallOk: false,
          testedAt: new Date().toISOString(),
          keySource,
          keyFingerprint: activePublicKeyHex ? maskPublicKey(activePublicKeyHex) : undefined,
          steps: {
            connectivity: {
              status: 'fail',
              label: 'اتصال Worker وقاعدة D1',
              detail:
                err?.name === 'AbortError'
                  ? 'انتهت مهلة الاتصال بالخادم.'
                  : 'تعذر الاتصال بالخادم. تحقق من الإنترنت وإعداد ALLOWED_ORIGINS في Cloudflare.',
            },
            signing: {
              status: 'skipped',
              label: 'اختبار التوقيع عبر الخادم',
              detail: 'تم الإيقاف لحين نجاح الاتصال.',
            },
            verification: {
              status: 'skipped',
              label: 'التحقق بالمفتاح العام',
              detail: 'لم يتم التنفيذ.',
            },
          },
        });
        return;
      } finally {
        healthReq.clear();
      }

      const connectivityStep: SelfTestStep = {
        status:
          healthBody.privateKeyConfigured && healthBody.adminTokenConfigured ? 'pass' : 'fail',
        label: 'اتصال Worker وقاعدة D1',
        detail: `متصل (${healthBody.storage || 'D1'}) • المفتاح الخاص: ${
          healthBody.privateKeyConfigured ? 'مهيأ ✓' : 'مفقود ✕'
        } • رمز الإدارة: ${healthBody.adminTokenConfigured ? 'مهيأ ✓' : 'مفقود ✕'}`,
      };

      if (!healthBody.privateKeyConfigured || !healthBody.adminTokenConfigured) {
        setSelfTestReport({
          overallOk: false,
          testedAt: new Date().toISOString(),
          keySource,
          keyFingerprint: activePublicKeyHex ? maskPublicKey(activePublicKeyHex) : undefined,
          steps: {
            connectivity: connectivityStep,
            signing: {
              status: 'skipped',
              label: 'اختبار التوقيع عبر الخادم',
              detail: 'أضف الأسرار المفقودة في إعدادات Cloudflare Worker أولاً.',
            },
            verification: {
              status: 'skipped',
              label: 'التحقق بالمفتاح العام',
              detail: 'لم يتم التنفيذ.',
            },
          },
        });
        return;
      }

      if (!adminToken.trim()) {
        setSelfTestReport({
          overallOk: false,
          testedAt: new Date().toISOString(),
          keySource,
          keyFingerprint: activePublicKeyHex ? maskPublicKey(activePublicKeyHex) : undefined,
          steps: {
            connectivity: connectivityStep,
            signing: {
              status: 'skipped',
              label: 'اختبار التوقيع عبر الخادم',
              detail: 'أدخل رمز الإدارة السري (Admin Token) لتشغيل اختبار التوقيع.',
            },
            verification: {
              status: 'skipped',
              label: 'التحقق بالمفتاح العام',
              detail: 'بانتظار اختبار التوقيع.',
            },
          },
        });
        return;
      }

      // Step 2: Safe non-issuing Ed25519 sign test (ZERO D1 writes, NO certificate created)
      const clientNonce = generateClientNonceHex(16);
      let signBody: any = null;
      const signReq = makeAbort(10000);
      try {
        const signRes = await fetch(`${cleanBase}/api/licenses/test-sign`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken.trim()}`,
          },
          body: JSON.stringify({ nonce: clientNonce }),
          signal: signReq.signal,
        });
        signBody = await signRes.json().catch(() => null);

        const validResponseShape =
          signRes.ok &&
          signBody?.ok === true &&
          signBody?.mode === 'selftest_no_license' &&
          signBody?.dbWritten === false &&
          !signBody?.certificate &&
          typeof signBody?.message === 'string' &&
          signBody.message.startsWith(SELFTEST_MESSAGE_PREFIX) &&
          signBody.message.includes(clientNonce) &&
          typeof signBody?.signature === 'string';

        if (!validResponseShape) {
          setSelfTestReport({
            overallOk: false,
            testedAt: new Date().toISOString(),
            keySource,
            keyFingerprint: activePublicKeyHex ? maskPublicKey(activePublicKeyHex) : undefined,
            steps: {
              connectivity: connectivityStep,
              signing: {
                status: 'fail',
                label: 'اختبار التوقيع عبر الخادم',
                detail:
                  signBody?.error ||
                  `فشل اختبار التوقيع (HTTP ${signRes.status}). تأكد من نشر آخر نسخة من Worker وصحة رمز الإدارة.`,
              },
              verification: {
                status: 'skipped',
                label: 'التحقق بالمفتاح العام',
                detail: 'تم الإيقاف لعدم وجود توقيع اختبار صالح.',
              },
            },
          });
          return;
        }
      } catch (err: any) {
        setSelfTestReport({
          overallOk: false,
          testedAt: new Date().toISOString(),
          keySource,
          keyFingerprint: activePublicKeyHex ? maskPublicKey(activePublicKeyHex) : undefined,
          steps: {
            connectivity: connectivityStep,
            signing: {
              status: 'fail',
              label: 'اختبار التوقيع عبر الخادم',
              detail:
                err?.name === 'AbortError'
                  ? 'انتهت مهلة طلب اختبار التوقيع.'
                  : 'تعذر الوصول إلى POST /api/licenses/test-sign.',
            },
            verification: {
              status: 'skipped',
              label: 'التحقق بالمفتاح العام',
              detail: 'لم يتم التنفيذ.',
            },
          },
        });
        return;
      } finally {
        signReq.clear();
      }

      const signingStep: SelfTestStep = {
        status: 'pass',
        label: 'اختبار التوقيع عبر الخادم',
        detail: 'نجح التوقيع بـ Ed25519 على رسالة اختبار معزولة • لم يُنشأ ترخيص ولم تتم كتابة في D1 ✓',
      };

      // Step 3: Local Ed25519 signature verification against VITE_LICENSE_PUBLIC_KEY (plus tamper rejection)
      if (!activePublicKeyHex) {
        setSelfTestReport({
          overallOk: false,
          testedAt: signBody.testedAt || new Date().toISOString(),
          keySource: 'missing',
          steps: {
            connectivity: connectivityStep,
            signing: signingStep,
            verification: {
              status: 'fail',
              label: 'التحقق بالمفتاح العام',
              detail:
                'المتغير VITE_LICENSE_PUBLIC_KEY غير مهيأ في هذه النسخة. أضفه في إعدادات بناء Pages أو أدخله مؤقتاً أدناه للاختبار.',
            },
          },
        });
        return;
      }

      const pubBytes = decodeKeyOrSigBytes(activePublicKeyHex, 32);
      const sigBytes = decodeKeyOrSigBytes(signBody.signature, 64);
      if (!pubBytes || !/^[0-9a-f]{64}$/i.test(activePublicKeyHex)) {
        setSelfTestReport({
          overallOk: false,
          testedAt: signBody.testedAt || new Date().toISOString(),
          keySource,
          keyFingerprint: maskPublicKey(activePublicKeyHex),
          steps: {
            connectivity: connectivityStep,
            signing: signingStep,
            verification: {
              status: 'fail',
              label: 'التحقق بالمفتاح العام',
              detail: 'صيغة المفتاح العام غير صالحة (المتوقع 64 خانة Hex).',
            },
          },
        });
        return;
      }
      if (!sigBytes) {
        setSelfTestReport({
          overallOk: false,
          testedAt: signBody.testedAt || new Date().toISOString(),
          keySource,
          keyFingerprint: maskPublicKey(activePublicKeyHex),
          steps: {
            connectivity: connectivityStep,
            signing: signingStep,
            verification: {
              status: 'fail',
              label: 'التحقق بالمفتاح العام',
              detail: 'صيغة التوقيع العائد من الخادم غير صالحة.',
            },
          },
        });
        return;
      }

      const enc = new TextEncoder();
      const msgBytes = enc.encode(signBody.message);
      const tamperedBytes = enc.encode(`${signBody.message}|TAMPERED`);
      const sigValid = verifyEd25519Signature(msgBytes, sigBytes, pubBytes);
      const tamperRejected = !verifyEd25519Signature(tamperedBytes, sigBytes, pubBytes);

      const verificationOk = sigValid && tamperRejected;
      const sourceLabel =
        keySource === 'VITE_LICENSE_PUBLIC_KEY' ? 'VITE_LICENSE_PUBLIC_KEY' : 'المفتاح المُدخل مؤقتاً';

      setSelfTestReport({
        overallOk: verificationOk,
        testedAt: signBody.testedAt || new Date().toISOString(),
        keySource,
        keyFingerprint: maskPublicKey(activePublicKeyHex),
        steps: {
          connectivity: connectivityStep,
          signing: signingStep,
          verification: {
            status: verificationOk ? 'pass' : 'fail',
            label: 'التحقق بالمفتاح العام',
            detail: verificationOk
              ? `التوقيع يطابق ${sourceLabel} (${maskPublicKey(activePublicKeyHex)}) وتم رفض الرسالة المعدّلة ✓`
              : `عدم تطابق: التوقيع الصادر من Worker لا يطابق ${sourceLabel} (${maskPublicKey(activePublicKeyHex)}). تأكد أن المفتاح الخاص في Cloudflare يطابق العام.`,
          },
        },
      });
    } finally {
      setIsTestingServer(false);
    }
  };

  const handleIssueCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIssuedCert(null);

    const cleanBase = apiUrl.trim().replace(/\/+$/, '');
    if (!cleanBase) {
      setErrorMsg('يرجى إدخال رابط خادم التوقيع الخارجي (Cloudflare Worker URL) أو ضبط VITE_LICENSE_API_URL.');
      return;
    }
    if (!adminToken.trim()) {
      setErrorMsg('يرجى إدخال رمز الإدارة السري (Admin Token) المخزن في الخادم.');
      return;
    }
    const cleanDevice = deviceId.trim().toUpperCase();
    if (!/^ASQ-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(cleanDevice)) {
      setErrorMsg('صيغة معرف الجهاز غير صحيحة. المتوقع: ASQ-XXXX-XXXX-XXXX-XXXX');
      return;
    }

    setIsIssuing(true);
    try {
      const response = await fetch(`${cleanBase}/api/licenses/issue`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken.trim()}`,
        },
        body: JSON.stringify({
          deviceId: cleanDevice,
          merchantName: merchantName.trim(),
          plan,
          notes: notes.trim(),
          allowReissue,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.status === 409 && data?.existingCertificate) {
        setErrorMsg(
          data?.error ||
            'يوجد ترخيص فعّال مسجّل مسبقاً لهذا الجهاز. تم عرض الشهادة الحالية أدناه لتجنب الإصدار المكرر.'
        );
        setIssuedCert(data.existingCertificate as LicenseCertificate);
        return;
      }

      if (!response.ok || !data?.certificate) {
        setErrorMsg(data?.error || `فشل إصدار الشهادة من الخادم (HTTP ${response.status}).`);
        return;
      }

      const cert: LicenseCertificate = data.certificate;
      setIssuedCert(cert);
      setAllowReissue(false);
      setSessionHistory((prev) => [{ certificate: cert, createdAt: new Date().toISOString() }, ...prev]);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر الاتصال بخادم التوقيع الخارجي.');
    } finally {
      setIsIssuing(false);
    }
  };

  const issuedJsonPretty = issuedCert ? JSON.stringify(issuedCert, null, 2) : '';
  const issuedJsonCompact = issuedCert ? JSON.stringify(issuedCert) : '';

  const handleCopyCertificate = async () => {
    if (!issuedJsonCompact) return;
    try {
      await navigator.clipboard.writeText(issuedJsonCompact);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2500);
    } catch {
      setErrorMsg('تعذر النسخ التلقائي — يمكنك التحديد والنسخ يدوياً.');
    }
  };

  const handleDownloadCertFile = () => {
    if (!issuedCert) return;
    const filename = `${issuedCert.deviceId}-${issuedCert.licenseId}.lic.json`;
    const blob = new Blob([issuedJsonPretty], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleGenerateKeys = async () => {
    setErrorMsg(null);
    setIsGeneratingKeys(true);
    try {
      const creds = await generateLocalEd25519CredentialsWebCrypto();
      setGeneratedKeys(creds);
      setRevealPrivateKeys(false);
      setIsKeygenOpen(true);
    } catch (err: any) {
      setErrorMsg(err?.message || 'تعذر توليد مفاتيح Ed25519 محلياً في هذا المتصفح.');
    } finally {
      setIsGeneratingKeys(false);
    }
  };

  const handleReVerifyKeys = async () => {
    if (!generatedKeys) return;
    setIsVerifyingKeys(true);
    try {
      const ok = await verifyKeyPairCompatibility(
        generatedKeys.privateKeyBase64,
        generatedKeys.publicKeyHex
      );
      setGeneratedKeys((prev) => (prev ? { ...prev, selfVerified: ok } : null));
    } finally {
      setIsVerifyingKeys(false);
    }
  };

  const handleCopyKeyField = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setErrorMsg('تعذر النسخ التلقائي — افتح النص وحدده يدوياً.');
    }
  };

  const handleDownloadKeysBackup = () => {
    if (!generatedKeys) return;
    const text = [
      '# ملف مفاتيح نظام ترخيص الصادق — احفظه في مكان سري جداً على هاتفك ولا ترفعه إلى GitHub',
      '',
      '# 1) المفتاح العام (يوضع في إعدادات بناء التطبيق / GitHub):',
      `VITE_LICENSE_PUBLIC_KEY=${generatedKeys.publicKeyHex}`,
      '',
      '# 2) الأسرار الخاصة بخادم Cloudflare Workers فقط (Cloudflare Secrets):',
      `LICENSE_ED25519_PRIVATE_KEY=${generatedKeys.privateKeyBase64}`,
      `ACTIVATOR_ADMIN_TOKEN=${generatedKeys.adminToken}`,
      '',
    ].join('\n');
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alsadiq-license-keys-${new Date().toISOString().slice(0, 10)}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleBackToApp = () => {
    if (onExit) {
      onExit();
      return;
    }
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', `${window.location.pathname}#dashboard`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  };

  return (
    <div dir="rtl" className="min-h-screen bg-[#060B16] text-slate-100 p-4 sm:p-8 font-display">
      <div className="max-w-3xl mx-auto space-y-6">
        {/* Top Bar */}
        <div className="glass-panel rounded-[28px] border border-cyan-500/25 p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[11px] font-bold text-cyan-300 block">
                بوابة الإدارة المستقلة • بدون أي مفتاح خاص في المتصفح
              </span>
              <h1 className="text-xl font-black text-white">مُفعِّل الصادق لإصدار التراخيص الدائمة</h1>
            </div>
          </div>

          <button
            type="button"
            onClick={handleBackToApp}
            className="btn-glass-secondary px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة إلى تطبيق الصادق</span>
          </button>
        </div>

        {/* Security Notice */}
        <div className="p-4 rounded-2xl bg-cyan-500/10 border border-cyan-500/25 text-xs text-cyan-100 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
          <div className="space-y-1 leading-relaxed">
            <p className="font-bold">
              التوقيع الرقمي (Ed25519) يتم حصراً على الخادم الخارجي الآمن عبر نقطة النهاية{' '}
              <code dir="ltr" className="px-1.5 py-0.5 rounded bg-slate-900 text-cyan-300">
                POST /api/licenses/issue
              </code>
              .
            </p>
            <p className="text-slate-300">
              لا تُخزَّن المفاتيح الخاصة ولا رمز الإدارة في المتصفح أو في التطبيق المباع للتاجر. رمز الإدارة يبقى في الذاكرة فقط طوال هذه الجلسة.
            </p>
          </div>
        </div>

        {/* Phone-Friendly Local Keypair & Token Generator (runs 100% locally in browser RAM) */}
        <div className="glass-panel rounded-[28px] border border-cyan-500/20 p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-black text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-cyan-400" />
                <span>مولّد مفاتيح التوقيع من الهاتف (إعداد أول مرة فقط)</span>
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5">
                يُولّد المفاتيح داخل متصفح هاتفك محلياً 100% دون إرسال أي سر للإنترنت ودون حاجة لحاسوب.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isGeneratingKeys}
                onClick={handleGenerateKeys}
                className="btn-neon-primary px-4 py-2 rounded-xl text-xs font-black cursor-pointer disabled:opacity-60"
              >
                {isGeneratingKeys
                  ? 'جاري التوليد محلياً...'
                  : generatedKeys
                  ? 'توليد مفاتيح جديدة'
                  : 'توليد المفاتيح ورمز الإدارة الآن'}
              </button>
              {generatedKeys && (
                <button
                  type="button"
                  onClick={() => setIsKeygenOpen((v) => !v)}
                  className="btn-glass-secondary px-3 py-2 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {isKeygenOpen ? 'إخفاء' : 'عرض'}
                </button>
              )}
            </div>
          </div>

          {isKeygenOpen && generatedKeys && (
            <div className="space-y-3 pt-2 border-t border-slate-700/70">
              {/* Local engine & cryptographic self-test status */}
              <div
                className={`p-3 rounded-2xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                  generatedKeys.selfVerified
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                <div className="space-y-0.5">
                  <div className="font-bold">
                    {generatedKeys.selfVerified
                      ? 'تم الاختبار المحلي بنجاح: المفتاح العام يتحقق من توقيع المفتاح الخاص ✓'
                      : 'تنبيه: فشل التحقق التلقائي من تطابق الزوج — أعد التوليد.'}
                  </div>
                  <div className="text-[10px] text-slate-300">
                    محرك التوليد:{' '}
                    {generatedKeys.engine === 'webcrypto'
                      ? 'Web Crypto API الأصلي (crypto.subtle Ed25519)'
                      : 'محرك RFC 8032 الاحتياطي مع Web Crypto العشوائي'}
                    {' • '}لم يُرسل أي سر للإنترنت ولم يُخزّن محلياً.
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isVerifyingKeys}
                  onClick={handleReVerifyKeys}
                  className="btn-glass-secondary px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer disabled:opacity-60"
                >
                  {isVerifyingKeys ? 'جاري الفحص...' : 'إعادة اختبار التطابق'}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-amber-300">
                  احفظ هذه القيم الآن قبل إغلاق الصفحة؛ لن يتم تخزينها تلقائياً لحمايتك.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRevealPrivateKeys((v) => !v)}
                    className="btn-glass-secondary px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    {revealPrivateKeys ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{revealPrivateKeys ? 'إخفاء الأسرار' : 'إظهار الأسرار'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadKeysBackup}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/35 border border-emerald-500/30 text-emerald-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>حفظ كملف على الهاتف (.txt)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setGeneratedKeys(null);
                      setRevealPrivateKeys(false);
                      setIsKeygenOpen(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-[11px] font-bold cursor-pointer"
                  >
                    مسح من الشاشة
                  </button>
                </div>
              </div>

              {/* 1. Public Key */}
              <div className="p-3 rounded-2xl bg-[#071020] border border-cyan-500/20 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-cyan-300" dir="ltr">
                    VITE_LICENSE_PUBLIC_KEY <span className="text-slate-400 font-normal">(عام — للتطبيق وGitHub)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyKeyField('pub', generatedKeys.publicKeyHex)}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-200 text-[11px] font-bold cursor-pointer"
                  >
                    {copiedField === 'pub' ? 'تم النسخ ✓' : 'نسخ'}
                  </button>
                </div>
                <div dir="ltr" className="font-mono text-[11px] text-slate-200 break-all select-all">
                  {generatedKeys.publicKeyHex}
                </div>
              </div>

              {/* 2. Private Key (Server Only) */}
              <div className="p-3 rounded-2xl bg-[#071020] border border-rose-500/30 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-rose-300" dir="ltr">
                    LICENSE_ED25519_PRIVATE_KEY <span className="text-slate-400 font-normal">(سري — في Cloudflare Secrets فقط!)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyKeyField('priv', generatedKeys.privateKeyBase64)}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-200 text-[11px] font-bold cursor-pointer"
                  >
                    {copiedField === 'priv' ? 'تم النسخ ✓' : 'نسخ'}
                  </button>
                </div>
                <div dir="ltr" className="font-mono text-[11px] text-slate-200 break-all select-all">
                  {revealPrivateKeys ? generatedKeys.privateKeyBase64 : '••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••••'}
                </div>
              </div>

              {/* 3. Admin Token (Server + Session Memory Only) */}
              <div className="p-3 rounded-2xl bg-[#071020] border border-amber-500/30 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-amber-300" dir="ltr">
                    ACTIVATOR_ADMIN_TOKEN <span className="text-slate-400 font-normal">(سري — للخادم + تسجيل الدخول هنا)</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAdminToken(generatedKeys.adminToken)}
                      className="px-2.5 py-1 rounded-lg bg-white/10 text-slate-200 text-[11px] font-bold cursor-pointer"
                    >
                      تعبئة بالنموذج
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyKeyField('tok', generatedKeys.adminToken)}
                      className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-200 text-[11px] font-bold cursor-pointer"
                    >
                      {copiedField === 'tok' ? 'تم النسخ ✓' : 'نسخ'}
                    </button>
                  </div>
                </div>
                <div dir="ltr" className="font-mono text-[11px] text-slate-200 break-all select-all">
                  {revealPrivateKeys ? generatedKeys.adminToken : '••••••••••••••••••••••••••••••••••••••••••••••••'}
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-900/70 border border-slate-700/70 text-[11px] text-slate-300 leading-relaxed space-y-1">
                <div className="font-bold text-slate-100">أين تضع كل قيمة بعد النسخ؟</div>
                <div>
                  • <code dir="ltr" className="text-cyan-300">VITE_LICENSE_PUBLIC_KEY</code> (Hex 64 خانة) → يُوضع في إعدادات بناء التطبيق (GitHub / بيئة البناء) فقط.
                </div>
                <div>
                  • <code dir="ltr" className="text-rose-300">LICENSE_ED25519_PRIVATE_KEY</code> (PKCS8 Base64) → يُوضع كـ <strong>Secret</strong> داخل لوحة Cloudflare Worker فقط (ممنوع وضعه في GitHub أو التطبيق).
                </div>
                <div>
                  • <code dir="ltr" className="text-amber-300">ACTIVATOR_ADMIN_TOKEN</code> → يُوضع كـ <strong>Secret</strong> داخل Cloudflare Worker وتدخله يدوياً هنا عند إصدار ترخيص.
                </div>
                <div className="text-amber-200/90 pt-0.5">
                  تنبيه: إذا حمّلت ملف .txt، احذفه من هاتفك وامسح الحافظة بعد لصق القيم في أماكنها.
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Issuance Form */}
        <form
          onSubmit={handleIssueCertificate}
          className="glass-panel rounded-[28px] border border-cyan-500/20 p-5 sm:p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                رابط خادم التوقيع (Signer API URL) *
              </label>
              <input
                type="url"
                dir="ltr"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
                placeholder={DEFAULT_WORKER_API_URL}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                رمز الإدارة السري (Admin Bearer Token) *
              </label>
              <div className="relative">
                <input
                  type={showToken ? 'text' : 'password'}
                  dir="ltr"
                  value={adminToken}
                  onChange={(e) => setAdminToken(e.target.value)}
                  placeholder="••••••••••••"
                  autoComplete="off"
                  className="w-full px-3.5 py-2.5 pl-10 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="إظهار أو إخفاء الرمز"
                >
                  {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Safe Connectivity & Ed25519 Sign/Verify Self-Test */}
          <div className="p-3.5 rounded-2xl bg-[#071020] border border-cyan-500/20 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="space-y-0.5">
                <div className="text-xs font-bold text-slate-100 flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  <span>فحص الخادم وتطابق مفاتيح التوقيع (اختبار آمن بدون ترخيص)</span>
                </div>
                <div className="text-[11px] text-slate-400">
                  مصدر المفتاح العام:{' '}
                  {envPublicKeyHex ? (
                    <span className="text-emerald-300 font-mono" dir="ltr">
                      VITE_LICENSE_PUBLIC_KEY ({maskPublicKey(envPublicKeyHex)})
                    </span>
                  ) : (
                    <span className="text-amber-300">
                      VITE_LICENSE_PUBLIC_KEY غير مهيأ في هذه النسخة
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                disabled={isTestingServer}
                onClick={handleTestServerAndSignature}
                className="btn-glass-secondary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60 border border-cyan-400/30 text-cyan-200"
              >
                {isTestingServer ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Activity className="w-3.5 h-3.5" />
                )}
                <span>{isTestingServer ? 'جاري الفحص...' : 'اختبار اتصال وتوقيع الخادم'}</span>
              </button>
            </div>

            {!envPublicKeyHex && (
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">
                  مفتاح عام مؤقت للاختبار فقط (اختياري — يُستخدم فقط إذا لم يُضبط VITE_LICENSE_PUBLIC_KEY عند البناء)
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={manualPublicKeyHex}
                  onChange={(e) => setManualPublicKeyHex(e.target.value)}
                  placeholder="64 خانة Hex..."
                  autoComplete="off"
                  className="w-full px-3 py-2 rounded-xl bg-[#0B1528] border border-amber-500/30 text-[11px] text-white font-mono focus:outline-none focus:border-amber-400"
                />
              </div>
            )}

            {selfTestReport && (
              <div
                className={`p-3 rounded-xl border text-[11px] space-y-2 ${
                  selfTestReport.overallOk
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-100'
                    : 'bg-rose-500/10 border-rose-500/35 text-rose-100'
                }`}
              >
                <div className="font-black flex items-center gap-1.5">
                  {selfTestReport.overallOk ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span>
                    {selfTestReport.overallOk
                      ? 'نجح الاختبار الكامل: الاتصال والتوقيع والتحقق متطابقة 100% (دون إصدار أي ترخيص أو كتابة في D1).'
                      : 'لم يكتمل الاختبار بنجاح — راجع التفاصيل أدناه.'}
                  </span>
                </div>
                <div className="space-y-1.5 pr-1">
                  {[
                    selfTestReport.steps.connectivity,
                    selfTestReport.steps.signing,
                    selfTestReport.steps.verification,
                  ].map((step) => (
                    <div key={step.label} className="flex items-start gap-2 leading-relaxed">
                      <span
                        className={`mt-0.5 font-mono text-[10px] px-1.5 py-0.5 rounded shrink-0 ${
                          step.status === 'pass'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : step.status === 'fail'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-slate-700/60 text-slate-300'
                        }`}
                      >
                        {step.status === 'pass' ? 'نجح' : step.status === 'fail' ? 'فشل' : 'متخطى'}
                      </span>
                      <div>
                        <span className="font-bold text-slate-100">{step.label}: </span>
                        <span className="text-slate-200">{step.detail}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">
                معرف جهاز العميل (Device ID) *
              </label>
              <input
                type="text"
                dir="ltr"
                required
                value={deviceId}
                onChange={(e) => setDeviceId(e.target.value.toUpperCase())}
                placeholder="ASQ-1A2B-3C4D-5E6F-7890"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-sm text-cyan-300 font-mono font-bold focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">نوع الباقة</label>
              <select
                value={plan}
                onChange={(e) => setPlan(e.target.value as 'permanent' | 'commercial_lifetime')}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                <option value="permanent">ترخيص دائم لجهاز واحد (Permanent)</option>
                <option value="commercial_lifetime">ترخيص تجاري مدى الحياة (Commercial Lifetime)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">اسم التاجر / المتجر (اختياري)</label>
              <input
                type="text"
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                placeholder="مثال: سوبرماركت البركة"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1.5">ملاحظات الإصدار (اختياري)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="رقم الوصل أو ملاحظة داخلية"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={allowReissue}
              onChange={(e) => setAllowReissue(e.target.checked)}
              className="w-4 h-4 rounded border-cyan-500/40 bg-[#0B1528] text-cyan-500 focus:ring-cyan-400"
            />
            <span>السماح بإعادة إصدار شهادة بديلة إذا كان هذا الجهاز مرخّصاً مسبقاً</span>
          </label>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs font-bold">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            disabled={isIssuing}
            className="btn-neon-primary w-full py-3.5 rounded-2xl text-sm font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            <span>{isIssuing ? 'جاري توقيع الشهادة عبر الخادم...' : 'إصدار شهادة ترخيص موقّعة رقمياً'}</span>
          </button>
        </form>

        {/* Issued Certificate Output */}
        {issuedCert && (
          <div className="glass-panel rounded-[28px] border border-emerald-500/35 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-emerald-300 font-black text-sm">
                <KeyRound className="w-5 h-5" />
                <span>شهادة الترخيص الصادرة جاهزة للتسليم ({issuedCert.licenseId})</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyCertificate}
                  className="px-3.5 py-2 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/30 text-cyan-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedJson ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedJson ? 'تم النسخ ✓' : 'نسخ الشهادة'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCertFile}
                  className="btn-glass-secondary px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>تنزيل .lic.json</span>
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `شهادة تفعيل تطبيق الصادق الدائمة:\n${issuedJsonCompact}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>إرسال بالواتساب</span>
                </a>
              </div>
            </div>

            <pre
              dir="ltr"
              className="p-4 rounded-2xl bg-[#071020] border border-slate-700/80 text-xs font-mono text-emerald-300 overflow-x-auto select-all"
            >
              {issuedJsonPretty}
            </pre>
          </div>
        )}

        {/* Session Issuance Log */}
        {sessionHistory.length > 0 && (
          <div className="glass-panel rounded-[24px] border border-slate-700/60 p-5 space-y-3">
            <h2 className="text-xs font-black text-slate-300">
              سجل إصدارات هذه الجلسة ({sessionHistory.length})
            </h2>
            <div className="divide-y divide-slate-800 text-xs">
              {sessionHistory.map((item) => (
                <div key={item.certificate.licenseId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-cyan-300">{item.certificate.deviceId}</span>
                    {item.certificate.merchantName && (
                      <span className="text-slate-300 mr-2">• {item.certificate.merchantName}</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400">
                    {item.certificate.licenseId}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
