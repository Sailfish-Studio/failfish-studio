/**
 * 资源包（.ffpack）格式测试（vitest，node 环境）。
 * 覆盖：buildPack → serializePack → parsePack → packToDoc 往返（含 bytes base64）、
 * includeAssets 过滤、结构校验错误分支、base64 编解码边界。
 */
import {
  addAsset,
  base64ToBytes,
  bytesToBase64,
  buildPack,
  createEmptyProjectDoc,
  packToDoc,
  parsePack,
  serializePack,
  type AssetEntry,
  type ProjectDoc,
  type ResourcePack,
} from '@failfish-studio/core';
import { describe, expect, it } from 'vitest';

function assetEntry(id: string, data?: Uint8Array): AssetEntry {
  return { id, name: `${id}.bin`, kind: 'json', mime: 'application/octet-stream', data, meta: {} };
}

/** 256 字节含全部 0-255 取值（覆盖 base64 全字符集） */
function gradientBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = i % 256;
  return out;
}

function makeDoc(): ProjectDoc {
  const doc = createEmptyProjectDoc('2d', '包测试工程');
  addAsset(doc, assetEntry('ast_a', gradientBytes(300)));
  addAsset(doc, assetEntry('ast_b', new Uint8Array([1, 2, 3])));
  return doc;
}

describe('buildPack / 往返', () => {
  it('buildPack：包内文档不含 bytes、资产转 base64、manifest 与文档对齐', () => {
    const doc = makeDoc();
    const pack = buildPack(doc);
    expect(pack.format).toBe('failfish-pack');
    expect(pack.version).toBe(1);
    expect(pack.manifest.id).toBe(doc.id);
    expect(pack.manifest.kind).toBe('2d');
    expect(pack.manifest.libraries).toEqual([]);
    expect(pack.assets.map((a) => a.id).sort()).toEqual(['ast_a', 'ast_b']);
    expect(pack.assets.every((a) => a.encoding === 'base64')).toBe(true);
    // 包内文档剥离 bytes，资产表保留条目
    expect(pack.project.assets['ast_a']!.data).toBeUndefined();
    expect(pack.project.assets['ast_a']!.name).toBe('ast_a.bin');
    // 原 doc 不被改动（structuredClone 副本）
    expect(doc.assets['ast_a']!.data).toBeDefined();
    // base64 内容可解码回原字节
    expect(Array.from(base64ToBytes(pack.assets[0]!.data))).toEqual(Array.from(gradientBytes(300)));
  });

  it('serializePack → parsePack → packToDoc 完整往返（含 bytes base64）', () => {
    const doc = makeDoc();
    doc.libraries.push({ id: 'lib-x', version: '*', source: 'builtin' });
    const text = serializePack(buildPack(doc));
    expect(text.endsWith('\n')).toBe(true); // 序列化以换行结尾
    const parsed = parsePack(text);
    expect(parsed.issues).toEqual([]);
    const pack = parsed.pack!;
    const back = packToDoc(pack);
    expect(back.issues).toEqual([]);
    const doc2 = back.doc!;
    expect(doc2.id).toBe(doc.id);
    expect(doc2.name).toBe('包测试工程');
    expect(doc2.libraries.map((l) => l.id)).toEqual(['lib-x']);
    // 字节资产按 base64 解码还原
    expect(Array.from(doc2.assets['ast_a']!.data!)).toEqual(Array.from(gradientBytes(300)));
    expect(Array.from(doc2.assets['ast_b']!.data!)).toEqual([1, 2, 3]);
  });

  it('includeAssets 过滤：未包含的资产条目一并从 project.assets 移除（引用闭环）', () => {
    const doc = makeDoc();
    const pack = buildPack(doc, { includeAssets: ['ast_a'] });
    expect(pack.assets.map((a) => a.id)).toEqual(['ast_a']);
    expect(pack.project.assets['ast_b']).toBeUndefined();
    expect(pack.project.assets['ast_a']).toBeDefined();
    // 过滤后的包仍可通过校验
    const parsed = parsePack(serializePack(pack));
    expect(parsed.issues).toEqual([]);
  });

  it('includeAssets: [] 排除全部资产', () => {
    const doc = makeDoc();
    const pack = buildPack(doc, { includeAssets: [] });
    expect(pack.assets).toEqual([]);
    expect(Object.keys(pack.project.assets)).toEqual([]);
  });
});

