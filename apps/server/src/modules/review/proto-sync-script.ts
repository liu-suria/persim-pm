// Embedded in the standalone, dependency-free Node CLI.
const storageHelpers = String.raw`
function cleanRelative(name) {
  if (name.split('/').some(part => !part || part === '.' || part === '..') || name.includes('\\')) {
    throw new Error('Invalid output filename');
  }
  return name;
}

function writeManaged(file, content) {
  const name = cleanRelative(relative(outRoot, file).split(sep).join('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  const hash = createHash('sha256').update(content).digest('hex');
  if (createHash('sha256').update(readFileSync(file)).digest('hex') !== hash) throw new Error('Write verification failed: ' + name);
  managed[name] = hash;
}

function previousManifest(dir) {
  const file = join(dir,'handoff.json');
  if (!lstatSync(file, {throwIfNoEntry:false})?.isFile()) return null;
  const manifest = JSON.parse(readFileSync(file,'utf8'));
  if (!manifest?.counts || !manifest.syncedAt || !manifest.origin) throw new Error('Unrecognized handoff.json');
  return manifest;
}

function publishDirectory(dest) {
  const parent = dirname(dest), prefix = '.' + basename(dest) + '-sync-';
  // POSIX cannot rename a symlink over a real directory. Journal this one-time transition;
  // subsequent generations switch through a single rename.
  const migration = join(parent,'.' + basename(dest) + '-sync-migration.json');
  if (lstatSync(migration,{throwIfNoEntry:false})) {
    if (!lstatSync(migration).isFile()) throw new Error('Invalid sync migration receipt');
    const {archive} = JSON.parse(readFileSync(migration,'utf8'));
    if (typeof archive !== 'string' || basename(archive) !== archive || !archive.startsWith(prefix) ||
        !archive.endsWith('.previous')) throw new Error('Invalid sync migration directory');
    if (!lstatSync(dest,{throwIfNoEntry:false})) renameSync(join(parent,archive),dest);
    rmSync(migration);
  }
  const entry = lstatSync(dest,{throwIfNoEntry:false});
  let previous, ownedGeneration = false;
  if (entry?.isSymbolicLink()) {
    const link = readlinkSync(dest);
    if (basename(link) !== link || !link.startsWith(prefix)) throw new Error('Unrecognized output symlink');
    previous = join(parent,link);
    if (!lstatSync(previous).isDirectory()) throw new Error('Invalid previous output');
    ownedGeneration = true;
  } else if (entry) {
    if (!entry.isDirectory()) throw new Error('Output must be a directory');
    previous = dest;
  }
  const old = previous && previousManifest(previous);
  if (ownedGeneration && old?.formatVersion !== 2) throw new Error('Invalid managed output');
  const legacy = old && !old.managedFiles;
  const oldFiles = new Set(Object.keys(old?.managedFiles ?? {}));
  if (old) oldFiles.add('handoff.json');
  const oldDirs = new Set();
  for (const path of oldFiles) {
    const parts = path.split('/');
    for (let i=1; i<parts.length; i++) oldDirs.add(parts.slice(0,i).join('/'));
  }
  function preserve(dir, rel) {
    for (const entry of readdirSync(dir,{withFileTypes:true})) {
      const name = rel ? rel + '/' + entry.name : entry.name;
      if (oldFiles.has(name)) continue;
      // Old releases did not inventory files. Retain the complete original separately for recovery.
      if (legacy && /^(?:requirements\/[^/]+\/(?:PRD\.md|pages\/[^/]+\.html)|contracts\/[^/]+\.(?:json|yaml)|style-kits\/[^/]+\.(?:json|md)|(?:field-registry|menu-blueprint)\.json)$/.test(name)) continue;
      const from = join(dir,entry.name), to = join(outRoot,name);
      if (entry.isDirectory()) {
        const legacyDir = legacy && /^(?:contracts|style-kits|requirements(?:\/[^/]+(?:\/pages)?)?)$/.test(name);
        if (!oldDirs.has(name) && !legacyDir) mkdirSync(to,{recursive:true});
        preserve(from,name);
      } else {
        if (lstatSync(to,{throwIfNoEntry:false})) throw new Error('Output conflicts with user file: ' + name);
        mkdirSync(dirname(to),{recursive:true});
        cpSync(from,to,{verbatimSymlinks:true,errorOnExist:true,force:false});
      }
    }
  }
  if (previous) preserve(previous,'');
  const link = outRoot + '.link';
  symlinkSync(basename(outRoot),link,'dir');
  let archive;
  try {
    if (entry && !ownedGeneration) {
      archive = outRoot + '.previous';
      writeFileSync(migration,JSON.stringify({archive:basename(archive)}),{flag:'wx',mode:0o600});
      renameSync(dest,archive);
    }
    renameSync(link,dest);
    installed = true;
  } catch (err) {
    if (archive && !lstatSync(dest,{throwIfNoEntry:false})) renameSync(archive,dest);
    throw err;
  } finally {
    rmSync(link,{force:true});
  }
  if (archive) rmSync(migration,{force:true});
  if (archive) console.log('[proto-sync] Original directory preserved at ' + archive);
  if (ownedGeneration) rmSync(previous,{recursive:true,force:true});
}
`;

