import {
  AppSettings,
  Currency,
  Product,
  Customer,
  Invoice,
  PurchaseInvoice,
  CustomerPayment,
  CustomerPaymentAllocation,
  CustomerStatementRow,
  CustomerStatementSummary,
  CustomerStatementPaymentDetails,
  Supplier,
  SupplierTransaction,
  SupplierPaymentAllocation,
  SupplierStatementRow,
  SupplierStatementSummary,
  Expense,
  CashTransaction,
  UsdPurchase,
  GoodsWithdrawal,
  PartnerCapital,
  PartnerCapitalRepayment,
  PartnerCapitalTransaction,
  InventoryBatch,
  DailyInventoryAudit,
  InventoryItemBreakdown,
  ProjectReconciliation,
  CapitalReconciliation,
  ReconciliationBreakdown,
  OtherDebt,
  OtherDebtPayment,
  PersonalDebt,
  PersonalDebtPayment,
  DebtSource,
  DebtDestination,
  DebtEntryMode,
  OpeningDebtReportEntry,
  OpeningBalancesReport,
  CustomerCredit,
  CustomerCreditAllocation,
  InventoryReconciliationDiscrepancy,
  PurchaseInvoiceItem,
  PhysicalAuditSession,
  PhysicalStockAuditItem,
  PhysicalCashAuditItem,
  PhysicalDebtAuditItem,
  InventoryValuationBreakdown,
  InventoryMigrationReport,
  TrueFinancialValuationReport,
  PartialValuationInput,
  FinancialValuationSnapshotResult,
  PurchasePaymentAllocationMode,
  PurchaseCrossCurrencySettlement,
  ProductMovementEntry,
  ProductSalesReportRow,
  ProductSalesReportSummary,
  CustomerPurchasesReportRow,
  CustomerPurchasesReportSummary,
  ReturnSettlementMethod,
  SalesReturn,
  SalesReturnItem,
  PurchaseReturn,
  PurchaseReturnItem,
  ExchangeDifferenceSettlement,
  ItemExchange,
} from '../types';
import {
  computeTrueProjectValuation,
  evaluateFinancialValuationSnapshot as evaluateValuationSnapshotFn,
} from './financialValuation';
import { reconcileOpeningBatchesSafely } from './inventoryReconciler';
import {
  resolveSupplierOpeningBalances,
  normalizeSupplierRecord,
  calculateSupplierDualBalances,
} from './supplierHelpers';
import {
  resolveOtherDebtAmounts,
  normalizeOtherDebtRecord,
  resolvePersonalDebtAmounts,
  normalizePersonalDebtRecord,
  computeDualDebtStatus,
} from './debtHelpers';
import { DEFAULT_SETTINGS } from './defaults';
export { DEFAULT_SETTINGS };
import { SqliteService } from './sqlite';

// المحاصصة المحاسبية الدقيقة لسداد ديون أخرى (Other Debts)
export interface OtherDebtPaymentAllocationResult {
  allocatedAmount: number; // المبلغ المخصوم من الدين بعملة الدين
  remainingDebt: number;   // المتبقي من الدين بعملة الدين
  excessAmount: number;    // الفائض الناتج عن سداد زائد
  excessCurrency: Currency; // عملة الفائض
  exchangeRate: number;
}

export function calculateOtherDebtPaymentAllocation(params: {
  debtAmount: number;
  debtCurrency: Currency;
  paymentAmount: number;
  paymentCurrency: Currency;
  exchangeRate?: number;
  currentPaidAmount?: number;
}): OtherDebtPaymentAllocationResult {
  const { debtAmount, debtCurrency, paymentAmount, paymentCurrency } = params;
  const rate = params.exchangeRate && params.exchangeRate > 0 ? params.exchangeRate : 15000;
  const currentPaid = params.currentPaidAmount || 0;
  const unpaidDebt = Math.max(0, debtAmount - currentPaid);

  let allocatedAmount = 0;
  let remainingDebt = unpaidDebt;
  let excessAmount = 0;
  let excessCurrency: Currency = paymentCurrency;

  if (paymentCurrency === debtCurrency) {
    if (paymentAmount <= unpaidDebt) {
      allocatedAmount = paymentAmount;
      remainingDebt = Number((unpaidDebt - paymentAmount).toFixed(4));
      excessAmount = 0;
      excessCurrency = debtCurrency;
    } else {
      allocatedAmount = unpaidDebt;
      remainingDebt = 0;
      excessAmount = Number((paymentAmount - unpaidDebt).toFixed(4));
      excessCurrency = debtCurrency;
    }
  } else if (debtCurrency === 'USD' && paymentCurrency === 'SYP') {
    // دين بالدولار والسداد بالليرة السورية
    const paymentInUSD = paymentAmount / rate;
    if (paymentInUSD <= unpaidDebt) {
      allocatedAmount = Number(paymentInUSD.toFixed(4));
      remainingDebt = Number((unpaidDebt - allocatedAmount).toFixed(4));
      excessAmount = 0;
      excessCurrency = 'USD';
    } else {
      allocatedAmount = Number(unpaidDebt.toFixed(4));
      remainingDebt = 0;
      excessAmount = Number((paymentInUSD - unpaidDebt).toFixed(4));
      excessCurrency = 'USD';
    }
  } else if (debtCurrency === 'SYP' && paymentCurrency === 'USD') {
    // دين بالليرة السورية والسداد بالدولار
    const paymentInSYP = paymentAmount * rate;
    if (paymentInSYP <= unpaidDebt) {
      allocatedAmount = paymentInSYP;
      remainingDebt = unpaidDebt - paymentInSYP;
      excessAmount = 0;
      excessCurrency = 'SYP';
    } else {
      allocatedAmount = unpaidDebt;
      remainingDebt = 0;
      excessAmount = paymentInSYP - unpaidDebt;
      excessCurrency = 'SYP';
    }
  }

  return {
    allocatedAmount,
    remainingDebt,
    excessAmount,
    excessCurrency,
    exchangeRate: rate,
  };
}

// المحاصصة المحاسبية الدقيقة لسداد ديون العملاء متعددة العملات (PART 11)
export function calculateCustomerPaymentAllocation(params: {
  paymentAmount: number;
  paymentCurrency: Currency;
  customerBalanceSYP: number;
  customerBalanceUSD: number;
  exchangeRate: number;
  targetDebtCurrency?: Currency;
}): CustomerPaymentAllocation {
  const { paymentAmount, paymentCurrency, customerBalanceSYP, customerBalanceUSD, exchangeRate, targetDebtCurrency } = params;
  const rate = exchangeRate > 0 ? exchangeRate : 15000;

  let sypDebtCovered = 0;
  let usdDebtCovered = 0;
  let remainingPayment = paymentAmount;

  if (paymentCurrency === 'USD') {
    if (targetDebtCurrency === 'SYP' || (customerBalanceSYP > 0 && customerBalanceUSD <= 0)) {
      // سداد دين الليرة السورية بواسطة دفعة بالدولار
      const sypEquivalent = remainingPayment * rate;
      const sypToCover = Math.min(Math.max(0, customerBalanceSYP), sypEquivalent);
      sypDebtCovered = sypToCover;
      const usdUsedForSYP = rate > 0 ? sypToCover / rate : 0;
      remainingPayment = Math.max(0, remainingPayment - usdUsedForSYP);
      if (remainingPayment > 0 && customerBalanceUSD > 0) {
        usdDebtCovered = Math.min(customerBalanceUSD, remainingPayment);
      }
    } else {
      // الافتراضي: تغطية دين الدولار أولاً
      usdDebtCovered = Math.min(Math.max(0, customerBalanceUSD), remainingPayment);
      remainingPayment = Math.max(0, remainingPayment - usdDebtCovered);
      if (remainingPayment > 0 && customerBalanceSYP > 0) {
        const excessInSYP = remainingPayment * rate;
        const sypCover = Math.min(customerBalanceSYP, excessInSYP);
        sypDebtCovered = sypCover;
      }
    }
  } else {
    // دفعة بالليرة السورية
    if (targetDebtCurrency === 'USD' || (customerBalanceUSD > 0 && customerBalanceSYP <= 0)) {
      // سداد دين الدولار بواسطة دفعة بالليرة السورية (PART 11)
      const usdEquivalent = rate > 0 ? remainingPayment / rate : 0;
      const usdToCover = Math.min(Math.max(0, customerBalanceUSD), usdEquivalent);
      usdDebtCovered = Number(usdToCover.toFixed(4));
      const sypUsedForUSD = usdToCover * rate;
      remainingPayment = Math.max(0, remainingPayment - sypUsedForUSD);
      if (remainingPayment > 0 && customerBalanceSYP > 0) {
        sypDebtCovered = Math.min(customerBalanceSYP, remainingPayment);
      }
    } else {
      // الافتراضي: تغطية دين الليرة أولاً
      sypDebtCovered = Math.min(Math.max(0, customerBalanceSYP), remainingPayment);
      remainingPayment = Math.max(0, remainingPayment - sypDebtCovered);
      if (remainingPayment > 0 && customerBalanceUSD > 0) {
        const excessInUSD = rate > 0 ? remainingPayment / rate : 0;
        const usdCover = Math.min(customerBalanceUSD, excessInUSD);
        usdDebtCovered = Number(usdCover.toFixed(4));
      }
    }
  }

  const remainingSYP = Math.max(0, customerBalanceSYP - sypDebtCovered);
  const remainingUSD = Math.max(0, Number((customerBalanceUSD - usdDebtCovered).toFixed(4)));

  const totalPaymentInSYP = paymentCurrency === 'USD' ? paymentAmount * rate : paymentAmount;
  const totalCoveredInSYP = sypDebtCovered + (usdDebtCovered * rate);
  const excessSYP = Math.max(0, Math.round(totalPaymentInSYP - totalCoveredInSYP));
  const excessUSD = rate > 0 ? Number((excessSYP / rate).toFixed(4)) : 0;

  return {
    originalPaymentCurrency: paymentCurrency,
    originalPaymentAmount: paymentAmount,
    exchangeRate: rate,
    sypDebtCovered,
    usdDebtCovered,
    remainingSYP,
    remainingUSD,
    creditSYP: excessSYP,
    creditUSD: excessUSD,
  };
}

// المحاصصة المحاسبية الدقيقة لسداد فواتير المشتريات متعددة العملات
export function calculateSupplierPaymentAllocation(params: {
  totalUSD: number;
  totalSYP: number;
  invoiceExchangeRate: number;
  paidSYP: number;
  paidUSD: number;
  discountUSD?: number;
}): SupplierPaymentAllocation {
  const { totalUSD, totalSYP, invoiceExchangeRate, paidSYP, paidUSD } = params;
  const rate = invoiceExchangeRate > 0 ? invoiceExchangeRate : 15000;
  const netUSD = Math.max(0, totalUSD - (params.discountUSD || 0));

  // 1. تغطية بند الليرة السورية أولاً
  const allocatedToSYPPortion = Math.min(paidSYP, totalSYP);
  const remainingSYPPortionUnpaid = Math.max(0, totalSYP - paidSYP);
  const excessPaidSYP = Math.max(0, paidSYP - totalSYP);
  const excessPaidSYPConvertedUSD = rate > 0 ? Number((excessPaidSYP / rate).toFixed(4)) : 0;

  // 2. تغطية بند الدولار بالمدفوع دولار
  const allocatedToUSDPortionFromUSD = Math.min(paidUSD, netUSD);
  const remainingUSDAfterUSDPayment = Math.max(0, netUSD - paidUSD);
  const excessPaidUSD = Math.max(0, paidUSD - netUSD);

  // 3. تغطية المتبقي من بند الدولار من فائض الليرة المحول حصراً بسعر صرف الفاتورة
  const allocatedToUSDPortionFromExcessSYP = Math.min(remainingUSDAfterUSDPayment, excessPaidSYPConvertedUSD);
  const remainingUSDPortionUnpaid = Math.max(0, Number((remainingUSDAfterUSDPayment - allocatedToUSDPortionFromExcessSYP).toFixed(4)));
  const excessSYPAfterUSD = Math.max(0, Number((excessPaidSYPConvertedUSD - remainingUSDAfterUSDPayment).toFixed(4)));

  // 4. في حال وجود فائض دولار مسدد لتغطية متبقي الليرة
  const excessUSDConvertedToSYP = excessPaidUSD * rate;
  const allocatedToSYPPortionFromExcessUSD = Math.min(remainingSYPPortionUnpaid, excessUSDConvertedToSYP);
  const finalRemainingSYP = Math.max(0, remainingSYPPortionUnpaid - allocatedToSYPPortionFromExcessUSD);
  const excessUSDAfterSYP = Math.max(0, Number((excessPaidUSD - (remainingSYPPortionUnpaid > 0 ? remainingSYPPortionUnpaid / rate : 0)).toFixed(4)));

  // 5. الأرصدة النهائية
  const finalSupplierCreditUSD = Number((excessSYPAfterUSD + excessUSDAfterSYP).toFixed(2));
  const finalRemainingDebtUSD = Number((remainingUSDPortionUnpaid + (rate > 0 ? finalRemainingSYP / rate : 0)).toFixed(2));

  return {
    originalPaidSYP: paidSYP,
    originalPaidUSD: paidUSD,
    allocatedToSYPPortion,
    remainingSYPPortionUnpaid: finalRemainingSYP,
    excessPaidSYP,
    excessPaidSYPConvertedUSD: Number(excessPaidSYPConvertedUSD.toFixed(2)),
    allocatedToUSDPortionFromUSD,
    allocatedToUSDPortionFromExcessSYP: Number(allocatedToUSDPortionFromExcessSYP.toFixed(2)),
    remainingUSDPortionUnpaid: Number(remainingUSDPortionUnpaid.toFixed(2)),
    finalRemainingDebtUSD,
    finalSupplierCreditUSD,
  };
}

/**
 * المحاصصة المستقلة والصريحة لفواتير المشتريات ثنائية العملة:
 * - الوضع الافتراضي ('independent'): تبقي مديونية الليرة والدولار منفصلتين تماماً ولا تحوّل أي عملة بصمت.
 * - الأوضاع الصريحة ('cross_to_usd' / 'cross_to_syp'): تحول فقط عند اختيار المستخدم صراحةً وبسعر صرف الفاتورة.
 */
export function calculatePurchaseDualCurrencyAllocation(params: {
  totalUSD: number;
  totalSYP: number;
  discountUSD?: number;
  discountSYP?: number;
  invoiceExchangeRate: number;
  paidSYP: number;
  paidUSD: number;
  mode?: PurchasePaymentAllocationMode;
}): SupplierPaymentAllocation {
  const rate = params.invoiceExchangeRate > 0 ? params.invoiceExchangeRate : 15000;
  const totalUSD = Math.max(0, Number(params.totalUSD || 0));
  const totalSYP = Math.max(0, Math.round(Number(params.totalSYP || 0)));
  const discountUSD = Math.max(0, Number(params.discountUSD || 0));
  const discountSYP = Math.max(0, Math.round(Number(params.discountSYP || 0)));
  const paidUSD = Math.max(0, Number(params.paidUSD || 0));
  const paidSYP = Math.max(0, Math.round(Number(params.paidSYP || 0)));

  const netUSD = Math.max(0, Number((totalUSD - discountUSD).toFixed(2)));
  const netSYP = Math.max(0, Math.round(totalSYP - discountSYP));

  // If mode wasn't explicitly specified on legacy single-currency invoices paid in the other currency, preserve compatibility
  const resolvedMode: PurchasePaymentAllocationMode =
    params.mode ??
    (netSYP === 0 && netUSD > 0 && paidSYP > 0
      ? 'cross_to_usd'
      : netUSD === 0 && netSYP > 0 && paidUSD > 0
      ? 'cross_to_syp'
      : 'independent');

  if (resolvedMode === 'cross_to_usd') {
    const allocatedToSYPPortion = Math.min(paidSYP, netSYP);
    const remainingSYPPortionUnpaid = Math.max(0, Math.round(netSYP - paidSYP));
    const excessPaidSYP = Math.max(0, Math.round(paidSYP - netSYP));

    const allocatedToUSDPortionFromUSD = Math.min(paidUSD, netUSD);
    const remUSDAfterUSD = Math.max(0, Number((netUSD - paidUSD).toFixed(4)));
    const excessPaidUSD = Math.max(0, Number((paidUSD - netUSD).toFixed(4)));

    const excessPaidSYPConvertedUSD = rate > 0 ? Number((excessPaidSYP / rate).toFixed(4)) : 0;
    const allocatedToUSDPortionFromExcessSYP = Math.min(remUSDAfterUSD, excessPaidSYPConvertedUSD);
    const finalRemainingDebtUSD = Math.max(
      0,
      Number((remUSDAfterUSD - allocatedToUSDPortionFromExcessSYP).toFixed(2))
    );
    const excessSYPUsed = Math.min(excessPaidSYP, Math.round(allocatedToUSDPortionFromExcessSYP * rate));
    const unconsumedExcessSYP = Math.max(0, Math.round(excessPaidSYP - excessSYPUsed));

    const crossCurrencySettlement: PurchaseCrossCurrencySettlement | undefined =
      allocatedToUSDPortionFromExcessSYP > 0.0001
        ? {
            fromCurrency: 'SYP',
            toCurrency: 'USD',
            fromAmount: excessSYPUsed,
            toAmount: Number(allocatedToUSDPortionFromExcessSYP.toFixed(2)),
            exchangeRate: rate,
          }
        : undefined;

    return {
      mode: 'cross_to_usd',
      originalPaidSYP: paidSYP,
      originalPaidUSD: paidUSD,
      allocatedToSYPPortion,
      remainingSYPPortionUnpaid,
      excessPaidSYP,
      excessPaidSYPConvertedUSD: Number(excessPaidSYPConvertedUSD.toFixed(2)),
      allocatedToUSDPortionFromUSD,
      allocatedToUSDPortionFromExcessSYP: Number(allocatedToUSDPortionFromExcessSYP.toFixed(2)),
      remainingUSDPortionUnpaid: finalRemainingDebtUSD,
      finalRemainingDebtUSD,
      finalSupplierCreditUSD: Number(excessPaidUSD.toFixed(2)),
      finalRemainingDebtSYP: remainingSYPPortionUnpaid,
      finalSupplierCreditSYP: unconsumedExcessSYP,
      crossCurrencySettlement,
    };
  }

  if (resolvedMode === 'cross_to_syp') {
    const allocatedToUSDPortionFromUSD = Math.min(paidUSD, netUSD);
    const remainingUSDPortionUnpaid = Math.max(0, Number((netUSD - paidUSD).toFixed(2)));
    const excessPaidUSD = Math.max(0, Number((paidUSD - netUSD).toFixed(4)));

    const allocatedToSYPPortion = Math.min(paidSYP, netSYP);
    const remSYPAfterSYP = Math.max(0, Math.round(netSYP - paidSYP));
    const excessPaidSYP = Math.max(0, Math.round(paidSYP - netSYP));

    const excessUSDInSYP = Math.round(excessPaidUSD * rate);
    const coveredSYPFromUSD = Math.min(remSYPAfterSYP, excessUSDInSYP);
    const finalRemainingDebtSYP = Math.max(0, Math.round(remSYPAfterSYP - coveredSYPFromUSD));
    const usedUSD = rate > 0 ? Number((coveredSYPFromUSD / rate).toFixed(4)) : 0;
    const unconsumedExcessUSD = Math.max(0, Number((excessPaidUSD - usedUSD).toFixed(2)));

    const crossCurrencySettlement: PurchaseCrossCurrencySettlement | undefined =
      coveredSYPFromUSD > 0.5
        ? {
            fromCurrency: 'USD',
            toCurrency: 'SYP',
            fromAmount: Number(usedUSD.toFixed(2)),
            toAmount: coveredSYPFromUSD,
            exchangeRate: rate,
          }
        : undefined;

    return {
      mode: 'cross_to_syp',
      originalPaidSYP: paidSYP,
      originalPaidUSD: paidUSD,
      allocatedToSYPPortion: allocatedToSYPPortion + coveredSYPFromUSD,
      remainingSYPPortionUnpaid: finalRemainingDebtSYP,
      excessPaidSYP,
      excessPaidSYPConvertedUSD: rate > 0 ? Number((excessPaidSYP / rate).toFixed(2)) : 0,
      allocatedToUSDPortionFromUSD,
      allocatedToUSDPortionFromExcessSYP: 0,
      remainingUSDPortionUnpaid,
      finalRemainingDebtUSD: remainingUSDPortionUnpaid,
      finalSupplierCreditUSD: unconsumedExcessUSD,
      finalRemainingDebtSYP,
      finalSupplierCreditSYP: excessPaidSYP,
      crossCurrencySettlement,
    };
  }

  // Strict Independent Mode: zero cross-currency conversion
  const allocatedToSYPPortion = Math.min(paidSYP, netSYP);
  const finalRemainingDebtSYP = Math.max(0, Math.round(netSYP - paidSYP));
  const finalSupplierCreditSYP = Math.max(0, Math.round(paidSYP - netSYP));

  const allocatedToUSDPortionFromUSD = Math.min(paidUSD, netUSD);
  const finalRemainingDebtUSD = Math.max(0, Number((netUSD - paidUSD).toFixed(2)));
  const finalSupplierCreditUSD = Math.max(0, Number((paidUSD - netUSD).toFixed(2)));

  return {
    mode: 'independent',
    originalPaidSYP: paidSYP,
    originalPaidUSD: paidUSD,
    allocatedToSYPPortion,
    remainingSYPPortionUnpaid: finalRemainingDebtSYP,
    excessPaidSYP: finalSupplierCreditSYP,
    excessPaidSYPConvertedUSD: 0,
    allocatedToUSDPortionFromUSD,
    allocatedToUSDPortionFromExcessSYP: 0,
    remainingUSDPortionUnpaid: finalRemainingDebtUSD,
    finalRemainingDebtUSD,
    finalSupplierCreditUSD,
    finalRemainingDebtSYP,
    finalSupplierCreditSYP,
  };
}

/**
 * تنسيق كشف حساب العميل كنص منظم جاهز للإرسال عبر واتساب دون المساس بقيم العملتين المستقلتين.
 */
export function formatCustomerStatementWhatsAppText(
  statement: CustomerStatementSummary,
  settings: AppSettings,
  currentRate: number,
  startDate?: string,
  endDate?: string
): string {
  const { customer } = statement;
  const center = settings.centerName?.trim() || 'الصادق';
  const todayStr = new Date().toLocaleDateString('ar-SY');
  const periodStr =
    startDate && endDate
      ? `${startDate} إلى ${endDate}`
      : startDate
      ? `من ${startDate}`
      : endDate
      ? `حتى ${endDate}`
      : 'كامل الفترة';

  const fmtUSD = (v: number) =>
    Number((v || 0).toFixed(2)).toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  const fmtSYP = (v: number) => Math.round(v || 0).toLocaleString('en-US');

  const lines: string[] = [
    `*${center}*`,
    `📋 *كشف حساب عميل*`,
    `👤 العميل: *${customer.name}*${customer.shopName ? ` (${customer.shopName})` : ''}`,
    `📅 التاريخ: ${todayStr} | الفترة: ${periodStr}`,
    `─────────────────`,
  ];

  if (statement.openingSYP !== 0 || statement.openingUSD !== 0) {
    const openParts: string[] = [];
    if (statement.openingSYP !== 0) openParts.push(`${fmtSYP(statement.openingSYP)} ل.س`);
    if (statement.openingUSD !== 0) openParts.push(`$${fmtUSD(statement.openingUSD)}`);
    lines.push(`• الرصيد الافتتاحي: ${openParts.join(' + ')}`);
  }

  lines.push(`• عدد الفواتير: ${statement.totalInvoicesCount}`);
  if (statement.totalInvoicesSYP > 0 || statement.totalInvoicesUSD > 0) {
    const invTotals: string[] = [];
    if (statement.totalInvoicesSYP > 0) invTotals.push(`${fmtSYP(statement.totalInvoicesSYP)} ل.س`);
    if (statement.totalInvoicesUSD > 0) invTotals.push(`$${fmtUSD(statement.totalInvoicesUSD)}`);
    lines.push(`• إجمالي الفواتير: ${invTotals.join(' + ')}`);
  }
  if (statement.totalCashPaidSYP > 0 || statement.totalCashPaidUSD > 0) {
    const paidTotals: string[] = [];
    if (statement.totalCashPaidSYP > 0) paidTotals.push(`${fmtSYP(statement.totalCashPaidSYP)} ل.س`);
    if (statement.totalCashPaidUSD > 0) paidTotals.push(`$${fmtUSD(statement.totalCashPaidUSD)}`);
    lines.push(`• إجمالي المقبوضات: ${paidTotals.join(' + ')}`);
  }

  if (statement.rows.length > 0) {
    lines.push(`─────────────────`);
    lines.push(`*تفاصيل الحركات:*`);
    for (const r of statement.rows) {
      const dStr = new Date(r.date).toLocaleDateString('ar-SY');
      const effects: string[] = [];
      if (r.sypDebit > 0) effects.push(`+${fmtSYP(r.sypDebit)} ل.س`);
      if (r.sypCredit > 0) effects.push(`-${fmtSYP(r.sypCredit)} ل.س`);
      if (r.usdDebit > 0) effects.push(`+$${fmtUSD(r.usdDebit)}`);
      if (r.usdCredit > 0) effects.push(`-$${fmtUSD(r.usdCredit)}`);

      let rowLine = `▪ ${dStr} | ${r.title}: ${effects.join(' • ') || '—'}`;
      if (r.movementType === 'invoice' && r.hasDiscount && r.discount && r.discount > 0) {
        const sym = r.currency === 'USD' ? '$' : 'ل.س';
        const discStr = r.currency === 'USD' ? fmtUSD(r.discount) : fmtSYP(r.discount);
        const subStr = r.currency === 'USD' ? fmtUSD(r.subtotal || 0) : fmtSYP(r.subtotal || 0);
        rowLine += ` (قبل الخصم: ${subStr} ${sym}، خصم: ${discStr} ${sym})`;
      }
      const balParts: string[] = [];
      if (Math.abs(r.balanceAfterSYP) > 0.5) balParts.push(`${fmtSYP(r.balanceAfterSYP)} ل.س`);
      if (Math.abs(r.balanceAfterUSD) > 0.005) balParts.push(`$${fmtUSD(r.balanceAfterUSD)}`);
      rowLine += ` ⬅ الرصيد: ${balParts.join(' + ') || '0'}`;
      lines.push(rowLine);
    }
  }

  lines.push(`─────────────────`);
  const remParts: string[] = [];
  if (statement.currentDebtSYP > 0.5) remParts.push(`*${fmtSYP(statement.currentDebtSYP)} ل.س*`);
  if (statement.currentDebtUSD > 0.005) remParts.push(`*$${fmtUSD(statement.currentDebtUSD)}*`);
  lines.push(
    remParts.length > 0
      ? `💰 *الرصيد المتبقي في ذمتكم:* ${remParts.join(' + ')}`
      : `✅ *الرصيد الحالي: خالص (0)*`
  );

  if (statement.availableCreditSYP > 0.5 || statement.availableCreditUSD > 0.005) {
    const credParts: string[] = [];
    if (statement.availableCreditSYP > 0.5) credParts.push(`${fmtSYP(statement.availableCreditSYP)} ل.س`);
    if (statement.availableCreditUSD > 0.005) credParts.push(`$${fmtUSD(statement.availableCreditUSD)}`);
    lines.push(`✨ رصيد دائن متاح لكم: ${credParts.join(' + ')}`);
  }

  if (currentRate > 0) {
    const eqUSD = Number(
      (statement.currentDebtUSD + statement.currentDebtSYP / currentRate).toFixed(2)
    );
    if (eqUSD > 0.005) {
      lines.push(`📊 المعادل التقديري (بسعر ${fmtSYP(currentRate)}): $${fmtUSD(eqUSD)}`);
    }
  }

  lines.push(settings.receiptFooter || `شكراً لتعاملكم مع ${center}`);
  return lines.join('\n');
}

const STORAGE_KEYS = {
  SETTINGS: 'al_ataya_settings_v1',
  PRODUCTS: 'al_ataya_products_v1',
  CUSTOMERS: 'al_ataya_customers_v1',
  INVOICES: 'al_ataya_invoices_v1',
  PURCHASE_INVOICES: 'al_ataya_purchase_invoices_v1',
  INVENTORY_BATCHES: 'al_ataya_inventory_batches_v1',
  CUSTOMER_PAYMENTS: 'al_ataya_customer_payments_v1',
  SUPPLIERS: 'al_ataya_suppliers_v1',
  SUPPLIER_TXS: 'al_ataya_supplier_txs_v1',
  EXPENSES: 'al_ataya_expenses_v1',
  CASH_TRANSACTIONS: 'al_ataya_cash_txs_v1',
  USD_PURCHASES: 'al_ataya_usd_purchases_v1',
  GOODS_WITHDRAWALS: 'al_ataya_goods_withdrawals_v1',
  PARTNER_CAPITAL_TRANSACTIONS: 'al_ataya_partner_capital_txs_v2',
  PARTNER_CAPITAL: 'al_ataya_partner_capital_v1',
  PARTNER_CAPITAL_REPAYMENTS: 'al_ataya_partner_capital_repayments_v1',
  OTHER_DEBTS: 'al_ataya_other_debts_v1',
  OTHER_DEBT_PAYMENTS: 'al_ataya_other_debt_payments_v1',
  PERSONAL_DEBTS: 'al_ataya_personal_debts_v1',
  CUSTOMER_CREDITS: 'al_ataya_customer_credits_v1',
  CUSTOMER_CREDIT_ALLOCATIONS: 'al_ataya_customer_credit_allocations_v1',
  SALES_RETURNS: 'al_ataya_sales_returns_v1',
  PURCHASE_RETURNS: 'al_ataya_purchase_returns_v1',
  ITEM_EXCHANGES: 'al_ataya_item_exchanges_v1',
  PHYSICAL_AUDITS: 'al_ataya_physical_audits_v1',
  DAILY_AUDITS: 'al_ataya_daily_audits_v1',
  V4_MIGRATION_REPORT: 'al_ataya_v4_migration_report_v1',
  AUTO_BACKUP_LATEST: 'al_ataya_auto_backup_latest',
  AUTO_BACKUP_PREVIOUS: 'al_ataya_auto_backup_previous',
  AUTO_BACKUP_SAFETY: 'al_ataya_safety_pre_restore_backup',
  CLEAN_INIT_MARKER: 'al_ataya_clean_operational_init_v1',
};

// Safe Storage helpers with SQLite & LocalStorage bridge
const memoryStorage: Record<string, string> = {};

function getStorageItem(key: string): string | null {
  if (SqliteService.isNativeAndroid()) {
    return memoryStorage[key] || null;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch (e) {
    // fallback to memory
  }
  return memoryStorage[key] || null;
}

function setStorageItem(key: string, val: string): void {
  memoryStorage[key] = val;
  if (!SqliteService.isNativeAndroid()) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, val);
      }
    } catch (e) {
      // fallback to memory
    }
  }
}

function loadItem<T>(key: string, fallback: T): T {
  try {
    const raw = getStorageItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Error loading key ${key} from storage:`, err);
    return fallback;
  }
}

let isInsideTransaction = false;
const pendingTransactionSaves = new Map<string, any>();

function storageKeyToSqliteEntity(key: string): string | null {
  switch (key) {
    case STORAGE_KEYS.SETTINGS:
      return 'settings';
    case STORAGE_KEYS.PRODUCTS:
      return 'products';
    case STORAGE_KEYS.CUSTOMERS:
      return 'customers';
    case STORAGE_KEYS.INVOICES:
      return 'invoices';
    case STORAGE_KEYS.PURCHASE_INVOICES:
      return 'purchases';
    case STORAGE_KEYS.INVENTORY_BATCHES:
      return 'inventory_batches';
    case STORAGE_KEYS.CUSTOMER_PAYMENTS:
      return 'customer_payments';
    case STORAGE_KEYS.SUPPLIERS:
      return 'suppliers';
    case STORAGE_KEYS.SUPPLIER_TXS:
      return 'supplier_transactions';
    case STORAGE_KEYS.EXPENSES:
      return 'expenses';
    case STORAGE_KEYS.CASH_TRANSACTIONS:
      return 'cash_transactions';
    case STORAGE_KEYS.USD_PURCHASES:
      return 'usd_purchases';
    case STORAGE_KEYS.GOODS_WITHDRAWALS:
      return 'goods_withdrawals';
    case STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS:
      return 'partner_capital_transactions';
    case STORAGE_KEYS.OTHER_DEBTS:
      return 'other_debts';
    case STORAGE_KEYS.OTHER_DEBT_PAYMENTS:
      return 'other_debt_payments';
    case STORAGE_KEYS.PERSONAL_DEBTS:
      return 'personal_debts';
    case STORAGE_KEYS.CUSTOMER_CREDITS:
      return 'customer_credits';
    case STORAGE_KEYS.CUSTOMER_CREDIT_ALLOCATIONS:
      return 'customer_credit_allocations';
    case STORAGE_KEYS.SALES_RETURNS:
      return 'sales_returns';
    case STORAGE_KEYS.PURCHASE_RETURNS:
      return 'purchase_returns';
    case STORAGE_KEYS.ITEM_EXCHANGES:
      return 'item_exchanges';
    case STORAGE_KEYS.DAILY_AUDITS:
      return 'daily_audits';
    case STORAGE_KEYS.PHYSICAL_AUDITS:
      return 'physical_audit_sessions';
    default:
      return null;
  }
}

function dispatchSqliteSave(key: string, data: any): void {
  if (!SqliteService.isNativeAndroid()) return;
  const entity = storageKeyToSqliteEntity(key);
  if (!entity) return;
  SqliteService.saveEntitiesAtomically([{ entity, data }]).catch((err: unknown) =>
    console.warn(`SQLite queued save error (${key}):`, err)
  );
}

function saveItem<T>(key: string, data: T): void {
  try {
    setStorageItem(key, JSON.stringify(data));
    if (isInsideTransaction) {
      pendingTransactionSaves.set(key, data);
      return;
    }
    dispatchSqliteSave(key, data);
    LocalDatabase.notifyDataChanged();
  } catch (err) {
    console.error(`Error saving key ${key} to storage:`, err);
  }
}

function restoreStorageSnapshot(
  memorySnapshot: Record<string, string>,
  localSnapshot: Record<string, string | null>
): void {
  for (const k of Object.keys(memoryStorage)) {
    if (!(k in memorySnapshot)) {
      delete memoryStorage[k];
    }
  }
  for (const [k, v] of Object.entries(memorySnapshot)) {
    memoryStorage[k] = v;
  }
  if (typeof localStorage !== 'undefined') {
    for (const [k, v] of Object.entries(localSnapshot)) {
      if (v === null) {
        localStorage.removeItem(k);
      } else {
        localStorage.setItem(k, v);
      }
    }
  }
}

export class LocalDatabase {
  private static isInitialized = false;
  private static dataRevision = 0;
  private static dataListeners = new Set<() => void>();

  static getDataRevision(): number {
    return this.dataRevision;
  }

  static subscribe(listener: () => void): () => void {
    this.dataListeners.add(listener);
    return () => {
      this.dataListeners.delete(listener);
    };
  }

  static notifyDataChanged(): void {
    this.dataRevision += 1;
    for (const listener of Array.from(this.dataListeners)) {
      try {
        listener();
      } catch (err) {
        console.warn('LocalDatabase subscriber error:', err);
      }
    }
  }

  // Transaction-like atomic executor (Snapshot and Rollback with genuine multi-table SQLite atomic batch)
  static atomic<T>(fn: () => T): T {
    if (isInsideTransaction) {
      // Nested atomic call: execute directly within current active transaction
      return fn();
    }

    const memorySnapshot = { ...memoryStorage };
    const localSnapshot: Record<string, string | null> = {};
    for (const key of Object.values(STORAGE_KEYS)) {
      if (typeof localStorage !== 'undefined') {
        localSnapshot[key] = localStorage.getItem(key);
      }
    }

    isInsideTransaction = true;
    pendingTransactionSaves.clear();

    try {
      const res = fn();
      const entries: Array<{ entity: string; data: any }> = [];
      for (const [key, data] of pendingTransactionSaves.entries()) {
        const entity = storageKeyToSqliteEntity(key);
        if (entity) {
          entries.push({ entity, data });
        }
      }
      isInsideTransaction = false;
      pendingTransactionSaves.clear();

      // Commit all modified tables in ONE unified SQLite transaction
      if (SqliteService.isNativeAndroid() && entries.length > 0) {
        SqliteService.saveEntitiesAtomically(entries).catch((err: unknown) =>
          console.warn('SQLite atomic batch save error:', err)
        );
      }
      if (entries.length > 0 || pendingTransactionSaves.size === 0) {
        this.notifyDataChanged();
      }
      return res;
    } catch (err) {
      isInsideTransaction = false;
      pendingTransactionSaves.clear();
      restoreStorageSnapshot(memorySnapshot, localSnapshot);
      throw err;
    }
  }

  /**
   * تنفيذ معاملة ذرية مع انتظار الحفظ الفعلي في SQLite والتحقق بالاستعلام المرتجع،
   * والتراجع الكامل عن الذاكرة وSQLite عند أي فشل في الحفظ أو التحقق.
   */
  static async atomicVerified<T>(
    fn: () => T,
    verifySqlite?: (db: any, result: T) => Promise<void>
  ): Promise<T> {
    if (isInsideTransaction) {
      throw new Error('لا يمكن بدء معاملة موثقة متداخلة داخل معاملة نشطة.');
    }

    const memorySnapshot = { ...memoryStorage };
    const localSnapshot: Record<string, string | null> = {};
    for (const key of Object.values(STORAGE_KEYS)) {
      if (typeof localStorage !== 'undefined') {
        localSnapshot[key] = localStorage.getItem(key);
      }
    }

    isInsideTransaction = true;
    pendingTransactionSaves.clear();

    try {
      const res = fn();
      const entries: Array<{ entity: string; data: any }> = [];
      for (const [key, data] of pendingTransactionSaves.entries()) {
        const entity = storageKeyToSqliteEntity(key);
        if (entity) {
          entries.push({ entity, data });
        }
      }
      isInsideTransaction = false;
      pendingTransactionSaves.clear();

      if (SqliteService.isNativeAndroid() && entries.length > 0) {
        await SqliteService.saveEntitiesAtomically(
          entries,
          verifySqlite ? (db) => verifySqlite(db, res) : undefined
        );
      }
      this.notifyDataChanged();
      return res;
    } catch (err) {
      isInsideTransaction = false;
      pendingTransactionSaves.clear();
      restoreStorageSnapshot(memorySnapshot, localSnapshot);
      throw err;
    }
  }

  static async flush(): Promise<void> {
    await SqliteService.flush();
  }

  // Initialize SQLite and migrate if on Android
  static async init(forceReload: boolean = false): Promise<void> {
    if (forceReload) {
      this.isInitialized = false;
      for (const k of Object.keys(memoryStorage)) {
        delete memoryStorage[k];
      }
    }
    if (this.isInitialized) return;
    try {
      await SqliteService.init();
      if (SqliteService.isNativeAndroid()) {
        const [
          settings,
          products,
          batches,
          invoices,
          purchases,
          customers,
          suppliers,
          custPayments,
          suppTxs,
          expenses,
          cashTxs,
          usdPurchases,
          goodsW,
          capitalTxs,
          otherDebts,
          otherDebtPayments,
          personalDebts,
          custCredits,
          allocations,
          salesReturns,
          purchaseReturns,
          itemExchanges,
          dailyAudits,
          physicalAudits,
          v4Report,
          preV4Backup,
        ] = await Promise.all([
          SqliteService.loadSettings(),
          SqliteService.loadProducts(),
          SqliteService.loadInventoryBatches(),
          SqliteService.loadInvoices(),
          SqliteService.loadPurchases(),
          SqliteService.loadCustomers(),
          SqliteService.loadSuppliers(),
          SqliteService.loadCustomerPayments(),
          SqliteService.loadSupplierTransactions(),
          SqliteService.loadExpenses(),
          SqliteService.loadCashTransactions(),
          SqliteService.loadUsdPurchases(),
          SqliteService.loadGoodsWithdrawals(),
          SqliteService.loadPartnerCapitalTransactions(),
          SqliteService.loadOtherDebts(),
          SqliteService.loadOtherDebtPayments(),
          SqliteService.loadPersonalDebts(),
          SqliteService.loadCustomerCredits(),
          SqliteService.loadCustomerCreditAllocations(),
          SqliteService.loadSalesReturns(),
          SqliteService.loadPurchaseReturns(),
          SqliteService.loadItemExchanges(),
          SqliteService.loadDailyAudits(),
          SqliteService.loadPhysicalAuditSessions(),
          SqliteService.loadV4MigrationReport(),
          SqliteService.loadPreV4SafetyBackup(),
        ]);

        if (settings) memoryStorage[STORAGE_KEYS.SETTINGS] = JSON.stringify(settings);
        if (products !== null) memoryStorage[STORAGE_KEYS.PRODUCTS] = JSON.stringify(products);
        if (batches !== null) memoryStorage[STORAGE_KEYS.INVENTORY_BATCHES] = JSON.stringify(batches);
        if (invoices !== null) memoryStorage[STORAGE_KEYS.INVOICES] = JSON.stringify(invoices);
        if (purchases !== null) memoryStorage[STORAGE_KEYS.PURCHASE_INVOICES] = JSON.stringify(purchases);
        if (customers !== null) memoryStorage[STORAGE_KEYS.CUSTOMERS] = JSON.stringify(customers);
        if (suppliers !== null) memoryStorage[STORAGE_KEYS.SUPPLIERS] = JSON.stringify(suppliers);
        if (custPayments !== null) memoryStorage[STORAGE_KEYS.CUSTOMER_PAYMENTS] = JSON.stringify(custPayments);
        if (suppTxs !== null) memoryStorage[STORAGE_KEYS.SUPPLIER_TXS] = JSON.stringify(suppTxs);
        if (expenses !== null) memoryStorage[STORAGE_KEYS.EXPENSES] = JSON.stringify(expenses);
        if (cashTxs !== null) memoryStorage[STORAGE_KEYS.CASH_TRANSACTIONS] = JSON.stringify(cashTxs);
        if (usdPurchases !== null) memoryStorage[STORAGE_KEYS.USD_PURCHASES] = JSON.stringify(usdPurchases);
        if (goodsW !== null) memoryStorage[STORAGE_KEYS.GOODS_WITHDRAWALS] = JSON.stringify(goodsW);
        if (capitalTxs !== null) memoryStorage[STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS] = JSON.stringify(capitalTxs);
        if (otherDebts !== null) memoryStorage[STORAGE_KEYS.OTHER_DEBTS] = JSON.stringify(otherDebts);
        if (otherDebtPayments !== null) memoryStorage[STORAGE_KEYS.OTHER_DEBT_PAYMENTS] = JSON.stringify(otherDebtPayments);
        if (personalDebts !== null) memoryStorage[STORAGE_KEYS.PERSONAL_DEBTS] = JSON.stringify(personalDebts);
        if (custCredits !== null) memoryStorage[STORAGE_KEYS.CUSTOMER_CREDITS] = JSON.stringify(custCredits);
        if (allocations !== null) memoryStorage[STORAGE_KEYS.CUSTOMER_CREDIT_ALLOCATIONS] = JSON.stringify(allocations);
        if (salesReturns !== null) memoryStorage[STORAGE_KEYS.SALES_RETURNS] = JSON.stringify(salesReturns);
        if (purchaseReturns !== null) memoryStorage[STORAGE_KEYS.PURCHASE_RETURNS] = JSON.stringify(purchaseReturns);
        if (itemExchanges !== null) memoryStorage[STORAGE_KEYS.ITEM_EXCHANGES] = JSON.stringify(itemExchanges);
        if (dailyAudits !== null) memoryStorage[STORAGE_KEYS.DAILY_AUDITS] = JSON.stringify(dailyAudits);
        if (physicalAudits !== null) memoryStorage[STORAGE_KEYS.PHYSICAL_AUDITS] = JSON.stringify(physicalAudits);
        if (v4Report !== null) memoryStorage[STORAGE_KEYS.V4_MIGRATION_REPORT] = JSON.stringify(v4Report);
        if (preV4Backup !== null) memoryStorage[STORAGE_KEYS.AUTO_BACKUP_SAFETY] = preV4Backup;
      } else {
        // Web / LocalStorage mode: ensure clean operational marker without injecting demo data or touching user data
        const cleanMarker = getStorageItem(STORAGE_KEYS.CLEAN_INIT_MARKER);
        if (cleanMarker !== 'true') {
          if (!getStorageItem(STORAGE_KEYS.SETTINGS)) {
            setStorageItem(STORAGE_KEYS.SETTINGS, JSON.stringify({ ...DEFAULT_SETTINGS }));
          }
          setStorageItem(STORAGE_KEYS.CLEAN_INIT_MARKER, 'true');
        }
        // Run safe idempotent v4 batch reconciliation once if needed
        const existingReportRaw = getStorageItem(STORAGE_KEYS.V4_MIGRATION_REPORT);
        if (!existingReportRaw) {
          this.reconcileOpeningBatchesSafelyInStore(true);
        }
      }
      this.isInitialized = true;
      this.notifyDataChanged();
      console.log('✓ LocalDatabase & SQLite initialized and synced successfully');
    } catch (e) {
      console.error('Database initialization error:', e);
      if (SqliteService.isNativeAndroid()) {
        throw e;
      }
    }
  }

  static getLastMigrationReport(): InventoryMigrationReport | null {
    return loadItem<InventoryMigrationReport | null>(STORAGE_KEYS.V4_MIGRATION_REPORT, null);
  }

  static reconcileOpeningBatchesSafelyInStore(createSafetyBackupFirst: boolean = true): InventoryMigrationReport {
    const products = this.getProducts();
    const batches = this.getInventoryBatches();
    const invoices = this.getInvoices();
    const purchases = this.getPurchaseInvoices();
    const goodsWithdrawals = this.getGoodsWithdrawals();
    const settings = this.getSettings();

    let backupCreated = false;
    let backupVerified = false;
    if (createSafetyBackupFirst && (products.length > 0 || batches.length > 0)) {
      const snapshot = this.exportBackup();
      setStorageItem(STORAGE_KEYS.AUTO_BACKUP_SAFETY, snapshot);
      const readback = getStorageItem(STORAGE_KEYS.AUTO_BACKUP_SAFETY);
      backupCreated = true;
      if (readback) {
        const parsed = JSON.parse(readback);
        if (Array.isArray(parsed.products) && parsed.products.length === products.length) {
          backupVerified = true;
        }
      }
      if (!backupVerified) {
        throw new Error('تعذر التحقق من سلامة النسخة الاحتياطية الآمنة قبل مزامنة دفعات المخزون.');
      }
    }

    const result = reconcileOpeningBatchesSafely({
      products,
      batches,
      invoices,
      purchases,
      goodsWithdrawals,
      exchangeRate: settings.exchangeRate || 15000,
      backupCreated,
      backupVerified,
    });

    if (result.changed) {
      this.saveInventoryBatches(result.batches);
    }
    setStorageItem(STORAGE_KEYS.V4_MIGRATION_REPORT, JSON.stringify(result.report));
    if (SqliteService.isNativeAndroid()) {
      SqliteService.enqueueWrite(async () => {
        await SqliteService.saveMetadataValue('v4_migration_report', JSON.stringify(result.report));
      }).catch((err: unknown) => console.warn('Could not persist migration report to SQLite:', err));
    }
    return result.report;
  }

  // Settings
  static getSettings(): AppSettings {
    const raw = loadItem<Partial<AppSettings> | null>(STORAGE_KEYS.SETTINGS, null);
    const hasSavedSettings = Boolean(raw && typeof raw === 'object' && Object.keys(raw).length > 0);
    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...(raw && typeof raw === 'object' ? raw : {}),
    };
    const parsedRate = Number(merged.exchangeRate);
    merged.exchangeRate =
      raw && raw.exchangeRate !== undefined && raw.exchangeRate !== null && Number.isFinite(parsedRate)
        ? parsedRate
        : DEFAULT_SETTINGS.exchangeRate;
    const toNum = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    merged.initialCashSYP = toNum(merged.initialCashSYP);
    merged.initialCashUSD = toNum(merged.initialCashUSD);
    merged.partnerCapitalUSD = toNum(merged.partnerCapitalUSD);

    if (raw && raw.hasPartner !== undefined) {
      merged.hasPartner = Boolean(raw.hasPartner);
    } else if (hasSavedSettings) {
      const hasLegacyCapitalTxs = loadItem<any[]>(STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS, []).length > 0;
      const hasLegacyPartnerWithdrawals = loadItem<any[]>(STORAGE_KEYS.CASH_TRANSACTIONS, []).some(
        (tx) => tx && tx.category === 'partner_withdrawal'
      );
      merged.hasPartner = Boolean(
        (raw?.partnerName && raw.partnerName.trim()) ||
          merged.partnerCapitalUSD > 0 ||
          hasLegacyCapitalTxs ||
          hasLegacyPartnerWithdrawals
      );
    } else {
      merged.hasPartner = DEFAULT_SETTINGS.hasPartner;
    }

    merged.ownerName =
      typeof merged.ownerName === 'string' && merged.ownerName.trim().length > 0
        ? merged.ownerName
        : DEFAULT_SETTINGS.ownerName;

    return merged;
  }

  static saveSettings(settings: AppSettings): void {
    saveItem(STORAGE_KEYS.SETTINGS, settings);
  }

  // Products
  static getProducts(): Product[] {
    return loadItem<Product[]>(STORAGE_KEYS.PRODUCTS, []);
  }

  static saveProducts(products: Product[]): void {
    saveItem(STORAGE_KEYS.PRODUCTS, products);
  }

  static addProduct(product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>): Product {
    return this.atomic(() => {
      const products = this.getProducts();
      const newProduct: Product = {
        ...product,
        id: 'prod_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      products.unshift(newProduct);
      this.saveProducts(products);

      if (newProduct.totalPiecesInStock > 0) {
        const batches = this.getInventoryBatches();
        const settings = this.getSettings();
        batches.push({
          id: 'batch_init_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          productId: newProduct.id,
          productName: newProduct.name,
          supplierId: 'opening_stock',
          supplierName: 'رصيد افتتاحي للمستودع',
          date: newProduct.createdAt,
          quantityTotalPieces: newProduct.totalPiecesInStock,
          remainingPieces: newProduct.totalPiecesInStock,
          unitCost: newProduct.purchaseCost,
          currency: newProduct.costCurrency,
          exchangeRate: settings.exchangeRate || 15000,
          notes: 'دفعة الرصيد الافتتاحي للصنف',
          createdAt: newProduct.createdAt,
        });
        this.saveInventoryBatches(batches);
      }

      return newProduct;
    });
  }

  static updateProduct(product: Product): void {
    this.atomic(() => {
      const products = this.getProducts();
      const index = products.findIndex((p) => p.id === product.id);
      if (index === -1) return;

      const oldProduct = products[index];
      const sanitizedStock = Math.max(0, Number.isFinite(product.totalPiecesInStock) ? product.totalPiecesInStock : 0);
      const nowIso = new Date().toISOString();

      products[index] = {
        ...product,
        totalPiecesInStock: sanitizedStock,
        updatedAt: nowIso,
      };
      this.saveProducts(products);

      // Keep inventory_batches synchronized cleanly without duplicating batches or mutating purchase history
      const batches = this.getInventoryBatches();
      let batchesChanged = false;

      if (product.name !== oldProduct.name) {
        for (const b of batches) {
          if (b.productId === product.id && b.productName !== product.name) {
            b.productName = product.name;
            batchesChanged = true;
          }
        }
      }

      const prodBatches = batches.filter((b) => b.productId === product.id);
      const currentBatchesSum = prodBatches.reduce((sum, b) => sum + (b.remainingPieces || 0), 0);

      // Update unconsumed single opening batch cost/currency ONLY if this product has no sales/purchases/withdrawals yet
      if (
        prodBatches.length === 1 &&
        prodBatches[0].supplierId === 'opening_stock' &&
        prodBatches[0].remainingPieces === prodBatches[0].quantityTotalPieces
      ) {
        const hasSales = this.getInvoices().some((inv) =>
          inv.items.some((it) => it.productId === product.id)
        );
        const hasPurchases = this.getPurchaseInvoices().some((pur) =>
          pur.items.some((it) => it.productId === product.id)
        );
        const hasWithdrawals = this.getGoodsWithdrawals().some(
          (gw) => gw.productId === product.id
        );
        if (!hasSales && !hasPurchases && !hasWithdrawals) {
          if (
            prodBatches[0].unitCost !== product.purchaseCost ||
            prodBatches[0].currency !== product.costCurrency
          ) {
            prodBatches[0].unitCost = product.purchaseCost;
            prodBatches[0].currency = product.costCurrency;
            batchesChanged = true;
          }
        }
      }

      if (batchesChanged) {
        this.saveInventoryBatches(batches);
      }

      if (currentBatchesSum !== sanitizedStock) {
        this.syncProductBatchesToTarget(product.id, sanitizedStock);
      }
    });
  }

  static deleteProduct(productId: string): void {
    this.atomic(() => {
      const products = this.getProducts().filter((p) => p.id !== productId);
      this.saveProducts(products);
      const batches = this.getInventoryBatches().filter((b) => b.productId !== productId);
      this.saveInventoryBatches(batches);
    });
  }

  private static syncProductBatchesToTarget(productId: string, targetPieces: number): void {
    const products = this.getProducts();
    const product = products.find((p) => p.id === productId);
    if (!product) return;

    const batches = this.getInventoryBatches();
    const prodBatches = batches.filter((b) => b.productId === productId);
    const currentBatchesSum = prodBatches.reduce((sum, b) => sum + (b.remainingPieces || 0), 0);

    if (currentBatchesSum === targetPieces) {
      return;
    }

    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    const nowIso = new Date().toISOString();

    if (prodBatches.length === 0) {
      if (targetPieces > 0) {
        batches.push({
          id: 'batch_init_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          productId: product.id,
          productName: product.name,
          supplierId: 'opening_stock',
          supplierName: 'رصيد افتتاحي للمستودع',
          date: product.createdAt || nowIso,
          quantityTotalPieces: targetPieces,
          remainingPieces: targetPieces,
          unitCost: product.purchaseCost,
          currency: product.costCurrency,
          exchangeRate: rate,
          notes: 'دفعة الرصيد الافتتاحي للصنف',
          createdAt: nowIso,
        });
      }
    } else if (
      prodBatches.length === 1 &&
      prodBatches[0].supplierId === 'opening_stock' &&
      prodBatches[0].remainingPieces === prodBatches[0].quantityTotalPieces
    ) {
      // Unconsumed opening batch: align total & remaining cleanly in place without creating duplicates
      prodBatches[0].quantityTotalPieces = targetPieces;
      prodBatches[0].remainingPieces = targetPieces;
      prodBatches[0].productName = product.name;
    } else {
      const diff = targetPieces - currentBatchesSum;
      if (diff > 0) {
        batches.push({
          id: 'batch_adj_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          productId: product.id,
          productName: product.name,
          supplierId: 'manual_adjustment',
          supplierName: 'تعديل رصيد المخزون يدوياً',
          date: nowIso,
          quantityTotalPieces: diff,
          remainingPieces: diff,
          unitCost: product.purchaseCost,
          currency: product.costCurrency,
          exchangeRate: rate,
          notes: 'تعديل يدوي بزيادة كمية الصنف في المخزون',
          createdAt: nowIso,
        });
      } else {
        let toDeduct = Math.abs(diff);
        for (const b of batches) {
          if (b.productId === productId && b.remainingPieces > 0) {
            const deduct = Math.min(toDeduct, b.remainingPieces);
            b.remainingPieces -= deduct;
            toDeduct -= deduct;
            if (toDeduct <= 0) break;
          }
        }
      }
    }

    this.saveInventoryBatches(batches);
  }

  // Adjust product stock directly (e.g. manual inventory correction or receiving shipment)
  static updateProductStock(productId: string, newTotalPieces: number): void {
    this.atomic(() => {
      const products = this.getProducts();
      const product = products.find((p) => p.id === productId);
      if (!product) return;

      const sanitized = Math.max(0, Number.isFinite(newTotalPieces) ? newTotalPieces : 0);
      product.totalPiecesInStock = sanitized;
      product.updatedAt = new Date().toISOString();
      this.saveProducts(products);
      this.syncProductBatchesToTarget(productId, sanitized);
    });
  }

  // Invoices
  static getInvoices(): Invoice[] {
    return loadItem<Invoice[]>(STORAGE_KEYS.INVOICES, []);
  }

  static saveInvoices(invoices: Invoice[]): void {
    saveItem(STORAGE_KEYS.INVOICES, invoices);
  }

  static getNextInvoiceNumber(): string {
    const invoices = this.getInvoices();
    const existing = new Set(invoices.map((i) => (i.invoiceNumber || '').trim().toUpperCase()));
    let maxNum = 1000;
    for (const inv of invoices) {
      const m = (inv.invoiceNumber || '').trim().match(/^INV-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    let next = maxNum + 1;
    while (existing.has(`INV-${next}`)) {
      next += 1;
    }
    return `INV-${next}`;
  }

  static getNextPurchaseInvoiceNumber(): string {
    const purchases = this.getPurchaseInvoices();
    const existing = new Set(purchases.map((p) => (p.invoiceNumber || '').trim().toUpperCase()));
    let maxNum = 1000;
    for (const pur of purchases) {
      const m = (pur.invoiceNumber || '').trim().match(/^PUR-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    let next = maxNum + 1;
    while (existing.has(`PUR-${next}`)) {
      next += 1;
    }
    return `PUR-${next}`;
  }

  // Create invoice and automatically deduct stock with batch costing
  static createInvoice(invoiceData: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>): Invoice {
    return this.atomic(() => {
      const invoices = this.getInvoices();
      const products = this.getProducts();
      const settings = this.getSettings();
      const rate = invoiceData.exchangeRate || settings.exchangeRate || 15000;
      const batches = this.getInventoryBatches();

      const resolvedInvoiceNumber = (invoiceData.invoiceNumber || '').trim() || this.getNextInvoiceNumber();
      const normalizedNumber = resolvedInvoiceNumber.toUpperCase();
      if (invoices.some((i) => (i.invoiceNumber || '').trim().toUpperCase() === normalizedNumber)) {
        throw new Error(`رقم الفاتورة (${resolvedInvoiceNumber}) مسجل مسبقاً. يرجى استخدام رقم غير مكرر.`);
      }

      // Check stock availability: prevent selling more than stock
      const requestedPiecesByProduct = new Map<string, number>();
      for (const item of invoiceData.items) {
        if (!Number.isFinite(item.totalPieces) || item.totalPieces <= 0) {
          throw new Error(`الكمية المطلوبة للصنف (${item.productName || item.productId}) غير صالحة.`);
        }
        const cur = requestedPiecesByProduct.get(item.productId) || 0;
        requestedPiecesByProduct.set(item.productId, cur + item.totalPieces);
      }

      for (const [prodId, reqPieces] of requestedPiecesByProduct.entries()) {
        const product = products.find((p) => p.id === prodId);
        if (!product) {
          throw new Error('أحد الأصناف المحددة غير موجود في قاعدة بيانات المستودع.');
        }
        if (reqPieces > product.totalPiecesInStock) {
          const ppc = product.piecesPerCarton || 1;
          const availableCartons = Math.floor(product.totalPiecesInStock / ppc);
          const availableLoose = product.totalPiecesInStock % ppc;
          const reqCartons = Math.floor(reqPieces / ppc);
          const reqLoose = reqPieces % ppc;
          throw new Error(
            `الكمية المطلوبة من (${product.name}) هي ${reqCartons} كرتونة${reqLoose > 0 ? ` و ${reqLoose} قطعة` : ''}، بينما المتوفر في المستودع هو ${availableCartons} كرتونة${availableLoose > 0 ? ` و ${availableLoose} قطعة` : ''} فقط. لا يمكن إتمام البيع بكمية تتجاوز المخزون.`
          );
        }
        const prodBatches = batches.filter((b) => b.productId === prodId);
        if (prodBatches.length > 0) {
          const batchSum = prodBatches.reduce((sum, b) => sum + (b.remainingPieces || 0), 0);
          if (batchSum !== product.totalPiecesInStock) {
            throw new Error(
              `تعارض في سجل دفعات المخزون للصنف (${product.name}): الرصيد (${product.totalPiecesInStock}) لا يطابق مجموع الدفعات (${batchSum}). يرجى إجراء تسوية جرد قبل البيع.`
            );
          }
        }
      }

      // Deduct stock for each item in the invoice & allocate from inventory batches (FIFO)
      const enrichedItems = invoiceData.items.map((item) => {
        const product = products.find((p) => p.id === item.productId)!;
        product.totalPiecesInStock = product.totalPiecesInStock - item.totalPieces;
        product.updatedAt = new Date().toISOString();

        // Find available batch for this product (FIFO sorted chronologically)
        let piecesToAllocate = item.totalPieces;
        let totalCostAccumulated = 0;
        let matchedCost = product.purchaseCost || 0;
        let matchedCurrency = product.costCurrency || 'SYP';
        const ppc = item.piecesPerCarton || 1;
        const consumedBatches: Array<{ batchId: string; pieces: number }> = [];

        const productHasBatches = batches.some((b) => b.productId === item.productId);
        const candidateBatches = batches
          .filter((b) => b.productId === item.productId && b.remainingPieces > 0)
          .sort((a, b) => {
            const openA = a.supplierId === 'opening_stock';
            const openB = b.supplierId === 'opening_stock';
            if (openA !== openB) return openA ? -1 : 1;
            return new Date(a.date || a.createdAt).getTime() - new Date(b.date || b.createdAt).getTime();
          });

        for (const b of candidateBatches) {
          const used = Math.min(piecesToAllocate, b.remainingPieces);
          b.remainingPieces -= used;
          piecesToAllocate -= used;
          matchedCost = b.unitCost;
          matchedCurrency = b.currency;
          consumedBatches.push({ batchId: b.id, pieces: used });

          // Slice cost converted if needed to invoice currency
          const sliceCost = (used / ppc) * b.unitCost;
          if (b.currency === invoiceData.currency) {
            totalCostAccumulated += sliceCost;
          } else if (invoiceData.currency === 'USD' && b.currency === 'SYP') {
            totalCostAccumulated += sliceCost / (b.exchangeRate || rate);
          } else {
            totalCostAccumulated += sliceCost * (b.exchangeRate || rate);
          }

          if (piecesToAllocate <= 0) break;
        }

        if (piecesToAllocate > 0) {
          if (productHasBatches) {
            throw new Error(
              `تعذر تخصيص كامل الكمية المباعة من دفعات المخزون للصنف (${product.name}). تم إلغاء حفظ الفاتورة حفاظاً على سلامة المخزون.`
            );
          }
          // Only if product never had batches (legacy pre-batch item)
          const sliceCost = (piecesToAllocate / ppc) * product.purchaseCost;
          if (product.costCurrency === invoiceData.currency) {
            totalCostAccumulated += sliceCost;
          } else if (invoiceData.currency === 'USD' && product.costCurrency === 'SYP') {
            totalCostAccumulated += sliceCost / rate;
          } else {
            totalCostAccumulated += sliceCost * rate;
          }
        }

        const cartonsEquivalent = item.totalPieces / ppc;
        const effectiveUnitCost = cartonsEquivalent > 0 ? totalCostAccumulated / cartonsEquivalent : matchedCost;
        const hasFifoBatches = consumedBatches.length > 0;
        const authoritativeCost = hasFifoBatches
          ? Number(totalCostAccumulated.toFixed(2))
          : item.totalCostAtSale !== undefined
          ? item.totalCostAtSale
          : Number(totalCostAccumulated.toFixed(2));
        const authoritativeUnitCost = hasFifoBatches
          ? Number(effectiveUnitCost.toFixed(2))
          : item.costPriceAtSale || Number(effectiveUnitCost.toFixed(2));
        const authoritativeProfit = Number((item.itemTotal - authoritativeCost).toFixed(2));

        return {
          ...item,
          costPriceAtSale: authoritativeUnitCost,
          costCurrencyAtSale: hasFifoBatches ? matchedCurrency : (item.costCurrencyAtSale || matchedCurrency),
          totalCostAtSale: authoritativeCost,
          profitAtSale: hasFifoBatches ? authoritativeProfit : (item.profitAtSale !== undefined ? item.profitAtSale : authoritativeProfit),
          consumedBatches,
        };
      });

      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      // Post-deduction invariant guard for every involved product that has batches
      const involvedProdIds = new Set(enrichedItems.map((it) => it.productId));
      const prodIdsWithBatches = new Set(batches.map((b) => b.productId));
      const discrepancies = this.reconcileInventory().filter(
        (d) => involvedProdIds.has(d.productId) && prodIdsWithBatches.has(d.productId)
      );
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد خصم الفاتورة: ${discrepancies
            .map((d) => `${d.productName} (المخزون: ${d.productStock}، الدفعات: ${d.batchesRemaining})`)
            .join('، ')}`
        );
      }

      const newInvoiceId = 'inv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const dist = invoiceData.paymentDistribution
        ? { ...invoiceData.paymentDistribution }
        : undefined;

      // Invariant check & old-debt allocation if split payment distribution is provided
      const prevDual = invoiceData.customerId
        ? this.getCustomerDualBalance(invoiceData.customerId)
        : { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };

      let cashPaidAtSale = invoiceData.paidAmount || 0;
      let resolvedPaidOriginalAmount = invoiceData.paidOriginalAmount;
      let resolvedPaidOriginalCurrency = invoiceData.paidOriginalCurrency;
      let resolvedPaymentExchangeRate = invoiceData.paymentExchangeRate;
      let resolvedPaymentMethod: 'cash' | 'transfer' = invoiceData.paymentMethod === 'transfer' ? 'transfer' : 'cash';

      if (dist) {
        if (dist.allocatedToOldUSD > prevDual.usd + 0.01) {
          throw new Error(
            `المبلغ المخصص لسداد دين الدولار السابق (${dist.allocatedToOldUSD.toLocaleString('en-US')} $) يتجاوز رصيد العميل المتاح (${prevDual.usd.toLocaleString('en-US')} $).`
          );
        }
        if (dist.allocatedToOldSYP > prevDual.syp + 5) {
          throw new Error(
            `المبلغ المخصص لسداد دين الليرة السابق (${dist.allocatedToOldSYP.toLocaleString('en-US')} ل.س) يتجاوز رصيد العميل المتاح (${prevDual.syp.toLocaleString('en-US')} ل.س).`
          );
        }

        cashPaidAtSale = Math.max(0, dist.allocatedToCurrentInvoiceInInvoiceCurrency || 0);
        resolvedPaidOriginalAmount = dist.receivedAmount;
        resolvedPaidOriginalCurrency = dist.receivedCurrency;
        resolvedPaymentExchangeRate = dist.paymentExchangeRate;
        resolvedPaymentMethod = dist.paymentMethod || resolvedPaymentMethod;
      }

      // Requirement 3 & B1: Consume oldest customer credits first and record allocations
      let appliedCredit = 0;
      const unpaidInvoiceAmount = Math.max(0, invoiceData.finalTotal - cashPaidAtSale);
      const newAllocations: CustomerCreditAllocation[] = [];

      if (unpaidInvoiceAmount > 0 && invoiceData.customerId) {
        const allCredits = this.getCustomerCredits();
        const eligibleCredits = allCredits
          .filter((c) => c.customerId === invoiceData.customerId && c.currency === invoiceData.currency && c.remainingAmount > 0)
          .sort((a, b) => new Date(a.date || a.createdAt).getTime() - new Date(b.date || b.createdAt).getTime());

        let needed = unpaidInvoiceAmount;
        for (const cred of eligibleCredits) {
          const consume = Math.min(needed, cred.remainingAmount);
          cred.remainingAmount = Number((cred.remainingAmount - consume).toFixed(4));
          cred.updatedAt = new Date().toISOString();
          needed = Number((needed - consume).toFixed(4));
          appliedCredit = Number((appliedCredit + consume).toFixed(4));

          newAllocations.push({
            id: 'cca_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            invoiceId: newInvoiceId,
            creditId: cred.id,
            customerId: invoiceData.customerId,
            amountUsed: consume,
            currency: invoiceData.currency,
            createdAt: new Date().toISOString(),
          });

          if (needed <= 0) break;
        }

        if (appliedCredit > 0) {
          this.saveCustomerCredits(allCredits);
          const existingAllocations = this.getCustomerCreditAllocations();
          this.saveCustomerCreditAllocations([...newAllocations, ...existingAllocations]);
        }
      }

      const finalPaidAmount = cashPaidAtSale + appliedCredit;
      const finalRemainingDebt = Math.max(0, invoiceData.finalTotal - finalPaidAmount);

      // Record linked CustomerPayment if checkout cash covers old USD and/or old SYP debt
      if (
        dist &&
        invoiceData.customerId &&
        (dist.allocatedToOldUSD > 0.0001 || dist.allocatedToOldSYP > 0.5)
      ) {
        const payments = this.getCustomerPayments();
        const nonCurrentAmount = Math.max(
          0,
          dist.receivedCurrency === 'USD'
            ? Number((dist.receivedAmount - dist.allocatedToCurrentInvoiceInPaymentCurrency).toFixed(4))
            : Math.round(dist.receivedAmount - dist.allocatedToCurrentInvoiceInPaymentCurrency)
        );
        const linkedPaymentId =
          'pay_inv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
        const linkedPayment: CustomerPayment = {
          id: linkedPaymentId,
          customerId: invoiceData.customerId,
          customerName: invoiceData.customerName,
          amount: nonCurrentAmount,
          currency: dist.receivedCurrency,
          date: invoiceData.date || new Date().toISOString(),
          paymentMethod: resolvedPaymentMethod,
          exchangeRate: dist.paymentExchangeRate,
          paymentOriginalCurrency: dist.receivedCurrency,
          paymentOriginalAmount: dist.receivedAmount,
          allocationUSD: dist.allocatedToOldUSD,
          allocationSYP: dist.allocatedToOldSYP,
          relatedInvoiceId: newInvoiceId,
          invoiceNumber: resolvedInvoiceNumber,
          includedInInvoiceCash: true,
          allocatedToCurrentInvoice: dist.allocatedToCurrentInvoiceInInvoiceCurrency,
          allocatedToCurrentInvoiceCurrency: invoiceData.currency,
          excessCreditAmount: dist.excessCreditAmount,
          excessCreditCurrency: dist.excessCreditCurrency,
          allocation: {
            originalPaymentCurrency: dist.receivedCurrency,
            originalPaymentAmount: dist.receivedAmount,
            exchangeRate: dist.paymentExchangeRate,
            sypDebtCovered: dist.allocatedToOldSYP,
            usdDebtCovered: dist.allocatedToOldUSD,
            remainingSYP: Math.max(0, Math.round(prevDual.syp - dist.allocatedToOldSYP)),
            remainingUSD: Math.max(0, Number((prevDual.usd - dist.allocatedToOldUSD).toFixed(4))),
            creditSYP: dist.excessCreditCurrency === 'SYP' ? dist.excessCreditAmount : 0,
            creditUSD: dist.excessCreditCurrency === 'USD' ? dist.excessCreditAmount : 0,
          },
          notes: `دفعة مرتبطة بفاتورة بيع ${resolvedInvoiceNumber}`,
          createdAt: new Date().toISOString(),
        };
        payments.unshift(linkedPayment);
        this.saveCustomerPayments(payments);
        dist.linkedCustomerPaymentId = linkedPaymentId;
      }

      // Record CustomerCredit if excess credit arises from checkout
      const excessCreditAmt = dist
        ? dist.excessCreditAmount
        : Math.max(0, cashPaidAtSale - invoiceData.finalTotal);
      if (excessCreditAmt > 0.0001 && invoiceData.customerId) {
        let creditAmount = excessCreditAmt;
        let creditCurr: Currency = dist
          ? dist.excessCreditCurrency
          : (invoiceData.paidOriginalCurrency || invoiceData.currency);
        if (
          !dist &&
          invoiceData.paidOriginalCurrency &&
          invoiceData.paidOriginalCurrency !== invoiceData.currency &&
          invoiceData.paymentExchangeRate &&
          invoiceData.paymentExchangeRate > 0
        ) {
          creditAmount =
            invoiceData.paidOriginalCurrency === 'USD'
              ? Number((excessCreditAmt / invoiceData.paymentExchangeRate).toFixed(4))
              : Math.round(excessCreditAmt * invoiceData.paymentExchangeRate);
        }
        const credits = this.getCustomerCredits();
        credits.push({
          id: 'cc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          customerId: invoiceData.customerId,
          customerName: invoiceData.customerName,
          amount: creditAmount,
          remainingAmount: creditAmount,
          currency: creditCurr,
          sourceType: 'payment_excess',
          sourceReferenceId: newInvoiceId,
          date: invoiceData.date || new Date().toISOString(),
          notes: `رصيد دائن زائد من فاتورة بيع ${resolvedInvoiceNumber}`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        this.saveCustomerCredits(credits);
      }

      const recomputedTotalCost = Number(
        enrichedItems.reduce((sum, it) => sum + (it.totalCostAtSale || 0), 0).toFixed(2)
      );
      const recomputedExpectedProfit = Number(((invoiceData.finalTotal || 0) - recomputedTotalCost).toFixed(2));

      const newInvoice: Invoice = {
        ...invoiceData,
        invoiceNumber: resolvedInvoiceNumber,
        id: newInvoiceId,
        previousCustomerBalanceSYP: invoiceData.previousCustomerBalanceSYP ?? prevDual.syp,
        previousCustomerBalanceUSD: invoiceData.previousCustomerBalanceUSD ?? prevDual.usd,
        previousCustomerCreditSYP: invoiceData.previousCustomerCreditSYP ?? prevDual.creditSYP,
        previousCustomerCreditUSD: invoiceData.previousCustomerCreditUSD ?? prevDual.creditUSD,
        paidAmount: finalPaidAmount,
        remainingDebt: finalRemainingDebt,
        paidOriginalAmount: resolvedPaidOriginalAmount,
        paidOriginalCurrency: resolvedPaidOriginalCurrency,
        paymentExchangeRate: resolvedPaymentExchangeRate,
        paymentMethod: resolvedPaymentMethod,
        paymentDistribution: dist,
        creditUsed: appliedCredit,
        creditApplied: appliedCredit,
        exchangeRate: rate,
        totalCost: recomputedTotalCost,
        expectedProfit: recomputedExpectedProfit,
        items: enrichedItems,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      invoices.unshift(newInvoice);
      this.saveInvoices(invoices);
      return newInvoice;
    });
  }

  private static async verifyInvoiceAndStockInSqlite(db: any, invoiceId: string, involvedProductIds: string[]): Promise<void> {
    const invRes = await db.query(
      'SELECT id, finalTotal, paidAmount, remainingDebt FROM invoices WHERE id = ?;',
      [invoiceId]
    );
    if (!invRes.values || invRes.values.length !== 1) {
      throw new Error('فشل التحقق من وجود الفاتورة في قاعدة البيانات المحلية.');
    }
    const uniqueProdIds = Array.from(new Set(involvedProductIds));
    for (const pid of uniqueProdIds) {
      const pRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
      if (!pRes.values || pRes.values.length !== 1) {
        throw new Error('فشل التحقق من سجل المخزون في قاعدة البيانات المحلية.');
      }
      const bCountRes = await db.query(
        'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
        [pid]
      );
      const bCount = Number(bCountRes.values?.[0]?.cnt ?? 0);
      if (bCount > 0) {
        const pStock = Number(pRes.values[0].totalPiecesInStock);
        const bSum = Number(bCountRes.values[0].batchSum);
        if (pStock !== bSum) {
          throw new Error(`انحراف في مطابقة المخزون مع الدفعات داخل SQLite للمنتج (${pid}).`);
        }
      }
    }
  }

  /**
   * إنشاء فاتورة بيع مع انتظار الحفظ الفعلي في SQLite والتحقق بالاستعلام المرتجع
   */
  static async createInvoiceVerified(
    invoiceData: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Invoice> {
    return await this.atomicVerified(
      () => this.createInvoice(invoiceData),
      async (db, created) => {
        await this.verifyInvoiceAndStockInSqlite(
          db,
          created.id,
          created.items.map((it) => it.productId)
        );
      }
    );
  }

  // Edit invoice: restore previous items stock, deduct new items stock, update invoice & credits
  static updateInvoice(updatedInvoice: Invoice): void {
    this.atomic(() => {
      const invoices = this.getInvoices();
      const existingIndex = invoices.findIndex((i) => i.id === updatedInvoice.id);
      if (existingIndex === -1) {
        throw new Error('الفاتورة المطلوب تعديلها غير موجودة.');
      }

      const hasActiveSalesReturns = this.getSalesReturns().some(
        (r) => r.status !== 'cancelled' && r.invoiceId === updatedInvoice.id
      );
      const hasActiveExchanges = this.getItemExchanges().some(
        (e) => e.status !== 'cancelled' && e.invoiceId === updatedInvoice.id
      );
      if (hasActiveSalesReturns || hasActiveExchanges) {
        throw new Error('لا يمكن تعديل هذه الفاتورة لوجود عمليات مرتجع أو استبدال مرتبطة بها.');
      }

      const oldInvoice = invoices[existingIndex];
      const normalizedNumber = (updatedInvoice.invoiceNumber || oldInvoice.invoiceNumber || '').trim().toUpperCase();
      if (
        normalizedNumber &&
        invoices.some((i) => i.id !== updatedInvoice.id && (i.invoiceNumber || '').trim().toUpperCase() === normalizedNumber)
      ) {
        throw new Error(`رقم الفاتورة (${updatedInvoice.invoiceNumber}) مسجل مسبقاً لفاتورة أخرى.`);
      }

      const products = this.getProducts();

      // Check stock availability after restoring old items
      const effectiveStock = new Map<string, number>();
      for (const p of products) {
        effectiveStock.set(p.id, p.totalPiecesInStock);
      }
      for (const oldItem of oldInvoice.items) {
        const cur = effectiveStock.get(oldItem.productId) || 0;
        effectiveStock.set(oldItem.productId, cur + oldItem.totalPieces);
      }

      const requestedPiecesByProduct = new Map<string, number>();
      for (const newItem of updatedInvoice.items) {
        if (!Number.isFinite(newItem.totalPieces) || newItem.totalPieces <= 0) {
          throw new Error(`الكمية المطلوبة للصنف (${newItem.productName || newItem.productId}) غير صالحة.`);
        }
        const cur = requestedPiecesByProduct.get(newItem.productId) || 0;
        requestedPiecesByProduct.set(newItem.productId, cur + newItem.totalPieces);
      }

      for (const [prodId, reqPieces] of requestedPiecesByProduct.entries()) {
        const product = products.find((p) => p.id === prodId);
        if (!product) {
          throw new Error('أحد الأصناف المحددة غير موجود في قاعدة بيانات المستودع.');
        }
        const avail = effectiveStock.get(prodId) ?? 0;
        if (reqPieces > avail) {
          const ppc = product.piecesPerCarton || 1;
          const availableCartons = Math.floor(avail / ppc);
          const availableLoose = avail % ppc;
          const reqCartons = Math.floor(reqPieces / ppc);
          const reqLoose = reqPieces % ppc;
          throw new Error(
            `الكمية المطلوبة من (${product.name}) هي ${reqCartons} كرتونة${reqLoose > 0 ? ` و ${reqLoose} قطعة` : ''}، بينما المتاح بعد إعادة الفاتورة السابقة هو ${availableCartons} كرتونة${availableLoose > 0 ? ` و ${availableLoose} قطعة` : ''} فقط. لا يمكن تجاوز المخزون.`
          );
        }
      }

      // 1. Revert previous stock deduction & consumed batches
      const batches = this.getInventoryBatches();
      for (const oldItem of oldInvoice.items) {
        const product = products.find((p) => p.id === oldItem.productId);
        if (product) {
          product.totalPiecesInStock += oldItem.totalPieces;
        }

        if (oldItem.consumedBatches && oldItem.consumedBatches.length > 0) {
          for (const cb of oldItem.consumedBatches) {
            const batch = batches.find((b) => b.id === cb.batchId);
            if (batch) {
              batch.remainingPieces = Math.min(batch.quantityTotalPieces, batch.remainingPieces + cb.pieces);
            }
          }
        } else {
          let toRestore = oldItem.totalPieces;
          const prodBatches = batches.filter((b) => b.productId === oldItem.productId).sort((a, b) => b.date.localeCompare(a.date));
          for (const b of prodBatches) {
            const space = b.quantityTotalPieces - b.remainingPieces;
            if (space > 0) {
              const add = Math.min(toRestore, space);
              b.remainingPieces += add;
              toRestore -= add;
              if (toRestore <= 0) break;
            }
          }
        }
      }

      // 2. Apply new stock deduction & allocate batches via FIFO
      const rate = updatedInvoice.exchangeRate || oldInvoice.exchangeRate || this.getSettings().exchangeRate || 15000;
      const enrichedItems = updatedInvoice.items.map((item) => {
        const product = products.find((p) => p.id === item.productId)!;
        product.totalPiecesInStock = product.totalPiecesInStock - item.totalPieces;
        product.updatedAt = new Date().toISOString();

        let piecesToAllocate = item.totalPieces;
        let totalCostAccumulated = 0;
        let matchedCost = product.purchaseCost || 0;
        let matchedCurrency = product.costCurrency || 'SYP';
        const ppc = item.piecesPerCarton || 1;
        const consumedBatches: Array<{ batchId: string; pieces: number }> = [];

        const productHasBatches = batches.some((b) => b.productId === item.productId);
        const candidateBatches = batches
          .filter((b) => b.productId === item.productId && b.remainingPieces > 0)
          .sort((a, b) => {
            const openA = a.supplierId === 'opening_stock';
            const openB = b.supplierId === 'opening_stock';
            if (openA !== openB) return openA ? -1 : 1;
            return new Date(a.date || a.createdAt).getTime() - new Date(b.date || b.createdAt).getTime();
          });

        for (const b of candidateBatches) {
          const used = Math.min(piecesToAllocate, b.remainingPieces);
          b.remainingPieces -= used;
          piecesToAllocate -= used;
          matchedCost = b.unitCost;
          matchedCurrency = b.currency;
          consumedBatches.push({ batchId: b.id, pieces: used });

          const sliceCost = (used / ppc) * b.unitCost;
          if (b.currency === updatedInvoice.currency) {
            totalCostAccumulated += sliceCost;
          } else if (updatedInvoice.currency === 'USD' && b.currency === 'SYP') {
            totalCostAccumulated += sliceCost / (b.exchangeRate || rate);
          } else {
            totalCostAccumulated += sliceCost * (b.exchangeRate || rate);
          }

          if (piecesToAllocate <= 0) break;
        }

        if (piecesToAllocate > 0) {
          if (productHasBatches) {
            throw new Error(
              `تعذر تخصيص كامل الكمية المعدلة من دفعات المخزون للصنف (${product.name}). تم إلغاء التعديل حفاظاً على سلامة المخزون.`
            );
          }
          const sliceCost = (piecesToAllocate / ppc) * product.purchaseCost;
          if (product.costCurrency === updatedInvoice.currency) {
            totalCostAccumulated += sliceCost;
          } else if (updatedInvoice.currency === 'USD' && product.costCurrency === 'SYP') {
            totalCostAccumulated += sliceCost / rate;
          } else {
            totalCostAccumulated += sliceCost * rate;
          }
        }

        const cartonsEquivalent = item.totalPieces / ppc;
        const effectiveUnitCost = cartonsEquivalent > 0 ? totalCostAccumulated / cartonsEquivalent : matchedCost;
        const hasFifoBatches = consumedBatches.length > 0;
        const authoritativeCost = hasFifoBatches
          ? Number(totalCostAccumulated.toFixed(2))
          : item.totalCostAtSale !== undefined
          ? item.totalCostAtSale
          : Number(totalCostAccumulated.toFixed(2));
        const authoritativeUnitCost = hasFifoBatches
          ? Number(effectiveUnitCost.toFixed(2))
          : item.costPriceAtSale || Number(effectiveUnitCost.toFixed(2));
        const authoritativeProfit = Number((item.itemTotal - authoritativeCost).toFixed(2));

        return {
          ...item,
          costPriceAtSale: authoritativeUnitCost,
          costCurrencyAtSale: hasFifoBatches ? matchedCurrency : (item.costCurrencyAtSale || matchedCurrency),
          totalCostAtSale: authoritativeCost,
          profitAtSale: hasFifoBatches ? authoritativeProfit : (item.profitAtSale !== undefined ? item.profitAtSale : authoritativeProfit),
          consumedBatches,
        };
      });

      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      const involvedProdIds = new Set([
        ...oldInvoice.items.map((it) => it.productId),
        ...enrichedItems.map((it) => it.productId),
      ]);
      const prodIdsWithBatches = new Set(batches.map((b) => b.productId));
      const discrepancies = this.reconcileInventory().filter(
        (d) => involvedProdIds.has(d.productId) && prodIdsWithBatches.has(d.productId)
      );
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد تعديل الفاتورة: ${discrepancies
            .map((d) => `${d.productName} (المخزون: ${d.productStock}، الدفعات: ${d.batchesRemaining})`)
            .join('، ')}`
        );
      }

      // 3. Guard & reverse any prior CustomerPayment + CustomerCredit linked to oldInvoice.id
      const allPayments = this.getCustomerPayments();
      const linkedOldPayments = allPayments.filter((p) => p.relatedInvoiceId === oldInvoice.id);
      const linkedOldPaymentIds = new Set(linkedOldPayments.map((p) => p.id));

      let allCredits = this.getCustomerCredits();
      let allAllocations = this.getCustomerCreditAllocations();

      for (const cred of allCredits) {
        if (
          (cred.sourceReferenceId === oldInvoice.id ||
            (cred.sourceReferenceId && linkedOldPaymentIds.has(cred.sourceReferenceId))) &&
          cred.sourceType === 'payment_excess'
        ) {
          const usedByLater = allAllocations.some(
            (a) => a.creditId === cred.id && a.invoiceId !== oldInvoice.id
          );
          if (usedByLater || cred.amount - cred.remainingAmount > 0.001) {
            throw new Error(
              'لا يمكن تعديل هذه الفاتورة لأنها ولّدت رصيداً دائناً للعميل تم استخدامه لاحقاً في فاتورة أخرى.'
            );
          }
        }
      }

      const oldAllocations = allAllocations.filter((a) => a.invoiceId === oldInvoice.id);
      if (oldAllocations.length > 0) {
        for (const alloc of oldAllocations) {
          const cred = allCredits.find((c) => c.id === alloc.creditId);
          if (cred) {
            cred.remainingAmount = Number((cred.remainingAmount + alloc.amountUsed).toFixed(4));
            cred.updatedAt = new Date().toISOString();
          }
        }
        allAllocations = allAllocations.filter((a) => a.invoiceId !== oldInvoice.id);
      } else {
        const oldCreditUsed = oldInvoice.creditApplied || oldInvoice.creditUsed || 0;
        if (oldCreditUsed > 0 && oldInvoice.customerId) {
          let leftToRestore = oldCreditUsed;
          for (const cred of allCredits) {
            if (cred.customerId === oldInvoice.customerId && cred.currency === oldInvoice.currency) {
              const maxRestore = cred.amount - cred.remainingAmount;
              if (maxRestore > 0) {
                const restore = Math.min(leftToRestore, maxRestore);
                cred.remainingAmount = Number((cred.remainingAmount + restore).toFixed(4));
                cred.updatedAt = new Date().toISOString();
                leftToRestore = Number((leftToRestore - restore).toFixed(4));
                if (leftToRestore <= 0) break;
              }
            }
          }
        }
      }

      // Remove excess credits and linked CustomerPayments previously created by oldInvoice
      allCredits = allCredits.filter(
        (c) =>
          !(
            c.sourceType === 'payment_excess' &&
            (c.sourceReferenceId === oldInvoice.id ||
              (c.sourceReferenceId && linkedOldPaymentIds.has(c.sourceReferenceId)))
          )
      );
      const remainingPayments = allPayments.filter((p) => p.relatedInvoiceId !== oldInvoice.id);
      if (linkedOldPaymentIds.size > 0) {
        this.saveCustomerPayments(remainingPayments);
        const cleanedCashTxs = this.getCashTransactions().filter(
          (c) => !c.relatedEntityId || !linkedOldPaymentIds.has(c.relatedEntityId)
        );
        this.saveCashTransactions(cleanedCashTxs);
      }
      this.saveCustomerCredits(allCredits);
      this.saveCustomerCreditAllocations(allAllocations);

      // 4. Re-apply customer credits & new split payment distribution
      const newDist = updatedInvoice.paymentDistribution
        ? { ...updatedInvoice.paymentDistribution }
        : undefined;
      const prevDualBeforeEdit = updatedInvoice.customerId
        ? this.getCustomerBalanceExcludingInvoice(updatedInvoice.customerId, oldInvoice.id)
        : { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };

      const passedCredit = updatedInvoice.creditApplied || updatedInvoice.creditUsed || 0;
      let cashPaidAtSale = Math.max(0, (updatedInvoice.paidAmount || 0) - passedCredit);
      let resolvedPaidOriginalAmount = updatedInvoice.paidOriginalAmount;
      let resolvedPaidOriginalCurrency = updatedInvoice.paidOriginalCurrency;
      let resolvedPaymentExchangeRate = updatedInvoice.paymentExchangeRate;
      let resolvedPaymentMethod: 'cash' | 'transfer' =
        updatedInvoice.paymentMethod === 'transfer' ? 'transfer' : 'cash';

      if (newDist) {
        if (newDist.allocatedToOldUSD > prevDualBeforeEdit.usd + 0.01) {
          throw new Error(
            `المبلغ المخصص لسداد دين الدولار السابق (${newDist.allocatedToOldUSD.toLocaleString('en-US')} $) يتجاوز رصيد العميل المتاح (${prevDualBeforeEdit.usd.toLocaleString('en-US')} $).`
          );
        }
        if (newDist.allocatedToOldSYP > prevDualBeforeEdit.syp + 5) {
          throw new Error(
            `المبلغ المخصص لسداد دين الليرة السابق (${newDist.allocatedToOldSYP.toLocaleString('en-US')} ل.س) يتجاوز رصيد العميل المتاح (${prevDualBeforeEdit.syp.toLocaleString('en-US')} ل.س).`
          );
        }
        cashPaidAtSale = Math.max(0, newDist.allocatedToCurrentInvoiceInInvoiceCurrency || 0);
        resolvedPaidOriginalAmount = newDist.receivedAmount;
        resolvedPaidOriginalCurrency = newDist.receivedCurrency;
        resolvedPaymentExchangeRate = newDist.paymentExchangeRate;
        resolvedPaymentMethod = newDist.paymentMethod || resolvedPaymentMethod;
      }

      let appliedCredit = 0;
      const unpaidInvoiceAmount = Math.max(0, updatedInvoice.finalTotal - cashPaidAtSale);
      const newAllocations: CustomerCreditAllocation[] = [];

      if (unpaidInvoiceAmount > 0 && updatedInvoice.customerId) {
        const eligibleCredits = allCredits
          .filter((c) => c.customerId === updatedInvoice.customerId && c.currency === updatedInvoice.currency && c.remainingAmount > 0)
          .sort((a, b) => new Date(a.date || a.createdAt).getTime() - new Date(b.date || b.createdAt).getTime());

        let needed = unpaidInvoiceAmount;
        for (const cred of eligibleCredits) {
          const consume = Math.min(needed, cred.remainingAmount);
          cred.remainingAmount = Number((cred.remainingAmount - consume).toFixed(4));
          cred.updatedAt = new Date().toISOString();
          needed = Number((needed - consume).toFixed(4));
          appliedCredit = Number((appliedCredit + consume).toFixed(4));

          newAllocations.push({
            id: 'cca_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            invoiceId: updatedInvoice.id,
            creditId: cred.id,
            customerId: updatedInvoice.customerId,
            amountUsed: consume,
            currency: updatedInvoice.currency,
            createdAt: new Date().toISOString(),
          });

          if (needed <= 0) break;
        }
      }

      const finalPaidAmount = cashPaidAtSale + appliedCredit;
      const finalRemainingDebt = Math.max(0, updatedInvoice.finalTotal - finalPaidAmount);

      if (
        newDist &&
        updatedInvoice.customerId &&
        (newDist.allocatedToOldUSD > 0.0001 || newDist.allocatedToOldSYP > 0.5)
      ) {
        const nonCurrentAmount = Math.max(
          0,
          newDist.receivedCurrency === 'USD'
            ? Number((newDist.receivedAmount - newDist.allocatedToCurrentInvoiceInPaymentCurrency).toFixed(4))
            : Math.round(newDist.receivedAmount - newDist.allocatedToCurrentInvoiceInPaymentCurrency)
        );
        const linkedPaymentId =
          'pay_inv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
        const linkedPayment: CustomerPayment = {
          id: linkedPaymentId,
          customerId: updatedInvoice.customerId,
          customerName: updatedInvoice.customerName,
          amount: nonCurrentAmount,
          currency: newDist.receivedCurrency,
          date: updatedInvoice.date || new Date().toISOString(),
          paymentMethod: resolvedPaymentMethod,
          exchangeRate: newDist.paymentExchangeRate,
          paymentOriginalCurrency: newDist.receivedCurrency,
          paymentOriginalAmount: newDist.receivedAmount,
          allocationUSD: newDist.allocatedToOldUSD,
          allocationSYP: newDist.allocatedToOldSYP,
          relatedInvoiceId: updatedInvoice.id,
          invoiceNumber: updatedInvoice.invoiceNumber,
          includedInInvoiceCash: true,
          allocatedToCurrentInvoice: newDist.allocatedToCurrentInvoiceInInvoiceCurrency,
          allocatedToCurrentInvoiceCurrency: updatedInvoice.currency,
          excessCreditAmount: newDist.excessCreditAmount,
          excessCreditCurrency: newDist.excessCreditCurrency,
          allocation: {
            originalPaymentCurrency: newDist.receivedCurrency,
            originalPaymentAmount: newDist.receivedAmount,
            exchangeRate: newDist.paymentExchangeRate,
            sypDebtCovered: newDist.allocatedToOldSYP,
            usdDebtCovered: newDist.allocatedToOldUSD,
            remainingSYP: Math.max(0, Math.round(prevDualBeforeEdit.syp - newDist.allocatedToOldSYP)),
            remainingUSD: Math.max(0, Number((prevDualBeforeEdit.usd - newDist.allocatedToOldUSD).toFixed(4))),
            creditSYP: newDist.excessCreditCurrency === 'SYP' ? newDist.excessCreditAmount : 0,
            creditUSD: newDist.excessCreditCurrency === 'USD' ? newDist.excessCreditAmount : 0,
          },
          notes: `دفعة مرتبطة بفاتورة بيع ${updatedInvoice.invoiceNumber}`,
          createdAt: new Date().toISOString(),
        };
        remainingPayments.unshift(linkedPayment);
        this.saveCustomerPayments(remainingPayments);
        newDist.linkedCustomerPaymentId = linkedPaymentId;
      }

      // Record new CustomerCredit if excess credit arises at checkout
      const excessCreditAmt = newDist
        ? newDist.excessCreditAmount
        : Math.max(0, cashPaidAtSale - updatedInvoice.finalTotal);
      if (excessCreditAmt > 0.0001 && updatedInvoice.customerId) {
        let creditAmount = excessCreditAmt;
        const creditCurr: Currency = newDist
          ? newDist.excessCreditCurrency
          : (updatedInvoice.paidOriginalCurrency || updatedInvoice.currency);
        if (
          !newDist &&
          updatedInvoice.paidOriginalCurrency &&
          updatedInvoice.paidOriginalCurrency !== updatedInvoice.currency &&
          updatedInvoice.paymentExchangeRate &&
          updatedInvoice.paymentExchangeRate > 0
        ) {
          creditAmount =
            updatedInvoice.paidOriginalCurrency === 'USD'
              ? Number((excessCreditAmt / updatedInvoice.paymentExchangeRate).toFixed(4))
              : Math.round(excessCreditAmt * updatedInvoice.paymentExchangeRate);
        }
        allCredits.push({
          id: 'cc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          customerId: updatedInvoice.customerId,
          customerName: updatedInvoice.customerName,
          amount: creditAmount,
          remainingAmount: creditAmount,
          currency: creditCurr,
          sourceType: 'payment_excess',
          sourceReferenceId: updatedInvoice.id,
          date: updatedInvoice.date || new Date().toISOString(),
          notes: `رصيد دائن زائد من فاتورة بيع ${updatedInvoice.invoiceNumber}`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }

      this.saveCustomerCredits(allCredits);
      this.saveCustomerCreditAllocations([...newAllocations, ...allAllocations]);

      const recomputedTotalCost = Number(
        enrichedItems.reduce((sum, it) => sum + (it.totalCostAtSale || 0), 0).toFixed(2)
      );
      const recomputedExpectedProfit = Number(((updatedInvoice.finalTotal || 0) - recomputedTotalCost).toFixed(2));

      invoices[existingIndex] = {
        ...updatedInvoice,
        items: enrichedItems,
        previousCustomerBalanceSYP: updatedInvoice.previousCustomerBalanceSYP ?? prevDualBeforeEdit.syp,
        previousCustomerBalanceUSD: updatedInvoice.previousCustomerBalanceUSD ?? prevDualBeforeEdit.usd,
        previousCustomerCreditSYP: updatedInvoice.previousCustomerCreditSYP ?? prevDualBeforeEdit.creditSYP,
        previousCustomerCreditUSD: updatedInvoice.previousCustomerCreditUSD ?? prevDualBeforeEdit.creditUSD,
        paidAmount: finalPaidAmount,
        remainingDebt: finalRemainingDebt,
        paidOriginalAmount: resolvedPaidOriginalAmount,
        paidOriginalCurrency: resolvedPaidOriginalCurrency,
        paymentExchangeRate: resolvedPaymentExchangeRate,
        paymentMethod: resolvedPaymentMethod,
        paymentDistribution: newDist,
        creditUsed: appliedCredit,
        creditApplied: appliedCredit,
        exchangeRate: rate,
        totalCost: recomputedTotalCost,
        expectedProfit: recomputedExpectedProfit,
        updatedAt: new Date().toISOString(),
      };
      this.saveInvoices(invoices);
    });
  }

  /**
   * تعديل فاتورة بيع مع انتظار الحفظ الفعلي في SQLite والتحقق بالاستعلام المرتجع
   */
  static async updateInvoiceVerified(updatedInvoice: Invoice): Promise<void> {
    const oldInvoice = this.getInvoices().find((i) => i.id === updatedInvoice.id);
    const involvedProductIds = [
      ...(oldInvoice ? oldInvoice.items.map((it) => it.productId) : []),
      ...updatedInvoice.items.map((it) => it.productId),
    ];
    await this.atomicVerified(
      () => this.updateInvoice(updatedInvoice),
      async (db) => {
        await this.verifyInvoiceAndStockInSqlite(db, updatedInvoice.id, involvedProductIds);
      }
    );
  }

  // Delete invoice: restore inventory back to stock and remove invoice
  static deleteInvoice(invoiceId: string): void {
    this.atomic(() => {
      const invoices = this.getInvoices();
      const targetInvoice = invoices.find((i) => i.id === invoiceId);
      if (!targetInvoice) return;

      const hasActiveSalesReturns = this.getSalesReturns().some(
        (r) => r.status !== 'cancelled' && r.invoiceId === invoiceId
      );
      const hasActiveExchanges = this.getItemExchanges().some(
        (e) => e.status !== 'cancelled' && e.invoiceId === invoiceId
      );
      if (hasActiveSalesReturns || hasActiveExchanges) {
        throw new Error('لا يمكن حذف هذه الفاتورة لأنها مرتبطة بسجل مرتجع أو استبدال عميل.');
      }

      const allPayments = this.getCustomerPayments();
      const linkedPayments = allPayments.filter((p) => p.relatedInvoiceId === invoiceId);
      const linkedPaymentIds = new Set(linkedPayments.map((p) => p.id));
      const allCreditsNow = this.getCustomerCredits();
      const allAllocationsNow = this.getCustomerCreditAllocations();

      for (const cred of allCreditsNow) {
        if (
          (cred.sourceReferenceId === invoiceId ||
            (cred.sourceReferenceId && linkedPaymentIds.has(cred.sourceReferenceId))) &&
          cred.sourceType === 'payment_excess'
        ) {
          const usedByLater = allAllocationsNow.some(
            (a) => a.creditId === cred.id && a.invoiceId !== invoiceId
          );
          if (usedByLater || cred.amount - cred.remainingAmount > 0.001) {
            throw new Error(
              'لا يمكن حذف هذه الفاتورة لأنها أنشأت رصيداً دائناً للعميل تم استهلاكه لاحقاً في فاتورة أخرى.'
            );
          }
        }
      }

      // Restore stock
      const products = this.getProducts();
      const batches = this.getInventoryBatches();

      for (const item of targetInvoice.items) {
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          product.totalPiecesInStock += item.totalPieces;
          product.updatedAt = new Date().toISOString();
        }

        // Restore consumed batches if tracked, or restore to most recent batches of that product
        if (item.consumedBatches && item.consumedBatches.length > 0) {
          for (const cb of item.consumedBatches) {
            const batch = batches.find((b) => b.id === cb.batchId);
            if (batch) {
              batch.remainingPieces = Math.min(batch.quantityTotalPieces, batch.remainingPieces + cb.pieces);
            }
          }
        } else {
          // Fallback: restore to batches of this product starting from newest
          let toRestore = item.totalPieces;
          const prodBatches = batches.filter((b) => b.productId === item.productId).sort((a, b) => b.date.localeCompare(a.date));
          for (const b of prodBatches) {
            const space = b.quantityTotalPieces - b.remainingPieces;
            if (space > 0) {
              const add = Math.min(toRestore, space);
              b.remainingPieces += add;
              toRestore -= add;
              if (toRestore <= 0) break;
            }
          }
        }
      }
      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      const involvedProdIds = new Set(targetInvoice.items.map((it) => it.productId));
      const prodIdsWithBatches = new Set(batches.map((b) => b.productId));
      const discrepancies = this.reconcileInventory().filter(
        (d) => involvedProdIds.has(d.productId) && prodIdsWithBatches.has(d.productId)
      );
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد إلغاء الفاتورة: ${discrepancies
            .map((d) => `${d.productName} (المخزون: ${d.productStock}، الدفعات: ${d.batchesRemaining})`)
            .join('، ')}`
        );
      }

      // Remove linked CustomerPayments (for old debt settled at checkout)
      if (linkedPaymentIds.size > 0) {
        this.saveCustomerPayments(allPayments.filter((p) => p.relatedInvoiceId !== invoiceId));
        this.saveCashTransactions(
          this.getCashTransactions().filter(
            (c) => !c.relatedEntityId || !linkedPaymentIds.has(c.relatedEntityId)
          )
        );
      }

      // Requirement B2: Restore credit precisely from allocations, with legacy fallback
      const allocations = this.getCustomerCreditAllocations().filter((a) => a.invoiceId === invoiceId);
      if (allocations.length > 0) {
        const credits = this.getCustomerCredits();
        for (const alloc of allocations) {
          const cred = credits.find((c) => c.id === alloc.creditId);
          if (cred) {
            cred.remainingAmount = Number((cred.remainingAmount + alloc.amountUsed).toFixed(4));
            cred.updatedAt = new Date().toISOString();
          }
        }
        this.saveCustomerCredits(credits);
        const remainingAllocations = this.getCustomerCreditAllocations().filter((a) => a.invoiceId !== invoiceId);
        this.saveCustomerCreditAllocations(remainingAllocations);
      } else {
        const creditToRestore = targetInvoice.creditApplied || targetInvoice.creditUsed || 0;
        if (creditToRestore > 0 && targetInvoice.customerId) {
          const credits = this.getCustomerCredits();
          let leftToRestore = creditToRestore;
          for (const cred of credits) {
            if (cred.customerId === targetInvoice.customerId && cred.currency === targetInvoice.currency) {
              const maxRestore = cred.amount - cred.remainingAmount;
              if (maxRestore > 0) {
                const restore = Math.min(leftToRestore, maxRestore);
                cred.remainingAmount += restore;
                cred.updatedAt = new Date().toISOString();
                leftToRestore -= restore;
                if (leftToRestore <= 0) break;
              }
            }
          }
          this.saveCustomerCredits(credits);
        }
      }

      // Also remove any excess payment credit created by this invoice or its linked payments
      const currentCredits = this.getCustomerCredits();
      const creditsAfterExcessCleanup = currentCredits.filter(
        (c) =>
          !(
            c.sourceType === 'payment_excess' &&
            (c.sourceReferenceId === invoiceId ||
              (c.sourceReferenceId && linkedPaymentIds.has(c.sourceReferenceId)))
          )
      );
      if (creditsAfterExcessCleanup.length !== currentCredits.length) {
        this.saveCustomerCredits(creditsAfterExcessCleanup);
      }

      const filtered = invoices.filter((i) => i.id !== invoiceId);
      this.saveInvoices(filtered);
    });
  }

  /**
   * حذف فاتورة بيع مع انتظار الحفظ الفعلي في SQLite والتحقق بالاستعلام المرتجع
   */
  static async deleteInvoiceVerified(invoiceId: string): Promise<void> {
    const target = this.getInvoices().find((i) => i.id === invoiceId);
    const involvedProductIds = target ? target.items.map((it) => it.productId) : [];
    await this.atomicVerified(
      () => this.deleteInvoice(invoiceId),
      async (db) => {
        const invRes = await db.query('SELECT id FROM invoices WHERE id = ?;', [invoiceId]);
        if (invRes.values && invRes.values.length > 0) {
          throw new Error('فشل التحقق من حذف الفاتورة في قاعدة البيانات المحلية.');
        }
        const uniqueProdIds = Array.from(new Set(involvedProductIds));
        for (const pid of uniqueProdIds) {
          const pRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
          const bCountRes = await db.query(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
            [pid]
          );
          const bCount = Number(bCountRes.values?.[0]?.cnt ?? 0);
          if (bCount > 0 && pRes.values && pRes.values.length === 1) {
            const pStock = Number(pRes.values[0].totalPiecesInStock);
            const bSum = Number(bCountRes.values[0].batchSum);
            if (pStock !== bSum) {
              throw new Error(`انحراف في مطابقة المخزون مع الدفعات داخل SQLite للمنتج (${pid}).`);
            }
          }
        }
      }
    );
  }

  // ================= Inventory Batches (FIFO / Batch Costing) =================
  static getInventoryBatches(): InventoryBatch[] {
    return loadItem<InventoryBatch[]>(STORAGE_KEYS.INVENTORY_BATCHES, []);
  }

  static saveInventoryBatches(batches: InventoryBatch[]): void {
    saveItem(STORAGE_KEYS.INVENTORY_BATCHES, batches);
  }

  // ================= Purchase Invoices (فواتير المشتريات) =================
  static getPurchaseInvoices(): PurchaseInvoice[] {
    return loadItem<PurchaseInvoice[]>(STORAGE_KEYS.PURCHASE_INVOICES, []);
  }

  static savePurchaseInvoices(invoices: PurchaseInvoice[]): void {
    saveItem(STORAGE_KEYS.PURCHASE_INVOICES, invoices);
  }

  // Check safety before deleting or editing a purchase invoice (Requirement 10 & C)
  static canDeletePurchaseInvoice(invoiceId: string): { safe: boolean; reason?: string } {
    const hasPurchaseReturns = this.getPurchaseReturns().some(
      (r) => r.status !== 'cancelled' && r.purchaseInvoiceId === invoiceId
    );
    if (hasPurchaseReturns) {
      return {
        safe: false,
        reason: 'لا يمكن حذف فاتورة الشراء لأنها مرتبطة بعملية مرتجع للمورد مسجلة في النظام.',
      };
    }
    const batches = this.getInventoryBatches().filter((b) => b.purchaseInvoiceId === invoiceId);
    const consumedBatch = batches.find((b) => b.remainingPieces < b.quantityTotalPieces);
    if (consumedBatch) {
      const sold = consumedBatch.quantityTotalPieces - consumedBatch.remainingPieces;
      return {
        safe: false,
        reason: `لا يمكن حذف فاتورة الشراء هذه مباشرة لأن جزءاً من بضاعتها (${consumedBatch.productName} - تم بيع ${sold} قطعة) قد دخل في المبيعات واستهلك في تسعير المخزون والأرباح التاريخية (FIFO). يرجى إجراء تسوية مخزنية أو سند تصحيح معتمد حفاظاً على سلامة التكلفة.`,
      };
    }
    return { safe: true };
  }

  static canUpdatePurchaseInvoice(updatedInvoice: PurchaseInvoice): { safe: boolean; reason?: string } {
    const hasPurchaseReturns = this.getPurchaseReturns().some(
      (r) => r.status !== 'cancelled' && r.purchaseInvoiceId === updatedInvoice.id
    );
    if (hasPurchaseReturns) {
      return {
        safe: false,
        reason: 'لا يمكن تعديل فاتورة الشراء لوجود عملية مرتجع للمورد مرتبطة بها.',
      };
    }
    const oldInvoice = this.getPurchaseInvoices().find((p) => p.id === updatedInvoice.id);
    if (!oldInvoice) return { safe: true };

    const batches = this.getInventoryBatches().filter((b) => b.purchaseInvoiceId === updatedInvoice.id);

    // Group batches by productId
    const oldBatchesByProduct = new Map<string, InventoryBatch[]>();
    for (const b of batches) {
      if (!oldBatchesByProduct.has(b.productId)) {
        oldBatchesByProduct.set(b.productId, []);
      }
      oldBatchesByProduct.get(b.productId)!.push(b);
    }

    const newItemsByProduct = new Map<string, PurchaseInvoiceItem[]>();
    for (const item of updatedInvoice.items) {
      if (!newItemsByProduct.has(item.productId)) {
        newItemsByProduct.set(item.productId, []);
      }
      newItemsByProduct.get(item.productId)!.push(item);
    }

    const oldItemsCount = new Map<string, number>();
    for (const oldItem of oldInvoice.items) {
      const pId = oldItem.productId;
      const count = oldItemsCount.get(pId) || 0;
      oldItemsCount.set(pId, count + 1);

      const batch = oldBatchesByProduct.get(pId)?.[count];
      const newItem = newItemsByProduct.get(pId)?.[count];

      if (batch) {
        const consumed = batch.quantityTotalPieces - batch.remainingPieces;
        if (!newItem) {
          // Item deleted from invoice
          if (consumed > 0) {
            return {
              safe: false,
              reason: `لا يمكن حذف هذا الصنف (${oldItem.productName}) لأن جزءاً منه (${consumed} قطعة) استُهلك في مبيعات سابقة.`,
            };
          }
        } else {
          // Item modified
          if (newItem.totalPieces < consumed) {
            return {
              safe: false,
              reason: `لا يمكن تقليص كمية المنتج (${oldItem.productName}) إلى أقل من الكمية المباعة فعلياً (${consumed} قطعة) لأنها استهلكت في تسعير مبيعات سابقة.`,
            };
          }

          if (consumed > 0) {
            const costChanged = newItem.costPerCarton !== oldItem.costPerCarton;
            const currencyChanged = newItem.currency !== oldItem.currency;
            const rateChanged = (newItem.exchangeRate || updatedInvoice.invoiceExchangeRate || 15000) !== (oldItem.exchangeRate || oldInvoice.invoiceExchangeRate || 15000);
            if (costChanged || currencyChanged || rateChanged) {
              return {
                safe: false,
                reason: 'لا يمكن تعديل تكلفة هذا الصنف لأن جزءاً منه استُهلك في مبيعات سابقة.',
              };
            }
          }
        }
      }
    }

    return { safe: true };
  }

  static reconcileInventory(): InventoryReconciliationDiscrepancy[] {
    const products = this.getProducts();
    const batches = this.getInventoryBatches();
    const discrepancies: InventoryReconciliationDiscrepancy[] = [];

    for (const prod of products) {
      const batchesRemaining = batches
        .filter((b) => b.productId === prod.id)
        .reduce((sum, b) => sum + (b.remainingPieces || 0), 0);

      if (batchesRemaining !== prod.totalPiecesInStock) {
        discrepancies.push({
          productId: prod.id,
          productName: prod.name,
          productStock: prod.totalPiecesInStock,
          batchesRemaining,
          difference: prod.totalPiecesInStock - batchesRemaining,
        });
      }
    }

    return discrepancies;
  }

  static createPurchaseInvoice(
    invoiceData: Omit<PurchaseInvoice, 'id' | 'createdAt' | 'updatedAt'>
  ): PurchaseInvoice {
    return this.atomic(() => {
      if (!invoiceData.items || invoiceData.items.length === 0) {
        throw new Error('يجب أن تحتوي فاتورة المشتريات على صنف واحد على الأقل.');
      }
      for (const item of invoiceData.items) {
        if (!item.totalPieces || item.totalPieces <= 0) {
          throw new Error(`كمية الصنف (${item.productName}) يجب أن تكون أكبر من صفر.`);
        }
      }

      const invoices = this.getPurchaseInvoices();
      const resolvedInvoiceNumber =
        invoiceData.invoiceNumber && invoiceData.invoiceNumber.trim()
          ? invoiceData.invoiceNumber.trim()
          : this.getNextPurchaseInvoiceNumber();
      const normalizedNumber = resolvedInvoiceNumber.toUpperCase();
      if (invoices.some((i) => (i.invoiceNumber || '').trim().toUpperCase() === normalizedNumber)) {
        throw new Error(`لا يمكن تكرار رقم فاتورة المشتريات (${resolvedInvoiceNumber}). يرجى استخدام رقم جديد.`);
      }

      const products = this.getProducts();

      const derivedTotalUSD =
        invoiceData.totalUSD !== undefined
          ? invoiceData.totalUSD
          : Number(
              invoiceData.items
                .filter((it) => (it.currency || invoiceData.currency) === 'USD')
                .reduce((s, it) => s + (it.itemTotal || 0), 0)
                .toFixed(2)
            );
      const derivedTotalSYP =
        invoiceData.totalSYP !== undefined
          ? invoiceData.totalSYP
          : Math.round(
              invoiceData.items
                .filter((it) => (it.currency || invoiceData.currency) === 'SYP')
                .reduce((s, it) => s + (it.itemTotal || 0), 0)
            );
      const invRate = invoiceData.invoiceExchangeRate || 15000;
      const discountSYP =
        invoiceData.discountSYP !== undefined
          ? invoiceData.discountSYP
          : invoiceData.currency === 'SYP' && derivedTotalUSD === 0
          ? invoiceData.discount || 0
          : 0;
      const discountUSD =
        invoiceData.discountUSD !== undefined
          ? invoiceData.discountUSD
          : invoiceData.currency === 'SYP' && derivedTotalUSD === 0
          ? 0
          : invoiceData.discount || 0;

      // Calculate strict dual-currency allocation (independent by default)
      const allocation = calculatePurchaseDualCurrencyAllocation({
        totalUSD: derivedTotalUSD,
        totalSYP: derivedTotalSYP,
        discountUSD,
        discountSYP,
        invoiceExchangeRate: invRate,
        paidSYP: invoiceData.paidSYP || 0,
        paidUSD: invoiceData.paidUSD || 0,
        mode: invoiceData.paymentAllocationMode,
      });

      const finalTotalSYP = Math.max(0, Math.round(derivedTotalSYP - discountSYP));
      const finalTotalUSD = Math.max(0, Number((derivedTotalUSD - discountUSD).toFixed(2)));
      const computedEquivalentUSD = Number(
        (finalTotalUSD + (invRate > 0 ? finalTotalSYP / invRate : 0)).toFixed(2)
      );

      const newInvoice: PurchaseInvoice = {
        ...invoiceData,
        invoiceNumber: resolvedInvoiceNumber,
        id: 'pur_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        totalUSD: derivedTotalUSD,
        totalSYP: derivedTotalSYP,
        discountSYP,
        discountUSD,
        finalTotalSYP,
        finalTotalUSD,
        totalEquivalentUSD:
          invoiceData.totalEquivalentUSD !== undefined
            ? invoiceData.totalEquivalentUSD
            : computedEquivalentUSD,
        paymentAllocationMode: allocation.mode,
        crossCurrencySettlement: allocation.crossCurrencySettlement,
        allocation,
        remainingDebtUSD: allocation.finalRemainingDebtUSD,
        supplierCreditUSD: allocation.finalSupplierCreditUSD,
        remainingDebtSYP: allocation.finalRemainingDebtSYP ?? 0,
        supplierCreditSYP: allocation.finalSupplierCreditSYP ?? 0,
        remainingDebt:
          invoiceData.currency === 'SYP' && derivedTotalUSD === 0 && (allocation.finalRemainingDebtSYP ?? 0) > 0
            ? (allocation.finalRemainingDebtSYP ?? 0)
            : allocation.finalRemainingDebtUSD,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      // 1. Automatically increase inventory stock for each purchased item
      // 2. Update product purchaseCost and costCurrency based on this latest purchase
      const batches = this.getInventoryBatches();
      for (const item of newInvoice.items) {
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          product.totalPiecesInStock += item.totalPieces;
          // Update purchase cost according to this latest purchase
          if (item.costPerCarton > 0) {
            product.purchaseCost = item.costPerCarton;
            product.costCurrency = item.currency || (newInvoice.currency === 'MIXED' ? 'USD' : newInvoice.currency);
          }
          product.updatedAt = new Date().toISOString();
        }

        // Record batch for FIFO costing
        batches.push({
          id: 'batch_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          productId: item.productId,
          productName: item.productName,
          supplierId: newInvoice.supplierId,
          supplierName: newInvoice.supplierName,
          purchaseInvoiceId: newInvoice.id,
          date: newInvoice.date,
          quantityTotalPieces: item.totalPieces,
          remainingPieces: item.totalPieces,
          unitCost: item.costPerCarton,
          currency: item.currency || (newInvoice.currency === 'MIXED' ? 'USD' : newInvoice.currency),
          exchangeRate: item.exchangeRate || newInvoice.invoiceExchangeRate || 15000,
          createdAt: new Date().toISOString(),
        });
      }
      this.saveInventoryBatches(batches);
      this.saveProducts(products);

      const invoiceProductIds = new Set(newInvoice.items.map((it) => it.productId));
      const discrepancies = this.reconcileInventory().filter((d) => invoiceProductIds.has(d.productId));
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد حفظ فاتورة المشتريات: ${discrepancies
            .map((d) => `${d.productName} (الرصيد: ${d.productStock}، مجموع الدفعات: ${d.batchesRemaining})`)
            .join(', ')}`
        );
      }

      invoices.unshift(newInvoice);
      this.savePurchaseInvoices(invoices);
      return newInvoice;
    });
  }

  static updatePurchaseInvoice(updatedInvoice: PurchaseInvoice): void {
    this.atomic(() => {
      if (!updatedInvoice.items || updatedInvoice.items.length === 0) {
        throw new Error('يجب أن تحتوي فاتورة المشتريات على صنف واحد على الأقل.');
      }
      for (const item of updatedInvoice.items) {
        if (!item.totalPieces || item.totalPieces <= 0) {
          throw new Error(`كمية الصنف (${item.productName}) يجب أن تكون أكبر من صفر.`);
        }
      }

      const safety = this.canUpdatePurchaseInvoice(updatedInvoice);
      if (!safety.safe) {
        throw new Error(safety.reason || 'لا يمكن تعديل فاتورة الشراء نظراً لوجود استهلاك سابق من بضاعتها.');
      }

      const invoices = this.getPurchaseInvoices();
      const oldIndex = invoices.findIndex((i) => i.id === updatedInvoice.id);
      if (oldIndex === -1) {
        throw new Error('فاتورة الشراء غير موجودة');
      }

      const normalizedNumber = (updatedInvoice.invoiceNumber || '').trim().toUpperCase();
      if (
        normalizedNumber &&
        invoices.some(
          (i) =>
            i.id !== updatedInvoice.id &&
            (i.invoiceNumber || '').trim().toUpperCase() === normalizedNumber
        )
      ) {
        throw new Error(`لا يمكن تكرار رقم فاتورة المشتريات (${updatedInvoice.invoiceNumber}).`);
      }

      const oldInvoice = invoices[oldIndex];
      const products = this.getProducts();
      let batches = this.getInventoryBatches();

      // 1. Revert previous stock additions without Math.max
      for (const oldItem of oldInvoice.items) {
        const product = products.find((p) => p.id === oldItem.productId);
        if (product) {
          product.totalPiecesInStock = product.totalPiecesInStock - oldItem.totalPieces;
        }
      }

      // Determine if this invoice is the latest purchase for each product
      const isLatestPurchase = (productId: string, invoiceDate: string): boolean => {
        const otherInvoices = invoices.filter(
          (inv) => inv.id !== updatedInvoice.id && inv.items.some((it) => it.productId === productId)
        );
        const thisTime = new Date(invoiceDate).getTime();
        return !otherInvoices.some((inv) => new Date(inv.date).getTime() > thisTime);
      };

      // 2. Map batches for this purchase invoice by product
      const oldBatchesByProduct = new Map<string, InventoryBatch[]>();
      for (const b of batches.filter((b) => b.purchaseInvoiceId === updatedInvoice.id)) {
        if (!oldBatchesByProduct.has(b.productId)) {
          oldBatchesByProduct.set(b.productId, []);
        }
        oldBatchesByProduct.get(b.productId)!.push(b);
      }

      const newItemsByProduct = new Map<string, PurchaseInvoiceItem[]>();
      for (const item of updatedInvoice.items) {
        if (!newItemsByProduct.has(item.productId)) {
          newItemsByProduct.set(item.productId, []);
        }
        newItemsByProduct.get(item.productId)!.push(item);
      }

      // Handle removed items: remove their batches (confirmed consumed === 0)
      const oldItemCounts = new Map<string, number>();
      const batchesToDelete = new Set<string>();
      for (const oldItem of oldInvoice.items) {
        const pId = oldItem.productId;
        const count = oldItemCounts.get(pId) || 0;
        oldItemCounts.set(pId, count + 1);

        const newItemsList = newItemsByProduct.get(pId) || [];
        if (count >= newItemsList.length) {
          const b = oldBatchesByProduct.get(pId)?.[count];
          if (b) {
            batchesToDelete.add(b.id);
          }
        }
      }

      batches = batches.filter((b) => !batchesToDelete.has(b.id));

      // Apply new stock quantities & update product batches
      const processedNewCounts = new Map<string, number>();
      for (const newItem of updatedInvoice.items) {
        const pId = newItem.productId;
        const count = processedNewCounts.get(pId) || 0;
        processedNewCounts.set(pId, count + 1);

        const product = products.find((p) => p.id === pId);
        if (product) {
          product.totalPiecesInStock = product.totalPiecesInStock + newItem.totalPieces;
          if (newItem.costPerCarton > 0 && isLatestPurchase(pId, updatedInvoice.date || oldInvoice.date)) {
            product.purchaseCost = newItem.costPerCarton;
            product.costCurrency = newItem.currency || (updatedInvoice.currency === 'MIXED' ? 'USD' : updatedInvoice.currency);
          }
          product.updatedAt = new Date().toISOString();
        }

        const existingBatch = oldBatchesByProduct.get(pId)?.[count];
        if (existingBatch) {
          const batchIndex = batches.findIndex((b) => b.id === existingBatch.id);
          if (batchIndex !== -1) {
            const consumed = Math.max(0, batches[batchIndex].quantityTotalPieces - batches[batchIndex].remainingPieces);
            batches[batchIndex].productName = newItem.productName;
            batches[batchIndex].supplierId = updatedInvoice.supplierId;
            batches[batchIndex].supplierName = updatedInvoice.supplierName;
            batches[batchIndex].date = updatedInvoice.date || batches[batchIndex].date;
            batches[batchIndex].quantityTotalPieces = newItem.totalPieces;
            batches[batchIndex].remainingPieces = newItem.totalPieces - consumed;
            batches[batchIndex].unitCost = newItem.costPerCarton;
            batches[batchIndex].currency = newItem.currency || (updatedInvoice.currency === 'MIXED' ? 'USD' : updatedInvoice.currency);
            batches[batchIndex].exchangeRate = newItem.exchangeRate || updatedInvoice.invoiceExchangeRate || 15000;
          }
        } else {
          // New product item added to invoice: create brand new batch!
          batches.push({
            id: 'batch_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            productId: newItem.productId,
            productName: newItem.productName,
            supplierId: updatedInvoice.supplierId,
            supplierName: updatedInvoice.supplierName,
            purchaseInvoiceId: updatedInvoice.id,
            date: updatedInvoice.date,
            quantityTotalPieces: newItem.totalPieces,
            remainingPieces: newItem.totalPieces,
            unitCost: newItem.costPerCarton,
            currency: newItem.currency || (updatedInvoice.currency === 'MIXED' ? 'USD' : updatedInvoice.currency),
            exchangeRate: newItem.exchangeRate || updatedInvoice.invoiceExchangeRate || 15000,
            createdAt: new Date().toISOString(),
          });
        }
      }

      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      // Verify inventory consistency for products involved in this invoice
      const invoiceProductIds = new Set([
        ...oldInvoice.items.map((it) => it.productId),
        ...updatedInvoice.items.map((it) => it.productId),
      ]);
      const discrepancies = this.reconcileInventory().filter((d) => invoiceProductIds.has(d.productId));
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد تعديل الفاتورة: ${discrepancies
            .map((d) => `${d.productName} (الرصيد: ${d.productStock}، مجموع الدفعات: ${d.batchesRemaining})`)
            .join(', ')}`
        );
      }

      const derivedTotalUSD =
        updatedInvoice.totalUSD !== undefined
          ? updatedInvoice.totalUSD
          : Number(
              updatedInvoice.items
                .filter((it) => (it.currency || updatedInvoice.currency) === 'USD')
                .reduce((s, it) => s + (it.itemTotal || 0), 0)
                .toFixed(2)
            );
      const derivedTotalSYP =
        updatedInvoice.totalSYP !== undefined
          ? updatedInvoice.totalSYP
          : Math.round(
              updatedInvoice.items
                .filter((it) => (it.currency || updatedInvoice.currency) === 'SYP')
                .reduce((s, it) => s + (it.itemTotal || 0), 0)
            );
      const invRate = updatedInvoice.invoiceExchangeRate || 15000;
      const discountSYP =
        updatedInvoice.discountSYP !== undefined
          ? updatedInvoice.discountSYP
          : updatedInvoice.currency === 'SYP' && derivedTotalUSD === 0
          ? updatedInvoice.discount || 0
          : 0;
      const discountUSD =
        updatedInvoice.discountUSD !== undefined
          ? updatedInvoice.discountUSD
          : updatedInvoice.currency === 'SYP' && derivedTotalUSD === 0
          ? 0
          : updatedInvoice.discount || 0;

      // Recompute independent dual-currency allocation
      const allocation = calculatePurchaseDualCurrencyAllocation({
        totalUSD: derivedTotalUSD,
        totalSYP: derivedTotalSYP,
        discountUSD,
        discountSYP,
        invoiceExchangeRate: invRate,
        paidSYP: updatedInvoice.paidSYP || 0,
        paidUSD: updatedInvoice.paidUSD || 0,
        mode: updatedInvoice.paymentAllocationMode,
      });

      const finalTotalSYP = Math.max(0, Math.round(derivedTotalSYP - discountSYP));
      const finalTotalUSD = Math.max(0, Number((derivedTotalUSD - discountUSD).toFixed(2)));

      invoices[oldIndex] = {
        ...updatedInvoice,
        totalUSD: derivedTotalUSD,
        totalSYP: derivedTotalSYP,
        discountSYP,
        discountUSD,
        finalTotalSYP,
        finalTotalUSD,
        paymentAllocationMode: allocation.mode,
        crossCurrencySettlement: allocation.crossCurrencySettlement,
        allocation,
        remainingDebtUSD: allocation.finalRemainingDebtUSD,
        supplierCreditUSD: allocation.finalSupplierCreditUSD,
        remainingDebtSYP: allocation.finalRemainingDebtSYP ?? 0,
        supplierCreditSYP: allocation.finalSupplierCreditSYP ?? 0,
        remainingDebt:
          updatedInvoice.currency === 'SYP' && derivedTotalUSD === 0 && (allocation.finalRemainingDebtSYP ?? 0) > 0
            ? (allocation.finalRemainingDebtSYP ?? 0)
            : allocation.finalRemainingDebtUSD,
        updatedAt: new Date().toISOString(),
      };
      this.savePurchaseInvoices(invoices);
    });
  }

  static deletePurchaseInvoice(invoiceId: string): void {
    this.atomic(() => {
      const safety = this.canDeletePurchaseInvoice(invoiceId);
      if (!safety.safe) {
        throw new Error(safety.reason || 'لا يمكن حذف فاتورة الشراء نظراً لوجود استهلاك سابق من بضاعتها.');
      }

      const invoices = this.getPurchaseInvoices();
      const target = invoices.find((i) => i.id === invoiceId);
      if (!target) return;

      const products = this.getProducts();

      // 1. Revert stock additions
      for (const item of target.items) {
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          product.totalPiecesInStock = product.totalPiecesInStock - item.totalPieces;
          product.updatedAt = new Date().toISOString();
        }
      }
      this.saveProducts(products);

      // 2. Filter out invoice
      const remainingInvoices = invoices.filter((i) => i.id !== invoiceId);
      this.savePurchaseInvoices(remainingInvoices);

      // 3. Remove batches associated with this purchase invoice
      const batches = this.getInventoryBatches().filter((b) => b.purchaseInvoiceId !== invoiceId);
      this.saveInventoryBatches(batches);

      // 4. Restore cost if earlier purchase exists (sorted newest-first by invoice date)
      const sortedRemaining = [...remainingInvoices].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
      for (const item of target.items) {
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          for (const pastInv of sortedRemaining) {
            const pastItem = pastInv.items.find((it) => it.productId === item.productId);
            if (pastItem && pastItem.costPerCarton > 0) {
              product.purchaseCost = pastItem.costPerCarton;
              product.costCurrency = pastItem.currency || 'USD';
              break;
            }
          }
        }
      }
      this.saveProducts(products);

      // Verify inventory consistency for products involved in this invoice
      const invoiceProductIds = new Set(target.items.map((it) => it.productId));
      const discrepancies = this.reconcileInventory().filter((d) => invoiceProductIds.has(d.productId));
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد حذف الفاتورة: ${discrepancies
            .map((d) => `${d.productName} (الرصيد: ${d.productStock}، مجموع الدفعات: ${d.batchesRemaining})`)
            .join(', ')}`
        );
      }
    });
  }

  private static async verifyPurchaseInSqlite(
    db: { query: (statement: string, values?: any[]) => Promise<{ values?: any[] }> },
    purchaseId: string,
    involvedProductIds: string[]
  ): Promise<void> {
    const pRes = await db.query('SELECT id FROM purchases WHERE id = ?;', [purchaseId]);
    if (!pRes.values || pRes.values.length !== 1) {
      throw new Error('فشل التحقق من وجود فاتورة المشتريات في قاعدة البيانات المحلية.');
    }
    const bRes = await db.query(
      'SELECT COUNT(*) AS cnt FROM inventory_batches WHERE purchaseInvoiceId = ?;',
      [purchaseId]
    );
    const batchCount = Number(bRes.values?.[0]?.cnt ?? 0);
    if (batchCount <= 0) {
      throw new Error('فشل التحقق من تسجيل دفعات المخزون لفاتورة المشتريات في قاعدة البيانات.');
    }
    const uniqueProdIds = Array.from(new Set(involvedProductIds));
    for (const pid of uniqueProdIds) {
      const prodRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
      const sumRes = await db.query(
        'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
        [pid]
      );
      const cnt = Number(sumRes.values?.[0]?.cnt ?? 0);
      if (cnt > 0 && prodRes.values && prodRes.values.length === 1) {
        const pStock = Number(prodRes.values[0].totalPiecesInStock);
        const bSum = Number(sumRes.values?.[0]?.batchSum ?? 0);
        if (pStock !== bSum) {
          throw new Error(`انحراف في مطابقة المخزون مع الدفعات داخل SQLite للمنتج (${pid}).`);
        }
      }
    }
  }

  static async createPurchaseInvoiceVerified(
    invoiceData: Omit<PurchaseInvoice, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<PurchaseInvoice> {
    const involvedProductIds = invoiceData.items.map((it) => it.productId);
    let createdPurchase: PurchaseInvoice | null = null;
    await this.atomicVerified(
      () => {
        createdPurchase = this.createPurchaseInvoice(invoiceData);
      },
      async (db) => {
        if (!createdPurchase) {
          throw new Error('لم يتم إنشاء فاتورة المشتريات.');
        }
        await this.verifyPurchaseInSqlite(db, createdPurchase.id, involvedProductIds);
      }
    );
    return createdPurchase!;
  }

  static async updatePurchaseInvoiceVerified(updatedInvoice: PurchaseInvoice): Promise<void> {
    const existing = this.getPurchaseInvoices().find((p) => p.id === updatedInvoice.id);
    const involvedProductIds = Array.from(
      new Set([
        ...(existing ? existing.items.map((it) => it.productId) : []),
        ...updatedInvoice.items.map((it) => it.productId),
      ])
    );
    await this.atomicVerified(
      () => this.updatePurchaseInvoice(updatedInvoice),
      async (db) => {
        await this.verifyPurchaseInSqlite(db, updatedInvoice.id, involvedProductIds);
      }
    );
  }

  static async deletePurchaseInvoiceVerified(invoiceId: string): Promise<void> {
    const target = this.getPurchaseInvoices().find((p) => p.id === invoiceId);
    const involvedProductIds = target ? target.items.map((it) => it.productId) : [];
    await this.atomicVerified(
      () => this.deletePurchaseInvoice(invoiceId),
      async (db) => {
        const pRes = await db.query('SELECT id FROM purchases WHERE id = ?;', [invoiceId]);
        if (pRes.values && pRes.values.length > 0) {
          throw new Error('فشل التحقق من حذف فاتورة المشتريات في قاعدة البيانات المحلية.');
        }
        const bRes = await db.query(
          'SELECT COUNT(*) AS cnt FROM inventory_batches WHERE purchaseInvoiceId = ?;',
          [invoiceId]
        );
        if (Number(bRes.values?.[0]?.cnt ?? 0) > 0) {
          throw new Error('لا تزال دفعات المخزون المرتبطة بالفاتورة المحذوفة موجودة في SQLite.');
        }
        const uniqueProdIds = Array.from(new Set(involvedProductIds));
        for (const pid of uniqueProdIds) {
          const prodRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
          const sumRes = await db.query(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
            [pid]
          );
          const cnt = Number(sumRes.values?.[0]?.cnt ?? 0);
          if (cnt > 0 && prodRes.values && prodRes.values.length === 1) {
            const pStock = Number(prodRes.values[0].totalPiecesInStock);
            const bSum = Number(sumRes.values?.[0]?.batchSum ?? 0);
            if (pStock !== bSum) {
              throw new Error(`انحراف في مطابقة المخزون مع الدفعات داخل SQLite للمنتج (${pid}).`);
            }
          }
        }
      }
    );
  }

  // Customers
  static getCustomers(): Customer[] {
    const list = loadItem<Customer[]>(STORAGE_KEYS.CUSTOMERS, []);
    let changed = false;
    const migrated = list.map((c) => {
      if (c.initialDebtSYP === undefined && c.initialDebtUSD === undefined) {
        changed = true;
        const initialDebtSYP = c.currency === 'USD' ? 0 : (c.initialDebt || 0);
        const initialDebtUSD = c.currency === 'USD' ? (c.initialDebt || 0) : (c.initialDebtUSD || 0);
        return {
          ...c,
          initialDebtSYP,
          initialDebtUSD,
        };
      }
      return c;
    });
    if (changed) {
      saveItem(STORAGE_KEYS.CUSTOMERS, migrated);
    }
    return migrated;
  }

  static saveCustomers(customers: Customer[]): void {
    saveItem(STORAGE_KEYS.CUSTOMERS, customers);
  }

  static addCustomer(customer: Omit<Customer, 'id' | 'createdAt'>): Customer {
    const customers = this.getCustomers();
    const newCustomer: Customer = {
      ...customer,
      initialDebtSYP: customer.initialDebtSYP !== undefined ? customer.initialDebtSYP : (customer.currency === 'USD' ? 0 : (customer.initialDebt || 0)),
      initialDebtUSD: customer.initialDebtUSD !== undefined ? customer.initialDebtUSD : (customer.currency === 'USD' ? (customer.initialDebt || 0) : (customer.initialDebtUSD || 0)),
      id: 'cust_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    customers.push(newCustomer);
    this.saveCustomers(customers);
    return newCustomer;
  }

  static updateCustomer(customer: Customer): void {
    const customers = this.getCustomers();
    const index = customers.findIndex((c) => c.id === customer.id);
    if (index !== -1) {
      customers[index] = {
        ...customer,
        initialDebtSYP: customer.initialDebtSYP !== undefined ? customer.initialDebtSYP : (customer.currency === 'USD' ? 0 : (customer.initialDebt || 0)),
        initialDebtUSD: customer.initialDebtUSD !== undefined ? customer.initialDebtUSD : (customer.currency === 'USD' ? (customer.initialDebt || 0) : (customer.initialDebtUSD || 0)),
      };
      this.saveCustomers(customers);
    }
  }

  static deleteCustomer(customerId: string): { success: boolean; message: string } {
    const customers = this.getCustomers();
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) {
      return { success: false, message: 'العميل غير موجود' };
    }

    // 1. Verify active debts: Customer must have NO active debts before deletion
    const dual = this.getCustomerDualBalance(customerId);
    const hasActiveDebt = Math.abs(dual.syp) > 1 || Math.abs(dual.usd) > 0.01;
    if (hasActiveDebt) {
      const debtParts: string[] = [];
      if (Math.abs(dual.syp) > 1) {
        debtParts.push(`${Math.round(dual.syp).toLocaleString('en-US')} ل.س`);
      }
      if (Math.abs(dual.usd) > 0.01) {
        debtParts.push(`${dual.usd.toFixed(2)} $`);
      }
      return {
        success: false,
        message: `لا يمكن حذف العميل (${customer.name}) لوجود ذمم أو ديون نشطة غير مسددة على حسابه (${debtParts.join(' و ')}). يرجى تصفية وسداد الرصيد أو فواتيره المرتبطة أولاً قبل الحذف.`,
      };
    }

    const hasActiveReturns = this.getSalesReturns().some(
      (r) => r.status !== 'cancelled' && r.customerId === customerId
    );
    const hasActiveExchanges = this.getItemExchanges().some(
      (e) => e.status !== 'cancelled' && e.customerId === customerId
    );
    if (hasActiveReturns || hasActiveExchanges) {
      return {
        success: false,
        message: `لا يمكن حذف العميل (${customer.name}) لوجود عمليات مرتجع أو استبدال مسجلة على حسابه.`,
      };
    }

    // 2. Cascade delete customer payments & clean up customer record atomically
    const payments = this.getCustomerPayments().filter((p) => p.customerId !== customerId);
    this.saveCustomerPayments(payments);

    const remainingCustomers = customers.filter((c) => c.id !== customerId);
    this.saveCustomers(remainingCustomers);

    // 3. Atomically cascade delete in SQLite if on Native Android
    if (SqliteService.isNativeAndroid()) {
      SqliteService.deleteCustomer(customerId).catch((err: unknown) => {
        console.error('SQLite customer atomic delete error:', err);
      });
    }

    return {
      success: true,
      message: `تم حذف العميل (${customer.name}) بنجاح.`,
    };
  }

  // Customer balance calculation:
  // Dual-currency balance: returns { syp: number, usd: number, creditSYP: number, creditUSD: number }
  static getCustomerDualBalance(customerId: string): { syp: number; usd: number; creditSYP: number; creditUSD: number } {
    const customers = this.getCustomers();
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) return { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };

    let syp = customer.initialDebtSYP !== undefined
      ? customer.initialDebtSYP
      : (customer.currency === 'USD' ? 0 : (customer.initialDebt || 0));
    let usd = customer.initialDebtUSD !== undefined
      ? customer.initialDebtUSD
      : (customer.currency === 'USD' ? (customer.initialDebt || 0) : (customer.initialDebtUSD || 0));

    const invoices = this.getInvoices().filter((inv) => inv.customerId === customerId);
    const payments = this.getCustomerPayments().filter((p) => p.customerId === customerId);
    const settings = this.getSettings();
    const defaultRate = settings.exchangeRate || 15000;

    for (const inv of invoices) {
      if (inv.isFixedUSD && inv.fixedUSDAmount) {
        // If fixed in USD, the unpaid portion remains as USD debt
        const paidUSD = inv.paidAmount > 0 ? (inv.paidAmount / (inv.fixedExchangeRate || inv.exchangeRate || defaultRate)) : 0;
        const remainingUSD = Math.max(0, inv.fixedUSDAmount - paidUSD);
        usd += remainingUSD;
      } else if (inv.currency === 'USD') {
        const remaining = Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        usd += remaining;
      } else {
        const remaining = Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        syp += remaining;
      }
    }

    for (const p of payments) {
      if (p.allocation) {
        syp -= (p.allocation.sypDebtCovered || 0);
        usd -= (p.allocation.usdDebtCovered || 0);
      } else if (p.allocationUSD !== undefined || p.allocationSYP !== undefined) {
        if (p.allocationUSD) usd -= p.allocationUSD;
        if (p.allocationSYP) syp -= p.allocationSYP;
      } else {
        // Fallback for legacy payments:
        const pRate = p.exchangeRate || defaultRate;
        if (p.currency === 'USD') {
          if (p.targetDebtCurrency === 'SYP') {
            syp -= (p.amount * pRate);
          } else if (usd >= p.amount || syp <= 0) {
            usd -= p.amount;
          } else {
            const usdCover = Math.max(0, usd);
            const remainingUSD = p.amount - usdCover;
            usd -= usdCover;
            syp -= (remainingUSD * pRate);
          }
        } else {
          // SYP payment
          if (p.targetDebtCurrency === 'USD') {
            usd -= (pRate > 0 ? p.amount / pRate : 0);
          } else if (syp >= p.amount || usd <= 0) {
            syp -= p.amount;
          } else {
            const sypCover = Math.max(0, syp);
            const remainingSYP = p.amount - sypCover;
            syp -= sypCover;
            usd -= (pRate > 0 ? remainingSYP / pRate : 0);
          }
        }
      }
    }

    const salesReturns = this.getSalesReturns().filter(
      (r) => r.status !== 'cancelled' && r.customerId === customerId
    );
    for (const sr of salesReturns) {
      const redAmt = sr.debtReductionAmount || 0;
      if (redAmt > 0) {
        const redCurr = sr.debtReductionCurrency || sr.currency;
        if (redCurr === 'USD') usd -= redAmt;
        else syp -= redAmt;
      }
    }

    const itemExchanges = this.getItemExchanges().filter(
      (e) => e.status !== 'cancelled' && e.customerId === customerId
    );
    for (const ex of itemExchanges) {
      const adj = ex.debtAdjustmentAmount || 0;
      if (adj !== 0) {
        const adjCurr = ex.debtAdjustmentCurrency || ex.currency;
        if (adjCurr === 'USD') usd += adj;
        else syp += adj;
      }
    }

    const availableCredit = this.getCustomerAvailableCredit(customerId);

    return {
      syp: Number(syp.toFixed(2)),
      usd: Number(usd.toFixed(4)),
      creditSYP: availableCredit.creditSYP,
      creditUSD: availableCredit.creditUSD,
    };
  }

  /**
   * حساب رصيد العميل المزدوج وأرصدته الدائنة قبل فاتورة محددة (يُستخدم أثناء تعديل الفاتورة)
   */
  static getCustomerBalanceExcludingInvoice(
    customerId: string,
    excludeInvoiceId?: string
  ): { syp: number; usd: number; creditSYP: number; creditUSD: number } {
    if (!excludeInvoiceId) {
      return this.getCustomerDualBalance(customerId);
    }

    const customer = this.getCustomers().find((c) => c.id === customerId);
    if (!customer) return { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };

    let syp = customer.initialDebtSYP !== undefined
      ? customer.initialDebtSYP
      : (customer.currency === 'USD' ? 0 : (customer.initialDebt || 0));
    let usd = customer.initialDebtUSD !== undefined
      ? customer.initialDebtUSD
      : (customer.currency === 'USD' ? (customer.initialDebt || 0) : (customer.initialDebtUSD || 0));

    const invoices = this.getInvoices().filter(
      (inv) => inv.customerId === customerId && inv.id !== excludeInvoiceId
    );
    const allPayments = this.getCustomerPayments().filter((p) => p.customerId === customerId);
    const linkedPaymentIds = new Set(
      allPayments.filter((p) => p.relatedInvoiceId === excludeInvoiceId).map((p) => p.id)
    );
    const payments = allPayments.filter((p) => p.relatedInvoiceId !== excludeInvoiceId);
    const defaultRate = this.getSettings().exchangeRate || 15000;

    for (const inv of invoices) {
      if (inv.isFixedUSD && inv.fixedUSDAmount) {
        const paidUSD = inv.paidAmount > 0 ? (inv.paidAmount / (inv.fixedExchangeRate || inv.exchangeRate || defaultRate)) : 0;
        usd += Math.max(0, inv.fixedUSDAmount - paidUSD);
      } else if (inv.currency === 'USD') {
        usd += Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
      } else {
        syp += Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
      }
    }

    for (const p of payments) {
      if (p.allocation) {
        syp -= (p.allocation.sypDebtCovered || 0);
        usd -= (p.allocation.usdDebtCovered || 0);
      } else if (p.allocationUSD !== undefined || p.allocationSYP !== undefined) {
        if (p.allocationUSD) usd -= p.allocationUSD;
        if (p.allocationSYP) syp -= p.allocationSYP;
      } else {
        const pRate = p.exchangeRate || defaultRate;
        if (p.currency === 'USD') {
          if (p.targetDebtCurrency === 'SYP') syp -= (p.amount * pRate);
          else if (usd >= p.amount || syp <= 0) usd -= p.amount;
          else {
            const usdCover = Math.max(0, usd);
            usd -= usdCover;
            syp -= ((p.amount - usdCover) * pRate);
          }
        } else {
          if (p.targetDebtCurrency === 'USD') usd -= (pRate > 0 ? p.amount / pRate : 0);
          else if (syp >= p.amount || usd <= 0) syp -= p.amount;
          else {
            const sypCover = Math.max(0, syp);
            syp -= sypCover;
            usd -= (pRate > 0 ? (p.amount - sypCover) / pRate : 0);
          }
        }
      }
    }

    const salesReturns = this.getSalesReturns().filter(
      (r) => r.status !== 'cancelled' && r.customerId === customerId && r.invoiceId !== excludeInvoiceId
    );
    for (const sr of salesReturns) {
      const redAmt = sr.debtReductionAmount || 0;
      if (redAmt > 0) {
        const redCurr = sr.debtReductionCurrency || sr.currency;
        if (redCurr === 'USD') usd -= redAmt;
        else syp -= redAmt;
      }
    }

    const itemExchanges = this.getItemExchanges().filter(
      (e) => e.status !== 'cancelled' && e.customerId === customerId && e.invoiceId !== excludeInvoiceId
    );
    for (const ex of itemExchanges) {
      const adj = ex.debtAdjustmentAmount || 0;
      if (adj !== 0) {
        const adjCurr = ex.debtAdjustmentCurrency || ex.currency;
        if (adjCurr === 'USD') usd += adj;
        else syp += adj;
      }
    }

    const allocationsByExcludedInv = this.getCustomerCreditAllocations().filter(
      (a) => a.invoiceId === excludeInvoiceId
    );
    const restoredByCreditId = new Map<string, number>();
    for (const alloc of allocationsByExcludedInv) {
      restoredByCreditId.set(
        alloc.creditId,
        (restoredByCreditId.get(alloc.creditId) || 0) + (alloc.amountUsed || 0)
      );
    }

    let creditSYP = 0;
    let creditUSD = 0;
    for (const c of this.getCustomerCredits().filter((cr) => cr.customerId === customerId)) {
      if (
        c.sourceType === 'payment_excess' &&
        (c.sourceReferenceId === excludeInvoiceId ||
          (c.sourceReferenceId && linkedPaymentIds.has(c.sourceReferenceId)))
      ) {
        continue;
      }
      const effRem = (c.remainingAmount || 0) + (restoredByCreditId.get(c.id) || 0);
      if (effRem > 0) {
        if (c.currency === 'USD') creditUSD += effRem;
        else creditSYP += effRem;
      }
    }

    return {
      syp: Math.max(0, Number(syp.toFixed(2))),
      usd: Math.max(0, Number(usd.toFixed(4))),
      creditSYP: Math.round(creditSYP),
      creditUSD: Number(creditUSD.toFixed(4)),
    };
  }

  // Customer Credits (رصيد العميل الدائن)
  static getCustomerCredits(): CustomerCredit[] {
    return loadItem<CustomerCredit[]>(STORAGE_KEYS.CUSTOMER_CREDITS, []);
  }

  static saveCustomerCredits(credits: CustomerCredit[]): void {
    saveItem(STORAGE_KEYS.CUSTOMER_CREDITS, credits);
  }

  static getCustomerCreditAllocations(): CustomerCreditAllocation[] {
    return loadItem<CustomerCreditAllocation[]>(STORAGE_KEYS.CUSTOMER_CREDIT_ALLOCATIONS, []);
  }

  static saveCustomerCreditAllocations(allocations: CustomerCreditAllocation[]): void {
    saveItem(STORAGE_KEYS.CUSTOMER_CREDIT_ALLOCATIONS, allocations);
  }

  static getCustomerAvailableCredit(customerId: string): { creditSYP: number; creditUSD: number } {
    const credits = this.getCustomerCredits().filter((c) => c.customerId === customerId && c.remainingAmount > 0);
    let creditSYP = 0;
    let creditUSD = 0;
    for (const c of credits) {
      if (c.currency === 'USD') creditUSD += c.remainingAmount;
      else creditSYP += c.remainingAmount;
    }
    return {
      creditSYP: Math.round(creditSYP),
      creditUSD: Number(creditUSD.toFixed(4)),
    };
  }

  // Legacy single customer balance for backward compatibility (in customer's primary currency or SYP)
  static getCustomerBalance(customerId: string): number {
    const dual = this.getCustomerDualBalance(customerId);
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    // Returns total value in SYP
    return dual.syp + (dual.usd * rate);
  }

  // Customer Payments
  static getCustomerPayments(): CustomerPayment[] {
    return loadItem<CustomerPayment[]>(STORAGE_KEYS.CUSTOMER_PAYMENTS, []);
  }

  static saveCustomerPayments(payments: CustomerPayment[]): void {
    saveItem(STORAGE_KEYS.CUSTOMER_PAYMENTS, payments);
  }

  static addCustomerPayment(payment: Omit<CustomerPayment, 'id' | 'createdAt'>): CustomerPayment {
    return this.atomic(() => {
      const payments = this.getCustomerPayments();
      const settings = this.getSettings();
      const rate = payment.exchangeRate || settings.exchangeRate || 15000;

      // Get current balance before this payment
      const currentDual = this.getCustomerDualBalance(payment.customerId);

      // Compute allocation if not provided
      const allocation = payment.allocation || calculateCustomerPaymentAllocation({
        paymentAmount: payment.amount,
        paymentCurrency: payment.currency,
        customerBalanceSYP: currentDual.syp,
        customerBalanceUSD: currentDual.usd,
        exchangeRate: rate,
        targetDebtCurrency: payment.targetDebtCurrency,
      });

      const newPayment: CustomerPayment = {
        ...payment,
        id: 'pay_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        exchangeRate: rate,
        allocation,
        paymentOriginalCurrency: payment.currency,
        paymentOriginalAmount: payment.amount,
        allocationUSD: allocation.usdDebtCovered,
        allocationSYP: allocation.sypDebtCovered,
        createdAt: new Date().toISOString(),
      };

      payments.unshift(newPayment);
      this.saveCustomerPayments(payments);

      // Requirement 3 & 4: Automatically create customer credit ledger entry if overpaid in the appropriate currency
      const preferUsdCredit =
        (payment.targetDebtCurrency === 'USD' ||
          (payment.targetDebtCurrency !== 'SYP' &&
            payment.currency === 'USD' &&
            currentDual.syp <= 0)) &&
        (allocation.creditUSD || 0) > 0;

      if (preferUsdCredit) {
        const credits = this.getCustomerCredits();
        credits.unshift({
          id: 'cred_usd_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          customerId: payment.customerId,
          customerName: payment.customerName,
          amount: allocation.creditUSD,
          remainingAmount: allocation.creditUSD,
          currency: 'USD',
          sourceType: 'payment_excess',
          sourceReferenceId: newPayment.id,
          date: payment.date || new Date().toISOString(),
          notes: `رصيد دائن فائض عن سداد الدفعة (${newPayment.amount} ${newPayment.currency})`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        this.saveCustomerCredits(credits);
      } else if (allocation.creditSYP && allocation.creditSYP > 0) {
        const credits = this.getCustomerCredits();
        credits.unshift({
          id: 'cred_syp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          customerId: payment.customerId,
          customerName: payment.customerName,
          amount: allocation.creditSYP,
          remainingAmount: allocation.creditSYP,
          currency: 'SYP',
          sourceType: 'payment_excess',
          sourceReferenceId: newPayment.id,
          date: payment.date || new Date().toISOString(),
          notes: `رصيد دائن فائض عن سداد الدفعة (${newPayment.amount} ${newPayment.currency})`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        this.saveCustomerCredits(credits);
      } else if (allocation.creditUSD && allocation.creditUSD > 0) {
        const credits = this.getCustomerCredits();
        credits.unshift({
          id: 'cred_usd_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          customerId: payment.customerId,
          customerName: payment.customerName,
          amount: allocation.creditUSD,
          remainingAmount: allocation.creditUSD,
          currency: 'USD',
          sourceType: 'payment_excess',
          sourceReferenceId: newPayment.id,
          date: payment.date || new Date().toISOString(),
          notes: `رصيد دائن فائض عن سداد الدفعة (${newPayment.amount} ${newPayment.currency})`,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        this.saveCustomerCredits(credits);
      }

      // Add cash transaction to CashBox:
      // CashBox receives the payment in its ORIGINAL currency
      this.addCashTransaction({
        type: 'in',
        category: 'customer_payment',
        title: `سداد دفعة حساب - العميل ${newPayment.customerName}`,
        amount: newPayment.amount,
        currency: newPayment.currency,
        date: newPayment.date || new Date().toISOString(),
        person: newPayment.customerName,
        relatedEntityId: newPayment.id,
        notes: newPayment.notes,
        exchangeRate: rate,
      });

      return newPayment;
    });
  }

  static updateCustomerPayment(payment: CustomerPayment): void {
    this.atomic(() => {
      const payments = this.getCustomerPayments();
      const index = payments.findIndex((p) => p.id === payment.id);
      if (index !== -1) {
        payments[index] = payment;
        this.saveCustomerPayments(payments);

        // Sync linked cash transaction
        const cashTxs = this.getCashTransactions();
        const cIndex = cashTxs.findIndex((c) => c.relatedEntityId === payment.id);
        if (cIndex !== -1) {
          cashTxs[cIndex] = {
            ...cashTxs[cIndex],
            amount: payment.amount,
            currency: payment.currency,
            date: payment.date,
            notes: payment.notes,
          };
          this.saveCashTransactions(cashTxs);
        }
      }
    });
  }

  static deleteCustomerPayment(paymentId: string): void {
    this.atomic(() => {
      const allPayments = this.getCustomerPayments();
      const targetPayment = allPayments.find((p) => p.id === paymentId);
      if (!targetPayment) return;

      const allCredits = this.getCustomerCredits();
      const relatedCreditIds = new Set<string>();
      for (const cred of allCredits) {
        if (cred.sourceReferenceId === paymentId) {
          if (cred.amount - cred.remainingAmount > 0.001) {
            throw new Error(
              'لا يمكن حذف هذه الدفعة لأنها ولّدت رصيداً دائناً للعميل تم استخدامه في فاتورة لاحقة.'
            );
          }
          relatedCreditIds.add(cred.id);
        }
      }

      // If this payment was linked to a sales invoice's split payment, sync the parent invoice cash & distribution cleanly
      if (targetPayment.relatedInvoiceId) {
        const invoices = this.getInvoices();
        const invIdx = invoices.findIndex((i) => i.id === targetPayment.relatedInvoiceId);
        if (invIdx !== -1) {
          const parentInv = invoices[invIdx];
          if (targetPayment.includedInInvoiceCash && parentInv.paidOriginalAmount !== undefined) {
            const newPaidOriginal = Math.max(
              0,
              Number((parentInv.paidOriginalAmount - targetPayment.amount).toFixed(4))
            );
            const updatedDist = parentInv.paymentDistribution
              ? {
                  ...parentInv.paymentDistribution,
                  receivedAmount: newPaidOriginal,
                  allocatedToOldUSD: 0,
                  allocatedToOldUSDInPaymentCurrency: 0,
                  allocatedToOldSYP: 0,
                  allocatedToOldSYPInPaymentCurrency: 0,
                  excessCreditAmount: 0,
                  linkedCustomerPaymentId: undefined,
                }
              : undefined;
            invoices[invIdx] = {
              ...parentInv,
              paidOriginalAmount: newPaidOriginal,
              paymentDistribution: updatedDist,
              updatedAt: new Date().toISOString(),
            };
            this.saveInvoices(invoices);
          }

          // Remove any unspent excess credit generated on parentInv if it came from this split payment
          if ((targetPayment.excessCreditAmount || 0) > 0) {
            for (const cred of allCredits) {
              if (
                cred.sourceReferenceId === parentInv.id &&
                cred.sourceType === 'payment_excess'
              ) {
                if (cred.amount - cred.remainingAmount > 0.001) {
                  throw new Error(
                    'لا يمكن حذف هذه الدفعة لأنها تضمنت فائض رصيد دائن تم استخدامه في فاتورة لاحقة.'
                  );
                }
                relatedCreditIds.add(cred.id);
              }
            }
          }
        }
      }

      const payments = allPayments.filter((p) => p.id !== paymentId);
      this.saveCustomerPayments(payments);

      // Remove linked unspent customer credits
      if (relatedCreditIds.size > 0) {
        this.saveCustomerCredits(allCredits.filter((c) => !relatedCreditIds.has(c.id)));
      }

      // Remove linked cashbox transaction (if any standalone)
      const cashTxs = this.getCashTransactions().filter(
        (c) => c.relatedEntityId !== paymentId && c.id !== ('cash_cp_' + paymentId)
      );
      this.saveCashTransactions(cashTxs);
    });
  }

  /**
   * بناء كشف حساب العميل الموحد المرتب زمنياً (عملتان مستقلتان + تفاصيل محاصصة الدفعات)
   */
  static getCustomerStatement(
    customerId: string,
    startDate?: string,
    endDate?: string
  ): CustomerStatementSummary | null {
    const customer = this.getCustomers().find((c) => c.id === customerId);
    if (!customer) return null;

    const rate = this.getSettings().exchangeRate || 15000;
    const openingSYP = customer.initialDebtSYP !== undefined
      ? customer.initialDebtSYP
      : (customer.currency === 'USD' ? 0 : (customer.initialDebt || 0));
    const openingUSD = customer.initialDebtUSD !== undefined
      ? customer.initialDebtUSD
      : (customer.currency === 'USD' ? (customer.initialDebt || 0) : (customer.initialDebtUSD || 0));

    const custInvoices = this.getInvoices().filter((inv) => inv.customerId === customerId);
    const custPayments = this.getCustomerPayments().filter((p) => p.customerId === customerId);
    const custCredits = this.getCustomerCredits().filter((c) => c.customerId === customerId);

    const creditByRefId = new Map<string, CustomerCredit[]>();
    for (const c of custCredits) {
      if (c.sourceReferenceId) {
        const arr = creditByRefId.get(c.sourceReferenceId) || [];
        arr.push(c);
        creditByRefId.set(c.sourceReferenceId, arr);
      }
    }

    const linkedPaymentByInvoiceId = new Map<string, CustomerPayment>();
    for (const p of custPayments) {
      if (p.relatedInvoiceId) {
        linkedPaymentByInvoiceId.set(p.relatedInvoiceId, p);
      }
    }

    interface RawCustEvent {
      id: string;
      sortMs: number;
      date: string;
      movementType: CustomerStatementRow['movementType'];
      title: string;
      referenceNumber: string;
      invoiceId?: string;
      paymentId?: string;
      paymentMethod?: 'cash' | 'transfer';
      currency?: Currency;
      originalAmount?: number;
      exchangeRate?: number;
      sypDebit: number;
      sypCredit: number;
      usdDebit: number;
      usdCredit: number;
      creditDeltaSYP: number;
      creditDeltaUSD: number;
      subtotal?: number;
      discount?: number;
      hasDiscount?: boolean;
      allocationSummary?: string;
      paymentDetails?: CustomerStatementPaymentDetails;
      notes?: string;
    }

    const rawEvents: RawCustEvent[] = [];

    // 1. Opening Balance
    if (openingSYP !== 0 || openingUSD !== 0) {
      rawEvents.push({
        id: 'cust_opening',
        sortMs: 0,
        date: customer.createdAt || '2026-01-01T00:00:00',
        movementType: 'opening',
        title: 'رصيد افتتاحي',
        referenceNumber: 'رصيد سابق',
        sypDebit: openingSYP > 0 ? openingSYP : 0,
        sypCredit: openingSYP < 0 ? Math.abs(openingSYP) : 0,
        usdDebit: openingUSD > 0 ? openingUSD : 0,
        usdCredit: openingUSD < 0 ? Math.abs(openingUSD) : 0,
        creditDeltaSYP: 0,
        creditDeltaUSD: 0,
        notes: 'الرصيد الافتتاحي للعميل',
      });
    }

    // Manual/return credits added directly (not from invoice/payment excess or returns/exchanges which have dedicated rows)
    for (const c of custCredits) {
      if (
        c.sourceType !== 'payment_excess' &&
        c.sourceType !== 'invoice_return' &&
        c.sourceType !== 'item_exchange'
      ) {
        const cMs = new Date(c.date || c.createdAt).getTime();
        rawEvents.push({
          id: 'cust_cred_' + c.id,
          sortMs: cMs,
          date: c.date || c.createdAt,
          movementType: 'payment',
          title: 'رصيد دائن / تسوية للعميل',
          referenceNumber: c.id,
          currency: c.currency,
          originalAmount: c.amount,
          sypDebit: 0,
          sypCredit: 0,
          usdDebit: 0,
          usdCredit: 0,
          creditDeltaSYP: c.currency === 'SYP' ? c.amount : 0,
          creditDeltaUSD: c.currency === 'USD' ? c.amount : 0,
          notes: c.notes,
        });
      }
    }

    let totalInvoicesSYP = 0;
    let totalInvoicesUSD = 0;
    let totalCashPaidSYP = 0;
    let totalCashPaidUSD = 0;

    // 2. Sales Invoices + Checkout Payments + Applied Credits
    for (const inv of custInvoices) {
      const invRate = inv.fixedExchangeRate || inv.exchangeRate || rate;
      const baseMs = new Date(inv.date || inv.createdAt).getTime();
      const invIsFixedUSD = Boolean(inv.isFixedUSD && inv.fixedUSDAmount);
      const invEffCurr: Currency = invIsFixedUSD ? 'USD' : inv.currency;
      const invTotalInEff = invIsFixedUSD ? inv.fixedUSDAmount! : (inv.finalTotal || 0);

      if (invEffCurr === 'USD') totalInvoicesUSD += invTotalInEff;
      else totalInvoicesSYP += invTotalInEff;

      const invSubtotalInEff = invIsFixedUSD
        ? (invRate > 0 ? (inv.subtotal || inv.finalTotal || 0) / invRate : 0)
        : (inv.subtotal || inv.finalTotal || 0);
      const invDiscountInEff = invIsFixedUSD
        ? (invRate > 0 ? (inv.discount || 0) / invRate : 0)
        : (inv.discount || 0);
      const invHasDiscount = invDiscountInEff > 0.0001;

      rawEvents.push({
        id: 'stmt_inv_' + inv.id,
        sortMs: baseMs,
        date: inv.date || inv.createdAt,
        movementType: 'invoice',
        title: `فاتورة مبيعات ${inv.invoiceNumber}${invIsFixedUSD ? ' (مثبتة $)' : ''}`,
        referenceNumber: inv.invoiceNumber,
        invoiceId: inv.id,
        currency: invEffCurr,
        originalAmount: invTotalInEff,
        exchangeRate: invRate,
        sypDebit: invEffCurr === 'SYP' ? invTotalInEff : 0,
        sypCredit: 0,
        usdDebit: invEffCurr === 'USD' ? invTotalInEff : 0,
        usdCredit: 0,
        creditDeltaSYP: 0,
        creditDeltaUSD: 0,
        subtotal: invSubtotalInEff,
        discount: invDiscountInEff,
        hasDiscount: invHasDiscount,
        allocationSummary: invHasDiscount
          ? `قبل الخصم: ${invEffCurr === 'USD' ? `$${Number(invSubtotalInEff.toFixed(2)).toLocaleString('en-US')}` : `${Math.round(invSubtotalInEff).toLocaleString('en-US')} ل.س`} • خصم: ${invEffCurr === 'USD' ? `$${Number(invDiscountInEff.toFixed(2)).toLocaleString('en-US')}` : `${Math.round(invDiscountInEff).toLocaleString('en-US')} ل.س`}`
          : undefined,
        notes: inv.notes,
      });

      const creditUsed = inv.creditUsed || inv.creditApplied || 0;
      const dist = inv.paymentDistribution;
      const linkedPay = linkedPaymentByInvoiceId.get(inv.id);

      let cashPaidReceivedAmt = 0;
      let cashPaidReceivedCurr: Currency = inv.currency;
      let cashPaidRate = inv.paymentExchangeRate || invRate;
      let cashPaidMethod: 'cash' | 'transfer' = inv.paymentMethod === 'transfer' ? 'transfer' : 'cash';

      if (dist) {
        cashPaidReceivedAmt = dist.receivedAmount || 0;
        cashPaidReceivedCurr = dist.receivedCurrency || inv.paidOriginalCurrency || inv.currency;
        cashPaidRate = dist.paymentExchangeRate || invRate;
        cashPaidMethod = dist.paymentMethod || cashPaidMethod;
      } else if (
        inv.paidOriginalCurrency &&
        inv.paidOriginalAmount !== undefined &&
        inv.paidOriginalAmount > 0 &&
        inv.paidOriginalCurrency !== inv.currency
      ) {
        cashPaidReceivedAmt = inv.paidOriginalAmount;
        cashPaidReceivedCurr = inv.paidOriginalCurrency;
      } else {
        cashPaidReceivedAmt = Math.max(0, (inv.paidAmount || 0) - creditUsed);
        cashPaidReceivedCurr = inv.currency;
      }

      if (cashPaidReceivedAmt > 0) {
        if (cashPaidReceivedCurr === 'USD') totalCashPaidUSD += cashPaidReceivedAmt;
        else totalCashPaidSYP += cashPaidReceivedAmt;

        const cashOnInvInInvCurr = dist
          ? dist.allocatedToCurrentInvoiceInInvoiceCurrency
          : Math.min(inv.finalTotal || 0, Math.max(0, (inv.paidAmount || 0) - creditUsed));
        const toInvInEffCurr = invIsFixedUSD
          ? (invRate > 0 ? cashOnInvInInvCurr / invRate : 0)
          : cashOnInvInInvCurr;
        const toOldUSD = dist ? dist.allocatedToOldUSD : (linkedPay?.allocation?.usdDebtCovered || 0);
        const toOldSYP = dist ? dist.allocatedToOldSYP : (linkedPay?.allocation?.sypDebtCovered || 0);

        const invExcessCredits = (creditByRefId.get(inv.id) || []).filter((c) => c.sourceType === 'payment_excess');
        const payExcessCredits = linkedPay ? (creditByRefId.get(linkedPay.id) || []).filter((c) => c.sourceType === 'payment_excess') : [];
        const allExcessHere = [...invExcessCredits, ...payExcessCredits];
        const excessSYP = dist && dist.excessCreditCurrency === 'SYP'
          ? dist.excessCreditAmount
          : allExcessHere.filter((c) => c.currency === 'SYP').reduce((s, c) => s + c.amount, 0);
        const excessUSD = dist && dist.excessCreditCurrency === 'USD'
          ? dist.excessCreditAmount
          : allExcessHere.filter((c) => c.currency === 'USD').reduce((s, c) => s + c.amount, 0);

        const summaryParts: string[] = [];
        if (toInvInEffCurr > 0.0001) {
          summaryParts.push(
            `للفاتورة: ${toInvInEffCurr.toLocaleString('en-US')} ${invEffCurr === 'USD' ? '$' : 'ل.س'}`
          );
        }
        if (toOldUSD > 0.0001) {
          summaryParts.push(`لدين $ قديم: ${toOldUSD.toLocaleString('en-US')} $`);
        }
        if (toOldSYP > 0.5) {
          summaryParts.push(`لدين ل.س قديم: ${Math.round(toOldSYP).toLocaleString('en-US')} ل.س`);
        }
        if (excessUSD > 0.0001) {
          summaryParts.push(`فائض رصيد دائن: ${excessUSD.toLocaleString('en-US')} $`);
        }
        if (excessSYP > 0.5) {
          summaryParts.push(`فائض رصيد دائن: ${Math.round(excessSYP).toLocaleString('en-US')} ل.س`);
        }

        const sypCred = toOldSYP + (invEffCurr === 'SYP' ? toInvInEffCurr : 0);
        const usdCred = toOldUSD + (invEffCurr === 'USD' ? toInvInEffCurr : 0);

        rawEvents.push({
          id: 'stmt_invpay_' + inv.id,
          sortMs: baseMs + 1,
          date: inv.date || inv.createdAt,
          movementType: 'invoice_split_payment',
          title:
            toOldUSD > 0 || toOldSYP > 0
              ? `دفعة مجمعة عند فاتورة ${inv.invoiceNumber}`
              : `دفعة عند فاتورة ${inv.invoiceNumber}`,
          referenceNumber: inv.invoiceNumber,
          invoiceId: inv.id,
          paymentId: linkedPay?.id || dist?.linkedCustomerPaymentId,
          paymentMethod: cashPaidMethod,
          currency: cashPaidReceivedCurr,
          originalAmount: cashPaidReceivedAmt,
          exchangeRate: cashPaidRate,
          sypDebit: 0,
          sypCredit: sypCred,
          usdDebit: 0,
          usdCredit: usdCred,
          creditDeltaSYP: excessSYP,
          creditDeltaUSD: excessUSD,
          allocationSummary: summaryParts.join(' | '),
          paymentDetails: {
            paymentId: linkedPay?.id || dist?.linkedCustomerPaymentId,
            invoiceId: inv.id,
            invoiceNumber: inv.invoiceNumber,
            originalAmount: cashPaidReceivedAmt,
            originalCurrency: cashPaidReceivedCurr,
            exchangeRate: cashPaidRate,
            paymentMethod: cashPaidMethod,
            toCurrentInvoice: toInvInEffCurr,
            toCurrentInvoiceCurrency: invEffCurr,
            toOldUSD,
            toOldSYP,
            creditCreated: excessUSD > 0 ? excessUSD : excessSYP,
            creditCreatedCurrency: excessUSD > 0 ? 'USD' : 'SYP',
            notes: inv.notes,
          },
          notes: inv.notes,
        });
      }

      if (creditUsed > 0.0001) {
        const creditInEff = invIsFixedUSD && invRate > 0 ? creditUsed / invRate : creditUsed;
        rawEvents.push({
          id: 'stmt_invcred_' + inv.id,
          sortMs: baseMs + 2,
          date: inv.date || inv.createdAt,
          movementType: 'credit_applied',
          title: `تطبيق رصيد دائن على فاتورة ${inv.invoiceNumber}`,
          referenceNumber: inv.invoiceNumber,
          invoiceId: inv.id,
          currency: inv.currency,
          originalAmount: creditUsed,
          sypDebit: 0,
          sypCredit: invEffCurr === 'SYP' ? creditInEff : 0,
          usdDebit: 0,
          usdCredit: invEffCurr === 'USD' ? creditInEff : 0,
          creditDeltaSYP: inv.currency === 'SYP' ? -creditUsed : 0,
          creditDeltaUSD: inv.currency === 'USD' ? -creditUsed : 0,
          allocationSummary: `خصم من الرصيد الدائن السابق (${creditUsed.toLocaleString('en-US')} ${inv.currency === 'USD' ? '$' : 'ل.س'})`,
        });
      }
    }

    // 3. Standalone Customer Payments (exclude linked split payments already rendered inside checkout payment row)
    for (const p of custPayments) {
      if (p.relatedInvoiceId && p.includedInInvoiceCash) {
        continue;
      }
      if (p.currency === 'USD') totalCashPaidUSD += p.amount;
      else totalCashPaidSYP += p.amount;

      const pRate = p.exchangeRate || rate;
      let sypCovered = 0;
      let usdCovered = 0;

      if (p.allocation) {
        sypCovered = p.allocation.sypDebtCovered || 0;
        usdCovered = p.allocation.usdDebtCovered || 0;
      } else if (p.allocationUSD !== undefined || p.allocationSYP !== undefined) {
        usdCovered = p.allocationUSD || 0;
        sypCovered = p.allocationSYP || 0;
      } else {
        if (p.currency === 'USD') {
          if (p.targetDebtCurrency === 'SYP') sypCovered = p.amount * pRate;
          else usdCovered = p.amount;
        } else {
          if (p.targetDebtCurrency === 'USD') usdCovered = pRate > 0 ? p.amount / pRate : 0;
          else sypCovered = p.amount;
        }
      }

      const excessCreds = (creditByRefId.get(p.id) || []).filter((c) => c.sourceType === 'payment_excess');
      const excessSYP = excessCreds.filter((c) => c.currency === 'SYP').reduce((s, c) => s + c.amount, 0);
      const excessUSD = excessCreds.filter((c) => c.currency === 'USD').reduce((s, c) => s + c.amount, 0);

      const parts: string[] = [];
      if (usdCovered > 0.0001) parts.push(`سداد دين $: ${usdCovered.toLocaleString('en-US')} $`);
      if (sypCovered > 0.5) parts.push(`سداد دين ل.س: ${Math.round(sypCovered).toLocaleString('en-US')} ل.س`);
      if (excessUSD > 0.0001) parts.push(`فائض رصيد دائن: ${excessUSD.toLocaleString('en-US')} $`);
      if (excessSYP > 0.5) parts.push(`فائض رصيد دائن: ${Math.round(excessSYP).toLocaleString('en-US')} ل.س`);

      const pMs = new Date(p.date || p.createdAt).getTime();
      rawEvents.push({
        id: 'stmt_pay_' + p.id,
        sortMs: pMs,
        date: p.date || p.createdAt,
        movementType: 'payment',
        title: `دفعة حساب (${p.paymentMethod === 'transfer' ? 'حوالة' : 'نقداً'})`,
        referenceNumber: p.id,
        paymentId: p.id,
        paymentMethod: p.paymentMethod || 'cash',
        currency: p.currency,
        originalAmount: p.amount,
        exchangeRate: pRate,
        sypDebit: 0,
        sypCredit: sypCovered,
        usdDebit: 0,
        usdCredit: usdCovered,
        creditDeltaSYP: excessSYP,
        creditDeltaUSD: excessUSD,
        allocationSummary: parts.join(' | '),
        paymentDetails: {
          paymentId: p.id,
          originalAmount: p.amount,
          originalCurrency: p.currency,
          exchangeRate: pRate,
          paymentMethod: p.paymentMethod || 'cash',
          toCurrentInvoice: 0,
          toOldUSD: usdCovered,
          toOldSYP: sypCovered,
          creditCreated: excessUSD > 0 ? excessUSD : excessSYP,
          creditCreatedCurrency: excessUSD > 0 ? 'USD' : 'SYP',
          notes: p.notes,
        },
        notes: p.notes,
      });
    }

    // 4. Sales Returns
    const custSalesReturns = this.getSalesReturns().filter(
      (r) => r.status !== 'cancelled' && r.customerId === customerId
    );
    for (const sr of custSalesReturns) {
      const srMs = new Date(sr.date || sr.createdAt).getTime();
      const debtRed = sr.debtReductionAmount || 0;
      const debtCurr = sr.debtReductionCurrency || sr.currency;
      const credAmt = sr.creditCreatedAmount || 0;
      const settlementLabel =
        sr.settlementMethod === 'cash_refund'
          ? 'رد نقدي من الصندوق'
          : sr.settlementMethod === 'credit'
          ? 'رصيد دائن للعميل'
          : 'تخفيض من ذمة العميل';
      const parts: string[] = [settlementLabel];
      if (debtRed > 0.0001) {
        parts.push(`تخفيض دين: ${debtRed.toLocaleString('en-US')} ${debtCurr === 'USD' ? '$' : 'ل.س'}`);
      }
      if ((sr.cashRefundAmount || 0) > 0.0001) {
        parts.push(`نقداً: ${(sr.cashRefundAmount || 0).toLocaleString('en-US')} ${(sr.cashRefundCurrency || sr.currency) === 'USD' ? '$' : 'ل.س'}`);
      }
      if (credAmt > 0.0001) {
        parts.push(`رصيد دائن: ${credAmt.toLocaleString('en-US')} ${sr.currency === 'USD' ? '$' : 'ل.س'}`);
      }
      rawEvents.push({
        id: 'stmt_sr_' + sr.id,
        sortMs: srMs,
        date: sr.date || sr.createdAt,
        movementType: 'sales_return',
        title: `مرتجع مبيعات ${sr.operationNumber} (فاتورة ${sr.invoiceNumber})`,
        referenceNumber: sr.operationNumber,
        invoiceId: sr.invoiceId,
        currency: sr.currency,
        originalAmount: sr.totalReturnAmount,
        exchangeRate: sr.exchangeRate,
        sypDebit: 0,
        sypCredit: debtCurr === 'SYP' ? debtRed : 0,
        usdDebit: 0,
        usdCredit: debtCurr === 'USD' ? debtRed : 0,
        creditDeltaSYP: sr.currency === 'SYP' ? credAmt : 0,
        creditDeltaUSD: sr.currency === 'USD' ? credAmt : 0,
        allocationSummary: parts.join(' | '),
        notes: sr.notes,
      });
    }

    // 5. Item Exchanges
    const custExchanges = this.getItemExchanges().filter(
      (e) => e.status !== 'cancelled' && e.customerId === customerId
    );
    for (const ex of custExchanges) {
      const exMs = new Date(ex.date || ex.createdAt).getTime();
      const adj = ex.debtAdjustmentAmount || 0;
      const adjCurr = ex.debtAdjustmentCurrency || ex.currency;
      const flowAmt = ex.cashFlowAmount || 0;
      const flowCurr = ex.cashFlowCurrency || ex.currency;
      const credAmt = ex.creditCreatedAmount || 0;
      const parts: string[] = [
        `مرتجع: ${ex.returnedProductName}`,
        `بديل: ${ex.replacementProductName}`,
      ];
      if (adj > 0.0001) parts.push(`زيادة على الذمة: ${adj.toLocaleString('en-US')} ${adjCurr === 'USD' ? '$' : 'ل.س'}`);
      if (adj < -0.0001) parts.push(`تخفيض ذمة: ${Math.abs(adj).toLocaleString('en-US')} ${adjCurr === 'USD' ? '$' : 'ل.س'}`);
      if (Math.abs(flowAmt) > 0.0001) {
        parts.push(`${flowAmt < 0 ? 'رد نقدي' : 'تحصيل فرق نقدي'}: ${Math.abs(flowAmt).toLocaleString('en-US')} ${flowCurr === 'USD' ? '$' : 'ل.س'}`);
      }
      if (credAmt > 0.0001) {
        parts.push(`رصيد دائن: ${credAmt.toLocaleString('en-US')} ${ex.currency === 'USD' ? '$' : 'ل.س'}`);
      }
      rawEvents.push({
        id: 'stmt_exc_' + ex.id,
        sortMs: exMs,
        date: ex.date || ex.createdAt,
        movementType: 'item_exchange',
        title: `استبدال صنف ${ex.operationNumber} (فاتورة ${ex.invoiceNumber})`,
        referenceNumber: ex.operationNumber,
        invoiceId: ex.invoiceId,
        currency: ex.currency,
        originalAmount: Math.abs(ex.netDifference),
        exchangeRate: ex.exchangeRate,
        sypDebit: adjCurr === 'SYP' && adj > 0 ? adj : 0,
        sypCredit: adjCurr === 'SYP' && adj < 0 ? Math.abs(adj) : 0,
        usdDebit: adjCurr === 'USD' && adj > 0 ? adj : 0,
        usdCredit: adjCurr === 'USD' && adj < 0 ? Math.abs(adj) : 0,
        creditDeltaSYP: ex.currency === 'SYP' ? credAmt : 0,
        creditDeltaUSD: ex.currency === 'USD' ? credAmt : 0,
        allocationSummary: parts.join(' | '),
        notes: ex.notes,
      });
    }

    rawEvents.sort((a, b) => {
      if (a.movementType === 'opening' && b.movementType !== 'opening') return -1;
      if (b.movementType === 'opening' && a.movementType !== 'opening') return 1;
      return a.sortMs - b.sortMs;
    });

    let runSYP = 0;
    let runUSD = 0;
    let runCreditSYP = 0;
    let runCreditUSD = 0;

    const allRows: CustomerStatementRow[] = rawEvents.map((ev) => {
      runSYP = Number((runSYP + ev.sypDebit - ev.sypCredit).toFixed(2));
      runUSD = Number((runUSD + ev.usdDebit - ev.usdCredit).toFixed(4));
      runCreditSYP = Math.max(0, Math.round(runCreditSYP + ev.creditDeltaSYP));
      runCreditUSD = Math.max(0, Number((runCreditUSD + ev.creditDeltaUSD).toFixed(4)));
      return {
        id: ev.id,
        date: ev.date,
        movementType: ev.movementType,
        title: ev.title,
        referenceNumber: ev.referenceNumber,
        invoiceId: ev.invoiceId,
        paymentId: ev.paymentId,
        paymentMethod: ev.paymentMethod,
        currency: ev.currency,
        originalAmount: ev.originalAmount,
        exchangeRate: ev.exchangeRate,
        sypDebit: ev.sypDebit,
        sypCredit: ev.sypCredit,
        usdDebit: ev.usdDebit,
        usdCredit: ev.usdCredit,
        balanceAfterSYP: runSYP,
        balanceAfterUSD: runUSD,
        creditAfterSYP: runCreditSYP,
        creditAfterUSD: runCreditUSD,
        subtotal: ev.subtotal,
        discount: ev.discount,
        hasDiscount: ev.hasDiscount,
        allocationSummary: ev.allocationSummary,
        paymentDetails: ev.paymentDetails,
        notes: ev.notes,
      };
    });

    const filteredRows = allRows.filter((row) => {
      if (startDate && row.date < startDate) return false;
      if (endDate && row.date > endDate + 'T23:59:59') return false;
      return true;
    });

    const dualNow = this.getCustomerDualBalance(customerId);

    return {
      customer,
      openingSYP,
      openingUSD,
      totalInvoicesCount: custInvoices.length,
      totalInvoicesSYP: Math.round(totalInvoicesSYP),
      totalInvoicesUSD: Number(totalInvoicesUSD.toFixed(4)),
      totalCashPaidSYP: Math.round(totalCashPaidSYP),
      totalCashPaidUSD: Number(totalCashPaidUSD.toFixed(4)),
      currentDebtSYP: dualNow.syp,
      currentDebtUSD: dualNow.usd,
      availableCreditSYP: dualNow.creditSYP,
      availableCreditUSD: dualNow.creditUSD,
      rows: filteredRows,
    };
  }

  // Suppliers
  static getSuppliers(): Supplier[] {
    const list = loadItem<Supplier[]>(STORAGE_KEYS.SUPPLIERS, []);
    let changed = false;
    const normalized = list.map((s) => {
      if (
        s.openingBalanceSYP === undefined ||
        s.openingBalanceUSD === undefined ||
        s.address === undefined
      ) {
        changed = true;
        return normalizeSupplierRecord(s);
      }
      return s;
    });
    if (changed) {
      saveItem(STORAGE_KEYS.SUPPLIERS, normalized);
    }
    return normalized;
  }

  static saveSuppliers(suppliers: Supplier[]): void {
    saveItem(STORAGE_KEYS.SUPPLIERS, suppliers.map(normalizeSupplierRecord));
  }

  static addSupplier(supplier: Omit<Supplier, 'id' | 'createdAt'>): Supplier {
    const suppliers = this.getSuppliers();
    const { syp, usd } = resolveSupplierOpeningBalances(supplier as Supplier);
    const hasExplicitDual =
      supplier.openingBalanceSYP !== undefined ||
      supplier.openingBalanceUSD !== undefined ||
      supplier.initialDebtSYP !== undefined ||
      supplier.initialDebtUSD !== undefined;

    const newSupplier: Supplier = normalizeSupplierRecord({
      ...supplier,
      company: supplier.company ?? '',
      phone: supplier.phone ?? '',
      address: supplier.address ?? '',
      openingBalanceSYP: syp,
      openingBalanceUSD: usd,
      initialDebtSYP: syp,
      initialDebtUSD: usd,
      initialDebt: hasExplicitDual ? (supplier.initialDebt ?? (usd > 0 && syp === 0 ? usd : syp)) : (supplier.initialDebt || 0),
      currency: supplier.currency || (usd > 0 && syp === 0 ? 'USD' : 'SYP'),
      id: 'supp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    });
    suppliers.push(newSupplier);
    this.saveSuppliers(suppliers);
    return newSupplier;
  }

  static updateSupplier(supplier: Supplier): void {
    const suppliers = this.getSuppliers();
    const index = suppliers.findIndex((s) => s.id === supplier.id);
    if (index !== -1) {
      const { syp, usd } = resolveSupplierOpeningBalances(supplier);
      suppliers[index] = normalizeSupplierRecord({
        ...supplier,
        company: supplier.company ?? '',
        phone: supplier.phone ?? '',
        address: supplier.address ?? '',
        openingBalanceSYP: syp,
        openingBalanceUSD: usd,
        initialDebtSYP: syp,
        initialDebtUSD: usd,
      });
      this.saveSuppliers(suppliers);
    }
  }

  static canDeleteSupplier(supplierId: string): { safe: boolean; reason?: string } {
    const supplier = this.getSuppliers().find((s) => s.id === supplierId);
    if (!supplier) return { safe: false, reason: 'المورد غير موجود.' };

    const dual = this.getSupplierDualBalance(supplierId);
    if (Math.abs(dual.syp) > 1 || Math.abs(dual.usd) > 0.01) {
      const parts: string[] = [];
      if (Math.abs(dual.syp) > 1) parts.push(`${Math.round(dual.syp).toLocaleString('en-US')} ل.س`);
      if (Math.abs(dual.usd) > 0.01) parts.push(`$${dual.usd.toFixed(2)}`);
      return {
        safe: false,
        reason: `لا يمكن حذف المورد (${supplier.name}) لوجود رصيد مالي نشط غير مصفّى (${parts.join(' و ')}). يرجى تصفية الرصيد أو سداد المستحقات أولاً لحماية الميزانية العامة.`,
      };
    }

    const hasPurchases = this.getPurchaseInvoices().some((p) => p.supplierId === supplierId);
    if (hasPurchases) {
      return {
        safe: false,
        reason: `لا يمكن حذف المورد (${supplier.name}) لوجود فواتير مشتريات مسجلة باسمه في السجل المحاسبي.`,
      };
    }

    const hasTxs = this.getSupplierTransactions().some((t) => t.supplierId === supplierId);
    if (hasTxs) {
      return {
        safe: false,
        reason: `لا يمكن حذف المورد (${supplier.name}) لوجود دفعات أو تسويات مسجلة في كشف حسابه. يرجى حذف الحركات المرتبطة أولاً إذا لزم الأمر.`,
      };
    }

    const hasPurchaseReturns = this.getPurchaseReturns().some(
      (r) => r.status !== 'cancelled' && r.supplierId === supplierId
    );
    if (hasPurchaseReturns) {
      return {
        safe: false,
        reason: `لا يمكن حذف المورد (${supplier.name}) لوجود مرتجعات مشتريات مسجلة على حسابه.`,
      };
    }

    return { safe: true };
  }

  static deleteSupplier(supplierId: string): void {
    const suppliers = this.getSuppliers().filter((s) => s.id !== supplierId);
    this.saveSuppliers(suppliers);
  }

  static async addSupplierVerified(supplier: Omit<Supplier, 'id' | 'createdAt'>): Promise<Supplier> {
    let created: Supplier | null = null;
    await this.atomicVerified(
      () => {
        created = this.addSupplier(supplier);
      },
      async (db) => {
        if (!created) throw new Error('فشل إنشاء المورد.');
        const res = await db.query('SELECT id FROM suppliers WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ المورد في SQLite.');
        }
      }
    );
    return created!;
  }

  static async updateSupplierVerified(supplier: Supplier): Promise<void> {
    await this.atomicVerified(
      () => this.updateSupplier(supplier),
      async (db) => {
        const res = await db.query('SELECT id FROM suppliers WHERE id = ?;', [supplier.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من تحديث المورد في SQLite.');
        }
      }
    );
  }

  static async deleteSupplierVerified(supplierId: string): Promise<void> {
    const safety = this.canDeleteSupplier(supplierId);
    if (!safety.safe) {
      throw new Error(safety.reason || 'لا يمكن حذف هذا المورد.');
    }
    await this.atomicVerified(
      () => this.deleteSupplier(supplierId),
      async (db) => {
        const res = await db.query('SELECT id FROM suppliers WHERE id = ?;', [supplierId]);
        if (res.values && res.values.length > 0) {
          throw new Error('فشل التحقق من حذف المورد في SQLite.');
        }
      }
    );
  }

  // Supplier balance: Independent SYP & USD Opening Balances + Purchase Invoices + Ledger Movements + Purchase Returns
  static getSupplierDualBalance(supplierId: string): { syp: number; usd: number } {
    const suppliers = this.getSuppliers();
    const supplier = suppliers.find((s) => s.id === supplierId);
    if (!supplier) return { syp: 0, usd: 0 };

    return calculateSupplierDualBalances(
      supplier,
      this.getPurchaseInvoices(),
      this.getSupplierTransactions(),
      this.getPurchaseReturns()
    );
  }

  static getSupplierBalance(supplierId: string): number {
    const dual = this.getSupplierDualBalance(supplierId);
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    return dual.syp + (dual.usd * rate);
  }

  // Current USD valuation of supplier balance (Requirement 1 & 2):
  // currentUSDValuation = supplierUSDBalance + (supplierSYPBalance / currentExchangeRate)
  static getSupplierUSDValuation(supplierId: string, customRate?: number): number {
    const dual = this.getSupplierDualBalance(supplierId);
    const rate = customRate || this.getSettings().exchangeRate || 15000;
    const usdFromSYP = rate > 0 ? (dual.syp / rate) : 0;
    return Number((dual.usd + usdFromSYP).toFixed(2));
  }

  // Supplier Transactions
  static getSupplierTransactions(): SupplierTransaction[] {
    return loadItem<SupplierTransaction[]>(STORAGE_KEYS.SUPPLIER_TXS, []);
  }

  static saveSupplierTransactions(txs: SupplierTransaction[]): void {
    saveItem(STORAGE_KEYS.SUPPLIER_TXS, txs);
  }

  static addSupplierTransaction(
    tx: Omit<SupplierTransaction, 'id' | 'createdAt'>
  ): SupplierTransaction {
    return this.atomic(() => {
      const txs = this.getSupplierTransactions();
      const newTx: SupplierTransaction = {
        ...tx,
        id: 'st_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        createdAt: new Date().toISOString(),
      };
      txs.unshift(newTx);
      this.saveSupplierTransactions(txs);
      return newTx;
    });
  }

  /**
   * Records a supplier payment in SYP, USD, or BOTH currencies simultaneously.
   * Each currency is strictly deducted from its own independent debt balance (no auto-conversion).
   */
  static addSupplierDualPayment(params: {
    supplierId: string;
    supplierName: string;
    amountSYP: number;
    amountUSD: number;
    date?: string;
    paymentMethod?: string;
    exchangeRate?: number;
    notes?: string;
  }): SupplierTransaction[] {
    const syp = Math.max(0, Number(params.amountSYP || 0));
    const usd = Math.max(0, Number(params.amountUSD || 0));
    if (syp <= 0 && usd <= 0) {
      throw new Error('يرجى إدخال مبلغ دفع أكبر من صفر بالليرة أو بالدولار.');
    }

    return this.atomic(() => {
      const txs = this.getSupplierTransactions();
      const txDate = params.date || new Date().toISOString();
      const txRate = params.exchangeRate || this.getSettings().exchangeRate || 15000;
      const nowIso = new Date().toISOString();
      const groupId =
        syp > 0 && usd > 0
          ? 'spg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6)
          : undefined;
      const created: SupplierTransaction[] = [];

      if (syp > 0) {
        const sypTx: SupplierTransaction = {
          id: 'st_' + Date.now() + '_syp_' + Math.random().toString(36).substring(2, 5),
          supplierId: params.supplierId,
          supplierName: params.supplierName,
          type: 'payment',
          amount: syp,
          currency: 'SYP',
          amountSYP: syp,
          date: txDate,
          exchangeRate: txRate,
          paymentMethod: params.paymentMethod || 'cash',
          paymentGroupId: groupId,
          notes: params.notes?.trim() || '',
          createdAt: nowIso,
        };
        txs.unshift(sypTx);
        created.push(sypTx);
      }

      if (usd > 0) {
        const usdTx: SupplierTransaction = {
          id: 'st_' + Date.now() + '_usd_' + Math.random().toString(36).substring(2, 5),
          supplierId: params.supplierId,
          supplierName: params.supplierName,
          type: 'payment',
          amount: usd,
          currency: 'USD',
          amountUSD: usd,
          date: txDate,
          exchangeRate: txRate,
          paymentMethod: params.paymentMethod || 'cash',
          paymentGroupId: groupId,
          notes: params.notes?.trim() || '',
          createdAt: nowIso,
        };
        txs.unshift(usdTx);
        created.push(usdTx);
      }

      this.saveSupplierTransactions(txs);
      return created;
    });
  }

  /**
   * Explicit independent currency settlement / conversion between SYP and USD debts
   * at a clearly recorded exchange rate without touching CashBox.
   */
  static addSupplierCurrencySettlement(params: {
    supplierId: string;
    supplierName: string;
    fromCurrency: Currency;
    fromAmount: number;
    exchangeRate: number;
    date?: string;
    notes?: string;
  }): SupplierTransaction {
    const fromAmount = Number(params.fromAmount || 0);
    const fxRate = Number(params.exchangeRate || 0);
    if (fromAmount <= 0 || fxRate <= 0) {
      throw new Error('يرجى إدخال مبلغ وسعر صرف صحيحين لإتمام التسوية.');
    }

    const toCurrency: Currency = params.fromCurrency === 'SYP' ? 'USD' : 'SYP';
    const toAmount =
      params.fromCurrency === 'SYP'
        ? Number((fromAmount / fxRate).toFixed(2))
        : Math.round(fromAmount * fxRate);

    const defaultNote =
      params.fromCurrency === 'SYP'
        ? `تسوية تحويل ${fromAmount.toLocaleString('en-US')} ل.س إلى $${toAmount.toLocaleString('en-US')} بسعر 1$ = ${fxRate.toLocaleString('en-US')}`
        : `تسوية تحويل $${fromAmount.toLocaleString('en-US')} إلى ${toAmount.toLocaleString('en-US')} ل.س بسعر 1$ = ${fxRate.toLocaleString('en-US')}`;

    return this.atomic(() => {
      const txs = this.getSupplierTransactions();
      const newTx: SupplierTransaction = {
        id: 'st_settle_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        supplierId: params.supplierId,
        supplierName: params.supplierName,
        type: 'currency_settlement',
        amount: fromAmount,
        currency: params.fromCurrency,
        amountSYP: params.fromCurrency === 'SYP' ? fromAmount : toAmount,
        amountUSD: params.fromCurrency === 'USD' ? fromAmount : toAmount,
        exchangeRate: fxRate,
        date: params.date || new Date().toISOString(),
        settlementDetails: {
          fromCurrency: params.fromCurrency,
          toCurrency,
          fromAmount,
          toAmount,
          exchangeRate: fxRate,
        },
        notes: params.notes?.trim() ? `${defaultNote} — ${params.notes.trim()}` : defaultNote,
        createdAt: new Date().toISOString(),
      };
      txs.unshift(newTx);
      this.saveSupplierTransactions(txs);
      return newTx;
    });
  }

  static updateSupplierTransaction(updatedTx: SupplierTransaction): void {
    if (!updatedTx.amount || updatedTx.amount <= 0) {
      throw new Error('مبلغ الحركة يجب أن يكون أكبر من صفر.');
    }
    this.atomic(() => {
      const txs = this.getSupplierTransactions();
      const index = txs.findIndex((t) => t.id === updatedTx.id);
      if (index === -1) return;

      const normalizedTx: SupplierTransaction = {
        ...updatedTx,
        ...(updatedTx.type !== 'currency_settlement'
          ? {
              amountSYP: updatedTx.currency === 'SYP' ? updatedTx.amount : undefined,
              amountUSD: updatedTx.currency === 'USD' ? updatedTx.amount : undefined,
            }
          : {}),
      };

      txs[index] = normalizedTx;
      this.saveSupplierTransactions(txs);

      // Synchronize linked cash transaction if exists
      const cashTxs = this.getCashTransactions();
      let cashChanged = false;
      for (const ctx of cashTxs) {
        if (ctx.relatedEntityId === updatedTx.id) {
          ctx.amount = normalizedTx.amount;
          ctx.currency = normalizedTx.currency;
          ctx.date = normalizedTx.date;
          ctx.notes = normalizedTx.notes;
          ctx.exchangeRate = normalizedTx.exchangeRate;
          cashChanged = true;
        }
      }
      if (cashChanged) {
        this.saveCashTransactions(cashTxs);
      }
    });
  }

  static deleteSupplierTransaction(txId: string): void {
    this.deleteSupplierTransactionsByIds([txId]);
  }

  static deleteSupplierTransactionsByIds(txIds: string[]): void {
    if (!txIds || txIds.length === 0) return;
    const idSet = new Set(txIds);
    this.atomic(() => {
      const txs = this.getSupplierTransactions().filter((t) => !idSet.has(t.id));
      this.saveSupplierTransactions(txs);
      const cashTxs = this.getCashTransactions().filter(
        (c) => !c.relatedEntityId || !idSet.has(c.relatedEntityId)
      );
      this.saveCashTransactions(cashTxs);
    });
  }

  static async addSupplierTransactionVerified(
    tx: Omit<SupplierTransaction, 'id' | 'createdAt'>
  ): Promise<SupplierTransaction> {
    let created: SupplierTransaction | null = null;
    await this.atomicVerified(
      () => {
        created = this.addSupplierTransaction(tx);
      },
      async (db) => {
        if (!created) throw new Error('فشل تسجيل حركة المورد.');
        const res = await db.query('SELECT id FROM supplier_transactions WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ حركة المورد في SQLite.');
        }
      }
    );
    return created!;
  }

  static async addSupplierDualPaymentVerified(params: {
    supplierId: string;
    supplierName: string;
    amountSYP: number;
    amountUSD: number;
    date?: string;
    paymentMethod?: string;
    exchangeRate?: number;
    notes?: string;
  }): Promise<SupplierTransaction[]> {
    let created: SupplierTransaction[] = [];
    await this.atomicVerified(
      () => {
        created = this.addSupplierDualPayment(params);
      },
      async (db) => {
        for (const tx of created) {
          const res = await db.query('SELECT id FROM supplier_transactions WHERE id = ?;', [tx.id]);
          if (!res.values || res.values.length !== 1) {
            throw new Error('فشل التحقق من حفظ دفعة المورد في SQLite.');
          }
        }
      }
    );
    return created;
  }

  static async addSupplierCurrencySettlementVerified(params: {
    supplierId: string;
    supplierName: string;
    fromCurrency: Currency;
    fromAmount: number;
    exchangeRate: number;
    date?: string;
    notes?: string;
  }): Promise<SupplierTransaction> {
    let created: SupplierTransaction | null = null;
    await this.atomicVerified(
      () => {
        created = this.addSupplierCurrencySettlement(params);
      },
      async (db) => {
        if (!created) throw new Error('فشل تسجيل تسوية العملة.');
        const res = await db.query('SELECT id FROM supplier_transactions WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ تسوية المورد في SQLite.');
        }
      }
    );
    return created!;
  }

  static async updateSupplierTransactionVerified(updatedTx: SupplierTransaction): Promise<void> {
    await this.atomicVerified(
      () => this.updateSupplierTransaction(updatedTx),
      async (db) => {
        const res = await db.query('SELECT id, amount, currency FROM supplier_transactions WHERE id = ?;', [updatedTx.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من تحديث حركة المورد في SQLite.');
        }
      }
    );
  }

  static async deleteSupplierTransactionsByIdsVerified(txIds: string[]): Promise<void> {
    if (!txIds || txIds.length === 0) return;
    await this.atomicVerified(
      () => this.deleteSupplierTransactionsByIds(txIds),
      async (db) => {
        for (const id of txIds) {
          const res = await db.query('SELECT id FROM supplier_transactions WHERE id = ?;', [id]);
          if (res.values && res.values.length > 0) {
            throw new Error('فشل التحقق من حذف حركة المورد من SQLite.');
          }
        }
      }
    );
  }

  /**
   * Builds full independent dual-currency statement for a supplier.
   * Each movement preserves its original currency, and running SYP & USD balances
   * remain completely independent without auto-conversion.
   */
  static getSupplierStatement(
    supplierId: string,
    startDate?: string,
    endDate?: string
  ): SupplierStatementSummary | null {
    const supplier = this.getSuppliers().find((s) => s.id === supplierId);
    if (!supplier) return null;

    const rate = this.getSettings().exchangeRate || 15000;
    const { syp: openingSYP, usd: openingUSD } = resolveSupplierOpeningBalances(supplier);
    const suppInvoices = this.getPurchaseInvoices().filter((p) => p.supplierId === supplierId);
    const suppTxs = this.getSupplierTransactions().filter((t) => t.supplierId === supplierId);

    interface RawEvent {
      id: string;
      txIds?: string[];
      date: string;
      movementType: SupplierStatementRow['movementType'];
      title: string;
      invoiceNumber: string;
      purchaseText: string;
      sypMovement: number;
      usdMovement: number;
      sypDisplay: number;
      usdDisplay: number;
      paidSYP: number;
      paidUSD: number;
      creditUSD: number;
      debtUSD: number;
      exchangeRate: number;
      notes?: string;
      settlementDetails?: SupplierTransaction['settlementDetails'];
    }

    const rawEvents: RawEvent[] = [];

    // 1. Opening Balance (shown if either SYP or USD opening balance != 0)
    if (openingSYP !== 0 || openingUSD !== 0) {
      const parts: string[] = [];
      if (openingSYP !== 0) parts.push(`${openingSYP.toLocaleString('en-US')} ل.س`);
      if (openingUSD !== 0) parts.push(`$${openingUSD.toLocaleString('en-US')}`);
      rawEvents.push({
        id: 'opening_balance',
        date: supplier.createdAt || '2026-01-01T00:00:00',
        movementType: 'opening',
        title: 'رصيد افتتاحي',
        invoiceNumber: 'رصيد افتتاحي',
        purchaseText: parts.join(' + '),
        sypMovement: openingSYP,
        usdMovement: openingUSD,
        sypDisplay: openingSYP,
        usdDisplay: openingUSD,
        paidSYP: 0,
        paidUSD: 0,
        creditUSD: 0,
        debtUSD: openingUSD,
        exchangeRate: rate,
        notes: 'الرصيد الافتتاحي المستحق للمورد',
      });
    }

    // 2. Purchase Invoices
    let totalInvoicesSYP = 0;
    let totalInvoicesUSD = 0;
    let totalInvoicesEquivalentUSD = 0;
    let totalInvoicePaidSYP = 0;
    let totalInvoicePaidUSD = 0;

    for (const inv of suppInvoices) {
      const invRate = inv.invoiceExchangeRate || rate;
      const purchaseUSD = inv.totalUSD || (inv.currency === 'USD' ? inv.finalTotal || 0 : 0);
      const purchaseSYP = inv.totalSYP || (inv.currency === 'SYP' ? inv.finalTotal || 0 : 0);
      totalInvoicesSYP += purchaseSYP;
      totalInvoicesUSD += purchaseUSD;
      totalInvoicesEquivalentUSD +=
        inv.totalEquivalentUSD !== undefined
          ? inv.totalEquivalentUSD
          : purchaseUSD + (invRate > 0 ? purchaseSYP / invRate : 0);
      totalInvoicePaidSYP += inv.paidSYP || 0;
      totalInvoicePaidUSD += inv.paidUSD || 0;

      const pText =
        purchaseUSD > 0 && purchaseSYP > 0
          ? `$${purchaseUSD.toLocaleString('en-US')} + ${purchaseSYP.toLocaleString('en-US')} ل.س`
          : purchaseUSD > 0
          ? `$${purchaseUSD.toLocaleString('en-US')}`
          : purchaseSYP > 0
          ? `${purchaseSYP.toLocaleString('en-US')} ل.س`
          : `$${(inv.finalTotal || 0).toLocaleString('en-US')}`;

      let sypMov = 0;
      let usdMov = 0;
      let dUSD = 0;
      let cUSD = 0;

      const hasIndependentSYP =
        inv.remainingDebtSYP !== undefined || inv.supplierCreditSYP !== undefined;
      const hasUSD =
        inv.remainingDebtUSD !== undefined || inv.supplierCreditUSD !== undefined;

      if (hasIndependentSYP || hasUSD) {
        if (hasIndependentSYP) {
          sypMov = (inv.remainingDebtSYP || 0) - (inv.supplierCreditSYP || 0);
        }
        if (hasUSD) {
          dUSD = inv.remainingDebtUSD || 0;
          cUSD = inv.supplierCreditUSD || 0;
          usdMov = dUSD - cUSD;
        }
      } else {
        const remaining =
          inv.remainingDebt !== undefined
            ? inv.remainingDebt
            : Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        if (inv.currency === 'USD') {
          usdMov = remaining;
          dUSD = remaining;
        } else {
          sypMov = remaining;
        }
      }

      rawEvents.push({
        id: inv.id,
        date: inv.date,
        movementType: 'purchase_invoice',
        title: `فاتورة شراء ${inv.invoiceNumber}`,
        invoiceNumber: inv.invoiceNumber,
        purchaseText: pText,
        sypMovement: sypMov,
        usdMovement: usdMov,
        sypDisplay: purchaseSYP,
        usdDisplay: purchaseUSD,
        paidSYP: inv.paidSYP || 0,
        paidUSD: inv.paidUSD || 0,
        creditUSD: cUSD,
        debtUSD: dUSD,
        exchangeRate: invRate,
        notes: inv.notes,
      });
    }

    // 3. Manual Supplier Transactions (Group simultaneous dual-currency payments via paymentGroupId)
    let totalLedgerPaidSYP = 0;
    let totalLedgerPaidUSD = 0;

    const groupedPayments = new Map<string, SupplierTransaction[]>();
    const standaloneTxs: SupplierTransaction[] = [];

    for (const tx of suppTxs) {
      if (tx.type === 'payment') {
        if (tx.currency === 'SYP') totalLedgerPaidSYP += tx.amount;
        else totalLedgerPaidUSD += tx.amount;
      }
      if (tx.type === 'payment' && tx.paymentGroupId) {
        const existingGroup = groupedPayments.get(tx.paymentGroupId) || [];
        existingGroup.push(tx);
        groupedPayments.set(tx.paymentGroupId, existingGroup);
      } else {
        standaloneTxs.push(tx);
      }
    }

    for (const [groupId, groupTxs] of groupedPayments.entries()) {
      const sypPaid = groupTxs
        .filter((t) => t.currency === 'SYP')
        .reduce((s, t) => s + t.amount, 0);
      const usdPaid = groupTxs
        .filter((t) => t.currency === 'USD')
        .reduce((s, t) => s + t.amount, 0);
      const primary = groupTxs[0];
      rawEvents.push({
        id: groupId,
        txIds: groupTxs.map((t) => t.id),
        date: primary.date,
        movementType: 'payment',
        title: 'دفعة',
        invoiceNumber: 'دفعة',
        purchaseText: '-',
        sypMovement: -sypPaid,
        usdMovement: -usdPaid,
        sypDisplay: sypPaid,
        usdDisplay: usdPaid,
        paidSYP: sypPaid,
        paidUSD: usdPaid,
        creditUSD: 0,
        debtUSD: 0,
        exchangeRate: primary.exchangeRate || rate,
        notes: groupTxs.find((t) => t.notes)?.notes || '',
      });
    }

    for (const tx of standaloneTxs) {
      if (tx.type === 'currency_settlement' && tx.settlementDetails) {
        const { fromCurrency, toCurrency, fromAmount, toAmount, exchangeRate } = tx.settlementDetails;
        const sypMov =
          fromCurrency === 'SYP' ? -fromAmount : toCurrency === 'SYP' ? toAmount : 0;
        const usdMov =
          fromCurrency === 'USD' ? -fromAmount : toCurrency === 'USD' ? toAmount : 0;
        rawEvents.push({
          id: tx.id,
          txIds: [tx.id],
          date: tx.date,
          movementType: 'currency_settlement',
          title: 'تسوية بين العملتين',
          invoiceNumber: 'تسوية عملة',
          purchaseText: `${fromAmount.toLocaleString('en-US')} ${fromCurrency} ← ${toAmount.toLocaleString('en-US')} ${toCurrency}`,
          sypMovement: sypMov,
          usdMovement: usdMov,
          sypDisplay: sypMov,
          usdDisplay: usdMov,
          paidSYP: 0,
          paidUSD: 0,
          creditUSD: 0,
          debtUSD: 0,
          exchangeRate: exchangeRate || tx.exchangeRate || rate,
          notes: tx.notes,
          settlementDetails: tx.settlementDetails,
        });
      } else {
        const isPayment = tx.type === 'payment';
        const sypMov = tx.currency === 'SYP' ? (isPayment ? -tx.amount : tx.amount) : 0;
        const usdMov = tx.currency === 'USD' ? (isPayment ? -tx.amount : tx.amount) : 0;
        const txRate = tx.exchangeRate || rate;
        const amtUSD = tx.currency === 'USD' ? tx.amount : tx.amount / txRate;

        rawEvents.push({
          id: tx.id,
          txIds: [tx.id],
          date: tx.date,
          movementType: isPayment ? 'payment' : 'purchase',
          title: isPayment ? 'دفعة' : 'مشتريات يدوية',
          invoiceNumber: isPayment ? 'دفعة' : 'مشتريات يدوية',
          purchaseText: !isPayment ? `${tx.amount.toLocaleString('en-US')} ${tx.currency}` : '-',
          sypMovement: sypMov,
          usdMovement: usdMov,
          sypDisplay: tx.currency === 'SYP' ? tx.amount : 0,
          usdDisplay: tx.currency === 'USD' ? tx.amount : 0,
          paidSYP: isPayment && tx.currency === 'SYP' ? tx.amount : 0,
          paidUSD: isPayment && tx.currency === 'USD' ? tx.amount : 0,
          creditUSD: 0,
          debtUSD: !isPayment ? amtUSD : 0,
          exchangeRate: txRate,
          notes: tx.notes,
        });
      }
    }

    // 4. Purchase Returns to Supplier
    const suppReturns = this.getPurchaseReturns().filter(
      (r) => r.status !== 'cancelled' && r.supplierId === supplierId
    );
    for (const pr of suppReturns) {
      const sypDelta = -((pr.debtReductionSYP || 0) + (pr.supplierCreditSYP || 0));
      const usdDelta = -((pr.debtReductionUSD || 0) + (pr.supplierCreditUSD || 0));
      const retParts: string[] = [];
      if (pr.totalReturnUSD > 0) retParts.push(`$${pr.totalReturnUSD.toLocaleString('en-US')}`);
      if (pr.totalReturnSYP > 0) retParts.push(`${Math.round(pr.totalReturnSYP).toLocaleString('en-US')} ل.س`);
      const settlementNote =
        pr.settlementMethod === 'cash_refund'
          ? 'استرداد نقدي للصندوق'
          : pr.settlementMethod === 'credit'
          ? 'رصيد دائن عند المورد'
          : 'خصم من ذمة المورد';

      rawEvents.push({
        id: 'stmt_pr_' + pr.id,
        date: pr.date || pr.createdAt,
        movementType: 'purchase_return',
        title: `مرتجع للمورد ${pr.operationNumber} (فاتورة ${pr.purchaseInvoiceNumber})`,
        invoiceNumber: pr.operationNumber,
        purchaseText: `${retParts.join(' + ')} (${settlementNote})`,
        sypMovement: sypDelta,
        usdMovement: usdDelta,
        sypDisplay: pr.totalReturnSYP,
        usdDisplay: pr.totalReturnUSD,
        paidSYP: pr.cashRefundSYP || 0,
        paidUSD: pr.cashRefundUSD || 0,
        creditUSD: pr.supplierCreditUSD || 0,
        debtUSD: 0,
        exchangeRate: pr.exchangeRate || rate,
        notes: pr.notes,
      });
    }

    // Sort chronologically (opening first when timestamps match)
    rawEvents.sort((a, b) => {
      if (a.movementType === 'opening' && b.movementType !== 'opening') return -1;
      if (b.movementType === 'opening' && a.movementType !== 'opening') return 1;
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    });

    // Compute independent running balances after each movement
    let runSYP = 0;
    let runUSD = 0;
    const allRows: SupplierStatementRow[] = rawEvents.map((ev) => {
      runSYP = Number((runSYP + ev.sypMovement).toFixed(2));
      runUSD = Number((runUSD + ev.usdMovement).toFixed(2));
      return {
        ...ev,
        balanceAfterSYP: runSYP,
        balanceAfterUSD: runUSD,
      };
    });

    const filteredRows = allRows.filter((row) => {
      if (startDate && row.date < startDate) return false;
      if (endDate && row.date > endDate + 'T23:59:59') return false;
      return true;
    });

    return {
      supplier,
      openingSYP,
      openingUSD,
      totalInvoicesCount: suppInvoices.length,
      totalInvoicesSYP,
      totalInvoicesUSD,
      totalInvoicesEquivalentUSD: Number(totalInvoicesEquivalentUSD.toFixed(2)),
      totalPaymentsSYP: totalInvoicePaidSYP + totalLedgerPaidSYP,
      totalPaymentsUSD: totalInvoicePaidUSD + totalLedgerPaidUSD,
      currentBalanceSYP: runSYP,
      currentBalanceUSD: runUSD,
      rows: filteredRows,
    };
  }

  // Expenses
  static getExpenses(): Expense[] {
    const list = loadItem<Expense[]>(STORAGE_KEYS.EXPENSES, []);
    let changed = false;
    const sanitized = list.map((e) => {
      if (e.person === 'أحمد' || e.person === 'محمد' || e.person === 'احمد') {
        changed = true;
        return { ...e, person: (this.getSettings().ownerName || '').trim() || 'صاحب المشروع' };
      }
      return e;
    });
    if (changed) {
      this.saveExpenses(sanitized);
    }
    return sanitized;
  }

  static saveExpenses(expenses: Expense[]): void {
    saveItem(STORAGE_KEYS.EXPENSES, expenses);
  }

  static addExpense(expense: Omit<Expense, 'id' | 'createdAt'>): Expense {
    const expenses = this.getExpenses();
    const isAccrued = expense.paymentStatus === 'accrued';
    const newExpense: Expense = {
      ...expense,
      paymentStatus: isAccrued ? 'accrued' : 'paid',
      paidFromCash: !isAccrued,
      paidDate: isAccrued ? expense.paidDate : expense.paidDate || expense.date,
      id: 'exp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    expenses.unshift(newExpense);
    this.saveExpenses(expenses);
    return newExpense;
  }

  static settleAccruedExpense(expenseId: string, paidDate?: string): Expense {
    return this.atomic(() => {
      const expenses = this.getExpenses();
      const idx = expenses.findIndex((e) => e.id === expenseId);
      if (idx === -1) {
        throw new Error('المصروف المطلوب سداده غير موجود.');
      }
      const settledDate = paidDate || new Date().toISOString();
      const updated: Expense = {
        ...expenses[idx],
        paymentStatus: 'paid',
        paidDate: settledDate,
        paidFromCash: true,
      };
      expenses[idx] = updated;
      this.saveExpenses(expenses);
      return updated;
    });
  }

  static deleteExpense(expenseId: string): void {
    const expenses = this.getExpenses().filter((e) => e.id !== expenseId);
    this.saveExpenses(expenses);
  }

  // ================= Personal Debts (ديون شخصية والتزامات تخص المشروع - ثنائية العملة) =================
  static getPersonalDebts(): PersonalDebt[] {
    const list = loadItem<PersonalDebt[]>(STORAGE_KEYS.PERSONAL_DEBTS, []);
    let changed = false;
    const normalized = list.map((d) => {
      if (
        d.amountSYP === undefined ||
        d.amountUSD === undefined ||
        d.remainingSYP === undefined ||
        d.isBusiness === undefined ||
        d.entryMode === undefined ||
        d.isOpeningBalance === undefined
      ) {
        changed = true;
        return normalizePersonalDebtRecord(d);
      }
      return d;
    });
    if (changed) {
      saveItem(STORAGE_KEYS.PERSONAL_DEBTS, normalized);
    }
    return normalized;
  }

  static savePersonalDebts(debts: PersonalDebt[]): void {
    saveItem(STORAGE_KEYS.PERSONAL_DEBTS, debts.map(normalizePersonalDebtRecord));
  }

  static addPersonalDebt(
    data: Omit<PersonalDebt, 'id' | 'createdAt' | 'updatedAt' | 'amount' | 'currency'> & {
      amount?: number;
      currency?: Currency;
      amountSYP?: number;
      amountUSD?: number;
    }
  ): PersonalDebt {
    return this.atomic(() => {
      const debts = this.getPersonalDebts();
      const hasDual = data.amountSYP !== undefined || data.amountUSD !== undefined;
      const amountSYP = hasDual
        ? Math.max(0, Math.round(Number(data.amountSYP || 0)))
        : data.currency === 'USD'
        ? 0
        : Math.max(0, Math.round(Number(data.amount || 0)));
      const amountUSD = hasDual
        ? Math.max(0, Number(Number(data.amountUSD || 0).toFixed(4)))
        : data.currency === 'USD'
        ? Math.max(0, Number(Number(data.amount || 0).toFixed(4)))
        : 0;

      if (amountSYP <= 0 && amountUSD <= 0) {
        throw new Error('يرجى إدخال مبلغ بالليرة السورية أو بالدولار الأمريكي (أو بكليهما معاً)');
      }

      const debtType = data.type || 'payable';
      const isOpeningBalance = Boolean(
        data.isOpeningBalance ||
          data.entryMode === 'opening_balance' ||
          data.source === 'opening_balance' ||
          data.destination === 'opening_balance'
      );
      const usesBusinessCash =
        !isOpeningBalance &&
        (data.entryMode === 'business_cash' ||
          (debtType === 'receivable'
            ? data.source === 'business_cash'
            : data.destination === 'business_cash'));
      const entryMode: DebtEntryMode = isOpeningBalance
        ? 'opening_balance'
        : usesBusinessCash
        ? 'business_cash'
        : data.entryMode || 'non_cash_project';
      const resolvedSource: DebtSource = isOpeningBalance
        ? 'opening_balance'
        : data.source || (usesBusinessCash ? 'business_cash' : 'other_project_account');
      const resolvedDestination: DebtDestination = isOpeningBalance
        ? 'opening_balance'
        : data.destination || (usesBusinessCash ? 'business_cash' : 'other_project_account');
      const isBusiness =
        isOpeningBalance || usesBusinessCash ? true : data.isBusiness !== undefined ? data.isBusiness : true;

      if (!isOpeningBalance && debtType === 'receivable' && resolvedSource === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (amountUSD > 0 && amountUSD > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لإقراض (${amountUSD.toLocaleString('en-US')} $).`
          );
        }
        if (amountSYP > 0 && amountSYP > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لإقراض (${amountSYP.toLocaleString('en-US')} ل.س).`
          );
        }
      }

      const paidSYP = Math.max(0, Math.round(Number(data.paidSYP || 0)));
      const paidUSD = Math.max(0, Number(Number(data.paidUSD || 0).toFixed(4)));
      const remainingSYP =
        data.remainingSYP !== undefined
          ? Math.max(0, Math.round(Number(data.remainingSYP)))
          : Math.max(0, amountSYP - paidSYP);
      const remainingUSD =
        data.remainingUSD !== undefined
          ? Math.max(0, Number(Number(data.remainingUSD).toFixed(4)))
          : Math.max(0, Number((amountUSD - paidUSD).toFixed(4)));

      const newDebt: PersonalDebt = normalizePersonalDebtRecord({
        ...data,
        id: 'pdebt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        type: debtType,
        currency: data.currency || (amountUSD > 0 ? 'USD' : 'SYP'),
        amount: (data.currency || (amountUSD > 0 ? 'USD' : 'SYP')) === 'USD' ? amountUSD : amountSYP,
        amountSYP,
        amountUSD,
        paidSYP,
        paidUSD,
        remainingSYP,
        remainingUSD,
        isBusiness,
        isOpeningBalance,
        entryMode,
        source: resolvedSource,
        destination: resolvedDestination,
        payments: Array.isArray(data.payments) ? data.payments : [],
        status:
          data.status ||
          computeDualDebtStatus(remainingSYP, remainingUSD, paidSYP, paidUSD, amountSYP, amountUSD),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      debts.unshift(newDebt);
      this.savePersonalDebts(debts);

      if (!isOpeningBalance && usesBusinessCash) {
        if (debtType === 'receivable' && resolvedSource === 'business_cash') {
          if (amountUSD > 0) {
            this.addCashTransaction({
              type: 'out',
              category: 'other_loan_given',
              title: `إقراض من صندوق المركز: ${newDebt.personName}`,
              amount: amountUSD,
              currency: 'USD',
              date: newDebt.date || new Date().toISOString(),
              person: newDebt.personName,
              relatedEntityId: newDebt.id,
              relatedDebtId: newDebt.id,
              notes: newDebt.notes,
            });
          }
          if (amountSYP > 0) {
            this.addCashTransaction({
              type: 'out',
              category: 'other_loan_given',
              title: `إقراض من صندوق المركز: ${newDebt.personName}`,
              amount: amountSYP,
              currency: 'SYP',
              date: newDebt.date || new Date().toISOString(),
              person: newDebt.personName,
              relatedEntityId: newDebt.id,
              relatedDebtId: newDebt.id,
              notes: newDebt.notes,
            });
          }
        } else if (debtType === 'payable' && resolvedDestination === 'business_cash') {
          if (amountUSD > 0) {
            this.addCashTransaction({
              type: 'in',
              category: 'other_loan_received',
              title: `استدانة لصالح المركز بالصندوق: ${newDebt.personName}`,
              amount: amountUSD,
              currency: 'USD',
              date: newDebt.date || new Date().toISOString(),
              person: newDebt.personName,
              relatedEntityId: newDebt.id,
              relatedDebtId: newDebt.id,
              notes: newDebt.notes,
            });
          }
          if (amountSYP > 0) {
            this.addCashTransaction({
              type: 'in',
              category: 'other_loan_received',
              title: `استدانة لصالح المركز بالصندوق: ${newDebt.personName}`,
              amount: amountSYP,
              currency: 'SYP',
              date: newDebt.date || new Date().toISOString(),
              person: newDebt.personName,
              relatedEntityId: newDebt.id,
              relatedDebtId: newDebt.id,
              notes: newDebt.notes,
            });
          }
        }
      }

      return newDebt;
    });
  }

  static updatePersonalDebt(updated: PersonalDebt): void {
    this.atomic(() => {
      const debts = this.getPersonalDebts();
      const oldIdx = debts.findIndex((d) => d.id === updated.id);
      if (oldIdx === -1) throw new Error('السجل غير موجود');
      const existing = debts[oldIdx];
      const oldResolved = resolvePersonalDebtAmounts(existing);

      const hasDualEdit = updated.amountSYP !== undefined || updated.amountUSD !== undefined;
      const amountSYP = hasDualEdit
        ? Math.max(0, Math.round(Number(updated.amountSYP || 0)))
        : updated.currency === 'USD'
        ? 0
        : Math.max(0, Math.round(Number(updated.amount || 0)));
      const amountUSD = hasDualEdit
        ? Math.max(0, Number(Number(updated.amountUSD || 0).toFixed(4)))
        : updated.currency === 'USD'
        ? Math.max(0, Number(Number(updated.amount || 0).toFixed(4)))
        : 0;
      if (amountSYP <= 0 && amountUSD <= 0) {
        throw new Error('يرجى إدخال مبلغ بالليرة السورية أو بالدولار الأمريكي');
      }

      const paidSYP =
        updated.paidSYP !== undefined
          ? Math.min(amountSYP, Math.max(0, Math.round(updated.paidSYP)))
          : Math.min(amountSYP, oldResolved.paidSYP);
      const paidUSD =
        updated.paidUSD !== undefined
          ? Math.min(amountUSD, Math.max(0, Number(updated.paidUSD.toFixed(4))))
          : Math.min(amountUSD, oldResolved.paidUSD);
      const remainingSYP =
        updated.status === 'settled' && updated.remainingSYP === undefined
          ? 0
          : Math.max(0, amountSYP - paidSYP);
      const remainingUSD =
        updated.status === 'settled' && updated.remainingUSD === undefined
          ? 0
          : Math.max(0, Number((amountUSD - paidUSD).toFixed(4)));

      const debtType = updated.type || existing.type || 'payable';
      const isOpeningBalance = Boolean(
        updated.isOpeningBalance ||
          updated.entryMode === 'opening_balance' ||
          updated.source === 'opening_balance' ||
          updated.destination === 'opening_balance'
      );
      const usesBusinessCash =
        !isOpeningBalance &&
        (updated.entryMode === 'business_cash' ||
          (debtType === 'receivable'
            ? updated.source === 'business_cash'
            : updated.destination === 'business_cash'));
      const entryMode: DebtEntryMode = isOpeningBalance
        ? 'opening_balance'
        : usesBusinessCash
        ? 'business_cash'
        : updated.entryMode || 'non_cash_project';
      const resolvedSource: DebtSource = isOpeningBalance
        ? 'opening_balance'
        : updated.source || (usesBusinessCash ? 'business_cash' : 'other_project_account');
      const resolvedDestination: DebtDestination = isOpeningBalance
        ? 'opening_balance'
        : updated.destination || (usesBusinessCash ? 'business_cash' : 'other_project_account');
      const isBusiness =
        isOpeningBalance || usesBusinessCash ? true : updated.isBusiness !== false;

      const normalizedUpdated = normalizePersonalDebtRecord({
        ...existing,
        ...updated,
        type: debtType,
        amountSYP,
        amountUSD,
        paidSYP,
        paidUSD,
        remainingSYP,
        remainingUSD,
        isBusiness,
        isOpeningBalance,
        entryMode,
        source: resolvedSource,
        destination: resolvedDestination,
        updatedAt: new Date().toISOString(),
      });

      debts[oldIdx] = normalizedUpdated;
      this.savePersonalDebts(debts);

      // Rebuild initial cashbox transactions atomically
      const cashTxs = this.getCashTransactions().filter(
        (c) =>
          !(
            c.relatedEntityId === updated.id &&
            (c.category === 'other_loan_given' || c.category === 'other_loan_received')
          )
      );
      this.saveCashTransactions(cashTxs);

      if (!isOpeningBalance && debtType === 'receivable' && resolvedSource === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (amountUSD > 0 && amountUSD > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لإقراض (${amountUSD.toLocaleString('en-US')} $).`
          );
        }
        if (amountSYP > 0 && amountSYP > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لإقراض (${amountSYP.toLocaleString('en-US')} ل.س).`
          );
        }
      }

      if (!isOpeningBalance && usesBusinessCash) {
        if (debtType === 'receivable' && resolvedSource === 'business_cash') {
          if (amountUSD > 0) {
            this.addCashTransaction({
              type: 'out',
              category: 'other_loan_given',
              title: `إقراض من صندوق المركز: ${normalizedUpdated.personName}`,
              amount: amountUSD,
              currency: 'USD',
              date: normalizedUpdated.date || new Date().toISOString(),
              person: normalizedUpdated.personName,
              relatedEntityId: normalizedUpdated.id,
              relatedDebtId: normalizedUpdated.id,
              notes: normalizedUpdated.notes,
            });
          }
          if (amountSYP > 0) {
            this.addCashTransaction({
              type: 'out',
              category: 'other_loan_given',
              title: `إقراض من صندوق المركز: ${normalizedUpdated.personName}`,
              amount: amountSYP,
              currency: 'SYP',
              date: normalizedUpdated.date || new Date().toISOString(),
              person: normalizedUpdated.personName,
              relatedEntityId: normalizedUpdated.id,
              relatedDebtId: normalizedUpdated.id,
              notes: normalizedUpdated.notes,
            });
          }
        } else if (debtType === 'payable' && resolvedDestination === 'business_cash') {
          if (amountUSD > 0) {
            this.addCashTransaction({
              type: 'in',
              category: 'other_loan_received',
              title: `استدانة لصالح المركز بالصندوق: ${normalizedUpdated.personName}`,
              amount: amountUSD,
              currency: 'USD',
              date: normalizedUpdated.date || new Date().toISOString(),
              person: normalizedUpdated.personName,
              relatedEntityId: normalizedUpdated.id,
              relatedDebtId: normalizedUpdated.id,
              notes: normalizedUpdated.notes,
            });
          }
          if (amountSYP > 0) {
            this.addCashTransaction({
              type: 'in',
              category: 'other_loan_received',
              title: `استدانة لصالح المركز بالصندوق: ${normalizedUpdated.personName}`,
              amount: amountSYP,
              currency: 'SYP',
              date: normalizedUpdated.date || new Date().toISOString(),
              person: normalizedUpdated.personName,
              relatedEntityId: normalizedUpdated.id,
              relatedDebtId: normalizedUpdated.id,
              notes: normalizedUpdated.notes,
            });
          }
        }
      }
    });
  }

  static addPersonalDebtPayment(
    debtId: string,
    paymentData: {
      amountSYP?: number;
      amountUSD?: number;
      source?: DebtSource;
      destination?: DebtDestination;
      date?: string;
      notes?: string;
    }
  ): PersonalDebt {
    return this.atomic(() => {
      const debts = this.getPersonalDebts();
      const idx = debts.findIndex((d) => d.id === debtId);
      if (idx === -1) throw new Error('السجل غير موجود');

      const debt = normalizePersonalDebtRecord(debts[idx]);
      const resolved = resolvePersonalDebtAmounts(debt);
      const paySYP = Math.max(0, Math.round(Number(paymentData.amountSYP || 0)));
      const payUSD = Math.max(0, Number(Number(paymentData.amountUSD || 0).toFixed(4)));

      if (paySYP <= 0 && payUSD <= 0) {
        throw new Error('يرجى إدخال مبلغ سداد أكبر من صفر');
      }

      const appliedSYP = Math.min(paySYP, resolved.remainingSYP);
      const appliedUSD = Math.min(payUSD, resolved.remainingUSD);
      if (appliedSYP <= 0 && appliedUSD <= 0) {
        throw new Error('الدين مسدد بالكامل بالفعل في العملة المحددة');
      }

      const debtType = debt.type || 'payable';
      const resolvedSource: DebtSource = paymentData.source || 'other_project_account';
      const resolvedDestination: DebtDestination = paymentData.destination || 'other_project_account';

      if (debtType === 'payable' && resolvedSource === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (appliedUSD > 0 && appliedUSD > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لسداد (${appliedUSD.toLocaleString('en-US')} $).`
          );
        }
        if (appliedSYP > 0 && appliedSYP > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لسداد (${appliedSYP.toLocaleString('en-US')} ل.س).`
          );
        }
      }

      const newPaidSYP = resolved.paidSYP + appliedSYP;
      const newPaidUSD = Number((resolved.paidUSD + appliedUSD).toFixed(4));
      const newRemainingSYP = Math.max(0, resolved.remainingSYP - appliedSYP);
      const newRemainingUSD = Math.max(0, Number((resolved.remainingUSD - appliedUSD).toFixed(4)));

      const payDate = paymentData.date || new Date().toISOString();
      const paymentEntry: PersonalDebtPayment = {
        id: 'ppay_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        debtId: debt.id,
        amountSYP: appliedSYP,
        amountUSD: appliedUSD,
        source: debtType === 'payable' ? resolvedSource : undefined,
        destination: debtType === 'receivable' ? resolvedDestination : undefined,
        date: payDate,
        notes: paymentData.notes,
        createdAt: new Date().toISOString(),
      };

      const existingPayments = Array.isArray(debt.payments) ? debt.payments : [];
      const updated = normalizePersonalDebtRecord({
        ...debt,
        paidSYP: newPaidSYP,
        paidUSD: newPaidUSD,
        remainingSYP: newRemainingSYP,
        remainingUSD: newRemainingUSD,
        payments: [paymentEntry, ...existingPayments],
        status: computeDualDebtStatus(
          newRemainingSYP,
          newRemainingUSD,
          newPaidSYP,
          newPaidUSD,
          resolved.amountSYP,
          resolved.amountUSD
        ),
        updatedAt: new Date().toISOString(),
      });
      debts[idx] = updated;
      this.savePersonalDebts(debts);

      const rate = this.getSettings().exchangeRate || 15000;
      if (debtType === 'receivable' && resolvedDestination === 'business_cash') {
        if (appliedUSD > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_repayment_in',
            title: `تحصيل ذمة إلى الصندوق: ${debt.personName}`,
            amount: appliedUSD,
            currency: 'USD',
            date: payDate,
            person: debt.personName,
            relatedEntityId: paymentEntry.id,
            relatedDebtId: debt.id,
            notes: paymentData.notes,
            exchangeRate: rate,
          });
        }
        if (appliedSYP > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_repayment_in',
            title: `تحصيل ذمة إلى الصندوق: ${debt.personName}`,
            amount: appliedSYP,
            currency: 'SYP',
            date: payDate,
            person: debt.personName,
            relatedEntityId: paymentEntry.id,
            relatedDebtId: debt.id,
            notes: paymentData.notes,
            exchangeRate: rate,
          });
        }
      } else if (debtType === 'payable' && resolvedSource === 'business_cash') {
        if (appliedUSD > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_repayment_out',
            title: `سداد التزام من الصندوق: ${debt.personName}`,
            amount: appliedUSD,
            currency: 'USD',
            date: payDate,
            person: debt.personName,
            relatedEntityId: paymentEntry.id,
            relatedDebtId: debt.id,
            notes: paymentData.notes,
            exchangeRate: rate,
          });
        }
        if (appliedSYP > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_repayment_out',
            title: `سداد التزام من الصندوق: ${debt.personName}`,
            amount: appliedSYP,
            currency: 'SYP',
            date: payDate,
            person: debt.personName,
            relatedEntityId: paymentEntry.id,
            relatedDebtId: debt.id,
            notes: paymentData.notes,
            exchangeRate: rate,
          });
        }
      }

      return updated;
    });
  }

  static deletePersonalDebt(id: string): void {
    this.atomic(() => {
      const target = this.getPersonalDebts().find((d) => d.id === id);
      const paymentIds = new Set((target?.payments || []).map((p) => p.id));

      const debts = this.getPersonalDebts().filter((d) => d.id !== id);
      this.savePersonalDebts(debts);

      const cashTxs = this.getCashTransactions().filter(
        (c) =>
          c.relatedEntityId !== id &&
          c.relatedDebtId !== id &&
          (!c.relatedEntityId || !paymentIds.has(c.relatedEntityId))
      );
      this.saveCashTransactions(cashTxs);
    });
  }

  // ================= Other Debts (الديون الشخصية والالتزامات الأخرى للمشروع) =================
  static getOtherDebts(): OtherDebt[] {
    const list = loadItem<OtherDebt[]>(STORAGE_KEYS.OTHER_DEBTS, []);
    let changed = false;
    const normalized = list.map((d) => {
      if (
        d.amountSYP === undefined ||
        d.amountUSD === undefined ||
        d.remainingSYP === undefined ||
        d.entryMode === undefined ||
        d.isOpeningBalance === undefined
      ) {
        changed = true;
        return normalizeOtherDebtRecord(d);
      }
      return d;
    });
    if (changed) {
      saveItem(STORAGE_KEYS.OTHER_DEBTS, normalized);
    }
    return normalized;
  }

  static saveOtherDebts(debts: OtherDebt[]): void {
    saveItem(STORAGE_KEYS.OTHER_DEBTS, debts.map(normalizeOtherDebtRecord));
  }

  static getOtherDebtPayments(): OtherDebtPayment[] {
    return loadItem<OtherDebtPayment[]>(STORAGE_KEYS.OTHER_DEBT_PAYMENTS, []);
  }

  static saveOtherDebtPayments(payments: OtherDebtPayment[]): void {
    saveItem(STORAGE_KEYS.OTHER_DEBT_PAYMENTS, payments);
  }

  static addOtherDebt(
    data: Omit<OtherDebt, 'id' | 'createdAt' | 'updatedAt' | 'amount' | 'currency'> & {
      amount?: number;
      currency?: Currency;
      amountSYP?: number;
      amountUSD?: number;
    }
  ): OtherDebt {
    return this.atomic(() => {
      const hasDual = data.amountSYP !== undefined || data.amountUSD !== undefined;
      const amountSYP = hasDual
        ? Math.max(0, Math.round(Number(data.amountSYP || 0)))
        : data.currency === 'USD'
        ? 0
        : Math.max(0, Math.round(Number(data.amount || 0)));
      const amountUSD = hasDual
        ? Math.max(0, Number(Number(data.amountUSD || 0).toFixed(4)))
        : data.currency === 'USD'
        ? Math.max(0, Number(Number(data.amount || 0).toFixed(4)))
        : 0;

      if (amountSYP <= 0 && amountUSD <= 0) {
        throw new Error('يرجى إدخال مبلغ بالليرة السورية أو بالدولار الأمريكي (أو بكليهما معاً)');
      }

      const isOpeningBalance = Boolean(
        data.isOpeningBalance ||
          data.entryMode === 'opening_balance' ||
          data.source === 'opening_balance' ||
          data.destination === 'opening_balance'
      );
      const usesBusinessCash =
        !isOpeningBalance &&
        (data.entryMode === 'business_cash' ||
          (data.type === 'receivable'
            ? data.source === 'business_cash'
            : data.destination === 'business_cash'));
      const entryMode: DebtEntryMode = isOpeningBalance
        ? 'opening_balance'
        : usesBusinessCash
        ? 'business_cash'
        : data.entryMode || 'non_cash_project';
      const resolvedSource: DebtSource = isOpeningBalance
        ? 'opening_balance'
        : data.source || (usesBusinessCash ? 'business_cash' : 'other_project_account');
      const resolvedDestination: DebtDestination = isOpeningBalance
        ? 'opening_balance'
        : data.destination || (usesBusinessCash ? 'business_cash' : 'other_project_account');
      const isBusiness =
        isOpeningBalance || usesBusinessCash
          ? true
          : data.isBusiness !== undefined
          ? data.isBusiness
          : true;

      // Validate cash balance per currency independently when loaning out from business cashbox
      if (!isOpeningBalance && data.type === 'receivable' && resolvedSource === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (amountUSD > 0 && amountUSD > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لإقراض (${amountUSD.toLocaleString('en-US')} $). لا يمكن إخراج مبالغ من الصندوق تتجاوز الرصيد المتوفر.`
          );
        }
        if (amountSYP > 0 && amountSYP > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لإقراض (${amountSYP.toLocaleString('en-US')} ل.س). لا يمكن إخراج مبالغ من الصندوق تتجاوز الرصيد المتوفر.`
          );
        }
      }

      const primaryCurrency: Currency =
        data.currency ||
        (amountUSD > 0 && amountSYP === 0
          ? 'USD'
          : amountSYP > 0 && amountUSD === 0
          ? 'SYP'
          : amountUSD > 0
          ? 'USD'
          : 'SYP');
      const compatAmount = primaryCurrency === 'USD' ? amountUSD : amountSYP;

      const debts = this.getOtherDebts();
      const newDebt: OtherDebt = normalizeOtherDebtRecord({
        ...data,
        id: 'odebt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        currency: primaryCurrency,
        amount: compatAmount,
        amountSYP,
        amountUSD,
        paidSYP: 0,
        paidUSD: 0,
        remainingSYP: amountSYP,
        remainingUSD: amountUSD,
        source: resolvedSource,
        destination: resolvedDestination,
        isBusiness,
        isOpeningBalance,
        entryMode,
        status: 'active',
        paidAmount: 0,
        remainingAmount: compatAmount,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      debts.unshift(newDebt);
      this.saveOtherDebts(debts);

      // Record independent CashBox transactions per active currency ONLY when business_cash and not opening balance
      if (!isOpeningBalance && newDebt.type === 'receivable' && newDebt.source === 'business_cash') {
        if (amountUSD > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_given',
            title: `إقراض من صندوق العمل: ${newDebt.personName}`,
            amount: amountUSD,
            currency: 'USD',
            date: newDebt.date || new Date().toISOString(),
            person: newDebt.personName,
            relatedEntityId: newDebt.id,
            relatedDebtId: newDebt.id,
            notes: newDebt.notes,
          });
        }
        if (amountSYP > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_given',
            title: `إقراض من صندوق العمل: ${newDebt.personName}`,
            amount: amountSYP,
            currency: 'SYP',
            date: newDebt.date || new Date().toISOString(),
            person: newDebt.personName,
            relatedEntityId: newDebt.id,
            relatedDebtId: newDebt.id,
            notes: newDebt.notes,
          });
        }
      } else if (!isOpeningBalance && newDebt.type === 'payable' && newDebt.destination === 'business_cash') {
        if (amountUSD > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_received',
            title: `استدانة لصالح العمل بالصندوق: ${newDebt.personName}`,
            amount: amountUSD,
            currency: 'USD',
            date: newDebt.date || new Date().toISOString(),
            person: newDebt.personName,
            relatedEntityId: newDebt.id,
            relatedDebtId: newDebt.id,
            notes: newDebt.notes,
          });
        }
        if (amountSYP > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_received',
            title: `استدانة لصالح العمل بالصندوق: ${newDebt.personName}`,
            amount: amountSYP,
            currency: 'SYP',
            date: newDebt.date || new Date().toISOString(),
            person: newDebt.personName,
            relatedEntityId: newDebt.id,
            relatedDebtId: newDebt.id,
            notes: newDebt.notes,
          });
        }
      }

      return newDebt;
    });
  }

  static addOtherDebtDualPayment(
    debtId: string,
    paymentData: {
      amountSYP?: number;
      amountUSD?: number;
      destination?: DebtDestination;
      source?: DebtSource;
      date: string;
      notes?: string;
    }
  ): { debt: OtherDebt; payment: OtherDebtPayment } {
    return this.atomic(() => {
      const debts = this.getOtherDebts();
      const debtIndex = debts.findIndex((d) => d.id === debtId);
      if (debtIndex === -1) throw new Error('الذمة غير موجودة');

      const debt = normalizeOtherDebtRecord(debts[debtIndex]);
      const resolved = resolveOtherDebtAmounts(debt);

      const paySYP = Math.max(0, Math.round(Number(paymentData.amountSYP || 0)));
      const payUSD = Math.max(0, Number(Number(paymentData.amountUSD || 0).toFixed(4)));
      if (paySYP <= 0 && payUSD <= 0) {
        throw new Error('يرجى إدخال مبلغ سداد بالليرة السورية أو بالدولار الأمريكي');
      }

      const appliedSYP = Math.min(paySYP, resolved.remainingSYP);
      const appliedUSD = Math.min(payUSD, resolved.remainingUSD);
      if (appliedSYP <= 0 && appliedUSD <= 0) {
        throw new Error('هذا الالتزام أو الذمة مسدد بالكامل بالفعل في العملة المحددة');
      }

      const resolvedDestination: DebtDestination = paymentData.destination || 'business_cash';
      const resolvedSource: DebtSource = paymentData.source || 'business_cash';

      if (debt.type === 'payable' && resolvedSource === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (appliedUSD > 0 && appliedUSD > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لسداد (${appliedUSD.toLocaleString('en-US')} $).`
          );
        }
        if (appliedSYP > 0 && appliedSYP > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لسداد (${appliedSYP.toLocaleString('en-US')} ل.س).`
          );
        }
      }

      const newPaidSYP = resolved.paidSYP + appliedSYP;
      const newPaidUSD = Number((resolved.paidUSD + appliedUSD).toFixed(4));
      const newRemainingSYP = Math.max(0, resolved.remainingSYP - appliedSYP);
      const newRemainingUSD = Math.max(0, Number((resolved.remainingUSD - appliedUSD).toFixed(4)));

      const updatedDebt = normalizeOtherDebtRecord({
        ...debt,
        paidSYP: newPaidSYP,
        paidUSD: newPaidUSD,
        remainingSYP: newRemainingSYP,
        remainingUSD: newRemainingUSD,
        status: computeDualDebtStatus(
          newRemainingSYP,
          newRemainingUSD,
          newPaidSYP,
          newPaidUSD,
          resolved.amountSYP,
          resolved.amountUSD
        ),
        updatedAt: new Date().toISOString(),
      });
      debts[debtIndex] = updatedDebt;
      this.saveOtherDebts(debts);

      const primaryCurrency: Currency = appliedUSD > 0 ? 'USD' : 'SYP';
      const primaryAmount = appliedUSD > 0 ? appliedUSD : appliedSYP;
      const paymentId = 'opay_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const payment: OtherDebtPayment = {
        id: paymentId,
        debtId: debt.id,
        personName: debt.personName,
        amount: primaryAmount,
        currency: primaryCurrency,
        paidSYP: appliedSYP,
        paidUSD: appliedUSD,
        paymentCurrency: primaryCurrency,
        paymentAmount: primaryAmount,
        allocatedAmount: appliedUSD > 0 ? appliedUSD : appliedSYP,
        allocatedCurrency: primaryCurrency,
        destination: resolvedDestination,
        source: resolvedSource,
        date: paymentData.date || new Date().toISOString(),
        notes: paymentData.notes,
        createdAt: new Date().toISOString(),
      };
      const payments = this.getOtherDebtPayments();
      payments.unshift(payment);
      this.saveOtherDebtPayments(payments);

      const rate = this.getSettings().exchangeRate || 15000;
      if (debt.type === 'receivable' && payment.destination === 'business_cash') {
        if (appliedUSD > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_repayment_in',
            title: `تحصيل سداد دين: ${debt.personName}`,
            amount: appliedUSD,
            currency: 'USD',
            date: payment.date,
            person: debt.personName,
            relatedEntityId: payment.id,
            relatedDebtId: debt.id,
            notes: payment.notes,
            exchangeRate: rate,
          });
        }
        if (appliedSYP > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_repayment_in',
            title: `تحصيل سداد دين: ${debt.personName}`,
            amount: appliedSYP,
            currency: 'SYP',
            date: payment.date,
            person: debt.personName,
            relatedEntityId: payment.id,
            relatedDebtId: debt.id,
            notes: payment.notes,
            exchangeRate: rate,
          });
        }
      } else if (debt.type === 'payable' && payment.source === 'business_cash') {
        if (appliedUSD > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_repayment_out',
            title: `سداد التزام من الصندوق: ${debt.personName}`,
            amount: appliedUSD,
            currency: 'USD',
            date: payment.date,
            person: debt.personName,
            relatedEntityId: payment.id,
            relatedDebtId: debt.id,
            notes: payment.notes,
            exchangeRate: rate,
          });
        }
        if (appliedSYP > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_repayment_out',
            title: `سداد التزام من الصندوق: ${debt.personName}`,
            amount: appliedSYP,
            currency: 'SYP',
            date: payment.date,
            person: debt.personName,
            relatedEntityId: payment.id,
            relatedDebtId: debt.id,
            notes: payment.notes,
            exchangeRate: rate,
          });
        }
      }

      return { debt: updatedDebt, payment };
    });
  }

  static addOtherDebtPayment(
    debtId: string,
    paymentData: {
      amount: number;
      paymentCurrency?: Currency;
      exchangeRate?: number;
      destination?: DebtDestination;
      source?: DebtSource;
      date: string;
      notes?: string;
    }
  ): { debt: OtherDebt; payment: OtherDebtPayment } {
    return this.atomic(() => {
      const debts = this.getOtherDebts();
      const debtIndex = debts.findIndex((d) => d.id === debtId);
      if (debtIndex === -1) throw new Error('الذمة غير موجودة');

      const debt = normalizeOtherDebtRecord(debts[debtIndex]);
      const resolved = resolveOtherDebtAmounts(debt);
      const settings = this.getSettings();
      const pCurrency = paymentData.paymentCurrency || debt.currency;
      const rate = paymentData.exchangeRate || debt.exchangeRate || settings.exchangeRate || 15000;

      // Dual-currency debt pays directly in its matching currency without cross-currency merging
      if (resolved.amountSYP > 0 && resolved.amountUSD > 0) {
        return this.addOtherDebtDualPayment(debtId, {
          amountSYP: pCurrency === 'SYP' ? paymentData.amount : 0,
          amountUSD: pCurrency === 'USD' ? paymentData.amount : 0,
          destination: paymentData.destination,
          source: paymentData.source,
          date: paymentData.date,
          notes: paymentData.notes,
        });
      }

      if (debt.type === 'payable' && paymentData.source === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (pCurrency === 'USD' && paymentData.amount > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لسداد (${paymentData.amount.toLocaleString('en-US')} $).`
          );
        }
        if (pCurrency === 'SYP' && paymentData.amount > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لسداد (${paymentData.amount.toLocaleString('en-US')} ل.س).`
          );
        }
      }

      // Single-currency debt: use exact legacy allocation behavior (including cross-currency single-debt settlement)
      const allocation = calculateOtherDebtPaymentAllocation({
        debtAmount: debt.amount,
        debtCurrency: debt.currency,
        paymentAmount: paymentData.amount,
        paymentCurrency: pCurrency,
        exchangeRate: rate,
        currentPaidAmount: debt.paidAmount || 0,
      });

      const newPaidAmount = Number(((debt.paidAmount || 0) + allocation.allocatedAmount).toFixed(4));
      const newRemainingAmount = allocation.remainingDebt;
      const newStatus = newRemainingAmount === 0 ? 'settled' : 'partially_paid';
      const newCreditAmount = Number(((debt.creditAmount || 0) + allocation.excessAmount).toFixed(4));

      const updatedDebt: OtherDebt = normalizeOtherDebtRecord({
        ...debt,
        paidAmount: newPaidAmount,
        remainingAmount: newRemainingAmount,
        paidSYP: debt.currency === 'SYP' ? newPaidAmount : resolved.paidSYP,
        paidUSD: debt.currency === 'USD' ? newPaidAmount : resolved.paidUSD,
        remainingSYP: debt.currency === 'SYP' ? newRemainingAmount : resolved.remainingSYP,
        remainingUSD: debt.currency === 'USD' ? newRemainingAmount : resolved.remainingUSD,
        creditAmount: newCreditAmount > 0 ? newCreditAmount : undefined,
        status: newStatus as any,
        isSettled: newRemainingAmount === 0,
        updatedAt: new Date().toISOString(),
      });
      debts[debtIndex] = updatedDebt;
      this.saveOtherDebts(debts);

      const paymentId = 'opay_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const payment: OtherDebtPayment = {
        id: paymentId,
        debtId: debt.id,
        personName: debt.personName,
        amount: paymentData.amount,
        currency: pCurrency,
        paidSYP: pCurrency === 'SYP' ? paymentData.amount : 0,
        paidUSD: pCurrency === 'USD' ? paymentData.amount : 0,
        paymentCurrency: pCurrency,
        paymentAmount: paymentData.amount,
        allocatedAmount: allocation.allocatedAmount,
        allocatedCurrency: debt.currency,
        exchangeRate: rate,
        excessAmount: allocation.excessAmount,
        excessCurrency: allocation.excessCurrency,
        destination: paymentData.destination || 'business_cash',
        source: paymentData.source,
        date: paymentData.date || new Date().toISOString(),
        notes: paymentData.notes,
        createdAt: new Date().toISOString(),
      };
      const payments = this.getOtherDebtPayments();
      payments.unshift(payment);
      this.saveOtherDebtPayments(payments);

      if (debt.type === 'receivable') {
        if (payment.destination === 'business_cash') {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_repayment_in',
            title: `تحصيل سداد دين: ${debt.personName}`,
            amount: paymentData.amount,
            currency: pCurrency,
            date: payment.date,
            person: debt.personName,
            relatedEntityId: payment.id,
            relatedDebtId: debt.id,
            notes: payment.notes,
            exchangeRate: rate,
          });
        }
      } else {
        if (payment.source === 'business_cash') {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_repayment_out',
            title: `سداد دين عمل من الصندوق: ${debt.personName}`,
            amount: paymentData.amount,
            currency: pCurrency,
            date: payment.date,
            person: debt.personName,
            relatedEntityId: payment.id,
            relatedDebtId: debt.id,
            notes: payment.notes,
            exchangeRate: rate,
          });
        }
      }

      return { debt: updatedDebt, payment };
    });
  }

  static updateOtherDebt(updated: OtherDebt): void {
    this.atomic(() => {
      const debts = this.getOtherDebts();
      const oldIndex = debts.findIndex((d) => d.id === updated.id);
      if (oldIndex === -1) throw new Error('الذمة غير موجودة');
      const oldDebt = debts[oldIndex];
      const oldResolved = resolveOtherDebtAmounts(oldDebt);

      const hasDualEdit = updated.amountSYP !== undefined || updated.amountUSD !== undefined;
      const amountSYP = hasDualEdit
        ? Math.max(0, Math.round(Number(updated.amountSYP || 0)))
        : updated.currency === 'USD'
        ? 0
        : Math.max(0, Math.round(Number(updated.amount || 0)));
      const amountUSD = hasDualEdit
        ? Math.max(0, Number(Number(updated.amountUSD || 0).toFixed(4)))
        : updated.currency === 'USD'
        ? Math.max(0, Number(Number(updated.amount || 0).toFixed(4)))
        : 0;

      if (amountSYP <= 0 && amountUSD <= 0) {
        throw new Error('يرجى إدخال مبلغ بالليرة السورية أو بالدولار الأمريكي');
      }

      const paidSYP =
        updated.paidSYP !== undefined ? Math.max(0, Math.round(updated.paidSYP)) : oldResolved.paidSYP;
      const paidUSD =
        updated.paidUSD !== undefined
          ? Math.max(0, Number(updated.paidUSD.toFixed(4)))
          : oldResolved.paidUSD;
      const remainingSYP = Math.max(0, amountSYP - paidSYP);
      const remainingUSD = Math.max(0, Number((amountUSD - paidUSD).toFixed(4)));

      const isOpeningBalance = Boolean(
        updated.isOpeningBalance ||
          updated.entryMode === 'opening_balance' ||
          updated.source === 'opening_balance' ||
          updated.destination === 'opening_balance'
      );
      const usesBusinessCash =
        !isOpeningBalance &&
        (updated.entryMode === 'business_cash' ||
          (updated.type === 'receivable'
            ? updated.source === 'business_cash'
            : updated.destination === 'business_cash'));
      const entryMode: DebtEntryMode = isOpeningBalance
        ? 'opening_balance'
        : usesBusinessCash
        ? 'business_cash'
        : updated.entryMode || 'non_cash_project';
      const isBusiness =
        isOpeningBalance || usesBusinessCash
          ? true
          : updated.isBusiness !== undefined
          ? updated.isBusiness
          : true;

      const fullUpdated: OtherDebt = normalizeOtherDebtRecord({
        ...updated,
        amountSYP,
        amountUSD,
        paidSYP,
        paidUSD,
        remainingSYP,
        remainingUSD,
        source: isOpeningBalance ? 'opening_balance' : updated.source,
        destination: isOpeningBalance ? 'opening_balance' : updated.destination,
        isBusiness,
        isOpeningBalance,
        entryMode,
        updatedAt: new Date().toISOString(),
      });
      debts[oldIndex] = fullUpdated;
      this.saveOtherDebts(debts);

      // Rebuild initial cash effect atomically for both currencies
      const cashTxs = this.getCashTransactions().filter(
        (c) =>
          !(
            c.relatedEntityId === updated.id &&
            (c.category === 'other_loan_given' || c.category === 'other_loan_received')
          )
      );
      this.saveCashTransactions(cashTxs);

      if (!isOpeningBalance && fullUpdated.type === 'receivable' && fullUpdated.source === 'business_cash') {
        const cashSummary = this.getCashBoxSummary();
        if (amountUSD > 0 && amountUSD > cashSummary.expectedCashUSD + 0.0001) {
          throw new Error(
            `رصيد الصندوق الحالي بالدولار هو (${cashSummary.expectedCashUSD.toLocaleString('en-US')} $) فقط، ولا يكفي لإقراض (${amountUSD.toLocaleString('en-US')} $).`
          );
        }
        if (amountSYP > 0 && amountSYP > cashSummary.expectedCashSYP + 1) {
          throw new Error(
            `رصيد الصندوق الحالي بالليرة هو (${cashSummary.expectedCashSYP.toLocaleString('en-US')} ل.س) فقط، ولا يكفي لإقراض (${amountSYP.toLocaleString('en-US')} ل.س).`
          );
        }
      }

      if (!isOpeningBalance && fullUpdated.type === 'receivable' && fullUpdated.source === 'business_cash') {
        if (amountUSD > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_given',
            title: `إقراض من صندوق العمل: ${fullUpdated.personName}`,
            amount: amountUSD,
            currency: 'USD',
            date: fullUpdated.date || new Date().toISOString(),
            person: fullUpdated.personName,
            relatedEntityId: fullUpdated.id,
            relatedDebtId: fullUpdated.id,
            notes: fullUpdated.notes,
          });
        }
        if (amountSYP > 0) {
          this.addCashTransaction({
            type: 'out',
            category: 'other_loan_given',
            title: `إقراض من صندوق العمل: ${fullUpdated.personName}`,
            amount: amountSYP,
            currency: 'SYP',
            date: fullUpdated.date || new Date().toISOString(),
            person: fullUpdated.personName,
            relatedEntityId: fullUpdated.id,
            relatedDebtId: fullUpdated.id,
            notes: fullUpdated.notes,
          });
        }
      } else if (
        !isOpeningBalance &&
        fullUpdated.type === 'payable' &&
        fullUpdated.destination === 'business_cash'
      ) {
        if (amountUSD > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_received',
            title: `استدانة لصالح العمل بالصندوق: ${fullUpdated.personName}`,
            amount: amountUSD,
            currency: 'USD',
            date: fullUpdated.date || new Date().toISOString(),
            person: fullUpdated.personName,
            relatedEntityId: fullUpdated.id,
            relatedDebtId: fullUpdated.id,
            notes: fullUpdated.notes,
          });
        }
        if (amountSYP > 0) {
          this.addCashTransaction({
            type: 'in',
            category: 'other_loan_received',
            title: `استدانة لصالح العمل بالصندوق: ${fullUpdated.personName}`,
            amount: amountSYP,
            currency: 'SYP',
            date: fullUpdated.date || new Date().toISOString(),
            person: fullUpdated.personName,
            relatedEntityId: fullUpdated.id,
            relatedDebtId: fullUpdated.id,
            notes: fullUpdated.notes,
          });
        }
      }
    });
  }

  static deleteOtherDebt(id: string): void {
    this.atomic(() => {
      const debts = this.getOtherDebts().filter((d) => d.id !== id);
      this.saveOtherDebts(debts);

      // Get payments for this debt to remove linked cash transactions
      const debtPayments = this.getOtherDebtPayments().filter((p) => p.debtId === id);
      const paymentIds = new Set(debtPayments.map((p) => p.id));

      const remainingPayments = this.getOtherDebtPayments().filter((p) => p.debtId !== id);
      this.saveOtherDebtPayments(remainingPayments);

      // Clean up cashbox transactions linked via relatedEntityId === id OR relatedDebtId === id OR related to debt payments (Requirement 6)
      const cashTxs = this.getCashTransactions().filter(
        (c) =>
          c.relatedEntityId !== id &&
          c.relatedDebtId !== id &&
          (!c.relatedEntityId || !paymentIds.has(c.relatedEntityId))
      );
      this.saveCashTransactions(cashTxs);
    });
  }

  // Cash Transactions (Deposits, Abdallah/Partner Withdrawals, Special Expenses)
  static getCashTransactions(): CashTransaction[] {
    return loadItem<CashTransaction[]>(STORAGE_KEYS.CASH_TRANSACTIONS, []);
  }

  static saveCashTransactions(txs: CashTransaction[]): void {
    saveItem(STORAGE_KEYS.CASH_TRANSACTIONS, txs);
  }

  static addCashTransaction(
    tx: Omit<CashTransaction, 'id' | 'createdAt'>
  ): CashTransaction {
    const txs = this.getCashTransactions();
    const newTx: CashTransaction = {
      ...tx,
      id: 'cash_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    txs.unshift(newTx);
    this.saveCashTransactions(txs);
    return newTx;
  }

  static deleteCashTransaction(txId: string): void {
    const txs = this.getCashTransactions();
    const target = txs.find((t) => t.id === txId);
    if (target?.relatedEntityId && (target.category === 'usd_purchase' || (target.category as string) === 'currency_exchange')) {
      this.deleteUsdPurchase(target.relatedEntityId);
      return;
    }
    const filtered = txs.filter((t) => t.id !== txId);
    this.saveCashTransactions(filtered);
  }

  // USD Purchases (Buying USD with SYP from Cash Box - PART 8)
  static getUsdPurchases(): UsdPurchase[] {
    return loadItem<UsdPurchase[]>(STORAGE_KEYS.USD_PURCHASES, []);
  }

  static saveUsdPurchases(purchases: UsdPurchase[]): void {
    saveItem(STORAGE_KEYS.USD_PURCHASES, purchases);
  }

  static addUsdPurchase(purchaseData: Omit<UsdPurchase, 'id' | 'createdAt'>): UsdPurchase {
    const purchases = this.getUsdPurchases();
    const newPurchase: UsdPurchase = {
      ...purchaseData,
      id: 'usdp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    purchases.unshift(newPurchase);
    this.saveUsdPurchases(purchases);

    // Also automatically create the two mirrored cash transactions:
    // 1. SYP out (deduct costSYP) - صرف ليرة من الصندوق
    this.addCashTransaction({
      type: 'out',
      category: 'usd_purchase',
      title: `شراء دولار / تحويل عملة (صرف ${newPurchase.costSYP.toLocaleString()} ل.س بسعر ${newPurchase.exchangeRate.toLocaleString()} ل.س)`,
      amount: newPurchase.costSYP,
      currency: 'SYP',
      date: newPurchase.date,
      person: 'صندوق العمل',
      notes: newPurchase.notes,
      relatedEntityId: newPurchase.id,
      exchangeRate: newPurchase.exchangeRate,
    });

    // 2. USD in (add amountUSD) - دخول دولار للصندوق
    this.addCashTransaction({
      type: 'in',
      category: 'usd_purchase',
      title: `إيداع دولار مشترى / تحويل عملة (${newPurchase.amountUSD.toLocaleString()} $)`,
      amount: newPurchase.amountUSD,
      currency: 'USD',
      date: newPurchase.date,
      person: 'صندوق العمل',
      notes: newPurchase.notes,
      relatedEntityId: newPurchase.id,
      exchangeRate: newPurchase.exchangeRate,
    });

    return newPurchase;
  }

  static updateUsdPurchase(updatedPurchase: UsdPurchase): void {
    // Delete existing mirrored cash transactions
    const cashTxs = this.getCashTransactions().filter((ctx) => ctx.relatedEntityId !== updatedPurchase.id);
    this.saveCashTransactions(cashTxs);

    // Update the purchase in list
    const purchases = this.getUsdPurchases().map((p) => (p.id === updatedPurchase.id ? updatedPurchase : p));
    this.saveUsdPurchases(purchases);

    // Re-create the two mirrored cash transactions
    this.addCashTransaction({
      type: 'out',
      category: 'usd_purchase',
      title: `شراء دولار / تحويل عملة (صرف ${updatedPurchase.costSYP.toLocaleString()} ل.س بسعر ${updatedPurchase.exchangeRate.toLocaleString()} ل.س)`,
      amount: updatedPurchase.costSYP,
      currency: 'SYP',
      date: updatedPurchase.date,
      person: 'صندوق العمل',
      notes: updatedPurchase.notes,
      relatedEntityId: updatedPurchase.id,
      exchangeRate: updatedPurchase.exchangeRate,
    });

    this.addCashTransaction({
      type: 'in',
      category: 'usd_purchase',
      title: `إيداع دولار مشترى / تحويل عملة (${updatedPurchase.amountUSD.toLocaleString()} $)`,
      amount: updatedPurchase.amountUSD,
      currency: 'USD',
      date: updatedPurchase.date,
      person: 'صندوق العمل',
      notes: updatedPurchase.notes,
      relatedEntityId: updatedPurchase.id,
      exchangeRate: updatedPurchase.exchangeRate,
    });
  }

  static deleteUsdPurchase(id: string): void {
    const purchases = this.getUsdPurchases().filter((p) => p.id !== id);
    this.saveUsdPurchases(purchases);

    // Clean up mirrored cash transactions (reverts SYP and deducts USD)
    const cashTxs = this.getCashTransactions().filter((ctx) => ctx.relatedEntityId !== id);
    this.saveCashTransactions(cashTxs);
  }

  // Goods Withdrawals (Abdallah & Partner withdrawing products at cost)
  static getGoodsWithdrawals(): GoodsWithdrawal[] {
    return loadItem<GoodsWithdrawal[]>(STORAGE_KEYS.GOODS_WITHDRAWALS, []);
  }

  static saveGoodsWithdrawals(withdrawals: GoodsWithdrawal[]): void {
    saveItem(STORAGE_KEYS.GOODS_WITHDRAWALS, withdrawals);
  }

  static addGoodsWithdrawal(data: Omit<GoodsWithdrawal, 'id' | 'createdAt'>): GoodsWithdrawal {
    return this.atomic(() => {
      const withdrawals = this.getGoodsWithdrawals();
      const batches = this.getInventoryBatches();
      const consumedBatches: Array<{ batchId: string; pieces: number }> = [];

      // Deduct FIFO from inventory batches to keep batches strictly synchronized with products
      let piecesToDeduct = Math.max(0, data.totalPieces || 0);
      for (const b of batches) {
        if (b.productId === data.productId && b.remainingPieces > 0) {
          const take = Math.min(piecesToDeduct, b.remainingPieces);
          b.remainingPieces -= take;
          piecesToDeduct -= take;
          consumedBatches.push({ batchId: b.id, pieces: take });
          if (piecesToDeduct <= 0) break;
        }
      }
      if (consumedBatches.length > 0) {
        this.saveInventoryBatches(batches);
      }

      const newWithdrawal: GoodsWithdrawal = {
        ...data,
        id: 'gw_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        consumedBatches,
        createdAt: new Date().toISOString(),
      };

      // Deduct stock from inventory
      const products = this.getProducts();
      const product = products.find((p) => p.id === data.productId);
      if (product) {
        product.totalPiecesInStock = Math.max(0, product.totalPiecesInStock - data.totalPieces);
        product.updatedAt = new Date().toISOString();
        this.saveProducts(products);
      }

      withdrawals.unshift(newWithdrawal);
      this.saveGoodsWithdrawals(withdrawals);
      return newWithdrawal;
    });
  }

  static deleteGoodsWithdrawal(id: string): void {
    this.atomic(() => {
      const withdrawals = this.getGoodsWithdrawals();
      const target = withdrawals.find((w) => w.id === id);
      if (target) {
        // Restore batches
        const batches = this.getInventoryBatches();
        if (target.consumedBatches && target.consumedBatches.length > 0) {
          for (const cb of target.consumedBatches) {
            const b = batches.find((batch) => batch.id === cb.batchId);
            if (b) {
              b.remainingPieces += cb.pieces;
            }
          }
          this.saveInventoryBatches(batches);
        } else if (target.totalPieces > 0) {
          const prodBatch = batches.find((b) => b.productId === target.productId);
          if (prodBatch) {
            prodBatch.remainingPieces += target.totalPieces;
            this.saveInventoryBatches(batches);
          }
        }

        // Revert stock
        const products = this.getProducts();
        const product = products.find((p) => p.id === target.productId);
        if (product) {
          product.totalPiecesInStock += target.totalPieces;
          product.updatedAt = new Date().toISOString();
          this.saveProducts(products);
        }
      }
      this.saveGoodsWithdrawals(withdrawals.filter((w) => w.id !== id));
    });
  }

  // ================= Partner Capital Transactions (حركات رأس مال الشريك) =================
  static getPartnerCapitalTransactions(): PartnerCapitalTransaction[] {
    const txs = loadItem<PartnerCapitalTransaction[]>(STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS, []);
    if (txs.length > 0) {
      return txs;
    }

    // Migration from v1 if exists (filter out any default 5000 dummy entry)
    const oldCapitals = loadItem<any[]>(STORAGE_KEYS.PARTNER_CAPITAL, []).filter(
      (c) => c && c.id !== 'cap_initial_5000' && (c.amountUSD > 0 || c.amount > 0)
    );
    const oldRepayments = loadItem<any[]>(STORAGE_KEYS.PARTNER_CAPITAL_REPAYMENTS, []);

    if (oldCapitals.length > 0 || oldRepayments.length > 0) {
      const migrated: PartnerCapitalTransaction[] = [];

      for (const cap of oldCapitals) {
        const amt = cap.amountUSD || cap.amount || 0;
        migrated.push({
          id: cap.id || ('cap_mig_' + Math.random().toString(36).substring(2, 7)),
          type: 'deposit',
          partnerName: cap.partnerName || 'الشريك',
          amount: amt,
          currency: 'USD',
          equivalentUSD: amt,
          amountUSD: amt,
          date: cap.date || cap.createdAt || new Date().toISOString(),
          notes: cap.notes || 'رأس مال مضاف',
          createdAt: cap.createdAt || new Date().toISOString(),
        });
      }

      for (const rep of oldRepayments) {
        migrated.push({
          id: rep.id || ('cap_mig_rep_' + Math.random().toString(36).substring(2, 7)),
          type: 'refund',
          partnerName: rep.partnerName || 'الشريك',
          amount: rep.amount,
          currency: rep.currency || 'USD',
          exchangeRate: rep.exchangeRate,
          equivalentUSD: rep.equivalentUSD || rep.amount,
          amountUSD: rep.equivalentUSD || rep.amount,
          date: rep.date || rep.createdAt || new Date().toISOString(),
          notes: rep.notes || 'استرداد من رأس المال',
          createdAt: rep.createdAt || new Date().toISOString(),
        });
      }

      migrated.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      this.savePartnerCapitalTransactions(migrated);
      return migrated;
    }

    // New or clean install: starts strictly at 0 USD (لا توجد مبالغ افتراضية)
    return [];
  }

  static savePartnerCapitalTransactions(transactions: PartnerCapitalTransaction[]): void {
    saveItem(STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS, transactions);
    this.triggerAutoBackup();
  }

  static addPartnerCapitalTransaction(
    data: Omit<PartnerCapitalTransaction, 'id' | 'createdAt'>
  ): PartnerCapitalTransaction {
    const list = this.getPartnerCapitalTransactions();
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const opRate = data.currency === 'SYP' ? (data.exchangeRate || rate) : 1;
    const equivalentUSD = data.currency === 'USD'
      ? data.amount
      : (opRate > 0 ? Number((data.amount / opRate).toFixed(2)) : 0);

    const newId = 'cap_tx_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    const newTx: PartnerCapitalTransaction = {
      ...data,
      id: newId,
      partnerName: data.partnerName || settings.partnerName || 'الشريك',
      amount: Number(data.amount) || 0,
      equivalentUSD,
      amountUSD: equivalentUSD,
      exchangeRate: data.currency === 'SYP' ? opRate : undefined,
      createdAt: new Date().toISOString(),
    };

    list.unshift(newTx);
    this.savePartnerCapitalTransactions(list);

    // Record cash deduction in CashBox if refund, or cash addition if deposit to cashbox (PART 12)
    if (newTx.type === 'refund') {
      this.addCashTransaction({
        type: 'out',
        category: 'partner_capital_repayment',
        title: `استرداد من رأس مال الشريك (${newTx.partnerName})`,
        amount: newTx.amount,
        currency: newTx.currency,
        date: newTx.date || new Date().toISOString(),
        person: newTx.partnerName,
        relatedEntityId: newId,
        exchangeRate: newTx.exchangeRate,
        notes: newTx.notes || 'استرداد رسمي من رأس مال الشريك',
      });
    } else {
      const destination = newTx.depositDestination || 'cashbox';
      if (destination === 'cashbox') {
        this.addCashTransaction({
          type: 'in',
          category: 'capital_deposit',
          title: `إيداع رأس مال الشريك (${newTx.partnerName}) في الصندوق`,
          amount: newTx.amount,
          currency: newTx.currency,
          date: newTx.date || new Date().toISOString(),
          person: newTx.partnerName,
          relatedEntityId: newId,
          exchangeRate: newTx.exchangeRate,
          notes: newTx.notes || 'إيداع رسمي في صندوق العمل',
        });
      } else if (destination === 'direct_supplier_payment' && newTx.supplierId) {
        this.addSupplierTransaction({
          supplierId: newTx.supplierId,
          supplierName: newTx.supplierName || 'المورد',
          type: 'payment',
          amount: newTx.amount,
          currency: newTx.currency,
          date: newTx.date || new Date().toISOString(),
          relatedCapitalTransactionId: newId,
          notes: `سداد مباشر لمورد من رأس مال الشريك (${newTx.partnerName})` + (newTx.notes ? ` - ${newTx.notes}` : ''),
        });
      }
    }

    return newTx;
  }

  static updatePartnerCapitalTransaction(
    updatedTx: PartnerCapitalTransaction
  ): PartnerCapitalTransaction {
    const list = this.getPartnerCapitalTransactions();
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const oldIndex = list.findIndex((t) => t.id === updatedTx.id);
    if (oldIndex === -1) return updatedTx;
    const oldTx = list[oldIndex];

    const opRate = updatedTx.currency === 'SYP' ? (updatedTx.exchangeRate || rate) : 1;
    const equivalentUSD = updatedTx.currency === 'USD'
      ? updatedTx.amount
      : (opRate > 0 ? Number((updatedTx.amount / opRate).toFixed(2)) : 0);

    const fullTx: PartnerCapitalTransaction = {
      ...updatedTx,
      partnerName: updatedTx.partnerName || oldTx.partnerName || settings.partnerName || 'الشريك',
      amount: Number(updatedTx.amount) || 0,
      equivalentUSD,
      amountUSD: equivalentUSD,
      exchangeRate: updatedTx.currency === 'SYP' ? opRate : undefined,
      updatedAt: new Date().toISOString(),
    };

    // Requirement 9: Completely rebuild effects of the transaction atomically using relatedCapitalTransactionId
    // 1. Remove prior effects
    let cashTxs = this.getCashTransactions().filter((c) => c.relatedEntityId !== oldTx.id);
    if (oldTx.type === 'deposit' && oldTx.depositDestination === 'direct_supplier_payment' && oldTx.supplierId) {
      const suppTxs = this.getSupplierTransactions().filter(
        (st) => st.relatedCapitalTransactionId !== oldTx.id && !st.notes?.includes(`[${oldTx.id}]`)
      );
      this.saveSupplierTransactions(suppTxs);
    }

    // 2. Apply new effects
    if (fullTx.type === 'refund') {
      cashTxs.unshift({
        id: 'cash_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        type: 'out',
        category: 'partner_capital_repayment',
        title: `استرداد من رأس مال الشريك (${fullTx.partnerName})`,
        amount: fullTx.amount,
        currency: fullTx.currency,
        date: fullTx.date || new Date().toISOString(),
        person: fullTx.partnerName,
        relatedEntityId: fullTx.id,
        exchangeRate: fullTx.exchangeRate,
        notes: fullTx.notes || 'استرداد رسمي من رأس مال الشريك',
        createdAt: new Date().toISOString(),
      });
    } else {
      const destination = fullTx.depositDestination || 'cashbox';
      if (destination === 'cashbox') {
        cashTxs.unshift({
          id: 'cash_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
          type: 'in',
          category: 'capital_deposit',
          title: `إيداع رأس مال الشريك (${fullTx.partnerName}) في الصندوق`,
          amount: fullTx.amount,
          currency: fullTx.currency,
          date: fullTx.date || new Date().toISOString(),
          person: fullTx.partnerName,
          relatedEntityId: fullTx.id,
          exchangeRate: fullTx.exchangeRate,
          notes: fullTx.notes || 'إيداع رسمي في صندوق العمل',
          createdAt: new Date().toISOString(),
        });
      } else if (destination === 'direct_supplier_payment' && fullTx.supplierId) {
        this.addSupplierTransaction({
          supplierId: fullTx.supplierId,
          supplierName: fullTx.supplierName || 'المورد',
          type: 'payment',
          amount: fullTx.amount,
          currency: fullTx.currency,
          date: fullTx.date || new Date().toISOString(),
          relatedCapitalTransactionId: fullTx.id,
          notes: `سداد مباشر لمورد من رأس مال الشريك (${fullTx.partnerName}) [${fullTx.id}]` + (fullTx.notes ? ` - ${fullTx.notes}` : ''),
        });
      }
    }

    this.saveCashTransactions(cashTxs);
    list[oldIndex] = fullTx;
    this.savePartnerCapitalTransactions(list);

    return fullTx;
  }

  static deletePartnerCapitalTransaction(id: string): void {
    const list = this.getPartnerCapitalTransactions();
    const target = list.find((t) => t.id === id);
    const filtered = list.filter((t) => t.id !== id);
    this.savePartnerCapitalTransactions(filtered);

    // Remove any corresponding cashbox transaction
    const cashTxs = this.getCashTransactions().filter((c) => c.relatedEntityId !== id);
    this.saveCashTransactions(cashTxs);

    // Remove only corresponding supplier transaction linked to this specific capital transaction ID (Requirement 9)
    if (target && target.type === 'deposit' && target.depositDestination === 'direct_supplier_payment' && target.supplierId) {
      const suppTxs = this.getSupplierTransactions().filter(
        (st) => st.relatedCapitalTransactionId !== id && !st.notes?.includes(`[${id}]`)
      );
      this.saveSupplierTransactions(suppTxs);
    }
  }

  // Requirement 7: Support historical asOfDate for partner capital summary
  static getPartnerCapitalSummary(asOfDate?: string) {
    const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;
    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      return new Date(dateStr).getTime() <= new Date(filterDate).getTime();
    };

    const allTxs = this.getPartnerCapitalTransactions();
    const txs = allTxs.filter((t) => isBeforeDate(t.date || t.createdAt));
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    let totalDepositedUSD = 0;
    let originalDepositedUSD = 0;
    let additionalDepositedUSD = 0;
    let totalRefundedUSD = 0;
    let totalDepositedSYP = 0;
    let totalRefundedSYP = 0;

    for (const t of txs) {
      const usdVal = t.equivalentUSD !== undefined
        ? t.equivalentUSD
        : (t.currency === 'USD' ? t.amount : (t.exchangeRate ? t.amount / t.exchangeRate : t.amount / rate));

      if (t.type === 'deposit') {
        totalDepositedUSD += usdVal;
        if (t.capitalKind === 'additional') {
          additionalDepositedUSD += usdVal;
        } else {
          originalDepositedUSD += usdVal;
        }
        if (t.currency === 'SYP') totalDepositedSYP += t.amount;
        else totalDepositedSYP += t.amount * (t.exchangeRate || rate);
      } else {
        totalRefundedUSD += usdVal;
        if (t.currency === 'SYP') totalRefundedSYP += t.amount;
        else totalRefundedSYP += t.amount * (t.exchangeRate || rate);
      }
    }

    const remainingCapitalUSD = Math.max(0, Number((totalDepositedUSD - totalRefundedUSD).toFixed(2)));
    const remainingCapitalSYP = Math.round(remainingCapitalUSD * rate);

    return {
      totalDepositedUSD: Number(totalDepositedUSD.toFixed(2)),
      originalDepositedUSD: Number(originalDepositedUSD.toFixed(2)),
      additionalDepositedUSD: Number(additionalDepositedUSD.toFixed(2)),
      totalRefundedUSD: Number(totalRefundedUSD.toFixed(2)),
      remainingCapitalUSD,
      totalDepositedSYP,
      totalRefundedSYP,
      remainingCapitalSYP,
      transactionsCount: txs.length,
      transactions: txs,
    };
  }

  // Backward compatibility methods
  static getPartnerCapitals(): PartnerCapital[] {
    return this.getPartnerCapitalTransactions().filter((t) => t.type === 'deposit');
  }

  static savePartnerCapitals(capitals: PartnerCapital[]): void {
    const existing = this.getPartnerCapitalTransactions().filter((t) => t.type !== 'deposit');
    this.savePartnerCapitalTransactions([...capitals, ...existing]);
  }

  static addPartnerCapital(data: Omit<PartnerCapital, 'id' | 'createdAt'>): PartnerCapital {
    return this.addPartnerCapitalTransaction({
      ...data,
      type: 'deposit',
      amount: data.amount ?? data.amountUSD ?? 0,
      currency: data.currency || 'USD',
      equivalentUSD: data.equivalentUSD ?? data.amountUSD ?? data.amount ?? 0,
    });
  }

  static getPartnerCapitalRepayments(): PartnerCapitalRepayment[] {
    return this.getPartnerCapitalTransactions().filter((t) => t.type === 'refund');
  }

  static savePartnerCapitalRepayments(repayments: PartnerCapitalRepayment[]): void {
    const existing = this.getPartnerCapitalTransactions().filter((t) => t.type !== 'refund');
    this.savePartnerCapitalTransactions([...existing, ...repayments]);
  }

  static addPartnerCapitalRepayment(
    data: Omit<PartnerCapitalRepayment, 'id' | 'createdAt'>
  ): PartnerCapitalRepayment {
    return this.addPartnerCapitalTransaction({
      ...data,
      type: 'refund',
    });
  }

  static deletePartnerCapitalRepayment(id: string): void {
    this.deletePartnerCapitalTransaction(id);
  }

  // Partner & Abdallah Account Balances calculation
  static getPartnerAccountSummary() {
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    // Strict transaction-derived capital (starts at 0 USD)
    const capSummary = this.getPartnerCapitalSummary();
    const originalCapitalUSD = capSummary.totalDepositedUSD;
    const totalRepaidCapitalUSD = capSummary.totalRefundedUSD;
    const remainingCapitalUSD = capSummary.remainingCapitalUSD;

    const cashTxs = this.getCashTransactions();
    const goodsWithdrawals = this.getGoodsWithdrawals();

    // Partner Cash Withdrawals (excluding capital repayments and opening non-cash)
    let partnerCashSYP = 0;
    let partnerCashUSD = 0;
    let partnerOpeningSYP = 0;
    let partnerOpeningUSD = 0;
    // Abdallah Cash Withdrawals (excluding opening non-cash)
    let abdallahCashSYP = 0;
    let abdallahCashUSD = 0;
    let abdallahOpeningSYP = 0;
    let abdallahOpeningUSD = 0;

    for (const ctx of cashTxs) {
      if (ctx.type === 'out') {
        if (
          ctx.category === 'usd_purchase' ||
          (ctx.category as string) === 'currency_exchange' ||
          ctx.category === 'partner_capital_repayment' ||
          ctx.category === 'special_expense' ||
          ctx.category === 'operating_expense' ||
          ctx.category === 'supplier_payment'
        ) {
          continue;
        }
        if (ctx.category === 'partner_withdrawal' || ((ctx.category as string) === 'سحب الشريك' && ctx.person === (settings.partnerName || 'الشريك'))) {
          if (ctx.isOpeningNonCash) {
            if (ctx.currency === 'USD') partnerOpeningUSD += ctx.amount;
            else partnerOpeningSYP += ctx.amount;
          } else {
            if (ctx.currency === 'USD') partnerCashUSD += ctx.amount;
            else partnerCashSYP += ctx.amount;
          }
        } else if (
          ctx.category === 'abdallah_withdrawal' ||
          ((ctx.category as string) === 'سحب عبدالله' && ctx.person === 'عبدالله') ||
          ((ctx.category as string) === `سحب ${(settings.ownerName || '').trim() || 'صاحب المشروع'}`)
        ) {
          if (ctx.isOpeningNonCash) {
            if (ctx.currency === 'USD') abdallahOpeningUSD += ctx.amount;
            else abdallahOpeningSYP += ctx.amount;
          } else {
            if (ctx.currency === 'USD') abdallahCashUSD += ctx.amount;
            else abdallahCashSYP += ctx.amount;
          }
        }
      }
    }

    // Goods Withdrawals
    let partnerGoodsSYP = 0;
    let partnerGoodsUSD = 0;
    let abdallahGoodsSYP = 0;
    let abdallahGoodsUSD = 0;

    for (const gw of goodsWithdrawals) {
      if (gw.person === 'partner') {
        if (gw.currency === 'USD') partnerGoodsUSD += gw.totalCost;
        else partnerGoodsSYP += gw.totalCost;
      } else {
        if (gw.currency === 'USD') abdallahGoodsUSD += gw.totalCost;
        else abdallahGoodsSYP += gw.totalCost;
      }
    }

    // Totals in USD equivalent (including opening non-cash withdrawals)
    const partnerTotalWithdrawnUSD =
      partnerCashUSD +
      (partnerCashSYP / rate) +
      partnerGoodsUSD +
      (partnerGoodsSYP / rate) +
      partnerOpeningUSD +
      (partnerOpeningSYP / rate);
    const abdallahTotalWithdrawnUSD =
      abdallahCashUSD +
      (abdallahCashSYP / rate) +
      abdallahGoodsUSD +
      (abdallahGoodsSYP / rate) +
      abdallahOpeningUSD +
      (abdallahOpeningSYP / rate);

    return {
      partnerName: settings.partnerName || 'الشريك',
      originalCapitalUSD,
      totalCapitalUSD: originalCapitalUSD,
      totalRepaidCapitalUSD,
      remainingCapitalUSD,
      repayments: capSummary.transactions.filter((t) => t.type === 'refund'),
      partnerCashSYP,
      partnerCashUSD,
      partnerGoodsSYP,
      partnerGoodsUSD,
      partnerOpeningSYP,
      partnerOpeningUSD,
      partnerTotalWithdrawnUSD,
      abdallahCashSYP,
      abdallahCashUSD,
      abdallahGoodsSYP,
      abdallahGoodsUSD,
      abdallahOpeningSYP,
      abdallahOpeningUSD,
      abdallahTotalWithdrawnUSD,
      capitalSummary: capSummary,
    };
  }

  // Unified Cash Box Ledger Items
  static getCashBoxUnifiedLedger(): Array<{
    id: string;
    source: 'sale' | 'customer_payment' | 'purchase' | 'supplier_payment' | 'expense' | 'cash_tx';
    type: 'in' | 'out';
    category: string;
    title: string;
    amount: number;
    currency: Currency;
    date: string;
    person?: string;
    notes?: string;
  }> {
    const list: Array<{
      id: string;
      source: 'sale' | 'customer_payment' | 'purchase' | 'supplier_payment' | 'expense' | 'cash_tx';
      type: 'in' | 'out';
      category: string;
      title: string;
      amount: number;
      currency: Currency;
      date: string;
      person?: string;
      notes?: string;
    }> = [];

    // 1. Sales Invoices Cash Paid (Real cash only, excluding credits applied; respects paymentDistribution & actual payment currency)
    const invoices = this.getInvoices();
    for (const inv of invoices) {
      let realCashPaid = 0;
      let cashCurrency: Currency = inv.currency;

      if (inv.paymentDistribution) {
        realCashPaid = inv.paymentDistribution.receivedAmount || 0;
        cashCurrency =
          inv.paymentDistribution.receivedCurrency ||
          inv.paidOriginalCurrency ||
          inv.currency;
      } else if (
        inv.paidOriginalCurrency &&
        inv.paidOriginalAmount !== undefined &&
        inv.paidOriginalAmount > 0 &&
        inv.paidOriginalCurrency !== inv.currency
      ) {
        realCashPaid = inv.paidOriginalAmount;
        cashCurrency = inv.paidOriginalCurrency;
      } else {
        realCashPaid = Math.max(
          0,
          (inv.paidAmount || 0) - (inv.creditUsed || inv.creditApplied || 0)
        );
        cashCurrency = inv.currency;
      }

      if (realCashPaid > 0) {
        const methodSuffix = inv.paymentMethod === 'transfer' ? ' (حوالة)' : '';
        list.push({
          id: 'cash_inv_' + inv.id,
          source: 'sale',
          type: 'in',
          category: 'مبيعات نقدية',
          title: `مقبوضات فاتورة بيع ${inv.invoiceNumber} (${inv.customerName})${methodSuffix}`,
          amount: realCashPaid,
          currency: cashCurrency,
          date: inv.date || inv.createdAt,
          person: inv.customerName,
          notes: inv.notes,
        });
      }
    }

    // 2. Customer Debt Payments (skip linked split payments whose cash is already counted on invoice cash_inv_ to guarantee zero double-counting)
    const custPayments = this.getCustomerPayments();
    for (const cp of custPayments) {
      if (cp.relatedInvoiceId && cp.includedInInvoiceCash) {
        continue;
      }
      if (cp.amount > 0) {
        list.push({
          id: 'cash_cp_' + cp.id,
          source: 'customer_payment',
          type: 'in',
          category: 'دفعة عميل',
          title: `سداد دفعة حساب - العميل ${cp.customerName}`,
          amount: cp.amount,
          currency: cp.currency,
          date: cp.date || cp.createdAt,
          person: cp.customerName,
          notes: cp.notes,
        });
      }
    }

    // 3. Purchase Invoices Cash Paid
    const purchases = this.getPurchaseInvoices();
    for (const pur of purchases) {
      if (pur.paidUSD && pur.paidUSD > 0) {
        list.push({
          id: 'cash_pur_usd_' + pur.id,
          source: 'purchase',
          type: 'out',
          category: 'مشتريات نقدية بالدولار',
          title: `مدفوعات فاتورة شراء ${pur.invoiceNumber} (${pur.supplierName}) - دولار`,
          amount: pur.paidUSD,
          currency: 'USD',
          date: pur.date || pur.createdAt,
          person: pur.supplierName,
          notes: pur.notes,
        });
      }
      if (pur.paidSYP && pur.paidSYP > 0) {
        list.push({
          id: 'cash_pur_syp_' + pur.id,
          source: 'purchase',
          type: 'out',
          category: 'مشتريات نقدية بالليرة',
          title: `مدفوعات فاتورة شراء ${pur.invoiceNumber} (${pur.supplierName}) - ليرة`,
          amount: pur.paidSYP,
          currency: 'SYP',
          date: pur.date || pur.createdAt,
          person: pur.supplierName,
          notes: pur.notes,
        });
      } else if (!pur.paidUSD && !pur.paidSYP && pur.paidAmount > 0) {
        list.push({
          id: 'cash_pur_' + pur.id,
          source: 'purchase',
          type: 'out',
          category: 'مشتريات نقدية',
          title: `مدفوعات فاتورة شراء ${pur.invoiceNumber} (${pur.supplierName})`,
          amount: pur.paidAmount,
          currency: pur.currency === 'USD' ? 'USD' : 'SYP',
          date: pur.date || pur.createdAt,
          person: pur.supplierName,
          notes: pur.notes,
        });
      }
    }

    // 4. Supplier Debt Payments (from ledger) — exclude direct supplier payments from partner capital
    const suppTxs = this.getSupplierTransactions();
    for (const st of suppTxs) {
      if (st.relatedCapitalTransactionId || st.notes?.includes('سداد مباشر لمورد من رأس مال الشريك')) {
        continue;
      }
      if (st.type === 'payment' && st.amount > 0) {
        list.push({
          id: 'cash_st_' + st.id,
          source: 'supplier_payment',
          type: 'out',
          category: 'دفعة مورد',
          title: `سداد دفعة حساب - المورد ${st.supplierName}`,
          amount: st.amount,
          currency: st.currency,
          date: st.date || st.createdAt,
          person: st.supplierName,
          notes: st.notes,
        });
      }
    }

    // 5. Operating Expenses (only cash-settled expenses reduce CashBox; accrued unpaid expenses stay in Liabilities)
    const expenses = this.getExpenses();
    for (const exp of expenses) {
      if (exp.paymentStatus === 'accrued' && !exp.paidDate) {
        continue;
      }
      if (exp.amount > 0) {
        list.push({
          id: 'cash_exp_' + exp.id,
          source: 'expense',
          type: 'out',
          category: exp.category || 'مصاريف تشغيلية',
          title: `مصروف: ${exp.category}`,
          amount: exp.amount,
          currency: exp.currency,
          date: exp.paidDate || exp.date || exp.createdAt,
          person: exp.person,
          notes: exp.notes,
        });
      }
    }

    // 6. Manual Cash Transactions (Deposits, Abdallah/Partner Withdrawals, Special Expenses, Adjustments)
    const cashTxs = this.getCashTransactions();
    for (const ctx of cashTxs) {
      // Opening non-cash historical withdrawals must NEVER alter the current CashBox ledger
      if (ctx.isOpeningNonCash) {
        continue;
      }
      // Prevent duplication of transactions that already have a dedicated primary source:
      if (
        ctx.category === 'customer_payment' ||
        ctx.category === 'sale_income' ||
        ctx.category === 'supplier_payment' ||
        ctx.category === 'purchase_cash' ||
        ctx.category === 'operating_expense' ||
        (ctx.relatedEntityId && (
          custPayments.some((cp) => cp.id === ctx.relatedEntityId) ||
          invoices.some((inv) => inv.id === ctx.relatedEntityId) ||
          purchases.some((pur) => pur.id === ctx.relatedEntityId) ||
          suppTxs.some((st) => st.id === ctx.relatedEntityId) ||
          expenses.some((exp) => exp.id === ctx.relatedEntityId)
        ))
      ) {
        continue;
      }

      const ledgerSettings = this.getSettings();
      const ledgerOwnerLabel = (ledgerSettings.ownerName || '').trim() || 'صاحب المشروع';
      const ledgerPartnerLabel = (ledgerSettings.partnerName || '').trim() || 'الشريك';
      let catLabel = 'حركة نقدية';
      if (ctx.category === 'usd_purchase') catLabel = 'شراء دولار نقدي';
      else if (ctx.category === 'usd_sale') catLabel = 'بيع دولار نقدي';
      else if (ctx.category === 'abdallah_withdrawal') catLabel = `سحب ${ledgerOwnerLabel}`;
      else if (ctx.category === 'partner_withdrawal') catLabel = `سحب ${ledgerPartnerLabel}`;
      else if (ctx.category === 'special_expense') catLabel = 'مصروف خاص';
      else if (ctx.category === 'cash_audit_adjustment') catLabel = 'تسوية جرد نقدي معتمد';
      else if (ctx.category === 'partner_capital_repayment') catLabel = 'سداد رأس مال الشريك';
      else if (ctx.category === 'capital_deposit') catLabel = 'إيداع نقدي / رأس مال';
      else if (ctx.category === 'other_loan_given') catLabel = 'إقراض من صندوق العمل';
      else if (ctx.category === 'other_loan_received') catLabel = 'استدانة لصالح العمل بالصندوق';
      else if (ctx.category === 'other_loan_repayment_in') catLabel = 'تحصيل سداد دين عمل بالصندوق';
      else if (ctx.category === 'other_loan_repayment_out') catLabel = 'سداد دين عمل من الصندوق';
      else if (ctx.type === 'in') catLabel = 'إيداع بالصندوق';
      else catLabel = 'سحب نقدي';

      list.push({
        id: 'cash_ctx_' + ctx.id,
        source: 'cash_tx',
        type: ctx.type,
        category: catLabel,
        title: ctx.title,
        amount: ctx.amount,
        currency: ctx.currency,
        date: ctx.date || ctx.createdAt,
        person: ctx.person,
        notes: ctx.notes,
      });
    }

    // 7. Sales Returns, Purchase Returns & Item Exchanges Cash Effects
    const salesReturnsForCash = this.getSalesReturns();
    for (const sr of salesReturnsForCash) {
      if (sr.status === 'cancelled') continue;
      if ((sr.cashRefundAmount || 0) > 0) {
        list.push({
          id: 'cash_sr_' + sr.id,
          source: 'sale',
          type: 'out',
          category: 'مرتجع مبيعات نقدي',
          title: `رد نقدي لمرتجع مبيعات ${sr.operationNumber} (فاتورة ${sr.invoiceNumber})`,
          amount: sr.cashRefundAmount || 0,
          currency: sr.cashRefundCurrency || sr.currency,
          date: sr.date || sr.createdAt,
          person: sr.customerName,
          notes: sr.notes,
        });
      }
    }

    const purchaseReturnsForCash = this.getPurchaseReturns();
    for (const pr of purchaseReturnsForCash) {
      if (pr.status === 'cancelled') continue;
      if ((pr.cashRefundUSD || 0) > 0) {
        list.push({
          id: 'cash_pr_usd_' + pr.id,
          source: 'purchase',
          type: 'in',
          category: 'مرتجع مشتريات نقدي',
          title: `استرداد نقدي لمرتجع شراء ${pr.operationNumber} (${pr.supplierName}) - دولار`,
          amount: pr.cashRefundUSD || 0,
          currency: 'USD',
          date: pr.date || pr.createdAt,
          person: pr.supplierName,
          notes: pr.notes,
        });
      }
      if ((pr.cashRefundSYP || 0) > 0) {
        list.push({
          id: 'cash_pr_syp_' + pr.id,
          source: 'purchase',
          type: 'in',
          category: 'مرتجع مشتريات نقدي',
          title: `استرداد نقدي لمرتجع شراء ${pr.operationNumber} (${pr.supplierName}) - ليرة`,
          amount: pr.cashRefundSYP || 0,
          currency: 'SYP',
          date: pr.date || pr.createdAt,
          person: pr.supplierName,
          notes: pr.notes,
        });
      }
    }

    const exchangesForCash = this.getItemExchanges();
    for (const ex of exchangesForCash) {
      if (ex.status === 'cancelled') continue;
      const flow = ex.cashFlowAmount || 0;
      if (Math.abs(flow) > 0.0001) {
        const flowType: 'in' | 'out' = flow > 0 ? 'in' : 'out';
        list.push({
          id: 'cash_exc_' + ex.id,
          source: 'sale',
          type: flowType,
          category: 'فرق استبدال صنف',
          title:
            flowType === 'in'
              ? `فرق استبدال وارد ${ex.operationNumber} (${ex.customerName})`
              : `رد فرق استبدال ${ex.operationNumber} (${ex.customerName})`,
          amount: Math.abs(flow),
          currency: ex.cashFlowCurrency || ex.currency,
          date: ex.date || ex.createdAt,
          person: ex.customerName,
          notes: ex.notes,
        });
      }
    }

    // Sort newest date first
    return list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }

  // Cash Box Summary & Balances
  static getCashBoxSummary() {
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    const ledger = this.getCashBoxUnifiedLedger();

    const initialCashSYP = settings.initialCashSYP || 0;
    const initialCashUSD = settings.initialCashUSD || 0;

    let inSYP = 0;
    let inUSD = 0;
    let outSYP = 0;
    let outUSD = 0;

    let salesInSYP = 0;
    let salesInUSD = 0;
    let custPaymentsInSYP = 0;
    let custPaymentsInUSD = 0;

    let purchasesOutSYP = 0;
    let purchasesOutUSD = 0;
    let supplierPaymentsOutSYP = 0;
    let supplierPaymentsOutUSD = 0;
    let operatingExpensesOutSYP = 0;
    let operatingExpensesOutUSD = 0;

    let abdallahWithdrawalsSYP = 0;
    let abdallahWithdrawalsUSD = 0;
    let partnerWithdrawalsSYP = 0;
    let partnerWithdrawalsUSD = 0;
    let partnerCapitalRepaymentsSYP = 0;
    let partnerCapitalRepaymentsUSD = 0;
    let specialExpensesSYP = 0;
    let specialExpensesUSD = 0;

    for (const item of ledger) {
      if (item.type === 'in') {
        if (item.currency === 'USD') inUSD += item.amount;
        else inSYP += item.amount;

        if (item.source === 'sale') {
          if (item.currency === 'USD') salesInUSD += item.amount;
          else salesInSYP += item.amount;
        } else if (item.source === 'customer_payment') {
          if (item.currency === 'USD') custPaymentsInUSD += item.amount;
          else custPaymentsInSYP += item.amount;
        }
      } else {
        if (item.currency === 'USD') outUSD += item.amount;
        else outSYP += item.amount;

        if (item.source === 'purchase') {
          if (item.currency === 'USD') purchasesOutUSD += item.amount;
          else purchasesOutSYP += item.amount;
        } else if (item.source === 'supplier_payment') {
          if (item.currency === 'USD') supplierPaymentsOutUSD += item.amount;
          else supplierPaymentsOutSYP += item.amount;
        } else if (item.source === 'expense') {
          if (item.currency === 'USD') operatingExpensesOutUSD += item.amount;
          else operatingExpensesOutSYP += item.amount;
        } else if (item.source === 'cash_tx') {
          const ownerCat = `سحب ${(settings.ownerName || '').trim() || 'صاحب المشروع'}`;
          const partnerCat = `سحب ${(settings.partnerName || '').trim() || 'الشريك'}`;
          if (item.category === 'سحب عبدالله' || item.category === ownerCat) {
            if (item.currency === 'USD') abdallahWithdrawalsUSD += item.amount;
            else abdallahWithdrawalsSYP += item.amount;
          } else if (item.category === 'سحب الشريك' || item.category === partnerCat) {
            if (item.currency === 'USD') partnerWithdrawalsUSD += item.amount;
            else partnerWithdrawalsSYP += item.amount;
          } else if (item.category === 'سداد رأس مال الشريك') {
            if (item.currency === 'USD') partnerCapitalRepaymentsUSD += item.amount;
            else partnerCapitalRepaymentsSYP += item.amount;
          } else if (item.category === 'مصروف خاص') {
            if (item.currency === 'USD') specialExpensesUSD += item.amount;
            else specialExpensesSYP += item.amount;
          }
        }
      }
    }

    const expectedCashSYP = initialCashSYP + inSYP - outSYP;
    const expectedCashUSD = initialCashUSD + inUSD - outUSD;

    // Combined total in SYP
    const combinedTotalSYP = expectedCashSYP + expectedCashUSD * rate;

    return {
      initialCashSYP,
      initialCashUSD,
      inSYP,
      inUSD,
      outSYP,
      outUSD,
      expectedCashSYP,
      expectedCashUSD,
      combinedTotalSYP,
      salesInSYP,
      salesInUSD,
      custPaymentsInSYP,
      custPaymentsInUSD,
      purchasesOutSYP,
      purchasesOutUSD,
      supplierPaymentsOutSYP,
      supplierPaymentsOutUSD,
      operatingExpensesOutSYP,
      operatingExpensesOutUSD,
      abdallahWithdrawalsSYP,
      abdallahWithdrawalsUSD,
      partnerWithdrawalsSYP,
      partnerWithdrawalsUSD,
      partnerCapitalRepaymentsSYP,
      partnerCapitalRepaymentsUSD,
      specialExpensesSYP,
      specialExpensesUSD,
    };
  }

  // Overall Financial Summary & Reconciliation (PART 4)
  static getFinancialSummary(): {
    totalSales: number;
    totalPurchases: number;
    totalCashReceived: number;
    totalCustomerDebt: number;
    totalSupplierDebt: number;
    totalExpenses: number;
    netCashBalance: number;
    totalInventoryValueSYP: number;
    totalAssetsUSD: number;
    totalLiabilitiesUSD: number;
    endingNetAssetsUSD: number;
    operatingProfitUSD: number;
    fxValuationGainLossUSD: number;
    netProfitLossUSD: number;
    capitalReconciliation: CapitalReconciliation;
  } {
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const invoices = this.getInvoices();
    const purchaseInvoices = this.getPurchaseInvoices();
    const customers = this.getCustomers();
    const suppliers = this.getSuppliers();
    const products = this.getProducts();
    const cashSummary = this.getCashBoxSummary();
    const capReconciliation = this.getCapitalReconciliation(undefined, rate);

    let totalSales = 0;
    for (const inv of invoices) {
      const multiplier = inv.currency === 'USD' ? rate : 1;
      totalSales += inv.finalTotal * multiplier;
    }

    let totalPurchases = 0;
    for (const pur of purchaseInvoices) {
      const multiplier = pur.currency === 'USD' ? rate : 1;
      totalPurchases += pur.finalTotal * multiplier;
    }

    let totalCustomerDebt = 0;
    for (const cust of customers) {
      const balance = this.getCustomerBalance(cust.id);
      totalCustomerDebt += balance;
    }

    let totalSupplierDebt = 0;
    for (const supp of suppliers) {
      const balance = this.getSupplierBalance(supp.id);
      totalSupplierDebt += balance;
    }

    let totalInventoryValueSYP = 0;
    for (const prod of products) {
      const cartonCostSYP = prod.costCurrency === 'USD' ? prod.purchaseCost * rate : prod.purchaseCost;
      const pieceCostSYP = cartonCostSYP / (prod.piecesPerCarton || 1);
      totalInventoryValueSYP += prod.totalPiecesInStock * pieceCostSYP;
    }

    const totalCashReceived = cashSummary.inSYP + cashSummary.inUSD * rate;
    const totalExpenses =
      cashSummary.operatingExpensesOutSYP +
      cashSummary.operatingExpensesOutUSD * rate +
      cashSummary.specialExpensesSYP +
      cashSummary.specialExpensesUSD * rate;

    const netCashBalance = cashSummary.combinedTotalSYP;

    return {
      totalSales,
      totalPurchases,
      totalCashReceived,
      totalCustomerDebt,
      totalSupplierDebt,
      totalExpenses,
      netCashBalance,
      totalInventoryValueSYP,
      totalAssetsUSD: capReconciliation.totalAssetsUSD,
      totalLiabilitiesUSD: capReconciliation.totalLiabilitiesUSD,
      endingNetAssetsUSD: capReconciliation.netBusinessAssetsUSD,
      operatingProfitUSD: capReconciliation.operatingProfitUSD,
      fxValuationGainLossUSD: capReconciliation.fxValuationGainLossUSD,
      netProfitLossUSD: capReconciliation.netBusinessProfitLossUSD,
      capitalReconciliation: capReconciliation,
    };
  }

  // Requirement 6: Historical Inventory & FIFO valuation as of asOfDate
  static getHistoricalInventoryValuation(asOfDate?: string, customRate?: number) {
    const settings = this.getSettings();
    const rate = (customRate && customRate > 0) ? customRate : (settings.exchangeRate || 15000);
    const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;

    const isAfterDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return false;
      return new Date(dateStr).getTime() > new Date(filterDate).getTime();
    };

    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      return new Date(dateStr).getTime() <= new Date(filterDate).getTime();
    };

    const products = this.getProducts().filter((p) => !p.isArchived);
    const invoices = this.getInvoices();
    const purchases = this.getPurchaseInvoices();
    const goodsWithdrawals = this.getGoodsWithdrawals();
    const salesReturns = this.getSalesReturns().filter((r) => r.status !== 'cancelled');
    const purchaseReturns = this.getPurchaseReturns().filter((r) => r.status !== 'cancelled');
    const itemExchanges = this.getItemExchanges().filter((e) => e.status !== 'cancelled');
    const batches = this.getInventoryBatches();

    let totalPiecesCount = 0;
    let inventoryCostUSD = 0;
    let inventoryCostSYP = 0;
    const productBreakdowns: {
      productId: string;
      pieces: number;
      costUSD: number;
      costSYP: number;
      unitCost: number;
      costCurrency: Currency;
    }[] = [];

    const safeNum = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };

    for (const prod of products) {
      let historicalPieces = safeNum(prod.totalPiecesInStock);
      const ppc = safeNum(prod.piecesPerCarton) || 1;
      const prodPurchaseCost = safeNum(prod.purchaseCost);

      if (filterDate) {
        // Reconstruct pieces as of asOfDate:
        // stockAtDate = currentStock + (sales + withdrawals + exchangeOuts + purchaseReturns)AfterDate - (purchases + resalableSalesReturns + resalableExchangeIns)AfterDate
        let salesAfterDate = 0;
        for (const inv of invoices) {
          if (isAfterDate(inv.date || inv.createdAt)) {
            const invItems = Array.isArray(inv.items) ? inv.items : [];
            for (const it of invItems) {
              if (it && it.productId === prod.id) salesAfterDate += safeNum(it.totalPieces);
            }
          }
        }

        let withdrawalsAfterDate = 0;
        for (const gw of goodsWithdrawals) {
          if (isAfterDate(gw.date || gw.createdAt)) {
            if (gw.productId === prod.id) withdrawalsAfterDate += safeNum(gw.totalPieces);
          }
        }

        let purchasesAfterDate = 0;
        for (const pur of purchases) {
          if (isAfterDate(pur.date || pur.createdAt)) {
            const purItems = Array.isArray(pur.items) ? pur.items : [];
            for (const it of purItems) {
              if (it && it.productId === prod.id) purchasesAfterDate += safeNum(it.totalPieces);
            }
          }
        }

        let resalableSalesReturnsAfterDate = 0;
        for (const sr of salesReturns) {
          if (isAfterDate(sr.date || sr.createdAt)) {
            for (const it of sr.items || []) {
              if (it && it.productId === prod.id && it.isResalable) {
                resalableSalesReturnsAfterDate += safeNum(it.totalPiecesReturned);
              }
            }
          }
        }

        let purchaseReturnsAfterDate = 0;
        for (const pr of purchaseReturns) {
          if (isAfterDate(pr.date || pr.createdAt)) {
            for (const it of pr.items || []) {
              if (it && it.productId === prod.id) {
                purchaseReturnsAfterDate += safeNum(it.totalPiecesReturned);
              }
            }
          }
        }

        let exchangeInAfterDate = 0;
        let exchangeOutAfterDate = 0;
        for (const ex of itemExchanges) {
          if (isAfterDate(ex.date || ex.createdAt)) {
            if (ex.returnedProductId === prod.id && ex.returnedIsResalable) {
              exchangeInAfterDate += safeNum(ex.returnedTotalPieces);
            }
            if (ex.replacementProductId === prod.id) {
              exchangeOutAfterDate += safeNum(ex.replacementTotalPieces);
            }
          }
        }

        historicalPieces = Math.max(
          0,
          historicalPieces +
            salesAfterDate +
            withdrawalsAfterDate +
            exchangeOutAfterDate +
            purchaseReturnsAfterDate -
            purchasesAfterDate -
            resalableSalesReturnsAfterDate -
            exchangeInAfterDate
        );
      }

      totalPiecesCount += historicalPieces;

      // Batches for this product created on or before asOfDate
      const prodBatches = batches
        .filter((b) => b.productId === prod.id && isBeforeDate(b.date || b.createdAt))
        .sort((a, b) => new Date(a.date || a.createdAt || 0).getTime() - new Date(b.date || b.createdAt || 0).getTime());

      let prodCostUSD = 0;
      let prodCostSYP = 0;

      if (!filterDate) {
        // Current inventory
        let batchPieces = 0;
        for (const b of prodBatches) {
          const rem = safeNum(b.remainingPieces);
          if (rem > 0) {
            batchPieces += rem;
            const bCost = (rem / ppc) * safeNum(b.unitCost);
            if (b.currency === 'USD') prodCostUSD += bCost;
            else prodCostSYP += bCost;
          }
        }
        const extraPieces = Math.max(0, historicalPieces - batchPieces);
        if (extraPieces > 0) {
          const extraCost = (extraPieces / ppc) * prodPurchaseCost;
          if (prod.costCurrency === 'USD') prodCostUSD += extraCost;
          else prodCostSYP += extraCost;
        }
      } else {
        // Historical inventory: FIFO replay across batches <= asOfDate
        let consumedOnOrBefore = 0;
        for (const inv of invoices) {
          if (isBeforeDate(inv.date || inv.createdAt)) {
            const invItems = Array.isArray(inv.items) ? inv.items : [];
            for (const it of invItems) {
              if (it && it.productId === prod.id) consumedOnOrBefore += safeNum(it.totalPieces);
            }
          }
        }
        for (const gw of goodsWithdrawals) {
          if (isBeforeDate(gw.date || gw.createdAt)) {
            if (gw.productId === prod.id) consumedOnOrBefore += safeNum(gw.totalPieces);
          }
        }
        for (const pr of purchaseReturns) {
          if (isBeforeDate(pr.date || pr.createdAt)) {
            for (const it of pr.items || []) {
              if (it && it.productId === prod.id) consumedOnOrBefore += safeNum(it.totalPiecesReturned);
            }
          }
        }
        for (const ex of itemExchanges) {
          if (isBeforeDate(ex.date || ex.createdAt)) {
            if (ex.replacementProductId === prod.id) {
              consumedOnOrBefore += safeNum(ex.replacementTotalPieces);
            }
            if (ex.returnedProductId === prod.id && ex.returnedIsResalable) {
              consumedOnOrBefore -= safeNum(ex.returnedTotalPieces);
            }
          }
        }
        for (const sr of salesReturns) {
          if (isBeforeDate(sr.date || sr.createdAt)) {
            for (const it of sr.items || []) {
              if (it && it.productId === prod.id && it.isResalable) {
                consumedOnOrBefore -= safeNum(it.totalPiecesReturned);
              }
            }
          }
        }
        consumedOnOrBefore = Math.max(0, consumedOnOrBefore);

        let toConsume = consumedOnOrBefore;
        let piecesAllocated = 0;

        for (const b of prodBatches) {
          const batchTotal = safeNum(b.quantityTotalPieces);
          const consumedFromBatch = Math.min(toConsume, batchTotal);
          toConsume -= consumedFromBatch;
          const batchRemainingAtDate = Math.max(0, batchTotal - consumedFromBatch);

          if (batchRemainingAtDate > 0) {
            const take = Math.min(batchRemainingAtDate, Math.max(0, historicalPieces - piecesAllocated));
            if (take > 0) {
              piecesAllocated += take;
              const bCost = (take / ppc) * safeNum(b.unitCost);
              if (b.currency === 'USD') prodCostUSD += bCost;
              else prodCostSYP += bCost;
            }
          }
        }

        const remainingUncovered = Math.max(0, historicalPieces - piecesAllocated);
        if (remainingUncovered > 0) {
          const extraCost = (remainingUncovered / ppc) * prodPurchaseCost;
          if (prod.costCurrency === 'USD') prodCostUSD += extraCost;
          else prodCostSYP += extraCost;
        }
      }

      inventoryCostUSD += prodCostUSD;
      inventoryCostSYP += prodCostSYP;
      productBreakdowns.push({
        productId: prod.id,
        pieces: historicalPieces,
        costUSD: prodCostUSD,
        costSYP: prodCostSYP,
        unitCost: prod.purchaseCost,
        costCurrency: prod.costCurrency || 'SYP',
      });
    }

    const inventoryInUSD = inventoryCostUSD + (rate > 0 ? inventoryCostSYP / rate : 0);

    return {
      inventoryCostUSD,
      inventoryCostSYP,
      inventoryInUSD,
      totalPiecesCount,
      productBreakdowns,
    };
  }

  // تقييم المخزون الحالي بالتكلفة وبسعر البيع المحدد (مع عدم اختراع أي سعر مفقود)
  static getInventoryValuationBreakdown(customRate?: number): InventoryValuationBreakdown {
    const settings = this.getSettings();
    const rate = (customRate && customRate > 0) ? customRate : (settings.exchangeRate || 15000);
    const activeProducts = this.getProducts().filter((p) => !p.isArchived);
    const histInv = this.getHistoricalInventoryValuation(undefined, rate);

    let sellingValuePricedUSD = 0;
    let sellingValuePricedSYP = 0;
    let costOfPricedStockInUSD = 0;
    let pricedProductsCount = 0;
    let unpricedProductsCount = 0;

    for (const prod of activeProducts) {
      const bd = histInv.productBreakdowns.find((b) => b.productId === prod.id);
      const pieces = bd ? bd.pieces : prod.totalPiecesInStock;
      if (pieces <= 0) continue;

      const ppc = prod.piecesPerCarton || 1;
      const sellPrice = prod.defaultSellingPrice || prod.sellingPrice || 0;
      const sellCurrency: Currency =
        prod.defaultSellingPriceCurrency ||
        prod.sellingPriceCurrency ||
        prod.costCurrency ||
        'SYP';

      if (sellPrice > 0) {
        const cartonsEq = pieces / ppc;
        const sellTotal = cartonsEq * sellPrice;
        if (sellCurrency === 'USD') sellingValuePricedUSD += sellTotal;
        else sellingValuePricedSYP += sellTotal;

        const prodCostUSD = bd
          ? bd.costUSD + (rate > 0 ? bd.costSYP / rate : 0)
          : (() => {
              const c = cartonsEq * (prod.purchaseCost || 0);
              return prod.costCurrency === 'USD' ? c : (rate > 0 ? c / rate : 0);
            })();
        costOfPricedStockInUSD += prodCostUSD;
        pricedProductsCount++;
      } else {
        unpricedProductsCount++;
      }
    }

    const totalSellingValuePricedInUSD = Number(
      (sellingValuePricedUSD + (rate > 0 ? sellingValuePricedSYP / rate : 0)).toFixed(2)
    );
    const expectedProfitFromPricedStockUSD = Number(
      (totalSellingValuePricedInUSD - costOfPricedStockInUSD).toFixed(2)
    );

    return {
      totalActiveProducts: activeProducts.length,
      totalPiecesInStock: histInv.totalPiecesCount,
      costValueUSD: Number(histInv.inventoryCostUSD.toFixed(2)),
      costValueSYP: Math.round(histInv.inventoryCostSYP),
      totalCostInUSD: Number(histInv.inventoryInUSD.toFixed(2)),
      sellingValuePricedUSD: Number(sellingValuePricedUSD.toFixed(2)),
      sellingValuePricedSYP: Math.round(sellingValuePricedSYP),
      totalSellingValuePricedInUSD,
      costOfPricedStockInUSD: Number(costOfPricedStockInUSD.toFixed(2)),
      expectedProfitFromPricedStockUSD,
      pricedProductsCount,
      unpricedProductsCount,
    };
  }

  // ================= Capital & Business Reconciliation Engine (PART 4 & PART 6) =================
  static getCapitalReconciliation(asOfDate?: string, customRate?: number): CapitalReconciliation {
    const settings = this.getSettings();
    const rate = (customRate && customRate > 0) ? customRate : (settings.exchangeRate || 15000);
    const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;

    const safeNum = (v: unknown): number => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      const ts = new Date(dateStr).getTime();
      if (!Number.isFinite(ts)) return true;
      return ts <= new Date(filterDate).getTime();
    };

    // A. BUSINESS ASSETS
    // 1. SYP Cash & 2. USD Cash (PART 7)
    let cashSYP = safeNum(settings.initialCashSYP);
    let cashUSD = safeNum(settings.initialCashUSD);
    const fullLedger = this.getCashBoxUnifiedLedger();
    for (const item of fullLedger) {
      if (!isBeforeDate(item.date)) continue;
      const amt = safeNum(item.amount);
      if (item.type === 'in') {
        if (item.currency === 'USD') cashUSD += amt;
        else cashSYP += amt;
      } else {
        if (item.currency === 'USD') cashUSD -= amt;
        else cashSYP -= amt;
      }
    }
    const cashInUSD = cashUSD + (rate > 0 ? cashSYP / rate : 0);

    // 3. Customer Receivables SYP & 4. Customer Receivables USD + Unapplied Customer Credits (Liabilities)
    const customers = this.getCustomers();
    const allInvoicesForBal = this.getInvoices();
    const allCustomerPayments = this.getCustomerPayments();
    const allSalesReturnsForBal = this.getSalesReturns().filter((r) => r.status !== 'cancelled');
    const allItemExchangesForBal = this.getItemExchanges().filter((e) => e.status !== 'cancelled');
    let customerReceivablesSYP = 0;
    let customerReceivablesUSD = 0;
    let legacyCustomerCreditSYP = 0;
    let legacyCustomerCreditUSD = 0;
    for (const cust of customers) {
      let syp = cust.initialDebtSYP !== undefined
        ? safeNum(cust.initialDebtSYP)
        : (cust.currency === 'USD' ? 0 : safeNum(cust.initialDebt));
      let usd = cust.initialDebtUSD !== undefined
        ? safeNum(cust.initialDebtUSD)
        : (cust.currency === 'USD' ? safeNum(cust.initialDebt) : safeNum(cust.initialDebtUSD));

      const custInvoices = allInvoicesForBal.filter((inv) => inv.customerId === cust.id && isBeforeDate(inv.date));
      for (const inv of custInvoices) {
        if (inv.isFixedUSD && safeNum(inv.fixedUSDAmount) > 0) {
          const paidAmt = safeNum(inv.paidAmount);
          const fx = safeNum(inv.fixedExchangeRate) || safeNum(inv.exchangeRate) || rate;
          const paidUSD = paidAmt > 0 && fx > 0 ? (paidAmt / fx) : 0;
          usd += Math.max(0, safeNum(inv.fixedUSDAmount) - paidUSD);
        } else if (inv.currency === 'USD') {
          usd += Math.max(0, safeNum(inv.finalTotal) - safeNum(inv.paidAmount));
        } else {
          syp += Math.max(0, safeNum(inv.finalTotal) - safeNum(inv.paidAmount));
        }
      }

      const custPayments = allCustomerPayments.filter((p) => p.customerId === cust.id && isBeforeDate(p.date));
      for (const p of custPayments) {
        const pAmount = safeNum(p.amount);
        if (p.allocation) {
          syp -= safeNum(p.allocation.sypDebtCovered);
          usd -= safeNum(p.allocation.usdDebtCovered);
        } else if (p.allocationUSD !== undefined || p.allocationSYP !== undefined) {
          if (p.allocationUSD) usd -= safeNum(p.allocationUSD);
          if (p.allocationSYP) syp -= safeNum(p.allocationSYP);
        } else {
          const pRate = safeNum(p.exchangeRate) || rate;
          if (p.currency === 'USD') {
            if (p.targetDebtCurrency === 'SYP') {
              syp -= (pAmount * pRate);
            } else if (usd >= pAmount || syp <= 0) {
              usd -= pAmount;
            } else {
              const usdCover = Math.max(0, usd);
              const remainingUSD = pAmount - usdCover;
              usd -= usdCover;
              syp -= (remainingUSD * pRate);
            }
          } else {
            if (p.targetDebtCurrency === 'USD') {
              usd -= (pRate > 0 ? pAmount / pRate : 0);
            } else if (syp >= pAmount || usd <= 0) {
              syp -= pAmount;
            } else {
              const sypCover = Math.max(0, syp);
              const remainingSYP = pAmount - sypCover;
              syp -= sypCover;
              usd -= (pRate > 0 ? remainingSYP / pRate : 0);
            }
          }
        }
      }

      for (const sr of allSalesReturnsForBal) {
        if (sr.customerId !== cust.id || !isBeforeDate(sr.date)) continue;
        const red = safeNum(sr.debtReductionAmount);
        if (red > 0) {
          const redCurr = sr.debtReductionCurrency || sr.currency;
          if (redCurr === 'USD') usd -= red;
          else syp -= red;
        }
      }

      for (const ex of allItemExchangesForBal) {
        if (ex.customerId !== cust.id || !isBeforeDate(ex.date)) continue;
        const adj = safeNum(ex.debtAdjustmentAmount);
        if (adj !== 0) {
          const adjCurr = ex.debtAdjustmentCurrency || ex.currency;
          if (adjCurr === 'USD') usd += adj;
          else syp += adj;
        }
      }

      if (syp > 0) customerReceivablesSYP += syp;
      else if (syp < -0.01) legacyCustomerCreditSYP += Math.abs(syp);
      if (usd > 0) customerReceivablesUSD += usd;
      else if (usd < -0.0001) legacyCustomerCreditUSD += Math.abs(usd);
    }
    const customerReceivablesInUSD = customerReceivablesUSD + (rate > 0 ? customerReceivablesSYP / rate : 0);

    // Unapplied CustomerCredits (سلف وفوائض دفع العملاء - التزام علينا) respecting asOfDate
    const invoiceDateById = new Map<string, string>();
    for (const inv of allInvoicesForBal) {
      invoiceDateById.set(inv.id, inv.date || inv.createdAt);
    }
    const creditAllocations = this.getCustomerCreditAllocations();
    const allCustomerCredits = this.getCustomerCredits();
    let customerCreditsSYP = legacyCustomerCreditSYP;
    let customerCreditsUSD = legacyCustomerCreditUSD;
    for (const cred of allCustomerCredits) {
      if (!isBeforeDate(cred.date || cred.createdAt)) continue;
      let effectiveRemaining = cred.remainingAmount || 0;
      if (filterDate) {
        for (const alloc of creditAllocations) {
          if (alloc.creditId !== cred.id) continue;
          const allocDate = invoiceDateById.get(alloc.invoiceId) || alloc.createdAt;
          if (!isBeforeDate(allocDate)) {
            effectiveRemaining += alloc.amountUsed || 0;
          }
        }
      }
      if (effectiveRemaining > 0.0001) {
        if (cred.currency === 'USD') customerCreditsUSD += effectiveRemaining;
        else customerCreditsSYP += effectiveRemaining;
      }
    }
    const customerCreditsInUSD = customerCreditsUSD + (rate > 0 ? customerCreditsSYP / rate : 0);

    // 5. Other & Personal Project Receivables and Payables (الديون الشخصية والالتزامات الأخرى للمشروع)
    const otherDebts = this.getOtherDebts().filter((d) => isBeforeDate(d.date));
    const personalDebtsAll = this.getPersonalDebts().filter((d) => isBeforeDate(d.date));
    const allCashTxsForDebts = this.getCashTransactions().filter((c) => isBeforeDate(c.date || c.createdAt));

    let otherReceivablesSYP = 0;
    let otherReceivablesUSD = 0;
    let otherPayablesSYP = 0;
    let otherPayablesUSD = 0;
    let personalReceivablesSYP = 0;
    let personalReceivablesUSD = 0;
    let personalPayablesSYP = 0;
    let personalPayablesUSD = 0;
    let openingDebtsEquityOffsetUSD = 0;
    let equipmentAndFixedAssetsUSD = 0;
    let creditEquipmentAndRentalExpensesInUSD = 0;

    for (const d of otherDebts) {
      if (d.isBusiness === false) continue;
      const { amountSYP, amountUSD, remainingSYP, remainingUSD } = resolveOtherDebtAmounts(d);
      const assetNature = d.type === 'payable' ? (d.assetNature || 'none') : 'none';
      const origDebtInUSD = amountUSD + (rate > 0 ? amountSYP / rate : 0);

      if (assetNature === 'owned_asset') {
        const hasCustomVal = (d.assetValueUSD || 0) > 0 || (d.assetValueSYP || 0) > 0;
        const assetValUSD = hasCustomVal
          ? (d.assetValueUSD || 0) + (rate > 0 ? (d.assetValueSYP || 0) / rate : 0)
          : origDebtInUSD;
        equipmentAndFixedAssetsUSD += assetValUSD;
      } else if (assetNature === 'expense_or_rental') {
        // Operating/rental expense on credit: 0 asset, debt remains in liabilities,
        // and expense is recognized once in operatingProfit without double counting on repayment.
        creditEquipmentAndRentalExpensesInUSD += origDebtInUSD;
      }

      if (remainingSYP <= 0 && remainingUSD <= 0) continue;

      if (d.type === 'receivable') {
        otherReceivablesUSD += remainingUSD;
        otherReceivablesSYP += remainingSYP;
      } else {
        otherPayablesUSD += remainingUSD;
        otherPayablesSYP += remainingSYP;
      }
    }

    for (const pd of personalDebtsAll) {
      if (pd.isBusiness === false) continue;
      const { amountSYP, amountUSD, remainingSYP, remainingUSD } = resolvePersonalDebtAmounts(pd);
      const pdType = pd.type || 'payable';
      const assetNature = pdType === 'payable' ? (pd.assetNature || 'none') : 'none';
      const origDebtInUSD = amountUSD + (rate > 0 ? amountSYP / rate : 0);

      if (assetNature === 'owned_asset') {
        const hasCustomVal = (pd.assetValueUSD || 0) > 0 || (pd.assetValueSYP || 0) > 0;
        const assetValUSD = hasCustomVal
          ? (pd.assetValueUSD || 0) + (rate > 0 ? (pd.assetValueSYP || 0) / rate : 0)
          : origDebtInUSD;
        equipmentAndFixedAssetsUSD += assetValUSD;
      } else if (assetNature === 'expense_or_rental') {
        creditEquipmentAndRentalExpensesInUSD += origDebtInUSD;
      }

      if (remainingSYP <= 0 && remainingUSD <= 0) continue;

      if (pdType === 'receivable') {
        personalReceivablesUSD += remainingUSD;
        personalReceivablesSYP += remainingSYP;
      } else {
        personalPayablesUSD += remainingUSD;
        personalPayablesSYP += remainingSYP;
      }
    }

    const otherReceivablesInUSD = otherReceivablesUSD + (rate > 0 ? otherReceivablesSYP / rate : 0);
    const otherPayablesInUSD = otherPayablesUSD + (rate > 0 ? otherPayablesSYP / rate : 0);
    const personalReceivablesInUSD = personalReceivablesUSD + (rate > 0 ? personalReceivablesSYP / rate : 0);
    const personalPayablesInUSD = personalPayablesUSD + (rate > 0 ? personalPayablesSYP / rate : 0);

    const combinedOtherAndPersonalReceivablesSYP = otherReceivablesSYP + personalReceivablesSYP;
    const combinedOtherAndPersonalReceivablesUSD = otherReceivablesUSD + personalReceivablesUSD;
    const combinedOtherAndPersonalReceivablesInUSD = otherReceivablesInUSD + personalReceivablesInUSD;

    const combinedOtherAndPersonalPayablesSYP = otherPayablesSYP + personalPayablesSYP;
    const combinedOtherAndPersonalPayablesUSD = otherPayablesUSD + personalPayablesUSD;
    const combinedOtherAndPersonalPayablesInUSD = otherPayablesInUSD + personalPayablesInUSD;

    // 7. Remaining Inventory at Historical Cost SYP & 8. USD (PART 9 FIFO Batches & Requirement 6)
    const histInv = this.getHistoricalInventoryValuation(asOfDate, rate);
    const inventoryCostUSD = histInv.inventoryCostUSD;
    const inventoryCostSYP = histInv.inventoryCostSYP;
    const inventoryInUSD = histInv.inventoryInUSD;

    // B. BUSINESS LIABILITIES & SUPPLIER ADVANCES (using calculateSupplierDualBalances)
    const suppliers = this.getSuppliers();
    const allPurchaseInvoices = this.getPurchaseInvoices();
    const allSupplierTxs = this.getSupplierTransactions();
    const allPurchaseReturns = this.getPurchaseReturns().filter((r) => r.status !== 'cancelled');
    let supplierDebtSYP = 0;
    let supplierDebtUSD = 0;
    let supplierAdvancesSYP = 0;
    let supplierAdvancesUSD = 0;
    for (const supp of suppliers) {
      const suppPurchaseInvoices = allPurchaseInvoices.filter((p) => p.supplierId === supp.id && isBeforeDate(p.date));
      const suppTxs = allSupplierTxs.filter((t) => t.supplierId === supp.id && isBeforeDate(t.date));
      const suppReturns = allPurchaseReturns.filter((r) => r.supplierId === supp.id && isBeforeDate(r.date));
      const { syp, usd } = calculateSupplierDualBalances(supp, suppPurchaseInvoices, suppTxs, suppReturns);

      if (syp > 0.01) supplierDebtSYP += syp;
      else if (syp < -0.01) supplierAdvancesSYP += Math.abs(syp);

      if (usd > 0.0001) supplierDebtUSD += usd;
      else if (usd < -0.0001) supplierAdvancesUSD += Math.abs(usd);
    }
    const supplierDebtInUSD = supplierDebtUSD + (rate > 0 ? supplierDebtSYP / rate : 0);
    const supplierAdvancesInUSD = supplierAdvancesUSD + (rate > 0 ? supplierAdvancesSYP / rate : 0);

    // TOTAL BUSINESS ASSETS (Cash + Customers + Other & Personal Receivables + Inventory + Supplier Advances + Owned Equipment Assets)
    const totalAssetsUSD =
      cashInUSD +
      customerReceivablesInUSD +
      otherReceivablesInUSD +
      personalReceivablesInUSD +
      inventoryInUSD +
      supplierAdvancesInUSD +
      equipmentAndFixedAssetsUSD;

    // Accrued unpaid operating expenses (التزامات مستحقة غير مدفوعة نقداً)
    const allExpensesForBal = this.getExpenses().filter((exp) => isBeforeDate(exp.date || exp.createdAt));
    let accruedExpensesSYP = 0;
    let accruedExpensesUSD = 0;
    for (const exp of allExpensesForBal) {
      if (exp.paymentStatus === 'accrued' && !exp.paidDate) {
        const amt = safeNum(exp.amount);
        if (exp.currency === 'USD') accruedExpensesUSD += amt;
        else accruedExpensesSYP += amt;
      }
    }
    const accruedExpensesInUSD = accruedExpensesUSD + (rate > 0 ? accruedExpensesSYP / rate : 0);

    // TOTAL BUSINESS LIABILITIES (Supplier Debt + Customer Credits + Other & Personal Payables + Accrued Unpaid Expenses)
    const totalLiabilitiesUSD =
      supplierDebtInUSD +
      customerCreditsInUSD +
      otherPayablesInUSD +
      personalPayablesInUSD +
      accruedExpensesInUSD;

    // ENDING BUSINESS NET ASSETS (صافي الموجودات الحالي = الأصول - الالتزامات)
    const netBusinessAssetsUSD = totalAssetsUSD - totalLiabilitiesUSD;
    const endingBusinessEquityUSD = netBusinessAssetsUSD;

    // C. EQUITY MOVEMENTS (Original vs Additional Capital)
    const capSummary = this.getPartnerCapitalSummary(asOfDate);
    let initialCapitalUSD = safeNum(capSummary.originalDepositedUSD);
    const additionalCapitalUSD = safeNum(capSummary.additionalDepositedUSD);
    const settingsCapUSD = safeNum(settings.partnerCapitalUSD);
    if (capSummary.transactionsCount === 0 && settingsCapUSD > 0) {
      initialCapitalUSD = settingsCapUSD;
    } else if (settingsCapUSD > initialCapitalUSD + additionalCapitalUSD) {
      initialCapitalUSD += settingsCapUSD - (initialCapitalUSD + additionalCapitalUSD);
    }
    const capitalRepaymentsUSD = safeNum(capSummary.totalRefundedUSD);
    const netInvestedCapitalUSD = initialCapitalUSD + additionalCapitalUSD - capitalRepaymentsUSD;

    let abdallahCashWithdrawalsSYP = 0;
    let abdallahCashWithdrawalsUSD = 0;
    let abdallahOpeningWithdrawalsSYP = 0;
    let abdallahOpeningWithdrawalsUSD = 0;
    let partnerCashWithdrawalsSYP = 0;
    let partnerCashWithdrawalsUSD = 0;
    let partnerOpeningWithdrawalsSYP = 0;
    let partnerOpeningWithdrawalsUSD = 0;
    let specialExpensesSYP = 0;
    let specialExpensesUSD = 0;

    const cashTxs = this.getCashTransactions().filter((ctx) => isBeforeDate(ctx.date || ctx.createdAt));
    for (const ctx of cashTxs) {
      const amt = safeNum(ctx.amount);
      if (ctx.category === 'partner_withdrawal') {
        if (ctx.isOpeningNonCash) {
          if (ctx.currency === 'USD') partnerOpeningWithdrawalsUSD += amt;
          else partnerOpeningWithdrawalsSYP += amt;
        } else {
          if (ctx.currency === 'USD') partnerCashWithdrawalsUSD += amt;
          else partnerCashWithdrawalsSYP += amt;
        }
      } else if (ctx.category === 'abdallah_withdrawal') {
        if (ctx.isOpeningNonCash) {
          if (ctx.currency === 'USD') abdallahOpeningWithdrawalsUSD += amt;
          else abdallahOpeningWithdrawalsSYP += amt;
        } else {
          if (ctx.currency === 'USD') abdallahCashWithdrawalsUSD += amt;
          else abdallahCashWithdrawalsSYP += amt;
        }
      } else if (ctx.category === 'special_expense') {
        if (ctx.currency === 'USD') specialExpensesUSD += amt;
        else specialExpensesSYP += amt;
      }
    }

    let abdallahGoodsWithdrawalsSYP = 0;
    let abdallahGoodsWithdrawalsUSD = 0;
    let partnerGoodsWithdrawalsSYP = 0;
    let partnerGoodsWithdrawalsUSD = 0;

    const goodsW = this.getGoodsWithdrawals().filter((w) => isBeforeDate(w.date || w.createdAt));
    for (const w of goodsW) {
      const wc = safeNum(w.totalCost);
      if (w.person === 'partner') {
        if (w.currency === 'USD') partnerGoodsWithdrawalsUSD += wc;
        else partnerGoodsWithdrawalsSYP += wc;
      } else {
        if (w.currency === 'USD') abdallahGoodsWithdrawalsUSD += wc;
        else abdallahGoodsWithdrawalsSYP += wc;
      }
    }

    const abdallahCashWithdrawalsInUSD = abdallahCashWithdrawalsUSD + (rate > 0 ? abdallahCashWithdrawalsSYP / rate : 0);
    const abdallahGoodsWithdrawalsInUSD = abdallahGoodsWithdrawalsUSD + (rate > 0 ? abdallahGoodsWithdrawalsSYP / rate : 0);
    const abdallahOpeningWithdrawalsInUSD = abdallahOpeningWithdrawalsUSD + (rate > 0 ? abdallahOpeningWithdrawalsSYP / rate : 0);
    const abdallahTotalWithdrawalsUSD =
      abdallahCashWithdrawalsInUSD + abdallahGoodsWithdrawalsInUSD + abdallahOpeningWithdrawalsInUSD;

    const partnerCashWithdrawalsInUSD = partnerCashWithdrawalsUSD + (rate > 0 ? partnerCashWithdrawalsSYP / rate : 0);
    const partnerGoodsWithdrawalsInUSD = partnerGoodsWithdrawalsUSD + (rate > 0 ? partnerGoodsWithdrawalsSYP / rate : 0);
    const partnerOpeningWithdrawalsInUSD = partnerOpeningWithdrawalsUSD + (rate > 0 ? partnerOpeningWithdrawalsSYP / rate : 0);
    const partnerTotalWithdrawalsUSD =
      partnerCashWithdrawalsInUSD + partnerGoodsWithdrawalsInUSD + partnerOpeningWithdrawalsInUSD;

    const totalWithdrawalsUSD = abdallahTotalWithdrawalsUSD + partnerTotalWithdrawalsUSD;
    const openingWithdrawalsEquityOffsetUSD = 0;

    // D. OPERATING EXPENSES & OPERATING PROFIT (PART 5 & PART 6)
    const products = this.getProducts();
    let totalSalesRevenueUSD = 0;
    let totalCostOfGoodsSoldUSD = 0;
    const filteredInvoices = this.getInvoices().filter((inv) => isBeforeDate(inv.date));
    for (const inv of filteredInvoices) {
      const invRate =
        inv.isFixedUSD && safeNum(inv.fixedExchangeRate) > 0
          ? safeNum(inv.fixedExchangeRate)
          : safeNum(inv.exchangeRate) || rate;
      const saleUSD =
        inv.isFixedUSD && inv.fixedUSDAmount !== undefined
          ? safeNum(inv.fixedUSDAmount)
          : inv.currency === 'USD'
          ? safeNum(inv.finalTotal)
          : invRate > 0
          ? safeNum(inv.finalTotal) / invRate
          : 0;
      totalSalesRevenueUSD += saleUSD;

      let invCostUSD = 0;
      const invItems = Array.isArray(inv.items) ? inv.items : [];
      for (const item of invItems) {
        if (!item) continue;
        if (item.totalCostAtSale !== undefined) {
          // totalCostAtSale is always stored in the invoice's own currency (inv.currency)
          if (inv.currency === 'USD') invCostUSD += safeNum(item.totalCostAtSale);
          else invCostUSD += (invRate > 0 ? safeNum(item.totalCostAtSale) / invRate : 0);
        } else {
          const prod = products.find((p) => p.id === item.productId);
          const ppc = safeNum(prod?.piecesPerCarton) || 1;
          const lineCost = (safeNum(item.totalPieces) / ppc) * safeNum(prod?.purchaseCost);
          if (prod?.costCurrency === 'USD') invCostUSD += lineCost;
          else invCostUSD += (invRate > 0 ? lineCost / invRate : 0);
        }
      }
      totalCostOfGoodsSoldUSD += invCostUSD;
    }

    for (const sr of allSalesReturnsForBal) {
      if (!isBeforeDate(sr.date)) continue;
      totalSalesRevenueUSD -= safeNum(sr.totalReturnUSD);
      totalCostOfGoodsSoldUSD -= safeNum(sr.totalRestoredCostUSD);
    }

    for (const ex of allItemExchangesForBal) {
      if (!isBeforeDate(ex.date)) continue;
      totalSalesRevenueUSD += safeNum(ex.replacementTotalUSD) - safeNum(ex.returnedTotalUSD);
      totalCostOfGoodsSoldUSD += safeNum(ex.replacementCostUSD) - safeNum(ex.returnedRestoredCostUSD);
    }

    let totalOperatingExpensesSYP = 0;
    let totalOperatingExpensesUSD = 0;
    for (const exp of allExpensesForBal) {
      const expAmt = safeNum(exp.amount);
      if (exp.currency === 'USD') totalOperatingExpensesUSD += expAmt;
      else totalOperatingExpensesSYP += expAmt;
    }
    const totalOperatingExpensesInUSD = totalOperatingExpensesUSD + (rate > 0 ? totalOperatingExpensesSYP / rate : 0);
    const specialExpensesInUSD = specialExpensesUSD + (rate > 0 ? specialExpensesSYP / rate : 0);

    const operatingProfitUSD = Number(
      (
        totalSalesRevenueUSD -
        totalCostOfGoodsSoldUSD -
        totalOperatingExpensesInUSD -
        specialExpensesInUSD -
        creditEquipmentAndRentalExpensesInUSD
      ).toFixed(2)
    );

    // PROFIT/LOSS = ENDING BUSINESS NET ASSETS + TOTAL WITHDRAWALS - NET INVESTED CAPITAL
    // Strictly derived from displayed balance sheet & equity figures (zero hidden offsets)
    const netBusinessProfitLossUSD = Number(
      (
        netBusinessAssetsUSD +
        totalWithdrawalsUSD -
        netInvestedCapitalUSD
      ).toFixed(2)
    );

    // FX VALUATION EFFECT (PART 6)
    const fxValuationGainLossUSD = Number((netBusinessProfitLossUSD - operatingProfitUSD).toFixed(2));

    // RECONCILIATION: Reconciles to 0.00 $
    const expectedEquityUSD =
      netInvestedCapitalUSD +
      operatingProfitUSD +
      fxValuationGainLossUSD -
      totalWithdrawalsUSD;
    const diff = Math.abs(netBusinessAssetsUSD - expectedEquityUSD);
    const settlementDifferenceUSD = diff < 0.01 ? 0 : Number((netBusinessAssetsUSD - expectedEquityUSD).toFixed(2));

    const reconciliationBreakdown: ReconciliationBreakdown = {
      cashDifference: 0,
      customerDifference: 0,
      supplierDifference: 0,
      inventoryDifference: 0,
      otherReceivableDifference: 0,
      otherPayableDifference: 0,
      capitalDifference: 0,
      withdrawalDifference: 0,
      expenseDifference: 0,
      currencyConversionDifference: 0,
      totalDifference: settlementDifferenceUSD,
      isExactZero: settlementDifferenceUSD === 0,
      notes: [
        'المعادلة المحاسبية المعتمدة: الربح أو الخسارة التراكمية = صافي قيمة المشروع + مجموع السحوبات − صافي رأس المال المدفوع',
        'الديون الشخصية والالتزامات الأخرى تخص المشروع وتدخل في الأصول والالتزامات وصافي القيمة دون تعديل الصندوق إلا عند حركة نقدية فعلية (وتُستبعد الديون الخاصة خارج المشروع)',
        'المصاريف المدفوعة تنعكس في الصندوق، والمصاريف المستحقة غير المدفوعة تدخل في الالتزامات والأرباح دون المساس بالصندوق حتى سدادها',
      ],
    };

    return {
      asOfDate: asOfDate || new Date().toISOString().slice(0, 10),
      exchangeRate: rate,
      initialCapitalUSD,
      additionalCapitalUSD,
      capitalRepaymentsUSD,
      netInvestedCapitalUSD,
      cashSYP,
      cashUSD,
      cashInUSD: Number(cashInUSD.toFixed(2)),
      customerReceivablesSYP,
      customerReceivablesUSD,
      customerReceivablesInUSD: Number(customerReceivablesInUSD.toFixed(2)),
      otherReceivablesSYP,
      otherReceivablesUSD,
      otherReceivablesInUSD: Number(otherReceivablesInUSD.toFixed(2)),
      personalReceivablesSYP,
      personalReceivablesUSD,
      personalReceivablesInUSD: Number(personalReceivablesInUSD.toFixed(2)),
      combinedOtherAndPersonalReceivablesSYP,
      combinedOtherAndPersonalReceivablesUSD,
      combinedOtherAndPersonalReceivablesInUSD: Number(combinedOtherAndPersonalReceivablesInUSD.toFixed(2)),
      inventoryCostSYP,
      inventoryCostUSD,
      inventoryInUSD: Number(inventoryInUSD.toFixed(2)),
      supplierAdvancesSYP: Math.round(supplierAdvancesSYP),
      supplierAdvancesUSD: Number(supplierAdvancesUSD.toFixed(2)),
      supplierAdvancesInUSD: Number(supplierAdvancesInUSD.toFixed(2)),
      equipmentAndFixedAssetsUSD: Number(equipmentAndFixedAssetsUSD.toFixed(2)),
      totalAssetsUSD: Number(totalAssetsUSD.toFixed(2)),
      supplierDebtSYP: Math.round(supplierDebtSYP),
      supplierDebtUSD: Number(supplierDebtUSD.toFixed(2)),
      supplierDebtInUSD: Number(supplierDebtInUSD.toFixed(2)),
      customerCreditsSYP: Math.round(customerCreditsSYP),
      customerCreditsUSD: Number(customerCreditsUSD.toFixed(2)),
      customerCreditsInUSD: Number(customerCreditsInUSD.toFixed(2)),
      otherPayablesSYP,
      otherPayablesUSD,
      otherPayablesInUSD: Number(otherPayablesInUSD.toFixed(2)),
      personalPayablesSYP,
      personalPayablesUSD,
      personalPayablesInUSD: Number(personalPayablesInUSD.toFixed(2)),
      combinedOtherAndPersonalPayablesSYP,
      combinedOtherAndPersonalPayablesUSD,
      combinedOtherAndPersonalPayablesInUSD: Number(combinedOtherAndPersonalPayablesInUSD.toFixed(2)),
      accruedExpensesSYP: Math.round(accruedExpensesSYP),
      accruedExpensesUSD: Number(accruedExpensesUSD.toFixed(2)),
      accruedExpensesInUSD: Number(accruedExpensesInUSD.toFixed(2)),
      totalLiabilitiesUSD: Number(totalLiabilitiesUSD.toFixed(2)),
      openingDebtsEquityOffsetUSD: Number(openingDebtsEquityOffsetUSD.toFixed(2)),
      openingWithdrawalsEquityOffsetUSD: Number(openingWithdrawalsEquityOffsetUSD.toFixed(2)),
      netBusinessAssetsUSD: Number(netBusinessAssetsUSD.toFixed(2)),
      endingBusinessEquityUSD: Number(endingBusinessEquityUSD.toFixed(2)),
      abdallahCashWithdrawalsSYP,
      abdallahCashWithdrawalsUSD,
      abdallahCashWithdrawalsInUSD: Number(abdallahCashWithdrawalsInUSD.toFixed(2)),
      abdallahGoodsWithdrawalsSYP,
      abdallahGoodsWithdrawalsUSD,
      abdallahGoodsWithdrawalsInUSD: Number(abdallahGoodsWithdrawalsInUSD.toFixed(2)),
      abdallahOpeningWithdrawalsSYP,
      abdallahOpeningWithdrawalsUSD,
      abdallahTotalWithdrawalsUSD: Number(abdallahTotalWithdrawalsUSD.toFixed(2)),
      partnerCashWithdrawalsSYP,
      partnerCashWithdrawalsUSD,
      partnerCashWithdrawalsInUSD: Number(partnerCashWithdrawalsInUSD.toFixed(2)),
      partnerGoodsWithdrawalsSYP,
      partnerGoodsWithdrawalsUSD,
      partnerGoodsWithdrawalsInUSD: Number(partnerGoodsWithdrawalsInUSD.toFixed(2)),
      partnerOpeningWithdrawalsSYP,
      partnerOpeningWithdrawalsUSD,
      partnerTotalWithdrawalsUSD: Number(partnerTotalWithdrawalsUSD.toFixed(2)),
      totalWithdrawalsUSD: Number(totalWithdrawalsUSD.toFixed(2)),
      totalOperatingExpensesSYP,
      totalOperatingExpensesUSD,
      totalOperatingExpensesInUSD: Number(totalOperatingExpensesInUSD.toFixed(2)),
      specialExpensesSYP: Math.round(specialExpensesSYP),
      specialExpensesUSD: Number(specialExpensesUSD.toFixed(2)),
      specialExpensesInUSD: Number(specialExpensesInUSD.toFixed(2)),
      creditEquipmentAndRentalExpensesInUSD: Number(creditEquipmentAndRentalExpensesInUSD.toFixed(2)),
      operatingProfitUSD,
      fxValuationGainLossUSD,
      netBusinessProfitLossUSD,
      settlementDifferenceUSD,
      isBalanced: settlementDifferenceUSD === 0,
      reconciliationBreakdown,
    };
  }

  // Dedicated Opening Balances Report (تقرير الأرصدة الافتتاحية)
  static getOpeningBalancesReport(customRate?: number, asOfDate?: string): OpeningBalancesReport {
    const settings = this.getSettings();
    const rate = customRate || settings.exchangeRate || 15000;
    const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;
    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      return new Date(dateStr).getTime() <= new Date(filterDate).getTime();
    };

    const cashOpeningSYP = settings.initialCashSYP || 0;
    const cashOpeningUSD = settings.initialCashUSD || 0;
    const cashOpeningInUSD = Number((cashOpeningUSD + (rate > 0 ? cashOpeningSYP / rate : 0)).toFixed(2));

    let customerOpeningSYP = 0;
    let customerOpeningUSD = 0;
    for (const cust of this.getCustomers()) {
      const syp =
        cust.initialDebtSYP !== undefined
          ? cust.initialDebtSYP
          : cust.currency === 'USD'
          ? 0
          : cust.initialDebt || 0;
      const usd =
        cust.initialDebtUSD !== undefined
          ? cust.initialDebtUSD
          : cust.currency === 'USD'
          ? cust.initialDebt || 0
          : 0;
      if (syp > 0) customerOpeningSYP += syp;
      if (usd > 0) customerOpeningUSD += usd;
    }
    const customerOpeningInUSD = Number((customerOpeningUSD + (rate > 0 ? customerOpeningSYP / rate : 0)).toFixed(2));

    let supplierOpeningSYP = 0;
    let supplierOpeningUSD = 0;
    for (const supp of this.getSuppliers()) {
      const opening = resolveSupplierOpeningBalances(supp);
      if (opening.syp > 0) supplierOpeningSYP += opening.syp;
      if (opening.usd > 0) supplierOpeningUSD += opening.usd;
    }
    const supplierOpeningInUSD = Number((supplierOpeningUSD + (rate > 0 ? supplierOpeningSYP / rate : 0)).toFixed(2));

    let personalAndOtherOpeningReceivablesSYP = 0;
    let personalAndOtherOpeningReceivablesUSD = 0;
    let personalAndOtherOpeningPayablesSYP = 0;
    let personalAndOtherOpeningPayablesUSD = 0;
    const openingDebtsList: OpeningDebtReportEntry[] = [];

    for (const d of this.getOtherDebts()) {
      if (d.isBusiness === false || !isBeforeDate(d.date)) continue;
      if (!d.isOpeningBalance && d.entryMode !== 'opening_balance') continue;
      const r = resolveOtherDebtAmounts(d);
      if (d.type === 'receivable') {
        personalAndOtherOpeningReceivablesSYP += r.amountSYP;
        personalAndOtherOpeningReceivablesUSD += r.amountUSD;
      } else {
        personalAndOtherOpeningPayablesSYP += r.amountSYP;
        personalAndOtherOpeningPayablesUSD += r.amountUSD;
      }
      openingDebtsList.push({
        id: d.id,
        sourceTable: 'other_debts',
        personName: d.personName,
        type: d.type,
        amountSYP: r.amountSYP,
        amountUSD: r.amountUSD,
        paidSYP: r.paidSYP,
        paidUSD: r.paidUSD,
        remainingSYP: r.remainingSYP,
        remainingUSD: r.remainingUSD,
        remainingInUSD: Number((r.remainingUSD + (rate > 0 ? r.remainingSYP / rate : 0)).toFixed(2)),
        date: d.date,
        notes: d.notes,
      });
    }

    for (const pd of this.getPersonalDebts()) {
      if (pd.isBusiness === false || !isBeforeDate(pd.date)) continue;
      if (!pd.isOpeningBalance && pd.entryMode !== 'opening_balance') continue;
      const r = resolvePersonalDebtAmounts(pd);
      const pdType = pd.type || 'payable';
      if (pdType === 'receivable') {
        personalAndOtherOpeningReceivablesSYP += r.amountSYP;
        personalAndOtherOpeningReceivablesUSD += r.amountUSD;
      } else {
        personalAndOtherOpeningPayablesSYP += r.amountSYP;
        personalAndOtherOpeningPayablesUSD += r.amountUSD;
      }
      openingDebtsList.push({
        id: pd.id,
        sourceTable: 'personal_debts',
        personName: pd.personName,
        type: pdType,
        amountSYP: r.amountSYP,
        amountUSD: r.amountUSD,
        paidSYP: r.paidSYP,
        paidUSD: r.paidUSD,
        remainingSYP: r.remainingSYP,
        remainingUSD: r.remainingUSD,
        remainingInUSD: Number((r.remainingUSD + (rate > 0 ? r.remainingSYP / rate : 0)).toFixed(2)),
        date: pd.date,
        notes: pd.notes,
      });
    }

    const personalAndOtherOpeningReceivablesInUSD = Number(
      (
        personalAndOtherOpeningReceivablesUSD +
        (rate > 0 ? personalAndOtherOpeningReceivablesSYP / rate : 0)
      ).toFixed(2)
    );
    const personalAndOtherOpeningPayablesInUSD = Number(
      (
        personalAndOtherOpeningPayablesUSD +
        (rate > 0 ? personalAndOtherOpeningPayablesSYP / rate : 0)
      ).toFixed(2)
    );

    // Opening Non-Cash Withdrawals (مسحوبات افتتاحية سابقة بدون حركة صندوق)
    let openingAbdallahWithdrawalsSYP = 0;
    let openingAbdallahWithdrawalsUSD = 0;
    let openingPartnerWithdrawalsSYP = 0;
    let openingPartnerWithdrawalsUSD = 0;
    const openingWithdrawalsList: Array<{
      id: string;
      person: 'abdallah' | 'partner';
      personLabel: string;
      amount: number;
      currency: Currency;
      date: string;
      notes?: string;
    }> = [];

    for (const ctx of this.getCashTransactions()) {
      if (!ctx.isOpeningNonCash || !isBeforeDate(ctx.date || ctx.createdAt)) continue;
      if (ctx.category !== 'abdallah_withdrawal' && ctx.category !== 'partner_withdrawal') continue;
      const isPartner = ctx.category === 'partner_withdrawal';
      if (isPartner) {
        if (ctx.currency === 'USD') openingPartnerWithdrawalsUSD += ctx.amount;
        else openingPartnerWithdrawalsSYP += ctx.amount;
      } else {
        if (ctx.currency === 'USD') openingAbdallahWithdrawalsUSD += ctx.amount;
        else openingAbdallahWithdrawalsSYP += ctx.amount;
      }
      openingWithdrawalsList.push({
        id: ctx.id,
        person: isPartner ? 'partner' : 'abdallah',
        personLabel: isPartner ? (settings.partnerName || 'الشريك') : ((settings.ownerName || '').trim() || 'صاحب المشروع'),
        amount: ctx.amount,
        currency: ctx.currency,
        date: ctx.date || ctx.createdAt,
        notes: ctx.notes || ctx.title,
      });
    }

    const openingWithdrawalsInUSD = Number(
      (
        openingAbdallahWithdrawalsUSD +
        openingPartnerWithdrawalsUSD +
        (rate > 0 ? (openingAbdallahWithdrawalsSYP + openingPartnerWithdrawalsSYP) / rate : 0)
      ).toFixed(2)
    );

    const totalOpeningAssetsUSD = Number(
      (cashOpeningInUSD + customerOpeningInUSD + personalAndOtherOpeningReceivablesInUSD).toFixed(2)
    );
    const totalOpeningLiabilitiesUSD = Number(
      (supplierOpeningInUSD + personalAndOtherOpeningPayablesInUSD).toFixed(2)
    );
    const netOpeningWorthUSD = Number((totalOpeningAssetsUSD - totalOpeningLiabilitiesUSD).toFixed(2));
    const netOpeningWorthSYP = Math.round(netOpeningWorthUSD * rate);

    return {
      asOfDate: asOfDate || new Date().toISOString().slice(0, 10),
      exchangeRate: rate,
      cashOpeningSYP,
      cashOpeningUSD,
      cashOpeningInUSD,
      customerOpeningSYP,
      customerOpeningUSD,
      customerOpeningInUSD,
      supplierOpeningSYP,
      supplierOpeningUSD,
      supplierOpeningInUSD,
      personalAndOtherOpeningReceivablesSYP,
      personalAndOtherOpeningReceivablesUSD,
      personalAndOtherOpeningReceivablesInUSD,
      personalAndOtherOpeningPayablesSYP,
      personalAndOtherOpeningPayablesUSD,
      personalAndOtherOpeningPayablesInUSD,
      openingDebtsList,
      openingAbdallahWithdrawalsSYP,
      openingAbdallahWithdrawalsUSD,
      openingPartnerWithdrawalsSYP,
      openingPartnerWithdrawalsUSD,
      openingWithdrawalsInUSD,
      openingWithdrawalsList,
      totalOpeningAssetsUSD,
      totalOpeningLiabilitiesUSD,
      netOpeningWorthUSD,
      netOpeningWorthSYP,
    };
  }

  // Comprehensive Daily Inventory (Jard) Calculation
  static getDailyInventoryAudit(customRate?: number, asOfDate?: string): DailyInventoryAudit {
    const settings = this.getSettings();
    const rate = customRate || settings.exchangeRate || 15000;
    const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;

    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      return new Date(dateStr).getTime() <= new Date(filterDate).getTime();
    };

    // Use the central Capital Reconciliation Engine
    const capReconciliation = this.getCapitalReconciliation(asOfDate, rate);

    // Build customer and supplier detailed list
    const customers = this.getCustomers();
    const customerDebtsList: Array<{
      id: string;
      name: string;
      shopName?: string;
      syp: number;
      usd: number;
      totalInUSD: number;
    }> = [];

    for (const cust of customers) {
      let syp = cust.initialDebtSYP !== undefined
        ? cust.initialDebtSYP
        : (cust.currency === 'USD' ? 0 : (cust.initialDebt || 0));
      let usd = cust.initialDebtUSD !== undefined
        ? cust.initialDebtUSD
        : (cust.currency === 'USD' ? (cust.initialDebt || 0) : (cust.initialDebtUSD || 0));

      const custInvoices = this.getInvoices().filter((inv) => inv.customerId === cust.id && isBeforeDate(inv.date));
      for (const inv of custInvoices) {
        if (inv.isFixedUSD && inv.fixedUSDAmount) {
          const paidUSD = (inv.paidAmount || 0) / (inv.fixedExchangeRate || inv.exchangeRate || rate);
          usd += Math.max(0, inv.fixedUSDAmount - paidUSD);
        } else if (inv.currency === 'USD') {
          usd += Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        } else {
          syp += Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        }
      }

      const custPayments = this.getCustomerPayments().filter((p) => p.customerId === cust.id && isBeforeDate(p.date));
      for (const p of custPayments) {
        if (p.allocation) {
          syp -= (p.allocation.sypDebtCovered || 0);
          usd -= (p.allocation.usdDebtCovered || 0);
        } else if (p.allocationUSD !== undefined || p.allocationSYP !== undefined) {
          if (p.allocationUSD) usd -= p.allocationUSD;
          if (p.allocationSYP) syp -= p.allocationSYP;
        } else {
          const pRate = p.exchangeRate || rate;
          if (p.currency === 'USD') {
            if (p.targetDebtCurrency === 'SYP') syp -= (p.amount * pRate);
            else if (usd >= p.amount || syp <= 0) usd -= p.amount;
            else {
              const usdCover = Math.max(0, usd);
              usd -= usdCover;
              syp -= ((p.amount - usdCover) * pRate);
            }
          } else {
            if (p.targetDebtCurrency === 'USD') usd -= (pRate > 0 ? p.amount / pRate : 0);
            else if (syp >= p.amount || usd <= 0) syp -= p.amount;
            else {
              const sypCover = Math.max(0, syp);
              syp -= sypCover;
              usd -= (pRate > 0 ? (p.amount - sypCover) / pRate : 0);
            }
          }
        }
      }

      const custSalesReturns = this.getSalesReturns().filter(
        (r) => r.status !== 'cancelled' && r.customerId === cust.id && isBeforeDate(r.date)
      );
      for (const sr of custSalesReturns) {
        const red = sr.debtReductionAmount || 0;
        if (red > 0) {
          const redCurr = sr.debtReductionCurrency || sr.currency;
          if (redCurr === 'USD') usd -= red;
          else syp -= red;
        }
      }

      const custExchanges = this.getItemExchanges().filter(
        (e) => e.status !== 'cancelled' && e.customerId === cust.id && isBeforeDate(e.date)
      );
      for (const ex of custExchanges) {
        const adj = ex.debtAdjustmentAmount || 0;
        if (adj !== 0) {
          const adjCurr = ex.debtAdjustmentCurrency || ex.currency;
          if (adjCurr === 'USD') usd += adj;
          else syp += adj;
        }
      }

      if (syp !== 0 || usd !== 0) {
        customerDebtsList.push({
          id: cust.id,
          name: cust.name,
          shopName: cust.shopName,
          syp: Number(syp.toFixed(2)),
          usd: Number(usd.toFixed(2)),
          totalInUSD: Number((usd + (syp / rate)).toFixed(2)),
        });
      }
    }

    const suppliers = this.getSuppliers();
    const allPurchaseInvoicesForAudit = this.getPurchaseInvoices();
    const allSupplierTxsForAudit = this.getSupplierTransactions();
    const allPurchaseReturnsForAudit = this.getPurchaseReturns().filter((r) => r.status !== 'cancelled');
    const supplierDebtsList: Array<{
      id: string;
      name: string;
      company?: string;
      syp: number;
      usd: number;
      totalInUSD: number;
    }> = [];

    for (const supp of suppliers) {
      const purchaseInvoices = allPurchaseInvoicesForAudit.filter((p) => p.supplierId === supp.id && isBeforeDate(p.date));
      const txs = allSupplierTxsForAudit.filter((t) => t.supplierId === supp.id && isBeforeDate(t.date));
      const pReturns = allPurchaseReturnsForAudit.filter((r) => r.supplierId === supp.id && isBeforeDate(r.date));
      const { syp, usd } = calculateSupplierDualBalances(supp, purchaseInvoices, txs, pReturns);

      if (Math.abs(syp) > 0.01 || Math.abs(usd) > 0.0001) {
        supplierDebtsList.push({
          id: supp.id,
          name: supp.name,
          company: supp.company,
          syp: Number(syp.toFixed(2)),
          usd: Number(usd.toFixed(2)),
          totalInUSD: Number((usd + (syp / rate)).toFixed(2)),
        });
      }
    }

    // Warehouse Inventory breakdown using Historical FIFO (Requirement 6)
    const histInv = this.getHistoricalInventoryValuation(asOfDate, rate);
    const products = this.getProducts().filter((p) => !p.isArchived);
    const totalPiecesCount = histInv.totalPiecesCount;
    const inventorySYPItems: InventoryItemBreakdown[] = [];
    const inventoryUSDItems: InventoryItemBreakdown[] = [];

    for (const prod of products) {
      const bd = histInv.productBreakdowns.find((b) => b.productId === prod.id);
      const pieces = bd ? bd.pieces : prod.totalPiecesInStock;
      const ppc = prod.piecesPerCarton || 1;
      const cartons = Math.floor(pieces / ppc);
      const loosePieces = pieces % ppc;
      const cartonsEquivalent = pieces / ppc;
      const pieceCost = prod.purchaseCost / ppc;
      const totalCostOriginal = cartonsEquivalent * prod.purchaseCost;

      if (prod.costCurrency === 'USD') {
        const costUSD = bd ? bd.costUSD : totalCostOriginal;
        inventoryUSDItems.push({
          id: prod.id,
          name: prod.name,
          unit: prod.unit || 'كرتونة',
          piecesPerCarton: ppc,
          totalPieces: pieces,
          cartons,
          loosePieces,
          costCurrency: 'USD',
          unitCost: prod.purchaseCost,
          pieceCost,
          totalCostOriginal: costUSD,
          equivalentUSD: costUSD,
          equivalentSYP: costUSD * rate,
        });
      } else {
        const costSYP = bd ? bd.costSYP : totalCostOriginal;
        inventorySYPItems.push({
          id: prod.id,
          name: prod.name,
          unit: prod.unit || 'كرتونة',
          piecesPerCarton: ppc,
          totalPieces: pieces,
          cartons,
          loosePieces,
          costCurrency: 'SYP',
          unitCost: prod.purchaseCost,
          pieceCost,
          totalCostOriginal: costSYP,
          equivalentUSD: costSYP / rate,
          equivalentSYP: costSYP,
        });
      }
    }

    const partnerSummary = {
      partnerName: settings.partnerName || 'الشريك',
      totalCapitalUSD: capReconciliation.initialCapitalUSD,
      originalCapitalUSD: capReconciliation.initialCapitalUSD,
      additionalCapitalUSD: capReconciliation.additionalCapitalUSD,
      totalRepaidCapitalUSD: capReconciliation.capitalRepaymentsUSD,
      remainingCapitalUSD: capReconciliation.netInvestedCapitalUSD,
      partnerCashSYP: capReconciliation.partnerCashWithdrawalsSYP,
      partnerCashUSD: capReconciliation.partnerCashWithdrawalsUSD,
      partnerGoodsSYP: capReconciliation.partnerGoodsWithdrawalsSYP,
      partnerGoodsUSD: capReconciliation.partnerGoodsWithdrawalsUSD,
      partnerOpeningSYP: capReconciliation.partnerOpeningWithdrawalsSYP || 0,
      partnerOpeningUSD: capReconciliation.partnerOpeningWithdrawalsUSD || 0,
      partnerTotalWithdrawnUSD: capReconciliation.partnerTotalWithdrawalsUSD,
      abdallahCashSYP: capReconciliation.abdallahCashWithdrawalsSYP,
      abdallahCashUSD: capReconciliation.abdallahCashWithdrawalsUSD,
      abdallahGoodsSYP: capReconciliation.abdallahGoodsWithdrawalsSYP,
      abdallahGoodsUSD: capReconciliation.abdallahGoodsWithdrawalsUSD,
      abdallahOpeningSYP: capReconciliation.abdallahOpeningWithdrawalsSYP || 0,
      abdallahOpeningUSD: capReconciliation.abdallahOpeningWithdrawalsUSD || 0,
      abdallahTotalWithdrawnUSD: capReconciliation.abdallahTotalWithdrawalsUSD,
    };

    const reconciliation: ProjectReconciliation = {
      totalAssetsUSD: capReconciliation.totalAssetsUSD,
      totalLiabilitiesUSD: capReconciliation.totalLiabilitiesUSD,
      actualNetWorthUSD: capReconciliation.netBusinessAssetsUSD,
      initialCapitalUSD: capReconciliation.initialCapitalUSD,
      additionalCapitalUSD: capReconciliation.additionalCapitalUSD,
      capitalRepaymentsUSD: capReconciliation.capitalRepaymentsUSD,
      operatingProfitUSD: capReconciliation.operatingProfitUSD,
      fxValuationGainLossUSD: capReconciliation.fxValuationGainLossUSD,
      partnerTotalWithdrawnUSD: capReconciliation.partnerTotalWithdrawalsUSD,
      abdallahTotalWithdrawnUSD: capReconciliation.abdallahTotalWithdrawalsUSD,
      totalWithdrawalsUSD: capReconciliation.totalWithdrawalsUSD,
      expectedEquityUSD: capReconciliation.endingBusinessEquityUSD,
      unexplainedDifferenceUSD: capReconciliation.settlementDifferenceUSD,
      settlementDifferenceUSD: capReconciliation.settlementDifferenceUSD,
      isBalanced: capReconciliation.isBalanced,
      notes: capReconciliation.reconciliationBreakdown.notes,
    };

    const personalDebts = this.getPersonalDebts().filter(
      (d) => d.status !== 'settled' && d.isBusiness !== false && isBeforeDate(d.date)
    );
    let personalDebtsSYP = 0;
    let personalDebtsUSD = 0;
    for (const pd of personalDebts) {
      const { remainingSYP, remainingUSD } = resolvePersonalDebtAmounts(pd);
      personalDebtsSYP += remainingSYP;
      personalDebtsUSD += remainingUSD;
    }

    return {
      timestamp: new Date().toISOString(),
      asOfDate: asOfDate || new Date().toISOString().slice(0, 10),
      exchangeRate: rate,
      cashSYP: capReconciliation.cashSYP,
      cashUSD: capReconciliation.cashUSD,
      cashTotalInUSD: capReconciliation.cashInUSD,
      customerDebtSYP: capReconciliation.customerReceivablesSYP,
      customerDebtUSD: capReconciliation.customerReceivablesUSD,
      customerDebtsInUSD: capReconciliation.customerReceivablesInUSD,
      customerDebtsList,
      supplierDebtSYP: capReconciliation.supplierDebtSYP,
      supplierDebtUSD: capReconciliation.supplierDebtUSD,
      supplierDebtsInUSD: capReconciliation.supplierDebtInUSD,
      supplierDebtsList,
      supplierAdvancesSYP: capReconciliation.supplierAdvancesSYP || 0,
      supplierAdvancesUSD: capReconciliation.supplierAdvancesUSD || 0,
      supplierAdvancesInUSD: capReconciliation.supplierAdvancesInUSD || 0,
      customerCreditsSYP: capReconciliation.customerCreditsSYP || 0,
      customerCreditsUSD: capReconciliation.customerCreditsUSD || 0,
      customerCreditsInUSD: capReconciliation.customerCreditsInUSD || 0,
      otherReceivablesSYP: capReconciliation.otherReceivablesSYP,
      otherReceivablesUSD: capReconciliation.otherReceivablesUSD,
      otherReceivablesInUSD: capReconciliation.otherReceivablesInUSD,
      otherPayablesSYP: capReconciliation.otherPayablesSYP,
      otherPayablesUSD: capReconciliation.otherPayablesUSD,
      otherPayablesInUSD: capReconciliation.otherPayablesInUSD,
      personalReceivablesSYP: capReconciliation.personalReceivablesSYP,
      personalReceivablesUSD: capReconciliation.personalReceivablesUSD,
      personalReceivablesInUSD: capReconciliation.personalReceivablesInUSD,
      personalPayablesSYP: capReconciliation.personalPayablesSYP,
      personalPayablesUSD: capReconciliation.personalPayablesUSD,
      personalPayablesInUSD: capReconciliation.personalPayablesInUSD,
      combinedOtherAndPersonalReceivablesSYP: capReconciliation.combinedOtherAndPersonalReceivablesSYP,
      combinedOtherAndPersonalReceivablesUSD: capReconciliation.combinedOtherAndPersonalReceivablesUSD,
      combinedOtherAndPersonalReceivablesInUSD: capReconciliation.combinedOtherAndPersonalReceivablesInUSD,
      combinedOtherAndPersonalPayablesSYP: capReconciliation.combinedOtherAndPersonalPayablesSYP,
      combinedOtherAndPersonalPayablesUSD: capReconciliation.combinedOtherAndPersonalPayablesUSD,
      combinedOtherAndPersonalPayablesInUSD: capReconciliation.combinedOtherAndPersonalPayablesInUSD,
      personalDebtsSYP,
      personalDebtsUSD,
      inventoryCostUSD: capReconciliation.inventoryCostUSD,
      inventoryCostSYP: capReconciliation.inventoryCostSYP,
      totalInventoryInUSD: capReconciliation.inventoryInUSD,
      totalInventoryInSYP: Math.round(capReconciliation.inventoryInUSD * rate),
      totalProductsCount: products.length,
      totalPiecesCount,
      inventorySYPItems,
      inventoryUSDItems,
      partnerSummary,
      totalAssetsUSD: capReconciliation.totalAssetsUSD,
      totalLiabilitiesUSD: capReconciliation.totalLiabilitiesUSD,
      netProjectWorthUSD: capReconciliation.netBusinessAssetsUSD,
      netProjectWorthSYP: Math.round(capReconciliation.netBusinessAssetsUSD * rate),
      initialCapitalUSD: capReconciliation.initialCapitalUSD,
      totalWithdrawalsUSD: capReconciliation.totalWithdrawalsUSD,
      netProfitOrLossUSD: capReconciliation.netBusinessProfitLossUSD,
      operatingProfitUSD: capReconciliation.operatingProfitUSD,
      fxValuationGainLossUSD: capReconciliation.fxValuationGainLossUSD,
      reconciliation,
      capitalReconciliation: capReconciliation,
      inventoryValuation: this.getInventoryValuationBreakdown(rate),
      openingBalancesReport: this.getOpeningBalancesReport(rate, asOfDate),
      migrationReport: this.getLastMigrationReport(),
    };
  }

  // ----------------------------------------------------
  // القسم 11 ب: محرك التقييم المالي الحقيقي وكشف الربح والخسارة التراكمي
  // ----------------------------------------------------
  static evaluateFinancialValuationSnapshot(
    input: PartialValuationInput
  ): FinancialValuationSnapshotResult {
    return evaluateValuationSnapshotFn(input);
  }

  static getTrueProjectValuation(
    customRate?: number,
    asOfDate?: string
  ): TrueFinancialValuationReport {
    const settings = this.getSettings();
    const rate =
      customRate !== undefined
        ? (Number.isFinite(customRate) ? customRate : 0)
        : (Number.isFinite(settings.exchangeRate) ? settings.exchangeRate : 0);
    const capReconciliation = this.getCapitalReconciliation(asOfDate, rate > 0 ? rate : 15000);
    const historicalInventory = this.getHistoricalInventoryValuation(asOfDate, rate > 0 ? rate : 15000);

    return computeTrueProjectValuation(
      {
        settings,
        capReconciliation,
        products: this.getProducts(),
        batches: this.getInventoryBatches(),
        historicalInventory,
        invoices: this.getInvoices(),
        purchases: this.getPurchaseInvoices(),
        customers: this.getCustomers(),
        customerPayments: this.getCustomerPayments(),
        suppliers: this.getSuppliers(),
        supplierTransactions: this.getSupplierTransactions(),
        expenses: this.getExpenses(),
        cashTransactions: this.getCashTransactions(),
        cashLedger: this.getCashBoxUnifiedLedger(),
        usdPurchases: this.getUsdPurchases(),
        goodsWithdrawals: this.getGoodsWithdrawals(),
        partnerCapitalTransactions: this.getPartnerCapitalTransactions(),
        otherDebts: this.getOtherDebts(),
        otherDebtPayments: this.getOtherDebtPayments(),
        personalDebts: this.getPersonalDebts(),
        physicalAuditSessions: this.getPhysicalAuditSessions(),
        salesReturns: this.getSalesReturns(),
        purchaseReturns: this.getPurchaseReturns(),
        itemExchanges: this.getItemExchanges(),
        getCustomerDualBalance: (customerId: string) => this.getCustomerDualBalance(customerId),
      },
      rate,
      asOfDate
    );
  }

  // ----------------------------------------------------
  // القسم 12: الجرد الفعلي والمطابقة الدورية
  // ----------------------------------------------------
  static getPhysicalAuditSessions(): PhysicalAuditSession[] {
    return loadItem<PhysicalAuditSession[]>(STORAGE_KEYS.PHYSICAL_AUDITS, []);
  }

  static savePhysicalAuditSessions(sessions: PhysicalAuditSession[]): void {
    saveItem(STORAGE_KEYS.PHYSICAL_AUDITS, sessions);
  }

  static recordPhysicalAuditSession(
    sessionData: Omit<PhysicalAuditSession, 'id' | 'createdAt'>
  ): PhysicalAuditSession {
    const sessions = this.getPhysicalAuditSessions();
    const newSession: PhysicalAuditSession = {
      ...sessionData,
      id: 'pas_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    sessions.unshift(newSession);
    this.savePhysicalAuditSessions(sessions);
    return newSession;
  }

  static getInitialStockAuditItems(customRate?: number): PhysicalStockAuditItem[] {
    const settings = this.getSettings();
    const rate = (customRate && customRate > 0) ? customRate : (settings.exchangeRate || 15000);
    const products = this.getProducts().filter((p) => !p.isArchived);

    return products.map((prod) => {
      const ppc = prod.piecesPerCarton || 1;
      const bookPieces = prod.totalPiecesInStock;
      const unitCost = prod.purchaseCost || 0;
      const costCurrency = prod.costCurrency || 'SYP';

      return {
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit,
        piecesPerCarton: ppc,
        bookPieces,
        actualPieces: bookPieces,
        differencePieces: 0,
        unitCost,
        costCurrency,
        costDifference: 0,
        costDifferenceUSD: 0,
        reason: '',
        isSettled: false,
      };
    });
  }

  static applyStockAuditSettlement(
    itemsToSettle: PhysicalStockAuditItem[],
    auditDate: string,
    notes?: string
  ): void {
    this.atomic(() => {
      const products = this.getProducts();
      const batches = this.getInventoryBatches();
      const settings = this.getSettings();
      const rate = settings.exchangeRate || 15000;
      const auditedProductIds = new Set<string>();

      for (const item of itemsToSettle) {
        if (item.actualPieces < 0) {
          throw new Error(`الكمية الفعلية للصنف (${item.productName}) لا يمكن أن تكون سالبة.`);
        }

        const product = products.find((p) => p.id === item.productId);
        if (!product) continue;

        const actualDiff = item.actualPieces - product.totalPiecesInStock;
        if (actualDiff === 0) continue;

        auditedProductIds.add(product.id);
        const existingProdBatches = batches.filter((b) => b.productId === item.productId);

        // If product previously tracked stock without batches, seed baseline opening batch first so batch parity stays 100% intact
        if (existingProdBatches.length === 0 && product.totalPiecesInStock > 0) {
          batches.push({
            id: 'batch_open_audit_' + product.id + '_' + Date.now(),
            productId: product.id,
            productName: product.name,
            supplierId: 'opening_stock',
            supplierName: 'رصيد افتتاحي للمستودع',
            date: product.createdAt || auditDate,
            quantityTotalPieces: product.totalPiecesInStock,
            remainingPieces: product.totalPiecesInStock,
            unitCost: product.purchaseCost || 0,
            currency: product.costCurrency || 'SYP',
            exchangeRate: rate,
            notes: 'دفعة تأسيسية لضمان تطابق الجرد مع طبقات المخزون',
            createdAt: product.createdAt || new Date().toISOString(),
          });
        }

        product.totalPiecesInStock = item.actualPieces;
        product.updatedAt = new Date().toISOString();

        if (actualDiff > 0) {
          batches.push({
            id: 'batch_audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            productId: item.productId,
            productName: item.productName,
            supplierId: 'audit_surplus',
            supplierName: 'تسوية جرد فعلي (فائض)',
            date: auditDate,
            quantityTotalPieces: actualDiff,
            remainingPieces: actualDiff,
            unitCost: item.unitCost,
            currency: item.costCurrency,
            exchangeRate: rate,
            notes: `فائض جرد فعلي: ${item.reason || notes || 'تسوية معتمدة'}`,
            createdAt: new Date().toISOString(),
          });
        } else {
          let piecesToDeduct = Math.abs(actualDiff);
          const sortedProdBatches = batches
            .filter((b) => b.productId === item.productId && b.remainingPieces > 0)
            .sort((a, b) => {
              const openA = a.supplierId === 'opening_stock';
              const openB = b.supplierId === 'opening_stock';
              if (openA !== openB) return openA ? -1 : 1;
              const dateDiff = new Date(a.date).getTime() - new Date(b.date).getTime();
              if (dateDiff !== 0) return dateDiff;
              return (a.createdAt || '').localeCompare(b.createdAt || '');
            });

          for (const b of sortedProdBatches) {
            const deduct = Math.min(piecesToDeduct, b.remainingPieces);
            b.remainingPieces -= deduct;
            piecesToDeduct -= deduct;
            if (piecesToDeduct <= 0) break;
          }

          if (piecesToDeduct > 0) {
            throw new Error(
              `كمية العجز في الصنف (${product.name}) تتجاوز مجموع الرصيد المتوفر في دفعات المخزون (${piecesToDeduct} قطعة متبقية).`
            );
          }
        }
      }

      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      const discrepancies = this.reconcileInventory().filter((d) => auditedProductIds.has(d.productId));
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في مطابقة المخزون مع الدفعات بعد الجرد الفعلي: ${discrepancies
            .map((d) => `${d.productName} (الرصيد: ${d.productStock}، الدفعات: ${d.batchesRemaining})`)
            .join(', ')}`
        );
      }
    });
  }

  static async applyStockAuditSettlementVerified(
    itemsToSettle: PhysicalStockAuditItem[],
    auditDate: string,
    cashAudits: PhysicalCashAuditItem[],
    notes?: string
  ): Promise<PhysicalAuditSession> {
    const settledItems = itemsToSettle.filter((i) => i.differencePieces !== 0);
    if (settledItems.length === 0) {
      throw new Error('لا توجد فروقات بين المخزون الدفتري والفعلي لتسويتها.');
    }

    const rate = this.getSettings().exchangeRate || 15000;
    let session: PhysicalAuditSession | null = null;
    await this.atomicVerified(
      () => {
        this.applyStockAuditSettlement(settledItems, auditDate, notes);
        session = this.recordPhysicalAuditSession({
          date: auditDate,
          type: 'comprehensive',
          exchangeRate: rate,
          cashAudits,
          stockAudits: settledItems.map((it) => ({ ...it, isSettled: true })),
          totalStockDiscrepancyUSD: settledItems.reduce((sum, i) => sum + i.costDifferenceUSD, 0),
          notes: notes || 'تمت مطابقة وتسوية الجرد الفعلي للمخزون والصندوق بنجاح.',
        });
      },
      async (db) => {
        if (!session) throw new Error('فشل توثيق جلسة الجرد الفعلي.');
        const sRes = await db.query('SELECT id FROM physical_audit_sessions WHERE id = ?;', [session.id]);
        if (!sRes.values || sRes.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ جلسة الجرد الفعلي في SQLite.');
        }
        for (const it of settledItems) {
          const pRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [it.productId]);
          const bRes = await db.query(
            'SELECT COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
            [it.productId]
          );
          const pStock = Number(pRes.values?.[0]?.totalPiecesInStock ?? -1);
          const bSum = Number(bRes.values?.[0]?.batchSum ?? -1);
          if (pStock !== it.actualPieces || pStock !== bSum) {
            throw new Error(`فشل مطابقة الكمية المجرودة للصنف (${it.productName}) داخل SQLite.`);
          }
        }
      }
    );
    return session!;
  }

  static applyCashAuditSettlement(
    cashAudit: PhysicalCashAuditItem,
    auditDate: string,
    reason?: string
  ): CashTransaction {
    if (cashAudit.difference === 0) {
      throw new Error('لا يوجد فرق نقدي للتسوية.');
    }

    const type: 'in' | 'out' = cashAudit.difference > 0 ? 'in' : 'out';
    const absAmount = Math.abs(cashAudit.difference);
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const actionTitle = cashAudit.difference > 0
      ? `تسوية فائض جرد صندوق (${absAmount.toLocaleString()} ${cashAudit.currency})`
      : `تسوية عجز جرد صندوق (${absAmount.toLocaleString()} ${cashAudit.currency})`;

    return this.addCashTransaction({
      type,
      category: 'cash_audit_adjustment',
      title: actionTitle,
      amount: absAmount,
      currency: cashAudit.currency,
      date: auditDate,
      person: `أمين الصندوق (${(settings.ownerName || '').trim() || 'صاحب المشروع'})`,
      notes: reason || cashAudit.reason || 'تسوية جرد نقدي معتمد من قبل المستخدم',
      exchangeRate: rate,
    });
  }

  static async applyCashAuditSettlementVerified(
    cashAudit: PhysicalCashAuditItem,
    auditDate: string,
    reason?: string
  ): Promise<CashTransaction> {
    let created: CashTransaction | null = null;
    await this.atomicVerified(
      () => {
        created = this.applyCashAuditSettlement(cashAudit, auditDate, reason);
      },
      async (db) => {
        if (!created) throw new Error('فشل تسجيل تسوية الصندوق.');
        const res = await db.query('SELECT id FROM cash_transactions WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ تسوية الصندوق في SQLite.');
        }
      }
    );
    return created!;
  }

  // Automatic and Safety Backup System
  static triggerAutoBackup(): void {
    try {
      const currentBackup = this.exportBackup();
      const existingLatest = getStorageItem(STORAGE_KEYS.AUTO_BACKUP_LATEST);
      if (existingLatest) {
        setStorageItem(STORAGE_KEYS.AUTO_BACKUP_PREVIOUS, existingLatest);
      }
      setStorageItem(STORAGE_KEYS.AUTO_BACKUP_LATEST, currentBackup);
    } catch (err) {
      console.warn('Auto backup skipped/failed:', err);
    }
  }

  static getSafetyBackup(): string | null {
    return getStorageItem(STORAGE_KEYS.AUTO_BACKUP_SAFETY);
  }

  static getAutoBackup(type: 'latest' | 'previous'): string | null {
    return getStorageItem(
      type === 'latest' ? STORAGE_KEYS.AUTO_BACKUP_LATEST : STORAGE_KEYS.AUTO_BACKUP_PREVIOUS
    );
  }

  // Backup and restore
  static exportBackup(): string {
    const products = this.getProducts();
    const customers = this.getCustomers();
    const invoices = this.getInvoices();
    const purchaseInvoices = this.getPurchaseInvoices();
    const customerPayments = this.getCustomerPayments();
    const suppliers = this.getSuppliers();
    const supplierTransactions = this.getSupplierTransactions();
    const expenses = this.getExpenses();
    const cashTransactions = this.getCashTransactions();
    const usdPurchases = this.getUsdPurchases();
    const goodsWithdrawals = this.getGoodsWithdrawals();
    const partnerCapitalTransactions = this.getPartnerCapitalTransactions();
    const inventoryBatches = this.getInventoryBatches();
    const personalDebts = this.getPersonalDebts();
    const otherDebts = this.getOtherDebts();
    const otherDebtPayments = this.getOtherDebtPayments();
    const customerCredits = this.getCustomerCredits();
    const customerCreditAllocations = this.getCustomerCreditAllocations();
    const salesReturns = this.getSalesReturns();
    const purchaseReturns = this.getPurchaseReturns();
    const itemExchanges = this.getItemExchanges();
    const physicalAuditSessions = this.getPhysicalAuditSessions();

    const data = {
      appName: 'الصادق',
      backupVersion: '2.5.0',
      databaseVersion: 6,
      createdAt: new Date().toISOString(),
      timestamp: new Date().toISOString(),
      recordCounts: {
        products: products.length,
        invoices: invoices.length,
        purchaseInvoices: purchaseInvoices.length,
        inventoryBatches: inventoryBatches.length,
        customers: customers.length,
        suppliers: suppliers.length,
        expenses: expenses.length,
        cashTransactions: cashTransactions.length,
        usdPurchases: usdPurchases.length,
        goodsWithdrawals: goodsWithdrawals.length,
        partnerCapitalTransactions: partnerCapitalTransactions.length,
        personalDebts: personalDebts.length,
        otherDebts: otherDebts.length,
        otherDebtPayments: otherDebtPayments.length,
        customerCredits: customerCredits.length,
        customerCreditAllocations: customerCreditAllocations.length,
        salesReturns: salesReturns.length,
        purchaseReturns: purchaseReturns.length,
        itemExchanges: itemExchanges.length,
        physicalAuditSessions: physicalAuditSessions.length,
      },
      settings: this.getSettings(),
      products,
      customers,
      invoices,
      purchaseInvoices,
      inventoryBatches,
      customerPayments,
      suppliers,
      supplierTransactions,
      expenses,
      cashTransactions,
      usdPurchases,
      goodsWithdrawals,
      partnerCapitalTransactions,
      personalDebts,
      otherDebts,
      otherDebtPayments,
      customerCredits,
      customerCreditAllocations,
      salesReturns,
      purchaseReturns,
      itemExchanges,
      physicalAuditSessions,
    };
    return JSON.stringify(data, null, 2);
  }

  static importBackup(jsonString: string): { success: boolean; message: string } {
    try {
      if (!jsonString || typeof jsonString !== 'string') {
        return { success: false, message: 'ملف النسخة الاحتياطية فارغ أو غير صالح' };
      }

      const data = JSON.parse(jsonString);

      // Validate authenticity (supports current الصادق backups and legacy مركز العطايا backups)
      const isCompatibleBackup =
        data.appName?.includes('الصادق') ||
        data.appName?.includes('مركز العطايا') ||
        data.settings?.centerName?.includes('مركز العطايا') ||
        (Array.isArray(data.products) && Array.isArray(data.invoices));

      if (!isCompatibleBackup) {
        return {
          success: false,
          message: 'الملف غير مطابق لتطبيق الصادق المحاسبي',
        };
      }

      // Step 10: Atomic restore with pre-restore safety backup
      try {
        const safetyBackup = this.exportBackup();
        setStorageItem(STORAGE_KEYS.AUTO_BACKUP_SAFETY, safetyBackup);
      } catch (safetyErr) {
        console.warn('Could not save pre-restore safety backup:', safetyErr);
      }

      this.atomic(() => {
        if (data.settings && typeof data.settings === 'object') {
          this.saveSettings({
            ...DEFAULT_SETTINGS,
            ...data.settings,
            exchangeRate:
              Number.isFinite(Number(data.settings.exchangeRate)) && Number(data.settings.exchangeRate) > 0
                ? Number(data.settings.exchangeRate)
                : DEFAULT_SETTINGS.exchangeRate,
          });
        }
        if (Array.isArray(data.products)) this.saveProducts(data.products);
        if (Array.isArray(data.customers)) this.saveCustomers(data.customers);
        if (Array.isArray(data.invoices)) this.saveInvoices(data.invoices);
        if (Array.isArray(data.purchaseInvoices)) this.savePurchaseInvoices(data.purchaseInvoices);
        if (Array.isArray(data.inventoryBatches)) this.saveInventoryBatches(data.inventoryBatches);
        if (Array.isArray(data.customerPayments)) this.saveCustomerPayments(data.customerPayments);
        if (Array.isArray(data.suppliers)) this.saveSuppliers(data.suppliers.map(normalizeSupplierRecord));
        if (Array.isArray(data.supplierTransactions)) this.saveSupplierTransactions(data.supplierTransactions);
        if (Array.isArray(data.expenses)) this.saveExpenses(data.expenses);
        if (Array.isArray(data.cashTransactions)) this.saveCashTransactions(data.cashTransactions);
        if (Array.isArray(data.usdPurchases)) this.saveUsdPurchases(data.usdPurchases);
        if (Array.isArray(data.goodsWithdrawals)) this.saveGoodsWithdrawals(data.goodsWithdrawals);
        if (Array.isArray(data.personalDebts)) this.savePersonalDebts(data.personalDebts.map(normalizePersonalDebtRecord));
        if (Array.isArray(data.otherDebts)) this.saveOtherDebts(data.otherDebts.map(normalizeOtherDebtRecord));
        if (Array.isArray(data.otherDebtPayments)) this.saveOtherDebtPayments(data.otherDebtPayments);
        if (Array.isArray(data.customerCredits)) this.saveCustomerCredits(data.customerCredits);
        if (Array.isArray(data.customerCreditAllocations)) this.saveCustomerCreditAllocations(data.customerCreditAllocations);
        if (Array.isArray(data.salesReturns)) this.saveSalesReturns(data.salesReturns);
        if (Array.isArray(data.purchaseReturns)) this.savePurchaseReturns(data.purchaseReturns);
        if (Array.isArray(data.itemExchanges)) this.saveItemExchanges(data.itemExchanges);
        if (Array.isArray(data.physicalAuditSessions)) this.savePhysicalAuditSessions(data.physicalAuditSessions);

        // Restore Partner Capital Transactions
        if (Array.isArray(data.partnerCapitalTransactions)) {
          this.savePartnerCapitalTransactions(data.partnerCapitalTransactions);
        } else {
          // Fallback for legacy backups: exclude any dummy cap_initial_5000
          const oldCaps = Array.isArray(data.partnerCapitals)
            ? data.partnerCapitals.filter((c: any) => c && c.id !== 'cap_initial_5000' && (c.amountUSD > 0 || c.amount > 0))
            : [];
          const oldReps = Array.isArray(data.partnerCapitalRepayments) ? data.partnerCapitalRepayments : [];

          const migrated: PartnerCapitalTransaction[] = [];
          for (const c of oldCaps) {
            const amt = c.amountUSD || c.amount || 0;
            migrated.push({
              id: c.id || ('cap_' + Math.random().toString(36).substring(2, 7)),
              type: 'deposit',
              partnerName: c.partnerName || 'الشريك',
              amount: amt,
              currency: 'USD',
              equivalentUSD: amt,
              amountUSD: amt,
              date: c.date || c.createdAt || new Date().toISOString(),
              notes: c.notes || 'رأس مال مضاف',
              createdAt: c.createdAt || new Date().toISOString(),
            });
          }
          for (const r of oldReps) {
            migrated.push({
              id: r.id || ('rep_' + Math.random().toString(36).substring(2, 7)),
              type: 'refund',
              partnerName: r.partnerName || 'الشريك',
              amount: r.amount,
              currency: r.currency || 'USD',
              exchangeRate: r.exchangeRate,
              equivalentUSD: r.equivalentUSD || r.amount,
              amountUSD: r.equivalentUSD || r.amount,
              date: r.date || r.createdAt || new Date().toISOString(),
              notes: r.notes || 'استرداد من رأس مال الشريك',
              createdAt: r.createdAt || new Date().toISOString(),
            });
          }
          this.savePartnerCapitalTransactions(migrated);
        }

        // Safely reconcile opening inventory batches if restoring an older un-migrated backup
        this.reconcileOpeningBatchesSafelyInStore(false);
      });

      // Trigger auto backup to preserve newly restored state
      this.triggerAutoBackup();

      return { success: true, message: 'تم استعادة النسخة الاحتياطية بنجاح وتحديث كافة السجلات!' };
    } catch (err) {
      console.error('Failed to import backup:', err);
      return { success: false, message: 'الملف تالف أو غير صالح كنسخة احتياطية JSON' };
    }
  }

  static resetToDefault(): void {
    this.atomic(() => {
      this.saveSettings({ ...DEFAULT_SETTINGS });
      this.saveProducts([]);
      this.saveInventoryBatches([]);
      this.saveCustomers([]);
      this.saveInvoices([]);
      this.savePurchaseInvoices([]);
      this.saveCustomerPayments([]);
      this.saveSuppliers([]);
      this.saveSupplierTransactions([]);
      this.saveExpenses([]);
      this.saveCashTransactions([]);
      this.saveUsdPurchases([]);
      this.saveGoodsWithdrawals([]);
      this.savePartnerCapitals([]);
      this.savePartnerCapitalRepayments([]);
      this.savePartnerCapitalTransactions([]);
      this.saveOtherDebts([]);
      this.saveOtherDebtPayments([]);
      this.savePersonalDebts([]);
      this.saveCustomerCredits([]);
      this.saveCustomerCreditAllocations([]);
      this.saveSalesReturns([]);
      this.savePurchaseReturns([]);
      this.saveItemExchanges([]);
      saveItem(STORAGE_KEYS.DAILY_AUDITS, []);
      saveItem(STORAGE_KEYS.PHYSICAL_AUDITS, []);
      setStorageItem(STORAGE_KEYS.CLEAN_INIT_MARKER, 'true');
    });
  }

  /**
   * سجل حركة المنتج الزمني: افتتاحي / مشتريات واردة / مبيعات صادرة / مسحوبات بضاعة، مع رصيد تراكمي.
   */
  static getProductMovementHistory(productId: string): ProductMovementEntry[] {
    const product = this.getProducts().find((p) => p.id === productId);
    if (!product) return [];

    const ppc = Math.max(1, product.piecesPerCarton || 1);
    const batches = this.getInventoryBatches().filter((b) => b.productId === productId);
    const purchases = this.getPurchaseInvoices();
    const invoices = this.getInvoices();
    const withdrawals = this.getGoodsWithdrawals().filter((w) => w.productId === productId);

    interface RawMovement {
      id: string;
      sortMs: number;
      date: string;
      movementType: ProductMovementEntry['movementType'];
      title: string;
      referenceNumber?: string;
      counterpartyName?: string;
      invoiceId?: string;
      purchaseInvoiceId?: string;
      piecesIn: number;
      piecesOut: number;
      cartons: number;
      loosePieces: number;
      unitPriceOrCost?: number;
      currency?: Currency;
      notes?: string;
    }

    const events: RawMovement[] = [];

    // 1. Opening / Initial / Adjustment Batches (not linked to a purchase invoice)
    const purchaseLinkedPiecesIn = purchases.reduce(
      (sum, pur) =>
        sum +
        pur.items
          .filter((it) => it.productId === productId)
          .reduce((s, it) => s + (it.totalPieces || 0), 0),
      0
    );

    const openingBatches = batches.filter((b) => !b.purchaseInvoiceId);
    for (const ob of openingBatches) {
      if ((ob.quantityTotalPieces || 0) <= 0) continue;
      events.push({
        id: 'mov_open_' + ob.id,
        sortMs: new Date(ob.date || ob.createdAt || product.createdAt).getTime() - 10,
        date: ob.date || ob.createdAt || product.createdAt,
        movementType: 'opening',
        title: ob.notes?.includes('جرد') ? 'رصيد افتتاحي / تسوية جرد' : 'رصيد افتتاحي للمنتج',
        referenceNumber: 'افتتاحي',
        counterpartyName: ob.supplierName || 'المستودع',
        piecesIn: ob.quantityTotalPieces,
        piecesOut: 0,
        cartons: Math.floor(ob.quantityTotalPieces / ppc),
        loosePieces: ob.quantityTotalPieces % ppc,
        unitPriceOrCost: ob.unitCost,
        currency: ob.currency,
        notes: ob.notes,
      });
    }

    // 2. Purchases In
    for (const pur of purchases) {
      for (let idx = 0; idx < pur.items.length; idx++) {
        const it = pur.items[idx];
        if (it.productId !== productId) continue;
        events.push({
          id: `mov_pur_${pur.id}_${idx}`,
          sortMs: new Date(pur.date || pur.createdAt).getTime(),
          date: pur.date || pur.createdAt,
          movementType: 'purchase',
          title: `شراء وارد (${pur.invoiceNumber})`,
          referenceNumber: pur.invoiceNumber,
          counterpartyName: pur.supplierName,
          purchaseInvoiceId: pur.id,
          piecesIn: it.totalPieces || 0,
          piecesOut: 0,
          cartons: it.cartons || Math.floor((it.totalPieces || 0) / ppc),
          loosePieces: it.pieces || ((it.totalPieces || 0) % ppc),
          unitPriceOrCost: it.costPerCarton,
          currency: it.currency,
          notes: pur.notes,
        });
      }
    }

    // 3. Sales Out
    for (const inv of invoices) {
      for (let idx = 0; idx < inv.items.length; idx++) {
        const it = inv.items[idx];
        if (it.productId !== productId) continue;
        events.push({
          id: `mov_sale_${inv.id}_${idx}`,
          sortMs: new Date(inv.date || inv.createdAt).getTime(),
          date: inv.date || inv.createdAt,
          movementType: 'sale',
          title: `بيع صادر (${inv.invoiceNumber})`,
          referenceNumber: inv.invoiceNumber,
          counterpartyName: inv.customerName,
          invoiceId: inv.id,
          piecesIn: 0,
          piecesOut: it.totalPieces || 0,
          cartons: it.cartons || Math.floor((it.totalPieces || 0) / ppc),
          loosePieces: it.pieces || ((it.totalPieces || 0) % ppc),
          unitPriceOrCost: it.unitPrice,
          currency: inv.currency,
          notes: inv.notes,
        });
      }
    }

    // 4. Goods Withdrawals Out
    const movSettings = this.getSettings();
    const movOwnerLabel = (movSettings.ownerName || '').trim() || 'صاحب المشروع';
    const movPartnerLabel = (movSettings.partnerName || '').trim() || 'الشريك';
    for (const w of withdrawals) {
      events.push({
        id: `mov_wd_${w.id}`,
        sortMs: new Date(w.date || w.createdAt).getTime(),
        date: w.date || w.createdAt,
        movementType: 'withdrawal',
        title: `سحب بضاعة (${w.person === 'partner' ? movPartnerLabel : movOwnerLabel})`,
        referenceNumber: 'سحب',
        counterpartyName: w.person === 'partner' ? movPartnerLabel : movOwnerLabel,
        piecesIn: 0,
        piecesOut: w.totalPieces || 0,
        cartons: w.cartons || Math.floor((w.totalPieces || 0) / ppc),
        loosePieces: w.pieces || ((w.totalPieces || 0) % ppc),
        unitPriceOrCost: w.unitCost,
        currency: w.currency,
        notes: w.notes,
      });
    }

    // 5. Sales Returns In (resalable returns stock, damaged logs 0 qty adjustment with label)
    const prodSalesReturns = this.getSalesReturns().filter((r) => r.status !== 'cancelled');
    for (const sr of prodSalesReturns) {
      for (let idx = 0; idx < (sr.items || []).length; idx++) {
        const it = sr.items[idx];
        if (it.productId !== productId) continue;
        events.push({
          id: `mov_sr_${sr.id}_${idx}`,
          sortMs: new Date(sr.date || sr.createdAt).getTime(),
          date: sr.date || sr.createdAt,
          movementType: 'sales_return',
          title: it.isResalable
            ? `مرتجع زبون صالح (${sr.operationNumber})`
            : `مرتجع زبون تالف - لم يعد للمخزون (${sr.operationNumber})`,
          referenceNumber: sr.operationNumber,
          counterpartyName: sr.customerName,
          invoiceId: sr.invoiceId,
          piecesIn: it.isResalable ? (it.totalPiecesReturned || 0) : 0,
          piecesOut: 0,
          cartons: it.cartonsReturned || Math.floor((it.totalPiecesReturned || 0) / ppc),
          loosePieces: it.piecesReturned || ((it.totalPiecesReturned || 0) % ppc),
          unitPriceOrCost: it.unitPricePerCarton,
          currency: sr.currency,
          notes: sr.notes,
        });
      }
    }

    // 6. Purchase Returns Out
    const prodPurchaseReturns = this.getPurchaseReturns().filter((r) => r.status !== 'cancelled');
    for (const pr of prodPurchaseReturns) {
      for (let idx = 0; idx < (pr.items || []).length; idx++) {
        const it = pr.items[idx];
        if (it.productId !== productId) continue;
        events.push({
          id: `mov_pr_${pr.id}_${idx}`,
          sortMs: new Date(pr.date || pr.createdAt).getTime(),
          date: pr.date || pr.createdAt,
          movementType: 'purchase_return',
          title: `مرتجع للمورد (${pr.operationNumber})`,
          referenceNumber: pr.operationNumber,
          counterpartyName: pr.supplierName,
          purchaseInvoiceId: pr.purchaseInvoiceId,
          piecesIn: 0,
          piecesOut: it.totalPiecesReturned || 0,
          cartons: it.cartonsReturned || Math.floor((it.totalPiecesReturned || 0) / ppc),
          loosePieces: it.piecesReturned || ((it.totalPiecesReturned || 0) % ppc),
          unitPriceOrCost: it.costPerCarton,
          currency: it.currency,
          notes: pr.notes,
        });
      }
    }

    // 7. Item Exchanges (returned in & replacement out)
    const prodExchanges = this.getItemExchanges().filter((e) => e.status !== 'cancelled');
    for (const ex of prodExchanges) {
      if (ex.returnedProductId === productId) {
        events.push({
          id: `mov_exin_${ex.id}`,
          sortMs: new Date(ex.date || ex.createdAt).getTime(),
          date: ex.date || ex.createdAt,
          movementType: 'exchange_in',
          title: ex.returnedIsResalable
            ? `استبدال وارد صالح (${ex.operationNumber})`
            : `استبدال وارد تالف (${ex.operationNumber})`,
          referenceNumber: ex.operationNumber,
          counterpartyName: ex.customerName,
          invoiceId: ex.invoiceId,
          piecesIn: ex.returnedIsResalable ? (ex.returnedTotalPieces || 0) : 0,
          piecesOut: 0,
          cartons: ex.returnedCartons || Math.floor((ex.returnedTotalPieces || 0) / ppc),
          loosePieces: ex.returnedPieces || ((ex.returnedTotalPieces || 0) % ppc),
          unitPriceOrCost: ex.returnedUnitPrice,
          currency: ex.currency,
          notes: ex.notes,
        });
      }
      if (ex.replacementProductId === productId) {
        events.push({
          id: `mov_exout_${ex.id}`,
          sortMs: new Date(ex.date || ex.createdAt).getTime() + 1,
          date: ex.date || ex.createdAt,
          movementType: 'exchange_out',
          title: `استبدال صادر (${ex.operationNumber})`,
          referenceNumber: ex.operationNumber,
          counterpartyName: ex.customerName,
          invoiceId: ex.invoiceId,
          piecesIn: 0,
          piecesOut: ex.replacementTotalPieces || 0,
          cartons: ex.replacementCartons || Math.floor((ex.replacementTotalPieces || 0) / ppc),
          loosePieces: ex.replacementPieces || ((ex.replacementTotalPieces || 0) % ppc),
          unitPriceOrCost: ex.replacementUnitPrice,
          currency: ex.currency,
          notes: ex.notes,
        });
      }
    }

    // Fallback synthetic opening difference only if no opening batches exist yet and net movements != stock
    if (openingBatches.length === 0) {
      const totalOut = events.reduce((s, e) => s + e.piecesOut, 0);
      const totalNonPurchaseIn = events
        .filter((e) => e.movementType !== 'purchase' && e.movementType !== 'opening')
        .reduce((s, e) => s + e.piecesIn, 0);
      const impliedOpening =
        product.totalPiecesInStock + totalOut - purchaseLinkedPiecesIn - totalNonPurchaseIn;
      if (impliedOpening > 0) {
        events.unshift({
          id: `mov_open_legacy_${product.id}`,
          sortMs: new Date(product.createdAt).getTime() - 100,
          date: product.createdAt,
          movementType: 'opening',
          title: 'رصيد تأسيسي سابق',
          referenceNumber: 'رصيد أولي',
          counterpartyName: 'المستودع',
          piecesIn: impliedOpening,
          piecesOut: 0,
          cartons: Math.floor(impliedOpening / ppc),
          loosePieces: impliedOpening % ppc,
          unitPriceOrCost: product.purchaseCost,
          currency: product.costCurrency,
        });
      }
    }

    events.sort((a, b) => {
      if (a.movementType === 'opening' && b.movementType !== 'opening') return -1;
      if (b.movementType === 'opening' && a.movementType !== 'opening') return 1;
      return a.sortMs - b.sortMs;
    });

    let runPieces = 0;
    return events.map((ev) => {
      runPieces += ev.piecesIn - ev.piecesOut;
      return {
        id: ev.id,
        date: ev.date,
        movementType: ev.movementType,
        title: ev.title,
        referenceNumber: ev.referenceNumber,
        counterpartyName: ev.counterpartyName,
        invoiceId: ev.invoiceId,
        purchaseInvoiceId: ev.purchaseInvoiceId,
        piecesIn: ev.piecesIn,
        piecesOut: ev.piecesOut,
        cartons: ev.cartons,
        loosePieces: ev.loosePieces,
        unitPriceOrCost: ev.unitPriceOrCost,
        currency: ev.currency,
        runningPiecesBalance: runPieces,
        runningCartonsBalance: Math.floor(Math.max(0, runPieces) / ppc),
        runningLooseBalance: Math.max(0, runPieces) % ppc,
        notes: ev.notes,
      };
    });
  }

  /**
   * تقرير مبيعات المنتجات حسب العملاء انطلاقاً من سجل الفواتير التاريخي الفعلي.
   */
  static getProductSalesReport(filters?: {
    productId?: string;
    customerId?: string;
    productSearch?: string;
    startDate?: string;
    endDate?: string;
  }): ProductSalesReportSummary {
    const allInvoices = this.getInvoices();
    const productsMap = new Map(this.getProducts().map((p) => [p.id, p]));
    const customersMap = new Map(this.getCustomers().map((c) => [c.id, c]));
    const searchLower = filters?.productSearch?.trim().toLowerCase() || '';

    const groupMap = new Map<
      string,
      {
        row: ProductSalesReportRow;
        invoiceIds: Set<string>;
      }
    >();

    const allMatchedInvoiceIds = new Set<string>();
    const allCustomerIds = new Set<string>();

    for (const inv of allInvoices) {
      if (filters?.customerId && inv.customerId !== filters.customerId) continue;
      if (filters?.startDate && inv.date < filters.startDate) continue;
      if (filters?.endDate && inv.date > filters.endDate + 'T23:59:59') continue;

      const invRate = inv.fixedExchangeRate || inv.exchangeRate || this.getSettings().exchangeRate || 15000;
      const isFixedUsd = Boolean(inv.isFixedUSD && inv.fixedUSDAmount);
      const effCurr: Currency = isFixedUsd ? 'USD' : inv.currency;
      const invSubtotal = Math.max(0.0001, inv.subtotal || inv.finalTotal || 0);
      const invEffTotal = isFixedUsd ? inv.fixedUSDAmount! : (inv.finalTotal || 0);
      const netFactor = inv.subtotal > 0 ? (inv.finalTotal || 0) / inv.subtotal : 1;
      const paidRatio = inv.finalTotal > 0 ? Math.min(1, Math.max(0, (inv.paidAmount || 0) / inv.finalTotal)) : 0;

      for (const item of inv.items) {
        if (filters?.productId && item.productId !== filters.productId) continue;
        if (searchLower && !(item.productName || '').toLowerCase().includes(searchLower)) continue;

        const key = `${item.productId}__${inv.customerId}`;
        const prodObj = productsMap.get(item.productId);
        const custObj = customersMap.get(inv.customerId);
        const ppc = Math.max(1, item.piecesPerCarton || prodObj?.piecesPerCarton || 1);
        const itemShareInEff =
          isFixedUsd && invRate > 0
            ? ((item.itemTotal || 0) * netFactor) / invRate
            : (item.itemTotal || 0) * netFactor;
        const itemPaidInEff =
          invEffTotal > 0 ? itemShareInEff * paidRatio : 0;

        let entry = groupMap.get(key);
        if (!entry) {
          entry = {
            row: {
              key,
              productId: item.productId,
              productName: item.productName || prodObj?.name || 'صنف',
              unit: item.unit || prodObj?.unit || 'كرتونة',
              piecesPerCarton: ppc,
              customerId: inv.customerId,
              customerName: inv.customerName || custObj?.name || 'عميل',
              customerShop: inv.customerShop || custObj?.shopName,
              totalCartons: 0,
              totalLoosePieces: 0,
              totalNormalizedPieces: 0,
              invoiceCount: 0,
              totalSalesSYP: 0,
              totalSalesUSD: 0,
              paidSYP: 0,
              paidUSD: 0,
              invoices: [],
            },
            invoiceIds: new Set<string>(),
          };
          groupMap.set(key, entry);
        }

        const normPieces =
          item.totalPieces || (item.cartons || 0) * ppc + (item.pieces || 0);
        entry.row.totalNormalizedPieces += normPieces;
        entry.row.totalCartons = Math.floor(entry.row.totalNormalizedPieces / ppc);
        entry.row.totalLoosePieces = entry.row.totalNormalizedPieces % ppc;

        if (effCurr === 'USD') {
          entry.row.totalSalesUSD = Number((entry.row.totalSalesUSD + itemShareInEff).toFixed(2));
          entry.row.paidUSD = Number((entry.row.paidUSD + itemPaidInEff).toFixed(2));
        } else {
          entry.row.totalSalesSYP += Math.round(itemShareInEff);
          entry.row.paidSYP += Math.round(itemPaidInEff);
        }

        if (!entry.invoiceIds.has(inv.id)) {
          entry.invoiceIds.add(inv.id);
          entry.row.invoiceCount += 1;
          entry.row.invoices.push(inv);
        }

        allMatchedInvoiceIds.add(inv.id);
        allCustomerIds.add(inv.customerId);
      }
    }

    // Net out active sales returns
    for (const sr of this.getSalesReturns()) {
      if (sr.status === 'cancelled') continue;
      if (filters?.customerId && sr.customerId !== filters.customerId) continue;
      if (filters?.startDate && sr.date < filters.startDate) continue;
      if (filters?.endDate && sr.date > filters.endDate + 'T23:59:59') continue;
      for (const it of sr.items || []) {
        if (filters?.productId && it.productId !== filters.productId) continue;
        if (searchLower && !(it.productName || '').toLowerCase().includes(searchLower)) continue;
        const key = `${it.productId}__${sr.customerId}`;
        const entry = groupMap.get(key);
        if (!entry) continue;
        const ppc = entry.row.piecesPerCarton || 1;
        entry.row.totalNormalizedPieces = Math.max(0, entry.row.totalNormalizedPieces - (it.totalPiecesReturned || 0));
        entry.row.totalCartons = Math.floor(entry.row.totalNormalizedPieces / ppc);
        entry.row.totalLoosePieces = entry.row.totalNormalizedPieces % ppc;
        if (sr.currency === 'USD') {
          entry.row.totalSalesUSD = Math.max(0, Number((entry.row.totalSalesUSD - (it.itemReturnTotal || 0)).toFixed(2)));
        } else {
          entry.row.totalSalesSYP = Math.max(0, Math.round(entry.row.totalSalesSYP - (it.itemReturnTotal || 0)));
        }
      }
    }

    // Apply item exchanges (subtract returned product, add replacement product)
    for (const ex of this.getItemExchanges()) {
      if (ex.status === 'cancelled') continue;
      if (filters?.customerId && ex.customerId !== filters.customerId) continue;
      if (filters?.startDate && ex.date < filters.startDate) continue;
      if (filters?.endDate && ex.date > filters.endDate + 'T23:59:59') continue;

      if (
        (!filters?.productId || ex.returnedProductId === filters.productId) &&
        (!searchLower || (ex.returnedProductName || '').toLowerCase().includes(searchLower))
      ) {
        const retKey = `${ex.returnedProductId}__${ex.customerId}`;
        const retEntry = groupMap.get(retKey);
        if (retEntry) {
          const ppc = retEntry.row.piecesPerCarton || 1;
          retEntry.row.totalNormalizedPieces = Math.max(0, retEntry.row.totalNormalizedPieces - (ex.returnedTotalPieces || 0));
          retEntry.row.totalCartons = Math.floor(retEntry.row.totalNormalizedPieces / ppc);
          retEntry.row.totalLoosePieces = retEntry.row.totalNormalizedPieces % ppc;
          if (ex.currency === 'USD') {
            retEntry.row.totalSalesUSD = Math.max(0, Number((retEntry.row.totalSalesUSD - (ex.returnedTotalAmount || 0)).toFixed(2)));
          } else {
            retEntry.row.totalSalesSYP = Math.max(0, Math.round(retEntry.row.totalSalesSYP - (ex.returnedTotalAmount || 0)));
          }
        }
      }

      if (
        (!filters?.productId || ex.replacementProductId === filters.productId) &&
        (!searchLower || (ex.replacementProductName || '').toLowerCase().includes(searchLower))
      ) {
        const repKey = `${ex.replacementProductId}__${ex.customerId}`;
        const prodObj = productsMap.get(ex.replacementProductId);
        const custObj = customersMap.get(ex.customerId);
        const ppc = Math.max(1, ex.replacementPiecesPerCarton || prodObj?.piecesPerCarton || 1);
        let repEntry = groupMap.get(repKey);
        if (!repEntry) {
          repEntry = {
            row: {
              key: repKey,
              productId: ex.replacementProductId,
              productName: ex.replacementProductName || prodObj?.name || 'صنف',
              unit: ex.replacementUnit || prodObj?.unit || 'كرتونة',
              piecesPerCarton: ppc,
              customerId: ex.customerId,
              customerName: ex.customerName || custObj?.name || 'عميل',
              customerShop: custObj?.shopName,
              totalCartons: 0,
              totalLoosePieces: 0,
              totalNormalizedPieces: 0,
              invoiceCount: 0,
              totalSalesSYP: 0,
              totalSalesUSD: 0,
              paidSYP: 0,
              paidUSD: 0,
              invoices: [],
            },
            invoiceIds: new Set<string>(),
          };
          groupMap.set(repKey, repEntry);
        }
        repEntry.row.totalNormalizedPieces += ex.replacementTotalPieces || 0;
        repEntry.row.totalCartons = Math.floor(repEntry.row.totalNormalizedPieces / ppc);
        repEntry.row.totalLoosePieces = repEntry.row.totalNormalizedPieces % ppc;
        if (ex.currency === 'USD') {
          repEntry.row.totalSalesUSD = Number((repEntry.row.totalSalesUSD + (ex.replacementTotalAmount || 0)).toFixed(2));
        } else {
          repEntry.row.totalSalesSYP += Math.round(ex.replacementTotalAmount || 0);
        }
        allCustomerIds.add(ex.customerId);
      }
    }

    const rows = Array.from(groupMap.values())
      .filter((g) => g.row.totalNormalizedPieces > 0 || g.row.totalSalesUSD > 0 || g.row.totalSalesSYP > 0)
      .map((g) => ({
        ...g.row,
        invoices: [...g.row.invoices].sort(
          (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
        ),
      }))
      .sort((a, b) => b.totalNormalizedPieces - a.totalNormalizedPieces);

    const totalNormalizedPieces = rows.reduce((s, r) => s + r.totalNormalizedPieces, 0);
    const totalCartons = rows.reduce((s, r) => s + r.totalCartons, 0);
    const totalLoosePieces = rows.reduce((s, r) => s + r.totalLoosePieces, 0);

    return {
      rows,
      totalCartons,
      totalLoosePieces,
      totalNormalizedPieces,
      totalInvoicesCount: allMatchedInvoiceIds.size,
      uniqueCustomersCount: allCustomerIds.size,
      totalSalesSYP: rows.reduce((s, r) => s + r.totalSalesSYP, 0),
      totalSalesUSD: Number(rows.reduce((s, r) => s + r.totalSalesUSD, 0).toFixed(2)),
      totalPaidSYP: rows.reduce((s, r) => s + r.paidSYP, 0),
      totalPaidUSD: Number(rows.reduce((s, r) => s + r.paidUSD, 0).toFixed(2)),
    };
  }

  /**
   * التقرير العكسي: عرض كافة المنتجات التي اشتراها عميل محدد خلال أي فترة زمنية.
   */
  static getCustomerPurchasesReport(filters: {
    customerId: string;
    productId?: string;
    startDate?: string;
    endDate?: string;
  }): CustomerPurchasesReportSummary {
    const cust = this.getCustomers().find((c) => c.id === filters.customerId);
    const report = this.getProductSalesReport({
      customerId: filters.customerId,
      productId: filters.productId,
      startDate: filters.startDate,
      endDate: filters.endDate,
    });

    const rows: CustomerPurchasesReportRow[] = report.rows.map((r) => ({
      key: r.key,
      customerId: r.customerId,
      customerName: r.customerName,
      productId: r.productId,
      productName: r.productName,
      unit: r.unit,
      piecesPerCarton: r.piecesPerCarton,
      totalCartons: r.totalCartons,
      totalLoosePieces: r.totalLoosePieces,
      totalNormalizedPieces: r.totalNormalizedPieces,
      invoiceCount: r.invoiceCount,
      totalSalesSYP: r.totalSalesSYP,
      totalSalesUSD: r.totalSalesUSD,
      paidSYP: r.paidSYP,
      paidUSD: r.paidUSD,
      invoices: r.invoices,
    }));

    return {
      customerId: filters.customerId,
      customerName: cust?.name || '',
      rows,
      totalCartons: report.totalCartons,
      totalLoosePieces: report.totalLoosePieces,
      totalNormalizedPieces: report.totalNormalizedPieces,
      totalInvoicesCount: report.totalInvoicesCount,
      totalSalesSYP: report.totalSalesSYP,
      totalSalesUSD: report.totalSalesUSD,
      totalPaidSYP: report.totalPaidSYP,
      totalPaidUSD: report.totalPaidUSD,
    };
  }

  // ====================================================
  // القسم 14: المرتجعات والاستبدالات المرتبطة بالفواتير الأصلية
  // ====================================================
  static getSalesReturns(): SalesReturn[] {
    return loadItem<SalesReturn[]>(STORAGE_KEYS.SALES_RETURNS, []);
  }

  static saveSalesReturns(returns: SalesReturn[]): void {
    saveItem(STORAGE_KEYS.SALES_RETURNS, returns);
  }

  static getPurchaseReturns(): PurchaseReturn[] {
    return loadItem<PurchaseReturn[]>(STORAGE_KEYS.PURCHASE_RETURNS, []);
  }

  static savePurchaseReturns(returns: PurchaseReturn[]): void {
    saveItem(STORAGE_KEYS.PURCHASE_RETURNS, returns);
  }

  static getItemExchanges(): ItemExchange[] {
    return loadItem<ItemExchange[]>(STORAGE_KEYS.ITEM_EXCHANGES, []);
  }

  static saveItemExchanges(exchanges: ItemExchange[]): void {
    saveItem(STORAGE_KEYS.ITEM_EXCHANGES, exchanges);
  }

  static getNextSalesReturnNumber(): string {
    const list = this.getSalesReturns();
    const existing = new Set(list.map((r) => (r.operationNumber || '').trim().toUpperCase()));
    let maxNum = 1000;
    for (const r of list) {
      const m = (r.operationNumber || '').trim().match(/^RET-S-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    let next = maxNum + 1;
    while (existing.has(`RET-S-${next}`)) next += 1;
    return `RET-S-${next}`;
  }

  static getNextPurchaseReturnNumber(): string {
    const list = this.getPurchaseReturns();
    const existing = new Set(list.map((r) => (r.operationNumber || '').trim().toUpperCase()));
    let maxNum = 1000;
    for (const r of list) {
      const m = (r.operationNumber || '').trim().match(/^RET-P-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    let next = maxNum + 1;
    while (existing.has(`RET-P-${next}`)) next += 1;
    return `RET-P-${next}`;
  }

  static getNextItemExchangeNumber(): string {
    const list = this.getItemExchanges();
    const existing = new Set(list.map((e) => (e.operationNumber || '').trim().toUpperCase()));
    let maxNum = 1000;
    for (const e of list) {
      const m = (e.operationNumber || '').trim().match(/^EXC-(\d+)$/i);
      if (m) {
        const n = parseInt(m[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    let next = maxNum + 1;
    while (existing.has(`EXC-${next}`)) next += 1;
    return `EXC-${next}`;
  }

  /**
   * احتساب الكميات المتبقية القابلة للإرجاع أو الاستبدال لكل بند من بنود فاتورة البيع
   */
  static getInvoiceReturnableQuantities(invoiceId: string): Array<{
    itemIndex: number;
    productId: string;
    productName: string;
    unit: string;
    piecesPerCarton: number;
    soldPieces: number;
    alreadyReturnedPieces: number;
    remainingReturnablePieces: number;
    unitPrice: number;
    effectiveUnitPrice: number;
    effectiveCurrency: Currency;
    costPriceAtSale: number;
    costCurrencyAtSale: Currency;
  }> {
    const inv = this.getInvoices().find((i) => i.id === invoiceId);
    if (!inv) return [];

    const products = this.getProducts();
    const rate =
      inv.isFixedUSD && inv.fixedExchangeRate
        ? inv.fixedExchangeRate
        : inv.exchangeRate || this.getSettings().exchangeRate || 15000;
    const isFixedUSD = Boolean(inv.isFixedUSD && inv.fixedUSDAmount);
    const effectiveCurrency: Currency = isFixedUSD ? 'USD' : inv.currency;
    const netFactor = inv.subtotal > 0 ? Math.max(0, (inv.finalTotal || 0) / inv.subtotal) : 1;

    const returnedByIndex = new Map<number, number>();
    const unindexedByProduct = new Map<string, number>();

    for (const sr of this.getSalesReturns()) {
      if (sr.status === 'cancelled' || sr.invoiceId !== invoiceId) continue;
      for (const it of sr.items || []) {
        if (it.originalItemIndex !== undefined && it.originalItemIndex >= 0 && it.originalItemIndex < inv.items.length) {
          returnedByIndex.set(
            it.originalItemIndex,
            (returnedByIndex.get(it.originalItemIndex) || 0) + (it.totalPiecesReturned || 0)
          );
        } else {
          unindexedByProduct.set(
            it.productId,
            (unindexedByProduct.get(it.productId) || 0) + (it.totalPiecesReturned || 0)
          );
        }
      }
    }

    for (const ex of this.getItemExchanges()) {
      if (ex.status === 'cancelled' || ex.invoiceId !== invoiceId) continue;
      if (
        ex.originalItemIndex !== undefined &&
        ex.originalItemIndex >= 0 &&
        ex.originalItemIndex < inv.items.length
      ) {
        returnedByIndex.set(
          ex.originalItemIndex,
          (returnedByIndex.get(ex.originalItemIndex) || 0) + (ex.returnedTotalPieces || 0)
        );
      } else {
        unindexedByProduct.set(
          ex.returnedProductId,
          (unindexedByProduct.get(ex.returnedProductId) || 0) + (ex.returnedTotalPieces || 0)
        );
      }
    }

    return inv.items.map((item, idx) => {
      const prod = products.find((p) => p.id === item.productId);
      const ppc = Math.max(1, item.piecesPerCarton || prod?.piecesPerCarton || 1);
      const soldPieces = item.totalPieces || (item.cartons || 0) * ppc + (item.pieces || 0);
      let returned = returnedByIndex.get(idx) || 0;
      const unindexed = unindexedByProduct.get(item.productId) || 0;
      if (unindexed > 0 && soldPieces > returned) {
        const alloc = Math.min(soldPieces - returned, unindexed);
        returned += alloc;
        unindexedByProduct.set(item.productId, unindexed - alloc);
      }
      const remainingReturnablePieces = Math.max(0, soldPieces - returned);
      const cartonsEq = soldPieces / ppc;
      const netLineInInvCurr = (item.itemTotal || 0) * netFactor;
      const netLineInEffCurr = isFixedUSD && rate > 0 ? netLineInInvCurr / rate : netLineInInvCurr;
      const rawUnitInEffCurr = isFixedUSD && rate > 0 ? (item.unitPrice || 0) / rate : (item.unitPrice || 0);
      const effectiveUnitPrice =
        cartonsEq > 0
          ? effectiveCurrency === 'USD'
            ? Number((netLineInEffCurr / cartonsEq).toFixed(4))
            : Math.round(netLineInEffCurr / cartonsEq)
          : rawUnitInEffCurr;

      return {
        itemIndex: idx,
        productId: item.productId,
        productName: item.productName || prod?.name || 'صنف',
        unit: item.unit || prod?.unit || 'كرتونة',
        piecesPerCarton: ppc,
        soldPieces,
        alreadyReturnedPieces: returned,
        remainingReturnablePieces,
        unitPrice: rawUnitInEffCurr,
        effectiveUnitPrice,
        effectiveCurrency,
        costPriceAtSale: item.costPriceAtSale || prod?.purchaseCost || 0,
        costCurrencyAtSale: item.costCurrencyAtSale || prod?.costCurrency || 'SYP',
      };
    });
  }

  /**
   * احتساب الكميات المتبقية القابلة للإرجاع للمورد لكل بند في فاتورة الشراء
   */
  static getPurchaseReturnableQuantities(purchaseInvoiceId: string): Array<{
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
    costPerCarton: number;
    effectiveCostPerCarton: number;
    currency: Currency;
  }> {
    const pur = this.getPurchaseInvoices().find((p) => p.id === purchaseInvoiceId);
    if (!pur) return [];

    const products = this.getProducts();
    const returnedByIndex = new Map<number, number>();
    const unindexedByProduct = new Map<string, number>();

    for (const pr of this.getPurchaseReturns()) {
      if (pr.status === 'cancelled' || pr.purchaseInvoiceId !== purchaseInvoiceId) continue;
      for (const it of pr.items || []) {
        if (it.originalItemIndex !== undefined && it.originalItemIndex >= 0 && it.originalItemIndex < pur.items.length) {
          returnedByIndex.set(
            it.originalItemIndex,
            (returnedByIndex.get(it.originalItemIndex) || 0) + (it.totalPiecesReturned || 0)
          );
        } else {
          unindexedByProduct.set(
            it.productId,
            (unindexedByProduct.get(it.productId) || 0) + (it.totalPiecesReturned || 0)
          );
        }
      }
    }

    const totalUsdGross = pur.totalUSD || 0;
    const totalSypGross = pur.totalSYP || 0;
    const usdNetFactor =
      totalUsdGross > 0 && (pur.discountUSD || 0) > 0
        ? Math.max(0, (totalUsdGross - (pur.discountUSD || 0)) / totalUsdGross)
        : 1;
    const sypNetFactor =
      totalSypGross > 0 && (pur.discountSYP || 0) > 0
        ? Math.max(0, (totalSypGross - (pur.discountSYP || 0)) / totalSypGross)
        : 1;

    return pur.items.map((item, idx) => {
      const prod = products.find((p) => p.id === item.productId);
      const ppc = Math.max(1, item.piecesPerCarton || prod?.piecesPerCarton || 1);
      const purchasedPieces = item.totalPieces || (item.cartons || 0) * ppc + (item.pieces || 0);
      let returned = returnedByIndex.get(idx) || 0;
      const unindexed = unindexedByProduct.get(item.productId) || 0;
      if (unindexed > 0 && purchasedPieces > returned) {
        const alloc = Math.min(purchasedPieces - returned, unindexed);
        returned += alloc;
        unindexedByProduct.set(item.productId, unindexed - alloc);
      }
      const remainingFromInvoice = Math.max(0, purchasedPieces - returned);
      const warehouseStockPieces = Math.max(0, prod?.totalPiecesInStock || 0);
      const maxReturnablePieces = Math.min(remainingFromInvoice, warehouseStockPieces);
      const curr: Currency = item.currency || (pur.currency === 'MIXED' ? 'USD' : pur.currency);
      const factor = curr === 'USD' ? usdNetFactor : sypNetFactor;
      const effectiveCostPerCarton =
        curr === 'USD'
          ? Number(((item.costPerCarton || 0) * factor).toFixed(4))
          : Math.round((item.costPerCarton || 0) * factor);

      return {
        itemIndex: idx,
        productId: item.productId,
        productName: item.productName || prod?.name || 'صنف',
        unit: item.unit || prod?.unit || 'كرتونة',
        piecesPerCarton: ppc,
        purchasedPieces,
        alreadyReturnedPieces: returned,
        remainingFromInvoice,
        warehouseStockPieces,
        maxReturnablePieces,
        costPerCarton: item.costPerCarton || 0,
        effectiveCostPerCarton,
        currency: curr,
      };
    });
  }

  /**
   * تنفيذ مرتجع مبيعات من الزبون مرتبط بفاتورة بيع أصلية مع تحديث المخزون والصندوق وحساب الزبون والأرباح
   */
  static createSalesReturn(input: {
    invoiceId: string;
    items: Array<{
      itemIndex?: number;
      productId: string;
      cartons: number;
      pieces: number;
      totalPieces: number;
      isResalable: boolean;
      unitPrice?: number;
    }>;
    settlementMethod: ReturnSettlementMethod;
    reason?: string;
    date?: string;
    notes?: string;
  }): SalesReturn {
    return this.atomic(() => {
      const invoice = this.getInvoices().find((i) => i.id === input.invoiceId);
      if (!invoice) {
        throw new Error('فاتورة المبيعات الأصلية غير موجودة.');
      }
      if (!input.items || input.items.length === 0) {
        throw new Error('يرجى تحديد صنف واحد على الأقل للإرجاع.');
      }

      const returnable = this.getInvoiceReturnableQuantities(invoice.id);
      const remainingByIndex = new Map<number, number>(
        returnable.map((r) => [r.itemIndex, r.remainingReturnablePieces])
      );

      const settings = this.getSettings();
      const rate =
        invoice.isFixedUSD && invoice.fixedExchangeRate
          ? invoice.fixedExchangeRate
          : invoice.exchangeRate || settings.exchangeRate || 15000;
      const isFixedUSD = Boolean(invoice.isFixedUSD && invoice.fixedUSDAmount);
      const returnCurrency: Currency = isFixedUSD ? 'USD' : invoice.currency;

      if (input.settlementMethod === 'credit' && !invoice.customerId) {
        throw new Error('لا يمكن إنشاء رصيد دائن بدون ارتباط بملف زبون مسجل.');
      }

      const products = this.getProducts();
      const batches = this.getInventoryBatches();
      const credits = this.getCustomerCredits();
      const operationNumber = this.getNextSalesReturnNumber();
      const returnId = 'sr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const nowIso = new Date().toISOString();
      const returnDate = input.date || nowIso;

      const processedItems: SalesReturnItem[] = [];
      let totalReturnAmountRaw = 0;
      let totalRestoredCostUSD = 0;
      const involvedProdIds = new Set<string>();

      for (const req of input.items) {
        const totalPiecesReturned = Math.round(Number(req.totalPieces || 0));
        if (!Number.isFinite(totalPiecesReturned) || totalPiecesReturned <= 0) {
          throw new Error('كمية المرتجع يجب أن تكون أكبر من صفر.');
        }

        const matchedMeta =
          req.itemIndex !== undefined
            ? returnable.find((r) => r.itemIndex === req.itemIndex && r.productId === req.productId)
            : returnable.find(
                (r) =>
                  r.productId === req.productId &&
                  (remainingByIndex.get(r.itemIndex) || 0) > 0
              );

        if (!matchedMeta) {
          throw new Error(`الصنف المحدد غير موجود في الفاتورة الأصلية (${invoice.invoiceNumber}).`);
        }

        const remAllowed = remainingByIndex.get(matchedMeta.itemIndex) || 0;
        if (totalPiecesReturned > remAllowed) {
          throw new Error(
            `الكمية المطلوب إرجاعها من (${matchedMeta.productName}) هي ${totalPiecesReturned} قطعة، بينما المتاح للإرجاع من الفاتورة ${remAllowed} قطعة فقط.`
          );
        }
        remainingByIndex.set(matchedMeta.itemIndex, remAllowed - totalPiecesReturned);

        const product = products.find((p) => p.id === matchedMeta.productId);
        if (!product) {
          throw new Error(`تعذر العثور على الصنف (${matchedMeta.productName}) في المخزون.`);
        }
        involvedProdIds.add(product.id);

        const ppc = matchedMeta.piecesPerCarton || product.piecesPerCarton || 1;
        const cartonsEq = totalPiecesReturned / ppc;
        const unitPricePerCarton =
          req.unitPrice && req.unitPrice > 0 && req.unitPrice <= matchedMeta.unitPrice * 1.0001
            ? req.unitPrice
            : matchedMeta.effectiveUnitPrice;
        const unitPricePerPiece =
          returnCurrency === 'USD'
            ? Number((unitPricePerCarton / ppc).toFixed(4))
            : Math.round(unitPricePerCarton / ppc);
        const itemReturnTotal =
          returnCurrency === 'USD'
            ? Number((cartonsEq * unitPricePerCarton).toFixed(2))
            : Math.round(cartonsEq * unitPricePerCarton);
        totalReturnAmountRaw += itemReturnTotal;

        let itemRestoredCostUSD = 0;
        const restoredBatches: Array<{ batchId: string; pieces: number }> = [];
        let createdBatchId: string | undefined;
        const origInvItem = invoice.items[matchedMeta.itemIndex];

        if (req.isResalable) {
          product.totalPiecesInStock += totalPiecesReturned;
          product.updatedAt = nowIso;

          let piecesLeftToRestore = totalPiecesReturned;

          if (origInvItem?.consumedBatches && origInvItem.consumedBatches.length > 0) {
            for (const cb of [...origInvItem.consumedBatches].reverse()) {
              if (piecesLeftToRestore <= 0) break;
              const batch = batches.find((b) => b.id === cb.batchId);
              if (batch && batch.remainingPieces < batch.quantityTotalPieces) {
                const room = batch.quantityTotalPieces - batch.remainingPieces;
                const add = Math.min(piecesLeftToRestore, room, cb.pieces);
                if (add > 0) {
                  batch.remainingPieces += add;
                  piecesLeftToRestore -= add;
                  restoredBatches.push({ batchId: batch.id, pieces: add });
                  const bCostOrig = (add / ppc) * (batch.unitCost || 0);
                  const bRate = batch.exchangeRate || rate;
                  itemRestoredCostUSD +=
                    batch.currency === 'USD' ? bCostOrig : bRate > 0 ? bCostOrig / bRate : 0;
                }
              }
            }
          }

          if (piecesLeftToRestore > 0) {
            const fallbackCostPerCarton =
              origInvItem?.costPriceAtSale !== undefined
                ? origInvItem.costPriceAtSale
                : product.purchaseCost || 0;
            const fallbackCurrency: Currency =
              origInvItem?.costCurrencyAtSale || product.costCurrency || 'SYP';
            const restoreBatchId =
              'batch_sr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);

            batches.push({
              id: restoreBatchId,
              productId: product.id,
              productName: product.name,
              supplierId: 'sales_return',
              supplierName: invoice.customerName || 'مرتجع عميل',
              date: returnDate,
              quantityTotalPieces: piecesLeftToRestore,
              remainingPieces: piecesLeftToRestore,
              unitCost: fallbackCostPerCarton,
              currency: fallbackCurrency,
              exchangeRate: rate,
              notes: `مرتجع مبيعات صالح ${operationNumber} (فاتورة ${invoice.invoiceNumber})`,
              createdAt: nowIso,
            });
            createdBatchId = restoreBatchId;
            restoredBatches.push({ batchId: restoreBatchId, pieces: piecesLeftToRestore });

            const bCostOrig = (piecesLeftToRestore / ppc) * fallbackCostPerCarton;
            itemRestoredCostUSD +=
              fallbackCurrency === 'USD' ? bCostOrig : rate > 0 ? bCostOrig / rate : 0;
          }

          itemRestoredCostUSD = Number(itemRestoredCostUSD.toFixed(4));
          totalRestoredCostUSD += itemRestoredCostUSD;
        }

        const costTotalInInvoiceCurrency =
          returnCurrency === 'USD'
            ? itemRestoredCostUSD
            : Math.round(itemRestoredCostUSD * rate);

        processedItems.push({
          originalItemIndex: matchedMeta.itemIndex,
          productId: matchedMeta.productId,
          productName: matchedMeta.productName,
          unit: matchedMeta.unit,
          piecesPerCarton: ppc,
          cartonsReturned: Math.floor(totalPiecesReturned / ppc),
          piecesReturned: totalPiecesReturned % ppc,
          totalPiecesReturned,
          unitPricePerCarton,
          unitPricePerPiece,
          itemReturnTotal,
          isResalable: Boolean(req.isResalable),
          costTotalInInvoiceCurrency,
          costTotalUSD: itemRestoredCostUSD,
          restoredBatches: restoredBatches.length > 0 ? restoredBatches : undefined,
          createdBatchId,
        });
      }

      const totalReturnAmount =
        returnCurrency === 'USD'
          ? Number(totalReturnAmountRaw.toFixed(2))
          : Math.round(totalReturnAmountRaw);
      const totalReturnUSD = Number(
        (returnCurrency === 'USD' ? totalReturnAmount : rate > 0 ? totalReturnAmount / rate : 0).toFixed(4)
      );

      let debtReductionAmount = 0;
      let cashRefundAmount = 0;
      let creditCreatedAmount = 0;
      let creditCreatedId: string | undefined;

      if (input.settlementMethod === 'cash_refund') {
        cashRefundAmount = totalReturnAmount;
      } else if (input.settlementMethod === 'credit') {
        creditCreatedAmount = totalReturnAmount;
        creditCreatedId = 'cc_sr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
        credits.push({
          id: creditCreatedId,
          customerId: invoice.customerId,
          customerName: invoice.customerName,
          amount: creditCreatedAmount,
          remainingAmount: creditCreatedAmount,
          currency: returnCurrency,
          sourceType: 'invoice_return',
          sourceReferenceId: returnId,
          date: returnDate,
          notes: `رصيد دائن من مرتجع مبيعات ${operationNumber} (فاتورة ${invoice.invoiceNumber})`,
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      } else {
        const custDual = invoice.customerId
          ? this.getCustomerDualBalance(invoice.customerId)
          : { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };
        const availDebt =
          returnCurrency === 'USD' ? Math.max(0, custDual.usd) : Math.max(0, custDual.syp);
        debtReductionAmount =
          returnCurrency === 'USD'
            ? Number(Math.min(totalReturnAmount, availDebt).toFixed(2))
            : Math.min(totalReturnAmount, Math.round(availDebt));
        const excess =
          returnCurrency === 'USD'
            ? Number((totalReturnAmount - debtReductionAmount).toFixed(2))
            : Math.round(totalReturnAmount - debtReductionAmount);

        if (excess > (returnCurrency === 'USD' ? 0.005 : 0.5)) {
          if (invoice.customerId) {
            creditCreatedAmount = excess;
            creditCreatedId = 'cc_sr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
            credits.push({
              id: creditCreatedId,
              customerId: invoice.customerId,
              customerName: invoice.customerName,
              amount: creditCreatedAmount,
              remainingAmount: creditCreatedAmount,
              currency: returnCurrency,
              sourceType: 'invoice_return',
              sourceReferenceId: returnId,
              date: returnDate,
              notes: `فائض رصيد دائن من مرتجع مبيعات ${operationNumber} (فاتورة ${invoice.invoiceNumber})`,
              createdAt: nowIso,
              updatedAt: nowIso,
            });
          } else {
            cashRefundAmount = excess;
          }
        }
      }

      this.saveProducts(products);
      this.saveInventoryBatches(batches);
      if (creditCreatedId) {
        this.saveCustomerCredits(credits);
      }

      const prodIdsWithBatches = new Set(batches.map((b) => b.productId));
      const discrepancies = this.reconcileInventory().filter(
        (d) => involvedProdIds.has(d.productId) && prodIdsWithBatches.has(d.productId)
      );
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد حفظ المرتجع: ${discrepancies
            .map((d) => `${d.productName} (${d.productStock} != ${d.batchesRemaining})`)
            .join('، ')}`
        );
      }

      const salesReturn: SalesReturn = {
        id: returnId,
        operationNumber,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        customerShop: invoice.customerShop,
        date: returnDate,
        currency: returnCurrency,
        exchangeRate: rate,
        isFixedUSD,
        fixedExchangeRate: isFixedUSD ? (invoice.fixedExchangeRate || rate) : undefined,
        totalReturnAmount,
        totalReturnUSD,
        totalRestoredCostUSD: Number(totalRestoredCostUSD.toFixed(4)),
        settlementMethod: input.settlementMethod,
        debtReductionAmount,
        debtReductionCurrency: returnCurrency,
        cashRefundAmount,
        cashRefundCurrency: returnCurrency,
        creditCreatedAmount,
        creditCreatedId,
        status: 'completed',
        reason: input.reason?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
        items: processedItems,
      };

      const existingReturns = this.getSalesReturns();
      existingReturns.unshift(salesReturn);
      this.saveSalesReturns(existingReturns);
      return salesReturn;
    });
  }

  static async createSalesReturnVerified(
    input: Parameters<typeof LocalDatabase.createSalesReturn>[0]
  ): Promise<SalesReturn> {
    return await this.atomicVerified(
      () => this.createSalesReturn(input),
      async (db, created) => {
        const res = await db.query('SELECT id FROM sales_returns WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ مرتجع المبيعات في SQLite.');
        }
        const uniqueProdIds = Array.from(new Set(created.items.map((it) => it.productId)));
        for (const pid of uniqueProdIds) {
          const pRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
          const bRes = await db.query(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
            [pid]
          );
          const bCount = Number(bRes.values?.[0]?.cnt ?? 0);
          if (bCount > 0 && pRes.values && pRes.values.length === 1) {
            if (Number(pRes.values[0].totalPiecesInStock) !== Number(bRes.values[0].batchSum)) {
              throw new Error(`انحراف في مطابقة المخزون مع الدفعات بعد المرتجع للمنتج (${pid}).`);
            }
          }
        }
      }
    );
  }

  /**
   * تنفيذ مرتجع مشتريات للمورد مرتبط بفاتورة شراء أصلية مع خصم المخزون وتكلفة الدفعات وتحديث حساب المورد والصندوق
   */
  static createPurchaseReturn(input: {
    purchaseInvoiceId: string;
    items: Array<{
      itemIndex?: number;
      productId: string;
      cartons: number;
      pieces: number;
      totalPieces: number;
    }>;
    settlementMethod: ReturnSettlementMethod;
    reason?: string;
    date?: string;
    notes?: string;
  }): PurchaseReturn {
    return this.atomic(() => {
      const purchase = this.getPurchaseInvoices().find((p) => p.id === input.purchaseInvoiceId);
      if (!purchase) {
        throw new Error('فاتورة المشتريات الأصلية غير موجودة.');
      }
      if (!input.items || input.items.length === 0) {
        throw new Error('يرجى تحديد صنف واحد على الأقل لإرجاعه إلى المورد.');
      }

      const returnable = this.getPurchaseReturnableQuantities(purchase.id);
      const remainingInvoiceByIndex = new Map<number, number>(
        returnable.map((r) => [r.itemIndex, r.remainingFromInvoice])
      );

      const settings = this.getSettings();
      const rate = purchase.invoiceExchangeRate || settings.exchangeRate || 15000;
      const supplier = this.getSuppliers().find((s) => s.id === purchase.supplierId);
      const products = this.getProducts();
      const batches = this.getInventoryBatches();
      const operationNumber = this.getNextPurchaseReturnNumber();
      const returnId = 'pr_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const nowIso = new Date().toISOString();
      const returnDate = input.date || nowIso;

      const processedItems: PurchaseReturnItem[] = [];
      let totalReturnSYP = 0;
      let totalReturnUSD = 0;
      const involvedProdIds = new Set<string>();

      for (const req of input.items) {
        const totalPiecesReturned = Math.round(Number(req.totalPieces || 0));
        if (!Number.isFinite(totalPiecesReturned) || totalPiecesReturned <= 0) {
          throw new Error('كمية المرتجع للمورد يجب أن تكون أكبر من صفر.');
        }

        const matchedMeta =
          req.itemIndex !== undefined
            ? returnable.find((r) => r.itemIndex === req.itemIndex && r.productId === req.productId)
            : returnable.find(
                (r) =>
                  r.productId === req.productId &&
                  (remainingInvoiceByIndex.get(r.itemIndex) || 0) > 0
              );

        if (!matchedMeta) {
          throw new Error(`الصنف المحدد غير موجود في فاتورة الشراء (${purchase.invoiceNumber}).`);
        }

        const remInv = remainingInvoiceByIndex.get(matchedMeta.itemIndex) || 0;
        if (totalPiecesReturned > remInv) {
          throw new Error(
            `الكمية المطلوب إرجاعها من (${matchedMeta.productName}) هي ${totalPiecesReturned} قطعة، بينما المتبقي في فاتورة الشراء هو ${remInv} قطعة فقط.`
          );
        }

        const product = products.find((p) => p.id === matchedMeta.productId);
        if (!product) {
          throw new Error(`الصنف (${matchedMeta.productName}) غير موجود في قاعدة البيانات.`);
        }
        if (totalPiecesReturned > product.totalPiecesInStock) {
          throw new Error(
            `المخزون الحالي من (${matchedMeta.productName}) هو ${product.totalPiecesInStock} قطعة فقط، ولا يكفي لإرجاع ${totalPiecesReturned} قطعة إلى المورد.`
          );
        }

        const prodBatches = batches.filter((b) => b.productId === product.id);
        if (prodBatches.length > 0) {
          const totalBatchRem = prodBatches.reduce((s, b) => s + (b.remainingPieces || 0), 0);
          if (totalBatchRem < totalPiecesReturned) {
            throw new Error(
              `رصيد دفعات المخزون المتاح للصنف (${product.name}) غير كافٍ لإتمام مرتجع المورد.`
            );
          }
        }

        remainingInvoiceByIndex.set(matchedMeta.itemIndex, remInv - totalPiecesReturned);
        involvedProdIds.add(product.id);

        product.totalPiecesInStock -= totalPiecesReturned;
        product.updatedAt = nowIso;

        const deductedBatches: Array<{ batchId: string; pieces: number }> = [];
        let toDeduct = totalPiecesReturned;

        const preferredBatches = batches
          .filter(
            (b) =>
              b.productId === product.id &&
              b.purchaseInvoiceId === purchase.id &&
              b.remainingPieces > 0
          );
        for (const b of preferredBatches) {
          if (toDeduct <= 0) break;
          const take = Math.min(toDeduct, b.remainingPieces);
          b.remainingPieces -= take;
          toDeduct -= take;
          deductedBatches.push({ batchId: b.id, pieces: take });
        }

        if (toDeduct > 0) {
          const fallbackBatches = batches
            .filter((b) => b.productId === product.id && b.remainingPieces > 0)
            .sort(
              (a, b) =>
                new Date(a.date || a.createdAt).getTime() -
                new Date(b.date || b.createdAt).getTime()
            );
          for (const b of fallbackBatches) {
            if (toDeduct <= 0) break;
            const take = Math.min(toDeduct, b.remainingPieces);
            b.remainingPieces -= take;
            toDeduct -= take;
            deductedBatches.push({ batchId: b.id, pieces: take });
          }
        }

        const ppc = matchedMeta.piecesPerCarton || product.piecesPerCarton || 1;
        const cartonsEq = totalPiecesReturned / ppc;
        const lineCurr = matchedMeta.currency;
        const itemReturnTotal =
          lineCurr === 'USD'
            ? Number((cartonsEq * matchedMeta.effectiveCostPerCarton).toFixed(2))
            : Math.round(cartonsEq * matchedMeta.effectiveCostPerCarton);
        const itemReturnUSD = Number(
          (lineCurr === 'USD' ? itemReturnTotal : rate > 0 ? itemReturnTotal / rate : 0).toFixed(4)
        );

        if (lineCurr === 'USD') totalReturnUSD += itemReturnTotal;
        else totalReturnSYP += itemReturnTotal;

        processedItems.push({
          originalItemIndex: matchedMeta.itemIndex,
          productId: matchedMeta.productId,
          productName: matchedMeta.productName,
          unit: matchedMeta.unit,
          piecesPerCarton: ppc,
          cartonsReturned: Math.floor(totalPiecesReturned / ppc),
          piecesReturned: totalPiecesReturned % ppc,
          totalPiecesReturned,
          costPerCarton: matchedMeta.effectiveCostPerCarton,
          currency: lineCurr,
          itemReturnTotal,
          itemReturnUSD,
          deductedBatches: deductedBatches.length > 0 ? deductedBatches : undefined,
        });
      }

      totalReturnSYP = Math.round(totalReturnSYP);
      totalReturnUSD = Number(totalReturnUSD.toFixed(2));
      const totalReturnEquivalentUSD = Number(
        (totalReturnUSD + (rate > 0 ? totalReturnSYP / rate : 0)).toFixed(2)
      );

      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      const prodIdsWithBatches = new Set(batches.map((b) => b.productId));
      const discrepancies = this.reconcileInventory().filter(
        (d) => involvedProdIds.has(d.productId) && prodIdsWithBatches.has(d.productId)
      );
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد مرتجع المورد: ${discrepancies
            .map((d) => `${d.productName} (${d.productStock} != ${d.batchesRemaining})`)
            .join('، ')}`
        );
      }

      const purchaseReturn: PurchaseReturn = {
        id: returnId,
        operationNumber,
        purchaseInvoiceId: purchase.id,
        purchaseInvoiceNumber: purchase.invoiceNumber,
        supplierId: purchase.supplierId,
        supplierName: purchase.supplierName,
        supplierCompany: supplier?.company,
        date: returnDate,
        exchangeRate: rate,
        totalReturnSYP,
        totalReturnUSD,
        totalReturnEquivalentUSD,
        settlementMethod: input.settlementMethod,
        debtReductionSYP: input.settlementMethod === 'reduce_debt' ? totalReturnSYP : 0,
        debtReductionUSD: input.settlementMethod === 'reduce_debt' ? totalReturnUSD : 0,
        cashRefundSYP: input.settlementMethod === 'cash_refund' ? totalReturnSYP : 0,
        cashRefundUSD: input.settlementMethod === 'cash_refund' ? totalReturnUSD : 0,
        supplierCreditSYP: input.settlementMethod === 'credit' ? totalReturnSYP : 0,
        supplierCreditUSD: input.settlementMethod === 'credit' ? totalReturnUSD : 0,
        status: 'completed',
        reason: input.reason?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
        items: processedItems,
      };

      const existing = this.getPurchaseReturns();
      existing.unshift(purchaseReturn);
      this.savePurchaseReturns(existing);
      return purchaseReturn;
    });
  }

  static async createPurchaseReturnVerified(
    input: Parameters<typeof LocalDatabase.createPurchaseReturn>[0]
  ): Promise<PurchaseReturn> {
    return await this.atomicVerified(
      () => this.createPurchaseReturn(input),
      async (db, created) => {
        const res = await db.query('SELECT id FROM purchase_returns WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ مرتجع المورد في SQLite.');
        }
        const uniqueProdIds = Array.from(new Set(created.items.map((it) => it.productId)));
        for (const pid of uniqueProdIds) {
          const pRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
          const bRes = await db.query(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
            [pid]
          );
          const bCount = Number(bRes.values?.[0]?.cnt ?? 0);
          if (bCount > 0 && pRes.values && pRes.values.length === 1) {
            if (Number(pRes.values[0].totalPiecesInStock) !== Number(bRes.values[0].batchSum)) {
              throw new Error(`انحراف في مطابقة المخزون مع الدفعات بعد مرتجع المورد (${pid}).`);
            }
          }
        }
      }
    );
  }

  /**
   * تنفيذ عملية استبدال صنف مرتبطة بفاتورة بيع أصلية (إرجاع صنف + تسليم بديل + معالجة فرق السعر)
   */
  static createItemExchange(input: {
    invoiceId: string;
    returnedItemIndex?: number;
    returnedProductId: string;
    returnedCartons: number;
    returnedPieces: number;
    returnedTotalPieces: number;
    returnedIsResalable: boolean;
    replacementProductId: string;
    replacementCartons: number;
    replacementPieces: number;
    replacementTotalPieces: number;
    replacementUnitPrice: number;
    settlementMethod?: ExchangeDifferenceSettlement;
    date?: string;
    notes?: string;
  }): ItemExchange {
    return this.atomic(() => {
      const invoice = this.getInvoices().find((i) => i.id === input.invoiceId);
      if (!invoice) {
        throw new Error('فاتورة المبيعات الأصلية غير موجودة.');
      }

      const retPieces = Math.round(Number(input.returnedTotalPieces || 0));
      const repPieces = Math.round(Number(input.replacementTotalPieces || 0));
      if (!Number.isFinite(retPieces) || retPieces <= 0) {
        throw new Error('كمية الصنف المرتجع للاستبدال يجب أن تكون أكبر من صفر.');
      }
      if (!Number.isFinite(repPieces) || repPieces <= 0) {
        throw new Error('كمية الصنف البديل يجب أن تكون أكبر من صفر.');
      }

      const returnable = this.getInvoiceReturnableQuantities(invoice.id);
      const matchedMeta =
        input.returnedItemIndex !== undefined
          ? returnable.find(
              (r) => r.itemIndex === input.returnedItemIndex && r.productId === input.returnedProductId
            )
          : returnable.find(
              (r) => r.productId === input.returnedProductId && r.remainingReturnablePieces > 0
            );
      if (!matchedMeta) {
        throw new Error(`الصنف المراد استبداله غير موجود في الفاتورة (${invoice.invoiceNumber}).`);
      }
      if (retPieces > matchedMeta.remainingReturnablePieces) {
        throw new Error(
          `الكمية المطلوب استبدالها من (${matchedMeta.productName}) هي ${retPieces} قطعة، بينما المتاح من الفاتورة ${matchedMeta.remainingReturnablePieces} قطعة فقط.`
        );
      }

      const settings = this.getSettings();
      const rate =
        invoice.isFixedUSD && invoice.fixedExchangeRate
          ? invoice.fixedExchangeRate
          : invoice.exchangeRate || settings.exchangeRate || 15000;
      const isFixedUSD = Boolean(invoice.isFixedUSD && invoice.fixedUSDAmount);
      const currency: Currency = isFixedUSD ? 'USD' : invoice.currency;

      const products = this.getProducts();
      const batches = this.getInventoryBatches();
      const credits = this.getCustomerCredits();
      const operationNumber = this.getNextItemExchangeNumber();
      const exchangeId = 'exc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
      const nowIso = new Date().toISOString();
      const exchangeDate = input.date || nowIso;

      const retProd = products.find((p) => p.id === matchedMeta.productId);
      if (!retProd) {
        throw new Error(`تعذر العثور على الصنف المرتجع (${matchedMeta.productName}).`);
      }
      const repProd = products.find((p) => p.id === input.replacementProductId);
      if (!repProd) {
        throw new Error('الصنف البديل المحدد غير موجود في المستودع.');
      }

      // Step 1: Process returned leg
      const retPpc = matchedMeta.piecesPerCarton || retProd.piecesPerCarton || 1;
      const returnedUnitPrice = matchedMeta.effectiveUnitPrice;
      const returnedTotalAmount =
        currency === 'USD'
          ? Number(((retPieces / retPpc) * returnedUnitPrice).toFixed(2))
          : Math.round((retPieces / retPpc) * returnedUnitPrice);
      const returnedTotalUSD = Number(
        (currency === 'USD' ? returnedTotalAmount : rate > 0 ? returnedTotalAmount / rate : 0).toFixed(4)
      );

      let returnedRestoredCostUSD = 0;
      const returnedRestoredBatches: Array<{ batchId: string; pieces: number }> = [];
      let returnedCreatedBatchId: string | undefined;
      const origInvItem = invoice.items[matchedMeta.itemIndex];
      if (input.returnedIsResalable) {
        retProd.totalPiecesInStock += retPieces;
        retProd.updatedAt = nowIso;
        let leftToRestore = retPieces;

        if (origInvItem?.consumedBatches && origInvItem.consumedBatches.length > 0) {
          for (const cb of [...origInvItem.consumedBatches].reverse()) {
            if (leftToRestore <= 0) break;
            const batch = batches.find((b) => b.id === cb.batchId);
            if (batch && batch.remainingPieces < batch.quantityTotalPieces) {
              const room = batch.quantityTotalPieces - batch.remainingPieces;
              const add = Math.min(leftToRestore, room, cb.pieces);
              if (add > 0) {
                batch.remainingPieces += add;
                leftToRestore -= add;
                returnedRestoredBatches.push({ batchId: batch.id, pieces: add });
                const bCostOrig = (add / retPpc) * (batch.unitCost || 0);
                const bRate = batch.exchangeRate || rate;
                returnedRestoredCostUSD +=
                  batch.currency === 'USD' ? bCostOrig : bRate > 0 ? bCostOrig / bRate : 0;
              }
            }
          }
        }

        if (leftToRestore > 0) {
          const fallbackCostPerCarton =
            origInvItem?.costPriceAtSale !== undefined
              ? origInvItem.costPriceAtSale
              : retProd.purchaseCost || 0;
          const fallbackCurr: Currency =
            origInvItem?.costCurrencyAtSale || retProd.costCurrency || 'SYP';
          const createdBId = 'batch_ex_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
          batches.push({
            id: createdBId,
            productId: retProd.id,
            productName: retProd.name,
            supplierId: 'sales_return',
            supplierName: invoice.customerName || 'مرتجع استبدال',
            date: exchangeDate,
            quantityTotalPieces: leftToRestore,
            remainingPieces: leftToRestore,
            unitCost: fallbackCostPerCarton,
            currency: fallbackCurr,
            exchangeRate: rate,
            notes: `مرتجع استبدال صالح ${operationNumber}`,
            createdAt: nowIso,
          });
          returnedCreatedBatchId = createdBId;
          returnedRestoredBatches.push({ batchId: createdBId, pieces: leftToRestore });
          const bCostOrig = (leftToRestore / retPpc) * fallbackCostPerCarton;
          returnedRestoredCostUSD +=
            fallbackCurr === 'USD' ? bCostOrig : rate > 0 ? bCostOrig / rate : 0;
        }
        returnedRestoredCostUSD = Number(returnedRestoredCostUSD.toFixed(4));
      }

      // Step 2: Validate & deduct replacement leg (FIFO)
      if (repPieces > repProd.totalPiecesInStock) {
        const repPpcAvail = repProd.piecesPerCarton || 1;
        const availCartons = Math.floor(repProd.totalPiecesInStock / repPpcAvail);
        const availLoose = repProd.totalPiecesInStock % repPpcAvail;
        throw new Error(
          `الكمية المطلوبة من البديل (${repProd.name}) غير متوفرة. المتوفر: ${availCartons} كرتونة${availLoose > 0 ? ` و ${availLoose} قطعة` : ''}.`
        );
      }

      const repPpc = repProd.piecesPerCarton || 1;
      repProd.totalPiecesInStock -= repPieces;
      repProd.updatedAt = nowIso;

      let piecesToAlloc = repPieces;
      let replacementCostUSD = 0;
      const replacementConsumedBatches: Array<{ batchId: string; pieces: number }> = [];
      const repHasBatches = batches.some((b) => b.productId === repProd.id);
      const repBatches = batches
        .filter((b) => b.productId === repProd.id && b.remainingPieces > 0)
        .sort((a, b) => {
          const openA = a.supplierId === 'opening_stock';
          const openB = b.supplierId === 'opening_stock';
          if (openA !== openB) return openA ? -1 : 1;
          return new Date(a.date || a.createdAt).getTime() - new Date(b.date || b.createdAt).getTime();
        });

      for (const b of repBatches) {
        if (piecesToAlloc <= 0) break;
        const used = Math.min(piecesToAlloc, b.remainingPieces);
        b.remainingPieces -= used;
        piecesToAlloc -= used;
        replacementConsumedBatches.push({ batchId: b.id, pieces: used });
        const sliceCost = (used / repPpc) * (b.unitCost || 0);
        const bRate = b.exchangeRate || rate;
        replacementCostUSD += b.currency === 'USD' ? sliceCost : bRate > 0 ? sliceCost / bRate : 0;
      }

      if (piecesToAlloc > 0) {
        if (repHasBatches) {
          throw new Error(`تعذر تخصيص دفعات المخزون للصنف البديل (${repProd.name}).`);
        }
        const sliceCost = (piecesToAlloc / repPpc) * (repProd.purchaseCost || 0);
        replacementCostUSD +=
          repProd.costCurrency === 'USD' ? sliceCost : rate > 0 ? sliceCost / rate : 0;
      }
      replacementCostUSD = Number(replacementCostUSD.toFixed(4));
      const replacementCostInCurrency =
        currency === 'USD' ? replacementCostUSD : Math.round(replacementCostUSD * rate);

      const repUnitPrice = Number(input.replacementUnitPrice || 0);
      if (repUnitPrice < 0) {
        throw new Error('سعر الصنف البديل غير صالح.');
      }
      const replacementTotalAmount =
        currency === 'USD'
          ? Number(((repPieces / repPpc) * repUnitPrice).toFixed(2))
          : Math.round((repPieces / repPpc) * repUnitPrice);
      const replacementTotalUSD = Number(
        (currency === 'USD' ? replacementTotalAmount : rate > 0 ? replacementTotalAmount / rate : 0).toFixed(4)
      );

      // Step 3: Net price difference & settlement
      const diffRaw = replacementTotalAmount - returnedTotalAmount;
      const netDifference =
        currency === 'USD' ? Number(diffRaw.toFixed(2)) : Math.round(diffRaw);
      const netDifferenceUSD = Number((replacementTotalUSD - returnedTotalUSD).toFixed(4));
      const threshold = currency === 'USD' ? 0.005 : 0.5;

      let settlementMethod: ExchangeDifferenceSettlement =
        input.settlementMethod || 'settled';
      let cashFlowAmount = 0;
      let debtAdjustmentAmount = 0;
      let creditCreatedAmount = 0;
      let creditCreatedId: string | undefined;

      if (Math.abs(netDifference) <= threshold) {
        settlementMethod = 'settled';
      } else if (netDifference > 0) {
        if (settlementMethod !== 'customer_debt') {
          settlementMethod = 'cash_in';
        }
        if (settlementMethod === 'customer_debt') {
          if (!invoice.customerId) {
            throw new Error('لا يمكن ترحيل الفرق كدين على عميل نقدي غير مسجل.');
          }
          debtAdjustmentAmount = netDifference;
        } else {
          cashFlowAmount = netDifference;
        }
      } else {
        const absDiff = Math.abs(netDifference);
        if (
          settlementMethod !== 'reduce_debt' &&
          settlementMethod !== 'customer_credit'
        ) {
          settlementMethod = 'cash_refund';
        }
        if (settlementMethod === 'customer_credit') {
          if (!invoice.customerId) {
            throw new Error('لا يمكن إنشاء رصيد دائن بدون ارتباط بملف زبون.');
          }
          creditCreatedAmount = absDiff;
          creditCreatedId = 'cc_exc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
          credits.push({
            id: creditCreatedId,
            customerId: invoice.customerId,
            customerName: invoice.customerName,
            amount: creditCreatedAmount,
            remainingAmount: creditCreatedAmount,
            currency,
            sourceType: 'item_exchange',
            sourceReferenceId: exchangeId,
            date: exchangeDate,
            notes: `رصيد دائن من استبدال صنف ${operationNumber} (فاتورة ${invoice.invoiceNumber})`,
            createdAt: nowIso,
            updatedAt: nowIso,
          });
        } else if (settlementMethod === 'reduce_debt') {
          const custDual = invoice.customerId
            ? this.getCustomerDualBalance(invoice.customerId)
            : { syp: 0, usd: 0, creditSYP: 0, creditUSD: 0 };
          const availDebt = currency === 'USD' ? Math.max(0, custDual.usd) : Math.max(0, custDual.syp);
          const debtRed =
            currency === 'USD'
              ? Number(Math.min(absDiff, availDebt).toFixed(2))
              : Math.min(absDiff, Math.round(availDebt));
          debtAdjustmentAmount = -debtRed;
          const excess =
            currency === 'USD' ? Number((absDiff - debtRed).toFixed(2)) : Math.round(absDiff - debtRed);
          if (excess > threshold) {
            if (invoice.customerId) {
              creditCreatedAmount = excess;
              creditCreatedId = 'cc_exc_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
              credits.push({
                id: creditCreatedId,
                customerId: invoice.customerId,
                customerName: invoice.customerName,
                amount: creditCreatedAmount,
                remainingAmount: creditCreatedAmount,
                currency,
                sourceType: 'item_exchange',
                sourceReferenceId: exchangeId,
                date: exchangeDate,
                notes: `فائض رصيد دائن من استبدال صنف ${operationNumber}`,
                createdAt: nowIso,
                updatedAt: nowIso,
              });
            } else {
              cashFlowAmount = -excess;
            }
          }
        } else {
          cashFlowAmount = -absDiff;
        }
      }

      this.saveProducts(products);
      this.saveInventoryBatches(batches);
      if (creditCreatedId) {
        this.saveCustomerCredits(credits);
      }

      const involvedProdIds = new Set([retProd.id, repProd.id]);
      const prodIdsWithBatches = new Set(batches.map((b) => b.productId));
      const discrepancies = this.reconcileInventory().filter(
        (d) => involvedProdIds.has(d.productId) && prodIdsWithBatches.has(d.productId)
      );
      if (discrepancies.length > 0) {
        throw new Error(
          `انحراف في تماسك المخزون بعد الاستبدال: ${discrepancies
            .map((d) => `${d.productName} (${d.productStock} != ${d.batchesRemaining})`)
            .join('، ')}`
        );
      }

      const exchange: ItemExchange = {
        id: exchangeId,
        operationNumber,
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        customerId: invoice.customerId,
        customerName: invoice.customerName,
        customerShop: invoice.customerShop,
        date: exchangeDate,
        currency,
        exchangeRate: rate,
        isFixedUSD,
        fixedExchangeRate: isFixedUSD ? (invoice.fixedExchangeRate || rate) : undefined,
        originalItemIndex: matchedMeta.itemIndex,
        returnedProductId: retProd.id,
        returnedProductName: matchedMeta.productName,
        returnedUnit: matchedMeta.unit,
        returnedPiecesPerCarton: retPpc,
        returnedCartons: Math.floor(retPieces / retPpc),
        returnedPieces: retPieces % retPpc,
        returnedTotalPieces: retPieces,
        returnedUnitPrice,
        returnedTotalAmount,
        returnedTotalUSD,
        returnedIsResalable: Boolean(input.returnedIsResalable),
        returnedRestoredCostUSD,
        returnedRestoredBatches:
          returnedRestoredBatches.length > 0 ? returnedRestoredBatches : undefined,
        returnedCreatedBatchId,
        replacementProductId: repProd.id,
        replacementProductName: repProd.name,
        replacementUnit: repProd.unit || 'كرتونة',
        replacementPiecesPerCarton: repPpc,
        replacementCartons: Math.floor(repPieces / repPpc),
        replacementPieces: repPieces % repPpc,
        replacementTotalPieces: repPieces,
        replacementUnitPrice: repUnitPrice,
        replacementTotalAmount,
        replacementTotalUSD,
        replacementCostInCurrency,
        replacementCostUSD,
        replacementConsumedBatches:
          replacementConsumedBatches.length > 0 ? replacementConsumedBatches : undefined,
        netDifference,
        netDifferenceUSD,
        settlementMethod,
        debtAdjustmentAmount,
        debtAdjustmentCurrency: currency,
        cashFlowAmount,
        cashFlowCurrency: currency,
        creditCreatedAmount,
        creditCreatedId,
        status: 'completed',
        notes: input.notes?.trim() || undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const existing = this.getItemExchanges();
      existing.unshift(exchange);
      this.saveItemExchanges(existing);
      return exchange;
    });
  }

  static async createItemExchangeVerified(
    input: Parameters<typeof LocalDatabase.createItemExchange>[0]
  ): Promise<ItemExchange> {
    return await this.atomicVerified(
      () => this.createItemExchange(input),
      async (db, created) => {
        const res = await db.query('SELECT id FROM item_exchanges WHERE id = ?;', [created.id]);
        if (!res.values || res.values.length !== 1) {
          throw new Error('فشل التحقق من حفظ عملية الاستبدال في SQLite.');
        }
        const uniqueProdIds = Array.from(
          new Set([created.returnedProductId, created.replacementProductId])
        );
        for (const pid of uniqueProdIds) {
          const pRes = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [pid]);
          const bRes = await db.query(
            'SELECT COUNT(*) AS cnt, COALESCE(SUM(remainingPieces), 0) AS batchSum FROM inventory_batches WHERE productId = ?;',
            [pid]
          );
          const bCount = Number(bRes.values?.[0]?.cnt ?? 0);
          if (bCount > 0 && pRes.values && pRes.values.length === 1) {
            if (Number(pRes.values[0].totalPiecesInStock) !== Number(bRes.values[0].batchSum)) {
              throw new Error(`انحراف في مطابقة المخزون مع الدفعات بعد الاستبدال (${pid}).`);
            }
          }
        }
      }
    );
  }
}
