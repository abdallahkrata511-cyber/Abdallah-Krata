export type Currency = 'SYP' | 'USD';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface AppSettings {
  exchangeRate: number; // 1 USD = X SYP (e.g. 15000)
  baseCurrency: Currency;
  centerName: string;
  centerPhone: string;
  centerAddress: string;
  receiptFooter: string;
  themeMode?: ThemeMode;
  initialCashSYP?: number; // رصيد الصندوق الافتتاحي بالليرة السورية
  initialCashUSD?: number; // رصيد الصندوق الافتتاحي بالدولار
  hasPartner?: boolean; // هل يوجد شريك في المشروع
  partnerName?: string; // اسم الشريك (مثل: أبو عمر)
  partnerCapitalUSD?: number; // إجمالي رأس مال الشريك المسجل بالدولار
}

export interface Product {
  id: string;
  name: string;
  unit: string; // e.g., 'كرتونة', 'طرد', 'شوال', 'صندوق'
  piecesPerCarton: number; // عدد القطع داخل الكرتونة (مثلاً 12)
  costCurrency: Currency; // USD or SYP
  purchaseCost: number; // تكلفة شراء الكرتونة بالعملة المحددة
  sellingPrice?: number; // سعر البيع المحدد مسبقاً
  sellingPriceCurrency?: Currency; // عملة سعر البيع المحدد
  defaultSellingPrice?: number; // سعر البيع المسبق الافتراضي
  defaultSellingPriceCurrency?: Currency; // عملة سعر البيع المسبق (SYP / USD)
  pieceSellingPrice?: number; // سعر بيع القطعة المفردة المعتمد إن وجد
  totalPiecesInStock: number; // إجمالي القطع المتوفرة في المستودع
  barcode?: string;
  notes?: string;
  isArchived?: boolean; // أرشفة المنتج للحفاظ على الفواتير القديمة
  createdAt: string;
  updatedAt: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  shopName: string; // اسم المحل / البقالية
  address: string;
  initialDebt: number; // بالعملة القديمة أو SYP
  initialDebtUSD?: number; // رصيد سابق بالدولار
  initialDebtSYP?: number; // رصيد سابق بالليرة السورية
  currency: Currency;
  notes?: string;
  createdAt: string;
}

export interface InvoiceItem {
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  cartons: number; // عدد الكراتين
  pieces: number; // عدد القطع الإضافية
  totalPieces: number; // cartons * piecesPerCarton + pieces
  unitPrice: number; // سعر بيع الكرتونة المحدد يدوياً
  piecePrice?: number; // سعر بيع القطعة المفردة المحسوب أو المعتمد
  priceType: 'carton' | 'piece';
  itemTotal: number; // إجمالي البند
  // Historical cost at sale for exact profit calculations
  costPriceAtSale?: number; // تكلفة شراء الكرتونة وقت البيع
  costCurrencyAtSale?: Currency; // عملة التكلفة وقت البيع
  totalCostAtSale?: number; // إجمالي تكلفة البند بعملة الفاتورة
  profitAtSale?: number; // الربح الصافي للبند بعملة الفاتورة
  consumedBatches?: Array<{ batchId: string; pieces: number }>; // الدفعات المستهلكة لاستعادة دقيقة عند الحذف
}

