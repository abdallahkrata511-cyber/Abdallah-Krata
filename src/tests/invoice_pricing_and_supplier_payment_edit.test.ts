import assert from 'assert';
import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { formatInvoiceItemPrice } from '../utils/pricing';
import { InvoiceItem } from '../types';

async function runTests() {
  console.log('============================================================');
  console.log('🧪 TESTING INVOICE UNIT PRICING & SUPPLIER PAYMENT EDIT');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // Initialize isolated SQLite database
  await SqliteService.initInMemoryDatabase();

  // =========================================================================
  // SECTION 1: INVOICE UNIT PRICING DISPLAY RULES (المرحلة الثانية)
  // =========================================================================
  console.log('--- TEST 1: Unit Price for Pieces-Only Sale (0 Cartons + 4 Pieces) ---');
  // سعر الكرتونة: 240,000 ليرة، القطع بالكرتونة: 12، المباع: 4 قطع
  // سعر القطعة: 240,000 ÷ 12 = 20,000 ليرة، الإجمالي: 80,000 ليرة
  const piecesOnlyItem: InvoiceItem = {
    productId: 'test_prod_1',
    productName: 'شيبس العطايا المالح',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    cartons: 0,
    pieces: 4,
    totalPieces: 4,
    unitPrice: 240000,
    priceType: 'carton',
    itemTotal: 80000,
  };

  const pInfo1 = formatInvoiceItemPrice(piecesOnlyItem);
  assert.strictEqual(pInfo1.isPiecesOnly, true, 'Identified as pieces-only sale');
  assert.strictEqual(pInfo1.piecePrice, 20000, 'Derived piece price is exactly 20,000 SYP');
  assert.strictEqual(pInfo1.effectiveUnitPrice, 20000, 'Effective unit price matches piece price 20,000');
  assert.strictEqual(pInfo1.unitPriceLabel, '20,000', 'Unit price column displays 20,000 instead of carton price 240,000');
  assert.strictEqual(pInfo1.quantityLabel, '4 ق', 'Quantity label displays 4 pieces');
  assert.strictEqual(pInfo1.detailedMathLabel, '4 ق × 20,000', 'Detailed math shows 4 ق × 20,000');
  console.log('✓ [PASS] Zero cartons + 4 pieces displays unit price 20,000 and total 80,000');

  console.log('\n--- TEST 2: Unit Price for Cartons-Only Sale (1 Carton + 0 Pieces) ---');
  // 1 كرتونة بسعر 240,000، الإجمالي 240,000
  const cartonsOnlyItem: InvoiceItem = {
    productId: 'test_prod_1',
    productName: 'شيبس العطايا المالح',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    cartons: 1,
    pieces: 0,
    totalPieces: 12,
    unitPrice: 240000,
    priceType: 'carton',
    itemTotal: 240000,
  };

  const pInfo2 = formatInvoiceItemPrice(cartonsOnlyItem);
  assert.strictEqual(pInfo2.isCartonsOnly, true, 'Identified as cartons-only sale');
  assert.strictEqual(pInfo2.effectiveUnitPrice, 240000, 'Effective unit price is 240,000');
  assert.strictEqual(pInfo2.unitPriceLabel, '240,000', 'Unit price column displays 240,000');
  assert.strictEqual(pInfo2.quantityLabel, '1 كرتونة', 'Quantity label is 1 كرتونة');
  console.log('✓ [PASS] 1 carton displays unit price 240,000 and total 240,000');

  console.log('\n--- TEST 3: Unit Price for Mixed Sale (1 Carton + 4 Pieces) ---');
  // 1 كرتونة و 4 قطع: الإجمالي 240,000 + 80,000 = 320,000
  const mixedItem: InvoiceItem = {
    productId: 'test_prod_1',
    productName: 'شيبس العطايا المالح',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    cartons: 1,
    pieces: 4,
    totalPieces: 16,
    unitPrice: 240000,
    priceType: 'carton',
    itemTotal: 320000,
  };

  const pInfo3 = formatInvoiceItemPrice(mixedItem);
  assert.strictEqual(pInfo3.isMixed, true, 'Identified as mixed cartons and pieces sale');
  assert.strictEqual(pInfo3.cartonPrice, 240000, 'Carton price is 240,000');
  assert.strictEqual(pInfo3.piecePrice, 20000, 'Piece price is 20,000');
  assert.strictEqual(pInfo3.quantityLabel, '1 ك + 4 ق', 'Quantity label displays both units');
  assert.ok(pInfo3.unitPriceLabel.includes('240,000') && pInfo3.unitPriceLabel.includes('20,000'), 'Both unit prices shown clearly in unit price label');
  assert.strictEqual(pInfo3.detailedMathLabel, '(1 ك × 240,000) + (4 ق × 20,000)', 'Detailed math clarifies both portions');
  console.log('✓ [PASS] 1 carton + 4 pieces displays both unit prices and total 320,000');

  console.log('\n--- TEST 4: Product with Independent Piece Price ---');
  // منتج له سعر مستقل للقطعة (مثلاً 25,000 بدلاً من ناتج القسمة 20,000)
  const customPiecePriceItem: InvoiceItem = {
    productId: 'test_prod_custom',
    productName: 'صنف تسعير خاص',
    unit: 'طرد',
    piecesPerCarton: 10,
    cartons: 0,
    pieces: 3,
    totalPieces: 3,
    unitPrice: 200000, // ناتج القسمة 20,000
    piecePrice: 25000, // السعر المستقل المعتمد 25,000
    priceType: 'piece',
    itemTotal: 75000,
  };

  const pInfo4 = formatInvoiceItemPrice(customPiecePriceItem);
  assert.strictEqual(pInfo4.piecePrice, 25000, 'Custom piece price 25,000 is strictly respected over division');
  assert.strictEqual(pInfo4.effectiveUnitPrice, 25000, 'Effective unit price is 25,000');
  assert.strictEqual(pInfo4.unitPriceLabel, '25,000', 'Unit price label shows 25,000');
  console.log('✓ [PASS] Independent piece price strictly respected over division');

  // =========================================================================
  // SECTION 2: SUPPLIER PAYMENT EDITING & CASHBOX AUDIT (المرحلة الخامسة)
  // =========================================================================
  console.log('\n--- TEST 5: Edit Supplier Payment & Cashbox Difference Audit ---');
  // 1. تسجيل مورد وصنف بفاتورة بقيمة 1,500$
  const testProd = LocalDatabase.addProduct({
    name: 'زيت دوار الشمس للاختبار',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 15,
    sellingPrice: 20,
    totalPiecesInStock: 0,
  });

  const testSupplier = LocalDatabase.addSupplier({
    name: 'مورد اختبار الدفعات والتعديل',
    company: 'الخير للتوريدات',
    phone: '0977889900',
    initialDebt: 0,
    currency: 'USD',
  });

  const purchaseInv = LocalDatabase.createPurchaseInvoice({
    invoiceNumber: 'PUR-EDIT-TEST-01',
    supplierId: testSupplier.id,
    supplierName: testSupplier.name,
    date: new Date().toISOString(),
    currency: 'USD',
    invoiceExchangeRate: 15000,
    items: [
      {
        productId: testProd.id,
        productName: testProd.name,
        unit: 'كرتونة',
        piecesPerCarton: 12,
        cartons: 100,
        pieces: 0,
        totalPieces: 1200,
        costPerCarton: 15,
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
    paidAmount: 0,
    paidUSD: 0,
    paidSYP: 0,
    paidSYPConvertedToUSD: 0,
    totalPaidEquivalentUSD: 0,
    supplierCreditUSD: 0,
    remainingDebtUSD: 1500,
    remainingDebt: 1500,
  });

  // فحص رصيد المورد الأولي: 1,500$
  let suppBalance = LocalDatabase.getSupplierDualBalance(testSupplier.id);
  assert.strictEqual(suppBalance.usd, 1500, 'Supplier initial debt is $1,500');

  // حفظ رصيد الصندوق قبل أي دفعة
  const cashBeforePay = LocalDatabase.getCashBoxSummary();
  const initialCashOutUSD = cashBeforePay.supplierPaymentsOutUSD || 0;

  // 2. تسجيل دفعة أولية بقيمة 500$
  const paymentTx = LocalDatabase.addSupplierTransaction({
    supplierId: testSupplier.id,
    supplierName: testSupplier.name,
    type: 'payment',
    amount: 500,
    currency: 'USD',
    date: '2026-03-01T10:00:00.000Z',
    notes: 'سداد دفعة أولية كاش',
  });

  suppBalance = LocalDatabase.getSupplierDualBalance(testSupplier.id);
  assert.strictEqual(suppBalance.usd, 1000, 'Supplier debt reduced by 500$ to 1,000$');

  let cashAfterPay = LocalDatabase.getCashBoxSummary();
  assert.strictEqual(
    cashAfterPay.supplierPaymentsOutUSD - initialCashOutUSD,
    500,
    'USD Cashbox paid exactly 500$ to supplier'
  );

  // 3. تعديل الدفعة من 500$ إلى 400$
  // يجب أن يعود الفرق 100$ إلى صندوق الدولار، ويصبح رصيد المورد 1,100$
  LocalDatabase.updateSupplierTransaction({
    ...paymentTx,
    amount: 400,
    notes: 'تعديل السداد إلى 400 دولار',
  });

  suppBalance = LocalDatabase.getSupplierDualBalance(testSupplier.id);
  assert.strictEqual(suppBalance.usd, 1100, 'Supplier debt updated accurately to 1,100$ after payment decrease');

  let cashAfterEdit = LocalDatabase.getCashBoxSummary();
  assert.strictEqual(
    cashAfterEdit.supplierPaymentsOutUSD - initialCashOutUSD,
    400,
    'USD Cashbox out updated to 400$ (100$ difference returned to cashbox)'
  );
  console.log('✓ [PASS] Supplier payment edited from $500 to $400: debt updated to $1,100 and $100 returned to cashbox');

  // 4. تعديل الدفعة مرة ثانية إلى 450$ للتأكد من عدم تضاعف الأثر (No Double-counting)
  LocalDatabase.updateSupplierTransaction({
    ...paymentTx,
    amount: 450,
    notes: 'تعديل ثانٍ إلى 450 دولار',
  });

  suppBalance = LocalDatabase.getSupplierDualBalance(testSupplier.id);
  assert.strictEqual(suppBalance.usd, 1050, 'Supplier debt updated strictly to 1,050$ without double-counting');

  let cashAfterSecondEdit = LocalDatabase.getCashBoxSummary();
  assert.strictEqual(
    cashAfterSecondEdit.supplierPaymentsOutUSD - initialCashOutUSD,
    450,
    'Cashbox reflects strictly 450$ total out'
  );
  console.log('✓ [PASS] Repeated payment edit to $450: debt is strictly $1,050 with zero duplication');

  // 5. تعديل دفعة بالليرة السورية ومطابقة الصندوق
  const paymentSYP = LocalDatabase.addSupplierTransaction({
    supplierId: testSupplier.id,
    supplierName: testSupplier.name,
    type: 'payment',
    amount: 750000,
    currency: 'SYP',
    date: '2026-03-02T10:00:00.000Z',
    exchangeRate: 15000,
    notes: 'سداد بالليرة السورية',
  });

  suppBalance = LocalDatabase.getSupplierDualBalance(testSupplier.id);
  assert.strictEqual(suppBalance.syp, -750000, 'Supplier SYP balance reflects 750,000 SYP payment');

  // تعديل دفعة الليرة إلى 600,000 ليرة
  LocalDatabase.updateSupplierTransaction({
    ...paymentSYP,
    amount: 600000,
    notes: 'تعديل دفعة الليرة إلى 600,000',
  });

  suppBalance = LocalDatabase.getSupplierDualBalance(testSupplier.id);
  assert.strictEqual(suppBalance.syp, -600000, 'Supplier SYP balance updated to 600,000 SYP');
  console.log('✓ [PASS] SYP supplier payment edited accurately from 750,000 to 600,000');

  // تنظيف الاختبار
  LocalDatabase.deleteSupplierTransaction(paymentTx.id);
  LocalDatabase.deleteSupplierTransaction(paymentSYP.id);
  LocalDatabase.deletePurchaseInvoice(purchaseInv.id);
  LocalDatabase.deleteSupplier(testSupplier.id);
  LocalDatabase.deleteProduct(testProd.id);

  console.log('\n============================================================');
  console.log('🏁 ALL INVOICE PRICING & SUPPLIER PAYMENT EDIT TESTS PASSED 100%! ✓');
  console.log('============================================================\n');
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
