/**
 * Deterministic, browser-only component-profile template fitting.
 *
 * This v0.7.1 experiment builds a contour-fitted parametric humanoid proxy from
 * measured silhouette sections. Each major component has its own loft so a
 * single global ellipse cannot merge the torso, arms, skirt/garment, and legs.
 * It is intentionally not a semantic recognizer, skeletal rig, UV system, or
 * replacement for observed multi-view geometry.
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

/** Register each view to a robust mid-body centerline rather than bbox center. */
function estimateViewCenterline(view) {
  const { bounds } = view;
  const rows = [];
  const first = bounds.minY + bounds.height * 0.30;
  const last = bounds.minY + bounds.height * 0.72;
  const step = Math.max(1, Math.floor(bounds.height / 48));
  const bboxCenter = Number.isFinite(bounds.centerX) ? bounds.centerX : (bounds.minX + bounds.maxX) * 0.5;
  for (let y = first; y <= last; y += step) {
    const runs = scanRuns(view, y);
    if (!runs.length) continue;
    const central = runs.find((run) => run.left <= bboxCenter && run.right >= bboxCenter)
      || [...runs].sort((a, b) => Math.abs(a.center - bboxCenter) - Math.abs(b.center - bboxCenter))[0];
    rows.push(central.center);
  }
  return median(rows.length ? rows : [bboxCenter]);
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
      outerHalf: Math.max(centralHalf, outerHalf)
    });
  }
  if (!samples.length) return null;
  return {
    centralHalf: median(samples.map((item) => item.centralHalf)),
    outerHalf: median(samples.map((item) => item.outerHalf)),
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
  return {
    arms,
    legs,
    sampleCount,
    supportedArmSamples: arms.left.supportedSamples + arms.right.supportedSamples,
    supportedLegSamples: legs.left.supportedSamples + legs.right.supportedSamples,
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

/**
 * Measure normalized front/side/diagonal profiles. Profile radii are expressed
 * in units of target character height, so all camera directions share scale.
 */
export function fitTemplateProfiles(inputViews, options = {}) {
  const views = (Array.isArray(inputViews) ? inputViews : []).filter(validView);
  if (views.length < 3) {
    throw new Error('Template fitting needs at least three genuine, non-duplicate directional photos.');
  }
  const targetHeight = clamp(Number(options.targetHeight) || 1.8, 0.5, 4);
  const sampleCount = clamp(Math.floor(Number(options.profileSamples) || 60), 24, 72);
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
    for (const view of registered) {
      const measurement = measureAt(view, view.templateCenterX, t);
      if (!measurement) continue;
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
    }
    const central = solveEllipseRadius(centralObservations);
    const outer = solveEllipseRadius(outerObservations);
    if (central.conditioned) conditionedSections += 1;
    profiles.push({
      t,
      width: clamp(central.rx, 0.012, targetHeight * 0.48),
      depth: clamp(central.rz, 0.012, targetHeight * 0.42),
      outerWidth: clamp(Math.max(central.rx, outer.rx), 0.012, targetHeight * 0.49),
      outerDepth: clamp(Math.max(central.rz, outer.rz), 0.012, targetHeight * 0.44)
    });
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

  return {
    profiles,
    views: registered,
    targetHeight,
    sampleCount,
    conditionedSections,
    realViewCount: registered.length,
    contourTracks,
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
  for (const key of ['width', 'depth', 'outerWidth', 'outerDepth']) {
    output[key] = profiles[low][key] * (1 - amount) + profiles[high][key] * amount;
  }
  return output;
}

function makeGeometryBuilder() {
  const positions = [];
  const indices = [];
  const normalSums = [];
  const componentNames = [];
  const componentRanges = [];

  const addVertex = (x, y, z) => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    normalSums.push(0, 0, 0);
    return index;
  };
  const addTriangle = (a, b, c, expected) => {
    const pa = positions.slice(a * 3, a * 3 + 3);
    const pb = positions.slice(b * 3, b * 3 + 3);
    const pc = positions.slice(c * 3, c * 3 + 3);
    const ab = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
    const ac = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    let normal = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0]
    ];
    if (normal[0] * expected[0] + normal[1] * expected[1] + normal[2] * expected[2] < 0) {
      [b, c] = [c, b];
      normal = normal.map((value) => -value);
    }
    if (Math.hypot(...normal) < 1e-12) return;
    indices.push(a, b, c);
    for (const vertex of [a, b, c]) {
      normalSums[vertex * 3] += normal[0];
      normalSums[vertex * 3 + 1] += normal[1];
      normalSums[vertex * 3 + 2] += normal[2];
    }
  };

  const addLoft = (name, section, samples = 18, segments = 24) => {
    const vertexStart = positions.length / 3;
    const indexStart = indices.length;
    const rings = [];
    const start = section.start;
    const end = section.end;
    for (let row = 0; row < samples; row += 1) {
      const t = start + (end - start) * row / (samples - 1);
      const p = profileAt(section.profiles, t);
      const rx = Math.max(0.004, section.rx(p, t));
      const rz = Math.max(0.004, section.rz(p, t));
      const cx = section.cx ? section.cx(p, t) : 0;
      const cz = section.cz ? section.cz(p, t) : 0;
      const y = (0.5 - t) * section.height;
      const ring = [];
      for (let segment = 0; segment < segments; segment += 1) {
        const angle = segment / segments * Math.PI * 2;
        ring.push(addVertex(cx + Math.cos(angle) * rx, y, cz + Math.sin(angle) * rz));
      }
      rings.push({ ring, cx, cz, y });
    }

    const topCenter = addVertex(rings[0].cx, rings[0].y + 0.0001, rings[0].cz);
    const bottomCenter = addVertex(rings[rings.length - 1].cx, rings[rings.length - 1].y - 0.0001, rings[rings.length - 1].cz);
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const angle = (segment + 0.5) / segments * Math.PI * 2;
      addTriangle(topCenter, rings[0].ring[next], rings[0].ring[segment], [0, 1, 0]);
      addTriangle(bottomCenter, rings[rings.length - 1].ring[segment], rings[rings.length - 1].ring[next], [0, -1, 0]);
      for (let row = 0; row < rings.length - 1; row += 1) {
        const a = rings[row].ring[segment];
        const b = rings[row].ring[next];
        const c = rings[row + 1].ring[segment];
        const d = rings[row + 1].ring[next];
        const radial = [Math.cos(angle), 0, Math.sin(angle)];
        addTriangle(a, b, c, radial);
        addTriangle(b, d, c, radial);
      }
    }
    componentNames.push(name);
    componentRanges.push({
      name,
      vertexStart,
      vertexCount: positions.length / 3 - vertexStart,
      indexStart,
      triangleCount: (indices.length - indexStart) / 3
    });
  };

  const addEllipsoid = (name, center, radii, latitudeSegments = 12, longitudeSegments = 28) => {
    const vertexStart = positions.length / 3;
    const indexStart = indices.length;
    const [cx, cy, cz] = center;
    const [rx, ry, rz] = radii;
    const top = addVertex(cx, cy + ry, cz);
    const bottom = addVertex(cx, cy - ry, cz);
    const rings = [];
    for (let latitude = 1; latitude < latitudeSegments; latitude += 1) {
      const polar = latitude / latitudeSegments * Math.PI;
      const ring = [];
      for (let longitude = 0; longitude < longitudeSegments; longitude += 1) {
        const angle = longitude / longitudeSegments * Math.PI * 2;
        ring.push(addVertex(
          cx + Math.sin(polar) * Math.cos(angle) * rx,
          cy + Math.cos(polar) * ry,
          cz + Math.sin(polar) * Math.sin(angle) * rz
        ));
      }
      rings.push(ring);
    }
    for (let segment = 0; segment < longitudeSegments; segment += 1) {
      const next = (segment + 1) % longitudeSegments;
      addTriangle(top, rings[0][next], rings[0][segment], [0, 1, 0]);
      addTriangle(bottom, rings[rings.length - 1][segment], rings[rings.length - 1][next], [0, -1, 0]);
      for (let row = 0; row < rings.length - 1; row += 1) {
        const a = rings[row][segment];
        const b = rings[row][next];
        const c = rings[row + 1][segment];
        const d = rings[row + 1][next];
        const angle = (segment + 0.5) / longitudeSegments * Math.PI * 2;
        const polar = (row + 1) / latitudeSegments * Math.PI;
        const expected = [Math.sin(polar) * Math.cos(angle), Math.cos(polar), Math.sin(polar) * Math.sin(angle)];
        addTriangle(a, b, c, expected);
        addTriangle(b, d, c, expected);
      }
    }
    componentNames.push(name);
    componentRanges.push({
      name,
      vertexStart,
      vertexCount: positions.length / 3 - vertexStart,
      indexStart,
      triangleCount: (indices.length - indexStart) / 3
    });
  };

  return { positions, indices, normalSums, componentNames, componentRanges, addLoft, addEllipsoid };
}

