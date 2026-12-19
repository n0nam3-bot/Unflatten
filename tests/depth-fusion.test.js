import assert from 'node:assert/strict';
import { estimateDenseDepthFusion, isDepthCarvingWithinSafetyLimit, isVoxelOccludedByDepth, triangulateDepthMatch } from '../src/core/depth-fusion.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';

const IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const FUNDAMENTAL_X = [[0, 0, 0], [0, 0, 1], [0, -1, 0]];

function makeSyntheticViews() {
  const width = 128;
  const height = 96;
  const random = (() => {
    let state = 0x1234abcd;
    return () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) & 255;
    };
  })();
  const base = new Uint8Array((width + 48) * height);
  for (let index = 0; index < base.length; index += 1) base[index] = random();
  return [0, 1, 2].map((viewIndex) => {
    const mask = new Uint8Array(width * height);
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const pixel = y * width + x;
        const value = base[y * (width + 48) + x + viewIndex * 20];
        pixels[pixel * 4] = value;
        pixels[pixel * 4 + 1] = value;
        pixels[pixel * 4 + 2] = value;
        pixels[pixel * 4 + 3] = 255;
        if (x >= 3 && x < width - 3 && y >= 3 && y < height - 3) mask[pixel] = 1;
      }
    }
    return { index: viewIndex, width, height, mask, pixels, angleDegrees: viewIndex * 90 };
  });
}

function makeSyntheticGeometry() {
  const pose = { rotation: IDENTITY, translationDirection: [-1, 0, 0], focalLengthEstimate: 80 };
  const pair = (fromIndex, toIndex) => ({
    fromIndex,
    toIndex,
    adjacent: true,
    angularGapDegrees: 90,
    reliable: true,
    inlierCount: 60,
    inlierRatio: 0.72,
    medianEpipolarError: 0.35,
    fundamentalMatrix: FUNDAMENTAL_X,
    relativePose: pose
  });
  return {
    pairResults: [pair(0, 1), pair(1, 2)],
    poseGraph: {
      connectedComponentCount: 1,
      connectedViewCount: 3,
      meanRotationErrorDegrees: 0,
      meanTranslationDirectionErrorDegrees: 0,
      cameras: [0, 1, 2].map((viewIndex) => ({
        viewIndex,
        component: 0,
        connected: true,
        rotationWorldToCamera: IDENTITY,
        positionWorld: [viewIndex, 0, 0]
      }))
    }
  };
}


export async function runDepthFusionIntegrationTests() {
  const views = makeSyntheticViews().map((view) => ({
    ...view,
    cleanup: { removedPixelCount: 0, filledHolePixels: 0 }
  }));
  const mesh = await reconstructFromImages([{}, {}, {}], {
    resolution: 32,
    viewAngles: [0, 90, 180],
    preparedViews: views,
    cameraGeometry: makeSyntheticGeometry()
  });
  assert.equal(mesh.depthFusion.active, true,
    'the production reconstructor should apply depth fusion when the complete synthetic evidence passes');
  assert.ok(mesh.depthFusion.carvedVoxelCount > 0,
    'the production volume must carve only free space in front of supported first-visible surfaces');
  assert.equal(mesh.reconstructionMethod, 'directional-visual-hull-with-semi-dense-depth-carving');
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'depth-assisted geometry must remain watertight before export');
  assert.equal(mesh.surfaceDiagnostics.depthFusionActive, true,
    'depth-fusion diagnostics must survive surface extraction');
  return {
    carvedVoxels: mesh.depthFusion.carvedVoxelCount,
    triangles: mesh.faceCount,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}

