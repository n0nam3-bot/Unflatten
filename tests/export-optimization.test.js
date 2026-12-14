import assert from 'node:assert/strict';
import { createCompressedOBJBlob, meshToOBJ, optimizeMeshForExport } from '../src/utils/mesh-exporters.js';

function createSubdividedCube(subdivisions = 100) {
  const positions = [];
  const colors = [];
  const indices = [];
  const lookup = new Map();
  const vertex = (point) => {
    const key = point.join(',');
    let index = lookup.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      lookup.set(key, index);
      const normalized = point.map((value) => -1 + (2 * value) / subdivisions);
      positions.push(...normalized);
      colors.push((normalized[0] + 1) * 0.5, (normalized[1] + 1) * 0.5, (normalized[2] + 1) * 0.5);
    }
    return index;
  };
  const faces = [
    (i, j) => [subdivisions, i, j],
    (i, j) => [0, j, i],
    (i, j) => [j, subdivisions, i],
    (i, j) => [i, 0, j],
    (i, j) => [i, j, subdivisions],
    (i, j) => [j, i, 0]
  ];
  for (const pointOnFace of faces) {
    for (let i = 0; i < subdivisions; i += 1) {
      for (let j = 0; j < subdivisions; j += 1) {
        const a = vertex(pointOnFace(i, j));
        const b = vertex(pointOnFace(i + 1, j));
        const c = vertex(pointOnFace(i + 1, j + 1));
        const d = vertex(pointOnFace(i, j + 1));
        indices.push(a, b, c, a, c, d);
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    vertexCount: positions.length / 3,
    faceCount: indices.length / 3,
    resolution: 128,
    dimensions: { width: 2, height: 2, depth: 2 }
  };
}

export async function runExportOptimizationTests() {
  const smallMesh = {
    positions: new Float32Array([-0.125, 0, 0.5, 0.25, 0.75, -0.5, 1, -1, 0]),
    colors: new Float32Array([1, 0.5, 0.25, 0, 1, 0.5, 0.25, 0.75, 1]),
    indices: new Uint32Array([0, 1, 2]),
    resolution: 64
  };
  const obj = meshToOBJ(smallMesh);
  assert.ok(obj.includes('v -.125 0 .5 1 .5 .25'), 'OBJ values should use compact decimal notation and retain sRGB colors');
  assert.ok(obj.includes('f 1 2 3\n'), 'OBJ faces must remain one-based and valid');
  assert.ok(!obj.includes(' 0.0000'), 'OBJ should not emit unnecessary trailing decimal zeros');

  const original = createSubdividedCube(240);
  const optimized = optimizeMeshForExport(original, { targetTriangleCount: 250_000 });
  assert.equal(optimized.exportOptimization.applied, true, 'a dense mesh should receive a topology-checked reduction');
  assert.ok(optimized.faceCount < original.faceCount * 0.5, 'export simplification should reduce a 128-grid-scale mesh by at least 50%');
  assert.ok(optimized.vertexCount < original.vertexCount, 'export simplification should reduce vertex count');
  assert.equal(optimized.surfaceDiagnostics.watertight, true, 'the reduced mesh must remain a closed manifold surface');
  assert.equal(optimized.surfaceDiagnostics.boundaryEdgeCount, 0);
  assert.equal(optimized.surfaceDiagnostics.nonManifoldEdgeCount, 0);
  assert.equal(optimized.surfaceDiagnostics.degenerateTriangleCount, 0);
  for (const value of optimized.colors) assert.ok(value >= 0 && value <= 1, 'averaged vertex colors must remain in normalized sRGB range');
  assert.equal(optimized.positions.length, optimized.colors.length, 'every optimized vertex must retain one RGB color triplet');
  const optimizedOBJ = meshToOBJ(optimized);
  const optimizedOBJBytes = new TextEncoder().encode(optimizedOBJ).length;
  assert.ok(optimizedOBJBytes < 25 * 1024 * 1024, 'a representative reduced OBJ should fit GitHub web uploads');
  const fullResolutionOBJ = meshToOBJ(original);
  const fullResolutionOBJBytes = new TextEncoder().encode(fullResolutionOBJ).length;
  const compressed = await createCompressedOBJBlob(original);
  assert.ok(compressed.bytes < fullResolutionOBJBytes, 'gzip export must be smaller than the full-resolution source OBJ');
  assert.ok(compressed.bytes < 25 * 1024 * 1024, 'a representative full-resolution gzip OBJ archive should fit GitHub web uploads');
  assert.equal(compressed.originalBytes, fullResolutionOBJBytes, 'streamed byte accounting must match raw UTF-8 OBJ size');
  const restoredOBJ = await new Response(compressed.blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  assert.equal(restoredOBJ, fullResolutionOBJ, 'gzip export must decompress to byte-for-byte equivalent full-resolution OBJ text');

  const tiny = optimizeMeshForExport(smallMesh);
  assert.equal(tiny.exportOptimization.applied, false, 'small meshes should not be needlessly simplified');
  assert.equal(tiny.indices, smallMesh.indices, 'a skipped optimization should preserve the original index buffer');

  return {
    originalTriangles: original.faceCount,
    optimizedTriangles: optimized.faceCount,
    triangleReduction: 1 - optimized.faceCount / original.faceCount,
    watertight: optimized.surfaceDiagnostics.watertight,
    compactOBJBytes: new TextEncoder().encode(obj).length,
    optimizedOBJBytes,
    fullResolutionOBJBytes,
    compressedOBJBytes: compressed.bytes,
    compressionReduction: 1 - compressed.bytes / fullResolutionOBJBytes
  };
}
