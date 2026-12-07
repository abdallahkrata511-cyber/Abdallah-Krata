import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FileCheck,
  Coins,
  DollarSign,
  Package,
  AlertTriangle,
  CheckCircle2,
  X,
  RefreshCw,
  Scale,
  ShieldAlert,
  Save,
  ArrowRight,
  ClipboardList,
} from 'lucide-react';
import {
  AppSettings,
  PhysicalStockAuditItem,
  PhysicalCashAuditItem,
  Product,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { NumberInput } from '../common/NumberInput';
import { BACK_PRIORITY, useBackHandler } from '../../services/backNavigation';

interface PhysicalAuditModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onDataReload?: () => void;
}

export const PhysicalAuditModal: React.FC<PhysicalAuditModalProps> = ({
  isOpen,
  onClose,
  settings,
  onDataReload,
}) => {
  useBackHandler('physical-audit-modal', isOpen, onClose, BACK_PRIORITY.MODAL);
  const [activeTab, setActiveTab] = useState<'daily_cash' | 'comprehensive'>('daily_cash');
  const [auditDate, setAuditDate] = useState<string>(new Date().toISOString().slice(0, 10));

  const [auditRefreshTick, setAuditRefreshTick] = useState<number>(0);

  // Quick Daily Cash Audit State
  const cashBoxSummary = useMemo(() => {
    return LocalDatabase.getCashBoxSummary();
  }, [isOpen, auditRefreshTick]);

  const [actualCashSYP, setActualCashSYP] = useState<number>(cashBoxSummary.expectedCashSYP);
  const [actualCashUSD, setActualCashUSD] = useState<number>(cashBoxSummary.expectedCashUSD);
  const [cashReasonSYP, setCashReasonSYP] = useState<string>('');
  const [cashReasonUSD, setCashReasonUSD] = useState<string>('');
  const [cashSettlementStatus, setCashSettlementStatus] = useState<string | null>(null);
  const [cashAuditError, setCashAuditError] = useState<string | null>(null);

  // Comprehensive Stock Audit State
  const [stockAuditItems, setStockAuditItems] = useState<PhysicalStockAuditItem[]>([]);
  const [stockSettlementStatus, setStockSettlementStatus] = useState<string | null>(null);
  const [stockAuditError, setStockAuditError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Initialize stock audit items when modal opens
  React.useEffect(() => {
    if (isOpen) {
      const latestCash = LocalDatabase.getCashBoxSummary();
      setStockAuditItems(LocalDatabase.getInitialStockAuditItems(settings.exchangeRate));
      setActualCashSYP(latestCash.expectedCashSYP);
      setActualCashUSD(latestCash.expectedCashUSD);
      setCashSettlementStatus(null);
      setStockSettlementStatus(null);
      setCashAuditError(null);
      setStockAuditError(null);
    }
  }, [isOpen, settings.exchangeRate]);

  if (!isOpen) return null;

  const rate = settings.exchangeRate || 15000;

  // Differences for Cash
  const diffSYP = actualCashSYP - cashBoxSummary.expectedCashSYP;
  const diffUSD = actualCashUSD - cashBoxSummary.expectedCashUSD;

  // Handle actual stock change
  const handleActualStockChange = (productId: string, newActualPieces: number) => {
    setStockAuditItems((prev) =>
      prev.map((item) => {
        if (item.productId !== productId) return item;

        const ppc = item.piecesPerCarton || 1;
        const diffPieces = newActualPieces - item.bookPieces;
        const diffCartons = diffPieces / ppc;
        const costDiff = diffCartons * item.unitCost;
        const costDiffUSD = item.costCurrency === 'USD' ? costDiff : (rate > 0 ? costDiff / rate : 0);

        return {
          ...item,
          actualPieces: newActualPieces,
          differencePieces: diffPieces,
          costDifference: Number(costDiff.toFixed(2)),
          costDifferenceUSD: Number(costDiffUSD.toFixed(2)),
        };
      })
    );
  };

  const handleStockReasonChange = (productId: string, reason: string) => {
    setStockAuditItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, reason } : item))
    );
  };

  // Settle Cash Audit (SYP)
  const handleSettleCashSYP = async () => {
    if (diffSYP === 0 || isSubmitting) return;
    setCashAuditError(null);
    setIsSubmitting(true);
    try {
      await LocalDatabase.applyCashAuditSettlementVerified(
        {
          currency: 'SYP',
          bookAmount: cashBoxSummary.expectedCashSYP,
          actualAmount: actualCashSYP,
          difference: diffSYP,
          differenceUSD: Number((diffSYP / rate).toFixed(2)),
          reason: cashReasonSYP || 'تسوية جرد فعلي لصندوق الليرة السورية',
        },
        auditDate,
        cashReasonSYP
      );
      const refreshedCash = LocalDatabase.getCashBoxSummary();
      setActualCashSYP(refreshedCash.expectedCashSYP);
      setCashReasonSYP('');
      setAuditRefreshTick((t) => t + 1);
      setCashSettlementStatus('تمت تسوية فرق صندوق الليرة بنجاح وتوثيقه في قاعدة البيانات ✓');
      if (onDataReload) onDataReload();
      setTimeout(() => setCashSettlementStatus(null), 4000);
    } catch (err: any) {
      setCashAuditError(err?.message || 'فشلت تسوية فرق الليرة السورية');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Settle Cash Audit (USD)
  const handleSettleCashUSD = async () => {
    if (diffUSD === 0 || isSubmitting) return;
    setCashAuditError(null);
    setIsSubmitting(true);
    try {
      await LocalDatabase.applyCashAuditSettlementVerified(
        {
          currency: 'USD',
          bookAmount: cashBoxSummary.expectedCashUSD,
          actualAmount: actualCashUSD,
          difference: diffUSD,
          differenceUSD: diffUSD,
          reason: cashReasonUSD || 'تسوية جرد فعلي لصندوق الدولار',
        },
        auditDate,
        cashReasonUSD
      );
      const refreshedCash = LocalDatabase.getCashBoxSummary();
      setActualCashUSD(refreshedCash.expectedCashUSD);
      setCashReasonUSD('');
      setAuditRefreshTick((t) => t + 1);
      setCashSettlementStatus('تمت تسوية فرق صندوق الدولار بنجاح وتوثيقه في قاعدة البيانات ✓');
      if (onDataReload) onDataReload();
      setTimeout(() => setCashSettlementStatus(null), 4000);
    } catch (err: any) {
      setCashAuditError(err?.message || 'فشلت تسوية فرق الدولار الأمريكي');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Settle Stock Differences
  const handleSettleStockAudit = async () => {
    if (isSubmitting) return;
    const itemsWithDiscrepancy = stockAuditItems.filter((i) => i.differencePieces !== 0);
    if (itemsWithDiscrepancy.length === 0) {
      setStockAuditError('لا توجد فروقات بين المخزون الدفتري والفعلي لتسويتها.');
      return;
    }

    setStockAuditError(null);
    setIsSubmitting(true);
    try {
      await LocalDatabase.applyStockAuditSettlementVerified(
        itemsWithDiscrepancy,
        auditDate,
        [
          {
            currency: 'SYP',
            bookAmount: cashBoxSummary.expectedCashSYP,
            actualAmount: actualCashSYP,
            difference: diffSYP,
            differenceUSD: Number((diffSYP / rate).toFixed(2)),
          },
          {
            currency: 'USD',
            bookAmount: cashBoxSummary.expectedCashUSD,
            actualAmount: actualCashUSD,
            difference: diffUSD,
            differenceUSD: diffUSD,
          },
        ],
        'تمت مطابقة وتسوية الجرد الفعلي للمخزون والصندوق بنجاح.'
      );

      setStockAuditItems(LocalDatabase.getInitialStockAuditItems(settings.exchangeRate));
      setAuditRefreshTick((t) => t + 1);
      setStockSettlementStatus('تمت تسوية فروقات المخزون بالكامل وتحديث طبقات التكلفة والمخزون بنجاح ✓');
      if (onDataReload) onDataReload();
      setTimeout(() => setStockSettlementStatus(null), 5000);
    } catch (err: any) {
      setStockAuditError(err?.message || 'فشلت تسوية المخزون');
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalStockDiscrepancyUSD = stockAuditItems.reduce(
    (sum, item) => sum + item.costDifferenceUSD,
    0
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto font-display" dir="rtl">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        className="w-full max-w-4xl bg-white dark:bg-[#153243] rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-auto max-h-[92vh] flex flex-col text-slate-900 dark:text-slate-100"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 bg-linear-to-r from-blue-700 via-indigo-800 to-[#153243] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-sm flex items-center justify-center border border-white/20 shadow-inner">
              <ClipboardList className="w-6 h-6 text-[#FFAA47]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black tracking-tight">
                  الجرد الفعلي والمطابقة الدورية
                </h2>
                <span className="bg-[#FFAA47] text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full">
                  القسم 12
                </span>
              </div>
              <p className="text-xs text-slate-200 mt-0.5">
                مقارنة الموجودات الحقيقية بأرصدة النظام، واكتشاف الفروقات وتسويتها بسجل تدقيق معتمد.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 sm:px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('daily_cash')}
              className={`py-2.5 px-4 font-bold text-xs border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'daily_cash'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Coins className="w-4 h-4" />
              <span>الجرد اليومي السريع للصندوق</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('comprehensive')}
              className={`py-2.5 px-4 font-bold text-xs border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'comprehensive'
                  ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>جرد المخزون الفعلي الشامل</span>
            </button>
          </div>

          {/* Audit Date */}
          <div className="flex items-center gap-1.5 pb-2">
            <span className="text-[11px] text-slate-500">تاريخ الجرد:</span>
            <input
              type="date"
              value={auditDate}
              onChange={(e) => setAuditDate(e.target.value)}
              className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono"
            />
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1 text-xs">
          {cashSettlementStatus && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{cashSettlementStatus}</span>
            </div>
          )}

          {cashAuditError && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800 flex items-center gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{cashAuditError}</span>
            </div>
          )}

          {stockSettlementStatus && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800 flex items-center gap-2 font-bold">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{stockSettlementStatus}</span>
            </div>
          )}

          {stockAuditError && (
            <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-800 flex items-center gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{stockAuditError}</span>
            </div>
          )}

          {activeTab === 'daily_cash' ? (
            /* Tab 1: Quick Daily Cash Audit */
            <div className="space-y-5">
              <div className="p-4 rounded-2xl bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/50 text-slate-700 dark:text-slate-300">
                <span className="font-bold text-blue-900 dark:text-blue-300 block mb-1">
                  تعليمات الجرد اليومي السريع للصندوق:
                </span>
                <p className="text-[11px] leading-relaxed">
                  قم بعدّ النقود الموجودة فعلياً في درج الصندوق لكل عملة على حدة، وأدخل القيمة في حقل «الرصيد الفعلي المعدود». سيقوم النظام باحتساب الفرق تلقائياً دون تعديل الدفاتر بصمت. يمكنك اعتماد تسوية الفرق وتوثيق السبب إن لزم الأمر.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* SYP Cash Audit Box */}
                <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Coins className="w-4 h-4 text-amber-500" />
                      <span>صندوق الليرة السورية (SYP)</span>
                    </span>
                    <span className="text-[11px] text-slate-400">عملة تشغيلية</span>
                  </div>

                  <div className="space-y-2 font-mono">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-slate-500 font-sans">الرصيد الدفتري للنظام:</span>
                      <strong className="text-slate-900 dark:text-white">{cashBoxSummary.expectedCashSYP.toLocaleString()} ل.س</strong>
                    </div>

                    <div className="space-y-1">
                      <label className="text-slate-500 font-sans block text-[11px]">
                        الرصيد الفعلي المعدود في الدرج:
                      </label>
                      <NumberInput
                        value={actualCashSYP}
                        onChange={(v) => setActualCashSYP(Math.max(0, v))}
                        min={0}
                        step={50000}
                      />
                    </div>

                    <div className={`p-2.5 rounded-xl flex justify-between items-center ${
                      diffSYP === 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                        : diffSYP > 0
                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                        : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                    }`}>
                      <span className="font-sans font-bold">الفرق الناتج:</span>
                      <strong className="text-sm">
                        {diffSYP === 0 ? 'متطابق تماماً ✓' : `${diffSYP > 0 ? '+' : ''}${diffSYP.toLocaleString()} ل.س (${diffSYP > 0 ? 'فائض' : 'عجز'})`}
                      </strong>
                    </div>

                    {diffSYP !== 0 && (
                      <div className="space-y-2 pt-1 font-sans">
                        <input
                          type="text"
                          value={cashReasonSYP}
                          onChange={(e) => setCashReasonSYP(e.target.value)}
                          placeholder="سبب الفرق (مثلاً: خطأ قبض، مصاريف نثرية...)"
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleSettleCashSYP}
                          disabled={isSubmitting}
                          className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{isSubmitting ? 'جاري التسوية...' : 'اعتماد تسوية فرق الليرة السورية'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* USD Cash Audit Box */}
                <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                    <span className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                      <DollarSign className="w-4 h-4 text-emerald-500" />
                      <span>صندوق الدولار الأمريكي (USD)</span>
                    </span>
                    <span className="text-[11px] text-slate-400">عملة التقارير</span>
                  </div>

                  <div className="space-y-2 font-mono">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-slate-500 font-sans">الرصيد الدفتري للنظام:</span>
                      <strong className="text-blue-600">${cashBoxSummary.expectedCashUSD.toLocaleString()}</strong>
                    </div>

                    <div className="space-y-1">
                      <label className="text-slate-500 font-sans block text-[11px]">
                        الرصيد الفعلي المعدود في الدرج:
                      </label>
                      <NumberInput
                        value={actualCashUSD}
                        onChange={(v) => setActualCashUSD(Math.max(0, v))}
                        min={0}
                        step={10}
                      />
                    </div>

                    <div className={`p-2.5 rounded-xl flex justify-between items-center ${
                      diffUSD === 0
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                        : diffUSD > 0
                        ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                        : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200'
                    }`}>
                      <span className="font-sans font-bold">الفرق الناتج:</span>
                      <strong className="text-sm">
                        {diffUSD === 0 ? 'متطابق تماماً ✓' : `${diffUSD > 0 ? '+' : ''}$${diffUSD.toLocaleString()} (${diffUSD > 0 ? 'فائض' : 'عجز'})`}
                      </strong>
                    </div>

                    {diffUSD !== 0 && (
                      <div className="space-y-2 pt-1 font-sans">
                        <input
                          type="text"
                          value={cashReasonUSD}
                          onChange={(e) => setCashReasonUSD(e.target.value)}
                          placeholder="سبب الفرق (مثلاً: فرق تصريف، حركة معلقة...)"
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                        />
                        <button
                          type="button"
                          onClick={handleSettleCashUSD}
                          disabled={isSubmitting}
                          className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{isSubmitting ? 'جاري التسوية...' : 'اعتماد تسوية فرق الدولار'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Tab 2: Comprehensive Stock Physical Audit */
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                    جدول جرد المخزون الفعلي ومطابقة البضاعة
                  </h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    أدخل الكمية الفعلية المعدودة في المستودع لكل صنف (بالقطع).
                  </p>
                </div>

                <div className="flex items-center gap-3 font-mono">
                  <div className="text-left">
                    <span className="text-[10px] text-slate-500 font-sans block">إجمالي أثر الفروقات:</span>
                    <strong className={`text-sm font-black ${
                      totalStockDiscrepancyUSD === 0
                        ? 'text-emerald-600'
                        : totalStockDiscrepancyUSD > 0
                        ? 'text-blue-600'
                        : 'text-red-600'
                    }`}>
                      {totalStockDiscrepancyUSD > 0 ? '+' : ''}${totalStockDiscrepancyUSD} USD
                    </strong>
                  </div>

                  <button
                    type="button"
                    onClick={handleSettleStockAudit}
                    disabled={isSubmitting}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs font-sans shadow-xs transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isSubmitting ? 'جاري الاعتماد...' : 'اعتماد تسوية فروقات المخزون'}</span>
                  </button>
                </div>
              </div>

              {/* Products Audit Table */}
              <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 font-bold border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="p-3">الصنف</th>
                      <th className="p-3">الوحدة والتعبئة</th>
                      <th className="p-3">الكمية الدفترية</th>
                      <th className="p-3">الكمية الفعلية (قطع)</th>
                      <th className="p-3">الفرق</th>
                      <th className="p-3">تكلفة الفرق</th>
                      <th className="p-3">السبب / الملاحظات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {stockAuditItems.map((item) => {
                      const ppc = item.piecesPerCarton || 1;
                      const bookCartons = Math.floor(item.bookPieces / ppc);
                      const bookLoose = item.bookPieces % ppc;

                      return (
                        <tr key={item.productId} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                          <td className="p-3 font-sans font-bold text-slate-900 dark:text-white">
                            {item.productName}
                          </td>
                          <td className="p-3 text-slate-500 font-sans">
                            {item.unit} ({ppc} قطعة)
                          </td>
                          <td className="p-3 text-slate-700 dark:text-slate-300">
                            {bookCartons} ك {bookLoose > 0 ? `+ ${bookLoose} ق` : ''} ({item.bookPieces})
                          </td>
                          <td className="p-3 min-w-[110px]">
                            <NumberInput
                              value={item.actualPieces}
                              onChange={(v) => handleActualStockChange(item.productId, Math.max(0, Math.round(v)))}
                              min={0}
                            />
                          </td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${
                              item.differencePieces === 0
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                : item.differencePieces > 0
                                ? 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300'
                                : 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300'
                            }`}>
                              {item.differencePieces === 0
                                ? 'متطابق'
                                : `${item.differencePieces > 0 ? '+' : ''}${item.differencePieces} قطعة`}
                            </span>
                          </td>
                          <td className="p-3 font-bold text-slate-800 dark:text-slate-200">
                            {item.costDifference !== 0 ? `${item.costDifference} ${item.costCurrency}` : '0'}
                          </td>
                          <td className="p-3 font-sans">
                            <input
                              type="text"
                              value={item.reason || ''}
                              onChange={(e) => handleStockReasonChange(item.productId, e.target.value)}
                              placeholder="سبب الفرق..."
                              className="w-32 sm:w-44 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px]"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-display shrink-0">
          <span className="text-slate-500">
            تاريخ الجرد المعتمد: {auditDate}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold hover:opacity-90 active:scale-95 transition cursor-pointer"
          >
            إغلاق الجرد
          </button>
        </div>
      </motion.div>
    </div>
  );
};
