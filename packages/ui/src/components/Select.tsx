/** 原生 select 换肤（可访问性免费）。 */
import { useId, type SelectHTMLAttributes } from 'react';
import { cx } from '../design/cx';
import { Icon } from './Icon';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange' | 'children'> {
  value: string;
  onChange(value: string): void;
  options: readonly SelectOption[];
  label?: string;
}

export function Select({ value, onChange, options, label, className, id, disabled, ...rest }: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className={cx('ff-field', className)}>
      {label ? (
        <label className="ff-field__label" htmlFor={fieldId}>
          {label}
        </label>
      ) : null}
      <span className="ff-select-wrap">
        <select
          id={fieldId}
          className="ff-select"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.currentTarget.value)}
          {...rest}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
        <Icon className="ff-select__chevron" name="chevronDown" size={14} />
      </span>
    </div>
  );
}
