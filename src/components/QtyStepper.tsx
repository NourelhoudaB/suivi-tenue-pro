import type { ChangeEvent } from 'react';

interface QtyStepperProps {
  value: string;
  onChange: (next: string) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Champ quantité tactile pensé pour mobile :
 * - Grands boutons "-" et "+" (>= 44x44px)
 * - Champ numérique centré, lisible, ouvrant le clavier numérique (inputMode="numeric")
 */
export function QtyStepper({
  value,
  onChange,
  min = 0,
  max,
  step = 1,
  placeholder = '0',
  ariaLabel = 'Quantité',
  className = '',
}: QtyStepperProps) {
  const numVal = value.trim() === '' ? 0 : parseInt(value, 10) || 0;

  function apply(next: number) {
    let clamped = Math.max(min, next);
    if (max !== undefined) clamped = Math.min(max, clamped);
    onChange(String(clamped));
  }

  function handleInput(e: ChangeEvent<HTMLInputElement>) {
    const raw = e.target.value.replace(/[^0-9]/g, '');
    if (raw === '') {
      onChange('');
      return;
    }
    let parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      onChange('');
      return;
    }
    if (max !== undefined && parsed > max) parsed = max;
    onChange(String(parsed));
  }

  const canDec = numVal > min;
  const canInc = max === undefined || numVal < max;

  return (
    <div className={`inline-flex items-stretch overflow-hidden rounded-xl border-2 border-gray-300 bg-white focus-within:border-brand ${className}`}>
      <button
        type="button"
        disabled={!canDec}
        onClick={() => apply(numVal - step)}
        aria-label={`Diminuer ${ariaLabel}`}
        className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center bg-surface text-xl font-extrabold text-ink transition-colors hover:bg-gray-200 active:bg-brand active:text-white disabled:opacity-35"
      >
        −
      </button>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        value={value}
        onChange={handleInput}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="min-h-[48px] w-full min-w-[64px] border-x border-gray-200 bg-white px-2 text-center text-lg font-extrabold text-ink focus:outline-none"
      />
      <button
        type="button"
        disabled={!canInc}
        onClick={() => apply(numVal + step)}
        aria-label={`Augmenter ${ariaLabel}`}
        className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center bg-surface text-xl font-extrabold text-ink transition-colors hover:bg-gray-200 active:bg-brand active:text-white disabled:opacity-35"
      >
        +
      </button>
    </div>
  );
}
