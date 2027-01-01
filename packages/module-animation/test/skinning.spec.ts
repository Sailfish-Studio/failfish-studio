/**
 * v2 蒙皮多部件渲染规格（packages/module-animation/test/ 追加；engine 侧断言因
 * engine/test 不在本任务所有权内，按分层规则 module → engine 放在本包测试）：
 *
 * - validateSkeleton：parts/bindings 各错误分支 + /1 兼容（无 parts/bindings 字段不报错）
 * - partWorldTransform：骨骼世界位姿 ∘ 部件偏移的数值断言（平移 / 旋转 / 缩放复合）
 * - defaultPoseOf / defaultPoseMapOf：静态骨架复合（静止显示部件的位姿源）
 * - computeNodeParts（provider 纯函数）：未绑 null、默认位姿世界变换、costumeIndex
 *   夹取、shape/bitmap/占位三态、服务实时位姿、位姿骨集不匹配回退
 * - AnimationService.partPoseOf / skinningPoseOf：未绑 null、未播默认、播放实时、
 *   停止保持末帧、克隆各自位姿、loadDoc /1 兼容
 * - engine 侧覆盖（覆盖方式说明，见各 describe）：
 *   · drawNodePartsTo：绘制路径抽出的纯函数，mock ctx 记录调用序列（部件顺序、
 *     逐部件变换、alpha 相乘、位图部件、对象本体造型未画、占位框）
 *   · partHitAt / nodeHitAt / InputTracker.hitTest：部件拾取命中数学（变换后矩形、
 *     旋转/缩放、alpha ≤ 0 部件不参与、蒙皮节点不按对象外框命中）
 *   · SceneRuntime buildFrame 集成（rAF 桩 + 假画布，ctx 为 null 走不到实际绘制，
 *     断言 parts 数组被传入 RenderNode）：register 后 parts 注入、provider 签名
 *     四参、dispose 后回退、provider 抛错隔离（console.error 一次）
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { RegistryHub, createEmptyProjectDoc } from '@failfish-studio/core';
import type { AnimationAsset, ObjectNode, ProjectDoc, TargetApi, Value } from '@failfish-studio/core';
import {
  clearPartProvider,
  drawNodePartsTo,
  InputTracker,
  nodeHitAt,
  partHitAt,
  SceneRuntime,
  setPartProvider,
  type Context2D,
  type PartBitmapResolver,
  type RenderNode,
  type RenderNodePart,
  type VMLike,
} from '@failfish-studio/engine';
import {
  AnimationService,
  boundSkeletonOf,
  computeNodeParts,
  defaultPoseMapOf,
  defaultPoseOf,
  dispose,
  partWorldTransform,
  register,
  setSkinningService,
  validateSkeleton,
} from '../src';
import type { BonePose, SkeletonBone, SkeletonData } from '../src';

// ---------- 替身与工厂 ----------

const bone = (
  id: string,
  parentId: string | null,
  x = 0,
  y = 0,
  rotation = 0,
  length = 40,
): SkeletonBone => ({ id, name: id, parentId, x, y, rotation, length });

const offset = (x = 0, y = 0, rotation = 0, scaleX = 1, scaleY = 1) => ({ x, y, rotation, scaleX, scaleY });

function makeSkeletonV2(): SkeletonData {
  return {
    bones: [bone('root', null), bone('arm', 'root', 10, 20, 45)],
    clips: [],
    states: [],
    initialStateId: null,
    parts: [
      { id: 'p-root', name: '躯干', costumeIndex: 0, boneId: 'root', offset: offset() },
      { id: 'p-arm', name: '手臂', costumeIndex: 1, boneId: 'arm', offset: offset(10, 5) },
    ],
    bindings: [{ nodeId: 'obj1' }],
  };
}

function objectNode(id: string, parentId: string): ObjectNode {
  return {
    id,
    type: 'object',
    name: id,
    parentId,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    costumes: [
      { id: 'c0', name: '躯干', shape: { kind: 'rect', fill: '#123456' }, width: 30, height: 40 },
      { id: 'c1', name: '手臂', shape: { kind: 'ellipse', fill: '#654321' }, width: 20, height: 20 },
    ],
    costumeIndex: 0,
    zIndex: 0,
    draggable: false,
    say: null,
    scripts: [],
    visible: true,
    locked: false,
  };
}

function makeDoc(skeleton: SkeletonData, format = 'ff.skeleton-2d/2'): ProjectDoc {
  const doc = createEmptyProjectDoc('blank', '蒙皮测试');
  const sceneId = doc.rootScenes[0]!;
  doc.nodes['obj1'] = objectNode('obj1', sceneId);
  const asset: AnimationAsset = { id: 'anim1', name: '骨架', format, data: skeleton };
  doc.animations['anim1'] = asset;
  return doc;
}

/** 任意 nodeId 的最小 TargetApi 替身 */
function targetOf(id: string, nodeId: string): TargetApi {
  return {
    id,
    name: id,
    isClone: false,
    cloneOf: null,
    exists: true,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    visible: true,
    zIndex: 0,
    parent: null,
    costumeIndex: 0,
    size: 100,
    say: null,
    effects: {},
    getVar: (): Value | undefined => undefined,
    setVar: (): void => {},
    getList: (): readonly Value[] | undefined => undefined,
    setList: (): void => {},
    nodeId,
  };
}