export async function runDepthFusionTests() {
  const triangulated = triangulateDepthMatch(
    { x: 70, y: 40 }, { x: 50, y: 40 },
    { rotation: IDENTITY, translationDirection: [-1, 0, 0] },
    80, 128, 96
  );
  assert.ok(triangulated, 'a calibrated horizontal stereo pair should triangulate');
  assert.ok(Math.abs(triangulated.point[2] - 4) < 1e-5, 'known synthetic disparity should recover depth four baseline units');
  assert.ok(triangulated.reprojectionError < 1e-5, 'triangulated point should reproject into both source images');
  assert.equal(isDepthCarvingWithinSafetyLimit(100, 55), true,
    'depth carving may remove at most 45% of the original silhouette occupancy');
  assert.equal(isDepthCarvingWithinSafetyLimit(100, 54), false,
    'depth carving must revert when it removes more than 45% of the silhouette occupancy');
  assert.equal(isDepthCarvingWithinSafetyLimit(100, 0), false,
    'an empty depth-carved volume must never be accepted');

  const views = makeSyntheticViews();
  const fusion = await estimateDenseDepthFusion(views, makeSyntheticGeometry(), {
    width: 0.8, height: 1.8, depth: 0.6
  }, {
    minimumPairSamples: 70,
    matchOptions: { sampleStep: 8, lineStep: 1, maximumSamples: 1000, maximumHamming: 7, minimumUniqueness: 2 },
    mapOptions: { densifyRadius: 5 }
  });
  assert.equal(fusion.active, true, `consistent three-view stereo should enable depth fusion (reason: ${fusion.reason}, samples: ${fusion.sampleCount}, views: ${fusion.supportedViewCount})`);
  assert.ok(fusion.supportedViewCount >= 3, 'at least three distinct cameras must contribute depth');
  assert.ok(fusion.sampleCount >= 300, 'depth fusion must have a substantial triangulated sample set');
  assert.ok(fusion.densePixelCount > 1000, 'accepted matches should create locally supported depth pixels');

  const map = fusion.maps.find((item) => item.viewIndex === 0);
  assert.ok(map, 'the first camera should receive a depth map');
  assert.equal(map.rotationModelToCamera[1][1], -1,
    'camera image Y-down must be flipped into the model Y-up coordinate system');
  let validPixel = -1;
  for (let index = 0; index < map.valid.length; index += 1) {
    if (map.valid[index]) { validPixel = index; break; }
  }
  assert.ok(validPixel >= 0, 'a depth map must contain supported pixels');
  const u = validPixel % map.width;
  const v = Math.floor(validPixel / map.width);
  const measuredDepth = map.depth[validPixel];
  const cameraToModel = map.rotationModelToCamera.map((_, row) => map.rotationModelToCamera.map((r) => r[row]));
  const makeModelPoint = (depth) => {
    const cameraPoint = [(u - map.centerX) * depth / map.focalLength, (v - map.centerY) * depth / map.focalLength, depth];
    const delta = cameraToModel.map((row) => row.reduce((sum, value, index) => sum + value * cameraPoint[index], 0));
    return delta.map((value, axis) => value + map.cameraCenterModel[axis]);
  };
  assert.equal(isVoxelOccludedByDepth(makeModelPoint(measuredDepth + map.margin * 0.25), fusion), false,
    'a point near the measured surface should remain inside the object');
  assert.equal(isVoxelOccludedByDepth(makeModelPoint(measuredDepth + map.margin * 3), fusion), true,
    'a point well behind an observed surface should be carved away');

  // Camera image Y is positive downward; model Y is positive upward. A top-of-frame
  // depth sample must therefore project from positive model Y, not its vertical mirror.
  const verticalMap = {
    active: true,
    maps: [{
      width: 100, height: 100, focalLength: 50, centerX: 50, centerY: 50,
      cameraCenterModel: [0, 0, 0],
      rotationModelToCamera: [[1, 0, 0], [0, -1, 0], [0, 0, -1]],
      depth: new Float32Array(10000), valid: new Uint8Array(10000), margin: 0.1
    }]
  };
  const topPixel = 42 * 100 + 50;
  verticalMap.maps[0].valid[topPixel] = 1;
  verticalMap.maps[0].depth[topPixel] = 2;
  assert.equal(isVoxelOccludedByDepth([0, 0.5, -3], verticalMap), true,
    'positive-up model points must project to the corresponding upper image pixels');
  assert.equal(isVoxelOccludedByDepth([0, -0.5, -3], verticalMap), false,
    'the vertical image mapping must not mirror top and bottom depth observations');

  const weak = await estimateDenseDepthFusion(views, {
    pairResults: [], poseGraph: { connectedComponentCount: 3, connectedViewCount: 0, cameras: [] }
  }, { width: 0.8, height: 1.8, depth: 0.6 });
  assert.equal(weak.active, false, 'weak camera connectivity must preserve the silhouette fallback');
  assert.equal(isVoxelOccludedByDepth([0, 0, 0], weak), false, 'inactive depth fusion must never carve the visual hull');

  return {
    triangulatedDepth: triangulated.point[2],
    semiDenseSamples: fusion.sampleCount,
    densePixels: fusion.densePixelCount,
    supportedViews: fusion.supportedViewCount,
    acceptedPairs: fusion.acceptedPairCount,
    occlusionCarving: true,
    weakPoseFallback: true
  };
}
