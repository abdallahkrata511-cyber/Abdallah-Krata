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
  ownerName?: string; // اسم صاحب المشروع / أمين الصندوق
  partnerName?: string; // اسم الشريك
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

export type SalesPaymentAllocationMode =
  | 'current_invoice'
  | 'old_debt_then_current'
  | 'current_then_old_debt'
  | 'custom_split';

export interface SalesInvoicePaymentDistribution {
  mode: SalesPaymentAllocationMode;
  receivedAmount: number;
  receivedCurrency: Currency;
  paymentExchangeRate: number;
  paymentMethod: 'cash' | 'transfer';
  allocatedToCurrentInvoiceInInvoiceCurrency: number;
  allocatedToCurrentInvoiceInPaymentCurrency: number;
  allocatedToOldUSD: number;
  allocatedToOldUSDInPaymentCurrency: number;
  allocatedToOldSYP: number;
  allocatedToOldSYPInPaymentCurrency: number;
  excessCreditAmount: number;
  excessCreditCurrency: Currency;
  linkedCustomerPaymentId?: string;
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
  paidAmount: number; // المدفوع المخصص للفاتورة (نقد مخصص لها + رصيد دائن مستخدم)
  remainingDebt: number; // المتبقي ديناً على العميل
  previousCustomerBalance?: number; // الرصيد السابق للعميل المسجل لحظة إنشاء الفاتورة
  previousCustomerBalanceSYP?: number; // الرصيد السابق بالليرة السورية لحظة إنشاء الفاتورة
  previousCustomerBalanceUSD?: number; // الرصيد السابق بالدولار الأمريكي لحظة إنشاء الفاتورة
  previousCustomerCreditSYP?: number; // الرصيد الدائن السابق للعميل بالليرة لحظة الفاتورة
  previousCustomerCreditUSD?: number; // الرصيد الدائن السابق للعميل بالدولار لحظة الفاتورة
  paidOriginalAmount?: number; // إجمالي المبلغ المستلم فعلياً بالصندوق بعملة الدفع
  paidOriginalCurrency?: Currency; // العملة الفعلية المستلمة في الصندوق
  paymentExchangeRate?: number; // سعر الصرف المطبق عند الدفع
  paymentMethod?: 'cash' | 'transfer'; // طريقة الدفع: نقداً أو حوالة
  paymentDistribution?: SalesInvoicePaymentDistribution; // تفصيل توزيع الدفعة على الفاتورة والديون القديمة والفائض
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

export type PurchasePaymentAllocationMode =
  | 'independent'
  | 'cross_to_usd'
  | 'cross_to_syp';

export interface PurchaseCrossCurrencySettlement {
  fromCurrency: Currency;
  toCurrency: Currency;
  fromAmount: number;
  toAmount: number;
  exchangeRate: number;
}

// تفصيل المحاصصة المحاسبية الدقيقة لسداد فواتير الموردين متعددة العملات
export interface SupplierPaymentAllocation {
  mode?: PurchasePaymentAllocationMode;
  originalPaidSYP: number;
  originalPaidUSD: number;
  allocatedToSYPPortion: number; // المبلغ المخصص لسداد بند الليرة
  remainingSYPPortionUnpaid: number; // المتبقي غير المسدد من بند الليرة
  excessPaidSYP: number; // الفائض من الليرة المسددة
  excessPaidSYPConvertedUSD: number; // تحويل فائض الليرة حصراً بسعر صرف الفاتورة
  allocatedToUSDPortionFromUSD: number; // المخصص لسداد بند الدولار من الدفعة الدولارية
  allocatedToUSDPortionFromExcessSYP: number; // المخصص لسداد بند الدولار من فائض الليرة
  remainingUSDPortionUnpaid: number; // المتبقي غير المسدد من بند الدولار
  finalRemainingDebtUSD: number; // الدين النهائي المتبقي على المشروع للمورد بالدولار
  finalSupplierCreditUSD: number; // الرصيد الدائن النهائي للمورد لصالح المشروع بالدولار
  finalRemainingDebtSYP?: number; // الدين النهائي المتبقي للمورد بالليرة السورية (مستقل)
  finalSupplierCreditSYP?: number; // الرصيد الدائن النهائي للمورد بالليرة السورية (مستقل)
  crossCurrencySettlement?: PurchaseCrossCurrencySettlement;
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
  discountSYP?: number; // خصم مستقل على أصناف الليرة
  discountUSD?: number; // خصم مستقل على أصناف الدولار
  finalTotal: number;
  finalTotalSYP?: number; // صافي الفاتورة بالليرة بعد خصم الليرة
  finalTotalUSD?: number; // صافي الفاتورة بالدولار بعد خصم الدولار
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
  remainingDebtUSD: number; // المتبقي ديناً للمورد بالدولار (مستقل في الوضع المستقل)
  supplierCreditUSD: number; // رصيد دائن للمورد / دفعة مقدمة بالدولار
  remainingDebtSYP?: number; // المتبقي ديناً للمورد بالليرة السورية (مستقل)
  supplierCreditSYP?: number; // رصيد دائن للمورد / دفعة مقدمة بالليرة السورية (مستقل)
  paymentAllocationMode?: PurchasePaymentAllocationMode;
  crossCurrencySettlement?: PurchaseCrossCurrencySettlement;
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
  paymentOriginalAmount?: number; // إجمالي المبلغ المستلم بالعملة الأصلية (بما فيه الجزء المخصص للفاتورة إن كان مرتبطاً بفاتورة)
  allocationUSD?: number; // المبلغ المخصص لسداد دين الدولار
  allocationSYP?: number; // المبلغ المخصص لسداد دين الليرة
  targetDebtCurrency?: Currency; // العملة المراد سدادها
  relatedInvoiceId?: string; // ربط بفاتورة البيع عند السداد المشترك أثناء إنشاء الفاتورة
  invoiceNumber?: string; // رقم فاتورة البيع المرتبطة
  includedInInvoiceCash?: boolean; // true = تم إدخال النقدية الكاملة في الصندوق عبر سجل الفاتورة لمنع الازدواجية
  allocatedToCurrentInvoice?: number; // المبلغ المخصص للفاتورة الحالية (بعملة الفاتورة)
  allocatedToCurrentInvoiceCurrency?: Currency;
  excessCreditAmount?: number;
  excessCreditCurrency?: Currency;
  notes?: string;
  createdAt: string;
}

export interface CustomerStatementPaymentDetails {
  paymentId?: string;
  invoiceId?: string;
  invoiceNumber?: string;
  originalAmount: number;
  originalCurrency: Currency;
  exchangeRate: number;
  paymentMethod: 'cash' | 'transfer';
  toCurrentInvoice: number;
  toCurrentInvoiceCurrency?: Currency;
  toOldUSD: number;
  toOldSYP: number;
  creditCreated: number;
  creditCreatedCurrency?: Currency;
  notes?: string;
}

export interface CustomerStatementRow {
  id: string;
  date: string;
  movementType: 'opening' | 'invoice' | 'payment' | 'invoice_split_payment' | 'credit_applied' | 'sales_return' | 'item_exchange';
  title: string;
  referenceNumber: string;
  invoiceId?: string;
  paymentId?: string;
  paymentMethod?: 'cash' | 'transfer';
  currency?: Currency;
  originalAmount?: number;
  exchangeRate?: number;
  sypDebit: number;
  sypCredit: number;
  usdDebit: number;
  usdCredit: number;
  balanceAfterSYP: number;
  balanceAfterUSD: number;
  creditAfterSYP: number;
  creditAfterUSD: number;
  subtotal?: number;
  discount?: number;
  hasDiscount?: boolean;
  allocationSummary?: string;
  paymentDetails?: CustomerStatementPaymentDetails;
  notes?: string;
}

export interface CustomerStatementSummary {
  customer: Customer;
  openingSYP: number;
  openingUSD: number;
  totalInvoicesCount: number;
  totalInvoicesSYP: number;
  totalInvoicesUSD: number;
  totalCashPaidSYP: number;
  totalCashPaidUSD: number;
  currentDebtSYP: number;
  currentDebtUSD: number;
  availableCreditSYP: number;
  availableCreditUSD: number;
  rows: CustomerStatementRow[];
}

// رصيد العميل الدائن (Customer Credit) الناتج عن دفعات زائدة أو مرتجعات أو تسويات محاسبية
export interface CustomerCredit {
  id: string;
  customerId: string;
  customerName: string;
  amount: number; // المبلغ الأصلي للرصيد الدائن
  remainingAmount: number; // المتبقي غير المستخدم
  currency: Currency; // SYP أو USD (محفوظة تاريخياً دون تحويل تلقائي)
  sourceType: 'payment_excess' | 'manual_adjustment' | 'invoice_return' | 'item_exchange';
  sourceReferenceId?: string; // e.g. customer_payment_id or sales_return_id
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
  movementType: 'opening' | 'purchase_invoice' | 'purchase' | 'payment' | 'currency_settlement' | 'purchase_return';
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
  paymentStatus?: 'paid' | 'accrued'; // 'paid' = مدفوع من الصندوق | 'accrued' = مصروف مستحق غير مدفوع
  paidDate?: string; // تاريخ السداد الفعلي للمصروف المستحق
  paidFromCash?: boolean; // هل خرج من الصندوق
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
  capitalKind?: 'original' | 'additional'; // تصنيف المساهمة: رأس مال أصلي | مساهمة رأسمالية إضافية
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
  | 'sales_return_refund'        // استرداد نقدي لمرتجع زبون
  | 'purchase_return_refund'     // استلام نقدي لمرتجع مورد
  | 'exchange_difference_cash'   // فرق استبدال أصناف نقداً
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
  isOpeningNonCash?: boolean; // رصيد مسحوبات افتتاحي سابق (لا يمس الصندوق)
  createdAt: string;
}

export type ActiveTab =
  | 'dashboard'
  | 'financial_valuation' // التقييم المالي الحقيقي وكشف الربح والخسارة الشامل
  | 'profits'             // قسم مستقل خاص بالأرباح
  | 'inventory_audit'     // الجرد اليومي الشامل / جرد رأس المال
  | 'physical_audit'      // الجرد الفعلي والمطابقة الدورية
  | 'smart_advisor'       // المستشار التجاري المحلي الذكي
  | 'usd_exchange'        // قسم شراء الدولار
  | 'partners'            // الشركاء ورأس المال والحسابات الجارية
  | 'cashbox'
  | 'sales'
  | 'purchases'
  | 'returns'             // سجل المرتجعات والاستبدالات الشامل
  | 'reports'             // تقارير المبيعات حسب المنتجات والعملاء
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
  supplierAdvancesSYP?: number;
  supplierAdvancesUSD?: number;
  supplierAdvancesInUSD?: number;
  customerCreditsSYP?: number;
  customerCreditsUSD?: number;
  customerCreditsInUSD?: number;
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
    partnerOpeningSYP?: number;
    partnerOpeningUSD?: number;
    partnerTotalWithdrawnUSD: number;
    abdallahCashSYP: number;
    abdallahCashUSD: number;
    abdallahGoodsSYP: number;
    abdallahGoodsUSD: number;
    abdallahOpeningSYP?: number;
    abdallahOpeningUSD?: number;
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
  openingAbdallahWithdrawalsSYP?: number;
  openingAbdallahWithdrawalsUSD?: number;
  openingPartnerWithdrawalsSYP?: number;
  openingPartnerWithdrawalsUSD?: number;
  openingWithdrawalsInUSD?: number;
  openingWithdrawalsList?: Array<{
    id: string;
    person: 'abdallah' | 'partner';
    personLabel: string;
    amount: number;
    currency: Currency;
    date: string;
    notes?: string;
  }>;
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
export type DebtAssetNature = 'none' | 'owned_asset' | 'expense_or_rental';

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
  assetNature?: DebtAssetNature; // تصنيف التزامات المعدات والمركبات (مثل الدواليب): دين عادي / مقابل أصل مملوك / تكلفة مركبة مستأجرة أو مصروف
  assetValueUSD?: number; // قيمة الأصل المملوك بالدولار إن وُجد
  assetValueSYP?: number; // قيمة الأصل المملوك بالليرة إن وُجد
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
  assetNature?: DebtAssetNature; // تصنيف التزامات المعدات والمركبات (مثل الدواليب)
  assetValueUSD?: number;
  assetValueSYP?: number;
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
  supplierAdvancesSYP?: number; // رصيد دائن / دفعات مقدمة لنا عند الموردين بالليرة (أصل)
  supplierAdvancesUSD?: number; // رصيد دائن / دفعات مقدمة لنا عند الموردين بالدولار (أصل)
  supplierAdvancesInUSD?: number; // إجمالي السلف لدى الموردين بالدولار
  equipmentAndFixedAssetsUSD?: number; // قيمة التجهيزات والأصول المملوكة للمشروع الممولة بديون/التزامات (مثل دواليب أو تجهيزات مملوكة)
  totalAssetsUSD: number; // إجمالي الموجودات بالدولار

