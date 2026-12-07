import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles,
  TrendingUp,
  Package,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Clock,
  Coins,
  DollarSign,
  ArrowDownUp,
  ShoppingCart,
  X,
  Search,
  Filter,
  BarChart3,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import { AppSettings, ProductAdvisorMetrics, SmartAdvisorSummary } from '../../types';
import { SmartAdvisorService } from '../../services/smartAdvisor';
import { BACK_PRIORITY, useBackHandler } from '../../services/backNavigation';

interface SmartAdvisorModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  onNavigateToPurchase?: () => void;
}

const EMPTY_ADVISOR_SUMMARY: SmartAdvisorSummary = {
  analysisDate: '',
  exchangeRate: 1,
  totalProductsAnalyzed: 0,
  availableLiquidityUSD: 0,
  availableLiquiditySYP: 0,
  totalLiquidityUSD: 0,
  supplierDebtDueUSD: 0,
  safePurchasingBudgetUSD: 0,
  allProducts: [],
  topProfitProducts: [],
  bestSellerProducts: [],
  fastTurnoverProducts: [],
  lowMarginProducts: [],
  deadStockProducts: [],
  needsReorderProducts: [],
  excessStockProducts: [],
  priceReviewProducts: [],
  insufficientDataProducts: [],
  strategicInsights: [],
};

