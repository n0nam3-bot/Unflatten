import assert from 'node:assert/strict';
import { createProtectedNegativeSpaceMask, preserveProtectedAirChannels } from '../src/utils/negative-space.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';

export function runNegativeSpaceTests() {
  const width = 48;
  const height = 32;
  const mask = new Uint8Array(width * height);
  const setRect = (left, top, right, bottom) => {
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) mask[y * width + x] = 1;
    }
  };

  // Two foreground regions leave a four-pixel enclosed channel, a useful
  // stand-in for the narrow gap between an arm and the torso.
  setRect(4, 6, 15, 25);
  setRect(20, 6, 31, 25);
  const horizontal = createProtectedNegativeSpaceMask(mask, width, height);
  assert.equal(horizontal.mask[15 * width + 17], 1,
    'a narrow background run bounded by foreground on both sides must be protected');
  assert.equal(horizontal.mask[15 * width + 2], 0,
    'open exterior background must not be mistaken for an internal negative-space channel');
  assert.ok(horizontal.pixelCount >= 4 * 18,
    'the enclosed channel should remain protected across its sustained silhouette span');
  assert.equal(horizontal.minSupportLines, 3,
    'negative-space candidates must have support on at least three neighboring scan lines');

  // A one-row segmentation seam has foreground on both sides, but it is not
  // a stable 2D channel and must not be extruded into a full-depth 3D void.
  const singleRowSeam = new Uint8Array(width * height);
  for (let x = 4; x <= 15; x += 1) singleRowSeam[15 * width + x] = 1;
  for (let x = 20; x <= 31; x += 1) singleRowSeam[15 * width + x] = 1;
  const rejectedSeam = createProtectedNegativeSpaceMask(singleRowSeam, width, height);
  assert.equal(rejectedSeam.pixelCount, 0,
    'an isolated single-scanline gap must not create a false 3D slice');
  assert.ok(rejectedSeam.rejectedCandidatePixelCount > 0,
    'unstable single-line candidates should be counted for diagnostics');

  // Two-pixel channels are below the default source-mask reliability floor.
  const twoPixelGap = new Uint8Array(width * height);
  for (let y = 5; y <= 26; y += 1) {
    for (let x = 4; x <= 15; x += 1) twoPixelGap[y * width + x] = 1;
    for (let x = 18; x <= 29; x += 1) twoPixelGap[y * width + x] = 1;
  }
  assert.equal(createProtectedNegativeSpaceMask(twoPixelGap, width, height).pixelCount, 0,
    'two-pixel segmentation slits should not be promoted into geometry constraints');

  // A narrow gap bounded above and below is protected by the vertical scan.
  const verticalMask = new Uint8Array(width * height);
  for (let y = 4; y <= 12; y += 1) for (let x = 8; x <= 36; x += 1) verticalMask[y * width + x] = 1;
  for (let y = 16; y <= 25; y += 1) for (let x = 8; x <= 36; x += 1) verticalMask[y * width + x] = 1;
  const vertical = createProtectedNegativeSpaceMask(verticalMask, width, height);
  assert.equal(vertical.mask[14 * width + 20], 1,
    'a narrow vertical negative-space channel must also be protected');

  // Wide gaps are already safe from the small Gaussian kernel; do not mark
  // them as special features. The minimum run length also ignores pinholes.
  const wideMask = new Uint8Array(width * height);
  setWideRects(wideMask, width, 4, 6, 12, 25, 31, 42);
  const wide = createProtectedNegativeSpaceMask(wideMask, width, height);
  assert.equal(wide.mask[15 * width + 16], 0,
    'a gap wider than the configured limit must not be tagged');
  assert.equal(createProtectedNegativeSpaceMask(new Uint8Array(width * height), width, height).pixelCount, 0,
    'empty silhouettes must not produce protected gaps');

  const resolution = 4;
  const fieldSize = resolution + 4;
  const field = new Float32Array(fieldSize ** 3).fill(0.9);
  const protectedAir = new Uint8Array(resolution ** 3);
  const voxel = 1 + resolution * (2 + resolution * 1);
  protectedAir[voxel] = 1;
  const preserved = preserveProtectedAirChannels(field, fieldSize, protectedAir, resolution);
  const fieldIndex = (x, y, z) => x + fieldSize * (y + fieldSize * z);
  const protectedFieldIndex = fieldIndex(3, 4, 3);
  assert.equal(preserved, 1, 'the scalar field must report protected voxels changed by the pass');
  assert.ok(Math.abs(field[protectedFieldIndex] - 0.49) < 1e-6,
    'a protected air voxel must remain just below the isosurface threshold');
  assert.ok(Math.abs(field[fieldIndex(4, 4, 3)] - 0.9) < 1e-6,
    'unprotected voxels must retain their Gaussian-filtered values');
  assert.throws(() => preserveProtectedAirChannels(new Float32Array(1), 1, protectedAir, resolution),
    /incompatible volume dimensions/);

  return {
    horizontalGapPixels: horizontal.pixelCount,
    verticalGapPixels: vertical.pixelCount,
    rejectedSingleLineCandidates: rejectedSeam.rejectedCandidatePixelCount,
    protectedFieldVoxels: preserved
  };
}

