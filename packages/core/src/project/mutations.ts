/**
 * 工程文档纯函数变更集。所有编辑器修改都必须经由这些函数（配合快照式历史栈做统一撤销/重做）。
 * 函数直接修改传入的 doc 草稿（宿主负责克隆与历史入栈）。
 */
import {
  DEFAULT_CAMERA_PROPS,
  DEFAULT_SETTINGS,
  type AnimationAsset,
  type AssetEntry,
  type Block,
  type Broadcast,
  type CameraNode,
  type CameraProps,
  type Costume,
  type CustomNode,
  type ListVariable,
  type MaterialAsset,
  type ObjectNode,
  type ProjectDoc,
  type ProjectKind,
  type ProjectNode,
  type SceneNode,
  type Script,
  type ShaderAsset,
  type Transform2D,
  type Value,
  type Variable,
} from './model';
import { makeProjectId } from './ids';
import {
  isCameraNode,
  isContainerNode,
  isCustomNode,
  isObjectNode,
  isSceneNode,
} from './model';

// ---------- 工厂 ----------

export function createEmptyProjectDoc(kind: ProjectKind, name: string): ProjectDoc {
  const scene: SceneNode = {
    id: `ff_node_scene_${kind}`,
    type: 'scene',
    name: kind === 'blank' ? '场景1' : kind === '3d' ? '主场景3D' : '主场景',
    parentId: null,
    sceneType: kind === '3d' ? '3d' : '2d',
    background: { kind: 'color', color: '#ffffff' },
    order: [],
    scripts: [],
    visible: true,
    locked: false,
  };
  const camera: CameraNode = {
    id: `ff_node_camera_main`,
    type: 'camera',
    name: '主摄像机',
    parentId: scene.id,
    cameraType: kind === '3d' ? 'camera-3d-perspective' : 'camera-2d',
    props: {
      ...DEFAULT_CAMERA_PROPS,
      projection: kind === '3d' ? 'perspective' : 'orthographic',
    },
    scripts: [],
    visible: true,
    locked: false,
  };
  scene.order.push(camera.id);
  const doc: ProjectDoc = {
    formatVersion: 1,
    id: makeProjectId(),
    name,
    description: '',
    kind,
    nodes: { [scene.id]: scene, [camera.id]: camera },
    rootScenes: [scene.id],
    entrySceneId: scene.id,
    activeCameras: { [scene.id]: camera.id },
    variables: [],
    lists: [],
    broadcasts: [],
    assets: {},
    shaders: {},
    materials: {},
    animations: {},
    libraries: [],
    extensions: [],
    plugins: [],
    exportPresets: [],
    settings: { ...DEFAULT_SETTINGS },
  };
  if (kind !== 'blank') {
    addObjectNode(doc, {
      name: '对象1',
      parentId: scene.id,
      x: 0,
      y: 0,
    });
  }
  return doc;
}

// ---------- 查询 ----------

export function childrenOf(doc: ProjectDoc, nodeId: string | null): ProjectNode[] {
  if (nodeId === null) return doc.rootScenes.map((id) => doc.nodes[id]).filter((n) => n !== undefined);
  const parent = doc.nodes[nodeId];
  if (!parent) return [];
  const order = isContainerNode(parent) ? parent.order : [];
  return order.map((id) => doc.nodes[id]).filter((n) => n !== undefined);
}

export function sceneOf(doc: ProjectDoc, nodeId: string): SceneNode | null {
  let current: ProjectNode | undefined = doc.nodes[nodeId];
  const guard = new Set<string>();
  while (current && !guard.has(current.id)) {
    guard.add(current.id);
    if (isSceneNode(current)) return current;
    current = current.parentId === null ? undefined : doc.nodes[current.parentId];
  }
  return null;
}

export function findScript(doc: ProjectDoc, nodeId: string, scriptId: string): Script | undefined {
  return doc.nodes[nodeId]?.scripts.find((s) => s.id === scriptId);
}

export function findBlock(script: Script, blockId: string): Block | undefined {
  return script.blocks[blockId];
}

/** 链尾（沿 next 一路到底） */
export function chainTail(script: Script, blockId: string): string {
  let current = script.blocks[blockId];
  const guard = new Set<string>();
  while (current && current.next !== null && !guard.has(current.next)) {
    guard.add(current.id);
    current = script.blocks[current.next];
  }
  return current ? current.id : blockId;
}