const bitmapsStub: PartBitmapResolver = { get: () => null };

/** 手工 BonePose（partWorldTransform 数值断言用） */
const pose = (x: number, y: number, rotation: number, scaleX = 1, scaleY = 1): BonePose => ({
  boneId: 'b',
  boneName: 'b',
  x,
  y,
  rotation,
  scaleX,
  scaleY,
  worldX: x,
  worldY: y,
  worldRotation: rotation,
  worldScaleX: scaleX,
  worldScaleY: scaleY,
});

// ---------- validateSkeleton：v2 扩展 ----------

describe('validateSkeleton（parts/bindings）', () => {
  it('合法 v2 数据（parts/bindings）零错误', () => {
    expect(validateSkeleton(makeSkeletonV2())).toEqual([]);
  });

  it('/1 兼容：无 parts/bindings 字段不报错', () => {
    const v1 = makeSkeletonV2();
    delete v1.parts;
    delete v1.bindings;
    expect(validateSkeleton(v1)).toEqual([]);
  });

  it('parts 非数组 / 条目非对象', () => {
    const bad = { ...makeSkeletonV2(), parts: 'x' } as unknown;
    expect(validateSkeleton(bad).some((e) => e.includes('parts 必须是数组'))).toBe(true);
    const badEntry = { ...makeSkeletonV2(), parts: ['x'] } as unknown;
    expect(validateSkeleton(badEntry).some((e) => e.includes('parts[0] 必须是对象'))).toBe(true);
  });

  it('部件 boneId 引用不存在的骨骼', () => {
    const data = makeSkeletonV2();
    data.parts![1]!.boneId = 'nope';
    expect(validateSkeleton(data).some((e) => e.includes('引用了不存在的骨骼'))).toBe(true);
  });

  it('部件 costumeIndex 非负整数（负数 / 小数 / 非数字都报错）', () => {
    for (const v of [-1, 1.5, '0']) {
      const data = makeSkeletonV2();
      (data.parts![0] as { costumeIndex: unknown }).costumeIndex = v;
      expect(validateSkeleton(data).some((e) => e.includes('costumeIndex 必须是非负整数'))).toBe(true);
    }
  });

  it('部件 offset 必须是对象且五字段有限数值', () => {
    const noOffset = makeSkeletonV2();
    (noOffset.parts![0] as { offset: unknown }).offset = null;
    expect(validateSkeleton(noOffset).some((e) => e.includes('offset 必须是对象'))).toBe(true);
    const nan = makeSkeletonV2();
    nan.parts![0]!.offset.rotation = Number.NaN;
    expect(validateSkeleton(nan).some((e) => e.includes('offset.rotation 必须是有限数字'))).toBe(true);
  });

  it('部件 id 重复 / 名称为空', () => {
    const dup = makeSkeletonV2();
    dup.parts![1]!.id = dup.parts![0]!.id;
    expect(validateSkeleton(dup).some((e) => e.includes('部件 id 重复'))).toBe(true);
    const empty = makeSkeletonV2();
    empty.parts![0]!.name = ' ';
    expect(validateSkeleton(empty).some((e) => e.includes('name 必须是非空字符串'))).toBe(true);
  });

  it('部件 alpha（可选）：0..1 数字或缺省通过；越界 / 非数字报错', () => {
    const ok = makeSkeletonV2();
    ok.parts![0]!.alpha = 0;
    ok.parts![1]!.alpha = 1;
    expect(validateSkeleton(ok)).toEqual([]); // 未设置 alpha 的部件也不报错（缺省即合法）
    for (const v of [-0.1, 1.5, '0.5']) {
      const bad = makeSkeletonV2();
      (bad.parts![0] as { alpha: unknown }).alpha = v;
      expect(validateSkeleton(bad).some((e) => e.includes('alpha 必须是 0..1'))).toBe(true);
    }
  });

  it('bindings 非数组 / nodeId 为空', () => {
    const bad = { ...makeSkeletonV2(), bindings: 'x' } as unknown;
    expect(validateSkeleton(bad).some((e) => e.includes('bindings 必须是数组'))).toBe(true);
    const empty = makeSkeletonV2();
    empty.bindings![0]!.nodeId = '';
    expect(validateSkeleton(empty).some((e) => e.includes('nodeId 必须是非空字符串'))).toBe(true);
  });
});

// ---------- partWorldTransform：骨骼位姿 ∘ 部件偏移 ----------

