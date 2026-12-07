import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';
import { computeInvoiceDisplaySummary } from '../services/invoiceSummary';
import { buildInvoiceHtml } from '../services/pdfExport';
import { BluetoothThermalPrinter } from '../services/bluetoothPrinter';
import { computeSalesInvoicePaymentSplit } from '../services/salesPaymentHelpers';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    console.error(`❌ TEST FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message}`);
}

function assertClose(actual: number, expected: number, tolerance = 0.05, message = ''): void {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    console.error(`❌ TEST FAILED: ${message} (expected ~${expected}, got ${actual}, diff=${diff})`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ [PASS] ${message} (${actual} ≈ ${expected})`);
}

let sqliteReady = false;
async function freshDb(rate = 15000) {
  if (!sqliteReady) {
    const adapter = await SqliteService.createSqlJsAdapter();
    SqliteService.setTestingDatabase(adapter);
    await LocalDatabase.init(true);
    sqliteReady = true;
  } else {
    await LocalDatabase.flush();
    LocalDatabase.resetToDefault();
    await LocalDatabase.flush();
  }
  const settings = {
    ...LocalDatabase.getSettings(),
    exchangeRate: rate,
    initialCashUSD: 2000,
    initialCashSYP: 5000000,
    partnerCapitalUSD: 2000,
    hasPartner: false,
    centerName: 'مركز العطايا',
    receiptFooter: 'شكراً لتعاملكم معنا',
  };
  LocalDatabase.saveSettings(settings);
  await LocalDatabase.flush();
  return settings;
}

async function runInvoicePrintParityTests(): Promise<void> {
  console.log('\n================================================================');
  console.log('🧪 INVOICE SCREEN <-> PRINT PARITY (ALL 10 SCENARIOS) TEST SUITE');
  console.log('================================================================\n');

  const settings = await freshDb(15000);

  const prodUSD = LocalDatabase.addProduct({
    name: 'سكر أبيض 10 كغ',
    unit: 'كرتونة',
    piecesPerCarton: 10,
    purchaseCost: 10,
    costCurrency: 'USD',
    sellingPrice: 15,
    totalPiecesInStock: 500,
  });

  const prodSYP = LocalDatabase.addProduct({
    name: 'شاي أخضر علب',
    unit: 'كرتونة',
    piecesPerCarton: 20,
    purchaseCost: 100000,
    costCurrency: 'SYP',
    sellingPrice: 120000,
    totalPiecesInStock: 1000,
  });

  // Scenario 1: Cash invoice in SYP (no prior debt)
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 1 - نقدي ليرة', shopName: '', phone: '', address: '', initialDebt: 0, currency: 'SYP' });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-1',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-01T10:00:00.000Z',
      currency: 'SYP',
      exchangeRate: 15000,
      items: [{
        productId: prodSYP.id,
        productName: prodSYP.name,
        unit: 'كرتونة',
        piecesPerCarton: 20,
        cartons: 2,
        pieces: 0,
        totalPieces: 40,
        priceType: 'carton',
        unitPrice: 120000,
        itemTotal: 240000,
        costPriceAtSale: 100000,
        costCurrencyAtSale: 'SYP',
        totalCostAtSale: 200000,
        profitAtSale: 40000,
      }],
      subtotal: 240000,
      discount: 0,
      finalTotal: 240000,
      paidAmount: 240000,
      remainingDebt: 0,
      paymentMethod: 'cash',
      totalCost: 200000,
      expectedProfit: 40000,
    });
    const s = computeInvoiceDisplaySummary(inv, settings);
    const html = buildInvoiceHtml(inv, settings, '80mm');
    const thermal = BluetoothThermalPrinter.buildInvoiceThermalPayload(inv, settings, '80mm');
    assertClose(s.currentInvoiceTotal, 240000, 1, 'S1: Cash SYP current total = 240,000');
    assertClose(s.finalCustomerDebtSYP, 0, 1, 'S1: Final SYP debt = 0');
    assert(html.includes('240,000') && thermal.invoice.displaySummary.isSettledInFull, 'S1: HTML & Thermal payload parity');
  }

  // Scenario 2: Credit (آجل) USD invoice with prior USD debt
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 2 - آجل دولار', shopName: '', phone: '', address: '', initialDebt: 0, initialDebtUSD: 50, initialDebtSYP: 0, currency: 'USD' });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-2',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-02T10:00:00.000Z',
      currency: 'USD',
      exchangeRate: 15000,
      items: [{
        productId: prodUSD.id,
        productName: prodUSD.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 2,
        pieces: 0,
        totalPieces: 20,
        priceType: 'carton',
        unitPrice: 15,
        itemTotal: 30,
        costPriceAtSale: 10,
        costCurrencyAtSale: 'USD',
        totalCostAtSale: 20,
        profitAtSale: 10,
      }],
      subtotal: 30,
      discount: 0,
      finalTotal: 30,
      paidAmount: 0,
      remainingDebt: 30,
      paymentMethod: 'cash',
      totalCost: 20,
      expectedProfit: 10,
    });
    const s = computeInvoiceDisplaySummary(inv, settings);
    assertClose(s.previousBalanceUSD, 50, 0.01, 'S2: Prior USD debt stored & displayed = $50');
    assertClose(s.currentInvoiceTotal, 30, 0.01, 'S2: Current invoice total stays $30 (not mixed with old debt)');
    assertClose(s.finalCustomerDebtUSD, 80, 0.01, 'S2: Final USD customer debt = $80');
  }

  // Scenario 3: Partial payment in SYP with discount (via bank/transfer)
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 3 - جزئي مع خصم', shopName: '', phone: '', address: '', initialDebt: 0, currency: 'SYP' });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-3',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-03T10:00:00.000Z',
      currency: 'SYP',
      exchangeRate: 15000,
      items: [{
        productId: prodSYP.id,
        productName: prodSYP.name,
        unit: 'كرتونة',
        piecesPerCarton: 20,
        cartons: 5,
        pieces: 0,
        totalPieces: 100,
        priceType: 'carton',
        unitPrice: 120000,
        itemTotal: 600000,
        costPriceAtSale: 100000,
        costCurrencyAtSale: 'SYP',
        totalCostAtSale: 500000,
        profitAtSale: 100000,
      }],
      subtotal: 600000,
      discount: 50000,
      finalTotal: 550000,
      paidAmount: 200000,
      remainingDebt: 350000,
      paymentMethod: 'transfer',
      totalCost: 500000,
      expectedProfit: 50000,
    });
    const s = computeInvoiceDisplaySummary(inv, settings);
    const html = buildInvoiceHtml(inv, settings, '80mm');
    assert(s.showDiscount && s.subtotal === 600000 && s.discount === 50000, 'S3: Pre-discount subtotal & discount shown');
    assertClose(s.remainingCurrentInvoice, 350000, 1, 'S3: Remaining current = 350,000');
    assert(html.includes('حوالة') && html.includes('600,000'), 'S3: Transfer label and subtotal in HTML');
  }

  // Scenario 4 & 5: Split payment paying old debt + current + overpayment creating credit
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 4/5 - تقسيم وفائض', shopName: '', phone: '', address: '', initialDebt: 0, initialDebtUSD: 40, initialDebtSYP: 0, currency: 'USD' });
    const dist = computeSalesInvoicePaymentSplit({
      invoiceCurrency: 'USD',
      invoiceFinalTotal: 30,
      isFixedUSD: false,
      previousDebtUSD: 40,
      previousDebtSYP: 0,
      receivedAmount: 90,
      receivedCurrency: 'USD',
      paymentExchangeRate: 15000,
      mode: 'old_debt_then_current',
      paymentMethod: 'cash',
    });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-4',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-04T10:00:00.000Z',
      currency: 'USD',
      exchangeRate: 15000,
      items: [{
        productId: prodUSD.id,
        productName: prodUSD.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 2,
        pieces: 0,
        totalPieces: 20,
        priceType: 'carton',
        unitPrice: 15,
        itemTotal: 30,
        costPriceAtSale: 10,
        costCurrencyAtSale: 'USD',
        totalCostAtSale: 20,
        profitAtSale: 10,
      }],
      subtotal: 30,
      discount: 0,
      finalTotal: 30,
      paidAmount: 30,
      remainingDebt: 0,
      paymentMethod: 'cash',
      paymentDistribution: dist.distribution,
      totalCost: 20,
      expectedProfit: 10,
    });
    const s = computeInvoiceDisplaySummary(inv, settings);
    assert(s.hasSplitPayment, 'S4/S5: Split payment flag active');
    assertClose(s.receivedAmount, 90, 0.01, 'S4/S5: Received amount = $90');
    assertClose(s.allocatedToOldUSD, 40, 0.01, 'S4: Allocated to old USD debt = $40');
    assertClose(s.excessCreditAmount, 20, 0.01, 'S5: Excess credit = $20');
    assertClose(s.finalCustomerCreditUSD, 20, 0.01, 'S5: Final customer credit USD = $20');

    // Scenario 6: New invoice automatically consumes previous customer credit
    const inv2 = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-6',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-05T10:00:00.000Z',
      currency: 'USD',
      exchangeRate: 15000,
      items: [{
        productId: prodUSD.id,
        productName: prodUSD.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 2,
        pieces: 0,
        totalPieces: 20,
        priceType: 'carton',
        unitPrice: 15,
        itemTotal: 30,
        costPriceAtSale: 10,
        costCurrencyAtSale: 'USD',
        totalCostAtSale: 20,
        profitAtSale: 10,
      }],
      subtotal: 30,
      discount: 0,
      finalTotal: 30,
      paidAmount: 0,
      remainingDebt: 30,
      paymentMethod: 'cash',
      totalCost: 20,
      expectedProfit: 10,
    });
    const s2 = computeInvoiceDisplaySummary(inv2, settings);
    assertClose(s2.creditApplied, 20, 0.01, 'S6: Prior credit applied = $20');
    assertClose(s2.previousCreditUSD, 20, 0.01, 'S6: Previous credit USD persisted = $20');
    assertClose(s2.finalCustomerDebtUSD, 10, 0.01, 'S6: Final customer debt USD = $10');
  }

  // Scenario 7: Cross-currency payment (SYP invoice paid in USD)
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 7 - دفع بعملة مختلفة', shopName: '', phone: '', address: '', initialDebt: 0, currency: 'SYP' });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-7',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-06T10:00:00.000Z',
      currency: 'SYP',
      exchangeRate: 15000,
      items: [{
        productId: prodSYP.id,
        productName: prodSYP.name,
        unit: 'كرتونة',
        piecesPerCarton: 20,
        cartons: 2,
        pieces: 10,
        totalPieces: 50,
        priceType: 'carton',
        unitPrice: 120000,
        itemTotal: 300000,
        costPriceAtSale: 100000,
        costCurrencyAtSale: 'SYP',
        totalCostAtSale: 250000,
        profitAtSale: 50000,
      }],
      subtotal: 300000,
      discount: 0,
      finalTotal: 300000,
      paidAmount: 300000,
      paidOriginalAmount: 20,
      paidOriginalCurrency: 'USD',
      paymentExchangeRate: 15000,
      remainingDebt: 0,
      paymentMethod: 'cash',
      totalCost: 250000,
      expectedProfit: 50000,
    });
    const s = computeInvoiceDisplaySummary(inv, settings);
    const html = buildInvoiceHtml(inv, settings, '80mm');
    assert(s.hasCrossCurrencyPayment, 'S7: Cross-currency payment detected');
    assert(html.includes('20 $') || html.includes('20$'), 'S7: Original paid USD amount displayed in HTML');
  }

  // Scenario 8: Fixed-USD invoice NEVER leaks exchange rate in printed HTML or thermal summary
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 8 - دولار ثابت', shopName: '', phone: '', address: '', initialDebt: 0, currency: 'SYP' });
    const inv = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-8',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-07T10:00:00.000Z',
      currency: 'SYP',
      isFixedUSD: true,
      fixedExchangeRate: 15678,
      fixedUSDAmount: 30,
      exchangeRate: 15678,
      items: [{
        productId: prodUSD.id,
        productName: prodUSD.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 2,
        pieces: 0,
        totalPieces: 20,
        priceType: 'carton',
        unitPrice: 235170,
        itemTotal: 470340,
        costPriceAtSale: 156780,
        costCurrencyAtSale: 'SYP',
        totalCostAtSale: 313560,
        profitAtSale: 156780,
      }],
      subtotal: 470340,
      discount: 0,
      finalTotal: 470340,
      paidAmount: 0,
      remainingDebt: 470340,
      paymentMethod: 'cash',
      totalCost: 313560,
      expectedProfit: 156780,
    });
    const html = buildInvoiceHtml(inv, settings, '80mm');
    const thermal = BluetoothThermalPrinter.buildInvoiceThermalPayload(inv, settings, '80mm');
    assert(!html.includes('15,678') && !html.includes('سعر الصرف'), 'S8: FixedUSD HTML never shows FX rate');
    assert(thermal.invoice.displaySummary.isFixedUSD && thermal.invoice.displaySummary.fixedUSDAmount === 30, 'S8: Thermal summary carries fixedUSD amount cleanly');
  }

  // Scenario 9 & 10: Edit invoice & mixed cartons+pieces unit item parity
  {
    const c = LocalDatabase.addCustomer({ name: 'عميل 9/10 - تعديل وفرط', shopName: '', phone: '', address: '', initialDebt: 0, currency: 'USD' });
    const created = await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-9',
      customerId: c.id,
      customerName: c.name,
      date: '2026-03-08T10:00:00.000Z',
      currency: 'USD',
      exchangeRate: 15000,
      items: [{
        productId: prodUSD.id,
        productName: prodUSD.name,
        unit: 'كرتونة',
        piecesPerCarton: 10,
        cartons: 1,
        pieces: 5,
        totalPieces: 15,
        priceType: 'carton',
        unitPrice: 15,
        itemTotal: 22.5,
        costPriceAtSale: 10,
        costCurrencyAtSale: 'USD',
        totalCostAtSale: 15,
        profitAtSale: 7.5,
      }],
      subtotal: 22.5,
      discount: 0,
      finalTotal: 22.5,
      paidAmount: 10,
      remainingDebt: 12.5,
      paymentMethod: 'cash',
      totalCost: 15,
      expectedProfit: 7.5,
    });
    await LocalDatabase.updateInvoiceVerified({
      ...created,
      paidAmount: 22.5,
      remainingDebt: 0,
    });
    const updated = LocalDatabase.getInvoices().find((i) => i.id === created.id)!;
    const s = computeInvoiceDisplaySummary(updated, settings);
    assertClose(s.remainingCurrentInvoice, 0, 0.01, 'S9: Edited invoice updates remaining to 0');
    assertClose(s.currentInvoiceTotal, 22.5, 0.01, 'S10: Mixed 1 carton + 5 pieces total = $22.50');
  }

  console.log('\n🎉 All 10 Invoice/Print parity scenarios passed!\n');
}

runInvoicePrintParityTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
