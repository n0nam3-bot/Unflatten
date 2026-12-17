/**
 * Guarded head-only superellipse cross-sections from orthographic turntable views.
 *
 * Front/back masks define the head's X extent; right/left masks define its Z
 * extent. A conservative superellipse trims only the false rectangular corner
 * where these measured profiles overlap. It is deliberately restricted to the
 * upper head/face band; torso, shoulders, arms, skirt, and legs stay on the
 * silhouette/depth hull until component-aware cross-view tracking exists.
 *
 * This does not infer facial landmarks or semantic anatomy. The reconstructor
 * applies a 10% raw-volume trim cap and restores the exact hull on safety or
 * topology failure.
 */
import { projectHeightNormalizedPoint } from './turntable-coordinates.js?v=0.5.10';

const wrapDegrees = (value) => ((Number(value) % 360) + 360) % 360;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function profileAxis(angleDegrees) {
  const angle = wrapDegrees(angleDegrees);
  const cardinal = [0, 90, 180, 270].reduce((best, current) => {
    const gap = (a, b) => {
      const delta = Math.abs(a - b);
      return Math.min(delta, 360 - delta);
    };
    return gap(angle, current) < gap(angle, best) ? current : best;
  }, 0);
  const delta = Math.abs(angle - cardinal);
  if (Math.min(delta, 360 - delta) > 0.5) return { group: 'diagonal', axis: null, sign: 0 };
  if (cardinal === 0) return { group: 'front-back', axis: 'x', sign: 1 };
  if (cardinal === 180) return { group: 'front-back', axis: 'x', sign: -1 };
  if (cardinal === 90) return { group: 'left-right', axis: 'z', sign: 1 };
  return { group: 'left-right', axis: 'z', sign: -1 };
}

function viewHalfHeight(view) {
  return Math.max(1, Number(view.bounds?.halfHeight) || (view.height - 1) * 0.5);
}

function viewCenterX(view) {
  return Number.isFinite(view.bounds?.centerX) ? view.bounds.centerX : (view.width - 1) * 0.5;
}

function viewCenterY(view) {
  return Number.isFinite(view.bounds?.centerY) ? view.bounds.centerY : (view.height - 1) * 0.5;
}

/**
 * Extract the row-wise foreground run nearest the registered body centerline.
 * Each interval is expressed in shared half-character-height units, not in
 * pixels or per-view half-width units.
 */
function buildCentralRunIntervals(view, sign, options = {}) {
  const { width, height, mask } = view;
  const halfHeight = viewHalfHeight(view);
  const centerX = viewCenterX(view);
  const minimumRunPixels = Math.max(2, Math.floor(options.minimumRunPixels ?? 3));
  const maximumCenterOffset = clamp(Number(options.maximumCenterOffset ?? 0.22), 0.04, 0.5);
  const low = new Float32Array(height);
  const high = new Float32Array(height);
  low.fill(Number.NaN);
  high.fill(Number.NaN);
  let validRows = 0;

  for (let y = 0; y < height; y += 1) {
    const runs = [];
    let x = 0;
    while (x < width) {
      if (!mask[y * width + x]) { x += 1; continue; }
      const start = x;
      while (x + 1 < width && mask[y * width + x + 1]) x += 1;
      const end = x;
      x += 1;
      if (end - start + 1 < minimumRunPixels) continue;
      const a = sign * (start - centerX) / halfHeight;
      const b = sign * (end - centerX) / halfHeight;
      const intervalLow = Math.min(a, b);
      const intervalHigh = Math.max(a, b);
      const gap = intervalLow > 0 ? intervalLow : intervalHigh < 0 ? -intervalHigh : 0;
      runs.push({ low: intervalLow, high: intervalHigh, gap, width: intervalHigh - intervalLow });
    }
    if (!runs.length) continue;

    const centered = runs.filter((run) => run.gap <= 1e-6).sort((a, b) => b.width - a.width);
    let selected = centered[0] || null;
    if (!selected) {
      // Two nearby runs on opposite sides of the centerline usually indicate
      // separated legs. Do not choose one leg as the body's central profile.
      const left = runs.filter((run) => run.high < 0).sort((a, b) => b.high - a.high)[0];
      const right = runs.filter((run) => run.low > 0).sort((a, b) => a.low - b.low)[0];
      const pairedGap = left && right ? right.low - left.high : Infinity;
      const symmetricPair = left && right
        && left.gap <= maximumCenterOffset
        && right.gap <= maximumCenterOffset
        && pairedGap <= Number(options.separatedRunGapLimit ?? 0.16);
      if (symmetricPair) continue;
      selected = [...runs].sort((a, b) => a.gap - b.gap || b.width - a.width)[0];
    }
    if (selected && selected.gap <= maximumCenterOffset) {
      low[y] = selected.low;
      high[y] = selected.high;
      validRows += 1;
    }
  }
  return { low, high, validRows, halfHeight, centerY: viewCenterY(view) };
}

