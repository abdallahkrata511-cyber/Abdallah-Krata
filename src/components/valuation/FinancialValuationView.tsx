import React, { useEffect, useMemo, useState } from 'react';
import {
  Scale,
  TrendingUp,
  TrendingDown,
  Minus,
  AlertTriangle,
  RefreshCw,
  ChevronLeft,
  PackageCheck,
  Coins,
  FileText,
  Landmark,
  Wallet,
  Calendar,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
} from 'lucide-react';
import {
  ActiveTab,
  AppSettings,
  TrueFinancialValuationReport,
  ValuationDrilldownGroup,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { ViewHeader } from '../common/ViewHeader';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';

interface FinancialValuationViewProps {
  settings: AppSettings;
  onRefreshData?: () => void;
  onNavigate?: (tab: ActiveTab, action?: string) => void;
}

const fmtUSD = (val: number): string => {
  const safe = Number.isFinite(val) ? val : 0;
  const abs = Math.abs(safe).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-$${abs}` : `$${abs}`;
};

const fmtSYP = (val: number): string => {
  const safe = Number.isFinite(val) ? val : 0;
  const rounded = Math.round(safe);
  const abs = Math.abs(rounded).toLocaleString('en-US');
  return `${rounded < 0 ? '-' : ''}${abs} ل.س`;
};

interface ValuationErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class ValuationErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ValuationErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ValuationErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : 'خطأ غير متوقع في عرض التقييم المالي',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-900 dark:text-rose-200 space-y-3 font-display">
          <div className="flex items-center gap-2 font-black text-base">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
            <span>تعذر عرض التقييم المالي</span>
          </div>
          <p className="text-xs leading-relaxed font-semibold">
            حدث خلل أثناء قراءة بعض السجلات أو احتساب التقييم المالي: {this.state.errorMessage}
          </p>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, errorMessage: '' })}
            className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const FinancialValuationViewContent: React.FC<FinancialValuationViewProps> = ({
  settings,
  onRefreshData,
  onNavigate,
}) => {
  const defaultRate =
    Number.isFinite(Number(settings.exchangeRate)) && Number(settings.exchangeRate) > 0
      ? Number(settings.exchangeRate)
      : 15000;
  const [valuationRate, setValuationRate] = useState<number>(defaultRate);
  const [asOfDate, setAsOfDate] = useState<string>('');
  const [refreshTick, setRefreshTick] = useState<number>(0);
  const [dbRevision, setDbRevision] = useState<number>(() => LocalDatabase.getDataRevision());
  const [activeDrillKey, setActiveDrillKey] = useState<string | null>(null);
  const [showStockComparisonTable, setShowStockComparisonTable] = useState<boolean>(false);
  const [showFxDetails, setShowFxDetails] = useState<boolean>(false);
  const [expandedSections, setExpandedSections] = useState<Record<'assets' | 'liabilities' | 'capital' | 'profit', boolean>>({
    assets: false,
    liabilities: false,
    capital: false,
    profit: false,
  });

  useEffect(() => {
    setValuationRate(defaultRate);
  }, [defaultRate]);

  useEffect(() => {
    return LocalDatabase.subscribe(() => {
      setDbRevision(LocalDatabase.getDataRevision());
    });
  }, []);

  const toggleSection = (key: 'assets' | 'liabilities' | 'capital' | 'profit') => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const report: TrueFinancialValuationReport = useMemo(() => {
    const effectiveRate =
      Number.isFinite(Number(valuationRate)) && Number(valuationRate) > 0
        ? Number(valuationRate)
        : defaultRate;
    return LocalDatabase.getTrueProjectValuation(effectiveRate, asOfDate || undefined);
  }, [valuationRate, defaultRate, asOfDate, refreshTick, settings, dbRevision]);

  const activeDrillGroup: ValuationDrilldownGroup | null = activeDrillKey
    ? report.drilldowns[activeDrillKey] || null
    : null;

  const isProfitable = report.mainResult.status === 'profitable';
  const isLoss = report.mainResult.status === 'loss';

  const handleResetRate = () => {
    setValuationRate(defaultRate);
    setAsOfDate('');
    setRefreshTick((t) => t + 1);
    if (onRefreshData) onRefreshData();
  };

  return (
    <div className="space-y-4 pb-24 font-display">
      <ViewHeader
        title="التقييم المالي الحقيقي للمشروع"
        subtitle="صافي قيمة المشروع الحالية وكشف الربح والخسارة التراكمي الشامل منذ يوم التأسيس"
        icon={Scale}
        actionButton={{
          label: 'تحديث التقييم',
          icon: RefreshCw,
          onClick: () => {
            setRefreshTick((t) => t + 1);
            if (onRefreshData) onRefreshData();
          },
        }}
      />

      {/* Valuation FX & As-Of Date Controls */}
      <div className="glass-card border border-slate-200/80 dark:border-cyan-500/20 rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                سعر صرف التقييم (ل.س مقابل 1 $):
              </label>
              {valuationRate !== defaultRate && (
                <button
                  type="button"
                  onClick={handleResetRate}
                  className="text-[11px] font-bold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  استعادة السعر الافتراضي ({defaultRate.toLocaleString('en-US')})
                </button>
              )}
            </div>
            <NumberInput
              value={valuationRate}
              onChange={(val) => setValuationRate(val)}
              min={1}
              step={100}
              className="text-sm font-bold"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-cyan-500" />
                <span>تقييم حتى تاريخ (اختياري):</span>
              </label>
              {asOfDate && (
                <button
                  type="button"
                  onClick={() => setAsOfDate('')}
                  className="text-[11px] font-bold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                >
                  عرض حتى اليوم
                </button>
              )}
            </div>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="glass-input w-full h-11 px-3 rounded-xl text-sm font-semibold font-mono"
            />
          </div>
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
          * يتم تقييم أرصدة الليرة والدولار المستقلة باستخدام سعر التقييم أعلاه دون دمج أو تعديل الديون الأصلية، وتُحتسب البضاعة بالتكلفة التاريخية (FIFO) وليس بسعر البيع.
        </p>
      </div>

      {/* Incomplete-Data Guard Warning */}
      {report.completeness === 'incomplete' && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 space-y-2">
          <div className="flex items-center gap-2 font-black text-sm">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
            <span>تنبيه: البيانات غير مكتملة لحساب تقييم نهائي</span>
          </div>
          <p className="text-xs font-semibold leading-relaxed">{report.completenessMessage}</p>
        </div>
      )}

      {/* Non-blocking Data Integrity Notices */}
      {report.dataWarningsAr && report.dataWarningsAr.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 space-y-1.5">
          <div className="flex items-center gap-2 font-black text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>ملاحظات دقة البيانات المحاسبية:</span>
          </div>
          <ul className="list-disc pr-5 space-y-1 text-[11px] font-semibold leading-relaxed">
            {report.dataWarningsAr.map((warning, idx) => (
              <li key={idx}>{warning}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Non-project private debts isolation note */}
      {report.profitBreakdown.excludedNonProjectDebtsCount > 0 && (
        <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            تم استبعاد ({report.profitBreakdown.excludedNonProjectDebtsCount}) ديناً شخصياً خاصاً لا يخص المشروع تلقائياً من الصندوق والموجودات والالتزامات والربح.
          </span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* 1. القسم الأول: النتيجة الرئيسية                                     */}
      {/* ===================================================================== */}
      <div className="rounded-[28px] bg-gradient-to-br from-[#0A1428] via-[#0D1B35] to-[#081022] text-white p-5 sm:p-6 shadow-2xl border border-cyan-500/30 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 flex items-center justify-center">
              {isProfitable ? (
                <TrendingUp className="w-5 h-5" />
              ) : isLoss ? (
                <TrendingDown className="w-5 h-5 text-rose-400" />
              ) : (
                <Minus className="w-5 h-5 text-amber-300" />
              )}
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-white">
                1. النتيجة الرئيسية منذ التأسيس
              </h2>
              <p className="text-[11px] text-slate-300">
                حتى تاريخ {report.asOfDate} — بسعر صرف {report.exchangeRate.toLocaleString('en-US')} ل.س/$
              </p>
            </div>
          </div>

          <span
            className={`px-3.5 py-1.5 rounded-lg text-xs font-black border ${
              isProfitable
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                : isLoss
                ? 'bg-rose-500/20 text-rose-200 border-rose-400/40'
                : 'bg-amber-500/20 text-amber-200 border-amber-400/40'
            }`}
          >
            {report.mainResult.statusLabelAr}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Cumulative Profit / Loss */}
          <div className="p-4 rounded-2xl bg-white/5 border border-cyan-500/20 space-y-1.5">
            <span className="text-xs font-bold text-slate-300 block">
              الربح أو الخسارة التراكمي الحقيقي منذ التأسيس
            </span>
            <div
              className={`text-2xl sm:text-3xl font-black font-mono tabular-nums ${
                isProfitable
                  ? 'text-emerald-300'
                  : isLoss
                  ? 'text-rose-300'
                  : 'text-amber-300'
              }`}
              dir="ltr"
            >
              {report.mainResult.cumulativeProfitLossUSD > 0 ? '+' : ''}
              {fmtUSD(report.mainResult.cumulativeProfitLossUSD)}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-semibold pt-1">
              <span dir="ltr" className="font-mono tabular-nums">{fmtSYP(report.mainResult.cumulativeProfitLossSYP)}</span>
              {report.mainResult.profitMarginOnCapitalPercent !== null && (
                <span className="text-cyan-300 font-bold font-mono tabular-nums">
                  نسبة على رأس المال: {report.mainResult.profitMarginOnCapitalPercent > 0 ? '+' : ''}
                  {report.mainResult.profitMarginOnCapitalPercent}%
                </span>
              )}
            </div>
          </div>

          {/* Net Project Worth */}
          <div className="p-4 rounded-2xl bg-white/5 border border-cyan-500/20 space-y-1.5">
            <span className="text-xs font-bold text-slate-300 block">
              صافي قيمة المشروع الحقيقية الحالية (الموجودات − الالتزامات)
            </span>
            <div className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-cyan-300" dir="ltr">
              {fmtUSD(report.mainResult.netProjectWorthUSD)}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 font-semibold pt-1">
              <span dir="ltr" className="font-mono tabular-nums">{fmtSYP(report.mainResult.netProjectWorthSYP)}</span>
              <span className="font-mono tabular-nums">
                أصول {fmtUSD(report.mainResult.totalAssetsUSD)} − التزامات {fmtUSD(report.mainResult.totalLiabilitiesUSD)}
              </span>
            </div>
          </div>
        </div>

        {/* Equation Strip */}
        <div className="p-3 rounded-xl bg-black/30 border border-cyan-500/15 text-[11px] text-slate-200 leading-relaxed font-semibold space-y-1">
          <div>
            صافي القيمة: الموجودات{' '}
            <span className="font-mono text-emerald-300" dir="ltr">{fmtUSD(report.mainResult.totalAssetsUSD)}</span>
            {' − '}الالتزامات{' '}
            <span className="font-mono text-rose-300" dir="ltr">{fmtUSD(report.mainResult.totalLiabilitiesUSD)}</span>
            {' = '}
            <span className="font-mono text-cyan-300" dir="ltr">{fmtUSD(report.mainResult.netProjectWorthUSD)}</span>
          </div>
          <div>
            الربح/الخسارة التراكمية: (صافي القيمة{' '}
            <span className="font-mono text-cyan-300" dir="ltr">{fmtUSD(report.mainResult.netProjectWorthUSD)}</span>
            {' + '}مجموع السحوبات{' '}
            <span className="font-mono text-emerald-300" dir="ltr">{fmtUSD(report.mainResult.totalWithdrawalsUSD)}</span>
            ) − رأس المال{' '}
            <span className="font-mono text-sky-300" dir="ltr">{fmtUSD(report.mainResult.netInvestedCapitalUSD)}</span>
            {' = '}
            <span className="font-mono font-black text-white" dir="ltr">
              {report.mainResult.cumulativeProfitLossUSD > 0 ? '+' : ''}
              {fmtUSD(report.mainResult.cumulativeProfitLossUSD)}
            </span>
          </div>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* تفاصيل الحساب الكاملة (تظهر مباشرة أسفل النتيجة الرئيسية)           */}
      {/* ===================================================================== */}
      <section className="glass-card border border-slate-200/80 dark:border-cyan-500/20 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              تفاصيل الحساب والمركز المالي الشامل
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              اضغط على أي بند لعرض سجل حركاته — الأرقام محسوبة لحظياً من الصندوق والمخزون والديون دون تكرار
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Assets Summary */}
          <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/30 dark:bg-emerald-950/15 p-3 space-y-1.5">
            <div className="text-xs font-black text-emerald-800 dark:text-emerald-300 pb-1 border-b border-emerald-200/60 dark:border-emerald-900/30">
              أولاً: الموجودات (ما للمشروع)
            </div>
            <button
              type="button"
              onClick={() => setActiveDrillKey('cash')}
              className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
            >
              <div>
                <span className="font-bold text-slate-800 dark:text-slate-100">النقدية في الصندوق</span>
                <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                  {fmtUSD(report.assets.cashUSD)} | {fmtSYP(report.assets.cashSYP)}
                </div>
              </div>
              <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                {fmtUSD(report.assets.cashTotalInUSD)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDrillKey('inventory')}
              className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
            >
              <div>
                <span className="font-bold text-slate-800 dark:text-slate-100">قيمة المخزون بالتكلفة</span>
                <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                  {fmtUSD(report.assets.inventoryCostUSD)} | {fmtSYP(report.assets.inventoryCostSYP)}
                </div>
              </div>
              <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                {fmtUSD(report.assets.inventoryTotalCostInUSD)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDrillKey('customer_receivables')}
              className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
            >
              <div>
                <span className="font-bold text-slate-800 dark:text-slate-100">ديون العملاء</span>
                <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                  {fmtUSD(report.assets.customerReceivablesUSD)} | {fmtSYP(report.assets.customerReceivablesSYP)}
                </div>
              </div>
              <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                {fmtUSD(report.assets.customerReceivablesInUSD)}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveDrillKey('other_receivables')}
              className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
            >
              <div>
                <span className="font-bold text-slate-800 dark:text-slate-100">الديون الأخرى المستحقة للمشروع</span>
                <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                  {fmtUSD(report.assets.otherAndPersonalReceivablesUSD)} | {fmtSYP(report.assets.otherAndPersonalReceivablesSYP)}
                </div>
              </div>
              <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                {fmtUSD(report.assets.otherAndPersonalReceivablesInUSD)}
              </span>
            </button>

            {report.assets.supplierAdvancesInUSD > 0.009 && (
              <button
                type="button"
                onClick={() => setActiveDrillKey('supplier_advances')}
                className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
              >
                <span className="font-bold text-slate-800 dark:text-slate-100">سلف وأرصدة لنا عند الموردين</span>
                <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                  {fmtUSD(report.assets.supplierAdvancesInUSD)}
                </span>
              </button>
            )}

            {(report.assets.equipmentAndFixedAssetsUSD ?? 0) > 0.009 && (
              <button
                type="button"
                onClick={() => setActiveDrillKey('equipment_assets')}
                className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
              >
                <span className="font-bold text-slate-800 dark:text-slate-100">تجهيزات وأصول مملوكة للمشروع</span>
                <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                  {fmtUSD(report.assets.equipmentAndFixedAssetsUSD ?? 0)}
                </span>
              </button>
            )}

            <div className="pt-2 mt-1 border-t border-emerald-200/80 dark:border-emerald-900/40 flex items-center justify-between text-xs font-black text-emerald-700 dark:text-emerald-300">
              <span>إجمالي الموجودات</span>
              <span className="font-mono text-sm" dir="ltr">
                {fmtUSD(report.assets.totalAssetsUSD)}
              </span>
            </div>
          </div>

          {/* Liabilities & Equity Reconciliation Summary */}
          <div className="rounded-xl border border-rose-200/80 dark:border-rose-900/40 bg-rose-50/25 dark:bg-rose-950/10 p-3 space-y-1.5 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="text-xs font-black text-rose-800 dark:text-rose-300 pb-1 border-b border-rose-200/60 dark:border-rose-900/30">
                ثانياً: الالتزامات (ما على المشروع)
              </div>
              <button
                type="button"
                onClick={() => setActiveDrillKey('supplier_debts')}
                className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
              >
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-100">ديون الموردين</span>
                  <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                    {fmtUSD(report.liabilities.supplierDebtUSD)} | {fmtSYP(report.liabilities.supplierDebtSYP)}
                  </div>
                </div>
                <span className="font-mono font-black text-rose-600 dark:text-rose-400" dir="ltr">
                  {fmtUSD(report.liabilities.supplierDebtInUSD)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveDrillKey('other_payables')}
                className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
              >
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-100">الديون والالتزامات الأخرى على المشروع</span>
                  <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
                    {fmtUSD(report.liabilities.otherAndPersonalPayablesUSD)} | {fmtSYP(report.liabilities.otherAndPersonalPayablesSYP)}
                  </div>
                </div>
                <span className="font-mono font-black text-rose-600 dark:text-rose-400" dir="ltr">
                  {fmtUSD(report.liabilities.otherAndPersonalPayablesInUSD)}
                </span>
              </button>

              {report.liabilities.accruedExpensesInUSD > 0.009 && (
                <button
                  type="button"
                  onClick={() => setActiveDrillKey('accrued_expenses')}
                  className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
                >
                  <span className="font-bold text-slate-800 dark:text-slate-100">مصاريف مستحقة غير مدفوعة</span>
                  <span className="font-mono font-black text-rose-600 dark:text-rose-400" dir="ltr">
                    {fmtUSD(report.liabilities.accruedExpensesInUSD)}
                  </span>
                </button>
              )}

              {report.liabilities.customerCreditsInUSD > 0.009 && (
                <button
                  type="button"
                  onClick={() => setActiveDrillKey('customer_credits')}
                  className="w-full py-1.5 px-1.5 rounded-lg flex items-center justify-between gap-2 text-xs hover:bg-white/70 dark:hover:bg-slate-800/40 transition cursor-pointer text-right"
                >
                  <span className="font-bold text-slate-800 dark:text-slate-100">أرصدة دائنة للزبائن (سلف مقدمة)</span>
                  <span className="font-mono font-black text-rose-600 dark:text-rose-400" dir="ltr">
                    {fmtUSD(report.liabilities.customerCreditsInUSD)}
                  </span>
                </button>
              )}
            </div>

            <div className="pt-2 mt-1 border-t border-rose-200/80 dark:border-rose-900/40 flex items-center justify-between text-xs font-black text-rose-700 dark:text-rose-300">
              <span>إجمالي الالتزامات</span>
              <span className="font-mono text-sm" dir="ltr">
                {fmtUSD(report.liabilities.totalLiabilitiesUSD)}
              </span>
            </div>
          </div>
        </div>

        {/* Final Equity & Profit Equation Summary Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">صافي قيمة المشروع</div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white mt-0.5" dir="ltr">
              {fmtUSD(report.mainResult.netProjectWorthUSD)}
            </div>
            <div className="text-[10px] text-slate-500 font-mono" dir="ltr">
              {fmtSYP(report.mainResult.netProjectWorthSYP)}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveDrillKey('capital')}
            className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/40 text-right cursor-pointer hover:shadow-xs transition"
          >
            <div className="text-[11px] font-bold text-blue-800 dark:text-blue-300">رأس المال والمساهمات</div>
            <div className="text-sm font-black font-mono text-blue-700 dark:text-blue-200 mt-0.5" dir="ltr">
              {fmtUSD(report.capitalAndWithdrawals.netPaidCapitalUSD)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              أصلي {fmtUSD(report.capitalAndWithdrawals.originalCapitalUSD)}
              {report.capitalAndWithdrawals.additionalCapitalUSD > 0.009
                ? ` + إضافي ${fmtUSD(report.capitalAndWithdrawals.additionalCapitalUSD)}`
                : ''}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setActiveDrillKey('withdrawals')}
            className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/40 text-right cursor-pointer hover:shadow-xs transition"
          >
            <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">مجموع السحوبات</div>
            <div className="text-sm font-black font-mono text-amber-700 dark:text-amber-200 mt-0.5" dir="ltr">
              {fmtUSD(report.capitalAndWithdrawals.totalWithdrawalsUSD)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">نقدي + بضاعة بالتكلفة + سابقة</div>
          </button>

          <div
            className={`p-3 rounded-xl border ${
              isProfitable
                ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50'
                : isLoss
                ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50'
                : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50'
            }`}
          >
            <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">الربح أو الخسارة التراكمية</div>
            <div
              className={`text-sm font-black font-mono mt-0.5 ${
                isProfitable
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : isLoss
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-amber-700 dark:text-amber-300'
              }`}
              dir="ltr"
            >
              {report.mainResult.cumulativeProfitLossUSD > 0 ? '+' : ''}
              {fmtUSD(report.mainResult.cumulativeProfitLossUSD)}
            </div>
            <div className="text-[10px] text-slate-600 dark:text-slate-400 font-mono" dir="ltr">
              {fmtSYP(report.mainResult.cumulativeProfitLossSYP)}
            </div>
          </div>
        </div>

        {/* Auditable Step-by-Step Equation Breakdown */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs space-y-2">
          <div className="font-black text-slate-900 dark:text-white">
            تدقيق المعادلة المحاسبية خطوة بخطوة (مطابق 100% للأرقام الظاهرة)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px]">
            <div className="flex items-center justify-between py-1 border-b border-slate-200/70 dark:border-slate-700/60">
              <span className="text-slate-600 dark:text-slate-300">1) إجمالي الموجودات</span>
              <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300" dir="ltr">
                +{fmtUSD(report.assets.totalAssetsUSD)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-slate-200/70 dark:border-slate-700/60">
              <span className="text-slate-600 dark:text-slate-300">2) يُطرح: إجمالي الالتزامات</span>
              <span className="font-mono font-bold text-rose-600 dark:text-rose-400" dir="ltr">
                -{fmtUSD(report.liabilities.totalLiabilitiesUSD)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-slate-200/70 dark:border-slate-700/60">
              <span className="font-bold text-slate-800 dark:text-slate-100">3) صافي قيمة المشروع (1 − 2)</span>
              <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
                {fmtUSD(report.mainResult.netProjectWorthUSD)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-slate-200/70 dark:border-slate-700/60">
              <span className="text-slate-600 dark:text-slate-300">4) يُضاف: مجموع السحوبات</span>
              <span className="font-mono font-bold text-amber-700 dark:text-amber-300" dir="ltr">
                +{fmtUSD(report.capitalAndWithdrawals.totalWithdrawalsUSD)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1 border-b border-slate-200/70 dark:border-slate-700/60">
              <span className="text-slate-600 dark:text-slate-300">5) يُطرح: صافي رأس المال المدفوع</span>
              <span className="font-mono font-bold text-blue-700 dark:text-blue-300" dir="ltr">
                -{fmtUSD(report.capitalAndWithdrawals.netPaidCapitalUSD)}
              </span>
            </div>
            <div className="flex items-center justify-between py-1 font-black">
              <span className="text-slate-900 dark:text-white">6) الربح أو الخسارة التراكمية (3 + 4 − 5)</span>
              <span
                className={`font-mono ${
                  isProfitable
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : isLoss
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
                dir="ltr"
              >
                {report.mainResult.cumulativeProfitLossUSD > 0 ? '+' : ''}
                {fmtUSD(report.mainResult.cumulativeProfitLossUSD)}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
            لا توجد أي مبالغ أو خصومات مخفية خارج البنود الظاهرة أعلاه؛ سداد الموردين أو قبض الديون يحرّك الصندوق والذمم فقط، وتُعاد قيمة الليرة السورية للدولار بسعر الصرف الحالي.
          </p>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* 2. القسم الثاني: الموجودات                                           */}
      {/* ===================================================================== */}
      <section className="glass-card border border-slate-200/80 dark:border-cyan-500/20 rounded-2xl p-4 sm:p-5 space-y-3">
        <button
          type="button"
          onClick={() => toggleSection('assets')}
          className={`w-full flex items-center justify-between text-right cursor-pointer ${
            expandedSections.assets ? 'border-b border-slate-100 dark:border-slate-800 pb-3' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            <Wallet className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              2. الموجودات (ما للمشروع حالياً)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="text-left">
              <div className="text-base font-black font-mono text-emerald-600 dark:text-emerald-400" dir="ltr">
                {fmtUSD(report.assets.totalAssetsUSD)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                {fmtSYP(report.assets.totalAssetsSYP)}
              </div>
            </div>
            {expandedSections.assets ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </div>
        </button>

        {expandedSections.assets && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {/* Cash */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('cash')}
            className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>النقدية في الصندوق (دولار + ليرة سورية)</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                <span>USD: {fmtUSD(report.assets.cashUSD)}</span>
                <span>SYP: {fmtSYP(report.assets.cashSYP)}</span>
              </div>
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white shrink-0" dir="ltr">
              {fmtUSD(report.assets.cashTotalInUSD)}
            </div>
          </button>

          {/* Inventory at Historical Cost */}
          <div className="py-3 px-2 space-y-2">
            <button
              type="button"
              onClick={() => setActiveDrillKey('inventory')}
              className="w-full flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-xl transition cursor-pointer"
            >
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>البضاعة الموجودة بالمخزون (بسعر التكلفة FIFO)</span>
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                  <span>USD: {fmtUSD(report.assets.inventoryCostUSD)}</span>
                  <span>SYP: {fmtSYP(report.assets.inventoryCostSYP)}</span>
                </div>
              </div>
              <div className="text-sm font-black font-mono text-slate-900 dark:text-white shrink-0" dir="ltr">
                {fmtUSD(report.assets.inventoryTotalCostInUSD)}
              </div>
            </button>

            {/* Physical Audit vs System Inventory Comparison */}
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <PackageCheck className="w-3.5 h-3.5 text-blue-600" />
                  <span>
                    مقارنة الدفتري مع الجرد الفعلي
                    {report.assets.inventoryPhysicalAuditLastDate
                      ? ` (${report.assets.inventoryPhysicalAuditLastDate})`
                      : ' (لا توجد جلسة جرد فعلي مسجلة بعد)'}
                    :
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowStockComparisonTable((v) => !v)}
                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 flex items-center gap-1 cursor-pointer"
                >
                  <span>{showStockComparisonTable ? 'إخفاء جدول الأصناف' : 'تفاصيل الأصناف'}</span>
                  {showStockComparisonTable ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              </div>
              {report.assets.inventoryPhysicalCountedCostInUSD !== null && (
                <div className="flex flex-wrap gap-4 text-[11px] font-mono">
                  <span>الدفتري: {fmtUSD(report.assets.inventorySystemTotalCostInUSD)}</span>
                  <span>الفعلي: {fmtUSD(report.assets.inventoryPhysicalCountedCostInUSD)}</span>
                  <span
                    className={
                      report.assets.inventoryPhysicalVarianceUSD === 0
                        ? 'text-emerald-600 font-bold'
                        : 'text-amber-600 font-bold'
                    }
                  >
                    الفرق: {fmtUSD(report.assets.inventoryPhysicalVarianceUSD)}
                  </span>
                </div>
              )}

              {showStockComparisonTable && report.inventoryComparison.length > 0 && (
                <div className="mt-2 overflow-x-auto max-h-64 border-t border-slate-200 dark:border-slate-700 pt-2">
                  <table className="w-full text-[11px] text-right">
                    <thead>
                      <tr className="text-slate-500 border-b border-slate-200 dark:border-slate-700">
                        <th className="py-1 px-1">الصنف</th>
                        <th className="py-1 px-1">الكمية الدفترية</th>
                        <th className="py-1 px-1">الجرد الفعلي</th>
                        <th className="py-1 px-1">تكلفة الدفتر ($)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {report.inventoryComparison.map((row) => (
                        <tr key={row.productId}>
                          <td className="py-1.5 px-1 font-bold text-slate-800 dark:text-slate-200">
                            {row.productName}
                          </td>
                          <td className="py-1.5 px-1 font-mono">
                            {row.systemPieces} قطعة
                          </td>
                          <td className="py-1.5 px-1 font-mono">
                            {row.actualCountedPieces !== null ? `${row.actualCountedPieces} قطعة` : '—'}
                          </td>
                          <td className="py-1.5 px-1 font-mono font-bold text-emerald-700 dark:text-emerald-400" dir="ltr">
                            {fmtUSD(row.systemCostUSD)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {/* Customer Receivables */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('customer_receivables')}
            className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>ديون الزبائن المستحقة للمشروع</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                <span>USD: {fmtUSD(report.assets.customerReceivablesUSD)}</span>
                <span>SYP: {fmtSYP(report.assets.customerReceivablesSYP)}</span>
              </div>
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white shrink-0" dir="ltr">
              {fmtUSD(report.assets.customerReceivablesInUSD)}
            </div>
          </button>

          {/* Other & Personal Receivables */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('other_receivables')}
            className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>الديون الشخصية والذمم الأخرى التي للمشروع</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                <span>USD: {fmtUSD(report.assets.otherAndPersonalReceivablesUSD)}</span>
                <span>SYP: {fmtSYP(report.assets.otherAndPersonalReceivablesSYP)}</span>
              </div>
            </div>
            <div className="text-sm font-black font-mono text-slate-900 dark:text-white shrink-0" dir="ltr">
              {fmtUSD(report.assets.otherAndPersonalReceivablesInUSD)}
            </div>
          </button>

          {/* Supplier Advances */}
          {report.assets.supplierAdvancesInUSD > 0.009 && (
            <button
              type="button"
              onClick={() => setActiveDrillKey('supplier_advances')}
              className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
            >
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>سلف وأرصدة دائنة لنا عند الموردين</span>
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                  <span>USD: {fmtUSD(report.assets.supplierAdvancesUSD)}</span>
                  <span>SYP: {fmtSYP(report.assets.supplierAdvancesSYP)}</span>
                </div>
              </div>
              <div className="text-sm font-black font-mono text-slate-900 dark:text-white shrink-0" dir="ltr">
                {fmtUSD(report.assets.supplierAdvancesInUSD)}
              </div>
            </button>
          )}
          {/* Owned Equipment & Fixed Assets */}
          {(report.assets.equipmentAndFixedAssetsUSD ?? 0) > 0.009 && (
            <button
              type="button"
              onClick={() => setActiveDrillKey('equipment_assets')}
              className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
            >
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>تجهيزات ومعدات وأصول مملوكة للمشروع</span>
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  أصول وتجهيزات مسجلة كمقابل مملوك للمشروع (مثل الدواليب أو المعدات)
                </div>
              </div>
              <div className="text-sm font-black font-mono text-slate-900 dark:text-white shrink-0" dir="ltr">
                {fmtUSD(report.assets.equipmentAndFixedAssetsUSD ?? 0)}
              </div>
            </button>
          )}
        </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* 3. القسم الثالث: الالتزامات                                          */}
      {/* ===================================================================== */}
      <section className="glass-card border border-slate-200/80 dark:border-cyan-500/20 rounded-2xl p-4 sm:p-5 space-y-3">
        <button
          type="button"
          onClick={() => toggleSection('liabilities')}
          className={`w-full flex items-center justify-between text-right cursor-pointer ${
            expandedSections.liabilities ? 'border-b border-slate-100 dark:border-slate-800 pb-3' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              3. الالتزامات (ما على المشروع حالياً)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div className="text-left">
              <div className="text-base font-black font-mono text-rose-600 dark:text-rose-400" dir="ltr">
                {fmtUSD(report.liabilities.totalLiabilitiesUSD)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                {fmtSYP(report.liabilities.totalLiabilitiesSYP)}
              </div>
            </div>
            {expandedSections.liabilities ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </div>
        </button>

        {expandedSections.liabilities && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {/* Supplier Debts */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('supplier_debts')}
            className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>ديون الموردين المستحقة</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                <span>USD: {fmtUSD(report.liabilities.supplierDebtUSD)}</span>
                <span>SYP: {fmtSYP(report.liabilities.supplierDebtSYP)}</span>
              </div>
            </div>
            <div className="text-sm font-black font-mono text-rose-600 dark:text-rose-400 shrink-0" dir="ltr">
              {fmtUSD(report.liabilities.supplierDebtInUSD)}
            </div>
          </button>

          {/* Other & Personal Payables */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('other_payables')}
            className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>القروض والالتزامات التي على المشروع</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                <span>USD: {fmtUSD(report.liabilities.otherAndPersonalPayablesUSD)}</span>
                <span>SYP: {fmtSYP(report.liabilities.otherAndPersonalPayablesSYP)}</span>
              </div>
            </div>
            <div className="text-sm font-black font-mono text-rose-600 dark:text-rose-400 shrink-0" dir="ltr">
              {fmtUSD(report.liabilities.otherAndPersonalPayablesInUSD)}
            </div>
          </button>

          {/* Accrued Unpaid Expenses */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('accrued_expenses')}
            className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>مصاريف مستحقة غير مدفوعة</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                <span>USD: {fmtUSD(report.liabilities.accruedExpensesUSD)}</span>
                <span>SYP: {fmtSYP(report.liabilities.accruedExpensesSYP)}</span>
              </div>
            </div>
            <div className="text-sm font-black font-mono text-rose-600 dark:text-rose-400 shrink-0" dir="ltr">
              {fmtUSD(report.liabilities.accruedExpensesInUSD)}
            </div>
          </button>

          {/* Customer Credits */}
          {report.liabilities.customerCreditsInUSD > 0.009 && (
            <button
              type="button"
              onClick={() => setActiveDrillKey('customer_credits')}
              className="w-full py-3 flex items-center justify-between gap-3 text-right hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition cursor-pointer"
            >
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <span>الأرصدة الدائنة للزبائن (سلف مقدمة)</span>
                  <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5 flex flex-wrap gap-3" dir="ltr">
                  <span>USD: {fmtUSD(report.liabilities.customerCreditsUSD)}</span>
                  <span>SYP: {fmtSYP(report.liabilities.customerCreditsSYP)}</span>
                </div>
              </div>
              <div className="text-sm font-black font-mono text-rose-600 dark:text-rose-400 shrink-0" dir="ltr">
                {fmtUSD(report.liabilities.customerCreditsInUSD)}
              </div>
            </button>
          )}
        </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* 4. القسم الرابع: رأس المال والمسحوبات                                 */}
      {/* ===================================================================== */}
      <section className="glass-card border border-slate-200/80 dark:border-cyan-500/20 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className={`flex items-center justify-between gap-2 ${expandedSections.capital ? 'border-b border-slate-100 dark:border-slate-800 pb-3' : ''}`}>
          <button
            type="button"
            onClick={() => toggleSection('capital')}
            className="flex-1 flex items-center justify-between gap-2 text-right cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <Landmark className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  4. رأس المال والمسحوبات
                </h3>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono" dir="ltr">
                  رأس المال: {fmtUSD(report.capitalAndWithdrawals.netPaidCapitalUSD)} | المسحوبات: {fmtUSD(report.capitalAndWithdrawals.totalWithdrawalsUSD)}
                </div>
              </div>
            </div>
            {expandedSections.capital ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>
          {onNavigate && Boolean(settings.hasPartner) && (
            <button
              type="button"
              onClick={() => onNavigate('partners')}
              className="text-xs font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
            >
              إدارة الشركاء
            </button>
          )}
        </div>

        {expandedSections.capital && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Capital Block */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('capital')}
            className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/40 text-right space-y-2 hover:shadow-xs transition cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-blue-900 dark:text-blue-200">
                صافي رأس المال المدفوع
              </span>
              <span className="text-sm font-black font-mono text-blue-700 dark:text-blue-300" dir="ltr">
                {fmtUSD(report.capitalAndWithdrawals.netPaidCapitalUSD)}
              </span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <div className="flex justify-between">
                <span>رأس المال الأصلي:</span>
                <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.capitalAndWithdrawals.originalCapitalUSD)}</span>
              </div>
              <div className="flex justify-between">
                <span>المساهمات الرأسمالية الإضافية:</span>
                <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.capitalAndWithdrawals.additionalCapitalUSD)}</span>
              </div>
              <div className="flex justify-between">
                <span>المسترد من رأس المال:</span>
                <span className="font-mono font-bold text-amber-600" dir="ltr">-{fmtUSD(report.capitalAndWithdrawals.capitalRepaymentsUSD)}</span>
              </div>
            </div>
          </button>

          {/* Withdrawals Block */}
          <button
            type="button"
            onClick={() => setActiveDrillKey('withdrawals')}
            className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-900/40 text-right space-y-2 hover:shadow-xs transition cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-amber-900 dark:text-amber-200">
                إجمالي المسحوبات (تُضاف عند قياس الربح)
              </span>
              <span className="text-sm font-black font-mono text-amber-700 dark:text-amber-300" dir="ltr">
                {fmtUSD(report.capitalAndWithdrawals.totalWithdrawalsUSD)}
              </span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
              <div className="flex justify-between">
                <span>مسحوبات {(settings.ownerName || '').trim() || 'صاحب المشروع'} (نقدي + بضاعة + افتتاحي):</span>
                <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.capitalAndWithdrawals.abdallahTotalWithdrawalsUSD)}</span>
              </div>
              {Boolean(settings.hasPartner) && (
                <div className="flex justify-between">
                  <span>مسحوبات {report.capitalAndWithdrawals.partnerName}:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.capitalAndWithdrawals.partnerTotalWithdrawalsUSD)}</span>
                </div>
              )}
              <div className="text-[10px] text-slate-500 pt-0.5">
                * مسحوبات البضاعة مقيمة بالتكلفة وليست مصروفاً ولا تغير الربح.
              </div>
            </div>
          </button>
        </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* 5. القسم الخامس: تحليل الربح والخسارة التفصيلي                        */}
      {/* ===================================================================== */}
      <section className="glass-card border border-slate-200/80 dark:border-cyan-500/20 rounded-2xl p-4 sm:p-5 space-y-3">
        <button
          type="button"
          onClick={() => toggleSection('profit')}
          className={`w-full flex items-center justify-between text-right cursor-pointer ${
            expandedSections.profit ? 'border-b border-slate-100 dark:border-slate-800 pb-3' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-cyan-500 dark:text-cyan-400 shrink-0" />
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              5. تحليل الربح والخسارة التفصيلي (تشغيلي + جرد + صرف)
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <div
              className={`text-base font-black font-mono ${
                report.profitBreakdown.analyzedTotalProfitUSD >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
              dir="ltr"
            >
              {fmtUSD(report.profitBreakdown.analyzedTotalProfitUSD)}
            </div>
            {expandedSections.profit ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </div>
        </button>

        {expandedSections.profit && (
        <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
          <button
            type="button"
            onClick={() => setActiveDrillKey('sales_profit')}
            className="w-full py-2.5 px-2 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-xl transition cursor-pointer text-right"
          >
            <div>
              <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>مجمل ربح المبيعات (صافي الفواتير − تكلفة FIFO)</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                المبيعات: {fmtUSD(report.profitBreakdown.grossSalesRevenueUSD)} | التكلفة: {fmtUSD(report.profitBreakdown.fifoCogsUSD)}
              </div>
            </div>
            <span className="font-mono font-black text-emerald-600 dark:text-emerald-400" dir="ltr">
              {fmtUSD(report.profitBreakdown.grossSalesProfitUSD)}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveDrillKey('expenses')}
            className="w-full py-2.5 px-2 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-xl transition cursor-pointer text-right"
          >
            <div>
              <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>إجمالي المصاريف (مدفوعة + مستحقة + خاصة)</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-[11px] text-slate-500 font-mono flex flex-wrap gap-2" dir="ltr">
                <span>مدفوعة: {fmtUSD(report.profitBreakdown.paidExpensesInUSD)}</span>
                <span>| مستحقة: {fmtUSD(report.profitBreakdown.accruedExpensesInUSD)}</span>
                <span>| خاصة: {fmtUSD(report.profitBreakdown.specialExpensesInUSD)}</span>
                {(report.profitBreakdown.creditEquipmentAndRentalExpensesInUSD ?? 0) > 0.009 && (
                  <span>| تجهيز/مركبة بالدين: {fmtUSD(report.profitBreakdown.creditEquipmentAndRentalExpensesInUSD ?? 0)}</span>
                )}
              </div>
            </div>
            <span className="font-mono font-black text-rose-600 dark:text-rose-400" dir="ltr">
              -{fmtUSD(report.profitBreakdown.totalExpensesInUSD)}
            </span>
          </button>

          <div className="py-2.5 px-2 flex items-center justify-between bg-slate-50/70 dark:bg-slate-800/30 rounded-xl">
            <span className="font-black text-slate-800 dark:text-slate-200">الربح التشغيلي الصافي</span>
            <span className="font-mono font-black text-slate-900 dark:text-white" dir="ltr">
              {fmtUSD(report.profitBreakdown.operatingProfitUSD)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setActiveDrillKey('audits')}
            className="w-full py-2.5 px-2 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded-xl transition cursor-pointer text-right"
          >
            <div>
              <div className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>فروقات الجرد الفعلي المعتمدة (مخزون + صندوق)</span>
                <ChevronLeft className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                المخزون: {fmtUSD(report.profitBreakdown.inventoryAuditImpactUSD)} | الصندوق: {fmtUSD(report.profitBreakdown.cashAuditImpactUSD)}
              </div>
            </div>
            <span
              className={`font-mono font-black ${
                report.profitBreakdown.totalAuditImpactUSD >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
              dir="ltr"
            >
              {fmtUSD(report.profitBreakdown.totalAuditImpactUSD)}
            </span>
          </button>

          {/* Analytical FX Valuation Breakdown */}
          <div className="py-2.5 px-2 space-y-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowFxDetails((v) => !v)}
                className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
              >
                <span>أثر تغير سعر الصرف التحليلي (صريح ومحسوب بالبند)</span>
                {showFxDetails ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
              </button>
              <span
                className={`font-mono font-black ${
                  report.profitBreakdown.explicitFxEffectUSD >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
                dir="ltr"
              >
                {fmtUSD(report.profitBreakdown.explicitFxEffectUSD)}
              </span>
            </div>

            {showFxDetails && (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-[11px] space-y-1">
                <div className="flex justify-between">
                  <span>أثر إعادة تقييم نقدية الليرة بالصندوق:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.cashSypFxEffectUSD)}</span>
                </div>
                <div className="flex justify-between">
                  <span>أثر إعادة تقييم ديون الزبائن بالليرة:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.customerReceivablesSypFxEffectUSD)}</span>
                </div>
                <div className="flex justify-between">
                  <span>أثر إعادة تقييم ديون الموردين بالليرة:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.supplierPayablesSypFxEffectUSD)}</span>
                </div>
                <div className="flex justify-between">
                  <span>أثر إعادة تقييم المخزون بالليرة:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.inventorySypFxEffectUSD)}</span>
                </div>
                <div className="flex justify-between">
                  <span>أثر إعادة تقييم الديون الأخرى بالليرة:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.otherDebtsSypFxEffectUSD)}</span>
                </div>
                <div className="flex justify-between">
                  <span>فروقات تصريف وشراء الدولار:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.usdPurchasesFxEffectUSD)}</span>
                </div>
                <div className="flex justify-between">
                  <span>فروقات السداد والتسويات عبر العملات:</span>
                  <span className="font-mono font-bold" dir="ltr">{fmtUSD(report.profitBreakdown.fxDetails.crossCurrencySettlementFxEffectUSD)}</span>
                </div>
              </div>
            )}
          </div>
        </div>
        )}
      </section>

      {/* Drill-down Records Modal */}
      <Modal
        isOpen={Boolean(activeDrillGroup)}
        onClose={() => setActiveDrillKey(null)}
        title={activeDrillGroup?.title || ''}
        subtitle={activeDrillGroup?.subtitle}
      >
        {activeDrillGroup && (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-between text-xs font-black">
              <span>الإجمالي المقوّم بالدولار:</span>
              <span className="font-mono text-sm text-emerald-700 dark:text-emerald-400" dir="ltr">
                {fmtUSD(activeDrillGroup.totalUSD)}
              </span>
            </div>

            {activeDrillGroup.items.length === 0 ? (
              <p className="text-center text-xs text-slate-500 py-6">لا توجد بنود مسجلة في هذا التصنيف.</p>
            ) : (
              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                {activeDrillGroup.items.map((item) => (
                  <div key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">{item.title}</div>
                      <div className="text-[11px] text-slate-500 flex flex-wrap gap-2 mt-0.5">
                        {item.date && <span>{String(item.date).slice(0, 10)}</span>}
                        {item.category && <span>• {item.category}</span>}
                        {item.notes && <span>• {item.notes}</span>}
                      </div>
                    </div>
                    <div className="text-left shrink-0 font-mono">
                      <div className="text-xs font-black text-slate-900 dark:text-white" dir="ltr">
                        {fmtUSD(item.equivalentUSD)}
                      </div>
                      {item.originalAmount !== undefined && item.originalCurrency === 'SYP' && (
                        <div className="text-[10px] text-slate-500" dir="ltr">
                          {fmtSYP(item.originalAmount)}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};

export const FinancialValuationView: React.FC<FinancialValuationViewProps> = (props) => (
  <ValuationErrorBoundary>
    <FinancialValuationViewContent {...props} />
  </ValuationErrorBoundary>
);
