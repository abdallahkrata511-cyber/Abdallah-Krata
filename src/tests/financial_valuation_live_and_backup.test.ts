import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertClose(actual: number, expected: number, tolerance = 0.05, message = ''): void {
  if (!Number.isFinite(actual)) {
    throw new Error(`Assertion failed (NaN/Inf): ${message} -> got ${actual}`);
  }
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ TEST FAILED: ${message} (expected ~${expected}, got ${actual}, diff=${diff})`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
}

let sqliteReady = false;
async function freshDb(initialCashUSD = 1000, initialCashSYP = 0, capitalUSD = 1000, rate = 15000) {
  if (!sqliteReady) {
    const adapter = await SqliteService.createSqlJsAdapter();
    SqliteService.setTestingDatabase(adapter);
    await LocalDatabase.init(true);
    sqliteReady = true;
  } else {
    await LocalDatabase.flush();
    LocalDatabase.resetToDefault();
    await LocalDatabase.flush();
  }
  const settings = {
    ...LocalDatabase.getSettings(),
    exchangeRate: rate,
    initialCashUSD,
    initialCashSYP,
    hasPartner: false,
    partnerCapitalUSD: capitalUSD,
  };
  LocalDatabase.saveSettings(settings);
  await LocalDatabase.flush();
  return settings;
}

async function runLiveAndBackupValuationTests(): Promise<void> {
  console.log('\n================================================================');
  console.log('🧪 FINANCIAL VALUATION LIVE REACTIVITY & BACKUP RESTORE TESTS');
  console.log('================================================================\n');

  // 1. Live subscription + full accounting lifecycle
  console.log('--- 1. Live subscription & zero-double-counting lifecycle ---');
  {
    await freshDb(1000, 1500000, 1100, 15000); // $1000 + $100 (SYP) = $1100 capital
    let notifications = 0;
    const unsub = LocalDatabase.subscribe(() => {
      notifications++;
    });

    const initialReport = LocalDatabase.getTrueProjectValuation(15000);
    assert(initialReport.completeness === 'complete', 'Initial valuation is complete');
    assertClose(initialReport.assets.cashTotalInUSD, 1100, 0.01, 'Initial cash = $1100');
    assertClose(initialReport.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Initial P&L = $0.00');

    const product = LocalDatabase.addProduct({
      name: 'زيت نباتي اختبار',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 100, // $100 per carton => $10 per piece
      sellingPrice: 150,
      totalPiecesInStock: 0,
    });
    assert(notifications > 0, 'subscribe fired on addProduct');
    const prevNotif1 = notifications;

    const supplier = LocalDatabase.addSupplier({
      name: 'مورد الاختبار',
      phone: '0999999999',
      address: 'دمشق',
      initialDebt: 0,
      currency: 'USD',
    });

    // Purchase 2 cartons (20 pieces) @ $100/carton = $200 on credit from supplier
    LocalDatabase.createPurchaseInvoice({
      invoiceNumber: 'PUR-TEST-1',
      supplierId: supplier.id,
      supplierName: supplier.name,
      date: '2026-02-01',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unit: 'كرتونة',
          piecesPerCarton: 10,
          cartons: 2,
          pieces: 0,
          totalPieces: 20,
          costPerCarton: 100,
          currency: 'USD',
          itemTotal: 200,
        },
      ],
      subtotal: 200,
      discount: 0,
      finalTotal: 200,
      paidUSD: 0,
      paidSYP: 0,
      paidAmount: 0,
      remainingDebt: 200,
      totalUSD: 200,
      totalSYP: 0,
      totalEquivalentUSD: 200,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 0,
      remainingDebtUSD: 200,
      supplierCreditUSD: 0,
    });

    assert(notifications > prevNotif1, 'subscribe fired on createPurchaseInvoice');

    const afterPurchase = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterPurchase.assets.inventoryTotalCostInUSD, 200, 0.01, 'Inventory = $200 at cost');
    assertClose(afterPurchase.liabilities.supplierDebtInUSD, 200, 0.01, 'Supplier debt = $200');
    assertClose(afterPurchase.mainResult.netProjectWorthUSD, 1100, 0.01, 'Net worth remains $1100');
    assertClose(afterPurchase.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Purchase on credit causes $0 P&L');

    // Create customer & sell 1 carton (10 pieces) @ $150 = $150 on credit (COGS = $100, Profit = +$50)
    const customer = LocalDatabase.addCustomer({
      name: 'زبون الاختبار',
      phone: '0988888888',
      shopName: 'محل الاختبار',
      address: 'دمشق',
      initialDebt: 0,
      initialDebtUSD: 0,
      initialDebtSYP: 0,
      currency: 'USD',
    });

    LocalDatabase.createInvoice({
      invoiceNumber: 'INV-TEST-1',
      customerId: customer.id,
      customerName: customer.name,
      customerShop: customer.shopName,
      date: '2026-02-02',
      currency: 'USD',
      exchangeRate: 15000,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unit: 'كرتونة',
          priceType: 'carton',
          cartons: 1,
          pieces: 0,
          piecesPerCarton: 10,
          totalPieces: 10,
          unitPrice: 150,
          itemTotal: 150,
        },
      ],
      discount: 0,
      subtotal: 150,
      finalTotal: 150,
      paidAmount: 0,
      remainingDebt: 150,
    });

    const afterSale = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterSale.assets.inventoryTotalCostInUSD, 100, 0.01, 'Inventory reduced to $100');
    assertClose(afterSale.assets.customerReceivablesInUSD, 150, 0.01, 'Customer receivable = $150');
    assertClose(afterSale.mainResult.netProjectWorthUSD, 1150, 0.01, 'Net worth = $1150');
    assertClose(afterSale.mainResult.cumulativeProfitLossUSD, 50, 0.01, 'Profit = +$50');
    assert(afterSale.mainResult.status === 'profitable', 'Status is profitable');

    // Collect $150 from customer -> NO change in profit!
    LocalDatabase.addCustomerPayment({
      customerId: customer.id,
      customerName: customer.name,
      amount: 150,
      currency: 'USD',
      date: '2026-02-03',
      paymentMethod: 'cash',
    });

    const afterCollection = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterCollection.assets.cashTotalInUSD, 1250, 0.01, 'Cash increased by $150 to $1250');
    assertClose(afterCollection.assets.customerReceivablesInUSD, 0, 0.01, 'Customer receivable cleared to $0');
    assertClose(afterCollection.mainResult.cumulativeProfitLossUSD, 50, 0.01, 'Customer payment does NOT double count profit');

    // Pay supplier $200 -> NO change in profit!
    LocalDatabase.addSupplierDualPayment({
      supplierId: supplier.id,
      supplierName: supplier.name,
      amountSYP: 0,
      amountUSD: 200,
      date: '2026-02-04',
    });

    const afterSupplierPay = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterSupplierPay.assets.cashTotalInUSD, 1050, 0.01, 'Cash reduced by $200 to $1050');
    assertClose(afterSupplierPay.liabilities.supplierDebtInUSD, 0, 0.01, 'Supplier debt cleared to $0');
    assertClose(afterSupplierPay.mainResult.cumulativeProfitLossUSD, 50, 0.01, 'Supplier payment causes zero double-counting');

    // Add paid operating expense $20 -> reduces Net Worth and Profit to +$30
    LocalDatabase.addExpense({
      person: 'عبدالله',
      category: 'نقل ومواصلات',
      amount: 20,
      currency: 'USD',
      date: '2026-02-05',
      notes: 'مصروف نقل',
      paymentStatus: 'paid',
    });

    const afterExpense = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterExpense.mainResult.netProjectWorthUSD, 1130, 0.01, 'Net worth = $1130 after $20 expense');
    assertClose(afterExpense.mainResult.cumulativeProfitLossUSD, 30, 0.01, 'Profit = +$30 after $20 expense');

    // Cash withdrawal $15 -> reduces Cash/Net Worth to $1115, Withdrawals = $15, Profit STAYS +$30!
    LocalDatabase.addCashTransaction({
      type: 'out',
      category: 'partner_withdrawal',
      title: 'سحب شخصي',
      amount: 15,
      currency: 'USD',
      date: '2026-02-06',
      person: 'عبدالله',
    });

    const afterWithdrawal = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterWithdrawal.mainResult.netProjectWorthUSD, 1115, 0.01, 'Net worth reduced to $1115 after $15 withdrawal');
    assertClose(afterWithdrawal.capitalAndWithdrawals.totalWithdrawalsUSD, 15, 0.01, 'Withdrawals = $15');
    assertClose(afterWithdrawal.mainResult.cumulativeProfitLossUSD, 30, 0.01, 'Withdrawal does NOT distort P&L (+$30)');

    // FX rate change: 15,000 -> 20,000 SYP/USD affects 1,500,000 SYP cash ($100 -> $75, -$25 FX effect)
    const afterFxChange = LocalDatabase.getTrueProjectValuation(20000);
    assertClose(afterFxChange.assets.cashSYPInUSD, 75, 0.01, 'SYP cash revalued from $100 to $75 at 20,000 SYP/$');
    assertClose(afterFxChange.mainResult.cumulativeProfitLossUSD, 5, 0.01, 'FX devaluation reduces cumulative P&L from +$30 to +$5');
    assertClose(afterFxChange.mainResult.cumulativeProfitLossSYP, 100000, 100, 'SYP equivalent reflects 20,000 rate');

    // Export backup before testing restore
    const backupJson = LocalDatabase.exportBackup();
    const prevNotifBeforeRestore = notifications;

    // Reset DB and restore backup
    LocalDatabase.resetToDefault();
    const restoreRes = LocalDatabase.importBackup(backupJson);
    assert(restoreRes.success, `Backup restore succeeded: ${restoreRes.message}`);
    assert(notifications > prevNotifBeforeRestore, 'subscribe fired on backup restore');

    const afterRestore = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(afterRestore.mainResult.netProjectWorthUSD, 1115, 0.01, 'Restored net worth matches $1115');
    assertClose(afterRestore.mainResult.cumulativeProfitLossUSD, 30, 0.01, 'Restored P&L matches +$30');
    assertClose(afterRestore.capitalAndWithdrawals.totalWithdrawalsUSD, 15, 0.01, 'Restored withdrawals match $15');

    unsub();
  }

  // 2. Legacy / malformed backup safety (missing settings fields, string numbers, missing invoice.items)
  console.log('\n--- 2. Legacy/corrupted backup tolerance (no NaN, no crash) ---');
  {
    await freshDb(0, 0, 0, 15000);
    const legacyBackup = JSON.stringify({
      appName: 'مركز العطايا لتوزيع المواد الغذائية',
      settings: {
        centerName: 'مركز العطايا لتوزيع المواد الغذائية',
        exchangeRate: '15000',
        initialCashUSD: '500',
        partnerCapitalUSD: '500',
      },
      products: [
        {
          id: 'p_legacy',
          name: 'صنف قديم بدون تكلفة',
          unit: 'قطعة',
          piecesPerCarton: 1,
          costCurrency: 'USD',
          purchaseCost: 0,
          sellingPrice: 5,
          totalPiecesInStock: 10,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      invoices: [
        {
          id: 'inv_bad',
          invoiceNumber: 'LEGACY-1',
          customerId: 'c1',
          customerName: 'زبون قديم',
          date: '2026-01-05',
          currency: 'USD',
          exchangeRate: 15000,
          // intentionally missing items array!
          subtotal: 0,
          discount: 0,
          finalTotal: 0,
          paidAmount: 0,
          remainingDebt: 0,
          createdAt: '2026-01-05T00:00:00.000Z',
          updatedAt: '2026-01-05T00:00:00.000Z',
        },
      ],
      customers: [],
      suppliers: [],
      expenses: [],
    });

    const res = LocalDatabase.importBackup(legacyBackup);
    assert(res.success, 'Legacy backup imported cleanly');

    const report = LocalDatabase.getTrueProjectValuation();
    assert(Number.isFinite(report.mainResult.netProjectWorthUSD), 'Net worth is finite (no NaN)');
    assert(Number.isFinite(report.mainResult.cumulativeProfitLossUSD), 'Cumulative P&L is finite (no NaN)');
    assertClose(report.assets.cashTotalInUSD, 500, 0.01, 'String numeric initialCashUSD parsed as $500');
    assert(
      (report.dataWarningsAr?.length || 0) > 0,
      'Missing purchase cost on stocked item produces honest dataWarningsAr warning'
    );

    const invalidFxReport = LocalDatabase.getTrueProjectValuation(0);
    assert(
      invalidFxReport.completeness === 'incomplete',
      'Zero exchange rate cleanly marks valuation completeness as incomplete'
    );
  }

  // 3. Exact User-Reported Scenario Parity Test:
  // Assets = 9,154.72, Liabilities = 8,988.92, Net Worth = 165.80,
  // Capital = 5,000.00, Withdrawals = 4,418.07 => Cumulative P&L MUST equal -416.13 (NOT -6,344.27)
  console.log('\n--- 3. Exact Reported Scenario & Zero Hidden Opening Offsets ---');
  {
    const snapshot = LocalDatabase.evaluateFinancialValuationSnapshot({
      cashUSD: 2154.72,
      inventoryCostUSD: 3000,
      customerReceivablesUSD: 2500,
      otherReceivablesUSD: 1500, // totalAssets = 9,154.72
      supplierDebtsUSD: 5988.92,
      otherPayablesUSD: 3000, // totalLiabilities = 8,988.92
      paidCapitalUSD: 5000,
      totalWithdrawalsUSD: 4418.07,
      exchangeRate: 15000,
    });
    assert(snapshot.completeness === 'complete', 'Reported snapshot is complete');
    assertClose(snapshot.totalAssetsUSD!, 9154.72, 0.01, 'Snapshot Assets = $9,154.72');
    assertClose(snapshot.totalLiabilitiesUSD!, 8988.92, 0.01, 'Snapshot Liabilities = $8,988.92');
    assertClose(snapshot.netProjectWorthUSD!, 165.80, 0.01, 'Snapshot Net Worth = $165.80');
    assertClose(
      snapshot.cumulativeProfitLossUSD!,
      -416.13,
      0.01,
      'Snapshot Cumulative P&L = 165.80 + 4418.07 - 5000.00 = -$416.13'
    );

    // Live SQLite DB reproduction of EXACT same headline totals with opening receivable + settled opening debt + pre-app opening withdrawal:
    // Previously, openingDebtsEquityOffsetUSD + openingWithdrawalsEquityOffsetUSD secretly subtracted $5,928.14 -> -6,344.27!
    await freshDb(2154.72, 0, 5000, 15000);
    // Inventory worth $3,000 bought on credit from supplier ($3,000 supplier debt) + $2,988.92 supplier opening debt = $5,988.92 supplier liabilities
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد رئيسي',
      openingBalanceUSD: 5988.92,
      openingBalanceSYP: 0,
      currency: 'USD',
      initialDebt: 5988.92,
    });
    assert(Boolean(supp.id), 'Supplier created');
    LocalDatabase.addProduct({
      name: 'بضاعة بالمخزون',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 100,
      sellingPrice: 120,
      totalPiecesInStock: 300, // 30 cartons * $100 = $3,000
    });
    LocalDatabase.addCustomer({
      name: 'عميل رصيد قديم',
      phone: '',
      shopName: '',
      address: '',
      initialDebt: 2500,
      initialDebtUSD: 2500,
      initialDebtSYP: 0,
      currency: 'USD',
    });
    // Opening receivable still active ($1,500) -> previously subtracted from profit!
    LocalDatabase.addOtherDebt({
      personName: 'ذمة افتتاحية للمشروع',
      type: 'receivable',
      amount: 1500,
      currency: 'USD',
      amountUSD: 1500,
      amountSYP: 0,
      entryMode: 'opening_balance',
      isOpeningBalance: true,
      isBusiness: true,
      source: 'opening_balance',
      destination: 'opening_balance',
      date: '2026-01-01',
      status: 'active',
    });
    // Fully settled non-cash opening receivable ($2,000 paid via other_project_account -> $0 remaining)
    // Previously still subtracted full original amountUSD ($2,000) forever!
    const settledRec = LocalDatabase.addOtherDebt({
      personName: 'ذمة مسددة غير نقدية',
      type: 'receivable',
      amount: 2000,
      currency: 'USD',
      amountUSD: 2000,
      amountSYP: 0,
      entryMode: 'opening_balance',
      isOpeningBalance: true,
      isBusiness: true,
      source: 'opening_balance',
      destination: 'opening_balance',
      date: '2026-01-01',
      status: 'active',
    });
    LocalDatabase.addOtherDebtDualPayment(settledRec.id, {
      amountUSD: 2000,
      amountSYP: 0,
      destination: 'other_project_account',
      date: '2026-01-05',
    });
    // Opening payable ($3,000)
    LocalDatabase.addPersonalDebt({
      personName: 'التزام على المشروع',
      type: 'payable',
      amount: 3000,
      currency: 'USD',
      amountUSD: 3000,
      amountSYP: 0,
      entryMode: 'opening_balance',
      isOpeningBalance: true,
      isBusiness: true,
      source: 'opening_balance',
      destination: 'opening_balance',
      date: '2026-01-01',
      status: 'active',
    });
    // Historical pre-app withdrawal marked isOpeningNonCash ($4,418.07)
    // Previously added to totalWithdrawalsUSD AND secretly subtracted back via openingWithdrawalsEquityOffsetUSD!
    LocalDatabase.addCashTransaction({
      type: 'out',
      category: 'partner_withdrawal',
      title: 'مسحوبات سابقة قبل التطبيق',
      amount: 4418.07,
      currency: 'USD',
      date: '2026-01-02',
      person: 'الشريك',
      isOpeningNonCash: true,
    });

    const liveReport = LocalDatabase.getTrueProjectValuation(15000);
    const liveRecon = LocalDatabase.getCapitalReconciliation(undefined, 15000);
    assertClose(liveReport.assets.totalAssetsUSD, 9154.72, 0.01, 'Live DB Total Assets = $9,154.72');
    assertClose(liveReport.liabilities.totalLiabilitiesUSD, 8988.92, 0.01, 'Live DB Total Liabilities = $8,988.92');
    assertClose(liveReport.mainResult.netProjectWorthUSD, 165.80, 0.01, 'Live DB Net Project Worth = $165.80');
    assertClose(liveReport.capitalAndWithdrawals.netPaidCapitalUSD, 5000, 0.01, 'Live DB Capital = $5,000.00');
    assertClose(liveReport.capitalAndWithdrawals.totalWithdrawalsUSD, 4418.07, 0.01, 'Live DB Withdrawals = $4,418.07');
    assertClose(
      liveReport.mainResult.uncapitalizedOpeningEquityUSD,
      0,
      0.01,
      'Zero hidden uncapitalized opening offset'
    );
    assertClose(
      liveReport.mainResult.cumulativeProfitLossUSD,
      -416.13,
      0.01,
      'Live DB Cumulative P&L strictly matches displayed equation: 165.80 + 4418.07 - 5000 = -$416.13'
    );
    assertClose(
      liveRecon.netBusinessProfitLossUSD,
      liveReport.mainResult.cumulativeProfitLossUSD,
      0.01,
      'CapitalReconciliation P&L matches TrueFinancialValuation P&L 100%'
    );
    assert(liveRecon.isBalanced && liveRecon.settlementDifferenceUSD === 0, 'Balance sheet reconciles to 0.00');
  }

  console.log('\n✅ ALL LIVE VALUATION & BACKUP RESTORE TESTS PASSED!\n');
}

runLiveAndBackupValuationTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
