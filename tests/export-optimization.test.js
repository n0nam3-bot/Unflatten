import assert from 'node:assert/strict';
import {
  createCompressedGLBBlob,
  createCompressedOBJBlob,
  createQuantizedGLBBlob,
  meshToOBJ,
  optimizeMeshForExport,
  srgbToLinearChannel
} from '../src/utils/mesh-exporters.js';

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


function createTestGLBBlob(vertexCount = 4096) {
  const triangleIndexCount = Math.floor(vertexCount / 3) * 3;
  const positionBytes = vertexCount * 3 * Float32Array.BYTES_PER_ELEMENT;
  const normalBytes = positionBytes;
  const colorBytes = positionBytes;
  const indexBytes = triangleIndexCount * Uint32Array.BYTES_PER_ELEMENT;
  const binaryLength = positionBytes + normalBytes + colorBytes + indexBytes;
  const binary = new Uint8Array(binaryLength);
  const positions = new Float32Array(binary.buffer, 0, vertexCount * 3);
  const normals = new Float32Array(binary.buffer, positionBytes, vertexCount * 3);
  const colors = new Float32Array(binary.buffer, positionBytes + normalBytes, vertexCount * 3);
  const indices = new Uint32Array(binary.buffer, positionBytes + normalBytes + colorBytes, triangleIndexCount);

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const angle = vertex * 0.017;
    positions[offset] = Math.sin(angle);
    positions[offset + 1] = Math.cos(angle * 0.73);
    positions[offset + 2] = ((vertex % 127) / 126) * 2 - 1;
    normals[offset] = Math.sin(angle * 0.5);
    normals[offset + 1] = Math.cos(angle * 0.5);
    normals[offset + 2] = 0.25;
    colors[offset] = (vertex % 251) / 250;
    colors[offset + 1] = (vertex % 97) / 96;
    colors[offset + 2] = (vertex % 53) / 52;
  }
  for (let index = 0; index < triangleIndexCount; index += 1) indices[index] = index % vertexCount;

  const json = {
    asset: { version: '2.0', generator: 'Unflatten export test' },
    buffers: [{ byteLength: binaryLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes, target: 34962 },
      { buffer: 0, byteOffset: positionBytes, byteLength: normalBytes, target: 34962 },
      { buffer: 0, byteOffset: positionBytes + normalBytes, byteLength: colorBytes, target: 34962 },
      { buffer: 0, byteOffset: positionBytes + normalBytes + colorBytes, byteLength: indexBytes, target: 34963 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: 'VEC3' },
      { bufferView: 3, componentType: 5125, count: triangleIndexCount, type: 'SCALAR' }
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const paddedJsonLength = Math.ceil(jsonBytes.length / 4) * 4;
  const totalLength = 12 + 8 + paddedJsonLength + 8 + binaryLength;
  const glb = new Uint8Array(totalLength);
  const view = new DataView(glb.buffer);
  glb.set([0x67, 0x6c, 0x54, 0x46], 0); // glTF magic
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);
  view.setUint32(12, paddedJsonLength, true);
  view.setUint32(16, 0x4e4f534a, true); // JSON chunk
  glb.fill(0x20, 20, 20 + paddedJsonLength);
  glb.set(jsonBytes, 20);
  const binaryHeader = 20 + paddedJsonLength;
  view.setUint32(binaryHeader, binaryLength, true);
  view.setUint32(binaryHeader + 4, 0x004e4942, true); // BIN chunk
  glb.set(binary, binaryHeader + 8);
  return new Blob([glb], { type: 'model/gltf-binary' });
}


