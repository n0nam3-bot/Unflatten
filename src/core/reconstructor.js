import { createSilhouetteMask } from '../utils/image-processing.js';
import { normalizeViewAngles } from '../utils/photo-collection.js';

const STAGES = Object.freeze([
  { id: 'segment', label: 'Segment photos' },
  { id: 'carve', label: 'Carve visual hull' },
  { id: 'mesh', label: 'Build surface mesh' }
]);

export function getReconstructionStages() {
  return STAGES.map((stage) => ({ ...stage }));
}

function clampResolution(value) {
  return Math.min(64, Math.max(20, Math.floor(Number(value) || 40)));
}

function yieldToBrowser() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function report(onProgress, stage, stageProgress, overall, message) {
  if (typeof onProgress === 'function') {
    onProgress({ stage, stageProgress, overall, message });
  }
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

  for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
    const view = views[viewIndex];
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
      report(onProgress, 'mesh', (z + 1) / resolution, 78 + ((z + 1) / resolution) * 22, `Building surface layer ${z + 1} of ${resolution}…`);
      await yieldToBrowser();
    }
  }

  return {
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    voxelCount,
    faceCount: exposedFaces,
    resolution
  };
}

/**
 * Deterministic visual-hull reconstruction for turntable-style photographs.
 * Camera calibration and feature-based pose estimation are intentionally
 * deferred; each photo supplies an approximate horizontal azimuth angle.
 */
export async function reconstructFromImages(images, options = {}) {
  if (!Array.isArray(images) || images.length < 2 || images.length > 8) {
    throw new Error('Choose between 2 and 8 photos of the same object.');
  }
  const resolution = clampResolution(options.resolution ?? 40);
  const maskSize = Math.min(256, Math.max(128, resolution * 5));
  const viewAngles = normalizeViewAngles(images.length, options.viewAngles);
  report(options.onProgress, 'segment', 0, 0, 'Preparing photo silhouettes…');
  const views = [];

  try {
    for (let index = 0; index < images.length; index += 1) {
      const view = {
        index,
        angle: (viewAngles[index] * Math.PI) / 180,
        angleDegrees: viewAngles[index],
        ...createSilhouetteMask(images[index], {
          size: maskSize,
          threshold: options.backgroundThreshold ?? 40
        })
      };
      if (view.foregroundCount < 24) {
        throw new Error(`Photo ${index + 1} has no clear foreground. Try a plain, contrasting background or adjust background tolerance.`);
      }
      views.push(view);
      const cleanup = view.cleanup;
      const cleanupNote = cleanup.removedPixelCount || cleanup.filledHolePixels
        ? ` Cleaned ${cleanup.removedPixelCount} stray pixels and filled ${cleanup.filledHolePixels} tiny hole pixels.`
        : '';
      report(
        options.onProgress,
        'segment',
        (index + 1) / images.length,
        ((index + 1) / images.length) * 18,
        `Segmenting photo ${index + 1} of ${images.length}…${cleanupNote}`
      );
      await yieldToBrowser();
    }

    const volumeSize = resolution ** 3;
    const occupancy = new Uint8Array(volumeSize);
    let occupiedCount = 0;
    report(options.onProgress, 'carve', 0, 18, 'Carving the shared silhouette volume…');

    for (let z = 0; z < resolution; z += 1) {
      const nz = ((z + 0.5) / resolution) * 2 - 1;
      for (let y = 0; y < resolution; y += 1) {
        const ny = ((y + 0.5) / resolution) * 2 - 1;
        for (let x = 0; x < resolution; x += 1) {
          const nx = ((x + 0.5) / resolution) * 2 - 1;
          let insideEveryView = true;
          for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
            if (viewPixel(views[viewIndex], nx, ny, nz, views[viewIndex].angle) < 0) {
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
        report(options.onProgress, 'carve', (z + 1) / resolution, 18 + ((z + 1) / resolution) * 60, `Carving volume layer ${z + 1} of ${resolution}…`);
        await yieldToBrowser();
      }
    }

    if (occupiedCount < 12) {
      throw new Error('The photos did not produce a usable shared silhouette. Use clearer side views, a plain background and more consistent framing.');
    }

    const mesh = await createSurfaceMesh(occupancy, views, resolution, options.onProgress);
    if (!mesh.indices.length) throw new Error('No visible surface could be generated from these photos.');
    report(options.onProgress, 'complete', 1, 100, 'Model ready. You can orbit and export it now.');
    return {
      ...mesh,
      viewCount: images.length,
      viewAngles: [...viewAngles],
      reconstructionMethod: 'turntable-visual-hull',
      silhouetteCleanup: views.map((view, index) => ({ view: index + 1, ...view.cleanup })),
      limitations: [
        'Uses the supplied approximate azimuth angle for each photo; camera pose, elevation and perspective are not estimated.',
        'Foreground extraction is based on perimeter color contrast with conservative small-component and small-hole cleanup.',
        'The visual hull cannot recover concave details hidden from every silhouette.'
      ]
    };
  } catch (error) {
    report(options.onProgress, 'error', 0, 0, error.message || 'Reconstruction failed.');
    throw error;
  }
}
