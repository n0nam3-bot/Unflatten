import { createSilhouetteMask, getMaskBounds, mirrorSilhouetteView } from '../utils/image-processing.js';
import { normalizeViewAngles } from '../utils/photo-collection.js';
import { blendFacingViewColors } from '../utils/color-projection.js';
import { createProtectedNegativeSpaceMask, preserveProtectedAirChannels } from '../utils/negative-space.js';
import { isDepthCarvingWithinSafetyLimit } from './depth-fusion.js?v=0.5.6';
import { estimateTurntableDepthFusion, isVoxelOccludedByTurntableDepth } from './turntable-depth.js?v=0.5.6';
import { estimateSilhouetteCenterX, projectHeightNormalizedPoint, normalizedVolumePointToHeightUnits } from './turntable-coordinates.js?v=0.5.6';
import { createCrossViewProfileField, isHeadProfileWithinSafetyLimit } from './profile-fusion.js?v=0.5.6';

const STAGES = Object.freeze([
  { id: 'segment', label: 'Remove backgrounds' },
  { id: 'carve', label: 'Carve visual hull' },
  { id: 'mesh', label: 'Smooth surface mesh' }
]);

export function getReconstructionStages() {
  return STAGES.map((stage) => ({ ...stage }));
}

/** Keep the requested detail bounded for mobile memory and CPU budgets. */
function clampResolution(value) {
  return Math.min(128, Math.max(32, Math.floor(Number(value) || 80)));
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function report(onProgress, stage, stageProgress, overall, message) {
  if (typeof onProgress === 'function') onProgress({ stage, stageProgress, overall, message });
}

function projectedViewPixel(view, nx, ny, nz, dimensions) {
  const point = normalizedVolumePointToHeightUnits(nx, ny, nz, dimensions);
  const projected = point ? projectHeightNormalizedPoint(point, view) : null;
  if (!projected) return -1;
  const u = Math.round(projected.x);
  const v = Math.round(projected.y);
  if (u < 0 || u >= view.width || v < 0 || v >= view.height) return -1;
  return v * view.width + u;
}

function viewColorPixel(view, nx, ny, nz, dimensions) {
  const point = normalizedVolumePointToHeightUnits(nx, ny, nz, dimensions);
  const projected = point ? projectHeightNormalizedPoint(point, view) : null;
  if (!projected) return -1;
  const x = Math.round(projected.x);
  const y = Math.round(projected.y);
  // Find the nearest in-mask photo pixel instead of accepting the first
  // corner of a square search ring. This avoids a consistent directional
  // color shift at silhouette and voxel boundaries.
  let bestPixel = -1;
  let bestDistance = Infinity;
  for (let oy = -5; oy <= 5; oy += 1) {
    for (let ox = -5; ox <= 5; ox += 1) {
      const distance = ox * ox + oy * oy;
      if (distance > 25 || distance >= bestDistance) continue;
      const sx = x + ox;
      const sy = y + oy;
      if (sx < 0 || sx >= view.width || sy < 0 || sy >= view.height) continue;
      const pixel = sy * view.width + sx;
      if (!view.mask[pixel]) continue;
      bestPixel = pixel;
      bestDistance = distance;
    }
  }
  return bestPixel;
}

function viewDirection(angle) {
  return [Math.sin(angle), 0, Math.cos(angle)];
}

function registerViewBodyCenterline(view) {
  const centerX = estimateSilhouetteCenterX(view.mask, view.width, view.height, view.bounds);
  if (Number.isFinite(centerX) && view.bounds) {
    view.bounds = { ...view.bounds, centerX };
  }
  return view;
}

function clonePreparedSilhouette(prepared) {
  if (!prepared || !(prepared.mask instanceof Uint8Array) || !prepared.pixels
    || !Number.isInteger(prepared.width) || !Number.isInteger(prepared.height)
    || prepared.mask.length !== prepared.width * prepared.height
    || prepared.pixels.length !== prepared.width * prepared.height * 4) {
    throw new TypeError('A prepared photo mask is incomplete or has invalid dimensions.');
  }
  const mask = new Uint8Array(prepared.mask);
  const foregroundCount = mask.reduce((sum, value) => sum + value, 0);
  const bounds = getMaskBounds(mask, prepared.width, prepared.height);
  if (!bounds || foregroundCount < 24) {
    throw new Error('The edited mask contains too little foreground. Use Keep subject to restore the character silhouette.');
  }
  return {
    ...prepared,
    mask,
    pixels: new Uint8ClampedArray(prepared.pixels),
    foregroundCount,
    bounds
  };
}

/**
 * Choose the photo most aligned with a surface normal. For top/bottom faces
 * every horizontal camera has zero vertical alignment; use the front/back
 * portrait rather than painting those surfaces with a generic grey fallback.
 */
export function selectFacingView(views, normal) {
  let bestView = null;
  let bestFacing = -Infinity;
  let bestTieBreak = -Infinity;
  const verticalFace = Math.abs(normal[1]) > 0.5;
  const preferredAngle = normal[1] >= 0 ? 0 : 180;
  for (const view of views) {
    const direction = view.cameraDirection || viewDirection(view.angle);
    const facing = normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2];
    const angle = ((Number(view.angleDegrees ?? (view.angle * 180 / Math.PI)) % 360) + 360) % 360;
    const tieBreak = verticalFace
      ? (Math.min(Math.abs(angle - preferredAngle), 360 - Math.abs(angle - preferredAngle)) < 0.5 ? 1 : 0)
      : 0;
    if (facing > bestFacing + 1e-6
      || (Math.abs(facing - bestFacing) <= 1e-6 && tieBreak > bestTieBreak)) {
      bestFacing = facing;
      bestTieBreak = tieBreak;
      bestView = view;
    }
  }
  return bestView;
}