describe('partWorldTransform', () => {
  it('平移复合：骨 (100,0) + 部件偏移 (10,5) → 世界 (110,5)', () => {
    const world = partWorldTransform(pose(100, 0, 0), offset(10, 5));
    expect(world.x).toBeCloseTo(110, 9);
    expect(world.y).toBeCloseTo(5, 9);
    expect(world.rotation).toBe(0);
    expect(world.scaleX).toBe(1);
    expect(world.scaleY).toBe(1);
  });

  it('旋转复合：骨 90° + 部件局部 0° → 世界 90°（位置随旋转变换）', () => {
    const world = partWorldTransform(pose(0, 0, 90), offset(10, 5, 0));
    expect(world.rotation).toBeCloseTo(90, 9);
    expect(world.x).toBeCloseTo(-5, 9); // cos90·10 − sin90·5
    expect(world.y).toBeCloseTo(10, 9); // sin90·10 + cos90·5
  });

  it('缩放复合：骨缩放乘到偏移与部件缩放；旋转相加', () => {
    const world = partWorldTransform(pose(0, 0, 45, 2, 3), offset(10, 5, 30, 2, 1));
    const rad = (45 * Math.PI) / 180;
    expect(world.x).toBeCloseTo(Math.cos(rad) * 20 - Math.sin(rad) * 15, 9);
    expect(world.y).toBeCloseTo(Math.sin(rad) * 20 + Math.cos(rad) * 15, 9);
    expect(world.rotation).toBeCloseTo(75, 9);
    expect(world.scaleX).toBeCloseTo(4, 9);
    expect(world.scaleY).toBeCloseTo(3, 9);
  });
});

// ---------- 静态默认位姿 ----------

describe('defaultPoseOf / defaultPoseMapOf', () => {
  it('骨架默认变换的层级复合（arm 世界 = 根 + 局部）', () => {
    const skel = makeSkeletonV2();
    const poses = defaultPoseOf(skel);
    expect(poses.map((p) => p.boneId).sort()).toEqual(['arm', 'root']);
    const arm = poses.find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(10, 9);
    expect(arm.worldY).toBeCloseTo(20, 9);
    expect(arm.worldRotation).toBeCloseTo(45, 9);
    expect(arm.worldScaleX).toBe(1);
  });

  it('defaultPoseMapOf 按 boneId 建表', () => {
    const map = defaultPoseMapOf(makeSkeletonV2());
    expect(map.size).toBe(2);
    expect(map.get('arm')!.worldY).toBeCloseTo(20, 9);
  });
});

// ---------- computeNodeParts（provider 纯函数） ----------

