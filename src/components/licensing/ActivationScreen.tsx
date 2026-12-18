import React, { useState, useRef } from 'react';
import {
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  Upload,
  Download,
  Wifi,
  AlertTriangle,
  Clock,
  MessageCircle,
  X,
  Lock,
  Sparkles,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { AppSettings } from '../../types';
import { LocalDatabase } from '../../services/db';
import {
  LicenseState,
  LicensingService,
  buildWhatsAppActivationUrl,
  getConfiguredLicenseApiUrl,
} from '../../services/licensing';

interface ActivationScreenProps {
  licenseState: LicenseState;
  settings: AppSettings;
  allowDismiss?: boolean;
  onClose?: () => void;
  onActivated: (nextState: LicenseState) => void;
}

export const ActivationScreen: React.FC<ActivationScreenProps> = ({
  licenseState,
  settings,
  allowDismiss = false,
  onClose,
  onActivated,
}) => {
  const [certInput, setCertInput] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [copiedDeviceId, setCopiedDeviceId] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hasOnlineApi = Boolean(getConfiguredLicenseApiUrl());
  const whatsAppUrl = buildWhatsAppActivationUrl(licenseState.deviceId, settings.centerName);

  const handleCopyDeviceId = async () => {
    try {
      await navigator.clipboard.writeText(licenseState.deviceId);
      setCopiedDeviceId(true);
      setTimeout(() => setCopiedDeviceId(false), 2500);
    } catch {
      setStatusMessage({ type: 'error', text: `معرف الجهاز: ${licenseState.deviceId}` });
    }
  };

  const handleActivateOffline = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await LicensingService.activateWithCertificate(certInput);
      if (res.success && res.state) {
        setStatusMessage({ type: 'success', text: res.message });
        setCertInput('');
        onActivated(res.state);
      } else {
        setStatusMessage({ type: 'error', text: res.message });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleActivateOnline = async () => {
    setIsSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await LicensingService.activateOnline({
        activationCode,
        merchantName: settings.centerName,
      });
      if (res.success && res.state) {
        setStatusMessage({ type: 'success', text: res.message });
        onActivated(res.state);
      } else {
        setStatusMessage({ type: 'error', text: res.message });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyTrialOnline = async () => {
    setIsSubmitting(true);
    setStatusMessage(null);
    try {
      const res = await LicensingService.syncTrialWithServer();
      if (res.synced && res.state) {
        setStatusMessage({
          type: res.state.isBlocked ? 'error' : 'success',
          text: res.message || 'تم التحقق من حالة التجربة.',
        });
        onActivated(res.state);
      } else {
        setStatusMessage({
          type: 'error',
          text: res.message || 'تعذر الاتصال بخادم التحقق حالياً.',
        });
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleImportCertFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const content = String(ev.target?.result || '');
      setCertInput(content);
      setIsSubmitting(true);
      setStatusMessage(null);
      try {
        const res = await LicensingService.activateWithCertificate(content);
        if (res.success && res.state) {
          setStatusMessage({ type: 'success', text: res.message });
          onActivated(res.state);
        } else {
          setStatusMessage({ type: 'error', text: res.message });
        }
      } finally {
        setIsSubmitting(false);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExportFullBackup = async () => {
    setIsExportingBackup(true);
    setStatusMessage(null);
    try {
      const jsonStr = LocalDatabase.exportBackup();
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `AlSadiq_Backup_${dateStr}.json`;

      if (Capacitor.isNativePlatform()) {
        const result = await Filesystem.writeFile({
          path: filename,
          data: jsonStr,
          directory: Directory.Cache,
          encoding: Encoding.UTF8,
        });
        await Share.share({
          title: 'نسخة احتياطية كاملة - الصادق',
          text: `نسخة احتياطية شاملة لبيانات تطبيق الصادق (${dateStr})`,
          url: result.uri,
          dialogTitle: 'حفظ أو مشاركة النسخة الاحتياطية',
        });
        setStatusMessage({
          type: 'success',
          text: 'تم تجهيز ومشاركة النسخة الاحتياطية الكاملة بنجاح ✓',
        });
      } else {
        const blob = new Blob([jsonStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setStatusMessage({
          type: 'success',
          text: `تم تنزيل النسخة الاحتياطية الكاملة (${filename}) بنجاح ✓`,
        });
      }
    } catch (err: any) {
      if (err?.message && String(err.message).toLowerCase().includes('canceled')) {
        setStatusMessage({ type: 'success', text: 'تم حفظ النسخة الاحتياطية في ذاكرة التطبيق.' });
      } else {
        setStatusMessage({
          type: 'error',
          text: err?.message || 'تعذر تصدير النسخة الاحتياطية حالياً.',
        });
      }
    } finally {
      setIsExportingBackup(false);
    }
  };

  const isLocked = licenseState.isBlocked;

  return (
    <div
      dir="rtl"
      className={`${
        allowDismiss
          ? 'fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 overflow-y-auto'
          : 'min-h-screen bg-[#060B16] text-slate-100 flex items-center justify-center p-3 sm:p-6'
      } font-display`}
    >
      <div className="w-full max-w-xl glass-panel rounded-[28px] border border-cyan-500/25 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="bg-gradient-to-br from-[#0A1428] via-[#0D1B35] to-[#081022] p-5 sm:p-6 border-b border-cyan-500/20 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${
                licenseState.isLicensed
                  ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                  : isLocked
                  ? 'bg-rose-500/15 border-rose-400/30 text-rose-300'
                  : 'bg-cyan-500/15 border-cyan-400/30 text-cyan-300'
              }`}
            >
              {licenseState.isLicensed ? (
                <ShieldCheck className="w-6 h-6" />
              ) : isLocked ? (
                <Lock className="w-6 h-6" />
              ) : (
                <Clock className="w-6 h-6" />
              )}
            </div>
            <div>
              <span className="text-[11px] font-bold text-cyan-300 block">
                نظام التفعيل التجاري • تطبيق الصادق
              </span>
              <h1 className="text-lg sm:text-xl font-black text-white mt-0.5">
                {licenseState.isLicensed
                  ? 'النسخة التجارية مرخّصة بالكامل'
                  : licenseState.clockTampered
                  ? 'تم إيقاف الفترة التجريبية مؤقتاً'
                  : licenseState.status === 'trial_unverified'
                  ? 'التحقق الأولي لبدء الفترة التجريبية (7 أيام)'
                  : licenseState.status === 'expired'
                  ? 'انتهت الفترة التجريبية المجانية (7 أيام)'
                  : 'تفعيل النسخة الدائمة لتطبيق الصادق'}
              </h1>
            </div>
          </div>

          {allowDismiss && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center border border-white/10 cursor-pointer shrink-0"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Status Banner */}
          {licenseState.isLicensed && licenseState.certificate ? (
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5 text-xs">
              <div className="flex items-center gap-2 font-black text-emerald-300">
                <Sparkles className="w-4 h-4" />
                <span>ترخيص دائم موثّق بالتوقيع الرقمي Ed25519 (يعمل 100% أوفلاين)</span>
              </div>
              <div className="text-slate-300 font-mono text-[11px] space-y-0.5">
                <div>رقم الترخيص: {licenseState.certificate.licenseId}</div>
                {licenseState.certificate.merchantName && (
                  <div>المتجر المرخّص: {licenseState.certificate.merchantName}</div>
                )}
                <div>تاريخ الإصدار: {new Date(licenseState.certificate.issuedAt).toLocaleDateString('ar-SY')}</div>
              </div>
            </div>
          ) : (
            <div
              className={`p-4 rounded-2xl border text-xs leading-relaxed ${
                isLocked
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                  : 'bg-cyan-500/10 border-cyan-500/25 text-cyan-100'
              }`}
            >
              {licenseState.clockTampered ? (
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-amber-200">
                      تم اكتشاف تغيير أو إرجاع في ساعة الجهاز أثناء الفترة التجريبية.
                    </p>
                    <p className="text-slate-300 mt-1">
                      بياناتك المحاسبية محفوظة بالكامل ولن يُحذف أي سجل. أعد ضبط الوقت التلقائي للهاتف أو أدخل شهادة الترخيص الدائمة أدناه للمتابعة.
                    </p>
                  </div>
                </div>
              ) : licenseState.status === 'trial_unverified' ? (
                <div className="space-y-3">
                  <p className="font-bold text-cyan-200">
                    لبدء الفترة التجريبية (7 أيام) ومنع تصفيرها، يحتاج التطبيق لاتصال إنترنت لثانية واحدة في أول تشغيل فقط — وبعدها سيعمل أوفلاين بالكامل.
                  </p>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleVerifyTrialOnline}
                    className="btn-neon-primary w-full py-2.5 px-4 rounded-xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    <Wifi className="w-4 h-4" />
                    <span>{isSubmitting ? 'جاري التحقق من الخادم...' : 'التحقق وبدء التجربة الآن'}</span>
                  </button>
                </div>
              ) : isLocked ? (
                <div>
                  <p className="font-bold text-rose-200">
                    انتهت مدة التجربة المجانية (7 أيام). جميع فواتيرك وبياناتك وأرصدتك محفوظة بأمان تام ولن تضيع.
                  </p>
                  <p className="text-slate-300 mt-1">
                    لتفعيل التطبيق بشكل دائم لهذا الجهاز أرسل معرف الجهاز التالي واحصل على شهادة الترخيص الدائمة، أو يمكنك تصدير نسخة احتياطية كاملة في أي وقت.
                  </p>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span>
                    الفترة التجريبية المجانية نشطة حالياً — متبقي{' '}
                    <strong className="text-cyan-300">
                      {licenseState.daysRemaining} {licenseState.daysRemaining === 1 ? 'يوم' : 'أيام'}
                    </strong>
                    .
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-200 font-mono text-[11px] font-bold">
                    {licenseState.hoursRemaining} ساعة
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Device ID Card */}
          <div className="p-4 rounded-2xl glass-card border border-cyan-500/20 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                <KeyRound className="w-4 h-4 text-cyan-400" />
                معرف هذا الجهاز (Device ID)
              </span>
              <button
                type="button"
                onClick={handleCopyDeviceId}
                className="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/30 text-cyan-200 text-xs font-bold cursor-pointer transition"
              >
                {copiedDeviceId ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedDeviceId ? 'تم النسخ ✓' : 'نسخ المعرف'}</span>
              </button>
            </div>
            <div
              dir="ltr"
              className="p-3 rounded-xl bg-[#071020] border border-slate-700/80 text-center font-mono text-base sm:text-lg font-black tracking-wider text-cyan-300 select-all"
            >
              {licenseState.deviceId}
            </div>
            <a
              href={whatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center justify-center gap-2 transition shadow-sm"
            >
              <MessageCircle className="w-4 h-4" />
              <span>طلب شهادة التفعيل الدائم عبر واتساب</span>
            </a>
          </div>

          {statusMessage && (
            <div
              className={`p-3 rounded-xl text-xs font-bold text-center border ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              }`}
            >
              {statusMessage.text}
            </div>
          )}

          {!licenseState.isLicensed && (
            <>
              {/* Online Activation */}
              <div className="p-4 rounded-2xl glass-card border border-slate-700/60 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Wifi className="w-4 h-4 text-cyan-400" />
                    تفعيل سريع عبر الإنترنت (اختياري)
                  </span>
                  {!hasOnlineApi && (
                    <span className="text-[10px] text-slate-400">يتطلب رابط خادم التفعيل</span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={activationCode}
                    onChange={(e) => setActivationCode(e.target.value)}
                    placeholder="كود التفعيل (اختياري إذا تم إصداره لجهازك)"
                    className="flex-1 px-3 py-2 rounded-xl bg-[#0B1528] border border-cyan-500/25 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleActivateOnline}
                    className="btn-neon-primary px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    فحص وتفعيل
                  </button>
                </div>
              </div>

              {/* Offline Certificate Input */}
              <form onSubmit={handleActivateOffline} className="p-4 rounded-2xl glass-card border border-cyan-500/20 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">
                    التفعيل أوفلاين بشهادة الترخيص الموقعة (JSON)
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-[11px] font-bold cursor-pointer border border-white/10"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>استيراد ملف شهادة</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,.lic,.txt,application/json"
                    onChange={handleImportCertFile}
                    className="hidden"
                  />
                </div>
                <textarea
                  dir="ltr"
                  rows={4}
                  value={certInput}
                  onChange={(e) => setCertInput(e.target.value)}
                  placeholder='{"product":"alsadiq","version":1,"licenseId":"...","deviceId":"ASQ-...","plan":"permanent","issuedAt":"...","signature":"..."}'
                  className="w-full p-3 rounded-xl bg-[#071020] border border-cyan-500/25 text-[11px] font-mono text-slate-200 focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="submit"
                  disabled={isSubmitting || !certInput.trim()}
                  className="btn-neon-primary w-full py-3 rounded-xl text-sm font-black cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'جاري التحقق من التوقيع الرقمي...' : 'تفعيل النسخة الدائمة الآن'}
                </button>
              </form>
            </>
          )}

          {/* Always-Available Full Backup Export when Expired or Locked */}
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-700/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-white">حماية بيانات التاجر وأرصدته</div>
              <div className="text-[11px] text-slate-400 mt-0.5">
                يمكنك في أي وقت تصدير نسخة احتياطية كاملة بصيغة JSON حتى بعد انتهاء الفترة التجريبية.
              </div>
            </div>
            <button
              type="button"
              disabled={isExportingBackup}
              onClick={handleExportFullBackup}
              className="btn-glass-secondary px-4 py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shrink-0"
            >
              <Download className="w-4 h-4 text-cyan-400" />
              <span>{isExportingBackup ? 'جاري التصدير...' : 'تصدير نسخة احتياطية كاملة'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