/** Estimate a non-cubic character envelope from the four directional silhouettes. */
export function estimateModelDimensions(views, targetHeight = 1.8) {
  const front = views.filter((view) => Math.min(Math.abs(view.angleDegrees), Math.abs(view.angleDegrees - 360), Math.abs(view.angleDegrees - 180)) < 0.5);
  const sides = views.filter((view) => Math.min(Math.abs(view.angleDegrees - 90), Math.abs(view.angleDegrees - 270)) < 0.5);
  const aspect = (items, fallback) => {
    const values = items.filter((view) => view.bounds?.height > 0).map((view) => view.bounds.width / view.bounds.height).filter(Number.isFinite);
    if (!values.length) return fallback;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  };
  const widthRatio = Math.min(1.8, Math.max(0.16, aspect(front, 0.42)));
  const depthRatio = Math.min(1.4, Math.max(0.12, aspect(sides, 0.28)));
  return {
    width: targetHeight * widthRatio,
    height: targetHeight,
    depth: targetHeight * depthRatio,
    widthToHeight: widthRatio,
    depthToHeight: depthRatio
  };
}

function gridIndex(x, y, z, resolution) {
  return x + resolution * (y + resolution * z);
}

function fieldIndex(x, y, z, size) {
  return x + size * (y + size * z);
}

/**
 * Convert the binary visual hull into a softly filtered scalar field.
 * A two-voxel zero border ensures the resulting isosurface closes around the
 * complete object instead of being clipped at the reconstruction volume edge.
 */
function createSmoothedOccupancyField(occupancy, resolution, protectedAir = null) {
  const size = resolution + 4;
  const total = size ** 3;
  let field = new Float32Array(total);
  for (let z = 0; z < resolution; z += 1) {
    for (let y = 0; y < resolution; y += 1) {
      const sourceOffset = gridIndex(0, y, z, resolution);
      const targetOffset = fieldIndex(2, y + 2, z + 2, size);
      for (let x = 0; x < resolution; x += 1) {
        field[targetOffset + x] = occupancy[sourceOffset + x] ? 1 : 0;
      }
    }
  }

  // Mild Gaussian filtering rounds voxel corners without washing away narrow
  // features as aggressively as repeated mesh-space Laplacian smoothing.
  const kernel = [0.0918, 0.2410, 0.3344, 0.2410, 0.0918];
  for (let axis = 0; axis < 3; axis += 1) {
    const filtered = new Float32Array(total);
    for (let z = 1; z < size - 1; z += 1) {
      for (let y = 1; y < size - 1; y += 1) {
        for (let x = 1; x < size - 1; x += 1) {
          const center = fieldIndex(x, y, z, size);
          let value = 0;
          for (let offset = -2; offset <= 2; offset += 1) {
            const coordinate = axis === 0 ? x : axis === 1 ? y : z;
            if (coordinate + offset < 0 || coordinate + offset >= size) continue;
            const sample = axis === 0
              ? field[center + offset]
              : axis === 1
                ? field[center + offset * size]
                : field[center + offset * size * size];
            value += sample * kernel[offset + 2];
          }
          filtered[center] = value;
        }
      }
    }
    field = filtered;
  }
  const protectedNegativeSpaceVoxelCount = protectedAir
    ? preserveProtectedAirChannels(field, size, protectedAir, resolution)
    : 0;
  return { field, size, protectedNegativeSpaceVoxelCount };
}

function normalizedFieldCoordinate(index, resolution) {
  // Field index 2 is the centre of the first source voxel.
  return -1 + ((index - 1.5) * 2) / resolution;
}

const CUBE_CORNERS = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
];
const CUBE_TETRAHEDRA = [
  [0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6],
  [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]
];

