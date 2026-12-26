/** 搜索输入：onChange 防抖 300ms；清空按钮立即提交。 */
import { useEffect, useId, useState, type ReactNode } from 'react';
import { cx } from '../design/cx';
import { Icon } from './Icon';
import { IconButton } from './IconButton';

export interface SearchInputProps {
  /** 已提交的查询值（受控；防抖 300ms 后同步） */
  value: string;
  onChange(value: string): void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  /** 防抖毫秒数，默认 300 */
  debounceMs?: number;
  className?: string;
  children?: ReactNode;
}

export function SearchInput({
  value,
  onChange,
  label,
  placeholder,
  disabled,
  debounceMs = 300,
  className,
  children,
}: SearchInputProps) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  // 外部值变化（如父级重置）时同步草稿
  useEffect(() => {
    setDraft((current) => (current === value ? current : value));
  }, [value]);
  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => onChange(draft), debounceMs);
    return () => window.clearTimeout(timer);
  }, [draft, value, onChange, debounceMs]);
  return (
    <div className={cx('ff-field', className)}>
      {label ? (
        <label className="ff-field__label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      <span className="ff-search-input">
        <Icon className="ff-search-input__icon" name="search" size={14} />
        <input
          id={id}
          type="search"
          className="ff-input"
          role="searchbox"
          value={draft}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => setDraft(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && draft !== value) onChange(draft);
          }}
        />
        {draft !== '' ? (
          <IconButton
            icon="close"
            label="清空搜索"
            size="sm"
            className="ff-search-input__clear"
            disabled={disabled}
            onClick={() => {
              setDraft('');
              onChange('');
            }}
          />
        ) : null}
        {children}
      </span>
    </div>
  );
}
