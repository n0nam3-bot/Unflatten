import { estimateSilhouetteCenterX } from './turntable-coordinates.js';

/**
 * Deterministic, browser-only component-profile template fitting.
 *
 * v0.7.4 builds a single blended implicit surface from measured body profiles
 * and front/back appendage contours. A smooth-union signed-distance field
 * removes the intersecting closed-shell seams of the earlier proxy. This is
 * still a geometric proxy, not semantic anatomy, a skeletal rig, or a UV atlas.
 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) * 0.5;
};

function validView(view) {
  return view && view.mask instanceof Uint8Array
    && Number.isInteger(view.width) && Number.isInteger(view.height)
    && view.width > 0 && view.height > 0
    && view.mask.length === view.width * view.height
    && view.bounds && Number.isFinite(view.bounds.minY)
    && Number.isFinite(view.bounds.maxY)
    && view.bounds.maxY >= view.bounds.minY
    && Number.isFinite(Number(view.angleDegrees ?? view.angle))
    && !view.mirrored;
}

function scanRuns(view, y) {
  const { mask, width, bounds } = view;
  const row = clamp(Math.round(y), bounds.minY, bounds.maxY);
  const runs = [];
  let start = -1;
  for (let x = Math.max(0, bounds.minX); x <= Math.min(width - 1, bounds.maxX); x += 1) {
    const foreground = mask[row * width + x] !== 0;
    if (foreground && start < 0) start = x;
    if ((!foreground || x === Math.min(width - 1, bounds.maxX)) && start >= 0) {
      const end = foreground && x === Math.min(width - 1, bounds.maxX) ? x : x - 1;
      runs.push({ left: start, right: end, center: (start + end) * 0.5, half: (end - start + 1) * 0.5 });
      start = -1;
    }
  }
  return runs;
}

/**
 * Use the same robust widest-mid-body-run origin as the production turntable
 * coordinate system. A full silhouette bounding-box midpoint can land on a
 * detached hand/hair extension and incorrectly select that run as the camera
 * origin, shifting profile fitting, arm tracks, and photo projection together.
 */
function estimateViewCenterline(view) {
  const center = estimateSilhouetteCenterX(view.mask, view.width, view.height, view.bounds);
  if (Number.isFinite(center)) return center;
  return Number.isFinite(view.bounds?.centerX)
    ? view.bounds.centerX : (view.bounds.minX + view.bounds.maxX) * 0.5;
}

function measureAt(view, centerX, t) {
  const { bounds, height } = view;
  const bodyY = bounds.minY + clamp(t, 0, 1) * Math.max(1, bounds.height - 1);
  const band = Math.max(1, bounds.height * 0.006);
  const samples = [];
  for (const y of [bodyY - band, bodyY, bodyY + band]) {
    const runs = scanRuns(view, y);
    if (!runs.length) continue;
    const central = runs.find((run) => run.left <= centerX && run.right >= centerX)
      || [...runs].sort((a, b) => Math.abs(a.center - centerX) - Math.abs(b.center - centerX))[0];
    const centralHalf = central.left <= centerX && central.right >= centerX
      ? Math.max(0.5, Math.min(centerX - central.left + 0.5, central.right - centerX + 0.5))
      : central.half;
    const outerHalf = Math.max(...runs.map((run) => Math.max(
      Math.abs(run.left - centerX),
      Math.abs(run.right - centerX)
    )));
    samples.push({
      centralHalf: Math.max(0.5, centralHalf),
      outerHalf: Math.max(centralHalf, outerHalf),
      screenMin: central.left - centerX,
      screenMax: central.right - centerX
    });
  }
  if (!samples.length) return null;
  return {
    centralHalf: median(samples.map((item) => item.centralHalf)),
    outerHalf: median(samples.map((item) => item.outerHalf)),
    screenMin: median(samples.map((item) => item.screenMin)),
    screenMax: median(samples.map((item) => item.screenMax)),
    pixelY: bodyY,
    pixelHeight: Math.max(1, height)
  };
}

/**
 * Solve r(theta)^2 = rx^2 cos(theta)^2 + rz^2 sin(theta)^2.
 * A small diagonal prior stabilizes nearly repeated angles; one-axis-only
 * layouts fall back to a conservative depth/width ratio instead of exploding.
 */
function solveEllipseRadius(observations, fallbackRatio = 0.56) {
  let aa = 0, ab = 0, bb = 0, ay = 0, by = 0;
  for (const observation of observations) {
    const theta = observation.angleDegrees * Math.PI / 180;
    const c = Math.cos(theta) ** 2;
    const s = Math.sin(theta) ** 2;
    const y = observation.radius ** 2;
    const weight = observation.weight ?? 1;
    aa += weight * c * c;
    ab += weight * c * s;
    bb += weight * s * s;
    ay += weight * c * y;
    by += weight * s * y;
  }
  const determinant = aa * bb - ab * ab;
  if (observations.length < 2 || determinant < 1e-7) {
    const dominant = observations.reduce((best, item) => item.radius > best ? item.radius : best, 0);
    return { rx: Math.max(0.012, dominant), rz: Math.max(0.012, dominant * fallbackRatio), conditioned: false };
  }
  const rxSquared = (ay * bb - by * ab) / determinant;
  const rzSquared = (by * aa - ay * ab) / determinant;
  if (!Number.isFinite(rxSquared) || !Number.isFinite(rzSquared)
    || rxSquared <= 0 || rzSquared <= 0) {
    const dominant = Math.max(...observations.map((item) => item.radius));
    return { rx: Math.max(0.012, dominant), rz: Math.max(0.012, dominant * fallbackRatio), conditioned: false };
  }
  return {
    rx: Math.sqrt(rxSquared),
    rz: Math.sqrt(rzSquared),
    conditioned: true
  };
}



/**
 * Trace detached left/right foreground runs in the front and back silhouettes.
 * These measured curves replace the old fixed-offset arm/leg placement. Only
 * real cardinal observations participate; mirrored images are never evidence.
 */
function interpolateSeries(values, fallback) {
  const output = values.map((value) => Number.isFinite(value) ? value : null);
  const valid = output.map((value, index) => value === null ? -1 : index).filter((index) => index >= 0);
  if (!valid.length) return output.map(() => fallback);
  for (let index = 0; index < output.length; index += 1) {
    if (output[index] !== null) continue;
    const before = valid.filter((candidate) => candidate < index).at(-1);
    const after = valid.find((candidate) => candidate > index);
    if (before === undefined) output[index] = output[after];
    else if (after === undefined) output[index] = output[before];
    else {
      const amount = (index - before) / (after - before);
      output[index] = output[before] * (1 - amount) + output[after] * amount;
    }
  }
  return output.map((value, index) => {
    const before = output[Math.max(0, index - 1)];
    const after = output[Math.min(output.length - 1, index + 1)];
    return before * 0.22 + value * 0.56 + after * 0.22;
  });
}

function chooseDetachedRun(view, centerX, t, screenSide, maxGapFraction) {
  const { bounds } = view;
  const bodyY = bounds.minY + clamp(t, 0, 1) * Math.max(1, bounds.height - 1);
  const band = Math.max(1, Math.round(bounds.height * 0.004));
  const candidates = [];
  for (const y of [bodyY - band, bodyY, bodyY + band]) {
    const runs = scanRuns(view, y);
    if (!runs.length) continue;
    const central = runs.find((run) => run.left <= centerX && run.right >= centerX)
      || [...runs].sort((a, b) => Math.abs(a.center - centerX) - Math.abs(b.center - centerX))[0];
    const sideRuns = runs.filter((run) => screenSide < 0
      ? run.right < centerX
      : run.left > centerX);
    if (!sideRuns.length) continue;
    const run = sideRuns.sort((a, b) => {
      const gapA = screenSide < 0 ? central.left - a.right : a.left - central.right;
      const gapB = screenSide < 0 ? central.left - b.right : b.left - central.right;
      return gapA - gapB;
    })[0];
    const gap = screenSide < 0 ? central.left - run.right - 1 : run.left - central.right - 1;
    const offset = Math.abs(run.center - centerX);
    if (gap < 1 || gap > bounds.height * maxGapFraction) continue;
    if (offset > bounds.height * 0.30 || run.half < Math.max(1, bounds.height * 0.0025)) continue;
    candidates.push(run);
  }
  if (!candidates.length) return null;
  return {
    center: median(candidates.map((run) => run.center)),
    half: median(candidates.map((run) => run.half))
  };
}

function buildSideTrack(views, part, worldSide, targetHeight, sampleCount) {
  const start = part === 'arm' ? 0.29 : 0.585;
  const end = part === 'arm' ? 0.605 : 0.99;
  const centerValues = Array(sampleCount).fill(null);
  const radiusValues = Array(sampleCount).fill(null);
  const observations = Array(sampleCount).fill(0);

  for (const view of views) {
    const angle = ((view.angleDegrees % 360) + 360) % 360;
    const nearestCardinal = Math.min(
      Math.abs(angle), Math.abs(angle - 180), Math.abs(angle - 360)
    );
    if (nearestCardinal > 2) continue;
    const orientation = Math.cos(angle * Math.PI / 180) >= 0 ? 1 : -1;
    const screenSide = worldSide * orientation;
    const centerX = view.templateCenterX;
    const scale = targetHeight / Math.max(1, view.bounds.height);
    for (let index = 0; index < sampleCount; index += 1) {
      const t = start + (end - start) * index / (sampleCount - 1);
      const run = chooseDetachedRun(view, centerX, t, screenSide, part === 'arm' ? 0.105 : 0.13);
      if (!run) continue;
      const center = (run.center - centerX) * scale * orientation;
      const radius = run.half * scale;
      centerValues[index] = Number.isFinite(centerValues[index])
        ? median([centerValues[index], center]) : center;
      radiusValues[index] = Number.isFinite(radiusValues[index])
        ? median([radiusValues[index], radius]) : radius;
      observations[index] += 1;
    }
  }

  const supportedSamples = observations.filter((count) => count > 0).length;
  const defaultCenter = worldSide * (part === 'arm' ? targetHeight * 0.17 : targetHeight * 0.075);
  const defaultRadius = part === 'arm' ? targetHeight * 0.025 : targetHeight * 0.032;
  const centers = interpolateSeries(centerValues, defaultCenter);
  const radii = interpolateSeries(radiusValues, defaultRadius).map((value) =>
    clamp(value, part === 'arm' ? 0.012 : 0.014, part === 'arm' ? 0.082 : 0.095)
  );
  return {
    part,
    side: worldSide < 0 ? 'left' : 'right',
    start,
    end,
    supportedSamples,
    observations: observations.reduce((sum, value) => sum + value, 0),
    points: centers.map((centerX, index) => ({
      t: start + (end - start) * index / (sampleCount - 1),
      centerX,
      radiusX: radii[index],
      observations: observations[index]
    }))
  };
}


/**
 * Fit bounded appendage depth radii from genuine side photographs. Arm and leg
 * calls use separate height intervals and independent radius bounds. A sleeve
 * touching the torso remains valid complete-envelope evidence; the side views
 * provide unsigned depth magnitude while front/back views retain left/right identity.
 */
function buildFrontDepthTrack(views, part, targetHeight, sampleCount) {
  const start = part === 'arm' ? 0.29 : 0.585;
  const end = part === 'arm' ? 0.605 : 0.99;
  const centerValues = Array(sampleCount).fill(null);
  const radiusValues = Array(sampleCount).fill(null);
  const observations = Array(sampleCount).fill(0);

  for (const view of views) {
    const angle = ((view.angleDegrees % 360) + 360) % 360;
    const sideDistance = Math.min(Math.abs(angle - 90), Math.abs(angle - 270));
    if (sideDistance > 2) continue;
    const centerX = view.templateCenterX;
    const scale = targetHeight / Math.max(1, view.bounds.height);

    for (let index = 0; index < sampleCount; index += 1) {
      const t = start + (end - start) * index / (sampleCount - 1);
      const bodyY = view.bounds.minY + clamp(t, 0, 1) * Math.max(1, view.bounds.height - 1);
      const band = Math.max(1, Math.round(view.bounds.height * 0.004));
      const extents = [];
      for (const y of [bodyY - band, bodyY, bodyY + band]) {
        const runs = scanRuns(view, y);
        if (!runs.length) continue;
        // A side-view sleeve commonly touches the jacket/torso in the binary
        // foreground mask. Searching only for a detached run (the v0.7.4
        // behavior) therefore returned zero support on the maintained photos.
        // Measure the complete side silhouette's half-depth instead. This is
        // intentionally unsigned: a side photograph constrains depth magnitude
        // but cannot prove front/back camera labeling or left/right arm identity.
        const left = Math.min(...runs.map((run) => run.left));
        const right = Math.max(...runs.map((run) => run.right));
        const halfExtent = Math.max(Math.abs(centerX - left), Math.abs(right - centerX));
        if (!Number.isFinite(halfExtent) || halfExtent < view.bounds.height * 0.012
          || halfExtent > view.bounds.height * 0.22) continue;
        extents.push(halfExtent * scale);
      }
      if (!extents.length) continue;
      const silhouetteHalfDepth = median(extents);
      // The maintained profile reference places the hanging sleeves behind
      // the torso centreline. Side views still provide unsigned depth only;
      // the posterior sign is an explicit character-shape prior, while
      // front/back contours remain the sole source of bilateral X identity.
      // The v0.7.7 radius multiplier left sleeves and calves almost planar:
      // it frequently collapsed to the minimum clamp despite valid side data.
      // Use separate, bounded volumetric radii for the two appendage regions.
      // The side camera still supplies magnitude only, never left/right identity.
      const centerZ = part === 'arm'
        ? -clamp(silhouetteHalfDepth * 0.36, targetHeight * 0.018, targetHeight * 0.065)
        : 0;
      const radiusFactor = part === 'arm' ? 0.34 : 0.36;
      const radiusMinimum = part === 'arm' ? targetHeight * 0.020 : targetHeight * 0.022;
      const radiusMaximum = part === 'arm' ? targetHeight * 0.040 : targetHeight * 0.042;
      const radiusZ = clamp(silhouetteHalfDepth * radiusFactor, radiusMinimum, radiusMaximum);
      centerValues[index] = Number.isFinite(centerValues[index])
        ? median([centerValues[index], centerZ]) : centerZ;
      radiusValues[index] = Number.isFinite(radiusValues[index])
        ? median([radiusValues[index], radiusZ]) : radiusZ;
      observations[index] += 1;
    }
  }

  const centers = interpolateSeries(centerValues, part === 'arm' ? -targetHeight * 0.060 : 0);
  const radii = interpolateSeries(radiusValues, targetHeight * (part === 'arm' ? 0.030 : 0.032)).map((value) =>
    clamp(value, targetHeight * 0.018, targetHeight * 0.042)
  );
  const support = observations.map((count) => count > 0 ? 1 : 0);
  return {
    part,
    start,
    end,
    supportedSamples: observations.filter((count) => count > 0).length,
    observations: observations.reduce((sum, value) => sum + value, 0),
    points: centers.map((centerZ, index) => ({
      t: start + (end - start) * index / (sampleCount - 1),
      centerZ,
      radiusZ: radii[index],
      support: support[index],
      observations: observations[index]
    }))
  };
}

/** Public diagnostic fitter for image-derived bilateral appendage centerlines. */
export function fitContourComponentTracks(inputViews, options = {}) {
  const views = (Array.isArray(inputViews) ? inputViews : []).filter(validView).map((view) => ({
    ...view,
    angleDegrees: ((Number(view.angleDegrees ?? view.angle) % 360) + 360) % 360,
    templateCenterX: Number.isFinite(view.templateCenterX) ? view.templateCenterX : estimateViewCenterline(view)
  }));
  const targetHeight = clamp(Number(options.targetHeight) || 1.8, 0.5, 4);
  const sampleCount = clamp(Math.floor(Number(options.trackSamples) || 40), 24, 64);
  const arms = {
    left: buildSideTrack(views, 'arm', -1, targetHeight, sampleCount),
    right: buildSideTrack(views, 'arm', 1, targetHeight, sampleCount)
  };
  const legs = {
    left: buildSideTrack(views, 'leg', -1, targetHeight, sampleCount),
    right: buildSideTrack(views, 'leg', 1, targetHeight, sampleCount)
  };
  const armDepth = buildFrontDepthTrack(views, 'arm', targetHeight, sampleCount);
  const legDepth = buildFrontDepthTrack(views, 'leg', targetHeight, sampleCount);
  return {
    arms,
    legs,
    armDepth,
    legDepth,
    sampleCount,
    supportedArmSamples: arms.left.supportedSamples + arms.right.supportedSamples,
    supportedLegSamples: legs.left.supportedSamples + legs.right.supportedSamples,
    supportedArmDepthSamples: armDepth.supportedSamples,
    supportedLegDepthSamples: legDepth.supportedSamples,
    genuineCardinalViews: views.filter((view) => {
      const angle = view.angleDegrees;
      return Math.min(Math.abs(angle), Math.abs(angle - 180), Math.abs(angle - 360)) <= 2;
    }).length
  };
}

