/**
 * VM 执行语义测试（vitest，node 环境）。
 * 覆盖：绿旗启动、节奏（普通 1 块/帧、turbo 预算）、重复 x N、变量读写、
 * 广播并等待、克隆变量快照、stop 三态、warp 过程、跳出循环、
 * 缺失 opcode 行为、值语义（toNumber 等）入库存为断言。
 */
import {
  BlockClassRegistry,
  CORE_BLOCK_CLASSES,
  CORE_BLOCKS_MANIFEST,
  RegistryHub,
  VirtualMachine,
  createEmptyProjectDoc,
  isObjectNode,
  makeProcedureMutation,
  toBool,
  toNumber,
  toString,
  compareValues,
  equality,
  formatNumber,
  isNumericValue,
  type Block,
  type BlockClassDefinition,
  type ProjectDoc,
  type Script,
  type Value,
} from '@failfish-studio/core';
import { describe, expect, it } from 'vitest';

// ---------- 工具：工程与脚本搭建 ----------

/** 递归积木规格（输入槽支持嵌套报告器；branches 为 C 型子链） */
interface BlockSpec {
  opcode: string;
  literals?: Record<string, Value>;
  fields?: Record<string, string>;
  inputs?: Record<string, BlockSpec>;
  branches?: BlockSpec[][];
  mutation?: ReturnType<typeof makeProcedureMutation>;
}

let uid = 0;
function nid(): string {
  return `ff_blk_t${++uid}`;
}

function buildChain(specs: readonly BlockSpec[], blocks: Record<string, Block>): string | null {
  let top: string | null = null;
  let prev: Block | null = null;
  for (const spec of specs) {
    const block: Block = {
      id: nid(),
      opcode: spec.opcode,
      inputs: {},
      fields: spec.fields ?? {},
      literals: spec.literals ?? {},
      branches: [],
      next: null,
      mutation: spec.mutation ? structuredClone(spec.mutation) : undefined,
    };
    blocks[block.id] = block;
    for (const [name, inputSpec] of Object.entries(spec.inputs ?? {})) {
      if (inputSpec === undefined) continue;
      block.inputs[name] = buildChain([inputSpec], blocks);
    }
    for (const branch of spec.branches ?? []) {
      block.branches.push(buildChain(branch, blocks));
    }
    if (prev === null) top = block.id;
    else prev.next = block.id;
    prev = block;
  }
  return top;
}

function mountScript(doc: ProjectDoc, nodeId: string, specs: readonly BlockSpec[]): Script {
  const blocks: Record<string, Block> = {};
  const top = buildChain(specs, blocks);
  const script: Script = { id: `ff_scpt_t${++uid}`, x: 0, y: 0, top, blocks };
  doc.nodes[nodeId]!.scripts.push(script);
  return script;
}

function addVar(doc: ProjectDoc, id: string, value: Value, cloud = false): void {
  doc.variables.push({ id, name: id, cloud, value });
}

/** 搭建工程与 VM；prepare 在 loadDoc 之前执行（挂脚本/加变量/加广播） */
function makeVM(prepare?: (doc: ProjectDoc, nodeId: string) => void): {
  vm: VirtualMachine;
  doc: ProjectDoc;
  nodeId: string;
} {
  const doc = createEmptyProjectDoc('2d', 'VM 测试工程');
  const node = Object.values(doc.nodes).find(isObjectNode);
  if (node === undefined) throw new Error('测试工程缺少对象节点');
  prepare?.(doc, node.id);
  const hub = new RegistryHub();
  hub.registerBuiltinLibrary(CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES);
  const vm = new VirtualMachine({ classRegistry: hub.blockClasses });
  vm.loadDoc(doc);
  return { vm, doc, nodeId: node.id };
}

/** 驱动帧直到全部线程结束（每帧后让微任务冲刷，使 Promise 挂起的线程可恢复） */
async function drive(vm: VirtualMachine, maxFrames = 400, budget = 100): Promise<void> {
  for (let i = 0; i < maxFrames; i++) {
    vm.step(budget);
    await Promise.resolve();
    await Promise.resolve();
    if (vm.metrics.threadsAlive === 0) return;
  }
  throw new Error(`drive: ${maxFrames} 帧后仍有 ${vm.metrics.threadsAlive} 个线程存活`);
}