/** 深度遍历子树：含 next 链、C 型子栈与输入槽中的全部块 */
export function collectSubtree(script: Script, blockId: string): string[] {
  const out: string[] = [];
  const stack = [blockId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (!script.blocks[id] || out.includes(id)) continue;
    out.push(id);
    const b = script.blocks[id]!;
    if (b.next) stack.push(b.next);
    for (const br of b.branches) if (br) stack.push(br);
    for (const inp of Object.values(b.inputs)) if (inp) stack.push(inp);
  }
  return out;
}

// ---------- 节点 ----------

export function addNode(doc: ProjectDoc, node: ProjectNode, parentId: string | null, index?: number): void {
  if (doc.nodes[node.id]) throw new Error(`节点 id 已存在: ${node.id}`);
  // 解析最终容器：父级若为非容器节点（如 object），提升为其父容器下的兄弟
  let containerId = parentId;
  while (containerId !== null) {
    const container = doc.nodes[containerId];
    if (!container) throw new Error(`父节点不存在: ${containerId}`);
    if (isContainerNode(container)) break;
    containerId = container.parentId;
  }
  if (containerId !== null) {
    // 不允许把节点挂到自己的子树下
    let cursor: string | null = containerId;
    while (cursor !== null) {
      if (cursor === node.id) throw new Error('不能把节点挂到它自己的子树下');
      cursor = doc.nodes[cursor]?.parentId ?? null;
    }
  }
  node.parentId = containerId;
  doc.nodes[node.id] = node;
  if (containerId === null) {
    const at = index === undefined ? doc.rootScenes.length : Math.max(0, Math.min(index, doc.rootScenes.length));
    doc.rootScenes.splice(at, 0, node.id);
    return;
  }
  const container = doc.nodes[containerId]!;
  if (!isContainerNode(container)) throw new Error(`容器节点不存在: ${containerId}`);
  const at = index === undefined ? container.order.length : Math.max(0, Math.min(index, container.order.length));
  container.order.splice(at, 0, node.id);
}

export function addObjectNode(
  doc: ProjectDoc,
  opts: { name: string; parentId: string | null; x?: number; y?: number; color?: string },
): ObjectNode {
  const node: ObjectNode = {
    id: `ff_node_obj_${Math.random().toString(16).slice(2, 10)}`,
    type: 'object',
    name: opts.name,
    parentId: opts.parentId,
    transform: { x: opts.x ?? 0, y: opts.y ?? 0, rotation: 0, scaleX: 1, scaleY: 1 },
    costumes: [
      {
        id: `ff_cost_${Math.random().toString(16).slice(2, 10)}`,
        name: '造型1',
        shape: { kind: 'rect', fill: opts.color ?? '#ff8c42' },
        width: 80,
        height: 80,
      },
    ],
    costumeIndex: 0,
    zIndex: 0,
    draggable: false,
    say: null,
    scripts: [],
    visible: true,
    locked: false,
  };
  addNode(doc, node, opts.parentId);
  return node;
}

/** 删除节点（含全部子树与脚本） */
export function removeNode(doc: ProjectDoc, nodeId: string): void {
  const node = doc.nodes[nodeId];
  if (!node) return;
  for (const child of [...childrenOf(doc, nodeId)]) removeNode(doc, child.id);
  const parent = node.parentId === null ? null : doc.nodes[node.parentId];
  if (parent && isContainerNode(parent)) {
    parent.order = parent.order.filter((id) => id !== nodeId);
  } else if (node.parentId === null) {
    const idx = doc.rootScenes.indexOf(nodeId);
    if (idx >= 0) doc.rootScenes.splice(idx, 1);
  }
  delete doc.nodes[nodeId];
  for (const [sceneId, camId] of Object.entries(doc.activeCameras)) {
    if (camId === nodeId) delete doc.activeCameras[sceneId];
  }
  if (doc.entrySceneId === nodeId) {
    doc.entrySceneId = doc.rootScenes[0] ?? null;
  }
}

