/**
 * 变量与列表管理：
 * - 变量表：名字 / ☁ 云标记 / 初始值（可编辑）/ 引用查看 / 删除；搜索过滤 + 多选批量删除。
 * - 列表：表 + 展开式条目编辑器（增删改、CSV 导入导出）。
 * - 删除确认：单删变量/列表先弹 Dialog（正文含名字与积木引用影响提示），确认后执行；
 *   其余操作（含批量删除）不变。
 * - 新建 Dialog：名字 + 是否云变量（云变量名自动 ☁ 前缀，界面提示）。
 * - 跨对象引用：遍历全部节点脚本，统计 %VAR/%LIST 引用块（按输入 spec 类型解析 fields），列出节点 / 积木定位。
 */
import type { Value } from '@failfish-studio/core';
import {
  addList,
  addVariable,
  removeList,
  removeVariable,
  updateList,
  updateVariable,
  makeListId,
  makeVariableId,
} from '@failfish-studio/core';
import { projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { Button, Checkbox, Dialog, Icon, SearchInput, TextField } from '@failfish-studio/ui';
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { getHub } from '../services/hub';

interface VarRef {
  nodeId: string;
  nodeName: string;
  opcode: string;
  blockId: string;
}

export function VariablesPanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const [query, setQuery] = useState('');
  const [selectedVars, setSelectedVars] = useState<ReadonlySet<string>>(() => new Set());
  const [showVarDialog, setShowVarDialog] = useState(false);
  const [showListDialog, setShowListDialog] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCloud, setNewCloud] = useState(false);
  const [newInitial, setNewInitial] = useState('');
  const [refsOf, setRefsOf] = useState<string | null>(null);
  const [expandedList, setExpandedList] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ kind: 'variable' | 'list'; id: string; name: string; refs: number } | null>(null);

  const hub = getHub();

  const references = useMemo(() => {
    const map = new Map<string, VarRef[]>();
    if (doc === null) return map;
    for (const node of Object.values(doc.nodes)) {
      for (const script of node.scripts) {
        for (const block of Object.values(script.blocks)) {
          const def = hub.blockClasses.resolveOpcode(block.opcode)?.def;
          if (def?.inputs === undefined) continue;
          for (const spec of Object.values(def.inputs)) {
            if (spec.type !== 'variable' && spec.type !== 'list') continue;
            const field = spec.name;
            const id = block.fields[field];
            if (id === undefined || id === '') continue;
            const arr = map.get(id) ?? [];
            arr.push({ nodeId: node.id, nodeName: node.name, opcode: block.opcode, blockId: block.id });
            map.set(id, arr);
          }
        }
      }
    }
    return map;
  }, [doc, hub]);

  if (doc === null) {
    return (
      <div className="ff-ed">
        <div className="ff-ed__bar">
          <span className="ff-ed__title">变量与列表</span>
        </div>
        <div className="ff-ed__scroll" style={{ alignItems: 'center' }}>
          <span className="ff-ed__hint">未打开项目</span>
        </div>
      </div>
    );
  }

  const q = query.trim().toLowerCase();
  const variables = doc.variables.filter((v) => v.name.toLowerCase().includes(q) || (v.cloud && v.name.toLowerCase().includes(q)));
  const lists = doc.lists.filter((l) => l.name.toLowerCase().includes(q));

  // ---------- 创建 ----------

  const openCreate = (kind: 'variable' | 'list'): void => {
    setNewName('');
    setNewCloud(false);
    setNewInitial('');
    if (kind === 'variable') setShowVarDialog(true);
    else setShowListDialog(true);
  };

  const createVariable = (): void => {
    const raw = newName.trim();
    if (raw === '') return;
    const name = newCloud && !raw.startsWith('☁') ? `☁ ${raw}` : raw;
    if (doc.variables.some((v) => v.name === name)) {
      useUiStore.getState().pushToast(`变量「${name}」已存在`, 'warn');
      return;
    }
    const t = newInitial.trim();
    const initial: Value = t === '' ? 0 : !Number.isNaN(Number(t)) ? Number(t) : t;
    projectActions.apply('新建变量', (d) => {
      addVariable(d, { id: makeVariableId(), name, cloud: newCloud, value: initial });
    });
    setShowVarDialog(false);
  };

  const createList = (): void => {
    const name = newName.trim();
    if (name === '') return;
    projectActions.apply('新建列表', (d) => {
      addList(d, { id: makeListId(), name, items: [] });
    });
    setShowListDialog(false);
  };

  // ---------- CSV ----------

  const exportCsv = (name: string, items: readonly Value[]): void => {
    const escape = (v: Value): string => {
      const s = String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const content = items.map((i) => escape(i)).join('\n');
    const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importCsv = (listId: string, file: File): void => {
    void file.text().then((text) => {
      const items: Value[] = [];
      for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        if (line === '') continue;
        items.push(parseCsvLine(line));
      }
      projectActions.apply('导入列表', (d) => {
        updateList(d, listId, { items });
      });
    });
  };

  const batchDelete = (): void => {
    const ids = [...selectedVars];
    if (ids.length === 0) return;
    projectActions.apply('批量删除变量', (d) => {
      for (const id of ids) removeVariable(d, id);
    });
    setSelectedVars(new Set());
  };

  // ---------- 删除确认 ----------

  /** 删除前先弹 Dialog 确认（正文含名字与积木引用影响提示） */
  const confirmDelete = (): void => {
    const target = pendingDelete;
    if (target === null) return;
    projectActions.apply(target.kind === 'variable' ? '删除变量' : '删除列表', (d) => {
      if (target.kind === 'variable') removeVariable(d, target.id);
      else removeList(d, target.id);
    });
    setPendingDelete(null);
  };

  return (
    <div className="ff-ed">
      <div className="ff-ed__bar">
        <span className="ff-ed__title">变量与列表</span>
        <Button size="sm" variant="secondary" onClick={() => openCreate('variable')}>
          <Icon name="variable" size={13} />
          新建变量
        </Button>
        <Button size="sm" variant="secondary" onClick={() => openCreate('list')}>
          <Icon name="list" size={13} />
          新建列表
        </Button>
        <Button size="sm" variant="danger" disabled={selectedVars.size === 0} onClick={batchDelete}>
          删除所选（{selectedVars.size}）
        </Button>
      </div>
      <div className="ff-ed__scroll">
        <SearchInput value={query} onChange={setQuery} placeholder="搜索变量 / 列表" />

        <section>
          <span className="ff-ed__section-title">变量（{variables.length}）</span>
          <table className="ff-ed__table">
            <thead>
              <tr>
                <th style={{ width: 28 }} />
                <th>名字</th>
                <th>云</th>
                <th>初始值</th>
                <th>引用</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {variables.length === 0 ? (
                <tr>
                  <td colSpan={6} className="ff-ed__hint">
                    暂无变量
                  </td>
                </tr>
              ) : (
                variables.map((v) => (
                  <VariableRow
                    key={v.id}
                    id={v.id}
                    name={v.name}
                    cloud={v.cloud}
                    value={v.value}
                    refs={references.get(v.id) ?? []}
                    refsOpen={refsOf === v.id}
                    selected={selectedVars.has(v.id)}
                    onToggleSelect={(checked) => {
                      setSelectedVars((prev) => {
                        const next = new Set(prev);
                        if (checked) next.add(v.id);
                        else next.delete(v.id);
                        return next;
                      });
                    }}
                    onToggleRefs={() => setRefsOf(refsOf === v.id ? null : v.id)}
                    onRename={(name) => {
                      projectActions.apply('重命名变量', (d) => {
                        updateVariable(d, v.id, { name });
                      });
                    }}
                    onToggleCloud={(cloud) => {
                      projectActions.apply(cloud ? '设为云变量' : '设为普通变量', (d) => {
                        const current = d.variables.find((x) => x.id === v.id);
                        if (current === undefined) return;
                        let name = current.name;
                        if (cloud && !name.startsWith('☁')) name = `☁ ${name}`;
                        if (!cloud && name.startsWith('☁ ')) name = name.slice(2);
                        updateVariable(d, v.id, { cloud, name });
                      });
                    }}
                    onValueChange={(value) => {
                      projectActions.apply('修改变量初始值', (d) => {
                        updateVariable(d, v.id, { value });
                      });
                    }}
                    onDelete={() => {
                      setPendingDelete({ kind: 'variable', id: v.id, name: v.name, refs: (references.get(v.id) ?? []).length });
                    }}
                  />
                ))
              )}
            </tbody>
          </table>
        </section>

        <section>
          <span className="ff-ed__section-title">列表（{lists.length}）</span>
          <table className="ff-ed__table">
            <thead>
              <tr>
                <th>名字</th>
                <th>项数</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lists.length === 0 ? (
                <tr>
                  <td colSpan={3} className="ff-ed__hint">
                    暂无列表
                  </td>
                </tr>
              ) : (
                lists.map((l) => (
                  <ListRow
                    key={l.id}
                    id={l.id}
                    name={l.name}
                    items={l.items}
                    refs={references.get(l.id) ?? []}
                    refsOpen={refsOf === l.id}
                    expanded={expandedList === l.id}
                    onToggleExpand={() => setExpandedList(expandedList === l.id ? null : l.id)}
                    onToggleRefs={() => setRefsOf(refsOf === l.id ? null : l.id)}
                    onRename={(name) => {
                      projectActions.apply('重命名列表', (d) => {
                        updateList(d, l.id, { name });
                      });
                    }}
                    onDelete={() => {
                      setPendingDelete({ kind: 'list', id: l.id, name: l.name, refs: (references.get(l.id) ?? []).length });
                    }}
                    onImportCsv={(file) => importCsv(l.id, file)}
                    onExportCsv={() => exportCsv(l.name, l.items)}
                  />
                ))
              )}
            </tbody>
          </table>
        </section>
      </div>

      <Dialog open={showVarDialog} onClose={() => setShowVarDialog(false)} title="新建变量" width={360}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <TextField label="变量名" value={newName} onChange={setNewName} autoFocus />
          <Checkbox
            label="云变量（名字自动加 ☁ 前缀，需云变量服务器）"
            checked={newCloud}
            onChange={setNewCloud}
          />
          <TextField label="初始值" value={newInitial} onChange={setNewInitial} placeholder="0" />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setShowVarDialog(false)}>
              取消
            </Button>
            <Button variant="primary" disabled={newName.trim() === ''} onClick={createVariable}>
              创建
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={showListDialog} onClose={() => setShowListDialog(false)} title="新建列表" width={360}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <TextField label="列表名" value={newName} onChange={setNewName} autoFocus />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <Button variant="ghost" onClick={() => setShowListDialog(false)}>
              取消
            </Button>
            <Button variant="primary" disabled={newName.trim() === ''} onClick={createList}>
              创建
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title={pendingDelete?.kind === 'list' ? '删除列表' : '删除变量'}
        width={360}
      >
        {pendingDelete !== null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ margin: 0 }}>
              确定删除{pendingDelete.kind === 'list' ? '列表' : '变量'}「{pendingDelete.name}」？
            </p>
            <p style={{ margin: 0 }}>
              {pendingDelete.refs > 0
                ? `它正被 ${pendingDelete.refs} 处积木引用，删除后这些积木的引用将失效。`
                : '当前没有积木引用它，可以放心删除。'}
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button variant="ghost" onClick={() => setPendingDelete(null)}>
                取消
              </Button>
              <Button variant="danger" onClick={confirmDelete}>
                删除
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

