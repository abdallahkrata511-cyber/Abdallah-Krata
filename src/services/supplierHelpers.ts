import { PurchaseInvoice, PurchaseReturn, Supplier, SupplierTransaction } from '../types';

/**
 * Resolves independent SYP & USD opening balances for any supplier record
 * without merging currencies or converting using any exchange rate.
 */
export function resolveSupplierOpeningBalances(supplier: Supplier): { syp: number; usd: number } {
  const syp =
    supplier.openingBalanceSYP !== undefined
      ? Number(supplier.openingBalanceSYP || 0)
      : supplier.initialDebtSYP !== undefined
      ? Number(supplier.initialDebtSYP || 0)
      : supplier.currency === 'USD'
      ? 0
      : Number(supplier.initialDebt || 0);

  const usd =
    supplier.openingBalanceUSD !== undefined
      ? Number(supplier.openingBalanceUSD || 0)
      : supplier.initialDebtUSD !== undefined
      ? Number(supplier.initialDebtUSD || 0)
      : supplier.currency === 'USD'
      ? Number(supplier.initialDebt || 0)
      : 0;

  return { syp, usd };
}

/**
 * Non-destructively enriches a supplier record with explicit dual-currency
 * openingBalanceSYP / openingBalanceUSD fields and address compatibility.
 * Never alters existing IDs, historical values, or deletes any data.
 */
export function normalizeSupplierRecord(supplier: Supplier): Supplier {
  const { syp, usd } = resolveSupplierOpeningBalances(supplier);
  return {
    ...supplier,
    company: supplier.company ?? '',
    phone: supplier.phone ?? '',
    address: supplier.address ?? '',
    openingBalanceSYP: syp,
    openingBalanceUSD: usd,
    initialDebtSYP: syp,
    initialDebtUSD: usd,
  };
}

/**
 * Pure dual-currency supplier balance calculation.
 * Keeps SYP and USD strictly independent.
 */
export function calculateSupplierDualBalances(
  supplier: Supplier,
  purchaseInvoices: PurchaseInvoice[],
  supplierTransactions: SupplierTransaction[],
  purchaseReturns: PurchaseReturn[] = []
): { syp: number; usd: number } {
  const opening = resolveSupplierOpeningBalances(supplier);
  let syp = opening.syp;
  let usd = opening.usd;

  for (const pur of purchaseInvoices) {
    if (pur.supplierId !== supplier.id) continue;
    const hasIndependentSYP =
      pur.remainingDebtSYP !== undefined || pur.supplierCreditSYP !== undefined;
    const hasUSD =
      pur.remainingDebtUSD !== undefined || pur.supplierCreditUSD !== undefined;

    if (hasIndependentSYP || hasUSD) {
      if (hasIndependentSYP) {
        syp += pur.remainingDebtSYP || 0;
        syp -= pur.supplierCreditSYP || 0;
      }
      if (hasUSD) {
        usd += pur.remainingDebtUSD || 0;
        usd -= pur.supplierCreditUSD || 0;
      }
    } else {
      const remaining =
        pur.remainingDebt !== undefined
          ? pur.remainingDebt
          : Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
      if (pur.currency === 'USD') {
        usd += remaining;
      } else {
        syp += remaining;
      }
    }
  }

  for (const t of supplierTransactions) {
    if (t.supplierId !== supplier.id) continue;
    if (t.type === 'currency_settlement' && t.settlementDetails) {
      const { fromCurrency, toCurrency, fromAmount, toAmount } = t.settlementDetails;
      if (fromCurrency === 'SYP') syp -= fromAmount;
      else if (fromCurrency === 'USD') usd -= fromAmount;

      if (toCurrency === 'SYP') syp += toAmount;
      else if (toCurrency === 'USD') usd += toAmount;
      continue;
    }

    const sign = t.type === 'purchase' ? 1 : -1;
    if (t.currency === 'USD') {
      usd += sign * t.amount;
    } else {
      syp += sign * t.amount;
    }
  }

  // Purchase returns (reduce_debt or credit lower net payable or create supplier advance < 0)
  for (const pr of purchaseReturns) {
    if (pr.supplierId !== supplier.id || pr.status === 'cancelled') continue;
    if (pr.settlementMethod === 'reduce_debt') {
      syp -= pr.debtReductionSYP || 0;
      usd -= pr.debtReductionUSD || 0;
    } else if (pr.settlementMethod === 'credit') {
      syp -= pr.supplierCreditSYP || 0;
      usd -= pr.supplierCreditUSD || 0;
    }
  }

  return { syp, usd };
}
