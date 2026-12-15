import React from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { Modal } from './Modal';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title?: string;
  itemName?: string;
  warningDetails?: string;
  description?: string;
  confirmButtonText?: string;
  confirmText?: string;
  cancelButtonText?: string;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title = 'تأكيد الحذف',
  itemName,
  warningDetails,
  description,
  confirmButtonText,
  confirmText,
  cancelButtonText = 'إلغاء',
}) => {
  const displayDetails = warningDetails || description || 'لا يمكن التراجع عن هذه العملية بعد التأكيد.';
  const displayConfirmText = confirmButtonText || confirmText || 'نعم، حذف';
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      maxWidth="sm"
    >
      <div className="space-y-4 pt-1">
        <div className="flex items-start gap-3 p-3.5 bg-rose-50 dark:bg-rose-950/40 rounded-2xl border border-rose-200 dark:border-rose-500/30">
          <div className="p-2 bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400 rounded-xl shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div className="space-y-1 text-right">
            <h4 className="font-black text-sm text-slate-900 dark:text-white">
              هل تريد حذف هذا العنصر؟
            </h4>
            {itemName && (
              <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                {itemName}
              </p>
            )}
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {displayDetails}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 px-4 btn-glass-secondary rounded-xl text-sm cursor-pointer"
          >
            {cancelButtonText}
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="flex-1 py-2.5 px-4 bg-rose-600 hover:bg-rose-500 active:scale-97 text-white font-black rounded-xl text-sm transition shadow-lg shadow-rose-950/30 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>{displayConfirmText}</span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
