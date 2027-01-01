/**
 * 检查器面板：按选中节点类型渲染表单。
 * - object：名字 / transform（x,y,rotation,scaleX,scaleY）/ zIndex / costume 选择 / visible / draggable
 * - camera：类型 Select（hub 'cameraType' 贡献）+ 全部 CameraProps 字段（followTarget 为对象列表）
 *   + 可视范围边界（bounds：minX/maxX/minY/maxY 数字输入，启用时缺省取舞台半宽高）
 * - scene：sceneType / 背景颜色 / 背景图资产选择
 * - group：名字
 * - 自定义节点：NodeTypeContribution.props 的 PropSchema 逐项渲染
 *   （number/string/boolean/enum/color/asset/node/angle）
 * 所有修改经 projectActions.apply；无选中节点时空态。
 */
import type { CameraProps, ProjectDoc, PropSchema } from '@failfish-studio/core';
import {
  isCameraNode,
  isCustomNode,
  isGroupNode,
  isObjectNode,
  isSceneNode,
  setCameraType,
  setNodeName,
  setNodeBase,
  updateCameraProps,
  updateCustomProps,
  updateObject,
  updateObjectTransform,
  updateScene,
} from '@failfish-studio/core';
import { projectActions, useProjectStore } from '@failfish-studio/editor';
import { Checkbox, EmptyState, NumberField, Select, TextField } from '@failfish-studio/ui';
import type { ReactNode } from 'react';
import { useMemo } from 'react';
import { getHub } from '../services/hub';

