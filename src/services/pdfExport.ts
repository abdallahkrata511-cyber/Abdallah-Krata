import jsPDF from 'jspdf';
import html2canvas from 'html2canvas-pro';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Invoice, AppSettings, CustomerStatementSummary } from '../types';
import { formatInvoiceItemPrice } from '../utils/pricing';
import { computeInvoiceDisplaySummary } from './invoiceSummary';

export type PdfPageSize = '80mm' | 'a4';

export interface InvoicePdfResult {
  success: boolean;
  filename: string;
  error?: string;
  uri?: string;
}

/**
 * Builds an isolated, perfectly formatted HTML string for the invoice.
 * Uses only standard hex/rgb colors (NO oklch) to avoid html2canvas parser errors.
 * Consumes the unified computeInvoiceDisplaySummary() for exact parity with screen & ESC/POS receipt.
 */
export const buildInvoiceHtml = (
  invoice: Invoice,
  settings: AppSettings,
  pageSize: PdfPageSize = '80mm'
): string => {
  const summary = computeInvoiceDisplaySummary(invoice, settings);
  const currLabel = summary.currencySymbol;

  const fmtVal = (amt: number, curr: 'SYP' | 'USD' = summary.currency) => {
    if (curr === 'USD') {
      const rounded = Math.round(amt * 100) / 100;
      return rounded === Math.round(rounded)
        ? rounded.toLocaleString('en-US')
        : rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return Math.round(amt).toLocaleString('en-US');
  };

  const dateFormatted = new Date(invoice.date).toLocaleString('ar-SY', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const is80mm = pageSize === '80mm';
  const containerWidth = is80mm ? '360px' : '720px';
  const fontSize = is80mm ? '12px' : '14px';

  const rowsHtml = invoice.items
    .map((item, idx) => {
      const pInfo = formatInvoiceItemPrice(item);

      let priceHtml = '';
      if (pInfo.isMixed) {
        priceHtml = `
          <div style="font-size: 11px; line-height: 1.2;">
            <div>${fmtVal(pInfo.cartonPrice)}/ك</div>
            <div style="color: #64748b; font-size: 10px;">${fmtVal(pInfo.piecePrice)}/ق</div>
          </div>
        `;
      } else {
        priceHtml = `${fmtVal(pInfo.effectiveUnitPrice)}`;
      }

      return `
        <tr style="border-bottom: 1px solid #e2e8f0;">
          <td style="padding: 7px 4px; text-align: right; font-weight: 600; color: #0f172a;">
            ${idx + 1}. ${item.productName}
          </td>
          <td style="padding: 7px 4px; text-align: center; font-weight: 700; color: #1e293b;">
            ${pInfo.quantityLabel}
          </td>
          <td style="padding: 7px 4px; text-align: center; color: #334155; font-family: monospace;">
            ${priceHtml}
          </td>
          <td style="padding: 7px 4px; text-align: left; font-weight: 800; color: #0f172a; font-family: monospace;">
            ${fmtVal(item.itemTotal)} ${currLabel}
          </td>
        </tr>
      `;
    })
    .join('');

  const previousBalanceHtml = summary.hasDualPreviousBalance
    ? `
      ${summary.previousBalanceSYP > 0.5 ? `
        <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #475569;">
          <span>الرصيد السابق (ل.س):</span>
          <span style="font-weight: 700; font-family: monospace; color: #0f172a;">
            ${fmtVal(summary.previousBalanceSYP, 'SYP')} ل.س
          </span>
        </div>
      ` : ''}
      ${summary.previousBalanceUSD > 0.005 ? `
        <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #475569;">
          <span>الرصيد السابق (USD):</span>
          <span style="font-weight: 700; font-family: monospace; color: #0f172a;">
            $${fmtVal(summary.previousBalanceUSD, 'USD')}
          </span>
        </div>
      ` : ''}
    `
    : summary.legacyPreviousBalance > 0
    ? `
      <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #475569;">
        <span>الرصيد السابق بذمّة العميل:</span>
        <span style="font-weight: 700; font-family: monospace; color: #0f172a;">
          ${fmtVal(summary.legacyPreviousBalance)} ${currLabel}
        </span>
      </div>
    `
    : '';

  const paidDisplayHtml = summary.hasSplitPayment
    ? `${fmtVal(summary.receivedAmount, summary.receivedCurrency)} ${summary.receivedCurrencySymbol}`
    : summary.hasCrossCurrencyPayment
    ? `${fmtVal(invoice.paidOriginalAmount || 0, invoice.paidOriginalCurrency)} ${invoice.paidOriginalCurrency === 'USD' ? '$' : 'ل.س'} (= ${fmtVal(summary.allocatedToCurrentInInvoiceCurrency)} ${currLabel})`
    : `${fmtVal(summary.receivedAmount, summary.receivedCurrency)} ${summary.receivedCurrencySymbol}`;

  const splitBreakdownHtml = summary.hasSplitPayment
    ? `
      <div style="margin: 3px 0 4px 0; padding: 4px 8px; border-right: 2px solid #cbd5e1; background-color: #f8fafc; font-size: ${is80mm ? '10px' : '11px'}; color: #334155;">
        <div style="display: flex; justify-content: space-between;">
          <span>• مخصص للفاتورة الحالية:</span>
          <span style="font-weight: 700; font-family: monospace;">${fmtVal(summary.allocatedToCurrentInInvoiceCurrency)} ${currLabel}</span>
        </div>
        ${summary.allocatedToOldUSD > 0.0001 ? `
          <div style="display: flex; justify-content: space-between;">
            <span>• سداد دين سابق ($):</span>
            <span style="font-weight: 700; font-family: monospace; color: #1d4ed8;">$${fmtVal(summary.allocatedToOldUSD, 'USD')}</span>
          </div>
        ` : ''}
        ${summary.allocatedToOldSYP > 0.5 ? `
          <div style="display: flex; justify-content: space-between;">
            <span>• سداد دين سابق (ل.س):</span>
            <span style="font-weight: 700; font-family: monospace; color: #1d4ed8;">${fmtVal(summary.allocatedToOldSYP, 'SYP')} ل.س</span>
          </div>
        ` : ''}
        ${summary.excessCreditAmount > 0.0001 ? `
          <div style="display: flex; justify-content: space-between;">
            <span>• فائض محفوظ كرصيد دائن:</span>
            <span style="font-weight: 700; font-family: monospace; color: #6d28d9;">${fmtVal(summary.excessCreditAmount, summary.excessCreditCurrency)} ${summary.excessCreditCurrencySymbol}</span>
          </div>
        ` : ''}
      </div>
    `
    : '';

  const showDualUSD =
    summary.finalCustomerDebtUSD > 0.005 ||
    ((summary.isFixedUSD || summary.currency === 'USD') && summary.finalCustomerDebtSYP <= 0.5);
  const showDualSYP =
    summary.finalCustomerDebtSYP > 0.5 ||
    (!summary.isFixedUSD && summary.currency === 'SYP' && summary.finalCustomerDebtUSD <= 0.005);

  const grandRemainingHtml = summary.hasDualPreviousBalance
    ? `
      ${showDualSYP ? `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: ${showDualUSD ? '4px' : '0'};">
          <span>صافي المتبقي على العميل (ل.س):</span>
          <span style="font-family: monospace; color: #ffaa47;">
            ${fmtVal(summary.finalCustomerDebtSYP, 'SYP')} ل.س
          </span>
        </div>
      ` : ''}
      ${showDualUSD ? `
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <span>صافي المتبقي على العميل (USD):</span>
          <span style="font-family: monospace; color: #ffaa47;">
            $${fmtVal(summary.finalCustomerDebtUSD, 'USD')}
          </span>
        </div>
      ` : ''}
      ${(summary.finalCustomerCreditSYP > 0.5 || summary.finalCustomerCreditUSD > 0.005) ? `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px; font-size: 11px; color: #86efac;">
          <span>رصيد دائن لصالح العميل:</span>
          <span style="font-family: monospace;">
            ${summary.finalCustomerCreditSYP > 0.5 ? `${fmtVal(summary.finalCustomerCreditSYP, 'SYP')} ل.س` : ''}
            ${summary.finalCustomerCreditSYP > 0.5 && summary.finalCustomerCreditUSD > 0.005 ? ' • ' : ''}
            ${summary.finalCustomerCreditUSD > 0.005 ? `$${fmtVal(summary.finalCustomerCreditUSD, 'USD')}` : ''}
          </span>
        </div>
      ` : ''}
    `
    : `
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <span>صافي الحساب المتبقي على العميل:</span>
        <span style="font-family: monospace; color: #ffaa47;">
          ${fmtVal(summary.legacyFinalCustomerBalance)} ${currLabel}
        </span>
      </div>
    `;

  return `
    <div style="
      width: ${containerWidth};
      background-color: #ffffff;
      color: #0f172a;
      direction: rtl;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      font-size: ${fontSize};
      line-height: 1.5;
      padding: ${is80mm ? '16px' : '32px'};
      box-sizing: border-box;
      border: 1px solid #cbd5e1;
      margin: 0 auto;
    ">
      <!-- Header -->
      <div style="text-align: center; border-bottom: 2px dashed #94a3b8; padding-bottom: 12px; margin-bottom: 12px;">
        <h1 style="margin: 0 0 4px 0; font-size: ${is80mm ? '18px' : '22px'}; font-weight: 900; color: #153243;">
          ${escapeHtmlStr(settings.centerName?.trim() || 'الصادق')}
        </h1>
        ${settings.centerAddress ? `<div style="font-size: 11px; color: #64748b; margin-top: 2px;">${settings.centerAddress}</div>` : ''}
        ${settings.centerPhone ? `<div style="font-size: 11px; color: #334155; font-weight: 700; margin-top: 2px;">هاتف: ${settings.centerPhone}</div>` : ''}
      </div>

      <!-- Invoice Details Card -->
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; font-size: ${is80mm ? '11px' : '13px'};">
        <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
          <span style="color: #64748b;">رقم الفاتورة:</span>
          <span style="font-weight: 800; color: #0f172a; font-family: monospace;">${invoice.invoiceNumber}</span>
        </div>
        <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
          <span style="color: #64748b;">التاريخ والوقت:</span>
          <span style="font-weight: 600; color: #334155;">${dateFormatted}</span>
        </div>
        <div style="display: flex; justify-content: space-between; margin-bottom: 4px;">
          <span style="color: #64748b;">العميل / المحل:</span>
          <span style="font-weight: 800; color: #0f172a;">${invoice.customerName} ${invoice.customerShop ? `(${invoice.customerShop})` : ''}</span>
        </div>
        ${invoice.notes ? `
          <div style="display: flex; justify-content: space-between; margin-top: 4px; padding-top: 4px; border-top: 1px dashed #cbd5e1;">
            <span style="color: #64748b;">ملاحظات:</span>
            <span style="color: #475569;">${invoice.notes}</span>
          </div>
        ` : ''}
      </div>

      <!-- Items Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: ${is80mm ? '11px' : '13px'};">
        <thead>
          <tr style="background-color: #f1f5f9; border-bottom: 2px solid #cbd5e1;">
            <th style="padding: 6px 4px; text-align: right; color: #334155; font-weight: 800;">المادة</th>
            <th style="padding: 6px 4px; text-align: center; color: #334155; font-weight: 800;">الكمية</th>
            <th style="padding: 6px 4px; text-align: center; color: #334155; font-weight: 800;">السعر</th>
            <th style="padding: 6px 4px; text-align: left; color: #334155; font-weight: 800;">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <!-- Financial Totals -->
      <div style="border-top: 2px dashed #94a3b8; padding-top: 10px; font-size: ${is80mm ? '11px' : '13px'};">
        ${previousBalanceHtml}

        ${summary.showDiscount ? `
          <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #475569;">
            <span>المجموع قبل الخصم:</span>
            <span style="font-family: monospace;">${fmtVal(summary.subtotal)} ${currLabel}</span>
          </div>
          <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #16a34a; font-weight: 700;">
            <span>الخصم الممنوح:</span>
            <span style="font-family: monospace;">- ${fmtVal(summary.discount)} ${currLabel}</span>
          </div>
        ` : ''}

        <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #0f172a; font-weight: 800;">
          <span>قيمة الفاتورة الحالية:</span>
          <span style="font-family: monospace;">
            ${fmtVal(summary.currentInvoiceTotal)} ${currLabel}${summary.isFixedUSD && summary.currency === 'SYP' ? ` ($${fmtVal(summary.fixedUSDAmount, 'USD')})` : ''}
          </span>
        </div>

        <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #475569;">
          <span>${summary.hasSplitPayment ? `المبلغ المستلم (${summary.paymentMethodLabel}):` : `المبلغ المدفوع (${summary.paymentMethodLabel}):`}</span>
          <span style="font-weight: 700; font-family: monospace; color: #15803d;">
            ${paidDisplayHtml}
          </span>
        </div>

        ${splitBreakdownHtml}

        ${summary.creditApplied > 0 ? `
          <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #6d28d9; font-weight: 700;">
            <span>رصيد دائن مطبق:</span>
            <span style="font-family: monospace;">- ${fmtVal(summary.creditApplied)} ${currLabel}</span>
          </div>
        ` : ''}

        <div style="display: flex; justify-content: space-between; padding: 3px 0; color: #334155; font-weight: 700;">
          <span>المتبقي من الفاتورة الحالية:</span>
          <span style="font-family: monospace;">
            ${fmtVal(summary.remainingCurrentInvoice)} ${currLabel}${summary.isFixedUSD && summary.currency === 'SYP' && summary.remainingCurrentInvoice > 0 ? ` ($${fmtVal(summary.remainingCurrentInvoiceEffectiveUSD, 'USD')})` : ''}
          </span>
        </div>

        <!-- Grand Remaining Balance -->
        <div style="
          margin-top: 8px;
          padding: 8px 10px;
          background-color: #153243;
          color: #ffffff;
          border-radius: 6px;
          font-weight: 900;
          font-size: ${is80mm ? '13px' : '15px'};
        ">
          ${grandRemainingHtml}
        </div>
      </div>

      <!-- Footer Note -->
      <div style="text-align: center; color: #64748b; font-size: 10px; margin-top: 14px; padding-top: 8px; border-top: 1px dashed #cbd5e1;">
        ${escapeHtmlStr(settings.receiptFooter || 'شكراً لتعاملكم معنا - الصادق')}
      </div>
    </div>
  `;
};

/**
 * Creates a real jsPDF document instance from the rendered invoice HTML.
 * Renders into an off-screen container safely without oklch colors.
 */
export const generateInvoicePdfDoc = async (
  invoice: Invoice,
  settings: AppSettings,
  pageSize: PdfPageSize = '80mm'
): Promise<jsPDF> => {
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-9999px';
  container.style.top = '-9999px';
  container.style.zIndex = '-9999';
  container.style.opacity = '1';
  container.innerHTML = buildInvoiceHtml(invoice, settings, pageSize);
  document.body.appendChild(container);

  try {
    const targetEl = container.firstElementChild as HTMLElement;
    const canvas = await html2canvas(targetEl || container, {
      scale: 2.2,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
    });

    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const imgWidthPx = canvas.width;
    const imgHeightPx = canvas.height;

    if (pageSize === '80mm') {
      const pdfWidthMm = 80;
      const marginMm = 3;
      const printableWidthMm = pdfWidthMm - marginMm * 2;
      const pdfHeightMm = (imgHeightPx * printableWidthMm) / imgWidthPx + marginMm * 2;

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: [pdfWidthMm, Math.max(pdfHeightMm, 100)],
      });

      pdf.addImage(
        imgData,
        'JPEG',
        marginMm,
        marginMm,
        printableWidthMm,
        (imgHeightPx * printableWidthMm) / imgWidthPx
      );
      return pdf;
    } else {
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pdfWidthMm = 210;
      const marginMm = 15;
      const printableWidthMm = Math.min(150, pdfWidthMm - marginMm * 2);
      const renderHeightMm = (imgHeightPx * printableWidthMm) / imgWidthPx;
      const xOffset = (pdfWidthMm - printableWidthMm) / 2;

      pdf.addImage(imgData, 'JPEG', xOffset, marginMm, printableWidthMm, renderHeightMm);
      return pdf;
    }
  } finally {
    document.body.removeChild(container);
  }
};

