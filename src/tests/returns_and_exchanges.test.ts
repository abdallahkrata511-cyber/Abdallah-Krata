import assert from 'node:assert/strict';
import { LocalDatabase } from '../services/db';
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
    baseCurrency: 'SYP',
    initialCashSYP: 5000000,
    initialCashUSD: 1000,
    partnerCapitalUSD: 5000,
    hasPartner: false,
  });
  await LocalDatabase.flush();
}

async function runReturnsAndExchangesTests() {
  console.log('=== Running Returns & Exchanges Verification Suite ===');

  // 1. Sales returns: reduce_debt, cash_refund, credit + resalable FIFO vs damaged + returnable caps
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد الألبان',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'جبنة بيضاء',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 10,
      totalPiecesInStock: 0,
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-RET-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-07-01T10:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 10,
          pieces: 0,
          totalPieces: 100,
          costPerCarton: 10,
          currency: 'USD',
          itemTotal: 100,
        },
      ],
      subtotal: 100,
      discount: 0,
      finalTotal: 100,
      finalTotalUSD: 100,
      finalTotalSYP: 0,
      totalUSD: 100,
      totalSYP: 0,
      totalEquivalentUSD: 100,
      paidAmount: 0,
      paidUSD: 0,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 100,
      remainingDebtUSD: 100,
      remainingDebtSYP: 0,
    });

    const cust = LocalDatabase.addCustomer({
      name: 'سوبرماركت النور',
      shopName: 'النور',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });

    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-RET-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-07-02T10:00:00',
      currency: 'USD',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 6,
          pieces: 0,
          totalPieces: 60,
          unitPrice: 15,
          priceType: 'carton',
          itemTotal: 90,
          costPriceAtSale: 10,
          costCurrencyAtSale: 'USD',
          totalCostAtSale: 60,
          profitAtSale: 30,
        },
      ],
      subtotal: 90,
      discount: 0,
      finalTotal: 90,
      paidAmount: 0,
      remainingDebt: 90,
      previousCustomerBalance: 0,
      totalCost: 60,
      expectedProfit: 30,
      profitMarginPercent: 50,
    });

    // Return 2 cartons resalable with reduce_debt => 30 USD reduced, stock goes 40 -> 60
    const sr1 = await LocalDatabase.createSalesReturnVerified({
      invoiceId: inv.id,
      items: [
        {
          itemIndex: 0,
          productId: prod.id,
          cartons: 2,
          pieces: 0,
          totalPieces: 20,
          isResalable: true,
        },
      ],
      settlementMethod: 'reduce_debt',
      reason: 'زيادة كمية',
    });
    assert.equal(sr1.totalReturnAmount, 30);
    assert.equal(sr1.debtReductionAmount, 30);

    let pAfter = LocalDatabase.getProducts().find((p) => p.id === prod.id)!;
    assert.equal(pAfter.totalPiecesInStock, 60, 'Resalable return must restore stock to 60 pieces');
    let dualCust = LocalDatabase.getCustomerDualBalance(cust.id);
    assert.equal(dualCust.usd, 60, 'Customer debt should decrease from 90 to 60 USD');

    // Return 1 carton DAMAGED with cash_refund => stock stays 60, cashbox USD decreases by 15
    const cashBefore = LocalDatabase.getCashBoxSummary().expectedCashUSD;
    const sr2 = await LocalDatabase.createSalesReturnVerified({
      invoiceId: inv.id,
      items: [
        {
          itemIndex: 0,
          productId: prod.id,
          cartons: 1,
          pieces: 0,
          totalPieces: 10,
          isResalable: false,
        },
      ],
      settlementMethod: 'cash_refund',
      reason: 'تلف نقل',
    });
    assert.equal(sr2.cashRefundAmount, 15);
    pAfter = LocalDatabase.getProducts().find((p) => p.id === prod.id)!;
    assert.equal(pAfter.totalPiecesInStock, 60, 'Damaged return must NOT increase salable stock');
    const cashAfter = LocalDatabase.getCashBoxSummary().expectedCashUSD;
    assert.equal(Number((cashBefore - cashAfter).toFixed(2)), 15, 'Cash refund must deduct 15 USD from cashbox');

    // Return 1 carton resalable with credit => creates 15 USD customer credit
    const sr3 = await LocalDatabase.createSalesReturnVerified({
      invoiceId: inv.id,
      items: [
        {
          itemIndex: 0,
          productId: prod.id,
          cartons: 1,
          pieces: 0,
          totalPieces: 10,
          isResalable: true,
        },
      ],
      settlementMethod: 'credit',
    });
    assert.equal(sr3.creditCreatedAmount, 15);
    dualCust = LocalDatabase.getCustomerDualBalance(cust.id);
    assert.equal(dualCust.creditUSD, 15);

    // Remaining returnable should be 20 pieces; attempting 30 must throw
    const retQty = LocalDatabase.getInvoiceReturnableQuantities(inv.id);
    assert.equal(retQty[0].remainingReturnablePieces, 20);
    await assert.rejects(
      () =>
        LocalDatabase.createSalesReturnVerified({
          invoiceId: inv.id,
          items: [
            {
              itemIndex: 0,
              productId: prod.id,
              cartons: 3,
              pieces: 0,
              totalPieces: 30,
              isResalable: true,
            },
          ],
          settlementMethod: 'reduce_debt',
        }),
      /المتاح للإرجاع/
    );

    // Valuation reconciliation invariant
    const rec = LocalDatabase.getCapitalReconciliation();
    assert.equal(rec.settlementDifferenceUSD, 0, 'Capital reconciliation difference must be 0 after sales returns');
    console.log('✓ [1/6] Sales returns (reduce_debt, cash_refund, credit, resalable/damaged, caps, valuation)');
  }

  // 2. Purchase returns: reduce_debt, cash_refund, credit + stock/invoice cap
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مصنع الشرق',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'معكرونة',
      unit: 'كرتونة',
      piecesPerCarton: 20,
      costCurrency: 'USD',
      purchaseCost: 12,
      totalPiecesInStock: 0,
    });
    const pur = await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-RET-2',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-07-03T10:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 20,
          cartons: 5,
          pieces: 0,
          totalPieces: 100,
          costPerCarton: 12,
          currency: 'USD',
          itemTotal: 60,
        },
      ],
      subtotal: 60,
      discount: 0,
      finalTotal: 60,
      finalTotalUSD: 60,
      finalTotalSYP: 0,
      totalUSD: 60,
      totalSYP: 0,
      totalEquivalentUSD: 60,
      paidAmount: 0,
      paidUSD: 0,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 60,
      remainingDebtUSD: 60,
      remainingDebtSYP: 0,
    });

    // Return 2 cartons reduce_debt => 24 USD reduced, stock 100 -> 60
    const pr1 = await LocalDatabase.createPurchaseReturnVerified({
      purchaseInvoiceId: pur.id,
      items: [
        { itemIndex: 0, productId: prod.id, cartons: 2, pieces: 0, totalPieces: 40 },
      ],
      settlementMethod: 'reduce_debt',
    });
    assert.equal(pr1.debtReductionUSD, 24);
    assert.equal(LocalDatabase.getSupplierDualBalance(supp.id).usd, 36);
    assert.equal(LocalDatabase.getProducts().find((p) => p.id === prod.id)!.totalPiecesInStock, 60);

    // Return 1 carton cash_refund => +12 USD cashbox, stock 60 -> 40
    const cashBefore = LocalDatabase.getCashBoxSummary().expectedCashUSD;
    const pr2 = await LocalDatabase.createPurchaseReturnVerified({
      purchaseInvoiceId: pur.id,
      items: [
        { itemIndex: 0, productId: prod.id, cartons: 1, pieces: 0, totalPieces: 20 },
      ],
      settlementMethod: 'cash_refund',
    });
    assert.equal(pr2.cashRefundUSD, 12);
    assert.equal(
      Number((LocalDatabase.getCashBoxSummary().expectedCashUSD - cashBefore).toFixed(2)),
      12
    );

    // Return 1 carton credit => +12 USD supplier credit, stock 40 -> 20
    const pr3 = await LocalDatabase.createPurchaseReturnVerified({
      purchaseInvoiceId: pur.id,
      items: [
        { itemIndex: 0, productId: prod.id, cartons: 1, pieces: 0, totalPieces: 20 },
      ],
      settlementMethod: 'credit',
    });
    assert.equal(pr3.supplierCreditUSD, 12);

    // Attempting to return 2 cartons (40 pieces > 20 maxReturnablePieces) fails
    await assert.rejects(
      () =>
        LocalDatabase.createPurchaseReturnVerified({
          purchaseInvoiceId: pur.id,
          items: [
            { itemIndex: 0, productId: prod.id, cartons: 2, pieces: 0, totalPieces: 40 },
          ],
          settlementMethod: 'reduce_debt',
        }),
      /المتبقي|المخزون الحالي/
    );

    const rec = LocalDatabase.getCapitalReconciliation();
    assert.equal(rec.settlementDifferenceUSD, 0, 'Capital reconciliation difference must be 0 after purchase returns');
    console.log('✓ [2/6] Purchase returns (reduce_debt, cash_refund, credit, stock/invoice caps, valuation)');
  }

  // 3. Item exchanges: higher, equal, lower differences + adaptive settlements + FIFO
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد عام',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const pA = LocalDatabase.addProduct({
      name: 'عصير تفاح',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      costCurrency: 'USD',
      purchaseCost: 8,
      totalPiecesInStock: 0,
    });
    const pB = LocalDatabase.addProduct({
      name: 'عصير مانجو',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      costCurrency: 'USD',
      purchaseCost: 14,
      totalPiecesInStock: 0,
    });
    await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-EX-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-07-04T10:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: pA.id,
          productName: pA.name,
          unit: pA.unit,
          piecesPerCarton: 12,
          cartons: 5,
          pieces: 0,
          totalPieces: 60,
          costPerCarton: 8,
          currency: 'USD',
          itemTotal: 40,
        },
        {
          productId: pB.id,
          productName: pB.name,
          unit: pB.unit,
          piecesPerCarton: 12,
          cartons: 5,
          pieces: 0,
          totalPieces: 60,
          costPerCarton: 14,
          currency: 'USD',
          itemTotal: 70,
        },
      ],
      subtotal: 110,
      discount: 0,
      finalTotal: 110,
      finalTotalUSD: 110,
      finalTotalSYP: 0,
      totalUSD: 110,
      totalSYP: 0,
      totalEquivalentUSD: 110,
      paidAmount: 0,
      paidUSD: 0,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 110,
      remainingDebtUSD: 110,
      remainingDebtSYP: 0,
    });

    const cust = LocalDatabase.addCustomer({
      name: 'بقالة الهدى',
      shopName: 'الهدى',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });

    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-EX-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-07-05T10:00:00',
      currency: 'USD',
      items: [
        {
          productId: pA.id,
          productName: pA.name,
          unit: pA.unit,
          piecesPerCarton: 12,
          cartons: 3,
          pieces: 0,
          totalPieces: 36,
          unitPrice: 12,
          priceType: 'carton',
          itemTotal: 36,
          costPriceAtSale: 8,
          costCurrencyAtSale: 'USD',
          totalCostAtSale: 24,
          profitAtSale: 12,
        },
      ],
      subtotal: 36,
      discount: 0,
      finalTotal: 36,
      paidAmount: 10,
      remainingDebt: 26,
      previousCustomerBalance: 0,
      totalCost: 24,
      expectedProfit: 12,
      profitMarginPercent: 50,
    });

    // Higher value replacement: 1 carton pA ($12) -> 1 carton pB ($20), customer pays $8 difference cash_in
    const cash1 = LocalDatabase.getCashBoxSummary().expectedCashUSD;
    const ex1 = await LocalDatabase.createItemExchangeVerified({
      invoiceId: inv.id,
      returnedItemIndex: 0,
      returnedProductId: pA.id,
      returnedCartons: 1,
      returnedPieces: 0,
      returnedTotalPieces: 12,
      returnedIsResalable: true,
      replacementProductId: pB.id,
      replacementCartons: 1,
      replacementPieces: 0,
      replacementTotalPieces: 12,
      replacementUnitPrice: 20,
      settlementMethod: 'cash_in',
    });
    assert.equal(ex1.netDifference, 8);
    assert.equal(ex1.cashFlowAmount, 8);
    assert.equal(
      Number((LocalDatabase.getCashBoxSummary().expectedCashUSD - cash1).toFixed(2)),
      8
    );

    // Lower value replacement: 1 carton pA ($12) -> 1 carton pB ($7), reduce_debt by $5
    const ex2 = await LocalDatabase.createItemExchangeVerified({
      invoiceId: inv.id,
      returnedItemIndex: 0,
      returnedProductId: pA.id,
      returnedCartons: 1,
      returnedPieces: 0,
      returnedTotalPieces: 12,
      returnedIsResalable: true,
      replacementProductId: pB.id,
      replacementCartons: 1,
      replacementPieces: 0,
      replacementTotalPieces: 12,
      replacementUnitPrice: 7,
      settlementMethod: 'reduce_debt',
    });
    assert.equal(ex2.netDifference, -5);
    assert.equal(ex2.debtAdjustmentAmount, -5);
    assert.equal(LocalDatabase.getCustomerDualBalance(cust.id).usd, 21);

    // Equal value replacement: 1 carton pA ($12) -> 1 carton pB ($12) => settled
    const ex3 = await LocalDatabase.createItemExchangeVerified({
      invoiceId: inv.id,
      returnedItemIndex: 0,
      returnedProductId: pA.id,
      returnedCartons: 1,
      returnedPieces: 0,
      returnedTotalPieces: 12,
      returnedIsResalable: false,
      replacementProductId: pB.id,
      replacementCartons: 1,
      replacementPieces: 0,
      replacementTotalPieces: 12,
      replacementUnitPrice: 12,
    });
    assert.equal(ex3.settlementMethod, 'settled');
    assert.equal(ex3.netDifference, 0);

    const rec = LocalDatabase.getCapitalReconciliation();
    assert.equal(rec.settlementDifferenceUSD, 0, 'Capital reconciliation difference must be 0 after exchanges');
    console.log('✓ [3/6] Item exchanges (higher, lower, equal differences, FIFO, valuation)');
  }

  // 4. isFixedUSD invoice return & exchange FX ledger consistency
  {
    await resetDb(15000);
    const prod = LocalDatabase.addProduct({
      name: 'زيت زيتون',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 20,
      totalPiecesInStock: 50,
    });
    const cust = LocalDatabase.addCustomer({
      name: 'زبون التثبيت',
      shopName: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'SYP',
    });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-FX-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-07-06T10:00:00',
      currency: 'SYP',
      isFixedUSD: true,
      fixedExchangeRate: 15000,
      fixedUSDAmount: 100,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 4,
          pieces: 0,
          totalPieces: 40,
          unitPrice: 375000, // 25 USD at 15,000
          priceType: 'carton',
          itemTotal: 1500000, // 100 USD
          costPriceAtSale: 20,
          costCurrencyAtSale: 'USD',
          totalCostAtSale: 1200000,
          profitAtSale: 300000,
        },
      ],
      subtotal: 1500000,
      discount: 0,
      finalTotal: 1500000,
      paidAmount: 0,
      remainingDebt: 1500000,
      previousCustomerBalance: 0,
      totalCost: 1200000,
      expectedProfit: 300000,
      profitMarginPercent: 25,
    });

    const sr = await LocalDatabase.createSalesReturnVerified({
      invoiceId: inv.id,
      items: [
        {
          itemIndex: 0,
          productId: prod.id,
          cartons: 1,
          pieces: 0,
          totalPieces: 10,
          isResalable: true,
        },
      ],
      settlementMethod: 'reduce_debt',
    });
    assert.equal(sr.currency, 'USD', 'isFixedUSD return must operate in USD ledger');
    assert.equal(sr.totalReturnAmount, 25);
    assert.equal(sr.debtReductionAmount, 25);
    assert.equal(LocalDatabase.getCustomerDualBalance(cust.id).usd, 75);

    const rec = LocalDatabase.getCapitalReconciliation();
    assert.equal(rec.settlementDifferenceUSD, 0);
    console.log('✓ [4/6] isFixedUSD invoice return USD ledger consistency');
  }

  // 5. Guards blocking edit/delete of invoices & purchases with active returns/exchanges
  {
    await resetDb(15000);
    const supp = await LocalDatabase.addSupplierVerified({
      name: 'مورد الحماية',
      company: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const prod = LocalDatabase.addProduct({
      name: 'سكر',
      unit: 'كرتونة',
      piecesPerCarton: 10,
      costCurrency: 'USD',
      purchaseCost: 10,
      totalPiecesInStock: 0,
    });
    const pur = await LocalDatabase.createPurchaseInvoiceVerified({
      invoiceNumber: 'PUR-GRD-1',
      supplierId: supp.id,
      supplierName: supp.name,
      date: '2026-07-07T10:00:00',
      currency: 'USD',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 5,
          pieces: 0,
          totalPieces: 50,
          costPerCarton: 10,
          currency: 'USD',
          itemTotal: 50,
        },
      ],
      subtotal: 50,
      discount: 0,
      finalTotal: 50,
      finalTotalUSD: 50,
      finalTotalSYP: 0,
      totalUSD: 50,
      totalSYP: 0,
      totalEquivalentUSD: 50,
      paidAmount: 0,
      paidUSD: 0,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 0,
      supplierCreditUSD: 0,
      remainingDebt: 50,
      remainingDebtUSD: 50,
      remainingDebtSYP: 0,
    });
    await LocalDatabase.createPurchaseReturnVerified({
      purchaseInvoiceId: pur.id,
      items: [{ itemIndex: 0, productId: prod.id, cartons: 1, pieces: 0, totalPieces: 10 }],
      settlementMethod: 'reduce_debt',
    });

    assert.equal(LocalDatabase.canUpdatePurchaseInvoice(pur).safe, false);
    assert.equal(LocalDatabase.canDeletePurchaseInvoice(pur.id).safe, false);
    await assert.rejects(() => LocalDatabase.deletePurchaseInvoiceVerified(pur.id));

    const cust = LocalDatabase.addCustomer({
      name: 'زبون الحماية',
      shopName: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'USD',
    });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-GRD-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-07-07T12:00:00',
      currency: 'USD',
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: prod.unit,
          piecesPerCarton: 10,
          cartons: 2,
          pieces: 0,
          totalPieces: 20,
          unitPrice: 14,
          priceType: 'carton',
          itemTotal: 28,
          costPriceAtSale: 10,
          costCurrencyAtSale: 'USD',
          totalCostAtSale: 20,
          profitAtSale: 8,
        },
      ],
      subtotal: 28,
      discount: 0,
      finalTotal: 28,
      paidAmount: 0,
      remainingDebt: 28,
      previousCustomerBalance: 0,
      totalCost: 20,
      expectedProfit: 8,
      profitMarginPercent: 40,
    });
    await LocalDatabase.createSalesReturnVerified({
      invoiceId: inv.id,
      items: [{ itemIndex: 0, productId: prod.id, cartons: 1, pieces: 0, totalPieces: 10, isResalable: true }],
      settlementMethod: 'reduce_debt',
    });

    await assert.rejects(() => LocalDatabase.updateInvoiceVerified({ ...inv, notes: 'تعديل' }));
    await assert.rejects(() => LocalDatabase.deleteInvoiceVerified(inv.id));
    console.log('✓ [5/6] Edit/delete guards block mutation of invoices/purchases with active returns');
  }

  // 6. Backup export/import roundtrip & SQLite v11 schema persistence
  {
    const srBefore = LocalDatabase.getSalesReturns();
    const prBefore = LocalDatabase.getPurchaseReturns();
    const exBefore = LocalDatabase.getItemExchanges();
    assert.ok(srBefore.length >= 1 && prBefore.length >= 1);

    const backupJson = LocalDatabase.exportBackup();
    const valBefore = LocalDatabase.getTrueProjectValuation();

    LocalDatabase.resetToDefault();
    await LocalDatabase.flush();
    assert.equal(LocalDatabase.getSalesReturns().length, 0);

    const importRes = LocalDatabase.importBackup(backupJson);
    assert.equal(importRes.success, true, importRes.message);
    await LocalDatabase.flush();

    assert.equal(LocalDatabase.getSalesReturns().length, srBefore.length);
    assert.equal(LocalDatabase.getPurchaseReturns().length, prBefore.length);
    assert.equal(LocalDatabase.getItemExchanges().length, exBefore.length);

    const valAfter = LocalDatabase.getTrueProjectValuation();
    assert.equal(valAfter.mainResult.netProjectWorthUSD, valBefore.mainResult.netProjectWorthUSD);
    assert.equal(LocalDatabase.getCapitalReconciliation().settlementDifferenceUSD, 0);
    console.log('✓ [6/6] Backup export/import roundtrip & SQLite v11 persistence');
  }

  console.log('=== All Returns & Exchanges Tests PASSED ===');
}

runReturnsAndExchangesTests().catch((err) => {
  console.error('Returns & Exchanges tests failed:', err);
  process.exit(1);
});
