function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Convert one normalized sRGB channel into linear-light RGB for Three.js/glTF. */
export function srgbToLinearChannel(channel) {
  const value = Math.min(1, Math.max(0, Number(channel) || 0));
  return value <= 0.04045
    ? value / 12.92
    : ((value + 0.055) / 1.055) ** 2.4;
}

export function srgbColorsToLinear(colors) {
  if (!colors || typeof colors.length !== 'number' || colors.length % 3 !== 0) {
    throw new TypeError('Vertex colors must contain complete RGB triplets.');
  }
  const linear = new Float32Array(colors.length);
  for (let index = 0; index < colors.length; index += 1) {
    linear[index] = srgbToLinearChannel(colors[index]);
  }
  return linear;
}

function meshBounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let index = 0; index < positions.length; index += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      min[axis] = Math.min(min[axis], positions[index + axis]);
      max[axis] = Math.max(max[axis], positions[index + axis]);
    }
  }
  return { min, max, extent: max.map((value, axis) => value - min[axis]) };
}

function inspectTopology(indices, vertexCount) {
  const edgeKeys = new Float64Array(indices.length);
  let cursor = 0;
  let degenerateTriangleCount = 0;
  const edgeKey = (a, b) => a < b ? a * vertexCount + b : b * vertexCount + a;
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index];
    const b = indices[index + 1];
    const c = indices[index + 2];
    if (a === b || b === c || c === a) degenerateTriangleCount += 1;
    edgeKeys[cursor++] = edgeKey(a, b);
    edgeKeys[cursor++] = edgeKey(b, c);
    edgeKeys[cursor++] = edgeKey(c, a);
  }
  edgeKeys.sort();
  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  for (let index = 0; index < edgeKeys.length;) {
    let end = index + 1;
    while (end < edgeKeys.length && edgeKeys[end] === edgeKeys[index]) end += 1;
    const uses = end - index;
    if (uses === 1) boundaryEdgeCount += 1;
    else if (uses > 2) nonManifoldEdgeCount += 1;
    index = end;
  }
  return {
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    degenerateTriangleCount,
    watertight: boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && degenerateTriangleCount === 0
  };
}

