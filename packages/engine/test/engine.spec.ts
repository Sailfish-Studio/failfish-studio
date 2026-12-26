/**
 * 引擎数学与摄像机测试（vitest，node 环境）。
 * 覆盖：mat4 求逆往返、Camera2D follow/bounds/worldToScreen 互逆、Camera3D 矩阵、
 * composeWorldTransform 父链、CameraManager 视图解析（该包此前无 test/，全部为新增）。
 */
import {
  Camera2D,
  Camera3D,
  CameraManager,
  UI_OVERLAY_VIEW,
  composeWorldTransform,
  forwardOf,
  identity,
  invert,
  lookAt,
  multiply,
  ortho,
  perspective,
  rotateX,
  rotateY,
  rotateZ,
  scale,
  transformPoint,
  translate,
  type CameraView2D,
  type CameraView3D,
} from '@failfish-studio/engine';
import {
  DEFAULT_CAMERA_PROPS,
  createEmptyProjectDoc,
  isSceneNode,
  type CameraNode,
  type CameraProps,
  type ObjectNode,
  type ProjectDoc,
  type TargetApi,
} from '@failfish-studio/core';
import { describe, expect, it } from 'vitest';

const CLOSE = 1e-5;

function near(a: readonly number[], b: readonly number[], eps = CLOSE): boolean {
  return a.every((v, i) => Math.abs(v - (b[i] ?? 0)) <= eps);
}

// ---------- mat4 ----------

describe('mat4', () => {
  it('identity：乘以单位矩阵不变', () => {
    const m = multiply(translate(identity(), 1, 2, 3), rotateY(identity(), 0.7));
    const out = multiply(m, identity());
    expect(near(Array.from(out), Array.from(m))).toBe(true);
  });

  it('translate / scale：点变换', () => {
    expect(near(Array.from(transformPoint(translate(identity(), 1, 2, 3), [0, 0, 0])), [1, 2, 3])).toBe(true);
    const s = scale(identity(), 2, 3, 4);
    expect(near(Array.from(transformPoint(s, [1, 1, 1])), [2, 3, 4])).toBe(true);
  });

  it('rotateX/Y/Z：右手系轴旋转（列主序约定，逐轴断言）', () => {
    // +X 绕 Y 转 90° → -Z
    expect(near(Array.from(transformPoint(rotateY(identity(), Math.PI / 2), [1, 0, 0])), [0, 0, -1])).toBe(true);
    // +Y 绕 X 转 90° → +Z
    expect(near(Array.from(transformPoint(rotateX(identity(), Math.PI / 2), [0, 1, 0])), [0, 0, 1])).toBe(true);
    // 实现约定：+X 绕 Z 转 90° → -Y（与 2D 世界 rotation 度逆时针分属两个空间，各自独立断言）
    expect(near(Array.from(transformPoint(rotateZ(identity(), Math.PI / 2), [1, 0, 0])), [0, -1, 0])).toBe(true);
  });

  it('invert 求逆往返：M · M⁻¹ ≈ I；奇异矩阵返回 null', () => {
    const m = multiply(multiply(translate(identity(), 1.5, -2, 3), rotateY(identity(), 0.9)), scale(identity(), 2, 2, 2));
    const inv = invert(m);
    expect(inv).not.toBeNull();
    const product = multiply(m, inv!);
    expect(near(Array.from(product), Array.from(identity()), 1e-4)).toBe(true);
    // 平移的逆把点搬回去
    const back = invert(translate(identity(), 4, 5, 6))!;
    expect(near(Array.from(transformPoint(back, [4, 5, 6])), [0, 0, 0])).toBe(true);
    // 奇异（全零）矩阵
    expect(invert(new Float32Array(16))).toBeNull();
  });

  it('perspective / ortho：视场与裁剪面映射', () => {
    // fov 90°、aspect 1：tan(45°)=1
    const p = perspective(Math.PI / 2, 1, 1, 100);
    expect(p[0]).toBeCloseTo(1, 6); // f/aspect
    expect(p[5]).toBeCloseTo(1, 6); // f
    const o = ortho(-10, 10, -5, 5, 0.1, 100);
    // 左下 → NDC(-1,-1)；右上 → NDC(1,1)（z 随深度区间映射，仅断言 x/y）
    const lb = transformPoint(o, [-10, -5, 0]);
    expect(lb[0]).toBeCloseTo(-1, 4);
    expect(lb[1]).toBeCloseTo(-1, 4);
    const rt = transformPoint(o, [10, 5, 0]);
    expect(rt[0]).toBeCloseTo(1, 4);
    expect(rt[1]).toBeCloseTo(1, 4);
  });

  it('lookAt：视点映射到原点、目标在正前方 -Z；退化 up 换备用', () => {
    const view = lookAt([0, 0, 5], [0, 0, 0], [0, 1, 0]);
    expect(near(Array.from(transformPoint(view, [0, 0, 5])), [0, 0, 0], 1e-4)).toBe(true);
    expect(transformPoint(view, [0, 0, 0])[2]).toBeCloseTo(-5, 3);
    // 视线与 up 平行（看向 +Y）：备用 up 避免退化出零向量
    const degenerate = lookAt([0, 0, 0], [0, 1, 0], [0, 1, 0]);
    expect(degenerate).not.toBeNull();
    // 目标点仍在正前方（-Z 方向，距离 1）
    expect(near(Array.from(transformPoint(degenerate, [0, 1, 0])), [0, 0, -1], 1e-4)).toBe(true);
    // eye 与 center 重合 → 单位矩阵（视图退化）
    expect(near(Array.from(lookAt([1, 1, 1], [1, 1, 1], [0, 1, 0])), Array.from(identity()))).toBe(true);
  });
});

