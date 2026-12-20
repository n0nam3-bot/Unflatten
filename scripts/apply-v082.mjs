import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const write = (file, value) => fs.writeFileSync(path.join(ROOT, file), value);
const packageInfo = JSON.parse(read('package.json'));
if (!['0.8.1', '0.8.2'].includes(packageInfo.version)) {
  throw new Error(`v0.8.2 registration/visibility patch expects package 0.8.1 or 0.8.2, received ${packageInfo.version}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v0.8.2 could not uniquely locate ${label}; refusing a partial update.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function patchTemplateFitting() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  const centerlineImport = "import { estimateSilhouetteCenterX } from './turntable-coordinates.js';\n\n";
  if (!source.includes(centerlineImport)) source = centerlineImport + source;

  const oldCenterline = `/** Register each view to a robust mid-body centerline rather than bbox center. */
function estimateViewCenterline(view) {
  const { bounds } = view;
  const rows = [];
  const first = bounds.minY + bounds.height * 0.30;
  const last = bounds.minY + bounds.height * 0.72;
  const step = Math.max(1, Math.floor(bounds.height / 48));
  const bboxCenter = Number.isFinite(bounds.centerX) ? bounds.centerX : (bounds.minX + bounds.maxX) * 0.5;
  for (let y = first; y <= last; y += step) {
    const runs = scanRuns(view, y);
    if (!runs.length) continue;
    const central = runs.find((run) => run.left <= bboxCenter && run.right >= bboxCenter)
      || [...runs].sort((a, b) => Math.abs(a.center - bboxCenter) - Math.abs(b.center - bboxCenter))[0];
    rows.push(central.center);
  }
  return median(rows.length ? rows : [bboxCenter]);
}`;
  const newCenterline = `/**
 * Use the same robust widest-mid-body-run origin as the production turntable
 * coordinate system. A full silhouette bounding-box midpoint can land on a
 * detached hand/hair extension and incorrectly select that run as the camera
 * origin, shifting profile fitting, arm tracks, and photo projection together.
 */
function estimateViewCenterline(view) {
  const center = estimateSilhouetteCenterX(view.mask, view.width, view.height, view.bounds);
  if (Number.isFinite(center)) return center;
  return Number.isFinite(view.bounds?.centerX)
    ? view.bounds.centerX : (view.bounds.minX + view.bounds.maxX) * 0.5;
}`;
  source = replaceOnce(source, oldCenterline, newCenterline, 'template view centerline registration');

  const depthHelpers = String.raw`/**
 * Build an orthographic mesh depth buffer for one genuine source camera. The
 * greatest camera-space depth is the frontmost mesh surface at a pixel. This
 * is used only to choose a safe UV photo for the optional template proxy; it
 * does not alter geometry, infer missing anatomy, or affect the default hull.
 */
function buildTemplateViewDepthBuffer(mesh, view, targetHeight, maximumSize = 256) {
  const width = Math.max(32, Math.min(maximumSize, view.width));
  const height = Math.max(32, Math.min(maximumSize, view.height));
  const scaleX = width / view.width;
  const scaleY = height / view.height;
  const angle = view.angleDegrees * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const sourceScale = view.bounds.height / targetHeight;
  const vertexCount = mesh.positions.length / 3;
  const projectedX = new Float32Array(vertexCount);
  const projectedY = new Float32Array(vertexCount);
  const cameraDepth = new Float32Array(vertexCount);

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const x = mesh.positions[offset];
    const y = mesh.positions[offset + 1];
    const z = mesh.positions[offset + 2];
    const sourceX = view.templateCenterX + (x * cosine + z * sine) * sourceScale;
    const sourceY = view.bounds.minY + (0.5 - y / targetHeight) * view.bounds.height;
    projectedX[vertex] = (sourceX + 0.5) * scaleX;
    projectedY[vertex] = (sourceY + 0.5) * scaleY;
    cameraDepth[vertex] = x * sine + z * cosine;
  }

  const depth = new Float32Array(width * height);
  depth.fill(-Infinity);
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const ia = mesh.indices[index];
    const ib = mesh.indices[index + 1];
    const ic = mesh.indices[index + 2];
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;
    const x0 = projectedX[ia], y0 = projectedY[ia];
    const x1 = projectedX[ib], y1 = projectedY[ib];
    const x2 = projectedX[ic], y2 = projectedY[ic];
    const denominator = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-8) continue;

    const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5));
    const maxX = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
    const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5));
    const maxY = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    if (minX > maxX || minY > maxY) continue;

    const inverseDenominator = 1 / denominator;
    const d0 = cameraDepth[ia], d1 = cameraDepth[ib], d2 = cameraDepth[ic];
    for (let py = minY; py <= maxY; py += 1) {
      const sampleY = py + 0.5;
      const rowOffset = py * width;
      for (let px = minX; px <= maxX; px += 1) {
        const sampleX = px + 0.5;
        const w0 = ((y1 - y2) * (sampleX - x2) + (x2 - x1) * (sampleY - y2)) * inverseDenominator;
        if (w0 < -1e-5) continue;
        const w1 = ((y2 - y0) * (sampleX - x2) + (x0 - x2) * (sampleY - y2)) * inverseDenominator;
        const w2 = 1 - w0 - w1;
        if (w1 < -1e-5 || w2 < -1e-5) continue;
        const sampleDepth = w0 * d0 + w1 * d1 + w2 * d2;
        const pixel = rowOffset + px;
        if (sampleDepth > depth[pixel]) depth[pixel] = sampleDepth;
      }
    }
  }

  return {
    depth, width, height, scaleX, scaleY, cosine, sine,
    tolerance: Math.max(0.012, targetHeight / 96 * 1.5)
  };
}

