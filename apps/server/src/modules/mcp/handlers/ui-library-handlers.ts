import { ATOMIC_CONTROLS, escapeHtml, UI_TOKEN_SPECS } from '@persim/shared';
import { UI_LIBRARY_AGENT_RULES } from '../../ui-library/agent-guide.js';
import { convertLibraryPackage, isSafePackageFileKey, listPackageEndpoints } from '../../ui-library/package.js';
import {
  applyIncrementalLibraryUpdate,
  buildDraftDocument,
  getLibrary,
  getPublishedSnapshot,
  importLibraryDocument,
  publicationDraftToken,
  listItems,
  listVersions,
  publishLibrary,
  reportGap,
  resolveProjectEndpoint,
  restoreVersionToDraft,
  type EndpointRow
} from '../../ui-library/service.js';
import { SHARED_UI_KIT_GUIDE } from '../../templates/design-system.js';
import { toolResult, type ProductToolContext, type ProductToolResult } from './shared.js';
import { resolveActiveProject, PROJECT_NOT_FOUND, isPlainObject } from '../../../utils/primitives.js';
import { UiLibraryError } from '../../templates/template-validation.js';

const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;

export function resolveProjectEndpointForMcp(
  ctx: ProductToolContext,
  args: Record<string, unknown>
): { projectId: string; endpoint: EndpointRow } | ProductToolResult {
  const projectRef = String(args.projectId ?? '').trim();
  const endpointRef = String(args.endpoint ?? '').trim();
  if (!projectRef || !endpointRef) return toolResult({ error: 'projectId and endpoint (id or code) are required' }, true);
  const project = resolveActiveProject(ctx.db, projectRef);
  if (!project) return toolResult({ error: `${PROJECT_NOT_FOUND}：${projectRef}` }, true);
  const ep = resolveProjectEndpoint(ctx.db, project.id, endpointRef);
  if (!ep) return toolResult({ error: '当前项目中找不到指定的业务端' }, true);
  return { projectId: project.id, endpoint: ep };
}

const isResult = (v: { projectId: string; endpoint: EndpointRow } | ProductToolResult): v is ProductToolResult =>
  'content' in v;

/** Catalog of the endpoint's published library (no HTML). */
export function handleGetUiLibrary(ctx: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  if (Array.isArray(args.codes) && args.codes.length > 0) return handleGetUiLibraryItems(ctx, args);
  const resolved = resolveProjectEndpointForMcp(ctx, args);
  if (isResult(resolved)) return resolved;
  const ep = resolved.endpoint;
  const snap = getPublishedSnapshot(ctx.db, ep.id);
  if (!snap) {
    return toolResult({
      endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind },
      hasLibrary: false,
      message: '本端还没有已发布的自定义界面库，请直接使用平台注入的端配色 Token（--ui-*/--p-*）与 18 类标准原子控件（10 通用/移动端 + 8 PC 后台，atomicControls / data-ctrl）。',
      uiKitGuide: SHARED_UI_KIT_GUIDE,
      atomicControls: ATOMIC_CONTROLS.map(c => ({
        id: c.id,
        name: c.name,
        category: c.category,
        slots: c.slots,
        variants: c.variants,
        rules: c.rules,
        htmlSnippet: c.htmlSnippet
      }))
    });
  }
  const { doc, version } = snap;
  return toolResult({
    endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind },
    hasLibrary: true,
    version,
    rules: UI_LIBRARY_AGENT_RULES,
    atomicControls: ATOMIC_CONTROLS.map(c => ({
      id: c.id,
      name: c.name,
      category: c.category,
      slots: c.slots,
      variants: c.variants,
      rules: c.rules,
      htmlSnippet: c.htmlSnippet
    })),
    ...(doc.rules?.length ? { libraryRules: doc.rules } : {}),
    ...(doc.glossary && Object.keys(doc.glossary).length ? { glossary: doc.glossary } : {}),
    colorVariables: UI_TOKEN_SPECS.filter(s => s.cssVar).map(s => `${s.cssVar}（${s.label}）`),
    scenes: doc.scenes.map(s => ({
      code: s.code,
      name: s.name,
      category: s.category,
      purpose: s.purpose,
      requiredBlocks: s.requiredBlocks,
      allowedComponents: s.allowedComponents
    })),
    components: doc.components.map(c => ({
      code: c.code,
      name: c.name,
      category: c.category,
      purpose: c.purpose,
      slots: c.slots.map(sl => sl.name),
      states: Object.keys(c.states)
    }))
  });
}

