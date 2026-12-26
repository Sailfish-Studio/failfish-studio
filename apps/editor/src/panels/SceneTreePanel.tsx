/**
 * 场景树面板：递归树（rootScenes → childrenOf）、可见性/锁 toggle、选中、
 * 指针拖拽重排（拖到行内=放入容器、上/下边缘=同级排序）、+ 新建菜单
 * （对象/场景/组/摄像机【hub 'cameraType' 贡献】/自定义节点【hub 'nodeType' 贡献】）、
 * 双击改名、删除、右键菜单。
 */
import type { CameraTypeContribution, NodeTypeContribution, ProjectDoc, ProjectNode } from '@failfish-studio/core';
import {
  DEFAULT_CAMERA_PROPS,
  addNode,
  addObjectNode,
  childrenOf,
  isContainerNode,
  makeNodeId,
  moveNode,
  removeNode,
  setNodeName,
  setNodeBase,
} from '@failfish-studio/core';
import { projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { Icon, Menu, type IconName } from '@failfish-studio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { getHub } from '../services/hub';

interface DropTarget {
  nodeId: string;
  position: 'above' | 'below' | 'inside';
}

export function SceneTreePanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const selectedNodeId = useProjectStore((s) => s.selectedNodeId);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [renameId, setRenameId] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const dragState = useRef<{ id: string; startX: number; startY: number; active: boolean } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const hub = getHub();
  const cameraTypes = useMemo(() => hub.modules.getContributions('cameraType'), [hub]);
  const nodeTypes = useMemo(() => hub.modules.getContributions('nodeType'), [hub]);
  const dropTargetRef = useRef<DropTarget | null>(null);
  dropTargetRef.current = dropTarget;

  // 换项目时展开根场景
  const projectId = doc?.id ?? null;
  useEffect(() => {
    if (doc === null) return;
    setExpanded(new Set(doc.rootScenes));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // ---------- 新建 ----------

  const countOf = (prefix: string): number => {
    if (doc === null) return 1;
    let n = 0;
    for (const node of Object.values(doc.nodes)) {
      if (node.name.startsWith(prefix)) n++;
    }
    return n + 1;
  };

  const addObject = (): void => {
    if (doc === null) return;
    projectActions.apply('新建对象', (d) => {
      addObjectNode(d, { name: `对象${countOf('对象')}`, parentId: useProjectStore.getState().selectedNodeId });
    });
  };

  const addScene = (): void => {
    if (doc === null) return;
    projectActions.apply('新建场景', (d: ProjectDoc) => {
      addNode(d, {
        id: makeNodeId(),
        type: 'scene',
        name: `场景${countOf('场景')}`,
        parentId: null,
        sceneType: '2d',
        background: { kind: 'color', color: '#ffffff' },
        order: [],
        scripts: [],
        visible: true,
        locked: false,
      }, null);
    });
  };

  const addGroup = (): void => {
    if (doc === null) return;
    projectActions.apply('新建组', (d: ProjectDoc) => {
      addNode(d, {
        id: makeNodeId(),
        type: 'group',
        name: `组${countOf('组')}`,
        parentId: useProjectStore.getState().selectedNodeId,
        order: [],
        scripts: [],
        visible: true,
        locked: false,
      }, useProjectStore.getState().selectedNodeId);
    });
  };

  const addCamera = (c: CameraTypeContribution): void => {
    if (doc === null) return;
    projectActions.apply('新建摄像机', (d: ProjectDoc) => {
      const props = { ...DEFAULT_CAMERA_PROPS };
      for (const [k, v] of Object.entries(c.defaults)) {
        if (k === 'projection') {
          props.projection = v === 'perspective' ? 'perspective' : 'orthographic';
        } else if (typeof v === 'number' && k in props) {
          (props as unknown as Record<string, number>)[k] = v;
        }
      }
      addNode(d, {
        id: makeNodeId(),
        type: 'camera',
        name: `${c.label}摄像机${countOf(`${c.label}摄像机`)}`,
        parentId: useProjectStore.getState().selectedNodeId,
        cameraType: c.cameraType,
        props,
        scripts: [],
        visible: true,
        locked: false,
      }, useProjectStore.getState().selectedNodeId);
    });
  };

  const addCustom = (c: NodeTypeContribution): void => {
    if (doc === null) return;
    projectActions.apply(`新建${c.label}`, (d: ProjectDoc) => {
      addNode(d, {
        id: makeNodeId(),
        type: c.nodeType,
        name: `${c.label}${countOf(c.label)}`,
        parentId: useProjectStore.getState().selectedNodeId,
        props: { ...c.defaults },
        scripts: [],
        visible: true,
        locked: false,
      }, useProjectStore.getState().selectedNodeId);
    });
  };

  const newMenuItems = [
    { id: 'object', label: '新建对象' },
    { id: 'scene', label: '新建场景' },
    { id: 'group', label: '新建组' },
    ...cameraTypes.map((c) => ({ id: `camera:${c.id}`, label: `新建摄像机（${c.label}）` })),
    ...nodeTypes.map((c) => ({ id: `node:${c.id}`, label: `新建${c.label}` })),
  ];

  const onNewSelect = (id: string): void => {
    if (id === 'object') addObject();
    else if (id === 'scene') addScene();
    else if (id === 'group') addGroup();
    else if (id.startsWith('camera:')) {
      const c = cameraTypes.find((x) => `camera:${x.id}` === id);
      if (c !== undefined) addCamera(c);
    } else if (id.startsWith('node:')) {
      const c = nodeTypes.find((x) => `node:${x.id}` === id);
      if (c !== undefined) addCustom(c);
    }
  };

  // ---------- 行拖拽重排 ----------

  const beginRowDrag = (e: React.PointerEvent, nodeId: string): void => {
    dragState.current = { id: nodeId, startX: e.clientX, startY: e.clientY, active: false };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const st = dragState.current;
      if (st === null) return;
      if (!st.active) {
        if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) <= 6) return;
        st.active = true;
        setDragId(st.id);
      }
      // 命中检测：elementsFromPoint 找行元素
      const els = document.elementsFromPoint(e.clientX, e.clientY);
      let row: HTMLElement | null = null;
      for (const el of els) {
        if (el instanceof HTMLElement && el.dataset.ffTreeNodeId !== undefined) {
          row = el;
          break;
        }
      }
      if (row === null) {
        setDropTarget(null);
        return;
      }
      const targetId = row.dataset.ffTreeNodeId!;
      const rect = row.getBoundingClientRect();
      const rel = (e.clientY - rect.top) / Math.max(1, rect.height);
      const node = doc?.nodes[targetId];
      const insideAllowed = node !== undefined && isContainerNode(node) && targetId !== st.id;
      let position: DropTarget['position'] = rel < 0.33 ? 'above' : rel > 0.67 ? 'below' : 'inside';
      if (position === 'inside' && !insideAllowed) position = rel < 0.5 ? 'above' : 'below';
      setDropTarget({ nodeId: targetId, position });
    };
    const onUp = (): void => {
      const st = dragState.current;
      dragState.current = null;
      if (st === null || !st.active) return;
      const target = dropTargetRef.current;
      setDragId(null);
      setDropTarget(null);
      if (target === null || doc === null || target.nodeId === st.id) return;
      try {
        projectActions.apply('移动节点', (d) => {
          const moved = d.nodes[st.id];
          const targetNode = d.nodes[target.nodeId];
          if (moved === undefined || targetNode === undefined) return;
          if (target.position === 'inside') {
            moveNode(d, st.id, target.nodeId);
            return;
          }
          const parentId = targetNode.parentId;
          const siblings = childrenOf(d, parentId)
            .map((n) => n.id)
            .filter((id) => id !== st.id);
          const idx = siblings.indexOf(target.nodeId);
          const index = target.position === 'above' ? idx : idx + 1;
          moveNode(d, st.id, parentId, index < 0 ? undefined : index);
          // 确保目标父容器展开可见
          if (parentId !== null) {
            setExpanded((prev) => new Set([...prev, parentId]));
          }
        });
      } catch (err) {
        useUiStore.getState().pushToast(`移动节点失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [doc]);

  // ---------- 渲染 ----------

  const rows = (parentId: string | null, depth: number): ReactNode => {
    if (doc === null) return null;
    return childrenOf(doc, parentId).map((node) => {
      const container = isContainerNode(node);
      const isOpen = expanded.has(node.id);
      const isSelected = node.id === selectedNodeId;
      const icon = iconOfNode(node, nodeTypes);
      return (
        <div key={node.id}>
          <div
            className={[
              'ff-tree__row',
              isSelected ? 'ff-tree__row--selected' : '',
              dropTarget?.nodeId === node.id && dropTarget.position === 'inside' ? 'ff-tree__row--drop-inside' : '',
              dropTarget?.nodeId === node.id && dropTarget.position === 'above' ? 'ff-tree__row--drop-above' : '',
              dropTarget?.nodeId === node.id && dropTarget.position === 'below' ? 'ff-tree__row--drop-below' : '',
              dragId === node.id ? 'ff-tree__row--dragging' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            data-ff-tree-node-id={node.id}
            style={{ paddingLeft: 4 + depth * 16 }}
            onPointerDown={(e) => {
              if (e.target instanceof Element && e.target.closest('button, input')) return;
              projectActions.selectNode(node.id);
              beginRowDrag(e, node.id);
            }}
            onDoubleClick={(e) => {
              if (e.target instanceof Element && e.target.closest('button, input')) return;
              setRenameId(node.id);
            }}
          >
            {container ? (
              <button
                type="button"
                className="ff-tree__caret"
                aria-label={isOpen ? `折叠 ${node.name}` : `展开 ${node.name}`}
                aria-expanded={isOpen}
                onClick={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev);
                    if (next.has(node.id)) next.delete(node.id);
                    else next.add(node.id);
                    return next;
                  })
                }
              >
                <Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={12} />
              </button>
            ) : (
              <span style={{ width: 20, flex: 'none' }} />
            )}
            <Icon className="ff-tree__icon" name={icon} size={14} />
            {renameId === node.id ? (
              <input
                className="ff-tree__rename"
                defaultValue={node.name}
                autoFocus
                aria-label="节点名称"
                onBlur={(e) => {
                  commitRename(node.id, e.currentTarget.value);
                  setRenameId(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitRename(node.id, e.currentTarget.value);
                    setRenameId(null);
                  } else if (e.key === 'Escape') {
                    setRenameId(null);
                  }
                }}
              />
            ) : (
              <span className="ff-tree__name" title={`${node.name}（${node.type}）`}>
                {node.name}
              </span>
            )}
            <button
              type="button"
              className="ff-icon-button"
              style={{ width: 26, height: 26, minWidth: 26, minHeight: 26 }}
              aria-label={node.visible ? `隐藏 ${node.name}` : `显示 ${node.name}`}
              title={node.visible ? `隐藏 ${node.name}` : `显示 ${node.name}`}
              onClick={() => {
                projectActions.apply(node.visible ? '隐藏节点' : '显示节点', (d) => {
                  setNodeBase(d, node.id, { visible: !node.visible });
                });
              }}
            >
              <Icon name={node.visible ? 'eye' : 'eyeOff'} size={13} />
            </button>
            <button
              type="button"
              className="ff-icon-button"
              style={{ width: 26, height: 26, minWidth: 26, minHeight: 26 }}
              aria-label={node.locked ? `解锁 ${node.name}` : `锁定 ${node.name}`}
              title={node.locked ? `解锁 ${node.name}` : `锁定 ${node.name}`}
              onClick={() => {
                projectActions.apply(node.locked ? '解锁节点' : '锁定节点', (d) => {
                  setNodeBase(d, node.id, { locked: !node.locked });
                });
              }}
            >
              <Icon name={node.locked ? 'lock' : 'unlock'} size={13} />
            </button>
            <button
              type="button"
              className="ff-icon-button ff-icon-button--danger"
              style={{ width: 26, height: 26, minWidth: 26, minHeight: 26 }}
              aria-label={`删除 ${node.name}`}
              title={`删除 ${node.name}`}
              onClick={() => {
                projectActions.apply('删除节点', (d) => {
                  removeNode(d, node.id);
                });
              }}
            >
              <Icon name="trash" size={13} />
            </button>
          </div>
          {container && isOpen ? rows(node.id, depth + 1) : null}
        </div>
      );
    });
  };

  const commitRename = (nodeId: string, name: string): void => {
    const trimmed = name.trim();
    if (trimmed === '') return;
    projectActions.apply('重命名节点', (d) => {
      setNodeName(d, nodeId, trimmed);
    });
  };

  if (doc === null) {
    return (
      <div className="ff-ed">
        <div className="ff-ed__bar">
          <span className="ff-ed__title">场景树</span>
        </div>
        <div className="ff-ed__scroll" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <span className="ff-ed__hint">未打开项目</span>
        </div>
      </div>
    );
  }

  return (
    <div className="ff-ed">
      <div className="ff-ed__bar">
        <span className="ff-ed__title">场景树</span>
        <Menu
          trigger={
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Icon name="plus" size={14} />
            </span>
          }
          label="新建节点"
          items={newMenuItems}
          onSelect={onNewSelect}
        />
      </div>
      <div className="ff-tree" ref={treeRef} role="tree" aria-label="场景树">
        {rows(null, 0)}
      </div>
    </div>
  );
}

function iconOfNode(node: ProjectNode, nodeTypes: readonly NodeTypeContribution[]): IconName {
  switch (node.type) {
    case 'scene':
      return 'grid';
    case 'object':
      return 'cube';
    case 'camera':
      return 'camera';
    case 'group':
      return 'layers';
    default: {
      const c = nodeTypes.find((x) => x.nodeType === node.type);
      if (c?.icon !== undefined) return c.icon as IconName;
      return 'cube';
    }
  }
}
