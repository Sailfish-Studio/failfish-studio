/**
 * 材质面板（'edit.materials'，center 折叠面板）。
 *
 * - 材质列表 + 新建（选 shader）+ 删除；编辑：shader 选择、uniform 值（数值/颜色/
 *   纹理 image 资产槽）、混合模式、变体管理（添加变体 = 当前 uniform 覆盖集命名
 *   保存；应用 / 删除）。
 * - 应用路径（v1，见 material.ts 文件头）：「应用到后处理」（post: 桥启用一条
 *   全屏 pass）与「应用到选中 mesh」（u_color 写回 mesh 节点 color 属性）。
 * - 预览球：2D canvas 手绘渐变球体（按当前 u_color / u_light_dir 近似着色，
 *   非真实渲染，仅示意）。
 *
 * 编辑器能力经 ModuleUiContext 注入（见 ui-context.ts）。
 */
import type { MaterialAsset, ShaderAsset, ShaderParam, Value } from '@failfish-studio/core';
import { isCustomNode } from '@failfish-studio/core';
import { Badge, Button, EmptyState, Icon, IconButton, NumberField, Select, TextField } from '@failfish-studio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  applyMaterialToMeshColor,
  applyMaterialToPost,
  applyVariant,
  createMaterialFromShader,
  deleteMaterial,
  effectiveUniforms,
  listMaterials,
  patchMaterial,
  removeVariant,
  saveVariant,
  setMaterialTexture,
  setMaterialUniform,
  variantsOf,
} from '../material';
import { listShaders } from '../shader-asset';
import { useModuleUi } from '../ui-context';

const sectionStyle = { marginTop: 10 } as const;
const titleStyle = { margin: '0 0 6px', fontSize: 12, fontWeight: 600, opacity: 0.75 } as const;