/** Generates the downloadable zero-dependency `proto-sync.mjs` CLI for a project. */
export function buildProtoSyncScript(
  origin: string,
  project: { name: string; slug: string }
): string {
  const safeOrigin = JSON.stringify(origin.replace(/\/+$/, ''));
  const safeProjectName = JSON.stringify(project.name);
  const safeProjectSlug = JSON.stringify(project.slug);

  return `#!/usr/bin/env node
/**
 * Suria PM v2 — Local Spec & Prototype Sync CLI (proto-sync.mjs)
 * Project: ${project.name.replace(/\*\//g, '')} (${project.slug.replace(/\*\//g, '')})
 *
 * Usage:
 *   node proto-sync.mjs [--req <CODE>] [--out .proto-spec] [--origin <url>]
 *
 * Environment variables:
 *   SURIA_DEV_TOKEN  Read the project token from this environment variable
 */
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';

let outRoot;
let installed = false;
const managed = Object.create(null);
${storageHelpers}

const DEFAULT_ORIGIN = ${safeOrigin};
const PROJECT_NAME = ${safeProjectName};
const PROJECT_SLUG = ${safeProjectSlug};

function printHelp() {
  console.log(\`Suria proto-sync CLI (\${PROJECT_NAME} / \${PROJECT_SLUG})

Usage:
  node proto-sync.mjs [--req <CODE>] [--out .proto-spec] [--origin <url>]

Options:
  SURIA_DEV_TOKEN   Read the Dev Token from the environment (e.g. a secret manager)
  --req <code|id>   Optional requirement code or ID to filter sync scope
  --out <dir>       Output directory (default: .proto-spec)
  --origin <url>    Override server origin (alias: --url, default: \${DEFAULT_ORIGIN})
  -h, --help        Show this help message
\`);
}

function parseArgs(argv) {
  const opts = {
    token: process.env.SURIA_DEV_TOKEN || '',
    req: '',
    out: '.proto-spec',
    origin: DEFAULT_ORIGIN,
    help: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    const eqIdx = arg.indexOf('=');
    const key = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const val = eqIdx >= 0 ? arg.slice(eqIdx + 1) : argv[i + 1];
    if (key === '--token') {
      opts.token = val || '';
      if (eqIdx < 0) i += 1;
    } else if (key === '--req' || key === '--requirement') {
      opts.req = val || '';
      if (eqIdx < 0) i += 1;
    } else if (key === '--out') {
      opts.out = val || '.proto-spec';
      if (eqIdx < 0) i += 1;
    } else if (key === '--origin' || key === '--url') {
      opts.origin = (val || DEFAULT_ORIGIN).replace(/\\/+$/, '');
      if (eqIdx < 0) i += 1;
    } else if (key === '--project') {
      // Accepted for compatibility with legacy flag styles; project scope is pinned by dev token
      if (eqIdx < 0) i += 1;
    }
  }
  return opts;
}

function sanitizeFilename(input, fallback = 'item') {
  const cleaned = String(input || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return !cleaned || cleaned === '.' || cleaned === '..' ? fallback : cleaned;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (!opts.token.trim()) {
    console.error('[proto-sync] Set SURIA_DEV_TOKEN before syncing.');
    printHelp();
    process.exit(1);
  }

  const baseUrl = opts.origin.replace(/\\/+$/, '');
  const query = opts.req.trim()
    ? \`?requirementId=\${encodeURIComponent(opts.req.trim())}\`
    : '';
  const url = \`\${baseUrl}/api/dev/handoff\${query}\`;

  console.log(\`[proto-sync] Fetching confirmed handoff from \${url} ...\`);
  const res = await fetch(url, {
    redirect: 'error',
    headers: {
      Authorization: \`Bearer \${opts.token.trim()}\`,
      Accept: 'application/json'
    }
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error(\`[proto-sync] Request failed (HTTP \${res.status}): \${errText || res.statusText}\`);
    process.exit(1);
  }

  const handoff = await res.json();
  const dest = resolve(process.cwd(), opts.out);
  if (dest === dirname(dest) || process.cwd() === dest || process.cwd().startsWith(dest + sep)) throw new Error('Choose a dedicated output directory');
  mkdirSync(dirname(dest),{recursive:true});
  outRoot = mkdtempSync(join(dirname(dest),'.' + basename(dest) + '-sync-'));
  if (!Array.isArray(handoff.confirmedRequirements) || !Array.isArray(handoff.publishedContracts))
    throw new Error('Incomplete handoff response');

  const requirements = Array.isArray(handoff.confirmedRequirements) ? handoff.confirmedRequirements : [];
  const contracts = Array.isArray(handoff.publishedContracts) ? handoff.publishedContracts : [];
  const styleKits = Array.isArray(handoff.endpointStyleKits) ? handoff.endpointStyleKits : [];
  const fieldRegistry = Array.isArray(handoff.fieldRegistry) ? handoff.fieldRegistry : null;
  const openIssues = Array.isArray(handoff.openIssues) ? handoff.openIssues : [];

  if (opts.req.trim() && requirements.length === 0) {
    console.warn(\`[proto-sync] Warning: --req "\${opts.req.trim()}" matched 0 confirmed requirements.\`);
  }

  let pagesCount = 0;

  // 1. Confirmed Requirements (PRD Markdown + Prototype HTMLs)
  for (const req of requirements) {
    const reqDirName = sanitizeFilename(req.code || req.id, 'req');
    const reqDir = join(outRoot, 'requirements', reqDirName);
    mkdirSync(reqDir, { recursive: true });

    const prdMarkdown = req?.milestone?.prdMarkdown ?? '';
    writeManaged(join(reqDir, 'PRD.md'), String(prdMarkdown));

    const pages = Array.isArray(req.pages) ? req.pages : [];
    if (pages.length > 0) {
      const pagesDir = join(reqDir, 'pages');
      mkdirSync(pagesDir, { recursive: true });
      for (const pg of pages) {
        const pageFile = \`\${sanitizeFilename(pg.code || pg.id, 'page')}.html\`;
        const html = pg?.milestone?.html ?? '';
        writeManaged(join(pagesDir, pageFile), String(html));
        pagesCount += 1;
      }
    }
  }

  // 2. Published OpenAPI Contracts
  if (contracts.length > 0) {
    const contractsDir = join(outRoot, 'contracts');
    mkdirSync(contractsDir, { recursive: true });
    for (const c of contracts) {
      const ext = String(c.format || 'json').toLowerCase() === 'yaml' ? 'yaml' : 'json';
      if (typeof c.id !== 'string' || !c.id) throw new Error('Contract is missing its ID');
      const identity = Buffer.from(c.id).toString('base64url');
      const base = identity + '-' + sanitizeFilename(\`\${c.title || c.id}-v\${c.version || '1.0.0'}\`, 'contract');
      writeManaged(join(contractsDir, \`\${base}.\${ext}\`), String(c.specText ?? ''));
    }
  }

  // 3. Endpoint Style Kits
  if (styleKits.length > 0) {
    const kitsDir = join(outRoot, 'style-kits');
    mkdirSync(kitsDir, { recursive: true });
    for (const kit of styleKits) {
      const code = sanitizeFilename(kit.endpointCode || kit.endpointId, 'endpoint');
      writeManaged(join(kitsDir, \`\${code}.json\`), JSON.stringify(kit, null, 2));
      if (kit.mcpGuide) {
        writeManaged(join(kitsDir, \`\${code}.md\`), String(kit.mcpGuide));
      }
    }
  }

  // 4. Field Registry
  if (fieldRegistry) {
    writeManaged(join(outRoot, 'field-registry.json'), JSON.stringify(fieldRegistry, null, 2));
  }

  // 4b. Menu Blueprint (non-fatal)
  const projectRef = handoff?.project?.id || PROJECT_SLUG;
  const blueprint = await fetch(
    \`\${baseUrl}/api/projects/\${encodeURIComponent(projectRef)}/menu-blueprint?format=json\`,
    { headers: { Authorization: \`Bearer \${opts.token.trim()}\`, Accept: 'application/json' }, redirect: 'error' }
  ).then(res => res.ok ? res.json() : null).catch(() => null);
  if (blueprint) writeManaged(join(outRoot, 'menu-blueprint.json'), JSON.stringify(blueprint, null, 2));

  // 5. Handoff Manifest Summary
  const manifest = {
    formatVersion: 2,
    managedFiles: managed,
    syncedAt: new Date().toISOString(),
    origin: baseUrl,
    filter: opts.req.trim() || null,
    project: handoff.project ?? null,
    endpoints: handoff.endpoints ?? [],
    specs: handoff.specs ?? [],
    openIssues,
    counts: {
      requirements: requirements.length,
      pages: pagesCount,
      contracts: contracts.length,
      styleKits: styleKits.length,
      fieldRegistry: fieldRegistry ? fieldRegistry.length : 0,
      openIssues: openIssues.length
    }
  };
  writeManaged(join(outRoot, 'handoff.json'), JSON.stringify(manifest, null, 2));

  publishDirectory(dest);
  console.log(
    \`[proto-sync] Done! Synced \${requirements.length} requirement(s), \${pagesCount} page(s), \${contracts.length} contract(s), \${styleKits.length} style kit(s), \${fieldRegistry ? fieldRegistry.length : 0} field rule(s), \${openIssues.length} open issue(s) -> \${dest}\`
  );
}

main().catch(err => {
  console.error('[proto-sync] Unexpected error:', err?.message || err);
  process.exitCode = 1;
}).finally(() => {
  if (outRoot && !installed) rmSync(outRoot,{recursive:true,force:true});
});
`;
}
