/**
 * Experimental orthographic z-buffer retained for isolated unit tests only.
 * It is not imported by the production reconstructor after the v0.4.12 visual
 * comparison found unstable color rejection on the supplied character views.
 *
 * Every surface triangle is rasterized in each source camera's image plane.
 * The buffer retains the greatest camera-space depth at each covered pixel.
 * A vertex may sample a photograph only when it lies at that frontmost depth.
 * This is a visibility test for the existing visual-hull mesh; it does not
 * estimate new geometry, camera intrinsics, or dense depth maps.
 */
function finitePositive(value) {
  return Number.isFinite(value) && value > 0;
}

function getProjection(view) {
  const bounds = view.bounds || {
    centerX: (view.width - 1) * 0.5,
    centerY: (view.height - 1) * 0.5,
    halfWidth: (view.width - 1) * 0.5,
    halfHeight: (view.height - 1) * 0.5
  };
  const angle = Number(view.angle) || 0;
  const direction = view.cameraDirection || [Math.sin(angle), 0, Math.cos(angle)];
  const length = Math.hypot(direction[0], direction[1], direction[2]);
  if (!finitePositive(length)) throw new TypeError('A view requires a valid camera direction.');
  return {
    bounds,
    cosine: Math.cos(angle),
    sine: Math.sin(angle),
    direction: [direction[0] / length, direction[1] / length, direction[2] / length]
  };
}

/**
 * Rasterize the current triangle mesh into a compact per-view depth buffer.
 * `bufferSize` is bounded by the input image dimensions. The default 256px
 * pass halves the usual 512px segmentation resolution to protect mobile RAM.
 */
export function createViewDepthBuffer(positions, indices, view, dimensions, resolution = 96, bufferSize = 256) {
  if (!positions || !indices || positions.length < 9 || indices.length < 3
    || positions.length % 3 !== 0 || indices.length % 3 !== 0) {
    throw new TypeError('Visibility rasterization requires indexed triangle geometry.');
  }
  if (!view || !Number.isInteger(view.width) || !Number.isInteger(view.height)
    || view.width < 2 || view.height < 2) {
    throw new TypeError('Visibility rasterization requires a valid source view.');
  }
  if (!dimensions || !finitePositive(dimensions.width)
    || !finitePositive(dimensions.height) || !finitePositive(dimensions.depth)) {
    throw new TypeError('Visibility rasterization requires positive model dimensions.');
  }

  const sizeLimit = Math.max(32, Math.min(512, Math.floor(Number(bufferSize) || 256)));
  const width = Math.max(32, Math.min(sizeLimit, view.width));
  const height = Math.max(32, Math.min(sizeLimit, view.height));
  const scaleX = width / view.width;
  const scaleY = height / view.height;
  const { bounds, cosine, sine, direction } = getProjection(view);
  const vertexCount = positions.length / 3;
  const screenX = new Float32Array(vertexCount);
  const screenY = new Float32Array(vertexCount);
  const cameraDepth = new Float32Array(vertexCount);
  const halfWidth = dimensions.width * 0.5;
  const halfHeight = dimensions.height * 0.5;
  const halfDepth = dimensions.depth * 0.5;

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const x = positions[offset];
    const y = positions[offset + 1];
    const z = positions[offset + 2];
    const nx = x / halfWidth;
    const ny = y / halfHeight;
    const nz = z / halfDepth;
    const projectedX = nx * cosine + nz * sine;
    const sourceX = bounds.centerX + projectedX * bounds.halfHeight;
    const sourceY = bounds.centerY - ny * bounds.halfHeight;
    // Pixel coordinates are represented in a continuous [0,width] range;
    // adding 0.5 keeps integer source-pixel centers aligned when downsampling.
    screenX[vertex] = (sourceX + 0.5) * scaleX;
    screenY[vertex] = (sourceY + 0.5) * scaleY;
    cameraDepth[vertex] = x * direction[0] + y * direction[1] + z * direction[2];
  }

  const depth = new Float32Array(width * height);
  depth.fill(-Infinity);
  const triangleCount = indices.length / 3;

  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const indexOffset = triangle * 3;
    const ia = indices[indexOffset];
    const ib = indices[indexOffset + 1];
    const ic = indices[indexOffset + 2];
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;

    const x0 = screenX[ia]; const y0 = screenY[ia];
    const x1 = screenX[ib]; const y1 = screenY[ib];
    const x2 = screenX[ic]; const y2 = screenY[ic];
    const denominator = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (Math.abs(denominator) < 1e-8) continue;

    const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5));
    const maxX = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
    const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5));
    const maxY = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    if (minX > maxX || minY > maxY) continue;

    const d0 = cameraDepth[ia];
    const d1 = cameraDepth[ib];
    const d2 = cameraDepth[ic];
    const inverseDenominator = 1 / denominator;

    for (let py = minY; py <= maxY; py += 1) {
      const sampleY = py + 0.5;
      const rowOffset = py * width;
      for (let px = minX; px <= maxX; px += 1) {
        const sampleX = px + 0.5;
        const w0 = ((y1 - y2) * (sampleX - x2) + (x2 - x1) * (sampleY - y2)) * inverseDenominator;
        if (w0 < -1e-5) continue;
        const w1 = ((y2 - y0) * (sampleX - x2) + (x0 - x2) * (sampleY - y2)) * inverseDenominator;
        const w2 = 1 - w0 - w1;
        if (w1 < -1e-5 || w2 < -1e-5) continue;
        const sampleDepth = w0 * d0 + w1 * d1 + w2 * d2;
        const pixel = rowOffset + px;
        if (sampleDepth > depth[pixel]) depth[pixel] = sampleDepth;
      }
    }
  }

  return {
    depth,
    width,
    height,
    sourceWidth: view.width,
    sourceHeight: view.height,
    scaleX,
    scaleY,
    bounds,
    cosine,
    sine,
    direction,
    dimensions: { width: dimensions.width, height: dimensions.height, depth: dimensions.depth },
    // Allow roughly one and a half source voxels for rasterization and surface
    // interpolation error, while rejecting genuinely occluded back surfaces.
    depthTolerance: Math.max(dimensions.width, dimensions.height, dimensions.depth) / Math.max(32, Number(resolution) || 96) * 1.5,
    coveredPixelCount: depth.reduce((count, value) => count + (Number.isFinite(value) ? 1 : 0), 0),
    triangleCount
  };
}

