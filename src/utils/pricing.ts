import { InvoiceItem } from '../types';

export interface FormattedItemPrice {
  // تسمية الكمية المعروضة (مثال: '4 ق' أو '1 كرتونة' أو '1 ك + 4 ق')
  quantityLabel: string;
  // سعر الوحدة المناسب للعرض في جداول الفواتير
  unitPriceLabel: string;
  // التوضيح الحسابي الكامل لسعر الوحدة والكمية لمشاركة الفاتورة كنص
  detailedMathLabel: string;
  // سعر الوحدة العددي الفعلي المعتمد للوحدة المباعة
  effectiveUnitPrice: number;
  // هل البيع مقتصر على القطع فقط؟
  isPiecesOnly: boolean;
  // هل البيع مقتصر على الكراتين فقط؟
  isCartonsOnly: boolean;
  // هل البيع خليط بين كراتين وقطع؟
  isMixed: boolean;
  // سعر الكرتونة
  cartonPrice: number;
  // سعر القطعة الفعلي
  piecePrice: number;
}

/**
 * دالة تنسيق وعرض أسعار الوحدات في الفواتير وفق القواعد المحاسبية الدقيقة:
 * 1. إذا كانت الكمية قطعاً فقط: يعرض سعر القطعة الفعلي وتكون المعادلة (القطع × سعر القطعة = الإجمالي).
 * 2. إذا كانت الكمية كراتين فقط: يعرض سعر الكرتونة وتكون المعادلة (الكراتين × سعر الكرتونة = الإجمالي).
 * 3. إذا اجتمعت الكراتين والقطع: يعرض سعري الوحدتين بوضوح (سعر الكرتونة وسعر القطعة).
 * 4. يحترم السعر المستقل للقطعة إن وجد في الصنف أو بند الفاتورة.
 */
export function formatInvoiceItemPrice(
  item: InvoiceItem,
  independentPiecePrice?: number
): FormattedItemPrice {
  const cartons = item.cartons || 0;
  const pieces = item.pieces || 0;
  const ppc = item.piecesPerCarton && item.piecesPerCarton > 0 ? item.piecesPerCarton : 1;
  const cartonPrice = item.unitPrice || 0;

  // التحقق من السعر المستقل للقطعة إن كان محدداً، وإلا يتم اشتقاقه من قسمة سعر الكرتونة على عدد القطع
  const piecePrice =
    item.piecePrice !== undefined && item.piecePrice > 0
      ? item.piecePrice
      : independentPiecePrice !== undefined && independentPiecePrice > 0
        ? independentPiecePrice
        : cartonPrice / ppc;

  const isPiecesOnly = cartons === 0 && pieces > 0;
  const isCartonsOnly = cartons > 0 && pieces === 0;
  const isMixed = cartons > 0 && pieces > 0;

  const fmt = (n: number) =>
    n === Math.round(n)
      ? n.toLocaleString('en-US')
      : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  let quantityLabel = '';
  let unitPriceLabel = '';
  let detailedMathLabel = '';
  let effectiveUnitPrice = cartonPrice;

  if (isPiecesOnly) {
    quantityLabel = `${pieces} ق`;
    effectiveUnitPrice = piecePrice;
    unitPriceLabel = fmt(piecePrice);
    detailedMathLabel = `${pieces} ق × ${fmt(piecePrice)}`;
  } else if (isCartonsOnly) {
    quantityLabel = `${cartons} ${item.unit || 'كرتونة'}`;
    effectiveUnitPrice = cartonPrice;
    unitPriceLabel = fmt(cartonPrice);
    detailedMathLabel = `${cartons} ${item.unit || 'كرتونة'} × ${fmt(cartonPrice)}`;
  } else if (isMixed) {
    quantityLabel = `${cartons} ك + ${pieces} ق`;
    effectiveUnitPrice = cartonPrice;
    unitPriceLabel = `${fmt(cartonPrice)} / ك · ${fmt(piecePrice)} / ق`;
    detailedMathLabel = `(${cartons} ك × ${fmt(cartonPrice)}) + (${pieces} ق × ${fmt(piecePrice)})`;
  } else {
    // رصيد صفر أو غير محدد
    quantityLabel = `0 ${item.unit || 'كرتونة'}`;
    unitPriceLabel = fmt(cartonPrice);
    detailedMathLabel = `0 × ${fmt(cartonPrice)}`;
  }

  return {
    quantityLabel,
    unitPriceLabel,
    detailedMathLabel,
    effectiveUnitPrice,
    isPiecesOnly,
    isCartonsOnly,
    isMixed,
    cartonPrice,
    piecePrice,
  };
}