/** Full HTML of up to 20 scenes / components by code. */
function handleGetUiLibraryItems(ctx: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  const resolved = resolveProjectEndpointForMcp(ctx, args);
  if (isResult(resolved)) return resolved;
  const ep = resolved.endpoint;
  const codes = Array.isArray(args.codes)
    ? [...new Set(args.codes.filter((c): c is string => typeof c === 'string').map(c => c.trim()))]
    : [];
  if (codes.length === 0) return toolResult({ error: 'codes must be a non-empty array of item codes' }, true);
  if (codes.length > 20) return toolResult({ error: 'at most 20 codes per call' }, true);
  const snap = getPublishedSnapshot(ctx.db, ep.id);
  if (!snap) return toolResult({ error: '本端还没有已发布的界面库' }, true);
  const items: unknown[] = [];
  const notFound: string[] = [];
  for (const code of codes) {
    const scene = snap.doc.scenes.find(s => s.code === code);
    const comp = snap.doc.components.find(c => c.code === code);
    if (scene) {
      items.push({
        kind: 'scene',
        code: scene.code,
        name: scene.name,
        purpose: scene.purpose,
        html: scene.html,
        requiredBlocks: scene.requiredBlocks,
        allowedComponents: scene.allowedComponents,
        devNotes: scene.devNotes
      });
    } else if (comp) {
      items.push({
        kind: 'component',
        code: comp.code,
        name: comp.name,
        purpose: comp.purpose,
        html: comp.html,
        slots: comp.slots,
        states: comp.states,
        devNotes: comp.devNotes
      });
    } else notFound.push(code);
  }
  return toolResult({
    version: snap.version,
    note: '样式由平台按端配色注入，只照抄 HTML，不要复制或改写样式。',
    items,
    ...(notFound.length ? { notFound, hint: '库里没有的控件请用 data-ui="missing" 占位并调用 report_missing_ui_component。' } : {})
  });
}

/** Records a component the page needs but the library lacks (merged by suggested code). */
export function handleReportMissingUiComponent(ctx: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  const resolved = resolveProjectEndpointForMcp(ctx, args);
  if (isResult(resolved)) return resolved;
  const ep = resolved.endpoint;
  try {
    const { gap, merged } = reportGap(ctx.db, ep, {
      suggestedCode: typeof args.suggestedCode === 'string' ? args.suggestedCode : '',
      purpose: String(args.purpose ?? ''),
      suggestion: typeof args.suggestion === 'string' ? args.suggestion : '',
      pageId: typeof args.pageId === 'string' && args.pageId.trim() ? args.pageId.trim() : null,
      workOrderId: typeof args.workOrderId === 'string' && args.workOrderId.trim() ? args.workOrderId.trim() : null,
      actor: ctx.auth.actor
    });
    const purposeAttr = escapeHtml(gap.purpose);
    return toolResult({
      ok: true,
      gapId: gap.id,
      merged,
      placeholder: `<div data-ui="missing" data-ui-purpose="${purposeAttr}"></div>`,
      message: merged ? '这个控件已有人上报，已把本页加入出处。' : '已加入本端「待补控件」清单，补齐并发布后页面会提示可按新版更新。'
    });
  } catch (err) {
    if (err instanceof UiLibraryError) return toolResult({ error: err.message }, true);
    throw err;
  }
}

