import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { AppSettings, OtherDebt, PersonalDebt } from '../types';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertCloseTo(actual: number, expected: number, tolerance = 0.01, message = ''): void {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ TEST FAILED: ${message} (expected ~${expected}, got ${actual}, diff=${diff})`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
}

async function seedPreV7Db() {
  const adapter = await SqliteService.createSqlJsAdapter();
  SqliteService.setTestingDatabase(adapter);

  await adapter.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, migratedAt TEXT, details TEXT);
    CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, name TEXT, unit TEXT, piecesPerCarton INTEGER, costCurrency TEXT, purchaseCost REAL, totalPiecesInStock INTEGER, barcode TEXT, notes TEXT, isArchived INTEGER, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS inventory_batches (id TEXT PRIMARY KEY, productId TEXT, productName TEXT, supplierId TEXT, supplierName TEXT, purchaseInvoiceId TEXT, date TEXT, quantityTotalPieces INTEGER, remainingPieces INTEGER, unitCost REAL, currency TEXT, exchangeRate REAL, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, invoiceNumber TEXT, customerId TEXT, customerName TEXT, customerShop TEXT, date TEXT, currency TEXT, subtotal REAL, discount REAL, finalTotal REAL, paidAmount REAL, remainingDebt REAL, exchangeRate REAL, isFixedUSD INTEGER, fixedUSDAmount REAL, totalCost REAL, expectedProfit REAL, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS purchases (id TEXT PRIMARY KEY, invoiceNumber TEXT, supplierId TEXT, supplierName TEXT, supplierCompany TEXT, date TEXT, currency TEXT, invoiceExchangeRate REAL, subtotal REAL, discount REAL, finalTotal REAL, totalUSD REAL, totalSYP REAL, totalEquivalentUSD REAL, paidUSD REAL, paidSYP REAL, remainingDebtUSD REAL, supplierCreditUSD REAL, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, shopName TEXT, address TEXT, initialDebt REAL, initialDebtUSD REAL, initialDebtSYP REAL, currency TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customer_credits (id TEXT PRIMARY KEY, customerId TEXT, customerName TEXT, amount REAL, remainingAmount REAL, currency TEXT, sourceType TEXT, sourceReferenceId TEXT, date TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS suppliers (id TEXT PRIMARY KEY, name TEXT, company TEXT, phone TEXT, address TEXT, initialDebt REAL, initialDebtSYP REAL, initialDebtUSD REAL, openingBalanceSYP REAL, openingBalanceUSD REAL, currency TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customer_payments (id TEXT PRIMARY KEY, customerId TEXT, customerName TEXT, amount REAL, currency TEXT, date TEXT, paymentMethod TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS supplier_transactions (id TEXT PRIMARY KEY, supplierId TEXT, supplierName TEXT, type TEXT, amount REAL, currency TEXT, date TEXT, invoiceId TEXT, invoiceNumber TEXT, amountUSD REAL, amountSYP REAL, exchangeRate REAL, creditUSD REAL, relatedCapitalTransactionId TEXT, paymentGroupId TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS expenses (id TEXT PRIMARY KEY, amount REAL, currency TEXT, person TEXT, category TEXT, date TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS cash_transactions (id TEXT PRIMARY KEY, type TEXT, category TEXT, title TEXT, amount REAL, currency TEXT, date TEXT, person TEXT, notes TEXT, relatedEntityId TEXT, exchangeRate REAL, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS usd_purchases (id TEXT PRIMARY KEY, amountUSD REAL, exchangeRate REAL, costSYP REAL, date TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS goods_withdrawals (id TEXT PRIMARY KEY, person TEXT, productId TEXT, productName TEXT, unit TEXT, cartons INTEGER, pieces INTEGER, totalPieces INTEGER, unitCost REAL, currency TEXT, totalCost REAL, date TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS partner_capital_transactions (id TEXT PRIMARY KEY, type TEXT, partnerName TEXT, amount REAL, currency TEXT, exchangeRate REAL, equivalentUSD REAL, date TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS personal_debts (id TEXT PRIMARY KEY, personName TEXT, type TEXT, amount REAL, currency TEXT, amountSYP REAL, amountUSD REAL, paidSYP REAL, paidUSD REAL, remainingSYP REAL, remainingUSD REAL, date TEXT, notes TEXT, status TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS other_debts (id TEXT PRIMARY KEY, personName TEXT, type TEXT, amount REAL, currency TEXT, amountSYP REAL, amountUSD REAL, paidSYP REAL, paidUSD REAL, remainingSYP REAL, remainingUSD REAL, source TEXT, destination TEXT, date TEXT, notes TEXT, status TEXT, isBusiness INTEGER, paidAmount REAL, remainingAmount REAL, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS other_debt_payments (id TEXT PRIMARY KEY, debtId TEXT, personName TEXT, amount REAL, currency TEXT, paidSYP REAL, paidUSD REAL, paymentGroupId TEXT, paymentCurrency TEXT, paymentAmount REAL, allocatedAmount REAL, allocatedCurrency TEXT, exchangeRate REAL, destination TEXT, source TEXT, date TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customer_credit_allocations (id TEXT PRIMARY KEY, invoiceId TEXT, creditId TEXT, customerId TEXT, amountUsed REAL, currency TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS daily_audits (id TEXT PRIMARY KEY, asOfDate TEXT, timestamp TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS physical_audit_sessions (id TEXT PRIMARY KEY, date TEXT, type TEXT, exchangeRate REAL, totalStockDiscrepancyUSD REAL, totalCashDiscrepancyUSD REAL, unexplainedDifferenceUSD REAL, notes TEXT, createdAt TEXT, raw_json TEXT);
  `);

  for (const v of [1, 2, 3, 4, 5, 6]) {
    await adapter.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [v, '2026-04-01T00:00:00Z', `v${v}`]
    );
  }

  const settings: AppSettings = {
    exchangeRate: 15000,
    baseCurrency: 'SYP',
    centerName: 'مركز العطايا لتوزيع المواد الغذائية',
    centerPhone: '0999000111',
    centerAddress: 'دمشق',
    receiptFooter: 'أهلاً بكم',
    initialCashSYP: 3000000, // $200 equivalent at 15,000
    initialCashUSD: 2000,
    hasPartner: false,
    partnerName: '',
    partnerCapitalUSD: 0,
  };
  await SqliteService.saveSettings(settings);
  return adapter;
}

