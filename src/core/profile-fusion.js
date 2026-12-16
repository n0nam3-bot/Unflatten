/**
 * Rounded cross-view profile fusion for orthographic turntable silhouettes.
 *
 * The front/back silhouettes constrain the character's X profile while the
 * right/left silhouettes constrain its Z profile. A literal intersection of
 * those two extruded masks creates rectangular cross-sections (two apparent
 * slabs meeting at a hard edge). This module evaluates signed horizontal
 * distances in a shared height-normalized frame and uses a bounded smooth
 * intersection to loft those profiles into one continuous rounded volume.
 *
 * It does not infer facial landmarks or invent hidden anatomy. It only rounds
 * the join between measured orthographic profiles, retains diagonal silhouette
 * constraints, and leaves unsupported input configurations on the old hull.
 */
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const wrapDegrees = (value) => ((Number(value) % 360) + 360) % 360;

function viewHalfHeight(view) {
  return Math.max(1, Number(view.bounds?.halfHeight) || (view.height - 1) * 0.5);
}

function profileGroup(angleDegrees) {
  const angle = wrapDegrees(angleDegrees);
  const gap = (a, b) => {
    const delta = Math.abs(a - b);
    return Math.min(delta, 360 - delta);
  };
  if (gap(angle, 0) <= 0.5 || gap(angle, 180) <= 0.5) return 'front-back';
  if (gap(angle, 90) <= 0.5 || gap(angle, 270) <= 0.5) return 'left-right';
  return 'diagonal';
}

/**
 * Signed distance along each image row. Foreground runs are positive and the
 * background between/around them is negative, so separate arm/body runs remain
 * separate instead of collapsing into one silhouette bounding rectangle.
 */
export function createHorizontalProfileDistanceMap(mask, width, height) {
  if (!(mask instanceof Uint8Array) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 3 || height < 3 || mask.length !== width * height) {
    throw new TypeError('Cross-view profiles require a valid binary silhouette mask.');
  }
  const distances = new Float32Array(mask.length);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    const runs = [];
    let x = 0;
    while (x < width) {
      if (!mask[rowOffset + x]) { x += 1; continue; }
      const start = x;
      while (x + 1 < width && mask[rowOffset + x + 1]) x += 1;
      runs.push([start, x]);
      x += 1;
    }
    if (!runs.length) {
      distances.fill(-width, rowOffset, rowOffset + width);
      continue;
    }

    const firstStart = runs[0][0];
    for (let column = 0; column < firstStart; column += 1) {
      distances[rowOffset + column] = -(firstStart - column);
    }
    for (let runIndex = 0; runIndex < runs.length; runIndex += 1) {
      const [start, end] = runs[runIndex];
      for (let column = start; column <= end; column += 1) {
        distances[rowOffset + column] = Math.min(column - start + 1, end - column + 1);
      }
      const nextStart = runs[runIndex + 1]?.[0] ?? width;
      for (let column = end + 1; column < nextStart; column += 1) {
        const toPrevious = column - end;
        const toNext = nextStart - column;
        distances[rowOffset + column] = -Math.min(toPrevious, toNext);
      }
    }
  }
  return distances;
}

/** Polynomial smooth-min: rounds the intersection corner without broad dilation. */
export function smoothCrossViewIntersection(first, second, radius) {
  if (!Number.isFinite(first)) return second;
  if (!Number.isFinite(second)) return first;
  const k = Math.max(0, Number(radius) || 0);
  if (k <= 1e-9) return Math.min(first, second);
  const blend = Math.max(k - Math.abs(first - second), 0) / k;
  return Math.min(first, second) - (blend * blend * k * 0.25);
}

/**
 * Prepare an evaluator for all views. The returned `evaluate(point)` reports
 * both the exact mask intersection and the rounded cross-view envelope, letting
 * the reconstructor count rounded corners and preserve genuine negative-space
 * votes without confusing the two.
 */
