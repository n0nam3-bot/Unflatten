import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, source) => fs.writeFileSync(path.join(ROOT, relative), source);
const version = JSON.parse(read('package.json')).version;

function replaceOnce(source, before, after, token, label) {
  if (source.includes(token)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`Visible-surface patch could not uniquely locate ${label}.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function insertBeforeOnce(source, marker, addition, token, label) {
  if (source.includes(token)) return source;
  const first = source.indexOf(marker);
  if (first < 0 || source.indexOf(marker, first + marker.length) >= 0) {
    throw new Error(`Visible-surface patch could not uniquely locate ${label}.`);
  }
  return `${source.slice(0, first)}${addition}${source.slice(first)}`;
}

function patchVisibilityBuffer() {
  const file = 'src/utils/view-visibility.js';
  let source = read(file);
  source = source.replace(
    /Experimental orthographic z-buffer retained for isolated unit tests only\.[\s\S]*?does not estimate new geometry, camera intrinsics, or dense depth maps\./,
    'Occlusion-aware orthographic z-buffer used by production surface-color projection. It rasterizes the current mesh into each source camera and rejects photo samples hidden behind another mesh surface. It does not invent geometry or estimate unobserved depth.'
  );
  source = replaceOnce(
    source,
    'const sourceX = bounds.centerX + projectedX * bounds.halfWidth;',
    'const sourceX = bounds.centerX + projectedX * bounds.halfHeight;',
    'projectedX * bounds.halfHeight',
    'shared height-normalized X projection in the depth rasterizer'
  );
  source = replaceOnce(
    source,
    'const sourceX = buffer.bounds.centerX + projectedX * buffer.bounds.halfWidth;',
    'const sourceX = buffer.bounds.centerX + projectedX * buffer.bounds.halfHeight;',
    'const sourceX = buffer.bounds.centerX + projectedX * buffer.bounds.halfHeight;',
    'shared height-normalized X projection in the visibility query'
  );
  const oldVisibility = `  const frontDepth = buffer.depth[py * buffer.width + px];
  if (!Number.isFinite(frontDepth)) return true;
  return frontDepth <= pointDepth + buffer.depthTolerance;`;
  const newVisibility = `  // Raster coverage can miss a point exactly on a triangle edge after
  // downsampling. Search the immediate pixel neighborhood and use the nearest
  // covered sample; an uncovered point must not be treated as visible.
  let frontDepth = -Infinity;
  let nearestDistance = Infinity;
  for (let dy = -1; dy <= 1; dy += 1) {
    const sampleY = py + dy;
    if (sampleY < 0 || sampleY >= buffer.height) continue;
    for (let dx = -1; dx <= 1; dx += 1) {
      const sampleX = px + dx;
      if (sampleX < 0 || sampleX >= buffer.width) continue;
      const value = buffer.depth[sampleY * buffer.width + sampleX];
      if (!Number.isFinite(value)) continue;
      const distance = dx * dx + dy * dy;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        frontDepth = value;
      } else if (distance === nearestDistance) {
        frontDepth = Math.max(frontDepth, value);
      }
    }
  }
  if (!Number.isFinite(frontDepth)) return false;
  return frontDepth <= pointDepth + buffer.depthTolerance;`;
  source = replaceOnce(source, oldVisibility, newVisibility, 'nearestDistance = Infinity', 'fail-closed visible-surface depth lookup');
  write(file, source);
}

function patchReconstructor() {
  const file = 'src/core/reconstructor.js';
  let source = read(file);
  const colorImport = "import { blendFacingViewColors } from '../utils/color-projection.js';\n";
  const visibilityImport = `import { createViewDepthBuffer, isPointVisibleInView } from '../utils/view-visibility.js?v=${version}';\n`;
  source = replaceOnce(source, colorImport, colorImport + visibilityImport, 'isPointVisibleInView', 'reconstructor visibility imports');

  const colorStart = '  const colors = new Float32Array(positionArray.length);\n';
  const visibilitySetup = `  // Build a real mesh z-buffer in each source camera before projecting photo
  // color. This prevents a rear/head-side surface from sampling facial pixels
  // that are hidden by the front of the head in that camera.
  const visibilityBuffers = new Map();
  let visibilityBufferCount = 0;
  let visibilityCoveredPixelCount = 0;
  let colorOcclusionRejectedCount = 0;
  const visibilityBufferSize = Math.min(256, Math.max(128, resolution * 2));
  for (const view of views) {
    try {
      const buffer = createViewDepthBuffer(
        positionArray, indexArray, view, dimensions, resolution, visibilityBufferSize
      );
      if (buffer.coveredPixelCount > 0) {
        visibilityBuffers.set(view.index, buffer);
        visibilityBufferCount += 1;
        visibilityCoveredPixelCount += buffer.coveredPixelCount;
      }
    } catch (error) {
      // Fail closed for this camera: unverified visibility must not paint a
      // hidden image patch onto the surface. Other usable views still project.
      visibilityBuffers.delete(view.index);
    }
  }
  const sampleVisibleColorPixel = (view, nx, ny, nz) => {
    const buffer = visibilityBuffers.get(view.index);
    if (!buffer || !isPointVisibleInView(buffer, nx, ny, nz)) {
      colorOcclusionRejectedCount += 1;
      return -1;
    }
    return viewColorPixel(view, nx, ny, nz, dimensions);
  };

`;
  source = replaceOnce(source, colorStart, visibilitySetup + colorStart, 'const visibilityBuffers = new Map()', 'per-camera mesh visibility buffers');
  if (!source.includes('const sampleVisibleColorPixel = (view, nx, ny, nz) =>')) {
    source = replaceOnce(
      source,
      '    const sampleColorPixel = (view, x, y, z) => viewColorPixel(view, x, y, z, dimensions);\n',
      '',
      'sampleColorPixel(view, x, y, z)',
      'remove unoccluded photo sampler'
    );
  }
  source = replaceOnce(
    source,
    '    const blended = blendFacingViewColors(views, normal, nx, ny, nz, sampleColorPixel);',
    '    const blended = blendFacingViewColors(views, normal, nx, ny, nz, sampleVisibleColorPixel);',
    'blendFacingViewColors(views, normal, nx, ny, nz, sampleVisibleColorPixel)',
    'visible-camera color blending'
  );
  source = replaceOnce(
    source,
    '      const pixel = facingView ? viewColorPixel(facingView, nx, ny, nz, dimensions) : -1;',
    '      const pixel = facingView ? sampleVisibleColorPixel(facingView, nx, ny, nz) : -1;',
    'sampleVisibleColorPixel(facingView, nx, ny, nz)',
    'visible front/back fallback color sample'
  );
  source = replaceOnce(
    source,
    '      sampledColorVertexCount: sampledVertexCount,\n',
    '      sampledColorVertexCount: sampledVertexCount,\n'
      + '      visibilityBufferCount,\n'
      + '      visibilityBufferViewCount: visibilityBufferCount,\n'
      + '      visibilityCoveredPixelCount,\n'
      + '      colorOcclusionRejectedCount,\n',
    'colorOcclusionRejectedCount,',
    'surface visibility diagnostics'
  );
  write(file, source);
}

function patchViewer() {
  const file = 'src/ui/app.js';
  let source = read(file);
  source = source.replace("'PART-AWARE DEPTH HULL'", "'MULTI-VIEW DEPTH HULL'");
  const marker = '  const mirrorText = mesh.mirroredViews.length ? ` · ${mesh.mirroredViews.length} mirrored view(s)` : \'\';\n';
  const diagnostics = `  if (elements.depthDiagnostics && mesh.surfaceDiagnostics) {
    const visibility = mesh.surfaceDiagnostics;
    elements.depthDiagnostics.textContent += ' Visible-surface projection · '
      + (visibility.visibilityBufferViewCount || 0) + ' / ' + (mesh.effectiveViewCount || mesh.viewCount || 0)
      + ' camera depth buffers · ' + (visibility.colorOcclusionRejectedCount || 0).toLocaleString()
      + ' hidden color samples rejected. Back-facing/occluded photo pixels are not used to paint the mesh.';
  }

`;
  source = insertBeforeOnce(source, marker, diagnostics, 'Visible-surface projection ·', 'viewer visibility diagnostics');
  write(file, source);
}

function patchAudit() {
  const file = 'tests/audit-core.js';
  let source = read(file);
  source = insertBeforeOnce(
    source,
    "    ['src/utils/image-processing.js',",
    "    ['src/utils/view-visibility.js', ['createViewDepthBuffer', 'isPointVisibleInView']],\n",
    "['src/utils/view-visibility.js', ['createViewDepthBuffer'",
    'visibility helper module exports'
  );
  source = replaceOnce(
    source,
    "'tests/part-regions.test.js', 'tests/front-side-wrap.test.js'",
    "'tests/part-regions.test.js', 'tests/view-visibility.test.js', 'tests/front-side-wrap.test.js'",
    "'tests/view-visibility.test.js'",
    'visibility regression test required path'
  );
  const partTestCatch = "  } catch (error) { fail('Part-region correspondence tests failed: ' + (error.stack || error.message)); }\n";
  const visibilityTest = `  try {
    const { runViewVisibilityTests } = await import('./view-visibility.test.js');
    const result = runViewVisibilityTests();
    console.log('✓ Occlusion-aware multi-view surface projection passed (' + result.rasterizedPixels.toLocaleString() + ' rasterized pixels; hidden rear surfaces rejected; non-square shared-scale projection verified).');
  } catch (error) { fail('Visible-surface projection tests failed: ' + (error.stack || error.message)); }
`;
  source = replaceOnce(source, partTestCatch, partTestCatch + visibilityTest, 'runViewVisibilityTests', 'visibility test stage');
  write(file, source);
}

function patchPrepareAudit() {
  const file = 'scripts/prepare-audit.mjs';
  let source = read(file);
  source = replaceOnce(
    source,
    "await import('./apply-part-aware-reconstruction.mjs');\n",
    "await import('./apply-part-aware-reconstruction.mjs');\nawait import('./apply-visible-surface-projection.mjs');\n",
    'apply-visible-surface-projection.mjs',
    'audit preflight extension point'
  );
  // The legacy compatibility patcher must recognize the accurate status text.
  source = source.replaceAll("source.includes('PART-AWARE DEPTH HULL')", "source.includes('MULTI-VIEW DEPTH HULL')");
  write(file, source);
}

function patchLegacyCompatibility() {
  // Keep the preflight's future patch generation and this runner's already-
  // generated compatibility patch in sync. prepare-audit creates the latter
  // before this patcher runs; changing only the preflight text is too late for
  // the current audit execution.
  for (const file of ['scripts/prepare-audit.mjs', 'scripts/apply-v048.mjs']) {
    let source = read(file);
    source = source.replaceAll("source.includes('PART-AWARE DEPTH HULL')", "source.includes('MULTI-VIEW DEPTH HULL')");
    if (!source.includes("source.includes('MULTI-VIEW DEPTH HULL')")) {
      if (file.endsWith('apply-v048.mjs') && !source.includes('modernPartAwareStatus')) continue;
      throw new Error(`Could not update ${file} for the multi-view depth status.`);
    }
    write(file, source);
  }
}

function patchDocumentation() {
  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  readme = readme.replace(/Current baseline: v\d+\.\d+\.\d+\./, `Current baseline: v${version}.`);
  const anchor = '- Adds **part-aware region correspondence**:';
  if (!readme.toLowerCase().includes('occlusion-aware multi-view surface projection')) {
    const at = readme.indexOf(anchor);
    if (at >= 0) {
      const end = readme.indexOf('\n', at);
      const bullet = '- Adds **occlusion-aware multi-view surface projection**: rasterizes the actual generated mesh into each source camera and only samples colors from surfaces visible in that camera. This prevents hidden rear/head-side surfaces from borrowing facial pixels through the foreground silhouette. The projection uses the same height-normalized horizontal scale as the voxel reconstructor; this is a visibility/color correction, not a claim that hidden geometry is solved.\n';
      readme = `${readme.slice(0, end + 1)}${bullet}${readme.slice(end + 1)}`;
    }
  }
  write(readmeFile, readme);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace(/^\*\*Current application baseline:\*\*.*$/m,
    `**Current application baseline:** ` + '`v' + version + '`' + ` — uses occlusion-aware per-camera surface projection and guarded pair-local depth. Global 3+ view tracks alone assign shared region identity; 2-view samples can contribute only bounded local triangles and remain separately counted. The two-map vote, 45% occupancy cap, and watertight fallback remain mandatory. Maintained-character visual validation is pending.`);
  if (!roadmap.includes('## Implemented — v0.6.1 occlusion-aware visible-surface projection')) {
    const anchorRoadmap = '## Implemented — v0.6.0 part-region correspondence foundation';
    const section = `## Implemented — v0.6.1 occlusion-aware visible-surface projection (visual validation pending)

- [x] Correct per-view z-buffer horizontal projection to use the shared half-height scale required by turntable coordinates; the prior utility incorrectly used the foreground half-width.
- [x] Build a compact mesh depth buffer for every usable source view after isosurface extraction.
- [x] Reject color samples from mesh vertices that are behind the visible surface in the selected camera.
- [x] Fail closed when the projected pixel has no rasterized surface coverage; use a one-pixel neighborhood only to absorb raster-edge quantization.
- [x] Keep visible-view color consensus, front/back vertical-face fallback, OBJ/GLB color values, and the actual mesh geometry/export path unchanged.
- [ ] Verify that the maintained head no longer shows duplicated/ghosted face details and compare front, diagonals, both profiles, and rear before claiming visual success.

`;
    const at = roadmap.indexOf(anchorRoadmap);
    if (at >= 0) roadmap = `${roadmap.slice(0, at)}${section}${roadmap.slice(at)}`;
  }
  write(roadmapFile, roadmap);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace(/^> \*\*Application baseline:\*\*.*$/m,
    `> **Application baseline:** v${version} · **Current production path:** directional silhouette/turntable mesh with occlusion-aware photo projection and guarded two-view local depth. Per-camera z-buffers reject hidden color samples. Pair-only depth is accepted only for multiple bounded triangles within one two-view image-region pair and never receives a shared 3D part identity. The 3+ view fitter remains the global identity path; two independent camera maps, the 45% volume-loss cap, and watertight rollback remain mandatory. This is local geometry, not semantic AI or complete gaming-ready anatomy.`);
  handoff = handoff.replace(
    '- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB. Multi-view vertex colors are blended from positive-facing camera samples in linear light, with the existing front/back fallback for vertical faces. This is a color-consistency heuristic, not a geometric occlusion test.',
    '- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB. Multi-view vertex colors are blended from positive-facing camera samples in linear light, with a per-camera mesh z-buffer rejecting occluded surfaces before sampling. The front/back fallback for vertical faces uses the same visibility test.'
  );
  if (!handoff.includes('**v0.6.1 visible-surface projection rule:**')) {
    const anchorHandoff = '- **v0.6.0 part-region correspondence rule:**';
    const at = handoff.indexOf(anchorHandoff);
    if (at >= 0) {
      const end = handoff.indexOf('\n', at);
      const rule = '- **v0.6.1 visible-surface projection rule:** `src/utils/view-visibility.js` rasterizes the generated mesh into each source camera and accepts a photo sample only when that mesh point is frontmost in the view. Both rasterization and lookup use the shared half-height scale for horizontal projection. A missing raster sample fails closed. This blocks hidden head/back surfaces from reusing front-facing facial pixels; it does not change the silhouette occupancy or infer hidden anatomy.\n';
      handoff = `${handoff.slice(0, end + 1)}${rule}${handoff.slice(end + 1)}`;
    }
  }
  write(handoffFile, handoff);

  const docsFile = 'docs/reconstruction-pipeline.md';
  let docs = read(docsFile);
  docs = docs.replace(/^# Unflatten reconstruction pipeline — v\d+\.\d+\.\d+$/m, `# Unflatten reconstruction pipeline — v${version}`);
  if (!docs.includes('## v0.6.1: visible-surface color projection')) {
    const section = `
## v0.6.1: visible-surface color projection

The v0.6.0 region graph constrained some sparse depth samples, but the production color sampler still accepted any foreground pixel under a projected vertex. A point on the far side of the head could therefore project into a foreground eye/face pixel even though the near side of the head occluded that point in the source camera. The existing visibility helper was not connected to production and also projected horizontal coordinates using each silhouette's half-width, violating the shared half-height scale used by the voxel reconstructor. On portrait references this produced a substantial registration error.

After the final indexed surface mesh is extracted, v0.6.1 rasterizes its triangles into a compact camera-space depth buffer for every source view. Color blending now considers a photo only when the current mesh vertex is frontmost in that camera. A small neighboring-pixel lookup absorbs raster quantization at triangle edges, but a point with no projected surface coverage is rejected rather than treated as visible. The same guard applies to the front/back fallback for top and bottom surfaces. The buffers are bounded to 128–256 pixels per axis and are created in the browser; no image leaves the device.

This is a production visibility correction, not a new shape prior. It should prevent the same facial feature from being painted onto hidden rear/side surfaces, but it does not by itself add new head geometry, identify eyes/nose semantically, or recover concavities absent from the silhouettes. The underlying mesh remains the multi-view silhouette/turntable-depth reconstruction. The maintained character must be checked before calling the visual result fixed.
`;
    docs = docs.replace('# Unflatten reconstruction pipeline — v0.6.1', '# Unflatten reconstruction pipeline — v0.6.1' + section);
  }
  write(docsFile, docs);
}

patchPrepareAudit();
patchLegacyCompatibility();
patchVisibilityBuffer();
patchReconstructor();
patchViewer();
patchAudit();
patchDocumentation();
console.log(`✓ v${version} visible-surface projection patch applied: corrected shared scale and per-camera mesh occlusion for color sampling.`);
