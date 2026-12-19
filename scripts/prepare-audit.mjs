import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const packageInfo = JSON.parse(read('package.json'));
const version = String(packageInfo.version || '');
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Invalid package version for audit preparation: ${version || '(missing)'}`);
}

function updateAuditCore() {
  const file = 'tests/audit-core.js';
  const lines = read(file).split(/\r?\n/);
  const appCheck = lines.findIndex((line) => line.includes('index.html must version the app module URL'));
  const cssCheck = lines.findIndex((line) => line.includes('index.html must version the stylesheet URL'));
  if (appCheck >= 0 && cssCheck === appCheck + 1) {
    lines.splice(appCheck, 2,
      "  const expectedVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;",
      "  const appVersion = html.match(/src=\"src\\/ui\\/app\\.js\\?v=([^\"]+)\"/)?.[1];",
      "  const stylesheetVersion = html.match(/href=\"styles\\.css\\?v=([^\"]+)\"/)?.[1];",
      "  if (appVersion !== expectedVersion) fail('index.html app module cache version must match package.json (' + expectedVersion + ').');",
      "  if (stylesheetVersion !== expectedVersion) fail('index.html stylesheet cache version must match package.json (' + expectedVersion + ').');"
    );
  } else if (appCheck < 0 && cssCheck < 0
      && lines.some((line) => line.includes('const expectedVersion ='))
      && lines.some((line) => line.includes('const appVersion ='))
      && lines.some((line) => line.includes('const stylesheetVersion ='))) {
    // Already prepared in this runner: safe to call again.
  } else {
    throw new Error('Could not uniquely locate the two cache-version checks in tests/audit-core.js.');
  }

  const requiredLine = lines.findIndex((line) =>
    line.includes("'.github/workflows/deploy-and-audit.yml'") && line.includes('recover-pages-deploy.yml')
  );
  if (requiredLine >= 0) {
    lines[requiredLine] = lines[requiredLine].replace("'.github/workflows/recover-pages-deploy.yml', ", '');
  }
  if (lines.some((line) => line.includes("'.github/workflows/recover-pages-deploy.yml'"))) {
    throw new Error('The audit still contains a required reference to the deleted recovery workflow.');
  }
  write(file, lines.join('\n'));
}

function removeRecoveryWorkflowInjectionFromLegacyPatcher() {
  const file = 'scripts/apply-v048.mjs';
  let source = read(file);
  const marker = "'audit required workflow paths'";
  const markerAt = source.indexOf(marker);
  if (markerAt >= 0) {
    const start = source.lastIndexOf('  source = replaceOnce(', markerAt);
    const close = source.indexOf('\n  );', markerAt);
    if (start < 0 || close < 0) {
      throw new Error('Could not safely remove the obsolete recovery-workflow requirement from scripts/apply-v048.mjs.');
    }
    source = source.slice(0, start) + source.slice(close + '\n  );'.length);
    write(file, source);
  }
}

function makeLegacyPreviewPatchRecognizePartAwareStatus() {
  const file = 'scripts/apply-v048.mjs';
  let source = read(file);
  const statusMarker = '  const modernProfileStatus = ';
  const newStatusCheck = "  const modernPartAwareStatus = source.includes('mesh.depthFusion?.partRegionDiagnostics?.regionConstrainedDepthSampleCount')\n    && source.includes('MULTI-VIEW DEPTH HULL');\n";
  if (!source.includes('const modernPartAwareStatus =')) {
    const at = source.indexOf(statusMarker);
    if (at < 0 || source.indexOf(statusMarker, at + statusMarker.length) >= 0) {
      throw new Error('Could not safely extend the legacy preview compatibility check for the part-aware viewer.');
    }
    source = source.slice(0, at) + newStatusCheck + source.slice(at);
  }
  const oldCondition = 'if (modernDepthStatus || modernProfileStatus) {';
  const newCondition = 'if (modernDepthStatus || modernProfileStatus || modernPartAwareStatus) {';
  if (!source.includes(newCondition)) {
    const first = source.indexOf(oldCondition);
    if (first < 0 || source.indexOf(oldCondition, first + oldCondition.length) >= 0) {
      throw new Error('Could not safely update the legacy preview compatibility condition.');
    }
    source = source.slice(0, first) + newCondition + source.slice(first + oldCondition.length);
  }
  write(file, source);
}

function synchronizeSourceModuleVersions() {
  const visit = (directory) => {
    for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(relative);
        continue;
      }
      if (!entry.isFile() || !/\.(?:js|mjs)$/.test(entry.name)) continue;
      let source = read(relative);
      source = source.replace(/((?:\.\.?\/)[^'\"]+\.js\?v=)\d+\.\d+\.\d+(['\"])/g, `$1${version}$2`);
      write(relative, source);
    }
  };
  visit('src');
}

function synchronizeReleaseLabels() {
  const htmlFile = 'index.html';
  let html = read(htmlFile);
  html = html.replace(/(href="styles\.css\?v=)[^"]+(" )?/, (match, prefix, suffix = '') => `${prefix}${version}${suffix}`);
  html = html.replace(/(src="src\/ui\/app\.js\?v=)[^"]+(" )?/, (match, prefix, suffix = '') => `${prefix}${version}${suffix}`);
  html = html.replace(/(BROWSER PREVIEW · v)\d+\.\d+\.\d+/, `$1${version}`);
  write(htmlFile, html);

  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  readme = readme.replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${version}`);
  readme = readme.replace(/such as `v\d+\.\d+\.\d+-compact-quantized-glb\.zip`/, `such as ` + '`v' + version + '-staged-pages-pipeline.zip`');
  readme = readme.replace(
    /The workflow validates and extracts direct-child `uploads\/\*\.zip` archives into the repository root, removes processed ZIPs, regenerates `FILE_INDEX\.md`, audits, commits, and deploys\./,
    'The workflow runs four gated stages: Upload extracts ZIPs and passes a repository snapshot; Audit regenerates the index, runs the full test suite, then commits and removes ZIPs only after a successful audit; Make Pages builds and uploads the static site artifact; Deploy Pages publishes that artifact. A failed stage blocks every later stage and leaves uncommitted ZIPs on main.'
  );
  write(readmeFile, readme);
}

