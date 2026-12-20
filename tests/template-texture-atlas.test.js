import assert from 'node:assert/strict';
import { buildTemplateTextureAtlas } from '../src/core/template-fitting.js';
import { createBufferGeometry, createGLBBlob, createQuantizedGLBBlob, createTextureAtlasTexture, optimizeMeshForExport } from '../src/utils/mesh-exporters.js';

function makeView(angleDegrees, color) {
  const width = 128, height = 160;
  const mask = new Uint8Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const top = 8, bottom = 151;
  for (let y = top; y <= bottom; y += 1) {
    const t = (y - top) / (bottom - top);
    const radius = Math.max(8, Math.round(10 + 5 * Math.sin(Math.PI * t)));
    for (let x = 64 - radius; x <= 64 + radius; x += 1) {
      const pixel = y * width + x;
      mask[pixel] = 1;
      pixels.set([...color, 255], pixel * 4);
    }
  }
  return {
    width, height, mask, pixels, angleDegrees, templateCenterX: 64,
    bounds: { minX: 48, maxX: 80, minY: top, maxY: bottom,
      width: 33, height: bottom - top + 1, centerX: 64 }
  };
}

function fakeThree() {
  class BufferAttribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; } }
  class BufferGeometry {
    constructor() { this.attributes = {}; }
    setAttribute(name, attribute) { this.attributes[name] = attribute; }
    setIndex(attribute) { this.index = attribute; }
    computeVertexNormals() { this.computedNormals = true; }
    computeBoundingSphere() { this.computedBounds = true; }
    dispose() { this.disposed = true; }
  }
  class CanvasTexture {
    constructor(image) { this.image = image; this.disposed = false; }
    dispose() { this.disposed = true; }
  }
  class MeshStandardMaterial {
    constructor(parameters) { Object.assign(this, parameters); this.disposed = false; }
    dispose() { this.disposed = true; }
  }
  class Scene {
    constructor() { this.children = []; }
    add(object) { this.children.push(object); }
  }
  class Mesh {
    constructor(geometry, material) { this.geometry = geometry; this.material = material; }
  }
  return { BufferAttribute, BufferGeometry, CanvasTexture, MeshStandardMaterial, Scene, Mesh, SRGBColorSpace: 'srgb' };
}

function parseGlb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67, 'compact export must contain the GLB magic');
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(bytes.slice(20, 20 + jsonLength)).trim());
  const binaryHeader = 20 + jsonLength;
  const binaryLength = view.getUint32(binaryHeader, true);
  const binaryOffset = binaryHeader + 8;
  return { json, binary: bytes.slice(binaryOffset, binaryOffset + binaryLength) };
}

