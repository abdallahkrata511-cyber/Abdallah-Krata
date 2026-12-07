import React, { useState } from 'react';
import {
  OtherDebt,
  OtherDebtType,
  DebtSource,
  DebtDestination,
  DebtEntryMode,
  DebtAssetNature,
  Currency,
  AppSettings,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { resolveOtherDebtAmounts } from '../../services/debtHelpers';
import { Modal } from '../common/Modal';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { NumberInput } from '../common/NumberInput';
import {
  Users,
  Plus,
  Trash2,
  Calendar,
  CheckCircle,
  Coins,
  DollarSign,
  ArrowDownLeft,
  ArrowUpRight,
  HandCoins,
  Building2,
  User,
  AlertCircle,
} from 'lucide-react';

interface OtherDebtsViewProps {
  settings: AppSettings;
  onRefreshData?: () => void;
}

export const OtherDebtsView: React.FC<OtherDebtsViewProps> = ({
  settings,
  onRefreshData,
}) => {
  const [activeTab, setActiveTab] = useState<OtherDebtType>('payable');
  const [debts, setDebts] = useState<OtherDebt[]>(LocalDatabase.getOtherDebts());
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<OtherDebt | null>(null);

  // Repayment Modal State (All numeric inputs start at 0)
  const [isRepayModalOpen, setIsRepayModalOpen] = useState(false);
  const [repayTargetDebt, setRepayTargetDebt] = useState<OtherDebt | null>(null);
  const [repaySYP, setRepaySYP] = useState<number>(0);
  const [repayUSD, setRepayUSD] = useState<number>(0);
  const [useCrossCurrency, setUseCrossCurrency] = useState(false);
  const [repayCrossAmount, setRepayCrossAmount] = useState<number>(0);
  const [repayCrossCurrency, setRepayCrossCurrency] = useState<Currency>('SYP');
  const [repayExchangeRate, setRepayExchangeRate] = useState<number>(settings.exchangeRate || 15000);
  const [repayDestination, setRepayDestination] = useState<DebtDestination>('business_cash');
  const [repaySource, setRepaySource] = useState<DebtSource>('business_cash');
  const [repayDate, setRepayDate] = useState(new Date().toISOString().slice(0, 10));
  const [repayNotes, setRepayNotes] = useState('');
  const [repayError, setRepayError] = useState<string | null>(null);

  // Form State (All numeric defaults strictly 0, text defaults empty)
  const [debtType, setDebtType] = useState<OtherDebtType>('payable');
  const [personName, setPersonName] = useState('');
  const [amountSYP, setAmountSYP] = useState(0);
  const [amountUSD, setAmountUSD] = useState(0);
  const [entryMode, setEntryMode] = useState<DebtEntryMode>('opening_balance');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [assetNature, setAssetNature] = useState<DebtAssetNature>('none');
  const [assetValueUSD, setAssetValueUSD] = useState<number>(0);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete Confirmation State
  const [deleteTargetDebt, setDeleteTargetDebt] = useState<OtherDebt | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const reload = () => {
    setDebts(LocalDatabase.getOtherDebts());
    if (onRefreshData) onRefreshData();
  };

  const [isBusiness, setIsBusiness] = useState<boolean>(true);

  const handleOpenAdd = () => {
    setEditingDebt(null);
    setDebtType(activeTab);
    setPersonName('');
    setAmountSYP(0);
    setAmountUSD(0);
    setEntryMode('opening_balance');
    setIsBusiness(true);
    setAssetNature('none');
    setAssetValueUSD(0);
    setDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (d: OtherDebt) => {
    const resolved = resolveOtherDebtAmounts(d);
    setEditingDebt(d);
    setDebtType(d.type);
    setPersonName(d.personName);
    setAmountSYP(resolved.amountSYP);
    setAmountUSD(resolved.amountUSD);
    const derivedMode: DebtEntryMode =
      d.entryMode ||
      (d.isOpeningBalance || d.source === 'opening_balance' || d.destination === 'opening_balance'
        ? 'opening_balance'
        : (d.type === 'receivable' ? d.source === 'business_cash' : d.destination === 'business_cash')
        ? 'business_cash'
        : 'non_cash_project');
    setEntryMode(derivedMode);
    setIsBusiness(d.isBusiness !== false);
    setAssetNature(d.assetNature || 'none');
    setAssetValueUSD(Number(d.assetValueUSD || 0));
    setDate(d.date ? d.date.slice(0, 10) : new Date().toISOString().slice(0, 10));
    setNotes(d.notes || '');
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!personName.trim()) {
      setFormError('يرجى إدخال اسم الشخص أو الجهة');
      return;
    }
    if (amountSYP <= 0 && amountUSD <= 0) {
      setFormError('يرجى إدخال مبلغ بالليرة السورية أو بالدولار الأمريكي (أو بكليهما معاً)');
      return;
    }
    setFormError(null);

    const primaryCurrency: Currency = amountUSD > 0 ? 'USD' : 'SYP';
    const compatAmount = primaryCurrency === 'USD' ? amountUSD : amountSYP;
    const isOpeningBalance = entryMode === 'opening_balance';
    const cashChannel: DebtSource =
      entryMode === 'business_cash'
        ? 'business_cash'
        : entryMode === 'opening_balance'
        ? 'opening_balance'
        : 'other_project_account';

    const effectiveIsBusiness = entryMode === 'non_cash_project' ? isBusiness : true;
    const effectiveAssetNature: DebtAssetNature =
      debtType === 'payable' && effectiveIsBusiness ? assetNature : 'none';
    const effectiveAssetValueUSD =
      effectiveAssetNature === 'owned_asset' && assetValueUSD > 0 ? assetValueUSD : undefined;

    try {
      if (editingDebt) {
        LocalDatabase.updateOtherDebt({
          ...editingDebt,
          type: debtType,
          personName: personName.trim(),
          amount: compatAmount,
          currency: primaryCurrency,
          amountSYP,
          amountUSD,
          source: debtType === 'receivable' ? cashChannel : editingDebt.source || cashChannel,
          destination: debtType === 'payable' ? cashChannel : editingDebt.destination || cashChannel,
          isBusiness: effectiveIsBusiness,
          isOpeningBalance,
          entryMode,
          assetNature: effectiveAssetNature,
          assetValueUSD: effectiveAssetValueUSD,
          date,
          notes: notes.trim() || undefined,
          updatedAt: new Date().toISOString(),
        });
      } else {
        LocalDatabase.addOtherDebt({
          personName: personName.trim(),
          type: debtType,
          amount: compatAmount,
          currency: primaryCurrency,
          amountSYP,
          amountUSD,
          source: cashChannel,
          destination: cashChannel,
          date,
          notes: notes.trim() || undefined,
          status: 'active',
          isBusiness: effectiveIsBusiness,
          isOpeningBalance,
          entryMode,
          assetNature: effectiveAssetNature,
          assetValueUSD: effectiveAssetValueUSD,
        });
      }

      setActiveTab(debtType);
      setIsAddModalOpen(false);
      reload();
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ أثناء حفظ السجل');
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteTargetDebt) return;
    try {
      LocalDatabase.deleteOtherDebt(deleteTargetDebt.id);
      setDeleteTargetDebt(null);
      setDeleteError(null);
      reload();
    } catch (err: any) {
      setDeleteError(err?.message || 'حدث خطأ أثناء حذف السجل');
    }
  };

  // Open Repayment Modal — strict 0 defaults!
  const handleOpenRepay = (d: OtherDebt) => {
    const resolved = resolveOtherDebtAmounts(d);
    setRepayTargetDebt(d);
    setRepaySYP(0);
    setRepayUSD(0);
    setUseCrossCurrency(false);
    setRepayCrossAmount(0);
    setRepayCrossCurrency(resolved.remainingUSD > 0 ? 'SYP' : 'USD');
    setRepayExchangeRate(settings.exchangeRate || 15000);
    setRepayDestination('business_cash');
    setRepaySource('business_cash');
    setRepayDate(new Date().toISOString().slice(0, 10));
    setRepayNotes('');
    setRepayError(null);
    setIsRepayModalOpen(true);
  };

  const handleSaveRepayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTargetDebt) return;
    setRepayError(null);

    try {
      if (useCrossCurrency) {
        if (repayCrossAmount <= 0) {
          setRepayError('يرجى إدخال مبلغ سداد أكبر من صفر');
          return;
        }
        LocalDatabase.addOtherDebtPayment(repayTargetDebt.id, {
          amount: repayCrossAmount,
          paymentCurrency: repayCrossCurrency,
          exchangeRate: repayExchangeRate,
          destination: repayTargetDebt.type === 'receivable' ? repayDestination : undefined,
          source: repayTargetDebt.type === 'payable' ? repaySource : undefined,
          date: repayDate,
          notes: repayNotes.trim() || undefined,
        });
      } else {
        if (repaySYP <= 0 && repayUSD <= 0) {
          setRepayError('يرجى إدخال مبلغ سداد بالليرة أو بالدولار (أكبر من صفر)');
          return;
        }
        LocalDatabase.addOtherDebtDualPayment(repayTargetDebt.id, {
          amountSYP: repaySYP,
          amountUSD: repayUSD,
          destination: repayTargetDebt.type === 'receivable' ? repayDestination : undefined,
          source: repayTargetDebt.type === 'payable' ? repaySource : undefined,
          date: repayDate,
          notes: repayNotes.trim() || undefined,
        });
      }

      setIsRepayModalOpen(false);
      reload();
    } catch (err: any) {
      setRepayError(err?.message || 'حدث خطأ أثناء تسجيل السداد');
    }
  };

  // Filtered by active tab
  const filteredDebts = debts.filter((d) => d.type === activeTab);

  // Independent totals for current tab across SYP and USD
  const totalSYP = filteredDebts.reduce(
    (sum, d) => sum + resolveOtherDebtAmounts(d).remainingSYP,
    0
  );
  const totalUSD = Number(
    filteredDebts
      .reduce((sum, d) => sum + resolveOtherDebtAmounts(d).remainingUSD, 0)
      .toFixed(2)
  );

  // Global summary totals (all obligations & receivables independently)
  const allPayableSYP = debts
    .filter((d) => d.type === 'payable')
    .reduce((sum, d) => sum + resolveOtherDebtAmounts(d).remainingSYP, 0);
  const allPayableUSD = Number(
    debts
      .filter((d) => d.type === 'payable')
      .reduce((sum, d) => sum + resolveOtherDebtAmounts(d).remainingUSD, 0)
      .toFixed(2)
  );
  const allReceivableSYP = debts
    .filter((d) => d.type === 'receivable')
    .reduce((sum, d) => sum + resolveOtherDebtAmounts(d).remainingSYP, 0);
  const allReceivableUSD = Number(
    debts
      .filter((d) => d.type === 'receivable')
      .reduce((sum, d) => sum + resolveOtherDebtAmounts(d).remainingUSD, 0)
      .toFixed(2)
  );

  const repayResolved = repayTargetDebt ? resolveOtherDebtAmounts(repayTargetDebt) : null;
  const repayIsSingleCurrency =
    repayResolved !== null &&
    ((repayResolved.remainingSYP > 0 && repayResolved.remainingUSD === 0) ||
      (repayResolved.remainingUSD > 0 && repayResolved.remainingSYP === 0));

  return (
    <div className="space-y-6 font-display pb-20">
      {/* Top Banner */}
      <div className="bg-gradient-to-l from-[#153243] via-[#1b3f54] to-[#284b63] text-white p-5 sm:p-6 rounded-2xl shadow-md border border-[#284b63]/60 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[#FFAA47]/20 text-[#FFAA47] border border-[#FFAA47]/30">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black">
                الديون الشخصية والالتزامات الأخرى
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                قسم مستقل عن ديون الموردين والزبائن ورأس مال الشركاء والأرباح (يدعم الدولار والليرة معاً بشكل منفصل)
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          className="px-4 py-2.5 bg-[#FFAA47] hover:bg-[#ff9f2c] text-slate-950 font-black rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-md transition active:scale-95 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>
            {activeTab === 'payable'
              ? 'إضافة التزام علينا (نحن مدينون)'
              : 'إضافة ذمة لنا (مدينون لنا)'}
          </span>
        </button>
      </div>

      {/* Accounting Integration Notice */}
      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <span>
          <strong>الربط المحاسبي بالمشروع:</strong> الديون والالتزامات المسجلة هنا تخص <strong>مركز العطايا</strong>؛ فتدخل في الميزانية العامة وصافي قيمة المشروع، ولا تغيّر رصيد الصندوق عند التسجيل كرصيد افتتاحي أو التزام بدون صندوق، ولا تُحسب كمصاريف أو أرباح أو رأس مال أو ديون موردين/عملاء.
        </span>
      </div>

      {/* Overall Independent Balances Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50">
          <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 block">
            إجمالي الالتزامات (نحن مدينون) USD
          </span>
          <div className="text-lg font-black font-mono text-rose-700 dark:text-rose-400 mt-0.5">
            ${allPayableUSD.toLocaleString('en-US')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50">
          <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 block">
            إجمالي الالتزامات (نحن مدينون) ل.س
          </span>
          <div className="text-lg font-black font-mono text-rose-700 dark:text-rose-400 mt-0.5">
            {allPayableSYP.toLocaleString('en-US')} <span className="text-[10px]">ل.س</span>
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50">
          <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 block">
            إجمالي الذمم (مدينون لنا) USD
          </span>
          <div className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
            ${allReceivableUSD.toLocaleString('en-US')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50">
          <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 block">
            إجمالي الذمم (مدينون لنا) ل.س
          </span>
          <div className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
            {allReceivableSYP.toLocaleString('en-US')} <span className="text-[10px]">ل.س</span>
          </div>
        </div>
      </div>

      {/* Tabs Switcher */}
      <div className="flex p-1.5 bg-slate-200 dark:bg-slate-800 rounded-2xl gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('payable')}
          className={`flex-1 py-3 px-2 rounded-xl text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'payable'
              ? 'bg-rose-600 text-white shadow-md'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ArrowUpRight className="w-4 h-4 shrink-0" />
          <span>شخص نحن مدينون له: التزام</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('receivable')}
          className={`flex-1 py-3 px-2 rounded-xl text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'receivable'
              ? 'bg-emerald-600 text-white shadow-md'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ArrowDownLeft className="w-4 h-4 shrink-0" />
          <span>شخص مدين لنا: ذمة مدينة</span>
        </button>
      </div>

      {/* Summary Cards for Active Tab */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {activeTab === 'payable'
                ? 'المتبقي علينا في هذا التبويب (ل.س)'
                : 'المتبقي لنا في هذا التبويب (ل.س)'}
            </span>
            <div className="text-2xl font-black font-mono text-slate-900 dark:text-white">
              {totalSYP.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-500">ل.س</span>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 border border-amber-200 dark:border-amber-800">
            <Coins className="w-6 h-6" />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {activeTab === 'payable'
                ? 'المتبقي علينا في هذا التبويب ($)'
                : 'المتبقي لنا في هذا التبويب ($)'}
            </span>
            <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400">
              ${totalUSD.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-500">USD</span>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 border border-emerald-200 dark:border-emerald-800">
            <DollarSign className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* List */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
            <HandCoins className="w-4 h-4 text-[#FFAA47]" />
            <span>
              {activeTab === 'payable'
                ? 'سجل الالتزامات (أشخاص نحن مدينون لهم)'
                : 'سجل الذمم المدينة (أشخاص مدينون لنا)'}{' '}
              ({filteredDebts.length})
            </span>
          </h3>
        </div>

        {filteredDebts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 space-y-2">
            <Users className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-bold">لا توجد سجلات في هذا القسم حالياً</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredDebts.map((d) => {
              const resolved = resolveOtherDebtAmounts(d);
              const isSettled = resolved.remainingSYP <= 0 && resolved.remainingUSD <= 0;
              const isPartial =
                !isSettled && (resolved.paidSYP > 0 || resolved.paidUSD > 0);

              return (
                <div
                  key={d.id}
                  className="p-4 flex flex-col gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white text-sm">
                        {d.personName}
                      </span>

                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          isSettled
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : isPartial
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                            : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {isSettled
                          ? 'مسدد بالكامل ✓'
                          : isPartial
                          ? 'مسدد جزئياً'
                          : 'قائم'}
                      </span>

                      {d.isOpeningBalance || d.entryMode === 'opening_balance' ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                          <Building2 className="w-3 h-3" />
                          <span>رصيد افتتاحي للمشروع</span>
                        </span>
                      ) : d.entryMode === 'business_cash' ||
                        (d.type === 'receivable' ? d.source === 'business_cash' : d.destination === 'business_cash') ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-[#FFAA47]" />
                          <span>
                            {d.type === 'payable' ? 'دخل لصندوق المركز' : 'صرف من صندوق المركز'}
                          </span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1">
                          <User className="w-3 h-3 text-slate-400" />
                          <span>{d.isBusiness ? 'للمشروع (بدون صندوق)' : 'خارج ميزانية المشروع'}</span>
                        </span>
                      )}

                      {d.assetNature === 'owned_asset' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-100 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300">
                          أصل / تجهيز مملوك للمشروع
                        </span>
                      )}

                      {d.assetNature === 'expense_or_rental' && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-100 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300">
                          مصروف / مركبة مستأجرة بالدين
                        </span>
                      )}

                      {d.creditAmount && d.creditAmount > 0 ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
                          فائض دائن: {d.creditAmount.toLocaleString('en-US')} {d.currency}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!isSettled && (
                        <button
                          type="button"
                          onClick={() => handleOpenRepay(d)}
                          className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>تسجيل سداد</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenEdit(d)}
                        className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                        title="تعديل"
                      >
                        ✎
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTargetDebt(d);
                        }}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Independent USD & SYP Details Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {resolved.amountUSD > 0 && (
                      <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/40 flex items-center justify-between text-xs font-mono">
                        <div className="space-y-0.5">
                          <div className="text-[10px] font-sans font-bold text-slate-500 dark:text-slate-400">
                            حساب الدولار (USD)
                          </div>
                          <div>
                            <span className="text-slate-600 dark:text-slate-300">
                              الأصل: ${resolved.amountUSD.toLocaleString('en-US')}
                            </span>
                            {resolved.paidUSD > 0 && (
                              <span className="text-emerald-700 dark:text-emerald-400 mr-2 font-bold">
                                • المسدد: ${resolved.paidUSD.toLocaleString('en-US')}
                              </span>
                            )}
                          </div>
                        </div>
                        <div
                          className={`font-black text-sm ${
                            resolved.remainingUSD <= 0
                              ? 'text-slate-400 line-through'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          المتبقي: ${resolved.remainingUSD.toLocaleString('en-US')}
                        </div>
                      </div>
                    )}

                    {resolved.amountSYP > 0 && (
                      <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 flex items-center justify-between text-xs font-mono">
                        <div className="space-y-0.5">
                          <div className="text-[10px] font-sans font-bold text-slate-500 dark:text-slate-400">
                            حساب الليرة السورية (SYP)
                          </div>
                          <div>
                            <span className="text-slate-600 dark:text-slate-300">
                              الأصل: {resolved.amountSYP.toLocaleString('en-US')} ل.س
                            </span>
                            {resolved.paidSYP > 0 && (
                              <span className="text-emerald-700 dark:text-emerald-400 mr-2 font-bold">
                                • المسدد: {resolved.paidSYP.toLocaleString('en-US')} ل.س
                              </span>
                            )}
                          </div>
                        </div>
                        <div
                          className={`font-black text-sm ${
                            resolved.remainingSYP <= 0
                              ? 'text-slate-400 line-through'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          المتبقي: {resolved.remainingSYP.toLocaleString('en-US')} ل.س
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1 font-mono">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {new Date(d.date).toLocaleDateString('ar-SY')}
                    </span>
                    {d.notes && <span>• {d.notes}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Debt Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title={
          editingDebt
            ? 'تعديل سجل الدين / الالتزام'
            : 'إضافة دين شخصي أو التزام آخر'
        }
        subtitle="قسم مستقل عن الزبائن والموردين ورأس المال — يقبل الدولار أو الليرة أو كليهما معاً"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <span>⚠️</span>
              <span>{formError}</span>
            </div>
          )}

          {/* Direction Classification */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              تصنيف الحركة *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setDebtType('payable')}
                className={`py-2.5 px-3 rounded-xl text-xs font-black border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                  debtType === 'payable'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>شخص نحن مدينون له: التزام</span>
              </button>

              <button
                type="button"
                onClick={() => setDebtType('receivable')}
                className={`py-2.5 px-3 rounded-xl text-xs font-black border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                  debtType === 'receivable'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>شخص مدين لنا: ذمة مدينة</span>
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم الشخص / الجهة *
            </label>
            <input
              type="text"
              required
              value={personName}
              onChange={(e) => setPersonName(e.target.value)}
              placeholder="مثال: صديقي فادي، أبو سمير، جهة أخرى..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-900 dark:text-white"
            />
          </div>

          {/* Dual Currency Inputs (USD & SYP simultaneously or single) */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-200">
              المبلغ (يمكنك إدخال الدولار فقط أو الليرة فقط أو كليهما معاً بدون تحويل):
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                  المبلغ بالدولار الأمريكي (USD $)
                </label>
                <NumberInput
                  value={amountUSD}
                  onChange={setAmountUSD}
                  min={0}
                  step={5}
                  placeholder="0"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-amber-700 dark:text-amber-400 mb-1">
                  المبلغ بالليرة السورية (SYP ل.س)
                </label>
                <NumberInput
                  value={amountSYP}
                  onChange={setAmountSYP}
                  min={0}
                  step={10000}
                  placeholder="0"
                />
              </div>
            </div>
          </div>

          {/* Accounting Mode Selector: Opening Balance / Business Cash / Non-Cash Project */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              {debtType === 'receivable'
                ? 'تصنيف الذمة وتأثيرها على الصندوق *'
                : 'تصنيف الالتزام وتأثيره على الصندوق *'}
            </label>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => setEntryMode('opening_balance')}
                className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                  entryMode === 'opening_balance'
                    ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                <div className="font-bold text-xs flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#FFAA47]" />
                  <span>رصيد افتتاحي بدون حركة صندوق</span>
                </div>
                <p
                  className={`text-[10px] mt-1 ${
                    entryMode === 'opening_balance' ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  يدخل في الميزانية العامة وتقرير الأرصدة الافتتاحية وصافي القيمة دون تعديل رصيد الصندوق
                </p>
              </button>

              <button
                type="button"
                onClick={() => setEntryMode('business_cash')}
                className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                  entryMode === 'business_cash'
                    ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                <div className="font-bold text-xs flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#FFAA47]" />
                  <span>
                    {debtType === 'receivable'
                      ? 'حركة نقدية عبر صندوق المركز (إقراض من الصندوق)'
                      : 'حركة نقدية عبر صندوق المركز (دخل إلى الصندوق)'}
                  </span>
                </div>
                <p
                  className={`text-[10px] mt-1 ${
                    entryMode === 'business_cash' ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  {debtType === 'receivable'
                    ? 'يخصم من الصندوق الفعلي ويثبت كذمة مدينة لصالح المشروع'
                    : 'يدخل إلى الصندوق الفعلي كالتزام على المشروع وليس رأس مال ولا ربحاً'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setEntryMode('non_cash_project')}
                className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                  entryMode === 'non_cash_project'
                    ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                <div className="font-bold text-xs flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-amber-400" />
                  <span>التزام / ذمة بدون حركة صندوق (حساب آخر)</span>
                </div>
                <p
                  className={`text-[10px] mt-1 ${
                    entryMode === 'non_cash_project' ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  يمكن تصنيفه كدين يخص المشروع أو دين شخصي خاص مستبعد من التقييم
                </p>
              </button>
            </div>

            {entryMode === 'non_cash_project' && (
              <div className="mt-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2">
                <div className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  علاقة الدين بميزانية المشروع:
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setIsBusiness(true)}
                    className={`py-2 px-2 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      isBusiness
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    يخص المشروع ويدخل في الميزانية
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsBusiness(false)}
                    className={`py-2 px-2 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      !isBusiness
                        ? 'bg-slate-800 text-white border-slate-800'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    دين خاص خارج المشروع (مستبعد)
                  </button>
                </div>
              </div>
            )}
          </div>

          {debtType === 'payable' && (entryMode !== 'non_cash_project' || isBusiness) && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200">
                طبيعة مقابل الالتزام في التقييم المالي:
              </label>
              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => setAssetNature('none')}
                  className={`py-2 px-3 rounded-lg text-right text-[11px] font-bold border transition cursor-pointer ${
                    assetNature === 'none'
                      ? 'bg-[#153243] text-white border-[#153243]'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  التزام مالي / دين عادي للمشروع
                </button>
                <button
                  type="button"
                  onClick={() => setAssetNature('owned_asset')}
                  className={`py-2 px-3 rounded-lg text-right text-[11px] font-bold border transition cursor-pointer ${
                    assetNature === 'owned_asset'
                      ? 'bg-cyan-700 text-white border-cyan-700'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  مقابل أصل أو تجهيز مملوك للمشروع (مثل دواليب أو معدات)
                </button>
                <button
                  type="button"
                  onClick={() => setAssetNature('expense_or_rental')}
                  className={`py-2 px-3 rounded-lg text-right text-[11px] font-bold border transition cursor-pointer ${
                    assetNature === 'expense_or_rental'
                      ? 'bg-orange-700 text-white border-orange-700'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  تكلفة مركبة مستأجرة / مصروف تشغيلي بالدين (ليس أصلاً مملوكاً)
                </button>
              </div>
              {assetNature === 'owned_asset' && (
                <div className="pt-1">
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                    قيمة الأصل المقدرة بالدولار ($) — اتركه 0 لاعتماد قيمة الدين تلقائياً:
                  </label>
                  <NumberInput
                    value={assetValueUSD}
                    onChange={setAssetValueUSD}
                    min={0}
                    step={5}
                    placeholder="0"
                  />
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              التاريخ
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="تفاصيل إضافية..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-3 bg-[#FFAA47] hover:bg-[#ff9f2c] text-slate-950 font-black rounded-xl shadow-md transition active:scale-95 text-base cursor-pointer"
            >
              {editingDebt ? 'حفظ التعديلات' : 'تسجيل الحركة'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Loan Repayment Modal (Inputs strictly start at 0) */}
      <Modal
        isOpen={isRepayModalOpen}
        onClose={() => setIsRepayModalOpen(false)}
        title="تسجيل سداد جزئي أو كلي"
        subtitle={`الشخص: ${repayTargetDebt?.personName}`}
      >
        <form onSubmit={handleSaveRepayment} className="space-y-4">
          {repayError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <span>⚠️</span>
              <span>{repayError}</span>
            </div>
          )}

          {repayResolved && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
              <div className="font-bold text-slate-700 dark:text-slate-200">
                الرصيد المتبقي قبل هذه الدفعة:
              </div>
              <div className="flex flex-wrap gap-3 font-mono font-black">
                {repayResolved.remainingUSD > 0 && (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    ${repayResolved.remainingUSD.toLocaleString('en-US')} USD
                  </span>
                )}
                {repayResolved.remainingSYP > 0 && (
                  <span className="text-amber-600 dark:text-amber-400">
                    {repayResolved.remainingSYP.toLocaleString('en-US')} ل.س
                  </span>
                )}
              </div>
            </div>
          )}

          {!useCrossCurrency ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(!repayResolved || repayResolved.remainingUSD > 0 || repayResolved.amountUSD > 0) && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      المبلغ المسدد (USD $)
                    </label>
                    {repayResolved && repayResolved.remainingUSD > 0 && (
                      <button
                        type="button"
                        onClick={() => setRepayUSD(repayResolved.remainingUSD)}
                        className="text-[10px] font-bold text-emerald-600 hover:underline cursor-pointer"
                      >
                        كامل المتبقي
                      </button>
                    )}
                  </div>
                  <NumberInput
                    value={repayUSD}
                    onChange={setRepayUSD}
                    min={0}
                    step={5}
                    placeholder="0"
                  />
                </div>
              )}

              {(!repayResolved || repayResolved.remainingSYP > 0 || repayResolved.amountSYP > 0) && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-amber-700 dark:text-amber-400">
                      المبلغ المسدد (ل.س SYP)
                    </label>
                    {repayResolved && repayResolved.remainingSYP > 0 && (
                      <button
                        type="button"
                        onClick={() => setRepaySYP(repayResolved.remainingSYP)}
                        className="text-[10px] font-bold text-amber-600 hover:underline cursor-pointer"
                      >
                        كامل المتبقي
                      </button>
                    )}
                  </div>
                  <NumberInput
                    value={repaySYP}
                    onChange={setRepaySYP}
                    min={0}
                    step={10000}
                    placeholder="0"
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    عملة السداد *
                  </label>
                  <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setRepayCrossCurrency('USD')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                        repayCrossCurrency === 'USD'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      USD ($)
                    </button>
                    <button
                      type="button"
                      onClick={() => setRepayCrossCurrency('SYP')}
                      className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                        repayCrossCurrency === 'SYP'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      SYP (ل.س)
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    المبلغ المسدد *
                  </label>
                  <NumberInput
                    value={repayCrossAmount}
                    onChange={setRepayCrossAmount}
                    min={0}
                    step={repayCrossCurrency === 'USD' ? 5 : 10000}
                    placeholder="0"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  سعر صرف السداد (ل.س / USD) *
                </label>
                <NumberInput
                  value={repayExchangeRate}
                  onChange={setRepayExchangeRate}
                  min={1}
                  step={100}
                />
              </div>
            </div>
          )}

          {repayIsSingleCurrency && (
            <button
              type="button"
              onClick={() => {
                setUseCrossCurrency(!useCrossCurrency);
                setRepaySYP(0);
                setRepayUSD(0);
                setRepayCrossAmount(0);
              }}
              className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
            >
              {useCrossCurrency
                ? '← العودة للسداد المباشر بنفس العملة'
                : 'سداد بالعملة المقابلة بسعر الصرف؟'}
            </button>
          )}

          {repayTargetDebt?.type === 'receivable' ? (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                وجهة مبلغ السداد *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRepayDestination('business_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    repayDestination === 'business_cash'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#FFAA47]" />
                    <span>إلى صندوق العمل</span>
                  </div>
                  <p className="text-[10px] opacity-80 mt-1">
                    يدخل كاش الصندوق وينخفض دين العمل لنا
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRepayDestination('other_project_account')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    repayDestination === 'other_project_account' || repayDestination === 'personal_cash'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    <span>حساب مشروع آخر / تسوية بدون صندوق</span>
                  </div>
                  <p className="text-[10px] opacity-80 mt-1">
                    تنخفض الذمة ولا يدخل صندوق المركز ولا تتغير النقدية
                  </p>
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                مصدر مبلغ السداد *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRepaySource('business_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    repaySource === 'business_cash'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-white" />
                    <span>من صندوق المركز</span>
                  </div>
                  <p className="text-[10px] opacity-80 mt-1">
                    يخرج من كاش الصندوق وينخفض الالتزام (صافي القيمة ثابت)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRepaySource('other_project_account')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    repaySource === 'other_project_account' || repaySource === 'personal_cash'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    <span>حساب مشروع آخر / تسوية بدون صندوق</span>
                  </div>
                  <p className="text-[10px] opacity-80 mt-1">
                    ينخفض الالتزام دون تعديل كاش الصندوق أو إنشاء حركة وهمية
                  </p>
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              تاريخ السداد
            </label>
            <input
              type="date"
              value={repayDate}
              onChange={(e) => setRepayDate(e.target.value)}
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات
            </label>
            <input
              type="text"
              value={repayNotes}
              onChange={(e) => setRepayNotes(e.target.value)}
              placeholder="دفعة نقدية، تحويل..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base cursor-pointer"
            >
              تأكيد سداد الدفعة
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Delete Debt Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteTargetDebt}
        onClose={() => {
          setDeleteTargetDebt(null);
          setDeleteError(null);
        }}
        onConfirm={handleConfirmDelete}
        title={deleteTargetDebt?.type === 'receivable' ? 'تأكيد حذف ذمة مدينة' : 'تأكيد حذف التزام'}
        itemName={
          deleteTargetDebt
            ? (() => {
                const res = resolveOtherDebtAmounts(deleteTargetDebt);
                const parts: string[] = [];
                if (res.amountUSD > 0) parts.push(`$${res.amountUSD.toLocaleString('en-US')}`);
                if (res.amountSYP > 0) parts.push(`${res.amountSYP.toLocaleString('en-US')} ل.س`);
                return `${deleteTargetDebt.personName} (${parts.join(' و ')})`;
              })()
            : undefined
        }
        warningDetails={
          deleteError
            ? deleteError
            : deleteTargetDebt?.type === 'receivable'
            ? 'سيتم حذف هذا السجل نهائياً. وإذا كان الإقراض قد تم من صندوق العمل، فسيتم إرجاع المبلغ إلى رصيد الصندوق تلقائياً وعكس أي سدادات مرتبطة به.'
            : 'سيتم حذف هذا السجل نهائياً وعكس أي حركات مرتبطة به في الصندوق.'
        }
        confirmButtonText="نعم، احذف السجل"
      />
    </div>
  );
};
