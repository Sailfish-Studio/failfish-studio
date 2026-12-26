/**
 * module-3d 纯逻辑测试（node 环境，无 WebGL）：
 * 几何体数量、GLTF 解析（最小 .gltf / .glb）、effects 桥 key 约定与运行时绑定、
 * 节点类型 defaults、register/dispose 对 hub 的贡献增删。
 */
import { describe, expect, it } from 'vitest';
import { RegistryHub, addNode, type CustomNode, type GroupNode, type TargetApi, type VMFacade } from '@failfish-studio/core';
import {
  bindVmFacade,
  hexColorToNumber,
  LIGHT_EFFECT_KEYS,
  MESH_EFFECT_KEYS,
  meshNodeDefaults,
  MODULE3D_MANIFEST,
  nodeEffectOf,
  numberColorToHex,
  unbindVmFacade,
} from '../src';
import { boxGeometry, builtinGeometry, parseGltf, planeGeometry, sphereGeometry } from '../src/gl/geometry';
import { collectLighting, collectSceneCustomNodes, Renderer3D } from '../src/gl/renderer3d';
import { dispose, register } from '../src/register';
import { getOrbitPitch, setOrbitEnabled, toggleOrbitEnabled } from '../src/orbit';
import { createEmptyProjectDoc, type ProjectDoc } from '@failfish-studio/core';
import { parseShaderErrors } from '../src/gl/context';

describe('geometry 生成', () => {
  it('box：24 顶点 / 36 索引，法线齐全', () => {
    const box = boxGeometry(0.5);
    expect(box.positions.length).toBe(24 * 3);
    expect(box.normals.length).toBe(24 * 3);
    expect(box.indices.length).toBe(36);
    // 索引不越界
    for (const i of box.indices) expect(i).toBeLessThan(24);
  });

  it('plane：4 顶点 / 6 索引，法线朝 +Y', () => {
    const plane = planeGeometry(1);
    expect(plane.positions.length).toBe(4 * 3);
    expect(plane.indices.length).toBe(6);
    expect(Array.from(plane.normals)).toEqual([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  });

  it('sphere：16 分段 → (16+1)² 顶点，16²×6 索引', () => {
    const sphere = sphereGeometry(0.5, 16);
    expect(sphere.positions.length).toBe(17 * 17 * 3);
    expect(sphere.indices.length).toBe(16 * 16 * 6);
  });

  it('builtinGeometry 按名返回；未知回退 box', () => {
    expect(builtinGeometry('plane').positions.length).toBe(12);
    expect(builtinGeometry('sphere').positions.length).toBe(17 * 17 * 3);
    expect(builtinGeometry('nope').positions.length).toBe(24 * 3);
  });
});

/** 构造最小 .gltf JSON（三角面，data URI 内嵌 buffer） */
function minimalGltfBytes(): Uint8Array {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const indices = new Uint16Array([0, 1, 2]);
  const posBytes = new Uint8Array(positions.buffer.slice(0));
  const nrmBytes = new Uint8Array(normals.buffer.slice(0));
  const idxBytes = new Uint8Array(indices.buffer.slice(0));
  const buffer = [...posBytes, ...nrmBytes, ...idxBytes];
  const b64 = btoaLike(buffer);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: nrmBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength + nrmBytes.byteLength, byteLength: idxBytes.byteLength },
    ],
    buffers: [{ uri: `data:application/octet-stream;base64,${b64}`, byteLength: buffer.length }],
  };
  return new TextEncoder().encode(JSON.stringify(json));
}

function btoaLike(bytes: readonly number[]): string {
  const table = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    out += table[(b0 >> 2) & 63];
    out += table[((b0 << 4) | (b1 >> 4)) & 63];
    out += i + 1 < bytes.length ? table[((b1 << 2) | (b2 >> 6)) & 63] : '=';
    out += i + 2 < bytes.length ? table[b2 & 63] : '=';
  }
  return out;
}

/** 把 JSON 与 BIN 拼成 .glb 字节 */
function glbBytes(json: object, bin: number[]): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const jsonLen = jsonBytes.length + jsonPad;
  const binLen = bin.length + binPad;
  const total = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let offset = 20 + jsonLen;
  view.setUint32(offset, binLen, true);
  view.setUint32(offset + 4, 0x004e4942, true);
  offset += 8;
  out.set(new Uint8Array(bin), offset);
  return out;
}

