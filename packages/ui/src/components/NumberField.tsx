/**
 * 数字输入：输入框 + 按住持续步进的 ± 按钮；Shift 按下时步进 ×10。
 * 用 pointer events（setPointerCapture）保证触屏与鼠标行为一致。
 */
import { useCallback, useId, useRef, type ReactNode } from 'react';
import { cx } from '../design/cx';

export interface NumberFieldProps {
  value: number;
  onChange(value: number): void;
  label?: string;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
  /** 输入框后缀（如单位），随框渲染 */
  unit?: ReactNode;
  className?: string;
  placeholder?: string;
}

const clamp = (v: number, min: number | undefined, max: number | undefined): number => {
  let out = v;
  if (min !== undefined && out < min) out = min;
  if (max !== undefined && out > max) out = max;
  return out;
};

export function NumberField({
  value,
  onChange,
  label,
  step = 1,
  min,
  max,
  disabled,
  unit,
  className,
  placeholder,
}: NumberFieldProps) {
  const fieldId = useId();
  const holdRef = useRef<{ timeout?: number; interval?: number; shift: boolean }>({ shift: false });
  const stopHold = useCallback(() => {
    const hold = holdRef.current;
    if (hold.timeout !== undefined) window.clearTimeout(hold.timeout);
    if (hold.interval !== undefined) window.clearInterval(hold.interval);
    hold.timeout = undefined;
    hold.interval = undefined;
  }, []);
  const applyStep = useCallback(
    (dir: 1 | -1, shift: boolean) => {
      const delta = step * (shift ? 10 : 1) * dir;
      onChange(clamp(Number((value + delta).toFixed(6)), min, max));
    },
    [onChange, step, min, max, value],
  );
  const startHold = useCallback(
    (dir: 1 | -1) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const hold = holdRef.current;
      hold.shift = e.shiftKey;
      applyStep(dir, e.shiftKey);
      stopHold();
      hold.timeout = window.setTimeout(() => {
        hold.interval = window.setInterval(() => applyStep(dir, hold.shift), 80);
      }, 400);
    },
    [disabled, applyStep, stopHold],
  );

  const display = Number.isFinite(value) ? String(value) : '';

  return (
    <div className={cx('ff-field', className)}>
      {label ? (
        <label className="ff-field__label" htmlFor={fieldId}>
          {label}
        </label>
      ) : null}
      <div className="ff-number-field">
        <input
          id={fieldId}
          className="ff-input"
          inputMode="decimal"
          value={display}
          disabled={disabled}
          placeholder={placeholder}
          onChange={(e) => {
            const raw = e.currentTarget.value.trim();
            if (raw === '') return; // 清空过程中不提交
            const parsed = Number(raw);
            if (Number.isNaN(parsed)) return;
            onChange(clamp(parsed, min, max));
          }}
        />
        <button
          type="button"
          className="ff-number-field__btn ff-number-field__btn--minus"
          aria-label={`减少 ${step}`}
          disabled={disabled}
          onPointerDown={startHold(-1)}
          onPointerUp={stopHold}
          onPointerCancel={stopHold}
          onLostPointerCapture={stopHold}
          onContextMenu={(e) => e.preventDefault()}
          tabIndex={-1}
        >
          −
        </button>
        <button
          type="button"
          className="ff-number-field__btn"
          aria-label={`增加 ${step}（按住 Shift ×10）`}
          disabled={disabled}
          onPointerDown={startHold(1)}
          onPointerUp={stopHold}
          onPointerCancel={stopHold}
          onLostPointerCapture={stopHold}
          onContextMenu={(e) => e.preventDefault()}
          tabIndex={-1}
        >
          +
        </button>
        {unit ? <span className="ff-number-field__unit">{unit}</span> : null}
      </div>
    </div>
  );
}
