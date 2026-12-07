import { DebtStatus, OtherDebt, PersonalDebt } from '../types';

export interface DualDebtAmounts {
  amountSYP: number;
  amountUSD: number;
  paidSYP: number;
  paidUSD: number;
  remainingSYP: number;
  remainingUSD: number;
}

export function computeDualDebtStatus(
  remainingSYP: number,
  remainingUSD: number,
  paidSYP: number,
  paidUSD: number,
  amountSYP: number,
  amountUSD: number
): DebtStatus {
  const isSettled = remainingSYP <= 0.01 && remainingUSD <= 0.0001;
  if (isSettled) return 'settled';

  const hasPartial =
    paidSYP > 0.01 ||
    paidUSD > 0.0001 ||
    (amountSYP > 0 && remainingSYP < amountSYP) ||
    (amountUSD > 0 && remainingUSD < amountUSD);

  return hasPartial ? 'partially_paid' : 'active';
}

/**
 * Resolves independent SYP and USD balances for an OtherDebt record
 * without merging currencies or converting via exchange rate.
 */
export function resolveOtherDebtAmounts(debt: Partial<OtherDebt>): DualDebtAmounts {
  const hasExplicitDual = debt.amountSYP !== undefined || debt.amountUSD !== undefined;

  const amountSYP = hasExplicitDual
    ? Math.max(0, Math.round(Number(debt.amountSYP || 0)))
    : debt.currency === 'USD'
    ? 0
    : Math.max(0, Math.round(Number(debt.amount || 0)));

  const amountUSD = hasExplicitDual
    ? Math.max(0, Number(Number(debt.amountUSD || 0).toFixed(4)))
    : debt.currency === 'USD'
    ? Math.max(0, Number(Number(debt.amount || 0).toFixed(4)))
    : 0;

  const hasExplicitPaidDual = debt.paidSYP !== undefined || debt.paidUSD !== undefined;

  let paidSYP = hasExplicitPaidDual
    ? Math.max(0, Math.round(Number(debt.paidSYP || 0)))
    : debt.currency === 'USD'
    ? 0
    : Math.max(0, Math.round(Number(debt.paidAmount || 0)));

  let paidUSD = hasExplicitPaidDual
    ? Math.max(0, Number(Number(debt.paidUSD || 0).toFixed(4)))
    : debt.currency === 'USD'
    ? Math.max(0, Number(Number(debt.paidAmount || 0).toFixed(4)))
    : 0;

  const hasExplicitRemainingDual = debt.remainingSYP !== undefined || debt.remainingUSD !== undefined;

  let remainingSYP = hasExplicitRemainingDual
    ? Math.max(0, Math.round(Number(debt.remainingSYP || 0)))
    : !hasExplicitDual && debt.currency !== 'USD' && debt.remainingAmount !== undefined
    ? Math.max(0, Math.round(Number(debt.remainingAmount)))
    : Math.max(0, Math.round(amountSYP - paidSYP));

  let remainingUSD = hasExplicitRemainingDual
    ? Math.max(0, Number(Number(debt.remainingUSD || 0).toFixed(4)))
    : !hasExplicitDual && debt.currency === 'USD' && debt.remainingAmount !== undefined
    ? Math.max(0, Number(Number(debt.remainingAmount).toFixed(4)))
    : Math.max(0, Number((amountUSD - paidUSD).toFixed(4)));

  // Legacy settled override if neither paid nor remaining was tracked cleanly
  if (debt.status === 'settled' && !hasExplicitRemainingDual && debt.remainingAmount === undefined) {
    remainingSYP = 0;
    remainingUSD = 0;
    if (paidSYP === 0 && amountSYP > 0) paidSYP = amountSYP;
    if (paidUSD === 0 && amountUSD > 0) paidUSD = amountUSD;
  }

  return {
    amountSYP,
    amountUSD,
    paidSYP,
    paidUSD,
    remainingSYP,
    remainingUSD,
  };
}

/**
 * Non-destructively enriches an OtherDebt record with independent dual-currency fields
 * while preserving legacy single-currency compatibility fields.
 */
