/**
 * module-shaders 纯逻辑测试（node 环境，无 WebGL/WebGPU）：
 * parseGlslErrors 行号解析、graphToGLSL 输出与类型检查、graphFromSource 往返、
 * 内置 GLSL 语法静态检查（字符串包含断言）、shader/material CRUD、post: 桥约定、
 * register/dispose 贡献增删。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RegistryHub, createEmptyProjectDoc } from '@failfish-studio/core';
import {
  applyMaterialToMeshColor,
  applyMaterialToPost,
  bindMaterialToTarget,
  clearPostEffects,
  createMaterialFromShader,
  deleteShader,
  effectiveUniforms,
  enabledPostChain,
  graphFromSource,
  graphToGLSL,
  importBuiltinShader,
  listMaterials,
  MAT_OBJECT_EFFECT_KEY,
  parseGlslErrors,
  postEffectSnapshot,
  postEnableKey,
  postParamKey,
  postStrengthKey,
  removeVariant,
  saveVariant,
  setPostEffect,
  ShaderGraphError,
  type ShaderGraph,
  variantsOf,
  VARIANTS_KEY,
} from '../src';
import { BUILTIN_SHADERS } from '../src/builtin';
import { createDefaultShader, duplicateShader } from '../src/shader-asset';
import { dispose, register } from '../src/register';
import { hashSource, PipelineCache, detectWebGPU } from '../src/compile/wgsl';
import {
  getGpuDeviceState,
  initGpuDevice,
  isWgslCompilable,
  resetGpuDeviceForTest,
  retryGpuDevice,
  subscribeGpuDevice,
  wgslDegradedNotice,
  type GpuDeviceState,
  type PanelGpuDevice,
} from '../src/panel/gpu-device';

describe('parseGlslErrors', () => {
  it('解析 ERROR: <id>:<line>[:<col>] 行列', () => {
    const errors = parseGlslErrors(
      "ERROR: 0:3: 'u_colr' : undeclared identifier\nERROR: 0:7:2: '' : syntax error",
    );
    expect(errors).toHaveLength(2);
    expect(errors[0]).toEqual({ line: 3, column: 0, message: "'u_colr' : undeclared identifier" });
    expect(errors[1]?.line).toBe(7);
    expect(errors[1]?.column).toBe(2);
  });

  it('无 ERROR 行 → 空数组；未知格式不崩溃', () => {
    expect(parseGlslErrors('link successful')).toEqual([]);
    expect(parseGlslErrors('')).toEqual([]);
  });
});

describe('graphToGLSL', () => {
  const graph: ShaderGraph = {
    nodes: [
      { id: 'out', type: 'output', params: {} },
      { id: 'u_color', type: 'uniform', params: { name: 'u_color', type: 'vec4' } },
      { id: 'u_fade', type: 'uniform', params: { name: 'u_fade', type: 'float' } },
      { id: 'c', type: 'color', params: { color: '#3f79e8' } },
      { id: 'mul', type: 'multiply', params: {} },
    ],
    links: [
      { from: 'c', fromPort: 'out', to: 'mul', toPort: 'a' },
      { from: 'u_color', fromPort: 'out', to: 'mul', toPort: 'b' },
      { from: 'mul', fromPort: 'out', to: 'out', toPort: 'in' },
    ],
  };

  it('输出完整片元：包含期望的 uniform 声明与表达式', () => {
    const { fragment } = graphToGLSL(graph);
    expect(fragment).toContain('#version 300 es');
    expect(fragment).toContain('uniform vec4 u_color;');
    expect(fragment).toContain('uniform float u_fade;'); // 未连线的 uniform 也会声明
    expect(fragment).toContain('outColor =');
    expect(fragment).toContain('vec4(0.2471, 0.4745, 0.9098, 1.0)');
    expect(fragment).toContain('u_color');
  });

  it('float 与 vec4 相加 → 可读类型错误', () => {
    const bad: ShaderGraph = {
      nodes: [
        { id: 'out', type: 'output', params: {} },
        { id: 'f', type: 'constant', params: { value: 1 } },
        { id: 'v', type: 'color', params: { color: '#ffffff' } },
        { id: 'add', type: 'add', params: {} },
      ],
      links: [
        { from: 'f', fromPort: 'out', to: 'add', toPort: 'a' },
        { from: 'v', fromPort: 'out', to: 'add', toPort: 'b' },
        { from: 'add', fromPort: 'out', to: 'out', toPort: 'in' },
      ],
    };
    expect(() => graphToGLSL(bad)).toThrow(ShaderGraphError);
    expect(() => graphToGLSL(bad)).toThrow(/类型不匹配/);
  });

  it('缺 output / 输入未连线 → 可读错误', () => {
    expect(() => graphToGLSL({ nodes: [], links: [] })).toThrow(/output/);
    expect(() =>
      graphToGLSL({ nodes: [{ id: 'out', type: 'output', params: {} }], links: [] }),
    ).toThrow(/未连线/);
  });
});

describe('graphFromSource 往返', () => {
  it('识别 uniform + 输出模式 → 骨架图（null 分支：无 uniform 返回 null）', () => {
    const glsl = [
      '#version 300 es',
      'precision highp float;',
      'in vec2 v_uv;',
      'uniform sampler2D u_tex;',
      'uniform float u_time;',
      'uniform vec4 u_tint;',
      'out vec4 outColor;',
      'void main() { outColor = texture(u_tex, v_uv) * u_tint + u_time; }',
    ].join('\n');
    const graph = graphFromSource(glsl);
    expect(graph).not.toBeNull();
    const uniforms = graph!.nodes.filter((n) => n.type === 'uniform');
    const textures = graph!.nodes.filter((n) => n.type === 'texture');
    expect(uniforms.map((n) => n.params.name).sort()).toEqual(['u_time', 'u_tint']);
    expect(textures.map((n) => n.params.name)).toEqual(['u_tex']);
    expect(graph!.nodes.some((n) => n.type === 'output')).toBe(true);
    // null 分支：没有 uniform
    expect(graphFromSource('void main() {}')).toBeNull();
    // null 分支：有 uniform 但没有输出模式
    expect(graphFromSource('uniform float u_a;')).toBeNull();
  });

  it('骨架图 → graphToGLSL 可再编译（连线后往返一致语义）', () => {
    const glsl = 'uniform vec4 u_base;\nout vec4 outColor;\nvoid main() { outColor = u_base; }';
    const graph = graphFromSource(glsl)!;
    graph.links.push({ from: 'u0', fromPort: 'out', to: 'out', toPort: 'in' });
    const regenerated = graphToGLSL(graph).fragment;
    expect(regenerated).toContain('uniform vec4 u_base;');
    expect(regenerated).toContain('outColor = u_base;');
  });
});

describe('内置着色器库静态检查', () => {
  it('每个内置条目含 #version 与 params 声明', () => {
    for (const shader of BUILTIN_SHADERS) {
      expect(shader.vertex).toMatch(/^#version 300 es/);
      expect(shader.fragment).toMatch(/^#version 300 es/);
      expect(shader.fragment).toContain('void main()');
      expect(Array.isArray(shader.params)).toBe(true);
      // 后处理类着色器必须采样 u_texture
      if (shader.key.startsWith('post-')) {
        expect(shader.fragment).toContain('u_texture');
      }
    }
  });

  it('WGSL 版本：unlit / lambert / blur 三个（language both + @vertex/@fragment 入口）', () => {
    const withWgsl = BUILTIN_SHADERS.filter((s) => s.wgsl !== undefined);
    expect(withWgsl.map((s) => s.key).sort()).toEqual(['lambert', 'post-blur', 'unlit']);
    for (const shader of withWgsl) {
      expect(shader.language).toBe('both');
      expect(shader.wgsl).toContain('@vertex');
      expect(shader.wgsl).toContain('@fragment');
    }
  });

  it('内置条目覆盖任务要求清单', () => {
    const keys = BUILTIN_SHADERS.map((s) => s.key);
    for (const required of ['unlit', 'lambert', 'pbr', 'particle', 'skinning-placeholder', 'post-blur', 'post-tonemap', 'post-fxaa', 'post-grading']) {
      expect(keys).toContain(required);
    }
  });

  it('蒙皮占位含联动注释', () => {
    const skinning = BUILTIN_SHADERS.find((s) => s.key === 'skinning-placeholder');
    expect(skinning?.vertex).toMatch(/module-animation|骨骼动画/);
  });

  it('导入内置库 → 工程文档（新 id、可重名去重）', () => {
    const doc = createEmptyProjectDoc('2d', '测试');
    const first = importBuiltinShader(doc, 'unlit');
    expect(first).not.toBeNull();
    expect(doc.shaders[first!.id].name).toContain('无光照');
    const second = importBuiltinShader(doc, 'unlit');
    expect(second!.name).not.toBe(first!.name); // 名字去重
    expect(importBuiltinShader(doc, 'nope')).toBeNull();
  });
});

describe('shader-asset CRUD', () => {
  it('新建/复制/删除', () => {
    const doc = createEmptyProjectDoc('2d', '测试');
    const created = createDefaultShader(doc, '我的着色器');
    expect(doc.shaders[created.id].name).toBe('我的着色器');
    const copy = duplicateShader(doc, created.id)!;
    expect(copy.name).toContain('副本');
    deleteShader(doc, created.id);
    expect(doc.shaders[created.id]).toBeUndefined();
  });
});

describe('material 服务', () => {
  it('由 shader 创建材质 + uniforms/纹理槽 + 变体', () => {
    const doc = createEmptyProjectDoc('2d', '测试');
    const shader = importBuiltinShader(doc, 'lambert')!;
    const material = createMaterialFromShader(doc, shader, '地面材质');
    expect(material.shaderId).toBe(shader.id);
    expect(material.uniforms.u_color).toBe('#ffffff');
    expect(material.blend).toBe('normal');

    saveVariant(material, { name: '夜晚', uniforms: { u_ambient: 0.05, u_color: '#20304a' } });
    expect(variantsOf(material)).toHaveLength(1);
    expect(effectiveUniforms(material).u_color).toBe('#ffffff');
    expect(effectiveUniforms(material, '夜晚').u_color).toBe('#20304a');
    expect(effectiveUniforms(material, '夜晚').u_ambient).toBeCloseTo(0.05);
    removeVariant(material, '夜晚');
    expect(variantsOf(material)).toHaveLength(0);
    // 变体经 uniforms 保留键持久化
    expect(material.uniforms[VARIANTS_KEY]).toBeTypeOf('string');
    saveVariant(material, { name: 'v2', uniforms: { u_ambient: 0.1 } });
    expect(JSON.parse(material.uniforms[VARIANTS_KEY] as string)).toHaveLength(1);
  });

  it('应用到后处理（post: 桥）与 mesh 颜色（u_color 覆盖）', () => {
    const doc = createEmptyProjectDoc('3d', '测试');
    const shader = importBuiltinShader(doc, 'lambert')!;
    const material = createMaterialFromShader(doc, shader, '红材质');
    doc.materials[material.id] = { ...doc.materials[material.id]!, uniforms: { ...doc.materials[material.id]!.uniforms, u_color: '#ff0000' } };
    clearPostEffects();
    expect(applyMaterialToPost(doc, material.id)).toBe(true);
    const chain = enabledPostChain();
    expect(chain.map((e) => e.shaderKey)).toEqual([shader.id]);

    // mesh 颜色覆盖路径
    const sceneId = doc.entrySceneId!;
    const mesh = {
      id: 'mesh1',
      type: 'mesh',
      name: '网格',
      parentId: sceneId,
      scripts: [],
      visible: true,
      locked: false,
      props: { geometry: 'box', asset: '', scale: 1, color: '#00ff00' },
    };
    doc.nodes[mesh.id] = mesh as never;
    expect(applyMaterialToMeshColor(doc, material.id, 'mesh1')).toBe(true);
    expect(doc.nodes.mesh1).toBeDefined();
    expect((doc.nodes.mesh1 as unknown as { props: { color: string } }).props.color).toBe('#ff0000');

    // mat:object 桥约定
    const target = { effects: {} as Record<string, number> };
    bindMaterialToTarget(target as never, 1);
    expect(target.effects[MAT_OBJECT_EFFECT_KEY]).toBe(1);
    clearPostEffects();
    expect(postEffectSnapshot()).toEqual({});
  });
});

describe('post: 桥约定', () => {
  it('键约定与链读取', () => {
    expect(postEnableKey('blur')).toBe('post:enable:blur');
    expect(postStrengthKey('blur')).toBe('post:strength:blur');
    expect(postParamKey('blur', 'radius')).toBe('post:param:blur:radius');
    setPostEffect(postEnableKey('blur'), 1);
    setPostEffect(postStrengthKey('blur'), 2);
    setPostEffect(postParamKey('blur', 'radius'), 3);
    const chain = enabledPostChain();
    expect(chain).toHaveLength(1);
    expect(chain[0]?.shaderKey).toBe('blur');
    expect(chain[0]?.params.u_strength).toBe(2);
    expect(chain[0]?.params.radius).toBe(3);
    clearPostEffects();
    expect(enabledPostChain()).toEqual([]);
  });

  it('ff.shader 积木写桥的 spec 约定', async () => {
    const mod = await import('../src/blocks');
    const enableBlock = mod.SHADER_BLOCKS.blocks.find((b) => b.opcode === 'ff.shader.post.enable');
    const disableBlock = mod.SHADER_BLOCKS.blocks.find((b) => b.opcode === 'ff.shader.post.disableAll');
    expect(mod.SHADER_BLOCKS.id).toBe('ff.shader');
    expect(enableBlock?.spec).toBe('启用后处理 %SHADER');
    expect(enableBlock?.inputs?.SHADER.type).toBe('enum');
    expect(disableBlock?.spec).toBe('禁用全部后处理');
  });
});

describe('WGSL 路径', () => {
  it('node 环境无 WebGPU → detectWebGPU false、compileWGSL 可读错误', async () => {
    expect(detectWebGPU()).toBe(false);
    const result = await import('../src/compile/wgsl').then((m) => m.compileWGSL(null, '@fragment fn fs() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }'));
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.errors[0]?.message).toContain('WebGPU');
  });

  it('hashSource 稳定 + PipelineCache 内存降级', async () => {
    expect(hashSource('abc')).toBe(hashSource('abc'));
    expect(hashSource('abc')).not.toBe(hashSource('abd'));
    const cache = new PipelineCache();
    const entry = await cache.save('uniform float u_a;', 'ok');
    expect(entry.hash).toBe(hashSource('uniform float u_a;'));
    const hit = await cache.lookup('uniform float u_a;');
    expect(hit?.status).toBe('ok');
    expect(await cache.lookup('不同源')).toBeNull();
  });
});

describe('register / dispose', () => {
  it('注册面板贡献 + 积木类；卸载撤销', async () => {
    const hub = new RegistryHub();
    register({ hub });
    expect(hub.modules.has('module-shaders')).toBe(true);
    expect(hub.modules.state('module-shaders')).toBe('loaded');
    const panels = hub.modules.getContributions('panel');
    expect(panels.some((p) => p.component === 'edit.shaders')).toBe(true);
    expect(panels.some((p) => p.component === 'edit.materials')).toBe(true);
    expect(hub.blockClasses.classExists('ff.shader')).toBe(true);
    expect(hub.blockClasses.resolveOpcode('ff.shader.post.enable')?.def.spec).toContain('后处理');
    // 幂等重注册
    expect(() => register({ hub })).not.toThrow();

    dispose();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(hub.blockClasses.classExists('ff.shader')).toBe(false);
    expect(hub.modules.getContributions('panel').length).toBe(0);
    expect(hub.modules.state('module-shaders')).toBe('unloaded');
  });
});

// ---------- GPUDevice 单例服务（panel/gpu-device.ts，mock navigator.gpu） ----------

describe('GPUDevice 单例服务', () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  /** 替换全局 navigator（gpu 传 undefined = navigator 存在但无 WebGPU）。 */
  function mockNavigatorGpu(gpu: unknown): void {
    Object.defineProperty(globalThis, 'navigator', {
      value: gpu === undefined ? {} : { gpu },
      configurable: true,
      writable: true,
    });
  }

  function restoreNavigator(): void {
    if (navigatorDescriptor !== undefined) {
      Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }

  function makeDevice(lost?: Promise<unknown>): PanelGpuDevice {
    return {
      // 结构面 mock：createShaderModule 返回 compilationInfo 可用的最小模块
      createShaderModule: (d: { code: string }) => ({
        label: d.code.slice(0, 8),
        compilationInfo: async () => ({ messages: [] }),
      }),
      lost,
    };
  }

  function makeLost(): { promise: Promise<unknown>; resolve(reason: unknown): void } {
    let resolve!: (reason: unknown) => void;
    const promise = new Promise((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  const mockGpuSuccess = (device: PanelGpuDevice): void => {
    mockNavigatorGpu({ requestAdapter: async () => ({ requestDevice: async () => device }) });
  };
  const mockGpuAdapterNull = (): void => {
    mockNavigatorGpu({ requestAdapter: async () => null });
  };
  const mockGpuThrows = (): void => {
    mockNavigatorGpu({
      requestAdapter: async () => {
        throw new Error('适配器请求失败');
      },
    });
  };
  const mockGpuNoRequestAdapter = (): void => {
    mockNavigatorGpu({}); // navigator.gpu 存在但结构非法
  };

  beforeEach(() => {
    resetGpuDeviceForTest();
  });
  afterEach(() => {
    restoreNavigator();
    resetGpuDeviceForTest();
  });

  it('成功：idle → requesting → ready，幂等复用同一设备（模块级单例）', async () => {
    const device = makeDevice();
    mockGpuSuccess(device);
    expect(getGpuDeviceState().status).toBe('idle');
    const first = await initGpuDevice();
    expect(first.status).toBe('ready');
    expect(first.status === 'ready' && first.device).toBe(device);
    expect(isWgslCompilable(first)).toBe(true);
    expect(wgslDegradedNotice(first)).toBeNull();
    // 再次 init：直接复用单例（不重新请求 adapter）
    const again = await initGpuDevice();
    expect(again.status === 'ready' && again.device).toBe(device);
  });

  it('adapter 为 null / 抛错 / 结构非法 → failed（可重试），文案含「初始化失败」', async () => {
    mockGpuAdapterNull();
    const failed = await initGpuDevice();
    expect(failed.status).toBe('failed');
    expect(isWgslCompilable(failed)).toBe(false);
    expect(wgslDegradedNotice(failed)).toBe('WebGPU 设备初始化失败，WGSL 仅保存不编译');

    mockGpuThrows();
    expect((await retryGpuDevice()).status).toBe('failed');

    mockGpuNoRequestAdapter();
    expect((await retryGpuDevice()).status).toBe('failed');

    // 重试成功 → ready
    const device = makeDevice();
    mockGpuSuccess(device);
    const recovered = await retryGpuDevice();
    expect(recovered.status).toBe('ready');
    expect(recovered.status === 'ready' && recovered.device).toBe(device);
  });

  it('设备丢失（lost 结算）→ 清空单例 → lost，可重试拿到新设备', async () => {
    const lost = makeLost();
    mockGpuSuccess(makeDevice(lost.promise));
    const ready = await initGpuDevice();
    expect(ready.status).toBe('ready');
    lost.resolve({ reason: 'destroyed' });
    await lost.promise; // lost 结算微任务：服务监听先于测试注册，await 后状态已转移
    const lostState = getGpuDeviceState();
    expect(lostState.status).toBe('lost');
    expect(isWgslCompilable(lostState)).toBe(false);
    expect(wgslDegradedNotice(lostState)).toBe('WebGPU 设备已丢失，WGSL 仅保存不编译');
    // 重试 → 新设备就绪
    const next = makeDevice();
    mockGpuSuccess(next);
    const recovered = await retryGpuDevice();
    expect(recovered.status === 'ready');
    expect(recovered.status === 'ready' && recovered.device).toBe(next);
  });

  it('状态变化通知订阅方（面板 lost / failed 提示依赖）', async () => {
    const events: string[] = [];
    const unsubscribe = subscribeGpuDevice(() => events.push(getGpuDeviceState().status));
    const lost = makeLost();
    mockGpuSuccess(makeDevice(lost.promise));
    await initGpuDevice();
    lost.resolve('gone');
    await lost.promise;
    unsubscribe();
    expect(events).toEqual(['requesting', 'ready', 'lost']);
  });

  it('浏览器不支持 WebGPU（无 navigator.gpu）→ unsupported，重试仍 unsupported', async () => {
    mockNavigatorGpu(undefined);
    const unsupported = await initGpuDevice();
    expect(unsupported.status).toBe('unsupported');
    expect(isWgslCompilable(unsupported)).toBe(false);
    expect(wgslDegradedNotice(unsupported)).toBe('浏览器不支持 WebGPU：WGSL 仅保存不编译');
    expect(detectWebGPU()).toBe(false);
    expect((await retryGpuDevice()).status).toBe('unsupported');
  });

  it('无设备时编译按钮走仅保存路径：所有非 ready 态 isWgslCompilable=false 且有降级文案', () => {
    const notReady: GpuDeviceState[] = [
      { status: 'idle' },
      { status: 'requesting' },
      { status: 'unsupported' },
      { status: 'failed' },
      { status: 'lost' },
    ];
    for (const state of notReady) {
      expect(isWgslCompilable(state)).toBe(false);
      expect(wgslDegradedNotice(state)).not.toBeNull();
    }
    expect(isWgslCompilable({ status: 'ready', device: makeDevice() })).toBe(true);
    expect(wgslDegradedNotice({ status: 'ready', device: makeDevice() })).toBeNull();
  });
});