const FLAG: BlockSpec = { opcode: 'ff.event.start' };
const SET = (varId: string, value: Value): BlockSpec => ({
  opcode: 'ff.variable.set',
  fields: { VAR: varId },
  literals: { VALUE: value },
});
const READ = (varId: string): BlockSpec => ({ opcode: 'ff.variable.read', fields: { VAR: varId } });
const CHANGE = (varId: string, value: Value): BlockSpec => ({
  opcode: 'ff.variable.change',
  fields: { VAR: varId },
  literals: { VALUE: value },
});

// ---------- 绿旗与节奏 ----------

describe('绿旗启动与线程节奏', () => {
  it('greenFlag 启动 hat 为 ff.event.start 的脚本并发出 started 事件', async () => {
    const { vm } = makeVM((doc, nodeId) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, nodeId, [FLAG, SET('v1', 1)]);
    });
    const started: number[] = [];
    vm.events.on('started', (p) => started.push(p.at));
    vm.greenFlag();
    expect(vm.running).toBe(true);
    expect(vm.metrics.threadsAlive).toBe(1);
    await drive(vm);
    expect(started.length).toBe(1);
  });

  it('普通模式每线程每帧至多 1 个积木', () => {
    const doc = createEmptyProjectDoc('2d', '节奏测试');
    const node = Object.values(doc.nodes).find(isObjectNode)!;
    addVar(doc, 'v1', 0);
    mountScript(doc, node.id, [FLAG, SET('v1', 1), SET('v1', 2), SET('v1', 3)]);
    const hub = new RegistryHub();
    hub.registerBuiltinLibrary(CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES);
    const vm = new VirtualMachine({ classRegistry: hub.blockClasses });
    vm.loadDoc(doc);
    const nodeId = node.id;
    vm.greenFlag();
    vm.step(100);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
    vm.step(100);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(2);
    vm.step(100);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(3);
  });

  it('同一目标同一脚本重复启动 = 重启线程（Scratch 语义）', () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [FLAG, SET('v1', 1)]);
    });
    vm.greenFlag();
    expect(vm.metrics.threadsAlive).toBe(1);
    vm.greenFlag();
    expect(vm.metrics.threadsAlive).toBe(1);
  });

  it('startScript：无 hat 的脚本从顶块启动', async () => {
    const { vm, doc, nodeId } = makeVM((d, id) => {
      addVar(d, 'v1', 0);
      mountScript(d, id, [SET('v1', 7)]);
    });
    const script = doc.nodes[nodeId]!.scripts[0]!;
    vm.startScript(nodeId, script.id);
    await drive(vm);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(7);
  });
});

// ---------- 循环 ----------

describe('循环积木', () => {
  it('重复 x10：turbo 模式单帧预算内完成', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      vm_turboMount(doc, id);
    });
    vm.turbo = true;
    vm.greenFlag();
    vm.step(1000);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.x).toBe(50);
  });

  it('跳出循环：最近一层循环捕获，循环后继链继续执行', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      mountScript(doc, id, [
        FLAG,
        {
          opcode: 'ff.control.repeat',
          literals: { TIMES: 100 },
          branches: [[{ opcode: 'ff.object.changex', literals: { DX: 1 } }, { opcode: 'ff.control.break' }]],
        },
        { opcode: 'ff.object.changex', literals: { DX: 100 } },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.x).toBe(101);
  });
});

function vm_turboMount(doc: ProjectDoc, nodeId: string): void {
  mountScript(doc, nodeId, [
    FLAG,
    {
      opcode: 'ff.control.repeat',
      literals: { TIMES: 10 },
      branches: [[{ opcode: 'ff.object.changex', literals: { DX: 5 } }]],
    },
  ]);
}

// ---------- 变量与列表 ----------

