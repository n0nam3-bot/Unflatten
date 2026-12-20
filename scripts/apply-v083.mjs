import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const write = (file, value) => fs.writeFileSync(path.join(ROOT, file), value);
const VERSION = '0.8.3';
const info = JSON.parse(read('package.json'));
if (!['0.8.2', VERSION].includes(info.version)) {
  throw new Error(`v${VERSION} atlas visibility patch expects package 0.8.2 or ${VERSION}, received ${info.version}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}; refusing a partial update.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function replaceBetween(source, startMarker, endMarker, replacement, label) {
  if (source.includes(replacement)) return source;
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (start < 0 || end < 0) throw new Error(`v${VERSION} could not locate ${label}.`);
  return source.slice(0, start) + replacement + source.slice(end);
}

function patchTemplateFitting() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  const start = 'function buildTemplateViewDepthBuffer(';
  const end = '/**\n * Build a mask-guarded, per-triangle UV atlas from genuine source cameras.';
  const helpers = `/**
 * Rasterize each genuine portrait/landscape camera without distorting its
 * aspect ratio. The longest dimension is bounded, so portrait views retain
 * balanced horizontal/vertical pixel footprints at mobile-safe memory cost.
 */
function buildTemplateViewDepthBuffer(mesh, view, targetHeight, maximumSize = 512) {
  const sourceLongest = Math.max(view.width, view.height);
  const uniformScale = Math.min(1, maximumSize / sourceLongest);
  const width = Math.max(1, Math.round(view.width * uniformScale));
  const height = Math.max(1, Math.round(view.height * uniformScale));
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
    // A source pixel is approximately targetHeight / foregroundHeight world
    // units. Keep a sub-two-pixel interpolation allowance, not the old 1.5-voxel
    // tolerance that could accept a different depth layer.
    tolerancePerSourcePixel: Math.max(0.006, targetHeight / Math.max(1, view.bounds.height) * 0.72),
    maximumSourceDistance: 2.1
  };
}

/**
 * Compare a projected surface point against the nearest rasterized depth using
 * source-image pixel distances. Missing coverage and both front/behind depth
 * mismatches fail closed; being merely in front of a sparse buffer is not proof
 * that this triangle owns the photograph pixel.
 */
function templatePointVisibilityStatus(buffer, view, position, targetHeight) {
  const angle = view.angleDegrees * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const sourceScale = view.bounds.height / targetHeight;
  const sourceX = view.templateCenterX + (position[0] * cosine + position[2] * sine) * sourceScale;
  const sourceY = view.bounds.minY + (0.5 - position[1] / targetHeight) * view.bounds.height;
  const queryX = (sourceX + 0.5) * buffer.scaleX - 0.5;
  const queryY = (sourceY + 0.5) * buffer.scaleY - 0.5;
  if (!Number.isFinite(queryX) || !Number.isFinite(queryY)
    || queryX < -0.5 || queryY < -0.5
    || queryX >= buffer.width - 0.5 || queryY >= buffer.height - 0.5) return 'outside-buffer';

  const baseX = Math.floor(queryX);
  const baseY = Math.floor(queryY);
  let nearestDistance = Infinity;
  let frontDepth = -Infinity;
  for (let dy = -2; dy <= 2; dy += 1) {
    const y = baseY + dy;
    if (y < 0 || y >= buffer.height) continue;
    for (let dx = -2; dx <= 2; dx += 1) {
      const x = baseX + dx;
      if (x < 0 || x >= buffer.width) continue;
      const value = buffer.depth[y * buffer.width + x];
      if (!Number.isFinite(value)) continue;
      // Buffer pixels can have slightly different scale factors after integer
      // rounding. Measure proximity in the original source-photo pixel space.
      const distance = Math.hypot((x - queryX) / buffer.scaleX, (y - queryY) / buffer.scaleY);
      if (distance < nearestDistance - 1e-6) {
        nearestDistance = distance;
        frontDepth = value;
      } else if (Math.abs(distance - nearestDistance) <= 1e-6) {
        frontDepth = Math.max(frontDepth, value);
      }
    }
  }
  if (!Number.isFinite(frontDepth) || nearestDistance > buffer.maximumSourceDistance) return 'no-depth';

  const pointDepth = position[0] * sine + position[2] * cosine;
  const tolerance = buffer.tolerancePerSourcePixel * (0.8 + nearestDistance * 0.65);
  return Math.abs(pointDepth - frontDepth) <= tolerance ? 'visible' : 'depth-mismatch';
}

function isTemplatePointFrontmost(buffer, view, position, targetHeight) {
  return templatePointVisibilityStatus(buffer, view, position, targetHeight) === 'visible';
}

`;
  source = replaceBetween(source, start, end, helpers, 'camera-space depth rasterizer and frontmost point check');

  const oldBufferCreation = `  const depthBuffers = views.map((view) => buildTemplateViewDepthBuffer(mesh, view, targetHeight));`;
  const newBufferCreation = `  const requestedDepthBufferSize = clamp(Math.floor(Number(options.depthBufferSize) || 512), 64, 768);
  const depthBuffers = views.map((view) => buildTemplateViewDepthBuffer(mesh, view, targetHeight, requestedDepthBufferSize));`;
  source = replaceOnce(source, oldBufferCreation, newBufferCreation, 'aspect-preserving per-camera depth-buffer creation');

  const oldCandidateBlock = `    const candidates = [];
    if (normalLength > 1e-12) {
      for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
        const view = views[viewIndex];
        const angle = view.angleDegrees * Math.PI / 180;
        const direction = [Math.sin(angle), 0, Math.cos(angle)];
        const facing = faceNormal[0] * direction[0] + faceNormal[2] * direction[2];
        if (facing <= 0.035) continue;
        const centerProjection = project(view, centroid);
        if (!isInsideGuard(nearestMaps[viewIndex], view, centerProjection)
          || !isTemplatePointFrontmost(depthBuffers[viewIndex], view, centroid, targetHeight)) continue;
        candidates.push({ viewIndex, score: facing ** 4 });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.viewIndex - b.viewIndex);

    let selectedView = -1;
    let selectedProjections = null;
    for (const candidate of candidates) {
      const view = views[candidate.viewIndex];
      const projected = points.map((point) => project(view, point));
      if (!projected.every((point, corner) => isInsideGuard(nearestMaps[candidate.viewIndex], view, point)
        && isTemplatePointFrontmost(depthBuffers[candidate.viewIndex], view, points[corner], targetHeight))) continue;
      selectedView = candidate.viewIndex;
      selectedProjections = projected;
      break;
    }`;
  const newCandidateBlock = `    const midpoint = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
    const visibilitySamples = [
      points[0], points[1], points[2],
      midpoint(points[0], points[1]), midpoint(points[1], points[2]),
      midpoint(points[2], points[0]), centroid
    ];
    const candidates = [];
    if (normalLength > 1e-12) {
      for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
        const view = views[viewIndex];
        const angle = view.angleDegrees * Math.PI / 180;
        const direction = [Math.sin(angle), 0, Math.cos(angle)];
        const facing = faceNormal[0] * direction[0] + faceNormal[2] * direction[2];
        if (facing <= 0.035) continue;
        candidates.push({ viewIndex, score: facing ** 4 });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.viewIndex - b.viewIndex);

    let selectedView = -1;
    let selectedProjections = null;
    for (const candidate of candidates) {
      const view = views[candidate.viewIndex];
      const sampleProjections = visibilitySamples.map((point) => project(view, point));
      let rejected = false;
      for (let sampleIndex = 0; sampleIndex < sampleProjections.length; sampleIndex += 1) {
        const projectedSample = sampleProjections[sampleIndex];
        if (!isInsideGuard(nearestMaps[candidate.viewIndex], view, projectedSample)) {
          maskRejectedSampleCount += 1;
          rejected = true;
          break;
        }
        const visibility = templatePointVisibilityStatus(
          depthBuffers[candidate.viewIndex], view, visibilitySamples[sampleIndex], targetHeight
        );
        if (visibility !== 'visible') {
          if (visibility === 'no-depth' || visibility === 'outside-buffer') depthMissingSampleCount += 1;
          else depthRejectedSampleCount += 1;
          rejected = true;
          break;
        }
      }
      if (rejected) continue;
      selectedView = candidate.viewIndex;
      selectedProjections = points.map((point) => project(view, point));
      break;
    }`;
  source = replaceOnce(source, oldCandidateBlock, newCandidateBlock, 'seven-point triangle visibility checks');

  const countersAnchor = `  let texturedTriangleCount = 0;
  const triangleCount = mesh.indices.length / 3;`;
  source = replaceOnce(source, countersAnchor,
    `  let texturedTriangleCount = 0;
  let depthRejectedSampleCount = 0;
  let depthMissingSampleCount = 0;
  let maskRejectedSampleCount = 0;
  const triangleCount = mesh.indices.length / 3;`, 'atlas visibility diagnostic counters');

  const atlasDiagnosticAnchor = `      maskGuardPixels: maximumMaskGuard,
      projection: 'genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard-and-frontmost-depth-buffer'`;
  source = replaceOnce(source, atlasDiagnosticAnchor,
    `      maskGuardPixels: maximumMaskGuard,
      depthBufferSizes: depthBuffers.map((buffer, index) => ({
        width: buffer.width, height: buffer.height,
        sourceWidth: views[index].width, sourceHeight: views[index].height
      })),
      depthRejectedSampleCount,
      depthMissingSampleCount,
      maskRejectedSampleCount,
      visibilitySamplesPerTriangle: 7,
      projection: 'aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check'`,
    'UV atlas visibility diagnostics');

  const atlasCall = `  const textureProjection = buildTemplateTextureAtlas({ positions, normals, colors, indices }, views, targetHeight);`;
  source = replaceOnce(source, atlasCall,
    `  const textureProjection = buildTemplateTextureAtlas({ positions, normals, colors, indices }, views, targetHeight, {
    depthBufferSize: resolution >= 112 ? 640 : 512
  });`, 'resolution-aware texture atlas depth buffer');

  write(file, source);
}

function patchViewer() {
  const file = 'src/ui/app.js';
  let source = read(file);
  if (source.includes("+ 'UV visibility rejects '")) return;
  const atlasCoverageLine = `      const atlasCoverage = Math.round((mesh.textureAtlasDiagnostics?.texturedTriangleCoverage || 0) * 100);`;
  const registrationBlock = `${atlasCoverageLine}
      const registration = mesh.templateFit.sideProfileDiagnostics?.centerlineDiagnostics;
      const registrationText = registration?.views?.map((view) =>
        Math.round(view.angleDegrees) + '° x' + view.centerX.toFixed(1) + ' Δ' + view.offsetFromBoundsCenter.toFixed(1)
      ).join(' / ') || 'unavailable';`;
  if (!source.includes(registrationBlock)) {
    source = replaceOnce(source, atlasCoverageLine, registrationBlock, 'viewer template registration diagnostics');
  }
  const baseSummary = `        + 'color coverage ' + colorCoverage + '% · UV photo atlas ' + atlasCoverage + '% faces · '
        + mesh.vertexCount.toLocaleString() + ' vertices';`;
  const registeredSummary = `        + 'color coverage ' + colorCoverage + '% · UV photo atlas ' + atlasCoverage + '% faces · '
        + 'mid-body centers ' + registrationText + ' · frontmost texture visibility · '
        + mesh.vertexCount.toLocaleString() + ' vertices';`;
  const newSummary = `        + 'color coverage ' + colorCoverage + '% · UV photo atlas ' + atlasCoverage + '% faces · '
        + 'mid-body centers ' + registrationText + ' · UV visibility rejects '
        + (mesh.textureAtlasDiagnostics?.depthRejectedSampleCount || 0) + ' depth / '
        + (mesh.textureAtlasDiagnostics?.depthMissingSampleCount || 0) + ' missing / '
        + (mesh.textureAtlasDiagnostics?.maskRejectedSampleCount || 0) + ' mask · '
        + mesh.vertexCount.toLocaleString() + ' vertices';`;
  if (!source.includes(newSummary)) {
    if (source.includes(registeredSummary)) {
      source = replaceOnce(source, registeredSummary, newSummary, 'UV visibility rejection diagnostics in viewer');
    } else {
      source = replaceOnce(source, baseSummary, newSummary, 'UV visibility rejection diagnostics in viewer');
    }
  }
  write(file, source);
}

function patchAtlasTests() {
  const file = 'tests/template-texture-atlas.test.js';
  let source = read(file);
  const anchor = `  assert.equal(visibilityResult.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'occluded triangles must use the neutral fallback tile');

`;
  const tests = `${anchor}  // A narrow foreground occluder crosses the top edge midpoint while the
  // target triangle's three corners and centroid remain unobstructed.
  const edgeOcclusionMesh = {
    positions: new Float32Array([
      -0.14, 0.50, 0.04, 0.00, 0.00, 0.04, 0.14, 0.50, 0.04,
      -0.07, 0.40, 0.16, 0.07, 0.40, 0.16, 0.00, 0.60, 0.16
    ]),
    normals: new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 0, 1, 0, 0, 1, 0, 0, 1
    ]),
    colors: new Float32Array(18).fill(0.45),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5])
  };
  const edgeOcclusion = buildTemplateTextureAtlas(edgeOcclusionMesh, [views[0]], 1.8);
  assert.ok(edgeOcclusion.textureAtlasDiagnostics.fallbackTriangleCount >= 1,
    'a face with an occluded edge midpoint must fall back even when all corners and centroid are visible');
  const firstTriangleIndex = edgeOcclusion.indices[0];
  const firstTriangleUv = edgeOcclusion.uvs.slice(firstTriangleIndex * 2, firstTriangleIndex * 2 + 2);
  assert.ok(Math.abs(firstTriangleUv[0] - 0.75) < 1e-6 && Math.abs(firstTriangleUv[1] - 0.5) < 1e-6,
    'the target face must use the neutral fallback tile after its edge midpoint is occluded');
  assert.ok(edgeOcclusion.textureAtlasDiagnostics.depthRejectedSampleCount >= 1,
    'edge-interior occlusion must be counted in the visibility diagnostics');

  // Portrait sources must not be squashed into a square depth map. Force a
  // smaller cap here so the aspect ratio rule is tested deterministically.
  const portraitWidth = 96, portraitHeight = 360;
  const portraitMask = new Uint8Array(portraitWidth * portraitHeight);
  const portraitPixels = new Uint8ClampedArray(portraitWidth * portraitHeight * 4);
  for (let y = 10; y <= 350; y += 1) for (let x = 28; x <= 68; x += 1) {
    const pixel = y * portraitWidth + x;
    portraitMask[pixel] = 1;
    portraitPixels.set([170, 180, 190, 255], pixel * 4);
  }
  const portraitView = {
    width: portraitWidth, height: portraitHeight, mask: portraitMask, pixels: portraitPixels,
    angleDegrees: 0, templateCenterX: 48,
    bounds: { minX: 28, maxX: 68, minY: 10, maxY: 350, width: 41, height: 341,
      centerX: 48, centerY: 180, halfHeight: 170 }
  };
  const portraitMesh = {
    positions: new Float32Array([-0.008, 0.05, 0.04, 0.00, -0.05, 0.04, 0.008, 0.05, 0.04]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    colors: new Float32Array(9).fill(0.5), indices: new Uint32Array([0, 1, 2])
  };
  const portraitAtlas = buildTemplateTextureAtlas(portraitMesh, [portraitView], 1.8, { depthBufferSize: 64 });
  const portraitBuffer = portraitAtlas.textureAtlasDiagnostics.depthBufferSizes[0];
  assert.ok(Math.abs(portraitBuffer.width / portraitBuffer.height
    - portraitWidth / portraitHeight) < 0.025,
  'camera depth buffers must preserve tall portrait aspect ratios instead of stretching them to squares');
  assert.ok(portraitBuffer.height <= 64 && portraitBuffer.width <= 64);

`;
  if (!source.includes('const edgeOcclusionMesh =')) {
    source = replaceOnce(source, anchor, tests, 'edge-midpoint occlusion and portrait aspect-ratio regressions');
  }
  const returnAnchor = `    compactGlbBytes: blob.size
  };`;
  if (!source.includes('edgeOcclusionFallbackTriangles:')) {
    source = replaceOnce(source, returnAnchor, `    compactGlbBytes: blob.size,
    edgeOcclusionFallbackTriangles: edgeOcclusion.textureAtlasDiagnostics.fallbackTriangleCount,
    portraitDepthBuffer: portraitBuffer.width + 'x' + portraitBuffer.height
  };`, 'updated UV atlas test diagnostics');
  }
  write(file, source);
}

function patchReleaseChecks() {
  const file = 'tests/release-preflight.test.js';
  let source = read(file);
  const anchor = `    assert.ok(templateFitting.includes("const thumbShapes = ['left', 'right']"),
      'release preparation must preserve fused thumb volume construction');`;
  const checks = `${anchor}
    assert.ok(templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check'),
      'release preparation must preserve aspect-correct, seven-sample, bidirectional UV visibility');
    assert.ok(templateFitting.includes('tolerancePerSourcePixel') && templateFitting.includes('maximumSourceDistance'),
      'UV visibility must use source-pixel-aware depth tolerances and bounded sample lookup');
