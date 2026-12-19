import assert from 'node:assert/strict';
import { fitTemplateProfiles, reconstructTemplateGuidedMesh } from '../src/core/template-fitting.js';

function makeView(angleDegrees, halfWidth, color) {
  const width = 128;
  const height = 160;
  const mask = new Uint8Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const top = 14;
  const bottom = 145;
  for (let y = top; y <= bottom; y += 1) {
    const t = (y - top) / (bottom - top);
    const taper = 0.35 + 0.65 * Math.sin(Math.PI * t) ** 0.55;
    const radius = Math.max(4, Math.round(halfWidth * taper));
    for (let x = 64 - radius; x <= 64 + radius; x += 1) {
      const offset = y * width + x;
      mask[offset] = 1;
      pixels.set([...color, 255], offset * 4);
    }
  }
  let left = width, right = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (mask[y * width + x]) { left = Math.min(left, x); right = Math.max(right, x); }
  }
  return {
    width, height, mask, pixels, angleDegrees,
    bounds: { minX: left, maxX: right, minY: top, maxY: bottom, width: right - left + 1,
      height: bottom - top + 1, centerX: (left + right) / 2 }
  };
}

export async function runTemplateFittingTests() {
  const horizontalRadius = 24;
  const depthRadius = 14;
  const angles = [0, 45, 90, 135, 180, 225, 270, 315];
  const views = angles.map((angle, index) => {
    const radians = angle * Math.PI / 180;
    const radius = Math.sqrt(horizontalRadius ** 2 * Math.cos(radians) ** 2
      + depthRadius ** 2 * Math.sin(radians) ** 2);
    const palette = [
      [220, 150, 135], [210, 145, 140], [140, 170, 225], [145, 165, 220],
      [205, 145, 130], [200, 140, 135], [130, 165, 220], [135, 160, 215]
    ];
    return makeView(angle, Math.round(radius), palette[index]);
  });
  const mirroredCopy = { ...views[0], angleDegrees: 90, mirrored: true };
  const fitted = fitTemplateProfiles([...views, mirroredCopy], { targetHeight: 1.8, profileSamples: 36 });
  assert.equal(fitted.realViewCount, 8, 'mirrored views must never count as independent fitting evidence');
  assert.equal(fitted.profiles.length, 36);
  assert.ok(fitted.conditionedSections >= 30, 'cardinal front/side observations should condition most profile sections');
  assert.ok(fitted.dimensions.width > fitted.dimensions.depth, 'front width should exceed side depth for the test subject');
  assert.ok(fitted.profiles.every((item) => item.width > 0 && item.depth > 0));

  const progress = [];
  const mesh = await reconstructTemplateGuidedMesh(views, {
    resolution: 96,
    profileSamples: 36,
    onProgress: (event) => progress.push(event)
  });
  {
    assert.equal(mesh.templateFit.active, true);
    assert.equal(mesh.templateFit.isRigged, false);
    assert.ok(mesh.vertexCount > 1000);
    assert.ok(mesh.faceCount > 1000);
    assert.equal(mesh.positions.length, mesh.colors.length);
    assert.equal(mesh.positions.length, mesh.normals.length);
    assert.equal(mesh.indices.length % 3, 0);
    assert.ok([...mesh.positions].every(Number.isFinite), 'all generated positions should be finite');
    assert.ok([...mesh.normals].every(Number.isFinite), 'all generated normals should be finite');
    assert.ok([...mesh.colors].every((value) => Number.isFinite(value) && value >= 0 && value <= 1),
      'source-photo colors should remain normalized sRGB values');
    assert.ok([...mesh.indices].every((index) => index < mesh.vertexCount), 'all triangle indices should be in range');
    assert.equal(mesh.surfaceDiagnostics.watertight, true, 'each generated component should be a closed shell');
    assert.equal(mesh.templateFit.components.length, 8, 'each component needs an independent export range');
    assert.equal(mesh.templateFit.components.reduce((sum, component) => sum + component.vertexCount, 0), mesh.vertexCount);
    assert.equal(mesh.templateFit.components.reduce((sum, component) => sum + component.triangleCount, 0), mesh.faceCount);
    assert.ok(mesh.templateFit.componentNames.includes('torso'));
    assert.ok(mesh.templateFit.componentNames.includes('left-arm'));
    assert.ok(mesh.templateFit.componentNames.includes('right-leg'));
    assert.equal(mesh.depthFusion.active, false, 'template proxy must not claim stereo depth fusion');
    assert.ok(mesh.surfaceDiagnostics.colorCoverage > 0.5, 'source photo colors should project onto most component vertices');
    assert.equal(mesh.viewCount, 8, 'the proxy should use all eight genuine directional views');
    assert.equal(mesh.templateFit.hasUVs, false, 'the proxy must not claim UV texture support');
    assert.ok(progress.length >= 5 && progress.at(-1).stage === 'complete');
    assert.ok(progress.every((event, index) => index === 0 || event.overall >= progress[index - 1].overall),
      'reconstruction progress must be monotonic');
    const underconstrained = fitTemplateProfiles([
      makeView(0, 24, [220, 150, 135]),
      makeView(0, 24, [220, 150, 135]),
      makeView(180, 23, [205, 145, 130])
    ], { profileSamples: 24 });
    assert.equal(underconstrained.conditionedSections, 0,
      'front/back-only observations must not falsely claim independent depth recovery');
    return {
      views: fitted.realViewCount,
      samples: fitted.sampleCount,
      components: mesh.templateFit.components.length,
      vertices: mesh.vertexCount,
      triangles: mesh.faceCount,
      watertight: mesh.surfaceDiagnostics.watertight
    };
  }
}