function topologyDiagnostics(positions, indices) {
  const vertexCount = positions.length / 3;
  const edgeUse = new Map();
  let degenerateTriangleCount = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index], b = indices[index + 1], c = indices[index + 2];
    if (a === b || b === c || c === a) {
      degenerateTriangleCount += 1;
      continue;
    }
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const low = Math.min(u, v), high = Math.max(u, v);
      const key = `${low}:${high}`;
      edgeUse.set(key, (edgeUse.get(key) || 0) + 1);
    }
  }
  let boundaryEdgeCount = 0;
  let nonManifoldEdgeCount = 0;
  for (const uses of edgeUse.values()) {
    if (uses === 1) boundaryEdgeCount += 1;
    else if (uses > 2) nonManifoldEdgeCount += 1;
  }
  return {
    boundaryEdgeCount,
    nonManifoldEdgeCount,
    degenerateTriangleCount,
    edgeCount: edgeUse.size,
    watertight: boundaryEdgeCount === 0 && nonManifoldEdgeCount === 0 && degenerateTriangleCount === 0,
    vertexCount
  };
}

function sampleViewColor(views, position, normal, targetHeight) {
  let selected = null;
  let bestFacing = -Infinity;
  let fallback = null;
  let bestFallback = -Infinity;
  for (const view of views) {
    if (!(view.pixels instanceof Uint8ClampedArray) && !(view.pixels instanceof Uint8Array)) continue;
    if (view.pixels.length !== view.width * view.height * 4) continue;
    const angle = view.angleDegrees * Math.PI / 180;
    const direction = [Math.sin(angle), 0, Math.cos(angle)];
    const facing = normal[0] * direction[0] + normal[2] * direction[2];
    const screenX = position[0] * Math.cos(angle) - position[2] * Math.sin(angle);
    const pixelScale = view.bounds.height / targetHeight;
    const px = Math.round(view.templateCenterX + screenX * pixelScale);
    const py = Math.round(view.bounds.minY + (0.5 - position[1] / targetHeight) * view.bounds.height);
    let pixel = -1;
    let bestDistance = Infinity;
    for (let oy = -3; oy <= 3; oy += 1) {
      for (let ox = -3; ox <= 3; ox += 1) {
        const distance = ox * ox + oy * oy;
        if (distance > 9 || distance >= bestDistance) continue;
        const x = px + ox, y = py + oy;
        if (x < 0 || x >= view.width || y < 0 || y >= view.height) continue;
        const candidate = y * view.width + x;
        if (!view.mask[candidate]) continue;
        pixel = candidate;
        bestDistance = distance;
      }
    }
    if (pixel < 0) continue;
    const score = Math.max(-1, facing) + 0.0001 / (1 + bestDistance);
    if (facing > bestFacing) {
      selected = { view, pixel };
      bestFacing = facing;
    }
    const cardinalPreference = Math.min(
      Math.abs(view.angleDegrees),
      Math.abs(view.angleDegrees - 180),
      Math.abs(view.angleDegrees - 360)
    );
    const fallbackScore = (1 - cardinalPreference / 180) + 0.0001 / (1 + bestDistance);
    if (fallbackScore > bestFallback) {
      fallback = { view, pixel };
      bestFallback = fallbackScore;
    }
    void score;
  }
  const sample = selected && bestFacing > 0.02 ? selected : fallback;
  if (!sample) return null;
  const offset = sample.pixel * 4;
  return [
    sample.view.pixels[offset] / 255,
    sample.view.pixels[offset + 1] / 255,
    sample.view.pixels[offset + 2] / 255
  ];
}