  // 3. الالتزامات (Business Liabilities)
  supplierDebtSYP: number;
  supplierDebtUSD: number;
  supplierDebtInUSD: number;
  customerCreditsSYP?: number; // أرصدة دائنة للعملاء بالليرة (سلف/فوائض دفع - التزام)
  customerCreditsUSD?: number; // أرصدة دائنة للعملاء بالدولار (سلف/فوائض دفع - التزام)
  customerCreditsInUSD?: number; // إجمالي أرصدة العملاء الدائنة بالدولار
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
  openingWithdrawalsEquityOffsetUSD?: number; // أثر المسحوبات الافتتاحية غير النقدية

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
  abdallahOpeningWithdrawalsSYP?: number;
  abdallahOpeningWithdrawalsUSD?: number;
  abdallahTotalWithdrawalsUSD: number;

  partnerCashWithdrawalsSYP: number;
  partnerCashWithdrawalsUSD: number;
  partnerCashWithdrawalsInUSD: number;
  partnerGoodsWithdrawalsSYP: number;
  partnerGoodsWithdrawalsUSD: number;
  partnerGoodsWithdrawalsInUSD: number;
  partnerOpeningWithdrawalsSYP?: number;
  partnerOpeningWithdrawalsUSD?: number;
  partnerTotalWithdrawalsUSD: number;

