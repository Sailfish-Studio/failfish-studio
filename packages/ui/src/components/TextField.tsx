/** 受控文本输入（含多行）。label 与控件自动关联；error 时红框 + 提示文字。 */
import { useId, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cx } from '../design/cx';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string;
  onChange(value: string): void;
  label?: string;
  error?: string;
  multiline?: boolean;
  rows?: number;
}

export function TextField({
  value,
  onChange,
  label,
  error,
  multiline,
  rows,
  className,
  id,
  disabled,
  ...rest
}: TextFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const errorId = `${fieldId}-error`;
  return (
    <div className={cx('ff-field', className)}>
      {label ? (
        <label className="ff-field__label" htmlFor={fieldId}>
          {label}
        </label>
      ) : null}
      {multiline ? (
        <textarea
          id={fieldId}
          className={cx('ff-input', error && 'ff-input--invalid')}
          value={value}
          rows={rows}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(e.currentTarget.value)}
          {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)}
        />
      ) : (
        <input
          id={fieldId}
          className={cx('ff-input', error && 'ff-input--invalid')}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => onChange(e.currentTarget.value)}
          {...rest}
        />
      )}
      {error ? (
        <div className="ff-field__error" id={errorId} role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