function intervalAtModelY(profile, modelY) {
  const row = profile.centerY - modelY * profile.halfHeight;
  if (!Number.isFinite(row) || row < -1 || row > profile.low.length) return null;
  const clampedRow = clamp(row, 0, profile.low.length - 1);
  const lower = Math.floor(clampedRow);
  const upper = Math.min(profile.low.length - 1, lower + 1);
  const lowerValid = Number.isFinite(profile.low[lower]) && Number.isFinite(profile.high[lower]);
  const upperValid = Number.isFinite(profile.low[upper]) && Number.isFinite(profile.high[upper]);
  if (lowerValid && upperValid) {
    const t = clampedRow - lower;
    return {
      low: profile.low[lower] * (1 - t) + profile.low[upper] * t,
      high: profile.high[lower] * (1 - t) + profile.high[upper] * t
    };
  }
  if (lowerValid) return { low: profile.low[lower], high: profile.high[lower] };
  if (upperValid) return { low: profile.low[upper], high: profile.high[upper] };
  // A one-row hole in an otherwise continuous silhouette is a raster artifact.
  for (let radius = 1; radius <= 2; radius += 1) {
    for (const candidate of [lower - radius, lower + radius]) {
      if (candidate < 0 || candidate >= profile.low.length) continue;
      if (Number.isFinite(profile.low[candidate]) && Number.isFinite(profile.high[candidate])) {
        return { low: profile.low[candidate], high: profile.high[candidate] };
      }
    }
  }
  return null;
}

/**
 * Intersect intervals from opposite views in their shared physical axis.
 * A missing row in one view is ignored; contradictory intervals disable the
 * ellipse at that row and leave the exact silhouette hull untouched.
 */
function combinedAxisInterval(profiles, modelY) {
  let low = -Infinity;
  let high = Infinity;
  let contributors = 0;
  for (const profile of profiles) {
    const interval = intervalAtModelY(profile.intervals || profile, modelY);
    if (!interval) continue;
    low = Math.max(low, interval.low);
    high = Math.min(high, interval.high);
    contributors += 1;
  }
  if (!contributors || !Number.isFinite(low) || !Number.isFinite(high) || high - low < 0.012) return null;
  return { low, high, center: (low + high) * 0.5, radius: (high - low) * 0.5, contributors };
}

/**
 * Retained for diagnostics and older unit tests; the production fusion now
 * uses measured interval cross-sections instead of a pixel-scale smooth-min.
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
    for (let column = 0; column < width; column += 1) {
      let nearest = Infinity;
      let inside = false;
      for (const [start, end] of runs) {
        if (column >= start && column <= end) {
          inside = true;
          nearest = Math.min(column - start + 1, end - column + 1);
          break;
        }
        const gap = column < start ? start - column : column > end ? column - end : 0;
        nearest = Math.min(nearest, gap);
      }
      distances[rowOffset + column] = inside ? nearest : -nearest;
    }
  }
  return distances;
}

export function smoothCrossViewIntersection(first, second, radius) {
  if (!Number.isFinite(first)) return second;
  if (!Number.isFinite(second)) return first;
  const k = Math.max(0, Number(radius) || 0);
  if (k <= 1e-9) return Math.min(first, second);
  const blend = Math.max(k - Math.abs(first - second), 0) / k;
  return Math.min(first, second) - (blend * blend * k * 0.25);
}


/** Keep experimental head shaping from becoming another broad model rewrite. */
export function isHeadProfileWithinSafetyLimit(rawHullVoxelCount, trimmedVoxelCount, maximumFraction = 0.10) {
  const raw = Number(rawHullVoxelCount);
  const trimmed = Number(trimmedVoxelCount);
  const fraction = clamp(Number(maximumFraction), 0, 0.25);
  return Number.isFinite(raw) && Number.isFinite(trimmed)
    && raw > 0 && trimmed >= 0 && trimmed <= raw * fraction;
}

