import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const write = (relative, content) => fs.writeFileSync(path.join(ROOT, relative), content);
const TARGET = '0.7.9';
const currentVersion = String(JSON.parse(read('package.json')).version || '');
const versionParts = currentVersion.split('.').map(Number);
const isLaterPatch = versionParts.length === 3
  && versionParts[0] === 0 && versionParts[1] === 7 && versionParts[2] > 9;
if (currentVersion !== '0.7.8' && currentVersion !== TARGET && !isLaterPatch) {
  throw new Error(`v${TARGET} edge-preserving color patch expects package 0.7.8 or a later 0.7.x release, received ${currentVersion}; refusing to overwrite another baseline.`);
}
if (isLaterPatch) {
  console.log(`✓ v${TARGET} edge-preserving color patch superseded by package ${currentVersion}; no files changed.`);
  process.exit(0);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${TARGET} could not uniquely locate ${label}; refusing a partial release.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchTemplateColorSampling() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  const before = `function sampleMaskedBilinear(view, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const tx = x - x0, ty = y - y0;
  const taps = [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x0 + 1, y0, tx * (1 - ty)],
    [x0, y0 + 1, (1 - tx) * ty],
    [x0 + 1, y0 + 1, tx * ty]
  ];
  const rgb = [0, 0, 0];
  let validWeight = 0;
  for (const [px, py, weight] of taps) {
    if (weight <= 1e-8 || px < 0 || py < 0 || px >= view.width || py >= view.height) continue;
    const index = py * view.width + px;
    if (!view.mask[index]) continue;
    const offset = index * 4;
    rgb[0] += view.pixels[offset] * weight;
    rgb[1] += view.pixels[offset + 1] * weight;
    rgb[2] += view.pixels[offset + 2] * weight;
    validWeight += weight;
  }
  if (validWeight >= 0.32) {
    return { color: rgb.map((value) => value / (255 * validWeight)), support: validWeight, distance: 0 };
  }

  // Small registration error is common on a coarse proxy. Permit a very local
  // nearest-foreground fallback, but never the old three-pixel color smearing.
  let best = -1;
  let bestDistance = 2.01 * 2.01;
  const centerX = Math.round(x), centerY = Math.round(y);
  for (let oy = -2; oy <= 2; oy += 1) {
    for (let ox = -2; ox <= 2; ox += 1) {
      const distance = (centerX + ox - x) ** 2 + (centerY + oy - y) ** 2;
      if (distance >= bestDistance) continue;
      const px = centerX + ox, py = centerY + oy;
      if (px < 0 || py < 0 || px >= view.width || py >= view.height) continue;
      const index = py * view.width + px;
      if (!view.mask[index]) continue;
      best = index;
      bestDistance = distance;
    }
  }
  if (best < 0) return null;
  const offset = best * 4;
  return {
    color: [view.pixels[offset] / 255, view.pixels[offset + 1] / 255, view.pixels[offset + 2] / 255],
    support: 0.55,
    distance: Math.sqrt(bestDistance)
  };
}`;
  const after = `function sampleMaskedBilinear(view, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const tx = x - x0, ty = y - y0;
  const taps = [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x0 + 1, y0, tx * (1 - ty)],
    [x0, y0 + 1, (1 - tx) * ty],
    [x0 + 1, y0 + 1, tx * ty]
  ];
  const rgb = [0, 0, 0];
  const validTaps = [];
  let validWeight = 0;
  let dominantTap = null;
  for (const [px, py, weight] of taps) {
    if (weight <= 1e-8 || px < 0 || py < 0 || px >= view.width || py >= view.height) continue;
    const index = py * view.width + px;
    if (!view.mask[index]) continue;
    const offset = index * 4;
    const color = [view.pixels[offset] / 255, view.pixels[offset + 1] / 255, view.pixels[offset + 2] / 255];
    const tap = { color, weight };
    validTaps.push(tap);
    if (!dominantTap || weight > dominantTap.weight + 1e-12) dominantTap = tap;
    rgb[0] += color[0] * weight;
    rgb[1] += color[1] * weight;
    rgb[2] += color[2] * weight;
    validWeight += weight;
  }
  if (validWeight >= 0.32) {
    // Ordinary bilinear interpolation blurs high-contrast illustration edges:
    // a black eye/line-art texel mixed with adjacent skin/hair becomes a grey
    // fringe. Keep interpolation inside a coherent color region, but anchor a
    // sharp 2x2 neighborhood to its strongest bilinear texel. Low-contrast
    // neighborhoods retain the original smooth bilinear behavior.
    const maximumEdgeDistance = 0.22;
    const anchorLinear = dominantTap.color.map(srgbToLinearChannel);
    let maximumContrast = 0;
    for (const tap of validTaps) {
      if (tap.weight < 0.025) continue;
      const linear = tap.color.map(srgbToLinearChannel);
      const distance = Math.hypot(
        linear[0] - anchorLinear[0],
        linear[1] - anchorLinear[1],
        linear[2] - anchorLinear[2]
      );
      maximumContrast = Math.max(maximumContrast, distance);
    }
    if (validTaps.length > 1 && maximumContrast > maximumEdgeDistance) {
      const edgeRgb = [0, 0, 0];
      let edgeWeight = 0;
      for (const tap of validTaps) {
        const linear = tap.color.map(srgbToLinearChannel);
        const distance = Math.hypot(
          linear[0] - anchorLinear[0],
          linear[1] - anchorLinear[1],
          linear[2] - anchorLinear[2]
        );
        if (distance > maximumEdgeDistance) continue;
        edgeRgb[0] += tap.color[0] * tap.weight;
        edgeRgb[1] += tap.color[1] * tap.weight;
        edgeRgb[2] += tap.color[2] * tap.weight;
        edgeWeight += tap.weight;
      }
      const divisor = edgeWeight > 1e-8 ? edgeWeight : dominantTap.weight;
      const color = edgeWeight > 1e-8
        ? edgeRgb.map((value) => value / divisor)
        : dominantTap.color;
      return { color, support: validWeight, distance: 0, edgePreserved: true };
    }
    return { color: rgb.map((value) => value / validWeight), support: validWeight, distance: 0, edgePreserved: false };
  }

  // Small registration error is common on a coarse proxy. Permit a very local
  // nearest-foreground fallback, but never the old three-pixel color smearing.
  let best = -1;
  let bestDistance = 2.01 * 2.01;
  const centerX = Math.round(x), centerY = Math.round(y);
  for (let oy = -2; oy <= 2; oy += 1) {
    for (let ox = -2; ox <= 2; ox += 1) {
      const distance = (centerX + ox - x) ** 2 + (centerY + oy - y) ** 2;
      if (distance >= bestDistance) continue;
      const px = centerX + ox, py = centerY + oy;
      if (px < 0 || py < 0 || px >= view.width || py >= view.height) continue;
      const index = py * view.width + px;
      if (!view.mask[index]) continue;
      best = index;
      bestDistance = distance;
    }
  }
  if (best < 0) return null;
  const offset = best * 4;
  return {
    color: [view.pixels[offset] / 255, view.pixels[offset + 1] / 255, view.pixels[offset + 2] / 255],
    support: 0.55,
    distance: Math.sqrt(bestDistance),
    edgePreserved: false
  };
}`;
  source = replaceOnce(source, before, after, 'masked bilinear sampler');
  source = replaceOnce(source,
    "        colorProjection: 'masked-bilinear-linear-light-consensus'",
    "        colorProjection: 'foreground-edge-preserving-bilinear-linear-light-consensus'",
    'template color-projection diagnostic');
  write(file, source);
}

function patchTemplateTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  const anchor = `  assert.equal(distantColor, null, 'color projection must reject pixels more than two pixels outside the mask');`;
  const edgeTests = `${anchor}

  // Keep crisp line art intact at a sharp source-photo boundary instead of
  // averaging dark outlines into grey halos. Smooth gradients must still use
  // bilinear interpolation (covered above).
  const sharpEdgeView = {
    ...gradientView,
    templateCenterX: 64,
    mask: new Uint8Array(128 * 160).fill(1),
    pixels: new Uint8ClampedArray(128 * 160 * 4)
  };
  for (let y = 0; y < sharpEdgeView.height; y += 1) {
    for (let x = 0; x < sharpEdgeView.width; x += 1) {
      const offset = (y * sharpEdgeView.width + x) * 4;
      const channel = x >= 65 ? 255 : 0;
      sharpEdgeView.pixels[offset] = channel;
      sharpEdgeView.pixels[offset + 1] = channel;
      sharpEdgeView.pixels[offset + 2] = channel;
      sharpEdgeView.pixels[offset + 3] = 255;
    }
  }
  const edgePixelY = 80;
  const edgePixelPosition = (pixelX) => [
    (pixelX - sharpEdgeView.templateCenterX) * 1.8 / sharpEdgeView.bounds.height,
    (0.5 - (edgePixelY - sharpEdgeView.bounds.minY) / sharpEdgeView.bounds.height) * 1.8,
    0
  ];
  const crispDarkEdge = sampleTemplateViewColor([sharpEdgeView], edgePixelPosition(64.2), [0, 0, 1], 1.8);
  const crispLightEdge = sampleTemplateViewColor([sharpEdgeView], edgePixelPosition(64.8), [0, 0, 1], 1.8);
  assert.ok(crispDarkEdge && crispDarkEdge[0] < 0.08,
    'high-contrast source texels must not be averaged into a grey fringe on the dark side of a line-art edge');
  assert.ok(crispLightEdge && crispLightEdge[0] > 0.92,
    'high-contrast source texels must retain the light-side detail across a line-art edge');`;
  source = replaceOnce(source, anchor, edgeTests, 'sharp line-art color regression insertion');
  source = replaceOnce(source,
    "    assert.equal(mesh.surfaceDiagnostics.implicitGrid.colorProjection, 'masked-bilinear-linear-light-consensus');",
    "    assert.equal(mesh.surfaceDiagnostics.implicitGrid.colorProjection, 'foreground-edge-preserving-bilinear-linear-light-consensus');",
    'template color-projection integration identity');
  write(file, source);
}

