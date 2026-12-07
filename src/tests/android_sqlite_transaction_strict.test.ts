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

/**
 * محاكاة صارمة لسلوك Android SQLite في @capacitor-community/sqlite (Database.java):
 * 1. execute(sql, transaction = true) يبدأ معاملة أصلية تلقائياً إذا لم يُمرر false.
 *    وإذا نُفّذت COMMIT/ROLLBACK داخل execute(..., true) يُلغى الوضع النشط في SQLite
 *    فيرمي commitTransaction() استثناء:
 *    "Execute: Cannot perform this operation because there is no current transaction."
 * 2. run(sql, values, transaction = true) يبدأ معاملة أصلية تلقائياً إذا لم يُمرر false.
 *    وإذا كانت هناك معاملة نشطة مسبقاً (inTx = true) يرمي:
 *    "Run: Failed in beginTransactionAlready in transaction"
 * 3. beginTransaction / commitTransaction / rollbackTransaction تدير حالة المعاملة الأصلية بدقة.
 */
async function createStrictAndroidSqliteAdapter() {
  const initSqlJs = (await import('sql.js')).default;
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  let inTx = false;

  const beginNativeTx = (prefix: string) => {
    if (inTx) {
      throw new Error(`${prefix}: Failed in beginTransactionAlready in transaction`);
    }
    db.exec('BEGIN TRANSACTION;');
    inTx = true;
  };

  const commitNativeTx = (prefix: string) => {
    if (!inTx) {
      throw new Error(`${prefix}: Cannot perform this operation because there is no current transaction.`);
    }
    try {
      db.exec('COMMIT;');
    } finally {
      inTx = false;
    }
  };

  return {
    __isTestConnection: true,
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
      beginNativeTx('BeginTransaction');
      return { changes: { changes: 0 } };
    },
    async commitTransaction(): Promise<{ changes: { changes: number } }> {
      commitNativeTx('CommitTransaction');
      return { changes: { changes: 0 } };
    },
    async rollbackTransaction(): Promise<{ changes: { changes: number } }> {
      if (!inTx) {
        throw new Error('RollbackTransaction: Cannot perform this operation because there is no current transaction.');
      }
      try {
        db.exec('ROLLBACK;');
      } finally {
        inTx = false;
      }
      return { changes: { changes: 0 } };
    },
    async execute(sql: string, transaction: boolean = true): Promise<{ changes: { changes: number } }> {
      const normalized = sql.trim().toUpperCase();
      if (transaction !== false) {
        beginNativeTx('Execute');
        try {
          db.exec(sql);
          if (normalized.startsWith('COMMIT') || normalized.startsWith('ROLLBACK')) {
            // محاكاة إغلاق SQLite للمعاملة داخل execSQL ثم فشل finally في endTransaction()
            inTx = false;
            throw new Error('Execute: Cannot perform this operation because there is no current transaction.');
          }
          commitNativeTx('Execute');
          return { changes: { changes: db.getRowsModified() } };
        } catch (err) {
          if (inTx) {
            try {
              db.exec('ROLLBACK;');
            } catch {
              // ignore
            } finally {
              inTx = false;
            }
          }
          throw err;
        }
      } else {
        db.exec(sql);
        if (normalized.startsWith('BEGIN')) inTx = true;
        if (normalized.startsWith('COMMIT') || normalized.startsWith('ROLLBACK')) inTx = false;
        return { changes: { changes: db.getRowsModified() } };
      }
    },
    async run(sql: string, params?: any[], transaction: boolean = true): Promise<{ changes: { changes: number } }> {
      const sanitized = (params || []).map((p) => (p === undefined ? null : p));
      if (transaction !== false) {
        beginNativeTx('Run');
        try {
          db.run(sql, sanitized);
          commitNativeTx('Run');
          return { changes: { changes: db.getRowsModified() } };
        } catch (err) {
          if (inTx) {
            try {
              db.exec('ROLLBACK;');
            } catch {
              // ignore
            } finally {
              inTx = false;
            }
          }
          throw err;
        }
      } else {
        db.run(sql, sanitized);
        return { changes: { changes: db.getRowsModified() } };
      }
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

async function runStrictAndroidTransactionTests() {
  console.log('\n============================================================');
  console.log('🧪 STRICT ANDROID SQLITE TRANSACTION & SUPPLIER REGRESSION TEST');
  console.log('   مركز العطايا لتوزيع المواد الغذائية');
  console.log('============================================================\n');

  const strictAdapter = await createStrictAndroidSqliteAdapter();
  SqliteService.setTestingDatabase(strictAdapter);

  // 1. اختبار التهيئة والهجرات بالكامل تحت القواعد الصارمة لأندرويد
  await LocalDatabase.init(true);
  assert(SqliteService.isNativeAndroid() === true, 'Strict Android SQLite adapter active and initialized cleanly');

  const activeAfterInit = await strictAdapter.isTransactionActive();
  assert(activeAfterInit.result === false, 'No dangling active transaction after init/migrations');

  // 2. اختبار إضافة مورد جديد عبر addSupplierVerified (مطابق تماماً لواجهة "إضافة مورد جديد")
  const createdSupplier = await LocalDatabase.addSupplierVerified({
    name: 'مورد العطايا التجريبي',
    company: '',
    phone: '0911223344',
    address: 'دمشق - سوق الهال',
    notes: 'مورد معتمد',
    openingBalanceSYP: 500000,
    openingBalanceUSD: 250,
    initialDebtSYP: 500000,
    initialDebtUSD: 250,
    initialDebt: 500000,
    currency: 'SYP',
  });

  assert(!!createdSupplier && !!createdSupplier.id, 'addSupplierVerified succeeded under strict Android SQLite rules');

  const rowAfterAdd = await strictAdapter.query('SELECT id, name, address, initialDebt, currency, raw_json FROM suppliers WHERE id = ?;', [
    createdSupplier.id,
  ]);
  assert(rowAfterAdd.values.length === 1, 'Added supplier physically persisted in SQLite suppliers table');
  const parsedAdded = JSON.parse(rowAfterAdd.values[0].raw_json);
  assert(parsedAdded.openingBalanceSYP === 500000, 'Supplier SYP opening balance preserved in SQLite');
  assert(parsedAdded.openingBalanceUSD === 250, 'Supplier USD opening balance preserved in SQLite');
  assert(parsedAdded.address === 'دمشق - سوق الهال', 'Supplier address preserved in SQLite');

  const activeAfterAdd = await strictAdapter.isTransactionActive();
  assert(activeAfterAdd.result === false, 'Transaction cleanly closed after addSupplierVerified');

  // 3. اختبار تعديل المورد وتصفير رصيده ثم حذفه تحت القواعد الصارمة
  await LocalDatabase.updateSupplierVerified({
    ...createdSupplier,
    name: 'مورد العطايا المعدل',
    openingBalanceSYP: 0,
    openingBalanceUSD: 0,
    initialDebtSYP: 0,
    initialDebtUSD: 0,
    initialDebt: 0,
  });

  const rowAfterUpdate = await strictAdapter.query('SELECT name FROM suppliers WHERE id = ?;', [createdSupplier.id]);
  assert(rowAfterUpdate.values[0]?.name === 'مورد العطايا المعدل', 'updateSupplierVerified updated SQLite row cleanly');

  await LocalDatabase.deleteSupplierVerified(createdSupplier.id);
  const rowAfterDelete = await strictAdapter.query('SELECT id FROM suppliers WHERE id = ?;', [createdSupplier.id]);
  assert(rowAfterDelete.values.length === 0, 'deleteSupplierVerified removed supplier row cleanly from SQLite');

  // 4. اختبار save* المستقلة والمعاملات الذرية متعددة الجداول وفشل التحقق مع التراجع التام
  const product = LocalDatabase.addProduct({
    name: 'زيت اختبار صارم',
    unit: 'كرتونة',
    piecesPerCarton: 12,
    costCurrency: 'USD',
    purchaseCost: 18,
    sellingPrice: 22,
    totalPiecesInStock: 24,
  });
  await LocalDatabase.flush();

  const prodCheck = await strictAdapter.query('SELECT id, totalPiecesInStock FROM products WHERE id = ?;', [product.id]);
  assert(prodCheck.values.length === 1 && Number(prodCheck.values[0].totalPiecesInStock) === 24, 'Queued saveProducts/saveInventoryBatches committed cleanly under strict rules');

  // اختبار التراجع التام عند فشل verifySqlite داخل atomicVerified
  let rollbackTriggered = false;
  try {
    await LocalDatabase.atomicVerified(
      () => {
        LocalDatabase.addSupplier({
          name: 'مورد سيتم التراجع عنه',
          company: '',
          phone: '',
          address: '',
          openingBalanceSYP: 100000,
          openingBalanceUSD: 0,
          initialDebt: 100000,
          currency: 'SYP',
        });
      },
      async () => {
        throw new Error('فشل متعمد في التحقق بعد الحفظ');
      }
    );
  } catch (err: any) {
    rollbackTriggered = err.message.includes('فشل متعمد');
  }

  assert(rollbackTriggered === true, 'Verification failure triggered rollback properly');
  const rolledBackQuery = await strictAdapter.query('SELECT id FROM suppliers WHERE name = ?;', ['مورد سيتم التراجع عنه']);
  assert(rolledBackQuery.values.length === 0, 'SQLite rolled back supplier row completely on verify failure');
  assert(
    !LocalDatabase.getSuppliers().some((s) => s.name === 'مورد سيتم التراجع عنه'),
    'In-memory suppliers cache rolled back cleanly as well'
  );

  const activeAtEnd = await strictAdapter.isTransactionActive();
  assert(activeAtEnd.result === false, 'Zero leaked open SQLite transactions at end of strict suite');

  await strictAdapter.close();

  console.log('\n============================================================');
  console.log('🏁 STRICT ANDROID SQLITE TRANSACTION REGRESSION PASSED 100%! ✓');
  console.log('============================================================\n');
}

runStrictAndroidTransactionTests().catch((err) => {
  console.error('Fatal error in strict Android SQLite transaction test:', err);
  process.exit(1);
});