describe('变量与列表', () => {
  it('set / change / read reporter 全链路', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      addVar(doc, 'v2', 0);
      mountScript(doc, id, [
        FLAG,
        SET('v1', 5),
        CHANGE('v1', 3),
        { opcode: 'ff.variable.set', fields: { VAR: 'v2' }, inputs: { VALUE: READ('v1') } },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    const target = vm.targets().find((t) => t.nodeId === nodeId)!;
    expect(target.getVar('v1')).toBe(8);
    expect(target.getVar('v2')).toBe(8);
  });

  it('change 对字符串数字按 toNumber 语义累加', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', '3');
      mountScript(doc, id, [FLAG, CHANGE('v1', 4)]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(7);
  });

  it('列表 添加/替换/长度（数字字面量索引 + 输入槽报告器求值）', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      doc.lists.push({ id: 'l1', name: '清单', items: ['a'] });
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [
        FLAG,
        { opcode: 'ff.variable.list.add', fields: { LIST: 'l1' }, literals: { ITEM: 'b' } },
        // 数字字面量索引路径（1 基，四舍五入）
        { opcode: 'ff.variable.list.replace', fields: { LIST: 'l1' }, literals: { INDEX: 1, ITEM: 'z' } },
        {
          opcode: 'ff.variable.set',
          fields: { VAR: 'v1' },
          inputs: { VALUE: { opcode: 'ff.variable.list.length', fields: { LIST: 'l1' } } },
        },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    const target = vm.targets().find((t) => t.nodeId === nodeId)!;
    expect(target.getList('l1')).toEqual(['z', 'b']);
    expect(target.getVar('v1')).toBe(2);
  });

  it('已知缺陷：枚举索引标签（fields.INDEX）被默认值注入 args 视为 NaN → 列表项替换 no-op（记录待修复）', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      doc.lists.push({ id: 'l1', name: '清单', items: ['a'] });
      mountScript(doc, id, [
        FLAG,
        // 编辑器把枚举选择存于 fields.INDEX；sequencer 的 applyInputDefaults
        // 又把 spec.default（'第 1 项'）注入 args.INDEX，resolveListIndex 先按字面量
        // 数字解析 → NaN → 不替换。当前行为如实断言（修复后应更新本用例）。
        { opcode: 'ff.variable.list.replace', fields: { LIST: 'l1', INDEX: '第 1 项' }, literals: { ITEM: 'z' } },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getList('l1')).toEqual(['a']);
  });
});

// ---------- 广播 ----------

describe('广播', () => {
  it('broadcast 在全部存活目标（本体 + 克隆）上启动对应 hat', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      doc.broadcasts.push({ id: 'b1', name: 'ping' });
      addVar(doc, 'hits', 0);
      mountScript(doc, id, [
        { opcode: 'ff.event.broadcast', fields: { BROADCAST: 'b1' } },
        CHANGE('hits', 1),
      ]);
    });
    vm.createCloneOf(nodeId); // 克隆与本体都存活
    vm.broadcast('ping'); // 按名称广播（id 与名称都可解析）
    vm.turbo = true;
    await drive(vm, 50);
    const base = vm.targets().find((t) => t.nodeId === nodeId && !t.isClone)!;
    const clone = vm.targets().find((t) => t.isClone)!;
    // 本体写全局存储；克隆写自己的快照副本（各自 +1）
    expect(base.getVar('hits')).toBe(1);
    expect(clone.getVar('hits')).toBe(1);
  });

  it('广播并等待：接收线程结束后调用方才继续', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      const sceneId = doc.rootScenes[0]!;
      doc.broadcasts.push({ id: 'b_go', name: 'go' });
      addVar(doc, 'flag', 0);
      addVar(doc, 'done', 0);
      mountScript(doc, sceneId, [{ opcode: 'ff.event.broadcast', fields: { BROADCAST: 'b_go' } }, SET('flag', 1)]);
      mountScript(doc, id, [
        FLAG,
        { opcode: 'ff.event.broadcast.wait', fields: { BROADCAST: 'b_go' } },
        SET('done', 1),
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    const target = vm.targets().find((t) => t.nodeId === nodeId)!;
    expect(target.getVar('flag')).toBe(1);
    expect(target.getVar('done')).toBe(1);
  });

  it('无接收方：广播并等待立即 resolve；不等待版返回 void', async () => {
    const { vm } = makeVM((doc) => {
      doc.broadcasts.push({ id: 'b_x', name: 'x' });
    });
    await expect(vm.broadcast('x', true)).resolves.toBeUndefined();
    expect(vm.broadcast('x')).toBeUndefined();
  });
});

// ---------- 克隆 ----------

