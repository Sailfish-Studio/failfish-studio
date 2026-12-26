/**
 * 造型编辑器 v0.1：
 * - 左：造型列表（形状/图片缩略图）+ 新建（形状 rect/ellipse/triangle/star + 颜色）+
 *   导入图片（file → addAsset + 造型）+ 删除 + 排序（上移/下移）。
 * - 右：预览（canvas 绘制 shape / 图片）+ 参数编辑（width/height/fill/stroke/strokeWidth）；
 *   图片造型支持简单位图绘制（画笔/橡皮/颜色/粗细/清空/撤销重做，触屏缩放），
 *   「保存绘制」canvas.toBlob → 替换 asset 字节。
 * 单造型编辑不做虚拟化。
 */
import type { AssetEntry, Costume, ObjectNode, ProjectDoc, ShapeSpec } from '@failfish-studio/core';
import { addAsset, addCostume, isObjectNode, makeAssetId, removeCostume, updateCostume } from '@failfish-studio/core';
import { projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { Button, EmptyState, Icon, NumberField, Select } from '@failfish-studio/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

type PaintTool = 'brush' | 'eraser';

interface Stroke {
  color: string;
  size: number;
  erase: boolean;
  points: Array<{ x: number; y: number }>;
}

export function CostumesPanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const selectedNodeId = useProjectStore((s) => s.selectedNodeId);
  const objects = doc !== null ? Object.values(doc.nodes).filter(isObjectNode) : [];
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [selectedCostumeId, setSelectedCostumeId] = useState<string | null>(null);
  const [newShape, setNewShape] = useState<ShapeSpec['kind']>('rect');
  const [newColor, setNewColor] = useState('#ff8c42');

  // 默认跟随选中节点（若是对象）
  const effectiveNodeId = editingNodeId ?? (selectedNodeId !== null && doc?.nodes[selectedNodeId]?.type === 'object' ? selectedNodeId : null);
  const node = effectiveNodeId !== null ? doc?.nodes[effectiveNodeId] : undefined;
  const objectNode = node !== undefined && isObjectNode(node) ? node : undefined;

  useEffect(() => {
    if (objectNode !== undefined && selectedCostumeId === null && objectNode.costumes.length > 0) {
      setSelectedCostumeId(objectNode.costumes[0]?.id ?? null);
    }
    if (objectNode !== undefined && selectedCostumeId !== null && !objectNode.costumes.some((c) => c.id === selectedCostumeId)) {
      setSelectedCostumeId(objectNode.costumes[0]?.id ?? null);
    }
  }, [objectNode, selectedCostumeId]);

  const costume =
    objectNode !== undefined ? objectNode.costumes.find((c) => c.id === selectedCostumeId) ?? objectNode.costumes[0] : undefined;

  const importImage = (file: File): void => {
    if (objectNode === undefined || doc === null) return;
    void file.arrayBuffer().then((buf) => {
      const bytes = new Uint8Array(buf);
      decodeImageSize(bytes)
        .then((size) => {
          projectActions.apply('导入图片造型', (d) => {
            const assetId = makeAssetId();
            const entry: AssetEntry = {
              id: assetId,
              name: file.name,
              kind: 'image',
              mime: file.type || 'image/png',
              data: bytes,
              meta: { width: size.width, height: size.height },
            };
            addAsset(d, entry);
            addCostume(d, objectNode.id, {
              id: `ff_cost_${Math.random().toString(16).slice(2, 10)}`,
              name: file.name.replace(/\.[^.]+$/, ''),
              assetId,
              width: size.width,
              height: size.height,
            });
          });
        })
        .catch(() => {
          useUiStore.getState().pushToast(`图片解码失败：${file.name}`, 'error');
        });
    });
  };

  return (
    <div className="ff-ed">
      <div className="ff-ed__bar">
        <span className="ff-ed__title">造型 · {objectNode?.name ?? '未选择对象'}</span>
        {objects.length > 0 ? (
          <Select
            value={effectiveNodeId ?? ''}
            options={objects.map((o) => ({ value: o.id, label: o.name }))}
            onChange={(v) => {
              setEditingNodeId(v === '' ? null : v);
              setSelectedCostumeId(null);
            }}
            aria-label="编辑对象"
          />
        ) : null}
      </div>
      {objectNode === undefined ? (
        <div className="ff-ed__scroll" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <EmptyState icon="image" title="选择一个对象" description="造型属于对象节点；先在场景树中选择或新建对象" />
        </div>
      ) : (
        <div className="ff-cost">
          <div className="ff-cost__list">
            <div className="ff-ed__bar" style={{ flexWrap: 'wrap' }}>
              <Select
                value={newShape}
                options={[
                  { value: 'rect', label: '矩形' },
                  { value: 'ellipse', label: '椭圆' },
                  { value: 'triangle', label: '三角' },
                  { value: 'star', label: '星形' },
                ]}
                onChange={(v) => {
                  setNewShape(v as ShapeSpec['kind']);
                }}
                aria-label="形状类型"
              />
              <input
                className="ff-ed__color"
                type="color"
                aria-label="形状颜色"
                value={newColor}
                onChange={(e) => setNewColor(e.currentTarget.value)}
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  projectActions.apply('新建造型', (d) => {
                    addCostume(d, objectNode.id, {
                      id: `ff_cost_${Math.random().toString(16).slice(2, 10)}`,
                      name: `造型${objectNode.costumes.length + 1}`,
                      shape: { kind: newShape, fill: newColor },
                      width: 80,
                      height: 80,
                    });
                  });
                }}
              >
                <Icon name="plus" size={13} />
                形状
              </Button>
              <label className="ff-button ff-button--sm ff-button--secondary" style={{ cursor: 'pointer' }}>
                <Icon name="image" size={13} />
                导入图片
                <input
                  type="file"
                  accept="image/*"
                  style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}
                  onChange={(e) => {
                    const file = e.currentTarget.files?.[0];
                    if (file !== undefined) importImage(file);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>
            <div className="ff-cost__items">
              {objectNode.costumes.map((c, i) => (
                <button
                  key={c.id}
                  type="button"
                  className={`ff-cost__item${costume?.id === c.id ? ' ff-cost__item--active' : ''}`}
                  onClick={() => setSelectedCostumeId(c.id)}
                >
                  <CostumeThumb costume={c} doc={doc} />
                  <span className="ff-cost__name">{c.name}</span>
                  <span className="ff-ed__hint">{i + 1}</span>
                </button>
              ))}
              {objectNode.costumes.length === 0 ? <span className="ff-ed__hint">暂无造型</span> : null}
            </div>
          </div>
          <CostumeEditor
            key={costume?.id ?? 'none'}
            costume={costume}
            node={objectNode}
            doc={doc}
          />
        </div>
      )}
    </div>
  );
}

