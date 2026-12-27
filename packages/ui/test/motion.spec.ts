/**
 * ui 动效纯逻辑测试（node 环境）：
 * - rectsIntersectWithinMargin：useViewportFade 同步兜底的几何核心
 *   （IO rootMargin 的近似 —— 观察建立时不依赖 IO 回调时序的首帧可见判定）。
 * - VIEWPORT_FADE_MARGIN 与 useViewportFade 的 IO rootMargin 保持一致。
 * - useClientLayoutEffect：无 window（SSR / node）环境退化为 useEffect。
 */
import { describe, expect, it } from 'vitest';
import { useEffect } from 'react';
import { rectsIntersectWithinMargin, useClientLayoutEffect, VIEWPORT_FADE_MARGIN } from '../src/design/motion';

describe('rectsIntersectWithinMargin', () => {
  const root = { top: 0, left: 0, bottom: 600, right: 400 };

  it('元素在容器内 → 相交', () => {
    expect(rectsIntersectWithinMargin({ top: 10, left: 10, bottom: 100, right: 100 }, root, 200)).toBe(true);
  });

  it('元素在容器下方：margin 阈值内相交、超出阈值不相交（阈值边界为不含）', () => {
    // 距容器底部 150px < 200px margin → 视为相交（提前揭示）
    expect(rectsIntersectWithinMargin({ top: 750, left: 0, bottom: 800, right: 100 }, root, 200)).toBe(true);
    // 恰好 200px 边界（top = bottom + margin）→ 不相交
    expect(rectsIntersectWithinMargin({ top: 800, left: 0, bottom: 900, right: 100 }, root, 200)).toBe(false);
    // 远超阈值 → 不相交（视口外不揭示）
    expect(rectsIntersectWithinMargin({ top: 1200, left: 0, bottom: 1300, right: 100 }, root, 200)).toBe(false);
  });

  it('元素在容器上方：margin 内相交、超出不相交', () => {
    // 距容器顶部 180px（底边 -120 > 0-200）→ 相交
    expect(rectsIntersectWithinMargin({ top: -250, left: 0, bottom: -180, right: 100 }, root, 200)).toBe(true);
    // 底边 -210 < -200 → 不相交
    expect(rectsIntersectWithinMargin({ top: -300, left: 0, bottom: -210, right: 100 }, root, 200)).toBe(false);
  });

  it('水平方向同样按 margin 判定', () => {
    expect(rectsIntersectWithinMargin({ top: 0, left: 500, bottom: 100, right: 550 }, root, 200)).toBe(true);
    expect(rectsIntersectWithinMargin({ top: 0, left: 700, bottom: 100, right: 800 }, root, 200)).toBe(false);
  });

  it('margin=0 退化为普通相交；零尺寸元素在容器内仍相交', () => {
    expect(rectsIntersectWithinMargin({ top: 5, left: 5, bottom: 5, right: 5 }, root, 0)).toBe(true);
    expect(rectsIntersectWithinMargin({ top: 601, left: 0, bottom: 700, right: 10 }, root, 0)).toBe(false);
  });
});

describe('useViewportFade 契约', () => {
  it('VIEWPORT_FADE_MARGIN 与 IO rootMargin（200px）一致', () => {
    expect(VIEWPORT_FADE_MARGIN).toBe(200);
  });

  it('无 window（SSR / node 测试态）时 useClientLayoutEffect 退化为 useEffect', () => {
    // node 测试环境本身即无 window —— 锁定降级路径，服务端渲染不发 layout effect 警告
    expect(typeof window).toBe('undefined');
    expect(useClientLayoutEffect).toBe(useEffect);
  });
});