function sampleContourTrack(track, t, key = 'centerX') {
  if (!track?.points?.length) return 0;
  const coordinate = clamp((t - track.start) / Math.max(1e-6, track.end - track.start), 0, 1)
    * (track.points.length - 1);
  const low = Math.floor(coordinate);
  const high = Math.min(track.points.length - 1, low + 1);
  const amount = coordinate - low;
  return track.points[low][key] * (1 - amount) + track.points[high][key] * amount;
}

function smoothValues(values) {
  return values.map((value, index) => {
    const before = values[Math.max(0, index - 1)];
    const after = values[Math.min(values.length - 1, index + 1)];
    return before * 0.2 + value * 0.6 + after * 0.2;
  });
}

/** Fill only gaps bracketed by real observations; do not invent silhouette bounds above or below a view's support. */
function interpolateSupportedIntervals(values) {
  const output = values.map((value) => value && Number.isFinite(value.min) && Number.isFinite(value.max)
    ? { ...value } : null);
  const valid = output.map((value, index) => value ? index : -1).filter((index) => index >= 0);
  for (let index = 0; index < output.length; index += 1) {
    if (output[index]) continue;
    const before = valid.filter((candidate) => candidate < index).at(-1);
    const after = valid.find((candidate) => candidate > index);
    if (before === undefined || after === undefined) continue;
    const amount = (index - before) / (after - before);
    output[index] = {
      angleDegrees: output[before].angleDegrees,
      min: output[before].min * (1 - amount) + output[after].min * amount,
      max: output[before].max * (1 - amount) + output[after].max * amount
    };
  }
  return output;
}

/**
 * Measure normalized front/side/diagonal profiles. Profile radii are expressed
 * in units of target character height, so all camera directions share scale.
 */
/**
 * Measure asymmetric fore/aft silhouette bounds from genuine cardinal side
 * photographs. Right (90°) and Left (270°) screen coordinates are converted
 * into one canonical +Z-facing frame before observations are combined.
 * Each height section retains its own centre and radius; no global ellipse is
 * imposed on the complete character. Mirrored views are excluded upstream.
 */
function fitAsymmetricSideProfiles(views, targetHeight, sampleCount) {
  const observations = Array.from({ length: sampleCount }, () => []);
  let contributingViewCount = 0;

  for (const view of views) {
    const angle = ((Number(view.angleDegrees ?? view.angle) % 360) + 360) % 360;
    const rightDistance = Math.min(Math.abs(angle - 90), Math.abs(angle - 450));
    const leftDistance = Math.min(Math.abs(angle - 270), Math.abs(angle - 630));
    if (Math.min(rightDistance, leftDistance) > 2) continue;

    const screenToWorldSign = Math.sin(angle * Math.PI / 180) >= 0 ? 1 : -1;
    const centerX = Number.isFinite(view.templateCenterX)
      ? view.templateCenterX : estimateViewCenterline(view);
    const scale = targetHeight / Math.max(1, view.bounds.height);
    let viewContributed = false;

    for (let index = 0; index < sampleCount; index += 1) {
      const t = index / Math.max(1, sampleCount - 1);
      const bodyY = view.bounds.minY + t * Math.max(1, view.bounds.height - 1);
      const band = Math.max(1, Math.round(view.bounds.height * 0.004));
      const rowBounds = [];

      for (const y of [bodyY - band, bodyY, bodyY + band]) {
        const runs = scanRuns(view, y);
        if (!runs.length) continue;
        const central = runs.find((run) => run.left <= centerX && run.right >= centerX)
          || [...runs].sort((a, b) => Math.abs(a.center - centerX) - Math.abs(b.center - centerX))[0];
        const first = (central.left - centerX) * scale * screenToWorldSign;
        const second = (central.right - centerX) * scale * screenToWorldSign;
        rowBounds.push({ back: Math.min(first, second), front: Math.max(first, second) });
      }

      if (!rowBounds.length) continue;
      observations[index].push({
        back: median(rowBounds.map((item) => item.back)),
        front: median(rowBounds.map((item) => item.front))
      });
      viewContributed = true;
    }

    if (viewContributed) contributingViewCount += 1;
  }

  const sections = observations.map((items) => ({
    viewCount: items.length,
    backZ: items.length ? median(items.map((item) => item.back)) : null,
    frontZ: items.length ? median(items.map((item) => item.front)) : null
  }));
  return {
    sections,
    supportedSections: sections.filter((item) => item.viewCount > 0).length,
    contributingViewCount
  };
}

export function fitTemplateProfiles(inputViews, options = {}) {
  const views = (Array.isArray(inputViews) ? inputViews : []).filter(validView);
  if (views.length < 3) {
    throw new Error('Template fitting needs at least three genuine, non-duplicate directional photos.');
  }
  const targetHeight = clamp(Number(options.targetHeight) || 1.8, 0.5, 4);
  // More vertical samples preserve small but important head-profile changes
  // (forehead, nose bridge/tip, lips and chin) before the surface is rasterized.
  // The implicit volume remains independently bounded by its mobile grid.
  const sampleCount = clamp(Math.floor(Number(options.profileSamples) || 96), 24, 112);
  const registered = views.map((view) => ({
    ...view,
    angleDegrees: ((Number(view.angleDegrees ?? view.angle) % 360) + 360) % 360,
    templateCenterX: estimateViewCenterline(view)
  }));
  const profiles = [];
  const contourTracks = fitContourComponentTracks(registered, { targetHeight });
  let conditionedSections = 0;

  for (let index = 0; index < sampleCount; index += 1) {
    const t = index / (sampleCount - 1);
    const centralObservations = [];
    const outerObservations = [];
    const viewBounds = [];
    for (const view of registered) {
      const measurement = measureAt(view, view.templateCenterX, t);
      if (!measurement) {
        viewBounds.push(null);
        continue;
      }
      const scale = targetHeight / Math.max(1, view.bounds.height);
      const angle = view.angleDegrees;
      centralObservations.push({
        angleDegrees: angle,
        radius: measurement.centralHalf * scale,
        weight: 1
      });
      outerObservations.push({
        angleDegrees: angle,
        radius: measurement.outerHalf * scale,
        weight: 1
      });
      viewBounds.push({
        angleDegrees: angle,
        min: measurement.screenMin * scale,
        max: measurement.screenMax * scale
      });
    }
    const central = solveEllipseRadius(centralObservations);
    const outer = solveEllipseRadius(outerObservations);
    if (central.conditioned) conditionedSections += 1;
    profiles.push({
      t,
      width: clamp(central.rx, 0.012, targetHeight * 0.48),
      depth: clamp(central.rz, 0.012, targetHeight * 0.42),
      outerWidth: clamp(Math.max(central.rx, outer.rx), 0.012, targetHeight * 0.49),
      outerDepth: clamp(Math.max(central.rz, outer.rz), 0.012, targetHeight * 0.44),
      viewBounds
    });
  }

  for (let viewIndex = 0; viewIndex < registered.length; viewIndex += 1) {
    const filled = interpolateSupportedIntervals(profiles.map((profile) => profile.viewBounds[viewIndex]));
    for (let index = 0; index < profiles.length; index += 1) profiles[index].viewBounds[viewIndex] = filled[index];
  }

  const smoothField = (field) => smoothValues(profiles.map((profile) => profile[field]));
  const width = smoothField('width');
  const depth = smoothField('depth');
  const outerWidth = smoothField('outerWidth');
  const outerDepth = smoothField('outerDepth');
  for (let index = 0; index < profiles.length; index += 1) {
    profiles[index].width = width[index];
    profiles[index].depth = depth[index];
    profiles[index].outerWidth = Math.max(width[index], outerWidth[index]);
    profiles[index].outerDepth = Math.max(depth[index], outerDepth[index]);
  }

  // A side silhouette is not generally symmetric around the torso axis:
  // the face projects anteriorly while hair, garments, and footwear extend
  // behind it. Preserve that measured offset section-by-section instead of
  // forcing both side profiles into one centred ellipse.
  const sideProfileFit = fitAsymmetricSideProfiles(registered, targetHeight, sampleCount);
  const hasSideProfileEvidence = sideProfileFit.supportedSections > 0;
  const backTrack = hasSideProfileEvidence
    ? interpolateSeries(sideProfileFit.sections.map((item) => Number.isFinite(item.backZ) ? item.backZ : null), 0)
    : profiles.map((profile) => -profile.depth);
  const frontTrack = hasSideProfileEvidence
    ? interpolateSeries(sideProfileFit.sections.map((item) => Number.isFinite(item.frontZ) ? item.frontZ : null), 0)
    : profiles.map((profile) => profile.depth);
  const smoothBack = smoothValues(backTrack);
  const smoothFront = smoothValues(frontTrack);
  let retainedFaceRelief = 0;
  let retainedFaceReliefSamples = 0;
  for (let index = 0; index < profiles.length; index += 1) {
    let backZ = smoothBack[index];
    let frontZ = smoothFront[index];
    const sectionT = index / Math.max(1, profiles.length - 1);
    if (sectionT >= 0.075 && sectionT <= 0.285) {
      // The nose/lip/chin silhouette is a real geometric signal in the side
      // photograph. A uniform three-row average was erasing those protrusions
      // into a generic oval head. Restore a bounded portion of the robust raw
      // side-contour residual only across the facial height range; keep the
      // surrounding hair/skull and body smoothing unchanged.
      const rawResidual = frontTrack[index] - smoothFront[index];
      const faceRelief = clamp(rawResidual * 0.72, -targetHeight * 0.018, targetHeight * 0.032);
      frontZ = smoothFront[index] + faceRelief;
      retainedFaceRelief += Math.abs(faceRelief);
      retainedFaceReliefSamples += 1;
    }
    if (!(frontZ - backZ > 0.024)) {
      backZ = -profiles[index].depth;
      frontZ = profiles[index].depth;
    }
    const radius = clamp((frontZ - backZ) * 0.5, 0.012, targetHeight * 0.42);
    const centerLimit = Math.min(targetHeight * 0.12, radius * 0.42);
    profiles[index].depth = radius;
    profiles[index].depthCenter = clamp((frontZ + backZ) * 0.5, -centerLimit, centerLimit);
    profiles[index].outerDepth = Math.max(profiles[index].outerDepth, Math.abs(backZ), Math.abs(frontZ));
  }
  const centerlineDiagnostics = {
    method: 'shared-widest-mid-body-foreground-run',
    views: registered.map((view) => {
      const boundsCenterX = Number.isFinite(view.bounds.centerX)
        ? view.bounds.centerX : (view.bounds.minX + view.bounds.maxX) * 0.5;
      return {
        angleDegrees: view.angleDegrees,
        centerX: view.templateCenterX,
        boundsCenterX,
        offsetFromBoundsCenter: view.templateCenterX - boundsCenterX
      };
    })
  };
  const sideProfileDiagnostics = {
    supportedSections: sideProfileFit.supportedSections,
    contributingViewCount: sideProfileFit.contributingViewCount,
    faceContourReliefSamples: retainedFaceReliefSamples,
    meanRetainedFaceContourRelief: retainedFaceRelief / Math.max(1, retainedFaceReliefSamples),
    faceContourPolicy: 'bounded-raw-side-profile-relief-preserved-from-forehead-through-chin',
    centerlineDiagnostics
  };

  return {
    profiles,
    views: registered,
    targetHeight,
    sampleCount,
    conditionedSections,
    realViewCount: registered.length,
    contourTracks,
    sideProfileDiagnostics,
    crossSectionDiagnostics: {
      method: 'genuine-view-projection-strip-intersection',
      sourceViewCount: registered.length,
      measuredIntervalCount: profiles.reduce((count, profile) => count + profile.viewBounds.filter(Boolean).length, 0),
      viewAngles: registered.map((view) => view.angleDegrees)
    },
    dimensions: {
      width: Math.max(...profiles.map((profile) => profile.outerWidth)) * 2,
      height: targetHeight,
      depth: Math.max(...profiles.map((profile) => profile.outerDepth)) * 2
    }
  };
}

function profileAt(profiles, t) {
  const coordinate = clamp(t, 0, 1) * (profiles.length - 1);
  const low = Math.floor(coordinate);
  const high = Math.min(profiles.length - 1, low + 1);
  const amount = coordinate - low;
  const output = { t };
  for (const key of ['width', 'depth', 'outerWidth', 'outerDepth', 'depthCenter']) {
    output[key] = profiles[low][key] * (1 - amount) + profiles[high][key] * amount;
  }
  const lowBounds = profiles[low].viewBounds || [];
  const highBounds = profiles[high].viewBounds || [];
  output.viewBounds = Array.from({ length: Math.max(lowBounds.length, highBounds.length) }, (_, index) => {
    const a = lowBounds[index];
    const b = highBounds[index];
    if (a && b) return {
      angleDegrees: a.angleDegrees,
      min: a.min * (1 - amount) + b.min * amount,
      max: a.max * (1 - amount) + b.max * amount
    };
    return a || b || null;
  });
  return output;
}

function topologyDiagnostics(positions, indices) {
  const vertexCount = positions.length / 3;
  const edgeUse = new Map();
  const parent = new Uint32Array(vertexCount);
  const usedVertices = new Uint8Array(vertexCount);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) parent[vertex] = vertex;
  const findRoot = (vertex) => {
    let root = vertex;
    while (parent[root] !== root) root = parent[root];
    while (parent[vertex] !== vertex) {
      const next = parent[vertex];
      parent[vertex] = root;
      vertex = next;
    }
    return root;
  };
  const unite = (a, b) => {
    const rootA = findRoot(a), rootB = findRoot(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };
  let degenerateTriangleCount = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index], b = indices[index + 1], c = indices[index + 2];
    if (a === b || b === c || c === a) {
      degenerateTriangleCount += 1;
      continue;
    }
    usedVertices[a] = 1; usedVertices[b] = 1; usedVertices[c] = 1;
    unite(a, b); unite(b, c); unite(c, a);
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const low = Math.min(u, v), high = Math.max(u, v);
      const key = `${low}:${high}`;
      edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
    }
  }
  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  const roots = new Set();
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (usedVertices[vertex]) roots.add(findRoot(vertex));
  }
  for (const uses of edgeUse.values()) {
    if (uses === 1) boundaryEdgeCount += 1;
    else if (uses > 2) {
      nonManifoldEdgeCount += 1;
    }
  }
  return {
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    degenerateTriangleCount,
    edgeCount: edgeUse.size,
    connectedComponentCount: roots.size,
    watertight: boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && degenerateTriangleCount === 0,
    vertexCount
  };
}

/**
 * Close only tiny, simple boundary loops left by exact-zero marching-tetrahedra
 * corner cases. Larger openings and branched boundaries are intentionally
 * left untouched and remain visible in topology diagnostics.
 */