/**
 * Builds the unique sanitized filename for the invoice.
 * Example: invoice-123-2026-09-21.pdf
 */
export const getInvoicePdfFileName = (invoice: Invoice): string => {
  const cleanNum = invoice.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '');
  const dateStr = invoice.date ? invoice.date.slice(0, 10) : new Date().toISOString().slice(0, 10);
  return `invoice-${cleanNum || 'bill'}-${dateStr}.pdf`;
};

/**
 * Converts ArrayBuffer / binary to base64 string safely without browser stack overflow.
 */
const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
};

/**
 * Saves the invoice PDF file locally.
 * - On Native Android (Capacitor): writes real PDF binary to Cache/Documents directory
 * - On Web / Desktop Browser: downloads real .pdf file directly
 */
export const saveInvoicePdfLocally = async (
  invoice: Invoice,
  settings: AppSettings,
  pageSize: PdfPageSize = '80mm'
): Promise<InvoicePdfResult> => {
  const filename = getInvoicePdfFileName(invoice);

  try {
    const pdfDoc = await generateInvoicePdfDoc(invoice, settings, pageSize);

    if (Capacitor.isNativePlatform()) {
      const pdfArrayBuffer = pdfDoc.output('arraybuffer');
      const base64Data = arrayBufferToBase64(pdfArrayBuffer);

      // Write to Cache directory (temporary/cache location with unique filename)
      const writeResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      return {
        success: true,
        filename,
        uri: writeResult.uri,
      };
    } else {
      // Standard browser download
      pdfDoc.save(filename);
      return {
        success: true,
        filename,
      };
    }
  } catch (error: any) {
    console.error('Error saving invoice PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر إنشاء ملف PDF',
    };
  }
};

/**
 * Shares the real PDF file using Android Native Sharesheet (ACTION_SEND with application/pdf & FileProvider)
 * Compatible with WhatsApp, Telegram, Gmail, Drive, Bluetooth, etc.
 * Falls back to Web Share API or download in browser.
 */
