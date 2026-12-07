import { AppSettings, Currency, Invoice } from '../types';

export interface InvoiceDisplaySummary {
  currency: Currency;
  currencySymbol: '$' | 'ل.س';
  isFixedUSD: boolean;
  fixedUSDAmount: number;
  neverPrintExchangeRate: boolean;
  subtotal: number;
  discount: number;
  showDiscount: boolean;
  currentInvoiceTotal: number;
  paymentMethod: 'cash' | 'transfer';
  paymentMethodLabel: 'نقداً' | 'حوالة';
  hasDualPreviousBalance: boolean;
  previousBalanceSYP: number;
  previousBalanceUSD: number;
  previousCreditSYP: number;
  previousCreditUSD: number;
  legacyPreviousBalance: number;
  receivedAmount: number;
  receivedCurrency: Currency;
  receivedCurrencySymbol: '$' | 'ل.س';
  hasSplitPayment: boolean;
  hasCrossCurrencyPayment: boolean;
  allocatedToCurrentInInvoiceCurrency: number;
  allocatedToOldUSD: number;
  allocatedToOldSYP: number;
  excessCreditAmount: number;
  excessCreditCurrency: Currency;
  excessCreditCurrencySymbol: '$' | 'ل.س';
  creditApplied: number;
  remainingCurrentInvoice: number;
  remainingCurrentInvoiceEffectiveUSD: number;
  finalCustomerDebtSYP: number;
  finalCustomerDebtUSD: number;
  legacyFinalCustomerBalance: number;
  finalCustomerCreditSYP: number;
  finalCustomerCreditUSD: number;
  isSettledInFull: boolean;
}

const roundUSD = (n: number): number => Number((n || 0).toFixed(4));
const roundSYP = (n: number): number => Math.round(n || 0);

/**
 * مصدر الحقيقة الموحد لملخص الفاتورة:
 * يُستخدم في المعاينة الحرارية (ThermalReceipt)، نسخ النص، التصدير PDF، والطباعة النقطية Android ESC/POS
 * لضمان تطابق 100% بين الشاشة والفاتورة المطبوعة في كل السيناريوهات دون خلط الدين القديم بإجمالي الفاتورة الحالية.
 */
