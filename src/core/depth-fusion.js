/**
 * Conservative foreground-only semi-dense stereo and visual-hull depth carving.
 *
 * This is an experimental, bounded browser-side first stage of v0.5.0. It only
 * emits depth constraints when pair poses, local patch matches, triangulation,
 * and multi-view support all pass explicit confidence checks. Otherwise callers
 * keep the original silhouette-only visual hull unchanged.
 */

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (v) => Math.hypot(v[0], v[1], v[2]);
const normalize3 = (v) => {
  const length = norm3(v);
  return length > 1e-12 ? v.map((value) => value / length) : [0, 0, 0];
};
const transpose3 = (m) => m[0].map((_, column) => m.map((row) => row[column]));
const multiply3 = (a, b) => a.map((row) => b[0].map((_, column) =>
  row.reduce((sum, value, index) => sum + value * b[index][column], 0)));
const multiplyVector = (m, v) => m.map((row) => row.reduce((sum, value, index) => sum + value * v[index], 0));

function solve3(matrix, vector) {
  const rows = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < 3; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 3; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-10) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let c = column; c < 4; c += 1) rows[column][c] /= divisor;
    for (let row = 0; row < 3; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let c = column; c < 4; c += 1) rows[row][c] -= factor * rows[column][c];
    }
  }
  return rows.map((row) => row[3]);
}

function triangulatePixels(first, second, pose, focal, cx, cy) {
  const x = (first.x - cx) / focal;
  const y = (first.y - cy) / focal;
  const u = (second.x - cx) / focal;
  const v = (second.y - cy) / focal;
  const rotation = pose.rotation;
  const translation = pose.translationDirection;
  const rows = [
    [1, 0, -x],
    [0, 1, -y],
    rotation[0].map((value, index) => value - u * rotation[2][index]),
    rotation[1].map((value, index) => value - v * rotation[2][index])
  ];
  const rhs = [0, 0, u * translation[2] - translation[0], v * translation[2] - translation[1]];
  const normal = Array.from({ length: 3 }, () => [0, 0, 0]);
  const target = [0, 0, 0];
  for (let row = 0; row < 4; row += 1) {
    for (let i = 0; i < 3; i += 1) {
      target[i] += rows[row][i] * rhs[row];
      for (let j = 0; j < 3; j += 1) normal[i][j] += rows[row][i] * rows[row][j];
    }
  }
  const point = solve3(normal, target);
  if (!point || !point.every(Number.isFinite)) return null;
  const secondPoint = multiplyVector(rotation, point).map((value, index) => value + translation[index]);
  if (point[2] <= 1e-5 || secondPoint[2] <= 1e-5) return null;

  const predictedFirst = { x: focal * point[0] / point[2] + cx, y: focal * point[1] / point[2] + cy };
  const predictedSecond = { x: focal * secondPoint[0] / secondPoint[2] + cx, y: focal * secondPoint[1] / secondPoint[2] + cy };
  const reprojectionError = Math.max(
    Math.hypot(predictedFirst.x - first.x, predictedFirst.y - first.y),
    Math.hypot(predictedSecond.x - second.x, predictedSecond.y - second.y)
  );

  const rayFirst = normalize3([x, y, 1]);
  const raySecondInFirst = normalize3(multiplyVector(transpose3(rotation), [(second.x - cx) / focal, (second.y - cy) / focal, 1]));
  const rayAngleDegrees = Math.acos(clamp(dot3(rayFirst, raySecondInFirst), -1, 1)) * 180 / Math.PI;
  return { point, secondPoint, reprojectionError, rayAngleDegrees };
}

function prepareCensus(view) {
  const { width, height, mask, pixels } = view;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16
    || !(mask instanceof Uint8Array) || mask.length !== width * height
    || !pixels || pixels.length !== width * height * 4) return null;
  const gray = new Uint8Array(width * height);
  for (let pixel = 0; pixel < gray.length; pixel += 1) {
    const offset = pixel * 4;
    gray[pixel] = Math.round(pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114);
  }
  const census = new Uint32Array(width * height);
  const valid = new Uint8Array(width * height);
  for (let y = 2; y < height - 2; y += 1) {
    for (let x = 2; x < width - 2; x += 1) {
      const center = y * width + x;
      if (!mask[center]) continue;
      const centerValue = gray[center];
      let descriptor = 0;
      let bit = 0;
      let allForeground = true;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const sample = center + dy * width + dx;
          if (!mask[sample]) { allForeground = false; break; }
          if (gray[sample] < centerValue) descriptor |= (1 << bit);
          bit += 1;
        }
        if (!allForeground) break;
      }
      if (allForeground) {
        census[center] = descriptor;
        valid[center] = 1;
      }
    }
  }
  return { width, height, census, valid };
}

