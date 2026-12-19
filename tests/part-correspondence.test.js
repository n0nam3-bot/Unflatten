import assert from 'node:assert/strict';
import {
  describeFeatureAppearance,
  featureAppearanceDistance,
  getAppearanceRegionKey,
  matchPartAwareFeatures
} from '../src/core/part-correspondence.js';
import { estimateTurntableDepthFusion, fitOrthographicLandmarkTrack } from '../src/core/turntable-depth.js';

function makeView(angleDegrees, color, width = 64, height = 64) {
  const mask = new Uint8Array(width * height).fill(1);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    pixels[offset] = color[0];
    pixels[offset + 1] = color[1];
    pixels[offset + 2] = color[2];
    pixels[offset + 3] = 255;
  }
  return {
    angleDegrees, width, height, mask, pixels,
    bounds: { centerX: 32, centerY: 32, halfHeight: 24 }
  };
}

const descriptor = new Uint32Array([0x12345678, 0xabcdef01, 0x0f0f0f0f, 0xf0f0f0f0]);

function featureFor(point, view, index = 0) {
  const angle = view.angleDegrees * Math.PI / 180;
  return {
    x: view.bounds.centerX + (point[0] * Math.cos(angle) + point[2] * Math.sin(angle)) * view.bounds.halfHeight,
    y: view.bounds.centerY - point[1] * view.bounds.halfHeight,
    descriptor: new Uint32Array([descriptor[0] ^ index, descriptor[1] + index, descriptor[2] ^ (index << 3), descriptor[3] + (index << 4)])
  };
}

