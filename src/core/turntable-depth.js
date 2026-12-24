/**
 * Global-track-validated orthographic depth fusion for labelled turntable views.
 *
 * Pairwise FAST/BRIEF candidates are only hypotheses. They must join into a
 * shared landmark track visible in at least three genuine views, agree under
 * one least-squares orthographic 3D fit, pass all-view silhouette checks, and
 * carry a compatible local appearance-region signature before they can
 * support bounded pair-local depth triangles. Diagonal angles are supported;
 * mirrored views never count as independent observations. This is geometric
 * consistency, not semantic anatomy, dense photogrammetry, or hidden-surface
 * inference.
 */
import { detectBriefFeatures } from './camera-geometry.js?v=0.9.11';
import { imagePixelToHeightNormalizedPoint, projectHeightNormalizedPoint } from './turntable-coordinates.js?v=0.9.11';
import { matchPartAwareFeatures } from './part-correspondence.js?v=0.9.11';
import { buildPartRegionMap, balanceFeaturesByPartRegions, buildCrossViewPartTracks } from './part-regions.js?v=0.9.11';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const radians = (degrees) => degrees * Math.PI / 180;

function assignedAngle(view, cameraAngles = null) {
  const candidate = cameraAngles instanceof Map
    ? cameraAngles.get(view?.index)
    : Array.isArray(cameraAngles)
      ? cameraAngles[view?.index]
      : cameraAngles && typeof cameraAngles === 'object'
        ? cameraAngles[view?.index]
        : undefined;
  return Number.isFinite(Number(candidate)) ? Number(candidate) : Number(view?.angleDegrees);
}
const wrapDegrees = (value) => ((Number(value) % 360) + 360) % 360;
const angleGap = (a, b) => {
  const difference = Math.abs(wrapDegrees(a) - wrapDegrees(b));
  return Math.min(difference, 360 - difference);
};

function boundsFor(view) {
  return view.bounds || {
    centerX: (view.width - 1) * 0.5,
    centerY: (view.height - 1) * 0.5,
    halfWidth: (view.width - 1) * 0.5,
    halfHeight: (view.height - 1) * 0.5
  };
}

function normalizedFeature(feature, view) {
  const normalized = imagePixelToHeightNormalizedPoint(feature, view);
  return normalized ? { p: normalized.projected, y: normalized.y } : { p: NaN, y: NaN };
}

/**
 * Intersect two registered orthographic turntable rays using their known angles.
 * `x` and `z` use the same normalized coordinates as the silhouette carver.
 */
export function triangulateTurntableFeatureMatch(first, second, firstView, secondView, cameraAngles = null) {
  if (!first || !second || !firstView || !secondView) return null;
  const angleA = radians(assignedAngle(firstView, cameraAngles));
  const angleB = radians(assignedAngle(secondView, cameraAngles));
  const determinant = Math.sin(angleB - angleA);
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 0.45) return null;

  const a = normalizedFeature(first, firstView);
  const b = normalizedFeature(second, secondView);
  const x = (a.p * Math.sin(angleB) - b.p * Math.sin(angleA)) / determinant;
  const z = (Math.cos(angleA) * b.p - Math.cos(angleB) * a.p) / determinant;
  const y = (a.y + b.y) * 0.5;
  const verticalError = Math.abs(a.y - b.y);
  if (![x, y, z, verticalError].every(Number.isFinite)
    || Math.abs(x) > 1.08 || Math.abs(y) > 1.08 || Math.abs(z) > 1.08) return null;
  return { point: [x, y, z], verticalError };
}

/**
 * Fit one shared orthographic 3D point to three or more view observations.
 * Horizontal residuals are returned in each source photo's pixel units.
 */
export function fitOrthographicLandmarkTrack(observations, options = {}) {
  if (!Array.isArray(observations) || observations.length < 3) return null;
  const normalized = [];
  for (const observation of observations) {
    const angleDegrees = assignedAngle(observation.view, options.cameraAngles);
    const angle = radians(angleDegrees);
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    const coordinate = normalizedFeature(observation.feature, observation.view);
    if (![angleDegrees, cosine, sine, coordinate.p, coordinate.y].every(Number.isFinite)) return null;
    normalized.push({ ...observation, angleDegrees, cosine, sine, coordinate });
  }

  const robustIterations = clamp(Math.floor(options.robustIterations ?? 4), 0, 4);
  const huberThresholdPixels = clamp(Number(options.huberThresholdPixels ?? 2.5), 0.5, 12);
  let weights = new Float64Array(normalized.length).fill(1);
  let x = 0;
  let z = 0;
  const solveWeightedPoint = () => {
    let xx = 0;
    let xz = 0;
    let zz = 0;
    let xp = 0;
    let zp = 0;
    for (let index = 0; index < normalized.length; index += 1) {
      const item = normalized[index];
      const weight = weights[index];
      xx += weight * item.cosine * item.cosine;
      xz += weight * item.cosine * item.sine;
      zz += weight * item.sine * item.sine;
      xp += weight * item.cosine * item.coordinate.p;
      zp += weight * item.sine * item.coordinate.p;
    }
    const determinant = xx * zz - xz * xz;
    if (!Number.isFinite(determinant) || determinant < 0.18) return false;
    x = (xp * zz - zp * xz) / determinant;
    z = (xx * zp - xz * xp) / determinant;
    return Number.isFinite(x) && Number.isFinite(z);
  };

  for (let iteration = 0; iteration <= robustIterations; iteration += 1) {
    if (!solveWeightedPoint()) return null;
    if (iteration === robustIterations) break;
    for (let index = 0; index < normalized.length; index += 1) {
      const item = normalized[index];
      const residual = Math.abs(x * item.cosine + z * item.sine - item.coordinate.p);
      const pixels = residual * Math.max(1, Number(item.view.bounds?.halfHeight) || (item.view.height - 1) * 0.5);
      weights[index] = pixels <= huberThresholdPixels ? 1 : huberThresholdPixels / Math.max(pixels, 1e-8);
    }
  }

  const ys = normalized.map((item) => item.coordinate.y).sort((a, b) => a - b);
  const middle = Math.floor(ys.length / 2);
  const y = ys.length % 2 ? ys[middle] : (ys[middle - 1] + ys[middle]) * 0.5;
  if (![x, y, z].every(Number.isFinite) || Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > 1.08) return null;

  let squaredError = 0;
  let weightedSquaredError = 0;
  let totalWeight = 0;
  let maximumErrorPixels = 0;
  let inlierObservationCount = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    const item = normalized[index];
    const projected = x * item.cosine + z * item.sine;
    const pixelError = Math.abs(projected - item.coordinate.p)
      * Math.max(1, Number(item.view.bounds?.halfHeight) || (item.view.height - 1) * 0.5);
    squaredError += pixelError * pixelError;
    weightedSquaredError += weights[index] * pixelError * pixelError;
    totalWeight += weights[index];
    maximumErrorPixels = Math.max(maximumErrorPixels, pixelError);
    if (pixelError <= huberThresholdPixels) inlierObservationCount += 1;
  }
  return {
    point: [x, y, z],
    rmsReprojectionPixels: Math.sqrt(squaredError / normalized.length),
    weightedRmsReprojectionPixels: Math.sqrt(weightedSquaredError / Math.max(1e-8, totalWeight)),
    maximumReprojectionPixels: maximumErrorPixels,
    verticalSpread: Math.max(...ys) - Math.min(...ys),
    viewCount: normalized.length,
    inlierObservationCount
  };
}