/** Require a mesh point to agree with the frontmost depth at its projection. */
function isTemplatePointFrontmost(buffer, view, position, targetHeight) {
  const angle = view.angleDegrees * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const sourceScale = view.bounds.height / targetHeight;
  const sourceX = view.templateCenterX + (position[0] * cosine + position[2] * sine) * sourceScale;
  const sourceY = view.bounds.minY + (0.5 - position[1] / targetHeight) * view.bounds.height;
  const px = Math.floor((sourceX + 0.5) * buffer.scaleX);
  const py = Math.floor((sourceY + 0.5) * buffer.scaleY);
  if (px < 0 || py < 0 || px >= buffer.width || py >= buffer.height) return false;

  let nearestDistance = Infinity;
  let frontDepth = -Infinity;
  for (let dy = -1; dy <= 1; dy += 1) {
    const y = py + dy;
    if (y < 0 || y >= buffer.height) continue;
    for (let dx = -1; dx <= 1; dx += 1) {
      const x = px + dx;
      if (x < 0 || x >= buffer.width) continue;
      const value = buffer.depth[y * buffer.width + x];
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
  const pointDepth = position[0] * sine + position[2] * cosine;
  return pointDepth >= frontDepth - buffer.tolerance;
}

`;
  const atlasMarker = '/**\n * Build a mask-guarded, per-triangle UV atlas from genuine source cameras.';
  if (!source.includes('function buildTemplateViewDepthBuffer(')) {
    const at = source.indexOf(atlasMarker);
    if (at < 0) throw new Error('v0.8.2 could not locate the UV-atlas insertion point.');
    source = source.slice(0, at) + depthHelpers + source.slice(at);
  }

  const validationAnchor = `  for (let index = 0; index < mesh.indices.length; index += 1) {
    const vertex = mesh.indices[index];
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= sourceVertexCount) {
      throw new RangeError('UV atlas generation found an out-of-range triangle index.');
    }
  }
`;
  const withDepthBuffers = `${validationAnchor}  // The atlas now checks actual mesh visibility as well as silhouette containment.
  // Each source camera gets one bounded orthographic z-buffer; no source image
  // or mesh data leaves the browser.
  const depthBuffers = views.map((view) => buildTemplateViewDepthBuffer(mesh, view, targetHeight));
`;
  source = replaceOnce(source, validationAnchor, withDepthBuffers, 'UV atlas depth-buffer creation');

  const oldCentroidGuard = `        const centerProjection = project(view, centroid);
        if (!isInsideGuard(nearestMaps[viewIndex], view, centerProjection)) continue;`;
  const newCentroidGuard = `        const centerProjection = project(view, centroid);
        if (!isInsideGuard(nearestMaps[viewIndex], view, centerProjection)
          || !isTemplatePointFrontmost(depthBuffers[viewIndex], view, centroid, targetHeight)) continue;`;
  source = replaceOnce(source, oldCentroidGuard, newCentroidGuard, 'UV atlas centroid visibility guard');

  const oldCornerGuard = `      const projected = points.map((point) => project(view, point));
      if (!projected.every((point) => isInsideGuard(nearestMaps[candidate.viewIndex], view, point))) continue;`;
  const newCornerGuard = `      const projected = points.map((point) => project(view, point));
      if (!projected.every((point, corner) => isInsideGuard(nearestMaps[candidate.viewIndex], view, point)
        && isTemplatePointFrontmost(depthBuffers[candidate.viewIndex], view, points[corner], targetHeight))) continue;`;
  source = replaceOnce(source, oldCornerGuard, newCornerGuard, 'UV atlas corner visibility guard');

  const oldProjectionLabel = 'projection: \'genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard\'';
  const newProjectionLabel = 'projection: \'genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard-and-frontmost-depth-buffer\'';
  source = replaceOnce(source, oldProjectionLabel, newProjectionLabel, 'UV atlas projection diagnostics');

  const oldSideDiagnostics = `  const sideProfileDiagnostics = {
    supportedSections: sideProfileFit.supportedSections,
    contributingViewCount: sideProfileFit.contributingViewCount
  };`;
  const newSideDiagnostics = `  const centerlineDiagnostics = {
    method: 'shared-widest-mid-body-foreground-run',
    views: registered.map((view) => {
      const boundsCenterX = Number.isFinite(view.bounds.centerX)
        ? view.bounds.centerX : (view.bounds.minX + view.bounds.maxX) * 0.5;
      return {
        angleDegrees: view.angleDegrees,
        centerX: view.templateCenterX,
        boundsCenterX,
        offsetFromBoundsCenter: view.templateCenterX - boundsCenterX
      };
    })
  };
  const sideProfileDiagnostics = {
    supportedSections: sideProfileFit.supportedSections,
    contributingViewCount: sideProfileFit.contributingViewCount,
    centerlineDiagnostics
  };`;
  source = replaceOnce(source, oldSideDiagnostics, newSideDiagnostics, 'per-view centerline diagnostics');
  write(file, source);
}

function patchTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  const centerlineAnchor = `  assert.ok(fitted.profiles.every((item) => item.width > 0 && item.depth > 0));`;
  const centerlineTest = `${centerlineAnchor}

  // A tall hair extension shifts the full mask bounding-box midpoint onto a
  // detached narrow arm run. Registration must still select the widest
  // mid-body foreground run (the torso), exactly as the production hull does.
  const offsetSideView = makeView(90, 24, [150, 160, 175]);
  offsetSideView.mask.fill(0);
  const addFixtureRun = (y, left, right) => {
    for (let x = left; x <= right; x += 1) offsetSideView.mask[y * offsetSideView.width + x] = 1;
  };
  for (let y = 14; y <= 45; y += 1) addFixtureRun(y, 80, 119);
  for (let y = 46; y <= 115; y += 1) {
    addFixtureRun(y, 50, 80);
    addFixtureRun(y, 82, 90);
  }
  for (let y = 116; y <= 145; y += 1) addFixtureRun(y, 54, 74);
  offsetSideView.bounds = {
    minX: 50, maxX: 119, minY: 14, maxY: 145,
    width: 70, height: 132, centerX: 84.5, centerY: 79.5,
    halfWidth: 34.5, halfHeight: 65.5
  };
  const offsetFit = fitTemplateProfiles([
    makeView(0, 24, [220, 150, 135]), offsetSideView,
    makeView(180, 24, [205, 145, 130])
  ], { targetHeight: 1.8, profileSamples: 36 });
  const sideRegistration = offsetFit.sideProfileDiagnostics.centerlineDiagnostics;
  const registeredSide = sideRegistration.views.find((view) => view.angleDegrees === 90);
  assert.equal(sideRegistration.method, 'shared-widest-mid-body-foreground-run');
  assert.ok(Math.abs(registeredSide.centerX - 65) < 0.6,
    'side registration must use the torso run instead of the bbox-centred detached arm');
  assert.ok(Math.abs(registeredSide.offsetFromBoundsCenter) > 15,
    'the registered torso origin must remain distinct from an intentionally biased mask bounding-box midpoint');`;
  if (!source.includes('side registration must use the torso run instead of the bbox-centred detached arm')) {
    source = replaceOnce(source, centerlineAnchor, centerlineTest, 'side-profile centerline regression');
  }
  write(file, source);

  const atlasFile = 'tests/template-texture-atlas.test.js';
  let atlasTests = read(atlasFile);
  const oldAtlasCounts = `  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCount, 3,
    'all camera-facing faces should receive source-photo UVs');
  assert.equal(result.textureAtlasDiagnostics.fallbackTriangleCount, 0);`;
  const newAtlasCounts = `  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCount, 2,
    'only camera-facing triangles that are also frontmost may receive source-photo UVs');
  assert.equal(result.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'a triangle that overlaps a nearer surface in the right-camera projection must use the neutral fallback tile');`;
  atlasTests = replaceOnce(atlasTests, oldAtlasCounts, newAtlasCounts,
    'occlusion-aware UV atlas fixture visibility expectations');
  atlasTests = replaceOnce(atlasTests,
    `  assert.equal(result.positions.length / 3, 7,
    'same-camera vertices should be reused while shared vertices duplicate at a front/right UV seam');`,
    `  assert.equal(result.positions.length / 3, 9,
    'visible camera faces and the neutral fallback tile must retain separate UV-seam vertex copies');`,
    'occlusion-aware UV atlas seam vertex count');
  atlasTests = replaceOnce(atlasTests,
    `  assert.ok([...result.textureColors].every((value) => value === 1),
    'photo-textured faces must not multiply the source image by old vertex colors');`,
    `  assert.ok([...result.textureColors].some((value) => value === 1)
    && [...result.textureColors].some((value) => value !== 1),
  'photo-textured faces must use white multipliers while hidden fallback faces retain original sRGB vertex colors');`,
    'occlusion-aware UV atlas texture-color fallback');
  atlasTests = replaceOnce(atlasTests,
    `  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCoverage, 1);`,
    `  assert.ok(Math.abs(result.textureAtlasDiagnostics.texturedTriangleCoverage - 2 / 3) < 1e-6,
    'the atlas coverage must report only the two genuinely frontmost camera-facing triangles');`,
    'occlusion-aware UV atlas coverage');
  const atlasAnchor = `  assert.ok([...unsupported.textureColors].every((value, index) => value === unsupported.colors[index]),
    'fallback faces must retain original sRGB vertex colors');`;
  const visibilityTest = `${atlasAnchor}

  // Two camera-facing layers overlap at exactly the same image coordinates.
  // Foreground-mask containment alone accepts both; the z-buffer must keep
  // the nearer triangle textured and send the hidden triangle to the safe tile.
  const overlappingLayers = {
    positions: new Float32Array([
      -0.035, 0.055, 0.18, 0.000, -0.055, 0.18, 0.035, 0.055, 0.18,
      -0.035, 0.055, -0.18, 0.000, -0.055, -0.18, 0.035, 0.055, -0.18
    ]),
    normals: new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 0, 1, 0, 0, 1, 0, 0, 1
    ]),
    colors: new Float32Array(18).fill(0.5),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5])
  };
  const visibilityResult = buildTemplateTextureAtlas(overlappingLayers, [views[0]], 1.8);
  assert.equal(visibilityResult.textureAtlasDiagnostics.texturedTriangleCount, 1,
    'only the frontmost camera-facing layer may receive photo UVs');
  assert.equal(visibilityResult.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'occluded triangles must use the neutral fallback tile');`;
  if (!atlasTests.includes('occluded triangles must use the neutral fallback tile')) {
    atlasTests = replaceOnce(atlasTests, atlasAnchor, visibilityTest, 'frontmost UV visibility regression');
  }
  write(atlasFile, atlasTests);

  const releaseFile = 'tests/release-preflight.test.js';
  let release = read(releaseFile);
  release = release.replace("['0.8.0', '0.8.1'].includes(packageVersion)", "['0.8.0', '0.8.1', '0.8.2'].includes(packageVersion)");
  release = release.replace("(packageVersion === '0.8.1' && templateFitting.includes('buildTemplateTextureAtlas'))",
    "(['0.8.1', '0.8.2'].includes(packageVersion) && templateFitting.includes('buildTemplateTextureAtlas'))");
  release = release.replace("(packageVersion === '0.8.1' && templateFitting.includes('armDepthCenterSeparation'))",
    "(['0.8.1', '0.8.2'].includes(packageVersion) && templateFitting.includes('armDepthCenterSeparation'))");
  const releaseAnchor = `    assert.ok(templateFitting.includes('buildTemplateTextureAtlas')
      && templateFitting.includes('genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard'),
    'the optional proxy must retain camera-facing per-triangle UV projection and foreground-mask guards');`;
  const releaseChecks = `${releaseAnchor}
    assert.ok(templateFitting.includes('estimateSilhouetteCenterX')
      && templateFitting.includes('shared-widest-mid-body-foreground-run'),
    'template profiles and photo projections must share the production mid-body registration rule');
    assert.ok(templateFitting.includes('buildTemplateViewDepthBuffer')
      && templateFitting.includes('isTemplatePointFrontmost'),
    'template UV assignment must reject occluded mesh layers with a camera depth buffer');
    assert.ok(templateTests.includes('side registration must use the torso run instead of the bbox-centred detached arm'),
    'side-profile registration must cover a bounding-box offset regression');
    `;
  if (!release.includes('shared-widest-mid-body-foreground-run')) {
    release = replaceOnce(release, releaseAnchor, releaseChecks, 'release preflight registration and UV visibility checks');
  }
  const atlasReadAnchor = `    const atlasTests = fs.readFileSync(path.join(temporaryRoot, 'tests/template-texture-atlas.test.js'), 'utf8');`;
  const atlasReadExpanded = `${atlasReadAnchor}
    assert.ok(atlasTests.includes('occluded triangles must use the neutral fallback tile'),
      'the UV atlas must cover hidden-layer rejection');`;
  if (!release.includes('the UV atlas must cover hidden-layer rejection')) {
    release = replaceOnce(release, atlasReadAnchor, atlasReadExpanded, 'UV atlas preflight regression assertion');
  }
  write(releaseFile, release);
}

function patchViewerDiagnostics() {
  const file = 'src/ui/app.js';
  let source = read(file);
  const anchor = `      const atlasCoverage = Math.round((mesh.textureAtlasDiagnostics?.texturedTriangleCoverage || 0) * 100);`;
  const expanded = `${anchor}
      const registration = mesh.templateFit.sideProfileDiagnostics?.centerlineDiagnostics;
      const registrationText = registration?.views?.map((view) =>
        Math.round(view.angleDegrees) + '° x' + view.centerX.toFixed(1) + ' Δ' + view.offsetFromBoundsCenter.toFixed(1)
      ).join(' / ') || 'unavailable';`;
  source = replaceOnce(source, anchor, expanded, 'viewer profile registration summary');
  const messageAnchor = `        + 'color coverage ' + colorCoverage + '% · UV photo atlas ' + atlasCoverage + '% faces · '
        + mesh.vertexCount.toLocaleString() + ' vertices';`;
  const messageExpanded = `        + 'color coverage ' + colorCoverage + '% · UV photo atlas ' + atlasCoverage + '% faces · '
        + 'mid-body centers ' + registrationText + ' · frontmost texture visibility · '
        + mesh.vertexCount.toLocaleString() + ' vertices';`;
  source = replaceOnce(source, messageAnchor, messageExpanded, 'viewer profile registration display');
  write(file, source);
}

function patchDocumentation() {
  const packageFile = 'package.json';
  const info = JSON.parse(read(packageFile));
  info.version = '0.8.2';
  write(packageFile, `${JSON.stringify(info, null, 2)}\n`);

  for (const directory of ['src']) {
    const visit = (relative) => {
      for (const entry of fs.readdirSync(path.join(ROOT, relative), { withFileTypes: true })) {
        const item = path.posix.join(relative, entry.name);
        if (entry.isDirectory()) visit(item);
        else if (entry.isFile() && /\.js$/.test(entry.name)) {
          write(item, read(item).replace(/(\.js\?v=)0\.8\.1/g, '$10.8.2'));
        }
      }
    };
    visit(directory);
  }
  let html = read('index.html')
    .replace(/(href="styles\.css\?v=)0\.8\.1/g, '$10.8.2')
    .replace(/(src="src\/ui\/app\.js\?v=)0\.8\.1/g, '$10.8.2')
    .replace(/(BROWSER PREVIEW · v)0\.8\.1/g, '$10.8.2');
  write('index.html', html);

  let readme = read('README.md')
    .replace('**Current baseline: v0.8.1.**', '**Current baseline: v0.8.2.**');
  const readmeSection = `### v0.8.2 side-view registration and visibility-tested photo projection

