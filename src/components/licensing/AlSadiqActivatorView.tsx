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
} from 'lucide-react';
import { LicenseCertificate } from '../../services/ed25519';
import {
  generateLocalEd25519CredentialsWebCrypto,
  verifyKeyPairCompatibility,
  type GeneratedWebCryptoEd25519Credentials,
} from '../../services/ed25519Keygen';
import { getConfiguredLicenseApiUrl } from '../../services/licensing';

interface IssuedRecord {
  certificate: LicenseCertificate;
  createdAt: string;
}

export const AlSadiqActivatorView: React.FC<{ onExit?: () => void }> = ({ onExit }) => {
  // SECURITY: Admin Bearer Token & API URL remain strictly in React memory state (never localStorage/sessionStorage).
  const [apiUrl, setApiUrl] = useState<string>(() => getConfiguredLicenseApiUrl());
  const [adminToken, setAdminToken] = useState('');
  const [showToken, setShowToken] = useState(false);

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
                placeholder="https://license-api.yourdomain.com"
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
