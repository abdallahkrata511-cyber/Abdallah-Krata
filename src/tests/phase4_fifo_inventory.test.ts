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

async function runPhase4Tests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING PHASE 4: FIFO INVENTORY COSTING & BATCH AUDIT');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  // تهيئة قاعدة البيانات المعزولة
  await SqliteService.initInMemoryDatabase();

  const customer = LocalDatabase.addCustomer({
    name: 'عميل تدقيق دفعات',
    phone: '0966666666',
    shopName: 'بقالية الدفعات',
    address: 'شارع المخزون',
    initialDebt: 0,
    currency: 'USD',
  });

  const product = LocalDatabase.addProduct({
    name: 'تونة العطايا الممتازة',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    costCurrency: 'USD',
    purchaseCost: 10,
    sellingPrice: 15,
    totalPiecesInStock: 0,
  });

  // 1. إنشاء دفعتين شراء بتكاليف مختلفة
  console.log('--- TEST 1: Multiple Batches with Different Purchase Costs ---');
  const batches = LocalDatabase.getInventoryBatches();
  const batch1Id = 'batch_fifo_1_' + Date.now();
  const batch2Id = 'batch_fifo_2_' + Date.now();

  batches.push({
    id: batch1Id,
    productId: product.id,
    productName: product.name,
    supplierId: 'supp_1',
    supplierName: 'مورد تونة 1',
    date: '2026-01-01T00:00:00.000Z',
    quantityTotalPieces: 50,
    remainingPieces: 50,
    unitCost: 10, // $1.00 per piece ($10 per carton of 10)
    currency: 'USD',
    exchangeRate: 15000,
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  batches.push({
    id: batch2Id,
    productId: product.id,
    productName: product.name,
    supplierId: 'supp_2',
    supplierName: 'مورد تونة 2',
    date: '2026-02-01T00:00:00.000Z',
    quantityTotalPieces: 50,
    remainingPieces: 50,
    unitCost: 12, // $1.20 per piece ($12 per carton of 10)
    currency: 'USD',
    exchangeRate: 15000,
    createdAt: '2026-02-01T00:00:00.000Z',
  });

  LocalDatabase.saveInventoryBatches(batches);
  LocalDatabase.updateProductStock(product.id, 100);

  const initialProd = LocalDatabase.getProducts().find((p) => p.id === product.id);
  assert(initialProd?.totalPiecesInStock === 100, 'Total product stock initialized to 100');

  // 2. بيع 70 قطعة (7 كراتين) واستهلاك FIFO الصارم
  console.log('\n--- TEST 2: Strict FIFO Consumption across Multiple Batches ---');
  const invoice = LocalDatabase.createInvoice({
    invoiceNumber: 'INV-FIFO-1',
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
        cartons: 7,
        pieces: 0,
        piecesPerCarton: 10,
        totalPieces: 70,
        unitPrice: 15,
        itemTotal: 105,
      },
    ],
    discount: 0,
    subtotal: 105,
    finalTotal: 105,
    paidAmount: 105,
    remainingDebt: 0,
  });

  const b1AfterSale = LocalDatabase.getInventoryBatches().find((b) => b.id === batch1Id);
  const b2AfterSale = LocalDatabase.getInventoryBatches().find((b) => b.id === batch2Id);
  assert(b1AfterSale?.remainingPieces === 0, 'Batch 1 completely exhausted (0 remaining)');
  assert(b2AfterSale?.remainingPieces === 30, 'Batch 2 partially consumed (30 remaining of 50)');

  // التحقق من تكلفة البضاعة المباعة COGS: (50 * 1.0) + (20 * 1.2) = 50 + 24 = $74
  const itemAtSale = invoice.items[0];
  assert(itemAtSale.totalCostAtSale === 74, `COGS correctly calculated via FIFO: $74 (got ${itemAtSale.totalCostAtSale})`);
  assert(itemAtSale.profitAtSale === 31, `Gross profit correctly matches $31 (105 - 74 = ${itemAtSale.profitAtSale})`);

  // التحقق من تماسك إجمالي المخزون مع مجموع الدفعات
  const prodAfterSale = LocalDatabase.getProducts().find((p) => p.id === product.id);
  const batchesSumAfterSale = [b1AfterSale!, b2AfterSale!].reduce((s, b) => s + b.remainingPieces, 0);
  assert(prodAfterSale?.totalPiecesInStock === 30, 'Product stock is exactly 30');
  assert(batchesSumAfterSale === prodAfterSale?.totalPiecesInStock, 'Batches sum strictly equals product stock (30 pieces)');

  // 3. تعديل الفاتورة إلى 40 قطعة والتحقق من عكس الدفعة وإعادة الاستهلاك بدقة
  console.log('\n--- TEST 3: Invoice Edit (Restoration & Re-allocation of Batches) ---');
  LocalDatabase.updateInvoice({
    ...invoice,
    items: [
      {
        ...invoice.items[0],
        cartons: 4,
        totalPieces: 40,
        itemTotal: 60,
      },
    ],
    subtotal: 60,
    finalTotal: 60,
    paidAmount: 60,
  });

  const b1AfterEdit = LocalDatabase.getInventoryBatches().find((b) => b.id === batch1Id);
  const b2AfterEdit = LocalDatabase.getInventoryBatches().find((b) => b.id === batch2Id);
  assert(b1AfterEdit?.remainingPieces === 10, 'Batch 1 has 10 remaining pieces (40 consumed out of 50)');
  assert(b2AfterEdit?.remainingPieces === 50, 'Batch 2 is completely unconsumed (50 remaining)');

  const prodAfterEdit = LocalDatabase.getProducts().find((p) => p.id === product.id);
  assert(prodAfterEdit?.totalPiecesInStock === 60, 'Product stock updated to 60');

  const updatedInv = LocalDatabase.getInvoices().find((i) => i.id === invoice.id);
  // تكلفة 40 قطعة من الدفعة الأولى بـ $1.0 = $40. ربح = 60 - 40 = $20
  assert(updatedInv?.items[0].totalCostAtSale === 40, `Updated COGS recalculated to $40 (got ${updatedInv?.items[0].totalCostAtSale})`);
  assert(updatedInv?.items[0].profitAtSale === 20, `Updated Profit recalculated to $20 (got ${updatedInv?.items[0].profitAtSale})`);

  // 4. حذف الفاتورة والتحقق من الاسترجاع الكامل للدفعات والمخزون
  console.log('\n--- TEST 4: Invoice Deletion & Complete Inventory Restoration ---');
  LocalDatabase.deleteInvoice(invoice.id);

  const b1AfterDel = LocalDatabase.getInventoryBatches().find((b) => b.id === batch1Id);
  const b2AfterDel = LocalDatabase.getInventoryBatches().find((b) => b.id === batch2Id);
  assert(b1AfterDel?.remainingPieces === 50, 'Batch 1 fully restored to 50 pieces');
  assert(b2AfterDel?.remainingPieces === 50, 'Batch 2 fully restored to 50 pieces');

  const prodAfterDel = LocalDatabase.getProducts().find((p) => p.id === product.id);
  assert(prodAfterDel?.totalPiecesInStock === 100, 'Product stock fully restored to 100 pieces');

  // تنظيف
  LocalDatabase.deleteCustomer(customer.id);
  LocalDatabase.deleteProduct(product.id);
  const remainingBatches = LocalDatabase.getInventoryBatches().filter(
    (b) => b.id !== batch1Id && b.id !== batch2Id
  );
  LocalDatabase.saveInventoryBatches(remainingBatches);
  await LocalDatabase.flush();

  console.log('\n============================================================');
  console.log('🏁 PHASE 4 FIFO INVENTORY & BATCH AUDIT PASSED 100%! ✓');
  console.log('============================================================\n');
}

runPhase4Tests().catch((err) => {
  console.error('Fatal Phase 4 test error:', err);
  process.exit(1);
});
