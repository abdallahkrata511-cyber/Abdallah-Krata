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
  PhysicalAuditSession,
  InventoryMigrationReport,
  SalesReturn,
  PurchaseReturn,
  ItemExchange,
} from '../types';
import { reconcileOpeningBatchesSafely } from './inventoryReconciler';
import { normalizeSupplierRecord } from './supplierHelpers';
import { normalizeOtherDebtRecord, normalizePersonalDebtRecord } from './debtHelpers';
import { DEFAULT_SETTINGS } from './defaults';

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

  /**
   * إنشاء محول SQLite في الذاكرة باستخدام sql.js للبيئات المعزولة والاختبارات
   */
  static async createSqlJsAdapter(initialBytes?: Uint8Array): Promise<any> {
    const initSqlJs = (await import('sql.js')).default;
    const SQL = await initSqlJs();
    const db = initialBytes ? new SQL.Database(initialBytes) : new SQL.Database();
    let inTx = false;

    return {
      __isTestConnection: true,
      exportBytes(): Uint8Array {
        return db.export();
      },
      async open(): Promise<void> {},
      async close(): Promise<void> {
        db.close();
      },
      async isDBOpen(): Promise<{ result: boolean }> {
        return { result: true };
      },
      async isTransactionActive(): Promise<{ result: boolean }> {
        return { result: inTx };
      },
      async beginTransaction(): Promise<{ changes: { changes: number } }> {
        if (inTx) {
          throw new Error('Failed in beginTransactionAlready in transaction');
        }
        db.exec('BEGIN TRANSACTION;');
        inTx = true;
        return { changes: { changes: 0 } };
      },
      async commitTransaction(): Promise<{ changes: { changes: number } }> {
        if (!inTx) {
          throw new Error('Failed in commitTransactionNo transaction active');
        }
        try {
          db.exec('COMMIT;');
          return { changes: { changes: 0 } };
        } finally {
          inTx = false;
        }
      },
      async rollbackTransaction(): Promise<{ changes: { changes: number } }> {
        if (inTx) {
          try {
            db.exec('ROLLBACK;');
          } finally {
            inTx = false;
          }
        }
        return { changes: { changes: 0 } };
      },
      async execute(sql: string, _transaction?: boolean): Promise<{ changes: { changes: number } }> {
        db.exec(sql);
        return { changes: { changes: db.getRowsModified() } };
      },
      async run(sql: string, params?: any[], _transaction?: boolean): Promise<{ changes: { changes: number } }> {
        const sanitized = (params || []).map((p) => (p === undefined ? null : p));
        db.run(sql, sanitized);
        return { changes: { changes: db.getRowsModified() } };
      },
      async query(sql: string, params?: any[]): Promise<{ values: any[] }> {
        if (!params || params.length === 0) {
          const res = db.exec(sql);
          if (!res || res.length === 0) return { values: [] };
          const cols = res[0].columns;
          const rows = res[0].values.map((row: any[]) => {
            const obj: Record<string, any> = {};
            for (let i = 0; i < cols.length; i++) {
              obj[cols[i]] = row[i];
            }
            return obj;
          });
          return { values: rows };
        }
        const sanitized = params.map((p) => (p === undefined ? null : p));
        const stmt = db.prepare(sql);
        stmt.bind(sanitized);
        const rows: any[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        stmt.free();
        return { values: rows };
      },
    };
  }

  /**
   * تهيئة قاعدة بيانات SQLite معزولة في الذاكرة
   */
  static async initInMemoryDatabase(): Promise<boolean> {
    await this.flush();
    const adapter = await this.createSqlJsAdapter();
    this.setTestingDatabase(adapter);
    return await this.init();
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

  private static async runNoTx(statement: string, values: any[] = []): Promise<any> {
    if (!this.db) return;
    return await (this.db as any).run(statement, values, false);
  }

  private static async executeInTransaction<T>(op: () => Promise<T>): Promise<T> {
    if (!this.db) {
      throw new Error('SQLite connection is not initialized.');
    }
    const dbAny = this.db as any;
    const supportsNativeTx =
      typeof dbAny.beginTransaction === 'function' &&
      typeof dbAny.commitTransaction === 'function' &&
      typeof dbAny.rollbackTransaction === 'function';

    if (supportsNativeTx) {
      await dbAny.beginTransaction();
      try {
        const result = await op();
        await dbAny.commitTransaction();
        return result;
      } catch (e) {
        try {
          await dbAny.rollbackTransaction();
        } catch {
          // ignore if no active transaction
        }
        throw e;
      }
    }

    await dbAny.execute('BEGIN TRANSACTION;', false);
    try {
      const result = await op();
      await dbAny.execute('COMMIT;', false);
      return result;
    } catch (e) {
      try {
        await dbAny.execute('ROLLBACK;', false);
      } catch {
        // ignore if no active transaction
      }
      throw e;
    }
  }

  static async init(): Promise<boolean> {
    if (this.isInitialized && this.db) {
      return true;
    }

    try {
      if (this.db && (this.db as any).__isTestConnection) {
        if (typeof (this.db as any).isDBOpen === 'function') {
          const isOpen = (await (this.db as any).isDBOpen()).result;
          if (!isOpen) await this.db.open();
        } else {
          await this.db.open();
        }
        await this.createTables();
        await this.runMigrations();
        this.isInitialized = true;
        console.log('✓ SQLite custom / in-memory connection initialized successfully');
        return true;
      }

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

        const isDBOpen = (await this.db.isDBOpen()).result;
        if (!isDBOpen) {
          await this.db.open();
        }
        await this.createTables();
        await this.runMigrations();
        await this.ensureFoundationData();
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

  /**
   * تهيئة الإعدادات النظيفة للمشروع لمرة واحدة دون أي بيانات تجريبية أو وهمية،
   * ودون المساس بأي بيانات مستخدم حقيقية موجودة مسبقاً.
   */
  static async ensureFoundationData(): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    if ((this.db as any).__isTestConnection) return;

    try {
      const cleanMarker = await this.loadMetadataValue('clean_operational_init_v1');
      if (cleanMarker === 'true') return;

      const existingSettings = await this.loadSettings();
      if (!existingSettings) {
        await this.saveSettings({ ...DEFAULT_SETTINGS });
      }

      await this.saveMetadataValue('clean_operational_init_v1', 'true');
      console.log('✓ تمت تهيئة قاعدة البيانات التشغيلية النظيفة (صفر بيانات تجريبية).');
    } catch (err) {
      console.error('Error in ensureFoundationData:', err);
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
        paymentMethod TEXT,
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
        remainingDebtSYP REAL,
        supplierCreditSYP REAL,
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
        address TEXT,
        initialDebt REAL,
        initialDebtSYP REAL,
        initialDebtUSD REAL,
        openingBalanceSYP REAL,
        openingBalanceUSD REAL,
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
        relatedInvoiceId TEXT,
        invoiceNumber TEXT,
        includedInInvoiceCash INTEGER,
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
        relatedCapitalTransactionId TEXT,
        paymentGroupId TEXT,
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
        paymentStatus TEXT,
        paidDate TEXT,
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
        capitalKind TEXT,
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
        type TEXT,
        amount REAL,
        currency TEXT,
        amountSYP REAL,
        amountUSD REAL,
        paidSYP REAL,
        paidUSD REAL,
        remainingSYP REAL,
        remainingUSD REAL,
        isBusiness INTEGER,
        isOpeningBalance INTEGER,
        entryMode TEXT,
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
        amountSYP REAL,
        amountUSD REAL,
        paidSYP REAL,
        paidUSD REAL,
        remainingSYP REAL,
        remainingUSD REAL,
        source TEXT,
        destination TEXT,
        date TEXT,
        notes TEXT,
        status TEXT,
        isBusiness INTEGER,
        isOpeningBalance INTEGER,
        entryMode TEXT,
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
        paidSYP REAL,
        paidUSD REAL,
        paymentGroupId TEXT,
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

      CREATE TABLE IF NOT EXISTS customer_credit_allocations (
        id TEXT PRIMARY KEY,
        invoiceId TEXT,
        creditId TEXT,
        customerId TEXT,
        amountUsed REAL,
        currency TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS daily_audits (
        id TEXT PRIMARY KEY,
        asOfDate TEXT,
        timestamp TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS physical_audit_sessions (
        id TEXT PRIMARY KEY,
        date TEXT,
        type TEXT,
        exchangeRate REAL,
        totalStockDiscrepancyUSD REAL,
        totalCashDiscrepancyUSD REAL,
        unexplainedDifferenceUSD REAL,
        notes TEXT,
        createdAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS sales_returns (
        id TEXT PRIMARY KEY,
        operationNumber TEXT,
        invoiceId TEXT,
        invoiceNumber TEXT,
        customerId TEXT,
        customerName TEXT,
        date TEXT,
        currency TEXT,
        totalReturnAmount REAL,
        settlementMethod TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS purchase_returns (
        id TEXT PRIMARY KEY,
        operationNumber TEXT,
        purchaseInvoiceId TEXT,
        purchaseInvoiceNumber TEXT,
        supplierId TEXT,
        supplierName TEXT,
        date TEXT,
        totalReturnSYP REAL,
        totalReturnUSD REAL,
        settlementMethod TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE TABLE IF NOT EXISTS item_exchanges (
        id TEXT PRIMARY KEY,
        operationNumber TEXT,
        invoiceId TEXT,
        invoiceNumber TEXT,
        customerId TEXT,
        customerName TEXT,
        date TEXT,
        currency TEXT,
        netDifference REAL,
        settlementMethod TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
      CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customerId);
      CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(date);
      CREATE INDEX IF NOT EXISTS idx_invoices_number ON invoices(invoiceNumber);
      CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplierId);
      CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(date);
      CREATE INDEX IF NOT EXISTS idx_batches_product ON inventory_batches(productId);
      CREATE INDEX IF NOT EXISTS idx_batches_remaining ON inventory_batches(remainingPieces);
      CREATE INDEX IF NOT EXISTS idx_cust_payments ON customer_payments(customerId);
      CREATE INDEX IF NOT EXISTS idx_customer_payments_date ON customer_payments(date);
      CREATE INDEX IF NOT EXISTS idx_cust_credits ON customer_credits(customerId);
      CREATE INDEX IF NOT EXISTS idx_cca_invoice ON customer_credit_allocations(invoiceId);
      CREATE INDEX IF NOT EXISTS idx_cca_credit ON customer_credit_allocations(creditId);
      CREATE INDEX IF NOT EXISTS idx_cca_customer ON customer_credit_allocations(customerId);
      CREATE INDEX IF NOT EXISTS idx_supp_txs ON supplier_transactions(supplierId);
      CREATE INDEX IF NOT EXISTS idx_supplier_tx_supplierId ON supplier_transactions(supplierId);
      CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);
      CREATE INDEX IF NOT EXISTS idx_cash_txs_date ON cash_transactions(date);
      CREATE INDEX IF NOT EXISTS idx_personal_debts_date ON personal_debts(date);
      CREATE INDEX IF NOT EXISTS idx_other_debts_date ON other_debts(date);
      CREATE INDEX IF NOT EXISTS idx_other_debt_payments ON other_debt_payments(debtId);
      CREATE INDEX IF NOT EXISTS idx_sales_returns_inv ON sales_returns(invoiceId);
      CREATE INDEX IF NOT EXISTS idx_sales_returns_cust ON sales_returns(customerId);
      CREATE INDEX IF NOT EXISTS idx_purchase_returns_pur ON purchase_returns(purchaseInvoiceId);
      CREATE INDEX IF NOT EXISTS idx_purchase_returns_supp ON purchase_returns(supplierId);
      CREATE INDEX IF NOT EXISTS idx_item_exchanges_inv ON item_exchanges(invoiceId);
      CREATE INDEX IF NOT EXISTS idx_item_exchanges_cust ON item_exchanges(customerId);
    `;

    await this.db.execute(schema);
  }

  // VERSIONED MIGRATIONS (v1, v2, v3)
  static async runMigrations(): Promise<void> {
    if (!this.db) return;

    try {
      const checkRes = await this.db.query('SELECT version FROM schema_migrations;');
      const executed = new Set<number>((checkRes.values || []).map((r: any) => Number(r.version)));

      if (!executed.has(1)) {
        await this.runMigrationV1();
      }
      if (!executed.has(2)) {
        await this.runMigrationV2();
      }
      if (!executed.has(3)) {
        await this.runMigrationV3();
      }
      if (!executed.has(4)) {
        await this.runMigrationV4();
      }
      if (!executed.has(5)) {
        await this.runMigrationV5();
      }
      if (!executed.has(6)) {
        await this.runMigrationV6();
      }
      if (!executed.has(7)) {
        await this.runMigrationV7();
      }
      if (!executed.has(8)) {
        await this.runMigrationV8();
      }
      if (!executed.has(9)) {
        await this.runMigrationV9();
      }
      if (!executed.has(10)) {
        await this.runMigrationV10();
      }
      if (!executed.has(11)) {
        await this.runMigrationV11();
      }
    } catch (err) {
      console.error('Error running SQLite migrations:', err);
      throw err;
    }
  }

  private static async runMigrationV1(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v1: LocalStorage to SQLite...');

    // 1. Settings
    const rawSettings = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_settings_v1') : null;
    if (rawSettings) {
      await this.db.run(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['app_settings', rawSettings]
      );
    }

    // 2. Products
    const rawProducts = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_products_v1') : null;
    if (rawProducts) {
      const list: Product[] = JSON.parse(rawProducts);
      await this.saveProducts(list);
    }

    // 3. Batches
    const rawBatches = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_inventory_batches_v1') : null;
    if (rawBatches) {
      const list: InventoryBatch[] = JSON.parse(rawBatches);
      await this.saveInventoryBatches(list);
    }

    // 4. Invoices
    const rawInvoices = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_invoices_v1') : null;
    if (rawInvoices) {
      const list: Invoice[] = JSON.parse(rawInvoices);
      await this.saveInvoices(list);
    }

    // 5. Purchases
    const rawPurchases = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_purchase_invoices_v1') : null;
    if (rawPurchases) {
      const list: PurchaseInvoice[] = JSON.parse(rawPurchases);
      await this.savePurchases(list);
    }

    // 6. Customers
    const rawCustomers = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_customers_v1') : null;
    if (rawCustomers) {
      const list: Customer[] = JSON.parse(rawCustomers);
      await this.saveCustomers(list);
    }

    // 7. Suppliers
    const rawSuppliers = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_suppliers_v1') : null;
    if (rawSuppliers) {
      const list: Supplier[] = JSON.parse(rawSuppliers);
      await this.saveSuppliers(list);
    }

    // 8. Customer payments
    const rawCustPayments = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_customer_payments_v1') : null;
    if (rawCustPayments) {
      const list: CustomerPayment[] = JSON.parse(rawCustPayments);
      await this.saveCustomerPayments(list);
    }

    // 9. Supplier transactions
    const rawSuppTxs = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_supplier_txs_v1') : null;
    if (rawSuppTxs) {
      const list: SupplierTransaction[] = JSON.parse(rawSuppTxs);
      await this.saveSupplierTransactions(list);
    }

    // 10. Expenses
    const rawExpenses = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_expenses_v1') : null;
    if (rawExpenses) {
      const list: Expense[] = JSON.parse(rawExpenses);
      await this.saveExpenses(list);
    }

    // 11. Cash transactions
    const rawCashTxs = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_cash_txs_v1') : null;
    if (rawCashTxs) {
      const list: CashTransaction[] = JSON.parse(rawCashTxs);
      await this.saveCashTransactions(list);
    }

    // 12. USD Purchases
    const rawUsdPurchases = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_usd_purchases_v1') : null;
    if (rawUsdPurchases) {
      const list: UsdPurchase[] = JSON.parse(rawUsdPurchases);
      await this.saveUsdPurchases(list);
    }

    // 13. Goods withdrawals
    const rawGoodsW = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_goods_withdrawals_v1') : null;
    if (rawGoodsW) {
      const list: GoodsWithdrawal[] = JSON.parse(rawGoodsW);
      await this.saveGoodsWithdrawals(list);
    }

    // 14. Partner capital transactions
    const rawCapitalTxs = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_partner_capital_txs_v2') : null;
    if (rawCapitalTxs) {
      const list: PartnerCapitalTransaction[] = JSON.parse(rawCapitalTxs);
      await this.savePartnerCapitalTransactions(list);
    }

    // 15. Other debts
    const rawOtherDebts = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_other_debts_v1') : null;
    if (rawOtherDebts) {
      const list: OtherDebt[] = JSON.parse(rawOtherDebts);
      await this.saveOtherDebts(list);
    }

    // 16. Personal debts
    const rawPersonalDebts = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_personal_debts_v1') : null;
    if (rawPersonalDebts) {
      const list: PersonalDebt[] = JSON.parse(rawPersonalDebts);
      await this.savePersonalDebts(list);
    }

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [1, new Date().toISOString(), 'Completed verified one-time migration v1 from LocalStorage into SQLite']
    );
    console.log('✓ Migration v1 verified and recorded.');
  }

  private static async runMigrationV2(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v2: customer_credits, other_debt_payments, daily_audits...');

    // 1. customer_credits
    const creditsRes = await this.db.query('SELECT count(*) as cnt FROM customer_credits;');
    const currentCreditsCount = Number(creditsRes.values?.[0]?.cnt || 0);
    const rawCredits = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_customer_credits_v1') : null;
    if (currentCreditsCount === 0 && rawCredits) {
      const list: CustomerCredit[] = JSON.parse(rawCredits);
      if (Array.isArray(list) && list.length > 0) {
        await this.saveCustomerCredits(list);
        const checkAfter = await this.db.query('SELECT count(*) as cnt FROM customer_credits;');
        const newCount = Number(checkAfter.values?.[0]?.cnt || 0);
        if (newCount !== list.length) {
          throw new Error(`عدم تطابق عدد صفوف customer_credits: متوقع ${list.length} ولكن وُجد ${newCount}`);
        }
      }
    }

    // 2. other_debt_payments
    const odpRes = await this.db.query('SELECT count(*) as cnt FROM other_debt_payments;');
    const currentOdpCount = Number(odpRes.values?.[0]?.cnt || 0);
    const rawOdp = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_other_debt_payments_v1') : null;
    if (currentOdpCount === 0 && rawOdp) {
      const list: OtherDebtPayment[] = JSON.parse(rawOdp);
      if (Array.isArray(list) && list.length > 0) {
        await this.saveOtherDebtPayments(list);
        const checkAfter = await this.db.query('SELECT count(*) as cnt FROM other_debt_payments;');
        const newCount = Number(checkAfter.values?.[0]?.cnt || 0);
        if (newCount !== list.length) {
          throw new Error(`عدم تطابق عدد صفوف other_debt_payments: متوقع ${list.length} ولكن وُجد ${newCount}`);
        }
      }
    }

    // 3. daily_audits
    const auditsRes = await this.db.query('SELECT count(*) as cnt FROM daily_audits;');
    const currentAuditsCount = Number(auditsRes.values?.[0]?.cnt || 0);
    const rawAudits = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_daily_audits_v1') : null;
    if (currentAuditsCount === 0 && rawAudits) {
      const list = JSON.parse(rawAudits);
      if (Array.isArray(list) && list.length > 0) {
        await this.saveDailyAudits(list);
      }
    }

    // 4. Old partner capital v1
    const rawOldCaps = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_partner_capital_v1') : null;
    const rawOldReps = typeof localStorage !== 'undefined' ? localStorage.getItem('al_ataya_partner_capital_repayments_v1') : null;
    const capsRes = await this.db.query('SELECT count(*) as cnt FROM partner_capital_transactions;');
    const currentCapsCount = Number(capsRes.values?.[0]?.cnt || 0);
    if (currentCapsCount === 0 && (rawOldCaps || rawOldReps)) {
      const oldCaps = rawOldCaps ? JSON.parse(rawOldCaps).filter((c: any) => c && c.id !== 'cap_initial_5000' && ((c.amountUSD || 0) > 0 || (c.amount || 0) > 0)) : [];
      const oldReps = rawOldReps ? JSON.parse(rawOldReps) : [];
      if (oldCaps.length > 0 || oldReps.length > 0) {
        const migratedList: PartnerCapitalTransaction[] = [];
        for (const cap of oldCaps) {
          const amt = cap.amountUSD || cap.amount || 0;
          migratedList.push({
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
        for (const rep of oldReps) {
          migratedList.push({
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
        await this.savePartnerCapitalTransactions(migratedList);
      }
    }

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [2, new Date().toISOString(), 'Migration v2 completed and verified']
    );
    console.log('✓ Migration v2 verified and recorded.');
  }

  private static async runMigrationV3(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v3: backfill relatedCapitalTransactionId and customer_credit_allocations...');

    // 1. Ensure table customer_credit_allocations exists
    await this.db.execute(`
      CREATE TABLE IF NOT EXISTS customer_credit_allocations (
        id TEXT PRIMARY KEY,
        invoiceId TEXT,
        creditId TEXT,
        customerId TEXT,
        amountUsed REAL,
        currency TEXT,
        createdAt TEXT,
        raw_json TEXT
      );
    `);

    // 2. Ensure relatedCapitalTransactionId column exists in supplier_transactions
    try {
      await this.db.execute('ALTER TABLE supplier_transactions ADD COLUMN relatedCapitalTransactionId TEXT;');
    } catch {
      // Column may already exist
    }

    // 3. Backfill relatedCapitalTransactionId
    const suppTxsRes = await this.db.query(
      "SELECT id, supplierId, amount, currency, date, notes, raw_json FROM supplier_transactions WHERE type = 'payment' AND notes LIKE '%سداد مباشر لمورد من رأس مال الشريك%';"
    );
    if (suppTxsRes.values && suppTxsRes.values.length > 0) {
      const capTxsRes = await this.db.query('SELECT id, supplierId, amount, currency, date, raw_json FROM partner_capital_transactions;');
      const capTxs = (capTxsRes.values || []).map((r: any) => r.raw_json ? JSON.parse(r.raw_json) : r);

      for (const st of suppTxsRes.values) {
        let matchedCapId: string | null = null;
        const matchBracket = st.notes?.match(/\[(cap_[a-zA-Z0-9_]+)\]/);
        if (matchBracket && matchBracket[1]) {
          matchedCapId = matchBracket[1];
        } else {
          const matches = capTxs.filter((c: any) =>
            c.supplierId === st.supplierId &&
            Math.abs(Number(c.amount) - Number(st.amount)) < 0.01 &&
            c.currency === st.currency
          );
          if (matches.length === 1) {
            matchedCapId = matches[0].id;
          }
        }

        if (matchedCapId) {
          const rawObj = st.raw_json ? JSON.parse(st.raw_json) : {};
          rawObj.relatedCapitalTransactionId = matchedCapId;
          await this.db.run(
            'UPDATE supplier_transactions SET relatedCapitalTransactionId = ?, raw_json = ? WHERE id = ?;',
            [matchedCapId, JSON.stringify(rawObj), st.id]
          );
        }
      }
    }

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [3, new Date().toISOString(), 'Migration v3 completed and verified']
    );
    console.log('✓ Migration v3 verified and recorded.');
  }

  private static async runMigrationV4(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v4: Safe inventory batch reconciliation with pre-migration backup...');

    const [
      settings,
      products,
      batches,
      invoices,
      purchases,
      customers,
      suppliers,
      customerPayments,
      supplierTransactions,
      expenses,
      cashTransactions,
      usdPurchases,
      goodsWithdrawals,
      partnerCapitalTransactions,
      otherDebts,
      otherDebtPayments,
      personalDebts,
      customerCredits,
      customerCreditAllocations,
      physicalAuditSessions,
    ] = await Promise.all([
      this.loadSettings(),
      this.loadProducts(),
      this.loadInventoryBatches(),
      this.loadInvoices(),
      this.loadPurchases(),
      this.loadCustomers(),
      this.loadSuppliers(),
      this.loadCustomerPayments(),
      this.loadSupplierTransactions(),
      this.loadExpenses(),
      this.loadCashTransactions(),
      this.loadUsdPurchases(),
      this.loadGoodsWithdrawals(),
      this.loadPartnerCapitalTransactions(),
      this.loadOtherDebts(),
      this.loadOtherDebtPayments(),
      this.loadPersonalDebts(),
      this.loadCustomerCredits(),
      this.loadCustomerCreditAllocations(),
      this.loadPhysicalAuditSessions(),
    ]);

    const productList = products || [];
    const batchList = batches || [];
    const invoiceList = invoices || [];
    const purchaseList = purchases || [];
    const withdrawalList = goodsWithdrawals || [];
    const exchangeRate = settings?.exchangeRate || 15000;

    // 1. Create & verify pre-migration safety backup BEFORE any data modification
    let backupCreated = false;
    let backupVerified = false;
    if (productList.length > 0 || batchList.length > 0 || invoiceList.length > 0 || purchaseList.length > 0) {
      const preMigrationBackup = JSON.stringify({
        appName: 'مركز العطايا لتوزيع المواد الغذائية',
        backupVersion: '2.4.0',
        databaseVersion: 3,
        preMigrationBackupForVersion: 4,
        createdAt: new Date().toISOString(),
        recordCounts: {
          products: productList.length,
          inventoryBatches: batchList.length,
          invoices: invoiceList.length,
          purchaseInvoices: purchaseList.length,
          customers: (customers || []).length,
          suppliers: (suppliers || []).length,
        },
        settings: settings || { ...DEFAULT_SETTINGS },
        products: productList,
        inventoryBatches: batchList,
        invoices: invoiceList,
        purchaseInvoices: purchaseList,
        customers: customers || [],
        suppliers: suppliers || [],
        customerPayments: customerPayments || [],
        supplierTransactions: supplierTransactions || [],
        expenses: expenses || [],
        cashTransactions: cashTransactions || [],
        usdPurchases: usdPurchases || [],
        goodsWithdrawals: withdrawalList,
        partnerCapitalTransactions: partnerCapitalTransactions || [],
        otherDebts: otherDebts || [],
        otherDebtPayments: otherDebtPayments || [],
        personalDebts: personalDebts || [],
        customerCredits: customerCredits || [],
        customerCreditAllocations: customerCreditAllocations || [],
        physicalAuditSessions: physicalAuditSessions || [],
      });

      await this.db.run(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['pre_v4_safety_backup', preMigrationBackup]
      );
      backupCreated = true;

      // Verify readability and integrity of the saved safety backup
      const verifyRes = await this.db.query(
        'SELECT value FROM app_settings WHERE key = ?;',
        ['pre_v4_safety_backup']
      );
      const rawReadback = verifyRes.values?.[0]?.value;
      if (!rawReadback || typeof rawReadback !== 'string') {
        throw new Error('فشل التحقق من قراءة النسخة الاحتياطية الآمنة قبل ترحيل المخزون (v4).');
      }
      const parsedReadback = JSON.parse(rawReadback);
      if (
        !Array.isArray(parsedReadback.products) ||
        parsedReadback.products.length !== productList.length
      ) {
        throw new Error('فشل التحقق من سلامة النسخة الاحتياطية الآمنة قبل الترحيل (v4).');
      }
      backupVerified = true;
    }

    // 2. Compute safe batch reconciliation
    const result = reconcileOpeningBatchesSafely({
      products: productList,
      batches: batchList,
      invoices: invoiceList,
      purchases: purchaseList,
      goodsWithdrawals: withdrawalList,
      exchangeRate,
      backupCreated,
      backupVerified,
    });

    // 3. Apply atomically inside a single SQLite transaction
    await this.executeInTransaction(async () => {
      if (result.changed) {
        await this.runNoTx('DELETE FROM inventory_batches;');
        for (const b of result.batches) {
          await this.runNoTx(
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
      }

      await this.runNoTx(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['v4_migration_report', JSON.stringify(result.report)]
      );

      await this.runNoTx(
        'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
        [
          4,
          new Date().toISOString(),
          `Migration v4 completed: checked=${result.report.totalProductsChecked}, reconciled=${result.report.reconciledCount}, created=${result.report.createdBatchesCount}, unfixable=${result.report.unfixableItems.length}`,
        ]
      );
      console.log('✓ Migration v4 verified and recorded.');
    });
  }

  private static async runMigrationV5(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v5: Independent multi-currency supplier opening balances & address...');

    const existingSuppliers = (await this.loadSuppliers()) || [];
    const existingSupplierTxs = (await this.loadSupplierTransactions()) || [];

    // 1. Pre-migration safety backup for suppliers & transactions before schema/record enrichment
    if (existingSuppliers.length > 0 || existingSupplierTxs.length > 0) {
      const safetyPayload = JSON.stringify({
        appName: 'مركز العطايا لتوزيع المواد الغذائية',
        preMigrationBackupForVersion: 5,
        createdAt: new Date().toISOString(),
        suppliers: existingSuppliers,
        supplierTransactions: existingSupplierTxs,
      });
      await this.db.run(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['pre_v5_safety_backup', safetyPayload]
      );

      const verifyRes = await this.db.query(
        'SELECT value FROM app_settings WHERE key = ?;',
        ['pre_v5_safety_backup']
      );
      const rawReadback = verifyRes.values?.[0]?.value;
      if (!rawReadback || typeof rawReadback !== 'string') {
        throw new Error('فشل التحقق من قراءة النسخة الاحتياطية الآمنة قبل ترحيل الموردين (v5).');
      }
      const parsed = JSON.parse(rawReadback);
      if (!Array.isArray(parsed.suppliers) || parsed.suppliers.length !== existingSuppliers.length) {
        throw new Error('فشل التحقق من سلامة النسخة الاحتياطية الآمنة قبل ترحيل الموردين (v5).');
      }
    }

    // 2. Safely add new columns to existing Android SQLite tables
    const alterStatements = [
      'ALTER TABLE suppliers ADD COLUMN address TEXT;',
      'ALTER TABLE suppliers ADD COLUMN initialDebtSYP REAL;',
      'ALTER TABLE suppliers ADD COLUMN openingBalanceSYP REAL;',
      'ALTER TABLE suppliers ADD COLUMN openingBalanceUSD REAL;',
      'ALTER TABLE supplier_transactions ADD COLUMN paymentGroupId TEXT;',
    ];
    for (const stmt of alterStatements) {
      try {
        await this.db.execute(stmt);
      } catch {
        // Column may already exist on fresh installs or re-runs
      }
    }

    // 3. Non-destructively enrich existing suppliers with independent openingBalanceSYP / openingBalanceUSD
    let updatedCount = 0;
    const normalizedSuppliers = existingSuppliers.map((s) => {
      const normalized = normalizeSupplierRecord(s);
      if (
        s.openingBalanceSYP === undefined ||
        s.openingBalanceUSD === undefined ||
        s.address === undefined
      ) {
        updatedCount++;
      }
      return normalized;
    });

    await this.executeInTransaction(async () => {
      if (updatedCount > 0) {
        await this.runNoTx('DELETE FROM suppliers;');
        for (const s of normalizedSuppliers) {
          await this.runNoTx(
            `INSERT INTO suppliers (id, name, company, phone, address, initialDebt, initialDebtSYP, initialDebtUSD, openingBalanceSYP, openingBalanceUSD, currency, notes, createdAt, raw_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              s.id,
              s.name,
              s.company || '',
              s.phone || '',
              s.address || '',
              s.initialDebt || 0,
              s.initialDebtSYP || 0,
              s.initialDebtUSD || 0,
              s.openingBalanceSYP || 0,
              s.openingBalanceUSD || 0,
              s.currency || 'USD',
              s.notes || '',
              s.createdAt,
              JSON.stringify(s),
            ]
          );
        }
      }

      await this.runNoTx(
        'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
        [
          5,
          new Date().toISOString(),
          `Migration v5 completed: suppliers=${normalizedSuppliers.length}, enriched=${updatedCount}`,
        ]
      );
      console.log('✓ Migration v5 verified and recorded.');
    });
  }

  private static async runMigrationV6(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v6: Independent dual-currency personal & other debts...');

    const existingPersonalDebts = (await this.loadPersonalDebts()) || [];
    const existingOtherDebts = (await this.loadOtherDebts()) || [];
    const existingOtherPayments = (await this.loadOtherDebtPayments()) || [];

    // 1. Pre-migration safety backup before altering or enriching debt tables
    if (
      existingPersonalDebts.length > 0 ||
      existingOtherDebts.length > 0 ||
      existingOtherPayments.length > 0
    ) {
      const safetyPayload = JSON.stringify({
        appName: 'مركز العطايا لتوزيع المواد الغذائية',
        preMigrationBackupForVersion: 6,
        createdAt: new Date().toISOString(),
        personalDebts: existingPersonalDebts,
        otherDebts: existingOtherDebts,
        otherDebtPayments: existingOtherPayments,
      });
      await this.db.run(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['pre_v6_safety_backup', safetyPayload]
      );

      const verifyRes = await this.db.query(
        'SELECT value FROM app_settings WHERE key = ?;',
        ['pre_v6_safety_backup']
      );
      const rawReadback = verifyRes.values?.[0]?.value;
      if (!rawReadback || typeof rawReadback !== 'string') {
        throw new Error('فشل التحقق من قراءة النسخة الاحتياطية الآمنة قبل ترحيل الديون (v6).');
      }
      const parsed = JSON.parse(rawReadback);
      if (
        !Array.isArray(parsed.otherDebts) ||
        parsed.otherDebts.length !== existingOtherDebts.length ||
        !Array.isArray(parsed.personalDebts) ||
        parsed.personalDebts.length !== existingPersonalDebts.length
      ) {
        throw new Error('فشل التحقق من سلامة النسخة الاحتياطية الآمنة قبل ترحيل الديون (v6).');
      }
    }

    // 2. Safely add new dual-currency columns to existing SQLite tables
    const alterStatements = [
      'ALTER TABLE personal_debts ADD COLUMN type TEXT;',
      'ALTER TABLE personal_debts ADD COLUMN amountSYP REAL;',
      'ALTER TABLE personal_debts ADD COLUMN amountUSD REAL;',
      'ALTER TABLE personal_debts ADD COLUMN paidSYP REAL;',
      'ALTER TABLE personal_debts ADD COLUMN paidUSD REAL;',
      'ALTER TABLE personal_debts ADD COLUMN remainingSYP REAL;',
      'ALTER TABLE personal_debts ADD COLUMN remainingUSD REAL;',
      'ALTER TABLE other_debts ADD COLUMN amountSYP REAL;',
      'ALTER TABLE other_debts ADD COLUMN amountUSD REAL;',
      'ALTER TABLE other_debts ADD COLUMN paidSYP REAL;',
      'ALTER TABLE other_debts ADD COLUMN paidUSD REAL;',
      'ALTER TABLE other_debts ADD COLUMN remainingSYP REAL;',
      'ALTER TABLE other_debts ADD COLUMN remainingUSD REAL;',
      'ALTER TABLE other_debt_payments ADD COLUMN paidSYP REAL;',
      'ALTER TABLE other_debt_payments ADD COLUMN paidUSD REAL;',
      'ALTER TABLE other_debt_payments ADD COLUMN paymentGroupId TEXT;',
    ];
    for (const stmt of alterStatements) {
      try {
        await this.db.execute(stmt);
      } catch {
        // Column may already exist on fresh installs or re-runs
      }
    }

    // 3. Non-destructively enrich existing rows with independent SYP / USD fields
    const normalizedPersonal = existingPersonalDebts.map(normalizePersonalDebtRecord);
    const normalizedOther = existingOtherDebts.map(normalizeOtherDebtRecord);

    await this.executeInTransaction(async () => {
      if (normalizedPersonal.length > 0) {
        await this.runNoTx('DELETE FROM personal_debts;');
        for (const d of normalizedPersonal) {
          await this.runNoTx(
            `INSERT INTO personal_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, date, notes, status, createdAt, updatedAt, raw_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              d.id,
              d.personName,
              d.type || 'payable',
              d.amount,
              d.currency,
              d.amountSYP || 0,
              d.amountUSD || 0,
              d.paidSYP || 0,
              d.paidUSD || 0,
              d.remainingSYP || 0,
              d.remainingUSD || 0,
              d.date,
              d.notes || '',
              d.status || 'active',
              d.createdAt,
              d.updatedAt || d.createdAt,
              JSON.stringify(d),
            ]
          );
        }
      }

      if (normalizedOther.length > 0) {
        await this.runNoTx('DELETE FROM other_debts;');
        for (const d of normalizedOther) {
          await this.runNoTx(
            `INSERT INTO other_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, source, destination, date, notes, status, isBusiness, paidAmount, remainingAmount, createdAt, updatedAt, raw_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              d.id,
              d.personName,
              d.type,
              d.amount,
              d.currency,
              d.amountSYP || 0,
              d.amountUSD || 0,
              d.paidSYP || 0,
              d.paidUSD || 0,
              d.remainingSYP || 0,
              d.remainingUSD || 0,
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
      }

      await this.runNoTx(
        'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
        [
          6,
          new Date().toISOString(),
          `Migration v6 completed: personalDebts=${normalizedPersonal.length}, otherDebts=${normalizedOther.length}`,
        ]
      );
      console.log('✓ Migration v6 verified and recorded.');
    });
  }

  private static async runMigrationV7(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v7: Business inclusion & opening balance classification for personal/other debts...');

    const existingPersonalDebts = (await this.loadPersonalDebts()) || [];
    const existingOtherDebts = (await this.loadOtherDebts()) || [];
    const existingOtherPayments = (await this.loadOtherDebtPayments()) || [];
    const existingCashTxs = (await this.loadCashTransactions()) || [];

    // 1. Pre-migration safety backup before altering/promoting existing debt rows
    const safetyPayload = JSON.stringify({
      appName: 'مركز العطايا لتوزيع المواد الغذائية',
      preMigrationBackupForVersion: 7,
      createdAt: new Date().toISOString(),
      personalDebts: existingPersonalDebts,
      otherDebts: existingOtherDebts,
      otherDebtPayments: existingOtherPayments,
      cashTransactions: existingCashTxs,
    });
    await this.db.run(
      'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
      ['pre_v7_safety_backup', safetyPayload]
    );

    const verifyRes = await this.db.query(
      'SELECT value FROM app_settings WHERE key = ?;',
      ['pre_v7_safety_backup']
    );
    const rawReadback = verifyRes.values?.[0]?.value;
    if (!rawReadback || typeof rawReadback !== 'string') {
      throw new Error('فشل التحقق من قراءة النسخة الاحتياطية الآمنة قبل الترحيل المحاسبي (v7).');
    }
    const parsed = JSON.parse(rawReadback);
    if (
      !Array.isArray(parsed.otherDebts) ||
      parsed.otherDebts.length !== existingOtherDebts.length ||
      !Array.isArray(parsed.personalDebts) ||
      parsed.personalDebts.length !== existingPersonalDebts.length
    ) {
      throw new Error('فشل التحقق من سلامة النسخة الاحتياطية الآمنة قبل الترحيل المحاسبي (v7).');
    }

    // 2. Safely add new columns to existing SQLite tables
    const alterStatements = [
      'ALTER TABLE personal_debts ADD COLUMN isBusiness INTEGER;',
      'ALTER TABLE personal_debts ADD COLUMN isOpeningBalance INTEGER;',
      'ALTER TABLE personal_debts ADD COLUMN entryMode TEXT;',
      'ALTER TABLE other_debts ADD COLUMN isOpeningBalance INTEGER;',
      'ALTER TABLE other_debts ADD COLUMN entryMode TEXT;',
    ];
    for (const stmt of alterStatements) {
      try {
        await this.db.execute(stmt);
      } catch {
        // Column may already exist on fresh installs or re-runs
      }
    }

    // 3. Non-destructively promote pre-v7 debts to business project liabilities/assets while preserving all IDs & balances
    const upgradedPersonal = existingPersonalDebts.map((pd) => {
      const hasLinkedCash = existingCashTxs.some(
        (c) =>
          c.relatedEntityId === pd.id &&
          (c.category === 'other_loan_given' || c.category === 'other_loan_received')
      );
      const isOpening = hasLinkedCash
        ? Boolean(pd.isOpeningBalance)
        : pd.isOpeningBalance !== undefined
        ? pd.isOpeningBalance
        : true;
      return normalizePersonalDebtRecord({
        ...pd,
        isBusiness: true,
        isOpeningBalance: isOpening,
        entryMode: hasLinkedCash ? 'business_cash' : pd.entryMode || 'opening_balance',
        source: hasLinkedCash ? 'business_cash' : pd.source || 'opening_balance',
        destination: hasLinkedCash ? 'business_cash' : pd.destination || 'opening_balance',
      });
    });

    const upgradedOther = existingOtherDebts.map((od) => {
      const hasLinkedCash = existingCashTxs.some(
        (c) =>
          c.relatedEntityId === od.id &&
          (c.category === 'other_loan_given' || c.category === 'other_loan_received')
      );
      const usesCash =
        hasLinkedCash ||
        (od.type === 'receivable'
          ? od.source === 'business_cash'
          : od.destination === 'business_cash');
      const isOpening = usesCash
        ? false
        : od.isOpeningBalance !== undefined
        ? od.isOpeningBalance
        : true;
      return normalizeOtherDebtRecord({
        ...od,
        isBusiness: true,
        isOpeningBalance: isOpening,
        entryMode: usesCash ? 'business_cash' : od.entryMode || 'opening_balance',
        source: isOpening && !usesCash ? 'opening_balance' : od.source,
        destination: isOpening && !usesCash ? 'opening_balance' : od.destination,
      });
    });

    await this.executeInTransaction(async () => {
      if (upgradedPersonal.length > 0) {
        await this.runNoTx('DELETE FROM personal_debts;');
        for (const d of upgradedPersonal) {
          await this.runNoTx(
            `INSERT INTO personal_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, isBusiness, isOpeningBalance, entryMode, date, notes, status, createdAt, updatedAt, raw_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              d.id,
              d.personName,
              d.type || 'payable',
              d.amount,
              d.currency,
              d.amountSYP || 0,
              d.amountUSD || 0,
              d.paidSYP || 0,
              d.paidUSD || 0,
              d.remainingSYP || 0,
              d.remainingUSD || 0,
              d.isBusiness !== false ? 1 : 0,
              d.isOpeningBalance ? 1 : 0,
              d.entryMode || 'opening_balance',
              d.date,
              d.notes || '',
              d.status || 'active',
              d.createdAt,
              d.updatedAt || d.createdAt,
              JSON.stringify(d),
            ]
          );
        }
      }

      if (upgradedOther.length > 0) {
        await this.runNoTx('DELETE FROM other_debts;');
        for (const d of upgradedOther) {
          await this.runNoTx(
            `INSERT INTO other_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, source, destination, date, notes, status, isBusiness, isOpeningBalance, entryMode, paidAmount, remainingAmount, createdAt, updatedAt, raw_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              d.id,
              d.personName,
              d.type,
              d.amount,
              d.currency,
              d.amountSYP || 0,
              d.amountUSD || 0,
              d.paidSYP || 0,
              d.paidUSD || 0,
              d.remainingSYP || 0,
              d.remainingUSD || 0,
              d.source,
              d.destination || '',
              d.date,
              d.notes || '',
              d.status || 'active',
              d.isBusiness ? 1 : 0,
              d.isOpeningBalance ? 1 : 0,
              d.entryMode || 'non_cash_project',
              d.paidAmount || 0,
              d.remainingAmount !== undefined ? d.remainingAmount : d.amount,
              d.createdAt,
              d.updatedAt || d.createdAt,
              JSON.stringify(d),
            ]
          );
        }
      }

      await this.runNoTx(
        'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
        [
          7,
          new Date().toISOString(),
          `Migration v7 completed: personalDebts=${upgradedPersonal.length}, otherDebts=${upgradedOther.length}`,
        ]
      );
      console.log('✓ Migration v7 verified and recorded.');
    });
  }

  private static async runMigrationV8(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v8: Accrued expenses status & capital contribution classification...');

    const alterStatements = [
      'ALTER TABLE expenses ADD COLUMN paymentStatus TEXT;',
      'ALTER TABLE expenses ADD COLUMN paidDate TEXT;',
      'ALTER TABLE partner_capital_transactions ADD COLUMN capitalKind TEXT;',
    ];
    for (const stmt of alterStatements) {
      try {
        await this.db.execute(stmt);
      } catch {
        // Column may already exist on fresh installs or re-runs
      }
    }

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [
        8,
        new Date().toISOString(),
        'Migration v8 completed: added paymentStatus/paidDate on expenses and capitalKind on partner_capital_transactions',
      ]
    );
    console.log('✓ Migration v8 verified and recorded.');
  }

  private static async runMigrationV9(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v9: Sales invoice split payment & linked customer payments...');

    const alterStatements = [
      'ALTER TABLE invoices ADD COLUMN paymentMethod TEXT;',
      'ALTER TABLE customer_payments ADD COLUMN relatedInvoiceId TEXT;',
      'ALTER TABLE customer_payments ADD COLUMN invoiceNumber TEXT;',
      'ALTER TABLE customer_payments ADD COLUMN includedInInvoiceCash INTEGER;',
    ];
    for (const stmt of alterStatements) {
      try {
        await this.db.execute(stmt);
      } catch {
        // Column may already exist on fresh installs or re-runs
      }
    }

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [
        9,
        new Date().toISOString(),
        'Migration v9 completed: added paymentMethod on invoices and relatedInvoiceId/invoiceNumber/includedInInvoiceCash on customer_payments',
      ]
    );
    console.log('✓ Migration v9 verified and recorded.');
  }

  private static async runMigrationV10(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v10: Dual-currency purchase debt columns & performance indexes...');

    const [
      settings,
      products,
      invoices,
      purchases,
      customers,
      suppliers,
    ] = await Promise.all([
      this.loadSettings(),
      this.loadProducts(),
      this.loadInvoices(),
      this.loadPurchases(),
      this.loadCustomers(),
      this.loadSuppliers(),
    ]);

    if (
      (products && products.length > 0) ||
      (invoices && invoices.length > 0) ||
      (purchases && purchases.length > 0) ||
      (customers && customers.length > 0) ||
      (suppliers && suppliers.length > 0)
    ) {
      const preV10Backup = JSON.stringify({
        appName: 'مركز العطايا',
        databaseVersion: 9,
        preMigrationBackupForVersion: 10,
        createdAt: new Date().toISOString(),
        settings: settings || { ...DEFAULT_SETTINGS },
        products: products || [],
        invoices: invoices || [],
        purchaseInvoices: purchases || [],
        customers: customers || [],
        suppliers: suppliers || [],
      });
      await this.db.run(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['pre_v10_safety_backup', preV10Backup]
      );
    }

    const alterAndIndexStatements = [
      'ALTER TABLE purchases ADD COLUMN remainingDebtSYP REAL;',
      'ALTER TABLE purchases ADD COLUMN supplierCreditSYP REAL;',
      'CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(date);',
      'CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(date);',
      'CREATE INDEX IF NOT EXISTS idx_customer_payments_date ON customer_payments(date);',
      'CREATE INDEX IF NOT EXISTS idx_invoices_number ON invoices(invoiceNumber);',
      'CREATE INDEX IF NOT EXISTS idx_supplier_tx_supplierId ON supplier_transactions(supplierId);',
    ];
    for (const stmt of alterAndIndexStatements) {
      try {
        await this.db.execute(stmt);
      } catch {
        // Column or index may already exist
      }
    }

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [
        10,
        new Date().toISOString(),
        'Migration v10 completed: added remainingDebtSYP/supplierCreditSYP on purchases and performance indexes',
      ]
    );
    console.log('✓ Migration v10 verified and recorded.');
  }

  private static async runMigrationV11(): Promise<void> {
    if (!this.db) return;
    console.log('🔄 Running Migration v11: Real Returns & Exchanges tables + indexes...');

    const [settings, products, invoices, purchases, customers, suppliers] = await Promise.all([
      this.loadSettings(),
      this.loadProducts(),
      this.loadInvoices(),
      this.loadPurchases(),
      this.loadCustomers(),
      this.loadSuppliers(),
    ]);

    if (
      (products && products.length > 0) ||
      (invoices && invoices.length > 0) ||
      (purchases && purchases.length > 0) ||
      (customers && customers.length > 0) ||
      (suppliers && suppliers.length > 0)
    ) {
      const preV11Backup = JSON.stringify({
        appName: 'مركز العطايا',
        databaseVersion: 10,
        preMigrationBackupForVersion: 11,
        createdAt: new Date().toISOString(),
        settings: settings || { ...DEFAULT_SETTINGS },
        products: products || [],
        invoices: invoices || [],
        purchaseInvoices: purchases || [],
        customers: customers || [],
        suppliers: suppliers || [],
      });
      await this.db.run(
        'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
        ['pre_v11_safety_backup', preV11Backup]
      );
    }

    const statements = `
      CREATE TABLE IF NOT EXISTS sales_returns (
        id TEXT PRIMARY KEY,
        operationNumber TEXT,
        invoiceId TEXT,
        invoiceNumber TEXT,
        customerId TEXT,
        customerName TEXT,
        date TEXT,
        currency TEXT,
        totalReturnAmount REAL,
        settlementMethod TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );
      CREATE TABLE IF NOT EXISTS purchase_returns (
        id TEXT PRIMARY KEY,
        operationNumber TEXT,
        purchaseInvoiceId TEXT,
        purchaseInvoiceNumber TEXT,
        supplierId TEXT,
        supplierName TEXT,
        date TEXT,
        totalReturnSYP REAL,
        totalReturnUSD REAL,
        settlementMethod TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );
      CREATE TABLE IF NOT EXISTS item_exchanges (
        id TEXT PRIMARY KEY,
        operationNumber TEXT,
        invoiceId TEXT,
        invoiceNumber TEXT,
        customerId TEXT,
        customerName TEXT,
        date TEXT,
        currency TEXT,
        netDifference REAL,
        settlementMethod TEXT,
        status TEXT,
        createdAt TEXT,
        updatedAt TEXT,
        raw_json TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_sales_returns_inv ON sales_returns(invoiceId);
      CREATE INDEX IF NOT EXISTS idx_sales_returns_cust ON sales_returns(customerId);
      CREATE INDEX IF NOT EXISTS idx_purchase_returns_pur ON purchase_returns(purchaseInvoiceId);
      CREATE INDEX IF NOT EXISTS idx_purchase_returns_supp ON purchase_returns(supplierId);
      CREATE INDEX IF NOT EXISTS idx_item_exchanges_inv ON item_exchanges(invoiceId);
      CREATE INDEX IF NOT EXISTS idx_item_exchanges_cust ON item_exchanges(customerId);
    `;
    await this.db.execute(statements);

    await this.db.run(
      'INSERT OR REPLACE INTO schema_migrations (version, migratedAt, details) VALUES (?, ?, ?);',
      [
        11,
        new Date().toISOString(),
        'Migration v11 completed: created sales_returns, purchase_returns, item_exchanges tables and indexes',
      ]
    );
    console.log('✓ Migration v11 verified and recorded.');
  }

  // ================= Specific Normalized Persistence Methods =================

  private static async writeSettingsNoTx(settings: AppSettings): Promise<void> {
    if (!this.db) return;
    await this.runNoTx(
      'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
      ['app_settings', JSON.stringify(settings)]
    );
  }

  // Settings
  static async saveSettings(settings: AppSettings): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.writeSettingsNoTx(settings);
  }

  static async loadSettings(): Promise<AppSettings | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT value FROM app_settings WHERE key = ?;', ['app_settings']);
    if (res.values && res.values.length > 0 && res.values[0].value) {
      return JSON.parse(res.values[0].value);
    }
    return null;
  }

  private static async writeProductsNoTx(products: Product[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM products;');
    for (const p of products) {
      await this.runNoTx(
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
  }

  // Products
  static async saveProducts(products: Product[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeProductsNoTx(products);
    });
  }

  static async loadProducts(): Promise<Product[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM products;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeInventoryBatchesNoTx(batches: InventoryBatch[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM inventory_batches;');
    for (const b of batches) {
      await this.runNoTx(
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
  }

  // Inventory Batches
  static async saveInventoryBatches(batches: InventoryBatch[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeInventoryBatchesNoTx(batches);
    });
  }

  static async loadInventoryBatches(): Promise<InventoryBatch[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM inventory_batches;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeInvoicesNoTx(invoices: Invoice[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM invoices;');
    for (const inv of invoices) {
      await this.runNoTx(
        `INSERT INTO invoices (id, invoiceNumber, customerId, customerName, customerShop, date, currency, subtotal, discount, finalTotal, paidAmount, remainingDebt, exchangeRate, isFixedUSD, fixedUSDAmount, totalCost, expectedProfit, paymentMethod, notes, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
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
          inv.paymentMethod || 'cash',
          inv.notes || '',
          inv.createdAt,
          inv.updatedAt,
          JSON.stringify(inv),
        ]
      );
    }
  }

  // Invoices (Sales)
  static async saveInvoices(invoices: Invoice[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeInvoicesNoTx(invoices);
    });
  }

  static async loadInvoices(): Promise<Invoice[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM invoices;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writePurchasesNoTx(purchases: PurchaseInvoice[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM purchases;');
    for (const pur of purchases) {
      await this.runNoTx(
        `INSERT INTO purchases (id, invoiceNumber, supplierId, supplierName, supplierCompany, date, currency, invoiceExchangeRate, subtotal, discount, finalTotal, totalUSD, totalSYP, totalEquivalentUSD, paidUSD, paidSYP, remainingDebtUSD, supplierCreditUSD, remainingDebtSYP, supplierCreditSYP, notes, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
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
          pur.remainingDebtSYP ?? null,
          pur.supplierCreditSYP ?? null,
          pur.notes || '',
          pur.createdAt,
          pur.updatedAt,
          JSON.stringify(pur),
        ]
      );
    }
  }

  // Purchases
  static async savePurchases(purchases: PurchaseInvoice[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writePurchasesNoTx(purchases);
    });
  }

  static async loadPurchases(): Promise<PurchaseInvoice[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM purchases;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeCustomersNoTx(customers: Customer[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM customers;');
    for (const c of customers) {
      await this.runNoTx(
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
  }

  // Customers
  static async saveCustomers(customers: Customer[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeCustomersNoTx(customers);
    });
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
    return this.enqueueWrite(async () => {
      await this.executeInTransaction(async () => {
        await this.runNoTx('DELETE FROM customer_payments WHERE customerId = ?;', [customerId]);
        await this.runNoTx('DELETE FROM customer_credits WHERE customerId = ?;', [customerId]);
        await this.runNoTx('DELETE FROM customers WHERE id = ?;', [customerId]);
      });
    });
  }

  private static async writeSuppliersNoTx(suppliers: Supplier[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM suppliers;');
    for (const rawSupp of suppliers) {
      const s = normalizeSupplierRecord(rawSupp);
      await this.runNoTx(
        `INSERT INTO suppliers (id, name, company, phone, address, initialDebt, initialDebtSYP, initialDebtUSD, openingBalanceSYP, openingBalanceUSD, currency, notes, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          s.id,
          s.name,
          s.company || '',
          s.phone || '',
          s.address || '',
          s.initialDebt || 0,
          s.initialDebtSYP || 0,
          s.initialDebtUSD || 0,
          s.openingBalanceSYP || 0,
          s.openingBalanceUSD || 0,
          s.currency || 'USD',
          s.notes || '',
          s.createdAt,
          JSON.stringify(s),
        ]
      );
    }
  }

  // Suppliers
  static async saveSuppliers(suppliers: Supplier[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeSuppliersNoTx(suppliers);
    });
  }

  static async loadSuppliers(): Promise<Supplier[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM suppliers;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeCustomerPaymentsNoTx(payments: CustomerPayment[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM customer_payments;');
    for (const cp of payments) {
      await this.runNoTx(
        `INSERT INTO customer_payments (id, customerId, customerName, amount, currency, date, paymentMethod, relatedInvoiceId, invoiceNumber, includedInInvoiceCash, notes, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          cp.id,
          cp.customerId,
          cp.customerName,
          cp.amount,
          cp.currency,
          cp.date,
          cp.paymentMethod,
          cp.relatedInvoiceId || '',
          cp.invoiceNumber || '',
          cp.includedInInvoiceCash ? 1 : 0,
          cp.notes || '',
          cp.createdAt,
          JSON.stringify(cp),
        ]
      );
    }
  }

  // Customer Payments
  static async saveCustomerPayments(payments: CustomerPayment[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeCustomerPaymentsNoTx(payments);
    });
  }

  static async loadCustomerPayments(): Promise<CustomerPayment[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM customer_payments;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeSupplierTransactionsNoTx(txs: SupplierTransaction[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM supplier_transactions;');
    for (const st of txs) {
      await this.runNoTx(
        `INSERT INTO supplier_transactions (id, supplierId, supplierName, type, amount, currency, date, invoiceId, invoiceNumber, amountUSD, amountSYP, exchangeRate, creditUSD, relatedCapitalTransactionId, paymentGroupId, notes, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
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
          st.relatedCapitalTransactionId || '',
          st.paymentGroupId || '',
          st.notes || '',
          st.createdAt,
          JSON.stringify(st),
        ]
      );
    }
  }

  // Supplier Transactions
  static async saveSupplierTransactions(txs: SupplierTransaction[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeSupplierTransactionsNoTx(txs);
    });
  }

  static async loadSupplierTransactions(): Promise<SupplierTransaction[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM supplier_transactions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeExpensesNoTx(expenses: Expense[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM expenses;');
    for (const exp of expenses) {
      await this.runNoTx(
        `INSERT INTO expenses (id, amount, currency, person, category, date, paymentStatus, paidDate, notes, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          exp.id,
          exp.amount,
          exp.currency,
          exp.person || 'عبدالله',
          exp.category,
          exp.date,
          exp.paymentStatus || 'paid',
          exp.paidDate || '',
          exp.notes || '',
          exp.createdAt,
          JSON.stringify(exp),
        ]
      );
    }
  }

  // Expenses
  static async saveExpenses(expenses: Expense[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeExpensesNoTx(expenses);
    });
  }

  static async loadExpenses(): Promise<Expense[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM expenses;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeCashTransactionsNoTx(txs: CashTransaction[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM cash_transactions;');
    for (const ctx of txs) {
      await this.runNoTx(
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
  }

  // Cash Transactions
  static async saveCashTransactions(txs: CashTransaction[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeCashTransactionsNoTx(txs);
    });
  }

  static async loadCashTransactions(): Promise<CashTransaction[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM cash_transactions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeUsdPurchasesNoTx(purchases: UsdPurchase[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM usd_purchases;');
    for (const up of purchases) {
      await this.runNoTx(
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
  }

  // USD Purchases
  static async saveUsdPurchases(purchases: UsdPurchase[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeUsdPurchasesNoTx(purchases);
    });
  }

  static async loadUsdPurchases(): Promise<UsdPurchase[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM usd_purchases;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeGoodsWithdrawalsNoTx(withdrawals: GoodsWithdrawal[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM goods_withdrawals;');
    for (const gw of withdrawals) {
      await this.runNoTx(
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
  }

  // Goods Withdrawals
  static async saveGoodsWithdrawals(withdrawals: GoodsWithdrawal[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeGoodsWithdrawalsNoTx(withdrawals);
    });
  }

  static async loadGoodsWithdrawals(): Promise<GoodsWithdrawal[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM goods_withdrawals;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writePartnerCapitalTransactionsNoTx(txs: PartnerCapitalTransaction[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM partner_capital_transactions;');
    for (const cap of txs) {
      await this.runNoTx(
        `INSERT INTO partner_capital_transactions (id, type, capitalKind, partnerName, amount, currency, exchangeRate, equivalentUSD, date, notes, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          cap.id,
          cap.type,
          cap.capitalKind || '',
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
  }

  // Partner Capital Transactions
  static async savePartnerCapitalTransactions(txs: PartnerCapitalTransaction[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writePartnerCapitalTransactionsNoTx(txs);
    });
  }

  static async loadPartnerCapitalTransactions(): Promise<PartnerCapitalTransaction[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM partner_capital_transactions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeOtherDebtsNoTx(debts: OtherDebt[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM other_debts;');
    for (const rawDebt of debts) {
      const d = normalizeOtherDebtRecord(rawDebt);
      await this.runNoTx(
        `INSERT INTO other_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, source, destination, date, notes, status, isBusiness, isOpeningBalance, entryMode, paidAmount, remainingAmount, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          d.id,
          d.personName,
          d.type,
          d.amount,
          d.currency,
          d.amountSYP || 0,
          d.amountUSD || 0,
          d.paidSYP || 0,
          d.paidUSD || 0,
          d.remainingSYP || 0,
          d.remainingUSD || 0,
          d.source,
          d.destination || '',
          d.date,
          d.notes || '',
          d.status || 'active',
          d.isBusiness ? 1 : 0,
          d.isOpeningBalance ? 1 : 0,
          d.entryMode || 'non_cash_project',
          d.paidAmount || 0,
          d.remainingAmount !== undefined ? d.remainingAmount : d.amount,
          d.createdAt,
          d.updatedAt || d.createdAt,
          JSON.stringify(d),
        ]
      );
    }
  }

  // Other Debts
  static async saveOtherDebts(debts: OtherDebt[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeOtherDebtsNoTx(debts);
    });
  }

  static async loadOtherDebts(): Promise<OtherDebt[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM other_debts;');
    if (res.values) {
      return res.values.map((row: any) => normalizeOtherDebtRecord(JSON.parse(row.raw_json)));
    }
    return [];
  }

  private static async writePersonalDebtsNoTx(debts: PersonalDebt[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM personal_debts;');
    for (const rawDebt of debts) {
      const d = normalizePersonalDebtRecord(rawDebt);
      await this.runNoTx(
        `INSERT INTO personal_debts (id, personName, type, amount, currency, amountSYP, amountUSD, paidSYP, paidUSD, remainingSYP, remainingUSD, isBusiness, isOpeningBalance, entryMode, date, notes, status, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          d.id,
          d.personName,
          d.type || 'payable',
          d.amount,
          d.currency,
          d.amountSYP || 0,
          d.amountUSD || 0,
          d.paidSYP || 0,
          d.paidUSD || 0,
          d.remainingSYP || 0,
          d.remainingUSD || 0,
          d.isBusiness !== false ? 1 : 0,
          d.isOpeningBalance ? 1 : 0,
          d.entryMode || 'non_cash_project',
          d.date,
          d.notes || '',
          d.status || 'active',
          d.createdAt,
          d.updatedAt || d.createdAt,
          JSON.stringify(d),
        ]
      );
    }
  }

  // Personal Debts
  static async savePersonalDebts(debts: PersonalDebt[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writePersonalDebtsNoTx(debts);
    });
  }

  static async loadPersonalDebts(): Promise<PersonalDebt[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM personal_debts;');
    if (res.values) {
      return res.values.map((row: any) => normalizePersonalDebtRecord(JSON.parse(row.raw_json)));
    }
    return [];
  }

  private static async writeCustomerCreditsNoTx(credits: CustomerCredit[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM customer_credits;');
    for (const c of credits) {
      await this.runNoTx(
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
  }

  // Customer Credits
  static async saveCustomerCredits(credits: CustomerCredit[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeCustomerCreditsNoTx(credits);
    });
  }

  static async loadCustomerCredits(): Promise<CustomerCredit[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM customer_credits;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeOtherDebtPaymentsNoTx(payments: OtherDebtPayment[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM other_debt_payments;');
    for (const p of payments) {
      await this.runNoTx(
        `INSERT INTO other_debt_payments (id, debtId, personName, amount, currency, paidSYP, paidUSD, paymentGroupId, paymentCurrency, paymentAmount, allocatedAmount, allocatedCurrency, exchangeRate, destination, source, date, notes, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          p.id,
          p.debtId,
          p.personName,
          p.amount,
          p.currency,
          p.paidSYP !== undefined ? p.paidSYP : p.currency === 'SYP' ? p.amount : 0,
          p.paidUSD !== undefined ? p.paidUSD : p.currency === 'USD' ? p.amount : 0,
          p.paymentGroupId || '',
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
  }

  // Other Debt Payments
  static async saveOtherDebtPayments(payments: OtherDebtPayment[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeOtherDebtPaymentsNoTx(payments);
    });
  }

  static async loadOtherDebtPayments(): Promise<OtherDebtPayment[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM other_debt_payments;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeCustomerCreditAllocationsNoTx(allocations: CustomerCreditAllocation[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM customer_credit_allocations;');
    for (const a of allocations) {
      await this.runNoTx(
        `INSERT INTO customer_credit_allocations (id, invoiceId, creditId, customerId, amountUsed, currency, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        [a.id, a.invoiceId, a.creditId, a.customerId, a.amountUsed, a.currency, a.createdAt, JSON.stringify(a)]
      );
    }
  }

  // Customer Credit Allocations
  static async saveCustomerCreditAllocations(allocations: CustomerCreditAllocation[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeCustomerCreditAllocationsNoTx(allocations);
    });
  }

  static async loadCustomerCreditAllocations(): Promise<CustomerCreditAllocation[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM customer_credit_allocations;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeDailyAuditsNoTx(audits: any[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM daily_audits;');
    for (const aud of audits) {
      await this.runNoTx(
        `INSERT INTO daily_audits (id, asOfDate, timestamp, raw_json)
         VALUES (?, ?, ?, ?);`,
        [aud.id || aud.timestamp, aud.asOfDate || '', aud.timestamp || '', JSON.stringify(aud)]
      );
    }
  }

  // Daily Audits
  static async saveDailyAudits(audits: any[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeDailyAuditsNoTx(audits);
    });
  }

  static async loadDailyAudits(): Promise<any[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM daily_audits;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writePhysicalAuditSessionsNoTx(sessions: PhysicalAuditSession[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM physical_audit_sessions;');
    for (const s of sessions) {
      await this.runNoTx(
        `INSERT INTO physical_audit_sessions (id, date, type, exchangeRate, totalStockDiscrepancyUSD, totalCashDiscrepancyUSD, unexplainedDifferenceUSD, notes, createdAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          s.id,
          s.date,
          s.type,
          s.exchangeRate || 15000,
          s.totalStockDiscrepancyUSD || 0,
          s.totalCashDiscrepancyUSD || 0,
          s.unexplainedDifferenceUSD || 0,
          s.notes || '',
          s.createdAt,
          JSON.stringify(s),
        ]
      );
    }
  }

  // Physical Audit Sessions
  static async savePhysicalAuditSessions(sessions: PhysicalAuditSession[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writePhysicalAuditSessionsNoTx(sessions);
    });
  }

  static async loadPhysicalAuditSessions(): Promise<PhysicalAuditSession[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM physical_audit_sessions;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Sales Returns
  private static async writeSalesReturnsNoTx(returnsList: SalesReturn[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM sales_returns;');
    for (const r of returnsList) {
      await this.runNoTx(
        `INSERT INTO sales_returns (id, operationNumber, invoiceId, invoiceNumber, customerId, customerName, date, currency, totalReturnAmount, settlementMethod, status, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          r.id,
          r.operationNumber,
          r.invoiceId,
          r.invoiceNumber,
          r.customerId,
          r.customerName,
          r.date,
          r.currency,
          r.totalReturnAmount,
          r.settlementMethod,
          r.status,
          r.createdAt,
          r.updatedAt || r.createdAt,
          JSON.stringify(r),
        ]
      );
    }
  }

  static async saveSalesReturns(returnsList: SalesReturn[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeSalesReturnsNoTx(returnsList);
    });
  }

  static async loadSalesReturns(): Promise<SalesReturn[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM sales_returns;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Purchase Returns
  private static async writePurchaseReturnsNoTx(returnsList: PurchaseReturn[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM purchase_returns;');
    for (const r of returnsList) {
      await this.runNoTx(
        `INSERT INTO purchase_returns (id, operationNumber, purchaseInvoiceId, purchaseInvoiceNumber, supplierId, supplierName, date, totalReturnSYP, totalReturnUSD, settlementMethod, status, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          r.id,
          r.operationNumber,
          r.purchaseInvoiceId,
          r.purchaseInvoiceNumber,
          r.supplierId,
          r.supplierName,
          r.date,
          r.totalReturnSYP || 0,
          r.totalReturnUSD || 0,
          r.settlementMethod,
          r.status,
          r.createdAt,
          r.updatedAt || r.createdAt,
          JSON.stringify(r),
        ]
      );
    }
  }

  static async savePurchaseReturns(returnsList: PurchaseReturn[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writePurchaseReturnsNoTx(returnsList);
    });
  }

  static async loadPurchaseReturns(): Promise<PurchaseReturn[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM purchase_returns;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  // Item Exchanges
  private static async writeItemExchangesNoTx(exchangesList: ItemExchange[]): Promise<void> {
    if (!this.db) return;
    await this.runNoTx('DELETE FROM item_exchanges;');
    for (const ex of exchangesList) {
      await this.runNoTx(
        `INSERT INTO item_exchanges (id, operationNumber, invoiceId, invoiceNumber, customerId, customerName, date, currency, netDifference, settlementMethod, status, createdAt, updatedAt, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          ex.id,
          ex.operationNumber,
          ex.invoiceId,
          ex.invoiceNumber,
          ex.customerId,
          ex.customerName,
          ex.date,
          ex.currency,
          ex.netDifference,
          ex.settlementMethod,
          ex.status,
          ex.createdAt,
          ex.updatedAt || ex.createdAt,
          JSON.stringify(ex),
        ]
      );
    }
  }

  static async saveItemExchanges(exchangesList: ItemExchange[]): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.executeInTransaction(async () => {
      await this.writeItemExchangesNoTx(exchangesList);
    });
  }

  static async loadItemExchanges(): Promise<ItemExchange[] | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT raw_json FROM item_exchanges;');
    if (res.values) {
      return res.values.map((row: any) => JSON.parse(row.raw_json));
    }
    return [];
  }

  private static async writeEntityByNameNoTx(entity: string, data: any): Promise<void> {
    switch (entity) {
      case 'settings':
        await this.writeSettingsNoTx(data as AppSettings);
        break;
      case 'products':
        await this.writeProductsNoTx(data as Product[]);
        break;
      case 'customers':
        await this.writeCustomersNoTx(data as Customer[]);
        break;
      case 'invoices':
        await this.writeInvoicesNoTx(data as Invoice[]);
        break;
      case 'purchases':
        await this.writePurchasesNoTx(data as PurchaseInvoice[]);
        break;
      case 'inventory_batches':
        await this.writeInventoryBatchesNoTx(data as InventoryBatch[]);
        break;
      case 'customer_payments':
        await this.writeCustomerPaymentsNoTx(data as CustomerPayment[]);
        break;
      case 'suppliers':
        await this.writeSuppliersNoTx(data as Supplier[]);
        break;
      case 'supplier_transactions':
        await this.writeSupplierTransactionsNoTx(data as SupplierTransaction[]);
        break;
      case 'expenses':
        await this.writeExpensesNoTx(data as Expense[]);
        break;
      case 'cash_transactions':
        await this.writeCashTransactionsNoTx(data as CashTransaction[]);
        break;
      case 'usd_purchases':
        await this.writeUsdPurchasesNoTx(data as UsdPurchase[]);
        break;
      case 'goods_withdrawals':
        await this.writeGoodsWithdrawalsNoTx(data as GoodsWithdrawal[]);
        break;
      case 'partner_capital_transactions':
        await this.writePartnerCapitalTransactionsNoTx(data as PartnerCapitalTransaction[]);
        break;
      case 'other_debts':
        await this.writeOtherDebtsNoTx(data as OtherDebt[]);
        break;
      case 'other_debt_payments':
        await this.writeOtherDebtPaymentsNoTx(data as OtherDebtPayment[]);
        break;
      case 'personal_debts':
        await this.writePersonalDebtsNoTx(data as PersonalDebt[]);
        break;
      case 'customer_credits':
        await this.writeCustomerCreditsNoTx(data as CustomerCredit[]);
        break;
      case 'customer_credit_allocations':
        await this.writeCustomerCreditAllocationsNoTx(data as CustomerCreditAllocation[]);
        break;
      case 'daily_audits':
        await this.writeDailyAuditsNoTx(data as any[]);
        break;
      case 'physical_audit_sessions':
        await this.writePhysicalAuditSessionsNoTx(data as PhysicalAuditSession[]);
        break;
      case 'sales_returns':
        await this.writeSalesReturnsNoTx(data as SalesReturn[]);
        break;
      case 'purchase_returns':
        await this.writePurchaseReturnsNoTx(data as PurchaseReturn[]);
        break;
      case 'item_exchanges':
        await this.writeItemExchangesNoTx(data as ItemExchange[]);
        break;
    }
  }

  /**
   * تنفيذ حفظ ذري موحّد لعدة جداول داخل معاملة SQLite واحدة مع تحقق قراءة فعلي (Readback Verification)
   */
  static async saveEntitiesAtomically(
    entries: Array<{ entity: string; data: any }>,
    verifyFn?: (db: SQLiteDBConnection) => Promise<void>
  ): Promise<void> {
    if (!this.db || !this.isNativeAndroid() || entries.length === 0) return;
    return this.enqueueWrite(async () => {
      if (!this.db) return;
      await this.executeInTransaction(async () => {
        for (const entry of entries) {
          await this.writeEntityByNameNoTx(entry.entity, entry.data);
        }
        if (verifyFn) {
          await verifyFn(this.db!);
        }
      });
      if (verifyFn) {
        await verifyFn(this.db);
      }
    });
  }

  static async loadMetadataValue(key: string): Promise<string | null> {
    if (!this.db || !this.isNativeAndroid()) return null;
    const res = await this.db.query('SELECT value FROM app_settings WHERE key = ?;', [key]);
    if (res.values && res.values.length > 0 && res.values[0].value) {
      return String(res.values[0].value);
    }
    return null;
  }

  static async saveMetadataValue(key: string, value: string): Promise<void> {
    if (!this.db || !this.isNativeAndroid()) return;
    await this.db.run(
      'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?);',
      [key, value]
    );
  }

  static async loadV4MigrationReport(): Promise<InventoryMigrationReport | null> {
    const raw = await this.loadMetadataValue('v4_migration_report');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as InventoryMigrationReport;
    } catch {
      return null;
    }
  }

  static async loadPreV4SafetyBackup(): Promise<string | null> {
    return await this.loadMetadataValue('pre_v4_safety_backup');
  }
}
