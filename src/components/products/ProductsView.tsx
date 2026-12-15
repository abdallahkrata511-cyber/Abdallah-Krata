import React, { useState, useMemo } from 'react';
import {
  Package,
  Plus,
  Search,
  Edit2,
  Trash2,
  Boxes,
  DollarSign,
  Layers,
  ArrowUpDown,
  Check,
  AlertTriangle,
  Eye,
  History,
  ArrowDownRight,
  ArrowUpRight,
  Repeat,
} from 'lucide-react';
import { Product, AppSettings, Currency } from '../../types';
import { LocalDatabase } from '../../services/db';
import { CurrencyBadge } from '../common/CurrencyBadge';
import { NumberInput } from '../common/NumberInput';
import { Modal } from '../common/Modal';
import { ConfirmDeleteModal } from '../common/ConfirmDeleteModal';
import { ViewHeader } from '../common/ViewHeader';

interface ProductsViewProps {
  products: Product[];
  settings: AppSettings;
  onAddProduct: (product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => void;
  onUpdateProduct: (product: Product) => void;
  onDeleteProduct: (productId: string) => void;
  onUpdateStock: (productId: string, newTotalPieces: number) => void;
  isAddModalOpenInitially?: boolean;
  onCloseInitialModal?: () => void;
}

export const ProductsView: React.FC<ProductsViewProps> = ({
  products,
  settings,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onUpdateStock,
  isAddModalOpenInitially = false,
  onCloseInitialModal,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(isAddModalOpenInitially);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deleteProductTarget, setDeleteProductTarget] = useState<Product | null>(null);

  // Quick Stock adjustment modal
  const [stockAdjustProduct, setStockAdjustProduct] = useState<Product | null>(null);
  const [stockCartons, setStockCartons] = useState(0);
  const [stockLoosePieces, setStockLoosePieces] = useState(0);

  // Form State
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [piecesPerCarton, setPiecesPerCarton] = useState(0);
  const [costCurrency, setCostCurrency] = useState<Currency>('USD');
  const [purchaseCost, setPurchaseCost] = useState(0);
  const [defaultSellingPrice, setDefaultSellingPrice] = useState<number>(0);
  const [defaultSellingPriceCurrency, setDefaultSellingPriceCurrency] = useState<Currency>('USD');
  const [initialStockCartons, setInitialStockCartons] = useState(0);
  const [initialStockLoose, setInitialStockLoose] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const rate = settings.exchangeRate || 15000;

  const handleOpenAdd = () => {
    setEditingProduct(null);
    setName('');
    setUnit('');
    setPiecesPerCarton(0);
    setCostCurrency('USD');
    setPurchaseCost(0);
    setDefaultSellingPrice(0);
    setDefaultSellingPriceCurrency('USD');
    setInitialStockCartons(0);
    setInitialStockLoose(0);
    setFormError(null);
    setIsSubmitting(false);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (p: Product) => {
    setEditingProduct(p);
    setName(p.name);
    setUnit(p.unit || '');
    setPiecesPerCarton(p.piecesPerCarton || 0);
    setCostCurrency(p.costCurrency || 'USD');
    setPurchaseCost(p.purchaseCost || 0);
    setDefaultSellingPrice(p.defaultSellingPrice || p.sellingPrice || 0);
    setDefaultSellingPriceCurrency(p.defaultSellingPriceCurrency || p.sellingPriceCurrency || p.costCurrency || 'USD');

    const ppc = p.piecesPerCarton || 1;
    setInitialStockCartons(Math.floor(p.totalPiecesInStock / ppc));
    setInitialStockLoose(p.totalPiecesInStock % ppc);
    setFormError(null);
    setIsSubmitting(false);
    setIsModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!name.trim()) {
      setFormError('يرجى إدخال اسم المنتج');
      return;
    }
    if (piecesPerCarton <= 0) {
      setFormError('يرجى إدخال عدد القطع داخل العبوة (أكبر من 0)');
      return;
    }
    setFormError(null);
    setIsSubmitting(true);

    const ppc = Math.round(piecesPerCarton);
    const resolvedUnit = unit.trim() || 'كرتونة';
    const totalPieces = initialStockCartons * ppc + initialStockLoose;

    if (editingProduct) {
      onUpdateProduct({
        ...editingProduct,
        name: name.trim(),
        unit: resolvedUnit,
        piecesPerCarton: ppc,
        costCurrency,
        purchaseCost,
        defaultSellingPrice,
        defaultSellingPriceCurrency,
        sellingPrice: defaultSellingPrice,
        sellingPriceCurrency: defaultSellingPriceCurrency,
        totalPiecesInStock: totalPieces,
      });
    } else {
      onAddProduct({
        name: name.trim(),
        unit: resolvedUnit,
        piecesPerCarton: ppc,
        costCurrency,
        purchaseCost,
        defaultSellingPrice,
        defaultSellingPriceCurrency,
        sellingPrice: defaultSellingPrice,
        sellingPriceCurrency: defaultSellingPriceCurrency,
        totalPiecesInStock: totalPieces,
      });
    }

    setIsModalOpen(false);
    setIsSubmitting(false);
    if (onCloseInitialModal) onCloseInitialModal();
  };

  const handleOpenStockAdjust = (p: Product) => {
    setStockAdjustProduct(p);
    const ppc = p.piecesPerCarton || 1;
    setStockCartons(Math.floor(p.totalPiecesInStock / ppc));
    setStockLoosePieces(p.totalPiecesInStock % ppc);
  };

  const handleSaveStockAdjust = () => {
    if (!stockAdjustProduct) return;
    const ppc = stockAdjustProduct.piecesPerCarton || 1;
    const newTotal = stockCartons * ppc + stockLoosePieces;
    onUpdateStock(stockAdjustProduct.id, newTotal);
    setStockAdjustProduct(null);
  };

  // Cost breakdown & movement history modal
  const [viewingProduct, setViewingProduct] = useState<Product | null>(null);
  const [viewingTab, setViewingTab] = useState<'details' | 'movement'>('details');

  const productMovements = useMemo(() => {
    if (!viewingProduct) return [];
    return LocalDatabase.getProductMovementHistory(viewingProduct.id);
  }, [viewingProduct, products]);

  // Fast search with Arabic normalization
  const filteredProducts = useMemo(() => {
    const activeProducts = products.filter((p) => !p.isArchived);
    if (!searchQuery.trim()) return activeProducts;
    const clean = searchQuery
      .trim()
      .toLowerCase()
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي');

    return activeProducts.filter((p) => {
      const pName = p.name
        .toLowerCase()
        .replace(/[أإآ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي');
      return pName.includes(clean);
    });
  }, [products, searchQuery]);

  // Calculations for costs in form preview
  const calculatedCartonSYP =
    costCurrency === 'USD' ? purchaseCost * rate : purchaseCost;
  const calculatedCartonUSD =
    costCurrency === 'USD' ? purchaseCost : purchaseCost / rate;
  const calculatedPieceSYP =
    calculatedCartonSYP / Math.max(1, piecesPerCarton);
  const calculatedPieceUSD =
    calculatedCartonUSD / Math.max(1, piecesPerCarton);

  return (
    <div className="space-y-4 pb-20 font-display">
      {/* Header & Add Button */}
      <ViewHeader
        title="المنتجات والمخزون الغذائي"
        subtitle="إدارة أصناف المواد الغذائية، تكاليف الشراء بالدولار/الليرة، وجرد الكراتين والقطع."
        icon={Package}
        actionButton={{
          label: 'إضافة منتج جديد',
          icon: Plus,
          onClick: handleOpenAdd,
        }}
      />

      {/* Search Bar */}
      <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-3.5 flex items-center pointer-events-none text-slate-400">
          <Search className="w-5 h-5 stroke-[2.2]" />
        </div>
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="البحث السريع بالاسم أو الحروف الأولى (مثلاً: زيت، سكر، تونة)..."
          className="w-full h-12 pr-11 pl-4 rounded-2xl glass-input text-sm font-display transition"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute inset-y-0 left-0 pl-3 flex items-center text-xs font-bold text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer font-display"
          >
            مسح
          </button>
        )}
      </div>

      {/* Products Grid */}
      {filteredProducts.length === 0 ? (
        <div className="p-8 text-center glass-card rounded-2xl border border-slate-200 dark:border-cyan-500/20 shadow-sm text-slate-500 dark:text-slate-400">
          <Package className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-600 mb-2" />
          <p className="font-bold text-sm text-slate-700 dark:text-slate-200">لا توجد منتجات مطابقة للبحث</p>
          <p className="text-xs text-slate-400 mt-1">تأكد من كتابة الاسم أو أضف صنفاً جديداً</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredProducts.map((product) => {
            const ppc = product.piecesPerCarton || 1;
            const cartonsInStock = Math.floor(product.totalPiecesInStock / ppc);
            const loosePiecesInStock = product.totalPiecesInStock % ppc;
            const isLowStock = product.totalPiecesInStock < ppc * 2;

            // Auto calculations
            const cartonCostSYP =
              product.costCurrency === 'USD'
                ? product.purchaseCost * rate
                : product.purchaseCost;
            const pieceCostSYP = cartonCostSYP / ppc;
            const pieceCostUSD =
              (product.costCurrency === 'USD'
                ? product.purchaseCost
                : product.purchaseCost / rate) / ppc;

            return (
              <div
                key={product.id}
                className={`glass-card rounded-2xl border shadow-sm p-4 flex flex-col justify-between transition hover:shadow-md ${
                  isLowStock
                    ? 'border-amber-300 dark:border-amber-500/40'
                    : 'border-slate-200 dark:border-cyan-500/20'
                }`}
              >
                {/* Product Header */}
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-black text-base text-slate-900 dark:text-slate-100 leading-snug">
                        {product.name}
                      </h3>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
                        <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800/80 rounded text-slate-700 dark:text-slate-300 font-semibold">
                          {product.unit || 'كرتونة'}
                        </span>
                        <span>•</span>
                        <span className="font-bold text-cyan-600 dark:text-cyan-400">
                          {ppc} قطعة بالكرتونة
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setViewingProduct(product);
                          setViewingTab('movement');
                        }}
                        className="p-1.5 text-slate-400 hover:text-cyan-500 hover:bg-cyan-50 dark:hover:bg-cyan-950/50 rounded-lg transition cursor-pointer"
                        title="سجل حركة المنتج"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setViewingProduct(product);
                          setViewingTab('details');
                        }}
                        className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition cursor-pointer"
                        title="تفاصيل التكلفة وسعر الصرف"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(product)}
                        className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded-lg transition cursor-pointer"
                        title="تعديل"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteProductTarget(product)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition cursor-pointer"
                        title="حذف المنتج"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Stock Display */}
                  <div className="mt-3 p-2.5 rounded-xl glass-subcard flex items-center justify-between">
                    <div>
                      <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block">المخزون الحالي:</span>
                      <div className="flex items-baseline gap-1 mt-0.5">
                        <span className="text-lg font-black text-slate-900 dark:text-white font-mono">
                          {cartonsInStock}
                        </span>
                        <span className="text-xs font-bold text-slate-600 dark:text-slate-300">{product.unit}</span>
                        {loosePiecesInStock > 0 && (
                          <span className="text-xs font-bold text-sky-600 dark:text-cyan-400 mr-1.5">
                            و {loosePiecesInStock} قطعة
                          </span>
                        )}
                        <span className="text-[10px] text-slate-400 font-mono mr-1">
                          ({product.totalPiecesInStock} قطعة)
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenStockAdjust(product)}
                      className="px-2.5 py-1.5 btn-glass-secondary hover:border-cyan-400/50 text-sky-700 dark:text-cyan-300 text-xs rounded-xl transition cursor-pointer"
                    >
                      تعديل الجرد
                    </button>
                  </div>

