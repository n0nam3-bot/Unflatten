import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const TARGET = '0.7.6';
const current = JSON.parse(read('package.json')).version;

if (current === TARGET || /^(?:0\.7\.(?:[7-9]|\d{2,})|0\.(?:8|9)\.\d+)$/.test(current)) {
  console.log(`✓ v0.7.6 projection patch already applied or superseded (package ${current}).`);
} else {
if (current !== '0.7.5') {
  throw new Error(`v0.7.6 projection patch expected package 0.7.5, received ${current}; refusing to overwrite a different release.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v0.7.6 could not uniquely locate ${label}; no partial release should be committed.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchTemplateProjection() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  source = replaceOnce(
    source,
    '    const screenX = position[0] * Math.cos(angle) - position[2] * Math.sin(angle);',
    '    const screenX = position[0] * Math.cos(angle) + position[2] * Math.sin(angle);',
    'template-view horizontal projection sign'
  );
  write(file, source);
}

const sideProjectionRegression = `  // Template photo projection must share the same right-handed horizontal
  // transform as projectHeightNormalizedPoint: X*cos(theta) + Z*sin(theta).
  // An asymmetric horizontal gradient makes a mirrored 90°/270° sample fail.
  const makeHorizontalGradientView = (angleDegrees) => {
    const view = makeView(angleDegrees, 24, [0, 0, 0]);
    view.templateCenterX = 64;
    for (let y = 0; y < view.height; y += 1) {
      for (let x = 0; x < view.width; x += 1) {
        const offset = (y * view.width + x) * 4;
        view.pixels[offset] = Math.round(x * 2);
        view.pixels[offset + 1] = 0;
        view.pixels[offset + 2] = 0;
        view.pixels[offset + 3] = 255;
      }
    }
    return view;
  };
  const sideDepthPoint = [0, 0, 0.12];
  const rightProjectionView = makeHorizontalGradientView(90);
  const rightProjectionX = 64 + sideDepthPoint[2] * rightProjectionView.bounds.height / 1.8;
  const rightProjectionColor = sampleTemplateViewColor(
    [rightProjectionView], sideDepthPoint, [1, 0, 0], 1.8
  );
  assert.ok(rightProjectionColor
    && Math.abs(rightProjectionColor[0] - rightProjectionX * 2 / 255) < 0.01,
  'the genuine Right (90°) camera must sample positive model depth on the right side of its image');

  const leftProjectionView = makeHorizontalGradientView(270);
  const leftProjectionX = 64 - sideDepthPoint[2] * leftProjectionView.bounds.height / 1.8;
  const leftProjectionColor = sampleTemplateViewColor(
    [leftProjectionView], sideDepthPoint, [-1, 0, 0], 1.8
  );
  assert.ok(leftProjectionColor
    && Math.abs(leftProjectionColor[0] - leftProjectionX * 2 / 255) < 0.01,
  'the genuine Left (270°) camera must sample positive model depth on the left side of its image');
  assert.ok(Math.abs(rightProjectionColor[0] - leftProjectionColor[0]) > 0.08,
    'opposed side cameras must not silently reuse mirrored horizontal texels');

`;

function patchTemplateTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  if (!source.includes("'the genuine Right (90°) camera must sample positive model depth")) {
    source = replaceOnce(
      source,
      '  const progress = [];',
      sideProjectionRegression + '  const progress = [];',
      'template side-camera projection regression insertion point'
    );
  }
  write(file, source);
}

function updateVersionAndCacheUrls() {
  const packageFile = 'package.json';
  const packageInfo = JSON.parse(read(packageFile));
  packageInfo.version = TARGET;
  write(packageFile, `${JSON.stringify(packageInfo, null, 2)}\n`);

  const updateSourceTree = (directory) => {
    for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) {
        updateSourceTree(relative);
      } else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
        const source = read(relative).replace(/(\.js\?v=)\d+\.\d+\.\d+/g, `$1${TARGET}`);
        write(relative, source);
      }
    }
  };
  updateSourceTree('src');

  let html = read('index.html');
  html = html.replace(/((?:href="styles\.css\?v=|src="src\/ui\/app\.js\?v=))\d+\.\d+\.\d+/g, `$1${TARGET}`);
  html = html.replace(/(BROWSER PREVIEW · v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  write('index.html', html);
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file).replace(/(\*\*Current baseline: v)0\.7\.5/, `$1${TARGET}`);
  const heading = '### v0.7.5 connected side-silhouette fitting and compact face envelope';
  const section = `### v0.7.6 consistent side-camera photo projection

The v0.7.5 maintained-character capture revealed a camera-coordinate mismatch in the optional template-guided color projector. The front/back and side silhouette fitter use the shared turntable convention, but the template photo sampler reversed the side-camera horizontal Z contribution. At Right (90°) and Left (270°), this could sample the opposite side of the source photograph and smear facial, hair, and clothing colors across the generated surface. v0.7.6 aligns the template projector with the shared transform, and adds asymmetric-gradient regressions for both opposed side cameras.

This corrects source-photo placement only. The automated repository audit and maintained-photo visual review are still pending. It does not add geometry, a UV texture atlas, semantic anatomy, hidden-surface reconstruction, or a skeletal rig. The maintained four-photo model must be exported and reviewed again before claiming improved likeness; the directional visual-hull path remains the stable default.
`;
  if (!source.includes('### v0.7.6 consistent side-camera photo projection')) {
    source = replaceOnce(source, heading, `${section}\n${heading}`, 'README v0.7.5 insertion point');
  }
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file).replace(/(\*\*Current application baseline:\*\* `v)0\.7\.5(`)/, `$1${TARGET}$2`);
  const heading = '## Implemented — v0.7.5 connected-side depth fitting and contained face proxy (synthetic regression passed; maintained-photo review pending)';
  const section = `## In progress — v0.7.6 consistent template side-camera projection (full audit and maintained-photo review pending)

- [x] Align template-view horizontal photo projection with the shared turntable coordinate transform: X·cos(θ) + Z·sin(θ).
- [x] Correct the reversed horizontal Z contribution for genuine Right (90°) and Left (270°) template photo samples.
- [x] Add asymmetric-gradient regressions proving both opposed side cameras sample the expected source-image side.
- [ ] Run the complete repository audit and execute the new side-camera regression on the real project test suite.
- [ ] Re-export the maintained four-photo character and inspect face, hair, clothing, arms, and rear texture placement at front, diagonal, and both side rotations.
- [ ] Continue toward a real multi-view UV texture atlas and part-aware surface fitting; this release still uses vertex colors and a procedural proxy.

`;
  if (!source.includes('## In progress — v0.7.6 consistent template side-camera projection')) {
    source = replaceOnce(source, heading, `${section}${heading}`, 'ROADMAP v0.7.5 insertion point');
  }
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file).replace(/(> \*\*Application baseline:\*\* v)0\.7\.5/, `$1${TARGET}`);
  const invariant = '- Template color projection must use the same right-handed horizontal transform as `projectHeightNormalizedPoint`: `X*cos(angle) + Z*sin(angle)`. Do not independently reverse the side-view Z sign; Right (90°) and Left (270°) must remain opposed consistently.';
  if (!source.includes(invariant)) {
    const marker = '- For template vertex colors, sample only foreground mask pixels using sub-pixel interpolation.';
    source = replaceOnce(source, marker, `${invariant}\n${marker}`, 'template projection invariant insertion point');
  }
  source = source.replace('- None in v0.7.2.', '- None in v0.7.6.');
  write(file, source);
}

function updatePipelineDocs() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file).replace(/(# Unflatten reconstruction pipeline — )0\.7\.5/, `$1${TARGET}`);
  const heading = '## v0.7.5: connected side-silhouette depth and compact face envelope';
  const section = `## v0.7.6: consistent template side-camera photo projection

The maintained v0.7.5 capture showed color smearing on the template-guided proxy. The template sampler projected a model point with `
    + '`X*cos(angle) - Z*sin(angle)`' + `, while the shared turntable coordinate system uses `
    + '`X*cos(angle) + Z*sin(angle)`' + `. This reversed horizontal sampling for both cardinal side cameras: Right (90°) and Left (270°). The template projector now uses the shared transform, so the positive model-depth direction maps to opposite image-horizontal directions in the two opposed profile photographs, matching the silhouette and landmark coordinate convention.

The regression uses asymmetric horizontal color gradients in both side views. A symmetric-color test would not have detected this mirror error. This change affects vertex-color sampling only; it does not change the signed-distance geometry, generate UVs, infer hidden anatomy, or make the model a photogrammetric reconstruction. A fresh maintained-character browser export is still required for visual acceptance.

`;
  if (!source.includes('## v0.7.6: consistent template side-camera photo projection')) {
    source = replaceOnce(source, heading, `${section}${heading}`, 'pipeline v0.7.5 insertion point');
  }
  write(file, source);
}

function updateTemplateQualityPatchGuard() {
  const file = 'scripts/apply-template-quality.mjs';
  let source = read(file);
  const oldGuard = "if (VERSION !== '0.7.5') {";
  const newGuard = "if (VERSION.split('.').slice(0, 2).join('.') !== '0.7' || Number(VERSION.split('.')[2]) < 5) {";
  source = replaceOnce(source, oldGuard, newGuard, 'template-quality migration version guard');
  write(file, source);
}

patchTemplateProjection();
patchTemplateTests();
updateVersionAndCacheUrls();
updateReadme();
updateRoadmap();
updateHandoff();
updatePipelineDocs();
updateTemplateQualityPatchGuard();
console.log('✓ v0.7.6 corrected template side-camera projection; added Right/Left asymmetric sampling regressions; updated release docs and cache versions.');
}