export interface Invoice {
  id: string;
  invoiceNumber: string; // e.g., "INV-00101"
  customerId: string;
  customerName: string;
  customerShop?: string;
  date: string; // YYYY-MM-DDTHH:mm:ss
  currency: Currency;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  finalTotal: number;
  paidAmount: number; // المدفوع نقداً عند البيع
  remainingDebt: number; // المتبقي ديناً على العميل
  previousCustomerBalance?: number; // الرصيد السابق للعميل المسجل لحظة إنشاء الفاتورة
  // Historical expected profit calculations
  totalCost?: number; // إجمالي تكلفة البضاعة وقت البيع
  expectedProfit?: number; // إجمالي الربح المتوقع
  profitMarginPercent?: number; // نسبة الربح %
  isFixedUSD?: boolean; // تثبيت سعر الفاتورة بالدولار
  fixedExchangeRate?: number; // سعر التثبيت بالليرة لكل دولار (مثلاً 13,500)
  fixedUSDAmount?: number; // قيمة الفاتورة المحسوبة بالدولار ومثبتة
  fixedUSDCost?: number; // تكلفة البضاعة بالدولار عند التثبيت
  fixedUSDProfit?: number; // الربح المتوقع بالدولار عند التثبيت
  exchangeRate?: number; // سعر الصرف المعتمد للفاتورة
  creditUsed?: number; // المبلغ المسدد تلقائياً من رصيد العميل الدائن
  creditApplied?: number; // المبلغ المسدد تلقائياً من رصيد العميل الدائن
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PurchaseInvoiceItem {
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  cartons: number; // عدد الكراتين المشتراة
  pieces: number; // قطع إضافية مشتراة
  totalPieces: number; // cartons * piecesPerCarton + pieces
  costPerCarton: number; // تكلفة شراء الكرتونة بالعملة الأصلية للبند
  currency: Currency; // عملة البند المستقلة (USD أو SYP)
  itemTotal: number; // إجمالي تكلفة البند بالعملة الأصلية للبند
  exchangeRate?: number; // سعر الصرف وقت الشراء إذا كان بالليرة
  supplierId?: string;
  invoiceId?: string;
  date?: string;
}

// تفصيل المحاصصة المحاسبية الدقيقة لسداد فواتير الموردين متعددة العملات
export interface SupplierPaymentAllocation {
  originalPaidSYP: number;
  originalPaidUSD: number;
  allocatedToSYPPortion: number; // المبلغ المخصص لسداد بند الليرة
  remainingSYPPortionUnpaid: number; // المتبقي غير المسدد من بند الليرة
  excessPaidSYP: number; // الفائض من الليرة المسددة
  excessPaidSYPConvertedUSD: number; // تحويل فائض الليرة حصراً بسعر صرف الفاتورة
  allocatedToUSDPortionFromUSD: number; // المخصص لسداد بند الدولار من الدفعة الدولارية
  allocatedToUSDPortionFromExcessSYP: number; // المخصص لسداد بند الدولار من فائض الليرة
  remainingUSDPortionUnpaid: number; // المتبقي غير المسدد من بند الدولار
  finalRemainingDebtUSD: number; // الدين النهائي المتبقي على المشروع للمورد
  finalSupplierCreditUSD: number; // الرصيد الدائن النهائي للمورد لصالح المشروع
}

export interface PurchaseInvoice {
  id: string;
  invoiceNumber: string; // e.g., "PUR-1001"
  supplierId: string;
  supplierName: string;
  supplierCompany?: string;
  date: string; // YYYY-MM-DDTHH:mm:ss
  currency: Currency | 'MIXED'; // 'USD' | 'SYP' | 'MIXED'
  invoiceExchangeRate: number; // سعر صرف هذه الفاتورة حصراً (e.g. 13,000 SYP/USD)
  items: PurchaseInvoiceItem[];
  subtotal: number;
  discount: number;
  finalTotal: number;
  // Multi-currency item totals (حفظ مبالغ العملتين بشكل مستقل تماماً):
  totalUSD: number; // إجمالي المنتجات المسعرة بالدولار (e.g. 1500 USD)
  totalSYP: number; // إجمالي المنتجات المسعرة بالليرة (e.g. 10,000,000 SYP)
  totalEquivalentUSD: number; // totalUSD + (totalSYP / invoiceExchangeRate)
  // Payments:
  paidAmount: number; // للتوافقية مع الواجهات القديمة
  paidSYP: number; // المدفوع نقداً بالليرة السورية
  paidUSD: number; // المدفوع نقداً بالدولار الأمريكي
  paidSYPConvertedToUSD: number; // paidSYP / invoiceExchangeRate
  totalPaidEquivalentUSD: number; // paidUSD + paidSYPConvertedToUSD
  remainingDebtUSD: number; // المتبقي ديناً للمورد بالدولار (إذا كان المدفوع أقل من الإجمالي)
  supplierCreditUSD: number; // رصيد دائن للمورد / دفعة مقدمة بالدولار (إذا كان المدفوع أكبر من الإجمالي)
  remainingDebt: number; // للتوافقية
  allocation?: SupplierPaymentAllocation; // تفصيل المحاصصة المحاسبية الدقيقة
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

// دفعة مخزون مستقلة لحساب التكلفة التاريخية الدقيقة (FIFO / Batch Costing)
export interface InventoryBatch {
  id: string;
  productId: string;
  productName: string;
  supplierId: string;
  supplierName: string;
  purchaseInvoiceId?: string;
  date: string;
  quantityTotalPieces: number;
  remainingPieces: number;
  unitCost: number; // تكلفة شراء الكرتونة بالعملة الأصلية
  currency: Currency; // USD أو SYP
  exchangeRate: number; // سعر الصرف وقت الشراء
  notes?: string;
  createdAt: string;
}

export interface CustomerPaymentAllocation {
  originalPaymentCurrency: Currency;
  originalPaymentAmount: number;
  exchangeRate: number;
  sypDebtCovered: number;
  usdDebtCovered: number;
  remainingSYP: number;
  remainingUSD: number;
  creditSYP: number;
  creditUSD: number;
}

export interface CustomerPayment {
  id: string;
  customerId: string;
  customerName: string;
  amount: number;
  currency: Currency;
  date: string;
  paymentMethod: 'cash' | 'transfer';
  exchangeRate?: number; // سعر الصرف المعتمد للدفعة وقت السداد
  allocation?: CustomerPaymentAllocation; // تفصيل المحاصصة المحاسبية بين العملتين
  paymentOriginalCurrency?: Currency; // العملة المسددة فعلياً
  paymentOriginalAmount?: number; // المبلغ المسدد بالعملة الأصلية
  allocationUSD?: number; // المبلغ المخصص لسداد دين الدولار
  allocationSYP?: number; // المبلغ المخصص لسداد دين الليرة
  targetDebtCurrency?: Currency; // العملة المراد سدادها
  notes?: string;
  createdAt: string;
}

// رصيد العميل الدائن (Customer Credit) الناتج عن دفعات زائدة أو تسويات محاسبية
export interface CustomerCredit {
  id: string;
  customerId: string;
  customerName: string;
  amount: number; // المبلغ الأصلي للرصيد الدائن
  remainingAmount: number; // المتبقي غير المستخدم
  currency: Currency; // SYP أو USD (محفوظة تاريخياً دون تحويل تلقائي)
  sourceType: 'payment_excess' | 'manual_adjustment' | 'invoice_return';
  sourceReferenceId?: string; // e.g. customer_payment_id
  date: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Supplier {
  id: string;
  name: string;
  company?: string; // الشركة أو المعمل (للتوافق مع الموردين الحاليين)
  phone?: string; // رقم الهاتف (اختياري)
  address?: string; // العنوان (اختياري)
  initialDebt: number; // للتوافقية الخلفية
  initialDebtSYP?: number; // بالليرة السورية (للتوافقية الخلفية)
  initialDebtUSD?: number; // بالدولار (للتوافقية الخلفية)
  openingBalanceSYP?: number; // الرصيد الافتتاحي المستحق للمورد بالليرة السورية (مستقل)
  openingBalanceUSD?: number; // الرصيد الافتتاحي المستحق للمورد بالدولار الأمريكي (مستقل)
  currency: Currency;
  notes?: string;
  createdAt: string;
}

export type SupplierTransactionType = 'purchase' | 'payment' | 'currency_settlement';

export interface SupplierCurrencySettlementDetails {
  fromCurrency: Currency;
  toCurrency: Currency;
  fromAmount: number;
  toAmount: number;
  exchangeRate: number;
}

export interface SupplierTransaction {
  id: string;
  supplierId: string;
  supplierName: string;
  type: SupplierTransactionType; // مشتريات أو دفعة أو تسوية بين العملتين
  amount: number;
  currency: Currency;
  date: string;
  invoiceId?: string; // ربط مع فاتورة الشراء
  invoiceNumber?: string;
  amountUSD?: number; // القيمة المقابلة بالدولار
  amountSYP?: number; // القيمة بالليرة السورية
  exchangeRate?: number; // سعر الصرف المعتمد وقت المعاملة
  creditUSD?: number; // رصيد دائن ناتج عن دفعة زائدة
  balanceAfterUSD?: number; // الرصيد بعد الحركة بالدولار
  relatedCapitalTransactionId?: string; // ربط مباشر بحركة رأس مال الشريك
  paymentGroupId?: string; // يربط دفعة الليرة والدولار المسجلة في نفس العملية
  settlementDetails?: SupplierCurrencySettlementDetails; // تفاصيل عملية تسوية مستقلة بين العملتين
  paymentMethod?: string; // طريقة الدفع: نقدي / حوالة
  notes?: string;
  createdAt: string;
}

export interface SupplierStatementRow {
  id: string;
  txIds?: string[];
  date: string;
  movementType: 'opening' | 'purchase_invoice' | 'purchase' | 'payment' | 'currency_settlement';
  title: string;
  invoiceNumber: string;
  purchaseText: string;
  sypMovement: number;
  usdMovement: number;
  sypDisplay: number;
  usdDisplay: number;
  paidSYP: number;
  paidUSD: number;
  creditUSD: number;
  debtUSD: number;
  exchangeRate: number;
  balanceAfterSYP: number;
  balanceAfterUSD: number;
  notes?: string;
  settlementDetails?: SupplierCurrencySettlementDetails;
}

export interface SupplierStatementSummary {
  supplier: Supplier;
  openingSYP: number;
  openingUSD: number;
  totalInvoicesCount: number;
  totalInvoicesSYP: number;
  totalInvoicesUSD: number;
  totalInvoicesEquivalentUSD: number;
  totalPaymentsSYP: number;
  totalPaymentsUSD: number;
  currentBalanceSYP: number;
  currentBalanceUSD: number;
  rows: SupplierStatementRow[];
}

// تخصيص استهلاك رصيد العميل الدائن لكل فاتورة مبيعات
export interface CustomerCreditAllocation {
  id: string;
  invoiceId: string;
  creditId: string;
  customerId: string;
  amountUsed: number;
  currency: Currency;
  createdAt: string;
}

export interface InventoryReconciliationDiscrepancy {
  productId: string;
  productName: string;
  productStock: number;
  batchesRemaining: number;
  difference: number;
}

export interface Expense {
  id: string;
  amount: number;
  currency: Currency;
  person: string; // الشخص المسؤول عن الصرف (افتراضياً: عبدالله)
  category: string; // بنزين، صيانة، كهرباء، إيجار، عمال، أخرى
  date: string;
  notes?: string;
  createdAt: string;
}

// عملية شراء دولار من الليرة السورية
export interface UsdPurchase {
  id: string;
  amountUSD: number; // مثلاً 100 USD
  exchangeRate: number; // مثلاً 13500 SYP
  costSYP: number; // 1,350,000 SYP
  date: string;
  notes?: string;
  createdAt: string;
}

// عملية سحب بضاعة من المخزون لعبدالله أو الشريك (بسعر التكلفة)
export interface GoodsWithdrawal {
  id: string;
  person: 'abdallah' | 'partner';
  productId: string;
  productName: string;
  unit: string;
  cartons: number;
  pieces: number;
  totalPieces: number;
  unitCost: number; // تكلفة الكرتونة
  currency: Currency; // عملة التكلفة (USD أو SYP)
  totalCost: number; // القيمة الإجمالية المسجلة على الحساب الجاري
  date: string;
  notes?: string;
  consumedBatches?: Array<{ batchId: string; pieces: number }>;
  createdAt: string;
}

// حركات رأس مال الشريك (إضافة أو استرداد)
export type PartnerCapitalTransactionType = 'deposit' | 'refund';

export interface PartnerCapitalTransaction {
  id: string;
  type: PartnerCapitalTransactionType; // 'deposit': إضافة رأس مال | 'refund': استرداد رأس مال
  partnerName: string;
  amount: number; // المبلغ بالعملة المدخلة
  currency: Currency; // 'USD' | 'SYP'
  exchangeRate?: number; // سعر الصرف المعتمد وقت العملية إذا كان بالليرة السورية
  equivalentUSD: number; // القيمة التاريخية المقابلة بالدولار (لا تتغير بتغير سعر الصرف المستقبلي)
  amountUSD?: number; // للتوافقية
  depositDestination?: 'cashbox' | 'direct_supplier_payment' | 'direct_expense' | 'initial_stock'; // وجهة إيداع رأس المال
  supplierId?: string; // في حال كان سداداً مباشراً لمورد
  supplierName?: string;
  date: string; // تاريخ ووقت العملية (ISO أو YYYY-MM-DDTHH:mm)
  notes?: string;
  createdAt: string;
  updatedAt?: string;
}

// مساهمة رأس مال الشريك (متوافق مع حركات رأس المال)
export type PartnerCapital = PartnerCapitalTransaction;

// سجل سداد رأس مال الشريك (متوافق مع حركات رأس المال)
export type PartnerCapitalRepayment = PartnerCapitalTransaction;

export type CashTransactionCategory =
  | 'capital_deposit'            // إيداع نقدي / رأس مال / تمويل
  | 'partner_capital_repayment'  // سداد من رأس مال الشريك (يخرج من الصندوق ولا يعتبر مصروفاً)
  | 'sale_income'                // مقبوضات بيع نقدي
  | 'customer_payment'           // دفعة نقدية من عميل
  | 'supplier_payment'           // سداد دفعة لمورد
  | 'purchase_cash'              // مشتريات نقدية مدفوعة
  | 'operating_expense'          // مصروف تشغيلي (وقود، صيانة، إلخ)
  | 'usd_purchase'               // شراء دولار (تحويل عملة بين الأرصدة)
  | 'usd_sale'                   // بيع دولار (تحويل عملة)
  | 'abdallah_withdrawal'        // سحب نقدي - عبدالله
  | 'partner_withdrawal'         // سحب نقدي - الشريك
  | 'other_loan_given'           // إقراض من صندوق العمل (دين لنا)
  | 'other_loan_received'        // استدانة لصالح العمل بالصندوق (دين علينا)
  | 'other_loan_repayment_in'    // تحصيل دين عمل إلى الصندوق
  | 'other_loan_repayment_out'   // سداد دين عمل من الصندوق
  | 'cash_audit_adjustment'      // تسوية جرد نقدي معتمد
  | 'special_expense'            // مصروف خاص (غير تشغيلي)
  | 'other_withdrawal'           // سحب نقدي آخر
  | 'other_deposit';             // إيداع نقدي آخر

export interface CashTransaction {
  id: string;
  type: 'in' | 'out'; // داخل أم خارج من الصندوق
  category: CashTransactionCategory;
  title: string;
  amount: number;
  currency: Currency;
  date: string; // ISO string
  person?: string; // عبدالله، الشريك، السائق، إلخ
  notes?: string;
  relatedEntityId?: string; // ربط مع فاتورة بيع/شراء أو سند قبض/دفع أو عملية شراء دولار
  relatedDebtId?: string; // ربط مباشر بالدين (OtherDebt)
  exchangeRate?: number; // سعر الصرف في حال كانت العملية تحويل عملة
  createdAt: string;
}

export type ActiveTab =
  | 'dashboard'
  | 'profits'             // قسم مستقل خاص بالأرباح
  | 'inventory_audit'     // الجرد اليومي الشامل / جرد رأس المال
  | 'physical_audit'      // الجرد الفعلي والمطابقة الدورية
  | 'smart_advisor'       // المستشار التجاري المحلي الذكي
  | 'usd_exchange'        // قسم شراء الدولار
  | 'partners'            // الشركاء ورأس المال والحسابات الجارية
  | 'cashbox'
  | 'sales'
  | 'purchases'
  | 'customers'
  | 'products'
  | 'suppliers'
  | 'other_debts'         // قسم ديون أخرى (ديون لنا / ديون علينا)
  | 'personal_debts'      // قسم ديوني الشخصية
  | 'expenses';

export interface InventoryItemBreakdown {
  id: string;
  name: string;
  unit: string;
  piecesPerCarton: number;
  totalPieces: number;
  cartons: number;
  loosePieces: number;
  costCurrency: Currency;
  unitCost: number; // cost per carton
  pieceCost: number; // cost per piece
  totalCostOriginal: number; // total in original currency
  equivalentUSD: number; // converted to USD at audit rate
  equivalentSYP: number; // converted to SYP at audit rate
}

export interface ProjectReconciliation {
  totalAssetsUSD: number;
  totalLiabilitiesUSD: number;
  actualNetWorthUSD: number; // الأصول - الالتزامات (صافي الموجودات الحالي)
  initialCapitalUSD: number; // رأس المال الأصلي المسجل
  additionalCapitalUSD?: number; // رأس المال المضاف
  capitalRepaymentsUSD?: number; // رأس المال المسترد
  operatingProfitUSD: number; // أرباح العمليات التشغيلية (المبيعات - تكلفة المبيعات - المصاريف)
  fxValuationGainLossUSD?: number; // أثر فروقات تقييم العملة على الأصول والخصوم بالليرة
  partnerTotalWithdrawnUSD: number;
  abdallahTotalWithdrawnUSD: number;
  totalWithdrawalsUSD: number; // مسحوبات الشركاء مجتمعة (نقد وبضاعة بالتكلفة)
  expectedEquityUSD: number; // رأس المال + الأرباح - المسحوبات
  unexplainedDifferenceUSD: number; // الفرق غير المفسر (دائماً 0 في النموذج المحاسبي السليم)
  settlementDifferenceUSD?: number; // فرق التسوية الدقيق
  isBalanced: boolean;
  notes?: string[];
}

export interface DailyInventoryAudit {
  timestamp: string;
  asOfDate: string;
  exchangeRate: number;
  // Cash
  cashSYP: number;
  cashUSD: number;
  cashTotalInUSD: number;
  // Customers
  customerDebtSYP: number;
  customerDebtUSD: number;
  customerDebtsInUSD: number;
  customerDebtsList: Array<{
    id: string;
    name: string;
    shopName?: string;
    syp: number;
    usd: number;
    totalInUSD: number;
  }>;
  // Suppliers
  supplierDebtSYP: number;
  supplierDebtUSD: number;
  supplierDebtsInUSD: number;
  supplierDebtsList: Array<{
    id: string;
    name: string;
    company?: string;
    syp: number;
    usd: number;
    totalInUSD: number;
  }>;
  // Other & Personal Business Receivables & Payables (الديون الشخصية والالتزامات الأخرى للمشروع)
  otherReceivablesSYP?: number;
  otherReceivablesUSD?: number;
  otherReceivablesInUSD?: number;
  otherPayablesSYP?: number;
  otherPayablesUSD?: number;
  otherPayablesInUSD?: number;
  personalReceivablesSYP?: number;
  personalReceivablesUSD?: number;
  personalReceivablesInUSD?: number;
  personalPayablesSYP?: number;
  personalPayablesUSD?: number;
  personalPayablesInUSD?: number;
  combinedOtherAndPersonalReceivablesSYP?: number;
  combinedOtherAndPersonalReceivablesUSD?: number;
  combinedOtherAndPersonalReceivablesInUSD?: number;
  combinedOtherAndPersonalPayablesSYP?: number;
  combinedOtherAndPersonalPayablesUSD?: number;
  combinedOtherAndPersonalPayablesInUSD?: number;
  // Personal Debts Totals (توافقية)
  personalDebtsSYP?: number;
  personalDebtsUSD?: number;
  // Inventory (Independent SYP & USD classifications)
  inventoryCostUSD: number; // items costed in USD
  inventoryCostSYP: number; // items costed in SYP
  totalInventoryInUSD: number; // combined at audit exchange rate
  totalInventoryInSYP: number; // combined at audit exchange rate
  totalProductsCount: number;
  totalPiecesCount: number;
  inventorySYPItems: InventoryItemBreakdown[];
  inventoryUSDItems: InventoryItemBreakdown[];
  // Partners
  partnerSummary: {
    partnerName: string;
    totalCapitalUSD: number;
    originalCapitalUSD?: number;
    additionalCapitalUSD?: number;
    totalRepaidCapitalUSD?: number;
    remainingCapitalUSD?: number;
    partnerCashSYP: number;
    partnerCashUSD: number;
    partnerGoodsSYP: number;
    partnerGoodsUSD: number;
    partnerTotalWithdrawnUSD: number;
    abdallahCashSYP: number;
    abdallahCashUSD: number;
    abdallahGoodsSYP: number;
    abdallahGoodsUSD: number;
    abdallahTotalWithdrawnUSD: number;
  };
  // Final Project Balance & Matching
  totalAssetsUSD: number;
  totalLiabilitiesUSD: number;
  netProjectWorthUSD: number;
  netProjectWorthSYP: number;
  initialCapitalUSD: number;
  totalWithdrawalsUSD: number;
  netProfitOrLossUSD: number;
  operatingProfitUSD?: number;
  fxValuationGainLossUSD?: number;
  // Strict Project Reconciliation
  reconciliation: ProjectReconciliation;
  capitalReconciliation?: CapitalReconciliation;
  inventoryValuation?: InventoryValuationBreakdown;
  openingBalancesReport?: OpeningBalancesReport;
  migrationReport?: InventoryMigrationReport | null;
}

export interface OpeningDebtReportEntry {
  id: string;
  sourceTable: 'other_debts' | 'personal_debts';
  personName: string;
  type: OtherDebtType;
  amountSYP: number;
  amountUSD: number;
  paidSYP: number;
  paidUSD: number;
  remainingSYP: number;
  remainingUSD: number;
  remainingInUSD: number;
  date: string;
  notes?: string;
}

export interface OpeningBalancesReport {
  asOfDate: string;
  exchangeRate: number;
  cashOpeningSYP: number;
  cashOpeningUSD: number;
  cashOpeningInUSD: number;
  customerOpeningSYP: number;
  customerOpeningUSD: number;
  customerOpeningInUSD: number;
  supplierOpeningSYP: number;
  supplierOpeningUSD: number;
  supplierOpeningInUSD: number;
  personalAndOtherOpeningReceivablesSYP: number;
  personalAndOtherOpeningReceivablesUSD: number;
  personalAndOtherOpeningReceivablesInUSD: number;
  personalAndOtherOpeningPayablesSYP: number;
  personalAndOtherOpeningPayablesUSD: number;
  personalAndOtherOpeningPayablesInUSD: number;
  openingDebtsList: OpeningDebtReportEntry[];
  totalOpeningAssetsUSD: number;
  totalOpeningLiabilitiesUSD: number;
  netOpeningWorthUSD: number;
  netOpeningWorthSYP: number;
}

export interface InventoryValuationBreakdown {
  totalActiveProducts: number;
  totalPiecesInStock: number;
  costValueUSD: number;
  costValueSYP: number;
  totalCostInUSD: number;
  sellingValuePricedUSD: number;
  sellingValuePricedSYP: number;
  totalSellingValuePricedInUSD: number;
  costOfPricedStockInUSD: number;
  expectedProfitFromPricedStockUSD: number; // الربح المتوقع عند بيع المخزون الحالي (غير محقق)
  pricedProductsCount: number;
  unpricedProductsCount: number;
}

export interface InventoryMigrationItemReport {
  productId: string;
  productName: string;
  previousProductStock: number;
  previousBatchesRemaining: number;
  finalProductStock: number;
  finalBatchesRemaining: number;
  action: 'matched' | 'updated_opening_batch' | 'created_opening_batch' | 'unfixable_skipped';
  reason?: string;
}

export interface InventoryMigrationReport {
  version: number;
  executedAt: string;
  backupCreated: boolean;
  backupVerified: boolean;
  totalProductsChecked: number;
  matchedCount: number;
  reconciledCount: number;
  createdBatchesCount: number;
  unfixableItems: InventoryMigrationItemReport[];
  notes: string[];
}

// ----------------------------------------------------
// الديون الشخصية والالتزامات الأخرى (تخص المشروع - مركز العطايا)
// ----------------------------------------------------
export type OtherDebtType = 'receivable' | 'payable'; // 'receivable' = دين لنا | 'payable' = دين علينا
export type DebtSource = 'business_cash' | 'personal_cash' | 'opening_balance' | 'other_project_account';
export type DebtDestination = 'business_cash' | 'personal_cash' | 'opening_balance' | 'other_project_account';
export type DebtEntryMode = 'opening_balance' | 'business_cash' | 'non_cash_project';
export type DebtStatus = 'active' | 'partially_paid' | 'settled';

export interface PersonalDebtPayment {
  id: string;
  debtId: string;
  amountSYP: number;
  amountUSD: number;
  source?: DebtSource;
  destination?: DebtDestination;
  date: string;
  notes?: string;
  createdAt: string;
}

export interface PersonalDebt {
  id: string;
  personName: string; // اسم الدائن / الشخص
  type?: OtherDebtType; // 'payable' (التزام علينا) | 'receivable' (ذمة مدينة لنا)
  amount: number; // المبلغ الأساسي للتوافقية
  currency: Currency; // SYP أو USD
  amountSYP?: number; // المبلغ بالليرة السورية (مستقل)
  amountUSD?: number; // المبلغ بالدولار الأمريكي (مستقل)
  paidSYP?: number; // المدفوع بالليرة السورية
  paidUSD?: number; // المدفوع بالدولار الأمريكي
  remainingSYP?: number; // المتبقي بالليرة السورية
  remainingUSD?: number; // المتبقي بالدولار الأمريكي
  isBusiness?: boolean; // true = يخص المشروع (يدخل في الميزانية وصافي القيمة)
  isOpeningBalance?: boolean; // true = رصيد افتتاحي سابق (لا يغيّر الصندوق)
  entryMode?: DebtEntryMode;
  source?: DebtSource;
  destination?: DebtDestination;
  payments?: PersonalDebtPayment[];
  date: string; // التاريخ
  notes?: string; // ملاحظات
  status: DebtStatus; // نشط / مسدد جزئياً / مسدد
  createdAt: string;
  updatedAt: string;
}

export interface OtherDebt {
  id: string;
  personName: string; // اسم الشخص / الصديق / المقرض / المقترض
  type: OtherDebtType; // 'receivable' = دين لنا (ذمة مدينة) | 'payable' = دين علينا (التزام)
  amount: number; // المبلغ للتوافقية
  currency: Currency; // SYP أو USD للتوافقية
  amountSYP?: number; // المبلغ الأصلي بالليرة السورية (مستقل)
  amountUSD?: number; // المبلغ الأصلي بالدولار الأمريكي (مستقل)
  paidSYP?: number; // المسدد بالليرة السورية (مستقل)
  paidUSD?: number; // المسدد بالدولار الأمريكي (مستقل)
  remainingSYP?: number; // المتبقي بالليرة السورية (مستقل)
  remainingUSD?: number; // المتبقي بالدولار الأمريكي (مستقل)
  source: DebtSource; // 'business_cash' | 'opening_balance' | 'other_project_account' | 'personal_cash'
  destination?: DebtDestination;
  date: string; // تاريخ الحركة
  notes?: string;
  status: DebtStatus;
  paidAmount?: number; // المبالغ المسددة حتى الآن (توافقية)
  remainingAmount?: number; // المتبقي (توافقية)
  creditAmount?: number; // رصيد دائن ناتج عن دفع زائد (Overpayment)
  isBusiness: boolean; // true = خاص بالعمل/المشروع (يدخل في الموجودات/الالتزامات)
  isOpeningBalance?: boolean; // true = رصيد افتتاحي سابق
  entryMode?: DebtEntryMode;
  sourceOrDestination?: DebtSource; // توافقية
  isSettled?: boolean; // توافقية
  exchangeRate?: number; // سعر الصرف وقت تسجيل الدين
  createdAt: string;
  updatedAt: string;
}

export interface OtherDebtPayment {
  id: string;
  debtId: string;
  personName: string;
  amount: number;
  currency: Currency;
  paidSYP?: number; // الدفعة بالليرة السورية (عند السداد المتزامن أو المنفصل)
  paidUSD?: number; // الدفعة بالدولار الأمريكي (عند السداد المتزامن أو المنفصل)
  paymentGroupId?: string;
  paymentCurrency?: Currency; // عملة الدفعة الأصلية في حال السداد بعملة أخرى
  paymentAmount?: number; // المبلغ المسدد بالعملة الأصلية
  allocatedAmount?: number; // المبلغ المخصوم من الدين
  allocatedCurrency?: Currency; // عملة الدين
  exchangeRate?: number;
  excessAmount?: number; // الفائض الناتج عن سداد زائد
  excessCurrency?: Currency; // عملة الفائض
  destination: DebtDestination; // 'إلى صندوق العمل' | 'إلى مالي الشخصي'
  source?: DebtSource; // في حال سداد دين علينا
  date: string;
  notes?: string;
  createdAt: string;
}

// مسحوبات صاحب العمل أو الشريك (نقدية أو بضاعة بالتكلفة)
export interface OwnerWithdrawal {
  id: string;
  person: 'abdallah' | 'partner';
  type: 'cash' | 'goods';
  amount: number;
  currency: Currency;
  exchangeRate?: number;
  equivalentUSD: number;
  date: string;
  notes?: string;
  productId?: string;
  productName?: string;
  cartons?: number;
  pieces?: number;
  createdAt: string;
}

// حركة تحويل العملات في الصندوق (شراء / بيع دولار)
export interface CurrencyExchangeTransaction {
  id: string;
  date: string;
  type: 'usd_purchase' | 'usd_sale';
  amountUSD: number;
  costSYP: number;
  exchangeRate: number;
  notes?: string;
  createdAt: string;
}

// حركات رأس المال المعممة
export type CapitalTransaction = PartnerCapitalTransaction;

// تفكيك فروقات التسوية المحاسبية لمنع أي فروق مجهولة
export interface ReconciliationBreakdown {
  cashDifference: number;
  customerDifference: number;
  supplierDifference: number;
  inventoryDifference: number;
  otherReceivableDifference: number;
  otherPayableDifference: number;
  capitalDifference: number;
  withdrawalDifference: number;
  expenseDifference: number;
  currencyConversionDifference: number;
  totalDifference: number;
  isExactZero: boolean;
  notes?: string[];
}

// جرد رأس المال والمطابقة المحاسبية الشاملة للمشروع
export interface CapitalReconciliation {
  asOfDate: string;
  exchangeRate: number;

