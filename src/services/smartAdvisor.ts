import {
  Currency,
  Product,
  Invoice,
  PurchaseInvoice,
  PurchaseInvoiceItem,
  ProductAdvisorMetrics,
  SmartAdvisorSummary,
} from '../types';
import { LocalDatabase } from './db';

/**
 * المستشار التجاري المحلي الذكي (Local Smart Business Advisor)
 * يعمل محلياً بالكامل 100% دون إنترنت أو استدعاءات API خارجية
 * يحلل أداء الأصناف، تكلفة البضاعة، هوامش الربح، سرعة الدوران، والسيولة النقدية الحقيقية
 */
export class SmartAdvisorService {
  /**
   * حساب تكلفة شراء الكرتونة بالدولار الأمريكي بالاعتماد الحصري على سعر الصرف التاريخي
   * لا يستخدم سعر الصرف الحالي إطلاقاً لتجنب تشويه المقارنة التاريخية
   * يعيد null إذا كانت البيانات مفقودة أو العملة أو سعر الصرف التاريخي غير صالح
   */
  static getItemCartonCostUSD(
    item: PurchaseInvoiceItem | undefined,
    invoice: PurchaseInvoice | undefined
  ): number | null {
    if (!item) return null;

    let costPerCarton = item.costPerCarton;
    if (typeof costPerCarton !== 'number' || isNaN(costPerCarton) || costPerCarton <= 0) {
      if (item.cartons && item.cartons > 0 && item.itemTotal && item.itemTotal > 0) {
        costPerCarton = item.itemTotal / item.cartons;
      } else {
        return null;
      }
    }

    const currency: Currency | undefined =
      item.currency || (invoice && invoice.currency !== 'MIXED' ? (invoice.currency as Currency) : undefined);

    if (currency === 'USD') {
      return costPerCarton;
    }

    if (currency === 'SYP') {
      // سعر الصرف التاريخي الخاص ببند الشراء، وإن لم يوجد فاستخدم سعر صرف فاتورة الشراء
      let historicalRate = item.exchangeRate;
      if (!historicalRate || typeof historicalRate !== 'number' || isNaN(historicalRate) || historicalRate <= 0) {
        historicalRate = invoice?.invoiceExchangeRate;
      }

      if (historicalRate && typeof historicalRate === 'number' && !isNaN(historicalRate) && historicalRate > 0) {
        return costPerCarton / historicalRate;
      }

      // لا يوجد سعر صرف تاريخي صالح للبند أو الفاتورة
      return null;
    }

    // عملة مفقودة أو غير صالحة
    return null;
  }

