/**
 * 积木类注册表（运行时类数据库）：
 * - 类名全局注册，可被其他库/脚本/模板按名引用与继承
 * - 单继承，子类覆写父类成员积木（按 opcode）
 * - 父类未注册时进入 pending（可读提示），父类注册后自动恢复
 * - 定义与执行逻辑一起注册（缺 run/evaluate 直接拒绝）
 * - 缺失类不崩溃：opcode 不可解析时由 VM 标记缺失并提示安装对应类库
 */
import type { BlockClassDefinition, BlockDefinition } from './types';

export interface ResolvedBlockClass {
  readonly def: BlockClassDefinition;
  /** opcode → 定义（继承链展平，子类覆写父类） */
  readonly blocks: ReadonlyMap<string, BlockDefinition>;
  /** opcode → 定义所在类 id */
  readonly owners: ReadonlyMap<string, string>;
  /** 继承链（根在前，自身在尾） */
  readonly chain: readonly BlockClassDefinition[];
}

/** 因依赖类库缺失而暂时无法注册的类 */
export interface PendingClass {
  readonly def: BlockClassDefinition;
  readonly moduleId: string;
  readonly missingParent: string;
}

export class BlockClassRegistry {
  private defs = new Map<string, BlockClassDefinition>();
  private owners = new Map<string, string>();
  private resolved = new Map<string, ResolvedBlockClass>();
  private pending = new Map<string, PendingClass>();
  /** opcode → 最派生的类 id（热路径索引） */
  private opcodeIndex = new Map<string, string>();

  registerClass(def: BlockClassDefinition, moduleId = 'builtin'): void {
    if (this.defs.has(def.id)) {
      throw new Error(`积木类 id 冲突: ${def.id}`);
    }
    this.validateDef(def);
    if (def.extends && !this.defs.has(def.extends)) {
      // 依赖类库尚未注册：挂起等待，由 missingClasses() 提供可读提示
      this.pending.set(def.id, { def, moduleId, missingParent: def.extends });
      return;
    }
    this.doRegister(def, moduleId);
  }

  private validateDef(def: BlockClassDefinition): void {
    if (def.extends === def.id) throw new Error(`积木类 ${def.id} 不能继承自己`);
    const opcodes = new Set<string>();
    for (const block of def.blocks) {
      if (!block.opcode) throw new Error(`积木类 ${def.id} 存在无 opcode 的积木`);
      if (opcodes.has(block.opcode)) {
        throw new Error(`积木类 ${def.id} 内部 opcode 重复: ${block.opcode}`);
      }
      opcodes.add(block.opcode);
      // 定义与执行逻辑一致性：不允许只注册类不注册执行逻辑
      if (block.shape === 'reporter' || block.shape === 'boolean') {
        if (typeof block.evaluate !== 'function') {
          throw new Error(`积木 ${block.opcode} 是 ${block.shape}，必须提供 evaluate`);
        }
      } else if (!block.hidden && block.opcode !== 'procedures_definition') {
        if (typeof block.run !== 'function') {
          throw new Error(`积木 ${block.opcode} 是 ${block.shape}，必须提供 run`);
        }
      }
    }
    // 全局 opcode 冲突：本类自有 opcode 不得与其他类冲突（覆写父类除外）
    if (def.extends) {
      for (const block of def.blocks) {
        const owner = this.opcodeIndex.get(block.opcode);
        if (owner !== undefined && !this.inheritsFrom(owner, def.extends) && owner !== def.extends) {
          throw new Error(
            `opcode 冲突: ${block.opcode} 已由类 ${owner} 注册（${def.id} 只能覆写 ${def.extends} 继承链上的积木）`,
          );
        }
      }
    } else {
      for (const block of def.blocks) {
        const owner = this.opcodeIndex.get(block.opcode);
        if (owner !== undefined) {
          throw new Error(`opcode 冲突: ${block.opcode} 已由类 ${owner} 注册`);
        }
      }
    }
  }

