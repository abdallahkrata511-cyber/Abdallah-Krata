import React, { useState, useMemo } from 'react';
import {
  Users,
  UserPlus,
  Search,
  Phone,
  MapPin,
  Coins,
  History,
  ArrowDownLeft,
  Calendar,
  CheckCircle2,
  Trash2,
  Edit2,
  ChevronLeft,
  FileSpreadsheet,
  Download,
  Printer,
  TrendingDown,
  TrendingUp,
  Share2,
  DollarSign,
  Scale,
  AlertCircle,
  Copy,
} from 'lucide-react';
import {
  Customer,
  Invoice,
  CustomerPayment,
  CustomerStatementPaymentDetails,
  AppSettings,
  Currency,
} from '../../types';
import {
  LocalDatabase,
  calculateCustomerPaymentAllocation,
  formatCustomerStatementWhatsAppText,
} from '../../services/db';
import {
  exportCustomerAuditPdf,
  exportCustomerStatementPdf,
  CustomerAuditItem,
  CustomerAuditTotals,
} from '../../services/pdfExport';
import { CurrencyBadge } from '../common/CurrencyBadge';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SmartPickerTrigger } from '../common/SmartPickerTrigger';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';

interface CustomersViewProps {
  customers: Customer[];
  invoices: Invoice[];
  payments: CustomerPayment[];
  settings: AppSettings;
  onAddCustomer: (customer: Omit<Customer, 'id' | 'createdAt'>) => void;
  onUpdateCustomer: (customer: Customer) => void;
  onDeleteCustomer: (customerId: string) => { success: boolean; message: string } | void;
  onAddPayment: (payment: Omit<CustomerPayment, 'id' | 'createdAt'>) => void;
  onDeletePayment: (paymentId: string) => void;
  getCustomerBalance: (customerId: string) => number;
  isAddModalOpenInitially?: boolean;
  isPaymentModalOpenInitially?: boolean;
  onCloseInitialModal?: () => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  customers,
  invoices,
  payments,
  settings,
  onAddCustomer,
  onUpdateCustomer,
  onDeleteCustomer,
  onAddPayment,
  onDeletePayment,
  getCustomerBalance,
  isAddModalOpenInitially = false,
  isPaymentModalOpenInitially = false,
  onCloseInitialModal,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(isAddModalOpenInitially);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  // Payment modal state
  const [isPaymentOpen, setIsPaymentOpen] = useState(isPaymentModalOpenInitially);
  const [paymentCustomerId, setPaymentCustomerId] = useState<string>(
    customers[0]?.id || ''
  );
  const [isPaymentCustomerPickerOpen, setIsPaymentCustomerPickerOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number>(0);
  const [paymentCurrency, setPaymentCurrency] = useState<Currency>(settings.baseCurrency);
  const [paymentExchangeRate, setPaymentExchangeRate] = useState<number>(settings.exchangeRate || 15000);
  const [paymentTargetDebtCurrency, setPaymentTargetDebtCurrency] = useState<'auto' | 'USD' | 'SYP'>('auto');
  const [paymentNotes, setPaymentNotes] = useState<string>('');
  const [isSubmittingPayment, setIsSubmittingPayment] = useState<boolean>(false);

  const rate = settings.exchangeRate || 15000;

  // Active dual balance of customer selected in payment modal
  const selectedCustDual = useMemo(() => {
    if (!paymentCustomerId) return { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };
    return LocalDatabase.getCustomerDualBalance(paymentCustomerId);
  }, [paymentCustomerId, invoices, payments, isPaymentOpen]);

  // Live calculation of payment allocation across debts (PART 11)
  const previewAllocation = useMemo(() => {
    if (paymentAmount <= 0) return null;
    return calculateCustomerPaymentAllocation({
      paymentAmount,
      paymentCurrency,
      customerBalanceSYP: selectedCustDual.syp,
      customerBalanceUSD: selectedCustDual.usd,
      exchangeRate: paymentExchangeRate || rate,
      targetDebtCurrency: paymentTargetDebtCurrency === 'auto' ? undefined : paymentTargetDebtCurrency,
    });
  }, [paymentAmount, paymentCurrency, selectedCustDual, paymentExchangeRate, rate, paymentTargetDebtCurrency]);

  // Selected customer for full statement history view
  const [statementCustomer, setStatementCustomer] = useState<Customer | null>(null);
  const [statementStartDate, setStatementStartDate] = useState<string>('');
  const [statementEndDate, setStatementEndDate] = useState<string>('');
  const [selectedPaymentDetail, setSelectedPaymentDetail] = useState<CustomerStatementPaymentDetails | null>(null);
  const [paymentDeleteError, setPaymentDeleteError] = useState<string | null>(null);
  const [deleteCustomerTarget, setDeleteCustomerTarget] = useState<Customer | null>(null);
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<CustomerPayment | null>(null);
  const [deleteErrorMessage, setDeleteErrorMessage] = useState<string | null>(null);

  // Active debt calculation for customer deletion validation
  const deleteTargetDebt = useMemo(() => {
    if (!deleteCustomerTarget) return { syp: 0, usd: 0, hasDebt: false };
    const dual = LocalDatabase.getCustomerDualBalance(deleteCustomerTarget.id);
    const hasDebt = Math.abs(dual.syp) > 1 || Math.abs(dual.usd) > 0.01;
    return { ...dual, hasDebt };
  }, [deleteCustomerTarget, invoices, payments]);

  // Form fields for customer
  const [name, setName] = useState('');
  const [shopName, setShopName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [initialDebtSYP, setInitialDebtSYP] = useState(0);
  const [initialDebtUSD, setInitialDebtUSD] = useState(0);

  // Customer Audit modal state (Requirement 15)
  const [isCustomerAuditOpen, setIsCustomerAuditOpen] = useState(false);
  const [isExportingAuditPdf, setIsExportingAuditPdf] = useState(false);
  const [auditPdfMsg, setAuditPdfMsg] = useState<string | null>(null);

  // Customer Statement PDF state (Requirement 17)
  const [isExportingCustPdf, setIsExportingCustPdf] = useState(false);
  const [custPdfExportMsg, setCustPdfExportMsg] = useState<string | null>(null);

  // Open add customer
  const handleOpenAddCustomer = () => {
    setEditingCustomer(null);
    setName('');
    setShopName('');
    setPhone('');
    setAddress('');
    setInitialDebtSYP(0);
    setInitialDebtUSD(0);
    setIsAddCustomerOpen(true);
  };

  const handleOpenEditCustomer = (c: Customer) => {
    setEditingCustomer(c);
    setName(c.name);
    setShopName(c.shopName || '');
    setPhone(c.phone || '');
    setAddress(c.address || '');
    const syp = c.initialDebtSYP !== undefined ? c.initialDebtSYP : (c.currency === 'USD' ? 0 : (c.initialDebt || 0));
    const usd = c.initialDebtUSD !== undefined ? c.initialDebtUSD : (c.currency === 'USD' ? (c.initialDebt || 0) : (c.initialDebtUSD || 0));
    setInitialDebtSYP(syp);
    setInitialDebtUSD(usd);
    setIsAddCustomerOpen(true);
  };

  const handleSaveCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    if (editingCustomer) {
      onUpdateCustomer({
        ...editingCustomer,
        name: name.trim(),
        shopName: shopName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        initialDebtSYP,
        initialDebtUSD,
        initialDebt: initialDebtSYP,
        currency: 'SYP',
      });
    } else {
      onAddCustomer({
        name: name.trim(),
        shopName: shopName.trim(),
        phone: phone.trim(),
        address: address.trim(),
        initialDebtSYP,
        initialDebtUSD,
        initialDebt: initialDebtSYP,
        currency: 'SYP',
      });
    }

    setIsAddCustomerOpen(false);
    if (onCloseInitialModal) onCloseInitialModal();
  };

  // Open payment modal
  const handleOpenPayment = (customerId?: string) => {
    if (customerId) setPaymentCustomerId(customerId);
    setPaymentAmount(0);
    setPaymentCurrency(settings.baseCurrency);
    setPaymentExchangeRate(settings.exchangeRate || 15000);
    setPaymentTargetDebtCurrency('auto');
    setPaymentNotes('');
    setIsSubmittingPayment(false);
    setIsPaymentOpen(true);
  };

  const handleSavePayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingPayment || paymentAmount <= 0) return;