function clusterMesh(mesh, cellSize) {
  const positions = mesh.positions;
  const colors = mesh.colors;
  const vertexCount = positions.length / 3;
  const bounds = meshBounds(positions);
  const grid = bounds.extent.map((extent) => Math.max(1, Math.ceil(extent / cellSize) + 1));
  const remap = new Int32Array(vertexCount);
  const clusters = new Map();
  // Preallocate typed accumulators: regular JS number arrays and per-face string
  // sets multiply peak heap use on mobile during large reconstructions.
  const positionSums = new Float64Array(vertexCount * 3);
  const colorSums = new Float64Array(vertexCount * 3);
  const counts = new Uint32Array(vertexCount);
  let clusterCount = 0;

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const qx = Math.max(0, Math.min(grid[0] - 1, Math.floor((positions[offset] - bounds.min[0]) / cellSize)));
    const qy = Math.max(0, Math.min(grid[1] - 1, Math.floor((positions[offset + 1] - bounds.min[1]) / cellSize)));
    const qz = Math.max(0, Math.min(grid[2] - 1, Math.floor((positions[offset + 2] - bounds.min[2]) / cellSize)));
    const key = qx + grid[0] * (qy + grid[1] * qz);
    let cluster = clusters.get(key);
    if (cluster === undefined) {
      cluster = clusterCount++;
      clusters.set(key, cluster);
    }
    remap[vertex] = cluster;
    positionSums[cluster * 3] += positions[offset];
    positionSums[cluster * 3 + 1] += positions[offset + 1];
    positionSums[cluster * 3 + 2] += positions[offset + 2];
    colorSums[cluster * 3] += colors[offset];
    colorSums[cluster * 3 + 1] += colors[offset + 1];
    colorSums[cluster * 3 + 2] += colors[offset + 2];
    counts[cluster] += 1;
  }

  const clusteredVertexCount = clusterCount;
  if (clusteredVertexCount >= vertexCount * 0.96) return null;
  const nextPositions = new Float32Array(clusteredVertexCount * 3);
  const nextColors = new Float32Array(clusteredVertexCount * 3);
  for (let vertex = 0; vertex < clusteredVertexCount; vertex += 1) {
    const offset = vertex * 3;
    const inverse = 1 / counts[vertex];
    nextPositions[offset] = positionSums[offset] * inverse;
    nextPositions[offset + 1] = positionSums[offset + 1] * inverse;
    nextPositions[offset + 2] = positionSums[offset + 2] * inverse;
    nextColors[offset] = colorSums[offset] * inverse;
    nextColors[offset + 1] = colorSums[offset + 1] * inverse;
    nextColors[offset + 2] = colorSums[offset + 2] * inverse;
  }

  const nextIndices = new Uint32Array(mesh.indices.length);
  let nextIndexCount = 0;
  const sourceIndices = mesh.indices;
  for (let index = 0; index < sourceIndices.length; index += 3) {
    const a = remap[sourceIndices[index]];
    const b = remap[sourceIndices[index + 1]];
    const c = remap[sourceIndices[index + 2]];
    if (a === b || b === c || c === a) continue;
    nextIndices[nextIndexCount++] = a;
    nextIndices[nextIndexCount++] = b;
    nextIndices[nextIndexCount++] = c;
  }
  if (nextIndexCount < 12 || nextIndexCount >= sourceIndices.length * 0.96) return null;

  const indices = nextIndices.slice(0, nextIndexCount);
  const topology = inspectTopology(indices, clusteredVertexCount);
  if (!topology.watertight) return null;
  return {
    ...mesh,
    positions: nextPositions,
    colors: nextColors,
    indices,
    vertexCount: clusteredVertexCount,
    faceCount: indices.length / 3,
    surfaceDiagnostics: mesh.surfaceDiagnostics
      ? {
        ...mesh.surfaceDiagnostics,
        ...topology,
        sampledColorVertexCount: Math.round(clusteredVertexCount * (mesh.surfaceDiagnostics.colorCoverage ?? 1)),
        decimated: true
      }
      : topology,
    exportOptimization: {
      applied: true,
      method: 'topology-checked-vertex-clustering',
      originalVertexCount: vertexCount,
      originalTriangleCount: sourceIndices.length / 3,
      vertexCount: clusteredVertexCount,
      triangleCount: indices.length / 3,
      cellSize
    }
  };
}

/**
 * Create a smaller export/display mesh using conservative spatial clustering.
 * Each candidate is retained only if its indexed triangle surface remains
 * closed and manifold. When no safe reduction is found, the original mesh is
 * returned unchanged rather than exporting a broken simplification.
 */
export function optimizeMeshForExport(mesh, options = {}) {
  if (!mesh?.positions || !mesh?.colors || !mesh?.indices
    || mesh.positions.length % 3 !== 0 || mesh.colors.length !== mesh.positions.length
    || mesh.indices.length % 3 !== 0) {
    throw new TypeError('Mesh optimization requires matching position/color triplets and triangle indices.');
  }
  const originalVertexCount = mesh.positions.length / 3;
  const originalTriangleCount = mesh.indices.length / 3;
  if (mesh.textureAtlas && mesh.uvs) {
    return {
      ...mesh,
      exportOptimization: {
        applied: false,
        reason: 'uv-texture-atlas-preservation',
        originalVertexCount,
        originalTriangleCount,
        vertexCount: originalVertexCount,
        triangleCount: originalTriangleCount
      }
    };
  }
  const resolution = Math.max(32, Math.min(256, Number(mesh.resolution) || 128));
  const minimumTriangleCount = Math.max(10_000, Math.floor(Number(options.targetTriangleCount ?? 250_000)));
  const bounds = meshBounds(mesh.positions);
  const longestExtent = Math.max(...bounds.extent);
  if (!Number.isFinite(longestExtent) || longestExtent <= 0 || originalTriangleCount <= minimumTriangleCount) {
    return {
      ...mesh,
      exportOptimization: {
        applied: false,
        reason: 'below-target-size',
        originalVertexCount,
        originalTriangleCount,
        vertexCount: originalVertexCount,
        triangleCount: originalTriangleCount
      }
    };
  }

  let best = null;
  const factors = options.factors || [0.95, 0.90, 0.86, 0.82, 0.78, 0.74, 0.70];
  for (const factor of factors) {
    const cellSize = longestExtent / (resolution * factor);
    const candidate = clusterMesh(mesh, cellSize);
    if (!candidate) continue;
    if (!best || candidate.faceCount < best.faceCount) best = candidate;
    if (candidate.faceCount <= minimumTriangleCount) break;
  }

  if (!best) {
    return {
      ...mesh,
      exportOptimization: {
        applied: false,
        reason: 'topology-preserving-reduction-not-found',
        originalVertexCount,
        originalTriangleCount,
        vertexCount: originalVertexCount,
        triangleCount: originalTriangleCount
      }
    };
  }
  return best;
}

