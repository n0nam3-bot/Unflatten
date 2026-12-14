import { createSilhouetteMask, getMaskBounds, mirrorSilhouetteView } from '../utils/image-processing.js';
import { normalizeViewAngles } from '../utils/photo-collection.js';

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

function viewPixel(view, nx, ny, nz, angle) {
  const projectedX = nx * Math.cos(angle) + nz * Math.sin(angle);
  const bounds = view.bounds || {
    centerX: (view.width - 1) * 0.5,
    centerY: (view.height - 1) * 0.5,
    halfWidth: (view.width - 1) * 0.5,
    halfHeight: (view.height - 1) * 0.5
  };
  const u = Math.round(bounds.centerX + projectedX * bounds.halfWidth);
  const v = Math.round(bounds.centerY - ny * bounds.halfHeight);
  if (u < 0 || u >= view.width || v < 0 || v >= view.height) return -1;
  const index = v * view.width + u;
  return view.mask[index] ? index : -1;
}

function viewColorPixel(view, nx, ny, nz) {
  const projectedX = nx * Math.cos(view.angle) + nz * Math.sin(view.angle);
  const bounds = view.bounds;
  const centerX = bounds?.centerX ?? (view.width - 1) * 0.5;
  const centerY = bounds?.centerY ?? (view.height - 1) * 0.5;
  const halfWidth = bounds?.halfWidth ?? (view.width - 1) * 0.5;
  const halfHeight = bounds?.halfHeight ?? (view.height - 1) * 0.5;
  const x = Math.round(centerX + projectedX * halfWidth);
  const y = Math.round(centerY - ny * halfHeight);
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

const FACE_DEFINITIONS = [
  { neighbor: [1, 0, 0], corners: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { neighbor: [-1, 0, 0], corners: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { neighbor: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]] },
  { neighbor: [0, -1, 0], corners: [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]] },
  { neighbor: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { neighbor: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] }
];

function gridIndex(x, y, z, resolution) {
  return x + resolution * (y + resolution * z);
}

/** Taubin smoothing softens voxel stair-steps while counteracting Laplacian shrinkage. */
function smoothSurfacePositions(positions, indices, iterations = 3, lambda = 0.34, mu = -0.36) {
  const vertexCount = positions.length / 3;
  if (vertexCount < 4 || !indices.length) return;
  const neighbors = Array.from({ length: vertexCount }, () => new Set());
  const connect = (a, b) => {
    if (a !== b) {
      neighbors[a].add(b);
      neighbors[b].add(a);
    }
  };
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index];
    const b = indices[index + 1];
    const c = indices[index + 2];
    connect(a, b);
    connect(b, c);
    connect(c, a);
  }

  let current = new Float32Array(positions);
  let next = new Float32Array(positions.length);
  const relax = (factor) => {
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const linked = neighbors[vertex];
      const offset = vertex * 3;
      if (linked.size < 3) {
        next[offset] = current[offset];
        next[offset + 1] = current[offset + 1];
        next[offset + 2] = current[offset + 2];
        continue;
      }
      let x = 0;
      let y = 0;
      let z = 0;
      for (const neighbor of linked) {
        const neighborOffset = neighbor * 3;
        x += current[neighborOffset];
        y += current[neighborOffset + 1];
        z += current[neighborOffset + 2];
      }
      const inverseCount = 1 / linked.size;
      next[offset] = current[offset] + (x * inverseCount - current[offset]) * factor;
      next[offset + 1] = current[offset + 1] + (y * inverseCount - current[offset + 1]) * factor;
      next[offset + 2] = current[offset + 2] + (z * inverseCount - current[offset + 2]) * factor;
    }
    [current, next] = [next, current];
  };
  for (let pass = 0; pass < iterations; pass += 1) {
    relax(lambda);
    relax(mu);
  }
  positions.set(current);
}

