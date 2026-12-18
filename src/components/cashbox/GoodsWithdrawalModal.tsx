import React, { useState, useEffect } from 'react';
import {
  Package,
  User,
  Coins,
  DollarSign,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { Modal } from '../common/Modal';
import { NumberInput } from '../common/NumberInput';
import { AppSettings, Product } from '../../types';
import { LocalDatabase } from '../../services/db';

interface GoodsWithdrawalModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  products: Product[];
  onSuccess: () => void;
}

export const GoodsWithdrawalModal: React.FC<GoodsWithdrawalModalProps> = ({
  isOpen,
  onClose,
  settings,
  products,
  onSuccess,
}) => {
  const hasPartner = Boolean(settings.hasPartner);
  const ownerName = (settings.ownerName || '').trim() || 'صاحب المشروع';
  const partnerLabel = (settings.partnerName || '').trim() || 'الشريك';

  const [person, setPerson] = useState<'abdallah' | 'partner'>(hasPartner ? 'partner' : 'abdallah');
  const [productId, setProductId] = useState<string>(products[0]?.id || '');
  const [cartons, setCartons] = useState<number>(0);
  const [pieces, setPieces] = useState<number>(0);
  const [notes, setNotes] = useState<string>('');
  const [date, setDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPerson(hasPartner ? 'partner' : 'abdallah');
      setCartons(0);
      setPieces(0);
      setNotes('');
      setFormError(null);
      setDate(new Date().toISOString().slice(0, 10));
      if (!productId && products[0]?.id) {
        setProductId(products[0].id);
      }
    }
  }, [isOpen, products, productId, hasPartner]);

  if (!isOpen) return null;

  const selectedProduct = products.find((p) => p.id === productId) || products[0];
  const ppc = selectedProduct?.piecesPerCarton || 1;
  const totalPiecesWithdrawn = cartons * ppc + pieces;

  // Cost calculation
  const costPerCarton = selectedProduct?.purchaseCost || 0;
  const costCurrency = selectedProduct?.costCurrency || 'USD';
  const totalCost = (totalPiecesWithdrawn / ppc) * costPerCarton;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) {
      setFormError('يرجى اختيار مادة من المخزون');
      return;
    }
    if (totalPiecesWithdrawn <= 0) {
      setFormError('يرجى تحديد كمية سحب أكبر من صفر');
      return;
    }
    setFormError(null);

    LocalDatabase.addGoodsWithdrawal({
      person,
      productId: selectedProduct.id,
      productName: selectedProduct.name,
      unit: selectedProduct.unit || 'كرتونة',
      cartons,
      pieces,
      totalPieces: totalPiecesWithdrawn,
      unitCost: costPerCarton,
      totalCost,
      currency: costCurrency,
      date: new Date(date).toISOString(),
      notes: notes.trim(),
    });

    onSuccess();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="تسجيل سحب بضاعة شخصي بسعر التكلفة"
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 font-display">
        {/* Accounting explanation */}
        <div className="p-3.5 bg-amber-50 dark:bg-amber-950/30 rounded-2xl border border-amber-200 dark:border-amber-900/40 text-xs text-amber-900 dark:text-amber-300 leading-relaxed">
          <strong>قاعدة المحاسبة:</strong> تخصم هذه البضاعة من المخزون <strong>بسعر التكلفة الصافي للمورد</strong> وتسجل في حساب المسحوبات الشخصية دون احتساب أي أرباح، مع الحفاظ على سلامة الصندوق.
        </div>

        {formError && (
          <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 rounded-xl text-xs font-bold flex items-center gap-2">
            <span>⚠️</span>
            <span>{formError}</span>
          </div>
        )}

        {/* Who is withdrawing */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
            صاحب المسحوب <span className="text-red-500">*</span>
          </label>
          <div className={`grid ${hasPartner ? 'grid-cols-2' : 'grid-cols-1'} gap-2`}>
            {hasPartner && (
              <button
                type="button"
                onClick={() => setPerson('partner')}
                className={`p-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                  person === 'partner'
                    ? 'bg-cyan-500/15 border-cyan-500 text-sky-800 dark:text-cyan-200 shadow-xs'
                    : 'glass-subcard text-slate-700 dark:text-slate-300'
                }`}
              >
                <User className="w-4 h-4" />
                <span>{partnerLabel} (رأس المال)</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setPerson('abdallah')}
              className={`p-3 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-2 cursor-pointer ${
                person === 'abdallah'
                  ? 'bg-cyan-500/15 border-cyan-500 text-sky-800 dark:text-cyan-200 shadow-xs'
                  : 'glass-subcard text-slate-700 dark:text-slate-300'
              }`}
            >
              <User className="w-4 h-4" />
              <span>{ownerName} (مسحوب شخصي)</span>
            </button>
          </div>
        </div>

        {/* Product Selection */}
        <div>
          <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
            المادة المسحوبة من المخزون <span className="text-red-500">*</span>
          </label>
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
            className="glass-input w-full h-11 px-3 rounded-xl text-sm font-bold"
            required
          >
            {products
              .filter((p) => !p.isArchived)
              .map((prod) => (
                <option key={prod.id} value={prod.id}>
                  {prod.name} (متوفر: {Math.floor(prod.totalPiecesInStock / (prod.piecesPerCarton || 1))} كرتونة و {prod.totalPiecesInStock % (prod.piecesPerCarton || 1)} قطعة)
                </option>
              ))}
          </select>
        </div>

        {/* Quantities: Cartons & Pieces */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              عدد الطرود / الكراتين
            </label>
            <NumberInput
              value={cartons}
              onChange={setCartons}
              placeholder="0"
              min={0}
              className="text-base font-black font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              قطع مفردة إضافية
            </label>
            <NumberInput
              value={pieces}
              onChange={setPieces}
              placeholder="0"
              min={0}
              className="text-base font-black font-mono"
            />
          </div>
        </div>

        {/* Total Cost Display at Cost Price */}
        <div className="glass-subcard p-4 rounded-2xl flex items-center justify-between">
          <div>
            <span className="text-xs font-bold text-slate-600 dark:text-slate-400 block">
              القيمة المسجلة بسعر التكلفة:
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              سعر الكرتونة جملة: {costPerCarton.toLocaleString()} {costCurrency === 'USD' ? '$' : 'ل.س'}
            </span>
          </div>
          <span className="text-lg font-black text-sky-600 dark:text-cyan-400 font-mono">
            {costCurrency === 'USD' ? '$' : ''}{totalCost.toLocaleString('en-US', { maximumFractionDigits: 2 })} {costCurrency === 'SYP' ? 'ل.س' : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              تاريخ السحب
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="glass-input w-full h-11 px-3 rounded-xl text-sm font-bold font-mono"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
              ملاحظات
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="مثال: استهلاك منزلي، عينات..."
              className="glass-input w-full h-11 px-3 rounded-xl text-sm"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="btn-glass-secondary px-4 py-2.5 rounded-xl text-xs cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            className="btn-neon-primary px-6 py-2.5 rounded-xl text-xs cursor-pointer"
          >
            تأكيد سحب البضاعة
          </button>
        </div>
      </form>
    </Modal>
  );
};
