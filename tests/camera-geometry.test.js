import assert from 'node:assert/strict';
import {
  detectBriefFeatures,
  matchBriefFeatures,
  estimateFundamentalMatrixRansac,
  estimateRelativeCameraPose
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

  return { detectedFeatures: features.length, selfMatches: selfMatches.length, ransacInliers: fit.inlierCount, cheiralityRatio: pose.cheiralityRatio };
}
