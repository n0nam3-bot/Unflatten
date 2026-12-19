import assert from 'node:assert/strict';
import { estimateTurntableDepthFusion, isVoxelInFrontOfTurntableDepth, isVoxelOccludedByTurntableDepth, triangulateLocalDepthSamples, triangulateTurntableFeatureMatch } from '../src/core/turntable-depth.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';
import { estimateSilhouetteCenterX, imagePixelToHeightNormalizedPoint, projectHeightNormalizedPoint } from '../src/core/turntable-coordinates.js';

const WIDTH = 128;
const HEIGHT = 96;
const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function makeViews(angles = [0, 90, 180]) {
  return angles.map((angleDegrees, index) => {
    const mask = new Uint8Array(WIDTH * HEIGHT);
    const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let y = 2; y < HEIGHT - 2; y += 1) {
      for (let x = 2; x < WIDTH - 2; x += 1) {
        const pixel = y * WIDTH + x;
        mask[pixel] = 1;
        const value = (x * 19 + y * 31 + index * 13) & 255;
        pixels[pixel * 4] = value;
        pixels[pixel * 4 + 1] = value;
        pixels[pixel * 4 + 2] = value;
        pixels[pixel * 4 + 3] = 255;
      }
    }
    let minX = WIDTH; let minY = HEIGHT; let maxX = -1; let maxY = -1;
    for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
      if (!mask[y * WIDTH + x]) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return {
      index, angleDegrees, width: WIDTH, height: HEIGHT, mask, pixels,
      bounds: {
        minX, minY, maxX, maxY,
        width: maxX - minX + 1, height: maxY - minY + 1,
        centerX: (minX + maxX) * 0.5, centerY: (minY + maxY) * 0.5,
        halfWidth: (maxX - minX) * 0.5, halfHeight: (maxY - minY) * 0.5
      },
      foregroundCount: mask.reduce((sum, value) => sum + value, 0),
      cleanup: { removedPixelCount: 0, filledHolePixels: 0 }
    };
  });
}

function makeFeatures(views, cameraOffsets = []) {
  const points = [];
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      const index = row * 8 + column;
      points.push({
        x: -0.63 + column * 0.18,
        z: -0.63 + row * 0.18,
        y: -0.63 + ((column * 3 + row * 5) % 8) * 0.18,
        index
      });
    }
  }
  let state = 0x1234abcd;
  const descriptors = points.map(() => {
    const values = new Uint32Array(4);
    for (let index = 0; index < 4; index += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      values[index] = state >>> 0;
    }
    return values;
  });
  return views.map((view) => {
    const angle = (view.angleDegrees + (cameraOffsets[view.index] || 0)) * Math.PI / 180;
    const bounds = view.bounds;
    return points.map((point) => {
      const projectedX = point.x * Math.cos(angle) + point.z * Math.sin(angle);
      return {
        x: bounds.centerX + projectedX * bounds.halfHeight,
        y: bounds.centerY - point.y * bounds.halfHeight,
        score: 100,
        descriptor: new Uint32Array(descriptors[point.index])
      };
    });
  });
}

function makeLocalPatchFeatures(views) {
  const points = [];
  for (let row = 0; row < 3; row += 1) for (let column = 0; column < 3; column += 1) {
    const x = (column - 1) * 0.12;
    const z = (row - 1) * 0.12;
    const y = -0.18 + column * 0.09 + row * 0.05;
    points.push({ x, y, z });
  }
  const descriptors = points.map((_, index) => new Uint32Array([
    Math.imul(index + 11, 0x9e3779b1) >>> 0,
    Math.imul(index + 23, 0x85ebca6b) >>> 0,
    Math.imul(index + 37, 0xc2b2ae35) >>> 0,
    Math.imul(index + 53, 0x27d4eb2f) >>> 0
  ]));
  return views.map((view) => {
    const angle = view.angleDegrees * Math.PI / 180;
    return points.map((point, index) => {
      const projectedX = point.x * Math.cos(angle) + point.z * Math.sin(angle);
      return {
        x: view.bounds.centerX + projectedX * view.bounds.halfHeight,
        y: view.bounds.centerY - point.y * view.bounds.halfHeight,
        score: 100,
        descriptor: new Uint32Array(descriptors[index])
      };
    });
  });
}

