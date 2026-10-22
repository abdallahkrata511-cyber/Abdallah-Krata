import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { Product, Customer, Supplier, Invoice, PurchaseInvoice } from '../types';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  } else {
    console.log(`✓ [PASS] ${message}`);
  }
}

async function runAndroidIsolatedTests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING ANDROID SQLITE ISOLATED AUDIT: STAGES 1 - 6');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // تهيئة قاعدة بيانات معزولة تماماً في الذاكرة
  const initOk = await SqliteService.initInMemoryDatabase();
  assert(initOk === true, 'Isolated in-memory SQLite database initialized');
  assert(SqliteService.isNativeAndroid() === true, 'SQLite recognized as active database engine');

  // =========================================================================
  // السيناريو (أ): الأصناف والمخزون والدفعات
  // =========================================================================
  console.log('\n--- SCENARIO A: Products, Inventory Batches & FIFO Flow ---');

  // 1. إنشاء صنف برصيد افتتاحي 100 قطعة
  const testProduct = LocalDatabase.addProduct({
    name: 'شاي العطايا الفاخر 400غ',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 20, // 20$ للكرتونة -> 2$ للقطعة
    sellingPrice: 30, // 30$ للكرتونة -> 3$ للقطعة
    totalPiecesInStock: 100,
  });

  assert(testProduct.totalPiecesInStock === 100, 'Product initialized with 100 pieces');

  // التحقق من إنشاء دفعة افتتاحية تلقائية مطابقة تماماً
  let batches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProduct.id);
  assert(batches.length === 1, 'Initial opening batch created for product');
  assert(batches[0].quantityTotalPieces === 100, 'Batch total is 100 pieces');
  assert(batches[0].remainingPieces === 100, 'Batch remaining is 100 pieces');

  // 2. شراء 50 قطعة إضافية بفاتورة مشتريات
  const supplierA = LocalDatabase.addSupplier({
    name: 'شركة الاستيراد النموذجية',
    company: 'الاستيراد',
    phone: '0911223344',
    initialDebt: 0,
    currency: 'USD',
  });

  const purchaseA = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-TEST-100',
    supplierId: supplierA.id,
    supplierName: supplierA.name,
    date: '2026-03-10T10:00:00',
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: testProduct.id,
        productName: testProduct.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 5,
        pieces: 0,
        totalPieces: 50,
        costPerCarton: 22, // تكلفة أحدث: 22$ للكرتونة
        currency: 'USD',
        itemTotal: 110,
      },
    ],
    subtotal: 110,
    discount: 0,
    finalTotal: 110,
    totalUSD: 110,
    totalSYP: 0,
    totalEquivalentUSD: 110,
    paidAmount: 110,
    paidUSD: 110,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 110,
    remainingDebtUSD: 0,
    supplierCreditUSD: 0,
    remainingDebt: 0,
  });

  let prodAfterPurchase = LocalDatabase.getProducts().find((p) => p.id === testProduct.id)!;
  assert(prodAfterPurchase.totalPiecesInStock === 150, `Stock increased to 150 pieces (got ${prodAfterPurchase.totalPiecesInStock})`);

  batches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProduct.id);
  assert(batches.length === 2, 'Two batches now exist for product');
  const sumBatches1 = batches.reduce((acc, b) => acc + b.remainingPieces, 0);
  assert(sumBatches1 === 150, 'Batches sum matches product stock (150 pieces)');

  // 3. بيع 30 قطعة
  const customerA = LocalDatabase.addCustomer({
    name: 'سوبرماركت النجوم',
    shopName: 'النجوم',
    phone: '0988776655',
    address: 'شارع الهال المركزي',
    initialDebt: 0,
    currency: 'USD',
  });

  const saleInvoiceA = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-TEST-100',
    customerId: customerA.id,
    customerName: customerA.name,
    customerShop: customerA.shopName,
    date: '2026-03-11T12:00:00',
    currency: 'USD',
    items: [
      {
        productId: testProduct.id,
        productName: testProduct.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 3,
        pieces: 0,
        totalPieces: 30,
        unitPrice: 35,
        priceType: 'carton',
        itemTotal: 105,
      },
    ],
    subtotal: 105,
    discount: 0,
    finalTotal: 105,
    paidAmount: 105,
    remainingDebt: 0,
  });

  // 4. التحقق من بقاء 120 قطعة وتوافقها مع الدفعات (100 - 30 = 70 من الدفعة الأولى، و 50 من الدفعة الثانية)
  prodAfterPurchase = LocalDatabase.getProducts().find((p) => p.id === testProduct.id)!;
  assert(prodAfterPurchase.totalPiecesInStock === 120, `Remaining stock is strictly 120 pieces (got ${prodAfterPurchase.totalPiecesInStock})`);

  batches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProduct.id);
  const sumBatches2 = batches.reduce((acc, b) => acc + b.remainingPieces, 0);
  assert(sumBatches2 === 120, `Batches sum matches remaining stock exactly (got ${sumBatches2})`);
  assert(batches[0].remainingPieces === 70, 'Batch 1 consumed 30 pieces according to FIFO (70 remaining)');
  assert(batches[1].remainingPieces === 50, 'Batch 2 intact with 50 pieces');

  // 5. تعديل الفاتورة إلى بيع 40 قطعة (بدل 30)
  LocalDatabase.updateInvoice({
    ...saleInvoiceA,
    items: [
      {
        ...saleInvoiceA.items[0],
        cartons: 4,
        totalPieces: 40,
        itemTotal: 140,
      },
    ],
    subtotal: 140,
    finalTotal: 140,
    paidAmount: 140,
  });

  prodAfterPurchase = LocalDatabase.getProducts().find((p) => p.id === testProduct.id)!;
  assert(prodAfterPurchase.totalPiecesInStock === 110, `Stock updated to 110 pieces after edit (got ${prodAfterPurchase.totalPiecesInStock})`);
  batches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProduct.id);
  const sumBatches3 = batches.reduce((acc, b) => acc + b.remainingPieces, 0);
  assert(sumBatches3 === 110, `Batches sum updated to 110 pieces after invoice edit (got ${sumBatches3})`);

  // 6. حذف الفاتورة واستعادة المخزون والدفعات بالكامل
  LocalDatabase.deleteInvoice(saleInvoiceA.id);
  prodAfterPurchase = LocalDatabase.getProducts().find((p) => p.id === testProduct.id)!;
  assert(prodAfterPurchase.totalPiecesInStock === 150, `Stock restored to 150 pieces after deletion (got ${prodAfterPurchase.totalPiecesInStock})`);
  batches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === testProduct.id);
  const sumBatches4 = batches.reduce((acc, b) => acc + b.remainingPieces, 0);
  assert(sumBatches4 === 150, `Batches restored fully to 150 pieces without duplicates (got ${sumBatches4})`);

  // =========================================================================
  // السيناريو (ب): ديون العملاء
  // =========================================================================
  console.log('\n--- SCENARIO B: Customer Debt, Payments & Reconciliation ---');

  const customerB = LocalDatabase.addCustomer({
    name: 'محل البركة للمواد الغذائية',
    shopName: 'البركة',
    phone: '0977889900',
    address: 'حي الكرامة',
    initialDebt: 0,
    currency: 'SYP',
  });

  // 1. فاتورة بيع بقيمة 1,000,000 ليرة (آجلة بالكامل)
  const productSYP = LocalDatabase.addProduct({
    name: 'سكر أبيض ناعم محلي',
    unit: 'طرد',
    piecesPerCarton: 10,
    costCurrency: 'SYP',
    purchaseCost: 90000,
    sellingPrice: 100000,
    totalPiecesInStock: 200,
  });

  const saleSYP = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-TEST-200',
    customerId: customerB.id,
    customerName: customerB.name,
    customerShop: customerB.shopName,
    date: '2026-03-12T10:00:00',
    currency: 'SYP',
    items: [
      {
        productId: productSYP.id,
        productName: productSYP.name,
        unit: 'طرد',
        piecesPerCarton: 10,
        cartons: 10,
        pieces: 0,
        totalPieces: 100,
        unitPrice: 100000,
        priceType: 'carton',
        itemTotal: 1000000,
      },
    ],
    subtotal: 1000000,
    discount: 0,
    finalTotal: 1000000,
    paidAmount: 0,
    remainingDebt: 1000000,
  });

  let balanceSYP = LocalDatabase.getCustomerDualBalance(customerB.id);
  assert(balanceSYP.syp === 1000000, `Customer initial debt is 1,000,000 SYP (got ${balanceSYP.syp})`);

  // 2. تسجيل دفعة نقدية بقيمة 400,000 ليرة
  const paymentB = LocalDatabase.addCustomerPayment({
    customerId: customerB.id,
    customerName: customerB.name,
    amount: 400000,
    currency: 'SYP',
    date: '2026-03-12T15:00:00',
    paymentMethod: 'cash',
  });

  balanceSYP = LocalDatabase.getCustomerDualBalance(customerB.id);
  assert(balanceSYP.syp === 600000, `Remaining debt is strictly 600,000 SYP (got ${balanceSYP.syp})`);
  assert(balanceSYP.creditSYP === 0, 'No unwarranted credit remaining');

  // 3. تعديل الفاتورة وحذفها: التحقق من عدم ترك أرصدة دائنة غير مبررة
  LocalDatabase.deleteInvoice(saleSYP.id);
  balanceSYP = LocalDatabase.getCustomerDualBalance(customerB.id);
  // بعد حذف الفاتورة: تصبح الدفعة 400,000 رصيد دائن للعميل (رصيد صافي سالب -400,000)
  assert(balanceSYP.syp === -400000, `Negative balance (credit) generated for payment on deleted invoice: -400,000 SYP (got ${balanceSYP.syp})`);

  // تنظيف الدفعة
  LocalDatabase.deleteCustomerPayment(paymentB.id);
  balanceSYP = LocalDatabase.getCustomerDualBalance(customerB.id);
  assert(balanceSYP.syp === 0 && balanceSYP.creditSYP === 0, 'Customer balance reset to clean 0 after payment deletion');

  // =========================================================================
  // السيناريو (ج): ديون الموردين
  // =========================================================================
  console.log('\n--- SCENARIO C: Supplier Debt & Purchase Settlement ---');

  const supplierC = LocalDatabase.addSupplier({
    name: 'مؤسسة الهلال التجارية',
    company: 'الهلال',
    phone: '0922334455',
    initialDebt: 0,
    currency: 'USD',
  });

  // فاتورة مشتريات 1,500$ ودفع 500$ نقداً -> المتبقي 1,000$ دين
  const purchaseC = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-TEST-300',
    supplierId: supplierC.id,
    supplierName: supplierC.name,
    date: '2026-03-13T09:00:00',
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: testProduct.id,
        productName: testProduct.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 75,
        pieces: 0,
        totalPieces: 750,
        costPerCarton: 20,
        currency: 'USD',
        itemTotal: 1500,
      },
    ],
    subtotal: 1500,
    discount: 0,
    finalTotal: 1500,
    totalUSD: 1500,
    totalSYP: 0,
    totalEquivalentUSD: 1500,
    paidAmount: 500,
    paidUSD: 500,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 500,
    remainingDebtUSD: 1000,
    supplierCreditUSD: 0,
    remainingDebt: 1000,
  });

  let suppBalance = LocalDatabase.getSupplierDualBalance(supplierC.id);
  assert(suppBalance.usd === 1000, `Supplier remaining debt is strictly $1,000 (got ${suppBalance.usd})`);

  // تعديل الفاتورة ثم فحص الرصيد
  LocalDatabase.deletePurchaseInvoice(purchaseC.id);
  suppBalance = LocalDatabase.getSupplierDualBalance(supplierC.id);
  assert(suppBalance.usd === 0, 'Supplier debt restored to 0 after purchase deletion');

  // =========================================================================
  // السيناريو (د): تعدد العملات وثبات التكلفة التاريخية
  // =========================================================================
  console.log('\n--- SCENARIO D: Multi-Currency & Historical Cost Preservation ---');

  // شراء بسعر صرف تاريخي 14,000 ل.س / $
  const histProduct = LocalDatabase.addProduct({
    name: 'زيت الذرة الصافي 1 لتر',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 15, // 15$ للكرتونة
    sellingPrice: 20,
    totalPiecesInStock: 60,
  });

  const histPurchase = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-HIST-1',
    supplierId: supplierA.id,
    supplierName: supplierA.name,
    date: '2026-03-01T10:00:00',
    currency: 'USD',
    invoiceExchangeRate: 14000, // سعر صرف تاريخي محدد
    items: [
      {
        productId: histProduct.id,
        productName: histProduct.name,
        unit: 'كرتونة',
        piecesPerCarton: 12,
        cartons: 10,
        pieces: 0,
        totalPieces: 120,
        costPerCarton: 15,
        currency: 'USD',
        itemTotal: 150,
      },
    ],
    subtotal: 150,
    discount: 0,
    finalTotal: 150,
    totalUSD: 150,
    totalSYP: 0,
    totalEquivalentUSD: 150,
    paidAmount: 150,
    paidUSD: 150,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 150,
    remainingDebtUSD: 0,
    supplierCreditUSD: 0,
    remainingDebt: 0,
  });

  // تغيير سعر الصرف الحالي في الإعدادات إلى 16,500 ل.س
  const currentSettings = LocalDatabase.getSettings();
  LocalDatabase.saveSettings({ ...currentSettings, exchangeRate: 16500 });

  // التحقق من أن فاتورة الشراء والدفعة احتفظت بسعر صرفها وتكلفتها التاريخية الأصلية
  const reloadedPurchase = LocalDatabase.getPurchaseInvoices().find((p) => p.id === histPurchase.id)!;
  assert(reloadedPurchase.invoiceExchangeRate === 14000, `Historical purchase rate is strictly preserved at 14,000 (got ${reloadedPurchase.invoiceExchangeRate})`);

  const histBatches = LocalDatabase.getInventoryBatches().filter((b) => b.purchaseInvoiceId === histPurchase.id);
  assert(histBatches[0].exchangeRate === 14000, 'Batch exchange rate preserved historical rate 14,000');
  assert(histBatches[0].unitCost === 15, 'Batch unit cost preserved historical cost 15$');

  // اختبار سداد دين بالدولار باستخدام الليرة السورية
  const customerUSD = LocalDatabase.addCustomer({
    name: 'مركز الهدى التجاري',
    shopName: 'الهدى',
    phone: '0933221100',
    address: 'ساحة النصر',
    initialDebt: 100, // دين 100$
    currency: 'USD',
  });

  // سداد 750,000 ل.س بسعر تحويل 15,000 ل.س = يغطي 50$ من الدين
  const multiPayment = LocalDatabase.addCustomerPayment({
    customerId: customerUSD.id,
    customerName: customerUSD.name,
    amount: 750000,
    currency: 'SYP',
    date: '2026-03-14T10:00:00',
    exchangeRate: 15000,
    paymentMethod: 'cash',
  });

  // التحقق من تسجيل المبلغ في صندوق الليرة
  const cashTxs = LocalDatabase.getCashTransactions().filter((c) => c.relatedEntityId === multiPayment.id);
  assert(cashTxs.length === 1, 'Payment recorded in CashBox');
  assert(cashTxs[0].currency === 'SYP', 'CashBox received payment in original SYP currency');
  assert(cashTxs[0].amount === 750000, 'CashBox received exact 750,000 SYP');

  // التحقق من خفض الدين بالدولار بقيمة 50$ بالضبط (المتبقي 50$)
  const dualUSD = LocalDatabase.getCustomerDualBalance(customerUSD.id);
  assert(dualUSD.usd === 50, `USD debt reduced by 50$ to 50$ (got ${dualUSD.usd}$)`);

  // =========================================================================
  // السيناريو (هـ): سلامة الحفظ والمعاملات الذرية والنسخ الاحتياطي
  // =========================================================================
  console.log('\n--- SCENARIO E: Atomic Rollback, Persistence & Safe Backup ---');

  // 1. اختبار التراجع التام عند فشل معاملة مركبة
  const stockBeforeFail = prodAfterPurchase.totalPiecesInStock;
  try {
    LocalDatabase.atomic(() => {
      // تعديل مخزون
      LocalDatabase.updateProductStock(testProduct.id, 999);
      // محاكاة خطأ فادح في منتصف العملية
      throw new Error('فشل مقصود في منتصف المعاملة المركبة');
    });
  } catch (err: any) {
    assert(err.message.includes('فشل مقصود'), 'Intercepted simulated mid-flight exception');
  }

  const stockAfterFail = LocalDatabase.getProducts().find((p) => p.id === testProduct.id)!.totalPiecesInStock;
  assert(stockAfterFail === stockBeforeFail, `Stock rolled back completely to ${stockBeforeFail} (got ${stockAfterFail})`);

  // 2. اختبار تصدير النسخة الاحتياطية واستعادتها
  const backupJson = LocalDatabase.exportBackup();
  assert(backupJson.length > 100, 'Backup exported as valid non-empty JSON');

  const parsed = JSON.parse(backupJson);
  assert(parsed.appName?.includes('مركز العطايا'), 'Backup verified authentic Al-Ataya center origin');
  assert(Array.isArray(parsed.products) && parsed.products.length > 0, 'Backup contains products');
  assert(Array.isArray(parsed.inventoryBatches) && parsed.inventoryBatches.length > 0, 'Backup contains inventoryBatches');

  // استعادة النسخة والتحقق من التطابق
  const restoreRes = LocalDatabase.importBackup(backupJson);
  assert(restoreRes.success === true, 'Backup imported and restored successfully');

  console.log('\n============================================================');
  console.log('🏁 ALL ANDROID SQLITE ISOLATED AUDIT TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runAndroidIsolatedTests().catch((err) => {
  console.error('Fatal error in Android isolated tests:', err);
  process.exit(1);
});