function compactNumber(value, decimals) {
  if (!Number.isFinite(value)) return '0';
  let result = Number(value).toFixed(decimals);
  if (result.includes('.')) result = result.replace(/0+$/, '').replace(/\.$/, '');
  if (result === '-0' || result === '') return '0';
  result = result.replace(/^(-?)0\./, '$1.');
  return result;
}

function* objTextChunks(mesh, options = {}) {
  const positionDecimals = Math.max(2, Math.min(6, Math.floor(options.positionDecimals ?? 3)));
  const colorDecimals = Math.max(2, Math.min(4, Math.floor(options.colorDecimals ?? 3)));
  yield '# Unflatten optimized reconstruction\n# Vertex colors use the OBJ RGB extension (sRGB)\no UnflattenModel\n';
  if (mesh.marks) yield `# unflatten-marks ${JSON.stringify(mesh.marks)}\n`;
  const linesPerChunk = 4096;
  let lines = [];
  for (let index = 0; index < mesh.positions.length; index += 3) {
    lines.push(`v ${compactNumber(mesh.positions[index], positionDecimals)} ${compactNumber(mesh.positions[index + 1], positionDecimals)} ${compactNumber(mesh.positions[index + 2], positionDecimals)} ${compactNumber(mesh.colors[index], colorDecimals)} ${compactNumber(mesh.colors[index + 1], colorDecimals)} ${compactNumber(mesh.colors[index + 2], colorDecimals)}\n`);
    if (lines.length >= linesPerChunk) {
      yield lines.join('');
      lines = [];
    }
  }
  if (lines.length) yield lines.join('');
  lines = [];
  for (let index = 0; index < mesh.indices.length; index += 3) {
    lines.push(`f ${mesh.indices[index] + 1} ${mesh.indices[index + 1] + 1} ${mesh.indices[index + 2] + 1}\n`);
    if (lines.length >= linesPerChunk) {
      yield lines.join('');
      lines = [];
    }
  }
  if (lines.length) yield lines.join('');
}

export function meshToOBJ(mesh, options = {}) {
  return [...objTextChunks(mesh, options)].join('');
}

