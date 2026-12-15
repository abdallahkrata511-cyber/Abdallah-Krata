import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Package,
  Users,
  Search,
  Calendar,
  FileText,
  Receipt,
  ArrowLeftRight,
} from 'lucide-react';
import {
  Invoice,
  Product,
  Customer,
  AppSettings,
} from '../../types';
import { LocalDatabase } from '../../services/db';
import { ViewHeader } from '../common/ViewHeader';
import { Modal } from '../common/Modal';
import { SmartPickerModal } from '../common/SmartPickerModal';
import { SmartPickerTrigger } from '../common/SmartPickerTrigger';
import { ThermalReceipt } from '../sales/ThermalReceipt';

interface ReportsViewProps {
  invoices: Invoice[];
  products: Product[];
  customers: Customer[];
  settings: AppSettings;
}

type ReportMode = 'product_to_customers' | 'customer_to_products';

export const ReportsView: React.FC<ReportsViewProps> = ({
  invoices,
  products,
  customers,
  settings,
}) => {
  const [mode, setMode] = useState<ReportMode>('product_to_customers');
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(customers[0]?.id || '');
  const [productSearch, setProductSearch] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const [isProductPickerOpen, setIsProductPickerOpen] = useState(false);
  const [isCustomerPickerOpen, setIsCustomerPickerOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null);

  const productReport = useMemo(() => {
    return LocalDatabase.getProductSalesReport({
      productId: selectedProductId || undefined,
      customerId: mode === 'product_to_customers' ? undefined : selectedCustomerId || undefined,
      productSearch: mode === 'product_to_customers' ? productSearch : undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    });
  }, [invoices, products, customers, mode, selectedProductId, selectedCustomerId, productSearch, startDate, endDate]);

  const customerReport = useMemo(() => {
    if (mode !== 'customer_to_products' || !selectedCustomerId) return null;
    return LocalDatabase.getCustomerPurchasesReport({
      customerId: selectedCustomerId,
      productId: selectedProductId || undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
    });
  }, [invoices, products, customers, mode, selectedCustomerId, selectedProductId, startDate, endDate]);

  const activeRows = mode === 'product_to_customers' ? productReport.rows : customerReport?.rows || [];
  const summaryStats =
    mode === 'product_to_customers'
      ? {
          totalCartons: productReport.totalCartons,
          totalLoosePieces: productReport.totalLoosePieces,
          totalNormalizedPieces: productReport.totalNormalizedPieces,
          totalInvoicesCount: productReport.totalInvoicesCount,
          totalSalesSYP: productReport.totalSalesSYP,
          totalSalesUSD: productReport.totalSalesUSD,
          totalPaidSYP: productReport.totalPaidSYP,
          totalPaidUSD: productReport.totalPaidUSD,
          counterLabel: 'عدد العملاء المشترين',
          counterValue: productReport.uniqueCustomersCount,
        }
      : {
          totalCartons: customerReport?.totalCartons || 0,
          totalLoosePieces: customerReport?.totalLoosePieces || 0,
          totalNormalizedPieces: customerReport?.totalNormalizedPieces || 0,
          totalInvoicesCount: customerReport?.totalInvoicesCount || 0,
          totalSalesSYP: customerReport?.totalSalesSYP || 0,
          totalSalesUSD: customerReport?.totalSalesUSD || 0,
          totalPaidSYP: customerReport?.totalPaidSYP || 0,
          totalPaidUSD: customerReport?.totalPaidUSD || 0,
          counterLabel: 'عدد الأصناف المشتراة',
          counterValue: customerReport?.rows.length || 0,
        };

  const formatMoney = (syp: number, usd: number) => {
    const parts: string[] = [];
    if (syp > 0) parts.push(`${Math.round(syp).toLocaleString('en-US')} ل.س`);
    if (usd > 0) parts.push(`$${Number(usd.toFixed(2)).toLocaleString('en-US')}`);
    return parts.length > 0 ? parts.join(' + ') : '0';
  };

  return (
    <div className="space-y-4 pb-24 font-display">
      <ViewHeader
        title="تقارير المبيعات حسب المنتج والعميل"
        subtitle="استعلام دقيق من الفواتير التاريخية (كراتين، قطع، مبالغ، وفواتير أصلية)."
        icon={BarChart3}
      />

      {/* Mode Switcher */}
      <div className="glass-card p-1.5 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => setMode('product_to_customers')}
          className={`py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition cursor-pointer ${
            mode === 'product_to_customers'
              ? 'btn-neon-primary'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>مبيعات منتج حسب العملاء</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('customer_to_products');
            if (!selectedCustomerId && customers[0]) {
              setSelectedCustomerId(customers[0].id);
            }
          }}
          className={`py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition cursor-pointer ${
            mode === 'customer_to_products'
              ? 'btn-neon-primary'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>مشتريات عميل حسب المنتجات</span>
        </button>
      </div>

      {/* Filters Panel */}
      <div className="glass-card rounded-2xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {mode === 'product_to_customers' ? (
            <>
              <div>
                <SmartPickerTrigger
                  label="تصفية بصنف محدد (أو كل الأصناف)"
                  placeholder="كل الأصناف (أو اضغط لاختيار صنف)..."
                  selectedTitle={products.find((p) => p.id === selectedProductId)?.name}
                  onClick={() => setIsProductPickerOpen(true)}
                  onClear={selectedProductId ? () => setSelectedProductId('') : undefined}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  بحث سريع باسم المنتج (مثال: رينزو)
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="اكتب اسم المنتج أو جزءاً منه..."
                    className="glass-input w-full h-11 pr-9 pl-3 rounded-xl text-sm"
                  />
                </div>
              </div>
            </>
          ) : (
            <>
              <div>
                <SmartPickerTrigger
                  label="اختر العميل"
                  required
                  placeholder="اضغط لاختيار العميل..."
                  selectedTitle={customers.find((c) => c.id === selectedCustomerId)?.name}
                  selectedSubtitle={customers.find((c) => c.id === selectedCustomerId)?.shopName}
                  onClick={() => setIsCustomerPickerOpen(true)}
                />
              </div>

              <div>
                <SmartPickerTrigger
                  label="تصفية بصنف محدد (اختياري)"
                  placeholder="كافة الأصناف التي اشتراها العميل..."
                  selectedTitle={products.find((p) => p.id === selectedProductId)?.name}
                  onClick={() => setIsProductPickerOpen(true)}
                  onClear={selectedProductId ? () => setSelectedProductId('') : undefined}
                />
              </div>
            </>
          )}
        </div>

        {/* Date Period Filter */}
        <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-cyan-500" />
              <span>الفترة:</span>
            </span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="glass-input h-9 px-2.5 rounded-lg text-xs font-mono"
            />
            <span className="text-slate-400">إلى</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="glass-input h-9 px-2.5 rounded-lg text-xs font-mono"
            />
            {(startDate || endDate || selectedProductId || productSearch) && (
              <button
                type="button"
                onClick={() => {
                  setStartDate('');
                  setEndDate('');
                  setSelectedProductId('');
                  setProductSearch('');
                }}
                className="btn-glass-secondary px-2.5 py-1.5 rounded-lg text-cyan-600 dark:text-cyan-400 font-bold cursor-pointer"
              >
                إعادة ضبط الفلاتر
              </button>
            )}
          </div>
          <span className="text-[11px] text-slate-400 font-mono">
            {activeRows.length} نتيجة
          </span>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
        <div className="glass-card p-3.5 rounded-2xl">
          <span className="text-[11px] font-sans font-bold text-slate-500 dark:text-slate-400 block">
            إجمالي الكمية المباعة
          </span>
          <div className="text-base font-black text-cyan-600 dark:text-cyan-300 mt-0.5">
            {summaryStats.totalCartons} كرتونة
            {summaryStats.totalLoosePieces > 0 ? ` + ${summaryStats.totalLoosePieces} ق` : ''}
          </div>
          <span className="text-[10px] text-slate-400">
            ({summaryStats.totalNormalizedPieces.toLocaleString('en-US')} قطعة)
          </span>
        </div>

        <div className="glass-card p-3.5 rounded-2xl">
          <span className="text-[11px] font-sans font-bold text-slate-500 dark:text-slate-400 block">
            {summaryStats.counterLabel} / الفواتير
          </span>
          <div className="text-base font-black text-slate-900 dark:text-white mt-0.5">
            {summaryStats.counterValue} · {summaryStats.totalInvoicesCount} فاتورة
          </div>
          <span className="text-[10px] text-slate-400">سجل الفواتير التاريخي</span>
        </div>

        <div className="glass-card p-3.5 rounded-2xl">
          <span className="text-[11px] font-sans font-bold text-slate-500 dark:text-slate-400 block">
            إجمالي قيمة المبيعات
          </span>
          <div className="text-sm font-black text-sky-600 dark:text-sky-300 mt-0.5">
            {formatMoney(summaryStats.totalSalesSYP, summaryStats.totalSalesUSD)}
          </div>
        </div>

        <div className="glass-card p-3.5 rounded-2xl">
          <span className="text-[11px] font-sans font-bold text-slate-500 dark:text-slate-400 block">
            المبالغ المدفوعة
          </span>
          <div className="text-sm font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
            {formatMoney(summaryStats.totalPaidSYP, summaryStats.totalPaidUSD)}
          </div>
        </div>
      </div>

      {/* Report Rows */}
      {activeRows.length === 0 ? (
        <div className="glass-card p-8 rounded-2xl text-center text-slate-500 dark:text-slate-400">
          <FileText className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
          <p className="text-sm font-bold">لا توجد مبيعات مطابقة لمعايير التقرير المحددة</p>
          <p className="text-xs text-slate-400 mt-1">
            جرب تغيير المنتج أو العميل أو توسيع نطاق التاريخ
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {activeRows.map((row) => {
            const isExpanded = expandedRowKey === row.key;
            return (
              <div
                key={row.key}
                className="glass-card rounded-2xl p-4 space-y-3 transition"
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (row.invoices.length === 1) {
                      setSelectedInvoice(row.invoices[0]);
                    } else {
                      setExpandedRowKey(isExpanded ? null : row.key);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      if (row.invoices.length === 1) {
                        setSelectedInvoice(row.invoices[0]);
                      } else {
                        setExpandedRowKey(isExpanded ? null : row.key);
                      }
                    }
                  }}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-black text-base text-slate-900 dark:text-white">
                        {mode === 'product_to_customers' ? row.customerName : row.productName}
                      </h3>
                      <span className="text-xs text-cyan-600 dark:text-cyan-400 font-bold">
                        {mode === 'product_to_customers' ? `· ${row.productName}` : `· ${row.customerName}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                      <span className="font-bold text-slate-800 dark:text-slate-200 font-sans">
                        الكمية: {row.totalCartons} {row.unit}
                        {row.totalLoosePieces > 0 ? ` و ${row.totalLoosePieces} قطعة` : ''}
                      </span>
                      <span>·</span>
                      <span>{row.totalNormalizedPieces.toLocaleString('en-US')} قطعة</span>
                      <span>·</span>
                      <span>{row.invoiceCount} فاتورة</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 font-mono tabular-nums">
                    <div className="text-left">
                      <div className="text-[10px] font-sans text-slate-400">قيمة المشتريات:</div>
                      <div className="text-sm font-black text-slate-900 dark:text-cyan-300">
                        {formatMoney(row.totalSalesSYP, row.totalSalesUSD)}
                      </div>
                      <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                        مدفوع: {formatMoney(row.paidSYP, row.paidUSD)}
                      </div>
                    </div>

                    <ArrowLeftRight className="w-4 h-4 text-slate-400 shrink-0 hidden sm:block" />
                  </div>
                </div>

                {/* Clickable Invoice Pills */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[11px] text-slate-400 ml-1">الفواتير الأصلية:</span>
                  {(isExpanded ? row.invoices : row.invoices.slice(0, 5)).map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedInvoice(inv);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/25 text-cyan-700 dark:text-cyan-300 text-[11px] font-mono font-bold transition cursor-pointer"
                    >
                      <Receipt className="w-3 h-3" />
                      <span>{inv.invoiceNumber}</span>
                      <span className="opacity-70">
                        ({new Date(inv.date).toLocaleDateString('ar-SY')})
                      </span>
                    </button>
                  ))}
                  {!isExpanded && row.invoices.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setExpandedRowKey(row.key)}
                      className="text-[11px] font-bold text-sky-500 hover:underline px-2 py-1 cursor-pointer"
                    >
                      +{row.invoices.length - 5} فواتير أخرى
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Product Smart Picker */}
      <SmartPickerModal<Product>
        isOpen={isProductPickerOpen}
        onClose={() => setIsProductPickerOpen(false)}
        title="اختر الصنف للتقرير"
        placeholder="ابحث باسم المنتج..."
        items={products}
        selectedId={selectedProductId}
        getItemId={(p) => p.id}
        getItemTitle={(p) => p.name}
        getItemSubtitle={(p) => `${p.unit || 'كرتونة'} · ${p.piecesPerCarton} قطعة`}
        getSearchTerms={(p) => [p.name, p.unit || '']}
        onSelect={(p) => {
          setSelectedProductId(p.id);
          setIsProductPickerOpen(false);
        }}
      />

      {/* Customer Smart Picker */}
      <SmartPickerModal<Customer>
        isOpen={isCustomerPickerOpen}
        onClose={() => setIsCustomerPickerOpen(false)}
        title="اختر العميل للتقرير"
        placeholder="ابحث باسم العميل أو المحل..."
        items={customers}
        selectedId={selectedCustomerId}
        getItemId={(c) => c.id}
        getItemTitle={(c) => c.name}
        getItemSubtitle={(c) => c.shopName || c.phone || ''}
        getSearchTerms={(c) => [c.name, c.shopName || '', c.phone || '']}
        onSelect={(c) => {
          setSelectedCustomerId(c.id);
          setIsCustomerPickerOpen(false);
        }}
      />

      {/* Original Invoice Inspection Modal */}
      {selectedInvoice && (
        <Modal
          isOpen={!!selectedInvoice}
          onClose={() => setSelectedInvoice(null)}
          title={`عرض الفاتورة الأصلية: ${selectedInvoice.invoiceNumber}`}
          subtitle={`العميل: ${selectedInvoice.customerName} · ${new Date(selectedInvoice.date).toLocaleDateString('ar-SY')}`}
          maxWidth="lg"
        >
          <ThermalReceipt
            invoice={selectedInvoice}
            settings={settings}
            onClose={() => setSelectedInvoice(null)}
          />
        </Modal>
      )}
    </div>
  );
};
