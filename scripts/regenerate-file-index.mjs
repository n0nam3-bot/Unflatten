import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'n0nam3-bot';
const REPOSITORY = 'Unflatten';
const BRANCH = 'main';
const START = '<!-- RAW_FILE_URL_INDEX:START -->';
const END = '<!-- RAW_FILE_URL_INDEX:END -->';

// The v0.8.7 source migration runs after release preparation and before the
// independent index is generated, so every migrated path is audited/indexed.
const packageVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
if (packageVersion === '0.8.7') await import('./apply-v087.mjs');

// The legacy template-quality preflight rewrites the selector paragraph with
// copy claiming the stable visual hull is the default. Template-guided became
// the selected development path in v0.8.5, so preserve that current UI contract
// and repair the migration source itself before release-preflight repeats it.
const activeSelectorParagraph = '<p>Template-guided is the active browser development path. The older blocky visual-hull remains available only as a coarse fallback, not the target model quality. This procedural surface and its photo atlas are still experimental; they do not infer hidden anatomy or create a rig.</p>';
const legacySelectorParagraph = '<p>Template mode fits a procedural unified surface and projects genuine-view photos into a UV atlas. It remains experimental; the stable visual hull stays the default. The atlas does not infer hidden anatomy or create a rig.</p>';
const qualityPatchPath = path.join(ROOT, 'scripts/apply-template-quality.mjs');
let qualityPatch = fs.readFileSync(qualityPatchPath, 'utf8');
if (qualityPatch.includes(legacySelectorParagraph)) {
  qualityPatch = qualityPatch.replace(legacySelectorParagraph, activeSelectorParagraph);
  fs.writeFileSync(qualityPatchPath, qualityPatch);
} else if (!qualityPatch.includes(activeSelectorParagraph)) {
  throw new Error('Could not safely locate the legacy/current reconstruction-selector copy in scripts/apply-template-quality.mjs.');
}

const htmlPath = path.join(ROOT, 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');
if (html.includes(legacySelectorParagraph)) {
  html = html.replace(legacySelectorParagraph, activeSelectorParagraph);
  fs.writeFileSync(htmlPath, html);
} else if (!html.includes(activeSelectorParagraph)) {
  throw new Error('Could not safely restore the Template-guided active-path paragraph in index.html.');
}
console.log('✓ Restored Template-guided selector guidance and fixed its repeatable legacy migration.');

function isVersionAtLeast(current, minimum) {
  const parse = (value) => {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(value));
    return match ? match.slice(1).map((part) => Number(part)) : null;
  };
  const currentParts = parse(current);
  const minimumParts = parse(minimum);
  if (!currentParts || !minimumParts
    || [...currentParts, ...minimumParts].some((part) => !Number.isSafeInteger(part) || part < 0)) return false;
  for (let index = 0; index < 3; index += 1) {
    if (currentParts[index] !== minimumParts[index]) return currentParts[index] > minimumParts[index];
  }
  return true;
}

function patchReleasePreflightVersionGuards() {
  const file = path.join(ROOT, 'tests/release-preflight.test.js');
  let source = fs.readFileSync(file, 'utf8');
  const rootLine = "const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');";
  const helperText = `function isVersionAtLeast(current, minimum) {
  const parse = (value) => {
    const match = /^(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(String(value));
    return match ? match.slice(1).map((part) => Number(part)) : null;
  };
  const currentParts = parse(current);
  const minimumParts = parse(minimum);
  if (!currentParts || !minimumParts
    || [...currentParts, ...minimumParts].some((part) => !Number.isSafeInteger(part) || part < 0)) return false;
  for (let index = 0; index < 3; index += 1) {
    if (currentParts[index] !== minimumParts[index]) return currentParts[index] > minimumParts[index];
  }
  return true;
}`;
  if (!helperText.includes(String.raw`/^(\d+)\.(\d+)\.(\d+)$/`)) {
    throw new Error('Release-preflight version helper lost its regular-expression escapes.');
  }
  if (!source.includes('function isVersionAtLeast(current, minimum)')) {
    if (!source.includes(rootLine)) throw new Error('Could not uniquely locate the release-preflight helper insertion point.');
    source = source.replace(rootLine, `${rootLine}\n\n${helperText}`);
  }

  const guards = [
    { pattern: /\['0\.8\.0',\s*'0\.8\.1',\s*'0\.8\.2',\s*'0\.8\.3',\s*'0\.8\.4',\s*'0\.8\.5',\s*'0\.8\.6'\]\.includes\(packageVersion\)/g,
      replacement: "isVersionAtLeast(packageVersion, '0.8.0')", expected: 2, label: 'edge-preserving color' },
    { pattern: /\['0\.8\.1',\s*'0\.8\.2',\s*'0\.8\.3',\s*'0\.8\.4',\s*'0\.8\.5',\s*'0\.8\.6'\]\.includes\(packageVersion\)/g,
      replacement: "isVersionAtLeast(packageVersion, '0.8.1')", expected: 2, label: 'UV atlas and sleeve geometry' }
  ];
  for (const guard of guards) {
    const count = [...source.matchAll(guard.pattern)].length;
    if (count === 0 && source.includes(guard.replacement)) continue;
    if (count !== guard.expected) {
      throw new Error(`Expected ${guard.expected} version guard(s) for ${guard.label}; found ${count}.`);
    }
    source = source.replace(guard.pattern, guard.replacement);
  }
  if (source.includes("'0.8.6'].includes(packageVersion)")) {
    throw new Error('A stale v0.8.6 release-preflight version whitelist remains.');
  }
  fs.writeFileSync(file, source);
  console.log('✓ Release-preflight feature guards now compare semantic minimum versions, preserving v0.8.7+ releases.');
}

patchReleasePreflightVersionGuards();

function walk(directory, relative = '') {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (['.git', '_site', 'node_modules', 'temp'].includes(entry.name)) continue;
    const next = relative ? `${relative}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(absolute, next));
    else if (entry.isFile() && !(next.startsWith('uploads/') && entry.name.endsWith('.zip'))) output.push(next);
  }
  return output;
}

const files = walk(ROOT).sort((a, b) => a.localeCompare(b));
const indexPath = path.join(ROOT, 'FILE_INDEX.md');
const current = fs.readFileSync(indexPath, 'utf8');
const start = current.indexOf(START);
const end = current.indexOf(END);
if (start < 0 || end < 0 || end <= start) {
  throw new Error('FILE_INDEX.md is missing valid raw URL index markers.');
}
const entries = files.map((file) =>
  `- \`${file}\` — https://raw.githubusercontent.com/${OWNER}/${REPOSITORY}/${BRANCH}/${file}`
).join('\n');
const next = `${current.slice(0, start)}${START}\n${entries}\n${END}${current.slice(end + END.length)}`;
fs.writeFileSync(indexPath, next);
console.log(`✓ FILE_INDEX.md regenerated independently (${files.length} tracked project files).`);
