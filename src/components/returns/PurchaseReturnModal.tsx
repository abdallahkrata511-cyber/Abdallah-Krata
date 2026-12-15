import React, { useState, useEffect, useMemo } from 'react';
import {
  RotateCcw,
  AlertCircle,
  CheckCircle2,
  Coins,
  Wallet,
  CreditCard,
  PackageMinus,
} from 'lucide-react';
import {
  PurchaseInvoice,
  AppSettings,
  PurchaseReturn,
  ReturnSettlementMethod,
  Currency,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { Modal } from '../common/Modal';
import { NumberInput } from '../common/NumberInput';

interface PurchaseReturnModalProps {
  isOpen: boolean;
  onClose: () => void;
  purchase: PurchaseInvoice | null;
  settings: AppSettings;
  onSuccess: (purchaseReturn: PurchaseReturn) => void;
}

interface PurchaseReturnRowState {
  itemIndex: number;
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  purchasedPieces: number;
  alreadyReturnedPieces: number;
  remainingFromInvoice: number;
  warehouseStockPieces: number;
  maxReturnablePieces: number;
  effectiveCostPerCarton: number;
  currency: Currency;
  cartons: number;
  pieces: number;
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

export const PurchaseReturnModal: React.FC<PurchaseReturnModalProps> = ({
  isOpen,
  onClose,
  purchase,
  settings,
  onSuccess,
}) => {
  const [rows, setRows] = useState<PurchaseReturnRowState[]>([]);
  const [settlementMethod, setSettlementMethod] = useState<ReturnSettlementMethod>('reduce_debt');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const supplierDual = useMemo(() => {
    if (!purchase?.supplierId) return { syp: 0, usd: 0 };
    return LocalDatabase.getSupplierDualBalance(purchase.supplierId);
  }, [purchase?.supplierId, isOpen]);

  useEffect(() => {
    if (isOpen && purchase) {
      const returnable = LocalDatabase.getPurchaseReturnableQuantities(purchase.id);
      setRows(
        returnable.map((r) => ({
          itemIndex: r.itemIndex,
          productId: r.productId,
          productName: r.productName,
          unit: r.unit,
          piecesPerCarton: r.piecesPerCarton,
          purchasedPieces: r.purchasedPieces,
          alreadyReturnedPieces: r.alreadyReturnedPieces,
          remainingFromInvoice: r.remainingFromInvoice,
          warehouseStockPieces: r.warehouseStockPieces,
          maxReturnablePieces: r.maxReturnablePieces,
          effectiveCostPerCarton: r.effectiveCostPerCarton,
          currency: r.currency,
          cartons: 0,
          pieces: 0,
        }))
      );
      const dual = LocalDatabase.getSupplierDualBalance(purchase.supplierId);
      setSettlementMethod(dual.syp > 0.5 || dual.usd > 0.005 ? 'reduce_debt' : 'cash_refund');
      setReason('');
      setNotes('');
      setError(null);
      setIsSubmitting(false);
    }
  }, [isOpen, purchase?.id]);

  const summary = useMemo(() => {
    let totalSYP = 0;
    let totalUSD = 0;
    let totalPieces = 0;
    let hasExceeded = false;

    const computedRows = rows.map((row) => {
      const ppc = Math.max(1, row.piecesPerCarton);
      const reqPieces = Math.max(0, Math.round(row.cartons * ppc + row.pieces));
      const exceeded = reqPieces > row.maxReturnablePieces;
      if (exceeded) hasExceeded = true;

      const rawTotal = (reqPieces / ppc) * row.effectiveCostPerCarton;
      const lineTotal =
        row.currency === 'USD' ? Number(rawTotal.toFixed(2)) : Math.round(rawTotal);

      if (reqPieces > 0) {
        totalPieces += reqPieces;
        if (row.currency === 'USD') totalUSD += lineTotal;
        else totalSYP += lineTotal;
      }

      return { ...row, reqPieces, exceeded, lineTotal };
    });

    const rate = purchase?.invoiceExchangeRate || settings.exchangeRate || 15000;
    totalSYP = Math.round(totalSYP);
    totalUSD = Number(totalUSD.toFixed(2));
    const equivUSD = Number((totalUSD + (rate > 0 ? totalSYP / rate : 0)).toFixed(2));

    return {
      computedRows,
      totalSYP,
      totalUSD,
      equivUSD,
      totalPieces,
      hasExceeded,
    };
  }, [rows, purchase?.invoiceExchangeRate, settings.exchangeRate]);

  const updateRow = (itemIndex: number, patch: Partial<PurchaseReturnRowState>) => {
    setRows((prev) =>
      prev.map((r) => (r.itemIndex === itemIndex ? { ...r, ...patch } : r))
    );
  };

  const handleFillMaxRow = (row: PurchaseReturnRowState) => {
    const ppc = Math.max(1, row.piecesPerCarton);
    updateRow(row.itemIndex, {
      cartons: Math.floor(row.maxReturnablePieces / ppc),
      pieces: row.maxReturnablePieces % ppc,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purchase || isSubmitting) return;

    const chosen = summary.computedRows.filter((r) => r.reqPieces > 0);
    if (chosen.length === 0) {
      setError('يرجى إدخال كمية المرتجع لصنف واحد على الأقل.');
      return;
    }
    if (summary.hasExceeded) {
      setError('الكمية المطلوبة تتجاوز الحد الأقصى المتاح في الفاتورة أو المستودع.');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      const created = await LocalDatabase.createPurchaseReturnVerified({
        purchaseInvoiceId: purchase.id,
        items: chosen.map((r) => ({
          itemIndex: r.itemIndex,
          productId: r.productId,
          cartons: r.cartons,
          pieces: r.pieces,
          totalPieces: r.reqPieces,
        })),
        settlementMethod,
        reason: reason.trim() || undefined,
        notes: notes.trim() || undefined,
      });
      onSuccess(created);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'حدث خطأ أثناء تنفيذ مرتجع المورد.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!purchase) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`مرتجع مشتريات للمورد — ${purchase.invoiceNumber}`}
      subtitle={`المورد: ${purchase.supplierName}${purchase.supplierCompany ? ` (${purchase.supplierCompany})` : ''}`}
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 font-display">
        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-bold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Supplier Balance Info */}
        <div className="glass-subcard p-3 rounded-2xl grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
          <div>
            <span className="text-slate-400 block text-[11px]">دين المورد بالليرة</span>
            <span className="font-mono font-black text-slate-900 dark:text-white tabular-nums">
              {Math.round(supplierDual.syp).toLocaleString('en-US')} ل.س
            </span>
          </div>
          <div>
            <span className="text-slate-400 block text-[11px]">دين المورد بالدولار</span>
            <span className="font-mono font-black text-cyan-400 tabular-nums">
              ${Number(supplierDual.usd.toFixed(2)).toLocaleString('en-US')}
            </span>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="text-slate-400 block text-[11px]">صرف الفاتورة</span>
            <span className="font-mono font-bold text-slate-300 tabular-nums">
              1$ = {(purchase.invoiceExchangeRate || settings.exchangeRate || 15000).toLocaleString('en-US')} ل.س
            </span>
          </div>
        </div>

        {/* Returnable Items */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-cyan-300">
            <span className="flex items-center gap-1.5">
              <PackageMinus className="w-4 h-4" />
              <span>الأصناف القابلة للإرجاع من الفاتورة والمخزون</span>
            </span>
            <span className="text-[11px] text-slate-400">يُخصم من رصيد المستودع فوراً</span>
          </div>

          {summary.computedRows.map((row) => {
            const ppc = Math.max(1, row.piecesPerCarton);
            const disabled = row.maxReturnablePieces <= 0;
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
                    <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap gap-2">
                      <span>
                        المشترى: <strong className="font-mono">{formatPieces(row.purchasedPieces, ppc, row.unit)}</strong>
                      </span>
                      <span>
                        • المتوفر بالمستودع: <strong className="font-mono text-cyan-400">{formatPieces(row.warehouseStockPieces, ppc, row.unit)}</strong>
                      </span>
                      {row.alreadyReturnedPieces > 0 && (
                        <span className="text-amber-400">
                          • مُرجع مسبقاً: <strong className="font-mono">{row.alreadyReturnedPieces} ق</strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="text-left shrink-0">
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25 font-mono">
                      الحد الأقصى: {formatPieces(row.maxReturnablePieces, ppc, row.unit)}
                    </span>
                    <div className="text-[11px] text-slate-400 font-mono mt-1 tabular-nums">
                      التكلفة: {formatCurr(row.effectiveCostPerCarton, row.currency)} / {row.unit}
                    </div>
                  </div>
                </div>

                {!disabled ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 items-end">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 mb-1">
                          كراتين مرتجعة ({row.unit})
                        </label>
                        <NumberInput
                          value={row.cartons}
                          onChange={(val) => updateRow(row.itemIndex, { cartons: Math.max(0, Math.round(val)) })}
                          min={0}
                          max={Math.floor(row.maxReturnablePieces / ppc)}
                          showStepper
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-400 mb-1">
                          قطع مفردة إضافية
                        </label>
                        <NumberInput
                          value={row.pieces}
                          onChange={(val) => updateRow(row.itemIndex, { pieces: Math.max(0, Math.round(val)) })}
                          min={0}
                          max={row.maxReturnablePieces}
                          showStepper
                        />
                      </div>

                      <div className="col-span-2 sm:col-span-1 flex items-center justify-between sm:justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleFillMaxRow(row)}
                          className="btn-glass-secondary px-3 py-2.5 rounded-xl text-[11px] font-bold cursor-pointer"
                        >
                          الحد الأقصى المتاح
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-200/70 dark:border-slate-800 text-xs font-mono tabular-nums">
                      <span className="font-sans text-[11px] text-slate-400">
                        {row.warehouseStockPieces < row.remainingFromInvoice
                          ? 'مقيد بالرصيد الفعلي المتبقي في المستودع'
                          : 'متاح للإرجاع من هذه الفاتورة'}
                      </span>
                      {row.exceeded ? (
                        <span className="text-rose-400 font-bold">
                          الكمية تتجاوز الحد المسموح ({row.maxReturnablePieces} ق)
                        </span>
                      ) : (
                        <span className={row.reqPieces > 0 ? 'text-cyan-400 font-black' : 'text-slate-400'}>
                          قيمة المرتجع: {formatCurr(row.lineTotal, row.currency)}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="text-xs font-bold text-slate-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-slate-500" />
                    <span>
                      {row.remainingFromInvoice <= 0
                        ? 'تم إرجاع كامل كمية هذا الصنف مسبقاً'
                        : 'المخزون الحالي بالمستودع صفر (تم بيع الكمية)'}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Settlement Method */}
        <div className="glass-subcard p-3.5 rounded-2xl space-y-2.5">
          <label className="block text-xs font-black text-slate-800 dark:text-cyan-300">
            طريقة تسوية المرتجع مع المورد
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
                  تخفيض من دين المورد
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  يُخصم من مستحقات المورد لكل عملة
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
                  استرداد نقدي للصندوق
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  استلام المبلغ نقداً وإضافته للصندوق
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSettlementMethod('credit')}
              className={`p-3 rounded-xl border text-right transition cursor-pointer flex items-start gap-2 ${
                settlementMethod === 'credit'
                  ? 'bg-sky-500/15 border-sky-400/60 text-sky-200'
                  : 'glass-card border-slate-200 dark:border-slate-800 text-slate-400'
              }`}
            >
              <CreditCard className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-black text-slate-900 dark:text-white">
                  رصيد دائن لنا عند المورد
                </div>
                <div className="text-[10px] text-slate-400 mt-0.5">
                  يُسجل كرصيد دائن يُخصم مستقبلاً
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
              placeholder="مثال: تلف شحن، قرب انتهاء صلاحية..."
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
              إجمالي القطع المرتجعة للمورد:{' '}
              <strong className="font-mono text-white">{summary.totalPieces}</strong> قطعة
            </div>
            <div className="text-sm font-black text-cyan-400 font-mono tabular-nums flex flex-wrap gap-2">
              {summary.totalUSD > 0 && <span>${summary.totalUSD.toLocaleString('en-US')} USD</span>}
              {summary.totalSYP > 0 && <span>{summary.totalSYP.toLocaleString('en-US')} ل.س</span>}
              {summary.totalUSD === 0 && summary.totalSYP === 0 && <span>0</span>}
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
              disabled={isSubmitting || summary.totalPieces <= 0 || summary.hasExceeded}
              className="btn-neon-primary px-5 py-2.5 rounded-xl text-xs font-black disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSubmitting ? 'جاري التوثيق...' : 'تأكيد مرتجع المورد'}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
