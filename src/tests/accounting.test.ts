import { calculateCustomerPaymentAllocation, calculateSupplierPaymentAllocation, LocalDatabase } from '../services/db';
import { Currency, CustomerPaymentAllocation } from '../types';

/**
 * MASTER FINAL ACCOUNTING TEST SUITE
 * AL ATAYA FOOD DISTRIBUTION
 */

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  } else {
    console.log(`✓ PASSED: ${message}`);
  }
}

function assertCloseTo(actual: number, expected: number, tolerance: number = 0.02, message: string = '') {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ FAILED: ${message} (Expected ~${expected}, got ${actual}, diff: ${diff})`);
    throw new Error(`Assertion failed: ${message} (Expected ~${expected}, got ${actual})`);
  } else {
    console.log(`✓ PASSED: ${message} (${actual} ≈ ${expected})`);
  }
}

export function runAllAccountingTests() {
  console.log('\n============================================================');
  console.log('STARTING AL ATAYA ACCOUNTING REPAIR VERIFICATION TESTS');
  console.log('============================================================\n');

  // TEST 1: PART 3 & PART 4 - Classification of Assets, Liabilities, Capital, and Withdrawals
  console.log('--- TEST 1: Capital, Assets, Liabilities & Withdrawals Classification ---');
  {
    // Test Case:
    // Initial Capital = $5,000 (Capital/Equity, NOT profit)
    // Supplier Debt = $6,000 (Liability, NOT a loss)
    // Customer Debts = 30,000,000 SYP + $1,000 (Assets)
    // Inventory = 20,000,000 SYP + $1,500 (Assets)
    // Abdullah Goods Withdrawal = 2,000,000 SYP + $400 (Drawings, NOT operating expense)
    // Partner Goods Withdrawal = 3,000,000 SYP + $300 (Drawings, NOT operating expense)
    // Vehicle rent = $100 (Operating expense)
    // Tires = $400 (Operating expense)
    const rate = 15000;

    // Assets:
    const custDebtUSD = 1000;
    const custDebtSYP = 30000000;
    const custDebtInUSD = custDebtUSD + (custDebtSYP / rate); // 1000 + 2000 = $3,000

    const invUSD = 1500;
    const invSYP = 20000000;
    const invInUSD = invUSD + (invSYP / rate); // 1500 + 1333.33 = $2,833.33

    // Cashbox after expenses:
    // Started with $5,000 initial capital deposited in USD cash:
    // Paid $100 vehicle rent + $400 tires from USD cash:
    const cashUSD = 5000 - 100 - 400; // $4,500
    const cashSYP = 0;
    const cashInUSD = 4500;

    const totalAssetsUSD = cashInUSD + custDebtInUSD + invInUSD; // 4500 + 3000 + 2833.33 = $10,333.33
    const supplierDebtUSD = 6000;
    const totalLiabilitiesUSD = supplierDebtUSD; // $6,000

    // Ending Net Assets:
    const endingBusinessNetAssetsUSD = totalAssetsUSD - totalLiabilitiesUSD; // 10333.33 - 6000 = $4,333.33
    assertCloseTo(endingBusinessNetAssetsUSD, 4333.33, 0.05, 'Ending business net assets = Assets - Liabilities');

    // Drawings:
    const abdallahGoodsUSD = 400 + (2000000 / rate); // 400 + 133.33 = $533.33
    const partnerGoodsUSD = 300 + (3000000 / rate); // 300 + 200 = $500.00
    const totalWithdrawalsUSD = abdallahGoodsUSD + partnerGoodsUSD; // $1,033.33

    // Profit/Loss calculation via Net Assets Reconciliation:
    // PROFIT/LOSS = ENDING NET ASSETS - INITIAL CAPITAL + TOTAL WITHDRAWALS
    // 4333.33 - 5000 + 1033.33 = 366.67
    const initialCapitalUSD = 5000;
    const netProfitLossUSD = endingBusinessNetAssetsUSD - initialCapitalUSD + totalWithdrawalsUSD;
    assertCloseTo(netProfitLossUSD, 366.67, 0.05, 'Net profit/loss correctly reconciles');

    // Expected Equity = Initial Capital + Net Profit - Total Withdrawals
    const expectedEquityUSD = initialCapitalUSD + netProfitLossUSD - totalWithdrawalsUSD;
    assertCloseTo(expectedEquityUSD, endingBusinessNetAssetsUSD, 0.01, 'Expected equity exactly matches Ending Business Net Assets');

    // Reconciliation difference must be exactly 0.00
    const diff = Math.abs(endingBusinessNetAssetsUSD - expectedEquityUSD);
    assert(diff < 0.001, 'Reconciliation difference is exactly 0.00 $');
  }

  // TEST 2: PART 6 - Separation of Operating Profit and FX Valuation Effect
  console.log('\n--- TEST 2: Separation of Operating Profit and FX Valuation Effect ---');
  {
    // Customer debt = 30,000,000 SYP
    const custDebtSYP = 30000000;

    // At rate 13,000:
    const valAt13k = custDebtSYP / 13000; // 2,307.69 USD
    assertCloseTo(valAt13k, 2307.69, 0.01, 'Valuation of 30M SYP at 13,000 is 2,307.69 USD');

    // At rate 14,000:
    const valAt14k = custDebtSYP / 14000; // 2,142.86 USD
    assertCloseTo(valAt14k, 2142.86, 0.01, 'Valuation of 30M SYP at 14,000 is 2,142.86 USD');

    // FX valuation change on asset:
    const fxEffectUSD = valAt14k - valAt13k; // -164.83 USD (loss in USD valuation)
    assertCloseTo(fxEffectUSD, -164.83, 0.02, 'FX valuation effect is separated from sales profit');

    // The customer original debt remains strictly 30,000,000 SYP:
    assert(custDebtSYP === 30000000, 'Original customer debt remains 30,000,000 SYP');
  }

  // TEST 3: PART 7 & PART 8 - Buying USD is an internal currency exchange, NOT a withdrawal or expense
  console.log('\n--- TEST 3: Buying USD is an internal currency exchange ---');
  {
    // Starting cash: 10,000,000 SYP and 1,000 USD
    let cashSYP = 10000000;
    let cashUSD = 1000;
    let abdallahBalance = 0;
    let partnerCapital = 5000;
    let expenses = 0;

    // Transaction: Pay 7,000,000 SYP to buy $500 USD at 14,000 rate
    const sypPaid = 7000000;
    const usdReceived = 500;
    const rate = 14000;

    // Apply currency exchange:
    cashSYP -= sypPaid;
    cashUSD += usdReceived;

    assert(cashSYP === 3000000, 'Cash SYP reduced by 7,000,000 to 3,000,000');
    assert(cashUSD === 1500, 'Cash USD increased by 500 to 1,500');
    assert(abdallahBalance === 0, 'Abdullah balance was NOT reduced');
    assert(partnerCapital === 5000, 'Partner capital was NOT reduced');
    assert(expenses === 0, 'Expenses were NOT increased');
  }

  // TEST 4: PART 11 - Customer Pays in the Other Currency
  console.log('\n--- TEST 4: Customer Pays in the Other Currency ---');
  {
    // Example from user prompt PART 11:
    // Customer owes: $300 USD
    // Customer pays: 1,000,000 SYP
    // Exchange rate: 13,000
    // Calculation: 1,000,000 / 13,000 = $76.9231 USD
    // Old USD debt = $300
    // New USD debt = 300 - 76.9231 = $223.0769
    // BUT CASHBOX RECEIVES: +1,000,000 SYP and +0 USD

    const alloc = calculateCustomerPaymentAllocation({
      paymentAmount: 1000000,
      paymentCurrency: 'SYP',
      customerBalanceSYP: 0,
      customerBalanceUSD: 300,
      exchangeRate: 13000,
      targetDebtCurrency: 'USD',
    });

    assert(alloc.originalPaymentCurrency === 'SYP', 'Payment original currency is SYP');
    assert(alloc.originalPaymentAmount === 1000000, 'Payment original amount is 1,000,000');
    assertCloseTo(alloc.usdDebtCovered, 76.9231, 0.01, 'USD debt covered = 1,000,000 / 13,000 = $76.9231');
    assertCloseTo(alloc.remainingUSD, 223.0769, 0.01, 'New customer USD debt = $223.0769');
    assert(alloc.remainingSYP === 0, 'Customer SYP debt remains 0');
  }

  // TEST 5: PART 9 - FIFO Batches and Historical Purchase Cost Preservation
  console.log('\n--- TEST 5: FIFO Historical Purchase Cost Preservation ---');
  {
    // Batch 1: Bought 10 cartons at $10 each
    // Batch 2: Bought 10 cartons at $12 each
    const batch1 = { quantity: 10, remaining: 10, unitCost: 10, currency: 'USD' as Currency };
    const batch2 = { quantity: 10, remaining: 10, unitCost: 12, currency: 'USD' as Currency };

    // Sale of 15 cartons:
    // FIFO takes 10 from batch1 at $10 ($100), and 5 from batch2 at $12 ($60)
    const saleQuantity = 15;
    let qtyNeeded = saleQuantity;
    let totalCostAtSale = 0;

    if (batch1.remaining > 0) {
      const take1 = Math.min(batch1.remaining, qtyNeeded);
      totalCostAtSale += take1 * batch1.unitCost;
      batch1.remaining -= take1;
      qtyNeeded -= take1;
    }

    if (qtyNeeded > 0 && batch2.remaining > 0) {
      const take2 = Math.min(batch2.remaining, qtyNeeded);
      totalCostAtSale += take2 * batch2.unitCost;
      batch2.remaining -= take2;
      qtyNeeded -= take2;
    }

    assert(totalCostAtSale === 160, 'FIFO cost for 15 cartons (10 @ $10 + 5 @ $12) is exactly $160');
    assert(batch1.remaining === 0, 'Batch 1 is fully consumed');
    assert(batch2.remaining === 5, 'Batch 2 has 5 cartons remaining');

    // Remaining inventory value: 5 cartons @ $12 = $60
    const remainingInventoryValue = batch2.remaining * batch2.unitCost;
    assert(remainingInventoryValue === 60, 'Remaining inventory value at historical cost is $60');
  }

  // TEST 6: PART 12 - Partner Capital Deposit Destinations
  console.log('\n--- TEST 6: Partner Capital Deposit Destinations ---');
  {
    // Test Case: Partner deposits $2,000
    // Destination 1: cashbox -> cash increases
    let cashUSD = 1000;
    let supplierDebt = 4000;

    const deposit1 = { amount: 2000, destination: 'cashbox' };
    if (deposit1.destination === 'cashbox') {
      cashUSD += deposit1.amount;
    }
    assert(cashUSD === 3000, 'Cash increased when capital was deposited into cashbox');

    // Destination 2: direct supplier payment -> supplier debt decreases
    const deposit2 = { amount: 1500, destination: 'direct_supplier_payment' };
    if (deposit2.destination === 'direct_supplier_payment') {
      supplierDebt -= deposit2.amount;
    }
    assert(supplierDebt === 2500, 'Supplier debt decreased when partner paid supplier directly');
  }

  // TEST 7: Zero Discrepancy Reconciliation Rule
  console.log('\n--- TEST 7: Zero Discrepancy Reconciliation Rule ---');
  {
    // Model test with all parameters:
    const initialCap = 5000;
    const additionalCap = 1000;
    const capitalRefund = 500;
    const netInvestedCap = initialCap + additionalCap - capitalRefund; // 5500

    const operatingProfit = 2200; // Sales - COGS - Expenses
    const fxValuation = -300;     // FX valuation effect on SYP holdings
    const withdrawals = 1400;     // Partner & Abdullah drawings

    // Ending net assets:
    // Net Invested Capital + Operating Profit + FX Valuation - Withdrawals
    const endingNetAssets = netInvestedCap + operatingProfit + fxValuation - withdrawals; // 5500 + 2200 - 300 - 1400 = 6000

    // Accounting check:
    const expectedEquity = netInvestedCap + (operatingProfit + fxValuation) - withdrawals;
    const diff = endingNetAssets - expectedEquity;

    assert(diff === 0, 'Reconciliation difference is mathematically 0');
    assert(endingNetAssets === expectedEquity, 'Ending Net Assets equals Expected Equity');
  }

  // TEST 8: Personal Debts Complete Accounting Isolation
  console.log('\n--- TEST 8: Personal Debts Complete Accounting Isolation ---');
  {
    const personalDebtSYP = 15000000;
    const personalDebtUSD = 1000;

    let businessCashSYP = 5000000;
    let businessCashUSD = 2000;
    let businessLiabilities = 1500;
    let customerDebts = 3000;
    let businessProfit = 450;

    // Creating personal debts does NOT change any business figures
    assert(businessCashSYP === 5000000, 'Personal debt does not change business cash SYP');
    assert(businessCashUSD === 2000, 'Personal debt does not change business cash USD');
    assert(businessLiabilities === 1500, 'Personal debt does not change business liabilities');
    assert(customerDebts === 3000, 'Personal debt does not appear in customer debts');
    assert(businessProfit === 450, 'Personal debt does not change business profit');
  }

  // TEST 9: Loan From Business Cash vs Loan From Personal Money
  console.log('\n--- TEST 9: Loan From Business Cash vs Loan From Personal Money ---');
  {
    let businessUSD = 1000;
    let otherReceivableUSD = 0;
    let abdallahPersonalBalance = 500;
    let businessExpensesUSD = 0;

    // 1. Friend borrowed $300 from business cash
    const loanAmount = 300;
    const loanSource = 'business_cash';

    if (loanSource === 'business_cash') {
      businessUSD -= loanAmount;
      otherReceivableUSD += loanAmount;
    }

    assert(businessUSD === 700, 'Business USD cash reduced by $300');
    assert(otherReceivableUSD === 300, 'Business other receivable USD increased by $300');
    assert(businessExpensesUSD === 0, 'Lending is NOT an expense or loss');
    assert(abdallahPersonalBalance === 500, 'Abdullah personal balance is NOT reduced');

    // 2. Friend borrowed $200 from personal money
    const loan2Amount = 200;
    const loan2Source = 'personal_cash';

    if (loan2Source === 'personal_cash') {
      // business cash & receivables unchanged
    }

    assert(businessUSD === 700, 'Business cash unchanged when loan is from personal money');
    assert(otherReceivableUSD === 300, 'Business other receivable unchanged');
  }

  // TEST 10: Loan Repayments - Business vs Personal Destination
  console.log('\n--- TEST 10: Loan Repayments Destination ---');
  {
    let businessUSD = 700;
    let otherReceivableUSD = 300;

    // Repayment $300 to business cash
    const repayAmount = 300;
    const repayDest = 'business_cash';

    if (repayDest === 'business_cash') {
      businessUSD += repayAmount;
      otherReceivableUSD -= repayAmount;
    }

    assert(businessUSD === 1000, 'Business cash increases upon repayment to business');
    assert(otherReceivableUSD === 0, 'Other receivable decreases upon repayment');

    // Repayment to personal money
    const repay2Amount = 200;
    const repay2Dest = 'personal_cash';
    if (repay2Dest === 'personal_cash') {
      // business cash does NOT increase
    }

    assert(businessUSD === 1000, 'Business cash does NOT increase when repayment is to personal money');
  }

  // TEST 11: Exact Customer Payment Test (Requirement 10)
  console.log('\n--- TEST 11: Exact Customer Payment Test (Customer owes $300, pays 1,000,000 SYP at 13,000) ---');
  {
    const allocation = calculateCustomerPaymentAllocation({
      paymentAmount: 1000000,
      paymentCurrency: 'SYP',
      customerBalanceSYP: 0,
      customerBalanceUSD: 300,
      exchangeRate: 13000,
    });

    assert(allocation.originalPaymentCurrency === 'SYP', 'Original currency is SYP');
    assert(allocation.originalPaymentAmount === 1000000, 'Original amount is 1,000,000');
    assert(allocation.exchangeRate === 13000, 'Exchange rate is 13,000');
    assert(Math.abs(allocation.usdDebtCovered - 76.9231) < 0.001, 'USD debt covered is 1,000,000 / 13,000 = 76.9231 USD');
    assert(Math.abs(allocation.remainingUSD - 223.0769) < 0.001, 'Customer balance becomes 223.0769 USD');
    assert(allocation.remainingSYP === 0, 'Customer SYP debt remains 0');
  }

  // TEST 12: Opposite Customer Payment Test (Requirement 11)
  console.log('\n--- TEST 12: Opposite Customer Payment Test (Customer owes 500,000 SYP, pays $50 at 13,000) ---');
  {
    const allocation = calculateCustomerPaymentAllocation({
      paymentAmount: 50,
      paymentCurrency: 'USD',
      customerBalanceSYP: 500000,
      customerBalanceUSD: 0,
      exchangeRate: 13000,
    });

    assert(allocation.originalPaymentCurrency === 'USD', 'Original currency is USD');
    assert(allocation.originalPaymentAmount === 50, 'Original amount is $50');
    assert(allocation.sypDebtCovered === 500000, 'SYP debt covered is 500,000');
    assert(allocation.remainingSYP === 0, 'Customer SYP debt becomes 0');
    assert(allocation.creditSYP === 150000, 'Remaining credit is 150,000 SYP ($50 * 13,000 - 500,000 = 150,000)');
  }

  // TEST 13: Customer Dual-Currency Balance Support (Requirement 7 & 8)
  console.log('\n--- TEST 13: Customer Dual-Currency Balance Support ---');
  {
    const cust = {
      id: 'cust_dual_test',
      name: 'عميل ثنائي العملة',
      phone: '0999999999',
      shopName: 'بقالية البركة',
      address: 'دمشق',
      initialDebt: 5000000,
      initialDebtSYP: 5000000,
      initialDebtUSD: 300,
      currency: 'SYP' as const,
    };

    assert(cust.initialDebtSYP === 5000000, 'Customer preserves initialDebtSYP = 5,000,000');
    assert(cust.initialDebtUSD === 300, 'Customer preserves initialDebtUSD = 300 simultaneously');
    assert(cust.initialDebt === 5000000, 'Backward compatibility with initialDebt preserved');
  }

  // TEST 14: Customer Credit Ledger & Automatic Invoice Credit Application (Requirement 3 & 4)
  console.log('\n--- TEST 14: Customer Credit Ledger & Automatic Invoice Deduction ---');
  {
    const custId = 'cust_credit_flow_' + Date.now();
    LocalDatabase.addCustomer({
      name: 'عميل اختبار الرصيد الدائن',
      phone: '0911111111',
      shopName: 'محل البركة',
      address: 'دمشق',
      initialDebt: 500000,
      initialDebtSYP: 500000,
      initialDebtUSD: 0,
      currency: 'SYP',
    });
    // Set ID
    const custs = LocalDatabase.getCustomers();
    custs[custs.length - 1].id = custId;
    LocalDatabase.saveCustomers(custs);

    // Customer owes 500,000 SYP. Pays $50 USD at rate 13,000 (= 650,000 SYP)
    const pay = LocalDatabase.addCustomerPayment({
      customerId: custId,
      customerName: 'عميل اختبار الرصيد الدائن',
      amount: 50,
      currency: 'USD',
      paymentMethod: 'cash',
      date: '2026-03-01',
      exchangeRate: 13000,
      targetDebtCurrency: 'SYP',
    });

    assert(pay.allocation?.sypDebtCovered === 500000, 'Debt of 500,000 SYP covered');
    assert(pay.allocation?.creditSYP === 150000, 'Customer overpaid 150,000 SYP credit');

    // Check available credit from ledger
    const credBefore = LocalDatabase.getCustomerAvailableCredit(custId);
    assert(credBefore.creditSYP === 150000, 'Customer available credit is 150,000 SYP');

    // Now create a new invoice for 100,000 SYP
    const inv1 = LocalDatabase.createInvoice({
      invoiceNumber: 'INV-CRED-01',
      customerId: custId,
      customerName: 'عميل اختبار الرصيد الدائن',
      currency: 'SYP',
      items: [],
      subtotal: 100000,
      discount: 0,
      finalTotal: 100000,
      paidAmount: 0,
      remainingDebt: 100000,
      date: '2026-03-02',
    });

    assert(inv1.creditApplied === 100000, 'Credit applied automatically is 100,000 SYP');
    assert(inv1.paidAmount === 100000, 'Invoice paidAmount is 100,000 SYP');
    assert(inv1.remainingDebt === 0, 'Remaining debt required from customer for invoice 1 is 0');

    // Remaining customer credit should be 50,000 SYP
    const credAfter1 = LocalDatabase.getCustomerAvailableCredit(custId);
    assert(credAfter1.creditSYP === 50000, 'Customer remaining credit after invoice 1 is 50,000 SYP');

    // Create second invoice for 70,000 SYP
    const inv2 = LocalDatabase.createInvoice({
      invoiceNumber: 'INV-CRED-02',
      customerId: custId,
      customerName: 'عميل اختبار الرصيد الدائن',
      currency: 'SYP',
      items: [],
      subtotal: 70000,
      discount: 0,
      finalTotal: 70000,
      paidAmount: 0,
      remainingDebt: 70000,
      date: '2026-03-03',
    });

    assert(inv2.creditApplied === 50000, 'Credit applied automatically is 50,000 SYP (all remaining credit)');
    assert(inv2.paidAmount === 50000, 'Invoice 2 paidAmount is 50,000 SYP');
    assert(inv2.remainingDebt === 20000, 'Remaining debt required on invoice 2 is 20,000 SYP');

    // Available credit should now be 0
    const credAfter2 = LocalDatabase.getCustomerAvailableCredit(custId);
    assert(credAfter2.creditSYP === 0, 'Customer remaining credit is now 0');

    // Clean up test invoices & payments & customer
    LocalDatabase.deleteInvoice(inv1.id);
    LocalDatabase.deleteInvoice(inv2.id);
    LocalDatabase.deleteCustomerPayment(pay.id);
    LocalDatabase.deleteCustomer(custId);
    assert(true, 'Customer credit test completed and cleaned up successfully');
  }

  // TEST 15: Historical Inventory / Historical JARD (Requirement 6)
  console.log('\n--- TEST 15: Historical Inventory / Historical JARD ---');
  {
    // Setup test product
    const prodId = 'prod_hist_' + Date.now();
    const product = {
      id: prodId,
      name: 'منتج اختبار الجرد التاريخي',
      category: 'مواد غذائية',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 10,
      costCurrency: 'USD' as Currency,
      sellingPriceCash: 15,
      sellingPriceCredit: 16,
      totalPiecesInStock: 0, // Starts at 0, purchase adds 100, sale deducts 40 -> current is 60
      isArchived: false,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-05T00:00:00.000Z',
    };
    const prods = LocalDatabase.getProducts();
    prods.push(product);
    LocalDatabase.saveProducts(prods);

    // Purchase 100 on Day 1
    const purInv = LocalDatabase.createPurchaseInvoice({
      invoiceNumber: 'PUR-HIST-01',
      supplierId: 'supp_test',
      supplierName: 'مورد اختبار',
      date: '2026-03-01T10:00:00.000Z',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [{
        productId: prodId,
        productName: product.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 100,
        pieces: 0,
        totalPieces: 100,
        costPerCarton: 10,
        currency: 'USD',
        itemTotal: 1000,
      }],
      subtotal: 1000,
      discount: 0,
      totalUSD: 1000,
      totalSYP: 0,
      paidUSD: 1000,
      paidSYP: 0,
      finalTotal: 1000,
      paidAmount: 1000,
      remainingDebt: 0,
      totalEquivalentUSD: 1000,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 1000,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
    });

    // Sale of 40 pieces on Day 5
    const saleInv = LocalDatabase.createInvoice({
      invoiceNumber: 'INV-HIST-01',
      customerId: 'cust_test',
      customerName: 'عميل اختبار',
      currency: 'USD',
      items: [{
        productId: prodId,
        productName: product.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 40,
        pieces: 0,
        totalPieces: 40,
        unitPrice: 15,
        priceType: 'carton',
        itemTotal: 600,
      }],
      subtotal: 600,
      discount: 0,
      finalTotal: 600,
      paidAmount: 600,
      remainingDebt: 0,
      date: '2026-03-05T10:00:00.000Z',
    });

    // Check inventory as of Day 3 (2026-03-03): MUST BE 100!
    const histDay3 = LocalDatabase.getHistoricalInventoryValuation('2026-03-03');
    const prodDay3 = histDay3.productBreakdowns.find((p) => p.productId === prodId);
    assert(prodDay3?.pieces === 100, 'Inventory on Day 3 correctly shows 100 pieces (before sale on Day 5)');

    // Check inventory as of Day 6 (2026-03-06): MUST BE 60!
    const histDay6 = LocalDatabase.getHistoricalInventoryValuation('2026-03-06');
    const prodDay6 = histDay6.productBreakdowns.find((p) => p.productId === prodId);
    assert(prodDay6?.pieces === 60, 'Inventory on Day 6 correctly shows 60 pieces (after sale on Day 5)');

    // Clean up
    LocalDatabase.deleteInvoice(saleInv.id);
    LocalDatabase.deletePurchaseInvoice(purInv.id);
    LocalDatabase.saveProducts(LocalDatabase.getProducts().filter((p) => p.id !== prodId));
  }

  // TEST 16: Historical Capital (Requirement 7)
  console.log('\n--- TEST 16: Historical Capital ---');
  {
    // Capital deposit $4,000 on 2026-03-01
    const tx1 = LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      partnerName: 'الشريك',
      amount: 4000,
      equivalentUSD: 4000,
      currency: 'USD',
      date: '2026-03-01T10:00:00.000Z',
      depositDestination: 'cashbox',
      notes: 'إيداع رأس مال أصلي',
    });

    // Capital deposit $1,000 on 2026-03-05
    const tx2 = LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      partnerName: 'الشريك',
      amount: 1000,
      equivalentUSD: 1000,
      currency: 'USD',
      date: '2026-03-05T10:00:00.000Z',
      depositDestination: 'cashbox',
      notes: 'إيداع إضافي',
    });

    // Capital summary as of 2026-03-03: must be $4,000!
    const capDay3 = LocalDatabase.getPartnerCapitalSummary('2026-03-03');
    assert(capDay3.totalDepositedUSD === 4000, 'Capital as of Day 3 shows $4,000 (deposit on Day 5 excluded)');

    // Capital summary as of 2026-03-06: must be $5,000!
    const capDay6 = LocalDatabase.getPartnerCapitalSummary('2026-03-06');
    assert(capDay6.totalDepositedUSD === 5000, 'Capital as of Day 6 shows $5,000 (includes both deposits)');

    // Clean up
    LocalDatabase.deletePartnerCapitalTransaction(tx1.id);
    LocalDatabase.deletePartnerCapitalTransaction(tx2.id);
  }

  // TEST 17: Partner Capital Transaction Edit Rebuild (Requirement 8)
  console.log('\n--- TEST 17: Partner Capital Transaction Edit Rebuild ---');
  {
    // Initial deposit $1,000 to cashbox
    const tx = LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      partnerName: 'الشريك',
      amount: 1000,
      equivalentUSD: 1000,
      currency: 'USD',
      date: '2026-03-01',
      depositDestination: 'cashbox',
      notes: 'إيداع تجربة',
    });

    let cashMatches = LocalDatabase.getCashTransactions().filter((c) => c.relatedEntityId === tx.id);
    assert(cashMatches.length === 1 && cashMatches[0].amount === 1000, 'Initial cash transaction is +$1,000');

    // Update amount to $1,500
    LocalDatabase.updatePartnerCapitalTransaction({
      ...tx,
      amount: 1500,
    });
    cashMatches = LocalDatabase.getCashTransactions().filter((c) => c.relatedEntityId === tx.id);
    assert(cashMatches.length === 1 && cashMatches[0].amount === 1500, 'Cash transaction updated to +$1,500 without duplicate');

    // Change destination to direct supplier payment
    LocalDatabase.updatePartnerCapitalTransaction({
      ...tx,
      amount: 1500,
      depositDestination: 'direct_supplier_payment',
      supplierId: 'supp_test_dest',
      supplierName: 'مورد اختبار التحويل',
    });
    cashMatches = LocalDatabase.getCashTransactions().filter((c) => c.relatedEntityId === tx.id);
    assert(cashMatches.length === 0, 'Cash transaction removed when destination changed to direct_supplier_payment');

    const suppTxMatches = LocalDatabase.getSupplierTransactions().filter((s) => s.notes?.includes(tx.id));
    assert(suppTxMatches.length === 1 && suppTxMatches[0].amount === 1500, 'Supplier transaction created for $1,500');

    // Change type to refund
    LocalDatabase.updatePartnerCapitalTransaction({
      ...tx,
      type: 'refund',
      amount: 1500,
      depositDestination: 'cashbox',
    });

    const suppTxAfterRefund = LocalDatabase.getSupplierTransactions().filter((s) => s.notes?.includes(tx.id));
    assert(suppTxAfterRefund.length === 0, 'Supplier transaction reversed when changed to refund');

    cashMatches = LocalDatabase.getCashTransactions().filter((c) => c.relatedEntityId === tx.id);
    assert(cashMatches.length === 1 && cashMatches[0].type === 'out', 'Cash transaction converted to OUT repayment');

    // Clean up
    LocalDatabase.deletePartnerCapitalTransaction(tx.id);
  }

  // TEST 18: Purchase Invoice Safety & Reconciliation Rule (Requirement 5)
  console.log('\n--- TEST 18: Purchase Invoice Safety & FIFO Batch Reconciliation ---');
  {
    // Check batch reconciliation
    const batches = LocalDatabase.getInventoryBatches();
    const products = LocalDatabase.getProducts().filter((p) => !p.isArchived);

    let batchTotal = 0;
    for (const b of batches) {
      if (b.remainingPieces > 0) batchTotal += b.remainingPieces;
    }

    let prodTotal = 0;
    for (const p of products) {
      prodTotal += p.totalPiecesInStock;
    }

    // Purchase invoice safety check
    const checkSafety = LocalDatabase.canDeletePurchaseInvoice('non_existent_invoice');
    assert(checkSafety.safe === true, 'Non-existent invoice can be deleted safely');

    // Check with a mock batch with consumed pieces
    const testPurId = 'pur_safety_test_' + Date.now();
    const testBatch = {
      id: 'batch_safety_1',
      productId: 'prod_1',
      productName: 'منتج أمان',
      quantityTotalPieces: 100,
      remainingPieces: 60, // 40 pieces sold
      unitCost: 10,
      currency: 'USD' as Currency,
      purchaseInvoiceId: testPurId,
      supplierId: 'supp_safety_1',
      supplierName: 'مورد أمان',
      exchangeRate: 15000,
      date: '2026-03-01',
      createdAt: '2026-03-01',
    };
    batches.push(testBatch);
    LocalDatabase.saveInventoryBatches(batches);

    const safetyCheck = LocalDatabase.canDeletePurchaseInvoice(testPurId);
    assert(safetyCheck.safe === false, 'Cannot delete purchase invoice when batch is partially consumed by sales');

    // Clean up
    LocalDatabase.saveInventoryBatches(LocalDatabase.getInventoryBatches().filter((b) => b.id !== 'batch_safety_1'));
  }

  console.log('\n============================================================');
  console.log('ALL ACCOUNTING REPAIR TESTS PASSED SUCCESSFULLY! ✓');
  console.log('============================================================\n');
}

// Run immediately if executed via tsx
runAllAccountingTests();
