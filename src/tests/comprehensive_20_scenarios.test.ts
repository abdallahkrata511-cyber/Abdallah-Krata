import assert from 'node:assert/strict';
import {
  LocalDatabase,
  calculatePurchaseDualCurrencyAllocation,
  formatCustomerStatementWhatsAppText,
} from '../services/db';
import { SqliteService } from '../services/sqlite';

async function resetDb(exchangeRate = 15000) {
  await LocalDatabase.flush();
  await SqliteService.initInMemoryDatabase();
  await LocalDatabase.init(true);
  await LocalDatabase.flush();
  LocalDatabase.resetToDefault();
  await LocalDatabase.flush();
  const s = LocalDatabase.getSettings();
  LocalDatabase.saveSettings({
    ...s,
    centerName: 'مركز العطايا',
    exchangeRate,
    initialCashSYP: 0,
    initialCashUSD: 0,
    partnerCapitalUSD: 0,
    hasPartner: false,
  });
  await LocalDatabase.flush();
}

async function runAll20Scenarios() {
  console.log('=== Running 20 Comprehensive Scenarios for Al-Ataya ===');

  // ------------------------------------------------------------------
  // 1. Cashbox opening balances & in/out cash transaction audit consistency
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const s = LocalDatabase.getSettings();
    LocalDatabase.saveSettings({ ...s, initialCashSYP: 5000000, initialCashUSD: 1000 });
    LocalDatabase.addCashTransaction({
      type: 'in',
      amount: 1500000,
      currency: 'SYP',
      category: 'other_deposit',
      title: 'إيداع نقدي تجريبي',
      notes: 'إيداع نقدي تجريبي',
      date: '2026-06-01T10:00:00',
    });
    LocalDatabase.addCashTransaction({
      type: 'out',
      amount: 250,
      currency: 'USD',
      category: 'special_expense',
      title: 'صرف تجريبي',
      notes: 'صرف تجريبي',
      date: '2026-06-01T11:00:00',
    });
    const summary = LocalDatabase.getCashBoxSummary();
    assert.equal(summary.expectedCashSYP, 6500000, 'Scenario 1: Cashbox SYP balance mismatch');
    assert.equal(summary.expectedCashUSD, 750, 'Scenario 1: Cashbox USD balance mismatch');
    console.log('✓ [1/20] Cashbox opening & in/out transaction consistency');
  }

  // ------------------------------------------------------------------
  // 2. Mixed supplier purchase paid in 'independent' mode
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const alloc = calculatePurchaseDualCurrencyAllocation({
      totalUSD: 600,
      totalSYP: 10000000,
      invoiceExchangeRate: 15000,
      paidSYP: 10000000,
      paidUSD: 300,
      mode: 'independent',
    });
    assert.equal(alloc.mode, 'independent');
    assert.equal(alloc.finalRemainingDebtSYP, 0, 'Scenario 2: SYP remaining debt should be 0');
    assert.equal(alloc.finalSupplierCreditSYP, 0, 'Scenario 2: SYP credit should be 0');
    assert.equal(alloc.finalRemainingDebtUSD, 300, 'Scenario 2: USD remaining debt should be 300');
    assert.equal(alloc.finalSupplierCreditUSD, 0, 'Scenario 2: USD credit should be 0');
    console.log('✓ [2/20] Mixed supplier purchase independent dual-currency allocation');
  }

  // ------------------------------------------------------------------
  // 3. FX rate invariance on historical supplier balance
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد الثبات',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'زيت نباتي',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      costCurrency: 'USD',
      purchaseCost: 20,
      totalPiecesInStock: 0,
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-SC03',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-06-02T10:00:00',
      currency: 'MIXED',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 12,
          cartons: 10,
          pieces: 0,
          totalPieces: 120,
          costPerCarton: 60,
          currency: 'USD',
          itemTotal: 600,
        },
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 12,
          cartons: 10,
          pieces: 0,
          totalPieces: 120,
          costPerCarton: 1000000,
          currency: 'SYP',
          itemTotal: 10000000,
        },
      ],
      subtotal: 0,
      discount: 0,
      finalTotal: 0,
      totalUSD: 600,
      totalSYP: 10000000,
      totalEquivalentUSD: 0,
      paidAmount: 0,
      paidSYP: 10000000,
      paidUSD: 300,
      paidSYPConvertedToUSD: 10000000 / 15000,
      totalPaidEquivalentUSD: 300 + 10000000 / 15000,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      paymentAllocationMode: 'independent',
    });

    // Change global FX rate from 15000 to 25000
    const s = LocalDatabase.getSettings();
    LocalDatabase.saveSettings({ ...s, exchangeRate: 25000 });
    const bal = LocalDatabase.getSupplierDualBalance(supp.id);
    assert.equal(bal.syp, 0, 'Scenario 3: SYP debt must remain 0 after FX change');
    assert.equal(bal.usd, 300, 'Scenario 3: USD debt must remain exact $300 after FX change');
    console.log('✓ [3/20] FX rate invariance on dual-currency supplier balance');
  }

  // ------------------------------------------------------------------
  // 4. Explicit 'cross_to_usd' mode converts excess SYP at invoiceExchangeRate
  // ------------------------------------------------------------------
  {
    const alloc = calculatePurchaseDualCurrencyAllocation({
      totalUSD: 500,
      totalSYP: 1500000,
      invoiceExchangeRate: 15000,
      paidSYP: 4500000, // 3,000,000 SYP excess = $200
      paidUSD: 100,
      mode: 'cross_to_usd',
    });
    assert.equal(alloc.mode, 'cross_to_usd');
    assert.equal(alloc.excessPaidSYP, 3000000);
    assert.equal(alloc.excessPaidSYPConvertedUSD, 200);
    assert.equal(alloc.finalRemainingDebtSYP, 0);
    assert.equal(alloc.finalRemainingDebtUSD, 200); // 500 - 100 - 200
    assert.ok(alloc.crossCurrencySettlement);
    assert.equal(alloc.crossCurrencySettlement?.fromCurrency, 'SYP');
    assert.equal(alloc.crossCurrencySettlement?.toCurrency, 'USD');
    assert.equal(alloc.crossCurrencySettlement?.fromAmount, 3000000);
    assert.equal(alloc.crossCurrencySettlement?.toAmount, 200);
    console.log('✓ [4/20] Explicit cross_to_usd excess SYP converts to reduce USD debt');
  }

  // ------------------------------------------------------------------
  // 5. Explicit 'cross_to_syp' mode converts excess USD at invoiceExchangeRate
  // ------------------------------------------------------------------
  {
    const alloc = calculatePurchaseDualCurrencyAllocation({
      totalUSD: 100,
      totalSYP: 4500000,
      invoiceExchangeRate: 15000,
      paidSYP: 1500000,
      paidUSD: 200, // $100 excess = 1,500,000 SYP
      mode: 'cross_to_syp',
    });
    assert.equal(alloc.mode, 'cross_to_syp');
    assert.equal(alloc.finalRemainingDebtUSD, 0);
    assert.equal(alloc.finalRemainingDebtSYP, 1500000); // 4,500,000 - 1,500,000 - 1,500,000
    assert.ok(alloc.crossCurrencySettlement);
    assert.equal(alloc.crossCurrencySettlement?.fromCurrency, 'USD');
    assert.equal(alloc.crossCurrencySettlement?.toCurrency, 'SYP');
    assert.equal(alloc.crossCurrencySettlement?.fromAmount, 100);
    assert.equal(alloc.crossCurrencySettlement?.toAmount, 1500000);
    console.log('✓ [5/20] Explicit cross_to_syp excess USD converts to reduce SYP debt');
  }

  // ------------------------------------------------------------------
  // 6. Independent purchase discounts (discountSYP & discountUSD)
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد الخصومات',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'بسكويت',
      unit: 'كرتونة',
      piecesPerCarton: 24,
      costCurrency: 'USD',
      purchaseCost: 10,
      totalPiecesInStock: 0,
    });
    const created = await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-SC06',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-06-03T10:00:00',
      currency: 'MIXED',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 24,
          cartons: 5,
          pieces: 0,
          totalPieces: 120,
          costPerCarton: 100,
          currency: 'USD',
          itemTotal: 500,
        },
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 24,
          cartons: 5,
          pieces: 0,
          totalPieces: 120,
          costPerCarton: 500000,
          currency: 'SYP',
          itemTotal: 2500000,
        },
      ],
      subtotal: 0,
      discount: 0,
      discountUSD: 50,
      discountSYP: 500000,
      finalTotal: 0,
      totalUSD: 500,
      totalSYP: 2500000,
      totalEquivalentUSD: 0,
      paidAmount: 0,
      paidSYP: 1000000,
      paidUSD: 200,
      paidSYPConvertedToUSD: 1000000 / 15000,
      totalPaidEquivalentUSD: 200 + 1000000 / 15000,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      paymentAllocationMode: 'independent',
    });
    assert.equal(created.finalTotalUSD, 450);
    assert.equal(created.finalTotalSYP, 2000000);
    assert.equal(created.remainingDebtUSD, 250);
    assert.equal(created.remainingDebtSYP, 1000000);
    console.log('✓ [6/20] Independent SYP & USD purchase discounts');
  }

  // ------------------------------------------------------------------
  // 7. Partial purchase payment keeps remainingDebtSYP / remainingDebtUSD > 0
  // ------------------------------------------------------------------
  {
    const alloc = calculatePurchaseDualCurrencyAllocation({
      totalUSD: 0,
      totalSYP: 3000000,
      invoiceExchangeRate: 15000,
      paidSYP: 1000000,
      paidUSD: 0,
      mode: 'independent',
    });
    assert.equal(alloc.finalRemainingDebtSYP, 2000000);
    assert.equal(alloc.finalRemainingDebtUSD, 0);
    assert.ok((alloc.finalRemainingDebtSYP || 0) > 0, 'Partial payment must leave positive debt');
    console.log('✓ [7/20] Partial SYP purchase payment leaves positive remainingDebtSYP');
  }

  // ------------------------------------------------------------------
  // 8. Verified atomic createPurchaseInvoiceVerified persists dual-currency debt in SQLite
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد SQLite',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'شاي',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 30,
      totalPiecesInStock: 0,
    });
    const pur = await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-SC08',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-06-04T09:00:00',
      currency: 'MIXED',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 2,
          pieces: 0,
          totalPieces: 20,
          costPerCarton: 150,
          currency: 'USD',
          itemTotal: 300,
        },
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 2,
          pieces: 0,
          totalPieces: 20,
          costPerCarton: 1500000,
          currency: 'SYP',
          itemTotal: 3000000,
        },
      ],
      subtotal: 0,
      discount: 0,
      finalTotal: 0,
      totalUSD: 300,
      totalSYP: 3000000,
      totalEquivalentUSD: 500,
      paidAmount: 0,
      paidSYP: 1000000,
      paidUSD: 100,
      paidSYPConvertedToUSD: 1000000 / 15000,
      totalPaidEquivalentUSD: 100 + 1000000 / 15000,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
      paymentAllocationMode: 'independent',
    });
    const reloaded = LocalDatabase.getPurchaseInvoices().find((p) => p.id === pur.id);
    assert.ok(reloaded);
    assert.equal(reloaded!.remainingDebtSYP, 2000000);
    assert.equal(reloaded!.remainingDebtUSD, 200);
    const bal = LocalDatabase.getSupplierDualBalance(supp.id);
    assert.equal(bal.syp, 2000000);
    assert.equal(bal.usd, 200);
    console.log('✓ [8/20] Atomic verified SQLite dual-currency purchase persistence');
  }

  // ------------------------------------------------------------------
  // 9. Supplier overpayment creates independent supplierCreditSYP & supplierCreditUSD
  // ------------------------------------------------------------------
  {
    const alloc = calculatePurchaseDualCurrencyAllocation({
      totalUSD: 200,
      totalSYP: 1000000,
      invoiceExchangeRate: 15000,
      paidSYP: 2500000,
      paidUSD: 350,
      mode: 'independent',
    });
    assert.equal(alloc.finalRemainingDebtSYP, 0);
    assert.equal(alloc.finalRemainingDebtUSD, 0);
    assert.equal(alloc.finalSupplierCreditSYP, 1500000);
    assert.equal(alloc.finalSupplierCreditUSD, 150);
    console.log('✓ [9/20] Supplier overpayment creates independent SYP & USD credits');
  }

  // ------------------------------------------------------------------
  // 10. Dual supplier debt payment & cross-currency settlement
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد التسويات',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      openingBalanceSYP: 3000000,
      openingBalanceUSD: 200,
      currency: 'USD',
    });
    await LocalDatabase.addSupplierDualPaymentVerified({
      supplierId: supp.id,
      supplierName: supp.name,
      amountSYP: 1500000,
      amountUSD: 100,
      date: '2026-06-05T10:00:00',
      paymentMethod: 'cash',
      exchangeRate: 15000,
    });
    let bal = LocalDatabase.getSupplierDualBalance(supp.id);
    assert.equal(bal.syp, 1500000);
    assert.equal(bal.usd, 100);

    // Convert remaining 1,500,000 SYP debt into USD debt via currency settlement
    await LocalDatabase.addSupplierCurrencySettlementVerified({
      supplierId: supp.id,
      supplierName: supp.name,
      fromCurrency: 'SYP',
      fromAmount: 1500000,
      exchangeRate: 15000,
      date: '2026-06-05T11:00:00',
    });
    bal = LocalDatabase.getSupplierDualBalance(supp.id);
    assert.equal(bal.syp, 0);
    assert.equal(bal.usd, 200);
    console.log('✓ [10/20] Dual supplier payment & cross-currency settlement');
  }

  // ------------------------------------------------------------------
  // 11, 12, 13, 14. Advanced Product->Customer & Customer->Product Reports,
  // Date Filtering, and Stock-Zero Historical Invariance
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const renzo = LocalDatabase.addProduct({
      name: 'رينزو شوكولا',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      costCurrency: 'SYP',
      purchaseCost: 100000,
      totalPiecesInStock: 60, // 5 cartons
    });
    const bisco = LocalDatabase.addProduct({
      name: 'ويفر ذهبي',
      unit: 'كرتونة',
      piecesPerCarton: 24,
      costCurrency: 'USD',
      purchaseCost: 10,
      totalPiecesInStock: 48, // 2 cartons
    });
    const c1 = LocalDatabase.addCustomer({
      name: 'خالد',
      phone: '',
      shopName: 'سوبرماركت النور',
      address: '',
      initialDebt: 0,
      currency: 'SYP',
    });
    const c2 = LocalDatabase.addCustomer({
      name: 'سامي',
      phone: '',
      shopName: 'بقالية الأمل',
      address: '',
      initialDebt: 0,
      currency: 'SYP',
    });

    // Invoice 1: خالد buys 2 cartons + 6 loose pieces (30 pieces) of رينزو on 2026-06-01
    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-R1',
      customerId: c1.id,
      customerName: c1.name,
      customerShop: c1.shopName,
      date: '2026-06-01T10:00:00',
      currency: 'SYP',
      items: [
        {
          productId: renzo.id,
          productName: renzo.name,
          unit: renzo.unit,
          piecesPerCarton: 12,
          cartons: 2,
          pieces: 6,
          totalPieces: 30,
          unitPrice: 120000,
          priceType: 'carton',
          itemTotal: 300000,
        },
      ],
      subtotal: 300000,
      discount: 0,
      finalTotal: 300000,
      paidAmount: 200000,
      remainingDebt: 100000,
      exchangeRate: 15000,
    });

    // Invoice 2: سامي buys remaining 2 cartons + 6 pieces (30 pieces) of رينزو -> stock reaches 0!
    // Plus 1 carton of ويفر
    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-R2',
      customerId: c2.id,
      customerName: c2.name,
      customerShop: c2.shopName,
      date: '2026-06-10T10:00:00',
      currency: 'SYP',
      items: [
        {
          productId: renzo.id,
          productName: renzo.name,
          unit: renzo.unit,
          piecesPerCarton: 12,
          cartons: 2,
          pieces: 6,
          totalPieces: 30,
          unitPrice: 120000,
          priceType: 'carton',
          itemTotal: 300000,
        },
        {
          productId: bisco.id,
          productName: bisco.name,
          unit: bisco.unit,
          piecesPerCarton: 24,
          cartons: 1,
          pieces: 0,
          totalPieces: 24,
          unitPrice: 180000,
          priceType: 'carton',
          itemTotal: 180000,
        },
      ],
      subtotal: 480000,
      discount: 0,
      finalTotal: 480000,
      paidAmount: 480000,
      remainingDebt: 0,
      exchangeRate: 15000,
    });

    // Scenario 11: Product->Customer search "رينزو"
    const prodReport = LocalDatabase.getProductSalesReport({ productSearch: 'رينزو' });
    assert.equal(prodReport.uniqueCustomersCount, 2);
    assert.equal(prodReport.totalInvoicesCount, 2);
    assert.equal(prodReport.totalNormalizedPieces, 60);
    assert.equal(prodReport.totalSalesSYP, 600000);
    assert.equal(prodReport.totalPaidSYP, 500000);
    console.log('✓ [11/20] Product-to-Customer report aggregates cartons, pieces, sales & paid');

    // Scenario 12: Reverse Customer->Product report for سامي
    const custReport = LocalDatabase.getCustomerPurchasesReport({ customerId: c2.id });
    assert.equal(custReport.rows.length, 2);
    assert.equal(custReport.totalInvoicesCount, 1);
    assert.equal(custReport.totalSalesSYP, 480000);
    console.log('✓ [12/20] Reverse Customer-to-Product report lists all purchased items');

    // Scenario 13: Date filtering (only June 05..15)
    const filteredReport = LocalDatabase.getProductSalesReport({
      productSearch: 'رينزو',
      startDate: '2026-06-05',
      endDate: '2026-06-15',
    });
    assert.equal(filteredReport.uniqueCustomersCount, 1);
    assert.equal(filteredReport.totalNormalizedPieces, 30);
    assert.equal(filteredReport.rows[0].customerName, 'سامي');
    console.log('✓ [13/20] Date range filtering on product & customer reports');

    // Scenario 14: Stock zero invariance (renzo stock is now 0, historical totals must remain intact)
    const zeroRenzo = LocalDatabase.getProducts().find((p) => p.id === renzo.id)!;
    assert.equal(zeroRenzo.totalPiecesInStock, 0);
    assert.equal(prodReport.totalNormalizedPieces, 60);
    console.log('✓ [14/20] Historical report totals remain intact when product stock reaches 0');
  }

  // ------------------------------------------------------------------
  // 15 & 16. Customer Account Statement: Explicit Pre-Discount Subtotal & Discount,
  // Strict SYP/USD Separation, and Clean WhatsApp Text Formatting
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const prod = LocalDatabase.addProduct({
      name: 'معكرونة',
      unit: 'كرتونة',
      piecesPerCarton: 20,
      costCurrency: 'SYP',
      purchaseCost: 50000,
      totalPiecesInStock: 200,
    });
    const cust = LocalDatabase.addCustomer({
      name: 'حسام التجاري',
      phone: '0991122334',
      shopName: 'متجر حسام',
      address: '',
      initialDebt: 0,
      initialDebtSYP: 0,
      initialDebtUSD: 50,
      currency: 'SYP',
    });

    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-DISC1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-06-08T12:00:00',
      currency: 'SYP',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 20,
          cartons: 5,
          pieces: 0,
          totalPieces: 100,
          unitPrice: 100000,
          priceType: 'carton',
          itemTotal: 500000,
        },
      ],
      subtotal: 500000,
      discount: 50000,
      finalTotal: 450000,
      paidAmount: 0,
      remainingDebt: 450000,
      exchangeRate: 15000,
    });

    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-NODISC',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-06-09T12:00:00',
      currency: 'USD',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 20,
          cartons: 2,
          pieces: 0,
          totalPieces: 40,
          unitPrice: 20,
          priceType: 'carton',
          itemTotal: 40,
        },
      ],
      subtotal: 40,
      discount: 0,
      finalTotal: 40,
      paidAmount: 0,
      remainingDebt: 40,
      exchangeRate: 15000,
    });

    const stmt = LocalDatabase.getCustomerStatement(cust.id);
    assert.ok(stmt);
    const invDiscRow = stmt!.rows.find((r) => r.referenceNumber === 'INV-DISC1');
    const invNoDiscRow = stmt!.rows.find((r) => r.referenceNumber === 'INV-NODISC');
    assert.ok(invDiscRow);
    assert.equal(invDiscRow!.hasDiscount, true);
    assert.equal(invDiscRow!.subtotal, 500000);
    assert.equal(invDiscRow!.discount, 50000);
    assert.equal(invDiscRow!.sypDebit, 450000);
    assert.ok(invNoDiscRow);
    assert.equal(invNoDiscRow!.hasDiscount, false);
    assert.equal(stmt!.currentDebtSYP, 450000);
    assert.equal(stmt!.currentDebtUSD, 90); // 50 opening + 40 invoice
    console.log('✓ [15/20] Customer statement shows explicit subtotal & discount only when discount > 0');

    const waText = formatCustomerStatementWhatsAppText(
      stmt!,
      LocalDatabase.getSettings(),
      15000
    );
    assert.ok(waText.includes('مركز العطايا'));
    assert.ok(waText.includes('قبل الخصم: 500,000 ل.س'));
    assert.ok(waText.includes('خصم: 50,000 ل.س'));
    assert.ok(waText.includes('450,000 ل.س'));
    assert.ok(waText.includes('$90'));
    assert.ok(!waText.includes('<html') && !waText.includes('<div'), 'WhatsApp text must be plain text');
    console.log('✓ [16/20] Customer statement maintains dual-currency separation & plain WhatsApp text');
  }

  // ------------------------------------------------------------------
  // 17. Product Movement Ledger: Opening -> Purchase In -> Sale Out -> Goods Withdrawal
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد الحركة',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const cust = LocalDatabase.addCustomer({
      name: 'عميل الحركة',
      phone: '',
      shopName: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'عصير طبيعي',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      costCurrency: 'USD',
      purchaseCost: 8,
      totalPiecesInStock: 24, // 2 cartons opening
    });

    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-MOV1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-06-02T10:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 12,
          cartons: 3,
          pieces: 0,
          totalPieces: 36,
          costPerCarton: 8,
          currency: 'USD',
          itemTotal: 24,
        },
      ],
      subtotal: 24,
      discount: 0,
      finalTotal: 24,
      totalUSD: 24,
      totalSYP: 0,
      totalEquivalentUSD: 24,
      paidAmount: 24,
      paidSYP: 0,
      paidUSD: 24,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 24,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
    });

    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-MOV1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-06-03T10:00:00',
      currency: 'USD',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 12,
          cartons: 1,
          pieces: 6,
          totalPieces: 18,
          unitPrice: 12,
          priceType: 'carton',
          itemTotal: 18,
        },
      ],
      subtotal: 18,
      discount: 0,
      finalTotal: 18,
      paidAmount: 18,
      remainingDebt: 0,
      exchangeRate: 15000,
    });

    LocalDatabase.addGoodsWithdrawal({
      person: 'abdallah',
      productId: prod.id,
      productName: prod.name,
      unit: prod.unit,
      cartons: 0,
      pieces: 6,
      totalPieces: 6,
      unitCost: 8,
      currency: 'USD',
      totalCost: 4,
      date: '2026-06-04T10:00:00',
      notes: 'سحب شخصي',
    });

    const history = LocalDatabase.getProductMovementHistory(prod.id);
    assert.equal(history.length, 4);
    assert.equal(history[0].movementType, 'opening');
    assert.equal(history[0].runningPiecesBalance, 24);
    assert.equal(history[1].movementType, 'purchase');
    assert.equal(history[1].piecesIn, 36);
    assert.equal(history[1].runningPiecesBalance, 60);
    assert.equal(history[2].movementType, 'sale');
    assert.equal(history[2].piecesOut, 18);
    assert.equal(history[2].runningPiecesBalance, 42);
    assert.equal(history[3].movementType, 'withdrawal');
    assert.equal(history[3].piecesOut, 6);
    assert.equal(history[3].runningPiecesBalance, 36);
    assert.equal(history[3].runningCartonsBalance, 3);
    assert.equal(history[3].runningLooseBalance, 0);
    console.log('✓ [17/20] Product movement ledger tracks opening, purchase, sale & withdrawal accurately');
  }

  // ------------------------------------------------------------------
  // 18. Duplicate invoice number rejection on sales & purchases
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد التكرار',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const cust = LocalDatabase.addCustomer({
      name: 'عميل التكرار',
      phone: '',
      shopName: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'قهوة',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 10,
      totalPiecesInStock: 50,
    });

    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-DUP-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-06-05T10:00:00',
      currency: 'USD',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 1,
          pieces: 0,
          totalPieces: 10,
          unitPrice: 15,
          priceType: 'carton',
          itemTotal: 15,
        },
      ],
      subtotal: 15,
      discount: 0,
      finalTotal: 15,
      paidAmount: 15,
      remainingDebt: 0,
      exchangeRate: 15000,
    });

    await assert.rejects(
      () =>
        LocalDatabase.createInvoiceVerified({
          invoiceNumber: 'inv-dup-1',
          customerId: cust.id,
          customerName: cust.name,
          date: '2026-06-05T11:00:00',
          currency: 'USD',
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              unit: prod.unit,
              piecesPerCarton: 10,
              cartons: 1,
              pieces: 0,
              totalPieces: 10,
              unitPrice: 15,
              priceType: 'carton',
              itemTotal: 15,
            },
          ],
          subtotal: 15,
          discount: 0,
          finalTotal: 15,
          paidAmount: 15,
          remainingDebt: 0,
          exchangeRate: 15000,
        }),
      /مسجل مسبقاً/
    );

    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-DUP-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-06-05T10:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 1,
          pieces: 0,
          totalPieces: 10,
          costPerCarton: 10,
          currency: 'USD',
          itemTotal: 10,
        },
      ],
      subtotal: 10,
      discount: 0,
      finalTotal: 10,
      totalUSD: 10,
      totalSYP: 0,
      totalEquivalentUSD: 10,
      paidAmount: 10,
      paidSYP: 0,
      paidUSD: 10,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 10,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 0,
    });

    await assert.rejects(
      () =>
        LocalDatabase.createPurchaseInvoiceVerified({
          invoiceNumber: 'pur-dup-1',
          supplierId: supp.id,
          supplierName: supp.name,
          date: '2026-06-05T11:00:00',
          currency: 'USD',
          invoiceExchangeRate: 15000,
          items: [
            {
              productId: prod.id,
              productName: prod.name,
              unit: prod.unit,
              piecesPerCarton: 10,
              cartons: 1,
              pieces: 0,
              totalPieces: 10,
              costPerCarton: 10,
              currency: 'USD',
              itemTotal: 10,
            },
          ],
          subtotal: 10,
          discount: 0,
          finalTotal: 10,
          totalUSD: 10,
          totalSYP: 0,
          totalEquivalentUSD: 10,
          paidAmount: 10,
          paidSYP: 0,
          paidUSD: 10,
          paidSYPConvertedToUSD: 0,
          totalPaidEquivalentUSD: 10,
          remainingDebtUSD: 0,
          supplierCreditUSD: 0,
          remainingDebt: 0,
        }),
      /تكرار رقم فاتورة المشتريات/
    );
    console.log('✓ [18/20] Duplicate sales & purchase invoice numbers rejected');
  }

  // ------------------------------------------------------------------
  // 19. SQLite Migration v10 verification & v9 -> v10 safe upgrade with legacy rows
  // ------------------------------------------------------------------
  {
    const adapter = await SqliteService.createSqlJsAdapter();
    SqliteService.setTestingDatabase(adapter);
    await SqliteService.init();

    // Check migration v10 & 5 indexes exist
    const migRes = await adapter.query('SELECT version FROM schema_migrations WHERE version = 10;');
    assert.equal(migRes.values.length, 1, 'Scenario 19: Migration v10 must be recorded');

    const idxRes = await adapter.query(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_purchases_date','idx_expenses_date','idx_customer_payments_date','idx_invoices_number','idx_supplier_tx_supplierId');"
    );
    assert.equal(idxRes.values.length, 5, 'Scenario 19: All 5 v10 performance indexes must exist');

    // Simulate v9 database with existing rows -> re-init -> verify v10 backup & data preservation
    await adapter.run(
      'INSERT INTO suppliers (id, name, initialDebt, currency, createdAt, raw_json) VALUES (?, ?, ?, ?, ?, ?);',
      ['supp_leg', 'مورد قديم', 100, 'USD', '2026-01-01T00:00:00', JSON.stringify({ id: 'supp_leg', name: 'مورد قديم', initialDebt: 100, currency: 'USD', createdAt: '2026-01-01T00:00:00' })]
    );
    await adapter.run('DELETE FROM schema_migrations WHERE version >= 10;');
    const bytes = adapter.exportBytes();

    const upgradedAdapter = await SqliteService.createSqlJsAdapter(bytes);
    SqliteService.setTestingDatabase(upgradedAdapter);
    await SqliteService.init();

    const backupRes = await upgradedAdapter.query(
      "SELECT value FROM app_settings WHERE key = 'pre_v10_safety_backup';"
    );
    assert.equal(backupRes.values.length, 1, 'Scenario 19: pre_v10_safety_backup must be saved');
    const supCheck = await upgradedAdapter.query('SELECT id FROM suppliers WHERE id = ?;', ['supp_leg']);
    assert.equal(supCheck.values.length, 1, 'Scenario 19: Existing supplier row must survive v10 migration');
    console.log('✓ [19/20] SQLite Migration v10 backup, schema columns & 5 indexes verified');
  }

  // ------------------------------------------------------------------
  // 20. True Project Valuation end-to-end consistency with dual-currency purchases & sales
  // ------------------------------------------------------------------
  {
    await resetDb(15000);
    const s = LocalDatabase.getSettings();
    LocalDatabase.saveSettings({ ...s, initialCashUSD: 2000, initialCashSYP: 0, partnerCapitalUSD: 2000 });

    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد التقييم',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'أرز بسمتي',
      unit: 'شوال',
      piecesPerCarton: 1,
      costCurrency: 'USD',
      purchaseCost: 20,
      totalPiecesInStock: 0,
    });

    // Purchase 50 bags @ $20 = $1,000, pay $400 cash, $600 debt
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-VAL-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-06-06T09:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 1,
          cartons: 50,
          pieces: 0,
          totalPieces: 50,
          costPerCarton: 20,
          currency: 'USD',
          itemTotal: 1000,
        },
      ],
      subtotal: 1000,
      discount: 0,
      finalTotal: 1000,
      totalUSD: 1000,
      totalSYP: 0,
      totalEquivalentUSD: 1000,
      paidAmount: 400,
      paidSYP: 0,
      paidUSD: 400,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 400,
      remainingDebtUSD: 600,
      supplierCreditUSD: 0,
      remainingDebt: 600,
    });

    const cust = LocalDatabase.addCustomer({
      name: 'عميل التقييم',
      phone: '',
      shopName: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });

    // Sell 20 bags @ $25 = $500 ($100 profit!), pay $300 cash, $200 customer debt
    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-VAL-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-06-06T12:00:00',
      currency: 'USD',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 1,
          cartons: 20,
          pieces: 0,
          totalPieces: 20,
          unitPrice: 25,
          priceType: 'carton',
          itemTotal: 500,
        },
      ],
      subtotal: 500,
      discount: 0,
      finalTotal: 500,
      paidAmount: 300,
      remainingDebt: 200,
      exchangeRate: 15000,
    });

    const val = LocalDatabase.getTrueProjectValuation(15000);
    // Cash USD = 2000 - 400 + 300 = 1900
    // Stock = 30 bags * $20 = 600
    // Customer debt = 200
    // Total assets = 1900 + 600 + 200 = 2700
    // Supplier debt = 600
    // Net equity = 2700 - 600 = 2100
    // Initial cash $2000 treated as opening capital => Profit = $100
    assert.equal(Math.round(val.mainResult.totalAssetsUSD), 2700);
    assert.equal(Math.round(val.mainResult.totalLiabilitiesUSD), 600);
    assert.equal(Math.round(val.mainResult.netProjectWorthUSD), 2100);
    assert.equal(Math.round(val.mainResult.cumulativeProfitLossUSD), 100);
    console.log('✓ [20/20] True project valuation consistency with dual-currency purchases & sales');
  }

  console.log('=== ALL 20 COMPREHENSIVE SCENARIOS PASSED ===');
}

runAll20Scenarios().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