export const shareInvoicePdf = async (
  invoice: Invoice,
  settings: AppSettings,
  pageSize: PdfPageSize = '80mm'
): Promise<InvoicePdfResult> => {
  const filename = getInvoicePdfFileName(invoice);

  try {
    const pdfDoc = await generateInvoicePdfDoc(invoice, settings, pageSize);
    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    if (Capacitor.isNativePlatform()) {
      // 1. Write the real PDF to native Cache directory
      const fileResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      // 2. Open Android Native Sharesheet with real file URI (content:// through FileProvider)
      await Share.share({
        title: `فاتورة - ${invoice.invoiceNumber}`,
        text: `فاتورة مبيعات رقم ${invoice.invoiceNumber} - ${settings.centerName}`,
        url: fileResult.uri,
        dialogTitle: 'مشاركة الفاتورة عبر',
      });

      return {
        success: true,
        filename,
        uri: fileResult.uri,
      };
    } else {
      // Desktop / Mobile Web fallback
      const blob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
      const file = new File([blob], filename, { type: 'application/pdf' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `فاتورة - ${invoice.invoiceNumber}`,
          text: `فاتورة مبيعات رقم ${invoice.invoiceNumber} - ${settings.centerName}`,
        });
        return { success: true, filename };
      } else {
        // Fallback to downloading real PDF
        pdfDoc.save(filename);
        return { success: true, filename };
      }
    }
  } catch (error: any) {
    // If user cancelled Android share dialog, it is not an error
    if (error?.message && error.message.toLowerCase().includes('canceled')) {
      return { success: true, filename };
    }
    console.error('Error sharing invoice PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر مشاركة الفاتورة',
    };
  }
};

/**
 * Builds clean HTML for the Daily Inventory Audit (Jard) Report for PDF export
 */