`;
  if (!source.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')) {
    source = replaceOnce(source, anchor, checks, 'v0.8.3 UV visibility release-preflight assertions');
  }
  const oldAtlasAssertion = `    assert.ok(templateFitting.includes('buildTemplateTextureAtlas')
      && templateFitting.includes('genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard'),
    'the optional proxy must retain camera-facing per-triangle UV projection and foreground-mask guards');`;
  const newAtlasAssertion = `    assert.ok(templateFitting.includes('buildTemplateTextureAtlas')
      && (templateFitting.includes('genuine-camera-facing-per-triangle-uv-with-two-pixel-foreground-guard')
        || templateFitting.includes('aspect-preserving-camera-depth-buffer-seven-point-foreground-and-bidirectional-frontmost-check')),
    'the optional proxy must retain camera-facing, foreground- and depth-guarded per-triangle UV projection');`;
  if (!source.includes(newAtlasAssertion)) {
    source = replaceOnce(source, oldAtlasAssertion, newAtlasAssertion, 'version-aware UV atlas release assertion');
  }
  write(file, source);
}

function updateDocs() {
  const packageFile = 'package.json';
  const pkg = JSON.parse(read(packageFile));
  pkg.version = VERSION;
  write(packageFile, `${JSON.stringify(pkg, null, 2)}\n`);

  const htmlFile = 'index.html';
  let html = read(htmlFile)
    .replace(/(href="styles\.css\?v=)0\.8\.2/g, `$1${VERSION}`)
    .replace(/(src="src\/ui\/app\.js\?v=)0\.8\.2/g, `$1${VERSION}`)
    .replace(/(BROWSER PREVIEW · v)0\.8\.2/g, `$1${VERSION}`);
  write(htmlFile, html);

  let readme = read('README.md');
  readme = readme.replace(/(\*\*Current baseline: v)0\.8\.2/, `$1${VERSION}`);
  const readmeMarker = '### v0.8.2 side-view registration and visibility-tested photo projection';
  const readmeSection = `### v0.8.3 portrait-correct depth and local UV occlusion guards