// ---------------- 造型编辑 ----------------

function CostumeEditor({
  costume,
  node,
  doc,
}: {
  costume: Costume | undefined;
  node: ObjectNode;
  doc: ProjectDoc | null;
}): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<PaintTool>('brush');
  const [color, setColor] = useState('#1f2937');
  const [size, setSize] = useState(6);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[]>([]);
  const [zoom, setZoom] = useState(1);
  const drawing = useRef<Stroke | null>(null);

  useEffect(() => {
    setStrokes([]);
    setRedoStack([]);
  }, [costume?.id]);

  // 绘制：底图（shape / 图片）+ 已提交笔画 + 进行中笔画
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null || costume === undefined) return;
    const w = Math.max(1, costume.width);
    const h = Math.max(1, costume.height);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    const all = drawing.current !== null ? [...strokes, drawing.current] : strokes;
    void paintBase(ctx, costume, doc).then(() => {
      paintStrokes(ctx, all);
    });
  }, [costume, doc, strokes]);

  if (costume === undefined) {
    return (
      <div className="ff-cost__editor">
        <div className="ff-cost__stage">
          <EmptyState icon="image" title="无造型" description="左侧新建一个造型" />
        </div>
      </div>
    );
  }

  const isImage = costume.assetId !== undefined;
  const patch = (p: Partial<Costume>): void => {
    projectActions.apply('修改造型', (d) => {
      updateCostume(d, node.id, costume.id, p);
    });
  };
  const patchShape = (p: Partial<ShapeSpec>): void => {
    if (costume.shape === undefined) return;
    projectActions.apply('修改造型形状', (d) => {
      updateCostume(d, node.id, costume.id, { shape: { ...costume.shape!, ...p } });
    });
  };

  const pointerPos = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / Math.max(1, rect.width);
    const sy = canvas.height / Math.max(1, rect.height);
    return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
  };

  const repaint = (): void => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas === null || canvas === undefined || ctx === null || ctx === undefined) return;
    void paintBase(ctx, costume, doc).then(() => {
      paintStrokes(ctx, drawing.current !== null ? [...strokes, drawing.current] : strokes);
    });
  };

  return (
    <div className="ff-cost__editor">
      <div className="ff-ed__bar" style={{ flexWrap: 'wrap' }}>
        <Select
          value={tool}
          options={[
            { value: 'brush', label: '画笔' },
            { value: 'eraser', label: '橡皮' },
          ]}
          onChange={(v) => setTool(v === 'eraser' ? 'eraser' : 'brush')}
          aria-label="绘制工具"
        />
        <input className="ff-ed__color" type="color" aria-label="画笔颜色" value={color} onChange={(e) => setColor(e.currentTarget.value)} />
        <NumberField label="粗细" value={size} min={1} max={80} onChange={setSize} />
        <Button
          size="sm"
          variant="secondary"
          disabled={strokes.length === 0}
          onClick={() => {
            setRedoStack((r) => [...r, strokes[strokes.length - 1]!]);
            setStrokes((s) => s.slice(0, -1));
          }}
        >
          <Icon name="undo" size={13} />
          撤销
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={redoStack.length === 0}
          onClick={() => {
            const s = redoStack[redoStack.length - 1]!;
            setStrokes((prev) => [...prev, s]);
            setRedoStack((r) => r.slice(0, -1));
          }}
        >
          <Icon name="redo" size={13} />
          重做
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setStrokes([]);
            setRedoStack([]);
          }}
        >
          清空绘制
        </Button>
        <NumberField label="缩放" value={zoom} step={0.25} min={0.25} max={4} onChange={setZoom} />
      </div>
      <div className="ff-cost__stage">
        <canvas
          ref={canvasRef}
          className="ff-snd__wave"
          style={{
            width: Math.max(1, Math.round(costume.width * zoom)),
            height: Math.max(1, Math.round(costume.height * zoom)),
            cursor: 'crosshair',
            background: 'var(--ff-surface)',
            touchAction: 'none',
          }}
          aria-label="造型预览与绘制"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const p = pointerPos(e);
            drawing.current = { color, size, erase: tool === 'eraser', points: [p] };
            repaint();
          }}
          onPointerMove={(e) => {
            if (drawing.current === null) return;
            drawing.current.points.push(pointerPos(e));
            repaint();
          }}
          onPointerUp={() => {
            const s = drawing.current;
            drawing.current = null;
            if (s === null || s.points.length === 0) return;
            setStrokes((prev) => [...prev, s]);
            setRedoStack([]);
          }}
          onPointerCancel={() => {
            drawing.current = null;
            repaint();
          }}
        />
      </div>
      <div className="ff-ed__bar" style={{ flexWrap: 'wrap' }}>
        <div className="ff-ed__grid3">
          <NumberField label="宽" value={costume.width} min={1} onChange={(v) => patch({ width: Math.round(v) })} />
          <NumberField label="高" value={costume.height} min={1} onChange={(v) => patch({ height: Math.round(v) })} />
          {costume.shape !== undefined ? (
            <div className="ff-field">
              <span className="ff-field__label">填充色</span>
              <input
                className="ff-ed__color"
                type="color"
                aria-label="填充色"
                value={costume.shape.fill}
                onChange={(e) => patchShape({ fill: e.currentTarget.value })}
              />
            </div>
          ) : null}
          {costume.shape !== undefined ? (
            <div className="ff-field">
              <span className="ff-field__label">描边色</span>
              <input
                className="ff-ed__color"
                type="color"
                aria-label="描边色"
                value={costume.shape.stroke ?? '#1f2937'}
                onChange={(e) => patchShape({ stroke: e.currentTarget.value })}
              />
            </div>
          ) : null}
          {costume.shape !== undefined ? (
            <NumberField
              label="描边宽"
              value={costume.shape.strokeWidth ?? 0}
              min={0}
              onChange={(v) => patchShape({ strokeWidth: v })}
            />
          ) : null}
        </div>
        {isImage ? (
          <Button
            variant="primary"
            size="sm"
            disabled={strokes.length === 0}
            onClick={() => {
              const canvas = canvasRef.current;
              if (canvas === null) return;
              canvas.toBlob((blob) => {
                if (blob === null) return;
                void blob.arrayBuffer().then((buf) => {
                  const bytes = new Uint8Array(buf);
                  const assetId = costume.assetId!;
                  projectActions.apply('保存绘制到造型', (d) => {
                    const entry = d.assets[assetId];
                    if (entry === undefined) return;
                    d.assets[assetId] = { ...entry, data: bytes, mime: 'image/png' };
                  });
                  setStrokes([]);
                  setRedoStack([]);
                });
              }, 'image/png');
            }}
          >
            <Icon name="save" size={13} />
            保存绘制到造型
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="danger"
          disabled={node.costumes.length <= 1}
          onClick={() => {
            projectActions.apply('删除造型', (d) => {
              removeCostume(d, node.id, costume.id);
            });
          }}
        >
          <Icon name="trash" size={13} />
          删除造型
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const idx = node.costumes.findIndex((c) => c.id === costume.id);
            if (idx <= 0) return;
            projectActions.apply('上移造型', (d) => {
              const n = d.nodes[node.id];
              if (n === undefined || !isObjectNode(n)) return;
              const arr = [...n.costumes];
              const [item] = arr.splice(idx, 1);
              if (item === undefined) return;
              arr.splice(idx - 1, 0, item);
              n.costumes = arr;
            });
          }}
        >
          ↑
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            const idx = node.costumes.findIndex((c) => c.id === costume.id);
            if (idx < 0 || idx >= node.costumes.length - 1) return;
            projectActions.apply('下移造型', (d) => {
              const n = d.nodes[node.id];
              if (n === undefined || !isObjectNode(n)) return;
              const arr = [...n.costumes];
              const [item] = arr.splice(idx, 1);
              if (item === undefined) return;
              arr.splice(idx + 1, 0, item);
              n.costumes = arr;
            });
          }}
        >
          ↓
        </Button>
      </div>
    </div>
  );
}

