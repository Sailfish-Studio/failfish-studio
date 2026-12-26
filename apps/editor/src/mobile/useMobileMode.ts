/**
 * 移动模式检测：pointer:coarse 或视口 <900px 时开启；
 * TopBar 的手动切换优先于自动检测（仅在指针类型环境变化时重新同步）。
 */
import { useEffect } from 'react';
import { useUiStore } from '@failfish-studio/editor';

const COARSE_QUERY = '(pointer: coarse)';
const NARROW_WIDTH = 900;

function detectMobile(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia(COARSE_QUERY).matches;
  return coarse || window.innerWidth < NARROW_WIDTH;
}

export function useMobileMode(): void {
  useEffect(() => {
    // 初次检测（含视口宽度）
    useUiStore.getState().setMobileMode(detectMobile());
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(COARSE_QUERY);
    // 仅在指针类型环境变化时同步，避免覆盖用户的手动选择
    const onChange = (): void => useUiStore.getState().setMobileMode(detectMobile());
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
}
