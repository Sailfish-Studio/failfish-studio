/**
 * 工程文档结构校验：id 唯一性、父子引用与环、脚本块引用（存在性 + 无环）、
 * activeCameras 指向 camera 节点、摄像机边界交叉（可选字段，缺省容忍）、
 * assets/shaders/materials 交叉引用、云变量名 ☁ 前缀、formatVersion、变量/列表名非空。
 * 返回稳定 code 的问题列表（不抛出）。
 */
import { isCameraNode, isSceneNode, type Block, type ProjectDoc, type Script } from './model';

export interface ValidationIssue {
  /** 稳定错误码，如 'node.cycle'（调用方可按 code 归类处理） */
  readonly code: string;
  /** 可读路径，如 'nodes.<id>.parentId'、'variables[2].name' */
  readonly path: string;
  readonly message: string;
}

export function validateProject(doc: ProjectDoc): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (code: string, path: string, message: string): void => {
    issues.push({ code, path, message });
  };

  // ---------- formatVersion ----------
  if (doc.formatVersion !== 1) {
    push('format.version', '$', `formatVersion 必须为 1（当前为 ${String(doc.formatVersion)}）`);
  }

  // ---------- 变量 / 列表 / 广播 ----------
  const variableIds = new Set<string>();
  doc.variables.forEach((v, i) => {
    if (variableIds.has(v.id)) push('variable.duplicate', `variables[${i}]`, `变量 id 重复: ${v.id}`);
    variableIds.add(v.id);
    if (v.name.trim() === '') push('variable.name-empty', `variables[${i}].name`, '变量名不能为空');
    if (v.cloud && !v.name.startsWith('☁')) {
      push('variable.cloud-prefix', `variables[${i}].name`, `云变量名必须以 ☁ 开头: ${v.name}`);
    }
  });
  const listIds = new Set<string>();
  doc.lists.forEach((l, i) => {
    if (listIds.has(l.id)) push('list.duplicate', `lists[${i}]`, `列表 id 重复: ${l.id}`);
    listIds.add(l.id);
    if (l.name.trim() === '') push('list.name-empty', `lists[${i}].name`, '列表名不能为空');
  });
  const broadcastIds = new Set<string>();
  doc.broadcasts.forEach((b, i) => {
    if (broadcastIds.has(b.id)) push('broadcast.duplicate', `broadcasts[${i}]`, `广播 id 重复: ${b.id}`);
    broadcastIds.add(b.id);
    if (b.name.trim() === '') push('broadcast.name-empty', `broadcasts[${i}].name`, '广播名不能为空');
  });

  // ---------- 节点：父子引用与环 / 容器顺序表 ----------
  const nodes = doc.nodes;
  for (const [id, node] of Object.entries(nodes)) {
    if (node.parentId !== null && nodes[node.parentId] === undefined) {
      push('node.parent-missing', `nodes.${id}.parentId`, `父节点不存在: ${node.parentId}`);
    }
    // 父链成环检测
    const seen = new Set<string>([id]);
    let cursor = node.parentId;
    while (cursor !== null) {
      if (seen.has(cursor)) {
        push('node.cycle', `nodes.${id}.parentId`, `节点父链成环: ${id}`);
        break;
      }
      seen.add(cursor);
      const current = nodes[cursor];
      if (current === undefined) break;
      cursor = current.parentId;
    }
    if ('order' in node && Array.isArray(node.order)) {
      const seenOrder = new Set<string>();
      for (const [i, childId] of node.order.entries()) {
        if (nodes[childId] === undefined) {
          push('node.order-missing', `nodes.${id}.order[${i}]`, `顺序表引用了不存在的节点: ${childId}`);
        }
        if (seenOrder.has(childId)) {
          push('node.order-duplicate', `nodes.${id}.order[${i}]`, `顺序表重复引用节点: ${childId}`);
        }
        seenOrder.add(childId);
      }
    }
  }
  // 引用计数：每个节点应恰好被一个容器（rootScenes 或父节点 order）引用
  const refCount = new Map<string, number>();
  const bump = (id: string): void => {
    refCount.set(id, (refCount.get(id) ?? 0) + 1);
  };
  doc.rootScenes.forEach((id, i) => {
    if (nodes[id] === undefined) {
      push('scene.missing', `rootScenes[${i}]`, `根场景不存在: ${id}`);
      return;
    }
    bump(id);
  });
  for (const node of Object.values(nodes)) {
    if ('order' in node && Array.isArray(node.order)) {
      for (const childId of node.order) if (nodes[childId] !== undefined) bump(childId);
    }
  }
  for (const id of Object.keys(nodes)) {
    const count = refCount.get(id) ?? 0;
    if (count === 0) push('node.orphan', `nodes.${id}`, `节点不可达（未被任何容器引用）: ${id}`);
    else if (count > 1) push('node.duplicate-ref', `nodes.${id}`, `节点被引用 ${count} 次（应恰为 1 次）`);
  }
  // 入口场景
  if (doc.entrySceneId !== null) {
    const entry = nodes[doc.entrySceneId];
    if (entry === undefined) {
      push('scene.entry-invalid', 'entrySceneId', `入口场景不存在: ${doc.entrySceneId}`);
    } else if (!isSceneNode(entry)) {
      push('scene.entry-invalid', 'entrySceneId', `入口场景必须是 scene 类型节点: ${doc.entrySceneId}`);
    }
  }

  // ---------- activeCameras ----------
  for (const [sceneId, cameraId] of Object.entries(doc.activeCameras)) {
    const scene = nodes[sceneId];
    if (scene === undefined || !isSceneNode(scene)) {
      push('camera.scene-missing', `activeCameras.${sceneId}`, `激活摄像机所属场景不存在: ${sceneId}`);
    }
    const camera = nodes[cameraId];
    if (camera === undefined) {
      push('camera.missing', `activeCameras.${sceneId}`, `摄像机节点不存在: ${cameraId}`);
    } else if (!isCameraNode(camera)) {
      push('camera.not-camera', `activeCameras.${sceneId}`, `activeCameras 必须指向 camera 节点: ${cameraId}`);
    }
  }
  // 摄像机跟随目标
  for (const node of Object.values(nodes)) {
    if (isCameraNode(node) && node.props.followTarget !== null && nodes[node.props.followTarget] === undefined) {
      push(
        'camera.follow-missing',
        `nodes.${node.id}.props.followTarget`,
        `摄像机跟随目标不存在: ${node.props.followTarget}`,
      );
    }
  }
  // 摄像机边界：可选字段（null / undefined / 单边缺省都合法），仅两侧都给出时校验交叉
  for (const node of Object.values(nodes)) {
    if (!isCameraNode(node)) continue;
    const bounds = node.props.bounds;
    if (bounds === null || bounds === undefined) continue;
    if (bounds.minX !== undefined && bounds.maxX !== undefined && bounds.minX > bounds.maxX) {
      push(
        'camera.bounds-invalid',
        `nodes.${node.id}.props.bounds`,
        `摄像机边界交叉：minX（${bounds.minX}）不能大于 maxX（${bounds.maxX}）`,
      );
    }
    if (bounds.minY !== undefined && bounds.maxY !== undefined && bounds.minY > bounds.maxY) {
      push(
        'camera.bounds-invalid',
        `nodes.${node.id}.props.bounds`,
        `摄像机边界交叉：minY（${bounds.minY}）不能大于 maxY（${bounds.maxY}）`,
      );
    }
  }

  // ---------- 脚本块引用（存在 + 无环） ----------
  for (const node of Object.values(nodes)) {
    if (!Array.isArray(node.scripts)) {
      push('node.scripts-invalid', `nodes.${node.id}.scripts`, 'scripts 必须是数组');
      continue;
    }
    node.scripts.forEach((script, i) => {
      validateScript(script, `nodes.${node.id}.scripts[${i}]`, push);
    });
  }

  // ---------- 资源交叉引用 ----------
  const assetExists = (id: string): boolean => doc.assets[id] !== undefined;
  for (const material of Object.values(doc.materials)) {
    if (material.shaderId !== null && doc.shaders[material.shaderId] === undefined) {
      push('material.shader-missing', `materials.${material.id}.shaderId`, `材质引用了不存在的着色器: ${material.shaderId}`);
    }
    for (const [slot, assetId] of Object.entries(material.textures)) {
      if (!assetExists(assetId)) {
        push('material.texture-missing', `materials.${material.id}.textures.${slot}`, `材质纹理槽引用了不存在的资产: ${assetId}`);
      }
    }
  }
  for (const scene of Object.values(nodes)) {
    if (isSceneNode(scene) && scene.background.kind === 'asset') {
      const assetId = scene.background.assetId;
      if (assetId === undefined || !assetExists(assetId)) {
        push('background.asset-missing', `nodes.${scene.id}.background.assetId`, '场景背景引用了不存在或缺失的资产');
      }
    }
  }
  for (const node of Object.values(nodes)) {
    if ('costumes' in node && Array.isArray(node.costumes)) {
      node.costumes.forEach((costume, i) => {
        if (costume.assetId !== undefined && !assetExists(costume.assetId)) {
          push('costume.asset-missing', `nodes.${node.id}.costumes[${i}].assetId`, `造型引用了不存在的资产: ${costume.assetId}`);
        }
      });
    }
  }
  doc.exportPresets.forEach((preset, i) => {
    if (preset.iconAssetId !== undefined && !assetExists(preset.iconAssetId)) {
      push('preset.icon-missing', `exportPresets[${i}].iconAssetId`, `导出预设引用了不存在的图标资产: ${preset.iconAssetId}`);
    }
  });

  return issues;
}

