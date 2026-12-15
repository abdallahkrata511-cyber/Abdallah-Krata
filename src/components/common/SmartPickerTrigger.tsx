import React from 'react';
import { Search, ChevronDown, X, CheckCircle2 } from 'lucide-react';

interface SmartPickerTriggerProps {
  label?: string;
  placeholder?: string;
  selectedTitle?: string;
  selectedSubtitle?: string;
  selectedBadge?: string;
  onClick: () => void;
  onClear?: () => void;
  disabled?: boolean;
  required?: boolean;
}

export const SmartPickerTrigger: React.FC<SmartPickerTriggerProps> = ({
  label,
  placeholder = 'اضغط للبحث والاختيار...',
  selectedTitle,
  selectedSubtitle,
  selectedBadge,
  onClick,
  onClear,
  disabled = false,
  required = false,
}) => {
  const isSelected = Boolean(selectedTitle);

  return (
    <div className="w-full space-y-1">
      {label && (
        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
          {label} {required && <span className="text-red-500">*</span>}
        </label>
      )}

      {isSelected ? (
        <div className="flex items-center justify-between p-3 rounded-2xl bg-sky-50/70 dark:bg-cyan-500/10 border border-sky-200 dark:border-cyan-500/30 transition">
          <div
            onClick={disabled ? undefined : onClick}
            className={`flex-1 min-w-0 ${disabled ? '' : 'cursor-pointer'}`}
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-cyan-400 shrink-0" />
              <span className="text-sm font-black text-slate-900 dark:text-white truncate">
                {selectedTitle}
              </span>
              {selectedBadge && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 dark:bg-cyan-500/20 text-sky-700 dark:text-cyan-300 shrink-0">
                  {selectedBadge}
                </span>
              )}
            </div>
            {selectedSubtitle && (
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate pr-6">
                {selectedSubtitle}
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                disabled={disabled}
                className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition cursor-pointer"
                title="إلغاء التحديد"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClick}
              disabled={disabled}
              className="px-2.5 py-1 text-xs font-bold text-sky-600 dark:text-cyan-300 hover:bg-sky-100/60 dark:hover:bg-cyan-500/15 rounded-lg transition cursor-pointer"
            >
              تغيير
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          className="w-full h-12 px-3.5 rounded-2xl glass-input hover:border-cyan-400 dark:hover:border-cyan-400/60 flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400 text-sm font-semibold transition active:scale-[0.99] cursor-pointer"
        >
          <div className="flex items-center gap-2 truncate">
            <Search className="w-4 h-4 text-sky-600 dark:text-cyan-400 shrink-0" />
            <span className="truncate">{placeholder}</span>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        </button>
      )}
    </div>
  );
};
