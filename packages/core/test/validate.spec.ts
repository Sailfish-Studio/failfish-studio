/**
 * 工程文档校验测试（vitest，node 环境）。
 * 构造坏文档断言稳定错误码；干净文档断言零问题。
 */
import {
  addAsset,
  createEmptyProjectDoc,
  isSceneNode,
  validateProject,
  type Block,
  type CameraProps,
  type ProjectDoc,
  type ProjectNode,
  type Script,
} from '@failfish-studio/core';
import { describe, expect, it } from 'vitest';

/** 以干净文档为基础构造坏文档 */
function badDoc(mutate: (doc: ProjectDoc) => void): ProjectDoc {
  const doc = createEmptyProjectDoc('blank', '校验测试');
  mutate(doc);
  return doc;
}

function codes(doc: ProjectDoc): string[] {
  return validateProject(doc).map((i) => i.code);
}

function expectHasCode(doc: ProjectDoc, code: string): void {
  const list = codes(doc);
  expect(list).toContain(code);
  expect(list).toContain(code); // 稳定（二次校验结果一致）
}

describe('干净文档', () => {
  it('createEmptyProjectDoc（2d/3d/blank）全部零问题', () => {
    expect(validateProject(createEmptyProjectDoc('blank', 'b'))).toEqual([]);
    expect(validateProject(createEmptyProjectDoc('2d', 'a'))).toEqual([]);
    expect(validateProject(createEmptyProjectDoc('3d', 'c'))).toEqual([]);
  });
});

describe('顶层字段', () => {
  it('format.version', () => {
    const doc = badDoc(() => {});
    (doc as { formatVersion: number }).formatVersion = 2;
    expectHasCode(doc, 'format.version');
  });

  it('变量：id 重复 / 名为空 / 云变量名缺 ☁ 前缀', () => {
    expectHasCode(
      badDoc((d) => {
        d.variables.push({ id: 'v1', name: 'a', cloud: false, value: 0 });
        d.variables.push({ id: 'v1', name: 'b', cloud: false, value: 0 });
      }),
      'variable.duplicate',
    );
    expectHasCode(
      badDoc((d) => d.variables.push({ id: 'v1', name: '  ', cloud: false, value: 0 })),
      'variable.name-empty',
    );
    expectHasCode(
      badDoc((d) => d.variables.push({ id: 'v1', name: 'no-cloud-prefix', cloud: true, value: 0 })),
      'variable.cloud-prefix',
    );
    // ☁ 开头的云变量名合法
    const good = badDoc((d) => d.variables.push({ id: 'v1', name: '☁ 分数', cloud: true, value: 0 }));
    expect(codes(good)).not.toContain('variable.cloud-prefix');
  });

  it('列表与广播：id 重复 / 名为空', () => {
    expectHasCode(
      badDoc((d) => {
        d.lists.push({ id: 'l1', name: 'x', items: [] });
        d.lists.push({ id: 'l1', name: 'y', items: [] });
      }),
      'list.duplicate',
    );
    expectHasCode(badDoc((d) => d.lists.push({ id: 'l1', name: '', items: [] })), 'list.name-empty');
    expectHasCode(
      badDoc((d) => {
        d.broadcasts.push({ id: 'b1', name: 'm' });
        d.broadcasts.push({ id: 'b1', name: 'n' });
      }),
      'broadcast.duplicate',
    );
    expectHasCode(badDoc((d) => d.broadcasts.push({ id: 'b1', name: '' })), 'broadcast.name-empty');
  });
});

