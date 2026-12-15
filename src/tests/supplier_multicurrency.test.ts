import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { AppSettings, Supplier, SupplierTransaction } from '../types';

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

async function runSupplierMultiCurrencyTests(): Promise<void> {
  console.log('\n============================================================');
  console.log('🧪 RUNNING MULTI-CURRENCY SUPPLIER ACCOUNTING TEST SUITE');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // -------------------------------------------------------------------------
  // MIGRATION v5 SAFETY CHECK (v4 -> v5 on pre-existing Android SQLite DB)
  // -------------------------------------------------------------------------
  console.log('--- TEST 0: Pre-v5 -> v5 SQLite Migration Preserves Legacy Suppliers & Data ---');
  const preV5Adapter = await SqliteService.createSqlJsAdapter();
  SqliteService.setTestingDatabase(preV5Adapter);

  // Simulate legacy pre-v5 schema (without address, initialDebtSYP, openingBalanceSYP/USD, paymentGroupId)
  await preV5Adapter.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, migratedAt TEXT, details TEXT);
    CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, name TEXT, unit TEXT, piecesPerCarton INTEGER, costCurrency TEXT, purchaseCost REAL, totalPiecesInStock INTEGER, barcode TEXT, notes TEXT, isArchived INTEGER, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS inventory_batches (id TEXT PRIMARY KEY, productId TEXT, productName TEXT, supplierId TEXT, supplierName TEXT, purchaseInvoiceId TEXT, date TEXT, quantityTotalPieces INTEGER, remainingPieces INTEGER, unitCost REAL, currency TEXT, exchangeRate REAL, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY, invoiceNumber TEXT, customerId TEXT, customerName TEXT, customerShop TEXT, date TEXT, currency TEXT, subtotal REAL, discount REAL, finalTotal REAL, paidAmount REAL, remainingDebt REAL, exchangeRate REAL, isFixedUSD INTEGER, fixedUSDAmount REAL, totalCost REAL, expectedProfit REAL, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS purchases (id TEXT PRIMARY KEY, invoiceNumber TEXT, supplierId TEXT, supplierName TEXT, supplierCompany TEXT, date TEXT, currency TEXT, invoiceExchangeRate REAL, subtotal REAL, discount REAL, finalTotal REAL, totalUSD REAL, totalSYP REAL, totalEquivalentUSD REAL, paidUSD REAL, paidSYP REAL, remainingDebtUSD REAL, supplierCreditUSD REAL, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customers (id TEXT PRIMARY KEY, name TEXT, phone TEXT, shopName TEXT, address TEXT, initialDebt REAL, initialDebtUSD REAL, initialDebtSYP REAL, currency TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customer_credits (id TEXT PRIMARY KEY, customerId TEXT, customerName TEXT, amount REAL, remainingAmount REAL, currency TEXT, sourceType TEXT, sourceReferenceId TEXT, date TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS suppliers (id TEXT PRIMARY KEY, name TEXT, company TEXT, phone TEXT, initialDebt REAL, initialDebtUSD REAL, currency TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS customer_payments (id TEXT PRIMARY KEY, customerId TEXT, customerName TEXT, amount REAL, currency TEXT, date TEXT, paymentMethod TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
    CREATE TABLE IF NOT EXISTS supplier_transactions (id TEXT PRIMARY KEY, supplierId TEXT, supplierName TEXT, type TEXT, amount REAL, currency TEXT, date TEXT, invoiceId TEXT, invoiceNumber TEXT, amountUSD REAL, amountSYP REAL, exchangeRate REAL, creditUSD REAL, relatedCapitalTransactionId TEXT, notes TEXT, createdAt TEXT, raw_json TEXT);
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

  for (const v of [1, 2, 3, 4]) {
    await preV5Adapter.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [v, '2026-03-01T00:00:00Z', `v${v}`]
    );
  }

  const baseSettings: AppSettings = {
    exchangeRate: 15000,
    baseCurrency: 'SYP',
    centerName: 'مركز العطايا لتوزيع المواد الغذائية',
    centerPhone: '0999111222',
    centerAddress: 'دمشق - سوق الهال',
    receiptFooter: 'أهلاً بكم',
    initialCashSYP: 5000000,
    initialCashUSD: 2000,
    hasPartner: false,
    partnerName: '',
    partnerCapitalUSD: 0,
  };
  await SqliteService.saveSettings(baseSettings);

  const legacySuppSYP: Supplier = {
    id: 'supp_legacy_1',
    name: 'مورد قديم ليرة',
    company: 'شركة الشام',
    phone: '0911000111',
    initialDebt: 400000,
    currency: 'SYP',
    notes: 'بيانات قديمة قبل التحديث',
    createdAt: '2026-02-01T10:00:00.000Z',
  };
  const legacySuppUSD: Supplier = {
    id: 'supp_legacy_2',
    name: 'مورد قديم دولار',
    phone: '0922000222',
    initialDebt: 120,
    currency: 'USD',
    createdAt: '2026-02-02T10:00:00.000Z',
  };
  for (const ls of [legacySuppSYP, legacySuppUSD]) {
    await preV5Adapter.run(
      `INSERT INTO suppliers (id, name, company, phone, initialDebt, initialDebtUSD, currency, notes, createdAt, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        ls.id,
        ls.name,
        ls.company || '',
        ls.phone || '',
        ls.initialDebt,
        ls.currency === 'USD' ? ls.initialDebt : 0,
        ls.currency,
        ls.notes || '',
        ls.createdAt,
        JSON.stringify(ls),
      ]
    );
  }

  await LocalDatabase.init(true);

  const preV5SafetyBackup = await SqliteService.loadMetadataValue('pre_v5_safety_backup');
  assert(preV5SafetyBackup !== null, 'Pre-v5 safety backup saved in SQLite before migrating suppliers');

  const migratedSuppliers = LocalDatabase.getSuppliers();
  assert(migratedSuppliers.length === 2, 'Both existing legacy suppliers preserved without deletion');
  const m1 = migratedSuppliers.find((s) => s.id === 'supp_legacy_1')!;
  const m2 = migratedSuppliers.find((s) => s.id === 'supp_legacy_2')!;
  assert(m1.openingBalanceSYP === 400000 && m1.openingBalanceUSD === 0, 'Legacy SYP supplier migrated to openingBalanceSYP=400,000, USD=0');
  assert(m2.openingBalanceSYP === 0 && m2.openingBalanceUSD === 120, 'Legacy USD supplier migrated to openingBalanceSYP=0, USD=120');

  const migRes = await preV5Adapter.query('SELECT version FROM schema_migrations ORDER BY version ASC;');
  const migVersions = (migRes.values || []).map((r: { version: number }) => Number(r.version));
  assert(migVersions.includes(5), `Migration v5 recorded in schema_migrations (${migVersions.join(',')})`);

  // -------------------------------------------------------------------------
  // SCENARIO 1: Supplier "حورية" with SYP 1,500,000 + USD $300 Opening Balance
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO 1: Dual-Currency Opening Balance Supplier ("حورية") ---');
  const initialPurCount = LocalDatabase.getPurchaseInvoices().length;

  const houria = LocalDatabase.addSupplier({
    name: 'حورية',
    phone: '0933445566',
    address: 'دمشق - الميدان',
    notes: 'مورد رئيسي للمعلبات والزيوت',
    openingBalanceSYP: 1500000,
    openingBalanceUSD: 300,
    currency: 'SYP',
    initialDebt: 1500000,
  });

  assert(houria.name === 'حورية', 'Supplier name saved as حورية');
  assert(houria.address === 'دمشق - الميدان', 'Optional address field persisted');
  assert(houria.openingBalanceSYP === 1500000, 'openingBalanceSYP stored independently as 1,500,000');
  assert(houria.openingBalanceUSD === 300, 'openingBalanceUSD stored independently as 300');
  assert(
    LocalDatabase.getPurchaseInvoices().length === initialPurCount,
    'Opening balance did NOT create a fake purchase invoice'
  );

  // Confirm exchange rate changes do NOT alter original SYP/USD debt balances
  const savedSettings = LocalDatabase.getSettings();
  LocalDatabase.saveSettings({ ...savedSettings, exchangeRate: 20000 });
  const houriaDualAtNewRate = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(
    houriaDualAtNewRate.syp === 1500000 && houriaDualAtNewRate.usd === 300,
    'Changing FX rate to 20,000 did NOT alter حورية SYP (1,500,000) or USD (300) balances'
  );
  LocalDatabase.saveSettings(savedSettings); // restore 15000

  // -------------------------------------------------------------------------
  // SCENARIO 2 & 3: SYP-only, USD-only, and Zero-Zero Suppliers
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIOS 2 & 3: SYP-only, USD-only, and Zero Opening Balance Suppliers ---');
  const suppSypOnly = LocalDatabase.addSupplier({
    name: 'مورد ليرة فقط',
    openingBalanceSYP: 800000,
    openingBalanceUSD: 0,
    currency: 'SYP',
    initialDebt: 800000,
  });
  const sypOnlyBal = LocalDatabase.getSupplierDualBalance(suppSypOnly.id);
  assert(sypOnlyBal.syp === 800000 && sypOnlyBal.usd === 0, 'SYP-only supplier: 800,000 SYP and $0 USD');

  const suppUsdOnly = LocalDatabase.addSupplier({
    name: 'مورد دولار فقط',
    openingBalanceSYP: 0,
    openingBalanceUSD: 250,
    currency: 'USD',
    initialDebt: 250,
  });
  const usdOnlyBal = LocalDatabase.getSupplierDualBalance(suppUsdOnly.id);
  assert(usdOnlyBal.syp === 0 && usdOnlyBal.usd === 250, 'USD-only supplier: 0 SYP and $250 USD');

  const suppZero = LocalDatabase.addSupplier({
    name: 'مورد برصيد صفري',
    openingBalanceSYP: 0,
    openingBalanceUSD: 0,
    currency: 'SYP',
    initialDebt: 0,
  });
  const zeroBal = LocalDatabase.getSupplierDualBalance(suppZero.id);
  assert(zeroBal.syp === 0 && zeroBal.usd === 0, 'Zero-balance supplier accepted with 0 SYP and $0 USD');

  // -------------------------------------------------------------------------
  // SCENARIO 4: Partial SYP Payment (touches SYP only, leaves USD intact)
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO 4: Partial SYP Payment Deducts SYP Only ---');
  const cashBeforeSypPay = LocalDatabase.getCashBoxSummary();
  const paySypOnly = LocalDatabase.addSupplierDualPayment({
    supplierId: houria.id,
    supplierName: houria.name,
    amountSYP: 200000,
    amountUSD: 0,
    date: '2026-04-01T10:00:00.000Z',
    paymentMethod: 'cash',
    notes: 'دفعة جزئية بالليرة',
  });
  assert(paySypOnly.length === 1 && paySypOnly[0].currency === 'SYP', 'Single SYP transaction recorded');

  const balAfterSypPay = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(balAfterSypPay.syp === 1300000, `SYP balance reduced to 1,300,000 (got ${balAfterSypPay.syp})`);
  assert(balAfterSypPay.usd === 300, `USD balance stayed untouched at $300 (got ${balAfterSypPay.usd})`);

  const cashAfterSypPay = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfterSypPay.expectedCashSYP === cashBeforeSypPay.expectedCashSYP - 200000 &&
      cashAfterSypPay.expectedCashUSD === cashBeforeSypPay.expectedCashUSD,
    'CashBox deducted 200,000 SYP and left USD cash unchanged'
  );

  // -------------------------------------------------------------------------
  // SCENARIO 5: Partial USD Payment (touches USD only, leaves SYP intact)
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO 5: Partial USD Payment Deducts USD Only ---');
  const payUsdOnly = LocalDatabase.addSupplierDualPayment({
    supplierId: houria.id,
    supplierName: houria.name,
    amountSYP: 0,
    amountUSD: 50,
    date: '2026-04-02T10:00:00.000Z',
    paymentMethod: 'cash',
    notes: 'دفعة جزئية بالدولار',
  });
  assert(payUsdOnly.length === 1 && payUsdOnly[0].currency === 'USD', 'Single USD transaction recorded');

  const balAfterUsdPay = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(balAfterUsdPay.syp === 1300000, `SYP balance stayed untouched at 1,300,000 (got ${balAfterUsdPay.syp})`);
  assert(balAfterUsdPay.usd === 250, `USD balance reduced to $250 (got ${balAfterUsdPay.usd})`);

  const cashAfterUsdPay = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfterUsdPay.expectedCashUSD === cashAfterSypPay.expectedCashUSD - 50 &&
      cashAfterUsdPay.expectedCashSYP === cashAfterSypPay.expectedCashSYP,
    'CashBox deducted $50 USD and left SYP cash unchanged'
  );

  // -------------------------------------------------------------------------
  // SCENARIO 6: Simultaneous Dual Payment + Independent Currency Settlement + Statement Verification
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO 6: Simultaneous Dual Payment, Settlement & Statement Running Balances ---');
  const dualTxs = LocalDatabase.addSupplierDualPayment({
    supplierId: houria.id,
    supplierName: houria.name,
    amountSYP: 500000,
    amountUSD: 100,
    date: '2026-04-03T10:00:00.000Z',
    paymentMethod: 'cash',
    notes: 'سداد مشترك بالليرة والدولار',
  });
  assert(dualTxs.length === 2, 'Simultaneous dual payment created 2 linked ledger entries');
  assert(
    Boolean(dualTxs[0].paymentGroupId) && dualTxs[0].paymentGroupId === dualTxs[1].paymentGroupId,
    'Both legs share the same paymentGroupId'
  );

  const balAfterDual = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(balAfterDual.syp === 800000, `SYP remaining = 800,000 (got ${balAfterDual.syp})`);
  assert(balAfterDual.usd === 150, `USD remaining = $150 (got ${balAfterDual.usd})`);

  // Explicit cross-currency settlement: convert 150,000 SYP -> $10 USD at explicit FX rate 15,000
  const cashBeforeSettle = LocalDatabase.getCashBoxSummary();
  const settleTx = LocalDatabase.addSupplierCurrencySettlement({
    supplierId: houria.id,
    supplierName: houria.name,
    fromCurrency: 'SYP',
    fromAmount: 150000,
    exchangeRate: 15000,
    date: '2026-04-04T10:00:00.000Z',
    notes: 'اتفاق تسوية جزء من الليرة إلى دولار',
  });
  assert(settleTx.type === 'currency_settlement', 'Currency settlement stored with type=currency_settlement');

  const cashAfterSettle = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfterSettle.expectedCashSYP === cashBeforeSettle.expectedCashSYP &&
      cashAfterSettle.expectedCashUSD === cashBeforeSettle.expectedCashUSD,
    'Explicit currency settlement did NOT alter CashBox balances'
  );

  const balAfterSettle = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(balAfterSettle.syp === 650000, `SYP balance after settlement = 650,000 (got ${balAfterSettle.syp})`);
  assert(balAfterSettle.usd === 160, `USD balance after settlement = $160 (got ${balAfterSettle.usd})`);

  const statement = LocalDatabase.getSupplierStatement(houria.id)!;
  assert(statement !== null, 'Supplier statement generated');
  assert(statement.openingSYP === 1500000 && statement.openingUSD === 300, 'Statement summary opening matches original values');
  assert(statement.totalInvoicesCount === 0, 'Statement shows 0 purchase invoices');
  assert(statement.totalPaymentsSYP === 700000, `Statement totalPaymentsSYP = 700,000 (got ${statement.totalPaymentsSYP})`);
  assert(statement.totalPaymentsUSD === 150, `Statement totalPaymentsUSD = 150 (got ${statement.totalPaymentsUSD})`);
  assert(statement.currentBalanceSYP === 650000 && statement.currentBalanceUSD === 160, 'Statement current balance matches dual balance');

  // Verify chronological running balances across the 5 rows: opening -> syp pay -> usd pay -> dual pay -> settlement
  assert(statement.rows.length === 5, `Statement grouped dual payment cleanly into 5 rows (got ${statement.rows.length})`);
  assert(statement.rows[0].balanceAfterSYP === 1500000 && statement.rows[0].balanceAfterUSD === 300, 'Row 0 (Opening): 1,500,000 SYP | $300');
  assert(statement.rows[1].balanceAfterSYP === 1300000 && statement.rows[1].balanceAfterUSD === 300, 'Row 1 (SYP Pay): 1,300,000 SYP | $300');
  assert(statement.rows[2].balanceAfterSYP === 1300000 && statement.rows[2].balanceAfterUSD === 250, 'Row 2 (USD Pay): 1,300,000 SYP | $250');
  assert(statement.rows[3].balanceAfterSYP === 800000 && statement.rows[3].balanceAfterUSD === 150, 'Row 3 (Dual Pay): 800,000 SYP | $150');
  assert(statement.rows[4].balanceAfterSYP === 650000 && statement.rows[4].balanceAfterUSD === 160, 'Row 4 (Settlement): 650,000 SYP | $160');

  const capRec = LocalDatabase.getCapitalReconciliation(undefined, 15000);
  assert(capRec.isBalanced === true, `Capital reconciliation stays balanced (diff=${capRec.settlementDifferenceUSD})`);
  assertCloseTo(capRec.settlementDifferenceUSD, 0, 0.01, 'Settlement difference USD is $0.00');

  // -------------------------------------------------------------------------
  // SCENARIO 7: Persistence Across App Close & Reopen on SQLite
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO 7: Persistence Across Simulated App Close & Reopen (SQLite) ---');
  await LocalDatabase.flush();
  const dbBytes: Uint8Array = preV5Adapter.exportBytes();
  await preV5Adapter.close();

  const reopenedAdapter = await SqliteService.createSqlJsAdapter(dbBytes);
  SqliteService.setTestingDatabase(reopenedAdapter);
  await LocalDatabase.init(true); // Wipes memoryStorage and reloads strictly from reopened SQLite DB

  const reloadedHouria = LocalDatabase.getSuppliers().find((s) => s.id === houria.id)!;
  assert(Boolean(reloadedHouria), 'Supplier حورية reloaded after SQLite close & reopen');
  assert(
    reloadedHouria.openingBalanceSYP === 1500000 &&
      reloadedHouria.openingBalanceUSD === 300 &&
      reloadedHouria.address === 'دمشق - الميدان' &&
      reloadedHouria.notes === 'مورد رئيسي للمعلبات والزيوت',
    'All multi-currency supplier fields persisted accurately in SQLite'
  );
  const reloadedDual = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(
    reloadedDual.syp === 650000 && reloadedDual.usd === 160,
    `Reloaded dual balance remains 650,000 SYP | $160 (got ${reloadedDual.syp} SYP | ${reloadedDual.usd} USD)`
  );
  const reloadedStatement = LocalDatabase.getSupplierStatement(houria.id)!;
  assert(reloadedStatement.rows.length === 5, 'All 5 grouped statement rows including paymentGroupId & settlementDetails persisted');

  // -------------------------------------------------------------------------
  // SCENARIO 8: JSON Backup Export & Restore Compatibility (v5 & Pre-v5)
  // -------------------------------------------------------------------------
  console.log('\n--- SCENARIO 8: JSON Backup Export & Restore Compatibility ---');
  const v5BackupJson = LocalDatabase.exportBackup();
  const parsedV5Backup = JSON.parse(v5BackupJson);
  assert(parsedV5Backup.backupVersion === '2.5.0' && parsedV5Backup.databaseVersion >= 5, 'Exported backup metadata reflects databaseVersion >= 5 (backupVersion 2.5.0)');
  assert(parsedV5Backup.suppliers.length === 6, `Export contains all 6 suppliers (got ${parsedV5Backup.suppliers.length})`);

  // Wipe suppliers temporarily, then restore from v5BackupJson
  LocalDatabase.saveSuppliers([]);
  LocalDatabase.saveSupplierTransactions([]);
  await LocalDatabase.flush();
  assert(LocalDatabase.getSuppliers().length === 0, 'Cleared state prior to restore test');

  const restoreV5Res = LocalDatabase.importBackup(v5BackupJson);
  assert(restoreV5Res.success === true, 'v5 backup restored cleanly');
  const afterRestoreBal = LocalDatabase.getSupplierDualBalance(houria.id);
  assert(
    afterRestoreBal.syp === 650000 && afterRestoreBal.usd === 160,
    'Restored supplier حورية has exact SYP (650,000) and USD ($160) balances'
  );

  // Test importing a legacy pre-v5 JSON backup (only initialDebt + currency)
  const legacyBackupJson = JSON.stringify({
    appName: 'مركز العطايا لتوزيع المواد الغذائية',
    backupVersion: '2.4.0',
    databaseVersion: 4,
    settings: baseSettings,
    products: [],
    customers: [],
    invoices: [],
    purchaseInvoices: [],
    inventoryBatches: [],
    suppliers: [
      {
        id: 'supp_json_legacy_1',
        name: 'مورد نسخة احتياطية قديمة',
        phone: '0955111222',
        initialDebt: 900000,
        currency: 'SYP',
        createdAt: '2026-01-15T10:00:00.000Z',
      },
    ],
    supplierTransactions: [] as SupplierTransaction[],
  });

  const restoreLegacyRes = LocalDatabase.importBackup(legacyBackupJson);
  assert(restoreLegacyRes.success === true, 'Pre-v5 legacy JSON backup imported cleanly');
  const restoredLegacySupp = LocalDatabase.getSuppliers().find((s) => s.id === 'supp_json_legacy_1')!;
  assert(
    restoredLegacySupp.openingBalanceSYP === 900000 && restoredLegacySupp.openingBalanceUSD === 0,
    'Pre-v5 backup supplier safely normalized without altering balance'
  );

  await LocalDatabase.flush();
  await reopenedAdapter.close();

  console.log('\n============================================================');
  console.log('🏁 ALL 8 MULTI-CURRENCY SUPPLIER TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runSupplierMultiCurrencyTests().catch((err) => {
  console.error('Fatal supplier multi-currency test error:', err);
  process.exit(1);
});