export function repairSmallBoundaryLoops(positions, indices, options = {}) {
  const outputPositions = Array.from(positions || []);
  const outputIndices = Array.from(indices || []);
  if (outputPositions.length % 3 !== 0 || outputIndices.length % 3 !== 0) {
    throw new TypeError('Boundary repair requires complete position and triangle triplets.');
  }
  const maxLoopEdges = clamp(Math.floor(Number(options.maxLoopEdges) || 8), 3, 16);
  const maxLoopRadius = clamp(Number(options.maxLoopRadius) || 0.04, 0.001, 0.12);
  const edgeMap = new Map();
  const keyOf = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;
  for (let index = 0; index < outputIndices.length; index += 3) {
    const a = outputIndices[index], b = outputIndices[index + 1], c = outputIndices[index + 2];
    for (const [from, to] of [[a, b], [b, c], [c, a]]) {
      const key = keyOf(from, to);
      const current = edgeMap.get(key);
      if (current) current.count += 1;
      else edgeMap.set(key, { from, to, count: 1 });
    }
  }
  const boundary = [...edgeMap.entries()].filter(([, edge]) => edge.count === 1);
  const adjacency = new Map();
  for (const [key, edge] of boundary) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
    adjacency.get(edge.from).push({ vertex: edge.to, key });
    adjacency.get(edge.to).push({ vertex: edge.from, key });
  }

  const visited = new Set();
  let cappedLoopCount = 0;
  let cappedEdgeCount = 0;
  for (const [initialKey, initialEdge] of boundary) {
    if (visited.has(initialKey)) continue;
    if (adjacency.get(initialEdge.from)?.length !== 2
      || adjacency.get(initialEdge.to)?.length !== 2) {
      visited.add(initialKey);
      continue;
    }
    const loop = [initialEdge.from];
    let previous = initialEdge.from;
    let current = initialEdge.to;
    visited.add(initialKey);
    let closed = false;
    while (loop.length <= maxLoopEdges) {
      if (current === loop[0]) { closed = true; break; }
      if (adjacency.get(current)?.length !== 2) break;
      loop.push(current);
      const nextEdge = adjacency.get(current).find((item) => item.vertex !== previous && !visited.has(item.key));
      if (!nextEdge) break;
      visited.add(nextEdge.key);
      previous = current;
      current = nextEdge.vertex;
    }
    if (!closed || loop.length < 3 || loop.length > maxLoopEdges) continue;

    const center = [0, 0, 0];
    for (const vertex of loop) {
      center[0] += outputPositions[vertex * 3];
      center[1] += outputPositions[vertex * 3 + 1];
      center[2] += outputPositions[vertex * 3 + 2];
    }
    center[0] /= loop.length; center[1] /= loop.length; center[2] /= loop.length;
    let radius = 0;
    for (const vertex of loop) {
      radius = Math.max(radius, Math.hypot(
        outputPositions[vertex * 3] - center[0],
        outputPositions[vertex * 3 + 1] - center[1],
        outputPositions[vertex * 3 + 2] - center[2]
      ));
    }
    if (radius > maxLoopRadius) continue;

    // The cap's perimeter direction must oppose the existing face direction.
    const firstBoundary = edgeMap.get(keyOf(loop[0], loop[1]));
    const followsExisting = firstBoundary.from === loop[0] && firstBoundary.to === loop[1];
    const capLoop = followsExisting
      ? [loop[0], ...loop.slice(1).reverse()]
      : loop;
    const centerIndex = outputPositions.length / 3;
    outputPositions.push(...center);
    for (let index = 0; index < capLoop.length; index += 1) {
      const a = capLoop[index];
      const b = capLoop[(index + 1) % capLoop.length];
      outputIndices.push(centerIndex, a, b);
    }
    cappedLoopCount += 1;
    cappedEdgeCount += loop.length;
  }

  const topology = topologyDiagnostics(outputPositions, outputIndices);
  return {
    positions: outputPositions,
    indices: outputIndices,
    cappedLoopCount,
    cappedEdgeCount,
    topology
  };
}

function srgbToLinearChannel(value) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgbChannel(value) {
  const channel = clamp(value, 0, 1);
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * (channel ** (1 / 2.4)) - 0.055;
}

/**
 * Read a sub-pixel photograph color without allowing transparent/background
 * mask pixels into the interpolation. At a silhouette edge, valid foreground
 * taps are renormalized; a tiny foreground fraction is rejected rather than
 * pulling background color into hair, sleeves, or skirt borders.
 */
function sampleMaskedBilinear(view, x, y) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const tx = x - x0, ty = y - y0;
  const taps = [
    [x0, y0, (1 - tx) * (1 - ty)],
    [x0 + 1, y0, tx * (1 - ty)],
    [x0, y0 + 1, (1 - tx) * ty],
    [x0 + 1, y0 + 1, tx * ty]
  ];
  const rgb = [0, 0, 0];
  const validTaps = [];
  let validWeight = 0;
  let dominantTap = null;
  for (const [px, py, weight] of taps) {
    if (weight <= 1e-8 || px < 0 || py < 0 || px >= view.width || py >= view.height) continue;
    const index = py * view.width + px;
    if (!view.mask[index]) continue;
    const offset = index * 4;
    const color = [view.pixels[offset] / 255, view.pixels[offset + 1] / 255, view.pixels[offset + 2] / 255];
    const tap = { color, weight };
    validTaps.push(tap);
    if (!dominantTap || weight > dominantTap.weight + 1e-12) dominantTap = tap;
    rgb[0] += color[0] * weight;
    rgb[1] += color[1] * weight;
    rgb[2] += color[2] * weight;
    validWeight += weight;
  }
  if (validWeight >= 0.32) {
    // Ordinary bilinear interpolation blurs high-contrast illustration edges:
    // a black eye/line-art texel mixed with adjacent skin/hair becomes a grey
    // fringe. Keep interpolation inside a coherent color region, but anchor a
    // sharp 2x2 neighborhood to its strongest bilinear texel. Low-contrast
    // neighborhoods retain the original smooth bilinear behavior.
    const maximumEdgeDistance = 0.22;
    const anchorLinear = dominantTap.color.map(srgbToLinearChannel);
    let maximumContrast = 0;
    for (const tap of validTaps) {
      if (tap.weight < 0.025) continue;
      const linear = tap.color.map(srgbToLinearChannel);
      const distance = Math.hypot(
        linear[0] - anchorLinear[0],
        linear[1] - anchorLinear[1],
        linear[2] - anchorLinear[2]
      );
      maximumContrast = Math.max(maximumContrast, distance);
    }
    if (validTaps.length > 1 && maximumContrast > maximumEdgeDistance) {
      const edgeRgb = [0, 0, 0];
      let edgeWeight = 0;
      for (const tap of validTaps) {
        const linear = tap.color.map(srgbToLinearChannel);
        const distance = Math.hypot(
          linear[0] - anchorLinear[0],
          linear[1] - anchorLinear[1],
          linear[2] - anchorLinear[2]
        );
        if (distance > maximumEdgeDistance) continue;
        edgeRgb[0] += tap.color[0] * tap.weight;
        edgeRgb[1] += tap.color[1] * tap.weight;
        edgeRgb[2] += tap.color[2] * tap.weight;
        edgeWeight += tap.weight;
      }
      const divisor = edgeWeight > 1e-8 ? edgeWeight : dominantTap.weight;
      const color = edgeWeight > 1e-8
        ? edgeRgb.map((value) => value / divisor)
        : dominantTap.color;
      return { color, support: validWeight, distance: 0, edgePreserved: true };
    }
    return { color: rgb.map((value) => value / validWeight), support: validWeight, distance: 0, edgePreserved: false };
  }

  // Small registration error is common on a coarse proxy. Permit a very local
  // nearest-foreground fallback, but never the old three-pixel color smearing.
  let best = -1;
  let bestDistance = 2.01 * 2.01;
  const centerX = Math.round(x), centerY = Math.round(y);
  for (let oy = -2; oy <= 2; oy += 1) {
    for (let ox = -2; ox <= 2; ox += 1) {
      const distance = (centerX + ox - x) ** 2 + (centerY + oy - y) ** 2;
      if (distance >= bestDistance) continue;
      const px = centerX + ox, py = centerY + oy;
      if (px < 0 || py < 0 || px >= view.width || py >= view.height) continue;
      const index = py * view.width + px;
      if (!view.mask[index]) continue;
      best = index;
      bestDistance = distance;
    }
  }
  if (best < 0) return null;
  const offset = best * 4;
  return {
    color: [view.pixels[offset] / 255, view.pixels[offset + 1] / 255, view.pixels[offset + 2] / 255],
    support: 0.55,
    distance: Math.sqrt(bestDistance),
    edgePreserved: false
  };
}

/** Test whether a point lies inside the fitted frontal facial-photo region. */
function isWithinFaceProjectionRegion(position, region) {
  if (!position || !region || !Array.isArray(region.center) || !Array.isArray(region.radii)
    || region.center.length !== 3 || region.radii.length !== 3
    || !position.every(Number.isFinite)
    || !region.center.every(Number.isFinite)
    || !region.radii.every((value) => Number.isFinite(value) && value > 0)) return false;

  if (region.shape === 'anterior-head-face-band') {
    // A face is not a small sticker on the front of an ellipsoid. Its profile
    // continues around the temples and cheek/jaw sides of the same head. Cover
    // the full lateral head envelope in the brow-to-chin height band, but stop
    // before the rear skull so side/rear photographs can still own hair.
    const horizontal = (position[0] - region.center[0]) / region.radii[0];
    const vertical = (position[1] - region.center[1]) / region.radii[1];
    return horizontal * horizontal + vertical * vertical <= 1
      && position[2] >= region.minZ && position[2] <= region.maxZ;
  }

  const normalizedDistance = position.reduce((sum, value, axis) =>
    sum + ((value - region.center[axis]) / region.radii[axis]) **  2, 0);
  return normalizedDistance <= 1;
}

/**
 * Project a surface sample into every genuine camera that faces it. Bilinear
 * foreground-only samples are combined around the strongest-facing anchor;
 * incompatible views are rejected in linear light so detail does not ghost
 * at camera seams. Inside the complete facial-feature region, only the genuine
 * Front camera may contribute: side views shape the head but cannot stamp a
 * second profile eye/cheek across the frontal face. The returned channels stay
 * source sRGB.
 */
export function sampleTemplateViewColor(views, position, normal, targetHeight, options = {}) {
  if (!Array.isArray(views) || !views.length || !position || !normal
    || !Number.isFinite(targetHeight) || targetHeight <= 0) return null;
  const horizontalNormalMagnitude = Math.hypot(normal[0], normal[2]);
  const topBottomDominant = Math.abs(normal[1]) >= horizontalNormalMagnitude * 1.15;
  // Front/back photographs observe vertical-facing surfaces. Projecting their
  // pixels onto a crown or underside repeats face/hair/clothing rows on a
  // surface those cameras never saw. Such vertices are filled later only from
  // nearby directly observed mesh vertices; unsupported interiors stay neutral.
  if (topBottomDominant) return null;

  const faceRegionPosition = options.regionPosition || position;
  const frontalFaceRegion = isWithinFaceProjectionRegion(faceRegionPosition, options.faceRegion)
    && normal[2] > 0.5 * Math.hypot(...normal);
  const candidates = [];
  for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
    const view = views[viewIndex];
    if (!(view.pixels instanceof Uint8ClampedArray) && !(view.pixels instanceof Uint8Array)) continue;
    if (!(view.mask instanceof Uint8Array) || view.pixels.length !== view.width * view.height * 4
      || view.mask.length !== view.width * view.height) continue;
    const angleDegrees = ((view.angleDegrees % 360) + 360) % 360;
    if (frontalFaceRegion && Math.min(angleDegrees, 360 - angleDegrees) > 2) continue;
    const angle = angleDegrees * Math.PI / 180;
    const direction = [Math.sin(angle), 0, Math.cos(angle)];
    const facing = Math.max(0, normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2]);
    if (facing <= 0.025) continue;
    const screenX = position[0] * Math.cos(angle) + position[2] * Math.sin(angle);
    const pixelScale = view.bounds.height / targetHeight;
    const px = view.templateCenterX + screenX * pixelScale;
    const py = view.bounds.minY + (0.5 - position[1] / targetHeight) * view.bounds.height;
    if (px < -2 || px > view.width + 1 || py < -2 || py > view.height + 1) continue;
    const sample = sampleMaskedBilinear(view, px, py);
    if (!sample) continue;

    const distanceWeight = 1 / (1 + sample.distance * sample.distance * 0.75);
    const qualityWeight = sample.support * distanceWeight;
    const baseWeight = Math.max(0.025, facing) ** 4 * qualityWeight;
    candidates.push({ color: sample.color, weight: baseWeight, viewIndex, direction });
  }

  if (!candidates.length) return null;
  let anchor = candidates[0];
  for (const candidate of candidates.slice(1)) {
    if (candidate.weight > anchor.weight + 1e-12) anchor = candidate;
    else if (Math.abs(candidate.weight - anchor.weight) <= 1e-12) {
      const currentPriority = Math.abs(anchor.direction[2]) >= Math.abs(anchor.direction[0]) ? 1 : 0;
      const nextPriority = Math.abs(candidate.direction[2]) >= Math.abs(candidate.direction[0]) ? 1 : 0;
      if (nextPriority > currentPriority) anchor = candidate;
    }
  }

  const anchorLinear = anchor.color.map(srgbToLinearChannel);
  const sum = [0, 0, 0];
  let totalWeight = 0;
  for (const candidate of candidates) {
    const linear = candidate.color.map(srgbToLinearChannel);
    const distanceSquared = linear.reduce((total, channel, index) =>
      total + (channel - anchorLinear[index]) ** 2, 0);
    if (distanceSquared > 0.18 ** 2) continue;
    sum[0] += linear[0] * candidate.weight;
    sum[1] += linear[1] * candidate.weight;
    sum[2] += linear[2] * candidate.weight;
    totalWeight += candidate.weight;
  }
  if (totalWeight <= 1e-8) return anchor.color;
  return sum.map((value) => linearToSrgbChannel(value / totalWeight));
}

function sampleViewColor(views, position, normal, targetHeight, options = {}) {
  return sampleTemplateViewColor(views, position, normal, targetHeight, options);
}

/**
 * Extend only nearby camera-observed colors onto top/bottom-dominant vertices.
 * A bounded spatial hash avoids global image-row projection and keeps the
 * transfer local. If no compatible observed vertex is close enough, the
 * original neutral fallback is retained rather than inventing hidden texture.
 */