async function createSurfaceMesh(occupancy, views, resolution, dimensions, onProgress) {
  const positions = [];
  const colorSums = [];
  const colorWeights = [];
  const indices = [];
  let exposedFaces = 0;
  const vertexLookup = new Map();
  const voxelCount = occupancy.reduce((sum, value) => sum + value, 0);
  const step = 1 / resolution;

  const getVertexIndex = (gx, gy, gz) => {
    const key = `${gx},${gy},${gz}`;
    const existing = vertexLookup.get(key);
    if (existing !== undefined) return existing;
    const vertexIndex = positions.length / 3;
    positions.push(
      -dimensions.width * 0.5 + gx * step * dimensions.width,
      -dimensions.height * 0.5 + gy * step * dimensions.height,
      -dimensions.depth * 0.5 + gz * step * dimensions.depth
    );
    colorSums.push(0, 0, 0);
    colorWeights.push(0);
    vertexLookup.set(key, vertexIndex);
    return vertexIndex;
  };

  const addViewColor = (vertexIndex, gx, gy, gz, view) => {
    const nx = (gx / resolution) * 2 - 1;
    const ny = (gy / resolution) * 2 - 1;
    const nz = (gz / resolution) * 2 - 1;
    const pixel = viewColorPixel(view, nx, ny, nz);
    if (pixel < 0) return;
    const sourceOffset = pixel * 4;
    const colorOffset = vertexIndex * 3;
    // Keep source colors in sRGB here. The viewer/GLB path converts to linear;
    // the OBJ extension remains sRGB for broad importer compatibility.
    colorSums[colorOffset] += view.pixels[sourceOffset] / 255;
    colorSums[colorOffset + 1] += view.pixels[sourceOffset + 1] / 255;
    colorSums[colorOffset + 2] += view.pixels[sourceOffset + 2] / 255;
    colorWeights[vertexIndex] += 1;
  };

  for (let z = 0; z < resolution; z += 1) {
    for (let y = 0; y < resolution; y += 1) {
      for (let x = 0; x < resolution; x += 1) {
        if (!occupancy[gridIndex(x, y, z, resolution)]) continue;
        for (const face of FACE_DEFINITIONS) {
          const neighborX = x + face.neighbor[0];
          const neighborY = y + face.neighbor[1];
          const neighborZ = z + face.neighbor[2];
          const neighborInside = neighborX >= 0 && neighborX < resolution
            && neighborY >= 0 && neighborY < resolution
            && neighborZ >= 0 && neighborZ < resolution;
          if (neighborInside && occupancy[gridIndex(neighborX, neighborY, neighborZ, resolution)]) continue;

          const faceVertices = face.corners.map((corner) => getVertexIndex(
            x + corner[0], y + corner[1], z + corner[2]
          ));
          indices.push(faceVertices[0], faceVertices[1], faceVertices[2], faceVertices[0], faceVertices[2], faceVertices[3]);
          const facingView = selectFacingView(views, face.neighbor);
          if (facingView) {
            for (let cornerIndex = 0; cornerIndex < 4; cornerIndex += 1) {
              const corner = face.corners[cornerIndex];
              addViewColor(faceVertices[cornerIndex], x + corner[0], y + corner[1], z + corner[2], facingView);
            }
          }
          exposedFaces += 1;
        }
      }
    }

    if (z % 2 === 0 || z === resolution - 1) {
      report(onProgress, 'mesh', (z + 1) / resolution, 78 + ((z + 1) / resolution) * 22,
        `Building character surface layer ${z + 1} of ${resolution}…`);
      await yieldToBrowser();
    }
  }

  const positionArray = new Float32Array(positions);
  const indexArray = new Uint32Array(indices);
  smoothSurfacePositions(positionArray, indexArray, 3, 0.34, -0.36);
  const colors = new Float32Array(colorSums.length);
  for (let vertex = 0; vertex < colorWeights.length; vertex += 1) {
    const offset = vertex * 3;
    if (colorWeights[vertex]) {
      colors[offset] = colorSums[offset] / colorWeights[vertex];
      colors[offset + 1] = colorSums[offset + 1] / colorWeights[vertex];
      colors[offset + 2] = colorSums[offset + 2] / colorWeights[vertex];
    } else {
      colors[offset] = 0.62;
      colors[offset + 1] = 0.66;
      colors[offset + 2] = 0.72;
    }
  }
  return {
    positions: positionArray,
    colors,
    indices: indexArray,
    voxelCount,
    vertexCount: positionArray.length / 3,
    faceCount: exposedFaces,
    resolution,
    dimensions,
    smoothingIterations: 3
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
      if (view.foregroundCount < 24) {
        throw new Error(`Photo ${index + 1} has too little foreground after automatic background removal. Check the framing and lighting around the subject.`);
      }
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
      if (view.foregroundCount < 24) throw new Error('The mirrored side view could not produce a foreground silhouette.');
      views.push(view);
      report(options.onProgress, 'segment', (images.length + index + 1) / (images.length + mirrorDescriptors.length),
        ((images.length + index + 1) / (images.length + mirrorDescriptors.length)) * 18,
        `Mirrored the supplied side photo into the missing ${view.direction} view.`);
      await yieldToBrowser();
    }

    const occupancy = new Uint8Array(resolution ** 3);
    let occupiedCount = 0;
    report(options.onProgress, 'carve', 0, 18, `Carving ${views.length} directional silhouettes into the shared volume…`);

    for (let z = 0; z < resolution; z += 1) {
      const nz = ((z + 0.5) / resolution) * 2 - 1;
      for (let y = 0; y < resolution; y += 1) {
        const ny = ((y + 0.5) / resolution) * 2 - 1;
        for (let x = 0; x < resolution; x += 1) {
          const nx = ((x + 0.5) / resolution) * 2 - 1;
          let insideEveryView = true;
          for (const view of views) {
            if (viewPixel(view, nx, ny, nz, view.angle) < 0) {
              insideEveryView = false;
              break;
            }
          }
          if (insideEveryView) {
            occupancy[gridIndex(x, y, z, resolution)] = 1;
            occupiedCount += 1;
          }
        }
      }
      if (z % 2 === 0 || z === resolution - 1) {
        report(options.onProgress, 'carve', (z + 1) / resolution, 18 + ((z + 1) / resolution) * 60,
          `Carving volume layer ${z + 1} of ${resolution}…`);
        await yieldToBrowser();
      }
    }

    if (occupiedCount < 12) {
      throw new Error('The photos did not produce a usable shared silhouette. Check direction assignments and use consistent framing.');
    }

    const dimensions = estimateModelDimensions(views);
    const mesh = await createSurfaceMesh(occupancy, views, resolution, dimensions, options.onProgress);
    if (!mesh.indices.length) throw new Error('No visible surface could be generated from these photos.');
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
      reconstructionMethod: 'directional-turntable-visual-hull',
      dimensions,
      silhouetteCleanup: views.map((view, index) => ({
        view: index + 1,
        mirrored: view.mirrored,
        direction: view.direction || null,
        ...view.cleanup
      })),
      limitations: [
        'Photos are assigned to explicit Front, Right, Back and Left directions; camera pose, focal length, elevation and perspective are not estimated.',
        'When one side profile is missing, its silhouette is mirrored from the supplied opposite-side photo.',
        'Automatic segmentation is edge-aware color processing, not semantic person recognition or hair matting.',
        'The visual hull cannot recover concave details hidden from every silhouette or infer anatomy that is not observable in the supplied views.'
      ]
    };
  } catch (error) {
    report(options.onProgress, 'error', 0, 0, error.message || 'Reconstruction failed.');
    throw error;
  }
}
