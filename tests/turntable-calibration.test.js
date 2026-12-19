import assert from 'node:assert/strict';
import { fitOrthographicLandmarkTrack, optimizeTurntableAzimuths } from '../src/core/turntable-depth.js';

function makeViews(angles) {
  return angles.map((angleDegrees, index) => ({
    index,
    angleDegrees,
    width: 128,
    height: 128,
    bounds: { centerX: 64, centerY: 64, halfHeight: 52 }
  }));
}

function buildTracks(views, offsets, count = 60, outlier = null) {
  return Array.from({ length: count }, (_, trackIndex) => {
    const point = [
      -0.66 + ((trackIndex * 7) % 19) * 0.067,
      -0.58 + ((trackIndex * 5) % 13) * 0.091,
      -0.63 + ((trackIndex * 11) % 17) * 0.075
    ];
    const observations = new Map();
    for (const view of views) {
      const angle = (view.angleDegrees + (offsets[view.index] || 0)) * Math.PI / 180;
      const x = view.bounds.centerX
        + (point[0] * Math.cos(angle) + point[2] * Math.sin(angle)) * view.bounds.halfHeight;
      const y = view.bounds.centerY - point[1] * view.bounds.halfHeight;
      const feature = { x, y };
      if (outlier && outlier.trackIndex === trackIndex && outlier.viewIndex === view.index) {
        feature.x += outlier.offsetPixels;
      }
      observations.set(view.index, { view, feature });
    }
    return { observations, point };
  });
}

export function runTurntableCalibrationTests() {
  const assignedAngles = [0, 45, 90, 180, 270];
  const trueOffsets = [0, 3.5, -2.8, 4.2, -1.5];
  const views = makeViews(assignedAngles);
  const tracks = buildTracks(views, trueOffsets);
  const result = optimizeTurntableAzimuths(tracks, views);

  assert.equal(result.applied, true,
    'five azimuths with diverse projection directions should support bounded global yaw calibration');
  assert.equal(result.anchorViewIndex, 0,
    'the first genuine camera must anchor the global yaw reference');
  assert.ok(result.rmsAfterPixels < result.rmsBeforePixels * 0.20,
    'bundle adjustment should materially reduce global landmark reprojection residual');
  for (let index = 1; index < trueOffsets.length; index += 1) {
    const correction = result.corrections.find((item) => item.viewIndex === index)?.correctionDegrees;
    assert.ok(Math.abs(correction - trueOffsets[index]) < 1.0,
      `camera ${index} yaw correction should recover the injected offset (got ${correction}°)`);
  }
  assert.equal(result.corrections[0].correctionDegrees, 0,
    'the anchor camera must never be rotated by the optimizer');

  const exact = optimizeTurntableAzimuths(buildTracks(views, [0, 0, 0, 0, 0]), views);
  assert.equal(exact.applied, false,
    'well-calibrated directions must remain untouched instead of adding arbitrary camera motion');
  assert.ok(exact.rmsAfterPixels <= 0.02,
    'exact source azimuths should retain near-zero landmark reprojection error');

  const cardinalViews = makeViews([0, 90, 180, 270]);
  const cardinalOnly = optimizeTurntableAzimuths(
    buildTracks(cardinalViews, [0, 3, -2, 4]), cardinalViews
  );
  assert.equal(cardinalOnly.applied, false,
    'front/right/back/left alone do not identify individual yaw corrections with unknown 3D points');
  assert.match(cardinalOnly.reason, /underconstrained/i,
    'underconstrained cardinal-only calibration must be explicitly reported');

  const outlierTrack = buildTracks(views, [0, 0, 0, 0, 0], 1, { trackIndex: 0, viewIndex: 2, offsetPixels: 18 })[0];
  const robustFit = fitOrthographicLandmarkTrack([...outlierTrack.observations.values()]);
  assert.ok(robustFit, 'robust fitting should retain a track with one isolated bad observation');
  assert.equal(robustFit.inlierObservationCount, 4,
    'Huber reweighting should preserve the four consistent observations');
  assert.ok(robustFit.weightedRmsReprojectionPixels < robustFit.rmsReprojectionPixels,
    'outlier down-weighting should reduce the weighted reprojection error');

  const noAnchorCoverage = optimizeTurntableAzimuths(
    buildTracks(views, trueOffsets).map((track) => ({
      observations: new Map([...track.observations].filter(([viewIndex]) => viewIndex !== 0))
    })),
    views
  );
  assert.equal(noAnchorCoverage.applied, false,
    'camera refinement must be withheld when the fixed reference camera has no shared track observations');
  assert.match(noAnchorCoverage.reason, /every camera.*anchor/i,
    'missing anchor coverage must be reported as an explicit calibration limitation');

  return {
    calibratedViews: result.corrections.length,
    tracks: result.trackCount,
    observations: result.observationCount,
    rmsBeforePixels: result.rmsBeforePixels,
    rmsAfterPixels: result.rmsAfterPixels,
    underconstrainedCardinalFallback: true,
    exactAngleNoOp: true,
    robustOutlierFit: true,
    fixedCameraCoverageGuard: true
  };
}
