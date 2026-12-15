import React, { useState, useEffect, useRef } from 'react';
import { Plus, Minus } from 'lucide-react';

export function normalizeArabicDigits(str: string): string {
  if (!str) return '';
  return str
    .replace(/[٠-٩]/g, (d) => (d.charCodeAt(0) - 1632).toString())
    .replace(/[۰-۹]/g, (d) => (d.charCodeAt(0) - 1776).toString())
    .replace(/٫|,/g, '.');
}

interface NumberInputProps {
  value: number;
  onChange: (val: number) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  className?: string;
  showStepper?: boolean;
  disabled?: boolean;
  id?: string;
  autoFocus?: boolean;
}

export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onChange,
  min,
  max,
  step = 1,
  placeholder,
  className = '',
  showStepper = false,
  disabled = false,
  id,
  autoFocus = false,
}) => {
  // Use text state to allow seamless typing, backspacing, and digit replacement
  const [textValue, setTextValue] = useState<string>(
    value !== undefined && value !== null && !isNaN(value) ? value.toString() : ''
  );
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Synchronize when value changes externally AND user is not actively typing/focused
  useEffect(() => {
    if (!isFocused) {
      const currentParsed = parseFloat(normalizeArabicDigits(textValue));
      if (isNaN(currentParsed) || currentParsed !== value) {
        setTextValue(
          value !== undefined && value !== null && !isNaN(value) ? value.toString() : ''
        );
      }
    }
  }, [value, isFocused]);

  const handleFocus = () => {
    setIsFocused(true);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const normalized = normalizeArabicDigits(raw);

    // Filter to allow only numbers, minus (if min < 0), and single decimal dot
    let filtered = '';
    let hasDot = false;
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      if (ch >= '0' && ch <= '9') {
        filtered += ch;
      } else if (ch === '.' && !hasDot) {
        filtered += '.';
        hasDot = true;
      } else if (ch === '-' && i === 0 && (min === undefined || min < 0)) {
        filtered += '-';
      }
    }

    // If user starts typing a digit while the input was "0", seamlessly replace leading zero (e.g. "05" -> "5")
    if (filtered.length > 1 && filtered.startsWith('0') && filtered[1] !== '.') {
      filtered = filtered.replace(/^0+/, '');
      if (filtered === '') filtered = '0';
    }

    setTextValue(filtered);

    if (filtered === '' || filtered === '-') {
      onChange(0);
      return;
    }

    const parsed = parseFloat(filtered);
    if (!isNaN(parsed)) {
      // NOTE: Do NOT clamp min/max during typing so user can type multi-digit numbers freely!
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const normalized = normalizeArabicDigits(textValue.trim());
    if (normalized === '' || normalized === '-') {
      const defaultVal = min !== undefined ? Math.max(min, 0) : 0;
      setTextValue(defaultVal.toString());
      onChange(defaultVal);
      return;
    }

    let parsed = parseFloat(normalized);
    if (isNaN(parsed)) {
      parsed = min !== undefined ? Math.max(min, 0) : 0;
    } else {
      // Enforce bounds on blur only
      if (min !== undefined && parsed < min) {
        parsed = min;
      }
      if (max !== undefined && parsed > max) {
        parsed = max;
      }
    }

    // Format clean representation (avoid trailing dots)
    setTextValue(parsed.toString());
    onChange(parsed);
  };

  const handleIncrement = () => {
    const current = parseFloat(normalizeArabicDigits(textValue)) || 0;
    let next = current + step;
    if (step < 1) {
      next = Number(next.toFixed(2));
    }
    if (max !== undefined && next > max) return;
    onChange(next);
    setTextValue(next.toString());
  };

  const handleDecrement = () => {
    const current = parseFloat(normalizeArabicDigits(textValue)) || 0;
    let next = current - step;
    if (step < 1) {
      next = Number(next.toFixed(2));
    }
    if (min !== undefined && next < min) return;
    onChange(next);
    setTextValue(next.toString());
  };

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      {showStepper && (
        <button
          type="button"
          onClick={handleDecrement}
          disabled={disabled || (min !== undefined && value <= min)}
          className="w-11 h-11 shrink-0 flex items-center justify-center rounded-xl btn-glass-secondary active:scale-95 transition disabled:opacity-30 disabled:cursor-not-allowed select-none cursor-pointer"
          title="إنقاص"
          aria-label="إنقاص"
        >
          <Minus className="w-4 h-4" />
        </button>
      )}

      <input
        ref={inputRef}
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        autoCorrect="off"
        spellCheck="false"
        value={textValue}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        placeholder={placeholder}
        disabled={disabled}
        autoFocus={autoFocus}
        className="w-full h-11 px-3 text-center text-base sm:text-lg font-bold font-mono glass-input rounded-xl transition tabular-nums"
      />

      {showStepper && (
        <button
          type="button"
          onClick={handleIncrement}
          disabled={disabled || (max !== undefined && value >= max)}
          className="w-11 h-11 shrink-0 flex items-center justify-center rounded-xl bg-sky-50 hover:bg-sky-100 dark:bg-cyan-500/15 dark:hover:bg-cyan-500/25 text-sky-700 dark:text-cyan-300 active:scale-95 transition disabled:opacity-30 disabled:cursor-not-allowed select-none border border-sky-200 dark:border-cyan-500/30 cursor-pointer"
          title="زيادة"
          aria-label="زيادة"
        >
          <Plus className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