describe('GLTF 解析', () => {
  it('最小 .gltf（data URI）：解出 POSITION/NORMAL/indices', () => {
    const data = parseGltf(minimalGltfBytes());
    expect(Array.from(data.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(Array.from(data.normals)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(data.indices)).toEqual([0, 1, 2]);
  });

  it('最小 .glb（BIN chunk 内嵌）', () => {
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0]);
    const indices = new Uint16Array([0, 1, 2]);
    const bin = [
      ...new Uint8Array(positions.buffer.slice(0)),
      ...new Uint8Array(indices.buffer.slice(0)),
    ];
    const json = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 6 },
      ],
      buffers: [{ byteLength: bin.length }],
    };
    const data = parseGltf(glbBytes(json, bin));
    expect(Array.from(data.positions)).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0]);
    // 缺 NORMAL → (0,0,1) 兜底
    expect(data.normals.length).toBe(9);
    expect(data.normals[2]).toBe(1);
    expect(Array.from(data.indices)).toEqual([0, 1, 2]);
  });

  it('外部 buffer / 坏数据 → 可读错误', () => {
    const external = {
      asset: { version: '2.0' },
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
      buffers: [{ uri: 'mesh.bin' }],
    };
    expect(() => parseGltf(new TextEncoder().encode(JSON.stringify(external)))).toThrow(/外部 buffer/);
    expect(() => parseGltf(new Uint8Array(4))).toThrow();
  });
});

describe('effects 桥', () => {
  it('键约定：3d:mesh:* / 3d:light:*', () => {
    expect(MESH_EFFECT_KEYS.x).toBe('3d:mesh:x');
    expect(MESH_EFFECT_KEYS.rotY).toBe('3d:mesh:roty');
    expect(MESH_EFFECT_KEYS.scale).toBe('3d:mesh:scale');
    expect(LIGHT_EFFECT_KEYS.intensity).toBe('3d:light:intensity');
    expect(LIGHT_EFFECT_KEYS.color).toBe('3d:light:color');
  });

  it('颜色打包 / 解包往返', () => {
    expect(hexColorToNumber('#3f79e8')).toBe(0x3f79e8);
    expect(numberColorToHex(0x3f79e8)).toBe('#3f79e8');
    expect(hexColorToNumber('bad')).toBe(0xffffff);
  });

  it('nodeEffectOf 经绑定的 VM 门面读取本体目标 effects', () => {
    const target: TargetApi = {
      id: 'n1',
      name: '网格1',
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
      effects: { '3d:mesh:x': 5 },
      nodeId: 'n1',
      getVar: () => undefined,
      setVar: () => undefined,
      getList: () => undefined,
      setList: () => undefined,
    };
    const vm: VMFacade = {
      running: false,
      turbo: false,
      now: () => 0,
      broadcast: () => undefined,
      stopAll: () => undefined,
      stopTarget: () => undefined,
      keyPressed: () => false,
      createCloneOf: () => null,
      targets: () => [target],
      varDefault: () => 0,
    };
    bindVmFacade(vm);
    expect(nodeEffectOf('n1', MESH_EFFECT_KEYS.x)).toBe(5);
    expect(nodeEffectOf('n1', MESH_EFFECT_KEYS.y)).toBeUndefined();
    expect(nodeEffectOf('missing', MESH_EFFECT_KEYS.x)).toBeUndefined();
    unbindVmFacade();
    expect(nodeEffectOf('n1', MESH_EFFECT_KEYS.x)).toBeUndefined();
  });
});

describe('节点类型 defaults 与场景收集', () => {
  it('mesh/light defaults 与 props 对齐', () => {
    const mesh = meshNodeDefaults();
    expect(mesh.geometry).toBe('box');
    expect(mesh.asset).toBe('');
    expect(mesh.scale).toBe(1);
    expect(typeof mesh.color).toBe('string');
  });

  it('collectSceneCustomNodes：深度优先、不进嵌套场景', () => {
    const doc: ProjectDoc = createEmptyProjectDoc('3d', '测试');
    const sceneId = doc.entrySceneId ?? '';
    const mesh: CustomNode = {
      id: 'm1',
      type: 'mesh',
      name: '网格1',
      parentId: sceneId,
      scripts: [],
      visible: true,
      locked: false,
      props: meshNodeDefaults(),
    };
    const group: GroupNode = { id: 'g1', type: 'group', name: '组', parentId: sceneId, scripts: [], visible: true, locked: false, order: [] };
    const light: CustomNode = {
      id: 'l1',
      type: 'light',
      name: '灯1',
      parentId: group.id,
      scripts: [],
      visible: true,
      locked: false,
      props: { lightType: 'ambient', color: '#ff0000', intensity: 0.5 },
    };
    // 经 core 的 addNode 维护 order 与 parentId（childrenOf 按 order 读取）
    addNode(doc, mesh, sceneId);
    addNode(doc, group, sceneId);
    addNode(doc, light, group.id);
    const collected = collectSceneCustomNodes(doc, sceneId);
    expect(collected.map((n) => n.id).sort()).toEqual(['l1', 'm1']);
    // 无灯光：默认白光
    const lighting = collectLighting([]);
    expect(lighting.color).toEqual([1, 1, 1]);
    // ambient 灯：颜色×强度×0.5
    const ambient = collectLighting([light]);
    expect(ambient.ambient[0]).toBeCloseTo(0.25);
    expect(ambient.ambient[1]).toBeCloseTo(0);
  });
});

