import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertCloseTo(actual: number, expected: number, tolerance = 0.05, message = ''): void {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(
      `❌ TEST FAILED: ${message} (expected ~${expected}, got ${actual}, diff=${diff})`
    );
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
}

let sqliteReady = false;
async function freshIsolatedDb(initialCashUSD = 1000, initialCashSYP = 0, capitalUSD = 1000, rate = 15000) {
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
    hasPartner: true,
    partnerName: 'الشريك',
    partnerCapitalUSD: capitalUSD,
  };
  LocalDatabase.saveSettings(settings);
  await LocalDatabase.flush();
  return settings;
}

async function runTrueFinancialValuationTests(): Promise<void> {
  console.log('\n================================================================');
  console.log('🧪 TRUE FINANCIAL VALUATION & CUMULATIVE P&L TEST SUITE (18 CASES)');
  console.log('================================================================\n');

  // -----------------------------------------------------------------------
  // Scenario A: Incomplete Data Safeguard (Cash missing -> incomplete)
  // -----------------------------------------------------------------------
  console.log('--- Scenario A: Incomplete Data Safeguard ---');
  {
    const resMissingCash = LocalDatabase.evaluateFinancialValuationSnapshot({
      inventoryTotalInUSD: 1500,
      paidCapitalUSD: 2000,
      exchangeRate: 15000,
    });
    assert(resMissingCash.completeness === 'incomplete', 'Missing cash returns incomplete');
    assert(resMissingCash.missingFields.includes('cash'), 'Missing fields lists cash');
    assert(resMissingCash.netProjectWorthUSD === null, 'Incomplete snapshot netProjectWorthUSD is null');
    assert(
      resMissingCash.cumulativeProfitLossUSD === null,
      'Incomplete snapshot cumulativeProfitLossUSD is null'
    );

    const resMissingAll = LocalDatabase.evaluateFinancialValuationSnapshot({
      exchangeRate: 15000,
    });
    assert(
      resMissingAll.completeness === 'incomplete' &&
        resMissingAll.missingFields.includes('cash') &&
        resMissingAll.missingFields.includes('inventory') &&
        resMissingAll.missingFields.includes('paidCapitalUSD'),
      'Missing cash + inventory + paidCapitalUSD explicitly flagged without fabricating 0s'
    );
  }

  // -----------------------------------------------------------------------
  // Scenario B: PaidCapital=2000, NetAssets=3500, Withdrawals=500 -> Profit=2000
  // -----------------------------------------------------------------------
  console.log('\n--- Scenario B: Exact Equity & Drawings Cumulative Profit Formula ---');
  {
    const resB = LocalDatabase.evaluateFinancialValuationSnapshot({
      netAssetsUSD: 3500,
      paidCapitalUSD: 2000,
      totalWithdrawalsUSD: 500,
      exchangeRate: 15000,
    });
    assert(resB.completeness === 'complete', 'Scenario B is complete');
    assertCloseTo(resB.netProjectWorthUSD!, 3500, 0.01, 'Scenario B Net Worth = $3500');
    assertCloseTo(
      resB.cumulativeProfitLossUSD!,
      2000,
      0.01,
      'Scenario B Cumulative Profit = (3500 + 500) - 2000 = $2000'
    );
    assert(resB.status === 'profitable', 'Scenario B status is profitable');
    assertCloseTo(resB.roiPercent!, 100, 0.01, 'Scenario B ROI = 100%');
  }

  // -----------------------------------------------------------------------
  // Test 1: Non-cash project receivable (strict agreed formula: NetWorth + Withdrawals - Capital)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 1: Non-cash Project Receivable ---');
  {
    await freshIsolatedDb(1000, 0, 1000);
    const before = LocalDatabase.getTrueProjectValuation();
    LocalDatabase.addOtherDebt({
      personName: 'ذمة مدينة غير نقدية',
      type: 'receivable',
      amount: 300,
      currency: 'USD',
      amountSYP: 0,
      amountUSD: 300,
      source: 'other_project_account',
      destination: 'other_project_account',
      entryMode: 'non_cash_project',
      isBusiness: true,
      date: '2026-01-10',
      status: 'active',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashTotalInUSD, before.assets.cashTotalInUSD, 0.01, 'Cash unchanged');
    assertCloseTo(
      after.assets.otherAndPersonalReceivablesInUSD,
      300,
      0.01,
      'Other receivables asset = $300'
    );
    assertCloseTo(after.mainResult.netProjectWorthUSD, 1300, 0.01, 'Net worth increased to $1300');
    assertCloseTo(
      after.mainResult.uncapitalizedOpeningEquityUSD,
      0,
      0.01,
      'Zero hidden uncapitalized opening equity offset'
    );
    assertCloseTo(
      after.mainResult.cumulativeProfitLossUSD,
      300,
      0.01,
      'Cumulative P&L = Net Worth (1300) + Withdrawals (0) - Capital (1000) = +$300'
    );
  }

  // -----------------------------------------------------------------------
  // Test 2: Non-cash project payable (strict agreed formula: NetWorth + Withdrawals - Capital)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 2: Non-cash Project Payable ---');
  {
    await freshIsolatedDb(1000, 0, 1000);
    LocalDatabase.addOtherDebt({
      personName: 'التزام مشروع غير نقدي',
      type: 'payable',
      amount: 250,
      currency: 'USD',
      amountSYP: 0,
      amountUSD: 250,
      source: 'other_project_account',
      destination: 'other_project_account',
      entryMode: 'non_cash_project',
      isBusiness: true,
      date: '2026-01-10',
      status: 'active',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashTotalInUSD, 1000, 0.01, 'Cash remains $1000');
    assertCloseTo(after.liabilities.otherAndPersonalPayablesInUSD, 250, 0.01, 'Other payables = $250');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 750, 0.01, 'Net worth = $750');
    assertCloseTo(
      after.mainResult.uncapitalizedOpeningEquityUSD,
      0,
      0.01,
      'Zero hidden uncapitalized opening equity offset'
    );
    assertCloseTo(
      after.mainResult.cumulativeProfitLossUSD,
      -250,
      0.01,
      'Cumulative P&L = Net Worth (750) + Withdrawals (0) - Capital (1000) = -$250'
    );
  }

  // -----------------------------------------------------------------------
  // Test 3: Customer collection (Cash up, Customer AR down -> Profit unchanged)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 3: Customer Collection ---');
  {
    await freshIsolatedDb(1000, 0, 1000);
    const cust = LocalDatabase.addCustomer({
      name: 'عميل 1',
      phone: '',
      shopName: '',
      address: '',
      initialDebt: 400,
      initialDebtUSD: 400,
      initialDebtSYP: 0,
      currency: 'USD',
    });
    const before = LocalDatabase.getTrueProjectValuation();
    LocalDatabase.addCustomerPayment({
      customerId: cust.id,
      customerName: cust.name,
      amount: 150,
      currency: 'USD',
      date: '2026-01-12',
      paymentMethod: 'cash',
      exchangeRate: 15000,
      allocation: {
        originalPaymentAmount: 150,
        originalPaymentCurrency: 'USD',
        exchangeRate: 15000,
        usdDebtCovered: 150,
        sypDebtCovered: 0,
        remainingSYP: 0,
        remainingUSD: 250,
        creditUSD: 0,
        creditSYP: 0,
      },
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashTotalInUSD, 1150, 0.01, 'Cash increased by $150');
    assertCloseTo(after.assets.customerReceivablesInUSD, 250, 0.01, 'Customer AR decreased to $250');
    assertCloseTo(
      after.mainResult.netProjectWorthUSD,
      before.mainResult.netProjectWorthUSD,
      0.01,
      'Net worth preserved'
    );
    assertCloseTo(
      after.mainResult.cumulativeProfitLossUSD,
      before.mainResult.cumulativeProfitLossUSD,
      0.01,
      'Profit unchanged on collection'
    );
  }

  // -----------------------------------------------------------------------
  // Test 4: Supplier payment (Cash down, Supplier AP down -> Profit unchanged)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 4: Supplier Payment ---');
  {
    await freshIsolatedDb(1000, 0, 1000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد 1',
      openingBalanceUSD: 300,
      openingBalanceSYP: 0,
      currency: 'USD',
      initialDebt: 300,
    });
    const before = LocalDatabase.getTrueProjectValuation();
    await LocalDatabase.addSupplierDualPaymentVerified({
      supplierId: supp.id,
      supplierName: supp.name,
      amountUSD: 200,
      amountSYP: 0,
      date: '2026-01-12',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashTotalInUSD, 800, 0.01, 'Cash decreased by $200');
    assertCloseTo(after.liabilities.supplierDebtInUSD, 100, 0.01, 'Supplier debt decreased to $100');
    assertCloseTo(
      after.mainResult.netProjectWorthUSD,
      before.mainResult.netProjectWorthUSD,
      0.01,
      'Net worth preserved'
    );
    assertCloseTo(
      after.mainResult.cumulativeProfitLossUSD,
      before.mainResult.cumulativeProfitLossUSD,
      0.01,
      'Profit unchanged on supplier debt settlement'
    );
  }

  // -----------------------------------------------------------------------
  // Test 5: USD Withdrawal (Not an expense)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 5: USD Cash Withdrawal ---');
  {
    await freshIsolatedDb(1000, 0, 1000);
    LocalDatabase.addCashTransaction({
      type: 'out',
      category: 'partner_withdrawal',
      title: 'سحب الشريك دولار',
      amount: 200,
      currency: 'USD',
      date: '2026-01-14',
      person: 'الشريك',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashUSD, 800, 0.01, 'Cash USD decreased to $800');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 800, 0.01, 'Net worth = $800');
    assertCloseTo(after.capitalAndWithdrawals.totalWithdrawalsUSD, 200, 0.01, 'Total withdrawals = $200');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'USD withdrawal keeps profit at $0');
  }

  // -----------------------------------------------------------------------
  // Test 6: SYP Withdrawal (Not an expense)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 6: SYP Cash Withdrawal ---');
  {
    await freshIsolatedDb(1000, 3_000_000, 1200, 15000);
    LocalDatabase.addCashTransaction({
      type: 'out',
      category: 'abdallah_withdrawal',
      title: 'سحب عبدالله ليرة',
      amount: 1_500_000,
      currency: 'SYP',
      date: '2026-01-14',
      person: 'عبدالله',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashSYP, 1_500_000, 1, 'Cash SYP reduced to 1,500,000');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 1100, 0.01, 'Net worth = $1100');
    assertCloseTo(after.capitalAndWithdrawals.abdallahTotalWithdrawalsUSD, 100, 0.01, 'Abdallah withdrawals = $100');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'SYP withdrawal keeps profit at $0');
  }

  // -----------------------------------------------------------------------
  // Test 7: Capital deposit (cashbox + direct_supplier_payment, original vs additional)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 7: Capital Deposit (Cashbox + Direct Supplier Payment) ---');
  {
    await freshIsolatedDb(0, 0, 0, 15000);
    LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      capitalKind: 'original',
      partnerName: 'الشريك',
      amount: 2000,
      currency: 'USD',
      equivalentUSD: 2000,
      depositDestination: 'cashbox',
      date: '2026-01-01',
    });
    const prod = LocalDatabase.addProduct({
      name: 'بضاعة آجل للمورد',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      purchaseCost: 50,
      costCurrency: 'USD',
      sellingPrice: 65,
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد رأس مال',
      initialDebt: 0,
      currency: 'USD',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-CAP-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-02',
      currency: 'USD',
      totalUSD: 500,
      totalSYP: 0,
      totalEquivalentUSD: 500,
      invoiceExchangeRate: 15000,
      subtotal: 500,
      paidAmount: 0,
      paidUSD: 0,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 0,
      remainingDebtUSD: 500,
      supplierCreditUSD: 0,
      remainingDebt: 500,
      discount: 0,
      finalTotal: 500,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 10,
          pieces: 0,
          totalPieces: 100,
          costPerCarton: 50,
          currency: 'USD',
          exchangeRate: 15000,
          itemTotal: 500,
        },
      ],
    });
    LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      capitalKind: 'additional',
      partnerName: 'الشريك',
      amount: 400,
      currency: 'USD',
      equivalentUSD: 400,
      depositDestination: 'direct_supplier_payment',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-05',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashUSD, 2000, 0.01, 'Direct supplier payment did NOT subtract cashbox ($2000)');
    assertCloseTo(after.liabilities.supplierDebtInUSD, 100, 0.01, 'Supplier debt reduced from $500 to $100');
    assertCloseTo(after.capitalAndWithdrawals.originalCapitalUSD, 2000, 0.01, 'Original capital = $2000');
    assertCloseTo(after.capitalAndWithdrawals.additionalCapitalUSD, 400, 0.01, 'Additional capital = $400');
    assertCloseTo(after.capitalAndWithdrawals.netPaidCapitalUSD, 2400, 0.01, 'Net paid capital = $2400');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Capital + direct payment yields $0 P&L');
  }

  // -----------------------------------------------------------------------
  // Test 8: Paid Expense (Single Deduction, zero double-counting)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 8: Paid Expense (No Double Counting) ---');
  {
    await freshIsolatedDb(1000, 0, 1000, 15000);
    LocalDatabase.addExpense({
      amount: 120,
      currency: 'USD',
      person: 'عبدالله',
      category: 'وقود توزيع',
      date: '2026-01-15',
      notes: '',
      paymentStatus: 'paid',
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashUSD, 880, 0.01, 'Cash reduced by $120');
    assertCloseTo(after.liabilities.accruedExpensesInUSD, 0, 0.01, 'Accrued expenses = $0');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 880, 0.01, 'Net worth = $880');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, -120, 0.01, 'Cumulative P&L = -$120 (exact single deduction)');
    assert(after.mainResult.status === 'loss', 'Status correctly reports loss');
  }

  // -----------------------------------------------------------------------
  // Test 9: Accrued Unpaid Expense + Later Settlement (Zero Double Counting)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 9: Accrued Unpaid Expense & Subsequent Settlement ---');
  {
    await freshIsolatedDb(1000, 0, 1000, 15000);
    const accrued = LocalDatabase.addExpense({
      amount: 150,
      currency: 'USD',
      person: 'عبدالله',
      category: 'إيجار مستحق',
      date: '2026-01-16',
      notes: 'غير مدفوع بعد',
      paymentStatus: 'accrued',
    });

    const beforePay = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(beforePay.assets.cashUSD, 1000, 0.01, 'Accrued expense does NOT reduce Cash ($1000)');
    assertCloseTo(beforePay.liabilities.accruedExpensesInUSD, 150, 0.01, 'Accrued liabilities = $150');
    assertCloseTo(beforePay.mainResult.netProjectWorthUSD, 850, 0.01, 'Net worth = $850');
    assertCloseTo(beforePay.mainResult.cumulativeProfitLossUSD, -150, 0.01, 'Accrued expense immediately reduces P&L to -$150');

    // Now settle it from CashBox later
    LocalDatabase.settleAccruedExpense(accrued.id, '2026-01-20T10:00:00.000Z');
    const afterPay = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(afterPay.assets.cashUSD, 850, 0.01, 'Settlement reduces Cash by $150');
    assertCloseTo(afterPay.liabilities.accruedExpensesInUSD, 0, 0.01, 'Settlement clears Accrued liability to $0');
    assertCloseTo(afterPay.mainResult.netProjectWorthUSD, 850, 0.01, 'Net worth unchanged after settlement ($850)');
    assertCloseTo(afterPay.mainResult.cumulativeProfitLossUSD, -150, 0.01, 'Profit remains -$150 (ZERO double counting)');
  }

  // -----------------------------------------------------------------------
  // Test 10: FX Rate Change (Analytical FX effect & non-destructive balances)
  // -----------------------------------------------------------------------
  console.log('\n--- Test 10: Exchange Rate Change Revaluation ---');
  {
    await freshIsolatedDb(0, 3_000_000, 200, 15000); // 3,000,000 SYP initially worth $200
    const at15000 = LocalDatabase.getTrueProjectValuation(15000);
    assertCloseTo(at15000.mainResult.netProjectWorthUSD, 200, 0.01, 'At 15000 rate, Net Worth = $200');
    assertCloseTo(at15000.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'At 15000 rate, P&L = $0');

    const at20000 = LocalDatabase.getTrueProjectValuation(20000);
    assertCloseTo(at20000.assets.cashSYP, 3_000_000, 1, 'Original cashSYP 3,000,000 untouched');
    assertCloseTo(at20000.mainResult.netProjectWorthUSD, 150, 0.01, 'At 20000 rate, Net Worth = $150');
    assertCloseTo(at20000.mainResult.cumulativeProfitLossUSD, -50, 0.01, 'At 20000 rate, P&L = -$50');
    assertCloseTo(
      at20000.profitBreakdown.fxDetails.cashSypFxEffectUSD,
      -50,
      0.01,
      'Explicit analytical cash SYP FX effect = -$50'
    );
  }

  // -----------------------------------------------------------------------
  // Test 11: Stock Audit Shortage
  // -----------------------------------------------------------------------
  console.log('\n--- Test 11: Physical Stock Audit Shortage ---');
  {
    await freshIsolatedDb(1000, 0, 1000, 15000);
    const prod = LocalDatabase.addProduct({
      name: 'زيت نباتي',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      purchaseCost: 50,
      costCurrency: 'USD',
      sellingPrice: 65,
      defaultSellingPrice: 65,
      defaultSellingPriceCurrency: 'USD',
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد مخزون',
      initialDebt: 0,
      currency: 'USD',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-SHORT-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-10',
      currency: 'USD',
      totalUSD: 500,
      totalSYP: 0,
      totalEquivalentUSD: 500,
      invoiceExchangeRate: 15000,
      subtotal: 500,
      paidAmount: 500,
      paidUSD: 500,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 500,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      discount: 0,
      finalTotal: 500,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 10,
          pieces: 0,
          totalPieces: 100,
          costPerCarton: 50,
          currency: 'USD',
          exchangeRate: 15000,
          itemTotal: 500,
        },
      ],
    });

    await LocalDatabase.applyStockAuditSettlementVerified(
      [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          bookPieces: 100,
          actualPieces: 90,
          differencePieces: -10,
          unitCost: 50,
          costCurrency: 'USD',
          costDifference: -50,
          costDifferenceUSD: -50,
          reason: 'تلف كرتونة',
          isSettled: true,
        },
      ],
      '2026-01-18',
      []
    );
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.inventoryTotalCostInUSD, 450, 0.01, 'Inventory cost reduced to $450');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 950, 0.01, 'Net worth reduced to $950');
    assertCloseTo(after.profitBreakdown.inventoryAuditImpactUSD, -50, 0.01, 'Audit impact = -$50');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, -50, 0.01, 'Cumulative P&L = -$50');
  }

  // -----------------------------------------------------------------------
  // Test 12: Stock Audit Surplus
  // -----------------------------------------------------------------------
  console.log('\n--- Test 12: Physical Stock Audit Surplus ---');
  {
    await freshIsolatedDb(1000, 0, 1000, 15000);
    const prod = LocalDatabase.addProduct({
      name: 'سمن نباتي',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      purchaseCost: 50,
      costCurrency: 'USD',
      sellingPrice: 65,
      defaultSellingPrice: 65,
      defaultSellingPriceCurrency: 'USD',
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد سمن',
      initialDebt: 0,
      currency: 'USD',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-SURP-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-10',
      currency: 'USD',
      totalUSD: 500,
      totalSYP: 0,
      totalEquivalentUSD: 500,
      invoiceExchangeRate: 15000,
      subtotal: 500,
      paidAmount: 500,
      paidUSD: 500,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 500,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      discount: 0,
      finalTotal: 500,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 10,
          pieces: 0,
          totalPieces: 100,
          costPerCarton: 50,
          currency: 'USD',
          exchangeRate: 15000,
          itemTotal: 500,
        },
      ],
    });

    await LocalDatabase.applyStockAuditSettlementVerified(
      [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          bookPieces: 100,
          actualPieces: 120,
          differencePieces: 20,
          unitCost: 50,
          costCurrency: 'USD',
          costDifference: 100,
          costDifferenceUSD: 100,
          reason: 'زيادة مكتشفة بالجرد',
          isSettled: true,
        },
      ],
      '2026-01-19',
      []
    );
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.inventoryTotalCostInUSD, 600, 0.01, 'Inventory cost increased to $600');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 1100, 0.01, 'Net worth increased to $1100');
    assertCloseTo(after.profitBreakdown.inventoryAuditImpactUSD, 100, 0.01, 'Audit impact = +$100');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 100, 0.01, 'Cumulative P&L = +$100');
  }

  // -----------------------------------------------------------------------
  // Test 13: USD Purchase Paid in SYP
  // -----------------------------------------------------------------------
  console.log('\n--- Test 13: USD Purchase Paid in SYP ---');
  {
    await freshIsolatedDb(0, 3_000_000, 200, 15000);
    const prod = LocalDatabase.addProduct({
      name: 'أرز دولاري',
      unit: 'شوال',
      piecesPerCarton: 1,
      purchaseCost: 100,
      costCurrency: 'USD',
      sellingPrice: 120,
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد دولاري',
      initialDebt: 0,
      currency: 'USD',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-CC-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-10',
      currency: 'USD',
      totalUSD: 100,
      totalSYP: 0,
      totalEquivalentUSD: 100,
      invoiceExchangeRate: 15000,
      subtotal: 100,
      paidAmount: 1_500_000,
      paidUSD: 0,
      paidSYP: 1_500_000,
      paidSYPConvertedToUSD: 100,
      totalPaidEquivalentUSD: 100,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      discount: 0,
      finalTotal: 100,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 1,
          cartons: 1,
          pieces: 0,
          totalPieces: 1,
          costPerCarton: 100,
          currency: 'USD',
          exchangeRate: 15000,
          itemTotal: 100,
        },
      ],
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashSYP, 1_500_000, 1, 'Cash SYP reduced by 1,500,000');
    assertCloseTo(after.assets.inventoryCostUSD, 100, 0.01, 'Inventory USD = $100');
    assertCloseTo(after.liabilities.supplierDebtInUSD, 0, 0.01, 'Supplier debt = $0');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 200, 0.01, 'Net worth remains $200');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Cumulative P&L remains $0');
  }

  // -----------------------------------------------------------------------
  // Test 14: SYP Purchase Paid in USD
  // -----------------------------------------------------------------------
  console.log('\n--- Test 14: SYP Purchase Paid in USD ---');
  {
    await freshIsolatedDb(300, 0, 300, 15000);
    const prod = LocalDatabase.addProduct({
      name: 'سكر محلي',
      unit: 'كيس',
      piecesPerCarton: 1,
      purchaseCost: 1_500_000,
      costCurrency: 'SYP',
      sellingPrice: 1_800_000,
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد سوري',
      initialDebt: 0,
      currency: 'SYP',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-CC-2',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-10',
      currency: 'SYP',
      totalUSD: 0,
      totalSYP: 1_500_000,
      totalEquivalentUSD: 100,
      invoiceExchangeRate: 15000,
      subtotal: 1_500_000,
      paidAmount: 100,
      paidUSD: 100,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 100,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      discount: 0,
      finalTotal: 1_500_000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 1,
          cartons: 1,
          pieces: 0,
          totalPieces: 1,
          costPerCarton: 1_500_000,
          currency: 'SYP',
          exchangeRate: 15000,
          itemTotal: 1_500_000,
        },
      ],
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashUSD, 200, 0.01, 'Cash USD reduced by $100');
    assertCloseTo(after.assets.inventoryCostSYP, 1_500_000, 1, 'Inventory SYP = 1,500,000');
    assertCloseTo(after.liabilities.supplierDebtInUSD, 0, 0.01, 'Supplier debt = $0');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 300, 0.01, 'Net worth remains $300');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Cumulative P&L remains $0');
  }

  // -----------------------------------------------------------------------
  // Test 15: Partial Cross-Currency Payment
  // -----------------------------------------------------------------------
  console.log('\n--- Test 15: Partial Cross-Currency Payment ---');
  {
    await freshIsolatedDb(300, 0, 300, 15000);
    const prod = LocalDatabase.addProduct({
      name: 'معكرونة محلية',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      purchaseCost: 1_500_000,
      costCurrency: 'SYP',
      sellingPrice: 1_800_000,
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد جزئي',
      initialDebt: 0,
      currency: 'SYP',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-CC-3',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-10',
      currency: 'SYP',
      totalUSD: 0,
      totalSYP: 3_000_000, // worth $200
      totalEquivalentUSD: 200,
      invoiceExchangeRate: 15000,
      subtotal: 3_000_000,
      paidAmount: 100,
      paidUSD: 100, // paid $100 -> $100 remains as debt
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 100,
      remainingDebtUSD: 100,
      supplierCreditUSD: 0,
      remainingDebt: 100,
      discount: 0,
      finalTotal: 3_000_000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 2,
          pieces: 0,
          totalPieces: 20,
          costPerCarton: 1_500_000,
          currency: 'SYP',
          exchangeRate: 15000,
          itemTotal: 3_000_000,
        },
      ],
    });
    const after = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(after.assets.cashUSD, 200, 0.01, 'Cash USD = $200');
    assertCloseTo(after.assets.inventoryTotalCostInUSD, 200, 0.01, 'Inventory = $200');
    assertCloseTo(after.liabilities.supplierDebtInUSD, 100, 0.01, 'Remaining supplier debt = $100');
    assertCloseTo(after.mainResult.netProjectWorthUSD, 300, 0.01, 'Net worth = 200 + 200 - 100 = $300');
    assertCloseTo(after.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Profit remains $0');
  }

  // -----------------------------------------------------------------------
  // Test 16: Full Anti-Double-Counting + Non-Project Private Debt Isolation
  // -----------------------------------------------------------------------
  console.log('\n--- Test 16: Anti-Double-Counting & Private Debt Exclusion ---');
  {
    await freshIsolatedDb(2000, 0, 2000, 15000);
    // 1. Add private NON-PROJECT debt ($999) — must be completely ignored by valuation
    LocalDatabase.addPersonalDebt({
      personName: 'دين عائلي خاص خارج المشروع',
      type: 'payable',
      amount: 999,
      currency: 'USD',
      amountSYP: 0,
      amountUSD: 999,
      isBusiness: false,
      isOpeningBalance: false,
      entryMode: 'non_cash_project',
      source: 'other_project_account',
      destination: 'other_project_account',
      date: '2026-01-05',
      status: 'active',
    });

    // 2. Buy 10 cartons at $50 ($500 cash), sell 4 cartons on credit at $75 ($300 revenue, $200 COGS -> +$100 profit)
    const prod = LocalDatabase.addProduct({
      name: 'شاي فاخر',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      purchaseCost: 50,
      costCurrency: 'USD',
      sellingPrice: 75,
      defaultSellingPrice: 75,
      defaultSellingPriceCurrency: 'USD',
      totalPiecesInStock: 0,
    });
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد شاي',
      initialDebt: 0,
      currency: 'USD',
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-FULL-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-10',
      currency: 'USD',
      totalUSD: 500,
      totalSYP: 0,
      totalEquivalentUSD: 500,
      invoiceExchangeRate: 15000,
      subtotal: 500,
      paidAmount: 500,
      paidUSD: 500,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 500,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      discount: 0,
      finalTotal: 500,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 10,
          pieces: 0,
          totalPieces: 100,
          costPerCarton: 50,
          currency: 'USD',
          exchangeRate: 15000,
          itemTotal: 500,
        },
      ],
    });

    const cust = LocalDatabase.addCustomer({
      name: 'سوبرماركت الشام',
      phone: '',
      shopName: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-FULL-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-01-12',
      currency: 'USD',
      exchangeRate: 15000,
      subtotal: 300,
      discount: 0,
      finalTotal: 300,
      paidAmount: 0,
      remainingDebt: 300,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 4,
          pieces: 0,
          totalPieces: 40,
          unitPrice: 75,
          priceType: 'carton',
          itemTotal: 300,
          costPriceAtSale: 50,
          totalCostAtSale: 200,
        },
      ],
    });

    // 3. Withdraw 1 carton of goods at cost ($50 -> not expensed, delta profit = 0)
    LocalDatabase.addGoodsWithdrawal({
      person: 'abdallah',
      productId: prod.id,
      productName: prod.name,
      unit: prod.unit,
      cartons: 1,
      pieces: 0,
      totalPieces: 10,
      unitCost: 50,
      totalCost: 50,
      currency: 'USD',
      date: '2026-01-14',
    });

    // 4. Paid expense ($40) + Accrued unpaid expense ($30)
    LocalDatabase.addExpense({
      amount: 40,
      currency: 'USD',
      person: 'عبدالله',
      category: 'وقود',
      date: '2026-01-15',
      notes: '',
      paymentStatus: 'paid',
    });
    LocalDatabase.addExpense({
      amount: 30,
      currency: 'USD',
      person: 'عبدالله',
      category: 'صيانة مستحقة',
      date: '2026-01-16',
      notes: '',
      paymentStatus: 'accrued',
    });

    // Expected:
    // Cash = 2000 - 500 - 40 = $1460
    // Inventory = 5 remaining cartons * $50 = $250
    // Customer AR = $300
    // Total Assets = 1460 + 250 + 300 = $2010
    // Liabilities = Accrued Expense $30 (private $999 EXCLUDED!)
    // Net Worth = 2010 - 30 = $1980
    // Withdrawals = $50
    // Cumulative Profit = (1980 + 50) - 2000 = +$30 (Gross sales profit $100 - $40 paid - $30 accrued = +$30)
    const report = LocalDatabase.getTrueProjectValuation();
    assertCloseTo(report.assets.cashTotalInUSD, 1460, 0.01, 'Final Cash = $1460');
    assertCloseTo(report.assets.inventoryTotalCostInUSD, 250, 0.01, 'Final Inventory Cost = $250 (NOT selling price $375)');
    assertCloseTo(report.assets.customerReceivablesInUSD, 300, 0.01, 'Customer AR = $300');
    assertCloseTo(report.liabilities.otherAndPersonalPayablesInUSD, 0, 0.01, 'Private debt ($999) strictly excluded');
    assertCloseTo(report.liabilities.accruedExpensesInUSD, 30, 0.01, 'Accrued liability = $30');
    assertCloseTo(report.mainResult.netProjectWorthUSD, 1980, 0.01, 'Net Project Worth = $1980');
    assertCloseTo(report.capitalAndWithdrawals.totalWithdrawalsUSD, 50, 0.01, 'Goods withdrawal at cost = $50');
    assertCloseTo(report.profitBreakdown.grossSalesProfitUSD, 100, 0.01, 'Gross Sales Profit = $100');
    assertCloseTo(report.profitBreakdown.totalExpensesInUSD, 70, 0.01, 'Total Expenses = $70');
    assertCloseTo(report.profitBreakdown.operatingProfitUSD, 30, 0.01, 'Operating Profit = $30');
    assertCloseTo(
      report.mainResult.cumulativeProfitLossUSD,
      30,
      0.01,
      'True Cumulative P&L = +$30 matches analytical profit with ZERO double counting'
    );
    assert(
      report.profitBreakdown.excludedNonProjectDebtsCount === 1,
      'Excluded private debt count = 1'
    );
  }

  console.log('\n================================================================');
  console.log('✅ ALL 18 FINANCIAL VALUATION TESTS PASSED 100%!');
  console.log('================================================================\n');
}

runTrueFinancialValuationTests().catch((err) => {
  console.error('Suite failed:', err);
  process.exit(1);
});