  totalWithdrawalsUSD: number; // إجمالي السحوبات (عبدالله + الشريك)

  // 5. المصاريف التشغيلية (Operating Expenses - منعكسة في الصندوق ولا تخصم مرة أخرى من صافي الأصول)
  totalOperatingExpensesSYP: number;
  totalOperatingExpensesUSD: number;
  totalOperatingExpensesInUSD: number;
  accruedExpensesSYP?: number; // مصاريف مستحقة غير مدفوعة بالليرة (التزام)
  accruedExpensesUSD?: number; // مصاريف مستحقة غير مدفوعة بالدولار (التزام)
  accruedExpensesInUSD?: number; // إجمالي المصاريف المستحقة بالدولار
  specialExpensesSYP?: number;
  specialExpensesUSD?: number;
  specialExpensesInUSD?: number;
  creditEquipmentAndRentalExpensesInUSD?: number; // مصاريف أو تكلفة مركبة مستأجرة بالدين (تخفض الربح ولا تصنع أصلاً وهمياً)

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

// ----------------------------------------------------
// القسم 14: التقييم المالي الحقيقي للمشروع وكشف الربح والخسارة الشامل
// ----------------------------------------------------
export type ValuationStatus = 'profitable' | 'loss' | 'breakeven';
export type ValuationCompletenessStatus = 'complete' | 'incomplete';

export interface ValuationDrilldownRecord {
  id: string;
  title: string;
  date?: string;
  counterparty?: string;
  originalAmount?: number;
  originalCurrency?: Currency;
  equivalentUSD: number;
  category?: string;
  notes?: string;
}

export interface ValuationDrilldownGroup {
  key: string;
  title: string;
  subtitle?: string;
  totalUSD: number;
  items: ValuationDrilldownRecord[];
}

export interface PartialValuationInput {
  exchangeRate?: number | null;
  // Cash: must be explicitly known (not omitted/null) unless cashKnown === true
  cashUSD?: number | null;
  cashSYP?: number | null;
  cashTotalInUSD?: number | null;
  cashKnown?: boolean;
  // Inventory
  inventoryCostUSD?: number | null;
  inventoryCostSYP?: number | null;
  inventoryTotalInUSD?: number | null;
  // Receivables & Payables
  customerReceivablesUSD?: number | null;
  otherReceivablesUSD?: number | null;
  supplierAdvancesUSD?: number | null;
  supplierDebtsUSD?: number | null;
  otherPayablesUSD?: number | null;
  accruedExpensesUSD?: number | null;
  customerCreditsUSD?: number | null;
  // Optional shortcut: precomputed netAssetsUSD when evaluating direct financial balance
  netAssetsUSD?: number | null;
  // Capital & Withdrawals
  paidCapitalUSD?: number | null;
  additionalCapitalUSD?: number | null;
  capitalRepaidUSD?: number | null;
  ownerWithdrawalsUSD?: number | null;
  partnerWithdrawalsUSD?: number | null;
  totalWithdrawalsUSD?: number | null;
  // Optional uncapitalized opening balance equity offset
  uncapitalizedOpeningEquityUSD?: number | null;
}

export interface FinancialValuationSnapshotResult {
  completeness: ValuationCompletenessStatus;
  missingFields: string[];
  missingFieldLabelsAr: string[];
  message: string;
  exchangeRate: number;
  totalAssetsUSD: number | null;
  totalLiabilitiesUSD: number | null;
  netProjectWorthUSD: number | null;
  netProjectWorthSYP: number | null;
  totalPaidCapitalUSD: number | null;
  totalWithdrawalsUSD: number | null;
  cumulativeProfitLossUSD: number | null;
  cumulativeProfitLossSYP: number | null;
  roiPercent: number | null;
  status: ValuationStatus | null;
  statusLabelAr: string;
}

export interface InventoryAuditComparisonRow {
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  systemPieces: number;
  actualCountedPieces: number | null;
  variancePieces: number;
  costCurrency: Currency;
  unitCost: number;
  systemCostUSD: number;
  actualCostUSD: number | null;
  varianceCostUSD: number;
  hasPhysicalAudit: boolean;
  lastAuditDate?: string;
}

export interface TrueFinancialValuationReport {
  timestamp: string;
  asOfDate: string;
  exchangeRate: number;
  defaultSettingsExchangeRate: number;
  completeness: ValuationCompletenessStatus;
  missingFields: string[];
  missingFieldLabelsAr: string[];
  completenessMessage: string;
  dataWarningsAr?: string[];

