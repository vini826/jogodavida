import { ROULETTE_COLORS } from '../lib/format';

export function WheelDisplay({ value, spinning }: { value: number | null; spinning?: boolean }) {
  const shown = value ?? 0;
  return (
    <div
      className={`spin-display ${value !== null && !spinning ? 'pop' : ''}`}
      style={{ backgroundColor: value ? ROULETTE_COLORS[value] : '#9db8a4' }}
      aria-live="polite"
    >
      {value ?? '?'}
    </div>
  );
}

export function NumberGrid({
  onPick, marked = [], disabled = false, big = false,
}: {
  onPick: (n: number) => void;
  marked?: number[];
  disabled?: boolean;
  big?: boolean;
}) {
  return (
    <div className="wheel-grid">
      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
        <button
          key={n}
          type="button"
          disabled={disabled}
          className={`wheel-num ${marked.includes(n) ? 'sel' : ''}`}
          style={{ background: ROULETTE_COLORS[n], ...(big ? { minHeight: 76, fontSize: 32 } : {}) }}
          onClick={() => onPick(n)}
          aria-label={`Número ${n}`}
        >
          {n}
        </button>
      ))}
    </div>
  );
}