function VariableRow(props: {
  id: string;
  name: string;
  cloud: boolean;
  value: Value;
  refs: readonly VarRef[];
  refsOpen: boolean;
  selected: boolean;
  onToggleSelect(checked: boolean): void;
  onToggleRefs(): void;
  onRename(name: string): void;
  onToggleCloud(cloud: boolean): void;
  onValueChange(value: Value): void;
  onDelete(): void;
}): ReactNode {
  const { refs, refsOpen } = props;
  return (
    <>
      <tr>
        <td>
          <input
            type="checkbox"
            aria-label={`选择变量 ${props.name}`}
            checked={props.selected}
            onChange={(e) => props.onToggleSelect(e.currentTarget.checked)}
          />
        </td>
        <td>
          <input
            aria-label="变量名"
            defaultValue={props.name}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim();
              if (v !== '' && v !== props.name) props.onRename(v);
            }}
          />
        </td>
        <td>
          <input
            type="checkbox"
            aria-label={`变量 ${props.name} 云同步`}
            checked={props.cloud}
            onChange={(e) => props.onToggleCloud(e.currentTarget.checked)}
          />
        </td>
        <td>
          <input
            aria-label="初始值"
            defaultValue={String(props.value)}
            onBlur={(e) => {
              const raw = e.currentTarget.value.trim();
              const parsed: Value = raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
              if (parsed !== props.value) props.onValueChange(parsed);
            }}
          />
        </td>
        <td>
          <button type="button" className="ff-ws-ctx__item" style={{ minHeight: 24, padding: '2px 8px' }} onClick={props.onToggleRefs}>
            {refs.length} 处
          </button>
        </td>
        <td>
          <button
            type="button"
            className="ff-ws-ctx__item ff-ws-ctx__item--danger"
            style={{ minHeight: 24, padding: '2px 8px' }}
            aria-label={`删除变量 ${props.name}`}
            onClick={props.onDelete}
          >
            <Icon name="trash" size={12} />
          </button>
        </td>
      </tr>
      {refsOpen ? (
        <tr>
          <td colSpan={6}>
            <RefList refs={refs} empty="暂无引用（未在任何积木中使用）" />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function ListRow(props: {
  id: string;
  name: string;
  items: readonly Value[];
  refs: readonly VarRef[];
  refsOpen: boolean;
  expanded: boolean;
  onToggleExpand(): void;
  onToggleRefs(): void;
  onRename(name: string): void;
  onDelete(): void;
  onImportCsv(file: File): void;
  onExportCsv(): void;
}): ReactNode {
  const { id, items, refs, refsOpen, expanded } = props;
  return (
    <>
      <tr>
        <td>
          <input
            aria-label="列表名"
            defaultValue={props.name}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim();
              if (v !== '' && v !== props.name) props.onRename(v);
            }}
          />
        </td>
        <td>{items.length} 项</td>
        <td>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            <button type="button" className="ff-ws-ctx__item" style={{ minHeight: 24, padding: '2px 8px' }} onClick={props.onToggleExpand}>
              {expanded ? '收起' : '编辑'}
            </button>
            <button type="button" className="ff-ws-ctx__item" style={{ minHeight: 24, padding: '2px 8px' }} onClick={props.onToggleRefs}>
              {refs.length} 处引用
            </button>
            <button type="button" className="ff-ws-ctx__item ff-ws-ctx__item--danger" style={{ minHeight: 24, padding: '2px 8px' }} aria-label={`删除列表 ${props.name}`} onClick={props.onDelete}>
              <Icon name="trash" size={12} />
            </button>
          </div>
        </td>
      </tr>
      {expanded ? (
        <tr>
          <td colSpan={3}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '4px 0' }}>
              <table className="ff-ed__table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}>#</th>
                    <th>值</th>
                    <th style={{ width: 60 }} />
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      <td>
                        <input
                          aria-label={`第 ${i + 1} 项`}
                          defaultValue={String(item)}
                          onBlur={(e) => {
                            const raw = e.currentTarget.value;
                            const parsed: Value = raw.trim() !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
                            projectActions.apply('修改列表项', (d) => {
                              const list = d.lists.find((x) => x.id === id);
                              if (list === undefined) return;
                              const next = [...list.items];
                              next[i] = parsed;
                              updateList(d, id, { items: next });
                            });
                          }}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ff-ws-ctx__item ff-ws-ctx__item--danger"
                          style={{ minHeight: 24, padding: '2px 8px' }}
                          aria-label={`删除第 ${i + 1} 项`}
                          onClick={() => {
                            projectActions.apply('删除列表项', (d) => {
                              const list = d.lists.find((x) => x.id === id);
                              if (list === undefined) return;
                              updateList(d, id, { items: list.items.filter((_, j) => j !== i) });
                            });
                          }}
                        >
                          <Icon name="trash" size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="ff-ed__hint">
                        空列表
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    projectActions.apply('添加列表项', (d) => {
                      const list = d.lists.find((x) => x.id === id);
                      if (list === undefined) return;
                      updateList(d, id, { items: [...list.items, ''] });
                    });
                  }}
                >
                  <Icon name="plus" size={13} />
                  添加一项
                </Button>
                <Button size="sm" variant="secondary" onClick={props.onExportCsv}>
                  <Icon name="export" size={13} />
                  导出 CSV
                </Button>
                <label className="ff-button ff-button--sm ff-button--secondary" style={{ cursor: 'pointer' }}>
                  <Icon name="file" size={13} />
                  导入 CSV
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file !== undefined) props.onImportCsv(file);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
          </td>
        </tr>
      ) : null}
      {refsOpen ? (
        <tr>
          <td colSpan={3}>
            <RefList refs={refs} empty="暂无引用" />
          </td>
        </tr>
      ) : null}
    </>
  );
}

function RefList({ refs, empty }: { refs: readonly VarRef[]; empty: string }): ReactNode {
  if (refs.length === 0) return <span className="ff-ed__hint">{empty}</span>;
  return (
    <ul className="ff-ed__hint" style={{ margin: 0, paddingLeft: 18 }}>
      {refs.map((r) => (
        <li key={r.blockId}>
          {r.nodeName} · {r.opcode}（{r.blockId.slice(-6)}）
        </li>
      ))}
    </ul>
  );
}

/** 单行 CSV 解析（支持双引号转义） */
function parseCsvLine(line: string): Value {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  const joined = out.join(',');
  const trimmed = joined.trim();
  return trimmed !== '' && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : joined;
}
