import React, { useState, useMemo } from 'react';
import {
  Truck,
  Plus,
  Search,
  Phone,
  MapPin,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowLeftRight,
  Trash2,
  Edit2,
  History,
  Printer,
  FileText,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import {
  Supplier,
  SupplierTransaction,
  PurchaseInvoice,
  AppSettings,
  Currency,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { resolveSupplierOpeningBalances } from '../../services/supplierHelpers';
import { exportSupplierStatementPdf } from '../../services/pdfExport';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';
import { BACK_PRIORITY, useBackHandler } from '../../services/backNavigation';

interface SuppliersViewProps {
  suppliers: Supplier[];
  transactions: SupplierTransaction[];
  purchaseInvoices?: PurchaseInvoice[];
  settings: AppSettings;
  onAddSupplier: (supplier: Omit<Supplier, 'id' | 'createdAt'>) => void | Promise<void>;
  onUpdateSupplier: (supplier: Supplier) => void | Promise<void>;
  onDeleteSupplier: (supplierId: string) => void | Promise<void>;
  onAddTransaction: (tx: Omit<SupplierTransaction, 'id' | 'createdAt'>) => void | Promise<void>;
  onAddDualPayment?: (params: {
    supplierId: string;
    supplierName: string;
    amountSYP: number;
    amountUSD: number;
    date?: string;
    paymentMethod?: string;
    exchangeRate?: number;
    notes?: string;
  }) => void | Promise<void>;
  onAddCurrencySettlement?: (params: {
    supplierId: string;
    supplierName: string;
    fromCurrency: Currency;
    fromAmount: number;
    exchangeRate: number;
    date?: string;
    notes?: string;
  }) => void | Promise<void>;
  onUpdateTransaction?: (tx: SupplierTransaction) => void | Promise<void>;
  onDeleteTransaction: (txId: string) => void | Promise<void>;
  onDeleteTransactions?: (txIds: string[]) => void | Promise<void>;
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
  onAddDualPayment,
  onAddCurrencySettlement,
  onUpdateTransaction,
  onDeleteTransaction,
  onDeleteTransactions,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddSupplierOpen, setIsAddSupplierOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);

  // Transaction modal (Dual-currency Payment or Purchase)
  const [isTxModalOpen, setIsTxModalOpen] = useState(false);
  const [txSupplierId, setTxSupplierId] = useState<string>(suppliers[0]?.id || '');
  const [txType, setTxType] = useState<'purchase' | 'payment'>('payment');
  const [txPaidSYP, setTxPaidSYP] = useState<number>(0);
  const [txPaidUSD, setTxPaidUSD] = useState<number>(0);
  const [txPaymentMethod, setTxPaymentMethod] = useState<'cash' | 'transfer'>('cash');
  const [txAmount, setTxAmount] = useState<number>(0);
  const [txCurrency, setTxCurrency] = useState<Currency>(settings.baseCurrency);
  const [txNotes, setTxNotes] = useState<string>('');

  // Independent Currency Settlement Modal
  const [isSettlementModalOpen, setIsSettlementModalOpen] = useState(false);
  const [settlementSupplierId, setSettlementSupplierId] = useState<string>(suppliers[0]?.id || '');
  const [settlementFromCurrency, setSettlementFromCurrency] = useState<Currency>('SYP');
  const [settlementFromAmount, setSettlementFromAmount] = useState<number>(0);
  const [settlementRate, setSettlementRate] = useState<number>(settings.exchangeRate || 15000);
  const [settlementNotes, setSettlementNotes] = useState<string>('');

  // Selected supplier statement modal
  const [statementSupplier, setStatementSupplier] = useState<Supplier | null>(null);
  const [statementStartDate, setStatementStartDate] = useState<string>('');
  const [statementEndDate, setStatementEndDate] = useState<string>('');
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [pdfExportMsg, setPdfExportMsg] = useState<string | null>(null);
  const [deleteSupplierTarget, setDeleteSupplierTarget] = useState<Supplier | null>(null);
  const [deleteTxTarget, setDeleteTxTarget] = useState<SupplierTransaction | null>(null);
  const [deleteTxIdsTarget, setDeleteTxIdsTarget] = useState<{ ids: string[]; label: string } | null>(null);

  // Sub Tab: suppliers list vs payments register
  const [activeSubTab, setActiveSubTab] = useState<'suppliers' | 'payments'>('suppliers');

  useBackHandler(
    'suppliers-payments-subtab',
    activeSubTab === 'payments',
    () => setActiveSubTab('suppliers'),
    BACK_PRIORITY.SUBVIEW
  );

  // Edit Supplier Payment Modal states
  const [editingTx, setEditingTx] = useState<SupplierTransaction | null>(null);
  const [editTxAmount, setEditTxAmount] = useState<number>(0);
  const [editTxCurrency, setEditTxCurrency] = useState<Currency>('USD');
  const [editTxDate, setEditTxDate] = useState<string>('');
  const [editTxRate, setEditTxRate] = useState<number>(15000);
  const [editTxMethod, setEditTxMethod] = useState<string>('cash');
  const [editTxNotes, setEditTxNotes] = useState<string>('');

  // Supplier Add / Edit Form fields
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [openingBalanceSYP, setOpeningBalanceSYP] = useState(0);
  const [openingBalanceUSD, setOpeningBalanceUSD] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);
  const [settlementError, setSettlementError] = useState<string | null>(null);
  const [editTxError, setEditTxError] = useState<string | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);

  const rate = settings.exchangeRate || 15000;

  const handleOpenAdd = () => {
    setEditingSupplier(null);
    setFormError(null);
    setName('');
    setPhone('');
    setAddress('');
    setNotes('');
    setOpeningBalanceSYP(0);
    setOpeningBalanceUSD(0);
    setIsAddSupplierOpen(true);
  };

  const handleOpenEdit = (s: Supplier) => {
    const opening = resolveSupplierOpeningBalances(s);
    setEditingSupplier(s);
    setFormError(null);
    setName(s.name);
    setPhone(s.phone || '');
    setAddress(s.address || '');
    setNotes(s.notes || '');
    setOpeningBalanceSYP(opening.syp);
    setOpeningBalanceUSD(opening.usd);
    setIsAddSupplierOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!name.trim()) {
      setFormError('يرجى إدخال اسم المورد.');
      return;
    }

    const cleanSYP = Math.max(0, Number(openingBalanceSYP || 0));
    const cleanUSD = Math.max(0, Number(openingBalanceUSD || 0));
    setFormError(null);
    setIsSubmitting(true);

    try {
      if (editingSupplier) {
        await onUpdateSupplier({
          ...editingSupplier,
          name: name.trim(),
          phone: phone.trim(),
          address: address.trim(),
          notes: notes.trim(),
          openingBalanceSYP: cleanSYP,
          openingBalanceUSD: cleanUSD,
          initialDebtSYP: cleanSYP,
          initialDebtUSD: cleanUSD,
          initialDebt: cleanUSD > 0 && cleanSYP === 0 ? cleanUSD : cleanSYP,
          currency: cleanUSD > 0 && cleanSYP === 0 ? 'USD' : 'SYP',
        });
      } else {
        await onAddSupplier({
          name: name.trim(),
          company: '',
          phone: phone.trim(),
          address: address.trim(),
          notes: notes.trim(),
          openingBalanceSYP: cleanSYP,
          openingBalanceUSD: cleanUSD,
          initialDebtSYP: cleanSYP,
          initialDebtUSD: cleanUSD,
          initialDebt: cleanUSD > 0 && cleanSYP === 0 ? cleanUSD : cleanSYP,
          currency: cleanUSD > 0 && cleanSYP === 0 ? 'USD' : 'SYP',
        });
      }

      setIsAddSupplierOpen(false);
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ أثناء حفظ بيانات المورد.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenTx = (supplierId?: string, type: 'purchase' | 'payment' = 'payment') => {
    const targetId = supplierId || txSupplierId || suppliers[0]?.id || '';
    setTxError(null);
    setTxSupplierId(targetId);
    setTxType(type);
    setTxPaidSYP(0);
    setTxPaidUSD(0);
    setTxPaymentMethod('cash');
    setTxAmount(0);
    setTxCurrency(settings.baseCurrency);
    setTxNotes('');
    setIsTxModalOpen(true);
  };

  const handleOpenSettlement = (supplierId?: string) => {
    const targetId = supplierId || suppliers[0]?.id || '';
    setSettlementError(null);
    setSettlementSupplierId(targetId);
    setSettlementFromCurrency('SYP');
    setSettlementFromAmount(0);
    setSettlementRate(rate);
    setSettlementNotes('');
    setIsSettlementModalOpen(true);
  };

  const handleSaveTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const supp = suppliers.find((s) => s.id === txSupplierId);
    if (!supp) {
      setTxError('يرجى اختيار المورد.');
      return;
    }

    setTxError(null);
    setIsSubmitting(true);

    try {
      if (txType === 'payment') {
        const syp = Math.max(0, Number(txPaidSYP || 0));
        const usd = Math.max(0, Number(txPaidUSD || 0));
        if (syp <= 0 && usd <= 0) {
          setTxError('يرجى إدخال مبلغ دفع أكبر من صفر بالليرة أو بالدولار.');
          return;
        }

        if (onAddDualPayment) {
          await onAddDualPayment({
            supplierId: supp.id,
            supplierName: supp.name,
            amountSYP: syp,
            amountUSD: usd,
            date: new Date().toISOString(),
            paymentMethod: txPaymentMethod,
            exchangeRate: rate,
            notes: txNotes.trim(),
          });
        } else {
          await LocalDatabase.addSupplierDualPaymentVerified({
            supplierId: supp.id,
            supplierName: supp.name,
            amountSYP: syp,
            amountUSD: usd,
            date: new Date().toISOString(),
            paymentMethod: txPaymentMethod,
            exchangeRate: rate,
            notes: txNotes.trim(),
          });
        }
        setIsTxModalOpen(false);
        return;
      }

      if (txAmount <= 0) {
        setTxError('يرجى إدخال مبلغ أكبر من صفر.');
        return;
      }

      await onAddTransaction({
        supplierId: supp.id,
        supplierName: supp.name,
        type: 'purchase',
        amount: txAmount,
        currency: txCurrency,
        date: new Date().toISOString(),
        exchangeRate: rate,
        notes: txNotes.trim(),
      });

      setIsTxModalOpen(false);
    } catch (err: any) {
      setTxError(err?.message || 'حدث خطأ أثناء تسجيل الحركة.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const supp = suppliers.find((s) => s.id === settlementSupplierId);
    if (!supp || settlementFromAmount <= 0 || settlementRate <= 0) {
      setSettlementError('يرجى إدخال مورد ومبلغ وسعر صرف صحيح.');
      return;
    }

    setSettlementError(null);
    setIsSubmitting(true);

    const payload = {
      supplierId: supp.id,
      supplierName: supp.name,
      fromCurrency: settlementFromCurrency,
      fromAmount: settlementFromAmount,
      exchangeRate: settlementRate,
      date: new Date().toISOString(),
      notes: settlementNotes.trim(),
    };

    try {
      if (onAddCurrencySettlement) {
        await onAddCurrencySettlement(payload);
      } else {
        await LocalDatabase.addSupplierCurrencySettlementVerified(payload);
      }
      setIsSettlementModalOpen(false);
    } catch (err: any) {
      setSettlementError(err?.message || 'حدث خطأ أثناء تثبيت التسوية.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEditTx = (tx: SupplierTransaction) => {
    setEditTxError(null);
    setEditingTx(tx);
    setEditTxAmount(tx.amount);
    setEditTxCurrency(tx.currency);
    setEditTxDate(tx.date || new Date().toISOString());
    setEditTxRate(tx.exchangeRate || rate);
    setEditTxMethod(tx.paymentMethod || 'cash');
    setEditTxNotes(tx.notes || '');
  };

  const handleSaveEditTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !editingTx || editTxAmount <= 0) return;

    setEditTxError(null);
    setIsSubmitting(true);

    const updatedTx: SupplierTransaction = {
      ...editingTx,
      amount: editTxAmount,
      currency: editTxCurrency,
      date: editTxDate,
      exchangeRate: editTxRate,
      paymentMethod: editTxMethod,
      notes: editTxNotes.trim(),
    };

    try {
      if (onUpdateTransaction) {
        await onUpdateTransaction(updatedTx);
      } else {
        await LocalDatabase.updateSupplierTransactionVerified(updatedTx);
      }
      setEditingTx(null);
    } catch (err: any) {
      setEditTxError(err?.message || 'حدث خطأ أثناء تعديل الحركة.');
    } finally {
      setIsSubmitting(false);
    }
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
      const sAddr = (s.address || '')
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي');
      const sPhone = (s.phone || '').toLowerCase();
      return sName.includes(clean) || sComp.includes(clean) || sAddr.includes(clean) || sPhone.includes(clean);
    });
  }, [suppliers, searchQuery]);

  // Total Supplier Debt across all suppliers in independent SYP & USD (and informational valuation)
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
  }, [suppliers, transactions, purchaseInvoices, rate]);

  return (
    <div className="space-y-4 pb-20">
      {/* Top Banner & Header */}
      <ViewHeader
        title="الموردون والشركات الغذائية"
        subtitle="إدارة حسابات الموردين بالليرة السورية والدولار بشكل مستقل، سداد الدفعات، وكشوفات الحساب التفصيلية."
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

      {/* Total Debts Card - Both Currencies Independent */}
      <div className="bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs font-display">
        <div>
          <span className="text-xs font-bold text-amber-900 dark:text-amber-300 block">
            إجمالي الديون المستحقة للموردين (كل عملة مستقلة):
          </span>
          <div className="flex flex-wrap items-center gap-4 mt-1.5">
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">بالليرة السورية:</span>
              <span className={`text-lg font-black font-mono ${totalDebtSYP > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                {totalDebtSYP.toLocaleString('en-US')} ل.س
              </span>
            </div>
            <div className="h-8 w-px bg-amber-200 dark:bg-amber-800 hidden sm:block" />
            <div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block">بالدولار الأمريكي:</span>
              <span className={`text-lg font-black font-mono ${totalDebtUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                ${totalDebtUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
              </span>
            </div>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
            المعادل التقييمي بسعر اليوم (${totalEquivalentUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD) — دون دمج أو تحويل أصل الدين
          </div>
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
          placeholder="البحث باسم المورد أو الهاتف أو العنوان..."
          className="w-full h-12 pr-11 pl-4 rounded-2xl bg-white dark:bg-[#153243]/50 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-[#FFAA47] focus:border-[#FFAA47] shadow-xs font-display transition"
        />
      </div>

      {/* Suppliers Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filteredSuppliers.map((supp) => {
          const dualBalance = LocalDatabase.getSupplierDualBalance(supp.id);
          const isZeroBoth = Math.abs(dualBalance.syp) < 0.01 && Math.abs(dualBalance.usd) < 0.01;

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
                      onClick={() => {
                        const safety = LocalDatabase.canDeleteSupplier(supp.id);
                        if (!safety.safe) {
                          setBlockedReason(safety.reason || 'لا يمكن حذف هذا المورد.');
                          return;
                        }
                        setDeleteSupplierTarget(supp);
                      }}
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
                  {supp.address && (
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span>{supp.address}</span>
                    </div>
                  )}
                  {supp.notes && (
                    <p className="text-[11px] text-slate-400 italic">ملاحظة: {supp.notes}</p>
                  )}
                </div>
              </div>

              {/* Independent Dual-Currency Balance & Actions */}
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                    الرصيد المستحق للمورد:
                  </span>
                  {isZeroBoth ? (
                    <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                      حسابه خالص مسدد ✓
                    </span>
                  ) : (
                    <div className="space-y-0.5 font-mono">
                      <div className={`text-sm font-black ${
                        dualBalance.syp > 0 ? 'text-red-600 dark:text-red-400' : dualBalance.syp < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                      }`}>
                        {dualBalance.syp < 0 ? 'رصيد دائن: ' : ''}
                        {Math.abs(dualBalance.syp).toLocaleString('en-US')} ل.س
                      </div>
                      <div className={`text-sm font-black ${
                        dualBalance.usd > 0 ? 'text-red-600 dark:text-red-400' : dualBalance.usd < 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'
                      }`}>
                        {dualBalance.usd < 0 ? 'رصيد دائن: ' : ''}
                        ${Math.abs(dualBalance.usd).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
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
                    <span>حساب المورد</span>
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
                            : tx.type === 'currency_settlement'
                            ? 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300'
                            : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        }`}>
                          {tx.type === 'payment'
                            ? 'سداد دفعة'
                            : tx.type === 'currency_settlement'
                            ? 'تسوية بين العملتين'
                            : 'مشتريات'}
                        </span>
                      </td>
                      <td className="p-3 text-center font-bold text-slate-900 dark:text-slate-100">
                        {tx.type === 'currency_settlement' && tx.settlementDetails
                          ? `${tx.settlementDetails.fromAmount.toLocaleString('en-US')} ${tx.settlementDetails.fromCurrency} ← ${tx.settlementDetails.toAmount.toLocaleString('en-US')} ${tx.settlementDetails.toCurrency}`
                          : tx.currency === 'USD'
                          ? `$${tx.amount.toLocaleString('en-US')}`
                          : `${tx.amount.toLocaleString('en-US')} ل.س`}
                      </td>
                      <td className="p-3 text-center text-slate-500 font-sans">
                        1$ = {(tx.exchangeRate || rate).toLocaleString('en-US')}
                      </td>
                      <td className="p-3 text-slate-600 dark:text-slate-400 font-sans max-w-[200px] truncate">
                        {tx.notes || '-'}
                      </td>
                      <td className="p-3 text-center whitespace-nowrap font-sans">
                        <div className="flex items-center justify-center gap-1.5">
                          {tx.type !== 'currency_settlement' && (
                            <button
                              type="button"
                              onClick={() => handleOpenEditTx(tx)}
                              className="flex items-center gap-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/50 dark:hover:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold rounded-lg transition text-xs cursor-pointer"
                              title="تعديل الدفعة"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>تعديل</span>
                            </button>
                          )}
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

      {/* Add / Edit Supplier Modal (Requirements 1, 2, 3) */}
      <Modal
        isOpen={isAddSupplierOpen}
        onClose={() => setIsAddSupplierOpen(false)}
        title={editingSupplier ? 'تعديل بيانات المورد' : 'إضافة مورد جديد'}
        subtitle="بيانات المورد والرصيد الافتتاحي المستحق بالليرة السورية والدولار"
      >
        <form onSubmit={handleSaveSupplier} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم المورد *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: حورية، مؤسسة الفيحاء للتجارة..."
              className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                رقم الهاتف (اختياري)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09..."
                className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
                dir="ltr"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                العنوان (اختياري)
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="المدينة، المنطقة، السوق..."
                className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات (اختياري)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="أي ملاحظات إضافية عن المورد أو شروط التعامل..."
              className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white"
            />
          </div>

          {/* Dual Independent Opening Balance Section */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl space-y-3">
            <div>
              <span className="text-xs font-black text-slate-800 dark:text-slate-100 block">
                الرصيد الافتتاحي المستحق للمورد
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                يمكن إدخال الدين بالليرة السورية أو بالدولار أو بالعملتين معاً أو صفر — يُحفظ كل رصيد بشكل مستقل دون تحويل.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الدين بالليرة السورية (ل.س)
                </label>
                <NumberInput
                  value={openingBalanceSYP}
                  onChange={(v) => setOpeningBalanceSYP(Math.max(0, v))}
                  min={0}
                  step={50000}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الدين بالدولار الأمريكي ($)
                </label>
                <NumberInput
                  value={openingBalanceUSD}
                  onChange={(v) => setOpeningBalanceUSD(Math.max(0, v))}
                  min={0}
                  step={5}
                />
              </div>
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 bg-amber-600 hover:bg-amber-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'جاري الحفظ والتوثيق...' : editingSupplier ? 'حفظ التعديلات' : 'إضافة المورد'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Transaction Modal (Dual-Currency Payment or Manual Purchase) */}
      <Modal
        isOpen={isTxModalOpen}
        onClose={() => setIsTxModalOpen(false)}
        title="تسديد دفعة أو حركة مورد"
        subtitle="الدفع بالليرة السورية أو الدولار أو بالعملتين معاً بدون تحويل تلقائي"
      >
        <form onSubmit={handleSaveTx} className="space-y-4">
          {txError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{txError}</span>
            </div>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اختر المورد *
            </label>
            <select
              value={txSupplierId}
              onChange={(e) => setTxSupplierId(e.target.value)}
              required
              className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-bold text-slate-900 dark:text-white"
            >
              {suppliers.map((s) => {
                const dual = LocalDatabase.getSupplierDualBalance(s.id);
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} — {dual.syp.toLocaleString('en-US')} ل.س | ${dual.usd.toLocaleString('en-US')}
                  </option>
                );
              })}
            </select>
          </div>

          {(() => {
            const selectedDual = txSupplierId
              ? LocalDatabase.getSupplierDualBalance(txSupplierId)
              : { syp: 0, usd: 0 };
            return (
              <div className="grid grid-cols-2 gap-2 p-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl text-center">
                <div>
                  <span className="text-[10px] text-slate-500 block">الرصيد المستحق بالليرة</span>
                  <span className="text-sm font-black font-mono text-red-600 dark:text-red-400">
                    {selectedDual.syp.toLocaleString('en-US')} ل.س
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-500 block">الرصيد المستحق بالدولار</span>
                  <span className="text-sm font-black font-mono text-red-600 dark:text-red-400">
                    ${selectedDual.usd.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            );
          })()}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              نوع الحركة *
            </label>
            <div className="grid grid-cols-2 gap-2 h-11 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setTxType('payment')}
                className={`rounded-md text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                  txType === 'payment'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                <span>سداد دفعة (إنقاص دين)</span>
              </button>
              <button
                type="button"
                onClick={() => setTxType('purchase')}
                className={`rounded-md text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer ${
                  txType === 'purchase'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                <span>مشتريات يدوية (زيادة دين)</span>
              </button>
            </div>
          </div>

          {txType === 'payment' ? (
            <div className="space-y-3">
              <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-xl space-y-3">
                <span className="text-xs font-bold text-emerald-900 dark:text-emerald-200 block">
                  إدخال مبالغ الدفع (بالليرة أو الدولار أو العملتين معاً):
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                      المدفوع بالليرة السورية (ل.س)
                    </label>
                    <NumberInput
                      value={txPaidSYP}
                      onChange={(v) => setTxPaidSYP(Math.max(0, v))}
                      min={0}
                      step={50000}
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                      المدفوع بالدولار الأمريكي ($)
                    </label>
                    <NumberInput
                      value={txPaidUSD}
                      onChange={(v) => setTxPaidUSD(Math.max(0, v))}
                      min={0}
                      step={5}
                    />
                  </div>
                </div>
                <p className="text-[10px] text-emerald-800 dark:text-emerald-300">
                  تُخصم دفعة الليرة من دين الليرة فقط ودفعة الدولار من دين الدولار فقط بدون تحويل تلقائي.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  طريقة السداد
                </label>
                <select
                  value={txPaymentMethod}
                  onChange={(e) => setTxPaymentMethod(e.target.value as 'cash' | 'transfer')}
                  className="w-full h-10 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-900 dark:text-white"
                >
                  <option value="cash">نقداً من الصندوق (كاش)</option>
                  <option value="transfer">حوالة / صرافة</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsTxModalOpen(false);
                  handleOpenSettlement(txSupplierId);
                }}
                className="w-full py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                <span>تسوية / تحويل دين بين العملتين (عملية مستقلة)</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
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
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  العملة
                </label>
                <div className="flex h-11 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setTxCurrency('USD')}
                    className={`flex-1 rounded text-xs font-bold cursor-pointer ${
                      txCurrency === 'USD' ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    $ دولار
                  </button>
                  <button
                    type="button"
                    onClick={() => setTxCurrency('SYP')}
                    className={`flex-1 rounded text-xs font-bold cursor-pointer ${
                      txCurrency === 'SYP' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ل.س
                  </button>
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات أو رقم السند
            </label>
            <input
              type="text"
              value={txNotes}
              onChange={(e) => setTxNotes(e.target.value)}
              placeholder="مثال: تسليم كاش للمندوب، حوالة صرافة..."
              className="w-full h-10 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting || (txType === 'payment' ? txPaidSYP <= 0 && txPaidUSD <= 0 : txAmount <= 0)}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? 'جاري الحفظ والتوثيق...' : txType === 'payment' ? 'تثبيت الدفعة' : 'تثبيت العملية'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Independent Currency Settlement Modal (Requirement 5) */}
      <Modal
        isOpen={isSettlementModalOpen}
        onClose={() => setIsSettlementModalOpen(false)}
        title="تسوية مستقلة بين العملتين"
        subtitle="تحويل دين المورد بين الليرة السورية والدولار بسعر صرف واضح وتفاصيل مسجلة"
      >
        <form onSubmit={handleSaveSettlement} className="space-y-4">
          {settlementError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{settlementError}</span>
            </div>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اختر المورد *
            </label>
            <select
              value={settlementSupplierId}
              onChange={(e) => setSettlementSupplierId(e.target.value)}
              required
              className="w-full h-11 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-bold text-slate-900 dark:text-white"
            >
              {suppliers.map((s) => {
                const dual = LocalDatabase.getSupplierDualBalance(s.id);
                return (
                  <option key={s.id} value={s.id}>
                    {s.name} — {dual.syp.toLocaleString('en-US')} ل.س | ${dual.usd.toLocaleString('en-US')}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اتجاه التسوية
            </label>
            <div className="grid grid-cols-2 gap-2 h-11 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg">
              <button
                type="button"
                onClick={() => setSettlementFromCurrency('SYP')}
                className={`rounded-md text-xs font-bold transition cursor-pointer ${
                  settlementFromCurrency === 'SYP'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                من ل.س إلى $ دولار
              </button>
              <button
                type="button"
                onClick={() => setSettlementFromCurrency('USD')}
                className={`rounded-md text-xs font-bold transition cursor-pointer ${
                  settlementFromCurrency === 'USD'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                من $ دولار إلى ل.س
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                المبلغ المحوّل ({settlementFromCurrency === 'SYP' ? 'ل.س' : 'USD'}) *
              </label>
              <NumberInput
                value={settlementFromAmount}
                onChange={(v) => setSettlementFromAmount(Math.max(0, v))}
                min={0}
                step={settlementFromCurrency === 'SYP' ? 50000 : 10}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                سعر الصرف المعتمد (1$ = ل.س) *
              </label>
              <NumberInput
                value={settlementRate}
                onChange={(v) => setSettlementRate(Math.max(1, v))}
                min={1}
                step={100}
              />
            </div>
          </div>

          {settlementFromAmount > 0 && settlementRate > 0 && (
            <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs space-y-1">
              <span className="font-bold text-indigo-900 dark:text-indigo-200 block">
                معاينة أثر التسوية:
              </span>
              <div className="font-mono text-indigo-700 dark:text-indigo-300 font-bold">
                {settlementFromCurrency === 'SYP'
                  ? `خصم ${settlementFromAmount.toLocaleString('en-US')} ل.س ← إضافة $${(settlementFromAmount / settlementRate).toFixed(2)} إلى دين الدولار`
                  : `خصم $${settlementFromAmount.toLocaleString('en-US')} ← إضافة ${Math.round(settlementFromAmount * settlementRate).toLocaleString('en-US')} ل.س إلى دين الليرة`}
              </div>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
                لا تؤثر هذه التسوية على رصيد الصندوق النقدي بل تنقل الرصيد بين عملتَي دين المورد فقط.
              </span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات الاتفاق والتسوية
            </label>
            <input
              type="text"
              value={settlementNotes}
              onChange={(e) => setSettlementNotes(e.target.value)}
              placeholder="مثال: تسوية بالاتفاق مع المورد..."
              className="w-full h-10 px-3 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-white"
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting || settlementFromAmount <= 0 || settlementRate <= 0}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-sm disabled:opacity-50 cursor-pointer"
          >
            {isSubmitting ? 'جاري التثبيت...' : 'تثبيت عملية التسوية'}
          </button>
        </form>
      </Modal>

      {/* Supplier Account & Statement Modal (Requirements 4 & 6) */}
      {statementSupplier && (() => {
        const statement = LocalDatabase.getSupplierStatement(
          statementSupplier.id,
          statementStartDate || undefined,
          statementEndDate || undefined
        );
        if (!statement) return null;

        const handleExportPdf = async () => {
          setIsExportingPdf(true);
          setPdfExportMsg(null);
          try {
            const res = await exportSupplierStatementPdf(
              statement.supplier,
              statement.rows,
              statement.currentBalanceUSD,
              settings,
              statementStartDate || undefined,
              statementEndDate || undefined,
              statement.currentBalanceSYP,
              {
                totalInvoicesCount: statement.totalInvoicesCount,
                totalPaymentsSYP: statement.totalPaymentsSYP,
                totalPaymentsUSD: statement.totalPaymentsUSD,
              }
            );
            if (res.success) {
              setPdfExportMsg('تم تصدير كشف الحساب إلى PDF بنجاح ✓');
              setTimeout(() => setPdfExportMsg(null), 4000);
            } else {
              setPdfExportMsg(res.error || 'حدث خطأ أثناء التصدير');
              setTimeout(() => setPdfExportMsg(null), 4000);
            }
          } catch (e: unknown) {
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
            title={`حساب المورد: ${statement.supplier.name}`}
            subtitle={`${statement.supplier.phone ? `هاتف: ${statement.supplier.phone}` : ''}${statement.supplier.address ? ` • ${statement.supplier.address}` : ''}`}
            maxWidth="2xl"
          >
            <div className="space-y-4">
              {pdfExportMsg && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  <span>{pdfExportMsg}</span>
                </div>
              )}

              {/* Prominent Dual-Currency Balance Header (Requirement 4 Example) */}
              <div className="p-4 bg-slate-900 text-white rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-lg font-black">{statement.supplier.name}</div>
                  {statement.supplier.notes && (
                    <div className="text-xs text-slate-300 mt-0.5">{statement.supplier.notes}</div>
                  )}
                </div>
                <div className="sm:text-left">
                  <span className="text-[11px] text-slate-300 block">الرصيد المستحق:</span>
                  <div className="flex flex-wrap sm:flex-col gap-3 sm:gap-0.5 font-mono font-black">
                    <span className={`text-lg ${statement.currentBalanceSYP > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                      {statement.currentBalanceSYP.toLocaleString('en-US')} ل.س
                    </span>
                    <span className={`text-lg ${statement.currentBalanceUSD > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
                      ${statement.currentBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                </div>
              </div>

              {/* 5 Summary KPI Cards (Requirement 4) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block mb-0.5">الرصيد المستحق (ل.س):</span>
                  <span className={`text-sm font-black font-mono ${statement.currentBalanceSYP > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {statement.currentBalanceSYP.toLocaleString('en-US')} ل.س
                  </span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block mb-0.5">الرصيد المستحق ($):</span>
                  <span className={`text-sm font-black font-mono ${statement.currentBalanceUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    ${statement.currentBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block mb-0.5">إجمالي الفواتير:</span>
                  <span className="text-sm font-black font-mono text-slate-800 dark:text-slate-200">
                    {statement.totalInvoicesCount}
                  </span>
                  {(statement.totalInvoicesSYP > 0 || statement.totalInvoicesUSD > 0) && (
                    <span className="text-[9px] text-slate-400 block font-mono">
                      {statement.totalInvoicesUSD > 0 ? `$${statement.totalInvoicesUSD.toLocaleString('en-US')} ` : ''}
                      {statement.totalInvoicesSYP > 0 ? `${statement.totalInvoicesSYP.toLocaleString('en-US')} ل.س` : ''}
                    </span>
                  )}
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <span className="text-[10px] text-slate-500 block mb-0.5">إجمالي المدفوعات بالليرة:</span>
                  <span className="text-sm font-black font-mono text-emerald-600 dark:text-emerald-400">
                    {statement.totalPaymentsSYP.toLocaleString('en-US')} ل.س
                  </span>
                </div>

                <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 col-span-2 sm:col-span-1">
                  <span className="text-[10px] text-slate-500 block mb-0.5">إجمالي المدفوعات بالدولار:</span>
                  <span className="text-sm font-black font-mono text-emerald-600 dark:text-emerald-400">
                    ${statement.totalPaymentsUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {/* Date Filter & PDF Export Bar */}
              <div className="p-3 bg-slate-50 dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 text-xs">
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
                      className="px-2 py-1 text-[11px] text-slate-500 hover:text-red-600 underline cursor-pointer"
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
                    <span>{isExportingPdf ? 'جاري إنشاء PDF...' : 'تصدير PDF'}</span>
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

              {/* Detailed Dual-Currency Statement Table (Requirement 6) */}
              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <div className="bg-slate-900 text-white px-3 py-2 text-xs font-bold flex justify-between items-center">
                  <span>كشف الحساب المفصل ({statement.rows.length} حركة)</span>
                  <span className="text-[11px] text-slate-400">كل حركة بعملتها الأصلية مع رصيد متبقٍ مستقل لكل عملة</span>
                </div>

                <div className="overflow-x-auto max-h-80 overflow-y-auto">
                  <table className="w-full text-right text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                        <th className="p-2 text-center">#</th>
                        <th className="p-2">التاريخ</th>
                        <th className="p-2">الحركة</th>
                        <th className="p-2 text-center">ليرة سورية</th>
                        <th className="p-2 text-center">دولار</th>
                        <th className="p-2 text-center">المتبقي (ل.س)</th>
                        <th className="p-2 text-center">المتبقي ($)</th>
                        <th className="p-2">ملاحظات</th>
                        <th className="p-2 text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                      {statement.rows.length === 0 ? (
                        <tr>
                          <td colSpan={9} className="p-6 text-center text-slate-400 font-sans">
                            لا توجد حركات مسجلة خلال هذه الفترة
                          </td>
                        </tr>
                      ) : (
                        statement.rows.map((ev, idx) => {
                          const linkedTxs = ev.txIds
                            ? transactions.filter((t) => ev.txIds?.includes(t.id))
                            : [];
                          const singleEditableTx =
                            linkedTxs.length === 1 && linkedTxs[0].type !== 'currency_settlement'
                              ? linkedTxs[0]
                              : null;

                          return (
                            <tr
                              key={ev.id}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition"
                            >
                              <td className="p-2 text-center text-slate-400 font-sans text-[11px]">{idx + 1}</td>
                              <td className="p-2 text-slate-600 dark:text-slate-400 whitespace-nowrap text-[11px]">
                                {new Date(ev.date).toLocaleDateString('ar-SY')}
                              </td>
                              <td className="p-2 font-bold font-sans text-slate-900 dark:text-slate-100">
                                {ev.title}
                                {ev.movementType === 'currency_settlement' && (
                                  <span className="block text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                                    1$ = {ev.exchangeRate.toLocaleString('en-US')} ل.س
                                  </span>
                                )}
                              </td>
                              <td className={`p-2 text-center font-bold ${
                                ev.sypMovement < 0 ? 'text-emerald-600 dark:text-emerald-400' : ev.sypMovement > 0 ? 'text-slate-900 dark:text-slate-100' : 'text-slate-400'
                              }`}>
                                {ev.sypMovement !== 0
                                  ? `${ev.sypMovement < 0 ? '-' : ''}${Math.abs(ev.sypMovement).toLocaleString('en-US')} ل.س`
                                  : '-'}
                              </td>
                              <td className={`p-2 text-center font-bold ${
                                ev.usdMovement < 0 ? 'text-emerald-600 dark:text-emerald-400' : ev.usdMovement > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400'
                              }`}>
                                {ev.usdMovement !== 0
                                  ? `${ev.usdMovement < 0 ? '-' : ''}$${Math.abs(ev.usdMovement).toLocaleString('en-US')}`
                                  : '-'}
                              </td>
                              <td className={`p-2 text-center font-black ${
                                ev.balanceAfterSYP > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                              }`}>
                                {ev.balanceAfterSYP.toLocaleString('en-US')} ل.س
                              </td>
                              <td className={`p-2 text-center font-black ${
                                ev.balanceAfterUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                              }`}>
                                ${ev.balanceAfterUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-2 text-slate-500 font-sans text-[11px] max-w-[160px] truncate">
                                {ev.notes || '-'}
                              </td>
                              <td className="p-2 text-center whitespace-nowrap font-sans">
                                {linkedTxs.length === 0 ? (
                                  <span className="text-slate-300">-</span>
                                ) : (
                                  <div className="flex items-center justify-center gap-1">
                                    {singleEditableTx && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEditTx(singleEditableTx)}
                                        className="p-1 text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-700 rounded transition cursor-pointer"
                                        title="تعديل الدفعة"
                                      >
                                        <Edit2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (linkedTxs.length === 1) {
                                          setDeleteTxTarget(linkedTxs[0]);
                                        } else {
                                          setDeleteTxIdsTarget({
                                            ids: linkedTxs.map((t) => t.id),
                                            label: `${ev.title} (${ev.paidSYP.toLocaleString('en-US')} ل.س + $${ev.paidUSD.toLocaleString('en-US')})`,
                                          });
                                        }
                                      }}
                                      className="p-1 text-red-600 hover:bg-red-50 dark:hover:bg-slate-700 rounded transition cursor-pointer"
                                      title="حذف الحركة"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 dark:bg-slate-800/90 font-black border-t-2 border-slate-300 dark:border-slate-600 font-mono">
                        <td colSpan={3} className="p-2.5 text-right font-sans text-slate-900 dark:text-white">
                          المتبقي المستحق للمورد:
                        </td>
                        <td colSpan={2} className="p-2.5 text-center text-slate-500 font-sans text-[11px]">
                          رصيد مستقل لكل عملة
                        </td>
                        <td className={`p-2.5 text-center ${statement.currentBalanceSYP > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {statement.currentBalanceSYP.toLocaleString('en-US')} ل.س
                        </td>
                        <td className={`p-2.5 text-center ${statement.currentBalanceUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          ${statement.currentBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                        </td>
                        <td colSpan={2}></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    const suppId = statement.supplier.id;
                    setStatementSupplier(null);
                    handleOpenTx(suppId, 'payment');
                  }}
                  className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>تسديد دفعة (ليرة / دولار / العملتين)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const suppId = statement.supplier.id;
                    setStatementSupplier(null);
                    handleOpenSettlement(suppId);
                  }}
                  className="py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>تسوية مستقلة بين العملتين</span>
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* Blocked Delete Supplier Reason Modal */}
      <Modal
        isOpen={!!blockedReason}
        onClose={() => setBlockedReason(null)}
        title="تعذّر حذف المورد"
        subtitle="حماية سلامة الأرصدة والميزانية العامة"
      >
        <div className="space-y-4">
          <div className="p-3.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-xs font-bold text-amber-900 dark:text-amber-200 flex items-start gap-2.5 leading-relaxed">
            <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>{blockedReason}</span>
          </div>
          <button
            type="button"
            onClick={() => setBlockedReason(null)}
            className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white font-bold rounded-xl text-sm transition cursor-pointer"
          >
            فهمت، إغلاق
          </button>
        </div>
      </Modal>

      {/* Confirm Delete Supplier Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteSupplierTarget}
        onClose={() => setDeleteSupplierTarget(null)}
        onConfirm={async () => {
          if (deleteSupplierTarget && !isSubmitting) {
            const target = deleteSupplierTarget;
            setIsSubmitting(true);
            try {
              await onDeleteSupplier(target.id);
              setDeleteSupplierTarget(null);
            } catch (err: any) {
              setDeleteSupplierTarget(null);
              setBlockedReason(err?.message || 'تعذّر حذف المورد.');
            } finally {
              setIsSubmitting(false);
            }
          }
        }}
        title="تأكيد حذف المورد"
        itemName={deleteSupplierTarget?.name}
        warningDetails="سيتم حذف هذا المورد نهائياً بعد التحقق من خلو حسابه من الديون والفواتير."
        confirmButtonText={isSubmitting ? 'جاري الحذف...' : 'نعم، حذف المورد'}
      />

      {/* Confirm Delete Supplier Transaction Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteTxTarget}
        onClose={() => setDeleteTxTarget(null)}
        onConfirm={async () => {
          if (deleteTxTarget && !isSubmitting) {
            const target = deleteTxTarget;
            setIsSubmitting(true);
            try {
              await onDeleteTransaction(target.id);
              setDeleteTxTarget(null);
            } catch (err: any) {
              setDeleteTxTarget(null);
              setBlockedReason(err?.message || 'تعذّر حذف حركة المورد.');
            } finally {
              setIsSubmitting(false);
            }
          }
        }}
        title="تأكيد حذف حركة المورد"
        itemName={
          deleteTxTarget
            ? `${
                deleteTxTarget.type === 'payment'
                  ? 'سداد دفعة'
                  : deleteTxTarget.type === 'currency_settlement'
                  ? 'تسوية عملة'
                  : 'فاتورة'
              } بقيمة ${deleteTxTarget.amount.toLocaleString('en-US')} ${deleteTxTarget.currency}`
            : undefined
        }
        warningDetails="سيتم إلغاء هذه الحركة وتصحيح رصيد المورد والصندوق تلقائياً."
        confirmButtonText={isSubmitting ? 'جاري الحذف...' : 'نعم، حذف وتصحيح الحساب'}
      />

      {/* Confirm Delete Grouped Dual Payment Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteTxIdsTarget}
        onClose={() => setDeleteTxIdsTarget(null)}
        onConfirm={async () => {
          if (deleteTxIdsTarget && !isSubmitting) {
            const target = deleteTxIdsTarget;
            setIsSubmitting(true);
            try {
              if (onDeleteTransactions) {
                await onDeleteTransactions(target.ids);
              } else {
                await LocalDatabase.deleteSupplierTransactionsByIdsVerified(target.ids);
              }
              setDeleteTxIdsTarget(null);
            } catch (err: any) {
              setDeleteTxIdsTarget(null);
              setBlockedReason(err?.message || 'تعذّر حذف الدفعة.');
            } finally {
              setIsSubmitting(false);
            }
          }
        }}
        title="تأكيد حذف دفعة المورد متعددة العملات"
        itemName={deleteTxIdsTarget?.label}
        warningDetails="سيتم إلغاء هذه الدفعة بعملتيها وتصحيح رصيد المورد والصندوق تلقائياً."
        confirmButtonText={isSubmitting ? 'جاري الحذف...' : 'نعم، حذف وتصحيح الحساب'}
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
            {editTxError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editTxError}</span>
              </div>
            )}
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
                disabled={isSubmitting || editTxAmount <= 0}
                className="py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition text-sm disabled:opacity-50 cursor-pointer"
              >
                {isSubmitting ? 'جاري الحفظ...' : 'حفظ التعديلات'}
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
