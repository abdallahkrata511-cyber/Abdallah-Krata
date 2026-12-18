import React, { useState, useRef, useEffect } from 'react';
import {
  Settings,
  Save,
  Download,
  Upload,
  Bluetooth,
  Store,
  Printer,
  ShieldCheck,
  Sun,
  Moon,
  KeyRound,
  UserCheck,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { AppSettings } from '../../types';
import { NumberInput } from '../common/NumberInput';
import { LocalDatabase } from '../../services/db';
import { Modal } from '../common/Modal';
import { BluetoothPrinterModal } from './BluetoothPrinterModal';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onSaveSettings: (settings: AppSettings) => void;
  onDataReload: () => void;
  licenseBadgeText?: string;
  isLicensed?: boolean;
  onOpenActivation?: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  onDataReload,
  licenseBadgeText,
  isLicensed,
  onOpenActivation,
}) => {
  const [formData, setFormData] = useState<AppSettings>({ ...settings });
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [isBtModalOpen, setIsBtModalOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setFormData({
        ...settings,
        ownerName: settings.ownerName || 'صاحب المشروع',
      });
    }
  }, [isOpen, settings]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSettings({
      ...formData,
      centerName: (formData.centerName || '').trim(),
      ownerName: (formData.ownerName || '').trim() || 'صاحب المشروع',
      partnerName: (formData.partnerName || '').trim(),
    });
    onClose();
  };

  const handleExportBackup = async () => {
    try {
      const jsonStr = LocalDatabase.exportBackup();
      const fileName = `AlSadiq_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      const storeLabel = (settings.centerName || '').trim() || 'الصادق';

      if (Capacitor.isNativePlatform()) {
        try {
          const writeRes = await Filesystem.writeFile({
            path: fileName,
            data: jsonStr,
            directory: Directory.Documents,
            encoding: Encoding.UTF8,
          });
          await Share.share({
            title: 'نسخة احتياطية - تطبيق الصادق',
            text: `نسخة احتياطية لقاعدة بيانات ${storeLabel} (${new Date().toLocaleDateString('ar-SY')})`,
            url: writeRes.uri,
            dialogTitle: 'مشاركة أو حفظ النسخة الاحتياطية',
          });
          setBackupMsg('تم تصدير ومشاركة النسخة الاحتياطية بنجاح!');
          setTimeout(() => setBackupMsg(null), 3000);
          return;
        } catch (nativeErr) {
          console.warn('Native share backup error, falling back to web download', nativeErr);
        }
      }

      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setBackupMsg('تم تنزيل النسخة الاحتياطية بنجاح!');
      setTimeout(() => setBackupMsg(null), 3000);
    } catch {
      setBackupMsg('فشل تصدير النسخة الاحتياطية');
    }
  };

  const handleImportBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Reset file input so user can pick the same file again if desired
    e.target.value = '';

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      const res = LocalDatabase.importBackup(content);
      if (res.success) {
        setBackupMsg(res.message);
        onDataReload();
      } else {
        setBackupMsg(res.message);
      }
      setTimeout(() => setBackupMsg(null), 4000);
    };
    reader.readAsText(file);
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="إعدادات المتجر والنظام — الصادق"
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-4 text-slate-800 dark:text-slate-200 font-display text-right">
          {/* Store Name (separate from fixed product brand الصادق) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم المتجر أو الشركة (يظهر في الفواتير والتقارير)
            </label>
            <input
              type="text"
              value={formData.centerName || ''}
              onChange={(e) => setFormData({ ...formData, centerName: e.target.value })}
              placeholder="مثال: سوبرماركت النور / تجارة المواد الغذائية (اختياري)"
              className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-semibold"
            />
          </div>

          {/* Owner / Cashier Name */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم صاحب المشروع / أمين الصندوق
            </label>
            <div className="relative">
              <input
                type="text"
                value={formData.ownerName ?? ''}
                onChange={(e) => setFormData({ ...formData, ownerName: e.target.value })}
                placeholder="صاحب المشروع"
                className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-semibold"
              />
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-1">
              يظهر هذا الاسم في الصندوق والمسحوبات والتقارير بدلاً من أي اسم ثابت.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            {/* Phone */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                رقم الهاتف / واتساب
              </label>
              <input
                type="text"
                value={formData.centerPhone || ''}
                onChange={(e) => setFormData({ ...formData, centerPhone: e.target.value })}
                className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-semibold"
              />
            </div>

            {/* Address */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                العنوان والمنطقة
              </label>
              <input
                type="text"
                value={formData.centerAddress || ''}
                onChange={(e) => setFormData({ ...formData, centerAddress: e.target.value })}
                className="glass-input w-full h-11 px-3.5 rounded-xl text-sm font-semibold"
              />
            </div>
          </div>

          {/* Day / Night Mode explicit selector */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              نمط العرض والمظهر (النهاري / الليلي)
            </label>
            <div className="glass-subcard grid grid-cols-2 gap-2 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setFormData({ ...formData, themeMode: 'light' })}
                className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  formData.themeMode !== 'dark'
                    ? 'btn-neon-primary'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                }`}
              >
                <Sun className="w-4 h-4" />
                <span>الوضع النهاري</span>
              </button>
              <button
                type="button"
                onClick={() => setFormData({ ...formData, themeMode: 'dark' })}
                className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                  formData.themeMode === 'dark'
                    ? 'btn-neon-primary'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                }`}
              >
                <Moon className="w-4 h-4" />
                <span>الوضع الليلي</span>
              </button>
            </div>
          </div>

          {/* Exchange rate and currencies */}
          <div className="glass-subcard p-4 rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                سعر صرف الدولار المعتمد (ل.س):
              </span>
              <div className="w-36">
                <NumberInput
                  value={formData.exchangeRate}
                  onChange={(val) => setFormData({ ...formData, exchangeRate: Math.max(1, val) })}
                  min={1}
                  step={100}
                />
              </div>
            </div>

            {/* CashBox Initial Balances */}
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/80 space-y-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                رصيد الصندوق الافتتاحي (مفصول بالعملتين):
              </span>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-0.5">
                    النقدية بالليرة السورية (SYP):
                  </label>
                  <NumberInput
                    value={formData.initialCashSYP || 0}
                    onChange={(val) => setFormData({ ...formData, initialCashSYP: Math.max(0, val) })}
                    min={0}
                    step={10000}
                    className="h-9 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-0.5">
                    النقدية بالدولار الأمريكي ($):
                  </label>
                  <NumberInput
                    value={formData.initialCashUSD || 0}
                    onChange={(val) => setFormData({ ...formData, initialCashUSD: Math.max(0, val) })}
                    min={0}
                    step={50}
                    className="h-9 text-xs font-bold"
                  />
                </div>
              </div>
            </div>

            {/* Partner & Capital Settings */}
            <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/80 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                    نظام الشريك وحركات رأس المال:
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    فعّله فقط عند وجود شريك (إيقافه يخفي تبويب وأزرار الشريك دون حذف أي سجل تاريخي)
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(formData.hasPartner)}
                  onChange={(e) => setFormData({ ...formData, hasPartner: e.target.checked })}
                  className="w-4 h-4 rounded text-cyan-500 focus:ring-cyan-400"
                />
              </div>

              {Boolean(formData.hasPartner) && (
                <div className="pt-1">
                  <div>
                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-0.5">
                      اسم الشريك
                    </label>
                    <input
                      type="text"
                      value={formData.partnerName || ''}
                      onChange={(e) => setFormData({ ...formData, partnerName: e.target.value })}
                      className="glass-input w-full h-9 px-2.5 rounded-lg text-xs"
                      placeholder="أدخل اسم الشريك..."
                    />
                    <p className="text-[10px] text-slate-400 mt-1">
                      يتم تسجيل حركات رأس المال (إيداع أو استرداد) من صفحة الشركاء وتُحسب بدقة بدون قيم ثابتة.
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Thermal Printer Settings Card */}
          <div className="glass-subcard p-4 border border-emerald-500/30 rounded-2xl flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-500 border border-emerald-500/30 flex items-center justify-center">
                <Bluetooth className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-900 dark:text-emerald-200">
                  طابعة الفواتير الحرارية (Xprinter XP-P801A)
                </h4>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                  إعدادات البلوتوث الكلاسيكي، الأجهزة المقترنة، واختبار الطباعة
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsBtModalOpen(true)}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl shadow-xs transition active:scale-95 cursor-pointer flex items-center gap-1"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>إدارة الطابعة</span>
            </button>
          </div>

          {/* Backup & Restore Local DB */}
          <div className="glass-subcard p-4 rounded-2xl space-y-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-cyan-500" />
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                النسخ الاحتياطي لقاعدة البيانات المحلية (Offline):
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              احفظ نسخة كاملة من بياناتك (المنتجات، الفواتير، الأرباح، ديون العملاء والموردين) على هاتفك أو شاركها.
            </p>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={handleExportBackup}
                className="btn-glass-secondary flex-1 py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تصدير نسخة احتياطية</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-glass-secondary flex-1 py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>استرجاع نسخة</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json"
                onChange={handleImportBackup}
                className="hidden"
              />
            </div>
            {backupMsg && (
              <p className="text-xs text-emerald-500 font-bold text-center mt-1">
                {backupMsg}
              </p>
            )}
          </div>

          {/* License & Trial Card */}
          {onOpenActivation && (
            <div className="glass-subcard p-4 border border-cyan-500/30 rounded-2xl flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center justify-center shrink-0">
                  {isLicensed ? <UserCheck className="w-5 h-5 text-emerald-400" /> : <KeyRound className="w-5 h-5" />}
                </div>
                <div>
                  <h4 className="text-xs font-bold text-slate-900 dark:text-cyan-200">
                    ترخيص تطبيق الصادق
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {licenseBadgeText || (isLicensed ? 'نسخة مفعّلة بشكل دائم لهذا الجهاز' : 'الفترة التجريبية المجانية نشطة')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenActivation();
                }}
                className="px-3 py-2 bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-400/40 text-cyan-200 text-xs font-bold rounded-xl transition cursor-pointer shrink-0"
              >
                {isLicensed ? 'تفاصيل الترخيص' : 'تفعيل النسخة'}
              </button>
            </div>
          )}

          {/* Submit button */}
          <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex justify-end">
            <button
              type="submit"
              className="btn-neon-primary py-2.5 px-6 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer font-display"
            >
              <Save className="w-4 h-4" />
              <span>حفظ التعديلات</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Dedicated Bluetooth Printer Modal */}
      <BluetoothPrinterModal
        isOpen={isBtModalOpen}
        onClose={() => setIsBtModalOpen(false)}
        centerName={(formData.centerName || '').trim() || 'الصادق'}
      />
    </>
  );
};
