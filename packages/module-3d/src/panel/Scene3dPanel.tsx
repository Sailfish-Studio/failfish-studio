/**
 * 3D 场景面板（center 折叠面板，组件 id 'edit.scene3d'）。
 *
 * - 列出入口场景内的 mesh/light 节点（文档侧：CustomNode type 'mesh'/'light'）。
 * - 添加网格（几何体 + 颜色）/ 添加灯光 / 删除 —— 全部经 useProjectStore.apply + core mutations。
 * - 选中节点按 NodeTypeContribution.props 的 PropSchema 渲染属性表单。
 * - 模块状态区：WebGL2 可用性检测（不可用时提示，渲染器自动 no-op）。
 * 编辑能力的注入见 ui-context.ts（ModuleUiContext；宿主调用 registerUi 时提供）。
 */
import type { CustomNode, NodeTypeContribution, ProjectDoc, PropSchema, Value } from '@failfish-studio/core';
import { addNode, isCustomNode, removeNode, updateCustomProps } from '@failfish-studio/core';
import { Badge, Button, EmptyState, Icon, IconButton, NumberField, Select, TextField } from '@failfish-studio/ui';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { MESH_EFFECT_KEYS, nodeEffectOf } from '../blocks';
import { detectWebGL2 } from '../gl/context';
import { collectSceneCustomNodes } from '../gl/renderer3d';
import { lightNodeDefaults, meshNodeDefaults, MODULE3D_NODE_TYPES } from '../nodes';
import { getModule3dHub, ORBIT_COMMAND_ID } from '../register';
import { useModuleUi } from '../ui-context';

/** 布局常量（模块面板内联样式，避免向全局注入新 CSS；颜色取设计 tokens 变量） */
const sectionStyle = { marginTop: 12 } as const;
const titleStyle = { margin: '0 0 6px', fontSize: 12, fontWeight: 600, opacity: 0.75 } as const;

let nodeIdSeq = 0;
const newNodeId = (kind: string): string => `ff_node_${kind}_${Date.now().toString(16)}${(nodeIdSeq++).toString(16)}`;

/** 入口场景（doc.entrySceneId → rootScenes[0]） */
export function entrySceneOf(doc: ProjectDoc): string | null {
  return doc.entrySceneId ?? doc.rootScenes[0] ?? null;
}

export function Scene3dPanel(): ReactNode {
  const ui = useModuleUi();
  const store = ui?.useProjectStore() ?? null;
  const doc = store?.doc ?? null;
  const selectedNodeId = store?.selectedNodeId ?? null;
  const hub = getModule3dHub();
  const [webgl2, setWebgl2] = useState<boolean | null>(null);

  useEffect(() => {
    setWebgl2(detectWebGL2());
  }, []);

  const nodeTypes = useMemo(
    () => hub?.modules.getContributions('nodeType') ?? [...MODULE3D_NODE_TYPES],
    [hub],
  );

  if (ui === null || store === null || doc === null) {
    return (
      <EmptyState
        icon="cube"
        title="3D 模块未接入编辑器"
        description="宿主尚未注入编辑器能力（registerUi 未调用或未打开项目）。"
      />
    );
  }
  const sceneId = entrySceneOf(doc);
  if (sceneId === null || doc.nodes[sceneId] === undefined) {
    return <EmptyState icon="cube" title="没有场景" description="当前工程没有可用的入口场景。" />;
  }
  const nodes3d = collectSceneCustomNodes(doc, sceneId);
  const meshes = nodes3d.filter((n) => n.type === 'mesh');
  const lights = nodes3d.filter((n) => n.type === 'light');
  const selected = selectedNodeId !== null ? doc.nodes[selectedNodeId] : undefined;
  const selectedCustom =
    selected !== undefined && isCustomNode(selected) && (selected.type === 'mesh' || selected.type === 'light')
      ? selected
      : undefined;
  const selectedSchema: NodeTypeContribution | undefined =
    selectedCustom !== undefined ? nodeTypes.find((c) => c.nodeType === selectedCustom.type) : undefined;

  const apply = store.apply;

  const addMesh = (): void => {
    apply('添加网格', (draft) => {
      const node: CustomNode = {
        id: newNodeId('mesh'),
        type: 'mesh',
        name: `网格${meshes.length + 1}`,
        parentId: sceneId,
        scripts: [],
        visible: true,
        locked: false,
        props: { ...meshNodeDefaults() },
      };
      addNode(draft, node, sceneId);
    });
  };

  const addLight = (): void => {
    apply('添加灯光', (draft) => {
      const node: CustomNode = {
        id: newNodeId('light'),
        type: 'light',
        name: `灯光${lights.length + 1}`,
        parentId: sceneId,
        scripts: [],
        visible: true,
        locked: false,
        props: { ...lightNodeDefaults() },
      };
      addNode(draft, node, sceneId);
    });
  };

  return (
    <div>
      <div className="ff-toolbar" style={{ marginBottom: 8 }}>
        <Button size="sm" variant="secondary" onClick={addMesh}>
          <Icon name="cube" size={14} /> 添加网格
        </Button>
        <Button size="sm" variant="secondary" onClick={addLight}>
          <Icon name="broadcast" size={14} /> 添加灯光
        </Button>
        <span style={{ flex: 1 }} />
        <Badge variant={webgl2 === null ? 'neutral' : webgl2 ? 'success' : 'warning'}>
          {webgl2 === null ? 'WebGL2 检测中…' : webgl2 ? 'WebGL2 可用' : 'WebGL2 不可用'}
        </Badge>
        <IconButton
          icon="camera"
          label="3D 视角（轨道控制开关）"
          size="sm"
          onClick={() => {
            void ui.commandRegistry.run(ORBIT_COMMAND_ID);
          }}
        />
      </div>

      {webgl2 === false ? (
        <div role="status" style={{ fontSize: 12, opacity: 0.75, padding: '6px 0' }}>
          当前环境不支持 WebGL2：3D 场景不会渲染（显示引擎占位），2D 编辑不受影响。
        </div>
      ) : null}

      <section style={sectionStyle}>
        <h4 style={titleStyle}>场景内容（{nodes3d.length}）</h4>
        {nodes3d.length === 0 ? (
          <EmptyState icon="cube" title="暂无 3D 节点" description="添加网格或灯光开始搭建 3D 场景。" />
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 2 }}>
            {nodes3d.map((node) => (
              <NodeRow
                key={node.id}
                node={node}
                selected={node.id === selectedNodeId}
                onSelect={() => store.selectNode(node.id === selectedNodeId ? null : node.id)}
                onDelete={() => {
                  apply('删除 3D 节点', (draft) => {
                    removeNode(draft, node.id);
                  });
                }}
              />
            ))}
          </ul>
        )}
      </section>

      <section style={sectionStyle}>
        <h4 style={titleStyle}>属性</h4>
        {selectedCustom === undefined ? (
          <span style={{ fontSize: 12, color: 'var(--ff-text-muted, #64748b)' }}>
            在上方列表选择 mesh / light 节点编辑属性。
          </span>
        ) : selectedSchema === undefined ? (
          <span style={{ fontSize: 12, color: 'var(--ff-text-muted, #64748b)' }}>
            节点类型「{selectedCustom.type}」未注册（模块未加载）。
          </span>
        ) : (
          <>
            <TextField
              label="名称"
              value={selectedCustom.name}
              onChange={(v) => {
                apply('重命名 3D 节点', (draft) => {
                  const n = draft.nodes[selectedCustom.id];
                  if (n !== undefined) n.name = v;
                });
              }}
            />
            {selectedSchema.props.map((schema) => (
              <PropField key={schema.name} schema={schema} node={selectedCustom} doc={doc} apply={apply} />
            ))}
          </>
        )}
      </section>
    </div>
  );
}