export function fillUnobservedTopBottomColors(positions, normals, colors, directlyObserved, targetHeight = 1.8, options = {}) {
  if (!positions || !normals || !colors || !directlyObserved
    || positions.length % 3 !== 0 || normals.length !== positions.length
    || colors.length !== positions.length || directlyObserved.length !== positions.length / 3) {
    throw new TypeError('Local surface color fill requires matching position, normal, color, and observation arrays.');
  }
  const height = clamp(Number(targetHeight) || 1.8, 0.5, 4);
  const neutral = Array.isArray(options.neutralColor) && options.neutralColor.length === 3
    ? options.neutralColor.map((value) => clamp(Number(value) || 0, 0, 1))
    : [0.62, 0.66, 0.72];
  const radius = clamp(Number(options.radius) || height * 0.06, height * 0.02, height * 0.12);
  const cellSize = radius;
  const radiusSquared = radius * radius;
  const vertexCount = positions.length / 3;
  const buckets = new Map();
  const cellCoordinate = (value) => Math.floor(value / cellSize);
  const bucketKey = (x, y, z) => `${x}:${y}:${z}`;

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (!directlyObserved[vertex]) continue;
    const offset = vertex * 3;
    const key = bucketKey(
      cellCoordinate(positions[offset]),
      cellCoordinate(positions[offset + 1]),
      cellCoordinate(positions[offset + 2])
    );
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = []);
    bucket.push(vertex);
  }

  const neutralLinear = neutral.map(srgbToLinearChannel);
  let filledCount = 0;
  let unfilledCount = 0;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (directlyObserved[vertex]) continue;
    const offset = vertex * 3;
    const horizontalMagnitude = Math.hypot(normals[offset], normals[offset + 2]);
    if (Math.abs(normals[offset + 1]) < horizontalMagnitude * 1.15) continue;

    const cx = cellCoordinate(positions[offset]);
    const cy = cellCoordinate(positions[offset + 1]);
    const cz = cellCoordinate(positions[offset + 2]);
    const nearest = [];
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const bucket = buckets.get(bucketKey(cx + dx, cy + dy, cz + dz));
          if (!bucket) continue;
          for (const candidate of bucket) {
            const candidateOffset = candidate * 3;
            const distanceSquared = (positions[offset] - positions[candidateOffset]) ** 2
              + (positions[offset + 1] - positions[candidateOffset + 1]) ** 2
              + (positions[offset + 2] - positions[candidateOffset + 2]) ** 2;
            if (distanceSquared > radiusSquared) continue;
            nearest.push({ vertex: candidate, distanceSquared });
          }
        }
      }
    }
    if (!nearest.length) {
      unfilledCount += 1;
      continue;
    }
    nearest.sort((a, b) => a.distanceSquared - b.distanceSquared);
    const anchorOffset = nearest[0].vertex * 3;
    const anchorLinear = [
      srgbToLinearChannel(colors[anchorOffset]),
      srgbToLinearChannel(colors[anchorOffset + 1]),
      srgbToLinearChannel(colors[anchorOffset + 2])
    ];
    const sum = [0, 0, 0];
    let totalWeight = 0;
    for (const item of nearest.slice(0, 6)) {
      const sourceOffset = item.vertex * 3;
      const linear = [
        srgbToLinearChannel(colors[sourceOffset]),
        srgbToLinearChannel(colors[sourceOffset + 1]),
        srgbToLinearChannel(colors[sourceOffset + 2])
      ];
      const colorDistance = Math.hypot(
        linear[0] - anchorLinear[0],
        linear[1] - anchorLinear[1],
        linear[2] - anchorLinear[2]
      );
      if (colorDistance > 0.22) continue;
      const weight = 1 / (item.distanceSquared + cellSize * cellSize * 0.025);
      sum[0] += linear[0] * weight;
      sum[1] += linear[1] * weight;
      sum[2] += linear[2] * weight;
      totalWeight += weight;
    }
    if (totalWeight <= 1e-8) {
      unfilledCount += 1;
      continue;
    }
    const nearestDistance = Math.sqrt(nearest[0].distanceSquared);
    const confidence = clamp(1 - nearestDistance / radius, 0, 1);
    for (let axis = 0; axis < 3; axis += 1) {
      const observedLinear = sum[axis] / totalWeight;
      const blendedLinear = observedLinear * confidence + neutralLinear[axis] * (1 - confidence);
      colors[offset + axis] = linearToSrgbChannel(blendedLinear);
    }
    filledCount += 1;
  }
  return { filledCount, unfilledCount, searchRadius: radius, method: 'bounded-nearest-observed-surface-color' };
}

/**
 * Continue only frontal-photo color onto nearby unobserved vertices in the
 * fitted face region. Side-profile pixels are never used as seeds. A compact
 * spatial hash, robust local color anchor, and short radius prevent eye/brow
 * line art from being smeared over the cheeks or chin; distant unsupported
 * facial surfaces keep the neutral fallback.
 */
export function fillUnobservedFaceColors(positions, colors, directlyObserved, faceRegion,
  targetHeight = 1.8, options = {}) {
  if (!positions || !colors || !directlyObserved
    || positions.length % 3 !== 0 || colors.length !== positions.length
    || directlyObserved.length !== positions.length / 3) {
    throw new TypeError('Frontal face color fill requires matching position, color, and observation arrays.');
  }
  const height = clamp(Number(targetHeight) || 1.8, 0.5, 4);
  const radius = clamp(Number(options.radius) || height * 0.055, height * 0.018, height * 0.085);
  const cellSize = radius;
  const radiusSquared = radius * radius;
  const vertexCount = positions.length / 3;
  const buckets = new Map();
  const cellCoordinate = (value) => Math.floor(value / cellSize);
  const bucketKey = (x, y, z) => `${x}:${y}:${z}`;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (!directlyObserved[vertex]) continue;
    const offset = vertex * 3;
    const point = [positions[offset], positions[offset + 1], positions[offset + 2]];
    if (!isWithinFaceProjectionRegion(point, faceRegion)) continue;
    const key = bucketKey(cellCoordinate(point[0]), cellCoordinate(point[1]), cellCoordinate(point[2]));
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = []);
    bucket.push(vertex);
  }

  let filledCount = 0;
  let unfilledCount = 0;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (directlyObserved[vertex]) continue;
    const offset = vertex * 3;
    const point = [positions[offset], positions[offset + 1], positions[offset + 2]];
    if (!isWithinFaceProjectionRegion(point, faceRegion)) continue;
    const cx = cellCoordinate(point[0]);
    const cy = cellCoordinate(point[1]);
    const cz = cellCoordinate(point[2]);
    const nearest = [];
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const bucket = buckets.get(bucketKey(cx + dx, cy + dy, cz + dz));
          if (!bucket) continue;
          for (const candidate of bucket) {
            const candidateOffset = candidate * 3;
            const distanceSquared = (point[0] - positions[candidateOffset]) ** 2
              + (point[1] - positions[candidateOffset + 1]) ** 2
              + (point[2] - positions[candidateOffset + 2]) ** 2;
            if (distanceSquared <= radiusSquared) nearest.push({ vertex: candidate, distanceSquared });
          }
        }
      }
    }
    if (!nearest.length) {
      unfilledCount += 1;
      continue;
    }
    nearest.sort((a, b) => a.distanceSquared - b.distanceSquared);
    const nearby = nearest.slice(0, 9).map((item) => {
      const sourceOffset = item.vertex * 3;
      return {
        ...item,
        linear: [
          srgbToLinearChannel(colors[sourceOffset]),
          srgbToLinearChannel(colors[sourceOffset + 1]),
          srgbToLinearChannel(colors[sourceOffset + 2])
        ]
      };
    });
    const medianChannel = [0, 1, 2].map((axis) => {
      const values = nearby.map((item) => item.linear[axis]).sort((a, b) => a - b);
      return values[Math.floor(values.length / 2)];
    });
    const sum = [0, 0, 0];
    let totalWeight = 0;
    for (const item of nearby) {
      const colorDistance = Math.hypot(
        item.linear[0] - medianChannel[0],
        item.linear[1] - medianChannel[1],
        item.linear[2] - medianChannel[2]
      );
      if (colorDistance > 0.16) continue;
      const weight = 1 / (item.distanceSquared + cellSize * cellSize * 0.04);
      for (let axis = 0; axis < 3; axis += 1) sum[axis] += item.linear[axis] * weight;
      totalWeight += weight;
    }
    if (totalWeight <= 1e-8) {
      unfilledCount += 1;
      continue;
    }
    const confidence = clamp(1 - Math.sqrt(nearest[0].distanceSquared) / radius, 0, 1);
    for (let axis = 0; axis < 3; axis += 1) {
      const localLinear = sum[axis] / totalWeight;
      const neutralLinear = srgbToLinearChannel([0.62, 0.66, 0.72][axis]);
      colors[offset + axis] = linearToSrgbChannel(localLinear * confidence + neutralLinear * (1 - confidence));
    }
    filledCount += 1;
  }
  return {
    filledCount,
    unfilledCount,
    searchRadius: radius,
    method: 'bounded-local-frontal-face-color-continuation'
  };
}

/**
 * Build an orthographic mesh depth buffer for one genuine source camera. The
 * greatest camera-space depth is the frontmost mesh surface at a pixel. This
 * is used only to choose a safe UV photo for the optional template proxy; it
 * does not alter geometry, infer missing anatomy, or affect the default hull.
 */
/**
 * Rasterize each genuine portrait/landscape camera without distorting its
 * aspect ratio. The longest dimension is bounded, so portrait views retain
 * balanced horizontal/vertical pixel footprints at mobile-safe memory cost.
 */
function buildTemplateViewDepthBuffer(mesh, view, targetHeight, maximumSize = 512) {
  const sourceLongest = Math.max(view.width, view.height);
  const uniformScale = Math.min(1, maximumSize / sourceLongest);
  const width = Math.max(1, Math.round(view.width * uniformScale));
  const height = Math.max(1, Math.round(view.height * uniformScale));
  const scaleX = width / view.width;
  const scaleY = height / view.height;
  const angle = view.angleDegrees * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const sourceScale = view.bounds.height / targetHeight;
  const vertexCount = mesh.positions.length / 3;
  const projectedX = new Float32Array(vertexCount);
  const projectedY = new Float32Array(vertexCount);
  const cameraDepth = new Float32Array(vertexCount);

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const x = mesh.positions[offset];
    const y = mesh.positions[offset + 1];
    const z = mesh.positions[offset + 2];
    const sourceX = view.templateCenterX + (x * cosine + z * sine) * sourceScale;
    const sourceY = view.bounds.minY + (0.5 - y / targetHeight) * view.bounds.height;
    projectedX[vertex] = (sourceX + 0.5) * scaleX;
    projectedY[vertex] = (sourceY + 0.5) * scaleY;
    cameraDepth[vertex] = x * sine + z * cosine;
  }

  const depth = new Float32Array(width * height);
  depth.fill(-Infinity);
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const ia = mesh.indices[index];
    const ib = mesh.indices[index + 1];
    const ic = mesh.indices[index + 2];
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;
    const x0 = projectedX[ia], y0 = projectedY[ia];
    const x1 = projectedX[ib], y1 = projectedY[ib];
    const x2 = projectedX[ic], y2 = projectedY[ic];
    const denominator = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
    if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-8) continue;

    const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5));
    const maxX = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
    const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5));
    const maxY = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    if (minX > maxX || minY > maxY) continue;

    const inverseDenominator = 1 / denominator;
    const d0 = cameraDepth[ia], d1 = cameraDepth[ib], d2 = cameraDepth[ic];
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
    depth, width, height, scaleX, scaleY, cosine, sine,
    // A source pixel is approximately targetHeight / foregroundHeight world
    // units. Keep a sub-two-pixel interpolation allowance, not the old 1.5-voxel
    // tolerance that could accept a different depth layer.
    tolerancePerSourcePixel: Math.max(0.006, targetHeight / Math.max(1, view.bounds.height) * 0.72),
    maximumSourceDistance: 2.1
  };
}

/**
 * Compare a projected surface point against the nearest rasterized depth using
 * source-image pixel distances. Missing coverage and both front/behind depth
 * mismatches fail closed; being merely in front of a sparse buffer is not proof
 * that this triangle owns the photograph pixel.
 */
function templatePointVisibilityStatus(buffer, view, position, targetHeight) {
  const angle = view.angleDegrees * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const sourceScale = view.bounds.height / targetHeight;
  const sourceX = view.templateCenterX + (position[0] * cosine + position[2] * sine) * sourceScale;
  const sourceY = view.bounds.minY + (0.5 - position[1] / targetHeight) * view.bounds.height;
  const queryX = (sourceX + 0.5) * buffer.scaleX - 0.5;
  const queryY = (sourceY + 0.5) * buffer.scaleY - 0.5;
  if (!Number.isFinite(queryX) || !Number.isFinite(queryY)
    || queryX < -0.5 || queryY < -0.5
    || queryX >= buffer.width - 0.5 || queryY >= buffer.height - 0.5) return 'outside-buffer';

  const baseX = Math.floor(queryX);
  const baseY = Math.floor(queryY);
  let nearestDistance = Infinity;
  let frontDepth = -Infinity;
  for (let dy = -2; dy <= 2; dy += 1) {
    const y = baseY + dy;
    if (y < 0 || y >= buffer.height) continue;
    for (let dx = -2; dx <= 2; dx += 1) {
      const x = baseX + dx;
      if (x < 0 || x >= buffer.width) continue;
      const value = buffer.depth[y * buffer.width + x];
      if (!Number.isFinite(value)) continue;
      // Buffer pixels can have slightly different scale factors after integer
      // rounding. Measure proximity in the original source-photo pixel space.
      const distance = Math.hypot((x - queryX) / buffer.scaleX, (y - queryY) / buffer.scaleY);
      if (distance < nearestDistance - 1e-6) {
        nearestDistance = distance;
        frontDepth = value;
      } else if (Math.abs(distance - nearestDistance) <= 1e-6) {
        frontDepth = Math.max(frontDepth, value);
      }
    }
  }
  if (!Number.isFinite(frontDepth) || nearestDistance > buffer.maximumSourceDistance) return 'no-depth';

  const pointDepth = position[0] * sine + position[2] * cosine;
  const tolerance = buffer.tolerancePerSourcePixel * (0.8 + nearestDistance * 0.65);
  return Math.abs(pointDepth - frontDepth) <= tolerance ? 'visible' : 'depth-mismatch';
}

function isTemplatePointFrontmost(buffer, view, position, targetHeight) {
  return templatePointVisibilityStatus(buffer, view, position, targetHeight) === 'visible';
}

/**
 * Build a mask-guarded, per-triangle UV atlas from genuine source cameras.
 * Each triangle uses the strongest camera-facing photograph whose projected
 * centroid and all three corners remain within the two-pixel foreground guard.
 * View-specific vertex copies preserve UV seams without changing the original
 * indexed surface used for topology diagnostics.
 */
