/**
 * 项目模板：新建项目时按类型预置类库与可选模块声明。
 * 模板只写「声明」（ModuleRef），真正加载由注册表/宿主完成。
 */
import type { ProjectDoc, ProjectKind } from '@failfish-studio/core';
import { addExtensionRef, addLibraryRef, createEmptyProjectDoc } from '@failfish-studio/core';

export interface TemplateDef {
  kind: ProjectKind;
  title: string;
  description: string;
  /** 预置类库（lib-*，layer=library） */
  libraries: string[];
  /** 预置可选模块（module-*，layer=module；声明写入 doc.extensions） */
  modules: string[];
}

export const PROJECT_TEMPLATES: TemplateDef[] = [
  {
    kind: '2d',
    title: '2D 项目',
    description: '平面场景 + 2D 摄像机，含 2D 基础/数学/物理/合成器类库。',
    libraries: ['lib-2d-essentials', 'lib-math', 'lib-physics', 'lib-synth'],
    modules: [],
  },
  {
    kind: '3d',
    title: '3D 项目',
    description: '透视 3D 场景，含 2D 基础/数学/物理/合成器类库与 3D、着色器、动画可选模块。',
    libraries: ['lib-2d-essentials', 'lib-math', 'lib-physics', 'lib-synth'],
    modules: ['module-3d', 'module-shaders', 'module-animation'],
  },
  {
    kind: 'blank',
    title: '空白项目',
    description: '不预置任何类库与模块，从零开始。',
    libraries: [],
    modules: [],
  },
];

/**
 * 把模板预置写入文档：
 * - libraries → doc.libraries（source 'builtin'）
 * - modules → doc.extensions（source 'builtin'；ProjectDoc 无独立 modules 字段，
 *   manifest layer='module' 的可选模块声明统一落在 extensions 槽）
 * version 用 '*' 表示「跟随内置包版本，不做精确锁定」。
 */
export function applyTemplate(doc: ProjectDoc): void {
  const template = PROJECT_TEMPLATES.find((t) => t.kind === doc.kind);
  if (!template) return;
  for (const libraryId of template.libraries) {
    addLibraryRef(doc, { id: libraryId, version: '*', source: 'builtin' });
  }
  for (const moduleId of template.modules) {
    addExtensionRef(doc, { id: moduleId, version: '*', source: 'builtin' });
  }
}

/** 从模板创建工程文档（createEmptyProjectDoc + applyTemplate） */
export function createFromTemplate(kind: ProjectKind, name: string): ProjectDoc {
  const doc = createEmptyProjectDoc(kind, name);
  applyTemplate(doc);
  return doc;
}
