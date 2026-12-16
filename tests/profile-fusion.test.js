import assert from 'node:assert/strict';
import {
  createCrossViewProfileField,
  createHorizontalProfileDistanceMap,
  isHeadProfileWithinSafetyLimit,
  smoothCrossViewIntersection
} from '../src/core/profile-fusion.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';

const WIDTH = 256;
const HEIGHT = 256;
const CENTER = 128;
const MIN_Y = 12;
const MAX_Y = 244;
const HALF_HEIGHT = (MAX_Y - MIN_Y) * 0.5;

function intervalsForRow(angleDegrees, y) {
  const front = angleDegrees % 180 === 0;
  if (y < 65) return front ? [[103, 153]] : [[106, 150]]; // head / face
  if (y < 90) return front ? [[112, 144]] : [[115, 141]]; // neck
  if (y < 170) return front ? [[80, 176]] : [[93, 163]]; // torso
  if (y < 205) return front ? [[68, 188]] : [[78, 178]]; // skirt
  // Two front-view leg runs deliberately leave a center gap. They must not be
  // mistaken for one central body section; the exact silhouette hull handles them.
  return front ? [[98, 118], [138, 158]] : [[118, 138]];
}

function makeViews(angles = [0, 90, 180, 270]) {
  return angles.map((angleDegrees, index) => {
    const mask = new Uint8Array(WIDTH * HEIGHT);
    const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
    for (let y = MIN_Y; y <= MAX_Y; y += 1) {
      for (const [start, end] of intervalsForRow(angleDegrees, y)) {
        for (let x = start; x <= end; x += 1) {
          const pixel = y * WIDTH + x;
          mask[pixel] = 1;
          const tone = (x * 13 + y * 7 + index * 19) & 255;
          pixels[pixel * 4] = tone;
          pixels[pixel * 4 + 1] = tone;
          pixels[pixel * 4 + 2] = tone;
          pixels[pixel * 4 + 3] = 255;
        }
      }
    }
    let minX = WIDTH; let minY = HEIGHT; let maxX = -1; let maxY = -1;
    for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
      if (!mask[y * WIDTH + x]) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const bounds = {
      minX, minY, maxX, maxY,
      width: maxX - minX + 1, height: maxY - minY + 1,
      centerX: CENTER, centerY: (MIN_Y + MAX_Y) * 0.5,
      halfWidth: (maxX - minX) * 0.5,
      halfHeight: HALF_HEIGHT
    };
    return {
      index, angleDegrees, width: WIDTH, height: HEIGHT, mask, pixels, bounds,
      foregroundCount: mask.reduce((sum, value) => sum + value, 0),
      cleanup: { removedPixelCount: 0, filledHolePixels: 0 }
    };
  });
}