describe('结构校验错误分支', () => {
  it('非法 JSON', () => {
    const result = parsePack('{oops');
    expect(result.issues[0]).toMatch(/JSON 解析失败/);
    expect(result.pack).toBeUndefined();
  });

  it('format / version 不符', () => {
    const pack = buildPack(makeDoc()) as unknown as Record<string, unknown>;
    const broken = parsePack(JSON.stringify({ ...pack, format: 'other-pack' }));
    expect(broken.issues.join('\n')).toMatch(/format 必须为 "failfish-pack"/);
    const badVersion = parsePack(JSON.stringify({ ...pack, version: 2 }));
    expect(badVersion.issues.join('\n')).toMatch(/不支持的资源包版本 2/);
  });

  it('manifest 必填字段缺失 / kind / createdAt / settings / 数组字段', () => {
    const pack = buildPack(makeDoc()) as unknown as Record<string, unknown>;
    const manifest = pack.manifest as Record<string, unknown>;
    const broken = parsePack(
      JSON.stringify({ ...pack, manifest: { ...manifest, name: '', kind: 'console', createdAt: '', settings: 1 } }),
    );
    const text = broken.issues.join('\n');
    expect(text).toMatch(/manifest 缺少必填字符串字段 name/);
    expect(text).toMatch(/manifest\.kind 必须是/);
    expect(text).toMatch(/manifest\.createdAt 必须是非空字符串/);
    expect(text).toMatch(/manifest\.settings 必须是对象/);
    const badArrays = parsePack(JSON.stringify({ ...pack, manifest: { ...manifest, libraries: 1, plugins: 'x' } }));
    expect(badArrays.issues.join('\n')).toMatch(/manifest\.libraries 必须是数组/);
    expect(badArrays.issues.join('\n')).toMatch(/manifest\.plugins 必须是数组/);
  });

  it('project 必填与 formatVersion', () => {
    const pack = buildPack(makeDoc()) as unknown as Record<string, unknown>;
    const project = pack.project as Record<string, unknown>;
    const broken = parsePack(JSON.stringify({ ...pack, project: { ...project, formatVersion: 9, name: '', nodes: [] } }));
    const text = broken.issues.join('\n');
    expect(text).toMatch(/project\.formatVersion 必须为 1/);
    expect(text).toMatch(/project 缺少必填字符串字段 name/);
    expect(text).toMatch(/project\.nodes 必须是对象/);
  });

  it('资产条目字段校验（kind/encoding/data base64 合法性）', () => {
    const pack = buildPack(makeDoc()) as unknown as Record<string, unknown>;
    const assets = [...(pack.assets as Array<Record<string, unknown>>)];
    assets.push({ id: 'bad', name: 'x', mime: 'x', kind: 'video', encoding: 'hex', data: '!!not-base64!!' });
    assets.push({ name: 'no-id' });
    const broken = parsePack(JSON.stringify({ ...pack, assets }));
    const text = broken.issues.join('\n');
    expect(text).toMatch(/kind 必须是/);
    expect(text).toMatch(/encoding 必须为 "base64"/);
    expect(text).toMatch(/含非法 base64 字符/);
    expect(text).toMatch(/assets\[3\] 缺少必填字符串字段 id/);
  });

  it('资产引用闭环：文档引用缺字节 / 资产未被引用 / id 重复', () => {
    const doc = makeDoc();
    const pack = buildPack(doc) as unknown as Record<string, unknown>;
    // 1) 文档引用了没有二进制的资产
    const noBytes = parsePack(
      JSON.stringify({ ...pack, assets: (pack.assets as Array<Record<string, unknown>>).filter((a) => a.id !== 'ast_b') }),
    );
    expect(noBytes.issues.join('\n')).toMatch(/project\.assets\.ast_b 在 assets 数组中缺少二进制数据/);
    // 2) assets 中存在未被文档引用的资产
    const orphan = buildPack(makeDoc()) as unknown as Record<string, unknown>;
    const assets = [...(orphan.assets as Array<Record<string, unknown>>), { ...(orphan.assets as Array<Record<string, unknown>>)[0]!, id: 'ast_orphan', data: 'AAAA' }];
    const unreferenced = parsePack(JSON.stringify({ ...orphan, assets }));
    expect(unreferenced.issues.join('\n')).toMatch(/ast_orphan 未被 project\.assets 引用/);
    // 3) 资产 id 重复
    const dup = buildPack(makeDoc()) as unknown as Record<string, unknown>;
    const dupAssets = [...(dup.assets as Array<Record<string, unknown>>), { ...(dup.assets as Array<Record<string, unknown>>)[0]!, data: 'AAAA' }];
    const duplicated = parsePack(JSON.stringify({ ...dup, assets: dupAssets }));
    expect(duplicated.issues.join('\n')).toMatch(/id 重复/);
  });

  it('packToDoc：结构无效时返回 issues 且不产出 doc', () => {
    const pack = buildPack(makeDoc()) as unknown as ResourcePack;
    const broken = packToDoc({ ...pack, version: 99 } as unknown as ResourcePack);
    expect(broken.doc).toBeUndefined();
    expect(broken.issues.length).toBeGreaterThan(0);
  });
});

describe('base64 编解码', () => {
  it('空数组 → 空串；空串 → 空数组', () => {
    expect(bytesToBase64(new Uint8Array(0))).toBe('');
    expect(base64ToBytes('').length).toBe(0);
  });

  it('全 256 字节取值往返', () => {
    const bytes = gradientBytes(256);
    const text = bytesToBase64(bytes);
    expect(Array.from(base64ToBytes(text))).toEqual(Array.from(bytes));
  });

  it('大数组走分块路径（> 30720 字节）', () => {
    const bytes = gradientBytes(100_000);
    const text = bytesToBase64(bytes);
    expect(text.length).toBeGreaterThan(100_000);
    expect(Array.from(base64ToBytes(text))).toEqual(Array.from(bytes));
  });

  it('解码容忍空白与无效字符', () => {
    expect(Array.from(base64ToBytes('AQ ID'))).toEqual([1, 2, 3]); // 空白被剔除
    expect(base64ToBytes('###').length).toBe(0); // 全无效字符 → 空
  });
});