export function MaterialPanel(): ReactNode {
  const ui = useModuleUi();
  const store = ui?.useProjectStore() ?? null;
  const doc = store?.doc ?? null;
  const selectedNodeId = store?.selectedNodeId ?? null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [variantName, setVariantName] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const materials = useMemo(() => (doc !== null ? listMaterials(doc) : []), [doc]);
  const shaders = useMemo(() => (doc !== null ? listShaders(doc) : []), [doc]);
  const material = selectedId !== null ? (doc?.materials[selectedId] ?? null) : null;
  const shader: ShaderAsset | null =
    material !== null && material.shaderId !== null ? (doc?.shaders[material.shaderId] ?? null) : null;

  const selectedMeshName = useMemo(() => {
    if (doc === null || selectedNodeId === null) return null;
    const node = doc.nodes[selectedNodeId];
    return node !== undefined && isCustomNode(node) && node.type === 'mesh' ? node.name : null;
  }, [doc, selectedNodeId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || material === null) return;
    drawPreviewBall(canvas, material, shader);
  }, [material, shader]);

  if (store === null || doc === null) {
    return <EmptyState icon="layers" title="着色器模块未接入编辑器" description="宿主尚未注入编辑器能力（registerUi 未调用或未打开项目）。" />;
  }
  if (shaders.length === 0) {
    return <EmptyState icon="layers" title="没有可用的着色器" description="先在着色器面板创建或导入一个着色器。" />;
  }

  const apply = store.apply;
  const toast = (text: string, kind?: 'info' | 'success' | 'error' | 'warn'): void => {
    ui?.useUiStore.getState().pushToast(text, kind);
  };

  const addMaterial = (): void => {
    const first = shaders[0];
    if (first === undefined) return;
    apply('新建材质', (d) => {
      const created = createMaterialFromShader(d, first);
      setSelectedId(created.id);
    });
  };

  const selectedMesh = (): string | null => {
    if (doc === null || selectedNodeId === null) return null;
    const node = doc.nodes[selectedNodeId];
    return node !== undefined && isCustomNode(node) && node.type === 'mesh' ? node.id : null;
  };

  return (
    <div>
      <div className="ff-toolbar" style={{ marginBottom: 8 }}>
        <Button size="sm" variant="secondary" onClick={addMaterial}>
          <Icon name="plus" size={14} /> 新建材质
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={material === null}
          onClick={() => {
            if (selectedId === null) return;
            apply('删除材质', (d) => {
              deleteMaterial(d, selectedId);
            });
            setSelectedId(null);
          }}
        >
          删除
        </Button>
        <span style={{ flex: 1 }} />
        <Button
          size="sm"
          variant="secondary"
          disabled={material === null || shader === null}
          onClick={() => {
            if (selectedId === null) return;
            if (applyMaterialToPost(doc, selectedId)) toast('已应用到后处理链（全屏）', 'success');
            else toast('材质没有可用着色器，未应用', 'warn');
          }}
        >
          应用到后处理
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={material === null || selectedMesh() === null}
          onClick={() => {
            const meshId = selectedMesh();
            if (selectedId === null || meshId === null) return;
            apply('材质颜色应用到 mesh', (d) => {
              if (!applyMaterialToMeshColor(d, selectedId, meshId)) toast('材质没有颜色类 uniform（u_color）', 'warn');
            });
          }}
        >
          应用到选中 mesh{selectedMeshName !== null ? `（${selectedMeshName}）` : ''}
        </Button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '170px minmax(0, 1fr) 150px', gap: 12, minHeight: 300 }}>
        {/* 左：材质列表 */}
        <section>
          <h4 style={titleStyle}>材质（{materials.length}）</h4>
          {materials.length === 0 ? (
            <span style={{ fontSize: 12, opacity: 0.7 }}>暂无材质</span>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
              {materials.map((m) => (
                <li
                  key={m.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 8px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    fontSize: 13,
                    background: m.id === selectedId ? 'var(--ff-surface-hover, rgba(0,0,0,0.06))' : undefined,
                  }}
                  onClick={() => setSelectedId(m.id)}
                >
                  <Icon name="layers" size={13} />
                  <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 中：编辑 */}
        <section>
          {material === null ? (
            <EmptyState icon="layers" title="选择或新建一个材质" />
          ) : (
            <>
              <TextField
                label="名称"
                value={material.name}
                onChange={(v) => {
                  apply('重命名材质', (d) => {
                    patchMaterial(d, material.id, { name: v });
                  });
                }}
              />
              <Select
                label="着色器"
                value={material.shaderId ?? ''}
                options={[
                  { value: '', label: '（无）' },
                  ...shaders.map((s) => ({ value: s.id, label: s.name })),
                ]}
                onChange={(v) => {
                  apply('修改材质着色器', (d) => {
                    const next = v === '' ? null : d.shaders[v] ?? null;
                    if (next === null) {
                      patchMaterial(d, material.id, { shaderId: null });
                      return;
                    }
                    // 换 shader：uniforms/纹理槽按新参数重建
                    const uniforms: Record<string, Value> = {};
                    const textures: Record<string, string> = {};
                    for (const param of next.params) {
                      if (param.type === 'texture') textures[param.name] = material.textures[param.name] ?? '';
                      else uniforms[param.name] = material.uniforms[param.name] ?? param.default;
                    }
                    patchMaterial(d, material.id, { shaderId: v, uniforms, textures });
                  });
                }}
              />
              {shader === null ? (
                <span style={{ fontSize: 12, opacity: 0.7 }}>该材质未绑定着色器（仅存储 uniforms）。</span>
              ) : (
                <>
                  <h4 style={{ ...titleStyle, marginTop: 12 }}>Uniforms</h4>
                  {shader.params
                    .filter((p) => p.type !== 'texture')
                    .map((param) => (
                      <UniformField
                        key={param.name}
                        param={param}
                        value={effectiveUniforms(material)[param.name] ?? param.default}
                        onChange={(v) => {
                          apply(`修改 ${param.name}`, (d) => {
                            setMaterialUniform(d, material.id, param.name, v);
                          });
                        }}
                      />
                    ))}
                  {shader.params.some((p) => p.type === 'texture') ? (
                    <>
                      <h4 style={{ ...titleStyle, marginTop: 12 }}>纹理槽</h4>
                      {shader.params
                        .filter((p) => p.type === 'texture')
                        .map((param) => {
                          const imageAssets = Object.values(doc.assets).filter((a) => a.kind === 'image');
                          return (
                            <Select
                              key={param.name}
                              label={param.name}
                              value={material.textures[param.name] ?? ''}
                              options={[{ value: '', label: '（无纹理）' }, ...imageAssets.map((a) => ({ value: a.id, label: a.name }))]}
                              onChange={(v) => {
                                apply(`设置纹理 ${param.name}`, (d) => {
                                  setMaterialTexture(d, material.id, param.name, v);
                                });
                              }}
                            />
                          );
                        })}
                    </>
                  ) : null}
                  <Select
                    label="混合模式"
                    value={material.blend}
                    options={[
                      { value: 'normal', label: '正常（normal）' },
                      { value: 'add', label: '加色（add）' },
                      { value: 'multiply', label: '正片叠底（multiply）' },
                      { value: 'screen', label: '滤色（screen）' },
                    ]}
                    onChange={(v) => {
                      apply('修改混合模式', (d) => {
                        patchMaterial(d, material.id, { blend: v as MaterialAsset['blend'] });
                      });
                    }}
                  />
                </>
              )}

              <h4 style={{ ...titleStyle, marginTop: 12 }}>变体</h4>
              <div className="ff-toolbar" style={{ marginBottom: 6 }}>
                <TextField label="" value={variantName} onChange={setVariantName} placeholder="变体名" />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (material === null || variantName.trim() === '') return;
                    apply('保存变体', (d) => {
                      const target = d.materials[material.id];
                      if (target === undefined) return;
                      saveVariant(target, { name: variantName.trim(), uniforms: effectiveUniforms(material) });
                    });
                    setVariantName('');
                  }}
                >
                  <Icon name="plus" size={12} /> 以当前 uniforms 保存变体
                </Button>
              </div>
              {variantsOf(material).length === 0 ? (
                <span style={{ fontSize: 12, opacity: 0.7 }}>暂无变体（保存 = 当前 uniform 覆盖集命名）</span>
              ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
                  {variantsOf(material).map((v) => (
                    <li key={v.name} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                      <Badge variant="neutral">{v.name}</Badge>
                      <span style={{ flex: 1, fontSize: 11, opacity: 0.6 }}>
                        {Object.keys(v.uniforms).length} 项覆盖
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          apply(`应用变体 ${v.name}`, (d) => {
                            applyVariant(d, material.id, v.name);
                          });
                        }}
                      >
                        应用
                      </Button>
                      <IconButton
                        icon="trash"
                        label={`删除变体 ${v.name}`}
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          apply(`删除变体 ${v.name}`, (d) => {
                            const target = d.materials[material.id];
                            if (target !== undefined) removeVariant(target, v.name);
                          });
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        {/* 右：预览球（2D 手绘近似，非真实渲染） */}
        <section>
          <h4 style={titleStyle}>预览（近似）</h4>
          {material === null ? (
            <span style={{ fontSize: 12, opacity: 0.7 }}>未选择</span>
          ) : (
            <canvas
              ref={canvasRef}
              width={140}
              height={140}
              aria-label="材质预览球"
              style={{ width: 140, height: 140, borderRadius: 8, border: '1px solid var(--ff-border, #cbd5e1)', background: '#0b0e14' }}
            />
          )}
          <div style={{ marginTop: 6, fontSize: 11, opacity: 0.6, lineHeight: 1.5 }}>
            2D canvas 手绘球体渐变近似（非真实渲染）。真实效果见后处理链应用后的舞台。
          </div>
        </section>
      </div>
    </div>
  );
}

/** uniform 值输入（数值 / 颜色 / 向量字符串） */
function UniformField({ param, value, onChange }: { param: ShaderParam; value: Value; onChange(v: Value): void }): ReactNode {
  if (param.type === 'color') {
    return (
      <div className="ff-field">
        <span className="ff-field__label">{param.name}</span>
        <input
          type="color"
          aria-label={`${param.name} 颜色`}
          className="ff-input"
          style={{ width: 44, height: 30, padding: 2, cursor: 'pointer' }}
          value={typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      </div>
    );
  }
  if (param.type === 'float' || param.type === 'int') {
    return (
      <NumberField
        label={param.name}
        step={0.05}
        value={typeof value === 'number' ? value : 0}
        onChange={onChange}
      />
    );
  }
  return (
    <TextField
      label={param.name}
      value={typeof value === 'string' ? value : String(value ?? '')}
      placeholder="0.5 0.5 0.5"
      onChange={onChange}
    />
  );
}

/** 2D 手绘近似球：u_color 主色 + 左上主光 + 右下补光渐变（非真实渲染）。 */
function drawPreviewBall(canvas: HTMLCanvasElement, material: MaterialAsset, shader: ShaderAsset | null): void {
  const ctx = canvas.getContext('2d');
  if (ctx === null) return;
  const size = canvas.width;
  ctx.clearRect(0, 0, size, size);
  const uniforms = effectiveUniforms(material);
  const colorHex = pickColor(uniforms, shader) ?? '#9aa7b8';
  const base = hexToRgb01(colorHex);
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.38;
  // 主光（左上）：亮渐变
  const grad = ctx.createRadialGradient(cx - r * 0.45, cy - r * 0.45, r * 0.1, cx, cy, r);
  grad.addColorStop(0, rgb01Css(scale01(base, 1.35)));
  grad.addColorStop(0.55, rgb01Css(base));
  grad.addColorStop(1, rgb01Css(scale01(base, 0.25)));
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  // 高光点
  const spec = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, 1, cx - r * 0.4, cy - r * 0.45, r * 0.35);
  spec.addColorStop(0, 'rgba(255,255,255,0.85)');
  spec.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = spec;
  ctx.fill();
  // 地面阴影
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 1.05, r * 0.8, r * 0.18, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fill();
}

function pickColor(uniforms: Record<string, Value>, shader: ShaderAsset | null): string | null {
  if (shader !== null) {
    const param = shader.params.find((p) => p.type === 'color');
    if (param !== undefined) {
      const value = uniforms[param.name];
      if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return value;
    }
  }
  const fallback = uniforms.u_color ?? uniforms.color;
  return typeof fallback === 'string' && /^#[0-9a-fA-F]{6}$/.test(fallback) ? fallback : null;
}

function hexToRgb01(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255];
}

function scale01(rgb: [number, number, number], k: number): [number, number, number] {
  return [Math.min(1, rgb[0] * k), Math.min(1, rgb[1] * k), Math.min(1, rgb[2] * k)];
}

function rgb01Css(rgb: [number, number, number]): string {
  return `rgb(${Math.round(rgb[0] * 255)}, ${Math.round(rgb[1] * 255)}, ${Math.round(rgb[2] * 255)})`;
}