  // 1. النتيجة الرئيسية (Main Result)
  mainResult: {
    status: ValuationStatus;
    statusLabelAr: 'المشروع رابح' | 'المشروع خاسر' | 'المشروع متعادل';
    cumulativeProfitLossUSD: number;
    cumulativeProfitLossSYP: number;
    profitMarginOnCapitalPercent: number | null;
    netProjectWorthUSD: number;
    netProjectWorthSYP: number;
    totalAssetsUSD: number;
    totalLiabilitiesUSD: number;
    netInvestedCapitalUSD: number;
    uncapitalizedOpeningEquityUSD: number;
    totalWithdrawalsUSD: number;
  };

  // 2. الموجودات / الأصول (Assets Breakdown)
  assets: {
    cashUSD: number;
    cashSYP: number;
    cashSYPInUSD: number;
    cashTotalInUSD: number;
    inventoryCostUSD: number;
    inventoryCostSYP: number;
    inventoryCostSYPInUSD: number;
    inventoryTotalCostInUSD: number;
    inventorySystemTotalCostInUSD: number;
    inventoryPhysicalAuditLastDate?: string;
    inventoryPhysicalCountedCostInUSD: number | null;
    inventoryPhysicalVarianceUSD: number;
    customerReceivablesSYP: number;
    customerReceivablesUSD: number;
    customerReceivablesInUSD: number;
    otherAndPersonalReceivablesSYP: number;
    otherAndPersonalReceivablesUSD: number;
    otherAndPersonalReceivablesInUSD: number;
    supplierAdvancesSYP: number;
    supplierAdvancesUSD: number;
    supplierAdvancesInUSD: number;
    equipmentAndFixedAssetsUSD?: number;
    totalAssetsUSD: number;
    totalAssetsSYP: number;
  };

