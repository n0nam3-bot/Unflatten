/**
 * Conservative point-to-plane refinement of the extracted hull surface.
 *
 * Sparse depth maps contain measured visible surfaces, not a complete object
 * volume. This stage only nudges already-existing, camera-visible mesh
 * vertices toward nearby supported measurements. It does not create faces,
 * bridge unsupported gaps, infer hidden anatomy, or smooth across part edges.
 * Every move is bounded by one source voxel. Corrections that would flip or
 * collapse an existing triangle are rejected locally; the full update is
 * rolled back only if a valid surface cannot be preserved.
 */
import { projectHeightNormalizedPoint } from './turntable-coordinates.js?v=0.9.11';
import { createViewDepthBuffer, isPointVisibleInView } from '../utils/view-visibility.js?v=0.9.11';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const radians = (degrees) => Number(degrees) * Math.PI / 180;

function normalizeVector(x, y, z) {
  const length = Math.hypot(x, y, z);
  return length > 1e-12 ? [x / length, y / length, z / length] : [0, 0, 0];
}

function buildVertexNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let offset = 0; offset < indices.length; offset += 3) {
    const a = indices[offset] * 3;
    const b = indices[offset + 1] * 3;
    const c = indices[offset + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const vertex of [a, b, c]) {
      normals[vertex] += nx;
      normals[vertex + 1] += ny;
      normals[vertex + 2] += nz;
    }
  }
  for (let offset = 0; offset < normals.length; offset += 3) {
    const normal = normalizeVector(normals[offset], normals[offset + 1], normals[offset + 2]);
    normals[offset] = normal[0];
    normals[offset + 1] = normal[1];
    normals[offset + 2] = normal[2];
  }
  return normals;
}

function nearestValidSample(map, x, y, radius) {
  let best = -1;
  let bestDistance = Infinity;
  for (let dy = -radius; dy <= radius; dy += 1) {
    const sampleY = y + dy;
    if (sampleY < 0 || sampleY >= map.height) continue;
    for (let dx = -radius; dx <= radius; dx += 1) {
      const distance = dx * dx + dy * dy;
      if (distance > radius * radius || distance >= bestDistance) continue;
      const sampleX = x + dx;
      if (sampleX < 0 || sampleX >= map.width) continue;
      const index = sampleY * map.width + sampleX;
      if (!map.valid[index] || !Number.isFinite(map.depth[index])) continue;
      best = index;
      bestDistance = distance;
    }
  }
  return best < 0 ? null : { index: best, distanceSquared: bestDistance };
}

function weightedMedian(items) {
  const ordered = [...items].sort((a, b) => a.delta - b.delta);
  const total = ordered.reduce((sum, item) => sum + item.weight, 0);
  let accumulated = 0;
  for (const item of ordered) {
    accumulated += item.weight;
    if (accumulated >= total * 0.5) return item.delta;
  }
  return ordered[ordered.length - 1]?.delta ?? 0;
}


/**
 * Fit depth-derived normal displacements over the existing mesh graph. The
 * solve is deliberately restricted to measured vertices and their immediate
 * edge-connected neighbors: it smooths patch boundaries without propagating
 * a guessed displacement across the whole character or between disconnected
 * shells. Edge weights fall rapidly at sharp normal changes and long edges.
 */
