import React, { useState, useMemo } from 'react';
import {
  Receipt,
  Plus,
  Search,
  Printer,
  Edit2,
  Trash2,
  Share2,
  User,
  Calendar,
  AlertCircle,
  CheckCircle2,
  Coins,
  Package,
  X,
  Eye,
  Info,
  RotateCcw,
  ArrowLeftRight,
} from 'lucide-react';
import {
  Invoice,
  InvoiceItem,
  Product,
  Customer,
  AppSettings,
  Currency,
  SalesPaymentAllocationMode,
} from '../../types';
import { CurrencyBadge } from '../common/CurrencyBadge';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SmartPickerTrigger } from '../common/SmartPickerTrigger';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';
import { ThermalReceipt } from './ThermalReceipt';
import { formatInvoiceItemPrice } from '../../utils/pricing';
import { shareInvoicePdf } from '../../services/pdfExport';
import { LocalDatabase } from '../../services/db';
import { computeSalesInvoicePaymentSplit } from '../../services/salesPaymentHelpers';
import { SalesReturnModal } from '../returns/SalesReturnModal';
import { ItemExchangeModal } from '../returns/ItemExchangeModal';

interface SalesViewProps {
  invoices: Invoice[];
  products: Product[];
  customers: Customer[];
  settings: AppSettings;
  onCreateInvoice: (invoice: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>) => Promise<Invoice> | Invoice;
  onUpdateInvoice: (invoice: Invoice) => Promise<void> | void;
  onDeleteInvoice: (invoiceId: string) => Promise<void> | void;
  onDataReload?: () => void;
  isCreateModalOpenInitially?: boolean;
  onCloseInitialModal?: () => void;
  initialSelectedInvoice?: Invoice | null;
}

