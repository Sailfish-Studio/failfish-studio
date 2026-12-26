/**
 * 运行时目标（RuntimeTarget）：TargetApi 的唯一内置实现。
 * - 本体（每节点一个）：变量/列表读写直连 VM 全局存储
 * - 克隆：创建时对全部变量与列表做快照（Scratch 语义），此后独立演化
 */
import { isObjectNode, type ProjectNode, type Value } from '../project/model';
import type { TargetApi } from '../blocks/types';

/** RuntimeTarget 的宿主能力（由 VirtualMachine 实现） */
export interface TargetHost {
  getGlobalVar(id: string): Value | undefined;
  setGlobalVar(id: string, value: Value): void;
  getGlobalList(id: string): Value[] | undefined;
  setGlobalList(id: string, items: Value[]): void;
  isCloudVar(id: string): boolean;
  /** 变量变化事件（本体与克隆的写入都会触发） */
  emitVarChanged(id: string, value: Value): void;
  /** 快照用：全局变量 / 列表当前值 */
  snapshotVars(): ReadonlyMap<string, Value>;
  snapshotLists(): ReadonlyMap<string, Value[]>;
  /** 运行时删除（克隆直接移除；本体仅标记 exists=false） */
  deleteTarget(target: RuntimeTarget): void;
}

interface TargetInit {
  id: string;
  nodeId: string;
  name: string;
  isClone: boolean;
  cloneOf: string | null;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  visible: boolean;
  zIndex: number;
  parent: string | null;
  costumeIndex: number;
  size: number;
  say: { text: string; kind: 'say' | 'think' } | null;
  effects: Record<string, number>;
  /** 克隆快照；本体为 null（直连全局存储） */
  vars: Map<string, Value> | null;
  lists: Map<string, Value[]> | null;
}

export class RuntimeTarget implements TargetApi {
  readonly id: string;
  readonly nodeId: string;
  readonly name: string;
  readonly isClone: boolean;
  readonly cloneOf: string | null;
  exists = true;
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  visible: boolean;
  zIndex: number;
  parent: string | null;
  costumeIndex: number;
  size: number;
  say: { text: string; kind: 'say' | 'think' } | null;
  effects: Record<string, number>;
  private readonly host: TargetHost;
  private readonly vars: Map<string, Value> | null;
  private readonly lists: Map<string, Value[]> | null;

  private constructor(host: TargetHost, init: TargetInit) {
    this.host = host;
    this.id = init.id;
    this.nodeId = init.nodeId;
    this.name = init.name;
    this.isClone = init.isClone;
    this.cloneOf = init.cloneOf;
    this.x = init.x;
    this.y = init.y;
    this.rotation = init.rotation;
    this.scaleX = init.scaleX;
    this.scaleY = init.scaleY;
    this.visible = init.visible;
    this.zIndex = init.zIndex;
    this.parent = init.parent;
    this.costumeIndex = init.costumeIndex;
    this.size = init.size;
    this.say = init.say;
    this.effects = init.effects;
    this.vars = init.vars;
    this.lists = init.lists;
  }

  /** 按节点构造本体目标 */
  static fromNode(host: TargetHost, node: ProjectNode): RuntimeTarget {
    const target = new RuntimeTarget(host, {
      id: node.id,
      nodeId: node.id,
      name: node.name,
      isClone: false,
      cloneOf: null,
      x: 0,
      y: 0,
      rotation: 0,
      scaleX: 1,
      scaleY: 1,
      visible: node.visible,
      zIndex: 0,
      parent: null,
      costumeIndex: 0,
      size: 100,
      say: null,
      effects: {},
      vars: null,
      lists: null,
    });
    if (isObjectNode(node)) {
      target.x = node.transform.x;
      target.y = node.transform.y;
      target.rotation = node.transform.rotation;
      target.scaleX = node.transform.scaleX;
      target.scaleY = node.transform.scaleY;
      target.zIndex = node.zIndex;
      target.costumeIndex = node.costumeIndex;
      target.say = node.say ? { text: node.say.text, kind: node.say.kind } : null;
    }
    return target;
  }

  /** 克隆：持有创建时的变量与列表快照（含本克隆的本地覆盖值） */
  makeClone(newId: string): RuntimeTarget {
    const vars = new Map<string, Value>();
    for (const [id, value] of this.host.snapshotVars()) {
      vars.set(id, this.vars?.get(id) ?? value);
    }
    const lists = new Map<string, Value[]>();
    for (const [id, items] of this.host.snapshotLists()) {
      const own = this.lists?.get(id);
      lists.set(id, own ? [...own] : [...items]);
    }
    return new RuntimeTarget(this.host, {
      id: newId,
      nodeId: this.nodeId,
      name: this.name,
      isClone: true,
      cloneOf: this.id,
      x: this.x,
      y: this.y,
      rotation: this.rotation,
      scaleX: this.scaleX,
      scaleY: this.scaleY,
      visible: this.visible,
      zIndex: this.zIndex,
      parent: this.parent,
      costumeIndex: this.costumeIndex,
      size: this.size,
      say: this.say ? { ...this.say } : null,
      effects: { ...this.effects },
      vars,
      lists,
    });
  }

  getVar(id: string): Value | undefined {
    if (this.vars) return this.vars.get(id);
    return this.host.getGlobalVar(id);
  }

  setVar(id: string, value: Value): void {
    if (this.vars) this.vars.set(id, value);
    else this.host.setGlobalVar(id, value);
    this.host.emitVarChanged(id, value);
  }

  getList(id: string): readonly Value[] | undefined {
    if (this.lists) return this.lists.get(id);
    return this.host.getGlobalList(id);
  }

  setList(id: string, items: Value[]): void {
    if (this.lists) this.lists.set(id, items);
    else this.host.setGlobalList(id, items);
  }

  /** 运行时删除自身（积木「删除实例」/「删除这个克隆」） */
  deleteSelf(): void {
    this.host.deleteTarget(this);
  }

  /** 本体标记删除（仅运行时；loadDoc 后恢复） */
  markDeleted(): void {
    this.exists = false;
  }
}