describe('克隆', () => {
  it('克隆持有创建时的变量快照，此后独立演化', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 1);
      mountScript(doc, id, [FLAG, { opcode: 'ff.control.clone', fields: { TARGET: '自己' } }, SET('v1', 2)]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    const base = vm.targets().find((t) => t.nodeId === nodeId && !t.isClone)!;
    const clone = vm.targets().find((t) => t.isClone)!;
    expect(clone).toBeDefined();
    expect(clone.cloneOf).toBe(base.id);
    expect(clone.getVar('v1')).toBe(1); // 快照值
    expect(base.getVar('v1')).toBe(2); // 本体独立演化
  });

  it('克隆继承位置；stop all 清空克隆并置 running=false', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      mountScript(doc, id, [
        FLAG,
        { opcode: 'ff.object.changex', literals: { DX: 7 } },
        { opcode: 'ff.control.clone', fields: { TARGET: '自己' } },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.isClone)!.x).toBe(7);
    vm.stopAll();
    expect(vm.targets().some((t) => t.isClone)).toBe(false);
    expect(vm.running).toBe(false);
  });
});

// ---------- stop 三态 ----------

describe('stop 三态', () => {
  it('「全部」：全部线程终止、克隆删除、running=false、stopped(stop-all) 事件', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [
        FLAG,
        SET('v1', 1),
        { opcode: 'ff.control.stop', fields: { STOP: '全部' } },
        SET('v1', 2),
      ]);
    });
    const reasons: string[] = [];
    vm.events.on('stopped', (p) => reasons.push(p.reason));
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
    expect(vm.running).toBe(false);
    expect(reasons).toEqual(['stop-all']);
  });

  it('「这个脚本」：仅当前线程终止，运行态保持', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [
        FLAG,
        SET('v1', 1),
        { opcode: 'ff.control.stop', fields: { STOP: '这个脚本' } },
        SET('v1', 2),
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
    expect(vm.running).toBe(true);
  });

  it('「这个对象」：该节点全部线程连带终止', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'a', 0);
      addVar(doc, 'b', 0);
      mountScript(doc, id, [FLAG, SET('a', 1), { opcode: 'ff.control.stop', fields: { STOP: '这个对象' } }]);
      mountScript(doc, id, [
        FLAG,
        {
          opcode: 'ff.control.repeat',
          literals: { TIMES: 50 },
          branches: [[{ opcode: 'ff.object.changex', literals: { DX: 0 } }]],
        },
        SET('b', 1),
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 200);
    const target = vm.targets().find((t) => t.nodeId === nodeId)!;
    expect(target.getVar('a')).toBe(1);
    expect(target.getVar('b')).toBe(0);
  });
});

// ---------- 过程 / warp ----------

describe('自定义过程与 warp', () => {
  it('过程定义 + 调用 + 参数传递（argument reporter 读当前帧参数）', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      const define = makeProcedureMutation('走 n 步', ['n'], ['arg_n'], false);
      // 定义体：x 增加 (argument n)
      mountScript(doc, id, [
        { opcode: 'procedures.define', mutation: define },
        {
          opcode: 'ff.object.changex',
          inputs: { DX: { opcode: 'procedures.argument', fields: { NAME: 'n' } } },
        },
      ]);
      const call = makeProcedureMutation('走 n 步', ['n'], ['arg_n'], false);
      mountScript(doc, id, [FLAG, { opcode: 'procedures.call', mutation: call, literals: { arg_n: 32 } }]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.x).toBe(32);
  });

  it('warp 过程：普通模式下一帧预算内跑完内部循环', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      const warp = makeProcedureMutation('跑十步', [], [], true);
      mountScript(doc, id, [
        { opcode: 'procedures.define', mutation: warp },
        {
          opcode: 'ff.control.repeat',
          literals: { TIMES: 10 },
          branches: [[{ opcode: 'ff.object.changex', literals: { DX: 1 } }]],
        },
      ]);
      mountScript(doc, id, [FLAG, { opcode: 'procedures.call', mutation: { ...warp } }]);
    });
    vm.greenFlag();
    for (let i = 0; i < 10 && vm.metrics.threadsAlive > 0; i++) {
      vm.step(100);
    }
    expect(vm.metrics.threadsAlive).toBe(0);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.x).toBe(10);
  });

  it('调用不存在的过程：安静跳过，后继链继续', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      const missing = makeProcedureMutation('不存在的过程', [], [], false);
      mountScript(doc, id, [FLAG, { opcode: 'procedures.call', mutation: missing }, SET('v1', 1)]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
  });
});

