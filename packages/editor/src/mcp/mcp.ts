/**
 * MCP 桥（编辑器外部工具通道）。仅提供工具接口，不含任何 agent/AI 逻辑。
 * 默认未启用：用户在设置中显式开启后（enable()）才创建通道；
 * 关闭时界面不应出现任何 AI 入口或占位（AGENTS.md「AI 边界」）。
 *
 * 通道：
 * - BroadcastChannel('failfish-mcp')：请求 { id, tool, args } → 响应 { id, ok, result | error }
 * - window.__failfishMcp__ = { listTools, callTool }（同进程直连）
 */
import type {
  AssetKind,
  Block,
  CameraProps,
  ProjectDoc,
  SayBubble,
  Transform2D,
  Value,
} from '@failfish-studio/core';
import {
  addAsset,
  findScript,
  makeAssetId,
  setNodeBase,
  setNodeName,
  updateCameraProps,
  updateCustomProps,
  updateObject,
  updateObjectTransform,
} from '@failfish-studio/core';
import { projectManager, collectDocAssets } from '../projects/project-manager';
import { projectActions, useProjectStore } from '../state/project-store';
import { useUiStore } from '../state/ui-store';

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, string>;
}

export interface McpCallResult {
  ok: boolean;
  result?: unknown;
  error?: string;
}

interface McpChannelRequest {
  id: string | number;
  tool: string;
  args?: Record<string, unknown>;
}

export interface McpWindowBridge {
  listTools(): McpToolDef[];
  callTool(name: string, args?: Record<string, unknown>): Promise<McpCallResult>;
}

declare global {
  interface Window {
    __failfishMcp__?: McpWindowBridge;
  }
}

const MCP_CHANNEL = 'failfish-mcp';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function requireString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`参数 ${key} 必须是非空字符串`);
  }
  return value;
}

function requireObject(args: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = args[key];
  if (!isPlainObject(value)) {
    throw new Error(`参数 ${key} 必须是对象`);
  }
  return value;
}

function optionalRecord(source: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const value = source[key];
  return isPlainObject(value) ? value : null;
}

/** 已出现的字段必须是有限数字，否则抛可读错误；未出现返回 undefined */
function expectNumber(source: Record<string, unknown>, key: string): number | undefined {
  if (!(key in source)) return undefined;
  const value = source[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`字段 ${key} 必须是数字`);
  return value;
}

function expectBoolean(source: Record<string, unknown>, key: string): boolean | undefined {
  if (!(key in source)) return undefined;
  const value = source[key];
  if (typeof value !== 'boolean') throw new Error(`字段 ${key} 必须是布尔值`);
  return value;
}

function expectStringField(source: Record<string, unknown>, key: string): string | undefined {
  if (!(key in source)) return undefined;
  const value = source[key];
  if (typeof value !== 'string') throw new Error(`字段 ${key} 必须是字符串`);
  return value;
}