/**
 * Constrained orthographic turntable bundle adjustment. It jointly refines each
 * genuine view's yaw (within a small prior-bounded range) and the shared 3D
 * landmarks, while anchoring the first camera to remove the global-yaw gauge.
 * It does not estimate translation, elevation, focal length, or perspective.
 */
export function optimizeTurntableAzimuths(tracks, views, options = {}) {
  const usableViews = (Array.isArray(views) ? views : [])
    .filter((view) => Number.isFinite(Number(view?.angleDegrees)) && Number.isInteger(view?.index));
  const assignedAngles = new Map(usableViews.map((view) => [view.index, Number(view.angleDegrees)]));
  const identityResult = (reason) => ({
    applied: false,
    reason,
    anchorViewIndex: usableViews[0]?.index ?? null,
    iterations: 0,
    trackCount: 0,
    observationCount: 0,
    rmsBeforePixels: 0,
    rmsAfterPixels: 0,
    angularDesignDeterminant: 0,
    corrections: usableViews.map((view) => ({
      viewIndex: view.index,
      assignedAngleDegrees: Number(view.angleDegrees),
      angleDegrees: Number(view.angleDegrees),
      correctionDegrees: 0,
      observationCount: 0
    })),
    cameraAngles: new Map(assignedAngles)
  });

  if (usableViews.length < 4 || !Array.isArray(tracks) || tracks.length < Math.max(8, Number(options.minimumTracks ?? 12))) {
    return identityResult('Insufficient globally connected 3+ view tracks for safe camera calibration.');
  }

  // Cardinal-only captures contain just two distinct projection axes. Their
  // yaw corrections are not identifiable from unknown X/Z points, so require
  // a well-conditioned spread of at least three independent azimuth axes.
  let maximumDesignDeterminant = 0;
  const designRows = usableViews.map((view) => {
    const angle = radians(Number(view.angleDegrees));
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return [cosine * cosine, 2 * cosine * sine, sine * sine];
  });
  for (let first = 0; first < designRows.length; first += 1) {
    for (let second = first + 1; second < designRows.length; second += 1) {
      for (let third = second + 1; third < designRows.length; third += 1) {
        const [a, b, c] = [designRows[first], designRows[second], designRows[third]];
        const determinant = a[0] * (b[1] * c[2] - b[2] * c[1])
          - a[1] * (b[0] * c[2] - b[2] * c[0])
          + a[2] * (b[0] * c[1] - b[1] * c[0]);
        maximumDesignDeterminant = Math.max(maximumDesignDeterminant, Math.abs(determinant));
      }
    }
  }
  if (maximumDesignDeterminant < Number(options.minimumAngularDesignDeterminant ?? 0.035)) {
    return { ...identityResult('Camera yaw is underconstrained by the supplied azimuths; cardinal-only or nearly collinear directions keep their assigned angles.'), angularDesignDeterminant: maximumDesignDeterminant };
  }

  const anchorViewIndex = Number.isInteger(options.anchorViewIndex)
    && assignedAngles.has(options.anchorViewIndex)
    ? options.anchorViewIndex : usableViews[0].index;
  const angles = new Map(assignedAngles);
  const corrections = new Map(usableViews.map((view) => [view.index, 0]));
  const maximumCorrection = radians(clamp(Number(options.maximumCorrectionDegrees ?? 6), 0.5, 10));
  const maximumStep = radians(clamp(Number(options.maximumStepDegrees ?? 1.5), 0.1, 3));
  const damping = clamp(Number(options.damping ?? 0.65), 0.15, 1);
  const priorWeight = clamp(Number(options.priorWeight ?? 0.025), 0, 0.5);
  const huberThresholdPixels = clamp(Number(options.huberThresholdPixels ?? 2.5), 0.5, 12);
  const minimumObservations = clamp(Math.floor(options.minimumObservationsPerView ?? 8), 4, 64);
  const maximumIterations = clamp(Math.floor(options.iterations ?? 8), 2, 16);

  const fitTrack = (track) => fitOrthographicLandmarkTrack(
    [...(track.observations?.values?.() || [])].map((node) => ({ feature: node.feature, view: node.view })),
    { cameraAngles: angles, robustIterations: 3, huberThresholdPixels }
  );
  const measureResiduals = () => {
    let squared = 0;
    let count = 0;
    for (const track of tracks) {
      const fitted = fitTrack(track);
      if (!fitted) continue;
      for (const node of track.observations.values()) {
        const coordinate = normalizedFeature(node.feature, node.view);
        const angle = radians(angles.get(node.view.index));
        const predicted = fitted.point[0] * Math.cos(angle) + fitted.point[2] * Math.sin(angle);
        const error = (predicted - coordinate.p)
          * Math.max(1, Number(node.view.bounds?.halfHeight) || (node.view.height - 1) * 0.5);
        squared += error * error;
        count += 1;
      }
    }
    return { rms: count ? Math.sqrt(squared / count) : 0, count };
  };

  const before = measureResiduals();
  const observationsPerView = new Map(usableViews.map((view) => [view.index, 0]));
  for (const track of tracks) {
    for (const viewIndex of track.observations?.keys?.() || []) {
      if (observationsPerView.has(viewIndex)) {
        observationsPerView.set(viewIndex, observationsPerView.get(viewIndex) + 1);
      }
    }
  }
  const underObservedViews = usableViews
    .filter((view) => (observationsPerView.get(view.index) || 0) < minimumObservations)
    .map((view) => `${view.angleDegrees}° (${observationsPerView.get(view.index) || 0})`);
  if (before.count < minimumObservations * (usableViews.length - 1) || underObservedViews.length) {
    return {
      ...identityResult('The global track graph does not provide enough shared observations in every camera, including the fixed yaw anchor; assigned directions were retained.'),
      trackCount: tracks.length,
      observationCount: before.count,
      rmsBeforePixels: before.rms,
      rmsAfterPixels: before.rms,
      angularDesignDeterminant: maximumDesignDeterminant,
      observationCounts: Object.fromEntries(observationsPerView),
      underObservedViews
    };
  }

  let iterationsRun = 0;
  for (let iteration = 0; iteration < maximumIterations; iteration += 1) {
    const accumulators = new Map(usableViews.map((view) => [view.index, { numerator: 0, denominator: 0, observations: 0 }]));
    for (const track of tracks) {
      const fitted = fitTrack(track);
      if (!fitted) continue;
      const [x, , z] = fitted.point;
      for (const node of track.observations.values()) {
        const viewIndex = node.view.index;
        if (viewIndex === anchorViewIndex || !accumulators.has(viewIndex)) continue;
        const coordinate = normalizedFeature(node.feature, node.view);
        if (!Number.isFinite(coordinate.p)) continue;
        const angle = radians(angles.get(viewIndex));
        const cosine = Math.cos(angle);
        const sine = Math.sin(angle);
        const predicted = x * cosine + z * sine;
        const residual = coordinate.p - predicted;
        const halfHeight = Math.max(1, Number(node.view.bounds?.halfHeight) || (node.view.height - 1) * 0.5);
        const residualPixels = Math.abs(residual) * halfHeight;
        const robustWeight = residualPixels <= huberThresholdPixels
          ? 1 : huberThresholdPixels / Math.max(residualPixels, 1e-8);
        const depthDerivative = -x * sine + z * cosine;
        const accumulator = accumulators.get(viewIndex);
        accumulator.numerator += robustWeight * depthDerivative * residual;
        accumulator.denominator += robustWeight * depthDerivative * depthDerivative;
        accumulator.observations += 1;
      }
    }

    let maximumChange = 0;
    for (const view of usableViews) {
      const viewIndex = view.index;
      if (viewIndex === anchorViewIndex) continue;
      const accumulator = accumulators.get(viewIndex);
      if (!accumulator || accumulator.observations < minimumObservations || accumulator.denominator < 0.02) continue;
      const currentCorrection = corrections.get(viewIndex) || 0;
      const step = (accumulator.numerator - priorWeight * currentCorrection)
        / (accumulator.denominator + priorWeight);
      const boundedStep = clamp(step, -maximumStep, maximumStep);
      const nextCorrection = clamp(currentCorrection + boundedStep * damping, -maximumCorrection, maximumCorrection);
      maximumChange = Math.max(maximumChange, Math.abs(nextCorrection - currentCorrection));
      corrections.set(viewIndex, nextCorrection);
      angles.set(viewIndex, assignedAngles.get(viewIndex) + nextCorrection * 180 / Math.PI);
    }
    iterationsRun = iteration + 1;
    if (maximumChange < radians(0.025)) break;
  }

  const after = measureResiduals();
  const nonAnchorCorrections = [...corrections.entries()]
    .filter(([viewIndex]) => viewIndex !== anchorViewIndex)
    .map(([, value]) => Math.abs(value));
  const meaningfulCorrection = nonAnchorCorrections.some((value) => value >= radians(0.1));
  const improved = after.count > 0 && after.rms < before.rms - Math.max(0.02, before.rms * 0.005);
  if (!meaningfulCorrection || !improved) {
    return {
      ...identityResult(!meaningfulCorrection
        ? 'Assigned turntable angles already fit the global landmarks; no camera correction was needed.'
        : 'Camera-angle refinement did not improve robust reprojection error; assigned directions were retained.'),
      trackCount: tracks.length,
      observationCount: before.count,
      rmsBeforePixels: before.rms,
      rmsAfterPixels: before.rms,
      angularDesignDeterminant: maximumDesignDeterminant
    };
  }

  return {
    applied: true,
    reason: 'Small yaw corrections reduced global landmark reprojection error; the first genuine view remains the yaw reference.',
    anchorViewIndex,
    iterations: iterationsRun,
    trackCount: tracks.length,
    observationCount: after.count,
    rmsBeforePixels: before.rms,
    rmsAfterPixels: after.rms,
    angularDesignDeterminant: maximumDesignDeterminant,
    corrections: usableViews.map((view) => ({
      viewIndex: view.index,
      assignedAngleDegrees: assignedAngles.get(view.index),
      angleDegrees: angles.get(view.index),
      correctionDegrees: corrections.get(view.index) * 180 / Math.PI,
      observationCount: tracks.filter((track) => track.observations.has(view.index)).length
    })),
    cameraAngles: angles
  };
}

