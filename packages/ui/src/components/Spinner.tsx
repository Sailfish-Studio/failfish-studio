/**
 * 加载指示环。降级：prefers-reduced-motion / data-motion 降级时切换为慢速透明度脉冲
 * （CSS 层处理，静止时仍是可辨认的环）。
 */
export interface SpinnerProps {
  /** 边长（px） */
  size?: 'sm' | 'md' | 'lg';
  /** 无障碍播报文本，默认「加载中」；传空字符串则不播报 */
  label?: string;
  className?: string;
}

export function Spinner({ size = 'md', label = '加载中', className }: SpinnerProps) {
  return (
    <span role="status" className={className} style={{ display: 'inline-flex' }}>
      <span className={`ff-spinner${size !== 'md' ? ` ff-spinner--${size}` : ''}`} aria-hidden="true" />
      {label ? <span className="ff-visually-hidden">{label}</span> : null}
    </span>
  );
}