function summarizeLibrary(ctx: ProductToolContext, ep: EndpointRow) {
  const library = getLibrary(ctx.db, ep.id);
  if (!library) return null;
  const items = listItems(ctx.db, library.id);
  return {
    id: library.id,
    name: library.name,
    publishedVersion: library.publishedVersion,
    draftDirty: library.draftDirty,
    draftToken: publicationDraftToken(ctx.db, ep, library, items),
    componentCount: items.filter(i => i.kind === 'component').length,
    sceneCount: items.filter(i => i.kind === 'scene').length,
    rulesCount: library.rules.length
  };
}

/** Imports a document/package or applies incremental updates to the endpoint library draft. */
export function handleImportOrUpdateUiLibrary(ctx: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  const resolved = resolveProjectEndpointForMcp(ctx, args);
  if (isResult(resolved)) return resolved;
  const { projectId, endpoint: ep } = resolved;

  if (args.dryRun !== undefined && typeof args.dryRun !== 'boolean') {
    return toolResult({ error: 'dryRun must be a boolean' }, true);
  }
  if (args.publish !== undefined) {
    return toolResult({ error: 'publish is not supported by import_or_update_ui_library; use publish_ui_library separately' }, true);
  }
  if (args.applyTokens !== undefined && typeof args.applyTokens !== 'boolean') {
    return toolResult({ error: 'applyTokens must be a boolean' }, true);
  }
  if (args.mode !== undefined && args.mode !== 'merge' && args.mode !== 'replace') {
    return toolResult({ error: 'mode must be "merge" or "replace"' }, true);
  }
  if (args.draftToken !== undefined && typeof args.draftToken !== 'string') {
    return toolResult({ error: 'draftToken must be a string' }, true);
  }
  const rawNote = args.note;
  if (rawNote !== undefined && typeof rawNote !== 'string') {
    return toolResult({ error: 'note must be a string' }, true);
  }
  const note = typeof rawNote === 'string' ? rawNote.trim().slice(0, 500) : '';
  const dryRun = args.dryRun === true;
  const applyTokens = args.applyTokens === true;

  const pkgArg = isPlainObject(args.package) ? args.package : null;
  if (args.package !== undefined && !pkgArg) {
    return toolResult({ error: 'package must be an object' }, true);
  }
  const rawFiles = pkgArg?.files ?? args.files;
  const rawManifest = pkgArg?.manifest ?? args.manifest;
  const rawPkgEp = pkgArg?.packageEndpoint ?? args.packageEndpoint;

  const isDocImport = args.document !== undefined;
  const isPkgImport = rawFiles !== undefined || rawManifest !== undefined || pkgArg !== null;
  const hasIncremental =
    args.name !== undefined ||
    args.baseCss !== undefined ||
    args.baseJs !== undefined ||
    args.rules !== undefined ||
    args.glossary !== undefined ||
    args.tokens !== undefined ||
    args.component !== undefined ||
    args.components !== undefined ||
    args.scene !== undefined ||
    args.scenes !== undefined ||
    args.deleteCodes !== undefined;

  if (isDocImport && isPkgImport) {
    return toolResult({ error: 'document 与 package（files/manifest）只能提供其一' }, true);
  }
  if ((isDocImport || isPkgImport) && hasIncremental) {
    return toolResult({ error: '整份导入（document/package）不能与增量字段在同一次请求中混用' }, true);
  }
  if (!isDocImport && !isPkgImport && !hasIncremental) {
    if (dryRun) {
      const library = getLibrary(ctx.db, ep.id);
      return toolResult({
        ok: true, projectId, endpoint: { id: ep.id, code: ep.code }, dryRun,
        draft: library ? buildDraftDocument(ctx.db, ep, library) : null,
        library: summarizeLibrary(ctx, ep)
      });
    }
    return toolResult({
      error: '请提供 document、package 文件或增量字段（component/components/scene/scenes/baseCss/baseJs/rules/glossary/name/deleteCodes）'
    }, true);
  }

  let report: Record<string, unknown>;
  let missingControlsCount = 0;

  if (isDocImport) {
    const r = importLibraryDocument(ctx.db, ep, args.document, {
      mode: args.mode,
      dryRun,
      applyTokens,
      expectedDraftToken: typeof args.draftToken === 'string' ? args.draftToken : undefined,
      note,
      actor: ctx.auth.actor
    });
    if (!r.ok) {
      return toolResult({ error: `导入文件有 ${r.errors.length} 处问题`, report: r }, true);
    }
    report = r as unknown as Record<string, unknown>;
  } else if (isPkgImport) {
    if (!isPlainObject(rawFiles)) {
      return toolResult({ error: 'files must be a plain object mapping relative paths to file text' }, true);
    }
    const files: Record<string, string> = {};
    let totalBytes = 0;
    for (const [k, v] of Object.entries(rawFiles)) {
      if (typeof v !== 'string') {
        return toolResult({ error: `files["${k}"] must be a string` }, true);
      }
      if (!isSafePackageFileKey(k)) {
        return toolResult({ error: `非法文件路径：${k}` }, true);
      }
      totalBytes += Buffer.byteLength(v, 'utf8');
      if (totalBytes > MAX_PACKAGE_BYTES) {
        return toolResult({ error: '库包文件总大小不能超过 8MB' }, true);
      }
      files[k] = v;
    }

    let manifest: unknown = rawManifest;
    if (manifest === undefined) {
      if (typeof files['library.json'] !== 'string') {
        return toolResult({ error: '缺少 manifest 或 files["library.json"]' }, true);
      }
      try {
        manifest = JSON.parse(files['library.json']) as unknown;
      } catch {
        return toolResult({ error: 'files["library.json"] 不是有效的 JSON' }, true);
      }
    } else if (!isPlainObject(manifest)) {
      return toolResult({ error: 'manifest must be an object' }, true);
    }

    const pkgEndpoints = listPackageEndpoints(manifest);
    if (pkgEndpoints.length === 0) {
      return toolResult({ error: 'library.json 里没有有效的 endpoints 定义' }, true);
    }
    let packageEndpoint = '';
    if (rawPkgEp !== undefined) {
      if (typeof rawPkgEp !== 'string' || !rawPkgEp.trim()) {
        return toolResult({ error: 'packageEndpoint must be a non-empty string' }, true);
      }
      packageEndpoint = rawPkgEp.trim();
    } else {
      const codeLower = ep.code.toLowerCase();
      const matched = pkgEndpoints.find(e => e.key.toLowerCase() === codeLower);
      if (matched) {
        packageEndpoint = matched.key;
      } else if (pkgEndpoints.length === 1) {
        packageEndpoint = pkgEndpoints[0]!.key;
      } else {
        return toolResult({
          error: `packageEndpoint is required when library.json defines multiple endpoints (${pkgEndpoints.map(e => e.key).join(', ')})`
        }, true);
      }
    }

    const converted = convertLibraryPackage({ manifest, files, packageEndpoint });
    if (!converted.doc) {
      return toolResult({
        error: converted.errors[0]?.message ?? '库包格式不对',
        report: { errors: converted.errors, warnings: converted.warnings }
      }, true);
    }
    missingControlsCount = converted.missingControls.length;
    const r = importLibraryDocument(ctx.db, ep, converted.doc, {
      mode: args.mode,
      dryRun,
      applyTokens,
      expectedDraftToken: typeof args.draftToken === 'string' ? args.draftToken : undefined,
      note,
      actor: ctx.auth.actor,
      extraErrors: converted.errors,
      extraWarnings: converted.warnings,
      missingControls: converted.missingControls
    });
    if (!r.ok) {
      return toolResult({ error: `库包有 ${r.errors.length} 处问题`, report: r }, true);
    }
    report = r as unknown as Record<string, unknown>;
  } else {
    if (args.mode !== undefined) {
      return toolResult({ error: 'mode is only used for document/package imports' }, true);
    }
    if (args.components !== undefined && !Array.isArray(args.components)) {
      return toolResult({ error: 'components must be an array' }, true);
    }
    if (args.scenes !== undefined && !Array.isArray(args.scenes)) {
      return toolResult({ error: 'scenes must be an array' }, true);
    }
    const components: unknown[] = [
      ...(args.component !== undefined ? [args.component] : []),
      ...(Array.isArray(args.components) ? args.components : [])
    ];
    const scenes: unknown[] = [
      ...(args.scene !== undefined ? [args.scene] : []),
      ...(Array.isArray(args.scenes) ? args.scenes : [])
    ];

    const r = applyIncrementalLibraryUpdate(ctx.db, ep, {
      dryRun,
      expectedDraftToken: args.draftToken,
      applyTokens,
      name: args.name,
      baseCss: args.baseCss,
      baseJs: args.baseJs,
      rules: args.rules,
      glossary: args.glossary,
      tokens: args.tokens,
      components,
      scenes,
      deleteCodes: args.deleteCodes as unknown[] | undefined,
      note,
      actor: ctx.auth.actor
    });
    if (args.tokens !== undefined && !applyTokens) {
      r.warnings.push({
        path: 'tokens',
        message: '传了 tokens 但未设 applyTokens: true，配色未写入端样式（如需改配色请设 applyTokens: true 或调用 update_endpoint_theme）'
      });
    }
    if (!r.ok) {
      return toolResult({ error: r.errors[0]?.message ?? '增量更新校验失败', report: r }, true);
    }
    report = r as unknown as Record<string, unknown>;
  }

  return toolResult({
    ok: true,
    projectId,
    endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind },
    dryRun,
    report,
    ...(missingControlsCount ? { missingControls: missingControlsCount } : {}),
    library: summarizeLibrary(ctx, ep)
  });
}