export function buildTemplateTextureAtlas(mesh, inputViews, targetHeight, options = {}) {
  if (!mesh?.positions || !mesh?.normals || !mesh?.colors || !mesh?.indices
    || mesh.positions.length % 3 !== 0 || mesh.normals.length !== mesh.positions.length
    || mesh.colors.length !== mesh.positions.length || mesh.indices.length % 3 !== 0
    || (mesh.photoProjectionPositions && mesh.photoProjectionPositions.length !== mesh.positions.length)
    || !Number.isFinite(targetHeight) || targetHeight <= 0) {
    throw new TypeError('UV atlas generation requires matching position, normal, color, and indexed triangle arrays.');
  }
  const projectionPositions = mesh.photoProjectionPositions || mesh.positions;
  const projectionMesh = { positions: projectionPositions, indices: mesh.indices };
  const views = (Array.isArray(inputViews) ? inputViews : []).filter((view) =>
    validView(view) && (view.pixels instanceof Uint8ClampedArray || view.pixels instanceof Uint8Array)
      && view.pixels.length === view.width * view.height * 4
  );
  if (!views.length) throw new Error('UV photo projection needs at least one genuine foreground-masked source view.');

  const maximumMaskGuard = clamp(Math.floor(Number(options.maskGuardPixels) || 2), 0, 4);
  const faceRegion = mesh.faceProjectionRegion || options.faceProjectionRegion
    || mesh.faceCore || options.faceCore || null;
  const hasFaceRegion = Array.isArray(faceRegion?.center) && faceRegion.center.length === 3
    && Array.isArray(faceRegion?.radii) && faceRegion.radii.length === 3
    && faceRegion.center.every(Number.isFinite)
    && faceRegion.radii.every((value) => Number.isFinite(value) && value > 0);
  const cellSize = 512;
  const tileCount = views.length + 1; // The final tile is neutral white for unsupported faces.
  const columns = tileCount <= 4 ? 2 : tileCount <= 9 ? 3 : 4;
  const rows = Math.ceil(tileCount / columns);
  const atlasWidth = columns * cellSize;
  const atlasHeight = rows * cellSize;
  const atlasPixels = new Uint8Array(atlasWidth * atlasHeight * 4);
  atlasPixels.fill(255);

  const nearestMaps = [];
  const tiles = [];
  const makeNearestMap = (view) => {
    const count = view.width * view.height;
    const nearest = new Int32Array(count);
    nearest.fill(-1);
    const distance = new Uint8Array(count);
    distance.fill(255);
    const queue = new Int32Array(count);
    let tail = 0;
    for (let pixel = 0; pixel < count; pixel += 1) {
      if (!view.mask[pixel]) continue;
      nearest[pixel] = pixel;
      distance[pixel] = 0;
      queue[tail++] = pixel;
    }
    let head = 0;
    while (head < tail) {
      const pixel = queue[head++];
      const level = distance[pixel];
      if (level >= maximumMaskGuard) continue;
      const x = pixel % view.width;
      const y = Math.floor(pixel / view.width);
      for (let oy = -1; oy <= 1; oy += 1) {
        const ny = y + oy;
        if (ny < 0 || ny >= view.height) continue;
        for (let ox = -1; ox <= 1; ox += 1) {
          if (ox === 0 && oy === 0) continue;
          const nx = x + ox;
          if (nx < 0 || nx >= view.width) continue;
          const next = ny * view.width + nx;
          if (distance[next] <= level + 1) continue;
          distance[next] = level + 1;
          nearest[next] = nearest[pixel];
          queue[tail++] = next;
        }
      }
    }
    return { nearest, distance };
  };

  for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
    const view = views[viewIndex];
    const nearestMap = makeNearestMap(view);
    const scale = Math.min(1, cellSize / view.width, cellSize / view.height);
    const drawWidth = Math.max(1, Math.round(view.width * scale));
    const drawHeight = Math.max(1, Math.round(view.height * scale));
    const padX = Math.floor((cellSize - drawWidth) * 0.5);
    const padY = Math.floor((cellSize - drawHeight) * 0.5);
    const tileX = (viewIndex % columns) * cellSize;
    const tileY = Math.floor(viewIndex / columns) * cellSize;
    const tile = { tileX, tileY, padX, padY, scaleX: drawWidth / view.width,
      scaleY: drawHeight / view.height, width: view.width, height: view.height };
    tiles.push(tile);

    // Dilate only the two-pixel foreground boundary into the background. This
    // keeps bilinear texture filtering from introducing the original backdrop.
    for (let dy = 0; dy < drawHeight; dy += 1) {
      const sourceY = Math.min(view.height - 1, Math.floor((dy + 0.5) / tile.scaleY));
      for (let dx = 0; dx < drawWidth; dx += 1) {
        const sourceX = Math.min(view.width - 1, Math.floor((dx + 0.5) / tile.scaleX));
        const sourcePixel = sourceY * view.width + sourceX;
        const nearestPixel = nearestMap.nearest[sourcePixel];
        if (nearestPixel < 0) continue;
        const sourceOffset = nearestPixel * 4;
        const targetOffset = ((tileY + padY + dy) * atlasWidth + tileX + padX + dx) * 4;
        atlasPixels[targetOffset] = view.pixels[sourceOffset];
        atlasPixels[targetOffset + 1] = view.pixels[sourceOffset + 1];
        atlasPixels[targetOffset + 2] = view.pixels[sourceOffset + 2];
        atlasPixels[targetOffset + 3] = 255;
      }
    }
    // Pixel indices are needed only while copying this source tile. Retain the
    // one-byte mask-distance map for triangle guards, not the extra 32-bit map.
    nearestMaps.push({ distance: nearestMap.distance });
  }
  const fallbackTile = { tileX: (views.length % columns) * cellSize,
    tileY: Math.floor(views.length / columns) * cellSize };

  const project = (view, position) => {
    const angle = view.angleDegrees * Math.PI / 180;
    const scale = view.bounds.height / targetHeight;
    return {
      x: view.templateCenterX + (position[0] * Math.cos(angle) + position[2] * Math.sin(angle)) * scale,
      y: view.bounds.minY + (0.5 - position[1] / targetHeight) * view.bounds.height
    };
  };
  const isInsideGuard = (map, view, point) => {
    const x = Math.round(point.x), y = Math.round(point.y);
    if (x < 0 || y < 0 || x >= view.width || y >= view.height) return false;
    return map.distance[y * view.width + x] <= maximumMaskGuard;
  };
  const toAtlasUV = (tile, point) => [
    (tile.tileX + tile.padX + (point.x + 0.5) * tile.scaleX) / atlasWidth,
    (tile.tileY + tile.padY + (point.y + 0.5) * tile.scaleY) / atlasHeight
  ];

  const sourceVertexCount = mesh.positions.length / 3;
  for (let index = 0; index < mesh.indices.length; index += 1) {
    const vertex = mesh.indices[index];
    if (!Number.isInteger(vertex) || vertex < 0 || vertex >= sourceVertexCount) {
      throw new RangeError('UV atlas generation found an out-of-range triangle index.');
    }
  }
  // The atlas now checks actual mesh visibility as well as silhouette containment.
  // Each source camera gets one bounded orthographic z-buffer; no source image
  // or mesh data leaves the browser.
  const requestedDepthBufferSize = clamp(Math.floor(Number(options.depthBufferSize) || 512), 64, 768);
  const depthBuffers = views.map((view) => buildTemplateViewDepthBuffer(projectionMesh, view, targetHeight, requestedDepthBufferSize));
  const remaps = Array.from({ length: views.length + 1 }, () => {
    const mapping = new Int32Array(sourceVertexCount);
    mapping.fill(-1);
    return mapping;
  });
  const positions = [];
  const normals = [];
  const colors = [];
  const textureColors = [];
  const uvs = [];
  const indices = [];
  const fallbackUV = [
    (fallbackTile.tileX + cellSize * 0.5) / atlasWidth,
    (fallbackTile.tileY + cellSize * 0.5) / atlasHeight
  ];
  let texturedTriangleCount = 0;
  let topBottomFallbackTriangleCount = 0;
  let depthRejectedSampleCount = 0;
  let depthMissingSampleCount = 0;
  let maskRejectedSampleCount = 0;
  let faceRegionTriangleCount = 0;
  let faceRegionSideCameraRejectedCount = 0;
  let faceRegionFrontAssignedCount = 0;
  const cameraTriangleCounts = Array(views.length).fill(0);
  const triangleCount = mesh.indices.length / 3;

  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const offset = triangle * 3;
    const vertexIds = [mesh.indices[offset], mesh.indices[offset + 1], mesh.indices[offset + 2]];
    const points = vertexIds.map((vertex) => [
      mesh.positions[vertex * 3], mesh.positions[vertex * 3 + 1], mesh.positions[vertex * 3 + 2]
    ]);
    const photoPoints = vertexIds.map((vertex) => [
      projectionPositions[vertex * 3], projectionPositions[vertex * 3 + 1], projectionPositions[vertex * 3 + 2]
    ]);
    const ab = [points[1][0] - points[0][0], points[1][1] - points[0][1], points[1][2] - points[0][2]];
    const ac = [points[2][0] - points[0][0], points[2][1] - points[0][1], points[2][2] - points[0][2]];
    const faceNormal = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0]
    ];
    const normalLength = Math.hypot(...faceNormal);
    if (normalLength > 1e-12) for (let axis = 0; axis < 3; axis += 1) faceNormal[axis] /= normalLength;
    const horizontalNormalLength = Math.hypot(faceNormal[0], faceNormal[2]);
    const topBottomSurface = normalLength > 1e-12
      && Math.abs(faceNormal[1]) >= horizontalNormalLength * 1.15;
    if (topBottomSurface) topBottomFallbackTriangleCount += 1;
    const centroid = [
      (photoPoints[0][0] + photoPoints[1][0] + photoPoints[2][0]) / 3,
      (photoPoints[0][1] + photoPoints[1][1] + photoPoints[2][1]) / 3,
      (photoPoints[0][2] + photoPoints[1][2] + photoPoints[2][2]) / 3
    ];
    const midpoint = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
    const visibilitySamples = [
      photoPoints[0], photoPoints[1], photoPoints[2],
      midpoint(photoPoints[0], photoPoints[1]), midpoint(photoPoints[1], photoPoints[2]),
      midpoint(photoPoints[2], photoPoints[0]), centroid
    ];
    const candidates = [];
    const worldCentroid = [
      (points[0][0] + points[1][0] + points[2][0]) / 3,
      (points[0][1] + points[1][1] + points[2][1]) / 3,
      (points[0][2] + points[1][2] + points[2][2]) / 3
    ];
    const worldMidpoint = (a, b) => [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
    const faceRegionSamples = [
      points[0], points[1], points[2],
      worldMidpoint(points[0], points[1]), worldMidpoint(points[1], points[2]),
      worldMidpoint(points[2], points[0]), worldCentroid
    ];
    const faceRegionZone = hasFaceRegion
      && faceRegionSamples.some((point) => isWithinFaceProjectionRegion(point, faceRegion));
    if (faceRegionZone) faceRegionTriangleCount += 1;
    if (normalLength > 1e-12 && !topBottomSurface) {
      for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
        const view = views[viewIndex];
        const angleDegrees = ((view.angleDegrees % 360) + 360) % 360;
        // The fitted brow-to-chin facial region is front-photo detail.
        // Side-profile images still shape the head and remain eligible for
        // surrounding hair/head texture, but their eye/cheek pixels must not
        // stamp a second face over the frontal features in oblique orbit views.
        // Keep this entire facial region owned by the genuine Front camera;
        // silhouette and depth constraints still use every genuine view.
        // Sideways surfaces are invisible to the Front camera; let profile photos paint them.
        if (faceRegionZone && faceNormal[2] > 0.5 * Math.hypot(...faceNormal)
          && Math.min(angleDegrees, 360 - angleDegrees) > 2) {
          faceRegionSideCameraRejectedCount += 1;
          continue;
        }
        const angle = view.angleDegrees * Math.PI / 180;
        const direction = [Math.sin(angle), 0, Math.cos(angle)];
        const facing = faceNormal[0] * direction[0] + faceNormal[2] * direction[2];
        if (facing <= 0.035) continue;
        candidates.push({ viewIndex, score: facing ** 4 });
      }
    }
    candidates.sort((a, b) => b.score - a.score || a.viewIndex - b.viewIndex);

    let selectedView = -1;
    let selectedProjections = null;
    for (const candidate of candidates) {
      const view = views[candidate.viewIndex];
      const sampleProjections = visibilitySamples.map((point) => project(view, point));
      let rejected = false;
      for (let sampleIndex = 0; sampleIndex < sampleProjections.length; sampleIndex += 1) {
        const projectedSample = sampleProjections[sampleIndex];
        if (!isInsideGuard(nearestMaps[candidate.viewIndex], view, projectedSample)) {
          maskRejectedSampleCount += 1;
          rejected = true;
          break;
        }
        const visibility = templatePointVisibilityStatus(
          depthBuffers[candidate.viewIndex], view, visibilitySamples[sampleIndex], targetHeight
        );
        if (visibility !== 'visible') {
          if (visibility === 'no-depth' || visibility === 'outside-buffer') depthMissingSampleCount += 1;
          else depthRejectedSampleCount += 1;
          rejected = true;
          break;
        }
      }
      if (rejected) continue;
      selectedView = candidate.viewIndex;
      selectedProjections = photoPoints.map((point) => project(view, point));
      break;
    }
    const remapIndex = selectedView >= 0 ? selectedView : views.length;
    const tile = selectedView >= 0 ? tiles[selectedView] : fallbackTile;
    if (selectedView >= 0) {
      texturedTriangleCount += 1;
      cameraTriangleCounts[selectedView] += 1;
      if (faceRegionZone && Math.min(
        ((views[selectedView].angleDegrees % 360) + 360) % 360,
        360 - (((views[selectedView].angleDegrees % 360) + 360) % 360)
      ) <= 2) faceRegionFrontAssignedCount += 1;
    }

    for (let corner = 0; corner < 3; corner += 1) {
      const originalVertex = vertexIds[corner];
      let outputVertex = remaps[remapIndex][originalVertex];
      if (outputVertex < 0) {
        outputVertex = positions.length / 3;
        remaps[remapIndex][originalVertex] = outputVertex;
        const sourceOffset = originalVertex * 3;
        positions.push(mesh.positions[sourceOffset], mesh.positions[sourceOffset + 1], mesh.positions[sourceOffset + 2]);
        normals.push(mesh.normals[sourceOffset], mesh.normals[sourceOffset + 1], mesh.normals[sourceOffset + 2]);
        colors.push(mesh.colors[sourceOffset], mesh.colors[sourceOffset + 1], mesh.colors[sourceOffset + 2]);
        if (selectedView >= 0) textureColors.push(1, 1, 1);
        else textureColors.push(mesh.colors[sourceOffset], mesh.colors[sourceOffset + 1], mesh.colors[sourceOffset + 2]);
        const uv = selectedView >= 0 ? toAtlasUV(tile, selectedProjections[corner]) : fallbackUV;
        uvs.push(uv[0], uv[1]);
      }
      indices.push(outputVertex);
    }
  }

  const vertexCount = positions.length / 3;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    textureColors: new Float32Array(textureColors),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    textureAtlas: { width: atlasWidth, height: atlasHeight, pixels: atlasPixels, viewCount: views.length },
    textureAtlasDiagnostics: {
      sourceVertexCount,
      exportVertexCount: vertexCount,
      triangleCount,
      texturedTriangleCount,
      texturedTriangleCoverage: triangleCount ? texturedTriangleCount / triangleCount : 0,
      viewCount: views.length,
      fallbackTriangleCount: triangleCount - texturedTriangleCount,
      atlasWidth,
      atlasHeight,
      maskGuardPixels: maximumMaskGuard,
      depthBufferSizes: depthBuffers.map((buffer, index) => ({
        width: buffer.width, height: buffer.height,
        sourceWidth: views[index].width, sourceHeight: views[index].height
      })),
      depthRejectedSampleCount,
      topBottomFallbackTriangleCount,
      depthMissingSampleCount,
      maskRejectedSampleCount,
      faceRegionTriangleCount,
      faceRegionSideCameraRejectedCount,
      faceRegionFrontAssignedCount,
      // Keep the former names as read-only aliases for existing result consumers.
      faceDetailTriangleCount: faceRegionTriangleCount,
      faceDetailSideCameraRejectedCount: faceRegionSideCameraRejectedCount,
      faceDetailFrontAssignedCount: faceRegionFrontAssignedCount,
      cameraTriangleCounts,
      faceRegionCameraPolicy: hasFaceRegion
        ? 'front-camera-owns-temple-to-chin-anterior-head-band; profile-cameras-only-own-rear-hair'
        : 'not-applied-no-face-region',
      faceDetailCameraPolicy: hasFaceRegion
        ? 'front-camera-owns-temple-to-chin-anterior-head-band; profile-cameras-only-own-rear-hair'
        : 'not-applied-no-face-region',
      visibilitySamplesPerTriangle: 7,
      projection: 'pre-adjustment-photo-space-seven-point-depth-visibility-after-fit-studio-deformation',
      projectionCoordinateSpace: mesh.photoProjectionPositions ? 'pre-adjustment-measured-photo-space' : 'geometry-world-space'
    }
  };
}

/** Smooth minimum used to fuse intersecting body and appendage distance fields. */
function smoothMinimum(a, b, radius) {
  if (!(radius > 0)) return Math.min(a, b);
  const blend = clamp(0.5 + 0.5 * (b - a) / radius, 0, 1);
  return b * (1 - blend) + a * blend - radius * blend * (1 - blend);
}

const TEMPLATE_SHAPE_ADJUSTMENT_KEYS = [
  'headWidth', 'headDepth', 'shoulderWidth', 'torsoWidth', 'torsoDepth',
  'armThickness', 'skirtFlare', 'legGap', 'legThickness', 'handSize'
];

/** Normalize user-directed Fit Studio controls to small, bounded percentages. */
export function normalizeTemplateShapeAdjustments(input = {}) {
  const values = input && typeof input === 'object' ? input : {};
  return Object.fromEntries(TEMPLATE_SHAPE_ADJUSTMENT_KEYS.map((key) => {
    const value = Number(values[key]);
    return [key, clamp(Number.isFinite(value) ? value : 0, -35, 35)];
  }));
}

