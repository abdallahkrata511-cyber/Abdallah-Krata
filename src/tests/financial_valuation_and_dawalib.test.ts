import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';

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
async function freshDb(initialCashUSD = 1000, initialCashSYP = 0, capitalUSD = 1000, rate = 15000) {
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
    initialCashUSD,
    initialCashSYP,
    hasPartner: false,
    partnerCapitalUSD: capitalUSD,
  };
  LocalDatabase.saveSettings(settings);
  await LocalDatabase.flush();
  return settings;
}

async function runFinancialValuationAndDawalibTests(): Promise<void> {
  console.log('\n================================================================');
  console.log('🧪 FINANCIAL VALUATION, "الدواليب" $350 & FIXED-USD PROFIT TESTS');
  console.log('================================================================\n');

  // 1. Dawalib ($350) bought on credit as OWNED ASSET
  console.log('--- 1. Dawalib ($350) as owned_asset + partial cash settlement ---');
  {
    await freshDb(1000, 0, 1000, 15000);
    const debt = LocalDatabase.addOtherDebt({
      personName: 'ورشة الدواليب',
      type: 'payable',
      amount: 350,
      currency: 'USD',
      amountUSD: 350,
      amountSYP: 0,
      entryMode: 'non_cash_project',
      source: 'other_project_account',
      destination: 'other_project_account',
      isBusiness: true,
      assetNature: 'owned_asset',
      date: '2026-01-10',
      notes: 'دواليب سيارة التوزيع',
      status: 'active',
    });

    const val1 = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(val1.assets.cashTotalInUSD, 1000, 0.01, 'Cash stays $1,000 when bought on credit');
    assertClose(val1.assets.equipmentAndFixedAssetsUSD ?? 0, 350, 0.01, 'Owned asset adds +$350 to project assets');
    assertClose(val1.assets.totalAssetsUSD, 1350, 0.01, 'Total assets = $1,350');
    assertClose(val1.liabilities.otherAndPersonalPayablesInUSD, 350, 0.01, 'Liability includes $350 Dawalib debt');
    assertClose(val1.liabilities.totalLiabilitiesUSD, 350, 0.01, 'Total liabilities = $350');
    assertClose(val1.mainResult.netProjectWorthUSD, 1000, 0.01, 'Net Worth stays $1,000 ($1,350 - $350)');
    assertClose(val1.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'P&L is $0.00 (capital asset purchase is not a loss)');
    assertClose(val1.profitBreakdown.analyzedTotalProfitUSD, 0, 0.01, 'Analytical P&L also equals $0.00');

    // Pay $100 cash from business cashbox toward Dawalib debt
    LocalDatabase.addOtherDebtDualPayment(debt.id, {
      amountUSD: 100,
      amountSYP: 0,
      source: 'business_cash',
      date: '2026-01-15',
    });

    const val2 = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(val2.assets.cashTotalInUSD, 900, 0.01, 'Cash reduced to $900 after $100 payment');
    assertClose(val2.assets.equipmentAndFixedAssetsUSD ?? 0, 350, 0.01, 'Owned asset still valued at $350');
    assertClose(val2.liabilities.totalLiabilitiesUSD, 250, 0.01, 'Liability reduced to $250');
    assertClose(val2.mainResult.netProjectWorthUSD, 1000, 0.01, 'Net Worth remains $1,000 ($1,250 - $250)');
    assertClose(val2.mainResult.cumulativeProfitLossUSD, 0, 0.01, 'Zero double counting: P&L remains $0.00 after repayment');
  }

  // 2. Dawalib ($350) on credit for RENTED VEHICLE / OPERATING EXPENSE
  console.log('\n--- 2. Dawalib ($350) as expense_or_rental + full cash settlement ---');
  {
    await freshDb(1000, 0, 1000, 15000);
    const debt = LocalDatabase.addOtherDebt({
      personName: 'دواليب مركبة مستأجرة',
      type: 'payable',
      amount: 350,
      currency: 'USD',
      amountUSD: 350,
      amountSYP: 0,
      entryMode: 'non_cash_project',
      source: 'other_project_account',
      destination: 'other_project_account',
      isBusiness: true,
      assetNature: 'expense_or_rental',
      date: '2026-01-10',
      notes: 'دواليب لمركبة مستأجرة بالدين',
      status: 'active',
    });

    const val1 = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(val1.assets.equipmentAndFixedAssetsUSD ?? 0, 0, 0.01, 'Rented vehicle equipment adds $0 owned assets');
    assertClose(val1.assets.totalAssetsUSD, 1000, 0.01, 'Total assets = $1,000');
    assertClose(val1.liabilities.totalLiabilitiesUSD, 350, 0.01, 'Liability = $350');
    assertClose(val1.mainResult.netProjectWorthUSD, 650, 0.01, 'Net Worth = $650');
    assertClose(val1.mainResult.cumulativeProfitLossUSD, -350, 0.01, 'P&L = -$350');
    assertClose(val1.profitBreakdown.creditEquipmentAndRentalExpensesInUSD ?? 0, 350, 0.01, 'Breakdown shows $350 credit rental/equipment expense');
    assertClose(val1.profitBreakdown.analyzedTotalProfitUSD, -350, 0.01, 'Analytical P&L reconciles to -$350');

    // Settle full $350 from business cashbox
    LocalDatabase.addOtherDebtDualPayment(debt.id, {
      amountUSD: 350,
      amountSYP: 0,
      source: 'business_cash',
      date: '2026-01-20',
    });

    const val2 = LocalDatabase.getTrueProjectValuation(15000);
    assertClose(val2.assets.totalAssetsUSD, 650, 0.01, 'Cash reduced to $650 after full payment');
    assertClose(val2.liabilities.totalLiabilitiesUSD, 0, 0.01, 'Liability reduced to $0');
    assertClose(val2.mainResult.netProjectWorthUSD, 650, 0.01, 'Net Worth remains $650');
    assertClose(val2.mainResult.cumulativeProfitLossUSD, -350, 0.01, 'No double counting: P&L remains -$350 after settlement');
    assertClose(val2.profitBreakdown.analyzedTotalProfitUSD, -350, 0.01, 'Analytical P&L still reconciles to -$350');
  }

  // 3. Fixed-USD Invoice Profit & FX Revaluation Stability
  console.log('\n--- 3. Fixed-USD Invoice Valuation & FX Revaluation Stability ---');
  {
    await freshDb(1000, 0, 1000, 15000);
    const prod = LocalDatabase.addProduct({
      name: 'زيت نباتي',
      unit: 'كرتونة',
      piecesPerCarton: 12,
      purchaseCost: 24, // $24 per 12-piece carton ($2 per piece)
      costCurrency: 'USD',
      sellingPrice: 30,
      totalPiecesInStock: 120,
    });
    const cust = LocalDatabase.addCustomer({
      name: 'سوبرماركت النور',
      shopName: '',
      phone: '',
      address: '',
      initialDebt: 0,
      currency: 'SYP',
    });

    // Sell 2 cartons ($60 total, COGS $48, profit $12) with fixedUSD displayed as SYP
    await LocalDatabase.createInvoiceVerified({
      invoiceNumber: 'INV-FX-1',
      customerId: cust.id,
      customerName: cust.name,
      date: '2026-02-01T10:00:00.000Z',
      currency: 'SYP',
      isFixedUSD: true,
      fixedExchangeRate: 15000,
      fixedUSDAmount: 60,
      exchangeRate: 15000,
      items: [
        {
          productId: prod.id,
          productName: prod.name,
          unit: 'كرتونة',
          piecesPerCarton: 12,
          cartons: 2,
          pieces: 0,
          totalPieces: 24,
          priceType: 'carton',
          unitPrice: 450000,
          itemTotal: 900000,
          costPriceAtSale: 360000,
          costCurrencyAtSale: 'SYP',
          totalCostAtSale: 720000,
          profitAtSale: 180000,
        },
      ],
      subtotal: 900000,
      discount: 0,
      finalTotal: 900000,
      paidAmount: 0,
      remainingDebt: 900000,
      paymentMethod: 'cash',
      totalCost: 720000,
      expectedProfit: 180000,
    });

    // Evaluate at higher FX rate (20,000): USD debt ($60) stays $60!
    const valAt20k = LocalDatabase.getTrueProjectValuation(20000);
    assertClose(valAt20k.profitBreakdown.grossSalesRevenueUSD, 60, 0.01, 'FixedUSD invoice revenue = $60 even when FX changes to 20,000');
    assertClose(valAt20k.profitBreakdown.fifoCogsUSD, 48, 0.01, 'FIFO COGS = $48');
    assertClose(valAt20k.profitBreakdown.grossSalesProfitUSD, 12, 0.01, 'Gross sales profit = $12');
    assertClose(valAt20k.assets.customerReceivablesUSD, 60, 0.01, 'Customer receivable tracked in USD = $60');
  }

  console.log('\n🎉 All Financial Valuation & "الدواليب" $350 tests passed!\n');
}

runFinancialValuationAndDawalibTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
