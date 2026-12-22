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
  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCount, 3,
    'all camera-facing faces should receive source-photo UVs');
  assert.equal(result.textureAtlasDiagnostics.fallbackTriangleCount, 0);
  assert.equal(result.textureAtlas.viewCount, 4);
  assert.equal(result.indices.length, 9);
  assert.equal(result.positions.length / 3, 7,
    'same-camera vertices should be reused while shared vertices duplicate at a front/right UV seam');
  assert.equal(result.uvs.length, result.positions.length / 3 * 2,
    'UV attribute must contain exactly one pair per exported vertex, not per triangle corner');
  assert.ok([...result.uvs].every((value) => Number.isFinite(value) && value >= 0 && value <= 1),
    'all UV coordinates must be finite and remain inside the packed atlas');
  assert.ok([...result.textureColors].every((value) => value === 1),
    'photo-textured faces must not multiply the source image by old vertex colors');
  const facePatchMesh = {
    ...sourceMesh,
    faceCore: { center: [0, 0, 0], radii: [0.30, 0.30, 0.30] }
  };
  const faceAtlas = buildTemplateTextureAtlas(facePatchMesh, views, 1.8);
  assert.equal(faceAtlas.textureAtlasDiagnostics.faceDetailTriangleCount, 3,
    'the source triangles must lie inside the fitted frontal face-core patch');
  assert.ok(faceAtlas.textureAtlasDiagnostics.faceDetailSideCameraRejectedCount > 0,
    'side-profile cameras must be excluded from the frontal face-detail patch');
  assert.equal(faceAtlas.textureAtlasDiagnostics.cameraTriangleCounts[0], 2,
    'front-facing face-detail triangles must remain owned by the genuine Front camera');
  assert.equal(faceAtlas.textureAtlasDiagnostics.cameraTriangleCounts[1], 0,
    'the profile-facing face-detail triangle must not be textured by the Right camera');
  assert.equal(faceAtlas.textureAtlasDiagnostics.faceDetailFrontAssignedCount, 2);

  const crossingFaceRegion = {
    ...sourceMesh,
    positions: new Float32Array([
      0.000, 0.000, 0.000,
      0.000, 0.100, 0.000,
      0.000, 0.000, 0.100
    ]),
    normals: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]),
    colors: new Float32Array(9).fill(0.5),
    indices: new Uint32Array([0, 1, 2]),
    faceProjectionRegion: { center: [0, 0, 0], radii: [0.03, 0.03, 0.03] }
  };
  const crossingFaceAtlas = buildTemplateTextureAtlas(crossingFaceRegion, views, 1.8);
  assert.equal(crossingFaceAtlas.textureAtlasDiagnostics.faceRegionTriangleCount, 1,
    'a triangle touching the facial region at any corner or edge sample must be treated as facial');
  assert.ok(crossingFaceAtlas.textureAtlasDiagnostics.faceRegionSideCameraRejectedCount > 0,
    'a crossing triangle cannot switch to a side-profile photo merely because its centroid lies outside the face region');
  assert.equal(crossingFaceAtlas.textureAtlasDiagnostics.cameraTriangleCounts[1], 0,
    'the Right camera must never own a triangle that touches the front-owned face patch');
  assert.equal(crossingFaceAtlas.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'a profile-facing facial edge must use the local frontal color fallback rather than a second profile face');

  const lateralTempleFace = {
    positions: new Float32Array([
      0.22, -0.045, 0.025,
      0.22,  0.045, 0.025,
      0.22, -0.045, 0.115
    ]),
    normals: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0]),
    colors: new Float32Array(9).fill(0.68),
    indices: new Uint32Array([0, 1, 2]),
    faceProjectionRegion: {
      shape: 'anterior-head-face-band',
      center: [0, 0, 0.08],
      radii: [0.28, 0.16, 0.18],
      minZ: -0.05,
      maxZ: 0.20
    }
  };
  const lateralTempleAtlas = buildTemplateTextureAtlas(lateralTempleFace, views, 1.8);
  assert.equal(lateralTempleAtlas.textureAtlasDiagnostics.faceRegionTriangleCount, 1,
    'the face ownership region must include triangles on the lateral temple beyond the narrow central face ellipse');
  assert.ok(lateralTempleAtlas.textureAtlasDiagnostics.faceRegionSideCameraRejectedCount > 0,
    'the profile photo must be rejected on the lateral temple so it cannot draw a duplicate eye');
  assert.equal(lateralTempleAtlas.textureAtlasDiagnostics.cameraTriangleCounts[1], 0,
    'the Right profile camera must not own a facial triangle at the temple');
  assert.equal(lateralTempleAtlas.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'the lateral face should use bounded frontal color continuation rather than a second profile face texture');
  assert.equal(result.textureAtlas.pixels.length, result.textureAtlas.width * result.textureAtlas.height * 4);
  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCoverage, 1);
  const photoSpaceAdjustedMesh = {
    ...sourceMesh,
    positions: new Float32Array(sourceMesh.positions.map((value, index) =>
      index % 3 === 0 ? value + 0.025 : value)),
    photoProjectionPositions: sourceMesh.positions
  };
  const photoSpaceAtlas = buildTemplateTextureAtlas(photoSpaceAdjustedMesh, views, 1.8);
  assert.equal(photoSpaceAtlas.textureAtlasDiagnostics.texturedTriangleCount, 3,
    'deformed surfaces must still project using their original photo-space coordinates');
  assert.equal(photoSpaceAtlas.textureAtlasDiagnostics.projectionCoordinateSpace,
    'pre-adjustment-measured-photo-space');
  assert.ok(Math.abs(photoSpaceAtlas.positions[0] - photoSpaceAdjustedMesh.positions[0]) < 1e-8,
    'UV generation must preserve the adjusted world-space mesh positions');
  const topBottomFace = {
    // The XZ footprint is broad while Y changes only slightly, so its face
    // normal is dominated by world Y despite retaining a small horizontal tilt.
    positions: new Float32Array([
      -0.02, 0.000, 0.000,
       0.02, 0.000, 0.000,
      -0.02, 0.005, 0.040
    ]),
    normals: new Float32Array([0, -0.992, 0.124, 0, -0.992, 0.124, 0, -0.992, 0.124]),
    colors: new Float32Array(9).fill(0.42),
    indices: new Uint32Array([0, 1, 2])
  };
  const topBottomFallback = buildTemplateTextureAtlas(topBottomFace, views, 1.8);
  assert.equal(topBottomFallback.textureAtlasDiagnostics.topBottomFallbackTriangleCount, 1,
    'top/bottom-facing geometry must be classified as a top/bottom-dominant surface');
  assert.equal(topBottomFallback.textureAtlasDiagnostics.texturedTriangleCount, 0,
    'a top/bottom-dominant face must not receive a grazing horizontal-camera photograph');
  assert.equal(topBottomFallback.textureAtlasDiagnostics.fallbackTriangleCount, 1,
    'top/bottom-dominant faces must retain the neutral atlas tile and vertex-color fallback');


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

  // A small foreground occluder covers only the midpoint of the long top edge.
  // Corners and centroid remain clear, so a centroid+corner-only test would
  // incorrectly map this entire face from the hidden photograph region.
  const edgeOcclusionMesh = {
    positions: new Float32Array([
      -0.14, 0.50, 0.04, 0.00, 0.00, 0.04, 0.14, 0.50, 0.04,
      -0.07, 0.40, 0.16, 0.07, 0.40, 0.16, 0.00, 0.60, 0.16
    ]),
    normals: new Float32Array([
      0, 0, 1, 0, 0, 1, 0, 0, 1,
      0, 0, 1, 0, 0, 1, 0, 0, 1
    ]),
    colors: new Float32Array(18).fill(0.45),
    indices: new Uint32Array([0, 1, 2, 3, 4, 5])
  };
  const edgeOcclusion = buildTemplateTextureAtlas(edgeOcclusionMesh, [views[0]], 1.8);
  assert.ok(edgeOcclusion.textureAtlasDiagnostics.fallbackTriangleCount >= 1,
    'a face with an occluded edge midpoint must fall back even when all corners and centroid are visible');
  const firstTriangleIndex = edgeOcclusion.indices[0];
  const firstTriangleUv = edgeOcclusion.uvs.slice(firstTriangleIndex * 2, firstTriangleIndex * 2 + 2);
  assert.ok(Math.abs(firstTriangleUv[0] - 0.75) < 1e-6 && Math.abs(firstTriangleUv[1] - 0.5) < 1e-6,
    'the target face must use the neutral fallback tile after its edge midpoint is occluded');
  assert.ok(edgeOcclusion.textureAtlasDiagnostics.depthRejectedSampleCount >= 1,
    'edge-interior occlusion must be counted in the visibility diagnostics');

  // Portrait sources must not be squashed into a square depth map. Force a
  // smaller cap here so the aspect ratio rule is tested deterministically.
  const portraitWidth = 96, portraitHeight = 360;
  const portraitMask = new Uint8Array(portraitWidth * portraitHeight);
  const portraitPixels = new Uint8ClampedArray(portraitWidth * portraitHeight * 4);
  for (let y = 10; y <= 350; y += 1) for (let x = 28; x <= 68; x += 1) {
    const pixel = y * portraitWidth + x;
    portraitMask[pixel] = 1;
    portraitPixels.set([170, 180, 190, 255], pixel * 4);
  }
  const portraitView = {
    width: portraitWidth, height: portraitHeight, mask: portraitMask, pixels: portraitPixels,
    angleDegrees: 0, templateCenterX: 48,
    bounds: { minX: 28, maxX: 68, minY: 10, maxY: 350, width: 41, height: 341,
      centerX: 48, centerY: 180, halfHeight: 170 }
  };
  const portraitMesh = {
    positions: new Float32Array([-0.008, 0.05, 0.04, 0.00, -0.05, 0.04, 0.008, 0.05, 0.04]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    colors: new Float32Array(9).fill(0.5), indices: new Uint32Array([0, 1, 2])
  };
  const portraitAtlas = buildTemplateTextureAtlas(portraitMesh, [portraitView], 1.8, { depthBufferSize: 64 });
  const portraitBuffer = portraitAtlas.textureAtlasDiagnostics.depthBufferSizes[0];
  assert.ok(Math.abs(portraitBuffer.width / portraitBuffer.height
    - portraitWidth / portraitHeight) < 0.025,
  'camera depth buffers must preserve tall portrait aspect ratios instead of stretching them to squares');
  assert.ok(portraitBuffer.height <= 64 && portraitBuffer.width <= 64);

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
    compactGlbBytes: blob.size,
    edgeOcclusionFallbackTriangles: edgeOcclusion.textureAtlasDiagnostics.fallbackTriangleCount,
    portraitDepthBuffer: portraitBuffer.width + 'x' + portraitBuffer.height
  };
}
