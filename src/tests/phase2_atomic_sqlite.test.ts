import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  } else {
    console.log(`✓ [PASS] ${message}`);
  }
}

async function runPhase2Tests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING PHASE 2: ATOMIC TRANSACTIONS & SQLITE ENGINE AUDIT');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // 1. تهيئة قاعدة بيانات SQLite المعزولة في الذاكرة
  console.log('--- TEST 1: Initialize Isolated In-Memory SQLite Database ---');
  const initSuccess = await SqliteService.initInMemoryDatabase();
  assert(initSuccess === true, 'SQLite in-memory database initialized successfully');
  assert(SqliteService.isNativeAndroid() === true, 'SQLite recognized as active database engine');

  // فحص وجود الجداول الرئيسية في SQLite
  const tableCheck = await (SqliteService as any).db.query(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';"
  );
  const tables = new Set<string>((tableCheck.values || []).map((r: any) => r.name));
  assert(tables.has('schema_migrations'), 'Table schema_migrations exists');
  assert(tables.has('products'), 'Table products exists');
  assert(tables.has('inventory_batches'), 'Table inventory_batches exists');
  assert(tables.has('invoices'), 'Table invoices exists');
  assert(tables.has('purchases'), 'Table purchases exists');
  assert(tables.has('customers'), 'Table customers exists');
  assert(tables.has('suppliers'), 'Table suppliers exists');
  assert(tables.has('cash_transactions'), 'Table cash_transactions exists');
  assert(tables.has('customer_credits'), 'Table customer_credits exists');
  assert(tables.has('customer_credit_allocations'), 'Table customer_credit_allocations exists');

  // فحص إصدار الهجرات المعتمدة
  const migCheck = await (SqliteService as any).db.query('SELECT version FROM schema_migrations ORDER BY version ASC;');
  const versions = (migCheck.values || []).map((r: any) => Number(r.version));
  assert(versions.includes(1), 'Migration v1 recorded in schema_migrations');
  assert(versions.includes(2), 'Migration v2 recorded in schema_migrations');
  assert(versions.includes(3), 'Migration v3 recorded in schema_migrations');

  // 2. اختبار المبادئ الأولية للمعاملات الذرية في SQLite (BEGIN / COMMIT / ROLLBACK)
  console.log('\n--- TEST 2: Native SQLite ACID Primitives (BEGIN / ROLLBACK / COMMIT) ---');
  const db = (SqliteService as any).db;

  // أ. اختبار التراجع الصريح عند ROLLBACK
  await db.execute('BEGIN TRANSACTION;');
  await db.run('INSERT INTO products (id, name, raw_json) VALUES (?, ?, ?);', [
    'test_rollback_id',
    'منتج سيتم التراجع عنه',
    JSON.stringify({ id: 'test_rollback_id', name: 'منتج سيتم التراجع عنه' }),
  ]);
  const probeBeforeRollback = await db.query('SELECT id FROM products WHERE id = ?;', ['test_rollback_id']);
  assert(probeBeforeRollback.values.length === 1, 'Record visible inside active transaction before rollback');

  await db.execute('ROLLBACK;');
  const probeAfterRollback = await db.query('SELECT id FROM products WHERE id = ?;', ['test_rollback_id']);
  assert(probeAfterRollback.values.length === 0, 'Record completely eradicated after ROLLBACK');

  // ب. اختبار التثبيت الصريح عند COMMIT
  await db.execute('BEGIN TRANSACTION;');
  await db.run('INSERT INTO products (id, name, raw_json) VALUES (?, ?, ?);', [
    'test_commit_id',
    'منتج مثبت في قاعدة البيانات',
    JSON.stringify({ id: 'test_commit_id', name: 'منتج مثبت في قاعدة البيانات' }),
  ]);
  await db.execute('COMMIT;');
  const probeAfterCommit = await db.query('SELECT id FROM products WHERE id = ?;', ['test_commit_id']);
  assert(probeAfterCommit.values.length === 1, 'Record successfully committed and persistent');
  // تنظيف
  await db.run('DELETE FROM products WHERE id = ?;', ['test_commit_id']);

  // 3. اختبار منع الحفظ الجزئي والتراجع التام عند فشل معاملة مالية متعددة الجداول
  console.log('\n--- TEST 3: Multi-Table Atomic Rollback on Mid-Flight Failure ---');
  const customer = LocalDatabase.addCustomer({
    name: 'عميل اختبار ذرية',
    phone: '0955555555',
    shopName: 'محل الذرية',
    address: 'شارع الذرية',
    initialDebt: 0,
    initialDebtUSD: 0,
    initialDebtSYP: 0,
    currency: 'USD',
  });

  const product = LocalDatabase.addProduct({
    name: 'شيبس العطايا للتدقيق',
    unit: 'كرتونة',
    piecesPerCarton: 20,
    costCurrency: 'USD',
    purchaseCost: 10,
    sellingPrice: 15,
    totalPiecesInStock: 100,
  });

  // حفظ الحالة المرجعية
  const initialStock = product.totalPiecesInStock;
  const initialCustDebt = customer.initialDebtUSD || 0;
  const initialInvoiceCount = LocalDatabase.getInvoices().length;

  let errorCaught = false;
  try {
    LocalDatabase.atomic(() => {
      // 1. تعديل المخزون
      const products = LocalDatabase.getProducts();
      const p = products.find((it) => it.id === product.id);
      if (p) {
        p.totalPiecesInStock -= 40; // تخفيض وهمي إلى 60
        LocalDatabase.saveProducts(products);
      }

      // 2. محاكاة فشل برمجي أو استثناء مفاجئ في منتصف المعاملة
      throw new Error('محاكاة عطل مفاجئ أو خطأ أثناء إنشاء الفاتورة في منتصف المعاملة');
    });
  } catch (err: any) {
    errorCaught = true;
    assert(err.message.includes('محاكاة عطل'), 'Expected simulated failure caught');
  }

  assert(errorCaught === true, 'Atomic transaction intercepted exception successfully');

  // التحقق من أن المخزون لم يتأثر نهائياً وظل 100
  const refreshedProduct = LocalDatabase.getProducts().find((it) => it.id === product.id);
  assert(refreshedProduct?.totalPiecesInStock === initialStock, `Stock remained strictly ${initialStock} pieces`);

  // التحقق من عدم إنشاء أي فاتورة
  assert(LocalDatabase.getInvoices().length === initialInvoiceCount, 'Zero orphan invoices created');

  // انتهاء الانتظار وفحص قاعدة بيانات SQLite
  await LocalDatabase.flush();
  const dbProdCheck = await db.query('SELECT totalPiecesInStock FROM products WHERE id = ?;', [product.id]);
  const loadedStock = dbProdCheck.values?.[0]?.totalPiecesInStock;
  assert(
    loadedStock === undefined || loadedStock === initialStock,
    `SQLite storage has NO partial or corrupted stock state (got ${loadedStock})`
  );

  // 4. اختبار المعاملة المالية الناجحة ومطابقة SQLite التامة
  console.log('\n--- TEST 4: Successful Multi-Table Atomic Transaction & SQLite Parity ---');
  const initialBatchCount = LocalDatabase.getInventoryBatches().length;

  // إنشاء دفعة مخزون أولاً
  const batches = LocalDatabase.getInventoryBatches().filter((b) => b.productId !== product.id);
  batches.push({
    id: 'batch_test_p2_1',
    productId: product.id,
    productName: product.name,
    supplierId: 'supp_test_1',
    supplierName: 'مورد تدقيق',
    date: new Date().toISOString(),
    quantityTotalPieces: 100,
    remainingPieces: 100,
    unitCost: 10,
    currency: 'USD',
    exchangeRate: 15000,
    createdAt: new Date().toISOString(),
  });
  LocalDatabase.saveInventoryBatches(batches);

  // إنشاء فاتورة بيع فعلية داخل atomic
  const saleInvoice = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-TEST-P2-1',
    customerId: customer.id,
    customerName: customer.name,
    customerShop: customer.shopName,
    date: new Date().toISOString(),
    currency: 'USD',
    exchangeRate: 15000,
    items: [
      {
        productId: product.id,
        productName: product.name,
        unit: 'كرتونة',
        priceType: 'carton',
        cartons: 2,
        pieces: 0,
        piecesPerCarton: 20,
        totalPieces: 40,
        unitPrice: 15,
        itemTotal: 30,
      },
    ],
    discount: 0,
    subtotal: 30,
    finalTotal: 30,
    paidAmount: 10, // سداد جزئي 10$ وباقي دين 20$
    remainingDebt: 20,
  });

  assert(saleInvoice !== undefined && saleInvoice.id !== '', 'Sale invoice created successfully');

  // التحقق من استهلاك المخزون (100 - 40 = 60)
  const productAfterSale = LocalDatabase.getProducts().find((it) => it.id === product.id);
  assert(productAfterSale?.totalPiecesInStock === 60, 'Stock reduced exactly from 100 to 60');

  // التحقق من استهلاك دفعة المخزون بدقة (100 - 40 = 60)
  const productBatches = LocalDatabase.getInventoryBatches().filter((b) => b.productId === product.id);
  const remainingBatchPieces = productBatches.reduce((sum, b) => sum + b.remainingPieces, 0);
  assert(remainingBatchPieces === 60, 'Inventory batches sum strictly matches product total stock (60 pieces)');

  // التحقق من تحديث رصيد دين العميل (20$)
  const custBalance = LocalDatabase.getCustomerDualBalance(customer.id);
  assert(custBalance.usd === 20, `Customer USD debt updated accurately to 20$ (got ${custBalance.usd}$)`);

  // تفريغ ومطابقة سجلات SQLite الحقيقية
  await LocalDatabase.flush();
  const dbInvoiceCheck = await db.query('SELECT finalTotal, paidAmount, remainingDebt FROM invoices WHERE id = ?;', [
    saleInvoice.id,
  ]);
  assert(dbInvoiceCheck.values.length === 1, 'Invoice physically exists in SQLite table');
  assert(Number(dbInvoiceCheck.values[0].finalTotal) === 30, 'SQLite invoice finalTotal matches 30$');
  assert(Number(dbInvoiceCheck.values[0].paidAmount) === 10, 'SQLite invoice paidAmount matches 10$');
  assert(Number(dbInvoiceCheck.values[0].remainingDebt) === 20, 'SQLite invoice remainingDebt matches 20$');

  // 5. اختبار حظر الرصيد السالب للمخزون (Zero Negative Stock Protection)
  console.log('\n--- TEST 5: Negative Stock Prohibition & Complete Reversion ---');
  let negativeStockError = false;
  try {
    LocalDatabase.createInvoice({
      invoiceNumber: 'INV-TEST-P2-OVER',
      customerId: customer.id,
      customerName: customer.name,
      customerShop: customer.shopName,
      date: new Date().toISOString(),
      currency: 'USD',
      exchangeRate: 15000,
      items: [
        {
          productId: product.id,
          productName: product.name,
          unit: 'كرتونة',
          priceType: 'carton',
          cartons: 10, // 200 قطعة بينما المتوفر 60 فقط!
          pieces: 0,
          piecesPerCarton: 20,
          totalPieces: 200,
          unitPrice: 15,
          itemTotal: 150,
        },
      ],
      discount: 0,
      subtotal: 150,
      finalTotal: 150,
      paidAmount: 150,
      remainingDebt: 0,
    });
  } catch (err: any) {
    negativeStockError = true;
    assert(err.message.includes('المتوفر') || err.message.includes('لا يكفي'), 'Negative stock error prevented invoice creation');
  }

  assert(negativeStockError === true, 'Attempt to create invoice with excess quantity was strictly rejected');
  const stockAfterRejection = LocalDatabase.getProducts().find((it) => it.id === product.id)?.totalPiecesInStock;
  assert(stockAfterRejection === 60, `Stock remained strictly 60 pieces without negative drift (got ${stockAfterRejection})`);

  // 6. اختبار المعاملات الذرية المتداخلة (Nested Atomic Transactions)
  console.log('\n--- TEST 6: Nested Atomic Transactions Safety ---');
  const productA = LocalDatabase.addProduct({
    name: 'صنف أ معاملة متداخلة',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 5,
    sellingPrice: 8,
    totalPiecesInStock: 50,
  });

  const productB = LocalDatabase.addProduct({
    name: 'صنف ب معاملة متداخلة',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 7,
    sellingPrice: 12,
    totalPiecesInStock: 50,
  });

  let nestedFailed = false;
  try {
    LocalDatabase.atomic(() => {
      // العملية الخارجية 1
      const pList = LocalDatabase.getProducts();
      const pa = pList.find((p) => p.id === productA.id);
      if (pa) {
        pa.totalPiecesInStock = 40;
        LocalDatabase.saveProducts(pList);
      }

      // معاملة متداخلة تفشل
      LocalDatabase.atomic(() => {
        const pb = pList.find((p) => p.id === productB.id);
        if (pb) {
          pb.totalPiecesInStock = 20;
          LocalDatabase.saveProducts(pList);
        }
        throw new Error('فشل داخل المعاملة المتداخلة');
      });
    });
  } catch (err) {
    nestedFailed = true;
  }

  assert(nestedFailed === true, 'Nested transaction exception triggered root rollback');
  const paAfter = LocalDatabase.getProducts().find((p) => p.id === productA.id)?.totalPiecesInStock;
  const pbAfter = LocalDatabase.getProducts().find((p) => p.id === productB.id)?.totalPiecesInStock;
  assert(paAfter === 50, `Outer product stock rolled back to 50 (got ${paAfter})`);
  assert(pbAfter === 50, `Inner product stock rolled back to 50 (got ${pbAfter})`);

  // تنظيف شامل
  LocalDatabase.deleteInvoice(saleInvoice.id);
  LocalDatabase.deleteCustomer(customer.id);
  LocalDatabase.deleteProduct(product.id);
  LocalDatabase.deleteProduct(productA.id);
  LocalDatabase.deleteProduct(productB.id);
  await LocalDatabase.flush();

  console.log('\n============================================================');
  console.log('🏁 PHASE 2 ATOMICITY & SQLITE AUDIT PASSED 100%! ✓');
  console.log('============================================================\n');
}

runPhase2Tests().catch((err) => {
  console.error('Fatal Phase 2 test error:', err);
  process.exit(1);
});