describe('computeNodeParts', () => {
  it('未绑定对象 → null（走默认渲染）', () => {
    const skel = makeSkeletonV2();
    skel.bindings = [];
    const doc = makeDoc(skel);
    expect(computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, null, bitmapsStub, null)).toBeNull();
  });

  it('骨架无 parts → null', () => {
    const skel = makeSkeletonV2();
    delete skel.parts;
    const doc = makeDoc(skel);
    expect(computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, null, bitmapsStub, null)).toBeNull();
  });

  it('无服务 → 静态默认位姿 → 部件世界变换（shape 造型 + 尺寸）', () => {
    const doc = makeDoc(makeSkeletonV2());
    const parts = computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, null, bitmapsStub, null);
    expect(parts).not.toBeNull();
    expect(parts!.length).toBe(2);
    // p-root：根骨 (0,0,0) ∘ 偏移 (0,0)
    expect(parts![0]).toMatchObject({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 });
    expect(parts![0]!.shape).toMatchObject({ kind: 'rect', fill: '#123456' });
    expect(parts![0]!.width).toBe(30);
    expect(parts![0]!.height).toBe(40);
    // p-arm：arm 默认世界 (10,20,45) ∘ 偏移 (10,5)
    const arm = parts![1]!;
    expect(arm.x).toBeCloseTo(10 + 2.5 * Math.SQRT2, 9);
    expect(arm.y).toBeCloseTo(20 + 7.5 * Math.SQRT2, 9);
    expect(arm.rotation).toBeCloseTo(45, 9);
    expect(arm.shape).toMatchObject({ kind: 'ellipse' });
  });

  it('costumeIndex 超出对象造型表 → 运行时夹取到最后一个', () => {
    const skel = makeSkeletonV2();
    skel.parts![1]!.costumeIndex = 99;
    const doc = makeDoc(skel);
    const parts = computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, null, bitmapsStub, null);
    expect(parts![1]!.shape).toMatchObject({ kind: 'ellipse', fill: '#654321' });
  });

  it('部件 alpha 透传：SkeletonPart.alpha → RenderNodePart.alpha；缺省不带字段', () => {
    const skel = makeSkeletonV2();
    skel.parts![0]!.alpha = 0.5;
    const doc = makeDoc(skel);
    const parts = computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, null, bitmapsStub, null);
    expect(parts![0]!.alpha).toBe(0.5);
    expect(parts![1]!.alpha).toBeUndefined();
  });

  it('部件绑定缺失骨骼（数据不一致）→ 跳过该部件；全缺 → null', () => {
    const skel = makeSkeletonV2();
    skel.parts![1]!.boneId = 'nope';
    const doc = makeDoc(skel);
    const node = doc.nodes['obj1'] as ObjectNode;
    expect(computeNodeParts(doc, node, null, bitmapsStub, null)!.length).toBe(1);
    skel.parts![0]!.boneId = 'nope';
    expect(computeNodeParts(doc, node, null, bitmapsStub, null)).toBeNull();
  });

  it('位图造型：assetId 经解析器取位图；未就绪 → width/height 占位', () => {
    const doc = makeDoc(makeSkeletonV2());
    const node = doc.nodes['obj1'] as ObjectNode;
    node.costumes[0] = { id: 'c0b', name: '躯干图', assetId: 'a1', width: 50, height: 60 };
    const ready: PartBitmapResolver = {
      get: (assetId) => (assetId === 'a1' ? { source: {} as CanvasImageSource, w: 50, h: 60 } : null),
    };
    const parts = computeNodeParts(doc, node, null, ready, null);
    expect(parts![0]!.bitmap).toMatchObject({ w: 50, h: 60 });
    expect(parts![0]!.width).toBeUndefined();
    const notReady = computeNodeParts(doc, node, null, bitmapsStub, null);
    expect(notReady![0]!.bitmap).toBeUndefined();
    expect(notReady![0]!.width).toBe(50);
    expect(notReady![0]!.height).toBe(60);
  });

  it('服务播放中 → 部件反映实时位姿', () => {
    const skel = makeSkeletonV2();
    skel.clips.push({
      id: 'clip-up',
      name: '上摆',
      durationMs: 1000,
      loop: false,
      tracks: [{ boneId: 'arm', keys: [{ t: 0, rotation: 90, easing: 'linear' }] }],
    });
    const doc = makeDoc(skel);
    const svc = new AnimationService();
    svc.loadDoc(doc);
    const target = targetOf('obj1', 'obj1');
    expect(svc.play(target, '上摆')).toBe(true);
    svc.tick(0);
    const parts = computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, target, bitmapsStub, svc);
    // arm 局部旋转 45 + 90 = 135 → 部件世界旋转 135
    expect(parts![1]!.rotation).toBeCloseTo(135, 6);
    svc.dispose();
    setSkinningService(null);
  });

  it('服务位姿骨集与文档骨架不一致（骨架改版）→ 回退默认位姿', () => {
    const skel = makeSkeletonV2();
    const doc = makeDoc(skel);
    const svc = new AnimationService();
    // 服务载入的骨架多一根骨（骨集不匹配 doc 版）
    const stale: SkeletonData = { ...skel, bones: [...skel.bones, bone('extra', 'root')], parts: [], bindings: [] };
    svc.setSkeletons([stale]);
    const parts = computeNodeParts(doc, doc.nodes['obj1'] as ObjectNode, null, bitmapsStub, svc);
    // skinningPoseOf 未找到匹配（stale 未绑定）→ 静态默认位姿
    expect(parts![1]!.rotation).toBeCloseTo(45, 6);
    svc.dispose();
    setSkinningService(null);
  });
});

// ---------- AnimationService：蒙皮位姿源 ----------