function sampleMaskNear(view, x, y, radius = 3) {
  const roundedX = Math.round(x);
  const roundedY = Math.round(y);
  for (let dy = -radius; dy <= radius; dy += 1) {
    const sy = roundedY + dy;
    if (sy < 0 || sy >= view.height) continue;
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const sx = roundedX + dx;
      if (sx < 0 || sx >= view.width) continue;
      if (view.mask[sy * view.width + sx]) return true;
    }
  }
  return false;
}

function pointInsideAllSilhouettes(point, views, cameraAngles = null) {
  for (const view of views) {
    const angleDegrees = assignedAngle(view, cameraAngles);
    const projected = projectHeightNormalizedPoint(point, angleDegrees === Number(view.angleDegrees)
      ? view : { ...view, angleDegrees });
    if (!projected || !sampleMaskNear(view, projected.x, projected.y, 4)) return false;
  }
  return true;
}


/** Build a stable local Delaunay triangulation of matched image landmarks. */
export function triangulateLocalDepthSamples(samples, options = {}) {
  if (!Array.isArray(samples) || samples.length < 3) return [];
  const maximumEdge = clamp(Number(options.maximumEdge ?? 64), 16, 128);
  const maximumDepthSpread = clamp(Number(options.maximumDepthSpread ?? 0.35), 0.02, 0.5);
  const points = [];
  for (let sourceIndex = 0; sourceIndex < samples.length; sourceIndex += 1) {
    const sample = samples[sourceIndex];
    if (![sample?.x, sample?.y, sample?.depth].every(Number.isFinite)) continue;
    if (points.some((point) => (point.x - sample.x) ** 2 + (point.y - sample.y) ** 2 < 1)) continue;
    points.push({ ...sample, sourceIndex });
  }
  if (points.length < 3) return [];

  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const centerX = (minX + maxX) * 0.5;
  const centerY = (minY + maxY) * 0.5;
  const superIndex = points.length;
  const vertices = [
    ...points,
    { x: centerX - 32 * span, y: centerY - 16 * span, depth: 0 },
    { x: centerX + 32 * span, y: centerY - 16 * span, depth: 0 },
    { x: centerX, y: centerY + 32 * span, depth: 0 }
  ];
  const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const inCircumcircle = (point, a, b, c) => {
    const ax = a.x - point.x; const ay = a.y - point.y;
    const bx = b.x - point.x; const by = b.y - point.y;
    const cx = c.x - point.x; const cy = c.y - point.y;
    const determinant = (ax * ax + ay * ay) * (bx * cy - by * cx)
      - (bx * bx + by * by) * (ax * cy - ay * cx)
      + (cx * cx + cy * cy) * (ax * by - ay * bx);
    return orient(a, b, c) >= 0 ? determinant > 1e-8 : determinant < -1e-8;
  };
  let triangles = [[superIndex, superIndex + 1, superIndex + 2]];
  for (let pointIndex = 0; pointIndex < points.length; pointIndex += 1) {
    const point = vertices[pointIndex];
    const bad = [];
    for (let triangleIndex = 0; triangleIndex < triangles.length; triangleIndex += 1) {
      const triangle = triangles[triangleIndex];
      if (inCircumcircle(point, vertices[triangle[0]], vertices[triangle[1]], vertices[triangle[2]])) {
        bad.push(triangleIndex);
      }
    }
    const edgeCounts = new Map();
    const edgeValues = new Map();
    for (const triangleIndex of bad) {
      const triangle = triangles[triangleIndex];
      for (const [a, b] of [[triangle[0], triangle[1]], [triangle[1], triangle[2]], [triangle[2], triangle[0]]]) {
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
        edgeValues.set(key, [a, b]);
      }
    }
    const badSet = new Set(bad);
    triangles = triangles.filter((_, index) => !badSet.has(index));
    for (const [key, count] of edgeCounts) {
      if (count !== 1) continue;
      const [a, b] = edgeValues.get(key);
      const triangle = orient(vertices[a], vertices[b], point) >= 0 ? [a, b, pointIndex] : [b, a, pointIndex];
      if (Math.abs(orient(vertices[triangle[0]], vertices[triangle[1]], vertices[triangle[2]])) > 1e-5) {
        triangles.push(triangle);
      }
    }
  }

  return triangles.filter((triangle) => {
    if (triangle.some((index) => index >= points.length)) return false;
    const [a, b, c] = triangle.map((index) => points[index]);
    const ab = Math.hypot(a.x - b.x, a.y - b.y);
    const bc = Math.hypot(b.x - c.x, b.y - c.y);
    const ca = Math.hypot(c.x - a.x, c.y - a.y);
    const area = Math.abs(orient(a, b, c));
    const depthSpread = Math.max(a.depth, b.depth, c.depth) - Math.min(a.depth, b.depth, c.depth);
    return Math.max(ab, bc, ca) <= maximumEdge && area >= 4 && depthSpread <= maximumDepthSpread;
  }).map((triangle) => triangle.map((index) => points[index].sourceIndex));
}