  /**
   * حساب وتحليل كافة الأصناف وتوليد التقرير الاستشاري الشامل
   */
  static generateAdvisorSummary(customRate?: number): SmartAdvisorSummary {
    const settings = LocalDatabase.getSettings();
    const rate = (customRate && customRate > 0) ? customRate : (settings.exchangeRate || 15000);
    const products = LocalDatabase.getProducts().filter((p) => !p.isArchived);
    const invoices = LocalDatabase.getInvoices();
    const purchaseInvoices = LocalDatabase.getPurchaseInvoices();
    const cashSummary = LocalDatabase.getCashBoxSummary();

    const now = Date.now();
    const ms7Days = 7 * 24 * 60 * 60 * 1000;
    const ms30Days = 30 * 24 * 60 * 60 * 1000;
    const ms90Days = 90 * 24 * 60 * 60 * 1000;

    // 1. حساب السيولة النقدية الحقيقية المتاحة (حصراً من النقد المتوفر في الصندوق - لا تعتبر الديون سيولة)
    const availableLiquidityUSD = Math.max(0, cashSummary.expectedCashUSD);
    const availableLiquiditySYP = Math.max(0, cashSummary.expectedCashSYP);
    const totalLiquidityUSD = Number(
      (availableLiquidityUSD + (rate > 0 ? availableLiquiditySYP / rate : 0)).toFixed(2)
    );

    // 2. حساب ديون الموردين المستحقة واجبة الاعتبار قبل التوصية بأي مشتريات
    const suppliers = LocalDatabase.getSuppliers();
    let supplierDebtDueUSD = 0;
    for (const sup of suppliers) {
      const dual = LocalDatabase.getSupplierDualBalance(sup.id);
      const valUSD = dual.usd + (rate > 0 ? dual.syp / rate : 0);
      if (valUSD > 0) {
        supplierDebtDueUSD += valUSD;
      }
    }
    supplierDebtDueUSD = Number(supplierDebtDueUSD.toFixed(2));

    // القوة الشرائية الآمنة = السيولة النقدية - مخصص ديون الموردين (بحد أدنى 0)
    // إذا كانت ديون الموردين تفوق السيولة، تكون الميزانية الشرائية الآمنة مقيدة جداً
    const safePurchasingBudgetUSD = Math.max(0, Number((totalLiquidityUSD - supplierDebtDueUSD * 0.5).toFixed(2)));

    // 3. تحليل كل صنف بشكل منفصل ودقيق
    const analyzedProducts: ProductAdvisorMetrics[] = products.map((product) => {
      const ppc = product.piecesPerCarton || 1;
      const currentStockPieces = product.totalPiecesInStock;
      const currentStockCartons = Number((currentStockPieces / ppc).toFixed(2));

      // حساب المبيعات عبر النوافذ الزمنية: 7 أيام، 30 يوماً، 90 يوماً
      let sales7DaysPieces = 0;
      let sales30DaysPieces = 0;
      let sales90DaysPieces = 0;
      let revenue30DaysUSD = 0;
      let cogs30DaysUSD = 0;
      let lastSaleDate: string | undefined = undefined;
      let lastSalePrice: number | undefined = undefined;

      for (const inv of invoices) {
        const invTime = new Date(inv.date || inv.createdAt).getTime();
        const diff = now - invTime;
        const invRate = inv.exchangeRate || rate;

        for (const item of inv.items) {
          if (item.productId === product.id) {
            const pieces = item.totalPieces || (item.cartons * ppc + item.pieces);

            if (diff <= ms7Days) sales7DaysPieces += pieces;
            if (diff <= ms30Days) {
              sales30DaysPieces += pieces;
              const revItemUSD = inv.currency === 'USD' ? item.itemTotal : (item.itemTotal / invRate);
              revenue30DaysUSD += revItemUSD;

              // تكلفة البضاعة المباعة للبند
              let lineCostUSD = 0;
              if (item.totalCostAtSale !== undefined) {
                lineCostUSD = inv.currency === 'USD' ? item.totalCostAtSale : (invRate > 0 ? item.totalCostAtSale / invRate : 0);
              } else {
                const c = (pieces / ppc) * (product.purchaseCost || 0);
                lineCostUSD = product.costCurrency === 'USD' ? c : (c / invRate);
              }
              cogs30DaysUSD += lineCostUSD;
            }
            if (diff <= ms90Days) sales90DaysPieces += pieces;

            // تتبع آخر عملية بيع
            if (!lastSaleDate || invTime > new Date(lastSaleDate).getTime()) {
              lastSaleDate = inv.date || inv.createdAt;
              lastSalePrice = item.unitPrice;
            }
          }
        }
      }

      revenue30DaysUSD = Number(revenue30DaysUSD.toFixed(2));
      cogs30DaysUSD = Number(cogs30DaysUSD.toFixed(2));
      const grossProfit30DaysUSD = Number((revenue30DaysUSD - cogs30DaysUSD).toFixed(2));
      const grossMarginPercent = revenue30DaysUSD > 0
        ? Number(((grossProfit30DaysUSD / revenue30DaysUSD) * 100).toFixed(1))
        : 0;

      const sales30DaysCartons = Number((sales30DaysPieces / ppc).toFixed(2));
      const dailyRunRatePieces = Number((sales30DaysPieces / 30).toFixed(2));

      // مدة تغطية المخزون بالأيام
      let stockCoverDays = 999;
      if (dailyRunRatePieces > 0) {
        stockCoverDays = Math.round(currentStockPieces / dailyRunRatePieces);
      } else if (currentStockPieces === 0) {
        stockCoverDays = 0;
      }

      // تتبع تاريخ وتغير تكلفة الشراء بالدولار الأمريكي تاريخياً
      let lastPurchaseDate: string | undefined = undefined;
      let lastPurchaseCost: number | undefined = undefined;
      let latestCostUSD: number | null = null;
      let previousCostUSD: number | null = null;

      const relevantPurchases = purchaseInvoices
        .filter((pur) => pur.items.some((it) => it.productId === product.id))
        .sort((a, b) => new Date(b.date || b.createdAt).getTime() - new Date(a.date || a.createdAt).getTime());

      if (relevantPurchases.length > 0) {
        const latest = relevantPurchases[0];
        lastPurchaseDate = latest.date || latest.createdAt;
        const it = latest.items.find((i) => i.productId === product.id);
        if (it) {
          lastPurchaseCost = it.costPerCarton;
          latestCostUSD = SmartAdvisorService.getItemCartonCostUSD(it, latest);
        }

        if (relevantPurchases.length > 1) {
          const prev = relevantPurchases[1];
          const itPrev = prev.items.find((i) => i.productId === product.id);
          if (itPrev) {
            previousCostUSD = SmartAdvisorService.getItemCartonCostUSD(itPrev, prev);
          }
        }
      }

      let costTrend: 'stable' | 'increased' | 'decreased' | 'no_history' = 'no_history';
      let costChangePercent: number | undefined = undefined;

      if (latestCostUSD !== null && previousCostUSD !== null && previousCostUSD > 0) {
        // مقارنة تكلفة الكرتونة بعد توحيد العملة حصراً بالدولار
        const diffUSD = latestCostUSD - previousCostUSD;
        costChangePercent = Number(((diffUSD / previousCostUSD) * 100).toFixed(1));
        if (diffUSD > 0.05 * previousCostUSD) {
          costTrend = 'increased';
        } else if (diffUSD < -0.05 * previousCostUSD) {
          costTrend = 'decreased';
        } else {
          costTrend = 'stable';
        }
      } else if (relevantPurchases.length === 1 && latestCostUSD !== null) {
        costTrend = 'stable';
      } else {
        // لا يوجد تاريخ شراء كافٍ أو سعر الصرف/العملة مفقود أو غير صالح -> no_history لتجنب التنبيه المضلل
        costTrend = 'no_history';
      }

      // سرعة دوران المخزون
      let turnoverVelocity: 'fast' | 'moderate' | 'slow' | 'stagnant' = 'moderate';
      if (sales30DaysPieces === 0) {
        turnoverVelocity = currentStockPieces > 0 ? 'stagnant' : 'moderate';
      } else if (stockCoverDays <= 12) {
        turnoverVelocity = 'fast';
      } else if (stockCoverDays <= 35) {
        turnoverVelocity = 'moderate';
      } else {
        turnoverVelocity = 'slow';
      }

      // تصنيف الصنف
      // بيانات غير كافية: لا توجد حركة مبيعات ولا فواتير شراء ولا رصيد مخزون فعلي
      const insufficientData = currentStockPieces === 0 && sales30DaysPieces === 0 && relevantPurchases.length === 0;
      // راكد: يوجد رصيد مخزون فعلي في المستودع ولكن دون أي حركة بيع خلال 30 يوماً
      const isDeadStock = currentStockPieces > 0 && sales30DaysPieces === 0 && !insufficientData;
      const isLowMargin = revenue30DaysUSD > 0 && grossMarginPercent < 8;
      const isNegativeMargin = revenue30DaysUSD > 0 && grossProfit30DaysUSD < 0;
      // يحتاج شراء: يوجد طلب ومعدل بيع فعلي والمخزون الحالي يغطي 7 أيام أو أقل
      const needsReorder = dailyRunRatePieces > 0 && stockCoverDays <= 7 && !insufficientData;
      const excessStock = dailyRunRatePieces > 0 && stockCoverDays >= 60;

      const classifications = {
        isTopProfit: grossProfit30DaysUSD > 0,
        isBestSeller: sales30DaysPieces > 0,
        isFastTurnover: turnoverVelocity === 'fast',
        isLowMargin,
        isDeadStock,
        needsReorder,
        excessStock,
        needsPriceReview: isLowMargin || isNegativeMargin || costTrend === 'increased',
        insufficientData,
      };

      // 4. بناء التوصية الحسابية الدقيقة والتفسير بالأرقام
      let action: 'reorder' | 'reduce' | 'review_price' | 'hold' | 'insufficient_data' = 'hold';
      let suggestedCartons = 0;
      let estimatedCostUSD = 0;
      let reasonText = 'الوضع مستقر، المخزون يغطي الطلب الحالي بشكل متوازن.';
      const metricsDetails: string[] = [];

      metricsDetails.push(`المبيعات خلال 30 يوماً: ${sales30DaysCartons} كرتونة (${sales30DaysPieces} قطعة) بمعدل ${dailyRunRatePieces} قطعة/يوم.`);
      metricsDetails.push(`المخزون الحالي: ${currentStockCartons} كرتونة (${currentStockPieces} قطعة) يكفي لحوالي ${stockCoverDays === 999 ? 'فترة طويلة' : `${stockCoverDays} يوماً`}.`);
      metricsDetails.push(`الربح الإجمالي (30 يوماً): $${grossProfit30DaysUSD} (هامش ${grossMarginPercent}%).`);

      if (insufficientData) {
        action = 'insufficient_data';
        reasonText = 'الصنف مضاف حديثاً أو لا توجد له حركات بيع أو شراء كافية لاحتساب دورة الطلب.';
      } else if (isDeadStock) {
        action = 'reduce';
        reasonText = `صنف راكد: يوجد ${currentStockCartons} كرتونة في المستودع دون أي حركة بيع خلال 30 يوماً. ينصح بعمل عرض ترويجي أو تخفيض السعر لتصريف رأس المال المجمد.`;
      } else if (isNegativeMargin) {
        action = 'review_price';
        reasonText = `تحذير هامش سالب: الصنف يباع بخسارة (هامش ${grossMarginPercent}%). تكلفة الشراء أعلى من سعر البيع الفعلي.`;
      } else if (needsReorder) {
        action = 'reorder';
        // اقتراح كمية تغطي 14 يوماً مع مراعاة المخزون المتوفر
        const targetDays = 14;
        const targetPieces = Math.ceil(dailyRunRatePieces * targetDays);
        const neededPieces = Math.max(0, targetPieces - currentStockPieces);
        suggestedCartons = Math.ceil(neededPieces / ppc);

        const cartonCostUSD = product.costCurrency === 'USD' ? product.purchaseCost : (product.purchaseCost / rate);
        estimatedCostUSD = Number((suggestedCartons * cartonCostUSD).toFixed(2));

        // التحقق من توافر السيولة النقدية والميزانية
        if (safePurchasingBudgetUSD < estimatedCostUSD) {
          if (safePurchasingBudgetUSD <= 0) {
            reasonText = `الطلب مرتفع وتغطية المخزون (${stockCoverDays} يوماً) حرجة، ولكن السيولة النقدية المتاحة حالياً ($${totalLiquidityUSD}) غير كافية نظراً لوجود ديون موردين مستحقة ($${supplierDebtDueUSD}). ينصح بتحصيل ديون الزبائن أولاً أو شراء كمية مجزأة.`;
            suggestedCartons = Math.max(1, Math.floor(suggestedCartons / 3));
            estimatedCostUSD = Number((suggestedCartons * cartonCostUSD).toFixed(2));
          } else {
            suggestedCartons = Math.max(1, Math.floor(safePurchasingBudgetUSD / (cartonCostUSD || 1)));
            estimatedCostUSD = Number((suggestedCartons * cartonCostUSD).toFixed(2));
            reasonText = `تغطية المخزون قاربت النفاد (${stockCoverDays} يوماً). تم تعديل الكمية المقترحة إلى ${suggestedCartons} كرتونة لتناسب السيولة النقدية المتاحة ($${totalLiquidityUSD}) دون الإخلال بسداد الموردين.`;
          }
        } else {
          reasonText = `ينصح بشراء ${suggestedCartons} كرتونة (تكلفة تقريبية $${estimatedCostUSD}) لتغطية الطلب المستمر لمدة 14 يوماً. السيولة النقدية متوفرة.`;
        }
      } else if (excessStock) {
        action = 'reduce';
        reasonText = `المخزون الحالي (${currentStockCartons} كرتونة) يغطي ${stockCoverDays} يوماً. ينصح بوقف الشراء مؤقتاً لتجنب تجميد السيولة وتلف البضاعة.`;
      } else if (classifications.needsPriceReview) {
        action = 'review_price';
        reasonText = `هامش الربح منخفض (${grossMarginPercent}%) أو طرأ ارتفاع على تكلفة التوريد. ينصح بمراجعة سعر البيع للحفاظ على الربحية.`;
      }

      return {
        productId: product.id,
        productName: product.name,
        unit: product.unit,
        piecesPerCarton: ppc,
        currentStockPieces,
        currentStockCartons,
        costCurrency: product.costCurrency || 'SYP',
        purchaseCost: product.purchaseCost,
        defaultSellingPrice: product.defaultSellingPrice || product.sellingPrice,
        sales7DaysPieces,
        sales30DaysPieces,
        sales90DaysPieces,
        sales30DaysCartons,
        revenue30DaysUSD,
        cogs30DaysUSD,
        grossProfit30DaysUSD,
        grossMarginPercent,
        dailyRunRatePieces,
        stockCoverDays,
        turnoverVelocity,
        lastPurchaseDate,
        lastPurchaseCost,
        costTrend,
        costChangePercent,
        lastSaleDate,
        priceTrend: 'stable',
        classifications,
        recommendation: {
          action,
          suggestedCartons,
          estimatedCostUSD,
          reasonText,
          metricsDetails,
        },
      };
    });

    // فرز وتصنيف القوائم
    const topProfitProducts = [...analyzedProducts]
      .filter((p) => p.grossProfit30DaysUSD > 0)
      .sort((a, b) => b.grossProfit30DaysUSD - a.grossProfit30DaysUSD);

    const bestSellerProducts = [...analyzedProducts]
      .filter((p) => p.sales30DaysPieces > 0)
      .sort((a, b) => b.sales30DaysPieces - a.sales30DaysPieces);

    const fastTurnoverProducts = [...analyzedProducts]
      .filter((p) => p.classifications.isFastTurnover)
      .sort((a, b) => a.stockCoverDays - b.stockCoverDays);

    const lowMarginProducts = [...analyzedProducts]
      .filter((p) => p.classifications.isLowMargin || p.grossProfit30DaysUSD < 0)
      .sort((a, b) => a.grossMarginPercent - b.grossMarginPercent);

    const deadStockProducts = [...analyzedProducts]
      .filter((p) => p.classifications.isDeadStock)
      .sort((a, b) => b.currentStockPieces - a.currentStockPieces);

    const needsReorderProducts = [...analyzedProducts]
      .filter((p) => p.classifications.needsReorder)
      .sort((a, b) => a.stockCoverDays - b.stockCoverDays);

    const excessStockProducts = [...analyzedProducts]
      .filter((p) => p.classifications.excessStock)
      .sort((a, b) => b.stockCoverDays - a.stockCoverDays);

    const priceReviewProducts = [...analyzedProducts]
      .filter((p) => p.classifications.needsPriceReview);

    const insufficientDataProducts = [...analyzedProducts]
      .filter((p) => p.classifications.insufficientData);

    // الرؤى الاستراتيجية العامة للمركز
    const strategicInsights: string[] = [];
    if (needsReorderProducts.length > 0) {
      strategicInsights.push(`يوجد ${needsReorderProducts.length} أصناف أوشكت على النفاد وتحتاج إلى إعادة طلب عاجل للحفاظ على وتيرة التوزيع.`);
    }
    if (deadStockProducts.length > 0) {
      strategicInsights.push(`يوجد ${deadStockProducts.length} أصناف راكدة بها رأس مال مجمد. يوصى بعمل عروض تخفيض للبقاليات لتحريكها.`);
    }
    if (supplierDebtDueUSD > totalLiquidityUSD) {
      strategicInsights.push(`تحذير سيولة: ديون الموردين المستحقة ($${supplierDebtDueUSD}) تتجاوز النقد المتاح في الصندوق ($${totalLiquidityUSD}). ركّز فوراً على تحصيل ديون الزبائن قبل التوسع في شراء طلبيات جديدة.`);
    } else {
      strategicInsights.push(`السيولة النقدية ممتازة وتغطي التزامات الموردين القريبة بأمان.`);
    }

    return {
      analysisDate: new Date().toISOString(),
      exchangeRate: rate,
      totalProductsAnalyzed: analyzedProducts.length,
      availableLiquidityUSD,
      availableLiquiditySYP,
      totalLiquidityUSD,
      supplierDebtDueUSD,
      safePurchasingBudgetUSD,
      allProducts: analyzedProducts,
      topProfitProducts,
      bestSellerProducts,
      fastTurnoverProducts,
      lowMarginProducts,
      deadStockProducts,
      needsReorderProducts,
      excessStockProducts,
      priceReviewProducts,
      insufficientDataProducts,
      strategicInsights,
    };
  }
}