function makePreparedViews(views) {
  return views.map((view) => ({
    width: view.width,
    height: view.height,
    mask: new Uint8Array(view.mask),
    pixels: new Uint8ClampedArray(view.pixels),
    foregroundCount: view.foregroundCount,
    bounds: view.bounds,
    cleanup: view.cleanup
  }));
}

function makePairwiseOnlyFixture() {
  const views = makeViews([0, 90, 180, 270]);
  // Uniform foreground appearance deliberately yields one stable image region;
  // each camera pair gets its own disjoint feature set, so no landmark can be
  // assembled into a 3-view track.
  for (const view of views) {
    for (let pixel = 0; pixel < WIDTH * HEIGHT; pixel += 1) {
      const offset = pixel * 4;
      view.pixels[offset] = 112;
      view.pixels[offset + 1] = 112;
      view.pixels[offset + 2] = 112;
      view.pixels[offset + 3] = 255;
    }
  }
  const features = views.map(() => []);
  const pairSpecs = [[0, 1], [1, 2], [2, 3], [0, 3]];
  for (let pairIndex = 0; pairIndex < pairSpecs.length; pairIndex += 1) {
    const [firstIndex, secondIndex] = pairSpecs[pairIndex];
    for (let row = 0; row < 3; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        const pointIndex = row * 3 + column;
        const point = {
          x: [-0.16, -0.02, 0.12][column] + pairIndex * 0.003,
          y: [-0.10, 0, 0.10][row],
          z: [-0.14, 0.02, 0.15][(column + row) % 3]
        };
        const pairCode = [0x00000000, 0xffffffff, 0xaaaaaaaa, 0x55555555][pairIndex];
        const descriptor = new Uint32Array([
          (pairCode ^ (1 << pointIndex)) >>> 0,
          (pairCode ^ (1 << ((pointIndex + 9) % 32))) >>> 0,
          pairCode >>> 0,
          pairCode >>> 0
        ]);
        for (const viewIndex of [firstIndex, secondIndex]) {
          const view = views[viewIndex];
          const angle = view.angleDegrees * Math.PI / 180;
          const projectedX = point.x * Math.cos(angle) + point.z * Math.sin(angle);
          features[viewIndex].push({
            x: view.bounds.centerX + projectedX * view.bounds.halfHeight,
            y: view.bounds.centerY - point.y * view.bounds.halfHeight,
            score: 100,
            descriptor: new Uint32Array(descriptor)
          });
        }
      }
    }
  }
  return { views, features };
}