/** Return true when the supplied normalized point is front-most in its view. */
export function isPointVisibleInView(buffer, nx, ny, nz) {
  if (!buffer || !(buffer.depth instanceof Float32Array)
    || !Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return false;
  const projectedX = nx * buffer.cosine + nz * buffer.sine;
  const sourceX = buffer.bounds.centerX + projectedX * buffer.bounds.halfHeight;
  const sourceY = buffer.bounds.centerY - ny * buffer.bounds.halfHeight;
  const px = Math.floor((sourceX + 0.5) * buffer.scaleX);
  const py = Math.floor((sourceY + 0.5) * buffer.scaleY);
  if (px < 0 || px >= buffer.width || py < 0 || py >= buffer.height) return false;

  const dimensions = buffer.dimensions;
  const pointX = nx * dimensions.width * 0.5;
  const pointY = ny * dimensions.height * 0.5;
  const pointZ = nz * dimensions.depth * 0.5;
  const pointDepth = pointX * buffer.direction[0]
    + pointY * buffer.direction[1]
    + pointZ * buffer.direction[2];
  // Raster coverage can miss a point exactly on a triangle edge after
  // downsampling. Search the immediate pixel neighborhood and use the nearest
  // covered sample; an uncovered point must not be treated as visible.
  let frontDepth = -Infinity;
  let nearestDistance = Infinity;
  for (let dy = -1; dy <= 1; dy += 1) {
    const sampleY = py + dy;
    if (sampleY < 0 || sampleY >= buffer.height) continue;
    for (let dx = -1; dx <= 1; dx += 1) {
      const sampleX = px + dx;
      if (sampleX < 0 || sampleX >= buffer.width) continue;
      const value = buffer.depth[sampleY * buffer.width + sampleX];
      if (!Number.isFinite(value)) continue;
      const distance = dx * dx + dy * dy;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        frontDepth = value;
      } else if (distance === nearestDistance) {
        frontDepth = Math.max(frontDepth, value);
      }
    }
  }
  if (!Number.isFinite(frontDepth)) return false;
  return frontDepth <= pointDepth + buffer.depthTolerance;
}
