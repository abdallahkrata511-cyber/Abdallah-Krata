import {
  Currency,
  SalesInvoicePaymentDistribution,
  SalesPaymentAllocationMode,
} from '../types';

export interface ComputeSalesSplitInput {
  invoiceCurrency: Currency;
  isFixedUSD?: boolean;
  fixedExchangeRate?: number;
  fixedUSDAmount?: number;
  invoiceFinalTotal: number; // الإجمالي النهائي للفاتورة (SYP أو USD؛ وفي حالة المثبتة بالدولار يكون بالليرة)
  previousDebtSYP: number;
  previousDebtUSD: number;
  availableCreditSYP?: number;
  availableCreditUSD?: number;
  receivedAmount: number;
  receivedCurrency: Currency;
  paymentExchangeRate: number;
  paymentMethod: 'cash' | 'transfer';
  mode: SalesPaymentAllocationMode;
  // مبالغ التوزيع المخصص (بعملة كل بند: دولار لدين الدولار، ليرة لدين الليرة، وعملة الفاتورة الفعلية للفاتورة الحالية)
  customToOldUSD?: number;
  customToOldSYP?: number;
  customToCurrentInEffectiveCurrency?: number;
}

export interface ComputedSalesSplitResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  invoiceEffectiveCurrency: Currency;
  invoiceEffectiveTotal: number;
  receivedAmount: number;
  receivedCurrency: Currency;
  paymentExchangeRate: number;
  paymentMethod: 'cash' | 'transfer';
  mode: SalesPaymentAllocationMode;
  // الموزع الفعلي بكل بند
  allocatedToOldUSD: number;
  allocatedToOldUSDInPaymentCurrency: number;
  allocatedToOldSYP: number;
  allocatedToOldSYPInPaymentCurrency: number;
  allocatedToCurrentInEffectiveCurrency: number;
  allocatedToCurrentInInvoiceCurrency: number;
  allocatedToCurrentInPaymentCurrency: number;
  totalAllocatedInPaymentCurrency: number;
  unallocatedInPaymentCurrency: number;
  excessCreditAmount: number;
  excessCreditCurrency: Currency;
  // الرصيد المتوقع بعد الفاتورة والدفعة
  estimatedCreditAppliedInInvoiceCurrency: number;
  remainingCurrentInvoiceInInvoiceCurrency: number;
  remainingCurrentInvoiceInEffectiveCurrency: number;
  finalCustomerDebtUSD: number;
  finalCustomerDebtSYP: number;
  finalCustomerCreditUSD: number;
  finalCustomerCreditSYP: number;
  distribution: SalesInvoicePaymentDistribution;
}

const roundUSD = (n: number): number => Number((n || 0).toFixed(4));
const roundSYP = (n: number): number => Math.round(n || 0);

function toPayCurrency(
  amount: number,
  targetCurrency: Currency,
  payCurrency: Currency,
  rate: number
): number {
  if (amount <= 0) return 0;
  if (targetCurrency === payCurrency) return amount;
  if (payCurrency === 'USD' && targetCurrency === 'SYP') {
    return rate > 0 ? amount / rate : 0;
  }
  return amount * rate;
}

function fromPayCurrency(
  payAmount: number,
  payCurrency: Currency,
  targetCurrency: Currency,
  rate: number
): number {
  if (payAmount <= 0) return 0;
  if (payCurrency === targetCurrency) {
    return targetCurrency === 'USD' ? roundUSD(payAmount) : roundSYP(payAmount);
  }
  if (payCurrency === 'USD' && targetCurrency === 'SYP') {
    return roundSYP(payAmount * rate);
  }
  return roundUSD(rate > 0 ? payAmount / rate : 0);
}

/**
 * حساب والتحقق من توزيع الدفعة المستلمة عند إنشاء أو تعديل فاتورة المبيعات
 * يدعم العملات المتعددة، الفاتورة المثبتة بالدولار، وسداد الديون القديمة + الفاتورة الحالية معاً.
 */
