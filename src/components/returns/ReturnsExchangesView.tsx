import React, { useState, useMemo } from 'react';
import {
  RotateCcw,
  ArrowLeftRight,
  Search,
  ShoppingBag,
  Receipt,
  Calendar,
  Eye,
  PackageCheck,
  PackageX,
  Plus,
} from 'lucide-react';
import {
  AppSettings,
  Invoice,
  PurchaseInvoice,
  Product,
  SalesReturn,
  PurchaseReturn,
  ItemExchange,
  Currency,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { ViewHeader } from '../common/ViewHeader';
import { Modal } from '../common/Modal';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SalesReturnModal } from './SalesReturnModal';
import { PurchaseReturnModal } from './PurchaseReturnModal';
import { ItemExchangeModal } from './ItemExchangeModal';

interface ReturnsExchangesViewProps {
  settings: AppSettings;
  invoices: Invoice[];
  purchaseInvoices: PurchaseInvoice[];
  products: Product[];
  onDataReload: () => void;
}

type OperationFilter = 'all' | 'sales_return' | 'purchase_return' | 'item_exchange';

type UnifiedOp =
  | { kind: 'sales_return'; date: string; id: string; data: SalesReturn }
  | { kind: 'purchase_return'; date: string; id: string; data: PurchaseReturn }
  | { kind: 'item_exchange'; date: string; id: string; data: ItemExchange };