export function moveNode(doc: ProjectDoc, nodeId: string, newParentId: string | null, index?: number): void {
  const node = doc.nodes[nodeId];
  if (!node) return;
  if (newParentId !== null) {
    // 不允许移动到自身子树下
    let cursor: string | null = newParentId;
    while (cursor !== null) {
      if (cursor === nodeId) throw new Error('不能把节点移动到它自己的子树下');
      cursor = doc.nodes[cursor]?.parentId ?? null;
    }
  }
  const oldParent = node.parentId === null ? null : doc.nodes[node.parentId];
  if (oldParent && isContainerNode(oldParent)) {
    oldParent.order = oldParent.order.filter((id) => id !== nodeId);
  } else if (node.parentId === null) {
    const idx = doc.rootScenes.indexOf(nodeId);
    if (idx >= 0) doc.rootScenes.splice(idx, 1);
  }
  node.parentId = newParentId;
  if (newParentId === null) {
    const at = index === undefined ? doc.rootScenes.length : Math.max(0, Math.min(index, doc.rootScenes.length));
    doc.rootScenes.splice(at, 0, nodeId);
    return;
  }
  const parent = doc.nodes[newParentId];
  if (!parent) throw new Error(`父节点不存在: ${newParentId}`);
  if (isContainerNode(parent)) {
    const at = index === undefined ? parent.order.length : Math.max(0, Math.min(index, parent.order.length));
    parent.order.splice(at, 0, nodeId);
  }
}

export function setNodeName(doc: ProjectDoc, nodeId: string, name: string): void {
  const node = doc.nodes[nodeId];
  if (node) node.name = name;
}

export function setNodeBase(doc: ProjectDoc, nodeId: string, patch: Partial<Pick<ProjectNode, 'visible' | 'locked'>>): void {
  const node = doc.nodes[nodeId];
  if (node) Object.assign(node, patch);
}

export function updateObjectTransform(doc: ProjectDoc, nodeId: string, patch: Partial<Transform2D>): void {
  const node = doc.nodes[nodeId];
  if (node && isObjectNode(node)) Object.assign(node.transform, patch);
}

export function updateObject(doc: ProjectDoc, nodeId: string, patch: Partial<Pick<ObjectNode, 'costumeIndex' | 'zIndex' | 'draggable' | 'say'>>): void {
  const node = doc.nodes[nodeId];
  if (node && isObjectNode(node)) Object.assign(node, patch);
}

export function addCostume(doc: ProjectDoc, nodeId: string, costume: Costume, at?: number): void {
  const node = doc.nodes[nodeId];
  if (!node || !isObjectNode(node)) return;
  const index = at === undefined ? node.costumes.length : at;
  node.costumes.splice(index, 0, costume);
}

export function removeCostume(doc: ProjectDoc, nodeId: string, costumeId: string): void {
  const node = doc.nodes[nodeId];
  if (!node || !isObjectNode(node)) return;
  const idx = node.costumes.findIndex((c) => c.id === costumeId);
  if (idx >= 0) node.costumes.splice(idx, 1);
  if (node.costumeIndex >= node.costumes.length && node.costumes.length > 0) {
    node.costumeIndex = node.costumes.length - 1;
  }
}

export function updateCostume(doc: ProjectDoc, nodeId: string, costumeId: string, patch: Partial<Costume>): void {
  const node = doc.nodes[nodeId];
  if (!node || !isObjectNode(node)) return;
  const costume = node.costumes.find((c) => c.id === costumeId);
  if (costume) Object.assign(costume, patch);
}

export function updateScene(doc: ProjectDoc, sceneId: string, patch: Partial<Pick<SceneNode, 'sceneType' | 'background'>>): void {
  const scene = doc.nodes[sceneId];
  if (scene && isSceneNode(scene)) Object.assign(scene, patch);
}

export function updateCameraProps(doc: ProjectDoc, nodeId: string, patch: Partial<CameraProps>): void {
  const node = doc.nodes[nodeId];
  if (node && isCameraNode(node)) Object.assign(node.props, patch);
}

export function setCameraType(doc: ProjectDoc, nodeId: string, cameraType: string): void {
  const node = doc.nodes[nodeId];
  if (node && isCameraNode(node)) node.cameraType = cameraType;
}

export function updateCustomProps(doc: ProjectDoc, nodeId: string, patch: Record<string, Value>): void {
  const node = doc.nodes[nodeId];
  if (node && isCustomNode(node)) Object.assign(node.props, patch);
}