export async function runPartCorrespondenceTests() {
  const peach = makeView(0, [221, 157, 137]);
  const blue = makeView(90, [0, 0, 255]);
  const sample = { x: 32, y: 32, descriptor: new Uint32Array(descriptor) };
  const peachAppearance = describeFeatureAppearance(sample, peach);
  const blueAppearance = describeFeatureAppearance(sample, blue);
  assert.ok(peachAppearance && blueAppearance, 'appearance descriptors should sample valid foreground pixels');
  assert.ok(featureAppearanceDistance(peachAppearance, blueAppearance) > 0.62,
    'strongly incompatible local colors should not be treated as one appearance region');
  assert.notEqual(
    getAppearanceRegionKey(peachAppearance, 0.15),
    getAppearanceRegionKey(blueAppearance, 0.15),
    'different chromatic regions at the same height should receive different local grouping keys'
  );

  const colorMismatch = matchPartAwareFeatures([sample], [{ ...sample, descriptor: new Uint32Array(descriptor) }], peach, blue, {
    maximumAppearanceDistance: 0.18
  });
  assert.equal(colorMismatch.matches.length, 0,
    'a descriptor-only collision across clearly different appearance regions must be rejected');
  assert.ok(colorMismatch.appearanceRejectedCount > 0,
    'appearance-based rejection should be visible in diagnostics');

  const front = makeView(0, [150, 150, 150]);
  const right = makeView(90, [150, 150, 150]);
  const back = makeView(180, [150, 150, 150]);
  const knownPoint = [0.24, -0.18, 0.31];
  const observations = [front, right, back].map((view) => ({ feature: featureFor(knownPoint, view), view }));
  const fitted = fitOrthographicLandmarkTrack(observations);
  assert.ok(fitted, 'three genuine view observations should produce a global orthographic point fit');
  for (let axis = 0; axis < 3; axis += 1) {
    assert.ok(Math.abs(fitted.point[axis] - knownPoint[axis]) < 1e-6,
      `global track fit should recover coordinate ${axis}`);
  }
  assert.ok(fitted.rmsReprojectionPixels < 1e-6,
    'consistent observations should have effectively zero reprojection error');
  const inconsistent = observations.map((item) => ({ ...item, feature: { ...item.feature } }));
  inconsistent[2].feature.x += 12;
  const inconsistentFit = fitOrthographicLandmarkTrack(inconsistent);
  assert.ok(inconsistentFit && inconsistentFit.maximumReprojectionPixels > 2,
    'a mismatched third-view observation must produce a measurable global reprojection residual');

  // Full synthetic track integration: every descriptor identifies the same
  // physical point in five independent cameras, including a genuine diagonal.
  const wideViews = [0, 45, 90, 180, 270].map((angleDegrees, index) => {
    const view = makeView(angleDegrees, [158, 158, 158], 128, 128);
    view.index = index;
    view.bounds = { centerX: 64, centerY: 64, halfHeight: 52 };
    return view;
  });
  const worldPoints = [];
  for (let row = 0; row < 6; row += 1) {
    for (let column = 0; column < 6; column += 1) {
      worldPoints.push([
        -0.50 + column * 0.20,
        -0.55 + ((column + row) % 6) * 0.22,
        -0.50 + row * 0.20
      ]);
    }
  }
  const descriptorFor = (index, viewOffset = 0) => {
    let state = (0x9e3779b9 ^ Math.imul(index + 1, 0x85ebca6b) ^ Math.imul(viewOffset + 1, 0xc2b2ae35)) >>> 0;
    const words = new Uint32Array(4);
    for (let word = 0; word < 4; word += 1) {
      state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
      words[word] = state >>> 0;
    }
    return words;
  };
  const sharedFeatures = wideViews.map((view) => worldPoints.map((point, index) => ({
    ...featureFor(point, view, index),
    descriptor: descriptorFor(index)
  })));
  const globalFusion = await estimateTurntableDepthFusion(wideViews, {
    width: 0.9, height: 1.8, depth: 0.9
  }, {
    featuresByView: sharedFeatures,
    minimumPairMatches: 6,
    minimumTotalSamples: 24,
    matchOptions: { verticalTolerance: 0.04, maxHamming: 100, ratio: 0.995, minimumUniqueness: 0 }
  });
  assert.equal(globalFusion.active, true,
    `coherent five-view features should survive shared-track fitting (${globalFusion.reason})`);
  assert.equal(globalFusion.correspondenceMode, 'global-three-view-identities-plus-guarded-two-view-local-depth');
  assert.ok(globalFusion.sharedTrackCount >= 24,
    'depth support must be founded on many landmarks shared by at least three cameras');
  assert.ok(globalFusion.multiViewObservationCount >= globalFusion.sharedTrackCount * 3,
    'every accepted landmark track must contain at least three independent view observations');
  assert.ok(globalFusion.pairDiagnostics.some((pair) => pair.fromAngle === 0 && pair.toAngle === 45),
    'the known-angle matcher must include genuine diagonal view pairs');
  assert.ok(globalFusion.triangulatedTriangleCount > 0,
    'globally validated correspondences should form bounded local surface triangles');

  // Camera yaw is calibrated jointly with 3D tracks when a diagonal view makes
  // the azimuth design identifiable. The first genuine view anchors global yaw.
  const yawOffsets = [0, 3.5, -2.8, 4.2, -1.5];
  const shiftedFeatures = wideViews.map((view, viewIndex) => worldPoints.map((point, index) => {
    const angle = (view.angleDegrees + yawOffsets[viewIndex]) * Math.PI / 180;
    return {
      x: view.bounds.centerX + (point[0] * Math.cos(angle) + point[2] * Math.sin(angle)) * view.bounds.halfHeight,
      y: view.bounds.centerY - point[1] * view.bounds.halfHeight,
      descriptor: descriptorFor(index)
    };
  }));
  const calibratedFusion = await estimateTurntableDepthFusion(wideViews, {
    width: 0.9, height: 1.8, depth: 0.9
  }, {
    featuresByView: shiftedFeatures,
    minimumPairMatches: 6,
    minimumTotalSamples: 24,
    matchOptions: { verticalTolerance: 0.04, maxHamming: 100, ratio: 0.995, minimumUniqueness: 0 }
  });
  assert.equal(calibratedFusion.active, true,
    `camera-calibrated correspondences should still produce guarded depth (${calibratedFusion.reason})`);
  assert.equal(calibratedFusion.cameraAngleCalibration?.applied, true,
    'the production depth pipeline should refine identifiable camera yaw from shared 3+ view tracks');
  assert.ok(calibratedFusion.cameraAngleCalibration.rmsAfterPixels
    < calibratedFusion.cameraAngleCalibration.rmsBeforePixels * 0.20,
  'camera calibration must materially reduce global track reprojection error');
  assert.ok(Math.abs(calibratedFusion.cameraAngleCalibration.corrections[1].correctionDegrees - yawOffsets[1]) < 1.0,
    'the production result should report a bounded calibrated diagonal camera angle');

  // Pair-local agreement alone is insufficient: the same descriptor in two
  // photos must not activate depth when no third view confirms the landmark.
  const isolatedViews = wideViews.slice(0, 4);
  const isolatedFeatures = isolatedViews.map((view, viewIndex) => worldPoints.map((point, index) => ({
    ...featureFor(point, view, index),
    descriptor: descriptorFor(index, viewIndex < 2 ? 0 : viewIndex + 10)
  })));
  const isolatedFusion = await estimateTurntableDepthFusion(isolatedViews, {
    width: 0.9, height: 1.8, depth: 0.9
  }, {
    featuresByView: isolatedFeatures,
    minimumPairMatches: 6,
    minimumTotalSamples: 24,
    matchOptions: { verticalTolerance: 0.04, maxHamming: 40, ratio: 0.995, minimumUniqueness: 0 }
  });
  assert.equal(isolatedFusion.active, false,
    'pairwise-only matches must not activate depth when a third camera does not confirm them');
  assert.equal(isolatedFusion.sharedTrackCount || 0, 0,
    'no two-view-only feature group may be counted as a global track');

  return {
    appearanceSampling: true,
    appearanceMismatchRejected: true,
    regionGrouping: true,
    globalThreeViewFit: true,
    reprojectionResidual: true,
    globalFiveViewTracks: globalFusion.sharedTrackCount,
    globalPairCount: globalFusion.acceptedPairCount,
    calibratedFiveViewTracks: calibratedFusion.sharedTrackCount,
    yawCalibrationApplied: calibratedFusion.cameraAngleCalibration.applied,
    calibratedRmsImprovement: calibratedFusion.cameraAngleCalibration.rmsBeforePixels / calibratedFusion.cameraAngleCalibration.rmsAfterPixels,
    diagonalViews: true,
    pairOnlyDepthRejected: true
  };
}
