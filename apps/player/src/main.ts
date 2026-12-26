/**
 * 独立播放器入口（React-free 纯 TS，体积优先）。
 *
 * 薄壳：只负责发现资源包来源 + 挂载，核心运行逻辑在
 * @failfish-studio/packager 的 bootRuntimePack（HTML 导出与桌面/移动宿主共用同一运行时）。
 *
 * 资源包来源约定（与 exportHtml 产物一致，多通道自动发现）：
 *   1. window.__FFPACK__（宿主直接注入的 JSON 字符串）
 *   2. DOM 元素 <script type="application/json" id="ff-pack"> 的文本
 *      （exportHtml 的引导脚本会把它读到 window.__FF_PACK_EL__，二者等价）
 *   3. 地址栏 ?pack=<url>（dev 模式：fetch 用户给的资源包地址）
 * 找不到任何来源时显示提示页（dev 模式）。
 *
 * 构建产物为 IIFE 单文件（ff-player.js）：入口导出 boot，
 * 同时挂 window.FailfishPlayer（含预留 reloadShader 钩子——
 * 着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），导出不预编译锁死）。
 */
import { bootRuntimePack, type FailfishPlayerGlobal } from '@failfish-studio/packager';

interface PackSource {
  json: string | null;
  /** 来源发现阶段的错误说明（fetch 失败等） */
  note?: string;
}

async function readPackSource(): Promise<PackSource> {
  const embedded = document.getElementById('ff-pack')?.textContent ?? '';
  const w = window as Window & { __FFPACK__?: string; __FF_PACK_EL__?: string };
  if (typeof w.__FFPACK__ === 'string' && w.__FFPACK__.trim() !== '') return { json: w.__FFPACK__ };
  if (embedded.trim() !== '') return { json: embedded };
  if (typeof w.__FF_PACK_EL__ === 'string' && w.__FF_PACK_EL__.trim() !== '') return { json: w.__FF_PACK_EL__ };
  const packUrl = new URLSearchParams(window.location.search).get('pack');
  if (packUrl !== null && packUrl !== '') {
    try {
      const res = await fetch(packUrl);
      if (!res.ok) return { json: null, note: `加载资源包失败：HTTP ${res.status}（${packUrl}）` };
      return { json: await res.text() };
    } catch (err) {
      return { json: null, note: `加载资源包失败：${err instanceof Error ? err.message : String(err)}（${packUrl}）` };
    }
  }
  return { json: null };
}

/** 启动播放器：el 为挂载元素/选择器（缺省 document.body）。 */
export async function boot(el: HTMLElement | string = document.body): Promise<void> {
  const mount =
    typeof el === 'string'
      ? (document.querySelector<HTMLElement>(el) ?? document.body)
      : el;
  const source = await readPackSource();
  if (source.json === null) {
    renderHintPage(mount, source.note);
    return;
  }
  // 错误边界与可读错误页在 bootRuntimePack 内部处理（不抛出）
  await bootRuntimePack(source.json, mount);
}

// ---------- dev 提示页（导出产物内不会出现：exportHtml 恒有内嵌包） ----------

const HINT_STYLE_ID = 'ff-player-hint-style';

function renderHintPage(mount: HTMLElement, note?: string): void {
  if (document.getElementById(HINT_STYLE_ID) === null) {
    const style = document.createElement('style');
    style.id = HINT_STYLE_ID;
    style.textContent = `
.ff-hint{position:fixed;inset:0;background:#0b0b0e;color:#ddd;font:15px/1.7 system-ui,-apple-system,'Segoe UI',sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;}
.ff-hint-card{max-width:640px;border:1px solid #333;border-radius:12px;padding:28px 32px;background:#14141a;}
.ff-hint h1{font-size:20px;margin:0 0 12px;color:#fff;}
.ff-hint code{background:#1f1f28;border-radius:6px;padding:2px 8px;color:#8fd3ff;font-size:13px;}
.ff-hint p{color:#aaa;margin:8px 0;}
.ff-hint ul{color:#bbb;margin:8px 0;padding-left:20px;}
.ff-hint .note{color:#ff9f9f;margin-top:12px;}
`;
    document.head.appendChild(style);
  }
  const page = document.createElement('div');
  page.className = 'ff-hint';
  const card = document.createElement('div');
  card.className = 'ff-hint-card';
  const h1 = document.createElement('h1');
  h1.textContent = 'failfish-studio 播放器';
  const p1 = document.createElement('p');
  p1.textContent = '当前页面未检测到资源包（dev 模式）。资源包来源约定（按优先级）：';
  const ul = document.createElement('ul');
  for (const item of [
    'window.__FFPACK__ = "<资源包 JSON 字符串>"',
    '页面内嵌 ff-pack JSON 元素（script[type=application/json]，即 exportHtml 产物）',
    '地址栏参数 ?pack=<资源包 URL>（fetch 加载）',
  ]) {
    const li = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = item;
    li.appendChild(code);
    ul.appendChild(li);
  }
  const p2 = document.createElement('p');
  p2.textContent = '例如：';
  const example = document.createElement('code');
  example.textContent = 'vite dev → http://localhost:5173/?pack=/examples/demo.ffpack';
  p2.appendChild(example);
  card.append(h1, p1, ul, p2);
  if (note !== undefined && note !== '') {
    const warn = document.createElement('p');
    warn.className = 'note';
    warn.textContent = note;
    card.appendChild(warn);
  }
  page.appendChild(card);
  mount.appendChild(page);
}

// ---------- 全局暴露 + 自动启动 ----------

const api: FailfishPlayerGlobal = { boot };
window.FailfishPlayer = api;

function autoBoot(): void {
  void boot(document.body).catch((err: unknown) => {
    console.error('[player] 启动失败', err);
  });
}

if (typeof document !== 'undefined') {
  // 等待 DOM 就绪：导出 HTML 中 #ff-pack 元素位于播放器脚本之后，
  // 过早启动会找不到内嵌资源包而误显示提示页。
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoBoot, { once: true });
  } else {
    autoBoot();
  }
}
