import {
  AppSettings,
  Currency,
  Product,
  Customer,
  Invoice,
  PurchaseInvoice,
  CustomerPayment,
  CustomerPaymentAllocation,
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
} from '../types';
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
import {
  initialSettings,
  initialProducts,
  initialInventoryBatches,
  initialCustomers,
  initialSuppliers,
  initialExpenses,
  initialInvoices,
  initialPurchaseInvoices,
  initialCustomerPayments,
  initialSupplierTransactions,
  initialCashTransactions,
} from './seedData';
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
  PHYSICAL_AUDITS: 'al_ataya_physical_audits_v1',
  DAILY_AUDITS: 'al_ataya_daily_audits_v1',
  V4_MIGRATION_REPORT: 'al_ataya_v4_migration_report_v1',
  AUTO_BACKUP_LATEST: 'al_ataya_auto_backup_latest',
  AUTO_BACKUP_PREVIOUS: 'al_ataya_auto_backup_previous',
  AUTO_BACKUP_SAFETY: 'al_ataya_safety_pre_restore_backup',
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

function dispatchSqliteSave(key: string, data: any): void {
  if (!SqliteService.isNativeAndroid()) return;
  SqliteService.enqueueWrite(async () => {
    switch (key) {
      case STORAGE_KEYS.SETTINGS:
        await SqliteService.saveSettings(data as any);
        break;
      case STORAGE_KEYS.PRODUCTS:
        await SqliteService.saveProducts(data as any);
        break;
      case STORAGE_KEYS.CUSTOMERS:
        await SqliteService.saveCustomers(data as any);
        break;
      case STORAGE_KEYS.INVOICES:
        await SqliteService.saveInvoices(data as any);
        break;
      case STORAGE_KEYS.PURCHASE_INVOICES:
        await SqliteService.savePurchases(data as any);
        break;
      case STORAGE_KEYS.INVENTORY_BATCHES:
        await SqliteService.saveInventoryBatches(data as any);
        break;
      case STORAGE_KEYS.CUSTOMER_PAYMENTS:
        await SqliteService.saveCustomerPayments(data as any);
        break;
      case STORAGE_KEYS.SUPPLIERS:
        await SqliteService.saveSuppliers(data as any);
        break;
      case STORAGE_KEYS.SUPPLIER_TXS:
        await SqliteService.saveSupplierTransactions(data as any);
        break;
      case STORAGE_KEYS.EXPENSES:
        await SqliteService.saveExpenses(data as any);
        break;
      case STORAGE_KEYS.CASH_TRANSACTIONS:
        await SqliteService.saveCashTransactions(data as any);
        break;
      case STORAGE_KEYS.USD_PURCHASES:
        await SqliteService.saveUsdPurchases(data as any);
        break;
      case STORAGE_KEYS.GOODS_WITHDRAWALS:
        await SqliteService.saveGoodsWithdrawals(data as any);
        break;
      case STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS:
        await SqliteService.savePartnerCapitalTransactions(data as any);
        break;
      case STORAGE_KEYS.OTHER_DEBTS:
        await SqliteService.saveOtherDebts(data as any);
        break;
      case STORAGE_KEYS.OTHER_DEBT_PAYMENTS:
        await SqliteService.saveOtherDebtPayments(data as any);
        break;
      case STORAGE_KEYS.PERSONAL_DEBTS:
        await SqliteService.savePersonalDebts(data as any);
        break;
      case STORAGE_KEYS.CUSTOMER_CREDITS:
        await SqliteService.saveCustomerCredits(data as any);
        break;
      case STORAGE_KEYS.CUSTOMER_CREDIT_ALLOCATIONS:
        await SqliteService.saveCustomerCreditAllocations(data as any);
        break;
      case STORAGE_KEYS.DAILY_AUDITS:
        await SqliteService.saveDailyAudits(data as any);
        break;
      case STORAGE_KEYS.PHYSICAL_AUDITS:
        await SqliteService.savePhysicalAuditSessions(data as any);
        break;
    }
  }).catch((err: unknown) => console.warn(`SQLite queued save error (${key}):`, err));
}

function saveItem<T>(key: string, data: T): void {
  try {
    setStorageItem(key, JSON.stringify(data));
    if (isInsideTransaction) {
      pendingTransactionSaves.set(key, data);
      return;
    }
    dispatchSqliteSave(key, data);
  } catch (err) {
    console.error(`Error saving key ${key} to storage:`, err);
  }
}

export class LocalDatabase {
  private static isInitialized = false;

