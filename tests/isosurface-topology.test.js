import assert from 'node:assert/strict';
import { cleanSilhouetteMask } from '../src/utils/image-processing.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';
import { optimizeMeshForExport } from '../src/utils/mesh-exporters.js';

function createNoisyCharacterView(seed) {
  const width = 128;
  const height = 160;
  const mask = new Uint8Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  let state = seed >>> 0;
  const random = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const normalizedY = (y - 8) / height;
      const centerX = width / 2 + Math.sin(normalizedY * 8 + seed) * 2;
      const halfWidth = normalizedY < 0.22 ? 10
        : normalizedY < 0.5 ? 24
          : normalizedY < 0.68 ? 32
            : normalizedY < 0.95 ? 8 : 2;
      const silhouette = y > 8 && Math.abs(x - centerX) < halfWidth;
      const foreground = silhouette && random() >= 0.09;
      const offset = (y * width + x) * 4;
      mask[y * width + x] = foreground ? 1 : 0;
      pixels[offset] = foreground ? 80 : 245;
      pixels[offset + 1] = foreground ? 100 : 245;
      pixels[offset + 2] = foreground ? 120 : 245;
      pixels[offset + 3] = 255;
    }
  }

  const cleanup = cleanSilhouetteMask(mask, width, height, {
    minComponentPixels: 4,
    minComponentRatio: 0,
    maxHolePixels: 8
  });
  return {
    width,
    height,
    mask: cleanup.mask,
    pixels,
    cleanup
  };
}

export async function runIsosurfaceTopologyTests() {
  const angles = [0, 90, 180, 270];
  const views = angles.map((_, index) => createNoisyCharacterView(index + 1));
  const mesh = await reconstructFromImages([{}, {}, {}, {}], {
    resolution: 96,
    viewAngles: angles,
    preparedViews: views
  });

  assert.ok(mesh.faceCount > 100_000, 'the stress fixture should exercise a dense production-style surface');
  assert.equal(mesh.faceCount, mesh.indices.length / 3,
    'reported face count must match triangles actually emitted');
  assert.equal(mesh.surfaceDiagnostics.degenerateTriangleCount, 0,
    'the extracted surface must not contain repeated-index triangles');
  assert.equal(mesh.surfaceDiagnostics.nonManifoldEdgeCount, 0,
    'the extracted surface must not contain non-manifold edges');
  assert.equal(mesh.surfaceDiagnostics.boundaryEdgeCount, 0,
    'small valid isosurface triangles must be retained so narrow gaps do not become open seams');
  assert.equal(mesh.surfaceDiagnostics.watertight, true);

  const compact = optimizeMeshForExport(mesh, { targetTriangleCount: 120_000 });
  assert.equal(compact.surfaceDiagnostics.watertight, true,
    'any accepted optimization must preserve the repaired closed surface');
  return {
    vertices: mesh.vertexCount,
    triangles: mesh.faceCount,
    boundaryEdges: mesh.surfaceDiagnostics.boundaryEdgeCount,
    optimized: compact.exportOptimization.applied
  };
}
