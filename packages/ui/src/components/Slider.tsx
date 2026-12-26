/** 滑块：原生 input[type=range] 换肤；键盘方向键由原生提供。 */
import { useId, type ReactNode } from 'react';
import { cx } from '../design/cx';

export interface SliderProps {
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
  label?: string;
  disabled?: boolean;
  /** 是否显示数值（默认显示） */
  showValue?: boolean;
  /** 数值格式化 */
  format?(value: number): ReactNode;
  className?: string;
}

export function Slider({
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  label,
  disabled,
  showValue = true,
  format,
  className,
}: SliderProps) {
  const id = useId();
  return (
    <div className={cx('ff-field', className)}>
      {label ? (
        <label className="ff-field__label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      <div className="ff-slider">
        <input
          id={id}
          type="range"
          className="ff-slider__input"
          value={value}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          aria-valuetext={format ? String(format(value)) : undefined}
          onChange={(e) => onChange(Number(e.currentTarget.value))}
        />
        {showValue ? <span className="ff-slider__value">{format ? format(value) : value}</span> : null}
      </div>
    </div>
  );
}
