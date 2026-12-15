# نسخة احتياطية وتوثيق مخطط قاعدة البيانات قبل الترحيل v10
**التطبيق:** مركز العطايا (`com.abdullahataya.fooddistribution`)
**تاريخ التوثيق:** قبل تنفيذ التطوير الشامل (Migration v10)
**الإصدار السابق للمخطط:** SQLite Schema Version 9 (`al_ataya_food_distribution`)

## الجداول الأساسية القائمة (v9)
1. `schema_migrations` (`version INTEGER PRIMARY KEY, migratedAt TEXT, details TEXT`)
2. `app_settings` (`key TEXT PRIMARY KEY, value TEXT`) — يخزن الإعدادات وتقارير الترحيل والنسخ الاحتياطية `pre_v4_safety_backup`, `pre_v5_safety_backup`, `pre_v6_safety_backup`
3. `products` (`id, name, unit, piecesPerCarton, costCurrency, purchaseCost, totalPiecesInStock, barcode, notes, isArchived, createdAt, updatedAt, raw_json`)
4. `inventory_batches` (`id, productId, productName, supplierId, supplierName, purchaseInvoiceId, date, quantityTotalPieces, remainingPieces, unitCost, currency, exchangeRate, notes, createdAt, raw_json`)
5. `invoices` (`id, invoiceNumber, customerId, customerName, customerShop, date, currency, subtotal, discount, finalTotal, paidAmount, remainingDebt, exchangeRate, isFixedUSD, fixedUSDAmount, totalCost, expectedProfit, paymentMethod, notes, createdAt, updatedAt, raw_json`)
6. `purchases` (`id, invoiceNumber, supplierId, supplierName, supplierCompany, date, currency, invoiceExchangeRate, subtotal, discount, finalTotal, totalUSD, totalSYP, totalEquivalentUSD, paidUSD, paidSYP, remainingDebtUSD, supplierCreditUSD, notes, createdAt, updatedAt, raw_json`)
7. `customers` (`id, name, phone, shopName, address, initialDebt, initialDebtUSD, initialDebtSYP, currency, notes, createdAt, raw_json`)
8. `customer_credits` (`id, customerId, customerName, amount, remainingAmount, currency, sourceType, sourceReferenceId, date, notes, createdAt, updatedAt, raw_json`)
9. `customer_credit_allocations` (`id, invoiceId, creditId, customerId, amountUsed, currency, createdAt, raw_json`)
10. `suppliers` (`id, name, company, phone, address, initialDebt, initialDebtSYP, initialDebtUSD, openingBalanceSYP, openingBalanceUSD, currency, notes, createdAt, raw_json`)
11. `customer_payments` (`id, customerId, customerName, amount, currency, date, paymentMethod, relatedInvoiceId, invoiceNumber, includedInInvoiceCash, notes, createdAt, raw_json`)
12. `supplier_transactions` (`id, supplierId, supplierName, type, amount, currency, date, invoiceId, invoiceNumber, amountUSD, amountSYP, exchangeRate, creditUSD, relatedCapitalTransactionId, paymentGroupId, notes, createdAt, raw_json`)
13. `expenses` (`id, amount, currency, person, category, date, paymentStatus, paidDate, notes, createdAt, raw_json`)
14. `cash_transactions` (`id, type, category, title, amount, currency, date, person, notes, relatedEntityId, exchangeRate, createdAt, raw_json`)
15. `usd_purchases` (`id, amountUSD, exchangeRate, costSYP, date, notes, createdAt, raw_json`)
16. `goods_withdrawals` (`id, person, productId, productName, unit, cartons, pieces, totalPieces, unitCost, currency, totalCost, date, notes, createdAt, raw_json`)
17. `partner_capital_transactions` (`id, type, partnerName, amount, currency, exchangeRate, equivalentUSD, capitalKind, date, notes, createdAt, updatedAt, raw_json`)
18. `other_debts` & `other_debt_payments`
19. `personal_debts`
20. `daily_audits` & `physical_audit_sessions`

## الإضافات المخططة في Migration v10
- إنشاء نسخة احتياطية تلقائية قبل التعديل باسم `pre_v10_safety_backup` في `app_settings`.
- إضافة عمودي `remainingDebtSYP REAL` و `supplierCreditSYP REAL` إلى جدول `purchases` بشكل غير تدميري (`ALTER TABLE ... ADD COLUMN`) لدعم استقلالية مديونية الليرة السورية والدولار في فواتير المشتريات دون المساس بأي بيانات سابقة.
- إضافة فهارس الأداء التالية (`CREATE INDEX IF NOT EXISTS`):
  - `idx_purchases_date`
  - `idx_expenses_date`
  - `idx_customer_payments_date`
  - `idx_invoices_number`
  - `idx_supplier_tx_supplierId`
