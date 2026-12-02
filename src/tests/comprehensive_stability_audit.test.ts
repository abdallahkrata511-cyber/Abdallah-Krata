import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertCloseTo(actual: number, expected: number, tolerance = 0.02, message = ''): void {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ TEST FAILED: ${message} (expected ~${expected}, got ${actual}, diff=${diff})`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
}

async function runComprehensiveStabilityAudit(): Promise<void> {
  console.log('\n============================================================');
  console.log('🧪 COMPREHENSIVE ISOLATED SQLITE STABILITY & ACCOUNTING AUDIT');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // -------------------------------------------------------------------------
  // 1. Clean Database Initialization (Zero Dummy Data)
  // -------------------------------------------------------------------------
  console.log('--- 1. Clean Database Initialization ---');
  let adapter = await SqliteService.createSqlJsAdapter();
  SqliteService.setTestingDatabase(adapter);
  await LocalDatabase.init(true);

  assert(LocalDatabase.getProducts().length === 0, 'Fresh DB has 0 dummy products');
  assert(LocalDatabase.getCustomers().length === 0, 'Fresh DB has 0 dummy customers');
  assert(LocalDatabase.getSuppliers().length === 0, 'Fresh DB has 0 dummy suppliers');
  assert(LocalDatabase.getInvoices().length === 0, 'Fresh DB has 0 dummy sales invoices');
  assert(LocalDatabase.getPurchaseInvoices().length === 0, 'Fresh DB has 0 dummy purchase invoices');

  const baseSettings = {
    ...LocalDatabase.getSettings(),
    exchangeRate: 15000,
    initialCashSYP: 30000000,
    initialCashUSD: 5000,
    hasPartner: true,
    partnerName: 'شريك تجريبي',
    partnerCapitalUSD: 4000,
  };
  LocalDatabase.saveSettings(baseSettings);

  // -------------------------------------------------------------------------
  // 2. Customer Dual-Currency Ledger & FX Rate Independence
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Customer Dual Ledger & FX Rate Independence ---');
  const cust = LocalDatabase.addCustomer({
    name: 'زبون الحساب المزدوج',
    phone: '0911223344',
    shopName: 'بقالية الأمل',
    address: 'دمشق',
    initialDebt: 500000,
    initialDebtSYP: 500000,
    initialDebtUSD: 100,
    currency: 'SYP',
  });

  LocalDatabase.saveSettings({ ...baseSettings, exchangeRate: 20000 });
  const balAtNewFx = LocalDatabase.getCustomerDualBalance(cust.id);
  assert(balAtNewFx.syp === 500000 && balAtNewFx.usd === 100, 'Customer SYP (500,000) & USD ($100) preserved when FX moves to 20,000');
  LocalDatabase.saveSettings(baseSettings); // restore 15000

  // -------------------------------------------------------------------------
  // 3. 20M Opening Non-Cash Withdrawal + 9M Opening Receivable
  // -------------------------------------------------------------------------
  console.log('\n--- 3. 20M Opening Non-Cash Withdrawal + 9M Opening Receivable ---');
  const cashBeforeOpening = LocalDatabase.getCashBoxSummary();

  LocalDatabase.addCashTransaction({
    type: 'out',
    category: 'partner_withdrawal',
    title: 'مسحوبات افتتاحية سابقة للشريك (20 مليون)',
    amount: 20000000,
    currency: 'SYP',
    date: '2026-01-01T00:00:00.000Z',
    person: baseSettings.partnerName,
    isOpeningNonCash: true,
    notes: 'مسحوبات تاريخية قبل التطبيق',
  });

  LocalDatabase.addPersonalDebt({
    personName: 'ذمة مدينة افتتاحية (9 مليون)',
    type: 'receivable',
    amountSYP: 9000000,
    amountUSD: 0,
    entryMode: 'opening_balance',
    isOpeningBalance: true,
    isBusiness: true,
    status: 'active',
    date: '2026-01-01T00:00:00.000Z',
    notes: 'دين قديم لصالح المشروع',
  });

  const cashAfterOpening = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfterOpening.expectedCashSYP === cashBeforeOpening.expectedCashSYP &&
      cashAfterOpening.expectedCashUSD === cashBeforeOpening.expectedCashUSD,
    'Opening non-cash withdrawal (20M) and opening receivable (9M) did NOT alter CashBox'
  );

  const openReport = LocalDatabase.getOpeningBalancesReport(15000);
  assert(openReport.openingPartnerWithdrawalsSYP === 20000000, 'Opening Balances Report shows 20M partner opening withdrawal');
  assert(openReport.personalAndOtherOpeningReceivablesSYP === 9000000, 'Opening Balances Report shows 9M opening receivable');
  assert(LocalDatabase.getCapitalReconciliation(undefined, 15000).isBalanced === true, 'Reconciliation balanced (diff=0) with opening withdrawal & receivable');

  // -------------------------------------------------------------------------
  // 4. FIFO Priority (opening_stock first) & Last-Carton Sale + Reopen Persist
  // -------------------------------------------------------------------------
  console.log('\n--- 4. FIFO Priority & Last-Carton Sale Verification ---');
  const supp = await LocalDatabase.addSupplierVerified({
    name: 'مورد التوريد الرئيسي',
    phone: '0933445566',
    address: 'ريف دمشق',
    openingBalanceSYP: 1500000,
    openingBalanceUSD: 200,
    currency: 'SYP',
    initialDebt: 1500000,
  });

  const prod = LocalDatabase.addProduct({
    name: 'معكرونة إيطالية',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 10, // opening_stock cost $10/carton
    sellingPrice: 18,
    totalPiecesInStock: 10, // 1 opening carton
  });

  const pur1Num = LocalDatabase.getNextPurchaseInvoiceNumber();
  assert(pur1Num === 'PUR-1001', `Sequential purchase invoice starts at PUR-1001 (got ${pur1Num})`);

  const pur1 = await LocalDatabase.createPurchaseInvoiceVerified({
    invoiceNumber: pur1Num,
    supplierId: supp.id,
    supplierName: supp.name,
    date: '2026-01-02T10:00:00.000Z', // earlier date, still behind opening_stock priority
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 1,
        pieces: 0,
        totalPieces: 10,
        costPerCarton: 14, // purchase batch cost $14/carton
        currency: 'USD',
        itemTotal: 14,
      },
    ],
    subtotal: 14,
    discount: 0,
    finalTotal: 14,
    totalUSD: 14,
    totalSYP: 0,
    totalEquivalentUSD: 14,
    paidAmount: 0,
    paidUSD: 0,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 0,
    remainingDebtUSD: 14,
    supplierCreditUSD: 0,
    remainingDebt: 14,
  });

  // Sell 2 cartons (all 20 pieces = last carton!): expects COGS = $10 + $14 = $24
  const inv1Num = LocalDatabase.getNextInvoiceNumber();
  assert(inv1Num === 'INV-1001', `Sequential sale invoice starts at INV-1001 (got ${inv1Num})`);

  const inv1 = await LocalDatabase.createInvoiceVerified({
    invoiceNumber: inv1Num,
    customerId: cust.id,
    customerName: cust.name,
    customerShop: cust.shopName,
    date: '2026-01-03T10:00:00.000Z',
    currency: 'USD',
    exchangeRate: 15000,
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        priceType: 'carton',
        cartons: 2,
        pieces: 0,
        piecesPerCarton: 10,
        totalPieces: 20,
        unitPrice: 18,
        itemTotal: 36,
      },
    ],
    discount: 0,
    subtotal: 36,
    finalTotal: 36,
    paidAmount: 50, // $14 excess -> creates $14 customer credit
    remainingDebt: 0,
  });

  assertCloseTo(inv1.totalCost || 0, 24, 0.01, 'FIFO consumed opening_stock ($10) before purchase ($14) => totalCost = $24');
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 0, 'Selling last carton left exact 0 stock');
  assert(LocalDatabase.reconcileInventory().length === 0, 'Zero batch discrepancies after selling last carton');
  assertCloseTo(LocalDatabase.getCustomerAvailableCredit(cust.id).creditUSD, 14, 0.01, 'Excess $14 recorded as customer credit');

  // Locks check: pur1 is consumed so editing cost / deleting is blocked
  assert(LocalDatabase.canDeletePurchaseInvoice(pur1.id).safe === false, 'Purchase invoice locked from deletion once stock consumed');

  // -------------------------------------------------------------------------
  // 5. Duplicate Guards & Simulated SQLite Write Failure Rollback
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Duplicate Guards & SQLite Rollback Integrity ---');
  let dupSaleRejected = false;
  try {
    await LocalDatabase.createInvoiceVerified({ ...inv1, invoiceNumber: 'INV-1001' } as any);
  } catch {
    dupSaleRejected = true;
  }
  assert(dupSaleRejected, 'Duplicate sale invoice number rejected cleanly');

  let dupPurRejected = false;
  try {
    await LocalDatabase.createPurchaseInvoiceVerified({ ...pur1, invoiceNumber: 'PUR-1001' } as any);
  } catch {
    dupPurRejected = true;
  }
  assert(dupPurRejected, 'Duplicate purchase invoice number rejected cleanly');

  const pur2 = await LocalDatabase.createPurchaseInvoiceVerified({
    invoiceNumber: LocalDatabase.getNextPurchaseInvoiceNumber(), // PUR-1002
    supplierId: supp.id,
    supplierName: supp.name,
    date: '2026-01-04T10:00:00.000Z',
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 3,
        pieces: 0,
        totalPieces: 30,
        costPerCarton: 15,
        currency: 'USD',
        itemTotal: 45,
      },
    ],
    subtotal: 45,
    discount: 0,
    finalTotal: 45,
    totalUSD: 45,
    totalSYP: 0,
    totalEquivalentUSD: 45,
    paidAmount: 45,
    paidUSD: 45,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 45,
    remainingDebtUSD: 0,
    supplierCreditUSD: 0,
    remainingDebt: 0,
  });
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 30, 'Stock replenished to 30 by PUR-1002');

  // Simulate SQLite I/O crash on sale & verify full rollback
  const origSaveAtomically = SqliteService.saveEntitiesAtomically;
  (SqliteService as any).saveEntitiesAtomically = async () => {
    throw new Error('Simulated Disk Write Failure');
  };
  let saleRollbackCaught = false;
  try {
    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-FAIL',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-01-05T10:00:00.000Z',
      currency: 'USD',
      exchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: 'كرتونة',
          priceType: 'carton',
          cartons: 1,
          pieces: 0,
          piecesPerCarton: 10,
          totalPieces: 10,
          unitPrice: 18,
          itemTotal: 18,
        },
      ],
      discount: 0,
      subtotal: 18,
      finalTotal: 18,
      paidAmount: 18,
      remainingDebt: 0,
    });
  } catch {
    saleRollbackCaught = true;
  } finally {
    (SqliteService as any).saveEntitiesAtomically = origSaveAtomically;
  }
  assert(saleRollbackCaught, 'Simulated SQLite I/O failure caught during sale creation');
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 30, 'Stock rolled back cleanly to 30');
  assert(LocalDatabase.getInvoices().length === 1, 'Failed invoice not left in memory/SQLite');

  // -------------------------------------------------------------------------
  // 6. Sale Edit (Credit Restoration) + Physical Stock & Cash Audit
  // -------------------------------------------------------------------------
  console.log('\n--- 6. Sale Edit Credit Restore & Physical Audit Settlement ---');
  await LocalDatabase.updateInvoiceVerified({
    ...inv1,
    paidAmount: 36,
    creditUsed: 0,
    creditApplied: 0,
    remainingDebt: 0,
  });
  assertCloseTo(LocalDatabase.getCustomerAvailableCredit(cust.id).creditUSD, 0, 0.01, 'Editing INV-1001 to exact paidAmount removed excess $14 credit');

  // Edit unconsumed PUR-1002 cost & quantity -> then verify shortage physical audit
  await LocalDatabase.updatePurchaseInvoiceVerified({
    ...pur2,
    items: [{ ...pur2.items[0], cartons: 2, totalPieces: 20, itemTotal: 30 }],
    subtotal: 30,
    finalTotal: 30,
    totalUSD: 30,
    totalEquivalentUSD: 30,
    paidUSD: 30,
    paidAmount: 30,
    totalPaidEquivalentUSD: 30,
  });
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 20, 'Edited PUR-1002 updated stock cleanly to 20');

  // Physical stock shortage audit: 20 -> 15 (-5 pieces)
  const auditItems = LocalDatabase.getInitialStockAuditItems(15000);
  const targetItem = auditItems.find((i) => i.productId === prod.id)!;
  targetItem.actualPieces = 15;
  targetItem.differencePieces = -5;
  targetItem.costDifference = -7.5;
  targetItem.costDifferenceUSD = -7.5;
  targetItem.reason = 'تالف نقل';
  await LocalDatabase.applyStockAuditSettlementVerified([targetItem], '2026-01-06', [], 'جرد مخزني');

  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 15, 'Physical stock audit settled to 15');
  assert(LocalDatabase.reconcileInventory().length === 0, 'Inventory & batches 100% synced after stock audit');

  const cashNow = LocalDatabase.getCashBoxSummary();
  await LocalDatabase.applyCashAuditSettlementVerified(
    {
      currency: 'SYP',
      bookAmount: cashNow.expectedCashSYP,
      actualAmount: cashNow.expectedCashSYP - 100000,
      difference: -100000,
      differenceUSD: -6.67,
      reason: 'عجز صندوق طفيف',
    },
    '2026-01-06',
    'عجز صندوق طفيف'
  );
  assert(LocalDatabase.getCapitalReconciliation(undefined, 15000).isBalanced === true, 'Reconciliation balanced (diff=0) after physical stock + cash audits');

  // -------------------------------------------------------------------------
  // 7. Binary SQLite Reopen & JSON Backup Export / Restore Parity
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Binary SQLite Close/Reopen & Backup Export/Restore ---');
  await LocalDatabase.flush();
  const dbBytes = adapter.exportBytes();
  await adapter.close();

  adapter = await SqliteService.createSqlJsAdapter(dbBytes);
  SqliteService.setTestingDatabase(adapter);
  await LocalDatabase.init(true);

  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 15, 'Reopened SQLite preserves audited stock = 15');
  assert(LocalDatabase.getPhysicalAuditSessions().length === 1, 'Reopened SQLite preserves physical audit session');
  assert(LocalDatabase.getCapitalReconciliation(undefined, 15000).isBalanced === true, 'Reopened SQLite balances cleanly to 0.00');

  const backupJson = LocalDatabase.exportBackup();
  LocalDatabase.saveProducts([]);
  LocalDatabase.saveInvoices([]);
  LocalDatabase.savePurchaseInvoices([]);
  await LocalDatabase.flush();

  const restoreRes = LocalDatabase.importBackup(backupJson);
  assert(restoreRes.success === true, 'Full JSON backup restored cleanly');
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 15, 'Restored backup preserves stock = 15');
  assert(LocalDatabase.getInvoices().length === 1 && LocalDatabase.getPurchaseInvoices().length === 2, 'Restored backup preserves sales & purchase invoices');
  assert(LocalDatabase.getCapitalReconciliation(undefined, 15000).isBalanced === true, 'Restored backup balances cleanly to 0.00');

  await LocalDatabase.flush();
  await adapter.close();

  console.log('\n============================================================');
  console.log('🏁 ALL COMPREHENSIVE STABILITY & ACCOUNTING AUDIT TESTS PASSED! ✓');
  console.log('============================================================\n');
}

runComprehensiveStabilityAudit().catch((err) => {
  console.error('Fatal comprehensive stability audit test error:', err);
  process.exit(1);
});