  private inheritsFrom(classId: string, ancestorId: string): boolean {
    let cursor: string | undefined = classId;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor)) {
      guard.add(cursor);
      if (cursor === ancestorId) return true;
      cursor = this.defs.get(cursor)?.extends;
    }
    return false;
  }

  private doRegister(def: BlockClassDefinition, moduleId: string): void {
    this.defs.set(def.id, def);
    this.owners.set(def.id, moduleId);
    this.pending.delete(def.id);
    // 展平继承链（根在前），逐层覆写
    const chain: BlockClassDefinition[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined = def.id;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const current = this.defs.get(cursor);
      if (!current) break;
      chain.unshift(current);
      cursor = current.extends;
      if (cursor && seen.has(cursor)) {
        throw new Error(`积木类继承链出现循环: ${def.id}`);
      }
    }
    const blocks = new Map<string, BlockDefinition>();
    const owners = new Map<string, string>();
    for (const cls of chain) {
      for (const block of cls.blocks) {
        blocks.set(block.opcode, block);
        owners.set(block.opcode, cls.id);
      }
    }
    this.resolved.set(def.id, { def, blocks, owners, chain });
    // 本类自有 opcode 占据全局索引（覆写父类的指向最派生类）
    for (const block of def.blocks) this.opcodeIndex.set(block.opcode, def.id);
    this.resolvePendingWaitingFor(def.id);
  }

  private resolvePendingWaitingFor(classId: string): void {
    for (const [id, p] of [...this.pending]) {
      if (p.def.extends === classId) {
        this.pending.delete(id);
        try {
          this.registerClass(p.def, p.moduleId);
        } catch (err) {
          // 恢复失败：重新挂起并记录真实原因
          this.pending.set(id, {
            def: p.def,
            moduleId: p.moduleId,
            missingParent: `${classId}（注册失败: ${err instanceof Error ? err.message : String(err)}）`,
          });
        }
      }
    }
  }

  unregisterClass(id: string): void {
    if (!this.defs.has(id)) return;
    const ownOpcodes = (this.resolved.get(id)?.def.blocks ?? []).map((b) => b.opcode);
    this.defs.delete(id);
    this.owners.delete(id);
    this.resolved.delete(id);
    // opcode 索引回落到仍注册的祖先，或彻底移除
    for (const opcode of ownOpcodes) {
      let fallback: string | undefined;
      for (const [classId, resolved] of this.resolved) {
        if (resolved.blocks.has(opcode)) {
          if (!fallback || this.inheritsFrom(fallback, resolved.def.extends ?? fallback)) fallback = classId;
          if (!fallback) fallback = classId;
        }
      }
      if (fallback) this.opcodeIndex.set(opcode, fallback);
      else this.opcodeIndex.delete(opcode);
    }
    // 依赖该类的子类重新挂起
    for (const [pid, p] of [...this.pending]) {
      if (this.defs.has(pid)) continue;
      const def = p.def;
      if (def.extends === id && this.defs.has(pid) === false) {
        this.pending.set(pid, { def, moduleId: p.moduleId, missingParent: id });
        this.resolved.delete(pid);
        this.defs.delete(pid);
      }
    }
  }

  /** 卸载模块：移除其注册的全部类 */
  unregisterModule(moduleId: string): void {
    for (const [id, owner] of [...this.owners]) {
      if (owner === moduleId) this.unregisterClass(id);
    }
  }

  getClass(id: string): BlockClassDefinition | undefined {
    return this.defs.get(id);
  }

  getResolved(id: string): ResolvedBlockClass | undefined {
    return this.resolved.get(id);
  }

  resolveOpcode(opcode: string): { def: BlockDefinition; classId: string } | undefined {
    const classId = this.opcodeIndex.get(opcode);
    if (!classId) return undefined;
    const resolved = this.resolved.get(classId);
    if (!resolved) return undefined;
    const def = resolved.blocks.get(opcode);
    if (!def) return undefined;
    return { def, classId };
  }

  /** 调色板列表（可解析的类，按 order/label 排序） */
  list(): ResolvedBlockClass[] {
    return [...this.resolved.values()].sort(
      (a, b) => (a.def.order ?? 100) - (b.def.order ?? 100) || a.def.label.localeCompare(b.def.label),
    );
  }

  /** 因缺失依赖类库而挂起的类（用于「提示安装对应类库」） */
  missingClasses(): PendingClass[] {
    return [...this.pending.values()];
  }

  classExists(id: string): boolean {
    return this.defs.has(id);
  }
}
