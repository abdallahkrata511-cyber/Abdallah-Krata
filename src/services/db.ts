import {
  AppSettings,
  Currency,
  Product,
  Customer,
  Invoice,
  PurchaseInvoice,
  CustomerPayment,
  Supplier,
  SupplierTransaction,
  SupplierPaymentAllocation,
  Expense,
  CashTransaction,
  UsdPurchase,
  GoodsWithdrawal,
  PartnerCapital,
  PartnerCapitalRepayment,
  PartnerCapitalTransaction,
  InventoryBatch,
  DailyInventoryAudit,
  InventoryItemBreakdown,
  ProjectReconciliation,
} from '../types';
import {
  initialSettings,
  initialProducts,
  initialCustomers,
  initialSuppliers,
  initialExpenses,
  initialInvoices,
  initialPurchaseInvoices,
  initialCustomerPayments,
  initialSupplierTransactions,
} from './seedData';
import { SqliteService } from './sqlite';

// المحاصصة المحاسبية الدقيقة لسداد فواتير المشتريات متعددة العملات
export function calculateSupplierPaymentAllocation(params: {
  totalUSD: number;
  totalSYP: number;
  invoiceExchangeRate: number;
  paidSYP: number;
  paidUSD: number;
  discountUSD?: number;
}): SupplierPaymentAllocation {
  const { totalUSD, totalSYP, invoiceExchangeRate, paidSYP, paidUSD } = params;
  const rate = invoiceExchangeRate > 0 ? invoiceExchangeRate : 15000;
  const netUSD = Math.max(0, totalUSD - (params.discountUSD || 0));

  // 1. تغطية بند الليرة السورية أولاً
  const allocatedToSYPPortion = Math.min(paidSYP, totalSYP);
  const remainingSYPPortionUnpaid = Math.max(0, totalSYP - paidSYP);
  const excessPaidSYP = Math.max(0, paidSYP - totalSYP);
  const excessPaidSYPConvertedUSD = rate > 0 ? Number((excessPaidSYP / rate).toFixed(4)) : 0;

  // 2. تغطية بند الدولار بالمدفوع دولار
  const allocatedToUSDPortionFromUSD = Math.min(paidUSD, netUSD);
  const remainingUSDAfterUSDPayment = Math.max(0, netUSD - paidUSD);
  const excessPaidUSD = Math.max(0, paidUSD - netUSD);

  // 3. تغطية المتبقي من بند الدولار من فائض الليرة المحول حصراً بسعر صرف الفاتورة
  const allocatedToUSDPortionFromExcessSYP = Math.min(remainingUSDAfterUSDPayment, excessPaidSYPConvertedUSD);
  const remainingUSDPortionUnpaid = Math.max(0, Number((remainingUSDAfterUSDPayment - allocatedToUSDPortionFromExcessSYP).toFixed(4)));
  const excessSYPAfterUSD = Math.max(0, Number((excessPaidSYPConvertedUSD - remainingUSDAfterUSDPayment).toFixed(4)));

  // 4. في حال وجود فائض دولار مسدد لتغطية متبقي الليرة
  const excessUSDConvertedToSYP = excessPaidUSD * rate;
  const allocatedToSYPPortionFromExcessUSD = Math.min(remainingSYPPortionUnpaid, excessUSDConvertedToSYP);
  const finalRemainingSYP = Math.max(0, remainingSYPPortionUnpaid - allocatedToSYPPortionFromExcessUSD);
  const excessUSDAfterSYP = Math.max(0, Number((excessPaidUSD - (remainingSYPPortionUnpaid > 0 ? remainingSYPPortionUnpaid / rate : 0)).toFixed(4)));

  // 5. الأرصدة النهائية
  const finalSupplierCreditUSD = Number((excessSYPAfterUSD + excessUSDAfterSYP).toFixed(2));
  const finalRemainingDebtUSD = Number((remainingUSDPortionUnpaid + (rate > 0 ? finalRemainingSYP / rate : 0)).toFixed(2));

  return {
    originalPaidSYP: paidSYP,
    originalPaidUSD: paidUSD,
    allocatedToSYPPortion,
    remainingSYPPortionUnpaid: finalRemainingSYP,
    excessPaidSYP,
    excessPaidSYPConvertedUSD: Number(excessPaidSYPConvertedUSD.toFixed(2)),
    allocatedToUSDPortionFromUSD,
    allocatedToUSDPortionFromExcessSYP: Number(allocatedToUSDPortionFromExcessSYP.toFixed(2)),
    remainingUSDPortionUnpaid: Number(remainingUSDPortionUnpaid.toFixed(2)),
    finalRemainingDebtUSD,
    finalSupplierCreditUSD,
  };
}

const STORAGE_KEYS = {
  SETTINGS: 'al_ataya_settings_v1',
  PRODUCTS: 'al_ataya_products_v1',
  CUSTOMERS: 'al_ataya_customers_v1',
  INVOICES: 'al_ataya_invoices_v1',
  PURCHASE_INVOICES: 'al_ataya_purchase_invoices_v1',
  INVENTORY_BATCHES: 'al_ataya_inventory_batches_v1',
  CUSTOMER_PAYMENTS: 'al_ataya_customer_payments_v1',
  SUPPLIERS: 'al_ataya_suppliers_v1',
  SUPPLIER_TXS: 'al_ataya_supplier_txs_v1',
  EXPENSES: 'al_ataya_expenses_v1',
  CASH_TRANSACTIONS: 'al_ataya_cash_txs_v1',
  USD_PURCHASES: 'al_ataya_usd_purchases_v1',
  GOODS_WITHDRAWALS: 'al_ataya_goods_withdrawals_v1',
  PARTNER_CAPITAL_TRANSACTIONS: 'al_ataya_partner_capital_txs_v2',
  PARTNER_CAPITAL: 'al_ataya_partner_capital_v1',
  PARTNER_CAPITAL_REPAYMENTS: 'al_ataya_partner_capital_repayments_v1',
  DAILY_AUDITS: 'al_ataya_daily_audits_v1',
  AUTO_BACKUP_LATEST: 'al_ataya_auto_backup_latest',
  AUTO_BACKUP_PREVIOUS: 'al_ataya_auto_backup_previous',
  AUTO_BACKUP_SAFETY: 'al_ataya_safety_pre_restore_backup',
};

// Safe Storage helpers with SQLite & LocalStorage bridge
function loadItem<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.error(`Error loading key ${key} from storage:`, err);
    return fallback;
  }
}

function saveItem<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    // Asynchronous normalized sync to SQLite on Android
    if (SqliteService.isNativeAndroid()) {
      switch (key) {
        case STORAGE_KEYS.SETTINGS:
          SqliteService.saveSettings(data as any).catch((err: unknown) => console.warn('SQLite save error (settings):', err));
          break;
        case STORAGE_KEYS.PRODUCTS:
          SqliteService.saveProducts(data as any).catch((err: unknown) => console.warn('SQLite save error (products):', err));
          break;
        case STORAGE_KEYS.CUSTOMERS:
          SqliteService.saveCustomers(data as any).catch((err: unknown) => console.warn('SQLite save error (customers):', err));
          break;
        case STORAGE_KEYS.INVOICES:
          SqliteService.saveInvoices(data as any).catch((err: unknown) => console.warn('SQLite save error (invoices):', err));
          break;
        case STORAGE_KEYS.PURCHASE_INVOICES:
          SqliteService.savePurchases(data as any).catch((err: unknown) => console.warn('SQLite save error (purchases):', err));
          break;
        case STORAGE_KEYS.INVENTORY_BATCHES:
          SqliteService.saveInventoryBatches(data as any).catch((err: unknown) => console.warn('SQLite save error (batches):', err));
          break;
        case STORAGE_KEYS.CUSTOMER_PAYMENTS:
          SqliteService.saveCustomerPayments(data as any).catch((err: unknown) => console.warn('SQLite save error (customer payments):', err));
          break;
        case STORAGE_KEYS.SUPPLIERS:
          SqliteService.saveSuppliers(data as any).catch((err: unknown) => console.warn('SQLite save error (suppliers):', err));
          break;
        case STORAGE_KEYS.SUPPLIER_TXS:
          SqliteService.saveSupplierTransactions(data as any).catch((err: unknown) => console.warn('SQLite save error (supplier txs):', err));
          break;
        case STORAGE_KEYS.EXPENSES:
          SqliteService.saveExpenses(data as any).catch((err: unknown) => console.warn('SQLite save error (expenses):', err));
          break;
        case STORAGE_KEYS.CASH_TRANSACTIONS:
          SqliteService.saveCashTransactions(data as any).catch((err: unknown) => console.warn('SQLite save error (cash txs):', err));
          break;
        case STORAGE_KEYS.USD_PURCHASES:
          SqliteService.saveUsdPurchases(data as any).catch((err: unknown) => console.warn('SQLite save error (usd purchases):', err));
          break;
        case STORAGE_KEYS.GOODS_WITHDRAWALS:
          SqliteService.saveGoodsWithdrawals(data as any).catch((err: unknown) => console.warn('SQLite save error (goods withdrawals):', err));
          break;
        case STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS:
          SqliteService.savePartnerCapitalTransactions(data as any).catch((err: unknown) => console.warn('SQLite save error (partner capital txs):', err));
          break;
      }
    }
  } catch (err) {
    console.error(`Error saving key ${key} to storage:`, err);
  }
}

export class LocalDatabase {
  private static isInitialized = false;

  // Initialize SQLite and migrate if on Android
  static async init(): Promise<void> {
    if (this.isInitialized) return;
    try {
      await SqliteService.init();
      if (SqliteService.isNativeAndroid()) {
        const [
          settings,
          products,
          batches,
          invoices,
          purchases,
          customers,
          suppliers,
          custPayments,
          suppTxs,
          expenses,
          cashTxs,
          usdPurchases,
          goodsW,
          capitalTxs,
        ] = await Promise.all([
          SqliteService.loadSettings(),
          SqliteService.loadProducts(),
          SqliteService.loadInventoryBatches(),
          SqliteService.loadInvoices(),
          SqliteService.loadPurchases(),
          SqliteService.loadCustomers(),
          SqliteService.loadSuppliers(),
          SqliteService.loadCustomerPayments(),
          SqliteService.loadSupplierTransactions(),
          SqliteService.loadExpenses(),
          SqliteService.loadCashTransactions(),
          SqliteService.loadUsdPurchases(),
          SqliteService.loadGoodsWithdrawals(),
          SqliteService.loadPartnerCapitalTransactions(),
        ]);

        if (settings) localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
        if (products) localStorage.setItem(STORAGE_KEYS.PRODUCTS, JSON.stringify(products));
        if (batches) localStorage.setItem(STORAGE_KEYS.INVENTORY_BATCHES, JSON.stringify(batches));
        if (invoices) localStorage.setItem(STORAGE_KEYS.INVOICES, JSON.stringify(invoices));
        if (purchases) localStorage.setItem(STORAGE_KEYS.PURCHASE_INVOICES, JSON.stringify(purchases));
        if (customers) localStorage.setItem(STORAGE_KEYS.CUSTOMERS, JSON.stringify(customers));
        if (suppliers) localStorage.setItem(STORAGE_KEYS.SUPPLIERS, JSON.stringify(suppliers));
        if (custPayments) localStorage.setItem(STORAGE_KEYS.CUSTOMER_PAYMENTS, JSON.stringify(custPayments));
        if (suppTxs) localStorage.setItem(STORAGE_KEYS.SUPPLIER_TXS, JSON.stringify(suppTxs));
        if (expenses) localStorage.setItem(STORAGE_KEYS.EXPENSES, JSON.stringify(expenses));
        if (cashTxs) localStorage.setItem(STORAGE_KEYS.CASH_TRANSACTIONS, JSON.stringify(cashTxs));
        if (usdPurchases) localStorage.setItem(STORAGE_KEYS.USD_PURCHASES, JSON.stringify(usdPurchases));
        if (goodsW) localStorage.setItem(STORAGE_KEYS.GOODS_WITHDRAWALS, JSON.stringify(goodsW));
        if (capitalTxs) localStorage.setItem(STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS, JSON.stringify(capitalTxs));
      }
      this.isInitialized = true;
      console.log('✓ LocalDatabase & SQLite initialized and synced successfully');
    } catch (e) {
      console.warn('Database initialization warning:', e);
    }
  }