function analyzeMeshTopology(indices, vertexCount) {
  // Typed numeric sorting avoids the large per-entry overhead of a Map when
  // production meshes contain hundreds of thousands of vertices.
  const edgeKeys = new Float64Array(indices.length);
  let edgeOffset = 0;
  let degenerateTriangleCount = 0;
  const edgeKey = (a, b) => a < b ? a * vertexCount + b : b * vertexCount + a;
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index];
    const b = indices[index + 1];
    const c = indices[index + 2];
    if (a === b || b === c || c === a) degenerateTriangleCount += 1;
    edgeKeys[edgeOffset++] = edgeKey(a, b);
    edgeKeys[edgeOffset++] = edgeKey(b, c);
    edgeKeys[edgeOffset++] = edgeKey(c, a);
  }
  edgeKeys.sort();
  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  let edgeCount = 0;
  for (let index = 0; index < edgeKeys.length;) {
    let end = index + 1;
    while (end < edgeKeys.length && edgeKeys[end] === edgeKeys[index]) end += 1;
    const useCount = end - index;
    edgeCount += 1;
    if (useCount === 1) boundaryEdgeCount += 1;
    else if (useCount > 2) nonManifoldEdgeCount += 1;
    index = end;
  }
  return {
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    degenerateTriangleCount,
    edgeCount,
    watertight: boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && degenerateTriangleCount === 0
  };
}

/**
 * Extract a smooth, interpolated surface from the filtered visual-hull field.
 * Marching tetrahedra gives a continuous triangle mesh rather than exposing
 * six axis-aligned quads for every occupied voxel. It improves surface shape
 * quality but does not invent anatomy or hidden surface detail.
 */