describe('AnimationService.partPoseOf / skinningPoseOf', () => {
  function skeletonWithClips(): SkeletonData {
    const skel = makeSkeletonV2();
    skel.clips.push(
      {
        id: 'clip-up',
        name: '上摆',
        durationMs: 1000,
        loop: false,
        tracks: [{ boneId: 'arm', keys: [{ t: 0, rotation: 90, easing: 'linear' }] }],
      },
      {
        id: 'clip-down',
        name: '下摆',
        durationMs: 1000,
        loop: false,
        tracks: [{ boneId: 'arm', keys: [{ t: 0, rotation: -90, easing: 'linear' }] }],
      },
    );
    return skel;
  }

  it('未绑定节点 → null；绑定未播放 → 静态默认位姿', () => {
    const doc = makeDoc(skeletonWithClips());
    const svc = new AnimationService();
    svc.loadDoc(doc);
    expect(svc.partPoseOf('nobody')).toBeNull();
    const idle = svc.partPoseOf('obj1')!;
    expect(idle.size).toBe(2);
    expect(idle.get('arm')!.worldX).toBeCloseTo(10, 9);
    expect(idle.get('arm')!.worldRotation).toBeCloseTo(45, 9);
    svc.dispose();
    setSkinningService(null);
  });

  it('播放中 → 实时位姿；播放过但停止 → 保持末帧（与 v1 对象级行为一致）', () => {
    const doc = makeDoc(skeletonWithClips());
    const svc = new AnimationService();
    svc.loadDoc(doc);
    const target = targetOf('obj1', 'obj1');
    svc.play(target, '上摆');
    svc.tick(0);
    expect(svc.partPoseOf('obj1')!.get('arm')!.worldRotation).toBeCloseTo(135, 6);
    svc.tick(2000); // 非循环片段播完 → 停止但保持末帧
    expect(svc.isPlaying(target)).toBe(false);
    expect(svc.partPoseOf('obj1')!.get('arm')!.worldRotation).toBeCloseTo(135, 6);
    svc.dispose();
    setSkinningService(null);
  });

  it('克隆各自位姿：skinningPoseOf 优先取该 target 的播放器位姿', () => {
    const doc = makeDoc(skeletonWithClips());
    const svc = new AnimationService();
    svc.loadDoc(doc);
    const original = targetOf('obj1', 'obj1');
    const clone = targetOf('clone-1', 'obj1');
    svc.play(original, '上摆');
    svc.play(clone, '下摆');
    svc.tick(0);
    expect(svc.skinningPoseOf(original, 'obj1')!.get('arm')!.worldRotation).toBeCloseTo(135, 6);
    expect(svc.skinningPoseOf(clone, 'obj1')!.get('arm')!.worldRotation).toBeCloseTo(-45, 6);
    // 未播放的克隆 → 节点级位姿（第一个在播播放器）
    const other = targetOf('clone-2', 'obj1');
    expect(svc.skinningPoseOf(other, 'obj1')!.get('arm')!.worldRotation).toBeCloseTo(135, 6);
    svc.dispose();
    setSkinningService(null);
  });

  it('loadDoc 兼容 /1 资产：可播放；无 bindings 时 partPoseOf 为 null', () => {
    const skel = skeletonWithClips();
    delete skel.parts;
    delete skel.bindings;
    const doc = makeDoc(skel, 'ff.skeleton-2d/1');
    const svc = new AnimationService();
    svc.loadDoc(doc);
    const target = targetOf('obj1', 'obj1');
    expect(svc.play(target, '上摆')).toBe(true);
    svc.tick(0);
    expect(svc.isPlaying(target)).toBe(true);
    expect(svc.partPoseOf('obj1')).toBeNull(); // /1 无 bindings
    // doc 侧绑定查找同样不认 /1 无 bindings 的骨架
    expect(boundSkeletonOf(doc, 'obj1')).toBeNull();
    svc.dispose();
    setSkinningService(null);
  });

  it('构造自动登记 / dispose 对称摘除蒙皮位姿源', async () => {
    const svc = new AnimationService();
    const mod = await import('../src');
    expect(mod.getSkinningService()).toBe(svc);
    svc.dispose();
    expect(mod.getSkinningService()).toBeNull();
  });
});

// ---------- engine：蒙皮部件拾取（partHitAt / nodeHitAt / InputTracker.hitTest） ----------

/** 构造部件（shape 占位路径与位图路径的命中矩形一致，用 width/height 断言数学） */
const hitPart = (
  x: number,
  y: number,
  rotation = 0,
  scaleX = 1,
  scaleY = 1,
  w = 20,
  h = 10,
  alpha?: number,
): RenderNodePart => ({
  x,
  y,
  rotation,
  scaleX,
  scaleY,
  width: w,
  height: h,
  ...(alpha !== undefined ? { alpha } : {}),
});

/** 底座节点（世界原点、大外框；parts 非空时拾取只看部件） */
function hitNode(id: string, zIndex: number, parts: RenderNodePart[] | undefined): RenderNode {
  const node = partsNode();
  node.id = id;
  node.name = id;
  node.zIndex = zIndex;
  node.width = 200;
  node.height = 200;
  node.parts = parts;
  return node;
}

describe('engine partHitAt（单部件命中数学）', () => {
  it('部件矩形内命中 / 边界闭合 / 矩形外未命中', () => {
    const p = hitPart(100, 50, 0, 1, 1, 20, 10);
    expect(partHitAt(p, 100, 50)).toBe(true); // 中心
    expect(partHitAt(p, 110, 50)).toBe(true); // 右缘（半宽 10，闭区间）
    expect(partHitAt(p, 100, 55)).toBe(true); // 上缘（半高 5）
    expect(partHitAt(p, 110.01, 50)).toBe(false); // 略出右缘
    expect(partHitAt(p, 0, 0)).toBe(false); // 远处
  });

  it('旋转部件按变换后矩形命中（逆时针 90° 后长轴竖直）', () => {
    const p = hitPart(0, 0, 90, 1, 1, 40, 20); // 本地 x∈[-20,20]、y∈[-10,10]
    expect(partHitAt(p, 0, 15)).toBe(true); // 世界 +y 方向落在旋转后的长轴上
    expect(partHitAt(p, 15, 0)).toBe(false); // 旋转前才会命中的点（本地 x 轴方向）
  });

  it('缩放放大命中区（scaleX=2 → x 方向半宽翻倍）', () => {
    const p = hitPart(0, 0, 0, 2, 1, 20, 10);
    expect(partHitAt(p, 15, 0)).toBe(true);
    expect(partHitAt(p, 0, 6)).toBe(false);
  });

  it('位图部件按 bitmap 尺寸命中', () => {
    const p: RenderNodePart = {
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      bitmap: { source: {} as CanvasImageSource, w: 30, h: 30 },
    };
    expect(partHitAt(p, 14, 0)).toBe(true);
    expect(partHitAt(p, 16, 0)).toBe(false);
  });

  it('alpha ≤ 0 的部件不参与命中；0 < alpha ≤ 1 与缺省可命中', () => {
    expect(partHitAt(hitPart(0, 0, 0, 1, 1, 20, 10, 0), 0, 0)).toBe(false);
    expect(partHitAt(hitPart(0, 0, 0, 1, 1, 20, 10, -0.2), 0, 0)).toBe(false);
    expect(partHitAt(hitPart(0, 0, 0, 1, 1, 20, 10, 0.01), 0, 0)).toBe(true);
    expect(partHitAt(hitPart(0, 0, 0, 1, 1, 20, 10, 0.5), 0, 0)).toBe(true);
    expect(partHitAt(hitPart(0, 0, 0, 1, 1, 20, 10), 0, 0)).toBe(true);
  });

  it('无尺寸 / 退化缩放部件不命中', () => {
    expect(partHitAt(hitPart(0, 0, 0, 1, 1, 0, 10), 0, 0)).toBe(false);
    expect(partHitAt(hitPart(0, 0, 0, 0, 1, 20, 10), 0, 0)).toBe(false);
  });
});