// ---------- Camera2D ----------

describe('Camera2D', () => {
  it('follow：smoothing 0 硬跟随、1 永不到达、指数平滑公式 alpha=1−s^(dt·60)', () => {
    const view: CameraView2D = { x: 0, y: 0, zoom: 1, rotation: 0 };
    expect(Camera2D.follow({ x: 100, y: 50 }, view, 0, 16, null)).toEqual({ ...view, x: 100, y: 50 });
    const never = Camera2D.follow({ x: 100, y: 50 }, view, 1, 16, null);
    expect(never.x).toBe(0); // s=1 → alpha=0
    // 半衰语义：s=0.5、dt=1000ms → alpha = 1 - 0.5^60 ≈ 1
    const quick = Camera2D.follow({ x: 100, y: 0 }, view, 0.5, 1000, null);
    expect(quick.x).toBeCloseTo(100, 3);
    // 一般公式：s=0.9、dt=100ms → alpha = 1 - 0.9^6
    const alpha = 1 - Math.pow(0.9, 6);
    expect(Camera2D.follow({ x: 100, y: 0 }, view, 0.9, 100, null).x).toBeCloseTo(100 * alpha, 5);
    // target null：视图原样返回
    expect(Camera2D.follow(null, view, 0.5, 16, null)).toEqual(view);
  });

  it('follow：bounds 钳制相机中心', () => {
    const view: CameraView2D = { x: 0, y: 0, zoom: 1, rotation: 0 };
    const clamped = Camera2D.follow({ x: 100, y: 50 }, view, 0, 16, { minX: -10, maxX: 60, minY: -20, maxY: 30 });
    expect(clamped.x).toBe(60);
    expect(clamped.y).toBe(30);
    // 单边约束
    const onlyMin = Camera2D.follow({ x: -100, y: 0 }, view, 0, 16, { minX: -5 });
    expect(onlyMin.x).toBe(-5);
  });

  it('worldToScreen / screenToWorld 互逆（含旋转与缩放）', () => {
    const view: CameraView2D = { x: 10, y: -5, zoom: 2, rotation: 30 };
    const W = 480;
    const H = 360;
    for (const p of [{ x: 0, y: 0 }, { x: 120, y: -80 }, { x: -33, y: 77 }]) {
      const screen = Camera2D.worldToScreen(view, W, H, p);
      const world = Camera2D.screenToWorld(view, W, H, screen);
      expect(world.x).toBeCloseTo(p.x, 6);
      expect(world.y).toBeCloseTo(p.y, 6);
    }
  });

  it('worldToScreen：相机中心落到舞台中心；rotation 逆时针为正（+y 向上）', () => {
    const view: CameraView2D = { x: 10, y: -5, zoom: 1, rotation: 0 };
    const center = Camera2D.worldToScreen(view, 480, 360, { x: 10, y: -5 });
    expect(center).toEqual({ x: 240, y: 180 });
    // 世界 (10+10, -5) 在 rotation=90° 视图下：dx=10, dy=0 → 屏幕上方
    const rotated = Camera2D.worldToScreen({ ...view, rotation: 90 }, 480, 360, { x: 20, y: -5 });
    expect(rotated.x).toBeCloseTo(240, 5);
    expect(rotated.y).toBeCloseTo(180 - 10, 5);
  });

  it('fromProps：zoom ≤ 0 回退 1', () => {
    expect(Camera2D.fromProps({
      x: 1, y: 2, z: 0, zoom: -3, rotation: 0, fov: 60, near: 0.1, far: 100,
      orthographicSize: 5, projection: 'orthographic', followTarget: null, followSmoothing: 0, bounds: null,
    }, 480, 360)).toEqual({ x: 1, y: 2, zoom: 1, rotation: 0 });
  });

  it('applyToCanvas：按 舞台中心→y 翻转→缩放→旋转→相机中心 的顺序装配变换', () => {
    const calls: Array<[string, number[]]> = [];
    const ctx = {
      translate: (...args: number[]) => void calls.push(['translate', args]),
      scale: (...args: number[]) => void calls.push(['scale', args]),
      rotate: (...args: number[]) => void calls.push(['rotate', args]),
    } as unknown as Parameters<typeof Camera2D.applyToCanvas>[0];
    const view: CameraView2D = { x: 4, y: -2, zoom: 2, rotation: 90 };
    Camera2D.applyToCanvas(ctx, view, 480, 360);
    expect(calls[0]).toEqual(['translate', [240, 180]]);
    expect(calls[1]).toEqual(['scale', [2, -2]]); // y 翻转向上
    expect(calls[2]![1]![0]).toBeCloseTo(Math.PI / 2, 6);
    expect(calls[3]).toEqual(['translate', [-4, 2]]);
  });
});

