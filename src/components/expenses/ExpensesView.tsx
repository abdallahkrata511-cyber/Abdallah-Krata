import React, { useState, useMemo } from 'react';
import {
  WalletCards,
  Plus,
  Calendar,
  User,
  Trash2,
  Tag,
  Filter,
} from 'lucide-react';
import { Expense, AppSettings, Currency } from '../../types';
import { CurrencyBadge } from '../common/CurrencyBadge';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';

interface ExpensesViewProps {
  expenses: Expense[];
  settings: AppSettings;
  onAddExpense: (expense: Omit<Expense, 'id' | 'createdAt'>) => void;
  onSettleExpense?: (expenseId: string) => void;
  onDeleteExpense: (expenseId: string) => void;
  isAddModalOpenInitially?: boolean;
  onCloseInitialModal?: () => void;
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  expenses,
  settings,
  onAddExpense,
  onSettleExpense,
  onDeleteExpense,
  isAddModalOpenInitially = false,
  onCloseInitialModal,
}) => {
  const [isAddOpen, setIsAddOpen] = useState(isAddModalOpenInitially);
  const [selectedPersonFilter, setSelectedPersonFilter] = useState<string>('all');
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<Expense | null>(null);

  const ownerName = (settings.ownerName || '').trim() || 'صاحب المشروع';
  const normalizeExpensePerson = (p?: string) => {
    const trimmed = (p || '').trim();
    if (!trimmed || trimmed === 'عبدالله' || trimmed === 'صاحب المشروع') return ownerName;
    return trimmed;
  };

  // Form State
  const [amount, setAmount] = useState<number>(0);
  const [currency, setCurrency] = useState<Currency>(settings.baseCurrency);
  const [paymentStatus, setPaymentStatus] = useState<'paid' | 'accrued'>('paid');
  const [person, setPerson] = useState<string>(ownerName);
  const [customPerson, setCustomPerson] = useState<string>('');
  const [isCustomPerson, setIsCustomPerson] = useState<boolean>(false);
  const [category, setCategory] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const quickPersons = [ownerName];
  const commonCategories = [
    'بنزين سيارة التوزيع',
    'صيانة وتغيير زيت',
    'ضيافة ومصروف مستودع',
    'أجور عمال وعمل إضافي',
    'كهرباء وإنترنت ومحروقات',
    'أخرى',
  ];

  const rate = settings.exchangeRate || 15000;

  const handleOpenAdd = () => {
    setAmount(0);
    setCurrency(settings.baseCurrency);
    setPaymentStatus('paid');
    setPerson(ownerName);
    setIsCustomPerson(false);
    setCustomPerson('');
    setCategory('');
    setNotes('');
    setIsSubmitting(false);
    setIsAddOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || amount <= 0) return;
    setIsSubmitting(true);

    const finalPerson = isCustomPerson ? customPerson.trim() || 'آخر' : person;
    const nowIso = new Date().toISOString();

    try {
      onAddExpense({
        amount,
        currency,
        person: finalPerson,
        category: category.trim() || 'مصروف عام',
        date: nowIso,
        notes: notes.trim(),
        paymentStatus,
        paidFromCash: paymentStatus === 'paid',
        paidDate: paymentStatus === 'paid' ? nowIso : undefined,
      });

      setIsAddOpen(false);
      if (onCloseInitialModal) onCloseInitialModal();
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filter expenses
  const filteredExpenses = useMemo(() => {
    if (selectedPersonFilter === 'all') return expenses;
    return expenses.filter((e) => normalizeExpensePerson(e.person) === selectedPersonFilter);
  }, [expenses, selectedPersonFilter, ownerName]);

  // Total Expenses in base currency
  const totalExpensesSYP = useMemo(() => {
    return filteredExpenses.reduce((sum, e) => {
      const mult = e.currency === 'USD' ? rate : 1;
      return sum + e.amount * mult;
    }, 0);
  }, [filteredExpenses, rate]);

  return (
    <div className="space-y-4 pb-20 font-display">
      {/* Top Banner */}
      <ViewHeader
        title="المصاريف والنثريات اليومية"
        subtitle="تسجيل مصاريف سيارة التوزيع، البنزين، والضيافة مع اسم الشخص المسؤول."
        icon={WalletCards}
        actionButton={{
          label: 'تسجيل مصروف جديد',
          icon: Plus,
          onClick: handleOpenAdd,
        }}
      />

      {/* Summary Header Card */}
      <div className="glass-card border border-slate-200/80 dark:border-cyan-500/20 p-4 rounded-2xl flex items-center justify-between shadow-xs">
        <div>
          <span className="text-xs font-bold text-slate-600 dark:text-slate-400 block">إجمالي المصاريف:</span>
          <div className="mt-1">
            <CurrencyBadge
              amount={settings.baseCurrency === 'USD' ? totalExpensesSYP / rate : totalExpensesSYP}
              currency={settings.baseCurrency}
              size="lg"
            />
          </div>
        </div>

        {/* Filter by Person tabs */}
        <div className="flex items-center gap-1 glass-subcard p-1 rounded-xl text-xs font-bold">
          <button
            type="button"
            onClick={() => setSelectedPersonFilter('all')}
            className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
              selectedPersonFilter === 'all'
                ? 'btn-neon-primary'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            الكل
          </button>
          {quickPersons.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setSelectedPersonFilter(p)}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                selectedPersonFilter === p
                  ? 'btn-neon-primary'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {/* Expenses List */}
      {filteredExpenses.length === 0 ? (
        <div className="glass-card p-8 text-center rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 shadow-sm text-slate-500 dark:text-slate-400">
          <WalletCards className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
          <p className="font-bold text-sm">لا توجد مصاريف مسجلة</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredExpenses.map((exp) => {
            const isAccruedUnpaid = exp.paymentStatus === 'accrued' && !exp.paidDate;
            return (
              <div
                key={exp.id}
                className="glass-card rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 p-3.5 shadow-sm flex items-center justify-between hover:border-cyan-500/40 transition gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 bg-cyan-500/15 text-sky-700 dark:text-cyan-300 font-bold text-xs rounded border border-cyan-500/25 flex items-center gap-1">
                      <User className="w-3 h-3" />
                      <span>{normalizeExpensePerson(exp.person)}</span>
                    </span>
                    <h4 className="font-black text-sm text-slate-900 dark:text-slate-100 truncate">
                      {exp.category}
                    </h4>
                    {isAccruedUnpaid && (
                      <span className="px-2 py-0.5 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-bold text-[10px] rounded border border-amber-200 dark:border-amber-800">
                        مستحق - غير مدفوع
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      <span>{new Date(exp.date).toLocaleString('ar-SY')}</span>
                    </span>
                    {exp.notes && (
                      <>
                        <span>•</span>
                        <span className="truncate max-w-[200px] text-slate-600 dark:text-slate-400">{exp.notes}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {isAccruedUnpaid && onSettleExpense && (
                    <button
                      type="button"
                      onClick={() => onSettleExpense(exp.id)}
                      className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg transition cursor-pointer"
                    >
                      سداد من الصندوق
                    </button>
                  )}
                  <CurrencyBadge amount={exp.amount} currency={exp.currency} size="md" />
                  <button
                    type="button"
                    onClick={() => setDeleteExpenseTarget(exp)}
                    className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition"
                    title="حذف المصروف"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add Expense Modal */}
      <Modal
        isOpen={isAddOpen}
        onClose={() => {
          setIsAddOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title="تسجيل مصروف جديد"
        subtitle="تسجيل المبلغ، الشخص المسؤول، والتاريخ والوقت"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                المبلغ *
              </label>
              <NumberInput
                value={amount}
                onChange={(v) => setAmount(Math.max(0, v))}
                min={0}
                step={currency === 'USD' ? 1 : 5000}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                العملة
              </label>
              <div className="flex h-11 glass-subcard p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setCurrency('SYP')}
                  className={`flex-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    currency === 'SYP' ? 'btn-neon-primary' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  ل.س
                </button>
                <button
                  type="button"
                  onClick={() => setCurrency('USD')}
                  className={`flex-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    currency === 'USD' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  $ دولار
                </button>
              </div>
            </div>
          </div>

          {/* Person Selection */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              الشخص المسؤول عن الصرف *
            </label>
            <div className="flex gap-2 mb-2">
              <button
                type="button"
                onClick={() => {
                  setPerson(ownerName);
                  setIsCustomPerson(false);
                }}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  !isCustomPerson && person === ownerName
                    ? 'bg-cyan-500/15 border-cyan-500 text-sky-800 dark:text-cyan-200 shadow-xs'
                    : 'glass-subcard text-slate-700 dark:text-slate-300'
                }`}
              >
                {ownerName}
              </button>
              <button
                type="button"
                onClick={() => setIsCustomPerson(true)}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  isCustomPerson
                    ? 'bg-cyan-500/15 border-cyan-500 text-sky-800 dark:text-cyan-200 shadow-xs'
                    : 'glass-subcard text-slate-700 dark:text-slate-300'
                }`}
              >
                شخص آخر
              </button>
            </div>

            {isCustomPerson && (
              <input
                type="text"
                value={customPerson}
                onChange={(e) => setCustomPerson(e.target.value)}
                placeholder="أدخل اسم الشخص المسؤول..."
                className="glass-input w-full h-10 px-3 rounded-xl text-xs"
              />
            )}
          </div>

          {/* Category */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              بند المصروف / التصنيف *
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="glass-input w-full h-11 px-3 rounded-xl text-sm font-semibold"
            >
              {commonCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات وتفاصيل
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: فاتورة بنزين أو تصليح دولاب..."
              className="glass-input w-full h-10 px-3 rounded-xl text-xs"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              طريقة الدفع *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPaymentStatus('paid')}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  paymentStatus === 'paid'
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'glass-subcard text-slate-700 dark:text-slate-300'
                }`}
              >
                مدفوع من الصندوق الآن
              </button>
              <button
                type="button"
                onClick={() => setPaymentStatus('accrued')}
                className={`py-2 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  paymentStatus === 'accrued'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'glass-subcard text-slate-700 dark:text-slate-300'
                }`}
              >
                مصروف مستحق (غير مدفوع)
              </button>
            </div>
            {paymentStatus === 'accrued' && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-semibold">
                * يدخل في الالتزامات والأرباح فوراً ولا يخصم من الصندوق حتى تسدده لاحقاً.
              </p>
            )}
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting || amount <= 0}
              className="w-full py-3 bg-gradient-to-l from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 text-slate-950 font-black rounded-xl shadow-md transition active:scale-95 text-base disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting
                ? 'جاري الحفظ...'
                : paymentStatus === 'accrued'
                ? 'تسجيل كمصروف مستحق'
                : 'تسجيل المصروف في الصندوق'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Delete Expense Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteExpenseTarget}
        onClose={() => setDeleteExpenseTarget(null)}
        onConfirm={() => {
          if (deleteExpenseTarget) {
            onDeleteExpense(deleteExpenseTarget.id);
            setDeleteExpenseTarget(null);
          }
        }}
        title="حذف المصروف"
        description={
          deleteExpenseTarget?.paymentStatus === 'accrued' && !deleteExpenseTarget?.paidDate
            ? `هل أنت متأكد من حذف المصروف المستحق (${deleteExpenseTarget?.category}) بقيمة (${deleteExpenseTarget?.amount.toLocaleString('en-US')} ${deleteExpenseTarget?.currency})؟ لن يتأثر الصندوق لأنه غير مدفوع.`
            : `هل أنت متأكد من حذف هذا المصروف (${deleteExpenseTarget?.category}) بقيمة (${deleteExpenseTarget?.amount.toLocaleString('en-US')} ${deleteExpenseTarget?.currency})؟ سيتم إعادة المبلغ إلى الصندوق تلقائياً.`
        }
        confirmText={
          deleteExpenseTarget?.paymentStatus === 'accrued' && !deleteExpenseTarget?.paidDate
            ? 'نعم، حذف المصروف المستحق'
            : 'نعم، حذف واسترجاع رصيد الصندوق'
        }
      />
    </div>
  );
};
