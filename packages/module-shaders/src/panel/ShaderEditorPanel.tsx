/**
 * 着色器编辑面板（'edit.shaders'，center 折叠面板）。
 *
 * 布局：左（shader 列表 + 新建/复制/删除 + 内置库导入）｜中（代码编辑器：行号列、
 * tab 缩进、错误行红线高亮、底部错误列表点击跳行）｜右（params 表格）。
 * 顶部：编译（GLSL 走浏览器 compileGLSL；WGSL 走模块级 GPUDevice 单例的
 * compileWGSL，无设备则仅保存并提示）、热重载开关（编译成功即
 * 应用到预览小球，失败保持上一版）、保存（projectActions.apply + updateShader）。
 * 语言切换 GLSL/WGSL：v1 约定 —— language 'wgsl' 时 fragment 字段承载 WGSL 源
 * （单文件 @vertex/@fragment；core 的 ShaderAsset 模型没有独立 wgsl 字段）。
 * WGSL 设备生命周期见 panel/gpu-device.ts：面板挂载时初始化（unsupported /
 * failed / lost 降级提示，failed/lost 可「重试初始化」），单例跨面板实例复用。
 *
 * 编辑器能力（store/命令）经 ModuleUiContext 注入（见 ui-context.ts）。
 */
import type { ShaderAsset, ShaderParam, Value } from '@failfish-studio/core';
import { Badge, Button, EmptyState, Icon, IconButton, NumberField, Select, TextField } from '@failfish-studio/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { compileGLSL, type GlslError } from '../compile/glsl';
import { compileWGSL, PipelineCache } from '../compile/wgsl';
import {
  getGpuDeviceState,
  initGpuDevice,
  isWgslCompilable,
  retryGpuDevice,
  subscribeGpuDevice,
  wgslDegradedNotice,
  type GpuDeviceState,
} from './gpu-device';
import { BUILTIN_SHADERS } from '../builtin';
import { createDefaultShader, createShaderFromTemplate, deleteShader, duplicateShader, listShaders } from '../shader-asset';
import { sphereGeometry } from './sphere';
import { useModuleUi } from '../ui-context';

type CompileState =
  | { kind: 'idle' }
  | { kind: 'ok' }
  | { kind: 'error'; errors: GlslError[]; log: string };

interface Draft {
  id: string;
  name: string;
  language: ShaderAsset['language'];
  vertex: string;
  fragment: string;
  params: ShaderParam[];
}

const sectionStyle = { marginTop: 10 } as const;
const titleStyle = { margin: '0 0 6px', fontSize: 12, fontWeight: 600, opacity: 0.75 } as const;

/** WGSL 编译结果缓存（源与验证状态；IndexedDB 不可用时内存降级，见 compile/wgsl.ts）。 */
const pipelineCache = new PipelineCache();