  // 1. رأس المال (Capital / Equity)
  initialCapitalUSD: number; // رأس المال الأصلي المسجل
  additionalCapitalUSD: number; // رأس المال المضاف
  capitalRepaymentsUSD: number; // رأس المال المرجع (المسترد)
  netInvestedCapitalUSD: number; // صافي رأس المال المستثمر (الأصلي + المضاف - المرجع)

  // 2. الموجودات (Business Assets)
  cashSYP: number;
  cashUSD: number;
  cashInUSD: number;
  customerReceivablesSYP: number;
  customerReceivablesUSD: number;
  customerReceivablesInUSD: number;
  otherReceivablesSYP: number; // ديون أخرى لنا بالليرة
  otherReceivablesUSD: number; // ديون أخرى لنا بالدولار
  otherReceivablesInUSD: number;
  personalReceivablesSYP?: number; // ديون شخصية مدينة لنا بالليرة
  personalReceivablesUSD?: number; // ديون شخصية مدينة لنا بالدولار
  personalReceivablesInUSD?: number;
  combinedOtherAndPersonalReceivablesSYP?: number;
  combinedOtherAndPersonalReceivablesUSD?: number;
  combinedOtherAndPersonalReceivablesInUSD?: number;
  inventoryCostSYP: number; // بضاعة المستودع بسعر التكلفة التاريخية ليرة
  inventoryCostUSD: number; // بضاعة المستودع بسعر التكلفة التاريخية دولار
  inventoryInUSD: number; // إجمالي البضاعة بالتكلفة معادلة بالدولار
  totalAssetsUSD: number; // إجمالي الموجودات بالدولار