function NodeRow({
  node,
  selected,
  onSelect,
  onDelete,
}: {
  node: CustomNode;
  selected: boolean;
  onSelect(): void;
  onDelete(): void;
}): ReactNode {
  const isMesh = node.type === 'mesh';
  const runtimeX = nodeEffectOf(node.id, MESH_EFFECT_KEYS.x);
  return (
    <li
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '4px 8px',
        borderRadius: 6,
        cursor: 'pointer',
        background: selected ? 'var(--ff-surface-hover, rgba(0, 0, 0, 0.06))' : undefined,
      }}
      onClick={onSelect}
    >
      <Icon name={isMesh ? 'cube' : 'broadcast'} size={14} />
      <span style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {node.name}
      </span>
      {isMesh && runtimeX !== undefined ? <Badge variant="neutral">运行中</Badge> : null}
      <IconButton
        icon="trash"
        label={`删除 ${node.name}`}
        size="sm"
        variant="danger"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      />
    </li>
  );
}

/** PropSchema 驱动的属性表单（与编辑器检查器同套 schema；asset 槽取 model 类资产） */
function PropField({
  schema,
  node,
  doc,
  apply,
}: {
  schema: PropSchema;
  node: CustomNode;
  doc: ProjectDoc;
  apply(label: string, mutate: (draft: ProjectDoc) => void): void;
}): ReactNode {
  const value = node.props[schema.name];
  const setProp = (v: Value): void => {
    apply(`修改属性 ${schema.label}`, (draft) => {
      updateCustomProps(draft, node.id, { [schema.name]: v });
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
          onChange={setProp}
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
          onChange={setProp}
        />
      );
    case 'enum':
      return (
        <Select
          label={schema.label}
          value={typeof value === 'string' ? value : String(value ?? '')}
          options={(schema.options ?? []).map((o) => ({ value: o, label: String(o) }))}
          onChange={setProp}
        />
      );
    case 'color':
      return (
        <div className="ff-field">
          <span className="ff-field__label">{schema.label}</span>
          <input
            type="color"
            aria-label={schema.label}
            className="ff-input"
            style={{ width: 44, height: 30, padding: 2, cursor: 'pointer' }}
            value={typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#ffffff'}
            onChange={(e) => setProp(e.currentTarget.value)}
          />
        </div>
      );
    case 'asset': {
      const modelAssets = Object.values(doc.assets).filter((a) => a.kind === 'model');
      return (
        <Select
          label={schema.label}
          value={typeof value === 'string' ? value : ''}
          options={[{ value: '', label: '（无 / 内置几何）' }, ...modelAssets.map((a) => ({ value: a.id, label: a.name }))]}
          onChange={setProp}
        />
      );
    }
    default:
      return (
        <TextField
          label={schema.label}
          value={typeof value === 'string' ? value : String(value ?? '')}
          onChange={setProp}
        />
      );
  }
}