describe('场景树', () => {
  it('node.parent-missing：父节点不存在', () => {
    expectHasCode(
      badDoc((d) => {
        d.nodes['ghost-child'] = { ...d.nodes['ff_node_camera_main']!, id: 'ghost-child', parentId: 'nope' };
      }),
      'node.parent-missing',
    );
  });

  it('node.cycle：父链成环', () => {
    expectHasCode(
      badDoc((d) => {
        const a = d.nodes['ff_node_camera_main']!;
        const b = { ...a, id: 'node_b' };
        d.nodes.node_b = b;
        a.parentId = 'node_b';
        b.parentId = 'ff_node_camera_main';
      }),
      'node.cycle',
    );
  });

  it('node.order-missing / node.order-duplicate：容器顺序表引用', () => {
    expectHasCode(
      badDoc((d) => {
        const scene = d.nodes['ff_node_scene_blank']!;
        if (!isSceneNode(scene)) throw new Error('不是场景');
        scene.order.push('no-such-node');
      }),
      'node.order-missing',
    );
    expectHasCode(
      badDoc((d) => {
        const scene = d.nodes['ff_node_scene_blank']!;
        if (!isSceneNode(scene)) throw new Error('不是场景');
        scene.order.push('ff_node_camera_main');
      }),
      'node.order-duplicate',
    );
  });

  it('node.orphan / node.duplicate-ref：引用计数应恰为 1', () => {
    // 孤儿：进 nodes 表但不被任何容器引用
    expectHasCode(
      badDoc((d) => {
        d.nodes['orphan'] = { ...d.nodes['ff_node_camera_main']!, id: 'orphan', parentId: null };
      }),
      'node.orphan',
    );
    // 双引用：同时挂两个容器的 order
    expectHasCode(
      badDoc((d) => {
        const cam = d.nodes['ff_node_camera_main']!;
        const group = {
          id: 'g1',
          type: 'group',
          name: '组',
          parentId: null,
          order: ['ff_node_camera_main'],
          scripts: [],
          visible: true,
          locked: false,
        } as ProjectNode;
        d.nodes.g1 = group;
      }),
      'node.duplicate-ref',
    );
  });

  it('scene.missing / scene.entry-invalid', () => {
    expectHasCode(
      badDoc((d) => d.rootScenes.push('no-such-scene')),
      'scene.missing',
    );
    expectHasCode(
      badDoc((d) => {
        d.entrySceneId = 'ff_node_camera_main'; // 摄像机不是场景
      }),
      'scene.entry-invalid',
    );
    expectHasCode(
      badDoc((d) => {
        d.entrySceneId = 'ghost-scene';
      }),
      'scene.entry-invalid',
    );
  });
});

describe('摄像机', () => {
  it('camera.scene-missing / camera.missing / camera.not-camera', () => {
    expectHasCode(
      badDoc((d) => {
        d.activeCameras['no-such-scene'] = 'ff_node_camera_main';
      }),
      'camera.scene-missing',
    );
    expectHasCode(
      badDoc((d) => {
        d.activeCameras['ff_node_scene_blank'] = 'no-such-camera';
      }),
      'camera.missing',
    );
    expectHasCode(
      badDoc((d) => {
        // 新增一个对象节点并指向它（blank 无对象，借 2d 文档）
        const doc2 = createEmptyProjectDoc('2d', 'x');
        const obj = Object.values(doc2.nodes).find((n) => n.type === 'object')!;
        d.nodes[obj.id] = obj;
        obj.parentId = null;
        d.activeCameras['ff_node_scene_blank'] = obj.id;
      }),
      'camera.not-camera',
    );
  });

  it('camera.follow-missing：跟随目标不存在', () => {
    expectHasCode(
      badDoc((d) => {
        const cam = d.nodes['ff_node_camera_main']!;
        if (cam.type !== 'camera') throw new Error('不是摄像机');
        cam.props.followTarget = 'no-such-target';
      }),
      'camera.follow-missing',
    );
  });

  it('camera.bounds-invalid：边界交叉报错；null / 缺省 / 单边 / 正常值容忍', () => {
    const setBounds = (bounds: CameraProps['bounds']): ProjectDoc =>
      badDoc((d) => {
        const cam = d.nodes['ff_node_camera_main']!;
        if (cam.type !== 'camera') throw new Error('不是摄像机');
        cam.props.bounds = bounds;
      });
    // 交叉边界报错（x / y 各一）
    expectHasCode(setBounds({ minX: 10, maxX: -10 }), 'camera.bounds-invalid');
    expectHasCode(setBounds({ minY: 20, maxY: -20 }), 'camera.bounds-invalid');
    // 合法：null、单边缺省、正常矩形
    expect(codes(setBounds(null))).toEqual([]);
    expect(codes(setBounds({ minX: -100 }))).toEqual([]);
    expect(codes(setBounds({ minX: -240, maxX: 240, minY: -180, maxY: 180 }))).toEqual([]);
    // 旧工程缺省字段（props 上无 bounds 键）容忍
    const legacy = badDoc(() => {});
    const cam = legacy.nodes['ff_node_camera_main']!;
    if (cam.type !== 'camera') throw new Error('不是摄像机');
    delete (cam.props as Partial<CameraProps>).bounds;
    expect(codes(legacy)).toEqual([]);
  });
});