    const cust = customers.find((c) => c.id === paymentCustomerId);
    if (!cust) return;

    setIsSubmittingPayment(true);
    try {
      onAddPayment({
        customerId: cust.id,
        customerName: cust.name,
        amount: paymentAmount,
        currency: paymentCurrency,
        exchangeRate: paymentExchangeRate || rate,
        targetDebtCurrency: paymentTargetDebtCurrency === 'auto' ? undefined : paymentTargetDebtCurrency,
        date: new Date().toISOString(),
        paymentMethod: 'cash',
        notes: paymentNotes.trim(),
      });

      setIsPaymentOpen(false);
      if (onCloseInitialModal) onCloseInitialModal();
    } finally {
      setIsSubmittingPayment(false);
    }
  };

  // Search filter with Arabic normalization
  const filteredCustomers = useMemo(() => {
    if (!searchQuery.trim()) return customers;
    const clean = searchQuery
      .trim()
      .toLowerCase()
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي');

    return customers.filter((c) => {
      const cName = c.name
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي');
      const cShop = (c.shopName || '')
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي');
      const cPhone = c.phone || '';

      return cName.includes(clean) || cShop.includes(clean) || cPhone.includes(clean);
    });
  }, [customers, searchQuery]);

  // Total Customer Debt across all customers in dual currency and USD valuation
  const { totalCustSYP, totalCustUSD, totalCustValuationUSD } = useMemo(() => {
    let sypSum = 0;
    let usdSum = 0;
    for (const c of customers) {
      const dual = LocalDatabase.getCustomerDualBalance(c.id);
      sypSum += dual.syp;
      usdSum += dual.usd;
    }
    const valUSD = usdSum + (rate > 0 ? sypSum / rate : 0);
    return {
      totalCustSYP: sypSum,
      totalCustUSD: usdSum,
      totalCustValuationUSD: Number(valUSD.toFixed(2)),
    };
  }, [customers, invoices, payments, rate]);

  // One-Click Comprehensive Customer Audit Data (Requirement 15 & 11)
  const { auditItems, auditTotals } = useMemo(() => {
    let sumSYP = 0;
    let sumUSD = 0;
    let sumCurrentValuationUSD = 0;
    let sumHistoricalUSD = 0;
    let withDebtCount = 0;

    const items: CustomerAuditItem[] = customers.map((c) => {
      const dual = LocalDatabase.getCustomerDualBalance(c.id);
      const balanceSYP = dual.syp;
      const balanceUSD = dual.usd;

      if (balanceSYP !== 0 || balanceUSD !== 0) {
        withDebtCount++;
      }

      sumSYP += balanceSYP;
      sumUSD += balanceUSD;

      // Current USD Valuation (using current exchange rate)
      const currentValuationUSD = Number(
        (balanceUSD + (rate > 0 ? balanceSYP / rate : 0)).toFixed(2)
      );

      // Historical exchange rate & equivalent
      const custInvs = invoices.filter((i) => i.customerId === c.id);
      let histRate = rate;
      if (custInvs.length > 0) {
        const invWithRate = custInvs.find((i) => ((i as any).invoiceExchangeRate || i.exchangeRate || 0) > 0);
        if (invWithRate) {
          histRate = (invWithRate as any).invoiceExchangeRate || invWithRate.exchangeRate || rate;
        }
      }

      const historicalEquivalentUSD = Number(
        (balanceUSD + (histRate > 0 ? balanceSYP / histRate : 0)).toFixed(2)
      );

      const valuationEffectUSD = Number(
        (currentValuationUSD - historicalEquivalentUSD).toFixed(2)
      );

      sumCurrentValuationUSD += currentValuationUSD;
      sumHistoricalUSD += historicalEquivalentUSD;

      return {
        id: c.id,
        name: c.name,
        shopName: c.shopName,
        phone: c.phone,
        balanceSYP,
        balanceUSD,
        currentValuationUSD,
        historicalEquivalentUSD,
        valuationEffectUSD,
      };
    });

    const totalValuationEffectUSD = Number(
      (sumCurrentValuationUSD - sumHistoricalUSD).toFixed(2)
    );

    const totals: CustomerAuditTotals = {
      totalSYP: sumSYP,
      totalUSD: sumUSD,
      totalCurrentValuationUSD: Number(sumCurrentValuationUSD.toFixed(2)),
      totalHistoricalUSD: Number(sumHistoricalUSD.toFixed(2)),
      totalValuationEffectUSD,
      customersWithDebtCount: withDebtCount,
    };

    return { auditItems: items, auditTotals: totals };
  }, [customers, invoices, rate]);

  const handleExportCustomerAudit = async () => {
    setIsExportingAuditPdf(true);
    setAuditPdfMsg(null);
    try {
      const res = await exportCustomerAuditPdf(auditItems, auditTotals, settings, rate);
      if (res.success) {
        setAuditPdfMsg('تم تصدير تقرير جرد العملاء إلى PDF بنجاح ✓');
        setTimeout(() => setAuditPdfMsg(null), 4000);
      } else {
        setAuditPdfMsg(res.error || 'حدث خطأ أثناء التصدير');
        setTimeout(() => setAuditPdfMsg(null), 4000);
      }
    } catch (e: any) {
      console.error(e);
      setAuditPdfMsg('تعذر تصدير تقرير جرد العملاء');
      setTimeout(() => setAuditPdfMsg(null), 4000);
    } finally {
      setIsExportingAuditPdf(false);
    }
  };

  return (
    <div className="space-y-4 pb-20 font-display">
      {/* Top Banner & Stats */}
      <ViewHeader
        title="العملاء وحسابات الديون"
        subtitle="متابعة حسابات المحلات، فواتير الآجل، وتسجيل المقبوضات مع التاريخ والوقت."
        icon={Users}
        actionButton={{
          label: 'إضافة عميل',
          icon: UserPlus,
          onClick: handleOpenAddCustomer,
        }}
        extraActions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsCustomerAuditOpen(true)}
              className="btn-glass-secondary flex items-center gap-1.5 px-3 py-2.5 text-xs sm:text-sm cursor-pointer font-display"
              title="جرد ديون العملاء بضغطة زر واحدة (Customer Audit)"
            >
              <FileSpreadsheet className="w-4 h-4 text-cyan-500 dark:text-cyan-400" />
              <span className="hidden sm:inline">جرد ديون العملاء</span>
              <span className="sm:hidden">جرد العملاء</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenPayment()}
              className="flex items-center gap-1.5 px-3 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-2xl text-xs sm:text-sm shadow-sm transition active:scale-95 cursor-pointer font-display"
            >
              <ArrowDownLeft className="w-4 h-4" />
              <span>تسجيل دفعة</span>
            </button>
          </div>
        }
      />

      {/* Total Debts Card - Multi-Currency & Real-Time Valuation (Requirements 3 & 15) */}
      <div className="glass-card border-rose-500/25 dark:border-rose-500/25 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-display">
        <div>
          <span className="text-xs font-bold text-rose-700 dark:text-rose-300 block">
            إجمالي ديون العملاء المستحقة (لصالح المركز بالليرة والدولار):
          </span>
          <div className="flex flex-wrap items-baseline gap-2 mt-1">
            <span className="text-2xl font-black font-mono tabular-nums text-rose-600 dark:text-rose-400">
              ${totalCustValuationUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">
              (التقييم الحالي بسعر اليوم 1$ = {rate.toLocaleString('en-US')} ل.س)
            </span>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 mt-1 font-mono tabular-nums">
            أصل الديون المسجلة: {totalCustSYP.toLocaleString('en-US')} ل.س {totalCustUSD > 0 ? `+ $${totalCustUSD.toLocaleString('en-US')} دولار` : ''}
          </div>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setIsCustomerAuditOpen(true)}
            className="btn-neon-primary flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs cursor-pointer"
            title="فتح تقرير جرد ديون العملاء الشامل"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>تقرير جرد العملاء (Audit PDF)</span>
          </button>
          <div className="glass-subcard text-xs text-rose-700 dark:text-rose-300 font-bold px-3 py-2 border border-rose-500/25">
            {customers.length} عميل
          </div>
        </div>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400 dark:text-cyan-400/70">
          <Search className="w-5 h-5 stroke-[2.2]" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="البحث باسم العميل، المحل، أو رقم الهاتف..."
          className="glass-input w-full h-12 pr-11 pl-4 text-sm font-display"
        />
      </div>

      {/* Customers List */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {filteredCustomers.map((cust) => {
          const dualBalance = LocalDatabase.getCustomerDualBalance(cust.id);
          const hasDebt = dualBalance.syp > 0 || dualBalance.usd > 0;

          return (
            <div
              key={cust.id}
              className="glass-card p-4 transition flex flex-col justify-between hover:border-cyan-500/35"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-black text-base text-slate-900 dark:text-white leading-snug">
                      {cust.name}
                    </h3>
                    {cust.shopName && (
                      <span className="text-xs font-bold text-blue-700 dark:text-blue-400 block mt-0.5">
                        {cust.shopName}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleOpenEditCustomer(cust)}
                      className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer"
                      title="تعديل العميل"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteCustomerTarget(cust)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-slate-800 rounded-lg transition cursor-pointer"
                      title="حذف العميل"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="mt-2 text-xs text-slate-500 space-y-1">
                  {cust.phone && (
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span dir="ltr">{cust.phone}</span>
                    </div>
                  )}
                  {cust.address && (
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400" />
                      <span>{cust.address}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Debt & Action Footer with Previous Balance */}
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-0.5">
                    الرصيد القائم (ثنائي العملة):
                  </span>
                  <div className="space-y-0.5">
                    {dualBalance.syp !== 0 && (
                      <div className={`text-xs font-bold font-mono ${dualBalance.syp > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        {Math.round(dualBalance.syp).toLocaleString('en-US')} ل.س
                      </div>
                    )}
                    {dualBalance.usd !== 0 && (
                      <div className={`text-xs font-bold font-mono ${dualBalance.usd > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                        ${Number(dualBalance.usd.toFixed(4)).toLocaleString('en-US')} USD
                      </div>
                    )}
                    {dualBalance.creditSYP > 0 && (
                      <div className="text-[11px] font-bold font-mono text-emerald-600 dark:text-emerald-400">
                        رصيد دائن: {Math.round(dualBalance.creditSYP).toLocaleString('en-US')} ل.س
                      </div>
                    )}
                    {dualBalance.creditUSD > 0 && (
                      <div className="text-[11px] font-bold font-mono text-emerald-600 dark:text-emerald-400">
                        رصيد دائن: ${Number(dualBalance.creditUSD.toFixed(4)).toLocaleString('en-US')} USD
                      </div>
                    )}
                    {dualBalance.syp === 0 && dualBalance.usd === 0 && dualBalance.creditSYP === 0 && dualBalance.creditUSD === 0 && (
                      <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        حسابه مسدد بالكامل ✓
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenPayment(cust.id)}
                    className="px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 font-bold rounded-lg text-xs transition cursor-pointer"
                  >
                    قبض دفعة
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStatementStartDate('');
                      setStatementEndDate('');
                      setCustPdfExportMsg(null);
                      setPaymentDeleteError(null);
                      setSelectedPaymentDetail(null);
                      setStatementCustomer(cust);
                    }}
                    className="btn-glass-secondary px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-400" />
                    <span>كشف حساب</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add / Edit Customer Modal */}
      <Modal
        isOpen={isAddCustomerOpen}
        onClose={() => {
          setIsAddCustomerOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title={editingCustomer ? 'تعديل بيانات العميل' : 'إضافة عميل جديد'}
        subtitle="تسجيل اسم المحل والبقالية ورقم الهاتف والدين المسبق"
      >
        <form onSubmit={handleSaveCustomer} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم العميل *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: أبو بشير، عمر القاسم..."
              className="glass-input w-full h-11 px-3 text-sm font-semibold"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم المحل / البقالية
            </label>
            <input
              type="text"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              placeholder="مثال: سوبرماركت البركة، ميني ماركت النور..."
              className="glass-input w-full h-11 px-3 text-sm font-semibold"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                رقم الهاتف
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="09..."
                className="glass-input w-full h-11 px-3 text-sm"
                dir="ltr"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                المنطقة / العنوان
              </label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="شارع، حي، سوق..."
                className="glass-input w-full h-11 px-3 text-sm"
              />
            </div>
          </div>

          <div className="glass-subcard p-3 space-y-3">
            <span className="text-xs font-black text-slate-800 dark:text-slate-200 block">
              الأرصدة الافتتاحية السابقة للعميل (يمكن إدخال العملتين معاً):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  الرصيد الافتتاحي بالليرة السورية (ل.س)
                </label>
                <NumberInput
                  value={initialDebtSYP}
                  onChange={(v) => setInitialDebtSYP(Math.max(0, v))}
                  min={0}
                  step={10000}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                  الرصيد الافتتاحي بالدولار ($)
                </label>
                <NumberInput
                  value={initialDebtUSD}
                  onChange={(v) => setInitialDebtUSD(Math.max(0, v))}
                  min={0}
                  step={1}
                />
              </div>
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              يحفظ كلا الرصيدين بشكل مستقل تماماً في حساب العميل دون إجبار على اختيار عملة واحدة.
            </p>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              className="btn-neon-primary w-full py-3 rounded-xl text-base cursor-pointer"
            >
              {editingCustomer ? 'حفظ التعديلات' : 'إضافة العميل'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal */}
      <Modal
        isOpen={isPaymentOpen}
        onClose={() => {
          setIsPaymentOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title="تسجيل دفعة نقدية من عميل"
        subtitle="سداد دين مع تسجيل التاريخ والوقت وتحديث رصيد العميل فوراً"
      >
        <form onSubmit={handleSavePayment} className="space-y-4">
          <div>
            <SmartPickerTrigger
              label="اختر العميل"
              required
              placeholder="🔍 اضغط للبحث الفوري واختيار العميل..."
              selectedTitle={customers.find((c) => c.id === paymentCustomerId)?.name}
              selectedSubtitle={
                customers.find((c) => c.id === paymentCustomerId)?.shopName ||
                customers.find((c) => c.id === paymentCustomerId)?.phone ||
                undefined
              }
              selectedBadge={(() => {
                if (!paymentCustomerId) return undefined;
                const d = LocalDatabase.getCustomerDualBalance(paymentCustomerId);
                const parts: string[] = [];
                if (d.syp > 0) parts.push(`${Math.round(d.syp).toLocaleString('en-US')} ل.س`);
                if (d.usd > 0) parts.push(`$${Number(d.usd.toFixed(2))} USD`);
                if (parts.length > 0) return `دين: ${parts.join(' + ')}`;
                if (d.creditSYP > 0 || d.creditUSD > 0) return 'رصيد دائن للعميل';
                return undefined;
              })()}
              onClick={() => setIsPaymentCustomerPickerOpen(true)}
            />
          </div>

          {/* Current Customer Balance Overview */}
          {paymentCustomerId && (
            <div className="glass-subcard p-3 space-y-1.5">
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">
                ذمة العميل الحالية (رصيد كل عملة مستقل):
              </span>
              <div className="flex items-center justify-between text-xs font-black">
                <span className="text-slate-800 dark:text-slate-200 font-mono">
                  {Math.round(selectedCustDual.syp).toLocaleString('en-US')} ل.س
                </span>
                <span className="text-cyan-600 dark:text-cyan-400 font-mono">
                  ${Number(selectedCustDual.usd.toFixed(4)).toLocaleString('en-US')} USD
                </span>
              </div>
              {(selectedCustDual.creditSYP > 0 || selectedCustDual.creditUSD > 0) && (
                <div className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 font-mono pt-1 border-t border-slate-200 dark:border-slate-700/60">
                  رصيد دائن متاح للعميل:{' '}
                  {selectedCustDual.creditSYP > 0 ? `${Math.round(selectedCustDual.creditSYP).toLocaleString('en-US')} ل.س ` : ''}
                  {selectedCustDual.creditUSD > 0 ? `$${Number(selectedCustDual.creditUSD.toFixed(4))} USD` : ''}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                المبلغ المقبوض *
              </label>
              <NumberInput
                value={paymentAmount}
                onChange={(v) => setPaymentAmount(Math.max(0, v))}
                min={0}
                step={paymentCurrency === 'USD' ? 5 : 5000}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                عملة الدفعة المقبوضة
              </label>
              <div className="flex h-11 bg-slate-100 dark:bg-slate-900/90 p-1 rounded-xl border border-slate-200 dark:border-cyan-500/20">
                <button
                  type="button"
                  onClick={() => setPaymentCurrency('SYP')}
                  className={`flex-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    paymentCurrency === 'SYP' ? 'bg-cyan-500 text-slate-950 font-black shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  ل.س سوري
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentCurrency('USD')}
                  className={`flex-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                    paymentCurrency === 'USD' ? 'bg-emerald-500 text-slate-950 font-black shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  $ دولار
                </button>
              </div>
            </div>
          </div>

          {/* Cross-currency settlement settings (PART 11) */}
          {(selectedCustDual.usd > 0 || selectedCustDual.syp > 0) && (
            <div className="glass-subcard p-3 border-cyan-500/20 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-bold text-cyan-800 dark:text-cyan-200">
                  سعر صرف تسوية الدفعة (ل.س / 1 $):
                </label>
                <div className="w-28">
                  <NumberInput
                    value={paymentExchangeRate}
                    onChange={(v) => setPaymentExchangeRate(Math.max(1, v))}
                    min={1}
                    step={100}
                    className="h-8 text-xs font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1">
                  توجيه الخصم إلى:
                </label>
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setPaymentTargetDebtCurrency('auto')}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      paymentTargetDebtCurrency === 'auto'
                        ? 'border-cyan-500 bg-cyan-500 text-slate-950 font-black'
                        : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    تلقائي (الأقرب)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentTargetDebtCurrency('USD')}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      paymentTargetDebtCurrency === 'USD'
                        ? 'border-cyan-500 bg-cyan-500 text-slate-950 font-black'
                        : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    خصم دين الدولار ($)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentTargetDebtCurrency('SYP')}
                    className={`py-1.5 px-2 rounded-lg border transition cursor-pointer ${
                      paymentTargetDebtCurrency === 'SYP'
                        ? 'border-cyan-500 bg-cyan-500 text-slate-950 font-black'
                        : 'border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    خصم دين الليرة (ل.س)
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Live Allocation Preview Box (PART 11) */}
          {previewAllocation && (
            <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 rounded-xl space-y-1.5 text-xs">
              <div className="flex items-center justify-between font-bold text-emerald-950 dark:text-emerald-200 border-b border-emerald-200 dark:border-emerald-800/60 pb-1">
                <span>أثر الدفعة على الصندوق والديون:</span>
                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                  سيدخل الصندوق: +{paymentAmount.toLocaleString()} {paymentCurrency === 'USD' ? '$' : 'ل.س'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">المخصوم من دين الليرة:</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    -{Math.round(previewAllocation.sypDebtCovered).toLocaleString('en-US')} ل.س
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">المخصوم من دين الدولار:</span>
                  <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                    -${Number(previewAllocation.usdDebtCovered.toFixed(4)).toLocaleString('en-US')} USD
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">المتبقي على العميل (ليرة):</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                    {Math.round(previewAllocation.remainingSYP).toLocaleString('en-US')} ل.س
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 block">المتبقي على العميل (دولار):</span>
                  <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                    ${Number(previewAllocation.remainingUSD.toFixed(4)).toLocaleString('en-US')} USD
                  </span>
                </div>
              </div>
              {(previewAllocation.creditUSD > 0 || previewAllocation.creditSYP > 0) && (() => {
                const preferUsdCred =
                  (paymentTargetDebtCurrency === 'USD' ||
                    (paymentTargetDebtCurrency !== 'SYP' &&
                      paymentCurrency === 'USD' &&
                      selectedCustDual.syp <= 0)) &&
                  previewAllocation.creditUSD > 0;
                return (
                  <div className="text-[11px] text-purple-700 dark:text-purple-300 pt-1 font-bold font-mono">
                    {preferUsdCred
                      ? `* فائض سُيسجل كرصيد دائن للعميل: $${Number(previewAllocation.creditUSD.toFixed(4)).toLocaleString('en-US')} USD`
                      : `* فائض سُيسجل كرصيد دائن للعميل: ${Math.round(previewAllocation.creditSYP).toLocaleString('en-US')} ل.س ($${previewAllocation.creditUSD.toFixed(2)})`}
                  </div>
                );
              })()}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات أو اسم الشخص المستلم
            </label>
            <input
              type="text"
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
              placeholder="مثال: دفعة نقدية مع المندوب أو تحويل..."
              className="glass-input w-full h-11 px-3 text-xs"
            />
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmittingPayment || paymentAmount <= 0}
              className="btn-neon-primary w-full py-3 rounded-xl text-base disabled:opacity-50 cursor-pointer"
            >
              {isSubmittingPayment ? 'جاري التثبيت...' : 'تثبيت الدفعة وخصم الدين'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Unified Customer Statement History Modal */}
      {statementCustomer && (() => {
        const statementData = LocalDatabase.getCustomerStatement(
          statementCustomer.id,
          statementStartDate || undefined,
          statementEndDate || undefined
        );
        if (!statementData) return null;

        const fmtUsdVal = (n: number) =>
          Number((n || 0).toFixed(4)).toLocaleString('en-US', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 2,
          });

        const handleExportCustomerPdf = async (mode: 'save' | 'share') => {
          setIsExportingCustPdf(true);
          setCustPdfExportMsg(null);
          try {
            const res = await exportCustomerStatementPdf(
              statementData,
              settings,
              rate,
              statementStartDate || undefined,
              statementEndDate || undefined,
              mode
            );
            if (res.success) {
              setCustPdfExportMsg(
                mode === 'share' ? 'تم تجهيز كشف الحساب للمشاركة ✓' : 'تم حفظ كشف الحساب كملف PDF ✓'
              );
              setTimeout(() => setCustPdfExportMsg(null), 4000);
            } else {
              setCustPdfExportMsg(res.error || 'تعذر تصدير كشف الحساب');
              setTimeout(() => setCustPdfExportMsg(null), 4000);
            }
          } catch (e: any) {
            console.error(e);
            setCustPdfExportMsg('حدث خطأ أثناء تصدير كشف الحساب');
            setTimeout(() => setCustPdfExportMsg(null), 4000);
          } finally {
            setIsExportingCustPdf(false);
          }
        };

        const handleCopyStatementWhatsAppText = async () => {
          try {
            const text = formatCustomerStatementWhatsAppText(
              statementData,
              settings,
              rate,
              statementStartDate || undefined,
              statementEndDate || undefined
            );
            if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
              await navigator.clipboard.writeText(text);
            } else {
              const ta = document.createElement('textarea');
              ta.value = text;
              ta.style.position = 'fixed';
              ta.style.opacity = '0';
              document.body.appendChild(ta);
              ta.select();
              document.execCommand('copy');
              document.body.removeChild(ta);
            }
            setCustPdfExportMsg('تم نسخ كشف الحساب نصياً بنجاح — جاهز للصق في واتساب ✓');
            setTimeout(() => setCustPdfExportMsg(null), 4000);
          } catch (err) {
            console.error(err);
            setCustPdfExportMsg('تعذر نسخ نص كشف الحساب إلى الحافظة');
            setTimeout(() => setCustPdfExportMsg(null), 4000);
          }
        };

        return (
          <Modal
            isOpen={!!statementCustomer}
            onClose={() => setStatementCustomer(null)}
            title={`كشف حساب العميل: ${statementCustomer.name}`}
            subtitle={`المحل: ${statementCustomer.shopName || 'بدون'} • الهاتف: ${statementCustomer.phone || 'بدون'}`}
            maxWidth="2xl"
          >
            <div className="space-y-4">
              {paymentDeleteError && (
                <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center justify-between gap-2">
                  <span>⚠️ {paymentDeleteError}</span>
                  <button
                    type="button"
                    onClick={() => setPaymentDeleteError(null)}
                    className="px-2 py-0.5 rounded bg-red-100 dark:bg-red-900/50 text-[11px]"
                  >
                    إغلاق
                  </button>
                </div>
              )}

              {/* Dual-Currency Balance Breakdown Card */}
              <div className="glass-subcard p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700/70 pb-2">
                  <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <span>📊</span>
                    <span>ملخص رصيد العميل التراكمي (ثنائي العملة):</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    سعر الصرف الحالي: 1$ = {rate.toLocaleString('en-US')} ل.س
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  {/* Opening Balance */}
                  <div className="glass-subcard p-2.5">
                    <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block mb-0.5">
                      1. الرصيد الافتتاحي
                    </span>
                    <div className="space-y-0.5 font-mono font-bold text-xs">
                      <div className="text-slate-900 dark:text-slate-100">
                        {Math.round(statementData.openingSYP).toLocaleString('en-US')} <span className="text-[9px] text-slate-400">ل.س</span>
                      </div>
                      <div className="text-blue-600 dark:text-blue-400">
                        ${fmtUsdVal(statementData.openingUSD)} <span className="text-[9px] text-slate-400">USD</span>
                      </div>
                    </div>
                    <span className="text-[9px] text-slate-400 block mt-1">رصيد سابق</span>
                  </div>

                  {/* Invoices */}
                  <div className="p-2.5 bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/50 rounded-xl">
                    <span className="text-[10px] font-bold text-blue-700 dark:text-blue-300 block mb-0.5">
                      + 2. الفواتير
                    </span>
                    <div className="space-y-0.5 font-mono font-bold text-xs">
                      <div className="text-blue-900 dark:text-blue-200">
                        {Math.round(statementData.totalInvoicesSYP).toLocaleString('en-US')} <span className="text-[9px]">ل.س</span>
                      </div>
                      <div className="text-blue-600 dark:text-blue-400">
                        ${fmtUsdVal(statementData.totalInvoicesUSD)} <span className="text-[9px]">USD</span>
                      </div>
                    </div>
                    <span className="text-[9px] text-blue-500">({statementData.totalInvoicesCount} فواتير)</span>
                  </div>

                  {/* Cash Paid */}
                  <div className="p-2.5 bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50 rounded-xl">
                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 block mb-0.5">
                      − 3. إجمالي المقبوضات
                    </span>
                    <div className="space-y-0.5 font-mono font-bold text-xs">
                      <div className="text-emerald-900 dark:text-emerald-200">
                        {Math.round(statementData.totalCashPaidSYP).toLocaleString('en-US')} <span className="text-[9px]">ل.س</span>
                      </div>
                      <div className="text-emerald-600 dark:text-emerald-400">
                        ${fmtUsdVal(statementData.totalCashPaidUSD)} <span className="text-[9px]">USD</span>
                      </div>
                    </div>
                    <span className="text-[9px] text-emerald-600">مبالغ مقبوضة فعلياً</span>
                  </div>

                  {/* Current Balance & Credit */}
                  <div className="p-2.5 bg-red-50/80 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-xl">
                    <span className="text-[10px] font-black text-red-700 dark:text-red-300 block mb-0.5">
                      = الرصيد الحالي
                    </span>
                    <div className="space-y-0.5 font-mono font-bold text-xs">
                      {Math.abs(statementData.currentDebtSYP) > 0.5 && (
                        <div className={statementData.currentDebtSYP > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}>
                          {Math.round(statementData.currentDebtSYP).toLocaleString('en-US')} ل.س
                        </div>
                      )}
                      {Math.abs(statementData.currentDebtUSD) > 0.005 && (
                        <div className={statementData.currentDebtUSD > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-emerald-600 dark:text-emerald-400'}>
                          ${fmtUsdVal(statementData.currentDebtUSD)} USD
                        </div>
                      )}
                      {statementData.availableCreditSYP > 0.5 && (
                        <div className="text-emerald-600 dark:text-emerald-400">
                          دائن: {Math.round(statementData.availableCreditSYP).toLocaleString('en-US')} ل.س
                        </div>
                      )}
                      {statementData.availableCreditUSD > 0.005 && (
                        <div className="text-emerald-600 dark:text-emerald-400">
                          دائن: ${fmtUsdVal(statementData.availableCreditUSD)} USD
                        </div>
                      )}
                      {Math.abs(statementData.currentDebtSYP) <= 0.5 &&
                        Math.abs(statementData.currentDebtUSD) <= 0.005 &&
                        statementData.availableCreditSYP <= 0.5 &&
                        statementData.availableCreditUSD <= 0.005 && (
                          <div className="text-emerald-600 dark:text-emerald-400">0.00 (خالص)</div>
                        )}
                    </div>
                    <span className="text-[9px] font-bold text-red-600 block mt-1">
                      {statementData.currentDebtSYP > 0.5 || statementData.currentDebtUSD > 0.005 ? 'مستحق بذمة العميل' : 'حساب خالص'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Exchange Rate Effect on Customer Debt */}
              {(() => {
                const sypDebt = statementData.currentDebtSYP;
                const usdDebt = statementData.currentDebtUSD;
                if (sypDebt <= 0 && usdDebt <= 0) return null;

                const custInvs = invoices.filter((i) => i.customerId === statementCustomer.id);
                const invWithRate = custInvs.find((i) => ((i as any).invoiceExchangeRate || i.exchangeRate || 0) > 0);
                const historicalRate = (invWithRate as any)?.invoiceExchangeRate || invWithRate?.exchangeRate || rate;

                const historicalUSD = Number((usdDebt + (historicalRate > 0 ? sypDebt / historicalRate : 0)).toFixed(2));
                const currentUSD = Number((usdDebt + (rate > 0 ? sypDebt / rate : 0)).toFixed(2));
                const valuationEffect = Number((currentUSD - historicalUSD).toFixed(2));

                return (
                  <div className="p-3 bg-indigo-50/70 dark:bg-indigo-950/40 rounded-2xl border border-indigo-200 dark:border-indigo-900/50 space-y-2 text-xs">
                    <div className="flex items-center justify-between border-b border-indigo-200/80 dark:border-indigo-900/80 pb-1.5">
                      <span className="font-black text-indigo-950 dark:text-indigo-200 flex items-center gap-1.5 text-xs">
                        <Scale className="w-4 h-4 text-indigo-600" />
                        <span>تقييم الدين وأثر تغير سعر الصرف</span>
                      </span>
                      <span className="font-mono font-black text-indigo-700 dark:text-indigo-300">
                        التقييم الحالي: ${currentUSD.toLocaleString('en-US')} USD
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="text-slate-600 dark:text-slate-300">
                        المعادل التاريخي (1$={historicalRate.toLocaleString('en-US')}): ${historicalUSD}
                      </span>
                      <span className={`font-black ${valuationEffect < 0 ? 'text-red-600 dark:text-red-400' : valuationEffect > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600'}`}>
                        أثر الصرف: {valuationEffect > 0 ? '+' : ''}${valuationEffect} USD
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Date Range Filter */}
              <div className="glass-subcard p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-cyan-500" />
                    <span>تصفية بالفترة:</span>
                  </span>
                  <input
                    type="date"
                    value={statementStartDate}
                    onChange={(e) => setStatementStartDate(e.target.value)}
                    className="glass-input h-8 px-2 text-[11px] font-mono"
                  />
                  <span className="text-slate-400">إلى</span>
                  <input
                    type="date"
                    value={statementEndDate}
                    onChange={(e) => setStatementEndDate(e.target.value)}
                    className="glass-input h-8 px-2 text-[11px] font-mono"
                  />
                  {(statementStartDate || statementEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatementStartDate('');
                        setStatementEndDate('');
                      }}
                      className="px-2 py-1 text-[11px] font-bold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      عرض الكل
                    </button>
                  )}
                </div>
                <span className="text-[11px] text-slate-500 font-mono">
                  {statementData.rows.length} حركة
                </span>
              </div>

              {/* Unified Chronological Ledger */}
              <div className="border border-slate-200 dark:border-cyan-500/20 rounded-2xl overflow-hidden">
                <div className="bg-slate-100 dark:bg-[#081121] px-3 py-2 text-xs font-black text-slate-800 dark:text-cyan-200 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
                  <span>السجل المحاسبي الموحد للحركات</span>
                  <span className="text-[10px] font-normal text-slate-500 dark:text-slate-400">اضغط على أي دفعة لعرض تفاصيل توزيعها</span>
                </div>

                {statementData.rows.length === 0 ? (
                  <p className="text-xs text-slate-400 dark:text-slate-500 text-center py-6 bg-white dark:bg-[#0A1120]">
                    لا توجد حركات مسجلة لهذا العميل في الفترة المحددة
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-80 overflow-y-auto bg-white dark:bg-[#0A1120]/90">
                    {statementData.rows.map((row) => {
                      const badgeMap: Record<string, { label: string; cls: string }> = {
                        opening: { label: 'افتتاحي', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
                        invoice: { label: 'فاتورة', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300' },
                        invoice_split_payment: { label: 'دفعة فاتورة', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
                        credit_applied: { label: 'رصيد دائن', cls: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300' },
                        payment: { label: 'دفعة حساب', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
                        sales_return: { label: 'مرتجع مبيعات', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300' },
                        item_exchange: { label: 'استبدال صنف', cls: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300' },
                      };
                      const badge = badgeMap[row.movementType] || badgeMap.payment;
                      const linkedPayObj = row.paymentId
                        ? payments.find((p) => p.id === row.paymentId)
                        : undefined;

                      return (
                        <div
                          key={row.id}
                          className={`p-3 text-xs space-y-1.5 transition ${
                            row.paymentDetails ? 'hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer' : ''
                          }`}
                          onClick={() => {
                            if (row.paymentDetails) {
                              setSelectedPaymentDetail(row.paymentDetails);
                            }
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-black ${badge.cls}`}>
                                  {badge.label}
                                </span>
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {row.title}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {new Date(row.date).toLocaleString('ar-SY')}
                                </span>
                              </div>
                              {row.movementType === 'invoice' && row.hasDiscount && (row.discount || 0) > 0 && (
                                <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300 font-mono tabular-nums">
                                  المجموع قبل الخصم:{' '}
                                  {row.currency === 'USD'
                                    ? `$${fmtUsdVal(row.subtotal || 0)}`
                                    : `${Math.round(row.subtotal || 0).toLocaleString('en-US')} ل.س`}{' '}
                                  • − الخصم:{' '}
                                  {row.currency === 'USD'
                                    ? `$${fmtUsdVal(row.discount || 0)}`
                                    : `${Math.round(row.discount || 0).toLocaleString('en-US')} ل.س`}
                                </p>
                              )}
                              {row.allocationSummary && (
                                <p className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                                  {row.allocationSummary}
                                </p>
                              )}
                              {row.notes && (
                                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                  ملاحظة: {row.notes}
                                </p>
                              )}
                            </div>

                            <div className="flex items-start gap-2 shrink-0">
                              <div className="text-left font-mono">
                                {(row.sypDebit > 0 || row.sypCredit > 0) && (
                                  <div
                                    className={`font-black ${
                                      row.sypDebit > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {row.sypDebit > 0
                                      ? `+${Math.round(row.sypDebit).toLocaleString('en-US')}`
                                      : `−${Math.round(row.sypCredit).toLocaleString('en-US')}`}{' '}
                                    ل.س
                                  </div>
                                )}
                                {(row.usdDebit > 0 || row.usdCredit > 0) && (
                                  <div
                                    className={`font-black ${
                                      row.usdDebit > 0 ? 'text-blue-600 dark:text-blue-400' : 'text-emerald-600 dark:text-emerald-400'
                                    }`}
                                  >
                                    {row.usdDebit > 0 ? '+' : '−'}${fmtUsdVal(row.usdDebit > 0 ? row.usdDebit : row.usdCredit)}
                                  </div>
                                )}
                                {row.originalAmount !== undefined && row.currency && (row.movementType === 'payment' || row.movementType === 'invoice_split_payment') && (
                                  <span className="text-[10px] text-slate-400 block">
                                    المستلم: {row.currency === 'USD' ? `$${fmtUsdVal(row.originalAmount)}` : `${Math.round(row.originalAmount).toLocaleString('en-US')} ل.س`}
                                  </span>
                                )}
                              </div>

                              {linkedPayObj && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPaymentDeleteError(null);
                                    setDeletePaymentTarget(linkedPayObj);
                                  }}
                                  className="p-1 text-slate-400 hover:text-red-600 transition cursor-pointer"
                                  title="حذف الدفعة وإعادة احتساب الرصيد"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Running Balance After Movement */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/80 text-[10px] font-mono text-slate-500">
                            <span>الرصيد بعد الحركة:</span>
                            <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-300">
                              <span>
                                {Math.round(row.balanceAfterSYP).toLocaleString('en-US')} ل.س • ${fmtUsdVal(row.balanceAfterUSD)}
                              </span>
                              {(row.creditAfterSYP > 0.5 || row.creditAfterUSD > 0.005) && (
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  (دائن: {row.creditAfterSYP > 0.5 ? `${Math.round(row.creditAfterSYP).toLocaleString('en-US')} ل.س ` : ''}{row.creditAfterUSD > 0.005 ? `$${fmtUsdVal(row.creditAfterUSD)}` : ''})
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {custPdfExportMsg && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 font-bold flex items-center justify-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  <span>{custPdfExportMsg}</span>
                </div>
              )}

              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStatementCustomer(null);
                    handleOpenPayment(statementCustomer.id);
                  }}
                  className="flex-1 min-w-[140px] py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                >
                  <ArrowDownLeft className="w-4 h-4" />
                  <span>تسجيل دفعة لهذا العميل</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyStatementWhatsAppText}
                  className="py-3 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black rounded-xl transition text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                >
                  <Copy className="w-4 h-4" />
                  <span>نسخ نصي للواتساب</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportCustomerPdf('save')}
                  disabled={isExportingCustPdf}
                  className="py-3 px-4 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl transition text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{isExportingCustPdf ? 'جاري التصدير...' : 'حفظ PDF'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportCustomerPdf('share')}
                  disabled={isExportingCustPdf}
                  className="btn-neon-primary py-3 px-4 rounded-xl text-xs flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>مشاركة PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setStatementCustomer(null)}
                  className="btn-glass-secondary px-5 py-3 rounded-xl text-xs cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* Payment Allocation Drilldown Modal */}
      {selectedPaymentDetail && (
        <Modal
          isOpen={!!selectedPaymentDetail}
          onClose={() => setSelectedPaymentDetail(null)}
          title="تفاصيل توزيع الدفعة المستلمة"
          subtitle={
            selectedPaymentDetail.invoiceNumber
              ? `مرتبطة بفاتورة المبيعات: ${selectedPaymentDetail.invoiceNumber}`
              : 'دفعة حساب مستقلة للعميل'
          }
          maxWidth="md"
        >
          <div className="space-y-3 text-xs">
            <div className="glass-subcard p-3 space-y-2">
              <div className="flex justify-between">
                <span className="text-slate-500">المبلغ المستلم فعلياً:</span>
                <span className="font-mono font-black text-emerald-700 dark:text-emerald-400">
                  {selectedPaymentDetail.originalAmount.toLocaleString('en-US')}{' '}
                  {selectedPaymentDetail.originalCurrency === 'USD' ? '$' : 'ل.س'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">طريقة الدفع:</span>
                <span className="font-bold">
                  {selectedPaymentDetail.paymentMethod === 'transfer' ? 'حوالة' : 'نقداً'}
                </span>
              </div>
              {selectedPaymentDetail.exchangeRate && (
                <div className="flex justify-between">
                  <span className="text-slate-500">سعر الصرف المطبق:</span>
                  <span className="font-mono font-bold">
                    1$ = {selectedPaymentDetail.exchangeRate.toLocaleString('en-US')} ل.س
                  </span>
                </div>
              )}
            </div>

            <div className="glass-subcard p-3 space-y-2">
              <div className="font-black text-slate-800 dark:text-slate-200 border-b border-slate-100 dark:border-slate-800 pb-1">
                توزيع المبلغ على الحسابات:
              </div>
              {selectedPaymentDetail.toCurrentInvoice > 0.0001 && (
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>• مخصص للفاتورة الحالية:</span>
                  <span className="font-mono font-bold">
                    {selectedPaymentDetail.toCurrentInvoice.toLocaleString('en-US')}{' '}
                    {selectedPaymentDetail.toCurrentInvoiceCurrency === 'USD' ? '$' : 'ل.س'}
                  </span>
                </div>
              )}
              {selectedPaymentDetail.toOldUSD > 0.0001 && (
                <div className="flex justify-between text-blue-700 dark:text-blue-400">
                  <span>• مخصص لسداد دين الدولار السابق:</span>
                  <span className="font-mono font-bold">${selectedPaymentDetail.toOldUSD.toLocaleString('en-US')} USD</span>
                </div>
              )}
              {selectedPaymentDetail.toOldSYP > 0.5 && (
                <div className="flex justify-between text-blue-700 dark:text-blue-400">
                  <span>• مخصص لسداد دين الليرة السابق:</span>
                  <span className="font-mono font-bold">{Math.round(selectedPaymentDetail.toOldSYP).toLocaleString('en-US')} ل.س</span>
                </div>
              )}
              {selectedPaymentDetail.creditCreated > 0.0001 && (
                <div className="flex justify-between text-purple-700 dark:text-purple-400">
                  <span>• فائض محفوظ كرصيد دائن:</span>
                  <span className="font-mono font-bold">
                    {selectedPaymentDetail.creditCreated.toLocaleString('en-US')}{' '}
                    {selectedPaymentDetail.creditCreatedCurrency === 'USD' ? '$' : 'ل.س'}
                  </span>
                </div>
              )}
              {selectedPaymentDetail.notes && (
                <div className="pt-1 border-t border-slate-100 dark:border-slate-800 text-slate-500">
                  ملاحظات: {selectedPaymentDetail.notes}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              {selectedPaymentDetail.paymentId && (() => {
                const payObj = payments.find((p) => p.id === selectedPaymentDetail.paymentId);
                if (!payObj) return null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPaymentDetail(null);
                      setPaymentDeleteError(null);
                      setDeletePaymentTarget(payObj);
                    }}
                    className="px-4 py-2 bg-red-50 hover:bg-red-100 text-red-700 font-bold rounded-xl text-xs cursor-pointer"
                  >
                    حذف الدفعة
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => setSelectedPaymentDetail(null)}
                className="px-5 py-2 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-xs cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Payment Customer Smart Picker Modal */}
      <SmartPickerModal<Customer>
        isOpen={isPaymentCustomerPickerOpen}
        onClose={() => setIsPaymentCustomerPickerOpen(false)}
        title="اختر العميل لتسجيل الدفعة"
        placeholder="🔍 ابحث باسم العميل أو المحل أو الهاتف..."
        items={customers}
        selectedId={paymentCustomerId}
        getItemId={(c) => c.id}
        getItemTitle={(c) => c.name}
        getItemSubtitle={(c) => {
          const parts = [];
          if (c.shopName) parts.push(`المحل: ${c.shopName}`);
          if (c.phone) parts.push(`هاتف: ${c.phone}`);
          return parts.join(' • ');
        }}
        getItemBadge={(c) => {
          const dual = LocalDatabase.getCustomerDualBalance(c.id);
          const parts: string[] = [];
          if (dual.syp > 0) parts.push(`${Math.round(dual.syp).toLocaleString('en-US')} ل.س`);
          if (dual.usd > 0) parts.push(`$${Number(dual.usd.toFixed(2))} USD`);
          if (parts.length > 0) {
            return {
              text: `دين: ${parts.join(' + ')}`,
              color: 'amber',
            };
          }
          if (dual.creditSYP > 0 || dual.creditUSD > 0) {
            const credParts: string[] = [];
            if (dual.creditSYP > 0) credParts.push(`${Math.round(dual.creditSYP).toLocaleString('en-US')} ل.س`);
            if (dual.creditUSD > 0) credParts.push(`$${Number(dual.creditUSD.toFixed(2))} USD`);
            return {
              text: `دائن: ${credParts.join(' + ')}`,
              color: 'emerald',
            };
          }
          return { text: 'خالص', color: 'emerald' };
        }}
        getSearchTerms={(c) => [c.name, c.shopName || '', c.phone || '', c.address || '']}
        onSelect={(c) => {
          setPaymentCustomerId(c.id);
          setIsPaymentCustomerPickerOpen(false);
        }}
      />

      {/* Confirm Customer Delete Modal with Active Debt Protection */}
      {deleteCustomerTarget && (
        <Modal
          isOpen={!!deleteCustomerTarget}
          onClose={() => {
            setDeleteCustomerTarget(null);
            setDeleteErrorMessage(null);
          }}
          title={deleteTargetDebt.hasDebt ? 'تعذر حذف العميل (ديون نشطة)' : 'تأكيد حذف العميل'}
          subtitle={deleteTargetDebt.hasDebt ? 'حماية الحسابات والذمم المالية النشطة' : 'حذف ذري وآمن لسجل العميل'}
          maxWidth="sm"
        >
          <div className="space-y-4 pt-1 font-display">
            {deleteTargetDebt.hasDebt ? (
              <div className="p-4 bg-amber-50 dark:bg-amber-950/40 rounded-2xl border border-amber-200 dark:border-amber-800 flex items-start gap-3">
                <div className="p-2.5 bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 rounded-xl shrink-0 mt-0.5">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="space-y-1.5 text-xs text-right flex-1">
                  <h4 className="font-black text-sm text-slate-900 dark:text-white">
                    لا يمكن حذف هذا العميل لوجود ذمم أو ديون نشطة
                  </h4>
                  <p className="font-bold text-amber-800 dark:text-amber-300">
                    العميل: {deleteCustomerTarget.name}
                  </p>
                  <div className="glass-subcard p-2 font-mono text-amber-700 dark:text-amber-400 font-bold">
                    الرصيد المتبقي:{' '}
                    {deleteTargetDebt.syp !== 0 && `${Math.round(deleteTargetDebt.syp).toLocaleString('en-US')} ل.س`}
                    {deleteTargetDebt.syp !== 0 && deleteTargetDebt.usd !== 0 && ' + '}
                    {deleteTargetDebt.usd !== 0 && `${deleteTargetDebt.usd.toFixed(2)} $`}
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                    لحماية الدفاتر المحاسبية، يجب سداد أو تصفية كافة الفواتير والذمم النشطة قبل حذف العميل.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-4 bg-red-50 dark:bg-red-950/40 rounded-2xl border border-red-200 dark:border-red-900/60 flex items-start gap-3">
                <div className="p-2.5 bg-red-100 dark:bg-red-900/60 text-red-600 dark:text-red-400 rounded-xl shrink-0 mt-0.5">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div className="space-y-1.5 text-xs text-right flex-1">
                  <h4 className="font-black text-sm text-slate-900 dark:text-white">
                    هل أنت متأكد من حذف هذا العميل؟
                  </h4>
                  <p className="font-bold text-red-700 dark:text-red-400">
                    {deleteCustomerTarget.name} {deleteCustomerTarget.shopName ? `(${deleteCustomerTarget.shopName})` : ''}
                  </p>
                  <p className="text-emerald-700 dark:text-emerald-400 font-semibold">
                    ✓ رصيد العميل مسدد بالكامل (0). سيتم حذف العميل وكافة سجلاته المرتبطة بشكل ذري دون ترك سجلات معلقة.
                  </p>
                </div>
              </div>
            )}

            {deleteErrorMessage && (
              <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold">
                {deleteErrorMessage}
              </div>
            )}

            <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setDeleteCustomerTarget(null);
                  setDeleteErrorMessage(null);
                }}
                className="flex-1 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
              >
                {deleteTargetDebt.hasDebt ? 'حسناً، فهمت' : 'إلغاء التراجع'}
              </button>

              {!deleteTargetDebt.hasDebt && (
                <button
                  type="button"
                  onClick={() => {
                    if (deleteCustomerTarget) {
                      const res = onDeleteCustomer(deleteCustomerTarget.id);
                      if (res && !res.success) {
                        setDeleteErrorMessage(res.message);
                        return;
                      }
                      setDeleteCustomerTarget(null);
                      setDeleteErrorMessage(null);
                    }
                  }}
                  className="flex-1 py-2.5 px-4 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-black rounded-xl text-xs transition shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>تأكيد الحذف الذري</span>
                </button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* Confirm Customer Payment Delete Modal */}
      <ConfirmDeleteModal
        isOpen={!!deletePaymentTarget}
        onClose={() => setDeletePaymentTarget(null)}
        onConfirm={() => {
          if (deletePaymentTarget) {
            try {
              setPaymentDeleteError(null);
              onDeletePayment(deletePaymentTarget.id);
              setDeletePaymentTarget(null);
            } catch (err: any) {
              setPaymentDeleteError(
                err?.message || 'لا يمكن حذف هذه الدفعة لأنها مرتبطة برصيد دائن تم استخدامه في فاتورة لاحقة.'
              );
              setDeletePaymentTarget(null);
            }
          }
        }}
        title="حذف الدفعة المستلمة"
        description={
          deletePaymentTarget?.relatedInvoiceId
            ? `هذه الدفعة بقيمة (${deletePaymentTarget?.amount.toLocaleString('en-US')} ${deletePaymentTarget?.currency}) مرتبطة بالفاتورة (${deletePaymentTarget?.invoiceNumber || ''}). عند حذفها سيتم استرجاع دين العميل وتعديل الصندوق دون المساس بأصناف الفاتورة.`
            : `هل أنت متأكد من حذف هذه الدفعة بقيمة (${deletePaymentTarget?.amount.toLocaleString('en-US')} ${deletePaymentTarget?.currency})؟ سيتم إعادة المبلغ تلقائياً إلى رصيد دين العميل وتصحيح رصيد الصندوق.`
        }
        confirmText="نعم، احذف الدفعة وأعد احتساب الدين"
      />

      {/* Requirement 15: One-Click Customer Audit Modal */}
      {isCustomerAuditOpen && (
        <Modal
          isOpen={isCustomerAuditOpen}
          onClose={() => setIsCustomerAuditOpen(false)}
          title="جرد وتدقيق ديون العملاء وأثر سعر الصرف (Customer Audit)"
          subtitle={`كشف فوري لجميع العملاء (${customers.length} عميل) • العملة الأصلية والتقييم وأثر تغير سعر الصرف`}
          maxWidth="2xl"
        >
          <div className="space-y-4">
            {/* Top Notification */}
            {auditPdfMsg && (
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 font-bold flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>{auditPdfMsg}</span>
              </div>
            )}

            {/* Action Bar & Rate Header */}
            <div className="glass-subcard p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-600 dark:text-slate-400">سعر الصرف المعتمد للجرد:</span>
                <span className="glass-input font-mono font-black text-cyan-700 dark:text-cyan-400 px-2.5 py-1 rounded-lg">
                  1$ = {rate.toLocaleString('en-US')} ل.س
                </span>
                <span className="text-[11px] text-slate-400">({auditTotals.customersWithDebtCount} عملاء بذمتهم أرصدة)</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCustomerAudit}
                  disabled={isExportingAuditPdf}
                  className="btn-neon-primary flex items-center gap-1.5 px-3.5 py-2 rounded-xl disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isExportingAuditPdf ? 'جاري إنشاء PDF...' : 'تصدير PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="btn-glass-secondary flex items-center gap-1.5 px-3 py-2 rounded-xl cursor-pointer"
                  title="طباعة تقرير جرد العملاء"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
              </div>
            </div>

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center text-xs">
              <div className="glass-subcard p-3">
                <span className="text-[10px] text-slate-400 block mb-0.5 font-bold">إجمالي ديون الليرة (SYP):</span>
                <span className="text-sm font-black font-mono text-slate-900 dark:text-slate-100 block">
                  {auditTotals.totalSYP.toLocaleString('en-US')}
                </span>
                <span className="text-[9px] text-slate-400">ليرة سورية</span>
              </div>

              <div className="glass-subcard p-3">
                <span className="text-[10px] text-cyan-600 dark:text-cyan-400 block mb-0.5 font-bold">إجمالي ديون الدولار (USD):</span>
                <span className="text-sm font-black font-mono text-cyan-600 dark:text-cyan-400 block">
                  ${auditTotals.totalUSD.toLocaleString('en-US')}
                </span>
                <span className="text-[9px] text-slate-400">دولار أمريكي</span>
              </div>

              <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-xl border border-emerald-200 dark:border-emerald-500/25">
                <span className="text-[10px] text-emerald-800 dark:text-emerald-300 block mb-0.5 font-bold">التقييم الحالي بالدولار:</span>
                <span className="text-base font-black font-mono text-emerald-700 dark:text-emerald-300 block">
                  ${auditTotals.totalCurrentValuationUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                </span>
                <span className="text-[9px] text-emerald-600 dark:text-emerald-400">قيمة الديون الفعلية</span>
              </div>

              <div className="glass-subcard p-3 border-cyan-500/20">
                <span className="text-[10px] text-cyan-800 dark:text-cyan-300 block mb-0.5 font-bold">أثر تغير سعر الصرف:</span>
                <span className={`text-base font-black font-mono block ${auditTotals.totalValuationEffectUSD < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {auditTotals.totalValuationEffectUSD > 0 ? '+' : ''}${auditTotals.totalValuationEffectUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                </span>
                <span className="text-[9px] text-slate-400">فارق الصرف التراكمي</span>
              </div>
            </div>

            {/* Detailed Table */}
            <div className="border border-slate-200 dark:border-cyan-500/20 rounded-xl overflow-hidden">
              <div className="bg-slate-900 dark:bg-[#081121] text-white px-3 py-2 text-xs font-bold flex justify-between items-center border-b border-slate-800">
                <span>جدول جرد ديون كافة العملاء ({auditItems.length})</span>
                <span className="text-[11px] text-slate-400">الأرصدة الأصلية والقيمة الحالية بالدولار</span>
              </div>

              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-right text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-[#0B1528] text-[11px] font-bold text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                      <th className="p-2 text-center">#</th>
                      <th className="p-2">اسم العميل والمحل</th>
                      <th className="p-2 text-center">رصيد ل.س</th>
                      <th className="p-2 text-center">رصيد دولار</th>
                      <th className="p-2 text-center">المعادل التاريخي ($)</th>
                      <th className="p-2 text-center">التقييم الحالي ($)</th>
                      <th className="p-2 text-left">أثر الصرف ($)</th>
                      <th className="p-2 text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                    {auditItems.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="p-6 text-center text-slate-400">
                          لا يوجد عملاء مسجلين
                        </td>
                      </tr>
                    ) : (
                      auditItems.map((c, idx) => {
                        const hasDebt = c.balanceSYP !== 0 || c.balanceUSD !== 0;
                        const effectSign = c.valuationEffectUSD > 0 ? '+' : '';
                        const effectColor = c.valuationEffectUSD < 0 ? 'text-rose-600 dark:text-rose-400' : c.valuationEffectUSD > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400';

                        return (
                          <tr
                            key={c.id}
                            className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${hasDebt ? 'bg-white dark:bg-[#0A1120]' : 'bg-slate-50/50 dark:bg-[#0A1120]/40 text-slate-400'}`}
                          >
                            <td className="p-2 text-center text-slate-400">{idx + 1}</td>
                            <td className="p-2 font-bold font-sans text-slate-900 dark:text-slate-100">
                              <div>{c.name}</div>
                              {c.shopName && (
                                <span className="text-[10px] text-slate-400 block font-normal">
                                  {c.shopName}
                                </span>
                              )}
                            </td>
                            <td className="p-2 text-center text-slate-800 dark:text-slate-200">
                              {c.balanceSYP !== 0 ? `${c.balanceSYP.toLocaleString('en-US')} ل.س` : '-'}
                            </td>
                            <td className="p-2 text-center text-blue-600 dark:text-blue-400 font-bold">
                              {c.balanceUSD !== 0 ? `$${c.balanceUSD.toLocaleString('en-US')}` : '-'}
                            </td>
                            <td className="p-2 text-center text-slate-500">
                              ${c.historicalEquivalentUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                            </td>
                            <td className="p-2 text-center font-black text-slate-900 dark:text-slate-100">
                              ${c.currentValuationUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                            </td>
                            <td className={`p-2 text-left font-bold ${effectColor}`}>
                              {c.valuationEffectUSD !== 0 ? `${effectSign}$${c.valuationEffectUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}` : '$0.0'}
                            </td>
                            <td className="p-2 text-center font-sans">
                              <button
                                type="button"
                                onClick={() => {
                                  setIsCustomerAuditOpen(false);
                                  const cust = customers.find((x) => x.id === c.id);
                                  if (cust) setStatementCustomer(cust);
                                }}
                                className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded text-[10px] font-bold"
                              >
                                كشف
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Note & Close button */}
            <div className="pt-2 flex justify-between items-center">
              <span className="text-[11px] text-slate-400">
                ملاحظة: الفواتير الأصلية لا تتغير قيمتها المحررة بها، وإنما يتغير التقييم الحالي بالدولار وفق سعر صرف اليوم.
              </span>
              <button
                type="button"
                onClick={() => setIsCustomerAuditOpen(false)}
                className="px-5 py-2.5 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 text-slate-800 dark:text-slate-200 font-bold rounded-xl text-xs"
              >
                إغلاق
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