async function runTests(): Promise<void> {
  console.log('\n====================================================================');
  console.log('🧪 TESTING PROJECT PERSONAL/OTHER DEBTS & OPENING BALANCES ACCOUNTING');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('====================================================================\n');

  // -------------------------------------------------------------------------
  // Start clean DB for Tests 1 - 5
  // -------------------------------------------------------------------------
  await seedPreV7Db();
  await LocalDatabase.init(true);

  const today = new Date().toISOString().slice(0, 10);
  const baseCash = LocalDatabase.getCashBoxSummary();
  const baseRecon = LocalDatabase.getCapitalReconciliation();
  const baseProfitUSD = baseRecon.operatingProfitUSD;
  const baseCapitalUSD = baseRecon.netInvestedCapitalUSD;
  const baseSupplierUSD = baseRecon.supplierDebtUSD;
  const baseCustomerUSD = baseRecon.customerReceivablesUSD;
  const baseTxCount = LocalDatabase.getCashTransactions().length;

  // -------------------------------------------------------------------------
  // TEST 1: Opening Payable $1,000 (مركز العطايا مدين لأخي بـ $1000)
  // -------------------------------------------------------------------------
  console.log('--- TEST 1: Opening Payable $1,000 (Zero Cash Impact, Balance Sheet Inclusion) ---');
  const openingPayable = LocalDatabase.addPersonalDebt({
    personName: 'أخي (دين تأسيس)',
    type: 'payable',
    amountUSD: 1000,
    amountSYP: 0,
    isBusiness: true,
    isOpeningBalance: true,
    entryMode: 'opening_balance',
    source: 'opening_balance',
    destination: 'opening_balance',
    date: today,
    notes: 'التزام افتتاحي على مركز العطايا',
    status: 'active',
  });

  const cashAfter1 = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfter1.expectedCashUSD === baseCash.expectedCashUSD &&
      cashAfter1.expectedCashSYP === baseCash.expectedCashSYP,
    'Test 1: CashBox USD and SYP are completely unchanged'
  );
  assert(
    LocalDatabase.getCashTransactions().length === baseTxCount,
    'Test 1: No fake cash transactions created for opening payable'
  );

  const recon1 = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(
    recon1.totalLiabilitiesUSD,
    baseRecon.totalLiabilitiesUSD + 1000,
    0.01,
    'Test 1: Project Liabilities increased by $1,000'
  );
  assertCloseTo(
    recon1.personalPayablesUSD ?? 0,
    1000,
    0.01,
    'Test 1: personalPayablesUSD reflects $1,000'
  );
  assertCloseTo(
    recon1.netBusinessAssetsUSD,
    baseRecon.netBusinessAssetsUSD - 1000,
    0.01,
    'Test 1: Net Project Worth decreased by $1,000'
  );
  assert(recon1.operatingProfitUSD === baseProfitUSD, 'Test 1: Operating Profit untouched');
  assert(recon1.netInvestedCapitalUSD === baseCapitalUSD, 'Test 1: Partner Capital untouched');
  assert(
    recon1.supplierDebtUSD === baseSupplierUSD && recon1.customerReceivablesUSD === baseCustomerUSD,
    'Test 1: Supplier and Customer debts untouched'
  );
  assert(recon1.isBalanced && recon1.settlementDifferenceUSD === 0, 'Test 1: Balance sheet remains 100% balanced');

  const openRep1 = LocalDatabase.getOpeningBalancesReport();
  assertCloseTo(
    openRep1.personalAndOtherOpeningPayablesUSD,
    1000,
    0.01,
    'Test 1: Opening Balances Report includes $1,000 payable'
  );
  assert(
    openRep1.openingDebtsList.some((d) => d.id === openingPayable.id),
    'Test 1: Opening debt appears in Opening Balances Report itemized list'
  );

  // -------------------------------------------------------------------------
  // TEST 2: Dual-Currency Opening Debt ($500 USD + 2,000,000 SYP simultaneously)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 2: Dual-Currency Opening Debt (Independent USD + SYP, Dynamic FX View) ---');
  const dualOpening = LocalDatabase.addOtherDebt({
    personName: 'مقرض افتتاحي ثنائي العملة',
    type: 'payable',
    amountUSD: 500,
    amountSYP: 2000000,
    isBusiness: true,
    isOpeningBalance: true,
    entryMode: 'opening_balance',
    source: 'opening_balance',
    destination: 'opening_balance',
    date: today,
    notes: 'دين بالعملتين بدون تحويل',
    status: 'active',
  });

  assert(
    dualOpening.remainingUSD === 500 && dualOpening.remainingSYP === 2000000,
    'Test 2: Stored USD=500 and SYP=2,000,000 independently without auto-conversion'
  );

  const cashAfter2 = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfter2.expectedCashUSD === baseCash.expectedCashUSD &&
      cashAfter2.expectedCashSYP === baseCash.expectedCashSYP,
    'Test 2: CashBox untouched by dual-currency opening payable'
  );

  const openRepRate10k = LocalDatabase.getOpeningBalancesReport(10000);
  const openRepRate20k = LocalDatabase.getOpeningBalancesReport(20000);
  assertCloseTo(
    openRepRate10k.personalAndOtherOpeningPayablesInUSD,
    1000 + 500 + 2000000 / 10000,
    0.01,
    'Test 2: Opening Report converts SYP at rate 10,000 (=1,700 USD equiv)'
  );
  assertCloseTo(
    openRepRate20k.personalAndOtherOpeningPayablesInUSD,
    1000 + 500 + 2000000 / 20000,
    0.01,
    'Test 2: Opening Report converts SYP at rate 20,000 (=1,600 USD equiv)'
  );
  assert(
    openRepRate20k.personalAndOtherOpeningPayablesUSD === 1500 &&
      openRepRate20k.personalAndOtherOpeningPayablesSYP === 2000000,
    'Test 2: Changing FX rate NEVER mutates underlying stored USD ($1,500) or SYP (2,000,000)'
  );

  // -------------------------------------------------------------------------
  // TEST 3: Opening Receivable $500 (ذمة مدينة للمشروع بدون صندوق)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 3: Opening Receivable $500 (Increases Assets & Net Worth, Zero Cash & Profit Impact) ---');
  const reconBefore3 = LocalDatabase.getCapitalReconciliation();
  const openingReceivable = LocalDatabase.addPersonalDebt({
    personName: 'مدين لنا افتتاحي',
    type: 'receivable',
    amountUSD: 500,
    amountSYP: 0,
    isBusiness: true,
    isOpeningBalance: true,
    entryMode: 'opening_balance',
    source: 'opening_balance',
    destination: 'opening_balance',
    date: today,
    notes: 'ذمة لنا قديمة',
    status: 'active',
  });

  const cashAfter3 = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfter3.expectedCashUSD === baseCash.expectedCashUSD &&
      cashAfter3.expectedCashSYP === baseCash.expectedCashSYP,
    'Test 3: CashBox untouched by opening receivable'
  );
  const recon3 = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(
    recon3.totalAssetsUSD,
    reconBefore3.totalAssetsUSD + 500,
    0.01,
    'Test 3: Project Assets increased by $500'
  );
  assertCloseTo(
    recon3.netBusinessAssetsUSD,
    reconBefore3.netBusinessAssetsUSD + 500,
    0.01,
    'Test 3: Net Project Worth increased by $500'
  );
  assert(recon3.operatingProfitUSD === baseProfitUSD, 'Test 3: Opening receivable NOT counted as revenue/profit');
  assert(recon3.isBalanced && recon3.settlementDifferenceUSD === 0, 'Test 3: Balance sheet stays balanced (diff === 0)');

  // -------------------------------------------------------------------------
  // TEST 4: Cash Repayment of $300 on $1,000 Opening Payable from Business CashBox
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 4: Cash Repayment ($300) on $1,000 Opening Payable from Business CashBox ---');
  const cashBefore4 = LocalDatabase.getCashBoxSummary();
  const reconBefore4 = LocalDatabase.getCapitalReconciliation();

  const afterRepayPersonal = LocalDatabase.addPersonalDebtPayment(openingPayable.id, {
    amountUSD: 300,
    amountSYP: 0,
    source: 'business_cash',
    date: today,
    notes: 'سداد جزء من دين أخي من الصندوق',
  });
  assertCloseTo(afterRepayPersonal.remainingUSD || 0, 700, 0.01, 'Test 4: Remaining payable is $700');

  const cashAfter4 = LocalDatabase.getCashBoxSummary();
  assertCloseTo(cashAfter4.expectedCashUSD, cashBefore4.expectedCashUSD - 300, 0.01, 'Test 4: CashBox USD decreased by $300');

  const recon4 = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(
    recon4.totalLiabilitiesUSD,
    reconBefore4.totalLiabilitiesUSD - 300,
    0.01,
    'Test 4: Project Liabilities decreased by $300'
  );
  assertCloseTo(
    recon4.netBusinessAssetsUSD,
    reconBefore4.netBusinessAssetsUSD,
    0.01,
    'Test 4: Net Project Worth remains UNCHANGED (Δ = 0) after cash repayment'
  );
  assert(recon4.operatingProfitUSD === baseProfitUSD, 'Test 4: Repayment does NOT reduce Operating Profit');
  assert(recon4.isBalanced && recon4.settlementDifferenceUSD === 0, 'Test 4: Balance sheet remains balanced (diff === 0)');

  // -------------------------------------------------------------------------
  // TEST 5: Cash Collection ($200) on $500 Opening Receivable + Non-Cash Settlement
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 5: Cash Collection ($200) into CashBox & Non-Cash Settlement ---');
  const cashBefore5 = LocalDatabase.getCashBoxSummary();
  const reconBefore5 = LocalDatabase.getCapitalReconciliation();

  const afterCollectCash = LocalDatabase.addPersonalDebtPayment(openingReceivable.id, {
    amountUSD: 200,
    amountSYP: 0,
    destination: 'business_cash',
    date: today,
    notes: 'تحصيل جزء من الذمة إلى الصندوق',
  });
  assertCloseTo(afterCollectCash.remainingUSD || 0, 300, 0.01, 'Test 5A: Remaining receivable is $300');

  const cashAfter5a = LocalDatabase.getCashBoxSummary();
  assertCloseTo(cashAfter5a.expectedCashUSD, cashBefore5.expectedCashUSD + 200, 0.01, 'Test 5A: CashBox USD increased by $200');

  const recon5a = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(
    recon5a.netBusinessAssetsUSD,
    reconBefore5.netBusinessAssetsUSD,
    0.01,
    'Test 5A: Net Project Worth remains UNCHANGED (Δ = 0) after collecting into cashbox'
  );
  assert(recon5a.operatingProfitUSD === baseProfitUSD, 'Test 5A: Collection NOT counted as sales/profit');
  assert(recon5a.isBalanced && recon5a.settlementDifferenceUSD === 0, 'Test 5A: Balance sheet stays balanced');

  // Non-cash repayment ($100 + 500,000 SYP on dualOpening via other_project_account)
  const txCountBefore5b = LocalDatabase.getCashTransactions().length;
  const repayDualNonCash = LocalDatabase.addOtherDebtDualPayment(dualOpening.id, {
    amountUSD: 100,
    amountSYP: 500000,
    source: 'other_project_account',
    date: today,
    notes: 'تسوية خارج الصندوق',
  });
  assert(
    repayDualNonCash.debt.remainingUSD === 400 && repayDualNonCash.debt.remainingSYP === 1500000,
    'Test 5B: Non-cash dual settlement reduces USD & SYP independently'
  );
  const cashAfter5b = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfter5b.expectedCashUSD === cashAfter5a.expectedCashUSD &&
      cashAfter5b.expectedCashSYP === cashAfter5a.expectedCashSYP,
    'Test 5B: Non-cash settlement leaves CashBox completely untouched (Δ = 0)'
  );
  assert(
    LocalDatabase.getCashTransactions().length === txCountBefore5b,
    'Test 5B: Zero fake CashTransactions created for non-cash settlement'
  );

  const recon5b = LocalDatabase.getCapitalReconciliation();
  assert(recon5b.isBalanced && recon5b.settlementDifferenceUSD === 0, 'Test 5B: Balance sheet stays balanced (diff === 0)');

  // Also test real cash-linked loan creation (borrowing $250 into business_cash -> Net Worth Δ = 0)
  const reconBeforeCashLoan = LocalDatabase.getCapitalReconciliation();
  const cashLoan = LocalDatabase.addPersonalDebt({
    personName: 'مقرض عبر الصندوق',
    type: 'payable',
    amountUSD: 250,
    amountSYP: 0,
    isBusiness: true,
    isOpeningBalance: false,
    entryMode: 'business_cash',
    source: 'business_cash',
    destination: 'business_cash',
    date: today,
    status: 'active',
  });
  const reconAfterCashLoan = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(
    reconAfterCashLoan.cashUSD,
    reconBeforeCashLoan.cashUSD + 250,
    0.01,
    'Test 5C: Cash-linked loan increases CashBox by +$250'
  );
  assertCloseTo(
    reconAfterCashLoan.netBusinessAssetsUSD,
    reconBeforeCashLoan.netBusinessAssetsUSD,
    0.01,
    'Test 5C: Cash-linked loan leaves Net Project Worth unchanged (Cash +$250 offset by Liability +$250)'
  );
  assert(reconAfterCashLoan.isBalanced, 'Test 5C: Balance sheet balanced after cash-linked loan');

  // Verify audit summary fields match reconciliation & opening report
  const fullAudit = LocalDatabase.getDailyInventoryAudit();
  assert(Boolean(fullAudit.openingBalancesReport), 'Test 5C: DailyInventoryAudit includes openingBalancesReport');
  assertCloseTo(
    fullAudit.combinedOtherAndPersonalPayablesUSD ?? 0,
    reconAfterCashLoan.combinedOtherAndPersonalPayablesUSD ?? 0,
    0.01,
    'Test 5C: DailyInventoryAudit exposes combinedOtherAndPersonalPayablesUSD accurately'
  );

  // Clean backup & restore round-trip on live data
  await SqliteService.flush();
  const backupJson = LocalDatabase.exportBackup();
  const restoreRes = LocalDatabase.importBackup(backupJson);
  assert(restoreRes.success, 'Test 5D: Backup export & restore succeeds');
  const restoredPersonal = LocalDatabase.getPersonalDebts().find((d) => d.id === cashLoan.id);
  assert(
    restoredPersonal !== undefined && restoredPersonal.entryMode === 'business_cash',
    'Test 5D: Restored personal debt preserves entryMode and project flags'
  );

  // -------------------------------------------------------------------------
  // TEST 6: Pre-v7 -> v7 SQLite Migration Safety & Non-Destructive Promotion
  // -------------------------------------------------------------------------
  await SqliteService.flush();
  console.log('\n--- TEST 6: Pre-v7 -> v7 SQLite Migration Preserves User Data & Promotes to Project ---');
  const v6Adapter = await seedPreV7Db();

  const legacyOther: OtherDebt = {
    id: 'odebt_pre_v7',
    personName: 'التزام قديم قبل التحديث',
    type: 'payable',
    amount: 600,
    currency: 'USD',
    amountUSD: 600,
    amountSYP: 900000,
    paidUSD: 100,
    paidSYP: 0,
    remainingUSD: 500,
    remainingSYP: 900000,
    source: 'personal_cash',
    destination: 'personal_cash',
    date: '2026-02-01',
    notes: 'بيانات حقيقية قديمة',
    status: 'partially_paid',
    isBusiness: false,
    createdAt: '2026-02-01T08:00:00.000Z',
    updatedAt: '2026-02-01T08:00:00.000Z',
  };
  await v6Adapter.run(
    `INSERT INTO other_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, source, destination, date, notes, status, isBusiness, paidAmount, remainingAmount, createdAt, updatedAt, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      legacyOther.id,
      legacyOther.personName,
      legacyOther.type,
      legacyOther.amount,
      legacyOther.currency,
      legacyOther.amountSYP,
      legacyOther.amountUSD,
      legacyOther.paidSYP,
      legacyOther.paidUSD,
      legacyOther.remainingSYP,
      legacyOther.remainingUSD,
      legacyOther.source,
      legacyOther.destination,
      legacyOther.date,
      legacyOther.notes,
      legacyOther.status,
      0,
      100,
      500,
      legacyOther.createdAt,
      legacyOther.updatedAt,
      JSON.stringify(legacyOther),
    ]
  );

  const legacyPersonal: PersonalDebt = {
    id: 'pdebt_pre_v7',
    personName: 'أخي (قديم قبل التحديث)',
    type: 'payable',
    amount: 1000,
    currency: 'USD',
    amountUSD: 1000,
    amountSYP: 0,
    paidUSD: 0,
    paidSYP: 0,
    remainingUSD: 1000,
    remainingSYP: 0,
    date: '2026-02-05',
    notes: 'دين مشروع قديم',
    status: 'active',
    createdAt: '2026-02-05T08:00:00.000Z',
    updatedAt: '2026-02-05T08:00:00.000Z',
  };
  await v6Adapter.run(
    `INSERT INTO personal_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, date, notes, status, createdAt, updatedAt, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      legacyPersonal.id,
      legacyPersonal.personName,
      legacyPersonal.type,
      legacyPersonal.amount,
      legacyPersonal.currency,
      legacyPersonal.amountSYP,
      legacyPersonal.amountUSD,
      legacyPersonal.paidSYP,
      legacyPersonal.paidUSD,
      legacyPersonal.remainingSYP,
      legacyPersonal.remainingUSD,
      legacyPersonal.date,
      legacyPersonal.notes,
      legacyPersonal.status,
      legacyPersonal.createdAt,
      legacyPersonal.updatedAt,
      JSON.stringify(legacyPersonal),
    ]
  );

  await LocalDatabase.init(true);

  const v7Row = await v6Adapter.query('SELECT version FROM schema_migrations WHERE version = 7;');
  assert(Boolean(v7Row.values && v7Row.values.length === 1), 'Test 6: Migration v7 recorded in schema_migrations');
  const v7Backup = await v6Adapter.query('SELECT value FROM app_settings WHERE key = ?;', ['pre_v7_safety_backup']);
  assert(Boolean(v7Backup.values?.[0]?.value), 'Test 6: pre_v7_safety_backup saved and verified before promotion');

  const migratedOther = LocalDatabase.getOtherDebts().find((d) => d.id === 'odebt_pre_v7');
  const migratedPersonal = LocalDatabase.getPersonalDebts().find((d) => d.id === 'pdebt_pre_v7');
  assert(
    migratedOther !== undefined &&
      migratedOther.isBusiness === true &&
      migratedOther.remainingUSD === 500 &&
      migratedOther.remainingSYP === 900000 &&
      migratedOther.paidUSD === 100 &&
      migratedOther.notes === 'بيانات حقيقية قديمة',
    'Test 6: Pre-v7 OtherDebt promoted to project with zero ID/amount/date/notes loss'
  );
  assert(
    migratedPersonal !== undefined &&
      migratedPersonal.isBusiness === true &&
      migratedPersonal.isOpeningBalance === true &&
      migratedPersonal.remainingUSD === 1000 &&
      migratedPersonal.date === '2026-02-05',
    'Test 6: Pre-v7 PersonalDebt promoted to project opening balance with zero data loss'
  );

  const reconV7 = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(reconV7.personalPayablesUSD ?? 0, 1000, 0.01, 'Test 6: Migrated PersonalDebt included in Project Liabilities');
  assertCloseTo(reconV7.otherPayablesUSD ?? 0, 500, 0.01, 'Test 6: Migrated OtherDebt included in Project Liabilities');
  assert(reconV7.isBalanced && reconV7.settlementDifferenceUSD === 0, 'Test 6: Migrated database reconciles to exact 0.00');

  const cashV7 = LocalDatabase.getCashBoxSummary();
  assert(
    cashV7.expectedCashUSD === 2000 && cashV7.expectedCashSYP === 3000000,
    'Test 6: Migration v7 does NOT alter existing CashBox USD or SYP'
  );

  console.log('\n====================================================================');
  console.log('🎉 ALL 6 OPENING BALANCES & PERSONAL/OTHER DEBTS ACCOUNTING TESTS PASSED! ✓');
  console.log('====================================================================\n');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
