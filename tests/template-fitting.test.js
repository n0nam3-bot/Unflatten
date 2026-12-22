import assert from 'node:assert/strict';
import { fitTemplateProfiles, fitContourComponentTracks, sampleTemplateViewColor, repairSmallBoundaryLoops, reconstructTemplateGuidedMesh, normalizeTemplateShapeAdjustments, buildViewSectionPlanes, evaluateViewConstrainedSectionDistance, getViewSectionRoundingRadius, fillUnobservedTopBottomColors, fillUnobservedFaceColors } from '../src/core/template-fitting.js';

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



function makeContourView(angleDegrees, color = [165, 170, 185]) {
  const width = 128;
  const height = 160;
  const mask = new Uint8Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const top = 8;
  const bottom = 151;
  const addRun = (y, center, radius) => {
    const left = Math.max(0, Math.floor(center - radius));
    const right = Math.min(width - 1, Math.ceil(center + radius));
    for (let x = left; x <= right; x += 1) {
      const offset = y * width + x;
      mask[offset] = 1;
      pixels.set([...color, 255], offset * 4);
    }
  };
  const cardinalFrontBack = Math.min(
    Math.abs(angleDegrees), Math.abs(angleDegrees - 180), Math.abs(angleDegrees - 360)
  ) <= 2;
  for (let y = top; y <= bottom; y += 1) {
    const t = (y - top) / (bottom - top);
    if (cardinalFrontBack) {
      if (t < 0.25) {
        const u = t / 0.25;
        addRun(y, 64, 7 + 6 * Math.sin(u * Math.PI));
      } else if (t < 0.29) addRun(y, 64, 4);
      else if (t < 0.40) addRun(y, 64, 10 + 3 * Math.sin((t - 0.29) / 0.11 * Math.PI));
      else if (t < 0.60) addRun(y, 64, 12 + 7 * ((t - 0.40) / 0.20));

      // Distinct sleeve runs, separated from the jacket silhouette.
      if (t >= 0.30 && t <= 0.60) {
        const blend = (t - 0.30) / 0.30;
        const offset = 24 - 5 * blend;
        const radius = 4.2 - 1.0 * blend;
        addRun(y, 64 - offset, radius);
        addRun(y, 64 + offset, radius);
      }
      // Independent lower-leg runs after the skirt hem.
      if (t >= 0.61 && t <= 0.985) {
        const legRadius = t < 0.78 ? 5.0 : 3.5;
        addRun(y, 54, legRadius);
        addRun(y, 74, legRadius);
      }
      if (t > 0.965) {
        addRun(y, 53, 6.2);
        addRun(y, 75, 6.2);
      }
    } else {
      // Side silhouettes provide front/back placement. A detached sleeve run
      // sits on the image side that projects to canonical +Z at 90°/270°.
      const radius = t < 0.25 ? 8 + 2 * Math.sin(t / 0.25 * Math.PI)
        : t < 0.58 ? 9 : t < 0.755 ? 12 : t < 0.985 ? 5 : 8;
      addRun(y, 64, radius);
      if (t >= 0.30 && t <= 0.60) {
        const sine = Math.sin(angleDegrees * Math.PI / 180);
        const frontScreenSide = -Math.sign(sine);
        addRun(y, 64 + frontScreenSide * 18, 3.5);
      }
    }
  }
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!mask[y * width + x]) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return {
    width, height, mask, pixels, angleDegrees,
    bounds: { minX, maxX, minY, maxY, width: maxX - minX + 1,
      height: maxY - minY + 1, centerX: (minX + maxX) / 2 }
  };
}

function makeSkirtView(angleDegrees, color = [165, 170, 185]) {
  const width = 128;
  const height = 160;
  const mask = new Uint8Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  const top = 8;
  const bottom = 151;
  const isFrontBack = Math.min(
    Math.abs(angleDegrees), Math.abs(angleDegrees - 180), Math.abs(angleDegrees - 360)
  ) <= 2;
  const addRun = (y, center, radius) => {
    const left = Math.max(0, Math.floor(center - radius));
    const right = Math.min(width - 1, Math.ceil(center + radius));
    for (let x = left; x <= right; x += 1) {
      const offset = y * width + x;
      mask[offset] = 1;
      pixels.set([...color, 255], offset * 4);
    }
  };
  for (let y = top; y <= bottom; y += 1) {
    const t = (y - top) / (bottom - top);
    if (t < 0.23) addRun(y, 64, 8 + 3 * Math.sin((t / 0.23) * Math.PI));
    else if (t < 0.31) addRun(y, 64, 11);
    else if (t < 0.53) addRun(y, 64, 14);
    else if (t < 0.79) addRun(y, 64, isFrontBack ? 24 : 13);
    else if (!isFrontBack) addRun(y, 64, 5);

    if (isFrontBack && t >= 0.31 && t <= 0.53) {
      addRun(y, 41, 4);
      addRun(y, 87, 4);
    }
    if (isFrontBack && t >= 0.80 && t <= 0.99) {
      addRun(y, 54, 4);
      addRun(y, 74, 4);
    }
  }
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!mask[y * width + x]) continue;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  return {
    width, height, mask, pixels, angleDegrees,
    bounds: { minX, maxX, minY, maxY, width: maxX - minX + 1,
      height: maxY - minY + 1, centerX: (minX + maxX) / 2 }
  };
}

function makeConnectedSideView(angleDegrees, color = [55, 60, 70]) {
  const view = makeContourView(angleDegrees, color);
  const screenSide = -Math.sign(Math.sin(angleDegrees * Math.PI / 180));
  const bridgeCenter = 64 + screenSide * 18;
  for (let y = 8; y <= 151; y += 1) {
    const t = (y - 8) / (151 - 8);
    if (t < 0.30 || t > 0.60) continue;
    const left = Math.min(64, bridgeCenter);
    const right = Math.max(64, bridgeCenter);
    for (let x = left; x <= right; x += 1) {
      const offset = y * view.width + x;
      view.mask[offset] = 1;
      view.pixels.set([...color, 255], offset * 4);
    }
  }
  return view;
}