                  {/* Pricing Breakdown: Carton cost + Pieces per carton + Single piece cost + Currency + Exchange rate */}
                  <div className="mt-3 p-2.5 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 rounded-xl space-y-2 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">
                          تكلفة الكرتونة:
                        </span>
                        <div className="mt-0.5 flex items-baseline gap-1">
                          <CurrencyBadge
                            amount={product.purchaseCost}
                            currency={product.costCurrency}
                            size="sm"
                          />
                        </div>
                        {product.costCurrency === 'USD' ? (
                          <span className="text-[10px] text-blue-600 dark:text-blue-400 font-mono block mt-0.5">
                            ≈ {cartonCostSYP.toLocaleString('en-US')} ل.س
                          </span>
                        ) : (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono block mt-0.5">
                            ≈ ${(product.purchaseCost / rate).toFixed(2)}
                          </span>
                        )}
                      </div>

                      <div>
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 block">
                          تكلفة القطعة الواحدة:
                        </span>
                        <div className="mt-0.5 flex items-baseline gap-1">
                          <CurrencyBadge
                            amount={product.costCurrency === 'USD' ? pieceCostUSD : pieceCostSYP}
                            currency={product.costCurrency}
                            size="sm"
                          />
                        </div>
                        {product.costCurrency === 'USD' ? (
                          <span className="text-[10px] text-blue-600 dark:text-blue-400 font-mono block mt-0.5">
                            ≈ {Math.round(pieceCostSYP).toLocaleString('en-US')} ل.س
                          </span>
                        ) : (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-mono block mt-0.5">
                            ≈ ${(pieceCostUSD).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Default Selling Price Display (Requirement 4 & 5) */}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700/80 flex justify-between items-center text-xs">
                      <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                        سعر البيع المسبق:
                      </span>
                      <span className="font-mono font-black text-emerald-600 dark:text-emerald-400">
                        {product.defaultSellingPrice && product.defaultSellingPrice > 0 ? (
                          `${product.defaultSellingPrice.toLocaleString('en-US')} ${product.defaultSellingPriceCurrency || product.costCurrency}`
                        ) : (
                          <span className="text-[10px] text-slate-400 font-normal">غير محدد</span>
                        )}
                      </span>
                    </div>

                    {/* Currency & Exchange Rate Bar */}
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-1">
                        <span className="text-slate-400">عملة التكلفة:</span>
                        <span className="font-bold text-indigo-700 dark:text-indigo-300 font-mono">
                          {product.costCurrency === 'USD' ? '$ دولار' : 'ل.س ليرة'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        <span>الصرف:</span>
                        <span className="font-bold text-slate-700 dark:text-slate-300">$1 = {rate.toLocaleString('en-US')}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {isLowStock && (
                  <div className="mt-2 text-[11px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>تنبيه: المخزون منخفض، يرجى طلب شحنة جديدة</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Product Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          if (onCloseInitialModal) onCloseInitialModal();
        }}
        title={editingProduct ? 'تعديل بيانات المنتج' : 'إضافة منتج غذائي جديد'}
        subtitle="أدخل تفاصيل العبوة وتكلفة الشراء لحساب تكلفة القطعة تلقائياً"
      >
        <form onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300 rounded-xl text-xs font-bold">
              ⚠️ {formError}
            </div>
          )}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              اسم المنتج *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: زيت دوار الشمس 1 لتر، سكر أبيض، تونة 160غ..."
              className="w-full h-11 px-3 glass-input rounded-xl text-sm font-semibold"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                الوحدة / العبوة
              </label>
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="كرتونة، طرد، شوال، صندوق..."
                className="w-full h-11 px-3 glass-input rounded-xl text-sm font-semibold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                عدد القطع داخل العبوة *
              </label>
              <NumberInput
                value={piecesPerCarton}
                onChange={(val) => setPiecesPerCarton(Math.max(0, Math.round(val)))}
                min={0}
                step={1}
                showStepper
              />
            </div>
          </div>

          {/* Cost of Purchase & Currency */}
          <div className="p-3.5 glass-subcard rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                تكلفة شراء {unit || 'الكرتونة'}:
              </label>

              {/* Currency Toggle for Purchase Cost */}
              <div className="flex items-center bg-slate-200 dark:bg-slate-800 p-0.5 rounded-lg text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setCostCurrency('USD')}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    costCurrency === 'USD'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  $ دولار
                </button>
                <button
                  type="button"
                  onClick={() => setCostCurrency('SYP')}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    costCurrency === 'SYP'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  ل.س سوري
                </button>
              </div>
            </div>

            <NumberInput
              value={purchaseCost}
              onChange={(val) => setPurchaseCost(val)}
              min={0}
              step={costCurrency === 'USD' ? 0.5 : 1000}
              placeholder="أدخل تكلفة الشراء..."
            />

            {/* Live Auto Calculation Box */}
            <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-[10px]">تكلفة الكرتونة:</span>
                <span className="font-bold text-slate-900 dark:text-white font-mono">
                  {costCurrency === 'USD'
                    ? `${purchaseCost} $ ≈ ${calculatedCartonSYP.toLocaleString('en-US')} ل.س`
                    : `${purchaseCost.toLocaleString('en-US')} ل.س`}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400 block text-[10px]">تكلفة القطعة تلقائياً:</span>
                <span className="font-bold text-sky-700 dark:text-cyan-400 font-mono">
                  {costCurrency === 'USD'
                    ? `${calculatedPieceUSD.toFixed(2)} $ ≈ ${Math.round(calculatedPieceSYP).toLocaleString('en-US')} ل.س`
                    : `${Math.round(calculatedPieceSYP).toLocaleString('en-US')} ل.س`}
                </span>
              </div>
            </div>
          </div>

          {/* Default Selling Price */}
          <div className="p-3.5 bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-500/30 rounded-2xl space-y-2">
            <div className="flex justify-between items-center">
              <label className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                سعر البيع المسبق (الافتراضي للفاتورة):
              </label>
              <div className="flex bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-700 p-0.5 rounded-lg text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setDefaultSellingPriceCurrency('USD')}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    defaultSellingPriceCurrency === 'USD'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  $ دولار
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultSellingPriceCurrency('SYP')}
                  className={`px-3 py-1 rounded-md transition cursor-pointer ${
                    defaultSellingPriceCurrency === 'SYP'
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  ل.س سوري
                </button>
              </div>
            </div>

            <NumberInput
              value={defaultSellingPrice}
              onChange={(val) => setDefaultSellingPrice(val)}
              min={0}
              step={defaultSellingPriceCurrency === 'USD' ? 0.5 : 1000}
              placeholder="حدد سعر البيع المسبق للكرتونة..."
            />
            <p className="text-[11px] text-emerald-800 dark:text-emerald-300 leading-relaxed">
              * هذا السعر يتم تعبئته تلقائياً عند إضافة الصنف لفاتورة البيع، ويمكنك تعديله داخل الفاتورة بكل مرونة دون تغيير السعر المسبق للمنتج.
            </p>
          </div>

          {/* Initial Stock */}
          <div className="p-3.5 bg-sky-50/70 dark:bg-cyan-950/25 border border-sky-200 dark:border-cyan-500/25 rounded-2xl space-y-2">
            <span className="text-xs font-black text-sky-900 dark:text-cyan-200 block">
              الكمية المتوفرة في المستودع حالياً:
            </span>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  عدد {unit || 'الكراتين'}
                </label>
                <NumberInput
                  value={initialStockCartons}
                  onChange={(val) => setInitialStockCartons(Math.max(0, Math.round(val)))}
                  min={0}
                  showStepper
                />
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-400 block mb-1">
                  قطع فردية إضافية
                </label>
                <NumberInput
                  value={initialStockLoose}
                  onChange={(val) => setInitialStockLoose(Math.max(0, Math.round(val)))}
                  min={0}
                  max={piecesPerCarton > 0 ? piecesPerCarton - 1 : 0}
                  showStepper
                />
              </div>
            </div>
            <p className="text-[11px] text-sky-800 dark:text-cyan-300 font-mono text-center pt-1">
              الإجمالي: {initialStockCartons * piecesPerCarton + initialStockLoose} قطعة
            </p>
          </div>

          {/* Submit Button */}
          <div className="pt-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-3 btn-neon-primary rounded-xl transition active:scale-95 text-base disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting ? 'جاري الحفظ...' : editingProduct ? 'حفظ التعديلات' : 'إضافة المنتج إلى المستودع'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Quick Stock Adjustment Modal */}
      {stockAdjustProduct && (
        <Modal
          isOpen={!!stockAdjustProduct}
          onClose={() => setStockAdjustProduct(null)}
          title={`تعديل جرد: ${stockAdjustProduct.name}`}
          subtitle="تعديل الكمية الفعلية المتوفرة في المستودع"
        >
          <div className="space-y-4">
            <div className="p-3 glass-subcard rounded-xl text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">العبوة:</span>
                <span className="font-bold text-slate-900 dark:text-white">{stockAdjustProduct.unit}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 dark:text-slate-400">عدد القطع في العبوة:</span>
                <span className="font-bold text-slate-900 dark:text-white">{stockAdjustProduct.piecesPerCarton} قطعة</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  عدد {stockAdjustProduct.unit}
                </label>
                <NumberInput
                  value={stockCartons}
                  onChange={(v) => setStockCartons(Math.max(0, Math.round(v)))}
                  min={0}
                  showStepper
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  قطع فردية إضافية
                </label>
                <NumberInput
                  value={stockLoosePieces}
                  onChange={(v) => setStockLoosePieces(Math.max(0, Math.round(v)))}
                  min={0}
                  showStepper
                />
              </div>
            </div>

            <div className="p-3 bg-sky-50 dark:bg-cyan-950/30 border border-sky-200 dark:border-cyan-500/30 text-sky-900 dark:text-cyan-200 rounded-xl text-center text-xs font-bold">
              إجمالي القطع بعد التعديل:{' '}
              <span className="font-mono text-base font-black text-sky-700 dark:text-cyan-300">
                {stockCartons * (stockAdjustProduct.piecesPerCarton || 1) + stockLoosePieces}
              </span>{' '}
              قطعة
            </div>

            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={handleSaveStockAdjust}
                className="flex-1 py-3 btn-neon-primary rounded-xl transition active:scale-95 text-sm cursor-pointer"
              >
                تثبيت الجرد الجديد
              </button>
              <button
                type="button"
                onClick={() => setStockAdjustProduct(null)}
                className="px-4 py-3 btn-glass-secondary rounded-xl transition text-sm cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Product Detailed Cost & Exchange Breakdown Modal */}
      {viewingProduct && (() => {
        const ppc = viewingProduct.piecesPerCarton || 1;
        const cartonCostSYP =
          viewingProduct.costCurrency === 'USD'
            ? viewingProduct.purchaseCost * rate
            : viewingProduct.purchaseCost;
        const cartonCostUSD =
          viewingProduct.costCurrency === 'USD'
            ? viewingProduct.purchaseCost
            : viewingProduct.purchaseCost / rate;
        const pieceCostSYP = cartonCostSYP / ppc;
        const pieceCostUSD = cartonCostUSD / ppc;
        const cartonsInStock = Math.floor(viewingProduct.totalPiecesInStock / ppc);
        const looseInStock = viewingProduct.totalPiecesInStock % ppc;

        return (
          <Modal
            isOpen={!!viewingProduct}
            onClose={() => setViewingProduct(null)}
            title={`تفاصيل وسجل حركة المنتج: ${viewingProduct.name}`}
            subtitle="التكلفة وسعر الصرف وسجل الحركات الزمني (الرصيد التراكمي)"
            maxWidth="2xl"
          >
            <div className="space-y-4">
              {/* Toggle Tabs */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-cyan-500/20">
                <button
                  type="button"
                  onClick={() => setViewingTab('details')}
                  className={`py-2 px-3 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    viewingTab === 'details'
                      ? 'bg-sky-500 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>التفاصيل والتكلفة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewingTab('movement')}
                  className={`py-2 px-3 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    viewingTab === 'movement'
                      ? 'bg-cyan-500 text-slate-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700/60'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>سجل حركة المنتج ({productMovements.length})</span>
                </button>
              </div>

              {viewingTab === 'details' ? (
                <>
                  {/* Main Card */}
                  <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-xs text-slate-500 dark:text-slate-400 block">اسم الصنف</span>
                        <h3 className="text-lg font-black text-slate-900 dark:text-slate-100">{viewingProduct.name}</h3>
                      </div>
                      <span className="px-3 py-1 bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold rounded-lg text-xs">
                        {viewingProduct.unit}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-700 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">المخزون المتوفر:</span>
                        <span className="text-sm font-bold text-slate-800 dark:text-slate-200 font-mono tabular-nums">
                          {cartonsInStock} {viewingProduct.unit} {looseInStock > 0 ? `+ ${looseInStock} قطعة` : ''}
                        </span>
                        <span className="text-[11px] text-slate-400 block tabular-nums">
                          (إجمالي {viewingProduct.totalPiecesInStock} قطعة)
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">سعر الصرف المعتمد:</span>
                        <span className="text-sm font-bold text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                          $1 = {rate.toLocaleString('en-US')} ل.س
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Cost Details Table */}
                  <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    <div className="bg-slate-100 dark:bg-slate-800 px-3.5 py-2.5 font-bold text-xs text-slate-700 dark:text-slate-200 border-b border-slate-200 dark:border-slate-700">
                      جدول تفاصيل التكلفة والقطع
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs bg-white dark:bg-slate-900">
                      <div className="flex justify-between items-center p-3">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">تكلفة الكرتونة:</span>
                        <div className="text-left font-mono tabular-nums">
                          <span className="font-bold text-sm text-slate-900 dark:text-slate-100 ml-2">
                            {viewingProduct.purchaseCost.toLocaleString('en-US')} {viewingProduct.costCurrency}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {viewingProduct.costCurrency === 'USD'
                              ? `(≈ ${cartonCostSYP.toLocaleString('en-US')} ل.س)`
                              : `(≈ $${cartonCostUSD.toFixed(2)})`}
                          </span>
                        </div>
                      </div>

                      <div className="flex justify-between items-center p-3">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">عدد القطع بالكرتونة:</span>
                        <span className="font-bold text-sm text-indigo-700 dark:text-indigo-400 font-mono tabular-nums">
                          {ppc} قطعة / كرتونة
                        </span>
                      </div>

                      <div className="flex justify-between items-center p-3">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">تكلفة القطعة الواحدة:</span>
                        <div className="text-left font-mono tabular-nums">
                          <span className="font-bold text-sm text-blue-700 dark:text-blue-400 ml-2">
                            {viewingProduct.costCurrency === 'USD'
                              ? `$${pieceCostUSD.toFixed(3)}`
                              : `${Math.round(pieceCostSYP).toLocaleString('en-US')} ل.س`}
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {viewingProduct.costCurrency === 'USD'
                              ? `(≈ ${Math.round(pieceCostSYP).toLocaleString('en-US')} ل.س)`
                              : `(≈ $${pieceCostUSD.toFixed(3)})`}
                          </span>
                        </div>
                      </div>

                      <div className="flex justify-between items-center p-3">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">عملة التكلفة:</span>
                        <span className="font-bold text-xs px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 rounded font-mono">
                          {viewingProduct.costCurrency === 'USD' ? 'USD (دولار أمريكي)' : 'SYP (ليرة سورية)'}
                        </span>
                      </div>

                      <div className="flex justify-between items-center p-3">
                        <span className="text-slate-600 dark:text-slate-400 font-medium">سعر الصرف المستخدم:</span>
                        <span className="font-bold text-sm text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
                          1 دولار = {rate.toLocaleString('en-US')} ليرة سورية
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  {/* Product Stock Summary Header */}
                  <div className="p-3 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-cyan-500/20 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="text-slate-500 dark:text-slate-400">الرصيد الفعلي الحالي بالمخزون: </span>
                      <span className="font-black text-cyan-600 dark:text-cyan-400 font-mono tabular-nums">
                        {cartonsInStock} {viewingProduct.unit} {looseInStock > 0 ? `+ ${looseInStock} قطعة` : ''} ({viewingProduct.totalPiecesInStock} قطعة)
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono">
                      العبوة = {ppc} قطعة
                    </span>
                  </div>

                  {/* Chronological Movement Ledger */}
                  <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                    <div className="bg-slate-100 dark:bg-slate-800 px-3 py-2 text-xs font-black text-slate-800 dark:text-slate-200 flex items-center justify-between">
                      <span>سجل حركة المنتج (وارد / صادر / سحوبات / رصيد تراكمي)</span>
                      <span className="text-[10px] font-normal text-slate-500">مرتب زمنياً</span>
                    </div>

                    {productMovements.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-400 bg-white dark:bg-slate-900">
                        لا توجد حركات مسجلة لهذا الصنف حتى الآن
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto bg-white dark:bg-slate-900">
                        {productMovements.map((mov) => {
                          const isIn = mov.piecesIn > 0;
                          const badgeConfig =
                            mov.movementType === 'opening'
                              ? { label: 'افتتاحي', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300', Icon: Layers }
                              : mov.movementType === 'purchase'
                              ? { label: 'شراء وارد', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300', Icon: ArrowDownRight }
                              : mov.movementType === 'sale'
                              ? { label: 'بيع صادر', cls: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300', Icon: ArrowUpRight }
                              : mov.movementType === 'sales_return'
                              ? { label: 'مرتجع زبون', cls: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300', Icon: ArrowDownRight }
                              : mov.movementType === 'purchase_return'
                              ? { label: 'مرتجع لمورد', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300', Icon: ArrowUpRight }
                              : mov.movementType === 'exchange_in'
                              ? { label: 'استبدال وارد', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300', Icon: ArrowDownRight }
                              : mov.movementType === 'exchange_out'
                              ? { label: 'استبدال صادر', cls: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300', Icon: ArrowUpRight }
                              : { label: 'سحب بضاعة', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300', Icon: Repeat };

                          const IconComp = badgeConfig.Icon;
                          return (
                            <div key={mov.id} className="p-3 text-xs space-y-1.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-black flex items-center gap-1 ${badgeConfig.cls}`}>
                                      <IconComp className="w-3 h-3" />
                                      <span>{badgeConfig.label}</span>
                                    </span>
                                    <span className="font-bold text-slate-900 dark:text-slate-100">
                                      {mov.title}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    {mov.counterpartyName && <span>الجهة: {mov.counterpartyName}</span>}
                                    {mov.referenceNumber && <span className="font-mono">• {mov.referenceNumber}</span>}
                                    <span className="font-mono">• {new Date(mov.date).toLocaleDateString('ar-SY')}</span>
                                  </div>
                                  {mov.notes && (
                                    <p className="text-[10px] text-slate-400">ملاحظة: {mov.notes}</p>
                                  )}
                                </div>

                                <div className="text-left shrink-0 font-mono tabular-nums">
                                  <div className={`font-black text-xs ${isIn ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                    {isIn ? '+' : '−'}
                                    {mov.cartons > 0 ? `${mov.cartons} كرتونة` : ''}
                                    {mov.cartons > 0 && mov.loosePieces > 0 ? ' + ' : ''}
                                    {mov.loosePieces > 0 || mov.cartons === 0 ? `${mov.loosePieces} قطعة` : ''}
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    ({isIn ? `+${mov.piecesIn}` : `−${mov.piecesOut}`} قطعة)
                                  </div>
                                  {mov.unitPriceOrCost !== undefined && mov.currency && (
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                      سعر الكرتونة: {mov.unitPriceOrCost.toLocaleString('en-US')} {mov.currency === 'USD' ? '$' : 'ل.س'}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800/80 text-[10px] font-mono tabular-nums text-slate-500">
                                <span>الرصيد التراكمي بعد الحركة:</span>
                                <span className="font-bold text-slate-700 dark:text-cyan-300">
                                  {mov.runningCartonsBalance} {viewingProduct.unit}
                                  {mov.runningLooseBalance > 0 ? ` + ${mov.runningLooseBalance} قطعة` : ''}{' '}
                                  ({mov.runningPiecesBalance} قطعة)
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="pt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const p = viewingProduct;
                    setViewingProduct(null);
                    handleOpenEdit(p);
                  }}
                  className="flex-1 py-2.5 btn-neon-primary rounded-xl transition text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  <span>تعديل المنتج أو التكلفة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewingProduct(null)}
                  className="px-5 py-2.5 btn-glass-secondary rounded-xl transition text-xs cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </Modal>
        );
      })()}

      {/* Confirm Product Delete Modal */}
      <ConfirmDeleteModal
        isOpen={!!deleteProductTarget}
        onClose={() => setDeleteProductTarget(null)}
        onConfirm={() => {
          if (deleteProductTarget) {
            onDeleteProduct(deleteProductTarget.id);
            setDeleteProductTarget(null);
          }
        }}
        title="حذف المنتج من المستودع"
        description={`هل أنت متأكد من حذف الصنف (${deleteProductTarget?.name})؟ إذا كان الصنف مستخدماً في فواتير سابقة فسيتم أرشفته بأمان لضمان سلامة السجلات المالية التاريخية.`}
        confirmText="نعم، حذف المنتج"
      />
    </div>
  );
};