/**
 * Merge pairwise edges only when the resulting track has at most one feature
 * per view. This prevents a repeated plaid stripe or eye highlight from making
 * a contradictory multi-observation track.
 */
function createNonConflictingTracks(edges) {
  const parent = new Map();
  const members = new Map();
  const observations = new Map();
  const ensure = (node) => {
    if (parent.has(node.id)) return;
    parent.set(node.id, node.id);
    members.set(node.id, new Set([node.view.index]));
    observations.set(node.id, new Map([[node.view.index, node]]));
  };
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    let current = id;
    while (parent.get(current) !== current) {
      const next = parent.get(current);
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const acceptedEdges = [];
  const ordered = [...edges].sort((a, b) => a.match.distance - b.match.distance);
  for (const edge of ordered) {
    ensure(edge.firstNode);
    ensure(edge.secondNode);
    const rootA = find(edge.firstNode.id);
    const rootB = find(edge.secondNode.id);
    if (rootA === rootB) {
      // A cycle edge is valuable independent pair confirmation. Both nodes
      // are already in one non-conflicting track, so retain the edge without
      // changing its observation set.
      acceptedEdges.push(edge);
      continue;
    }
    const setA = members.get(rootA);
    const setB = members.get(rootB);
    const mapA = observations.get(rootA);
    const mapB = observations.get(rootB);
    let conflict = false;
    for (const [viewIndex, node] of mapB) {
      const existing = mapA.get(viewIndex);
      if (existing && existing.id !== node.id) { conflict = true; break; }
    }
    if (conflict) continue;
    parent.set(rootB, rootA);
    for (const viewIndex of setB) setA.add(viewIndex);
    for (const [viewIndex, node] of mapB) mapA.set(viewIndex, node);
    acceptedEdges.push(edge);
  }

  const tracks = new Map();
  for (const edge of acceptedEdges) {
    const root = find(edge.firstNode.id);
    if (!tracks.has(root)) tracks.set(root, { observations: new Map(observations.get(root)), edges: [] });
    tracks.get(root).edges.push(edge);
  }
  return [...tracks.values()].filter((track) => track.observations.size >= 3);
}

function buildTurntableDepthMap(view, samples, options = {}) {
  const { width, height, mask } = view;
  const length = width * height;
  const radius = clamp(Math.floor(options.densifyRadius ?? 8), 3, 14);
  const weightedDepth = new Float32Array(length);
  const totalWeight = new Float32Array(length);
  const counts = new Uint8Array(length);
  const minimum = new Float32Array(length);
  const maximum = new Float32Array(length);
  const triangulatedPixels = new Uint8Array(length);
  minimum.fill(Infinity);
  maximum.fill(-Infinity);
  let triangulatedTriangleCount = 0;
  let triangulatedPixelCount = 0;

  const addDepth = (index, depth, weight, isTriangle = false) => {
    if (!mask[index] || !(weight > 0) || !Number.isFinite(depth)) return false;
    weightedDepth[index] += depth * weight;
    totalWeight[index] += weight;
    counts[index] = Math.min(255, counts[index] + 1);
    minimum[index] = Math.min(minimum[index], depth);
    maximum[index] = Math.max(maximum[index], depth);
    if (isTriangle && !triangulatedPixels[index]) {
      triangulatedPixels[index] = 1;
      triangulatedPixelCount += 1;
    }
    return true;
  };

  // Pair AND appearance-region local: no triangle can connect features from
  // unrelated camera pairs or different coarse color/height regions.
  const groups = new Map();
  for (const sample of samples) {
    const correspondenceKey = sample.partTrackId
      ? `part:${sample.partTrackId}`
      : `${sample.partKey || 'unknown'}|region:${Number.isInteger(sample.regionId) ? sample.regionId : -1}`;
    const key = `${sample.pairKey || 'legacy'}|${correspondenceKey}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  const coveredSamples = new Set();
  for (const group of groups.values()) {
    const triangles = triangulateLocalDepthSamples(group, {
      maximumEdge: options.maximumTriangleEdge ?? 64,
      maximumDepthSpread: options.maximumTriangleDepthSpread ?? 0.35
    });
    for (const triangle of triangles) {
      const [a, b, c] = triangle.map((index) => group[index]);
      const denominator = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
      if (Math.abs(denominator) < 1e-6) continue;
      const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
      const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));
      const confidence = (a.confidence + b.confidence + c.confidence) / 3;
      let rasterized = false;
      for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) {
          const px = x + 0.5; const py = y + 0.5;
          const wa = ((b.y - c.y) * (px - c.x) + (c.x - b.x) * (py - c.y)) / denominator;
          const wb = ((c.y - a.y) * (px - c.x) + (a.x - c.x) * (py - c.y)) / denominator;
          const wc = 1 - wa - wb;
          if (wa < -0.015 || wb < -0.015 || wc < -0.015) continue;
          const depth = wa * a.depth + wb * b.depth + wc * c.depth;
          const weight = confidence / (1 + (Math.abs(wa) + Math.abs(wb) + Math.abs(wc) - 1) * 2);
          if (addDepth(y * width + x, depth, weight, true)) rasterized = true;
        }
      }
      if (rasterized) {
        triangulatedTriangleCount += 1;
        coveredSamples.add(a);
        coveredSamples.add(b);
        coveredSamples.add(c);
      }
    }
  }

  // Untriangulated globally confirmed landmarks receive only small patches.
  for (const sample of samples) {
    if (coveredSamples.has(sample)) continue;
    const centerX = Math.round(sample.x);
    const centerY = Math.round(sample.y);
    for (let dy = -radius; dy <= radius; dy += 1) {
      const y = centerY + dy;
      if (y < 0 || y >= height) continue;
      for (let dx = -radius; dx <= radius; dx += 1) {
        const distanceSquared = dx * dx + dy * dy;
        if (distanceSquared > radius * radius) continue;
        const x = centerX + dx;
        if (x < 0 || x >= width) continue;
        const weight = sample.confidence / (1 + distanceSquared * 0.16);
        addDepth(y * width + x, sample.depth, weight);
      }
    }
  }

  const depth = new Float32Array(length);
  const valid = new Uint8Array(length);
  const maskArea = mask.reduce((sum, value) => sum + (value ? 1 : 0), 0);
  const maximumSpread = Number(options.maximumLocalDepthSpread ?? 0.20);
  let densePixelCount = 0;
  for (let index = 0; index < length; index += 1) {
    if (counts[index] < 1 || totalWeight[index] < 0.10) continue;
    const value = weightedDepth[index] / totalWeight[index];
    const spread = maximum[index] - minimum[index];
    if (!Number.isFinite(value) || spread > Math.max(maximumSpread, Math.abs(value) * 0.18)) continue;
    depth[index] = value;
    valid[index] = 1;
    densePixelCount += 1;
  }

  const minimumDensePixels = Math.max(32, Math.floor(maskArea * 0.001));
  if (densePixelCount < minimumDensePixels) return null;
  return {
    viewIndex: view.index,
    angleDegrees: wrapDegrees(view.angleDegrees),
    width,
    height,
    bounds: boundsFor(view),
    depth,
    valid,
    sampleCount: samples.length,
    densePixelCount,
    triangulatedTriangleCount,
    triangulatedPixelCount,
    nearIsMaximum: true,
    margin: clamp(Number(options.margin ?? 0.045), 0.015, 0.12)
  };
}

function makeFallback(reason, stats = {}) {
  return {
    active: false,
    mode: 'orthographic-turntable',
    reason,
    maps: [],
    sampleCount: 0,
    densePixelCount: 0,
    supportedViewCount: 0,
    ...stats
  };
}

/** Fuse pair candidates only after a shared 3+ view track passes global fitting. */
export async function estimateTurntableDepthFusion(views, dimensions, options = {}) {
  if (!Array.isArray(views) || views.length < 3 || !dimensions) {
    return makeFallback('At least three real turntable views are required for orthographic depth fusion.');
  }
  const usableViews = views.filter((view) => Number.isFinite(Number(view.angleDegrees)) && !view.mirrored);
  if (usableViews.length < 3) {
    return makeFallback('At least three genuine, direction-assigned views are required. Synthetic mirrored views cannot supply independent depth.');
  }

  let featureSets = options.featuresByView;
  if (!Array.isArray(featureSets) || featureSets.length !== views.length) {
    featureSets = [];
    for (let index = 0; index < views.length; index += 1) {
      const features = detectBriefFeatures(views[index], {
        maxFeatures: options.maxFeatures ?? 360,
        maxSide: options.maxSide ?? 256,
        threshold: options.featureThreshold ?? 12
      });
      featureSets.push(features);
      options.onProgress?.({
        overall: (index + 1) / views.length,
        message: `Finding part-consistent turntable landmarks in view ${index + 1} of ${views.length}…`
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const pairs = [];
  // Segment genuine views and balance the feature budget across components.
  const partRegions = new Map();
  const balancedFeatureSets = new Map();
  let segmentedRegionCount = 0;
  let regionBoundaryPixelCount = 0;
  for (let regionIndex = 0; regionIndex < usableViews.length; regionIndex += 1) {
    const view = usableViews[regionIndex];
    const regionMap = buildPartRegionMap(view, {
      maxSide: options.partRegionOptions?.maxSide ?? 192,
      scaleThreshold: options.partRegionOptions?.scaleThreshold ?? 22,
      minimumRegionSize: options.partRegionOptions?.minimumRegionSize ?? 8
    });
    partRegions.set(view.index, regionMap);
    segmentedRegionCount += regionMap.regionCount;
    regionBoundaryPixelCount += regionMap.boundaryPixelCount;
    balancedFeatureSets.set(view.index, balanceFeaturesByPartRegions(
      featureSets[view.index] || [], regionMap, options.maxFeatures ?? 480
    ));
    options.onProgress?.({
      overall: (regionIndex + 1) / usableViews.length,
      message: 'Segmenting view ' + (regionIndex + 1) + ' of ' + usableViews.length + ' into edge-bounded parts and balancing landmarks…'
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const partSegmentationStats = {
    segmentedViewCount: partRegions.size,
    segmentedRegionCount,
    boundaryPixelCount: regionBoundaryPixelCount,
    featureCounts: usableViews.map((view) => ({
      angleDegrees: view.angleDegrees,
      detected: (featureSets[view.index] || []).length,
      balanced: (balancedFeatureSets.get(view.index) || []).length
    }))
  };

  for (let first = 0; first < usableViews.length; first += 1) {
    for (let second = first + 1; second < usableViews.length; second += 1) {
      const a = usableViews[first];
      const b = usableViews[second];
      const gap = angleGap(a.angleDegrees, b.angleDegrees);
      if (gap < 35 || gap > 145) continue;
      pairs.push({ a, b, gap });
    }
  }
  if (pairs.length < 2) {
    return makeFallback('Not enough non-opposed genuine view pairs are available for turntable depth matching.', {
      candidatePairCount: pairs.length,
      partRegionDiagnostics: { ...partSegmentationStats, partTrackCount: 0, trackedRegionCount: 0 }
    });
  }

  const pairEdges = [];
  const pairDiagnostics = [];
  let appearanceRejectedMatchCount = 0;
  for (let pairIndex = 0; pairIndex < pairs.length; pairIndex += 1) {
    const { a, b, gap } = pairs[pairIndex];
    const firstFeatures = balancedFeatureSets.get(a.index) || [];
    const secondFeatures = balancedFeatureSets.get(b.index) || [];
    const matching = matchPartAwareFeatures(firstFeatures, secondFeatures, a, b, options.matchOptions);
    const matches = matching.matches;
    for (const match of matches) {
      match.firstRegionId = Number.isInteger(match.first.regionId) ? match.first.regionId : -1;
      match.secondRegionId = Number.isInteger(match.second.regionId) ? match.second.regionId : -1;
    }
    appearanceRejectedMatchCount += matching.appearanceRejectedCount;
    const pairKey = `${a.index}:${b.index}`;
    let candidateMatches = 0;
    for (const match of matches) {
      const triangulated = triangulateTurntableFeatureMatch(match.first, match.second, a, b);
      if (!triangulated || triangulated.verticalError > Number(options.maximumVerticalError ?? 0.04)) continue;
      if (!pointInsideAllSilhouettes(triangulated.point, usableViews)) continue;
      pairEdges.push({
        firstNode: { id: `${a.index}:${match.firstIndex}`, view: a, featureIndex: match.firstIndex, feature: match.first, regionId: match.firstRegionId },
        secondNode: { id: `${b.index}:${match.secondIndex}`, view: b, featureIndex: match.secondIndex, feature: match.second, regionId: match.secondRegionId },
        pairKey,
        match,
        initialPoint: triangulated.point
      });
      candidateMatches += 1;
    }
    pairDiagnostics.push({
      fromAngle: a.angleDegrees,
      toAngle: b.angleDegrees,
      angularGapDegrees: gap,
      descriptorMatches: matches.length,
      appearanceRejectedMatches: matching.appearanceRejectedCount,
      candidateMatches,
      sharedTrackMatches: 0,
      acceptedDepthSamples: 0,
      accepted: false
    });
    options.onProgress?.({
      overall: (pairIndex + 1) / pairs.length,
      message: `Checking appearance-consistent landmarks between ${a.angleDegrees}° and ${b.angleDegrees}° views…`
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const minimumPairMatches = clamp(Math.floor(options.minimumPairMatches ?? 6), 5, 120);
  const candidateTracks = createNonConflictingTracks(pairEdges);
  const cameraAngleCalibration = optimizeTurntableAzimuths(candidateTracks, usableViews, options.cameraCalibrationOptions);
  const calibratedAngleByView = cameraAngleCalibration.cameraAngles;
  const calibratedViews = usableViews.map((view) => ({
    ...view,
    angleDegrees: calibratedAngleByView.get(view.index) ?? view.angleDegrees
  }));
  for (let index = 0; index < pairDiagnostics.length; index += 1) {
    const pair = pairs[index];
    pairDiagnostics[index].calibratedFromAngle = calibratedAngleByView.get(pair.a.index) ?? pair.a.angleDegrees;
    pairDiagnostics[index].calibratedToAngle = calibratedAngleByView.get(pair.b.index) ?? pair.b.angleDegrees;
  }
  // Edges that participate in a 3+ view candidate remain governed by the
  // stricter global fitter, even when that candidate later fails validation.
  // Only genuinely pair-local correspondences can use the guarded 2-view path.
  const multiViewCandidateEdges = new Set(candidateTracks.flatMap((track) => track.edges));
  const pairwiseCandidatesByPair = new Map();
  for (const edge of pairEdges) {
    if (multiViewCandidateEdges.has(edge)) continue;
    if ((Number(edge.match.confidence) || 0) < Number(options.minimumPairwiseConfidence ?? 0.32)) continue;
    if (edge.firstNode.regionId < 0 || edge.secondNode.regionId < 0) continue;
    if (!pairwiseCandidatesByPair.has(edge.pairKey)) pairwiseCandidatesByPair.set(edge.pairKey, []);
    pairwiseCandidatesByPair.get(edge.pairKey).push(edge);
  }
  const pairwiseEdgesByPair = new Map();
  const pairwiseGroupMinimum = clamp(Math.floor(options.minimumPairwiseRegionMatches ?? minimumPairMatches), 5, 120);
  for (const [pairKey, candidates] of pairwiseCandidatesByPair) {
    const groups = new Map();
    for (const edge of candidates) {
      const key = `${edge.match.partKey || 'unknown'}|${edge.firstNode.regionId}|${edge.secondNode.regionId}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(edge);
    }
    const accepted = [];
    for (const group of groups.values()) {
      if (group.length < pairwiseGroupMinimum) continue;
      const firstView = group[0].firstNode.view;
      const samples = group.map((edge) => ({
        x: edge.firstNode.feature.x,
        y: edge.firstNode.feature.y,
        depth: -edge.initialPoint[0] * Math.sin(radians(firstView.angleDegrees))
          + edge.initialPoint[2] * Math.cos(radians(firstView.angleDegrees)),
        confidence: edge.match.confidence
      }));
      const triangles = triangulateLocalDepthSamples(samples, {
        maximumEdge: options.mapOptions?.maximumTriangleEdge ?? 64,
        maximumDepthSpread: options.mapOptions?.maximumTriangleDepthSpread ?? 0.35
      });
      // A set of isolated points is not a surface. Require more than one
      // bounded local triangle before the pair can contribute depth.
      if (triangles.length >= 2) accepted.push(...group);
    }
    if (accepted.length >= minimumPairMatches) pairwiseEdgesByPair.set(pairKey, accepted);
  }

  const maximumTrackError = clamp(Number(options.maximumTrackReprojectionPixels ?? 5.5), 1, 16);
  const maximumTrackVerticalSpread = clamp(Number(options.maximumTrackVerticalSpread ?? 0.045), 0.008, 0.12);
  const validTracks = [];
  let reprojectionErrorSum = 0;
  for (const track of candidateTracks) {
    const observations = [...track.observations.values()].map((node) => ({ feature: node.feature, view: node.view }));
    const fitted = fitOrthographicLandmarkTrack(observations, { cameraAngles: calibratedAngleByView });
    if (!fitted || fitted.maximumReprojectionPixels > maximumTrackError
      || fitted.verticalSpread > maximumTrackVerticalSpread
      || !pointInsideAllSilhouettes(fitted.point, calibratedViews)) continue;
    const regionCounts = new Map();
    for (const edge of track.edges) {
      const key = edge.match.partKey || 'unknown';
      regionCounts.set(key, (regionCounts.get(key) || 0) + 1);
    }
    const dominantRegion = [...regionCounts].sort((a, b) => b[1] - a[1])[0];
    const partKey = dominantRegion?.[0] || 'unknown';
    const regionConsistency = dominantRegion ? dominantRegion[1] / Math.max(1, track.edges.length) : 0;
    if (regionConsistency < clamp(Number(options.minimumPartRegionConsistency ?? 0.55), 0.5, 1)) continue;
    const meanConfidence = track.edges.reduce((sum, edge) => sum + edge.match.confidence, 0) / Math.max(1, track.edges.length);
    const trackConfidence = meanConfidence * clamp(1 - fitted.rmsReprojectionPixels / maximumTrackError, 0.25, 1);
    validTracks.push({ ...track, fitted, partKey, confidence: trackConfidence });
    reprojectionErrorSum += fitted.rmsReprojectionPixels;
  }

  // Shared region identity needs two independent 3+ view point tracks.
  const partTrackInfo = buildCrossViewPartTracks(validTracks, { minimumSharedPointTracks: 2 });

  const samplesByView = new Map(usableViews.map((view) => [view.index, []]));
  const edgesPerPair = new Map();
  for (const track of validTracks) {
    const [x, , z] = track.fitted.point;
    for (const edge of track.edges) {
      edgesPerPair.set(edge.pairKey, (edgesPerPair.get(edge.pairKey) || 0) + 1);
      for (const node of [edge.firstNode, edge.secondNode]) {
        const angle = radians(calibratedAngleByView.get(node.view.index) ?? node.view.angleDegrees);
        const depth = -x * Math.sin(angle) + z * Math.cos(angle);
        samplesByView.get(node.view.index).push({
          x: node.feature.x,
          y: node.feature.y,
          depth,
          confidence: track.confidence,
          pairKey: edge.pairKey,
          partKey: track.partKey,
          trackId: track.fitted.point.join(':'),
          regionId: Number.isInteger(node.regionId) ? node.regionId : -1,
          partTrackId: Number.isInteger(node.regionId) && node.regionId >= 0
            ? (partTrackInfo.regionTrackByNode.get(`${node.view.index}:${node.regionId}`) || null)
            : null
        });
      }
    }
  }

  // A 2-view match is not promoted to a global 3D identity. It may only add a
  // bounded local patch when the exact camera pair has enough independent,
  // region-consistent landmarks to form at least two safe triangles. The
  // existing two-camera occlusion vote and 45% volume-loss guard still apply.
  let pairwiseLocalTrackCount = 0;
  for (const [pairKey, edges] of pairwiseEdgesByPair) {
    for (const edge of edges) {
      const calibratedPoint = triangulateTurntableFeatureMatch(
        edge.firstNode.feature, edge.secondNode.feature, edge.firstNode.view, edge.secondNode.view, calibratedAngleByView
      );
      if (!calibratedPoint || calibratedPoint.verticalError > Number(options.maximumVerticalError ?? 0.04)
        || !pointInsideAllSilhouettes(calibratedPoint.point, calibratedViews)) continue;
      const [x, , z] = calibratedPoint.point;
      for (const node of [edge.firstNode, edge.secondNode]) {
        const angle = radians(calibratedAngleByView.get(node.view.index) ?? node.view.angleDegrees);
        const depth = -x * Math.sin(angle) + z * Math.cos(angle);
        samplesByView.get(node.view.index).push({
          x: node.feature.x,
          y: node.feature.y,
          depth,
          confidence: (Number(edge.match.confidence) || 0) * clamp(Number(options.pairwiseConfidenceScale ?? 0.55), 0.25, 0.8),
          pairKey,
          partKey: edge.match.partKey || 'unknown',
          trackId: `pair:${pairKey}:${edge.firstNode.featureIndex}:${edge.secondNode.featureIndex}`,
          regionId: node.regionId,
          partTrackId: null,
          pairwiseOnly: true
        });
      }
      pairwiseLocalTrackCount += 1;
    }
  }

  let acceptedPairCount = 0;
  for (let index = 0; index < pairDiagnostics.length; index += 1) {
    const diagnostic = pairDiagnostics[index];
    const pairKey = `${pairs[index].a.index}:${pairs[index].b.index}`;
    const trackMatches = edgesPerPair.get(pairKey) || 0;
    const pairwiseMatches = pairwiseEdgesByPair.get(pairKey)?.length || 0;
    diagnostic.sharedTrackMatches = trackMatches;
    diagnostic.pairwiseLocalTrackMatches = pairwiseMatches;
    diagnostic.acceptedDepthSamples = trackMatches + pairwiseMatches;
    diagnostic.accepted = diagnostic.acceptedDepthSamples >= minimumPairMatches;
    if (diagnostic.accepted) acceptedPairCount += 1;
  }

  // Drop weak camera-pair groups completely; they cannot contribute triangles
  // or point patches merely because another pair happened to be strong.
  const acceptedPairKeys = new Set();
  for (let index = 0; index < pairDiagnostics.length; index += 1) {
    if (!pairDiagnostics[index].accepted) continue;
    acceptedPairKeys.add(`${pairs[index].a.index}:${pairs[index].b.index}`);
  }
  for (const [viewIndex, samples] of samplesByView) {
    samplesByView.set(viewIndex, samples.filter((sample) => acceptedPairKeys.has(sample.pairKey)));
  }

  const maps = [];
  for (const view of calibratedViews) {
    const samples = samplesByView.get(view.index) || [];
    if (samples.length < minimumPairMatches) continue;
    const map = buildTurntableDepthMap(view, samples, options.mapOptions);
    if (map) maps.push(map);
  }
  const densePixelCount = maps.reduce((sum, map) => sum + map.densePixelCount, 0);
  const triangulatedTriangleCount = maps.reduce((sum, map) => sum + map.triangulatedTriangleCount, 0);
  const triangulatedPixelCount = maps.reduce((sum, map) => sum + map.triangulatedPixelCount, 0);
  const multiViewObservationCount = validTracks.reduce((sum, track) => sum + track.observations.size, 0);
  const partRegionCount = new Set(validTracks.map((track) => track.partKey)).size;
  const meanTrackReprojectionPixels = validTracks.length ? reprojectionErrorSum / validTracks.length : 0;
  const minimumTotalSamples = clamp(Math.floor(options.minimumTotalSamples ?? 24), 12, 400);
  const sampleCount = validTracks.length + pairwiseLocalTrackCount;
  const totalSupportedObservations = multiViewObservationCount + pairwiseLocalTrackCount;
  const pairwiseOnlyDepthSampleCount = [...samplesByView.values()].reduce(
    (sum, samples) => sum + samples.filter((sample) => sample.pairwiseOnly).length, 0
  );
  const partRegionDiagnostics = {
    method: 'edge-bounded-regions-with-global-three-view-and-guarded-pair-local-depth',
    ...partSegmentationStats,
    partTrackCount: partTrackInfo.partTrackCount,
    trackedRegionCount: partTrackInfo.trackedRegionCount,
    candidateRegionLinkCount: partTrackInfo.candidateRegionLinkCount,
    acceptedRegionLinkCount: partTrackInfo.acceptedRegionLinkCount,
    eligiblePointTrackCount: partTrackInfo.eligiblePointTrackCount,
    supportedPointTrackCount: partTrackInfo.supportedPointTrackCount,
    regionConstrainedDepthSampleCount: [...samplesByView.values()].reduce((sum, samples) => sum + samples.filter((sample) => sample.partTrackId).length, 0),
    pairwiseOnlyDepthSampleCount,
    pairwiseLocalTrackCount,
    minimumSharedPointTracks: partTrackInfo.minimumSharedPointTracks
  };
  if (acceptedPairCount < 2 || maps.length < 3 || totalSupportedObservations < minimumTotalSamples) {
    const bestPairs = pairDiagnostics.map((pair) =>
      `${pair.fromAngle}°→${pair.toAngle}°: ${pair.sharedTrackMatches} shared tracks`
    ).join('; ');
    return makeFallback(
      `Not enough supported depth evidence survived local triangulation, cross-view checks, and silhouette containment. Three-view shared identities and guarded two-view local patches are reported separately. ${bestPairs || 'No usable adjacent pairs were found.'}`,
      {
        candidatePairCount: pairs.length,
        acceptedPairCount,
        sampleCount,
        sharedTrackCount: validTracks.length,
        pairwiseLocalTrackCount,
        pairwiseOnlyDepthSampleCount,
        multiViewObservationCount,
        partRegionCount,
        appearanceRejectedMatchCount,
        meanTrackReprojectionPixels,
        supportedViewCount: maps.length,
        densePixelCount,
        triangulatedTriangleCount,
        triangulatedPixelCount,
        pairDiagnostics,
        partRegionDiagnostics,
        cameraAngleCalibration: { ...cameraAngleCalibration, cameraAngles: undefined }
      }
    );
  }

  return {
    active: true,
    mode: 'orthographic-turntable',
    reason: 'Global 3+ view tracks constrain shared region identities; additional two-view matches contribute only when a region-consistent camera-pair group forms multiple bounded local triangles and passes the shared volume safety checks.',
    maps,
    dimensions,
    sampleCount,
    sharedTrackCount: validTracks.length,
    pairwiseLocalTrackCount,
    pairwiseOnlyDepthSampleCount,
    multiViewObservationCount,
    partRegionCount,
    appearanceRejectedMatchCount,
    meanTrackReprojectionPixels,
    densePixelCount,
    supportedViewCount: maps.length,
    candidatePairCount: pairs.length,
    acceptedPairCount,
    pairDiagnostics,
    partRegionDiagnostics,
    cameraAngleCalibration: { ...cameraAngleCalibration, cameraAngles: undefined },
    // Local Delaunay is always camera-pair and image-region bounded. Only
    // shared semantic-free region IDs require the stricter 3+ view point tracks.
    supportMode: triangulatedTriangleCount ? 'pair-local-delaunay-depth-surface' : 'localized-triangulated-landmark-patches',
    correspondenceMode: 'global-three-view-identities-plus-guarded-two-view-local-depth',
    triangulatedTriangleCount,
    triangulatedPixelCount,
    minimumPairMatches
  };
}

