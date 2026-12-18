import React, { useEffect, useState } from 'react';
import { BACK_PRIORITY, useBackHandler } from '../../services/backNavigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutGrid,
  Receipt,
  ShoppingBag,
  Package,
  Users,
  Truck,
  WalletCards,
  Coins,
  Settings as SettingsIcon,
  TrendingUp,
  MoreHorizontal,
  X,
  Plus,
  ArrowDownLeft,
  ArrowDownUp,
  Handshake,
  HandCoins,
  UserMinus,
  Scale,
  FileBarChart2,
  FileText,
  RotateCcw,
} from 'lucide-react';
import { ActiveTab } from '../../types';

interface BottomNavigationProps {
  currentTab?: ActiveTab;
  activeTab?: ActiveTab;
  onSelectTab?: (tab: ActiveTab) => void;
  onChangeTab?: (tab: ActiveTab) => void;
  onOpenNewInvoice?: () => void;
  onOpenSettings?: () => void;
  hasPartner?: boolean;
}

export const BottomNavigation: React.FC<BottomNavigationProps> = ({
  currentTab,
  activeTab: propActiveTab,
  onSelectTab,
  onChangeTab,
  onOpenNewInvoice,
  onOpenSettings,
  hasPartner = true,
}) => {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [isQuickActionsOpen, setIsQuickActionsOpen] = useState(false);
  const [isInvoicesMenuOpen, setIsInvoicesMenuOpen] = useState(false);

  const active = currentTab || propActiveTab || 'dashboard';
  const handleTabChange = onSelectTab || onChangeTab || (() => {});

  useBackHandler(
    'bottom-nav-quick-actions',
    isQuickActionsOpen,
    () => setIsQuickActionsOpen(false),
    BACK_PRIORITY.DRAWER
  );
  useBackHandler(
    'bottom-nav-invoices',
    isInvoicesMenuOpen,
    () => setIsInvoicesMenuOpen(false),
    BACK_PRIORITY.DRAWER
  );
  useBackHandler(
    'bottom-nav-more',
    isMoreOpen,
    () => setIsMoreOpen(false),
    BACK_PRIORITY.DRAWER
  );

  useEffect(() => {
    setIsMoreOpen(false);
    setIsQuickActionsOpen(false);
    setIsInvoicesMenuOpen(false);
  }, [active]);

  // Secondary sections inside "More" modal sheet
  const secondaryTabs = [
    {
      id: 'returns' as ActiveTab,
      label: 'المرتجعات والاستبدال',
      subtitle: 'مرتجعات الزبائن والموردين واستبدال الأصناف المرتبط بالفواتير',
      icon: RotateCcw,
      color: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    },
    {
      id: 'reports' as ActiveTab,
      label: 'التقارير المتقدمة (المنتجات والعملاء)',
      subtitle: 'كشف مبيعات صنف معين ومشتريات كل عميل مع الفواتير',
      icon: FileBarChart2,
      color: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    },
    {
      id: 'customers' as ActiveTab,
      label: 'الزبائن وحساباتهم',
      subtitle: 'ديون العملاء، كشوفات الحساب، وسندات القبض',
      icon: Users,
      color: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    },
    {
      id: 'suppliers' as ActiveTab,
      label: 'الموردون والمطالبات',
      subtitle: 'مستحقات الموردين، الدفعات بالعملتين، والتسويات',
      icon: Truck,
      color: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    {
      id: 'cashbox' as ActiveTab,
      label: 'الصندوق وحركات النقد',
      subtitle: 'الأرصدة، السحوبات، والإيداعات بالليرة والدولار',
      icon: WalletCards,
      color: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    {
      id: 'expenses' as ActiveTab,
      label: 'المصاريف التشغيلية',
      subtitle: 'الوقود، الإيجار، وتكاليف التشغيل اليومية',
      icon: Coins,
      color: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    },
    {
      id: 'financial_valuation' as ActiveTab,
      label: 'التقييم المالي الحقيقي للمشروع',
      subtitle: 'صافي قيمة المشروع بالدولار وكشف الربح والخسارة التراكمي',
      icon: Scale,
      color: 'bg-indigo-500/10 text-indigo-600 dark:text-cyan-300',
    },
    {
      id: 'profits' as ActiveTab,
      label: 'قسم الأرباح وتحليل المبيعات',
      subtitle: 'أرباح اليوم، الشهر، وتكلفة البضاعة المباعة',
      icon: TrendingUp,
      color: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    ...(hasPartner
      ? [
          {
            id: 'partners' as ActiveTab,
            label: 'الشركاء ورأس المال',
            subtitle: 'إدارة رأس مال الشريك والمسحوبات الجارية',
            icon: Handshake,
            color: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
          },
        ]
      : []),
    {
      id: 'usd_exchange' as ActiveTab,
      label: 'شراء وتصريف الدولار',
      subtitle: 'تحويل ليرات لدولار بسعر الصرف المعتمد',
      icon: ArrowDownUp,
      color: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
    },
    {
      id: 'other_debts' as ActiveTab,
      label: 'الديون والالتزامات الأخرى',
      subtitle: 'ذمم والتزامات مستقلة بالدولار والليرة',
      icon: HandCoins,
      color: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400',
    },
    {
      id: 'personal_debts' as ActiveTab,
      label: 'ديوني الشخصية والتزاماتها للمشروع',
      subtitle: 'أرصدة افتتاحية وديون شخصية تابعة للمشروع',
      icon: UserMinus,
      color: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
    },
  ];

  const isInvoicesActive = active === 'sales' || active === 'purchases' || active === 'returns';
  const isCurrentInSecondary = secondaryTabs.some((t) => t.id === active);

  return (
    <>
      {/* Floating Dark Glassmorphic Bottom Navigation Bar */}
      <div className="fixed bottom-3 inset-x-3 z-40 max-w-md mx-auto pointer-events-none" dir="rtl">
        <nav
          className="pointer-events-auto glass-panel rounded-[30px] px-2.5 py-2 shadow-2xl border border-slate-200/80 dark:border-cyan-500/25 flex items-center justify-between transition-all"
        >
          {/* Left Side: الرئيسية + الفواتير */}
          <div className="flex items-center gap-1 flex-1 justify-around">
            {/* الرئيسية */}
            <button
              type="button"
              onClick={() => {
                setIsMoreOpen(false);
                setIsQuickActionsOpen(false);
                setIsInvoicesMenuOpen(false);
                handleTabChange('dashboard');
              }}
              className="flex flex-col items-center justify-center min-w-14 py-1 rounded-2xl relative transition active:scale-90 cursor-pointer"
            >
              <LayoutGrid
                className={`w-5 h-5 transition-transform duration-200 ${
                  active === 'dashboard'
                    ? 'text-sky-600 dark:text-cyan-400 stroke-[2.5] scale-110'
                    : 'text-slate-400 dark:text-slate-400 stroke-[1.8] hover:text-slate-700 dark:hover:text-white'
                }`}
              />
              <span
                className={`text-[10px] font-bold mt-1 font-display ${
                  active === 'dashboard'
                    ? 'text-sky-600 dark:text-cyan-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                الرئيسية
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full mt-0.5 transition-all duration-200 ${
                  active === 'dashboard'
                    ? 'bg-cyan-400 opacity-100 scale-100'
                    : 'bg-transparent opacity-0 scale-0'
                }`}
              />
            </button>

            {/* الفواتير (Switcher between Sales & Purchases) */}
            <button
              type="button"
              onClick={() => {
                setIsMoreOpen(false);
                setIsQuickActionsOpen(false);
                setIsInvoicesMenuOpen((prev) => !prev);
              }}
              className="flex flex-col items-center justify-center min-w-14 py-1 rounded-2xl relative transition active:scale-90 cursor-pointer"
            >
              <FileText
                className={`w-5 h-5 transition-transform duration-200 ${
                  isInvoicesActive || isInvoicesMenuOpen
                    ? 'text-sky-600 dark:text-cyan-400 stroke-[2.5] scale-110'
                    : 'text-slate-400 dark:text-slate-400 stroke-[1.8] hover:text-slate-700 dark:hover:text-white'
                }`}
              />
              <span
                className={`text-[10px] font-bold mt-1 font-display ${
                  isInvoicesActive || isInvoicesMenuOpen
                    ? 'text-sky-600 dark:text-cyan-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                الفواتير
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full mt-0.5 transition-all duration-200 ${
                  isInvoicesActive || isInvoicesMenuOpen
                    ? 'bg-cyan-400 opacity-100 scale-100'
                    : 'bg-transparent opacity-0 scale-0'
                }`}
              />
            </button>
          </div>

          {/* Center Neon Cyan Floating FAB (+) */}
          <div className="relative px-1 -my-4">
            <button
              type="button"
              onClick={() => {
                setIsMoreOpen(false);
                setIsInvoicesMenuOpen(false);
                setIsQuickActionsOpen((prev) => !prev);
              }}
              className="w-13 h-13 rounded-full bg-gradient-to-tr from-sky-500 to-cyan-400 hover:from-sky-400 hover:to-cyan-300 text-slate-950 flex items-center justify-center neon-glow-cyan border-[3.5px] border-slate-50 dark:border-[#060B16] transition-all duration-200 active:scale-90 hover:scale-105 cursor-pointer z-10"
              aria-label="إضافة عملية جديدة"
            >
              <Plus
                className={`w-6 h-6 text-slate-950 stroke-[3] transition-transform duration-300 ${
                  isQuickActionsOpen ? 'rotate-45' : 'rotate-0'
                }`}
              />
            </button>
          </div>

          {/* Right Side: المخزون + المزيد */}
          <div className="flex items-center gap-1 flex-1 justify-around">
            {/* المخزون */}
            <button
              type="button"
              onClick={() => {
                setIsMoreOpen(false);
                setIsQuickActionsOpen(false);
                setIsInvoicesMenuOpen(false);
                handleTabChange('products');
              }}
              className="flex flex-col items-center justify-center min-w-14 py-1 rounded-2xl relative transition active:scale-90 cursor-pointer"
            >
              <Package
                className={`w-5 h-5 transition-transform duration-200 ${
                  active === 'products'
                    ? 'text-sky-600 dark:text-cyan-400 stroke-[2.5] scale-110'
                    : 'text-slate-400 dark:text-slate-400 stroke-[1.8] hover:text-slate-700 dark:hover:text-white'
                }`}
              />
              <span
                className={`text-[10px] font-bold mt-1 font-display ${
                  active === 'products'
                    ? 'text-sky-600 dark:text-cyan-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                المخزون
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full mt-0.5 transition-all duration-200 ${
                  active === 'products'
                    ? 'bg-cyan-400 opacity-100 scale-100'
                    : 'bg-transparent opacity-0 scale-0'
                }`}
              />
            </button>

            {/* المزيد */}
            <button
              type="button"
              onClick={() => {
                setIsQuickActionsOpen(false);
                setIsInvoicesMenuOpen(false);
                setIsMoreOpen((prev) => !prev);
              }}
              className="flex flex-col items-center justify-center min-w-14 py-1 rounded-2xl relative transition active:scale-90 cursor-pointer"
            >
              <MoreHorizontal
                className={`w-5 h-5 transition-transform duration-200 ${
                  isMoreOpen || isCurrentInSecondary
                    ? 'text-sky-600 dark:text-cyan-400 stroke-[2.5] scale-110'
                    : 'text-slate-400 dark:text-slate-400 stroke-[1.8] hover:text-slate-700 dark:hover:text-white'
                }`}
              />
              <span
                className={`text-[10px] font-bold mt-1 font-display ${
                  isMoreOpen || isCurrentInSecondary
                    ? 'text-sky-600 dark:text-cyan-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                المزيد
              </span>
              <span
                className={`w-1.5 h-1.5 rounded-full mt-0.5 transition-all duration-200 ${
                  isMoreOpen || isCurrentInSecondary
                    ? 'bg-cyan-400 opacity-100 scale-100'
                    : 'bg-transparent opacity-0 scale-0'
                }`}
              />
            </button>
          </div>
        </nav>
      </div>

      {/* Invoices Hub Popover Sheet (Sales vs Purchases) */}
      <AnimatePresence>
        {isInvoicesMenuOpen && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end justify-center transition-all p-3"
            onClick={() => setIsInvoicesMenuOpen(false)}
            dir="rtl"
          >
            <motion.div
              initial={{ opacity: 0, y: 36, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.96 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="w-full max-w-sm glass-panel rounded-[30px] p-5 border border-slate-200 dark:border-cyan-500/25 shadow-2xl space-y-3.5 mb-20"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                  <h3 className="text-sm font-black text-slate-900 dark:text-white font-display">
                    قسم الفواتير (المبيعات والمشتريات)
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsInvoicesMenuOpen(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsInvoicesMenuOpen(false);
                    handleTabChange('sales');
                  }}
                  className={`p-4 rounded-2xl border flex flex-col items-center text-center gap-2 transition active:scale-95 cursor-pointer ${
                    active === 'sales'
                      ? 'bg-sky-50 dark:bg-cyan-500/15 border-sky-400 dark:border-cyan-400/60'
                      : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-cyan-400/40'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-sky-500 to-cyan-400 text-slate-950 flex items-center justify-center shadow-sm">
                    <Receipt className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <span className="text-xs font-black text-slate-900 dark:text-white font-display">
                    فواتير المبيعات
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    إصدار وطباعة وتعديل المبيعات
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsInvoicesMenuOpen(false);
                    handleTabChange('purchases');
                  }}
                  className={`p-4 rounded-2xl border flex flex-col items-center text-center gap-2 transition active:scale-95 cursor-pointer ${
                    active === 'purchases'
                      ? 'bg-teal-50 dark:bg-teal-500/15 border-teal-400 dark:border-teal-400/60'
                      : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-teal-400/40'
                  }`}
                >
                  <div className="w-11 h-11 rounded-2xl bg-teal-500 text-slate-950 flex items-center justify-center shadow-sm">
                    <ShoppingBag className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <span className="text-xs font-black text-slate-900 dark:text-white font-display">
                    فواتير المشتريات
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    توريد البضائع وحسابات العملتين
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsInvoicesMenuOpen(false);
                    handleTabChange('returns');
                  }}
                  className={`col-span-2 p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition active:scale-95 cursor-pointer ${
                    active === 'returns'
                      ? 'bg-cyan-50 dark:bg-cyan-500/15 border-cyan-400 dark:border-cyan-400/60'
                      : 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-800 hover:border-cyan-400/40'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center justify-center">
                      <RotateCcw className="w-5 h-5" />
                    </div>
                    <div className="text-right">
                      <span className="text-xs font-black text-slate-900 dark:text-white font-display block">
                        سجل المرتجعات والاستبدال
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                        مرتجعات الزبائن والموردين وتبديل الأصناف
                      </span>
                    </div>
                  </div>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Quick Action Sheet triggered by Center (+) Neon Cyan FAB */}
      <AnimatePresence>
        {isQuickActionsOpen && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end justify-center transition-all p-3"
            onClick={() => setIsQuickActionsOpen(false)}
            dir="rtl"
          >
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 30, scale: 0.96 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="w-full max-w-sm glass-panel rounded-[32px] p-5 border border-slate-200 dark:border-cyan-500/25 shadow-2xl space-y-4 mb-20"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                  <h3 className="text-base font-black text-slate-900 dark:text-white font-display">
                    عملية سريعة جديدة
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsQuickActionsOpen(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {/* Sale */}
                <button
                  type="button"
                  onClick={() => {
                    setIsQuickActionsOpen(false);
                    handleTabChange('sales');
                    if (onOpenNewInvoice) onOpenNewInvoice();
                  }}
                  className="p-4 rounded-2xl bg-sky-50 dark:bg-cyan-500/10 border border-sky-200 dark:border-cyan-500/30 flex flex-col items-center text-center gap-2 transition active:scale-95 cursor-pointer hover:shadow-xs"
                >
                  <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-sky-500 to-cyan-400 text-slate-950 flex items-center justify-center shadow-xs">
                    <Receipt className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white font-display">
                    فاتورة بيع
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    تسجيل طلبية لمحل
                  </span>
                </button>

                {/* Purchase */}
                <button
                  type="button"
                  onClick={() => {
                    setIsQuickActionsOpen(false);
                    handleTabChange('purchases');
                  }}
                  className="p-4 rounded-2xl bg-teal-50/80 dark:bg-teal-950/30 border border-teal-200/70 dark:border-teal-500/30 flex flex-col items-center text-center gap-2 transition active:scale-95 cursor-pointer hover:shadow-xs"
                >
                  <div className="w-10 h-10 rounded-full bg-teal-500 text-slate-950 flex items-center justify-center shadow-xs">
                    <ShoppingBag className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white font-display">
                    فاتورة شراء
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    توريد من الموردين
                  </span>
                </button>

                {/* Customer Payment */}
                <button
                  type="button"
                  onClick={() => {
                    setIsQuickActionsOpen(false);
                    handleTabChange('customers');
                  }}
                  className="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-500/30 flex flex-col items-center text-center gap-2 transition active:scale-95 cursor-pointer hover:shadow-xs"
                >
                  <div className="w-10 h-10 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center shadow-xs">
                    <ArrowDownLeft className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white font-display">
                    سند قبض
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    تحصيل دفعة نقدية
                  </span>
                </button>

                {/* Expense */}
                <button
                  type="button"
                  onClick={() => {
                    setIsQuickActionsOpen(false);
                    handleTabChange('expenses');
                  }}
                  className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60 flex flex-col items-center text-center gap-2 transition active:scale-95 cursor-pointer hover:shadow-xs"
                >
                  <div className="w-10 h-10 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-xs">
                    <Coins className="w-5 h-5 stroke-[2.5]" />
                  </div>
                  <span className="text-xs font-bold text-slate-900 dark:text-white font-display">
                    مصروف تشغيلي
                  </span>
                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                    تسجيل نفقة أو وقود
                  </span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* "More" Sections Drawer Sheet */}
      <AnimatePresence>
        {isMoreOpen && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end justify-center transition-all p-3"
            onClick={() => setIsMoreOpen(false)}
            dir="rtl"
          >
            <motion.div
              initial={{ opacity: 0, y: 40, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 30, scale: 0.96 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="w-full max-w-sm glass-panel rounded-[32px] p-5 border border-slate-200 dark:border-cyan-500/25 shadow-2xl space-y-4 mb-20 max-h-[75vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-200/80 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-cyan-400" />
                  <h3 className="text-base font-black text-slate-900 dark:text-white font-display">
                    أقسام تطبيق الصادق
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMoreOpen(false)}
                  className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2">
                {secondaryTabs.map((t) => {
                  const Icon = t.icon;
                  const isSelected = active === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setIsMoreOpen(false);
                        handleTabChange(t.id);
                      }}
                      className={`flex items-center justify-between p-3 rounded-2xl border transition active:scale-98 cursor-pointer ${
                        isSelected
                          ? 'bg-sky-50 dark:bg-cyan-500/15 border-sky-400 dark:border-cyan-400/60 shadow-2xs'
                          : 'bg-slate-50/70 dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800 hover:border-cyan-400/40'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isSelected
                              ? 'bg-gradient-to-tr from-sky-500 to-cyan-400 text-slate-950 font-bold'
                              : `${t.color} border border-slate-200/70 dark:border-slate-700/60`
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-bold text-slate-900 dark:text-white font-display">
                            {t.label}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {t.subtitle}
                          </div>
                        </div>
                      </div>

                      {isSelected && (
                        <span className="text-[10px] font-bold text-cyan-800 dark:text-cyan-300 bg-cyan-100 dark:bg-cyan-950/60 px-2 py-0.5 rounded-full shrink-0">
                          النشط
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                {onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMoreOpen(false);
                      onOpenSettings();
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs transition active:scale-95 cursor-pointer font-display"
                  >
                    <SettingsIcon className="w-4 h-4 text-cyan-500" />
                    <span>إعدادات المتجر وطابعة البلوتوث والنسخ الاحتياطي</span>
                  </button>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
