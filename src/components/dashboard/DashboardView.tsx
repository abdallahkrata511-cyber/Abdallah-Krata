import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Receipt,
  ShoppingBag,
  ArrowDownLeft,
  WalletCards,
  ChevronLeft,
  TrendingUp,
  Users,
  Truck,
  Package,
  Coins,
  Sparkles,
  FileSpreadsheet,
  ArrowDownUp,
  Handshake,
  Scale,
  ClipboardList,
  FileBarChart2,
  Plus,
} from 'lucide-react';
import {
  AppSettings,
  Product,
  Invoice,
  ActiveTab,
  Customer,
  Supplier,
  Expense,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { DailyInventoryModal } from './DailyInventoryModal';
import { SmartAdvisorModal } from './SmartAdvisorModal';
import { PhysicalAuditModal } from './PhysicalAuditModal';

export interface DashboardViewProps {
  settings: AppSettings;
  products: Product[];
  invoices?: Invoice[];
  recentInvoices?: Invoice[];
  customers?: Customer[];
  suppliers?: Supplier[];
  expenses?: Expense[];
  onNavigateTab?: (tab: ActiveTab) => void;
  onNavigate?: (tab: ActiveTab, action?: string) => void;
  onOpenNewSale?: () => void;
  onOpenNewProduct?: () => void;
  onOpenNewCustomer?: () => void;
  onOpenNewPayment?: () => void;
  onOpenNewExpense?: () => void;
  onViewInvoice?: (invoice: Invoice) => void;
  onDataReload?: () => void;
  onOpenSettings?: () => void;
  getCustomerBalance?: (customerId: string) => number;
  getSupplierBalance?: (supplierId: string) => number;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  settings,
  products,
  invoices = [],
  expenses = [],
  customers = [],
  suppliers = [],
  onNavigateTab,
  onNavigate,
  onOpenNewSale,
  onOpenNewPayment,
  onOpenNewExpense,
  onDataReload,
  onOpenSettings,
}) => {
  const navigateTo = (tab: ActiveTab, action?: string) => {
    if (onNavigate) {
      onNavigate(tab, action);
    } else if (onNavigateTab) {
      onNavigateTab(tab);
    }
  };

  const handleSale = onOpenNewSale || (() => navigateTo('sales', 'new-invoice'));
  const handlePurchase = () => navigateTo('purchases', 'new-purchase');
  const handlePayment = onOpenNewPayment || (() => navigateTo('customers', 'customer-payment'));
  const handleExpense = onOpenNewExpense || (() => navigateTo('expenses', 'add-expense'));

  const [isDailyInventoryOpen, setIsDailyInventoryOpen] = useState(false);
  const [isSmartAdvisorOpen, setIsSmartAdvisorOpen] = useState(false);
  const [isPhysicalAuditOpen, setIsPhysicalAuditOpen] = useState(false);

  const rate = settings.exchangeRate || 15000;

  const cashBoxSummary = useMemo(() => {
    return LocalDatabase.getCashBoxSummary();
  }, [settings, invoices, products, customers, suppliers, expenses]);

  const auditData = useMemo(() => {
    return LocalDatabase.getDailyInventoryAudit(rate);
  }, [settings, rate, invoices, products, customers, suppliers, expenses]);

  const activeProductsCount = useMemo(() => {
    return products.filter((p) => !p.isArchived).length;
  }, [products]);

  // Today's sales (separate SYP & USD totals, exact local date matching)
  const todayStats = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();

    let count = 0;
    let totalSYP = 0;
    let totalUSD = 0;

    for (const inv of invoices) {
      const dt = new Date(inv.date || inv.createdAt);
      if (dt.getFullYear() === y && dt.getMonth() === m && dt.getDate() === d) {
        count += 1;
        if (inv.currency === 'USD') {
          totalUSD += inv.finalTotal || 0;
        } else {
          totalSYP += inv.finalTotal || 0;
        }
      }
    }

    return { count, totalSYP, totalUSD };
  }, [invoices]);

  // Recent invoices timeline
  const recentActivities = useMemo(() => {
    return [...invoices]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 4);
  }, [invoices]);

  const storeTitle = (settings.centerName || '').trim();
  const hasPartner = Boolean(settings.hasPartner);

  return (
    <div className="space-y-5 max-w-2xl mx-auto pb-24 font-sans text-slate-900 dark:text-slate-100" dir="rtl">
      {/* 1. Top Header */}
      <div className="flex items-center justify-between pt-1 px-1">
        <div>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 font-display flex items-center gap-1.5">
            <span>الصادق المحاسبي</span>
            <span>•</span>
            <span>لوحة التحكم اليومية</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-black font-display tracking-tight text-slate-900 dark:text-white flex items-center gap-1.5">
              {storeTitle ? (
                <span>{storeTitle}</span>
              ) : (
                <span className="text-sky-600 dark:text-cyan-400">الصادق</span>
              )}
            </h1>
            {!storeTitle && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-sky-700 dark:text-cyan-300 hover:bg-cyan-500/20 transition cursor-pointer font-display"
              >
                + أدخل اسم متجرك من الإعدادات
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigateTo('cashbox')}
          className="px-3 py-2 rounded-2xl glass-card border border-slate-200/80 dark:border-cyan-500/25 shadow-sm flex items-center gap-2 text-xs font-mono font-bold text-slate-700 dark:text-cyan-300 cursor-pointer active:scale-95 transition-transform"
          title="سعر الصرف المعتمد"
        >
          <span className="w-2 h-2 rounded-full bg-cyan-400" />
          <span>1$ = {rate.toLocaleString('en-US')} ل.س</span>
        </button>
      </div>

      {/* 2. Dark Glass Hero Card: Daily Cash + 1-Tap New Sale + Daily Inventory + Reports */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, ease: 'easeOut' }}
        className="relative overflow-hidden rounded-[30px] bg-gradient-to-br from-[#0A1428] via-[#0D1B35] to-[#081022] text-white p-5 sm:p-6 shadow-2xl border border-cyan-500/30"
      >
        <div className="absolute -left-12 -bottom-12 w-48 h-48 rounded-full bg-cyan-500/15 blur-2xl pointer-events-none" />
        <div className="absolute right-0 top-0 w-36 h-36 rounded-full bg-sky-500/15 blur-xl pointer-events-none" />

        <div className="relative z-10 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-xs text-slate-300 font-medium font-display block">
                الرصيد النقدي المتوفر في الصندوق
              </span>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono tabular-nums">
                <div className="text-2xl sm:text-3xl font-black tracking-tight text-white">
                  {Math.round(cashBoxSummary.expectedCashSYP).toLocaleString('en-US')}{' '}
                  <span className="text-xs font-normal text-slate-300">ل.س</span>
                </div>
                <div className="text-xl sm:text-2xl font-black tracking-tight text-cyan-400">
                  ${Number((cashBoxSummary.expectedCashUSD || 0).toFixed(2)).toLocaleString('en-US')}{' '}
                  <span className="text-xs font-normal text-cyan-200">USD</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigateTo('cashbox')}
              className="p-2.5 rounded-2xl bg-white/10 hover:bg-white/15 border border-cyan-400/30 text-cyan-300 transition active:scale-95 cursor-pointer shrink-0"
              title="فتح الصندوق"
            >
              <WalletCards className="w-5 h-5" />
            </button>
          </div>

          {/* Primary Action Bar */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={handleSale}
              className="inline-flex items-center gap-1.5 py-2.5 px-4 rounded-2xl bg-gradient-to-l from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 active:scale-95 text-slate-950 font-black text-xs font-display shadow-lg shadow-cyan-500/25 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              <span>فاتورة بيع جديدة</span>
            </button>

            <button
              type="button"
              onClick={() => setIsDailyInventoryOpen(true)}
              className="inline-flex items-center gap-1.5 py-2.5 px-3.5 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 text-white font-bold text-xs font-display border border-white/20 transition-all cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-cyan-300" />
              <span>الجرد اليومي</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo('reports')}
              className="inline-flex items-center gap-1.5 py-2.5 px-3.5 rounded-2xl bg-white/10 hover:bg-white/20 active:scale-95 text-white font-bold text-xs font-display border border-white/20 transition-all cursor-pointer"
            >
              <FileBarChart2 className="w-3.5 h-3.5 text-cyan-300" />
              <span>التقارير</span>
            </button>
          </div>
        </div>
      </motion.div>

      {/* 3. Core Daily KPIs Grid (4 Clean Cards) */}
      <div className="grid grid-cols-2 gap-3 text-xs">
        {/* Inventory Value */}
        <div
          onClick={() => navigateTo('products')}
          className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-cyan-400/50 transition-all cursor-pointer active:scale-98"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              قيمة البضاعة بالمخزون
            </span>
            <Package className="w-4 h-4 text-sky-500 dark:text-cyan-400" />
          </div>
          <div className="text-lg font-black font-mono tabular-nums text-slate-900 dark:text-white">
            ${Math.round(auditData.totalInventoryInUSD).toLocaleString('en-US')}{' '}
            <span className="text-[10px] font-normal text-slate-400">USD</span>
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            {activeProductsCount} صنف • {auditData.totalPiecesCount.toLocaleString('en-US')} قطعة
          </div>
        </div>

        {/* Today's Sales */}
        <div
          onClick={() => navigateTo('sales')}
          className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-cyan-400/50 transition-all cursor-pointer active:scale-98"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              مبيعات اليوم ({todayStats.count} فاتورة)
            </span>
            <Receipt className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-base font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {todayStats.totalSYP > 0
              ? `${Math.round(todayStats.totalSYP).toLocaleString('en-US')} ل.س`
              : todayStats.totalUSD > 0
              ? `$${todayStats.totalUSD.toLocaleString('en-US')}`
              : '0 ل.س'}
          </div>
          <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            {todayStats.totalSYP > 0 && todayStats.totalUSD > 0
              ? `+ $${todayStats.totalUSD.toLocaleString('en-US')} USD`
              : `الإجمالي الكلي: ${invoices.length} فاتورة`}
          </div>
        </div>

        {/* Customer Debts */}
        <div
          onClick={() => navigateTo('customers')}
          className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-sky-400/50 transition-all cursor-pointer active:scale-98"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              ديون العملاء (لنا)
            </span>
            <Users className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-base font-black font-mono tabular-nums text-sky-600 dark:text-cyan-400">
            {Math.round(auditData.customerDebtSYP).toLocaleString('en-US')}{' '}
            <span className="text-[10px] font-normal text-slate-400">ل.س</span>
          </div>
          <div className="text-[11px] font-bold font-mono tabular-nums text-slate-600 dark:text-slate-300 mt-0.5">
            {auditData.customerDebtUSD > 0 ? `+ $${auditData.customerDebtUSD.toLocaleString('en-US')} USD` : `${customers.length} زبون مسجل`}
          </div>
        </div>

        {/* Supplier Debts */}
        <div
          onClick={() => navigateTo('suppliers')}
          className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-rose-400/50 transition-all cursor-pointer active:scale-98"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
              ديون الموردين (علينا)
            </span>
            <Truck className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-base font-black font-mono tabular-nums text-rose-600 dark:text-rose-400">
            ${Number((auditData.supplierDebtUSD || 0).toFixed(2)).toLocaleString('en-US')}{' '}
            <span className="text-[10px] font-normal text-slate-400">USD</span>
          </div>
          <div className="text-[11px] font-bold font-mono tabular-nums text-slate-600 dark:text-slate-300 mt-0.5">
            {auditData.supplierDebtSYP > 0
              ? `+ ${Math.round(auditData.supplierDebtSYP).toLocaleString('en-US')} ل.س`
              : `${suppliers.length} مورد مسجل`}
          </div>
        </div>
      </div>

      {/* 4. Quick Access Grid */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-black font-display text-slate-900 dark:text-white">
            الوصول السريع
          </h2>
          <span className="text-[11px] text-slate-500 dark:text-cyan-400/80 font-display">
            {storeTitle || 'الصادق'}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            onClick={handleSale}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-cyan-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-sky-500 to-cyan-400 text-slate-950 flex items-center justify-center">
              <Receipt className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">فاتورة مبيعات</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">إنشاء وطباعة</div>
            </div>
          </button>

          <button
            type="button"
            onClick={handlePurchase}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-teal-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-teal-500 text-slate-950 flex items-center justify-center">
              <ShoppingBag className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">فاتورة مشتريات</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">عملتين مستقلتين</div>
            </div>
          </button>

          <button
            type="button"
            onClick={handlePayment}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-emerald-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center">
              <ArrowDownLeft className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">سند قبض عميل</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">تحصيل نقدي</div>
            </div>
          </button>

          <button
            type="button"
            onClick={handleExpense}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-amber-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center">
              <Coins className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">مصروف تشغيلي</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">تسجيل نفقة</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('reports')}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-cyan-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-cyan-500/20 text-cyan-500 border border-cyan-400/30 flex items-center justify-center">
              <FileBarChart2 className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">التقارير المتقدمة</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">حسب المنتج والعميل</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('financial_valuation')}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-indigo-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-indigo-500/20 text-indigo-400 border border-indigo-400/30 flex items-center justify-center">
              <Scale className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">التقييم المالي</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">صافي القيمة والربح</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setIsPhysicalAuditOpen(true)}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-sky-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-sky-500/20 text-sky-400 border border-sky-400/30 flex items-center justify-center">
              <ClipboardList className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">الجرد الفعلي</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">مطابقة الصندوق والمخزن</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setIsSmartAdvisorOpen(true)}
            className="glass-card p-3.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 hover:border-emerald-400/60 text-right transition active:scale-95 cursor-pointer flex flex-col gap-2"
          >
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-400/30 flex items-center justify-center">
              <Sparkles className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <div className="text-xs font-black text-slate-900 dark:text-white">المستشار الذكي</div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">تحليل محلي أوفلاين</div>
            </div>
          </button>
        </div>
      </div>

      {/* 5. Secondary Shortcuts Row */}
      <div className={`grid ${hasPartner ? 'grid-cols-3' : 'grid-cols-2'} gap-2 text-xs`}>
        <button
          type="button"
          onClick={() => navigateTo('profits')}
          className="glass-card p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 hover:border-cyan-400/40 flex items-center justify-center gap-1.5 font-bold text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
        >
          <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
          <span>الأرباح</span>
        </button>
        {hasPartner && (
          <button
            type="button"
            onClick={() => navigateTo('partners')}
            className="glass-card p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 hover:border-cyan-400/40 flex items-center justify-center gap-1.5 font-bold text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
          >
            <Handshake className="w-3.5 h-3.5 text-purple-400" />
            <span>الشركاء</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => navigateTo('usd_exchange')}
          className="glass-card p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 hover:border-cyan-400/40 flex items-center justify-center gap-1.5 font-bold text-slate-700 dark:text-slate-200 transition active:scale-95 cursor-pointer"
        >
          <ArrowDownUp className="w-3.5 h-3.5 text-teal-400" />
          <span>التصريف</span>
        </button>
      </div>

      {/* 6. Recent Activities Timeline */}
      <div className="glass-card p-4 sm:p-5 rounded-[28px] border border-slate-200/80 dark:border-cyan-500/20 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-slate-900 dark:text-white font-display">
            أحدث الفواتير المسجلة
          </h2>
          <button
            type="button"
            onClick={() => navigateTo('sales')}
            className="text-[11px] font-bold text-sky-600 dark:text-cyan-400 flex items-center gap-0.5 cursor-pointer"
          >
            <span>عرض الكل</span>
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
        </div>

        {recentActivities.length === 0 ? (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 text-center text-xs text-slate-400 font-display">
            لا توجد فواتير مسجلة حتى الآن
          </div>
        ) : (
          <div className="space-y-2">
            {recentActivities.map((inv) => {
              const timeStr = new Date(inv.date).toLocaleTimeString('ar-SY', {
                hour: '2-digit',
                minute: '2-digit',
              });
              return (
                <div
                  key={inv.id}
                  onClick={() => navigateTo('sales')}
                  className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80 flex items-center justify-between cursor-pointer hover:border-cyan-400/50 transition-all active:scale-98"
                >
                  <div className="flex items-center gap-3">
                    <div className="text-[11px] font-bold text-slate-400 font-mono tabular-nums w-11 text-center">
                      {timeStr}
                    </div>
                    <div className="w-2 h-2 rounded-full bg-cyan-400" />
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white font-display">
                        {inv.customerName}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                        #{inv.invoiceNumber}
                      </div>
                    </div>
                  </div>

                  <div className="text-left font-mono tabular-nums">
                    <div className="text-xs font-black text-slate-900 dark:text-white">
                      {inv.finalTotal.toLocaleString('en-US')} {inv.currency}
                    </div>
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                      مدفوع: {inv.paidAmount.toLocaleString('en-US')}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Daily Inventory Modal */}
      <DailyInventoryModal
        isOpen={isDailyInventoryOpen}
        onClose={() => setIsDailyInventoryOpen(false)}
        settings={settings}
      />

      {/* Local Smart Advisor Modal */}
      <SmartAdvisorModal
        isOpen={isSmartAdvisorOpen}
        onClose={() => setIsSmartAdvisorOpen(false)}
        settings={settings}
        onNavigateToPurchase={handlePurchase}
      />

      {/* Physical Inventory & Cash Drawer Audit Modal */}
      <PhysicalAuditModal
        isOpen={isPhysicalAuditOpen}
        onClose={() => setIsPhysicalAuditOpen(false)}
        settings={settings}
        onDataReload={onDataReload}
      />
    </div>
  );
};
