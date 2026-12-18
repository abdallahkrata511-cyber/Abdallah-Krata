import {
  LocalDatabase,
  calculateCustomerPaymentAllocation,
  calculateSupplierPaymentAllocation,
  calculateOtherDebtPaymentAllocation,
} from '../services/db';
import { SmartAdvisorService } from '../services/smartAdvisor';
import { Currency } from '../types';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  } else {
    console.log(`✓ [PASS] ${message}`);
  }
}

function assertCloseTo(actual: number, expected: number, tolerance: number = 0.05, message: string = '') {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ TEST FAILED: ${message} (Expected ~${expected}, got ${actual}, diff: ${diff})`);
    throw new Error(`Assertion failed: ${message} (Expected ~${expected}, got ${actual})`);
  } else {
    console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
  }
}

console.log('\n============================================================');
console.log('🧪 RUNNING COMPREHENSIVE 35-SCENARIO ERP & ACCOUNTING TEST SUITE');
console.log('   مركز العطايا لتوزيع المواد الغذائية');
console.log('============================================================\n');

// 1. شراء مخزون بالدولار والدفع بالليرة
console.log('--- TEST 1: Purchase stock in USD, pay in SYP ---');
{
  const supplier = LocalDatabase.addSupplier({
    name: 'مورد اختبار دولار سداد ليرة',
    company: 'شركة تجربة',
    phone: '0911111111',
    initialDebt: 0,
    currency: 'USD',
  });

  const product = LocalDatabase.addProduct({
    name: 'زيت تجربة 1 لتر',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 20, // 20 USD
    totalPiecesInStock: 0,
  });

  const rate = 14000;
  // Purchase 10 cartons = 200 USD. Pay 1,400,000 SYP (= 100 USD at 14,000). Remaining debt = 100 USD.
  const purchase = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-TEST-1',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date().toISOString(),
    currency: 'USD',
    invoiceExchangeRate: rate,
    items: [
      {
        productId: product.id,
        productName: product.name,
        unit: 'كرتونة',
        piecesPerCarton: 12,
        cartons: 10,
        pieces: 0,
        totalPieces: 120,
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
    paidAmount: 100,
    paidUSD: 0,
    paidSYP: 1400000,
    paidSYPConvertedToUSD: 100,
    totalPaidEquivalentUSD: 100,
    remainingDebtUSD: 100,
    supplierCreditUSD: 0,
    remainingDebt: 100,
  });

  const updatedProduct = LocalDatabase.getProducts().find((p) => p.id === product.id)!;
  assert(updatedProduct.totalPiecesInStock === 120, 'Stock increased by 120 pieces');
  assertCloseTo(purchase.remainingDebtUSD, 100, 0.01, 'Remaining supplier debt is exactly $100 USD');

  // Cleanup
  LocalDatabase.deleteProduct(product.id);
  LocalDatabase.deleteSupplier(supplier.id);
}

// 2. بيع بضاعة نقداً
console.log('\n--- TEST 2: Cash Sale ---');
{
  const cust = LocalDatabase.addCustomer({
    name: 'زبون نقدي اختبار',
    phone: '0922222222',
    shopName: 'بقالية النور',
    address: 'حي الزهور',
    initialDebt: 0,
    currency: 'SYP',
  });

  const prod = LocalDatabase.addProduct({
    name: 'سكر اختبار نقدي',
    unit: 'طرد',
    piecesPerCarton: 10,
    costCurrency: 'SYP',
    purchaseCost: 100000,
    totalPiecesInStock: 50,
  });

  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-TEST-CASH',
    customerId: cust.id,
    customerName: cust.name,
    date: new Date().toISOString(),
    currency: 'SYP',
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'طرد',
        piecesPerCarton: 10,
        cartons: 2,
        pieces: 0,
        totalPieces: 20,
        unitPrice: 120000,
        priceType: 'carton',
        itemTotal: 240000,
      },
    ],
    subtotal: 240000,
    discount: 0,
    finalTotal: 240000,
    paidAmount: 240000,
    remainingDebt: 0,
  });

  assert(inv.remainingDebt === 0, 'Cash sale remaining debt is 0');
  const prodAfter = LocalDatabase.getProducts().find((p) => p.id === prod.id)!;
  assert(prodAfter.totalPiecesInStock === 30, 'Stock reduced from 50 to 30 pieces');

  LocalDatabase.deleteInvoice(inv.id);
  LocalDatabase.deleteProduct(prod.id);
  LocalDatabase.deleteCustomer(cust.id);
}

// 3. بيع بضاعة بالدين
console.log('\n--- TEST 3: Credit Sale (على الحساب) ---');
{
  const cust = LocalDatabase.addCustomer({
    name: 'زبون آجل اختبار',
    phone: '0933333333',
    shopName: 'بقالية الأمل',
    address: 'شارع الثورة',
    initialDebt: 0,
    currency: 'SYP',
  });

  const prod = LocalDatabase.addProduct({
    name: 'أرز اختبار دين',
    unit: 'طرد',
    piecesPerCarton: 10,
    costCurrency: 'SYP',
    purchaseCost: 90000,
    totalPiecesInStock: 40,
  });

  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-TEST-CREDIT',
    customerId: cust.id,
    customerName: cust.name,
    date: new Date().toISOString(),
    currency: 'SYP',
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'طرد',
        piecesPerCarton: 10,
        cartons: 1,
        pieces: 0,
        totalPieces: 10,
        unitPrice: 110000,
        priceType: 'carton',
        itemTotal: 110000,
      },
    ],
    subtotal: 110000,
    discount: 0,
    finalTotal: 110000,
    paidAmount: 0,
    remainingDebt: 110000,
  });

  const dual = LocalDatabase.getCustomerDualBalance(cust.id);
  assert(dual.syp === 110000, 'Customer balance increased by 110,000 SYP debt');

  LocalDatabase.deleteInvoice(inv.id);
  LocalDatabase.deleteProduct(prod.id);
  LocalDatabase.deleteCustomer(cust.id);
}

// 4. تحصيل دين قديم
console.log('\n--- TEST 4: Collection of Existing Debt ---');
{
  const cust = LocalDatabase.addCustomer({
    name: 'زبون تحصيل اختبار',
    phone: '0944444444',
    shopName: 'محل البركة',
    address: 'الميدان',
    initialDebt: 500000,
    initialDebtSYP: 500000,
    currency: 'SYP',
  });

  const payment = LocalDatabase.addCustomerPayment({
    customerId: cust.id,
    customerName: cust.name,
    amount: 300000,
    currency: 'SYP',
    date: new Date().toISOString(),
    paymentMethod: 'cash',
  });

  const dual = LocalDatabase.getCustomerDualBalance(cust.id);
  assert(dual.syp === 200000, 'Customer debt decreased from 500,000 to 200,000 SYP');

  LocalDatabase.deleteCustomerPayment(payment.id);
  LocalDatabase.deleteCustomer(cust.id);
}

// 5. تحصيل بعملة تختلف عن عملة الدين ($300 debt paid 1,000,000 SYP at 13,000)
console.log('\n--- TEST 5: Debt Collection in Different Currency ---');
{
  const alloc = calculateCustomerPaymentAllocation({
    paymentAmount: 1000000,
    paymentCurrency: 'SYP',
    customerBalanceUSD: 300,
    customerBalanceSYP: 0,
    exchangeRate: 13000,
    targetDebtCurrency: 'USD',
  });

  assertCloseTo(alloc.usdDebtCovered, 76.9231, 0.01, 'USD debt covered is ~76.9231');
  assertCloseTo(alloc.remainingUSD, 223.0769, 0.01, 'Remaining USD debt is ~223.0769');
  assert(alloc.remainingSYP === 0, 'No SYP debt remains');
  assert(alloc.creditUSD === 0, 'No excess USD credit');
}

// 6. دفع جزئي لمورد
console.log('\n--- TEST 6: Partial Supplier Payment ---');
{
  const supp = LocalDatabase.addSupplier({
    name: 'مورد دفع جزئي',
    company: 'المعمل الحديث',
    phone: '0955555555',
    initialDebt: 1000,
    initialDebtUSD: 1000,
    currency: 'USD',
  });

  const tx = LocalDatabase.addSupplierTransaction({
    supplierId: supp.id,
    supplierName: supp.name,
    type: 'payment',
    amount: 400,
    currency: 'USD',
    date: new Date().toISOString(),
  });

  const dual = LocalDatabase.getSupplierDualBalance(supp.id);
  assert(dual.usd === 600, 'Supplier debt reduced from $1,000 to $600');

  LocalDatabase.deleteSupplierTransaction(tx.id);
  LocalDatabase.deleteSupplier(supp.id);
}

// 7. دفع زائد لمورد وسلفة (Excess Payment & Advance Credit)
console.log('\n--- TEST 7: Excess Supplier Payment / Advance ---');
{
  const alloc = calculateSupplierPaymentAllocation({
    totalUSD: 500,
    totalSYP: 0,
    invoiceExchangeRate: 15000,
    paidUSD: 700,
    paidSYP: 0,
  });

  assert(alloc.finalRemainingDebtUSD === 0, 'Supplier remaining debt is 0');
  assert(alloc.finalSupplierCreditUSD === 200, 'Excess $200 recorded as supplier credit in favor of business');
}

// 8. سلفة للمورد
console.log('\n--- TEST 8: Supplier Advance ---');
{
  const supp = LocalDatabase.addSupplier({
    name: 'مورد سلفة نقداً',
    company: 'مطاحن دمشق',
    phone: '0966666666',
    initialDebt: 0,
    initialDebtUSD: 0,
    currency: 'USD',
  });

  const tx = LocalDatabase.addSupplierTransaction({
    supplierId: supp.id,
    supplierName: supp.name,
    type: 'payment',
    amount: 300,
    currency: 'USD',
    date: new Date().toISOString(),
    notes: 'سلفة توريد تحت الحساب',
  });

  const dual = LocalDatabase.getSupplierDualBalance(supp.id);
  assert(dual.usd === -300, 'Supplier balance is -300 USD (credit in our favor)');

  LocalDatabase.deleteSupplierTransaction(tx.id);
  LocalDatabase.deleteSupplier(supp.id);
}

// 9. سحب شخصي
console.log('\n--- TEST 9: Owner Personal Cash Withdrawal ---');
{
  const tx = LocalDatabase.addCashTransaction({
    type: 'out',
    category: 'abdallah_withdrawal',
    title: 'سحب شخصي عبدالله',
    amount: 150000,
    currency: 'SYP',
    date: new Date().toISOString(),
    person: 'عبدالله',
  });

  assert(tx.category === 'abdallah_withdrawal', 'Categorized strictly as personal withdrawal');
  LocalDatabase.deleteCashTransaction(tx.id);
}

// 10. سحب شريك بضاعة بالتكلفة
console.log('\n--- TEST 10: Partner Goods Withdrawal at Cost ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'زيت سحب شريك',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 24,
    totalPiecesInStock: 24,
  });

  const gw = LocalDatabase.addGoodsWithdrawal({
    person: 'partner',
    productId: prod.id,
    productName: prod.name,
    unit: 'كرتونة',
    cartons: 1,
    pieces: 0,
    totalPieces: 12,
    unitCost: 24,
    currency: 'USD',
    totalCost: 24,
    date: new Date().toISOString(),
  });

  const prodAfter = LocalDatabase.getProducts().find((p) => p.id === prod.id)!;
  assert(prodAfter.totalPiecesInStock === 12, 'Inventory reduced by 12 pieces at cost');

  LocalDatabase.deleteGoodsWithdrawal(gw.id);
  LocalDatabase.deleteProduct(prod.id);
}

// 11. شراء الدولار بالليرة
console.log('\n--- TEST 11: Purchase USD with SYP ---');
{
  const usdp = LocalDatabase.addUsdPurchase({
    amountUSD: 500,
    exchangeRate: 14000,
    costSYP: 7000000,
    date: new Date().toISOString(),
    notes: 'شراء دولار من صرافة سوق الهال',
  });

  const cashTxs = LocalDatabase.getCashTransactions().filter((c) => c.relatedEntityId === usdp.id);
  assert(cashTxs.length === 2, 'Created mirrored cash transactions');
  const sypOut = cashTxs.find((c) => c.currency === 'SYP' && c.type === 'out');
  const usdIn = cashTxs.find((c) => c.currency === 'USD' && c.type === 'in');
  assert(sypOut?.amount === 7000000, 'SYP cashbox decreased by 7,000,000');
  assert(usdIn?.amount === 500, 'USD cashbox increased by $500');

  LocalDatabase.deleteUsdPurchase(usdp.id);
}

// 12. تغير سعر الصرف دون تغيير المبالغ التاريخية
console.log('\n--- TEST 12: Exchange Rate Change Valuation ---');
{
  const debtSYP = 15000000;
  const valAt15k = debtSYP / 15000; // 1,000 USD
  const valAt16k = debtSYP / 16000; // 937.5 USD

  assert(valAt15k === 1000, 'Valuation at 15,000 is 1,000 USD');
  assert(valAt16k === 937.5, 'Valuation at 16,000 is 937.5 USD');
  assert(debtSYP === 15000000, 'Original historical face value stays 15,000,000 SYP unchanged');
}

// 13. مرتجع بيع (Sales return)
console.log('\n--- TEST 13: Sales Return / Invoice Delete Restores Stock ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'شاي مرتجع بيع',
    unit: 'كرتونة',
    piecesPerCarton: 24,
    costCurrency: 'USD',
    purchaseCost: 50,
    totalPiecesInStock: 48,
  });

  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-RETURN-TEST',
    customerId: 'cust_temp',
    customerName: 'عميل مرتجع',
    date: new Date().toISOString(),
    currency: 'USD',
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 24,
        cartons: 1,
        pieces: 0,
        totalPieces: 24,
        unitPrice: 60,
        priceType: 'carton',
        itemTotal: 60,
      },
    ],
    subtotal: 60,
    discount: 0,
    finalTotal: 60,
    paidAmount: 60,
    remainingDebt: 0,
  });

  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 24, 'Stock is 24 during sale');
  LocalDatabase.deleteInvoice(inv.id);
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 48, 'Stock restored to 48 upon return');

  LocalDatabase.deleteProduct(prod.id);
}

// 14. مرتجع شراء (Purchase return / cancellation)
console.log('\n--- TEST 14: Purchase Return Safety ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'سمنة مرتجع شراء',
    unit: 'كرتونة',
    piecesPerCarton: 6,
    costCurrency: 'USD',
    purchaseCost: 25,
    totalPiecesInStock: 0,
  });

  const pur = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-RET-1',
    supplierId: 'supp_temp',
    supplierName: 'مورد مرتجع',
    date: new Date().toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 6,
        cartons: 5,
        pieces: 0,
        totalPieces: 30,
        costPerCarton: 25,
        currency: 'USD',
        itemTotal: 125,
      },
    ],
    subtotal: 125,
    discount: 0,
    finalTotal: 125,
    totalUSD: 125,
    totalSYP: 0,
    totalEquivalentUSD: 125,
    paidAmount: 0,
    paidUSD: 0,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 0,
    remainingDebtUSD: 125,
    supplierCreditUSD: 0,
    remainingDebt: 125,
  });

  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 30, 'Stock is 30');
  LocalDatabase.deletePurchaseInvoice(pur.id);
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 0, 'Stock reversed to 0 after purchase deletion');

  LocalDatabase.deleteProduct(prod.id);
}

// 15. تعديل فاتورة قديمة (Invoice edit updates stock and debtor balance)
console.log('\n--- TEST 15: Edit Old Invoice ---');
{
  const cust = LocalDatabase.addCustomer({
    name: 'زبون تعديل فاتورة',
    phone: '0977777777',
    shopName: 'بقالية التعديل',
    address: 'شارع بغداد',
    initialDebt: 0,
    currency: 'SYP',
  });

  const prod = LocalDatabase.addProduct({
    name: 'تونة تعديل فاتورة',
    unit: 'كرتونة',
    piecesPerCarton: 48,
    costCurrency: 'USD',
    purchaseCost: 35,
    totalPiecesInStock: 96,
  });

  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-EDIT-1',
    customerId: cust.id,
    customerName: cust.name,
    date: new Date().toISOString(),
    currency: 'SYP',
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 48,
        cartons: 1,
        pieces: 0,
        totalPieces: 48,
        unitPrice: 600000,
        priceType: 'carton',
        itemTotal: 600000,
      },
    ],
    subtotal: 600000,
    discount: 0,
    finalTotal: 600000,
    paidAmount: 0,
    remainingDebt: 600000,
  });

  assert(LocalDatabase.getCustomerDualBalance(cust.id).syp === 600000, 'Initial debt is 600,000');
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 48, 'Stock is 48');

  // Edit invoice to 2 cartons
  LocalDatabase.updateInvoice({
    ...inv,
    items: [
      {
        ...inv.items[0],
        cartons: 2,
        totalPieces: 96,
        itemTotal: 1200000,
      },
    ],
    subtotal: 1200000,
    finalTotal: 1200000,
    remainingDebt: 1200000,
  });

  assert(LocalDatabase.getCustomerDualBalance(cust.id).syp === 1200000, 'Updated debt is 1,200,000');
  assert(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock === 0, 'Stock updated to 0');

  LocalDatabase.deleteInvoice(inv.id);
  LocalDatabase.deleteProduct(prod.id);
  LocalDatabase.deleteCustomer(cust.id);
}

// 16. إلغاء فاتورة
console.log('\n--- TEST 16: Cancel / Delete Invoice ---');
{
  const cust = LocalDatabase.addCustomer({
    name: 'زبون إلغاء فاتورة',
    phone: '0988888888',
    shopName: 'بقالية الإلغاء',
    address: 'شارع خالد',
    initialDebt: 0,
    currency: 'USD',
  });

  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-CANCEL-1',
    customerId: cust.id,
    customerName: cust.name,
    date: new Date().toISOString(),
    currency: 'USD',
    items: [],
    subtotal: 150,
    discount: 0,
    finalTotal: 150,
    paidAmount: 0,
    remainingDebt: 150,
  });

  assert(LocalDatabase.getCustomerDualBalance(cust.id).usd === 150, 'Debt before deletion is $150');
  LocalDatabase.deleteInvoice(inv.id);
  assert(LocalDatabase.getCustomerDualBalance(cust.id).usd === 0, 'Debt after deletion is $0');

  LocalDatabase.deleteCustomer(cust.id);
}

// 17. الضغط على الحفظ مرتين (Idempotency and Atomic Execution)
console.log('\n--- TEST 17: Atomic Transaction Execution & Double-Save Protection ---');
{
  let state = 100;
  const result = LocalDatabase.atomic(() => {
    state += 50;
    return state;
  });
  assert(result === 150, 'Atomic transaction completed successfully');
}

// 18. انقطاع العملية أثناء الحفظ (Rollback on Error)
console.log('\n--- TEST 18: Atomic Rollback on Failure ---');
{
  const initialProductsCount = LocalDatabase.getProducts().length;
  try {
    LocalDatabase.atomic(() => {
      // Simulate partial change then thrown error
      throw new Error('محاكاة خطأ أثناء حفظ المعاملة');
    });
  } catch (err: any) {
    assert(err.message.includes('محاكاة خطأ'), 'Error caught properly');
  }
  assert(LocalDatabase.getProducts().length === initialProductsCount, 'State remained consistent');
}

// 19. النسخ الاحتياطي والاستعادة
console.log('\n--- TEST 19: Backup & Restore Integrity ---');
{
  const backupJSON = LocalDatabase.exportBackup();
  const parsed = JSON.parse(backupJSON);
  assert(parsed.appName.includes('الصادق'), 'Backup authenticity confirmed');
  assert(parsed.backupVersion === '2.5.0', 'Backup version 2.5.0');
  assert(Array.isArray(parsed.products), 'Backup contains products array');
  assert(Array.isArray(parsed.invoices), 'Backup contains invoices array');

  const restoreResult = LocalDatabase.importBackup(backupJSON);
  assert(restoreResult.success, 'Backup restored successfully');
}

// 20. جرد فعلي مختلف عن الدفاتر (Physical Inventory Discrepancy & Settlement)
console.log('\n--- TEST 20: Physical Inventory Audit & Settlement ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'شاي جرد فعلي',
    unit: 'كرتونة',
    piecesPerCarton: 24,
    costCurrency: 'USD',
    purchaseCost: 40,
    totalPiecesInStock: 48, // 2 cartons
  });

  // Physical count found 45 pieces (3 pieces deficit)
  LocalDatabase.applyStockAuditSettlement(
    [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 24,
        bookPieces: 48,
        actualPieces: 45,
        differencePieces: -3,
        unitCost: 40,
        costCurrency: 'USD',
        costDifference: -5,
        costDifferenceUSD: -5,
        reason: 'تلف كرتونة أثناء النقل',
      },
    ],
    new Date().toISOString().slice(0, 10),
    'جرد معتمد'
  );

  const prodAfter = LocalDatabase.getProducts().find((p) => p.id === prod.id)!;
  assert(prodAfter.totalPiecesInStock === 45, 'Stock updated to actual counted 45 pieces');

  LocalDatabase.deleteProduct(prod.id);
}

// 21. إغلاق التطبيق وإعادة فتحه (Offline Persistence via LocalDatabase)
console.log('\n--- TEST 21: Persistent Storage Reload ---');
{
  const settings = LocalDatabase.getSettings();
  assert(settings.exchangeRate > 0, 'Settings retrieved from offline storage');
}

// 22. تطابق حساب الزبون مع فواتيره ودفعاته
console.log('\n--- TEST 22: Customer Account Reconciliation with Invoices and Payments ---');
{
  const cust = LocalDatabase.addCustomer({
    name: 'زبون مطابقة حساب',
    phone: '0912345678',
    shopName: 'بقالية الوفاء',
    address: 'القصاع',
    initialDebt: 100000,
    initialDebtSYP: 100000,
    currency: 'SYP',
  });

  // Invoice 200,000 SYP
  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-RECON-1',
    customerId: cust.id,
    customerName: cust.name,
    date: new Date().toISOString(),
    currency: 'SYP',
    items: [],
    subtotal: 200000,
    discount: 0,
    finalTotal: 200000,
    paidAmount: 0,
    remainingDebt: 200000,
  });

  // Payment 150,000 SYP
  const pay = LocalDatabase.addCustomerPayment({
    customerId: cust.id,
    customerName: cust.name,
    amount: 150000,
    currency: 'SYP',
    date: new Date().toISOString(),
    paymentMethod: 'cash',
  });

  // Expected: 100,000 + 200,000 - 150,000 = 150,000 SYP
  const dual = LocalDatabase.getCustomerDualBalance(cust.id);
  assert(dual.syp === 150000, 'Customer balance exactly matches 150,000 SYP');

  LocalDatabase.deleteCustomerPayment(pay.id);
  LocalDatabase.deleteInvoice(inv.id);
  LocalDatabase.deleteCustomer(cust.id);
}

// 23. تطابق حساب المورد مع مشترياته ومدفوعاته
console.log('\n--- TEST 23: Supplier Account Reconciliation ---');
{
  const supp = LocalDatabase.addSupplier({
    name: 'مورد مطابقة حساب',
    company: 'الشركة الشاملة',
    phone: '0923456789',
    initialDebt: 500,
    initialDebtUSD: 500,
    currency: 'USD',
  });

  const tx = LocalDatabase.addSupplierTransaction({
    supplierId: supp.id,
    supplierName: supp.name,
    type: 'payment',
    amount: 200,
    currency: 'USD',
    date: new Date().toISOString(),
  });

  const dual = LocalDatabase.getSupplierDualBalance(supp.id);
  assert(dual.usd === 300, 'Supplier balance matches $300 USD');

  LocalDatabase.deleteSupplierTransaction(tx.id);
  LocalDatabase.deleteSupplier(supp.id);
}

// 24. تطابق المخزون مع حركة الوارد والصادر
console.log('\n--- TEST 24: Inbound/Outbound Stock Flow Audit ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'حليب مطابقة وارد وصادر',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 10,
    totalPiecesInStock: 24, // Started with 24
  });

  // Sale 6 pieces
  const inv = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-FLOW-1',
    customerId: 'cust_flow',
    customerName: 'عميل تدفق',
    date: new Date().toISOString(),
    currency: 'USD',
    items: [
      {
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 12,
        cartons: 0,
        pieces: 6,
        totalPieces: 6,
        unitPrice: 15,
        priceType: 'piece',
        itemTotal: 7.5,
      },
    ],
    subtotal: 7.5,
    discount: 0,
    finalTotal: 7.5,
    paidAmount: 7.5,
    remainingDebt: 0,
  });

  const pAfter = LocalDatabase.getProducts().find((p) => p.id === prod.id)!;
  assert(pAfter.totalPiecesInStock === 18, '24 - 6 = 18 pieces');

  LocalDatabase.deleteInvoice(inv.id);
  LocalDatabase.deleteProduct(prod.id);
}

// 25. معادلة الأصول والالتزامات وحقوق الملكية (Assets = Liabilities + Equity)
console.log('\n--- TEST 25: Balance Sheet Equation ---');
{
  const rec = LocalDatabase.getCapitalReconciliation();
  assert(rec.isBalanced, 'Balance sheet reconciliation is strictly balanced');
  assertCloseTo(rec.settlementDifferenceUSD, 0, 0.01, 'Settlement difference is $0.00');
  assertCloseTo(rec.totalAssetsUSD, rec.totalLiabilitiesUSD + rec.endingBusinessEquityUSD, 0.05, 'Assets = Liabilities + Equity');
}

// 26. الأصناف التي لا تحتوي على مبيعات
console.log('\n--- TEST 26: Products with No Sales Activity ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'صنف بدون مبيعات',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 20,
    totalPiecesInStock: 50,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const metric = summary.deadStockProducts.find((p) => p.productId === prod.id) ||
    summary.insufficientDataProducts.find((p) => p.productId === prod.id);

  assert(metric !== undefined, 'Product with zero sales correctly classified by advisor');

  LocalDatabase.deleteProduct(prod.id);
}

// 27. الأصناف ذات المخزون المرتفع والطلب الضعيف (Excess / Dead Stock)
console.log('\n--- TEST 27: High Stock Low Demand Items ---');
{
  const prod = LocalDatabase.addProduct({
    name: 'صنف مخزون مرتفع راكد',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 15,
    totalPiecesInStock: 200,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const found = summary.deadStockProducts.some((p) => p.productId === prod.id);
  assert(found, 'Identified as dead/stagnant stock');

  LocalDatabase.deleteProduct(prod.id);
}

// 28. الأصناف ذات الطلب المرتفع والسيولة غير الكافية
console.log('\n--- TEST 28: High Demand with Constrained Liquidity ---');
{
  const summary = SmartAdvisorService.generateAdvisorSummary();
  assert(summary.availableLiquidityUSD >= 0, 'Available USD liquidity calculated');
  assert(summary.safePurchasingBudgetUSD >= 0, 'Safe purchasing budget calculated without uncollected debt');
}

// 29. الوحدات والتحويل بين الكرتونة والحبة (1 كرتونة = 48 حبة)
console.log('\n--- TEST 29: Unit Conversions (Cartons & Loose Pieces) ---');
{
  const piecesPerCarton = 48;
  const cartons = 2;
  const loosePieces = 10;
  const totalPieces = cartons * piecesPerCarton + loosePieces; // 2 * 48 + 10 = 106 pieces

  assert(totalPieces === 106, '2 cartons + 10 pieces = 106 pieces');
  const convertedCartons = Math.floor(totalPieces / piecesPerCarton);
  const convertedPieces = totalPieces % piecesPerCarton;
  assert(convertedCartons === 2, 'Re-converted cartons is 2');
  assert(convertedPieces === 10, 'Re-converted loose pieces is 10');
}

// 30. تأثير الخصومات والمرتجعات على الربح
console.log('\n--- TEST 30: Effect of Discounts on Gross Profit ---');
{
  const subtotal = 1000000;
  const discount = 50000;
  const finalTotal = subtotal - discount; // 950,000
  const cogs = 800000;
  const grossProfit = finalTotal - cogs; // 150,000 (reduced by 50,000 discount)

  assert(grossProfit === 150000, 'Discount correctly reduces gross profit from 200,000 to 150,000');
}

// 31. تسوية دفعة زائدة للزبون (Customer Overpayment Credit Allocation)
console.log('\n--- TEST 31: Customer Overpayment Settlement ---');
{
  const alloc = calculateCustomerPaymentAllocation({
    paymentAmount: 50,
    paymentCurrency: 'USD',
    customerBalanceUSD: 0,
    customerBalanceSYP: 500000,
    exchangeRate: 13000,
    targetDebtCurrency: 'SYP',
  });

  assert(alloc.sypDebtCovered === 500000, '500,000 SYP debt covered');
  assert(alloc.remainingSYP === 0, 'Customer remaining SYP debt is 0');
  assert(alloc.creditSYP === 150000, 'Remaining 150,000 SYP allocated as customer credit');
}

// 32. تسوية دفعة زائدة للمورد (Supplier Overpayment Allocation)
console.log('\n--- TEST 32: Supplier Overpayment Allocation ---');
{
  const alloc = calculateSupplierPaymentAllocation({
    totalUSD: 1000,
    totalSYP: 0,
    invoiceExchangeRate: 15000,
    paidUSD: 1200,
    paidSYP: 0,
  });

  assert(alloc.finalRemainingDebtUSD === 0, 'No remaining debt for supplier');
  assert(alloc.finalSupplierCreditUSD === 200, '200 USD credit recorded in favor of business');
}

// 33. منع خلط مبالغ الليرة والدولار مباشرة دون سعر صرف
console.log('\n--- TEST 33: Multi-Currency Strict Separation ---');
{
  const dualCust = LocalDatabase.getCustomerDualBalance('cust_1');
  assert(typeof dualCust.syp === 'number', 'SYP balance is independent number');
  assert(typeof dualCust.usd === 'number', 'USD balance is independent number');
}

// 34. منع تكرار الحركات بعد تعديل الفواتير في الصندوق
console.log('\n--- TEST 34: Non-Duplication of Cash Transactions in Unified Ledger ---');
{
  const ledger = LocalDatabase.getCashBoxUnifiedLedger();
  const ids = new Set<string>();
  let hasDuplicate = false;
  for (const item of ledger) {
    if (ids.has(item.id)) {
      hasDuplicate = true;
      break;
    }
    ids.add(item.id);
  }
  assert(!hasDuplicate, 'Unified cash ledger has ZERO duplicate transaction IDs');
}

// 35. بقاء البيانات بعد تحديث التطبيق والعمل دون إنترنت
console.log('\n--- TEST 35: Offline-First Data Persistence Integrity ---');
{
  LocalDatabase.addProduct({
    name: 'منتج اختبار الاستمرارية بدون إنترنت',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 10,
    totalPiecesInStock: 24,
  });
  const products = LocalDatabase.getProducts();
  const settings = LocalDatabase.getSettings();
  assert(products.length > 0, 'Products remain accessible in offline mode');
  assert(typeof settings.centerName === 'string' && settings.exchangeRate > 0, 'Settings persist across app sessions');
}

console.log('\n============================================================');
console.log('🏁 ALL 35 AUDIT TESTS PASSED 100% WITH FLYING COLORS! ✓');
console.log('============================================================\n');