function setWideRects(mask, width, leftStart, top, leftEnd, bottom, rightStart, rightEnd) {
  for (let y = top; y <= bottom; y += 1) {
    for (let x = leftStart; x <= leftEnd; x += 1) mask[y * width + x] = 1;
    for (let x = rightStart; x <= rightEnd; x += 1) mask[y * width + x] = 1;
  }
}


export async function runNegativeSpaceIntegrationTests() {
  const width = 64;
  const height = 64;
  const preparedView = (includeChannels = true) => {
    const mask = new Uint8Array(width * height);
    const fill = (left, top, right, bottom) => {
      for (let y = top; y <= bottom; y += 1) {
        for (let x = left; x <= right; x += 1) mask[y * width + x] = 1;
      }
    };
    // Synthetic character silhouette with optional narrow arm-to-torso
    // channels and a leg gap. The channels are explicit in the source masks.
    fill(24, 5, 39, 20);
    fill(21, 21, 42, 50);
    if (includeChannels) {
      fill(10, 24, 17, 43);
      fill(46, 24, 53, 43);
      fill(24, 51, 29, 61);
      fill(34, 51, 39, 61);
    } else {
      fill(10, 24, 53, 61);
    }
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      const offset = pixel * 4;
      pixels[offset] = 120;
      pixels[offset + 1] = 150;
      pixels[offset + 2] = 180;
      pixels[offset + 3] = 255;
    }
    return { mask, pixels, width, height, cleanup: { removedPixelCount: 0, filledHolePixels: 0 } };
  };

  const mesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 32,
    viewAngles: [0, 90, 180, 270],
    preparedViews: Array.from({ length: 4 }, preparedView),
    onProgress: () => {}
  });
  assert.ok(mesh.surfaceDiagnostics.protectedNegativeSpaceVoxelCount > 0,
    'the reconstruction pipeline must carry protected silhouette gaps into the scalar field');
  assert.ok(mesh.surfaceDiagnostics.protectedNegativeSpacePixelCount > 0,
    'source-view negative-space coverage must be reported');
  assert.ok(mesh.surfaceDiagnostics.negativeSpaceCandidatePixelCount >= mesh.surfaceDiagnostics.protectedNegativeSpacePixelCount,
    'raw gap candidates must be reported separately from supported channels');
  assert.ok(Number.isInteger(mesh.surfaceDiagnostics.rejectedNegativeSpacePixelCount),
    'the number of unstable gap candidates must be reported');
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'preserving narrow negative space must not open the generated mesh topology');
  assert.equal(mesh.surfaceDiagnostics.boundaryEdgeCount, 0);
  assert.equal(mesh.surfaceDiagnostics.nonManifoldEdgeCount, 0);

  const singleViewGapMesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 32,
    viewAngles: [0, 90, 180, 270],
    preparedViews: [preparedView(true), preparedView(false), preparedView(false), preparedView(false)],
    onProgress: () => {}
  });
  assert.equal(singleViewGapMesh.surfaceDiagnostics.protectedNegativeSpaceVoxelCount, 0,
    'a narrow gap visible in only one view must not be extruded into a through-hole in the reconstructed body');
  return {
    vertices: mesh.vertexCount,
    triangles: mesh.faceCount,
    protectedVoxels: mesh.surfaceDiagnostics.protectedNegativeSpaceVoxelCount,
    protectedPixels: mesh.surfaceDiagnostics.protectedNegativeSpacePixelCount,
    rejectedPixels: mesh.surfaceDiagnostics.rejectedNegativeSpacePixelCount,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}