/** Publishes the endpoint UI library draft as an immutable version, or restores a historical version. */
export function handlePublishUiLibrary(ctx: ProductToolContext, args: Record<string, unknown>): ProductToolResult {
  const resolved = resolveProjectEndpointForMcp(ctx, args);
  if (isResult(resolved)) return resolved;
  const { projectId, endpoint: ep } = resolved;

  if (args.note !== undefined && typeof args.note !== 'string') {
    return toolResult({ error: 'note must be a string' }, true);
  }
  if (args.publish !== undefined && typeof args.publish !== 'boolean') {
    return toolResult({ error: 'publish must be a boolean' }, true);
  }
  let restoreVersion: number | undefined;
  if (args.restoreVersion !== undefined) {
    if (typeof args.restoreVersion !== 'number' || !Number.isInteger(args.restoreVersion) || args.restoreVersion < 1) {
      return toolResult({ error: 'restoreVersion must be a positive integer' }, true);
    }
    restoreVersion = args.restoreVersion;
  }

  if (typeof args.expectedDraftToken !== 'string' || !args.expectedDraftToken) {
    return toolResult({ error: 'expectedDraftToken is required; use library.draftToken from the reviewed draft' }, true);
  }
  if (args.publish === false && restoreVersion === undefined) {
    return toolResult({ error: 'publish: false requires restoreVersion' }, true);
  }
  const library = getLibrary(ctx.db, ep.id);
  if (!library) return toolResult({ error: '该端还没有界面库' }, true);

  if (args.expectedDraftToken !== publicationDraftToken(ctx.db, ep, library, listItems(ctx.db, library.id))) {
    return toolResult({ status: 409, error: '草稿已变化，请重新检查草稿后再提交 expectedDraftToken' }, true);
  }
  if (restoreVersion !== undefined) {
    restoreVersionToDraft(ctx.db, ep, library, restoreVersion, ctx.auth.actor);
    return toolResult({
      ok: true,
      projectId,
      endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind },
      restoredFromVersion: restoreVersion,
      published: false,
      library: summarizeLibrary(ctx, ep),
      versions: listVersions(ctx.db, library.id).slice(0, 10)
    });
  }

  const note = typeof args.note === 'string' ? args.note.trim().slice(0, 500) : '';
  const result = publishLibrary(ctx.db, ep, library, { note, actor: ctx.auth.actor, expectedDraftToken: args.expectedDraftToken });
  const updated = getLibrary(ctx.db, ep.id)!;

  return toolResult({
    ok: true,
    projectId,
    endpoint: { id: ep.id, code: ep.code, name: ep.name, kind: ep.kind },
    published: true,
    version: result.version,
    resolvedGaps: result.resolvedGaps,
    library: summarizeLibrary(ctx, ep),
    versions: listVersions(ctx.db, updated.id).slice(0, 10)
  });
}