export function InspectorPanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const selectedNodeId = useProjectStore((s) => s.selectedNodeId);
  const hub = getHub();
  const cameraTypes = useMemo(() => hub.modules.getContributions('cameraType'), [hub]);
  const nodeTypes = useMemo(() => hub.modules.getContributions('nodeType'), [hub]);

  if (doc === null) {
    return (
      <div className="ff-ed">
        <div className="ff-ed__bar">
          <span className="ff-ed__title">检查器</span>
        </div>
        <div className="ff-ed__scroll" style={{ alignItems: 'center' }}>
          <EmptyState icon="gear" title="未打开项目" />
        </div>
      </div>
    );
  }
  const node = selectedNodeId !== null ? doc.nodes[selectedNodeId] : undefined;
  if (node === undefined) {
    return (
      <div className="ff-ed">
        <div className="ff-ed__bar">
          <span className="ff-ed__title">检查器</span>
        </div>
        <div className="ff-ed__scroll" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <EmptyState icon="gear" title="未选中节点" description="在场景树中选择一个节点查看属性" />
        </div>
      </div>
    );
  }

  const objectNodes = Object.values(doc.nodes).filter(isObjectNode);

  const nameField = (
    <TextField
      label="名称"
      value={node.name}
      onChange={(v) => {
        projectActions.apply('重命名节点', (d) => {
          setNodeName(d, node.id, v);
        });
      }}
    />
  );

  let body: ReactNode = null;
  if (isObjectNode(node)) {
    body = (
      <>
        <div className="ff-ed__grid2">
          <NumberField
            label="x"
            value={node.transform.x}
            onChange={(v) => {
              projectActions.apply('修改对象位置', (d) => {
                updateObjectTransform(d, node.id, { x: v });
              });
            }}
          />
          <NumberField
            label="y"
            value={node.transform.y}
            onChange={(v) => {
              projectActions.apply('修改对象位置', (d) => {
                updateObjectTransform(d, node.id, { y: v });
              });
            }}
          />
        </div>
        <NumberField
          label="旋转（度）"
          value={node.transform.rotation}
          onChange={(v) => {
            projectActions.apply('修改对象旋转', (d) => {
              updateObjectTransform(d, node.id, { rotation: v });
            });
          }}
        />
        <div className="ff-ed__grid2">
          <NumberField
            label="横向缩放"
            step={0.05}
            value={node.transform.scaleX}
            onChange={(v) => {
              projectActions.apply('修改对象缩放', (d) => {
                updateObjectTransform(d, node.id, { scaleX: v });
              });
            }}
          />
          <NumberField
            label="纵向缩放"
            step={0.05}
            value={node.transform.scaleY}
            onChange={(v) => {
              projectActions.apply('修改对象缩放', (d) => {
                updateObjectTransform(d, node.id, { scaleY: v });
              });
            }}
          />
        </div>
        <NumberField
          label="图层顺序（zIndex）"
          value={node.zIndex}
          onChange={(v) => {
            projectActions.apply('修改对象图层', (d) => {
              updateObject(d, node.id, { zIndex: v });
            });
          }}
        />
        <Select
          label="造型"
          value={String(node.costumeIndex)}
          options={
            node.costumes.length > 0
              ? node.costumes.map((c, i) => ({ value: String(i), label: c.name }))
              : [{ value: '0', label: '（无造型）' }]
          }
          onChange={(v) => {
            projectActions.apply('切换造型', (d) => {
              updateObject(d, node.id, { costumeIndex: Math.max(0, Math.min(node.costumes.length - 1, Number(v))) });
            });
          }}
        />
        <Checkbox
          label="可见"
          checked={node.visible}
          onChange={(checked) => {
            projectActions.apply(checked ? '显示节点' : '隐藏节点', (d) => {
              setNodeBase(d, node.id, { visible: checked });
            });
          }}
        />
        <Checkbox
          label="可拖拽"
          checked={node.draggable}
          onChange={(checked) => {
            projectActions.apply('修改对象', (d) => {
              updateObject(d, node.id, { draggable: checked });
            });
          }}
        />
      </>
    );
  } else if (isCameraNode(node)) {
    const camOptions = cameraTypes.map((c) => ({ value: c.cameraType, label: c.label }));
    const followOptions = [
      { value: '', label: '（不跟随）' },
      ...objectNodes.map((o) => ({ value: o.id, label: o.name })),
    ];
    body = (
      <>
        <Select
          label="摄像机类型"
          value={node.cameraType}
          options={camOptions.length > 0 ? camOptions : [{ value: node.cameraType, label: node.cameraType }]}
          onChange={(v) => {
            projectActions.apply('修改摄像机', (d) => {
              setCameraType(d, node.id, v);
            });
          }}
        />
        <div className="ff-ed__grid2">
          <NumberField label="x" value={node.props.x} onChange={(v) => camProp(node.id, { x: v })} />
          <NumberField label="y" value={node.props.y} onChange={(v) => camProp(node.id, { y: v })} />
        </div>
        <div className="ff-ed__grid2">
          <NumberField label="z" value={node.props.z} onChange={(v) => camProp(node.id, { z: v })} />
          <NumberField
            label="缩放"
            step={0.05}
            value={node.props.zoom}
            onChange={(v) => camProp(node.id, { zoom: v })}
          />
        </div>
        <NumberField
          label="旋转（度）"
          value={node.props.rotation}
          onChange={(v) => camProp(node.id, { rotation: v })}
        />
        <div className="ff-ed__grid2">
          <NumberField label="视场角 fov" value={node.props.fov} onChange={(v) => camProp(node.id, { fov: v })} />
          <NumberField label="正交尺寸" value={node.props.orthographicSize} onChange={(v) => camProp(node.id, { orthographicSize: v })} />
        </div>
        <div className="ff-ed__grid2">
          <NumberField label="近裁剪面" step={0.01} value={node.props.near} onChange={(v) => camProp(node.id, { near: v })} />
          <NumberField label="远裁剪面" value={node.props.far} onChange={(v) => camProp(node.id, { far: v })} />
        </div>
        <Select
          label="投影"
          value={node.props.projection}
          options={[
            { value: 'orthographic', label: '正交' },
            { value: 'perspective', label: '透视' },
          ]}
          onChange={(v) => {
            camProp(node.id, { projection: v === 'perspective' ? 'perspective' : 'orthographic' });
          }}
        />
        <Select
          label="跟随目标"
          value={node.props.followTarget ?? ''}
          options={followOptions}
          onChange={(v) => {
            camProp(node.id, { followTarget: v === '' ? null : v });
          }}
        />
        <NumberField
          label="跟随平滑（0=硬跟随）"
          step={0.05}
          min={0}
          max={0.999}
          value={node.props.followSmoothing}
          onChange={(v) => camProp(node.id, { followSmoothing: v })}
        />
        <Checkbox
          label="启用边界钳制（限制摄像机可视范围）"
          checked={node.props.bounds !== null && node.props.bounds !== undefined}
          onChange={(checked) => {
            projectActions.apply(checked ? '启用摄像机边界' : '关闭摄像机边界', (d) => {
              updateCameraProps(d, node.id, {
                bounds: checked
                  ? { minX: -(doc.settings.stageWidth / 2), maxX: doc.settings.stageWidth / 2, minY: -(doc.settings.stageHeight / 2), maxY: doc.settings.stageHeight / 2 }
                  : null,
              });
            });
          }}
        />
        {node.props.bounds !== null && node.props.bounds !== undefined ? (
          <>
            <div className="ff-ed__grid2">
              <NumberField
                label="左边界（minX）"
                value={node.props.bounds.minX ?? 0}
                onChange={(v) => camBoundsProp(node.id, node.props.bounds, { minX: v })}
              />
              <NumberField
                label="右边界（maxX）"
                value={node.props.bounds.maxX ?? 0}
                onChange={(v) => camBoundsProp(node.id, node.props.bounds, { maxX: v })}
              />
              <NumberField
                label="下边界（minY）"
                value={node.props.bounds.minY ?? 0}
                onChange={(v) => camBoundsProp(node.id, node.props.bounds, { minY: v })}
              />
              <NumberField
                label="上边界（maxY）"
                value={node.props.bounds.maxY ?? 0}
                onChange={(v) => camBoundsProp(node.id, node.props.bounds, { maxY: v })}
              />
            </div>
            <span className="ff-ed__hint">边界为世界坐标（舞台中心为原点）下摄像机中心的可移动范围；启用时缺省取舞台大小。</span>
          </>
        ) : null}
      </>
    );
  } else if (isSceneNode(node)) {
    const imageAssets = Object.values(doc.assets).filter((a) => a.kind === 'image');
    body = (
      <>
        <Select
          label="场景类型"
          value={node.sceneType}
          options={[
            { value: '2d', label: '2D' },
            { value: '3d', label: '3D' },
            { value: 'ui', label: 'UI' },
          ]}
          onChange={(v) => {
            const next = v === '3d' ? '3d' : v === 'ui' ? 'ui' : '2d';
            projectActions.apply('修改场景', (d) => {
              updateScene(d, node.id, { sceneType: next });
            });
          }}
        />
        <div className="ff-field">
          <span className="ff-field__label">背景颜色</span>
          <input
            className="ff-ed__color"
            type="color"
            aria-label="背景颜色"
            value={node.background.color ?? '#ffffff'}
            onChange={(e) => {
              projectActions.apply('修改场景背景', (d) => {
                updateScene(d, node.id, { background: { kind: 'color', color: e.currentTarget.value } });
              });
            }}
          />
        </div>
        <Select
          label="背景图"
          value={node.background.assetId ?? ''}
          options={[
            { value: '', label: '（无 / 纯色）' },
            ...imageAssets.map((a) => ({ value: a.id, label: a.name })),
          ]}
          onChange={(v) => {
            projectActions.apply('修改场景背景', (d) => {
              updateScene(d, node.id, {
                background: v === '' ? { kind: 'color', color: node.background.color ?? '#ffffff' } : { kind: 'asset', assetId: v },
              });
            });
          }}
        />
      </>
    );
  } else if (isGroupNode(node)) {
    body = <span className="ff-ed__hint">组节点：在场景树中拖入子节点进行分组。</span>;
  } else if (isCustomNode(node)) {
    const contribution = nodeTypes.find((c) => c.nodeType === node.type);
    body =
      contribution !== undefined ? (
        <>
          <span className="ff-ed__section-title">{contribution.label} 属性</span>
          {contribution.props.map((schema) => (
            <PropField key={schema.name} schema={schema} value={node.props[schema.name]} nodeId={node.id} doc={doc} />
          ))}
        </>
      ) : (
        <span className="ff-ed__hint">自定义节点类型「{node.type}」未注册（模块未加载）。</span>
      );
  }

  return (
    <div className="ff-ed">
      <div className="ff-ed__bar">
        <span className="ff-ed__title">检查器 · {node.name}</span>
      </div>
      <div className="ff-ed__scroll">
        {nameField}
        {body}
      </div>
    </div>
  );
}

