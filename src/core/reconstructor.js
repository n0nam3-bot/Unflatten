import { createSilhouetteMask } from '../utils/image-processing.js';
import { normalizeViewAngles } from '../utils/photo-collection.js';

const STAGES = Object.freeze([
  { id: 'segment', label: 'Remove backgrounds' },
  { id: 'carve', label: 'Carve visual hull' },
  { id: 'mesh', label: 'Smooth surface mesh' }
]);

export function getReconstructionStages() {
  return STAGES.map((stage) => ({ ...stage }));
}

function clampResolution(value) {
  return Math.min(88, Math.max(24, Math.floor(Number(value) || 64)));
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function report(onProgress, stage, stageProgress, overall, message) {
  if (typeof onProgress === 'function') onProgress({ stage, stageProgress, overall, message });
}

function viewPixel(view, nx, ny, nz, angle) {
  const projectedX = nx * Math.cos(angle) + nz * Math.sin(angle);
  const u = Math.round((0.5 + projectedX / 2.82842712475) * (view.width - 1));
  const v = Math.round((0.5 - ny * 0.5) * (view.height - 1));
  if (u < 0 || u >= view.width || v < 0 || v >= view.height) return -1;
  const index = v * view.width + u;
  return view.mask[index] ? index : -1;
}

function estimateVoxelColor(views, x, y, z, resolution) {
  const nx = (x / resolution) * 2 - 1;
  const ny = (y / resolution) * 2 - 1;
  const nz = (z / resolution) * 2 - 1;
  let red = 0;
  let green = 0;
  let blue = 0;
  let samples = 0;

  for (const view of views) {
    const pixel = viewPixel(view, nx, ny, nz, view.angle);
    if (pixel < 0) continue;
    const offset = pixel * 4;
    red += view.pixels[offset];
    green += view.pixels[offset + 1];
    blue += view.pixels[offset + 2];
    samples += 1;
  }
  if (!samples) return [0.62, 0.66, 0.72];
  return [red / samples / 255, green / samples / 255, blue / samples / 255];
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

/** A few gentle Laplacian passes reduce the visibly blocky voxel staircase. */
function smoothSurfacePositions(positions, indices, iterations = 2, strength = 0.28) {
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
  for (let pass = 0; pass < iterations; pass += 1) {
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
      next[offset] = current[offset] + (x * inverseCount - current[offset]) * strength;
      next[offset + 1] = current[offset + 1] + (y * inverseCount - current[offset + 1]) * strength;
      next[offset + 2] = current[offset + 2] + (z * inverseCount - current[offset + 2]) * strength;
    }
    [current, next] = [next, current];
  }
  positions.set(current);
}

async function createSurfaceMesh(occupancy, views, resolution, onProgress) {
  const positions = [];
  const colors = [];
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
    positions.push(-0.5 + gx * step, -0.5 + gy * step, -0.5 + gz * step);
    colors.push(...estimateVoxelColor(views, gx, gy, gz, resolution));
    vertexLookup.set(key, vertexIndex);
    return vertexIndex;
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
          exposedFaces += 1;
        }
      }
    }
    if (z % 2 === 0 || z === resolution - 1) {
      report(onProgress, 'mesh', (z + 1) / resolution, 78 + ((z + 1) / resolution) * 22,
        `Building and smoothing surface layer ${z + 1} of ${resolution}…`);
      await yieldToBrowser();
    }
  }

  const positionArray = new Float32Array(positions);
  const indexArray = new Uint32Array(indices);
  smoothSurfacePositions(positionArray, indexArray, 2, 0.28);
  return {
    positions: positionArray,
    colors: new Float32Array(colors),
    indices: indexArray,
    voxelCount,
    vertexCount: positionArray.length / 3,
    faceCount: exposedFaces,
    resolution,
    smoothingIterations: 2
  };
}

/**
 * Browser-side visual-hull reconstruction for directional turntable photos.
 * The view angles are explicit inputs; camera pose and perspective are not
 * inferred. `mirroredViews` may add a horizontally flipped side silhouette.
 */
export async function reconstructFromImages(images, options = {}) {
  if (!Array.isArray(images) || images.length < 2 || images.length > 8) {
    throw new Error('Choose between 2 and 8 photos of the same object.');
  }
  const resolution = clampResolution(options.resolution ?? 64);
  const maskSize = Math.min(384, Math.max(192, Math.round(resolution * 4.5)));
  const viewAngles = normalizeViewAngles(images.length, options.viewAngles);
  const mirrorDescriptors = Array.isArray(options.mirroredViews) ? options.mirroredViews : [];
  if (images.length + mirrorDescriptors.length > 8) throw new RangeError('No more than 8 effective views can be reconstructed.');

  report(options.onProgress, 'segment', 0, 0, 'Removing photo backgrounds and preparing silhouettes…');
  const views = [];
  try {
    for (let index = 0; index < images.length; index += 1) {
      const view = {
        index,
        sourceIndex: index,
        mirrored: false,
        angle: (viewAngles[index] * Math.PI) / 180,
        angleDegrees: viewAngles[index],
        ...createSilhouetteMask(images[index], {
          size: maskSize,
          threshold: options.backgroundThreshold ?? 40
        })
      };
      if (view.foregroundCount < 24) {
        throw new Error(`Photo ${index + 1} has too little foreground after background removal. Lower Background tolerance or use a more contrasting backdrop.`);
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
      const view = {
        index: views.length,
        sourceIndex: descriptor.sourceIndex,
        mirrored: true,
        direction: descriptor.direction || 'opposite side',
        angle: (angleDegrees * Math.PI) / 180,
        angleDegrees,
        ...createSilhouetteMask(images[descriptor.sourceIndex], {
          size: maskSize,
          threshold: options.backgroundThreshold ?? 40,
          flipX: descriptor.flipX !== false
        })
      };
      if (view.foregroundCount < 24) throw new Error('The mirrored side view could not produce a foreground silhouette.');
      views.push(view);
      report(options.onProgress, 'segment', (images.length + index + 1) / (images.length + mirrorDescriptors.length),
        ((images.length + index + 1) / (images.length + mirrorDescriptors.length)) * 18,
        `Mirrored the supplied side photo into the missing ${view.direction} view.`);
      await yieldToBrowser();
    }

    const volumeSize = resolution ** 3;
    const occupancy = new Uint8Array(volumeSize);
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
      throw new Error('The photos did not produce a usable shared silhouette. Check the direction assignments, lower Background tolerance, and keep the object framed consistently.');
    }

    const mesh = await createSurfaceMesh(occupancy, views, resolution, options.onProgress);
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
      silhouetteCleanup: views.map((view, index) => ({
        view: index + 1,
        mirrored: view.mirrored,
        direction: view.direction || null,
        ...view.cleanup
      })),
      limitations: [
        'Photos are assigned to explicit Front, Right, Back and Left directions; camera pose, focal length, elevation and perspective are not estimated.',
        'When one side profile is missing, its silhouette is mirrored from the supplied opposite-side photo.',
        'Foreground extraction uses a multi-color perimeter palette; very busy or subject-colored backgrounds can still require better source photos.',
        'The visual hull cannot recover concave details hidden from every silhouette. Surface smoothing softens voxel edges but does not add unseen geometry.'
      ]
    };
  } catch (error) {
    report(options.onProgress, 'error', 0, 0, error.message || 'Reconstruction failed.');
    throw error;
  }
}