describe('engine nodeHitAt（节点级命中分发）', () => {
  it('蒙皮节点按各部件矩形命中，而非对象外框', () => {
    const node = hitNode('skinned', 1, [hitPart(100, 100, 0, 1, 1, 20, 20)]);
    expect(nodeHitAt(node, 100, 100)).toBe(true); // 部件中心
    expect(nodeHitAt(node, 0, 0)).toBe(false); // 对象外框内但无部件覆盖
    expect(nodeHitAt(node, 90, 100)).toBe(true); // 部件左缘（闭区间）
    expect(nodeHitAt(node, 89, 100)).toBe(false); // 略出部件左缘（半宽 10）
  });

  it('多部件命中任一即命中', () => {
    const node = hitNode('two', 1, [hitPart(-50, 0, 0, 1, 1, 10, 10), hitPart(50, 0, 0, 1, 1, 10, 10)]);
    expect(nodeHitAt(node, -50, 0)).toBe(true);
    expect(nodeHitAt(node, 50, 0)).toBe(true);
    expect(nodeHitAt(node, 0, 0)).toBe(false); // 两部件之间
  });

  it('无部件节点按对象造型矩形（原路径回归）', () => {
    const node = hitNode('plain', 1, undefined);
    expect(nodeHitAt(node, 0, 0)).toBe(true); // 对象中心（外框 200×200）
    expect(nodeHitAt(node, 199, 0)).toBe(false); // 超出半宽 100
  });
});

describe('engine InputTracker.hitTest（蒙皮部件拾取集成）', () => {
  it('点击命中部件所在节点；对象外框内无部件处不命中', () => {
    const tracker = new InputTracker();
    const nodes = [hitNode('skinned', 1, [hitPart(100, 100, 0, 1, 1, 20, 20)])];
    expect(tracker.hitTest(nodes, 100, 100)?.id).toBe('skinned');
    expect(tracker.hitTest(nodes, 0, 0)).toBeNull();
  });

  it('alpha ≤ 0 部件不参与命中（alpha 0.5 可命中）', () => {
    const tracker = new InputTracker();
    const ghost = hitNode('ghost', 1, [hitPart(0, 0, 0, 1, 1, 40, 40, 0)]);
    expect(tracker.hitTest([ghost], 0, 0)).toBeNull();
    const half = hitNode('half', 1, [hitPart(0, 0, 0, 1, 1, 40, 40, 0.5)]);
    expect(tracker.hitTest([half], 0, 0)?.id).toBe('half');
  });

  it('zIndex 顶层优先；不可见节点跳过', () => {
    const tracker = new InputTracker();
    const lower = hitNode('lower', 1, [hitPart(0, 0, 0, 1, 1, 40, 40)]);
    const upper = hitNode('upper', 2, [hitPart(0, 0, 0, 1, 1, 40, 40)]);
    expect(tracker.hitTest([lower, upper], 0, 0)?.id).toBe('upper');
    const hidden = { ...upper, visible: false };
    expect(tracker.hitTest([lower, hidden], 0, 0)?.id).toBe('lower');
  });
});

// ---------- engine：drawNodePartsTo（mock ctx 调用序列） ----------

/** 记录调用序列的 2D 上下文替身（覆盖方式：绘制路径抽出的纯函数 + mock 记录） */
class MockCtx {
  readonly calls: string[] = [];
  fillStyle = '';
  strokeStyle = '';
  lineWidth = 1;
  font = '';
  textAlign = '';
  textBaseline = '';