// ---------- Camera3D ----------

describe('Camera3D', () => {
  it('forwardOf：yaw=0 指向 -Z；+yaw 朝 -X；+pitch 抬头', () => {
    const f0 = forwardOf(0, 0);
    expect(f0[0]).toBeCloseTo(0, 6);
    expect(f0[1]).toBeCloseTo(0, 6);
    expect(f0[2]).toBeCloseTo(-1, 6);
    expect(forwardOf(Math.PI / 2, 0)[0]).toBeCloseTo(-1, 6);
    expect(forwardOf(Math.PI / 2, 0)[2]).toBeCloseTo(0, 6);
    const up = forwardOf(0, Math.PI / 2);
    expect(up[0]).toBeCloseTo(0, 6);
    expect(up[1]).toBeCloseTo(1, 6);
    expect(up[2]).toBeCloseTo(0, 6);
  });

  it('fromProps：rotation（度）映射 yaw（弧度）；pitch 恒 0（v1 无俯仰字段）', () => {
    const view = Camera3D.fromProps({
      x: 1, y: 2, z: 3, zoom: 1, rotation: 90, fov: 45, near: 0.5, far: 500,
      orthographicSize: 8, projection: 'orthographic', followTarget: null, followSmoothing: 0, bounds: null,
    });
    expect(view.eye).toEqual([1, 2, 3]);
    expect(view.yaw).toBeCloseTo(Math.PI / 2, 6);
    expect(view.pitch).toBe(0);
    expect(view.ortho).toBe(true);
  });

  it('viewMatrix：眼点 → 原点，视线前方点在 -Z', () => {
    const view: CameraView3D = { eye: [0, 0, 5], yaw: 0, pitch: 0, fov: 60, near: 0.1, far: 100, ortho: false, orthoSize: 5 };
    const m = Camera3D.viewMatrix(view);
    expect(near(Array.from(transformPoint(m, [0, 0, 5])), [0, 0, 0], 1e-4)).toBe(true);
    expect(transformPoint(m, [0, 0, 0])[2]).toBeCloseTo(-5, 3);
  });

  it('projectionMatrix：透视 fov 与正交半高', () => {
    const persp = Camera3D.projectionMatrix(
      { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 90, near: 1, far: 100, ortho: false, orthoSize: 5 },
      1,
    );
    expect(persp[0]).toBeCloseTo(1, 5);
    const orthoView = Camera3D.projectionMatrix(
      { eye: [0, 0, 0], yaw: 0, pitch: 0, fov: 60, near: 0.1, far: 100, ortho: true, orthoSize: 5 },
      2, // aspect 2 → halfW = 10
    );
    const corner = transformPoint(orthoView, [10, 5, 0]);
    expect(corner[0]).toBeCloseTo(1, 5);
    expect(corner[1]).toBeCloseTo(1, 5);
  });

  it('orbit：绕目标追加环绕角并保持距离；pitch 限制在 ±90° 内', () => {
    const base = { eye: [0, 0, 10] as [number, number, number], yaw: 0, pitch: 0, fov: 60, near: 0.1, far: 100, ortho: false, orthoSize: 5 };
    const orbitDefault = Camera3D.orbit(base, [0, 0, 0], 0, 0, 10);
    expect(near(Array.from(orbitDefault.eye), [0, 0, 10], 1e-4)).toBe(true);
    // yaw +90°：eye = target - d·forward(π/2,0) = (10,0,0)
    const orbitYaw = Camera3D.orbit(base, [0, 0, 0], Math.PI / 2, 0, 10);
    expect(orbitYaw.eye[0]).toBeCloseTo(10, 3);
    expect(orbitYaw.eye[1]).toBeCloseTo(0, 3);
    expect(orbitYaw.eye[2]).toBeCloseTo(0, 3);
    // pitch 钳制
    const high: CameraView3D = { ...base, eye: [0, 10, 0.001] };
    const clamped = Camera3D.orbit(high, [0, 0, 0], 0, 10, 5);
    expect(clamped.pitch).toBeLessThan(Math.PI / 2);
    expect(clamped.pitch).toBeGreaterThan(Math.PI / 2 - 0.01);
  });

  it('firstPerson / thirdPerson 预设', () => {
    const view = { eye: [1, 2, 3] as [number, number, number], yaw: 0.3, pitch: 0.8, fov: 60, near: 0.1, far: 100, ortho: false, orthoSize: 5 };
    const fp = Camera3D.firstPerson(view);
    expect(fp.pitch).toBe(0);
    expect(fp.fov).toBe(70);
    expect(fp.near).toBeCloseTo(0.05, 6);
    const tp = Camera3D.thirdPerson(view, [0, 0, 0], 10);
    const f = forwardOf(view.yaw, view.pitch);
    expect(near(Array.from(tp.eye), [-10 * f[0], -10 * f[1], -10 * f[2]], 1e-4)).toBe(true);
  });
});