The v0.8.2 orbit screenshots showed that portrait references were being rasterized into independently capped square depth buffers. This stretched the vertical sampling scale relative to horizontal, making a nearby depth pixel represent very different source-image distances in the two axes. The atlas also tested only triangle corners and centroid, so a narrow overlapping surface could cross an edge without being detected. v0.8.3 preserves each source camera's aspect ratio in a bounded depth buffer, measures sample proximity back in source pixels, rejects both behind-surface and unsupported front-of-buffer mismatches, and verifies triangle corners, edge midpoints, and centroid before assigning a photograph. Occluded or uncertain faces retain their vertex-color fallback. This is a texture-registration safety improvement, not new geometry or semantic anatomy. The maintained model must still be reviewed for its face, hair, sleeves, hands, and garment transitions.

`;
  if (!readme.includes('### v0.8.3 portrait-correct depth')) {
    readme = replaceOnce(readme, readmeMarker, `${readmeSection}${readmeMarker}`, 'README v0.8.2 insertion marker');
  }
  write('README.md', readme);

  let roadmap = read('ROADMAP.md');
  roadmap = roadmap.replace(/(\*\*Current application baseline:\*\* `v)0\.8\.2(`)/, `$1${VERSION}$2`);
  const roadmapMarker = '## Implemented — v0.8.2 shared side registration and frontmost UV projection';
  const roadmapSection = `## Implemented — v0.8.3 portrait-aware depth visibility and triangle-edge protection (synthetic regressions passed; maintained-character review pending)

- [x] Preserve camera aspect ratio when building bounded orthographic depth buffers; use a uniform scale and source-pixel-aware lookup distances.
- [x] Replace the one-sided depth test with a bounded agreement test that rejects both behind-surface samples and unsupported points that do not match the rasterized surface.
- [x] Validate triangle corners, all three edge midpoints, and centroid before assigning one source camera to a whole UV triangle.
- [x] Keep uncertain/occluded faces on the neutral atlas tile with original vertex-color fallback; expose mask, depth-mismatch, and missing-depth rejection counts.
- [x] Add regressions for an edge-midpoint occluder and portrait-camera depth-buffer aspect ratio.
- [x] Keep mesh geometry, mobile volume limits, the default visual-hull path, offline processing, and zero-API architecture unchanged.
- [ ] Re-export the maintained four-photo character and inspect face/hair seams, both profiles, sleeve joins, skirt hem, and rear texture before accepting the release visually.

`;
  if (!roadmap.includes('## Implemented — v0.8.3 portrait-aware depth visibility')) {
    roadmap = replaceOnce(roadmap, roadmapMarker, `${roadmapSection}${roadmapMarker}`, 'ROADMAP v0.8.2 insertion marker');
  }
  write('ROADMAP.md', roadmap);

  let handoff = read('HANDOFF.md');
  handoff = handoff.replace(/(\*\*Application baseline:\*\* v)0\.8\.2/, `$1${VERSION}`);
  const visibilityInvariant = '- For the v0.8.3 template UV atlas, rasterize each genuine camera with one uniform aspect-preserving scale and a bounded longest dimension. Resolve depth lookup in original source-pixel coordinates; the depth agreement must be bidirectional and fail closed when no nearby surface sample exists. Before mapping a full triangle, check its three corners, three edge midpoints, and centroid against both the foreground mask and the camera frontmost depth. Keep uncertain/occluded faces on the neutral atlas tile with original vertex colors. This guards texture projection only; it does not correct the procedural head/arm/skirt geometry or infer unseen anatomy.';
  if (!handoff.includes(visibilityInvariant)) {
    const anchor = '- For the v0.8.2 opt-in template proxy, keep per-triangle photo UV assignment camera-facing and foreground guarded:';
    const at = handoff.indexOf(anchor);
    if (at < 0) throw new Error('Could not locate v0.8.2 UV atlas Handoff invariant.');
    const lineEnd = handoff.indexOf('\n', at);
    handoff = handoff.slice(0, lineEnd + 1) + visibilityInvariant + '\n' + handoff.slice(lineEnd + 1);
  }
  const currentProxyPattern = /^- The v0\.8\.2 opt-in proxy includes [^\n]*$/m;
  if (currentProxyPattern.test(handoff)) {
    handoff = handoff.replace(currentProxyPattern,
      '- The v0.8.3 opt-in proxy includes a genuine-view, foreground- and depth-guarded UV photo atlas with aspect-preserving camera buffers and seven-point triangle visibility checks. It remains a procedural proxy without semantic anatomy recognition, a licensed rigged base mesh, skin weights, finger articulation, or hidden-anatomy inference; maintain the stable visual-hull fallback until maintained-character comparison verifies centering, side/rear geometry, and texture visibility.');
  }
  roadmap = roadmap.replace(/^## Implemented — v0\.8\.3 guarded pair-local depth\b/m,
    '## Implemented — v0.8.2 guarded pair-local depth');
  write('HANDOFF.md', handoff);

  let pipeline = read('docs/reconstruction-pipeline.md');
  pipeline = pipeline.replace(/^# Unflatten reconstruction pipeline — 0\.8\.2$/m, `# Unflatten reconstruction pipeline — ${VERSION}`);
  const pipelineMarker = '## v0.8.2: shared side registration and frontmost-surface UV visibility';
  const pipelineSection = `## v0.8.3: portrait-correct depth sampling and triangle-edge visibility

The maintained v0.8.2 orbit showed that the atlas's camera-space depth buffer capped width and height independently at 256 pixels. Portrait references therefore used a distorted sampling grid: one depth pixel represented a different source-image distance horizontally and vertically. v0.8.3 uses a uniform scale bounded by the longest image dimension, then computes depth-neighbour distances in the original source-photo coordinate system. The frontmost check now requires a bounded two-sided depth agreement; missing raster coverage and depth mismatches fail closed.

A single visibility sample at triangle centroid/corners can miss a narrow overlap across an edge. The atlas now checks seven barycentric positions: all three corners, all three edge midpoints, and the centroid. A camera is assigned only when every sample passes both the source foreground guard and the per-camera depth test. Otherwise the triangle remains on the neutral atlas tile and retains its original vertex-color fallback. Diagnostics report buffer sizes and mask/depth rejection counts. No geometry is changed by this release; real-photo inspection remains necessary because the template still has no semantic face/hair/garment separation or rig.

`;
  if (!pipeline.includes('## v0.8.3: portrait-correct depth sampling')) {
    pipeline = replaceOnce(pipeline, pipelineMarker, `${pipelineSection}${pipelineMarker}`, 'pipeline v0.8.2 insertion marker');
  }
  write('docs/reconstruction-pipeline.md', pipeline);
}

patchTemplateFitting();
patchViewer();
patchAtlasTests();
patchReleaseChecks();
updateDocs();
console.log('✓ v0.8.3 portrait-preserving depth buffers and seven-point UV visibility guards applied.');