function regularizeSurfaceCorrections(positions, indices, normals, targets, supportWeights, voxelSize, options = {}) {
  const vertexCount = targets.length;
  const supported = new Uint8Array(vertexCount);
  const active = new Uint8Array(vertexCount);
  const edgeThreshold = clamp(Number(options.minimumEdgeNormalDot ?? 0.35), 0.1, 0.9);
  const faceVertexThreshold = clamp(Number(options.minimumFaceVertexNormalDot ?? 0.78), 0.45, 0.98);
  const maximumEdgeVoxels = clamp(Number(options.maximumGraphEdgeVoxels ?? 3.0), 1.25, 5);
  const maximumDisplacement = clamp(Number(options.maximumDisplacement ?? voxelSize), voxelSize * 0.1, voxelSize * 1.25);
  const haloLimit = maximumDisplacement * clamp(Number(options.maximumHaloFraction ?? 0.3), 0.05, 0.5);
  const iterations = Math.floor(clamp(Number(options.iterations ?? 4), 1, 8));
  let supportedVertexCount = 0;

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (targets[vertex] === 0 || !(supportWeights[vertex] > 0)) continue;
    supported[vertex] = 1;
    active[vertex] = 1;
    supportedVertexCount += 1;
  }

  const edgeWeight = (a, b, faceNormal) => {
    const ao = a * 3;
    const bo = b * 3;
    const normalDot = normals[ao] * normals[bo]
      + normals[ao + 1] * normals[bo + 1]
      + normals[ao + 2] * normals[bo + 2];
    const faceAlignmentA = faceNormal[0] * normals[ao]
      + faceNormal[1] * normals[ao + 1]
      + faceNormal[2] * normals[ao + 2];
    const faceAlignmentB = faceNormal[0] * normals[bo]
      + faceNormal[1] * normals[bo + 1]
      + faceNormal[2] * normals[bo + 2];
    if (!Number.isFinite(normalDot + faceAlignmentA + faceAlignmentB)
      || normalDot < edgeThreshold
      || Math.min(faceAlignmentA, faceAlignmentB) < faceVertexThreshold) return 0;
    const dx = positions[ao] - positions[bo];
    const dy = positions[ao + 1] - positions[bo + 1];
    const dz = positions[ao + 2] - positions[bo + 2];
    const ratio = Math.hypot(dx, dy, dz) / Math.max(1e-8, voxelSize);
    if (!Number.isFinite(ratio) || ratio > maximumEdgeVoxels) return 0;
    const curvatureWeight = Math.pow(clamp(normalDot, 0, 1), 4);
    const excess = Math.max(0, ratio - 1.25);
    return curvatureWeight / (1 + excess * excess);
  };

  // Precompute one weight per triangle edge. Reusing this compact array keeps
  // the iterative solve inexpensive on mobile meshes without building a large
  // object-based adjacency graph.
  const edgeWeights = new Float32Array(indices.length);
  for (let offset = 0; offset < indices.length; offset += 3) {
    const a = indices[offset];
    const b = indices[offset + 1];
    const c = indices[offset + 2];
    const ao = a * 3;
    const bo = b * 3;
    const co = c * 3;
    const faceNormal = normalizeVector(
      (positions[bo + 1] - positions[ao + 1]) * (positions[co + 2] - positions[ao + 2])
        - (positions[bo + 2] - positions[ao + 2]) * (positions[co + 1] - positions[ao + 1]),
      (positions[bo + 2] - positions[ao + 2]) * (positions[co] - positions[ao])
        - (positions[bo] - positions[ao]) * (positions[co + 2] - positions[ao + 2]),
      (positions[bo] - positions[ao]) * (positions[co + 1] - positions[ao + 1])
        - (positions[bo + 1] - positions[ao + 1]) * (positions[co] - positions[ao])
    );
    if (faceNormal[0] === 0 && faceNormal[1] === 0 && faceNormal[2] === 0) continue;
    const weightAB = edgeWeight(a, b, faceNormal);
    const weightBC = edgeWeight(b, c, faceNormal);
    const weightCA = edgeWeight(c, a, faceNormal);
    edgeWeights[offset] = weightAB;
    edgeWeights[offset + 1] = weightBC;
    edgeWeights[offset + 2] = weightCA;
    if (weightAB > 0) {
      if (supported[a]) active[b] = 1;
      if (supported[b]) active[a] = 1;
    }
    if (weightBC > 0) {
      if (supported[b]) active[c] = 1;
      if (supported[c]) active[b] = 1;
    }
    if (weightCA > 0) {
      if (supported[c]) active[a] = 1;
      if (supported[a]) active[c] = 1;
    }
  }

  let current = new Float32Array(targets);
  let next = new Float32Array(vertexCount);
  const neighborSums = new Float32Array(vertexCount);
  const neighborWeights = new Float32Array(vertexCount);
  const smoothness = clamp(Number(options.smoothness ?? 0.8), 0.1, 2);
  const supportedPrior = clamp(Number(options.supportedPrior ?? 0.2), 0.05, 1);
  const unsupportedPrior = clamp(Number(options.unsupportedPrior ?? 2.2), 0.5, 5);

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    neighborSums.fill(0);
    neighborWeights.fill(0);
    for (let offset = 0; offset < indices.length; offset += 3) {
      const a = indices[offset];
      const b = indices[offset + 1];
      const c = indices[offset + 2];
      const weightAB = edgeWeights[offset];
      const weightBC = edgeWeights[offset + 1];
      const weightCA = edgeWeights[offset + 2];
      if (weightAB > 0 && active[a] && active[b]) {
        neighborSums[a] += current[b] * weightAB;
        neighborWeights[a] += weightAB;
        neighborSums[b] += current[a] * weightAB;
        neighborWeights[b] += weightAB;
      }
      if (weightBC > 0 && active[b] && active[c]) {
        neighborSums[b] += current[c] * weightBC;
        neighborWeights[b] += weightBC;
        neighborSums[c] += current[b] * weightBC;
        neighborWeights[c] += weightBC;
      }
      if (weightCA > 0 && active[c] && active[a]) {
        neighborSums[c] += current[a] * weightCA;
        neighborWeights[c] += weightCA;
        neighborSums[a] += current[c] * weightCA;
        neighborWeights[a] += weightCA;
      }
    }
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      if (!active[vertex]) { next[vertex] = 0; continue; }
      const isSupported = supported[vertex] !== 0;
      const dataWeight = isSupported
        ? clamp(supportWeights[vertex] * 5, 0.5, 8)
        : 0;
      const priorWeight = isSupported ? supportedPrior : unsupportedPrior;
      const graphWeight = smoothness * neighborWeights[vertex];
      const denominator = dataWeight + priorWeight + graphWeight;
      const numerator = dataWeight * targets[vertex] + smoothness * neighborSums[vertex];
      let value = denominator > 1e-8 ? numerator / denominator : 0;
      value = clamp(value, isSupported ? -maximumDisplacement : -haloLimit, isSupported ? maximumDisplacement : haloLimit);
      next[vertex] = value;
    }
    [current, next] = [next, current];
  }

  let regularizedVertexCount = 0;
  let haloVertexCount = 0;
  let maximumHaloDisplacement = 0;
  let activeVertexCount = 0;
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    if (!active[vertex]) { current[vertex] = 0; continue; }
    activeVertexCount += 1;
    if (Math.abs(current[vertex] - targets[vertex]) > voxelSize * 0.01) regularizedVertexCount += 1;
    if (!supported[vertex] && Math.abs(current[vertex]) > voxelSize * 0.01) {
      haloVertexCount += 1;
      maximumHaloDisplacement = Math.max(maximumHaloDisplacement, Math.abs(current[vertex]));
    }
  }
  return {
    corrections: current,
    supportedVertexCount,
    activeVertexCount,
    regularizedVertexCount,
    haloVertexCount,
    maximumHaloDisplacement
  };
}

