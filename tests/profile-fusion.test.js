import assert from 'node:assert/strict';
import {
  createCrossViewProfileField,
  createHorizontalProfileDistanceMap,
  smoothCrossViewIntersection
} from '../src/core/profile-fusion.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';

function makeViews() {
  const width = 256;
  const height = 256;
  return [0, 90, 180, 270].map((angleDegrees, index) => {
    const mask = new Uint8Array(width * height);
    const pixels = new Uint8ClampedArray(width * height * 4);
    const start = angleDegrees % 180 === 0 ? 68 : 88;
    const end = angleDegrees % 180 === 0 ? 188 : 168;
    for (let y = 12; y <= 244; y += 1) {
      for (let x = start; x <= end; x += 1) {
        const pixel = y * width + x;
        mask[pixel] = 1;
        const tone = (x * 13 + y * 7 + index * 19) & 255;
        pixels[pixel * 4] = tone;
        pixels[pixel * 4 + 1] = tone;
        pixels[pixel * 4 + 2] = tone;
        pixels[pixel * 4 + 3] = 255;
      }
    }
    const bounds = {
      minX: start, maxX: end, minY: 12, maxY: 244,
      width: end - start + 1, height: 233,
      centerX: 128, centerY: 128, halfWidth: (end - start) * 0.5, halfHeight: 100
    };
    return {
      index, angleDegrees, width, height, mask, pixels, bounds,
      foregroundCount: mask.reduce((sum, value) => sum + value, 0),
      cleanup: { removedPixelCount: 0, filledHolePixels: 0 }
    };
  });
}

function makeFeatures(views) {
  const points = [];
  for (let row = 0; row < 8; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      points.push({
        x: -0.54 + column * 0.15,
        z: -0.34 + row * 0.095,
        y: -0.65 + ((column * 3 + row * 5) % 8) * 0.18,
        index: row * 8 + column
      });
    }
  }
  let state = 0x4d595df4;
  const descriptors = points.map(() => {
    const values = new Uint32Array(4);
    for (let index = 0; index < 4; index += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      values[index] = state >>> 0;
    }
    return values;
  });
  return views.map((view) => points.map((point) => {
    const angle = view.angleDegrees * Math.PI / 180;
    const projectedX = point.x * Math.cos(angle) + point.z * Math.sin(angle);
    return {
      x: view.bounds.centerX + projectedX * view.bounds.halfHeight,
      y: view.bounds.centerY - point.y * view.bounds.halfHeight,
      score: 100,
      descriptor: new Uint32Array(descriptors[point.index])
    };
  }));
}

function preparedViews(views) {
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

export function runProfileFusionTests() {
  const mask = new Uint8Array(12 * 3);
  for (let y = 0; y < 3; y += 1) for (let x = 3; x <= 8; x += 1) mask[y * 12 + x] = 1;
  const distance = createHorizontalProfileDistanceMap(mask, 12, 3);
  assert.ok(distance[1 * 12 + 3] > 0, 'foreground profile pixels must have positive distance');
  assert.ok(distance[1 * 12 + 5] > distance[1 * 12 + 3], 'profile distance must increase toward the run centre');
  assert.ok(distance[1 * 12 + 2] < 0, 'background immediately outside the profile must be negative');
  assert.ok(distance[1 * 12 + 0] < distance[1 * 12 + 2], 'outside distance must grow away from the subject');
  const splitMask = new Uint8Array(12 * 3);
  for (let y = 0; y < 3; y += 1) {
    for (let x = 1; x <= 3; x += 1) splitMask[y * 12 + x] = 1;
    for (let x = 8; x <= 10; x += 1) splitMask[y * 12 + x] = 1;
  }
  const splitDistance = createHorizontalProfileDistanceMap(splitMask, 12, 3);
  assert.ok(splitDistance[12 + 5] < 0 && splitDistance[12 + 6] < 0,
    'separate foreground runs must keep their background channel instead of becoming one filled profile');

  const rounded = smoothCrossViewIntersection(0.01, 0.01, 0.05);
  assert.ok(rounded < 0.01, 'the intersection of two near-edge profiles must round inward');
  assert.equal(smoothCrossViewIntersection(0.02, 0.2, 0.05), 0.02,
    'a point far from the second profile edge must not be shifted');
  assert.equal(smoothCrossViewIntersection(0.03, 0.01, 0.05), smoothCrossViewIntersection(0.01, 0.03, 0.05),
    'profile fusion must be symmetric between front and side views');

  const views = makeViews();
  const field = createCrossViewProfileField(views, { width: 1.2, height: 2, depth: 0.8 }, 64);
  assert.equal(field.active, true, 'four cardinal silhouettes should create a shared rounded cross-section field');
  assert.equal(field.frontBackViewCount, 2);
  assert.equal(field.leftRightViewCount, 2);
  const center = field.evaluate([0, 0, 0]);
  assert.equal(center.inside, true, 'the shared head/body centre must remain inside the unified volume');
  assert.equal(center.exactInside, true);

  // The front view constrains width and the side view constrains depth. Their
  // near-corner voxel is inside both 2D projections, but the rounded common
  // cross-section removes the false rectangular corner instead of leaving two
  // flat slabs meeting at a hard edge.
  const corner = field.evaluate([0.6, 0, 0.4]);
  assert.equal(corner.exactInside, true, 'the corner must be inside each original orthographic silhouette');
  assert.equal(corner.inside, false, 'the rounded cross-section must trim the artificial orthogonal slab corner');
  const shoulder = field.evaluate([0.48, 0, 0.28]);
  assert.equal(shoulder.inside, true, 'the continuous profile must retain the shared interior surface');

  const diagonalOnly = createCrossViewProfileField([views[0], views[2]], { width: 1.2, height: 2, depth: 0.8 }, 64);
  assert.equal(diagonalOnly.active, false, 'missing a profile axis must retain the prior safe hull path');
  return { rowProfiles: true, symmetricRoundedJoin: true, cardinalViews: 4, cornerTrimmed: true };
}

export async function runProfileFusionIntegrationTests() {
  const views = makeViews();
  const features = makeFeatures(views);
  const mesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 32,
    viewAngles: [0, 90, 180, 270],
    preparedViews: preparedViews(views),
    cameraGeometry: { detectedFeatures: features }
  });
  assert.equal(mesh.profileFusion.active, true,
    `the production reconstructor should use rounded cross-view profiles (${mesh.profileFusion.reason || 'no reason'})`);
  assert.ok(mesh.profileFusion.roundedCornerVoxelCount > 0,
    'the profile field must alter voxels instead of only displaying a new status label');
  assert.equal(mesh.profileFusion.frontBackViewCount, 2);
  assert.equal(mesh.profileFusion.leftRightViewCount, 2);
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'rounded profile fusion must not introduce holes or open boundaries');
  assert.equal(mesh.surfaceDiagnostics.profileFusionActive, true);
  return {
    roundedCornerVoxels: mesh.profileFusion.roundedCornerVoxelCount,
    profileViews: mesh.profileFusion.viewCount,
    triangles: mesh.faceCount,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}