  private rec(name: string, ...args: unknown[]): void {
    this.calls.push(args.length === 0 ? name : `${name}(${args.join(',')})`);
  }
  save(): void {
    this.rec('save');
  }
  restore(): void {
    this.rec('restore');
  }
  set globalAlpha(v: number) {
    this.rec('globalAlpha', v);
  }
  get globalAlpha(): number {
    return 1;
  }
  translate(x: number, y: number): void {
    this.rec('translate', x, y);
  }
  rotate(r: number): void {
    this.rec('rotate', r);
  }
  scale(x: number, y: number): void {
    this.rec('scale', x, y);
  }
  drawImage(src: unknown, x: number, y: number, w: number, h: number): void {
    this.rec(`drawImage:${String(src)}`, x, y, w, h);
  }
  beginPath(): void {
    this.rec('beginPath');
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.rec('rect', x, y, w, h);
  }
  ellipse(): void {
    this.rec('ellipse');
  }
  moveTo(): void {
    this.rec('moveTo');
  }
  lineTo(): void {
    this.rec('lineTo');
  }
  closePath(): void {
    this.rec('closePath');
  }
  fill(): void {
    this.rec('fill');
  }
  stroke(): void {
    this.rec('stroke');
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    this.rec('strokeRect', x, y, w, h);
  }
  setLineDash(d: number[]): void {
    this.rec('setLineDash', d.join('/'));
  }
  arc(): void {
    this.rec('arc');
  }
  arcTo(): void {
    this.rec('arcTo');
  }
  fillText(): void {
    this.rec('fillText');
  }
  measureText(): { width: number } {
    return { width: 10 };
  }
}

function partsNode(): RenderNode {
  return {
    id: 'obj1',
    name: 'obj1',
    worldX: 0,
    worldY: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    size: 100,
    width: 30,
    height: 40,
    visible: true,
    zIndex: 0,
    alpha: 0.5,
    // 对象本体造型：若误入绘制路径会出现第三次 drawImage/fill
    shape: { kind: 'rect', fill: '#000000' },
    bitmap: { source: 'own-bitmap' as unknown as CanvasImageSource, w: 30, h: 40 },
    parts: [
      { x: 110, y: 5, rotation: 0, scaleX: 1, scaleY: 1, shape: { kind: 'rect', fill: '#aaaaaa' }, width: 30, height: 40 },
      { x: 0, y: 10, rotation: 90, scaleX: 2, scaleY: 2, alpha: 0.5, bitmap: { source: 'part-bitmap' as unknown as CanvasImageSource, w: 20, h: 20 } },
    ],
    say: null,
  };
}

describe('engine drawNodePartsTo（绘制路径纯函数 + mock ctx）', () => {
  it('逐部件按序绘制：translate→rotate→scale→alpha→造型；部件顺序即绘制顺序', () => {
    const ctx = new MockCtx();
    const calls = drawNodePartsTo(ctx as unknown as Context2D, partsNode());
    expect(calls).toBe(2);
    const seq = ctx.calls;
    // 部件 1：shape（节点 alpha 0.5）
    expect(seq[0]).toBe('save');
    expect(seq[1]).toBe('translate(110,5)');
    expect(seq[2]).toBe('rotate(0)');
    expect(seq[3]).toBe('scale(1,1)');
    expect(seq[4]).toBe('globalAlpha(0.5)');
    expect(seq.slice(5, 8)).toEqual(['beginPath', 'rect(-15,-20,30,40)', 'fill']);
    expect(seq[8]).toBe('restore');
    // 部件 2：bitmap（有效 alpha = 0.5 × 0.5）
    expect(seq[9]).toBe('save');
    expect(seq[10]).toBe('translate(0,10)');
    expect(seq[11]).toBe(`rotate(${(90 * Math.PI) / 180})`);
    expect(seq[12]).toBe('scale(2,2)');
    expect(seq[13]).toBe('globalAlpha(0.25)');
    expect(seq[14]).toBe('drawImage:part-bitmap(-10,-10,20,20)');
    expect(seq[15]).toBe('restore');
    expect(seq.length).toBe(16);
  });

  it('对象本体造型未画（只有部件位图被 drawImage；本体 shape 不产生 fill）', () => {
    const ctx = new MockCtx();
    drawNodePartsTo(ctx as unknown as Context2D, partsNode());
    const drawImages = ctx.calls.filter((c) => c.startsWith('drawImage'));
    expect(drawImages).toEqual(['drawImage:part-bitmap(-10,-10,20,20)']);
    expect(ctx.calls.filter((c) => c === 'fill').length).toBe(1); // 仅部件 1 的 shape
  });

  it('位图未就绪且无 shape → 虚线占位框；无尺寸部件不画', () => {
    const ctx = new MockCtx();
    const node = partsNode();
    node.parts = [
      { x: 1, y: 2, rotation: 0, scaleX: 1, scaleY: 1, width: 24, height: 12 },
      { x: 3, y: 4, rotation: 0, scaleX: 1, scaleY: 1 },
    ];
    const calls = drawNodePartsTo(ctx as unknown as Context2D, node);
    expect(calls).toBe(1); // 只有占位框产生绘制调用
    expect(ctx.calls).toContain('setLineDash(6/6)');
    expect(ctx.calls).toContain('strokeRect(-12,-6,24,12)');
    expect(ctx.calls).toContain('setLineDash()');
    // 两个部件各一次 save/restore（无尺寸部件也走变换但不画造型）
    expect(ctx.calls.filter((c) => c === 'save').length).toBe(2);
    expect(ctx.calls.filter((c) => c === 'restore').length).toBe(2);
  });

  it('parts 为 undefined/空数组 → 0 次绘制（调用方走默认单造型路径）', () => {
    const ctx = new MockCtx();
    const node = partsNode();
    delete node.parts;
    expect(drawNodePartsTo(ctx as unknown as Context2D, node)).toBe(0);
    node.parts = [];
    expect(drawNodePartsTo(ctx as unknown as Context2D, node)).toBe(0);
    expect(ctx.calls).toEqual([]);
  });
});