export const buildInventoryAuditHtml = (
  auditData: any,
  settings: AppSettings,
  auditDateStr?: string
): string => {
  const rate = auditData.exchangeRate || settings.exchangeRate || 15000;
  const dateStr = auditDateStr || new Date().toLocaleDateString('ar-SY', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const hasPartner = Boolean(settings.hasPartner);
  const storeNameDisplay = escapeHtmlStr(settings.centerName?.trim() || 'الصادق');
  const ownerDisplay = escapeHtmlStr((settings.ownerName || '').trim() || 'صاحب المشروع');
  const partnerDisplay = escapeHtmlStr((settings.partnerName || '').trim() || auditData.partnerSummary?.partnerName || 'الشريك');

  return `
    <div style="font-family: Arial, sans-serif; direction: rtl; text-align: right; color: #1e293b; background: #ffffff; padding: 24px; max-width: 780px; margin: 0 auto; line-height: 1.5;">
      
      <!-- Header -->
      <div style="text-align: center; border-bottom: 2px solid #0f766e; padding-bottom: 16px; margin-bottom: 20px;">
        <h1 style="margin: 0; font-size: 22px; color: #0f766e; font-weight: bold;">
          ${storeNameDisplay}
        </h1>
        <div style="font-size: 16px; font-weight: bold; color: #1e293b; margin-top: 6px;">
          تقرير الجرد والمركز المالي اليومي الشامل (Jard)
        </div>
        <div style="font-size: 13px; color: #64748b; margin-top: 4px;">
          التاريخ: <strong>${dateStr}</strong> | سعر الصرف المعتمد: <strong>${rate.toLocaleString()} ل.س / $</strong>
        </div>
      </div>

      <!-- Quick KPI Badges -->
      <div style="display: flex; gap: 12px; margin-bottom: 20px;">
        <div style="flex: 1; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 12px; padding: 12px; text-align: center;">
          <div style="font-size: 12px; color: #166534; font-weight: bold;">الرصيد النقدي بالليرة</div>
          <div style="font-size: 18px; font-weight: bold; color: #14532d; margin-top: 4px;">
            ${auditData.cashSYP.toLocaleString()} <span style="font-size: 12px;">ل.س</span>
          </div>
        </div>
        <div style="flex: 1; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 12px; padding: 12px; text-align: center;">
          <div style="font-size: 12px; color: #1e40af; font-weight: bold;">الرصيد النقدي بالدولار</div>
          <div style="font-size: 18px; font-weight: bold; color: #1e3a8a; margin-top: 4px;">
            $ ${auditData.cashUSD.toLocaleString()}
          </div>
        </div>
        <div style="flex: 1; background: #fffbeb; border: 1px solid #fde68a; border-radius: 12px; padding: 12px; text-align: center;">
          <div style="font-size: 12px; color: #92400e; font-weight: bold;">قيمة بضاعة المستودع</div>
          <div style="font-size: 18px; font-weight: bold; color: #78350f; margin-top: 4px;">
            $ ${Math.round(auditData.totalInventoryInUSD).toLocaleString()}
          </div>
        </div>
      </div>

      <!-- Section: Detailed Debts & Receivables -->
      <div style="margin-bottom: 20px;">
        <h3 style="font-size: 14px; font-weight: bold; background: #f1f5f9; padding: 8px 12px; border-radius: 8px; margin: 0 0 10px 0; color: #334155; border-right: 4px solid #0ea5e9;">
          1. أرصدة الديون والذمم (بالليرة والدولار)
        </h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
          <thead>
            <tr style="background: #f8fafc; border-bottom: 2px solid #cbd5e1; text-align: right;">
              <th style="padding: 8px;">البيان</th>
              <th style="padding: 8px;">المبلغ بالليرة السورية</th>
              <th style="padding: 8px;">المبلغ بالدولار</th>
              <th style="padding: 8px;">الإجمالي بالدولار</th>
            </tr>
          </thead>
          <tbody>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">ديون العملاء الإجمالية (لنا)</td>
              <td style="padding: 8px; color: #0284c7; font-weight: bold;">${auditData.customerDebtSYP.toLocaleString()} ل.س</td>
              <td style="padding: 8px; color: #0284c7; font-weight: bold;">$ ${auditData.customerDebtUSD.toLocaleString()}</td>
              <td style="padding: 8px; font-weight: bold;">$ ${Math.round(auditData.customerDebtsInUSD).toLocaleString()}</td>
            </tr>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">ديون شخصية وأخرى لنا (أصل للمشروع)</td>
              <td style="padding: 8px; color: #059669; font-weight: bold;">${(auditData.combinedOtherAndPersonalReceivablesSYP || auditData.otherReceivablesSYP || 0).toLocaleString()} ل.س</td>
              <td style="padding: 8px; color: #059669; font-weight: bold;">$ ${(auditData.combinedOtherAndPersonalReceivablesUSD || auditData.otherReceivablesUSD || 0).toLocaleString()}</td>
              <td style="padding: 8px; color: #059669; font-weight: bold;">$ ${Math.round(auditData.combinedOtherAndPersonalReceivablesInUSD || auditData.otherReceivablesInUSD || 0).toLocaleString()}</td>
            </tr>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">ديون الموردين والمطالبات (علينا)</td>
              <td style="padding: 8px; color: #dc2626; font-weight: bold;">${auditData.supplierDebtSYP.toLocaleString()} ل.س</td>
              <td style="padding: 8px; color: #dc2626; font-weight: bold;">$ ${auditData.supplierDebtUSD.toLocaleString()}</td>
              <td style="padding: 8px; color: #dc2626; font-weight: bold;">$ ${Math.round(auditData.supplierDebtsInUSD).toLocaleString()}</td>
            </tr>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">التزامات وديون شخصية علينا (على المشروع)</td>
              <td style="padding: 8px; color: #e11d48; font-weight: bold;">${(auditData.combinedOtherAndPersonalPayablesSYP || auditData.otherPayablesSYP || 0).toLocaleString()} ل.س</td>
              <td style="padding: 8px; color: #e11d48; font-weight: bold;">$ ${(auditData.combinedOtherAndPersonalPayablesUSD || auditData.otherPayablesUSD || 0).toLocaleString()}</td>
              <td style="padding: 8px; color: #e11d48; font-weight: bold;">$ ${Math.round(auditData.combinedOtherAndPersonalPayablesInUSD || auditData.otherPayablesInUSD || 0).toLocaleString()}</td>
            </tr>
            ${(auditData.supplierAdvancesInUSD || 0) > 0 ? `
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">سلف ورصيد دائن لنا عند الموردين (أصل)</td>
              <td style="padding: 8px; color: #059669; font-weight: bold;">${(auditData.supplierAdvancesSYP || 0).toLocaleString()} ل.س</td>
              <td style="padding: 8px; color: #059669; font-weight: bold;">$ ${(auditData.supplierAdvancesUSD || 0).toLocaleString()}</td>
              <td style="padding: 8px; color: #059669; font-weight: bold;">$ ${Math.round(auditData.supplierAdvancesInUSD || 0).toLocaleString()}</td>
            </tr>` : ''}
            ${(auditData.customerCreditsInUSD || 0) > 0 ? `
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">أرصدة دائنة وسلف العملاء (التزام علينا)</td>
              <td style="padding: 8px; color: #dc2626; font-weight: bold;">${(auditData.customerCreditsSYP || 0).toLocaleString()} ل.س</td>
              <td style="padding: 8px; color: #dc2626; font-weight: bold;">$ ${(auditData.customerCreditsUSD || 0).toLocaleString()}</td>
              <td style="padding: 8px; color: #dc2626; font-weight: bold;">$ ${Math.round(auditData.customerCreditsInUSD || 0).toLocaleString()}</td>
            </tr>` : ''}
          </tbody>
        </table>
      </div>

      <!-- Section: Partners / Owner Capital & Withdrawals -->
      <div style="margin-bottom: 20px;">
        <h3 style="font-size: 14px; font-weight: bold; background: #f1f5f9; padding: 8px 12px; border-radius: 8px; margin: 0 0 10px 0; color: #334155; border-right: 4px solid #8b5cf6;">
          ${hasPartner ? '2. حسابات الشركاء والمسحوبات' : `2. حساب ${ownerDisplay} والمسحوبات الشخصية`}
        </h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
          <thead>
            <tr style="background: #f8fafc; border-bottom: 2px solid #cbd5e1; text-align: right;">
              <th style="padding: 8px;">الشخص</th>
              <th style="padding: 8px;">رأس المال</th>
              <th style="padding: 8px;">مسحوبات نقدية</th>
              <th style="padding: 8px;">مسحوبات بضاعة</th>
              <th style="padding: 8px;">إجمالي المسحوبات بالدولار</th>
            </tr>
          </thead>
          <tbody>
            ${hasPartner ? `
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">${partnerDisplay}</td>
              <td style="padding: 8px; font-weight: bold; color: #7c3aed;">$ ${auditData.partnerSummary.totalCapitalUSD.toLocaleString()}</td>
              <td style="padding: 8px;">${auditData.partnerSummary.partnerCashSYP.toLocaleString()} ل.س + $${auditData.partnerSummary.partnerCashUSD}</td>
              <td style="padding: 8px;">${auditData.partnerSummary.partnerGoodsSYP.toLocaleString()} ل.س + $${auditData.partnerSummary.partnerGoodsUSD}</td>
              <td style="padding: 8px; font-weight: bold; color: #b91c1c;">$ ${Math.round(auditData.partnerSummary.partnerTotalWithdrawnUSD).toLocaleString()}</td>
            </tr>
            ` : ''}
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 8px; font-weight: bold;">${ownerDisplay} (الإدارة)</td>
              <td style="padding: 8px; color: #64748b;">(مجهود وإدارة)</td>
              <td style="padding: 8px;">${auditData.partnerSummary.abdallahCashSYP.toLocaleString()} ل.س + $${auditData.partnerSummary.abdallahCashUSD}</td>
              <td style="padding: 8px;">${auditData.partnerSummary.abdallahGoodsSYP.toLocaleString()} ل.س + $${auditData.partnerSummary.abdallahGoodsUSD}</td>
              <td style="padding: 8px; font-weight: bold; color: #b91c1c;">$ ${Math.round(auditData.partnerSummary.abdallahTotalWithdrawnUSD).toLocaleString()}</td>
            </tr>
          </tbody>
        </table>
      </div>

      ${auditData.openingBalancesReport ? `
      <!-- Section: Opening Balances Report -->
      <div style="margin-bottom: 20px;">
        <h3 style="font-size: 14px; font-weight: bold; background: #f1f5f9; padding: 8px 12px; border-radius: 8px; margin: 0 0 10px 0; color: #334155; border-right: 4px solid #6366f1;">
          3. ملخص الأرصدة الافتتاحية للمشروع
        </h3>
        <table style="width: 100%; border-collapse: collapse; font-size: 12px;">
          <tbody>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 6px 8px; font-weight: bold;">الصندوق الافتتاحي</td>
              <td style="padding: 6px 8px;">$ ${auditData.openingBalancesReport.cashOpeningUSD.toLocaleString()} + ${auditData.openingBalancesReport.cashOpeningSYP.toLocaleString()} ل.س</td>
              <td style="padding: 6px 8px; font-weight: bold;">المعادل: $ ${Math.round(auditData.openingBalancesReport.cashOpeningInUSD).toLocaleString()}</td>
            </tr>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 6px 8px; font-weight: bold;">الديون الشخصية والأخرى الافتتاحية (لنا)</td>
              <td style="padding: 6px 8px; color: #059669;">$ ${auditData.openingBalancesReport.personalAndOtherOpeningReceivablesUSD.toLocaleString()} + ${auditData.openingBalancesReport.personalAndOtherOpeningReceivablesSYP.toLocaleString()} ل.س</td>
              <td style="padding: 6px 8px; font-weight: bold; color: #059669;">المعادل: $ ${Math.round(auditData.openingBalancesReport.personalAndOtherOpeningReceivablesInUSD).toLocaleString()}</td>
            </tr>
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 6px 8px; font-weight: bold;">الالتزامات والديون الشخصية الافتتاحية (علينا)</td>
              <td style="padding: 6px 8px; color: #dc2626;">$ ${auditData.openingBalancesReport.personalAndOtherOpeningPayablesUSD.toLocaleString()} + ${auditData.openingBalancesReport.personalAndOtherOpeningPayablesSYP.toLocaleString()} ل.س</td>
              <td style="padding: 6px 8px; font-weight: bold; color: #dc2626;">المعادل: $ ${Math.round(auditData.openingBalancesReport.personalAndOtherOpeningPayablesInUSD).toLocaleString()}</td>
            </tr>
            ${(auditData.openingBalancesReport.openingWithdrawalsInUSD || 0) > 0 ? `
            <tr style="border-bottom: 1px solid #e2e8f0;">
              <td style="padding: 6px 8px; font-weight: bold;">المسحوبات الافتتاحية السابقة (بدون صندوق)</td>
              <td style="padding: 6px 8px; color: #7c3aed;">${ownerDisplay}: ${(auditData.openingBalancesReport.openingAbdallahWithdrawalsSYP || 0).toLocaleString()} ل.س + $${(auditData.openingBalancesReport.openingAbdallahWithdrawalsUSD || 0).toLocaleString()}${hasPartner ? ` | ${partnerDisplay}: ${(auditData.openingBalancesReport.openingPartnerWithdrawalsSYP || 0).toLocaleString()} ل.س + $${(auditData.openingBalancesReport.openingPartnerWithdrawalsUSD || 0).toLocaleString()}` : ''}</td>
              <td style="padding: 6px 8px; font-weight: bold; color: #7c3aed;">المعادل: $ ${Math.round(auditData.openingBalancesReport.openingWithdrawalsInUSD || 0).toLocaleString()}</td>
            </tr>
            ` : ''}
            <tr>
              <td style="padding: 6px 8px; font-weight: bold;">صافي القيمة الافتتاحية للمشروع</td>
              <td style="padding: 6px 8px;">${auditData.openingBalancesReport.netOpeningWorthSYP.toLocaleString()} ل.س</td>
              <td style="padding: 6px 8px; font-weight: bold; color: #4f46e5;">$ ${Math.round(auditData.openingBalancesReport.netOpeningWorthUSD).toLocaleString()}</td>
            </tr>
          </tbody>
        </table>
      </div>
      ` : ''}

      <!-- Section: Final Project Position Summary (صافي المشروع) -->
      <div style="background: #0f172a; color: #ffffff; border-radius: 16px; padding: 20px; margin-top: 24px;">
        <div style="font-size: 15px; font-weight: bold; margin-bottom: 14px; text-align: center; color: #38bdf8;">
          النتيجة الختامية: صافي القيمة الفعلية للمشروع (Equity & Net Worth)
        </div>
        <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #334155; padding-bottom: 8px; font-size: 13px;">
          <span>إجمالي الموجودات (نقدية + بضاعة + ديون عملاء + ذمم مدينة):</span>
          <span style="font-weight: bold; color: #4ade80;">$ ${Math.round(auditData.totalAssetsUSD).toLocaleString()}</span>
        </div>
        <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #334155; padding: 8px 0; font-size: 13px;">
          <span>إجمالي الالتزامات (ديون موردين + التزامات وديون شخصية):</span>
          <span style="font-weight: bold; color: #f87171;">- $ ${Math.round(auditData.totalLiabilitiesUSD).toLocaleString()}</span>
        </div>
        <div style="display: flex; justify-content: space-between; padding-top: 12px; font-size: 16px; font-weight: bold;">
          <span>الصافي الفعلي للمشروع الآن (قائم):</span>
          <span style="color: #fbbf24;">$ ${Math.round(auditData.netProjectWorthUSD).toLocaleString()} (~ ${(Math.round(auditData.netProjectWorthSYP)).toLocaleString()} ل.س)</span>
        </div>
        <div style="display: flex; justify-content: space-between; padding-top: 8px; font-size: 12px; color: #94a3b8;">
          <span>صافي النمو والأرباح بعد احتساب مسحوبات الشركاء:</span>
          <span style="font-weight: bold; color: ${auditData.netProfitOrLossUSD >= 0 ? '#4ade80' : '#f87171'};">
            ${auditData.netProfitOrLossUSD >= 0 ? '+' : ''}$ ${Math.round(auditData.netProfitOrLossUSD).toLocaleString()}
          </span>
        </div>
      </div>

      <!-- Footer Note -->
      <div style="margin-top: 24px; text-align: center; font-size: 11px; color: #64748b; border-top: 1px solid #e2e8f0; padding-top: 12px;">
        تم استخراج هذا التقرير تلقائياً عبر نظام الصادق المحاسبي (${storeNameDisplay}) | جميع الأرقام مطابقة للحركات الفعلية
      </div>
    </div>
  `;
};

/**
 * Creates a jsPDF document for the Daily Inventory Audit (Jard) Report
 */
export const generateInventoryAuditPdfDoc = async (
  auditData: any,
  settings: AppSettings,
  auditDateStr?: string
): Promise<jsPDF> => {
  const htmlString = buildInventoryAuditHtml(auditData, settings, auditDateStr);

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.top = '-9999px';
  container.style.left = '-9999px';
  container.style.width = '780px';
  container.style.zIndex = '-9999';
  container.innerHTML = htmlString;
  document.body.appendChild(container);

  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
    });

    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const pdfDoc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pdfWidth = pdfDoc.internal.pageSize.getWidth();
    const pdfHeight = (canvas.height * pdfWidth) / canvas.width;

    pdfDoc.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
    return pdfDoc;
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
};

