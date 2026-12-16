/**
 * Orthographic turntable depth fusion for direction-labelled reference views.
 *
 * Unlike essential-matrix stereo, this path uses Unflatten's explicit azimuths
 * and its registered silhouette projection. It is suitable only for aligned,
 * near-orthographic turntable views of the same unchanged subject. It refuses
 * uncertain matches and leaves the visual hull untouched when evidence is weak.
 */
import { detectBriefFeatures } from './camera-geometry.js?v=0.5.5';
import { imagePixelToHeightNormalizedPoint, projectHeightNormalizedPoint } from './turntable-coordinates.js?v=0.5.5';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const radians = (degrees) => degrees * Math.PI / 180;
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

function hamming(first, second) {
  let count = 0;
  for (let index = 0; index < 4; index += 1) {
    let value = first[index] ^ second[index];
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    count += (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return count;
}

function nearestAlongRows(source, target, sourceView, targetView, options = {}) {
  const verticalTolerance = clamp(Number(options.verticalTolerance ?? 0.035), 0.005, 0.12);
  const maxDistance = clamp(Number(options.maxHamming ?? 76), 8, 128);
  const ratio = clamp(Number(options.ratio ?? 0.94), 0.55, 0.995);
  const minimumGap = clamp(Number(options.minimumUniqueness ?? 4), 0, 32);
  const normalizedSource = source.map((feature) => normalizedFeature(feature, sourceView));
  const normalizedTarget = target.map((feature) => normalizedFeature(feature, targetView));

  const findNearest = (left, right, leftCoordinates, rightCoordinates) => left.map((feature, leftIndex) => {
    let best = -1;
    let bestDistance = Infinity;
    let secondDistance = Infinity;
    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      if (Math.abs(leftCoordinates[leftIndex].y - rightCoordinates[rightIndex].y) > verticalTolerance) continue;
      const distance = hamming(feature.descriptor, right[rightIndex].descriptor);
      if (distance < bestDistance) {
        secondDistance = bestDistance;
        bestDistance = distance;
        best = rightIndex;
      } else if (distance < secondDistance) {
        secondDistance = distance;
      }
    }
    const unique = best >= 0 && bestDistance <= maxDistance
      && (!Number.isFinite(secondDistance)
        || (secondDistance - bestDistance >= minimumGap && bestDistance < secondDistance * ratio));
    return { best: unique ? best : -1, distance: bestDistance, secondDistance };
  });

  const forward = findNearest(source, target, normalizedSource, normalizedTarget);
  const reverse = findNearest(target, source, normalizedTarget, normalizedSource);
  const matches = [];
  for (let index = 0; index < forward.length; index += 1) {
    const match = forward[index];
    if (match.best < 0 || reverse[match.best]?.best !== index) continue;
    matches.push({
      first: source[index],
      second: target[match.best],
      distance: match.distance,
      verticalError: Math.abs(normalizedSource[index].y - normalizedTarget[match.best].y),
      confidence: clamp(1 - match.distance / Math.max(1, maxDistance), 0.1, 1)
    });
  }
  return matches;
}

/**
 * Intersect two registered orthographic turntable rays using their known angles.
 * `x` and `z` use the same normalized coordinates as the silhouette carver.
 */
export function triangulateTurntableFeatureMatch(first, second, firstView, secondView) {
  if (!first || !second || !firstView || !secondView) return null;
  const angleA = radians(firstView.angleDegrees);
  const angleB = radians(secondView.angleDegrees);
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

function pointInsideAllSilhouettes(point, views) {
  for (const view of views) {
    const projected = projectHeightNormalizedPoint(point, view);
    if (!projected || !sampleMaskNear(view, projected.x, projected.y, 4)) return false;
  }
  return true;
}

function cardinalAngle(angleDegrees) {
  const angle = wrapDegrees(angleDegrees);
  const nearest = [0, 90, 180, 270].reduce((best, value) =>
    angleGap(angle, value) < angleGap(angle, best) ? value : best, 0);
  return angleGap(angle, nearest) <= 0.5 ? nearest : null;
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
  minimum.fill(Infinity);
  maximum.fill(-Infinity);

  for (const sample of samples) {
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
        const index = y * width + x;
        if (!mask[index]) continue;
        const weight = sample.confidence / (1 + distanceSquared * 0.16);
        weightedDepth[index] += sample.depth * weight;
        totalWeight[index] += weight;
        counts[index] = Math.min(255, counts[index] + 1);
        minimum[index] = Math.min(minimum[index], sample.depth);
        maximum[index] = Math.max(maximum[index], sample.depth);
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

  const minimumDensePixels = Math.max(100, Math.floor(maskArea * 0.002));
  if (densePixelCount < minimumDensePixels) return null;
  const angle = wrapDegrees(view.angleDegrees);
  return {
    viewIndex: view.index,
    angleDegrees: angle,
    width,
    height,
    bounds: boundsFor(view),
    depth,
    valid,
    sampleCount: samples.length,
    densePixelCount,
    // d = -x·sin(theta) + z·cos(theta) points toward the assigned camera
    // for every azimuth, so the visible surface is always the maximum d.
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

/**
 * Fuse local feature correspondences using the known turntable azimuths.
 * Only cardinal views are used in this first implementation because the
 * established projection convention is exact for 0/90/180/270 degree slots.
 */
export async function estimateTurntableDepthFusion(views, dimensions, options = {}) {
  if (!Array.isArray(views) || views.length < 3 || !dimensions) {
    return makeFallback('At least three real turntable views are required for orthographic depth fusion.');
  }
  const usableViews = views.filter((view) => cardinalAngle(view.angleDegrees) !== null && !view.mirrored);
  if (usableViews.length < 3) {
    return makeFallback('At least three genuine Front, Right, Back, or Left views are required. Synthetic mirrored views cannot supply independent depth.');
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
        message: `Finding turntable landmarks in view ${index + 1} of ${views.length}…`
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const pairs = [];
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
    return makeFallback('Not enough non-opposed cardinal view pairs are available for turntable depth matching.', {
      candidatePairCount: pairs.length
    });
  }

  const samplesByView = new Map(usableViews.map((view) => [view.index, []]));
  const pairDiagnostics = [];
  let totalSamples = 0;
  let acceptedPairCount = 0;
  // Real illustrated turntable views often produce only 7–12 reliable
  // same-height correspondences per adjacent pair. Each point is independently
  // triangulated and silhouette-validated, so 6 well-separated samples are a
  // useful local constraint; larger counts remain preferable.
  const minimumPairMatches = clamp(Math.floor(options.minimumPairMatches ?? 6), 5, 120);
  for (let pairIndex = 0; pairIndex < pairs.length; pairIndex += 1) {
    const { a, b, gap } = pairs[pairIndex];
    const firstFeatures = featureSets[a.index] || [];
    const secondFeatures = featureSets[b.index] || [];
    const matches = nearestAlongRows(firstFeatures, secondFeatures, a, b, options.matchOptions);
    let acceptedForPair = 0;
    for (const match of matches) {
      const triangulated = triangulateTurntableFeatureMatch(match.first, match.second, a, b);
      if (!triangulated || triangulated.verticalError > Number(options.maximumVerticalError ?? 0.04)) continue;
      if (!pointInsideAllSilhouettes(triangulated.point, usableViews)) continue;
      const [x, , z] = triangulated.point;
      const angleA = radians(a.angleDegrees);
      const angleB = radians(b.angleDegrees);
      const depthA = -x * Math.sin(angleA) + z * Math.cos(angleA);
      const depthB = -x * Math.sin(angleB) + z * Math.cos(angleB);
      const confidence = match.confidence * clamp(1 - triangulated.verticalError / 0.04, 0.2, 1);
      samplesByView.get(a.index).push({ x: match.first.x, y: match.first.y, depth: depthA, confidence });
      samplesByView.get(b.index).push({ x: match.second.x, y: match.second.y, depth: depthB, confidence });
      acceptedForPair += 1;
    }
    pairDiagnostics.push({
      fromAngle: a.angleDegrees,
      toAngle: b.angleDegrees,
      angularGapDegrees: gap,
      descriptorMatches: matches.length,
      acceptedDepthSamples: acceptedForPair,
      accepted: acceptedForPair >= minimumPairMatches
    });
    if (acceptedForPair >= minimumPairMatches) {
      acceptedPairCount += 1;
      totalSamples += acceptedForPair;
    } else {
      // Do not let a weak pair add a few potentially incorrect depth pixels.
      if (acceptedForPair > 0) {
        samplesByView.get(a.index).splice(-acceptedForPair);
        samplesByView.get(b.index).splice(-acceptedForPair);
      }
    }
    options.onProgress?.({
      overall: (pairIndex + 1) / pairs.length,
      message: `Matching orthographic depth between ${a.angleDegrees}° and ${b.angleDegrees}° views…`
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const maps = [];
  for (const view of usableViews) {
    const samples = samplesByView.get(view.index) || [];
    if (samples.length < minimumPairMatches) continue;
    const map = buildTurntableDepthMap(view, samples, options.mapOptions);
    if (map) maps.push(map);
  }
  const densePixelCount = maps.reduce((sum, map) => sum + map.densePixelCount, 0);
  const minimumTotalSamples = clamp(Math.floor(options.minimumTotalSamples ?? 24), 12, 400);
  if (acceptedPairCount < 2 || maps.length < 3 || totalSamples < minimumTotalSamples) {
    const bestPairs = pairDiagnostics.map((pair) =>
      `${pair.fromAngle}°→${pair.toAngle}°: ${pair.acceptedDepthSamples} usable matches`
    ).join('; ');
    return makeFallback(
      `The aligned images did not provide enough unique, same-height surface matches across three views. ${bestPairs || 'No usable adjacent pairs were found.'}`,
      {
        candidatePairCount: pairs.length,
        acceptedPairCount,
        sampleCount: totalSamples,
        supportedViewCount: maps.length,
        densePixelCount,
        pairDiagnostics
      }
    );
  }

  return {
    active: true,
    mode: 'orthographic-turntable',
    reason: 'Consistent same-height landmarks were triangulated from the known turntable angles and fused into per-view depth constraints.',
    maps,
    dimensions,
    sampleCount: totalSamples,
    densePixelCount,
    supportedViewCount: maps.length,
    candidatePairCount: pairs.length,
    acceptedPairCount,
    pairDiagnostics,
    supportMode: 'localized-triangulated-landmark-patches',
    minimumPairMatches
  };
}

/** Remove voxels lying behind a locally supported turntable depth sample. */
export function isVoxelOccludedByTurntableDepth(point, depthFusion) {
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
    const behindSurface = map.nearIsMaximum
      ? projected.depth < map.depth[index] - map.margin
      : projected.depth > map.depth[index] + map.margin;
    if (behindSurface) occlusionVotes += 1;
  }
  // A single sparse landmark patch must not punch a hole through the character.
  // Require two genuinely independent camera maps to agree that a voxel is behind
  // their observed surfaces.
  return occlusionVotes >= 2;
}