// ---------- 缺失 opcode ----------

describe('缺失 opcode', () => {
  it('解析失败：记录 missingOpcodes、发一次事件、线程安静终止', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [
        FLAG,
        { opcode: 'ff.library.ghost' },
        { opcode: 'ff.library.ghost' },
        SET('v1', 1),
      ]);
    });
    const missingSeen: string[] = [];
    vm.events.on('missing-opcode', (p) => missingSeen.push(p.opcode));
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.missingOpcodes.has('ff.library.ghost')).toBe(true);
    expect(missingSeen).toEqual(['ff.library.ghost']); // 每 opcode 仅提示一次
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(0); // 后继不执行
  });

  it('输入槽中的缺失报告器：安静取 0，线程继续', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', -1);
      mountScript(doc, id, [
        FLAG,
        {
          opcode: 'ff.variable.set',
          fields: { VAR: 'v1' },
          inputs: { VALUE: { opcode: 'ff.library.missing.reporter' } },
        },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(0);
    expect(vm.missingOpcodes.has('ff.library.missing.reporter')).toBe(true);
  });

  it('非报告器插入输入槽（装配错误）：按缺失处理取 0，不崩溃', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', -1);
      mountScript(doc, id, [
        FLAG,
        {
          opcode: 'ff.variable.set',
          fields: { VAR: 'v1' },
          inputs: { VALUE: { opcode: 'ff.control.forever' } },
        },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(0);
    expect(vm.missingOpcodes.has('ff.control.forever')).toBe(true);
  });
});

// ---------- 按键 / 设置 ----------

describe('按键与工程设置', () => {
  it('setKeyPressed 触发 key hat；键名归一化；「任意」匹配任意键', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [{ opcode: 'ff.event.key', fields: { KEY: '空格' } }, SET('v1', 1)]);
      mountScript(doc, id, [{ opcode: 'ff.event.key', fields: { KEY: '任意' } }, SET('v1', 2)]);
    });
    vm.turbo = true;
    // 引擎 InputTracker 已把 DOM ' ' 归一化为 '空格' 后传入 VM
    vm.setKeyPressed('空格', true);
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(2);
    expect(vm.keyPressed('空格')).toBe(true);
    expect(vm.keyPressed('任意')).toBe(true);
    // DOM 方向键名归一化：'ArrowUp' / 'arrowup' → '↑'
    vm.setKeyPressed('ArrowUp', true);
    expect(vm.keyPressed('↑')).toBe(true);
    vm.setKeyPressed('空格', false);
    expect(vm.keyPressed('空格')).toBe(false);
    expect(vm.keyPressed('任意')).toBe(true); // ↑ 仍按住
    vm.setKeyPressed('arrowup', false);
    expect(vm.keyPressed('任意')).toBe(false);
  });

  it('stageWidth/stageHeight 取文档设置；loadDoc 重置指针状态', () => {
    const { vm, doc } = makeVM();
    doc.settings.stageWidth = 960;
    doc.settings.stageHeight = 720;
    vm.loadDoc(doc);
    expect(vm.stageWidth).toBe(960);
    expect(vm.stageHeight).toBe(720);
    vm.setPointerDown(true);
    expect(vm.pointerDown).toBe(true);
    vm.loadDoc(doc);
    expect(vm.pointerDown).toBe(false);
  });

  it('loadDoc 重建：变量回默认值、克隆与线程清空', async () => {
    const { vm, doc, nodeId } = makeVM((doc2, id) => {
      addVar(doc2, 'v1', 5);
      mountScript(doc2, id, [
        FLAG,
        SET('v1', 99),
        { opcode: 'ff.control.clone', fields: { TARGET: '自己' } },
      ]);
    });
    vm.turbo = true;
    vm.greenFlag();
    await drive(vm, 50);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(99);
    vm.loadDoc(doc);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(5);
    expect(vm.targets().some((t) => t.isClone)).toBe(false);
    expect(vm.metrics.threadsAlive).toBe(0);
    expect(vm.running).toBe(false);
  });
});

// ---------- 调试器 ----------

