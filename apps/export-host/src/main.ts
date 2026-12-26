/**
 * 导出宿主壳（最小静态壳，React-free）。
 *
 * 两条入口：
 * 1. file input：选择 .ffpack（资源包文本）或导出 zip（readZip 解 project.ffpack）。
 * 2. 拖拽整个导出目录 zip：同样经 readZip 寻找 project.ffpack。
 *
 * 运行直接复用 packager 的 bootRuntimePack——与 HTML 导出内嵌的播放器
 * 是同一份运行时代码（「三条导出路径共用运行时」）。
 */
import { bootRuntimePack, readZip, type BootRuntimeHandle } from '@failfish-studio/packager';

const statusEl: HTMLElement | null = document.getElementById('status');
const stageEl = document.getElementById('stage');
const fileInput = document.getElementById('file-input') as HTMLInputElement | null;
const pickFileBtn = document.getElementById('pick-file');
const dropEl = document.getElementById('drop');

if (stageEl === null) throw new Error('导出宿主壳缺少 #stage 挂载点');
const stage: HTMLElement = stageEl;

let current: BootRuntimeHandle | null = null;
let bootSeq = 0; // 防止旧包晚到覆盖新包

function setStatus(message: string, isError = false): void {
  if (statusEl === null) return;
  statusEl.textContent = message;
  statusEl.classList.toggle('ff-error', isError);
}

function disposeCurrent(): void {
  current?.dispose();
  current = null;
}

async function bootFromPackJson(packJson: string, label: string): Promise<void> {
  const seq = ++bootSeq;
  disposeCurrent();
  setStatus(`正在启动资源包（${label}）……`);
  try {
    const handle = await bootRuntimePack(packJson, stage);
    if (seq !== bootSeq) {
      handle.dispose(); // 已被更新的一次选择取代
      return;
    }
    current = handle;
    setStatus(`运行中：${handle.doc?.name ?? '未知工程'}（${label}）`);
  } catch (err) {
    if (seq !== bootSeq) return;
    setStatus(`启动失败：${err instanceof Error ? err.message : String(err)}`, true);
  }
}

/** 从导出 zip 运行：readZip 找 project.ffpack */
async function bootFromExportZip(bytes: Uint8Array, label: string): Promise<void> {
  let entries: Array<{ path: string; data: Uint8Array }>;
  try {
    entries = readZip(bytes);
  } catch (err) {
    setStatus(`不是有效的 zip 文件：${err instanceof Error ? err.message : String(err)}`, true);
    return;
  }
  const packEntry = entries.find((e) => e.path === 'project.ffpack');
  if (packEntry === undefined) {
    setStatus('zip 内未找到 project.ffpack（请选择 failfish-studio 的导出产物或 .ffpack 文件）', true);
    return;
  }
  const decoder = new TextDecoder();
  await bootFromPackJson(decoder.decode(packEntry.data), label);
}

async function bootFromFile(file: File): Promise<void> {
  const isZip = file.name.toLowerCase().endsWith('.zip');
  if (isZip) {
    await bootFromExportZip(new Uint8Array(await file.arrayBuffer()), file.name);
    return;
  }
  // 其余按资源包文本处理（.ffpack / .json）
  const text = await file.text();
  await bootFromPackJson(text, file.name);
}

if (pickFileBtn !== null && fileInput !== null) {
  pickFileBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file === undefined) return;
    void bootFromFile(file);
    fileInput.value = ''; // 允许重复选择同一文件
  });
}

if (dropEl !== null) {
  dropEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropEl.classList.add('ff-drop-active');
  });
  dropEl.addEventListener('dragleave', () => {
    dropEl.classList.remove('ff-drop-active');
  });
  dropEl.addEventListener('drop', (e) => {
    e.preventDefault();
    dropEl.classList.remove('ff-drop-active');
    const file = e.dataTransfer?.files[0];
    if (file === undefined) return;
    void bootFromFile(file);
  });
}