export function computeSalesInvoicePaymentSplit(
  input: ComputeSalesSplitInput
): ComputedSalesSplitResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const rate =
    Number.isFinite(input.paymentExchangeRate) && input.paymentExchangeRate > 0
      ? input.paymentExchangeRate
      : 15000;
  if (!Number.isFinite(input.paymentExchangeRate) || input.paymentExchangeRate <= 0) {
    errors.push('سعر الصرف للدفعة يجب أن يكون أكبر من صفر.');
  }

  const receivedAmount = Math.max(0, Number(input.receivedAmount) || 0);
  const receivedCurrency = input.receivedCurrency;
  const paymentMethod: 'cash' | 'transfer' = input.paymentMethod === 'transfer' ? 'transfer' : 'cash';

  const isFixedUSD = Boolean(input.isFixedUSD);
  const fixedFx =
    input.fixedExchangeRate && input.fixedExchangeRate > 0 ? input.fixedExchangeRate : rate;

  const invoiceEffectiveCurrency: Currency = isFixedUSD ? 'USD' : input.invoiceCurrency;
  const invoiceEffectiveTotal = isFixedUSD
    ? Math.max(
        0,
        roundUSD(
          input.fixedUSDAmount !== undefined
            ? input.fixedUSDAmount
            : fixedFx > 0
            ? input.invoiceFinalTotal / fixedFx
            : 0
        )
      )
    : invoiceEffectiveCurrency === 'USD'
    ? Math.max(0, roundUSD(input.invoiceFinalTotal))
    : Math.max(0, roundSYP(input.invoiceFinalTotal));

  const prevUSD = Math.max(0, roundUSD(input.previousDebtUSD || 0));
  const prevSYP = Math.max(0, roundSYP(input.previousDebtSYP || 0));
  const availCreditSYP = Math.max(0, roundSYP(input.availableCreditSYP || 0));
  const availCreditUSD = Math.max(0, roundUSD(input.availableCreditUSD || 0));

  const payEps = receivedCurrency === 'USD' ? 0.002 : 10;

  let toOldUSD = 0;
  let toOldUSDInPay = 0;
  let toOldSYP = 0;
  let toOldSYPInPay = 0;
  let toCurrEff = 0;
  let toCurrInPay = 0;

  if (receivedAmount > 0) {
    let remPay = receivedAmount;

    if (input.mode === 'current_invoice') {
      const capInPay = toPayCurrency(invoiceEffectiveTotal, invoiceEffectiveCurrency, receivedCurrency, rate);
      toCurrInPay = Math.min(remPay, capInPay);
      toCurrEff = fromPayCurrency(toCurrInPay, receivedCurrency, invoiceEffectiveCurrency, rate);
      if (toCurrEff > invoiceEffectiveTotal) toCurrEff = invoiceEffectiveTotal;
      if (Math.abs(toCurrEff - invoiceEffectiveTotal) <= (invoiceEffectiveCurrency === 'USD' ? 0.001 : 2)) {
        toCurrEff = invoiceEffectiveTotal;
        toCurrInPay = Math.min(remPay, capInPay);
      }
      remPay = Math.max(0, remPay - toCurrInPay);
    } else if (input.mode === 'old_debt_then_current') {
      // الأولوية لديون العميل القديمة (تبدأ بعملة الدفع ثم العملة الأخرى)، ثم المتبقي للفاتورة الحالية
      const order: Currency[] = receivedCurrency === 'USD' ? ['USD', 'SYP'] : ['SYP', 'USD'];
      for (const bucket of order) {
        if (remPay <= payEps) break;
        if (bucket === 'USD' && prevUSD > 0) {
          const needPay = toPayCurrency(prevUSD, 'USD', receivedCurrency, rate);
          const takePay = Math.min(remPay, needPay);
          toOldUSDInPay = takePay;
          toOldUSD =
            Math.abs(takePay - needPay) <= payEps
              ? prevUSD
              : Math.min(prevUSD, fromPayCurrency(takePay, receivedCurrency, 'USD', rate));
          remPay = Math.max(0, remPay - takePay);
        } else if (bucket === 'SYP' && prevSYP > 0) {
          const needPay = toPayCurrency(prevSYP, 'SYP', receivedCurrency, rate);
          const takePay = Math.min(remPay, needPay);
          toOldSYPInPay = takePay;
          toOldSYP =
            Math.abs(takePay - needPay) <= payEps
              ? prevSYP
              : Math.min(prevSYP, fromPayCurrency(takePay, receivedCurrency, 'SYP', rate));
          remPay = Math.max(0, remPay - takePay);
        }
      }
      if (remPay > payEps && invoiceEffectiveTotal > 0) {
        const capInPay = toPayCurrency(invoiceEffectiveTotal, invoiceEffectiveCurrency, receivedCurrency, rate);
        toCurrInPay = Math.min(remPay, capInPay);
        toCurrEff =
          Math.abs(toCurrInPay - capInPay) <= payEps
            ? invoiceEffectiveTotal
            : Math.min(invoiceEffectiveTotal, fromPayCurrency(toCurrInPay, receivedCurrency, invoiceEffectiveCurrency, rate));
        remPay = Math.max(0, remPay - toCurrInPay);
      }
    } else if (input.mode === 'current_then_old_debt') {
      // الفاتورة الحالية أولاً، ثم الفائض يسدد الديون القديمة (تبدأ بعملة الدفع ثم العملة الأخرى)
      if (invoiceEffectiveTotal > 0) {
        const capInPay = toPayCurrency(invoiceEffectiveTotal, invoiceEffectiveCurrency, receivedCurrency, rate);
        toCurrInPay = Math.min(remPay, capInPay);
        toCurrEff =
          Math.abs(toCurrInPay - capInPay) <= payEps
            ? invoiceEffectiveTotal
            : Math.min(invoiceEffectiveTotal, fromPayCurrency(toCurrInPay, receivedCurrency, invoiceEffectiveCurrency, rate));
        remPay = Math.max(0, remPay - toCurrInPay);
      }
      const order: Currency[] = receivedCurrency === 'USD' ? ['USD', 'SYP'] : ['SYP', 'USD'];
      for (const bucket of order) {
        if (remPay <= payEps) break;
        if (bucket === 'USD' && prevUSD > 0) {
          const needPay = toPayCurrency(prevUSD, 'USD', receivedCurrency, rate);
          const takePay = Math.min(remPay, needPay);
          toOldUSDInPay = takePay;
          toOldUSD =
            Math.abs(takePay - needPay) <= payEps
              ? prevUSD
              : Math.min(prevUSD, fromPayCurrency(takePay, receivedCurrency, 'USD', rate));
          remPay = Math.max(0, remPay - takePay);
        } else if (bucket === 'SYP' && prevSYP > 0) {
          const needPay = toPayCurrency(prevSYP, 'SYP', receivedCurrency, rate);
          const takePay = Math.min(remPay, needPay);
          toOldSYPInPay = takePay;
          toOldSYP =
            Math.abs(takePay - needPay) <= payEps
              ? prevSYP
              : Math.min(prevSYP, fromPayCurrency(takePay, receivedCurrency, 'SYP', rate));
          remPay = Math.max(0, remPay - takePay);
        }
      }
    } else {
      // custom_split: إدخال مخصص للأجزاء الثلاثة
      toOldUSD = Math.max(0, roundUSD(input.customToOldUSD || 0));
      toOldSYP = Math.max(0, roundSYP(input.customToOldSYP || 0));
      toCurrEff =
        invoiceEffectiveCurrency === 'USD'
          ? Math.max(0, roundUSD(input.customToCurrentInEffectiveCurrency || 0))
          : Math.max(0, roundSYP(input.customToCurrentInEffectiveCurrency || 0));

      if (toOldUSD > prevUSD + 0.001) {
        errors.push(
          `المبلغ المخصص لدين الدولار السابق (${toOldUSD.toLocaleString('en-US')} $) أكبر من الدين السابق المتاح (${prevUSD.toLocaleString('en-US')} $).`
        );
      }
      if (toOldSYP > prevSYP + 1) {
        errors.push(
          `المبلغ المخصص لدين الليرة السابق (${toOldSYP.toLocaleString('en-US')} ل.س) أكبر من الدين السابق المتاح (${prevSYP.toLocaleString('en-US')} ل.س).`
        );
      }
      if (
        toCurrEff >
        invoiceEffectiveTotal + (invoiceEffectiveCurrency === 'USD' ? 0.001 : 1)
      ) {
        errors.push(
          `المبلغ المخصص للفاتورة الحالية يتجاوز صافي الفاتورة (${invoiceEffectiveTotal.toLocaleString('en-US')} ${invoiceEffectiveCurrency === 'USD' ? '$' : 'ل.س'}).`
        );
      }

      toOldUSDInPay = toPayCurrency(toOldUSD, 'USD', receivedCurrency, rate);
      toOldSYPInPay = toPayCurrency(toOldSYP, 'SYP', receivedCurrency, rate);
      toCurrInPay = toPayCurrency(toCurrEff, invoiceEffectiveCurrency, receivedCurrency, rate);
    }
  }

  const totalAllocatedInPay =
    receivedCurrency === 'USD'
      ? roundUSD(toOldUSDInPay + toOldSYPInPay + toCurrInPay)
      : roundSYP(toOldUSDInPay + toOldSYPInPay + toCurrInPay);

  if (totalAllocatedInPay > receivedAmount + payEps) {
    errors.push(
      `مجموع التوزيع (${totalAllocatedInPay.toLocaleString('en-US')} ${receivedCurrency === 'USD' ? '$' : 'ل.س'}) يتجاوز المبلغ المستلم (${receivedAmount.toLocaleString('en-US')} ${receivedCurrency === 'USD' ? '$' : 'ل.س'}).`
    );
  }

  const rawUnallocated = Math.max(0, receivedAmount - totalAllocatedInPay);
  const dustLimit = receivedCurrency === 'USD' ? 0.0005 : 1;
  const unallocatedInPay = rawUnallocated > dustLimit
    ? receivedCurrency === 'USD'
      ? roundUSD(rawUnallocated)
      : roundSYP(rawUnallocated)
    : 0;

  const excessCreditAmount = unallocatedInPay;
  const excessCreditCurrency = receivedCurrency;

  if (excessCreditAmount > 0) {
    warnings.push(
      `يوجد فائض نقدي بمقدار (${excessCreditAmount.toLocaleString('en-US')} ${excessCreditCurrency === 'USD' ? '$' : 'ل.س'}) غير مخصص لدين حالي؛ سيُحفظ كرصيد دائن للعميل.`
    );
  }

  // تحويل المخصص للفاتورة الحالية إلى عملة سجل الفاتورة (inv.paidAmount)
  let allocatedToCurrentInInvoiceCurrency = 0;
  if (toCurrEff > 0) {
    if (isFixedUSD) {
      allocatedToCurrentInInvoiceCurrency =
        Math.abs(toCurrEff - invoiceEffectiveTotal) <= 0.0005
          ? roundSYP(input.invoiceFinalTotal)
          : Math.min(roundSYP(input.invoiceFinalTotal), roundSYP(toCurrEff * fixedFx));
    } else if (input.invoiceCurrency === 'USD') {
      allocatedToCurrentInInvoiceCurrency = Math.min(
        roundUSD(input.invoiceFinalTotal),
        roundUSD(toCurrEff)
      );
    } else {
      allocatedToCurrentInInvoiceCurrency = Math.min(
        roundSYP(input.invoiceFinalTotal),
        roundSYP(toCurrEff)
      );
    }
  }

  const unpaidInvoiceBeforeCredit = Math.max(
    0,
    input.invoiceFinalTotal - allocatedToCurrentInInvoiceCurrency
  );
  const matchingAvailableCredit =
    input.invoiceCurrency === 'USD' ? availCreditUSD : availCreditSYP;
  const estimatedCreditAppliedInInvoiceCurrency =
    unpaidInvoiceBeforeCredit > 0 && matchingAvailableCredit > 0
      ? input.invoiceCurrency === 'USD'
        ? roundUSD(Math.min(unpaidInvoiceBeforeCredit, matchingAvailableCredit))
        : roundSYP(Math.min(unpaidInvoiceBeforeCredit, matchingAvailableCredit))
      : 0;

  const remainingCurrentInvoiceInInvoiceCurrency = Math.max(
    0,
    input.invoiceCurrency === 'USD'
      ? roundUSD(unpaidInvoiceBeforeCredit - estimatedCreditAppliedInInvoiceCurrency)
      : roundSYP(unpaidInvoiceBeforeCredit - estimatedCreditAppliedInInvoiceCurrency)
  );

  const remainingCurrentInvoiceInEffectiveCurrency = isFixedUSD
    ? Math.max(
        0,
        roundUSD(
          invoiceEffectiveTotal -
            (fixedFx > 0
              ? (allocatedToCurrentInInvoiceCurrency + estimatedCreditAppliedInInvoiceCurrency) / fixedFx
              : 0)
        )
      )
    : remainingCurrentInvoiceInInvoiceCurrency;

  const addedDebtUSD =
    invoiceEffectiveCurrency === 'USD' ? remainingCurrentInvoiceInEffectiveCurrency : 0;
  const addedDebtSYP =
    invoiceEffectiveCurrency === 'SYP' ? remainingCurrentInvoiceInInvoiceCurrency : 0;

  const finalCustomerDebtUSD = Math.max(0, roundUSD(prevUSD - toOldUSD + addedDebtUSD));
  const finalCustomerDebtSYP = Math.max(0, roundSYP(prevSYP - toOldSYP + addedDebtSYP));

  const finalCustomerCreditUSD = roundUSD(
    Math.max(
      0,
      availCreditUSD -
        (input.invoiceCurrency === 'USD' ? estimatedCreditAppliedInInvoiceCurrency : 0) +
        (excessCreditCurrency === 'USD' ? excessCreditAmount : 0)
    )
  );
  const finalCustomerCreditSYP = roundSYP(
    Math.max(
      0,
      availCreditSYP -
        (input.invoiceCurrency === 'SYP' ? estimatedCreditAppliedInInvoiceCurrency : 0) +
        (excessCreditCurrency === 'SYP' ? excessCreditAmount : 0)
    )
  );

  const distribution: SalesInvoicePaymentDistribution = {
    mode: input.mode,
    receivedAmount,
    receivedCurrency,
    paymentExchangeRate: rate,
    paymentMethod,
    allocatedToCurrentInvoiceInInvoiceCurrency: allocatedToCurrentInInvoiceCurrency,
    allocatedToCurrentInvoiceInPaymentCurrency:
      receivedCurrency === 'USD' ? roundUSD(toCurrInPay) : roundSYP(toCurrInPay),
    allocatedToOldUSD: roundUSD(toOldUSD),
    allocatedToOldUSDInPaymentCurrency:
      receivedCurrency === 'USD' ? roundUSD(toOldUSDInPay) : roundSYP(toOldUSDInPay),
    allocatedToOldSYP: roundSYP(toOldSYP),
    allocatedToOldSYPInPaymentCurrency:
      receivedCurrency === 'USD' ? roundUSD(toOldSYPInPay) : roundSYP(toOldSYPInPay),
    excessCreditAmount,
    excessCreditCurrency,
  };

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    invoiceEffectiveCurrency,
    invoiceEffectiveTotal,
    receivedAmount,
    receivedCurrency,
    paymentExchangeRate: rate,
    paymentMethod,
    mode: input.mode,
    allocatedToOldUSD: distribution.allocatedToOldUSD,
    allocatedToOldUSDInPaymentCurrency: distribution.allocatedToOldUSDInPaymentCurrency,
    allocatedToOldSYP: distribution.allocatedToOldSYP,
    allocatedToOldSYPInPaymentCurrency: distribution.allocatedToOldSYPInPaymentCurrency,
    allocatedToCurrentInEffectiveCurrency: toCurrEff,
    allocatedToCurrentInInvoiceCurrency: distribution.allocatedToCurrentInvoiceInInvoiceCurrency,
    allocatedToCurrentInPaymentCurrency: distribution.allocatedToCurrentInvoiceInPaymentCurrency,
    totalAllocatedInPaymentCurrency: totalAllocatedInPay,
    unallocatedInPaymentCurrency: unallocatedInPay,
    excessCreditAmount,
    excessCreditCurrency,
    estimatedCreditAppliedInInvoiceCurrency,
    remainingCurrentInvoiceInInvoiceCurrency,
    remainingCurrentInvoiceInEffectiveCurrency,
    finalCustomerDebtUSD,
    finalCustomerDebtSYP,
    finalCustomerCreditUSD,
    finalCustomerCreditSYP,
    distribution,
  };
}