/**
 * Create a part-separated parametric humanoid proxy. The existing visual-hull
 * path remains the default and is not modified by this experiment.
 */
export async function reconstructTemplateGuidedMesh(inputViews, options = {}) {
  if (typeof options.onProgress === 'function') {
    options.onProgress({ stage: 'carve', stageProgress: 0.08, overall: 12,
      message: 'Measuring genuine front, side, and diagonal silhouette profiles…' });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
  const fitted = fitTemplateProfiles(inputViews, options);
  const { profiles, views, targetHeight, dimensions } = fitted;
  if (typeof options.onProgress === 'function') {
    options.onProgress({ stage: 'carve', stageProgress: 0.78, overall: 66,
      message: `Fitting ${fitted.sampleCount} shared height sections across ${fitted.realViewCount} genuine views…` });
  }
  const builder = makeGeometryBuilder();
  const profileRange = {
    profiles,
    height: targetHeight
  };

  const add = (name, start, end, rx, rz, cx = null, cz = null, samples = 32, segments = 36) => {
    builder.addLoft(name, {
      ...profileRange,
      start,
      end,
      rx,
      rz,
      ...(cx ? { cx } : {}),
      ...(cz ? { cz } : {})
    }, samples, segments);
  };

  const tracks = fitted.contourTracks;
  const bodyTransition = (t) => {
    const value = clamp((t - 0.355) / 0.105, 0, 1);
    return value * value * (3 - 2 * value);
  };
  const bodyWidth = (p, t) => p.width * (0.90 * (1 - bodyTransition(t)) + 1.04 * bodyTransition(t));
  const bodyDepth = (p, t) => p.depth * (0.86 * (1 - bodyTransition(t)) + 1.04 * bodyTransition(t));

  // Head and neck are sampled more densely so projected face/hair colors do
  // not have to stretch across the coarse head proxy used in v0.7.0.
  add('head-hair-envelope', 0.015, 0.285,
    (p, t) => p.width * (t < 0.08 ? 0.88 : t > 0.235 ? 0.91 : 1.02),
    (p) => p.depth * 1.02,
    null, null, 40, 52);
  add('neck', 0.205, 0.295,
    (p) => Math.max(0.026, Math.min(p.width * 0.27, 0.064)),
    (p) => Math.max(0.025, Math.min(p.depth * 0.32, 0.058)),
    null, null, 16, 32);

  // A shallow front face volume sits slightly proud of the hair envelope. Its
  // denser sampling lets vertex projection retain more of the supplied eyes,
  // nose, and mouth colors without pretending to perform semantic detection.
  const faceProfile = profileAt(profiles, 0.155);
  builder.addEllipsoid('face-core',
    [0, (0.5 - 0.155) * targetHeight, Math.max(0.045, faceProfile.depth * 0.68)],
    [Math.max(0.045, faceProfile.width * 0.72), targetHeight * 0.062,
      Math.max(0.045, faceProfile.depth * 0.50)],
    20, 44);

  // One continuous loft runs from the jacket shoulders through the waist and
  // into the flared skirt. This removes the exposed overlapping cap ring that
  // made the v0.7.0 torso/garment junction look like a separate bulb.
  add('continuous-torso-and-garment', 0.245, 0.60,
    bodyWidth,
    bodyDepth,
    null, null, 58, 52);

  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? -1 : 1;
    const armTrack = tracks.arms[side];
    add(`${side}-arm`, 0.29, 0.605,
      (p, t) => sampleContourTrack(armTrack, t, 'radiusX') || Math.max(0.018, p.width * 0.11),
      (p) => Math.max(0.018, p.depth * 0.20),
      (p, t) => {
        const measured = sampleContourTrack(armTrack, t, 'centerX');
        return armTrack.supportedSamples >= 4 ? measured : sign * (p.width * 0.90);
      },
      null, 34, 32);

    const legTrack = tracks.legs[side];
    add(`${side}-leg`, 0.585, 0.988,
      (p, t) => sampleContourTrack(legTrack, t, 'radiusX') || Math.max(0.018, p.outerWidth * 0.22),
      (p) => Math.max(0.024, p.depth * 0.34),
      (p, t) => {
        const measured = sampleContourTrack(legTrack, t, 'centerX');
        return legTrack.supportedSamples >= 4 ? measured : sign * p.outerWidth * 0.46;
      },
      null, 34, 32);

    const handX = armTrack.supportedSamples >= 4
      ? sampleContourTrack(armTrack, 0.60, 'centerX')
      : sign * 0.20;
    const legX = legTrack.supportedSamples >= 4
      ? sampleContourTrack(legTrack, 0.988, 'centerX')
      : sign * 0.075;
    builder.addEllipsoid(`${side}-hand`, [handX, (0.5 - 0.612) * targetHeight, 0.005],
      [0.031, 0.048, 0.026], 12, 24);
    builder.addEllipsoid(`${side}-shoe`, [legX, (0.5 - 0.982) * targetHeight, 0.045],
      [0.052, 0.034, 0.091], 12, 28);
  }

  if (typeof options.onProgress === 'function') {
    options.onProgress({
      stage: 'mesh',
      stageProgress: 0.52,
      overall: 84,
      message: 'Building contour-traced arms and legs, a continuous torso/skirt, hands, and shoes…'
    });
  }
  await new Promise((resolve) => setTimeout(resolve, 0));

  const vertexCount = builder.positions.length / 3;
  const positions = new Float32Array(builder.positions);
  const indices = new Uint32Array(builder.indices);
  const normals = new Float32Array(builder.normalSums.length);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const length = Math.hypot(
      builder.normalSums[offset],
      builder.normalSums[offset + 1],
      builder.normalSums[offset + 2]
    ) || 1;
    normals[offset] = builder.normalSums[offset] / length;
    normals[offset + 1] = builder.normalSums[offset + 1] / length;
    normals[offset + 2] = builder.normalSums[offset + 2] / length;
  }

  const colors = new Float32Array(positions.length);
  let sampledColorVertexCount = 0;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const position = [positions[offset], positions[offset + 1], positions[offset + 2]];
    const normal = [normals[offset], normals[offset + 1], normals[offset + 2]];
    const sampled = sampleViewColor(views, position, normal, targetHeight);
    const color = sampled || [0.62, 0.66, 0.72];
    colors[offset] = color[0];
    colors[offset + 1] = color[1];
    colors[offset + 2] = color[2];
    if (sampled) sampledColorVertexCount += 1;
  }

  const topology = topologyDiagnostics(positions, indices);
  const colorCoverage = vertexCount ? sampledColorVertexCount / vertexCount : 0;
  if (typeof options.onProgress === 'function') {
    options.onProgress({ stage: 'mesh', stageProgress: 0.9, overall: 96,
      message: 'Projecting source-photo colors and validating component topology…' });
  }
  if (typeof options.onProgress === 'function') {
    options.onProgress({
      stage: 'complete',
      stageProgress: 1,
      overall: 100,
      message: 'Contour-fitted component proxy ready. Review every angle before treating it as final geometry.'
    });
  }

  return {
    positions,
    normals,
    colors,
    indices,
    vertexCount,
    faceCount: indices.length / 3,
    resolution: Math.max(32, Math.floor(Number(options.resolution) || 96)),
    dimensions,
    surfaceMethod: 'front-back-contour-fitted-component-lofts',
    reconstructionMethod: 'template-guided-contour-fitted-component-proxy',
    viewCount: views.length,
    effectiveViewCount: views.length,
    viewAngles: views.map((view) => view.angleDegrees),
    mirroredViews: [],
    silhouetteCleanup: [],
    depthFusion: {
      active: false,
      reason: 'The template path fits measured silhouette sections; sparse stereo depth is not fused into this experimental proxy.',
      sampleCount: 0,
      sharedTrackCount: 0,
      pairwiseLocalTrackCount: 0,
      supportedViewCount: 0,
      acceptedPairCount: 0,
      carvedVoxelCount: 0
    },
    profileFusion: {
      active: false,
      reason: 'The retired global ellipse/superellipse profile experiments remain disabled.',
      mode: 'withdrawn-experimental'
    },
    surfaceDiagnostics: {
      ...topology,
      sampledColorVertexCount,
      colorCoverage,
      depthFusionActive: false,
      templateFitActive: true
    },
    templateFit: {
      active: true,
      method: 'front-back-contour-traced-component-lofts',
      componentNames: [...builder.componentNames],
      components: builder.componentRanges.map((component) => ({ ...component })),
      realViewCount: fitted.realViewCount,
      profileSamples: fitted.sampleCount,
      conditionedSections: fitted.conditionedSections,
      contourDiagnostics: {
        genuineCardinalViews: tracks.genuineCardinalViews,
        supportedArmSamples: tracks.supportedArmSamples,
        supportedLegSamples: tracks.supportedLegSamples,
        leftArmSamples: tracks.arms.left.supportedSamples,
        rightArmSamples: tracks.arms.right.supportedSamples,
        leftLegSamples: tracks.legs.left.supportedSamples,
        rightLegSamples: tracks.legs.right.supportedSamples
      },
      isRigged: false,
      hasUVs: false,
      warning: 'Procedural contour-fitted proxy only: no licensed base mesh, skeletal rig, semantic anatomy, or UV texture atlas is included.'
    }
  };
}
