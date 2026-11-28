import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { reconcileOpeningBatchesSafely } from '../services/inventoryReconciler';
import { Product, InventoryBatch, AppSettings } from '../types';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertCloseTo(actual: number, expected: number, tolerance = 0.05, message = '') {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ TEST FAILED: ${message} (expected ~${expected}, got ${actual}, diff=${diff})`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
}

function build94ProductMismatchedDataset(): {
  settings: AppSettings;
  products: Product[];
  batches: InventoryBatch[];
  rawMismatchedBackupJson: string;
} {
  const settings: AppSettings = {
    exchangeRate: 15000,
    baseCurrency: 'SYP',
    centerName: 'مركز العطايا لتوزيع المواد الغذائية',
    centerPhone: '0999000111',
    centerAddress: 'دمشق',
    receiptFooter: 'شكراً لتعاملكم معنا',
    initialCashSYP: 0,
    initialCashUSD: 1000,
    hasPartner: true,
    partnerName: 'أبو عمر',
    partnerCapitalUSD: 5000,
  };

  const products: Product[] = [];
  const batches: InventoryBatch[] = [];

  const specialCases = [
    {
      id: 'prod_real_cake_1',
      name: 'كيك زنبركجي',
      unit: 'كرتونة',
      ppc: 12,
      costCurrency: 'USD' as const,
      purchaseCost: 4.5,
      sellingPrice: 6.0,
      productStock: 8,
      staleBatchPieces: 88,
      histRate: 14800,
    },
    {
      id: 'prod_real_jenti_2',
      name: 'الجنتي',
      unit: 'كرتونة',
      ppc: 24,
      costCurrency: 'SYP' as const,
      purchaseCost: 120000,
      sellingPrice: 150000,
      productStock: 33,
      staleBatchPieces: 9,
      histRate: 14800,
    },
    {
      id: 'prod_real_deluxe_3',
      name: 'ديلوكس',
      unit: 'طرد',
      ppc: 10,
      costCurrency: 'USD' as const,
      purchaseCost: 11,
      sellingPrice: 14,
      productStock: 29,
      staleBatchPieces: 5,
      histRate: 14800,
    },
  ];

  for (let i = 0; i < 94; i++) {
    const special = specialCases[i];
    const id = special ? special.id : `prod_user_${i + 1}`;
    const name = special ? special.name : `صنف غذائي حقيقي ${i + 1}`;
    const unit = special ? special.unit : 'كرتونة';
    const ppc = special ? special.ppc : (i % 2 === 0 ? 12 : 24);
    const costCurrency = special ? special.costCurrency : (i % 3 === 0 ? 'USD' : 'SYP');
    const purchaseCost = special
      ? special.purchaseCost
      : costCurrency === 'USD'
        ? Number((5 + (i % 15)).toFixed(2))
        : 80000 + (i % 10) * 15000;
    const hasSellPrice = special ? true : i % 5 !== 0; // Leave ~18 items unpriced to verify no invented prices!
    const sellingPrice = special
      ? special.sellingPrice
      : hasSellPrice
        ? Number((purchaseCost * 1.2).toFixed(2))
        : 0;
    const productStock = special ? special.productStock : 10 + (i % 40);
    const staleBatchPieces = special
      ? special.staleBatchPieces
      : i % 2 === 0
        ? productStock + 15
        : Math.max(1, productStock - 4);
    const histRate = special ? special.histRate : 14800;
    const createdAt = '2026-02-15T10:00:00.000Z';

    products.push({
      id,
      name,
      unit,
      piecesPerCarton: ppc,
      costCurrency,
      purchaseCost,
      defaultSellingPrice: sellingPrice > 0 ? sellingPrice : undefined,
      defaultSellingPriceCurrency: sellingPrice > 0 ? costCurrency : undefined,
      sellingPrice: sellingPrice > 0 ? sellingPrice : undefined,
      sellingPriceCurrency: sellingPrice > 0 ? costCurrency : undefined,
      totalPiecesInStock: productStock,
      isArchived: false,
      createdAt,
      updatedAt: '2026-03-01T12:00:00.000Z',
    });

    batches.push({
      id: `batch_open_${id}`,
      productId: id,
      productName: name,
      supplierId: 'opening_stock',
      supplierName: 'رصيد افتتاحي للمستودع',
      date: createdAt,
      quantityTotalPieces: staleBatchPieces,
      remainingPieces: staleBatchPieces,
      unitCost: purchaseCost,
      currency: costCurrency,
      exchangeRate: histRate,
      notes: 'دفعة الرصيد الافتتاحي للصنف',
      createdAt,
    });
  }

  const rawMismatchedBackupJson = JSON.stringify({
    appName: 'مركز العطايا لتوزيع المواد الغذائية',
    backupVersion: '2.4.0',
    databaseVersion: 3,
    createdAt: '2026-03-01T12:00:00.000Z',
    settings,
    products,
    inventoryBatches: batches,
    invoices: [],
    purchaseInvoices: [],
    customers: [],
    suppliers: [],
    customerPayments: [],
    supplierTransactions: [],
    expenses: [],
    cashTransactions: [],
    usdPurchases: [],
    goodsWithdrawals: [],
    partnerCapitalTransactions: [],
    otherDebts: [],
    otherDebtPayments: [],
    personalDebts: [],
    customerCredits: [],
    customerCreditAllocations: [],
    physicalAuditSessions: [],
  });

  return { settings, products, batches, rawMismatchedBackupJson };
}

async function runInventoryMigrationV4Tests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING ISOLATED 94-ITEM MIGRATION v4 & INVENTORY INTEGRITY SUITE');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  const { settings, products, batches, rawMismatchedBackupJson } = build94ProductMismatchedDataset();

  // -----------------------------------------------------------------------
  // TEST 1: Pre-v4 SQLite Database Upgrade (v3 -> v4) on Isolated :memory: DB
  // -----------------------------------------------------------------------
  console.log('--- TEST 1: Simulated v3 SQLite (94 Products + 94 Mismatched Batches) -> v4 Migration ---');
  const adapter = await SqliteService.createSqlJsAdapter();
  SqliteService.setTestingDatabase(adapter);

  // Create tables and seed v3 state BEFORE running v4 migration
  await (SqliteService as any).createTables();
  await adapter.run(
    'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
    [1, '2026-02-01T00:00:00Z', 'v1']
  );
  await adapter.run(
    'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
    [2, '2026-02-05T00:00:00Z', 'v2']
  );
  await adapter.run(
    'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
    [3, '2026-02-10T00:00:00Z', 'v3']
  );

  await SqliteService.saveSettings(settings);
  await SqliteService.saveProducts(products);
  await SqliteService.saveInventoryBatches(batches);

  // Initialize LocalDatabase (triggers SqliteService.init() -> runMigrationV4() -> loads data)
  await LocalDatabase.init();

  // Verify pre-migration safety backup was created and preserved original mismatched snapshot
  const preBackupRaw = await SqliteService.loadPreV4SafetyBackup();
  assert(preBackupRaw !== null && preBackupRaw.length > 1000, 'Pre-v4 safety backup saved inside SQLite');
  const preBackup = JSON.parse(preBackupRaw!);
  assert(preBackup.products.length === 94, 'Safety backup captured all 94 products');
  const preCakeBatch = preBackup.inventoryBatches.find((b: InventoryBatch) => b.productId === 'prod_real_cake_1');
  assert(preCakeBatch?.remainingPieces === 88, 'Safety backup preserved original pre-migration batch state (88)');

  // Verify Migration v4 recorded in schema_migrations
  const migRows = await adapter.query('SELECT version FROM schema_migrations ORDER BY version ASC;');
  const versions = (migRows.values || []).map((r: any) => Number(r.version));
  assert(versions.includes(4), `Migration v4 recorded in schema_migrations (${versions.join(',')})`);

  // Verify zero deletions, zero duplicate batches, exact IDs/costs/currencies preserved
  const loadedProducts = LocalDatabase.getProducts();
  const loadedBatches = LocalDatabase.getInventoryBatches();
  assert(loadedProducts.length === 94, `All 94 products preserved (got ${loadedProducts.length})`);
  assert(loadedBatches.length === 94, `Strictly 94 batches, zero duplicates (got ${loadedBatches.length})`);

  const cakeBatch = loadedBatches.find((b) => b.productId === 'prod_real_cake_1')!;
  assert(cakeBatch.id === 'batch_open_prod_real_cake_1', 'كيك زنبركجي batch ID preserved');
  assert(cakeBatch.remainingPieces === 8 && cakeBatch.quantityTotalPieces === 8, `كيك زنبركجي batch synced to 8 (got ${cakeBatch.remainingPieces})`);
  assert(cakeBatch.unitCost === 4.5 && cakeBatch.currency === 'USD' && cakeBatch.exchangeRate === 14800, 'كيك زنبركجي cost, currency, and historical FX preserved');

  const jentiBatch = loadedBatches.find((b) => b.productId === 'prod_real_jenti_2')!;
  assert(jentiBatch.remainingPieces === 33 && jentiBatch.quantityTotalPieces === 33, `الجنتي batch synced to 33 (got ${jentiBatch.remainingPieces})`);
  assert(jentiBatch.unitCost === 120000 && jentiBatch.currency === 'SYP' && jentiBatch.exchangeRate === 14800, 'الجنتي cost, currency, and historical FX preserved');

  const deluxeBatch = loadedBatches.find((b) => b.productId === 'prod_real_deluxe_3')!;
  assert(deluxeBatch.remainingPieces === 29 && deluxeBatch.quantityTotalPieces === 29, `ديلوكس batch synced to 29 (got ${deluxeBatch.remainingPieces})`);

  const discrepanciesAfterV4 = LocalDatabase.reconcileInventory();
  assert(discrepanciesAfterV4.length === 0, `Inventory reconciliation has 0 discrepancies (got ${discrepanciesAfterV4.length})`);

  // Verify unified stock across views/audit services
  const dailyAudit = LocalDatabase.getDailyInventoryAudit();
  const stockAuditItems = LocalDatabase.getInitialStockAuditItems();
  assert(dailyAudit.totalProductsCount === 94, 'Daily audit reads 94 active products');
  assert(stockAuditItems.length === 94, 'Physical audit reads 94 active products');
  const cakeAudit = stockAuditItems.find((s) => s.productId === 'prod_real_cake_1')!;
  assert(cakeAudit.bookPieces === 8, `Physical audit bookPieces for كيك زنبركجي is 8 (got ${cakeAudit.bookPieces})`);

  // -----------------------------------------------------------------------
  // TEST 2: Idempotency Check & Complex Movement Safety Guard
  // -----------------------------------------------------------------------
  console.log('\n--- TEST 2: Idempotency & Complex/Unfixable Safety Guard ---');
  const secondRunReport = LocalDatabase.reconcileOpeningBatchesSafelyInStore(false);
  assert(secondRunReport.matchedCount === 94, `Second run sees all 94 matched (got ${secondRunReport.matchedCount})`);
  assert(secondRunReport.reconciledCount === 0, 'Second run modifies 0 batches');
  assert(LocalDatabase.getInventoryBatches().length === 94, 'Still strictly 94 batches');

  // Complex case unit test (must NOT overwrite or guess when product has purchase/sale history)
  const complexResult = reconcileOpeningBatchesSafely({
    products: [
      {
        id: 'prod_complex_1',
        name: 'صنف مع حركة مبيعات',
        unit: 'كرتونة',
        piecesPerCarton: 10,
        costCurrency: 'USD',
        purchaseCost: 20,
        totalPiecesInStock: 50,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
      },
    ],
    batches: [
      {
        id: 'batch_complex_1',
        productId: 'prod_complex_1',
        productName: 'صنف مع حركة مبيعات',
        supplierId: 'supp_1',
        supplierName: 'مورد',
        purchaseInvoiceId: 'pur_1',
        date: '2026-01-01T00:00:00Z',
        quantityTotalPieces: 100,
        remainingPieces: 70,
        unitCost: 20,
        currency: 'USD',
        exchangeRate: 15000,
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    invoices: [],
    purchases: [
      {
        id: 'pur_1',
        invoiceNumber: 'P-1',
        supplierId: 'supp_1',
        supplierName: 'مورد',
        date: '2026-01-01T00:00:00Z',
        currency: 'USD',
        invoiceExchangeRate: 15000,
        items: [
          {
            productId: 'prod_complex_1',
            productName: 'صنف مع حركة مبيعات',
            unit: 'كرتونة',
            piecesPerCarton: 10,
            cartons: 10,
            pieces: 0,
            totalPieces: 100,
            costPerCarton: 20,
            currency: 'USD',
            itemTotal: 200,
          },
        ],
        subtotal: 200,
        discount: 0,
        finalTotal: 200,
        totalUSD: 200,
        totalSYP: 0,
        totalEquivalentUSD: 200,
        paidAmount: 200,
        paidSYP: 0,
        paidUSD: 200,
        paidSYPConvertedToUSD: 0,
        totalPaidEquivalentUSD: 200,
        remainingDebtUSD: 0,
        supplierCreditUSD: 0,
        remainingDebt: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    goodsWithdrawals: [],
    exchangeRate: 15000,
  });
  assert(complexResult.changed === false, 'Complex/historical discrepancy not blindly overwritten');
  assert(complexResult.report.unfixableItems.length === 1, 'Complex discrepancy logged cleanly in unfixableItems');

  // -----------------------------------------------------------------------
  // TEST 3: Accounting Clarity (0 Sales = 0 Realized Profit, Valuation Breakdown)
  // -----------------------------------------------------------------------
  console.log('\n--- TEST 3: Unsold Inventory Valuation vs Zero Realized Profit ---');
  assert(dailyAudit.operatingProfitUSD === 0, `With 0 sales invoices, operatingProfitUSD is $0 (got ${dailyAudit.operatingProfitUSD})`);
  const valuation = LocalDatabase.getInventoryValuationBreakdown();
  assert(valuation.totalActiveProducts === 94, 'Valuation counts 94 active products');
  assert(valuation.unpricedProductsCount > 0, `Unpriced items left unpriced without invented prices (count=${valuation.unpricedProductsCount})`);
  assert(valuation.totalSellingValuePricedInUSD > valuation.costOfPricedStockInUSD, 'Priced inventory selling value exceeds cost');
  assertCloseTo(
    valuation.expectedProfitFromPricedStockUSD,
    valuation.totalSellingValuePricedInUSD - valuation.costOfPricedStockInUSD,
    0.05,
    'Expected unrealized profit equals Selling Value - Cost of priced stock'
  );

  // -----------------------------------------------------------------------
  // TEST 4: Live Product Edit, Stock Edit, Withdrawal & Cross-Currency COGS
  // -----------------------------------------------------------------------
  console.log('\n--- TEST 4: Live Edit Sync (No Drift), Withdrawals & Cross-Currency COGS ---');
  const testProd = LocalDatabase.addProduct({
    name: 'صنف اختبار المزامنة المباشرة',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 20,
    defaultSellingPrice: 25,
    defaultSellingPriceCurrency: 'USD',
    totalPiecesInStock: 50,
  });

  // Update stock via updateProductStock -> batch updates in place without duplicate
  LocalDatabase.updateProductStock(testProd.id, 80);
  let testBatches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProd.id);
  assert(testBatches.length === 1 && testBatches[0].remainingPieces === 80, 'updateProductStock updated batch to 80 with 1 batch');

  // Update via updateProduct -> batch updates cleanly
  LocalDatabase.updateProduct({
    ...LocalDatabase.getProducts().find((p) => p.id === testProd.id)!,
    name: 'صنف اختبار محدث',
    totalPiecesInStock: 60,
  });
  testBatches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProd.id);
  assert(testBatches.length === 1 && testBatches[0].remainingPieces === 60 && testBatches[0].productName === 'صنف اختبار محدث', 'updateProduct synced batch stock & name cleanly');

  // Goods withdrawal reduces both product & batch and is NOT an operating expense
  const gw = LocalDatabase.addGoodsWithdrawal({
    person: 'partner',
    productId: testProd.id,
    productName: 'صنف اختبار محدث',
    unit: 'كرتونة',
    cartons: 1,
    pieces: 0,
    totalPieces: 10,
    unitCost: 20,
    currency: 'USD',
    totalCost: 20,
    date: '2026-03-02T10:00:00.000Z',
  });
  assert(LocalDatabase.reconcileInventory().length === 0, 'Zero discrepancy after goods withdrawal');
  assert(LocalDatabase.getExpenses().length === 0, 'Partner goods withdrawal did NOT enter operating expenses');

  // Cross-currency sale: SYP invoice for USD-costed product (1 carton cost=$20 -> 300,000 SYP, sold at 375,000 SYP -> profit = 75,000 SYP = $5)
  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-MIG-CROSS-1',
    customerId: 'cust_temp_mig',
    customerName: 'زبون اختبار',
    date: '2026-03-03T10:00:00.000Z',
    currency: 'SYP',
    exchangeRate: 15000,
    items: [
      {
        productId: testProd.id,
        productName: 'صنف اختبار محدث',
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 1,
        pieces: 0,
        totalPieces: 10,
        unitPrice: 375000,
        priceType: 'carton',
        itemTotal: 375000,
        costPriceAtSale: 20,
        costCurrencyAtSale: 'USD',
        totalCostAtSale: 300000, // Stored in invoice currency (SYP)!
        profitAtSale: 75000,
      },
    ],
    subtotal: 375000,
    discount: 0,
    finalTotal: 375000,
    paidAmount: 375000,
    remainingDebt: 0,
  });
  const capRec = LocalDatabase.getCapitalReconciliation(undefined, 15000);
  assertCloseTo(capRec.operatingProfitUSD, 5, 0.02, 'Cross-currency COGS converted accurately to $5 profit');
  assertCloseTo(capRec.settlementDifferenceUSD, 0, 0.01, 'Capital reconciliation difference is $0.00');

  // Clean up test transactions before backup/restore round-trip test
  LocalDatabase.deleteInvoice(inv.id);
  LocalDatabase.deleteGoodsWithdrawal(gw.id);
  assert(LocalDatabase.reconcileInventory().length === 0, 'Zero discrepancy after deleting invoice & withdrawal');
  LocalDatabase.deleteProduct(testProd.id);
  await LocalDatabase.flush();

  // -----------------------------------------------------------------------
  // TEST 5: Export + Import Unmigrated 94-Item JSON Backup & Round-Trip
  // -----------------------------------------------------------------------
  console.log('\n--- TEST 5: Export & Import Mismatched 94-Item JSON Backup ---');
  const clean94Export = LocalDatabase.exportBackup();
  const parsedExport = JSON.parse(clean94Export);
  assert(parsedExport.products.length === 94 && parsedExport.inventoryBatches.length === 94, 'Clean export contains 94 products & 94 batches');

  // Import the old mismatched v3 JSON backup directly -> importBackup must auto-reconcile & keep safety backup
  const importRes = LocalDatabase.importBackup(rawMismatchedBackupJson);
  assert(importRes.success === true, 'Import of raw 94-item backup succeeded');
  assert(LocalDatabase.getProducts().length === 94, '94 products preserved after backup import');
  assert(LocalDatabase.getInventoryBatches().length === 94, '94 batches preserved (0 duplicates) after import');
  assert(LocalDatabase.reconcileInventory().length === 0, 'Zero discrepancies after importing old unmigrated backup');

  const restoredCakeBatch = LocalDatabase.getInventoryBatches().find((b) => b.productId === 'prod_real_cake_1')!;
  assert(restoredCakeBatch.remainingPieces === 8, `كيك زنبركجي reconciled to 8 upon importBackup (got ${restoredCakeBatch.remainingPieces})`);
  assert(LocalDatabase.getSafetyBackup() !== null, 'Pre-restore safety backup preserved');

  await LocalDatabase.flush();

  console.log('\n============================================================');
  console.log('🏁 ALL 94-ITEM MIGRATION v4 & INTEGRITY TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runInventoryMigrationV4Tests().catch((err) => {
  console.error('Fatal migration v4 test error:', err);
  process.exit(1);
});