export function createCrossViewProfileField(views, dimensions, resolution, options = {}) {
  if (!Array.isArray(views) || views.length < 2 || !dimensions
    || !Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height)
    || !Number.isFinite(dimensions.depth) || dimensions.height <= 0
    || !Number.isInteger(resolution) || resolution < 8) {
    return { active: false, reason: 'Cross-view profile fusion requires registered views and valid model dimensions.' };
  }
  const profiles = views.map((view, index) => {
    if (!(view.mask instanceof Uint8Array) || !Number.isInteger(view.width) || !Number.isInteger(view.height)
      || view.mask.length !== view.width * view.height) return null;
    return {
      view,
      index,
      group: profileGroup(view.angleDegrees ?? 0),
      halfHeight: viewHalfHeight(view),
      centerX: Number.isFinite(view.bounds?.centerX) ? view.bounds.centerX : (view.width - 1) * 0.5,
      centerY: Number.isFinite(view.bounds?.centerY) ? view.bounds.centerY : (view.height - 1) * 0.5,
      cosine: Math.cos(Number(view.angleDegrees ?? 0) * Math.PI / 180),
      sine: Math.sin(Number(view.angleDegrees ?? 0) * Math.PI / 180),
      distances: createHorizontalProfileDistanceMap(view.mask, view.width, view.height)
    };
  });
  if (profiles.some((profile) => !profile)) {
    return { active: false, reason: 'One or more views lack a valid silhouette mask.' };
  }
  const frontBack = profiles.filter((profile) => profile.group === 'front-back');
  const leftRight = profiles.filter((profile) => profile.group === 'left-right');
  if (!frontBack.length || !leftRight.length) {
    return {
      active: false,
      reason: 'Both a front/back profile and a left/right profile are needed to create rounded cross-sections.'
    };
  }

  const roundingRadiusVoxels = clamp(Number(options.roundingRadiusVoxels ?? 2.8), 0.5, 5);
  const horizontalVoxelStep = (2 * Math.max(dimensions.width, dimensions.depth))
    / (dimensions.height * resolution);
  const roundingRadius = horizontalVoxelStep * roundingRadiusVoxels;
  const evaluateInto = (modelX, modelY, modelZ, pixelBuffer, insideBuffer) => {
    let frontDistance = Infinity;
    let sideDistance = Infinity;
    let diagonalDistance = Infinity;
    for (let index = 0; index < profiles.length; index += 1) {
      const profile = profiles[index];
      const projectedX = modelX * profile.cosine + modelZ * profile.sine;
      const pixelX = Math.round(profile.centerX + projectedX * profile.halfHeight);
      const pixelY = Math.round(profile.centerY - modelY * profile.halfHeight);
      let pixel = -1;
      let distance = -profile.view.width / profile.halfHeight;
      let rawInside = false;
      if (pixelX >= 0 && pixelX < profile.view.width && pixelY >= 0 && pixelY < profile.view.height) {
        pixel = pixelY * profile.view.width + pixelX;
        rawInside = profile.view.mask[pixel] !== 0;
        distance = profile.distances[pixel] / profile.halfHeight;
      }
      if (pixelBuffer) pixelBuffer[index] = pixel;
      if (insideBuffer) insideBuffer[index] = rawInside ? 1 : 0;
      if (profile.group === 'front-back') frontDistance = Math.min(frontDistance, distance);
      else if (profile.group === 'left-right') sideDistance = Math.min(sideDistance, distance);
      else diagonalDistance = Math.min(diagonalDistance, distance);
    }
    const roundedCardinal = smoothCrossViewIntersection(frontDistance, sideDistance, roundingRadius);
    return Math.min(roundedCardinal, diagonalDistance);
  };

  // Allocation-free evaluator for the mobile 32³–128³ voxel loop. The test/UI
  // wrapper below intentionally returns diagnostics objects, but production
  // reuses typed projection buffers and computes only scalar distances.
  const evaluate = (point) => {
    if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) {
      throw new TypeError('Cross-view profile evaluation requires a finite 3D point.');
    }
    const pixelBuffer = new Int32Array(profiles.length);
    const insideBuffer = new Uint8Array(profiles.length);
    const distance = evaluateInto(point[0], point[1], point[2], pixelBuffer, insideBuffer);
    let exactInside = true;
    const projections = [];
    for (let index = 0; index < profiles.length; index += 1) {
      const inside = insideBuffer[index] !== 0;
      if (!inside) exactInside = false;
      projections.push({ pixel: pixelBuffer[index], inside });
    }
    return {
      distance,
      inside: distance > 0,
      exactInside,
      roundedCorner: exactInside && distance <= 0,
      projections
    };
  };

  return {
    active: true,
    mode: 'rounded-orthographic-cross-section',
    viewCount: profiles.length,
    frontBackViewCount: frontBack.length,
    leftRightViewCount: leftRight.length,
    diagonalViewCount: profiles.length - frontBack.length - leftRight.length,
    roundingRadiusVoxels,
    roundingRadius,
    evaluate,
    evaluateInto
  };
}
