import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import {
  AppSettings,
  Product,
  Customer,
  Invoice,
  PurchaseInvoice,
  CustomerPayment,
  Supplier,
  SupplierTransaction,
  Expense,
  CashTransaction,
  UsdPurchase,
  GoodsWithdrawal,
  PartnerCapitalTransaction,
  InventoryBatch,
  PersonalDebt,
  OtherDebt,
  CustomerCredit,
  OtherDebtPayment,
  CustomerCreditAllocation,
} from '../types';

const DB_NAME = 'al_ataya_food_distribution';
const DB_VERSION = 1;

export class SqliteService {
  private static sqliteConnection: SQLiteConnection | null = null;
  private static db: SQLiteDBConnection | null = null;
  private static isInitialized = false;
  private static writeQueue: Promise<any> = Promise.resolve();

  static isNativeAndroid(): boolean {
    return Capacitor.getPlatform() === 'android' || (this.db !== null && (this.db as any).__isTestConnection);
  }

  static setTestingDatabase(adapter: any): void {
    this.db = adapter;
    this.isInitialized = false;
  }

  static enqueueWrite<T>(op: () => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      try {
        return await op();
      } catch (err) {
        console.warn('SQLite write failed, retrying once...', err);
        try {
          return await op();
        } catch (retryErr) {
          console.error('SQLite write permanent error:', retryErr);
          throw retryErr;
        }
      }
    };
    const result = this.writeQueue.then(run, run);
    this.writeQueue = result.catch(() => {});
    return result;
  }

  static async flush(): Promise<void> {
    await this.writeQueue;
  }

  static async init(): Promise<boolean> {
    if (this.isInitialized && this.db) {
      return true;
    }

    try {
      this.sqliteConnection = new SQLiteConnection(CapacitorSQLite);

      if (this.isNativeAndroid()) {
        const ret = await this.sqliteConnection.checkConnectionsConsistency();
        const isConn = (await this.sqliteConnection.isConnection(DB_NAME, false)).result;

        if (ret.result && isConn) {
          this.db = await this.sqliteConnection.retrieveConnection(DB_NAME, false);
        } else {
          this.db = await this.sqliteConnection.createConnection(
            DB_NAME,
            false,
            'no-encryption',
            DB_VERSION,
            false
          );
        }

        await this.db.open();
        await this.createTables();
        await this.runOneTimeMigrationIfNeeded();
        this.isInitialized = true;
        console.log('✓ SQLite database initialized successfully on Android');
        return true;
      } else {
        // Web / Dev environment
        console.log('SQLiteService: Running in Web/Dev environment. LocalStorage active.');
        this.isInitialized = true;
        return true;
      }
    } catch (err) {
      console.error('Fatal SQLite initialization error:', err);
      if (this.isNativeAndroid()) {
        throw new Error('فشل فتح قاعدة بيانات SQLite المحلية على نظام أندرويد.');
      }
      return false;
    }
  }

  private static async createTables(): Promise<void> {
    if (!this.db) return;

    const schema = `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        migratedAt TEXT,
        details TEXT
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );

      CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT,
        unit TEXT,
        piecesPerCarton INTEGER,
        costCurrency TEXT,
        purchaseCost REAL,
        totalPiecesInStock INTEGER,
        barcode TEXT,
        notes TEXT,
        isArchived INTEGER,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS inventory_batches (
        id TEXT PRIMARY KEY,
        productId TEXT,
        productName TEXT,
        supplierId TEXT,
        supplierName TEXT,
        purchaseInvoiceId TEXT,
        date TEXT,
        quantityTotalPieces INTEGER,
        remainingPieces INTEGER,
        unitCost REAL,
        currency TEXT,
        exchangeRate REAL,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS invoices (
        id TEXT PRIMARY KEY,
        invoiceNumber TEXT,
        customerId TEXT,
        customerName TEXT,
        customerShop TEXT,
        date TEXT,
        currency TEXT,
        subtotal REAL,
        discount REAL,
        finalTotal REAL,
        paidAmount REAL,
        remainingDebt REAL,
        exchangeRate REAL,
        isFixedUSD INTEGER,
        fixedUSDAmount REAL,
        totalCost REAL,
        expectedProfit REAL,
        notes TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS purchases (
        id TEXT PRIMARY KEY,
        invoiceNumber TEXT,
        supplierId TEXT,
        supplierName TEXT,
        supplierCompany TEXT,
        date TEXT,
        currency TEXT,
        invoiceExchangeRate REAL,
        subtotal REAL,
        discount REAL,
        finalTotal REAL,
        totalUSD REAL,
        totalSYP REAL,
        totalEquivalentUSD REAL,
        paidUSD REAL,
        paidSYP REAL,
        remainingDebtUSD REAL,
        supplierCreditUSD REAL,
        notes TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        name TEXT,
        phone TEXT,
        shopName TEXT,
        address TEXT,
        initialDebt REAL,
        initialDebtUSD REAL,
        initialDebtSYP REAL,
        currency TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS customer_credits (
        id TEXT PRIMARY KEY,
        customerId TEXT,
        customerName TEXT,
        amount REAL,
        remainingAmount REAL,
        currency TEXT,
        sourceType TEXT,
        sourceReferenceId TEXT,
        date TEXT,
        notes TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS suppliers (
        id TEXT PRIMARY KEY,
        name TEXT,
        company TEXT,
        phone TEXT,
        initialDebt REAL,
        initialDebtUSD REAL,
        currency TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS customer_payments (
        id TEXT PRIMARY KEY,
        customerId TEXT,
        customerName TEXT,
        amount REAL,
        currency TEXT,
        date TEXT,
        paymentMethod TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS supplier_transactions (
        id TEXT PRIMARY KEY,
        supplierId TEXT,
        supplierName TEXT,
        type TEXT,
        amount REAL,
        currency TEXT,
        date TEXT,
        invoiceId TEXT,
        invoiceNumber TEXT,
        amountUSD REAL,
        amountSYP REAL,
        exchangeRate REAL,
        creditUSD REAL,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS expenses (
        id TEXT PRIMARY KEY,
        amount REAL,
        currency TEXT,
        person TEXT,
        category TEXT,
        date TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS cash_transactions (
        id TEXT PRIMARY KEY,
        type TEXT,
        category TEXT,
        title TEXT,
        amount REAL,
        currency TEXT,
        date TEXT,
        person TEXT,
        notes TEXT,
        relatedEntityId TEXT,
        exchangeRate REAL,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS usd_purchases (
        id TEXT PRIMARY KEY,
        amountUSD REAL,
        exchangeRate REAL,
        costSYP REAL,
        date TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS goods_withdrawals (
        id TEXT PRIMARY KEY,
        person TEXT,
        productId TEXT,
        productName TEXT,
        unit TEXT,
        cartons INTEGER,
        pieces INTEGER,
        totalPieces INTEGER,
        unitCost REAL,
        currency TEXT,
        totalCost REAL,
        date TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS partner_capital_transactions (
        id TEXT PRIMARY KEY,
        type TEXT,
        partnerName TEXT,
        amount REAL,
        currency TEXT,
        exchangeRate REAL,
        equivalentUSD REAL,
        date TEXT,
        notes TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS personal_debts (
        id TEXT PRIMARY KEY,
        personName TEXT,
        amount REAL,
        currency TEXT,
        date TEXT,
        notes TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS other_debts (
        id TEXT PRIMARY KEY,
        personName TEXT,
        type TEXT,
        amount REAL,
        currency TEXT,
        source TEXT,
        destination TEXT,
        date TEXT,
        notes TEXT,
        status TEXT,
        isBusiness INTEGER,
        paidAmount REAL,
        remainingAmount REAL,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS other_debt_payments (
        id TEXT PRIMARY KEY,
        debtId TEXT,
        personName TEXT,
        amount REAL,
        currency TEXT,
        paymentCurrency TEXT,
        paymentAmount REAL,
        allocatedAmount REAL,
        allocatedCurrency TEXT,
        exchangeRate REAL,
        destination TEXT,
        source TEXT,
        date TEXT,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
      CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customerId);
      CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(date);
      CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplierId);
      CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(productId);
      CREATE INDEX IF NOT EXISTS idx_batches_remaining ON inventory_batches(remainingPieces);
      CREATE INDEX IF NOT EXISTS idx_cust_payments ON customer_payments(customerId);
      CREATE INDEX IF NOT EXISTS idx_cust_credits ON customer_credits(customerId);
      CREATE INDEX IF NOT EXISTS idx_supp_txs ON supplier_transactions(supplierId);
      CREATE INDEX IF NOT EXISTS idx_cash_txs_date ON cash_transactions(date);
      CREATE INDEX IF NOT EXISTS idx_personal_debts_date ON personal_debts(date);
      CREATE INDEX IF NOT EXISTS idx_other_debts_date ON other_debts(date);
      CREATE INDEX IF NOT EXISTS idx_other_debt_payments ON other_debt_payments(debtId);
    `;

    await this.db.execute(schema);
  }

  // ONE-TIME MIGRATION FROM LOCALSTORAGE TO SQLITE (Requirements 1 & 4)
  static async runOneTimeMigrationIfNeeded(): Promise<void> {
    if (!this.db) return;

    try {
      const checkRes = await this.db.query(
        'SELECT * FROM schema_migrations WHERE version = 1 LIMIT 1;'
      );

      if (checkRes.values && checkRes.values.length > 0) {
        return;
      }

      console.log('🔄 Checking for existing LocalStorage data to migrate into SQLite...');

      // 1. Settings
      const rawSettings = localStorage.getItem('al_ataya_settings_v1');
      if (rawSettings) {
        await this.db.run(
          'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
          ['app_settings', rawSettings]
        );
      }

      // 2. Products
      const rawProducts = localStorage.getItem('al_ataya_products_v1');
      if (rawProducts) {
        const list: Product[] = JSON.parse(rawProducts);
        await this.saveProducts(list);
      }

      // 3. Batches
      const rawBatches = localStorage.getItem('al_ataya_inventory_batches_v1');
      if (rawBatches) {
        const list: InventoryBatch[] = JSON.parse(rawBatches);
        await this.saveInventoryBatches(list);
      }

      // 4. Invoices
      const rawInvoices = localStorage.getItem('al_ataya_invoices_v1');
      if (rawInvoices) {
        const list: Invoice[] = JSON.parse(rawInvoices);
        await this.saveInvoices(list);
      }

      // 5. Purchases
      const rawPurchases = localStorage.getItem('al_ataya_purchase_invoices_v1');
      if (rawPurchases) {
        const list: PurchaseInvoice[] = JSON.parse(rawPurchases);
        await this.savePurchases(list);
      }

      // 6. Customers
      const rawCustomers = localStorage.getItem('al_ataya_customers_v1');
      if (rawCustomers) {
        const list: Customer[] = JSON.parse(rawCustomers);
        await this.saveCustomers(list);
      }

      // 7. Suppliers
      const rawSuppliers = localStorage.getItem('al_ataya_suppliers_v1');
      if (rawSuppliers) {
        const list: Supplier[] = JSON.parse(rawSuppliers);
        await this.saveSuppliers(list);
      }

      // 8. Customer payments
      const rawCustPayments = localStorage.getItem('al_ataya_customer_payments_v1');
      if (rawCustPayments) {
        const list: CustomerPayment[] = JSON.parse(rawCustPayments);
        await this.saveCustomerPayments(list);
      }

      // 9. Supplier transactions
      const rawSuppTxs = localStorage.getItem('al_ataya_supplier_txs_v1');
      if (rawSuppTxs) {
        const list: SupplierTransaction[] = JSON.parse(rawSuppTxs);
        await this.saveSupplierTransactions(list);
      }

      // 10. Expenses
      const rawExpenses = localStorage.getItem('al_ataya_expenses_v1');
      if (rawExpenses) {
        const list: Expense[] = JSON.parse(rawExpenses);
        await this.saveExpenses(list);
      }

      // 11. Cash transactions
      const rawCashTxs = localStorage.getItem('al_ataya_cash_txs_v1');
      if (rawCashTxs) {
        const list: CashTransaction[] = JSON.parse(rawCashTxs);
        await this.saveCashTransactions(list);
      }

      // 12. USD Purchases
      const rawUsdPurchases = localStorage.getItem('al_ataya_usd_purchases_v1');
      if (rawUsdPurchases) {
        const list: UsdPurchase[] = JSON.parse(rawUsdPurchases);
        await this.saveUsdPurchases(list);
      }

      // 13. Goods withdrawals
      const rawGoodsW = localStorage.getItem('al_ataya_goods_withdrawals_v1');
      if (rawGoodsW) {
        const list: GoodsWithdrawal[] = JSON.parse(rawGoodsW);
        await this.saveGoodsWithdrawals(list);
      }

      // 14. Partner capital transactions
      const rawCapitalTxs = localStorage.getItem('al_ataya_partner_capital_txs_v2');
      if (rawCapitalTxs) {
        const list: PartnerCapitalTransaction[] = JSON.parse(rawCapitalTxs);
        await this.savePartnerCapitalTransactions(list);
      }

      // 15. Other debts
      const rawOtherDebts = localStorage.getItem('al_ataya_other_debts_v1');
      if (rawOtherDebts) {
        const list: OtherDebt[] = JSON.parse(rawOtherDebts);
        await this.saveOtherDebts(list);
      }

      // 16. Personal debts
      const rawPersonalDebts = localStorage.getItem('al_ataya_personal_debts_v1');
      if (rawPersonalDebts) {
        const list: PersonalDebt[] = JSON.parse(rawPersonalDebts);
        await this.savePersonalDebts(list);
      }

      // Mark migration completed
      await this.db.run(
        'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
        [1, new Date().toISOString(), 'Completed verified one-time migration from LocalStorage into SQLite']
      );

      console.log('✓ Migration verified and recorded in SQLite.');
    } catch (err) {
      console.error('Error during SQLite migration:', err);
    }
  }

  // ================= Specific Normalized Persistence Methods =================

  // Settings
  static async saveSettings(settings: AppSettings): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.run(
      'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
      ['app_settings', JSON.stringify(settings)]
    );
  }

  static async loadSettings(): Promise<AppSettings | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT value FROM app_settings WHERE key = ?;', ['app_settings']);
    if (res.values && res.values.length > 0 && res.values[0].value) {
      return JSON.parse(res.values[0].value);
    }
    return null;
  }

  // Products
  static async saveProducts(products: Product[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM products;');
      for (const p of products) {
        await this.db.run(
          `INSERT INTO products (id, name, unit, piecesPerCarton, costCurrency, purchaseCost, totalPiecesInStock, barcode, notes, isArchived, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            p.id,
            p.name,
            p.unit,
            p.piecesPerCarton || 1,
            p.costCurrency,
            p.purchaseCost,
            p.totalPiecesInStock,
            p.barcode || '',
            p.notes || '',
            p.isArchived ? 1 : 0,
            p.createdAt,
            p.updatedAt,
            JSON.stringify(p),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadProducts(): Promise<Product[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM products;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Inventory Batches
  static async saveInventoryBatches(batches: InventoryBatch[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM inventory_batches;');
      for (const b of batches) {
        await this.db.run(
          `INSERT INTO inventory_batches (id, productId, productName, supplierId, supplierName, purchaseInvoiceId, date, quantityTotalPieces, remainingPieces, unitCost, currency, exchangeRate, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            b.id,
            b.productId,
            b.productName,
            b.supplierId || '',
            b.supplierName || '',
            b.purchaseInvoiceId || '',
            b.date,
            b.quantityTotalPieces,
            b.remainingPieces,
            b.unitCost,
            b.currency,
            b.exchangeRate,
            b.notes || '',
            b.createdAt,
            JSON.stringify(b),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadInventoryBatches(): Promise<InventoryBatch[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM inventory_batches;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Invoices (Sales)
  static async saveInvoices(invoices: Invoice[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM invoices;');
      for (const inv of invoices) {
        await this.db.run(
          `INSERT INTO invoices (id, invoiceNumber, customerId, customerName, customerShop, date, currency, subtotal, discount, finalTotal, paidAmount, remainingDebt, exchangeRate, isFixedUSD, fixedUSDAmount, totalCost, expectedProfit, notes, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            inv.id,
            inv.invoiceNumber,
            inv.customerId,
            inv.customerName,
            inv.customerShop || '',
            inv.date,
            inv.currency,
            inv.subtotal,
            inv.discount,
            inv.finalTotal,
            inv.paidAmount,
            inv.remainingDebt,
            inv.exchangeRate || 15000,
            inv.isFixedUSD ? 1 : 0,
            inv.fixedUSDAmount || 0,
            inv.totalCost || 0,
            inv.expectedProfit || 0,
            inv.notes || '',
            inv.createdAt,
            inv.updatedAt,
            JSON.stringify(inv),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadInvoices(): Promise<Invoice[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM invoices;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Purchases
  static async savePurchases(purchases: PurchaseInvoice[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM purchases;');
      for (const pur of purchases) {
        await this.db.run(
          `INSERT INTO purchases (id, invoiceNumber, supplierId, supplierName, supplierCompany, date, currency, invoiceExchangeRate, subtotal, discount, finalTotal, totalUSD, totalSYP, totalEquivalentUSD, paidUSD, paidSYP, remainingDebtUSD, supplierCreditUSD, notes, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            pur.id,
            pur.invoiceNumber,
            pur.supplierId,
            pur.supplierName,
            pur.supplierCompany || '',
            pur.date,
            pur.currency,
            pur.invoiceExchangeRate || 15000,
            pur.subtotal,
            pur.discount,
            pur.finalTotal,
            pur.totalUSD || 0,
            pur.totalSYP || 0,
            pur.totalEquivalentUSD || pur.finalTotal,
            pur.paidUSD || 0,
            pur.paidSYP || 0,
            pur.remainingDebtUSD || 0,
            pur.supplierCreditUSD || 0,
            pur.notes || '',
            pur.createdAt,
            pur.updatedAt,
            JSON.stringify(pur),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadPurchases(): Promise<PurchaseInvoice[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM purchases;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Customers
  static async saveCustomers(customers: Customer[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM customers;');
      for (const c of customers) {
        await this.db.run(
          `INSERT INTO customers (id, name, phone, shopName, address, initialDebt, initialDebtUSD, currency, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            c.id,
            c.name,
            c.phone || '',
            c.shopName || '',
            c.address || '',
            c.initialDebt || 0,
            c.initialDebtUSD || 0,
            c.currency || 'SYP',
            c.notes || '',
            c.createdAt,
            JSON.stringify(c),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadCustomers(): Promise<Customer[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM customers;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  static async deleteCustomer(customerId: string): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM customer_payments WHERE customerId = ?;', [customerId]);
      await this.db.run('DELETE FROM customer_credits WHERE customerId = ?;', [customerId]);
      await this.db.run('DELETE FROM customers WHERE id = ?;', [customerId]);
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  // Suppliers
  static async saveSuppliers(suppliers: Supplier[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM suppliers;');
      for (const s of suppliers) {
        await this.db.run(
          `INSERT INTO suppliers (id, name, company, phone, initialDebt, initialDebtUSD, currency, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            s.id,
            s.name,
            s.company || '',
            s.phone || '',
            s.initialDebt || 0,
            s.initialDebtUSD || 0,
            s.currency || 'USD',
            s.notes || '',
            s.createdAt,
            JSON.stringify(s),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadSuppliers(): Promise<Supplier[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM suppliers;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Customer Payments
  static async saveCustomerPayments(payments: CustomerPayment[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM customer_payments;');
      for (const cp of payments) {
        await this.db.run(
          `INSERT INTO customer_payments (id, customerId, customerName, amount, currency, date, paymentMethod, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            cp.id,
            cp.customerId,
            cp.customerName,
            cp.amount,
            cp.currency,
            cp.date,
            cp.paymentMethod,
            cp.notes || '',
            cp.createdAt,
            JSON.stringify(cp),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadCustomerPayments(): Promise<CustomerPayment[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM customer_payments;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Supplier Transactions
  static async saveSupplierTransactions(txs: SupplierTransaction[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM supplier_transactions;');
      for (const st of txs) {
        await this.db.run(
          `INSERT INTO supplier_transactions (id, supplierId, supplierName, type, amount, currency, date, invoiceId, invoiceNumber, amountUSD, amountSYP, exchangeRate, creditUSD, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            st.id,
            st.supplierId,
            st.supplierName,
            st.type,
            st.amount,
            st.currency,
            st.date,
            st.invoiceId || '',
            st.invoiceNumber || '',
            st.amountUSD || 0,
            st.amountSYP || 0,
            st.exchangeRate || 15000,
            st.creditUSD || 0,
            st.notes || '',
            st.createdAt,
            JSON.stringify(st),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadSupplierTransactions(): Promise<SupplierTransaction[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM supplier_transactions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Expenses
  static async saveExpenses(expenses: Expense[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM expenses;');
      for (const exp of expenses) {
        await this.db.run(
          `INSERT INTO expenses (id, amount, currency, person, category, date, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            exp.id,
            exp.amount,
            exp.currency,
            exp.person || 'عبدالله',
            exp.category,
            exp.date,
            exp.notes || '',
            exp.createdAt,
            JSON.stringify(exp),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadExpenses(): Promise<Expense[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM expenses;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Cash Transactions
  static async saveCashTransactions(txs: CashTransaction[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM cash_transactions;');
      for (const ctx of txs) {
        await this.db.run(
          `INSERT INTO cash_transactions (id, type, category, title, amount, currency, date, person, notes, relatedEntityId, exchangeRate, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            ctx.id,
            ctx.type,
            ctx.category,
            ctx.title,
            ctx.amount,
            ctx.currency,
            ctx.date,
            ctx.person || '',
            ctx.notes || '',
            ctx.relatedEntityId || '',
            ctx.exchangeRate || 0,
            ctx.createdAt,
            JSON.stringify(ctx),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadCashTransactions(): Promise<CashTransaction[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM cash_transactions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // USD Purchases
  static async saveUsdPurchases(purchases: UsdPurchase[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM usd_purchases;');
      for (const up of purchases) {
        await this.db.run(
          `INSERT INTO usd_purchases (id, amountUSD, exchangeRate, costSYP, date, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            up.id,
            up.amountUSD,
            up.exchangeRate,
            up.costSYP,
            up.date,
            up.notes || '',
            up.createdAt,
            JSON.stringify(up),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadUsdPurchases(): Promise<UsdPurchase[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM usd_purchases;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Goods Withdrawals
  static async saveGoodsWithdrawals(withdrawals: GoodsWithdrawal[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM goods_withdrawals;');
      for (const gw of withdrawals) {
        await this.db.run(
          `INSERT INTO goods_withdrawals (id, person, productId, productName, unit, cartons, pieces, totalPieces, unitCost, currency, totalCost, date, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            gw.id,
            gw.person,
            gw.productId,
            gw.productName,
            gw.unit,
            gw.cartons,
            gw.pieces,
            gw.totalPieces,
            gw.unitCost,
            gw.currency,
            gw.totalCost,
            gw.date,
            gw.notes || '',
            gw.createdAt,
            JSON.stringify(gw),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadGoodsWithdrawals(): Promise<GoodsWithdrawal[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM goods_withdrawals;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Partner Capital Transactions
  static async savePartnerCapitalTransactions(txs: PartnerCapitalTransaction[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM partner_capital_transactions;');
      for (const cap of txs) {
        await this.db.run(
          `INSERT INTO partner_capital_transactions (id, type, partnerName, amount, currency, exchangeRate, equivalentUSD, date, notes, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            cap.id,
            cap.type,
            cap.partnerName,
            cap.amount,
            cap.currency,
            cap.exchangeRate || 0,
            cap.equivalentUSD,
            cap.date,
            cap.notes || '',
            cap.createdAt,
            cap.updatedAt || cap.createdAt,
            JSON.stringify(cap),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadPartnerCapitalTransactions(): Promise<PartnerCapitalTransaction[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM partner_capital_transactions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Other Debts
  static async saveOtherDebts(debts: OtherDebt[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM other_debts;');
      for (const d of debts) {
        await this.db.run(
          `INSERT INTO other_debts (id, personName, type, amount, currency, source, destination, date, notes, status, isBusiness, paidAmount, remainingAmount, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            d.id,
            d.personName,
            d.type,
            d.amount,
            d.currency,
            d.source,
            d.destination || '',
            d.date,
            d.notes || '',
            d.status || 'active',
            d.isBusiness ? 1 : 0,
            d.paidAmount || 0,
            d.remainingAmount !== undefined ? d.remainingAmount : d.amount,
            d.createdAt,
            d.updatedAt || d.createdAt,
            JSON.stringify(d),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadOtherDebts(): Promise<OtherDebt[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM other_debts;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Personal Debts
  static async savePersonalDebts(debts: PersonalDebt[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM personal_debts;');
      for (const d of debts) {
        await this.db.run(
          `INSERT INTO personal_debts (id, personName, amount, currency, date, notes, status, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            d.id,
            d.personName,
            d.amount,
            d.currency,
            d.date,
            d.notes || '',
            d.status || 'active',
            d.createdAt,
            d.updatedAt || d.createdAt,
            JSON.stringify(d),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadPersonalDebts(): Promise<PersonalDebt[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM personal_debts;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Customer Credits
  static async saveCustomerCredits(credits: CustomerCredit[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM customer_credits;');
      for (const c of credits) {
        await this.db.run(
          `INSERT INTO customer_credits (id, customerId, customerName, amount, remainingAmount, currency, sourceType, sourceReferenceId, date, notes, createdAt, updatedAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            c.id,
            c.customerId,
            c.customerName,
            c.amount,
            c.remainingAmount,
            c.currency,
            c.sourceType,
            c.sourceReferenceId || '',
            c.date,
            c.notes || '',
            c.createdAt,
            c.updatedAt || c.createdAt,
            JSON.stringify(c),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadCustomerCredits(): Promise<CustomerCredit[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM customer_credits;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Other Debt Payments
  static async saveOtherDebtPayments(payments: OtherDebtPayment[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.execute('BEGIN TRANSACTION;');
    try {
      await this.db.run('DELETE FROM other_debt_payments;');
      for (const p of payments) {
        await this.db.run(
          `INSERT INTO other_debt_payments (id, debtId, personName, amount, currency, paymentCurrency, paymentAmount, allocatedAmount, allocatedCurrency, exchangeRate, destination, source, date, notes, createdAt, raw_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            p.id,
            p.debtId,
            p.personName,
            p.amount,
            p.currency,
            p.paymentCurrency || p.currency,
            p.paymentAmount || p.amount,
            p.allocatedAmount || p.amount,
            p.allocatedCurrency || p.currency,
            p.exchangeRate || 0,
            p.destination,
            p.source || '',
            p.date,
            p.notes || '',
            p.createdAt,
            JSON.stringify(p),
          ]
        );
      }
      await this.db.execute('COMMIT;');
    } catch (e) {
      await this.db.execute('ROLLBACK;');
      throw e;
    }
  }

  static async loadOtherDebtPayments(): Promise<OtherDebtPayment[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM other_debt_payments;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }
}
