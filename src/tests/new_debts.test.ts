import { calculateCustomerPaymentAllocation, LocalDatabase } from '../services/db';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    console.error(`❌ FAILED: ${msg}`);
    process.exit(1);
  } else {
    console.log(`✓ PASSED: ${msg}`);
  }
}

console.log('============================================================');
console.log('TESTING NEW ACCOUNTING GAPS: PERSONAL DEBTS, OTHER DEBTS & CUSTOMER MULTI-CURRENCY');
console.log('============================================================\n');

// 1. EXACT CUSTOMER TEST 10:
// Customer owes: $300
// Customer pays: 1,000,000 SYP
// Rate: 13,000
// Expected: 1,000,000 / 13,000 = 76.9231 USD
// Customer balance becomes: USD 223.0769
console.log('--- TEST 10: Customer owes $300, pays 1,000,000 SYP at 13,000 ---');
const test10Alloc = calculateCustomerPaymentAllocation({
  paymentAmount: 1000000,
  paymentCurrency: 'SYP',
  customerBalanceSYP: 0,
  customerBalanceUSD: 300,
  exchangeRate: 13000,
});

assert(test10Alloc.originalPaymentCurrency === 'SYP', 'Original currency is SYP');
assert(test10Alloc.originalPaymentAmount === 1000000, 'Original amount is 1,000,000');
assert(Math.abs(test10Alloc.usdDebtCovered - 76.9231) < 0.001, `USD debt covered is ~76.9231 (got ${test10Alloc.usdDebtCovered})`);
assert(Math.abs(test10Alloc.remainingUSD - 223.0769) < 0.001, `Remaining USD debt is ~223.0769 (got ${test10Alloc.remainingUSD})`);
assert(test10Alloc.remainingSYP === 0, 'Remaining SYP debt is 0');
assert(test10Alloc.creditUSD === 0, 'Credit USD is 0');

// 2. OPPOSITE CUSTOMER TEST 11:
// Customer owes: 500,000 SYP
// Customer pays: $50
// Rate: 13,000
// $50 = 650,000 SYP
// Expected: SYP debt becomes 0, remaining credit: 150,000 SYP
console.log('\n--- TEST 11: Customer owes 500,000 SYP, pays $50 at 13,000 ---');
const test11Alloc = calculateCustomerPaymentAllocation({
  paymentAmount: 50,
  paymentCurrency: 'USD',
  customerBalanceSYP: 500000,
  customerBalanceUSD: 0,
  exchangeRate: 13000,
});

assert(test11Alloc.originalPaymentCurrency === 'USD', 'Original currency is USD');
assert(test11Alloc.originalPaymentAmount === 50, 'Original amount is $50');
assert(test11Alloc.sypDebtCovered === 500000, 'SYP debt covered is 500,000');
assert(test11Alloc.remainingSYP === 0, 'Customer SYP debt becomes 0');
assert(test11Alloc.creditSYP === 150000, `Remaining credit SYP is 150,000 (got ${test11Alloc.creditSYP})`);

// 3. Customer Dual Opening Balance (Requirement 7):
console.log('\n--- TEST 7: Customer Simultaneous Dual Opening Balance ---');
const cust = LocalDatabase.addCustomer({
  name: 'عميل تجريبي ثنائي الرصيد',
  phone: '0912345678',
  shopName: 'محل البركة',
  address: 'دمشق',
  initialDebt: 5000000,
  initialDebtSYP: 5000000,
  initialDebtUSD: 300,
  currency: 'SYP',
});

const dual = LocalDatabase.getCustomerDualBalance(cust.id);
assert(dual.syp === 5000000, `Customer initial SYP debt preserved as 5,000,000 (got ${dual.syp})`);
assert(dual.usd === 300, `Customer initial USD debt preserved as 300 (got ${dual.usd})`);

// Clean up test customer
LocalDatabase.deleteCustomer(cust.id); // Will fail because has active debt!
assert(LocalDatabase.getCustomers().some((c) => c.id === cust.id), 'Active debt prevents accidental deletion');

// Settle customer debts
LocalDatabase.addCustomerPayment({
  customerId: cust.id,
  customerName: cust.name,
  amount: 5000000,
  currency: 'SYP',
  date: new Date().toISOString(),
  paymentMethod: 'cash',
});
LocalDatabase.addCustomerPayment({
  customerId: cust.id,
  customerName: cust.name,
  amount: 300,
  currency: 'USD',
  date: new Date().toISOString(),
  paymentMethod: 'cash',
});
const settledDual = LocalDatabase.getCustomerDualBalance(cust.id);
assert(settledDual.syp === 0, 'Customer SYP debt settled');
assert(settledDual.usd === 0, 'Customer USD debt settled');
const deleteRes = LocalDatabase.deleteCustomer(cust.id);
assert(deleteRes.success, 'Settled customer deleted cleanly');

// 4. Other Debts - Loan from Business Cash (Requirement 3):
console.log('\n--- TEST 3: Loan from Business Cash ---');
// Deposit $1,000 to ensure cashbox has positive balance before loaning
const seedDeposit = LocalDatabase.addCashTransaction({
  type: 'in',
  category: 'capital_deposit',
  title: 'إيداع تجريبي بالصندوق لاختبار الإقراض',
  amount: 1000,
  currency: 'USD',
  date: new Date().toISOString(),
  person: 'صاحب المشروع',
});

const initialCashSummary = LocalDatabase.getCashBoxSummary();
const initialUSD = initialCashSummary.expectedCashUSD;

const friendLoan = LocalDatabase.addOtherDebt({
  personName: 'صديق تجريبي',
  type: 'receivable',
  amount: 300,
  currency: 'USD',
  source: 'business_cash',
  date: new Date().toISOString(),
  status: 'active',
  isBusiness: true,
});

const afterLoanCashSummary = LocalDatabase.getCashBoxSummary();
assert(
  afterLoanCashSummary.expectedCashUSD === initialUSD - 300,
  `Business USD cashbox decreased by $300 (before: ${initialUSD}, after: ${afterLoanCashSummary.expectedCashUSD})`
);

// Verify repayment into business cash
console.log('\n--- TEST 5: Loan Repayment to Business Cash ---');
LocalDatabase.addOtherDebtPayment(friendLoan.id, {
  amount: 300,
  destination: 'business_cash',
  date: new Date().toISOString(),
});

const afterRepayCashSummary = LocalDatabase.getCashBoxSummary();
assert(
  afterRepayCashSummary.expectedCashUSD === initialUSD,
  `Business USD cashbox restored back to initial by $300 repayment (now: ${afterRepayCashSummary.expectedCashUSD})`
);

// Clean up and verify deletion of Other Debt (ديون لنا)
console.log('\n--- TEST 6: Delete Other Debt (ديون لنا) ---');
const debtListBeforeDelete = LocalDatabase.getOtherDebts();
assert(debtListBeforeDelete.some(d => d.id === friendLoan.id), 'Friend loan exists before deletion');

LocalDatabase.deleteOtherDebt(friendLoan.id);
const debtListAfterDelete = LocalDatabase.getOtherDebts();
assert(!debtListAfterDelete.some(d => d.id === friendLoan.id), 'Friend loan is successfully deleted from database');
const paymentsAfterDelete = LocalDatabase.getOtherDebtPayments().filter(p => p.debtId === friendLoan.id);
assert(paymentsAfterDelete.length === 0, 'Linked payments for deleted debt are cleaned up');

LocalDatabase.deleteCashTransaction(seedDeposit.id);

console.log('\n============================================================');
console.log('ALL NEW ACCOUNTING GAP TESTS PASSED 100%! ✓');
console.log('============================================================');