function patchReleasePreflightTests() {
  const file = 'tests/release-preflight.test.js';
  let source = read(file);
  const anchor = `    assert.ok(firstPrepare.includes('side-view limb volume fitting applied')
      || secondPrepare.includes('side-view limb volume fitting applied'),
    'release preparation must invoke the v0.7.8 limb-depth patcher');`;
  const preservedLimbCheck = `    assert.ok(firstPrepare.includes('side-view limb volume fitting applied')
      || secondPrepare.includes('side-view limb volume fitting applied')
      || templateFitting.includes("const legDepth = buildFrontDepthTrack(views, 'leg', targetHeight, sampleCount)"),
    'release preparation must invoke or preserve the v0.7.8 limb-depth implementation');`;
  const replacement = `${preservedLimbCheck}
    assert.ok(templateFitting.includes('const maximumEdgeDistance = 0.22'),
      'release preparation must preserve contrast-aware foreground color interpolation');
    assert.ok(templateTests.includes('high-contrast source texels must not be averaged into a grey fringe'),
      'template color regressions must protect crisp face and line-art boundaries');
    assert.ok(firstPrepare.includes('edge-preserving template color sampling applied')
      || secondPrepare.includes('edge-preserving template color sampling applied'),
    'release preparation must invoke the v0.7.9 edge-preserving color patcher');`;
  source = replaceOnce(source, anchor, replacement, 'release preflight edge-preserving color assertions');
  source = replaceOnce(source,
    `      preservedTemplateLimbDepth: true,
      releaseLabelsSynchronized: true`,
    `      preservedTemplateLimbDepth: true,
      preservedEdgeAwareTemplateColor: true,
      releaseLabelsSynchronized: true`,
    'release preflight edge-aware color summary');
  write(file, source);
}