/** Three.js vertex attributes and glTF expect linear-light RGB. */
export function createBufferGeometry(mesh, THREE) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  const renderColors = mesh.textureAtlas && mesh.textureColors ? mesh.textureColors : mesh.colors;
  geometry.setAttribute('color', new THREE.BufferAttribute(srgbColorsToLinear(renderColors), 3));
  if (mesh.normals && mesh.normals.length === mesh.positions.length) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
  }
  if (mesh.uvs && mesh.uvs.length === mesh.positions.length / 3 * 2) {
    geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs, 2));
  }
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  if (!mesh.normals || mesh.normals.length !== mesh.positions.length) geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Create a browser texture from the raw sRGB atlas pixels. */
export function createTextureAtlasTexture(mesh, THREE) {
  const atlas = mesh?.textureAtlas;
  if (!atlas || !Number.isInteger(atlas.width) || !Number.isInteger(atlas.height)
    || !(atlas.pixels instanceof Uint8Array || atlas.pixels instanceof Uint8ClampedArray)
    || atlas.pixels.length !== atlas.width * atlas.height * 4) return null;
  if (typeof document === 'undefined') throw new Error('UV texture preview requires a browser canvas.');
  const canvas = document.createElement('canvas');
  canvas.width = atlas.width;
  canvas.height = atlas.height;
  const context = canvas.getContext('2d', { willReadFrequently: false });
  if (!context) throw new Error('This browser could not create the UV texture canvas.');
  const imageData = context.createImageData(atlas.width, atlas.height);
  imageData.data.set(atlas.pixels);
  context.putImageData(imageData, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false; // Atlas UVs use the glTF top-left image origin.
  if (THREE.SRGBColorSpace) texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

async function encodeTextureAtlasPng(atlas) {
  if (typeof document === 'undefined') throw new Error('Compact UV-textured GLB export requires browser PNG encoding.');
  const canvas = document.createElement('canvas');
  canvas.width = atlas.width;
  canvas.height = atlas.height;
  const context = canvas.getContext('2d', { willReadFrequently: false });
  if (!context) throw new Error('This browser could not create the UV atlas export canvas.');
  const imageData = context.createImageData(atlas.width, atlas.height);
  imageData.data.set(atlas.pixels);
  context.putImageData(imageData, 0, 0);
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error('The UV atlas could not be encoded as PNG.')), 'image/png');
  });
  return new Uint8Array(await blob.arrayBuffer());
}

export function downloadOBJ(mesh, filename = 'unflatten-model.obj', options = {}) {
  const blob = new Blob([...objTextChunks(mesh, options)], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, filename);
  return { bytes: blob.size, vertexCount: mesh.positions.length / 3, triangleCount: mesh.indices.length / 3 };
}

/**
 * Stream the full-resolution OBJ text through the browser's native gzip
 * compressor. This avoids keeping a second, uncompressed string copy in
 * memory and produces a portable .obj.gz archive without an external library.
 */