// ---------- composeWorldTransform ----------

function objNode(id: string, parentId: string | null, transform: Partial<ObjectNode['transform']>): ObjectNode {
  return {
    id,
    type: 'object',
    name: id,
    parentId,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, ...transform },
    costumes: [],
    costumeIndex: 0,
    zIndex: 0,
    draggable: false,
    say: null,
    scripts: [],
    visible: true,
    locked: false,
  };
}

function fakeTarget(id: string, x: number, y: number, rotation = 0, scaleX = 1, scaleY = 1): TargetApi {
  return {
    id,
    name: id,
    isClone: false,
    cloneOf: null,
    exists: true,
    x,
    y,
    rotation,
    scaleX,
    scaleY,
    visible: true,
    zIndex: 0,
    parent: null,
    costumeIndex: 0,
    size: 100,
    say: null,
    effects: {},
    getVar: () => 0,
    setVar: () => {},
    getList: () => [],
    setList: () => {},
    nodeId: id,
  };
}

describe('composeWorldTransform', () => {
  function sceneDocWith(nodes: ProjectDoc['nodes']): ProjectDoc {
    const doc = createEmptyProjectDoc('blank', '变换测试');
    Object.assign(doc.nodes, nodes);
    return doc;
  }

  it('直接挂场景下的对象：局部 == 世界', () => {
    const doc = sceneDocWith({ o1: objNode('o1', 'ff_node_scene_blank', { x: 12, y: -7, rotation: 30 }) });
    const world = composeWorldTransform(doc, doc.nodes.o1 as ObjectNode, []);
    expect(world.x).toBe(12);
    expect(world.y).toBe(-7);
    expect(world.rotation).toBe(30);
  });

  it('父链复合：平移按父级旋转/缩放后叠加，缩放连乘', () => {
    const doc = sceneDocWith({
      parent: objNode('parent', 'ff_node_scene_blank', { x: 10, y: 0, scaleX: 2, scaleY: 2 }),
      child: objNode('child', 'parent', { x: 5, y: 0 }),
    });
    const world = composeWorldTransform(doc, doc.nodes.child as ObjectNode, []);
    expect(world.x).toBeCloseTo(10 + 5 * 2, 5); // 20
    expect(world.y).toBeCloseTo(0, 6);
    expect(world.scaleX).toBe(2);
  });

  it('父级旋转 90°：子级局部 +x 映射到世界 +y（逆时针）', () => {
    const doc = sceneDocWith({
      parent: objNode('parent', 'ff_node_scene_blank', { x: 10, y: 0, rotation: 90 }),
      child: objNode('child', 'parent', { x: 5, y: 0 }),
    });
    const world = composeWorldTransform(doc, doc.nodes.child as ObjectNode, []);
    expect(world.x).toBeCloseTo(10, 5);
    expect(world.y).toBeCloseTo(5, 5);
  });

  it('运行时 target 优先于节点静态值（按 id 匹配非克隆）', () => {
    const doc = sceneDocWith({ o1: objNode('o1', 'ff_node_scene_blank', { x: 1, y: 1 }) });
    const world = composeWorldTransform(doc, doc.nodes.o1 as ObjectNode, [fakeTarget('o1', 9, -9)]);
    expect(world.x).toBe(9);
    expect(world.y).toBe(-9);
  });

  it('overrideLeaf：克隆叶子取自身实时变换，父链共享源对象', () => {
    const doc = sceneDocWith({
      parent: objNode('parent', 'ff_node_scene_blank', { x: 10, y: 0 }),
      child: objNode('child', 'parent', { x: 5, y: 0 }),
    });
    const world = composeWorldTransform(doc, doc.nodes.child as ObjectNode, [fakeTarget('child', 1, 2, 90)], {
      x: 7,
      y: 8,
      rotation: 45,
      scaleX: 1,
      scaleY: 1,
    });
    expect(world.x).toBeCloseTo(17, 5); // parent(10,0) + override(7,8)
    expect(world.y).toBeCloseTo(8, 5);
    expect(world.rotation).toBe(45);
  });
});