/**
 * Saves the Daily Inventory Audit PDF locally or downloads it.
 */
export const saveInventoryAuditPdfLocally = async (
  auditData: any,
  settings: AppSettings,
  auditDateStr?: string
): Promise<InvoicePdfResult> => {
  const dateFormatted = auditDateStr || new Date().toISOString().slice(0, 10);
  const filename = `jard-alsadiq-${dateFormatted}.pdf`;

  try {
    const pdfDoc = await generateInventoryAuditPdfDoc(auditData, settings, auditDateStr);
    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    if (Capacitor.isNativePlatform()) {
      const fileResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      return { success: true, filename, uri: fileResult.uri };
    } else {
      pdfDoc.save(filename);
      return { success: true, filename };
    }
  } catch (error: any) {
    console.error('Error saving audit PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر حفظ تقرير الجرد',
    };
  }
};

/**
 * Generates and shares a Daily Inventory Audit PDF
 */
export const shareInventoryAuditPdf = async (
  auditData: any,
  settings: AppSettings,
  auditDateStr?: string
): Promise<InvoicePdfResult> => {
  const dateFormatted = auditDateStr || new Date().toISOString().slice(0, 10);
  const filename = `jard-alsadiq-${dateFormatted}.pdf`;
  const storeDisplay = settings.centerName?.trim() || 'الصادق';

  try {
    const pdfDoc = await generateInventoryAuditPdfDoc(auditData, settings, auditDateStr);
    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    if (Capacitor.isNativePlatform()) {
      const fileResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      await Share.share({
        title: `تقرير الجرد اليومي - ${storeDisplay}`,
        text: `تقرير الجرد والمركز المالي اليومي - ${storeDisplay} (${dateFormatted})`,
        url: fileResult.uri,
        dialogTitle: `مشاركة تقرير الجرد اليومي`,
      });

      return { success: true, filename, uri: fileResult.uri };
    } else {
      const blob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
      const file = new File([blob], filename, { type: 'application/pdf' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `تقرير الجرد اليومي`,
          text: `تقرير الجرد والمركز المالي اليومي - ${storeDisplay}`,
        });
        return { success: true, filename };
      } else {
        pdfDoc.save(filename);
        return { success: true, filename };
      }
    }
  } catch (error: any) {
    if (error?.message && error.message.toLowerCase().includes('canceled')) {
      return { success: true, filename };
    }
    console.error('Error sharing audit PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر مشاركة تقرير الجرد',
    };
  }
};

/**
 * Builds HTML for Supplier Statement (كشف حساب المورد)
 * Requirement 8: Date, Invoice number, Purchase, SYP payment, USD payment, Credit/overpayment, Debt, Exchange rate, Balance after transaction
 */
export const buildSupplierStatementHtml = (
  supplier: any,
  statementItems: Array<{
    date: string;
    title?: string;
    invoiceNumber: string;
    purchaseText: string;
    sypMovement?: number;
    usdMovement?: number;
    paidSYP: number;
    paidUSD: number;
    creditUSD: number;
    debtUSD: number;
    exchangeRate: number;
    balanceAfterSYP?: number;
    balanceAfterUSD: number;
    notes?: string;
  }>,
  currentBalanceUSD: number,
  settings: AppSettings,
  startDate?: string,
  endDate?: string,
  currentBalanceSYP?: number,
  totals?: {
    totalInvoicesCount?: number;
    totalPaymentsSYP?: number;
    totalPaymentsUSD?: number;
  }
): string => {
  const dateFormatted = new Date().toLocaleDateString('ar-SY');
  const periodText = startDate && endDate
    ? `من ${startDate} إلى ${endDate}`
    : startDate
    ? `من ${startDate}`
    : endDate
    ? `حتى ${endDate}`
    : 'جميع الحركات المسجلة';

  const finalSYP = currentBalanceSYP ?? 0;

  const rows = statementItems
    .map((item, idx) => {
      const sypVal = item.sypMovement ?? (item.paidSYP > 0 ? -item.paidSYP : 0);
      const usdVal = item.usdMovement ?? (item.paidUSD > 0 ? -item.paidUSD : item.debtUSD);
      const sypText =
        sypVal !== 0
          ? `${sypVal < 0 ? '-' : ''}${Math.abs(sypVal).toLocaleString('en-US')} ل.س`
          : '-';
      const usdText =
        usdVal !== 0
          ? `${usdVal < 0 ? '-' : ''}$${Math.abs(usdVal).toLocaleString('en-US')}`
          : '-';
      const balSYP = item.balanceAfterSYP ?? 0;

      return `
      <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
        <td style="padding: 6px 4px; text-align: center; color: #64748b;">${idx + 1}</td>
        <td style="padding: 6px 4px; font-family: monospace; white-space: nowrap;">
          ${new Date(item.date).toLocaleDateString('ar-SY')}
        </td>
        <td style="padding: 6px 4px; font-weight: 700;">${item.title || item.invoiceNumber}</td>
        <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 700; color: ${
          sypVal < 0 ? '#047857' : sypVal > 0 ? '#0f172a' : '#94a3b8'
        };">
          ${sypText}
        </td>
        <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 700; color: ${
          usdVal < 0 ? '#047857' : usdVal > 0 ? '#1d4ed8' : '#94a3b8'
        };">
          ${usdText}
        </td>
        <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 800; color: ${
          balSYP > 0 ? '#b91c1c' : '#047857'
        };">
          ${balSYP.toLocaleString('en-US')} ل.س
        </td>
        <td style="padding: 6px 4px; text-align: left; font-weight: 800; font-family: monospace; color: ${
          item.balanceAfterUSD > 0 ? '#b91c1c' : '#047857'
        };">
          $${item.balanceAfterUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
        </td>
        <td style="padding: 6px 4px; color: #64748b; font-size: 10px;">
          ${item.notes || '-'}
        </td>
      </tr>
    `;
    })
    .join('');

  return `
    <div style="font-family: 'Cairo', 'Segoe UI', Tahoma, sans-serif; direction: rtl; padding: 24px; background: #ffffff; color: #0f172a; width: 780px; box-sizing: border-box;">
      <!-- Header -->
      <div style="border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px; display: flex; justify-content: space-between; align-items: flex-start;">
        <div>
          <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #0f172a;">${escapeHtmlStr(settings.centerName?.trim() || 'الصادق')}</h1>
          <p style="margin: 3px 0 0 0; font-size: 11px; color: #475569;">سجل المحاسبة وإدارة حسابات الموردين وتوريد البضاعة</p>
        </div>
        <div style="text-align: left;">
          <div style="font-size: 14px; font-weight: 800; color: #1e293b;">كشف حساب مورد (Statement)</div>
          <div style="font-size: 11px; color: #64748b; margin-top: 2px;">تاريخ الاستخراج: ${dateFormatted}</div>
        </div>
      </div>

      <!-- Supplier Info & Dual Independent Balances -->
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 16px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: center;">
        <div>
          <div style="font-size: 14px; font-weight: 800; color: #0f172a;">المورد: ${supplier.name} ${supplier.company ? `(${supplier.company})` : ''}</div>
          <div style="font-size: 11px; color: #475569; margin-top: 2px;">الهاتف: ${supplier.phone || 'غير مسجل'} ${supplier.address ? `• العنوان: ${supplier.address}` : ''} • الفترة: ${periodText}</div>
        </div>
        <div style="text-align: left;">
          <span style="font-size: 11px; color: #64748b; display: block;">الرصيد المستحق:</span>
          <div style="font-size: 15px; font-weight: 900; font-family: monospace; color: ${finalSYP > 0 ? '#b91c1c' : '#047857'};">
            ${finalSYP.toLocaleString('en-US')} ل.س
          </div>
          <div style="font-size: 15px; font-weight: 900; font-family: monospace; color: ${currentBalanceUSD > 0 ? '#b91c1c' : '#047857'};">
            $${currentBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} USD
          </div>
        </div>
      </div>

      ${totals ? `
      <div style="display: flex; gap: 8px; margin-bottom: 14px;">
        <div style="flex: 1; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px; text-align: center;">
          <span style="font-size: 10px; color: #64748b; display: block;">إجمالي الفواتير</span>
          <span style="font-size: 13px; font-weight: 800; font-family: monospace;">${totals.totalInvoicesCount ?? 0}</span>
        </div>
        <div style="flex: 1; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 8px; text-align: center;">
          <span style="font-size: 10px; color: #15803d; display: block;">إجمالي المدفوعات بالليرة</span>
          <span style="font-size: 13px; font-weight: 800; font-family: monospace; color: #15803d;">${(totals.totalPaymentsSYP ?? 0).toLocaleString('en-US')} ل.س</span>
        </div>
        <div style="flex: 1; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 8px; text-align: center;">
          <span style="font-size: 10px; color: #15803d; display: block;">إجمالي المدفوعات بالدولار</span>
          <span style="font-size: 13px; font-weight: 800; font-family: monospace; color: #15803d;">$${(totals.totalPaymentsUSD ?? 0).toLocaleString('en-US')}</span>
        </div>
      </div>
      ` : ''}

      <!-- Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <thead>
          <tr style="background: #0f172a; color: #ffffff; font-size: 10px; font-weight: 700;">
            <th style="padding: 7px 4px; text-align: center; width: 25px;">#</th>
            <th style="padding: 7px 4px; text-align: right;">التاريخ</th>
            <th style="padding: 7px 4px; text-align: right;">الحركة</th>
            <th style="padding: 7px 4px; text-align: center;">ليرة سورية</th>
            <th style="padding: 7px 4px; text-align: center;">دولار</th>
            <th style="padding: 7px 4px; text-align: center;">المتبقي ل.س</th>
            <th style="padding: 7px 4px; text-align: left;">المتبقي دولار</th>
            <th style="padding: 7px 4px; text-align: right;">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          ${rows.length > 0 ? rows : `<tr><td colspan="8" style="padding: 16px; text-align: center; color: #94a3b8; font-size: 12px;">لا توجد حركات مسجلة خلال الفترة المحددة</td></tr>`}
        </tbody>
        <tfoot>
          <tr style="background: #f1f5f9; font-weight: 900; font-size: 11px; border-top: 2px solid #0f172a;">
            <td colspan="5" style="padding: 7px 6px; text-align: right;">الرصيد المتبقي النهائي:</td>
            <td style="padding: 7px 4px; text-align: center; font-family: monospace; color: ${finalSYP > 0 ? '#b91c1c' : '#047857'};">${finalSYP.toLocaleString('en-US')} ل.س</td>
            <td style="padding: 7px 4px; text-align: left; font-family: monospace; color: ${currentBalanceUSD > 0 ? '#b91c1c' : '#047857'};">$${currentBalanceUSD.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>

      <!-- Summary & Signatures -->
      <div style="border-top: 1px solid #e2e8f0; padding-top: 14px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 11px; color: #64748b;">
        <div>
          <div>توقيع المسؤول / المحاسب: ..............................</div>
        </div>
        <div style="text-align: left;">
          <div>ختم وتوقيع المورد بالاعتماد: ..............................</div>
        </div>
      </div>
    </div>
  `;
};