export async function runTextureAtlasTests() {
  const views = [
    makeView(0, [220, 40, 40]), makeView(90, [40, 220, 40]),
    makeView(180, [40, 40, 220]), makeView(270, [220, 220, 40])
  ];
  const sourceMesh = {
    // The first triangle faces Front (+Z); the adjacent triangle faces mostly
    // Right (+X). They share an edge, so correct atlas mapping must split that
    // edge's vertices into independent UV copies for the two photo tiles.
    positions: new Float32Array([
      -0.01, 0.05, 0.04,
       0.00, -0.05, 0.04,
       0.01, 0.05, 0.04,
       0.01, 0.05, -0.06,
       0.02, -0.05, 0.04
    ]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1]),
    colors: new Float32Array([0.4, 0.5, 0.6, 0.4, 0.5, 0.6, 0.4, 0.5, 0.6, 0.4, 0.5, 0.6, 0.4, 0.5, 0.6]),
    indices: new Uint32Array([0, 1, 2, 0, 1, 3, 0, 4, 2])
  };
  const result = buildTemplateTextureAtlas(sourceMesh, views, 1.8);
  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCount, 2,
    'only camera-facing triangles that are also frontmost may receive source-photo UVs');
  assert.equal(result.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'a triangle that overlaps a nearer surface in the right-camera projection must use the neutral fallback tile');
  assert.equal(result.textureAtlas.viewCount, 4);
  assert.equal(result.indices.length, 9);
  assert.equal(result.positions.length / 3, 9,
    'visible camera faces and the neutral fallback tile must retain separate UV-seam vertex copies');
  assert.equal(result.uvs.length, result.positions.length / 3 * 2,
    'UV attribute must contain exactly one pair per exported vertex, not per triangle corner');
  assert.ok([...result.uvs].every((value) => Number.isFinite(value) && value >= 0 && value <= 1),
    'all UV coordinates must be finite and remain inside the packed atlas');
  assert.ok([...result.textureColors].some((value) => value === 1)
    && [...result.textureColors].some((value) => value !== 1),
  'photo-textured faces must use white multipliers while hidden fallback faces retain original sRGB vertex colors');
  assert.equal(result.textureAtlas.pixels.length, result.textureAtlas.width * result.textureAtlas.height * 4);
  assert.ok(Math.abs(result.textureAtlasDiagnostics.texturedTriangleCoverage - 2 / 3) < 1e-6,
    'the atlas coverage must report only the two genuinely frontmost camera-facing triangles');

  const unsupported = buildTemplateTextureAtlas(sourceMesh,
    views.map((view) => ({ ...view, mask: new Uint8Array(view.mask.length) })), 1.8);
  assert.equal(unsupported.textureAtlasDiagnostics.texturedTriangleCount, 0);
  assert.equal(unsupported.textureAtlasDiagnostics.fallbackTriangleCount, 3);
  assert.ok([...unsupported.textureColors].every((value, index) => value === unsupported.colors[index]),
    'fallback faces must retain original sRGB vertex colors');

  // Two camera-facing layers overlap at exactly the same image coordinates.
  // Foreground-mask containment alone accepts both; the z-buffer must keep
  // the nearer triangle textured and send the hidden triangle to the safe tile.
  const overlappingLayers = {
    positions: new Float32Array([
      -0.035, 0.055, 0.18, 0.000, -0.055, 0.18, 0.035, 0.055, 0.18,
      -0.035, 0.055, -0.18, 0.000, -0.055, -0.18, 0.035, 0.055, -0.18
    ]),
    normals: new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 0, 1, 0, 0, 1, 0, 0, 1
    ]),
    colors: new Float32Array(18).fill(0.5),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5])
  };
  const visibilityResult = buildTemplateTextureAtlas(overlappingLayers, [views[0]], 1.8);
  assert.equal(visibilityResult.textureAtlasDiagnostics.texturedTriangleCount, 1,
    'only the frontmost camera-facing layer may receive photo UVs');
  assert.equal(visibilityResult.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'occluded triangles must use the neutral fallback tile');

  const geometry = createBufferGeometry(result, fakeThree());
  assert.ok(geometry.attributes.uv, 'Three.js preview geometry must receive UV coordinates');
  assert.equal(geometry.attributes.uv.itemSize, 2);
  assert.equal(geometry.attributes.normal.itemSize, 3, 'UV seam copies must preserve smooth normals');
  assert.equal(geometry.attributes.color.array[0], 1, 'photo render colors must be neutral white');
  const previousDocument = globalThis.document;
  const disposedTextures = [];
  let copiedAtlas = null;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            createImageData(width, height) {
              return { width, height, data: new Uint8ClampedArray(width * height * 4) };
            },
            putImageData(imageData) { copiedAtlas = imageData; }
          };
        }
      };
    }
  };
  try {
    const THREE = fakeThree();
    const texture = createTextureAtlasTexture(result, THREE);
    assert.equal(texture.flipY, false, 'atlas UVs must use the explicit top-left image origin');
    assert.equal(texture.colorSpace, 'srgb', 'photo pixels must be sampled as sRGB');
    assert.equal(texture.needsUpdate, true);
    assert.deepEqual([...copiedAtlas.data], [...result.textureAtlas.pixels],
      'browser texture creation must copy the entire packed atlas pixel buffer');

    class FakeGLTFExporter {
      parse(scene, onDone, onError, options) {
        try {
          assert.equal(options.binary, true);
          assert.ok(scene.children[0].material.map,
            'standard GLB material must include the UV atlas texture');
          assert.ok(scene.children[0].geometry.attributes.uv,
            'standard GLB geometry must include TEXCOORD data');
          disposedTextures.push(scene.children[0].material.map);
          onDone(Uint8Array.from([0x67, 0x6c, 0x54, 0x46]));
        } catch (error) { onError(error); }
      }
    }
    const standardGlb = await createGLBBlob(result, THREE, FakeGLTFExporter);
    assert.equal(standardGlb.type, 'model/gltf-binary');
    assert.equal(disposedTextures[0].disposed, true,
      'standard GLB export must release its temporary canvas texture after encoding');
    assert.equal(texture.disposed, false, 'the separately owned preview texture remains live');
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
  const optimized = optimizeMeshForExport(result);
  assert.equal(optimized.exportOptimization.reason, 'uv-texture-atlas-preservation',
    'spatial clustering must not destroy per-face UV/photo assignments');

  const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const blob = await createQuantizedGLBBlob(result, { textureImageBytes: png });
  const { json, binary } = parseGlb(new Uint8Array(await blob.arrayBuffer()));
  const primitive = json.meshes[0].primitives[0];
  assert.ok(Number.isInteger(primitive.attributes.TEXCOORD_0), 'compact GLB must export TEXCOORD_0');
  assert.ok(json.materials[0].pbrMetallicRoughness.baseColorTexture,
    'compact GLB material must reference the embedded photo texture');
  assert.equal(json.images[0].mimeType, 'image/png');
  const imageView = json.bufferViews[json.images[0].bufferView];
  assert.equal(imageView.byteLength, png.length,
    'the atlas PNG must be embedded inside the GLB binary chunk');
  assert.deepEqual([...binary.slice(imageView.byteOffset, imageView.byteOffset + imageView.byteLength)], [...png],
    'the PNG bytes must survive compact GLB packing unchanged');
  assert.equal(json.accessors[primitive.attributes.TEXCOORD_0].type, 'VEC2');

  return {
    views: views.length,
    atlas: `${result.textureAtlas.width}x${result.textureAtlas.height}`,
    texturedTriangles: result.textureAtlasDiagnostics.texturedTriangleCount,
    exportedVertices: result.positions.length / 3,
    embeddedPngBytes: png.length,
    compactGlbBytes: blob.size
  };
}
