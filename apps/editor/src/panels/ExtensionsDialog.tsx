/**
 * 扩展与插件管理（'app.extensions'，modal Dialog）：
 * 本地文件 / 远程地址加载用户模块（loadModuleFromFile / loadModuleFromUrl），
 * 已安装列表（类库 + 模块/插件）与状态徽标、缺失类库提示、可选模块卸载。
 *
 * ⚠ 扩展与插件由用户自行提供，本项目不保证其安全，只做结构校验与错误隔离。
 */
import { useEffect, useRef, useState } from 'react';
import type { ModuleEntry } from '@failfish-studio/core';
import {
  describeModule,
  loadModuleFromFile,
  loadModuleFromUrl,
  useUiStore,
} from '@failfish-studio/editor';
import { Badge, Button, Dialog, IconButton, TextField } from '@failfish-studio/ui';
import { getBootHub } from '../boot/modules';

export interface ExtensionsDialogProps {
  /** 缺省时按 uiStore.activeDialog === 'app.extensions' 判定 */
  open?: boolean;
  onClose?(): void;
}

function toast(text: string, kind: 'info' | 'success' | 'error' | 'warn'): void {
  useUiStore.getState().pushToast(text, kind);
}

function stateBadge(entry: ModuleEntry): React.ReactNode {
  switch (entry.state) {
    case 'loaded':
      return <Badge variant="success">已加载</Badge>;
    case 'loading':
      return <Badge variant="warning">加载中</Badge>;
    case 'failed':
      return <Badge variant="danger">失败</Badge>;
    case 'registered':
      return <Badge>已注册</Badge>;
    default:
      return <Badge>已卸载</Badge>;
  }
}

function sourceLabel(entry: ModuleEntry): string {
  const meta = describeModule(entry.manifest);
  switch (meta.source) {
    case 'user-file':
      return `本地文件：${meta.origin ?? '(未知文件)'}`;
    case 'user-url':
      return `远程地址：${meta.origin ?? '(未知地址)'}`;
    default:
      return '内置';
  }
}

function ModuleRow({ entry, onChanged }: { entry: ModuleEntry; onChanged(): void }) {
  const hub = getBootHub();
  const meta = describeModule(entry.manifest);
  return (
    <div className="ff-ext__row">
      <div className="ff-ext__row-main">
        <div className="ff-ext__row-head">
          <span className="ff-ext__name">{meta.name}</span>
          <span className="ff-ext__version">v{meta.version}</span>
          {stateBadge(entry)}
        </div>
        <div className="ff-ext__source">{sourceLabel(entry)}</div>
        {meta.description ? <div className="ff-ext__desc">{meta.description}</div> : null}
        {entry.state === 'failed' && entry.error ? (
          <div className="ff-ext__error" role="alert">
            {entry.error}
          </div>
        ) : null}
      </div>
      {entry.manifest.optional ? (
        <IconButton
          icon="trash"
          label={`卸载 ${meta.name}`}
          title="卸载（仅可选模块）"
          onClick={() => {
            void hub.modules.unload(entry.manifest.id).then((result) => {
              if (result.ok) toast(`已卸载 ${meta.name}`, 'success');
              else toast(`卸载失败：${result.error}`, 'error');
              onChanged();
            });
          }}
        />
      ) : null}
    </div>
  );
}