/**
 * Generates and downloads a Supplier Statement PDF
 */
export const exportSupplierStatementPdf = async (
  supplier: any,
  statementItems: any[],
  currentBalanceUSD: number,
  settings: AppSettings,
  startDate?: string,
  endDate?: string,
  currentBalanceSYP?: number,
  totals?: {
    totalInvoicesCount?: number;
    totalPaymentsSYP?: number;
    totalPaymentsUSD?: number;
  }
): Promise<InvoicePdfResult> => {
  const filename = `statement-${supplier.name.replace(/\s+/g, '_')}-${new Date().toISOString().slice(0, 10)}.pdf`;
  const htmlString = buildSupplierStatementHtml(
    supplier,
    statementItems,
    currentBalanceUSD,
    settings,
    startDate,
    endDate,
    currentBalanceSYP,
    totals
  );

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.top = '-9999px';
  container.style.left = '-9999px';
  container.style.width = '780px';
  container.style.zIndex = '-9999';
  container.innerHTML = htmlString;
  document.body.appendChild(container);

  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
    });

    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const pdfDoc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pdfWidth = pdfDoc.internal.pageSize.getWidth();
    const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
    pdfDoc.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);

    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    if (Capacitor.isNativePlatform()) {
      const fileResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      await Share.share({
        title: `كشف حساب المورد - ${supplier.name}`,
        text: `كشف حساب المورد ${supplier.name} - ${settings.centerName?.trim() || 'الصادق'}`,
        url: fileResult.uri,
        dialogTitle: `مشاركة كشف حساب المورد`,
      });

      return { success: true, filename, uri: fileResult.uri };
    } else {
      pdfDoc.save(filename);
      return { success: true, filename };
    }
  } catch (error: any) {
    console.error('Error generating supplier statement PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر إنشاء كشف الحساب',
    };
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
};

export interface CustomerAuditItem {
  id: string;
  name: string;
  shopName?: string;
  phone?: string;
  balanceSYP: number;
  balanceUSD: number;
  currentValuationUSD: number;
  historicalEquivalentUSD: number;
  valuationEffectUSD: number;
}

export interface CustomerAuditTotals {
  totalSYP: number;
  totalUSD: number;
  totalCurrentValuationUSD: number;
  totalHistoricalUSD: number;
  totalValuationEffectUSD: number;
  customersWithDebtCount: number;
}

export const buildCustomerAuditHtml = (
  items: CustomerAuditItem[],
  totals: CustomerAuditTotals,
  settings: AppSettings,
  currentRate: number
): string => {
  const dateStr = new Date().toLocaleDateString('ar-SY', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const rows = items
    .map((c, idx) => {
      const effectSign = c.valuationEffectUSD > 0 ? '+' : '';
      const effectColor = c.valuationEffectUSD < 0 ? '#b91c1c' : c.valuationEffectUSD > 0 ? '#047857' : '#64748b';
      return `
        <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
          <td style="padding: 6px 4px; text-align: center; color: #64748b;">${idx + 1}</td>
          <td style="padding: 6px 4px; text-align: right; font-weight: 700; color: #0f172a;">
            ${c.name}
            ${c.shopName ? `<span style="font-size: 10px; color: #64748b; display: block;">${c.shopName}</span>` : ''}
          </td>
          <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 600; color: #1e293b;">
            ${c.balanceSYP !== 0 ? `${c.balanceSYP.toLocaleString('en-US')} ل.س` : '-'}
          </td>
          <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 600; color: #2563eb;">
            ${c.balanceUSD !== 0 ? `$${c.balanceUSD.toLocaleString('en-US')}` : '-'}
          </td>
          <td style="padding: 6px 4px; text-align: center; font-family: monospace; color: #475569;">
            $${c.historicalEquivalentUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </td>
          <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 800; color: #0f172a;">
            $${c.currentValuationUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </td>
          <td style="padding: 6px 4px; text-align: left; font-family: monospace; font-weight: 700; color: ${effectColor};">
            ${effectSign}$${c.valuationEffectUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </td>
        </tr>
      `;
    })
    .join('');

  return `
    <div style="
      width: 780px;
      background-color: #ffffff;
      color: #0f172a;
      direction: rtl;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      font-size: 12px;
      line-height: 1.5;
      padding: 28px;
      box-sizing: border-box;
      border: 1px solid #cbd5e1;
      margin: 0 auto;
    ">
      <!-- Header -->
      <div style="text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px;">
        <h1 style="margin: 0 0 4px 0; font-size: 20px; font-weight: 900; color: #153243;">
          ${escapeHtmlStr(settings.centerName?.trim() || 'الصادق')}
        </h1>
        <div style="font-size: 14px; font-weight: 800; color: #2563eb;">
          تقرير جرد وتدقيق ديون العملاء وأثر تغير سعر الصرف (Customer Audit)
        </div>
        <div style="font-size: 11px; color: #64748b; margin-top: 4px;">
          تاريخ التقرير: ${dateStr} • سعر الصرف الحالي المعتمد: 1$ = ${currentRate.toLocaleString('en-US')} ل.س
        </div>
      </div>

      <!-- KPI Summary Cards -->
      <div style="display: flex; gap: 8px; margin-bottom: 16px;">
        <div style="flex: 1; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; text-align: center;">
          <span style="font-size: 10px; color: #64748b; display: block;">إجمالي ديون الليرة</span>
          <span style="font-size: 14px; font-weight: 800; font-family: monospace; color: #0f172a;">
            ${totals.totalSYP.toLocaleString('en-US')} ل.س
          </span>
        </div>
        <div style="flex: 1; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 10px; text-align: center;">
          <span style="font-size: 10px; color: #1d4ed8; display: block;">إجمالي ديون الدولار</span>
          <span style="font-size: 14px; font-weight: 800; font-family: monospace; color: #1d4ed8;">
            $${totals.totalUSD.toLocaleString('en-US')}
          </span>
        </div>
        <div style="flex: 1; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 8px; padding: 10px; text-align: center;">
          <span style="font-size: 10px; color: #15803d; display: block;">التقييم الحالي بالدولار</span>
          <span style="font-size: 15px; font-weight: 900; font-family: monospace; color: #15803d;">
            $${totals.totalCurrentValuationUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </span>
        </div>
        <div style="flex: 1; background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 10px; text-align: center;">
          <span style="font-size: 10px; color: #b91c1c; display: block;">أثر تغير سعر الصرف</span>
          <span style="font-size: 14px; font-weight: 800; font-family: monospace; color: ${totals.totalValuationEffectUSD < 0 ? '#b91c1c' : '#15803d'};">
            ${totals.totalValuationEffectUSD > 0 ? '+' : ''}$${totals.totalValuationEffectUSD.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
          </span>
        </div>
      </div>

      <!-- Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <thead>
          <tr style="background: #0f172a; color: #ffffff; font-size: 10px; font-weight: 700;">
            <th style="padding: 7px 4px; text-align: center; width: 25px;">#</th>
            <th style="padding: 7px 4px; text-align: right;">اسم العميل / المحل</th>
            <th style="padding: 7px 4px; text-align: center;">رصيد الليرة (SYP)</th>
            <th style="padding: 7px 4px; text-align: center;">رصيد الدولار (USD)</th>
            <th style="padding: 7px 4px; text-align: center;">المعادل التاريخي ($)</th>
            <th style="padding: 7px 4px; text-align: center;">التقييم الحالي ($)</th>
            <th style="padding: 7px 4px; text-align: left;">أثر الصرف ($)</th>
          </tr>
        </thead>
        <tbody>
          ${rows.length > 0 ? rows : `<tr><td colspan="7" style="padding: 16px; text-align: center; color: #94a3b8; font-size: 12px;">لا توجد ديون مسجلة على العملاء</td></tr>`}
        </tbody>
      </table>

      <!-- Footer -->
      <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; display: flex; justify-content: space-between; font-size: 10px; color: #64748b;">
        <span>نظام الصادق المحاسبي • نظام محاسبي دقيق ثنائي العملة</span>
        <span>توقيع المحاسب / الإدارة: ..............................</span>
      </div>
    </div>
  `;
};

export const exportCustomerAuditPdf = async (
  items: CustomerAuditItem[],
  totals: CustomerAuditTotals,
  settings: AppSettings,
  currentRate: number
): Promise<InvoicePdfResult> => {
  const filename = `customer-audit-${new Date().toISOString().slice(0, 10)}.pdf`;
  const htmlString = buildCustomerAuditHtml(items, totals, settings, currentRate);

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.top = '-9999px';
  container.style.left = '-9999px';
  container.style.width = '780px';
  container.style.zIndex = '-9999';
  container.innerHTML = htmlString;
  document.body.appendChild(container);

  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
    });

    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const pdfDoc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pdfWidth = pdfDoc.internal.pageSize.getWidth();
    const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
    pdfDoc.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);

    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    if (Capacitor.isNativePlatform()) {
      const fileResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      await Share.share({
        title: `تقرير جرد ديون العملاء`,
        text: `تقرير جرد ديون العملاء - ${settings.centerName?.trim() || 'الصادق'}`,
        url: fileResult.uri,
        dialogTitle: `مشاركة تقرير جرد ديون العملاء`,
      });

      return { success: true, filename, uri: fileResult.uri };
    } else {
      pdfDoc.save(filename);
      return { success: true, filename };
    }
  } catch (error: any) {
    console.error('Error generating customer audit PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر إنشاء تقرير جرد العملاء',
    };
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
};

