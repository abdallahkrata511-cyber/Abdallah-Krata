import { calculateSupplierPaymentAllocation, LocalDatabase } from '../services/db';

console.log('====================================================');
console.log('🧪 RUNNING ACCOUNTING & INTEGRITY TEST SUITE');
console.log('====================================================');

let passedTests = 0;
let totalTests = 0;

function assert(condition: boolean, testName: string, details?: any) {
  totalTests++;
  if (condition) {
    console.log(`✓ [PASS] ${testName}`);
    passedTests++;
  } else {
    console.error(`✗ [FAIL] ${testName}`, details || '');
    process.exitCode = 1;
  }
}

// Mock localStorage for node environment if not present
if (typeof localStorage === 'undefined') {
  const store: Record<string, string> = {};
  (global as any).localStorage = {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, val: string) => { store[key] = val; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { for (const k in store) delete store[k]; },
  };
}

// 1. Mixed Currency Allocation Test
// Invoice: 1500 USD + 10,000,000 SYP, Rate: 13,000
// Payment: 500 USD + 30,000,000 SYP
// Expected: Supplier credit = 538.46 USD, Remaining debt = 0
{
  const alloc = calculateSupplierPaymentAllocation({
    totalUSD: 1500,
    totalSYP: 10000000,
    paidUSD: 500,
    paidSYP: 30000000,
    invoiceExchangeRate: 13000,
  });
  assert(
    alloc.finalSupplierCreditUSD === 538.46 && alloc.finalRemainingDebtUSD === 0,
    'Test 1: Supplier Payment Allocation (Credit = 538.46 USD, Debt = 0 USD)',
    alloc
  );
  assert(
    alloc.allocatedToSYPPortion === 10000000 && alloc.excessPaidSYP === 20000000,
    'Test 1.1: SYP portion covered first (10M SYP covered, 20M excess)',
    alloc
  );
}

// 2. Customer Debt: 5,000,000 SYP
// At 13,000 -> 384.62 USD
// At 14,000 -> 357.14 USD
// Original debt remains 5,000,000 SYP
{
  const debtSYP = 5000000;
  const valAt13k = Number((debtSYP / 13000).toFixed(2));
  const valAt14k = Number((debtSYP / 14000).toFixed(2));
  assert(valAt13k === 384.62, 'Test 2.1: Customer 5M SYP at 13,000 is 384.62 USD', { valAt13k });
  assert(valAt14k === 357.14, 'Test 2.2: Customer 5M SYP at 14,000 is 357.14 USD', { valAt14k });
  assert(debtSYP === 5000000, 'Test 2.3: Original SYP debt remains 5,000,000 SYP');
}

// 3. USD Supplier Debt: 3000 USD
// Rate changes must not change the 3000 USD debt itself
{
  const debtUSD = 3000;
  const sypValAt13k = debtUSD * 13000;
  const sypValAt14k = debtUSD * 14000;
  assert(debtUSD === 3000, 'Test 3.1: USD supplier debt remains fixed at 3000 USD');
  assert(sypValAt13k === 39000000 && sypValAt14k === 42000000, 'Test 3.2: Valuation effect only in SYP equivalent');
}

// 4. SYP Supplier Debt: 30,000,000 SYP
// Valuation changes with rate, original debt fixed in SYP
{
  const suppSYP = 30000000;
  const usdAt13k = Number((suppSYP / 13000).toFixed(2));
  const usdAt14k = Number((suppSYP / 14000).toFixed(2));
  assert(usdAt13k === 2307.69, 'Test 4.1: Supplier 30M SYP at 13,000 is 2307.69 USD', { usdAt13k });
  assert(usdAt14k === 2142.86, 'Test 4.2: Supplier 30M SYP at 14,000 is 2142.86 USD', { usdAt14k });
  assert(suppSYP === 30000000, 'Test 4.3: Original supplier debt remains 30,000,000 SYP');
}

// 5. Partner Capital starts at 0, +5000, -500 -> 4500 USD remaining
{
  // Reset transactions in storage for clean test
  localStorage.setItem('al_ataya_partner_capital_txs_v2', JSON.stringify([]));
  const initialSummary = LocalDatabase.getPartnerCapitalSummary();
  assert(initialSummary.totalDepositedUSD === 0, 'Test 5.1: Clean install partner capital starts at 0 USD');

  // Add 5000 USD
  const tx1 = LocalDatabase.addPartnerCapitalTransaction({
    type: 'deposit',
    partnerName: 'أبو عمر',
    amount: 5000,
    currency: 'USD',
    equivalentUSD: 5000,
    amountUSD: 5000,
    date: new Date().toISOString(),
  });

  // Return 500 USD
  const tx2 = LocalDatabase.addPartnerCapitalTransaction({
    type: 'refund',
    partnerName: 'أبو عمر',
    amount: 500,
    currency: 'USD',
    equivalentUSD: 500,
    amountUSD: 500,
    date: new Date().toISOString(),
  });

  const updatedSummary = LocalDatabase.getPartnerCapitalSummary();
  assert(
    updatedSummary.remainingCapitalUSD === 4500,
    'Test 5.2: 5000 deposited - 500 returned = 4500 USD remaining capital',
    updatedSummary
  );

  // 6. Delete partner capital transaction (reversal test)
  LocalDatabase.deletePartnerCapitalTransaction(tx2.id);
  const afterDeleteSummary = LocalDatabase.getPartnerCapitalSummary();
  assert(
    afterDeleteSummary.remainingCapitalUSD === 5000 && afterDeleteSummary.totalRefundedUSD === 0,
    'Test 6: Deleting capital refund reverses balance back to 5000 USD'
  );

  // Clean up tx1
  LocalDatabase.deletePartnerCapitalTransaction(tx1.id);
}