export function normalizeOtherDebtRecord(debt: OtherDebt): OtherDebt {
  const { amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD } =
    resolveOtherDebtAmounts(debt);

  const primaryCurrency =
    amountUSD > 0 && amountSYP === 0
      ? 'USD'
      : amountSYP > 0 && amountUSD === 0
      ? 'SYP'
      : debt.currency || (amountUSD > 0 ? 'USD' : 'SYP');

  const compatAmount = primaryCurrency === 'USD' ? amountUSD : amountSYP;
  const compatPaid = primaryCurrency === 'USD' ? paidUSD : paidSYP;
  const compatRemaining = primaryCurrency === 'USD' ? remainingUSD : remainingSYP;

  const status = computeDualDebtStatus(
    remainingSYP,
    remainingUSD,
    paidSYP,
    paidUSD,
    amountSYP,
    amountUSD
  );

  const isOpeningBalance = Boolean(
    debt.isOpeningBalance ||
      debt.entryMode === 'opening_balance' ||
      debt.source === 'opening_balance' ||
      debt.destination === 'opening_balance'
  );

  const usesCash =
    !isOpeningBalance &&
    (debt.type === 'receivable'
      ? debt.source === 'business_cash'
      : debt.destination === 'business_cash');

  const entryMode =
    debt.entryMode ||
    (isOpeningBalance
      ? 'opening_balance'
      : usesCash
      ? 'business_cash'
      : 'non_cash_project');

  const isBusiness = isOpeningBalance
    ? true
    : debt.isBusiness !== undefined
    ? debt.isBusiness
    : true;

  return {
    ...debt,
    amountSYP,
    amountUSD,
    paidSYP,
    paidUSD,
    remainingSYP,
    remainingUSD,
    currency: primaryCurrency,
    amount: compatAmount,
    paidAmount: compatPaid,
    remainingAmount: compatRemaining,
    isBusiness,
    isOpeningBalance,
    entryMode,
    assetNature: debt.assetNature || 'none',
    assetValueUSD: debt.assetValueUSD,
    assetValueSYP: debt.assetValueSYP,
    status,
    isSettled: status === 'settled',
  };
}

/**
 * Resolves independent SYP and USD balances for a PersonalDebt record.
 */
export function resolvePersonalDebtAmounts(debt: Partial<PersonalDebt>): DualDebtAmounts {
  const hasExplicitDual = debt.amountSYP !== undefined || debt.amountUSD !== undefined;

  const amountSYP = hasExplicitDual
    ? Math.max(0, Math.round(Number(debt.amountSYP || 0)))
    : debt.currency === 'USD'
    ? 0
    : Math.max(0, Math.round(Number(debt.amount || 0)));

  const amountUSD = hasExplicitDual
    ? Math.max(0, Number(Number(debt.amountUSD || 0).toFixed(4)))
    : debt.currency === 'USD'
    ? Math.max(0, Number(Number(debt.amount || 0).toFixed(4)))
    : 0;

  const hasExplicitPaidDual = debt.paidSYP !== undefined || debt.paidUSD !== undefined;
  let paidSYP = hasExplicitPaidDual ? Math.max(0, Math.round(Number(debt.paidSYP || 0))) : 0;
  let paidUSD = hasExplicitPaidDual ? Math.max(0, Number(Number(debt.paidUSD || 0).toFixed(4))) : 0;

  const hasExplicitRemainingDual = debt.remainingSYP !== undefined || debt.remainingUSD !== undefined;
  let remainingSYP = hasExplicitRemainingDual
    ? Math.max(0, Math.round(Number(debt.remainingSYP || 0)))
    : Math.max(0, Math.round(amountSYP - paidSYP));
  let remainingUSD = hasExplicitRemainingDual
    ? Math.max(0, Number(Number(debt.remainingUSD || 0).toFixed(4)))
    : Math.max(0, Number((amountUSD - paidUSD).toFixed(4)));

  if (debt.status === 'settled' && !hasExplicitRemainingDual) {
    remainingSYP = 0;
    remainingUSD = 0;
    if (!hasExplicitPaidDual) {
      paidSYP = amountSYP;
      paidUSD = amountUSD;
    }
  }

  return {
    amountSYP,
    amountUSD,
    paidSYP,
    paidUSD,
    remainingSYP,
    remainingUSD,
  };
}

export function normalizePersonalDebtRecord(debt: PersonalDebt): PersonalDebt {
  const { amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD } =
    resolvePersonalDebtAmounts(debt);

  const primaryCurrency =
    amountUSD > 0 && amountSYP === 0
      ? 'USD'
      : amountSYP > 0 && amountUSD === 0
      ? 'SYP'
      : debt.currency || (amountUSD > 0 ? 'USD' : 'SYP');

  const status = computeDualDebtStatus(
    remainingSYP,
    remainingUSD,
    paidSYP,
    paidUSD,
    amountSYP,
    amountUSD
  );

  const debtType = debt.type || 'payable';
  const isOpeningBalance = Boolean(
    debt.isOpeningBalance ||
      debt.entryMode === 'opening_balance' ||
      debt.source === 'opening_balance' ||
      debt.destination === 'opening_balance'
  );
  const usesCash =
    !isOpeningBalance &&
    (debtType === 'receivable'
      ? debt.source === 'business_cash'
      : debt.destination === 'business_cash');
  const entryMode =
    debt.entryMode ||
    (isOpeningBalance
      ? 'opening_balance'
      : usesCash
      ? 'business_cash'
      : 'non_cash_project');

  return {
    ...debt,
    type: debtType,
    amountSYP,
    amountUSD,
    paidSYP,
    paidUSD,
    remainingSYP,
    remainingUSD,
    currency: primaryCurrency,
    amount: primaryCurrency === 'USD' ? amountUSD : amountSYP,
    isBusiness: debt.isBusiness !== false,
    isOpeningBalance,
    entryMode,
    assetNature: debt.assetNature || 'none',
    assetValueUSD: debt.assetValueUSD,
    assetValueSYP: debt.assetValueSYP,
    status,
  };
}
