/**
 * 设计令牌（design tokens）：全部组件样式的唯一颜色/尺寸来源。
 * 样式层禁止写死颜色（积木类色除外），一律通过这些 CSS 变量取值。
 * 亮暗两套；`[data-theme='dark']` 挂在 html 上切换。
 * 文字/背景对比度均按 WCAG AA（≥4.5:1）校验。
 */

export const TOKENS_CSS = `:root {
  /* 语义色（亮色） */
  --ff-surface: #fafbfd;
  --ff-raised: #f1f4f9;
  --ff-surface-hover: #e9edf5;
  --ff-surface-active: #dde3ee;
  --ff-border: #d8dfe9;
  --ff-border-faint: #e9eef5;
  --ff-border-strong: #9aa8bd;
  --ff-text: #1b2434;
  --ff-text-muted: #52607a;
  --ff-accent: #3f79e8;
  --ff-accent-hover: #3568d4;
  --ff-accent-active: #2b5ac2;
  --ff-accent-strong: #2b5fd9;
  --ff-on-accent-strong: #ffffff;
  --ff-accent-strong-hover: #3f79e8;
  --ff-accent-strong-active: #234fbe;
  --ff-danger: #c22f3b;
  --ff-danger-hover: #a92b36;
  --ff-danger-strong: #b3242f;
  --ff-on-danger-strong: #ffffff;
  --ff-danger-strong-hover: #9c1f29;
  --ff-danger-strong-active: #851a22;
  --ff-success: #167a41;
  --ff-success-hover: #10602f;
  --ff-warning: #8a5a10;
  --ff-warning-hover: #6f4708;

  /* 积木类色（固定，不随主题变化；亮暗文字对比均已校验） */
  --ff-block-event: #f2b230;
  --ff-block-control: #e5931a;
  --ff-block-operator: #59c059;
  --ff-block-variable: #ee7d16;
  --ff-block-object: #3f79e8;
  --ff-block-procedure: #ff6680;
  --ff-block-sensing: #4cbfe6;
  --ff-block-looks: #9966ff;
  --ff-block-sound: #cf65cf;
  --ff-block-neutral: #7d8ca3;
  /* 积木上的文字/输入槽（对九种类色对比度均 ≥4.5:1） */
  --ff-block-text: #0a0e18;
  --ff-block-socket: rgba(9, 14, 26, 0.25);
  --ff-block-select-bg: rgba(255, 255, 255, 0.3);
  --ff-block-input-bg: #ffffff;
  --ff-block-input-text: #17233c;
  --ff-block-input-border: rgba(9, 14, 26, 0.18);

  /* 间距（4px 栅格） */
  --ff-space-1: 4px;
  --ff-space-2: 8px;
  --ff-space-3: 12px;
  --ff-space-4: 16px;
  --ff-space-5: 24px;
  --ff-space-6: 32px;
  --ff-space-7: 48px;
  --ff-space-8: 64px;

  /* 圆角 */
  --ff-radius-sm: 4px;
  --ff-radius-md: 8px;
  --ff-radius-lg: 12px;
  --ff-radius-full: 999px;

  /* 阴影 */
  --ff-shadow-1: 0 1px 2px rgba(9, 14, 26, 0.08);
  --ff-shadow-2: 0 2px 8px rgba(9, 14, 26, 0.16);
  --ff-shadow-3: 0 8px 28px rgba(9, 14, 26, 0.22);

  /* 字号 / 字体栈（system-ui 优先 + 中文字体） */
  --ff-font-size-xs: 11px;
  --ff-font-size-sm: 12px;
  --ff-font-size-md: 14px;
  --ff-font-size-lg: 16px;
  --ff-font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'PingFang SC',
    'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif;
  --ff-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono',
    monospace;

  /* 动效 */
  --ff-dur-fast: 120ms;
  --ff-dur-mid: 220ms;
  --ff-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --ff-ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
}

[data-theme='dark'] {
  --ff-surface: #131822;
  --ff-raised: #1a2130;
  --ff-surface-hover: #222b3d;
  --ff-surface-active: #2a3448;
  --ff-border: #2c3648;
  --ff-border-faint: #232d3e;
  --ff-border-strong: #46536b;
  --ff-text: #e7ecf5;
  --ff-text-muted: #a3adc2;
  --ff-accent: #5b8ff0;
  --ff-accent-hover: #6f9df2;
  --ff-accent-active: #4a7de5;
  --ff-accent-strong: #89aeff;
  --ff-on-accent-strong: #0c1424;
  --ff-accent-strong-hover: #a0c0ff;
  --ff-accent-strong-active: #7ba0f5;
  --ff-danger: #ff9a9e;
  --ff-danger-hover: #ffaab2;
  --ff-danger-strong: #ff9a9e;
  --ff-on-danger-strong: #240a0c;
  --ff-danger-strong-hover: #ffaab2;
  --ff-danger-strong-active: #ff858c;
  --ff-success: #58d99b;
  --ff-success-hover: #79e0ad;
  --ff-warning: #f2c76a;
  --ff-warning-hover: #f7d389;

  --ff-shadow-1: 0 1px 2px rgba(0, 0, 0, 0.4);
  --ff-shadow-2: 0 2px 8px rgba(0, 0, 0, 0.44);
  --ff-shadow-3: 0 8px 28px rgba(0, 0, 0, 0.55);
}

/* 积木类色与积木文字色在暗色下保持不变（Scratch 手感） */
[data-theme='dark'] {
  --ff-block-neutral: #7d8ca3;
}
`;

/** 安装设计令牌（幂等：重复调用只注入一次）。 */
export function installDesignTokens(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector("style[data-ff-tokens]")) return;
  const style = document.createElement('style');
  style.setAttribute('data-ff-tokens', '');
  style.textContent = TOKENS_CSS;
  document.head.appendChild(style);
}