function smoothStep(edge0, edge1, value) {
  const t = clamp((value - edge0) / Math.max(1e-8, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Convert measured camera intervals into the half-planes of their 2D visual-hull
 * intersection. The camera projection is u = X*cos(angle) + Z*sin(angle).
 * Per-axis Fit Studio scales are folded into the plane normals, so inverse photo
 * mapping can use the exact same constraints in the original measured space.
 */
export function buildViewSectionPlanes(viewBounds, scaleX = 1, scaleZ = 1) {
  const safeScaleX = Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1;
  const safeScaleZ = Number.isFinite(scaleZ) && scaleZ > 0 ? scaleZ : 1;
  const planes = [];
  const addPlane = (nx, nz, bound) => {
    if (!Number.isFinite(nx) || !Number.isFinite(nz) || !Number.isFinite(bound)) return;
    const length = Math.hypot(nx, nz);
    if (length < 1e-8) return;
    nx /= length; nz /= length; bound /= length;
    const duplicate = planes.find((plane) => plane.nx * nx + plane.nz * nz > 0.9995);
    if (duplicate) duplicate.bound = Math.min(duplicate.bound, bound);
    else planes.push({ nx, nz, bound });
  };

  for (const item of Array.isArray(viewBounds) ? viewBounds : []) {
    if (!item || !Number.isFinite(item.angleDegrees)
      || !Number.isFinite(item.min) || !Number.isFinite(item.max) || item.max <= item.min) continue;
    const angle = item.angleDegrees * Math.PI / 180;
    const nx = Math.cos(angle) / safeScaleX;
    const nz = Math.sin(angle) / safeScaleZ;
    const length = Math.hypot(nx, nz);
    if (length < 1e-8) continue;
    const unitX = nx / length;
    const unitZ = nz / length;
    addPlane(unitX, unitZ, item.max / length);
    addPlane(-unitX, -unitZ, -item.min / length);
  }

  const independentDirections = planes.some((plane, index) => planes.slice(index + 1)
    .some((other) => Math.abs(plane.nx * other.nz - plane.nz * other.nx) > 0.18));
  return planes.length >= 4 && independentDirections ? planes : null;
}

/** Smooth signed distance to the intersection of measured camera strips. */
export function evaluateViewConstrainedSectionDistance(x, z, planes, smoothingRadius = 0.008) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Array.isArray(planes) || planes.length < 4) return null;
  const distances = planes.map((plane) => plane.nx * x + plane.nz * z - plane.bound);
  const maximum = Math.max(...distances);
  const radius = Math.max(0, Number(smoothingRadius) || 0);
  if (radius <= 1e-8) return maximum;
  let exponentialSum = 0;
  for (const distance of distances) exponentialSum += Math.exp((distance - maximum) / radius);
  return maximum + radius * Math.log(Math.max(1e-12, exponentialSum));
}

/**
 * Choose one local, height-scaled rounding radius for the measured convex
 * section. It is deliberately bounded by character height so large shoulders
 * or skirt sections do not erase observed silhouette corners. Geometry and
 * inverse photo-coordinate classification must use this same radius.
 */
export function getViewSectionRoundingRadius(profile, targetHeight = 1.8) {
  const height = clamp(Number(targetHeight) || 1.8, 0.5, 4);
  const width = Number(profile?.width);
  const depth = Number(profile?.depth);
  const minimumRadius = Number.isFinite(width) && Number.isFinite(depth)
    ? Math.max(0, Math.min(width, depth)) : 0;
  return clamp(minimumRadius * 0.18, 0.004, 0.014);
}

function cappedViewConstrainedDistance(x, z, planes, rawT, start, end, targetHeight, smoothingRadius) {
  const radialDistance = evaluateViewConstrainedSectionDistance(x, z, planes, smoothingRadius);
  if (!Number.isFinite(radialDistance)) return null;
  const verticalSigned = Math.max((start - rawT) * targetHeight, (rawT - end) * targetHeight);
  return Math.hypot(Math.max(0, radialDistance), Math.max(0, verticalSigned))
    + Math.min(Math.max(radialDistance, verticalSigned), 0);
}

function ellipsoidDistance(x, y, z, center, radii) {
  const dx = (x - center[0]) / radii[0];
  const dy = (y - center[1]) / radii[1];
  const dz = (z - center[2]) / radii[2];
  const k0 = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const k1 = Math.sqrt(
    (dx / radii[0]) ** 2 + (dy / radii[1]) ** 2 + (dz / radii[2]) ** 2
  );
  return k1 > 1e-8 ? k0 * (k0 - 1) / k1 : -Math.min(...radii);
}

async function buildSmoothUnionSurface({ profiles, tracks, targetHeight, resolution, dimensions, shapeAdjustments, onProgress }) {
  const scale = (key) => 1 + (shapeAdjustments[key] || 0) / 100;
  const widthExpansion = Math.max(1, scale('headWidth'), scale('shoulderWidth'),
    scale('torsoWidth'), scale('skirtFlare'), scale('armThickness'), scale('legThickness'), scale('handSize'));
  const depthExpansion = Math.max(1, scale('headDepth'), scale('torsoDepth'),
    scale('armThickness'), scale('legThickness'), scale('handSize'));
  const halfX = Math.max(0.36, dimensions.width * 0.5 + 0.105) * widthExpansion;
  const halfZ = Math.max(0.23, dimensions.depth * 0.5 + 0.09) * depthExpansion;
  const halfY = targetHeight * 0.515;
  const nx = clamp(Math.round(resolution * 0.90 * widthExpansion), 48, 156);
  const ny = clamp(Math.round(resolution * 2.00), 96, 264);
  const nz = clamp(Math.round(resolution * 0.66 * depthExpansion), 32, 116);
  const dx = (2 * halfX) / (nx - 1);
  const dy = (2 * halfY) / (ny - 1);
  const dz = (2 * halfZ) / (nz - 1);
  const grid = new Float32Array(nx * ny * nz);
  const indexOf = (ix, iy, iz) => (iy * nx + ix) * nz + iz;
  const gridX = (ix) => -halfX + ix * dx;
  const gridY = (iy) => halfY - iy * dy;
  const gridZ = (iz) => -halfZ + iz * dz;

  // The camera masks now define the core section directly. These controls
  // are the only extra scale applied to that measured section; the previous
  // fixed neck/shoulder ellipse profile used to override the user's silhouettes.
  const headInfluence = (t) => 1 - smoothStep(0.19, 0.29, t);
  const shoulderInfluence = (t) => smoothStep(0.245, 0.325, t) * (1 - smoothStep(0.405, 0.485, t));
  const torsoInfluence = (t) => smoothStep(0.31, 0.40, t) * (1 - smoothStep(0.545, 0.625, t));
  const skirtInfluence = (t) => smoothStep(0.435, 0.515, t) * (1 - smoothStep(0.685, 0.775, t));
  const correctedCoreWidth = (t) => 1
    + (scale('headWidth') - 1) * headInfluence(t)
    + (scale('shoulderWidth') - 1) * shoulderInfluence(t)
    + (scale('torsoWidth') - 1) * torsoInfluence(t)
    + (scale('skirtFlare') - 1) * skirtInfluence(t);
  const correctedCoreDepth = (t) => 1
    + (scale('headDepth') - 1) * headInfluence(t)
    + (scale('torsoDepth') - 1) * torsoInfluence(t);
  const armThicknessScale = scale('armThickness');
  const legThicknessScale = scale('legThickness');
  const handSizeScale = scale('handSize');
  const legGapOffset = targetHeight * 0.06 * (shapeAdjustments.legGap || 0) / 100;
  // Keep the main measured garment surface through the fitted skirt hem.
  // Legs begin higher so their volumes fuse into the skirt instead of
  // replacing the lower garment with two isolated limb shells.
  const coreSection = { start: 0.015, end: 0.775 };

  // The two arms share only an unsigned depth magnitude from profile views.
  // The hanging-arm depth prior is posterior (negative Z); side profiles
  // contribute unsigned depth magnitude but cannot infer that sign. A small
  // mirrored stagger keeps both sleeves separated without exceeding sleeve size.
  const armDepthAt = (profile, t, side) => {
    const depthTrack = tracks.armDepth;
    const sampleT = clamp(t, depthTrack.start, depthTrack.end);
    const support = sampleContourTrack(depthTrack, sampleT, 'support');
    const measuredRadius = sampleContourTrack(depthTrack, sampleT, 'radiusZ');
    const measuredCenter = sampleContourTrack(depthTrack, sampleT, 'centerZ');
    const priorRadius = profile.depth * 0.22;
    const radiusZ = Math.max(0.014, Math.min(0.075, priorRadius * (1 - support) + measuredRadius * support)) * armThicknessScale;
    const priorCenter = -profile.depth * 0.58;
    const baseCenterZ = priorCenter * (1 - support) + measuredCenter * support;
    const stagger = Math.min(targetHeight * 0.018, radiusZ * 0.42);
    const signedStagger = (side === 'left' ? -1 : 1) * stagger;
    return { radiusZ, baseCenterZ, centerZ: baseCenterZ + signedStagger, stagger };
  };

  const armSections = ['left', 'right'].map((side) => {
    const track = tracks.arms[side];
    return {
      side, track, profiles, height: targetHeight, start: 0.245, end: 0.64,
      rx: (p, t) => {
        const measured = sampleContourTrack(track, clamp(t, track.start, track.end), 'radiusX');
        const attach = 0.68 + 0.32 * smoothStep(0.245, 0.335, t);
        return Math.max(0.012, measured * attach * armThicknessScale);
      },
      rz: (p, t) => armDepthAt(p, t, side).radiusZ,
      cx: (p, t) => sampleContourTrack(track, clamp(t, track.start, track.end), 'centerX'),
      cz: (p, t) => armDepthAt(p, t, side).centerZ
    };
  });
  const legSections = ['left', 'right'].map((side) => {
    const track = tracks.legs[side];
    return {
      side, track, profiles, height: targetHeight, start: 0.555, end: 0.998,
      rx: (p, t) => {
        const measured = sampleContourTrack(track, clamp(t, track.start, track.end), 'radiusX');
        const attach = 0.62 + 0.38 * smoothStep(0.555, 0.645, t);
        return Math.max(0.014, measured * attach * legThicknessScale);
      },
      rz: (p, t) => {
        const depthTrack = tracks.legDepth;
        const clampedT = clamp(t, depthTrack.start, depthTrack.end);
        const support = sampleContourTrack(depthTrack, clampedT, 'support');
        const measured = sampleContourTrack(depthTrack, clampedT, 'radiusZ');
        const prior = p.depth * 0.30;
        return Math.max(0.020, Math.min(0.078, prior * (1 - support) + measured * support)) * legThicknessScale;
      },
      cx: (p, t) => sampleContourTrack(track, clamp(t, track.start, track.end), 'centerX')
        + (side === 'left' ? -legGapOffset : legGapOffset) * smoothStep(0.585, 0.72, t),
      cz: (p) => (side === 'left' ? -1 : 1) * Math.max(0.018, p.depth * 0.17)
    };
  });

  const faceProfile = profileAt(profiles, 0.155);
  const faceCenter = [
    0,
    (0.5 - 0.155) * targetHeight,
    faceProfile.depthCenter + Math.max(0.035, faceProfile.depth * 0.62) * (1 + (scale('headDepth') - 1) * 0.5)
  ];
  // Keep the face volume mostly inside the head envelope. The prior 0.67 +
  // 0.56 depth ratio projected a large ellipsoid well beyond the hair/head
  // surface, which read as a second protruding mask in oblique preview angles.
  const faceRadii = [
    Math.max(0.045, faceProfile.width * 0.60 * scale('headWidth')),
    targetHeight * 0.052,
    Math.max(0.030, faceProfile.depth * 0.40 * scale('headDepth'))
  ];
  // Facial features occupy the anterior head surface from temple to temple,
  // not just the small central ellipsoid used for the subtle face-volume prior.
  // A narrow ellipsoid let the side-profile eye/cheek be projected onto the
  // lateral head as a second face. This anterior band covers the full measured
  // head width from hairline/brows through nose, mouth and chin while excluding
  // the rear skull, where side photographs are still needed for hair detail.
  const faceProjectionRegion = {
    shape: 'anterior-head-face-band',
    center: [...faceCenter],
    radii: [
      Math.max(faceProfile.outerWidth * 1.16, faceProfile.width * 1.48 * scale('headWidth'), targetHeight * 0.145),
      targetHeight * 0.135,
      Math.max(faceProfile.depth * 0.76 * scale('headDepth'), targetHeight * 0.070)
    ],
    minZ: faceProfile.depthCenter - faceProfile.depth * 0.20,
    maxZ: faceProfile.depthCenter + faceProfile.depth * 1.24
  };
  const handShapes = ['left', 'right'].map((side) => {
    const track = tracks.arms[side];
    const handX = sampleContourTrack(track, track.end, 'centerX');
    const handT = track.end;
    const depthProfile = profileAt(profiles, handT);
    const depth = armDepthAt(depthProfile, handT, side);
    const palmDepth = clamp(depth.radiusZ * 0.90, targetHeight * 0.018, targetHeight * 0.031);
    return {
      center: [handX, (0.5 - 0.619) * targetHeight, depth.centerZ],
      radii: [targetHeight * 0.022 * handSizeScale, targetHeight * 0.033 * handSizeScale, palmDepth * handSizeScale]
    };
  });
  // A small outward thumb volume gives the palm a readable hand silhouette
  // while remaining fused into the wrist. It is a procedural shape prior,
  // not finger recognition or a claim of articulated anatomy.
  const thumbShapes = ['left', 'right'].map((side) => {
    const track = tracks.arms[side];
    const handX = sampleContourTrack(track, track.end, 'centerX');
    const handT = track.end;
    const sign = side === 'left' ? -1 : 1;
    const depth = armDepthAt(profileAt(profiles, handT), handT, side);
    return {
      center: [handX + sign * targetHeight * 0.018, (0.5 - 0.607) * targetHeight, depth.centerZ],
      radii: [targetHeight * 0.012 * handSizeScale, targetHeight * 0.019 * handSizeScale, Math.max(targetHeight * 0.014, depth.radiusZ * 0.58) * handSizeScale]
    };
  });
  const shoeShapes = ['left', 'right'].map((side) => {
    const track = tracks.legs[side];
    const footX = sampleContourTrack(track, track.end, 'centerX');
    const footProfile = profileAt(profiles, track.end);
    const stagger = (side === 'left' ? -1 : 1) * Math.max(0.018, footProfile.depth * 0.17);
    return { center: [footX, (0.5 - 0.982) * targetHeight, stagger + 0.045], radii: [0.050, 0.036, 0.082] };
  });

  const sliceSections = new Array(ny);
  for (let iy = 0; iy < ny; iy += 1) {
    const t = 0.5 - gridY(iy) / targetHeight;
    const sampleT = clamp(t, 0, 1);
    const p = profileAt(profiles, sampleT);
    sliceSections[iy] = {
      t,
      core: {
        rx: Math.max(0.006, p.width * correctedCoreWidth(sampleT)),
        rz: Math.max(0.006, p.depth * correctedCoreDepth(sampleT)),
        cz: 0,
        planes: buildViewSectionPlanes(p.viewBounds, correctedCoreWidth(sampleT), correctedCoreDepth(sampleT)),
        roundingRadius: getViewSectionRoundingRadius(p, targetHeight),
        insideY: t >= coreSection.start && t <= coreSection.end
      },
      arms: armSections.map((section) => ({
        cx: section.cx(p, sampleT),
        cz: section.cz(p, sampleT),
        rx: section.rx(p, sampleT),
        rz: section.rz(p, sampleT),
        insideY: t >= section.start && t <= section.end,
        start: section.start,
        end: section.end
      })),
      legs: legSections.map((section) => ({
        cx: section.cx(p, sampleT),
        cz: section.cz(p, sampleT),
        rx: section.rx(p, sampleT),
        rz: section.rz(p, sampleT),
        insideY: t >= section.start && t <= section.end,
        start: section.start,
        end: section.end
      }))
    };
  }

  const cappedEllipticalDistance = (x, z, cx, cz, rx, rz, rawT, start, end) => {
    const radial = Math.sqrt(((x - cx) / rx) ** 2 + ((z - cz) / rz) ** 2);
    const radialDistance = (radial - 1) * Math.min(rx, rz);
    const verticalSigned = Math.max((start - rawT) * targetHeight, (rawT - end) * targetHeight);
    return Math.hypot(Math.max(0, radialDistance), Math.max(0, verticalSigned))
      + Math.min(Math.max(radialDistance, verticalSigned), 0);
  };

  for (let iy = 0; iy < ny; iy += 1) {
    const y = gridY(iy);
    const rawT = 0.5 - y / targetHeight;
    const section = sliceSections[iy];
    for (let ix = 0; ix < nx; ix += 1) {
      const x = gridX(ix);
      for (let iz = 0; iz < nz; iz += 1) {
        const z = gridZ(iz);
        const measuredCoreDistance = section.core.planes
          ? cappedViewConstrainedDistance(x, z, section.core.planes, rawT,
            coreSection.start, coreSection.end, targetHeight, section.core.roundingRadius)
          : null;
        let distance = Number.isFinite(measuredCoreDistance)
          ? measuredCoreDistance
          : cappedEllipticalDistance(x, z, 0, profileAt(profiles, clamp(rawT, 0, 1)).depthCenter,
            section.core.rx, section.core.rz, rawT, coreSection.start, coreSection.end);
        for (let limb = 0; limb < 2; limb += 1) {
          const arm = section.arms[limb];
          const armDistance = cappedEllipticalDistance(x, z, arm.cx, arm.cz, arm.rx, arm.rz,
            rawT, arm.start, arm.end);
          const shoulderBlend = 0.0025 + 0.0215 * (1 - smoothStep(0.335, 0.515, rawT));
          distance = smoothMinimum(distance, armDistance, shoulderBlend);
          const leg = section.legs[limb];
          const legDistance = cappedEllipticalDistance(x, z, leg.cx, leg.cz, leg.rx, leg.rz,
            rawT, leg.start, leg.end);
          const hipBlend = 0.0025 + 0.0155 * (1 - smoothStep(0.605, 0.745, rawT));
          distance = smoothMinimum(distance, legDistance, hipBlend);
        }
        const faceDistance = ellipsoidDistance(x, y, z, faceCenter, faceRadii);
        distance = smoothMinimum(distance, faceDistance, 0.012);
        for (const shape of handShapes) {
          distance = smoothMinimum(distance,
            ellipsoidDistance(x, y, z, shape.center, shape.radii), 0.014);
        }
        for (const shape of thumbShapes) {
          distance = smoothMinimum(distance,
            ellipsoidDistance(x, y, z, shape.center, shape.radii), 0.009);
        }
        for (const shape of shoeShapes) {
          distance = smoothMinimum(distance,
            ellipsoidDistance(x, y, z, shape.center, shape.radii), 0.012);
        }
        grid[indexOf(ix, iy, iz)] = distance;
      }
    }
    if (onProgress && (iy % Math.max(1, Math.floor(ny / 8)) === 0 || iy === ny - 1)) {
      onProgress({ stage: 'mesh', stageProgress: 0.10 + 0.40 * (iy + 1) / ny,
        overall: 70 + Math.round(8 * (iy + 1) / ny),
        message: `Blending one connected body surface… ${Math.round((iy + 1) / ny * 100)}%` });
    }
    if (iy % 12 === 11) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const offsets = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]
  ];
  const tetrahedra = [[0, 5, 1, 7], [0, 1, 3, 7], [0, 3, 2, 7],
    [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7]];
  let positions = [];
  let indices = [];
  const edgeVertices = new Map();
  const gridSurfaceVertices = new Map();
  const weldedVertices = new Map();
  const weldTolerance = Math.min(dx, dy, dz) * 1e-3;
  const addWeldedVertex = (point) => {
    const key = point.map((value) => Math.round(value / weldTolerance)).join(':');
    const known = weldedVertices.get(key);
    if (known !== undefined) return known;
    const index = positions.length / 3;
    positions.push(...point);
    weldedVertices.set(key, index);
    return index;
  };
  const addGridSurfaceVertex = (corner, ids, points) => {
    const id = ids[corner];
    const known = gridSurfaceVertices.get(id);
    if (known !== undefined) return known;
    const index = addWeldedVertex(points[corner]);
    gridSurfaceVertices.set(id, index);
    return index;
  };
  const addEdgeVertex = (cornerA, cornerB, ids, values, points) => {
    const idA = ids[cornerA], idB = ids[cornerB];
    if (Math.abs(values[cornerA]) <= 1e-8) return addGridSurfaceVertex(cornerA, ids, points);
    if (Math.abs(values[cornerB]) <= 1e-8) return addGridSurfaceVertex(cornerB, ids, points);
    const low = Math.min(idA, idB), high = Math.max(idA, idB);
    const key = `${low}:${high}`;
    const known = edgeVertices.get(key);
    if (known !== undefined) return known;
    const a = values[cornerA], b = values[cornerB];
    const amount = clamp(a / (a - b), 0, 1);
    const pa = points[cornerA], pb = points[cornerB];
    const index = addWeldedVertex([
      pa[0] + (pb[0] - pa[0]) * amount,
      pa[1] + (pb[1] - pa[1]) * amount,
      pa[2] + (pb[2] - pa[2]) * amount
    ]);
    edgeVertices.set(key, index);
    return index;
  };
  const addOrientedTriangle = (a, b, c, gradient) => {
    if (a === b || b === c || c === a) return;
    const pa = positions.slice(a * 3, a * 3 + 3);
    let pb = positions.slice(b * 3, b * 3 + 3);
    let pc = positions.slice(c * 3, c * 3 + 3);
    const ab = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const ac = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const normal = [ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
    const dot = normal[0] * gradient[0] + normal[1] * gradient[1] + normal[2] * gradient[2];
    if (dot < 0) [b, c] = [c, b];
    if (Math.hypot(...normal) > 1e-12) indices.push(a, b, c);
  };
  let activeCellCount = 0;
  for (let iy = 0; iy < ny - 1; iy += 1) {
    for (let ix = 0; ix < nx - 1; ix += 1) {
      for (let iz = 0; iz < nz - 1; iz += 1) {
        const ids = new Array(8), values = new Array(8), points = new Array(8);
        let min = Infinity, max = -Infinity;
        for (let corner = 0; corner < 8; corner += 1) {
          const [ox, oy, oz] = offsets[corner];
          const gx = ix + ox, gy = iy + oy, gz = iz + oz;
          const id = indexOf(gx, gy, gz);
          const value = grid[id];
          ids[corner] = id; values[corner] = value;
          points[corner] = [gridX(gx), gridY(gy), gridZ(gz)];
          min = Math.min(min, value); max = Math.max(max, value);
        }
        if (!(min <= 0 && max >= 0)) continue;
        activeCellCount += 1;
        const gradient = [
          ((values[1] - values[0]) + (values[3] - values[2])
            + (values[5] - values[4]) + (values[7] - values[6])) / (4 * dx),
          -((values[2] - values[0]) + (values[3] - values[1])
            + (values[6] - values[4]) + (values[7] - values[5])) / (4 * dy),
          ((values[4] - values[0]) + (values[5] - values[1])
            + (values[6] - values[2]) + (values[7] - values[3])) / (4 * dz)
        ];
        for (const tetra of tetrahedra) {
          const inside = tetra.filter((corner) => values[corner] < 0);
          const outside = tetra.filter((corner) => values[corner] >= 0);
          if (!inside.length || !outside.length) continue;
          if (inside.length === 1) {
            const a = addEdgeVertex(inside[0], outside[0], ids, values, points);
            const b = addEdgeVertex(inside[0], outside[1], ids, values, points);
            const c = addEdgeVertex(inside[0], outside[2], ids, values, points);
            addOrientedTriangle(a, b, c, gradient);
          } else if (inside.length === 3) {
            const a = addEdgeVertex(outside[0], inside[0], ids, values, points);
            const b = addEdgeVertex(outside[0], inside[1], ids, values, points);
            const c = addEdgeVertex(outside[0], inside[2], ids, values, points);
            addOrientedTriangle(a, b, c, gradient);
          } else {
            const a = addEdgeVertex(inside[0], outside[0], ids, values, points);
            const b = addEdgeVertex(inside[0], outside[1], ids, values, points);
            const c = addEdgeVertex(inside[1], outside[0], ids, values, points);
            const d = addEdgeVertex(inside[1], outside[1], ids, values, points);
            addOrientedTriangle(a, b, c, gradient);
            addOrientedTriangle(b, d, c, gradient);
          }
        }
      }
    }
    if (onProgress && (iy % 16 === 0 || iy === ny - 2)) {
      onProgress({ stage: 'mesh', stageProgress: 0.55 + 0.34 * (iy + 1) / (ny - 1),
        overall: 78 + Math.round(8 * (iy + 1) / (ny - 1)),
        message: `Extracting unified surface… ${Math.round((iy + 1) / (ny - 1) * 100)}%` });
    }
    if (iy % 12 === 11) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (!indices.length) throw new Error('Smooth-union proxy did not produce an isosurface. Check the supplied silhouette profiles.');

  const repaired = repairSmallBoundaryLoops(positions, indices, {
    maxLoopEdges: 8,
    maxLoopRadius: Math.min(dx, dy, dz) * 4.5
  });
  positions = repaired.positions;
  indices = repaired.indices;

  const normals = new Float32Array(positions.length);
  for (let face = 0; face < indices.length; face += 3) {
    const a = indices[face], b = indices[face + 1], c = indices[face + 2];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const abx = positions[b * 3] - ax, aby = positions[b * 3 + 1] - ay, abz = positions[b * 3 + 2] - az;
    const acx = positions[c * 3] - ax, acy = positions[c * 3 + 1] - ay, acz = positions[c * 3 + 2] - az;
    const nxFace = aby * acz - abz * acy;
    const nyFace = abz * acx - abx * acz;
    const nzFace = abx * acy - aby * acx;
    for (const vertex of [a, b, c]) {
      normals[vertex * 3] += nxFace;
      normals[vertex * 3 + 1] += nyFace;
      normals[vertex * 3 + 2] += nzFace;
    }
  }
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const length = Math.hypot(normals[offset], normals[offset + 1], normals[offset + 2]) || 1;
    normals[offset] /= length; normals[offset + 1] /= length; normals[offset + 2] /= length;
  }

  // Fit Studio changes the surface in world space, but the photos still
  // describe the unadjusted measured profile. Invert the exact local scale
  // belonging to the nearest SDF contributor so colors and UVs remain in the
  // original camera coordinate system after a shape correction.
  const photoProjectionPositions = new Float32Array(positions.length);
  const photoProjectionComponents = { core: 0, face: 0, arms: 0, legs: 0, hands: 0, thumbs: 0, shoes: 0 };
  let photoProjectionMaxDisplacement = 0;
  let photoProjectionDisplacementSum = 0;
  let unmappedPhotoProjectionVertexCount = 0;
  const considerPhotoPart = (best, part, distance, payload = {}) => {
    const score = Math.abs(distance);
    return Number.isFinite(score) && score < best.score ? { part, score, ...payload } : best;
  };
  const inverseScalePoint = (value, center, factor) => center + (value - center) / Math.max(1e-6, factor);
  const faceBaseCenterZ = faceProfile.depthCenter + Math.max(0.035, faceProfile.depth * 0.62);
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const x = positions[offset], y = positions[offset + 1], z = positions[offset + 2];
    const rawT = 0.5 - y / targetHeight;
    const t = clamp(rawT, 0, 1);
    const profile = profileAt(profiles, t);
    const coreWidthFactor = correctedCoreWidth(t);
    const coreDepthFactor = correctedCoreDepth(t);
    const corePlanes = buildViewSectionPlanes(profile.viewBounds, coreWidthFactor, coreDepthFactor);
    const measuredCoreDistance = corePlanes
      ? cappedViewConstrainedDistance(x, z, corePlanes, rawT,
        coreSection.start, coreSection.end, targetHeight,
        getViewSectionRoundingRadius(profile, targetHeight))
      : null;
    const coreDistance = Number.isFinite(measuredCoreDistance)
      ? measuredCoreDistance
      : cappedEllipticalDistance(x, z, 0, profile.depthCenter,
        profile.width * coreWidthFactor, profile.depth * coreDepthFactor,
        rawT, coreSection.start, coreSection.end);
    let best = { part: 'core', score: Math.abs(coreDistance) };

    for (const side of ['left', 'right']) {
      const armTrack = tracks.arms[side];
      const armT = clamp(t, armTrack.start, armTrack.end);
      const armDepth = armDepthAt(profile, armT, side);
      const armCenterX = sampleContourTrack(armTrack, armT, 'centerX');
      const armAttach = 0.68 + 0.32 * smoothStep(0.245, 0.335, t);
      const armRadiusX = Math.max(0.012, sampleContourTrack(armTrack, armT, 'radiusX') * armAttach * armThicknessScale);
      const armDistance = cappedEllipticalDistance(x, z, armCenterX, armDepth.centerZ,
        armRadiusX, armDepth.radiusZ, rawT, 0.245, 0.64);
      const baseArmRadiusZ = armDepth.radiusZ / Math.max(1e-6, armThicknessScale);
      const baseArmStagger = Math.min(targetHeight * 0.018, baseArmRadiusZ * 0.42);
      const baseArmCenterZ = armDepth.baseCenterZ + (side === 'left' ? -1 : 1) * baseArmStagger;
      best = considerPhotoPart(best, 'arms', armDistance, {
        side, centerX: armCenterX, centerZ: armDepth.centerZ,
        baseCenterZ: baseArmCenterZ, scale: armThicknessScale
      });

      const legTrack = tracks.legs[side];
      const legT = clamp(t, legTrack.start, legTrack.end);
      const legCenterBaseX = sampleContourTrack(legTrack, legT, 'centerX');
      const legCenterX = legCenterBaseX
        + (side === 'left' ? -legGapOffset : legGapOffset) * smoothStep(0.585, 0.72, t);
      const legAttach = 0.62 + 0.38 * smoothStep(0.555, 0.645, t);
      const legRadiusX = Math.max(0.014, sampleContourTrack(legTrack, legT, 'radiusX') * legAttach * legThicknessScale);
      const legDepthTrack = tracks.legDepth;
      const legDepthT = clamp(t, legDepthTrack.start, legDepthTrack.end);
      const legSupport = sampleContourTrack(legDepthTrack, legDepthT, 'support');
      const measuredLegRadiusZ = sampleContourTrack(legDepthTrack, legDepthT, 'radiusZ');
      const legBaseRadiusZ = Math.max(0.020, Math.min(0.078,
        profile.depth * 0.30 * (1 - legSupport) + measuredLegRadiusZ * legSupport));
      const legRadiusZ = legBaseRadiusZ * legThicknessScale;
      const legCenterZ = (side === 'left' ? -1 : 1) * Math.max(0.018, profile.depth * 0.17);
      const legDistance = cappedEllipticalDistance(x, z, legCenterX, legCenterZ,
        legRadiusX, legRadiusZ, rawT, 0.555, 0.998);
      best = considerPhotoPart(best, 'legs', legDistance, {
        side, centerX: legCenterX, baseCenterX: legCenterBaseX,
        centerZ: legCenterZ, gap: legCenterX - legCenterBaseX, scale: legThicknessScale
      });
    }

    const faceDistanceValue = ellipsoidDistance(x, y, z, faceCenter, faceRadii);
    best = considerPhotoPart(best, 'face', faceDistanceValue);
    for (let sideIndex = 0; sideIndex < handShapes.length; sideIndex += 1) {
      const side = sideIndex === 0 ? 'left' : 'right';
      const shape = handShapes[sideIndex];
      const armTrack = tracks.arms[side];
      const handDepth = armDepthAt(profileAt(profiles, armTrack.end), armTrack.end, side);
      const baseArmRadiusZ = handDepth.radiusZ / Math.max(1e-6, armThicknessScale);
      const baseStagger = Math.min(targetHeight * 0.018, baseArmRadiusZ * 0.42);
      const baseCenterZ = handDepth.baseCenterZ + (side === 'left' ? -1 : 1) * baseStagger;
      const basePalmDepth = clamp(baseArmRadiusZ * 0.90, targetHeight * 0.018, targetHeight * 0.031);
      best = considerPhotoPart(best, 'hands', ellipsoidDistance(x, y, z, shape.center, shape.radii), {
        side, centerX: shape.center[0], centerZ: shape.center[2], baseCenterZ,
        scaleX: handSizeScale, scaleZ: shape.radii[2] / Math.max(1e-6, basePalmDepth)
      });
      const thumb = thumbShapes[sideIndex];
      const baseThumbDepth = Math.max(targetHeight * 0.014, baseArmRadiusZ * 0.58);
      best = considerPhotoPart(best, 'thumbs', ellipsoidDistance(x, y, z, thumb.center, thumb.radii), {
        side, centerX: thumb.center[0], centerZ: thumb.center[2], baseCenterZ,
        scaleX: handSizeScale, scaleZ: thumb.radii[2] / Math.max(1e-6, baseThumbDepth)
      });
      const shoe = shoeShapes[sideIndex];
      best = considerPhotoPart(best, 'shoes', ellipsoidDistance(x, y, z, shoe.center, shoe.radii), {});
    }

    let photoX = x, photoZ = z;
    if (best.part === 'core') {
      photoX = inverseScalePoint(x, 0, coreWidthFactor);
      photoZ = inverseScalePoint(z, 0, coreDepthFactor);
    } else if (best.part === 'face') {
      photoX = inverseScalePoint(x, 0, scale('headWidth'));
      photoZ = faceBaseCenterZ + (z - faceCenter[2]) / Math.max(1e-6, scale('headDepth'));
    } else if (best.part === 'arms') {
      photoX = inverseScalePoint(x, best.centerX, best.scale);
      photoZ = inverseScalePoint(z, best.baseCenterZ, best.scale);
    } else if (best.part === 'legs') {
      photoX = best.baseCenterX + (x - best.centerX) / Math.max(1e-6, best.scale);
      photoZ = inverseScalePoint(z, best.centerZ, best.scale);
    } else if (best.part === 'hands' || best.part === 'thumbs') {
      photoX = inverseScalePoint(x, best.centerX, best.scaleX);
      photoZ = inverseScalePoint(z, best.baseCenterZ, best.scaleZ);
    } else if (best.part !== 'shoes') {
      unmappedPhotoProjectionVertexCount += 1;
    }

    const mapped = [photoX, y, photoZ];
    for (let axis = 0; axis < 3; axis += 1) photoProjectionPositions[offset + axis] = mapped[axis];
    photoProjectionComponents[best.part] += 1;
    const displacement = Math.hypot(photoX - x, photoZ - z);
    photoProjectionDisplacementSum += displacement;
    photoProjectionMaxDisplacement = Math.max(photoProjectionMaxDisplacement, displacement);
  }
  const photoProjectionDiagnostics = {
    coordinateSpace: 'pre-adjustment-measured-photo-space',
    mappedVertexCount: positions.length / 3,
    unmappedVertexCount: unmappedPhotoProjectionVertexCount,
    maxDisplacement: photoProjectionMaxDisplacement,
    meanDisplacement: photoProjectionDisplacementSum / Math.max(1, positions.length / 3),
    componentCounts: photoProjectionComponents,
    gridResolutionFollowsAdjustedEnvelope: true
  };


  const diagnosticProfile = profileAt(profiles, 0.46);
  const leftArmDepth = armDepthAt(diagnosticProfile, 0.46, 'left');
  const rightArmDepth = armDepthAt(diagnosticProfile, 0.46, 'right');
  return {
    positions: new Float32Array(positions),
    photoProjectionPositions,
    photoProjectionDiagnostics,
    normals,
    indices: new Uint32Array(indices),
    appendageDiagnostics: {
      leftArmCenterZ: leftArmDepth.centerZ,
      rightArmCenterZ: rightArmDepth.centerZ,
      armDepthCenterSeparation: Math.abs(rightArmDepth.centerZ - leftArmDepth.centerZ),
      armDepthStaggerPerSide: leftArmDepth.stagger,
      palmRadii: [...handShapes[0].radii],
      thumbVolumeCount: thumbShapes.length,
      handWristOverlap: 0.014
    },
    gridDimensions: [nx, ny, nz],
    coreSectionRange: [coreSection.start, coreSection.end],
    coreCornerRounding: 'shared-local-profile-radius-18-percent-capped-at-0.014-units',
    gridSpacing: [dx, dy, dz],
    activeCellCount,
    gridSampleCount: grid.length,
    boundaryCappedLoopCount: repaired.cappedLoopCount,
    boundaryCappedEdgeCount: repaired.cappedEdgeCount,
    faceCore: { center: faceCenter, radii: faceRadii },
    faceProjectionRegion,
    shapeAdjustments: { ...shapeAdjustments },
    bounds: { halfX, halfY, halfZ }
  };
}