async function createSurfaceMesh(occupancy, views, resolution, dimensions, onProgress, protectedAir = null) {
  const { field, size: fieldSize, protectedNegativeSpaceVoxelCount } = createSmoothedOccupancyField(occupancy, resolution, protectedAir);
  const isoLevel = 0.5;
  const positions = [];
  const normalSums = [];
  const indices = [];
  const edgeVertices = new Map();
  const voxelCount = occupancy.reduce((sum, value) => sum + value, 0);
  const cubeNodeIds = new Int32Array(8);
  const cubeValues = new Float32Array(8);
  const cubeX = new Int32Array(8);
  const cubeY = new Int32Array(8);
  const cubeZ = new Int32Array(8);
  const inside = new Int32Array(4);
  const outside = new Int32Array(4);
  const cubePlane = fieldSize * fieldSize;

  const getIsoVertex = (localA, localB) => {
    const nodeA = cubeNodeIds[localA];
    const nodeB = cubeNodeIds[localB];
    const low = Math.min(nodeA, nodeB);
    const high = Math.max(nodeA, nodeB);
    const key = low * field.length + high;
    const existing = edgeVertices.get(key);
    if (existing !== undefined) return existing;

    const valueA = cubeValues[localA];
    const valueB = cubeValues[localB];
    const denominator = valueB - valueA;
    const amount = Math.abs(denominator) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (isoLevel - valueA) / denominator));
    const gx = cubeX[localA] + (cubeX[localB] - cubeX[localA]) * amount;
    const gy = cubeY[localA] + (cubeY[localB] - cubeY[localA]) * amount;
    const gz = cubeZ[localA] + (cubeZ[localB] - cubeZ[localA]) * amount;
    const nx = normalizedFieldCoordinate(gx, resolution);
    const ny = normalizedFieldCoordinate(gy, resolution);
    const nz = normalizedFieldCoordinate(gz, resolution);
    const vertex = positions.length / 3;
    positions.push(nx * dimensions.width * 0.5, ny * dimensions.height * 0.5, nz * dimensions.depth * 0.5);
    normalSums.push(0, 0, 0);
    edgeVertices.set(key, vertex);
    return vertex;
  };

  const addTriangle = (a, b, c, outwardX, outwardY, outwardZ) => {
    const ax = positions[a * 3]; const ay = positions[a * 3 + 1]; const az = positions[a * 3 + 2];
    const bx = positions[b * 3]; const by = positions[b * 3 + 1]; const bz = positions[b * 3 + 2];
    const cx = positions[c * 3]; const cy = positions[c * 3 + 1]; const cz = positions[c * 3 + 2];
    let abx = bx - ax; let aby = by - ay; let abz = bz - az;
    let acx = cx - ax; let acy = cy - ay; let acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    if (nx * outwardX + ny * outwardY + nz * outwardZ < 0) {
      [b, c] = [c, b];
      nx = -nx; ny = -ny; nz = -nz;
    }
    const areaTwice = Math.hypot(nx, ny, nz);
    // Do not discard tiny but topologically necessary triangles. In narrow
    // silhouette gaps the filtered scalar field can create valid sliver faces;
    // removing them opens seams and causes the topology-safe decimator to fall
    // back to the much larger original mesh. Reject only float-precision zero.
    if (areaTwice < 1e-16) return false;
    indices.push(a, b, c);
    for (const vertex of [a, b, c]) {
      normalSums[vertex * 3] += nx;
      normalSums[vertex * 3 + 1] += ny;
      normalSums[vertex * 3 + 2] += nz;
    }
    return true;
  };

  let triangleCount = 0;
  for (let z = 1; z <= resolution + 1; z += 1) {
    for (let y = 1; y <= resolution + 1; y += 1) {
      for (let x = 1; x <= resolution + 1; x += 1) {
        let cubeInsideCount = 0;
        for (let corner = 0; corner < 8; corner += 1) {
          const cx = x + CUBE_CORNERS[corner][0];
          const cy = y + CUBE_CORNERS[corner][1];
          const cz = z + CUBE_CORNERS[corner][2];
          const node = fieldIndex(cx, cy, cz, fieldSize);
          cubeNodeIds[corner] = node;
          cubeValues[corner] = field[node];
          if (cubeValues[corner] >= isoLevel) cubeInsideCount += 1;
          cubeX[corner] = cx;
          cubeY[corner] = cy;
          cubeZ[corner] = cz;
        }
        if (cubeInsideCount === 0 || cubeInsideCount === 8) continue;

        for (const tetra of CUBE_TETRAHEDRA) {
          let insideCount = 0;
          let outsideCount = 0;
          let inX = 0; let inY = 0; let inZ = 0;
          let outX = 0; let outY = 0; let outZ = 0;
          for (const local of tetra) {
            if (cubeValues[local] >= isoLevel) {
              inside[insideCount++] = local;
              inX += cubeX[local]; inY += cubeY[local]; inZ += cubeZ[local];
            } else {
              outside[outsideCount++] = local;
              outX += cubeX[local]; outY += cubeY[local]; outZ += cubeZ[local];
            }
          }
          if (insideCount === 0 || insideCount === 4) continue;
          const inverseInside = 1 / insideCount;
          const inverseOutside = 1 / outsideCount;
          const outwardX = (outX * inverseOutside - inX * inverseInside) * dimensions.width;
          const outwardY = (outY * inverseOutside - inY * inverseInside) * dimensions.height;
          const outwardZ = (outZ * inverseOutside - inZ * inverseInside) * dimensions.depth;

          if (insideCount === 1) {
            const a = getIsoVertex(inside[0], outside[0]);
            const b = getIsoVertex(inside[0], outside[1]);
            const c = getIsoVertex(inside[0], outside[2]);
            if (addTriangle(a, b, c, outwardX, outwardY, outwardZ)) triangleCount += 1;
          } else if (insideCount === 3) {
            const a = getIsoVertex(outside[0], inside[0]);
            const b = getIsoVertex(outside[0], inside[1]);
            const c = getIsoVertex(outside[0], inside[2]);
            if (addTriangle(a, b, c, outwardX, outwardY, outwardZ)) triangleCount += 1;
          } else {
            const a = getIsoVertex(inside[0], outside[0]);
            const b = getIsoVertex(inside[0], outside[1]);
            const c = getIsoVertex(inside[1], outside[1]);
            const d = getIsoVertex(inside[1], outside[0]);
            if (addTriangle(a, b, c, outwardX, outwardY, outwardZ)) triangleCount += 1;
            if (addTriangle(a, c, d, outwardX, outwardY, outwardZ)) triangleCount += 1;
          }
        }
      }
    }
    if (z % 2 === 0 || z === resolution + 1) {
      report(onProgress, 'mesh', (z - 1) / (resolution + 1), 78 + ((z - 1) / (resolution + 1)) * 22,
        `Extracting smooth surface layer ${z - 1} of ${resolution + 1}…`);
      await yieldToBrowser();
    }
  }

  const positionArray = new Float32Array(positions);
  const indexArray = new Uint32Array(indices);
  const normalArray = new Float32Array(normalSums);
  // Release large temporary JavaScript arrays and the edge cache before the
  // topology pass; this matters on mobile browsers with constrained heaps.
  positions.length = 0;
  indices.length = 0;
  normalSums.length = 0;
  edgeVertices.clear();
  const colors = new Float32Array(positionArray.length);
  let sampledVertexCount = 0;
  for (let vertex = 0; vertex < positionArray.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const normalLength = Math.hypot(normalArray[offset], normalArray[offset + 1], normalArray[offset + 2]);
    const normal = normalLength > 1e-10
      ? [normalArray[offset] / normalLength, normalArray[offset + 1] / normalLength, normalArray[offset + 2] / normalLength]
      : [0, 0, 1];
    const nx = positionArray[offset] / (dimensions.width * 0.5);
    const ny = positionArray[offset + 1] / (dimensions.height * 0.5);
    const nz = positionArray[offset + 2] / (dimensions.depth * 0.5);
    const sampleColorPixel = (view, x, y, z) => viewColorPixel(view, x, y, z, dimensions);
    const blended = blendFacingViewColors(views, normal, nx, ny, nz, sampleColorPixel);
    if (blended) {
      colors[offset] = blended.color[0];
      colors[offset + 1] = blended.color[1];
      colors[offset + 2] = blended.color[2];
      sampledVertexCount += 1;
    } else {
      // Up/down-facing surfaces have no horizontal camera with a positive
      // facing weight. Preserve the established real front/back fallback.
      const facingView = selectFacingView(views, normal);
      const pixel = facingView ? viewColorPixel(facingView, nx, ny, nz, dimensions) : -1;
      if (pixel >= 0) {
        const sourceOffset = pixel * 4;
        colors[offset] = facingView.pixels[sourceOffset] / 255;
        colors[offset + 1] = facingView.pixels[sourceOffset + 1] / 255;
        colors[offset + 2] = facingView.pixels[sourceOffset + 2] / 255;
        sampledVertexCount += 1;
      } else {
        colors[offset] = 0.62;
        colors[offset + 1] = 0.66;
        colors[offset + 2] = 0.72;
      }
    }
  }
  const topology = analyzeMeshTopology(indexArray, positionArray.length / 3);
  return {
    positions: positionArray,
    colors,
    indices: indexArray,
    voxelCount,
    vertexCount: positionArray.length / 3,
    faceCount: triangleCount,
    resolution,
    dimensions,
    smoothingIterations: 0,
    surfaceMethod: 'gaussian-isosurface-marching-tetrahedra',
    surfaceDiagnostics: {
      ...topology,
      sampledColorVertexCount: sampledVertexCount,
      protectedNegativeSpaceVoxelCount,
      protectedNegativeSpacePixelCount: views.reduce((sum, view) => sum + (view.negativeSpacePixelCount || 0), 0),
      negativeSpaceCandidatePixelCount: views.reduce((sum, view) => sum + (view.negativeSpaceCandidatePixelCount || 0), 0),
      rejectedNegativeSpacePixelCount: views.reduce((sum, view) => sum + (view.negativeSpaceRejectedPixelCount || 0), 0),
      colorCoverage: positionArray.length ? sampledVertexCount / (positionArray.length / 3) : 0
    }
  };
}