function camProp(nodeId: string, patch: Parameters<typeof updateCameraProps>[2]): void {
  projectActions.apply('修改摄像机', (d) => {
    updateCameraProps(d, nodeId, patch);
  });
}

/**
 * 修改摄像机边界单边：保留其余三边（外部工程可能只有部分边；缺省边按 0 落档，
 * 之后的编辑所见即所得）。改动经 projectActions.apply 进撤销栈。
 */
function camBoundsProp(
  nodeId: string,
  current: CameraProps['bounds'],
  patch: Partial<NonNullable<CameraProps['bounds']>>,
): void {
  const base: NonNullable<CameraProps['bounds']> = {
    minX: current?.minX ?? 0,
    maxX: current?.maxX ?? 0,
    minY: current?.minY ?? 0,
    maxY: current?.maxY ?? 0,
  };
  projectActions.apply('修改摄像机边界', (d) => {
    updateCameraProps(d, nodeId, { bounds: { ...base, ...patch } });
  });
}

function PropField({
  schema,
  value,
  nodeId,
  doc,
}: {
  schema: PropSchema;
  value: number | string | boolean | undefined;
  nodeId: string;
  doc: ProjectDoc;
}): ReactNode {
  const applyProp = (v: number | string | boolean): void => {
    projectActions.apply(`修改属性 ${schema.label}`, (d) => {
      updateCustomProps(d, nodeId, { [schema.name]: v });
    });
  };
  switch (schema.type) {
    case 'number':
      return (
        <NumberField
          label={schema.label}
          value={typeof value === 'number' ? value : 0}
          step={schema.step}
          min={schema.min}
          max={schema.max}
          onChange={applyProp}
        />
      );
    case 'angle':
      return (
        <NumberField
          label={schema.label}
          unit="°"
          value={typeof value === 'number' ? value : 0}
          step={schema.step ?? 1}
          min={schema.min}
          max={schema.max}
          onChange={applyProp}
        />
      );
    case 'boolean':
      return (
        <Checkbox label={schema.label} checked={value === true} onChange={(checked) => applyProp(checked)} />
      );
    case 'enum':
      return (
        <Select
          label={schema.label}
          value={typeof value === 'string' ? value : String(value ?? '')}
          options={(schema.options ?? []).map((o) => ({ value: o, label: String(o) }))}
          onChange={(v) => applyProp(v)}
        />
      );
    case 'color':
      return (
        <div className="ff-field">
          <span className="ff-field__label">{schema.label}</span>
          <input
            className="ff-ed__color"
            type="color"
            aria-label={schema.label}
            value={typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
            onChange={(e) => applyProp(e.currentTarget.value)}
          />
        </div>
      );
    case 'asset': {
      const assets = Object.values(doc.assets).filter((a) => a.kind === 'image');
      return (
        <Select
          label={schema.label}
          value={typeof value === 'string' ? value : ''}
          options={[{ value: '', label: '（无）' }, ...assets.map((a) => ({ value: a.id, label: a.name }))]}
          onChange={(v) => applyProp(v)}
        />
      );
    }
    case 'node': {
      const nodes = Object.values(doc.nodes).filter((n) => n.type === 'object');
      return (
        <Select
          label={schema.label}
          value={typeof value === 'string' ? value : ''}
          options={[{ value: '', label: '（无）' }, ...nodes.map((n) => ({ value: n.id, label: n.name }))]}
          onChange={(v) => applyProp(v)}
        />
      );
    }
    default:
      return (
        <TextField label={schema.label} value={typeof value === 'string' ? value : String(value ?? '')} onChange={applyProp} />
      );
  }
}
