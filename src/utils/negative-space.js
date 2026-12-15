/**
 * Identify narrow, enclosed background runs in a prepared subject silhouette.
 * These runs often represent real negative space between limbs, hair locks,
 * or clothing layers. They are deliberately kept separate from segmentation:
 * this helper never changes the source mask or adds foreground pixels.
 */
export function createProtectedNegativeSpaceMask(mask, width, height, options = {}) {
  if (!(mask instanceof Uint8Array) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 2 || height < 2 || mask.length !== width * height) {
    throw new TypeError('Negative-space preservation requires a matching Uint8Array silhouette.');
  }

  const maxGapPixels = Math.max(1, Math.min(64, Math.floor(Number(options.maxGapPixels ?? 14))));
  const minGapPixels = Math.max(1, Math.min(maxGapPixels, Math.floor(Number(options.minGapPixels ?? 2))));
  const protectedMask = new Uint8Array(mask.length);

  const scanLine = (lineLength, getPixel, getIndex) => {
    let cursor = 0;
    while (cursor < lineLength) {
      if (getPixel(cursor)) {
        cursor += 1;
        continue;
      }

      const start = cursor;
      while (cursor < lineLength && !getPixel(cursor)) cursor += 1;
      const gapLength = cursor - start;
      if (gapLength < minGapPixels || gapLength > maxGapPixels
        || start === 0 || cursor >= lineLength
        || !getPixel(start - 1) || !getPixel(cursor)) continue;

      for (let position = start; position < cursor; position += 1) {
        protectedMask[getIndex(position)] = 1;
      }
    }
  };

  // Horizontal and vertical scans catch gaps between arms/torso and between
  // legs, while requiring foreground on both sides so open exterior regions
  // are never mistaken for an internal channel.
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    scanLine(width, (x) => mask[rowOffset + x] !== 0, (x) => rowOffset + x);
  }
  for (let x = 0; x < width; x += 1) {
    scanLine(height, (y) => mask[y * width + x] !== 0, (y) => y * width + x);
  }

  let pixelCount = 0;
  for (const value of protectedMask) pixelCount += value;
  return { mask: protectedMask, pixelCount, maxGapPixels, minGapPixels };
}

/**
 * Keep flagged exterior-air voxels below the isosurface threshold after the
 * Gaussian occupancy filter. The field uses a two-voxel zero border.
 */
export function preserveProtectedAirChannels(field, fieldSize, protectedAir, resolution, isoLevel = 0.5) {
  if (!(field instanceof Float32Array) || !Number.isInteger(fieldSize) || field.length !== fieldSize ** 3
    || !(protectedAir instanceof Uint8Array) || protectedAir.length !== resolution ** 3
    || !Number.isInteger(resolution) || fieldSize < resolution + 4
    || !Number.isFinite(isoLevel) || isoLevel <= 0 || isoLevel >= 1) {
    throw new TypeError('Negative-space field preservation received incompatible volume dimensions.');
  }

  let preservedVoxelCount = 0;
  for (let z = 0; z < resolution; z += 1) {
    for (let y = 0; y < resolution; y += 1) {
      const sourceOffset = resolution * (y + resolution * z);
      const fieldRowOffset = fieldSize * ((y + 2) + fieldSize * (z + 2)) + 2;
      for (let x = 0; x < resolution; x += 1) {
        if (!protectedAir[sourceOffset + x]) continue;
        const target = fieldRowOffset + x;
        if (field[target] >= isoLevel) {
          field[target] = isoLevel - 0.01;
          preservedVoxelCount += 1;
        }
      }
    }
  }
  return preservedVoxelCount;
}
