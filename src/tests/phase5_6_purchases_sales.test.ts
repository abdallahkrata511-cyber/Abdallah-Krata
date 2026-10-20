import {
  LocalDatabase,
  calculateCustomerPaymentAllocation,
  calculateSupplierPaymentAllocation,
} from '../services/db';
import { SqliteService } from '../services/sqlite';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  } else {
    console.log(`✓ [PASS] ${message}`);
  }
}

async function runPhase5And6Tests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING PHASES 5 & 6: PURCHASES, SALES & ALLOCATIONS AUDIT');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  await SqliteService.initInMemoryDatabase();

  // 1. اختبار المحاصصة الدقيقة لسداد الموردين مع الفائض كأرصدة دائنة
  console.log('--- TEST 1: Supplier Multi-Currency Payment Allocation & Credit ---');
  const allocation = calculateSupplierPaymentAllocation({
    totalUSD: 100,
    totalSYP: 750000,
    invoiceExchangeRate: 15000, // 750,000 SYP = $50 USD -> إجمالي الفاتورة المكافئ = $150
    paidSYP: 1050000, // سداد 750,000 ليرة (تغطية كامل الليرة) + 300,000 ليرة فائض (= 20$ بسعر 15,000)
    paidUSD: 100, // سداد 100$ كاملة
  });

  // يجب أن يكون متبقي الدين 0$، والفائض 20$ رصيد دائن للمحل
  assert(allocation.finalRemainingDebtUSD === 0, 'Supplier remaining debt is exactly 0$');
  assert(allocation.finalSupplierCreditUSD === 20, `Supplier excess payment recorded as 20$ credit (got ${allocation.finalSupplierCreditUSD}$)`);

  // 2. إنشاء مورد وفاتورة مشتريات فعلية مع التحقق من الرصيد الدائن
  console.log('\n--- TEST 2: Purchase Invoice Creation with Supplier Overpayment ---');
  const supplier = LocalDatabase.addSupplier({
    name: 'شركة الجزيرة للمواد الغذائية',
    company: 'الجزيرة',
    phone: '0977777777',
    initialDebt: 0,
    currency: 'USD',
  });

  const product = LocalDatabase.addProduct({
    name: 'سكر العطايا 10 كغ',
    unit: 'شوال',
    piecesPerCarton: 1,
    costCurrency: 'USD',
    purchaseCost: 10,
    sellingPrice: 12,
    totalPiecesInStock: 0,
  });

  const purchaseInv = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-PH5-1',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date().toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: product.id,
        productName: product.name,
        unit: 'شوال',
        piecesPerCarton: 1,
        cartons: 10,
        pieces: 0,
        totalPieces: 10,
        costPerCarton: 10,
        currency: 'USD',
        itemTotal: 100,
      },
    ],
    subtotal: 100,
    discount: 0,
    finalTotal: 100,
    paidUSD: 120, // دفع 120$ بزيادة 20$
    paidSYP: 0,
    paidAmount: 120,
    remainingDebt: 0,
    totalUSD: 100,
    totalSYP: 0,
    totalEquivalentUSD: 100,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 120,
    remainingDebtUSD: 0,
    supplierCreditUSD: 20,
  });

  assert(purchaseInv !== undefined, 'Purchase invoice created');
  const suppDual = LocalDatabase.getSupplierDualBalance(supplier.id);
  assert(suppDual.usd === -20, `Supplier net balance is -20$ credit in favor of business (got ${suppDual.usd}$)`);
  assert(suppDual.syp === 0, 'Supplier SYP balance is 0');

  // 3. اختبار محاصصة سداد الزبائن وتوليد CustomerCredit
  console.log('\n--- TEST 3: Customer Payment Allocation & Unapplied Credit Generation ---');
  const customer = LocalDatabase.addCustomer({
    name: 'بقالية الأمل للتدقيق',
    phone: '0988888888',
    shopName: 'بقالية الأمل',
    address: 'ساحة العاصي',
    initialDebt: 0,
    initialDebtUSD: 50, // دين أولي 50$
    initialDebtSYP: 300000, // دين أولي 300,000 ل.س
    currency: 'USD',
  });

  // العميل يسدد 1,500,000 ل.س بسعر صرف 15,000 (المعادل = 100$)
  // الدين المطلوب: 300,000 ل.س + 50$ (= 750,000 ل.س) = 1,050,000 ل.س إجمالي
  // الفائض = 1,500,000 - 1,050,000 = 450,000 ل.س (= 30$)
  const custAllocation = calculateCustomerPaymentAllocation({
    paymentAmount: 1500000,
    paymentCurrency: 'SYP',
    customerBalanceSYP: 300000,
    customerBalanceUSD: 50,
    exchangeRate: 15000,
  });

  assert(custAllocation.remainingSYP === 0, 'SYP debt fully covered (0 remaining)');
  assert(custAllocation.remainingUSD === 0, 'USD debt fully covered (0 remaining)');
  assert(custAllocation.creditSYP === 450000, `Credit in SYP generated: 450,000 (got ${custAllocation.creditSYP})`);
  assert(custAllocation.creditUSD === 30, `Credit in USD generated: $30 (got ${custAllocation.creditUSD})`);

  // تسجيل دفعة فعلية وتوليد رصيد دائن
  const paymentRecord = LocalDatabase.addCustomerPayment({
    customerId: customer.id,
    customerName: customer.name,
    amount: 1500000,
    currency: 'SYP',
    date: new Date().toISOString(),
    paymentMethod: 'cash',
    allocation: custAllocation,
  });

  assert(paymentRecord !== undefined, 'Customer payment recorded');
  const custBalanceAfterPay = LocalDatabase.getCustomerDualBalance(customer.id);
  assert(custBalanceAfterPay.syp === 0, 'Customer remaining SYP balance is 0');
  assert(custBalanceAfterPay.usd === 0, 'Customer remaining USD balance is 0');
  assert(custBalanceAfterPay.creditSYP === 450000, 'Customer creditSYP correctly reflects 450,000');

  // 4. تطبيق الرصيد الدائن تلقائياً عند إنشاء فاتورة مبيعات لاحقة
  console.log('\n--- TEST 4: Automatic Application of Customer Credit on Future Sale ---');
  const saleInvWithCredit = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-PH6-CREDIT',
    customerId: customer.id,
    customerName: customer.name,
    customerShop: customer.shopName,
    date: new Date().toISOString(),
    currency: 'SYP',
    exchangeRate: 15000,
    items: [
      {
        productId: product.id,
        productName: product.name,
        unit: 'شوال',
        priceType: 'carton',
        cartons: 2,
        pieces: 0,
        piecesPerCarton: 1,
        totalPieces: 2,
        unitPrice: 180000,
        itemTotal: 360000,
      },
    ],
    discount: 0,
    subtotal: 360000,
    finalTotal: 360000,
    paidAmount: 0, // لم يدفع نقداً لأن له رصيد دائن سابق 450,000
    remainingDebt: 360000,
  });

  // يجب أن يتم خصم 360,000 من رصيده الدائن، وتصبح الفاتورة مدفوعة بالكامل
  assert(saleInvWithCredit.paidAmount === 360000, 'Invoice paidAmount paid from customer credit (360,000)');
  assert(saleInvWithCredit.remainingDebt === 0, 'Invoice remainingDebt is 0 after credit applied');

  // متبقي رصيد العميل الدائن: 450,000 - 360,000 = 90,000 ل.س
  const custBalanceAfterCreditSale = LocalDatabase.getCustomerDualBalance(customer.id);
  assert(custBalanceAfterCreditSale.creditSYP === 90000, `Customer remaining creditSYP is 90,000 (got ${custBalanceAfterCreditSale.creditSYP})`);

  // 5. حظر حذف العميل أو المورد في حال وجود ذمم نشطة
  console.log('\n--- TEST 5: Active Debt Deletion Protection ---');
  const indebtedCust = LocalDatabase.addCustomer({
    name: 'عميل مدين محمي',
    phone: '0999999999',
    shopName: 'محل مدين',
    address: 'شارع الدين',
    initialDebt: 100000,
    initialDebtSYP: 100000,
    initialDebtUSD: 0,
    currency: 'SYP',
  });

  const deleteAttempt = LocalDatabase.deleteCustomer(indebtedCust.id);
  assert(deleteAttempt.success === false, 'Blocked deleting customer with active debt');
  assert(deleteAttempt.message.includes('لا يمكن حذف العميل'), 'Helpful error message returned');

  // تنظيف
  LocalDatabase.deleteInvoice(saleInvWithCredit.id);
  LocalDatabase.deleteCustomer(customer.id);
  LocalDatabase.deleteCustomer(indebtedCust.id);
  LocalDatabase.deletePurchaseInvoice(purchaseInv.id);
  LocalDatabase.deleteSupplier(supplier.id);
  LocalDatabase.deleteProduct(product.id);
  await LocalDatabase.flush();

  console.log('\n============================================================');
  console.log('🏁 PHASES 5 & 6 AUDIT PASSED 100%! ✓');
  console.log('============================================================\n');
}

runPhase5And6Tests().catch((err) => {
  console.error('Fatal Phases 5 & 6 test error:', err);
  process.exit(1);
});
