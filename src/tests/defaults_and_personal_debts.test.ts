import fs from 'fs';
import path from 'path';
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

async function runTests(): Promise<void> {
  console.log('\n============================================================');
  console.log('🧪 TESTING FORM DEFAULTS & INDEPENDENT PERSONAL/OTHER DEBTS');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // -------------------------------------------------------------------------
  // 1. Static Verification of Part 1 (Defaults = 0/empty) & Preserved Invoices
  // -------------------------------------------------------------------------
  console.log('--- TEST 1: All Input Form Defaults Clean & Invoice Cartons Preserved ---');

  const productsSrc = fs.readFileSync(path.resolve('src/components/products/ProductsView.tsx'), 'utf8');
  assert(!productsSrc.includes('useState(12)'), 'ProductsView piecesPerCarton does not default to 12');
  assert(!productsSrc.includes('useState(10)'), 'ProductsView purchaseCost/stock does not default to 10');
  assert(!productsSrc.includes('setPiecesPerCarton(12)'), 'ProductsView handleOpenAdd does not prefill 12');
  assert(!productsSrc.includes('setPurchaseCost(15)'), 'ProductsView handleOpenAdd does not prefill 15');
  assert(!productsSrc.includes('setDefaultSellingPrice(18)'), 'ProductsView handleOpenAdd does not prefill 18');
  assert(!productsSrc.includes('setInitialStockCartons(10)'), 'ProductsView handleOpenAdd does not prefill 10');
  assert(productsSrc.includes('useState(0)') && productsSrc.includes('setPiecesPerCarton(0)'), 'ProductsView numeric defaults start at 0');

  const customersSrc = fs.readFileSync(path.resolve('src/components/customers/CustomersView.tsx'), 'utf8');
  assert(!customersSrc.includes('useState<number>(100000)'), 'CustomersView paymentAmount does not default to 100000');
  assert(customersSrc.includes('const [paymentAmount, setPaymentAmount] = useState<number>(0);'), 'CustomersView paymentAmount starts at 0');

  const expensesSrc = fs.readFileSync(path.resolve('src/components/expenses/ExpensesView.tsx'), 'utf8');
  assert(!expensesSrc.includes('useState<number>(50000)'), 'ExpensesView amount does not default to 50000');
  assert(!expensesSrc.includes('setAmount(25000)'), 'ExpensesView handleOpenAdd does not prefill 25000');
  assert(expensesSrc.includes('setAmount(0);'), 'ExpensesView handleOpenAdd sets amount to 0');

  const goodsModalSrc = fs.readFileSync(path.resolve('src/components/cashbox/GoodsWithdrawalModal.tsx'), 'utf8');
  assert(!goodsModalSrc.includes('const [cartons, setCartons] = useState<number>(1);'), 'GoodsWithdrawalModal cartons does not default to 1');
  assert(goodsModalSrc.includes('const [cartons, setCartons] = useState<number>(0);'), 'GoodsWithdrawalModal cartons starts at 0');

  const otherDebtsSrc = fs.readFileSync(path.resolve('src/components/debts/OtherDebtsView.tsx'), 'utf8');
  assert(otherDebtsSrc.includes('setRepaySYP(0);') && otherDebtsSrc.includes('setRepayUSD(0);'), 'OtherDebtsView repayment modal inputs strictly start at 0');

  const settingsModalSrc = fs.readFileSync(path.resolve('src/components/settings/SettingsModal.tsx'), 'utf8');
  assert(!settingsModalSrc.includes("formData.partnerName || 'أبو عمر'"), 'SettingsModal removes hardcoded partner fallback');

  // Strict preservation check: SalesView & PurchasesView MUST keep itemCartons = 1
  const salesSrc = fs.readFileSync(path.resolve('src/components/sales/SalesView.tsx'), 'utf8');
  assert(salesSrc.includes('const [itemCartons, setItemCartons] = useState<number>(1);'), 'SalesView preserves itemCartons = 1 initial state');
  assert(salesSrc.includes('setItemCartons(1);'), 'SalesView preserves setItemCartons(1) reset');

  const purchasesSrc = fs.readFileSync(path.resolve('src/components/purchases/PurchasesView.tsx'), 'utf8');
  assert(purchasesSrc.includes('const [itemCartons, setItemCartons] = useState<number>(1);'), 'PurchasesView preserves itemCartons = 1 initial state');
  assert(purchasesSrc.includes('setItemCartons(1);'), 'PurchasesView preserves setItemCartons(1) reset');

  // -------------------------------------------------------------------------
  // 2. Pre-v6 -> v6 SQLite Migration Safety Check (Zero Data Loss)
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 2: Pre-v6 -> v6 SQLite Migration Preserves Legacy Debts ---');
  const adapter = await SqliteService.createSqlJsAdapter();
  SqliteService.setTestingDatabase(adapter);

  // Build realistic v5 schema (without v6 dual-currency columns on personal_debts / other_debts / other_debt_payments)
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
    CREATE TABLE IF NOT EXISTS personal_debts (id TEXT PRIMARY KEY, personName TEXT, amount REAL, currency TEXT, date TEXT, notes TEXT, status TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS other_debts (id TEXT PRIMARY KEY, personName TEXT, type TEXT, amount REAL, currency TEXT, source TEXT, destination TEXT, date TEXT, notes TEXT, status TEXT, isBusiness INTEGER, paidAmount REAL, remainingAmount REAL, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS other_debt_payments (id TEXT PRIMARY KEY, debtId TEXT, personName TEXT, amount REAL, currency TEXT, paymentCurrency TEXT, paymentAmount REAL, allocatedAmount REAL, allocatedCurrency TEXT, exchangeRate REAL, destination TEXT, source TEXT, date TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customer_credit_allocations (id TEXT PRIMARY KEY, invoiceId TEXT, creditId TEXT, customerId TEXT, amountUsed REAL, currency TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS daily_audits (id TEXT PRIMARY KEY, asOfDate TEXT, timestamp TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS physical_audit_sessions (id TEXT PRIMARY KEY, date TEXT, type TEXT, exchangeRate REAL, totalStockDiscrepancyUSD REAL, totalCashDiscrepancyUSD REAL, unexplainedDifferenceUSD REAL, notes TEXT, createdAt TEXT, raw_json TEXT);
  `);

  for (const v of [1, 2, 3, 4, 5]) {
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
    initialCashSYP: 3000000,
    initialCashUSD: 1000,
    hasPartner: false,
    partnerName: '',
    partnerCapitalUSD: 0,
  };
  await SqliteService.saveSettings(settings);

  const legacyOtherDebt: OtherDebt = {
    id: 'odebt_legacy_1',
    personName: 'سامر (قديم)',
    type: 'payable',
    amount: 200,
    currency: 'USD',
    source: 'personal_cash',
    destination: 'personal_cash',
    date: '2026-03-10',
    notes: 'التزام قديم',
    status: 'active',
    paidAmount: 50,
    remainingAmount: 150,
    isBusiness: false,
    createdAt: '2026-03-10T10:00:00.000Z',
    updatedAt: '2026-03-10T10:00:00.000Z',
  };
  await adapter.run(
    `INSERT INTO other_debts (id, personName, type, amount, currency, source, destination, date, notes, status, isBusiness, paidAmount, remainingAmount, createdAt, updatedAt, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      legacyOtherDebt.id,
      legacyOtherDebt.personName,
      legacyOtherDebt.type,
      legacyOtherDebt.amount,
      legacyOtherDebt.currency,
      legacyOtherDebt.source,
      legacyOtherDebt.destination,
      legacyOtherDebt.date,
      legacyOtherDebt.notes,
      legacyOtherDebt.status,
      0,
      50,
      150,
      legacyOtherDebt.createdAt,
      legacyOtherDebt.updatedAt,
      JSON.stringify(legacyOtherDebt),
    ]
  );

  const legacyPersonalDebt: PersonalDebt = {
    id: 'pdebt_legacy_1',
    personName: 'مازن (قديم)',
    amount: 500000,
    currency: 'SYP',
    date: '2026-03-12',
    notes: 'دين شخصي قديم',
    status: 'active',
    createdAt: '2026-03-12T10:00:00.000Z',
    updatedAt: '2026-03-12T10:00:00.000Z',
  };
  await adapter.run(
    `INSERT INTO personal_debts (id, personName, amount, currency, date, notes, status, createdAt, updatedAt, raw_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      legacyPersonalDebt.id,
      legacyPersonalDebt.personName,
      legacyPersonalDebt.amount,
      legacyPersonalDebt.currency,
      legacyPersonalDebt.date,
      legacyPersonalDebt.notes,
      legacyPersonalDebt.status,
      legacyPersonalDebt.createdAt,
      legacyPersonalDebt.updatedAt,
      JSON.stringify(legacyPersonalDebt),
    ]
  );

  await LocalDatabase.init(true);

  const v6Check = await adapter.query('SELECT version FROM schema_migrations WHERE version = 6;');
  assert(Boolean(v6Check.values && v6Check.values.length === 1), 'Migration v6 recorded in schema_migrations');
  const safetyRes = await adapter.query('SELECT value FROM app_settings WHERE key = ?;', ['pre_v6_safety_backup']);
  assert(Boolean(safetyRes.values?.[0]?.value), 'Pre-v6 safety backup saved before debt table migration');

  const migratedOther = LocalDatabase.getOtherDebts().find((d) => d.id === 'odebt_legacy_1');
  assert(migratedOther !== undefined && migratedOther.remainingUSD === 150 && migratedOther.paidUSD === 50 && migratedOther.remainingSYP === 0, 'Legacy OtherDebt enriched cleanly without losing balances');

  const migratedPersonal = LocalDatabase.getPersonalDebts().find((d) => d.id === 'pdebt_legacy_1');
  assert(migratedPersonal !== undefined && migratedPersonal.remainingSYP === 500000 && migratedPersonal.remainingUSD === 0, 'Legacy PersonalDebt enriched cleanly without losing balance');

  // -------------------------------------------------------------------------
  // 3. Dual-Currency Simultaneous Debts + Isolation + Partial Repayments
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 3: Dual-Currency OtherDebts, Partial Repayment & Strict Isolation ---');

  const baseRecon = LocalDatabase.getCapitalReconciliation();
  const baseCash = LocalDatabase.getCashBoxSummary();
  const baseSupplierDebtUSD = baseRecon.supplierDebtUSD;
  const baseSupplierDebtSYP = baseRecon.supplierDebtSYP;
  const baseCapitalUSD = baseRecon.netInvestedCapitalUSD;
  const baseProfitUSD = baseRecon.operatingProfitUSD;

  // A. Business Payable (Borrowed into business_cash in BOTH USD & SYP simultaneously)
  const dualPayable = LocalDatabase.addOtherDebt({
    personName: 'مقرض العمل الثنائي',
    type: 'payable',
    amountUSD: 400,
    amountSYP: 1200000,
    source: 'business_cash',
    destination: 'business_cash',
    date: new Date().toISOString().slice(0, 10),
    notes: 'قرض تشغيلي بعملتين',
    status: 'active',
    isBusiness: true,
  });

  assert(dualPayable.amountUSD === 400 && dualPayable.amountSYP === 1200000, 'Dual payable stored USD=400 and SYP=1,200,000 independently');

  const cashAfterBorrow = LocalDatabase.getCashBoxSummary();
  assert(cashAfterBorrow.expectedCashUSD === baseCash.expectedCashUSD + 400, 'Business Cash USD increased by $400');
  assert(cashAfterBorrow.expectedCashSYP === baseCash.expectedCashSYP + 1200000, 'Business Cash SYP increased by 1,200,000 SYP');

  const reconAfterBorrow = LocalDatabase.getCapitalReconciliation();
  assertCloseTo(reconAfterBorrow.otherPayablesUSD, baseRecon.otherPayablesUSD + 400, 0.01, 'Classified as Other Payable USD (+$400)');
  assertCloseTo(reconAfterBorrow.otherPayablesSYP, baseRecon.otherPayablesSYP + 1200000, 1, 'Classified as Other Payable SYP (+1,200,000)');
  assert(reconAfterBorrow.netInvestedCapitalUSD === baseCapitalUSD, 'Borrowed loan is NEVER classified as Partner Capital');
  assert(reconAfterBorrow.supplierDebtUSD === baseSupplierDebtUSD && reconAfterBorrow.supplierDebtSYP === baseSupplierDebtSYP, 'Borrowed loan does NOT alter Supplier Debts');
  assert(reconAfterBorrow.operatingProfitUSD === baseProfitUSD, 'Borrowed loan does NOT alter Operating Profit');
  assertCloseTo(reconAfterBorrow.settlementDifferenceUSD, 0, 0.01, 'Balance sheet remains exactly balanced (diff === 0)');

  // B. Partial dual repayment ($150 USD + 500,000 SYP from business cashbox)
  const repayRes1 = LocalDatabase.addOtherDebtDualPayment(dualPayable.id, {
    amountUSD: 150,
    amountSYP: 500000,
    source: 'business_cash',
    date: new Date().toISOString().slice(0, 10),
    notes: 'دفعة جزئية بعملتين',
  });
  assert(repayRes1.debt.paidUSD === 150 && repayRes1.debt.remainingUSD === 250, 'USD reduced independently: paid=150, remaining=250');
  assert(repayRes1.debt.paidSYP === 500000 && repayRes1.debt.remainingSYP === 700000, 'SYP reduced independently: paid=500,000, remaining=700,000');
  assert(repayRes1.debt.status === 'partially_paid', 'Status transitions cleanly to partially_paid');

  // Repaying only SYP must NOT touch USD
  const repayRes2 = LocalDatabase.addOtherDebtDualPayment(dualPayable.id, {
    amountUSD: 0,
    amountSYP: 700000,
    source: 'business_cash',
    date: new Date().toISOString().slice(0, 10),
  });
  assert(repayRes2.debt.remainingSYP === 0 && repayRes2.debt.remainingUSD === 250, 'Full SYP payoff does NOT convert or alter remaining $250 USD');

  // Repaying final USD settles the debt
  const repayRes3 = LocalDatabase.addOtherDebtDualPayment(dualPayable.id, {
    amountUSD: 250,
    amountSYP: 0,
    source: 'business_cash',
    date: new Date().toISOString().slice(0, 10),
  });
  assert(repayRes3.debt.status === 'settled' && repayRes3.debt.remainingUSD === 0 && repayRes3.debt.remainingSYP === 0, 'Full dual settlement marks status=settled cleanly');

  const cashAfterFullRepay = LocalDatabase.getCashBoxSummary();
  assert(cashAfterFullRepay.expectedCashUSD === baseCash.expectedCashUSD, 'Cash USD returns exactly to baseline after full repayment');
  assert(cashAfterFullRepay.expectedCashSYP === baseCash.expectedCashSYP, 'Cash SYP returns exactly to baseline after full repayment');

  // C. Personal Isolated Debt (outside business: isBusiness = false)
  const isolatedReceivable = LocalDatabase.addOtherDebt({
    personName: 'قريب (خارج العمل)',
    type: 'receivable',
    amountUSD: 100,
    amountSYP: 300000,
    source: 'personal_cash',
    destination: 'personal_cash',
    date: new Date().toISOString().slice(0, 10),
    status: 'active',
    isBusiness: false,
  });

  const cashAfterPersonal = LocalDatabase.getCashBoxSummary();
  const reconAfterPersonal = LocalDatabase.getCapitalReconciliation();
  assert(cashAfterPersonal.expectedCashUSD === baseCash.expectedCashUSD && cashAfterPersonal.expectedCashSYP === baseCash.expectedCashSYP, 'Personal debt outside business does not change Business CashBox');
  assert(reconAfterPersonal.otherReceivablesUSD === baseRecon.otherReceivablesUSD && reconAfterPersonal.otherReceivablesSYP === baseRecon.otherReceivablesSYP, 'Personal outside-business receivable excluded from business balance sheet');

  // Test Edit + Atomic Delete
  LocalDatabase.updateOtherDebt({
    ...isolatedReceivable,
    amountUSD: 150,
    amountSYP: 300000,
  });
  const editedItem = LocalDatabase.getOtherDebts().find((d) => d.id === isolatedReceivable.id)!;
  assert(editedItem.remainingUSD === 150 && editedItem.remainingSYP === 300000, 'Edit updates dual amounts cleanly');

  LocalDatabase.deleteOtherDebt(dualPayable.id);
  LocalDatabase.deleteOtherDebt(isolatedReceivable.id);
  assert(!LocalDatabase.getOtherDebts().some((d) => d.id === dualPayable.id), 'Deleted debt removed cleanly');
  assert(LocalDatabase.getOtherDebtPayments().filter((p) => p.debtId === dualPayable.id).length === 0, 'Linked payments removed on delete');

  // -------------------------------------------------------------------------
  // 4. Dual-Currency PersonalDebt + SQLite Persistence & Backup Round-Trip
  // -------------------------------------------------------------------------
  console.log('\n--- TEST 4: Dual PersonalDebt + SQLite Flush + Backup Restore ---');
  const dualPersonal = LocalDatabase.addPersonalDebt({
    type: 'payable',
    personName: 'دين شخصي ثنائي',
    amountUSD: 80,
    amountSYP: 400000,
    date: new Date().toISOString().slice(0, 10),
    status: 'active',
  });
  const updatedPersonal = LocalDatabase.addPersonalDebtPayment(dualPersonal.id, {
    amountUSD: 30,
    amountSYP: 100000,
  });
  assert(updatedPersonal.remainingUSD === 50 && updatedPersonal.remainingSYP === 300000 && updatedPersonal.status === 'partially_paid', 'PersonalDebt partial repayment updates independent USD & SYP remaining balances');

  const audit = LocalDatabase.getDailyInventoryAudit();
  assert((audit.personalDebtsSYP ?? 0) === 500000 + 300000, `Audit sums dual-currency personal SYP remaining (got ${audit.personalDebtsSYP})`);
  assertCloseTo(audit.personalDebtsUSD ?? 0, 50, 0.01, 'Audit sums dual-currency personal USD remaining');

  await SqliteService.flush();
  const dbRows = await adapter.query('SELECT remainingSYP, remainingUSD FROM personal_debts WHERE id = ?;', [dualPersonal.id]);
  assert(dbRows.values?.[0]?.remainingSYP === 300000 && dbRows.values?.[0]?.remainingUSD === 50, 'Dual personal debt columns persisted accurately to SQLite');

  const backupJson = LocalDatabase.exportBackup();
  const restoreRes = LocalDatabase.importBackup(backupJson);
  assert(restoreRes.success, 'Backup import succeeds cleanly with dual-currency debt records');

  console.log('\n============================================================');
  console.log('🎉 ALL DEFAULTS & PERSONAL/OTHER DEBTS TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