// ---------- CameraManager ----------

describe('CameraManager', () => {
  function cameraNode(id: string, name: string, props: Partial<CameraProps>): CameraNode {
    return {
      id,
      type: 'camera',
      name,
      parentId: 'ff_node_scene_blank',
      cameraType: 'camera-2d',
      props: { ...DEFAULT_CAMERA_PROPS, ...props },
      scripts: [],
      visible: true,
      locked: false,
    };
  }

  function cameraDoc(cameras: ProjectDoc['nodes'], activeCameraId: string | null): ProjectDoc {
    const doc = createEmptyProjectDoc('blank', '相机测试');
    // 移除默认摄像机，避免它干扰 pip / 场景后代
    delete doc.nodes['ff_node_camera_main'];
    Object.assign(doc.nodes, cameras);
    const sceneId = doc.rootScenes[0]!;
    if (activeCameraId === null) delete doc.activeCameras[sceneId];
    else doc.activeCameras[sceneId] = activeCameraId;
    return doc;
  }

  it('无激活摄像机：2D 场景回退默认视图，3D 场景回退 eye [0,5,10]', () => {
    const manager = new CameraManager();
    const doc = cameraDoc({}, null);
    const views = manager.update(doc, [], 16);
    const sceneId = doc.rootScenes[0]!;
    expect(views.get(sceneId)!.view2d).toEqual({ ...Camera2D.DEFAULT_VIEW });
    // 改为 3D 场景
    const doc3 = cameraDoc({}, null);
    const scene = doc3.nodes[sceneId]!;
    if (!isSceneNode(scene)) throw new Error('不是场景');
    scene.sceneType = '3d';
    const views3 = new CameraManager().update(doc3, [], 16);
    const v = views3.get(sceneId)!.view3d!;
    expect(v.eye).toEqual([0, 5, 10]);
    expect(v.fov).toBe(60);
  });

  it('激活摄像机 + follow：硬跟随目标；目标未物化回退属性视图', () => {
    const doc = cameraDoc(
      {
        cam1: cameraNode('cam1', '跟随着', { followTarget: 'hero', followSmoothing: 0 }),
        hero: objNode('hero', 'ff_node_scene_blank', { x: 42, y: -17 }),
      },
      'cam1',
    );
    const manager = new CameraManager();
    const sceneId = doc.rootScenes[0]!;
    const views = manager.update(doc, [fakeTarget('hero', 42, -17)], 16);
    expect(views.get(sceneId)!.view2d).toEqual({ x: 42, y: -17, zoom: 1, rotation: 0 });
    // 跟随目标未物化：回退属性视图
    const viewsNoTarget = new CameraManager().update(doc, [], 16);
    expect(viewsNoTarget.get(sceneId)!.view2d).toEqual({ x: 0, y: 0, zoom: 1, rotation: 0 });
  });

  it('ui 场景视图固定 UI_OVERLAY_VIEW；非激活摄像机进入 pip', () => {
    const doc = cameraDoc(
      {
        cam1: cameraNode('cam1', '主摄像机', {}),
        cam2: cameraNode('cam2', '画中画', { x: 5, y: 5, zoom: 2 }),
      },
      'cam1',
    );
    const sceneId = doc.rootScenes[0]!;
    const scene = doc.nodes[sceneId]!;
    if (!isSceneNode(scene)) throw new Error('不是场景');
    // UI 场景：固定视图
    scene.sceneType = 'ui';
    const uiViews = new CameraManager().update(doc, [], 16);
    expect(uiViews.get(sceneId)!.view2d).toEqual(UI_OVERLAY_VIEW);
    // 2D 场景：cam2 进入 pip
    scene.sceneType = '2d';
    const views = new CameraManager().update(doc, [], 16);
    const pip = views.get(sceneId)!.pip;
    expect(pip.map((p) => p.name)).toEqual(['画中画']);
    expect(pip[0]!.view2d).toEqual({ x: 5, y: 5, zoom: 2, rotation: 0 });
  });
});
