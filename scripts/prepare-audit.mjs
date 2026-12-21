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
  html = html.replace(/(href="styles\.css\?v=)[^\"]+(\")/, `$1${version}$2`);
  html = html.replace(/(src="src\/ui\/app\.js\?v=)[^\"]+(\")/, `$1${version}$2`);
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


function makeTemplateQualityHandoffInvariantVersionAgnostic() {
  const file = 'scripts/apply-template-quality.mjs';
  let source = read(file);
  const atlasGuard = 'const atlasLimitationPattern = /^- The v\\d+\\.\\d+\\.\\d+ opt-in proxy includes [^\\n]*$/m;';
  if (source.includes(atlasGuard)) {
    console.log('✓ Template-quality Handoff guard recognizes the versioned UV-atlas proxy invariant.');
    return;
  }
  const start = source.indexOf('  const limitations = ');
  const end = source.indexOf('  const oldSideInvariant = ', start);
  if (start < 0 || end < 0) {
    throw new Error('Could not uniquely locate the template-quality Handoff proxy-version guard.');
  }
  const replacement = String.raw`  const limitations = /- The v(\d+\.\d+\.\d+) proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas\. Keep the older blocky visual-hull as an optional legacy fallback until [^\n]+\./;
  const limitationMatch = source.match(limitations);
  const atlasLimitationPattern = /^- The v(\d+\.\d+\.\d+) opt-in proxy includes [^\n]*$/m;
  const atlasLimitationMatch = source.match(atlasLimitationPattern);
  if (!limitationMatch && !(/^(?:0\.8|0\.9)\./.test(VERSION) && atlasLimitationMatch)) {
    throw new Error('Could not locate template proxy limitations invariant.');
  }
  const limitationVersion = limitationMatch?.[1].split('.').map(Number);
  if (limitationVersion && limitationVersion[0] === 0 && limitationVersion[1] === 7 && limitationVersion[2] < 5) {
    source = source.replace(limitations,
      '- The v0.7.5 proxy has no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, hidden-anatomy inference, or UV texture atlas. Keep the older blocky visual-hull as an optional legacy fallback until maintained-character comparison verifies connected-side depth, shoulder placement, face envelope, and topology.');
  }
`;
  source = source.slice(0, start) + replacement + source.slice(end);
  write(file, source);
  console.log('✓ Extended template-quality Handoff guard for v0.8.x and v0.9.x UV-atlas proxy versions.');
}

function addProxyVersionRepeatabilityRegression() {
  const file = 'tests/release-preflight.test.js';
  let source = read(file);
  const assertion = `    const proxyInvariantPattern = /^- The v\d+\.\d+\.\d+ (?:proxy has no licensed base mesh,|opt-in proxy includes a genuine-view, foreground-guarded UV photo atlas)[^\n]*$/m;
    const initialProxyInvariant = handoffInput.match(proxyInvariantPattern)?.[0];
    const preparedProxyInvariant = handoff.match(proxyInvariantPattern)?.[0];
    assert.ok(initialProxyInvariant, 'the source Handoff must contain its current template-proxy invariant');
    assert.equal(preparedProxyInvariant, initialProxyInvariant,
      'repeated release preparation must not downgrade the current template-proxy invariant');
`;
  if (source.includes('const proxyInvariantPattern = /^- The v\\d+')) {
    console.log('✓ Proxy-version repeatability regression already present.');
    return;
  }
  const anchor = "    assert.ok(handoff.includes(`Application baseline:** v${packageVersion}`));\n";
  const first = source.indexOf(anchor);
  if (first < 0 || source.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error('Could not uniquely locate the release-preflight Handoff assertion insertion point.');
  }
  source = source.slice(0, first + anchor.length) + assertion + source.slice(first + anchor.length);
  write(file, source);
  console.log('✓ Added regression asserting repeated preflight preserves the Handoff proxy version.');
}

function updateAuditExtractionDocumentation() {
  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  const invariant = '- ZIP extraction is runner-local: the Upload job expands direct-child `/uploads/*.zip` archives into its temporary workspace and passes an extracted snapshot to Audit. The ZIP itself remains on `main` until the complete Audit passes; extracted source files become visible on `main` only after the Audit commit. A successful Upload job alone does not publish or commit extracted files.';
  const handoffLines = handoff.split(/\r?\n/);
  const zipInvariantIndexes = handoffLines.map((line, index) =>
    line.startsWith('- ZIP extraction is runner-local') ? index : -1
  ).filter((index) => index >= 0);
  if (zipInvariantIndexes.length !== 1 || handoffLines[zipInvariantIndexes[0]] !== invariant) {
    const markerIndex = handoffLines.findIndex((line) =>
      line.startsWith('- Reconstruction is free and local in the visitor\'s browser.')
    );
    if (markerIndex < 0) throw new Error('Could not locate the Handoff architecture invariant insertion point.');
    const cleaned = handoffLines.filter((line) => !line.startsWith('- ZIP extraction is runner-local'));
    const insertionIndex = Math.min(markerIndex, cleaned.length);
    cleaned.splice(insertionIndex, 0, invariant);
    handoff = cleaned.join('\n');
  }
  handoff = handoff.replace('None in v0.7.7.', 'None in v0.7.8.');
  write(handoffFile, handoff);

  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  const oldWorkflow = 'The active workflow has four dependent stages: Upload → Audit → Make Pages → Deploy Pages. The Upload stage validates and extracts direct-child ZIPs from `/uploads/`. Audit regenerates the raw URL index and runs the complete test suite before committing and cleaning up the ZIPs. Make Pages assembles the static site, then Deploy Pages publishes its `github-pages` artifact. If Upload or Audit fails, the original ZIP remains on `main`. If Pages packaging/deployment fails after the audit commit, use the primary workflow\'s `workflow_dispatch` retry rather than re-uploading the same ZIP.';
  const newWorkflow = 'The active workflow has four dependent stages: Upload → Audit → Make Pages → Deploy Pages. Upload validates ZIPs and extracts them only inside its temporary Actions runner, then passes an expanded source snapshot to Audit. This extraction is not a repository commit: extracted files become visible on `main` only after Audit passes and commits them. If Upload or Audit fails, the original ZIP remains in `/uploads/` for retry. Make Pages assembles the audited source, then Deploy Pages publishes its `github-pages` artifact. If Pages packaging/deployment fails after the audit commit, use the primary workflow\'s `workflow_dispatch` retry rather than re-uploading the same ZIP.';
  if (readme.includes(oldWorkflow)) readme = readme.replace(oldWorkflow, newWorkflow);
  else if (!readme.includes('This extraction is not a repository commit:')) throw new Error('Could not locate README ZIP pipeline explanation.');
  write(readmeFile, readme);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  const section = `## Completed — v0.7.8 ZIP extraction persistence and repeatable audit-preflight repair

- [x] Confirmed Upload validates and extracts ZIP contents successfully in its isolated Actions runner and transfers an expanded source snapshot to Audit.
- [x] Clarified that extraction is temporary until Audit passes; failed audits leave the original ZIP in uploads/ and do not publish extracted source files to main.
- [x] Made the template-quality Handoff migration guard preserve current and future proxy-version labels instead of assuming only v0.7.3/v0.7.4 wording.
- [x] Added a release-preflight regression proving two preparation passes do not downgrade the Handoff proxy invariant.
- [ ] Verify the repaired v0.7.8 ZIP pair completes the full GitHub Actions audit and Pages deployment.

`;
  if (!roadmap.includes('## Completed — v0.7.8 ZIP extraction persistence and repeatable audit-preflight repair')) {
    const marker = '## Implemented — v0.7.7 asymmetric side-profile body fitting';
    if (!roadmap.includes(marker)) throw new Error('Could not locate ROADMAP v0.7.7 insertion point.');
    roadmap = roadmap.replace(marker, `${section}${marker}`);
  }
  write(roadmapFile, roadmap);

  const pipelineFile = 'docs/reconstruction-pipeline.md';
  let pipeline = read(pipelineFile);
  const pipelineSection = `## ZIP upload and audit persistence semantics

The Upload job validates and extracts each direct-child ZIP into its isolated GitHub Actions workspace, then packages the expanded repository snapshot and manifest as a short-lived artifact. This is a temporary runner operation, not a commit to main. The Audit job restores that snapshot, applies release preparation, regenerates the file index, and runs the full test suite. Only after every audit check passes does the workflow remove processed ZIPs and commit the extracted/updated repository tree. Therefore, a successful Upload stage followed by a failed Audit stage leaves the ZIP in uploads/ and does not show its expanded source files in the repository. The correct recovery is to upload a repair ZIP or rerun the pipeline with all required source archives still present; do not assume runner-local extracted files persisted.

`;
  if (!pipeline.includes('## ZIP upload and audit persistence semantics')) {
    const marker = /^# Unflatten reconstruction pipeline — [^\n]+\n/m;
    if (!marker.test(pipeline)) throw new Error('Could not locate reconstruction-pipeline title.');
    pipeline = pipeline.replace(marker, (match) => `${match}${pipelineSection}`);
  }
  write(pipelineFile, pipeline);
  console.log('✓ Updated Handoff, README, ROADMAP, and pipeline documentation with the runner-local ZIP extraction contract.');
}

makeTemplateQualityHandoffInvariantVersionAgnostic();
addProxyVersionRepeatabilityRegression();
updateAuditCore();
removeRecoveryWorkflowInjectionFromLegacyPatcher();
makeLegacyPreviewPatchRecognizePartAwareStatus();
synchronizeSourceModuleVersions();
synchronizeReleaseLabels();

// The side-wrap experiment was retired from production; retain only the
// compatibility patch for older snapshots that still contain its overlay.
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

// The v0.7.0–v0.7.2 patchers are one-time migrations. Later releases preserve
// their audited unified-surface implementation and use additive quality patches.
if (/^(?:0\.7\.(?:3|4|5|6|[7-9]|\d{2,})|0\.(?:8|9)\.\d+)$/.test(version)) {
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
  if ((version !== '0.7.3') && (!templateSource.includes('buildFrontDepthTrack')
    || !templateSource.includes('repairSmallBoundaryLoops')
    || !testsSource.includes('armDepthSamples')
    || !testsSource.includes('repairedBoundaryLoops')
    || !testsSource.includes('cappedLoopCount'))) {
    throw new Error(`v${version} expects side-fitted arm depth and tiny-boundary-loop regressions; refusing an incomplete template release.`);
  }
  if (['0.7.5', '0.7.6', '0.7.7', '0.7.8', '0.8.0', '0.8.1'].includes(version) && (!templateSource.includes("side silhouette's half-depth")
    || !templateSource.includes('faceCore: { center: faceCenter, radii: faceRadii }')
    || !testsSource.includes('connected side silhouettes must provide arm-depth support')
    || !testsSource.includes('face proxy depth must stay close to the head envelope'))) {
    throw new Error(`v${version} requires connected-side silhouette fitting, the compact face envelope, and their regressions.`);
  }
  console.log(`✓ Skipped superseded v0.7.0–v0.7.2 template migration patchers; verified the v${version} unified-template baseline.`);
} else {
  await import('./apply-template-guided.mjs');
  await import('./apply-template-improvements.mjs');
  await import('./apply-template-union.mjs');
}
await import('./apply-template-quality.mjs');
await import('./apply-v076.mjs');
if (['0.7.5', '0.7.6', '0.7.7'].includes(version)) {
  await import('./apply-v077.mjs');
} else {
  console.log(`✓ Skipped superseded v0.7.7 side-profile migration patcher (audit baseline ${version}).`);
}
if (['0.7.5', '0.7.6', '0.7.7', '0.7.8'].includes(version)) {
  await import('./apply-v078.mjs');
} else {
  console.log(`✓ Skipped v0.7.8 appendage-depth migration patcher (audit baseline ${version}).`);
}
if (['0.7.8', '0.7.9'].includes(version)) {
  await import('./apply-v079.mjs');
} else {
  console.log(`✓ Skipped v0.7.9 edge-preserving color patcher (audit baseline ${version}).`);
}
if (version === '0.8.0') {
  await import('./apply-v080.mjs');
} else {
  console.log(`✓ Skipped v0.8.0 UV atlas verifier (audit baseline ${version}).`);
}
if (version === '0.8.1') {
  await import('./apply-v081.mjs');
} else {
  console.log(`✓ Skipped v0.8.1 appendage geometry patcher (audit baseline ${version}).`);
}
if (version === '0.8.3') await import('./apply-v083.mjs');
if (version === '0.8.4') await import('./apply-v084.mjs');
if (version === '0.8.5') await import('./apply-v085.mjs');
if (version === '0.8.6') await import('./apply-v086.mjs');
updateAuditExtractionDocumentation();
console.log(`✓ Audit preflight prepared: dynamic v${JSON.parse(read('package.json')).version} cache checks; part-aware, visible-surface, free-space, unified-template, edge-preserving colors, multi-view UV photo atlas, mirrored sleeve-depth separation, palm/thumb geometry, connected-side silhouette depth, measured limb volume, world-space SDF gradient orientation, and vertical-surface atlas fallback preserved when required.`);
