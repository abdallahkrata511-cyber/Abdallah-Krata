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
        className="w-full max-w-4xl glass-panel rounded-3xl shadow-2xl border border-slate-200/80 dark:border-cyan-500/25 overflow-hidden my-auto max-h-[92vh] flex flex-col text-slate-900 dark:text-slate-100"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 bg-gradient-to-br from-[#0A1428] via-[#0D1B35] to-[#081022] border-b border-cyan-500/20 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 backdrop-blur-sm flex items-center justify-center border border-cyan-400/30 shadow-inner">
              <Sparkles className="w-6 h-6 text-cyan-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black tracking-tight">
                  المستشار التجاري الذكي (بدون إنترنت)
                </h2>
                <span className="bg-cyan-500/20 text-cyan-300 border border-cyan-400/30 text-[10px] font-black px-2 py-0.5 rounded-lg">
                  تحليل محلي 100%
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                تحليل هوامش الربح، سرعة الدوران، والطلب الفعلي مع تدقيق السيولة النقدية وديون الموردين.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1 text-xs">
          {/* Liquidity & Safe Purchasing Power Bar */}
          <div className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-slate-800 pb-2">
              <span className="font-bold flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>السيولة النقدية الحقيقية والميزانية الآمنة للشراء</span>
              </span>
              <span className="text-[11px] text-slate-400 font-mono">
                سعر الصرف: 1$ = {advisorData.exchangeRate.toLocaleString()} ل.س
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
              <div className="glass-subcard p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-500 font-sans block">نقدية الصندوق (دولار):</span>
                <span className="text-sm font-black text-sky-600 dark:text-cyan-400">${advisorData.availableLiquidityUSD.toLocaleString()}</span>
              </div>
              <div className="glass-subcard p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-500 font-sans block">نقدية الصندوق (ليرة):</span>
                <span className="text-sm font-black text-slate-800 dark:text-slate-200">{advisorData.availableLiquiditySYP.toLocaleString()} ل.س</span>
              </div>
              <div className="glass-subcard p-2.5 rounded-xl">
                <span className="text-[10px] text-slate-500 font-sans block">ديون الموردين المستحقة:</span>
                <span className="text-sm font-black text-rose-600 dark:text-rose-400">${advisorData.supplierDebtDueUSD.toLocaleString()}</span>
              </div>
              <div className="glass-subcard p-2.5 rounded-xl border border-emerald-500/30">
                <span className="text-[10px] text-emerald-700 dark:text-emerald-300 font-sans font-bold block">القوة الشرائية الآمنة:</span>
                <span className="text-sm font-black text-emerald-600 dark:text-emerald-300">${advisorData.safePurchasingBudgetUSD.toLocaleString()}</span>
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
              className="glass-input w-full pr-10 pl-4 py-2.5 rounded-xl text-xs"
            />
          </div>

          {/* Product Advisor Cards List */}
          <div className="space-y-3">
            {filteredProducts.length === 0 ? (
              <div className="glass-subcard p-8 rounded-2xl text-center text-slate-400">
                لا توجد أصناف مطابقة للتصنيف أو البحث الحالي.
              </div>
            ) : (
              filteredProducts.map((p) => {
                const rec = p.recommendation;
                let badgeColor = 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/20';
                let badgeText = 'وضع متوازن';
                if (rec.action === 'reorder') {
                  badgeColor = 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30';
                  badgeText = 'بحاجة شراء عاجل';
                } else if (rec.action === 'reduce') {
                  badgeColor = 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
                  badgeText = 'مخزون راكد / فائض';
                } else if (rec.action === 'review_price') {
                  badgeColor = 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30';
                  badgeText = 'مراجعة سعر البيع';
                } else if (rec.action === 'insufficient_data') {
                  badgeColor = 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border border-slate-500/20';
                  badgeText = 'بيانات غير كافية';
                }

                return (
                  <div
                    key={p.productId}
                    className="glass-card p-4 rounded-2xl border border-slate-200/80 dark:border-cyan-500/20 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/70 dark:border-slate-800/80 pb-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-black text-slate-900 dark:text-white">
                            {p.productName}
                          </h3>
                          <span className="text-[10px] text-slate-500 font-mono">
                            ({p.unit} - {p.piecesPerCarton} قطعة)
                          </span>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-lg ${badgeColor}`}>
                            {badgeText}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 mt-1 font-mono">
                          <span>المخزون الحالي: <strong className="text-slate-900 dark:text-white">{p.currentStockCartons} كرتونة ({p.currentStockPieces} قطعة)</strong></span>
                          <span>تغطية المخزون: <strong className="text-sky-600 dark:text-cyan-400">{p.stockCoverDays === 999 ? 'مفتوح' : `${p.stockCoverDays} يوماً`}</strong></span>
                          <span>معدل البيع: <strong className="text-slate-800 dark:text-slate-200">{p.dailyRunRatePieces} قطعة/يوم</strong></span>
                        </div>
                      </div>

                      <div className="text-left font-mono">
                        <div className="text-xs font-bold text-slate-900 dark:text-white">
                          الربح 30 يوماً: <span className={p.grossProfit30DaysUSD >= 0 ? 'text-emerald-500' : 'text-rose-500'}>${p.grossProfit30DaysUSD}</span>
                        </div>
                        <div className="text-[10px] text-slate-500">
                          الهامش: <strong className={p.grossMarginPercent < 8 ? 'text-orange-500' : 'text-emerald-500'}>{p.grossMarginPercent}%</strong>
                        </div>
                      </div>
                    </div>

                    {/* Recommendation and Numerical Rationale */}
                    <div className="glass-subcard p-3 rounded-xl space-y-2">
                      <div className="flex items-start gap-2">
                        <Sparkles className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white text-xs">
                            توصية المستشار: {rec.reasonText}
                          </div>
                          {rec.suggestedCartons > 0 && (
                            <div className="mt-1 flex flex-wrap items-center gap-2">
                              <span className="font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 border border-emerald-500/25 px-2.5 py-0.5 rounded-lg">
                                الكمية المقترحة للشراء: {rec.suggestedCartons} كرتونة (تكلفتها التقريبية: ${rec.estimatedCostUSD})
                              </span>
                              {onNavigateToPurchase && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    onNavigateToPurchase();
                                  }}
                                  className="btn-neon-primary px-2.5 py-0.5 rounded-lg text-[10px] flex items-center gap-1 cursor-pointer"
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
                      <div className="border-t border-slate-200/50 dark:border-slate-700/50 pt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1 text-[10px] text-slate-500 dark:text-slate-400">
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
        <div className="p-4 bg-slate-50/80 dark:bg-slate-950/70 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between text-xs font-display shrink-0">
          <span className="text-slate-500 dark:text-slate-400 font-mono">
            تم التدقيق في {new Date(advisorData.analysisDate).toLocaleTimeString('ar-SY')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="btn-glass-secondary px-5 py-2 rounded-xl font-bold transition cursor-pointer"
          >
            إغلاق المستشار
          </button>
        </div>
      </motion.div>
    </div>
  );
};