export async function runTemplateFittingTests() {
  const defaultResolutionFit = fitTemplateProfiles([
    makeContourView(0), makeContourView(90), makeContourView(180), makeContourView(270)
  ], { targetHeight: 1.8 });
  assert.equal(defaultResolutionFit.sampleCount, 96,
    'the default head/profile fit must use enough vertical rows to retain nose and chin contours');
  const normalizedFitAdjustments = normalizeTemplateShapeAdjustments({ headWidth: 99, legGap: -99, handSize: 12, unknownKey: 20 });
  assert.equal(normalizedFitAdjustments.headWidth, 35, 'Fit Studio adjustments must clamp excessive positive values');
  assert.equal(normalizedFitAdjustments.legGap, -35, 'Fit Studio adjustments must clamp excessive negative values');
  assert.equal(normalizedFitAdjustments.handSize, 12);
  assert.equal(Object.hasOwn(normalizedFitAdjustments, 'unknownKey'), false, 'Fit Studio must ignore unknown adjustment fields');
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

  assert.equal(fitted.crossSectionDiagnostics.method, 'genuine-view-projection-strip-intersection',
    'the core must be fitted from genuine camera silhouette intervals instead of an ellipse-only cross section');
  assert.equal(fitted.crossSectionDiagnostics.sourceViewCount, 8);
  const measuredSection = fitted.profiles[18];
  assert.equal(measuredSection.viewBounds.filter(Boolean).length, 8,
    'each genuine camera must retain its measured central silhouette interval at supported heights');
  const measuredPlanes = buildViewSectionPlanes(measuredSection.viewBounds);
  assert.ok(measuredPlanes && measuredPlanes.length >= 8,
    'multiple view intervals must create a bounded 2D strip intersection');
  assert.ok(evaluateViewConstrainedSectionDistance(0, 0, measuredPlanes) < 0,
    'the common center of consistent camera intervals must remain inside the fitted cross section');
  for (const bound of measuredSection.viewBounds) {
    const angle = bound.angleDegrees * Math.PI / 180;
    const normal = [Math.cos(angle), Math.sin(angle)];
    const radius = Math.max(Math.abs(bound.min), Math.abs(bound.max));
    const tangent = [normal[0] * radius, normal[1] * radius];
    assert.ok(evaluateViewConstrainedSectionDistance(tangent[0], tangent[1], measuredPlanes, 0.002) < 0.025,
      'the generated section must stay close to each measured camera silhouette support');
    const outside = [normal[0] * (bound.max + 0.035), normal[1] * (bound.max + 0.035)];
    assert.ok(evaluateViewConstrainedSectionDistance(outside[0], outside[1], measuredPlanes, 0.002) > 0,
      "the camera measured outer silhouette interval must constrain the section from expanding past it");
  }
  const asymmetricPlanes = buildViewSectionPlanes([
    { angleDegrees: 0, min: -0.58, max: 0.42 },
    { angleDegrees: 90, min: -0.24, max: 0.34 },
    { angleDegrees: 45, min: -0.54, max: 0.54 }
  ]);
  assert.ok(asymmetricPlanes, 'three non-collinear genuine-view intervals should close a bounded section');
  assert.ok(evaluateViewConstrainedSectionDistance(0, 0, asymmetricPlanes) < 0);
  assert.ok(evaluateViewConstrainedSectionDistance(0.46, 0, asymmetricPlanes) > 0,
    'asymmetric right-side silhouette bounds must remain asymmetric rather than being recentered into an ellipse');

  const adaptiveRounding = getViewSectionRoundingRadius({ width: 0.25, depth: 0.12 }, 1.8);
  assert.ok(adaptiveRounding > 0.012 && adaptiveRounding <= 0.014,
    'measured sections should receive visibly useful but character-height-bounded corner rounding');
  const cardinalPlanes = buildViewSectionPlanes([
    { angleDegrees: 0, min: -0.30, max: 0.30 },
    { angleDegrees: 90, min: -0.20, max: 0.20 }
  ]);
  const roundedSide = evaluateViewConstrainedSectionDistance(0.30, 0, cardinalPlanes, adaptiveRounding);
  const roundedCorner = evaluateViewConstrainedSectionDistance(0.30, 0.20, cardinalPlanes, adaptiveRounding);
  assert.ok(Math.abs(roundedSide) < 0.002,
    'profile-local rounding must retain the directly observed cardinal silhouette along each measured face');
  assert.ok(roundedCorner > 0.008,
    'profile-local rounding must soften the otherwise rectangular corner between sparse cardinal views');

  // A tall hair extension shifts the full mask bounding-box midpoint onto a
  // detached narrow arm run. Registration must still select the widest
  // mid-body foreground run (the torso), exactly as the production hull does.
  const offsetSideView = makeView(90, 24, [150, 160, 175]);
  offsetSideView.mask.fill(0);
  const addFixtureRun = (y, left, right) => {
    for (let x = left; x <= right; x += 1) offsetSideView.mask[y * offsetSideView.width + x] = 1;
  };
  for (let y = 14; y <= 45; y += 1) addFixtureRun(y, 80, 119);
  for (let y = 46; y <= 115; y += 1) {
    addFixtureRun(y, 50, 80);
    addFixtureRun(y, 82, 90);
  }
  for (let y = 116; y <= 145; y += 1) addFixtureRun(y, 54, 74);
  offsetSideView.bounds = {
    minX: 50, maxX: 119, minY: 14, maxY: 145,
    width: 70, height: 132, centerX: 84.5, centerY: 79.5,
    halfWidth: 34.5, halfHeight: 65.5
  };
  const offsetFit = fitTemplateProfiles([
    makeView(0, 24, [220, 150, 135]), offsetSideView,
    makeView(180, 24, [205, 145, 130])
  ], { targetHeight: 1.8, profileSamples: 36 });
  const sideRegistration = offsetFit.sideProfileDiagnostics.centerlineDiagnostics;
  const registeredSide = sideRegistration.views.find((view) => view.angleDegrees === 90);
  assert.equal(sideRegistration.method, 'shared-widest-mid-body-foreground-run');
  assert.ok(Math.abs(registeredSide.centerX - 65) < 0.6,
    'side registration must use the torso run instead of the bbox-centred detached arm');
  assert.ok(Math.abs(registeredSide.offsetFromBoundsCenter) > 15,
    'the registered torso origin must remain distinct from an intentionally biased mask bounding-box midpoint');

  // Foreground-only sub-pixel projection should interpolate colors smoothly
  // without importing transparent/background taps at a silhouette boundary.
  const gradientView = { ...views[0], templateCenterX: 64,
    pixels: new Uint8ClampedArray(128 * 160 * 4) };
  for (let y = 0; y < gradientView.height; y += 1) {
    for (let x = 0; x < gradientView.width; x += 1) {
      const offset = (y * gradientView.width + x) * 4;
      gradientView.pixels[offset] = Math.round(x * 1.5);
      gradientView.pixels[offset + 1] = Math.round(y * 1.2);
      gradientView.pixels[offset + 2] = 50;
      gradientView.pixels[offset + 3] = 255;
    }
  }
  const projected = sampleTemplateViewColor([gradientView],
    [(0.5 * 1.8) / gradientView.bounds.height,
      (0.5 - 66.5 / gradientView.bounds.height) * 1.8, 0], [0, 0, 1], 1.8);
  assert.ok(projected, 'a correctly projected foreground sample should be available');
  assert.ok(Math.abs(projected[0] - (64.5 * 1.5 / 255)) < 0.01,
    'sub-pixel red sampling should use bilinear interpolation');
  assert.ok(Math.abs(projected[1] - (80.5 * 1.2 / 255)) < 0.01,
    'sub-pixel green sampling should use bilinear interpolation');

  const edgeView = { ...gradientView, mask: new Uint8Array(128 * 160) };
  edgeView.mask[80 * 128 + 64] = 1;
  for (let pixel = 0; pixel < 128 * 160; pixel += 1) {
    edgeView.pixels[pixel * 4] = 255;
    edgeView.pixels[pixel * 4 + 1] = 0;
    edgeView.pixels[pixel * 4 + 2] = 0;
  }
  const edgeColor = sampleTemplateViewColor([edgeView],
    [(0.5 * 1.8) / edgeView.bounds.height,
      (0.5 - 66 / edgeView.bounds.height) * 1.8, 0], [0, 0, 1], 1.8);
  assert.ok(edgeColor && edgeColor[0] > 0.98 && edgeColor[1] < 0.01,
    'masked bilinear sampling must not blend background pixels across the silhouette edge');
  const distantColor = sampleTemplateViewColor([edgeView],
    [(4 * 1.8) / edgeView.bounds.height,
      (0.5 - 66 / edgeView.bounds.height) * 1.8, 0], [0, 0, 1], 1.8);
  assert.equal(distantColor, null, 'color projection must reject pixels more than two pixels outside the mask');
  const axialFallbackViews = views.map((view) => ({ ...view, templateCenterX: view.bounds.centerX }));
  const topSurfacePosition = [
    (0.5 * 1.8) / views[0].bounds.height,
    (0.5 - 66.5 / views[0].bounds.height) * 1.8, 0
  ];
  assert.equal(sampleTemplateViewColor(axialFallbackViews,
    topSurfacePosition, [0.12, 0.985, 0.02], 1.8), null,
  'front/back photographs must not be projected onto an unobserved top-facing surface');
  assert.equal(sampleTemplateViewColor(axialFallbackViews,
    topSurfacePosition, [0.12, -0.985, -0.02], 1.8), null,
  'front/back photographs must not be projected onto an unobserved underside');

  const localColorPositions = new Float32Array([
    0, 0, 0,
    0.010, 0.004, 0.004,
    0.8, 0, 0
  ]);
  const localColorNormals = new Float32Array([
    1, 0, 0,
    0, 1, 0,
    0, 1, 0
  ]);
  const localColors = new Float32Array([
    0.18, 0.36, 0.72,
    0.62, 0.66, 0.72,
    0.62, 0.66, 0.72
  ]);
  const directlyObserved = new Uint8Array([1, 0, 0]);
  const localFill = fillUnobservedTopBottomColors(
    localColorPositions, localColorNormals, localColors, directlyObserved, 1.8
  );
  assert.equal(localFill.filledCount, 1,
    'an unsupported top surface close to a directly observed mesh vertex should receive a local color continuation');
  assert.equal(localFill.unfilledCount, 1,
    'a distant unsupported underside must remain neutral instead of borrowing a remote photo color');
  assert.ok(localColors[3] < 0.35 && localColors[5] > 0.55,
    'local top-surface color should remain close to its observed neighbor');
  assert.ok(localColors[6] > 0.60 && localColors[8] > 0.68,
    'unsupported surface interiors must retain the neutral fallback color');

  // Keep crisp line art intact at a sharp source-photo boundary instead of
  // averaging dark outlines into grey halos. Smooth gradients must still use
  // bilinear interpolation (covered above).
  const sharpEdgeView = {
    ...gradientView,
    templateCenterX: 64,
    mask: new Uint8Array(128 * 160).fill(1),
    pixels: new Uint8ClampedArray(128 * 160 * 4)
  };
  for (let y = 0; y < sharpEdgeView.height; y += 1) {
    for (let x = 0; x < sharpEdgeView.width; x += 1) {
      const offset = (y * sharpEdgeView.width + x) * 4;
      const channel = x >= 65 ? 255 : 0;
      sharpEdgeView.pixels[offset] = channel;
      sharpEdgeView.pixels[offset + 1] = channel;
      sharpEdgeView.pixels[offset + 2] = channel;
      sharpEdgeView.pixels[offset + 3] = 255;
    }
  }
  const edgePixelY = 80;
  const edgePixelPosition = (pixelX) => [
    (pixelX - sharpEdgeView.templateCenterX) * 1.8 / sharpEdgeView.bounds.height,
    (0.5 - (edgePixelY - sharpEdgeView.bounds.minY) / sharpEdgeView.bounds.height) * 1.8,
    0
  ];
  const crispDarkEdge = sampleTemplateViewColor([sharpEdgeView], edgePixelPosition(64.2), [0, 0, 1], 1.8);
  const crispLightEdge = sampleTemplateViewColor([sharpEdgeView], edgePixelPosition(64.8), [0, 0, 1], 1.8);
  assert.ok(crispDarkEdge && crispDarkEdge[0] < 0.08,
    'high-contrast source texels must not be averaged into a grey fringe on the dark side of a line-art edge');
  assert.ok(crispLightEdge && crispLightEdge[0] > 0.92,
    'high-contrast source texels must retain the light-side detail across a line-art edge');

  // A tiny triangular opening from an exact-zero isosurface corner is capped,
  // but larger boundaries are deliberately left visible for diagnostics.
  const openTetra = repairSmallBoundaryLoops(
    [0, 0, 0, 0.025, 0, 0, 0.0125, 0.022, 0, 0.0125, 0.010, 0.018],
    [0, 1, 3, 1, 2, 3, 2, 0, 3],
    { maxLoopEdges: 6, maxLoopRadius: 0.04 }
  );
  assert.equal(openTetra.cappedLoopCount, 1, 'small triangular boundary loops should be capped');
  assert.equal(openTetra.topology.boundaryEdgeCount, 0, 'capped triangular loop should become closed');
  assert.equal(openTetra.topology.nonManifoldEdgeCount, 0, 'boundary capping must preserve manifold edge use');

  const fourCardinalViews = [
    makeContourView(0, [180, 145, 135]),
    makeContourView(90, [55, 60, 70]),
    makeContourView(180, [45, 50, 65]),
    makeContourView(270, [55, 60, 70])
  ];
  const contourTracks = fitContourComponentTracks(fourCardinalViews, { targetHeight: 1.8 });
  assert.equal(contourTracks.genuineCardinalViews, 2,
    'only genuine front/back photos should drive lateral limb-contour tracks');
  assert.ok(contourTracks.arms.left.supportedSamples > 8
    && contourTracks.arms.right.supportedSamples > 8,
  'front/back horizontal runs should provide separate arm centerlines');
  assert.ok(contourTracks.legs.left.supportedSamples > 8
    && contourTracks.legs.right.supportedSamples > 8,
  'front/back horizontal runs should provide separate leg centerlines');
  assert.ok(contourTracks.arms.left.points.every((point) => point.centerX < 0)
    && contourTracks.arms.right.points.every((point) => point.centerX > 0),
  'rear-camera image mirroring must preserve canonical character left/right assignment');
  assert.ok(contourTracks.supportedArmDepthSamples > 8,
    'genuine side silhouettes should constrain the fore/aft arm placement');
  assert.ok(contourTracks.supportedLegDepthSamples > 8,
    'genuine side silhouettes should also constrain the lower-limb depth profile');
  const supportedArmDepthRadii = contourTracks.armDepth.points
    .filter((point) => point.observations > 0).map((point) => point.radiusZ);
  const supportedLegDepthRadii = contourTracks.legDepth.points
    .filter((point) => point.observations > 0).map((point) => point.radiusZ);
  assert.ok(supportedArmDepthRadii.length > 8 && Math.max(...supportedArmDepthRadii) >= 0.068,
    'side-supported sleeves must receive a genuinely volumetric, bounded depth radius');
  assert.ok(supportedLegDepthRadii.length > 8 && Math.max(...supportedLegDepthRadii) >= 0.050,
    'side-supported lower limbs must use measured depth instead of a thin fixed fraction');
  const supportedDepthPoints = contourTracks.armDepth.points.filter((point) => point.observations > 0);
  assert.ok(supportedDepthPoints.length > 8
    && supportedDepthPoints.every((point) => point.centerZ < 0 && point.centerZ > -1.8 * 0.12),
  '90° and 270° side silhouettes must place the arms in the bounded posterior depth track');

  // Real side masks often merge the hanging sleeve with the jacket. They must
  // still constrain the arm-depth envelope even when each sampled row has only
  // one continuous foreground run (the exact failure in the v0.7.4 capture).
  const connectedSideViews = [makeConnectedSideView(90), makeConnectedSideView(270)];
  const connectedSideY = Math.round(8 + 0.45 * 143);
  for (const view of connectedSideViews) {
    let runCount = 0;
    let inRun = false;
    for (let x = 0; x < view.width; x += 1) {
      const foreground = view.mask[connectedSideY * view.width + x] !== 0;
      if (foreground && !inRun) runCount += 1;
      inRun = foreground;
    }
    assert.equal(runCount, 1, 'the side regression must contain a single connected sleeve/torso foreground run');
  }
  const connectedSideTracks = fitContourComponentTracks(connectedSideViews, { targetHeight: 1.8 });
  assert.ok(connectedSideTracks.supportedArmDepthSamples > 8,
    'connected side silhouettes must provide arm-depth support without a detached sleeve run');
  assert.ok(connectedSideTracks.armDepth.points.some((point) => point.observations > 0 && point.centerZ < 0),
    'connected side silhouettes must produce a negative, measured posterior arm-depth track');
  assert.ok(Math.max(...connectedSideTracks.armDepth.points.filter((point) => point.observations > 0)
    .map((point) => point.radiusZ)) >= 0.068,
  'connected sleeve/torso masks must still produce a rounded arm-depth envelope');

  // Template photo projection must share the same right-handed horizontal
  // transform as projectHeightNormalizedPoint: X*cos(theta) + Z*sin(theta).
  // An asymmetric horizontal gradient makes a mirrored 90°/270° sample fail.
  const makeHorizontalGradientView = (angleDegrees) => {
    const view = makeView(angleDegrees, 24, [0, 0, 0]);
    view.templateCenterX = 64;
    for (let y = 0; y < view.height; y += 1) {
      for (let x = 0; x < view.width; x += 1) {
        const offset = (y * view.width + x) * 4;
        view.pixels[offset] = Math.round(x * 2);
        view.pixels[offset + 1] = 0;
        view.pixels[offset + 2] = 0;
        view.pixels[offset + 3] = 255;
      }
    }
    return view;
  };
  const sideDepthPoint = [0, 0, 0.12];
  const rightProjectionView = makeHorizontalGradientView(90);
  const rightProjectionX = 64 + sideDepthPoint[2] * rightProjectionView.bounds.height / 1.8;
  const rightProjectionColor = sampleTemplateViewColor(
    [rightProjectionView], sideDepthPoint, [1, 0, 0], 1.8
  );
  assert.ok(rightProjectionColor
    && Math.abs(rightProjectionColor[0] - rightProjectionX * 2 / 255) < 0.01,
  'the genuine Right (90°) camera must sample positive model depth on the right side of its image');

  const leftProjectionView = makeHorizontalGradientView(270);
  const leftProjectionX = 64 - sideDepthPoint[2] * leftProjectionView.bounds.height / 1.8;
  const leftProjectionColor = sampleTemplateViewColor(
    [leftProjectionView], sideDepthPoint, [-1, 0, 0], 1.8
  );
  assert.ok(leftProjectionColor
    && Math.abs(leftProjectionColor[0] - leftProjectionX * 2 / 255) < 0.01,
  'the genuine Left (270°) camera must sample positive model depth on the left side of its image');
  assert.ok(Math.abs(rightProjectionColor[0] - leftProjectionColor[0]) > 0.08,
    'opposed side cameras must not silently reuse mirrored horizontal texels');

  const faceRegion = { center: [0, 0, 0.08], radii: [0.18, 0.18, 0.16] };
  const facialSamplePosition = [0, 0, 0.08];
  const frontalFaceColor = sampleTemplateViewColor(
    [rightProjectionView, leftProjectionView, ...views.filter((view) => view.angleDegrees === 0)
      .map((view) => ({ ...view, templateCenterX: view.bounds.centerX }))],
    facialSamplePosition, [0.72, 0, 0.70], 1.8,
    { faceRegion, regionPosition: facialSamplePosition }
  );
  assert.ok(frontalFaceColor && frontalFaceColor[0] > 0.7,
    'the frontal photo must own the facial feature patch even when a side camera is also facing the triangle');
  assert.equal(sampleTemplateViewColor(
    [rightProjectionView, leftProjectionView], facialSamplePosition, [1, 0, 0], 1.8,
    { faceRegion, regionPosition: facialSamplePosition }
  ), null, 'a side profile must not paint a second eye/cheek onto the frontal facial region');
  const outsideFaceSideColor = sampleTemplateViewColor(
    [rightProjectionView], [0.4, 0, 0.08], [1, 0, 0], 1.8,
    { faceRegion, regionPosition: [0.4, 0, 0.08] }
  );
  assert.ok(outsideFaceSideColor,
    'side photographs must remain eligible for the surrounding head and hair outside the facial region');

  // The anterior face zone must include the temple/cheek side surface, not
  // just the central frontal patch. Rear hair remains available to the side
  // cameras beyond the measured anterior-depth boundary.
  const anteriorHeadFaceBand = {
    shape: 'anterior-head-face-band',
    center: [0, 0, 0.08],
    radii: [0.26, 0.18, 0.18],
    minZ: -0.05,
    maxZ: 0.20
  };
  const lateralProfileFace = sampleTemplateViewColor(
    [rightProjectionView], [0.20, 0, 0.08], [1, 0, 0], 1.8,
    { faceRegion: anteriorHeadFaceBand, regionPosition: [0.20, 0, 0.08] }
  );
  assert.equal(lateralProfileFace, null,
    'a profile camera must not put its eye/cheek on the lateral temple surface of the same face');
  const rearHairColor = sampleTemplateViewColor(
    [rightProjectionView], [0.20, 0, -0.08], [1, 0, 0], 1.8,
    { faceRegion: anteriorHeadFaceBand, regionPosition: [0.20, 0, -0.08] }
  );
  assert.ok(rearHairColor,
    'the anterior face ownership band must stop before the rear skull so profile hair remains textured');

  const faceFillPositions = new Float32Array([
    0.180, 0.000, 0.080,
    0.215, 0.004, 0.082,
    0.32, 0.000, 0.080
  ]);
  const faceFillColors = new Float32Array([
    0.72, 0.43, 0.34,
    0.62, 0.66, 0.72,
    0.62, 0.66, 0.72
  ]);
  const faceFillObserved = new Uint8Array([1, 0, 0]);
  const faceFill = fillUnobservedFaceColors(
    faceFillPositions, faceFillColors, faceFillObserved, anteriorHeadFaceBand, 1.8, { radius: 0.085 }
  );
  assert.equal(faceFill.filledCount, 1,
    'the unobserved cheek surface should continue color locally from the front-owned facial patch');
  assert.equal(faceFill.unfilledCount, 0,
    'vertices outside the frontal face region must remain untouched rather than being counted as facial fill targets');
  assert.ok(faceFillColors[3] > 0.60 && faceFillColors[5] < 0.55,
    'local cheek continuation should preserve a compatible skin-tone color');
  assert.ok(Math.abs(faceFillColors[6] - 0.62) < 1e-6
    && Math.abs(faceFillColors[7] - 0.66) < 1e-6
    && Math.abs(faceFillColors[8] - 0.72) < 1e-6,
  'outside-face hair/skull colors must not be changed by the face-only continuation');

  // A side silhouette is intentionally asymmetric above the torso: the
  // character's face projects forward while the rear hair extends backward.
  // Right and Left source images must normalize to the same canonical +Z shape.
  const makeAsymmetricSideView = (angleDegrees) => {
    const view = makeView(angleDegrees, 24, [165, 170, 185]);
    view.mask.fill(0);
    const top = 14;
    const bottom = 145;
    const leftHead = angleDegrees === 90 ? -18 : -34;
    const rightHead = angleDegrees === 90 ? 34 : 18;
    const leftBody = -18;
    const rightBody = 18;
    for (let y = top; y <= bottom; y += 1) {
      const isHead = y <= 52;
      const left = 64 + (isHead ? leftHead : leftBody);
      const right = 64 + (isHead ? rightHead : rightBody);
      for (let x = left; x <= right; x += 1) {
        const offset = y * view.width + x;
        view.mask[offset] = 1;
        view.pixels.set([165, 170, 185, 255], offset * 4);
      }
    }
    view.bounds = {
      minX: 30, maxX: 98, minY: top, maxY: bottom,
      width: 69, height: bottom - top + 1, centerX: 64
    };
    return view;
  };
  const asymmetricSideViews = [
    makeView(0, 24, [220, 150, 135]),
    makeAsymmetricSideView(90),
    makeView(180, 24, [205, 145, 130]),
    makeAsymmetricSideView(270)
  ];
  const asymmetricProfileFit = fitTemplateProfiles(asymmetricSideViews, {
    targetHeight: 1.8, profileSamples: 36
  });
  const headProfileIndex = Math.round(0.15 * (asymmetricProfileFit.profiles.length - 1));
  const torsoProfileIndex = Math.round(0.45 * (asymmetricProfileFit.profiles.length - 1));
  assert.equal(asymmetricProfileFit.sideProfileDiagnostics.contributingViewCount, 2,
    'both genuine opposed side views must contribute to the asymmetric profile');
  assert.ok(asymmetricProfileFit.sideProfileDiagnostics.supportedSections >= 24,
    'side silhouettes must constrain a broad set of height sections');
  assert.ok(asymmetricProfileFit.profiles[headProfileIndex].depthCenter > 0.05,
    'the measured head/face profile must retain its anterior offset instead of being centred');
  assert.ok(Math.abs(asymmetricProfileFit.profiles[torsoProfileIndex].depthCenter) < 0.025,
    'a centred torso must not inherit the head-only anterior offset');
  const reversedAsymmetricFit = fitTemplateProfiles([...asymmetricSideViews].reverse(), {
    targetHeight: 1.8, profileSamples: 36
  });
  const noseSideViews = [
    makeView(0, 24, [220, 150, 135]),
    makeAsymmetricSideView(90),
    makeView(180, 24, [205, 145, 130]),
    makeAsymmetricSideView(270)
  ];
  for (const view of noseSideViews.filter((item) => item.angleDegrees === 90 || item.angleDegrees === 270)) {
    // A short anterior protrusion in the side silhouette represents the nose
    // tip. The opposing profile mirrors its screen edge but resolves to +Z.
    for (let y = 34; y <= 35; y += 1) {
      const startX = view.angleDegrees === 90 ? 99 : 26;
      const endX = view.angleDegrees === 90 ? 102 : 29;
      for (let x = startX; x <= endX; x += 1) {
        const offset = y * view.width + x;
        view.mask[offset] = 1;
        view.pixels.set([165, 170, 185, 255], offset * 4);
      }
    }
    view.bounds.minX = 26;
    view.bounds.maxX = 102;
    view.bounds.width = 77;
  }
  const featurePreservingFaceFit = fitTemplateProfiles(noseSideViews, {
    targetHeight: 1.8, profileSamples: 96
  });
  const noseIndex = Math.round(0.155 * (featurePreservingFaceFit.profiles.length - 1));
  const noseFront = featurePreservingFaceFit.profiles[noseIndex].depthCenter
    + featurePreservingFaceFit.profiles[noseIndex].depth;
  const neighboringFront = Math.max(
    featurePreservingFaceFit.profiles[noseIndex - 2].depthCenter + featurePreservingFaceFit.profiles[noseIndex - 2].depth,
    featurePreservingFaceFit.profiles[noseIndex + 2].depthCenter + featurePreservingFaceFit.profiles[noseIndex + 2].depth
  );
  assert.ok(noseFront > neighboringFront + 0.018,
    'the higher-resolution head profile must retain a bounded nose-tip protrusion instead of smoothing it into an oval');
  assert.equal(featurePreservingFaceFit.sideProfileDiagnostics.faceContourPolicy,
    'bounded-raw-side-profile-relief-preserved-from-forehead-through-chin');
  assert.ok(Math.abs(reversedAsymmetricFit.profiles[headProfileIndex].depthCenter
    - asymmetricProfileFit.profiles[headProfileIndex].depthCenter) < 1e-5,
  'side-profile fitting must not depend on whether Right or Left was uploaded first');
  const asymmetricSideMesh = await reconstructTemplateGuidedMesh(asymmetricSideViews, {
    resolution: 48, profileSamples: 36
  });
  assert.ok(asymmetricSideMesh.templateFit.faceCore.center[2] > 0.08,
    'the generated face core must follow the measured anterior head offset');
  assert.equal(asymmetricSideMesh.surfaceDiagnostics.watertight, true,
    'asymmetric side-profile fitting must preserve the closed unified surface');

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
    assert.equal(mesh.surfaceDiagnostics.watertight, true, 'unified shell topology: ' + JSON.stringify(mesh.surfaceDiagnostics));
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.topBottomSurfaceFallback,
      'bounded-local-observed-surface-color-with-neutral-unsupported-core',
      'top/bottom fallback must use bounded nearby observed colors and leave unsupported interiors neutral');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.localSurfaceColorFallback,
      'bounded-nearest-observed-surface-color');
    assert.ok(mesh.surfaceDiagnostics.implicitGrid.localSurfaceColorFallbackVertexCount > 0,
      'the maintained synthetic mesh should locally fill some top/bottom vertices from directly observed neighbors');
    let maxY = -Infinity, minY = Infinity;
    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {
      const y = mesh.positions[vertex * 3 + 1];
      maxY = Math.max(maxY, y); minY = Math.min(minY, y);
    }
    const poleBand = Math.max(0.008, mesh.dimensions.height * 0.012);
    const topNormals = [], bottomNormals = [];
    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {
      const y = mesh.positions[vertex * 3 + 1];
      const normalY = mesh.normals[vertex * 3 + 1];
      if (y >= maxY - poleBand) topNormals.push(normalY);
      if (y <= minY + poleBand) bottomNormals.push(normalY);
    }
    const average = (values) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    assert.ok(topNormals.length >= 3 && average(topNormals) > 0.45,
      'top pole normals must point upward in world space');
    assert.ok(bottomNormals.length >= 3 && average(bottomNormals) < -0.45,
      'bottom pole normals must point downward in world space');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.gradientOrientation, 'world-x-right-y-up-z-forward');
    assert.equal(mesh.templateFit.components.length, 1,
      'the component proxy must now export one blended surface instead of intersecting closed shells');
    assert.equal(mesh.templateFit.componentNames[0], 'unified-smooth-union-surface');
    assert.equal(mesh.templateFit.components[0].vertexCount, mesh.vertexCount);
    assert.equal(mesh.templateFit.components[0].triangleCount, mesh.faceCount);
    assert.ok(mesh.templateFit.shapeGroups.includes('left-arm'));
    assert.ok(mesh.templateFit.shapeGroups.includes('right-leg'));
    assert.ok(mesh.templateFit.shapeGroups.includes('face-core'));
    assert.equal(mesh.templateFit.isUnifiedSurface, true,
      'the implicit union must connect the body, limbs, face, hands, and shoes');
    const appendageDiagnostics = mesh.templateFit.appendageDiagnostics;
    assert.ok(appendageDiagnostics.armDepthCenterSeparation >= 0.025,
      'the left and right sleeves must retain a bounded depth stagger instead of collapsing into one side-view ribbon');
    assert.ok(Math.abs(appendageDiagnostics.leftArmCenterZ - appendageDiagnostics.rightArmCenterZ)
      <= 1.8 * 0.036,
    'the mirrored sleeve-depth prior must remain tightly bounded');
    assert.ok(appendageDiagnostics.palmRadii[0] >= 0.039
      && appendageDiagnostics.palmRadii[1] >= 0.055
      && appendageDiagnostics.palmRadii[2] >= 0.032,
    'wrist-to-palm geometry must be larger than the previous tiny spherical hand proxy');
    assert.equal(appendageDiagnostics.thumbVolumeCount, 2,
      'both hands must include a fused outward thumb volume');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.thumbVolumeCount, 2);
    assert.ok(mesh.surfaceDiagnostics.watertight,
      'the added palm/thumb volumes must preserve the single watertight surface');
    assert.equal(mesh.surfaceDiagnostics.connectedComponentCount, 1);
    assert.equal(mesh.surfaceDiagnostics.boundaryEdgeCount, 0);
    assert.equal(mesh.surfaceDiagnostics.nonManifoldEdgeCount, 0);
    assert.equal(mesh.surfaceMethod, 'smooth-union-sdf-marching-tetrahedra');
    assert.ok(mesh.surfaceDiagnostics.implicitGrid.activeCells > 0);
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.armBlend, 'measured-posterior-side-depth-with-mirrored-profile-stagger-and-extended-shoulder-taper');
    assert.ok(appendageDiagnostics.leftArmCenterZ < 0 && appendageDiagnostics.rightArmCenterZ < 0,
      'the final arm surface and both hand anchors must sit behind the torso centreline');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.legBlend, 'measured-side-depth-with-left-right-stagger-and-extended-hip-taper');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.shoulderBlend, 'broad-at-deltoid-tapering-through-upper-arm');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.hipBlend, 'broad-at-hip-tapering-through-upper-thigh');
    assert.ok(mesh.templateFit.faceCore.radii[2] > 0
      && mesh.templateFit.faceCore.radii[2] < fitted.profiles[6].depth * 0.5,
    'face proxy depth must stay close to the head envelope instead of projecting a large face mask');
    assert.ok(mesh.templateFit.faceProjectionRegion.radii[0] > mesh.templateFit.faceCore.radii[0]
      && mesh.templateFit.faceProjectionRegion.radii[1] > mesh.templateFit.faceCore.radii[1],
    'frontal texture ownership must span the brows, eyes, nose, mouth and chin instead of only a tiny face-core ellipsoid');
    assert.equal(mesh.templateFit.faceProjectionRegion.shape, 'anterior-head-face-band');
    assert.ok(mesh.templateFit.faceProjectionRegion.radii[0] > mesh.templateFit.faceCore.radii[0] * 2,
      'frontal ownership must reach the lateral temple surface, not stop at the central face ellipsoid');
    assert.ok(Number.isFinite(mesh.templateFit.faceProjectionRegion.minZ)
      && mesh.templateFit.faceProjectionRegion.maxZ > mesh.templateFit.faceProjectionRegion.minZ,
    'the anterior ownership band must preserve a measurable boundary before rear hair');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.faceRegionCameraPolicy,
      'front-camera-owns-temple-to-chin-anterior-head-band; profile-cameras-only-own-rear-hair');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.colorProjection, 'foreground-edge-preserving-bilinear-linear-light-consensus');
    const [gridX, gridY, gridZ] = mesh.surfaceDiagnostics.implicitGrid.dimensions;
    assert.ok(gridX <= 116 && gridY <= 264 && gridZ <= 86,
      'implicit surface sampling must stay inside the mobile/desktop memory bounds');
    assert.ok(mesh.surfaceDiagnostics.implicitGrid.sampledPoints <= 1_100_000,
      'the 96-resolution mobile preset must keep the SDF grid near one million samples');
    assert.equal(mesh.depthFusion.active, false, 'template proxy must not claim stereo depth fusion');
    assert.ok(mesh.surfaceDiagnostics.colorCoverage > 0.5, 'source photo colors should project onto most component vertices');
    assert.equal(mesh.viewCount, 8, 'the proxy should use all eight genuine directional views');
    assert.equal(mesh.templateFit.hasUVs, true, 'the optional proxy must provide real UV coordinates');
    assert.equal(mesh.templateFit.hasTextureAtlas, true, 'the optional proxy must return a packed source-photo atlas');
    assert.ok(mesh.textureAtlas && mesh.uvs.length === mesh.positions.length / 3 * 2,
      'export geometry must carry one UV pair per seam-preserving vertex');
    const neutralContourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 64, profileSamples: 36
    });
    assert.equal(neutralContourMesh.templateFit.crossSectionDiagnostics.method,
      'genuine-view-projection-strip-intersection',
      'production four-view geometry must use measured camera intervals, not only expose a diagnostic fitter');
    assert.equal(neutralContourMesh.templateFit.crossSectionDiagnostics.sourceViewCount, 4);
    assert.equal(neutralContourMesh.surfaceDiagnostics.implicitGrid.coreCrossSection,
      'genuine-view-projection-strip-intersection-with-adaptive-rounded-convex-corners');
    assert.equal(neutralContourMesh.surfaceDiagnostics.implicitGrid.coreCrossSectionViews, 4);
    assert.ok(neutralContourMesh.surfaceDiagnostics.implicitGrid.coreCrossSectionMeasuredIntervals > 40,
      'the production SDF must receive measured per-height constraints from all four cardinal photographs');

    const skirtViews = [0, 90, 180, 270].map((angle) => makeSkirtView(angle));
    const skirtFit = fitTemplateProfiles(skirtViews, { targetHeight: 1.8, profileSamples: 36 });
    const skirtProfile = skirtFit.profiles[Math.round(0.70 * (skirtFit.profiles.length - 1))];
    assert.ok(skirtProfile.width > 0.24 && skirtProfile.outerWidth > 0.24,
      'the synthetic lower-skirt view set must preserve its measured wide section at normalized height 0.70');
    assert.deepEqual(mesh.surfaceDiagnostics.implicitGrid.coreSectionRange, [0.015, 0.775],
      'the production SDF must keep the measured garment section through the lower skirt instead of ending at the upper thigh');
    assert.equal(mesh.surfaceDiagnostics.implicitGrid.coreCornerRounding,
      'shared-local-profile-radius-18-percent-capped-at-0.014-units');
    const skirtBandY = (0.5 - 0.70) * 1.8;
    const skirtBandXs = [];
    for (let vertex = 0; vertex < mesh.positions.length / 3; vertex += 1) {
      const x = mesh.positions[vertex * 3];
      const y = mesh.positions[vertex * 3 + 1];
      if (Math.abs(y - skirtBandY) <= 0.045) skirtBandXs.push(Math.abs(x));
    }
    assert.ok(skirtBandXs.length > 12 && Math.max(...skirtBandXs) > 0.24,
      'the production mesh must retain a broad measured lower-garment cross-section below the former core cutoff');

    const contourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 64, profileSamples: 36,
      shapeAdjustments: { headWidth: 35, headDepth: 35, shoulderWidth: 35, torsoWidth: 35,
        torsoDepth: 35, armThickness: 35, skirtFlare: 35, legGap: 35, legThickness: 35, handSize: 35 }
    });
    let maximumFitDisplacement = 0;
    for (let index = 0; index < Math.min(neutralContourMesh.positions.length, contourMesh.positions.length); index += 1) {
      maximumFitDisplacement = Math.max(maximumFitDisplacement,
        Math.abs(neutralContourMesh.positions[index] - contourMesh.positions[index]));
    }
    assert.ok(maximumFitDisplacement > 0.001,
      'non-zero Fit Studio values must actually deform the generated surface, not only update labels');
    assert.equal(contourMesh.templateFit.shapeAdjustments.headWidth, 35,
      'the exported template diagnostics must preserve the applied maximum Fit Studio head-width correction');
    assert.equal(contourMesh.templateFit.shapeAdjustments.skirtFlare, 35);
    assert.equal(contourMesh.surfaceDiagnostics.implicitGrid.shapeAdjustments.legGap, 35,
      'the implicit surface diagnostics must record bounded bilateral leg spacing');
    const photoRemap = contourMesh.surfaceDiagnostics.implicitGrid.photoCoordinateRemap;
    assert.equal(photoRemap.coordinateSpace, 'pre-adjustment-measured-photo-space');
    assert.equal(photoRemap.mappedVertexCount, contourMesh.textureAtlasDiagnostics.sourceVertexCount,
      'every generated surface vertex must retain its original photo-space coordinate');
    assert.equal(photoRemap.unmappedVertexCount, 0,
      'all fitted surface regions must have a deterministic inverse photo-coordinate mapping');
    assert.ok(photoRemap.maxDisplacement > 0.001,
      'non-zero local shape adjustments must be inverted for photo projection');
    assert.ok(photoRemap.componentCounts.core > 0 && photoRemap.componentCounts.arms > 0
      && photoRemap.componentCounts.legs > 0,
    'photo-coordinate mapping must identify torso/head, arms and legs independently');
    const neutralSpacing = neutralContourMesh.surfaceDiagnostics.implicitGrid.gridSpacing;
    const adjustedSpacing = contourMesh.surfaceDiagnostics.implicitGrid.gridSpacing;
    assert.ok(neutralSpacing && adjustedSpacing
      && Math.abs(neutralSpacing[0] - adjustedSpacing[0]) / neutralSpacing[0] < 0.035
      && Math.abs(neutralSpacing[2] - adjustedSpacing[2]) / neutralSpacing[2] < 0.035,
    'horizontal voxel spacing must stay consistent as the Fit Studio expands the sampling envelope');
    assert.ok(contourMesh.surfaceDiagnostics.implicitGrid.dimensions[0]
      >= neutralContourMesh.surfaceDiagnostics.implicitGrid.dimensions[0]
      && contourMesh.surfaceDiagnostics.implicitGrid.dimensions[2]
      >= neutralContourMesh.surfaceDiagnostics.implicitGrid.dimensions[2],
    'larger fitted dimensions must add horizontal samples instead of coarsening the mesh');
    assert.equal(contourMesh.surfaceDiagnostics.implicitGrid.projectionCoordinateSpace,
      'pre-adjustment-measured-photo-space');
    assert.equal(contourMesh.textureAtlasDiagnostics.projectionCoordinateSpace,
      'pre-adjustment-measured-photo-space',
      'the UV atlas must sample the original photo coordinates after geometry deformation');
    assert.ok(contourMesh.surfaceDiagnostics.implicitGrid.armDepthSamples >= 8, 'side-image depth measurements must reach generated geometry');
    assert.ok(contourMesh.surfaceDiagnostics.implicitGrid.legDepthSamples >= 8,
      'measured leg depth must reach the generated lower-limb geometry');
    assert.ok(contourMesh.templateFit.faceCore.radii[2] > 0 && contourMesh.templateFit.faceCore.radii[2] < fitted.profiles[6].depth * 0.5,
      'four-cardinal face core must remain close to the fitted head envelope');
    assert.equal(contourMesh.templateFit.contourDiagnostics.genuineCardinalViews, 2);
    assert.ok(contourMesh.templateFit.contourDiagnostics.supportedArmSamples >= 16,
      'the four-view contour fixture must affect generated arm positions');
    assert.ok(contourMesh.templateFit.contourDiagnostics.supportedLegSamples >= 16,
      'the four-view contour fixture must affect generated leg positions');
    assert.equal(contourMesh.surfaceDiagnostics.watertight, true,
      'four-cardinal unified topology: ' + JSON.stringify(contourMesh.surfaceDiagnostics));
    assert.equal(contourMesh.surfaceDiagnostics.connectedComponentCount, 1,
      'the reconstructed body and all appendages must form one connected surface');
    assert.ok(contourMesh.vertexCount > 1000,
      'the implicit surface must retain enough vertices for vertex-color projection');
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
      armSamples: contourMesh.templateFit.contourDiagnostics.supportedArmSamples,
      legSamples: contourMesh.templateFit.contourDiagnostics.supportedLegSamples,
      armDepthSamples: contourTracks.supportedArmDepthSamples,
      legDepthSamples: contourTracks.supportedLegDepthSamples,
      connectedSideArmDepthSamples: connectedSideTracks.supportedArmDepthSamples,
      repairedBoundaryLoops: openTetra.cappedLoopCount,
      vertices: mesh.vertexCount,
      triangles: mesh.faceCount,
      watertight: mesh.surfaceDiagnostics.watertight
    };
  }
}