export function ExtensionsDialog(props: ExtensionsDialogProps) {
  const activeDialog = useUiStore((s) => s.activeDialog);
  const open = props.open ?? activeDialog === 'app.extensions';
  const close = () => (props.onClose ?? (() => useUiStore.getState().setDialog(null)))();
  const hub = getBootHub();

  const [tick, setTick] = useState(0);
  const [loadingFile, setLoadingFile] = useState(false);
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [url, setUrl] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const bump = (): void => setTick((n) => n + 1);

  // 模块注册/装卸/失败 → 列表刷新（错误隔离：事件回调本身不抛）
  useEffect(() => {
    const bus = hub.modules.bus;
    const offs = [
      bus.on('module:registered', bump),
      bus.on('module:loaded', bump),
      bus.on('module:failed', bump),
      bus.on('module:unloaded', bump),
      bus.on('contribution:changed', bump),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [hub]);

  const entries = hub.modules.list();
  const libraries = entries.filter((e) => e.manifest.layer === 'library');
  const others = entries.filter((e) => e.manifest.layer === 'module' || e.manifest.layer === 'plugin');
  const missing = hub.blockClasses.missingClasses();
  void tick;

  const onPickFile = (file: File | undefined): void => {
    if (!file) return;
    setFileError(null);
    setLoadingFile(true);
    void loadModuleFromFile(hub, file)
      .then((result) => {
        if (result.ok) {
          toast(`已加载 ${result.module?.name ?? file.name}`, 'success');
          bump();
        } else {
          setFileError(result.error ?? '加载失败');
        }
      })
      .finally(() => setLoadingFile(false));
  };

  const onLoadUrl = (): void => {
    const trimmed = url.trim();
    if (trimmed.length === 0) return;
    setUrlError(null);
    setLoadingUrl(true);
    void loadModuleFromUrl(hub, trimmed)
      .then((result) => {
        if (result.ok) {
          toast(`已加载 ${result.module?.name ?? trimmed}`, 'success');
          setUrl('');
          bump();
        } else {
          setUrlError(result.error ?? '加载失败');
        }
      })
      .finally(() => setLoadingUrl(false));
  };

  return (
    <Dialog open={open} onClose={close} title="扩展与插件" width={720}>
      <div className="ff-ext">
        <div className="ff-ext__warning" role="note">
          扩展与插件由你自行提供（本地文件或自填远程地址）。本项目不保证其安全，
          仅做结构校验与错误隔离；浏览器中加载即执行，请只安装你信任的代码。
        </div>

        {missing.length > 0 ? (
          <div className="ff-ext__missing" role="status">
            等待依赖类库：{missing.map((p) => `${p.def.id}（缺 ${p.missingParent}）`).join('、')}
          </div>
        ) : null}

        <section className="ff-ext__section">
          <h3 className="ff-ext__section-title">从本地文件导入</h3>
          <p className="ff-ext__hint">
            选择一个导出了 <code>manifest</code> 与 <code>register({'{ hub, manifest }'})</code> 的 .js 模块文件。
          </p>
          <div className="ff-ext__actions">
            <input
              ref={fileInputRef}
              type="file"
              accept=".js,text/javascript"
              className="ff-visually-hidden"
              aria-label="选择模块文件"
              onChange={(e) => {
                onPickFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
            <Button loading={loadingFile} onClick={() => fileInputRef.current?.click()}>
              选择文件…
            </Button>
          </div>
          {fileError ? (
            <div className="ff-ext__error" role="alert">
              {fileError}
            </div>
          ) : null}
        </section>

        <section className="ff-ext__section">
          <h3 className="ff-ext__section-title">从远程地址加载</h3>
          <p className="ff-ext__hint">仅支持 http(s) 地址；内网地址允许加载，但来源会如实标注。</p>
          <div className="ff-ext__actions">
            <TextField
              className="ff-ext__url"
              aria-label="模块地址"
              placeholder="https://example.com/my-extension.js"
              value={url}
              error={urlError ?? undefined}
              onChange={setUrl}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onLoadUrl();
              }}
            />
            <Button variant="primary" loading={loadingUrl} onClick={onLoadUrl}>
              加载
            </Button>
          </div>
        </section>

        <section className="ff-ext__section">
          <h3 className="ff-ext__section-title">积木类库</h3>
          {libraries.length === 0 ? (
            <p className="ff-ext__hint">暂无类库模块。</p>
          ) : (
            libraries.map((entry) => <ModuleRow key={entry.manifest.id} entry={entry} onChanged={bump} />)
          )}
        </section>

        <section className="ff-ext__section">
          <h3 className="ff-ext__section-title">扩展与插件</h3>
          {others.length === 0 ? (
            <p className="ff-ext__hint">
              暂无扩展或插件。上方从本地文件或远程地址加载的模块会出现在这里。
            </p>
          ) : (
            others.map((entry) => <ModuleRow key={entry.manifest.id} entry={entry} onChanged={bump} />)
          )}
        </section>
      </div>
    </Dialog>
  );
}
