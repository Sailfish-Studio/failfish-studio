/**
 * 设置对话框：主题 / 密度 / 动效强度 / 快捷键自定义 / 云变量 / MCP / 移动端辅助。
 * 全部改动即时 setSettings 持久化（localStorage 'ff-settings'）。
 * 自包含组件：未传 props 时读写 uiStore.activeDialog（经 registerPanelComponent 挂 'app.settings'）。
 */
import { useEffect, useState } from 'react';
import {
  commandRegistry,
  mcpBridge,
  useUiStore,
  type EditorCommand,
  type EditorSettings,
} from '@failfish-studio/editor';
import { Checkbox, Dialog, Select, TextField } from '@failfish-studio/ui';

export interface SettingsDialogProps {
  /** 缺省时按 uiStore.activeDialog === 'app.settings' 判定 */
  open?: boolean;
  onClose?(): void;
}

function SettingsSection({ title, children, note }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="ff-settings__section">
      <h3 className="ff-settings__section-title">{title}</h3>
      {note ? <p className="ff-settings__note">{note}</p> : null}
      <div className="ff-settings__fields">{children}</div>
    </section>
  );
}

export function SettingsDialog(props: SettingsDialogProps) {
  const activeDialog = useUiStore((s) => s.activeDialog);
  const settings = useUiStore((s) => s.settings);
  const open = props.open ?? activeDialog === 'app.settings';
  const close = () => (props.onClose ?? (() => useUiStore.getState().setDialog(null)))();
  const setSettings = (partial: Partial<EditorSettings>): void =>
    useUiStore.getState().setSettings(partial);

  // 打开时刷新命令列表（新注册命令进入快捷键表）
  const [commands, setCommands] = useState<EditorCommand[]>([]);
  useEffect(() => {
    if (open) setCommands(commandRegistry.list().filter((c) => c.shortcut !== undefined));
  }, [open]);

  return (
    <Dialog open={open} onClose={close} title="设置" width={720}>
      <div className="ff-settings">
        <SettingsSection title="外观">
          <Select
            label="主题"
            value={settings.theme}
            onChange={(theme) => setSettings({ theme: theme as typeof settings.theme })}
            options={[
              { value: 'light', label: '浅色' },
              { value: 'dark', label: '深色' },
              { value: 'system', label: '跟随系统' },
            ]}
          />
          <Select
            label="密度"
            value={settings.density}
            onChange={(density) => setSettings({ density: density as typeof settings.density })}
            options={[
              { value: 'comfortable', label: '舒适' },
              { value: 'compact', label: '紧凑' },
            ]}
          />
          <Select
            label="动效强度"
            value={settings.motion}
            onChange={(motion) => setSettings({ motion: motion as typeof settings.motion })}
            options={[
              { value: 'full', label: '完整' },
              { value: 'reduced', label: '减弱' },
              { value: 'off', label: '关闭' },
            ]}
          />
        </SettingsSection>

        <SettingsSection
          title="快捷键"
          note="覆盖格式如 Mod+S、Ctrl+Shift+P、F5（Mod = Ctrl/Cmd）。留空恢复默认。"
        >
          <div className="ff-settings__keymap">
            {commands.length === 0 ? (
              <p className="ff-settings__note">暂无带快捷键的命令。</p>
            ) : (
              commands.map((cmd) => (
                <div key={cmd.id} className="ff-settings__keymap-row">
                  <span className="ff-settings__keymap-name" title={cmd.id}>
                    {cmd.title}
                  </span>
                  <span className="ff-settings__keymap-default">{cmd.shortcut}</span>
                  <TextField
                    className="ff-settings__keymap-input"
                    aria-label={`覆盖「${cmd.title}」的快捷键`}
                    placeholder="默认"
                    value={settings.keymapOverrides[cmd.id] ?? ''}
                    onChange={(value) => {
                      const trimmed = value.trim();
                      const overrides = { ...settings.keymapOverrides };
                      // 留空 = 恢复默认（存为默认快捷键，行为等价且可持久化合并）
                      overrides[cmd.id] = trimmed.length > 0 ? trimmed : (cmd.shortcut ?? '');
                      setSettings({ keymapOverrides: overrides });
                    }}
                  />
                </div>
              ))
            )}
          </div>
        </SettingsSection>

        <SettingsSection
          title="云变量"
          note="默认 wss://clouddata.turbowarp.org——继续使用 TurboWarp 云变量服务器；这是本产品默认允许的唯一网络端点，仅当项目使用云变量（☁ 开头）时连接。"
        >
          <TextField
            label="云变量服务器 URL"
            value={settings.cloudServerUrl}
            placeholder="wss://clouddata.turbowarp.org"
            onChange={(cloudServerUrl) => setSettings({ cloudServerUrl })}
          />
          <TextField
            label="用户名"
            value={settings.cloudUsername}
            placeholder="连接云服务器时使用的用户名"
            onChange={(cloudUsername) => setSettings({ cloudUsername })}
          />
        </SettingsSection>

        <SettingsSection
          title="外部工具（MCP）"
          note="默认关闭，需显式启用。启用后仅暴露工具接口（BroadcastChannel 'failfish-mcp' 与 window.__failfishMcp__），不含任何 AI 功能。"
        >
          <Checkbox
            label="启用 MCP 工具桥"
            checked={settings.mcpEnabled}
            onChange={(enabled) => {
              try {
                if (enabled) mcpBridge.enable();
                else mcpBridge.disable();
              } catch {
                // 开关失败时保持原状
              }
            }}
          />
        </SettingsSection>

        <SettingsSection
          title="移动端辅助"
          note="在桌面端显示屏幕虚拟按键条（撤销/重做/修饰键/方向键），便于触屏设备编辑。"
        >
          <Checkbox
            label="在桌面模式显示虚拟按键条"
            checked={settings.mobileAssistOnDesktop}
            onChange={(mobileAssistOnDesktop) => setSettings({ mobileAssistOnDesktop })}
          />
        </SettingsSection>
      </div>
    </Dialog>
  );
}
