import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { computeSalesInvoicePaymentSplit } from '../services/salesPaymentHelpers';
import { buildCustomerStatementHtml, buildInvoiceHtml } from '../services/pdfExport';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertClose(actual: number, expected: number, tolerance = 0.05, message = ''): void {
  if (typeof actual !== 'number' || !Number.isFinite(actual)) {
    console.error(`❌ TEST FAILED: ${message} (expected ~${expected}, got non-numeric ${actual})`);
    throw new Error(`Assertion failed: ${message}`);
  }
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
let testSqliteAdapter: Awaited<ReturnType<typeof SqliteService.createSqlJsAdapter>> | null = null;
async function freshDb(rate = 15000, initialCashUSD = 1000, initialCashSYP = 0, capitalUSD = 1000) {
  if (!sqliteReady) {
    testSqliteAdapter = await SqliteService.createSqlJsAdapter();
    SqliteService.setTestingDatabase(testSqliteAdapter);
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
    partnerCapitalUSD: capitalUSD,
    hasPartner: false,
  };
  LocalDatabase.saveSettings(settings);
  await LocalDatabase.flush();
  return settings;
}

async function runSalesSplitPaymentTests(): Promise<void> {
  console.log('\n================================================================');
  console.log('🧪 SALES SPLIT PAYMENT, CUSTOMER STATEMENT & RECONCILIATION TESTS');
  console.log('================================================================\n');

  // -------------------------------------------------------------------------
  // 1. Pure Split Helper Tests (All 4 Modes + Cross-Currency + FixedUSD + Validation)
  // -------------------------------------------------------------------------
  console.log('--- 1. computeSalesInvoicePaymentSplit Helper ---');
  {
    // 1a. old_debt_then_current (USD payment covering $50 old USD + 300k SYP old SYP + $100 current invoice + $10 excess)
    const splitA = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 100,
      isFixedUSD: false,
      previousDebtUSD: 50,
      previousDebtSYP: 300000, // = $20
      receivedAmount: 180,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'old_debt_then_current',
      paymentMethod: 'transfer',
    });
    assert(splitA.isValid, 'splitA is valid');
    assertClose(splitA.allocatedToOldUSD, 50, 0.01, 'Old USD covered = $50');
    assertClose(splitA.allocatedToOldSYP, 300000, 1, 'Old SYP covered = 300,000 SYP');
    assertClose(splitA.allocatedToCurrentInInvoiceCurrency, 100, 0.01, 'Current invoice covered = $100');
    assertClose(splitA.excessCreditAmount, 10, 0.01, 'Excess credit = $10');
    assert(splitA.excessCreditCurrency === 'USD', 'Excess currency is USD');

    // 1b. current_then_old_debt (SYP payment 1,500,000 on SYP invoice 900,000 -> 900k current + $40 old USD)
    const splitB = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'SYP',
      invoiceFinalTotal: 900000,
      isFixedUSD: false,
      previousDebtUSD: 60,
      previousDebtSYP: 0,
      receivedAmount: 1500000,
      receivedCurrency: 'SYP',
      paymentExchangeRate: 15000,
      mode: 'current_then_old_debt',
      paymentMethod: 'cash',
    });
    assert(splitB.isValid, 'splitB is valid');
    assertClose(splitB.allocatedToCurrentInInvoiceCurrency, 900000, 1, 'Current SYP invoice covered = 900,000');
    assertClose(splitB.allocatedToOldUSD, 40, 0.01, 'Old USD covered = $40');
    assertClose(splitB.finalCustomerDebtUSD, 20, 0.01, 'Remaining old USD = $20');

    // 1c. isFixedUSD invoice paid partially in SYP with custom split
    const splitFixed = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'SYP',
      invoiceFinalTotal: 1500000, // 100$ fixed
      isFixedUSD: true,
      fixedUSDAmount: 100,
      fixedExchangeRate: 15000,
      previousDebtUSD: 25,
      previousDebtSYP: 0,
      receivedAmount: 750000,
      receivedCurrency: 'SYP',
      paymentExchangeRate: 15000,
      mode: 'custom_split',
      customToOldUSD: 20, // 300,000 SYP
      customToOldSYP: 0,
      customToCurrentInEffectiveCurrency: 30, // 30$ of 100$ fixed = 450,000 SYP
      paymentMethod: 'cash',
    });
    assert(splitFixed.isValid, 'splitFixed custom split is valid');
    assertClose(splitFixed.allocatedToOldUSD, 20, 0.01, 'Custom old USD = $20');
    assertClose(splitFixed.allocatedToCurrentInInvoiceCurrency, 450000, 1, 'Custom current invoice = 450,000 SYP');
    assertClose(splitFixed.remainingCurrentInvoiceInEffectiveCurrency, 70, 0.01, 'Post-invoice current USD debt = $70');
    assertClose(splitFixed.finalCustomerDebtUSD, 75, 0.01, 'Post-invoice total USD debt = 5 + 70 = $75');

    // 1d. Validation failures
    const badExceedCash = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 100,
      isFixedUSD: false,
      previousDebtUSD: 50,
      previousDebtSYP: 0,
      receivedAmount: 50,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'custom_split',
      customToOldUSD: 40,
      customToCurrentInEffectiveCurrency: 20,
      paymentMethod: 'cash',
    });
    assert(!badExceedCash.isValid && badExceedCash.errors.length > 0, 'Detects custom allocation > received cash');

    const badExceedOld = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 100,
      isFixedUSD: false,
      previousDebtUSD: 10,
      previousDebtSYP: 0,
      receivedAmount: 50,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'custom_split',
      customToOldUSD: 30,
      customToCurrentInEffectiveCurrency: 20,
      paymentMethod: 'cash',
    });
    assert(!badExceedOld.isValid, 'Detects custom old USD allocation > available old USD debt');
  }

  // -------------------------------------------------------------------------
  // 2. End-to-End Multi-Currency Split Invoice, CashBox (No Double Counting), Statement & Valuation
  // -------------------------------------------------------------------------
  console.log('\n--- 2. End-to-End Split Checkout, Statement, CashBox & Valuation ---');
  let custId = '';
  let prodId = '';
  let inv1Id = '';
  let linkedPay1Id = '';
  {
    const settings = await freshDb(15000, 1000, 0, 1000);
    const prod = LocalDatabase.addProduct({
      name: 'زيت دوار الشمس 1 لتر',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      costCurrency: 'USD',
      purchaseCost: 12,
      sellingPrice: 15,
      totalPiecesInStock: 120,
    });
    prodId = prod.id;
    LocalDatabase.updateProduct({ ...prod, totalPiecesInStock: 0 });
    LocalDatabase.saveInventoryBatches([]);
    const supp = LocalDatabase.addSupplier({
      name: 'مورد الزيوت',
      initialDebt: 0,
      currency: 'USD',
    });
    LocalDatabase.createPurchaseInvoice({
      invoiceNumber: 'PUR-SP-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-01-01T10:00:00.000Z',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: 'كرتونة',
          piecesPerCarton: 12,
          cartons: 10,
          pieces: 0,
          totalPieces: 120,
          costPerCarton: 12,
          currency: 'USD',
          itemTotal: 120,
          exchangeRate: 15000,
        },
      ],
      totalUSD: 120,
      totalSYP: 0,
      subtotal: 120,
      totalEquivalentUSD: 120,
      currency: 'USD',
      discount: 0,
      finalTotal: 120,
      paidAmount: 120,
      paidUSD: 120,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 120,
      remainingDebt: 0,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      invoiceExchangeRate: 15000,
    });

    const cust = LocalDatabase.addCustomer({
      name: 'سوبرماركت النور',
      shopName: 'النور',
      phone: '0911111111',
      address: '',
      initialDebt: 0,
      initialDebtSYP: 300000, // $20 old SYP
      initialDebtUSD: 50, // $50 old USD
      currency: 'USD',
    });
    custId = cust.id;

    // Customer buys 5 cartons @ $15 = $75 (COGS = 5 * $12 = $60 -> Profit = $15)
    // Customer pays $160 USD via transfer covering: $50 old USD + 300,000 old SYP ($20) + $75 current invoice + $15 excess credit!
    const dist1 = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 75,
      isFixedUSD: false,
      previousDebtUSD: 50,
      previousDebtSYP: 300000,
      receivedAmount: 160,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'old_debt_then_current',
      paymentMethod: 'transfer',
    });

    const inv1 = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-SP-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-01-05T12:00:00.000Z',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: 'كرتونة',
          piecesPerCarton: 12,
          cartons: 5,
          pieces: 0,
          totalPieces: 60,
          unitPrice: 15,
          priceType: 'carton',
          itemTotal: 75,
          costPriceAtSale: 12,
          costCurrencyAtSale: 'USD',
          totalCostAtSale: 60,
          profitAtSale: 15,
        },
      ],
      subtotal: 75,
      discount: 0,
      finalTotal: 75,
      currency: 'USD',
      paidAmount: dist1.allocatedToCurrentInInvoiceCurrency,
      remainingDebt: 0,
      paidOriginalAmount: 160,
      paidOriginalCurrency: 'USD',
      paymentExchangeRate: 15000,
      paymentMethod: 'transfer',
      paymentDistribution: dist1.distribution,
      exchangeRate: 15000,
      totalCost: 60,
      expectedProfit: 15,
    });
    inv1Id = inv1.id;
    linkedPay1Id = inv1.paymentDistribution?.linkedCustomerPaymentId || '';
    assert(Boolean(linkedPay1Id), 'Linked CustomerPayment created and linked back to invoice');

    // Verify customer balance: 0 debt, $15 excess credit
    const bal1 = LocalDatabase.getCustomerDualBalance(cust.id);
    assertClose(bal1.syp, 0, 1, 'Customer SYP debt cleared to 0');
    assertClose(bal1.usd, 0, 0.01, 'Customer USD debt cleared to 0');
    assertClose(bal1.creditUSD, 15, 0.01, 'Customer excess credit = $15');

    // Verify getCustomerBalanceExcludingInvoice returns pre-invoice balance
    const preDual = LocalDatabase.getCustomerBalanceExcludingInvoice(cust.id, inv1.id);
    assertClose(preDual.syp, 300000, 1, 'Excluding inv1 restores pre-invoice SYP debt = 300,000');
    assertClose(preDual.usd, 50, 0.01, 'Excluding inv1 restores pre-invoice USD debt = $50');
    assertClose(preDual.creditUSD, 0, 0.01, 'Excluding inv1 restores pre-invoice excess credit = $0');

    // Verify CashBox has ONLY ONE inflow of $160 (no double counting!)
    const ledger = LocalDatabase.getCashBoxUnifiedLedger();
    const saleEntries = ledger.filter((e) => e.id === 'cash_inv_' + inv1.id);
    const linkedEntries = ledger.filter((e) => e.id === 'cash_cp_' + linkedPay1Id);
    assert(saleEntries.length === 1 && saleEntries[0].amount === 160, 'CashBox has exactly one $160 entry for inv1');
    assert(linkedEntries.length === 0, 'CashBox skips linkedCustomerPayment (zero double counting)');

    // Verify Statement rows & running balances
    const stmt = LocalDatabase.getCustomerStatement(cust.id)!;
    assert(stmt !== null, 'Customer statement exists');
    assertClose(stmt.currentDebtSYP, 0, 1, 'Statement currentDebtSYP = 0');
    assertClose(stmt.currentDebtUSD, 0, 0.01, 'Statement currentDebtUSD = 0');
    assertClose(stmt.availableCreditUSD, 15, 0.01, 'Statement availableCreditUSD = $15');
    assert(
      stmt.rows.some((r) => r.movementType === 'invoice_split_payment' && r.paymentMethod === 'transfer'),
      'Statement contains invoice_split_payment row with transfer method'
    );

    // Verify Capital Reconciliation & True Financial Valuation
    const recon = LocalDatabase.getCapitalReconciliation();
    assertClose(recon.reconciliationBreakdown.totalDifference, 0, 0.01, 'Reconciliation difference is $0.00');
    const val = LocalDatabase.getTrueProjectValuation();
    assert(val.completeness === 'complete', 'Valuation is complete');
    // Cash: 1000 - 120 + 160 = $1040. Inventory: 5 cartons * $12 = $60. Receivables: 0. Liabilities: $15 credit.
    // Net Worth = 1040 + 60 - 15 = $1085. Opening customer debt ($70) + $15 operating profit = $85 cumulative P&L above $1000 cash capital!
    assertClose(val.assets.cashTotalInUSD, 1040, 0.01, 'Cash = $1040');
    assertClose(val.liabilities.customerCreditsInUSD, 15, 0.01, 'Customer credits liability = $15');
    assertClose(val.mainResult.netProjectWorthUSD, 1085, 0.01, 'Net worth = $1085');
    assertClose(val.profitBreakdown.operatingProfitUSD, 15, 0.01, 'Operating Profit = $15');
    assertClose(val.mainResult.cumulativeProfitLossUSD, 85, 0.01, 'Cumulative P&L = $85 ($70 opening AR + $15 profit)');

    // Verify HTML builders (invoice & statement)
    const invHtml = buildInvoiceHtml({
      ...inv1,
      previousCustomerBalanceSYP: 300000,
      previousCustomerBalanceUSD: 50,
    }, settings, '80mm');
    assert(invHtml.includes('حوالة') && invHtml.includes('فائض محفوظ كرصيد دائن'), 'Invoice HTML includes split & transfer info');
    const stmtHtml = buildCustomerStatementHtml(stmt, settings, 15000);
    assert(stmtHtml.includes('كشف حساب عميل موحد') && stmtHtml.includes('INV-SP-1'), 'Statement HTML renders customer & invoice rows');
  }

  // -------------------------------------------------------------------------
  // 3. Credit Consumption & Reuse Protection Guards (Delete / Edit Invoice / Delete Linked Payment)
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Credit Auto-Apply & Credit-Reuse Protection Guards ---');
  let inv2Id = '';
  {
    const prod = LocalDatabase.getProducts().find((p) => p.id === prodId)!;
    const cust = LocalDatabase.getCustomers().find((c) => c.id === custId)!;

    // Invoice 2: 2 cartons @ $15 = $30, customer pays $0 cash -> $15 CustomerCredit auto-applied, $15 remaining USD debt
    const dist2 = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 30,
      isFixedUSD: false,
      previousDebtUSD: 0,
      previousDebtSYP: 0,
      receivedAmount: 0,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'current_invoice',
      paymentMethod: 'cash',
    });

    const inv2 = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-SP-2',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-01-06T12:00:00.000Z',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: 'كرتونة',
          piecesPerCarton: 12,
          cartons: 2,
          pieces: 0,
          totalPieces: 24,
          unitPrice: 15,
          priceType: 'carton',
          itemTotal: 30,
          costPriceAtSale: 12,
          costCurrencyAtSale: 'USD',
          totalCostAtSale: 24,
          profitAtSale: 6,
        },
      ],
      subtotal: 30,
      discount: 0,
      finalTotal: 30,
      currency: 'USD',
      paidAmount: 0,
      remainingDebt: 30,
      paidOriginalAmount: 0,
      paidOriginalCurrency: 'USD',
      paymentExchangeRate: 15000,
      paymentMethod: 'cash',
      paymentDistribution: dist2.distribution,
      exchangeRate: 15000,
      totalCost: 24,
      expectedProfit: 6,
    });
    inv2Id = inv2.id;

    assertClose(inv2.creditApplied || 0, 15, 0.01, 'Inv2 consumed $15 prior CustomerCredit');
    assertClose(inv2.remainingDebt, 15, 0.01, 'Inv2 remaining USD debt = $15');
    const bal2 = LocalDatabase.getCustomerDualBalance(cust.id);
    assertClose(bal2.usd, 15, 0.01, 'Customer USD debt = $15');
    assertClose(bal2.creditUSD, 0, 0.01, 'Customer credit remaining = $0');

    // Attempt to delete inv1 -> MUST throw
    let blockedDelInv1 = false;
    try {
      LocalDatabase.deleteInvoice(inv1Id);
    } catch {
      blockedDelInv1 = true;
    }
    assert(blockedDelInv1, 'deleteInvoice(inv1) blocked because its excess credit was consumed by inv2');

    // Attempt to update inv1 -> MUST throw
    let blockedUpdInv1 = false;
    try {
      const i1 = LocalDatabase.getInvoices().find((i) => i.id === inv1Id)!;
      LocalDatabase.updateInvoice({ ...i1, notes: 'edited' });
    } catch {
      blockedUpdInv1 = true;
    }
    assert(blockedUpdInv1, 'updateInvoice(inv1) blocked because its excess credit was consumed by inv2');

    // Attempt to delete linkedPay1 -> MUST throw
    let blockedDelPay1 = false;
    try {
      LocalDatabase.deleteCustomerPayment(linkedPay1Id);
    } catch {
      blockedDelPay1 = true;
    }
    assert(blockedDelPay1, 'deleteCustomerPayment(linkedPay1) blocked because its excess credit was consumed by inv2');

    // Delete inv2 -> restores $15 CustomerCredit and 24 pieces stock
    await LocalDatabase.deleteInvoiceVerified(inv2Id);
    const balAfterDel2 = LocalDatabase.getCustomerDualBalance(cust.id);
    assertClose(balAfterDel2.usd, 0, 0.01, 'After deleting inv2, customer USD debt back to $0');
    assertClose(balAfterDel2.creditUSD, 15, 0.01, 'After deleting inv2, $15 CustomerCredit restored');
  }

  // -------------------------------------------------------------------------
  // 4. Delete Linked Split Payment Safely & Reconcile
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Delete Linked Split Payment & Edit Invoice Split Flow ---');
  {
    LocalDatabase.deleteCustomerPayment(linkedPay1Id);
    const balAfterPayDel = LocalDatabase.getCustomerDualBalance(custId);
    assertClose(balAfterPayDel.syp, 300000, 1, 'Deleting linked split payment restores 300,000 old SYP debt');
    assertClose(balAfterPayDel.usd, 50, 0.01, 'Deleting linked split payment restores $50 old USD debt');
    assertClose(balAfterPayDel.creditUSD, 0, 0.01, 'Deleting linked split payment removes unspent $15 excess credit');

    const inv1AfterPayDel = LocalDatabase.getInvoices().find((i) => i.id === inv1Id)!;
    assertClose(inv1AfterPayDel.paidAmount, 75, 0.01, 'Parent inv1 paidAmount ($75 current invoice) stays intact');
    assertClose(inv1AfterPayDel.paidOriginalAmount || 0, 75, 0.01, 'Parent inv1 paidOriginalAmount reduced to $75');

    const ledgerAfterPayDel = LocalDatabase.getCashBoxUnifiedLedger();
    const inv1CashEntry = ledgerAfterPayDel.find((e) => e.id === 'cash_inv_' + inv1Id);
    assert(inv1CashEntry?.amount === 75, 'CashBox entry for inv1 cleanly reduced from $160 to $75');

    // Now edit inv1 to pay old USD ($50) + current ($75) = $125 via updateInvoiceVerified
    const newDist = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 75,
      isFixedUSD: false,
      previousDebtUSD: 50,
      previousDebtSYP: 300000,
      receivedAmount: 125,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'custom_split',
      customToOldUSD: 50,
      customToOldSYP: 0,
      customToCurrentInEffectiveCurrency: 75,
      paymentMethod: 'cash',
    });
    await LocalDatabase.updateInvoiceVerified({
      ...inv1AfterPayDel,
      paidAmount: 75,
      remainingDebt: 0,
      paidOriginalAmount: 125,
      paidOriginalCurrency: 'USD',
      paymentExchangeRate: 15000,
      paymentMethod: 'cash',
      paymentDistribution: newDist.distribution,
    });

    const balAfterUpdate = LocalDatabase.getCustomerDualBalance(custId);
    assertClose(balAfterUpdate.usd, 0, 0.01, 'Updated inv1 clears $50 old USD debt');
    assertClose(balAfterUpdate.syp, 300000, 1, 'Updated inv1 leaves 300,000 SYP old debt intact');

    // SQLite row check for paymentMethod & linked customer_payment
    const sqliteAdapter = testSqliteAdapter!;
    const qInv = await sqliteAdapter.query('SELECT paymentMethod, paidAmount FROM invoices WHERE id = ?;', [inv1Id]);
    assert(qInv.values?.[0]?.paymentMethod === 'cash', 'SQLite stores updated paymentMethod on invoice');
    const qPay = await sqliteAdapter.query(
      'SELECT relatedInvoiceId, invoiceNumber, includedInInvoiceCash FROM customer_payments WHERE relatedInvoiceId = ?;',
      [inv1Id]
    );
    assert(
      qPay.values?.length === 1 &&
        Number(qPay.values[0].includedInInvoiceCash) === 1 &&
        qPay.values[0].invoiceNumber === 'INV-SP-1',
      'SQLite persists linked customer_payments fields'
    );

    const reconFinal = LocalDatabase.getCapitalReconciliation();
    assertClose(reconFinal.reconciliationBreakdown.totalDifference, 0, 0.01, 'Final reconciliation difference is $0.00');
    const valFinal = LocalDatabase.getTrueProjectValuation();
    assertClose(valFinal.profitBreakdown.operatingProfitUSD, 15, 0.01, 'Final operating profit remains exact $15');
    assertClose(valFinal.mainResult.cumulativeProfitLossUSD, 85, 0.01, 'Final cumulative P&L remains $85');

    // Finally delete inv1 cleanly and verify full rollback
    await LocalDatabase.deleteInvoiceVerified(inv1Id);
    const balZero = LocalDatabase.getCustomerDualBalance(custId);
    assertClose(balZero.usd, 50, 0.01, 'Deleting inv1 restores customer USD balance to $50');
    assertClose(balZero.syp, 300000, 1, 'Deleting inv1 restores customer SYP balance to 300,000');
    const prodAfterDel = LocalDatabase.getProducts().find((p) => p.id === prodId)!;
    assert(prodAfterDel.totalPiecesInStock === 120, 'Deleting inv1 restores all 120 pieces back to stock');
    const valRollback = LocalDatabase.getTrueProjectValuation();
    assertClose(valRollback.profitBreakdown.operatingProfitUSD, 0, 0.01, 'Deleting inv1 restores operating profit to $0');
    assertClose(valRollback.mainResult.cumulativeProfitLossUSD, 70, 0.01, 'Deleting inv1 restores cumulative P&L to opening $70');
  }

  console.log('\n================================================================');
  console.log('✅ ALL SALES SPLIT PAYMENT & RECONCILIATION TESTS PASSED!');
  console.log('================================================================\n');
}

runSalesSplitPaymentTests().catch((err) => {
  console.error('❌ SALES SPLIT PAYMENT TESTS FAILED:', err);
  process.exit(1);
});
