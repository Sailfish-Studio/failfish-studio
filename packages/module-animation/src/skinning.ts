/**
 * 蒙皮渲染桥（v2）：把骨骼位姿 + 部件数据换算成 engine 的 RenderNodePart[]。
 *
 * 接线方式（宿主无需改动）：
 * - register() 时经 engine 根入口 setPartProvider(createPartProvider()) 注册
 *   provider（SceneRuntime.buildFrame 的对象节点处回调，异常由 engine 隔离）；
 *   dispose() 时 clearPartProvider()。
 * - 实时位姿来源：宿主创建 AnimationService 时构造函数自动登记为模块级
 *   蒙皮位姿源（getSkinningService）；宿主未创建服务 / 服务未播时回退静态
 *   默认位姿——静止也要能显示部件。
 *
 * 计算为纯函数（computeNodeParts，测试直测）：
 * 1. doc.animations 中找 bindings 含该节点的骨架（无绑定 → null 走默认渲染）；
 * 2. 位姿表：服务实时位姿（须覆盖当前文档版骨架骨集——服务载入旧骨架时回退
 *    默认）→ 否则静态默认位姿；
 * 3. 每个部件：世界变换 = 骨骼世界位姿 ∘ 部件 offset；造型取对象造型表第
 *    costumeIndex 个（按对象实际造型数夹取），shape 直接引用、bitmap 经
 *    engine 传入的位图解析器（未就绪 → width/height 占位框）；
 *    部件 alpha（可选）透传给 RenderNodePart（有效 alpha = 对象 alpha × 部件 alpha）。
 */
import type { ObjectNode, ProjectDoc, TargetApi } from '@failfish-studio/core';
import type { PartBitmapResolver, PartProvider, RenderNodePart } from '@failfish-studio/engine';
import type { AnimationService } from './runtime';
import { asSkeletonData, isSkeletonFormat, type SkeletonData } from './model';
import { defaultPoseMapOf, partWorldTransform, type BonePose } from './pose';

// ---------- 蒙皮位姿服务 holder ----------

let skinningService: AnimationService | null = null;

/**
 * 登记蒙皮位姿源（AnimationService 构造/释放时自动调用）。
 * 宿主可能先后创建多个服务实例，最后创建者生效（编辑器同一时刻仅一个运行时服务）。
 */
export function setSkinningService(svc: AnimationService | null): void {
  skinningService = svc;
}

/** 当前蒙皮位姿源（宿主未创建 AnimationService 时为 null，provider 回退静态默认位姿） */
export function getSkinningService(): AnimationService | null {
  return skinningService;
}

// ---------- 绑定查找 ----------

/** doc 中第一个 bindings 含 nodeId 的骨骼动画数据（v2；无绑定为 null） */
export function boundSkeletonOf(doc: ProjectDoc, nodeId: string): SkeletonData | null {
  for (const asset of Object.values(doc.animations)) {
    if (!isSkeletonFormat(asset.format)) continue;
    const data = asSkeletonData(asset.data);
    if (data === null) continue;
    if ((data.bindings ?? []).some((b) => b.nodeId === nodeId)) return data;
  }
  return null;
}

// ---------- 部件计算（纯函数） ----------

/**
 * 计算对象节点的蒙皮部件（世界坐标）：
 * 未绑定骨架 / 骨架无部件 / 对象无可用造型 → null（调用方走默认渲染路径）。
 * 部件绑定骨骼缺失（数据不一致）时跳过该部件；全部跳过返回 null。
 */
export function computeNodeParts(
  doc: ProjectDoc,
  node: ObjectNode,
  target: TargetApi | null,
  bitmaps: PartBitmapResolver,
  service: AnimationService | null,
): RenderNodePart[] | null {
  const skeleton = boundSkeletonOf(doc, node.id);
  if (skeleton === null || skeleton.parts === undefined || skeleton.parts.length === 0) return null;
  if (node.costumes.length === 0) return null; // 部件全部引用对象造型表
  // 位姿表：服务实时位姿须覆盖当前（文档版）骨架骨集 —— 服务载入旧骨架时回退默认
  let poses = service !== null ? service.skinningPoseOf(target, node.id) : null;
  if (poses !== null && !posesCoverSkeleton(poses, skeleton)) poses = null;
  const poseMap = poses ?? defaultPoseMapOf(skeleton);

  const parts: RenderNodePart[] = [];
  for (const part of skeleton.parts) {
    const pose = poseMap.get(part.boneId);
    if (pose === undefined) continue;
    const index = Math.min(Math.max(part.costumeIndex, 0), node.costumes.length - 1);
    const costume = node.costumes[index];
    if (costume === undefined) continue;
    const out: RenderNodePart = { ...partWorldTransform(pose, part.offset) };
    // 部件透明度透传（缺省 1；渲染时有效 alpha = 对象 alpha × 部件 alpha）
    if (part.alpha !== undefined) out.alpha = part.alpha;
    if (costume.assetId !== undefined) {
      const bitmap = bitmaps.get(costume.assetId);
      if (bitmap !== null) out.bitmap = bitmap;
      else {
        // 位图未就绪：先以占位框显示（下一帧就绪后自动替换）
        out.width = costume.width;
        out.height = costume.height;
      }
    } else if (costume.shape !== undefined) {
      out.shape = costume.shape;
      out.width = costume.width;
      out.height = costume.height;
    } else {
      out.width = costume.width;
      out.height = costume.height;
    }
    parts.push(out);
  }
  return parts.length > 0 ? parts : null;
}

/** 位姿表是否恰好覆盖骨架骨集（多余/缺失都视为骨架版本不一致） */
function posesCoverSkeleton(poses: ReadonlyMap<string, BonePose>, skeleton: SkeletonData): boolean {
  if (poses.size !== skeleton.bones.length) return false;
  for (const bone of skeleton.bones) {
    if (!poses.has(bone.id)) return false;
  }
  return true;
}

// ---------- provider 装配 ----------

/**
 * 创建 engine 部件 provider（register 时 setPartProvider 挂接）。
 * 位姿源 = 当前登记的 AnimationService（无则静态默认位姿）；异常由 SceneRuntime 隔离。
 */
export function createPartProvider(): PartProvider {
  return (doc, node, target, bitmaps) => computeNodeParts(doc, node, target, bitmaps, skinningService);
}