/**
 * Identify candidate free-space voxels in front of a locally supported visible
 * surface. Voxels behind that first-visible sample are interior or unobserved;
 * they are not evidence of empty space and must remain in the solid volume.
 */
export function isVoxelInFrontOfTurntableDepth(point, depthFusion) {
  if (!depthFusion?.active || depthFusion.mode !== 'orthographic-turntable'
    || !Array.isArray(depthFusion.maps) || !depthFusion.dimensions) return false;
  const halfHeight = Math.max(1e-8, depthFusion.dimensions.height * 0.5);
  const heightNormalizedPoint = point.map((value) => value / halfHeight);
  let occlusionVotes = 0;
  const votingViews = new Set();
  for (const map of depthFusion.maps) {
    if (votingViews.has(map.viewIndex)) continue;
    const projected = projectHeightNormalizedPoint(heightNormalizedPoint, map);
    if (!projected) continue;
    const pixelX = Math.round(projected.x);
    const pixelY = Math.round(projected.y);
    if (pixelX < 0 || pixelX >= map.width || pixelY < 0 || pixelY >= map.height) continue;
    const index = pixelY * map.width + pixelX;
    if (!map.valid[index]) continue;
    votingViews.add(map.viewIndex);
    // The map stores the first visible surface along this camera ray. Space
    // nearer to the camera than that surface is observed free space; space
    // behind it belongs to the solid interior or remains unknown.
    const inFrontOfSurface = map.nearIsMaximum
      ? projected.depth > map.depth[index] + map.margin
      : projected.depth < map.depth[index] - map.margin;
    if (inFrontOfSurface) occlusionVotes += 1;
  }
  // One map cannot punch a hole: two independent genuine cameras must agree
  // that this voxel lies in front of their measured surfaces.
  return occlusionVotes >= 2;
}

/** @deprecated Use isVoxelInFrontOfTurntableDepth; retained for compatibility. */
export function isVoxelOccludedByTurntableDepth(point, depthFusion) {
  return isVoxelInFrontOfTurntableDepth(point, depthFusion);
}
