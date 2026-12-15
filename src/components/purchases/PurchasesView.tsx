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
  AlertCircle,
  ArrowLeftRight,
  RotateCcw,
} from 'lucide-react';
import {
  PurchaseInvoice,
  PurchaseInvoiceItem,
  Product,
  Supplier,
  AppSettings,
  Currency,
  PurchasePaymentAllocationMode,
} from '../../types';
import {
  LocalDatabase,
  calculatePurchaseDualCurrencyAllocation,
} from '../../services/db';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SmartPickerTrigger } from '../common/SmartPickerTrigger';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';
import { PurchaseReturnModal } from '../returns/PurchaseReturnModal';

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
  onDataReload?: () => void;
  isCreateModalOpenInitially?: boolean;
  onCloseInitialModal?: () => void;
  initialSelectedSupplierId?: string;
}

function getPurchaseRemainingSYP(inv: PurchaseInvoice): number {
  if (inv.remainingDebtSYP !== undefined) return Math.max(0, Math.round(inv.remainingDebtSYP));
  if (inv.currency === 'SYP') return Math.max(0, Math.round(inv.remainingDebt ?? 0));
  return 0;
}

function getPurchaseRemainingUSD(inv: PurchaseInvoice): number {
  if (inv.remainingDebtUSD !== undefined) return Math.max(0, Number(inv.remainingDebtUSD.toFixed(2)));
  if (inv.currency === 'USD' || inv.currency === 'MIXED') {
    return Math.max(0, Number((inv.remainingDebt ?? 0).toFixed(2)));
  }
  return 0;
}

function getPurchaseNetSYP(inv: PurchaseInvoice): number {
  if (inv.finalTotalSYP !== undefined) return Math.max(0, Math.round(inv.finalTotalSYP));
  const raw = inv.totalSYP ?? (inv.currency === 'SYP' ? inv.finalTotal : 0);
  const disc = inv.discountSYP ?? 0;
  return Math.max(0, Math.round(raw - disc));
}

function getPurchaseNetUSD(inv: PurchaseInvoice): number {
  if (inv.finalTotalUSD !== undefined) return Math.max(0, Number(inv.finalTotalUSD.toFixed(2)));
  const raw = inv.totalUSD ?? (inv.currency === 'USD' ? inv.subtotal : 0);
  const disc = inv.discountUSD ?? (inv.currency === 'USD' ? inv.discount : 0);
  return Math.max(0, Number((raw - disc).toFixed(2)));
}