  // 3. الالتزامات (Business Liabilities)
  supplierDebtSYP: number;
  supplierDebtUSD: number;
  supplierDebtInUSD: number;
  otherPayablesSYP: number; // التزامات أخرى علينا بالليرة
  otherPayablesUSD: number; // التزامات أخرى علينا بالدولار
  otherPayablesInUSD: number;
  personalPayablesSYP?: number; // ديون شخصية علينا بالليرة
  personalPayablesUSD?: number; // ديون شخصية علينا بالدولار
  personalPayablesInUSD?: number;
  combinedOtherAndPersonalPayablesSYP?: number;
  combinedOtherAndPersonalPayablesUSD?: number;
  combinedOtherAndPersonalPayablesInUSD?: number;
  totalLiabilitiesUSD: number; // إجمالي الالتزامات بالدولار
  openingDebtsEquityOffsetUSD?: number; // صافي الأرصدة الافتتاحية للديون الشخصية والأخرى

  // صافي موجودات المشروع وحقوق الملكية
  netBusinessAssetsUSD: number; // الموجودات - الالتزامات
  endingBusinessEquityUSD: number; // حقوق الملكية النهائية (تساوي صافي الموجودات)

  // 4. السحوبات (Drawings / Distributions)
  abdallahCashWithdrawalsSYP: number;
  abdallahCashWithdrawalsUSD: number;
  abdallahCashWithdrawalsInUSD: number;
  abdallahGoodsWithdrawalsSYP: number;
  abdallahGoodsWithdrawalsUSD: number;
  abdallahGoodsWithdrawalsInUSD: number;
  abdallahTotalWithdrawalsUSD: number;

