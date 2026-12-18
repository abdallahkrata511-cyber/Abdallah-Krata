import {
  AppSettings,
  CapitalReconciliation,
  CashTransaction,
  Currency,
  Customer,
  CustomerPayment,
  Expense,
  FinancialValuationSnapshotResult,
  GoodsWithdrawal,
  InventoryAuditComparisonRow,
  InventoryBatch,
  Invoice,
  OtherDebt,
  OtherDebtPayment,
  PartialValuationInput,
  PartnerCapitalTransaction,
  PersonalDebt,
  PhysicalAuditSession,
  Product,
  PurchaseInvoice,
  PurchaseReturn,
  SalesReturn,
  ItemExchange,
  Supplier,
  SupplierTransaction,
  TrueFinancialValuationReport,
  UsdPurchase,
  ValuationCompletenessStatus,
  ValuationDrilldownGroup,
  ValuationDrilldownRecord,
  ValuationStatus,
} from '../types';
import { resolveOtherDebtAmounts, resolvePersonalDebtAmounts } from './debtHelpers';
import { calculateSupplierDualBalances } from './supplierHelpers';

const round2 = (n: number): number => Number((Number.isFinite(n) ? n : 0).toFixed(2));

/**
 * تقييم مستقل للقطة مالية (Snapshot Evaluation) مع حارس البيانات الناقصة:
 * يمنع اختراع أي رصيد نقدي أو مخزون أو رأس مال مفقود عند غيابه،
 * ويطبّق المعادلة المحاسبية:
 * صافي قيمة المشروع = إجمالي الموجودات - إجمالي الالتزامات
 * الربح أو الخسارة التراكمي = (صافي قيمة المشروع + إجمالي المسحوبات) - إجمالي رأس المال المدفوع
 */
export function evaluateFinancialValuationSnapshot(
  input: PartialValuationInput
): FinancialValuationSnapshotResult {
  const rate =
    input.exchangeRate !== undefined && input.exchangeRate !== null && Number.isFinite(input.exchangeRate) && input.exchangeRate > 0
      ? Number(input.exchangeRate)
      : 15000;

  const missingFields: string[] = [];
  const missingFieldLabelsAr: string[] = [];

  const hasNetAssetsShortcut =
    input.netAssetsUSD !== undefined && input.netAssetsUSD !== null && Number.isFinite(input.netAssetsUSD);

  const hasCashUSD = input.cashUSD !== undefined && input.cashUSD !== null && Number.isFinite(input.cashUSD);
  const hasCashSYP = input.cashSYP !== undefined && input.cashSYP !== null && Number.isFinite(input.cashSYP);
  const hasCashTotal =
    input.cashTotalInUSD !== undefined && input.cashTotalInUSD !== null && Number.isFinite(input.cashTotalInUSD);
  const cashProvided = Boolean(input.cashKnown) || hasCashTotal || hasCashUSD || hasCashSYP;

  const hasInvUSD =
    input.inventoryCostUSD !== undefined && input.inventoryCostUSD !== null && Number.isFinite(input.inventoryCostUSD);
  const hasInvSYP =
    input.inventoryCostSYP !== undefined && input.inventoryCostSYP !== null && Number.isFinite(input.inventoryCostSYP);
  const hasInvTotal =
    input.inventoryTotalInUSD !== undefined &&
    input.inventoryTotalInUSD !== null &&
    Number.isFinite(input.inventoryTotalInUSD);
  const inventoryProvided = hasInvTotal || hasInvUSD || hasInvSYP;

  const capitalProvided =
    input.paidCapitalUSD !== undefined && input.paidCapitalUSD !== null && Number.isFinite(input.paidCapitalUSD);

  if (!hasNetAssetsShortcut) {
    if (!cashProvided) {
      missingFields.push('cash');
      missingFieldLabelsAr.push('الرصيد النقدي في الصندوق (دولار / ليرة سورية)');
    }
    if (!inventoryProvided) {
      missingFields.push('inventory');
      missingFieldLabelsAr.push('قيمة البضاعة الموجودة في المخزون بالتكلفة');
    }
  }

  if (!capitalProvided) {
    missingFields.push('paidCapitalUSD');
    missingFieldLabelsAr.push('رأس المال المدفوع');
  }

  if (missingFields.length > 0) {
    return {
      completeness: 'incomplete',
      missingFields,
      missingFieldLabelsAr,
      message: `البيانات غير مكتملة لحساب التقييم المالي وصافي الربح بدقة: يرجى تحديد (${missingFieldLabelsAr.join('، ')}). لا يتم افتراض القيم المفقودة كأصفار.`,
      exchangeRate: rate,
      totalAssetsUSD: null,
      totalLiabilitiesUSD: null,
      netProjectWorthUSD: null,
      netProjectWorthSYP: null,
      totalPaidCapitalUSD: null,
      totalWithdrawalsUSD: null,
      cumulativeProfitLossUSD: null,
      cumulativeProfitLossSYP: null,
      roiPercent: null,
      status: null,
      statusLabelAr: 'تقييم غير مكتمل — توجد بيانات مفقودة',
    };
  }

  let totalAssetsUSD = 0;
  let totalLiabilitiesUSD = 0;
  let netProjectWorthUSD = 0;

  if (hasNetAssetsShortcut) {
    netProjectWorthUSD = round2(Number(input.netAssetsUSD));
    totalAssetsUSD = round2(Math.max(0, netProjectWorthUSD));
    totalLiabilitiesUSD = 0;
  } else {
    const cashValUSD = hasCashTotal
      ? Number(input.cashTotalInUSD)
      : Number(input.cashUSD ?? 0) + (rate > 0 ? Number(input.cashSYP ?? 0) / rate : 0);
    const invValUSD = hasInvTotal
      ? Number(input.inventoryTotalInUSD)
      : Number(input.inventoryCostUSD ?? 0) + (rate > 0 ? Number(input.inventoryCostSYP ?? 0) / rate : 0);

    totalAssetsUSD = round2(
      cashValUSD +
        invValUSD +
        Number(input.customerReceivablesUSD ?? 0) +
        Number(input.otherReceivablesUSD ?? 0) +
        Number(input.supplierAdvancesUSD ?? 0)
    );
    totalLiabilitiesUSD = round2(
      Number(input.supplierDebtsUSD ?? 0) +
        Number(input.otherPayablesUSD ?? 0) +
        Number(input.accruedExpensesUSD ?? 0) +
        Number(input.customerCreditsUSD ?? 0)
    );
    netProjectWorthUSD = round2(totalAssetsUSD - totalLiabilitiesUSD);
  }

  const totalPaidCapitalUSD = round2(
    Number(input.paidCapitalUSD ?? 0) +
      Number(input.additionalCapitalUSD ?? 0) -
      Number(input.capitalRepaidUSD ?? 0)
  );
  const totalWithdrawalsUSD = round2(
    input.totalWithdrawalsUSD !== undefined && input.totalWithdrawalsUSD !== null
      ? Number(input.totalWithdrawalsUSD)
      : Number(input.ownerWithdrawalsUSD ?? 0) + Number(input.partnerWithdrawalsUSD ?? 0)
  );
  const uncapOpening = Number(input.uncapitalizedOpeningEquityUSD ?? 0);

  const cumulativeProfitLossUSD = round2(
    netProjectWorthUSD + totalWithdrawalsUSD - totalPaidCapitalUSD - uncapOpening
  );
  const netProjectWorthSYP = Math.round(netProjectWorthUSD * rate);
  const cumulativeProfitLossSYP = Math.round(cumulativeProfitLossUSD * rate);

  let status: ValuationStatus = 'breakeven';
  let statusLabelAr = 'المشروع متعادل';
  if (cumulativeProfitLossUSD > 0.01) {
    status = 'profitable';
    statusLabelAr = 'المشروع رابح';
  } else if (cumulativeProfitLossUSD < -0.01) {
    status = 'loss';
    statusLabelAr = 'المشروع خاسر';
  }

  const roiPercent =
    totalPaidCapitalUSD > 0 ? round2((cumulativeProfitLossUSD / totalPaidCapitalUSD) * 100) : null;

  return {
    completeness: 'complete',
    missingFields: [],
    missingFieldLabelsAr: [],
    message: 'البيانات مكتملة — التقييم محسوب بدقة بدون افتراضات وهمية.',
    exchangeRate: rate,
    totalAssetsUSD,
    totalLiabilitiesUSD,
    netProjectWorthUSD,
    netProjectWorthSYP,
    totalPaidCapitalUSD,
    totalWithdrawalsUSD,
    cumulativeProfitLossUSD,
    cumulativeProfitLossSYP,
    roiPercent,
    status,
    statusLabelAr,
  };
}

