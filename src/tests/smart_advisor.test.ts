import { LocalDatabase } from '../services/db';
import { SmartAdvisorService } from '../services/smartAdvisor';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ FAILED: ${message}`);
    process.exit(1);
  }
  console.log(`✓ PASSED: ${message}`);
}

console.log('🧪 RUNNING SMART ADVISOR ENHANCED TESTS');
console.log('============================================================');

// 1. اختبار شمولية جميع الأصناف في allProducts
console.log('\n--- TEST 1: All analyzed products included in allProducts ---');
{
  const initialSummary = SmartAdvisorService.generateAdvisorSummary();
  const initialCount = initialSummary.totalProductsAnalyzed;
  assert(
    initialSummary.allProducts.length === initialCount,
    `allProducts length (${initialSummary.allProducts.length}) equals totalProductsAnalyzed (${initialCount})`
  );

  // إضافة صنف جديد بدون حركة
  const prodEmpty = LocalDatabase.addProduct({
    name: 'صنف بدون بيانات تجريبي',
    unit: 'طرد',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 10,
    totalPiecesInStock: 0,
  });

  // إضافة صنف ذو ربح متوسط (أقل من الحد القديم $25)
  const prodMedium = LocalDatabase.addProduct({
    name: 'صنف ذو ربح عادي',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 5,
    totalPiecesInStock: 50,
  });

  const updatedSummary = SmartAdvisorService.generateAdvisorSummary();
  assert(
    updatedSummary.allProducts.length === initialCount + 2,
    `allProducts contains newly added products (expected ${initialCount + 2}, got ${updatedSummary.allProducts.length})`
  );
  assert(
    updatedSummary.allProducts.some((p) => p.productId === prodEmpty.id),
    'Empty product found in allProducts'
  );
  assert(
    updatedSummary.allProducts.some((p) => p.productId === prodMedium.id),
    'Medium profit product found in allProducts'
  );

  // تنظيف
  LocalDatabase.deleteProduct(prodEmpty.id);
  LocalDatabase.deleteProduct(prodMedium.id);
}

// 2. اختبار عدم تصنيف صنف قليل/منعدم البيانات كراكد أو بحاجة شراء
console.log('\n--- TEST 2: Product with insufficient data not classified as dead stock or needs reorder ---');
{
  const emptyProd = LocalDatabase.addProduct({
    name: 'صنف بيانات غير كافية',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 10,
    totalPiecesInStock: 0,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const itemInAll = summary.allProducts.find((p) => p.productId === emptyProd.id);
  assert(itemInAll !== undefined, 'Item is present in allProducts');
  assert(itemInAll?.classifications.insufficientData === true, 'Classified as insufficientData');
  assert(itemInAll?.classifications.isDeadStock === false, 'Must NOT be classified as dead stock');
  assert(itemInAll?.classifications.needsReorder === false, 'Must NOT be classified as needs reorder');
  assert(
    !summary.deadStockProducts.some((p) => p.productId === emptyProd.id),
    'Item NOT present in deadStockProducts list'
  );
  assert(
    !summary.needsReorderProducts.some((p) => p.productId === emptyProd.id),
    'Item NOT present in needsReorderProducts list'
  );

  LocalDatabase.deleteProduct(emptyProd.id);
}

// 3. اختبار الصنف الراكد الحقيقي (لديه رصيد مخزون فعلي ولكن مبيعاته صفر)
console.log('\n--- TEST 3: Genuine dead stock with positive inventory and zero sales ---');
{
  const deadProd = LocalDatabase.addProduct({
    name: 'صنف راكد حقيقي',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 20,
    totalPiecesInStock: 80,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const item = summary.deadStockProducts.find((p) => p.productId === deadProd.id);
  assert(item !== undefined, 'Identified in deadStockProducts');
  assert(item?.classifications.isDeadStock === true, 'Classification isDeadStock is true');
  assert(item?.recommendation.action === 'reduce', 'Action is reduce for dead stock');
  assert(item?.currentStockPieces === 80, 'Stock is verified positive');

  LocalDatabase.deleteProduct(deadProd.id);
}

// 4. اختبار الصنف الذي يحتاج شراء حقيقي (له مبيعات فعلية ومخزونه يوشك على النفاد)
console.log('\n--- TEST 4: Genuine needs reorder item with real sales and stock <= 7 days ---');
{
  const reorderProd = LocalDatabase.addProduct({
    name: 'صنف بحاجة شراء سريع',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 10,
    sellingPrice: 15,
    totalPiecesInStock: 155, // 15 كرتونة و 5 قطع، بعد بيع 15 كرتونة يتبقى 5 قطع فقط (تكفي < 7 أيام)
  });

  const customer = LocalDatabase.addCustomer({
    name: 'زبون تجريبي للاستشارة',
    shopName: 'محل تجريبي',
    phone: '0900000000',
    address: 'دمشق',
    currency: 'USD',
    initialDebt: 0,
  });

  // فاتورة بيع خلال الأسبوع الماضي
  LocalDatabase.createInvoice({
    invoiceNumber: 'INV-TEST-ADVISOR',
    customerId: customer.id,
    customerName: customer.name,
    date: new Date().toISOString(),
    currency: 'USD',
    exchangeRate: 15000,
    items: [
      {
        productId: reorderProd.id,
        productName: reorderProd.name,
        unit: 'كرتونة',
        priceType: 'carton',
        cartons: 15,
        pieces: 0,
        piecesPerCarton: 10,
        totalPieces: 150,
        unitPrice: 15,
        itemTotal: 225,
      },
    ],
    discount: 0,
    subtotal: 225,
    finalTotal: 225,
    paidAmount: 225,
    remainingDebt: 0,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const item = summary.needsReorderProducts.find((p) => p.productId === reorderProd.id);
  assert(item !== undefined, 'Product identified in needsReorderProducts');
  assert(item?.classifications.needsReorder === true, 'needsReorder classification is true');
  assert(item?.recommendation.action === 'reorder', 'Action is reorder');
  assert((item?.recommendation.suggestedCartons ?? 0) > 0, 'Suggested cartons calculated');

  // تنظيف
  const invoices = LocalDatabase.getInvoices().filter((inv) => inv.customerId === customer.id);
  for (const inv of invoices) {
    LocalDatabase.deleteInvoice(inv.id);
  }
  LocalDatabase.deleteCustomer(customer.id);
  LocalDatabase.deleteProduct(reorderProd.id);
}

function createTestPurchase(data: any) {
  return LocalDatabase.createPurchaseInvoice({
    totalUSD: 0,
    totalSYP: 0,
    totalEquivalentUSD: 0,
    paidUSD: 0,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 0,
    remainingDebtUSD: 0,
    supplierCreditUSD: 0,
    ...data,
  } as any);
}

// 5. شراءان بالدولار مع مقارنة التكلفة والنسبة
console.log('\n--- TEST 5: Two purchases in USD (USD cost change comparison) ---');
{
  const supplier = LocalDatabase.addSupplier({
    name: 'مورد اختبار دولار',
    company: 'شركة تجربة دولار',
    phone: '0911111111',
    initialDebt: 0,
    currency: 'USD',
  });
  const product = LocalDatabase.addProduct({
    name: 'صنف اختبار شراء دولار',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 10,
    sellingPrice: 20,
    totalPiecesInStock: 0,
  });

  const pur1 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-USD-1',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 2 * 86400000).toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 10, // $10
      currency: 'USD',
      itemTotal: 50,
    }],
    subtotal: 50,
    discount: 0,
    finalTotal: 50,
    paidAmount: 50,
    remainingDebt: 0,
  });

  const pur2 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-USD-2',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 1 * 86400000).toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 12, // $12 (+20%)
      currency: 'USD',
      itemTotal: 60,
    }],
    subtotal: 60,
    discount: 0,
    finalTotal: 60,
    paidAmount: 60,
    remainingDebt: 0,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const metrics = summary.allProducts.find((p) => p.productId === product.id);

  assert(metrics !== undefined, 'USD Product found in advisor analysis');
  assert(metrics?.costTrend === 'increased', `USD costTrend is 'increased' (got ${metrics?.costTrend})`);
  assert(metrics?.costChangePercent === 20, `USD costChangePercent is 20% (got ${metrics?.costChangePercent})`);
  assert(metrics?.classifications.needsPriceReview === true, 'needsPriceReview triggered by increased cost');

  // تنظيف
  LocalDatabase.deletePurchaseInvoice(pur1.id);
  LocalDatabase.deletePurchaseInvoice(pur2.id);
  LocalDatabase.deleteSupplier(supplier.id);
  LocalDatabase.deleteProduct(product.id);
}

// 6. شراءان بالليرة مع اختلاف سعري الصرف
console.log('\n--- TEST 6: Two purchases in SYP with different exchange rates ---');
{
  const supplier = LocalDatabase.addSupplier({
    name: 'مورد اختبار ليرة',
    company: 'شركة تجربة ليرة',
    phone: '0922222222',
    initialDebt: 0,
    currency: 'SYP',
  });
  const product = LocalDatabase.addProduct({
    name: 'صنف اختبار شراء ليرة',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'SYP',
    purchaseCost: 150000,
    sellingPrice: 300000,
    totalPiecesInStock: 0,
  });

  // فاتورة سابقة: 150,000 ليرة بسعر صرف 15,000 = $10.00
  const pur1 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-SYP-1',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 2 * 86400000).toISOString(),
    currency: 'SYP',
    invoiceExchangeRate: 15000,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 150000,
      currency: 'SYP',
      exchangeRate: 15000,
      itemTotal: 750000,
    }],
    subtotal: 750000,
    discount: 0,
    finalTotal: 750000,
    paidAmount: 750000,
    remainingDebt: 0,
  });

  // فاتورة أحدث: 150,000 ليرة بسعر صرف 12,500 = $12.00 (+20% بالدولار)
  const pur2 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-SYP-2',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 1 * 86400000).toISOString(),
    currency: 'SYP',
    invoiceExchangeRate: 12500,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 150000,
      currency: 'SYP',
      exchangeRate: 12500,
      itemTotal: 750000,
    }],
    subtotal: 750000,
    discount: 0,
    finalTotal: 750000,
    paidAmount: 750000,
    remainingDebt: 0,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const metrics = summary.allProducts.find((p) => p.productId === product.id);

  assert(metrics !== undefined, 'SYP Product found in advisor analysis');
  assert(metrics?.costTrend === 'increased', `SYP rate shift costTrend is 'increased' (got ${metrics?.costTrend})`);
  assert(metrics?.costChangePercent === 20, `SYP rate shift costChangePercent is 20% (got ${metrics?.costChangePercent})`);
  assert(metrics?.classifications.needsPriceReview === true, 'needsPriceReview triggered by currency shift');

  // تنظيف
  LocalDatabase.deletePurchaseInvoice(pur1.id);
  LocalDatabase.deletePurchaseInvoice(pur2.id);
  LocalDatabase.deleteSupplier(supplier.id);
  LocalDatabase.deleteProduct(product.id);
}

// 7. شراء بالدولار وآخر بالليرة مع تساوي التكلفة بعد التحويل
console.log('\n--- TEST 7: One purchase in USD and one in SYP with equal cost after conversion ---');
{
  const supplier = LocalDatabase.addSupplier({
    name: 'مورد اختبار عملات متساوية',
    company: 'شركة تجربة عملات',
    phone: '0933333333',
    initialDebt: 0,
    currency: 'USD',
  });
  const product = LocalDatabase.addProduct({
    name: 'صنف اختبار تكلفة متساوية',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 10,
    sellingPrice: 15,
    totalPiecesInStock: 0,
  });

  // شراء أول بالليرة: 150,000 ليرة بسعر صرف 15,000 = $10.00
  const pur1 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-EQ-1',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 2 * 86400000).toISOString(),
    currency: 'SYP',
    invoiceExchangeRate: 15000,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 150000,
      currency: 'SYP',
      exchangeRate: 15000,
      itemTotal: 750000,
    }],
    subtotal: 750000,
    discount: 0,
    finalTotal: 750000,
    paidAmount: 750000,
    remainingDebt: 0,
  });

  // شراء ثانٍ بالدولار: 10 دولار تماماً
  const pur2 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-EQ-2',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 1 * 86400000).toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 10, // $10.00
      currency: 'USD',
      itemTotal: 50,
    }],
    subtotal: 50,
    discount: 0,
    finalTotal: 50,
    paidAmount: 50,
    remainingDebt: 0,
  });

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const metrics = summary.allProducts.find((p) => p.productId === product.id);

  assert(metrics !== undefined, 'Product found in advisor analysis');
  assert(metrics?.costTrend === 'stable', `costTrend is 'stable' after equal conversion (got ${metrics?.costTrend})`);
  assert(metrics?.costChangePercent === 0, `costChangePercent is 0% (got ${metrics?.costChangePercent})`);

  // تنظيف
  LocalDatabase.deletePurchaseInvoice(pur1.id);
  LocalDatabase.deletePurchaseInvoice(pur2.id);
  LocalDatabase.deleteSupplier(supplier.id);
  LocalDatabase.deleteProduct(product.id);
}

// 8. سعر صرف مفقود أو غير صالح
console.log('\n--- TEST 8: Missing or invalid exchange rate prevents false alerts ---');
{
  const supplier = LocalDatabase.addSupplier({
    name: 'مورد اختبار صرف غير صالح',
    company: 'شركة تجربة صرف',
    phone: '0944444444',
    initialDebt: 0,
    currency: 'SYP',
  });
  const product = LocalDatabase.addProduct({
    name: 'صنف اختبار صرف مفقود',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'SYP',
    purchaseCost: 100000,
    sellingPrice: 200000,
    totalPiecesInStock: 0,
  });

  // شراء أول صحيح بالدولار
  const pur1 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-INV-1',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 2 * 86400000).toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 10,
      currency: 'USD',
      itemTotal: 50,
    }],
    subtotal: 50,
    discount: 0,
    finalTotal: 50,
    paidAmount: 50,
    remainingDebt: 0,
  });

  // شراء ثانٍ بالليرة مع سعر صرف غير صالح (0 أو مفقود)
  const pur2 = createTestPurchase({
    invoiceNumber: 'PUR-TEST-INV-2',
    supplierId: supplier.id,
    supplierName: supplier.name,
    date: new Date(Date.now() - 1 * 86400000).toISOString(),
    currency: 'SYP',
    invoiceExchangeRate: 0,
    items: [{
      productId: product.id,
      productName: product.name,
      unit: 'كرتونة',
      piecesPerCarton: 10,
      cartons: 5,
      pieces: 0,
      totalPieces: 50,
      costPerCarton: 200000,
      currency: 'SYP',
      exchangeRate: 0,
      itemTotal: 1000000,
    }],
    subtotal: 1000000,
    discount: 0,
    finalTotal: 1000000,
    paidAmount: 1000000,
    remainingDebt: 0,
  });

  // اختبار الدالة المساعدة مباشرة
  const helperCostNull = SmartAdvisorService.getItemCartonCostUSD(pur2.items[0], pur2);
  assert(helperCostNull === null, 'getItemCartonCostUSD returns null for invalid rate 0');

  const summary = SmartAdvisorService.generateAdvisorSummary();
  const metrics = summary.allProducts.find((p) => p.productId === product.id);

  assert(metrics !== undefined, 'Product found in advisor analysis');
  assert(
    metrics?.costTrend === 'no_history',
    `costTrend is 'no_history' when exchange rate is invalid (got ${metrics?.costTrend})`
  );
  assert(metrics?.costChangePercent === undefined, 'costChangePercent is undefined when data invalid');

  // تنظيف
  LocalDatabase.deletePurchaseInvoice(pur1.id);
  LocalDatabase.deletePurchaseInvoice(pur2.id);
  LocalDatabase.deleteSupplier(supplier.id);
  LocalDatabase.deleteProduct(product.id);
}

console.log('\n============================================================');
console.log('🏁 ALL SMART ADVISOR ENHANCED TESTS PASSED 100%! ✓');
console.log('============================================================\n');
