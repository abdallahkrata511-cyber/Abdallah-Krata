import {
  Product,
  InventoryBatch,
  Invoice,
  PurchaseInvoice,
  GoodsWithdrawal,
  InventoryMigrationReport,
  InventoryMigrationItemReport,
} from '../types';

export interface ReconcileOpeningBatchesInput {
  products: Product[];
  batches: InventoryBatch[];
  invoices: Invoice[];
  purchases: PurchaseInvoice[];
  goodsWithdrawals: GoodsWithdrawal[];
  exchangeRate: number;
  backupCreated?: boolean;
  backupVerified?: boolean;
}

export interface ReconcileOpeningBatchesResult {
  batches: InventoryBatch[];
  changed: boolean;
  report: InventoryMigrationReport;
}

/**
 * ترحيل ومزامنة دفعات الرصيد الافتتاحي للمخزون بأمان تام (دون حذف أي بيانات أو تعديل المعرفات أو التكاليف التاريخية).
 * - يعالج حالة تعديل كميات الأصناف من الواجهة قبل إصلاح مزامنة inventory_batches.
 * - يحافظ على التكلفة التاريخية والعملة وسعر الصرف وتاريخ الدفعة الأصلية 100%.
 * - في الحالات المعقدة التي توجد فيها مبيعات/مشتريات أو تعدد دفعات غير آمن: لا يخمن ولا يحذف، بل يسجل الصنف في unfixableItems.
 */
