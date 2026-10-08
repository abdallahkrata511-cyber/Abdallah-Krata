import React, { useState } from 'react';
import {
  PersonalDebt,
  Currency,
  AppSettings,
} from '../../types';
import { LocalDatabase } from '../../services/db';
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
} from 'lucide-react';

interface PersonalDebtsViewProps {
  settings: AppSettings;
  onRefreshData?: () => void;
}

export const PersonalDebtsView: React.FC<PersonalDebtsViewProps> = ({
  settings,
  onRefreshData,
}) => {
  const [debts, setDebts] = useState<PersonalDebt[]>(LocalDatabase.getPersonalDebts());
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingDebt, setEditingDebt] = useState<PersonalDebt | null>(null);

  // Form State
  const [personName, setPersonName] = useState('');
  const [amount, setAmount] = useState(0);
  const [currency, setCurrency] = useState<Currency>('SYP');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [status, setStatus] = useState<'active' | 'settled'>('active');
  const [deleteTargetDebt, setDeleteTargetDebt] = useState<PersonalDebt | null>(null);

  const reload = () => {
    setDebts(LocalDatabase.getPersonalDebts());
    if (onRefreshData) onRefreshData();
  };

  const handleOpenAdd = () => {
    setEditingDebt(null);
    setPersonName('');
    setAmount(0);
    setCurrency('SYP');
    setDate(new Date().toISOString().slice(0, 10));
    setNotes('');
    setStatus('active');
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (d: PersonalDebt) => {
    setEditingDebt(d);
    setPersonName(d.personName);
    setAmount(d.amount);
    setCurrency(d.currency);
    setDate(d.date ? d.date.slice(0, 10) : new Date().toISOString().slice(0, 10));
    setNotes(d.notes || '');
    setStatus(d.status);
    setIsAddModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!personName.trim() || amount <= 0) return;

    if (editingDebt) {
      LocalDatabase.updatePersonalDebt({
        ...editingDebt,
        personName: personName.trim(),
        amount,
        currency,
        date,
        notes: notes.trim() || undefined,
        status,
        updatedAt: new Date().toISOString(),
      });
    } else {
      LocalDatabase.addPersonalDebt({
        personName: personName.trim(),
        amount,
        currency,
        date,
        notes: notes.trim() || undefined,
        status,
      });
    }

    setIsAddModalOpen(false);
    reload();
  };

  const handleConfirmDelete = () => {
    if (!deleteTargetDebt) return;
    LocalDatabase.deletePersonalDebt(deleteTargetDebt.id);
    setDeleteTargetDebt(null);
    reload();
  };

  const handleToggleStatus = (d: PersonalDebt) => {
    const nextStatus = d.status === 'active' ? 'settled' : 'active';
    LocalDatabase.updatePersonalDebt({
      ...d,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
    reload();
  };

  // Totals of active personal debts
  const activeSYP = debts
    .filter((d) => d.status === 'active' && d.currency === 'SYP')
    .reduce((sum, d) => sum + d.amount, 0);

  const activeUSD = debts
    .filter((d) => d.status === 'active' && d.currency === 'USD')
    .reduce((sum, d) => sum + d.amount, 0);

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
              <h2 className="text-xl sm:text-2xl font-black">ديوني الشخصية</h2>
              <p className="text-xs text-slate-300 mt-0.5">
                سجل مستقل تماماً للالتزامات والديون الشخصية المترتبة عليّ (معزولة عن حسابات العمل والصندوق)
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
          <span>إضافة دين شخصي عليّ</span>
        </button>
      </div>

      {/* Isolation notice */}
      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
        <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
        <span>
          <strong>تنبيه محاسبي:</strong> هذه الديون لا تدخل في أرباح المشروع، ولا في صندوق العمل، ولا في مطلوبات الموردين أو ذمم الزبائن، وتبقى التزاماً شخصياً بحتاً.
        </span>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {/* SYP Active Personal Debt */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              إجمالي ديني الشخصي بالليرة السورية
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

        {/* USD Active Personal Debt */}
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mb-1">
              إجمالي ديني الشخصي بالدولار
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
            <span>قائمة الديون الشخصية المسجلة ({debts.length})</span>
          </h3>
        </div>

        {debts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 space-y-2">
            <UserMinus className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-bold">لا توجد ديون شخصية مسجلة حالياً</p>
            <p className="text-xs text-slate-400">اضغط على "إضافة دين شخصي عليّ" لتسجيل أي التزام مالي خاص</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {debts.map((d) => (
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
                        d.status === 'settled'
                          ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {d.status === 'settled' ? 'مسدد بالكامل ✓' : 'دين قائم (عليّ)'}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1 font-mono">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {new Date(d.date).toLocaleDateString('ar-SY')}
                    </span>
                    {d.notes && <span>• {d.notes}</span>}
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end w-full sm:w-auto gap-4 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                  <div className="text-left font-mono">
                    <span
                      className={`text-base font-black ${
                        d.status === 'settled'
                          ? 'text-slate-400 line-through'
                          : d.currency === 'USD'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {d.currency === 'USD' ? `$${d.amount.toLocaleString('en-US')}` : `${d.amount.toLocaleString('en-US')} ل.س`}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(d)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer ${
                        d.status === 'settled'
                          ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                          : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100'
                      }`}
                    >
                      {d.status === 'settled' ? (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          <span>إعادة تنشيط</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle className="w-3.5 h-3.5" />
                          <span>تعيين كمسدد</span>
                        </>
                      )}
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
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Add / Edit Personal Debt Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        title={editingDebt ? 'تعديل دين شخصي' : 'تسجيل دين شخصي جديد عليّ'}
        subtitle="دين شخصي خارج حسابات العمل وصندوق المحل تماماً"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم الشخص / الدائن *
            </label>
            <input
              type="text"
              required
              value={personName}
              onChange={(e) => setPersonName(e.target.value)}
              placeholder="مثال: صديقي محمد، أبو خالد، أخي..."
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
                  onClick={() => setCurrency('SYP')}
                  className={`py-2.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    currency === 'SYP'
                      ? 'bg-amber-500 text-slate-950 border-amber-500 shadow-sm font-black'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                  }`}
                >
                  ليرة سورية (SYP)
                </button>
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                تاريخ الدين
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
                الحالة
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as any)}
                className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-bold text-slate-900 dark:text-white"
              >
                <option value="active">دين قائم (نشط)</option>
                <option value="settled">تم التسديد بالكامل</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: قرض شخصي لشراء غرض منزلي..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-3 bg-amber-500 hover:bg-amber-600 text-slate-950 font-black rounded-xl shadow-md transition active:scale-95 text-base cursor-pointer"
            >
              {editingDebt ? 'حفظ التعديلات' : 'تسجيل الدين الشخصي'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Delete Personal Debt Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteTargetDebt}
        onClose={() => setDeleteTargetDebt(null)}
        onConfirm={handleConfirmDelete}
        title="تأكيد حذف الدين الشخصي"
        itemName={
          deleteTargetDebt
            ? `${deleteTargetDebt.personName} (${deleteTargetDebt.amount.toLocaleString('en-US')} ${deleteTargetDebt.currency})`
            : undefined
        }
        warningDetails="هل أنت متأكد من حذف هذا الدين الشخصي؟ لا يمكن التراجع عن هذه العملية."
        confirmButtonText="نعم، احذف الدين"
      />
    </div>
  );
};