export const SalesView: React.FC<SalesViewProps> = ({
  invoices,
  products,
  customers,
  settings,
  onCreateInvoice,
  onUpdateInvoice,
  onDeleteInvoice,
  onDataReload,
  isCreateModalOpenInitially = false,
  onCloseInitialModal,
  initialSelectedInvoice = null,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(isCreateModalOpenInitially);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [viewingReceiptInvoice, setViewingReceiptInvoice] = useState<Invoice | null>(
    initialSelectedInvoice
  );
  const [receiptPostSaveMode, setReceiptPostSaveMode] = useState<'created' | 'updated' | null>(null);
  const [deleteInvoiceTarget, setDeleteInvoiceTarget] = useState<Invoice | null>(null);
  const [salesReturnTarget, setSalesReturnTarget] = useState<Invoice | null>(null);
  const [exchangeTarget, setExchangeTarget] = useState<Invoice | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  // Form State for creating/editing invoice
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    customers[0]?.id || ''
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [invoiceCurrency, setInvoiceCurrency] = useState<Currency>(settings.baseCurrency);
  const [isFixedUSD, setIsFixedUSD] = useState<boolean>(false);
  const [fixedExchangeRate, setFixedExchangeRate] = useState<number>(settings.exchangeRate || 15000);
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [discount, setDiscount] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [paymentCurrency, setPaymentCurrency] = useState<Currency>(settings.baseCurrency);
  const [paymentOriginalAmount, setPaymentOriginalAmount] = useState<number>(0);
  const [paymentExchangeRate, setPaymentExchangeRate] = useState<number>(settings.exchangeRate || 15000);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'transfer'>('cash');
  const [allocationMode, setAllocationMode] = useState<SalesPaymentAllocationMode>('current_invoice');
  const [customToOldUSD, setCustomToOldUSD] = useState<number>(0);
  const [customToOldSYP, setCustomToOldSYP] = useState<number>(0);
  const [customToCurrent, setCustomToCurrent] = useState<number>(0);
  const [notes, setNotes] = useState<string>('');

  // Item selector state
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [itemCartons, setItemCartons] = useState<number>(1);
  const [itemPieces, setItemPieces] = useState<number>(0);
  const [itemUnitPrice, setItemUnitPrice] = useState<number>(0);

  // Smart picker modals state
  const [isCustomerPickerOpen, setIsCustomerPickerOpen] = useState<boolean>(false);
  const [isProductPickerOpen, setIsProductPickerOpen] = useState<boolean>(false);
  const [showCostDetails, setShowCostDetails] = useState<boolean>(true);

  const rate = settings.exchangeRate || 15000;

  const formatMoney = (val: number, curr: Currency) => {
    if (curr === 'USD') {
      const rounded = Math.round(val * 100) / 100;
      return rounded === Math.round(rounded)
        ? rounded.toLocaleString('en-US')
        : rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return Math.round(val).toLocaleString('en-US');
  };

  const formatDualDebtSummary = (custId: string): string | undefined => {
    const dual = LocalDatabase.getCustomerDualBalance(custId);
    const parts: string[] = [];
    if (dual.syp > 0.5) parts.push(`${Math.round(dual.syp).toLocaleString('en-US')} ل.س`);
    if (dual.usd > 0.005) parts.push(`$${formatMoney(dual.usd, 'USD')}`);
    if (parts.length > 0) return `دين: ${parts.join(' • ')}`;
    const creditParts: string[] = [];
    if (dual.creditSYP > 0.5) creditParts.push(`${Math.round(dual.creditSYP).toLocaleString('en-US')} ل.س`);
    if (dual.creditUSD > 0.005) creditParts.push(`$${formatMoney(dual.creditUSD, 'USD')}`);
    if (creditParts.length > 0) return `رصيد دائن: ${creditParts.join(' • ')}`;
    return undefined;
  };

  const getCustomerPrevDualBalance = (custId: string) => {
    return LocalDatabase.getCustomerBalanceExcludingInvoice(
      custId,
      editingInvoice?.customerId === custId ? editingInvoice.id : undefined
    );
  };

  const handleOpenCreate = () => {
    setEditingInvoice(null);
    setFormError(null);
    setSelectedCustomerId(customers[0]?.id || '');
    setInvoiceCurrency(settings.baseCurrency);
    setIsFixedUSD(false);
    setFixedExchangeRate(settings.exchangeRate || 15000);
    setItems([]);
    setDiscount(0);
    setPaidAmount(0);
    setPaymentCurrency(settings.baseCurrency);
    setPaymentOriginalAmount(0);
    setPaymentExchangeRate(settings.exchangeRate || 15000);
    setPaymentMethod('cash');
    setAllocationMode('current_invoice');
    setCustomToOldUSD(0);
    setCustomToOldSYP(0);
    setCustomToCurrent(0);
    setNotes('');
    setSelectedProductId('');
    setItemCartons(1);
    setItemPieces(0);
    setItemUnitPrice(0);
    setIsCreateModalOpen(true);
  };

  const handleOpenEdit = (inv: Invoice) => {
    setEditingInvoice(inv);
    setFormError(null);
    setSelectedCustomerId(inv.customerId);
    setInvoiceCurrency(inv.currency);
    setIsFixedUSD(!!inv.isFixedUSD);
    setFixedExchangeRate(inv.fixedExchangeRate || settings.exchangeRate || 15000);
    setItems([...inv.items]);
    setDiscount(inv.discount);

    const dist = inv.paymentDistribution;
    if (dist) {
      setPaymentMethod(inv.paymentMethod || dist.paymentMethod || 'cash');
      setAllocationMode(dist.mode || 'current_invoice');
      setPaymentCurrency(dist.receivedCurrency || inv.paidOriginalCurrency || inv.currency);
      setPaymentOriginalAmount(dist.receivedAmount ?? inv.paidOriginalAmount ?? inv.paidAmount ?? 0);
      setPaymentExchangeRate(
        dist.paymentExchangeRate || inv.paymentExchangeRate || inv.exchangeRate || settings.exchangeRate || 15000
      );
      setPaidAmount(dist.allocatedToCurrentInvoiceInInvoiceCurrency || 0);
      setCustomToOldUSD(dist.allocatedToOldUSD || 0);
      setCustomToOldSYP(dist.allocatedToOldSYP || 0);
      const invFx = inv.fixedExchangeRate || inv.exchangeRate || settings.exchangeRate || 15000;
      const effCurrVal = inv.isFixedUSD
        ? Number(((dist.allocatedToCurrentInvoiceInInvoiceCurrency || 0) / (invFx || 1)).toFixed(4))
        : (dist.allocatedToCurrentInvoiceInInvoiceCurrency || 0);
      setCustomToCurrent(effCurrVal);
    } else {
      const origCurr = inv.paidOriginalCurrency || inv.currency;
      const priorCredit = inv.creditUsed || inv.creditApplied || 0;
      const cashPaidOnly = Math.max(0, (inv.paidAmount || 0) - priorCredit);
      setPaymentMethod(inv.paymentMethod || 'cash');
      setAllocationMode('current_invoice');
      setPaymentCurrency(origCurr);
      setPaymentOriginalAmount(
        origCurr !== inv.currency && inv.paidOriginalAmount !== undefined
          ? inv.paidOriginalAmount
          : cashPaidOnly
      );
      setPaymentExchangeRate(inv.paymentExchangeRate || inv.exchangeRate || settings.exchangeRate || 15000);
      setPaidAmount(cashPaidOnly);
      setCustomToOldUSD(0);
      setCustomToOldSYP(0);
      setCustomToCurrent(0);
    }
    setNotes(inv.notes || '');
    setIsCreateModalOpen(true);
  };

  // Product selection changed in item selector
  const handleProductSelectChange = (prodId: string) => {
    setSelectedProductId(prodId);
    const prod = products.find((p) => p.id === prodId);
    if (prod) {
      // 1. Check if product has a preset default selling price (Requirement 4 & 5)
      const defaultPrice = prod.defaultSellingPrice || prod.sellingPrice;
      const defaultPriceCurr = prod.defaultSellingPriceCurrency || prod.sellingPriceCurrency || prod.costCurrency;

      if (defaultPrice && defaultPrice > 0) {
        if (defaultPriceCurr === invoiceCurrency) {
          setItemUnitPrice(defaultPrice);
        } else if (defaultPriceCurr === 'USD' && invoiceCurrency === 'SYP') {
          setItemUnitPrice(Math.round(defaultPrice * rate));
        } else if (defaultPriceCurr === 'SYP' && invoiceCurrency === 'USD') {
          setItemUnitPrice(Math.round((defaultPrice / (rate || 1)) * 100) / 100);
        } else {
          setItemUnitPrice(defaultPrice);
        }
      } else {
        // Fallback: cost in invoice currency
        const costSYP =
          prod.costCurrency === 'USD' ? prod.purchaseCost * rate : prod.purchaseCost;
        const costUSD =
          prod.costCurrency === 'USD' ? prod.purchaseCost : (rate > 0 ? prod.purchaseCost / rate : 0);
        const price =
          invoiceCurrency === 'USD' ? Math.round(costUSD * 100) / 100 : Math.round(costSYP);
        setItemUnitPrice(price);
      }
    }
  };

  // Add item to invoice: "آخر المنتجات المضافة تظهر في الأعلى" (latest added at top)
  const handleAddItem = () => {
    const prod = products.find((p) => p.id === selectedProductId);
    if (!prod) return;

    const ppc = prod.piecesPerCarton || 1;
    const totalPieces = itemCartons * ppc + itemPieces;
    if (totalPieces <= 0) return;

    // Check available stock (including already added pieces of this product in the invoice)
    const alreadyAddedPieces = items
      .filter((it) => it.productId === prod.id)
      .reduce((sum, it) => sum + it.totalPieces, 0);
    const totalRequested = alreadyAddedPieces + totalPieces;

    // Calculate effective available stock (if editing, restore the old invoice items for this product)
    let availablePieces = prod.totalPiecesInStock;
    if (editingInvoice) {
      const oldInvoicePieces = editingInvoice.items
        .filter((it) => it.productId === prod.id)
        .reduce((sum, it) => sum + it.totalPieces, 0);
      availablePieces += oldInvoicePieces;
    }

    if (totalRequested > availablePieces) {
      const availableCartons = Math.floor(availablePieces / ppc);
      const availableLoose = availablePieces % ppc;
      const reqCartons = Math.floor(totalRequested / ppc);
      const reqLoose = totalRequested % ppc;
      setFormError(
        `الكمية المطلوبة من (${prod.name}) هي ${reqCartons} كرتونة${reqLoose > 0 ? ` و ${reqLoose} قطعة` : ''}، بينما المتاح بالمستودع هو ${availableCartons} كرتونة${availableLoose > 0 ? ` و ${availableLoose} قطعة` : ''} فقط. لا يمكن إدراج كمية تتجاوز المخزون المتوفر.`
      );
      return;
    }
    setFormError(null);

    // Line total: cartons * price + (pieces * price / ppc)
    const cartonPartTotal = itemCartons * itemUnitPrice;
    const piecePartTotal = (itemPieces * itemUnitPrice) / ppc;
    const rawLineTotal = cartonPartTotal + piecePartTotal;
    const lineTotal =
      invoiceCurrency === 'USD'
        ? Math.round(rawLineTotal * 100) / 100
        : Math.round(rawLineTotal);

    // Record historical purchase cost at time of sale (Requirement 3)
    const costPerCarton = prod.purchaseCost;
    const costCurrency = prod.costCurrency;
    let costPerCartonInInvoiceCurrency = costPerCarton;
    if (costCurrency !== invoiceCurrency) {
      if (invoiceCurrency === 'USD') {
        costPerCartonInInvoiceCurrency = costPerCarton / (rate || 1);
      } else {
        costPerCartonInInvoiceCurrency = costPerCarton * rate;
      }
    }
    const cartonCost = itemCartons * costPerCartonInInvoiceCurrency;
    const pieceCost = (itemPieces * costPerCartonInInvoiceCurrency) / ppc;
    const totalCostAtSale = Math.round((cartonCost + pieceCost) * 100) / 100;
    const profitAtSale = Math.round((lineTotal - totalCostAtSale) * 100) / 100;

    const newItem: InvoiceItem = {
      productId: prod.id,
      productName: prod.name,
      unit: prod.unit || 'كرتونة',
      piecesPerCarton: ppc,
      cartons: itemCartons,
      pieces: itemPieces,
      totalPieces,
      unitPrice: itemUnitPrice,
      piecePrice: prod.pieceSellingPrice || (itemUnitPrice / ppc),
      priceType: 'carton',
      itemTotal: lineTotal,
      costPriceAtSale: costPerCarton,
      costCurrencyAtSale: costCurrency,
      totalCostAtSale,
      profitAtSale,
    };

    // Unshift to put latest added at top! (Paid amount stays 0 unless explicitly entered by user)
    const newItems = [newItem, ...items];
    setItems(newItems);

    // Reset picker
    setSelectedProductId('');
    setItemCartons(1);
    setItemPieces(0);
    setItemUnitPrice(0);
  };

  const handleRemoveItem = (index: number) => {
    const newItems = items.filter((_, i) => i !== index);
    setItems(newItems);
  };

  // Calculations
  const subtotal = useMemo(() => {
    const raw = items.reduce((acc, curr) => acc + curr.itemTotal, 0);
    return invoiceCurrency === 'USD' ? Math.round(raw * 100) / 100 : Math.round(raw);
  }, [items, invoiceCurrency]);

  const finalTotal = useMemo(() => {
    const raw = Math.max(0, subtotal - discount);
    return invoiceCurrency === 'USD' ? Math.round(raw * 100) / 100 : Math.round(raw);
  }, [subtotal, discount, invoiceCurrency]);

  const fixedUSDAmount = useMemo(() => {
    if (invoiceCurrency === 'USD') return finalTotal;
    const currRate = fixedExchangeRate || rate || 15000;
    return currRate > 0 ? Number((finalTotal / currRate).toFixed(2)) : 0;
  }, [invoiceCurrency, finalTotal, fixedExchangeRate, rate]);

  const selectedCustPrevDual = useMemo(() => {
    if (!selectedCustomerId) return { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };
    return getCustomerPrevDualBalance(selectedCustomerId);
  }, [selectedCustomerId, editingInvoice, invoices, isCreateModalOpen]);

  const splitResult = useMemo(() => {
    return computeSalesInvoicePaymentSplit({
      invoiceCurrency,
      isFixedUSD,
      fixedExchangeRate,
      fixedUSDAmount: isFixedUSD ? fixedUSDAmount : undefined,
      invoiceFinalTotal: finalTotal,
      previousDebtSYP: selectedCustPrevDual.syp,
      previousDebtUSD: selectedCustPrevDual.usd,
      availableCreditSYP: selectedCustPrevDual.creditSYP,
      availableCreditUSD: selectedCustPrevDual.creditUSD,
      receivedAmount: paymentOriginalAmount,
      receivedCurrency: paymentCurrency,
      paymentExchangeRate: paymentExchangeRate || rate,
      paymentMethod,
      mode: allocationMode,
      customToOldUSD,
      customToOldSYP,
      customToCurrentInEffectiveCurrency: customToCurrent,
    });
  }, [
    invoiceCurrency,
    isFixedUSD,
    fixedExchangeRate,
    fixedUSDAmount,
    finalTotal,
    selectedCustPrevDual,
    paymentOriginalAmount,
    paymentCurrency,
    paymentExchangeRate,
    rate,
    paymentMethod,
    allocationMode,
    customToOldUSD,
    customToOldSYP,
    customToCurrent,
  ]);

  const effectivePaidInInvoiceCurrency = splitResult.allocatedToCurrentInInvoiceCurrency;
  const remainingDebt = splitResult.remainingCurrentInvoiceInInvoiceCurrency;

  // Submit invoice
  const handleSaveInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (items.length === 0) {
      setFormError('يرجى إضافة صنف واحد على الأقل إلى الفاتورة');
      return;
    }

    const customer = customers.find((c) => c.id === selectedCustomerId);
    if (!customer) {
      setFormError('يرجى اختيار العميل');
      return;
    }

    if (!splitResult.isValid) {
      setFormError(splitResult.errors[0] || 'يرجى التحقق من صحة توزيع الدفعة المستلمة.');
      return;
    }

    setFormError(null);
    setIsSubmitting(true);

    const prevDual = selectedCustPrevDual;
    const prevBalanceForInvoiceLedger =
      isFixedUSD || invoiceCurrency === 'USD' ? prevDual.usd : prevDual.syp;

    // Calculate invoice profit metrics
    const totalInvoiceCost = items.reduce((sum, it) => sum + (it.totalCostAtSale || 0), 0);
    const expectedProfit = finalTotal - totalInvoiceCost;
    const profitMarginPercent = totalInvoiceCost > 0 ? (expectedProfit / totalInvoiceCost) * 100 : 0;
    const fixedUSDCost = isFixedUSD ? (totalInvoiceCost / (fixedExchangeRate || rate)) : undefined;
    const fixedUSDProfit = isFixedUSD ? (expectedProfit / (fixedExchangeRate || rate)) : undefined;

    const paidOrigAmt = splitResult.receivedAmount;
    const paidFxRate =
      paymentCurrency !== invoiceCurrency ||
      splitResult.allocatedToOldUSD > 0 ||
      splitResult.allocatedToOldSYP > 0
        ? splitResult.paymentExchangeRate
        : undefined;

    try {
      if (editingInvoice) {
        const updated: Invoice = {
          ...editingInvoice,
          customerId: customer.id,
          customerName: customer.name,
          customerShop: customer.shopName,
          currency: invoiceCurrency,
          items,
          subtotal,
          discount,
          finalTotal,
          paidAmount: splitResult.allocatedToCurrentInInvoiceCurrency,
          paidOriginalAmount: paidOrigAmt,
          paidOriginalCurrency: paymentCurrency,
          paymentExchangeRate: paidFxRate,
          paymentMethod: splitResult.paymentMethod,
          paymentDistribution: splitResult.distribution,
          remainingDebt: splitResult.remainingCurrentInvoiceInInvoiceCurrency,
          creditUsed: 0,
          creditApplied: 0,
          previousCustomerBalance: prevBalanceForInvoiceLedger,
          previousCustomerBalanceSYP: prevDual.syp,
          previousCustomerBalanceUSD: prevDual.usd,
          previousCustomerCreditSYP: prevDual.creditSYP,
          previousCustomerCreditUSD: prevDual.creditUSD,
          totalCost: totalInvoiceCost,
          expectedProfit,
          profitMarginPercent,
          isFixedUSD,
          fixedExchangeRate: isFixedUSD ? fixedExchangeRate : undefined,
          fixedUSDAmount: isFixedUSD ? fixedUSDAmount : undefined,
          fixedUSDCost,
          fixedUSDProfit,
          notes: notes.trim(),
          updatedAt: new Date().toISOString(),
        };
        await onUpdateInvoice(updated);
        const persisted = LocalDatabase.getInvoices().find((i) => i.id === updated.id) || updated;
        setIsCreateModalOpen(false);
        setReceiptPostSaveMode('updated');
        setViewingReceiptInvoice(persisted);
      } else {
        const invoiceNumber = LocalDatabase.getNextInvoiceNumber();
        const created = await onCreateInvoice({
          invoiceNumber,
          customerId: customer.id,
          customerName: customer.name,
          customerShop: customer.shopName,
          date: new Date().toISOString(),
          currency: invoiceCurrency,
          items,
          subtotal,
          discount,
          finalTotal,
          paidAmount: splitResult.allocatedToCurrentInInvoiceCurrency,
          paidOriginalAmount: paidOrigAmt,
          paidOriginalCurrency: paymentCurrency,
          paymentExchangeRate: paidFxRate,
          paymentMethod: splitResult.paymentMethod,
          paymentDistribution: splitResult.distribution,
          remainingDebt: splitResult.remainingCurrentInvoiceInInvoiceCurrency,
          previousCustomerBalance: prevBalanceForInvoiceLedger,
          previousCustomerBalanceSYP: prevDual.syp,
          previousCustomerBalanceUSD: prevDual.usd,
          previousCustomerCreditSYP: prevDual.creditSYP,
          previousCustomerCreditUSD: prevDual.creditUSD,
          totalCost: totalInvoiceCost,
          expectedProfit,
          profitMarginPercent,
          isFixedUSD,
          fixedExchangeRate: isFixedUSD ? fixedExchangeRate : undefined,
          fixedUSDAmount: isFixedUSD ? fixedUSDAmount : undefined,
          fixedUSDCost,
          fixedUSDProfit,
          notes: notes.trim(),
        });
        setIsCreateModalOpen(false);
        setReceiptPostSaveMode('created');
        setViewingReceiptInvoice(created);
      }

      if (onCloseInitialModal) onCloseInitialModal();
    } catch (err: any) {
      setFormError(err?.message || 'حدث خطأ أثناء حفظ الفاتورة');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filter invoices by search
  const filteredInvoices = useMemo(() => {
    if (!searchQuery.trim()) return invoices;
    const clean = searchQuery.trim().toLowerCase();
    return invoices.filter(
      (inv) =>
        inv.invoiceNumber.toLowerCase().includes(clean) ||
        inv.customerName.toLowerCase().includes(clean) ||
        (inv.customerShop && inv.customerShop.toLowerCase().includes(clean))
    );
  }, [invoices, searchQuery]);

  return (
    <div className="space-y-4 pb-20 font-display">
      {/* Top Action Bar */}
      <ViewHeader
        title="المبيعات وفواتير المحلات"
        subtitle="إنشاء فواتير بيع بالكرتونة والقطع، حساب الرصيد السابق والمتبقي، ودعم الطباعة الحرارية."
        icon={Receipt}
        actionButton={{
          label: 'إنشاء فاتورة بيع',
          icon: Plus,
          onClick: handleOpenCreate,
        }}
      />

      {listError && (
        <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
          <span>⚠️ {listError}</span>
          <button
            type="button"
            onClick={() => setListError(null)}
            className="text-xs font-black px-2 py-0.5 rounded bg-red-100 dark:bg-red-900/50"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Search Bar */}
      <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
          <Search className="w-5 h-5 stroke-[2.2]" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="البحث برقم الفاتورة أو اسم العميل / المحل..."
          className="w-full h-12 pr-11 pl-4 rounded-2xl glass-input text-sm font-display transition"
        />
        {searchQuery && (
          <button
            onClick={() => setSearchQuery('')}
            className="absolute inset-y-0 left-0 pl-3 flex items-center text-xs font-bold text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer font-display"
          >
            مسح
          </button>
        )}
      </div>

      {/* Invoices List */}
      {filteredInvoices.length === 0 ? (
        <div className="p-8 text-center glass-card rounded-2xl border border-slate-200 dark:border-cyan-500/20 shadow-sm text-slate-500 dark:text-slate-400">
          <Receipt className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
          <p className="font-bold text-sm text-slate-700 dark:text-slate-200">لا توجد فواتير مسجلة</p>
          <p className="text-xs text-slate-400 mt-1">اضغط على "إنشاء فاتورة بيع" لبدء البيع</p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredInvoices.map((inv) => (
            <div
              key={inv.id}
              className="glass-card rounded-2xl border border-slate-200 dark:border-cyan-500/20 shadow-sm p-4 hover:border-cyan-400/50 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              {/* Invoice Info */}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="font-mono text-xs font-black px-2.5 py-0.5 bg-cyan-500/10 text-sky-700 dark:text-cyan-300 border border-cyan-500/25 rounded-lg">
                    {inv.invoiceNumber}
                  </span>
                  <h3 className="font-black text-base text-slate-900 dark:text-white truncate">
                    {inv.customerName}
                  </h3>
                  {inv.customerShop && (
                    <span className="text-xs text-slate-500 dark:text-slate-400 hidden sm:inline">
                      ({inv.customerShop})
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{new Date(inv.date).toLocaleDateString('ar-SY')}</span>
                  </span>
                  <span>•</span>
                  <span>{inv.items.length} أصناف</span>
                  {inv.notes && (
                    <>
                      <span>•</span>
                      <span className="text-slate-400 truncate max-w-[200px]">
                        ملاحظة: {inv.notes}
                      </span>
                    </>
                  )}
                </div>

                {/* Items preview */}
                <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-1 pt-1 font-sans">
                  {inv.items.map((it) => `${it.productName} (${it.cartons} ك)`).join(' ، ')}
                </div>
              </div>

              {/* Financials & Actions */}
              <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200/70 dark:border-slate-800">
                <div className="text-right">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-bold">المجموع:</span>
                    <CurrencyBadge amount={inv.finalTotal} currency={inv.currency} size="sm" />
                  </div>
                  <div className="text-[11px] mt-0.5 space-x-2 space-x-reverse font-mono tabular-nums">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                      مدفوع: {inv.paidAmount.toLocaleString('en-US')}
                    </span>
                    {inv.remainingDebt > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-black">
                        • باقي: {inv.remainingDebt.toLocaleString('en-US')}
                      </span>
                    )}
                  </div>
                </div>

                {/* Buttons */}
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSalesReturnTarget(inv)}
                    className="flex items-center gap-1 px-2 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-sky-700 dark:text-cyan-300 border border-cyan-500/25 font-bold text-[11px] rounded-lg transition cursor-pointer"
                    title="مرتجع مبيعات من هذه الفاتورة"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">إرجاع</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExchangeTarget(inv)}
                    className="flex items-center gap-1 px-2 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 font-bold text-[11px] rounded-lg transition cursor-pointer"
                    title="استبدال صنف من هذه الفاتورة"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">استبدال</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await shareInvoicePdf(inv, settings, '80mm');
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 text-sky-700 dark:text-cyan-300 border border-cyan-500/25 font-bold text-xs rounded-lg transition cursor-pointer"
                    title="مشاركة الفاتورة PDF عبر واتساب والتطبيقات"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">مشاركة PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReceiptPostSaveMode(null);
                      setViewingReceiptInvoice(inv);
                    }}
                    className="p-2 text-sky-600 dark:text-cyan-400 hover:bg-sky-50 dark:hover:bg-cyan-500/15 rounded-lg transition cursor-pointer"
                    title="معاينة وطباعة الفاتورة"
                  >
                    <Printer className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEdit(inv)}
                    className="p-2 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-cyan-300 hover:bg-sky-50 dark:hover:bg-cyan-500/15 rounded-lg transition cursor-pointer"
                    title="تعديل الفاتورة والمخزون"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteInvoiceTarget(inv)}
                    className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                    title="حذف وإلغاء الفاتورة"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Invoice Modal */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => {
          setIsCreateModalOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title={editingInvoice ? `تعديل الفاتورة: ${editingInvoice.invoiceNumber}` : 'فاتورة بيع جديدة'}
        subtitle="اختيار العميل، إضافة المنتجات بالكرتونة والقطع، وتحديد سعر البيع"
        maxWidth="2xl"
      >
        <form onSubmit={handleSaveInvoice} className="space-y-4">
          {formError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
              <span>⚠️</span>
              <span>{formError}</span>
            </div>
          )}
          {/* Customer & Currency */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <SmartPickerTrigger
                label="العميل / المحل"
                required
                placeholder="🔍 اضغط للبحث الفوري واختيار العميل..."
                selectedTitle={
                  customers.find((c) => c.id === selectedCustomerId)?.name
                }
                selectedSubtitle={
                  customers.find((c) => c.id === selectedCustomerId)?.shopName ||
                  customers.find((c) => c.id === selectedCustomerId)?.phone ||
                  undefined
                }
                selectedBadge={
                  selectedCustomerId ? formatDualDebtSummary(selectedCustomerId) : undefined
                }
                onClick={() => setIsCustomerPickerOpen(true)}
              />

              {/* Customer Previous Balance Display (Dual Independent Ledgers) */}
              {selectedCustomerId && (() => {
                const cust = customers.find((c) => c.id === selectedCustomerId);
                if (!cust) return null;
                const prevDual = getCustomerPrevDualBalance(cust.id);
                const hasDualDebt = prevDual.syp > 0.5 || prevDual.usd > 0.005;
                const hasCredit = prevDual.creditSYP > 0.5 || prevDual.creditUSD > 0.005;
                return (
                  <div className="mt-2 p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-amber-900 dark:text-amber-300 font-bold">
                      <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <span>الرصيد السابق للعميل:</span>
                    </div>
                    <div className="font-mono font-black text-amber-950 dark:text-amber-200 flex flex-wrap items-center gap-2">
                      {!hasDualDebt && !hasCredit && (
                        <span className="text-emerald-700 dark:text-emerald-400">خالص (0)</span>
                      )}
                      {prevDual.syp > 0.5 && (
                        <span>{Math.round(prevDual.syp).toLocaleString('en-US')} ل.س</span>
                      )}
                      {prevDual.usd > 0.005 && (
                        <span>${formatMoney(prevDual.usd, 'USD')}</span>
                      )}
                      {prevDual.creditSYP > 0.5 && (
                        <span className="text-emerald-700 dark:text-emerald-400 text-[11px]">
                          (دائن: {Math.round(prevDual.creditSYP).toLocaleString('en-US')} ل.س)
                        </span>
                      )}
                      {prevDual.creditUSD > 0.005 && (
                        <span className="text-emerald-700 dark:text-emerald-400 text-[11px]">
                          (دائن: ${formatMoney(prevDual.creditUSD, 'USD')})
                        </span>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                عملة الفاتورة
              </label>
              <div className="flex h-11 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceCurrency('SYP');
                    setPaymentCurrency('SYP');
                    setCustomToCurrent(0);
                  }}
                  className={`flex-1 rounded-lg text-xs font-bold transition ${
                    invoiceCurrency === 'SYP'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  ليرة سورية (SYP)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInvoiceCurrency('USD');
                    setPaymentCurrency('USD');
                    setIsFixedUSD(false);
                    setCustomToCurrent(0);
                  }}
                  className={`flex-1 rounded-lg text-xs font-bold transition ${
                    invoiceCurrency === 'USD'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  دولار ($)
                </button>
              </div>
            </div>

            {invoiceCurrency === 'SYP' && (
              <div className="sm:col-span-2 p-3 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-xl flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="fixUsdCheckbox"
                    checked={isFixedUSD}
                    onChange={(e) => setIsFixedUSD(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                  />
                  <label htmlFor="fixUsdCheckbox" className="text-xs font-bold text-slate-800 dark:text-slate-200 cursor-pointer">
                    تثبيت قيمة الفاتورة بالدولار (USD)
                  </label>
                </div>
                {isFixedUSD && (
                  <div className="flex items-center gap-1.5 text-xs font-bold">
                    <span className="text-slate-500 text-[11px]">سعر التثبيت:</span>
                    <div className="w-28">
                      <NumberInput
                        value={fixedExchangeRate}
                        onChange={(v) => setFixedExchangeRate(v > 0 ? v : rate)}
                        min={1}
                        step={500}
                      />
                    </div>
                    <span className="text-slate-500 text-[11px]">ل.س</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Add Item Section */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-2xl space-y-3">
            <h4 className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Package className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>إضافة صنف إلى الفاتورة</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Product selector */}
              <div className="sm:col-span-2">
                <SmartPickerTrigger
                  label="اختر المنتج الغذائي"
                  placeholder="🔍 اضغط للبحث الفوري واختيار المنتج..."
                  selectedTitle={products.find((p) => p.id === selectedProductId)?.name}
                  selectedSubtitle={
                    selectedProductId && (() => {
                      const p = products.find((x) => x.id === selectedProductId);
                      if (!p) return undefined;
                      const ppc = p.piecesPerCarton || 1;
                      const cInStock = Math.floor(p.totalPiecesInStock / ppc);
                      const pInStock = p.totalPiecesInStock % ppc;
                      return `المتوفر بالمستودع: ${cInStock} ${p.unit || 'كرتونة'} ${pInStock > 0 ? `و ${pInStock} قطعة` : ''}`;
                    })()
                  }
                  selectedBadge={
                    selectedProductId && (() => {
                      const p = products.find((x) => x.id === selectedProductId);
                      if (!p) return undefined;
                      return p.totalPiecesInStock <= 0 ? 'نفد من المخزون' : undefined;
                    })()
                  }
                  onClick={() => setIsProductPickerOpen(true)}
                  onClear={selectedProductId ? () => setSelectedProductId('') : undefined}
                />
              </div>

              {/* Product Cost and Stock Info */}
              {selectedProductId && (() => {
                const prod = products.find((p) => p.id === selectedProductId);
                if (!prod) return null;
                const ppc = prod.piecesPerCarton || 1;
                const cartonsInStock = Math.floor(prod.totalPiecesInStock / ppc);
                const piecesInStock = prod.totalPiecesInStock % ppc;
                const cartonCost = prod.purchaseCost || 0;
                const isCostUSD = prod.costCurrency === 'USD';

                const cartonCostUSD = isCostUSD ? cartonCost : (rate > 0 ? cartonCost / rate : 0);
                const cartonCostSYP = isCostUSD ? cartonCost * rate : cartonCost;
                const pieceCostUSD = ppc > 0 ? cartonCostUSD / ppc : 0;
                const pieceCostSYP = ppc > 0 ? cartonCostSYP / ppc : 0;

                return (
                  <div className="sm:col-span-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setShowCostDetails(!showCostDetails)}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/60 px-3 py-1.5 rounded-lg border border-amber-200 dark:border-amber-800/80 transition"
                      >
                        <Package className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                        <span>{showCostDetails ? 'إخفاء تكلفة المنتج والمخزون ▴' : 'عرض تكلفة المنتج بالدولار والليرة ▾'}</span>
                      </button>

                      {/* Compact Stock Glance */}
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        المتوفر في المستودع:{' '}
                        <strong className="text-slate-800 dark:text-slate-200 font-mono">
                          {cartonsInStock} {prod.unit || 'كرتونة'}{' '}
                          {piecesInStock > 0 ? `+ ${piecesInStock} ق` : ''}
                        </strong>
                      </span>
                    </div>

                    {showCostDetails && (
                      <div className="p-3.5 bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-xl space-y-2.5 text-xs">
                        <div className="flex items-center justify-between border-b border-amber-200/70 dark:border-amber-900/60 pb-2">
                          <div className="flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-amber-500" />
                            <span className="font-black text-slate-900 dark:text-white text-sm">
                              {prod.name}
                            </span>
                            <span className="text-[11px] font-bold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/50 px-2 py-0.5 rounded">
                              تكلفة الشراء الأصلية
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                            سعر الصرف: 1$ = {rate.toLocaleString('en-US')} ل.س
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {/* Carton Cost USD & SYP */}
                          <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-amber-200/80 dark:border-amber-900/50 shadow-2xs">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                              تكلفة الكرتونة الكاملة
                            </span>
                            <div className="space-y-0.5">
                              <div className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-sm">
                                ${cartonCostUSD.toFixed(2)}
                              </div>
                              <div className="font-mono font-bold text-slate-700 dark:text-slate-300 text-xs">
                                {Math.round(cartonCostSYP).toLocaleString('en-US')} ل.س
                              </div>
                            </div>
                          </div>

                          {/* Piece Cost USD & SYP */}
                          <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-amber-200/80 dark:border-amber-900/50 shadow-2xs">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                              تكلفة القطعة الواحدة
                            </span>
                            <div className="space-y-0.5">
                              <div className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-sm">
                                ${pieceCostUSD.toFixed(2)}
                              </div>
                              <div className="font-mono font-bold text-slate-700 dark:text-slate-300 text-xs">
                                {Math.round(pieceCostSYP).toLocaleString('en-US')} ل.س
                              </div>
                            </div>
                          </div>

                          {/* Stock in Cartons & Total Pieces */}
                          <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xs">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                              رصيد المستودع
                            </span>
                            <div className="font-mono font-black text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                              {cartonsInStock} {prod.unit || 'كرتونة'}
                            </div>
                            <span className="text-[10px] text-slate-400 block">
                              (إجمالي: {prod.totalPiecesInStock.toLocaleString('en-US')} ق)
                            </span>
                          </div>

                          {/* Pieces per Carton */}
                          <div className="p-2.5 bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 shadow-2xs">
                            <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
                              محتوى الكرتونة
                            </span>
                            <div className="font-mono font-black text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                              {ppc} قطعة
                            </div>
                            <span className="text-[10px] text-slate-400 block">
                              في كل {prod.unit || 'كرتونة'}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Cartons */}
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  عدد الكراتين
                </label>
                <NumberInput
                  value={itemCartons}
                  onChange={(v) => setItemCartons(Math.max(0, Math.round(v)))}
                  min={0}
                  showStepper
                />
              </div>

              {/* Loose pieces */}
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  قطع فردية من الكرتونة
                </label>
                <NumberInput
                  value={itemPieces}
                  onChange={(v) => setItemPieces(Math.max(0, Math.round(v)))}
                  min={0}
                  showStepper
                />
              </div>

              {/* Selling Price (Manual - no auto margin enforced) */}
              <div className="sm:col-span-2">
                <div className="flex flex-wrap justify-between items-center mb-1 gap-1">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                    سعر بيع الكرتونة يدويًا ({invoiceCurrency})
                  </label>
                  {selectedProductId && (() => {
                    const prod = products.find((p) => p.id === selectedProductId);
                    if (!prod) return null;
                    const isCostUSD = prod.costCurrency === 'USD';
                    const cCostUSD = isCostUSD ? prod.purchaseCost : (rate > 0 ? prod.purchaseCost / rate : 0);
                    const cCostSYP = isCostUSD ? prod.purchaseCost * rate : prod.purchaseCost;
                    return (
                      <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-900">
                        التكلفة عليك: ${cCostUSD.toFixed(2)} ({Math.round(cCostSYP).toLocaleString('en-US')} ل.س)
                      </span>
                    );
                  })()}
                </div>
                <NumberInput
                  value={itemUnitPrice}
                  onChange={(v) => setItemUnitPrice(Math.max(0, v))}
                  min={0}
                  step={invoiceCurrency === 'USD' ? 0.5 : 500}
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleAddItem}
              disabled={!selectedProductId || (itemCartons === 0 && itemPieces === 0)}
              className="w-full py-2.5 btn-neon-primary rounded-xl transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed text-xs flex items-center justify-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>إدراج الصنف في الفاتورة</span>
            </button>
          </div>

          {/* Items Table: "آخر المنتجات المضافة تظهر في الأعلى" */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden">
            <div className="bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 flex justify-between">
              <span>أصناف الفاتورة ({items.length})</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">الأحدث يظهر في الأعلى</span>
            </div>

            {items.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 dark:text-slate-500 bg-white dark:bg-slate-900">
                لم يتم إضافة أصناف بعد
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto bg-white dark:bg-slate-900">
                {items.map((it, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 flex items-center justify-between text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50 gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">{it.productName}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span>
                          {(() => {
                            const pInfo = formatInvoiceItemPrice(it);
                            return `${pInfo.detailedMathLabel} ${invoiceCurrency}`;
                          })()}
                        </span>
                        {(() => {
                          const prod = products.find((p) => p.id === it.productId);
                          if (!prod) return null;
                          const isUSD = prod.costCurrency === 'USD';
                          const cCostUSD = isUSD ? prod.purchaseCost : (rate > 0 ? prod.purchaseCost / rate : 0);
                          const cCostSYP = isUSD ? prod.purchaseCost * rate : prod.purchaseCost;
                          return (
                            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded">
                              تكلفة الكرتونة: ${cCostUSD.toFixed(2)} ({Math.round(cCostSYP).toLocaleString('en-US')} ل.س)
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                        {it.itemTotal.toLocaleString('en-US')} {invoiceCurrency}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition p-1"
                        title="إزالة الصنف"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Invoice Totals & Payments */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex justify-between items-center text-sm font-bold text-slate-700 dark:text-slate-300">
              <span>المجموع الفرعي:</span>
              <span className="font-mono text-slate-900 dark:text-slate-100">
                {subtotal.toLocaleString('en-US')} {invoiceCurrency}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  الخصم ({invoiceCurrency})
                </label>
                <NumberInput
                  value={discount}
                  onChange={(v) => setDiscount(Math.max(0, v))}
                  min={0}
                  step={invoiceCurrency === 'USD' ? 1 : 1000}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1 gap-2">
                  <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                    المبلغ المستلم فعلياً ({paymentCurrency === 'USD' ? '$' : 'ل.س'})
                  </label>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-0.5 bg-slate-200/80 dark:bg-slate-800 p-0.5 rounded-lg text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('cash')}
                        className={`px-2 py-0.5 rounded ${
                          paymentMethod === 'cash'
                            ? 'bg-slate-800 dark:bg-slate-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        نقداً
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('transfer')}
                        className={`px-2 py-0.5 rounded ${
                          paymentMethod === 'transfer'
                            ? 'bg-slate-800 dark:bg-slate-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        حوالة
                      </button>
                    </div>
                    <div className="flex items-center gap-0.5 bg-slate-200/80 dark:bg-slate-800 p-0.5 rounded-lg text-[10px] font-bold">
                      <button
                        type="button"
                        onClick={() => setPaymentCurrency('SYP')}
                        className={`px-2 py-0.5 rounded ${
                          paymentCurrency === 'SYP'
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        ل.س
                      </button>
                      <button
                        type="button"
                        onClick={() => setPaymentCurrency('USD')}
                        className={`px-2 py-0.5 rounded ${
                          paymentCurrency === 'USD'
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        $
                      </button>
                    </div>
                  </div>
                </div>
                <NumberInput
                  value={paymentOriginalAmount}
                  onChange={(v) => {
                    const clean = Math.max(0, v);
                    setPaymentOriginalAmount(clean);
                    setPaidAmount(clean);
                  }}
                  min={0}
                  step={paymentCurrency === 'USD' ? 1 : 5000}
                />
              </div>
            </div>

            {(paymentCurrency !== invoiceCurrency ||
              (isFixedUSD && paymentCurrency === 'SYP') ||
              (paymentOriginalAmount > 0 &&
                ((paymentCurrency === 'USD' && selectedCustPrevDual.syp > 0.5) ||
                  (paymentCurrency === 'SYP' && selectedCustPrevDual.usd > 0.005)))) && (
              <div className="p-2.5 bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-indigo-900 dark:text-indigo-200">سعر الصرف للدفعة:</span>
                  <div className="w-28">
                    <NumberInput
                      value={paymentExchangeRate}
                      onChange={(v) => setPaymentExchangeRate(v > 0 ? v : rate)}
                      min={1}
                      step={500}
                    />
                  </div>
                  <span className="text-[11px] text-slate-500">ل.س/$</span>
                </div>
                <div className="font-mono font-bold text-indigo-800 dark:text-indigo-300">
                  المخصص للفاتورة: {formatMoney(splitResult.allocatedToCurrentInInvoiceCurrency, invoiceCurrency)} {invoiceCurrency}
                </div>
              </div>
            )}

            {/* Quick payment helper buttons */}
            {(() => {
              const fx = paymentExchangeRate || rate || 15000;
              const toPayCurr = (amt: number, fromCurr: Currency) => {
                if (amt <= 0) return 0;
                if (fromCurr === paymentCurrency) return amt;
                if (paymentCurrency === 'USD' && fromCurr === 'SYP') return amt / fx;
                return amt * fx;
              };
              const fmtPayAmt = (amt: number) =>
                paymentCurrency === 'USD' ? Math.round(amt * 100) / 100 : Math.round(amt);

              const invEffTotal = splitResult.invoiceEffectiveTotal;
              const invEffCurr = splitResult.invoiceEffectiveCurrency;
              const hasOldDebt = selectedCustPrevDual.syp > 0.5 || selectedCustPrevDual.usd > 0.005;

              const invoiceOnlyInPay = fmtPayAmt(toPayCurr(invEffTotal, invEffCurr));
              const totalAccountInPay = fmtPayAmt(
                toPayCurr(selectedCustPrevDual.usd, 'USD') +
                  toPayCurr(selectedCustPrevDual.syp, 'SYP') +
                  toPayCurr(invEffTotal, invEffCurr)
              );

              return (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAllocationMode('current_invoice');
                      setPaymentOriginalAmount(invoiceOnlyInPay);
                      setPaidAmount(invoiceOnlyInPay);
                    }}
                    className="px-2.5 py-1 text-[11px] font-bold bg-emerald-100 text-emerald-800 rounded hover:bg-emerald-200 transition cursor-pointer"
                  >
                    دفع الفاتورة فقط
                  </button>
                  {hasOldDebt && (
                    <button
                      type="button"
                      onClick={() => {
                        setAllocationMode('old_debt_then_current');
                        setPaymentOriginalAmount(totalAccountInPay);
                        setPaidAmount(totalAccountInPay);
                      }}
                      className="px-2.5 py-1 text-[11px] font-bold bg-blue-100 text-blue-800 rounded hover:bg-blue-200 transition cursor-pointer"
                    >
                      تصفية كل الحساب (القديم + الفاتورة)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentOriginalAmount(0);
                      setPaidAmount(0);
                      setCustomToOldUSD(0);
                      setCustomToOldSYP(0);
                      setCustomToCurrent(0);
                    }}
                    className="px-2.5 py-1 text-[11px] font-bold bg-red-100 text-red-800 rounded hover:bg-red-200 transition cursor-pointer"
                  >
                    دين كامل (0)
                  </button>
                </div>
              );
            })()}

            {/* Multi-Currency Split Payment Allocation Controls */}
            {(paymentOriginalAmount > 0 &&
              (selectedCustPrevDual.usd > 0.005 ||
                selectedCustPrevDual.syp > 0.5 ||
                splitResult.excessCreditAmount > 0 ||
                allocationMode !== 'current_invoice')) && (
              <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-100">
                    توزيع الدفعة بين الدين السابق والفاتورة الحالية:
                  </span>
                  <span className="text-[10px] font-mono font-bold text-slate-500">
                    المستلم: {formatMoney(paymentOriginalAmount, paymentCurrency)}{' '}
                    {paymentCurrency === 'USD' ? '$' : 'ل.س'}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setAllocationMode('current_invoice')}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      allocationMode === 'current_invoice'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    الفاتورة الحالية فقط
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllocationMode('old_debt_then_current')}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      allocationMode === 'old_debt_then_current'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    القديم أولاً ثم الفاتورة
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllocationMode('current_then_old_debt')}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      allocationMode === 'current_then_old_debt'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    الفاتورة أولاً ثم القديم
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (allocationMode !== 'custom_split') {
                        setCustomToOldUSD(splitResult.allocatedToOldUSD);
                        setCustomToOldSYP(splitResult.allocatedToOldSYP);
                        setCustomToCurrent(splitResult.allocatedToCurrentInEffectiveCurrency);
                      }
                      setAllocationMode('custom_split');
                    }}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      allocationMode === 'custom_split'
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    توزيع مخصص
                  </button>
                </div>

                {allocationMode === 'custom_split' && (() => {
                  const fx = paymentExchangeRate || rate || 15000;
                  const fromPayToTarget = (amtPay: number, targetCurr: Currency) => {
                    if (amtPay <= 0) return 0;
                    if (paymentCurrency === targetCurr) {
                      return targetCurr === 'USD' ? Math.round(amtPay * 10000) / 10000 : Math.round(amtPay);
                    }
                    if (paymentCurrency === 'USD' && targetCurr === 'SYP') {
                      return Math.round(amtPay * fx);
                    }
                    return Math.round((amtPay / fx) * 10000) / 10000;
                  };
                  const remPayRaw = Math.max(
                    0,
                    paymentOriginalAmount -
                      (splitResult.allocatedToOldUSDInPaymentCurrency +
                        splitResult.allocatedToOldSYPInPaymentCurrency +
                        splitResult.allocatedToCurrentInPaymentCurrency)
                  );
                  const currentPayInBucket = (targetAmt: number, targetCurr: Currency) => {
                    if (targetAmt <= 0) return 0;
                    if (paymentCurrency === targetCurr) return targetAmt;
                    return paymentCurrency === 'USD' ? targetAmt / fx : targetAmt * fx;
                  };

                  return (
                    <div className="p-2.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                              لدين الدولار السابق ($)
                            </label>
                            {selectedCustPrevDual.usd > 0.005 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const availPay = remPayRaw + currentPayInBucket(customToOldUSD, 'USD');
                                  const fill = Math.min(
                                    selectedCustPrevDual.usd,
                                    fromPayToTarget(availPay, 'USD')
                                  );
                                  setCustomToOldUSD(Math.max(0, Number(fill.toFixed(4))));
                                }}
                                className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                              >
                                ملء المتبقي
                              </button>
                            )}
                          </div>
                          <NumberInput
                            value={customToOldUSD}
                            onChange={(v) => setCustomToOldUSD(Math.max(0, v))}
                            min={0}
                            step={1}
                          />
                          <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                            المتاح: ${formatMoney(selectedCustPrevDual.usd, 'USD')}
                          </span>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                              لدين الليرة السابق (ل.س)
                            </label>
                            {selectedCustPrevDual.syp > 0.5 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const availPay = remPayRaw + currentPayInBucket(customToOldSYP, 'SYP');
                                  const fill = Math.min(
                                    selectedCustPrevDual.syp,
                                    fromPayToTarget(availPay, 'SYP')
                                  );
                                  setCustomToOldSYP(Math.max(0, Math.round(fill)));
                                }}
                                className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                              >
                                ملء المتبقي
                              </button>
                            )}
                          </div>
                          <NumberInput
                            value={customToOldSYP}
                            onChange={(v) => setCustomToOldSYP(Math.max(0, Math.round(v)))}
                            min={0}
                            step={5000}
                          />
                          <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                            المتاح: {Math.round(selectedCustPrevDual.syp).toLocaleString('en-US')} ل.س
                          </span>
                        </div>

                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                              للفاتورة الحالية ({splitResult.invoiceEffectiveCurrency === 'USD' ? '$' : 'ل.س'})
                            </label>
                            {splitResult.invoiceEffectiveTotal > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const targetCurr = splitResult.invoiceEffectiveCurrency;
                                  const availPay = remPayRaw + currentPayInBucket(customToCurrent, targetCurr);
                                  const rawFill = Math.min(
                                    splitResult.invoiceEffectiveTotal,
                                    fromPayToTarget(availPay, targetCurr)
                                  );
                                  setCustomToCurrent(
                                    targetCurr === 'USD'
                                      ? Math.max(0, Number(rawFill.toFixed(4)))
                                      : Math.max(0, Math.round(rawFill))
                                  );
                                }}
                                className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                              >
                                ملء المتبقي
                              </button>
                            )}
                          </div>
                          <NumberInput
                            value={customToCurrent}
                            onChange={(v) => setCustomToCurrent(Math.max(0, v))}
                            min={0}
                            step={splitResult.invoiceEffectiveCurrency === 'USD' ? 1 : 5000}
                          />
                          <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                            صافي الفاتورة: {formatMoney(splitResult.invoiceEffectiveTotal, splitResult.invoiceEffectiveCurrency)}{' '}
                            {splitResult.invoiceEffectiveCurrency === 'USD' ? '$' : 'ل.س'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-200 dark:border-slate-700 font-mono text-[11px]">
                        <span className="text-slate-600 dark:text-slate-300">
                          إجمالي الموزع:{' '}
                          <strong className="text-slate-900 dark:text-white">
                            {formatMoney(splitResult.totalAllocatedInPaymentCurrency, paymentCurrency)}{' '}
                            {paymentCurrency === 'USD' ? '$' : 'ل.س'}
                          </strong>
                        </span>
                        <span
                          className={
                            splitResult.unallocatedInPaymentCurrency > 0
                              ? 'text-amber-700 dark:text-amber-400 font-bold'
                              : 'text-emerald-700 dark:text-emerald-400 font-bold'
                          }
                        >
                          {splitResult.unallocatedInPaymentCurrency > 0
                            ? `غير مخصص (سيصبح رصيد دائن): ${formatMoney(splitResult.unallocatedInPaymentCurrency, paymentCurrency)} ${paymentCurrency === 'USD' ? '$' : 'ل.س'}`
                            : 'موزع بالكامل ✓'}
                        </span>
                      </div>
                    </div>
                  );
                })()}

                {splitResult.errors.length > 0 && (
                  <div className="p-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-[11px] font-bold text-red-700 dark:text-red-300">
                    ⚠️ {splitResult.errors[0]}
                  </div>
                )}

                {splitResult.isValid && splitResult.warnings.length > 0 && (
                  <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] font-bold text-amber-800 dark:text-amber-300">
                    ℹ️ {splitResult.warnings[0]}
                  </div>
                )}
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center">
              <div>
                <span className="text-xs text-slate-500 dark:text-slate-400 block">المجموع النهائي:</span>
                <span className="text-base font-black text-slate-900 dark:text-slate-100 font-mono">
                  {formatMoney(finalTotal, invoiceCurrency)} {invoiceCurrency}
                </span>
              </div>

              <div className="text-left">
                <span className="text-xs text-slate-500 dark:text-slate-400 block">المتبقي ديناً من الفاتورة:</span>
                <span
                  className={`text-base font-black font-mono ${
                    remainingDebt > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {formatMoney(remainingDebt, invoiceCurrency)} {invoiceCurrency}
                </span>
              </div>
            </div>

            {/* Previous Customer Debt & Cumulative Account Statement (Strict Dual-Currency Separation) */}
            {selectedCustomerId && (() => {
              const cust = customers.find((c) => c.id === selectedCustomerId);
              if (!cust) return null;
              const prevDual = selectedCustPrevDual;
              const newDualSYP = splitResult.finalCustomerDebtSYP;
              const newDualUSD = splitResult.finalCustomerDebtUSD;

              return (
                <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 rounded-xl border space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      ملخص رصيد وحساب العميل ({cust.name}):
                    </span>
                    <span className="font-mono text-[11px]">
                      رصيد منفصل لكل عملة
                    </span>
                  </div>

                  <div className="space-y-1.5 text-xs sm:text-sm">
                    <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                      <span>الرصيد السابق بالليرة:</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                        {Math.round(prevDual.syp).toLocaleString('en-US')} ل.س
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                      <span>الرصيد السابق بالدولار:</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                        ${formatMoney(prevDual.usd, 'USD')} USD
                      </span>
                    </div>
                    {(prevDual.creditSYP > 0.5 || prevDual.creditUSD > 0.005) && (
                      <div className="flex justify-between items-center text-emerald-700 dark:text-emerald-400 text-xs">
                        <span>رصيد دائن متاح مسبقاً:</span>
                        <span className="font-mono font-bold">
                          {prevDual.creditSYP > 0.5 ? `${Math.round(prevDual.creditSYP).toLocaleString('en-US')} ل.س` : ''}
                          {prevDual.creditSYP > 0.5 && prevDual.creditUSD > 0.005 ? ' • ' : ''}
                          {prevDual.creditUSD > 0.005 ? `$${formatMoney(prevDual.creditUSD, 'USD')}` : ''}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                      <span>قيمة الفاتورة الحالية:</span>
                      <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                        {formatMoney(finalTotal, invoiceCurrency)} {invoiceCurrency}
                      </span>
                    </div>

                    <div className="flex justify-between items-center text-emerald-700 dark:text-emerald-400 font-semibold">
                      <span>المستلم الآن ({paymentMethod === 'transfer' ? 'حوالة' : 'نقداً'}):</span>
                      <span className="font-mono font-black">
                        {formatMoney(splitResult.receivedAmount, paymentCurrency)} {paymentCurrency}
                      </span>
                    </div>

                    {splitResult.receivedAmount > 0 && (
                      <div className="p-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-900/50 space-y-1 text-[11px]">
                        <div className="flex justify-between text-emerald-900 dark:text-emerald-300">
                          <span>• مخصص للفاتورة الحالية:</span>
                          <span className="font-mono font-bold">
                            {formatMoney(splitResult.allocatedToCurrentInInvoiceCurrency, invoiceCurrency)} {invoiceCurrency}
                          </span>
                        </div>
                        {splitResult.allocatedToOldUSD > 0 && (
                          <div className="flex justify-between text-blue-800 dark:text-blue-300">
                            <span>• مخصص لسداد دين $ سابق:</span>
                            <span className="font-mono font-bold">${formatMoney(splitResult.allocatedToOldUSD, 'USD')} USD</span>
                          </div>
                        )}
                        {splitResult.allocatedToOldSYP > 0 && (
                          <div className="flex justify-between text-blue-800 dark:text-blue-300">
                            <span>• مخصص لسداد دين ل.س سابق:</span>
                            <span className="font-mono font-bold">{Math.round(splitResult.allocatedToOldSYP).toLocaleString('en-US')} ل.س</span>
                          </div>
                        )}
                        {splitResult.excessCreditAmount > 0 && (
                          <div className="flex justify-between text-purple-800 dark:text-purple-300">
                            <span>• فائض محفوظ كرصيد دائن للعميل:</span>
                            <span className="font-mono font-bold">
                              {formatMoney(splitResult.excessCreditAmount, splitResult.excessCreditCurrency)}{' '}
                              {splitResult.excessCreditCurrency === 'USD' ? '$' : 'ل.س'}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {splitResult.estimatedCreditAppliedInInvoiceCurrency > 0 && (
                      <div className="flex justify-between items-center text-purple-700 dark:text-purple-300 text-xs font-bold">
                        <span>رصيد دائن مطبق على هذه الفاتورة:</span>
                        <span className="font-mono">
                          -{formatMoney(splitResult.estimatedCreditAppliedInInvoiceCurrency, invoiceCurrency)} {invoiceCurrency}
                        </span>
                      </div>
                    )}

                    <div className="pt-2 border-t-2 border-dashed border-slate-300 dark:border-slate-700 flex flex-col gap-1 text-sm font-black">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-900 dark:text-white">المتبقي على العميل (ل.س):</span>
                        <span className={`font-mono ${newDualSYP > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          {Math.round(newDualSYP).toLocaleString('en-US')} ل.س
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-slate-900 dark:text-white">المتبقي على العميل (USD):</span>
                        <span className={`font-mono ${newDualUSD > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                          ${formatMoney(newDualUSD, 'USD')} USD
                        </span>
                      </div>
                      {(splitResult.finalCustomerCreditSYP > 0.5 || splitResult.finalCustomerCreditUSD > 0.005) && (
                        <div className="flex justify-between items-center text-xs text-emerald-700 dark:text-emerald-400 pt-0.5">
                          <span>الرصيد الدائن النهائي للعميل:</span>
                          <span className="font-mono">
                            {splitResult.finalCustomerCreditSYP > 0.5 ? `${Math.round(splitResult.finalCustomerCreditSYP).toLocaleString('en-US')} ل.س` : ''}
                            {splitResult.finalCustomerCreditSYP > 0.5 && splitResult.finalCustomerCreditUSD > 0.005 ? ' • ' : ''}
                            {splitResult.finalCustomerCreditUSD > 0.005 ? `$${formatMoney(splitResult.finalCustomerCreditUSD, 'USD')}` : ''}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Expected Profit Section (Requirement 1) */}
          {(() => {
            const liveTotalCost = items.reduce((sum, it) => {
              if (it.totalCostAtSale !== undefined) return sum + it.totalCostAtSale;
              const prod = products.find((p) => p.id === it.productId);
              if (!prod) return sum;
              const ppc = prod.piecesPerCarton || 1;
              const cCost = prod.costCurrency === invoiceCurrency
                ? prod.purchaseCost
                : (invoiceCurrency === 'USD' ? prod.purchaseCost / (rate || 1) : prod.purchaseCost * rate);
              return sum + it.cartons * cCost + (it.pieces * cCost) / ppc;
            }, 0);

            const liveProfit = finalTotal - liveTotalCost;
            const liveMarginPct = liveTotalCost > 0 ? (liveProfit / liveTotalCost) * 100 : 0;

            const liveTotalCostUSD = isFixedUSD
              ? (liveTotalCost / (fixedExchangeRate || rate))
              : (invoiceCurrency === 'USD' ? liveTotalCost : (rate > 0 ? liveTotalCost / rate : 0));
            const liveProfitUSD = isFixedUSD
              ? (liveProfit / (fixedExchangeRate || rate))
              : (invoiceCurrency === 'USD' ? liveProfit : (rate > 0 ? liveProfit / rate : 0));
            const liveSaleUSD = isFixedUSD
              ? (fixedUSDAmount || 0)
              : (invoiceCurrency === 'USD' ? finalTotal : (rate > 0 ? finalTotal / rate : 0));

            return (
              <div className="p-4 bg-gradient-to-br from-emerald-50 to-teal-50 dark:from-emerald-950/40 dark:to-teal-950/40 border-2 border-emerald-300 dark:border-emerald-700 rounded-2xl space-y-2.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold">
                      📈
                    </div>
                    <div>
                      <h4 className="font-black text-sm text-emerald-950 dark:text-emerald-200">
                        الأرباح المتوقعة من هذه الفاتورة
                      </h4>
                      <p className="text-[10px] text-emerald-800 dark:text-emerald-400">
                        حساب الربحية مبني على تكلفة المنتجات وقت البيع
                      </p>
                    </div>
                  </div>

                  <span className="text-xs font-black bg-emerald-200 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200 px-2.5 py-1 rounded-full font-mono">
                    هامش: {liveMarginPct.toFixed(1)}%
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="p-2 bg-white/80 dark:bg-slate-900/80 rounded-xl border border-emerald-200 dark:border-emerald-800">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block">إجمالي البيع:</span>
                    <span className="font-black font-mono text-slate-900 dark:text-white">
                      {formatMoney(finalTotal, invoiceCurrency)} {invoiceCurrency}
                    </span>
                    {isFixedUSD && (
                      <span className="text-[10px] text-slate-400 font-mono block">(${liveSaleUSD.toFixed(1)})</span>
                    )}
                  </div>

                  <div className="p-2 bg-white/80 dark:bg-slate-900/80 rounded-xl border border-emerald-200 dark:border-emerald-800">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block">تكلفة البضاعة:</span>
                    <span className="font-black font-mono text-amber-700 dark:text-amber-400">
                      {formatMoney(liveTotalCost, invoiceCurrency)} {invoiceCurrency}
                    </span>
                    {isFixedUSD && (
                      <span className="text-[10px] text-slate-400 font-mono block">(${liveTotalCostUSD.toFixed(1)})</span>
                    )}
                  </div>

                  <div className="p-2 bg-white/80 dark:bg-slate-900/80 rounded-xl border border-emerald-200 dark:border-emerald-800">
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 block">الربح المتوقع:</span>
                    <span className={`font-black font-mono text-sm ${liveProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
                      {liveProfit > 0 ? '+' : ''}{formatMoney(liveProfit, invoiceCurrency)} {invoiceCurrency}
                    </span>
                    {isFixedUSD && (
                      <span className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono block font-bold">
                        (+${liveProfitUSD.toFixed(1)})
                      </span>
                    )}
                  </div>
                </div>

                <p className="text-[10px] text-emerald-800 dark:text-emerald-400 text-center leading-relaxed font-semibold">
                  * هذا القسم للمستخدم والإدارة فقط، ولا يظهر للعميل في الإيصال الحراري أو ملف الـ PDF.
                </p>
              </div>
            );
          })()}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات الفاتورة (اختياري)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: تسليم سيارة رقم 2، دفعة مع السائق..."
              className="w-full h-10 px-3 glass-input rounded-xl text-xs"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 btn-neon-primary disabled:opacity-60 disabled:cursor-not-allowed rounded-2xl transition active:scale-95 text-base font-display cursor-pointer"
            >
              {isSubmitting
                ? 'جاري الحفظ والتوثيق...'
                : editingInvoice
                ? 'حفظ تعديلات الفاتورة والمخزون'
                : 'حفظ الفاتورة وعرض الإيصال / PDF'}
            </button>
          </div>
        </form>
      </Modal>

      {/* View & Print Receipt Modal */}
      {viewingReceiptInvoice && (
        <Modal
          isOpen={!!viewingReceiptInvoice}
          onClose={() => {
            setViewingReceiptInvoice(null);
            setReceiptPostSaveMode(null);
          }}
          title={`فاتورة: ${viewingReceiptInvoice.invoiceNumber}`}
          subtitle="معاينة الإيصال والطباعة الحرارية أو الحفظ بصيغة PDF"
          maxWidth="md"
        >
          <ThermalReceipt
            invoice={viewingReceiptInvoice}
            settings={settings}
            postSaveMode={receiptPostSaveMode}
            onClose={() => {
              setViewingReceiptInvoice(null);
              setReceiptPostSaveMode(null);
            }}
          />
        </Modal>
      )}

      {/* Customer Smart Picker Modal */}
      <SmartPickerModal<Customer>
        isOpen={isCustomerPickerOpen}
        onClose={() => setIsCustomerPickerOpen(false)}
        title="اختر العميل أو المحل التجاري"
        placeholder="🔍 اكتب اسم العميل، اسم المحل، الهاتف، أو العنوان..."
        items={customers}
        selectedId={selectedCustomerId}
        getItemId={(c) => c.id}
        getItemTitle={(c) => c.name}
        getItemSubtitle={(c) => {
          const parts = [];
          if (c.shopName) parts.push(`المحل: ${c.shopName}`);
          if (c.phone) parts.push(`هاتف: ${c.phone}`);
          if (c.address) parts.push(c.address);
          return parts.join(' • ');
        }}
        getItemBadge={(c) => {
          const badgeText = formatDualDebtSummary(c.id);
          if (badgeText) {
            return {
              text: badgeText,
              color: badgeText.startsWith('رصيد دائن') ? 'blue' : 'amber',
            };
          }
          return { text: 'خالص', color: 'emerald' };
        }}
        getSearchTerms={(c) => [c.name, c.shopName || '', c.phone || '', c.address || '']}
        onSelect={(c) => {
          setSelectedCustomerId(c.id);
          setCustomToOldUSD(0);
          setCustomToOldSYP(0);
          setCustomToCurrent(0);
          setIsCustomerPickerOpen(false);
        }}
      />

      {/* Product Smart Picker Modal */}
      <SmartPickerModal<Product>
        isOpen={isProductPickerOpen}
        onClose={() => setIsProductPickerOpen(false)}
        title="اختر المنتج الغذائي"
        placeholder="🔍 اكتب اسم المنتج الغذائي أو الوحدة للبحث الفوري..."
        items={products.filter((p) => !p.isArchived)}
        selectedId={selectedProductId}
        getItemId={(p) => p.id}
        getItemTitle={(p) => p.name}
        getItemSubtitle={(p) => {
          const ppc = p.piecesPerCarton || 1;
          const cInStock = Math.floor(p.totalPiecesInStock / ppc);
          const pInStock = p.totalPiecesInStock % ppc;
          const isUSD = p.costCurrency === 'USD';
          const cCostUSD = isUSD ? p.purchaseCost : (rate > 0 ? p.purchaseCost / rate : 0);
          const cCostSYP = isUSD ? p.purchaseCost * rate : p.purchaseCost;
          return `المتوفر: ${cInStock} ${p.unit || 'كرتونة'}${pInStock > 0 ? ` و ${pInStock} ق` : ''} • التكلفة عليك: $${cCostUSD.toFixed(2)} (${Math.round(cCostSYP).toLocaleString('en-US')} ل.س)`;
        }}
        getItemBadge={(p) => {
          if (p.totalPiecesInStock <= 0) {
            return { text: 'نفد من المخزون', color: 'slate' };
          }
          const ppc = p.piecesPerCarton || 1;
          const cInStock = Math.floor(p.totalPiecesInStock / ppc);
          if (cInStock < 5) {
            return { text: 'كمية منخفضة', color: 'amber' };
          }
          return { text: `${cInStock} ${p.unit || 'كرتونة'}`, color: 'blue' };
        }}
        getSearchTerms={(p) => [p.name, p.unit || '', p.barcode || '']}
        onSelect={(p) => {
          handleProductSelectChange(p.id);
          setIsProductPickerOpen(false);
        }}
      />

      {/* Confirm Delete Invoice Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteInvoiceTarget}
        onClose={() => setDeleteInvoiceTarget(null)}
        onConfirm={async () => {
          if (deleteInvoiceTarget) {
            try {
              setListError(null);
              await onDeleteInvoice(deleteInvoiceTarget.id);
              setDeleteInvoiceTarget(null);
            } catch (err: any) {
              setListError(err?.message || 'حدث خطأ أثناء حذف الفاتورة واسترجاع المخزون');
              setDeleteInvoiceTarget(null);
            }
          }
        }}
        title="حذف وإلغاء فاتورة البيع"
        description={`هل أنت متأكد من إلغاء وحذف الفاتورة رقم (${deleteInvoiceTarget?.invoiceNumber}) للعميل (${deleteInvoiceTarget?.customerName})؟ سيتم تلقائياً إرجاع جميع المواد المباعة إلى المخزون وتصحيح رصيد العميل والصندوق.`}
        confirmText="نعم، احذف الفاتورة واسترجع المخزون"
      />

      {/* Sales Return Modal */}
      <SalesReturnModal
        isOpen={!!salesReturnTarget}
        onClose={() => setSalesReturnTarget(null)}
        invoice={salesReturnTarget}
        settings={settings}
        onSuccess={() => {
          onDataReload?.();
        }}
      />

      {/* Item Exchange Modal */}
      <ItemExchangeModal
        isOpen={!!exchangeTarget}
        onClose={() => setExchangeTarget(null)}
        invoice={exchangeTarget}
        products={products}
        settings={settings}
        onSuccess={() => {
          onDataReload?.();
        }}
      />
    </div>
  );
};
