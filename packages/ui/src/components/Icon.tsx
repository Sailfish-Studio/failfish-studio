/**
 * 内联 SVG 图标集：统一 viewBox 24、stroke=currentColor（个别填充体）、size prop 控制边长。
 * 不引外部图标资源；给 label 时输出可访问图片，否则对辅助技术隐藏。
 */
import type { ReactNode } from 'react';

const P = (d: string): ReactNode => <path d={d} />;

export const ICON_PATHS = {
  play: P('M8.2 5.6v12.8L19 12z'),
  stop: P('M7.5 7.5h9v9h-9z'),
  record: (
    <>
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none" />
    </>
  ),
  undo: (
    <>
      <path d="M9 6 4 11l5 5" />
      <path d="M4 11h10.5a5.5 5.5 0 1 1 0 11H9" />
    </>
  ),
  redo: (
    <>
      <path d="M15 6l5 5-5 5" />
      <path d="M20 11H9.5a5.5 5.5 0 1 0 0 11H15" />
    </>
  ),
  plus: P('M12 5v14M5 12h14'),
  save: (
    <>
      <path d="M6 4h10.5L20 7.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
      <path d="M8 4v5h6V4" />
      <path d="M7 13h10v7" />
    </>
  ),
  export: (
    <>
      <path d="M12 15V4" />
      <path d="M8 8l4-4 4 4" />
      <path d="M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
      <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
      <path d="M10 11v6M14 11v6" />
    </>
  ),
  camera: (
    <>
      <path d="M4 19V8a1 1 0 0 1 1-1h2.3l1.7-2.5h6L16.7 7H19a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M3 3l18 18" />
      <path d="M10.6 5.7a9.9 9.9 0 0 1 1.4-.2c6 0 9.5 6.5 9.5 6.5a17.2 17.2 0 0 1-2.4 3.2" />
      <path d="M6.1 6.8A16.4 16.4 0 0 0 2.5 12s3.5 6.5 9.5 6.5a9.6 9.6 0 0 0 3.7-.7" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  lock: (
    <>
      <path d="M6 11h12v9H6z" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
    </>
  ),
  unlock: (
    <>
      <path d="M6 11h12v9H6z" />
      <path d="M8.5 11V8a3.5 3.5 0 0 1 6.9-.8" />
    </>
  ),
  chevronDown: P('M6 9l6 6 6-6'),
  chevronRight: P('M9 6l6 6-6 6'),
  search: (
    <>
      <circle cx="11" cy="11" r="6" />
      <path d="M16 16l5 5" />
    </>
  ),
  close: P('M6 6l12 12M18 6L6 18'),
  warning: (
    <>
      <path d="M12 4l9 15H3z" />
      <path d="M12 10v4" />
      <path d="M12 17h.01" />
    </>
  ),
  check: P('M5 13l4 4L19 7'),
  grid: P('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
  pin: (
    <>
      <path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  gear: (
    <>
      <path d="M12 2.6l1 2.6a7 7 0 0 1 2 1.2l2.7-.7 1.7 3-1.9 2a7 7 0 0 1 0 2.4l1.9 2-1.7 3-2.7-.7a7 7 0 0 1-2 1.2l-1 2.6h-3.4l-1-2.6a7 7 0 0 1-2-1.2l-2.7.7-1.7-3 1.9-2a7 7 0 0 1 0-2.4l-1.9-2 1.7-3 2.7.7a7 7 0 0 1 2-1.2l1-2.6z" />
      <circle cx="12" cy="12" r="3.2" />
    </>
  ),
  image: (
    <>
      <path d="M4 5h16v14H4z" />
      <circle cx="9" cy="10" r="1.6" />
      <path d="M5 17l4.5-4.5 3 3 3-3L20 17" />
    </>
  ),
  sound: (
    <>
      <path d="M4 10v4h3l5 4V6l-5 4z" />
      <path d="M15.5 9.5a4 4 0 0 1 0 5" />
      <path d="M18 7a7.5 7.5 0 0 1 0 10" />
    </>
  ),
  animation: (
    <>
      <path d="M4.5 5.5h15v13h-15z" />
      <path d="M4.5 9h15M4.5 15h15" />
      <path d="M9.5 5.5V9M9.5 15v3.5M14.5 5.5V9M14.5 15v3.5" />
    </>
  ),
  cube: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M12 12l8-4.5M12 12L4 7.5M12 12v9" />
    </>
  ),
  layers: (
    <>
      <path d="M12 4l8.5 4.5L12 13 3.5 8.5z" />
      <path d="M4.5 12.5L12 16.5l7.5-4" />
      <path d="M4.5 16.5L12 20.5l7.5-4" />
    </>
  ),
  terminal: (
    <>
      <path d="M3.5 5h17v14h-17z" />
      <path d="M7 10l3 2.5-3 2.5" />
      <path d="M12.5 15.5h4" />
    </>
  ),
  broadcast: (
    <>
      <circle cx="12" cy="18" r="1.5" />
      <path d="M8.2 15.2a5.6 5.6 0 0 1 7.6 0" />
      <path d="M5.5 11.8a9.4 9.4 0 0 1 13 0" />
    </>
  ),
  variable: (
    <>
      <path d="M7 4C5 4 4.5 6 4.5 12S5 20 7 20" />
      <path d="M17 4c2 0 2.5 2 2.5 8s-.5 8-2.5 8" />
      <path d="M9.5 10h5M9.5 14h5" />
    </>
  ),
  list: (
    <>
      <path d="M9 6.5h11M9 12h11M9 17.5h11" />
      <path d="M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />
    </>
  ),
  procedure: (
    <>
      <path d="M4 6.5h16v8h-6.8L12 17l-1.2-2.5H4z" />
      <path d="M8 10.5h8" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16" />
      <path d="M12 4c2.8 2.7 4 5 4 8s-1.2 5.3-4 8c-2.8-2.7-4-5-4-8s1.2-5.3 4-8z" />
    </>
  ),
  file: (
    <>
      <path d="M13.5 3.5H7a1.5 1.5 0 0 0-1.5 1.5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8.5z" />
      <path d="M13.5 3.5v5h5" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4.5 4.5 0 0 0 6.4.4l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.5 1.5" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4-.4l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5" />
    </>
  ),
  flag: (
    <>
      <path d="M6 21V4" />
      <path d="M6 5c4-2.5 8 2.5 12 0v8c-4 2.5-8-2.5-12 0z" />
    </>
  ),
  expand: P('M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15'),
  compress: P('M9 4v3.5A1.5 1.5 0 0 1 7.5 9H4M20 9h-3.5A1.5 1.5 0 0 1 15 7.5V4M15 20v-3.5a1.5 1.5 0 0 1 1.5-1.5H20M4 15h3.5A1.5 1.5 0 0 1 9 16.5V20'),
} as const;

export type IconName = keyof typeof ICON_PATHS;

export interface IconProps {
  name: IconName;
  /** 边长（px），默认 16 */
  size?: number;
  /** 提供时作为可访问名称（role=img + aria-label）；缺省对辅助技术隐藏 */
  label?: string;
  className?: string;
}

export function Icon({ name, size = 16, label, className }: IconProps) {
  const content = ICON_PATHS[name];
  return (
    <svg
      className={className ? `ff-icon ${className}` : 'ff-icon'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {content}
    </svg>
  );
}