/** 单脚本校验：top/next/branches/inputs 引用存在且无环 */
function validateScript(
  script: Script,
  path: string,
  push: (code: string, path: string, message: string) => void,
): void {
  const blocks = script.blocks;
  if (script.top !== null && blocks[script.top] === undefined) {
    push('script.top-missing', `${path}.top`, `脚本顶块不存在: ${script.top}`);
  }
  // 引用存在性
  const checkRef = (refId: string | null, refPath: string, kind: string): void => {
    if (refId !== null && blocks[refId] === undefined) {
      push('script.block-missing', refPath, `${kind}引用了不存在的积木: ${refId}`);
    }
  };
  for (const [id, block] of Object.entries(blocks)) {
    checkRef(block.next, `${path}.blocks.${id}.next`, 'next');
    block.branches.forEach((br, i) => checkRef(br, `${path}.blocks.${id}.branches[${i}]`, `子栈 ${i}`));
    for (const [name, inputId] of Object.entries(block.inputs)) {
      checkRef(inputId, `${path}.blocks.${id}.inputs.${name}`, `输入槽 ${name}`);
    }
    if (block.mutation !== undefined) {
      validateMutation(block, `${path}.blocks.${id}`, push);
    }
  }
  // 从 top 出发做三色标记环检测（next/branches/inputs 视为边）
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  const visit = (blockId: string): void => {
    const c = color.get(blockId);
    if (c === GRAY) {
      push('script.block-cycle', path, `积木引用链出现环（涉及 ${blockId}）`);
      return;
    }
    if (c === BLACK || blocks[blockId] === undefined) return;
    color.set(blockId, GRAY);
    const block: Block = blocks[blockId];
    if (block.next !== null) visit(block.next);
    for (const br of block.branches) if (br !== null) visit(br);
    for (const inp of Object.values(block.inputs)) if (inp !== null) visit(inp);
    color.set(blockId, BLACK);
  };
  if (script.top !== null) visit(script.top);
}

function validateMutation(
  block: Block,
  path: string,
  push: (code: string, path: string, message: string) => void,
): void {
  const mutation = block.mutation;
  if (mutation === undefined) return;
  if (mutation.proccode.trim() === '') {
    push('mutation.proccode-empty', `${path}.mutation.proccode`, '过程名（proccode）不能为空');
  }
  if (mutation.argIds.length !== mutation.argNames.length) {
    push(
      'mutation.args-mismatch',
      `${path}.mutation`,
      `过程参数名与参数 id 数量不一致（${mutation.argNames.length} vs ${mutation.argIds.length}）`,
    );
  }
}