export const SmartAdvisorModal: React.FC<SmartAdvisorModalProps> = ({
  isOpen,
  onClose,
  settings,
  onNavigateToPurchase,
}) => {
  useBackHandler('smart-advisor-modal', isOpen, onClose, BACK_PRIORITY.MODAL);
  const [activeFilter, setActiveFilter] = useState<
    'all' | 'needs_reorder' | 'dead_stock' | 'top_profit' | 'best_seller' | 'low_margin' | 'excess'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');

  const advisorData: SmartAdvisorSummary = useMemo(() => {
    if (!isOpen) return EMPTY_ADVISOR_SUMMARY;
    return SmartAdvisorService.generateAdvisorSummary(settings.exchangeRate);
  }, [settings.exchangeRate, isOpen]);

  // Base list of products based on selected tab
  const baseProducts = useMemo(() => {
    if (!isOpen) return [];
    switch (activeFilter) {
      case 'needs_reorder':
        return advisorData.needsReorderProducts;
      case 'dead_stock':
        return advisorData.deadStockProducts;
      case 'top_profit':
        return advisorData.topProfitProducts;
      case 'best_seller':
        return advisorData.bestSellerProducts;
      case 'low_margin':
        return advisorData.lowMarginProducts;
      case 'excess':
        return advisorData.excessStockProducts;
      case 'all':
      default:
        return advisorData.allProducts || [];
    }
  }, [activeFilter, advisorData, isOpen]);

  // Filter products based on search query
  const filteredProducts = useMemo(() => {
    if (!isOpen) return [];
    if (!searchQuery.trim()) return baseProducts;
    const query = searchQuery.toLowerCase().trim();
    return baseProducts.filter(
      (p) =>
        p.productName.toLowerCase().includes(query) ||
        p.unit.toLowerCase().includes(query)
    );
  }, [baseProducts, searchQuery, isOpen]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm overflow-y-auto font-display" dir="rtl">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        className="w-full max-w-4xl bg-white dark:bg-[#153243] rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden my-auto max-h-[92vh] flex flex-col text-slate-900 dark:text-slate-100"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 bg-linear-to-r from-emerald-600 via-teal-700 to-[#153243] text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-white/15 backdrop-blur-sm flex items-center justify-center border border-white/20 shadow-inner">
              <Sparkles className="w-6 h-6 text-[#FFAA47]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black tracking-tight">
                  المستشار التجاري الذكي (بدون إنترنت)
                </h2>
                <span className="bg-[#FFAA47] text-slate-950 text-[10px] font-black px-2 py-0.5 rounded-full">
                  تحليل محلي 100%
                </span>
              </div>
              <p className="text-xs text-slate-200 mt-0.5">
                تحليل هوامش الربح، سرعة الدوران، والطلب الفعلي مع تدقيق السيولة النقدية وديون الموردين.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1 text-xs">
          {/* Liquidity & Safe Purchasing Power Bar (القسم 13: عدم اعتبار الديون سيولة) */}
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/90 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-2">
              <span className="font-bold flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>السيولة النقدية الحقيقية والميزانية الآمنة للشراء</span>
              </span>
              <span className="text-[11px] text-slate-400">
                سعر الصرف: 1$ = {advisorData.exchangeRate.toLocaleString()} ل.س
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700">
                <span className="text-[10px] text-slate-500 font-sans block">نقدية الصندوق (دولار):</span>
                <span className="text-sm font-black text-blue-600">${advisorData.availableLiquidityUSD.toLocaleString()}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700">
                <span className="text-[10px] text-slate-500 font-sans block">نقدية الصندوق (ليرة):</span>
                <span className="text-sm font-black text-slate-800 dark:text-slate-200">{advisorData.availableLiquiditySYP.toLocaleString()} ل.س</span>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700">
                <span className="text-[10px] text-slate-500 font-sans block">ديون الموردين المستحقة:</span>
                <span className="text-sm font-black text-red-600">${advisorData.supplierDebtDueUSD.toLocaleString()}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800">
                <span className="text-[10px] text-emerald-800 dark:text-emerald-300 font-sans font-bold block">القوة الشرائية الآمنة:</span>
                <span className="text-sm font-black text-emerald-700 dark:text-emerald-300">${advisorData.safePurchasingBudgetUSD.toLocaleString()}</span>
              </div>
            </div>

            {/* Strategic Insights */}
            {advisorData.strategicInsights.length > 0 && (
              <div className="space-y-1 pt-1">
                {advisorData.strategicInsights.map((insight, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="text-emerald-600 font-bold shrink-0">•</span>
                    <span>{insight}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Classification Quick Filter Badges */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer ${
                activeFilter === 'all'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
              }`}
            >
              الكل ({advisorData.totalProductsAnalyzed})
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('needs_reorder')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                activeFilter === 'needs_reorder'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900 hover:bg-red-100'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>تحتاج شراء ({advisorData.needsReorderProducts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('dead_stock')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                activeFilter === 'dead_stock'
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900 hover:bg-amber-100'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>أصناف راكدة ({advisorData.deadStockProducts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('top_profit')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                activeFilter === 'top_profit'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 hover:bg-emerald-100'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>الأعلى ربحاً ({advisorData.topProfitProducts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('best_seller')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                activeFilter === 'best_seller'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900 hover:bg-blue-100'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>الأكثر مبيعاً ({advisorData.bestSellerProducts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('low_margin')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                activeFilter === 'low_margin'
                  ? 'bg-orange-600 text-white shadow-xs'
                  : 'bg-orange-50 dark:bg-orange-950/50 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-900 hover:bg-orange-100'
              }`}
            >
              <AlertCircle className="w-3.5 h-3.5" />
              <span>هامش منخفض ({advisorData.lowMarginProducts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveFilter('excess')}
              className={`px-3 py-1.5 rounded-xl font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                activeFilter === 'excess'
                  ? 'bg-purple-600 text-white shadow-xs'
                  : 'bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-900 hover:bg-purple-100'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>مخزون فائض ({advisorData.excessStockProducts.length})</span>
            </button>
          </div>

          {/* Search bar */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث عن صنف بالاسم أو الوحدة..."
              className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Product Advisor Cards List */}
          <div className="space-y-3">
            {filteredProducts.length === 0 ? (
              <div className="p-8 rounded-2xl bg-slate-50 dark:bg-slate-900 text-center text-slate-400">
                لا توجد أصناف مطابقة للتصنيف أو البحث الحالي.
              </div>
            ) : (
              filteredProducts.map((p) => {
                const rec = p.recommendation;
                let badgeColor = 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
                let badgeText = 'وضع متوازن';
                if (rec.action === 'reorder') {
                  badgeColor = 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200 border border-red-300';
                  badgeText = 'بحاجة شراء عاجل';
                } else if (rec.action === 'reduce') {
                  badgeColor = 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200 border border-amber-300';
                  badgeText = 'مخزون راكد / فائض';
                } else if (rec.action === 'review_price') {
                  badgeColor = 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200 border border-orange-300';
                  badgeText = 'مراجعة سعر البيع';
                } else if (rec.action === 'insufficient_data') {
                  badgeColor = 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';
                  badgeText = 'بيانات غير كافية';
                }

                return (
                  <div
                    key={p.productId}
                    className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xs space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-black text-slate-900 dark:text-white">
                            {p.productName}
                          </h3>
                          <span className="text-[10px] text-slate-500 font-mono">
                            ({p.unit} - {p.piecesPerCarton} قطعة)
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeColor}`}>
                            {badgeText}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 mt-1 font-mono">
                          <span>المخزون الحالي: <strong className="text-slate-900 dark:text-white">{p.currentStockCartons} كرتونة ({p.currentStockPieces} قطعة)</strong></span>
                          <span>تغطية المخزون: <strong className="text-blue-600">{p.stockCoverDays === 999 ? 'مفتوح' : `${p.stockCoverDays} يوماً`}</strong></span>
                          <span>معدل البيع: <strong className="text-slate-800 dark:text-slate-200">{p.dailyRunRatePieces} قطعة/يوم</strong></span>
                        </div>
                      </div>

                      <div className="text-left font-mono">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          الربح 30 يوماً: <span className={p.grossProfit30DaysUSD >= 0 ? 'text-emerald-600' : 'text-red-600'}>${p.grossProfit30DaysUSD}</span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          الهامش: <strong className={p.grossMarginPercent < 8 ? 'text-orange-600' : 'text-emerald-600'}>{p.grossMarginPercent}%</strong>
                        </div>
                      </div>
                    </div>

                    {/* Recommendation and Numerical Rationale */}
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 space-y-2">
                      <div className="flex items-start gap-2">
                        <Sparkles className="w-4 h-4 text-[#FFAA47] shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white text-xs">
                            توصية المستشار: {rec.reasonText}
                          </div>
                          {rec.suggestedCartons > 0 && (
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-lg">
                                الكمية المقترحة للشراء: {rec.suggestedCartons} كرتونة (تكلفتها التقريبية: ${rec.estimatedCostUSD})
                              </span>
                              {onNavigateToPurchase && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onNavigateToPurchase();
                                  }}
                                  className="px-2.5 py-0.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-[10px] flex items-center gap-1 transition cursor-pointer"
                                >
                                  <ShoppingCart className="w-3 h-3" />
                                  <span>إنشاء فاتورة شراء</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Detailed Metric Line */}
                      <div className="border-t border-slate-200/50 dark:border-slate-700/50 pt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1 text-[10px] text-slate-500">
                        {rec.metricsDetails.map((detail, idx) => (
                          <div key={idx} className="truncate">• {detail}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-display shrink-0">
          <span className="text-slate-500">
            تم التدقيق في {new Date(advisorData.analysisDate).toLocaleTimeString('ar-SY')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold hover:opacity-90 active:scale-95 transition cursor-pointer"
          >
            إغلاق المستشار
          </button>
        </div>
      </motion.div>
    </div>
  );
};