export function ShaderEditorPanel(): ReactNode {
  const ui = useModuleUi();
  const store = ui?.useProjectStore() ?? null;
  const doc = store?.doc ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [compile, setCompile] = useState<CompileState>({ kind: 'idle' });
  const [hotReload, setHotReload] = useState(false);
  const [editorTab, setEditorTab] = useState<'glsl' | 'wgsl'>('glsl');
  const [gpuState, setGpuState] = useState<GpuDeviceState>(() => getGpuDeviceState());
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const wgslCompileSeq = useRef(0);

  const toast = (text: string, kind?: 'info' | 'success' | 'error' | 'warn'): void => {
    ui?.useUiStore.getState().pushToast(text, kind);
  };
  // 最新 toast 引用（挂载期订阅回调里调用，避免闭包捕获首帧的 ui）
  const toastRef = useRef(toast);
  toastRef.current = toast;

  // GPUDevice 单例：挂载时初始化（idle → 请求），订阅状态变化（含设备丢失异步通知）。
  // 卸载只退订 —— 模块级单例跨面板实例复用，仅页面刷新释放（见 gpu-device.ts）。
  useEffect(() => {
    let alive = true;
    let prev = getGpuDeviceState();
    const sync = (): void => {
      if (!alive) return;
      const next = getGpuDeviceState();
      const last = prev;
      prev = next;
      setGpuState(next);
      if (last.status !== 'failed' && next.status === 'failed') {
        toastRef.current('WebGPU 设备初始化失败，WGSL 仅保存不编译', 'error');
      } else if (last.status !== 'lost' && next.status === 'lost') {
        toastRef.current('WebGPU 设备已丢失：WGSL 暂仅保存，可点「重试初始化」', 'warn');
      }
    };
    const unsubscribe = subscribeGpuDevice(sync);
    void initGpuDevice();
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);

  const shaders = useMemo(() => (doc !== null ? listShaders(doc) : []), [doc]);
  const current = selectedId !== null ? (doc?.shaders[selectedId] ?? null) : null;

  // 选中切换 → 载入草稿（外部 doc 变化如撤销时同步）
  useEffect(() => {
    if (current === null) {
      setDraft(null);
      setCompile({ kind: 'idle' });
      return;
    }
    setDraft((prev) => {
      if (prev !== null && prev.id === current.id) return prev; // 本地编辑中不覆盖
      return {
        id: current.id,
        name: current.name,
        language: current.language,
        vertex: current.vertex,
        fragment: current.fragment,
        params: current.params.map((p) => ({ ...p })),
      };
    });
    setCompile({ kind: 'idle' });
  }, [current]);

  const dirty =
    draft !== null &&
    current !== null &&
    (draft.name !== current.name ||
      draft.language !== current.language ||
      draft.vertex !== current.vertex ||
      draft.fragment !== current.fragment ||
      draft.params.length !== current.params.length ||
      draft.params.some((p, i) => JSON.stringify(p) !== JSON.stringify(current.params[i])));

  const drawPreview = useCallback((): void => {
    const canvas = previewRef.current;
    if (canvas === null || draft === null) return;
    if (editorTab === 'wgsl' || draft.language === 'wgsl') return; // WGSL 无 WebGL 预览
    const gl = canvas.getContext('webgl2');
    if (gl === null) return;
    drawSpherePreview(gl, draft);
  }, [draft, editorTab]);

  const doCompile = useCallback((): void => {
    if (draft === null) return;
    if (typeof document === 'undefined') return; // node 测试态跳过（无 GL / GPU）
    if (editorTab === 'wgsl' || draft.language === 'wgsl') {
      // WGSL：有设备走真实 compileWGSL（行列 1 起，错误列表可点击跳行）；
      // 编译失败保持上一版（已保存源码不回写，与 GLSL 语义一致）。
      // 无设备（不支持 / 初始化失败 / 已丢失 / 初始化中）→ 仅保存路径 + 降级文案。
      const gpu = getGpuDeviceState();
      if (!isWgslCompilable(gpu)) {
        setCompile({
          kind: 'error',
          errors: [{ line: 0, column: 0, message: wgslDegradedNotice(gpu) ?? 'WebGPU 不可用：WGSL 仅保存' }],
          log: '',
        });
        return;
      }
      const device = gpu.device;
      const code = draft.fragment;
      const seq = ++wgslCompileSeq.current;
      void compileWGSL(device, code).then((result) => {
        if (seq !== wgslCompileSeq.current) return; // 期间已重新编译，丢弃过期结果
        if (result.ok) {
          setCompile({ kind: 'ok' });
          toast('WGSL 编译通过', 'success');
          void pipelineCache.save(code, 'ok');
        } else {
          setCompile({ kind: 'error', errors: result.errors, log: '' });
          void pipelineCache.save(code, 'error', result.errors.map((e) => `${e.line}:${e.column} ${e.message}`).join('\n'));
        }
      });
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const gl = canvas.getContext('webgl2');
    if (gl === null) {
      setCompile({ kind: 'error', errors: [{ line: 0, column: 0, message: 'WebGL2 不可用：无法在线编译（可保存）' }], log: '' });
      return;
    }
    const result = compileGLSL(gl, { vertex: draft.vertex, fragment: draft.fragment });
    if (result.ok) {
      setCompile({ kind: 'ok' });
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      drawPreview();
      toast('编译通过', 'success');
    } else {
      setCompile({ kind: 'error', errors: result.errors, log: result.log });
    }
  }, [draft, editorTab, drawPreview, toast]);

  // 热重载：草稿变化（防抖 400ms）→ 自动编译 + 预览（失败保持上一版画面）
  useEffect(() => {
    if (!hotReload || draft === null) return;
    const timer = window.setTimeout(() => {
      const canvas = previewRef.current;
      if (canvas === null) return;
      if (editorTab === 'wgsl' || draft.language === 'wgsl') return;
      const gl = canvas.getContext('webgl2');
      if (gl === null) return;
      const result = compileGLSL(gl, { vertex: draft.vertex, fragment: draft.fragment });
      if (result.ok) {
        drawSpherePreview(gl, draft);
      } else {
        setCompile({ kind: 'error', errors: result.errors, log: result.log });
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [hotReload, draft, editorTab]);

  const errorLines = useMemo(() => new Set(compile.kind === 'error' ? compile.errors.map((e) => e.line) : []), [compile]);
  const lineCount = useMemo(() => (draft !== null ? draft.fragment.split('\n').length : 0), [draft]);
  const editingWgsl = draft !== null && (editorTab === 'wgsl' || draft.language === 'wgsl');

  // 全部 hooks 之后才允许早退（React hooks 规则）
  if (store === null || doc === null) {
    return <EmptyState icon="terminal" title="着色器模块未接入编辑器" description="宿主尚未注入编辑器能力（registerUi 未调用或未打开项目）。" />;
  }

  const apply = store.apply;

  const selectShader = (id: string | null): void => {
    setSelectedId(id);
    setEditorTab('glsl');
  };

  const addShader = (): void => {
    apply('新建着色器', (d) => {
      const created = createDefaultShader(d);
      setSelectedId(created.id);
    });
  };

  const duplicate = (): void => {
    if (selectedId === null) return;
    apply('复制着色器', (d) => {
      const copy = duplicateShader(d, selectedId);
      if (copy !== null) setSelectedId(copy.id);
    });
  };

  const remove = (): void => {
    if (selectedId === null) return;
    apply('删除着色器', (d) => {
      deleteShader(d, selectedId);
    });
    selectShader(null);
  };

  const importBuiltin = (key: string, wgsl: boolean): void => {
    apply('导入内置着色器', (d) => {
      const builtin = BUILTIN_SHADERS.find((b) => b.key === key);
      if (builtin === undefined) return;
      const template = wgsl && builtin.wgsl !== undefined
        ? { ...builtin, language: 'wgsl' as const, fragment: builtin.wgsl }
        : builtin;
      // 不显式传名：模板名经 createShaderFromTemplate 唯一化
      const created = createShaderFromTemplate(d, template);
      setSelectedId(created.id);
      setEditorTab(wgsl ? 'wgsl' : 'glsl');
    });
  };

  const save = (): void => {
    if (draft === null || !dirty) return;
    apply('编辑着色器', (d) => {
      const shader = d.shaders[draft.id];
      if (shader === undefined) return;
      Object.assign(shader, {
        name: draft.name,
        language: draft.language,
        vertex: draft.vertex,
        fragment: draft.fragment,
        params: draft.params.map((p) => ({ ...p })),
      });
    });
    toast('着色器已保存', 'success');
  };

  return (
    <div>
      <div className="ff-toolbar" style={{ marginBottom: 8 }}>
        <Button size="sm" variant="secondary" onClick={addShader}>
          <Icon name="plus" size={14} /> 新建
        </Button>
        <Button size="sm" variant="secondary" onClick={duplicate} disabled={selectedId === null}>
          复制
        </Button>
        <Button size="sm" variant="danger" onClick={remove} disabled={selectedId === null}>
          删除
        </Button>
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="secondary" onClick={() => setHotReload(!hotReload)} aria-pressed={hotReload}>
          {hotReload ? '热重载 开' : '热重载 关'}
        </Button>
        <Button size="sm" variant="secondary" onClick={doCompile} disabled={draft === null}>
          编译
        </Button>
        <Button size="sm" variant="primary" onClick={save} disabled={!dirty}>
          保存
        </Button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '180px minmax(0, 1fr) 220px', gap: 12, minHeight: 320 }}>
        {/* 左：列表 */}
        <section>
          <h4 style={titleStyle}>着色器（{shaders.length}）</h4>
          {shaders.length === 0 ? (
            <span style={{ fontSize: 12, opacity: 0.7 }}>暂无着色器</span>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
              {shaders.map((s) => (
                <li
                  key={s.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 8px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    fontSize: 13,
                    background: s.id === selectedId ? 'var(--ff-surface-hover, rgba(0,0,0,0.06))' : undefined,
                  }}
                  onClick={() => selectShader(s.id)}
                >
                  <Icon name="terminal" size={13} />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                  {s.language !== 'glsl' ? <Badge variant="neutral">{s.language === 'wgsl' ? 'WGSL' : '双'}</Badge> : null}
                </li>
              ))}
            </ul>
          )}
          <h4 style={{ ...titleStyle, marginTop: 12 }}>内置库</h4>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
            {BUILTIN_SHADERS.map((b) => (
              <li key={b.key} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
                <IconButton icon="plus" label={`导入 ${b.name}`} size="sm" onClick={() => importBuiltin(b.key, false)} />
                {b.wgsl !== undefined ? (
                  <IconButton icon="file" label={`导入 ${b.name}（WGSL 版）`} size="sm" onClick={() => importBuiltin(b.key, true)} />
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        {/* 中：代码编辑器 */}
        <section>
          {draft === null ? (
            <EmptyState icon="terminal" title="选择或新建一个着色器" />
          ) : (
            <>
              <div className="ff-toolbar" style={{ marginBottom: 6 }}>
                <Select
                  value={draft.language}
                  options={[
                    { value: 'glsl', label: 'GLSL' },
                    { value: 'wgsl', label: 'WGSL' },
                    { value: 'both', label: 'GLSL + WGSL' },
                  ]}
                  onChange={(v) => setDraft({ ...draft, language: v as ShaderAsset['language'] })}
                />
                {draft.language === 'both' ? (
                  <Select
                    value={editorTab}
                    options={[
                      { value: 'glsl', label: '编辑 GLSL' },
                      { value: 'wgsl', label: '编辑 WGSL' },
                    ]}
                    onChange={(v) => setEditorTab(v as 'glsl' | 'wgsl')}
                  />
                ) : null}
                <span style={{ flex: 1 }} />
                {editingWgsl && !isWgslCompilable(gpuState) ? (
                  <>
                    <Badge variant="warning">{wgslDegradedNotice(gpuState)}</Badge>
                    {gpuState.status === 'failed' || gpuState.status === 'lost' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          // 显式重试（不自动轮询）；成功/失败经订阅同步 + toast
                          void retryGpuDevice();
                        }}
                      >
                        重试初始化
                      </Button>
                    ) : null}
                  </>
                ) : null}
                {editingWgsl && isWgslCompilable(gpuState) ? <Badge variant="success">WebGPU 就绪</Badge> : null}
                <canvas
                  ref={previewRef}
                  width={120}
                  height={120}
                  aria-label="着色器预览小球"
                  style={{ width: 60, height: 60, borderRadius: 8, border: '1px solid var(--ff-border, #cbd5e1)', background: '#0b0e14' }}
                />
              </div>
              <div style={{ display: 'flex', gap: 0, border: '1px solid var(--ff-border, #cbd5e1)', borderRadius: 6, overflow: 'hidden' }}>
                <div
                  aria-hidden
                  style={{
                    width: 44,
                    padding: '8px 6px',
                    textAlign: 'right',
                    fontFamily: 'ui-monospace, monospace',
                    fontSize: 12,
                    lineHeight: '19px',
                    opacity: 0.55,
                    background: 'var(--ff-raised, rgba(0,0,0,0.03))',
                    userSelect: 'none',
                    overflow: 'hidden',
                  }}
                >
                  {Array.from({ length: lineCount }, (_, i) => (
                    <div key={i} style={{ color: errorLines.has(i + 1) ? '#dc2626' : undefined, fontWeight: errorLines.has(i + 1) ? 700 : undefined }}>
                      {i + 1}
                    </div>
                  ))}
                </div>
                <textarea
                  ref={textareaRef}
                  className="ff-input"
                  spellCheck={false}
                  value={draft.fragment}
                  aria-label={editingWgsl ? 'WGSL 源码' : 'GLSL 片元着色器源码'}
                  onChange={(e) => setDraft({ ...draft, fragment: e.currentTarget.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Tab') {
                      e.preventDefault(); // tab 缩进（两空格）
                      const el = e.currentTarget;
                      const start = el.selectionStart;
                      const next = `${draft.fragment.slice(0, start)}  ${draft.fragment.slice(el.selectionEnd)}`;
                      setDraft({ ...draft, fragment: next });
                      requestAnimationFrame(() => {
                        el.selectionStart = start + 2;
                        el.selectionEnd = start + 2;
                      });
                    }
                  }}
                  style={{
                    flex: 1,
                    minHeight: 260,
                    resize: 'vertical',
                    fontFamily: 'ui-monospace, monospace',
                    fontSize: 12,
                    lineHeight: '19px',
                    border: 'none',
                    borderRadius: 0,
                    padding: '8px 10px',
                  }}
                />
              </div>
              {compile.kind === 'error' ? (
                <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2, maxHeight: 96, overflow: 'auto' }}>
                  {compile.errors.map((e, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        style={{ all: 'unset', cursor: 'pointer', color: '#dc2626', fontSize: 12 }}
                        onClick={() => jumpToLine(textareaRef.current, e.line)}
                      >
                        行 {e.line}
                        {e.column > 0 ? `:${e.column}` : ''} — {e.message || '(无消息)'}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : compile.kind === 'ok' ? (
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.7 }}>编译通过。</div>
              ) : (
                <div style={{ marginTop: 6, fontSize: 12, opacity: 0.55 }}>保存前可用「编译」在线校验；预览小球使用 unlit/lambert 球。</div>
              )}
            </>
          )}
        </section>

        {/* 右：params */}
        <section>
          <h4 style={titleStyle}>参数（params）</h4>
          {draft === null ? (
            <span style={{ fontSize: 12, opacity: 0.7 }}>未选择</span>
          ) : (
            <>
              {draft.params.map((param, index) => (
                <div key={index} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 4, padding: '6px 0', borderBottom: '1px solid var(--ff-border, #e2e8f0)' }}>
                  <TextField
                    label="名称"
                    value={param.name}
                    onChange={(v) => {
                      const params = [...draft.params];
                      params[index] = { ...param, name: v };
                      setDraft({ ...draft, params });
                    }}
                  />
                  <Select
                    label="类型"
                    value={param.type}
                    options={['float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'color', 'texture'].map((t) => ({ value: t, label: t }))}
                    onChange={(v) => {
                      const params = [...draft.params];
                      params[index] = { ...param, type: v as ShaderParam['type'] };
                      setDraft({ ...draft, params });
                    }}
                  />
                  {paramTypeInput(param, (v) => {
                    const params = [...draft.params];
                    params[index] = { ...param, default: v };
                    setDraft({ ...draft, params });
                  })}
                  <IconButton
                    icon="trash"
                    label={`删除参数 ${param.name}`}
                    size="sm"
                    variant="danger"
                    onClick={() => setDraft({ ...draft, params: draft.params.filter((_, i) => i !== index) })}
                  />
                </div>
              ))}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDraft({ ...draft, params: [...draft.params, { name: `u_param${draft.params.length}`, type: 'float', default: 0 }] })}
              >
                <Icon name="plus" size={12} /> 添加参数
              </Button>
              <h4 style={{ ...titleStyle, marginTop: 12 }}>名称</h4>
              <TextField label="着色器名" value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

/** params 默认值输入（按类型） */
function paramTypeInput(param: ShaderParam, onChange: (v: Value) => void): ReactNode {
  if (param.type === 'color') {
    return (
      <div className="ff-field">
        <span className="ff-field__label">默认</span>
        <input
          type="color"
          aria-label={`${param.name} 默认颜色`}
          className="ff-input"
          style={{ width: 44, height: 30, padding: 2, cursor: 'pointer' }}
          value={typeof param.default === 'string' && /^#[0-9a-fA-F]{6}$/.test(param.default) ? param.default : '#ffffff'}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      </div>
    );
  }
  if (param.type === 'float' || param.type === 'int') {
    return (
      <NumberField
        label="默认"
        value={typeof param.default === 'number' ? param.default : 0}
        step={0.05}
        onChange={onChange}
      />
    );
  }
  return (
    <TextField
      label="默认（如 0.5 0.5 0.5）"
      value={typeof param.default === 'string' ? param.default : String(param.default ?? '')}
      onChange={onChange}
    />
  );
}

function jumpToLine(textarea: HTMLTextAreaElement | null, line: number): void {
  if (textarea === null || line <= 0) return;
  const lines = textarea.value.split('\n');
  let pos = 0;
  for (let i = 0; i < Math.min(line - 1, lines.length); i++) pos += (lines[i] ?? '').length + 1;
  textarea.focus();
  textarea.setSelectionRange(pos, pos);
  // 大致滚动到目标行（19px 行高）
  textarea.scrollTop = Math.max(0, (line - 4) * 19);
}

/** 预览小球：当前草稿着色器渲染 16 段球（unlit/lambert 语义的固定相机） */
function drawSpherePreview(gl: WebGL2RenderingContext, draft: Draft): void {
  const result = compileGLSL(gl, { vertex: draft.vertex, fragment: draft.fragment });
  if (!result.ok) return; // 失败保持上一版画面
  const sphere = sphereGeometry(0.9, 16);
  const mvp = perspectiveMvp();
  gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
  gl.clearColor(0.043, 0.055, 0.08, 1);
  gl.enable(gl.DEPTH_TEST);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(result.program);
  const model = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  gl.uniformMatrix4fv(gl.getUniformLocation(result.program, 'u_mvp'), false, mvp);
  gl.uniformMatrix4fv(gl.getUniformLocation(result.program, 'u_model'), false, model);
  // 参数 uniforms（按类型）
  for (const param of draft.params) {
    const loc = gl.getUniformLocation(result.program, param.name);
    if (loc === null) continue;
    setUniformByType(gl, loc, param);
  }
  const pos = gl.getAttribLocation(result.program, 'a_position');
  const nrm = gl.getAttribLocation(result.program, 'a_normal');
  const vao = gl.createVertexArray();
  if (vao === null) return;
  gl.bindVertexArray(vao);
  const posBuf = gl.createBuffer();
  const nrmBuf = gl.createBuffer();
  const idxBuf = gl.createBuffer();
  if (posBuf === null || nrmBuf === null || idxBuf === null) return;
  if (pos >= 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, sphere.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 3, gl.FLOAT, false, 0, 0);
  }
  if (nrm >= 0) {
    gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
    gl.bufferData(gl.ARRAY_BUFFER, sphere.normals, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(nrm);
    gl.vertexAttribPointer(nrm, 3, gl.FLOAT, false, 0, 0);
  }
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, sphere.indices, gl.STATIC_DRAW);
  gl.drawElements(gl.TRIANGLES, sphere.indices.length, sphere.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
  gl.bindVertexArray(null);
  gl.deleteVertexArray(vao);
  gl.deleteBuffer(posBuf);
  gl.deleteBuffer(nrmBuf);
  gl.deleteBuffer(idxBuf);
}

function setUniformByType(gl: WebGL2RenderingContext, loc: WebGLUniformLocation, param: ShaderParam): void {
  const value = param.default;
  switch (param.type) {
    case 'float':
      gl.uniform1f(loc, typeof value === 'number' ? value : 0);
      break;
    case 'int':
      gl.uniform1i(loc, typeof value === 'number' ? Math.trunc(value) : 0);
      break;
    case 'bool':
      gl.uniform1i(loc, value === true || value === 'true' ? 1 : 0);
      break;
    case 'color': {
      const hex = typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff';
      const n = Number.parseInt(hex.slice(1), 16);
      gl.uniform3f(loc, ((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255);
      break;
    }
    case 'vec2':
    case 'vec3':
    case 'vec4': {
      const parts = (typeof value === 'string' ? value : String(value ?? '')).trim().split(/[\s,]+/).map(Number);
      const f = (i: number): number => (Number.isFinite(parts[i]) ? parts[i] as number : 0);
      if (param.type === 'vec2') gl.uniform2f(loc, f(0), f(1));
      else if (param.type === 'vec3') gl.uniform3f(loc, f(0), f(1), f(2));
      else gl.uniform4f(loc, f(0), f(1), f(2), f(3));
      break;
    }
    default:
      break; // texture：预览小球无纹理绑定，跳过
  }
}

/** 预览相机：透视 fov 45°，eye (0, 0.6, 3) 看向原点（列主序，直接上传） */
function perspectiveMvp(): Float32Array {
  const fov = (45 * Math.PI) / 180;
  const aspect = 1;
  const near = 0.1;
  const far = 100;
  const f = 1 / Math.tan(fov / 2);
  const proj = new Float32Array(16);
  proj[0] = f / aspect;
  proj[5] = f;
  proj[10] = (far + near) / (near - far);
  proj[11] = -1;
  proj[14] = (2 * far * near) / (near - far);
  // 视图：eye (0, 0.6, 3) → 原点（手写 lookAt 结果，避免引 engine 依赖）——
  // 实际上本模块允许 import engine；为减少耦合此处直接内置常数矩阵
  const ex = 0;
  const ey = 0.6;
  const ez = 3;
  const len = Math.hypot(ex, ey, ez);
  const zx = ex / len;
  const zy = ey / len;
  const zz = ez / len;
  // x = up(0,1,0) × z
  const xx = 1; // (0,1,0)×z = (1*zz-0*zy, 0*zx-0*zz, 0*zy-1*zx) = (zz, 0, -zx)
  const xy = 0;
  const xz = -zx;
  // y = z × x
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  const view = new Float32Array(16);
  view[0] = xx; view[1] = yx; view[2] = zx; view[3] = 0;
  view[4] = xy; view[5] = yy; view[6] = zy; view[7] = 0;
  view[8] = xz; view[9] = yz; view[10] = zz; view[11] = 0;
  view[12] = -(xx * ex + xy * ey + xz * ez);
  view[13] = -(yx * ex + yy * ey + yz * ez);
  view[14] = -(zx * ex + zy * ey + zz * ez);
  view[15] = 1;
  // mvp = proj · view（列主序乘法，手写 4x4）
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        proj[r] * view[c * 4] +
        proj[4 + r] * view[c * 4 + 1] +
        proj[8 + r] * view[c * 4 + 2] +
        proj[12 + r] * view[c * 4 + 3];
    }
  }
  return out;
}