const formatMoney = (val: number, curr: Currency): string => {
  if (curr === 'USD') {
    const rounded = Math.round(val * 100) / 100;
    return `$${rounded.toLocaleString('en-US', {
      minimumFractionDigits: rounded === Math.round(rounded) ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }
  return `${Math.round(val).toLocaleString('en-US')} ل.س`;
};

const settlementLabel = (method: string): string => {
  switch (method) {
    case 'reduce_debt':
      return 'تخفيض من الدين';
    case 'cash_refund':
      return 'رد/استرداد نقدي';
    case 'credit':
    case 'customer_credit':
      return 'رصيد دائن';
    case 'cash_in':
      return 'استلام فرق نقداً';
    case 'customer_debt':
      return 'إضافة الفرق للدين';
    case 'settled':
      return 'متعادل';
    default:
      return method;
  }
};

export const ReturnsExchangesView: React.FC<ReturnsExchangesViewProps> = ({
  settings,
  invoices,
  purchaseInvoices,
  products,
  onDataReload,
}) => {
  const [filter, setFilter] = useState<OperationFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  // Quick Launch Pickers
  const [pickerMode, setPickerMode] = useState<'sales_return' | 'item_exchange' | null>(null);
  const [isPurchasePickerOpen, setIsPurchasePickerOpen] = useState(false);

  // Active Modals
  const [activeSalesReturnInv, setActiveSalesReturnInv] = useState<Invoice | null>(null);
  const [activeExchangeInv, setActiveExchangeInv] = useState<Invoice | null>(null);
  const [activePurchaseReturnInv, setActivePurchaseReturnInv] =
    useState<PurchaseInvoice | null>(null);

  // Detail modal
  const [viewingOp, setViewingOp] = useState<UnifiedOp | null>(null);

  const salesReturns = useMemo(
    () => LocalDatabase.getSalesReturns(),
    [invoices, refreshTick]
  );
  const purchaseReturns = useMemo(
    () => LocalDatabase.getPurchaseReturns(),
    [purchaseInvoices, refreshTick]
  );
  const itemExchanges = useMemo(
    () => LocalDatabase.getItemExchanges(),
    [invoices, refreshTick]
  );

  const handleSuccessReload = () => {
    setRefreshTick((t) => t + 1);
    onDataReload();
  };

  const kpis = useMemo(() => {
    const srUSD = salesReturns.reduce((s, r) => s + (r.totalReturnUSD || 0), 0);
    const prUSD = purchaseReturns.reduce((s, r) => s + (r.totalReturnEquivalentUSD || 0), 0);
    return {
      srCount: salesReturns.length,
      srUSD: Number(srUSD.toFixed(2)),
      prCount: purchaseReturns.length,
      prUSD: Number(prUSD.toFixed(2)),
      exCount: itemExchanges.length,
    };
  }, [salesReturns, purchaseReturns, itemExchanges]);

  const unifiedList = useMemo(() => {
    const list: UnifiedOp[] = [];
    if (filter === 'all' || filter === 'sales_return') {
      for (const r of salesReturns) {
        list.push({ kind: 'sales_return', date: r.date, id: r.id, data: r });
      }
    }
    if (filter === 'all' || filter === 'purchase_return') {
      for (const r of purchaseReturns) {
        list.push({ kind: 'purchase_return', date: r.date, id: r.id, data: r });
      }
    }
    if (filter === 'all' || filter === 'item_exchange') {
      for (const e of itemExchanges) {
        list.push({ kind: 'item_exchange', date: e.date, id: e.id, data: e });
      }
    }

    const clean = searchQuery.trim().toLowerCase();
    const filtered = !clean
      ? list
      : list.filter((op) => {
          if (op.kind === 'sales_return') {
            return (
              op.data.operationNumber.toLowerCase().includes(clean) ||
              op.data.invoiceNumber.toLowerCase().includes(clean) ||
              op.data.customerName.toLowerCase().includes(clean) ||
              op.data.items.some((it) => it.productName.toLowerCase().includes(clean))
            );
          }
          if (op.kind === 'purchase_return') {
            return (
              op.data.operationNumber.toLowerCase().includes(clean) ||
              op.data.purchaseInvoiceNumber.toLowerCase().includes(clean) ||
              op.data.supplierName.toLowerCase().includes(clean) ||
              op.data.items.some((it) => it.productName.toLowerCase().includes(clean))
            );
          }
          return (
            op.data.operationNumber.toLowerCase().includes(clean) ||
            op.data.invoiceNumber.toLowerCase().includes(clean) ||
            op.data.customerName.toLowerCase().includes(clean) ||
            op.data.returnedProductName.toLowerCase().includes(clean) ||
            op.data.replacementProductName.toLowerCase().includes(clean)
          );
        });

    return filtered.sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );
  }, [filter, salesReturns, purchaseReturns, itemExchanges, searchQuery]);

  return (
    <div className="space-y-4 pb-24 font-display">
      <ViewHeader
        title="المرتجعات والاستبدال"
        subtitle="سجل مرتبط بالفواتير الأصلية لتحديث المخزون ودفعات FIFO والذمم والصندوق."
        icon={RotateCcw}
      />

      {/* 3-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass-card p-4 rounded-2xl">
          <span className="text-xs font-bold text-slate-400 block">مرتجعات المبيعات (الزبائن)</span>
          <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-lg font-black text-cyan-400">{kpis.srCount} عملية</span>
            <span className="text-xs font-bold text-slate-300">≈ ${kpis.srUSD.toLocaleString('en-US')}</span>
          </div>
        </div>

        <div className="glass-card p-4 rounded-2xl">
          <span className="text-xs font-bold text-slate-400 block">مرتجعات المشتريات (الموردون)</span>
          <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-lg font-black text-amber-400">{kpis.prCount} عملية</span>
            <span className="text-xs font-bold text-slate-300">≈ ${kpis.prUSD.toLocaleString('en-US')}</span>
          </div>
        </div>

        <div className="glass-card p-4 rounded-2xl">
          <span className="text-xs font-bold text-slate-400 block">عمليات استبدال الأصناف</span>
          <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-lg font-black text-emerald-400">{kpis.exCount} عملية</span>
            <span className="text-[11px] font-sans text-slate-400">تبديل فوري بالمخزون</span>
          </div>
        </div>
      </div>

      {/* Quick Action Triggers */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => setPickerMode('sales_return')}
          className="btn-neon-primary py-3 px-4 rounded-2xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer active:scale-98 transition"
        >
          <Plus className="w-4 h-4" />
          <span>مرتجع زبون من فاتورة بيع</span>
        </button>

        <button
          type="button"
          onClick={() => setPickerMode('item_exchange')}
          className="btn-glass-secondary py-3 px-4 rounded-2xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer border border-cyan-500/30 text-cyan-300"
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>استبدال صنف من فاتورة بيع</span>
        </button>

        <button
          type="button"
          onClick={() => setIsPurchasePickerOpen(true)}
          className="btn-glass-secondary py-3 px-4 rounded-2xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer border border-amber-500/30 text-amber-300"
        >
          <ShoppingBag className="w-4 h-4" />
          <span>مرتجع مورد من فاتورة شراء</span>
        </button>
      </div>

      {/* Filter Tabs & Search */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'all' as OperationFilter, label: 'الكل' },
            { id: 'sales_return' as OperationFilter, label: 'مرتجع زبائن' },
            { id: 'purchase_return' as OperationFilter, label: 'مرتجع موردين' },
            { id: 'item_exchange' as OperationFilter, label: 'استبدال أصناف' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                filter === tab.id ? 'btn-neon-primary' : 'btn-glass-secondary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث برقم العملية، الفاتورة، العميل، المورد، أو الصنف..."
            className="w-full h-11 pr-10 pl-4 glass-input rounded-2xl text-xs"
          />
        </div>
      </div>

      {/* Chronological Operations Log */}
      {unifiedList.length === 0 ? (
        <div className="glass-card p-8 rounded-2xl text-center text-slate-400 space-y-2">
          <RotateCcw className="w-10 h-10 mx-auto opacity-30" />
          <p className="text-sm font-bold text-slate-200">لا توجد عمليات مرتجع أو استبدال مسجلة</p>
          <p className="text-xs">استخدم الأزرار أعلاه لربط مرتجع أو استبدال بفاتورة أصلية.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {unifiedList.map((op) => {
            if (op.kind === 'sales_return') {
              const sr = op.data;
              return (
                <div
                  key={sr.id}
                  onClick={() => setViewingOp(op)}
                  className="glass-card p-4 rounded-2xl border border-cyan-500/20 hover:border-cyan-400/50 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-black px-2 py-0.5 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                        {sr.operationNumber}
                      </span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300">
                        مرتجع مبيعات
                      </span>
                      <h3 className="font-black text-sm text-white truncate">{sr.customerName}</h3>
                    </div>
                    <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1">
                        <Receipt className="w-3.5 h-3.5" />
                        <span>فاتورة {sr.invoiceNumber}</span>
                      </span>
                      <span>•</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{new Date(sr.date).toLocaleDateString('ar-SY')}</span>
                      </span>
                      <span>•</span>
                      <span className="text-cyan-300">{settlementLabel(sr.settlementMethod)}</span>
                    </div>
                    <div className="text-[11px] text-slate-300 line-clamp-1">
                      {sr.items.map((it) => `${it.productName} (${it.totalPiecesReturned} ق)`).join(' ، ')}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-left font-mono tabular-nums">
                      <div className="text-sm font-black text-cyan-400">
                        {formatMoney(sr.totalReturnAmount, sr.currency)}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {sr.items.some((it) => !it.isResalable) ? 'يتضمن تالف' : 'صالح يعود للمخزون'}
                      </div>
                    </div>
                    <Eye className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
              );
            }

            if (op.kind === 'purchase_return') {
              const pr = op.data;
              return (
                <div
                  key={pr.id}
                  onClick={() => setViewingOp(op)}
                  className="glass-card p-4 rounded-2xl border border-amber-500/20 hover:border-amber-400/50 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-black px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        {pr.operationNumber}
                      </span>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-amber-500/10 text-amber-300">
                        مرتجع للمورد
                      </span>
                      <h3 className="font-black text-sm text-white truncate">{pr.supplierName}</h3>
                    </div>
                    <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                      <span className="flex items-center gap-1">
                        <ShoppingBag className="w-3.5 h-3.5" />
                        <span>فاتورة {pr.purchaseInvoiceNumber}</span>
                      </span>
                      <span>•</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{new Date(pr.date).toLocaleDateString('ar-SY')}</span>
                      </span>
                      <span>•</span>
                      <span className="text-amber-300">{settlementLabel(pr.settlementMethod)}</span>
                    </div>
                    <div className="text-[11px] text-slate-300 line-clamp-1">
                      {pr.items.map((it) => `${it.productName} (${it.totalPiecesReturned} ق)`).join(' ، ')}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                    <div className="text-left font-mono tabular-nums">
                      {pr.totalReturnUSD > 0 && (
                        <div className="text-sm font-black text-amber-400">
                          ${pr.totalReturnUSD.toLocaleString('en-US')}
                        </div>
                      )}
                      {pr.totalReturnSYP > 0 && (
                        <div className="text-xs font-bold text-slate-200">
                          {pr.totalReturnSYP.toLocaleString('en-US')} ل.س
                        </div>
                      )}
                    </div>
                    <Eye className="w-4 h-4 text-slate-400" />
                  </div>
                </div>
              );
            }

            const ex = op.data;
            return (
              <div
                key={ex.id}
                onClick={() => setViewingOp(op)}
                className="glass-card p-4 rounded-2xl border border-emerald-500/20 hover:border-emerald-400/50 transition cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs font-black px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      {ex.operationNumber}
                    </span>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-emerald-500/10 text-emerald-300">
                      استبدال صنف
                    </span>
                    <h3 className="font-black text-sm text-white truncate">{ex.customerName}</h3>
                  </div>
                  <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                    <span>فاتورة {ex.invoiceNumber}</span>
                    <span>•</span>
                    <span>{new Date(ex.date).toLocaleDateString('ar-SY')}</span>
                    <span>•</span>
                    <span className="text-emerald-300">{settlementLabel(ex.settlementMethod)}</span>
                  </div>
                  <div className="text-[11px] text-slate-300 line-clamp-1">
                    إرجاع: {ex.returnedProductName} ← بديل: {ex.replacementProductName}
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-left font-mono tabular-nums">
                    <div
                      className={`text-sm font-black ${
                        ex.netDifference > 0
                          ? 'text-amber-400'
                          : ex.netDifference < 0
                          ? 'text-cyan-400'
                          : 'text-emerald-400'
                      }`}
                    >
                      {ex.netDifference > 0 ? '+' : ''}
                      {formatMoney(ex.netDifference, ex.currency)}
                    </div>
                    <div className="text-[10px] text-slate-400">فرق القيمة</div>
                  </div>
                  <Eye className="w-4 h-4 text-slate-400" />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detail Modal */}
      {viewingOp && (
        <Modal
          isOpen={!!viewingOp}
          onClose={() => setViewingOp(null)}
          title={
            viewingOp.kind === 'sales_return'
              ? `تفاصيل مرتجع المبيعات ${viewingOp.data.operationNumber}`
              : viewingOp.kind === 'purchase_return'
              ? `تفاصيل مرتجع المورد ${viewingOp.data.operationNumber}`
              : `تفاصيل استبدال الصنف ${viewingOp.data.operationNumber}`
          }
          maxWidth="lg"
        >
          {viewingOp.kind === 'sales_return' && (
            <div className="space-y-3 text-xs font-display">
              <div className="glass-subcard p-3 rounded-xl space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-400">العميل:</span>
                  <span className="font-bold text-white">{viewingOp.data.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">الفاتورة الأصلية:</span>
                  <span className="font-mono text-cyan-300">{viewingOp.data.invoiceNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">التسوية:</span>
                  <span className="font-bold text-white">
                    {settlementLabel(viewingOp.data.settlementMethod)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">إجمالي المرتجع:</span>
                  <span className="font-mono font-black text-cyan-400">
                    {formatMoney(viewingOp.data.totalReturnAmount, viewingOp.data.currency)}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                {viewingOp.data.items.map((it, idx) => (
                  <div
                    key={idx}
                    className="glass-card p-3 rounded-xl flex items-center justify-between"
                  >
                    <div>
                      <div className="font-bold text-white">{it.productName}</div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-1.5 mt-0.5">
                        {it.isResalable ? (
                          <span className="text-emerald-400 flex items-center gap-1">
                            <PackageCheck className="w-3.5 h-3.5" /> صالح (عاد للمخزون)
                          </span>
                        ) : (
                          <span className="text-rose-400 flex items-center gap-1">
                            <PackageX className="w-3.5 h-3.5" /> تالف (لم يعد للمخزون)
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-left font-mono">
                      <div className="font-black text-white">
                        {formatMoney(it.itemReturnTotal, viewingOp.data.currency)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {it.totalPiecesReturned} قطعة
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {viewingOp.kind === 'purchase_return' && (
            <div className="space-y-3 text-xs font-display">
              <div className="glass-subcard p-3 rounded-xl space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-400">المورد:</span>
                  <span className="font-bold text-white">{viewingOp.data.supplierName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">فاتورة الشراء الأصلية:</span>
                  <span className="font-mono text-amber-300">
                    {viewingOp.data.purchaseInvoiceNumber}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">التسوية:</span>
                  <span className="font-bold text-white">
                    {settlementLabel(viewingOp.data.settlementMethod)}
                  </span>
                </div>
              </div>

              <div className="space-y-2">
                {viewingOp.data.items.map((it, idx) => (
                  <div
                    key={idx}
                    className="glass-card p-3 rounded-xl flex items-center justify-between"
                  >
                    <div>
                      <div className="font-bold text-white">{it.productName}</div>
                      <div className="text-[11px] text-slate-400 font-mono">
                        {it.totalPiecesReturned} قطعة
                      </div>
                    </div>
                    <div className="font-mono font-black text-amber-400">
                      {formatMoney(it.itemReturnTotal, it.currency)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {viewingOp.kind === 'item_exchange' && (
            <div className="space-y-3 text-xs font-display">
              <div className="glass-subcard p-3 rounded-xl space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-400">العميل:</span>
                  <span className="font-bold text-white">{viewingOp.data.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">الفاتورة الأصلية:</span>
                  <span className="font-mono text-emerald-300">{viewingOp.data.invoiceNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">التسوية:</span>
                  <span className="font-bold text-white">
                    {settlementLabel(viewingOp.data.settlementMethod)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="glass-card p-3 rounded-xl space-y-1">
                  <span className="text-[10px] font-bold text-rose-400">الصنف المرتجع</span>
                  <div className="font-bold text-white">{viewingOp.data.returnedProductName}</div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    {viewingOp.data.returnedTotalPieces} ق •{' '}
                    {formatMoney(viewingOp.data.returnedTotalAmount, viewingOp.data.currency)}
                  </div>
                </div>
                <div className="glass-card p-3 rounded-xl space-y-1">
                  <span className="text-[10px] font-bold text-emerald-400">الصنف البديل</span>
                  <div className="font-bold text-white">{viewingOp.data.replacementProductName}</div>
                  <div className="text-[11px] text-slate-400 font-mono">
                    {viewingOp.data.replacementTotalPieces} ق •{' '}
                    {formatMoney(viewingOp.data.replacementTotalAmount, viewingOp.data.currency)}
                  </div>
                </div>
              </div>
            </div>
          )}
        </Modal>
      )}

      {/* Invoice Picker for Sales Return or Item Exchange */}
      <SmartPickerModal<Invoice>
        isOpen={!!pickerMode}
        onClose={() => setPickerMode(null)}
        title={
          pickerMode === 'sales_return'
            ? 'اختر فاتورة البيع لعمل مرتجع'
            : 'اختر فاتورة البيع لعمل استبدال صنف'
        }
        placeholder="ابحث برقم الفاتورة أو اسم العميل..."
        items={invoices}
        getItemId={(inv) => inv.id}
        getItemTitle={(inv) => `${inv.invoiceNumber} — ${inv.customerName}`}
        getItemSubtitle={(inv) =>
          `${new Date(inv.date).toLocaleDateString('ar-SY')} • ${inv.items.length} أصناف`
        }
        getItemBadge={(inv) => ({
          text: formatMoney(
            inv.isFixedUSD && inv.fixedUSDAmount ? inv.fixedUSDAmount : inv.finalTotal,
            inv.isFixedUSD && inv.fixedUSDAmount ? 'USD' : inv.currency
          ),
          color: 'blue',
        })}
        getSearchTerms={(inv) => [inv.invoiceNumber, inv.customerName, inv.customerShop || '']}
        onSelect={(inv) => {
          if (pickerMode === 'sales_return') setActiveSalesReturnInv(inv);
          else if (pickerMode === 'item_exchange') setActiveExchangeInv(inv);
          setPickerMode(null);
        }}
      />

      {/* Purchase Picker for Purchase Return */}
      <SmartPickerModal<PurchaseInvoice>
        isOpen={isPurchasePickerOpen}
        onClose={() => setIsPurchasePickerOpen(false)}
        title="اختر فاتورة الشراء لعمل مرتجع للمورد"
        placeholder="ابحث برقم الفاتورة أو اسم المورد..."
        items={purchaseInvoices}
        getItemId={(p) => p.id}
        getItemTitle={(p) => `${p.invoiceNumber} — ${p.supplierName}`}
        getItemSubtitle={(p) =>
          `${new Date(p.date).toLocaleDateString('ar-SY')} • ${p.items.length} أصناف`
        }
        getSearchTerms={(p) => [p.invoiceNumber, p.supplierName, p.supplierCompany || '']}
        onSelect={(p) => {
          setActivePurchaseReturnInv(p);
          setIsPurchasePickerOpen(false);
        }}
      />

      <SalesReturnModal
        isOpen={!!activeSalesReturnInv}
        onClose={() => setActiveSalesReturnInv(null)}
        invoice={activeSalesReturnInv}
        settings={settings}
        onSuccess={handleSuccessReload}
      />

      <ItemExchangeModal
        isOpen={!!activeExchangeInv}
        onClose={() => setActiveExchangeInv(null)}
        invoice={activeExchangeInv}
        products={products}
        settings={settings}
        onSuccess={handleSuccessReload}
      />

      <PurchaseReturnModal
        isOpen={!!activePurchaseReturnInv}
        onClose={() => setActivePurchaseReturnInv(null)}
        purchase={activePurchaseReturnInv}
        settings={settings}
        onSuccess={handleSuccessReload}
      />
    </div>
  );
};