const escapeHtmlStr = (val?: string): string => {
  if (!val) return '';
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/**
 * Builds HTML for an individual unified Customer Statement (كشف حساب عميل)
 * Includes opening balance, invoices, checkout split payments, standalone payments,
 * applied credits, running dual balances (SYP & USD), and payment allocation details.
 */
export const buildCustomerStatementHtml = (
  statement: CustomerStatementSummary,
  settings: AppSettings,
  currentRate: number,
  startDate?: string,
  endDate?: string
): string => {
  const { customer } = statement;
  const dateFormatted = new Date().toLocaleDateString('ar-SY');
  const periodText =
    startDate && endDate
      ? `من ${startDate} إلى ${endDate}`
      : startDate
      ? `من ${startDate}`
      : endDate
      ? `حتى ${endDate}`
      : 'جميع الحركات المسجلة';

  const fmtUSD = (n: number) =>
    Number((n || 0).toFixed(4)).toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });

  const rowsHtml = statement.rows
    .map((row, idx) => {
      const sypNet = row.sypDebit - row.sypCredit;
      const usdNet = row.usdDebit - row.usdCredit;
      const sypDisplay =
        row.sypDebit > 0
          ? `+${Math.round(row.sypDebit).toLocaleString('en-US')} ل.س`
          : row.sypCredit > 0
          ? `−${Math.round(row.sypCredit).toLocaleString('en-US')} ل.س`
          : '—';
      const usdDisplay =
        row.usdDebit > 0
          ? `+$${fmtUSD(row.usdDebit)}`
          : row.usdCredit > 0
          ? `−$${fmtUSD(row.usdCredit)}`
          : '—';

      const detailParts: string[] = [];
      if (row.movementType === 'invoice' && row.hasDiscount && row.discount && row.discount > 0 && row.currency) {
        const sym = row.currency === 'USD' ? '$' : 'ل.س';
        const subFmt =
          row.currency === 'USD'
            ? fmtUSD(row.subtotal || 0)
            : Math.round(row.subtotal || 0).toLocaleString('en-US');
        const discFmt =
          row.currency === 'USD'
            ? fmtUSD(row.discount)
            : Math.round(row.discount).toLocaleString('en-US');
        detailParts.push(`قبل الخصم: ${subFmt} ${sym} • خصم: -${discFmt} ${sym}`);
      }
      if (row.originalAmount !== undefined && row.currency) {
        const sym = row.currency === 'USD' ? '$' : 'ل.س';
        const pmLabel = row.paymentMethod === 'transfer' ? 'حوالة' : row.paymentMethod === 'cash' ? 'نقداً' : '';
        detailParts.push(
          `الأصل: ${row.currency === 'USD' ? fmtUSD(row.originalAmount) : Math.round(row.originalAmount).toLocaleString('en-US')} ${sym}${pmLabel ? ` (${pmLabel})` : ''}`
        );
      }
      if (row.exchangeRate) {
        detailParts.push(`صرف: ${row.exchangeRate.toLocaleString('en-US')}`);
      }
      if (row.allocationSummary) {
        detailParts.push(row.allocationSummary);
      }
      if (row.notes) {
        detailParts.push(`ملاحظة: ${row.notes}`);
      }

      const balParts: string[] = [];
      if (Math.abs(row.balanceAfterSYP) > 0.5) {
        balParts.push(`${Math.round(row.balanceAfterSYP).toLocaleString('en-US')} ل.س`);
      }
      if (Math.abs(row.balanceAfterUSD) > 0.005) {
        balParts.push(`$${fmtUSD(row.balanceAfterUSD)}`);
      }
      if (balParts.length === 0) balParts.push('0');

      const credParts: string[] = [];
      if (row.creditAfterSYP > 0.5) credParts.push(`${Math.round(row.creditAfterSYP).toLocaleString('en-US')} ل.س`);
      if (row.creditAfterUSD > 0.005) credParts.push(`$${fmtUSD(row.creditAfterUSD)}`);

      return `
      <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
        <td style="padding: 6px 4px; text-align: center; color: #64748b;">${idx + 1}</td>
        <td style="padding: 6px 4px; font-family: monospace; white-space: nowrap;">
          ${new Date(row.date).toLocaleDateString('ar-SY')}
        </td>
        <td style="padding: 6px 4px; font-weight: 700; color: #0f172a;">
          ${escapeHtmlStr(row.title)}
          ${detailParts.length > 0 ? `<div style="font-size: 9px; font-weight: 500; color: #475569; margin-top: 2px;">${escapeHtmlStr(detailParts.join(' • '))}</div>` : ''}
        </td>
        <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 700; color: ${
          sypNet > 0 ? '#dc2626' : sypNet < 0 ? '#059669' : '#94a3b8'
        };">
          ${sypDisplay}
        </td>
        <td style="padding: 6px 4px; text-align: center; font-family: monospace; font-weight: 700; color: ${
          usdNet > 0 ? '#1d4ed8' : usdNet < 0 ? '#059669' : '#94a3b8'
        };">
          ${usdDisplay}
        </td>
        <td style="padding: 6px 4px; text-align: left; font-weight: 800; font-family: monospace; color: #1e293b;">
          <div>${balParts.join(' • ')}</div>
          ${credParts.length > 0 ? `<div style="font-size: 9px; color: #059669;">دائن: ${credParts.join(' • ')}</div>` : ''}
        </td>
      </tr>
    `;
    })
    .join('');

  const currentValuationUSD = Number(
    (statement.currentDebtUSD + (currentRate > 0 ? statement.currentDebtSYP / currentRate : 0)).toFixed(2)
  );

  return `
    <div dir="rtl" style="font-family: 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif; background-color: #ffffff; color: #0f172a; padding: 24px; width: 780px; box-sizing: border-box;">
      <!-- Header -->
      <div style="border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 16px;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start;">
          <div>
            <h1 style="font-size: 20px; font-weight: 900; margin: 0; color: #0f172a;">${escapeHtmlStr(settings.centerName?.trim() || 'الصادق')}</h1>
            <p style="font-size: 12px; color: #475569; margin: 2px 0 0 0;">${escapeHtmlStr(settings.centerAddress || '—')}</p>
            <p style="font-size: 11px; color: #64748b; margin: 2px 0 0 0;">هاتف: ${escapeHtmlStr(settings.centerPhone || '—')}</p>
          </div>
          <div style="text-align: left;">
            <div style="display: inline-block; background-color: #eff6ff; border: 1px solid #bfdbfe; color: #1e40af; font-size: 12px; font-weight: 800; padding: 4px 12px; border-radius: 8px; margin-bottom: 4px;">
              كشف حساب عميل موحد
            </div>
            <p style="font-size: 11px; color: #64748b; margin: 0; font-family: monospace;">تاريخ الاستخراج: ${dateFormatted}</p>
            <p style="font-size: 10px; color: #94a3b8; margin: 2px 0 0 0;">الفترة: ${escapeHtmlStr(periodText)}</p>
          </div>
        </div>
      </div>

      <!-- Customer Summary Info Card -->
      <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; margin-bottom: 14px;">
        <div style="display: flex; justify-content: space-between; font-size: 12px;">
          <div>
            <span style="color: #64748b;">اسم العميل:</span>
            <strong style="color: #0f172a; font-size: 13px; margin-right: 4px;">${escapeHtmlStr(customer.name)}</strong>
            ${customer.shopName ? `<span style="color: #475569; font-size: 11px;">(${escapeHtmlStr(customer.shopName)})</span>` : ''}
          </div>
          <div style="text-align: left;">
            <span style="color: #64748b;">رقم الهاتف:</span>
            <strong style="color: #0f172a; font-family: monospace;">${escapeHtmlStr(customer.phone || '—')}</strong>
          </div>
        </div>

        <div style="display: flex; gap: 8px; margin-top: 10px;">
          <div style="flex: 1; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 6px; padding: 7px; text-align: center;">
            <span style="font-size: 9px; color: #64748b; display: block;">الرصيد الافتتاحي</span>
            <strong style="font-size: 11px; font-family: monospace;">${Math.round(statement.openingSYP).toLocaleString('en-US')} ل.س • $${fmtUSD(statement.openingUSD)}</strong>
          </div>
          <div style="flex: 1; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 7px; text-align: center;">
            <span style="font-size: 9px; color: #1d4ed8; display: block;">إجمالي الفواتير (${statement.totalInvoicesCount})</span>
            <strong style="font-size: 11px; font-family: monospace; color: #1e40af;">${Math.round(statement.totalInvoicesSYP).toLocaleString('en-US')} ل.س • $${fmtUSD(statement.totalInvoicesUSD)}</strong>
          </div>
          <div style="flex: 1; background: #f0fdf4; border: 1px solid #bbf7d0; border-radius: 6px; padding: 7px; text-align: center;">
            <span style="font-size: 9px; color: #15803d; display: block;">المقبوضات الفعلية</span>
            <strong style="font-size: 11px; font-family: monospace; color: #166534;">${Math.round(statement.totalCashPaidSYP).toLocaleString('en-US')} ل.س • $${fmtUSD(statement.totalCashPaidUSD)}</strong>
          </div>
        </div>

        <div style="margin-top: 10px; padding-top: 10px; border-top: 1px dashed #cbd5e1; display: flex; justify-content: space-between; align-items: center;">
          <div>
            <span style="font-size: 11px; color: #64748b;">الرصيد المتبقي بذمة العميل:</span>
            <div style="font-size: 15px; font-weight: 900; color: ${statement.currentDebtSYP > 0.5 || statement.currentDebtUSD > 0.005 ? '#dc2626' : '#059669'}; font-family: monospace; margin-top: 2px;">
              ${statement.currentDebtSYP > 0.5 ? `${Math.round(statement.currentDebtSYP).toLocaleString('en-US')} ل.س` : ''}
              ${statement.currentDebtSYP > 0.5 && statement.currentDebtUSD > 0.005 ? ' + ' : ''}
              ${statement.currentDebtUSD > 0.005 ? `$${fmtUSD(statement.currentDebtUSD)}` : ''}
              ${statement.currentDebtSYP <= 0.5 && statement.currentDebtUSD <= 0.005 ? 'خالص (0)' : ''}
            </div>
            ${statement.availableCreditSYP > 0.5 || statement.availableCreditUSD > 0.005 ? `
              <div style="font-size: 11px; font-weight: 700; color: #059669; font-family: monospace; margin-top: 2px;">
                رصيد دائن متاح للعميل: ${statement.availableCreditSYP > 0.5 ? `${Math.round(statement.availableCreditSYP).toLocaleString('en-US')} ل.س` : ''}${statement.availableCreditSYP > 0.5 && statement.availableCreditUSD > 0.005 ? ' • ' : ''}${statement.availableCreditUSD > 0.005 ? `$${fmtUSD(statement.availableCreditUSD)}` : ''}
              </div>
            ` : ''}
          </div>
          <div style="text-align: left; background-color: #f1f5f9; padding: 6px 12px; border-radius: 6px; border: 1px solid #cbd5e1;">
            <span style="font-size: 10px; color: #64748b; display: block;">التقييم الحالي بالدولار:</span>
            <strong style="font-size: 14px; font-weight: 900; color: #2563eb; font-family: monospace;">
              $${currentValuationUSD.toLocaleString('en-US')} USD
            </strong>
            <span style="font-size: 9px; color: #64748b; display: block;">(سعر صرف اليوم: 1$ = ${currentRate.toLocaleString('en-US')} ل.س)</span>
          </div>
        </div>
      </div>

      <!-- Unified Ledger Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
        <thead>
          <tr style="background-color: #0f172a; color: #ffffff; font-size: 10px; font-weight: 800;">
            <th style="padding: 6px 4px; width: 25px; text-align: center;">#</th>
            <th style="padding: 6px 4px; text-align: right; width: 72px;">التاريخ</th>
            <th style="padding: 6px 4px; text-align: right;">الحركة وتفاصيل التوزيع</th>
            <th style="padding: 6px 4px; text-align: center; width: 105px;">أثر الليرة (ل.س)</th>
            <th style="padding: 6px 4px; text-align: center; width: 95px;">أثر الدولار ($)</th>
            <th style="padding: 6px 4px; text-align: left; width: 145px;">الرصيد التراكمي</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml.length > 0 ? rowsHtml : `<tr><td colspan="6" style="padding: 16px; text-align: center; color: #94a3b8; font-size: 11px;">لا توجد حركات مسجلة خلال الفترة</td></tr>`}
        </tbody>
      </table>

      <!-- Footer -->
      <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; display: flex; justify-content: space-between; align-items: center; font-size: 10px; color: #64748b;">
        <div>${escapeHtmlStr(settings.receiptFooter || 'شكراً لتعاملكم معنا - الصادق')}</div>
        <div style="text-align: left;">توقيع وختم المتجر: .......................................</div>
      </div>
    </div>
  `;
};