/**
 * Create the production shared cross-section evaluator.
 * `evaluateInto` returns NaN outside the central front/side profile rectangle;
 * inside that rectangle it returns 1 - (x/rx)^2 - (z/rz)^2. The caller applies
 * it only to voxels already inside every raw silhouette, so it can trim false
 * rectangular corners but cannot expand the original visual hull.
 */
export function createCrossViewProfileField(views, dimensions, resolution, options = {}) {
  if (!Array.isArray(views) || views.length < 2 || !dimensions
    || !Number.isFinite(dimensions.width) || !Number.isFinite(dimensions.height)
    || !Number.isFinite(dimensions.depth) || dimensions.height <= 0
    || !Number.isInteger(resolution) || resolution < 8) {
    return { active: false, reason: 'Cross-section fusion requires registered views and valid model dimensions.' };
  }
  const profiles = views.map((view, index) => {
    if (!(view.mask instanceof Uint8Array) || !Number.isInteger(view.width) || !Number.isInteger(view.height)
      || view.mask.length !== view.width * view.height) return null;
    const direction = profileAxis(view.angleDegrees ?? 0);
    return {
      view, index, ...direction,
      halfHeight: viewHalfHeight(view),
      centerX: viewCenterX(view),
      centerY: viewCenterY(view),
      cosine: Math.cos(Number(view.angleDegrees ?? 0) * Math.PI / 180),
      sine: Math.sin(Number(view.angleDegrees ?? 0) * Math.PI / 180),
      intervals: direction.axis ? buildCentralRunIntervals(view, direction.sign, options) : null
    };
  });
  if (profiles.some((profile) => !profile)) {
    return { active: false, reason: 'One or more views lack a valid silhouette mask.' };
  }
  const frontBack = profiles.filter((profile) => profile.group === 'front-back');
  const leftRight = profiles.filter((profile) => profile.group === 'left-right');
  if (!frontBack.length || !leftRight.length) {
    return { active: false, reason: 'Both front/back width and left/right depth profiles are required.' };
  }
  const frontBackProfiles = frontBack.filter((profile) => profile.intervals);
  const leftRightProfiles = leftRight.filter((profile) => profile.intervals);
  const validFrontRows = frontBack.reduce((sum, profile) => sum + profile.intervals.validRows, 0);
  const validSideRows = leftRight.reduce((sum, profile) => sum + profile.intervals.validRows, 0);
  if (validFrontRows < 8 || validSideRows < 8) {
    return { active: false, reason: 'Too few stable central profile rows were found; the exact silhouette intersection was retained.' };
  }

  const headMinimumModelY = clamp(Number(options.headMinimumModelY ?? 0.42), 0.20, 0.85);
  const headMaximumModelY = clamp(Number(options.headMaximumModelY ?? 0.995), headMinimumModelY + 0.05, 1);
  const shapePower = clamp(Number(options.shapePower ?? 2.8), 2.2, 4.0);
  const minimumRadius = clamp(Number(options.minimumHalfRadius ?? 0.018), 0.006, 0.08);
  // The voxel loop repeats the same model Y for every X/Z cell in a volume
  // layer. Precompute the paired intervals once per layer to keep mobile CPU
  // cost bounded instead of rescanning profile rows for every voxel.
  const crossSections = new Array(resolution);
  for (let rowIndex = 0; rowIndex < resolution; rowIndex += 1) {
    const modelY = -1 + ((rowIndex + 0.5) * 2) / resolution;
    const xInterval = combinedAxisInterval(frontBackProfiles, modelY);
    const zInterval = combinedAxisInterval(leftRightProfiles, modelY);
    crossSections[rowIndex] = xInterval && zInterval
      && xInterval.radius >= minimumRadius && zInterval.radius >= minimumRadius
      ? { xInterval, zInterval }
      : null;
  }
  const evaluateInto = (modelX, modelY, modelZ, pixelBuffer, insideBuffer) => {
    for (let index = 0; index < profiles.length; index += 1) {
      const profile = profiles[index];
      const projectedX = modelX * profile.cosine + modelZ * profile.sine;
      const pixelX = Math.round(profile.centerX + projectedX * profile.halfHeight);
      const pixelY = Math.round(profile.centerY - modelY * profile.halfHeight);
      let pixel = -1;
      let rawInside = false;
      if (pixelX >= 0 && pixelX < profile.view.width && pixelY >= 0 && pixelY < profile.view.height) {
        pixel = pixelY * profile.view.width + pixelX;
        rawInside = profile.view.mask[pixel] !== 0;
      }
      if (pixelBuffer) pixelBuffer[index] = pixel;
      if (insideBuffer) insideBuffer[index] = rawInside ? 1 : 0;
    }

    const rowIndex = clamp(Math.floor((modelY + 1) * 0.5 * resolution), 0, resolution - 1);
    // Do not apply a global ellipse to every horizontal row. That previous
    // experiment distorted shoulders, torso, skirt, and limbs because unrelated
    // components share image rows. Restrict this conservative cross-section prior
    // to the head/face band; the rest of the character stays on the measured hull.
    if (modelY < headMinimumModelY || modelY > headMaximumModelY) return Number.NaN;
    const section = crossSections[rowIndex];
    if (!section) return Number.NaN;
    const { xInterval, zInterval } = section;
    // Only shape the paired central head region. Disconnected limb/leg runs and
    // rows where the central run is absent retain the exact silhouette hull.
    if (modelX < xInterval.low || modelX > xInterval.high
      || modelZ < zInterval.low || modelZ > zInterval.high) return Number.NaN;
    const normalizedX = (modelX - xInterval.center) / xInterval.radius;
    const normalizedZ = (modelZ - zInterval.center) / zInterval.radius;
    // A rounded-square superellipse keeps the measured front and side contours
    // while trimming only the false rectangular corner. Exponent > 2 is less
    // aggressive than a true ellipse and preserves more of the source silhouette.
    return 1 - Math.pow(Math.abs(normalizedX), shapePower) - Math.pow(Math.abs(normalizedZ), shapePower);
  };

  const evaluate = (point) => {
    if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) {
      throw new TypeError('Cross-section evaluation requires a finite 3D point.');
    }
    const pixelBuffer = new Int32Array(profiles.length);
    const insideBuffer = new Uint8Array(profiles.length);
    const value = evaluateInto(point[0], point[1], point[2], pixelBuffer, insideBuffer);
    const exactInside = insideBuffer.every((value) => value !== 0);
    const profileApplied = Number.isFinite(value);
    const inside = exactInside && (!profileApplied || value >= -1e-6);
    return {
      value,
      inside,
      exactInside,
      profileApplied,
      trimmed: exactInside && profileApplied && value < -1e-6,
      projections: Array.from(pixelBuffer, (pixel, index) => ({ pixel, inside: insideBuffer[index] !== 0 }))
    };
  };

  return {
    active: true,
    mode: 'head-only-superellipse-cross-sections',
    headMinimumModelY,
    headMaximumModelY,
    shapePower,
    viewCount: profiles.length,
    frontBackViewCount: frontBack.length,
    leftRightViewCount: leftRight.length,
    diagonalViewCount: profiles.length - frontBack.length - leftRight.length,
    validFrontProfileRows: validFrontRows,
    validSideProfileRows: validSideRows,
    evaluate,
    evaluateInto
  };
}