/**
 * Browser-side visual-hull reconstruction for directional turntable photos.
 * It improves geometric sampling, but remains a silhouette intersection and
 * does not infer anatomy or unseen concave detail.
 */
export async function reconstructFromImages(images, options = {}) {
  if (!Array.isArray(images) || images.length < 2 || images.length > 8) {
    throw new Error('Choose between 2 and 8 photos of the same object.');
  }
  const resolution = clampResolution(options.resolution ?? 64);
  const maskSize = Math.min(512, Math.max(256, Math.round(resolution * 5)));
  const viewAngles = normalizeViewAngles(images.length, options.viewAngles);
  const mirrorDescriptors = Array.isArray(options.mirroredViews) ? options.mirroredViews : [];
  if (images.length + mirrorDescriptors.length > 8) throw new RangeError('No more than 8 effective views can be reconstructed.');

  report(options.onProgress, 'segment', 0, 0, 'Removing photo backgrounds and preparing silhouettes…');
  const views = [];
  try {
    for (let index = 0; index < images.length; index += 1) {
      const prepared = options.preparedViews?.[index];
      const silhouette = prepared
        ? clonePreparedSilhouette(prepared)
        : createSilhouetteMask(images[index], {
          size: maskSize,
          threshold: options.backgroundThreshold ?? 52
        });
      const view = {
        index,
        sourceIndex: index,
        mirrored: false,
        angle: (viewAngles[index] * Math.PI) / 180,
        angleDegrees: viewAngles[index],
        cameraDirection: viewDirection((viewAngles[index] * Math.PI) / 180),
        ...silhouette
      };
      registerViewBodyCenterline(view);
      if (view.foregroundCount < 24) {
        throw new Error(`Photo ${index + 1} has too little foreground after automatic background removal. Check the framing and lighting around the subject.`);
      }
      const negativeSpace = createProtectedNegativeSpaceMask(view.mask, view.width, view.height);
      view.negativeSpaceMask = negativeSpace.mask;
      view.negativeSpacePixelCount = negativeSpace.pixelCount;
      view.negativeSpaceCandidatePixelCount = negativeSpace.rawCandidatePixelCount;
      view.negativeSpaceRejectedPixelCount = negativeSpace.rejectedCandidatePixelCount;
      views.push(view);
      const cleanup = view.cleanup;
      const cleanupNote = cleanup.removedPixelCount || cleanup.filledHolePixels
        ? ` Cleaned ${cleanup.removedPixelCount} stray pixels and filled ${cleanup.filledHolePixels} tiny holes.` : '';
      report(options.onProgress, 'segment', (index + 1) / (images.length + mirrorDescriptors.length),
        ((index + 1) / (images.length + mirrorDescriptors.length)) * 18,
        `Removing background from photo ${index + 1} of ${images.length}…${cleanupNote}`);
      await yieldToBrowser();
    }

    for (let index = 0; index < mirrorDescriptors.length; index += 1) {
      const descriptor = mirrorDescriptors[index];
      if (!Number.isInteger(descriptor.sourceIndex) || descriptor.sourceIndex < 0 || descriptor.sourceIndex >= images.length) {
        throw new RangeError('A mirrored side view refers to an unavailable source photo.');
      }
      const angleDegrees = ((Number(descriptor.angle) % 360) + 360) % 360;
      const sourceView = views[descriptor.sourceIndex];
      const silhouette = descriptor.flipX === false
        ? clonePreparedSilhouette(sourceView)
        : mirrorSilhouetteView(sourceView);
      const view = {
        ...silhouette,
        index: views.length,
        sourceIndex: descriptor.sourceIndex,
        mirrored: true,
        direction: descriptor.direction || 'opposite side',
        angle: (angleDegrees * Math.PI) / 180,
        angleDegrees,
        cameraDirection: viewDirection((angleDegrees * Math.PI) / 180)
      };
      registerViewBodyCenterline(view);
      if (view.foregroundCount < 24) throw new Error('The mirrored side view could not produce a foreground silhouette.');
      const negativeSpace = createProtectedNegativeSpaceMask(view.mask, view.width, view.height);
      view.negativeSpaceMask = negativeSpace.mask;
      view.negativeSpacePixelCount = negativeSpace.pixelCount;
      view.negativeSpaceCandidatePixelCount = negativeSpace.rawCandidatePixelCount;
      view.negativeSpaceRejectedPixelCount = negativeSpace.rejectedCandidatePixelCount;
      views.push(view);
      report(options.onProgress, 'segment', (images.length + index + 1) / (images.length + mirrorDescriptors.length),
        ((images.length + index + 1) / (images.length + mirrorDescriptors.length)) * 18,
        `Mirrored the supplied side photo into the missing ${view.direction} view.`);
      await yieldToBrowser();
    }

    const dimensions = estimateModelDimensions(views);
    const profileFusion = createCrossViewProfileField(views, dimensions, resolution, options.profileFusionOptions);
    let profileFusionStatus = profileFusion;
    const depthFusion = await estimateTurntableDepthFusion(views, dimensions, {
      featuresByView: options.cameraGeometry?.detectedFeatures,
      maxFeatures: options.depthFeatureOptions?.maxFeatures ?? 360,
      featureThreshold: options.depthFeatureOptions?.threshold ?? 12,
      minimumPairMatches: options.depthFeatureOptions?.minimumPairMatches ?? 6,
      minimumTotalSamples: options.depthFeatureOptions?.minimumTotalSamples ?? 24,
      matchOptions: options.depthFeatureOptions?.matchOptions,
      mapOptions: options.depthFeatureOptions?.mapOptions,
      onProgress: ({ overall, message }) => report(options.onProgress, 'carve', overall * 0.08, 18 + overall * 5, message)
    });
    const volumeSize = resolution ** 3;
    const occupancy = new Uint8Array(volumeSize);
    const silhouetteOccupancy = depthFusion.active ? new Uint8Array(volumeSize) : null;
    const profileFallbackOccupancy = profileFusion.active ? new Uint8Array(volumeSize) : null;
    const protectedAir = new Uint8Array(volumeSize);
    const profilePixelBuffer = profileFusion.active ? new Int32Array(views.length) : null;
    const profileInsideBuffer = profileFusion.active ? new Uint8Array(views.length) : null;
    let depthCarvedVoxelCount = 0;
    let headProfileVoxelCount = 0;
    let rawHullVoxelCount = 0;
    let occupiedCount = 0;
    report(options.onProgress, 'carve', 0, 18, `Carving ${views.length} directional silhouettes into the shared volume…`);

    for (let z = 0; z < resolution; z += 1) {
      const nz = ((z + 0.5) / resolution) * 2 - 1;
      for (let y = 0; y < resolution; y += 1) {
        const ny = ((y + 0.5) / resolution) * 2 - 1;
        for (let x = 0; x < resolution; x += 1) {
          const nx = ((x + 0.5) / resolution) * 2 - 1;
          const modelX = nx * dimensions.width / dimensions.height;
          const modelY = ny;
          const modelZ = nz * dimensions.depth / dimensions.height;
          const profileDistance = profileFusion.active
            ? profileFusion.evaluateInto(modelX, modelY, modelZ, profilePixelBuffer, profileInsideBuffer)
            : Infinity;
          let insideEveryView = true;
          let negativeSpaceVotes = 0;
          let exactInside = true;
          for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
            const view = views[viewIndex];
            const pixel = profileFusion.active ? profilePixelBuffer[viewIndex] : projectedViewPixel(view, nx, ny, nz, dimensions);
            const rawInside = profileFusion.active ? profileInsideBuffer[viewIndex] !== 0 : pixel >= 0 && Boolean(view.mask[pixel]);
            if (!rawInside) exactInside = false;
            if (!rawInside) {
              insideEveryView = false;
              if (!view.mirrored && pixel >= 0 && view.negativeSpaceMask?.[pixel]) negativeSpaceVotes += 1;
            }
          }
          const voxel = gridIndex(x, y, z, resolution);
          if (profileFallbackOccupancy && exactInside) {
            profileFallbackOccupancy[voxel] = 1;
            rawHullVoxelCount += 1;
          }
          // First form the exact common silhouette hull. Then apply the
          // deliberately limited head-only cross-section prior. Torso, arms,
          // skirt, and legs must remain on their original silhouette/depth hull
          // until component-aware correspondences exist for those regions.
          if (exactInside && profileFusion.active && Number.isFinite(profileDistance) && profileDistance < -1e-6) {
            insideEveryView = false;
            headProfileVoxelCount += 1;
          }
          if (insideEveryView && silhouetteOccupancy) silhouetteOccupancy[voxel] = 1;
          if (insideEveryView && depthFusion.active) {
            const modelPoint = [modelX * dimensions.height * 0.5, modelY * dimensions.height * 0.5, modelZ * dimensions.height * 0.5];
            if (isVoxelOccludedByTurntableDepth(modelPoint, depthFusion)) {
              insideEveryView = false;
              depthCarvedVoxelCount += 1;
            }
          }
          if (insideEveryView) {
            occupancy[voxel] = 1;
            occupiedCount += 1;
          } else if (negativeSpaceVotes >= 2) {
            // A single silhouette's narrow gap may be a matte seam or a 2D
            // illustration artifact. Require a second independent view before
            // extending it through the volume as a protected air channel.
            protectedAir[voxel] = 1;
          }
        }
      }
      if (z % 2 === 0 || z === resolution - 1) {
        report(options.onProgress, 'carve', (z + 1) / resolution, 18 + ((z + 1) / resolution) * 60,
          `Carving volume layer ${z + 1} of ${resolution}…`);
        await yieldToBrowser();
      }
    }

    let depthFusionStatus = depthFusion;
    // Guard against another broad shape regression. Head-only profile trimming
    // may remove at most 10% of the raw silhouette volume; beyond that, restore
    // the exact hull and disable depth carving for this run rather than combine
    // two geometry edits whose coordinate support no longer agrees.
    if (profileFusionStatus.active
      && !isHeadProfileWithinSafetyLimit(rawHullVoxelCount, headProfileVoxelCount, 0.10)
      && profileFallbackOccupancy) {
      occupancy.set(profileFallbackOccupancy);
      occupiedCount = rawHullVoxelCount;
      profileFusionStatus = { ...profileFusion, active: false, reason: 'Head profile trimming exceeded the 10% volume-change safety limit; the exact silhouette hull was restored.' };
      depthFusionStatus = { ...depthFusion, active: false, reason: 'Depth carving was withheld because the head profile exceeded its geometry safety limit; the exact silhouette hull was restored.' };
      headProfileVoxelCount = 0;
      depthCarvedVoxelCount = 0;
    }
    const silhouetteOccupiedCount = silhouetteOccupancy
      ? silhouetteOccupancy.reduce((sum, value) => sum + value, 0)
      : occupiedCount;
    if (depthFusionStatus.active && silhouetteOccupancy
      && !isDepthCarvingWithinSafetyLimit(silhouetteOccupiedCount, occupiedCount)) {
      occupancy.set(silhouetteOccupancy);
      occupiedCount = silhouetteOccupiedCount;
      depthFusionStatus = { ...depthFusion, active: false, reason: 'Depth carving removed more than 45% of the original silhouette volume; the original silhouette volume was restored.' };
    }
    if (profileFusionStatus.active && headProfileVoxelCount === 0) {
      profileFusionStatus = { ...profileFusion, active: false, reason: 'No head-band cross-section voxels changed at this resolution; the exact silhouette intersection was retained.' };
    }
    if (occupiedCount < 12 && profileFusionStatus.active && profileFallbackOccupancy) {
      occupancy.set(profileFallbackOccupancy);
      occupiedCount = profileFallbackOccupancy.reduce((sum, value) => sum + value, 0);
      profileFusionStatus = { ...profileFusion, active: false, reason: 'Head-only cross-sections left too little stable volume; the exact silhouette intersection was restored.' };
    }
    if (occupiedCount < 12) {
      throw new Error('The photos did not produce a usable shared silhouette. Check direction assignments and use consistent framing.');
    }

    let mesh = await createSurfaceMesh(occupancy, views, resolution, dimensions, options.onProgress, protectedAir);
    if (depthFusionStatus.active && (!mesh.indices.length || !mesh.surfaceDiagnostics.watertight) && silhouetteOccupancy) {
      occupancy.set(silhouetteOccupancy);
      occupiedCount = silhouetteOccupancy.reduce((sum, value) => sum + value, 0);
      depthFusionStatus = { ...depthFusion, active: false, reason: 'Depth carving damaged mesh topology; the head-only cross-section surface was restored.' };
      mesh = await createSurfaceMesh(occupancy, views, resolution, dimensions, options.onProgress, protectedAir);
    }
    if (profileFusionStatus.active && (!mesh.indices.length || !mesh.surfaceDiagnostics.watertight) && profileFallbackOccupancy) {
      occupancy.set(profileFallbackOccupancy);
      occupiedCount = profileFallbackOccupancy.reduce((sum, value) => sum + value, 0);
      profileFusionStatus = { ...profileFusion, active: false, reason: 'Head-only cross-section fusion did not produce a watertight surface; the exact silhouette intersection was restored.' };
      if (depthFusionStatus.active) {
        depthFusionStatus = { ...depthFusionStatus, active: false, reason: 'Depth carving was withheld because cross-section topology failed; the exact silhouette hull was restored.' };
        depthCarvedVoxelCount = 0;
      }
      mesh = await createSurfaceMesh(occupancy, views, resolution, dimensions, options.onProgress, protectedAir);
    }
    if (!mesh.indices.length) throw new Error('No visible surface could be generated from these photos.');
    mesh.depthFusion = {
      active: depthFusionStatus.active,
      reason: depthFusionStatus.reason,
      sampleCount: depthFusionStatus.sampleCount,
      densePixelCount: depthFusionStatus.densePixelCount,
      supportedViewCount: depthFusionStatus.supportedViewCount,
      acceptedPairCount: depthFusionStatus.acceptedPairCount || 0,
      candidatePairCount: depthFusionStatus.candidatePairCount || 0,
      carvedVoxelCount: depthFusionStatus.active ? depthCarvedVoxelCount : 0,
      poseRotationErrorDegrees: depthFusionStatus.poseRotationErrorDegrees ?? null,
      poseTranslationErrorDegrees: depthFusionStatus.poseTranslationErrorDegrees ?? null,
      pairDiagnostics: depthFusionStatus.pairDiagnostics || []
    };
    mesh.profileFusion = {
      active: profileFusionStatus.active,
      reason: profileFusionStatus.reason || null,
      mode: profileFusionStatus.mode || null,
      viewCount: profileFusionStatus.viewCount || 0,
      frontBackViewCount: profileFusionStatus.frontBackViewCount || 0,
      leftRightViewCount: profileFusionStatus.leftRightViewCount || 0,
      diagonalViewCount: profileFusionStatus.diagonalViewCount || 0,
      validFrontProfileRows: profileFusionStatus.validFrontProfileRows || 0,
      validSideProfileRows: profileFusionStatus.validSideProfileRows || 0,
      shapedVoxelCount: profileFusionStatus.active ? headProfileVoxelCount : 0,
      region: 'head-and-face-only',
      headMinimumModelY: profileFusionStatus.headMinimumModelY ?? 0.42,
      shapePower: profileFusionStatus.shapePower ?? 2.8,
      rawHullVoxelCount
    };
    mesh.surfaceDiagnostics.depthFusionActive = depthFusionStatus.active;
    mesh.surfaceDiagnostics.profileFusionActive = profileFusionStatus.active;
    mesh.surfaceDiagnostics.profileFusionShapedVoxelCount = mesh.profileFusion.shapedVoxelCount;
    mesh.surfaceDiagnostics.depthSampleCount = depthFusionStatus.sampleCount;
    mesh.surfaceDiagnostics.depthSupportedViewCount = depthFusionStatus.supportedViewCount;
    report(options.onProgress, 'complete', 1, 100, 'Model ready. You can orbit and export it now.');
    return {
      ...mesh,
      viewCount: images.length,
      effectiveViewCount: views.length,
      viewAngles: [...viewAngles],
      mirroredViews: views.filter((view) => view.mirrored).map((view) => ({
        sourceIndex: view.sourceIndex,
        direction: view.direction,
        angleDegrees: view.angleDegrees
      })),
      reconstructionMethod: profileFusionStatus.active && depthFusionStatus.active
        ? 'head-only-superellipse-hull-with-orthographic-turntable-depth'
        : profileFusionStatus.active ? 'head-only-superellipse-hull'
          : depthFusionStatus.active ? 'directional-visual-hull-with-orthographic-turntable-depth' : 'directional-turntable-visual-hull',
      depthFusion: mesh.depthFusion,
      profileFusion: mesh.profileFusion,
      dimensions,
      silhouetteCleanup: views.map((view, index) => ({
        view: index + 1,
        mirrored: view.mirrored,
        direction: view.direction || null,
        ...view.cleanup
      })),
      limitations: [
        'Orthographic turntable depth uses the assigned cardinal azimuths and registered silhouette bounds; perspective/elevation calibration is not estimated.',
        'When one side profile is missing, its silhouette is mirrored from the supplied opposite-side photo.',
        'Automatic segmentation is edge-aware color processing, not semantic person recognition or hair matting.',
        'Head-only cross-section shaping is a conservative silhouette prior; torso, arms, skirt, and legs remain hull-derived until component-aware cross-view tracking is available.',
        'The visual hull cannot recover concave details hidden from every silhouette or infer anatomy that is not observable in the supplied views.',
        depthFusionStatus.active
          ? 'Orthographic turntable depth constraints were fused only where multiple real cardinal-view pairs passed same-height landmark checks; uncovered regions remain silhouette-hull estimates.'
          : `Semi-dense stereo depth fusion was withheld: ${depthFusion.reason}`
      ]
    };
  } catch (error) {
    report(options.onProgress, 'error', 0, 0, error.message || 'Reconstruction failed.');
    throw error;
  }
}