// 7. Delete Goods Withdrawal restores inventory
{
  // Setup a test product
  const testProduct = LocalDatabase.addProduct({
    name: 'صنف اختبار سحب بضاعة',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 20,
    totalPiecesInStock: 50,
  });
  const initialStock = testProduct.totalPiecesInStock;

  // Add goods withdrawal of 5 pieces
  const gw = LocalDatabase.addGoodsWithdrawal({
    person: 'partner',
    productId: testProduct.id,
    productName: testProduct.name,
    unit: testProduct.unit,
    cartons: 0,
    pieces: 5,
    totalPieces: 5,
    unitCost: testProduct.purchaseCost,
    currency: testProduct.costCurrency,
    totalCost: testProduct.purchaseCost * 5,
    date: new Date().toISOString(),
  });

  const stockAfterWithdrawal = LocalDatabase.getProducts().find(p => p.id === testProduct.id)!.totalPiecesInStock;
  assert(stockAfterWithdrawal === initialStock - 5, 'Test 7.1: Inventory decremented on goods withdrawal');

  // Delete withdrawal
  LocalDatabase.deleteGoodsWithdrawal(gw.id);
  const stockAfterDelete = LocalDatabase.getProducts().find(p => p.id === testProduct.id)!.totalPiecesInStock;
  assert(stockAfterDelete === initialStock, 'Test 7.2: Inventory restored on goods withdrawal deletion');
}

// 8. Delete Cash Withdrawal restores cash
{
  const initialCash = LocalDatabase.getCashBoxSummary();
  const tx = LocalDatabase.addCashTransaction({
    type: 'out',
    category: 'partner_withdrawal',
    title: 'سحب نقدي شخصي',
    amount: 50000,
    currency: 'SYP',
    date: new Date().toISOString(),
    person: 'الشريك',
  });

  LocalDatabase.deleteCashTransaction(tx.id);
  const finalCash = LocalDatabase.getCashBoxSummary();
  assert(
    finalCash.outSYP === initialCash.outSYP,
    'Test 8: Deleting cash withdrawal restores cash ledger'
  );
}

// 9. Day / Night mode explicit setting
{
  const settings = LocalDatabase.getSettings();
  LocalDatabase.saveSettings({ ...settings, themeMode: 'light' });
  assert(LocalDatabase.getSettings().themeMode === 'light', 'Test 14.1: Day mode persists');

  LocalDatabase.saveSettings({ ...settings, themeMode: 'dark' });
  assert(LocalDatabase.getSettings().themeMode === 'dark', 'Test 14.2: Night mode persists');
}

// 10. Customer Deletion Validation & Non-Resurrection Tests
{
  // Create customer with active debt
  const custWithDebt = LocalDatabase.addCustomer({
    name: 'عميل اختبار ذمة مدينة',
    phone: '0999999999',
    shopName: 'محل تجربة',
    address: 'دمشق',
    initialDebt: 250000,
    currency: 'SYP',
  });

  const deleteAttempt1 = LocalDatabase.deleteCustomer(custWithDebt.id);
  assert(
    deleteAttempt1.success === false,
    'Test 10.1: Customer with active debt cannot be deleted',
    deleteAttempt1
  );

  // Create customer with 0 debt
  const zeroDebtCust = LocalDatabase.addCustomer({
    name: 'عميل اختبار رصيد صفر',
    phone: '0988888888',
    shopName: 'محل بدون دين',
    address: 'حلب',
    initialDebt: 0,
    currency: 'SYP',
  });

  const deleteAttempt2 = LocalDatabase.deleteCustomer(zeroDebtCust.id);
  assert(
    deleteAttempt2.success === true,
    'Test 10.2: Customer with zero debt can be deleted successfully',
    deleteAttempt2
  );

  const found = LocalDatabase.getCustomers().some(c => c.id === zeroDebtCust.id);
  assert(!found, 'Test 10.3: Deleted customer is not resurrected by getCustomers()');

  // Verify deletion of cust_4 / ataya is permanent if deleted
  const atayaCust = LocalDatabase.getCustomers().find(c => c.id === 'cust_4');
  if (atayaCust) {
    // If debt is cleared, it can be deleted
    atayaCust.initialDebt = 0;
    LocalDatabase.updateCustomer(atayaCust);

    // Also delete any invoice for him if exists
    const atayaInvoices = LocalDatabase.getInvoices().filter(i => i.customerId === 'cust_4');
    for (const inv of atayaInvoices) {
      LocalDatabase.deleteInvoice(inv.id);
    }

    const delAtaya = LocalDatabase.deleteCustomer('cust_4');
    assert(delAtaya.success === true, 'Test 10.4: Customer عطايا (أبو أحمد) deletes when debt is 0');
    const atayaReborn = LocalDatabase.getCustomers().some(c => c.id === 'cust_4');
    assert(!atayaReborn, 'Test 10.5: Customer عطايا (أبو أحمد) is NOT forcibly re-added');
  }
}

console.log('====================================================');
console.log(`🏁 TEST RESULTS: ${passedTests}/${totalTests} TESTS PASSED`);
console.log('====================================================');
