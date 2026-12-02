import React, { useState, useMemo } from 'react';
import {
  ShoppingBag,
  Plus,
  Search,
  Printer,
  Edit2,
  Trash2,
  Calendar,
  Package,
  X,
  Eye,
  CheckCircle2,
  Coins,
  Building2,
  AlertCircle,
  Truck,
} from 'lucide-react';
import {
  PurchaseInvoice,
  PurchaseInvoiceItem,
  Product,
  Supplier,
  AppSettings,
  Currency,
} from '../../types';
import { LocalDatabase, calculateSupplierPaymentAllocation } from '../../services/db';
import { CurrencyBadge } from '../common/CurrencyBadge';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SmartPickerTrigger } from '../common/SmartPickerTrigger';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';

interface PurchasesViewProps {
  purchaseInvoices: PurchaseInvoice[];
  products: Product[];
  suppliers: Supplier[];
  settings: AppSettings;
  onCreatePurchaseInvoice: (
    invoice: Omit<PurchaseInvoice, 'id' | 'createdAt' | 'updatedAt'>
  ) => PurchaseInvoice | Promise<PurchaseInvoice>;
  onUpdatePurchaseInvoice: (invoice: PurchaseInvoice) => void | Promise<void>;
  onDeletePurchaseInvoice: (invoiceId: string) => void | Promise<void>;
  getSupplierBalance: (supplierId: string) => number;
  isCreateModalOpenInitially?: boolean;
  onCloseInitialModal?: () => void;
  initialSelectedSupplierId?: string;
}

