/**
 * 姿态计算：poseAt 逐骨采样 + 层级复合得到世界变换；blendPose 逐字段 lerp 混合。
 *
 * 变换约定：
 * - 骨骼局部变换 L = T(x, y) · R(rotation°) · S(scaleX, scaleY)（rotation 单位度）
 * - 世界变换 = 父骨骼世界变换 ∘ L（父骨先算，拓扑序遍历）
 * - 骨架中多根骨骼的父级为 null 时，第一根 null 父骨骼作为「根骨」驱动对象级变换
 */
import type { AnimationClip, SkeletonData, SkeletonPartOffset } from './model';
import { sampleTrack } from './easing';

/** 单骨骼姿态（局部 = 静态骨架默认 + 关键帧偏移；世界 = 层级复合） */
export interface BonePose {
  boneId: string;
  boneName: string;
  /** 局部（相对父骨） */
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** 世界（层级复合） */
  worldX: number;
  worldY: number;
  worldRotation: number;
  worldScaleX: number;
  worldScaleY: number;
}

const DEG2RAD = Math.PI / 180;

/** 骨骼拓扑序（父先于子；环 / 断链骨骼按原顺序追加，validateSkeleton 负责拦截） */
function topoBones(skeleton: SkeletonData): SkeletonData['bones'] {
  const byId = new Map(skeleton.bones.map((b) => [b.id, b]));
  const out: SkeletonData['bones'] = [];
  const done = new Set<string>();
  const visiting = new Set<string>();
  const visit = (boneId: string): void => {
    if (done.has(boneId) || visiting.has(boneId)) return;
    visiting.add(boneId);
    const bone = byId.get(boneId);
    if (bone !== undefined && bone.parentId !== null) visit(bone.parentId);
    visiting.delete(boneId);
    if (bone !== undefined && !done.has(boneId)) {
      done.add(boneId);
      out.push(bone);
    }
  };
  for (const bone of skeleton.bones) visit(bone.id);
  // 拓扑序未覆盖到的骨骼（父链断裂等）按原顺序兜底
  for (const bone of skeleton.bones) {
    if (!done.has(bone.id)) out.push(bone);
  }
  return out;
}

/**
 * 采样片段在 tMs 的姿态（t 超界按 [0, duration] 夹取；循环由调用方处理）。
 * 每根骨骼一条结果，无轨道的骨骼取静态默认姿态。
 */
export function poseAt(skeleton: SkeletonData, clip: AnimationClip, tMs: number): BonePose[] {
  const duration = Math.max(1, clip.durationMs);
  const t = Math.min(Math.max(tMs, 0), duration);
  const tracks = new Map(clip.tracks.map((tr) => [tr.boneId, tr]));
  const poses = new Map<string, BonePose>();
  for (const bone of topoBones(skeleton)) {
    const track = tracks.get(bone.id);
    const offset = track === undefined ? sampleTrack([], t) : sampleTrack(track.keys, t);
    const local: BonePose = {
      boneId: bone.id,
      boneName: bone.name,
      x: bone.x + offset.x,
      y: bone.y + offset.y,
      rotation: bone.rotation + offset.rotation,
      scaleX: offset.scaleX,
      scaleY: offset.scaleY,
      worldX: 0,
      worldY: 0,
      worldRotation: 0,
      worldScaleX: 0,
      worldScaleY: 0,
    };
    const parent = bone.parentId !== null ? poses.get(bone.parentId) : undefined;
    if (parent === undefined) {
      local.worldX = local.x;
      local.worldY = local.y;
      local.worldRotation = local.rotation;
      local.worldScaleX = local.scaleX;
      local.worldScaleY = local.scaleY;
    } else {
      const rad = parent.worldRotation * DEG2RAD;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      local.worldRotation = parent.worldRotation + local.rotation;
      local.worldScaleX = parent.worldScaleX * local.scaleX;
      local.worldScaleY = parent.worldScaleY * local.scaleY;
      local.worldX = parent.worldX + (cos * local.x * parent.worldScaleX - sin * local.y * parent.worldScaleY);
      local.worldY = parent.worldY + (sin * local.x * parent.worldScaleX + cos * local.y * parent.worldScaleY);
    }
    poses.set(bone.id, local);
  }
  return [...poses.values()];
}

const lerp = (a: number, b: number, w: number): number => a + (b - a) * w;

/**
 * 混合两个姿态：w = b 的权重（0 → a，1 → b），逐字段 lerp。
 * 骨骼按 boneId 对齐；只在其中一方出现的骨骼原样通过。
 */
export function blendPose(a: readonly BonePose[], b: readonly BonePose[], w: number): BonePose[] {
  const byId = new Map(b.map((p) => [p.boneId, p]));
  return a.map((pa): BonePose => {
    const pb = byId.get(pa.boneId);
    if (pb === undefined) return { ...pa };
    return {
      boneId: pa.boneId,
      boneName: pa.boneName,
      x: lerp(pa.x, pb.x, w),
      y: lerp(pa.y, pb.y, w),
      rotation: lerp(pa.rotation, pb.rotation, w),
      scaleX: lerp(pa.scaleX, pb.scaleX, w),
      scaleY: lerp(pa.scaleY, pb.scaleY, w),
      worldX: lerp(pa.worldX, pb.worldX, w),
      worldY: lerp(pa.worldY, pb.worldY, w),
      worldRotation: lerp(pa.worldRotation, pb.worldRotation, w),
      worldScaleX: lerp(pa.worldScaleX, pb.worldScaleX, w),
      worldScaleY: lerp(pa.worldScaleY, pb.worldScaleY, w),
    };
  });
}

/** 找根骨（第一根 parentId 为 null 的骨骼；无则首骨）——驱动对象级变换用 */
export function rootPoseOf(poses: readonly BonePose[]): BonePose | undefined {
  return poses[0];
}

// ---------- 静态默认位姿（v2 蒙皮：静止也要能显示部件） ----------

/** 静态默认位姿：骨架默认变换的层级复合（无片段偏移）。 */
export function defaultPoseOf(skeleton: SkeletonData): BonePose[] {
  // 空轨道片段 = 零偏移采样，等价于纯默认骨架复合
  return poseAt(skeleton, { id: '', name: '', durationMs: 1, loop: false, tracks: [] }, 0);
}

/** boneId → BonePose 的默认位姿表（part provider 的静止回退）。 */
export function defaultPoseMapOf(skeleton: SkeletonData): Map<string, BonePose> {
  return new Map(defaultPoseOf(skeleton).map((p) => [p.boneId, p]));
}

// ---------- 部件世界变换（v2 蒙皮） ----------

/** 部件世界变换：与 RenderNodePart 的变换字段同形（世界坐标） */
export interface PartWorldTransform {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

/**
 * 部件世界变换 = 骨骼世界位姿 ∘ 部件局部偏移：
 * 平移按骨骼世界旋转/缩放变换后叠加、旋转相加、缩放连乘（与骨骼层级复合同款公式）。
 */
export function partWorldTransform(pose: BonePose, offset: SkeletonPartOffset): PartWorldTransform {
  const rad = pose.worldRotation * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: pose.worldX + cos * offset.x * pose.worldScaleX - sin * offset.y * pose.worldScaleY,
    y: pose.worldY + sin * offset.x * pose.worldScaleX + cos * offset.y * pose.worldScaleY,
    rotation: pose.worldRotation + offset.rotation,
    scaleX: pose.worldScaleX * offset.scaleX,
    scaleY: pose.worldScaleY * offset.scaleY,
  };
}
