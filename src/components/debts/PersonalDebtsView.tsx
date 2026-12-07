import React, { useState } from 'react';
import {
  PersonalDebt,
  OtherDebtType,
  DebtEntryMode,
  DebtAssetNature,
  DebtSource,
  DebtDestination,
  Currency,
  AppSettings,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { resolvePersonalDebtAmounts } from '../../services/debtHelpers';
import { Modal } from '../common/Modal';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { NumberInput } from '../common/NumberInput';
import {
  UserMinus,
  Plus,
  Trash2,
  Calendar,
  CheckCircle,
  Clock,
  Coins,
  DollarSign,
  AlertCircle,
  FileText,
  ArrowUpRight,
  ArrowDownLeft,
  Building2,
  User,
} from 'lucide-react';

interface PersonalDebtsViewProps {
  settings: AppSettings;
  onRefreshData?: () => void;
}

export const PersonalDebtsView: React.FC<PersonalDebtsViewProps> = ({
  onRefreshData,
}) => {
  const [debts, setDebts] = useState<PersonalDebt[]>(LocalDatabase.getPersonalDebts());
  const [activeTab, setActiveTab] = useState<OtherDebtType>('payable');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<PersonalDebt | null>(null);

  // Partial / Full Repayment Modal (All numeric defaults strictly 0)
  const [repayTarget, setRepayTarget] = useState<PersonalDebt | null>(null);
  const [repaySYP, setRepaySYP] = useState(0);
  const [repayUSD, setRepayUSD] = useState(0);
  const [repaySource, setRepaySource] = useState<DebtSource>('business_cash');
  const [repayDestination, setRepayDestination] = useState<DebtDestination>('business_cash');
  const [repayDate, setRepayDate] = useState(new Date().toISOString().slice(0, 10));
  const [repayNotes, setRepayNotes] = useState('');
  const [repayError, setRepayError] = useState<string | null>(null);

  // Add/Edit Form State (All numeric defaults strictly 0, text empty)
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
  const [deleteTargetDebt, setDeleteTargetDebt] = useState<PersonalDebt | null>(null);

  const reload = () => {
    setDebts(LocalDatabase.getPersonalDebts());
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

  const handleOpenEdit = (d: PersonalDebt) => {
    const resolved = resolvePersonalDebtAmounts(d);
    setEditingDebt(d);
    setDebtType(d.type || 'payable');
    setPersonName(d.personName);
    setAmountSYP(resolved.amountSYP);
    setAmountUSD(resolved.amountUSD);
    const derivedMode: DebtEntryMode =
      d.entryMode ||
      (d.isOpeningBalance || d.source === 'opening_balance' || d.destination === 'opening_balance'
        ? 'opening_balance'
        : ((d.type || 'payable') === 'receivable'
            ? d.source === 'business_cash'
            : d.destination === 'business_cash')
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
      setFormError('يرجى إدخال اسم الشخص');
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
        LocalDatabase.updatePersonalDebt({
          ...editingDebt,
          type: debtType,
          personName: personName.trim(),
          amount: compatAmount,
          currency: primaryCurrency,
          amountSYP,
          amountUSD,
          isBusiness: effectiveIsBusiness,
          isOpeningBalance,
          entryMode,
          assetNature: effectiveAssetNature,
          assetValueUSD: effectiveAssetValueUSD,
          source: debtType === 'receivable' ? cashChannel : editingDebt.source || cashChannel,
          destination: debtType === 'payable' ? cashChannel : editingDebt.destination || cashChannel,
          date,
          notes: notes.trim() || undefined,
          updatedAt: new Date().toISOString(),
        });
      } else {
        LocalDatabase.addPersonalDebt({
          type: debtType,
          personName: personName.trim(),
          amount: compatAmount,
          currency: primaryCurrency,
          amountSYP,
          amountUSD,
          isBusiness: effectiveIsBusiness,
          isOpeningBalance,
          entryMode,
          assetNature: effectiveAssetNature,
          assetValueUSD: effectiveAssetValueUSD,
          source: cashChannel,
          destination: cashChannel,
          date,
          notes: notes.trim() || undefined,
          status: 'active',
        });
      }

      setActiveTab(debtType);
      setIsAddModalOpen(false);
      reload();
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ أثناء حفظ الدين');
    }
  };

  const handleOpenRepay = (d: PersonalDebt) => {
    setRepayTarget(d);
    setRepaySYP(0);
    setRepayUSD(0);
    setRepaySource('business_cash');
    setRepayDestination('business_cash');
    setRepayDate(new Date().toISOString().slice(0, 10));
    setRepayNotes('');
    setRepayError(null);
  };

  const handleSaveRepay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTarget) return;
    if (repaySYP <= 0 && repayUSD <= 0) {
      setRepayError('يرجى إدخال مبلغ سداد أكبر من صفر');
      return;
    }
    try {
      LocalDatabase.addPersonalDebtPayment(repayTarget.id, {
        amountSYP: repaySYP,
        amountUSD: repayUSD,
        source: (repayTarget.type || 'payable') === 'payable' ? repaySource : undefined,
        destination: (repayTarget.type || 'payable') === 'receivable' ? repayDestination : undefined,
        date: repayDate,
        notes: repayNotes.trim() || undefined,
      });
      setRepayTarget(null);
      reload();
    } catch (err: any) {
      setRepayError(err?.message || 'حدث خطأ أثناء تسجيل السداد');
    }
  };

  const handleConfirmDelete = () => {
    if (!deleteTargetDebt) return;
    LocalDatabase.deletePersonalDebt(deleteTargetDebt.id);
    setDeleteTargetDebt(null);
    reload();
  };

  const handleToggleStatus = (d: PersonalDebt) => {
    const resolved = resolvePersonalDebtAmounts(d);
    const isSettled = d.status === 'settled';
    LocalDatabase.updatePersonalDebt({
      ...d,
      paidSYP: isSettled ? 0 : resolved.amountSYP,
      paidUSD: isSettled ? 0 : resolved.amountUSD,
      remainingSYP: isSettled ? resolved.amountSYP : 0,
      remainingUSD: isSettled ? resolved.amountUSD : 0,
      status: isSettled ? 'active' : 'settled',
      updatedAt: new Date().toISOString(),
    });
    reload();
  };

  const filteredDebts = debts.filter((d) => (d.type || 'payable') === activeTab);

  // Totals of active personal debts in current tab independently
  const activeSYP = filteredDebts.reduce(
    (sum, d) => sum + resolvePersonalDebtAmounts(d).remainingSYP,
    0
  );
  const activeUSD = Number(
    filteredDebts
      .reduce((sum, d) => sum + resolvePersonalDebtAmounts(d).remainingUSD, 0)
      .toFixed(2)
  );

  const repayResolved = repayTarget ? resolvePersonalDebtAmounts(repayTarget) : null;

  return (
    <div className="space-y-6 font-display pb-20">
      {/* Header Banner */}
      <div className="bg-gradient-to-l from-slate-900 via-slate-800 to-indigo-950 text-white p-5 sm:p-6 rounded-2xl shadow-md border border-slate-700/60 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30">
              <UserMinus className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-black">ديوني الشخصية والتزاماتها للمشروع</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                التزامات وذمم تخص مركز العطايا (تدخل في الميزانية وصافي القيمة) وتبقى أرصدة الدولار والليرة منفصلة لكل شخص
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenAdd}
          className="px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl text-xs sm:text-sm flex items-center gap-2 shadow-md transition active:scale-95 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>إضافة دين / رصيد افتتاحي</span>
        </button>
      </div>

      {/* Accounting Integration Notice */}
      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <span>
          <strong>الربط المحاسبي بالمشروع:</strong> الديون المسجلة هنا تخص <strong>مركز العطايا</strong>؛ فتظهر في إجمالي الموجودات أو الالتزامات والميزانية العامة وصافي قيمة المشروع وتقرير الأرصدة الافتتاحية، ولا تغيّر رصيد الصندوق عند التسجيل كرصيد افتتاحي أو بدون حركة صندوق، ولا تُحسب كمصاريف أو أرباح أو رأس مال أو ديون موردين/عملاء.
        </span>
      </div>

      {/* Direction Tabs */}
      <div className="flex p-1.5 bg-slate-200 dark:bg-slate-800 rounded-2xl gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('payable')}
          className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'payable'
              ? 'bg-rose-600 text-white shadow-md'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <ArrowUpRight className="w-4 h-4" />
          <span>شخص نحن مدينون له: التزام</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('receivable')}
          className={`flex-1 py-2.5 rounded-xl text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'receivable'
              ? 'bg-emerald-600 text-white shadow-md'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <ArrowDownLeft className="w-4 h-4" />
          <span>شخص مدين لنا: ذمة مدينة</span>
        </button>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              المتبقي بالليرة السورية (SYP)
            </span>
            <div className="text-2xl font-black font-mono text-amber-600 dark:text-amber-400">
              {activeSYP.toLocaleString('en-US')}{' '}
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
              المتبقي بالدولار الأمريكي (USD)
            </span>
            <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400">
              ${activeUSD.toLocaleString('en-US')}{' '}
              <span className="text-xs font-normal text-slate-500">USD</span>
            </div>
          </div>
          <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 border border-emerald-200 dark:border-emerald-800">
            <DollarSign className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Debts List */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-amber-500" />
            <span>قائمة الديون المسجلة ({filteredDebts.length})</span>
          </h3>
        </div>

        {filteredDebts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 space-y-2">
            <UserMinus className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-bold">لا توجد سجلات في هذا التصنيف حالياً</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredDebts.map((d) => {
              const resolved = resolvePersonalDebtAmounts(d);
              const isSettled = resolved.remainingSYP <= 0 && resolved.remainingUSD <= 0;
              const isPartial = !isSettled && (resolved.paidSYP > 0 || resolved.paidUSD > 0);
              const dType = d.type || 'payable';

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
                            ? 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                            : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isSettled ? 'مسدد بالكامل ✓' : isPartial ? 'مسدد جزئياً' : 'قائم'}
                      </span>

                      {d.isOpeningBalance || d.entryMode === 'opening_balance' ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                          <Building2 className="w-3 h-3" />
                          <span>رصيد افتتاحي للمشروع</span>
                        </span>
                      ) : d.entryMode === 'business_cash' ||
                        (dType === 'receivable' ? d.source === 'business_cash' : d.destination === 'business_cash') ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1">
                          <Building2 className="w-3 h-3 text-[#FFAA47]" />
                          <span>
                            {dType === 'payable' ? 'دخل لصندوق المركز' : 'صرف من صندوق المركز'}
                          </span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1">
                          <User className="w-3 h-3 text-slate-400" />
                          <span>{d.isBusiness === false ? 'خارج ميزانية المشروع' : 'للمشروع (بدون صندوق)'}</span>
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
                    </div>

                    <div className="flex items-center gap-1.5">
                      {!isSettled && (
                        <button
                          type="button"
                          onClick={() => handleOpenRepay(d)}
                          className="px-2.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>{(d.type || 'payable') === 'receivable' ? 'تحصيل دفعة' : 'تسديد دفعة'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleToggleStatus(d)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                          d.status === 'settled'
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>{d.status === 'settled' ? 'إعادة تنشيط' : 'تعيين كمسدد'}</span>
                      </button>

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
                        onClick={() => setDeleteTargetDebt(d)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition cursor-pointer"
                        title="حذف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {resolved.amountUSD > 0 && (
                      <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/40 flex items-center justify-between text-xs font-mono">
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
                        <span className="font-black text-emerald-700 dark:text-emerald-400">
                          المتبقي: ${resolved.remainingUSD.toLocaleString('en-US')}
                        </span>
                      </div>
                    )}

                    {resolved.amountSYP > 0 && (
                      <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 flex items-center justify-between text-xs font-mono">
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
                        <span className="font-black text-amber-700 dark:text-amber-400">
                          المتبقي: {resolved.remainingSYP.toLocaleString('en-US')} ل.س
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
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

      {/* Add / Edit Personal Debt Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title={editingDebt ? 'تعديل دين / التزام مشروع' : 'تسجيل دين أو رصيد افتتاحي للمشروع'}
        subtitle="يتبع لمركز العطايا في الميزانية وصافي القيمة — يقبل الدولار أو الليرة أو كليهما معاً"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold">
              ⚠️ {formError}
            </div>
          )}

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

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم الشخص *
            </label>
            <input
              type="text"
              required
              value={personName}
              onChange={(e) => setPersonName(e.target.value)}
              placeholder="مثال: أخي أحمد، صديقي محمد، أبو خالد..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                المبلغ بالدولار الأمريكي ($)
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
                المبلغ بالليرة السورية (ل.س)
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

          {/* Accounting Mode Selector */}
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
              className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl shadow-md transition active:scale-95 text-base cursor-pointer"
            >
              {editingDebt ? 'حفظ التعديلات' : 'تسجيل السجل'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Partial / Full Repayment Modal (Inputs strictly start at 0) */}
      <Modal
        isOpen={!!repayTarget}
        onClose={() => setRepayTarget(null)}
        title={(repayTarget?.type || 'payable') === 'receivable' ? 'تسجيل تحصيل جزئي أو كلي' : 'تسجيل سداد جزئي أو كلي'}
        subtitle={`الشخص: ${repayTarget?.personName}`}
      >
        <form onSubmit={handleSaveRepay} className="space-y-4">
          {repayError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold">
              ⚠️ {repayError}
            </div>
          )}

          {repayResolved && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {repayResolved.remainingUSD > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      المبلغ المسدد (USD $)
                    </label>
                    <button
                      type="button"
                      onClick={() => setRepayUSD(repayResolved.remainingUSD)}
                      className="text-[10px] font-bold text-emerald-600 hover:underline cursor-pointer"
                    >
                      كامل ({repayResolved.remainingUSD})
                    </button>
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

              {repayResolved.remainingSYP > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-amber-700 dark:text-amber-400">
                      المبلغ المسدد (ل.س)
                    </label>
                    <button
                      type="button"
                      onClick={() => setRepaySYP(repayResolved.remainingSYP)}
                      className="text-[10px] font-bold text-amber-600 hover:underline cursor-pointer"
                    >
                      كامل ({repayResolved.remainingSYP.toLocaleString('en-US')})
                    </button>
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
          )}

          {/* Repayment / Collection Channel */}
          {(repayTarget?.type || 'payable') === 'receivable' ? (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                وجهة مبلغ التحصيل *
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
                    <span>إلى صندوق المركز</span>
                  </div>
                  <p className="text-[10px] opacity-80 mt-1">
                    يدخل الصندوق وتنخفض الذمة المدينة (صافي القيمة ثابت)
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
                    تنخفض الذمة ولا تتغير نقدية صندوق المركز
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
                    يخرج من الصندوق وينخفض الالتزام (صافي القيمة ثابت)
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                تاريخ الدفعة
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
                ملاحظات الدفعة
              </label>
              <input
                type="text"
                value={repayNotes}
                onChange={(e) => setRepayNotes(e.target.value)}
                placeholder="سداد جزئي، تحويل..."
                className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base cursor-pointer"
          >
            {(repayTarget?.type || 'payable') === 'receivable' ? 'تأكيد تسجيل التحصيل' : 'تأكيد تسجيل السداد'}
          </button>
        </form>
      </Modal>

      {/* Confirm Delete Personal Debt Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteTargetDebt}
        onClose={() => setDeleteTargetDebt(null)}
        onConfirm={handleConfirmDelete}
        title="تأكيد حذف السجل"
        itemName={deleteTargetDebt?.personName}
        warningDetails="هل أنت متأكد من حذف هذا السجل؟ سيتم عكس أي حركات نقدية مرتبطة به في الصندوق تلقائياً."
        confirmButtonText="نعم، احذف السجل"
      />
    </div>
  );
};
