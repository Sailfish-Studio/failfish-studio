/** 全局 toast 通知（uiStore.toasts），aria-live 播报，可手动关闭。 */
import { useUiStore, type ToastKind } from '@failfish-studio/editor';
import { cx, IconButton } from '@failfish-studio/ui';

const KIND_CLASS: Record<ToastKind, string> = {
  info: 'ff-toast--info',
  success: 'ff-toast--success',
  error: 'ff-toast--error',
  warn: 'ff-toast--warn',
};

export function ToastStack() {
  const toasts = useUiStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="ff-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('ff-toast', KIND_CLASS[t.kind])}>
          <span className="ff-toast__text">{t.text}</span>
          <IconButton
            icon="close"
            label="关闭通知"
            size="sm"
            className="ff-toast__close"
            onClick={() => useUiStore.getState().dismissToast(t.id)}
          />
        </div>
      ))}
    </div>
  );
}