export function computeInvoiceDisplaySummary(
  invoice: Invoice,
  settings?: Pick<AppSettings, 'exchangeRate'>
): InvoiceDisplaySummary {
  const currency: Currency = invoice.currency === 'USD' ? 'USD' : 'SYP';
  const currencySymbol: '$' | 'ل.س' = currency === 'USD' ? '$' : 'ل.س';
  const isFixedUSD = Boolean(invoice.isFixedUSD);
  const fallbackRate = settings?.exchangeRate || invoice.exchangeRate || 15000;
  const fixedFx = invoice.fixedExchangeRate || invoice.exchangeRate || fallbackRate;

  const discount = Math.max(
    0,
    currency === 'USD' ? roundUSD(invoice.discount || 0) : roundSYP(invoice.discount || 0)
  );
  const currentInvoiceTotal = Math.max(
    0,
    currency === 'USD' ? roundUSD(invoice.finalTotal || 0) : roundSYP(invoice.finalTotal || 0)
  );
  const rawSubtotal =
    invoice.subtotal !== undefined && invoice.subtotal !== null
      ? Number(invoice.subtotal)
      : currentInvoiceTotal + discount;
  const subtotal = Math.max(
    currentInvoiceTotal,
    currency === 'USD' ? roundUSD(rawSubtotal) : roundSYP(rawSubtotal)
  );
  const showDiscount = discount > (currency === 'USD' ? 0.0001 : 0.5);

  const fixedUSDAmount = isFixedUSD
    ? Number(
        (
          invoice.fixedUSDAmount ??
          (currency === 'USD'
            ? currentInvoiceTotal
            : fixedFx > 0
            ? currentInvoiceTotal / fixedFx
            : 0)
        ).toFixed(2)
      )
    : 0;

  const dist = invoice.paymentDistribution;
  const paymentMethod: 'cash' | 'transfer' =
    (invoice.paymentMethod || dist?.paymentMethod) === 'transfer' ? 'transfer' : 'cash';
  const paymentMethodLabel = paymentMethod === 'transfer' ? 'حوالة' : 'نقداً';

  const creditApplied = Math.max(
    0,
    currency === 'USD'
      ? roundUSD(invoice.creditApplied || invoice.creditUsed || 0)
      : roundSYP(invoice.creditApplied || invoice.creditUsed || 0)
  );

  const allocatedToCurrentInInvoiceCurrency = dist
    ? Math.max(
        0,
        currency === 'USD'
          ? roundUSD(dist.allocatedToCurrentInvoiceInInvoiceCurrency || 0)
          : roundSYP(dist.allocatedToCurrentInvoiceInInvoiceCurrency || 0)
      )
    : Math.max(
        0,
        currency === 'USD'
          ? roundUSD((invoice.paidAmount || 0) - creditApplied)
          : roundSYP((invoice.paidAmount || 0) - creditApplied)
      );

  const receivedCurrency: Currency = dist
    ? dist.receivedCurrency
    : invoice.paidOriginalCurrency || currency;
  const receivedCurrencySymbol: '$' | 'ل.س' = receivedCurrency === 'USD' ? '$' : 'ل.س';

  const receivedAmount = dist
    ? Math.max(0, Number(dist.receivedAmount || 0))
    : invoice.paidOriginalAmount !== undefined && invoice.paidOriginalAmount !== null
    ? Math.max(0, Number(invoice.paidOriginalAmount || 0))
    : allocatedToCurrentInInvoiceCurrency;

  const allocatedToOldUSD = Math.max(0, roundUSD(dist?.allocatedToOldUSD || 0));
  const allocatedToOldSYP = Math.max(0, roundSYP(dist?.allocatedToOldSYP || 0));
  const excessCreditAmount = Math.max(0, Number(dist?.excessCreditAmount || 0));
  const excessCreditCurrency: Currency = dist?.excessCreditCurrency || receivedCurrency;
  const excessCreditCurrencySymbol: '$' | 'ل.س' = excessCreditCurrency === 'USD' ? '$' : 'ل.س';

  const hasSplitPayment = Boolean(
    dist &&
      (allocatedToOldUSD > 0.0001 ||
        allocatedToOldSYP > 0.5 ||
        excessCreditAmount > 0.0001 ||
        (receivedAmount > 0 && receivedCurrency !== currency))
  );

  const hasCrossCurrencyPayment = Boolean(
    !hasSplitPayment &&
      invoice.paidOriginalCurrency &&
      invoice.paidOriginalCurrency !== currency &&
      (invoice.paidOriginalAmount || 0) > 0
  );

  const computedRemainingCurrent = Math.max(
    0,
    currentInvoiceTotal - allocatedToCurrentInInvoiceCurrency - creditApplied
  );
  const rawRemainingCurrent =
    invoice.remainingDebt !== undefined && invoice.remainingDebt !== null
      ? Math.max(0, Number(invoice.remainingDebt))
      : computedRemainingCurrent;
  const remainingCurrentInvoice =
    currency === 'USD' ? roundUSD(rawRemainingCurrent) : roundSYP(rawRemainingCurrent);

  const remainingCurrentInvoiceEffectiveUSD = isFixedUSD
    ? fixedFx > 0
      ? Math.max(
          0,
          roundUSD(
            fixedUSDAmount -
              (allocatedToCurrentInInvoiceCurrency + creditApplied) / fixedFx
          )
        )
      : 0
    : currency === 'USD'
    ? remainingCurrentInvoice
    : 0;

  const hasDualPreviousBalance =
    invoice.previousCustomerBalanceSYP !== undefined ||
    invoice.previousCustomerBalanceUSD !== undefined;

  const previousBalanceSYP = Math.max(0, roundSYP(invoice.previousCustomerBalanceSYP || 0));
  const previousBalanceUSD = Math.max(0, roundUSD(invoice.previousCustomerBalanceUSD || 0));
  const previousCreditSYP = Math.max(0, roundSYP(invoice.previousCustomerCreditSYP || 0));
  const previousCreditUSD = Math.max(0, roundUSD(invoice.previousCustomerCreditUSD || 0));
  const legacyPreviousBalance = Math.max(0, Number(invoice.previousCustomerBalance || 0));

  const deltaUSD =
    isFixedUSD || currency === 'USD'
      ? isFixedUSD
        ? remainingCurrentInvoiceEffectiveUSD
        : remainingCurrentInvoice
      : 0;
  const deltaSYP = !isFixedUSD && currency === 'SYP' ? remainingCurrentInvoice : 0;

  const finalCustomerDebtSYP = Math.max(
    0,
    roundSYP(previousBalanceSYP - allocatedToOldSYP + deltaSYP)
  );
  const finalCustomerDebtUSD = Math.max(
    0,
    roundUSD(previousBalanceUSD - allocatedToOldUSD + deltaUSD)
  );

  const legacyFinalCustomerBalance = Math.max(
    0,
    currency === 'USD'
      ? roundUSD(legacyPreviousBalance + remainingCurrentInvoice)
      : roundSYP(legacyPreviousBalance + remainingCurrentInvoice)
  );

  const finalCustomerCreditSYP = Math.max(
    0,
    roundSYP(
      previousCreditSYP -
        (currency === 'SYP' ? creditApplied : 0) +
        (excessCreditCurrency === 'SYP' ? excessCreditAmount : 0)
    )
  );
  const finalCustomerCreditUSD = Math.max(
    0,
    roundUSD(
      previousCreditUSD -
        (currency === 'USD' ? creditApplied : 0) +
        (excessCreditCurrency === 'USD' ? excessCreditAmount : 0)
    )
  );

  const isSettledInFull = hasDualPreviousBalance
    ? finalCustomerDebtSYP <= 0.5 && finalCustomerDebtUSD <= 0.005
    : legacyFinalCustomerBalance <= (currency === 'USD' ? 0.005 : 0.5);

  return {
    currency,
    currencySymbol,
    isFixedUSD,
    fixedUSDAmount,
    neverPrintExchangeRate: isFixedUSD,
    subtotal,
    discount,
    showDiscount,
    currentInvoiceTotal,
    paymentMethod,
    paymentMethodLabel,
    hasDualPreviousBalance,
    previousBalanceSYP,
    previousBalanceUSD,
    previousCreditSYP,
    previousCreditUSD,
    legacyPreviousBalance,
    receivedAmount,
    receivedCurrency,
    receivedCurrencySymbol,
    hasSplitPayment,
    hasCrossCurrencyPayment,
    allocatedToCurrentInInvoiceCurrency,
    allocatedToOldUSD,
    allocatedToOldSYP,
    excessCreditAmount,
    excessCreditCurrency,
    excessCreditCurrencySymbol,
    creditApplied,
    remainingCurrentInvoice,
    remainingCurrentInvoiceEffectiveUSD,
    finalCustomerDebtSYP,
    finalCustomerDebtUSD,
    legacyFinalCustomerBalance,
    finalCustomerCreditSYP,
    finalCustomerCreditUSD,
    isSettledInFull,
  };
}
