import assert from 'node:assert/strict';
import { createViewDepthBuffer, isPointVisibleInView } from '../src/utils/view-visibility.js';

function planeAtZ(z, halfWidth = 0.8) {
  return [
    -halfWidth, -0.8, z,
     halfWidth, -0.8, z,
     halfWidth,  0.8, z,
    -halfWidth,  0.8, z
  ];
}

function planeAtX(x) {
  return [
    x, -0.8, -0.8,
    x, -0.8,  0.8,
    x,  0.8,  0.8,
    x,  0.8, -0.8
  ];
}

const indices = new Uint32Array([
  0, 1, 2, 0, 2, 3,
  4, 5, 6, 4, 6, 7
]);

export function runViewVisibilityTests() {
  const dimensions = { width: 2, height: 2, depth: 2 };
  const squareView = {
    angle: 0,
    cameraDirection: [0, 0, 1],
    width: 64,
    height: 64,
    bounds: { centerX: 31.5, centerY: 31.5, halfWidth: 31.5, halfHeight: 31.5 }
  };
  const positions = new Float32Array([...planeAtZ(0.5), ...planeAtZ(-0.5)]);
  const frontBuffer = createViewDepthBuffer(positions, indices, squareView, dimensions, 64, 64);
  assert.ok(frontBuffer.coveredPixelCount > 500,
    'the z-buffer should rasterize the projected surface triangles');
  assert.equal(isPointVisibleInView(frontBuffer, 0, 0, 0.5), true,
    'the frontmost surface must remain visible to its camera');
  assert.equal(isPointVisibleInView(frontBuffer, 0, 0, -0.5), false,
    'a rear surface at the same pixel must be rejected as occluded');
  assert.equal(isPointVisibleInView(frontBuffer, 0, 0, 0.48), true,
    'small marching-surface depth error should fit inside the voxel tolerance');

  const sidePositions = new Float32Array([...planeAtX(0.5), ...planeAtX(-0.5)]);
  const sideBuffer = createViewDepthBuffer(sidePositions, indices, {
    ...squareView,
    angle: Math.PI / 2,
    cameraDirection: [1, 0, 0]
  }, dimensions, 64, 64);
  assert.equal(isPointVisibleInView(sideBuffer, 0.5, 0, 0), true,
    'visibility must use the right-side camera depth axis');
  assert.equal(isPointVisibleInView(sideBuffer, -0.5, 0, 0), false,
    'the far side of an object must be hidden from the side camera');
  assert.equal(isPointVisibleInView(frontBuffer, 3, 0, 0), false,
    'points outside the source view must not receive projected colors');

  // Portrait/landscape images do not have the same half-width and half-height.
  // Turntable coordinates use half-height for BOTH axes. This test catches the
  // old visibility helper's half-width projection, which misregistered the
  // z-buffer against the actual source-photo sample coordinates.
  const wideView = {
    ...squareView,
    width: 128,
    height: 64,
    bounds: { centerX: 63.5, centerY: 31.5, halfWidth: 63.5, halfHeight: 31.5 }
  };
  const narrowPositions = new Float32Array([...planeAtZ(0.5, 0.2), ...planeAtZ(-0.5, 0.2)]);
  const wideBuffer = createViewDepthBuffer(narrowPositions, indices, wideView, dimensions, 64, 128);
  const expectedOutsidePixel = 74 * wideBuffer.width + 32;
  assert.equal(Number.isFinite(wideBuffer.depth[expectedOutsidePixel]), false,
    'the narrow plane must not be rasterized using image half-width instead of shared half-height');
  assert.equal(isPointVisibleInView(wideBuffer, 0, 0, 0.5), true,
    'the front surface must remain visible in a non-square source image');
  assert.equal(isPointVisibleInView(wideBuffer, 0, 0, -0.5), false,
    'rear geometry must remain occluded in a non-square source image');
  assert.equal(isPointVisibleInView(wideBuffer, 0.35, 0, 0.5), false,
    'a point beyond projected mesh coverage must fail closed instead of being treated as visible');

  assert.throws(() => createViewDepthBuffer([], [], squareView, dimensions), /indexed triangle geometry/);
  return {
    frontSurfaceVisible: true,
    rearSurfaceOccluded: true,
    sideCameraOcclusion: true,
    nonSquareSharedScale: true,
    uncoveredPointsFailClosed: true,
    rasterizedPixels: frontBuffer.coveredPixelCount
  };
}