export function setActiveCamera(doc: ProjectDoc, sceneId: string, cameraNodeId: string | null): void {
  if (cameraNodeId === null) delete doc.activeCameras[sceneId];
  else doc.activeCameras[sceneId] = cameraNodeId;
}

// ---------- 脚本与积木 ----------

export function addScript(doc: ProjectDoc, nodeId: string, script: Script): void {
  doc.nodes[nodeId]?.scripts.push(script);
}

export function removeScript(doc: ProjectDoc, nodeId: string, scriptId: string): void {
  const node = doc.nodes[nodeId];
  if (!node) return;
  node.scripts = node.scripts.filter((s) => s.id !== scriptId);
}

export function moveScript(doc: ProjectDoc, nodeId: string, scriptId: string, x: number, y: number): void {
  const script = findScript(doc, nodeId, scriptId);
  if (script) {
    script.x = x;
    script.y = y;
  }
}

export type AttachPoint =
  | { kind: 'next'; blockId: string }
  | { kind: 'branch'; blockId: string; branchIndex: number }
  | { kind: 'input'; blockId: string; input: string };

/** 新建积木（调色板拖入）。attach 为空时落为独立脚本。返回脚本 id。 */
export function addBlock(doc: ProjectDoc, nodeId: string, block: Block, attach: AttachPoint | null, x = 0, y = 0): string {
  const node = doc.nodes[nodeId];
  if (!node) throw new Error(`节点不存在: ${nodeId}`);
  if (attach === null) {
    const script: Script = { id: `ff_scpt_${Math.random().toString(16).slice(2, 10)}`, x, y, top: block.id, blocks: { [block.id]: block } };
    node.scripts.push(script);
    return script.id;
  }
  const targetScript = node.scripts.find((s) => s.blocks[attach.blockId]);
  if (!targetScript) throw new Error(`连接目标积木不存在: ${attach.blockId}`);
  targetScript.blocks[block.id] = block;
  if (attach.kind === 'next') {
    const target = targetScript.blocks[attach.blockId]!;
    block.next = target.next;
    target.next = block.id;
  } else if (attach.kind === 'branch') {
    const target = targetScript.blocks[attach.blockId]!;
    while (target.branches.length <= attach.branchIndex) target.branches.push(null);
    const oldTop = target.branches[attach.branchIndex];
    target.branches[attach.branchIndex] = block.id;
    if (oldTop) block.next = oldTop;
  } else {
    const target = targetScript.blocks[attach.blockId]!;
    const old = target.inputs[attach.input] ?? null;
    target.inputs[attach.input] = block.id;
    if (old) block.next = old; // 原占用者成为其后继（布尔/报告器一般无 next，防御处理）
  }
  return targetScript.id;
}

/**
 * 从脚本中拽出 blockId 及其 next 链（输入槽/C 型子栈中的后代随行），
 * 形成新的独立脚本。返回 { scriptId }。若拽的是脚本顶块则只改坐标。
 */
export function detachBlockChain(doc: ProjectDoc, nodeId: string, scriptId: string, blockId: string, x: number, y: number): string {
  const script = findScript(doc, nodeId, scriptId);
  if (!script) throw new Error(`脚本不存在: ${scriptId}`);
  const block = script.blocks[blockId];
  if (!block) throw new Error(`积木不存在: ${blockId}`);
  if (script.top === blockId) {
    script.x = x;
    script.y = y;
    return scriptId;
  }
  // 找前驱
  let prev: Block | undefined;
  for (const b of Object.values(script.blocks)) {
    if (b.next === blockId) {
      prev = b;
      break;
    }
  }
  if (prev) prev.next = null;
  const blocks: Record<string, Block> = {};
  for (const id of collectSubtree(script, blockId)) {
    blocks[id] = script.blocks[id]!;
    delete script.blocks[id];
  }
  const newScript: Script = { id: `ff_scpt_${Math.random().toString(16).slice(2, 10)}`, x, y, top: blockId, blocks };
  doc.nodes[nodeId]?.scripts.push(newScript);
  return newScript.id;
}