updateAuditCore();
removeRecoveryWorkflowInjectionFromLegacyPatcher();
makeLegacyPreviewPatchRecognizePartAwareStatus();
synchronizeSourceModuleVersions();
synchronizeReleaseLabels();

// The side-wrap experiment was retired by v0.6.0 and removed from both the
// reconstructor and viewer. Do not run its old patcher against that newer tree:
// it would reinsert the overlay and then fail while trying to patch obsolete
// viewer cleanup code. Keep compatibility for any older tree that still has it.
const reconstructorSource = read('src/core/reconstructor.js');
const viewerSource = read('src/ui/app.js');
const sideWrapStillActive = reconstructorSource.includes('buildFrontCenteredSideWrap')
  || reconstructorSource.includes('sideWrapExperiment')
  || viewerSource.includes('wrapObject')
  || viewerSource.includes('SIDE_WRAP_EXPERIMENT_OVERLAY');
if (sideWrapStillActive) {
  await import('./apply-front-side-wrap.mjs');
} else {
  console.log('✓ Skipped retired side-wrap patcher; v0.6.0 production source has no side-wrap overlay.');
}
await import('./apply-part-aware-reconstruction.mjs');
await import('./apply-visible-surface-projection.mjs');
await import('./apply-depth-free-space-carving.mjs');

// The v0.7.0, v0.7.1, and v0.7.2 template patchers are migration steps for
// older source snapshots. Re-running them against the already-unified v0.7.2
// tree after cache-version synchronization is unsafe: the v0.7.0 patcher
// searches for a literal v0.7.2 import after it has already become v0.7.3,
// while the v0.7.2 patcher deliberately refuses package versions other than
// 0.7.2. v0.7.3 and v0.7.4 use the additive template-quality patch below.
if (version === '0.7.3' || version === '0.7.4' || version === '0.7.5') {
  const appSource = read('src/ui/app.js');
  const templateSource = read('src/core/template-fitting.js');
  const htmlSource = read('index.html');
  const testsSource = read('tests/template-fitting.test.js');
  const templateBaselinePresent = appSource.includes('reconstructTemplateGuidedMesh')
    && templateSource.includes('buildSmoothUnionSurface')
    && htmlSource.includes('aria-label="Reconstruction method"')
    && testsSource.includes('runTemplateFittingTests');
  if (!templateBaselinePresent) {
    throw new Error(`v${version} expects the audited unified-template baseline; refusing to skip required migration patchers.`);
  }
  if ((version === '0.7.4' || version === '0.7.5') && (!templateSource.includes('buildFrontDepthTrack')
    || !templateSource.includes('repairSmallBoundaryLoops')
    || !testsSource.includes('armDepthSamples')
    || !testsSource.includes('repairedBoundaryLoops')
    || !testsSource.includes('cappedLoopCount'))) {
    throw new Error(`v${version} expects side-fitted arm depth and tiny-boundary-loop regressions; refusing an incomplete template release.`);
  }
  if (version === '0.7.5' && (!templateSource.includes('const halfExtent = Math.max(Math.abs(centerX - left), Math.abs(right - centerX))')
    || !templateSource.includes("side silhouette's half-depth")
    || !templateSource.includes('faceCore: { center: faceCenter, radii: faceRadii }')
    || !testsSource.includes('connected side silhouettes must provide arm-depth support')
    || !testsSource.includes('face proxy depth must stay close to the head envelope'))) {
    throw new Error('v0.7.5 requires connected-side silhouette fitting, the compact face envelope, and their regressions.');
  }
  console.log(`✓ Skipped superseded v0.7.0–v0.7.2 template migration patchers; verified the v${version} unified-template baseline.`);
} else {
  await import('./apply-template-guided.mjs');
  await import('./apply-template-improvements.mjs');
  await import('./apply-template-union.mjs');
}
await import('./apply-template-quality.mjs');
console.log(`✓ Audit preflight prepared: dynamic v${version} cache checks; part-aware, visible-surface, free-space, unified-template, foreground-safe colors, and connected-side silhouette depth applied.`);