// ---------------- 绘制工具 ----------------

async function paintBase(ctx: CanvasRenderingContext2D, costume: Costume, doc: ProjectDoc | null): Promise<void> {
  const w = Math.max(1, costume.width);
  const h = Math.max(1, costume.height);
  ctx.clearRect(0, 0, w, h);
  if (costume.shape !== undefined) {
    ctx.fillStyle = costume.shape.fill;
    shapePath(ctx, costume.shape.kind, w, h);
    ctx.fill();
    if (costume.shape.stroke !== undefined && (costume.shape.strokeWidth ?? 0) > 0) {
      ctx.lineWidth = costume.shape.strokeWidth ?? 1;
      ctx.strokeStyle = costume.shape.stroke;
      ctx.stroke();
    }
    return;
  }
  const assetId = costume.assetId;
  if (assetId === undefined) return;
  const data = doc?.assets[assetId]?.data;
  if (data === undefined) return;
  try {
    const blob = new Blob([data.slice()]);
    const bmp = await createImageBitmap(blob);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
  } catch {
    // 解码失败：保持空白（引擎渲染时有占位框）
  }
}

function paintStrokes(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[]): void {
  ctx.save();
  for (const s of strokes) {
    if (s.points.length === 0) continue;
    ctx.globalCompositeOperation = s.erase ? 'destination-out' : 'source-over';
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(s.points[0]!.x, s.points[0]!.y);
    for (const p of s.points.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.restore();
}

function shapePath(ctx: CanvasRenderingContext2D, kind: ShapeSpec['kind'], w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  ctx.beginPath();
  switch (kind) {
    case 'rect':
      ctx.rect(-hw, -hh, w, h);
      break;
    case 'ellipse':
      ctx.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
      break;
    case 'triangle':
      ctx.moveTo(0, -hh);
      ctx.lineTo(hw, hh);
      ctx.lineTo(-hw, hh);
      ctx.closePath();
      break;
    case 'star': {
      const outer = Math.min(hw, hh);
      const inner = outer * 0.382;
      for (let i = 0; i < 10; i++) {
        const ang = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 === 0 ? outer : inner;
        const px = Math.cos(ang) * r;
        const py = Math.sin(ang) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
    default:
      break;
  }
}

function CostumeThumb({ costume, doc }: { costume: Costume; doc: ProjectDoc | null }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (canvas === null || canvas === undefined || ctx === null || ctx === undefined) return;
    void paintThumb(ctx, costume, doc);
  }, [costume, doc]);
  return <canvas ref={ref} width={36} height={36} className="ff-cost__thumb" aria-hidden="true" />;
}

async function paintThumb(ctx: CanvasRenderingContext2D, costume: Costume, doc: ProjectDoc | null): Promise<void> {
  ctx.clearRect(0, 0, 36, 36);
  if (costume.shape !== undefined) {
    ctx.save();
    ctx.translate(18, 18);
    const scale = Math.min(30 / Math.max(1, costume.width), 30 / Math.max(1, costume.height));
    ctx.scale(scale, scale);
    ctx.fillStyle = costume.shape.fill;
    shapePath(ctx, costume.shape.kind, costume.width, costume.height);
    ctx.fill();
    ctx.restore();
    return;
  }
  const assetId = costume.assetId;
  if (assetId === undefined) return;
  const data = doc?.assets[assetId]?.data;
  if (data === undefined) return;
  try {
    const blob = new Blob([data.slice()]);
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(34 / bmp.width, 34 / bmp.height);
    ctx.drawImage(bmp, (36 - bmp.width * scale) / 2, (36 - bmp.height * scale) / 2, bmp.width * scale, bmp.height * scale);
    bmp.close();
  } catch {
    // 忽略缩略图解码失败
  }
}

async function decodeImageSize(bytes: Uint8Array): Promise<{ width: number; height: number }> {
  const blob = new Blob([bytes.slice()]);
  const bmp = await createImageBitmap(blob);
  const size = { width: bmp.width, height: bmp.height };
  bmp.close();
  return size;
}