function findInvalidGeometryVertices(original, candidate, indices, corrections) {
  const rejected = new Uint8Array(corrections.length);
  let invalidTriangleCount = 0;
  let unrecoverableTriangleCount = 0;
  for (let offset = 0; offset < indices.length; offset += 3) {
    const vertexA = indices[offset];
    const vertexB = indices[offset + 1];
    const vertexC = indices[offset + 2];
    const a = vertexA * 3;
    const b = vertexB * 3;
    const c = vertexC * 3;
    const oldAB = [original[b] - original[a], original[b + 1] - original[a + 1], original[b + 2] - original[a + 2]];
    const oldAC = [original[c] - original[a], original[c + 1] - original[a + 1], original[c + 2] - original[a + 2]];
    const newAB = [candidate[b] - candidate[a], candidate[b + 1] - candidate[a + 1], candidate[b + 2] - candidate[a + 2]];
    const newAC = [candidate[c] - candidate[a], candidate[c + 1] - candidate[a + 1], candidate[c + 2] - candidate[a + 2]];
    const oldNormal = [
      oldAB[1] * oldAC[2] - oldAB[2] * oldAC[1],
      oldAB[2] * oldAC[0] - oldAB[0] * oldAC[2],
      oldAB[0] * oldAC[1] - oldAB[1] * oldAC[0]
    ];
    const newNormal = [
      newAB[1] * newAC[2] - newAB[2] * newAC[1],
      newAB[2] * newAC[0] - newAB[0] * newAC[2],
      newAB[0] * newAC[1] - newAB[1] * newAC[0]
    ];
    const oldArea = Math.hypot(...oldNormal);
    const newArea = Math.hypot(...newNormal);
    const alignment = oldNormal[0] * newNormal[0]
      + oldNormal[1] * newNormal[1]
      + oldNormal[2] * newNormal[2];
    const invalid = oldArea < 1e-16 || newArea < Math.max(1e-16, oldArea * 0.08)
      || alignment <= oldArea * newArea * 0.05;
    if (!invalid) continue;
    invalidTriangleCount += 1;
    let hasMovableVertex = false;
    for (const vertex of [vertexA, vertexB, vertexC]) {
      if (corrections[vertex] === 0) continue;
      rejected[vertex] = 1;
      hasMovableVertex = true;
    }
    if (!hasMovableVertex) unrecoverableTriangleCount += 1;
  }
  return { rejected, invalidTriangleCount, unrecoverableTriangleCount };
}

