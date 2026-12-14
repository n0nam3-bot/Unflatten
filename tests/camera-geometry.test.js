import assert from 'node:assert/strict';
import {
  detectBriefFeatures,
  matchBriefFeatures,
  estimateFundamentalMatrixRansac,
  estimateRelativeCameraPose,
  optimizeCameraPoseGraph,
  analyzeMultiViewGeometry
} from '../src/core/camera-geometry.js';

export function runCameraGeometryTests() {
  const width = 128;
  const height = 128;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);
  let seed = 4;
  const randomByte = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed >>> 24;
  };
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    pixels[offset] = randomByte();
    pixels[offset + 1] = randomByte();
    pixels[offset + 2] = randomByte();
    pixels[offset + 3] = 255;
    mask[pixel] = 1;
  }
  const view = { width, height, pixels, mask };
  const features = detectBriefFeatures(view, { maxFeatures: 180 });
  assert.ok(features.length >= 40, 'textured foreground should produce a useful set of local features');
  assert.equal(features[0].descriptor.length, 4, 'each feature should carry a 128-bit BRIEF descriptor');
  const selfMatches = matchBriefFeatures(features, features);
  assert.equal(selfMatches.length, features.length, 'identical views should pass mutual descriptor matching');
  assert.ok(selfMatches.every((match) => match.distance === 0), 'identical features should have zero Hamming distance');

  // Generate non-planar, noiseless correspondences from a known relative pose.
  // A small set of unrelated outliers checks the deterministic RANSAC filter.
  const focal = 220;
  const centerX = 128;
  const centerY = 128;
  const theta = 0.08;
  const cosine = Math.cos(theta);
  const sine = Math.sin(theta);
  const translation = [-0.55, 0.02, 0.01];
  const correspondences = [];
  for (let index = 0; index < 80; index += 1) {
    const x = Math.sin(index * 1.73);
    const y = Math.cos(index * 2.17) * 0.9;
    const z = 3 + (index % 13) * 0.27;
    const first = { x: focal * x / z + centerX, y: focal * y / z + centerY };
    const rotatedX = cosine * x + sine * z;
    const rotatedZ = -sine * x + cosine * z;
    const second = {
      x: focal * (rotatedX + translation[0]) / (rotatedZ + translation[2]) + centerX,
      y: focal * (y + translation[1]) / (rotatedZ + translation[2]) + centerY
    };
    correspondences.push({ first, second, distance: 1 });
  }
  for (let index = 0; index < 18; index += 1) {
    correspondences.push({
      first: { x: 8 + index * 9, y: 15 + index * 3 },
      second: { x: 230 - index * 5, y: 20 + index * 7 },
      distance: 64
    });
  }
  const fit = estimateFundamentalMatrixRansac(correspondences, { iterations: 180, threshold: 1.5 });
  assert.ok(fit, 'RANSAC should estimate a fundamental matrix from valid correspondences');
  assert.ok(fit.inlierCount >= 70, 'RANSAC should reject unrelated feature matches');
  assert.ok(fit.inlierRatio > 0.70, 'the inlier ratio should expose correspondence confidence');
  assert.ok(fit.medianError < 0.5, 'noise-free correspondences should have a near-zero Sampson error');

  const pose = estimateRelativeCameraPose(fit.matrix, fit.inliers, {
    width: 256,
    height: 256,
    focalScale: focal / 256
  });
  assert.ok(pose, 'a valid essential matrix should yield a relative camera pose');
  assert.ok(pose.cheiralityRatio > 0.95, 'pose selection should choose the positive-depth solution');
  assert.ok(Math.abs(pose.rotation[0][0] - cosine) < 0.02, 'relative rotation should recover the known turntable pose');
  assert.ok(pose.translationDirection[0] < -0.9, 'translation direction should agree with the synthetic camera baseline');

  assert.equal(estimateFundamentalMatrixRansac(correspondences.slice(0, 7)), null,
    'fewer than eight correspondences cannot determine a fundamental matrix');
  assert.throws(() => detectBriefFeatures({ width, height, pixels, mask: new Uint8Array(4) }), /matching foreground mask/);

  const multiply = (a, b) => a.map((row) => b[0].map((_, column) => row.reduce((sum, value, index) => sum + value * b[index][column], 0)));
  const transpose = (matrix) => matrix[0].map((_, column) => matrix.map((row) => row[column]));
  const multiplyVector = (matrix, vector) => matrix.map((row) => row.reduce((sum, value, index) => sum + value * vector[index], 0));
  const normalize = (vector) => { const length = Math.hypot(...vector); return vector.map((value) => value / length); };
  const rotationY = (angle) => [[Math.cos(angle), 0, Math.sin(angle)], [0, 1, 0], [-Math.sin(angle), 0, Math.cos(angle)]];
  const centers = [0, 1, 2, 3].map((index) => {
    const angle = index * Math.PI / 2;
    return [Math.sin(angle), 0, Math.cos(angle)];
  });
  const cameraRotations = [0, 1, 2, 3].map((index) => rotationY(index * Math.PI / 2));
  const ringEdges = [];
  for (let index = 0; index < 4; index += 1) {
    const next = (index + 1) % 4;
    const relativeRotation = multiply(cameraRotations[next], transpose(cameraRotations[index]));
    const centerDelta = centers[index].map((value, axis) => value - centers[next][axis]);
    const translation = normalize(multiplyVector(cameraRotations[next], centerDelta));
    ringEdges.push({
      fromIndex: index,
      toIndex: next,
      reliable: true,
      inlierCount: 32,
      inlierRatio: 0.8,
      medianEpipolarError: 0.2,
      relativePose: { rotation: relativeRotation, translationDirection: translation, cheiralityRatio: 0.95 }
    });
  }
  const graph = optimizeCameraPoseGraph(ringEdges, 4);
  assert.equal(graph.edgeCount, 4, 'all reliable pairwise poses should enter the camera graph');
  assert.equal(graph.connectedComponentCount, 1, 'a closed four-view loop should form one connected camera component');
  assert.equal(graph.connectedViewCount, 4, 'all cameras in the loop should be connected');
  assert.ok(graph.meanRotationErrorDegrees < 0.1, 'consistent relative rotations should remain globally consistent');
  assert.ok(graph.meanTranslationDirectionErrorDegrees < 0.1,
    'consistent unit translation directions should form a coherent arbitrary-scale camera ring');
  const disconnected = optimizeCameraPoseGraph([], 4);
  assert.equal(disconnected.connectedComponentCount, 4, 'views with no reliable matches must remain separate components');
  assert.equal(disconnected.connectedViewCount, 0, 'unmatched views must not be reported as connected');
  assert.equal(disconnected.arbitraryTranslationScale, true, 'relative translation must never be presented as metric scale');

  return {
    detectedFeatures: features.length,
    selfMatches: selfMatches.length,
    ransacInliers: fit.inlierCount,
    cheiralityRatio: pose.cheiralityRatio,
    poseGraphEdges: graph.edgeCount,
    poseGraphComponents: graph.connectedComponentCount
  };
}


export async function runCameraGeometryIntegrationTests() {
  const width = 96;
  const height = 96;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height).fill(1);
  let seed = 17;
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const value = seed >>> 24;
    const offset = pixel * 4;
    pixels[offset] = value;
    pixels[offset + 1] = (value * 3) & 255;
    pixels[offset + 2] = (value * 7) & 255;
    pixels[offset + 3] = 255;
  }
  const views = [0, 90, 180, 270].map((angle, index) => ({
    width, height, pixels, mask, angleDegrees: angle, direction: `view-${index}`
  }));
  const result = await analyzeMultiViewGeometry(views, { maxFeatures: 64, ransacIterations: 20 });
  assert.equal(result.pairCount, 6, 'four real views should check every unordered camera pair');
  assert.equal(result.adjacentPairCount, 4, 'the four-view cycle should retain its four adjacent links');
  assert.equal(result.pairResults.filter((pair) => pair.pairType === 'loop-closure-candidate').length, 2,
    'opposite-view pairs should be checked as additional loop-closure candidates');
  assert.equal(result.poseGraph.viewCount, 4, 'pose graph diagnostics should cover every real view');
  return { pairCount: result.pairCount, candidateMatches: result.totalMatches };
}