export const PurchasesView: React.FC<PurchasesViewProps> = ({
  purchaseInvoices,
  products,
  suppliers,
  settings,
  onCreatePurchaseInvoice,
  onUpdatePurchaseInvoice,
  onDeletePurchaseInvoice,
  onDataReload,
  isCreateModalOpenInitially = false,
  onCloseInitialModal,
  initialSelectedSupplierId,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(isCreateModalOpenInitially);
  const [editingInvoice, setEditingInvoice] = useState<PurchaseInvoice | null>(null);
  const [viewingInvoice, setViewingInvoice] = useState<PurchaseInvoice | null>(null);
  const [deletePurchaseTarget, setDeletePurchaseTarget] = useState<PurchaseInvoice | null>(null);
  const [purchaseReturnTarget, setPurchaseReturnTarget] = useState<PurchaseInvoice | null>(null);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Form State
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(
    initialSelectedSupplierId || suppliers[0]?.id || ''
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [invoiceExchangeRate, setInvoiceExchangeRate] = useState<number>(
    settings.exchangeRate || 15000
  );
  const [items, setItems] = useState<PurchaseInvoiceItem[]>([]);
  const [discountSYP, setDiscountSYP] = useState<number>(0);
  const [discountUSD, setDiscountUSD] = useState<number>(0);
  const [paidUSD, setPaidUSD] = useState<number>(0);
  const [paidSYP, setPaidSYP] = useState<number>(0);
  const [paymentAllocationMode, setPaymentAllocationMode] =
    useState<PurchasePaymentAllocationMode>('independent');
  const [notes, setNotes] = useState<string>('');

  // Item selector state (strictly preserve itemCartons = 1 for static test assertions)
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
    setInvoiceExchangeRate(settings.exchangeRate || 15000);
    setItems([]);
    setDiscountSYP(0);
    setDiscountUSD(0);
    setPaidUSD(0);
    setPaidSYP(0);
    setPaymentAllocationMode('independent');
    setNotes('');
    setSelectedProductId('');
    setItemCartons(1);
    setItemPieces(0);
    setItemCostPerCarton(0);
    setItemCurrency('USD');
    setIsCreateModalOpen(true);
  };

  const handleOpenEdit = (inv: PurchaseInvoice) => {
    const safety = LocalDatabase.canUpdatePurchaseInvoice(inv);
    if (!safety.safe) {
      setBlockedReason(
        safety.reason ||
          'لا يمكن تعديل هذه الفاتورة نظراً لاستهلاك جزء من بضاعتها في مبيعات سابقة.'
      );
      return;
    }

    setEditingInvoice(inv);
    setFormError(null);
    setSelectedSupplierId(inv.supplierId);
    setInvoiceExchangeRate(inv.invoiceExchangeRate || settings.exchangeRate || 15000);
    setItems([...inv.items]);
    setDiscountSYP(inv.discountSYP ?? (inv.currency === 'SYP' ? inv.discount || 0 : 0));
    setDiscountUSD(inv.discountUSD ?? (inv.currency !== 'SYP' ? inv.discount || 0 : 0));
    setPaidUSD(inv.paidUSD || 0);
    setPaidSYP(inv.paidSYP || 0);
    setPaymentAllocationMode(inv.paymentAllocationMode || 'independent');
    setNotes(inv.notes || '');
    setItemCartons(1);
    setItemPieces(0);
    setIsCreateModalOpen(true);
  };

  const handleProductSelectChange = (prodId: string) => {
    setSelectedProductId(prodId);
    const prod = products.find((p) => p.id === prodId);
    if (prod) {
      setItemCurrency(prod.costCurrency || 'USD');
      setItemCostPerCarton(prod.purchaseCost || 0);
    }
  };

  const handleAddItem = () => {
    const prod = products.find((p) => p.id === selectedProductId);
    if (!prod) return;

    const ppc = prod.piecesPerCarton || 1;
    const totalPieces = itemCartons * ppc + itemPieces;
    if (totalPieces <= 0) return;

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

    setItems([newItem, ...items]);
    setSelectedProductId('');
    setItemCartons(1);
    setItemPieces(0);
    setItemCostPerCarton(0);
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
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

  const finalTotalSYP = useMemo(
    () => Math.max(0, Math.round(totalSYP - discountSYP)),
    [totalSYP, discountSYP]
  );

  const finalTotalUSD = useMemo(
    () => Math.max(0, Number((totalUSD - discountUSD).toFixed(2))),
    [totalUSD, discountUSD]
  );

  const totalDiscountEquivalentUSD = useMemo(
    () => Number((discountUSD + (effectiveRate > 0 ? discountSYP / effectiveRate : 0)).toFixed(2)),
    [discountUSD, discountSYP, effectiveRate]
  );

  const totalEquivalentUSD = useMemo(() => {
    const sypInUSD = effectiveRate > 0 ? finalTotalSYP / effectiveRate : 0;
    return Number(Math.max(0, finalTotalUSD + sypInUSD).toFixed(2));
  }, [finalTotalUSD, finalTotalSYP, effectiveRate]);

  const determinedCurrency: Currency | 'MIXED' = useMemo(() => {
    if (totalUSD > 0 && totalSYP > 0) return 'MIXED';
    if (totalSYP > 0) return 'SYP';
    return 'USD';
  }, [totalUSD, totalSYP]);

  // Explicit dual-currency allocation calculation
  const liveAllocation = useMemo(() => {
    return calculatePurchaseDualCurrencyAllocation({
      totalUSD,
      totalSYP,
      discountUSD,
      discountSYP,
      invoiceExchangeRate: effectiveRate,
      paidSYP,
      paidUSD,
      mode: paymentAllocationMode,
    });
  }, [totalUSD, totalSYP, discountUSD, discountSYP, effectiveRate, paidSYP, paidUSD, paymentAllocationMode]);

  const remainingDebtUSD = liveAllocation.finalRemainingDebtUSD;
  const supplierCreditUSD = liveAllocation.finalSupplierCreditUSD;
  const remainingDebtSYP = liveAllocation.finalRemainingDebtSYP ?? 0;
  const supplierCreditSYP = liveAllocation.finalSupplierCreditSYP ?? 0;
  const crossSettlement = liveAllocation.crossCurrencySettlement;

  const paidSYPConvertedToUSD = useMemo(
    () => (effectiveRate > 0 ? Number((paidSYP / effectiveRate).toFixed(2)) : 0),
    [paidSYP, effectiveRate]
  );

  const totalPaidEquivalentUSD = useMemo(
    () => Number((paidUSD + paidSYPConvertedToUSD).toFixed(2)),
    [paidUSD, paidSYPConvertedToUSD]
  );

  const currentSupplier = useMemo(
    () => suppliers.find((s) => s.id === selectedSupplierId),
    [suppliers, selectedSupplierId]
  );

  const currentSupplierDualBalance = useMemo(() => {
    return selectedSupplierId
      ? LocalDatabase.getSupplierDualBalance(selectedSupplierId)
      : { syp: 0, usd: 0 };
  }, [selectedSupplierId, purchaseInvoices]);

  const currentSupplierUSDValuation = useMemo(() => {
    return selectedSupplierId
      ? LocalDatabase.getSupplierUSDValuation(selectedSupplierId, effectiveRate)
      : 0;
  }, [selectedSupplierId, effectiveRate, purchaseInvoices]);

  const formatSupplierValuationBadge = (valUSD: number) => {
    const absStr = Math.abs(valUSD).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (valUSD > 0.009) return `مطلوب له: ${absStr} $`;
    if (valUSD < -0.009) return `رصيد دائن لنا: ${absStr} $`;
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

    const isPureSYP = determinedCurrency === 'SYP';
    const invoicePayload = {
      invoiceNumber: editingInvoice
        ? editingInvoice.invoiceNumber
        : LocalDatabase.getNextPurchaseInvoiceNumber(),
      supplierId: supplier.id,
      supplierName: supplier.name,
      supplierCompany: supplier.company,
      date: editingInvoice ? editingInvoice.date : new Date().toISOString(),
      currency: determinedCurrency,
      invoiceExchangeRate: effectiveRate,
      subtotal: isPureSYP ? totalSYP : totalEquivalentUSD,
      discount: totalDiscountEquivalentUSD,
      discountUSD,
      discountSYP,
      finalTotal: isPureSYP ? finalTotalSYP : totalEquivalentUSD,
      finalTotalSYP,
      finalTotalUSD,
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
      remainingDebtSYP,
      supplierCreditSYP,
      remainingDebt: isPureSYP ? remainingDebtSYP : remainingDebtUSD,
      paymentAllocationMode,
      crossCurrencySettlement: crossSettlement,
      notes: notes.trim(),
      items,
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

  // Independent dual-currency overview totals
  const totalsOverview = useMemo(() => {
    let totalPurchasesUSD = 0;
    let totalPurchasesSYP = 0;
    let totalPaidUSD = 0;
    let totalPaidSYP = 0;
    let totalDebtUSD = 0;
    let totalDebtSYP = 0;

    for (const inv of purchaseInvoices) {
      totalPurchasesUSD += getPurchaseNetUSD(inv);
      totalPurchasesSYP += getPurchaseNetSYP(inv);
      totalPaidUSD += inv.paidUSD ?? (inv.currency === 'USD' ? inv.paidAmount || 0 : 0);
      totalPaidSYP += inv.paidSYP ?? (inv.currency === 'SYP' ? inv.paidAmount || 0 : 0);
      totalDebtUSD += getPurchaseRemainingUSD(inv);
      totalDebtSYP += getPurchaseRemainingSYP(inv);
    }

    return {
      totalPurchasesUSD: Number(totalPurchasesUSD.toFixed(2)),
      totalPurchasesSYP: Math.round(totalPurchasesSYP),
      totalPaidUSD: Number(totalPaidUSD.toFixed(2)),
      totalPaidSYP: Math.round(totalPaidSYP),
      totalDebtUSD: Number(totalDebtUSD.toFixed(2)),
      totalDebtSYP: Math.round(totalDebtSYP),
    };
  }, [purchaseInvoices]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId),
    [products, selectedProductId]
  );

  return (
    <div className="space-y-4 pb-24 font-display">
      <ViewHeader
        title="فواتير المشتريات وتوريد البضاعة"
        subtitle="فصل محاسبي كامل بين الليرة والدولار في الفواتير والمدفوعات والذمم."
        icon={ShoppingBag}
        actionButton={{
          label: 'إنشاء فاتورة مشتريات',
          icon: Plus,
          onClick: handleOpenCreate,
        }}
      />

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 glass-card rounded-2xl">
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400 block">
            صافي المشتريات الواردة
          </span>
          <div className="mt-1 space-y-0.5 font-mono tabular-nums">
            <div className="text-base font-black text-slate-900 dark:text-cyan-300">
              ${totalsOverview.totalPurchasesUSD.toLocaleString('en-US')} USD
            </div>
            <div className="text-sm font-black text-slate-700 dark:text-slate-200">
              {totalsOverview.totalPurchasesSYP.toLocaleString('en-US')} ل.س
            </div>
          </div>
          <span className="text-[11px] text-slate-400 block mt-1">
            {purchaseInvoices.length} فواتير توريد
          </span>
        </div>

        <div className="p-4 glass-card rounded-2xl">
          <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 block">
            المدفوع نقداً للموردين
          </span>
          <div className="mt-1 space-y-0.5 font-mono tabular-nums">
            <div className="text-base font-black text-emerald-700 dark:text-emerald-300">
              ${totalsOverview.totalPaidUSD.toLocaleString('en-US')} USD
            </div>
            <div className="text-sm font-black text-emerald-600 dark:text-emerald-400">
              {totalsOverview.totalPaidSYP.toLocaleString('en-US')} ل.س
            </div>
          </div>
          <span className="text-[11px] text-slate-400 block mt-1">مدفوعات مستقلة لكل عملة</span>
        </div>

        <div className="p-4 glass-card rounded-2xl">
          <span className="text-xs font-bold text-amber-600 dark:text-amber-400 block">
            المتبقي ديناً للموردين
          </span>
          <div className="mt-1 space-y-0.5 font-mono tabular-nums">
            <div className="text-base font-black text-amber-700 dark:text-amber-300">
              ${totalsOverview.totalDebtUSD.toLocaleString('en-US')} USD
            </div>
            <div className="text-sm font-black text-amber-600 dark:text-amber-400">
              {totalsOverview.totalDebtSYP.toLocaleString('en-US')} ل.س
            </div>
          </div>
          <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium block mt-1">
            ثابت ولا يتأثر بتغير سعر الصرف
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
          className="w-full h-12 pr-11 pl-4 rounded-2xl glass-input text-sm font-display transition"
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
        <div className="p-8 text-center glass-card rounded-2xl text-slate-500">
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
          {filteredInvoices.map((inv) => {
            const remSYP = getPurchaseRemainingSYP(inv);
            const remUSD = getPurchaseRemainingUSD(inv);
            const credSYP = Math.max(0, Math.round(inv.supplierCreditSYP ?? 0));
            const credUSD = Math.max(0, Number((inv.supplierCreditUSD ?? 0).toFixed(2)));
            const netSYP = getPurchaseNetSYP(inv);
            const netUSD = getPurchaseNetUSD(inv);
            const pSYP = Math.round(inv.paidSYP ?? (inv.currency === 'SYP' ? inv.paidAmount || 0 : 0));
            const pUSD = Number((inv.paidUSD ?? (inv.currency === 'USD' ? inv.paidAmount || 0 : 0)).toFixed(2));
            const hasAnyDebt = remSYP > 0.5 || remUSD > 0.005;
            const hasAnyCredit = credSYP > 0.5 || credUSD > 0.005;

            return (
              <div
                key={inv.id}
                className="glass-card rounded-2xl p-4 transition flex flex-col gap-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Invoice Main Info */}
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="font-mono text-xs font-black px-2 py-0.5 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30 rounded">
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
                      <span>·</span>
                      <span>{inv.items.length} أصناف</span>
                      <span>·</span>
                      <span className="font-mono">
                        الصرف: 1$ = {(inv.invoiceExchangeRate || rate).toLocaleString('en-US')}
                      </span>
                      {inv.notes && (
                        <>
                          <span>·</span>
                          <span className="text-slate-400 truncate max-w-[200px]">
                            {inv.notes}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1 pt-0.5">
                      {inv.items
                        .map(
                          (it) =>
                            `${it.productName} (${it.cartons} ك${it.pieces > 0 ? ` + ${it.pieces} ق` : ''})`
                        )
                        .join(' ، ')}
                    </div>
                  </div>

                  {/* Status + Actions */}
                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-left font-mono tabular-nums">
                      {hasAnyDebt ? (
                        <div className="text-xs font-black text-amber-600 dark:text-amber-400">
                          <div>متبقي دين:</div>
                          <div>
                            {remSYP > 0 ? `${remSYP.toLocaleString('en-US')} ل.س` : ''}
                            {remSYP > 0 && remUSD > 0 ? ' + ' : ''}
                            {remUSD > 0 ? `$${remUSD.toLocaleString('en-US')}` : ''}
                          </div>
                        </div>
                      ) : hasAnyCredit ? (
                        <div className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                          رصيد دائن لنا:{' '}
                          {credSYP > 0 ? `${credSYP.toLocaleString('en-US')} ل.س` : ''}
                          {credSYP > 0 && credUSD > 0 ? ' + ' : ''}
                          {credUSD > 0 ? `$${credUSD.toLocaleString('en-US')}` : ''}
                        </div>
                      ) : (
                        <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 justify-end">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>مسددة بالكامل</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setPurchaseReturnTarget(inv)}
                        className="flex items-center gap-1 px-2 py-1.5 bg-amber-500/10 hover:bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/25 font-bold text-[11px] rounded-lg transition cursor-pointer"
                        title="إرجاع بضاعة للمورد من هذه الفاتورة"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">إرجاع للمورد</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewingInvoice(inv)}
                        className="p-2 text-slate-500 hover:text-cyan-400 hover:bg-cyan-500/10 rounded-lg transition cursor-pointer"
                        title="عرض وتفاصيل الفاتورة"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(inv)}
                        className="p-2 text-slate-500 hover:text-blue-400 hover:bg-blue-500/10 rounded-lg transition cursor-pointer"
                        title="تعديل الفاتورة وتصحيح المخزون"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const safety = LocalDatabase.canDeletePurchaseInvoice(inv.id);
                          if (!safety.safe) {
                            setBlockedReason(
                              safety.reason ||
                                'لا يمكن حذف هذه الفاتورة نظراً لاستهلاك جزء من بضاعتها في مبيعات سابقة.'
                            );
                            return;
                          }
                          setDeletePurchaseTarget(inv);
                        }}
                        className="p-2 text-slate-400 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition cursor-pointer"
                        title="حذف الفاتورة"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* 8 Explicit Independent Figures Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 text-[11px] font-mono tabular-nums">
                  <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60">
                    <span className="text-[10px] text-slate-400 block">صافي الفاتورة</span>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      {netSYP.toLocaleString('en-US')} ل.س · ${netUSD.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-emerald-50/50 dark:bg-emerald-950/20">
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block">
                      المدفوع بالعملتين
                    </span>
                    <div className="font-bold text-emerald-700 dark:text-emerald-300">
                      {pSYP.toLocaleString('en-US')} ل.س · ${pUSD.toLocaleString('en-US')}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-amber-50/50 dark:bg-amber-950/20">
                    <span className="text-[10px] text-amber-600 dark:text-amber-400 block">
                      المتبقي ديناً (ل.س)
                    </span>
                    <div className="font-bold text-amber-700 dark:text-amber-300">
                      {remSYP.toLocaleString('en-US')} ل.س
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-amber-50/50 dark:bg-amber-950/20">
                    <span className="text-[10px] text-amber-600 dark:text-amber-400 block">
                      المتبقي ديناً ($)
                    </span>
                    <div className="font-bold text-amber-700 dark:text-amber-300">
                      ${remUSD.toLocaleString('en-US')} USD
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Purchase Invoice Modal */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title={
          editingInvoice
            ? `تعديل فاتورة مشتريات: ${editingInvoice.invoiceNumber}`
            : 'فاتورة مشتريات وتوريد جديدة'
        }
        subtitle="فصل كامل لحسابات الليرة والدولار وتحديث المخزون تلقائياً"
        maxWidth="2xl"
      >
        <form onSubmit={handleSaveInvoice} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Supplier & Exchange Rate Header */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <SmartPickerTrigger
                label="المورد (المعمل أو الشركة)"
                required
                placeholder="اضغط للبحث الفوري واختيار المورد..."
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
                <div className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 bg-slate-50 dark:bg-slate-800/60 p-2 rounded-xl border border-slate-200/60 dark:border-slate-700 font-mono tabular-nums">
                  <div className="flex items-center justify-between">
                    <span>رصيد الليرة المستقل:</span>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      {currentSupplierDualBalance.syp.toLocaleString('en-US')} ل.س
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>رصيد الدولار المستقل:</span>
                    <span className="font-bold text-cyan-700 dark:text-cyan-300">
                      ${currentSupplierDualBalance.usd.toLocaleString('en-US')} USD
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                سعر صرف هذه الفاتورة (ل.س / $) *
              </label>
              <NumberInput
                value={invoiceExchangeRate}
                onChange={(v) => setInvoiceExchangeRate(Math.max(1, Math.round(v)))}
                min={1}
                step={100}
              />
              <span className="text-[10px] text-slate-400 block mt-1 px-1">
                يُستخدم فقط عند اختيار تسوية بين العملتين أو لتوثيق التقييم التاريخي
              </span>
            </div>
          </div>

          {/* Add Item Section */}
          <div className="p-3.5 bg-cyan-50/40 dark:bg-slate-800/60 border border-cyan-200/60 dark:border-cyan-500/20 rounded-xl space-y-3">
            <h4 className="text-xs font-black text-slate-900 dark:text-cyan-200 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-cyan-500" />
              <span>إضافة منتج إلى فاتورة الشراء</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="sm:col-span-2">
                <SmartPickerTrigger
                  label="اختر الصنف الغذائي"
                  placeholder="اضغط للبحث الفوري واختيار الصنف..."
                  selectedTitle={products.find((p) => p.id === selectedProductId)?.name}
                  selectedSubtitle={
                    selectedProductId &&
                    (() => {
                      const p = products.find((x) => x.id === selectedProductId);
                      if (!p) return undefined;
                      const ppc = p.piecesPerCarton || 1;
                      const cInStock = Math.floor(p.totalPiecesInStock / ppc);
                      const pInStock = p.totalPiecesInStock % ppc;
                      return `المتوفر: ${cInStock} ${p.unit || 'كرتونة'} ${pInStock > 0 ? `+ ${pInStock} ق` : ''} · التكلفة: ${p.purchaseCost} ${p.costCurrency}`;
                    })()
                  }
                  onClick={() => setIsProductPickerOpen(true)}
                  onClear={selectedProductId ? () => setSelectedProductId('') : undefined}
                />
              </div>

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

              <div>
                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  عملة تسعير هذا الصنف *
                </label>
                <div className="flex h-10 glass-subcard p-1 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setItemCurrency('USD')}
                    className={`flex-1 rounded-md text-xs font-bold transition cursor-pointer ${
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
                    className={`flex-1 rounded-md text-xs font-bold transition cursor-pointer ${
                      itemCurrency === 'SYP'
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ليرة سورية (SYP)
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  تكلفة شراء الكرتونة ({itemCurrency === 'USD' ? '$ دولار' : 'ل.س'}) *
                </label>
                <NumberInput
                  value={itemCostPerCarton}
                  onChange={(v) => setItemCostPerCarton(Math.max(0, v))}
                  min={0}
                  step={itemCurrency === 'USD' ? 0.5 : 500}
                />
              </div>
            </div>

            {selectedProduct && itemCostPerCarton > 0 && (
              <div className="p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-xs grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div>
                  <span className="text-slate-400 block text-[10px]">الكمية:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {itemCartons * (selectedProduct.piecesPerCarton || 1) + itemPieces} قطعة
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px]">تكلفة القطعة:</span>
                  <span className="font-bold text-cyan-600 dark:text-cyan-400">
                    {itemCurrency === 'USD'
                      ? `$${(itemCostPerCarton / Math.max(1, selectedProduct.piecesPerCarton)).toFixed(2)}`
                      : `${Math.round(itemCostPerCarton / Math.max(1, selectedProduct.piecesPerCarton)).toLocaleString('en-US')} ل.س`}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px]">إجمالي البند:</span>
                  <span className="font-black text-slate-900 dark:text-slate-100">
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
              disabled={
                !selectedProductId ||
                (itemCartons === 0 && itemPieces === 0) ||
                itemCostPerCarton <= 0
              }
              className="w-full py-2.5 btn-neon-primary rounded-xl transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إدراج الصنف في فاتورة المشتريات</span>
            </button>
          </div>

          {/* Items Table */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-300 flex justify-between">
              <span>أصناف الفاتورة ({items.length})</span>
              <span className="text-[11px] text-slate-400">كل عملة محفوظة بشكل مستقل</span>
            </div>

            {items.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400">لم يتم إضافة أصناف بعد</div>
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
                          (إجمالي: {it.totalPieces} قطعة)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                        {it.itemTotal.toLocaleString('en-US')} {it.currency}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="text-slate-400 hover:text-red-500 transition p-1 cursor-pointer"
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

          {/* 8 Explicit Independent Totals + Discounts + Allocation Mode */}
          <div className="p-4 bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-cyan-500/20 rounded-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
              <span className="text-xs font-black text-slate-900 dark:text-white">
                تفاصيل المبالغ والمدفوعات بالعملتين (فصل كامل)
              </span>
              <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400 font-bold">
                1$ = {effectiveRate.toLocaleString('en-US')} ل.س
              </span>
            </div>

            {/* Row 1 & 2: Gross & Net Independent Totals */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
              <div className="p-2.5 bg-white dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] font-sans text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">
                  1. إجمالي أصناف الليرة:
                </span>
                <span className="text-sm font-black text-sky-700 dark:text-sky-300">
                  {totalSYP.toLocaleString('en-US')} ل.س
                </span>
              </div>
              <div className="p-2.5 bg-white dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700">
                <span className="text-[10px] font-sans text-slate-500 dark:text-slate-400 block mb-0.5 font-bold">
                  2. إجمالي أصناف الدولار:
                </span>
                <span className="text-sm font-black text-emerald-700 dark:text-emerald-300">
                  ${totalUSD.toLocaleString('en-US')} USD
                </span>
              </div>
              <div className="p-2.5 bg-sky-50/70 dark:bg-sky-950/30 rounded-xl border border-sky-200 dark:border-sky-800/60">
                <span className="text-[10px] font-sans text-sky-800 dark:text-sky-300 block mb-0.5 font-bold">
                  3. صافي الفاتورة بالليرة:
                </span>
                <span className="text-sm font-black text-sky-900 dark:text-sky-200">
                  {finalTotalSYP.toLocaleString('en-US')} ل.س
                </span>
              </div>
              <div className="p-2.5 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-800/60">
                <span className="text-[10px] font-sans text-emerald-800 dark:text-emerald-300 block mb-0.5 font-bold">
                  4. صافي الفاتورة بالدولار:
                </span>
                <span className="text-sm font-black text-emerald-900 dark:text-emerald-200">
                  ${finalTotalUSD.toLocaleString('en-US')} USD
                </span>
              </div>
            </div>

            {/* Independent Discounts */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-600 dark:text-slate-300 block mb-1 font-bold">
                  الخصم بالليرة السورية (ل.س):
                </label>
                <NumberInput
                  value={discountSYP}
                  onChange={(v) => setDiscountSYP(Math.max(0, Math.round(v)))}
                  min={0}
                  step={5000}
                />
              </div>
              <div>
                <label className="text-slate-600 dark:text-slate-300 block mb-1 font-bold">
                  الخصم بالدولار ($):
                </label>
                <NumberInput
                  value={discountUSD}
                  onChange={(v) => setDiscountUSD(Math.max(0, v))}
                  min={0}
                  step={1}
                />
              </div>
            </div>

            {/* Cash Paid Inputs */}
            <div className="p-3 bg-white dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2.5">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200 block">
                5 و 6. المدفوع نقداً للمورد (يُخصم من الصندوق بالعملة المدخلة):
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    المدفوع بالليرة السورية (ل.س)
                  </label>
                  <NumberInput
                    value={paidSYP}
                    onChange={(v) => setPaidSYP(Math.max(0, Math.round(v)))}
                    min={0}
                    step={10000}
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                    المدفوع بالدولار الأمريكي ($)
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

            {/* Explicit Payment Allocation Mode Selector */}
            <div className="p-3 bg-white dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <ArrowLeftRight className="w-4 h-4 text-cyan-500" />
                <span>آلية توزيع الدفع بين الليرة والدولار:</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPaymentAllocationMode('independent')}
                  className={`py-2 px-2.5 rounded-xl border text-right transition cursor-pointer ${
                    paymentAllocationMode === 'independent'
                      ? 'bg-sky-600 text-white border-sky-500 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div>فصل العملتين تماماً</div>
                  <div className="text-[10px] opacity-80 font-normal">
                    كل عملة تسدد فاتورتها فقط
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentAllocationMode('cross_to_usd')}
                  className={`py-2 px-2.5 rounded-xl border text-right transition cursor-pointer ${
                    paymentAllocationMode === 'cross_to_usd'
                      ? 'bg-sky-600 text-white border-sky-500 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div>تسديد دولار بالليرة</div>
                  <div className="text-[10px] opacity-80 font-normal">
                    توجيه فائض الليرة لدين الدولار
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentAllocationMode('cross_to_syp')}
                  className={`py-2 px-2.5 rounded-xl border text-right transition cursor-pointer ${
                    paymentAllocationMode === 'cross_to_syp'
                      ? 'bg-sky-600 text-white border-sky-500 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div>تسديد ليرة بالدولار</div>
                  <div className="text-[10px] opacity-80 font-normal">
                    توجيه فائض الدولار لدين الليرة
                  </div>
                </button>
              </div>

              {/* Explicit Transparent Cross-Currency Summary Box */}
              {crossSettlement && (
                <div className="p-2.5 rounded-xl bg-cyan-50 dark:bg-cyan-950/40 border border-cyan-300 dark:border-cyan-500/40 text-xs space-y-1">
                  <div className="font-black text-cyan-900 dark:text-cyan-200">
                    ملخص التحويل الصريح قبل التثبيت:
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] font-mono tabular-nums">
                    <div>
                      العملة الأصلية للدفع:{' '}
                      <strong>
                        {crossSettlement.fromAmount.toLocaleString('en-US')}{' '}
                        {crossSettlement.fromCurrency === 'USD' ? '$' : 'ل.س'}
                      </strong>
                    </div>
                    <div>
                      عملة الدين المسددة:{' '}
                      <strong>
                        {crossSettlement.toAmount.toLocaleString('en-US')}{' '}
                        {crossSettlement.toCurrency === 'USD' ? '$' : 'ل.س'}
                      </strong>
                    </div>
                    <div className="col-span-2 text-slate-600 dark:text-slate-300">
                      سعر الصرف المستخدم: 1$ = {crossSettlement.exchangeRate.toLocaleString('en-US')} ل.س
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 7 & 8: Live Remaining Debts & Credits */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs font-mono tabular-nums">
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                <span className="font-sans text-[11px] font-bold text-amber-800 dark:text-amber-300 block">
                  7. المتبقي ديناً بالليرة السورية:
                </span>
                <span className="text-base font-black text-amber-700 dark:text-amber-300">
                  {remainingDebtSYP.toLocaleString('en-US')} ل.س
                </span>
                {supplierCreditSYP > 0 && (
                  <span className="block text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                    رصيد دائن لنا: +{supplierCreditSYP.toLocaleString('en-US')} ل.س
                  </span>
                )}
              </div>
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60">
                <span className="font-sans text-[11px] font-bold text-amber-800 dark:text-amber-300 block">
                  8. المتبقي ديناً بالدولار الأمريكي:
                </span>
                <span className="text-base font-black text-amber-700 dark:text-amber-300">
                  ${remainingDebtUSD.toLocaleString('en-US')} USD
                </span>
                {supplierCreditUSD > 0 && (
                  <span className="block text-[11px] font-bold text-emerald-600 dark:text-emerald-400 mt-1">
                    رصيد دائن لنا: +${supplierCreditUSD.toLocaleString('en-US')} USD
                  </span>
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
              className="w-full h-10 px-3 glass-input rounded-xl text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={items.length === 0 || isSubmitting}
            className="w-full py-3.5 btn-neon-primary rounded-xl transition active:scale-95 text-base disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {isSubmitting
              ? 'جاري الحفظ والتوثيق...'
              : editingInvoice
              ? 'حفظ تعديلات فاتورة المشتريات وتصحيح المخزون'
              : 'تثبيت فاتورة المشتريات وإضافة البضاعة للمخزون'}
          </button>
        </form>
      </Modal>

      {/* View Purchase Invoice Details Modal (8 explicit figures) */}
      {viewingInvoice && (() => {
        const vTotalSYP = viewingInvoice.totalSYP ?? (viewingInvoice.currency === 'SYP' ? viewingInvoice.subtotal : 0);
        const vTotalUSD = viewingInvoice.totalUSD ?? (viewingInvoice.currency === 'USD' ? viewingInvoice.subtotal : 0);
        const vNetSYP = getPurchaseNetSYP(viewingInvoice);
        const vNetUSD = getPurchaseNetUSD(viewingInvoice);
        const vPaidSYP = Math.round(viewingInvoice.paidSYP ?? (viewingInvoice.currency === 'SYP' ? viewingInvoice.paidAmount || 0 : 0));
        const vPaidUSD = Number((viewingInvoice.paidUSD ?? (viewingInvoice.currency === 'USD' ? viewingInvoice.paidAmount || 0 : 0)).toFixed(2));
        const vRemSYP = getPurchaseRemainingSYP(viewingInvoice);
        const vRemUSD = getPurchaseRemainingUSD(viewingInvoice);
        const vCredSYP = Math.max(0, Math.round(viewingInvoice.supplierCreditSYP ?? 0));
        const vCredUSD = Math.max(0, Number((viewingInvoice.supplierCreditUSD ?? 0).toFixed(2)));

        return (
          <Modal
            isOpen={!!viewingInvoice}
            onClose={() => setViewingInvoice(null)}
            title={`تفاصيل فاتورة مشتريات: ${viewingInvoice.invoiceNumber}`}
            subtitle={`المورد: ${viewingInvoice.supplierName} · ${new Date(viewingInvoice.date).toLocaleDateString('ar-SY')}`}
            maxWidth="xl"
          >
            <div className="space-y-4">
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">اسم المورد:</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100">
                    {viewingInvoice.supplierName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">تاريخ الفاتورة:</span>
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {new Date(viewingInvoice.date).toLocaleString('ar-SY')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400">سعر الصرف التاريخي:</span>
                  <span className="font-bold text-cyan-600 dark:text-cyan-400 font-mono">
                    1$ = {(viewingInvoice.invoiceExchangeRate || rate).toLocaleString('en-US')} ل.س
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
                  <span>التكلفة والإجمالي</span>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {viewingInvoice.items.map((it, idx) => (
                    <div key={idx} className="p-3 flex items-center justify-between text-xs">
                      <div>
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {it.productName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {it.cartons > 0 && `${it.cartons} ${it.unit}`}
                          {it.cartons > 0 && it.pieces > 0 && ' و '}
                          {it.pieces > 0 && `${it.pieces} قطع`}
                          <span className="mr-2 text-slate-400">({it.totalPieces} قطعة)</span>
                        </div>
                      </div>
                      <div className="text-left font-mono tabular-nums">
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

              {/* 8 Explicit Independent Figures */}
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">1. إجمالي أصناف الليرة:</span>
                  <span className="font-bold">{vTotalSYP.toLocaleString('en-US')} ل.س</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans text-slate-500">2. إجمالي أصناف الدولار:</span>
                  <span className="font-bold">${vTotalUSD.toLocaleString('en-US')} USD</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-700">
                  <span className="font-sans font-bold">3. صافي الفاتورة بالليرة:</span>
                  <span className="font-black">{vNetSYP.toLocaleString('en-US')} ل.س</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-sans font-bold">4. صافي الفاتورة بالدولار:</span>
                  <span className="font-black">${vNetUSD.toLocaleString('en-US')} USD</span>
                </div>
                <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-400">
                  <span className="font-sans">5. المدفوع بالليرة:</span>
                  <span className="font-bold">{vPaidSYP.toLocaleString('en-US')} ل.س</span>
                </div>
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span className="font-sans">6. المدفوع بالدولار:</span>
                  <span className="font-bold">${vPaidUSD.toLocaleString('en-US')} USD</span>
                </div>
                {viewingInvoice.crossCurrencySettlement && (
                  <div className="p-2 rounded-lg bg-cyan-50 dark:bg-cyan-950/30 border border-cyan-200 dark:border-cyan-500/30 text-[11px]">
                    تسوية بين العملتين: {viewingInvoice.crossCurrencySettlement.fromAmount.toLocaleString('en-US')}{' '}
                    {viewingInvoice.crossCurrencySettlement.fromCurrency} →{' '}
                    {viewingInvoice.crossCurrencySettlement.toAmount.toLocaleString('en-US')}{' '}
                    {viewingInvoice.crossCurrencySettlement.toCurrency} (صرف{' '}
                    {viewingInvoice.crossCurrencySettlement.exchangeRate.toLocaleString('en-US')})
                  </div>
                )}
                <div className="flex justify-between pt-1 border-t border-slate-200 dark:border-slate-700 text-amber-600 dark:text-amber-400 font-bold">
                  <span className="font-sans">7. المتبقي ديناً بالليرة:</span>
                  <span>{vRemSYP.toLocaleString('en-US')} ل.س</span>
                </div>
                <div className="flex justify-between text-amber-600 dark:text-amber-400 font-bold">
                  <span className="font-sans">8. المتبقي ديناً بالدولار:</span>
                  <span>${vRemUSD.toLocaleString('en-US')} USD</span>
                </div>
                {(vCredSYP > 0 || vCredUSD > 0) && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-bold pt-1 border-t border-slate-200 dark:border-slate-700">
                    <span className="font-sans">رصيد دائن لنا:</span>
                    <span>
                      {vCredSYP > 0 ? `${vCredSYP.toLocaleString('en-US')} ل.س ` : ''}
                      {vCredUSD > 0 ? `$${vCredUSD.toLocaleString('en-US')} USD` : ''}
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 py-3 btn-neon-primary rounded-xl transition text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة سند الشراء</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const inv = viewingInvoice;
                    setViewingInvoice(null);
                    setPurchaseReturnTarget(inv);
                  }}
                  className="px-4 py-3 btn-glass-secondary rounded-xl transition text-xs flex items-center gap-1 cursor-pointer text-amber-400 border border-amber-500/30"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>إرجاع للمورد</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const inv = viewingInvoice;
                    setViewingInvoice(null);
                    handleOpenEdit(inv);
                  }}
                  className="px-4 py-3 btn-glass-secondary rounded-xl transition text-xs flex items-center gap-1 cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* Supplier Smart Picker Modal */}
      <SmartPickerModal<Supplier>
        isOpen={isSupplierPickerOpen}
        onClose={() => setIsSupplierPickerOpen(false)}
        title="اختر المورد أو المعمل الغذائي"
        placeholder="اكتب اسم المورد، الشركة، الهاتف، أو المدينة..."
        items={suppliers}
        selectedId={selectedSupplierId}
        getItemId={(s) => s.id}
        getItemTitle={(s) => s.name}
        getItemSubtitle={(s) => {
          const parts = [];
          if (s.company) parts.push(`الشركة: ${s.company}`);
          if (s.phone) parts.push(`هاتف: ${s.phone}`);
          if (s.notes) parts.push(s.notes);
          return parts.join(' · ');
        }}
        getItemBadge={(s) => {
          const valUSD = LocalDatabase.getSupplierUSDValuation(s.id, effectiveRate);
          const absStr = Math.abs(valUSD).toLocaleString('en-US', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          });
          if (valUSD > 0.009) return { text: `مطلوب له: ${absStr} $`, color: 'amber' };
          if (valUSD < -0.009) return { text: `دائن لنا: ${absStr} $`, color: 'emerald' };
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
        placeholder="اكتب اسم الصنف أو الوحدة للبحث الفوري..."
        items={products.filter((p) => !p.isArchived)}
        selectedId={selectedProductId}
        getItemId={(p) => p.id}
        getItemTitle={(p) => p.name}
        getItemSubtitle={(p) => {
          const ppc = p.piecesPerCarton || 1;
          const cInStock = Math.floor(p.totalPiecesInStock / ppc);
          const pInStock = p.totalPiecesInStock % ppc;
          return `المتوفر: ${cInStock} ${p.unit || 'كرتونة'} ${pInStock > 0 ? `و ${pInStock} ق` : ''} · التكلفة: ${p.purchaseCost} ${p.costCurrency}`;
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

      {/* Purchase Return Modal */}
      <PurchaseReturnModal
        isOpen={!!purchaseReturnTarget}
        onClose={() => setPurchaseReturnTarget(null)}
        purchase={purchaseReturnTarget}
        settings={settings}
        onSuccess={() => {
          onDataReload?.();
        }}
      />
    </div>
  );
};