function inactive(reason) {
  return {
    positionsChanged: false,
    movedVertexCount: 0,
    supportedVertexCount: 0,
    visibleMapObservationCount: 0,
    rejectedConflictCount: 0,
    meanDisplacement: 0,
    maximumDisplacement: 0,
    reason
  };
}

/**
 * Move visible mesh vertices toward local measured depth surfaces along their
 * existing surface normals. A depth-map pixel is accepted only when the mesh
 * vertex is frontmost in that camera and its normal faces the camera. The map
 * itself was produced from validated two-view or 3+ view correspondences.
 */
export function refineMeshToObservedDepth(mesh, views, depthFusion, dimensions, options = {}) {
  if (!mesh?.positions || !mesh?.indices || !Array.isArray(views)
    || !depthFusion?.active || !Array.isArray(depthFusion.maps) || !depthFusion.maps.length
    || !dimensions || ![dimensions.width, dimensions.height, dimensions.depth].every((value) => Number.isFinite(value) && value > 0)) {
    return { mesh, diagnostics: inactive('No active, supported depth maps were available for surface refinement.') };
  }
  const positions = mesh.positions;
  const indices = mesh.indices;
  if (positions.length < 9 || positions.length % 3 !== 0 || indices.length < 3 || indices.length % 3 !== 0) {
    return { mesh, diagnostics: inactive('The extracted mesh did not contain indexed triangle geometry.') };
  }

  const halfWidth = dimensions.width * 0.5;
  const halfHeight = dimensions.height * 0.5;
  const halfDepth = dimensions.depth * 0.5;
  const voxelSize = Math.max(dimensions.width, dimensions.height, dimensions.depth) / Math.max(16, Number(options.resolution) || mesh.resolution || 64);
  const maximumResidual = voxelSize * clamp(Number(options.maximumResidualVoxels ?? 2.5), 0.5, 4);
  const maximumDisplacement = voxelSize * clamp(Number(options.maximumDisplacementVoxels ?? 1.0), 0.1, 1.25);
  const deadband = voxelSize * clamp(Number(options.deadbandVoxels ?? 0.18), 0, 0.5);
  const strength = clamp(Number(options.strength ?? 0.55), 0.1, 0.8);
  const facingThreshold = clamp(Number(options.minimumFacingDot ?? 0.28), 0.1, 0.8);
  const pixelRadius = clamp(Math.floor(options.pixelRadius ?? 1), 0, 3);
  const normals = buildVertexNormals(positions, indices);
  const viewByIndex = new Map(views.filter((view) => !view.mirrored).map((view) => [view.index, view]));
  const usableMaps = [];
  const bufferSize = clamp(Math.floor(options.visibilityBufferSize ?? 128), 64, 192);

  for (const map of depthFusion.maps) {
    const sourceView = viewByIndex.get(map.viewIndex);
    if (!sourceView || !(map.depth instanceof Float32Array) || !(map.valid instanceof Uint8Array)
      || map.depth.length !== map.width * map.height || map.valid.length !== map.depth.length
      || map.width !== sourceView.width || map.height !== sourceView.height) continue;
    const angleDegrees = Number.isFinite(Number(map.angleDegrees)) ? Number(map.angleDegrees) : Number(sourceView.angleDegrees);
    const angle = radians(angleDegrees);
    if (!Number.isFinite(angle)) continue;
    // The visibility buffer's positive depth axis must use the same
    // near/far convention as the observed depth map, not a generic orbit axis.
    const directionSign = map.nearIsMaximum === false ? -1 : 1;
    const cameraDirection = [
      -Math.sin(angle) * directionSign,
      0,
      Math.cos(angle) * directionSign
    ];
    const calibratedView = {
      ...sourceView,
      angle,
      angleDegrees,
      cameraDirection
    };
    let visibility;
    try {
      visibility = createViewDepthBuffer(
        positions, indices, calibratedView, dimensions,
        options.resolution ?? mesh.resolution ?? 64, bufferSize
      );
    } catch {
      continue;
    }
    usableMaps.push({ map, view: calibratedView, angle, cameraDirection, visibility });
  }
  if (!usableMaps.length) {
    return { mesh, diagnostics: inactive('No depth map had a matching genuine source view and valid visibility buffer.') };
  }

  const vertexCount = positions.length / 3;
  const targetCorrections = new Float32Array(vertexCount);
  const supportWeights = new Float32Array(vertexCount);
  let supportedVertexCount = 0;
  let visibleMapObservationCount = 0;
  let rejectedConflictCount = 0;
  let outOfTrustRegionCount = 0;
  let residualCandidateCount = 0;
  let maximumObservedResidual = 0;

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const offset = vertex * 3;
    const normalX = normals[offset];
    const normalY = normals[offset + 1];
    const normalZ = normals[offset + 2];
    if (!Number.isFinite(normalX + normalY + normalZ)) continue;
    const pointX = positions[offset];
    const pointY = positions[offset + 1];
    const pointZ = positions[offset + 2];
    const gridX = pointX / halfWidth;
    const gridY = pointY / halfHeight;
    const gridZ = pointZ / halfDepth;
    const heightPoint = [pointX / halfHeight, pointY / halfHeight, pointZ / halfHeight];
    const constraints = [];

    for (const entry of usableMaps) {
      const facing = normalX * entry.cameraDirection[0]
        + normalY * entry.cameraDirection[1]
        + normalZ * entry.cameraDirection[2];
      if (facing < facingThreshold) continue;
      if (!isPointVisibleInView(entry.visibility, gridX, gridY, gridZ)) continue;
      const projected = projectHeightNormalizedPoint(heightPoint, entry.view);
      if (!projected) continue;
      const pixelX = Math.round(projected.x);
      const pixelY = Math.round(projected.y);
      const sample = nearestValidSample(entry.map, pixelX, pixelY, pixelRadius);
      if (!sample) continue;
      visibleMapObservationCount += 1;
      const observedDepth = entry.map.depth[sample.index];
      const signedTowardCamera = entry.map.nearIsMaximum === false
        ? projected.depth - observedDepth
        : observedDepth - projected.depth;
      const residualWorld = signedTowardCamera * halfHeight;
      if (!Number.isFinite(residualWorld)) continue;
      residualCandidateCount += 1;
      maximumObservedResidual = Math.max(maximumObservedResidual, Math.abs(residualWorld));
      if (Math.abs(residualWorld) > maximumResidual) {
        outOfTrustRegionCount += 1;
        continue;
      }
      if (Math.abs(residualWorld) <= deadband) continue;
      const denominator = Math.max(facingThreshold, facing);
      const delta = residualWorld / denominator;
      const sampleWeight = facing * facing / (1 + sample.distanceSquared * 0.5);
      constraints.push({ delta, weight: sampleWeight, viewIndex: entry.map.viewIndex });
    }

    if (!constraints.length) continue;
    const median = weightedMedian(constraints);
    const consistencyLimit = Math.max(voxelSize * 0.7, Math.abs(median) * 0.65);
    const consistent = constraints.filter((item) => Math.abs(item.delta - median) <= consistencyLimit);
    if (!consistent.length) continue;
    if (consistent.length !== constraints.length) rejectedConflictCount += constraints.length - consistent.length;
    const totalWeight = consistent.reduce((sum, item) => sum + item.weight, 0);
    const averageDelta = consistent.reduce((sum, item) => sum + item.delta * item.weight, 0) / Math.max(1e-8, totalWeight);
    const displacement = clamp(averageDelta, -maximumDisplacement, maximumDisplacement) * strength;
    if (Math.abs(displacement) < voxelSize * 0.015) continue;
    targetCorrections[vertex] = displacement;
    supportWeights[vertex] = totalWeight;
    supportedVertexCount += 1;
  }

  if (!supportedVertexCount) {
    return {
      mesh,
      diagnostics: {
        ...inactive('No visible mesh vertices were close enough to validated depth samples.'),
        supportedVertexCount: 0,
        visibleMapObservationCount,
        rejectedConflictCount,
        residualCandidateCount,
        outOfTrustRegionCount,
        maximumObservedResidual,
        visibilityBufferViewCount: usableMaps.length
      }
    };
  }

  const regularized = regularizeSurfaceCorrections(
    positions, indices, normals, targetCorrections, supportWeights, voxelSize, {
      maximumDisplacement,
      maximumHaloFraction: options.maximumHaloFraction ?? 0.3,
      iterations: options.graphIterations ?? 4
    }
  );
  const corrections = regularized.corrections;
  const original = new Float32Array(positions);
  const candidate = new Float32Array(positions.length);
  let topologyRejectedVertexCount = 0;
  let valid = false;
  let acceptedVertexCount = 0;
  let acceptedSupportedVertexCount = 0;
  let acceptedHaloVertexCount = 0;
  let acceptedRegularizedVertexCount = 0;
  let acceptedMaximumHaloDisplacement = 0;
  let acceptedDisplacementSum = 0;
  let acceptedMaximumDisplacement = 0;
  // Reject only the local corrections that would damage a triangle. A single
  // sliver at the boundary of a sparse patch must not cancel every otherwise
  // safe correction elsewhere on a large production mesh.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      const offset = vertex * 3;
      const displacement = corrections[vertex];
      candidate[offset] = original[offset] + normals[offset] * displacement;
      candidate[offset + 1] = original[offset + 1] + normals[offset + 1] * displacement;
      candidate[offset + 2] = original[offset + 2] + normals[offset + 2] * displacement;
    }
    const validation = findInvalidGeometryVertices(original, candidate, indices, corrections);
    if (!validation.invalidTriangleCount) {
      valid = true;
      break;
    }
    if (validation.unrecoverableTriangleCount) break;
    let rejectedThisPass = 0;
    for (let vertex = 0; vertex < vertexCount; vertex += 1) {
      if (!validation.rejected[vertex] || corrections[vertex] === 0) continue;
      corrections[vertex] = 0;
      rejectedThisPass += 1;
    }
    topologyRejectedVertexCount += rejectedThisPass;
    if (!rejectedThisPass) break;
  }
  if (!valid) {
    return {
      mesh,
      diagnostics: {
        ...inactive('The proposed local surface corrections could not preserve every existing triangle; the original mesh was retained.'),
        supportedVertexCount,
        topologyRejectedVertexCount,
        regularizedVertexCount: 0,
        regularizedHaloVertexCount: 0,
        maximumHaloDisplacement: 0,
        visibleMapObservationCount,
        rejectedConflictCount,
        residualCandidateCount,
        outOfTrustRegionCount,
        maximumObservedResidual,
        visibilityBufferViewCount: usableMaps.length
      }
    };
  }

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const displacement = corrections[vertex];
    if (displacement === 0) continue;
    acceptedVertexCount += 1;
    acceptedDisplacementSum += Math.abs(displacement);
    acceptedMaximumDisplacement = Math.max(acceptedMaximumDisplacement, Math.abs(displacement));
    if (Math.abs(displacement - targetCorrections[vertex]) > voxelSize * 0.01) {
      acceptedRegularizedVertexCount += 1;
    }
    if (supportWeights[vertex] > 0 && targetCorrections[vertex] !== 0) {
      acceptedSupportedVertexCount += 1;
    } else {
      acceptedHaloVertexCount += 1;
      acceptedMaximumHaloDisplacement = Math.max(acceptedMaximumHaloDisplacement, Math.abs(displacement));
    }
  }
  if (!acceptedVertexCount) {
    return {
      mesh,
      diagnostics: {
        ...inactive('All candidate surface corrections were rejected by the local triangle-preservation guard.'),
        supportedVertexCount,
        topologyRejectedVertexCount,
        regularizedVertexCount: 0,
        regularizedHaloVertexCount: 0,
        maximumHaloDisplacement: 0,
        visibleMapObservationCount,
        rejectedConflictCount,
        residualCandidateCount,
        outOfTrustRegionCount,
        maximumObservedResidual,
        visibilityBufferViewCount: usableMaps.length
      }
    };
  }

  positions.set(candidate);
  const updatedNormals = buildVertexNormals(positions, indices);
  const diagnostics = {
    positionsChanged: true,
    movedVertexCount: acceptedVertexCount,
    supportedVertexCount,
    movedSupportedVertexCount: acceptedSupportedVertexCount,
    movedHaloVertexCount: acceptedHaloVertexCount,
    regularizedVertexCount: acceptedRegularizedVertexCount,
    regularizedHaloVertexCount: acceptedHaloVertexCount,
    maximumHaloDisplacement: acceptedMaximumHaloDisplacement,
    topologyRejectedVertexCount,
    visibleMapObservationCount,
    rejectedConflictCount,
    residualCandidateCount,
    outOfTrustRegionCount,
    maximumObservedResidual,
    visibilityBufferViewCount: usableMaps.length,
    meanDisplacement: acceptedDisplacementSum / acceptedVertexCount,
    maximumDisplacement: acceptedMaximumDisplacement,
    appliedScale: 1,
    reason: 'Visible mesh vertices were fitted to validated depth maps, then regularized over one normal-consistent mesh-edge ring; distant, hidden, occluded, and locally unsafe vertices were retained.'
  };
  return { mesh: { ...mesh, positions, normals: updatedNormals }, diagnostics };
}
