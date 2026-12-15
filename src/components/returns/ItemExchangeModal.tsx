import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeftRight,
  PackageCheck,
  PackageX,
  AlertCircle,
  Scale,
  Wallet,
  Coins,
  CreditCard,
  CheckCircle2,
} from 'lucide-react';
import {
  Invoice,
  Product,
  AppSettings,
  ItemExchange,
  ExchangeDifferenceSettlement,
  Currency,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { Modal } from '../common/Modal';
import { NumberInput } from '../common/NumberInput';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SmartPickerTrigger } from '../common/SmartPickerTrigger';

interface ItemExchangeModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoice: Invoice | null;
  products: Product[];
  settings: AppSettings;
  onSuccess: (exchange: ItemExchange) => void;
}

const formatCurr = (val: number, curr: Currency): string => {
  if (curr === 'USD') {
    const rounded = Math.round(val * 100) / 100;
    return `$${rounded.toLocaleString('en-US', {
      minimumFractionDigits: rounded === Math.round(rounded) ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `${Math.round(val).toLocaleString('en-US')} ل.س`;
};

const formatPieces = (totalPieces: number, ppc: number, unit: string): string => {
  const safePpc = Math.max(1, ppc);
  const c = Math.floor(totalPieces / safePpc);
  const p = totalPieces % safePpc;
  const parts: string[] = [];
  if (c > 0) parts.push(`${c} ${unit}`);
  if (p > 0 || parts.length === 0) parts.push(`${p} قطعة`);
  return parts.join(' و ');
};

export const ItemExchangeModal: React.FC<ItemExchangeModalProps> = ({
  isOpen,
  onClose,
  invoice,
  products,
  settings,
  onSuccess,
}) => {
  const [selectedItemIndex, setSelectedItemIndex] = useState<number>(0);
  const [returnedCartons, setReturnedCartons] = useState<number>(0);
  const [returnedPieces, setReturnedPieces] = useState<number>(0);
  const [returnedIsResalable, setReturnedIsResalable] = useState<boolean>(true);

  const [replacementProductId, setReplacementProductId] = useState<string>('');
  const [replacementCartons, setReplacementCartons] = useState<number>(1);
  const [replacementPieces, setReplacementPieces] = useState<number>(0);
  const [replacementUnitPrice, setReplacementUnitPrice] = useState<number>(0);
  const [isProductPickerOpen, setIsProductPickerOpen] = useState<boolean>(false);

  const [settlementMethod, setSettlementMethod] =
    useState<ExchangeDifferenceSettlement>('settled');
  const [notes, setNotes] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const isFixedUSD = Boolean(invoice?.isFixedUSD && invoice?.fixedUSDAmount);
  const effectiveCurrency: Currency = isFixedUSD
    ? 'USD'
    : invoice?.currency || settings.baseCurrency;
  const rate =
    invoice?.isFixedUSD && invoice?.fixedExchangeRate
      ? invoice.fixedExchangeRate
      : invoice?.exchangeRate || settings.exchangeRate || 15000;

  const returnableItems = useMemo(() => {
    if (!isOpen || !invoice) return [];
    return LocalDatabase.getInvoiceReturnableQuantities(invoice.id);
  }, [isOpen, invoice?.id]);

  useEffect(() => {
    if (isOpen && invoice) {
      const list = LocalDatabase.getInvoiceReturnableQuantities(invoice.id);
      const firstAvail = list.find((r) => r.remainingReturnablePieces > 0) || list[0];
      setSelectedItemIndex(firstAvail ? firstAvail.itemIndex : 0);
      if (firstAvail && firstAvail.remainingReturnablePieces > 0) {
        const ppc = Math.max(1, firstAvail.piecesPerCarton);
        if (firstAvail.remainingReturnablePieces >= ppc) {
          setReturnedCartons(1);
          setReturnedPieces(0);
        } else {
          setReturnedCartons(0);
          setReturnedPieces(firstAvail.remainingReturnablePieces);
        }
      } else {
        setReturnedCartons(0);
        setReturnedPieces(0);
      }
      setReturnedIsResalable(true);
      setReplacementProductId('');
      setReplacementCartons(1);
      setReplacementPieces(0);
      setReplacementUnitPrice(0);
      setSettlementMethod('settled');
      setNotes('');
      setError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, invoice?.id]);

  const activeReturnMeta = useMemo(
    () => returnableItems.find((r) => r.itemIndex === selectedItemIndex) || returnableItems[0],
    [returnableItems, selectedItemIndex]
  );

  const replacementProduct = useMemo(
    () => products.find((p) => p.id === replacementProductId),
    [products, replacementProductId]
  );

  const handleSelectReplacementProduct = (prod: Product) => {
    setReplacementProductId(prod.id);
    const defaultPrice = prod.defaultSellingPrice || prod.sellingPrice;
    const defaultCurr =
      prod.defaultSellingPriceCurrency || prod.sellingPriceCurrency || prod.costCurrency;

    let converted = 0;
    if (defaultPrice && defaultPrice > 0) {
      if (defaultCurr === effectiveCurrency) converted = defaultPrice;
      else if (defaultCurr === 'USD' && effectiveCurrency === 'SYP')
        converted = Math.round(defaultPrice * rate);
      else if (defaultCurr === 'SYP' && effectiveCurrency === 'USD')
        converted = Number((defaultPrice / (rate || 1)).toFixed(2));
    } else {
      const cost = prod.purchaseCost || 0;
      if (prod.costCurrency === effectiveCurrency) converted = cost;
      else if (prod.costCurrency === 'USD' && effectiveCurrency === 'SYP')
        converted = Math.round(cost * rate);
      else converted = Number((cost / (rate || 1)).toFixed(2));
    }
    setReplacementUnitPrice(converted);
    setReplacementCartons(prod.totalPiecesInStock >= (prod.piecesPerCarton || 1) ? 1 : 0);
    setReplacementPieces(
      prod.totalPiecesInStock >= (prod.piecesPerCarton || 1) ? 0 : prod.totalPiecesInStock
    );
    setIsProductPickerOpen(false);
  };

  const calc = useMemo(() => {
    const retPpc = Math.max(1, activeReturnMeta?.piecesPerCarton || 1);
    const retTotalPieces = Math.max(0, Math.round(returnedCartons * retPpc + returnedPieces));
    const retMax = activeReturnMeta?.remainingReturnablePieces || 0;
    const retExceeded = retTotalPieces > retMax;
    const retPrice = activeReturnMeta?.effectiveUnitPrice || 0;
    const retAmountRaw = (retTotalPieces / retPpc) * retPrice;
    const returnedTotalAmount =
      effectiveCurrency === 'USD' ? Number(retAmountRaw.toFixed(2)) : Math.round(retAmountRaw);

    const repPpc = Math.max(1, replacementProduct?.piecesPerCarton || 1);
    const repTotalPieces = Math.max(0, Math.round(replacementCartons * repPpc + replacementPieces));
    const repMax = replacementProduct?.totalPiecesInStock || 0;
    const repExceeded = Boolean(replacementProduct && repTotalPieces > repMax);
    const repAmountRaw = (repTotalPieces / repPpc) * Math.max(0, replacementUnitPrice);
    const replacementTotalAmount =
      effectiveCurrency === 'USD' ? Number(repAmountRaw.toFixed(2)) : Math.round(repAmountRaw);

    const diffRaw = replacementTotalAmount - returnedTotalAmount;
    const netDifference =
      effectiveCurrency === 'USD' ? Number(diffRaw.toFixed(2)) : Math.round(diffRaw);
    const threshold = effectiveCurrency === 'USD' ? 0.005 : 0.5;
    const direction: 'settled' | 'customer_owes' | 'center_owes' =
      Math.abs(netDifference) <= threshold
        ? 'settled'
        : netDifference > 0
        ? 'customer_owes'
        : 'center_owes';

    return {
      retTotalPieces,
      retExceeded,
      returnedTotalAmount,
      repTotalPieces,
      repExceeded,
      replacementTotalAmount,
      netDifference,
      direction,
    };
  }, [
    activeReturnMeta,
    returnedCartons,
    returnedPieces,
    replacementProduct,
    replacementCartons,
    replacementPieces,
    replacementUnitPrice,
    effectiveCurrency,
  ]);

  // Keep settlementMethod valid whenever direction flips
  useEffect(() => {
    if (calc.direction === 'settled') {
      setSettlementMethod('settled');
    } else if (calc.direction === 'customer_owes') {
      if (settlementMethod !== 'cash_in' && settlementMethod !== 'customer_debt') {
        setSettlementMethod('cash_in');
      }
    } else {
      if (
        settlementMethod !== 'cash_refund' &&
        settlementMethod !== 'reduce_debt' &&
        settlementMethod !== 'customer_credit'
      ) {
        setSettlementMethod(invoice?.customerId ? 'reduce_debt' : 'cash_refund');
      }
    }
  }, [calc.direction, invoice?.customerId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || !activeReturnMeta || !replacementProduct || isSubmitting) return;

    if (calc.retTotalPieces <= 0) {
      setError('يرجى تحديد كمية الصنف المرتجع للاستبدال.');
      return;
    }
    if (calc.retExceeded) {
      setError('كمية الصنف المرتجع تتجاوز المتاح في الفاتورة.');
      return;
    }
    if (calc.repTotalPieces <= 0) {
      setError('يرجى تحديد كمية الصنف البديل.');
      return;
    }
    if (calc.repExceeded) {
      setError('كمية الصنف البديل تتجاوز الرصيد المتوفر في المستودع.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const created = await LocalDatabase.createItemExchangeVerified({
        invoiceId: invoice.id,
        returnedItemIndex: activeReturnMeta.itemIndex,
        returnedProductId: activeReturnMeta.productId,
        returnedCartons,
        returnedPieces,
        returnedTotalPieces: calc.retTotalPieces,
        returnedIsResalable,
        replacementProductId: replacementProduct.id,
        replacementCartons,
        replacementPieces,
        replacementTotalPieces: calc.repTotalPieces,
        replacementUnitPrice,
        settlementMethod: calc.direction === 'settled' ? 'settled' : settlementMethod,
        notes: notes.trim() || undefined,
      });
      onSuccess(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'تعذر تنفيذ عملية استبدال الصنف.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!invoice) return null;

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={`استبدال صنف — فاتورة ${invoice.invoiceNumber}`}
        subtitle={`العميل: ${invoice.customerName} • العملة: ${effectiveCurrency}`}
        maxWidth="2xl"
      >
        <form onSubmit={handleSubmit} className="space-y-4 font-display">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 1: Returned Leg */}
          <div className="glass-card p-4 rounded-2xl border border-cyan-500/20 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-black text-cyan-300 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-md bg-cyan-500/20 text-cyan-300 flex items-center justify-center font-mono">
                  1
                </span>
                <span>الصنف المرتجع من الفاتورة</span>
              </h4>
              {activeReturnMeta && (
                <span className="text-[11px] font-mono text-slate-400">
                  المتاح: {formatPieces(activeReturnMeta.remainingReturnablePieces, activeReturnMeta.piecesPerCarton, activeReturnMeta.unit)}
                </span>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">
                اختر البند من الفاتورة
              </label>
              <select
                value={selectedItemIndex}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  setSelectedItemIndex(idx);
                  const found = returnableItems.find((r) => r.itemIndex === idx);
                  if (found) {
                    const ppc = Math.max(1, found.piecesPerCarton);
                    setReturnedCartons(found.remainingReturnablePieces >= ppc ? 1 : 0);
                    setReturnedPieces(
                      found.remainingReturnablePieces >= ppc ? 0 : found.remainingReturnablePieces
                    );
                  }
                }}
                className="w-full h-11 px-3 glass-input rounded-xl text-xs font-bold"
              >
                {returnableItems.map((r) => (
                  <option
                    key={r.itemIndex}
                    value={r.itemIndex}
                    disabled={r.remainingReturnablePieces <= 0}
                  >
                    {r.productName} — المتاح: {formatPieces(r.remainingReturnablePieces, r.piecesPerCarton, r.unit)} ({formatCurr(r.effectiveUnitPrice, effectiveCurrency)}/{r.unit})
                  </option>
                ))}
              </select>
            </div>

            {activeReturnMeta && (
              <>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">
                      كراتين مرتجعة ({activeReturnMeta.unit})
                    </label>
                    <NumberInput
                      value={returnedCartons}
                      onChange={(val) => setReturnedCartons(Math.max(0, Math.round(val)))}
                      min={0}
                      max={Math.floor(
                        activeReturnMeta.remainingReturnablePieces /
                          Math.max(1, activeReturnMeta.piecesPerCarton)
                      )}
                      showStepper
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">
                      قطع مفردة
                    </label>
                    <NumberInput
                      value={returnedPieces}
                      onChange={(val) => setReturnedPieces(Math.max(0, Math.round(val)))}
                      min={0}
                      max={activeReturnMeta.remainingReturnablePieces}
                      showStepper
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setReturnedIsResalable(true)}
                      className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        returnedIsResalable
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                          : 'bg-slate-900/50 text-slate-400 border-transparent'
                      }`}
                    >
                      <PackageCheck className="w-3.5 h-3.5" />
                      <span>صالح (يعود للمخزون)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setReturnedIsResalable(false)}
                      className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        !returnedIsResalable
                          ? 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                          : 'bg-slate-900/50 text-slate-400 border-transparent'
                      }`}
                    >
                      <PackageX className="w-3.5 h-3.5" />
                      <span>تالف (خسارة)</span>
                    </button>
                  </div>

                  <div className="text-xs font-mono font-black tabular-nums">
                    {calc.retExceeded ? (
                      <span className="text-rose-400">تجاوز المتاح من الفاتورة</span>
                    ) : (
                      <span className="text-cyan-400">
                        قيمة المرتجع: {formatCurr(calc.returnedTotalAmount, effectiveCurrency)}
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Step 2: Replacement Leg */}
          <div className="glass-card p-4 rounded-2xl border border-cyan-500/20 space-y-3">
            <h4 className="text-xs font-black text-cyan-300 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-md bg-cyan-500/20 text-cyan-300 flex items-center justify-center font-mono">
                2
              </span>
              <span>الصنف البديل المسلّم للعميل</span>
            </h4>

            <SmartPickerTrigger
              label="اختر الصنف البديل من المستودع"
              required
              placeholder="اضغط للبحث عن الصنف البديل..."
              selectedTitle={replacementProduct?.name}
              selectedSubtitle={
                replacementProduct
                  ? `المتوفر: ${formatPieces(
                      replacementProduct.totalPiecesInStock,
                      replacementProduct.piecesPerCarton || 1,
                      replacementProduct.unit || 'كرتونة'
                    )}`
                  : undefined
              }
              onClick={() => setIsProductPickerOpen(true)}
              onClear={replacementProduct ? () => setReplacementProductId('') : undefined}
            />

            {replacementProduct && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">
                      كراتين البديل ({replacementProduct.unit || 'كرتونة'})
                    </label>
                    <NumberInput
                      value={replacementCartons}
                      onChange={(val) => setReplacementCartons(Math.max(0, Math.round(val)))}
                      min={0}
                      max={Math.floor(
                        replacementProduct.totalPiecesInStock /
                          Math.max(1, replacementProduct.piecesPerCarton || 1)
                      )}
                      showStepper
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">
                      قطع مفردة
                    </label>
                    <NumberInput
                      value={replacementPieces}
                      onChange={(val) => setReplacementPieces(Math.max(0, Math.round(val)))}
                      min={0}
                      max={replacementProduct.totalPiecesInStock}
                      showStepper
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">
                      سعر الكرتونة البديلة ({effectiveCurrency})
                    </label>
                    <NumberInput
                      value={replacementUnitPrice}
                      onChange={(val) => setReplacementUnitPrice(Math.max(0, val))}
                      min={0}
                      step={effectiveCurrency === 'USD' ? 0.5 : 500}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 text-xs font-mono tabular-nums">
                  <span className="font-sans text-[11px] text-slate-400">
                    سيُخصم وفق FIFO وتُحتسب التكلفة الحقيقية تلقائياً
                  </span>
                  {calc.repExceeded ? (
                    <span className="text-rose-400 font-bold">الكمية تتجاوز رصيد المستودع</span>
                  ) : (
                    <span className="text-emerald-400 font-black">
                      قيمة البديل: {formatCurr(calc.replacementTotalAmount, effectiveCurrency)}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>

          {/* Step 3: Net Difference & Adaptive Settlement */}
          <div className="glass-subcard p-4 rounded-2xl space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-black text-white">
                <Scale className="w-4 h-4 text-cyan-400" />
                <span>فرق السعر وطريقة التسوية</span>
              </div>
              <div className="font-mono font-black text-sm tabular-nums">
                {calc.direction === 'settled' && (
                  <span className="text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>متعادل — لا يوجد فرق (0)</span>
                  </span>
                )}
                {calc.direction === 'customer_owes' && (
                  <span className="text-amber-400">
                    فرق على العميل: +{formatCurr(calc.netDifference, effectiveCurrency)}
                  </span>
                )}
                {calc.direction === 'center_owes' && (
                  <span className="text-cyan-400">
                    فرق لصالح العميل: {formatCurr(Math.abs(calc.netDifference), effectiveCurrency)}
                  </span>
                )}
              </div>
            </div>

            {calc.direction === 'customer_owes' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSettlementMethod('cash_in')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer flex items-start gap-2 ${
                    settlementMethod === 'cash_in'
                      ? 'bg-emerald-500/15 border-emerald-400/60'
                      : 'glass-card border-slate-800 text-slate-400'
                  }`}
                >
                  <Wallet className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black text-white">استلام الفرق نقداً بالصندوق</div>
                    <div className="text-[10px] text-slate-400">يُضاف المبلغ الفارق لصندوق النقد</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={!invoice.customerId}
                  onClick={() => setSettlementMethod('customer_debt')}
                  className={`p-3 rounded-xl border text-right transition flex items-start gap-2 ${
                    !invoice.customerId ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    settlementMethod === 'customer_debt'
                      ? 'bg-amber-500/15 border-amber-400/60'
                      : 'glass-card border-slate-800 text-slate-400'
                  }`}
                >
                  <Coins className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black text-white">إضافة الفرق على دين العميل</div>
                    <div className="text-[10px] text-slate-400">يُقيد كذمة إضافية على الزبون</div>
                  </div>
                </button>
              </div>
            )}

            {calc.direction === 'center_owes' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => setSettlementMethod('cash_refund')}
                  className={`p-3 rounded-xl border text-right transition cursor-pointer flex items-start gap-2 ${
                    settlementMethod === 'cash_refund'
                      ? 'bg-emerald-500/15 border-emerald-400/60'
                      : 'glass-card border-slate-800 text-slate-400'
                  }`}
                >
                  <Wallet className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black text-white">رد الفرق نقداً</div>
                    <div className="text-[10px] text-slate-400">يخرج من الصندوق</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={!invoice.customerId}
                  onClick={() => setSettlementMethod('reduce_debt')}
                  className={`p-3 rounded-xl border text-right transition flex items-start gap-2 ${
                    !invoice.customerId ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    settlementMethod === 'reduce_debt'
                      ? 'bg-cyan-500/15 border-cyan-400/60'
                      : 'glass-card border-slate-800 text-slate-400'
                  }`}
                >
                  <Coins className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black text-white">خصم من دين العميل</div>
                    <div className="text-[10px] text-slate-400">تخفيض رصيده والفائض دائن</div>
                  </div>
                </button>
                <button
                  type="button"
                  disabled={!invoice.customerId}
                  onClick={() => setSettlementMethod('customer_credit')}
                  className={`p-3 rounded-xl border text-right transition flex items-start gap-2 ${
                    !invoice.customerId ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
                  } ${
                    settlementMethod === 'customer_credit'
                      ? 'bg-sky-500/15 border-sky-400/60'
                      : 'glass-card border-slate-800 text-slate-400'
                  }`}
                >
                  <CreditCard className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-black text-white">رصيد دائن للعميل</div>
                    <div className="text-[10px] text-slate-400">يُحفظ لفواتير لاحقة</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-400 mb-1">
              ملاحظات الاستبدال (اختياري)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: استبدال بنكهة أو حجم آخر..."
              className="w-full h-10 px-3 glass-input rounded-xl text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="btn-glass-secondary px-4 py-2.5 rounded-xl text-xs cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={
                isSubmitting ||
                !replacementProduct ||
                calc.retTotalPieces <= 0 ||
                calc.repTotalPieces <= 0 ||
                calc.retExceeded ||
                calc.repExceeded
              }
              className="btn-neon-primary px-5 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>{isSubmitting ? 'جاري التنفيذ...' : 'تنفيذ وتوثيق الاستبدال'}</span>
            </button>
          </div>
        </form>
      </Modal>

      <SmartPickerModal<Product>
        isOpen={isProductPickerOpen}
        onClose={() => setIsProductPickerOpen(false)}
        title="اختر الصنف البديل من المستودع"
        placeholder="ابحث عن الصنف البديل..."
        items={products.filter((p) => !p.isArchived && p.totalPiecesInStock > 0)}
        selectedId={replacementProductId}
        getItemId={(p) => p.id}
        getItemTitle={(p) => p.name}
        getItemSubtitle={(p) =>
          `المتوفر: ${formatPieces(
            p.totalPiecesInStock,
            p.piecesPerCarton || 1,
            p.unit || 'كرتونة'
          )}`
        }
        getItemBadge={(p) => {
          const c = Math.floor(p.totalPiecesInStock / Math.max(1, p.piecesPerCarton || 1));
          return { text: `${c} ${p.unit || 'كرتونة'}`, color: 'emerald' };
        }}
        getSearchTerms={(p) => [p.name, p.unit || '', p.barcode || '']}
        onSelect={handleSelectReplacementProduct}
      />
    </>
  );
};