function makeProductionScaleViews() {
  const width = 512;
  const height = 512;
  const minY = 36;
  const maxY = 476;
  return [0, 90, 180, 270].map((angleDegrees, index) => {
    const mask = new Uint8Array(width * height);
    const front = angleDegrees % 180 === 0;
    for (let y = minY; y <= maxY; y += 1) {
      let start; let end;
      if (y < 160) {
        start = front ? 201 : 216;
        end = front ? 311 : 296;
      } else if (y < 340) {
        start = front ? 156 : 190;
        end = front ? 356 : 322;
      } else if (y < 390) {
        start = front ? 146 : 176;
        end = front ? 366 : 336;
      } else if (front) {
        for (const [left, right] of [[204, 238], [274, 308]]) {
          for (let x = left; x <= right; x += 1) mask[y * width + x] = 1;
        }
        continue;
      } else {
        start = 236;
        end = 276;
      }
      for (let x = start; x <= end; x += 1) mask[y * width + x] = 1;
    }
    const bounds = {
      minX: 146, maxX: 366, minY, maxY,
      width: 221, height: maxY - minY + 1,
      centerX: 256, centerY: (minY + maxY) * 0.5,
      halfWidth: 110, halfHeight: (maxY - minY) * 0.5
    };
    return { index, angleDegrees, width, height, mask, bounds };
  });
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
  assert.ok(smoothCrossViewIntersection(0.01, 0.01, 0.05) < 0.01,
    'the legacy smooth-min helper remains deterministic for its isolated tests');

  const views = makeViews();
  const dimensions = { width: 1.04, height: 2, depth: 0.76 };
  const field = createCrossViewProfileField(views, dimensions, 64);
  assert.equal(field.active, true, 'four cardinal silhouettes should create a shared cross-section field');
  assert.equal(field.frontBackViewCount, 2);
  assert.equal(field.leftRightViewCount, 2);
  assert.equal(field.mode, 'head-only-superellipse-cross-sections');
  assert.ok(field.headMinimumModelY >= 0.40, 'head-only profile shaping must stay above the neck/torso band');

  const faceY = 0.70;
  const frontRadius = (153 - 103) * 0.5 / HALF_HEIGHT;
  const sideRadius = (150 - 106) * 0.5 / HALF_HEIGHT;
  const center = field.evaluate([0, faceY, 0]);
  assert.equal(center.exactInside, true, 'the head centre must lie inside every raw silhouette');
  assert.equal(center.inside, true, 'the shared head cross-section must remain one filled volume');
  const frontFaceBoundary = field.evaluate([frontRadius * 0.98, faceY, 0]);
  const sideFaceBoundary = field.evaluate([0, faceY, sideRadius * 0.98]);
  assert.equal(frontFaceBoundary.inside, true,
    'the front-view facial width must define the X boundary of the same head surface');
  assert.equal(sideFaceBoundary.inside, true,
    'the side-view facial contour must define the Z boundary of that same head surface');
  const falseSlabCorner = field.evaluate([frontRadius * 0.82, faceY, sideRadius * 0.82]);
  assert.equal(falseSlabCorner.exactInside, true,
    'the old orthogonal extrusion would retain this front/side corner');
  assert.equal(falseSlabCorner.trimmed, true,
    'the unified elliptical face cross-section must remove the artificial slab corner');

  const torso = field.evaluate([0, 0.05, 0]);
  assert.equal(torso.profileApplied, false, 'the torso must remain on the original silhouette/depth hull');
  const shoulder = field.evaluate([0.10, 0.30, 0.10]);
  assert.equal(shoulder.profileApplied, false, 'the shoulder and arm region must not receive global cross-section shaping');
  const legsY = -0.84;
  const legCenter = field.evaluate([0, legsY, 0]);
  assert.equal(legCenter.profileApplied, false,
    'two separated front-view leg runs must not be fused into a single central ellipse');

  const missingAxis = createCrossViewProfileField([views[0], views[2]], dimensions, 64);
  assert.equal(missingAxis.active, false, 'missing a depth axis must retain the exact silhouette fallback');

  // Match the production 512px matte / 128³ desktop volume scale. Unlike the
  // v0.5.4 pixel-scale smooth-min, the actual cross-section must not disappear
  // when mask pixels are much smaller than a 3D voxel.
  const productionViews = makeProductionScaleViews();
  const productionField = createCrossViewProfileField(
    productionViews, { width: 0.64, height: 1.8, depth: 0.38 }, 128
  );
  assert.equal(productionField.active, true,
    'production-size foreground masks must produce a head-only cross-section field');
  const productionFaceY = (256 - 130) / 220;
  const productionCorner = productionField.evaluate([0.20, productionFaceY, 0.145]);
  assert.equal(productionCorner.exactInside, true,
    'the production-scale front/side corner must lie inside the raw orthographic masks');
  assert.equal(productionCorner.trimmed, true,
    'the production-scale head superellipse must reshape the face volume instead of rounding zero voxels');
  assert.equal(productionField.evaluate([0, 0.10, 0]).profileApplied, false,
    'production torso rows must not be shaped by the head-only operation');
  return {
    cardinalViews: 4,
    faceCrossSection: true,
    frontBoundary: true,
    sideBoundary: true,
    falseSlabCornerTrimmed: true,
    separatedLegRunsPreserved: true
  };
}

export async function runProfileFusionIntegrationTests() {
  const views = makeViews();
  const mesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 40,
    viewAngles: [0, 90, 180, 270],
    preparedViews: preparedViews(views),
    cameraGeometry: { detectedFeatures: views.map(() => []) }
  });
  assert.equal(mesh.profileFusion.active, true,
    `the production reconstructor should use elliptical cross-sections (${mesh.profileFusion.reason || 'no reason'})`);
  assert.ok(mesh.profileFusion.shapedVoxelCount > 0,
    'the production cross-section pass must alter actual occupied voxels');
  assert.ok(mesh.profileFusion.validFrontProfileRows > 0);
  assert.ok(mesh.profileFusion.validSideProfileRows > 0);
  assert.equal(mesh.profileFusion.mode, 'head-only-superellipse-cross-sections');
  assert.equal(mesh.profileFusion.region, 'head-and-face-only');
  assert.ok(mesh.profileFusion.shapedVoxelCount <= mesh.profileFusion.rawHullVoxelCount * 0.10,
    'head profile shaping must never exceed the 10% total-volume safety limit');
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'head-only cross-sections must not introduce holes or open boundaries');
  assert.equal(mesh.surfaceDiagnostics.profileFusionActive, true);
  assert.equal(mesh.depthFusion.active, false,
    'empty feature sets in this fixture must retain the explicit depth fallback');

  return {
    shapedVoxels: mesh.profileFusion.shapedVoxelCount,
    frontRows: mesh.profileFusion.validFrontProfileRows,
    sideRows: mesh.profileFusion.validSideProfileRows,
    triangles: mesh.faceCount,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}
