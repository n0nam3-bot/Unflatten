/**
 * Identify narrow background channels that persist across neighboring scan
 * lines in a prepared subject silhouette.
 *
 * A single scanline can contain a segmentation speck or antialiasing seam.
 * Such a one-dimensional run is not enough evidence to carve a 3D void, so
 * candidates must recur at the same image coordinate on multiple adjacent
 * rows (for horizontal runs) or columns (for vertical runs).
 */
export function createProtectedNegativeSpaceMask(mask, width, height, options = {}) {
  if (!(mask instanceof Uint8Array) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 2 || height < 2 || mask.length !== width * height) {
    throw new TypeError('Negative-space preservation requires a matching Uint8Array silhouette.');
  }

  const boundedInteger = (value, fallback, minimum, maximum) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, Math.floor(number))) : fallback;
  };
  const maxGapPixels = boundedInteger(options.maxGapPixels, 14, 1, 64);
  // One- and two-pixel runs are too close to segmentation/antialiasing noise
  // to justify imposing a full 3D air channel at the current voxel resolution.
  const minGapPixels = boundedInteger(options.minGapPixels, 3, 1, maxGapPixels);
  const minSupportLines = boundedInteger(options.minSupportLines, 3, 2, 5);
  const supportRadius = 2;
  const horizontalCandidates = new Uint8Array(mask.length);
  const verticalCandidates = new Uint8Array(mask.length);
  const protectedMask = new Uint8Array(mask.length);

  const scanLine = (lineLength, getPixel, getIndex, target) => {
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
        target[getIndex(position)] = 1;
      }
    }
  };

  // Horizontal runs describe narrow left/right channels that continue down
  // several image rows, such as the gap between an arm and the torso.
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    scanLine(width, (x) => mask[rowOffset + x] !== 0, (x) => rowOffset + x, horizontalCandidates);
  }
  // Vertical runs describe narrow upper/lower channels that continue across
  // neighboring columns. Exterior runs that reach an image edge are ignored.
  for (let x = 0; x < width; x += 1) {
    scanLine(height, (y) => mask[y * width + x] !== 0, (y) => y * width + x, verticalCandidates);
  }

  const applyLineSupport = (candidates, stride, coordinateLimit) => {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        if (!candidates[index]) continue;
        let support = 0;
        for (let delta = -supportRadius; delta <= supportRadius; delta += 1) {
          const coordinate = (stride === width ? y : x) + delta;
          if (coordinate < 0 || coordinate >= coordinateLimit) continue;
          const neighbor = index + delta * stride;
          if (candidates[neighbor]) support += 1;
        }
        if (support >= minSupportLines) protectedMask[index] = 1;
      }
    }
  };

  // The two orientations are checked against their own candidate maps, then
  // ORed into the same output. A horizontal run cannot support a vertical run.
  applyLineSupport(horizontalCandidates, width, height);
  applyLineSupport(verticalCandidates, 1, width);

  let pixelCount = 0;
  let rawCandidatePixelCount = 0;
  for (let index = 0; index < protectedMask.length; index += 1) {
    if (horizontalCandidates[index] || verticalCandidates[index]) rawCandidatePixelCount += 1;
    if (protectedMask[index]) pixelCount += 1;
  }
  return {
    mask: protectedMask,
    pixelCount,
    rawCandidatePixelCount,
    rejectedCandidatePixelCount: Math.max(0, rawCandidatePixelCount - pixelCount),
    maxGapPixels,
    minGapPixels,
    minSupportLines
  };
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