The v0.8.1 maintained-character orbit capture exposed profile drift around the face and arm placement. Template views now use the same widest-mid-body-foreground-run centerline estimator as the production turntable coordinate system instead of a centerline seeded from the full foreground bounding box. The fit reports each genuine camera's registered center and its offset from the mask-box midpoint, making framing offsets observable rather than silently folding them into the model.

The optional template UV atlas now rasterizes the generated mesh into a bounded orthographic depth buffer for each genuine source camera. A triangle receives photo UVs only when its centroid and all three corners pass both the existing foreground guard and the frontmost-surface check. Occluded layers use the neutral fallback tile and retain vertex-color fallback data. This is a conservative photo-visibility gate, not photogrammetry or hidden-anatomy inference. The directional visual-hull method remains the default; browser-local processing, mobile grid limits, and the no-API architecture remain unchanged. Maintained-character visual acceptance is still pending.

`;
  if (!readme.includes('### v0.8.2 side-view registration')) {
    readme = replaceOnce(readme, '### v0.8.1', `${readmeSection}### v0.8.1`, 'README v0.8.1 insertion');
  }
  write('README.md', readme);

  let roadmap = read('ROADMAP.md')
    .replace('**Current application baseline:** `v0.8.1`', '**Current application baseline:** `v0.8.2`');
  const roadmapSection = `## Implemented — v0.8.2 shared side registration and frontmost UV projection (synthetic regressions added; maintained-character review pending)

- [x] Replace template-only bbox-seeded centering with the shared widest-mid-body foreground-run centerline used by the production turntable coordinate system.
- [x] Record each genuine camera's registered centerline and offset from its foreground bounding-box midpoint.
- [x] Add a bounded orthographic mesh z-buffer per genuine camera for template UV assignment.
- [x] Require triangle centroid and corners to pass both the foreground-mask guard and frontmost-surface depth check; send occluded faces to the neutral fallback tile.
- [x] Add regressions for a side-view bbox offset selecting a detached arm, and for overlapping camera-facing mesh layers.
- [x] Keep the directional visual hull as the default, and preserve local-only processing, mobile grid limits, and the no-API architecture.
- [ ] Re-export the maintained four-photo character and verify that both side views center the torso consistently, arms remain attached and distinct, and face/hair texture no longer spills across hidden surfaces.

`;
  if (!roadmap.includes('## Implemented — v0.8.2 shared side registration')) {
    roadmap = replaceOnce(roadmap,
      '## Implemented — v0.8.1 side-view limb separation and hand volume (synthetic regression passed; maintained-character review pending)',
      `${roadmapSection}## Implemented — v0.8.1 side-view limb separation and hand volume (synthetic regression passed; maintained-character review pending)`,
      'ROADMAP v0.8.1 insertion');
  }
  write('ROADMAP.md', roadmap);

  let handoff = read('HANDOFF.md')
    .replace('**Application baseline:** v0.8.1', '**Application baseline:** v0.8.2')
    .replace('None in v0.8.1.', 'None in v0.8.2.');
  const oldAtlasInvariant = '- For the opt-in template proxy, keep per-triangle photo UV assignment camera-facing and foreground guarded: the triangle centroid and all three corners must project within a genuine source view or its two-pixel foreground dilation. Duplicate vertices by source-view UV seam only; retain the original surface positions and normals, keep unsupported faces on a white atlas tile with original vertex colors, and do not let spatial clustering rewrite UV seams. This is a photo-projection heuristic, not a geometric occlusion test or anatomy estimator.';
  const newAtlasInvariant = '- For the v0.8.2 opt-in template proxy, keep per-triangle photo UV assignment camera-facing and foreground guarded: the triangle centroid and all three corners must project within a genuine source view or its two-pixel foreground dilation, and each point must pass that camera\'s bounded orthographic mesh z-buffer frontmost-surface check. Use the greatest camera-space depth as frontmost; missing depth coverage fails closed. Duplicate vertices by source-view UV seam only; retain original positions/normals, place unsupported or occluded faces on the neutral atlas tile with original vertex colors, and never let export clustering rewrite UV seams. This is a conservative visibility gate for photo projection, not photogrammetry or an anatomy estimator.';
  handoff = replaceOnce(handoff, oldAtlasInvariant, newAtlasInvariant, 'Handoff UV visibility invariant');
  const oldCenterRule = '- Use one shared physical scale for front width and side depth: express horizontal world coordinates in units of half character height and project pixels with each view\'s half-height scale. Never normalize a front landmark by the front image half-width and a side landmark by the side image half-width before intersecting their rays. Register horizontal origin to the robust median center of the widest foreground run across mid-body rows, not the full bounding-box center, so asymmetric hair and arms do not shift the torso axis.';
  const newCenterRule = `${oldCenterRule}\n- For all optional template profiles, arm/leg contour tracks, asymmetric side-profile measurements, and template UV projections, use the same shared widest-mid-body foreground-run registration implemented by estimateSilhouetteCenterX from turntable-coordinates.js. Do not seed this centerline from the full foreground bounding-box midpoint or select an arbitrary detached arm/hair run. Report each genuine view's registered center and bbox-center offset in template diagnostics.`;
  handoff = replaceOnce(handoff, oldCenterRule, newCenterRule.replace(/\u001b\[[0-9;]*m/g, ''), 'Handoff shared template centerline rule');
  const proxyPattern = /^- The v0\.8\.1 opt-in proxy includes a genuine-view, foreground-guarded UV photo atlas[^\n]*$/m;
  if (proxyPattern.test(handoff)) {
    handoff = handoff.replace(proxyPattern,
      '- The v0.8.2 opt-in proxy includes a genuine-view, foreground-guarded UV photo atlas with per-camera frontmost-surface depth checks, shared mid-body profile registration, and bounded appendage geometry. It remains a procedural proxy without semantic anatomy recognition, a licensed rigged base mesh, skin weights, finger articulation, or hidden-anatomy inference; maintain the stable visual-hull fallback until maintained-character comparison verifies centering, side/rear geometry, and texture visibility.');
  }
  const templateMap = handoff.split(/\r?\n/).find((line) => line.startsWith('- `src/core/template-fitting.js`'));
  if (templateMap) {
    handoff = handoff.replace(templateMap,
      '- `src/core/template-fitting.js` — opt-in height profiles, shared mid-body view registration, connected silhouette/depth contours, compact face core, foreground- and depth-guarded per-triangle UV atlas projection, and smooth-union surface extraction.');
  }
  write('HANDOFF.md', handoff);

  let pipeline = read('docs/reconstruction-pipeline.md')
    .replace(/^# Unflatten reconstruction pipeline — 0\.8\.1$/m, '# Unflatten reconstruction pipeline — 0.8.2');
  const pipelineSection = `## v0.8.2: shared side registration and frontmost-surface UV visibility

The v0.8.1 maintained-character orbit screenshots showed that profile views could shift the face and appendage fit even when the source photos were correctly assigned. The template fitter had its own centerline routine: it seeded from the full foreground bounding-box midpoint and then selected the run nearest that point. When a detached arm or asymmetric hair extension moved the box midpoint, the fitter could use that unrelated run as the side-camera origin. v0.8.2 replaces that routine with the shared widest-mid-body-foreground-run estimator from the production turntable coordinate system. The model diagnostics retain each genuine view's chosen centerline and its offset from the foreground bounding-box midpoint.

The UV atlas previously treated silhouette containment as sufficient evidence that a camera could texture a triangle. A projected point could therefore land on a foreground pixel belonging to a different, nearer body part. v0.8.2 builds a bounded orthographic z-buffer from the template mesh for each genuine source view and selects the greatest camera-space depth as frontmost. A triangle receives photo UVs only when its centroid and all corners pass both the existing two-pixel foreground guard and the depth visibility check. Missing depth coverage fails closed and hidden faces use the neutral fallback tile with original vertex colors. The depth buffer affects template texture assignment only; it does not move geometry, infer hidden surfaces, or change the default visual-hull reconstruction.

Synthetic regressions cover adversarial side framing where a bounding-box midpoint falls on a detached arm, plus overlapping front/back mesh layers that occupy the same source pixels. The maintained four-photo browser export still needs visual review before this change can be considered accepted. All processing remains local, no new API or external inference service is introduced, and mobile grid limits remain unchanged.

`;
  if (!pipeline.includes('## v0.8.2: shared side registration')) {
    pipeline = replaceOnce(pipeline,
      '## v0.8.1: side-view sleeve separation and fuller hand transition',
      `${pipelineSection}## v0.8.1: side-view sleeve separation and fuller hand transition`,
      'pipeline v0.8.1 insertion');
  }
  write('docs/reconstruction-pipeline.md', pipeline);
}

patchTemplateFitting();
patchTests();
patchViewerDiagnostics();
patchDocumentation();
console.log('✓ v0.8.2 shared side registration and frontmost-surface template UV projection applied.');