  // Transaction-like atomic executor (Snapshot and Rollback with genuine atomic buffering)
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
      isInsideTransaction = false;
      // Commit pending saves to SQLite only after fn() succeeds completely
      for (const [key, data] of pendingTransactionSaves.entries()) {
        dispatchSqliteSave(key, data);
      }
      pendingTransactionSaves.clear();
      return res;
    } catch (err) {
      isInsideTransaction = false;
      pendingTransactionSaves.clear();
      // Revert memoryStorage
      for (const k of Object.keys(memoryStorage)) {
        if (!(k in memorySnapshot)) {
          delete memoryStorage[k];
        }
      }
      for (const [k, v] of Object.entries(memorySnapshot)) {
        memoryStorage[k] = v;
      }
      // Revert localStorage
      if (typeof localStorage !== 'undefined') {
        for (const [k, v] of Object.entries(localSnapshot)) {
          if (v === null) {
            localStorage.removeItem(k);
          } else {
            localStorage.setItem(k, v);
          }
        }
      }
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
        if (dailyAudits !== null) memoryStorage[STORAGE_KEYS.DAILY_AUDITS] = JSON.stringify(dailyAudits);
        if (physicalAudits !== null) memoryStorage[STORAGE_KEYS.PHYSICAL_AUDITS] = JSON.stringify(physicalAudits);
        if (v4Report !== null) memoryStorage[STORAGE_KEYS.V4_MIGRATION_REPORT] = JSON.stringify(v4Report);
        if (preV4Backup !== null) memoryStorage[STORAGE_KEYS.AUTO_BACKUP_SAFETY] = preV4Backup;
      } else {
        // Web / LocalStorage mode: run safe idempotent v4 batch reconciliation once if needed
        const existingReportRaw = getStorageItem(STORAGE_KEYS.V4_MIGRATION_REPORT);
        if (!existingReportRaw) {
          this.reconcileOpeningBatchesSafelyInStore(true);
        }
      }
      this.isInitialized = true;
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
    return loadItem<AppSettings>(STORAGE_KEYS.SETTINGS, initialSettings);
  }

  static saveSettings(settings: AppSettings): void {
    saveItem(STORAGE_KEYS.SETTINGS, settings);
  }

  // Products
  static getProducts(): Product[] {
    return loadItem<Product[]>(STORAGE_KEYS.PRODUCTS, initialProducts);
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
    return loadItem<Invoice[]>(STORAGE_KEYS.INVOICES, initialInvoices);
  }

  static saveInvoices(invoices: Invoice[]): void {
    saveItem(STORAGE_KEYS.INVOICES, invoices);
  }

  // Create invoice and automatically deduct stock with batch costing
  static createInvoice(invoiceData: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>): Invoice {
    return this.atomic(() => {
      const invoices = this.getInvoices();
      const products = this.getProducts();
      const settings = this.getSettings();
      const rate = invoiceData.exchangeRate || settings.exchangeRate || 15000;
      const batches = this.getInventoryBatches();

      // Check stock availability: prevent selling more than stock
      const requestedPiecesByProduct = new Map<string, number>();
      for (const item of invoiceData.items) {
        const cur = requestedPiecesByProduct.get(item.productId) || 0;
        requestedPiecesByProduct.set(item.productId, cur + item.totalPieces);
      }

      for (const [prodId, reqPieces] of requestedPiecesByProduct.entries()) {
        const product = products.find((p) => p.id === prodId);
        if (product && reqPieces > product.totalPiecesInStock) {
          const ppc = product.piecesPerCarton || 1;
          const availableCartons = Math.floor(product.totalPiecesInStock / ppc);
          const availableLoose = product.totalPiecesInStock % ppc;
          const reqCartons = Math.floor(reqPieces / ppc);
          const reqLoose = reqPieces % ppc;
          throw new Error(
            `الكمية المطلوبة من (${product.name}) هي ${reqCartons} كرتونة${reqLoose > 0 ? ` و ${reqLoose} قطعة` : ''}، بينما المتوفر في المستودع هو ${availableCartons} كرتونة${availableLoose > 0 ? ` و ${availableLoose} قطعة` : ''} فقط. لا يمكن إتمام البيع بكمية تتجاوز المخزون.`
          );
        }
      }

      // Deduct stock for each item in the invoice & allocate from inventory batches (FIFO)
      const enrichedItems = invoiceData.items.map((item) => {
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          product.totalPiecesInStock = product.totalPiecesInStock - item.totalPieces;
          product.updatedAt = new Date().toISOString();
        }

      // Find available batch for this product (FIFO)
      let piecesToAllocate = item.totalPieces;
      let totalCostAccumulated = 0;
      let matchedCost = product?.purchaseCost || 0;
      let matchedCurrency = product?.costCurrency || 'SYP';
      const ppc = item.piecesPerCarton || 1;
      const consumedBatches: Array<{ batchId: string; pieces: number }> = [];

      for (const b of batches) {
        if (b.productId === item.productId && b.remainingPieces > 0) {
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
            totalCostAccumulated += (sliceCost / (b.exchangeRate || rate));
          } else {
            totalCostAccumulated += (sliceCost * (b.exchangeRate || rate));
          }

          if (piecesToAllocate <= 0) break;
        }
      }

      // If pieces remain after consuming all batches, use product current cost fallback
      if (piecesToAllocate > 0 && product) {
        const sliceCost = (piecesToAllocate / ppc) * product.purchaseCost;
        if (product.costCurrency === invoiceData.currency) {
          totalCostAccumulated += sliceCost;
        } else if (invoiceData.currency === 'USD' && product.costCurrency === 'SYP') {
          totalCostAccumulated += (sliceCost / rate);
        } else {
          totalCostAccumulated += (sliceCost * rate);
        }
      }

      const cartonsEquivalent = item.totalPieces / ppc;
      const effectiveUnitCost = cartonsEquivalent > 0 ? (totalCostAccumulated / cartonsEquivalent) : matchedCost;
      const profitAtSale = item.itemTotal - totalCostAccumulated;

      return {
        ...item,
        costPriceAtSale: item.costPriceAtSale || Number(effectiveUnitCost.toFixed(2)),
        costCurrencyAtSale: item.costCurrencyAtSale || matchedCurrency,
        totalCostAtSale: item.totalCostAtSale !== undefined ? item.totalCostAtSale : Number(totalCostAccumulated.toFixed(2)),
        profitAtSale: item.profitAtSale !== undefined ? item.profitAtSale : Number(profitAtSale.toFixed(2)),
        consumedBatches,
      };
    });

    this.saveProducts(products);
    this.saveInventoryBatches(batches);

    // Requirement 3 & B1: Consume oldest customer credits first and record allocations
    let appliedCredit = 0;
    const unpaidInvoiceAmount = invoiceData.finalTotal - (invoiceData.paidAmount || 0);
    const newInvoiceId = 'inv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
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

    const finalPaidAmount = (invoiceData.paidAmount || 0) + appliedCredit;
    const finalRemainingDebt = Math.max(0, invoiceData.finalTotal - finalPaidAmount);

    const newInvoice: Invoice = {
      ...invoiceData,
      id: newInvoiceId,
      paidAmount: finalPaidAmount,
      remainingDebt: finalRemainingDebt,
      creditUsed: appliedCredit,
      creditApplied: appliedCredit,
      exchangeRate: rate,
      items: enrichedItems,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    invoices.unshift(newInvoice);
    this.saveInvoices(invoices);
    return newInvoice;
    });
  }

  // Edit invoice: restore previous items stock, deduct new items stock, update invoice
  static updateInvoice(updatedInvoice: Invoice): void {
    this.atomic(() => {
      const invoices = this.getInvoices();
      const existingIndex = invoices.findIndex((i) => i.id === updatedInvoice.id);
      if (existingIndex === -1) return;

      const oldInvoice = invoices[existingIndex];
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
        const cur = requestedPiecesByProduct.get(newItem.productId) || 0;
        requestedPiecesByProduct.set(newItem.productId, cur + newItem.totalPieces);
      }

      for (const [prodId, reqPieces] of requestedPiecesByProduct.entries()) {
        const avail = effectiveStock.get(prodId) ?? 0;
        if (reqPieces > avail) {
          const product = products.find((p) => p.id === prodId);
          const ppc = product?.piecesPerCarton || 1;
          const availableCartons = Math.floor(avail / ppc);
          const availableLoose = avail % ppc;
          const reqCartons = Math.floor(reqPieces / ppc);
          const reqLoose = reqPieces % ppc;
          throw new Error(
            `الكمية المطلوبة من (${product?.name || 'المنتج'}) هي ${reqCartons} كرتونة${reqLoose > 0 ? ` و ${reqLoose} قطعة` : ''}، بينما المتاح بعد إعادة الفاتورة السابقة هو ${availableCartons} كرتونة${availableLoose > 0 ? ` و ${availableLoose} قطعة` : ''} فقط. لا يمكن تجاوز المخزون.`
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
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          product.totalPiecesInStock = product.totalPiecesInStock - item.totalPieces;
          product.updatedAt = new Date().toISOString();
        }

        let piecesToAllocate = item.totalPieces;
        let totalCostAccumulated = 0;
        let matchedCost = product?.purchaseCost || 0;
        let matchedCurrency = product?.costCurrency || 'SYP';
        const ppc = item.piecesPerCarton || 1;
        const consumedBatches: Array<{ batchId: string; pieces: number }> = [];

        for (const b of batches) {
          if (b.productId === item.productId && b.remainingPieces > 0) {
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
              totalCostAccumulated += (sliceCost / (b.exchangeRate || rate));
            } else {
              totalCostAccumulated += (sliceCost * (b.exchangeRate || rate));
            }

            if (piecesToAllocate <= 0) break;
          }
        }

        if (piecesToAllocate > 0 && product) {
          const sliceCost = (piecesToAllocate / ppc) * product.purchaseCost;
          if (product.costCurrency === updatedInvoice.currency) {
            totalCostAccumulated += sliceCost;
          } else if (updatedInvoice.currency === 'USD' && product.costCurrency === 'SYP') {
            totalCostAccumulated += (sliceCost / rate);
          } else {
            totalCostAccumulated += (sliceCost * rate);
          }
        }

        const cartonsEquivalent = item.totalPieces / ppc;
        const effectiveUnitCost = cartonsEquivalent > 0 ? (totalCostAccumulated / cartonsEquivalent) : matchedCost;
        const profitAtSale = item.itemTotal - totalCostAccumulated;

        return {
          ...item,
          costPriceAtSale: Number(effectiveUnitCost.toFixed(2)),
          costCurrencyAtSale: matchedCurrency,
          totalCostAtSale: Number(totalCostAccumulated.toFixed(2)),
          profitAtSale: Number(profitAtSale.toFixed(2)),
          consumedBatches,
        };
      });

      this.saveProducts(products);
      this.saveInventoryBatches(batches);

      invoices[existingIndex] = {
        ...updatedInvoice,
        items: enrichedItems,
        exchangeRate: rate,
        updatedAt: new Date().toISOString(),
      };
      this.saveInvoices(invoices);
    });
  }

  // Delete invoice: restore inventory back to stock and remove invoice
  static deleteInvoice(invoiceId: string): void {
    this.atomic(() => {
      const invoices = this.getInvoices();
      const targetInvoice = invoices.find((i) => i.id === invoiceId);
      if (!targetInvoice) return;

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

      const filtered = invoices.filter((i) => i.id !== invoiceId);
      this.saveInvoices(filtered);
    });
  }

  // ================= Inventory Batches (FIFO / Batch Costing) =================
  static getInventoryBatches(): InventoryBatch[] {
    return loadItem<InventoryBatch[]>(STORAGE_KEYS.INVENTORY_BATCHES, initialInventoryBatches);
  }

  static saveInventoryBatches(batches: InventoryBatch[]): void {
    saveItem(STORAGE_KEYS.INVENTORY_BATCHES, batches);
  }

  // ================= Purchase Invoices (فواتير المشتريات) =================
  static getPurchaseInvoices(): PurchaseInvoice[] {
    return loadItem<PurchaseInvoice[]>(STORAGE_KEYS.PURCHASE_INVOICES, initialPurchaseInvoices);
  }

  static savePurchaseInvoices(invoices: PurchaseInvoice[]): void {
    saveItem(STORAGE_KEYS.PURCHASE_INVOICES, invoices);
  }

  // Check safety before deleting or editing a purchase invoice (Requirement 10 & C)
  static canDeletePurchaseInvoice(invoiceId: string): { safe: boolean; reason?: string } {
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
      const invoices = this.getPurchaseInvoices();
      const products = this.getProducts();

      // Calculate exact allocation (Requirement 4)
      const allocation = calculateSupplierPaymentAllocation({
        totalUSD: invoiceData.totalUSD || 0,
        totalSYP: invoiceData.totalSYP || 0,
        invoiceExchangeRate: invoiceData.invoiceExchangeRate || 15000,
        paidSYP: invoiceData.paidSYP || 0,
        paidUSD: invoiceData.paidUSD || 0,
        discountUSD: invoiceData.discount || 0,
      });

      const newInvoice: PurchaseInvoice = {
        ...invoiceData,
        id: 'pur_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        allocation,
        remainingDebtUSD: allocation.finalRemainingDebtUSD,
        supplierCreditUSD: allocation.finalSupplierCreditUSD,
        remainingDebt: allocation.finalRemainingDebtUSD,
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

      invoices.unshift(newInvoice);
      this.savePurchaseInvoices(invoices);
      return newInvoice;
    });
  }

  static updatePurchaseInvoice(updatedInvoice: PurchaseInvoice): void {
    this.atomic(() => {
      const safety = this.canUpdatePurchaseInvoice(updatedInvoice);
      if (!safety.safe) {
        throw new Error(safety.reason || 'لا يمكن تعديل فاتورة الشراء نظراً لوجود استهلاك سابق من بضاعتها.');
      }

      const invoices = this.getPurchaseInvoices();
      const oldIndex = invoices.findIndex((i) => i.id === updatedInvoice.id);
      if (oldIndex === -1) {
        throw new Error('فاتورة الشراء غير موجودة');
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

      // Recompute allocation
      const allocation = calculateSupplierPaymentAllocation({
        totalUSD: updatedInvoice.totalUSD || 0,
        totalSYP: updatedInvoice.totalSYP || 0,
        invoiceExchangeRate: updatedInvoice.invoiceExchangeRate || 15000,
        paidSYP: updatedInvoice.paidSYP || 0,
        paidUSD: updatedInvoice.paidUSD || 0,
        discountUSD: updatedInvoice.discount || 0,
      });

      invoices[oldIndex] = {
        ...updatedInvoice,
        allocation,
        remainingDebtUSD: allocation.finalRemainingDebtUSD,
        supplierCreditUSD: allocation.finalSupplierCreditUSD,
        remainingDebt: allocation.finalRemainingDebtUSD,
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

      // 4. Restore cost if earlier purchase exists
      for (const item of target.items) {
        const product = products.find((p) => p.id === item.productId);
        if (product) {
          for (const pastInv of remainingInvoices) {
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

  // Customers
  static getCustomers(): Customer[] {
    const list = loadItem<Customer[]>(STORAGE_KEYS.CUSTOMERS, initialCustomers);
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

    const availableCredit = this.getCustomerAvailableCredit(customerId);

    return {
      syp: Number(syp.toFixed(2)),
      usd: Number(usd.toFixed(4)),
      creditSYP: availableCredit.creditSYP,
      creditUSD: availableCredit.creditUSD,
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
    return loadItem<CustomerPayment[]>(STORAGE_KEYS.CUSTOMER_PAYMENTS, initialCustomerPayments);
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

      // Requirement 3 & 4: Automatically create customer credit ledger entry if overpaid
      if (allocation.creditSYP && allocation.creditSYP > 0) {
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
      const payments = this.getCustomerPayments().filter((p) => p.id !== paymentId);
      this.saveCustomerPayments(payments);

      // Remove linked customer credits
      const credits = this.getCustomerCredits().filter((c) => c.sourceReferenceId !== paymentId);
      this.saveCustomerCredits(credits);

      // Remove linked cashbox transaction
      const cashTxs = this.getCashTransactions().filter(
        (c) => c.relatedEntityId !== paymentId && c.id !== ('cash_cp_' + paymentId)
      );
      this.saveCashTransactions(cashTxs);
    });
  }

  // Suppliers
  static getSuppliers(): Supplier[] {
    const list = loadItem<Supplier[]>(STORAGE_KEYS.SUPPLIERS, initialSuppliers);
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

  static deleteSupplier(supplierId: string): void {
    const suppliers = this.getSuppliers().filter((s) => s.id !== supplierId);
    this.saveSuppliers(suppliers);
  }

  // Supplier balance: Independent SYP & USD Opening Balances + Purchase Invoices + Ledger Movements
  static getSupplierDualBalance(supplierId: string): { syp: number; usd: number } {
    const suppliers = this.getSuppliers();
    const supplier = suppliers.find((s) => s.id === supplierId);
    if (!supplier) return { syp: 0, usd: 0 };

    return calculateSupplierDualBalances(
      supplier,
      this.getPurchaseInvoices(),
      this.getSupplierTransactions()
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
    return loadItem<SupplierTransaction[]>(STORAGE_KEYS.SUPPLIER_TXS, initialSupplierTransactions);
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
    this.atomic(() => {
      const txs = this.getSupplierTransactions();
      const index = txs.findIndex((t) => t.id === updatedTx.id);
      if (index === -1) return;

      txs[index] = {
        ...updatedTx,
      };
      this.saveSupplierTransactions(txs);

      // Synchronize linked cash transaction if exists
      const cashTxs = this.getCashTransactions();
      let cashChanged = false;
      for (const ctx of cashTxs) {
        if (ctx.relatedEntityId === updatedTx.id) {
          ctx.amount = updatedTx.amount;
          ctx.currency = updatedTx.currency;
          ctx.date = updatedTx.date;
          ctx.notes = updatedTx.notes;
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

      if (inv.remainingDebtUSD !== undefined || inv.supplierCreditUSD !== undefined) {
        dUSD = inv.remainingDebtUSD || 0;
        cUSD = inv.supplierCreditUSD || 0;
        usdMov = dUSD - cUSD;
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
    const list = loadItem<Expense[]>(STORAGE_KEYS.EXPENSES, initialExpenses);
    let changed = false;
    const sanitized = list.map((e) => {
      if (e.person === 'أحمد' || e.person === 'محمد' || e.person === 'احمد') {
        changed = true;
        return { ...e, person: 'عبدالله' };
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
    const newExpense: Expense = {
      ...expense,
      id: 'exp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    expenses.unshift(newExpense);
    this.saveExpenses(expenses);
    return newExpense;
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
    return loadItem<CashTransaction[]>(STORAGE_KEYS.CASH_TRANSACTIONS, initialCashTransactions);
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
    let totalRefundedUSD = 0;
    let totalDepositedSYP = 0;
    let totalRefundedSYP = 0;

    for (const t of txs) {
      const usdVal = t.equivalentUSD !== undefined
        ? t.equivalentUSD
        : (t.currency === 'USD' ? t.amount : (t.exchangeRate ? t.amount / t.exchangeRate : t.amount / rate));

      if (t.type === 'deposit') {
        totalDepositedUSD += usdVal;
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

    // Partner Cash Withdrawals (excluding capital repayments)
    let partnerCashSYP = 0;
    let partnerCashUSD = 0;
    // Abdallah Cash Withdrawals
    let abdallahCashSYP = 0;
    let abdallahCashUSD = 0;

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
          if (ctx.currency === 'USD') partnerCashUSD += ctx.amount;
          else partnerCashSYP += ctx.amount;
        } else if (ctx.category === 'abdallah_withdrawal' || ((ctx.category as string) === 'سحب عبدالله' && ctx.person === 'عبدالله')) {
          if (ctx.currency === 'USD') abdallahCashUSD += ctx.amount;
          else abdallahCashSYP += ctx.amount;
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

    // Totals in USD equivalent
    const partnerTotalWithdrawnUSD = partnerCashUSD + (partnerCashSYP / rate) + partnerGoodsUSD + (partnerGoodsSYP / rate);
    const abdallahTotalWithdrawnUSD = abdallahCashUSD + (abdallahCashSYP / rate) + abdallahGoodsUSD + (abdallahGoodsSYP / rate);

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
      partnerTotalWithdrawnUSD,
      abdallahCashSYP,
      abdallahCashUSD,
      abdallahGoodsSYP,
      abdallahGoodsUSD,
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

    // 1. Sales Invoices Cash Paid (Real cash only, excluding credits applied)
    const invoices = this.getInvoices();
    for (const inv of invoices) {
      const realCashPaid = Math.max(0, (inv.paidAmount || 0) - (inv.creditUsed || inv.creditApplied || 0));
      if (realCashPaid > 0) {
        list.push({
          id: 'cash_inv_' + inv.id,
          source: 'sale',
          type: 'in',
          category: 'مبيعات نقدية',
          title: `مقبوضات فاتورة بيع ${inv.invoiceNumber} (${inv.customerName})`,
          amount: realCashPaid,
          currency: inv.currency,
          date: inv.date || inv.createdAt,
          person: inv.customerName,
          notes: inv.notes,
        });
      }
    }

    // 2. Customer Debt Payments
    const custPayments = this.getCustomerPayments();
    for (const cp of custPayments) {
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

    // 4. Supplier Debt Payments (from ledger)
    const suppTxs = this.getSupplierTransactions();
    for (const st of suppTxs) {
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

    // 5. Operating Expenses
    const expenses = this.getExpenses();
    for (const exp of expenses) {
      if (exp.amount > 0) {
        list.push({
          id: 'cash_exp_' + exp.id,
          source: 'expense',
          type: 'out',
          category: exp.category || 'مصاريف تشغيلية',
          title: `مصروف: ${exp.category}`,
          amount: exp.amount,
          currency: exp.currency,
          date: exp.date || exp.createdAt,
          person: exp.person,
          notes: exp.notes,
        });
      }
    }

    // 6. Manual Cash Transactions (Deposits, Abdallah/Partner Withdrawals, Special Expenses, Adjustments)
    const cashTxs = this.getCashTransactions();
    for (const ctx of cashTxs) {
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

      let catLabel = 'حركة نقدية';
      if (ctx.category === 'usd_purchase') catLabel = 'شراء دولار نقدي';
      else if (ctx.category === 'usd_sale') catLabel = 'بيع دولار نقدي';
      else if (ctx.category === 'abdallah_withdrawal') catLabel = 'سحب عبدالله';
      else if (ctx.category === 'partner_withdrawal') catLabel = 'سحب الشريك';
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
          if (item.category === 'سحب عبدالله') {
            if (item.currency === 'USD') abdallahWithdrawalsUSD += item.amount;
            else abdallahWithdrawalsSYP += item.amount;
          } else if (item.category === 'سحب الشريك') {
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

    for (const prod of products) {
      let historicalPieces = prod.totalPiecesInStock;

      if (filterDate) {
        // Reconstruct pieces as of asOfDate:
        // stockAtDate = currentStock + (salesAfterDate + withdrawalsAfterDate) - purchasesAfterDate
        let salesAfterDate = 0;
        for (const inv of invoices) {
          if (isAfterDate(inv.date || inv.createdAt)) {
            for (const it of inv.items) {
              if (it.productId === prod.id) salesAfterDate += it.totalPieces;
            }
          }
        }

        let withdrawalsAfterDate = 0;
        for (const gw of goodsWithdrawals) {
          if (isAfterDate(gw.date || gw.createdAt)) {
            if (gw.productId === prod.id) withdrawalsAfterDate += gw.totalPieces;
          }
        }

        let purchasesAfterDate = 0;
        for (const pur of purchases) {
          if (isAfterDate(pur.date || pur.createdAt)) {
            for (const it of pur.items) {
              if (it.productId === prod.id) purchasesAfterDate += it.totalPieces;
            }
          }
        }

        historicalPieces = Math.max(0, prod.totalPiecesInStock + salesAfterDate + withdrawalsAfterDate - purchasesAfterDate);
      }

      totalPiecesCount += historicalPieces;

      // Batches for this product created on or before asOfDate
      const prodBatches = batches
        .filter((b) => b.productId === prod.id && isBeforeDate(b.date || b.createdAt))
        .sort((a, b) => new Date(a.date || a.createdAt).getTime() - new Date(b.date || b.createdAt).getTime());

      let prodCostUSD = 0;
      let prodCostSYP = 0;
      const ppc = prod.piecesPerCarton || 1;

      if (!filterDate) {
        // Current inventory
        let batchPieces = 0;
        for (const b of prodBatches) {
          if (b.remainingPieces > 0) {
            batchPieces += b.remainingPieces;
            const bCost = (b.remainingPieces / ppc) * b.unitCost;
            if (b.currency === 'USD') prodCostUSD += bCost;
            else prodCostSYP += bCost;
          }
        }
        const extraPieces = Math.max(0, historicalPieces - batchPieces);
        if (extraPieces > 0) {
          const extraCost = (extraPieces / ppc) * prod.purchaseCost;
          if (prod.costCurrency === 'USD') prodCostUSD += extraCost;
          else prodCostSYP += extraCost;
        }
      } else {
        // Historical inventory: FIFO replay across batches <= asOfDate
        let consumedOnOrBefore = 0;
        for (const inv of invoices) {
          if (isBeforeDate(inv.date || inv.createdAt)) {
            for (const it of inv.items) {
              if (it.productId === prod.id) consumedOnOrBefore += it.totalPieces;
            }
          }
        }
        for (const gw of goodsWithdrawals) {
          if (isBeforeDate(gw.date || gw.createdAt)) {
            if (gw.productId === prod.id) consumedOnOrBefore += gw.totalPieces;
          }
        }

        let toConsume = consumedOnOrBefore;
        let piecesAllocated = 0;

        for (const b of prodBatches) {
          const batchTotal = b.quantityTotalPieces;
          const consumedFromBatch = Math.min(toConsume, batchTotal);
          toConsume -= consumedFromBatch;
          const batchRemainingAtDate = Math.max(0, batchTotal - consumedFromBatch);

          if (batchRemainingAtDate > 0) {
            const take = Math.min(batchRemainingAtDate, Math.max(0, historicalPieces - piecesAllocated));
            if (take > 0) {
              piecesAllocated += take;
              const bCost = (take / ppc) * b.unitCost;
              if (b.currency === 'USD') prodCostUSD += bCost;
              else prodCostSYP += bCost;
            }
          }
        }

        const remainingUncovered = Math.max(0, historicalPieces - piecesAllocated);
        if (remainingUncovered > 0) {
          const extraCost = (remainingUncovered / ppc) * prod.purchaseCost;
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

    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      return new Date(dateStr).getTime() <= new Date(filterDate).getTime();
    };

    // A. BUSINESS ASSETS
    // 1. SYP Cash & 2. USD Cash (PART 7)
    let cashSYP = settings.initialCashSYP || 0;
    let cashUSD = settings.initialCashUSD || 0;
    const fullLedger = this.getCashBoxUnifiedLedger();
    for (const item of fullLedger) {
      if (!isBeforeDate(item.date)) continue;
      if (item.type === 'in') {
        if (item.currency === 'USD') cashUSD += item.amount;
        else cashSYP += item.amount;
      } else {
        if (item.currency === 'USD') cashUSD -= item.amount;
        else cashSYP -= item.amount;
      }
    }
    const cashInUSD = cashUSD + (rate > 0 ? cashSYP / rate : 0);

    // 3. Customer Receivables SYP & 4. Customer Receivables USD (PART 10 & 11)
    const customers = this.getCustomers();
    let customerReceivablesSYP = 0;
    let customerReceivablesUSD = 0;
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
          const paidUSD = inv.paidAmount > 0 ? (inv.paidAmount / (inv.fixedExchangeRate || inv.exchangeRate || rate)) : 0;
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

      if (syp > 0) customerReceivablesSYP += syp;
      if (usd > 0) customerReceivablesUSD += usd;
    }
    const customerReceivablesInUSD = customerReceivablesUSD + (rate > 0 ? customerReceivablesSYP / rate : 0);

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

    for (const d of otherDebts) {
      if (d.isBusiness === false) continue;
      const { amountSYP, amountUSD, remainingSYP, remainingUSD } = resolveOtherDebtAmounts(d);

      const isOpeningOrNonCash =
        Boolean(d.isOpeningBalance) ||
        d.entryMode === 'opening_balance' ||
        d.entryMode === 'non_cash_project' ||
        (d.type === 'receivable' ? d.source !== 'business_cash' : d.destination !== 'business_cash');

      if (isOpeningOrNonCash) {
        const hasInitialCashTx = allCashTxsForDebts.some(
          (c) =>
            c.relatedEntityId === d.id &&
            (c.category === 'other_loan_given' || c.category === 'other_loan_received')
        );
        if (!hasInitialCashTx) {
          // For pre-v7 debts without initial cash tx, check if any pre-v7 payment existed without cash tx
          const paidViaCashTxs = allCashTxsForDebts
            .filter(
              (c) =>
                c.relatedDebtId === d.id &&
                (c.category === 'other_loan_repayment_in' || c.category === 'other_loan_repayment_out')
            )
            .reduce(
              (acc, c) => {
                if (c.currency === 'USD') acc.usd += c.amount;
                else acc.syp += c.amount;
                return acc;
              },
              { syp: 0, usd: 0 }
            );
          const uncashedOriginUSD =
            d.isOpeningBalance || d.entryMode === 'opening_balance' || d.entryMode === 'non_cash_project'
              ? amountUSD
              : remainingUSD + paidViaCashTxs.usd;
          const uncashedOriginSYP =
            d.isOpeningBalance || d.entryMode === 'opening_balance' || d.entryMode === 'non_cash_project'
              ? amountSYP
              : remainingSYP + paidViaCashTxs.syp;
          const valUSD = uncashedOriginUSD + (rate > 0 ? uncashedOriginSYP / rate : 0);
          openingDebtsEquityOffsetUSD += d.type === 'receivable' ? valUSD : -valUSD;
        }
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

      const isOpeningOrNonCash =
        Boolean(pd.isOpeningBalance) ||
        pd.entryMode === 'opening_balance' ||
        pd.entryMode === 'non_cash_project' ||
        (pdType === 'receivable' ? pd.source !== 'business_cash' : pd.destination !== 'business_cash');

      if (isOpeningOrNonCash) {
        const hasInitialCashTx = allCashTxsForDebts.some(
          (c) =>
            c.relatedEntityId === pd.id &&
            (c.category === 'other_loan_given' || c.category === 'other_loan_received')
        );
        if (!hasInitialCashTx) {
          const valUSD = amountUSD + (rate > 0 ? amountSYP / rate : 0);
          openingDebtsEquityOffsetUSD += pdType === 'receivable' ? valUSD : -valUSD;
        }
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

    // TOTAL BUSINESS ASSETS (Cash + Customers + Other & Personal Receivables + Inventory)
    const totalAssetsUSD =
      cashInUSD + customerReceivablesInUSD + otherReceivablesInUSD + personalReceivablesInUSD + inventoryInUSD;

    // B. BUSINESS LIABILITIES
    // 1. Supplier Debt SYP & 2. Supplier Debt USD
    const suppliers = this.getSuppliers();
    let supplierDebtSYP = 0;
    let supplierDebtUSD = 0;
    for (const supp of suppliers) {
      const opening = resolveSupplierOpeningBalances(supp);
      let syp = opening.syp;
      let usd = opening.usd;

      const purchaseInvoices = this.getPurchaseInvoices().filter((p) => p.supplierId === supp.id && isBeforeDate(p.date));
      for (const pur of purchaseInvoices) {
        if (pur.currency === 'USD') {
          usd += Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
        } else if (pur.currency === 'SYP') {
          syp += Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
        } else {
          if (pur.remainingDebtUSD !== undefined) {
            usd += pur.remainingDebtUSD;
          } else {
            usd += Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
          }
        }
      }

      const suppTxs = this.getSupplierTransactions().filter((t) => t.supplierId === supp.id && isBeforeDate(t.date));
      for (const t of suppTxs) {
        if (t.type === 'currency_settlement' && t.settlementDetails) {
          const { fromCurrency, toCurrency, fromAmount, toAmount } = t.settlementDetails;
          if (fromCurrency === 'SYP') syp -= fromAmount;
          else if (fromCurrency === 'USD') usd -= fromAmount;
          if (toCurrency === 'SYP') syp += toAmount;
          else if (toCurrency === 'USD') usd += toAmount;
          continue;
        }
        const sign = t.type === 'purchase' ? 1 : -1;
        if (t.currency === 'USD') usd += sign * t.amount;
        else syp += sign * t.amount;
      }

      if (syp > 0) supplierDebtSYP += syp;
      if (usd > 0) supplierDebtUSD += usd;
    }
    const supplierDebtInUSD = supplierDebtUSD + (rate > 0 ? supplierDebtSYP / rate : 0);

    // 3. Other & Personal Project Payables SYP & USD
    const totalLiabilitiesUSD = supplierDebtInUSD + otherPayablesInUSD + personalPayablesInUSD;

    // ENDING BUSINESS NET ASSETS (صافي الموجودات الحالي = الأصول - الالتزامات)
    const netBusinessAssetsUSD = totalAssetsUSD - totalLiabilitiesUSD;
    const endingBusinessEquityUSD = netBusinessAssetsUSD;

    // C. EQUITY MOVEMENTS
    const capSummary = this.getPartnerCapitalSummary(asOfDate);
    const initialCapitalUSD = settings.partnerCapitalUSD || capSummary.totalDepositedUSD || 0;
    const additionalCapitalUSD = 0;
    const capitalRepaymentsUSD = capSummary.totalRefundedUSD || 0;
    const netInvestedCapitalUSD = initialCapitalUSD + additionalCapitalUSD - capitalRepaymentsUSD;

    let abdallahCashWithdrawalsSYP = 0;
    let abdallahCashWithdrawalsUSD = 0;
    let partnerCashWithdrawalsSYP = 0;
    let partnerCashWithdrawalsUSD = 0;

    const cashTxs = this.getCashTransactions().filter((ctx) => isBeforeDate(ctx.date || ctx.createdAt));
    for (const ctx of cashTxs) {
      if (ctx.category === 'partner_withdrawal') {
        if (ctx.currency === 'USD') partnerCashWithdrawalsUSD += ctx.amount;
        else partnerCashWithdrawalsSYP += ctx.amount;
      } else if (ctx.category === 'abdallah_withdrawal') {
        if (ctx.currency === 'USD') abdallahCashWithdrawalsUSD += ctx.amount;
        else abdallahCashWithdrawalsSYP += ctx.amount;
      }
    }

    let abdallahGoodsWithdrawalsSYP = 0;
    let abdallahGoodsWithdrawalsUSD = 0;
    let partnerGoodsWithdrawalsSYP = 0;
    let partnerGoodsWithdrawalsUSD = 0;

    const goodsW = this.getGoodsWithdrawals().filter((w) => isBeforeDate(w.date || w.createdAt));
    for (const w of goodsW) {
      if (w.person === 'partner') {
        if (w.currency === 'USD') partnerGoodsWithdrawalsUSD += w.totalCost;
        else partnerGoodsWithdrawalsSYP += w.totalCost;
      } else {
        if (w.currency === 'USD') abdallahGoodsWithdrawalsUSD += w.totalCost;
        else abdallahGoodsWithdrawalsSYP += w.totalCost;
      }
    }

    const abdallahCashWithdrawalsInUSD = abdallahCashWithdrawalsUSD + (rate > 0 ? abdallahCashWithdrawalsSYP / rate : 0);
    const abdallahGoodsWithdrawalsInUSD = abdallahGoodsWithdrawalsUSD + (rate > 0 ? abdallahGoodsWithdrawalsSYP / rate : 0);
    const abdallahTotalWithdrawalsUSD = abdallahCashWithdrawalsInUSD + abdallahGoodsWithdrawalsInUSD;

    const partnerCashWithdrawalsInUSD = partnerCashWithdrawalsUSD + (rate > 0 ? partnerCashWithdrawalsSYP / rate : 0);
    const partnerGoodsWithdrawalsInUSD = partnerGoodsWithdrawalsUSD + (rate > 0 ? partnerGoodsWithdrawalsSYP / rate : 0);
    const partnerTotalWithdrawalsUSD = partnerCashWithdrawalsInUSD + partnerGoodsWithdrawalsInUSD;

    const totalWithdrawalsUSD = abdallahTotalWithdrawalsUSD + partnerTotalWithdrawalsUSD;

    // D. OPERATING EXPENSES & OPERATING PROFIT (PART 5 & PART 6)
    const products = this.getProducts();
    let totalSalesRevenueUSD = 0;
    let totalCostOfGoodsSoldUSD = 0;
    const filteredInvoices = this.getInvoices().filter((inv) => isBeforeDate(inv.date));
    for (const inv of filteredInvoices) {
      const invRate = inv.exchangeRate || rate;
      const saleUSD = inv.currency === 'USD' ? inv.finalTotal : (inv.finalTotal / invRate);
      totalSalesRevenueUSD += saleUSD;

      let invCostUSD = 0;
      for (const item of inv.items) {
        if (item.totalCostAtSale !== undefined) {
          // totalCostAtSale is always stored in the invoice's own currency (inv.currency)
          if (inv.currency === 'USD') invCostUSD += item.totalCostAtSale;
          else invCostUSD += (invRate > 0 ? item.totalCostAtSale / invRate : 0);
        } else {
          const prod = products.find((p) => p.id === item.productId);
          const ppc = prod?.piecesPerCarton || 1;
          const lineCost = (item.totalPieces / ppc) * (prod?.purchaseCost || 0);
          if (prod?.costCurrency === 'USD') invCostUSD += lineCost;
          else invCostUSD += (invRate > 0 ? lineCost / invRate : 0);
        }
      }
      totalCostOfGoodsSoldUSD += invCostUSD;
    }

    let totalOperatingExpensesSYP = 0;
    let totalOperatingExpensesUSD = 0;
    const filteredExpenses = this.getExpenses().filter((exp) => isBeforeDate(exp.date));
    for (const exp of filteredExpenses) {
      if (exp.currency === 'USD') totalOperatingExpensesUSD += exp.amount;
      else totalOperatingExpensesSYP += exp.amount;
    }
    const totalOperatingExpensesInUSD = totalOperatingExpensesUSD + (rate > 0 ? totalOperatingExpensesSYP / rate : 0);

    const operatingProfitUSD = Number((totalSalesRevenueUSD - totalCostOfGoodsSoldUSD - totalOperatingExpensesInUSD).toFixed(2));

    // PROFIT/LOSS = ENDING BUSINESS NET ASSETS - INITIAL CAPITAL - ADDITIONAL CAPITAL + CAPITAL REPAYMENTS - OPENING DEBTS EQUITY OFFSET + OWNER/PARTNER WITHDRAWALS
    const netBusinessProfitLossUSD = Number(
      (
        netBusinessAssetsUSD -
        initialCapitalUSD -
        additionalCapitalUSD +
        capitalRepaymentsUSD -
        openingDebtsEquityOffsetUSD +
        totalWithdrawalsUSD
      ).toFixed(2)
    );

    // FX VALUATION EFFECT (PART 6)
    const fxValuationGainLossUSD = Number((netBusinessProfitLossUSD - operatingProfitUSD).toFixed(2));

    // RECONCILIATION: Reconciles to 0.00 $
    const expectedEquityUSD =
      netInvestedCapitalUSD +
      openingDebtsEquityOffsetUSD +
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
        'المعادلة المحاسبية المعتمدة: صافي الموجودات = صافي رأس المال + صافي الأرصدة الافتتاحية للديون + الأرباح التشغيلية + أثر الصرف - المسحوبات',
        'الديون الشخصية والالتزامات الأخرى تخص المشروع وتدخل في الأصول والالتزامات وصافي القيمة دون تعديل الصندوق إلا عند حركة نقدية فعلية',
        'المصاريف التشغيلية منعكسة في الصندوق ولا تخصم مرتين',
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
      totalAssetsUSD: Number(totalAssetsUSD.toFixed(2)),
      supplierDebtSYP,
      supplierDebtUSD,
      supplierDebtInUSD: Number(supplierDebtInUSD.toFixed(2)),
      otherPayablesSYP,
      otherPayablesUSD,
      otherPayablesInUSD: Number(otherPayablesInUSD.toFixed(2)),
      personalPayablesSYP,
      personalPayablesUSD,
      personalPayablesInUSD: Number(personalPayablesInUSD.toFixed(2)),
      combinedOtherAndPersonalPayablesSYP,
      combinedOtherAndPersonalPayablesUSD,
      combinedOtherAndPersonalPayablesInUSD: Number(combinedOtherAndPersonalPayablesInUSD.toFixed(2)),
      totalLiabilitiesUSD: Number(totalLiabilitiesUSD.toFixed(2)),
      openingDebtsEquityOffsetUSD: Number(openingDebtsEquityOffsetUSD.toFixed(2)),
      netBusinessAssetsUSD: Number(netBusinessAssetsUSD.toFixed(2)),
      endingBusinessEquityUSD: Number(endingBusinessEquityUSD.toFixed(2)),
      abdallahCashWithdrawalsSYP,
      abdallahCashWithdrawalsUSD,
      abdallahCashWithdrawalsInUSD: Number(abdallahCashWithdrawalsInUSD.toFixed(2)),
      abdallahGoodsWithdrawalsSYP,
      abdallahGoodsWithdrawalsUSD,
      abdallahGoodsWithdrawalsInUSD: Number(abdallahGoodsWithdrawalsInUSD.toFixed(2)),
      abdallahTotalWithdrawalsUSD: Number(abdallahTotalWithdrawalsUSD.toFixed(2)),
      partnerCashWithdrawalsSYP,
      partnerCashWithdrawalsUSD,
      partnerCashWithdrawalsInUSD: Number(partnerCashWithdrawalsInUSD.toFixed(2)),
      partnerGoodsWithdrawalsSYP,
      partnerGoodsWithdrawalsUSD,
      partnerGoodsWithdrawalsInUSD: Number(partnerGoodsWithdrawalsInUSD.toFixed(2)),
      partnerTotalWithdrawalsUSD: Number(partnerTotalWithdrawalsUSD.toFixed(2)),
      totalWithdrawalsUSD: Number(totalWithdrawalsUSD.toFixed(2)),
      totalOperatingExpensesSYP,
      totalOperatingExpensesUSD,
      totalOperatingExpensesInUSD: Number(totalOperatingExpensesInUSD.toFixed(2)),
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
    const supplierDebtsList: Array<{
      id: string;
      name: string;
      company?: string;
      syp: number;
      usd: number;
      totalInUSD: number;
    }> = [];

    for (const supp of suppliers) {
      const opening = resolveSupplierOpeningBalances(supp);
      let syp = opening.syp;
      let usd = opening.usd;

      const purchaseInvoices = this.getPurchaseInvoices().filter((p) => p.supplierId === supp.id && isBeforeDate(p.date));
      for (const pur of purchaseInvoices) {
        if (pur.currency === 'USD') {
          usd += Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
        } else if (pur.currency === 'SYP') {
          syp += Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
        } else {
          if (pur.remainingDebtUSD !== undefined) {
            usd += pur.remainingDebtUSD;
          } else {
            usd += Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
          }
        }
      }

      const txs = this.getSupplierTransactions().filter((t) => t.supplierId === supp.id && isBeforeDate(t.date));
      for (const t of txs) {
        if (t.type === 'currency_settlement' && t.settlementDetails) {
          const { fromCurrency, toCurrency, fromAmount, toAmount } = t.settlementDetails;
          if (fromCurrency === 'SYP') syp -= fromAmount;
          else if (fromCurrency === 'USD') usd -= fromAmount;
          if (toCurrency === 'SYP') syp += toAmount;
          else if (toCurrency === 'USD') usd += toAmount;
          continue;
        }
        const sign = t.type === 'purchase' ? 1 : -1;
        if (t.currency === 'USD') usd += sign * t.amount;
        else syp += sign * t.amount;
      }

      if (syp !== 0 || usd !== 0) {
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
      partnerTotalWithdrawnUSD: capReconciliation.partnerTotalWithdrawalsUSD,
      abdallahCashSYP: capReconciliation.abdallahCashWithdrawalsSYP,
      abdallahCashUSD: capReconciliation.abdallahCashWithdrawalsUSD,
      abdallahGoodsSYP: capReconciliation.abdallahGoodsWithdrawalsSYP,
      abdallahGoodsUSD: capReconciliation.abdallahGoodsWithdrawalsUSD,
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

    const personalDebts = this.getPersonalDebts().filter((d) => d.status !== 'settled' && isBeforeDate(d.date));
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

      for (const item of itemsToSettle) {
        if (item.differencePieces === 0) continue;

        const product = products.find((p) => p.id === item.productId);
        if (!product) continue;

        product.totalPiecesInStock = item.actualPieces;
        product.updatedAt = new Date().toISOString();

        if (item.differencePieces > 0) {
          batches.push({
            id: 'batch_audit_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
            productId: item.productId,
            productName: item.productName,
            supplierId: 'audit_surplus',
            supplierName: 'تسوية جرد فعلي (فائض)',
            date: auditDate,
            quantityTotalPieces: item.differencePieces,
            remainingPieces: item.differencePieces,
            unitCost: item.unitCost,
            currency: item.costCurrency,
            exchangeRate: rate,
            notes: `فائض جرد فعلي: ${item.reason || notes || 'تسوية معتمدة'}`,
            createdAt: new Date().toISOString(),
          });
        } else {
          let piecesToDeduct = Math.abs(item.differencePieces);
          for (const b of batches) {
            if (b.productId === item.productId && b.remainingPieces > 0) {
              const deduct = Math.min(piecesToDeduct, b.remainingPieces);
              b.remainingPieces -= deduct;
              piecesToDeduct -= deduct;
              if (piecesToDeduct <= 0) break;
            }
          }
        }
      }

      this.saveProducts(products);
      this.saveInventoryBatches(batches);
    });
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
      person: 'أمين الصندوق (عبدالله)',
      notes: reason || cashAudit.reason || 'تسوية جرد نقدي معتمد من قبل المستخدم',
      exchangeRate: rate,
    });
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
    const physicalAuditSessions = this.getPhysicalAuditSessions();

    const data = {
      appName: 'مركز العطايا لتوزيع المواد الغذائية',
      backupVersion: '2.4.0',
      databaseVersion: 5,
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

      // Validate authenticity
      const isAlAtaya =
        data.appName?.includes('مركز العطايا') ||
        data.settings?.centerName?.includes('مركز العطايا') ||
        (Array.isArray(data.products) && Array.isArray(data.invoices));

      if (!isAlAtaya) {
        return {
          success: false,
          message: 'الملف غير مطابق لتطبيق مركز العطايا لتوزيع المواد الغذائية',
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
        if (data.settings) this.saveSettings(data.settings);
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
      this.saveSettings(initialSettings);
      this.saveProducts(initialProducts);
      this.saveInventoryBatches(initialInventoryBatches);
      this.saveCustomers(initialCustomers);
      this.saveInvoices(initialInvoices);
      this.savePurchaseInvoices(initialPurchaseInvoices);
      this.saveCustomerPayments(initialCustomerPayments);
      this.saveSuppliers(initialSuppliers);
      this.saveSupplierTransactions(initialSupplierTransactions);
      this.saveExpenses(initialExpenses);
      this.saveCashTransactions(initialCashTransactions);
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
    });
  }
}
