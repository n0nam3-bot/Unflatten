import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);

function replaceExact(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v0.4.11 visibility patch could not uniquely locate ${label}; no partial release should be committed.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function patchReconstructor() {
  const file = 'src/core/reconstructor.js';
  let source = read(file);
  source = replaceExact(
    source,
    "import { blendFacingViewColors } from '../utils/color-projection.js';\n",
    "import { blendFacingViewColors } from '../utils/color-projection.js';\nimport { createViewDepthBuffer, isPointVisibleInView } from '../utils/view-visibility.js';\n",
    'view-visibility imports'
  );

  const samplePoint = `  const x = Math.round(centerX + projectedX * halfWidth);\n  const y = Math.round(centerY - ny * halfHeight);\n`;
  const sampleWithVisibility = `${samplePoint}  // Reject camera samples where another surface lies closer to this camera.\n  if (view.visibilityBuffer && !isPointVisibleInView(view.visibilityBuffer, nx, ny, nz)) return -1;\n`;
  source = replaceExact(source, samplePoint, sampleWithVisibility, 'color-projection visibility gate');

  const normalMarker = '  const normalArray = new Float32Array(normalSums);\n';
  const visibilityBuild = `${normalMarker}  // Build compact orthographic z-buffers before sampling colors so rear-facing\n  // mesh surfaces cannot borrow pixels from unrelated foreground features.\n  for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {\n    const view = views[viewIndex];\n    view.visibilityBuffer = createViewDepthBuffer(\n      positionArray, indexArray, view, dimensions, resolution, 192\n    );\n    report(onProgress, 'mesh', 0.90 + ((viewIndex + 1) / views.length) * 0.04,\n      94 + ((viewIndex + 1) / views.length) * 3,\n      'Checking source-photo visibility ' + (viewIndex + 1) + ' of ' + views.length + '…');\n    await yieldToBrowser();\n  }\n`;
  source = replaceExact(source, normalMarker, visibilityBuild, 'surface visibility-buffer build point');

  source = replaceExact(
    source,
    '      sampledColorVertexCount: sampledVertexCount,\n      colorCoverage:',
    '      sampledColorVertexCount: sampledVertexCount,\n      visibilityCheckedViewCount: views.filter((view) => view.visibilityBuffer).length,\n      colorCoverage:',
    'surface visibility diagnostics'
  );
  write(file, source);
}

function patchQualityTests() {
  const file = 'tests/reconstruction-quality.test.js';
  let source = read(file);
  source = replaceExact(
    source,
    "import { blendFacingViewColors } from '../src/utils/color-projection.js';\n",
    "import { blendFacingViewColors } from '../src/utils/color-projection.js';\nimport { runViewVisibilityTests } from './view-visibility.test.js';\n",
    'view visibility test import'
  );
  const marker = `  return {\n    automaticMatte: true,\n    linearColor: true,\n    verticalColorCoverage: true,\n    colorConsensus: true\n  };`;
  const replacement = `  const visibility = runViewVisibilityTests();\n  return {\n    automaticMatte: true,\n    linearColor: true,\n    verticalColorCoverage: true,\n    colorConsensus: true,\n    viewVisibility: true,\n    visibilityRasterizedPixels: visibility.rasterizedPixels\n  };`;
  source = replaceExact(source, marker, replacement, 'reconstruction quality test return');
  write(file, source);
}

function patchAudit() {
  const file = 'tests/audit-core.js';
  let source = read(file);
  source = replaceExact(
    source,
    "    ['src/utils/color-projection.js', ['blendFacingViewColors']],\n",
    "    ['src/utils/color-projection.js', ['blendFacingViewColors']],\n    ['src/utils/view-visibility.js', ['createViewDepthBuffer', 'isPointVisibleInView']],\n",
    'view visibility export expectation'
  );
  source = replaceExact(
    source,
    "'src/utils/color-projection.js', 'tests/audit.js',\n",
    "'src/utils/color-projection.js', 'tests/audit.js',\n    'src/utils/view-visibility.js',\n",
    'required view visibility source path'
  );
  source = replaceExact(
    source,
    "if (relative === 'scripts/apply-v048.mjs') continue;",
    "if (relative === 'scripts/apply-v048.mjs' || relative === 'scripts/apply-v0411.mjs') continue;",
    'release patcher import-sample exclusion'
  );
  write(file, source);
}

function patchDocumentation() {
  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace('**Application baseline:** v0.4.10', '**Application baseline:** v0.4.11');
  if (!handoff.includes('Visibility-aware photo projection builds a compact per-view z-buffer')) {
    handoff += '\n\n## v0.4.11 visibility-aware color projection\n\n- Visibility-aware photo projection builds a compact per-view z-buffer from the current indexed surface mesh and rejects projected color samples hidden behind a nearer surface. It prevents many front/back and overlapping-part color transfers, but it does not estimate new geometry or dense depth.\n- Buffers are capped at 192 × 192 per source view to bound mobile memory. The rasterizer yields between views; color sampling continues to use the existing conflict-aware linear-light blend after visibility filtering.\n- `src/utils/view-visibility.js` provides the pure orthographic depth-buffer and point-visibility helpers; `tests/view-visibility.test.js` covers front/rear and side-camera occlusion.\n';
  }
  handoff = handoff.replace(
    '`src/utils/color-projection.js` — confidence-weighted multi-view color sampling.',
    '`src/utils/color-projection.js` — confidence-weighted, conflict-aware multi-view color sampling.\n- `src/utils/view-visibility.js` — compact orthographic z-buffer visibility checks before photo color sampling.'
  );
  if (!handoff.includes('src/utils/view-visibility.js` — compact orthographic')) {
    handoff = handoff.replace(/(- `src\/utils\/color-projection\.js`[^\n]*\n)/, '$1- `src/utils/view-visibility.js` — compact orthographic z-buffer visibility checks before photo color sampling.\n');
  }
  write(handoffFile, handoff);

  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  if (!readme.includes('visibility-aware, conflict-aware vertex-color projection')) {
    readme = readme.replace(
      'and versioned asset URLs to prevent stale release code.',
      'visibility-aware, conflict-aware vertex-color projection, and versioned asset URLs to prevent stale release code.'
    );
  }
  const legacyColorBullet = '- Blends vertex colors from every valid front-facing photo with smooth view-angle weights in linear light, reducing abrupt seams where the selected camera changes. Top and bottom faces retain the real front/back fallback; this improves color continuity, not missing geometry.';
  const visibilityColorBullet = '- Projects vertex colors only from source cameras where the mesh-depth visibility check confirms the surface is not hidden behind another part. The strongest-facing visible photo anchors color consensus, and only compatible visible samples blend in linear light. This reduces hidden-surface color bleeding but does not add geometry.';
  const readmeLines = readme.split(/\r?\n/);
  const normalizedReadmeLines = [];
  let insertedColorBullet = false;
  for (const line of readmeLines) {
    if (line === legacyColorBullet || line === visibilityColorBullet) {
      if (!insertedColorBullet) normalizedReadmeLines.push(visibilityColorBullet);
      insertedColorBullet = true;
    } else {
      normalizedReadmeLines.push(line);
    }
  }
  if (!insertedColorBullet) {
    const insertionAnchor = '- Removes small detached foreground noise and fills only tiny enclosed mask holes.';
    if (readme.includes(insertionAnchor)) {
      readme = readme.replace(insertionAnchor, `${insertionAnchor}\n${visibilityColorBullet}`);
    } else {
      readme += `\n${visibilityColorBullet}\n`;
    }
  } else {
    readme = normalizedReadmeLines.join('\n');
  }
  write(readmeFile, readme);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace(
    /^\*\*Current application baseline:\*\*.*$/m,
    '**Current application baseline:** `v0.4.11` — visibility-filtered, conflict-aware color projection runs on the existing visual-hull surface. Landmark bundle adjustment and dense depth fusion remain unfinished.'
  );
  roadmap = roadmap.replace('## In progress — v0.4.9 staged GitHub Actions pipeline', '## Completed — v0.4.9 staged GitHub Actions pipeline');
  roadmap = roadmap.replace('- [ ] Re-run the full reconstruction quality and topology suites in GitHub Actions and compare a fresh export using the four v0.4.9 reference images.', '- [x] Re-run the full reconstruction quality and topology suites in the repository audit. Visual comparison of a new browser export remains pending.');
  roadmap = roadmap.replace('## In progress — v0.4.10 robust color-consensus projection', '## Completed — v0.4.10 robust color-consensus projection');
  roadmap = roadmap.replace('- [ ] Add a geometric view-visibility/depth-buffer check so a camera cannot color a surface point that is hidden behind another part of the hull. The current color threshold is a consistency heuristic, not a true occlusion test.', '- [x] Add a geometric view-visibility/depth-buffer check before color sampling; color consensus now runs only on camera-visible mesh points.');
  roadmap = roadmap.replace('- [ ] Verify all four jobs complete successfully on GitHub Actions after this workflow is installed. The first installation run uses the previously active workflow definition; subsequent runs use the four-stage graph.', '- [x] Verify all four jobs complete successfully on GitHub Actions after the four-stage workflow was installed.');
  roadmap = roadmap.replace('- [ ] Retry the retained v0.4.10 upload after the legacy patcher compatibility fix is installed; confirm Audit passes before the ZIPs are deleted.', '- [x] Retain ZIPs when the first audit failed, install the compatibility correction, then confirm the subsequent four-stage run passes before ZIP deletion.');
  const oldSection = `## Next reconstruction issue — v0.4.10 color projection consistency\n\n- [ ] Investigate the v0.4.9 evidence screenshot: visible doubled/ghosted facial details remain despite a closed, watertight mesh.\n- [ ] Add view-visibility/occlusion consistency before blending multi-camera vertex colors; do not blend two camera samples when they project different visible features onto the same surface point.\n- [ ] Add deterministic tests for conflicting front-facing samples and retain a stable single-view fallback when camera samples disagree.\n- [ ] Re-run reconstruction quality and topology tests, then compare the next exported model with the v0.4.9 evidence.\n`;
  if (roadmap.includes(oldSection)) {
    roadmap = roadmap.replace(oldSection, `## Completed — v0.4.10 conflict-aware color projection\n\n- [x] Use the strongest-facing valid photo as the color reference and reject incompatible front-facing samples rather than averaging them into ghosted colors.\n- [x] Retain a stable dominant-camera fallback and blend only compatible samples in linear light.\n- [x] Add deterministic conflict, dominant-view, and compatible-blend regressions; the full GitHub Actions audit passed.\n`);
  }
  if (!roadmap.includes('## Completed — v0.4.11 visibility-aware photo projection')) {
    const anchor = '\n## Scope guardrails\n';
    if (!roadmap.includes(anchor)) throw new Error('Could not locate the roadmap scope-guardrail insertion point.');
    roadmap = roadmap.replace(anchor, `
## Completed — v0.4.11 visibility-aware photo projection

- [x] Rasterize the current indexed surface mesh into compact per-view orthographic depth buffers.
- [x] Reject color samples from vertices hidden behind a nearer surface in that source camera.
- [x] Keep conflict-aware color consensus after visibility filtering and preserve the existing no-depth fallback when a view cannot be rasterized.
- [x] Add deterministic front/back and side-camera occlusion tests and include the new helper in the repository audit.
- [ ] Compare a newly exported character model against the v0.4.9 evidence; source-code tests cannot establish visual improvement without a fresh browser reconstruction.

## Scope guardrails
`);
  }
  write(roadmapFile, roadmap);

  const docsFile = 'docs/reconstruction-pipeline.md';
  let docs = read(docsFile);
  docs = docs.replace('# Unflatten reconstruction pipeline — v0.4.8', '# Unflatten reconstruction pipeline — v0.4.11');
  docs = docs.replace('## Multi-view color blending (v0.4.8)', '## Conflict-aware multi-view color consensus (v0.4.10)');
  docs = docs.replace('For each surface normal, sample every photograph whose camera direction faces that normal. Weight each color by the fourth power of its positive normal/view dot product, which gives a continuous handoff between adjacent cameras while prioritizing the most face-on image. Blend channels in linear-light RGB and convert the result back to source sRGB for the existing mesh and export color-space boundary. Back-facing views are excluded. Top/bottom faces have no positive horizontal-camera weight and retain the existing front/back fallback. This reduces color seams but does not add geometry, resolve occlusion, or replace a UV texture atlas.', 'For each surface normal, sample only cameras with a positive facing weight and a visible foreground projection. The strongest-facing valid sample becomes the consistency anchor. Samples whose linear-RGB distance from that anchor exceeds the configured agreement threshold are rejected; compatible samples retain fourth-power facing weights and blend in linear light before conversion back to source sRGB. Vertical surfaces retain the existing front/back fallback. This reduces contradictory color transfer but does not add geometry or replace a UV texture atlas.');
  docs = docs.replace('10. **Check topology and color.** Count boundary edges, non-manifold edges, and degenerate triangles. Estimate vertex normals from the oriented triangles, then choose the best-facing real photo and project its color.', '10. **Check topology and color.** Count boundary edges, non-manifold edges, and degenerate triangles. Estimate vertex normals, rasterize the indexed surface into compact per-view depth buffers, reject hidden camera projections, then apply conflict-aware multi-view color consensus to the remaining visible samples.');
  if (!docs.includes('## Visibility-aware photo projection (v0.4.11)')) {
    const anchor = '\n## Compact and compressed GLB export';
    const section = `\n## Visibility-aware photo projection (v0.4.11)\n\nBefore vertex colors are sampled, the indexed visual-hull surface is rasterized into one compact orthographic depth buffer per source view. Each buffer stores the nearest surface depth along that camera direction. A vertex is allowed to sample that photo only when its projected depth agrees with the front-most mesh surface within a small voxel-scaled tolerance. Hidden rear surfaces are rejected before the conflict-aware color consensus step, preventing their colors from being borrowed from unrelated foreground details. Buffers are capped at 192 × 192 pixels and rebuilt once per reconstruction. This is mesh self-visibility testing, not dense stereo depth: it cannot add geometry, recover concave detail, or correct inaccurate camera poses.\n`;
    if (!docs.includes(anchor)) throw new Error('Could not locate documentation insertion point for view visibility.');
    docs = docs.replace(anchor, `${section}${anchor}`);
  }
  write(docsFile, docs);
}

export function applyVisibilityProjectionPatch() {
  patchReconstructor();
  patchQualityTests();
  patchAudit();
  patchDocumentation();
  console.log('✓ v0.4.11 visibility-aware color projection patch applied or safely recognized as already present.');
}