  // 3. الالتزامات (Liabilities Breakdown)
  liabilities: {
    supplierDebtUSD: number;
    supplierDebtSYP: number;
    supplierDebtSYPInUSD: number;
    supplierDebtInUSD: number;
    otherAndPersonalPayablesSYP: number;
    otherAndPersonalPayablesUSD: number;
    otherAndPersonalPayablesInUSD: number;
    accruedExpensesSYP: number;
    accruedExpensesUSD: number;
    accruedExpensesInUSD: number;
    customerCreditsSYP: number;
    customerCreditsUSD: number;
    customerCreditsInUSD: number;
    totalLiabilitiesUSD: number;
    totalLiabilitiesSYP: number;
  };

  // 4. رأس المال والمسحوبات (Capital & Drawings Breakdown)
  capitalAndWithdrawals: {
    originalCapitalUSD: number;
    additionalCapitalUSD: number;
    capitalRepaymentsUSD: number;
    netPaidCapitalUSD: number;
    uncapitalizedOpeningEquityUSD: number;
    abdallahCashSYP: number;
    abdallahCashUSD: number;
    abdallahGoodsSYP: number;
    abdallahGoodsUSD: number;
    abdallahOpeningSYP: number;
    abdallahOpeningUSD: number;
    abdallahTotalWithdrawalsUSD: number;
    partnerName: string;
    partnerCashSYP: number;
    partnerCashUSD: number;
    partnerGoodsSYP: number;
    partnerGoodsUSD: number;
    partnerOpeningSYP: number;
    partnerOpeningUSD: number;
    partnerTotalWithdrawalsUSD: number;
    totalWithdrawalsUSD: number;
  };