export async function createCompressedOBJBlob(mesh, options = {}) {
  if (typeof CompressionStream !== 'function' || typeof ReadableStream !== 'function' || typeof Response !== 'function') {
    throw new Error('This browser does not support built-in gzip export. Use Download .OBJ or .GLB instead.');
  }
  const encoder = new TextEncoder();
  const chunks = objTextChunks(mesh, options);
  let originalBytes = 0;
  const source = new ReadableStream({
    pull(controller) {
      try {
        const next = chunks.next();
        if (next.done) {
          controller.close();
          return;
        }
        const bytes = encoder.encode(next.value);
        originalBytes += bytes.byteLength;
        controller.enqueue(bytes);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      if (typeof chunks.return === 'function') chunks.return();
    }
  });
  const compressedStream = source.pipeThrough(new CompressionStream('gzip'));
  const blob = await new Response(compressedStream).blob();
  return {
    blob,
    bytes: blob.size,
    originalBytes,
    compressionRatio: originalBytes ? blob.size / originalBytes : 1,
    vertexCount: mesh.positions.length / 3,
    triangleCount: mesh.indices.length / 3
  };
}

export async function downloadCompressedOBJ(mesh, filename = 'unflatten-model.obj.gz', options = {}) {
  const result = await createCompressedOBJBlob(mesh, options);
  const safeFilename = filename.endsWith('.gz') ? filename : `${filename}.gz`;
  triggerDownload(result.blob, safeFilename);
  return {
    bytes: result.bytes,
    originalBytes: result.originalBytes,
    compressionRatio: result.compressionRatio,
    vertexCount: result.vertexCount,
    triangleCount: result.triangleCount
  };
}

/**
 * Build a compact glTF 2.0 binary using KHR_mesh_quantization.
 * Positions and smooth normals use normalized signed 16-bit values; linear
 * vertex colors use normalized unsigned 16-bit values. A node transform
 * restores the source mesh bounds. The original mesh is never modified.
 */
export async function createQuantizedGLBBlob(mesh, options = {}) {
  if (!mesh?.positions || !mesh?.colors || !mesh?.indices
    || mesh.positions.length % 3 !== 0 || mesh.colors.length !== mesh.positions.length
    || mesh.indices.length < 3 || mesh.indices.length % 3 !== 0) {
    throw new TypeError('Compact GLB export requires matching position/color triplets and triangle indices.');
  }

  const vertexCount = mesh.positions.length / 3;
  const triangleIndexCount = mesh.indices.length;
  for (let index = 0; index < triangleIndexCount; index += 1) {
    const vertex = mesh.indices[index];
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= vertexCount) {
      throw new RangeError('Compact GLB export found an out-of-range triangle index.');
    }
  }
  const hasUVs = !!mesh.textureAtlas && mesh.uvs?.length === vertexCount * 2;
  if (mesh.textureAtlas && !hasUVs) throw new TypeError('A UV photo atlas requires two texture coordinates per exported vertex.');
  const textureImageBytes = mesh.textureAtlas
    ? (options.textureImageBytes ? new Uint8Array(options.textureImageBytes) : await encodeTextureAtlasPng(mesh.textureAtlas))
    : null;
  const bounds = meshBounds(mesh.positions);
  const center = bounds.min.map((value, axis) => (value + bounds.max[axis]) * 0.5);
  // Degenerate axes stay unscaled instead of introducing a zero node scale.
  const halfExtent = bounds.extent.map((value) => value > 1e-9 ? value * 0.5 : 1);
  if (!bounds.extent.every(Number.isFinite) || !center.every(Number.isFinite)) {
    throw new TypeError('Compact GLB export received non-finite mesh coordinates.');
  }

  const positions = new Int16Array(vertexCount * 3);
  const positionMin = [32767, 32767, 32767];
  const positionMax = [-32767, -32767, -32767];
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    for (let axis = 0; axis < 3; axis += 1) {
      const normalized = bounds.extent[axis] > 1e-9
        ? (mesh.positions[offset + axis] - center[axis]) / halfExtent[axis]
        : 0;
      const quantized = Math.max(-32767, Math.min(32767, Math.round(normalized * 32767)));
      positions[offset + axis] = quantized;
      positionMin[axis] = Math.min(positionMin[axis], quantized);
      positionMax[axis] = Math.max(positionMax[axis], quantized);
    }
  }

  // Reuse the source smooth normals when present. This preserves shading across
  // duplicated UV seam vertices; ordinary meshes still calculate them here.
  const normalSums = new Float64Array(vertexCount * 3);
  const hasSourceNormals = mesh.normals && mesh.normals.length === vertexCount * 3;
  if (hasSourceNormals) normalSums.set(mesh.normals);
  for (let index = 0; !hasSourceNormals && index < triangleIndexCount; index += 3) {
    const a = mesh.indices[index];
    const b = mesh.indices[index + 1];
    const c = mesh.indices[index + 2];
    if (![a, b, c].every((value) => Number.isInteger(value) && value >= 0 && value < vertexCount)) {
      throw new RangeError('Compact GLB export found an out-of-range triangle index.');
    }
    const ao = a * 3, bo = b * 3, co = c * 3;
    const abx = mesh.positions[bo] - mesh.positions[ao];
    const aby = mesh.positions[bo + 1] - mesh.positions[ao + 1];
    const abz = mesh.positions[bo + 2] - mesh.positions[ao + 2];
    const acx = mesh.positions[co] - mesh.positions[ao];
    const acy = mesh.positions[co + 1] - mesh.positions[ao + 1];
    const acz = mesh.positions[co + 2] - mesh.positions[ao + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const vertex of [a, b, c]) {
      const offset = vertex * 3;
      normalSums[offset] += nx;
      normalSums[offset + 1] += ny;
      normalSums[offset + 2] += nz;
    }
  }

  const normals = new Int16Array(vertexCount * 3);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    let nx = normalSums[offset];
    let ny = normalSums[offset + 1];
    let nz = normalSums[offset + 2];
    let length = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(length) || length < 1e-20) {
      nx = 0; ny = 1; nz = 0; length = 1;
    }
    // A non-uniform node scale transforms normals by inverse transpose.
    // Pre-multiplying by the scale here cancels that transform at the target.
    nx = (nx / length) * halfExtent[0];
    ny = (ny / length) * halfExtent[1];
    nz = (nz / length) * halfExtent[2];
    length = Math.hypot(nx, ny, nz) || 1;
    normals[offset] = Math.max(-32767, Math.min(32767, Math.round((nx / length) * 32767)));
    normals[offset + 1] = Math.max(-32767, Math.min(32767, Math.round((ny / length) * 32767)));
    normals[offset + 2] = Math.max(-32767, Math.min(32767, Math.round((nz / length) * 32767)));
  }

  // glTF vertex colors are linear-light. 16-bit normalized channels preserve
  // far more tonal precision than 8-bit quantization, especially in shadows.
  const colors = new Uint16Array(vertexCount * 3);
  const sourceColors = hasUVs && mesh.textureColors?.length === mesh.colors.length
    ? mesh.textureColors : mesh.colors;
  for (let index = 0; index < colors.length; index += 1) {
    colors[index] = Math.max(0, Math.min(65535, Math.round(srgbToLinearChannel(sourceColors[index]) * 65535)));
  }

  let maxIndex = 0;
  for (let index = 0; index < triangleIndexCount; index += 1) maxIndex = Math.max(maxIndex, mesh.indices[index]);
  const indices = maxIndex <= 65535
    ? new Uint16Array(mesh.indices)
    : new Uint32Array(mesh.indices);

  const arrays = [
    { data: positions, target: 34962 },
    { data: normals, target: 34962 },
    { data: colors, target: 34962 }
  ];
  if (hasUVs) arrays.push({ data: new Float32Array(mesh.uvs), target: 34962 });
  const indexBufferView = arrays.length;
  arrays.push({ data: indices, target: 34963 });
  const imageBufferView = textureImageBytes ? arrays.length : -1;
  if (textureImageBytes) arrays.push({ data: textureImageBytes, target: null });
  let binaryLength = 0;
  for (const item of arrays) {
    binaryLength = Math.ceil(binaryLength / 4) * 4;
    item.byteOffset = binaryLength;
    item.byteLength = item.data.byteLength;
    binaryLength += item.byteLength;
  }
  binaryLength = Math.ceil(binaryLength / 4) * 4;
  const binary = new Uint8Array(binaryLength);
  for (const item of arrays) {
    binary.set(new Uint8Array(item.data.buffer, item.data.byteOffset, item.data.byteLength), item.byteOffset);
  }

  const attributes = { POSITION: 0, NORMAL: 1, COLOR_0: 2 };
  const accessors = [
    { bufferView: 0, componentType: 5122, normalized: true, count: vertexCount, type: 'VEC3', min: positionMin, max: positionMax },
    { bufferView: 1, componentType: 5122, normalized: true, count: vertexCount, type: 'VEC3' },
    { bufferView: 2, componentType: 5123, normalized: true, count: vertexCount, type: 'VEC3' }
  ];
  if (hasUVs) {
    attributes.TEXCOORD_0 = 3;
    accessors.push({ bufferView: 3, componentType: 5126, count: vertexCount, type: 'VEC2' });
  }
  const indexAccessor = accessors.length;
  accessors.push({ bufferView: indexBufferView, componentType: indices instanceof Uint16Array ? 5123 : 5125,
    count: triangleIndexCount, type: 'SCALAR' });
  const material = {
    name: hasUVs ? 'MultiViewPhotoAtlasMaterial' : 'VertexColorMaterial',
    pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, 1],
      metallicFactor: 0.02,
      roughnessFactor: 0.82
    },
    alphaMode: 'OPAQUE',
    doubleSided: false
  };
  if (hasUVs) material.pbrMetallicRoughness.baseColorTexture = { index: 0, texCoord: 0 };
  const json = {
    asset: { version: '2.0', generator: 'Unflatten 0.8.0 UV atlas exporter' },
    extensionsUsed: ['KHR_mesh_quantization'],
    extensionsRequired: ['KHR_mesh_quantization'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation: center, scale: halfExtent, name: 'UnflattenModel' }],
    meshes: [{ name: 'UnflattenModel', primitives: [{ attributes, indices: indexAccessor, material: 0, mode: 4 }] }],
    materials: [material],
    buffers: [{ byteLength: binaryLength }],
    bufferViews: arrays.map((item) => ({
      buffer: 0,
      byteOffset: item.byteOffset,
      byteLength: item.byteLength,
      ...(item.target ? { target: item.target } : {})
    })),
    accessors
  };
  if (hasUVs) {
    json.samplers = [{ magFilter: 9729, minFilter: 9729, wrapS: 10497, wrapT: 10497 }];
    json.textures = [{ sampler: 0, source: 0 }];
    json.images = [{ bufferView: imageBufferView, mimeType: 'image/png' }];
  }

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