  partnerCashWithdrawalsSYP: number;
  partnerCashWithdrawalsUSD: number;
  partnerCashWithdrawalsInUSD: number;
  partnerGoodsWithdrawalsSYP: number;
  partnerGoodsWithdrawalsUSD: number;
  partnerGoodsWithdrawalsInUSD: number;
  partnerTotalWithdrawalsUSD: number;

  totalWithdrawalsUSD: number; // إجمالي السحوبات (عبدالله + الشريك)

  // 5. المصاريف التشغيلية (Operating Expenses - منعكسة في الصندوق ولا تخصم مرة أخرى من صافي الأصول)
  totalOperatingExpensesSYP: number;
  totalOperatingExpensesUSD: number;
  totalOperatingExpensesInUSD: number;

  // 6. النتيجة والربح المحاسبي وتأثير العملة
  operatingProfitUSD: number; // الربح التشغيلي التجاري (المبيعات - تكلفة المبيعات - المصاريف)
  fxValuationGainLossUSD: number; // أثر فروقات تقييم العملة على الأصول والخصوم بالليرة
  netBusinessProfitLossUSD: number; // صافي الربح/الخسارة المحاسبية الحقيقية للمشروع
  settlementDifferenceUSD: number; // فرق التسوية (يجب أن يكون 0.00 $)
  isBalanced: boolean;
  reconciliationBreakdown: ReconciliationBreakdown;
}

// ----------------------------------------------------
// القسم 12: الجرد الفعلي والمطابقة الدورية
// ----------------------------------------------------
export interface PhysicalStockAuditItem {
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  bookPieces: number;
  actualPieces: number;
  differencePieces: number; // actual - book (سالب = عجز / نقص، موجب = زيادة)
  unitCost: number; // تكلفة شراء الكرتونة
  costCurrency: Currency;
  costDifference: number; // قيمة الفرق المالية بالعملة الأصلية
  costDifferenceUSD: number; // قيمة الفرق معادلة بالدولار
  reason?: string; // تلف، خطأ عد، انتهاء صلاحية، هدر
  isSettled?: boolean; // هل تمت تسوية الفرق محاسبياً
  settlementDate?: string;
}

export interface PhysicalCashAuditItem {
  currency: Currency;
  bookAmount: number; // الرصيد الدفتري في النظام
  actualAmount: number; // الرصيد الفعلي المعدود
  difference: number; // actual - book (سالب = عجز، موجب = زيادة)
  differenceUSD: number; // الفرق معادل بالدولار
  reason?: string; // خطأ قبض، فرق صرف، نفقات غير مسجلة
  isSettled?: boolean;
  settlementDate?: string;
}

export interface PhysicalDebtAuditItem {
  entityId: string;
  entityName: string;
  type: 'customer' | 'supplier' | 'other_debt';
  bookBalanceSYP: number;
  bookBalanceUSD: number;
  confirmedBalanceSYP: number;
  confirmedBalanceUSD: number;
  differenceUSD: number;
  notes?: string;
  isVerified?: boolean;
}

export interface PhysicalAuditSession {
  id: string;
  date: string;
  type: 'daily_cash' | 'comprehensive'; // جرد يومي سريع للصندوق | جرد شامل للمشروع
  exchangeRate: number;
  cashAudits: PhysicalCashAuditItem[];
  stockAudits?: PhysicalStockAuditItem[];
  debtAudits?: PhysicalDebtAuditItem[];
  totalStockDiscrepancyUSD?: number;
  totalCashDiscrepancyUSD?: number;
  unexplainedDifferenceUSD?: number;
  notes?: string;
  createdAt: string;
}

// ----------------------------------------------------
// القسم 13: المستشار التجاري المحلي الذكي (بدون إنترنت)
// ----------------------------------------------------
export interface ProductAdvisorMetrics {
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  currentStockPieces: number;
  currentStockCartons: number;
  costCurrency: Currency;
  purchaseCost: number; // per carton
  sellingPrice?: number;
  defaultSellingPrice?: number;