  // 5. تحليل الربح والخسارة (Profit Analysis Breakdown)
  profitBreakdown: {
    grossSalesRevenueUSD: number;
    fifoCogsUSD: number;
    grossSalesProfitUSD: number;
    paidExpensesSYP: number;
    paidExpensesUSD: number;
    paidExpensesInUSD: number;
    accruedExpensesSYP: number;
    accruedExpensesUSD: number;
    accruedExpensesInUSD: number;
    specialExpensesSYP: number;
    specialExpensesUSD: number;
    specialExpensesInUSD: number;
    creditEquipmentAndRentalExpensesInUSD?: number;
    totalExpensesInUSD: number;
    operatingProfitUSD: number;
    inventoryAuditImpactUSD: number;
    cashAuditImpactUSD: number;
    totalAuditImpactUSD: number;
    explicitFxEffectUSD: number;
    fxDetails: {
      cashSypFxEffectUSD: number;
      customerReceivablesSypFxEffectUSD: number;
      supplierPayablesSypFxEffectUSD: number;
      inventorySypFxEffectUSD: number;
      otherDebtsSypFxEffectUSD: number;
      usdPurchasesFxEffectUSD: number;
      crossCurrencySettlementFxEffectUSD: number;
    };
    invoiceDiscountsAndResidualUSD: number;
    analyzedTotalProfitUSD: number;
    excludedNonProjectDebtsCount: number;
  };

  // مقارنة المخزون الدفتري vs الجرد الفعلي (بسعر التكلفة التاريخي فقط)
  inventoryComparison: InventoryAuditComparisonRow[];

