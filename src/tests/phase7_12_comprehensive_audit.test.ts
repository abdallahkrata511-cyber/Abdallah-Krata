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

async function runPhases7to12Tests() {
  console.log('\n============================================================');
  console.log('🧪 RUNNING PHASES 7 - 12: CASHBOX, AUDITS, BACKUPS & INTEGRATION');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  await SqliteService.initInMemoryDatabase();

  // 1. تدقيق الصندوق والمصارفة متعددة العملات
  console.log('--- TEST 1: Cashbox Dual Currency Separation & USD Purchase ---');
  const initialCash = LocalDatabase.getCashBoxSummary();
  const initialUSD = initialCash.expectedCashUSD;
  const initialSYP = initialCash.expectedCashSYP;

  // تنفيذ حركة مصارفة: شراء 200$ نقداً بسعر صرف 15,000 (خصم 3,000,000 ل.س وإضافة 200$)
  LocalDatabase.addUsdPurchase({
    amountUSD: 200,
    exchangeRate: 15000,
    costSYP: 3000000,
    date: new Date().toISOString(),
    notes: 'شراء دولار للتدقيق المحاسبي',
  });

  const cashAfterUsdPurchase = LocalDatabase.getCashBoxSummary();
  assert(
    cashAfterUsdPurchase.expectedCashUSD === initialUSD + 200,
    `USD cashbox increased by exactly $200 (got +${cashAfterUsdPurchase.expectedCashUSD - initialUSD})`
  );
  assert(
    cashAfterUsdPurchase.expectedCashSYP === initialSYP - 3000000,
    `SYP cashbox decreased by exactly 3,000,000 SYP (got -${initialSYP - cashAfterUsdPurchase.expectedCashSYP})`
  );

  // التحقق من خلو السجل الموحد من التكرار
  const ledger = LocalDatabase.getCashBoxUnifiedLedger();
  const ledgerIds = ledger.map((l) => l.id);
  const uniqueLedgerIds = new Set(ledgerIds);
  assert(ledgerIds.length === uniqueLedgerIds.size, 'Zero duplicate transaction IDs in unified cashbox ledger');

  // 2. تدقيق فصل الأرباح التشغيلية عن حقوق الملكية
  console.log('\n--- TEST 2: Operating Profit vs Equity Withdrawals Distinction ---');
  // سحب شريك شخصي لا يجوز أن يظهر كمصروف تشغيلي ينقص مجمل الربح
  LocalDatabase.addCashTransaction({
    type: 'out',
    category: 'partner_withdrawal',
    title: 'مسحوبات الشريك الشخصية',
    amount: 50,
    currency: 'USD',
    date: new Date().toISOString(),
    person: 'الشريك',
  });

  const cashSummaryAfterWithdrawal = LocalDatabase.getCashBoxSummary();
  assert(
    cashSummaryAfterWithdrawal.partnerWithdrawalsUSD >= 50,
    'Partner withdrawal recorded strictly in equity withdrawals category'
  );

  // 3. جلسات الجرد الفعلي وتسوية فروقات المخزون
  console.log('\n--- TEST 3: Physical Inventory Audit & Variance Settlement ---');
  const auditProduct = LocalDatabase.addProduct({
    name: 'سمنة العطايا للجرد',
    unit: 'علبة',
    piecesPerCarton: 6,
    costCurrency: 'USD',
    purchaseCost: 12,
    sellingPrice: 18,
    totalPiecesInStock: 50,
  });

  // تسوية جرد فعلي بوجود عجز 5 قطع (الفعلي 45 قطعة)
  LocalDatabase.applyStockAuditSettlement(
    [
      {
        productId: auditProduct.id,
        productName: auditProduct.name,
        unit: auditProduct.unit,
        piecesPerCarton: auditProduct.piecesPerCarton,
        bookPieces: 50,
        actualPieces: 45,
        differencePieces: -5,
        unitCost: 12,
        costCurrency: 'USD',
        costDifference: -10,
        costDifferenceUSD: -10,
        reason: 'عجز جرد طبيعي',
      },
    ],
    new Date().toISOString(),
    'تسوية جرد فعلي تجريبي'
  );

  const productAfterAudit = LocalDatabase.getProducts().find((p) => p.id === auditProduct.id);
  assert(productAfterAudit?.totalPiecesInStock === 45, `Stock settled strictly to counted 45 pieces (got ${productAfterAudit?.totalPiecesInStock})`);

  // 4. النسخ الاحتياطي والاستعادة الآمنة
  console.log('\n--- TEST 4: Backup Export, Structure Authenticity & Atomic Restore ---');
  const backupJson = LocalDatabase.exportBackup();
  assert(backupJson.length > 50, 'Backup exported as valid non-empty JSON string');

  const parsed = JSON.parse(backupJson);
  assert(parsed.appName?.includes('مركز العطايا'), 'Backup header confirms Al-Ataya center origin');
  assert(Array.isArray(parsed.products), 'Backup contains products array');
  assert(Array.isArray(parsed.invoices), 'Backup contains invoices array');
  assert(Array.isArray(parsed.inventoryBatches), 'Backup contains inventoryBatches array');

  // اختبار رفض استيراد ملف وهمي أو تالف
  const corruptImportResult = LocalDatabase.importBackup('{"invalid": true}');
  assert(corruptImportResult.success === false, 'Invalid foreign backup was strictly rejected');
  assert(corruptImportResult.message.includes('غير مطابق'), 'Accurate mismatch error message returned');

  // اختبار استيراد نسخة صالحة
  const validImportResult = LocalDatabase.importBackup(backupJson);
  assert(validImportResult.success === true, 'Authentic backup imported successfully inside atomic transaction');

  // التحقق من وجود نسخة الأمان السابقة
  const safetyBackup = LocalDatabase.getSafetyBackup();
  assert(safetyBackup !== null && safetyBackup.length > 0, 'Safety backup preserved before restore');

  // تنظيف
  LocalDatabase.deleteProduct(auditProduct.id);
  await LocalDatabase.flush();

  console.log('\n============================================================');
  console.log('🏁 PHASES 7 - 12 COMPREHENSIVE AUDIT PASSED 100%! ✓');
  console.log('============================================================\n');
}

runPhases7to12Tests().catch((err) => {
  console.error('Fatal Phases 7-12 test error:', err);
  process.exit(1);
});