export async function runTurntableDepthTests() {
  const frontScaleView = { width: 128, height: 96, angleDegrees: 0,
    bounds: { centerX: 64, centerY: 48, halfWidth: 18, halfHeight: 40 } };
  const sideScaleView = { width: 128, height: 96, angleDegrees: 90,
    bounds: { centerX: 64, centerY: 48, halfWidth: 9, halfHeight: 40 } };
  const sharedPoint = [0.20, 0.10, 0.15];
  const frontProjection = projectHeightNormalizedPoint(sharedPoint, frontScaleView);
  const sideProjection = projectHeightNormalizedPoint(sharedPoint, sideScaleView);
  assert.equal(frontProjection.x, 72,
    'front-view horizontal projection must use the shared half-height scale, not the front silhouette half-width');
  assert.equal(sideProjection.x, 70,
    'side-view horizontal projection must use the same physical pixel scale as the front view');
  assert.equal(imagePixelToHeightNormalizedPoint({ x: 72, y: 44 }, frontScaleView).projected, 0.2,
    'front image landmarks must be expressed in shared height-normalized coordinates');
  assert.equal(imagePixelToHeightNormalizedPoint({ x: 70, y: 44 }, sideScaleView).projected, 0.15,
    'side image landmarks must retain their actual depth-to-height proportions');

  const asymmetricMask = new Uint8Array(80 * 100);
  const fillMaskRect = (left, top, right, bottom) => {
    for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) asymmetricMask[y * 80 + x] = 1;
  };
  fillMaskRect(30, 30, 49, 82); // torso / skirt body axis
  fillMaskRect(8, 42, 20, 75);  // an outlying arm
  fillMaskRect(10, 5, 28, 29);  // long hair on one side
  const bodyCenterX = estimateSilhouetteCenterX(asymmetricMask, 80, 100);
  assert.ok(Math.abs(bodyCenterX - 39.5) <= 1,
    'turntable registration must use the central body run instead of the shifted full-silhouette bounding-box center');

  const views = makeViews();
  const features = makeFeatures(views);
  const first = views[0];
  const second = views[1];
  const known = { x: 0.28, y: -0.22, z: 0.24 };
  const makeFeature = (view, point) => {
    const angle = view.angleDegrees * Math.PI / 180;
    const projectedX = point.x * Math.cos(angle) + point.z * Math.sin(angle);
    return {
      x: view.bounds.centerX + projectedX * view.bounds.halfHeight,
      y: view.bounds.centerY - point.y * view.bounds.halfHeight
    };
  };
  const triangulated = triangulateTurntableFeatureMatch(
    makeFeature(first, known), makeFeature(second, known), first, second
  );
  assert.ok(triangulated, 'two non-opposed cardinal views should recover a turntable point');
  assert.ok(Math.abs(triangulated.point[0] - known.x) < 1e-6);
  assert.ok(Math.abs(triangulated.point[1] - known.y) < 1e-6);
  assert.ok(Math.abs(triangulated.point[2] - known.z) < 1e-6);

  const localPatchSamples = [
    { x: 20, y: 20, depth: 0.10, confidence: 1 },
    { x: 52, y: 20, depth: 0.12, confidence: 1 },
    { x: 52, y: 52, depth: 0.16, confidence: 1 },
    { x: 20, y: 52, depth: 0.14, confidence: 1 }
  ];
  const localTriangles = triangulateLocalDepthSamples(localPatchSamples, { maximumEdge: 48, maximumDepthSpread: 0.10 });
  assert.equal(localTriangles.length, 2, 'four mutually supported samples should form two local surface triangles');
  const duplicatePointSamples = [
    { x: 20, y: 20, depth: 0.10, confidence: 1 },
    { x: 20, y: 20, depth: 0.10, confidence: 1 },
    { x: 52, y: 20, depth: 0.12, confidence: 1 },
    { x: 52, y: 52, depth: 0.16, confidence: 1 },
    { x: 20, y: 52, depth: 0.14, confidence: 1 }
  ];
  const duplicatePointTriangles = triangulateLocalDepthSamples(duplicatePointSamples, { maximumEdge: 48, maximumDepthSpread: 0.10 });
  assert.equal(duplicatePointTriangles.length, 2, 'duplicate image coordinates should be removed without shifting returned source indices');
  assert.ok(duplicatePointTriangles.flat().every((index) => index !== 1), 'triangles must reference the retained original samples, not the removed duplicate');
  const rejectedLongPatch = triangulateLocalDepthSamples([
    { x: 0, y: 0, depth: 0.1 }, { x: 180, y: 0, depth: 0.1 }, { x: 90, y: 160, depth: 0.1 }
  ], { maximumEdge: 48 });
  assert.equal(rejectedLongPatch.length, 0, 'widely separated landmarks must not be bridged by an invented large surface patch');

  const fusion = await estimateTurntableDepthFusion(views, { width: 0.8, height: 1.8, depth: 0.6 }, {
    featuresByView: features,
    minimumPairMatches: 20,
    minimumTotalSamples: 50,
    matchOptions: { verticalTolerance: 0.04, maxHamming: 128, ratio: 0.995, minimumUniqueness: 0 },
    mapOptions: { densifyRadius: 8, maximumLocalDepthSpread: 0.24 }
  });
  assert.equal(fusion.active, true, `consistent cardinal landmarks should enable turntable depth fusion (${fusion.reason})`);
  assert.equal(fusion.mode, 'orthographic-turntable');
  assert.ok(fusion.acceptedPairCount >= 2, 'two adjacent pairs should contribute measured depth');
  assert.ok(fusion.supportedViewCount >= 3, 'at least three genuine views should receive depth maps');
  assert.ok(fusion.sampleCount >= 50, 'the point cloud should contain multiple verified correspondences');
  assert.ok(fusion.densePixelCount > 300, 'supported landmarks should create bounded local depth support');

  // Sparse but spatially distributed evidence models the maintained character
  // screenshot: fewer than a dozen usable matches per genuine cardinal pair.
  // Pair-local interpolation must not bridge distant, unsupported regions.
  const sparseIndices = [0, 10, 20, 30, 40, 50, 63];
  const sparseViews = makeViews([0, 90, 180, 270]);
  const sparseAllFeatures = makeFeatures(sparseViews);
  const sparseFeatures = sparseAllFeatures.map((items) => sparseIndices.map((index) => items[index]));
  const sparseFusion = await estimateTurntableDepthFusion(
    sparseViews, { width: 0.8, height: 1.8, depth: 0.6 }, { featuresByView: sparseFeatures }
  );
  assert.equal(sparseFusion.active, true,
    `sparse distributed real-view landmarks should activate bounded depth patches (${sparseFusion.reason})`);
  assert.equal(sparseFusion.acceptedPairCount, 4, 'all four cardinal pairs with seven matches should be accepted');
  assert.ok(sparseFusion.supportedViewCount >= 3, 'sparse fusion must still support at least three genuine views');
  assert.ok(sparseFusion.densePixelCount >= 300, 'single triangulated landmarks should create only bounded local depth support');
  const localPatchViews = makeViews([0, 90, 180, 270]);
  const localPatchFusion = await estimateTurntableDepthFusion(
    localPatchViews, { width: 0.8, height: 1.8, depth: 0.6 }, { featuresByView: makeLocalPatchFeatures(localPatchViews) }
  );
  assert.equal(localPatchFusion.active, true,
    `small coherent landmark groups should produce supported depth patches (${localPatchFusion.reason})`);
  assert.equal(localPatchFusion.supportMode, 'pair-local-delaunay-depth-surface');
  assert.ok(localPatchFusion.triangulatedTriangleCount > 0, 'pair-local matches should form interpolated surface triangles');
  assert.ok(localPatchFusion.triangulatedPixelCount > 0, 'triangles should fill bounded image pixels between observed landmarks');

  const tooSparseFeatures = sparseAllFeatures.map((items) => sparseIndices.slice(0, 4).map((index) => items[index]));
  const tooSparseFusion = await estimateTurntableDepthFusion(
    sparseViews, { width: 0.8, height: 1.8, depth: 0.6 }, { featuresByView: tooSparseFeatures }
  );
  assert.equal(tooSparseFusion.active, false, 'fewer than five same-height landmarks must still fall back safely');

  const map = fusion.maps.find((item) => item.angleDegrees === 0);
  assert.ok(map, 'Front view should have a measured depth map');
  let validPixel = -1;
  for (let index = 0; index < map.valid.length; index += 1) {
    if (map.valid[index]) { validPixel = index; break; }
  }
  assert.ok(validPixel >= 0);
  const pixelX = validPixel % map.width;
  const pixelY = Math.floor(validPixel / map.width);
  const normalizedX = (pixelX - map.bounds.centerX) / map.bounds.halfHeight;
  const normalizedY = (map.bounds.centerY - pixelY) / map.bounds.halfHeight;
  const surfaceDepth = map.depth[validPixel];
  const dimensions = fusion.dimensions;
  const toWorld = (depth) => [normalizedX, normalizedY, depth]
    .map((value) => value * dimensions.height * 0.5);
  const surfacePoint = toWorld(surfaceDepth);
  const interiorPoint = toWorld(surfaceDepth - map.margin * 3);
  const freeSpacePoint = toWorld(surfaceDepth + map.margin * 3);
  const makeSupportMap = (point, observedDepthOffset, viewIndex) => {
    const supportMap = {
      ...map,
      viewIndex,
      angleDegrees: 90,
      depth: new Float32Array(map.depth.length),
      valid: new Uint8Array(map.valid.length)
    };
    const projected = projectHeightNormalizedPoint(
      point.map((value) => value / (dimensions.height * 0.5)), supportMap
    );
    const x = Math.round(projected.x);
    const y = Math.round(projected.y);
    const index = y * supportMap.width + x;
    supportMap.valid[index] = 1;
    supportMap.depth[index] = projected.depth + observedDepthOffset * supportMap.margin;
    return supportMap;
  };
  const freeSpaceSupport = makeSupportMap(freeSpacePoint, -3, 99);
  const interiorSupport = makeSupportMap(interiorPoint, 3, 100);
  const freeSpaceFusion = { ...fusion, maps: [map, freeSpaceSupport] };
  const interiorFusion = { ...fusion, maps: [map, interiorSupport] };
  assert.equal(isVoxelInFrontOfTurntableDepth(surfacePoint, freeSpaceFusion), false,
    'a point at the measured visible surface must remain in the mesh');
  assert.equal(isVoxelOccludedByTurntableDepth(freeSpacePoint, freeSpaceFusion),
    isVoxelInFrontOfTurntableDepth(freeSpacePoint, freeSpaceFusion),
    'the deprecated predicate name must retain the corrected free-space semantics');
  assert.equal(isVoxelInFrontOfTurntableDepth(freeSpacePoint, { ...fusion, maps: [map] }), false,
    'one sparse camera map cannot remove a candidate voxel');
  assert.equal(isVoxelInFrontOfTurntableDepth(freeSpacePoint, freeSpaceFusion), true,
    'two independent maps agreeing that a voxel is in front of their visible surfaces identify free space');
  assert.equal(isVoxelInFrontOfTurntableDepth(interiorPoint, interiorFusion), false,
    'voxels behind first-visible samples are solid interior/unknown and must not be carved away');

  // Verify the same toward-camera depth convention for all four cardinal
  // azimuths. Side views previously used the opposite near/far sign.
  const fourViews = makeViews([0, 90, 180, 270]);
  const fourFeatures = makeFeatures(fourViews);
  const fourFusion = await estimateTurntableDepthFusion(
    fourViews, { width: 0.8, height: 1.8, depth: 0.6 }, {
      featuresByView: fourFeatures,
      minimumPairMatches: 20,
      minimumTotalSamples: 50,
      matchOptions: { verticalTolerance: 0.04, maxHamming: 128, ratio: 0.995, minimumUniqueness: 0 },
      mapOptions: { densifyRadius: 8, maximumLocalDepthSpread: 0.24 }
    }
  );
  assert.equal(fourFusion.active, true, 'all four real cardinal views should support the same orthographic depth convention');
  assert.deepEqual(fourFusion.maps.map((item) => item.angleDegrees).sort((a, b) => a - b), [0, 90, 180, 270]);
  for (const cardinalMap of fourFusion.maps) {
    assert.equal(cardinalMap.nearIsMaximum, true, `${cardinalMap.angleDegrees}° depth must increase toward its camera`);
    const sampleIndex = cardinalMap.valid.findIndex(Boolean);
    assert.ok(sampleIndex >= 0, `${cardinalMap.angleDegrees}° must contain a supported depth sample`);
    const px = sampleIndex % cardinalMap.width;
    const py = Math.floor(sampleIndex / cardinalMap.width);
    const projected = (px - cardinalMap.bounds.centerX) / cardinalMap.bounds.halfHeight;
    const vertical = (cardinalMap.bounds.centerY - py) / cardinalMap.bounds.halfHeight;
    const surfaceDepth = cardinalMap.depth[sampleIndex];
    const angle = cardinalMap.angleDegrees * Math.PI / 180;
    const makePoint = (depth) => [
      projected * Math.cos(angle) - depth * Math.sin(angle),
      vertical,
      projected * Math.sin(angle) + depth * Math.cos(angle)
    ].map((value) => value * fourFusion.dimensions.height * 0.5);
    const surfaceModelPoint = makePoint(surfaceDepth);
    const interiorModelPoint = makePoint(surfaceDepth - cardinalMap.margin * 3);
    const freeSpaceModelPoint = makePoint(surfaceDepth + cardinalMap.margin * 3);
    const makeCorroboratingMap = (point, observedDepthOffset) => {
      const corroboratingMap = {
        ...cardinalMap,
        viewIndex: cardinalMap.viewIndex + (observedDepthOffset < 0 ? 100 : 200),
        angleDegrees: (cardinalMap.angleDegrees + 90) % 360,
        depth: new Float32Array(cardinalMap.depth.length),
        valid: new Uint8Array(cardinalMap.valid.length)
      };
      const projected = projectHeightNormalizedPoint(
        point.map((value) => value / (fourFusion.dimensions.height * 0.5)), corroboratingMap
      );
      const x = Math.round(projected.x);
      const y = Math.round(projected.y);
      const index = y * corroboratingMap.width + x;
      corroboratingMap.valid[index] = 1;
      corroboratingMap.depth[index] = projected.depth + corroboratingMap.margin * observedDepthOffset;
      return corroboratingMap;
    };
    const freeSpaceFusion = {
      ...fourFusion,
      maps: [cardinalMap, makeCorroboratingMap(freeSpaceModelPoint, -3)]
    };
    const interiorFusion = {
      ...fourFusion,
      maps: [cardinalMap, makeCorroboratingMap(interiorModelPoint, 3)]
    };
    assert.equal(isVoxelInFrontOfTurntableDepth(surfaceModelPoint, freeSpaceFusion), false,
      `${cardinalMap.angleDegrees}° observed surface must remain`);
    assert.equal(isVoxelInFrontOfTurntableDepth(freeSpaceModelPoint, { ...fourFusion, maps: [cardinalMap] }), false,
      `${cardinalMap.angleDegrees}° one-map free-space evidence must not punch a hole`);
    assert.equal(isVoxelInFrontOfTurntableDepth(freeSpaceModelPoint, freeSpaceFusion), true,
      `${cardinalMap.angleDegrees}° two-camera agreement that a voxel is in front of the surface must carve it`);
    assert.equal(isVoxelInFrontOfTurntableDepth(interiorModelPoint, interiorFusion), false,
      `${cardinalMap.angleDegrees}° voxels behind the observed surface must remain solid interior`);
  }

  const pairwiseFixture = makePairwiseOnlyFixture();
  const pairwiseFusion = await estimateTurntableDepthFusion(
    pairwiseFixture.views,
    { width: 0.8, height: 1.8, depth: 0.6 },
    {
      featuresByView: pairwiseFixture.features,
      minimumPairMatches: 6,
      minimumTotalSamples: 24,
      matchOptions: {
        verticalTolerance: 0.04,
        maxHamming: 32,
        ratio: 0.995,
        minimumUniqueness: 0,
        maximumAppearanceDistance: 0.2
      }
    }
  );
  assert.equal(pairwiseFusion.active, true,
    `independent 2-view local patches should be accepted without inventing 3-view tracks (${pairwiseFusion.reason})`);
  assert.equal(pairwiseFusion.sharedTrackCount, 0,
    'pair-local depth must never be mislabeled as a globally confirmed 3-view track');
  assert.equal(pairwiseFusion.acceptedPairCount, 4,
    'all four adjacent camera pairs should contribute their own local surface patches');
  assert.ok(pairwiseFusion.pairwiseLocalTrackCount >= 24,
    'the guarded pairwise path should use enough independent pair-local correspondences');
  assert.ok(pairwiseFusion.triangulatedTriangleCount >= 8,
    'pair-local correspondences must form bounded surface triangles, not isolated points');
  assert.equal(pairwiseFusion.partRegionDiagnostics.pairwiseOnlyDepthSampleCount,
    pairwiseFusion.pairwiseLocalTrackCount * 2,
    'each pair-local match should provide one observation in each of its two source views');

  const pairwiseMesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 32,
    viewAngles: [0, 90, 180, 270],
    preparedViews: makePreparedViews(pairwiseFixture.views),
    cameraGeometry: { detectedFeatures: pairwiseFixture.features }
  });
  assert.equal(pairwiseMesh.depthFusion.active, true,
    `the production carver should apply guarded pair-local geometry (${pairwiseMesh.depthFusion.reason})`);
  assert.ok(pairwiseMesh.depthFusion.carvedVoxelCount > 0,
    'the 2-view local maps must change the exported 3D occupancy volume');
  assert.equal(pairwiseMesh.surfaceDiagnostics.watertight, true,
    'pair-local depth must preserve a closed exportable mesh');

  const fallback = await estimateTurntableDepthFusion(views.slice(0, 2), { width: 0.8, height: 1.8, depth: 0.6 }, {
    featuresByView: features.slice(0, 2)
  });
  assert.equal(fallback.active, false, 'two views cannot activate multi-view turntable depth');
  assert.equal(isVoxelInFrontOfTurntableDepth([0, 0, 0], fallback), false,
    'inactive fusion must never carve the original hull');

  return {
    triangulatedPoint: triangulated.point,
    pairMatches: fusion.acceptedPairCount,
    depthSamples: fusion.sampleCount,
    densePixels: fusion.densePixelCount,
    supportedViews: fusion.supportedViewCount,
    sparsePairCount: sparseFusion.acceptedPairCount,
    sparseDepthSamples: sparseFusion.sampleCount,
    sparseDensePixels: sparseFusion.densePixelCount,
    sparseSupportedViews: sparseFusion.supportedViewCount,
    localSurfaceTriangles: localPatchFusion.triangulatedTriangleCount,
    localSurfacePixels: localPatchFusion.triangulatedPixelCount,
    pairwiseOnlyLocalTracks: pairwiseFusion.pairwiseLocalTrackCount,
    pairwiseOnlyTriangles: pairwiseFusion.triangulatedTriangleCount,
    pairwiseCarvedVoxels: pairwiseMesh.depthFusion.carvedVoxelCount,
    depthCarving: true,
    weakViewFallback: true
  };
}