export interface TrueValuationDependencies {
  settings: AppSettings;
  capReconciliation: CapitalReconciliation;
  products: Product[];
  batches: InventoryBatch[];
  historicalInventory: {
    inventoryCostUSD: number;
    inventoryCostSYP: number;
    inventoryInUSD: number;
    totalPiecesCount: number;
    productBreakdowns: Array<{
      productId: string;
      pieces: number;
      costUSD: number;
      costSYP: number;
      unitCost: number;
      costCurrency: Currency;
    }>;
  };
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
  customers: Customer[];
  customerPayments: CustomerPayment[];
  suppliers: Supplier[];
  supplierTransactions: SupplierTransaction[];
  expenses: Expense[];
  cashTransactions: CashTransaction[];
  cashLedger: Array<{
    id: string;
    source: string;
    type: 'in' | 'out';
    category: string;
    title: string;
    amount: number;
    currency: Currency;
    date: string;
    person?: string;
    notes?: string;
  }>;
  usdPurchases: UsdPurchase[];
  goodsWithdrawals: GoodsWithdrawal[];
  partnerCapitalTransactions: PartnerCapitalTransaction[];
  otherDebts: OtherDebt[];
  otherDebtPayments: OtherDebtPayment[];
  personalDebts: PersonalDebt[];
  physicalAuditSessions: PhysicalAuditSession[];
  salesReturns?: SalesReturn[];
  purchaseReturns?: PurchaseReturn[];
  itemExchanges?: ItemExchange[];
  getCustomerDualBalance: (customerId: string) => { syp: number; usd: number; creditSYP?: number; creditUSD?: number };
}