export const PurchasesView: React.FC<PurchasesViewProps> = ({
  purchaseInvoices,
  products,
  suppliers,
  settings,
  onCreatePurchaseInvoice,
  onUpdatePurchaseInvoice,
  onDeletePurchaseInvoice,
  getSupplierBalance,
  isCreateModalOpenInitially = false,
  onCloseInitialModal,
  initialSelectedSupplierId,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(isCreateModalOpenInitially);
  const [editingInvoice, setEditingInvoice] = useState<PurchaseInvoice | null>(null);
  const [viewingInvoice, setViewingInvoice] = useState<PurchaseInvoice | null>(null);
  const [deletePurchaseTarget, setDeletePurchaseTarget] = useState<PurchaseInvoice | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Form State
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    initialSelectedSupplierId || suppliers[0]?.id || ''
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [invoiceCurrency, setInvoiceCurrency] = useState<Currency | 'MIXED'>('USD');
  const [invoiceExchangeRate, setInvoiceExchangeRate] = useState<number>(settings.exchangeRate || 15000);
  const [items, setItems] = useState<PurchaseInvoiceItem[]>([]);
  const [discount, setDiscount] = useState<number>(0);
  const [paidUSD, setPaidUSD] = useState<number>(0);
  const [paidSYP, setPaidSYP] = useState<number>(0);
  const [notes, setNotes] = useState<string>('');

  // Item selector state
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [itemCartons, setItemCartons] = useState<number>(1);
  const [itemPieces, setItemPieces] = useState<number>(0);
  const [itemCostPerCarton, setItemCostPerCarton] = useState<number>(0);
  const [itemCurrency, setItemCurrency] = useState<Currency>('USD');

  // Smart Picker modal states
  const [isSupplierPickerOpen, setIsSupplierPickerOpen] = useState<boolean>(false);
  const [isProductPickerOpen, setIsProductPickerOpen] = useState<boolean>(false);

  const rate = settings.exchangeRate || 15000;

  const handleOpenCreate = () => {
    setEditingInvoice(null);
    setFormError(null);
    setSelectedSupplierId(initialSelectedSupplierId || suppliers[0]?.id || '');
    setInvoiceCurrency('USD');
    setInvoiceExchangeRate(settings.exchangeRate || 15000);
    setItems([]);
    setDiscount(0);
    setPaidUSD(0);
    setPaidSYP(0);
    setNotes('');
    setSelectedProductId('');
    setItemCartons(1);
    setItemPieces(0);
    setItemCostPerCarton(0);
    setItemCurrency('USD');
    setIsCreateModalOpen(true);
  };

  const handleOpenEdit = (inv: PurchaseInvoice) => {
    // Safety check: ensure purchase items have not already been consumed/sold via FIFO
    const safety = LocalDatabase.canUpdatePurchaseInvoice(inv);
    if (!safety.safe) {
      setBlockedReason(safety.reason || 'لا يمكن تعديل هذه الفاتورة نظراً لاستهلاك جزء من بضاعتها في مبيعات سابقة.');
      return;
    }

    setEditingInvoice(inv);
    setFormError(null);
    setSelectedSupplierId(inv.supplierId);
    setInvoiceCurrency(inv.currency);
    setInvoiceExchangeRate(inv.invoiceExchangeRate || settings.exchangeRate || 15000);
    setItems([...inv.items]);
    setDiscount(inv.discount || 0);
    setPaidUSD(inv.paidUSD || 0);
    setPaidSYP(inv.paidSYP || 0);
    setNotes(inv.notes || '');
    setIsCreateModalOpen(true);
  };

  // Product selection changed
  const handleProductSelectChange = (prodId: string) => {
    setSelectedProductId(prodId);
    const prod = products.find((p) => p.id === prodId);
    if (prod) {
      setItemCurrency(prod.costCurrency || 'USD');
      setItemCostPerCarton(prod.purchaseCost || 0);
    }
  };

  // Add Item to purchase invoice
  const handleAddItem = () => {
    const prod = products.find((p) => p.id === selectedProductId);
    if (!prod) return;

    const ppc = prod.piecesPerCarton || 1;
    const totalPieces = itemCartons * ppc + itemPieces;
    if (totalPieces <= 0) return;

    // Line total in item's original currency:
    const cartonCost = itemCartons * itemCostPerCarton;
    const pieceCost = (itemPieces * itemCostPerCarton) / ppc;
    const lineTotal =
      itemCurrency === 'USD'
        ? Number((cartonCost + pieceCost).toFixed(2))
        : Math.round(cartonCost + pieceCost);

    const newItem: PurchaseInvoiceItem = {
      productId: prod.id,
      productName: prod.name,
      unit: prod.unit || 'كرتونة',
      piecesPerCarton: ppc,
      cartons: itemCartons,
      pieces: itemPieces,
      totalPieces,
      costPerCarton: itemCostPerCarton,
      currency: itemCurrency,
      itemTotal: lineTotal,
      exchangeRate: invoiceExchangeRate,
      supplierId: selectedSupplierId,
      date: new Date().toISOString(),
    };

    const newItems = [newItem, ...items];
    setItems(newItems);

    // Reset picker
    setSelectedProductId('');
    setItemCartons(1);
    setItemPieces(0);
    setItemCostPerCarton(0);
  };

  const handleRemoveItem = (index: number) => {
    const newItems = items.filter((_, i) => i !== index);
    setItems(newItems);
  };

  // Multi-currency Totals
  const totalUSD = useMemo(() => {
    const sum = items
      .filter((it) => it.currency === 'USD')
      .reduce((acc, curr) => acc + curr.itemTotal, 0);
    return Number(sum.toFixed(2));
  }, [items]);

  const totalSYP = useMemo(() => {
    const sum = items
      .filter((it) => it.currency === 'SYP')
      .reduce((acc, curr) => acc + curr.itemTotal, 0);
    return Math.round(sum);
  }, [items]);

  const effectiveRate = invoiceExchangeRate > 0 ? invoiceExchangeRate : rate;

  const totalEquivalentUSD = useMemo(() => {
    const sypInUSD = effectiveRate > 0 ? totalSYP / effectiveRate : 0;
    const total = Math.max(0, totalUSD + sypInUSD - discount);
    return Number(total.toFixed(2));
  }, [totalUSD, totalSYP, effectiveRate, discount]);

  const determinedCurrency: Currency | 'MIXED' = useMemo(() => {
    if (totalUSD > 0 && totalSYP > 0) return 'MIXED';
    if (totalSYP > 0) return 'SYP';
    return 'USD';
  }, [totalUSD, totalSYP]);

  // Payment section calculations (Requirement 5)
  const paidSYPConvertedToUSD = useMemo(() => {
    return effectiveRate > 0 ? Number((paidSYP / effectiveRate).toFixed(2)) : 0;
  }, [paidSYP, effectiveRate]);

  const totalPaidEquivalentUSD = useMemo(() => {
    return Number((paidUSD + paidSYPConvertedToUSD).toFixed(2));
  }, [paidUSD, paidSYPConvertedToUSD]);

  const sypPortionCovered = useMemo(() => Math.min(paidSYP, totalSYP), [paidSYP, totalSYP]);
  const sypRemainingUnpaid = useMemo(() => Math.max(0, totalSYP - paidSYP), [paidSYP, totalSYP]);
  const sypExcessPaid = useMemo(() => Math.max(0, paidSYP - totalSYP), [paidSYP, totalSYP]);
  const sypExcessInUSD = useMemo(() => {
    return effectiveRate > 0 ? Number((sypExcessPaid / effectiveRate).toFixed(2)) : 0;
  }, [sypExcessPaid, effectiveRate]);

  // Overpayment / Supplier credit vs Remaining debt (Requirement 6)
  const { remainingDebtUSD, supplierCreditUSD } = useMemo(() => {
    const diff = Number((totalPaidEquivalentUSD - totalEquivalentUSD).toFixed(2));
    if (diff >= 0) {
      return { remainingDebtUSD: 0, supplierCreditUSD: diff };
    } else {
      return { remainingDebtUSD: Math.abs(diff), supplierCreditUSD: 0 };
    }
  }, [totalPaidEquivalentUSD, totalEquivalentUSD]);

  const subtotal = totalEquivalentUSD;
  const finalTotal = totalEquivalentUSD;
  const remainingDebt = remainingDebtUSD;

  // Selected supplier details
  const currentSupplier = useMemo(() => {
    return suppliers.find((s) => s.id === selectedSupplierId);
  }, [suppliers, selectedSupplierId]);

  // Selected supplier dual balance and current USD valuation (Requirements 1 & 2)
  const currentSupplierDualBalance = useMemo(() => {
    return selectedSupplierId ? LocalDatabase.getSupplierDualBalance(selectedSupplierId) : { syp: 0, usd: 0 };
  }, [selectedSupplierId, purchaseInvoices]);

  const currentSupplierUSDValuation = useMemo(() => {
    return selectedSupplierId ? LocalDatabase.getSupplierUSDValuation(selectedSupplierId, effectiveRate) : 0;
  }, [selectedSupplierId, effectiveRate, purchaseInvoices]);

  const formatSupplierValuationBadge = (valUSD: number) => {
    const absStr = Math.abs(valUSD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (valUSD > 0.009) {
      return `مطلوب له: ${absStr} $`;
    } else if (valUSD < -0.009) {
      return `رصيد دائن لنا: ${absStr} $`;
    }
    return `الحساب مسدد: 0.00 $`;
  };

  // Save Purchase Invoice
  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (items.length === 0) {
      setFormError('يرجى إضافة صنف واحد على الأقل إلى فاتورة المشتريات');
      return;
    }

    const supplier = suppliers.find((s) => s.id === selectedSupplierId);
    if (!supplier) {
      setFormError('يرجى اختيار المورد');
      return;
    }
    setFormError(null);
    setIsSubmitting(true);

    const invoicePayload = {
      invoiceNumber: editingInvoice ? editingInvoice.invoiceNumber : LocalDatabase.getNextPurchaseInvoiceNumber(),
      supplierId: supplier.id,
      supplierName: supplier.name,
      supplierCompany: supplier.company,
      date: editingInvoice ? editingInvoice.date : new Date().toISOString(),
      currency: determinedCurrency,
      invoiceExchangeRate: effectiveRate,
      items,
      subtotal: totalEquivalentUSD,
      discount,
      finalTotal: totalEquivalentUSD,
      totalUSD,
      totalSYP,
      totalEquivalentUSD,
      paidAmount: totalPaidEquivalentUSD,
      paidUSD,
      paidSYP,
      paidSYPConvertedToUSD,
      totalPaidEquivalentUSD,
      remainingDebtUSD,
      supplierCreditUSD,
      remainingDebt: remainingDebtUSD,
      notes: notes.trim(),
    };

    try {
      if (editingInvoice) {
        const updated: PurchaseInvoice = {
          ...editingInvoice,
          ...invoicePayload,
          updatedAt: new Date().toISOString(),
        };
        await onUpdatePurchaseInvoice(updated);
        setIsCreateModalOpen(false);
        setViewingInvoice(updated);
      } else {
        const created = await onCreatePurchaseInvoice(invoicePayload);
        setIsCreateModalOpen(false);
        setViewingInvoice(created);
      }

      if (onCloseInitialModal) onCloseInitialModal();
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ أثناء حفظ الفاتورة');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filter purchase invoices
  const filteredInvoices = useMemo(() => {
    if (!searchQuery.trim()) return purchaseInvoices;
    const clean = searchQuery.trim().toLowerCase();
    return purchaseInvoices.filter(
      (inv) =>
        inv.invoiceNumber.toLowerCase().includes(clean) ||
        inv.supplierName.toLowerCase().includes(clean) ||
        (inv.supplierCompany && inv.supplierCompany.toLowerCase().includes(clean)) ||
        inv.items.some((it) => it.productName.toLowerCase().includes(clean))
    );
  }, [purchaseInvoices, searchQuery]);

  // Totals overview
  const totalsOverview = useMemo(() => {
    let totalPurchasesUSD = 0;
    let totalPurchasesSYP = 0;
    let totalPaidUSD = 0;
    let totalPaidSYP = 0;
    let totalDebtUSD = 0;
    let totalDebtSYP = 0;

    for (const inv of purchaseInvoices) {
      if (inv.currency === 'USD') {
        totalPurchasesUSD += (inv.totalUSD ?? inv.finalTotal);
        totalPaidUSD += (inv.paidUSD ?? inv.paidAmount);
        totalDebtUSD += (inv.remainingDebtUSD ?? inv.remainingDebt ?? 0);
      } else if (inv.currency === 'SYP') {
        totalPurchasesSYP += (inv.totalSYP ?? inv.finalTotal);
        totalPaidSYP += (inv.paidSYP ?? inv.paidAmount);
        totalDebtSYP += (inv.remainingDebt ?? 0);
      } else {
        totalPurchasesUSD += (inv.totalUSD || 0);
        totalPurchasesSYP += (inv.totalSYP || 0);
        totalPaidUSD += (inv.paidUSD || 0);
        totalPaidSYP += (inv.paidSYP || 0);
        totalDebtUSD += (inv.remainingDebtUSD ?? inv.remainingDebt ?? 0);
      }
    }

    return {
      totalPurchasesUSD,
      totalPurchasesSYP,
      totalPaidUSD,
      totalPaidSYP,
      totalDebtUSD,
      totalDebtSYP,
    };
  }, [purchaseInvoices]);

  const selectedProduct = useMemo(() => {
    return products.find((p) => p.id === selectedProductId);
  }, [products, selectedProductId]);

  return (
    <div className="space-y-4 pb-20 font-display">
      {/* Top Header Card */}
      <ViewHeader
        title="فواتير المشتريات وتوريد البضاعة"
        subtitle="إدخال بضائع من الموردين، زيادة المخزون تلقائياً، وتحديث تكاليف الشراء بالدولار والليرة."
        icon={ShoppingBag}
        actionButton={{
          label: 'إنشاء فاتورة مشتريات',
          icon: Plus,
          onClick: handleOpenCreate,
        }}
      />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 bg-white dark:bg-[#153243]/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block">
            إجمالي المشتريات الواردة
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-lg font-black text-slate-900 dark:text-slate-100 font-mono">
              ${totalsOverview.totalPurchasesUSD.toLocaleString('en-US')}
            </span>
            {totalsOverview.totalPurchasesSYP > 0 && (
              <span className="text-xs font-bold text-slate-500 font-mono">
                + {totalsOverview.totalPurchasesSYP.toLocaleString('en-US')} ل.س
              </span>
            )}
          </div>
          <span className="text-[10px] text-[#FFAA47] font-medium block mt-0.5">
            {purchaseInvoices.length} فواتير توريد مسجلة
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-[#153243]/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 block">
            المسدد نقداً للموردين
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-lg font-black text-emerald-700 dark:text-emerald-300 font-mono">
              ${totalsOverview.totalPaidUSD.toLocaleString('en-US')}
            </span>
            {totalsOverview.totalPaidSYP > 0 && (
              <span className="text-xs font-bold text-emerald-600 font-mono">
                + {totalsOverview.totalPaidSYP.toLocaleString('en-US')} ل.س
              </span>
            )}
          </div>
          <span className="text-[10px] text-slate-400 block mt-0.5">مدفوعات كاش مثبتة</span>
        </div>

        <div className="p-4 bg-white dark:bg-[#153243]/60 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <span className="text-xs font-bold text-amber-600 dark:text-amber-400 block">
            المتبقي ديون فواتير للموردين
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-lg font-black text-amber-700 dark:text-amber-300 font-mono">
              ${totalsOverview.totalDebtUSD.toLocaleString('en-US')}
            </span>
            {totalsOverview.totalDebtSYP > 0 && (
              <span className="text-xs font-bold text-amber-600 font-mono">
                + {totalsOverview.totalDebtSYP.toLocaleString('en-US')} ل.س
              </span>
            )}
          </div>
          <span className="text-[10px] text-amber-600 dark:text-amber-400 font-medium block mt-0.5">
            تضاف تلقائياً لحساب المورد
          </span>
        </div>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
          <Search className="w-5 h-5 stroke-[2.2]" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="البحث برقم فاتورة الشراء أو اسم المورد أو صنف البضاعة..."
          className="w-full h-12 pr-11 pl-4 rounded-2xl bg-white dark:bg-[#153243]/50 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 text-sm focus:outline-none focus:ring-2 focus:ring-[#FFAA47] focus:border-[#FFAA47] shadow-xs font-display transition"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute inset-y-0 left-0 pl-3 flex items-center text-xs font-bold text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer font-display"
          >
            مسح
          </button>
        )}
      </div>

      {/* Purchase Invoices List */}
      {filteredInvoices.length === 0 ? (
        <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm text-slate-500">
          <ShoppingBag className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
          <p className="font-bold text-sm text-slate-700 dark:text-slate-300">
            لا توجد فواتير مشتريات مطابقة
          </p>
          <p className="text-xs text-slate-400 mt-1">
            اضغط على "إنشاء فاتورة مشتريات" لإدخال شحنة بضاعة وتحديث المخزون
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredInvoices.map((inv) => (
            <div
              key={inv.id}
              className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm p-4 hover:shadow-md transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              {/* Invoice Main Info */}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-sm font-black px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 rounded">
                    {inv.invoiceNumber}
                  </span>
                  <h3 className="font-black text-base text-slate-900 dark:text-slate-100 truncate">
                    {inv.supplierName}
                  </h3>
                  {inv.supplierCompany && (
                    <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                      ({inv.supplierCompany})
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{new Date(inv.date).toLocaleDateString('ar-SY')}</span>
                  </span>
                  <span>•</span>
                  <span>{inv.items.length} أصناف بضاعة</span>
                  {inv.notes && (
                    <>
                      <span>•</span>
                      <span className="text-slate-400 truncate max-w-[200px]">
                        ملاحظة: {inv.notes}
                      </span>
                    </>
                  )}
                </div>

                {/* Items summary */}
                <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1 pt-1 font-sans">
                  {inv.items
                    .map(
                      (it) =>
                        `${it.productName} (${it.cartons} ك ${it.pieces > 0 ? `و ${it.pieces} ق` : ''})`
                    )
                    .join(' ، ')}
                </div>
              </div>

              {/* Financials & Actions */}
              <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 dark:border-slate-800">
                <div className="text-left font-mono">
                  <div className="flex items-baseline gap-1 justify-end">
                    <span className="text-xs text-slate-400">الإجمالي:</span>
                    <span className="text-base font-black text-slate-900 dark:text-slate-100">
                      {inv.finalTotal.toLocaleString('en-US')}
                    </span>
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-400">
                      {inv.currency}
                    </span>
                  </div>

                  {(inv.supplierCreditUSD ?? 0) > 0 ? (
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 block">
                      رصيد دائن لصالحنا: {inv.supplierCreditUSD} $
                    </span>
                  ) : ((inv.remainingDebtUSD !== undefined ? inv.remainingDebtUSD : (inv.remainingDebt ?? 0)) > 0) ? (
                    <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 block">
                      باقي دين: {(inv.remainingDebtUSD !== undefined ? inv.remainingDebtUSD : (inv.remainingDebt ?? 0)).toLocaleString('en-US')}{' '}
                      {inv.currency === 'MIXED' ? '$' : inv.currency}
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 justify-end">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>مسددة بالكامل</span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setViewingInvoice(inv)}
                    className="p-2 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition"
                    title="عرض وتفاصيل الفاتورة"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(inv)}
                    className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-lg transition"
                    title="تعديل الفاتورة وتصحيح المخزون"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const safety = LocalDatabase.canDeletePurchaseInvoice(inv.id);
                      if (!safety.safe) {
                        setBlockedReason(safety.reason || 'لا يمكن حذف هذه الفاتورة نظراً لاستهلاك جزء من بضاعتها في مبيعات سابقة.');
                        return;
                      }
                      setDeletePurchaseTarget(inv);
                    }}
                    className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition"
                    title="حذف الفاتورة"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Purchase Invoice Modal */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title={editingInvoice ? `تعديل فاتورة مشتريات: ${editingInvoice.invoiceNumber}` : 'فاتورة مشتريات وتوريد جديدة'}
        subtitle="اختيار المورد وإدخال كميات البضاعة وتكلفة الشراء لتحديث المخزون تلقائياً"
        maxWidth="2xl"
      >
        <form onSubmit={handleSaveInvoice} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <span>⚠️</span>
              <span>{formError}</span>
            </div>
          )}
          {/* Supplier & Currency Header */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <SmartPickerTrigger
                label="المورد (المعمل أو الشركة)"
                required
                placeholder="🔍 اضغط للبحث الفوري واختيار المورد..."
                selectedTitle={suppliers.find((s) => s.id === selectedSupplierId)?.name}
                selectedSubtitle={
                  suppliers.find((s) => s.id === selectedSupplierId)?.company ||
                  suppliers.find((s) => s.id === selectedSupplierId)?.phone ||
                  undefined
                }
                selectedBadge={
                  currentSupplier
                    ? formatSupplierValuationBadge(currentSupplierUSDValuation)
                    : undefined
                }
                onClick={() => setIsSupplierPickerOpen(true)}
              />

              {currentSupplier && (
                <div className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 px-1 bg-slate-50 dark:bg-slate-800/50 p-2 rounded-xl border border-slate-200/60 dark:border-slate-800">
                  <div className="flex items-center justify-between">
                    <span>الرصيد السابق للمورد (معادل بالدولار):</span>
                    <span className={`font-bold font-mono ${
                      currentSupplierUSDValuation > 0.009
                        ? 'text-amber-600 dark:text-amber-400'
                        : currentSupplierUSDValuation < -0.009
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}>
                      {currentSupplierUSDValuation > 0.009 ? 'مطلوب له: ' : currentSupplierUSDValuation < -0.009 ? 'رصيد دائن لنا: ' : ''}
                      {Math.abs(currentSupplierUSDValuation).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $
                    </span>
                  </div>
                  {(currentSupplierDualBalance.syp !== 0 || currentSupplierDualBalance.usd !== 0) && (
                    <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 pt-1 border-t border-slate-200/50 dark:border-slate-700/50 font-mono">
                      <span>الرصيد بالعملات الأصلية:</span>
                      <span>
                        {currentSupplierDualBalance.usd !== 0 ? `${currentSupplierDualBalance.usd.toLocaleString('en-US')} $` : ''}
                        {currentSupplierDualBalance.usd !== 0 && currentSupplierDualBalance.syp !== 0 ? ' + ' : ''}
                        {currentSupplierDualBalance.syp !== 0 ? `${currentSupplierDualBalance.syp.toLocaleString('en-US')} ل.س` : ''}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                سعر صرف هذه الفاتورة (SYP/USD) *
              </label>
              <NumberInput
                value={invoiceExchangeRate}
                onChange={(v) => setInvoiceExchangeRate(Math.max(1, Math.round(v)))}
                min={1}
                step={100}
              />
              <span className="text-[10px] text-slate-400 block mt-1 px-1">
                سعر صرف معتمد لهذه الفاتورة حصراً ويثبت عليها تاريخياً
              </span>
            </div>
          </div>

          {/* Add Item Section */}
          <div className="p-3.5 bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900 rounded-xl space-y-3">
            <h4 className="text-xs font-black text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>إضافة منتج إلى فاتورة الشراء</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Product selector */}
              <div className="sm:col-span-2">
                <SmartPickerTrigger
                  label="اختر الصنف الغذائي"
                  placeholder="🔍 اضغط للبحث الفوري واختيار الصنف..."
                  selectedTitle={products.find((p) => p.id === selectedProductId)?.name}
                  selectedSubtitle={
                    selectedProductId && (() => {
                      const p = products.find((x) => x.id === selectedProductId);
                      if (!p) return undefined;
                      const ppc = p.piecesPerCarton || 1;
                      const cInStock = Math.floor(p.totalPiecesInStock / ppc);
                      const pInStock = p.totalPiecesInStock % ppc;
                      return `المتوفر حالياً: ${cInStock} ${p.unit || 'كرتونة'} ${pInStock > 0 ? `و ${pInStock} ق` : ''} • التكلفة المسجلة: ${p.purchaseCost} ${p.costCurrency}`;
                    })()
                  }
                  onClick={() => setIsProductPickerOpen(true)}
                  onClear={selectedProductId ? () => setSelectedProductId('') : undefined}
                />
              </div>

              {/* Cartons */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  عدد الكراتين / الطرود
                </label>
                <NumberInput
                  value={itemCartons}
                  onChange={(v) => setItemCartons(Math.max(0, Math.round(v)))}
                  min={0}
                  showStepper
                />
              </div>

              {/* Loose Pieces */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  قطع فردية إضافية
                </label>
                <NumberInput
                  value={itemPieces}
                  onChange={(v) => setItemPieces(Math.max(0, Math.round(v)))}
                  min={0}
                  showStepper
                />
              </div>

              {/* Item Currency Picker */}
              <div>
                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  عملة تسعير هذا الصنف *
                </label>
                <div className="flex h-10 bg-white dark:bg-slate-900 p-1 rounded-lg border border-slate-300 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setItemCurrency('USD')}
                    className={`flex-1 rounded-md text-xs font-bold transition ${
                      itemCurrency === 'USD'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    $ دولار (USD)
                  </button>
                  <button
                    type="button"
                    onClick={() => setItemCurrency('SYP')}
                    className={`flex-1 rounded-md text-xs font-bold transition ${
                      itemCurrency === 'SYP'
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ليرة سورية (SYP)
                  </button>
                </div>
              </div>

              {/* Purchase Cost Per Carton */}
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    تكلفة شراء الكرتونة ({itemCurrency === 'USD' ? '$ دولار' : 'ل.س'}) *
                  </label>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold">
                    بالعملة الأصلية
                  </span>
                </div>
                <NumberInput
                  value={itemCostPerCarton}
                  onChange={(v) => setItemCostPerCarton(Math.max(0, v))}
                  min={0}
                  step={itemCurrency === 'USD' ? 0.5 : 500}
                />
              </div>
            </div>

            {/* Selected product live stats preview */}
            {selectedProduct && itemCostPerCarton > 0 && (
              <div className="p-2.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-lg text-xs grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div>
                  <span className="text-slate-400 block text-[10px]">إجمالي الكمية المشتراة:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                    {itemCartons * (selectedProduct.piecesPerCarton || 1) + itemPieces} قطعة
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px]">تكلفة القطعة الواحدة:</span>
                  <span className="font-bold text-indigo-700 dark:text-indigo-400 font-mono">
                    {itemCurrency === 'USD'
                      ? `$${(itemCostPerCarton / Math.max(1, selectedProduct.piecesPerCarton)).toFixed(2)}`
                      : `${Math.round(itemCostPerCarton / Math.max(1, selectedProduct.piecesPerCarton)).toLocaleString('en-US')} ل.س`}
                  </span>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <span className="text-slate-400 block text-[10px]">إجمالي قيمة البند:</span>
                  <span className="font-black text-slate-900 dark:text-slate-100 font-mono">
                    {(
                      itemCartons * itemCostPerCarton +
                      (itemPieces * itemCostPerCarton) / (selectedProduct.piecesPerCarton || 1)
                    ).toLocaleString('en-US')}{' '}
                    {itemCurrency}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleAddItem}
              disabled={!selectedProductId || (itemCartons === 0 && itemPieces === 0) || itemCostPerCarton <= 0}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed text-xs flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إدراج الصنف في فاتورة المشتريات</span>
            </button>
          </div>

          {/* Items Table */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
              <span>أصناف الفاتورة ({items.length})</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">الأحدث يظهر في الأعلى</span>
            </div>

            {items.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500">
                لم يتم إضافة أصناف بعد
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto">
                {items.map((it, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 flex items-center justify-between text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {it.productName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {it.cartons > 0 && `${it.cartons} ${it.unit}`}
                        {it.cartons > 0 && it.pieces > 0 && ' و '}
                        {it.pieces > 0 && `${it.pieces} قطع`}
                        {' × '}
                        {it.costPerCarton.toLocaleString('en-US')} {it.currency}
                        <span className="text-slate-400 mr-2">
                          (الإجمالي: {it.totalPieces} قطعة)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        {it.itemTotal.toLocaleString('en-US')} {it.currency}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="text-slate-400 hover:text-red-600 transition p-1"
                        title="حذف البند"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Multi-Currency Financial Totals & Payment Section (Requirements 3, 4, 5, 6) */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl space-y-3.5">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
              <span className="text-xs font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                <span>💳</span>
                <span>تفاصيل المبالغ والمدفوعات بالعملتين (USD & SYP)</span>
              </span>
              <span className="text-[11px] font-mono text-indigo-600 dark:text-indigo-400 font-bold">
                سعر صرف الفاتورة: 1$ = {effectiveRate.toLocaleString('en-US')} ل.س
              </span>
            </div>

            {/* Original invoice totals preserved separately */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">
                  إجمالي أصناف الدولار (USD):
                </span>
                <span className="font-mono text-base font-black text-emerald-700 dark:text-emerald-400">
                  ${totalUSD.toLocaleString('en-US')}
                </span>
              </div>

              <div className="p-2.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">
                  إجمالي أصناف الليرة (SYP):
                </span>
                <span className="font-mono text-base font-black text-indigo-700 dark:text-indigo-400">
                  {totalSYP.toLocaleString('en-US')} <span className="text-[10px]">ل.س</span>
                </span>
              </div>

              <div className="col-span-2 sm:col-span-1 p-2.5 bg-indigo-50/70 dark:bg-indigo-950/40 rounded-xl border border-indigo-200 dark:border-indigo-900/50">
                <span className="text-[10px] text-indigo-900 dark:text-indigo-300 block mb-0.5 font-bold">
                  إجمالي الفاتورة المعادل ($):
                </span>
                <span className="font-mono text-base font-black text-indigo-900 dark:text-indigo-200">
                  ${totalEquivalentUSD.toLocaleString('en-US')}
                </span>
              </div>
            </div>

            {/* Discount */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
              <div>
                <label className="text-slate-600 dark:text-slate-400 block mb-1 font-bold">
                  الخصم / الحسم الممنوح (معادل بالدولار):
                </label>
                <NumberInput
                  value={discount}
                  onChange={(v) => setDiscount(Math.max(0, v))}
                  min={0}
                  step={1}
                />
              </div>
            </div>

            {/* Cash Payments Input: SYP Paid & USD Paid */}
            <div className="p-3 bg-white dark:bg-slate-900/90 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2.5">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-300 block">
                تسجيل المدفوع نقداً للمورد (كاش):
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    المدفوع بالليرة السورية (SYP Paid)
                  </label>
                  <NumberInput
                    value={paidSYP}
                    onChange={(v) => setPaidSYP(Math.max(0, Math.round(v)))}
                    min={0}
                    step={10000}
                  />
                  {paidSYP > 0 && (
                    <span className="text-[10px] text-slate-500 font-mono block mt-1">
                      معادل: ~ ${paidSYPConvertedToUSD.toLocaleString('en-US')} دولار
                    </span>
                  )}
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    المدفوع بالدولار الأمريكي (USD Paid)
                  </label>
                  <NumberInput
                    value={paidUSD}
                    onChange={(v) => setPaidUSD(Math.max(0, v))}
                    min={0}
                    step={5}
                  />
                </div>
              </div>
            </div>

            {/* Live Payment Breakdown & Overpayment/Debt Analysis */}
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                <span>إجمالي المدفوع المعادل بالدولار:</span>
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  ${totalPaidEquivalentUSD.toLocaleString('en-US')}
                </span>
              </div>

              {/* Coverage breakdown */}
              {totalSYP > 0 && paidSYP > 0 && (
                <div className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800 pt-1.5 space-y-1 font-mono">
                  <div className="flex justify-between">
                    <span>تغطية أصناف الليرة السورية:</span>
                    <span>{sypPortionCovered.toLocaleString('en-US')} من {totalSYP.toLocaleString('en-US')} ل.س</span>
                  </div>
                  {sypRemainingUnpaid > 0 && (
                    <div className="flex justify-between text-amber-600 dark:text-amber-400">
                      <span>متبقي من أصناف الليرة:</span>
                      <span>{sypRemainingUnpaid.toLocaleString('en-US')} ل.س</span>
                    </div>
                  )}
                  {sypExcessPaid > 0 && (
                    <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                      <span>فائض مدفوعات الليرة المحول لتغطية الدولار:</span>
                      <span>+{sypExcessPaid.toLocaleString('en-US')} ل.س (~ ${sypExcessInUSD})</span>
                    </div>
                  )}
                </div>
              )}

              {/* Debt or Overpayment / Supplier Credit Banner */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
                {supplierCreditUSD > 0 ? (
                  <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-lg flex items-center justify-between">
                    <div>
                      <span className="font-black text-emerald-900 dark:text-emerald-200 block text-xs">
                        رصيد دائن للمورد / دفعة مقدمة (Supplier Credit) ✓
                      </span>
                      <span className="text-[10px] text-emerald-700 dark:text-emerald-400">
                        يُسجل كرصيد لصالحنا ويُحسم تلقائياً من الفواتير القادمة
                      </span>
                    </div>
                    <span className="font-mono text-base font-black text-emerald-700 dark:text-emerald-300">
                      +${supplierCreditUSD.toLocaleString('en-US')}
                    </span>
                  </div>
                ) : remainingDebtUSD > 0 ? (
                  <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 rounded-lg flex items-center justify-between">
                    <div>
                      <span className="font-black text-amber-900 dark:text-amber-200 block text-xs">
                        المتبقي ديناً في ذمتنا للمورد (Amount Owed)
                      </span>
                      <span className="text-[10px] text-amber-700 dark:text-amber-400">
                        يُسجل في حساب المورد بالدولار
                      </span>
                    </div>
                    <span className="font-mono text-base font-black text-amber-700 dark:text-amber-300">
                      ${remainingDebtUSD.toLocaleString('en-US')}
                    </span>
                  </div>
                ) : (
                  <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-lg flex items-center justify-between text-emerald-800 dark:text-emerald-300 font-bold">
                    <span>فاتورة مسددة بالكامل وخالصة ✓</span>
                    <span className="font-mono font-black">$0.00</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات أو رقم سند الشحن
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: واصلة مع سائق التوزيع، مستودع الفيحاء..."
              className="w-full h-10 px-3 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          {/* Automatic Inventory Notice */}
          <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
            <span>
              <strong>تحديث تلقائي:</strong> عند الضغط على حفظ، ستُضاف كميات الأصناف المشتراة فوراً إلى رصيد المخزون، وسيتم تحديث تكلفة الشراء للأصناف حسب هذه الفاتورة.
            </span>
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={items.length === 0 || isSubmitting}
              className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-md transition active:scale-95 text-base disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting
                ? 'جاري الحفظ والتوثيق...'
                : editingInvoice
                ? 'حفظ تعديلات فاتورة المشتريات وتصحيح المخزون'
                : 'تثبيت فاتورة المشتريات وإضافة البضاعة للمخزون'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View Purchase Invoice Details Modal */}
      {viewingInvoice && (
        <Modal
          isOpen={!!viewingInvoice}
          onClose={() => setViewingInvoice(null)}
          title={`تفاصيل فاتورة مشتريات: ${viewingInvoice.invoiceNumber}`}
          subtitle={`المورد: ${viewingInvoice.supplierName} • التاريخ: ${new Date(viewingInvoice.date).toLocaleDateString('ar-SY')}`}
          maxWidth="xl"
        >
          <div className="space-y-4">
            {/* Header info card */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">اسم المورد:</span>
                <span className="font-bold text-slate-900 dark:text-slate-100">
                  {viewingInvoice.supplierName} {viewingInvoice.supplierCompany ? `(${viewingInvoice.supplierCompany})` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">تاريخ الفاتورة:</span>
                <span className="font-mono text-slate-700 dark:text-slate-300">
                  {new Date(viewingInvoice.date).toLocaleString('ar-SY')}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">عملة الشراء وسعر الصرف:</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                  {viewingInvoice.currency === 'MIXED' ? 'مشتركة (دولار وليرة)' : viewingInvoice.currency === 'USD' ? 'دولار ($)' : 'ليرة سورية (SYP)'} • الصرف: 1$ = {(viewingInvoice.invoiceExchangeRate || rate).toLocaleString('en-US')} ل.س
                </span>
              </div>
              {viewingInvoice.notes && (
                <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-700">
                  <span className="text-slate-500 dark:text-slate-400">ملاحظات:</span>
                  <span className="text-slate-700 dark:text-slate-300">{viewingInvoice.notes}</span>
                </div>
              )}
            </div>

            {/* Items table */}
            <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
              <div className="bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
                <span>الصنف والكمية</span>
                <span>تكلفة الشراء والإجمالي</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {viewingInvoice.items.map((it, idx) => (
                  <div
                    key={idx}
                    className="p-3 flex items-center justify-between text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-slate-100">{it.productName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {it.cartons > 0 && `${it.cartons} ${it.unit}`}
                        {it.cartons > 0 && it.pieces > 0 && ' و '}
                        {it.pieces > 0 && `${it.pieces} قطع`}
                        <span className="mr-2 text-slate-400">
                          (إجمالي {it.totalPieces} قطعة)
                        </span>
                      </div>
                    </div>
                    <div className="text-left font-mono">
                      <span className="text-slate-900 dark:text-slate-100 font-bold block">
                        {it.itemTotal.toLocaleString('en-US')} {it.currency}
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {it.costPerCarton.toLocaleString('en-US')} {it.currency} / {it.unit}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Comprehensive Multi-Currency Breakdown (Requirement 5) */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>إجمالي أصناف الدولار (USD Total):</span>
                <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  ${(viewingInvoice.totalUSD ?? (viewingInvoice.currency === 'USD' ? viewingInvoice.subtotal : 0)).toLocaleString('en-US')}
                </span>
              </div>
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>إجمالي أصناف الليرة (SYP Total):</span>
                <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                  {(viewingInvoice.totalSYP ?? (viewingInvoice.currency === 'SYP' ? viewingInvoice.subtotal : 0)).toLocaleString('en-US')} ل.س
                </span>
              </div>
              <div className="flex justify-between text-slate-900 dark:text-slate-100 font-bold pt-1 border-t border-slate-200 dark:border-slate-700 text-sm">
                <span>إجمالي الفاتورة المعادل بالدولار:</span>
                <span className="font-mono font-black text-indigo-600 dark:text-indigo-400">
                  ${(viewingInvoice.totalEquivalentUSD ?? viewingInvoice.finalTotal).toLocaleString('en-US')}
                </span>
              </div>

              {/* Payments breakdown */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1.5">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>المدفوع نقداً بالليرة (SYP Paid):</span>
                  <span className="font-mono font-bold">
                    {(viewingInvoice.paidSYP || 0).toLocaleString('en-US')} ل.س
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>المدفوع نقداً بالدولار (USD Paid):</span>
                  <span className="font-mono font-bold">
                    ${(viewingInvoice.paidUSD || 0).toLocaleString('en-US')}
                  </span>
                </div>
                {(viewingInvoice.paidSYPConvertedToUSD || 0) > 0 && (
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>تحويل مدفوع الليرة إلى دولار:</span>
                    <span className="font-mono">
                      ~ ${viewingInvoice.paidSYPConvertedToUSD?.toLocaleString('en-US')}
                    </span>
                  </div>
                )}
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-bold pt-1 border-t border-slate-200 dark:border-slate-700">
                  <span>إجمالي المدفوع المعادل بالدولار:</span>
                  <span className="font-mono font-black">
                    ${(viewingInvoice.totalPaidEquivalentUSD ?? viewingInvoice.paidAmount).toLocaleString('en-US')}
                  </span>
                </div>
              </div>

              {/* Outstanding or Credit */}
              {(viewingInvoice.supplierCreditUSD ?? 0) > 0 ? (
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-bold pt-1.5 border-t border-slate-200 dark:border-slate-700">
                  <span>رصيد دائن للمورد / دفعة مقدمة لصالحنا:</span>
                  <span className="font-mono font-black text-sm">
                    +${viewingInvoice.supplierCreditUSD?.toLocaleString('en-US')}
                  </span>
                </div>
              ) : (
                <div className="flex justify-between text-amber-600 dark:text-amber-400 font-bold pt-1.5 border-t border-slate-200 dark:border-slate-700">
                  <span>المتبقي ديناً للمورد بالدولار:</span>
                  <span className="font-mono font-black text-sm">
                    ${(viewingInvoice.remainingDebtUSD !== undefined ? viewingInvoice.remainingDebtUSD : (viewingInvoice.remainingDebt ?? 0)).toLocaleString('en-US')}
                  </span>
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  window.print();
                }}
                className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition text-xs flex items-center justify-center gap-1.5 shadow-sm"
              >
                <Printer className="w-4 h-4" />
                <span>طباعة سند الشراء</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const inv = viewingInvoice;
                  setViewingInvoice(null);
                  handleOpenEdit(inv);
                }}
                className="px-4 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition text-xs flex items-center gap-1"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>تعديل</span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Supplier Smart Picker Modal */}
      <SmartPickerModal<Supplier>
        isOpen={isSupplierPickerOpen}
        onClose={() => setIsSupplierPickerOpen(false)}
        title="اختر المورد أو المعمل الغذائي"
        placeholder="🔍 اكتب اسم المورد، الشركة، الهاتف، أو المدينة..."
        items={suppliers}
        selectedId={selectedSupplierId}
        getItemId={(s) => s.id}
        getItemTitle={(s) => s.name}
        getItemSubtitle={(s) => {
          const parts = [];
          if (s.company) parts.push(`الشركة: ${s.company}`);
          if (s.phone) parts.push(`هاتف: ${s.phone}`);
          if (s.notes) parts.push(s.notes);
          return parts.join(' • ');
        }}
        getItemBadge={(s) => {
          const valUSD = LocalDatabase.getSupplierUSDValuation(s.id, effectiveRate);
          const absStr = Math.abs(valUSD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          if (valUSD > 0.009) {
            return {
              text: `مطلوب له: ${absStr} $`,
              color: 'amber',
            };
          } else if (valUSD < -0.009) {
            return {
              text: `دائن لنا: ${absStr} $`,
              color: 'emerald',
            };
          }
          return { text: 'خالص: 0.00 $', color: 'emerald' };
        }}
        getSearchTerms={(s) => [s.name, s.company || '', s.phone || '', s.notes || '']}
        onSelect={(s) => {
          setSelectedSupplierId(s.id);
          setIsSupplierPickerOpen(false);
        }}
      />

      {/* Product Smart Picker Modal */}
      <SmartPickerModal<Product>
        isOpen={isProductPickerOpen}
        onClose={() => setIsProductPickerOpen(false)}
        title="اختر الصنف الغذائي للتوريد والشراء"
        placeholder="🔍 اكتب اسم الصنف أو الوحدة للبحث الفوري..."
        items={products.filter((p) => !p.isArchived)}
        selectedId={selectedProductId}
        getItemId={(p) => p.id}
        getItemTitle={(p) => p.name}
        getItemSubtitle={(p) => {
          const ppc = p.piecesPerCarton || 1;
          const cInStock = Math.floor(p.totalPiecesInStock / ppc);
          const pInStock = p.totalPiecesInStock % ppc;
          return `المتوفر حالياً: ${cInStock} ${p.unit || 'كرتونة'} ${pInStock > 0 ? `و ${pInStock} ق` : ''} • التكلفة: ${p.purchaseCost} ${p.costCurrency}`;
        }}
        getItemBadge={(p) => {
          const ppc = p.piecesPerCarton || 1;
          const cInStock = Math.floor(p.totalPiecesInStock / ppc);
          return { text: `${cInStock} ${p.unit || 'كرتونة'}`, color: 'blue' };
        }}
        getSearchTerms={(p) => [p.name, p.unit || '', p.barcode || '']}
        onSelect={(p) => {
          handleProductSelectChange(p.id);
          setIsProductPickerOpen(false);
        }}
      />

      {/* Blocked Edit/Delete Reason Modal */}
      <Modal
        isOpen={!!blockedReason}
        onClose={() => setBlockedReason(null)}
        title="تعذّر تعديل أو حذف فاتورة المشتريات"
        subtitle="حماية سلامة تسعير FIFO والأرباح التاريخية"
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

      {/* Confirm Delete Purchase Invoice Modal */}
      <ConfirmDeleteModal
        isOpen={!!deletePurchaseTarget}
        onClose={() => setDeletePurchaseTarget(null)}
        onConfirm={async () => {
          if (deletePurchaseTarget && !isSubmitting) {
            const target = deletePurchaseTarget;
            setIsSubmitting(true);
            try {
              await onDeletePurchaseInvoice(target.id);
              setDeletePurchaseTarget(null);
            } catch (err: any) {
              setDeletePurchaseTarget(null);
              setBlockedReason(err?.message || 'تعذر حذف فاتورة المشتريات.');
            } finally {
              setIsSubmitting(false);
            }
          }
        }}
        title="حذف فاتورة المشتريات"
        description={`هل أنت متأكد من حذف فاتورة المشتريات رقم (${deletePurchaseTarget?.invoiceNumber}) من المورد (${deletePurchaseTarget?.supplierName})؟ سيتم تلقائياً عكس الكميات من المخزون وتصحيح حساب المورد والصندوق.`}
        confirmText={isSubmitting ? 'جاري الحذف...' : 'نعم، احذف الفاتورة وعكس المخزون'}
      />
    </div>
  );
};