  // Rolling sales windows (قطع وكراتين)
  sales7DaysPieces: number;
  sales30DaysPieces: number;
  sales90DaysPieces: number;
  sales30DaysCartons: number;

  // Financial performance
  revenue30DaysUSD: number;
  cogs30DaysUSD: number;
  grossProfit30DaysUSD: number;
  grossMarginPercent: number; // (Profit / Revenue) * 100

  // Velocity & cover
  dailyRunRatePieces: number; // average daily pieces over 30 days
  stockCoverDays: number; // days until out of stock at current run-rate
  turnoverVelocity: 'fast' | 'moderate' | 'slow' | 'stagnant';

  // Cost and Price Trends
  lastPurchaseDate?: string;
  lastPurchaseCost?: number;
  costTrend: 'stable' | 'increased' | 'decreased' | 'no_history';
  costChangePercent?: number;

  lastSaleDate?: string;
  priceTrend: 'stable' | 'increased' | 'decreased' | 'no_history';

  // Status Classifications
  classifications: {
    isTopProfit: boolean;      // الأعلى ربحاً
    isBestSeller: boolean;     // الأكثر مبيعاً حجماً
    isFastTurnover: boolean;   // الأسرع دوراناً
    isLowMargin: boolean;      // ذات هامش ربح منخفض (< 8%)
    isDeadStock: boolean;      // راكدة (مخزون موجود مع انعدام المبيعات)
    needsReorder: boolean;     // بحاجة شراء عاجل (تغطية أقل من حد الأمان)
    excessStock: boolean;      // مخزون فائض (تغطية أكثر من 60 يوماً)
    needsPriceReview: boolean; // بحاجة لمراجعة سعر البيع (هامش سالب أو متآكل)
    insufficientData: boolean; // بيانات غير كافية لتقييم الصنف
  };

