/** 「关于」对话框：AGPL-3.0-only 许可与 NOTICE 摘要。 */
import { Dialog } from '@failfish-studio/ui';

export interface AboutDialogProps {
  open: boolean;
  onClose(): void;
}

export function AboutDialog({ open, onClose }: AboutDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="关于 failfish Studio" width={560}>
      <div className="ff-about">
        <div className="ff-about__brand">
          <svg className="ff-about__logo" viewBox="0 0 128 128" aria-hidden="true">
            <rect x="4" y="4" width="120" height="120" rx="28" fill="var(--ff-accent)" />
            <path d="M30 64c14-20 34-24 50-14l14-12v52L80 78c-16 10-36 6-50-14z" fill="#fff" opacity="0.92" />
            <circle cx="42" cy="58" r="4" fill="var(--ff-accent)" />
          </svg>
          <div>
            <div className="ff-about__name">failfish Studio</div>
            <div className="ff-about__tagline">以积木为脚本的创意编程工具</div>
          </div>
        </div>
        <section className="ff-about__section">
          <h3>许可</h3>
          <p>
            本产品 failfish-studio（monorepo 内全部代码）以
            <strong> AGPL-3.0-only </strong>
            发布，版权归 failfish-Studio（2026）。完整许可证见仓库根目录 LICENSE。
          </p>
        </section>
        <section className="ff-about__section">
          <h3>上游致谢（NOTICE 摘要）</h3>
          <ul>
            <li>
              <strong>TurboWarp</strong>（AGPL-3.0）：迁移基线与语义参考；云变量继续使用 TurboWarp
              云变量服务器。
            </li>
            <li>
              <strong>Scratch</strong>（MIT）：积木编程模型、视觉隐喻与交互范式的灵感来源。
            </li>
            <li>
              <strong>Blockly</strong>（Apache-2.0）：scratch-blocks 的上游。
            </li>
          </ul>
          <p className="ff-about__muted">
            各分叉仓库保留其各自的 LICENSE 与 NOTICE，随代码迁移。依赖许可见各自 npm 包。
          </p>
        </section>
        <section className="ff-about__section">
          <h3>隐私边界</h3>
          <p>
            默认不发起任何网络请求；唯一例外是云变量服务器（默认
            wss://clouddata.turbowarp.org）与你自行填写的远程扩展/插件/类库地址。所有项目数据保存在本地浏览器。
          </p>
        </section>
      </div>
    </Dialog>
  );
}