export function computeTrueProjectValuation(
  deps: TrueValuationDependencies,
  customRate?: number,
  asOfDate?: string
): TrueFinancialValuationReport {
  const safeNum = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const settings = deps.settings;
  const rawSettingsRate = safeNum(settings.exchangeRate);
  const defaultSettingsExchangeRate = rawSettingsRate > 0 ? rawSettingsRate : 15000;
  const rawCustomRate = customRate !== undefined ? safeNum(customRate) : undefined;
  const rate =
    rawCustomRate !== undefined
      ? rawCustomRate
      : rawSettingsRate;
  const effectiveAsOf = asOfDate || new Date().toISOString().slice(0, 10);
  const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;
  const isBeforeDate = (dateStr?: string) => {
    if (!filterDate || !dateStr) return true;
    const ts = new Date(dateStr).getTime();
    if (!Number.isFinite(ts)) return true;
    return ts <= new Date(filterDate).getTime();
  };

  const recon = deps.capReconciliation;
  const toUSD = (amount: unknown, currency: Currency, r: number = rate): number => {
    const amt = safeNum(amount);
    return currency === 'USD' ? amt : r > 0 ? amt / r : 0;
  };

  // --------------------------------------------------------------------------
  // Completeness Guard on live app data
  // --------------------------------------------------------------------------
  const missingFields: string[] = [];
  const missingFieldLabelsAr: string[] = [];
  if (!Number.isFinite(rate) || rate <= 0) {
    missingFields.push('exchangeRate');
    missingFieldLabelsAr.push('سعر صرف التقييم غير صالح أو غير محدد');
  }
  const completeness: ValuationCompletenessStatus =
    missingFields.length > 0 ? 'incomplete' : 'complete';
  const completenessMessage =
    completeness === 'complete'
      ? 'جميع عناصر الموجودات والالتزامات ورأس المال متوفرة ومحسوبة بالدقة المحاسبية.'
      : `توجد بيانات أساسية غير مكتملة: ${missingFieldLabelsAr.join('، ')}`;
  const dataWarningsAr: string[] = [];

  // --------------------------------------------------------------------------
  // 1. Capital Split (Original vs Additional vs Repayments)
  // --------------------------------------------------------------------------
  const filteredCapTxs = deps.partnerCapitalTransactions.filter((t) =>
    isBeforeDate(t.date || t.createdAt)
  );
  let originalCapitalUSD = 0;
  let additionalCapitalUSD = 0;
  let capitalRepaymentsUSD = 0;
  const capitalDrillItems: ValuationDrilldownRecord[] = [];

  for (const t of filteredCapTxs) {
    const usdVal =
      t.equivalentUSD !== undefined
        ? t.equivalentUSD
        : t.currency === 'USD'
        ? t.amount
        : t.exchangeRate && t.exchangeRate > 0
        ? t.amount / t.exchangeRate
        : t.amount / rate;

    if (t.type === 'deposit') {
      if (t.capitalKind === 'additional') {
        additionalCapitalUSD += usdVal;
      } else {
        originalCapitalUSD += usdVal;
      }
      capitalDrillItems.push({
        id: t.id,
        title:
          t.capitalKind === 'additional'
            ? `مساهمة رأسمالية إضافية (${t.partnerName})`
            : `إيداع رأس مال أصلي (${t.partnerName})`,
        date: t.date || t.createdAt,
        counterparty: t.partnerName,
        originalAmount: t.amount,
        originalCurrency: t.currency,
        equivalentUSD: round2(usdVal),
        category: t.depositDestination || 'cashbox',
        notes: t.notes,
      });
    } else {
      capitalRepaymentsUSD += usdVal;
      capitalDrillItems.push({
        id: t.id,
        title: `استرداد رأس مال (${t.partnerName})`,
        date: t.date || t.createdAt,
        counterparty: t.partnerName,
        originalAmount: t.amount,
        originalCurrency: t.currency,
        equivalentUSD: round2(-usdVal),
        category: 'refund',
        notes: t.notes,
      });
    }
  }

  if (filteredCapTxs.length === 0 && (settings.partnerCapitalUSD || 0) > 0) {
    originalCapitalUSD = settings.partnerCapitalUSD || 0;
    capitalDrillItems.push({
      id: 'settings_partner_capital',
      title: `رأس المال المسجل في الإعدادات (${settings.partnerName || 'الشريك'})`,
      equivalentUSD: round2(originalCapitalUSD),
      category: 'settings',
    });
  } else if ((settings.partnerCapitalUSD || 0) > originalCapitalUSD + additionalCapitalUSD) {
    const extraSettingsCap = (settings.partnerCapitalUSD || 0) - (originalCapitalUSD + additionalCapitalUSD);
    originalCapitalUSD += extraSettingsCap;
    if (extraSettingsCap > 0.009) {
      capitalDrillItems.push({
        id: 'settings_partner_capital_extra',
        title: `فارق رأس المال المسجل في الإعدادات (${settings.partnerName || 'الشريك'})`,
        equivalentUSD: round2(extraSettingsCap),
        category: 'settings',
      });
    }
  }

  originalCapitalUSD = round2(originalCapitalUSD);
  additionalCapitalUSD = round2(additionalCapitalUSD);
  capitalRepaymentsUSD = round2(capitalRepaymentsUSD);
  const netPaidCapitalUSD = round2(originalCapitalUSD + additionalCapitalUSD - capitalRepaymentsUSD);

  // --------------------------------------------------------------------------
  // 2. Inventory Comparison (System FIFO Cost vs Latest Physical Audit at Cost)
  // --------------------------------------------------------------------------
  const activeProducts = deps.products.filter((p) => !p.isArchived);
  const filteredAudits = deps.physicalAuditSessions
    .filter((s) => isBeforeDate(s.date || s.createdAt) && s.stockAudits && s.stockAudits.length > 0)
    .sort((a, b) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime());
  const latestStockSession = filteredAudits[0];
  const latestStockMap = new Map<string, NonNullable<PhysicalAuditSession['stockAudits']>[number]>();
  if (latestStockSession?.stockAudits) {
    for (const sa of latestStockSession.stockAudits) {
      latestStockMap.set(sa.productId, sa);
    }
  }

  const inventoryComparison: InventoryAuditComparisonRow[] = [];
  const inventoryDrillItems: ValuationDrilldownRecord[] = [];
  let hasAnyPhysicalCount = false;
  let inventoryPhysicalCountedCostInUSD = 0;

  for (const prod of activeProducts) {
    const bd = deps.historicalInventory.productBreakdowns.find((b) => b.productId === prod.id);
    const systemPieces = bd ? bd.pieces : prod.totalPiecesInStock;
    const ppc = prod.piecesPerCarton || 1;
    const sysCostUSD = bd
      ? round2(bd.costUSD + (rate > 0 ? bd.costSYP / rate : 0))
      : round2(toUSD((systemPieces / ppc) * (prod.purchaseCost || 0), prod.costCurrency || 'SYP'));

    const auditEntry = latestStockMap.get(prod.id);
    let actualCountedPieces: number | null = null;
    let actualCostUSD: number | null = null;
    let variancePieces = 0;
    let varianceCostUSD = 0;

    if (auditEntry) {
      hasAnyPhysicalCount = true;
      actualCountedPieces = auditEntry.actualPieces;
      variancePieces = actualCountedPieces - systemPieces;
      actualCostUSD = round2(
        toUSD((actualCountedPieces / ppc) * (prod.purchaseCost || 0), prod.costCurrency || 'SYP')
      );
      varianceCostUSD = round2(actualCostUSD - sysCostUSD);
      inventoryPhysicalCountedCostInUSD += actualCostUSD;
    } else {
      inventoryPhysicalCountedCostInUSD += sysCostUSD;
    }

    if (systemPieces > 0 || auditEntry) {
      inventoryComparison.push({
        productId: prod.id,
        productName: prod.name,
        unit: prod.unit || 'كرتونة',
        piecesPerCarton: ppc,
        systemPieces,
        actualCountedPieces,
        variancePieces,
        costCurrency: prod.costCurrency || 'SYP',
        unitCost: prod.purchaseCost || 0,
        systemCostUSD: sysCostUSD,
        actualCostUSD,
        varianceCostUSD,
        hasPhysicalAudit: Boolean(auditEntry),
        lastAuditDate: latestStockSession?.date,
      });
    }

    if (systemPieces > 0) {
      const origAmt =
        bd && (prod.costCurrency || 'SYP') === 'SYP'
          ? Math.round(bd.costSYP)
          : bd
          ? round2(bd.costUSD)
          : round2((systemPieces / ppc) * (prod.purchaseCost || 0));
      inventoryDrillItems.push({
        id: prod.id,
        title: `${prod.name} (${systemPieces} قطعة / ${(systemPieces / ppc).toFixed(1)} ${prod.unit || 'كرتونة'})`,
        originalAmount: origAmt,
        originalCurrency: prod.costCurrency || 'SYP',
        equivalentUSD: sysCostUSD,
        category: 'مخزون بالتكلفة التاريخية',
      });
    }
  }

  // --------------------------------------------------------------------------
  // 3. Expenses Breakdown (Paid vs Accrued Unpaid vs Special Cash Expenses)
  // --------------------------------------------------------------------------
  const filteredExpenses = deps.expenses.filter((e) => isBeforeDate(e.date || e.createdAt));
  let paidExpensesSYP = 0;
  let paidExpensesUSD = 0;
  let accruedExpensesSYP = 0;
  let accruedExpensesUSD = 0;
  const accruedDrillItems: ValuationDrilldownRecord[] = [];
  const allExpensesDrillItems: ValuationDrilldownRecord[] = [];

  for (const exp of filteredExpenses) {
    const isAccruedUnpaid = exp.paymentStatus === 'accrued' && !exp.paidDate;
    const eqUSD = round2(toUSD(exp.amount, exp.currency));
    if (isAccruedUnpaid) {
      if (exp.currency === 'USD') accruedExpensesUSD += exp.amount;
      else accruedExpensesSYP += exp.amount;
      accruedDrillItems.push({
        id: exp.id,
        title: `${exp.category} (${exp.person}) — غير مدفوع`,
        date: exp.date,
        counterparty: exp.person,
        originalAmount: exp.amount,
        originalCurrency: exp.currency,
        equivalentUSD: eqUSD,
        category: 'مصروف مستحق',
        notes: exp.notes,
      });
    } else {
      if (exp.currency === 'USD') paidExpensesUSD += exp.amount;
      else paidExpensesSYP += exp.amount;
    }

    allExpensesDrillItems.push({
      id: exp.id,
      title: `${exp.category} (${exp.person})${isAccruedUnpaid ? ' [مستحق]' : ' [مدفوع]'}`,
      date: exp.date,
      counterparty: exp.person,
      originalAmount: exp.amount,
      originalCurrency: exp.currency,
      equivalentUSD: eqUSD,
      category: isAccruedUnpaid ? 'مصروف مستحق' : 'مصروف تشغيلي',
      notes: exp.notes,
    });
  }

  let specialExpensesSYP = 0;
  let specialExpensesUSD = 0;
  const filteredCashTxs = deps.cashTransactions.filter((c) => isBeforeDate(c.date || c.createdAt));
  for (const ctx of filteredCashTxs) {
    if (ctx.category === 'special_expense') {
      if (ctx.currency === 'USD') specialExpensesUSD += ctx.amount;
      else specialExpensesSYP += ctx.amount;
      allExpensesDrillItems.push({
        id: ctx.id,
        title: ctx.title || 'مصروف خاص',
        date: ctx.date || ctx.createdAt,
        counterparty: ctx.person,
        originalAmount: ctx.amount,
        originalCurrency: ctx.currency,
        equivalentUSD: round2(toUSD(ctx.amount, ctx.currency)),
        category: 'مصروف خاص',
        notes: ctx.notes,
      });
    }
  }

  const paidExpensesInUSD = round2(paidExpensesUSD + (rate > 0 ? paidExpensesSYP / rate : 0));
  const accruedExpensesInUSD = round2(accruedExpensesUSD + (rate > 0 ? accruedExpensesSYP / rate : 0));
  const specialExpensesInUSD = round2(specialExpensesUSD + (rate > 0 ? specialExpensesSYP / rate : 0));
  const creditEquipmentAndRentalExpensesInUSD = round2(recon.creditEquipmentAndRentalExpensesInUSD || 0);
  const totalExpensesInUSD = round2(
    paidExpensesInUSD +
      accruedExpensesInUSD +
      specialExpensesInUSD +
      creditEquipmentAndRentalExpensesInUSD
  );

  // --------------------------------------------------------------------------
  // 4. Assets & Liabilities Drilldowns
  // --------------------------------------------------------------------------
  const cashDrillItems: ValuationDrilldownRecord[] = [];
  if ((settings.initialCashUSD || 0) !== 0) {
    cashDrillItems.push({
      id: 'init_cash_usd',
      title: 'رصيد الصندوق الافتتاحي (دولار)',
      originalAmount: settings.initialCashUSD || 0,
      originalCurrency: 'USD',
      equivalentUSD: round2(settings.initialCashUSD || 0),
      category: 'افتتاحي',
    });
  }
  if ((settings.initialCashSYP || 0) !== 0) {
    cashDrillItems.push({
      id: 'init_cash_syp',
      title: 'رصيد الصندوق الافتتاحي (ليرة سورية)',
      originalAmount: settings.initialCashSYP || 0,
      originalCurrency: 'SYP',
      equivalentUSD: round2((settings.initialCashSYP || 0) / rate),
      category: 'افتتاحي',
    });
  }
  for (const item of deps.cashLedger) {
    if (!isBeforeDate(item.date)) continue;
    const sign = item.type === 'in' ? 1 : -1;
    cashDrillItems.push({
      id: item.id,
      title: item.title,
      date: item.date,
      counterparty: item.person,
      originalAmount: sign * item.amount,
      originalCurrency: item.currency,
      equivalentUSD: round2(sign * toUSD(item.amount, item.currency)),
      category: item.category,
      notes: item.notes,
    });
  }

  // Customers Receivables & Credits Drilldowns
  const custReceivableDrillItems: ValuationDrilldownRecord[] = [];
  const custCreditDrillItems: ValuationDrilldownRecord[] = [];
  for (const cust of deps.customers) {
    const bal = deps.getCustomerDualBalance(cust.id);
    if (bal.syp > 0.01 || bal.usd > 0.0001) {
      const usdEq = round2(Math.max(0, bal.usd) + (rate > 0 ? Math.max(0, bal.syp) / rate : 0));
      custReceivableDrillItems.push({
        id: cust.id,
        title: cust.shopName ? `${cust.name} (${cust.shopName})` : cust.name,
        counterparty: cust.name,
        originalAmount: bal.usd > 0 ? round2(bal.usd) : Math.round(bal.syp),
        originalCurrency: bal.usd > 0 ? 'USD' : 'SYP',
        equivalentUSD: usdEq,
        category: 'ذمم زبائن',
        notes:
          bal.usd > 0 && bal.syp > 0
            ? `${bal.usd.toLocaleString('en-US')} $ + ${Math.round(bal.syp).toLocaleString('en-US')} ل.س`
            : undefined,
      });
    }
    const negCredSYP = bal.syp < -0.01 ? Math.abs(bal.syp) : 0;
    const negCredUSD = bal.usd < -0.0001 ? Math.abs(bal.usd) : 0;
    const explicitCredSYP = Math.max(0, bal.creditSYP || 0);
    const explicitCredUSD = Math.max(0, bal.creditUSD || 0);
    const totalCredSYP = negCredSYP + explicitCredSYP;
    const totalCredUSD = negCredUSD + explicitCredUSD;
    if (totalCredSYP > 0.5 || totalCredUSD > 0.0001) {
      const credEq = round2(totalCredUSD + (rate > 0 ? totalCredSYP / rate : 0));
      custCreditDrillItems.push({
        id: 'cred_' + cust.id,
        title: `رصيد دائن للزبون: ${cust.name}`,
        counterparty: cust.name,
        originalAmount: totalCredUSD > 0 ? round2(totalCredUSD) : Math.round(totalCredSYP),
        originalCurrency: totalCredUSD > 0 ? 'USD' : 'SYP',
        equivalentUSD: credEq,
        category: 'سلفة زبون',
        notes:
          totalCredUSD > 0 && totalCredSYP > 0
            ? `${totalCredUSD.toLocaleString('en-US')} $ + ${Math.round(totalCredSYP).toLocaleString('en-US')} ل.س`
            : undefined,
      });
    }
  }

  // Suppliers Debts & Advances Drilldowns
  const suppDebtDrillItems: ValuationDrilldownRecord[] = [];
  const suppAdvDrillItems: ValuationDrilldownRecord[] = [];
  const filteredPurAll = deps.purchases.filter((p) => isBeforeDate(p.date));
  const filteredSuppTxAll = deps.supplierTransactions.filter((t) => isBeforeDate(t.date));
  const filteredPurRetAll = (deps.purchaseReturns || []).filter((pr) => pr.status !== 'cancelled' && isBeforeDate(pr.date));
  for (const supp of deps.suppliers) {
    const suppPurs = filteredPurAll.filter((p) => p.supplierId === supp.id);
    const suppTxs = filteredSuppTxAll.filter((t) => t.supplierId === supp.id);
    const suppRets = filteredPurRetAll.filter((r) => r.supplierId === supp.id);
    const { syp, usd } = calculateSupplierDualBalances(supp, suppPurs, suppTxs, suppRets);
    if (syp > 0.01 || usd > 0.0001) {
      const posUSD = Math.max(0, usd);
      const posSYP = Math.max(0, syp);
      suppDebtDrillItems.push({
        id: supp.id,
        title: supp.company ? `${supp.name} (${supp.company})` : supp.name,
        counterparty: supp.name,
        originalAmount: posUSD > 0 ? round2(posUSD) : Math.round(posSYP),
        originalCurrency: posUSD > 0 ? 'USD' : 'SYP',
        equivalentUSD: round2(posUSD + (rate > 0 ? posSYP / rate : 0)),
        category: 'موردون',
        notes:
          posUSD > 0 && posSYP > 0
            ? `${posUSD.toLocaleString('en-US')} $ + ${Math.round(posSYP).toLocaleString('en-US')} ل.س`
            : undefined,
      });
    }
    if (syp < -0.01 || usd < -0.0001) {
      const advUSD = Math.abs(Math.min(0, usd));
      const advSYP = Math.abs(Math.min(0, syp));
      suppAdvDrillItems.push({
        id: 'adv_' + supp.id,
        title: `سلفة لدى المورد: ${supp.name}`,
        counterparty: supp.name,
        originalAmount: advUSD > 0 ? round2(advUSD) : Math.round(advSYP),
        originalCurrency: advUSD > 0 ? 'USD' : 'SYP',
        equivalentUSD: round2(advUSD + (rate > 0 ? advSYP / rate : 0)),
        category: 'دفعة مقدمة',
      });
    }
  }

  // Other & Personal Debts Drilldowns + Equipment Assets & Credit Rental Expenses + Non-Project Exclusion Count
  const otherReceivablesDrillItems: ValuationDrilldownRecord[] = [];
  const otherPayablesDrillItems: ValuationDrilldownRecord[] = [];
  const equipmentAssetDrillItems: ValuationDrilldownRecord[] = [];
  let excludedNonProjectDebtsCount = 0;

  for (const d of deps.otherDebts.filter((x) => isBeforeDate(x.date))) {
    if (d.isBusiness === false) {
      excludedNonProjectDebtsCount++;
      continue;
    }
    const r = resolveOtherDebtAmounts(d);
    const assetNature = d.type === 'payable' ? (d.assetNature || 'none') : 'none';
    const origDebtInUSD = r.amountUSD + (rate > 0 ? r.amountSYP / rate : 0);

    if (assetNature === 'owned_asset') {
      const hasCustomVal = (d.assetValueUSD || 0) > 0 || (d.assetValueSYP || 0) > 0;
      const eqVal = round2(
        hasCustomVal
          ? (d.assetValueUSD || 0) + (rate > 0 ? (d.assetValueSYP || 0) / rate : 0)
          : origDebtInUSD
      );
      equipmentAssetDrillItems.push({
        id: 'eq_' + d.id,
        title: `أصل / تجهيز مملوك للمشروع: ${d.personName}`,
        date: d.date,
        counterparty: d.personName,
        originalAmount: eqVal,
        originalCurrency: 'USD',
        equivalentUSD: eqVal,
        category: 'معدات وتجهيزات',
        notes: d.notes,
      });
    } else if (assetNature === 'expense_or_rental') {
      allExpensesDrillItems.push({
        id: 'exp_credit_' + d.id,
        title: `مصروف تشغيلي / مركبة مستأجرة بالدين: ${d.personName}`,
        date: d.date,
        counterparty: d.personName,
        originalAmount: r.amountUSD > 0 ? r.amountUSD : r.amountSYP,
        originalCurrency: r.amountUSD > 0 ? 'USD' : 'SYP',
        equivalentUSD: round2(origDebtInUSD),
        category: 'مصروف تشغيلي بالدين',
        notes: d.notes,
      });
    }

    if (r.remainingSYP <= 0 && r.remainingUSD <= 0) continue;
    const eqUSD = round2(r.remainingUSD + (rate > 0 ? r.remainingSYP / rate : 0));
    const rec: ValuationDrilldownRecord = {
      id: d.id,
      title: `${d.personName} (${d.isOpeningBalance ? 'افتتاحي' : d.entryMode === 'business_cash' ? 'نقدي' : 'غير نقدي'})`,
      date: d.date,
      counterparty: d.personName,
      originalAmount: r.remainingUSD > 0 ? round2(r.remainingUSD) : Math.round(r.remainingSYP),
      originalCurrency: r.remainingUSD > 0 ? 'USD' : 'SYP',
      equivalentUSD: eqUSD,
      category: d.type === 'receivable' ? 'ذمة مدينة للمشروع' : 'التزام على المشروع',
      notes: d.notes,
    };
    if (d.type === 'receivable') otherReceivablesDrillItems.push(rec);
    else otherPayablesDrillItems.push(rec);
  }

  for (const pd of deps.personalDebts.filter((x) => isBeforeDate(x.date))) {
    if (pd.isBusiness === false) {
      excludedNonProjectDebtsCount++;
      continue;
    }
    const r = resolvePersonalDebtAmounts(pd);
    const pdType = pd.type || 'payable';
    const assetNature = pdType === 'payable' ? (pd.assetNature || 'none') : 'none';
    const origDebtInUSD = r.amountUSD + (rate > 0 ? r.amountSYP / rate : 0);

    if (assetNature === 'owned_asset') {
      const hasCustomVal = (pd.assetValueUSD || 0) > 0 || (pd.assetValueSYP || 0) > 0;
      const eqVal = round2(
        hasCustomVal
          ? (pd.assetValueUSD || 0) + (rate > 0 ? (pd.assetValueSYP || 0) / rate : 0)
          : origDebtInUSD
      );
      equipmentAssetDrillItems.push({
        id: 'eq_' + pd.id,
        title: `أصل / تجهيز مملوك للمشروع: ${pd.personName}`,
        date: pd.date,
        counterparty: pd.personName,
        originalAmount: eqVal,
        originalCurrency: 'USD',
        equivalentUSD: eqVal,
        category: 'معدات وتجهيزات',
        notes: pd.notes,
      });
    } else if (assetNature === 'expense_or_rental') {
      allExpensesDrillItems.push({
        id: 'exp_credit_' + pd.id,
        title: `مصروف تشغيلي / مركبة مستأجرة بالدين: ${pd.personName}`,
        date: pd.date,
        counterparty: pd.personName,
        originalAmount: r.amountUSD > 0 ? r.amountUSD : r.amountSYP,
        originalCurrency: r.amountUSD > 0 ? 'USD' : 'SYP',
        equivalentUSD: round2(origDebtInUSD),
        category: 'مصروف تشغيلي بالدين',
        notes: pd.notes,
      });
    }

    if (r.remainingSYP <= 0 && r.remainingUSD <= 0) continue;
    const eqUSD = round2(r.remainingUSD + (rate > 0 ? r.remainingSYP / rate : 0));
    const rec: ValuationDrilldownRecord = {
      id: pd.id,
      title: `${pd.personName} (${pd.isOpeningBalance ? 'افتتاحي' : 'دين مشروع'})`,
      date: pd.date,
      counterparty: pd.personName,
      originalAmount: r.remainingUSD > 0 ? round2(r.remainingUSD) : Math.round(r.remainingSYP),
      originalCurrency: r.remainingUSD > 0 ? 'USD' : 'SYP',
      equivalentUSD: eqUSD,
      category: pdType === 'receivable' ? 'ذمة شخصية للمشروع' : 'التزام شخصي على المشروع',
      notes: pd.notes,
    };
    if (pdType === 'receivable') otherReceivablesDrillItems.push(rec);
    else otherPayablesDrillItems.push(rec);
  }

  // Withdrawals Drilldowns
  const ownerDisplayName = (settings.ownerName || '').trim() || 'صاحب المشروع';
  const partnerDisplayName = (settings.partnerName || '').trim() || 'الشريك';
  const withdrawalsDrillItems: ValuationDrilldownRecord[] = [];
  for (const ctx of filteredCashTxs) {
    if (ctx.category === 'abdallah_withdrawal' || ctx.category === 'partner_withdrawal') {
      const normalizedTitle =
        ctx.title && ctx.title.trim() === 'سحب عبدالله'
          ? `سحب ${ownerDisplayName}`
          : ctx.title || (ctx.category === 'partner_withdrawal' ? `سحب ${partnerDisplayName}` : `سحب ${ownerDisplayName}`);
      const normalizedParty =
        ctx.category === 'abdallah_withdrawal' && (!ctx.person || ctx.person === 'عبدالله')
          ? ownerDisplayName
          : ctx.person;
      withdrawalsDrillItems.push({
        id: ctx.id,
        title: normalizedTitle,
        date: ctx.date || ctx.createdAt,
        counterparty: normalizedParty,
        originalAmount: ctx.amount,
        originalCurrency: ctx.currency,
        equivalentUSD: round2(toUSD(ctx.amount, ctx.currency)),
        category: ctx.isOpeningNonCash ? 'سحب افتتاحي' : 'سحب نقدي',
        notes: ctx.notes,
      });
    }
  }
  for (const gw of deps.goodsWithdrawals.filter((g) => isBeforeDate(g.date || g.createdAt))) {
    withdrawalsDrillItems.push({
      id: gw.id,
      title: `سحب بضاعة بالتكلفة: ${gw.productName}`,
      date: gw.date || gw.createdAt,
      counterparty: gw.person === 'partner' ? partnerDisplayName : ownerDisplayName,
      originalAmount: gw.totalCost,
      originalCurrency: gw.currency,
      equivalentUSD: round2(toUSD(gw.totalCost, gw.currency)),
      category: 'سحب بضاعة بالتكلفة',
      notes: gw.notes,
    });
  }

  // --------------------------------------------------------------------------
  // 5. Analytical Profit Breakdown (Sales Operating + Audits + Explicit FX)
  // --------------------------------------------------------------------------
  const filteredInvoices = deps.invoices.filter((inv) => isBeforeDate(inv.date));
  let grossSalesRevenueUSD = 0;
  let fifoCogsUSD = 0;
  let invoiceDiscountsUSD = 0;
  const salesDrillItems: ValuationDrilldownRecord[] = [];

  for (const inv of filteredInvoices) {
    const invRate =
      inv.isFixedUSD && safeNum(inv.fixedExchangeRate) > 0
        ? safeNum(inv.fixedExchangeRate)
        : safeNum(inv.exchangeRate) || defaultSettingsExchangeRate;
    const discUSD = inv.discount
      ? inv.currency === 'USD'
        ? safeNum(inv.discount)
        : invRate > 0
        ? safeNum(inv.discount) / invRate
        : 0
      : 0;
    const saleUSD =
      inv.isFixedUSD && inv.fixedUSDAmount !== undefined
        ? safeNum(inv.fixedUSDAmount)
        : inv.currency === 'USD'
        ? safeNum(inv.finalTotal)
        : invRate > 0
        ? safeNum(inv.finalTotal) / invRate
        : 0;
    const grossBeforeDiscUSD =
      inv.isFixedUSD && inv.fixedUSDAmount !== undefined
        ? safeNum(inv.fixedUSDAmount) + discUSD
        : inv.currency === 'USD'
        ? safeNum(inv.subtotal || inv.finalTotal)
        : invRate > 0
        ? safeNum(inv.subtotal || inv.finalTotal) / invRate
        : 0;
    grossSalesRevenueUSD += grossBeforeDiscUSD;
    invoiceDiscountsUSD += discUSD;

    let invCostUSD = 0;
    const invItems = Array.isArray(inv.items) ? inv.items : [];
    for (const item of invItems) {
      if (!item) continue;
      if (item.totalCostAtSale !== undefined) {
        invCostUSD +=
          inv.currency === 'USD'
            ? safeNum(item.totalCostAtSale)
            : invRate > 0
            ? safeNum(item.totalCostAtSale) / invRate
            : 0;
      } else {
        const prod = deps.products.find((p) => p.id === item.productId);
        const ppc = safeNum(prod?.piecesPerCarton) || 1;
        const lineCost = (safeNum(item.totalPieces) / ppc) * safeNum(prod?.purchaseCost);
        invCostUSD +=
          prod?.costCurrency === 'USD' ? lineCost : invRate > 0 ? lineCost / invRate : 0;
      }
    }
    fifoCogsUSD += invCostUSD;

    salesDrillItems.push({
      id: inv.id,
      title: `فاتورة ${inv.invoiceNumber || ''} — ${inv.customerName || 'عميل'}`,
      date: inv.date,
      counterparty: inv.customerName,
      originalAmount: safeNum(inv.finalTotal),
      originalCurrency: inv.currency,
      equivalentUSD: round2(saleUSD - invCostUSD),
      category: `ربح الفاتورة (تكلفة: $${invCostUSD.toFixed(2)})`,
      notes: inv.notes,
    });
  }

  // Reflect active Sales Returns & Item Exchanges in sales revenue & COGS
  const filteredSalesReturns = (deps.salesReturns || []).filter(
    (sr) => sr.status !== 'cancelled' && isBeforeDate(sr.date || sr.createdAt)
  );
  for (const sr of filteredSalesReturns) {
    const srRate =
      sr.isFixedUSD && safeNum(sr.fixedExchangeRate) > 0
        ? safeNum(sr.fixedExchangeRate)
        : safeNum(sr.exchangeRate) || defaultSettingsExchangeRate;
    const retUSD =
      sr.totalReturnUSD > 0
        ? safeNum(sr.totalReturnUSD)
        : sr.currency === 'USD'
        ? safeNum(sr.totalReturnAmount)
        : srRate > 0
        ? safeNum(sr.totalReturnAmount) / srRate
        : 0;
    const restoredCostUSD = safeNum(sr.totalRestoredCostUSD);
    grossSalesRevenueUSD -= retUSD;
    fifoCogsUSD -= restoredCostUSD;
    salesDrillItems.push({
      id: sr.id,
      title: `مرتجع مبيعات ${sr.operationNumber} (فاتورة ${sr.invoiceNumber}) — ${sr.customerName}`,
      date: sr.date,
      counterparty: sr.customerName,
      originalAmount: -safeNum(sr.totalReturnAmount),
      originalCurrency: sr.currency,
      equivalentUSD: round2(-(retUSD - restoredCostUSD)),
      category: `مرتجع زبون (تكلفة مستردة: $${restoredCostUSD.toFixed(2)})`,
      notes: sr.reason || sr.notes,
    });
  }

  const filteredItemExchanges = (deps.itemExchanges || []).filter(
    (ex) => ex.status !== 'cancelled' && isBeforeDate(ex.date || ex.createdAt)
  );
  for (const ex of filteredItemExchanges) {
    const netRevUSD = safeNum(ex.replacementTotalUSD) - safeNum(ex.returnedTotalUSD);
    const netCogsUSD = safeNum(ex.replacementCostUSD) - safeNum(ex.returnedRestoredCostUSD);
    grossSalesRevenueUSD += netRevUSD;
    fifoCogsUSD += netCogsUSD;
    salesDrillItems.push({
      id: ex.id,
      title: `استبدال صنف ${ex.operationNumber} (${ex.returnedProductName} ⇄ ${ex.replacementProductName})`,
      date: ex.date,
      counterparty: ex.customerName,
      originalAmount: safeNum(ex.netDifference),
      originalCurrency: ex.currency,
      equivalentUSD: round2(netRevUSD - netCogsUSD),
      category: 'عملية استبدال صنف',
      notes: ex.notes,
    });
  }

  const netSalesRevenueUSD = grossSalesRevenueUSD - invoiceDiscountsUSD;
  const grossSalesProfitUSD = round2(netSalesRevenueUSD - fifoCogsUSD);
  const operatingProfitUSD = round2(grossSalesProfitUSD - totalExpensesInUSD);

  // Inventory & Cash Audit Impacts
  let inventoryAuditImpactUSD = 0;
  const auditDrillItems: ValuationDrilldownRecord[] = [];
  const settledSessionBatchDates = new Set<string>();

  for (const session of deps.physicalAuditSessions) {
    if (!isBeforeDate(session.date || session.createdAt)) continue;
    if (!session.stockAudits) continue;
    for (const sa of session.stockAudits) {
      if (!sa.isSettled || sa.differencePieces === 0) continue;
      settledSessionBatchDates.add(`${sa.productId}::${session.date}`);
      const ppc = sa.piecesPerCarton || 1;
      const diffUSD = toUSD((sa.differencePieces / ppc) * (sa.unitCost || 0), sa.costCurrency || 'SYP', rate);
      inventoryAuditImpactUSD += diffUSD;
      auditDrillItems.push({
        id: `sa_${session.id}_${sa.productId}`,
        title: `تسوية جرد مخزون: ${sa.productName} (${sa.differencePieces > 0 ? '+' : ''}${sa.differencePieces} قطعة)`,
        date: session.date,
        equivalentUSD: round2(diffUSD),
        category: sa.differencePieces > 0 ? 'فائض مخزون' : 'عجز مخزون',
        notes: sa.reason,
      });
    }
  }

  // Fallback for direct applyStockAuditSettlement calls that created 'audit_surplus' batches without PhysicalAuditSession
  for (const b of deps.batches) {
    if (b.supplierId === 'audit_surplus' && isBeforeDate(b.date || b.createdAt)) {
      const key = `${b.productId}::${b.date}`;
      if (!settledSessionBatchDates.has(key)) {
        const prod = deps.products.find((p) => p.id === b.productId);
        const ppc = prod?.piecesPerCarton || 1;
        const surplusUSD = toUSD((b.quantityTotalPieces / ppc) * b.unitCost, b.currency, rate);
        inventoryAuditImpactUSD += surplusUSD;
        auditDrillItems.push({
          id: b.id,
          title: `تسوية فائض مخزون: ${b.productName} (+${b.quantityTotalPieces} قطعة)`,
          date: b.date,
          equivalentUSD: round2(surplusUSD),
          category: 'فائض مخزون',
          notes: b.notes,
        });
      }
    }
  }

  let cashAuditImpactUSD = 0;
  for (const ctx of filteredCashTxs) {
    if (ctx.category === 'cash_audit_adjustment') {
      const sign = ctx.type === 'in' ? 1 : -1;
      const amtUSD = sign * toUSD(ctx.amount, ctx.currency, rate);
      cashAuditImpactUSD += amtUSD;
      auditDrillItems.push({
        id: ctx.id,
        title: ctx.title || 'تسوية جرد نقدي',
        date: ctx.date || ctx.createdAt,
        originalAmount: sign * ctx.amount,
        originalCurrency: ctx.currency,
        equivalentUSD: round2(amtUSD),
        category: 'تسوية صندوق',
        notes: ctx.notes,
      });
    }
  }

  inventoryAuditImpactUSD = round2(inventoryAuditImpactUSD);
  cashAuditImpactUSD = round2(cashAuditImpactUSD);
  const totalAuditImpactUSD = round2(inventoryAuditImpactUSD + cashAuditImpactUSD);

  // --------------------------------------------------------------------------
  // 6. Explicit Analytical FX Rate Effect (True Revaluation vs Historical Rates)
  // --------------------------------------------------------------------------
  // Computed explicitly per SYP holding & cross-currency conversion rather than silent plug:
  // a) Inventory batches in SYP revalued from purchase batch rate -> valuation rate
  let inventorySypFxEffectUSD = 0;
  for (const prod of activeProducts) {
    const ppc = prod.piecesPerCarton || 1;
    const prodBatches = deps.batches.filter(
      (b) => b.productId === prod.id && b.currency === 'SYP' && isBeforeDate(b.date || b.createdAt)
    );
    for (const b of prodBatches) {
      if (b.remainingPieces > 0) {
        const bRate = b.exchangeRate || defaultSettingsExchangeRate;
        const costSYP = (b.remainingPieces / ppc) * b.unitCost;
        if (bRate > 0 && rate > 0) {
          inventorySypFxEffectUSD += costSYP * (1 / rate - 1 / bRate);
        }
      }
    }
  }

  // b) Unpaid Customer Receivables in SYP (comparing historical rate -> valuation rate)
  let customerReceivablesSypFxEffectUSD = 0;
  if (defaultSettingsExchangeRate > 0 && rate > 0) {
    customerReceivablesSypFxEffectUSD =
      recon.customerReceivablesSYP * (1 / rate - 1 / defaultSettingsExchangeRate);
  }

  // c) Unpaid Supplier Payables in SYP (comparing historical rate -> valuation rate)
  let supplierPayablesSypFxEffectUSD = 0;
  if (defaultSettingsExchangeRate > 0 && rate > 0) {
    supplierPayablesSypFxEffectUSD =
      -recon.supplierDebtSYP * (1 / rate - 1 / defaultSettingsExchangeRate);
  }

  // d) Net SYP Cash Revaluation from valuation rate shift (vs historical settings rate)
  let cashSypFxEffectUSD = 0;
  if (defaultSettingsExchangeRate > 0 && rate > 0) {
    cashSypFxEffectUSD = recon.cashSYP * (1 / rate - 1 / defaultSettingsExchangeRate);
  }

  // e) Other/Personal SYP Receivables - Payables valuation shift
  let otherDebtsSypFxEffectUSD = 0;
  if (defaultSettingsExchangeRate > 0 && rate > 0) {
    const netOtherSYP =
      (recon.combinedOtherAndPersonalReceivablesSYP || 0) -
      (recon.combinedOtherAndPersonalPayablesSYP || 0) -
      (recon.accruedExpensesSYP || 0);
    otherDebtsSypFxEffectUSD = netOtherSYP * (1 / rate - 1 / defaultSettingsExchangeRate);
  }

  // f) Cross-currency USD Purchases & Cross-currency Payments FX difference vs defaultSettingsExchangeRate
  let usdPurchasesFxEffectUSD = 0;
  for (const up of deps.usdPurchases.filter((u) => isBeforeDate(u.date || u.createdAt))) {
    if (defaultSettingsExchangeRate > 0) {
      // At defaultSettingsExchangeRate, spending costSYP cost (costSYP / defaultRate) USD to acquire amountUSD
      usdPurchasesFxEffectUSD += up.amountUSD - up.costSYP / defaultSettingsExchangeRate;
    }
  }

  let crossCurrencySettlementFxEffectUSD = 0;
  for (const pur of filteredPurAll) {
    const purRate = pur.invoiceExchangeRate || defaultSettingsExchangeRate;
    if (pur.allocation && purRate > 0 && defaultSettingsExchangeRate > 0) {
      // SYP paid above/below defaultSettingsExchangeRate when settling USD portions
      if (pur.allocation.allocatedToUSDPortionFromExcessSYP > 0 && pur.allocation.excessPaidSYP > 0) {
        crossCurrencySettlementFxEffectUSD +=
          pur.allocation.allocatedToUSDPortionFromExcessSYP -
          pur.allocation.excessPaidSYP / defaultSettingsExchangeRate;
      }
      // Or USD paid covering SYP portion
      const sypShortfallCoveredByUSD = Math.max(
        0,
        (pur.totalSYP || 0) / purRate - (pur.paidSYP || 0) / purRate
      );
      if ((pur.paidUSD || 0) > (pur.totalUSD || 0) && sypShortfallCoveredByUSD > 0) {
        // Already reflected via purRate vs defaultRate
      }
    }
  }
  for (const cp of deps.customerPayments.filter((c) => isBeforeDate(c.date || c.createdAt))) {
    if (cp.allocation && cp.currency === 'SYP' && cp.allocation.usdDebtCovered > 0 && cp.exchangeRate) {
      // Collected SYP covering USD debt at cp.exchangeRate instead of defaultSettingsExchangeRate
      crossCurrencySettlementFxEffectUSD +=
        cp.amount / defaultSettingsExchangeRate - cp.allocation.usdDebtCovered;
    } else if (cp.allocation && cp.currency === 'USD' && cp.allocation.sypDebtCovered > 0 && cp.exchangeRate) {
      crossCurrencySettlementFxEffectUSD +=
        cp.allocation.sypDebtCovered / defaultSettingsExchangeRate - cp.amount;
    }
  }
  for (const st of filteredSuppTxAll) {
    if (st.type === 'currency_settlement' && st.settlementDetails) {
      const sd = st.settlementDetails;
      if (sd.fromCurrency === 'SYP' && sd.toCurrency === 'USD') {
        crossCurrencySettlementFxEffectUSD +=
          sd.toAmount - sd.fromAmount / defaultSettingsExchangeRate;
      } else if (sd.fromCurrency === 'USD' && sd.toCurrency === 'SYP') {
        crossCurrencySettlementFxEffectUSD +=
          sd.toAmount / defaultSettingsExchangeRate - sd.fromAmount;
      }
    }
  }

  const explicitFxEffectUSD = round2(
    cashSypFxEffectUSD +
      customerReceivablesSypFxEffectUSD +
      supplierPayablesSypFxEffectUSD +
      inventorySypFxEffectUSD +
      otherDebtsSypFxEffectUSD +
      usdPurchasesFxEffectUSD +
      crossCurrencySettlementFxEffectUSD
  );

  // --------------------------------------------------------------------------
  // 7. True Cumulative Net Project Worth & Cumulative Profit/Loss
  // --------------------------------------------------------------------------
  const totalAssetsUSD = round2(recon.totalAssetsUSD);
  const totalLiabilitiesUSD = round2(recon.totalLiabilitiesUSD);
  const netProjectWorthUSD = round2(totalAssetsUSD - totalLiabilitiesUSD);
  const uncapitalizedOpeningEquityUSD = 0;
  const totalWithdrawalsUSD = round2(recon.totalWithdrawalsUSD);

  // Strict Agreed Cumulative P&L Equation (no hidden adjustments outside displayed items):
  // Cumulative P&L = (Net Project Worth + Total Withdrawals) - Net Paid-In Capital
  const cumulativeProfitLossUSD = round2(
    netProjectWorthUSD + totalWithdrawalsUSD - netPaidCapitalUSD
  );

  let status: ValuationStatus = 'breakeven';
  let statusLabelAr: 'المشروع رابح' | 'المشروع خاسر' | 'المشروع متعادل' = 'المشروع متعادل';
  if (cumulativeProfitLossUSD > 0.01) {
    status = 'profitable';
    statusLabelAr = 'المشروع رابح';
  } else if (cumulativeProfitLossUSD < -0.01) {
    status = 'loss';
    statusLabelAr = 'المشروع خاسر';
  }

  const profitMarginOnCapitalPercent =
    netPaidCapitalUSD > 0 ? round2((cumulativeProfitLossUSD / netPaidCapitalUSD) * 100) : null;

  const invoiceDiscountsAndResidualUSD = round2(
    cumulativeProfitLossUSD - (operatingProfitUSD + totalAuditImpactUSD + explicitFxEffectUSD)
  );

  // Honest Missing-Data Warnings (never fabricate missing costs or capital)
  const zeroCostStockedProducts = activeProducts.filter(
    (p) => safeNum(p.totalPiecesInStock) > 0 && safeNum(p.purchaseCost) <= 0
  );
  if (zeroCostStockedProducts.length > 0) {
    dataWarningsAr.push(
      `يوجد (${zeroCostStockedProducts.length}) صنف بالمخزون دون تكلفة شراء مسجلة (مقيّم بقيمة $0 دون افتراض أرقام وهمية).`
    );
  }
  const hasAnyActivity =
    deps.invoices.length > 0 ||
    deps.purchases.length > 0 ||
    deps.cashLedger.length > 0 ||
    activeProducts.some((p) => safeNum(p.totalPiecesInStock) > 0);
  if (
    hasAnyActivity &&
    netPaidCapitalUSD === 0 &&
    filteredCapTxs.length === 0 &&
    safeNum(settings.partnerCapitalUSD) === 0
  ) {
    dataWarningsAr.push(
      'لم يتم تسجيل رأس مال ابتدائي أو حركات رأس مال في قسم الشركاء بعد؛ قد تظهر صافي القيمة كربح كامل حتى إدخال رأس المال الفعلي.'
    );
  }

  // Build Drilldown Dictionary
  const drilldowns: Record<string, ValuationDrilldownGroup> = {
    cash: {
      key: 'cash',
      title: 'تفاصيل النقدية في الصندوق (دولار + ليرة)',
      subtitle: 'الرصيد الافتتاحي وكافة الحركات النقدية الفعلية',
      totalUSD: round2(recon.cashInUSD),
      items: cashDrillItems,
    },
    inventory: {
      key: 'inventory',
      title: 'تفاصيل المخزون بسعر التكلفة التاريخية',
      subtitle: 'تقييم البضاعة بسعر الشراء الحقيقي (FIFO) — بدون سعر البيع',
      totalUSD: round2(recon.inventoryInUSD),
      items: inventoryDrillItems,
    },
    customer_receivables: {
      key: 'customer_receivables',
      title: 'ديون الزبائن المستحقة للمشروع',
      subtitle: 'الذمم المدينة بالليرة السورية والدولار الأمريكي',
      totalUSD: round2(recon.customerReceivablesInUSD),
      items: custReceivableDrillItems,
    },
    other_receivables: {
      key: 'other_receivables',
      title: 'الذمم والديون الأخرى التي للمشروع',
      subtitle: 'مستحقات المشروع لدى الغير (يستبعد الديون الخاصة خارج المشروع)',
      totalUSD: round2(recon.combinedOtherAndPersonalReceivablesInUSD || 0),
      items: otherReceivablesDrillItems,
    },
    supplier_advances: {
      key: 'supplier_advances',
      title: 'السلف والرصيد الدائن لنا عند الموردين',
      totalUSD: round2(recon.supplierAdvancesInUSD || 0),
      items: suppAdvDrillItems,
    },
    equipment_assets: {
      key: 'equipment_assets',
      title: 'معدات وتجهيزات مملوكة للمشروع',
      subtitle: 'تجهيزات وأصول مملوكة تم تسجيلها ضمن أصول المشروع دون حذف التزامها',
      totalUSD: round2(recon.equipmentAndFixedAssetsUSD || 0),
      items: equipmentAssetDrillItems,
    },
    supplier_debts: {
      key: 'supplier_debts',
      title: 'ديون الموردين المستحقة على المشروع',
      totalUSD: round2(recon.supplierDebtInUSD),
      items: suppDebtDrillItems,
    },
    other_payables: {
      key: 'other_payables',
      title: 'القروض والالتزامات التي على المشروع',
      subtitle: 'التزامات المشروع للغير والدائنين',
      totalUSD: round2(recon.combinedOtherAndPersonalPayablesInUSD || 0),
      items: otherPayablesDrillItems,
    },
    accrued_expenses: {
      key: 'accrued_expenses',
      title: 'المصاريف المستحقة غير المدفوعة',
      subtitle: 'مصاريف مسجلة في الأرباح والالتزامات ولم تدفع نقداً من الصندوق بعد',
      totalUSD: accruedExpensesInUSD,
      items: accruedDrillItems,
    },
    customer_credits: {
      key: 'customer_credits',
      title: 'الأرصدة الدائنة للزبائن (سلف مدفوعة مقدماً)',
      totalUSD: round2(recon.customerCreditsInUSD || 0),
      items: custCreditDrillItems,
    },
    capital: {
      key: 'capital',
      title: 'حركات رأس المال (الأصلي + الإضافي - المسترد)',
      totalUSD: netPaidCapitalUSD,
      items: capitalDrillItems,
    },
    withdrawals: {
      key: 'withdrawals',
      title: 'مسحوبات صاحب المشروع والشريك (نقداً وبضاعة بالتكلفة)',
      totalUSD: totalWithdrawalsUSD,
      items: withdrawalsDrillItems,
    },
    sales_profit: {
      key: 'sales_profit',
      title: 'تحليل أرباح فواتير البيع (المبيعات − تكلفة FIFO)',
      totalUSD: grossSalesProfitUSD,
      items: salesDrillItems,
    },
    expenses: {
      key: 'expenses',
      title: 'كافة المصاريف (التشغيلية المدفوعة + المستحقة + الخاصة)',
      totalUSD: totalExpensesInUSD,
      items: allExpensesDrillItems,
    },
    audits: {
      key: 'audits',
      title: 'فروقات الجرد الفعلي للمخزون والصندوق',
      totalUSD: totalAuditImpactUSD,
      items: auditDrillItems,
    },
  };

  return {
    timestamp: new Date().toISOString(),
    asOfDate: effectiveAsOf,
    exchangeRate: rate,
    defaultSettingsExchangeRate,
    completeness,
    missingFields,
    missingFieldLabelsAr,
    completenessMessage,
    dataWarningsAr,
    mainResult: {
      status,
      statusLabelAr,
      cumulativeProfitLossUSD,
      cumulativeProfitLossSYP: Math.round(cumulativeProfitLossUSD * rate),
      profitMarginOnCapitalPercent,
      netProjectWorthUSD,
      netProjectWorthSYP: Math.round(netProjectWorthUSD * rate),
      totalAssetsUSD,
      totalLiabilitiesUSD,
      netInvestedCapitalUSD: netPaidCapitalUSD,
      uncapitalizedOpeningEquityUSD,
      totalWithdrawalsUSD,
    },
    assets: {
      cashUSD: round2(recon.cashUSD),
      cashSYP: Math.round(recon.cashSYP),
      cashSYPInUSD: round2(rate > 0 ? recon.cashSYP / rate : 0),
      cashTotalInUSD: round2(recon.cashInUSD),
      inventoryCostUSD: round2(recon.inventoryCostUSD),
      inventoryCostSYP: Math.round(recon.inventoryCostSYP),
      inventoryCostSYPInUSD: round2(rate > 0 ? recon.inventoryCostSYP / rate : 0),
      inventoryTotalCostInUSD: round2(recon.inventoryInUSD),
      inventorySystemTotalCostInUSD: round2(recon.inventoryInUSD),
      inventoryPhysicalAuditLastDate: latestStockSession?.date,
      inventoryPhysicalCountedCostInUSD: hasAnyPhysicalCount
        ? round2(inventoryPhysicalCountedCostInUSD)
        : null,
      inventoryPhysicalVarianceUSD: hasAnyPhysicalCount
        ? round2(inventoryPhysicalCountedCostInUSD - recon.inventoryInUSD)
        : 0,
      customerReceivablesSYP: Math.round(recon.customerReceivablesSYP),
      customerReceivablesUSD: round2(recon.customerReceivablesUSD),
      customerReceivablesInUSD: round2(recon.customerReceivablesInUSD),
      otherAndPersonalReceivablesSYP: Math.round(recon.combinedOtherAndPersonalReceivablesSYP || 0),
      otherAndPersonalReceivablesUSD: round2(recon.combinedOtherAndPersonalReceivablesUSD || 0),
      otherAndPersonalReceivablesInUSD: round2(recon.combinedOtherAndPersonalReceivablesInUSD || 0),
      supplierAdvancesSYP: Math.round(recon.supplierAdvancesSYP || 0),
      supplierAdvancesUSD: round2(recon.supplierAdvancesUSD || 0),
      supplierAdvancesInUSD: round2(recon.supplierAdvancesInUSD || 0),
      equipmentAndFixedAssetsUSD: round2(recon.equipmentAndFixedAssetsUSD || 0),
      totalAssetsUSD,
      totalAssetsSYP: Math.round(totalAssetsUSD * rate),
    },
    liabilities: {
      supplierDebtUSD: round2(recon.supplierDebtUSD),
      supplierDebtSYP: Math.round(recon.supplierDebtSYP),
      supplierDebtSYPInUSD: round2(rate > 0 ? recon.supplierDebtSYP / rate : 0),
      supplierDebtInUSD: round2(recon.supplierDebtInUSD),
      otherAndPersonalPayablesSYP: Math.round(recon.combinedOtherAndPersonalPayablesSYP || 0),
      otherAndPersonalPayablesUSD: round2(recon.combinedOtherAndPersonalPayablesUSD || 0),
      otherAndPersonalPayablesInUSD: round2(recon.combinedOtherAndPersonalPayablesInUSD || 0),
      accruedExpensesSYP: Math.round(accruedExpensesSYP),
      accruedExpensesUSD: round2(accruedExpensesUSD),
      accruedExpensesInUSD,
      customerCreditsSYP: Math.round(recon.customerCreditsSYP || 0),
      customerCreditsUSD: round2(recon.customerCreditsUSD || 0),
      customerCreditsInUSD: round2(recon.customerCreditsInUSD || 0),
      totalLiabilitiesUSD,
      totalLiabilitiesSYP: Math.round(totalLiabilitiesUSD * rate),
    },
    capitalAndWithdrawals: {
      originalCapitalUSD,
      additionalCapitalUSD,
      capitalRepaymentsUSD,
      netPaidCapitalUSD,
      uncapitalizedOpeningEquityUSD,
      abdallahCashSYP: Math.round(recon.abdallahCashWithdrawalsSYP),
      abdallahCashUSD: round2(recon.abdallahCashWithdrawalsUSD),
      abdallahGoodsSYP: Math.round(recon.abdallahGoodsWithdrawalsSYP),
      abdallahGoodsUSD: round2(recon.abdallahGoodsWithdrawalsUSD),
      abdallahOpeningSYP: Math.round(recon.abdallahOpeningWithdrawalsSYP || 0),
      abdallahOpeningUSD: round2(recon.abdallahOpeningWithdrawalsUSD || 0),
      abdallahTotalWithdrawalsUSD: round2(recon.abdallahTotalWithdrawalsUSD),
      partnerName: settings.partnerName || 'الشريك',
      partnerCashSYP: Math.round(recon.partnerCashWithdrawalsSYP),
      partnerCashUSD: round2(recon.partnerCashWithdrawalsUSD),
      partnerGoodsSYP: Math.round(recon.partnerGoodsWithdrawalsSYP),
      partnerGoodsUSD: round2(recon.partnerGoodsWithdrawalsUSD),
      partnerOpeningSYP: Math.round(recon.partnerOpeningWithdrawalsSYP || 0),
      partnerOpeningUSD: round2(recon.partnerOpeningWithdrawalsUSD || 0),
      partnerTotalWithdrawalsUSD: round2(recon.partnerTotalWithdrawalsUSD),
      totalWithdrawalsUSD,
    },
    profitBreakdown: {
      grossSalesRevenueUSD: round2(netSalesRevenueUSD),
      fifoCogsUSD: round2(fifoCogsUSD),
      grossSalesProfitUSD,
      paidExpensesSYP: Math.round(paidExpensesSYP),
      paidExpensesUSD: round2(paidExpensesUSD),
      paidExpensesInUSD,
      accruedExpensesSYP: Math.round(accruedExpensesSYP),
      accruedExpensesUSD: round2(accruedExpensesUSD),
      accruedExpensesInUSD,
      specialExpensesSYP: Math.round(specialExpensesSYP),
      specialExpensesUSD: round2(specialExpensesUSD),
      specialExpensesInUSD,
      creditEquipmentAndRentalExpensesInUSD,
      totalExpensesInUSD,
      operatingProfitUSD,
      inventoryAuditImpactUSD,
      cashAuditImpactUSD,
      totalAuditImpactUSD,
      explicitFxEffectUSD,
      fxDetails: {
        cashSypFxEffectUSD: round2(cashSypFxEffectUSD),
        customerReceivablesSypFxEffectUSD: round2(customerReceivablesSypFxEffectUSD),
        supplierPayablesSypFxEffectUSD: round2(supplierPayablesSypFxEffectUSD),
        inventorySypFxEffectUSD: round2(inventorySypFxEffectUSD),
        otherDebtsSypFxEffectUSD: round2(otherDebtsSypFxEffectUSD),
        usdPurchasesFxEffectUSD: round2(usdPurchasesFxEffectUSD),
        crossCurrencySettlementFxEffectUSD: round2(crossCurrencySettlementFxEffectUSD),
      },
      invoiceDiscountsAndResidualUSD,
      analyzedTotalProfitUSD: cumulativeProfitLossUSD,
      excludedNonProjectDebtsCount,
    },
    inventoryComparison,
    drilldowns,
  };
}