function updateVersionAndCaches() {
  const packageFile = 'package.json';
  const packageInfo = JSON.parse(read(packageFile));
  packageInfo.version = TARGET;
  write(packageFile, `${JSON.stringify(packageInfo, null, 2)}\n`);
  const walk = (directory) => {
    for (const entry of fs.readdirSync(path.join(ROOT, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) {
        const source = read(relative).replace(/(\.js\?v=)\d+\.\d+\.\d+/g, `$1${TARGET}`);
        write(relative, source);
      }
    }
  };
  walk('src');
  let html = read('index.html');
  html = html.replace(/((?:href="styles\.css\?v=|src="src\/ui\/app\.js\?v=))\d+\.\d+\.\d+/g, `$1${TARGET}`);
  html = html.replace(/(BROWSER PREVIEW · v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  write('index.html', html);
}

function updateReadme() {
  const file = 'README.md';
  let source = read(file).replace(/(\*\*Current baseline: v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  const heading = '### v0.7.8 measured volumetric arm and leg depth';
  const section = `### v0.7.9 edge-preserving source-photo color sampling

The v0.7.8 preview showed that high-frequency illustration details—eye lines, mouth edges, hair strands, and garment outlines—were still softened when a projected mesh vertex landed between contrasting source pixels. v0.7.9 keeps the existing foreground-only bilinear sampler for smooth color regions, but detects a high-contrast 2×2 neighborhood in linear RGB and restricts interpolation to the color region containing the strongest bilinear tap. This avoids averaging dark line art with adjacent skin, hair, or clothing into a grey fringe while preserving smooth interpolation across low-contrast gradients.

The change affects the opt-in template proxy's vertex-color sampling only. It does not alter silhouettes, mesh positions, topology, the default directional visual hull, or the export color-space rules. Regression tests verify both sides of a sharp black/white edge and retain the existing smooth-gradient, background-exclusion, and multi-view color-consensus checks. This is still vertex color, not a UV texture atlas; the maintained character needs another browser export to judge visible detail improvement.
`;
  if (!source.includes('### v0.7.9 edge-preserving source-photo color sampling')) {
    source = replaceOnce(source, heading, `${section}\n${heading}`, 'README v0.7.8 insertion point');
  }
  write(file, source);
}

function updateRoadmap() {
  const file = 'ROADMAP.md';
  let source = read(file).replace(/(\*\*Current application baseline:\*\* `v)\d+\.\d+\.\d+(`)/, `$1${TARGET}$2`);
  const heading = '## In progress — v0.7.8 measured volumetric arm and leg depth (regressions added; full audit and maintained-character visual review pending)';
  const section = `## Implemented — v0.7.9 edge-preserving template color sampling (synthetic regression passed; maintained-character visual review pending)

- [x] Detect high-contrast source-pixel neighborhoods in linear RGB before averaging a foreground-only 2×2 sample.
- [x] Keep interpolation within the dominant bilinear color region at line-art edges to avoid grey fringes across eyes, mouth, hair outlines, and clothing seams.
- [x] Preserve ordinary bilinear interpolation for low-contrast gradients and preserve the existing foreground mask / two-pixel registration guard.
- [x] Add sharp-edge regressions for both sides of a source boundary and retain existing smooth-gradient, background-exclusion, and cross-view color-consensus checks.
- [x] Keep geometry, topology, the stable visual-hull default, and mobile grid limits unchanged.
- [ ] Re-export the maintained character and review face, hairline, eye, mouth, plaid, and clothing edge clarity from front, diagonal, side, and rear views.
- [ ] Continue toward a real UV atlas with per-face camera visibility and a validated deformable humanoid template; this release still uses vertex colors and a procedural proxy.

`;
  if (!source.includes('## Implemented — v0.7.9 edge-preserving template color sampling')) {
    const insertion = source.indexOf(heading);
    if (insertion < 0) throw new Error('v0.7.9 could not locate the v0.7.8 ROADMAP section.');
    source = source.slice(0, insertion) + section + source.slice(insertion);
  }
  write(file, source);
}

function updateHandoff() {
  const file = 'HANDOFF.md';
  let source = read(file).replace(/(> \*\*Application baseline:\*\* v)\d+\.\d+\.\d+/, `$1${TARGET}`);
  source = source.replace('- The v0.7.8 Template-guided components selector remains opt-in;',
    '- The v0.7.9 Template-guided components selector remains opt-in;');
  source = source.replace('- The v0.7.8 proxy has no licensed base mesh,',
    '- The v0.7.9 proxy has no licensed base mesh,');
  source = source.replace('- None in v0.7.8.', '- None in v0.7.9.');
  const edgeInvariant = '- For template color sampling, keep foreground-only sub-pixel interpolation. In low-contrast neighborhoods retain bilinear filtering; at a high-contrast 2×2 source neighborhood, compare taps in linear RGB and reject taps outside the dominant bilinear tap\'s color region before averaging. This preserves line-art boundaries instead of blending eyes, mouth, hair edges, or garment outlines into grey fringes. Keep the existing mask exclusion and two-pixel registration guard.';
  if (!source.includes(edgeInvariant)) {
    const colorInvariant = '- For template vertex colors, sample only foreground mask pixels using sub-pixel interpolation. Reject distant mask misses, blend compatible views in linear light around the strongest-facing camera, and reject conflicting colors; keep source sRGB in reconstruction arrays.';
    source = replaceOnce(source, colorInvariant, `${colorInvariant}\n${edgeInvariant}`, 'edge-preserving template color invariant');
  }
  write(file, source);
}

function updatePipeline() {
  const file = 'docs/reconstruction-pipeline.md';
  let source = read(file).replace(/^# Unflatten reconstruction pipeline — v?\d+\.\d+\.\d+$/m,
    `# Unflatten reconstruction pipeline — ${TARGET}`);
  const heading = '## v0.7.8: measured volumetric arm and leg depth';
  const section = `## v0.7.9: edge-preserving source-photo color sampling

The v0.7.8 maintained-character preview still showed softened high-contrast illustration details. `
    + `The template sampler previously used ordinary foreground-only bilinear interpolation for every 2×2 source neighborhood. At an eye line, mouth boundary, hair strand, or clothing outline, this averaged dark line art with adjacent skin/hair/fabric pixels into a low-contrast fringe. v0.7.9 keeps bilinear interpolation in smooth regions, but detects when any meaningful tap differs from the strongest bilinear tap by more than 0.22 in linear RGB. In that case, only taps inside the dominant tap's color region are renormalized and averaged. The anchor is selected by interpolation weight, with a stable tap-order tie break.

This is a local edge-aware color sampler, not a new segmentation or geometry pass. It continues to require valid foreground-mask samples and retains the two-pixel nearest-foreground fallback only for small registration errors. It changes neither vertex positions nor triangle topology, and it does not generate UV coordinates or a texture atlas. Existing low-contrast gradient, sharp-edge, mask-edge, color-consensus, and watertight-template tests remain in the audit. A fresh maintained-character export is required before claiming visible improvement.

`;
  if (!source.includes('## v0.7.9: edge-preserving source-photo color sampling')) {
    source = replaceOnce(source, heading, `${section}${heading}`, 'pipeline v0.7.8 insertion point');
  }
  write(file, source);
}

patchTemplateColorSampling();
patchTemplateTests();
patchReleasePreflightTests();
updateVersionAndCaches();
updateReadme();
updateRoadmap();
updateHandoff();
updatePipeline();
console.log('✓ v0.7.9 edge-preserving template color sampling applied; sharp illustration-edge and smooth-gradient regressions, release-preflight checks, documentation, and cache versions updated.');