  // تفاصيل تتبع الأرقام (Drill-Down Lists)
  drilldowns: Record<string, ValuationDrilldownGroup>;
}

// سجل حركة المنتج الزمني الدقيق
export interface ProductMovementEntry {
  id: string;
  date: string;
  movementType: 'opening' | 'purchase' | 'sale' | 'withdrawal' | 'sales_return' | 'purchase_return' | 'exchange_in' | 'exchange_out';
  title: string;
  referenceNumber?: string;
  counterpartyName?: string;
  invoiceId?: string;
  purchaseInvoiceId?: string;
  piecesIn: number;
  piecesOut: number;
  cartons: number;
  loosePieces: number;
  unitPriceOrCost?: number;
  currency?: Currency;
  runningPiecesBalance: number;
  runningCartonsBalance: number;
  runningLooseBalance: number;
  notes?: string;
}

// تقارير المبيعات المتقدمة: منتج -> عملاء
export interface ProductSalesReportRow {
  key: string;
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  customerId: string;
  customerName: string;
  customerShop?: string;
  totalCartons: number;
  totalLoosePieces: number;
  totalNormalizedPieces: number;
  invoiceCount: number;
  totalSalesSYP: number;
  totalSalesUSD: number;
  paidSYP: number;
  paidUSD: number;
  invoices: Invoice[];
}

export interface ProductSalesReportSummary {
  rows: ProductSalesReportRow[];
  totalCartons: number;
  totalLoosePieces: number;
  totalNormalizedPieces: number;
  totalInvoicesCount: number;
  uniqueCustomersCount: number;
  totalSalesSYP: number;
  totalSalesUSD: number;
  totalPaidSYP: number;
  totalPaidUSD: number;
}

// تقارير مشتريات العميل حسب المنتجات
export interface CustomerPurchasesReportRow {
  key: string;
  customerId: string;
  customerName: string;
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  totalCartons: number;
  totalLoosePieces: number;
  totalNormalizedPieces: number;
  invoiceCount: number;
  totalSalesSYP: number;
  totalSalesUSD: number;
  paidSYP: number;
  paidUSD: number;
  invoices: Invoice[];
}

export interface CustomerPurchasesReportSummary {
  customerId: string;
  customerName: string;
  rows: CustomerPurchasesReportRow[];
  totalCartons: number;
  totalLoosePieces: number;
  totalNormalizedPieces: number;
  totalInvoicesCount: number;
  totalSalesSYP: number;
  totalSalesUSD: number;
  totalPaidSYP: number;
  totalPaidUSD: number;
}

// ----------------------------------------------------
// القسم 15: نظام المرتجعات الحقيقي (مرتجع زبون + مرتجع مورد + استبدال أصناف)
// ----------------------------------------------------
export type ReturnSettlementMethod = 'reduce_debt' | 'cash_refund' | 'credit';
export type ReturnStatus = 'completed' | 'cancelled';

export interface SalesReturnItem {
  originalItemIndex?: number;
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  cartonsReturned: number;
  piecesReturned: number;
  totalPiecesReturned: number;
  unitPricePerCarton: number;
  unitPricePerPiece: number;
  itemReturnTotal: number;
  isResalable: boolean; // true = يعود للمخزون الصالح، false = تالف/منتهي لا يعود للمخزون الصالح
  costTotalInInvoiceCurrency: number; // التكلفة التاريخية المستردة بعملة الفاتورة
  costTotalUSD: number; // التكلفة التاريخية المستردة بالدولار
  restoredBatches?: Array<{ batchId: string; pieces: number }>;
  createdBatchId?: string;
}

export interface SalesReturn {
  id: string;
  operationNumber: string; // e.g., RET-S-0001
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerShop?: string;
  date: string;
  currency: Currency;
  exchangeRate: number;
  isFixedUSD?: boolean;
  fixedExchangeRate?: number;
  totalReturnAmount: number; // إجمالي قيمة المرتجع بعملة الفاتورة
  totalReturnUSD: number; // القيمة بالدولار (معتمدة لتسوية الدين الثابت بالدولار والتقييم)
  totalRestoredCostUSD: number; // تكلفة البضاعة الصالحة العائدة للمخزون بالدولار
  settlementMethod: ReturnSettlementMethod;
  debtReductionAmount: number; // المبلغ المخفوض فعلياً من دين العميل (بعملة الدين المعتمدة)
  debtReductionCurrency: Currency;
  cashRefundAmount: number; // المبلغ المسترد نقداً من الصندوق
  cashRefundCurrency: Currency;
  creditCreatedAmount: number; // المبلغ المضاف كرصيد دائن للعميل
  creditCreatedId?: string;
  status: ReturnStatus;
  reason?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  items: SalesReturnItem[];
}

export interface PurchaseReturnItem {
  originalItemIndex?: number;
  productId: string;
  productName: string;
  unit: string;
  piecesPerCarton: number;
  cartonsReturned: number;
  piecesReturned: number;
  totalPiecesReturned: number;
  costPerCarton: number;
  currency: Currency; // SYP أو USD
  itemReturnTotal: number; // بعملة البند الأصلية
  itemReturnUSD: number;
  deductedBatches?: Array<{ batchId: string; pieces: number }>;
}

export interface PurchaseReturn {
  id: string;
  operationNumber: string; // e.g., RET-P-0001
  purchaseInvoiceId: string;
  purchaseInvoiceNumber: string;
  supplierId: string;
  supplierName: string;
  supplierCompany?: string;
  date: string;
  exchangeRate: number;
  totalReturnSYP: number;
  totalReturnUSD: number;
  totalReturnEquivalentUSD: number;
  settlementMethod: ReturnSettlementMethod;
  debtReductionSYP: number;
  debtReductionUSD: number;
  cashRefundSYP: number;
  cashRefundUSD: number;
  supplierCreditSYP: number;
  supplierCreditUSD: number;
  status: ReturnStatus;
  reason?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  items: PurchaseReturnItem[];
}

export type ExchangeDifferenceSettlement =
  | 'settled'
  | 'cash_in'
  | 'customer_debt'
  | 'cash_refund'
  | 'reduce_debt'
  | 'customer_credit';

export interface ItemExchange {
  id: string;
  operationNumber: string; // e.g., EXC-0001
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerShop?: string;
  date: string;
  currency: Currency;
  exchangeRate: number;
  isFixedUSD?: boolean;
  fixedExchangeRate?: number;
  originalItemIndex?: number;
  // Returned item details
  returnedProductId: string;
  returnedProductName: string;
  returnedUnit: string;
  returnedPiecesPerCarton: number;
  returnedCartons: number;
  returnedPieces: number;
  returnedTotalPieces: number;
  returnedUnitPrice: number;
  returnedTotalAmount: number;
  returnedTotalUSD: number;
  returnedIsResalable: boolean;
  returnedRestoredCostUSD: number;
  returnedRestoredBatches?: Array<{ batchId: string; pieces: number }>;
  returnedCreatedBatchId?: string;
  // Replacement item details
  replacementProductId: string;
  replacementProductName: string;
  replacementUnit: string;
  replacementPiecesPerCarton: number;
  replacementCartons: number;
  replacementPieces: number;
  replacementTotalPieces: number;
  replacementUnitPrice: number;
  replacementTotalAmount: number;
  replacementTotalUSD: number;
  replacementCostInCurrency: number;
  replacementCostUSD: number;
  replacementConsumedBatches?: Array<{ batchId: string; pieces: number }>;
  // Net price difference (replacement - returned)
  // > 0 => Customer owes center; < 0 => Center owes customer
  netDifference: number;
  netDifferenceUSD: number;
  settlementMethod: ExchangeDifferenceSettlement;
  debtAdjustmentAmount: number; // + adds debt, - reduces debt
  debtAdjustmentCurrency: Currency;
  cashFlowAmount: number; // + in to cashbox, - out of cashbox
  cashFlowCurrency: Currency;
  creditCreatedAmount: number;
  creditCreatedId?: string;
  status: ReturnStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}


