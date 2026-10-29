import React, { useState, useMemo } from 'react';
import {
  Truck,
  Plus,
  Search,
  Phone,
  Building2,
  Calendar,
  ArrowUpRight,
  ArrowDownLeft,
  Trash2,
  Edit2,
  History,
  Printer,
  FileText,
  CheckCircle2,
} from 'lucide-react';
import {
  Supplier,
  SupplierTransaction,
  PurchaseInvoice,
  AppSettings,
  Currency,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { exportSupplierStatementPdf } from '../../services/pdfExport';
import { CurrencyBadge } from '../common/CurrencyBadge';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';

interface SuppliersViewProps {
  suppliers: Supplier[];
  transactions: SupplierTransaction[];
  purchaseInvoices?: PurchaseInvoice[];
  settings: AppSettings;
  onAddSupplier: (supplier: Omit<Supplier, 'id' | 'createdAt'>) => void;
  onUpdateSupplier: (supplier: Supplier) => void;
  onDeleteSupplier: (supplierId: string) => void;
  onAddTransaction: (tx: Omit<SupplierTransaction, 'id' | 'createdAt'>) => void;
  onUpdateTransaction?: (tx: SupplierTransaction) => void;
  onDeleteTransaction: (txId: string) => void;
  getSupplierBalance: (supplierId: string) => number;
}

export const SuppliersView: React.FC<SuppliersViewProps> = ({
  suppliers,
  transactions,
  purchaseInvoices = [],
  settings,
  onAddSupplier,
  onUpdateSupplier,
  onDeleteSupplier,
  onAddTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  getSupplierBalance,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddSupplierOpen, setIsAddSupplierOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  // Transaction modal (Purchase or Payment)
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [txSupplierId, setTxSupplierId] = useState<string>(suppliers[0]?.id || '');
  const [txType, setTxType] = useState<'purchase' | 'payment'>('payment');
  const [txAmount, setTxAmount] = useState<number>(100);
  const [txCurrency, setTxCurrency] = useState<Currency>(settings.baseCurrency);
  const [txNotes, setTxNotes] = useState<string>('');

  // Selected supplier statement modal
  const [statementSupplier, setStatementSupplier] = useState<Supplier | null>(null);
  const [statementStartDate, setStatementStartDate] = useState<string>('');
  const [statementEndDate, setStatementEndDate] = useState<string>('');
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [pdfExportMsg, setPdfExportMsg] = useState<string | null>(null);
  const [deleteSupplierTarget, setDeleteSupplierTarget] = useState<Supplier | null>(null);
  const [deleteTxTarget, setDeleteTxTarget] = useState<SupplierTransaction | null>(null);

  // Sub Tab: suppliers list vs payments register
  const [activeSubTab, setActiveSubTab] = useState<'suppliers' | 'payments'>('suppliers');

  // Edit Supplier Payment Modal states
  const [editingTx, setEditingTx] = useState<SupplierTransaction | null>(null);
  const [editTxAmount, setEditTxAmount] = useState<number>(0);
  const [editTxCurrency, setEditTxCurrency] = useState<Currency>('USD');
  const [editTxDate, setEditTxDate] = useState<string>('');
  const [editTxRate, setEditTxRate] = useState<number>(15000);
  const [editTxMethod, setEditTxMethod] = useState<string>('cash');
  const [editTxNotes, setEditTxNotes] = useState<string>('');

  // Form fields
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [initialDebt, setInitialDebt] = useState(0);
  const [currency, setCurrency] = useState<Currency>(settings.baseCurrency);

  const rate = settings.exchangeRate || 15000;

  const handleOpenAdd = () => {
    setEditingSupplier(null);
    setName('');
    setCompany('');
    setPhone('');
    setInitialDebt(0);
    setCurrency(settings.baseCurrency);
    setIsAddSupplierOpen(true);
  };

  const handleOpenEdit = (s: Supplier) => {
    setEditingSupplier(s);
    setName(s.name);
    setCompany(s.company || '');
    setPhone(s.phone || '');
    setInitialDebt(s.initialDebt || 0);
    setCurrency(s.currency || 'USD');
    setIsAddSupplierOpen(true);
  };

  const handleSaveSupplier = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    if (editingSupplier) {
      onUpdateSupplier({
        ...editingSupplier,
        name: name.trim(),
        company: company.trim(),
        phone: phone.trim(),
        initialDebt,
        currency,
      });
    } else {
      onAddSupplier({
        name: name.trim(),
        company: company.trim(),
        phone: phone.trim(),
        initialDebt,
        currency,
      });
    }

    setIsAddSupplierOpen(false);
  };

  const handleOpenTx = (supplierId?: string, type: 'purchase' | 'payment' = 'payment') => {
    if (supplierId) setTxSupplierId(supplierId);
    setTxType(type);
    setTxAmount(0);
    setTxCurrency(settings.baseCurrency);
    setTxNotes('');
    setIsTxModalOpen(true);
  };

  const handleSaveTx = (e: React.FormEvent) => {
    e.preventDefault();
    if (txAmount <= 0) return;

    const supp = suppliers.find((s) => s.id === txSupplierId);
    if (!supp) return;

    onAddTransaction({
      supplierId: supp.id,
      supplierName: supp.name,
      type: txType,
      amount: txAmount,
      currency: txCurrency,
      date: new Date().toISOString(),
      notes: txNotes.trim(),
    });

    setIsTxModalOpen(false);
  };

  const handleOpenEditTx = (tx: SupplierTransaction) => {
    setEditingTx(tx);
    setEditTxAmount(tx.amount);
    setEditTxCurrency(tx.currency);
    setEditTxDate(tx.date || new Date().toISOString());
    setEditTxRate(tx.exchangeRate || rate);
    setEditTxMethod(tx.paymentMethod || 'cash');
    setEditTxNotes(tx.notes || '');
  };

  const handleSaveEditTx = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTx || editTxAmount <= 0) return;

    const updatedTx: SupplierTransaction = {
      ...editingTx,
      amount: editTxAmount,
      currency: editTxCurrency,
      date: editTxDate,
      exchangeRate: editTxRate,
      paymentMethod: editTxMethod,
      notes: editTxNotes.trim(),
    };

    if (onUpdateTransaction) {
      onUpdateTransaction(updatedTx);
    } else {
      LocalDatabase.updateSupplierTransaction(updatedTx);
    }
    setEditingTx(null);
  };

  // Filter suppliers with Arabic normalization
  const filteredSuppliers = useMemo(() => {
    if (!searchQuery.trim()) return suppliers;
    const clean = searchQuery
      .trim()
      .toLowerCase()
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي');

    return suppliers.filter((s) => {
      const sName = s.name
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي');
      const sComp = (s.company || '')
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي');
      return sName.includes(clean) || sComp.includes(clean);
    });
  }, [suppliers, searchQuery]);

  // Total Supplier Debt across all suppliers in USD and original currencies (Requirement 2 & 7)
  const { totalDebtUSD, totalDebtSYP, totalEquivalentUSD } = useMemo(() => {
    let usdSum = 0;
    let sypSum = 0;
    for (const s of suppliers) {
      const dual = LocalDatabase.getSupplierDualBalance(s.id);
      usdSum += dual.usd;
      sypSum += dual.syp;
    }
    const equivUSD = usdSum + (rate > 0 ? sypSum / rate : 0);
    return {
      totalDebtUSD: usdSum,
      totalDebtSYP: sypSum,
      totalEquivalentUSD: Number(equivUSD.toFixed(2)),
    };
  }, [suppliers, rate]);

  return (
    <div className="space-y-4 pb-20">
      {/* Top Banner & Header */}
      <ViewHeader
        title="الموردون والشركات الغذائية"
        subtitle="تسجيل مستحقات الموردين، سداد الدفعات، ومتابعة المدفوع والمتبقي مع التاريخ والوقت."
        icon={Truck}
        actionButton={{
          label: 'إضافة مورد',
          icon: Plus,
          onClick: handleOpenAdd,
        }}
        extraActions={
          <button
            type="button"
            onClick={() => handleOpenTx(undefined, 'payment')}
            className="flex items-center gap-1.5 px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-2xl text-xs sm:text-sm shadow-sm transition active:scale-95 cursor-pointer font-display"
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>تسجيل دفعة لمورد</span>
          </button>
        }
      />

      {/* Total Debts Card - Clearly Presented in USD (Requirement 2) */}
      <div className="bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs font-display">
        <div>
          <span className="text-xs font-bold text-amber-900 dark:text-amber-300 block">
            إجمالي ديون الموردين (المستحقة علينا بالدولار والليرة):
          </span>
          <div className="flex flex-wrap items-baseline gap-2 mt-1">
            <span className="text-2xl font-black font-mono text-red-600 dark:text-red-400">
              ${totalEquivalentUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD
            </span>
            <span className="text-xs text-slate-500 font-normal">
              (يعادل: {Math.round(totalEquivalentUSD * rate).toLocaleString('en-US')} ل.س)
            </span>
          </div>
          {(totalDebtUSD !== 0 || totalDebtSYP !== 0) && (
            <div className="text-xs text-slate-600 dark:text-slate-400 mt-1 font-mono">
              أصل الحركات: {totalDebtUSD !== 0 ? `$${totalDebtUSD.toLocaleString('en-US')} دولار ` : ''}
              {totalDebtSYP !== 0 ? `+ ${totalDebtSYP.toLocaleString('en-US')} ل.س` : ''}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <span className="text-xs text-amber-800 dark:text-amber-400 font-bold bg-white/80 dark:bg-slate-900/80 px-3 py-1.5 rounded-xl border border-amber-200/50 dark:border-amber-900/30">
            {suppliers.length} موردين مسجلين
          </span>
        </div>
      </div>

      {/* Sub Tabs: Suppliers vs Payments Ledger */}
      <div className="flex border-b border-slate-200 dark:border-slate-800 gap-6 text-sm font-bold">
        <button
          type="button"
          onClick={() => setActiveSubTab('suppliers')}
          className={`pb-2.5 transition border-b-2 cursor-pointer flex items-center gap-2 ${
            activeSubTab === 'suppliers'
              ? 'border-amber-500 text-amber-600 dark:text-amber-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
          }`}
        >
          <Truck className="w-4 h-4" />
          <span>الموردين والديون ({suppliers.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('payments')}
          className={`pb-2.5 transition border-b-2 cursor-pointer flex items-center gap-2 ${
            activeSubTab === 'payments'
              ? 'border-amber-500 text-amber-600 dark:text-amber-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-300'
          }`}
        >
          <History className="w-4 h-4" />
          <span>سجل الدفعات والحركات ({transactions.filter((t) => t.type === 'payment').length})</span>
        </button>
      </div>

      {activeSubTab === 'suppliers' && (
        <>
          {/* Search Bar */}
          <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
          <Search className="w-5 h-5 stroke-[2.2]" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="البحث باسم المورد أو الشركة..."
          className="w-full h-12 pr-11 pl-4 rounded-2xl bg-white dark:bg-[#153243]/50 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-[#FFAA47] focus:border-[#FFAA47] shadow-xs font-display transition"
        />
      </div>

      {/* Suppliers Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filteredSuppliers.map((supp) => {
          const dualBalance = LocalDatabase.getSupplierDualBalance(supp.id);
          const hasDebt = dualBalance.syp > 0 || dualBalance.usd > 0;

          return (
            <div
              key={supp.id}
              className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 hover:shadow-md transition flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-black text-base text-slate-900 dark:text-white leading-snug">
                      {supp.name}
                    </h3>
                    {supp.company && (
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block mt-0.5">
                        {supp.company}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleOpenEdit(supp)}
                      className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer"
                      title="تعديل"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteSupplierTarget(supp)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer"
                      title="حذف المورد"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 text-xs text-slate-500 space-y-1">
                  {supp.phone && (
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span dir="ltr">{supp.phone}</span>
                    </div>
                  )}
                  {supp.notes && (
                    <p className="text-[11px] text-slate-400 italic">ملاحظة: {supp.notes}</p>
                  )}
                </div>
              </div>

              {/* Balance & Actions */}
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                {(() => {
                  const balanceUSD = Number((dualBalance.usd + (rate > 0 ? dualBalance.syp / rate : 0)).toFixed(2));
                  return (
                    <div>
                      <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-0.5">
                        رصيد المورد الحالي بالدولار:
                      </span>
                      <div className="space-y-0.5">
                        {balanceUSD > 0 ? (
                          <div className="text-sm font-black font-mono text-red-600 dark:text-red-400">
                            ${balanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD
                          </div>
                        ) : balanceUSD < 0 ? (
                          <div className="text-xs font-black font-mono text-emerald-600 dark:text-emerald-400">
                            رصيد دائن لصالحنا: ${Math.abs(balanceUSD).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD
                          </div>
                        ) : (
                          <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                            حسابه خالص مسدد ✓
                          </span>
                        )}
                        {(dualBalance.syp !== 0 || dualBalance.usd !== 0) && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                            أصل الحركات: {dualBalance.usd !== 0 ? `$${dualBalance.usd.toLocaleString('en-US')} ` : ''}
                            {dualBalance.syp !== 0 ? `${dualBalance.syp.toLocaleString('en-US')} ل.س` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenTx(supp.id, 'payment')}
                    className="px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 font-bold rounded-lg text-xs transition cursor-pointer"
                  >
                    سداد دفعة
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatementSupplier(supp)}
                    className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 font-bold rounded-lg text-xs transition flex items-center gap-1 cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>كشف الحساب</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      </>
      )}

      {activeSubTab === 'payments' && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden font-display">
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">سجل دفعات وحركات الموردين</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                عرض وتعديل كافة الدفعات المسجلة للموردين مع تصحيح رصيد المورد والصندوق تلقائياً.
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleOpenTx(undefined, 'payment')}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition flex items-center gap-1 cursor-pointer font-sans"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>تسجيل دفعة جديدة</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800">
                  <th className="p-3 text-center">#</th>
                  <th className="p-3">التاريخ والوقت</th>
                  <th className="p-3">اسم المورد</th>
                  <th className="p-3 text-center">نوع الحركة</th>
                  <th className="p-3 text-center">المبلغ والعملة</th>
                  <th className="p-3 text-center">سعر الصرف</th>
                  <th className="p-3">ملاحظات / السند</th>
                  <th className="p-3 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-slate-400 font-sans">
                      لا توجد دفعات أو حركات مسجلة حالياً
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx, idx) => (
                    <tr key={tx.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition">
                      <td className="p-3 text-center text-slate-400 font-sans">{idx + 1}</td>
                      <td className="p-3 text-slate-600 dark:text-slate-400 font-sans whitespace-nowrap">
                        {new Date(tx.date).toLocaleString('ar-SY', { dateStyle: 'short', timeStyle: 'short' })}
                      </td>
                      <td className="p-3 font-bold font-sans text-slate-900 dark:text-slate-100">
                        {tx.supplierName}
                      </td>
                      <td className="p-3 text-center font-sans">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          tx.type === 'payment'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        }`}>
                          {tx.type === 'payment' ? 'سداد دفعة' : 'مشتريات'}
                        </span>
                      </td>
                      <td className="p-3 text-center font-bold text-slate-900 dark:text-slate-100">
                        {tx.currency === 'USD' ? `$${tx.amount.toLocaleString('en-US')}` : `${tx.amount.toLocaleString('en-US')} ل.س`}
                      </td>
                      <td className="p-3 text-center text-slate-500 font-sans">
                        1$ = {(tx.exchangeRate || rate).toLocaleString('en-US')}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-400 font-sans max-w-[200px] truncate">
                        {tx.notes || '-'}
                      </td>
                      <td className="p-3 text-center whitespace-nowrap font-sans">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEditTx(tx)}
                            className="flex items-center gap-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold rounded-lg transition text-xs cursor-pointer"
                            title="تعديل الدفعة"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTxTarget(tx)}
                            className="p-1 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition cursor-pointer"
                            title="حذف الحركة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Supplier Modal */}
      <Modal
        isOpen={isAddSupplierOpen}
        onClose={() => setIsAddSupplierOpen(false)}
        title={editingSupplier ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}
        subtitle="تسجيل اسم المورد، الشركة، ورصيد الدين الأولي"
      >
        <form onSubmit={handleSaveSupplier} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              اسم المورد / المسؤول *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: مؤسسة الفيحاء للتجارة، شركة الخير..."
              className="w-full h-11 px-3 bg-white border border-slate-300 rounded-lg text-sm font-semibold text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              اسم الشركة أو المعمل
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="مثال: شركة الزيوت والسمون..."
              className="w-full h-11 px-3 bg-white border border-slate-300 rounded-lg text-sm font-semibold text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              رقم الهاتف
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="09..."
              className="w-full h-11 px-3 bg-white border border-slate-300 rounded-lg text-sm"
              dir="ltr"
            />
          </div>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
            <div className="flex justify-between items-center">
              <label className="text-xs font-bold text-slate-700">
                المبلغ المستحق الأولي للمورد:
              </label>
              <div className="flex bg-slate-200 p-0.5 rounded text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setCurrency('USD')}
                  className={`px-2 py-0.5 rounded ${currency === 'USD' ? 'bg-emerald-600 text-white' : ''}`}
                >
                  $ دولار
                </button>
                <button
                  type="button"
                  onClick={() => setCurrency('SYP')}
                  className={`px-2 py-0.5 rounded ${currency === 'SYP' ? 'bg-blue-600 text-white' : ''}`}
                >
                  ل.س
                </button>
              </div>
            </div>

            <NumberInput
              value={initialDebt}
              onChange={(v) => setInitialDebt(Math.max(0, v))}
              min={0}
              step={currency === 'USD' ? 5 : 50000}
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="w-full py-3 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base"
            >
              {editingSupplier ? 'حفظ التعديلات' : 'إضافة المورد'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Transaction Modal (Payment or Purchase) */}
      <Modal
        isOpen={isTxModalOpen}
        onClose={() => setIsTxModalOpen(false)}
        title="حركة حساب مورد"
        subtitle="تسجيل دفعة سداد أو فاتورة مشتريات من المورد"
      >
        <form onSubmit={handleSaveTx} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              اختر المورد *
            </label>
            <select
              value={txSupplierId}
              onChange={(e) => setTxSupplierId(e.target.value)}
              required
              className="w-full h-11 px-3 bg-white border border-slate-300 rounded-lg text-sm font-bold text-slate-900"
            >
              {suppliers.map((s) => {
                const valUSD = LocalDatabase.getSupplierUSDValuation(s.id, rate);
                const abs = Math.abs(valUSD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                const label = valUSD > 0.009 ? `مطلوب له: ${abs} $` : valUSD < -0.009 ? `رصيد دائن لنا: ${abs} $` : `مسدد: 0.00 $`;
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.company || 'بدون شركة'}) - {label}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              نوع الحركة *
            </label>
            <div className="grid grid-cols-2 gap-2 h-11 bg-slate-100 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setTxType('payment')}
                className={`rounded-md text-xs font-bold transition flex items-center justify-center gap-1 ${
                  txType === 'payment'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>سداد دفعة (إنقاص دين)</span>
              </button>
              <button
                type="button"
                onClick={() => setTxType('purchase')}
                className={`rounded-md text-xs font-bold transition flex items-center justify-center gap-1 ${
                  txType === 'purchase'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>مشتريات بضاعة (زيادة دين)</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                المبلغ *
              </label>
              <NumberInput
                value={txAmount}
                onChange={(v) => setTxAmount(Math.max(0, v))}
                min={0}
                step={txCurrency === 'USD' ? 5 : 50000}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                العملة
              </label>
              <div className="flex h-11 bg-slate-100 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setTxCurrency('USD')}
                  className={`flex-1 rounded text-xs font-bold ${
                    txCurrency === 'USD' ? 'bg-emerald-600 text-white' : 'text-slate-600'
                  }`}
                >
                  $ دولار
                </button>
                <button
                  type="button"
                  onClick={() => setTxCurrency('SYP')}
                  className={`flex-1 rounded text-xs font-bold ${
                    txCurrency === 'SYP' ? 'bg-blue-600 text-white' : 'text-slate-600'
                  }`}
                >
                  ل.س
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              ملاحظات أو رقم السند
            </label>
            <input
              type="text"
              value={txNotes}
              onChange={(e) => setTxNotes(e.target.value)}
              placeholder="مثال: تسليم كاش للمندوب، حوالة صرافة..."
              className="w-full h-10 px-3 bg-white border border-slate-300 rounded-lg text-xs"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={txAmount <= 0}
              className="w-full py-3 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base disabled:opacity-50"
            >
              تثبيت العملية
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Statement Ledger Modal (Requirements 7 & 8) */}
      {statementSupplier && (() => {
        const suppInvoices = purchaseInvoices.filter((p) => p.supplierId === statementSupplier.id);
        const suppTxs = transactions.filter((t) => t.supplierId === statementSupplier.id);

        // Initial debt in USD
        const initialUSD = statementSupplier.initialDebtUSD ?? (statementSupplier.currency === 'USD' ? statementSupplier.initialDebt || 0 : (statementSupplier.initialDebt || 0) / rate);

        // Build all historical events
        interface StatementEvent {
          id: string;
          date: string;
          invoiceNumber: string;
          purchaseText: string;
          paidSYP: number;
          paidUSD: number;
          creditUSD: number;
          debtUSD: number;
          exchangeRate: number;
          impactUSD: number;
          balanceAfterUSD: number;
          notes?: string;
        }

        const events: StatementEvent[] = [];

        // 1. Initial balance event
        if (initialUSD !== 0) {
          events.push({
            id: 'init_bal',
            date: statementSupplier.createdAt || '2026-01-01T00:00:00',
            invoiceNumber: 'رصيد افتتاحي أولي',
            purchaseText: statementSupplier.currency === 'USD' ? `$${statementSupplier.initialDebt || 0}` : `${(statementSupplier.initialDebt || 0).toLocaleString('en-US')} ل.س`,
            paidSYP: 0,
            paidUSD: 0,
            creditUSD: 0,
            debtUSD: initialUSD,
            exchangeRate: rate,
            impactUSD: initialUSD,
            balanceAfterUSD: 0,
            notes: 'الرصيد المسجل عند إنشاء بطاقة المورد',
          });
        }

        // 2. Purchase Invoices
        for (const inv of suppInvoices) {
          const invRate = inv.invoiceExchangeRate || rate;
          const purchaseUSD = inv.totalUSD || 0;
          const purchaseSYP = inv.totalSYP || (inv.currency === 'SYP' ? inv.finalTotal : 0);
          const pText = purchaseUSD > 0 && purchaseSYP > 0
            ? `$${purchaseUSD.toLocaleString('en-US')} + ${purchaseSYP.toLocaleString('en-US')} ل.س`
            : purchaseUSD > 0
            ? `$${purchaseUSD.toLocaleString('en-US')}`
            : purchaseSYP > 0
            ? `${purchaseSYP.toLocaleString('en-US')} ل.س`
            : `$${(inv.finalTotal || 0).toLocaleString('en-US')}`;

          const dUSD = inv.remainingDebtUSD !== undefined ? inv.remainingDebtUSD : (inv.remainingDebt ?? 0);
          const cUSD = inv.supplierCreditUSD ?? 0;
          const netImpact = dUSD - cUSD;

          events.push({
            id: inv.id,
            date: inv.date,
            invoiceNumber: inv.invoiceNumber,
            purchaseText: pText,
            paidSYP: inv.paidSYP || 0,
            paidUSD: inv.paidUSD || 0,
            creditUSD: cUSD,
            debtUSD: dUSD,
            exchangeRate: invRate,
            impactUSD: netImpact,
            balanceAfterUSD: 0,
            notes: inv.notes,
          });
        }

        // 3. Manual ledger transactions
        for (const tx of suppTxs) {
          const txRate = tx.exchangeRate || rate;
          const isPayment = tx.type === 'payment';
          const amtUSD = tx.currency === 'USD' ? tx.amount : tx.amount / txRate;
          const netImpact = isPayment ? -amtUSD : amtUSD;

          events.push({
            id: tx.id,
            date: tx.date,
            invoiceNumber: isPayment ? 'سداد دفعة نقدية' : 'مشتريات يدوية',
            purchaseText: !isPayment ? `${tx.amount.toLocaleString('en-US')} ${tx.currency}` : '-',
            paidSYP: isPayment && tx.currency === 'SYP' ? tx.amount : 0,
            paidUSD: isPayment && tx.currency === 'USD' ? tx.amount : 0,
            creditUSD: 0,
            debtUSD: !isPayment ? amtUSD : 0,
            exchangeRate: txRate,
            impactUSD: netImpact,
            balanceAfterUSD: 0,
            notes: tx.notes,
          });
        }

        // Sort events chronologically
        events.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

        // Calculate running balance after each transaction (Requirement 7 & 8)
        let runningBal = 0;
        for (const ev of events) {
          runningBal = Number((runningBal + ev.impactUSD).toFixed(2));
          ev.balanceAfterUSD = runningBal;
        }

        // Apply date range filter
        const filteredEvents = events.filter((ev) => {
          if (statementStartDate && ev.date < statementStartDate) return false;
          if (statementEndDate && ev.date > statementEndDate + 'T23:59:59') return false;
          return true;
        });

        const currentFinalBalanceUSD = runningBal;

        const handleExportPdf = async () => {
          setIsExportingPdf(true);
          setPdfExportMsg(null);
          try {
            const res = await exportSupplierStatementPdf(
              statementSupplier,
              filteredEvents,
              currentFinalBalanceUSD,
              settings,
              statementStartDate || undefined,
              statementEndDate || undefined
            );
            if (res.success) {
              setPdfExportMsg('تم تصدير كشف الحساب إلى PDF بنجاح ✓');
              setTimeout(() => setPdfExportMsg(null), 4000);
            } else {
              setPdfExportMsg(res.error || 'حدث خطأ أثناء التصدير');
              setTimeout(() => setPdfExportMsg(null), 4000);
            }
          } catch (e: any) {
            console.error(e);
            setPdfExportMsg('تعذر تصدير كشف الحساب');
            setTimeout(() => setPdfExportMsg(null), 4000);
          } finally {
            setIsExportingPdf(false);
          }
        };

        return (
          <Modal
            isOpen={!!statementSupplier}
            onClose={() => setStatementSupplier(null)}
            title={`كشف حساب المورد: ${statementSupplier.name}`}
            subtitle={`الرصيد النهائي المستحق: $${currentFinalBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD`}
            maxWidth="2xl"
          >
            <div className="space-y-4">
              {/* Top Alert */}
              {pdfExportMsg && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  <span>{pdfExportMsg}</span>
                </div>
              )}

              {/* Date Filter & PDF Export Bar (Requirement 8) */}
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-600 dark:text-slate-400">من تاريخ:</span>
                    <input
                      type="date"
                      value={statementStartDate}
                      onChange={(e) => setStatementStartDate(e.target.value)}
                      className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-600 dark:text-slate-400">إلى تاريخ:</span>
                    <input
                      type="date"
                      value={statementEndDate}
                      onChange={(e) => setStatementEndDate(e.target.value)}
                      className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs"
                    />
                  </div>
                  {(statementStartDate || statementEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatementStartDate('');
                        setStatementEndDate('');
                      }}
                      className="px-2 py-1 text-[11px] text-slate-500 hover:text-red-600 underline"
                    >
                      إلغاء الفلترة
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    disabled={isExportingPdf}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-xs transition active:scale-95 disabled:opacity-50 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{isExportingPdf ? 'جاري إنشاء PDF...' : 'تصدير كشف حساب PDF'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="flex items-center gap-1.5 px-3 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-800 dark:text-slate-200 font-bold rounded-xl transition cursor-pointer"
                    title="طباعة كشف الحساب"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>طباعة</span>
                  </button>
                </div>
              </div>

              {/* Balance Summary Header Cards (Requirement 7) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center text-xs">
                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block mb-0.5">رصيد المورد بالدولار:</span>
                  <span className={`text-base font-black font-mono ${currentFinalBalanceUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    ${currentFinalBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </span>
                  <span className="text-[9px] text-slate-400 block mt-0.5">
                    {currentFinalBalanceUSD > 0 ? 'مستحق للمورد' : currentFinalBalanceUSD < 0 ? 'رصيد دائن لصالحنا' : 'خالص'}
                  </span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block mb-0.5">عدد فواتير الشراء:</span>
                  <span className="text-base font-black font-mono text-slate-800 dark:text-slate-200">
                    {suppInvoices.length}
                  </span>
                  <span className="text-[9px] text-indigo-500 block mt-0.5">فواتير مسجلة</span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block mb-0.5">دفعات مسددة بالدولار:</span>
                  <span className="text-base font-black font-mono text-emerald-600 dark:text-emerald-400">
                    ${(suppInvoices.reduce((s, i) => s + (i.paidUSD || 0), 0) + suppTxs.filter((t) => t.type === 'payment' && t.currency === 'USD').reduce((s, t) => s + t.amount, 0)).toLocaleString('en-US')}
                  </span>
                  <span className="text-[9px] text-emerald-500 block mt-0.5">نقداً كاش</span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 block mb-0.5">دفعات مسددة بالليرة:</span>
                  <span className="text-base font-black font-mono text-emerald-600 dark:text-emerald-400">
                    {(suppInvoices.reduce((s, i) => s + (i.paidSYP || 0), 0) + suppTxs.filter((t) => t.type === 'payment' && t.currency === 'SYP').reduce((s, t) => s + t.amount, 0)).toLocaleString('en-US')}
                  </span>
                  <span className="text-[9px] text-slate-400 block mt-0.5">ليرة سورية</span>
                </div>
              </div>

              {/* Detailed 9-Column Supplier Statement Ledger (Requirement 8) */}
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <div className="bg-slate-900 text-white px-3 py-2 text-xs font-bold flex justify-between items-center">
                  <span>جدول كشف الحساب التفصيلي ({filteredEvents.length} حركة)</span>
                  <span className="text-[11px] text-slate-400">مرتبة تصاعدياً مع الرصيد التراكمي بعد كل حركة</span>
                </div>

                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                        <th className="p-2 text-center">#</th>
                        <th className="p-2">التاريخ</th>
                        <th className="p-2">رقم الفاتورة / المرجع</th>
                        <th className="p-2 text-center">المشتريات</th>
                        <th className="p-2 text-center">سداد ل.س</th>
                        <th className="p-2 text-center">سداد دولار</th>
                        <th className="p-2 text-center">دفعة زائدة</th>
                        <th className="p-2 text-center">دين متبقي</th>
                        <th className="p-2 text-center">سعر الصرف</th>
                        <th className="p-2 text-left">الرصيد بعد الحركة ($)</th>
                        <th className="p-2 text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {filteredEvents.length === 0 ? (
                        <tr>
                          <td colSpan={11} className="p-6 text-center text-slate-400">
                            لا توجد حركات مسجلة خلال هذه الفترة
                          </td>
                        </tr>
                      ) : (
                        filteredEvents.map((ev, idx) => (
                          <tr
                            key={ev.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
                          >
                            <td className="p-2 text-center text-slate-400 font-sans text-[11px]">{idx + 1}</td>
                            <td className="p-2 text-slate-600 dark:text-slate-400 whitespace-nowrap text-[11px]">
                              {new Date(ev.date).toLocaleDateString('ar-SY')}
                            </td>
                            <td className="p-2 font-bold font-sans text-slate-900 dark:text-slate-100">
                              {ev.invoiceNumber}
                            </td>
                            <td className="p-2 text-center font-bold text-slate-800 dark:text-slate-200">
                              {ev.purchaseText || '-'}
                            </td>
                            <td className="p-2 text-center text-emerald-600 dark:text-emerald-400">
                              {ev.paidSYP > 0 ? `${ev.paidSYP.toLocaleString('en-US')} ل.س` : '-'}
                            </td>
                            <td className="p-2 text-center text-emerald-600 dark:text-emerald-400 font-bold">
                              {ev.paidUSD > 0 ? `$${ev.paidUSD.toLocaleString('en-US')}` : '-'}
                            </td>
                            <td className="p-2 text-center text-emerald-600 font-bold">
                              {ev.creditUSD > 0 ? `+$${ev.creditUSD.toLocaleString('en-US')}` : '-'}
                            </td>
                            <td className="p-2 text-center text-amber-600 dark:text-amber-400 font-bold">
                              {ev.debtUSD > 0 ? `$${ev.debtUSD.toLocaleString('en-US')}` : '-'}
                            </td>
                            <td className="p-2 text-center text-slate-500 text-[11px]">
                              1$ = {ev.exchangeRate.toLocaleString('en-US')}
                            </td>
                            <td className={`p-2 text-left font-black ${
                              ev.balanceAfterUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}>
                              ${ev.balanceAfterUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                            </td>
                            <td className="p-2 text-center whitespace-nowrap font-sans">
                              {(() => {
                                const origTx = transactions.find((t) => t.id === ev.id);
                                if (!origTx) return <span className="text-slate-300">-</span>;
                                return (
                                  <div className="flex items-center justify-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditTx(origTx)}
                                      className="p-1 text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-700 rounded transition cursor-pointer"
                                      title="تعديل الدفعة"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setDeleteTxTarget(origTx)}
                                      className="p-1 text-red-600 hover:bg-red-50 dark:hover:bg-slate-700 rounded transition cursor-pointer"
                                      title="حذف الحركة"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                );
                              })()}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Action Button */}
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setStatementSupplier(null);
                    handleOpenTx(statementSupplier.id, 'payment');
                  }}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition text-xs flex items-center justify-center gap-1.5"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>تسجيل دفعة سداد لهذا المورد</span>
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* Confirm Delete Supplier Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteSupplierTarget}
        onClose={() => setDeleteSupplierTarget(null)}
        onConfirm={() => {
          if (deleteSupplierTarget) {
            onDeleteSupplier(deleteSupplierTarget.id);
            setDeleteSupplierTarget(null);
          }
        }}
        title="تأكيد حذف المورد"
        itemName={deleteSupplierTarget?.name}
        warningDetails="سيتم حذف هذا المورد وجميع الحركات المرتبطة به. لا يمكن التراجع عن هذه العملية."
        confirmButtonText="نعم، حذف المورد"
      />

      {/* Confirm Delete Supplier Transaction Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteTxTarget}
        onClose={() => setDeleteTxTarget(null)}
        onConfirm={() => {
          if (deleteTxTarget) {
            onDeleteTransaction(deleteTxTarget.id);
            setDeleteTxTarget(null);
          }
        }}
        title="تأكيد حذف حركة المورد"
        itemName={
          deleteTxTarget
            ? `${deleteTxTarget.type === 'payment' ? 'سداد دفعة' : 'فاتورة'} بقيمة ${deleteTxTarget.amount.toLocaleString(
                'en-US'
              )} ${deleteTxTarget.currency}`
            : undefined
        }
        warningDetails="سيتم إلغاء هذه الحركة وتصحيح رصيد المورد والصندوق تلقائياً."
        confirmButtonText="نعم، حذف وتصحيح الحساب"
      />

      {/* Edit Supplier Payment / Transaction Modal (Stage 5) */}
      <Modal
        isOpen={!!editingTx}
        onClose={() => setEditingTx(null)}
        title={editingTx?.type === 'payment' ? 'تعديل دفعة مورد' : 'تعديل حركة مورد'}
        subtitle={`تعديل المبلغ أو التاريخ أو العملة للمورد: ${editingTx?.supplierName || ''}`}
      >
        {editingTx && (
          <form onSubmit={handleSaveEditTx} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                اسم المورد
              </label>
              <input
                type="text"
                disabled
                value={editingTx.supplierName}
                className="w-full h-11 px-3 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-bold text-slate-600 dark:text-slate-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  المبلغ المعدل *
                </label>
                <NumberInput
                  value={editTxAmount}
                  onChange={(v) => setEditTxAmount(Math.max(0, v))}
                  min={0.01}
                  step={editTxCurrency === 'USD' ? 5 : 50000}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  العملة
                </label>
                <div className="flex h-11 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setEditTxCurrency('USD')}
                    className={`flex-1 rounded text-xs font-bold transition ${
                      editTxCurrency === 'USD' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    $ دولار
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditTxCurrency('SYP')}
                    className={`flex-1 rounded text-xs font-bold transition ${
                      editTxCurrency === 'SYP' ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ل.س
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تاريخ ووقت الدفعة
                </label>
                <input
                  type="datetime-local"
                  value={editTxDate ? editTxDate.substring(0, 16) : ''}
                  onChange={(e) => setEditTxDate(e.target.value ? new Date(e.target.value).toISOString() : new Date().toISOString())}
                  className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  طريقة السداد
                </label>
                <select
                  value={editTxMethod}
                  onChange={(e) => setEditTxMethod(e.target.value)}
                  className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-bold"
                >
                  <option value="cash">نقداً من الصندوق (كاش)</option>
                  <option value="transfer">حوالة مكتب صرافة</option>
                  <option value="direct">سداد مباشر</option>
                </select>
              </div>
            </div>

            {editTxCurrency === 'SYP' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  سعر الصرف المعتمد للدفعة (1$ = X ل.س)
                </label>
                <NumberInput
                  value={editTxRate}
                  onChange={(v) => setEditTxRate(Math.max(1, v))}
                  min={1}
                  step={100}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                ملاحظات أو رقم السند
              </label>
              <input
                type="text"
                value={editTxNotes}
                onChange={(e) => setEditTxNotes(e.target.value)}
                placeholder="ملاحظات حول التعديل أو سند القبض..."
                className="w-full h-10 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs"
              />
            </div>

            {/* Save and Cancel buttons */}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <button
                type="submit"
                disabled={editTxAmount <= 0}
                className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition text-sm disabled:opacity-50 cursor-pointer"
              >
                حفظ التعديلات
              </button>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="py-2.5 bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition text-sm cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