export const UI_LIBRARY_TOOLS = [
  {
    name: 'get_ui_library',
    description: 'Get published endpoint UI library catalog + rules, or HTML for up to 20 codes.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        endpoint: { type: 'string', description: 'Endpoint ID or code' },
        codes: { type: 'array', items: { type: 'string' } }
      },
      required: ['projectId', 'endpoint']
    }
  },
  {
    name: 'report_missing_ui_component',
    description: 'Report a missing component (page keeps data-ui="missing" placeholder).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        endpoint: { type: 'string' },
        purpose: { type: 'string' },
        suggestedCode: { type: 'string' },
        suggestion: { type: 'string' },
        pageId: { type: 'string' },
        workOrderId: { type: 'string' }
      },
      required: ['projectId', 'endpoint', 'purpose']
    }
  },
  {
    name: 'import_or_update_ui_library',
    description: 'Import suria-ui-library JSON, local package (manifest+files), or incremental component/scene/CSS/JS/rules updates into the draft. Preview with dryRun: true, then repeat the same update with report.draftToken. Use dryRun alone to inspect the current draft and its library.draftToken for publish_ui_library.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        endpoint: { type: 'string', description: 'Endpoint ID or code' },
        mode: { type: 'string', enum: ['merge', 'replace'] },
        dryRun: { type: 'boolean' },
        applyTokens: { type: 'boolean' },
        draftToken: { type: 'string', description: 'Required for every non-preview import. Use report.draftToken from the matching dry run.' },
        note: { type: 'string' },
        tokens: { type: 'object' },
        package: { type: 'object', description: 'Package containing manifest, files and optional packageEndpoint.' },
        document: { type: 'object' },
        manifest: { type: 'object' },
        files: { type: 'object', description: 'Package path->text map' },
        packageEndpoint: { type: 'string' },
        name: { type: 'string' },
        baseCss: { type: 'string' },
        baseJs: { type: 'string' },
        rules: { type: 'array', items: { type: 'string' } },
        glossary: { type: 'object' },
        component: { type: 'object' },
        components: { type: 'array', items: { type: 'object' } },
        scene: { type: 'object' },
        scenes: { type: 'array', items: { type: 'object' } },
        deleteCodes: { type: 'array', items: { type: 'string' } }
      },
      required: ['projectId', 'endpoint']
    }
  },
  {
    name: 'publish_ui_library',
    description: 'Publish the reviewed draft as an immutable version. With restoreVersion, only restore to draft. Review the restored draft before a separate publication.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        endpoint: { type: 'string', description: 'Endpoint ID or code' },
        note: { type: 'string' },
        expectedDraftToken: { type: 'string', description: 'Required for publication and restoration. Use library.draftToken from the reviewed import preview, save or restore result.' },
        restoreVersion: { type: 'integer', description: 'Copy this version to the draft without publishing' },
        publish: { type: 'boolean', description: 'Omit or use true to publish. With restoreVersion, either boolean only restores the draft.' }
      },
      required: ['projectId', 'endpoint', 'expectedDraftToken']
    }
  }
] as const;
