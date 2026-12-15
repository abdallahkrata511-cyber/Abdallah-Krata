import React, { useState, useMemo } from 'react';
import {
  TrendingUp,
  DollarSign,
  Receipt,
  ArrowUpRight,
  Search,
  Layers,
  RotateCcw,
} from 'lucide-react';
import { Invoice, Expense, AppSettings, Product } from '../../types';
import { LocalDatabase } from '../../services/db';
import { ViewHeader } from '../common/ViewHeader';

interface ProfitsViewProps {
  invoices: Invoice[];
  expenses: Expense[];
  settings: AppSettings;
  products?: Product[];
}

type PeriodFilter = 'today' | 'week' | 'month' | 'all' | 'custom';

export const ProfitsView: React.FC<ProfitsViewProps> = ({
  invoices,
  expenses,
  settings,
  products,
}) => {
  const [period, setPeriod] = useState<PeriodFilter>('month');
  const [currencyFilter, setCurrencyFilter] = useState<'all' | 'SYP' | 'USD'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [customStartDate, setCustomStartDate] = useState(
    new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [customEndDate, setCustomEndDate] = useState(
    new Date().toISOString().slice(0, 10)
  );

  const rate = settings.exchangeRate || 15000;

  // Filter invoices, returns, exchanges, and expenses by selected period
  const { filteredInvoices, filteredExpenses, filteredReturns, filteredExchanges } = useMemo(() => {
    const now = new Date();
    let start = new Date(0);
    let end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    if (period === 'today') {
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    } else if (period === 'week') {
      const dayOfWeek = now.getDay();
      start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOfWeek, 0, 0, 0, 0);
    } else if (period === 'month') {
      start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    } else if (period === 'custom') {
      start = new Date(customStartDate + 'T00:00:00');
      end = new Date(customEndDate + 'T23:59:59');
    }

    const invs = invoices.filter((inv) => {
      const d = new Date(inv.date);
      return d >= start && d <= end;
    });

    const allReturns = LocalDatabase.getSalesReturns();
    const rets = allReturns.filter((sr) => {
      if (sr.status === 'cancelled') return false;
      const d = new Date(sr.date || sr.createdAt);
      return d >= start && d <= end;
    });

    const allExchanges = LocalDatabase.getItemExchanges();
    const excs = allExchanges.filter((ex) => {
      if (ex.status === 'cancelled') return false;
      const d = new Date(ex.date || ex.createdAt);
      return d >= start && d <= end;
    });

    // Exclude partner capital, withdrawals, usd purchases from operating expenses
    const exps = expenses.filter((exp) => {
      const d = new Date(exp.date);
      const inRange = d >= start && d <= end;
      if (!inRange) return false;

      const cat = (exp.category || '').toLowerCase();
      const person = (exp.person || '').toLowerCase();
      const isPersonalWithdrawal =
        cat.includes('سحب') ||
        cat.includes('شريك') ||
        cat.includes('رأس مال') ||
        person.includes('شريك') ||
        cat.includes('شراء دولار');

      return !isPersonalWithdrawal;
    });

    return {
      filteredInvoices: invs,
      filteredExpenses: exps,
      filteredReturns: rets,
      filteredExchanges: excs,
    };
  }, [invoices, expenses, period, customStartDate, customEndDate]);

  // Compute metrics per currency and total (net of active returns & item exchanges)
  const metrics = useMemo(() => {
    let salesSYP = 0;
    let costSYP = 0;
    let salesUSD = 0;
    let costUSD = 0;
    let totalSalesInUSD = 0;
    let totalCostInUSD = 0;

    filteredInvoices.forEach((inv) => {
      const isUSD = inv.currency === 'USD';
      const invRate = inv.exchangeRate || rate;

      const invTotal = inv.finalTotal;

      let invCost = 0;
      const hasItemFifoCosts = inv.items && inv.items.some((it) => it.totalCostAtSale !== undefined);
      if (hasItemFifoCosts) {
        invCost = inv.items.reduce((sum, item) => {
          if (item.totalCostAtSale !== undefined) {
            return sum + item.totalCostAtSale;
          }
          const c = item.costPriceAtSale || 0;
          return sum + item.cartons * c + (item.pieces * c) / (item.piecesPerCarton || 1);
        }, 0);
      } else if (inv.totalCost !== undefined && inv.totalCost > 0) {
        invCost = inv.totalCost;
      } else if (inv.items && inv.items.length > 0) {
        invCost = inv.items.reduce((sum, item) => {
          const c = item.costPriceAtSale || 0;
          return sum + item.cartons * c + (item.pieces * c) / (item.piecesPerCarton || 1);
        }, 0);
      }

      if (isUSD) {
        salesUSD += invTotal;
        costUSD += invCost;
        totalSalesInUSD += invTotal;
        totalCostInUSD += invCost;
      } else {
        salesSYP += invTotal;
        costSYP += invCost;
        totalSalesInUSD += invRate > 0 ? invTotal / invRate : 0;
        totalCostInUSD += invRate > 0 ? invCost / invRate : 0;
      }
    });

    // Deduct active Sales Returns
    let returnsTotalUSD = 0;
    filteredReturns.forEach((sr) => {
      const srRate =
        sr.isFixedUSD && sr.fixedExchangeRate && sr.fixedExchangeRate > 0
          ? sr.fixedExchangeRate
          : sr.exchangeRate || rate;
      const retUSD =
        sr.totalReturnUSD > 0
          ? sr.totalReturnUSD
          : sr.currency === 'USD'
          ? sr.totalReturnAmount
          : srRate > 0
          ? sr.totalReturnAmount / srRate
          : 0;
      const restoredCostUSD = sr.totalRestoredCostUSD || 0;
      const restoredCostInCurr = (sr.items || []).reduce(
        (s, it) => s + (it.isResalable ? it.costTotalInInvoiceCurrency || 0 : 0),
        0
      );

      if (sr.currency === 'USD') {
        salesUSD -= sr.totalReturnUSD > 0 ? sr.totalReturnUSD : sr.totalReturnAmount;
        costUSD -= restoredCostUSD;
      } else {
        salesSYP -= sr.totalReturnAmount;
        costSYP -= restoredCostInCurr;
      }
      totalSalesInUSD -= retUSD;
      totalCostInUSD -= restoredCostUSD;
      returnsTotalUSD += retUSD;
    });

    // Reflect active Item Exchanges (net difference in sales & COGS)
    let exchangesNetUSD = 0;
    filteredExchanges.forEach((ex) => {
      const exRate =
        ex.isFixedUSD && ex.fixedExchangeRate && ex.fixedExchangeRate > 0
          ? ex.fixedExchangeRate
          : ex.exchangeRate || rate;
      const netRevCurr = (ex.replacementTotalAmount || 0) - (ex.returnedTotalAmount || 0);
      const netRevUSD = (ex.replacementTotalUSD || 0) - (ex.returnedTotalUSD || 0);
      const restoredCostCurr =
        ex.currency === 'USD'
          ? ex.returnedRestoredCostUSD || 0
          : (ex.returnedRestoredCostUSD || 0) * exRate;
      const netCostCurr = (ex.replacementCostInCurrency || 0) - restoredCostCurr;
      const netCostUSD = (ex.replacementCostUSD || 0) - (ex.returnedRestoredCostUSD || 0);

      if (ex.currency === 'USD') {
        salesUSD += netRevCurr;
        costUSD += netCostCurr;
      } else {
        salesSYP += netRevCurr;
        costSYP += netCostCurr;
      }
      totalSalesInUSD += netRevUSD;
      totalCostInUSD += netCostUSD;
      exchangesNetUSD += netRevUSD;
    });

    const grossProfitSYP = salesSYP - costSYP;
    const grossProfitUSD = salesUSD - costUSD;

    const expensesSYP = filteredExpenses
      .filter((e) => e.currency === 'SYP')
      .reduce((sum, e) => sum + e.amount, 0);

    const expensesUSD = filteredExpenses
      .filter((e) => e.currency === 'USD')
      .reduce((sum, e) => sum + e.amount, 0);

    const netProfitSYP = grossProfitSYP - expensesSYP;
    const netProfitUSD = grossProfitUSD - expensesUSD;

    const totalGrossProfitInUSD = totalSalesInUSD - totalCostInUSD;
    const totalExpensesInUSD = expensesUSD + (rate > 0 ? expensesSYP / rate : 0);
    const totalNetProfitInUSD = totalGrossProfitInUSD - totalExpensesInUSD;

    const marginPercentSYP = costSYP > 0 ? (grossProfitSYP / costSYP) * 100 : 0;
    const marginPercentUSD = costUSD > 0 ? (grossProfitUSD / costUSD) * 100 : 0;
    const combinedMarginPercent = totalCostInUSD > 0 ? (totalGrossProfitInUSD / totalCostInUSD) * 100 : 0;

    return {
      salesSYP,
      costSYP,
      grossProfitSYP,
      expensesSYP,
      netProfitSYP,
      marginPercentSYP,

      salesUSD,
      costUSD,
      grossProfitUSD,
      expensesUSD,
      netProfitUSD,
      marginPercentUSD,

      totalSalesInUSD,
      totalCostInUSD,
      totalGrossProfitInUSD,
      totalExpensesInUSD,
      totalNetProfitInUSD,
      combinedMarginPercent,

      returnsCount: filteredReturns.length,
      exchangesCount: filteredExchanges.length,
      returnsTotalUSD,
      exchangesNetUSD,
    };
  }, [filteredInvoices, filteredExpenses, filteredReturns, filteredExchanges, rate]);

  const inventoryAndCumulative = useMemo(() => {
    const invVal = LocalDatabase.getInventoryValuationBreakdown(rate);
    const capRec = LocalDatabase.getCapitalReconciliation(undefined, rate);
    return { invVal, capRec };
  }, [invoices, expenses, products, settings, rate]);

  const displayedInvoices = useMemo(() => {
    let list = filteredInvoices;
    if (currencyFilter !== 'all') {
      list = list.filter((i) => i.currency === currencyFilter);
    }
    if (!searchQuery.trim()) return list;

    const q = searchQuery.toLowerCase();
    return list.filter(
      (i) =>
        i.invoiceNumber.toLowerCase().includes(q) ||
        i.customerName.toLowerCase().includes(q)
    );
  }, [filteredInvoices, currencyFilter, searchQuery]);

  const periodLabels: Array<{ id: PeriodFilter; label: string }> = [
    { id: 'today', label: 'اليوم' },
    { id: 'week', label: 'هذا الأسبوع' },
    { id: 'month', label: 'هذا الشهر' },
    { id: 'all', label: 'الكل' },
    { id: 'custom', label: 'مخصص' },
  ];

  return (
    <div className="space-y-5 pb-20 font-display text-right" dir="rtl">
      <ViewHeader
        title="قسم الأرباح وتحليل المبيعات"
        subtitle="متابعة دقيقة لصافي المبيعات بعد المرتجعات والاستبدالات، تكلفة البضاعة وقت البيع، والمصاريف"
        icon={TrendingUp}
        extraActions={
          <div className="glass-subcard p-1 rounded-2xl flex flex-wrap items-center gap-1 text-xs font-bold">
            {periodLabels.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-3 py-1.5 rounded-xl transition cursor-pointer ${
                  period === p.id
                    ? 'btn-neon-primary'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        }
      />

      {/* Custom Date Range Picker */}
      {period === 'custom' && (
        <div className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-600 dark:text-slate-400">من تاريخ:</span>
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              className="glass-input p-2 rounded-xl font-bold font-mono"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-600 dark:text-slate-400">إلى تاريخ:</span>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              className="glass-input p-2 rounded-xl font-bold font-mono"
            />
          </div>
        </div>
      )}

      {/* Returns & Exchanges Netting Notice */}
      {(metrics.returnsCount > 0 || metrics.exchangesCount > 0) && (
        <div className="glass-subcard p-3 rounded-2xl border border-cyan-500/25 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-cyan-700 dark:text-cyan-300 font-bold">
            <RotateCcw className="w-4 h-4 shrink-0" />
            <span>
              تم خصم أثر ({metrics.returnsCount}) مرتجع مبيعات واحتساب صافي ({metrics.exchangesCount}) استبدال أصناف في الفترة المحددة
            </span>
          </div>
          <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] font-bold">
            {metrics.returnsCount > 0 && (
              <span className="text-rose-600 dark:text-rose-400">
                المرتجعات: -${metrics.returnsTotalUSD.toFixed(2)}
              </span>
            )}
            {metrics.exchangesCount > 0 && (
              <span className="text-cyan-600 dark:text-cyan-300">
                فارق الاستبدال: {metrics.exchangesNetUSD >= 0 ? '+' : ''}${metrics.exchangesNetUSD.toFixed(2)}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Primary KPI Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Total Sales */}
        <div className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-bold">صافي المبيعات</span>
            <Receipt className="w-4 h-4 text-sky-500 dark:text-cyan-400" />
          </div>
          <div className="font-black text-xl text-slate-900 dark:text-white font-mono tabular-nums">
            ${metrics.totalSalesInUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 flex justify-between font-mono tabular-nums">
            <span>SYP: {Math.round(metrics.salesSYP).toLocaleString('en-US')}</span>
            <span>USD: ${Number(metrics.salesUSD.toFixed(2)).toLocaleString('en-US')}</span>
          </div>
        </div>

        {/* Cost of Goods Sold */}
        <div className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-bold">تكلفة البضاعة المباعة (FIFO)</span>
            <Layers className="w-4 h-4 text-amber-500" />
          </div>
          <div className="font-black text-xl text-slate-900 dark:text-white font-mono tabular-nums">
            ${metrics.totalCostInUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 flex justify-between font-mono tabular-nums">
            <span>SYP: {Math.round(metrics.costSYP).toLocaleString('en-US')}</span>
            <span>USD: ${Number(metrics.costUSD.toFixed(2)).toLocaleString('en-US')}</span>
          </div>
        </div>

        {/* Realized Gross Profit */}
        <div className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-1">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="font-bold">مجمل الربح المحقق (المبيعات − التكلفة)</span>
            <ArrowUpRight className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="font-black text-xl text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
            ${metrics.totalGrossProfitInUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </div>
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 pt-1 flex justify-between font-bold font-mono tabular-nums">
            <span>SYP: {Math.round(metrics.grossProfitSYP).toLocaleString('en-US')}</span>
            <span>USD: ${Number(metrics.grossProfitUSD.toFixed(2)).toLocaleString('en-US')}</span>
          </div>
        </div>

        {/* Realized Net Profit After Operating Expenses */}
        <div className="glass-card p-4 rounded-2xl border border-emerald-500/30 dark:border-emerald-400/35 bg-gradient-to-br from-emerald-500/10 to-cyan-500/10 space-y-1">
          <div className="flex items-center justify-between text-xs text-emerald-700 dark:text-emerald-300">
            <span className="font-black">صافي الربح المحقق (بعد المصاريف)</span>
            <DollarSign className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="font-black text-2xl text-emerald-600 dark:text-emerald-300 font-mono tabular-nums">
            ${metrics.totalNetProfitInUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </div>
          <div className="text-[11px] text-emerald-700 dark:text-emerald-300 pt-1 flex justify-between font-bold font-mono tabular-nums">
            <span>صافي SYP: {Math.round(metrics.netProfitSYP).toLocaleString('en-US')}</span>
            <span>صافي USD: ${Number(metrics.netProfitUSD.toFixed(2)).toLocaleString('en-US')}</span>
          </div>
        </div>
      </div>

      {/* Inventory Valuation (Unrealized) vs Cumulative Realized Profit & FX Effect */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-subcard p-3.5 rounded-2xl border border-amber-500/25 space-y-1">
          <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300 block">
            قيمة المخزون الحالي (بسعر التكلفة)
          </span>
          <div className="text-lg font-black font-mono tabular-nums text-amber-800 dark:text-amber-200">
            ${inventoryAndCumulative.invVal.totalCostInUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-amber-700/80 dark:text-amber-400 block font-mono tabular-nums">
            {inventoryAndCumulative.invVal.totalActiveProducts} أصناف • {inventoryAndCumulative.invVal.totalPiecesInStock.toLocaleString('en-US')} قطعة
          </span>
        </div>

        <div className="glass-subcard p-3.5 rounded-2xl border border-cyan-500/25 space-y-1">
          <span className="text-[11px] font-bold text-sky-700 dark:text-cyan-300 block">
            القيمة النظرية للمخزون (بسعر البيع)
          </span>
          <div className="text-lg font-black font-mono tabular-nums text-sky-800 dark:text-cyan-200">
            ${inventoryAndCumulative.invVal.totalSellingValuePricedInUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-sky-700/80 dark:text-cyan-400 block">
            {inventoryAndCumulative.invVal.pricedProductsCount} صنف مسعّر
            {inventoryAndCumulative.invVal.unpricedProductsCount > 0
              ? ` • ${inventoryAndCumulative.invVal.unpricedProductsCount} بدون سعر بيع`
              : ''}
          </span>
        </div>

        <div className="glass-subcard p-3.5 rounded-2xl space-y-1">
          <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block">
            الربح المتوقع عند بيع المخزون (غير محقق)
          </span>
          <div className="text-lg font-black font-mono tabular-nums text-slate-900 dark:text-white">
            ${inventoryAndCumulative.invVal.expectedProfitFromPricedStockUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-slate-500 dark:text-slate-400 block">
            لا يُحتسب ربحاً محققاً إلا بعد الفوترة والبيع الفعلي
          </span>
        </div>

        <div className="glass-subcard p-3.5 rounded-2xl border border-indigo-500/25 space-y-1">
          <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 block">
            التراكمي التشغيلي وفروقات العملة (FX)
          </span>
          <div className="text-base font-black font-mono tabular-nums text-indigo-800 dark:text-indigo-200">
            تشغيلي: ${inventoryAndCumulative.capRec.operatingProfitUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <span className="text-[10px] text-indigo-700 dark:text-indigo-400 block font-mono tabular-nums">
            أثر الصرف (معزول): {inventoryAndCumulative.capRec.fxValuationGainLossUSD >= 0 ? '+' : ''}${inventoryAndCumulative.capRec.fxValuationGainLossUSD.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>

      {/* Currency Breakdown Detail Boxes */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* SYP Details */}
        <div className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-2">
            <span className="font-black text-sm text-slate-800 dark:text-slate-100">
              تفاصيل أرباح الليرة السورية (SYP):
            </span>
            <span className="text-xs bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/25 px-2.5 py-0.5 rounded-lg font-bold font-mono tabular-nums">
              هامش: {metrics.marginPercentSYP.toFixed(1)}%
            </span>
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>صافي المبيعات بالليرة:</span>
              <span className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">{Math.round(metrics.salesSYP).toLocaleString('en-US')} ل.س</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>تكلفة البضاعة المباعة:</span>
              <span className="font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">{Math.round(metrics.costSYP).toLocaleString('en-US')} ل.س</span>
            </div>
            <div className="flex justify-between font-bold text-emerald-600 dark:text-emerald-400">
              <span>مجمل الربح:</span>
              <span className="font-mono tabular-nums">+{Math.round(metrics.grossProfitSYP).toLocaleString('en-US')} ل.س</span>
            </div>
            <div className="flex justify-between text-rose-600 dark:text-rose-400">
              <span>المصاريف التشغيلية بالليرة:</span>
              <span className="font-mono tabular-nums">-{Math.round(metrics.expensesSYP).toLocaleString('en-US')} ل.س</span>
            </div>
            <div className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-800 flex justify-between font-black text-sm text-slate-900 dark:text-white">
              <span>صافي الربح بالليرة:</span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{Math.round(metrics.netProfitSYP).toLocaleString('en-US')} ل.س</span>
            </div>
          </div>
        </div>

        {/* USD Details */}
        <div className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-2.5">
          <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-2">
            <span className="font-black text-sm text-slate-800 dark:text-slate-100">
              تفاصيل أرباح الدولار (USD):
            </span>
            <span className="text-xs bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 px-2.5 py-0.5 rounded-lg font-bold font-mono tabular-nums">
              هامش: {metrics.marginPercentUSD.toFixed(1)}%
            </span>
          </div>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>صافي المبيعات بالدولار:</span>
              <span className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">${Number(metrics.salesUSD.toFixed(2)).toLocaleString('en-US')}</span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>تكلفة البضاعة المباعة:</span>
              <span className="font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">${Number(metrics.costUSD.toFixed(2)).toLocaleString('en-US')}</span>
            </div>
            <div className="flex justify-between font-bold text-emerald-600 dark:text-emerald-400">
              <span>مجمل الربح:</span>
              <span className="font-mono tabular-nums">+${Number(metrics.grossProfitUSD.toFixed(2)).toLocaleString('en-US')}</span>
            </div>
            <div className="flex justify-between text-rose-600 dark:text-rose-400">
              <span>المصاريف التشغيلية بالدولار:</span>
              <span className="font-mono tabular-nums">-${Number(metrics.expensesUSD.toFixed(2)).toLocaleString('en-US')}</span>
            </div>
            <div className="pt-2 border-t border-dashed border-slate-200 dark:border-slate-800 flex justify-between font-black text-sm text-slate-900 dark:text-white">
              <span>صافي الربح بالدولار:</span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">${Number(metrics.netProfitUSD.toFixed(2)).toLocaleString('en-US')}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Operations & Invoices List Section */}
      <div className="glass-card p-4 rounded-3xl border border-slate-200/80 dark:border-cyan-500/20 space-y-4">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              الفواتير والعمليات التي ساهمت في الربح ({displayedInvoices.length})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              تحليل تفصيلي لكل فاتورة وتكلفة أصنافها وقت البيع
            </p>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-56">
              <input
                type="text"
                placeholder="بحث برقم الفاتورة أو العميل..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="glass-input w-full h-9 px-3 pr-8 rounded-xl text-xs font-bold"
              />
              <Search className="w-3.5 h-3.5 text-slate-400 absolute top-2.5 right-2.5" />
            </div>

            <select
              value={currencyFilter}
              onChange={(e) => setCurrencyFilter(e.target.value as 'all' | 'SYP' | 'USD')}
              className="glass-input h-9 px-2.5 rounded-xl text-xs font-bold"
            >
              <option value="all">كل العملات</option>
              <option value="SYP">SYP</option>
              <option value="USD">USD</option>
            </select>
          </div>
        </div>

        {displayedInvoices.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            لا توجد فواتير مبيعات في الفترة المحددة
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 pb-2 font-bold">
                  <th className="pb-2">رقم الفاتورة</th>
                  <th className="pb-2">التاريخ</th>
                  <th className="pb-2">العميل</th>
                  <th className="pb-2 text-center">العملة</th>
                  <th className="pb-2 text-left">قيمة البيع</th>
                  <th className="pb-2 text-left">تكلفة البضاعة</th>
                  <th className="pb-2 text-left">الربح المتوقع</th>
                  <th className="pb-2 text-center">النسبة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {displayedInvoices.map((inv) => {
                  const curr = inv.currency;
                  const saleAmt = inv.finalTotal;
                  let costAmt = inv.totalCost || 0;
                  if (costAmt === 0 && inv.items) {
                    costAmt = inv.items.reduce((s, it) => s + (it.totalCostAtSale || 0), 0);
                  }
                  const profitAmt = inv.expectedProfit !== undefined ? inv.expectedProfit : (saleAmt - costAmt);
                  const marginPct = costAmt > 0 ? (profitAmt / costAmt) * 100 : 0;

                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 font-bold font-mono text-sky-600 dark:text-cyan-400">{inv.invoiceNumber}</td>
                      <td className="py-2.5 text-slate-500 dark:text-slate-400 font-mono">{new Date(inv.date).toLocaleDateString('ar-SY')}</td>
                      <td className="py-2.5 font-bold text-slate-900 dark:text-white">{inv.customerName}</td>
                      <td className="py-2.5 text-center font-bold">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] border ${
                          curr === 'USD'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                            : 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25'
                        }`}>
                          {curr}
                        </span>
                      </td>
                      <td className="py-2.5 text-left font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {saleAmt.toLocaleString('en-US')} {curr}
                      </td>
                      <td className="py-2.5 text-left font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {costAmt.toLocaleString('en-US')} {curr}
                      </td>
                      <td className={`py-2.5 text-left font-bold font-mono tabular-nums ${
                        profitAmt >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}>
                        {profitAmt > 0 ? '+' : ''}{profitAmt.toLocaleString('en-US')} {curr}
                      </td>
                      <td className="py-2.5 text-center font-mono tabular-nums font-bold text-slate-700 dark:text-slate-300">
                        {marginPct.toFixed(1)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

