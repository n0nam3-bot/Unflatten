import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '0.8.4';
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);

const packageInfo = JSON.parse(read('package.json'));
if (packageInfo.version !== VERSION) {
  throw new Error(`v${VERSION} patch expects package version ${VERSION}; received ${packageInfo.version}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}; refusing a partial patch.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchTemplateGeometryAndColor() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);

  const oldGradientY = `          ((values[2] - values[0]) + (values[3] - values[1])
            + (values[6] - values[4]) + (values[7] - values[5])) / (4 * dy),`;
  const newGradientY = `          -((values[2] - values[0]) + (values[3] - values[1])
            + (values[6] - values[4]) + (values[7] - values[5])) / (4 * dy),`;
  source = replaceOnce(source, oldGradientY, newGradientY, 'world-space Y SDF gradient');

  const sampleStart = source.indexOf('export function sampleTemplateViewColor(');
  const sampleEnd = source.indexOf('\nfunction sampleViewColor(', sampleStart);
  if (sampleStart < 0 || sampleEnd < 0) throw new Error('Could not locate sampleTemplateViewColor().');
  let sampleFunction = source.slice(sampleStart, sampleEnd);
  sampleFunction = replaceOnce(
    sampleFunction,
    '  const candidates = [];\n  let fallback = null;',
    '  const horizontalNormalMagnitude = Math.hypot(normal[0], normal[2]);\n'
      + '  const topBottomDominant = Math.abs(normal[1]) >= horizontalNormalMagnitude * 1.15;\n'
      + '  const candidates = [];\n  let fallback = null;',
    'top-bottom-surface color selection gate'
  );
  sampleFunction = replaceOnce(
    sampleFunction,
    '    if (facing > 0.025) candidates.push(candidate);',
    '    if (!topBottomDominant && facing > 0.025) candidates.push(candidate);',
    'horizontal-view candidate admission'
  );
  const oldFallback = `    const frontBackDistance = Math.min(
      Math.abs(normalizedAngle), Math.abs(normalizedAngle - 180), Math.abs(normalizedAngle - 360)
    );
    if (frontBackDistance <= 2) {
      const score = 1 - frontBackDistance / 180 - sample.distance * 0.08;`;
  const newFallback = `    const preferredAngle = normal[2] >= 0 ? 0 : 180;
    const angleDelta = Math.abs(normalizedAngle - preferredAngle);
    const preferredDistance = Math.min(angleDelta, 360 - angleDelta);
    if (preferredDistance <= 2) {
      const score = 1 - preferredDistance / 180 - sample.distance * 0.08;`;
  sampleFunction = replaceOnce(sampleFunction, oldFallback, newFallback, 'front/back axial fallback selection');
  source = source.slice(0, sampleStart) + sampleFunction + source.slice(sampleEnd);

  const atlasStart = source.indexOf('export function buildTemplateTextureAtlas(');
  const atlasEnd = source.indexOf('\nfunction smoothMinimum(', atlasStart);
  if (atlasStart < 0 || atlasEnd < 0) throw new Error('Could not locate buildTemplateTextureAtlas().');
  let atlasFunction = source.slice(atlasStart, atlasEnd);
  atlasFunction = replaceOnce(
    atlasFunction,
    '  let texturedTriangleCount = 0;\n  let depthRejectedSampleCount = 0;',
    '  let texturedTriangleCount = 0;\n  let topBottomFallbackTriangleCount = 0;\n  let depthRejectedSampleCount = 0;',
    'top/bottom fallback triangle diagnostics'
  );
  atlasFunction = replaceOnce(
    atlasFunction,
    '    if (normalLength > 1e-12) for (let axis = 0; axis < 3; axis += 1) faceNormal[axis] /= normalLength;\n',
    '    if (normalLength > 1e-12) for (let axis = 0; axis < 3; axis += 1) faceNormal[axis] /= normalLength;\n'
      + '    const horizontalNormalLength = Math.hypot(faceNormal[0], faceNormal[2]);\n'
      + '    const topBottomSurface = normalLength > 1e-12\n'
      + '      && Math.abs(faceNormal[1]) >= horizontalNormalLength * 1.15;\n'
      + '    if (topBottomSurface) topBottomFallbackTriangleCount += 1;\n',
    'top/bottom-dominant triangle classification'
  );
  atlasFunction = replaceOnce(
    atlasFunction,
    '    if (normalLength > 1e-12) {\n',
    '    if (normalLength > 1e-12 && !topBottomSurface) {\n',
    'horizontal-facing camera selection gate'
  );
  atlasFunction = replaceOnce(
    atlasFunction,
    '      depthRejectedSampleCount,\n      depthMissingSampleCount,',
    '      depthRejectedSampleCount,\n      topBottomFallbackTriangleCount,\n      depthMissingSampleCount,',
    'top/bottom fallback atlas diagnostics output'
  );
  atlasFunction = replaceOnce(
    atlasFunction,
    "      projection: 'aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check'",
    "      projection: 'aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback'",
    'UV atlas projection diagnostic label'
  );
  source = source.slice(0, atlasStart) + atlasFunction + source.slice(atlasEnd);

  source = replaceOnce(
    source,
    '        textureProjection: textureProjection.textureAtlasDiagnostics.projection,\n',
    '        textureProjection: textureProjection.textureAtlasDiagnostics.projection,\n'
      + '        topBottomSurfaceFallbackTriangles: textureProjection.textureAtlasDiagnostics.topBottomFallbackTriangleCount,\n'
      + "        topBottomSurfaceFallback: 'axial-front-back-vertex-color',\n"
      + "        gradientOrientation: 'world-x-right-y-up-z-forward',\n",
    'surface orientation and top/bottom fallback output diagnostics'
  );

  write(file, source);
}

function patchTemplateFittingTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  source = replaceOnce(
    source,
    "  assert.equal(distantColor, null, 'color projection must reject pixels more than two pixels outside the mask');\n",
    "  assert.equal(distantColor, null, 'color projection must reject pixels more than two pixels outside the mask');\n"
      + "  const axialFallbackViews = views.map((view) => ({ ...view, templateCenterX: view.bounds.centerX }));\n"
      + "  const topBottomFallbackColor = sampleTemplateViewColor(axialFallbackViews,\n"
      + "    [(0.5 * 1.8) / views[0].bounds.height,\n"
      + "      (0.5 - 66.5 / views[0].bounds.height) * 1.8, 0], [0.12, 0.985, 0], 1.8);\n"
      + "  assert.ok(topBottomFallbackColor\n"
      + "    && Math.abs(topBottomFallbackColor[0] - 220 / 255) < 0.02\n"
      + "    && Math.abs(topBottomFallbackColor[1] - 150 / 255) < 0.02,\n"
      + "  'top/bottom-facing surfaces must use the front/back axial fallback instead of a grazing side camera');\n"
      + "  const backTopBottomFallbackColor = sampleTemplateViewColor(axialFallbackViews,\n"
      + "    [(0.5 * 1.8) / views[4].bounds.height,\n"
      + "      (0.5 - 66.5 / views[4].bounds.height) * 1.8, 0], [0.12, 0.985, -0.02], 1.8);\n"
      + "  assert.ok(backTopBottomFallbackColor\n"
      + "    && Math.abs(backTopBottomFallbackColor[0] - 205 / 255) < 0.02\n"
      + "    && Math.abs(backTopBottomFallbackColor[1] - 145 / 255) < 0.02,\n"
      + "  'back-facing top/bottom surfaces must use the rear axial photograph');\n",
    'top/bottom-facing vertex-color fallback regression'
  );

  source = replaceOnce(
    source,
    "    assert.equal(mesh.surfaceDiagnostics.watertight, true, 'unified shell topology: ' + JSON.stringify(mesh.surfaceDiagnostics));\n",
    "    assert.equal(mesh.surfaceDiagnostics.watertight, true, 'unified shell topology: ' + JSON.stringify(mesh.surfaceDiagnostics));\n"
      + "    let maxY = -Infinity, minY = Infinity;\n"
      + "    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {\n"
      + "      const y = mesh.positions[vertex * 3 + 1];\n"
      + "      maxY = Math.max(maxY, y); minY = Math.min(minY, y);\n"
      + "    }\n"
      + "    const poleBand = Math.max(0.008, mesh.dimensions.height * 0.012);\n"
      + "    const topNormals = [], bottomNormals = [];\n"
      + "    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {\n"
      + "      const y = mesh.positions[vertex * 3 + 1];\n"
      + "      const normalY = mesh.normals[vertex * 3 + 1];\n"
      + "      if (y >= maxY - poleBand) topNormals.push(normalY);\n"
      + "      if (y <= minY + poleBand) bottomNormals.push(normalY);\n"
      + "    }\n"
      + "    const average = (values) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);\n"
      + "    assert.ok(topNormals.length >= 3 && average(topNormals) > 0.45,\n"
      + "      'top pole normals must point upward in world space');\n"
      + "    assert.ok(bottomNormals.length >= 3 && average(bottomNormals) < -0.45,\n"
      + "      'bottom pole normals must point downward in world space');\n"
      + "    assert.equal(mesh.surfaceDiagnostics.implicitGrid.gradientOrientation, 'world-x-right-y-up-z-forward');\n",
    'outward top/bottom surface winding regression'
  );
  write(file, source);
}


function patchReleasePreflightVersionLists() {
  const file = 'tests/release-preflight.test.js';
  let source = read(file);
  const versionLists = [
    ["['0.8.0', '0.8.1', '0.8.2', '0.8.3']", "['0.8.0', '0.8.1', '0.8.2', '0.8.3', '0.8.4']", 2],
    ["['0.8.1', '0.8.2', '0.8.3']", "['0.8.1', '0.8.2', '0.8.3', '0.8.4']", 2]
  ];
  for (const [before, after, expectedCount] of versionLists) {
    if (source.includes(after)) continue;
    const count = source.split(before).length - 1;
    if (count !== expectedCount) {
      throw new Error(`v${VERSION} expected ${expectedCount} release-preflight version guards, found ${count}.`);
    }
    source = source.replaceAll(before, after);
  }
  const oldProjectionGuard = "        || templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')),";
  const newProjectionGuard = `        || templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')
        || templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback')),
`;
  if (!source.includes(newProjectionGuard)) {
    source = replaceOnce(source, oldProjectionGuard, newProjectionGuard,
      'release-preflight v0.8.4 atlas projection diagnostic');
  }
  const oldVisibilityAssertion = "    assert.ok(templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check'),\n";
  const newVisibilityAssertion = "    assert.ok(templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')\n"
    + "      || templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback'),\n";
  if (!source.includes(newVisibilityAssertion)) {
    source = replaceOnce(source, oldVisibilityAssertion, newVisibilityAssertion,
      'release-preflight v0.8.4 seven-sample visibility assertion');
  }
  write(file, source);
}

function patchViewerDiagnostics() {
  const file = 'src/ui/app.js';
  let source = read(file);
  const viewerAnchor = "        + mesh.vertexCount.toLocaleString() + ' vertices';";
  const viewerAddition = "        + 'top/bottom fallback ' + (mesh.textureAtlasDiagnostics?.topBottomFallbackTriangleCount || 0) + ' faces · '\n"
    + viewerAnchor;
  source = replaceOnce(source, viewerAnchor, viewerAddition, 'viewer top/bottom-fallback diagnostics');
  write(file, source);
}

function patchTextureAtlasTests() {
  const file = 'tests/template-texture-atlas.test.js';
  let source = read(file);
  const anchor = "  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCoverage, 1);\n";
  const addition = `  const topBottomFace = {
    // The XZ footprint is broad while Y changes only slightly, so its face
    // normal is dominated by world Y despite retaining a small horizontal tilt.
    positions: new Float32Array([
      -0.02, 0.000, 0.000,
       0.02, 0.000, 0.000,
      -0.02, 0.005, 0.040
    ]),
    normals: new Float32Array([0, -0.992, 0.124, 0, -0.992, 0.124, 0, -0.992, 0.124]),
    colors: new Float32Array(9).fill(0.42),
    indices: new Uint32Array([0, 1, 2])
  };
  const topBottomFallback = buildTemplateTextureAtlas(topBottomFace, views, 1.8);
  assert.equal(topBottomFallback.textureAtlasDiagnostics.topBottomFallbackTriangleCount, 1,
    'top/bottom-facing geometry must be classified as a top/bottom-dominant surface');
  assert.equal(topBottomFallback.textureAtlasDiagnostics.texturedTriangleCount, 0,
    'a top/bottom-dominant face must not receive a grazing horizontal-camera photograph');
  assert.equal(topBottomFallback.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'top/bottom-dominant faces must retain the neutral atlas tile and vertex-color fallback');

`;
  source = replaceOnce(source, anchor, anchor + addition, 'top/bottom-dominant UV fallback regression insertion point');
  write(file, source);
}

function updateDocumentation() {
  let handoff = read('HANDOFF.md');
  handoff = handoff.replace('**Application baseline:** v0.8.3', '**Application baseline:** v0.8.4');
  const handoffAnchor = '- The v0.8.3 opt-in proxy includes a genuine-view, foreground- and depth-guarded UV photo atlas with aspect-preserving camera buffers and seven-point triangle visibility checks. It remains a procedural proxy without semantic anatomy recognition, a licensed rigged base mesh, skin weights, finger articulation, or hidden-anatomy inference; maintain the stable visual-hull fallback until maintained-character comparison verifies centering, side/rear geometry, and texture visibility.\n';
  const handoffAddition = '- The v0.8.4 template mesher must convert the downward-increasing voxel-row derivative into a world-space upward Y gradient before orienting triangles. UV photo assignment is limited to horizon-facing faces; top/bottom-dominant surfaces use the front/back axial vertex-color fallback. These changes address visible winding and texture-projection artifacts, not semantic anatomy, missing-camera geometry, or unobserved detail.\n';
  handoff = replaceOnce(handoff, handoffAnchor, handoffAnchor + handoffAddition, 'Handoff v0.8.4 geometry and color invariant');
  handoff = replaceOnce(
    handoff,
    '- `scripts/prepare-audit.mjs`, `scripts/apply-v048.mjs`, `scripts/apply-template-quality.mjs`, `scripts/apply-v082.mjs` — repeatable audit preparation and versioned migrations.',
    '- `scripts/prepare-audit.mjs`, `scripts/apply-v048.mjs`, `scripts/apply-template-quality.mjs`, `scripts/apply-v082.mjs`, `scripts/apply-v083.mjs`, `scripts/apply-v084.mjs` — repeatable audit preparation and versioned migrations.',
    'Handoff versioned migration map'
  );
  write('HANDOFF.md', handoff);

  let roadmap = read('ROADMAP.md');
  roadmap = roadmap.replace('**Current application baseline:** `v0.8.3`', '**Current application baseline:** `v0.8.4`');
  const roadmapAnchor = '## Implemented — v0.8.3 portrait-aware depth visibility and triangle-edge protection (synthetic regressions passed; maintained-character review pending)\n';
  const roadmapAddition = `## Implemented — v0.8.4 world-space mesh winding and top-bottom-surface texture fallback (synthetic regressions added; maintained-character review pending)

- [x] Correct the Y component of the SDF finite-difference gradient for the grid whose row index increases downward in world space.
- [x] Keep upward/downward-dominant triangles off grazing horizontal-camera UV projection; preserve source vertex colors via the neutral atlas fallback.
- [x] Select the front or back axial color source by the top/bottom surface normal's Z direction.
- [x] Add regressions for outward top/bottom normals, top/bottom-facing color sampling, and top/bottom-dominant atlas fallback.
- [ ] Re-export and inspect crown, shoulder/underarm joins, skirt underside, and lower legs from the maintained four-photo character; synthetic orientation tests are not visual acceptance.
- [ ] Continue the larger geometry roadmap: semantic/part-aware fitting and a verified deformable humanoid template remain unresolved.

`;
  roadmap = replaceOnce(roadmap, roadmapAnchor, roadmapAddition + roadmapAnchor, 'v0.8.4 roadmap section');
  write('ROADMAP.md', roadmap);

  let readme = read('README.md');
  readme = readme.replace('**Current baseline: v0.8.3.**', '**Current baseline: v0.8.4.**');
  const readmeAnchor = '### v0.8.3 portrait-correct depth and local UV occlusion guards\n';
  const readmeAddition = `### v0.8.4 world-space winding and top-bottom-surface fallback

The v0.8.3 orbit review showed dark, torn-looking patches at the hair crown, shoulder joins, skirt underside, and legs even though the generated mesh passed the closed-edge topology check. The implicit grid's Y row index increases downward while world-space Y increases upward, but the finite-difference gradient used the row-index direction without flipping its sign. v0.8.4 corrects that world-space Y gradient before triangles are oriented, and adds tests that the upper and lower poles have outward normals.

The same review showed that near-horizontal-facing surfaces were being assigned photos from grazing front/side cameras. v0.8.4 routes top/bottom-dominant atlas faces to the safe vertex-color fallback and selects the front or back axial sample by the face's Z direction. The atlas diagnostic reports the fallback count. This is a winding/appearance correction only: it does not supply semantic facial geometry, unseen hair/garment surfaces, a skeleton, or missing diagonal camera evidence.

`;
  readme = replaceOnce(readme, readmeAnchor, readmeAddition + readmeAnchor, 'v0.8.4 README section');
  write('README.md', readme);

  let pipeline = read('docs/reconstruction-pipeline.md');
  pipeline = pipeline.replace('# Unflatten reconstruction pipeline — 0.8.3', '# Unflatten reconstruction pipeline — 0.8.4');
  const pipelineAnchor = '## v0.8.3: portrait-correct depth sampling and triangle-edge visibility\n';
  const pipelineAddition = `## v0.8.4: world-space SDF winding and top/bottom-dominant texture fallback

The template implicit grid samples world Y from top to bottom: its row index increases while physical Y decreases. Its finite-difference gradient must therefore negate the derivative along the row index to recover the world-space Y derivative. The previous sign oriented some extracted faces against their outward SDF gradient. This could create locally reversed normals/backface-culling artifacts without producing boundary or non-manifold edges. v0.8.4 corrects the sign and adds regressions that top-pole normals point upward and bottom-pole normals point downward.

The template texture atlas now classifies triangles whose world-Y normal component dominates their horizontal component as top/bottom-dominant. Those faces do not borrow a front/side photo at a grazing angle; they use the neutral atlas tile with existing vertex-color data. The vertex-color sampler uses the closest axial front/back source according to the normal's Z direction. This reduces projection artifacts on crown/underside surfaces but does not infer missing geometry or replace genuine diagonal photos. The change is limited to the opt-in template path; all photo processing remains local and the directional visual-hull path remains the default.

`;
  pipeline = replaceOnce(pipeline, pipelineAnchor, pipelineAddition + pipelineAnchor, 'v0.8.4 pipeline documentation section');
  write('docs/reconstruction-pipeline.md', pipeline);

  let index = read('FILE_INDEX.md');
  const indexAnchor = '- `scripts/apply-v083.mjs` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/scripts/apply-v083.mjs\n';
  const indexAddition = '- `scripts/apply-v084.mjs` — https://raw.githubusercontent.com/n0nam3-bot/Unflatten/main/scripts/apply-v084.mjs\n';
  index = replaceOnce(index, indexAnchor, indexAnchor + indexAddition, 'v0.8.4 raw source index entry');
  write('FILE_INDEX.md', index);
}

function updateAuditVersionAssertions() {
  const file = 'tests/release-preflight.test.js';
  let source = read(file);
  const marker = "    assert.ok(handoff.includes(`Application baseline:** v${packageVersion}`));\n";
  if (!source.includes(marker)) return;
  const assertion = "    assert.ok(handoff.includes('world-space upward Y gradient'),\n"
    + "      'the Handoff must preserve the physical SDF gradient orientation invariant');\n";
  if (!source.includes('physical SDF gradient orientation invariant')) {
    source = replaceOnce(source, marker, marker + assertion, 'release-preflight Handoff orientation assertion');
    write(file, source);
  }
}

patchTemplateGeometryAndColor();
patchTemplateFittingTests();
patchTextureAtlasTests();
patchReleasePreflightVersionLists();
patchViewerDiagnostics();
updateDocumentation();
updateAuditVersionAssertions();
console.log('✓ v0.8.4 applied: world-space SDF gradient orientation, top-bottom-surface atlas fallback, axial vertex-color selection, tests, and release documentation.');