function popcount32(value) {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

function lineRange(a, b, c, width, height) {
  const denominator = a * a + b * b;
  if (denominator < 1e-10) return null;
  const x0 = -a * c / denominator;
  const y0 = -b * c / denominator;
  const length = Math.sqrt(denominator);
  const dx = -b / length;
  const dy = a / length;
  let minimum = -Infinity;
  let maximum = Infinity;
  const clip = (origin, direction, low, high) => {
    if (Math.abs(direction) < 1e-8) return origin >= low && origin <= high;
    const first = (low - origin) / direction;
    const second = (high - origin) / direction;
    minimum = Math.max(minimum, Math.min(first, second));
    maximum = Math.min(maximum, Math.max(first, second));
    return minimum <= maximum;
  };
  if (!clip(x0, dx, 2, width - 3) || !clip(y0, dy, 2, height - 3) || maximum - minimum < 2) return null;
  return { x0, y0, dx, dy, minimum, maximum };
}

function matchAlongEpipolarLine(source, target, fundamental, options = {}) {
  const width = source.width;
  const height = source.height;
  if (target.width !== width || target.height !== height) return [];
  const step = Math.max(6, Math.min(16, Math.floor(options.sampleStep ?? 8)));
  const lineStep = Math.max(1, Math.min(3, Number(options.lineStep ?? 1)));
  const maximumSamples = Math.max(100, Math.min(2000, Math.floor(options.maximumSamples ?? 900)));
  const maximumHamming = Math.max(2, Math.min(12, Math.floor(options.maximumHamming ?? 7)));
  const minimumUniqueness = Math.max(1, Math.min(8, Number(options.minimumUniqueness ?? 2)));
  const samples = [];
  const strideStart = Math.floor(step / 2);

  for (let y = strideStart; y < height - strideStart && samples.length < maximumSamples; y += step) {
    for (let x = strideStart; x < width - strideStart && samples.length < maximumSamples; x += step) {
      const sourceIndex = y * width + x;
      if (!source.valid[sourceIndex]) continue;
      const lineA = fundamental[0][0] * x + fundamental[0][1] * y + fundamental[0][2];
      const lineB = fundamental[1][0] * x + fundamental[1][1] * y + fundamental[1][2];
      const lineC = fundamental[2][0] * x + fundamental[2][1] * y + fundamental[2][2];
      const range = lineRange(lineA, lineB, lineC, width, height);
      if (!range) continue;

      const sourceDescriptor = source.census[sourceIndex];
      let bestDistance = Infinity;
      let secondDistance = Infinity;
      let bestX = -1;
      let bestY = -1;
      let bestT = 0;
      let previousX = -999;
      let previousY = -999;
      for (let t = range.minimum; t <= range.maximum; t += lineStep) {
        const targetX = Math.round(range.x0 + range.dx * t);
        const targetY = Math.round(range.y0 + range.dy * t);
        if (targetX === previousX && targetY === previousY) continue;
        previousX = targetX;
        previousY = targetY;
        if (targetX < 2 || targetX >= width - 2 || targetY < 2 || targetY >= height - 2) continue;
        const targetIndex = targetY * width + targetX;
        if (!target.valid[targetIndex]) continue;
        const distance = popcount32(sourceDescriptor ^ target.census[targetIndex]);
        if (distance < bestDistance) {
          if (Math.abs(t - bestT) > 4) secondDistance = bestDistance;
          bestDistance = distance;
          bestX = targetX;
          bestY = targetY;
          bestT = t;
        } else if (Math.abs(t - bestT) > 4 && distance < secondDistance) {
          secondDistance = distance;
        }
      }
      if (bestX < 0 || bestDistance > maximumHamming) continue;
      if (Number.isFinite(secondDistance) && secondDistance - bestDistance < minimumUniqueness) continue;
      const uniqueness = Number.isFinite(secondDistance)
        ? clamp((secondDistance - bestDistance) / 8, 0.15, 1)
        : 0.55;
      const textureConfidence = clamp(1 - bestDistance / 24, 0.15, 1);
      samples.push({
        first: { x, y }, second: { x: bestX, y: bestY },
        hamming: bestDistance,
        uniqueness,
        confidence: textureConfidence * uniqueness
      });
    }
  }
  return samples;
}

function invertPose(pose) {
  const rotation = transpose3(pose.rotation);
  const translation = multiplyVector(rotation, pose.translationDirection).map((value) => -value);
  return { rotation, translationDirection: translation };
}

function buildDepthMap(view, samples, baselineScale, focalLength, options = {}) {
  const { width, height } = view;
  const depth = new Float32Array(width * height);
  const confidence = new Float32Array(width * height);
  const sampleCounts = new Uint8Array(width * height);
  let sampleCount = 0;
  for (const sample of samples) {
    const triangulated = sample.triangulated;
    const pixel = sample.pixel;
    const index = pixel.y * width + pixel.x;
    const value = triangulated.point[2] * baselineScale;
    if (!Number.isFinite(value) || value <= 0) continue;
    if (sampleCounts[index] === 0 || sample.confidence > confidence[index]) {
      depth[index] = value;
      confidence[index] = sample.confidence;
      sampleCounts[index] = 1;
      sampleCount += 1;
    }
  }

  // Spread only across a small neighbourhood, and only where at least two
  // independent samples agree. This creates conservative support for voxel
  // carving without turning isolated matches into broad depth planes.
  const denseDepth = new Float32Array(width * height);
  const denseValid = new Uint8Array(width * height);
  const radius = Math.max(3, Math.min(7, Math.floor(options.densifyRadius ?? 5)));
  const accum = new Float32Array(width * height);
  const weights = new Float32Array(width * height);
  const counts = new Uint8Array(width * height);
  const minimum = new Float32Array(width * height);
  const maximum = new Float32Array(width * height);
  minimum.fill(Infinity);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sourceIndex = y * width + x;
      if (!sampleCounts[sourceIndex]) continue;
      const sourceDepth = depth[sourceIndex];
      for (let oy = -radius; oy <= radius; oy += 1) {
        const targetY = y + oy;
        if (targetY < 0 || targetY >= height) continue;
        for (let ox = -radius; ox <= radius; ox += 1) {
          const distanceSquared = ox * ox + oy * oy;
          if (distanceSquared > radius * radius) continue;
          const targetX = x + ox;
          if (targetX < 0 || targetX >= width) continue;
          const targetIndex = targetY * width + targetX;
          const weight = confidence[sourceIndex] / (1 + distanceSquared * 0.18);
          accum[targetIndex] += sourceDepth * weight;
          weights[targetIndex] += weight;
          counts[targetIndex] = Math.min(255, counts[targetIndex] + 1);
          minimum[targetIndex] = Math.min(minimum[targetIndex], sourceDepth);
          maximum[targetIndex] = Math.max(maximum[targetIndex], sourceDepth);
        }
      }
    }
  }
  let densePixelCount = 0;
  for (let index = 0; index < denseDepth.length; index += 1) {
    if (counts[index] < 2 || weights[index] < 0.18) continue;
    const value = accum[index] / weights[index];
    const spread = maximum[index] - minimum[index];
    if (!Number.isFinite(value) || value <= 0 || spread > Math.max(value * 0.10, 0.025)) continue;
    denseDepth[index] = value;
    denseValid[index] = 1;
    densePixelCount += 1;
  }
  return {
    viewIndex: view.index,
    width,
    height,
    depth: denseDepth,
    valid: denseValid,
    sampleCount,
    densePixelCount,
    focalLength,
    centerX: width * 0.5,
    centerY: height * 0.5
  };
}