  // Settings
  static getSettings(): AppSettings {
    return loadItem<AppSettings>(STORAGE_KEYS.SETTINGS, initialSettings);
  }

  static saveSettings(settings: AppSettings): void {
    saveItem(STORAGE_KEYS.SETTINGS, settings);
  }

  // Products
  static getProducts(): Product[] {
    return loadItem<Product[]>(STORAGE_KEYS.PRODUCTS, initialProducts);
  }

  static saveProducts(products: Product[]): void {
    saveItem(STORAGE_KEYS.PRODUCTS, products);
  }

  static addProduct(product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>): Product {
    const products = this.getProducts();
    const newProduct: Product = {
      ...product,
      id: 'prod_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    products.unshift(newProduct);
    this.saveProducts(products);
    return newProduct;
  }

  static updateProduct(product: Product): void {
    const products = this.getProducts();
    const index = products.findIndex((p) => p.id === product.id);
    if (index !== -1) {
      products[index] = { ...product, updatedAt: new Date().toISOString() };
      this.saveProducts(products);
    }
  }

  static deleteProduct(productId: string): void {
    const products = this.getProducts().filter((p) => p.id !== productId);
    this.saveProducts(products);
  }

  // Adjust product stock directly (e.g. manual inventory correction or receiving shipment)
  static updateProductStock(productId: string, newTotalPieces: number): void {
    const products = this.getProducts();
    const product = products.find((p) => p.id === productId);
    if (product) {
      product.totalPiecesInStock = Math.max(0, newTotalPieces);
      product.updatedAt = new Date().toISOString();
      this.saveProducts(products);
    }
  }

  // Invoices
  static getInvoices(): Invoice[] {
    return loadItem<Invoice[]>(STORAGE_KEYS.INVOICES, initialInvoices);
  }

  static saveInvoices(invoices: Invoice[]): void {
    saveItem(STORAGE_KEYS.INVOICES, invoices);
  }

  // Create invoice and automatically deduct stock with batch costing
  static createInvoice(invoiceData: Omit<Invoice, 'id' | 'createdAt' | 'updatedAt'>): Invoice {
    const invoices = this.getInvoices();
    const products = this.getProducts();
    const settings = this.getSettings();
    const rate = invoiceData.exchangeRate || settings.exchangeRate || 15000;
    const batches = this.getInventoryBatches();

    // Deduct stock for each item in the invoice & allocate from inventory batches (FIFO)
    const enrichedItems = invoiceData.items.map((item) => {
      const product = products.find((p) => p.id === item.productId);
      if (product) {
        product.totalPiecesInStock = Math.max(0, product.totalPiecesInStock - item.totalPieces);
        product.updatedAt = new Date().toISOString();
      }

      // Find available batch for this product (FIFO)
      let piecesToAllocate = item.totalPieces;
      let matchedCost = product?.purchaseCost || 0;
      let matchedCurrency = product?.costCurrency || 'SYP';

      for (const b of batches) {
        if (b.productId === item.productId && b.remainingPieces > 0) {
          const used = Math.min(piecesToAllocate, b.remainingPieces);
          b.remainingPieces -= used;
          piecesToAllocate -= used;
          matchedCost = b.unitCost;
          matchedCurrency = b.currency;
          if (piecesToAllocate <= 0) break;
        }
      }

      const ppc = item.piecesPerCarton || 1;
      const totalCostAtSale = (item.totalPieces / ppc) * matchedCost;
      const profitAtSale = item.itemTotal - totalCostAtSale;

      return {
        ...item,
        costPriceAtSale: item.costPriceAtSale || matchedCost,
        costCurrencyAtSale: item.costCurrencyAtSale || matchedCurrency,
        totalCostAtSale: item.totalCostAtSale !== undefined ? item.totalCostAtSale : totalCostAtSale,
        profitAtSale: item.profitAtSale !== undefined ? item.profitAtSale : profitAtSale,
      };
    });

    this.saveProducts(products);
    this.saveInventoryBatches(batches);

    const newInvoice: Invoice = {
      ...invoiceData,
      id: 'inv_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      exchangeRate: rate,
      items: enrichedItems,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    invoices.unshift(newInvoice);
    this.saveInvoices(invoices);
    return newInvoice;
  }

  // Edit invoice: restore previous items stock, deduct new items stock, update invoice
  static updateInvoice(updatedInvoice: Invoice): void {
    const invoices = this.getInvoices();
    const existingIndex = invoices.findIndex((i) => i.id === updatedInvoice.id);
    if (existingIndex === -1) return;

    const oldInvoice = invoices[existingIndex];
    const products = this.getProducts();

    // 1. Revert previous stock deduction
    for (const oldItem of oldInvoice.items) {
      const product = products.find((p) => p.id === oldItem.productId);
      if (product) {
        product.totalPiecesInStock += oldItem.totalPieces;
      }
    }

    // 2. Apply new stock deduction
    for (const newItem of updatedInvoice.items) {
      const product = products.find((p) => p.id === newItem.productId);
      if (product) {
        product.totalPiecesInStock = Math.max(0, product.totalPiecesInStock - newItem.totalPieces);
        product.updatedAt = new Date().toISOString();
      }
    }
    this.saveProducts(products);

    invoices[existingIndex] = {
      ...updatedInvoice,
      exchangeRate: updatedInvoice.exchangeRate || oldInvoice.exchangeRate || this.getSettings().exchangeRate || 15000,
      updatedAt: new Date().toISOString(),
    };
    this.saveInvoices(invoices);
  }

  // Delete invoice: restore inventory back to stock and remove invoice
  static deleteInvoice(invoiceId: string): void {
    const invoices = this.getInvoices();
    const targetInvoice = invoices.find((i) => i.id === invoiceId);
    if (!targetInvoice) return;

    // Restore stock
    const products = this.getProducts();
    for (const item of targetInvoice.items) {
      const product = products.find((p) => p.id === item.productId);
      if (product) {
        product.totalPiecesInStock += item.totalPieces;
        product.updatedAt = new Date().toISOString();
      }
    }
    this.saveProducts(products);

    const filtered = invoices.filter((i) => i.id !== invoiceId);
    this.saveInvoices(filtered);
  }

  // ================= Inventory Batches (FIFO / Batch Costing) =================
  static getInventoryBatches(): InventoryBatch[] {
    return loadItem<InventoryBatch[]>(STORAGE_KEYS.INVENTORY_BATCHES, []);
  }

  static saveInventoryBatches(batches: InventoryBatch[]): void {
    saveItem(STORAGE_KEYS.INVENTORY_BATCHES, batches);
  }

  // ================= Purchase Invoices (فواتير المشتريات) =================
  static getPurchaseInvoices(): PurchaseInvoice[] {
    return loadItem<PurchaseInvoice[]>(STORAGE_KEYS.PURCHASE_INVOICES, initialPurchaseInvoices);
  }

  static savePurchaseInvoices(invoices: PurchaseInvoice[]): void {
    saveItem(STORAGE_KEYS.PURCHASE_INVOICES, invoices);
  }

  // Check safety before deleting or editing a purchase invoice (Requirement 10)
  static canDeletePurchaseInvoice(invoiceId: string): { safe: boolean; reason?: string } {
    const batches = this.getInventoryBatches().filter((b) => b.purchaseInvoiceId === invoiceId);
    const consumedBatch = batches.find((b) => b.remainingPieces < b.quantityTotalPieces);
    if (consumedBatch) {
      const sold = consumedBatch.quantityTotalPieces - consumedBatch.remainingPieces;
      return {
        safe: false,
        reason: `لا يمكن حذف فاتورة الشراء هذه مباشرة لأن جزءاً من بضاعتها (${consumedBatch.productName} - تم بيع ${sold} قطعة) قد دخل في المبيعات واستهلك في تسعير المخزون والأرباح التاريخية (FIFO). يرجى إجراء تسوية مخزنية أو سند تصحيح معتمد حفاظاً على سلامة التكلفة.`,
      };
    }
    return { safe: true };
  }

  static canUpdatePurchaseInvoice(updatedInvoice: PurchaseInvoice): { safe: boolean; reason?: string } {
    const oldInvoice = this.getPurchaseInvoices().find((p) => p.id === updatedInvoice.id);
    if (!oldInvoice) return { safe: true };

    const batches = this.getInventoryBatches().filter((b) => b.purchaseInvoiceId === updatedInvoice.id);
    for (const oldItem of oldInvoice.items) {
      const batch = batches.find((b) => b.productId === oldItem.productId);
      if (batch && batch.remainingPieces < batch.quantityTotalPieces) {
        const sold = batch.quantityTotalPieces - batch.remainingPieces;
        const newItem = updatedInvoice.items.find((i) => i.productId === oldItem.productId);
        const newPieces = newItem ? newItem.totalPieces : 0;
        if (newPieces < sold) {
          return {
            safe: false,
            reason: `لا يمكن تقليص كمية المنتج (${oldItem.productName}) إلى أقل من الكمية المباعة فعلياً (${sold} قطعة) لأنها استهلكت في تسعير مبيعات سابقة.`,
          };
        }
      }
    }
    return { safe: true };
  }

  static createPurchaseInvoice(
    invoiceData: Omit<PurchaseInvoice, 'id' | 'createdAt' | 'updatedAt'>
  ): PurchaseInvoice {
    const invoices = this.getPurchaseInvoices();
    const products = this.getProducts();

    // Calculate exact allocation (Requirement 4)
    const allocation = calculateSupplierPaymentAllocation({
      totalUSD: invoiceData.totalUSD || 0,
      totalSYP: invoiceData.totalSYP || 0,
      invoiceExchangeRate: invoiceData.invoiceExchangeRate || 15000,
      paidSYP: invoiceData.paidSYP || 0,
      paidUSD: invoiceData.paidUSD || 0,
      discountUSD: invoiceData.discount || 0,
    });

    const newInvoice: PurchaseInvoice = {
      ...invoiceData,
      id: 'pur_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      allocation,
      remainingDebtUSD: allocation.finalRemainingDebtUSD,
      supplierCreditUSD: allocation.finalSupplierCreditUSD,
      remainingDebt: allocation.finalRemainingDebtUSD,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // 1. Automatically increase inventory stock for each purchased item
    // 2. Update product purchaseCost and costCurrency based on this latest purchase
    const batches = this.getInventoryBatches();
    for (const item of newInvoice.items) {
      const product = products.find((p) => p.id === item.productId);
      if (product) {
        product.totalPiecesInStock += item.totalPieces;
        // Update purchase cost according to this latest purchase
        if (item.costPerCarton > 0) {
          product.purchaseCost = item.costPerCarton;
          product.costCurrency = item.currency || (newInvoice.currency === 'MIXED' ? 'USD' : newInvoice.currency);
        }
        product.updatedAt = new Date().toISOString();
      }

      // Record batch for FIFO costing
      batches.push({
        id: 'batch_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        productId: item.productId,
        productName: item.productName,
        supplierId: newInvoice.supplierId,
        supplierName: newInvoice.supplierName,
        purchaseInvoiceId: newInvoice.id,
        date: newInvoice.date,
        quantityTotalPieces: item.totalPieces,
        remainingPieces: item.totalPieces,
        unitCost: item.costPerCarton,
        currency: item.currency || (newInvoice.currency === 'MIXED' ? 'USD' : newInvoice.currency),
        exchangeRate: item.exchangeRate || newInvoice.invoiceExchangeRate || 15000,
        createdAt: new Date().toISOString(),
      });
    }
    this.saveInventoryBatches(batches);
    this.saveProducts(products);

    invoices.unshift(newInvoice);
    this.savePurchaseInvoices(invoices);
    return newInvoice;
  }

  static updatePurchaseInvoice(updatedInvoice: PurchaseInvoice): void {
    const invoices = this.getPurchaseInvoices();
    const oldIndex = invoices.findIndex((i) => i.id === updatedInvoice.id);
    if (oldIndex === -1) return;

    const oldInvoice = invoices[oldIndex];
    const products = this.getProducts();

    // 1. Revert previous stock quantities added by old invoice
    for (const oldItem of oldInvoice.items) {
      const product = products.find((p) => p.id === oldItem.productId);
      if (product) {
        product.totalPiecesInStock = Math.max(0, product.totalPiecesInStock - oldItem.totalPieces);
      }
    }

    // 2. Apply new stock quantities & update product cost to current values
    for (const newItem of updatedInvoice.items) {
      const product = products.find((p) => p.id === newItem.productId);
      if (product) {
        product.totalPiecesInStock += newItem.totalPieces;
        if (newItem.costPerCarton > 0) {
          product.purchaseCost = newItem.costPerCarton;
          product.costCurrency = newItem.currency || (updatedInvoice.currency === 'MIXED' ? 'USD' : updatedInvoice.currency);
        }
        product.updatedAt = new Date().toISOString();
      }
    }
    this.saveProducts(products);

    // Recompute allocation
    const allocation = calculateSupplierPaymentAllocation({
      totalUSD: updatedInvoice.totalUSD || 0,
      totalSYP: updatedInvoice.totalSYP || 0,
      invoiceExchangeRate: updatedInvoice.invoiceExchangeRate || 15000,
      paidSYP: updatedInvoice.paidSYP || 0,
      paidUSD: updatedInvoice.paidUSD || 0,
      discountUSD: updatedInvoice.discount || 0,
    });

    invoices[oldIndex] = {
      ...updatedInvoice,
      allocation,
      remainingDebtUSD: allocation.finalRemainingDebtUSD,
      supplierCreditUSD: allocation.finalSupplierCreditUSD,
      remainingDebt: allocation.finalRemainingDebtUSD,
      updatedAt: new Date().toISOString(),
    };
    this.savePurchaseInvoices(invoices);
  }

  static deletePurchaseInvoice(invoiceId: string): void {
    const invoices = this.getPurchaseInvoices();
    const target = invoices.find((i) => i.id === invoiceId);
    if (!target) return;

    const products = this.getProducts();

    // 1. Revert stock additions
    for (const item of target.items) {
      const product = products.find((p) => p.id === item.productId);
      if (product) {
        product.totalPiecesInStock = Math.max(0, product.totalPiecesInStock - item.totalPieces);
        product.updatedAt = new Date().toISOString();
      }
    }

    // 2. Filter out invoice
    const remainingInvoices = invoices.filter((i) => i.id !== invoiceId);

    // 3. For any product affected, check if there is an earlier purchase invoice to restore its previous cost
    for (const item of target.items) {
      const product = products.find((p) => p.id === item.productId);
      if (product) {
        // Find most recent purchase invoice for this product
        for (const pastInv of remainingInvoices) {
          const pastItem = pastInv.items.find((it) => it.productId === item.productId);
          if (pastItem && pastItem.costPerCarton > 0) {
            product.purchaseCost = pastItem.costPerCarton;
            product.costCurrency = pastItem.currency || (pastInv.currency === 'MIXED' ? 'USD' : pastInv.currency);
            break;
          }
        }
      }
    }

    this.saveProducts(products);
    this.savePurchaseInvoices(remainingInvoices);
  }

  // Customers
  static getCustomers(): Customer[] {
    return loadItem<Customer[]>(STORAGE_KEYS.CUSTOMERS, initialCustomers);
  }

  static saveCustomers(customers: Customer[]): void {
    saveItem(STORAGE_KEYS.CUSTOMERS, customers);
  }

  static addCustomer(customer: Omit<Customer, 'id' | 'createdAt'>): Customer {
    const customers = this.getCustomers();
    const newCustomer: Customer = {
      ...customer,
      id: 'cust_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    customers.push(newCustomer);
    this.saveCustomers(customers);
    return newCustomer;
  }

  static updateCustomer(customer: Customer): void {
    const customers = this.getCustomers();
    const index = customers.findIndex((c) => c.id === customer.id);
    if (index !== -1) {
      customers[index] = customer;
      this.saveCustomers(customers);
    }
  }

  static deleteCustomer(customerId: string): { success: boolean; message: string } {
    const customers = this.getCustomers();
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) {
      return { success: false, message: 'العميل غير موجود' };
    }

    // 1. Verify active debts: Customer must have NO active debts before deletion
    const dual = this.getCustomerDualBalance(customerId);
    const hasActiveDebt = Math.abs(dual.syp) > 1 || Math.abs(dual.usd) > 0.01;
    if (hasActiveDebt) {
      const debtParts: string[] = [];
      if (Math.abs(dual.syp) > 1) {
        debtParts.push(`${Math.round(dual.syp).toLocaleString('en-US')} ل.س`);
      }
      if (Math.abs(dual.usd) > 0.01) {
        debtParts.push(`${dual.usd.toFixed(2)} $`);
      }
      return {
        success: false,
        message: `لا يمكن حذف العميل (${customer.name}) لوجود ذمم أو ديون نشطة غير مسددة على حسابه (${debtParts.join(' و ')}). يرجى تصفية وسداد الرصيد أو فواتيره المرتبطة أولاً قبل الحذف.`,
      };
    }

    // 2. Cascade delete customer payments & clean up customer record atomically
    const payments = this.getCustomerPayments().filter((p) => p.customerId !== customerId);
    this.saveCustomerPayments(payments);

    const remainingCustomers = customers.filter((c) => c.id !== customerId);
    this.saveCustomers(remainingCustomers);

    // 3. Atomically cascade delete in SQLite if on Native Android
    if (SqliteService.isNativeAndroid()) {
      SqliteService.deleteCustomer(customerId).catch((err: unknown) => {
        console.error('SQLite customer atomic delete error:', err);
      });
    }

    return {
      success: true,
      message: `تم حذف العميل (${customer.name}) بنجاح.`,
    };
  }

  // Customer balance calculation:
  // Dual-currency balance: returns { syp: number, usd: number }
  static getCustomerDualBalance(customerId: string): { syp: number; usd: number } {
    const customers = this.getCustomers();
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) return { syp: 0, usd: 0 };

    let syp = customer.currency === 'USD' ? 0 : (customer.initialDebt || 0);
    let usd = customer.currency === 'USD' ? (customer.initialDebt || 0) : (customer.initialDebtUSD || 0);

    const invoices = this.getInvoices().filter((inv) => inv.customerId === customerId);
    const payments = this.getCustomerPayments().filter((p) => p.customerId === customerId);

    for (const inv of invoices) {
      if (inv.isFixedUSD && inv.fixedUSDAmount) {
        // If fixed in USD, the unpaid portion remains as USD debt
        const paidUSD = inv.paidAmount > 0 ? (inv.paidAmount / (inv.fixedExchangeRate || 1)) : 0;
        const remainingUSD = Math.max(0, inv.fixedUSDAmount - paidUSD);
        usd += remainingUSD;
      } else if (inv.currency === 'USD') {
        const remaining = Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        usd += remaining;
      } else {
        const remaining = Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        syp += remaining;
      }
    }

    for (const p of payments) {
      if (p.currency === 'USD') {
        usd -= (p.amount || 0);
      } else {
        syp -= (p.amount || 0);
      }
    }

    return { syp, usd };
  }

  // Legacy single customer balance for backward compatibility (in customer's primary currency or SYP)
  static getCustomerBalance(customerId: string): number {
    const dual = this.getCustomerDualBalance(customerId);
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    // Returns total value in SYP
    return dual.syp + (dual.usd * rate);
  }

  // Customer Payments
  static getCustomerPayments(): CustomerPayment[] {
    return loadItem<CustomerPayment[]>(STORAGE_KEYS.CUSTOMER_PAYMENTS, initialCustomerPayments);
  }

  static saveCustomerPayments(payments: CustomerPayment[]): void {
    saveItem(STORAGE_KEYS.CUSTOMER_PAYMENTS, payments);
  }

  static addCustomerPayment(payment: Omit<CustomerPayment, 'id' | 'createdAt'>): CustomerPayment {
    const payments = this.getCustomerPayments();
    const newPayment: CustomerPayment = {
      ...payment,
      id: 'pay_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    payments.unshift(newPayment);
    this.saveCustomerPayments(payments);
    return newPayment;
  }

  static updateCustomerPayment(payment: CustomerPayment): void {
    const payments = this.getCustomerPayments();
    const index = payments.findIndex((p) => p.id === payment.id);
    if (index !== -1) {
      payments[index] = payment;
      this.saveCustomerPayments(payments);
    }
  }

  static deleteCustomerPayment(paymentId: string): void {
    const payments = this.getCustomerPayments().filter((p) => p.id !== paymentId);
    this.saveCustomerPayments(payments);
  }

  // Suppliers
  static getSuppliers(): Supplier[] {
    return loadItem<Supplier[]>(STORAGE_KEYS.SUPPLIERS, initialSuppliers);
  }

  static saveSuppliers(suppliers: Supplier[]): void {
    saveItem(STORAGE_KEYS.SUPPLIERS, suppliers);
  }

  static addSupplier(supplier: Omit<Supplier, 'id' | 'createdAt'>): Supplier {
    const suppliers = this.getSuppliers();
    const newSupplier: Supplier = {
      ...supplier,
      id: 'supp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    suppliers.push(newSupplier);
    this.saveSuppliers(suppliers);
    return newSupplier;
  }

  static updateSupplier(supplier: Supplier): void {
    const suppliers = this.getSuppliers();
    const index = suppliers.findIndex((s) => s.id === supplier.id);
    if (index !== -1) {
      suppliers[index] = supplier;
      this.saveSuppliers(suppliers);
    }
  }

  static deleteSupplier(supplierId: string): void {
    const suppliers = this.getSuppliers().filter((s) => s.id !== supplierId);
    this.saveSuppliers(suppliers);
  }

  // Supplier balance: Initial Debt + Purchase Invoices Total - Purchase Invoices Cash Paid + Manual Purchases - Manual Payments
  static getSupplierDualBalance(supplierId: string): { syp: number; usd: number } {
    const suppliers = this.getSuppliers();
    const supplier = suppliers.find((s) => s.id === supplierId);
    if (!supplier) return { syp: 0, usd: 0 };

    let syp = supplier.currency === 'USD' ? 0 : (supplier.initialDebt || 0);
    let usd = supplier.currency === 'USD' ? (supplier.initialDebt || 0) : (supplier.initialDebtUSD || 0);

    // 1. Purchase Invoices
    const purchaseInvoices = this.getPurchaseInvoices().filter((p) => p.supplierId === supplierId);
    for (const pur of purchaseInvoices) {
      if (pur.remainingDebtUSD !== undefined || pur.supplierCreditUSD !== undefined) {
        // Multi-currency invoice balance in USD
        usd += (pur.remainingDebtUSD || 0);
        usd -= (pur.supplierCreditUSD || 0); // Credit in favor of business reduces debt
      } else {
        const remaining = pur.remainingDebt !== undefined ? pur.remainingDebt : Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
        if (pur.currency === 'USD') {
          usd += remaining;
        } else {
          syp += remaining;
        }
      }
    }

    // 2. Supplier manual ledger transactions
    const txs = this.getSupplierTransactions().filter((t) => t.supplierId === supplierId);
    for (const t of txs) {
      const sign = t.type === 'purchase' ? 1 : -1;
      if (t.currency === 'USD') {
        usd += sign * t.amount;
      } else {
        syp += sign * t.amount;
      }
    }

    return { syp, usd };
  }

  static getSupplierBalance(supplierId: string): number {
    const dual = this.getSupplierDualBalance(supplierId);
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    return dual.syp + (dual.usd * rate);
  }

  // Current USD valuation of supplier balance (Requirement 1 & 2):
  // currentUSDValuation = supplierUSDBalance + (supplierSYPBalance / currentExchangeRate)
  static getSupplierUSDValuation(supplierId: string, customRate?: number): number {
    const dual = this.getSupplierDualBalance(supplierId);
    const rate = customRate || this.getSettings().exchangeRate || 15000;
    const usdFromSYP = rate > 0 ? (dual.syp / rate) : 0;
    return Number((dual.usd + usdFromSYP).toFixed(2));
  }

  // Supplier Transactions
  static getSupplierTransactions(): SupplierTransaction[] {
    return loadItem<SupplierTransaction[]>(STORAGE_KEYS.SUPPLIER_TXS, initialSupplierTransactions);
  }

  static saveSupplierTransactions(txs: SupplierTransaction[]): void {
    saveItem(STORAGE_KEYS.SUPPLIER_TXS, txs);
  }

  static addSupplierTransaction(
    tx: Omit<SupplierTransaction, 'id' | 'createdAt'>
  ): SupplierTransaction {
    const txs = this.getSupplierTransactions();
    const newTx: SupplierTransaction = {
      ...tx,
      id: 'st_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    txs.unshift(newTx);
    this.saveSupplierTransactions(txs);
    return newTx;
  }

  static deleteSupplierTransaction(txId: string): void {
    const txs = this.getSupplierTransactions().filter((t) => t.id !== txId);
    this.saveSupplierTransactions(txs);
  }

  // Expenses
  static getExpenses(): Expense[] {
    const list = loadItem<Expense[]>(STORAGE_KEYS.EXPENSES, initialExpenses);
    let changed = false;
    const sanitized = list.map((e) => {
      if (e.person === 'أحمد' || e.person === 'محمد' || e.person === 'احمد') {
        changed = true;
        return { ...e, person: 'عبدالله' };
      }
      return e;
    });
    if (changed) {
      this.saveExpenses(sanitized);
    }
    return sanitized;
  }

  static saveExpenses(expenses: Expense[]): void {
    saveItem(STORAGE_KEYS.EXPENSES, expenses);
  }

  static addExpense(expense: Omit<Expense, 'id' | 'createdAt'>): Expense {
    const expenses = this.getExpenses();
    const newExpense: Expense = {
      ...expense,
      id: 'exp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    expenses.unshift(newExpense);
    this.saveExpenses(expenses);
    return newExpense;
  }

  static deleteExpense(expenseId: string): void {
    const expenses = this.getExpenses().filter((e) => e.id !== expenseId);
    this.saveExpenses(expenses);
  }

  // Cash Transactions (Deposits, Abdallah/Partner Withdrawals, Special Expenses)
  static getCashTransactions(): CashTransaction[] {
    return loadItem<CashTransaction[]>(STORAGE_KEYS.CASH_TRANSACTIONS, []);
  }

  static saveCashTransactions(txs: CashTransaction[]): void {
    saveItem(STORAGE_KEYS.CASH_TRANSACTIONS, txs);
  }

  static addCashTransaction(
    tx: Omit<CashTransaction, 'id' | 'createdAt'>
  ): CashTransaction {
    const txs = this.getCashTransactions();
    const newTx: CashTransaction = {
      ...tx,
      id: 'cash_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    txs.unshift(newTx);
    this.saveCashTransactions(txs);
    return newTx;
  }

  static deleteCashTransaction(txId: string): void {
    const txs = this.getCashTransactions();
    const target = txs.find((t) => t.id === txId);
    if (target?.relatedEntityId && target.category === 'usd_purchase') {
      this.deleteUsdPurchase(target.relatedEntityId);
      return;
    }
    const filtered = txs.filter((t) => t.id !== txId);
    this.saveCashTransactions(filtered);
  }

  // USD Purchases (Buying USD with SYP from Cash Box)
  static getUsdPurchases(): UsdPurchase[] {
    return loadItem<UsdPurchase[]>(STORAGE_KEYS.USD_PURCHASES, []);
  }

  static saveUsdPurchases(purchases: UsdPurchase[]): void {
    saveItem(STORAGE_KEYS.USD_PURCHASES, purchases);
  }

  static addUsdPurchase(purchaseData: Omit<UsdPurchase, 'id' | 'createdAt'>): UsdPurchase {
    const purchases = this.getUsdPurchases();
    const newPurchase: UsdPurchase = {
      ...purchaseData,
      id: 'usdp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };
    purchases.unshift(newPurchase);
    this.saveUsdPurchases(purchases);

    // Also automatically create the two mirrored cash transactions:
    // 1. SYP out (deduct costSYP)
    this.addCashTransaction({
      type: 'out',
      category: 'usd_purchase',
      title: `شراء دولار (${newPurchase.amountUSD.toLocaleString()} $ بسعر ${newPurchase.exchangeRate.toLocaleString()} ل.س)`,
      amount: newPurchase.costSYP,
      currency: 'SYP',
      date: newPurchase.date,
      person: 'عبدالله',
      notes: newPurchase.notes,
      relatedEntityId: newPurchase.id,
      exchangeRate: newPurchase.exchangeRate,
    });

    // 2. USD in (add amountUSD)
    this.addCashTransaction({
      type: 'in',
      category: 'usd_purchase',
      title: `إيداع دولار مشترى (${newPurchase.amountUSD.toLocaleString()} $)`,
      amount: newPurchase.amountUSD,
      currency: 'USD',
      date: newPurchase.date,
      person: 'عبدالله',
      notes: newPurchase.notes,
      relatedEntityId: newPurchase.id,
      exchangeRate: newPurchase.exchangeRate,
    });

    return newPurchase;
  }

  static updateUsdPurchase(updatedPurchase: UsdPurchase): void {
    // Delete existing mirrored cash transactions
    const cashTxs = this.getCashTransactions().filter((ctx) => ctx.relatedEntityId !== updatedPurchase.id);
    this.saveCashTransactions(cashTxs);

    // Update the purchase in list
    const purchases = this.getUsdPurchases().map((p) => (p.id === updatedPurchase.id ? updatedPurchase : p));
    this.saveUsdPurchases(purchases);

    // Re-create the two mirrored cash transactions
    this.addCashTransaction({
      type: 'out',
      category: 'usd_purchase',
      title: `شراء دولار (${updatedPurchase.amountUSD.toLocaleString()} $ بسعر ${updatedPurchase.exchangeRate.toLocaleString()} ل.س)`,
      amount: updatedPurchase.costSYP,
      currency: 'SYP',
      date: updatedPurchase.date,
      person: 'عبدالله',
      notes: updatedPurchase.notes,
      relatedEntityId: updatedPurchase.id,
      exchangeRate: updatedPurchase.exchangeRate,
    });

    this.addCashTransaction({
      type: 'in',
      category: 'usd_purchase',
      title: `إيداع دولار مشترى (${updatedPurchase.amountUSD.toLocaleString()} $)`,
      amount: updatedPurchase.amountUSD,
      currency: 'USD',
      date: updatedPurchase.date,
      person: 'عبدالله',
      notes: updatedPurchase.notes,
      relatedEntityId: updatedPurchase.id,
      exchangeRate: updatedPurchase.exchangeRate,
    });
  }

  static deleteUsdPurchase(id: string): void {
    const purchases = this.getUsdPurchases().filter((p) => p.id !== id);
    this.saveUsdPurchases(purchases);

    // Clean up mirrored cash transactions (reverts SYP and deducts USD)
    const cashTxs = this.getCashTransactions().filter((ctx) => ctx.relatedEntityId !== id);
    this.saveCashTransactions(cashTxs);
  }

  // Goods Withdrawals (Abdallah & Partner withdrawing products at cost)
  static getGoodsWithdrawals(): GoodsWithdrawal[] {
    return loadItem<GoodsWithdrawal[]>(STORAGE_KEYS.GOODS_WITHDRAWALS, []);
  }

  static saveGoodsWithdrawals(withdrawals: GoodsWithdrawal[]): void {
    saveItem(STORAGE_KEYS.GOODS_WITHDRAWALS, withdrawals);
  }

  static addGoodsWithdrawal(data: Omit<GoodsWithdrawal, 'id' | 'createdAt'>): GoodsWithdrawal {
    const withdrawals = this.getGoodsWithdrawals();
    const newWithdrawal: GoodsWithdrawal = {
      ...data,
      id: 'gw_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      createdAt: new Date().toISOString(),
    };

    // Deduct stock from inventory
    const products = this.getProducts();
    const product = products.find((p) => p.id === data.productId);
    if (product) {
      product.totalPiecesInStock = Math.max(0, product.totalPiecesInStock - data.totalPieces);
      product.updatedAt = new Date().toISOString();
      this.saveProducts(products);
    }

    withdrawals.unshift(newWithdrawal);
    this.saveGoodsWithdrawals(withdrawals);
    return newWithdrawal;
  }

  static deleteGoodsWithdrawal(id: string): void {
    const withdrawals = this.getGoodsWithdrawals();
    const target = withdrawals.find((w) => w.id === id);
    if (target) {
      // Revert stock
      const products = this.getProducts();
      const product = products.find((p) => p.id === target.productId);
      if (product) {
        product.totalPiecesInStock += target.totalPieces;
        product.updatedAt = new Date().toISOString();
        this.saveProducts(products);
      }
    }
    this.saveGoodsWithdrawals(withdrawals.filter((w) => w.id !== id));
  }

  // ================= Partner Capital Transactions (حركات رأس مال الشريك) =================
  static getPartnerCapitalTransactions(): PartnerCapitalTransaction[] {
    const txs = loadItem<PartnerCapitalTransaction[]>(STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS, []);
    if (txs.length > 0) {
      return txs;
    }

    // Migration from v1 if exists (filter out any default 5000 dummy entry)
    const oldCapitals = loadItem<any[]>(STORAGE_KEYS.PARTNER_CAPITAL, []).filter(
      (c) => c && c.id !== 'cap_initial_5000' && (c.amountUSD > 0 || c.amount > 0)
    );
    const oldRepayments = loadItem<any[]>(STORAGE_KEYS.PARTNER_CAPITAL_REPAYMENTS, []);

    if (oldCapitals.length > 0 || oldRepayments.length > 0) {
      const migrated: PartnerCapitalTransaction[] = [];

      for (const cap of oldCapitals) {
        const amt = cap.amountUSD || cap.amount || 0;
        migrated.push({
          id: cap.id || ('cap_mig_' + Math.random().toString(36).substring(2, 7)),
          type: 'deposit',
          partnerName: cap.partnerName || 'الشريك',
          amount: amt,
          currency: 'USD',
          equivalentUSD: amt,
          amountUSD: amt,
          date: cap.date || cap.createdAt || new Date().toISOString(),
          notes: cap.notes || 'رأس مال مضاف',
          createdAt: cap.createdAt || new Date().toISOString(),
        });
      }

      for (const rep of oldRepayments) {
        migrated.push({
          id: rep.id || ('cap_mig_rep_' + Math.random().toString(36).substring(2, 7)),
          type: 'refund',
          partnerName: rep.partnerName || 'الشريك',
          amount: rep.amount,
          currency: rep.currency || 'USD',
          exchangeRate: rep.exchangeRate,
          equivalentUSD: rep.equivalentUSD || rep.amount,
          amountUSD: rep.equivalentUSD || rep.amount,
          date: rep.date || rep.createdAt || new Date().toISOString(),
          notes: rep.notes || 'استرداد من رأس المال',
          createdAt: rep.createdAt || new Date().toISOString(),
        });
      }

      migrated.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      this.savePartnerCapitalTransactions(migrated);
      return migrated;
    }

    // New or clean install: starts strictly at 0 USD (لا توجد مبالغ افتراضية)
    return [];
  }

  static savePartnerCapitalTransactions(transactions: PartnerCapitalTransaction[]): void {
    saveItem(STORAGE_KEYS.PARTNER_CAPITAL_TRANSACTIONS, transactions);
    this.triggerAutoBackup();
  }

  static addPartnerCapitalTransaction(
    data: Omit<PartnerCapitalTransaction, 'id' | 'createdAt'>
  ): PartnerCapitalTransaction {
    const list = this.getPartnerCapitalTransactions();
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const opRate = data.currency === 'SYP' ? (data.exchangeRate || rate) : 1;
    const equivalentUSD = data.currency === 'USD'
      ? data.amount
      : (opRate > 0 ? Number((data.amount / opRate).toFixed(2)) : 0);

    const newId = 'cap_tx_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    const newTx: PartnerCapitalTransaction = {
      ...data,
      id: newId,
      partnerName: data.partnerName || settings.partnerName || 'الشريك',
      amount: Number(data.amount) || 0,
      equivalentUSD,
      amountUSD: equivalentUSD,
      exchangeRate: data.currency === 'SYP' ? opRate : undefined,
      createdAt: new Date().toISOString(),
    };

    list.unshift(newTx);
    this.savePartnerCapitalTransactions(list);

    // Record cash deduction in CashBox if refund (استرداد رأس المال يخرج من الصندوق)
    if (newTx.type === 'refund') {
      this.addCashTransaction({
        type: 'out',
        category: 'partner_capital_repayment',
        title: `استرداد من رأس مال الشريك (${newTx.partnerName})`,
        amount: newTx.amount,
        currency: newTx.currency,
        date: newTx.date || new Date().toISOString(),
        person: newTx.partnerName,
        relatedEntityId: newId,
        exchangeRate: newTx.exchangeRate,
        notes: newTx.notes || 'استرداد رسمي من رأس مال الشريك',
      });
    }

    return newTx;
  }

  static updatePartnerCapitalTransaction(
    updatedTx: PartnerCapitalTransaction
  ): PartnerCapitalTransaction {
    const list = this.getPartnerCapitalTransactions();
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const opRate = updatedTx.currency === 'SYP' ? (updatedTx.exchangeRate || rate) : 1;
    const equivalentUSD = updatedTx.currency === 'USD'
      ? updatedTx.amount
      : (opRate > 0 ? Number((updatedTx.amount / opRate).toFixed(2)) : 0);

    const fullTx: PartnerCapitalTransaction = {
      ...updatedTx,
      amount: Number(updatedTx.amount) || 0,
      equivalentUSD,
      amountUSD: equivalentUSD,
      exchangeRate: updatedTx.currency === 'SYP' ? opRate : undefined,
      updatedAt: new Date().toISOString(),
    };

    const index = list.findIndex((t) => t.id === updatedTx.id);
    if (index !== -1) {
      list[index] = fullTx;
      this.savePartnerCapitalTransactions(list);
    }

    // Synchronize linked cashbox transaction if exists
    const cashTxs = this.getCashTransactions();
    const cIndex = cashTxs.findIndex((c) => c.relatedEntityId === updatedTx.id);
    if (cIndex !== -1) {
      if (fullTx.type === 'refund') {
        cashTxs[cIndex] = {
          ...cashTxs[cIndex],
          amount: fullTx.amount,
          currency: fullTx.currency,
          exchangeRate: fullTx.exchangeRate,
          date: fullTx.date,
          notes: fullTx.notes || 'استرداد رسمي من رأس مال الشريك',
        };
      } else {
        // If changed to deposit, remove cash out
        cashTxs.splice(cIndex, 1);
      }
      this.saveCashTransactions(cashTxs);
    }

    return fullTx;
  }

  static deletePartnerCapitalTransaction(id: string): void {
    const list = this.getPartnerCapitalTransactions().filter((t) => t.id !== id);
    this.savePartnerCapitalTransactions(list);

    // Remove any corresponding cashbox transaction
    const cashTxs = this.getCashTransactions().filter((c) => c.relatedEntityId !== id);
    this.saveCashTransactions(cashTxs);
  }

  static getPartnerCapitalSummary() {
    const txs = this.getPartnerCapitalTransactions();
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    let totalDepositedUSD = 0;
    let totalRefundedUSD = 0;
    let totalDepositedSYP = 0;
    let totalRefundedSYP = 0;

    for (const t of txs) {
      const usdVal = t.equivalentUSD !== undefined
        ? t.equivalentUSD
        : (t.currency === 'USD' ? t.amount : (t.exchangeRate ? t.amount / t.exchangeRate : t.amount / rate));

      if (t.type === 'deposit') {
        totalDepositedUSD += usdVal;
        if (t.currency === 'SYP') totalDepositedSYP += t.amount;
        else totalDepositedSYP += t.amount * (t.exchangeRate || rate);
      } else {
        totalRefundedUSD += usdVal;
        if (t.currency === 'SYP') totalRefundedSYP += t.amount;
        else totalRefundedSYP += t.amount * (t.exchangeRate || rate);
      }
    }

    const remainingCapitalUSD = Math.max(0, Number((totalDepositedUSD - totalRefundedUSD).toFixed(2)));
    const remainingCapitalSYP = Math.round(remainingCapitalUSD * rate);

    return {
      totalDepositedUSD: Number(totalDepositedUSD.toFixed(2)),
      totalRefundedUSD: Number(totalRefundedUSD.toFixed(2)),
      remainingCapitalUSD,
      totalDepositedSYP,
      totalRefundedSYP,
      remainingCapitalSYP,
      transactionsCount: txs.length,
      transactions: txs,
    };
  }

  // Backward compatibility methods
  static getPartnerCapitals(): PartnerCapital[] {
    return this.getPartnerCapitalTransactions().filter((t) => t.type === 'deposit');
  }

  static savePartnerCapitals(capitals: PartnerCapital[]): void {
    const existing = this.getPartnerCapitalTransactions().filter((t) => t.type !== 'deposit');
    this.savePartnerCapitalTransactions([...capitals, ...existing]);
  }

  static addPartnerCapital(data: Omit<PartnerCapital, 'id' | 'createdAt'>): PartnerCapital {
    return this.addPartnerCapitalTransaction({
      ...data,
      type: 'deposit',
      amount: data.amount ?? data.amountUSD ?? 0,
      currency: data.currency || 'USD',
      equivalentUSD: data.equivalentUSD ?? data.amountUSD ?? data.amount ?? 0,
    });
  }

  static getPartnerCapitalRepayments(): PartnerCapitalRepayment[] {
    return this.getPartnerCapitalTransactions().filter((t) => t.type === 'refund');
  }

  static savePartnerCapitalRepayments(repayments: PartnerCapitalRepayment[]): void {
    const existing = this.getPartnerCapitalTransactions().filter((t) => t.type !== 'refund');
    this.savePartnerCapitalTransactions([...existing, ...repayments]);
  }

  static addPartnerCapitalRepayment(
    data: Omit<PartnerCapitalRepayment, 'id' | 'createdAt'>
  ): PartnerCapitalRepayment {
    return this.addPartnerCapitalTransaction({
      ...data,
      type: 'refund',
    });
  }

  static deletePartnerCapitalRepayment(id: string): void {
    this.deletePartnerCapitalTransaction(id);
  }

  // Partner & Abdallah Account Balances calculation
  static getPartnerAccountSummary() {
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    // Strict transaction-derived capital (starts at 0 USD)
    const capSummary = this.getPartnerCapitalSummary();
    const originalCapitalUSD = capSummary.totalDepositedUSD;
    const totalRepaidCapitalUSD = capSummary.totalRefundedUSD;
    const remainingCapitalUSD = capSummary.remainingCapitalUSD;

    const cashTxs = this.getCashTransactions();
    const goodsWithdrawals = this.getGoodsWithdrawals();

    // Partner Cash Withdrawals (excluding capital repayments)
    let partnerCashSYP = 0;
    let partnerCashUSD = 0;
    // Abdallah Cash Withdrawals
    let abdallahCashSYP = 0;
    let abdallahCashUSD = 0;

    for (const ctx of cashTxs) {
      if (ctx.type === 'out') {
        if (ctx.category === 'partner_withdrawal' || (ctx.person === (settings.partnerName || 'الشريك') && ctx.category !== 'partner_capital_repayment')) {
          if (ctx.currency === 'USD') partnerCashUSD += ctx.amount;
          else partnerCashSYP += ctx.amount;
        } else if (ctx.category === 'abdallah_withdrawal' || ctx.person === 'عبدالله') {
          if (ctx.currency === 'USD') abdallahCashUSD += ctx.amount;
          else abdallahCashSYP += ctx.amount;
        }
      }
    }

    // Goods Withdrawals
    let partnerGoodsSYP = 0;
    let partnerGoodsUSD = 0;
    let abdallahGoodsSYP = 0;
    let abdallahGoodsUSD = 0;

    for (const gw of goodsWithdrawals) {
      if (gw.person === 'partner') {
        if (gw.currency === 'USD') partnerGoodsUSD += gw.totalCost;
        else partnerGoodsSYP += gw.totalCost;
      } else {
        if (gw.currency === 'USD') abdallahGoodsUSD += gw.totalCost;
        else abdallahGoodsSYP += gw.totalCost;
      }
    }

    // Totals in USD equivalent
    const partnerTotalWithdrawnUSD = partnerCashUSD + (partnerCashSYP / rate) + partnerGoodsUSD + (partnerGoodsSYP / rate);
    const abdallahTotalWithdrawnUSD = abdallahCashUSD + (abdallahCashSYP / rate) + abdallahGoodsUSD + (abdallahGoodsSYP / rate);

    return {
      partnerName: settings.partnerName || 'الشريك',
      originalCapitalUSD,
      totalCapitalUSD: originalCapitalUSD,
      totalRepaidCapitalUSD,
      remainingCapitalUSD,
      repayments: capSummary.transactions.filter((t) => t.type === 'refund'),
      partnerCashSYP,
      partnerCashUSD,
      partnerGoodsSYP,
      partnerGoodsUSD,
      partnerTotalWithdrawnUSD,
      abdallahCashSYP,
      abdallahCashUSD,
      abdallahGoodsSYP,
      abdallahGoodsUSD,
      abdallahTotalWithdrawnUSD,
      capitalSummary: capSummary,
    };
  }

  // Unified Cash Box Ledger Items
  static getCashBoxUnifiedLedger(): Array<{
    id: string;
    source: 'sale' | 'customer_payment' | 'purchase' | 'supplier_payment' | 'expense' | 'cash_tx';
    type: 'in' | 'out';
    category: string;
    title: string;
    amount: number;
    currency: Currency;
    date: string;
    person?: string;
    notes?: string;
  }> {
    const list: Array<{
      id: string;
      source: 'sale' | 'customer_payment' | 'purchase' | 'supplier_payment' | 'expense' | 'cash_tx';
      type: 'in' | 'out';
      category: string;
      title: string;
      amount: number;
      currency: Currency;
      date: string;
      person?: string;
      notes?: string;
    }> = [];

    // 1. Sales Invoices Cash Paid
    const invoices = this.getInvoices();
    for (const inv of invoices) {
      if (inv.paidAmount > 0) {
        list.push({
          id: 'cash_inv_' + inv.id,
          source: 'sale',
          type: 'in',
          category: 'مبيعات نقدية',
          title: `مقبوضات فاتورة بيع ${inv.invoiceNumber} (${inv.customerName})`,
          amount: inv.paidAmount,
          currency: inv.currency,
          date: inv.date || inv.createdAt,
          person: inv.customerName,
          notes: inv.notes,
        });
      }
    }

    // 2. Customer Debt Payments
    const custPayments = this.getCustomerPayments();
    for (const cp of custPayments) {
      if (cp.amount > 0) {
        list.push({
          id: 'cash_cp_' + cp.id,
          source: 'customer_payment',
          type: 'in',
          category: 'دفعة عميل',
          title: `سداد دفعة حساب - العميل ${cp.customerName}`,
          amount: cp.amount,
          currency: cp.currency,
          date: cp.date || cp.createdAt,
          person: cp.customerName,
          notes: cp.notes,
        });
      }
    }

    // 3. Purchase Invoices Cash Paid
    const purchases = this.getPurchaseInvoices();
    for (const pur of purchases) {
      if (pur.paidUSD && pur.paidUSD > 0) {
        list.push({
          id: 'cash_pur_usd_' + pur.id,
          source: 'purchase',
          type: 'out',
          category: 'مشتريات نقدية بالدولار',
          title: `مدفوعات فاتورة شراء ${pur.invoiceNumber} (${pur.supplierName}) - دولار`,
          amount: pur.paidUSD,
          currency: 'USD',
          date: pur.date || pur.createdAt,
          person: pur.supplierName,
          notes: pur.notes,
        });
      }
      if (pur.paidSYP && pur.paidSYP > 0) {
        list.push({
          id: 'cash_pur_syp_' + pur.id,
          source: 'purchase',
          type: 'out',
          category: 'مشتريات نقدية بالليرة',
          title: `مدفوعات فاتورة شراء ${pur.invoiceNumber} (${pur.supplierName}) - ليرة`,
          amount: pur.paidSYP,
          currency: 'SYP',
          date: pur.date || pur.createdAt,
          person: pur.supplierName,
          notes: pur.notes,
        });
      } else if (!pur.paidUSD && !pur.paidSYP && pur.paidAmount > 0) {
        list.push({
          id: 'cash_pur_' + pur.id,
          source: 'purchase',
          type: 'out',
          category: 'مشتريات نقدية',
          title: `مدفوعات فاتورة شراء ${pur.invoiceNumber} (${pur.supplierName})`,
          amount: pur.paidAmount,
          currency: pur.currency === 'USD' ? 'USD' : 'SYP',
          date: pur.date || pur.createdAt,
          person: pur.supplierName,
          notes: pur.notes,
        });
      }
    }

    // 4. Supplier Debt Payments (from ledger)
    const suppTxs = this.getSupplierTransactions();
    for (const st of suppTxs) {
      if (st.type === 'payment' && st.amount > 0) {
        list.push({
          id: 'cash_st_' + st.id,
          source: 'supplier_payment',
          type: 'out',
          category: 'دفعة مورد',
          title: `سداد دفعة حساب - المورد ${st.supplierName}`,
          amount: st.amount,
          currency: st.currency,
          date: st.date || st.createdAt,
          person: st.supplierName,
          notes: st.notes,
        });
      }
    }

    // 5. Operating Expenses
    const expenses = this.getExpenses();
    for (const exp of expenses) {
      if (exp.amount > 0) {
        list.push({
          id: 'cash_exp_' + exp.id,
          source: 'expense',
          type: 'out',
          category: exp.category || 'مصاريف تشغيلية',
          title: `مصروف: ${exp.category}`,
          amount: exp.amount,
          currency: exp.currency,
          date: exp.date || exp.createdAt,
          person: exp.person,
          notes: exp.notes,
        });
      }
    }

    // 6. Manual Cash Transactions (Deposits, Abdallah/Partner Withdrawals, Special Expenses)
    const cashTxs = this.getCashTransactions();
    for (const ctx of cashTxs) {
      let catLabel = 'حركة نقدية';
      if (ctx.category === 'usd_purchase') catLabel = 'شراء دولار نقدي';
      else if (ctx.category === 'usd_sale') catLabel = 'بيع دولار نقدي';
      else if (ctx.category === 'abdallah_withdrawal') catLabel = 'سحب عبدالله';
      else if (ctx.category === 'partner_withdrawal') catLabel = 'سحب الشريك';
      else if (ctx.category === 'special_expense') catLabel = 'مصروف خاص';
      else if (ctx.category === 'partner_capital_repayment') catLabel = 'سداد رأس مال الشريك';
      else if (ctx.category === 'capital_deposit') catLabel = 'إيداع نقدي / رأس مال';
      else if (ctx.type === 'in') catLabel = 'إيداع بالصندوق';
      else catLabel = 'سحب نقدي';

      list.push({
        id: 'cash_ctx_' + ctx.id,
        source: 'cash_tx',
        type: ctx.type,
        category: catLabel,
        title: ctx.title,
        amount: ctx.amount,
        currency: ctx.currency,
        date: ctx.date || ctx.createdAt,
        person: ctx.person,
        notes: ctx.notes,
      });
    }

    // Sort newest date first
    return list.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }

  // Cash Box Summary & Balances
  static getCashBoxSummary() {
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;
    const ledger = this.getCashBoxUnifiedLedger();

    const initialCashSYP = settings.initialCashSYP || 0;
    const initialCashUSD = settings.initialCashUSD || 0;

    let inSYP = 0;
    let inUSD = 0;
    let outSYP = 0;
    let outUSD = 0;

    let salesInSYP = 0;
    let salesInUSD = 0;
    let custPaymentsInSYP = 0;
    let custPaymentsInUSD = 0;

    let purchasesOutSYP = 0;
    let purchasesOutUSD = 0;
    let supplierPaymentsOutSYP = 0;
    let supplierPaymentsOutUSD = 0;
    let operatingExpensesOutSYP = 0;
    let operatingExpensesOutUSD = 0;

    let abdallahWithdrawalsSYP = 0;
    let abdallahWithdrawalsUSD = 0;
    let partnerWithdrawalsSYP = 0;
    let partnerWithdrawalsUSD = 0;
    let partnerCapitalRepaymentsSYP = 0;
    let partnerCapitalRepaymentsUSD = 0;
    let specialExpensesSYP = 0;
    let specialExpensesUSD = 0;

    for (const item of ledger) {
      if (item.type === 'in') {
        if (item.currency === 'USD') inUSD += item.amount;
        else inSYP += item.amount;

        if (item.source === 'sale') {
          if (item.currency === 'USD') salesInUSD += item.amount;
          else salesInSYP += item.amount;
        } else if (item.source === 'customer_payment') {
          if (item.currency === 'USD') custPaymentsInUSD += item.amount;
          else custPaymentsInSYP += item.amount;
        }
      } else {
        if (item.currency === 'USD') outUSD += item.amount;
        else outSYP += item.amount;

        if (item.source === 'purchase') {
          if (item.currency === 'USD') purchasesOutUSD += item.amount;
          else purchasesOutSYP += item.amount;
        } else if (item.source === 'supplier_payment') {
          if (item.currency === 'USD') supplierPaymentsOutUSD += item.amount;
          else supplierPaymentsOutSYP += item.amount;
        } else if (item.source === 'expense') {
          if (item.currency === 'USD') operatingExpensesOutUSD += item.amount;
          else operatingExpensesOutSYP += item.amount;
        } else if (item.source === 'cash_tx') {
          if (item.category === 'سحب عبدالله') {
            if (item.currency === 'USD') abdallahWithdrawalsUSD += item.amount;
            else abdallahWithdrawalsSYP += item.amount;
          } else if (item.category === 'سحب الشريك') {
            if (item.currency === 'USD') partnerWithdrawalsUSD += item.amount;
            else partnerWithdrawalsSYP += item.amount;
          } else if (item.category === 'سداد رأس مال الشريك') {
            if (item.currency === 'USD') partnerCapitalRepaymentsUSD += item.amount;
            else partnerCapitalRepaymentsSYP += item.amount;
          } else if (item.category === 'مصروف خاص') {
            if (item.currency === 'USD') specialExpensesUSD += item.amount;
            else specialExpensesSYP += item.amount;
          }
        }
      }
    }

    const expectedCashSYP = initialCashSYP + inSYP - outSYP;
    const expectedCashUSD = initialCashUSD + inUSD - outUSD;

    // Combined total in SYP
    const combinedTotalSYP = expectedCashSYP + expectedCashUSD * rate;

    return {
      initialCashSYP,
      initialCashUSD,
      inSYP,
      inUSD,
      outSYP,
      outUSD,
      expectedCashSYP,
      expectedCashUSD,
      combinedTotalSYP,
      salesInSYP,
      salesInUSD,
      custPaymentsInSYP,
      custPaymentsInUSD,
      purchasesOutSYP,
      purchasesOutUSD,
      supplierPaymentsOutSYP,
      supplierPaymentsOutUSD,
      operatingExpensesOutSYP,
      operatingExpensesOutUSD,
      abdallahWithdrawalsSYP,
      abdallahWithdrawalsUSD,
      partnerWithdrawalsSYP,
      partnerWithdrawalsUSD,
      partnerCapitalRepaymentsSYP,
      partnerCapitalRepaymentsUSD,
      specialExpensesSYP,
      specialExpensesUSD,
    };
  }

  // Overall Financial Summary
  static getFinancialSummary(): {
    totalSales: number;
    totalPurchases: number;
    totalCashReceived: number;
    totalCustomerDebt: number;
    totalSupplierDebt: number;
    totalExpenses: number;
    netCashBalance: number;
    totalInventoryValueSYP: number;
  } {
    const settings = this.getSettings();
    const rate = settings.exchangeRate || 15000;

    const invoices = this.getInvoices();
    const purchaseInvoices = this.getPurchaseInvoices();
    const customers = this.getCustomers();
    const suppliers = this.getSuppliers();
    const products = this.getProducts();
    const cashSummary = this.getCashBoxSummary();

    // Invoices sales total
    let totalSales = 0;
    for (const inv of invoices) {
      const multiplier = inv.currency === 'USD' ? rate : 1;
      totalSales += inv.finalTotal * multiplier;
    }

    // Purchase invoices total
    let totalPurchases = 0;
    for (const pur of purchaseInvoices) {
      const multiplier = pur.currency === 'USD' ? rate : 1;
      totalPurchases += pur.finalTotal * multiplier;
    }

    // Total Customer Debt (sum of each customer's balance)
    let totalCustomerDebt = 0;
    for (const cust of customers) {
      const balance = this.getCustomerBalance(cust.id);
      const multiplier = cust.currency === 'USD' ? rate : 1;
      totalCustomerDebt += balance * multiplier;
    }

    // Total Supplier Debt
    let totalSupplierDebt = 0;
    for (const supp of suppliers) {
      const balance = this.getSupplierBalance(supp.id);
      const multiplier = supp.currency === 'USD' ? rate : 1;
      totalSupplierDebt += balance * multiplier;
    }

    // Total inventory value
    let totalInventoryValueSYP = 0;
    for (const prod of products) {
      const cartonCostSYP = prod.costCurrency === 'USD' ? prod.purchaseCost * rate : prod.purchaseCost;
      const pieceCostSYP = cartonCostSYP / (prod.piecesPerCarton || 1);
      totalInventoryValueSYP += prod.totalPiecesInStock * pieceCostSYP;
    }

    const totalCashReceived = cashSummary.inSYP + cashSummary.inUSD * rate;
    const totalExpenses =
      cashSummary.operatingExpensesOutSYP +
      cashSummary.operatingExpensesOutUSD * rate +
      cashSummary.specialExpensesSYP +
      cashSummary.specialExpensesUSD * rate;

    const netCashBalance = cashSummary.combinedTotalSYP;

    return {
      totalSales,
      totalPurchases,
      totalCashReceived,
      totalCustomerDebt,
      totalSupplierDebt,
      totalExpenses,
      netCashBalance,
      totalInventoryValueSYP,
    };
  }

  // Comprehensive Daily Inventory (Jard) Calculation
  static getDailyInventoryAudit(customRate?: number, asOfDate?: string): DailyInventoryAudit {
    const settings = this.getSettings();
    const rate = customRate || settings.exchangeRate || 15000;
    const filterDate = asOfDate ? asOfDate + 'T23:59:59.999Z' : null;

    // Helper to check if record is on or before asOfDate
    const isBeforeDate = (dateStr?: string) => {
      if (!filterDate || !dateStr) return true;
      return new Date(dateStr).getTime() <= new Date(filterDate).getTime();
    };

    // 1. Cash Balances (Calculate from ledger transactions up to asOfDate)
    let cashSYP = settings.initialCashSYP || 0;
    let cashUSD = settings.initialCashUSD || 0;

    const fullLedger = this.getCashBoxUnifiedLedger();
    for (const item of fullLedger) {
      if (!isBeforeDate(item.date)) continue;
      if (item.type === 'in') {
        if (item.currency === 'USD') cashUSD += item.amount;
        else cashSYP += item.amount;
      } else {
        if (item.currency === 'USD') cashUSD -= item.amount;
        else cashSYP -= item.amount;
      }
    }

    // 2. Customers Debt Breakdown (Dual-Currency) up to asOfDate
    const customers = this.getCustomers();
    let customerDebtSYP = 0;
    let customerDebtUSD = 0;
    const customerDebtsList: Array<{
      id: string;
      name: string;
      shopName?: string;
      syp: number;
      usd: number;
      totalInUSD: number;
    }> = [];

    for (const cust of customers) {
      let syp = cust.currency === 'USD' ? 0 : (cust.initialDebt || 0);
      let usd = cust.currency === 'USD' ? (cust.initialDebt || 0) : (cust.initialDebtUSD || 0);

      // Invoices
      const custInvoices = this.getInvoices().filter((inv) => inv.customerId === cust.id && isBeforeDate(inv.date));
      for (const inv of custInvoices) {
        if (inv.isFixedUSD && inv.fixedUSDAmount) {
          const paidUSD = (inv.paidAmount || 0) / (inv.fixedExchangeRate || inv.exchangeRate || rate);
          usd += Math.max(0, inv.fixedUSDAmount - paidUSD);
        } else if (inv.currency === 'USD') {
          usd += Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        } else {
          syp += Math.max(0, (inv.finalTotal || 0) - (inv.paidAmount || 0));
        }
      }

      // Payments
      const custPayments = this.getCustomerPayments().filter((p) => p.customerId === cust.id && isBeforeDate(p.date));
      for (const p of custPayments) {
        if (p.currency === 'USD') {
          usd -= p.amount;
        } else {
          syp -= p.amount;
        }
      }

      if (syp !== 0 || usd !== 0) {
        customerDebtSYP += syp;
        customerDebtUSD += usd;
        customerDebtsList.push({
          id: cust.id,
          name: cust.name,
          shopName: cust.shopName,
          syp,
          usd,
          totalInUSD: usd + (syp / rate),
        });
      }
    }

    // 3. Suppliers Debt Breakdown (Dual-Currency) up to asOfDate
    const suppliers = this.getSuppliers();
    let supplierDebtSYP = 0;
    let supplierDebtUSD = 0;
    const supplierDebtsList: Array<{
      id: string;
      name: string;
      company?: string;
      syp: number;
      usd: number;
      totalInUSD: number;
    }> = [];

    for (const supp of suppliers) {
      let syp = supp.currency === 'USD' ? 0 : (supp.initialDebt || 0);
      let usd = supp.currency === 'USD' ? (supp.initialDebt || 0) : (supp.initialDebtUSD || 0);

      const purchaseInvoices = this.getPurchaseInvoices().filter((p) => p.supplierId === supp.id && isBeforeDate(p.date));
      for (const pur of purchaseInvoices) {
        const remaining = Math.max(0, (pur.finalTotal || 0) - (pur.paidAmount || 0));
        if (pur.currency === 'USD') usd += remaining;
        else syp += remaining;
      }

      const txs = this.getSupplierTransactions().filter((t) => t.supplierId === supp.id && isBeforeDate(t.date));
      for (const t of txs) {
        const sign = t.type === 'purchase' ? 1 : -1;
        if (t.currency === 'USD') usd += sign * t.amount;
        else syp += sign * t.amount;
      }

      if (syp !== 0 || usd !== 0) {
        supplierDebtSYP += syp;
        supplierDebtUSD += usd;
        supplierDebtsList.push({
          id: supp.id,
          name: supp.name,
          company: supp.company,
          syp,
          usd,
          totalInUSD: usd + (syp / rate),
        });
      }
    }

    // 4. Warehouse Inventory Value at Cost (Classified by SYP & USD)
    const products = this.getProducts().filter((p) => !p.isArchived);
    let inventoryCostUSD = 0;
    let inventoryCostSYP = 0;
    let totalPiecesCount = 0;

    const inventorySYPItems: InventoryItemBreakdown[] = [];
    const inventoryUSDItems: InventoryItemBreakdown[] = [];

    for (const prod of products) {
      totalPiecesCount += prod.totalPiecesInStock;
      const ppc = prod.piecesPerCarton || 1;
      const cartons = Math.floor(prod.totalPiecesInStock / ppc);
      const loosePieces = prod.totalPiecesInStock % ppc;
      const cartonsEquivalent = prod.totalPiecesInStock / ppc;
      const pieceCost = prod.purchaseCost / ppc;
      const totalCostOriginal = cartonsEquivalent * prod.purchaseCost;

      if (prod.costCurrency === 'USD') {
        inventoryCostUSD += totalCostOriginal;
        inventoryUSDItems.push({
          id: prod.id,
          name: prod.name,
          unit: prod.unit || 'كرتونة',
          piecesPerCarton: ppc,
          totalPieces: prod.totalPiecesInStock,
          cartons,
          loosePieces,
          costCurrency: 'USD',
          unitCost: prod.purchaseCost,
          pieceCost,
          totalCostOriginal,
          equivalentUSD: totalCostOriginal,
          equivalentSYP: totalCostOriginal * rate,
        });
      } else {
        inventoryCostSYP += totalCostOriginal;
        inventorySYPItems.push({
          id: prod.id,
          name: prod.name,
          unit: prod.unit || 'كرتونة',
          piecesPerCarton: ppc,
          totalPieces: prod.totalPiecesInStock,
          cartons,
          loosePieces,
          costCurrency: 'SYP',
          unitCost: prod.purchaseCost,
          pieceCost,
          totalCostOriginal,
          equivalentUSD: totalCostOriginal / rate,
          equivalentSYP: totalCostOriginal,
        });
      }
    }

    // Total Inventory unified in USD & SYP
    const totalInventoryInUSD = inventoryCostUSD + (inventoryCostSYP / rate);
    const totalInventoryInSYP = (inventoryCostUSD * rate) + inventoryCostSYP;

    // 5. Partners & Capital (Up to asOfDate)
    const rawPartnerSummary = this.getPartnerAccountSummary();
    let partnerCashSYP = 0;
    let partnerCashUSD = 0;
    let abdallahCashSYP = 0;
    let abdallahCashUSD = 0;

    const cashTxs = this.getCashTransactions().filter((ctx) => isBeforeDate(ctx.date || ctx.createdAt));
    for (const ctx of cashTxs) {
      if (ctx.category === 'partner_withdrawal' || ctx.person === 'الشريك' || ctx.person === (settings.partnerName || 'الشريك')) {
        if (ctx.currency === 'USD') partnerCashUSD += ctx.amount;
        else partnerCashSYP += ctx.amount;
      } else if (ctx.category === 'abdallah_withdrawal' || ctx.person === 'عبدالله') {
        if (ctx.currency === 'USD') abdallahCashUSD += ctx.amount;
        else abdallahCashSYP += ctx.amount;
      }
    }

    let partnerGoodsSYP = 0;
    let partnerGoodsUSD = 0;
    let abdallahGoodsSYP = 0;
    let abdallahGoodsUSD = 0;

    const goodsW = this.getGoodsWithdrawals().filter((w) => isBeforeDate(w.date || w.createdAt));
    for (const w of goodsW) {
      if (w.person === 'partner') {
        if (w.currency === 'USD') partnerGoodsUSD += w.totalCost;
        else partnerGoodsSYP += w.totalCost;
      } else {
        if (w.currency === 'USD') abdallahGoodsUSD += w.totalCost;
        else abdallahGoodsSYP += w.totalCost;
      }
    }

    const partnerTotalWithdrawnUSD = partnerCashUSD + (partnerCashSYP / rate) + partnerGoodsUSD + (partnerGoodsSYP / rate);
    const abdallahTotalWithdrawnUSD = abdallahCashUSD + (abdallahCashSYP / rate) + abdallahGoodsUSD + (abdallahGoodsSYP / rate);
    const totalWithdrawalsUSD = partnerTotalWithdrawnUSD + abdallahTotalWithdrawnUSD;

    const partnerSummary = {
      partnerName: rawPartnerSummary.partnerName,
      totalCapitalUSD: rawPartnerSummary.totalCapitalUSD ?? 0,
      partnerCashSYP,
      partnerCashUSD,
      partnerGoodsSYP,
      partnerGoodsUSD,
      partnerTotalWithdrawnUSD,
      abdallahCashSYP,
      abdallahCashUSD,
      abdallahGoodsSYP,
      abdallahGoodsUSD,
      abdallahTotalWithdrawnUSD,
    };

    // 6. Cumulative Operating Profits (Sales profit - Operating Expenses) up to asOfDate
    let cumulativeSalesProfitUSD = 0;
    const filteredInvoices = this.getInvoices().filter((inv) => isBeforeDate(inv.date));
    for (const inv of filteredInvoices) {
      const invRate = inv.exchangeRate || rate;
      const saleTotalUSD = inv.currency === 'USD' ? inv.finalTotal : (inv.finalTotal / invRate);
      let invCostUSD = 0;
      for (const item of inv.items) {
        const prod = products.find((p) => p.id === item.productId);
        const ppc = prod?.piecesPerCarton || 1;
        const totalP = (item.cartons * ppc) + item.pieces;
        const itemUnitCost = prod?.purchaseCost || 0;
        const itemCostCurrency = prod?.costCurrency || 'SYP';
        const lineCostOriginal = (totalP / ppc) * itemUnitCost;
        const lineCostUSD = itemCostCurrency === 'USD' ? lineCostOriginal : (lineCostOriginal / invRate);
        invCostUSD += lineCostUSD;
      }
      cumulativeSalesProfitUSD += (saleTotalUSD - invCostUSD);
    }

    let operatingExpensesUSD = 0;
    const filteredExpenses = this.getExpenses().filter((exp) => isBeforeDate(exp.date));
    for (const exp of filteredExpenses) {
      if (exp.currency === 'USD') operatingExpensesUSD += exp.amount;
      else operatingExpensesUSD += (exp.amount / rate);
    }
    const operatingProfitUSD = cumulativeSalesProfitUSD - operatingExpensesUSD;

    // 7. Net Project Value / Equity
    // Total Assets = Cash (in USD) + Customer Debts (in USD) + Inventory Value (in USD)
    const cashTotalInUSD = cashUSD + (cashSYP / rate);
    const customerDebtsInUSD = customerDebtUSD + (customerDebtSYP / rate);
    const totalAssetsUSD = cashTotalInUSD + customerDebtsInUSD + totalInventoryInUSD;

    // Total Liabilities = Supplier Debts (in USD)
    const supplierDebtsInUSD = supplierDebtUSD + (supplierDebtSYP / rate);
    const totalLiabilitiesUSD = supplierDebtsInUSD;

    // Net Equity (الصافي الفعلي للمشروع)
    const netProjectWorthUSD = totalAssetsUSD - totalLiabilitiesUSD;
    const netProjectWorthSYP = netProjectWorthUSD * rate;

    // Capital & Profit Comparison
    const initialCapitalUSD = partnerSummary.totalCapitalUSD ?? 0;
    const netProjectPlusWithdrawalsUSD = netProjectWorthUSD + totalWithdrawalsUSD;
    const netProfitOrLossUSD = netProjectPlusWithdrawalsUSD - initialCapitalUSD;

    // 8. Strict Project Matching & Reconciliation (المطابقة المحاسبية)
    // Assets = Liabilities + Equity
    // Theoretical Equity = Initial Capital + Operating Profits - Total Withdrawals
    const expectedEquityUSD = initialCapitalUSD + operatingProfitUSD - totalWithdrawalsUSD;
    const rawDiff = netProjectWorthUSD - expectedEquityUSD;
    const unexplainedDifferenceUSD = Math.abs(rawDiff) < 0.05 ? 0 : Number(rawDiff.toFixed(2));
    const isBalanced = unexplainedDifferenceUSD === 0;

    const reconciliation: ProjectReconciliation = {
      totalAssetsUSD,
      totalLiabilitiesUSD,
      actualNetWorthUSD: netProjectWorthUSD,
      initialCapitalUSD,
      operatingProfitUSD,
      partnerTotalWithdrawnUSD,
      abdallahTotalWithdrawnUSD,
      totalWithdrawalsUSD,
      expectedEquityUSD,
      unexplainedDifferenceUSD,
      isBalanced,
    };

    return {
      timestamp: new Date().toISOString(),
      asOfDate: asOfDate || new Date().toISOString().slice(0, 10),
      exchangeRate: rate,
      // Cash
      cashSYP,
      cashUSD,
      cashTotalInUSD,
      // Customers
      customerDebtSYP,
      customerDebtUSD,
      customerDebtsInUSD,
      customerDebtsList,
      // Suppliers
      supplierDebtSYP,
      supplierDebtUSD,
      supplierDebtsInUSD,
      supplierDebtsList,
      // Inventory
      inventoryCostUSD,
      inventoryCostSYP,
      totalInventoryInUSD,
      totalInventoryInSYP,
      totalProductsCount: products.length,
      totalPiecesCount,
      inventorySYPItems,
      inventoryUSDItems,
      // Partners
      partnerSummary,
      // Final Project Balance
      totalAssetsUSD,
      totalLiabilitiesUSD,
      netProjectWorthUSD,
      netProjectWorthSYP,
      initialCapitalUSD,
      totalWithdrawalsUSD,
      netProfitOrLossUSD,
      // Reconciliation
      reconciliation,
    };
  }

  // Automatic and Safety Backup System
  static triggerAutoBackup(): void {
    try {
      const currentBackup = this.exportBackup();
      const existingLatest = localStorage.getItem(STORAGE_KEYS.AUTO_BACKUP_LATEST);
      if (existingLatest) {
        localStorage.setItem(STORAGE_KEYS.AUTO_BACKUP_PREVIOUS, existingLatest);
      }
      localStorage.setItem(STORAGE_KEYS.AUTO_BACKUP_LATEST, currentBackup);
    } catch (err) {
      console.warn('Auto backup skipped/failed:', err);
    }
  }

  static getSafetyBackup(): string | null {
    return localStorage.getItem(STORAGE_KEYS.AUTO_BACKUP_SAFETY);
  }

  static getAutoBackup(type: 'latest' | 'previous'): string | null {
    return localStorage.getItem(
      type === 'latest' ? STORAGE_KEYS.AUTO_BACKUP_LATEST : STORAGE_KEYS.AUTO_BACKUP_PREVIOUS
    );
  }

  // Backup and restore
  static exportBackup(): string {
    const products = this.getProducts();
    const customers = this.getCustomers();
    const invoices = this.getInvoices();
    const purchaseInvoices = this.getPurchaseInvoices();
    const customerPayments = this.getCustomerPayments();
    const suppliers = this.getSuppliers();
    const supplierTransactions = this.getSupplierTransactions();
    const expenses = this.getExpenses();
    const cashTransactions = this.getCashTransactions();
    const usdPurchases = this.getUsdPurchases();
    const goodsWithdrawals = this.getGoodsWithdrawals();
    const partnerCapitalTransactions = this.getPartnerCapitalTransactions();
    const inventoryBatches = this.getInventoryBatches();

    const data = {
      appName: 'مركز العطايا لتوزيع المواد الغذائية',
      backupVersion: '2.2.0',
      databaseVersion: 2,
      createdAt: new Date().toISOString(),
      timestamp: new Date().toISOString(),
      recordCounts: {
        products: products.length,
        invoices: invoices.length,
        purchaseInvoices: purchaseInvoices.length,
        inventoryBatches: inventoryBatches.length,
        customers: customers.length,
        suppliers: suppliers.length,
        expenses: expenses.length,
        cashTransactions: cashTransactions.length,
        usdPurchases: usdPurchases.length,
        goodsWithdrawals: goodsWithdrawals.length,
        partnerCapitalTransactions: partnerCapitalTransactions.length,
      },
      settings: this.getSettings(),
      products,
      customers,
      invoices,
      purchaseInvoices,
      inventoryBatches,
      customerPayments,
      suppliers,
      supplierTransactions,
      expenses,
      cashTransactions,
      usdPurchases,
      goodsWithdrawals,
      partnerCapitalTransactions,
    };
    return JSON.stringify(data, null, 2);
  }

  static importBackup(jsonString: string): { success: boolean; message: string } {
    try {
      if (!jsonString || typeof jsonString !== 'string') {
        return { success: false, message: 'ملف النسخة الاحتياطية فارغ أو غير صالح' };
      }

      const data = JSON.parse(jsonString);

      // Validate authenticity
      const isAlAtaya =
        data.appName?.includes('مركز العطايا') ||
        data.settings?.centerName?.includes('مركز العطايا') ||
        (Array.isArray(data.products) && Array.isArray(data.invoices));

      if (!isAlAtaya) {
        return {
          success: false,
          message: 'الملف غير مطابق لتطبيق مركز العطايا لتوزيع المواد الغذائية',
        };
      }

      // Step 5 of requirements: Save safety backup of current state before applying restore!
      try {
        localStorage.setItem(STORAGE_KEYS.AUTO_BACKUP_SAFETY, this.exportBackup());
      } catch (safetyErr) {
        console.warn('Could not save pre-restore safety backup:', safetyErr);
      }

      // Step 7: Restore data safely
      if (data.settings) this.saveSettings(data.settings);
      if (Array.isArray(data.products)) this.saveProducts(data.products);
      if (Array.isArray(data.customers)) this.saveCustomers(data.customers);
      if (Array.isArray(data.invoices)) this.saveInvoices(data.invoices);
      if (Array.isArray(data.purchaseInvoices)) this.savePurchaseInvoices(data.purchaseInvoices);
      if (Array.isArray(data.inventoryBatches)) this.saveInventoryBatches(data.inventoryBatches);
      if (Array.isArray(data.customerPayments)) this.saveCustomerPayments(data.customerPayments);
      if (Array.isArray(data.suppliers)) this.saveSuppliers(data.suppliers);
      if (Array.isArray(data.supplierTransactions)) this.saveSupplierTransactions(data.supplierTransactions);
      if (Array.isArray(data.expenses)) this.saveExpenses(data.expenses);
      if (Array.isArray(data.cashTransactions)) this.saveCashTransactions(data.cashTransactions);
      if (Array.isArray(data.usdPurchases)) this.saveUsdPurchases(data.usdPurchases);
      if (Array.isArray(data.goodsWithdrawals)) this.saveGoodsWithdrawals(data.goodsWithdrawals);
      
      // Restore Partner Capital Transactions
      if (Array.isArray(data.partnerCapitalTransactions)) {
        this.savePartnerCapitalTransactions(data.partnerCapitalTransactions);
      } else {
        // Fallback for legacy backups: exclude any dummy cap_initial_5000
        const oldCaps = Array.isArray(data.partnerCapitals)
          ? data.partnerCapitals.filter((c: any) => c && c.id !== 'cap_initial_5000' && (c.amountUSD > 0 || c.amount > 0))
          : [];
        const oldReps = Array.isArray(data.partnerCapitalRepayments) ? data.partnerCapitalRepayments : [];

        const migrated: PartnerCapitalTransaction[] = [];
        for (const c of oldCaps) {
          const amt = c.amountUSD || c.amount || 0;
          migrated.push({
            id: c.id || ('cap_' + Math.random().toString(36).substring(2, 7)),
            type: 'deposit',
            partnerName: c.partnerName || 'الشريك',
            amount: amt,
            currency: 'USD',
            equivalentUSD: amt,
            amountUSD: amt,
            date: c.date || c.createdAt || new Date().toISOString(),
            notes: c.notes || 'رأس مال مضاف',
            createdAt: c.createdAt || new Date().toISOString(),
          });
        }
        for (const r of oldReps) {
          migrated.push({
            id: r.id || ('rep_' + Math.random().toString(36).substring(2, 7)),
            type: 'refund',
            partnerName: r.partnerName || 'الشريك',
            amount: r.amount,
            currency: r.currency || 'USD',
            exchangeRate: r.exchangeRate,
            equivalentUSD: r.equivalentUSD || r.amount,
            amountUSD: r.equivalentUSD || r.amount,
            date: r.date || r.createdAt || new Date().toISOString(),
            notes: r.notes || 'استرداد من رأس المال',
            createdAt: r.createdAt || new Date().toISOString(),
          });
        }
        this.savePartnerCapitalTransactions(migrated);
      }

      // Trigger auto backup to preserve newly restored state
      this.triggerAutoBackup();

      return { success: true, message: 'تم استعادة النسخة الاحتياطية بنجاح وتحديث كافة السجلات!' };
    } catch (err) {
      console.error('Failed to import backup:', err);
      return { success: false, message: 'الملف تالف أو غير صالح كنسخة احتياطية JSON' };
    }
  }

  static resetToDefault(): void {
    this.saveSettings(initialSettings);
    this.saveProducts(initialProducts);
    this.saveCustomers(initialCustomers);
    this.saveInvoices(initialInvoices);
    this.savePurchaseInvoices(initialPurchaseInvoices);
    this.saveCustomerPayments(initialCustomerPayments);
    this.saveSuppliers(initialSuppliers);
    this.saveSupplierTransactions(initialSupplierTransactions);
    this.saveExpenses(initialExpenses);
    this.saveCashTransactions([]);
    this.saveUsdPurchases([]);
    this.saveGoodsWithdrawals([]);
    this.savePartnerCapitals([]);
    this.savePartnerCapitalRepayments([]);
    this.savePartnerCapitalTransactions([]);
  }
}
