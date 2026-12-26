/**
 * 项目管理器（启动首屏）：
 * 顶栏（logo / 搜索 / 新建 / 导入 / 设置 / 安装到主屏幕）、最近项目、
 * 项目网格（缩略图 / 名称 / 类型徽标 / 更新时间 / 标签 / 卡片菜单：打开/重命名/移入回收站）、
 * 回收站页签（恢复 / 彻底删除）、示例区（内建示例 + public/samples 的 .ffpack）、空状态。
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ProjectDoc, ProjectKind } from '@failfish-studio/core';
import { packToDoc, parsePack } from '@failfish-studio/core';
import {
  collectDocAssets,
  projectActions,
  projectManager,
  useUiStore,
  type ProjectRecord,
} from '@failfish-studio/editor';
import { Badge, Button, EmptyState, Icon, Menu, SearchInput, Tabs, useStaggerEnter } from '@failfish-studio/ui';
import { getInstallPrompt, isIos, isStandalone, onInstallAvailabilityChange, promptInstall } from '../../mobile/pwa-install';
import { NewProjectDialog, RenameDialog } from './dialogs';
import { SAMPLE_PROJECT_DESCRIPTION, SAMPLE_PROJECT_TITLE, buildSampleProject } from './sample-project';

type ScreenTab = 'projects' | 'trash';

interface SampleFileMeta {
  file: string;
  name: string;
  kind: ProjectKind;
  description: string;
}

const KIND_LABEL: Record<ProjectKind, string> = { '2d': '2D', '3d': '3D', blank: '空' };
const KIND_COLOR: Record<ProjectKind, string> = { '2d': 'var(--ff-accent)', '3d': 'var(--ff-success)', blank: 'var(--ff-block-neutral)' };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function toast(text: string, kind: 'info' | 'success' | 'error' | 'warn'): void {
  useUiStore.getState().pushToast(text, kind);
}

function formatDate(ts: number): string {
  if (ts <= 0) return '—';
  const d = new Date(ts);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- 缩略图 ----------

function ProjectThumb({ record }: { record: ProjectRecord }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!record.thumbBlob) {
      setUrl(null);
      return;
    }
    const blobUrl = URL.createObjectURL(record.thumbBlob);
    setUrl(blobUrl);
    return () => URL.revokeObjectURL(blobUrl);
  }, [record.thumbBlob, record.updatedAt]);
  if (url !== null) {
    return <img className="ff-pm-thumb" src={url} alt="" loading="lazy" />;
  }
  return (
    <div className="ff-pm-thumb ff-pm-thumb--empty" style={{ background: KIND_COLOR[record.kind] }} aria-hidden="true">
      <Icon name={record.kind === '3d' ? 'cube' : record.kind === '2d' ? 'layers' : 'grid'} size={30} />
    </div>
  );
}

// ---------- 项目卡 ----------

interface ProjectCardProps {
  record: ProjectRecord;
  index: number;
  onOpen(): void;
  onRename(): void;
  onTrash(): void;
}

function ProjectCard({ record, index, onOpen, onRename, onTrash }: ProjectCardProps) {
  const stagger = useStaggerEnter(index, [record.id, record.updatedAt]);
  return (
    <div className="ff-pm-card" ref={stagger.ref} style={stagger.style}>
      <button type="button" className="ff-pm-card__open" onClick={onOpen} title={`打开「${record.name}」`}>
        <ProjectThumb record={record} />
        <div className="ff-pm-card__meta">
          <span className="ff-pm-card__name" title={record.name}>
            {record.name}
          </span>
          <div className="ff-pm-card__tags">
            <Badge variant="accent">{KIND_LABEL[record.kind]}</Badge>
            <time className="ff-pm-card__time" dateTime={new Date(record.updatedAt).toISOString()}>
              {formatDate(record.updatedAt)}
            </time>
            {record.tags.map((tag) => (
              <Badge key={tag}>{tag}</Badge>
            ))}
          </div>
        </div>
      </button>
      <Menu
        align="end"
        className="ff-pm-card__menu"
        trigger={<span aria-hidden="true">⋯</span>}
        label={`「${record.name}」的更多操作`}
        items={[
          { id: 'open', label: '打开', icon: 'chevronRight' },
          { id: 'rename', label: '重命名', icon: 'variable' },
          { id: 'trash', label: '移入回收站', icon: 'trash', danger: true },
        ]}
        onSelect={(id) => {
          if (id === 'open') onOpen();
          else if (id === 'rename') onRename();
          else if (id === 'trash') onTrash();
        }}
      />
    </div>
  );
}

// ---------- 回收站行 ----------

function TrashRow({ record, index, onRestore, onDelete }: { record: ProjectRecord; index: number; onRestore(): void; onDelete(): void }) {
  const stagger = useStaggerEnter(index, [record.id]);
  return (
    <div className="ff-pm-trash-row" ref={stagger.ref} style={stagger.style}>
      <ProjectThumb record={record} />
      <div className="ff-pm-trash-row__meta">
        <span className="ff-pm-card__name" title={record.name}>
          {record.name}
        </span>
        <div className="ff-pm-card__tags">
          <Badge variant="accent">{KIND_LABEL[record.kind]}</Badge>
          <time className="ff-pm-card__time">移入于 {formatDate(record.updatedAt)}</time>
        </div>
      </div>
      <div className="ff-pm-trash-row__actions">
        <Button size="sm" onClick={onRestore}>
          恢复
        </Button>
        <Button size="sm" variant="danger" onClick={onDelete}>
          彻底删除
        </Button>
      </div>
    </div>
  );
}

// ---------- 最近项目 ----------

function RecentChip({ record, index, onOpen }: { record: ProjectRecord; index: number; onOpen(): void }) {
  const stagger = useStaggerEnter(index, [record.id]);
  return (
    <button type="button" className="ff-pm-recent" ref={stagger.ref} style={stagger.style} onClick={onOpen} title={`打开「${record.name}」`}>
      <span className="ff-pm-recent__dot" style={{ background: KIND_COLOR[record.kind] }} aria-hidden="true" />
      <span className="ff-pm-recent__name">{record.name}</span>
      <span className="ff-pm-recent__time">{formatDate(record.updatedAt)}</span>
    </button>
  );
}

// ---------- 示例卡 ----------

function SampleCard({ title, description, index, onOpen }: { title: string; description: string; index: number; onOpen(): void }) {
  const stagger = useStaggerEnter(index, [title]);
  return (
    <button type="button" className="ff-pm-sample" ref={stagger.ref} style={stagger.style} onClick={onOpen}>
      <span className="ff-pm-sample__icon" aria-hidden="true">
        <Icon name="play" size={18} />
      </span>
      <span className="ff-pm-card__name">{title}</span>
      <span className="ff-pm-sample__desc">{description}</span>
    </button>
  );
}

// ---------- 主屏 ----------

export function ProjectManagerScreen() {
  const [tab, setTab] = useState<ScreenTab>('projects');
  const [query, setQuery] = useState('');
  const [records, setRecords] = useState<ProjectRecord[]>([]);
  const [recents, setRecents] = useState<ProjectRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [newOpen, setNewOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ProjectRecord | null>(null);
  const [sampleFiles, setSampleFiles] = useState<SampleFileMeta[]>([]);
  const [installAvailable, setInstallAvailable] = useState(false);
  const [creating, setCreating] = useState(false);
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const importInputRef = useRef<HTMLInputElement>(null);
  const setDialog = useUiStore((s) => s.setDialog);

  // 安装到主屏幕入口（beforeinstallprompt 捕获 / appinstalled 移除；含挂载前已捕获的情况）
  useEffect(() => {
    const sync = (): void => setInstallAvailable(getInstallPrompt() !== null);
    sync();
    return onInstallAvailabilityChange(sync);
  }, []);

  // 项目列表 / 回收站列表 / 最近项目（搜索防抖由 SearchInput 提供）
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const all = query.trim().length > 0 ? await projectManager.search(query) : await projectManager.listAll();
        if (cancelled) return;
        // search() 已排除回收站；listAll() 含全部，此处按页签过滤
        setRecords(tab === 'trash' ? all.filter((r) => r.trashed) : all.filter((r) => !r.trashed));
        setRecents(projectManager.recents());
      } catch (err) {
        if (!cancelled) toast(`读取项目列表失败：${errorMessage(err)}`, 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, query, tick]);

  // public/samples 下的 .ffpack 清单（同源静态资源；无清单或无文件时静默为空）
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('samples/samples.json', { credentials: 'omit' });
        if (!res.ok) return;
        const parsed: unknown = await res.json();
        if (cancelled || !Array.isArray(parsed)) return;
        const out: SampleFileMeta[] = [];
        for (const item of parsed) {
          if (typeof item !== 'object' || item === null) continue;
          const m = item as Record<string, unknown>;
          if (typeof m.file !== 'string' || typeof m.name !== 'string') continue;
          if (m.kind !== '2d' && m.kind !== '3d' && m.kind !== 'blank') continue;
          out.push({
            file: m.file,
            name: m.name,
            kind: m.kind,
            description: typeof m.description === 'string' ? m.description : '',
          });
        }
        if (!cancelled) setSampleFiles(out);
      } catch {
        // 无示例包：忽略
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openRecord = useCallback(
    (id: string): void => {
      void (async () => {
        try {
          const payload = await projectManager.open(id);
          if (!payload) {
            toast('项目无法打开（数据缺失或已损坏）', 'error');
            return;
          }
          projectActions.openProject(payload.doc);
        } catch (err) {
          toast(`打开项目失败：${errorMessage(err)}`, 'error');
        }
      })();
    },
    [],
  );

  const createProject = (kind: ProjectKind, name: string): void => {
    setNewOpen(false);
    setCreating(true);
    void (async () => {
      try {
        const record = await projectManager.create(kind, name);
        openRecord(record.id);
      } catch (err) {
        toast(`新建项目失败：${errorMessage(err)}`, 'error');
      } finally {
        setCreating(false);
      }
    })();
  };

  /**
   * 统一导入入口（PM 导入按钮与示例 .ffpack 卡共用）。
   * 优先走 projectManager.importPack；其 pack 形状判定（parsed.ok/parsed.doc）
   * 与 core 现行 parsePack（{pack, issues}）不一致——失败且无具体 issues 时，
   * 在壳层用 core 公开 API 兜底解析（packages/editor 修复后自然走回主路径）。
   */
  const importFile = (file: File | undefined): void => {
    if (!file) return;
    void (async () => {
      const result = await projectManager.importPack(file);
      if (result.ok) {
        toast(`已导入「${result.record.name}」`, 'success');
        openRecord(result.record.id);
        return;
      }
      if (result.issues.length > 0) {
        toast(`导入失败：${result.issues.join('；')}`, 'error');
        return;
      }
      try {
        const text = await file.text();
        const parsed = parsePack(text);
        if (!parsed.pack) {
          toast(`导入失败：${parsed.issues.join('；') || '包结构无效'}`, 'error');
          return;
        }
        const toDoc = packToDoc(parsed.pack);
        const doc: ProjectDoc | undefined = toDoc.doc;
        if (!doc) {
          toast(`导入失败：${toDoc.issues.join('；') || '包结构无效'}`, 'error');
          return;
        }
        await projectManager.save(doc, collectDocAssets(doc));
        bump();
        toast(`已导入「${doc.name}」`, 'success');
        openRecord(doc.id);
      } catch (err) {
        toast(`导入失败：${errorMessage(err)}`, 'error');
      }
    })();
  };

  const renameRecord = (name: string): void => {
    const target = renameTarget;
    setRenameTarget(null);
    if (target === null) return;
    void (async () => {
      try {
        // projectManager 未提供重命名 API：读取文档 → 改名 → save 落盘（记录名随文档更新）
        const payload = await projectManager.open(target.id);
        if (!payload) {
          toast('无法读取项目，重命名失败', 'error');
          return;
        }
        payload.doc.name = name;
        await projectManager.save(payload.doc, payload.assets);
        toast(`已重命名为「${name}」`, 'success');
        bump();
      } catch (err) {
        toast(`重命名失败：${errorMessage(err)}`, 'error');
      }
    })();
  };

  const trashRecord = (record: ProjectRecord): void => {
    void projectManager
      .toggleTrash(record.id)
      .then(() => {
        toast(`「${record.name}」已移入回收站`, 'success');
        bump();
      })
      .catch((err: unknown) => toast(`移入回收站失败：${errorMessage(err)}`, 'error'));
  };

  const restoreRecord = (record: ProjectRecord): void => {
    void projectManager
      .restore(record.id)
      .then(() => {
        toast(`「${record.name}」已恢复`, 'success');
        bump();
      })
      .catch((err: unknown) => toast(`恢复失败：${errorMessage(err)}`, 'error'));
  };

  const deleteForever = (record: ProjectRecord): void => {
    if (!window.confirm(`彻底删除「${record.name}」？此操作不可撤销。`)) return;
    void projectManager
      .deleteForever(record.id)
      .then(() => {
        toast(`「${record.name}」已彻底删除`, 'info');
        bump();
      })
      .catch((err: unknown) => toast(`删除失败：${errorMessage(err)}`, 'error'));
  };

  const openBuiltInSample = (): void => {
    projectActions.openProject(buildSampleProject());
  };

  const openSampleFile = (sample: SampleFileMeta): void => {
    void (async () => {
      try {
        const res = await fetch(`samples/${sample.file}`, { credentials: 'omit' });
        if (!res.ok) {
          toast(`读取示例包失败：HTTP ${res.status}`, 'error');
          return;
        }
        const text = await res.text();
        importFile(new File([text], sample.file, { type: 'application/json' }));
      } catch (err) {
        toast(`打开示例失败：${errorMessage(err)}`, 'error');
      }
    })();
  };

  const showInstallButton = installAvailable && !isStandalone();
  const showIosHint = isIos() && !isStandalone();

  return (
    <div className="ff-pm">
      <header className="ff-pm__topbar">
        <div className="ff-pm__brand">
          <svg className="ff-pm__logo" viewBox="0 0 128 128" aria-hidden="true">
            <rect x="4" y="4" width="120" height="120" rx="28" fill="var(--ff-accent)" />
            <path d="M30 64c14-20 34-24 50-14l14-12v52L80 78c-16 10-36 6-50-14z" fill="#fff" opacity="0.92" />
            <circle cx="42" cy="58" r="4" fill="var(--ff-accent)" />
          </svg>
          <h1 className="ff-pm__title">failfish Studio</h1>
        </div>
        {showInstallButton ? (
          <Button size="sm" variant="primary" onClick={() => void promptInstall()}>
            安装到主屏幕
          </Button>
        ) : null}
        <SearchInput
          className="ff-pm__search"
          value={query}
          onChange={setQuery}
          label="搜索项目"
          placeholder="按名称 / 描述 / 标签搜索…"
        />
        <div className="ff-pm__actions">
          <Button variant="primary" onClick={() => setNewOpen(true)} disabled={creating}>
            {creating ? '创建中…' : '新建'}
          </Button>
          <Button onClick={() => importInputRef.current?.click()}>导入</Button>
          <Button
            onClick={() => setDialog('app.settings')}
            aria-label="打开设置"
            title="设置"
          >
            设置
          </Button>
          <input
            ref={importInputRef}
            type="file"
            accept=".ffpack,.json"
            className="ff-visually-hidden"
            aria-label="导入 .ffpack 或 .json 工程包"
            onChange={(e) => {
              importFile(e.currentTarget.files?.[0]);
              e.currentTarget.value = '';
            }}
          />
        </div>
      </header>

      {showIosHint ? (
        <p className="ff-pm__ios-hint">
          在 iPhone / iPad 上安装：用 Safari 打开本页 → 分享 → 「添加到主屏幕」。
        </p>
      ) : null}

      <div className="ff-pm__tabs">
        <Tabs
          tabs={[
            { id: 'projects', label: `项目${records.length > 0 && tab === 'projects' ? `（${records.length}）` : ''}` },
            { id: 'trash', label: '回收站' },
          ]}
          activeId={tab}
          onChange={(id) => setTab(id === 'trash' ? 'trash' : 'projects')}
        />
      </div>

      {tab === 'projects' ? (
        <main className="ff-pm__main">
          {recents.length > 0 ? (
            <section className="ff-pm__section" aria-label="最近项目">
              <h2 className="ff-pm__section-title">最近打开</h2>
              <div className="ff-pm__recents">
                {recents.map((r, i) => (
                  <RecentChip key={`${r.id}-${r.updatedAt}`} record={r} index={i} onOpen={() => openRecord(r.id)} />
                ))}
              </div>
            </section>
          ) : null}

          <section className="ff-pm__section" aria-label="示例工程">
            <h2 className="ff-pm__section-title">示例工程</h2>
            <div className="ff-pm__samples">
              <SampleCard
                title={SAMPLE_PROJECT_TITLE}
                description={SAMPLE_PROJECT_DESCRIPTION}
                index={0}
                onOpen={openBuiltInSample}
              />
              {sampleFiles.map((s, i) => (
                <SampleCard
                  key={s.file}
                  title={s.name}
                  description={s.description}
                  index={i + 1}
                  onOpen={() => openSampleFile(s)}
                />
              ))}
            </div>
          </section>

          <section className="ff-pm__section" aria-label="全部项目">
            <h2 className="ff-pm__section-title">{query.trim().length > 0 ? `搜索「${query.trim()}」` : '全部项目'}</h2>
            {loading ? (
              <p className="ff-pm__loading">正在读取项目…</p>
            ) : records.length === 0 ? (
              <EmptyState
                icon="grid"
                title={query.trim().length > 0 ? '没有匹配的项目' : '还没有项目'}
                description={
                  query.trim().length > 0
                    ? '换个关键词，或清空搜索查看全部项目。'
                    : '从一个模板开始，或导入 .ffpack 工程包。'
                }
                action={
                  query.trim().length === 0 ? (
                    <Button variant="primary" onClick={() => setNewOpen(true)}>
                      新建项目
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="ff-pm__grid">
                {records.map((r, i) => (
                  <ProjectCard
                    key={r.id}
                    record={r}
                    index={i}
                    onOpen={() => openRecord(r.id)}
                    onRename={() => setRenameTarget(r)}
                    onTrash={() => trashRecord(r)}
                  />
                ))}
              </div>
            )}
          </section>
        </main>
      ) : (
        <main className="ff-pm__main">
          <section className="ff-pm__section" aria-label="回收站">
            <h2 className="ff-pm__section-title">回收站</h2>
            {loading ? (
              <p className="ff-pm__loading">正在读取回收站…</p>
            ) : records.length === 0 ? (
              <EmptyState icon="trash" title="回收站是空的" description="移入回收站的项目会保留在这里，可随时恢复。" />
            ) : (
              <div className="ff-pm__trash">
                {records.map((r, i) => (
                  <TrashRow
                    key={r.id}
                    record={r}
                    index={i}
                    onRestore={() => restoreRecord(r)}
                    onDelete={() => deleteForever(r)}
                  />
                ))}
              </div>
            )}
          </section>
        </main>
      )}

      <NewProjectDialog open={newOpen} onClose={() => setNewOpen(false)} onConfirm={createProject} />
      <RenameDialog
        open={renameTarget !== null}
        initialName={renameTarget?.name ?? ''}
        onClose={() => setRenameTarget(null)}
        onConfirm={renameRecord}
      />
    </div>
  );
}
