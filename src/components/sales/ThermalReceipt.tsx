import React, { useState } from 'react';
import {
  Share2,
  Download,
  Check,
  AlertCircle,
  Copy,
  Printer,
  Bluetooth,
  Smartphone,
  X,
  Settings,
  CheckCircle2,
  Usb,
} from 'lucide-react';
import { Invoice, AppSettings } from '../../types';
import {
  saveInvoicePdfLocally,
  shareInvoicePdf,
  PdfPageSize,
} from '../../services/pdfExport';
import { BluetoothThermalPrinter } from '../../services/bluetoothPrinter';
import { BluetoothPrinterModal } from '../settings/BluetoothPrinterModal';
import { formatInvoiceItemPrice } from '../../utils/pricing';
import { computeInvoiceDisplaySummary } from '../../services/invoiceSummary';
import { BACK_PRIORITY, useBackHandler } from '../../services/backNavigation';

interface ThermalReceiptProps {
  invoice: Invoice;
  settings: AppSettings;
  onClose?: () => void;
  postSaveMode?: 'created' | 'updated' | null;
}

export const ThermalReceipt: React.FC<ThermalReceiptProps> = ({
  invoice,
  settings,
  onClose,
  postSaveMode = null,
}) => {
  const [copied, setCopied] = useState(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [activeSize, setActiveSize] = useState<PdfPageSize>('80mm');
  const [showBtOptionsModal, setShowBtOptionsModal] = useState(false);
  const [showPrinterSettings, setShowPrinterSettings] = useState(false);
  const [isPrintingBt, setIsPrintingBt] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    type: 'success' | 'error';
  } | null>(null);

  const isNative = BluetoothThermalPrinter.isNativeAndroid();
  const summary = computeInvoiceDisplaySummary(invoice, settings);

  useBackHandler(
    'thermal-receipt-bt-options',
    showBtOptionsModal,
    () => setShowBtOptionsModal(false),
    BACK_PRIORITY.TOP_DIALOG
  );
  const currSymbol = summary.currencySymbol;

  const formatAmount = (num: number, curr: 'SYP' | 'USD' = summary.currency) => {
    if (curr === 'USD') {
      const rounded = Math.round(num * 100) / 100;
      return rounded === Math.round(rounded)
        ? rounded.toLocaleString('en-US')
        : rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return Math.round(num).toLocaleString('en-US');
  };

  const handleSharePdf = async () => {
    setIsGeneratingPdf(true);
    setStatusMessage(null);
    try {
      const res = await shareInvoicePdf(invoice, settings, activeSize);
      if (res.success) {
        setStatusMessage({ text: 'تم فتح قائمة المشاركة بنجاح', type: 'success' });
      } else {
        setStatusMessage({ text: res.error || 'تعذر مشاركة الفاتورة', type: 'error' });
      }
    } catch {
      setStatusMessage({ text: 'تعذر مشاركة الفاتورة', type: 'error' });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleSavePdf = async () => {
    setIsGeneratingPdf(true);
    setStatusMessage(null);
    try {
      const res = await saveInvoicePdfLocally(invoice, settings, activeSize);
      if (res.success) {
        setStatusMessage({ text: 'تم حفظ الفاتورة كملف PDF بنجاح', type: 'success' });
      } else {
        setStatusMessage({ text: res.error || 'تعذر إنشاء ملف PDF', type: 'error' });
      }
    } catch {
      setStatusMessage({ text: 'تعذر إنشاء ملف PDF', type: 'error' });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  const handleBluetoothPrint = async () => {
    setIsPrintingBt(true);
    setStatusMessage(null);

    if (!isNative && BluetoothThermalPrinter.isWebBluetoothBlockedByPolicy()) {
      setIsPrintingBt(false);
      setShowBtOptionsModal(true);
      return;
    }

    try {
      const isConn = await BluetoothThermalPrinter.isConnected();
      if (!isConn) {
        const connectRes = await BluetoothThermalPrinter.connect();
        if (!connectRes.success) {
          if (connectRes.isPermissionsPolicyBlocked) {
            setIsPrintingBt(false);
            setShowBtOptionsModal(true);
            return;
          }
          setStatusMessage({
            text:
              (connectRes.error || 'لم يتم الاتصال بالطابعة، يرجى اختيار طابعة بلوتوث أو USB من الإعدادات') +
              ' (الفاتورة محفوظة بأمان ويمكنك إعادة المحاولة).',
            type: 'error',
          });
          setShowPrinterSettings(true);
          setIsPrintingBt(false);
          return;
        }
      }

      const printOk = await BluetoothThermalPrinter.printInvoice(invoice, settings, activeSize === '80mm' ? '80mm' : '80mm');
      if (printOk) {
        setStatusMessage({
          text: 'تم إرسال الفاتورة بنجاح إلى الطابعة الحرارية ✓',
          type: 'success',
        });
      } else {
        setStatusMessage({
          text: 'تعذر إرسال أمر الطباعة إلى الطابعة — الفاتورة محفوظة بأمان ويمكنك إعادة المحاولة.',
          type: 'error',
        });
      }
    } catch (e: any) {
      if (!isNative) {
        setShowBtOptionsModal(true);
      } else {
        setStatusMessage({
          text:
            (e?.message || 'حدث خطأ أثناء الطباعة الحرارية') +
            ' — الفاتورة محفوظة بأمان في قاعدة البيانات.',
          type: 'error',
        });
      }
    } finally {
      setIsPrintingBt(false);
    }
  };

  const handleBrowserPrint = () => {
    window.print();
  };

  const handleCopyText = () => {
    let msg = `*${settings.centerName}*\n`;
    msg += `فاتورة رقم: ${invoice.invoiceNumber}\n`;
    msg += `العميل: ${invoice.customerName}\n`;
    msg += `التاريخ: ${new Date(invoice.date).toLocaleDateString('ar-SY')}\n`;
    msg += `-------------------------\n`;
    invoice.items.forEach((item) => {
      const pInfo = formatInvoiceItemPrice(item);
      msg += `• ${item.productName}: ${pInfo.detailedMathLabel} = ${formatAmount(item.itemTotal)} ${currSymbol}\n`;
    });
    msg += `-------------------------\n`;
    if (summary.hasDualPreviousBalance) {
      if (summary.previousBalanceSYP > 0.5) {
        msg += `رصيد سابق (ل.س): ${formatAmount(summary.previousBalanceSYP, 'SYP')} ل.س\n`;
      }
      if (summary.previousBalanceUSD > 0.005) {
        msg += `رصيد سابق (USD): $${formatAmount(summary.previousBalanceUSD, 'USD')}\n`;
      }
    } else if (summary.legacyPreviousBalance > 0) {
      msg += `رصيد سابق: ${formatAmount(summary.legacyPreviousBalance)} ${currSymbol}\n`;
    }

    if (summary.showDiscount) {
      msg += `المجموع قبل الخصم: ${formatAmount(summary.subtotal)} ${currSymbol}\n`;
      msg += `الخصم: -${formatAmount(summary.discount)} ${currSymbol}\n`;
    }
    msg += `*قيمة الفاتورة الحالية:* ${formatAmount(summary.currentInvoiceTotal)} ${currSymbol}`;
    if (summary.isFixedUSD && summary.currency === 'SYP') {
      msg += ` ($${formatAmount(summary.fixedUSDAmount, 'USD')})`;
    }
    msg += `\n`;

    if (summary.hasSplitPayment) {
      msg += `المستلم (${summary.paymentMethodLabel}): ${formatAmount(summary.receivedAmount, summary.receivedCurrency)} ${summary.receivedCurrencySymbol}\n`;
      msg += `• مخصص للفاتورة الحالية: ${formatAmount(summary.allocatedToCurrentInInvoiceCurrency)} ${currSymbol}\n`;
      if (summary.allocatedToOldUSD > 0.0001) {
        msg += `• سداد دين $ سابق: $${formatAmount(summary.allocatedToOldUSD, 'USD')}\n`;
      }
      if (summary.allocatedToOldSYP > 0.5) {
        msg += `• سداد دين ل.س سابق: ${formatAmount(summary.allocatedToOldSYP, 'SYP')} ل.س\n`;
      }
      if (summary.excessCreditAmount > 0.0001) {
        msg += `• فائض رصيد دائن للعميل: ${formatAmount(summary.excessCreditAmount, summary.excessCreditCurrency)} ${summary.excessCreditCurrencySymbol}\n`;
      }
    } else if (summary.hasCrossCurrencyPayment) {
      const paidSym = invoice.paidOriginalCurrency === 'USD' ? '$' : 'ل.س';
      msg += `المدفوع (${summary.paymentMethodLabel}): ${formatAmount(invoice.paidOriginalAmount || 0, invoice.paidOriginalCurrency)} ${paidSym} (= ${formatAmount(summary.allocatedToCurrentInInvoiceCurrency)} ${currSymbol})\n`;
    } else {
      msg += `المدفوع (${summary.paymentMethodLabel}): ${formatAmount(summary.receivedAmount, summary.receivedCurrency)} ${summary.receivedCurrencySymbol}\n`;
    }

    if (summary.creditApplied > 0) {
      msg += `رصيد دائن مطبق: -${formatAmount(summary.creditApplied)} ${currSymbol}\n`;
    }
    msg += `المتبقي من الفاتورة الحالية: ${formatAmount(summary.remainingCurrentInvoice)} ${currSymbol}\n`;

    if (summary.hasDualPreviousBalance) {
      if (summary.finalCustomerDebtSYP > 0.5) {
        msg += `*إجمالي المتبقي على العميل (ل.س):* ${formatAmount(summary.finalCustomerDebtSYP, 'SYP')} ل.س\n`;
      }
      if (summary.finalCustomerDebtUSD > 0.005) {
        msg += `*إجمالي المتبقي على العميل (USD):* $${formatAmount(summary.finalCustomerDebtUSD, 'USD')}\n`;
      }
      if (summary.isSettledInFull) {
        msg += `*الرصيد النهائي:* خالص (0)\n`;
      }
    } else {
      msg += `*صافي الحساب المتبقي على العميل:* ${formatAmount(summary.legacyFinalCustomerBalance)} ${currSymbol}\n`;
    }

    if (navigator.clipboard) {
      navigator.clipboard.writeText(msg);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const dateFormatted = new Date(invoice.date).toLocaleString('ar-SY', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const showDualUSD =
    summary.finalCustomerDebtUSD > 0.005 ||
    ((summary.isFixedUSD || summary.currency === 'USD') && summary.finalCustomerDebtSYP <= 0.5);
  const showDualSYP =
    summary.finalCustomerDebtSYP > 0.5 ||
    (!summary.isFixedUSD && summary.currency === 'SYP' && summary.finalCustomerDebtUSD <= 0.005);

  return (
    <div className="flex flex-col items-center gap-4 font-display">
      {/* Post-Save Confirmation & Print Prompt */}
      {postSaveMode && (
        <div
          className="w-full p-4 rounded-2xl bg-gradient-to-br from-emerald-50 to-teal-50 dark:from-emerald-950/50 dark:to-teal-950/40 border-2 border-emerald-300 dark:border-emerald-700 space-y-3 shadow-xs"
          dir="rtl"
        >
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <h4 className="font-black text-sm text-emerald-950 dark:text-emerald-100">
                {postSaveMode === 'updated'
                  ? `تم حفظ تعديلات الفاتورة (${invoice.invoiceNumber}) في قاعدة البيانات بنجاح`
                  : `تم حفظ الفاتورة (${invoice.invoiceNumber}) في قاعدة البيانات بنجاح`}
              </h4>
              <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                هل تريد طباعة الفاتورة الآن؟ (إذا تعذرت الطباعة تبقى الفاتورة محفوظة بأمان)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={handleBluetoothPrint}
              disabled={isPrintingBt}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-60"
            >
              <Printer className="w-4 h-4" />
              <span>{isPrintingBt ? 'جاري الإرسال...' : 'طباعة الفاتورة الآن'}</span>
            </button>
            <button
              type="button"
              onClick={handleSharePdf}
              disabled={isGeneratingPdf}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-[#FFAA47] hover:bg-[#ff9f2c] text-slate-950 font-black text-xs shadow-sm transition active:scale-95 cursor-pointer disabled:opacity-60"
            >
              <Share2 className="w-4 h-4" />
              <span>مشاركة / PDF</span>
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-200 font-bold text-xs transition active:scale-95 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>إغلاق بدون طباعة</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Action Buttons Bar */}
      <div className="w-full flex flex-col gap-2.5 p-3 bg-slate-100 dark:bg-slate-800/80 rounded-2xl border border-slate-200 dark:border-slate-700">
        {/* Page Size Selector */}
        <div className="flex items-center justify-between gap-2 text-xs bg-white dark:bg-slate-900/60 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700/60">
          <span className="font-bold text-slate-700 dark:text-slate-300 px-2">مقاس الفاتورة:</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveSize('80mm')}
              className={`px-3 py-1.5 rounded-lg font-bold transition text-xs cursor-pointer ${
                activeSize === '80mm'
                  ? 'bg-[#FFAA47] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              طابعة حرارية (80mm)
            </button>
            <button
              type="button"
              onClick={() => setActiveSize('a4')}
              className={`px-3 py-1.5 rounded-lg font-bold transition text-xs cursor-pointer ${
                activeSize === 'a4'
                  ? 'bg-[#FFAA47] text-slate-950 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              صفحة قياسية (A4)
            </button>
          </div>
        </div>

        {/* Buttons */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {/* 1. Bluetooth / USB Thermal Printing (ESC/POS Native) */}
          <button
            type="button"
            onClick={handleBluetoothPrint}
            disabled={isPrintingBt}
            className="flex-1 min-w-[160px] flex items-center justify-center gap-2 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl shadow-sm transition active:scale-95 text-xs sm:text-sm cursor-pointer disabled:opacity-60"
          >
            <Bluetooth className="w-4 h-4 stroke-[2.5]" />
            <span>{isPrintingBt ? 'جاري الإرسال للطابعة...' : 'طباعة حرارية (BT / USB)'}</span>
          </button>

          {/* 2. Share PDF */}
          <button
            type="button"
            onClick={handleSharePdf}
            disabled={isGeneratingPdf}
            className="flex-1 min-w-[130px] flex items-center justify-center gap-2 py-3 px-4 bg-[#FFAA47] hover:bg-[#ff9f2c] text-slate-950 font-black rounded-xl shadow-sm transition active:scale-95 text-xs sm:text-sm cursor-pointer disabled:opacity-60"
          >
            <Share2 className="w-4 h-4 stroke-[2.5]" />
            <span>{isGeneratingPdf ? 'جاري التجهيز...' : 'مشاركة PDF'}</span>
          </button>

          {/* 3. Save PDF */}
          <button
            type="button"
            onClick={handleSavePdf}
            disabled={isGeneratingPdf}
            className="flex-1 min-w-[120px] flex items-center justify-center gap-2 py-3 px-4 bg-[#153243] hover:bg-[#1a3d52] text-white font-bold rounded-xl shadow-sm transition active:scale-95 text-xs sm:text-sm cursor-pointer disabled:opacity-60"
          >
            <Download className="w-4 h-4 stroke-[2.5]" />
            <span>حفظ PDF</span>
          </button>

          {/* 4. Instant System Print */}
          <button
            type="button"
            onClick={handleBrowserPrint}
            className="flex items-center justify-center gap-1.5 py-3 px-3 bg-white dark:bg-slate-700 hover:bg-slate-50 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 font-bold rounded-xl shadow-xs transition active:scale-95 text-xs cursor-pointer"
            title="طباعة عبر طابعة النظام"
          >
            <Printer className="w-4 h-4 text-blue-500" />
            <span className="hidden sm:inline">طباعة النظام</span>
          </button>

          {/* 5. Printer settings */}
          <button
            type="button"
            onClick={() => setShowPrinterSettings(true)}
            className="flex items-center justify-center gap-1.5 py-3 px-3 bg-white dark:bg-slate-700 hover:bg-slate-50 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 font-bold rounded-xl shadow-xs transition active:scale-95 text-xs cursor-pointer"
            title="إعدادات طابعة البلوتوث و USB"
          >
            <Settings className="w-4 h-4 text-slate-600 dark:text-slate-300" />
          </button>

          {/* 6. Copy text helper */}
          <button
            type="button"
            onClick={handleCopyText}
            className="flex items-center justify-center gap-1.5 py-3 px-3 bg-white dark:bg-slate-700 hover:bg-slate-50 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-bold rounded-xl shadow-xs transition active:scale-95 text-xs cursor-pointer"
            title="نسخ نص الفاتورة"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            <span className="hidden sm:inline">{copied ? 'تم النسخ' : 'نسخ'}</span>
          </button>
        </div>

        {/* Feedback Alert */}
        {statusMessage && (
          <div
            className={`p-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/80'
                : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300 border border-red-200 dark:border-red-800/80'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusMessage.type === 'success' ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            {statusMessage.type === 'error' && (
              <button
                type="button"
                onClick={() => setShowPrinterSettings(true)}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-red-300 dark:border-red-700 font-bold text-[11px] shrink-0 cursor-pointer"
              >
                اختيار الطابعة
              </button>
            )}
          </div>
        )}
      </div>

      {/* The Printable Thermal Receipt Paper (80mm standard width) */}
      <div
        id="thermal-receipt-print-area"
        className="w-full max-w-[340px] bg-white border border-slate-300 shadow-md p-5 rounded-sm text-slate-900 text-sm leading-relaxed"
        dir="rtl"
      >
        {/* Receipt Header */}
        <div className="text-center pb-3 border-b-2 border-dashed border-slate-400">
          <h2 className="text-lg font-black tracking-wide text-black">{settings.centerName}</h2>
          {settings.centerAddress && (
            <p className="text-xs text-slate-600 mt-1">{settings.centerAddress}</p>
          )}
          {settings.centerPhone && (
            <p className="text-xs text-slate-700 font-bold mt-0.5">هاتف: {settings.centerPhone}</p>
          )}
        </div>

        {/* Invoice Metadata */}
        <div className="py-2 text-xs border-b border-dashed border-slate-400 space-y-1">
          <div className="flex justify-between">
            <span className="text-slate-600">رقم الفاتورة:</span>
            <span className="font-bold font-mono">{invoice.invoiceNumber}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">التاريخ:</span>
            <span>{dateFormatted}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">اسم العميل:</span>
            <span className="font-bold">{invoice.customerName}</span>
          </div>
          {invoice.customerShop && (
            <div className="flex justify-between">
              <span className="text-slate-600">المحل:</span>
              <span>{invoice.customerShop}</span>
            </div>
          )}
        </div>

        {/* Items Table */}
        <div className="py-2.5">
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-400 text-slate-700 pb-1 font-bold">
                <th className="pb-1">اسم المنتج</th>
                <th className="pb-1 text-center">الكمية</th>
                <th className="pb-1 text-center">السعر</th>
                <th className="pb-1 text-left">الإجمالي</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {invoice.items.map((item, idx) => {
                const pInfo = formatInvoiceItemPrice(item);

                return (
                  <tr key={idx} className="py-1">
                    <td className="py-1.5 font-medium text-slate-900 max-w-[110px] break-words">
                      {item.productName}
                    </td>
                    <td className="py-1.5 text-center font-bold text-slate-800">{pInfo.quantityLabel}</td>
                    <td className="py-1.5 text-center font-mono text-[11px]">
                      {pInfo.isMixed ? (
                        <div className="flex flex-col text-[10px] leading-tight">
                          <span>{formatAmount(pInfo.cartonPrice)}/ك</span>
                          <span className="text-slate-600">{formatAmount(pInfo.piecePrice)}/ق</span>
                        </div>
                      ) : (
                        formatAmount(pInfo.effectiveUnitPrice)
                      )}
                    </td>
                    <td className="py-1.5 text-left font-bold font-mono">{formatAmount(item.itemTotal)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Totals Section (Zero FX rate printed on fixed USD invoices) */}
        <div className="pt-2.5 border-t-2 border-dashed border-slate-400 space-y-1.5 text-xs">
          {summary.hasDualPreviousBalance ? (
            <>
              {summary.previousBalanceSYP > 0.5 && (
                <div className="flex justify-between text-slate-800 font-semibold">
                  <span>رصيد سابق (ل.س):</span>
                  <span className="font-bold font-mono">{formatAmount(summary.previousBalanceSYP, 'SYP')} ل.س</span>
                </div>
              )}
              {summary.previousBalanceUSD > 0.005 && (
                <div className="flex justify-between text-slate-800 font-semibold">
                  <span>رصيد سابق (USD):</span>
                  <span className="font-bold font-mono">${formatAmount(summary.previousBalanceUSD, 'USD')}</span>
                </div>
              )}
            </>
          ) : (
            summary.legacyPreviousBalance > 0 && (
              <div className="flex justify-between text-slate-800 font-semibold">
                <span>رصيد سابق:</span>
                <span className="font-bold font-mono">
                  {formatAmount(summary.legacyPreviousBalance)} {currSymbol}
                </span>
              </div>
            )
          )}

          {summary.showDiscount && (
            <>
              <div className="flex justify-between text-slate-700">
                <span>المجموع قبل الخصم:</span>
                <span className="font-mono">
                  {formatAmount(summary.subtotal)} {currSymbol}
                </span>
              </div>
              <div className="flex justify-between text-emerald-700 text-[11px] font-bold">
                <span>الخصم:</span>
                <span className="font-mono">
                  -{formatAmount(summary.discount)} {currSymbol}
                </span>
              </div>
            </>
          )}

          <div className="flex justify-between font-bold text-slate-900">
            <span>قيمة الفاتورة الحالية:</span>
            <span className="font-mono">
              {formatAmount(summary.currentInvoiceTotal)} {currSymbol}
              {summary.isFixedUSD && summary.currency === 'SYP' && (
                <span className="text-[11px] text-slate-700 mr-1">(${formatAmount(summary.fixedUSDAmount, 'USD')})</span>
              )}
            </span>
          </div>

          <div className="flex justify-between text-slate-800 font-semibold">
            <span>
              {summary.hasSplitPayment
                ? `المستلم (${summary.paymentMethodLabel}):`
                : `المدفوع (${summary.paymentMethodLabel}):`}
            </span>
            <span className="font-bold text-black text-left font-mono">
              {summary.hasSplitPayment ? (
                <>
                  {formatAmount(summary.receivedAmount, summary.receivedCurrency)}{' '}
                  {summary.receivedCurrencySymbol}
                </>
              ) : summary.hasCrossCurrencyPayment ? (
                <>
                  {formatAmount(invoice.paidOriginalAmount || 0, invoice.paidOriginalCurrency)}{' '}
                  {invoice.paidOriginalCurrency === 'USD' ? '$' : 'ل.س'}
                  <span className="block text-[10px] text-slate-600 font-normal">
                    (= {formatAmount(summary.allocatedToCurrentInInvoiceCurrency)} {currSymbol})
                  </span>
                </>
              ) : (
                `${formatAmount(summary.receivedAmount, summary.receivedCurrency)} ${summary.receivedCurrencySymbol}`
              )}
            </span>
          </div>

          {summary.hasSplitPayment && (
            <div className="pr-2 border-r-2 border-slate-300 space-y-0.5 text-[11px] text-slate-700">
              <div className="flex justify-between">
                <span>• مخصص للفاتورة الحالية:</span>
                <span className="font-bold font-mono">
                  {formatAmount(summary.allocatedToCurrentInInvoiceCurrency)} {currSymbol}
                </span>
              </div>
              {summary.allocatedToOldUSD > 0.0001 && (
                <div className="flex justify-between">
                  <span>• سداد دين سابق ($):</span>
                  <span className="font-bold font-mono">${formatAmount(summary.allocatedToOldUSD, 'USD')}</span>
                </div>
              )}
              {summary.allocatedToOldSYP > 0.5 && (
                <div className="flex justify-between">
                  <span>• سداد دين سابق (ل.س):</span>
                  <span className="font-bold font-mono">{formatAmount(summary.allocatedToOldSYP, 'SYP')} ل.س</span>
                </div>
              )}
              {summary.excessCreditAmount > 0.0001 && (
                <div className="flex justify-between text-slate-800">
                  <span>• فائض محفوظ كرصيد دائن:</span>
                  <span className="font-bold font-mono">
                    {formatAmount(summary.excessCreditAmount, summary.excessCreditCurrency)}{' '}
                    {summary.excessCreditCurrencySymbol}
                  </span>
                </div>
              )}
            </div>
          )}

          {summary.creditApplied > 0 && (
            <div className="flex justify-between text-slate-700 text-[11px]">
              <span>رصيد دائن مطبق:</span>
              <span className="font-bold font-mono">
                -{formatAmount(summary.creditApplied)} {currSymbol}
              </span>
            </div>
          )}

          <div className="flex justify-between text-slate-800 font-semibold">
            <span>المتبقي من الفاتورة الحالية:</span>
            <span className="font-bold font-mono">
              {formatAmount(summary.remainingCurrentInvoice)} {currSymbol}
            </span>
          </div>

          {summary.hasDualPreviousBalance ? (
            <div className="pt-2 border-t-2 border-slate-900 space-y-1 text-sm font-black text-black">
              {showDualSYP && (
                <div className="flex justify-between">
                  <span>إجمالي المتبقي (ل.س):</span>
                  <span className="font-mono">{formatAmount(summary.finalCustomerDebtSYP, 'SYP')} ل.س</span>
                </div>
              )}
              {showDualUSD && (
                <div className="flex justify-between">
                  <span>إجمالي المتبقي (USD):</span>
                  <span className="font-mono">${formatAmount(summary.finalCustomerDebtUSD, 'USD')}</span>
                </div>
              )}
              {(summary.finalCustomerCreditSYP > 0.5 || summary.finalCustomerCreditUSD > 0.005) && (
                <div className="flex justify-between text-xs font-bold text-slate-700">
                  <span>رصيد دائن للعميل:</span>
                  <span className="font-mono">
                    {summary.finalCustomerCreditSYP > 0.5
                      ? `${formatAmount(summary.finalCustomerCreditSYP, 'SYP')} ل.س`
                      : ''}
                    {summary.finalCustomerCreditSYP > 0.5 && summary.finalCustomerCreditUSD > 0.005 ? ' • ' : ''}
                    {summary.finalCustomerCreditUSD > 0.005
                      ? `$${formatAmount(summary.finalCustomerCreditUSD, 'USD')}`
                      : ''}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="pt-2 border-t-2 border-slate-900 flex justify-between text-sm font-black text-black">
              <span>صافي المتبقي على العميل:</span>
              <span className="font-mono">
                {formatAmount(summary.legacyFinalCustomerBalance)} {currSymbol}
              </span>
            </div>
          )}
        </div>

        {/* Receipt Footer */}
        <div className="mt-4 pt-3 border-t border-dashed border-slate-400 text-center text-[11px] text-slate-600">
          <p>{settings.receiptFooter || 'شكراً لتعاملكم معنا - مركز العطايا'}</p>
        </div>
      </div>

      {/* Printer Settings Modal */}
      {showPrinterSettings && (
        <BluetoothPrinterModal
          isOpen={showPrinterSettings}
          onClose={() => setShowPrinterSettings(false)}
          centerName={settings.centerName}
        />
      )}

      {/* Browser Fallback Options Modal */}
      {showBtOptionsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/70 backdrop-blur-xs font-display" dir="rtl">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden text-right flex flex-col">
            <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center border border-white/20">
                  <Printer className="w-5 h-5 text-white" />
                </div>
                <div>
                  <h3 className="font-black text-sm sm:text-base">خيارات الطباعة الحرارية</h3>
                  <p className="text-xs text-emerald-100 mt-0.5">حلول الطباعة المتوافقة مع طابعة Xprinter</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBtOptionsModal(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs overflow-y-auto max-h-[75vh]">
              <div className="p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 text-emerald-900 dark:text-emerald-200 flex items-start gap-2.5">
                <Smartphone className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">تطبيق Android الأصلي (APK):</p>
                  <p className="text-[11px] leading-relaxed text-emerald-800 dark:text-emerald-300">
                    في تطبيق الأندرويد، يتصل التطبيق مباشرة بطابعتك Xprinter XP-P801A عبر البلوتوث أو كابل USB (OTG) ويرسل الفاتورة كصورة نقطية فورية دون مغادرة التطبيق.
                  </p>
                </div>
              </div>

              {/* Option 1: Direct System / Thermal Print */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h4 className="font-bold text-slate-900 dark:text-white text-sm">
                    1. الطباعة عبر طابعة النظام
                  </h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed">
                    طباعة مباشرة عبر الطابعة المعرفة في نظام الجهاز بمقاس 80 ملم.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowBtOptionsModal(false);
                    handleBrowserPrint();
                  }}
                  className="w-full sm:w-auto shrink-0 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة النظام</span>
                </button>
              </div>

              {/* Option 2: Share PDF */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h4 className="font-bold text-slate-900 dark:text-white text-sm">
                    2. مشاركة الفاتورة كـ PDF
                  </h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed">
                    مشاركة ملف PDF الحراري مباشرة للعميل عبر واتساب أو حفظه.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowBtOptionsModal(false);
                    handleSharePdf();
                  }}
                  className="w-full sm:w-auto shrink-0 px-4 py-2.5 rounded-xl bg-[#FFAA47] hover:bg-[#ff9f2c] text-slate-950 font-bold transition flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Share2 className="w-4 h-4" />
                  <span>مشاركة PDF</span>
                </button>
              </div>

              {/* Option 3: Printer Settings (Bluetooth / USB) */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <h4 className="font-bold text-slate-900 dark:text-white text-sm">
                    3. إعدادات طابعة البلوتوث و USB
                  </h4>
                  <p className="text-slate-600 dark:text-slate-400 text-[11px] leading-relaxed">
                    تحديد طابعة البلوتوث المقترنة أو كابل USB OTG وإجراء اختبار طباعة.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowBtOptionsModal(false);
                    setShowPrinterSettings(true);
                  }}
                  className="w-full sm:w-auto shrink-0 px-4 py-2.5 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold transition flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Usb className="w-4 h-4" />
                  <span>إعداد الطابعة</span>
                </button>
              </div>
            </div>

            <div className="p-4 bg-slate-100 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setShowBtOptionsModal(false)}
                className="px-5 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold text-xs cursor-pointer transition"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