export function reconcileOpeningBatchesSafely(
  input: ReconcileOpeningBatchesInput
): ReconcileOpeningBatchesResult {
  const {
    products,
    batches,
    invoices,
    purchases,
    goodsWithdrawals,
    exchangeRate,
    backupCreated = true,
    backupVerified = true,
  } = input;

  const rate = exchangeRate > 0 ? exchangeRate : 15000;
  const nowIso = new Date().toISOString();

  // Deep clone batches so caller's array/objects are never mutated in-place unexpectedly
  const updatedBatches: InventoryBatch[] = batches.map((b) => ({ ...b }));

  const invoiceProductIds = new Set<string>();
  for (const inv of invoices) {
    for (const it of inv.items || []) {
      if (it.productId) invoiceProductIds.add(it.productId);
    }
  }

  const purchaseProductIds = new Set<string>();
  for (const pur of purchases) {
    for (const it of pur.items || []) {
      if (it.productId) purchaseProductIds.add(it.productId);
    }
  }

  const withdrawalProductIds = new Set<string>();
  for (const gw of goodsWithdrawals) {
    if (gw.productId) withdrawalProductIds.add(gw.productId);
  }

  let changed = false;
  let matchedCount = 0;
  let reconciledCount = 0;
  let createdBatchesCount = 0;
  const unfixableItems: InventoryMigrationItemReport[] = [];

  for (const prod of products) {
    const prodBatches = updatedBatches.filter((b) => b.productId === prod.id);
    const previousBatchesRemaining = prodBatches.reduce(
      (sum, b) => sum + (Number(b.remainingPieces) || 0),
      0
    );
    const productStock = prod.totalPiecesInStock;

    // 1. Validate integrity of product numbers (never invent or mask invalid negative values)
    const isStockValid =
      typeof productStock === 'number' && Number.isFinite(productStock) && productStock >= 0;
    const ppc = prod.piecesPerCarton;
    const isPpcValid = typeof ppc === 'number' && Number.isFinite(ppc) && ppc >= 1;
    const isCostValid =
      typeof prod.purchaseCost === 'number' &&
      Number.isFinite(prod.purchaseCost) &&
      prod.purchaseCost >= 0;

    if (!isStockValid || !isPpcValid || !isCostValid) {
      unfixableItems.push({
        productId: prod.id,
        productName: prod.name,
        previousProductStock: Number(productStock) || 0,
        previousBatchesRemaining,
        finalProductStock: Number(productStock) || 0,
        finalBatchesRemaining: previousBatchesRemaining,
        action: 'unfixable_skipped',
        reason: 'بيانات الصنف تحتوي على كمية أو عدد قطع بالكرتونة أو تكلفة غير صالحة.',
      });
      continue;
    }

    const hasHistoricalMovements =
      invoiceProductIds.has(prod.id) ||
      purchaseProductIds.has(prod.id) ||
      withdrawalProductIds.has(prod.id);

    // 2. Already reconciled
    if (previousBatchesRemaining === productStock) {
      // Even when remainingPieces already matches, align stale quantityTotalPieces on single unconsumed opening batch if no movements exist
      if (
        !hasHistoricalMovements &&
        prodBatches.length === 1 &&
        prodBatches[0].supplierId === 'opening_stock' &&
        (prodBatches[0].quantityTotalPieces !== productStock ||
          prodBatches[0].productName !== prod.name)
      ) {
        prodBatches[0].quantityTotalPieces = productStock;
        prodBatches[0].productName = prod.name;
        changed = true;
      }
      matchedCount++;
      continue;
    }

    // 3. No batches exist yet, product has stock > 0 and no conflicting history -> create one opening batch
    if (prodBatches.length === 0 && !hasHistoricalMovements && productStock > 0) {
      updatedBatches.push({
        id: `batch_init_${prod.id}`,
        productId: prod.id,
        productName: prod.name,
        supplierId: 'opening_stock',
        supplierName: 'رصيد افتتاحي للمستودع',
        date: prod.createdAt || nowIso,
        quantityTotalPieces: productStock,
        remainingPieces: productStock,
        unitCost: prod.purchaseCost,
        currency: prod.costCurrency || 'SYP',
        exchangeRate: rate,
        notes: 'دفعة الرصيد الافتتاحي للصنف (مزامنة آمنة)',
        createdAt: prod.createdAt || nowIso,
      });
      changed = true;
      createdBatchesCount++;
      continue;
    }

    // 4. Single opening/unlinked batch with no sales/purchases/withdrawals -> update remaining & total in place
    if (
      prodBatches.length === 1 &&
      !hasHistoricalMovements &&
      (prodBatches[0].supplierId === 'opening_stock' || !prodBatches[0].purchaseInvoiceId)
    ) {
      const targetBatch = prodBatches[0];
      targetBatch.quantityTotalPieces = productStock;
      targetBatch.remainingPieces = productStock;
      targetBatch.productName = prod.name;
      // Strictly preserve id, unitCost, currency, exchangeRate, date, createdAt!
      changed = true;
      reconciledCount++;
      continue;
    }

    // 5. Complex / historical case -> never guess or overwrite purchase/FIFO history
    unfixableItems.push({
      productId: prod.id,
      productName: prod.name,
      previousProductStock: productStock,
      previousBatchesRemaining,
      finalProductStock: productStock,
      finalBatchesRemaining: previousBatchesRemaining,
      action: 'unfixable_skipped',
      reason: hasHistoricalMovements
        ? 'الصنف مرتبط بفواتير مبيعات أو مشتريات أو مسحوبات؛ لم يتم التعديل التلقائي حفاظاً على تاريخ الدفعات (يرجى المراجعة عبر الجرد الفعلي).'
        : `تعدد الدفعات (${prodBatches.length}) مع عدم تطابق الرصيد؛ تم التخطي الآمن دون حذف أي دفعة.`,
    });
  }

  const notes: string[] = [
    `تم فحص ${products.length} صنفاً: ${matchedCount} متطابق مسبقاً، ${reconciledCount} تم ترحيل رصيده الافتتاحي، ${createdBatchesCount} تم إنشاء دفعة افتتاحية له.`,
  ];
  if (unfixableItems.length > 0) {
    notes.push(
      `يوجد ${unfixableItems.length} صنف لم يُعدّل تلقائياً لتجنب التخمين وحماية الدفعات التاريخية.`
    );
  }

  return {
    batches: updatedBatches,
    changed,
    report: {
      version: 4,
      executedAt: nowIso,
      backupCreated,
      backupVerified,
      totalProductsChecked: products.length,
      matchedCount,
      reconciledCount,
      createdBatchesCount,
      unfixableItems,
      notes,
    },
  };
}