export async function runSparseTurntableDepthIntegrationTests() {
  const views = makeViews([0, 90, 180, 270]);
  const sparseFeatures = makeLocalPatchFeatures(views);
  const mesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 64,
    viewAngles: [0, 90, 180, 270],
    preparedViews: makePreparedViews(views),
    cameraGeometry: { detectedFeatures: sparseFeatures }
  });
  assert.equal(mesh.depthFusion.active, true,
    `the production reconstructor should accept nine consistent local landmarks per cardinal pair (${mesh.depthFusion.reason})`);
  assert.ok(mesh.depthFusion.acceptedPairCount >= 2);
  assert.ok(mesh.depthFusion.supportedViewCount >= 3);
  assert.ok(mesh.depthFusion.carvedVoxelCount > 0,
    'sparse measured depth must alter the shared volume rather than only change a status label');
  assert.ok(mesh.depthFusion.triangulatedTriangleCount > 0,
    'the production mesh must use pair-local interpolated depth surfaces');
  assert.ok(mesh.depthFusion.triangulatedPixelCount > 0,
    'the production maps must include supported surface pixels between measured landmarks');
  assert.equal(mesh.surfaceDiagnostics.watertight, true);
  assert.ok(mesh.surfaceDiagnostics.depthRefinement,
    'the production isosurface extractor must run the observed-depth refinement stage');
  assert.ok(mesh.surfaceDiagnostics.depthRefinement.visibilityBufferViewCount >= 3,
    'surface refinement must use frontmost mesh visibility checks for genuine depth-map cameras');
  return {
    pairCount: mesh.depthFusion.acceptedPairCount,
    landmarks: mesh.depthFusion.sampleCount,
    supportedViews: mesh.depthFusion.supportedViewCount,
    carvedVoxels: mesh.depthFusion.carvedVoxelCount,
    localSurfaceTriangles: mesh.depthFusion.triangulatedTriangleCount,
    localSurfacePixels: mesh.depthFusion.triangulatedPixelCount,
    triangles: mesh.faceCount,
    watertight: mesh.surfaceDiagnostics.watertight,
    refinedVertices: mesh.surfaceDiagnostics.depthRefinement.movedVertexCount,
    visibleDepthObservations: mesh.surfaceDiagnostics.depthRefinement.visibleMapObservationCount,
    rejectedOutOfTrustObservations: mesh.surfaceDiagnostics.depthRefinement.outOfTrustRegionCount
  };
}