describe('register / dispose', () => {
  it('注册贡献 + 积木类 + 渲染器工厂；卸载全部撤销', async () => {
    const hub = new RegistryHub();
    register({ hub });
    expect(hub.modules.has('module-3d')).toBe(true);
    expect(hub.modules.state('module-3d')).toBe('loaded');
    expect(hub.modules.getContributions('nodeType').some((c) => c.nodeType === 'mesh')).toBe(true);
    expect(hub.modules.getContributions('nodeType').some((c) => c.nodeType === 'light')).toBe(true);
    expect(hub.modules.getContributions('panel').some((p) => p.component === 'edit.scene3d')).toBe(true);
    expect(hub.modules.getContributions('stageTool').some((t) => t.command === 'module-3d.toggle-orbit')).toBe(true);
    expect(hub.blockClasses.classExists('ff.object3d')).toBe(true);
    expect(hub.blockClasses.resolveOpcode('ff.object3d.mesh.moveTo')?.def.spec).toContain('移动到');
    // 幂等重注册（热重载路径）
    expect(() => register({ hub })).not.toThrow();

    dispose();
    // hub.modules.unload 内部有 await（微任务），让出一拍再断言
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hub.blockClasses.classExists('ff.object3d')).toBe(false);
    expect(hub.modules.getContributions('nodeType').length).toBe(0);
    expect(hub.modules.getContributions('panel').length).toBe(0);
    expect(hub.modules.state('module-3d')).toBe('unloaded');
    // 卸载后重装（模块管理界面的 reload）
    expect(() => register({ hub })).not.toThrow();
    expect(hub.modules.state('module-3d')).toBe('loaded');
    dispose();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it('清单字段', () => {
    expect(MODULE3D_MANIFEST.id).toBe('module-3d');
    expect(MODULE3D_MANIFEST.layer).toBe('module');
    expect(MODULE3D_MANIFEST.optional).toBe(true);
    expect(MODULE3D_MANIFEST.load).toBe('lazy');
    expect(MODULE3D_MANIFEST.permissions).toContain('gpu');
    expect(MODULE3D_MANIFEST.source).toBe('builtin');
  });
});

describe('轨道控制状态', () => {
  it('开关与 pitch 状态（非 DOM 环境只测纯状态）', () => {
    setOrbitEnabled(false);
    expect(toggleOrbitEnabled()).toBe(true);
    expect(getOrbitPitch('nonexistent')).toBeNull();
  });
});

describe('着色器日志解析（module-3d 内置版）', () => {
  it('解析 ERROR: 0:12: 行号', () => {
    const errors = parseShaderErrors("ERROR: 0:12: 'foo' : undeclared identifier\nERROR: 0:15: '' : syntax error");
    expect(errors).toHaveLength(2);
    expect(errors[0]?.line).toBe(12);
    expect(errors[0]?.message).toContain('foo');
    expect(errors[1]?.line).toBe(15);
  });
});

describe('Renderer3D 在无 WebGL 环境（node）', () => {
  it('构造与渲染 no-op 不抛出', () => {
    const fakeCanvas = { width: 0, height: 0 } as unknown as HTMLCanvasElement;
    const renderer = new Renderer3D(fakeCanvas);
    const doc = createEmptyProjectDoc('3d', '测试');
    const scene = doc.nodes[doc.entrySceneId ?? ''];
    expect(() => {
      renderer.resize(480, 360, 1);
      renderer.render({
        scene: scene as never,
        nodes: [],
        pip: [],
        overlays: [],
        showGrid: false,
        doc,
      });
      renderer.dispose();
    }).not.toThrow();
  });
});