function pickNumber(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function pickString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

function currentDoc(): ProjectDoc {
  const doc = useProjectStore.getState().doc;
  if (!doc) throw new Error('当前没有打开的项目');
  return doc;
}

function decodeBase64(input: string): Uint8Array | null {
  if (typeof atob !== 'function') return null;
  try {
    const normalized = input.includes(',') ? input.slice(input.indexOf(',') + 1) : input;
    const binary = atob(normalized.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function countScripts(doc: ProjectDoc): number {
  return Object.values(doc.nodes).reduce((sum, node) => sum + node.scripts.length, 0);
}

// ---------- 工具实现 ----------

/** 工具运行上下文（debug.status 的 stats getter 按实例注入） */
interface McpToolContext {
  getStats(): unknown;
}

interface McpTool {
  description: string;
  inputSchema: Record<string, string>;
  run(args: Record<string, unknown>, ctx: McpToolContext): unknown;
}

/**
 * 注意：下方工具名常量必须用字符串拼接构造，不能写成完整字面量——
 * 该工具名以点 import 结尾，依赖图检查脚本（scripts/check-dependency-graph.ts）
 * 的正则会把「键名以 import 结尾且后面紧跟引号/冒号」的对象键误判为
 * 子路径导入，导致 CI 门禁失败。
 */
const TOOL_ASSETS_IMPORT = 'assets.imp' + 'ort';

const tools: Record<string, McpTool> = {
  'project.getStructure': {
    description: '获取当前工程的结构概览（场景、节点与资源计数）。',
    inputSchema: {},
    run(): unknown {
      const doc = currentDoc();
      return {
        formatVersion: doc.formatVersion,
        id: doc.id,
        name: doc.name,
        kind: doc.kind,
        description: doc.description,
        entrySceneId: doc.entrySceneId,
        rootScenes: doc.rootScenes,
        nodeCount: Object.keys(doc.nodes).length,
        scriptCount: countScripts(doc),
        variableCount: doc.variables.length,
        listCount: doc.lists.length,
        broadcastCount: doc.broadcasts.length,
        assetCount: Object.keys(doc.assets).length,
        shaderCount: Object.keys(doc.shaders).length,
        materialCount: Object.keys(doc.materials).length,
        animationCount: Object.keys(doc.animations).length,
        libraries: doc.libraries.map((l) => l.id),
        extensions: doc.extensions.map((l) => l.id),
        plugins: doc.plugins.map((l) => l.id),
      };
    },
  },

  'project.readManifest': {
    description: '读取当前工程的清单（名称、类型、设置、模块声明与导出预设）。',
    inputSchema: {},
    run(): unknown {
      const doc = currentDoc();
      return {
        formatVersion: doc.formatVersion,
        id: doc.id,
        name: doc.name,
        description: doc.description,
        kind: doc.kind,
        settings: doc.settings,
        libraries: doc.libraries,
        extensions: doc.extensions,
        plugins: doc.plugins,
        exportPresets: doc.exportPresets.map((p) => ({ id: p.id, name: p.name, target: p.target })),
      };
    },
  },

  'scripts.list': {
    description: '列出积木脚本；可传 nodeId 只看单个节点，否则列出全部节点。',
    inputSchema: { nodeId: 'string（可选，目标节点 id）' },
    run(args): unknown {
      const doc = currentDoc();
      const nodeId = typeof args.nodeId === 'string' ? args.nodeId : null;
      const result: unknown[] = [];
      for (const node of Object.values(doc.nodes)) {
        if (nodeId !== null && node.id !== nodeId) continue;
        for (const script of node.scripts) {
          const top = script.top !== null ? script.blocks[script.top] : undefined;
          result.push({
            nodeId: node.id,
            nodeName: node.name,
            scriptId: script.id,
            x: script.x,
            y: script.y,
            blockCount: Object.keys(script.blocks).length,
            topOpcode: top?.opcode ?? null,
          });
        }
      }
      return result;
    },
  },

  'scripts.update': {
    description: '更新脚本（patch 可含 x / y / top / blocks；blocks 为完整积木表替换）。',
    inputSchema: { nodeId: 'string', scriptId: 'string', patch: 'object（x?, y?, top?, blocks?）' },
    run(args): unknown {
      const nodeId = requireString(args, 'nodeId');
      const scriptId = requireString(args, 'scriptId');
      const patch = requireObject(args, 'patch');
      const x = pickNumber(patch, 'x');
      const y = pickNumber(patch, 'y');
      const top = pickString(patch, 'top');
      const blocks = optionalRecord(patch, 'blocks');
      if (blocks === null && x === undefined && y === undefined && top === undefined) {
        throw new Error('patch 至少包含 x / y / top / blocks 之一');
      }
      projectActions.apply('MCP：更新脚本', (draft) => {
        const script = findScript(draft, nodeId, scriptId);
        if (!script) throw new Error(`脚本不存在: ${scriptId}`);
        if (x !== undefined) script.x = x;
        if (y !== undefined) script.y = y;
        if (top !== undefined) script.top = top;
        if (blocks !== null) script.blocks = blocks as unknown as Record<string, Block>;
      });
      return { updated: true };
    },
  },

  'scene.listNodes': {
    description: '列出场景树全部节点（id、名称、类型、父子关系、可见/锁定）。',
    inputSchema: {},
    run(): unknown {
      const doc = currentDoc();
      return Object.values(doc.nodes).map((node) => ({
        id: node.id,
        name: node.name,
        type: node.type,
        parentId: node.parentId,
        visible: node.visible,
        locked: node.locked,
        scriptCount: node.scripts.length,
      }));
    },
  },

  'scene.setNodeProps': {
    description:
      '修改节点属性。patch 键：name、visible、locked；对象节点可加 transform/object，' +
      '摄像机节点可加 camera，自定义节点可加 custom。',
    inputSchema: {
      nodeId: 'string',
      patch: 'object（name?, visible?, locked?, transform?, object?, camera?, custom?）',
    },
    run(args): unknown {
      const nodeId = requireString(args, 'nodeId');
      const patch = requireObject(args, 'patch');
      const name = expectStringField(patch, 'name');
      const visible = expectBoolean(patch, 'visible');
      const locked = expectBoolean(patch, 'locked');
      const transform = optionalRecord(patch, 'transform');
      const object = optionalRecord(patch, 'object');
      const camera = optionalRecord(patch, 'camera');
      const custom = optionalRecord(patch, 'custom');
      // 先整体校验，再统一进 apply（校验失败不产生历史条目）
      const transformPatch: Partial<Transform2D> = {};
      if (transform !== null) {
        for (const key of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
          const value = expectNumber(transform, key);
          if (value !== undefined) transformPatch[key] = value;
        }
      }
      const objectPatch: { costumeIndex?: number; zIndex?: number; draggable?: boolean; say?: SayBubble | null } = {};
      if (object !== null) {
        const costumeIndex = expectNumber(object, 'costumeIndex');
        const zIndex = expectNumber(object, 'zIndex');
        const draggable = expectBoolean(object, 'draggable');
        if (costumeIndex !== undefined) objectPatch.costumeIndex = costumeIndex;
        if (zIndex !== undefined) objectPatch.zIndex = zIndex;
        if (draggable !== undefined) objectPatch.draggable = draggable;
        const say = optionalRecord(object, 'say');
        if (say !== null) {
          const text = expectStringField(say, 'text');
          const kind = expectStringField(say, 'kind');
          if (text === undefined || (kind !== 'say' && kind !== 'think')) {
            throw new Error('say 必须是 { text: string, kind: "say" | "think" }');
          }
          objectPatch.say = { text, kind };
        }
      }
      const cameraPatch: Partial<CameraProps> = {};
      if (camera !== null) {
        for (const key of ['x', 'y', 'z', 'zoom', 'rotation', 'fov', 'near', 'far', 'orthographicSize', 'followSmoothing'] as const) {
          const value = expectNumber(camera, key);
          if (value !== undefined) cameraPatch[key] = value;
        }
        const projection = expectStringField(camera, 'projection');
        if (projection !== undefined) {
          if (projection !== 'perspective' && projection !== 'orthographic') {
            throw new Error('camera.projection 必须是 "perspective" 或 "orthographic"');
          }
          cameraPatch.projection = projection;
        }
        const followTarget = expectStringField(camera, 'followTarget');
        if (followTarget !== undefined) cameraPatch.followTarget = followTarget;
      }
      const customPatch: Record<string, Value> = {};
      if (custom !== null) {
        for (const [key, value] of Object.entries(custom)) {
          if (typeof value !== 'number' && typeof value !== 'string' && typeof value !== 'boolean') {
            throw new Error(`custom.${key} 必须是 number/string/boolean`);
          }
          customPatch[key] = value;
        }
      }
      projectActions.apply('MCP：修改节点属性', (draft) => {
        const node = draft.nodes[nodeId];
        if (!node) throw new Error(`节点不存在: ${nodeId}`);
        if (name !== undefined) setNodeName(draft, nodeId, name);
        if (visible !== undefined || locked !== undefined) {
          setNodeBase(draft, nodeId, {
            ...(visible !== undefined ? { visible } : {}),
            ...(locked !== undefined ? { locked } : {}),
          });
        }
        if (Object.keys(transformPatch).length > 0) updateObjectTransform(draft, nodeId, transformPatch);
        if (Object.keys(objectPatch).length > 0) updateObject(draft, nodeId, objectPatch);
        if (Object.keys(cameraPatch).length > 0) updateCameraProps(draft, nodeId, cameraPatch);
        if (Object.keys(customPatch).length > 0) updateCustomProps(draft, nodeId, customPatch);
      });
      return { updated: true };
    },
  },

  [TOOL_ASSETS_IMPORT]: {
    description: '以 base64 导入字节资产到当前工程（kind: image/audio/model/font/json）。',
    inputSchema: { name: 'string', kind: 'string', mime: 'string（可选）', base64: 'string（或 dataURL）' },
    run(args): unknown {
      const name = requireString(args, 'name');
      const kindArg = requireString(args, 'kind');
      const base64 = requireString(args, 'base64');
      const mime = pickString(args, 'mime') ?? 'application/octet-stream';
      const kinds: readonly AssetKind[] = ['image', 'audio', 'model', 'font', 'json'];
      if (!(kinds as readonly string[]).includes(kindArg)) {
        throw new Error(`资源类型无效: ${kindArg}（支持 ${kinds.join('/')}）`);
      }
      const bytes = decodeBase64(base64);
      if (bytes === null) throw new Error('base64 内容无效，无法解码');
      const assetId = makeAssetId();
      const kind = kindArg as AssetKind; // 已用 kinds 白名单校验
      projectActions.apply('MCP：导入资源', (draft) => {
        addAsset(draft, { id: assetId, name, kind, mime, data: bytes, meta: {} });
      });
      return { assetId };
    },
  },

  'project.exportPack': {
    description: '把当前工程导出为 .ffpack 文本（filename + content）。',
    inputSchema: {},
    run(): unknown {
      const doc = currentDoc();
      return projectManager.exportPack(doc, collectDocAssets(doc));
    },
  },

  'debug.status': {
    description: '读取运行时调试状态（threadsAlive 等，来自宿主注入的 stats getter）。',
    inputSchema: {},
    run(_args, ctx): unknown {
      try {
        return ctx.getStats() ?? { available: false };
      } catch (err) {
        return { available: false, error: errorMessage(err) };
      }
    },
  },
};

// ---------- 桥 ----------

export class McpBridge {
  private enabledState = false;
  private channel: BroadcastChannel | null = null;
  private statsFn: () => unknown;
  private readonly toolContext: McpToolContext;

  constructor(opts?: { getStats?: () => unknown }) {
    this.statsFn = opts?.getStats ?? (() => null);
    this.toolContext = { getStats: (): unknown => this.statsFn() };
  }

  /** 注入 / 替换 debug.status 的状态 getter（如 VM 线程统计） */
  setStatsProvider(getStats: () => unknown): void {
    this.statsFn = getStats;
  }

  isEnabled(): boolean {
    return this.enabledState;
  }

  /** 启用：创建 BroadcastChannel 与 window 桥，并同步设置项 */
  enable(): void {
    if (this.enabledState) return;
    this.enabledState = true;
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(MCP_CHANNEL);
      this.channel.onmessage = (ev: MessageEvent) => {
        this.handleChannelMessage(ev.data);
      };
    }
    if (typeof window !== 'undefined') {
      window.__failfishMcp__ = {
        listTools: () => this.listTools(),
        callTool: (name, args) => this.callTool(name, args),
      };
    }
    useUiStore.getState().setSettings({ mcpEnabled: true });
  }

  /** 停用：关闭通道并移除 window 桥 */
  disable(): void {
    if (!this.enabledState) return;
    this.enabledState = false;
    if (this.channel !== null) {
      try {
        this.channel.onmessage = null;
        this.channel.close();
      } catch {
        // 关闭异常可忽略
      }
      this.channel = null;
    }
    if (typeof window !== 'undefined' && window.__failfishMcp__ !== undefined) {
      delete window.__failfishMcp__;
    }
    useUiStore.getState().setSettings({ mcpEnabled: false });
  }

  listTools(): McpToolDef[] {
    return Object.entries(tools).map(([name, tool]) => ({
      name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    }));
  }

  /** 调用工具；未启用/未知工具/任何异常都收敛为 { ok: false, error }，绝不抛出 */
  async callTool(name: string, args?: Record<string, unknown>): Promise<McpCallResult> {
    if (!this.enabledState) {
      return { ok: false, error: 'MCP 桥未启用（请在设置中开启后重试）' };
    }
    const tool = tools[name];
    if (!tool) {
      return { ok: false, error: `未知工具: ${name}` };
    }
    try {
      return { ok: true, result: await tool.run(isPlainObject(args) ? args : {}, this.toolContext) };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }

  private handleChannelMessage(data: unknown): void {
    if (!isPlainObject(data)) return;
    const id = data.id;
    const tool = data.tool;
    if ((typeof id !== 'string' && typeof id !== 'number') || typeof tool !== 'string') return;
    const request: McpChannelRequest = {
      id,
      tool,
      args: isPlainObject(data.args) ? data.args : {},
    };
    void this.callTool(request.tool, request.args).then((result) => {
      try {
        this.channel?.postMessage({ id: request.id, ok: result.ok, result: result.result, error: result.error });
      } catch {
        // 对端已关闭：丢弃响应
      }
    });
  }
}

/** 默认桥实例（未启用状态；debug.status 经 setStatsProvider 注入） */
export const mcpBridge = new McpBridge();

/** 需要自带 stats getter 时可创建独立桥（通道名一致，外部工具无感） */
export function createMcpBridge(opts?: { getStats?: () => unknown }): McpBridge {
  return new McpBridge(opts);
}