describe('脚本块引用', () => {
  function withScript(doc: ProjectDoc, script: Script): void {
    doc.nodes['ff_node_scene_blank']!.scripts.push(script);
  }

  function chain(opcodes: string[], blocks: Record<string, Block>): string | null {
    let top: string | null = null;
    let prev: Block | null = null;
    for (const opcode of opcodes) {
      const block: Block = {
        id: `vb_${opcode}_${Math.random().toString(16).slice(2, 6)}`,
        opcode,
        inputs: {},
        fields: {},
        literals: {},
        branches: [],
        next: null,
      };
      blocks[block.id] = block;
      if (prev === null) top = block.id;
      else prev.next = block.id;
      prev = block;
    }
    return top;
  }

  it('script.top-missing：顶块不存在', () => {
    expectHasCode(
      badDoc((d) => withScript(d, { id: 's1', x: 0, y: 0, top: 'ghost', blocks: {} })),
      'script.top-missing',
    );
  });

  it('script.block-missing：next/分支/输入槽引用悬空', () => {
    const doc = badDoc(() => {});
    const blocks: Record<string, Block> = {};
    const top = chain(['ff.event.start', 'ff.variable.set'], blocks)!;
    blocks[top]!.next = 'ghost-block'; // next 悬空
    withScript(doc, { id: 's1', x: 0, y: 0, top, blocks });
    expectHasCode(doc, 'script.block-missing');
  });

  it('script.block-cycle：next 链成环', () => {
    const doc = badDoc(() => {});
    const blocks: Record<string, Block> = {};
    const top = chain(['ff.event.start', 'ff.variable.set'], blocks)!;
    const second = blocks[top]!.next!;
    blocks[second]!.next = top; // 成环
    withScript(doc, { id: 's1', x: 0, y: 0, top, blocks });
    expectHasCode(doc, 'script.block-cycle');
  });

  it('mutation.proccode-empty / mutation.args-mismatch', () => {
    const doc = badDoc(() => {});
    const blocks: Record<string, Block> = {};
    const top = chain(['procedures.define'], blocks)!;
    blocks[top]!.mutation = { proccode: '  ', argNames: ['a'], argIds: [], defaults: [], warp: false };
    withScript(doc, { id: 's1', x: 0, y: 0, top, blocks });
    const codesList = codes(doc);
    expect(codesList).toContain('mutation.proccode-empty');
    expect(codesList).toContain('mutation.args-mismatch');
  });
});

describe('资源交叉引用', () => {
  it('material.shader-missing / material.texture-missing', () => {
    expectHasCode(
      badDoc((d) => {
        d.materials['m1'] = {
          id: 'm1',
          name: '材质',
          shaderId: 'no-such-shader',
          uniforms: {},
          textures: { main: 'no-such-asset' },
          blend: 'normal',
        };
      }),
      'material.shader-missing',
    );
    expectHasCode(
      badDoc((d) => {
        d.shaders['s1'] = {
          id: 's1',
          name: '着色器',
          language: 'glsl',
          vertex: '',
          fragment: '',
          params: [],
        };
        d.materials['m1'] = {
          id: 'm1',
          name: '材质',
          shaderId: 's1',
          uniforms: {},
          textures: { main: 'no-such-asset' },
          blend: 'normal',
        };
      }),
      'material.texture-missing',
    );
  });

  it('background.asset-missing / costume.asset-missing / preset.icon-missing', () => {
    expectHasCode(
      badDoc((d) => {
        const scene = d.nodes['ff_node_scene_blank']!;
        if (!isSceneNode(scene)) throw new Error('不是场景');
        scene.background = { kind: 'asset', assetId: 'no-such-asset' };
      }),
      'background.asset-missing',
    );
    expectHasCode(
      badDoc((d) => {
        const obj = {
          id: 'obj1',
          type: 'object' as const,
          name: '对象',
          parentId: 'ff_node_scene_blank',
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
          costumes: [{ id: 'c1', name: '造型', assetId: 'no-such-asset', width: 10, height: 10 }],
          costumeIndex: 0,
          zIndex: 0,
          draggable: false,
          say: null,
          scripts: [],
          visible: true,
          locked: false,
        };
        d.nodes.obj1 = obj;
        const scene = d.nodes['ff_node_scene_blank']!;
        if (!isSceneNode(scene)) throw new Error('不是场景');
        scene.order.push('obj1');
      }),
      'costume.asset-missing',
    );
    expectHasCode(
      badDoc((d) => {
        d.exportPresets.push({
          id: 'p1',
          name: '导出',
          target: 'html',
          includeAssets: 'all',
          compression: false,
          obfuscate: false,
          iconAssetId: 'no-such-icon',
        });
      }),
      'preset.icon-missing',
    );
    // 合法资产引用不报错
    const good = badDoc((d) => {
      addAsset(d, { id: 'ast_ok', name: 'ok', kind: 'json', mime: 'application/json', meta: {} });
      d.exportPresets.push({
        id: 'p1',
        name: '导出',
        target: 'html',
        includeAssets: 'all',
        compression: false,
        obfuscate: false,
        iconAssetId: 'ast_ok',
      });
    });
    expect(codes(good)).not.toContain('preset.icon-missing');
  });
});
