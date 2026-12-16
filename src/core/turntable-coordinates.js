/**
 * Shared orthographic coordinate transforms for the turntable hull, landmark
 * triangulation, color projection, and depth carving.
 *
 * Horizontal and vertical coordinates use the same physical unit: half of the
 * character's estimated height. This prevents a front photo's width scale and
 * a side photo's depth scale from being mixed during triangulation.
 */

function viewBounds(view) {
  const bounds = view?.bounds;
  return {
    centerX: Number.isFinite(bounds?.centerX) ? bounds.centerX : (view.width - 1) * 0.5,
    centerY: Number.isFinite(bounds?.centerY) ? bounds.centerY : (view.height - 1) * 0.5,
    halfHeight: Math.max(1, Number(bounds?.halfHeight) || (view.height - 1) * 0.5)
  };
}

/** Project a point expressed in height-normalized model units into one view. */
export function projectHeightNormalizedPoint(point, view) {
  if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)
    || !view || !Number.isInteger(view.width) || !Number.isInteger(view.height)) return null;
  const angle = Number(view.angleDegrees ?? 0) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const projected = point[0] * cosine + point[2] * sine;
  const depth = -point[0] * sine + point[2] * cosine;
  const bounds = viewBounds(view);
  return {
    x: bounds.centerX + projected * bounds.halfHeight,
    y: bounds.centerY - point[1] * bounds.halfHeight,
    projected,
    depth
  };
}

/** Convert an image landmark into the same shared height-normalized frame. */
export function imagePixelToHeightNormalizedPoint(feature, view) {
  if (!feature || !Number.isFinite(feature.x) || !Number.isFinite(feature.y)
    || !view || !Number.isInteger(view.width) || !Number.isInteger(view.height)) return null;
  const bounds = viewBounds(view);
  return {
    projected: (feature.x - bounds.centerX) / bounds.halfHeight,
    y: (bounds.centerY - feature.y) / bounds.halfHeight
  };
}

/** Convert the normalized [-1, 1] reconstruction grid into shared physical units. */
export function normalizedVolumePointToHeightUnits(nx, ny, nz, dimensions) {
  if (![nx, ny, nz, dimensions?.width, dimensions?.height, dimensions?.depth].every(Number.isFinite)
    || dimensions.height <= 0) return null;
  return [
    nx * dimensions.width / dimensions.height,
    ny,
    nz * dimensions.depth / dimensions.height
  ];
}

/**
 * Estimate a stable torso/body centerline from the widest foreground run in
 * mid-body rows. Bounding-box centers drift when hair, skirts, or a lowered arm
 * extend farther on one side; those are not the body's turntable origin.
 */
export function estimateSilhouetteCenterX(mask, width, height, bounds = null) {
  if (!(mask instanceof Uint8Array) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 3 || height < 3 || mask.length !== width * height) return null;
  let minY = bounds?.minY;
  let maxY = bounds?.maxY;
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) {
    minY = height;
    maxY = -1;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxY < minY) return null;
  const span = maxY - minY + 1;
  const startY = Math.max(0, Math.floor(minY + span * 0.27));
  const endY = Math.min(height - 1, Math.ceil(minY + span * 0.82));
  const centers = [];
  for (let y = startY; y <= endY; y += 1) {
    let bestStart = -1;
    let bestEnd = -1;
    let runStart = -1;
    for (let x = 0; x <= width; x += 1) {
      const foreground = x < width && mask[y * width + x] !== 0;
      if (foreground && runStart < 0) runStart = x;
      if (!foreground && runStart >= 0) {
        const runEnd = x - 1;
        if (runEnd - runStart > bestEnd - bestStart) {
          bestStart = runStart;
          bestEnd = runEnd;
        }
        runStart = -1;
      }
    }
    if (bestStart >= 0 && bestEnd - bestStart >= 3) centers.push((bestStart + bestEnd) * 0.5);
  }
  if (centers.length < 6) return Number.isFinite(bounds?.centerX) ? bounds.centerX : null;
  centers.sort((a, b) => a - b);
  const middle = Math.floor(centers.length * 0.5);
  return centers.length % 2 ? centers[middle] : (centers[middle - 1] + centers[middle]) * 0.5;
}