describe('调试器', () => {
  it('断点挂起线程，stepOnce 逐块放行', async () => {
    const { vm, doc, nodeId } = makeVM((d, id) => {
      addVar(d, 'v1', 0);
      mountScript(d, id, [FLAG, SET('v1', 1), SET('v1', 2)]);
    });
    const script = doc.nodes[nodeId]!.scripts[0]!;
    const first = script.blocks[script.top!]!.next!;
    vm.breakpoints.add(first);
    vm.greenFlag();
    vm.step(100); // 断点块前挂起
    expect(vm.metrics.threadsAlive).toBe(1);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(0);
    vm.stepOnce(); // 放行断点块
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
    vm.stepOnce();
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(2);
  });

  it('pause 期间 step 不推进线程；resume 后恢复', async () => {
    const { vm, nodeId } = makeVM((doc, id) => {
      addVar(doc, 'v1', 0);
      mountScript(doc, id, [FLAG, SET('v1', 1), SET('v1', 2)]);
    });
    vm.greenFlag();
    vm.step(100);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
    vm.pause();
    vm.step(100);
    vm.step(100);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(1);
    vm.resume();
    vm.step(100);
    expect(vm.targets().find((t) => t.nodeId === nodeId)!.getVar('v1')).toBe(2);
  });
});

// ---------- 注册防呆 ----------

describe('类库注册防呆（registry 强制）', () => {
  it('报告器必须提供 evaluate；执行块必须提供 run', () => {
    const registry = new BlockClassRegistry();
    const badReporter: BlockClassDefinition = {
      id: 't.bad.reporter',
      label: '坏报告器',
      blocks: [{ opcode: 't.bad.op', shape: 'reporter', spec: 'x' }],
    };
    expect(() => registry.registerClass(badReporter)).toThrow(/必须提供 evaluate/);
    const badStack: BlockClassDefinition = {
      id: 't.bad.stack',
      label: '坏执行块',
      blocks: [{ opcode: 't.bad.op2', shape: 'stack', spec: 'x' }],
    };
    expect(() => registry.registerClass(badStack)).toThrow(/必须提供 run/);
  });
});

// ---------- 值语义（入库存为断言） ----------

describe('值语义（vm/values）', () => {
  it('toNumber：布尔→0/1、空串→0、可解析字符串、不可解析为 NaN', () => {
    expect(toNumber(3.5)).toBe(3.5);
    expect(toNumber(true)).toBe(1);
    expect(toNumber(false)).toBe(0);
    expect(toNumber('')).toBe(0);
    expect(toNumber('  3.5 ')).toBe(3.5);
    expect(toNumber('abc')).toBeNaN();
    expect(toNumber('-2')).toBe(-2);
  });

  it('toString / formatNumber：整数化显示与浮点误差保留', () => {
    expect(toString(true)).toBe('true');
    expect(toString(false)).toBe('false');
    expect(toString(2)).toBe('2');
    expect(toString(0.5)).toBe('0.5');
    expect(toString(2.0000000001)).toBe('2');
    expect(toString(0.30000000000000004)).toBe('0.30000000000000004');
    expect(formatNumber(Number.NaN)).toBe('NaN');
    expect(formatNumber(Infinity)).toBe('Infinity');
    expect(formatNumber(-Infinity)).toBe('-Infinity');
  });

  it('toBool：仅字符串 true（不区分大小写）为真；数字 0/NaN 为假', () => {
    expect(toBool(true)).toBe(true);
    expect(toBool('true')).toBe(true);
    expect(toBool('TRUE')).toBe(true);
    expect(toBool('True')).toBe(true);
    expect(toBool('1')).toBe(false);
    expect(toBool(1)).toBe(true);
    expect(toBool(0)).toBe(false);
    expect(toBool(Number.NaN)).toBe(false);
  });

  it('compareValues / equality / isNumericValue：数字优先、字符串不区分大小写', () => {
    expect(compareValues('10', 10)).toBe(0);
    expect(compareValues('9', 10)).toBe(-1);
    expect(compareValues('abc', 'ABD')).toBe(-1);
    expect(equality('abc', 'ABC')).toBe(true);
    expect(equality('10', 10)).toBe(true);
    expect(isNumericValue('12.5')).toBe(true);
    expect(isNumericValue('')).toBe(false);
    expect(isNumericValue(true)).toBe(false);
  });
});