/** 把 sourceScript 整个脚本接到 targetBlockId 的下方（Scratch 插入语义：原后继接到源链尾之后） */
export function connectNext(doc: ProjectDoc, nodeId: string, targetScriptId: string, targetBlockId: string, sourceScriptId: string): void {
  const node = doc.nodes[nodeId];
  const target = findScript(doc, nodeId, targetScriptId);
  const source = findScript(doc, nodeId, sourceScriptId);
  if (!node || !target || !source || !source.top) return;
  const tb = target.blocks[targetBlockId];
  if (!tb) return;
  const oldNext = tb.next;
  tb.next = source.top;
  // 先合并块记录（源链尾此刻才可寻址），再把原后继接到源链尾之后
  mergeScripts(node.scripts, target, source);
  if (oldNext) {
    const tail = target.blocks[chainTail(target, source.top)];
    if (tail) tail.next = oldNext;
  }
}

/** 把 sourceScript 接到 targetBlockId 的 branchIndex 子栈 */
export function connectBranch(doc: ProjectDoc, nodeId: string, targetScriptId: string, targetBlockId: string, branchIndex: number, sourceScriptId: string): void {
  const node = doc.nodes[nodeId];
  const target = findScript(doc, nodeId, targetScriptId);
  const source = findScript(doc, nodeId, sourceScriptId);
  if (!node || !target || !source || !source.top) return;
  const tb = target.blocks[targetBlockId];
  if (!tb) return;
  while (tb.branches.length <= branchIndex) tb.branches.push(null);
  const oldTop = tb.branches[branchIndex];
  tb.branches[branchIndex] = source.top;
  mergeScripts(node.scripts, target, source);
  if (oldTop) {
    const tail = target.blocks[chainTail(target, source.top)];
    if (tail) tail.next = oldTop;
  }
}

/** 把 sourceScript（单一报告器/布尔脚本）放入 targetBlockId 的输入槽；原占用者弹出为独立脚本 */
export function setInput(doc: ProjectDoc, nodeId: string, targetScriptId: string, targetBlockId: string, inputName: string, sourceScriptId: string | null): void {
  const node = doc.nodes[nodeId];
  const target = findScript(doc, nodeId, targetScriptId);
  if (!node || !target) return;
  const tb = target.blocks[targetBlockId];
  if (!tb) return;
  const old = tb.inputs[inputName] ?? null;
  if (sourceScriptId === null) {
    tb.inputs[inputName] = null;
    if (old) popOutAsScript(node, target, old, tb);
    return;
  }
  const source = findScript(doc, nodeId, sourceScriptId);
  if (!source || !source.top) return;
  tb.inputs[inputName] = source.top;
  if (old) popOutAsScript(node, target, old, tb);
  mergeScripts(node.scripts, target, source);
}

function popOutAsScript(node: ProjectNode, script: Script, blockId: string, near: Block): void {
  const ids = collectSubtree(script, blockId);
  const blocks: Record<string, Block> = {};
  for (const id of ids) {
    blocks[id] = script.blocks[id]!;
    delete script.blocks[id];
  }
  // 从父引用里摘除
  for (const b of Object.values(script.blocks)) {
    if (b.next === blockId) b.next = null;
    b.branches = b.branches.map((br) => (br === blockId ? null : br));
    for (const [k, v] of Object.entries(b.inputs)) {
      if (v === blockId) b.inputs[k] = null;
    }
  }
  node.scripts.push({
    id: `ff_scpt_${Math.random().toString(16).slice(2, 10)}`,
    x: 20,
    y: 20,
    top: blockId,
    blocks,
  });
  void near;
}

