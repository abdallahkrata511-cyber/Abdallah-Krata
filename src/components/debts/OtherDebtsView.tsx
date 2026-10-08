import React, { useState } from 'react';
import {
  OtherDebt,
  OtherDebtType,
  DebtSource,
  DebtDestination,
  Currency,
  AppSettings,
} from '../../types';
import { LocalDatabase } from '../../services/db';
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
  History,
} from 'lucide-react';

interface OtherDebtsViewProps {
  settings: AppSettings;
  onRefreshData?: () => void;
}

export const OtherDebtsView: React.FC<OtherDebtsViewProps> = ({
  settings,
  onRefreshData,
}) => {
  const [activeTab, setActiveTab] = useState<OtherDebtType>('receivable');
  const [debts, setDebts] = useState<OtherDebt[]>(LocalDatabase.getOtherDebts());
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<OtherDebt | null>(null);

  // Repayment Modal
  const [isRepayModalOpen, setIsRepayModalOpen] = useState(false);
  const [repayTargetDebt, setRepayTargetDebt] = useState<OtherDebt | null>(null);
  const [repayAmount, setRepayAmount] = useState<number>(0);
  const [repayCurrency, setRepayCurrency] = useState<Currency>('USD');
  const [repayExchangeRate, setRepayExchangeRate] = useState<number>(settings.exchangeRate || 15000);
  const [repayDestination, setRepayDestination] = useState<DebtDestination>('business_cash');
  const [repaySource, setRepaySource] = useState<DebtSource>('business_cash');
  const [repayDate, setRepayDate] = useState(new Date().toISOString().slice(0, 10));
  const [repayNotes, setRepayNotes] = useState('');

  // Form State
  const [personName, setPersonName] = useState('');
  const [amount, setAmount] = useState(0);
  const [currency, setCurrency] = useState<Currency>('USD');
  const [source, setSource] = useState<DebtSource>('business_cash');
  const [destination, setDestination] = useState<DebtDestination>('business_cash');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  // Delete Confirmation State
  const [deleteTargetDebt, setDeleteTargetDebt] = useState<OtherDebt | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const reload = () => {
    setDebts(LocalDatabase.getOtherDebts());
    if (onRefreshData) onRefreshData();
  };

  const handleOpenAdd = () => {
    setEditingDebt(null);
    setPersonName('');
    setAmount(0);
    setCurrency('USD');
    setSource('business_cash');
    setDestination('business_cash');
    setDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (d: OtherDebt) => {
    setEditingDebt(d);
    setPersonName(d.personName);
    setAmount(d.amount);
    setCurrency(d.currency);
    setSource(d.source || 'business_cash');
    setDestination(d.destination || 'business_cash');
    setDate(d.date ? d.date.slice(0, 10) : new Date().toISOString().slice(0, 10));
    setNotes(d.notes || '');
    setFormError(null);
    setIsAddModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!personName.trim() || amount <= 0) return;
    setFormError(null);

    try {
      if (editingDebt) {
        LocalDatabase.updateOtherDebt({
          ...editingDebt,
          personName: personName.trim(),
          amount,
          currency,
          source,
          destination,
          date,
          notes: notes.trim() || undefined,
          updatedAt: new Date().toISOString(),
        });
      } else {
        LocalDatabase.addOtherDebt({
          personName: personName.trim(),
          type: activeTab,
          amount,
          currency,
          source,
          destination,
          date,
          notes: notes.trim() || undefined,
          status: 'active',
          isBusiness: activeTab === 'receivable' ? source === 'business_cash' : true,
        });
      }

      setIsAddModalOpen(false);
      reload();
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ أثناء حفظ الدين');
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
      setDeleteError(err?.message || 'حدث خطأ أثناء حذف الدين');
    }
  };

  // Open Repayment Modal
  const handleOpenRepay = (d: OtherDebt) => {
    setRepayTargetDebt(d);
    const rem = d.remainingAmount !== undefined ? d.remainingAmount : (d.amount - (d.paidAmount || 0));
    setRepayAmount(rem > 0 ? rem : d.amount);
    setRepayCurrency(d.currency);
    setRepayExchangeRate(settings.exchangeRate || 15000);
    setRepayDestination(d.source === 'business_cash' ? 'business_cash' : 'personal_cash');
    setRepaySource('business_cash');
    setRepayDate(new Date().toISOString().slice(0, 10));
    setRepayNotes('');
    setIsRepayModalOpen(true);
  };

  const handleSaveRepayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayTargetDebt || repayAmount <= 0) return;

    LocalDatabase.addOtherDebtPayment(repayTargetDebt.id, {
      amount: repayAmount,
      paymentCurrency: repayCurrency,
      exchangeRate: repayExchangeRate,
      destination: repayTargetDebt.type === 'receivable' ? repayDestination : undefined,
      source: repayTargetDebt.type === 'payable' ? repaySource : undefined,
      date: repayDate,
      notes: repayNotes.trim() || undefined,
    });

    setIsRepayModalOpen(false);
    reload();
  };

  // Filtered by active tab
  const filteredDebts = debts.filter((d) => d.type === activeTab);

  // Totals for current tab
  const totalSYP = filteredDebts
    .filter((d) => d.currency === 'SYP')
    .reduce((sum, d) => sum + (d.remainingAmount !== undefined ? d.remainingAmount : (d.amount - (d.paidAmount || 0))), 0);

  const totalUSD = filteredDebts
    .filter((d) => d.currency === 'USD')
    .reduce((sum, d) => sum + (d.remainingAmount !== undefined ? d.remainingAmount : (d.amount - (d.paidAmount || 0))), 0);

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
              <h2 className="text-xl sm:text-2xl font-black">ديون أخرى</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                سجل مستقل تماماً عن العملاء والموردين (للأصدقاء، الأقارب، القروض الخاصة، والذمم المتفرقة)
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
          <span>{activeTab === 'receivable' ? 'إضافة دين لنا (إقراض)' : 'إضافة دين علينا (استدانة)'}</span>
        </button>
      </div>

      {/* Tabs Switcher: "ديون لنا" / "ديون علينا" */}
      <div className="flex p-1.5 bg-slate-200 dark:bg-slate-800 rounded-2xl gap-1">
        <button
          type="button"
          onClick={() => setActiveTab('receivable')}
          className={`flex-1 py-3 rounded-xl text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'receivable'
              ? 'bg-emerald-600 text-white shadow-md'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ArrowDownLeft className="w-4 h-4" />
          <span>ديون لنا (مستحقات على الآخرين)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('payable')}
          className={`flex-1 py-3 rounded-xl text-xs sm:text-sm font-black transition flex items-center justify-center gap-2 cursor-pointer ${
            activeTab === 'payable'
              ? 'bg-rose-600 text-white shadow-md'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ArrowUpRight className="w-4 h-4" />
          <span>ديون علينا (التزامات ومطالبات متفرقة)</span>
        </button>
      </div>

      {/* Summary Cards for Current Tab */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* SYP Total */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {activeTab === 'receivable' ? 'متبقي ديون لنا بالليرة' : 'متبقي ديون علينا بالليرة'}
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

        {/* USD Total */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              {activeTab === 'receivable' ? 'متبقي ديون لنا بالدولار' : 'متبقي ديون علينا بالدولار'}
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
              {activeTab === 'receivable' ? 'قائمة ديون لنا (إقراض)' : 'قائمة ديون علينا (استدانة)'} ({filteredDebts.length})
            </span>
          </h3>
        </div>

        {filteredDebts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 space-y-2">
            <Users className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-bold">لا توجد ديون مسجلة في هذا القسم حالياً</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredDebts.map((d) => {
              const remaining = d.remainingAmount !== undefined ? d.remainingAmount : (d.amount - (d.paidAmount || 0));
              const isSettled = remaining <= 0;

              return (
                <div
                  key={d.id}
                  className="p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white text-sm">
                        {d.personName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          isSettled
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {isSettled ? 'مسدد بالكامل ✓' : `متبقي: ${remaining.toLocaleString('en-US')} ${d.currency}`}
                      </span>

                      {/* Display credit if overpayment happened */}
                      {d.creditAmount && d.creditAmount > 0 ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
                          فائض دائن: {d.creditAmount.toLocaleString('en-US')} {d.currency}
                        </span>
                      ) : null}

                      {/* Source/Destination badge */}
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1">
                        {d.source === 'business_cash' ? (
                          <>
                            <Building2 className="w-3 h-3 text-[#FFAA47]" />
                            <span>من صندوق العمل (أصل للعمل)</span>
                          </>
                        ) : (
                          <>
                            <User className="w-3 h-3 text-slate-400" />
                            <span>من مالي الشخصي</span>
                          </>
                        )}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1 font-mono">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {new Date(d.date).toLocaleDateString('ar-SY')}
                      </span>
                      <span>• أصل المبلغ: {d.amount.toLocaleString('en-US')} {d.currency}</span>
                      {(d.paidAmount || 0) > 0 && (
                        <span className="text-emerald-600 font-bold">• المسدد: {d.paidAmount?.toLocaleString('en-US')} {d.currency}</span>
                      )}
                      {d.notes && <span>• {d.notes}</span>}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end w-full sm:w-auto gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                    <div className="text-left font-mono">
                      <span
                        className={`text-base font-black ${
                          isSettled
                            ? 'text-slate-400 line-through'
                            : d.currency === 'USD'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {d.currency === 'USD' ? `$${remaining.toLocaleString('en-US')}` : `${remaining.toLocaleString('en-US')} ل.س`}
                      </span>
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
            ? 'تعديل سجل الدين'
            : activeTab === 'receivable'
            ? 'تسجيل دين لنا (إقراض لشخص)'
            : 'تسجيل دين علينا (استدانة)'
        }
        subtitle="حركة محاسبية مستقلة عن الزبائن والموردين"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <span>⚠️</span>
              <span>{formError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم الشخص / الجهة *
            </label>
            <input
              type="text"
              required
              value={personName}
              onChange={(e) => setPersonName(e.target.value)}
              placeholder="مثال: صديقي فادي، أبو سمير، شركة شحن..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                العملة *
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCurrency('USD')}
                  className={`py-2.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    currency === 'USD'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm font-black'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  دولار (USD $)
                </button>
                <button
                  type="button"
                  onClick={() => setCurrency('SYP')}
                  className={`py-2.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    currency === 'SYP'
                      ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-sm font-black'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  ليرة سورية (SYP)
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                المبلغ *
              </label>
              <NumberInput
                value={amount}
                onChange={setAmount}
                min={0}
                step={currency === 'USD' ? 5 : 10000}
              />
            </div>
          </div>

          {/* Requirement 3: مصدر المبلغ في حال "دين لنا" */}
          {activeTab === 'receivable' ? (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                مصدر المبلغ *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSource('business_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    source === 'business_cash'
                      ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#FFAA47]" />
                    <span>من صندوق العمل</span>
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    يخرج من كاش الصندوق ويثبت كـ (أصل للمشروع: ديون أخرى لنا)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setSource('personal_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    source === 'personal_cash'
                      ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    <span>من مالي الشخصي</span>
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    لا يمس كاش أو أرباح أو أصول العمل إطلاقاً
                  </p>
                </button>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                وجهة المبلغ المستدان *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDestination('business_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    destination === 'business_cash'
                      ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-[#FFAA47]" />
                    <span>إلى صندوق العمل</span>
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    يدخل كاش الصندوق ويثبت كـ (التزامات أخرى علينا للمشروع)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setDestination('personal_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    destination === 'personal_cash'
                      ? 'bg-[#153243] text-white border-[#153243] shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    <span>التزام تجاري مباشر (دون دخول الصندوق)</span>
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    التزام على العمل دون تغيير فوري في نقدية الصندوق
                  </p>
                </button>
              </div>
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

      {/* Loan Repayment Modal (Requirement 5) */}
      <Modal
        isOpen={isRepayModalOpen}
        onClose={() => setIsRepayModalOpen(false)}
        title="تسجيل سداد دفعة من الدين"
        subtitle={`تسجيل سداد لصالح: ${repayTargetDebt?.personName}`}
      >
        <form onSubmit={handleSaveRepayment} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                عملة السداد *
              </label>
              <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setRepayCurrency('USD')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    repayCurrency === 'USD'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500'
                  }`}
                >
                  USD ($)
                </button>
                <button
                  type="button"
                  onClick={() => setRepayCurrency('SYP')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    repayCurrency === 'SYP'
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
                المبلغ المسدد ({repayCurrency}) *
              </label>
              <NumberInput
                value={repayAmount}
                onChange={setRepayAmount}
                min={0}
                step={repayCurrency === 'USD' ? 5 : 10000}
              />
            </div>
          </div>

          {repayTargetDebt && repayTargetDebt.currency !== repayCurrency && (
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
          )}

          {/* Requirement 5: وجهة مبلغ السداد */}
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
                  <p className="text-[10px] text-emerald-100 mt-1">
                    يدخل كاش الصندوق وينخفض دين العمل لنا
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRepayDestination('personal_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    repayDestination === 'personal_cash'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    <span>إلى مالي الشخصي</span>
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    لا يدخل صندوق العمل ولا يغير رصيد الكاش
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
                    <span>من صندوق العمل</span>
                  </div>
                  <p className="text-[10px] text-rose-100 mt-1">
                    يخرج من كاش الصندوق وينخفض التزام العمل
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRepaySource('personal_cash')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer ${
                    repaySource === 'personal_cash'
                      ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  <div className="font-bold text-xs flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-amber-400" />
                    <span>من مالي الشخصي</span>
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    سداد من مال شخصي دون التأثير على كاش الصندوق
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
        title={deleteTargetDebt?.type === 'receivable' ? 'تأكيد حذف دين لنا' : 'تأكيد حذف دين علينا'}
        itemName={
          deleteTargetDebt
            ? `${deleteTargetDebt.personName} (${deleteTargetDebt.amount.toLocaleString('en-US')} ${deleteTargetDebt.currency})`
            : undefined
        }
        warningDetails={
          deleteError
            ? deleteError
            : deleteTargetDebt?.type === 'receivable'
            ? 'سيتم حذف هذا السجل نهائياً. وإذا كان الإقراض قد تم من صندوق العمل، فسيتم إرجاع المبلغ إلى رصيد الصندوق تلقائياً وعكس أي سدادات مرتبطة به.'
            : 'سيتم حذف هذا السجل نهائياً وعكس أي حركات مرتبطة به في الصندوق.'
        }
        confirmButtonText="نعم، احذف الدين"
      />
    </div>
  );
};