/**
 * Generates, downloads, or shares a unified Customer Statement PDF
 */
export const exportCustomerStatementPdf = async (
  statement: CustomerStatementSummary,
  settings: AppSettings,
  currentRate: number,
  startDate?: string,
  endDate?: string,
  mode: 'save' | 'share' = 'save'
): Promise<InvoicePdfResult> => {
  const { customer } = statement;
  const filename = `customer-statement-${customer.name.replace(/\s+/g, '_')}-${new Date().toISOString().slice(0, 10)}.pdf`;
  const htmlString = buildCustomerStatementHtml(
    statement,
    settings,
    currentRate,
    startDate,
    endDate
  );

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.top = '-9999px';
  container.style.left = '-9999px';
  container.style.width = '780px';
  container.style.zIndex = '-9999';
  container.innerHTML = htmlString;
  document.body.appendChild(container);

  try {
    const canvas = await html2canvas(container, {
      scale: 2,
      useCORS: true,
      backgroundColor: '#ffffff',
      logging: false,
    });

    const imgData = canvas.toDataURL('image/jpeg', 0.95);
    const pdfDoc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const pdfWidth = pdfDoc.internal.pageSize.getWidth();
    const pdfHeight = (canvas.height * pdfWidth) / canvas.width;
    pdfDoc.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);

    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const base64Data = arrayBufferToBase64(pdfArrayBuffer);

    if (Capacitor.isNativePlatform()) {
      const fileResult = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });

      if (mode === 'share') {
        await Share.share({
          title: `كشف حساب العميل - ${customer.name}`,
          text: `كشف حساب العميل ${customer.name} - ${settings.centerName?.trim() || 'الصادق'}`,
          url: fileResult.uri,
          dialogTitle: `مشاركة كشف حساب العميل`,
        });
      }

      return { success: true, filename, uri: fileResult.uri };
    } else if (mode === 'share') {
      const blob = new Blob([pdfArrayBuffer], { type: 'application/pdf' });
      const file = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `كشف حساب العميل - ${customer.name}`,
          text: `كشف حساب العميل ${customer.name} - ${settings.centerName?.trim() || 'الصادق'}`,
        });
        return { success: true, filename };
      } else {
        pdfDoc.save(filename);
        return { success: true, filename };
      }
    } else {
      pdfDoc.save(filename);
      return { success: true, filename };
    }
  } catch (error: any) {
    if (error?.message && error.message.toLowerCase().includes('canceled')) {
      return { success: true, filename };
    }
    console.error('Error generating customer statement PDF:', error);
    return {
      success: false,
      filename,
      error: error?.message || 'تعذر إنشاء كشف الحساب',
    };
  } finally {
    if (document.body.contains(container)) {
      document.body.removeChild(container);
    }
  }
};

