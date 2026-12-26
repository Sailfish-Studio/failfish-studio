/**
 * 场景树局部变换 → 世界变换复合。
 *
 * 约定：
 * - 世界坐标系：舞台中心为原点，+x 向右、+y 向上，单位为舞台逻辑像素；
 *   rotation 单位为度、逆时针为正。
 * - ObjectNode.transform 与 TargetApi 的 x/y/rotation/scaleX/scaleY 语义一致：
 *   均为相对父节点的局部变换。对直接挂在场景/分组下的对象，局部 == 世界。
 * - scene/group 节点不产生几何变换；父链上只复合 object 节点的变换（自外向内）。
 * - 运行时值优先：父链上每个对象若在 targets 中存在 id 匹配的（非克隆）target，
 *   用其实时变换；否则回退节点静态值。
 * - overrideLeaf 供克隆使用：克隆共享源对象的父链，但叶子取克隆自身的实时变换。
 */
import { isObjectNode, type ObjectNode, type ProjectDoc, type ProjectNode, type TargetApi } from '@failfish-studio/core';

export interface WorldTransform {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

const DEG2RAD = Math.PI / 180;

/** 复合两级变换：world = parent ∘ child（child 的局部坐标相对 parent）。 */
function composePair(parent: WorldTransform, child: WorldTransform): WorldTransform {
  const rad = parent.rotation * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: parent.x + child.x * parent.scaleX * cos - child.y * parent.scaleY * sin,
    y: parent.y + child.y * parent.scaleY * cos + child.x * parent.scaleX * sin,
    rotation: parent.rotation + child.rotation,
    scaleX: parent.scaleX * child.scaleX,
    scaleY: parent.scaleY * child.scaleY,
  };
}

/** 单个对象在父链中的局部变换：override > 运行时 target > 节点静态值。 */
function localTransform(
  doc: ProjectDoc,
  node: ObjectNode,
  targets: readonly TargetApi[],
  override?: WorldTransform,
): WorldTransform {
  if (override !== undefined) return { ...override };
  const t = targets.find((x) => x.id === node.id && !x.isClone);
  if (t !== undefined) {
    return { x: t.x, y: t.y, rotation: t.rotation, scaleX: t.scaleX, scaleY: t.scaleY };
  }
  const fallback: ProjectNode | undefined = doc.nodes[node.id];
  if (fallback !== undefined && isObjectNode(fallback)) {
    return { ...fallback.transform };
  }
  return { ...node.transform };
}

/**
 * 计算对象节点的世界变换：沿父链（只含 object 节点）自外向内复合。
 * 旋转单位为度（逆时针为正）；缩放沿父链连乘；平移按父级旋转/缩放后叠加。
 */
export function composeWorldTransform(
  doc: ProjectDoc,
  node: ObjectNode,
  targets: readonly TargetApi[],
  overrideLeaf?: WorldTransform,
): WorldTransform {
  // 自内向外收集 object 父链
  const chain: WorldTransform[] = [];
  const guard = new Set<string>();
  let currentId: string | null = node.id;
  while (currentId !== null && !guard.has(currentId)) {
    guard.add(currentId);
    const current: ProjectNode | undefined = doc.nodes[currentId];
    if (current === undefined || !isObjectNode(current)) break;
    chain.push(localTransform(doc, current, targets, current.id === node.id ? overrideLeaf : undefined));
    currentId = current.parentId;
  }
  // 自外向内复合（identity 起步）
  let world: WorldTransform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
  for (let i = chain.length - 1; i >= 0; i--) {
    world = composePair(world, chain[i]);
  }
  return world;
}

/**
 * 父节点 id → 直接子节点列表（按 parentId 建索引）。
 * 层级以 parentId 为准（与 core 的 sceneOf 一致）：容器节点的 order 与 parentId 由 mutations
 * 保持同步，而 object 直接挂 object 的父子关系只存在于 parentId（addNode 不创建这种结构，
 * 但模型允许，例如运行时挂接）。调用方自行做环检测。
 */
export function childNodesByParent(doc: ProjectDoc): Map<string, ProjectNode[]> {
  const index = new Map<string, ProjectNode[]>();
  for (const node of Object.values(doc.nodes)) {
    const pid = node.parentId;
    if (pid === null) continue;
    const list = index.get(pid);
    if (list !== undefined) list.push(node);
    else index.set(pid, [node]);
  }
  return index;
}
