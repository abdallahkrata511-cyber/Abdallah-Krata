import { LocalDatabase } from '../services/db';
import { SqliteService } from '../services/sqlite';

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`❌ FAILED: ${message}`);
    throw new Error(`Assertion failed: ${message}`);
  }
  console.log(`✓ PASSED: ${message}`);
}

async function runV10BugFixTests() {
  console.log('============================================================');
  console.log('STARTING V10 BUG FIX VERIFICATION TEST SUITE');
  console.log('============================================================');

  // Test A: $300 customer debt, 1,000,000 SYP payment @ 13,000 => remaining = $223.0769
  console.log('\n--- TEST A: Customer $300 debt paid 1,000,000 SYP @ 13,000 ---');
  {
    const customer = LocalDatabase.addCustomer({
      name: 'عميل اختبار A',
      phone: '0999111222',
      shopName: 'محل A',
      address: 'دمشق',
      currency: 'USD',
      initialDebt: 300,
      initialDebtUSD: 300,
      initialDebtSYP: 0,
    });

    const payment = LocalDatabase.addCustomerPayment({
      customerId: customer.id,
      customerName: customer.name,
      amount: 1000000,
      currency: 'SYP',
      exchangeRate: 13000,
      date: new Date().toISOString(),
      paymentMethod: 'cash',
    });

    const bal = LocalDatabase.getCustomerDualBalance(customer.id);
    assert(Math.abs(bal.usd - 223.0769) < 0.001, `Customer remaining USD debt is $223.0769 (got ${bal.usd})`);
    assert(bal.syp === 0, `Customer SYP debt is 0 (got ${bal.syp})`);

    // Clean up
    LocalDatabase.deleteCustomerPayment(payment.id);
    LocalDatabase.deleteCustomer(customer.id);
  }

  // Test B: 500,000 SYP customer debt, $50 payment @ 13,000 => debt = 0, credit = 150,000 SYP
  console.log('\n--- TEST B: Customer 500,000 SYP debt paid $50 @ 13,000 ---');
  {
    const customer = LocalDatabase.addCustomer({
      name: 'عميل اختبار B',
      phone: '0999111333',
      shopName: 'محل B',
      address: 'دمشق',
      currency: 'SYP',
      initialDebt: 500000,
      initialDebtSYP: 500000,
      initialDebtUSD: 0,
    });

    const payment = LocalDatabase.addCustomerPayment({
      customerId: customer.id,
      customerName: customer.name,
      amount: 50,
      currency: 'USD',
      exchangeRate: 13000,
      date: new Date().toISOString(),
      paymentMethod: 'cash',
    });

    const bal = LocalDatabase.getCustomerDualBalance(customer.id);
    assert(bal.syp === 0, `Customer SYP debt is 0 (got ${bal.syp})`);
    assert(bal.usd === 0, `Customer USD debt is 0 (got ${bal.usd})`);
    assert(bal.creditSYP === 150000, `Customer credit is 150,000 SYP (got ${bal.creditSYP})`);

    // Clean up
    LocalDatabase.deleteCustomerPayment(payment.id);
    LocalDatabase.deleteCustomer(customer.id);
  }

  // Test C: Customer Credit 150,000, invoice 100,000 => remaining credit 50,000
  console.log('\n--- TEST C: Customer Credit 150,000 used on invoice 100,000 ---');
  {
    const customer = LocalDatabase.addCustomer({
      name: 'عميل اختبار C',
      phone: '0999111444',
      shopName: 'محل C',
      address: 'دمشق',
      currency: 'SYP',
      initialDebt: 0,
    });

    // Add manual credit 150,000 SYP
    const credits = LocalDatabase.getCustomerCredits();
    const credId = 'cred_test_c_' + Date.now();
    credits.push({
      id: credId,
      customerId: customer.id,
      customerName: customer.name,
      amount: 150000,
      remainingAmount: 150000,
      currency: 'SYP',
      sourceType: 'manual_adjustment',
      date: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    LocalDatabase.saveCustomerCredits(credits);

    // Create product
    const prod = LocalDatabase.addProduct({
      name: 'منتج اختبار C',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 50000,
      costCurrency: 'SYP',
      totalPiecesInStock: 10,
    });

    // Create Invoice for 100,000 SYP
    const invoice = LocalDatabase.createInvoice({
      invoiceNumber: 'INV-TEST-C',
      customerId: customer.id,
      customerName: customer.name,
      currency: 'SYP',
      items: [{
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 1,
        pieces: 0,
        totalPieces: 1,
        unitPrice: 100000,
        priceType: 'carton',
        itemTotal: 100000,
      }],
      subtotal: 100000,
      discount: 0,
      finalTotal: 100000,
      paidAmount: 0,
      remainingDebt: 100000,
      date: new Date().toISOString(),
    });

    assert(invoice.creditApplied === 100000, `Credit applied is 100,000 (got ${invoice.creditApplied})`);
    assert(invoice.remainingDebt === 0, `Invoice remaining debt is 0 (got ${invoice.remainingDebt})`);

    const avail = LocalDatabase.getCustomerAvailableCredit(customer.id);
    assert(avail.creditSYP === 50000, `Customer remaining credit is 50,000 (got ${avail.creditSYP})`);

    // Clean up
    LocalDatabase.deleteInvoice(invoice.id);
    LocalDatabase.saveCustomerCredits(LocalDatabase.getCustomerCredits().filter((c) => c.id !== credId));
    LocalDatabase.saveProducts(LocalDatabase.getProducts().filter((p) => p.id !== prod.id));
    LocalDatabase.deleteCustomer(customer.id);
  }

  // Test D: Two credits: 100,000 + 200,000, invoice uses 150,000, delete invoice => both restored exactly
  console.log('\n--- TEST D: Two credits (100,000 + 200,000) used 150,000, delete invoice restores both ---');
  {
    const customer = LocalDatabase.addCustomer({
      name: 'عميل اختبار D',
      phone: '0999111555',
      shopName: 'محل D',
      address: 'دمشق',
      currency: 'SYP',
      initialDebt: 0,
    });

    const credits = LocalDatabase.getCustomerCredits();
    const credAId = 'cred_test_da_' + Date.now();
    const credBId = 'cred_test_db_' + (Date.now() + 1);

    credits.push({
      id: credAId,
      customerId: customer.id,
      customerName: customer.name,
      amount: 100000,
      remainingAmount: 100000,
      currency: 'SYP',
      sourceType: 'manual_adjustment',
      date: '2026-01-01T10:00:00.000Z',
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
    });
    credits.push({
      id: credBId,
      customerId: customer.id,
      customerName: customer.name,
      amount: 200000,
      remainingAmount: 200000,
      currency: 'SYP',
      sourceType: 'manual_adjustment',
      date: '2026-01-02T10:00:00.000Z',
      createdAt: '2026-01-02T10:00:00.000Z',
      updatedAt: '2026-01-02T10:00:00.000Z',
    });
    LocalDatabase.saveCustomerCredits(credits);

    const prod = LocalDatabase.addProduct({
      name: 'منتج اختبار D',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 50000,
      costCurrency: 'SYP',
      totalPiecesInStock: 10,
    });

    const invoice = LocalDatabase.createInvoice({
      invoiceNumber: 'INV-TEST-D',
      customerId: customer.id,
      customerName: customer.name,
      currency: 'SYP',
      items: [{
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 1,
        pieces: 0,
        totalPieces: 1,
        unitPrice: 150000,
        priceType: 'carton',
        itemTotal: 150000,
      }],
      subtotal: 150000,
      discount: 0,
      finalTotal: 150000,
      paidAmount: 0,
      remainingDebt: 150000,
      date: '2026-01-03T10:00:00.000Z',
    });

    assert(invoice.creditApplied === 150000, `Invoice used 150,000 credit (got ${invoice.creditApplied})`);

    // Verify credits state: A should be 0, B should be 150,000
    const credsMid = LocalDatabase.getCustomerCredits();
    const midA = credsMid.find((c) => c.id === credAId);
    const midB = credsMid.find((c) => c.id === credBId);
    assert(midA?.remainingAmount === 0, `Credit A has 0 remaining (got ${midA?.remainingAmount})`);
    assert(midB?.remainingAmount === 150000, `Credit B has 150,000 remaining (got ${midB?.remainingAmount})`);

    // Delete invoice
    LocalDatabase.deleteInvoice(invoice.id);

    // Verify exact restoration
    const credsAfter = LocalDatabase.getCustomerCredits();
    const afterA = credsAfter.find((c) => c.id === credAId);
    const afterB = credsAfter.find((c) => c.id === credBId);
    assert(afterA?.remainingAmount === 100000, `Credit A restored exactly to 100,000 (got ${afterA?.remainingAmount})`);
    assert(afterB?.remainingAmount === 200000, `Credit B restored exactly to 200,000 (got ${afterB?.remainingAmount})`);

    // Clean up
    LocalDatabase.saveCustomerCredits(credsAfter.filter((c) => c.id !== credAId && c.id !== credBId));
    LocalDatabase.saveProducts(LocalDatabase.getProducts().filter((p) => p.id !== prod.id));
    LocalDatabase.deleteCustomer(customer.id);
  }

  // Test E: Other Debt $300, payment 1,000,000 SYP @ 13,000 => remaining $223.0769
  console.log('\n--- TEST E: Other Debt $300 paid 1,000,000 SYP @ 13,000 ---');
  {
    const seed = LocalDatabase.addCashTransaction({
      type: 'in',
      category: 'capital_deposit',
      title: 'إيداع تجريبي بالصندوق لتجربة E',
      amount: 1000,
      currency: 'USD',
      date: new Date().toISOString(),
      person: 'الشريك',
    });

    const initialUSD = LocalDatabase.getCashBoxSummary().expectedCashUSD;
    const initialSYP = LocalDatabase.getCashBoxSummary().expectedCashSYP;

    const debt = LocalDatabase.addOtherDebt({
      personName: 'شخص اختبار E',
      type: 'receivable',
      amount: 300,
      currency: 'USD',
      source: 'business_cash',
      date: new Date().toISOString(),
      status: 'active',
      isBusiness: true,
    });

    const { debt: updatedDebt, payment } = LocalDatabase.addOtherDebtPayment(debt.id, {
      amount: 1000000,
      paymentCurrency: 'SYP',
      exchangeRate: 13000,
      destination: 'business_cash',
      date: new Date().toISOString(),
    });

    assert(Math.abs((updatedDebt.remainingAmount || 0) - 223.0769) < 0.001, `Remaining debt is $223.0769 (got ${updatedDebt.remainingAmount})`);
    assert(payment.currency === 'SYP', `Payment currency recorded as SYP`);

    // Cashbox effect: SYP increased by 1,000,000, NO USD cash added for payment
    const midCash = LocalDatabase.getCashBoxSummary();
    assert(midCash.expectedCashSYP === initialSYP + 1000000, `Cashbox SYP increased by 1,000,000 (got ${midCash.expectedCashSYP})`);
    assert(midCash.expectedCashUSD === initialUSD - 300, `Cashbox USD reflects only initial loan out -$300, NO USD added (got ${midCash.expectedCashUSD})`);

    // Clean up
    LocalDatabase.deleteOtherDebt(debt.id);
    LocalDatabase.deleteCashTransaction(seed.id);
  }

  // Test F: Other Debt 500,000 SYP, payment $50 @ 13,000 => debt 0, credit 150,000 SYP
  console.log('\n--- TEST F: Other Debt 500,000 SYP paid $50 @ 13,000 ---');
  {
    const seedSYP = LocalDatabase.addCashTransaction({
      type: 'in',
      category: 'capital_deposit',
      title: 'إيداع تجريبي بالصندوق لتجربة F',
      amount: 1000000,
      currency: 'SYP',
      date: new Date().toISOString(),
      person: 'الشريك',
    });

    const debt = LocalDatabase.addOtherDebt({
      personName: 'شخص اختبار F',
      type: 'receivable',
      amount: 500000,
      currency: 'SYP',
      source: 'business_cash',
      date: new Date().toISOString(),
      status: 'active',
      isBusiness: true,
    });

    const { debt: updatedDebt, payment } = LocalDatabase.addOtherDebtPayment(debt.id, {
      amount: 50,
      paymentCurrency: 'USD',
      exchangeRate: 13000,
      destination: 'business_cash',
      date: new Date().toISOString(),
    });

    assert(updatedDebt.remainingAmount === 0, `Debt remaining amount is 0 (got ${updatedDebt.remainingAmount})`);
    assert(updatedDebt.creditAmount === 150000, `Debt credit amount is 150,000 SYP (got ${updatedDebt.creditAmount})`);

    // Clean up
    LocalDatabase.deleteOtherDebt(debt.id);
    LocalDatabase.deleteCashTransaction(seedSYP.id);
  }

  // Test G: Purchase 100, sell 40, attempt to change cost must be rejected
  console.log('\n--- TEST G: Purchase 100, sell 40, attempt to change cost must be rejected ---');
  {
    const prod = LocalDatabase.addProduct({
      name: 'منتج اختبار G',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 10,
      costCurrency: 'USD',
      totalPiecesInStock: 0,
    });

    const pur = LocalDatabase.createPurchaseInvoice({
      invoiceNumber: 'PUR-TEST-G',
      supplierId: 'supp_test_g',
      supplierName: 'مورد اختبار G',
      currency: 'USD',
      date: '2026-03-01T10:00:00.000Z',
      invoiceExchangeRate: 15000,
      items: [{
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 100,
        pieces: 0,
        totalPieces: 100,
        costPerCarton: 10,
        currency: 'USD',
        itemTotal: 1000,
      }],
      subtotal: 1000,
      discount: 0,
      finalTotal: 1000,
      totalUSD: 1000,
      totalSYP: 0,
      totalEquivalentUSD: 1000,
      paidUSD: 1000,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 1000,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      paidAmount: 1000,
      remainingDebt: 0,
    });

    // Sell 40 pieces
    const sale = LocalDatabase.createInvoice({
      invoiceNumber: 'INV-TEST-G',
      customerId: 'cust_test_g',
      customerName: 'عميل اختبار G',
      currency: 'USD',
      items: [{
        productId: prod.id,
        productName: prod.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 40,
        pieces: 0,
        totalPieces: 40,
        unitPrice: 15,
        priceType: 'carton',
        itemTotal: 600,
      }],
      subtotal: 600,
      discount: 0,
      finalTotal: 600,
      paidAmount: 600,
      remainingDebt: 0,
      date: '2026-03-02T10:00:00.000Z',
    });

    // Attempt to change cost to $12
    let threw = false;
    try {
      LocalDatabase.updatePurchaseInvoice({
        ...pur,
        items: [{
          ...pur.items[0],
          costPerCarton: 12,
          itemTotal: 1200,
        }],
        subtotal: 1200,
        finalTotal: 1200,
      });
    } catch (err: any) {
      threw = true;
      assert(err.message.includes('لا يمكن تعديل تكلفة هذا الصنف لأن جزءاً منه استُهلك في مبيعات سابقة'), `Rejected with correct error message: ${err.message}`);
    }
    assert(threw, 'Changing cost of consumed batch was successfully rejected');

    // Clean up
    LocalDatabase.deleteInvoice(sale.id);
    LocalDatabase.deletePurchaseInvoice(pur.id);
    LocalDatabase.saveProducts(LocalDatabase.getProducts().filter((p) => p.id !== prod.id));
  }

  // Test H: Purchase edit adding new product => new batch must exist
  console.log('\n--- TEST H: Purchase edit adding new product creates new batch ---');
  {
    const prod1 = LocalDatabase.addProduct({
      name: 'منتج اختبار H1',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 10,
      costCurrency: 'USD',
      totalPiecesInStock: 0,
    });
    const prod2 = LocalDatabase.addProduct({
      name: 'منتج اختبار H2',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 20,
      costCurrency: 'USD',
      totalPiecesInStock: 0,
    });

    const pur = LocalDatabase.createPurchaseInvoice({
      invoiceNumber: 'PUR-TEST-H',
      supplierId: 'supp_test_h',
      supplierName: 'مورد اختبار H',
      currency: 'USD',
      date: '2026-03-01T10:00:00.000Z',
      invoiceExchangeRate: 15000,
      items: [{
        productId: prod1.id,
        productName: prod1.name,
        unit: 'كرتونة',
        piecesPerCarton: 1,
        cartons: 50,
        pieces: 0,
        totalPieces: 50,
        costPerCarton: 10,
        currency: 'USD',
        itemTotal: 500,
      }],
      subtotal: 500,
      discount: 0,
      finalTotal: 500,
      totalUSD: 500,
      totalSYP: 0,
      totalEquivalentUSD: 500,
      paidUSD: 500,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 500,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      paidAmount: 500,
      remainingDebt: 0,
    });

    // Edit purchase to add prod2
    LocalDatabase.updatePurchaseInvoice({
      ...pur,
      items: [
        pur.items[0],
        {
          productId: prod2.id,
          productName: prod2.name,
          unit: 'كرتونة',
          piecesPerCarton: 1,
          cartons: 30,
          pieces: 0,
          totalPieces: 30,
          costPerCarton: 20,
          currency: 'USD',
          itemTotal: 600,
        },
      ],
      subtotal: 1100,
      finalTotal: 1100,
    });

    const batches = LocalDatabase.getInventoryBatches().filter((b) => b.purchaseInvoiceId === pur.id);
    assert(batches.length === 2, `Two batches exist for this purchase invoice (got ${batches.length})`);
    const b2 = batches.find((b) => b.productId === prod2.id);
    assert(b2?.remainingPieces === 30, `Batch for product 2 has 30 pieces (got ${b2?.remainingPieces})`);

    // Clean up
    LocalDatabase.deletePurchaseInvoice(pur.id);
    LocalDatabase.saveProducts(LocalDatabase.getProducts().filter((p) => p.id !== prod1.id && p.id !== prod2.id));
  }

  // Test I: Purchase edit removing unused product => batch must be removed
  console.log('\n--- TEST I: Purchase edit removing unused product removes batch ---');
  {
    const prod1 = LocalDatabase.addProduct({
      name: 'منتج اختبار I1',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 10,
      costCurrency: 'USD',
      totalPiecesInStock: 0,
    });
    const prod2 = LocalDatabase.addProduct({
      name: 'منتج اختبار I2',
      unit: 'كرتونة',
      piecesPerCarton: 1,
      purchaseCost: 20,
      costCurrency: 'USD',
      totalPiecesInStock: 0,
    });

    const pur = LocalDatabase.createPurchaseInvoice({
      invoiceNumber: 'PUR-TEST-I',
      supplierId: 'supp_test_i',
      supplierName: 'مورد اختبار I',
      currency: 'USD',
      date: '2026-03-01T10:00:00.000Z',
      invoiceExchangeRate: 15000,
      items: [
        {
          productId: prod1.id,
          productName: prod1.name,
          unit: 'كرتونة',
          piecesPerCarton: 1,
          cartons: 50,
          pieces: 0,
          totalPieces: 50,
          costPerCarton: 10,
          currency: 'USD',
          itemTotal: 500,
        },
        {
          productId: prod2.id,
          productName: prod2.name,
          unit: 'كرتونة',
          piecesPerCarton: 1,
          cartons: 30,
          pieces: 0,
          totalPieces: 30,
          costPerCarton: 20,
          currency: 'USD',
          itemTotal: 600,
        },
      ],
      subtotal: 1100,
      discount: 0,
      finalTotal: 1100,
      totalUSD: 1100,
      totalSYP: 0,
      totalEquivalentUSD: 1100,
      paidUSD: 1100,
      paidSYP: 0,
      paidSYPConvertedToUSD: 0,
      totalPaidEquivalentUSD: 1100,
      remainingDebtUSD: 0,
      supplierCreditUSD: 0,
      paidAmount: 1100,
      remainingDebt: 0,
    });

    // Remove prod2 in edit
    LocalDatabase.updatePurchaseInvoice({
      ...pur,
      items: [pur.items[0]],
      subtotal: 500,
      finalTotal: 500,
    });

    const batches = LocalDatabase.getInventoryBatches().filter((b) => b.purchaseInvoiceId === pur.id);
    assert(batches.length === 1, `Only 1 batch exists now (got ${batches.length})`);
    assert(batches[0].productId === prod1.id, `Remaining batch is prod1`);

    // Clean up
    LocalDatabase.deletePurchaseInvoice(pur.id);
    LocalDatabase.saveProducts(LocalDatabase.getProducts().filter((p) => p.id !== prod1.id && p.id !== prod2.id));
  }

  // Test J: Capital linked to supplier: create two identical supplier payments, delete one capital tx => only its own supplier tx is deleted
  console.log('\n--- TEST J: Capital linked to supplier by ID: delete one preserves other identical ---');
  {
    const supp = LocalDatabase.addSupplier({
      name: 'مورد اختبار J',
      company: 'شركة J',
      phone: '0999555666',
      currency: 'USD',
      initialDebt: 5000,
    });

    // Add first capital payment of $1,000 to this supplier
    const cap1 = LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      partnerName: 'الشريك J',
      amount: 1000,
      equivalentUSD: 1000,
      currency: 'USD',
      depositDestination: 'direct_supplier_payment',
      supplierId: supp.id,
      supplierName: supp.name,
      date: new Date().toISOString(),
      notes: 'دفعة أولى متطابقة',
    });

    // Add second capital payment of identical $1,000 to this supplier
    const cap2 = LocalDatabase.addPartnerCapitalTransaction({
      type: 'deposit',
      partnerName: 'الشريك J',
      amount: 1000,
      equivalentUSD: 1000,
      currency: 'USD',
      depositDestination: 'direct_supplier_payment',
      supplierId: supp.id,
      supplierName: supp.name,
      date: new Date().toISOString(),
      notes: 'دفعة ثانية متطابقة',
    });

    let suppTxs = LocalDatabase.getSupplierTransactions().filter((st) => st.supplierId === supp.id);
    assert(suppTxs.length === 2, `Supplier has 2 payments of $1000 (got ${suppTxs.length})`);

    // Delete cap1
    LocalDatabase.deletePartnerCapitalTransaction(cap1.id);

    suppTxs = LocalDatabase.getSupplierTransactions().filter((st) => st.supplierId === supp.id);
    assert(suppTxs.length === 1, `Only 1 supplier transaction remains after deleting cap1 (got ${suppTxs.length})`);
    assert(suppTxs[0].relatedCapitalTransactionId === cap2.id, `Remaining supplier transaction is strictly linked to cap2`);

    // Clean up
    LocalDatabase.deletePartnerCapitalTransaction(cap2.id);
    LocalDatabase.deleteSupplier(supp.id);
  }

  // Test K: Backup -> Clear -> Restore => customer credits and allocations must remain
  console.log('\n--- TEST K: Backup -> Clear -> Restore preserves customer credits and allocations ---');
  {
    const customer = LocalDatabase.addCustomer({
      name: 'عميل اختبار K',
      phone: '0999888999',
      shopName: 'محل K',
      address: 'دمشق',
      currency: 'SYP',
      initialDebt: 0,
    });

    const credId = 'cred_test_k_' + Date.now();
    const credits = LocalDatabase.getCustomerCredits();
    credits.push({
      id: credId,
      customerId: customer.id,
      customerName: customer.name,
      amount: 888000,
      remainingAmount: 888000,
      currency: 'SYP',
      sourceType: 'manual_adjustment',
      date: new Date().toISOString(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    LocalDatabase.saveCustomerCredits(credits);

    const allocId = 'alloc_test_k_' + Date.now();
    const allocs = LocalDatabase.getCustomerCreditAllocations();
    allocs.push({
      id: allocId,
      invoiceId: 'inv_test_k',
      creditId: credId,
      customerId: customer.id,
      amountUsed: 111000,
      currency: 'SYP',
      createdAt: new Date().toISOString(),
    });
    LocalDatabase.saveCustomerCreditAllocations(allocs);

    // Export backup
    const backupJson = LocalDatabase.exportBackup();
    const parsedBackup = JSON.parse(backupJson);
    assert(parsedBackup.recordCounts?.customerCredits !== undefined, 'Backup recordCounts includes customerCredits');
    assert(parsedBackup.recordCounts?.customerCreditAllocations !== undefined, 'Backup recordCounts includes customerCreditAllocations');
    assert(Array.isArray(parsedBackup.customerCredits), 'Backup contains customerCredits array');
    assert(Array.isArray(parsedBackup.customerCreditAllocations), 'Backup contains customerCreditAllocations array');

    // Clear credits
    LocalDatabase.saveCustomerCredits([]);
    LocalDatabase.saveCustomerCreditAllocations([]);
    assert(LocalDatabase.getCustomerCredits().length === 0, 'Customer credits cleared');
    assert(LocalDatabase.getCustomerCreditAllocations().length === 0, 'Customer credit allocations cleared');

    // Restore backup
    const res = LocalDatabase.importBackup(backupJson);
    assert(res.success === true, 'Backup restore succeeded');

    const restoredCredits = LocalDatabase.getCustomerCredits();
    const restoredAllocs = LocalDatabase.getCustomerCreditAllocations();
    const myCred = restoredCredits.find((c) => c.id === credId);
    const myAlloc = restoredAllocs.find((a) => a.id === allocId);

    assert(myCred !== undefined, 'Customer credit successfully restored');
    assert(myCred?.amount === 888000, 'Customer credit amount matches 888,000');
    assert(myAlloc !== undefined, 'Customer credit allocation successfully restored');
    assert(myAlloc?.amountUsed === 111000, 'Customer allocation amountUsed matches 111,000');

    // Clean up
    LocalDatabase.saveCustomerCredits(restoredCredits.filter((c) => c.id !== credId));
    LocalDatabase.saveCustomerCreditAllocations(restoredAllocs.filter((a) => a.id !== allocId));
    LocalDatabase.deleteCustomer(customer.id);
  }

  console.log('\n============================================================');
  console.log('ALL V10 BUG FIX VERIFICATION TESTS PASSED 100%! ✓');
  console.log('============================================================');
}

runV10BugFixTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