function readGLB(blob) {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    assert.deepEqual([...bytes.slice(0, 4)], [0x67, 0x6c, 0x54, 0x46], 'GLB must start with the glTF magic');
    assert.equal(view.getUint32(4, true), 2, 'GLB version must be 2');
    assert.equal(view.getUint32(8, true), bytes.byteLength, 'GLB header length must match its payload');
    const jsonLength = view.getUint32(12, true);
    assert.equal(view.getUint32(16, true), 0x4e4f534a, 'first GLB chunk must contain JSON');
    const json = JSON.parse(new TextDecoder().decode(bytes.slice(20, 20 + jsonLength)).trim());
    const binaryHeader = 20 + jsonLength;
    const binaryLength = view.getUint32(binaryHeader, true);
    assert.equal(view.getUint32(binaryHeader + 4, true), 0x004e4942, 'second GLB chunk must contain binary data');
    const binary = bytes.slice(binaryHeader + 8, binaryHeader + 8 + binaryLength);
    return { json, binary, view: new DataView(binary.buffer, binary.byteOffset, binary.byteLength) };
  });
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
  assert.ok(compressed.bytes < fullResolutionOBJBytes, 'gzip OBJ export must be smaller than the full-resolution source OBJ');
  assert.ok(compressed.bytes < 25 * 1024 * 1024, 'a representative full-resolution gzip OBJ archive should fit GitHub web uploads');
  assert.equal(compressed.originalBytes, fullResolutionOBJBytes, 'streamed OBJ byte accounting must match raw UTF-8 size');
  const restoredOBJ = await new Response(compressed.blob.stream().pipeThrough(new DecompressionStream('gzip'))).text();
  assert.equal(restoredOBJ, fullResolutionOBJ, 'gzip OBJ export must decompress to byte-for-byte equivalent full-resolution text');

  const sourceGLB = createTestGLBBlob();
  const compressedGLB = await createCompressedGLBBlob(sourceGLB);
  assert.ok(compressedGLB.bytes < sourceGLB.size, 'gzip GLB archive must be smaller than the source binary GLB');
  assert.equal(compressedGLB.originalBytes, sourceGLB.size, 'GLB archive must report the exact original byte count');
  const restoredGLB = new Uint8Array(await new Response(
    compressedGLB.blob.stream().pipeThrough(new DecompressionStream('gzip'))
  ).arrayBuffer());
  const originalGLBBytes = new Uint8Array(await sourceGLB.arrayBuffer());
  assert.deepEqual(restoredGLB, originalGLBBytes, 'GLB gzip round-trip must preserve every source byte exactly');

  const compactGLB = await createQuantizedGLBBlob(original);
  const compact = await readGLB(compactGLB);
  const floatVertexPayloadBytes = original.vertexCount * 36 + original.indices.length * Uint32Array.BYTES_PER_ELEMENT;
  assert.ok(compact.json.buffers[0].byteLength < floatVertexPayloadBytes * 0.7, 'quantized GLB should reduce representative vertex-buffer size by at least 30%');
  assert.ok(compact.json.extensionsRequired.includes('KHR_mesh_quantization'), 'compact GLB must require the declared quantization extension');
  const [positionAccessor, normalAccessor, colorAccessor, indexAccessor] = compact.json.accessors;
  assert.equal(positionAccessor.componentType, 5122, 'positions must use signed 16-bit components');
  assert.equal(positionAccessor.normalized, true, 'positions must use normalized signed 16-bit values');
  assert.equal(normalAccessor.componentType, 5122, 'normals must use signed 16-bit components');
  assert.equal(normalAccessor.normalized, true, 'normals must use normalized signed 16-bit values');
  assert.equal(colorAccessor.componentType, 5123, 'linear colors must use unsigned 16-bit components');
  assert.equal(colorAccessor.normalized, true, 'colors must use normalized unsigned 16-bit values');
  assert.equal(indexAccessor.componentType, original.vertexCount > 65536 ? 5125 : 5123, 'indices must use a supported unsigned integer component');
  assert.equal(positionAccessor.count, original.vertexCount);
  assert.equal(normalAccessor.count, original.vertexCount);
  assert.equal(colorAccessor.count, original.vertexCount);
  for (const bufferView of compact.json.bufferViews) assert.equal(bufferView.byteOffset % 4, 0, 'GLB buffer views must be 4-byte aligned');
  assert.equal(compact.json.buffers[0].byteLength, compact.binary.byteLength, 'binary chunk and buffer byteLength must match');

  const positionView = compact.json.bufferViews[positionAccessor.bufferView];
  const positionArray = new Int16Array(compact.binary.buffer, compact.binary.byteOffset + positionView.byteOffset, positionAccessor.count * 3);
  const node = compact.json.nodes[0];
  let maxPositionError = 0;
  for (let i = 0; i < positionArray.length; i += 1) {
    const axis = i % 3;
    const restored = node.translation[axis] + (positionArray[i] / 32767) * node.scale[axis];
    maxPositionError = Math.max(maxPositionError, Math.abs(restored - original.positions[i]));
  }
  const maxExpectedPositionError = Math.max(...node.scale) / 32767 + 1e-7;
  assert.ok(maxPositionError <= maxExpectedPositionError, '16-bit position quantization must stay within half-extent/32767');

  const colorView = compact.json.bufferViews[colorAccessor.bufferView];
  const colorArray = new Uint16Array(compact.binary.buffer, compact.binary.byteOffset + colorView.byteOffset, colorAccessor.count * 3);
  let maxColorError = 0;
  for (let i = 0; i < colorArray.length; i += 1) {
    const restored = colorArray[i] / 65535;
    const expected = srgbToLinearChannel(original.colors[i]);
    maxColorError = Math.max(maxColorError, Math.abs(restored - expected));
  }
  assert.ok(maxColorError <= 0.5 / 65535 + 1e-7, '16-bit linear vertex colors must round-trip within half a quantization step');

  const compactCompressed = await createCompressedGLBBlob(compactGLB);
  assert.ok(compactCompressed.bytes < compactGLB.size, 'gzip should further reduce the compact GLB');
  const compactRestored = new Uint8Array(await new Response(
    compactCompressed.blob.stream().pipeThrough(new DecompressionStream('gzip'))
  ).arrayBuffer());
  assert.deepEqual(compactRestored, new Uint8Array(await compactGLB.arrayBuffer()), 'compact GLB gzip archive must restore the exact quantized GLB bytes');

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
    compressionReduction: 1 - compressed.bytes / fullResolutionOBJBytes,
    sourceGLBBytes: sourceGLB.size,
    compressedGLBBytes: compressedGLB.bytes,
    glbCompressionReduction: 1 - compressedGLB.bytes / sourceGLB.size,
    sourceFloatGeometryPayloadBytes: floatVertexPayloadBytes,
    compactGLBBytes: compactGLB.size,
    compactGLBReduction: 1 - compact.json.buffers[0].byteLength / floatVertexPayloadBytes,
    compactGLBGzipBytes: compactCompressed.bytes,
    maxPositionQuantizationError: maxPositionError,
    maxLinearColorQuantizationError: maxColorError,
    glbRoundTripExact: true
  };
}
