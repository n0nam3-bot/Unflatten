import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v0.4.8 patch could not uniquely locate ${label}. The repository baseline has changed; no partial release should be committed.`);
  }
  return `${source.slice(0, first)}${after}${source.slice(first + before.length)}`;
}

function patchReconstructor() {
  const file = 'src/core/reconstructor.js';
  let source = read(file);
  source = replaceOnce(
    source,
    "import { normalizeViewAngles } from '../utils/photo-collection.js';\n",
    "import { normalizeViewAngles } from '../utils/photo-collection.js';\nimport { blendFacingViewColors } from '../utils/color-projection.js';\n",
    'reconstructor color-projection import'
  );
  const before = `    const facingView = selectFacingView(views, normal);
    const pixel = facingView ? viewColorPixel(facingView, nx, ny, nz) : -1;
    if (pixel >= 0) {
      const sourceOffset = pixel * 4;
      colors[offset] = facingView.pixels[sourceOffset] / 255;
      colors[offset + 1] = facingView.pixels[sourceOffset + 1] / 255;
      colors[offset + 2] = facingView.pixels[sourceOffset + 2] / 255;
      sampledVertexCount += 1;
    } else {
      colors[offset] = 0.62;
      colors[offset + 1] = 0.66;
      colors[offset + 2] = 0.72;
    }`;
  const after = `    const blended = blendFacingViewColors(views, normal, nx, ny, nz, viewColorPixel);
    if (blended) {
      colors[offset] = blended.color[0];
      colors[offset + 1] = blended.color[1];
      colors[offset + 2] = blended.color[2];
      sampledVertexCount += 1;
    } else {
      // Up/down-facing surfaces have no horizontal camera with a positive
      // facing weight. Preserve the established real front/back fallback.
      const facingView = selectFacingView(views, normal);
      const pixel = facingView ? viewColorPixel(facingView, nx, ny, nz) : -1;
      if (pixel >= 0) {
        const sourceOffset = pixel * 4;
        colors[offset] = facingView.pixels[sourceOffset] / 255;
        colors[offset + 1] = facingView.pixels[sourceOffset + 1] / 255;
        colors[offset + 2] = facingView.pixels[sourceOffset + 2] / 255;
        sampledVertexCount += 1;
      } else {
        colors[offset] = 0.62;
        colors[offset + 1] = 0.66;
        colors[offset + 2] = 0.72;
      }
    }`;
  // Later releases wrap the projection callback in a per-camera visibility
  // test. Recognize that callback by its call site instead of hard-coding the
  // old helper name; otherwise this retired v0.4.8 patch overwrites or rejects
  // the newer occlusion-aware implementation on every audit.
  const hasModernColorProjection = source.includes(
    "import { blendFacingViewColors } from '../utils/color-projection.js';"
  ) && /const blended = blendFacingViewColors\(\s*views,\s*normal,\s*nx,\s*ny,\s*nz,\s*[A-Za-z_$][\w$]*\s*\);/.test(source);
  if (!hasModernColorProjection) {
    source = replaceOnce(source, before, after, 'single-view vertex-color block');
  }
  write(file, source);
}

function patchPreviewStatus() {
  const file = 'src/ui/app.js';
  let source = read(file);
  // v0.5.x replaces the static silhouette-only label with a dynamic status
  // that distinguishes a depth-assisted hull from the safe silhouette fallback.
  // Do not let this legacy patcher overwrite that newer behavior.
  const modernDepthStatus = source.includes("elements.modelState.textContent = mesh.depthFusion?.active ? 'DEPTH-ASSISTED HULL' : 'SILHOUETTE HULL';")
    && (source.includes('Stereo depth was not fused:') || source.includes('Turntable depth was not fused:'));
  const modernPartAwareStatus = source.includes('mesh.depthFusion?.partRegionDiagnostics?.regionConstrainedDepthSampleCount')
    && source.includes('MULTI-VIEW DEPTH HULL');
  const modernProfileStatus = source.includes('elements.modelState.textContent = mesh.profileFusion?.active')
    && (source.includes('Elliptical profile fusion ACTIVE:') || source.includes('Head-only profile shaping ACTIVE:'))
    && source.includes('mesh.profileFusion.shapedVoxelCount');
  if (modernDepthStatus || modernProfileStatus || modernPartAwareStatus) {
    write(file, source);
    return;
  }
  source = replaceOnce(
    source,
    "elements.modelState.textContent = 'MODEL READY';",
    "elements.modelState.textContent = 'SILHOUETTE HULL';\n  elements.modelState.title = 'Outer visual hull only. Camera matches are diagnostic; depth maps are not yet fused into the surface.';",
    'preview status label'
  );
  write(file, source);
}

function patchQualityTests() {
  const file = 'tests/reconstruction-quality.test.js';
  let source = read(file);
  source = replaceOnce(
    source,
    "import { srgbToLinearChannel, srgbColorsToLinear } from '../src/utils/mesh-exporters.js';\n",
    "import { srgbToLinearChannel, srgbColorsToLinear } from '../src/utils/mesh-exporters.js';\nimport { blendFacingViewColors } from '../src/utils/color-projection.js';\n",
    'color-projection test import'
  );

  const marker = '  return { automaticMatte: true, linearColor: true, verticalColorCoverage: true };';
  const block = `  const colorView = (angleDegrees, cameraDirection, rgb) => ({
    angleDegrees, cameraDirection, pixels: new Uint8ClampedArray([...rgb, 255])
  });
  const redFront = colorView(0, [0, 0, 1], [255, 0, 0]);
  const blueRight = colorView(90, [1, 0, 0], [0, 0, 255]);
  const greenBack = colorView(180, [0, 0, -1], [0, 255, 0]);
  const blended = blendFacingViewColors(
    [redFront, blueRight, greenBack],
    [Math.SQRT1_2, 0, Math.SQRT1_2], 0, 0, 0,
    () => 0
  );
  assert.ok(blended, 'two front-facing photographs should produce a blended surface color');
  assert.equal(blended.contributingViewCount, 2, 'back-facing photographs must not bleed into the visible surface');
  assert.ok(Math.abs(blended.color[0] - blended.color[2]) < 1e-5,
    'equally facing red and blue views should blend symmetrically');
  assert.ok(blended.color[0] > 0.70 && blended.color[0] < 0.76,
    'color blending must happen in linear light, not by averaging sRGB bytes');
  assert.equal(blended.color[1], 0, 'a back-facing green view must not contaminate the result');
  assert.equal(blendFacingViewColors([redFront, blueRight], [0, 1, 0], 0, 0, 0, () => 0), null,
    'vertical faces must preserve the reconstructor front/back fallback');

  return { automaticMatte: true, linearColor: true, verticalColorCoverage: true, colorBlending: true };`;

  if (!source.includes(marker)) {
    // The next release may replace these legacy blend assertions with stronger
    // conflict/consensus cases. Recognize those complete newer tests and leave
    // them untouched instead of failing because the old return line is absent.
    const hasProjectionImport = source.includes("import { blendFacingViewColors } from '../src/utils/color-projection.js';");
    const hasConsensusCoverage = source.includes('const conflicting = blendFacingViewColors(')
      && source.includes('rejectedViewCount, 1')
      && source.includes('const agreeing = blendFacingViewColors(')
      && source.includes('colorConsensus: true');
    const hasLegacyProjectionCoverage = source.includes('const blended = blendFacingViewColors(')
      && source.includes('contributingViewCount, 2')
      && source.includes('colorBlending: true');
    if (hasProjectionImport && (hasConsensusCoverage || hasLegacyProjectionCoverage)) {
      write(file, source);
      console.log(`✓ Preserved existing ${hasConsensusCoverage ? 'color-consensus' : 'multi-view color'} regression tests.`);
      return;
    }
    throw new Error('v0.4.8 patch could not locate the legacy reconstruction-quality return or a recognized newer color-projection test suite. No test changes were made.');
  }

  source = replaceOnce(source, marker, block, 'reconstruction-quality test return');
  write(file, source);
}

function updateDocumentationAndVersion() {
  const versionedFiles = [
    'index.html', 'src/ui/app.js', 'package.json', 'README.md', 'ROADMAP.md',
    'docs/reconstruction-pipeline.md', 'HANDOFF.md', 'tests/audit-core.js'
  ];
  for (const relative of versionedFiles) {
    let source = read(relative);
    source = source.replaceAll('0.4.7', '0.4.8');
    write(relative, source);
  }

  let readme = read('README.md');
  if (!readme.includes('Uses the strongest-facing valid photo sample as the color-consistency anchor')
    && !readme.includes('Blends vertex colors from every valid front-facing photo')) {
    readme = readme.replace(
      '- Converts sampled sRGB image colors to linear-light values at the Three.js / GLB boundary, preserves sRGB values for OBJ vertex colors, and avoids the old green-tinted high-exposure viewer lighting.\n',
      '- Blends vertex colors from every valid front-facing photo with smooth view-angle weights in linear light, reducing abrupt seams where the selected camera changes. Top and bottom faces retain the real front/back fallback; this improves color continuity, not missing geometry.\n- Converts sampled sRGB image colors to linear-light values at the Three.js / GLB boundary, preserves sRGB values for OBJ vertex colors, and avoids the old green-tinted high-exposure viewer lighting.\n'
    );
  }
  write('README.md', readme);

  let roadmap = read('ROADMAP.md');
  if (!roadmap.includes('Completed — v0.4.8')) {
    roadmap = roadmap.replace(
      '\n## Completed — v0.1.x foundation',
      '\n## Completed — v0.4.8 multi-view color continuity\n\n- [x] Blend colors from all valid front-facing photographs using smooth angle-confidence weights.\n- [x] Blend in linear light, then preserve source sRGB in the reconstruction mesh for existing OBJ/GLB export paths.\n- [x] Retain the real front/back sampling fallback for top and bottom surfaces where no horizontal camera faces the normal.\n- [x] Add deterministic tests proving back-facing views do not contaminate visible colors and vertical faces retain their fallback.\n\n## Completed — v0.1.x foundation'
    );
  }
  write('ROADMAP.md', roadmap);

  let docs = read('docs/reconstruction-pipeline.md');
  if (!docs.includes('## Multi-view color blending (v0.4.8)') && !docs.includes('## Conflict-aware multi-view color consensus (v0.4.10)')) {
    docs = docs.replace(
      '## Compact and compressed GLB export',
      '## Multi-view color blending (v0.4.8)\n\nFor each surface normal, sample every photograph whose camera direction faces that normal. Weight each color by the fourth power of its positive normal/view dot product, which gives a continuous handoff between adjacent cameras while prioritizing the most face-on image. Blend channels in linear-light RGB and convert the result back to source sRGB for the existing mesh and export color-space boundary. Back-facing views are excluded. Top/bottom faces have no positive horizontal-camera weight and retain the existing front/back fallback. This reduces color seams but does not add geometry, resolve occlusion, or replace a UV texture atlas.\n\n## Compact and compressed GLB export'
    );
  }
  write('docs/reconstruction-pipeline.md', docs);

  let handoff = read('HANDOFF.md');
  if (!handoff.includes('Multi-view vertex colors are blended')) {
    handoff = handoff.replace(
      '- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB.\n',
      '- Keep mesh color values in source sRGB within reconstruction data. Convert to linear-light RGB only when creating Three.js / GLB vertex attributes; OBJ vertex-color extension values remain sRGB. Multi-view vertex colors are blended from positive-facing camera samples in linear light, with the existing front/back fallback for vertical faces.\n'
    );
  }
  write('HANDOFF.md', handoff);
}

function patchAuditCore() {
  const file = 'tests/audit-core.js';
  let source = read(file);
  source = source.replaceAll('0.4.7', '0.4.8');
  const colorExport = "    ['src/utils/color-projection.js', ['blendFacingViewColors']],\n";
  if (!source.includes(colorExport)) {
    const photoExport = source.match(/^    \['src\/utils\/photo-collection\.js', \[[^\n]+\]\],\n/m)?.[0];
    if (!photoExport) throw new Error('v0.4.8 patch could not locate the photo-collection module-export expectation.');
    source = source.replace(photoExport, `${photoExport}${colorExport}`);
  }
  if (!source.includes("'src/utils/color-projection.js'")) {
    const requiredPaths = source.match(/^    'src\/utils\/image-processing\.js'.*'src\/utils\/photo-collection\.js', 'tests\/audit\.js',\n/m)?.[0];
    if (!requiredPaths) throw new Error('v0.4.8 patch could not locate the required source-path list.');
    source = source.replace(requiredPaths, requiredPaths.replace("'tests/audit.js'", "'src/utils/color-projection.js', 'tests/audit.js'"));
  }
  write(file, source);
}

patchReconstructor();
patchPreviewStatus();
patchQualityTests();
updateDocumentationAndVersion();
patchAuditCore();
console.log('✓ Unflatten v0.4.8 compatibility patch applied or safely recognized as already present.');

const { applyVisibilityProjectionPatch } = await import('./apply-v0411.mjs');
applyVisibilityProjectionPatch();
