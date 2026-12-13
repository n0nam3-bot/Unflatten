import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'n0nam3-bot';
const REPOSITORY = 'Unflatten';
const BRANCH = 'main';
const INDEX_START = '<!-- RAW_FILE_URL_INDEX:START -->';
const INDEX_END = '<!-- RAW_FILE_URL_INDEX:END -->';
const errors = [];
const warnings = [];

function walk(directory, relative = '') {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  const output = [];
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === '_site' || entry.name === 'node_modules') continue;
    const absolute = path.join(directory, entry.name);
    const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) output.push(...walk(absolute, nextRelative));
    else if (entry.isFile() && !(nextRelative.startsWith('uploads/') && entry.name.endsWith('.zip'))) output.push(nextRelative);
  }
  return output;
}

function fail(message) {
  errors.push(message);
}

function isExternal(reference) {
  return /^(?:[a-z]+:)?\/\//i.test(reference) || reference.startsWith('data:') || reference.startsWith('blob:') || reference.startsWith('mailto:') || reference.startsWith('tel:') || reference.startsWith('#');
}

function resolveLocalReference(fromFile, reference) {
  const cleanReference = reference.split(/[?#]/, 1)[0];
  if (!cleanReference || isExternal(reference)) return;
  const resolved = cleanReference.startsWith('/')
    ? path.join(ROOT, cleanReference.slice(1))
    : path.resolve(path.dirname(fromFile), cleanReference);
  if (!fs.existsSync(resolved)) fail(`Broken local reference: ${path.relative(ROOT, fromFile)} -> ${reference}`);
}

function validateBalanced(source, file) {
  let braces = 0;
  let parentheses = 0;
  let bracket = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = 0; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (current === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (current === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (current === '\\') escaped = true;
      else if (current === quote) quote = null;
      continue;
    }
    if (current === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (current === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (current === '"' || current === "'" || current === '`') { quote = current; continue; }
    if (current === '{') braces += 1;
    if (current === '}') braces -= 1;
    if (current === '(') parentheses += 1;
    if (current === ')') parentheses -= 1;
    if (current === '[') bracket += 1;
    if (current === ']') bracket -= 1;
    if (braces < 0 || parentheses < 0 || bracket < 0) break;
  }
  if (braces !== 0 || parentheses !== 0 || bracket !== 0 || quote || blockComment) {
    fail(`Unbalanced syntax delimiters in ${path.relative(ROOT, file)}`);
  }
}

function buildFileIndexEntries(allFiles) {
  return [...allFiles]
    .sort((a, b) => a.localeCompare(b))
    .map((file) => `- \`${file}\` — https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${BRANCH}/${file}`)
    .join('\n');
}

function updateFileIndex(allFiles) {
  const indexPath = path.join(ROOT, 'FILE_INDEX.md');
  if (!fs.existsSync(indexPath)) {
    fail('FILE_INDEX.md is missing; cannot regenerate the raw URL index.');
    return;
  }
  const source = fs.readFileSync(indexPath, 'utf8');
  const start = source.indexOf(INDEX_START);
  const end = source.indexOf(INDEX_END);
  if (start < 0 || end < 0 || end <= start) {
    fail('FILE_INDEX.md raw URL index markers are missing or out of order.');
    return;
  }
  const entries = buildFileIndexEntries(allFiles);
  const replacement = `${INDEX_START}\n${entries}\n${INDEX_END}`;
  const updated = `${source.slice(0, start)}${replacement}${source.slice(end + INDEX_END.length)}`;
  fs.writeFileSync(indexPath, updated);
}

function validateFileIndex(allFiles) {
  const indexPath = path.join(ROOT, 'FILE_INDEX.md');
  if (!fs.existsSync(indexPath)) {
    fail('FILE_INDEX.md is missing; the repository raw URL index cannot be checked.');
    return;
  }
  const source = fs.readFileSync(indexPath, 'utf8');
  const start = source.indexOf(INDEX_START);
  const end = source.indexOf(INDEX_END);
  if (start < 0 || end < 0 || end <= start) {
    fail('FILE_INDEX.md raw URL index markers are missing or out of order.');
    return;
  }
  const actual = source.slice(start + INDEX_START.length, end).trim();
  const expected = buildFileIndexEntries(allFiles);
  if (actual !== expected) {
    fail('FILE_INDEX.md is stale. Run node tests/audit.js --update-file-index to regenerate it.');
  }
}

async function checkModuleExports() {
  const expected = [
    ['src/core/reconstructor.js', ['reconstructFromImages', 'getReconstructionStages']],
    ['src/utils/image-processing.js', ['createSilhouetteMask', 'prepareViewSilhouettes']],
    ['src/utils/mesh-exporters.js', ['meshToOBJ', 'createBufferGeometry', 'downloadOBJ', 'downloadGLB']]
  ];
  for (const [relative, exportsNeeded] of expected) {
    const absolute = path.join(ROOT, relative);
    try {
      const loaded = await import(pathToFileURL(absolute).href);
      for (const name of exportsNeeded) {
        if (!(name in loaded)) fail(`${relative} is missing expected export: ${name}`);
      }
    } catch (error) {
      fail(`Could not import ${relative}: ${error.message}`);
    }
  }
}

async function main() {
  const allFiles = walk(ROOT).sort((a, b) => a.localeCompare(b));
  const updateIndex = process.argv.includes('--update-file-index') || process.argv.includes('--update-handoff-index');
  const required = [
    '.github/workflows/deploy-and-audit.yml',
    'uploads/.gitkeep',
    'HANDOFF.md',
    'README.md',
    'ROADMAP.md',
    'FILE_INDEX.md',
    'index.html',
    'styles.css',
    'src/ui/app.js',
    'src/core/reconstructor.js',
    'src/utils/image-processing.js',
    'src/utils/mesh-exporters.js',
    'tests/audit.js',
    'package.json'
  ];
  for (const file of required) {
    if (!fs.existsSync(path.join(ROOT, file))) fail(`Required project file is missing: ${file}`);
  }

  const htmlPath = path.join(ROOT, 'index.html');
  const cssPath = path.join(ROOT, 'styles.css');
  if (fs.existsSync(htmlPath)) {
    const html = fs.readFileSync(htmlPath, 'utf8');
    for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
      resolveLocalReference(htmlPath, match[1]);
    }
    const ids = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((match) => match[1]);
    if (new Set(ids).size !== ids.length) fail('index.html contains duplicate element IDs.');
    if (!/<html\b/i.test(html) || !/<\/html>/i.test(html)) fail('index.html is missing its document boundary.');
    const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    const tagStack = [];
    for (const match of html.matchAll(/<!--[\s\S]*?-->|<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi)) {
      if (match[0].startsWith('<!--')) continue;
      const tag = match[1].toLowerCase();
      const isClosing = /^<\//.test(match[0]);
      const isSelfClosing = /\/>$/.test(match[0]);
      if (isClosing) {
        const openTag = tagStack.pop();
        if (openTag !== tag) fail(`HTML tag mismatch in index.html: expected </${openTag || 'none'}> but found </${tag}>.`);
      } else if (!isSelfClosing && !voidTags.has(tag)) {
        tagStack.push(tag);
      }
    }
    if (tagStack.length) fail(`index.html has unclosed HTML tags: ${tagStack.join(', ')}.`);
    const importMap = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
    if (!importMap) fail('index.html is missing its Three.js import map.');
    else {
      try { JSON.parse(importMap[1]); } catch (error) { fail(`Invalid import map JSON: ${error.message}`); }
    }
  }

  if (fs.existsSync(cssPath)) {
    const css = fs.readFileSync(cssPath, 'utf8');
    validateBalanced(css, cssPath);
    for (const match of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      resolveLocalReference(cssPath, match[1].trim());
    }
    for (const match of css.matchAll(/@import\s+["']([^"']+)["']/gi)) {
      resolveLocalReference(cssPath, match[1]);
    }
  }

  for (const relative of allFiles.filter((file) => file.endsWith('.js'))) {
    const absolute = path.join(ROOT, relative);
    const syntax = spawnSync(process.execPath, ['--check', absolute], { encoding: 'utf8' });
    if (syntax.status !== 0) fail(`JavaScript syntax error in ${relative}: ${(syntax.stderr || syntax.stdout).trim()}`);
    const source = fs.readFileSync(absolute, 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*)["']([^"']+)["']/g)) {
      const specifier = match[1];
      if (specifier.startsWith('.') || specifier.startsWith('/')) resolveLocalReference(absolute, specifier);
    }
  }

  if (updateIndex) updateFileIndex(allFiles);
  validateFileIndex(allFiles);
  await checkModuleExports();

  if (errors.length) {
    console.error(`\nUNFLATTEN AUDIT FAILED (${errors.length} error(s))`);
    for (const error of errors) console.error(`- ${error}`);
    process.exitCode = 1;
    return;
  }
  console.log(`UNFLATTEN AUDIT PASSED — ${allFiles.length} repository files checked.`);
  console.log('✓ Required files, HTML references, CSS delimiters, JS syntax, relative imports, and core exports are valid.');
  if (updateIndex) console.log('✓ FILE_INDEX.md raw URL index regenerated.');
  console.log('✓ FILE_INDEX.md matches the current repository file tree.');
  for (const warning of warnings) console.warn(`WARNING: ${warning}`);
}

main().catch((error) => {
  console.error(`Audit runner failed: ${error.stack || error.message}`);
  process.exitCode = 1;
});
