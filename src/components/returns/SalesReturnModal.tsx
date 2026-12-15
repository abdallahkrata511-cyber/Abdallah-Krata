import React, { useState, useEffect, useMemo } from 'react';
import {
  RotateCcw,
  PackageCheck,
  PackageX,
  AlertCircle,
  CheckCircle2,
  Coins,
  Wallet,
  CreditCard,
} from 'lucide-react';
import {
  Invoice,
  AppSettings,
  SalesReturn,
  ReturnSettlementMethod,
  Currency,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { Modal } from '../common/Modal';
import { NumberInput } from '../common/NumberInput';

interface SalesReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoice: Invoice | null;
  settings: AppSettings;
  onSuccess: (salesReturn: SalesReturn) => void;
}

interface ReturnRowState {
  itemIndex: number;
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  soldPieces: number;
  alreadyReturnedPieces: number;
  remainingReturnablePieces: number;
  effectiveUnitPrice: number;
  effectiveCurrency: Currency;
  cartons: number;
  pieces: number;
  isResalable: boolean;
}

const formatCurrencyValue = (val: number, curr: Currency): string => {
  if (curr === 'USD') {
    const rounded = Math.round(val * 100) / 100;
    return `$${rounded.toLocaleString('en-US', {
      minimumFractionDigits: rounded === Math.round(rounded) ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `${Math.round(val).toLocaleString('en-US')} ل.س`;
};

const formatPiecesBreakdown = (totalPieces: number, ppc: number, unit: string): string => {
  const safePpc = Math.max(1, ppc);
  const c = Math.floor(totalPieces / safePpc);
  const p = totalPieces % safePpc;
  const parts: string[] = [];
  if (c > 0) parts.push(`${c} ${unit}`);
  if (p > 0 || parts.length === 0) parts.push(`${p} قطعة`);
  return parts.join(' و ');
};

export const SalesReturnModal: React.FC<SalesReturnModalProps> = ({
  isOpen,
  onClose,
  invoice,
  settings,
  onSuccess,
}) => {
  const [rows, setRows] = useState<ReturnRowState[]>([]);
  const [settlementMethod, setSettlementMethod] = useState<ReturnSettlementMethod>('reduce_debt');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isFixedUSD = Boolean(invoice?.isFixedUSD && invoice?.fixedUSDAmount);
  const effectiveCurrency: Currency = isFixedUSD ? 'USD' : invoice?.currency || settings.baseCurrency;

  const customerDual = useMemo(() => {
    if (!invoice?.customerId) return { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };
    return LocalDatabase.getCustomerDualBalance(invoice.customerId);
  }, [invoice?.customerId, isOpen]);

  const customerDebtInCurr =
    effectiveCurrency === 'USD' ? Math.max(0, customerDual.usd) : Math.max(0, customerDual.syp);

  useEffect(() => {
    if (isOpen && invoice) {
      const returnable = LocalDatabase.getInvoiceReturnableQuantities(invoice.id);
      setRows(
        returnable.map((r) => ({
          itemIndex: r.itemIndex,
          productId: r.productId,
          productName: r.productName,
          unit: r.unit,
          piecesPerCarton: r.piecesPerCarton,
          soldPieces: r.soldPieces,
          alreadyReturnedPieces: r.alreadyReturnedPieces,
          remainingReturnablePieces: r.remainingReturnablePieces,
          effectiveUnitPrice: r.effectiveUnitPrice,
          effectiveCurrency: r.effectiveCurrency,
          cartons: 0,
          pieces: 0,
          isResalable: true,
        }))
      );
      const curr: Currency =
        invoice.isFixedUSD && invoice.fixedUSDAmount ? 'USD' : invoice.currency;
      const dual = invoice.customerId
        ? LocalDatabase.getCustomerDualBalance(invoice.customerId)
        : { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };
      const debt = curr === 'USD' ? dual.usd : dual.syp;
      setSettlementMethod(debt > 0.01 ? 'reduce_debt' : 'cash_refund');
      setReason('');
      setNotes('');
      setError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, invoice?.id]);

  const selectedSummary = useMemo(() => {
    let totalReturn = 0;
    let totalPiecesCount = 0;
    let resalablePieces = 0;
    let damagedPieces = 0;
    let hasExceeded = false;

    const computedRows = rows.map((row) => {
      const ppc = Math.max(1, row.piecesPerCarton);
      const reqPieces = Math.max(0, Math.round(row.cartons * ppc + row.pieces));
      const exceeded = reqPieces > row.remainingReturnablePieces;
      if (exceeded) hasExceeded = true;

      const lineValRaw = (reqPieces / ppc) * row.effectiveUnitPrice;
      const lineVal =
        effectiveCurrency === 'USD'
          ? Number(lineValRaw.toFixed(2))
          : Math.round(lineValRaw);

      if (reqPieces > 0) {
        totalReturn += lineVal;
        totalPiecesCount += reqPieces;
        if (row.isResalable) resalablePieces += reqPieces;
        else damagedPieces += reqPieces;
      }

      return { ...row, reqPieces, exceeded, lineVal };
    });

    const normalizedTotal =
      effectiveCurrency === 'USD' ? Number(totalReturn.toFixed(2)) : Math.round(totalReturn);

    return {
      computedRows,
      totalReturn: normalizedTotal,
      totalPiecesCount,
      resalablePieces,
      damagedPieces,
      hasExceeded,
    };
  }, [rows, effectiveCurrency]);

  const updateRow = (itemIndex: number, patch: Partial<ReturnRowState>) => {
    setRows((prev) =>
      prev.map((r) => (r.itemIndex === itemIndex ? { ...r, ...patch } : r))
    );
  };

  const handleFillMaxRow = (row: ReturnRowState) => {
    const ppc = Math.max(1, row.piecesPerCarton);
    updateRow(row.itemIndex, {
      cartons: Math.floor(row.remainingReturnablePieces / ppc),
      pieces: row.remainingReturnablePieces % ppc,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invoice || isSubmitting) return;

    const chosen = selectedSummary.computedRows.filter((r) => r.reqPieces > 0);
    if (chosen.length === 0) {
      setError('يرجى إدخال كمية الإرجاع لصنف واحد على الأقل.');
      return;
    }
    if (selectedSummary.hasExceeded) {
      setError('تجاوزت الكمية المدخلة الكمية المتبقية القابلة للإرجاع من الفاتورة.');
      return;
    }
    if (settlementMethod === 'credit' && !invoice.customerId) {
      setError('لا يمكن إنشاء رصيد دائن لعميل غير مسجل.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const created = await LocalDatabase.createSalesReturnVerified({
        invoiceId: invoice.id,
        items: chosen.map((r) => ({
          itemIndex: r.itemIndex,
          productId: r.productId,
          cartons: r.cartons,
          pieces: r.pieces,
          totalPieces: r.reqPieces,
          isResalable: r.isResalable,
          unitPrice: r.effectiveUnitPrice,
        })),
        settlementMethod,
        reason: reason.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      onSuccess(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'حدث خطأ أثناء تنفيذ مرتجع المبيعات.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!invoice) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`مرتجع مبيعات — فاتورة ${invoice.invoiceNumber}`}
      subtitle={`العميل: ${invoice.customerName}${invoice.customerShop ? ` (${invoice.customerShop})` : ''} • العملة المعتمدة: ${effectiveCurrency}`}
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 font-display">
        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Invoice & Customer Info Strip */}
        <div className="glass-subcard p-3 rounded-2xl grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">إجمالي الفاتورة</span>
            <span className="font-mono font-black text-slate-900 dark:text-white tabular-nums">
              {formatCurrencyValue(
                isFixedUSD ? invoice.fixedUSDAmount || 0 : invoice.finalTotal,
                effectiveCurrency
              )}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">دين العميل الحالي ({effectiveCurrency})</span>
            <span className="font-mono font-black text-amber-400 tabular-nums">
              {formatCurrencyValue(customerDebtInCurr, effectiveCurrency)}
            </span>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="text-slate-400 block text-[11px]">تاريخ الفاتورة</span>
            <span className="font-mono font-bold text-slate-700 dark:text-slate-300">
              {new Date(invoice.date).toLocaleDateString('ar-SY')}
            </span>
          </div>
        </div>

        {/* Returnable Items List */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-cyan-300">
            <span className="flex items-center gap-1.5">
              <RotateCcw className="w-4 h-4" />
              <span>أصناف الفاتورة القابلة للإرجاع</span>
            </span>
            <span className="text-[11px] text-slate-400">حدد الكمية وحالة البضاعة</span>
          </div>

          {selectedSummary.computedRows.map((row) => {
            const disabled = row.remainingReturnablePieces <= 0;
            const ppc = Math.max(1, row.piecesPerCarton);
            return (
              <div
                key={row.itemIndex}
                className={`glass-card p-3.5 rounded-2xl border transition space-y-3 ${
                  row.exceeded
                    ? 'border-rose-500/60'
                    : row.reqPieces > 0
                    ? 'border-cyan-400/50'
                    : 'border-slate-200 dark:border-cyan-500/15'
                } ${disabled ? 'opacity-60' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="font-black text-sm text-slate-900 dark:text-white truncate">
                      {row.productName}
                    </h4>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap gap-2">
                      <span>
                        المباع: <strong className="font-mono">{formatPiecesBreakdown(row.soldPieces, ppc, row.unit)}</strong>
                      </span>
                      {row.alreadyReturnedPieces > 0 && (
                        <span className="text-amber-400">
                          • مُرجع مسبقاً: <strong className="font-mono">{row.alreadyReturnedPieces}</strong> قطعة
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25 font-mono">
                      المتاح: {formatPiecesBreakdown(row.remainingReturnablePieces, ppc, row.unit)}
                    </span>
                    <div className="text-[11px] text-slate-400 font-mono mt-1 tabular-nums">
                      السعر: {formatCurrencyValue(row.effectiveUnitPrice, effectiveCurrency)} / {row.unit}
                    </div>
                  </div>
                </div>

                {!disabled ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 items-end">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                          كراتين مرتجعة ({row.unit})
                        </label>
                        <NumberInput
                          value={row.cartons}
                          onChange={(val) => updateRow(row.itemIndex, { cartons: Math.max(0, Math.round(val)) })}
                          min={0}
                          max={Math.floor(row.remainingReturnablePieces / ppc)}
                          showStepper
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1">
                          قطع مفردة إضافية
                        </label>
                        <NumberInput
                          value={row.pieces}
                          onChange={(val) => updateRow(row.itemIndex, { pieces: Math.max(0, Math.round(val)) })}
                          min={0}
                          max={row.remainingReturnablePieces}
                          showStepper
                        />
                      </div>

                      <div className="col-span-2 sm:col-span-1 flex items-center justify-between sm:justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleFillMaxRow(row)}
                          className="btn-glass-secondary px-3 py-2.5 rounded-xl text-[11px] font-bold cursor-pointer"
                        >
                          إرجاع المتبقي كاملاً
                        </button>
                      </div>
                    </div>

                    {/* Condition toggle + Line Return Value */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateRow(row.itemIndex, { isResalable: true })}
                          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                            row.isResalable
                              ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                              : 'bg-slate-100 dark:bg-slate-900/60 text-slate-400 border-transparent'
                          }`}
                        >
                          <PackageCheck className="w-3.5 h-3.5" />
                          <span>صالح (يعود للمخزون)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => updateRow(row.itemIndex, { isResalable: false })}
                          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                            !row.isResalable
                              ? 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                              : 'bg-slate-100 dark:bg-slate-900/60 text-slate-400 border-transparent'
                          }`}
                        >
                          <PackageX className="w-3.5 h-3.5" />
                          <span>تالف / منتهي (خسارة)</span>
                        </button>
                      </div>

                      <div className="text-xs font-mono font-black tabular-nums">
                        {row.exceeded ? (
                          <span className="text-rose-400">
                            الكمية تتجاوز المتاح ({row.remainingReturnablePieces} قطعة)
                          </span>
                        ) : (
                          <span className={row.reqPieces > 0 ? 'text-cyan-400' : 'text-slate-400'}>
                            قيمة المرتجع: {formatCurrencyValue(row.lineVal, effectiveCurrency)}
                          </span>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                    <span>تم إرجاع أو استبدال كامل الكمية من هذا الصنف</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Settlement Method */}
        <div className="glass-subcard p-3.5 rounded-2xl space-y-2.5">
          <label className="block text-xs font-black text-slate-800 dark:text-cyan-300">
            طريقة تسوية قيمة المرتجع مع العميل
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setSettlementMethod('reduce_debt')}
              className={`p-3 rounded-xl border text-right transition cursor-pointer flex items-start gap-2 ${
                settlementMethod === 'reduce_debt'
                  ? 'bg-cyan-500/15 border-cyan-400/60 text-cyan-200'
                  : 'glass-card border-slate-200 dark:border-slate-800 text-slate-400'
              }`}
            >
              <Coins className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-black text-slate-900 dark:text-white">
                  تخفيض من دين العميل
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  يخصم من ذمته والفائض يتحول لرصيد دائن
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSettlementMethod('cash_refund')}
              className={`p-3 rounded-xl border text-right transition cursor-pointer flex items-start gap-2 ${
                settlementMethod === 'cash_refund'
                  ? 'bg-emerald-500/15 border-emerald-400/60 text-emerald-200'
                  : 'glass-card border-slate-200 dark:border-slate-800 text-slate-400'
              }`}
            >
              <Wallet className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-black text-slate-900 dark:text-white">
                  رد نقدي من الصندوق
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  يخرج المبلغ فوراً من الصندوق للعميل
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={!invoice.customerId}
              onClick={() => setSettlementMethod('credit')}
              className={`p-3 rounded-xl border text-right transition flex items-start gap-2 ${
                !invoice.customerId ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
              } ${
                settlementMethod === 'credit'
                  ? 'bg-sky-500/15 border-sky-400/60 text-sky-200'
                  : 'glass-card border-slate-200 dark:border-slate-800 text-slate-400'
              }`}
            >
              <CreditCard className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-black text-slate-900 dark:text-white">
                  رصيد دائن للعميل
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  يُحفظ كدفعة مقدمة لفواتيره القادمة
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Reason & Notes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              سبب الإرجاع (اختياري)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="مثال: بضاعة غير مطابقة، زيادة طلب..."
              className="w-full h-10 px-3 glass-input rounded-xl text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
              ملاحظات إضافية (اختياري)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="أي ملاحظات للتوثيق..."
              className="w-full h-10 px-3 glass-input rounded-xl text-xs"
            />
          </div>
        </div>

        {/* Summary Footer */}
        <div className="glass-panel p-4 rounded-2xl border border-cyan-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 text-xs">
            <div className="text-slate-400">
              إجمالي القطع المرتجعة:{' '}
              <strong className="font-mono text-white">{selectedSummary.totalPiecesCount}</strong>{' '}
              ({selectedSummary.resalablePieces} صالح • {selectedSummary.damagedPieces} تالف)
            </div>
            <div className="text-sm font-black text-cyan-400 font-mono tabular-nums">
              إجمالي قيمة المرتجع: {formatCurrencyValue(selectedSummary.totalReturn, effectiveCurrency)}
            </div>
          </div>

          <div className="flex items-center gap-2">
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
                selectedSummary.totalPiecesCount <= 0 ||
                selectedSummary.hasExceeded
              }
              className="btn-neon-primary px-5 py-2.5 rounded-xl text-xs font-black disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting ? 'جاري التوثيق...' : 'تأكيد وحفظ المرتجع'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