/** 删除积木：连同其输入槽/C 型子栈中的后代（Scratch 语义）；自身 next 链保留并接回前驱 */
export function removeBlock(doc: ProjectDoc, nodeId: string, scriptId: string, blockId: string): void {
  const script = findScript(doc, nodeId, scriptId);
  if (!script) return;
  const block = script.blocks[blockId];
  if (!block) return;
  const keepNext = block.next;
  // 1) 收集要删除的：块本身 + 输入槽/C 型子栈中的后代（含各后代自身的 next 链）
  const doomed = new Set<string>();
  const claim = (bid: string): void => {
    if (doomed.has(bid)) return;
    const b = script.blocks[bid];
    if (!b) return;
    doomed.add(bid);
    if (b.next) claim(b.next);
    for (const br of b.branches) if (br) claim(br);
    for (const inp of Object.values(b.inputs)) if (inp) claim(inp);
  };
  for (const br of block.branches) if (br) claim(br);
  for (const inp of Object.values(block.inputs)) if (inp) claim(inp);
  doomed.add(blockId);
  // 2) 摘除引用并接回后继
  for (const b of Object.values(script.blocks)) {
    if (b.next === blockId) b.next = keepNext;
    b.branches = b.branches.map((br) => (br === blockId ? keepNext : br));
    for (const [k, v] of Object.entries(b.inputs)) {
      if (v === blockId) b.inputs[k] = null;
    }
  }
  if (script.top === blockId) script.top = keepNext;
  // 3) 删除记录
  for (const id of doomed) delete script.blocks[id];
  if (script.top === null) removeScript(doc, nodeId, scriptId);
}

/** 拖动中跨脚本移动（把 sourceScript 移动为独立脚本，位置为 x,y）——顶块拖动等价 moveScript */
export function duplicateScript(doc: ProjectDoc, nodeId: string, scriptId: string, x: number, y: number): string | null {
  const node = doc.nodes[nodeId];
  const script = findScript(doc, nodeId, scriptId);
  if (!node || !script) return null;
  const idMap = new Map<string, string>();
  const newBlocks: Record<string, Block> = {};
  for (const [id, b] of Object.entries(script.blocks)) {
    idMap.set(id, `ff_blk_${Math.random().toString(16).slice(2, 10)}`);
    void b;
  }
  for (const [id, b] of Object.entries(script.blocks)) {
    newBlocks[idMap.get(id)!] = {
      ...structuredClone(b),
      id: idMap.get(id)!,
      next: b.next ? idMap.get(b.next)! : null,
      branches: b.branches.map((br) => (br ? idMap.get(br)! : null)),
      inputs: Object.fromEntries(Object.entries(b.inputs).map(([k, v]) => [k, v ? idMap.get(v)! : null])),
    };
  }
  const newScript: Script = {
    id: `ff_scpt_${Math.random().toString(16).slice(2, 10)}`,
    x,
    y,
    top: script.top ? idMap.get(script.top)! : null,
    blocks: newBlocks,
  };
  node.scripts.push(newScript);
  return newScript.id;
}

export function setBlockField(doc: ProjectDoc, nodeId: string, scriptId: string, blockId: string, field: string, value: string): void {
  const script = findScript(doc, nodeId, scriptId);
  const block = script?.blocks[blockId];
  if (block) block.fields[field] = value;
}

export function setBlockLiteral(doc: ProjectDoc, nodeId: string, scriptId: string, blockId: string, input: string, value: Value): void {
  const script = findScript(doc, nodeId, scriptId);
  const block = script?.blocks[blockId];
  if (block) block.literals[input] = value;
}

export function setBlockMutation(doc: ProjectDoc, nodeId: string, scriptId: string, blockId: string, mutation: Block['mutation']): void {
  const script = findScript(doc, nodeId, scriptId);
  const block = script?.blocks[blockId];
  if (block) block.mutation = mutation ? structuredClone(mutation) : undefined;
}

// ---------- 变量 / 列表 / 广播 ----------

export function addVariable(doc: ProjectDoc, variable: Variable): void {
  doc.variables.push(variable);
}

export function updateVariable(doc: ProjectDoc, id: string, patch: Partial<Omit<Variable, 'id'>>): void {
  const v = doc.variables.find((x) => x.id === id);
  if (v) Object.assign(v, patch);
}

export function removeVariable(doc: ProjectDoc, id: string): void {
  doc.variables = doc.variables.filter((v) => v.id !== id);
}

export function addList(doc: ProjectDoc, list: ListVariable): void {
  doc.lists.push(list);
}

export function updateList(doc: ProjectDoc, id: string, patch: Partial<Omit<ListVariable, 'id'>>): void {
  const l = doc.lists.find((x) => x.id === id);
  if (l) Object.assign(l, patch);
}

export function removeList(doc: ProjectDoc, id: string): void {
  doc.lists = doc.lists.filter((l) => l.id !== id);
}

export function addBroadcast(doc: ProjectDoc, broadcast: Broadcast): void {
  doc.broadcasts.push(broadcast);
}