export async function runTurntableCameraCalibrationIntegrationTests() {
  const angles = [0, 45, 90, 180, 270];
  const offsets = [0, 3.5, -2.8, 4.2, -1.5];
  const views = makeViews(angles);
  const features = makeFeatures(views, offsets);
  const mesh = await reconstructFromImages([{}, {}, {}, {}, {}], {
    resolution: 32,
    viewAngles: angles,
    preparedViews: makePreparedViews(views),
    cameraGeometry: { detectedFeatures: features }
  });
  const calibration = mesh.depthFusion.cameraAngleCalibration;
  assert.equal(calibration?.applied, true,
    `the production reconstructor should accept identifiable camera yaw corrections (${calibration?.reason || 'missing diagnostics'})`);
  assert.ok(calibration.rmsAfterPixels < calibration.rmsBeforePixels * 0.20,
    'global camera adjustment must improve shared-track reprojection before depth carving');
  assert.ok(mesh.depthFusion.carvedVoxelCount > 0,
    'calibrated camera angles must feed the actual reconstruction volume');
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'camera-calibrated depth must preserve a watertight export surface');
  return {
    applied: calibration.applied,
    tracks: calibration.trackCount,
    rmsBeforePixels: calibration.rmsBeforePixels,
    rmsAfterPixels: calibration.rmsAfterPixels,
    carvedVoxels: mesh.depthFusion.carvedVoxelCount,
    triangles: mesh.faceCount,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}

export async function runTurntableDepthIntegrationTests() {
  const views = makeViews();
  const features = makeFeatures(views);
  const preparedViews = makePreparedViews(views);
  const mesh = await reconstructFromImages([{}, {}, {}], {
    resolution: 32,
    viewAngles: [0, 90, 180],
    preparedViews,
    cameraGeometry: { detectedFeatures: features }
  });
  assert.equal(mesh.depthFusion.active, true,
    `the production reconstructor should fuse supported turntable depth (${mesh.depthFusion.reason})`);
  assert.ok(mesh.depthFusion.carvedVoxelCount > 0,
    'the production volume should remove voxels behind measured turntable surfaces');
  assert.equal(mesh.reconstructionMethod, 'directional-visual-hull-with-orthographic-turntable-depth');
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'depth-assisted geometry must remain watertight before export');
  assert.equal(mesh.surfaceDiagnostics.depthFusionActive, true,
    'depth-fusion diagnostics must survive surface extraction');
  return {
    carvedVoxels: mesh.depthFusion.carvedVoxelCount,
    localSurfaceTriangles: mesh.depthFusion.triangulatedTriangleCount,
    localSurfacePixels: mesh.depthFusion.triangulatedPixelCount,
    triangles: mesh.faceCount,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}