/**
 * Create one connected contour-fitted proxy surface. The visual-hull path
 * remains the default and is not modified by this experiment.
 */
export async function reconstructTemplateGuidedMesh(inputViews, options = {}) {
  if (typeof options.onProgress === 'function') {
    options.onProgress({ stage: 'carve', stageProgress: 0.08, overall: 12,
      message: 'Measuring genuine front, side, and diagonal silhouette profiles…' });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  const fitted = fitTemplateProfiles(inputViews, options);
  const { profiles, views, targetHeight, dimensions } = fitted;
  const shapeAdjustments = normalizeTemplateShapeAdjustments(options.shapeAdjustments);
  if (typeof options.onProgress === 'function') {
    options.onProgress({ stage: 'carve', stageProgress: 0.78, overall: 66,
      message: `Fitting ${fitted.sampleCount} shared height sections across ${fitted.realViewCount} genuine views…` });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  const resolution = clamp(Math.floor(Number(options.resolution) || 96), 40, 128);
  const tracks = fitted.contourTracks;
  const surface = await buildSmoothUnionSurface({
    profiles, tracks, targetHeight, resolution, dimensions, shapeAdjustments, onProgress: options.onProgress
  });
  const { positions, photoProjectionPositions, normals, indices } = surface;
  const vertexCount = positions.length / 3;
  const colors = new Float32Array(positions.length);
  const directlyObservedColors = new Uint8Array(vertexCount);
  let sampledColorVertexCount = 0;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const position = [positions[offset], positions[offset + 1], positions[offset + 2]];
    const photoPosition = [photoProjectionPositions[offset], photoProjectionPositions[offset + 1], photoProjectionPositions[offset + 2]];
    const normal = [normals[offset], normals[offset + 1], normals[offset + 2]];
    const sampled = sampleViewColor(views, photoPosition, normal, targetHeight, {
      faceRegion: surface.faceProjectionRegion,
      regionPosition: position
    });
    const color = sampled || [0.62, 0.66, 0.72];
    colors[offset] = color[0]; colors[offset + 1] = color[1]; colors[offset + 2] = color[2];
    if (sampled) {
      sampledColorVertexCount += 1;
      directlyObservedColors[vertex] = 1;
    }
    if (vertex > 0 && vertex % 12000 === 0) {
      const amount = vertex / Math.max(1, vertexCount - 1);
      if (typeof options.onProgress === 'function') {
        options.onProgress({ stage: 'mesh', stageProgress: 0.90 + 0.07 * amount,
          overall: 87 + Math.floor(9 * amount),
          message: `Projecting photograph colors… ${Math.round(amount * 100)}%` });
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  const localSurfaceColorFallback = fillUnobservedTopBottomColors(
    positions, normals, colors, directlyObservedColors, targetHeight
  );
  const localFaceColorFallback = fillUnobservedFaceColors(
    positions, colors, directlyObservedColors, surface.faceProjectionRegion, targetHeight,
    { radius: targetHeight * 0.058 }
  );
  const topology = topologyDiagnostics(positions, indices);
  const colorCoverage = vertexCount ? sampledColorVertexCount / vertexCount : 0;
  const textureProjection = buildTemplateTextureAtlas({
    positions, photoProjectionPositions, normals, colors, indices,
    faceCore: surface.faceCore, faceProjectionRegion: surface.faceProjectionRegion
  }, views, targetHeight, {
    depthBufferSize: resolution >= 112 ? 640 : 512
  });
  const exportPositions = textureProjection.positions;
  const exportVertexCount = exportPositions.length / 3;
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[vertex * 3 + axis];
      bounds.min[axis] = Math.min(bounds.min[axis], value);
      bounds.max[axis] = Math.max(bounds.max[axis], value);
    }
  }
  const actualDimensions = {
    width: bounds.max[0] - bounds.min[0],
    height: bounds.max[1] - bounds.min[1],
    depth: bounds.max[2] - bounds.min[2]
  };
  if (typeof options.onProgress === 'function') {
    options.onProgress({ stage: 'mesh', stageProgress: 0.98, overall: 98,
      message: 'Projecting source-photo colors onto the unified surface…' });
    options.onProgress({ stage: 'complete', stageProgress: 1, overall: 100,
      message: 'Unified contour-fitted surface ready. Inspect the real character from every angle.' });
  }

  const component = {
    name: 'unified-smooth-union-surface',
    vertexStart: 0,
    vertexCount: exportVertexCount,
    indexStart: 0,
    triangleCount: indices.length / 3
  };
  return {
    ...textureProjection,
    vertexCount: exportVertexCount,
    faceCount: indices.length / 3,
    resolution,
    dimensions: actualDimensions,
    surfaceMethod: 'smooth-union-sdf-marching-tetrahedra',
    reconstructionMethod: 'template-guided-unified-contour-fitted-proxy',
    viewCount: views.length,
    effectiveViewCount: views.length,
    viewAngles: views.map((view) => view.angleDegrees),
    mirroredViews: [],
    silhouetteCleanup: [],
    depthFusion: {
      active: false,
      reason: 'This experimental path fuses measured silhouette profiles and contour tracks; sparse stereo depth remains disabled.',
      sampleCount: 0, sharedTrackCount: 0, pairwiseLocalTrackCount: 0,
      supportedViewCount: 0, acceptedPairCount: 0, carvedVoxelCount: 0
    },
    profileFusion: { active: false, reason: 'The retired global ellipse/superellipse experiments remain disabled.', mode: 'withdrawn-experimental' },
    surfaceDiagnostics: {
      ...topology,
      boundaryCappedLoopCount: surface.boundaryCappedLoopCount,
      boundaryCappedEdgeCount: surface.boundaryCappedEdgeCount,
      sampledColorVertexCount,
      colorCoverage,
      depthFusionActive: false,
      templateFitActive: true,
      implicitGrid: {
        dimensions: surface.gridDimensions,
        sampledPoints: surface.gridSampleCount,
        activeCells: surface.activeCellCount,
        smoothUnionRadius: 0.024,
        armBlend: 'measured-posterior-side-depth-with-mirrored-profile-stagger-and-extended-shoulder-taper',
        armDepthCenterSeparation: surface.appendageDiagnostics.armDepthCenterSeparation,
        leftArmCenterZ: surface.appendageDiagnostics.leftArmCenterZ,
        rightArmCenterZ: surface.appendageDiagnostics.rightArmCenterZ,
        palmRadii: surface.appendageDiagnostics.palmRadii,
        thumbVolumeCount: surface.appendageDiagnostics.thumbVolumeCount,
        legBlend: 'measured-side-depth-with-left-right-stagger-and-extended-hip-taper',
        armDepthSamples: tracks.supportedArmDepthSamples,
        legDepthSamples: tracks.supportedLegDepthSamples,
        shoulderBlend: 'broad-at-deltoid-tapering-through-upper-arm',
        hipBlend: 'broad-at-hip-tapering-through-upper-thigh',
        boundaryCappedLoops: surface.boundaryCappedLoopCount,
        boundaryCappedEdges: surface.boundaryCappedEdgeCount,
        colorProjection: 'foreground-edge-preserving-bilinear-linear-light-consensus',
        textureProjection: textureProjection.textureAtlasDiagnostics.projection,
        topBottomSurfaceFallbackTriangles: textureProjection.textureAtlasDiagnostics.topBottomFallbackTriangleCount,
        topBottomSurfaceFallback: 'bounded-local-observed-surface-color-with-neutral-unsupported-core',
        localSurfaceColorFallback: localSurfaceColorFallback.method,
        localSurfaceColorFallbackVertexCount: localSurfaceColorFallback.filledCount,
        neutralUnobservedTopBottomVertexCount: localSurfaceColorFallback.unfilledCount,
        localFaceColorFallback: localFaceColorFallback.method,
        localFaceColorFallbackVertexCount: localFaceColorFallback.filledCount,
        neutralUnobservedFaceVertexCount: localFaceColorFallback.unfilledCount,
        gradientOrientation: 'world-x-right-y-up-z-forward',
        coreCrossSection: 'genuine-view-projection-strip-intersection-with-adaptive-rounded-convex-corners',
        coreCrossSectionViews: fitted.crossSectionDiagnostics.sourceViewCount,
        coreSectionRange: [...surface.coreSectionRange],
        coreCornerRounding: surface.coreCornerRounding,
        coreCrossSectionMeasuredIntervals: fitted.crossSectionDiagnostics.measuredIntervalCount,
        photoCoordinateRemap: surface.photoProjectionDiagnostics,
        projectionCoordinateSpace: 'pre-adjustment-measured-photo-space',
        adjustedGridEnvelope: surface.bounds,
        gridSpacing: surface.gridSpacing,
        texturedTriangleCount: textureProjection.textureAtlasDiagnostics.texturedTriangleCount,
        texturedTriangleCoverage: textureProjection.textureAtlasDiagnostics.texturedTriangleCoverage,
        faceRegionTriangleCount: textureProjection.textureAtlasDiagnostics.faceRegionTriangleCount,
        faceRegionSideCameraRejectedCount: textureProjection.textureAtlasDiagnostics.faceRegionSideCameraRejectedCount,
        faceRegionFrontAssignedCount: textureProjection.textureAtlasDiagnostics.faceRegionFrontAssignedCount,
        faceRegionCameraPolicy: textureProjection.textureAtlasDiagnostics.faceRegionCameraPolicy,
        faceDetailTriangleCount: textureProjection.textureAtlasDiagnostics.faceRegionTriangleCount,
        faceDetailSideCameraRejectedCount: textureProjection.textureAtlasDiagnostics.faceRegionSideCameraRejectedCount,
        faceDetailFrontAssignedCount: textureProjection.textureAtlasDiagnostics.faceRegionFrontAssignedCount,
        faceDetailCameraPolicy: textureProjection.textureAtlasDiagnostics.faceRegionCameraPolicy,
        atlasDimensions: [textureProjection.textureAtlas.width, textureProjection.textureAtlas.height],
        shapeAdjustments: { ...shapeAdjustments }
      }
    },
    templateFit: {
      active: true,
      method: 'single-surface-smooth-union-contour-fit',
      componentNames: [component.name],
      components: [component],
      shapeGroups: ['head-and-hair-envelope', 'neck-and-shoulder-transition',
        'torso-and-garment', 'left-arm', 'right-arm', 'left-leg', 'right-leg',
        'face-core', 'hands', 'shoes'],
      realViewCount: fitted.realViewCount,
      profileSamples: fitted.sampleCount,
      conditionedSections: fitted.conditionedSections,
      sideProfileDiagnostics: fitted.sideProfileDiagnostics,
      crossSectionDiagnostics: fitted.crossSectionDiagnostics,
      appendageDiagnostics: surface.appendageDiagnostics,
      shapeAdjustments: { ...shapeAdjustments },
      photoCoordinateRemap: surface.photoProjectionDiagnostics,
      contourDiagnostics: {
        genuineCardinalViews: tracks.genuineCardinalViews,
        supportedArmSamples: tracks.supportedArmSamples,
        supportedLegSamples: tracks.supportedLegSamples,
        supportedArmDepthSamples: tracks.supportedArmDepthSamples,
        supportedLegDepthSamples: tracks.supportedLegDepthSamples,
        sideProfileSections: fitted.sideProfileDiagnostics.supportedSections,
        sideProfileViews: fitted.sideProfileDiagnostics.contributingViewCount,
        leftArmSamples: tracks.arms.left.supportedSamples,
        rightArmSamples: tracks.arms.right.supportedSamples,
        leftLegSamples: tracks.legs.left.supportedSamples,
        rightLegSamples: tracks.legs.right.supportedSamples
      },
      isRigged: false,
      hasUVs: true,
      hasTextureAtlas: true,
      isUnifiedSurface: topology.connectedComponentCount === 1,
      faceCore: { center: [...surface.faceCore.center], radii: [...surface.faceCore.radii] },
      faceProjectionRegion: {
        shape: surface.faceProjectionRegion.shape,
        center: [...surface.faceProjectionRegion.center],
        radii: [...surface.faceProjectionRegion.radii],
        minZ: surface.faceProjectionRegion.minZ,
        maxZ: surface.faceProjectionRegion.maxZ
      },
      warning: 'One blended procedural surface with a mask-guarded multi-view UV photo atlas; no licensed base mesh, skeletal rig, skin weights, semantic anatomy recognition, or hidden-anatomy inference is included.'
    }
  };
}