export function removeBroadcast(doc: ProjectDoc, id: string): void {
  doc.broadcasts = doc.broadcasts.filter((b) => b.id !== id);
}

// ---------- 资源 / 着色器 / 材质 / 动画 ----------

export function addAsset(doc: ProjectDoc, entry: AssetEntry): void {
  doc.assets[entry.id] = entry;
}

export function removeAsset(doc: ProjectDoc, assetId: string): void {
  delete doc.assets[assetId];
}

export function updateAssetMeta(doc: ProjectDoc, assetId: string, patch: Record<string, string | number | boolean>): void {
  const a = doc.assets[assetId];
  if (a) Object.assign(a.meta, patch);
}

export function addShader(doc: ProjectDoc, shader: ShaderAsset): void {
  doc.shaders[shader.id] = shader;
}

export function updateShader(doc: ProjectDoc, id: string, patch: Partial<Omit<ShaderAsset, 'id'>>): void {
  const s = doc.shaders[id];
  if (s) Object.assign(s, patch);
}

export function removeShader(doc: ProjectDoc, id: string): void {
  delete doc.shaders[id];
  for (const m of Object.values(doc.materials)) {
    if (m.shaderId === id) m.shaderId = null;
  }
}

export function addMaterial(doc: ProjectDoc, material: MaterialAsset): void {
  doc.materials[material.id] = material;
}

export function updateMaterial(doc: ProjectDoc, id: string, patch: Partial<Omit<MaterialAsset, 'id'>>): void {
  const m = doc.materials[id];
  if (m) Object.assign(m, patch);
}

export function removeMaterial(doc: ProjectDoc, id: string): void {
  delete doc.materials[id];
}

export function addAnimation(doc: ProjectDoc, animation: AnimationAsset): void {
  doc.animations[animation.id] = animation;
}

export function updateAnimation(doc: ProjectDoc, id: string, patch: Partial<Omit<AnimationAsset, 'id'>>): void {
  const a = doc.animations[id];
  if (a) Object.assign(a, patch);
}

export function removeAnimation(doc: ProjectDoc, id: string): void {
  delete doc.animations[id];
}

// ---------- 模块声明 / 导出预设 / 设置 ----------

export function addLibraryRef(doc: ProjectDoc, ref: ModuleRefLike): void {
  if (!doc.libraries.some((l) => l.id === ref.id)) doc.libraries.push(ref);
}

export function removeLibraryRef(doc: ProjectDoc, id: string): void {
  doc.libraries = doc.libraries.filter((l) => l.id !== id);
}

export function addExtensionRef(doc: ProjectDoc, ref: ModuleRefLike): void {
  if (!doc.extensions.some((l) => l.id === ref.id)) doc.extensions.push(ref);
}

export function removeExtensionRef(doc: ProjectDoc, id: string): void {
  doc.extensions = doc.extensions.filter((l) => l.id !== id);
}

export function addPluginRef(doc: ProjectDoc, ref: ModuleRefLike): void {
  if (!doc.plugins.some((l) => l.id === ref.id)) doc.plugins.push(ref);
}

export function removePluginRef(doc: ProjectDoc, id: string): void {
  doc.plugins = doc.plugins.filter((l) => l.id !== id);
}

type ModuleRefLike = ProjectDoc['libraries'][number];

export function addExportPreset(doc: ProjectDoc, preset: ProjectDoc['exportPresets'][number]): void {
  doc.exportPresets.push(preset);
}

export function updateExportPreset(doc: ProjectDoc, id: string, patch: Partial<ProjectDoc['exportPresets'][number]>): void {
  const p = doc.exportPresets.find((x) => x.id === id);
  if (p) Object.assign(p, patch);
}

export function removeExportPreset(doc: ProjectDoc, id: string): void {
  doc.exportPresets = doc.exportPresets.filter((p) => p.id !== id);
}

export function updateSettings(doc: ProjectDoc, patch: Partial<ProjectDoc['settings']>): void {
  Object.assign(doc.settings, patch);
}

// ---------- 工具 ----------

function mergeScripts(all: Script[], target: Script, source: Script): void {
  Object.assign(target.blocks, source.blocks);
  const idx = all.findIndex((s) => s.id === source.id);
  if (idx >= 0) all.splice(idx, 1);
}
