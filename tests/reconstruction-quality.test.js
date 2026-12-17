import assert from 'node:assert/strict';
import { createBorderBackgroundMask } from '../src/utils/image-processing.js';
import { selectFacingView } from '../src/core/reconstructor.js';
import { srgbToLinearChannel, srgbColorsToLinear } from '../src/utils/mesh-exporters.js';
import { blendFacingViewColors } from '../src/utils/color-projection.js';
import { runViewVisibilityTests } from './view-visibility.test.js';

export function runReconstructionQualityTests() {
  const width = 48;
  const height = 48;
  const data = new Uint8ClampedArray(width * height * 4);
  const at = (x, y) => (y * width + x) * 4;

  // A gentle warm-grey backdrop surrounds a cool-grey character. A small
  // backdrop-colored highlight is enclosed by the character silhouette.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = at(x, y);
      data[offset] = 244 - Math.round(x * 0.12);
      data[offset + 1] = 242 - Math.round(y * 0.10);
      data[offset + 2] = 235;
      data[offset + 3] = 255;
      if (x >= 13 && x <= 34 && y >= 8 && y <= 39) {
        data[offset] = 154;
        data[offset + 1] = 160;
        data[offset + 2] = 181;
      }
    }
  }
  for (let y = 17; y <= 19; y += 1) {
    for (let x = 22; x <= 24; x += 1) {
      const offset = at(x, y);
      data[offset] = 244;
      data[offset + 1] = 242;
      data[offset + 2] = 235;
    }
  }

  const background = createBorderBackgroundMask(
    { data }, width, height, [[244, 242, 235]], 52,
    { left: 0, top: 0, right: width - 1, bottom: height - 1 }
  );
  assert.equal(background[20 * width + 2], 1, 'edge-connected backdrop must be removed without user tolerance adjustment');
  assert.equal(background[20 * width + 14], 0, 'the foreground boundary must stop the local-continuity flood');
  assert.equal(background[18 * width + 23], 0, 'an enclosed pale highlight must remain foreground');

  // A pale hair-colored region near the border must not be swallowed just
  // because it is much closer to the cream backdrop than dark clothing is.
  const paleData = { data: new Uint8ClampedArray(data) };
  // Connect a gradual cream-to-silver transition to the image border. The
  // flood must stop when the palette distance reaches the fixed matte limit.
  for (let x = 0; x <= 31; x += 1) {
    const amount = x / 31;
    const offset = at(x, 23);
    paleData.data[offset] = Math.round(244 + (202 - 244) * amount);
    paleData.data[offset + 1] = Math.round(242 + (210 - 242) * amount);
    paleData.data[offset + 2] = Math.round(235 + (226 - 235) * amount);
  }
  for (let y = 12; y <= 35; y += 1) {
    for (let x = 28; x <= 31; x += 1) {
      const offset = at(x, y);
      paleData.data[offset] = 202;
      paleData.data[offset + 1] = 210;
      paleData.data[offset + 2] = 226;
    }
  }
  const paleBackground = createBorderBackgroundMask(
    paleData, width, height, [[244, 242, 235]], 26,
    { left: 0, top: 0, right: width - 1, bottom: height - 1 }
  );
  assert.equal(paleBackground[23 * width + 29], 0,
    'low-contrast pale subject pixels must remain foreground at the automatic default');

  assert.ok(Math.abs(srgbToLinearChannel(0.5) - 0.21404114) < 1e-6,
    'sRGB mid-grey must be converted to its linear-light value');
  assert.equal(srgbToLinearChannel(0), 0);
  assert.equal(srgbToLinearChannel(1), 1);
  const linear = srgbColorsToLinear(new Float32Array([0, 0.5, 1]));
  assert.ok(Math.abs(linear[1] - 0.21404114) < 1e-6);
  assert.deepEqual([...linear].filter((value) => value === 0 || value === 1), [0, 1]);
  assert.throws(() => srgbColorsToLinear([0.1, 0.2]), /RGB triplets/);

  const front = { angleDegrees: 0, cameraDirection: [0, 0, 1] };
  const back = { angleDegrees: 180, cameraDirection: [0, 0, -1] };
  const right = { angleDegrees: 90, cameraDirection: [1, 0, 0] };
  assert.equal(selectFacingView([right, front, back], [0, 1, 0]), front,
    'top faces must sample a real front/back photo instead of receiving a flat grey fallback');
  assert.equal(selectFacingView([front, right, back], [0, -1, 0]), back,
    'bottom faces should prefer the rear view when no vertical camera exists');

  const colorView = (angleDegrees, cameraDirection, rgb) => ({
    angleDegrees, cameraDirection, pixels: new Uint8ClampedArray([...rgb, 255])
  });
  const redFront = colorView(0, [0, 0, 1], [255, 0, 0]);
  const blueRight = colorView(90, [1, 0, 0], [0, 0, 255]);
  const greenBack = colorView(180, [0, 0, -1], [0, 255, 0]);
  const conflicting = blendFacingViewColors(
    [redFront, blueRight, greenBack],
    [Math.SQRT1_2, 0, Math.SQRT1_2], 0, 0, 0,
    () => 0
  );
  assert.ok(conflicting, 'a valid strongest-facing photo should survive a color conflict');
  assert.equal(conflicting.contributingViewCount, 1,
    'a conflicting adjacent view must not be blended into the dominant surface feature');
  assert.equal(conflicting.rejectedViewCount, 1,
    'the incompatible front-facing sample should be reported as rejected');
  assert.equal(conflicting.dominantViewIndex, 0,
    'equal-facing conflicts should retain stable source order');
  assert.equal(conflicting.color[0], 1, 'the dominant red sample should remain intact');
  assert.equal(conflicting.color[2], 0, 'a conflicting blue sample must not create a ghosted color');

  const rightDominant = blendFacingViewColors(
    [greenBack, redFront, blueRight],
    [0.8, 0, 0.6], 0, 0, 0,
    () => 0
  );
  assert.equal(rightDominant.dominantViewIndex, 2,
    'the strongest-facing camera index must remain correct after an opposing view is skipped');
  assert.equal(rightDominant.color[0], 0, 'a weaker conflicting front sample must not dilute the dominant right sample');
  assert.equal(rightDominant.color[2], 1);

  const diagonalNormal = [Math.SQRT1_2, 0, Math.SQRT1_2];
  const frontSideTie = blendFacingViewColors(
    [redFront, blueRight], diagonalNormal, 0, 0.8, 0,
    () => 0, { maxColorDistance: 0.01 }
  );
  const reversedFrontSideTie = blendFacingViewColors(
    [blueRight, redFront], diagonalNormal, 0, 0.8, 0,
    () => 0, { maxColorDistance: 0.01 }
  );
  assert.equal(frontSideTie.dominantViewIndex, 0,
    'a face-facing front/side tie must choose the front portrait as its anchor');
  assert.equal(reversedFrontSideTie.dominantViewIndex, 1,
    'front/side tie-breaking must remain tied to camera direction, not upload order');
  assert.deepEqual([...frontSideTie.color], [...reversedFrontSideTie.color],
    'reordering the source photos must not change the chosen face color at a 45-degree seam');
  assert.ok(frontSideTie.color[0] > 0.99 && frontSideTie.color[2] < 0.01,
    'the front portrait must remain the face-facing anchor at the exact diagonal seam');

  const nearRedRight = colorView(90, [1, 0, 0], [240, 32, 12]);
  const agreeing = blendFacingViewColors(
    [redFront, nearRedRight, greenBack],
    [Math.SQRT1_2, 0, Math.SQRT1_2], 0, 0, 0,
    () => 0
  );
  assert.equal(agreeing.contributingViewCount, 2,
    'nearby samples from compatible cameras should still blend');
  assert.equal(agreeing.rejectedViewCount, 0,
    'compatible camera samples should not be discarded');
  assert.ok(agreeing.color[0] > 0.9 && agreeing.color[1] < 0.09 && agreeing.color[2] < 0.04,
    'compatible views should retain a smooth linear-light blend');

  assert.equal(blendFacingViewColors([redFront, blueRight], [0, 1, 0], 0, 0, 0, () => 0), null,
    'vertical faces must preserve the reconstructor front/back fallback');

  const visibility = runViewVisibilityTests();
  return {
    automaticMatte: true,
    linearColor: true,
    verticalColorCoverage: true,
    colorConsensus: true,
    deterministicCameraTieBreak: true,
    viewVisibility: true,
    visibilityRasterizedPixels: visibility.rasterizedPixels
  };
}