  // Reorder Recommendation
  recommendation: {
    action: 'reorder' | 'reduce' | 'review_price' | 'hold' | 'insufficient_data';
    suggestedCartons: number;
    estimatedCostUSD: number;
    reasonText: string;
    metricsDetails: string[];
  };
}

export interface SmartAdvisorSummary {
  analysisDate: string;
  exchangeRate: number;
  totalProductsAnalyzed: number;
  availableLiquidityUSD: number; // سيولة الصندوق دولار (النقدية الحقيقية فقط)
  availableLiquiditySYP: number; // سيولة الصندوق ليرة
  totalLiquidityUSD: number; // إجمالي السيولة النقدية المتاحة فعلياً
  supplierDebtDueUSD: number; // ديون الموردين المستحقة واجبة الاعتبار
  safePurchasingBudgetUSD: number; // الميزانية الآمنة للشراء المقترح

  allProducts: ProductAdvisorMetrics[]; // جميع الأصناف التي حللها المستشار
  topProfitProducts: ProductAdvisorMetrics[];
  bestSellerProducts: ProductAdvisorMetrics[];
  fastTurnoverProducts: ProductAdvisorMetrics[];
  lowMarginProducts: ProductAdvisorMetrics[];
  deadStockProducts: ProductAdvisorMetrics[];
  needsReorderProducts: ProductAdvisorMetrics[];
  excessStockProducts: ProductAdvisorMetrics[];
  priceReviewProducts: ProductAdvisorMetrics[];
  insufficientDataProducts: ProductAdvisorMetrics[];

  strategicInsights: string[];
}