function percentile(values, fraction) {
  if (!values.length) return NaN;
  const ordered = [...values].sort((a, b) => a - b);
  return ordered[Math.round((ordered.length - 1) * fraction)];
}

/**
 * Estimate sparse per-camera depth maps from adjacent, reliable image pairs.
 * Result.active is true only when at least three distinct views provide a
 * useful amount of mutually checked depth support and the camera graph is
 * sufficiently consistent. Otherwise the caller must retain the visual hull.
 */
export async function estimateDenseDepthFusion(views, cameraGeometry, dimensions, options = {}) {
  const fallback = (reason, stats = {}) => ({
    active: false,
    reason,
    maps: [],
    sampleCount: 0,
    densePixelCount: 0,
    supportedViewCount: 0,
    ...stats
  });
  if (!Array.isArray(views) || views.length < 3 || !cameraGeometry?.pairResults
    || !cameraGeometry?.poseGraph?.cameras || !dimensions) {
    return fallback('At least three real views and calibrated pair geometry are required.');
  }
  const graph = cameraGeometry.poseGraph;
  if (graph.connectedComponentCount !== 1 || graph.connectedViewCount < 3
    || !Number.isFinite(graph.meanRotationErrorDegrees) || graph.meanRotationErrorDegrees > 10
    || !Number.isFinite(graph.meanTranslationDirectionErrorDegrees) || graph.meanTranslationDirectionErrorDegrees > 22) {
    return fallback('Camera-pose confidence is insufficient; keeping the silhouette-only surface.', {
      poseRotationErrorDegrees: graph.meanRotationErrorDegrees ?? null,
      poseTranslationErrorDegrees: graph.meanTranslationDirectionErrorDegrees ?? null
    });
  }

  const cameraViews = new Map(views.map((view) => [view.index, view]));
  const cameraPoses = graph.cameras;
  const censusCache = new Map();
  const mapsByView = new Map();
  const cloudPoints = [];
  let totalSamples = 0;
  let attemptedPairs = 0;
  let acceptedPairs = 0;
  const pairs = cameraGeometry.pairResults.filter((pair) => pair.reliable && pair.adjacent
    && pair.angularGapDegrees >= 25 && pair.angularGapDegrees <= 95
    && pair.inlierCount >= 18 && pair.inlierRatio >= 0.25
    && pair.medianEpipolarError <= 2.2 && pair.relativePose?.focalLengthEstimate > 0);
  if (pairs.length < 2) return fallback('Not enough high-confidence adjacent camera pairs for depth estimation.', {
    candidatePairCount: pairs.length
  });

  const getCensus = (index) => {
    if (!censusCache.has(index)) censusCache.set(index, prepareCensus(cameraViews.get(index)));
    return censusCache.get(index);
  };
  const minimumSamples = Math.max(70, Math.min(220, Math.floor(options.minimumPairSamples ?? 85)));
  const maximumReprojection = Math.max(0.6, Math.min(2.0, Number(options.maximumReprojectionError ?? 1.35)));
  const minimumRayAngle = Math.max(0.5, Math.min(5, Number(options.minimumRayAngleDegrees ?? 1.2)));
  const maximumRayAngle = Math.max(20, Math.min(65, Number(options.maximumRayAngleDegrees ?? 48)));

  for (let pairIndex = 0; pairIndex < pairs.length; pairIndex += 1) {
    const pair = pairs[pairIndex];
    const fromView = cameraViews.get(pair.fromIndex);
    const toView = cameraViews.get(pair.toIndex);
    const fromPose = cameraPoses[pair.fromIndex];
    const toPose = cameraPoses[pair.toIndex];
    if (!fromView || !toView || !fromPose || !toPose) continue;
    const baseline = norm3(toPose.positionWorld.map((value, axis) => value - fromPose.positionWorld[axis]));
    if (!Number.isFinite(baseline) || baseline < 0.08 || baseline > 8) continue;
    const sourceCensus = getCensus(pair.fromIndex);
    const targetCensus = getCensus(pair.toIndex);
    if (!sourceCensus || !targetCensus) continue;
    attemptedPairs += 1;
    const focal = Number(pair.relativePose.focalLengthEstimate);
    const cx = fromView.width * 0.5;
    const cy = fromView.height * 0.5;

    for (const direction of [
      {
        sourceView: fromView, targetView: toView,
        sourceCensus, targetCensus,
        fundamental: pair.fundamentalMatrix,
        pose: pair.relativePose,
        sourcePose: fromPose,
        sourceIndex: pair.fromIndex,
        baseline
      },
      {
        sourceView: toView, targetView: fromView,
        sourceCensus: targetCensus, targetCensus: sourceCensus,
        fundamental: transpose3(pair.fundamentalMatrix),
        pose: invertPose(pair.relativePose),
        sourcePose: toPose,
        sourceIndex: pair.toIndex,
        baseline
      }
    ]) {
      const matches = matchAlongEpipolarLine(direction.sourceCensus, direction.targetCensus,
        direction.fundamental, options.matchOptions);
      const validSamples = [];
      for (const match of matches) {
        const result = triangulatePixels(match.first, match.second, direction.pose, focal, cx, cy);
        if (!result || result.reprojectionError > maximumReprojection
          || result.rayAngleDegrees < minimumRayAngle || result.rayAngleDegrees > maximumRayAngle) continue;
        const depth = result.point[2];
        if (depth < baseline * 0.15 || depth > baseline * 80) continue;
        const poseWorldToCamera = direction.sourcePose.rotationWorldToCamera;
        const cameraCenter = direction.sourcePose.positionWorld;
        const pointInGraphUnits = result.point.map((value) => value * baseline);
        const pointWorld = multiplyVector(transpose3(poseWorldToCamera), pointInGraphUnits)
          .map((value, axis) => value + cameraCenter[axis]);
        if (!pointWorld.every(Number.isFinite)) continue;
        validSamples.push({
          pixel: match.first,
          triangulated: result,
          confidence: match.confidence * clamp(1 - result.reprojectionError / maximumReprojection, 0.1, 1),
          pointWorld
        });
      }
      if (validSamples.length < minimumSamples) continue;
      const depthMap = buildDepthMap(direction.sourceView, validSamples, baseline, focal, options.mapOptions);
      const maskPixels = direction.sourceView.mask.reduce((sum, value) => sum + (value ? 1 : 0), 0);
      const coverage = maskPixels ? depthMap.densePixelCount / maskPixels : 0;
      if (depthMap.densePixelCount < 450 || coverage < 0.035) continue;
      const prior = mapsByView.get(direction.sourceIndex);
      if (!prior || depthMap.densePixelCount > prior.densePixelCount) mapsByView.set(direction.sourceIndex, depthMap);
      for (let index = 0; index < validSamples.length; index += 2) cloudPoints.push(validSamples[index].pointWorld);
      totalSamples += validSamples.length;
      acceptedPairs += 1;
    }
    options.onProgress?.({
      overall: (pairIndex + 1) / pairs.length,
      message: `Checking semi-dense depth for camera pair ${pairIndex + 1} of ${pairs.length}…`
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const maps = [...mapsByView.values()];
  if (maps.length < 3 || totalSamples < 300 || cloudPoints.length < 180) {
    return fallback('Stereo overlap was too weak or ambiguous; keeping the silhouette-only surface.', {
      candidatePairCount: pairs.length,
      attemptedPairCount: attemptedPairs,
      acceptedPairCount: acceptedPairs,
      sampleCount: totalSamples,
      supportedViewCount: maps.length
    });
  }

  const angleRadians = (Number(views[0].angleDegrees ?? 0) * Math.PI) / 180;
  // Convert the pose-graph gauge (the first camera frame) into the app's
  // horizontal turntable convention. The reflection flips camera-forward Z
  // into object-space depth while preserving Y and the silhouette X axis.
  const c = Math.cos(angleRadians);
  const s = Math.sin(angleRadians);
  const graphToModelRotation = [[c, 0, s], [0, -1, 0], [s, 0, -c]];
  const centerGraph = [0, 1, 2].map((axis) => {
    const values = cloudPoints.map((point) => multiplyVector(graphToModelRotation, point)[axis]);
    if (axis === 1) return (percentile(values, 0.08) + percentile(values, 0.92)) * 0.5;
    return percentile(values, 0.5);
  });
  const verticalValues = cloudPoints.map((point) => multiplyVector(graphToModelRotation, point)[1]);
  const verticalSpan = percentile(verticalValues, 0.92) - percentile(verticalValues, 0.08);
  if (!Number.isFinite(verticalSpan) || verticalSpan < 0.12) {
    return fallback('Triangulated points do not span enough of the character height to set a stable depth scale.', {
      candidatePairCount: pairs.length,
      attemptedPairCount: attemptedPairs,
      acceptedPairCount: acceptedPairs,
      sampleCount: totalSamples,
      supportedViewCount: maps.length
    });
  }
  const scale = dimensions.height / verticalSpan;
  if (!Number.isFinite(scale) || scale < 0.05 || scale > 100) {
    return fallback('The triangulated depth scale is implausible; retaining the silhouette-only surface.');
  }

  const enrichedMaps = [];
  for (const map of maps) {
    const camera = cameraPoses[map.viewIndex];
    const cameraCenterOriented = multiplyVector(graphToModelRotation,
      camera.positionWorld.map((value, axis) => value - 0));
    const cameraCenterModel = cameraCenterOriented.map((value, axis) => (value - centerGraph[axis]) * scale);
    const rotationModelToCamera = multiply3(camera.rotationWorldToCamera, graphToModelRotation);
    const depth = map.depth;
    const scaledDepth = new Float32Array(depth.length);
    for (let index = 0; index < depth.length; index += 1) scaledDepth[index] = depth[index] * scale;
    enrichedMaps.push({
      ...map,
      depth: scaledDepth,
      cameraCenterModel,
      rotationModelToCamera,
      margin: Math.max(dimensions.height * 0.018, 0.018)
    });
  }

  const densePixelCount = enrichedMaps.reduce((sum, map) => sum + map.densePixelCount, 0);
  return {
    active: true,
    reason: 'High-confidence semi-dense depth constraints are available from multiple adjacent views.',
    maps: enrichedMaps,
    sampleCount: totalSamples,
    densePixelCount,
    supportedViewCount: enrichedMaps.length,
    candidatePairCount: pairs.length,
    attemptedPairCount: attemptedPairs,
    acceptedPairCount: acceptedPairs,
    poseRotationErrorDegrees: graph.meanRotationErrorDegrees,
    poseTranslationErrorDegrees: graph.meanTranslationDirectionErrorDegrees,
    scale,
    verticalSpan
  };
}


/**
 * Do not let uncertain sparse depth observations remove most of the visual hull.
 * At least 55% of the original silhouette occupancy must remain before surface
 * extraction; lower support returns to the untouched silhouette volume.
 */
export function isDepthCarvingWithinSafetyLimit(originalVoxelCount, remainingVoxelCount, maximumRemovedFraction = 0.45) {
  if (!Number.isFinite(originalVoxelCount) || !Number.isFinite(remainingVoxelCount)
    || originalVoxelCount < 12 || remainingVoxelCount < 12) return false;
  const maximum = clamp(Number(maximumRemovedFraction), 0.05, 0.8);
  return remainingVoxelCount / originalVoxelCount >= 1 - maximum;
}

/** Return true when a voxel lies behind a stable, observed depth sample. */
export function isVoxelOccludedByDepth(point, depthFusion) {
  if (!depthFusion?.active || !Array.isArray(depthFusion.maps)) return false;
  for (const map of depthFusion.maps) {
    const delta = point.map((value, axis) => value - map.cameraCenterModel[axis]);
    const cameraPoint = multiplyVector(map.rotationModelToCamera, delta);
    if (!cameraPoint.every(Number.isFinite) || cameraPoint[2] <= 1e-5) continue;
    const u = Math.round(map.centerX + map.focalLength * cameraPoint[0] / cameraPoint[2]);
    // Camera-space Y follows image coordinates (positive downward), while the
    // reconstruction volume uses positive-up model Y. The graph-to-model
    // transform performs that axis flip; projection back into the source image
    // therefore adds the camera-space Y offset.
    const v = Math.round(map.centerY + map.focalLength * cameraPoint[1] / cameraPoint[2]);
    if (u < 0 || u >= map.width || v < 0 || v >= map.height) continue;
    const index = v * map.width + u;
    if (!map.valid[index]) continue;
    if (cameraPoint[2] > map.depth[index] + map.margin) return true;
  }
  return false;
}

/** Small deterministic hook used by tests and the repository audit. */
export function triangulateDepthMatch(first, second, pose, focal, width, height) {
  if (!first || !second || !pose?.rotation || !pose?.translationDirection
    || !Number.isFinite(focal) || focal <= 0) return null;
  return triangulatePixels(first, second, pose, focal, width * 0.5, height * 0.5);
}