export function downloadQuantizedGLB(mesh, filename = 'unflatten-model-compact.glb') {
  const blobPromise = createQuantizedGLBBlob(mesh);
  return blobPromise.then((blob) => {
    triggerDownload(blob, filename);
    return { bytes: blob.size, vertexCount: mesh.positions.length / 3, triangleCount: mesh.indices.length / 3 };
  });
}

/** Build a native binary glTF Blob without triggering a download. */
export async function createGLBBlob(mesh, THREE, GLTFExporter) {
  const geometry = createBufferGeometry(mesh, THREE);
  const map = createTextureAtlasTexture(mesh, THREE);
  const material = new THREE.MeshStandardMaterial({
    side: THREE.DoubleSide,
    vertexColors: true, map, roughness: 0.82, metalness: 0.02
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const exporter = new GLTFExporter();
  try {
    const result = await new Promise((resolve, reject) => {
      exporter.parse(scene, resolve, reject, { binary: true, onlyVisible: true });
    });
    return new Blob([result], { type: 'model/gltf-binary' });
  } finally {
    geometry.dispose();
    material.dispose();
    if (map) map.dispose();
  }
}

/**
 * Gzip an already-created GLB Blob using the browser's native stream API.
 * This is lossless: decompressing the archive restores the exact GLB bytes.
 */
export async function createCompressedGLBBlob(glbBlob) {
  if (!(glbBlob instanceof Blob)) throw new TypeError('GLB compression requires a Blob.');
  if (typeof CompressionStream !== 'function' || typeof ReadableStream !== 'function' || typeof Response !== 'function'
    || typeof glbBlob.stream !== 'function') {
    throw new Error('This browser does not support built-in gzip export. Use Download .GLB or .OBJ.GZ instead.');
  }
  const compressedStream = glbBlob.stream().pipeThrough(new CompressionStream('gzip'));
  const blob = await new Response(compressedStream).blob();
  return {
    blob,
    bytes: blob.size,
    originalBytes: glbBlob.size,
    compressionRatio: glbBlob.size ? blob.size / glbBlob.size : 1
  };
}

export async function downloadGLB(mesh, THREE, GLTFExporter, filename = 'unflatten-model.glb') {
  const blob = await createGLBBlob(mesh, THREE, GLTFExporter);
  triggerDownload(blob, filename);
  return { bytes: blob.size, vertexCount: mesh.positions.length / 3, triangleCount: mesh.indices.length / 3 };
}

export async function downloadCompressedGLB(mesh, THREE, GLTFExporter, filename = 'unflatten-model.glb.gz') {
  const glbBlob = await createQuantizedGLBBlob(mesh);
  const compressed = await createCompressedGLBBlob(glbBlob);
  const safeFilename = filename.endsWith('.gz') ? filename : filename.endsWith('.glb') ? `${filename}.gz` : `${filename}.glb.gz`;
  triggerDownload(compressed.blob, safeFilename);
  return {
    bytes: compressed.bytes,
    originalBytes: compressed.originalBytes,
    compressionRatio: compressed.compressionRatio,
    vertexCount: mesh.positions.length / 3,
    triangleCount: mesh.indices.length / 3
  };
}
