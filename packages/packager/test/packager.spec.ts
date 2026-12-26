/**
 * 导出与打包管线测试（vitest，node 环境）：
 * zip 往返 / 模板校验可读错误 / exportHtml 内嵌 / desktop zip 结构 / budget 阈值 / 注册贡献。
 */
import { describe, expect, it } from 'vitest';
import { addAsset, addBlock, createEmptyProjectDoc, parsePack, RegistryHub, type ProjectDoc } from '@failfish-studio/core';
import {
  assemblePack,
  BUILTIN_TEMPLATES,
  buildTemplateZip,
  buildZip,
  checkExportBudget,
  decodeUtf8,
  encodeUtf8,
  exportDesktop,
  exportHtml,
  exportMobile,
  extractPackFromExportZip,
  importTemplateFromFile,
  readZip,
  registerPackager,
  sha256Hex,
} from '@failfish-studio/packager';

// ---------- 测试工程 ----------

const ICON_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);

function makeDoc(): ProjectDoc {
  const doc = createEmptyProjectDoc('2d', '导出测试工程');
  const object = Object.values(doc.nodes).find((n) => n.type === 'object');
  if (object === undefined) throw new Error('测试工程缺少对象节点');
  addBlock(
    doc,
    object.id,
    { id: 'ff_blk_test_hat', opcode: 'ff.event.start', inputs: {}, fields: {}, literals: {}, branches: [], next: 'ff_blk_test_move' },
    null,
    20,
    20,
  );
  addBlock(
    doc,
    object.id,
    { id: 'ff_blk_test_move', opcode: 'ff.object.changex', inputs: { DX: null }, fields: {}, literals: { DX: 10 }, branches: [], next: null },
    { kind: 'next', blockId: 'ff_blk_test_hat' },
  );
  return doc;
}

function docWithIconAsset(): { doc: ProjectDoc; assets: Map<string, Uint8Array> } {
  const doc = makeDoc();
  addAsset(doc, {
    id: 'ast_test_icon',
    name: 'icon.png',
    kind: 'image',
    mime: 'image/png',
    meta: {},
  });
  // 编辑器分离存储：doc 不带 bytes，经 assets 映射注入
  const assets = new Map<string, Uint8Array>([['ast_test_icon', ICON_BYTES]]);
  return { doc, assets };
}

// ---------- zip ----------