// ---------- engine：SceneRuntime buildFrame 集成 ----------

describe('engine SceneRuntime 集成（provider → RenderNode.parts）', () => {
  let rafCb: ((now: number) => void) | null = null;
  let now = 0;

  beforeAll(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => {
      rafCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    clearPartProvider();
    setSkinningService(null);
  });

  function makeRuntime(doc: ProjectDoc): SceneRuntime {
    const vm: VMLike = {
      step: () => {},
      targets: () => [],
      running: false,
      metrics: { threadsAlive: 0, lastStepMs: 0, blockTimes: new Map() },
    };
    const scene = new SceneRuntime({ vm, getDoc: () => doc });
    // 假画布：getContext('2d') 为 null → 渲染早退，帧仍会组装（buildFrame 层断言）
    scene.attach({ width: 480, height: 360, getContext: () => null } as unknown as HTMLCanvasElement);
    return scene;
  }

  function runFrame(scene: SceneRuntime): void {
    now += 100;
    const cb = rafCb;
    expect(cb).not.toBeNull();
    cb!(now);
  }

  it('模块 register 后：绑定对象的 RenderNode 带 parts（默认位姿）；provider 收到 (doc, node, target, bitmaps)', () => {
    setSkinningService(null);
    const hub = new RegistryHub();
    register({ hub });
    const doc = makeDoc(makeSkeletonV2());
    const scene = makeRuntime(doc);
    let captured: { doc: ProjectDoc; nodeId: string; target: TargetApi | null; hasBitmaps: boolean } | null = null;
    setPartProvider((d, node, target, bitmaps) => {
      captured = { doc: d, nodeId: node.id, target, hasBitmaps: typeof bitmaps.get === 'function' };
      return null; // 只探测签名，parts 由模块 provider 下一轮给出
    });
    scene.start();
    runFrame(scene);
    // 恢复模块 provider 再跑一帧，断言 parts 注入
    register({ hub });
    runFrame(scene);
    const node = scene.currentFrame!.nodes.find((n) => n.id === 'obj1')!;
    expect(node.parts).toBeDefined();
    expect(node.parts!.length).toBe(2);
    expect(node.parts![0]).toMatchObject({ x: 0, y: 0, rotation: 0 });
    expect(node.parts![1]!.rotation).toBeCloseTo(45, 6);
    // provider 签名：doc 即渲染文档、node 是对象节点、target 为 null（VM 无目标）、bitmaps 可解析
    expect(captured!.doc).toBe(doc);
    expect(captured!.nodeId).toBe('obj1');
    expect(captured!.target).toBeNull();
    expect(captured!.hasBitmaps).toBe(true);
    // 未绑定的其他对象不受影响（默认路径，无 parts 字段）
    doc.nodes['obj2'] = objectNode('obj2', doc.rootScenes[0]!);
    runFrame(scene);
    const other = scene.currentFrame!.nodes.find((n) => n.id === 'obj2')!;
    expect(other.parts).toBeUndefined();
    scene.dispose();
    dispose();
  });

  it('provider 返回 null → 对象走默认渲染（无 parts 字段）；dispose 卸载后同样回退', () => {
    setSkinningService(null);
    const doc = makeDoc(makeSkeletonV2());
    const scene = makeRuntime(doc);
    setPartProvider(() => null);
    scene.start();
    runFrame(scene);
    expect(scene.currentFrame!.nodes.find((n) => n.id === 'obj1')!.parts).toBeUndefined();
    clearPartProvider();
    runFrame(scene);
    expect(scene.currentFrame!.nodes.find((n) => n.id === 'obj1')!.parts).toBeUndefined();
    scene.dispose();
  });

  it('provider 抛错 → 隔离（console.error 一次后静默）且帧照常组装', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const doc = makeDoc(makeSkeletonV2());
      const scene = makeRuntime(doc);
      setPartProvider(() => {
        throw new Error('boom');
      });
      scene.start();
      runFrame(scene);
      runFrame(scene);
      const node = scene.currentFrame!.nodes.find((n) => n.id === 'obj1')!;
      expect(node.parts).toBeUndefined(); // 回退默认路径
      expect(node.shape).toBeDefined(); // 默认造型仍在
      expect(errSpy).toHaveBeenCalledTimes(1); // 只报一次
      scene.dispose();
    } finally {
      errSpy.mockRestore();
      clearPartProvider();
    }
  });
});