describe('zip（零依赖 STORE）', () => {
  it('buildZip → readZip 往返保持条目一致（含中文路径与空文件）', () => {
    const entries = [
      { path: 'a.txt', data: encodeUtf8('hello failfish') },
      { path: 'dir/中文文件.bin', data: new Uint8Array(300).fill(7) },
      { path: 'empty.txt', data: new Uint8Array(0) },
    ];
    const zip = buildZip(entries);
    const out = readZip(zip);
    expect(out.map((e) => e.path)).toEqual(['a.txt', 'dir/中文文件.bin', 'empty.txt']);
    expect(Array.from(out[0].data)).toEqual(Array.from(entries[0].data));
    expect(Array.from(out[1].data)).toEqual(Array.from(entries[1].data));
    expect(out[2].data.length).toBe(0);
  });

  it('DEFLATE 压缩条目抛可读中文错误', () => {
    const zip = buildZip([{ path: 'x.txt', data: encodeUtf8('data') }]);
    // 中央目录起始偏移 = 30 + 5(名) + 4(数据) = 39；method 字段位于 +10
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    view.setUint16(39 + 10, 8, true); // 伪装为 DEFLATE
    expect(() => readZip(zip)).toThrow(/仅支持 STORE/);
  });

  it('CRC 损坏抛可读错误', () => {
    const zip = buildZip([{ path: 'x.txt', data: encodeUtf8('data') }]);
    // 中央目录 CRC 位于 +16
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    view.setUint32(39 + 16, 0, true);
    expect(() => readZip(zip)).toThrow(/CRC32 校验失败/);
  });

  it('sha256Hex：已知向量（crypto.subtle 路径）', async () => {
    expect(await sha256Hex(new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Hex(encodeUtf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

// ---------- 模板系统 ----------

async function makeTemplateFile(
  manifest: Record<string, unknown>,
  files: ReadonlyArray<{ path: string; data: Uint8Array }>,
): Promise<File> {
  const entries = [{ path: 'template.json', data: encodeUtf8(`${JSON.stringify(manifest, null, 2)}\n`) }, ...files];
  return new File([buildZip(entries) as BlobPart], 'test-template.zip');
}

const HOST_BYTES = encodeUtf8('native host placeholder');

function validDesktopManifest(filesSha: string): Record<string, unknown> {
  return {
    id: 'my-desktop-template',
    name: '测试桌面模板',
    version: '1.2.3',
    target: 'desktop',
    platform: 'windows',
    description: '管线测试模板',
    minRuntimeVersion: '0.1.0',
    files: [{ path: 'host/app.bin', role: 'host', sha256: filesSha }],
  };
}

describe('导出模板系统', () => {
  it('内置模板：html 无宿主二进制；desktop/mobile 为占位描述型模板', () => {
    const html = BUILTIN_TEMPLATES.find((t) => t.id === 'html');
    expect(html?.target).toBe('html');
    expect(html?.files).toEqual([{ path: 'index.html', role: 'host' }]);
    const desktop = BUILTIN_TEMPLATES.find((t) => t.id === 'desktop-generic');
    expect(desktop?.target).toBe('desktop');
    expect(desktop?.files).toEqual([]);
    expect(desktop?.description).toContain('模板 SDK');
    expect(desktop?.description).toContain('禁止 Electron 式打包');
    const mobile = BUILTIN_TEMPLATES.find((t) => t.id === 'mobile-generic');
    expect(mobile?.target).toBe('mobile');
    expect(mobile?.files).toEqual([]);
  });

  it('importTemplateFromFile：校验通过并带宿主文件字节与来源标注', async () => {
    const sha = await sha256Hex(HOST_BYTES);
    const file = await makeTemplateFile(validDesktopManifest(sha), [{ path: 'host/app.bin', data: HOST_BYTES }]);
    const template = await importTemplateFromFile(file);
    expect(template.id).toBe('my-desktop-template');
    expect(template.target).toBe('desktop');
    expect(template.platform).toBe('windows');
    expect(template.source).toBe('user-file');
    expect(template.origin).toBe('test-template.zip');
    expect(template.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(template.files.length).toBe(1);
    expect(template.files[0]?.path).toBe('host/app.bin');
    expect(Array.from(template.files[0]?.data ?? [])).toEqual(Array.from(HOST_BYTES));
  });

  it('校验和不符 → 可读中文错误', async () => {
    const wrongSha = await sha256Hex(encodeUtf8('别的字节'));
    const file = await makeTemplateFile(validDesktopManifest(wrongSha), [{ path: 'host/app.bin', data: HOST_BYTES }]);
    await expect(importTemplateFromFile(file)).rejects.toThrow(/校验和不符.*host\/app\.bin/);
  });

  it('结构缺失：无 template.json → 可读中文错误', async () => {
    const file = new File([buildZip([{ path: 'host/app.bin', data: HOST_BYTES }]) as BlobPart], 'no-manifest.zip');
    await expect(importTemplateFromFile(file)).rejects.toThrow(/结构缺失.*template\.json/);
  });

  it('结构缺失：清单声明文件在 zip 中不存在', async () => {
    const sha = await sha256Hex(HOST_BYTES);
    const file = await makeTemplateFile(validDesktopManifest(sha), []);
    await expect(importTemplateFromFile(file)).rejects.toThrow(/模板文件缺失.*host\/app\.bin/);
  });

  it('平台不符：desktop 模板声明 android 平台', async () => {
    const sha = await sha256Hex(HOST_BYTES);
    const manifest = { ...validDesktopManifest(sha), platform: 'android' };
    const file = await makeTemplateFile(manifest, [{ path: 'host/app.bin', data: HOST_BYTES }]);
    await expect(importTemplateFromFile(file)).rejects.toThrow(/平台不符/);
  });

  it('结构缺失：target 非法', async () => {
    const file = await makeTemplateFile({ id: 'x', name: 'x', version: '1', target: 'console', files: [] }, []);
    await expect(importTemplateFromFile(file)).rejects.toThrow(/target 必须/);
  });

  it('buildTemplateZip → importTemplateFromFile 自洽往返', async () => {
    const zip = await buildTemplateZip({
      id: 'sdk-template',
      name: 'SDK 模板',
      version: '2.0.0',
      target: 'mobile',
      platform: 'ios',
      files: [{ path: 'host/ios-shell.bin', role: 'host', data: HOST_BYTES }],
    });
    const template = await importTemplateFromFile(new File([zip as BlobPart], 'sdk-template.zip'));
    expect(template.id).toBe('sdk-template');
    expect(template.platform).toBe('ios');
    expect(template.files[0]?.role).toBe('host');
  });
});

// ---------- exportHtml ----------

describe('exportHtml（单文件 HTML）', () => {
  it('产物内嵌资源包 JSON 与播放器运行时', () => {
    const { doc, assets } = docWithIconAsset();
    const playerBundleJs = 'console.log("ff-player runtime");';
    const result = exportHtml({ doc, assets, playerBundleJs, options: { title: '我的导出' } });

    expect(result.filename).toBe('导出测试工程.html');
    expect(result.html).toContain('<title>我的导出</title>');
    expect(result.html).toContain(playerBundleJs);
    expect(result.html).toContain('id="ff-pack"');
    expect(result.html).toContain("window.__FF_PACK_EL__ = document.getElementById('ff-pack')");
    // 运行时着色器编译语义注释
    expect(result.html).toContain('着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），不在导出时预编译锁死');
    // 体积报告 = UTF-8 字节数
    expect(result.totalBytes).toBe(encodeUtf8(result.html).length);

    // 内嵌资源包可还原（\u003c 转义为合法 JSON 转义）
    const match = result.html.match(/<script type="application\/json" id="ff-pack">([\s\S]*?)<\/script>/);
    expect(match).not.toBeNull();
    const parsed = parsePack(match![1]);
    expect(parsed.issues).toEqual([]);
    expect(parsed.pack?.project.id).toBe(doc.id);
    expect(parsed.pack?.assets.length).toBe(1);
    expect(parsed.pack?.assets[0]?.id).toBe('ast_test_icon');
    expect(parsed.pack?.assets[0]?.data).not.toBe('');
  });

  it('包含 </script> 的积木内容不会提前闭合脚本元素', () => {
    const doc = makeDoc();
    const malicious = 'window.__FFPACK__ = "</script><script>alert(1)</script>";';
    const result = exportHtml({ doc, assets: new Map(), playerBundleJs: malicious });
    const embedded = result.html.match(/<script type="application\/json" id="ff-pack">([\s\S]*?)<\/script>/);
    expect(embedded).not.toBeNull();
    // 解析回包成功（未被注入截断）
    expect(parsePack(embedded![1]).issues).toEqual([]);
    expect(result.html).not.toContain('</script><script>alert(1)');
  });
});

// ---------- exportDesktop / exportMobile ----------

describe('exportDesktop / exportMobile（zip 结构）', () => {
  it('占位模板产物：README + project.ffpack + runtime.js，绝不打包宿主二进制', async () => {
    const doc = makeDoc();
    const template = BUILTIN_TEMPLATES.find((t) => t.id === 'desktop-generic');
    if (template === undefined) throw new Error('缺少 desktop-generic 内置模板');
    const result = await exportDesktop({ doc, assets: new Map(), template, playerBundleJs: 'PLAYER_RUNTIME();' });

    expect(result.filename).toBe('导出测试工程-desktop.zip');
    const entries = readZip(result.blob);
    expect(entries.map((e) => e.path).sort()).toEqual(['README-占位说明.txt', 'project.ffpack', 'runtime.js']);

    const packText = extractPackFromExportZip(result.blob);
    expect(packText).not.toBeNull();
    const parsed = parsePack(packText!);
    expect(parsed.issues).toEqual([]);
    expect(parsed.pack?.project.id).toBe(doc.id);

    expect(decodeUtf8(entries.find((e) => e.path === 'runtime.js')!.data)).toBe('PLAYER_RUNTIME();');
    const readme = decodeUtf8(entries.find((e) => e.path === 'README-占位说明.txt')!.data);
    expect(readme).toContain('模板 SDK');
    expect(readme).toContain('禁止 Electron / Chromium / Node 式打包');
  });

  it('导入模板（含宿主文件）：宿主 + 资源包 + 运行时 + 图标，无占位 README', async () => {
    const { doc, assets } = docWithIconAsset();
    const template = await importTemplateFromFile(
      await makeTemplateFile(validDesktopManifest(await sha256Hex(HOST_BYTES)), [
        { path: 'host/app.bin', data: HOST_BYTES },
      ]),
    );
    const result = await exportDesktop({ doc, assets, template, iconAsset: ICON_BYTES, playerBundleJs: 'RT' });
    expect(result.filename).toBe('导出测试工程-desktop-windows.zip');
    const paths = readZip(result.blob).map((e) => e.path).sort();
    expect(paths).toEqual(['host/app.bin', 'icon.png', 'project.ffpack', 'runtime.js']);
    // 资产字节经 assets 映射进入包内
    const pack = parsePack(extractPackFromExportZip(result.blob)!);
    expect(pack.issues).toEqual([]);
    expect(pack.pack?.assets[0]?.id).toBe('ast_test_icon');
  });

  it('模板目标不符抛可读中文错误（mobile 模板用于桌面导出）', async () => {
    const doc = makeDoc();
    const template = BUILTIN_TEMPLATES.find((t) => t.id === 'mobile-generic');
    if (template === undefined) throw new Error('缺少 mobile-generic 内置模板');
    await expect(exportDesktop({ doc, assets: new Map(), template, playerBundleJs: 'RT' })).rejects.toThrow(
      /导出目标不符/,
    );
    const htmlTemplate = BUILTIN_TEMPLATES.find((t) => t.id === 'html');
    if (htmlTemplate === undefined) throw new Error('缺少 html 内置模板');
    await expect(exportMobile({ doc, assets: new Map(), template: htmlTemplate, playerBundleJs: 'RT' })).rejects.toThrow(
      /导出目标不符/,
    );
  });

  it('exportMobile：android 平台模板导出', async () => {
    const doc = makeDoc();
    const template = await importTemplateFromFile(
      await makeTemplateFile(
        {
          id: 'android-template',
          name: '安卓模板',
          version: '1.0.0',
          target: 'mobile',
          platform: 'android',
          minRuntimeVersion: '0.1.0',
          files: [{ path: 'host/app.bin', role: 'host', sha256: await sha256Hex(HOST_BYTES) }],
        },
        [{ path: 'host/app.bin', data: HOST_BYTES }],
      ),
    );
    const result = await exportMobile({ doc, assets: new Map(), template, playerBundleJs: 'RT' });
    expect(result.filename).toBe('导出测试工程-mobile-android.zip');
    expect(readZip(result.blob).map((e) => e.path)).toContain('host/app.bin');
  });
});

// ---------- .ffpack 导出 ----------

describe('assemblePack（.ffpack）', () => {
  it('导出可再解析的资源包文本', () => {
    const { doc, assets } = docWithIconAsset();
    const { filename, content } = assemblePack(doc, assets);
    expect(filename).toBe('导出测试工程.ffpack');
    const parsed = parsePack(content);
    expect(parsed.issues).toEqual([]);
    expect(parsed.pack?.assets[0]?.id).toBe('ast_test_icon');
  });
});

// ---------- 体积预算 ----------

describe('checkExportBudget', () => {
  it('预算内通过', () => {
    expect(checkExportBudget(new Uint8Array(10 * 1024), 20)).toEqual({ ok: true, sizeKb: 10 });
  });

  it('超预算失败且报告体积（KB 一位小数）', () => {
    const result = checkExportBudget(new Uint8Array(15 * 1024 + 1), 15);
    expect(result.ok).toBe(false);
    expect(result.sizeKb).toBe(15);
  });
});

// ---------- 注册表贡献 ----------

describe('registerPackager（统一注册表挂载）', () => {
  it('贡献三个导出器并标记模块已加载', () => {
    const hub = new RegistryHub();
    registerPackager(hub);
    const exporters = hub.modules.getContributions('exporter');
    expect(exporters.map((e) => e.id)).toEqual(['exporter.html', 'exporter.desktop', 'exporter.mobile']);
    expect(exporters.map((e) => e.target)).toEqual(['html', 'desktop', 'mobile']);
    expect(hub.modules.state('packager')).toBe('loaded');
    // 幂等（热重载语义：同 key 覆盖）
    expect(() => registerPackager(hub)).not.toThrow();
  });
});
