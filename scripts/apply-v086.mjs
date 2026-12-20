import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '0.8.6';
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const write = (file, content) => fs.writeFileSync(path.join(ROOT, file), content);

const packageInfo = JSON.parse(read('package.json'));
if (packageInfo.version !== VERSION) {
  throw new Error(`v${VERSION} photo-space fitting patch expects package ${VERSION}; received ${packageInfo.version}.`);
}

function replaceOnce(source, before, after, label) {
  if (source.includes(after)) return source;
  const first = source.indexOf(before);
  if (first < 0 || source.indexOf(before, first + before.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}; refusing a partial patch.`);
  }
  return source.slice(0, first) + after + source.slice(first + before.length);
}

function insertAfterOnce(source, anchor, addition, marker, label) {
  if (source.includes(marker)) return source;
  const first = source.indexOf(anchor);
  if (first < 0 || source.indexOf(anchor, first + anchor.length) >= 0) {
    throw new Error(`v${VERSION} could not uniquely locate ${label}.`);
  }
  const end = first + anchor.length;
  return source.slice(0, end) + addition + source.slice(end);
}

function patchTemplateGeometry() {
  const file = 'src/core/template-fitting.js';
  let source = read(file);
  source = replaceOnce(
    source,
    `  const widthExpansion = Math.max(1, scale('headWidth'), scale('shoulderWidth'),
    scale('torsoWidth'), scale('skirtFlare'), scale('armThickness'), scale('legThickness'), scale('handSize'));
  const depthExpansion = Math.max(1, scale('headDepth'), scale('torsoDepth'),
    scale('armThickness'), scale('legThickness'), scale('handSize'));
  const halfX = Math.max(0.36, dimensions.width * 0.5 * widthExpansion + 0.105);
  const halfZ = Math.max(0.23, dimensions.depth * 0.5 * depthExpansion + 0.09);`,
    `  const widthExpansion = Math.max(1, scale('headWidth'), scale('shoulderWidth'),
    scale('torsoWidth'), scale('skirtFlare'), scale('armThickness'), scale('legThickness'), scale('handSize'));
  const depthExpansion = Math.max(1, scale('headDepth'), scale('torsoDepth'),
    scale('armThickness'), scale('legThickness'), scale('handSize'));
  const halfX = Math.max(0.36, dimensions.width * 0.5 + 0.105) * widthExpansion;
  const halfZ = Math.max(0.23, dimensions.depth * 0.5 + 0.09) * depthExpansion;`,
    'Fit Studio envelope with consistent voxel spacing'
  );
  source = replaceOnce(
    source,
    `  const nx = clamp(Math.round(resolution * 0.90), 48, 116);`,
    `  const nx = clamp(Math.round(resolution * 0.90 * widthExpansion), 48, 156);`,
    'width sampling density follows the expanded grid envelope'
  );
  source = replaceOnce(
    source,
    `  const nz = clamp(Math.round(resolution * 0.66), 32, 86);`,
    `  const nz = clamp(Math.round(resolution * 0.66 * depthExpansion), 32, 116);`,
    'depth sampling density follows the expanded grid envelope'
  );
  source = replaceOnce(
    source,
    `    gridDimensions: [nx, ny, nz],
    activeCellCount,`,
    `    gridDimensions: [nx, ny, nz],
    gridSpacing: [dx, dy, dz],
    activeCellCount,`,
    'world-space voxel spacing diagnostics'
  );

  const remap = `  // Fit Studio changes the surface in world space, but the photos still
  // describe the unadjusted measured profile. Invert the exact local scale
  // belonging to the nearest SDF contributor so colors and UVs remain in the
  // original camera coordinate system after a shape correction.
  const photoProjectionPositions = new Float32Array(positions.length);
  const photoProjectionComponents = { core: 0, face: 0, arms: 0, legs: 0, hands: 0, thumbs: 0, shoes: 0 };
  let photoProjectionMaxDisplacement = 0;
  let photoProjectionDisplacementSum = 0;
  let unmappedPhotoProjectionVertexCount = 0;
  const considerPhotoPart = (best, part, distance, payload = {}) => {
    const score = Math.abs(distance);
    return Number.isFinite(score) && score < best.score ? { part, score, ...payload } : best;
  };
  const inverseScalePoint = (value, center, factor) => center + (value - center) / Math.max(1e-6, factor);
  const faceBaseCenterZ = faceProfile.depthCenter + Math.max(0.035, faceProfile.depth * 0.62);
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const x = positions[offset], y = positions[offset + 1], z = positions[offset + 2];
    const rawT = 0.5 - y / targetHeight;
    const t = clamp(rawT, 0, 1);
    const profile = profileAt(profiles, t);
    const coreCenterZ = profile.depthCenter * coreDepthScale(t);
    const coreWidthFactor = correctedCoreWidth(t) / Math.max(1e-6, coreScale(t));
    const coreDepthFactor = correctedCoreDepth(t) / Math.max(1e-6, coreDepthScale(t));
    const coreDistance = cappedEllipticalDistance(x, z, 0, coreCenterZ,
      profile.width * correctedCoreWidth(t), profile.depth * correctedCoreDepth(t),
      rawT, coreSection.start, coreSection.end);
    let best = { part: 'core', score: Math.abs(coreDistance) };

    for (const side of ['left', 'right']) {
      const armTrack = tracks.arms[side];
      const armT = clamp(t, armTrack.start, armTrack.end);
      const armDepth = armDepthAt(profile, armT, side);
      const armCenterX = sampleContourTrack(armTrack, armT, 'centerX');
      const armAttach = 0.68 + 0.32 * smoothStep(0.245, 0.335, t);
      const armRadiusX = Math.max(0.012, sampleContourTrack(armTrack, armT, 'radiusX') * armAttach * armThicknessScale);
      const armDistance = cappedEllipticalDistance(x, z, armCenterX, armDepth.centerZ,
        armRadiusX, armDepth.radiusZ, rawT, 0.245, 0.64);
      const baseArmRadiusZ = armDepth.radiusZ / Math.max(1e-6, armThicknessScale);
      const baseArmStagger = Math.min(targetHeight * 0.018, baseArmRadiusZ * 0.42);
      const baseArmCenterZ = armDepth.baseCenterZ + (side === 'left' ? -1 : 1) * baseArmStagger;
      best = considerPhotoPart(best, 'arms', armDistance, {
        side, centerX: armCenterX, centerZ: armDepth.centerZ,
        baseCenterZ: baseArmCenterZ, scale: armThicknessScale
      });

      const legTrack = tracks.legs[side];
      const legT = clamp(t, legTrack.start, legTrack.end);
      const legCenterBaseX = sampleContourTrack(legTrack, legT, 'centerX');
      const legCenterX = legCenterBaseX
        + (side === 'left' ? -legGapOffset : legGapOffset) * smoothStep(0.585, 0.72, t);
      const legAttach = 0.62 + 0.38 * smoothStep(0.555, 0.645, t);
      const legRadiusX = Math.max(0.014, sampleContourTrack(legTrack, legT, 'radiusX') * legAttach * legThicknessScale);
      const legDepthTrack = tracks.legDepth;
      const legDepthT = clamp(t, legDepthTrack.start, legDepthTrack.end);
      const legSupport = sampleContourTrack(legDepthTrack, legDepthT, 'support');
      const measuredLegRadiusZ = sampleContourTrack(legDepthTrack, legDepthT, 'radiusZ');
      const legBaseRadiusZ = Math.max(0.020, Math.min(0.078,
        profile.depth * 0.30 * (1 - legSupport) + measuredLegRadiusZ * legSupport));
      const legRadiusZ = legBaseRadiusZ * legThicknessScale;
      const legCenterZ = (side === 'left' ? -1 : 1) * Math.max(0.018, profile.depth * 0.17);
      const legDistance = cappedEllipticalDistance(x, z, legCenterX, legCenterZ,
        legRadiusX, legRadiusZ, rawT, 0.555, 0.998);
      best = considerPhotoPart(best, 'legs', legDistance, {
        side, centerX: legCenterX, baseCenterX: legCenterBaseX,
        centerZ: legCenterZ, gap: legCenterX - legCenterBaseX, scale: legThicknessScale
      });
    }

    const faceDistanceValue = ellipsoidDistance(x, y, z, faceCenter, faceRadii);
    best = considerPhotoPart(best, 'face', faceDistanceValue);
    for (let sideIndex = 0; sideIndex < handShapes.length; sideIndex += 1) {
      const side = sideIndex === 0 ? 'left' : 'right';
      const shape = handShapes[sideIndex];
      const armTrack = tracks.arms[side];
      const handDepth = armDepthAt(profileAt(profiles, armTrack.end), armTrack.end, side);
      const baseArmRadiusZ = handDepth.radiusZ / Math.max(1e-6, armThicknessScale);
      const baseStagger = Math.min(targetHeight * 0.018, baseArmRadiusZ * 0.42);
      const baseCenterZ = handDepth.baseCenterZ + (side === 'left' ? -1 : 1) * baseStagger;
      const basePalmDepth = clamp(baseArmRadiusZ * 0.90, targetHeight * 0.018, targetHeight * 0.031);
      best = considerPhotoPart(best, 'hands', ellipsoidDistance(x, y, z, shape.center, shape.radii), {
        side, centerX: shape.center[0], centerZ: shape.center[2], baseCenterZ,
        scaleX: handSizeScale, scaleZ: shape.radii[2] / Math.max(1e-6, basePalmDepth)
      });
      const thumb = thumbShapes[sideIndex];
      const baseThumbDepth = Math.max(targetHeight * 0.014, baseArmRadiusZ * 0.58);
      best = considerPhotoPart(best, 'thumbs', ellipsoidDistance(x, y, z, thumb.center, thumb.radii), {
        side, centerX: thumb.center[0], centerZ: thumb.center[2], baseCenterZ,
        scaleX: handSizeScale, scaleZ: thumb.radii[2] / Math.max(1e-6, baseThumbDepth)
      });
      const shoe = shoeShapes[sideIndex];
      best = considerPhotoPart(best, 'shoes', ellipsoidDistance(x, y, z, shoe.center, shoe.radii), {});
    }

    let photoX = x, photoZ = z;
    if (best.part === 'core') {
      photoX = inverseScalePoint(x, 0, coreWidthFactor);
      photoZ = inverseScalePoint(z, coreCenterZ, coreDepthFactor);
    } else if (best.part === 'face') {
      photoX = inverseScalePoint(x, 0, scale('headWidth'));
      photoZ = faceBaseCenterZ + (z - faceCenter[2]) / Math.max(1e-6, scale('headDepth'));
    } else if (best.part === 'arms') {
      photoX = inverseScalePoint(x, best.centerX, best.scale);
      photoZ = inverseScalePoint(z, best.baseCenterZ, best.scale);
    } else if (best.part === 'legs') {
      photoX = best.baseCenterX + (x - best.centerX) / Math.max(1e-6, best.scale);
      photoZ = inverseScalePoint(z, best.centerZ, best.scale);
    } else if (best.part === 'hands' || best.part === 'thumbs') {
      photoX = inverseScalePoint(x, best.centerX, best.scaleX);
      photoZ = inverseScalePoint(z, best.baseCenterZ, best.scaleZ);
    } else if (best.part !== 'shoes') {
      unmappedPhotoProjectionVertexCount += 1;
    }

    const mapped = [photoX, y, photoZ];
    for (let axis = 0; axis < 3; axis += 1) photoProjectionPositions[offset + axis] = mapped[axis];
    photoProjectionComponents[best.part] += 1;
    const displacement = Math.hypot(photoX - x, photoZ - z);
    photoProjectionDisplacementSum += displacement;
    photoProjectionMaxDisplacement = Math.max(photoProjectionMaxDisplacement, displacement);
  }
  const photoProjectionDiagnostics = {
    coordinateSpace: 'pre-adjustment-measured-photo-space',
    mappedVertexCount: positions.length / 3,
    unmappedVertexCount: unmappedPhotoProjectionVertexCount,
    maxDisplacement: photoProjectionMaxDisplacement,
    meanDisplacement: photoProjectionDisplacementSum / Math.max(1, positions.length / 3),
    componentCounts: photoProjectionComponents,
    gridResolutionFollowsAdjustedEnvelope: true
  };

`;
  source = insertAfterOnce(
    source,
    `  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    const offset = vertex * 3;
    const length = Math.hypot(normals[offset], normals[offset + 1], normals[offset + 2]) || 1;
    normals[offset] /= length; normals[offset + 1] /= length; normals[offset + 2] /= length;
  }
`,
    `\n${remap}`,
    'const photoProjectionPositions = new Float32Array(positions.length)',
    'pre-adjustment photo-coordinate remapping after normal generation'
  );
  source = replaceOnce(
    source,
    `    positions: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),`,
    `    positions: new Float32Array(positions),
    photoProjectionPositions,
    photoProjectionDiagnostics,
    normals,
    indices: new Uint32Array(indices),`,
    'photo coordinate stream in smooth-union surface result'
  );

  // The atlas uses deformed positions for actual mesh normals and exports,
  // but the inverse-mapped photo coordinates for masks, UVs and camera depth.
  source = replaceOnce(
    source,
    `    || mesh.positions.length % 3 !== 0 || mesh.normals.length !== mesh.positions.length
    || mesh.colors.length !== mesh.positions.length || mesh.indices.length % 3 !== 0`,
    `    || mesh.positions.length % 3 !== 0 || mesh.normals.length !== mesh.positions.length
    || mesh.colors.length !== mesh.positions.length || mesh.indices.length % 3 !== 0
    || (mesh.photoProjectionPositions && mesh.photoProjectionPositions.length !== mesh.positions.length)`,
    'UV atlas photo-coordinate stream validation'
  );
  source = replaceOnce(
    source,
    `  const views = (Array.isArray(inputViews) ? inputViews : []).filter((view) =>`,
    `  const projectionPositions = mesh.photoProjectionPositions || mesh.positions;
  const projectionMesh = { positions: projectionPositions, indices: mesh.indices };
  const views = (Array.isArray(inputViews) ? inputViews : []).filter((view) =>`,
    'UV atlas projection coordinate stream selection'
  );
  source = replaceOnce(
    source,
    `  const depthBuffers = views.map((view) => buildTemplateViewDepthBuffer(mesh, view, targetHeight, requestedDepthBufferSize));`,
    `  const depthBuffers = views.map((view) => buildTemplateViewDepthBuffer(projectionMesh, view, targetHeight, requestedDepthBufferSize));`,
    'photo-space depth buffer source'
  );
  source = replaceOnce(
    source,
    `    const points = vertexIds.map((vertex) => [
      mesh.positions[vertex * 3], mesh.positions[vertex * 3 + 1], mesh.positions[vertex * 3 + 2]
    ]);`,
    `    const points = vertexIds.map((vertex) => [
      mesh.positions[vertex * 3], mesh.positions[vertex * 3 + 1], mesh.positions[vertex * 3 + 2]
    ]);
    const photoPoints = vertexIds.map((vertex) => [
      projectionPositions[vertex * 3], projectionPositions[vertex * 3 + 1], projectionPositions[vertex * 3 + 2]
    ]);`,
    'separate deformed geometry and source-photo triangle coordinates'
  );
  source = replaceOnce(
    source,
    `    const centroid = [
      (points[0][0] + points[1][0] + points[2][0]) / 3,
      (points[0][1] + points[1][1] + points[2][1]) / 3,
      (points[0][2] + points[1][2] + points[2][2]) / 3
    ];`,
    `    const centroid = [
      (photoPoints[0][0] + photoPoints[1][0] + photoPoints[2][0]) / 3,
      (photoPoints[0][1] + photoPoints[1][1] + photoPoints[2][1]) / 3,
      (photoPoints[0][2] + photoPoints[1][2] + photoPoints[2][2]) / 3
    ];`,
    'UV triangle centroid in original photo coordinates'
  );
  source = replaceOnce(
    source,
    `    const visibilitySamples = [
      points[0], points[1], points[2],
      midpoint(points[0], points[1]), midpoint(points[1], points[2]),
      midpoint(points[2], points[0]), centroid
    ];`,
    `    const visibilitySamples = [
      photoPoints[0], photoPoints[1], photoPoints[2],
      midpoint(photoPoints[0], photoPoints[1]), midpoint(photoPoints[1], photoPoints[2]),
      midpoint(photoPoints[2], photoPoints[0]), centroid
    ];`,
    'seven-point atlas visibility sampling in source-photo coordinates'
  );
  source = replaceOnce(
    source,
    `      selectedProjections = points.map((point) => project(view, point));`,
    `      selectedProjections = photoPoints.map((point) => project(view, point));`,
    'UV atlas assignment using inverse-mapped source-photo coordinates'
  );
  source = replaceOnce(
    source,
    `      projection: 'aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback'`,
    `      projection: 'pre-adjustment-photo-space-seven-point-depth-visibility-after-fit-studio-deformation',
      projectionCoordinateSpace: mesh.photoProjectionPositions ? 'pre-adjustment-measured-photo-space' : 'geometry-world-space'`,
    'atlas diagnostic projection coordinate-space label'
  );

  source = replaceOnce(
    source,
    `  const { positions, normals, indices } = surface;`,
    `  const { positions, photoProjectionPositions, normals, indices } = surface;`,
    'photo projection stream destructuring'
  );
  source = replaceOnce(
    source,
    `    const position = [positions[offset], positions[offset + 1], positions[offset + 2]];
    const normal = [normals[offset], normals[offset + 1], normals[offset + 2]];
    const sampled = sampleViewColor(views, position, normal, targetHeight);`,
    `    const position = [positions[offset], positions[offset + 1], positions[offset + 2]];
    const photoPosition = [photoProjectionPositions[offset], photoProjectionPositions[offset + 1], photoProjectionPositions[offset + 2]];
    const normal = [normals[offset], normals[offset + 1], normals[offset + 2]];
    const sampled = sampleViewColor(views, photoPosition, normal, targetHeight);`,
    'vertex-color projection through inverse-mapped photo coordinates'
  );
  source = replaceOnce(
    source,
    `  const textureProjection = buildTemplateTextureAtlas({ positions, normals, colors, indices }, views, targetHeight, {`,
    `  const textureProjection = buildTemplateTextureAtlas({ positions, photoProjectionPositions, normals, colors, indices }, views, targetHeight, {`,
    'UV atlas receives pre-adjustment photo coordinates'
  );
  source = replaceOnce(
    source,
    `        gradientOrientation: 'world-x-right-y-up-z-forward',\n`,
    `        gradientOrientation: 'world-x-right-y-up-z-forward',
        photoCoordinateRemap: surface.photoProjectionDiagnostics,
        projectionCoordinateSpace: 'pre-adjustment-measured-photo-space',
        adjustedGridEnvelope: surface.bounds,
        gridSpacing: surface.gridSpacing,
`,
    'photo coordinate mapping and fixed envelope diagnostics'
  );
  source = replaceOnce(
    source,
    `      shapeAdjustments: { ...shapeAdjustments },
      contourDiagnostics: {`,
    `      shapeAdjustments: { ...shapeAdjustments },
      photoCoordinateRemap: surface.photoProjectionDiagnostics,
      contourDiagnostics: {`,
    'Fit Studio photo mapping diagnostics'
  );

  write(file, source);
}

function patchTests() {
  const file = 'tests/template-fitting.test.js';
  let source = read(file);
  source = insertAfterOnce(
    source,
    `    assert.equal(contourMesh.surfaceDiagnostics.implicitGrid.shapeAdjustments.legGap, 8,\n      'the implicit surface diagnostics must record bounded bilateral leg spacing');\n`,
    `    const photoRemap = contourMesh.surfaceDiagnostics.implicitGrid.photoCoordinateRemap;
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
`,
    'const photoRemap = contourMesh.surfaceDiagnostics.implicitGrid.photoCoordinateRemap;'
  );
  const maximumAdjustmentFixture = `    const neutralContourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 64, profileSamples: 36
    });
    const contourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 64, profileSamples: 36,
      shapeAdjustments: { headWidth: 35, headDepth: 35, shoulderWidth: 35, torsoWidth: 35,
        torsoDepth: 35, armThickness: 35, skirtFlare: 35, legGap: 35, legThickness: 35, handSize: 35 }
    });`;
  if (!source.includes(maximumAdjustmentFixture)) {
    const priorFixtures = [
      `    const neutralContourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 48, profileSamples: 36
    });
    const contourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 48, profileSamples: 36,
      shapeAdjustments: { headWidth: 8, headDepth: 6, shoulderWidth: 5, torsoWidth: 4,
        torsoDepth: 7, armThickness: 8, skirtFlare: 12, legGap: 8, legThickness: 4, handSize: 10 }
    });`,
      `    const neutralContourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 64, profileSamples: 36
    });
    const contourMesh = await reconstructTemplateGuidedMesh(fourCardinalViews, {
      resolution: 64, profileSamples: 36,
      shapeAdjustments: { headWidth: 8, headDepth: 6, shoulderWidth: 5, torsoWidth: 4,
        torsoDepth: 7, armThickness: 8, skirtFlare: 12, legGap: 8, legThickness: 4, handSize: 10 }
    });`
    ];
    const prior = priorFixtures.find((fixture) => source.includes(fixture));
    if (!prior) throw new Error(`v${VERSION} could not locate the prior Fit Studio geometry fixture.`);
    source = source.replace(prior, maximumAdjustmentFixture);
  }
  source = replaceOnce(
    source,
    `    assert.equal(contourMesh.templateFit.shapeAdjustments.headWidth, 8,
      'the exported template diagnostics must preserve the applied Fit Studio head-width correction');
    assert.equal(contourMesh.templateFit.shapeAdjustments.skirtFlare, 12);
    assert.equal(contourMesh.surfaceDiagnostics.implicitGrid.shapeAdjustments.legGap, 8,`,
    `    assert.equal(contourMesh.templateFit.shapeAdjustments.headWidth, 35,
      'the exported template diagnostics must preserve the applied maximum Fit Studio head-width correction');
    assert.equal(contourMesh.templateFit.shapeAdjustments.skirtFlare, 35);
    assert.equal(contourMesh.surfaceDiagnostics.implicitGrid.shapeAdjustments.legGap, 35,`,
    'maxed Fit Studio diagnostics assertions'
  );
  write(file, source);

  const atlasFile = 'tests/template-texture-atlas.test.js';
  let atlas = read(atlasFile);
  atlas = insertAfterOnce(
    atlas,
    `  assert.equal(result.textureAtlasDiagnostics.texturedTriangleCoverage, 1);\n`,
    `  const photoSpaceAdjustedMesh = {
    ...sourceMesh,
    positions: new Float32Array(sourceMesh.positions.map((value, index) =>
      index % 3 === 0 ? value + 0.025 : value)),
    photoProjectionPositions: sourceMesh.positions
  };
  const photoSpaceAtlas = buildTemplateTextureAtlas(photoSpaceAdjustedMesh, views, 1.8);
  assert.equal(photoSpaceAtlas.textureAtlasDiagnostics.texturedTriangleCount, 3,
    'deformed surfaces must still project using their original photo-space coordinates');
  assert.equal(photoSpaceAtlas.textureAtlasDiagnostics.projectionCoordinateSpace,
    'pre-adjustment-measured-photo-space');
  assert.ok(Math.abs(photoSpaceAtlas.positions[0] - photoSpaceAdjustedMesh.positions[0]) < 1e-8,
    'UV generation must preserve the adjusted world-space mesh positions');
`,
    'const photoSpaceAdjustedMesh = {'
  );
  atlas = replaceOnce(
    atlas,
    "'deformed surfaces must still project using their retained original photo-space coordinates'",
    "'deformed surfaces must still project using their original photo-space coordinates'",
    'photo-space UV alignment assertion wording'
  );
  write(atlasFile, atlas);

  const preflightFile = 'tests/release-preflight.test.js';
  let preflight = read(preflightFile);
  preflight = insertAfterOnce(
    preflight,
    `    assert.match(html, /Directional visual hull · blocky legacy fallback/,\n      'the blocky visual-hull path must be labeled as a legacy fallback, not stable');\n`,
    `    assert.ok(templateFitting.includes('photoProjectionPositions')
      && templateFitting.includes('pre-adjustment-measured-photo-space'),
      'Fit Studio releases must preserve inverse-mapped photo coordinates after shape changes');
    assert.ok(templateFitting.includes('buildTemplateViewDepthBuffer(projectionMesh'),
      'UV visibility must be tested in the same original camera coordinate space as the source image');
    assert.ok(templateFitting.includes('Math.round(resolution * 0.90 * widthExpansion)')
      && templateFitting.includes('Math.round(resolution * 0.66 * depthExpansion)'),
      'horizontal grid counts must grow with the adjusted envelope to preserve voxel spacing');
    assert.ok(templateFitting.includes('48, 156') && templateFitting.includes('32, 116'),
      'grid caps must leave room for the full positive Fit Studio adjustment range on desktop');
    assert.ok(templateFitting.includes('gridSpacing'),
      'Fit Studio must report its actual world-space voxel spacing');
    assert.ok(fs.readFileSync(path.join(temporaryRoot, 'tests/template-texture-atlas.test.js'), 'utf8').includes('original photo-space coordinates'),
      'atlas regressions must check that deformation does not move texture sample coordinates');
`,
    "assert.ok(templateFitting.includes('photoProjectionPositions')"
  );
  preflight = replaceOnce(
    preflight,
    "assert.ok(templateTests.includes('original photo-space coordinates'),",
    "assert.ok(fs.readFileSync(path.join(temporaryRoot, 'tests/template-texture-atlas.test.js'), 'utf8').includes('original photo-space coordinates'),",
    'photo-space atlas regression source assertion'
  );
  preflight = replaceOnce(
    preflight,
    `    assert.match(html, /<option value="template-guided" selected>/,`,
    `    assert.ok(html.includes('Template-guided is the active browser development path')
      && !html.includes('the stable visual hull stays the default'),
      'the browser must identify Template-guided as the active path and never advertise the blocky hull as stable/default');
    assert.ok(handoff.includes('Current development path:** Template-guided'),
      'the engineering handoff must describe Template-guided as the current development path');
    assert.ok(!readme.includes('default directional visual hull')
      && !readme.includes('the directional visual-hull default is unchanged'),
      'current README text must not describe the blocky visual hull as the default');
    assert.match(html, /<option value="template-guided" selected>/,`,
    'current browser path terminology regression'
  );
  preflight = replaceOnce(
    preflight,
    `|| templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback')),`,
    `|| templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback')
        || templateFitting.includes('pre-adjustment-photo-space-seven-point-depth-visibility-after-fit-studio-deformation')),`,
    'photo-space atlas visibility preflight acceptance'
  );
  preflight = replaceOnce(
    preflight,
    `      || templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback'),`,
    `      || templateFitting.includes('aspect-preserving-seven-point-depth-visibility-with-top-bottom-surface-fallback')
      || templateFitting.includes('pre-adjustment-photo-space-seven-point-depth-visibility-after-fit-studio-deformation'),`,
    'photo-space atlas diagnostic preflight acceptance'
  );
  const versions = [
    ["['0.8.0', '0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5']", "['0.8.0', '0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5', '0.8.6']", 2],
    ["['0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5']", "['0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5', '0.8.6']", 2]
  ];
  for (const [before, after, expected] of versions) {
    if (preflight.includes(after)) continue;
    const count = preflight.split(before).length - 1;
    if (count !== expected) throw new Error(`v${VERSION} found ${count} release version guards instead of ${expected} for ${before}.`);
    preflight = preflight.replaceAll(before, after);
  }
  write(preflightFile, preflight);
}

function patchPrepareAudit() {
  const file = 'scripts/prepare-audit.mjs';
  let source = read(file);
  source = replaceOnce(
    source,
    `if (version === '0.8.5') await import('./apply-v085.mjs');\nupdateAuditExtractionDocumentation();`,
    `if (version === '0.8.5') await import('./apply-v085.mjs');
if (version === '0.8.6') await import('./apply-v086.mjs');
updateAuditExtractionDocumentation();`,
    'v0.8.6 audit preparation hook'
  );
  write(file, source);
}

function patchDocumentation() {
  const readmeFile = 'README.md';
  let readme = read(readmeFile);
  readme = replaceOnce(
    readme,
    `> **Current baseline: v0.8.5.**`,
    `> **Current baseline: v0.8.6.**`,
    'README release baseline'
  );
  const section = `## v0.8.6 — photo-space-preserving Fit Studio deformation

The v0.8.5 orbit test exposed a coordinate-space defect: Fit Studio expanded the implicit surface, then projected the expanded world coordinates directly into the unchanged source photographs. This stretched and duplicated image detail around the face, sleeves and skirt. v0.8.6 keeps a second, inverse-mapped photo-coordinate for each generated vertex. Geometry and normals remain in the adjusted world space; vertex-color sampling, UV projection, mask tests and camera depth buffers use the matching pre-adjustment measured coordinates. The inverse is selected from the nearest contributing SDF region (core, face, arm, leg, hand, thumb or shoe). Horizontal voxel counts grow with the adjusted envelope, within mobile/desktop caps sized for the full +35% control range, to keep sample spacing consistent as controls change. The corrections remain deterministic and local to the browser; they do not create missing views or infer hidden anatomy.

`;
  if (!readme.includes('## v0.8.6 — photo-space-preserving Fit Studio deformation')) {
    const anchor = '## v0.8.5 Fit Studio — bounded local shape corrections';
    readme = replaceOnce(readme, anchor, section + anchor, 'v0.8.6 README section');
  }
  readme = readme.replaceAll('The directional visual-hull default is unchanged.',
    'Template-guided is the selected development path; the older blocky visual-hull remains an optional coarse fallback.');
  readme = readme.replaceAll('The directional visual-hull method remains the default;',
    'The older blocky visual-hull method remains an optional coarse fallback;');
  readme = readme.replaceAll('the directional visual-hull default, mobile grid dimensions, smooth-union topology, and fallback behavior remain unchanged.',
    'the former blocky visual-hull remains an optional coarse fallback, while Template-guided is the selected development path.');
  readme = readme.replaceAll('v0.8.5 adds a local Fit Studio to the opt-in template mode.',
    'v0.8.5 adds a local Fit Studio to Template-guided, the selected browser development path.');
  readme = readme.replaceAll('the default directional visual hull,',
    'the older blocky visual-hull fallback,');
  write(readmeFile, readme);

  const htmlFile = 'index.html';
  let html = read(htmlFile);
  html = replaceOnce(
    html,
    '<p>Template mode fits a procedural unified surface and projects genuine-view photos into a UV atlas. It remains experimental; the stable visual hull stays the default. The atlas does not infer hidden anatomy or create a rig.</p>',
    '<p>Template-guided is the active browser development path. The older blocky visual-hull remains available only as a coarse fallback, not the target model quality. This procedural surface and its photo atlas are still experimental; they do not infer hidden anatomy or create a rig.</p>',
    'live reconstruction-method description'
  );
  write(htmlFile, html);

  const handoffFile = 'HANDOFF.md';
  let handoff = read(handoffFile);
  handoff = handoff.replace('Application baseline:** v0.8.5', 'Application baseline:** v0.8.6');
  handoff = handoff.replace('`src/core/reconstructor.js` — default directional visual-hull and guarded observed-depth reconstruction.',
    '`src/core/reconstructor.js` — legacy blocky directional visual-hull fallback and guarded observed-depth reconstruction.');
  handoff = handoff.replace(
    /Current production path:\*\* corrected directional visual hull,[^\n]+/,
    'Current development path:** Template-guided unified surface with local Fit Studio, inverse-mapped photo coordinates, and guarded multi-view UV projection. The v0.6.3 constrained yaw-only camera-angle refinement remains active where identifiable. The older blocky visual-hull is only a coarse optional fallback and is not the target output.'
  );
  const invariant = '- v0.8.6 Fit Studio deformations must retain two coordinate streams: adjusted world positions/normals for the exported mesh, and inverse-mapped pre-adjustment measured photo positions for vertex colors, UV coordinates, foreground guards and camera depth buffers. Choose the inverse using the nearest contributing SDF region (core, face, arms, legs, hands, thumbs or shoes). The implicit grid reserves the complete ±35% adjustment envelope so its voxel spacing does not vary when a control moves. Never project an adjusted world position directly into the unchanged source photo. This preserves texture correspondence; it does not solve occlusion ambiguity, semantic anatomy, or missing views.';
  if (!handoff.split(/\r?\n/).includes(invariant)) {
    const marker = '- v0.8.5 adds a local Fit Studio';
    const index = handoff.split(/\r?\n/).findIndex((line) => line.startsWith(marker));
    if (index < 0) throw new Error('Could not locate the Fit Studio Handoff invariant for v0.8.6.');
    const lines = handoff.split(/\r?\n/);
    lines.splice(index + 1, 0, invariant);
    handoff = lines.join('\n');
  }
  handoff = handoff.replace(/None in v\d+\.\d+\.\d+\./, 'None in v0.8.6.');
  write(handoffFile, handoff);

  const roadmapFile = 'ROADMAP.md';
  let roadmap = read(roadmapFile);
  roadmap = roadmap.replace('**Current application baseline:** `v0.8.5`', '**Current application baseline:** `v0.8.6`');
  const roadmapSection = `## Implemented — v0.8.6 photo-space-preserving Fit Studio deformation (maintained-character visual review pending)

- [x] Keep adjusted geometry positions/normals separate from inverse-mapped original photo coordinates.
- [x] Invert the nearest SDF contributor's local deformation for the core, face, arms, legs, hands, thumbs and shoes.
- [x] Use original photo coordinates consistently for vertex-color sampling, UV projection, foreground checks and camera depth buffers.
- [x] Scale horizontal grid counts with the adjusted envelope, within mobile/desktop caps sized for the full +35% range, so slider changes do not coarsen horizontal voxel spacing.
- [x] Add regressions for the inverse coordinate stream, atlas mapping after deformation and stable grid dimensions.
- [ ] Compare the maintained character from front, both sides, back and diagonal orbit views; verify face features, hems, wrists and sleeves stay registered after large positive/negative adjustments.
- [ ] Refine part-specific measurements from occluding side-view silhouettes; the current four photos cannot uniquely reveal hidden torso/arm depth.

`;
  if (!roadmap.includes('## Implemented — v0.8.6 photo-space-preserving Fit Studio deformation')) {
    const anchor = '## Implemented — v0.8.5 local Fit Studio';
    roadmap = replaceOnce(roadmap, anchor, roadmapSection + anchor, 'v0.8.6 Roadmap section');
  }
  write(roadmapFile, roadmap);

  const pipelineFile = 'docs/reconstruction-pipeline.md';
  let pipeline = read(pipelineFile);
  pipeline = pipeline.replace(/^# Unflatten reconstruction pipeline — .*$/m, '# Unflatten reconstruction pipeline — 0.8.6');
  pipeline = pipeline.replace('the production visual hull remains default',
    'the former blocky visual-hull is retained only as a coarse fallback; Template-guided is the selected development path');
  pipeline = pipeline.replace('The existing v0.6.6 visual-hull/depth pipeline remains the default fallback.',
    'The former v0.6.6 visual-hull/depth pipeline remains an optional coarse fallback; Template-guided is the selected development path.');
  pipeline = pipeline.replace('The default directional visual-hull path remains unchanged.',
    'The older blocky directional visual-hull remains an optional coarse fallback; Template-guided is the selected browser development path.');
  pipeline = pipeline.replace('The path remains opt-in, the former blocky visual-hull is retained only as a coarse fallback;',
    'Template-guided is the selected development path, and the former blocky visual-hull is retained only as a coarse fallback;');
  pipeline = pipeline.replace('The optional template path starts from', 'The Template-guided path started from');
  pipeline = pipeline.replace('This path is deliberately opt-in and outputs a low-complexity geometry proxy.',
    'This path was originally introduced as an experimental option and outputs a low-complexity geometry proxy.');
  const pipelineSection = `## v0.8.6: inverse-mapped photo coordinates for fitted geometry

The v0.8.5 Fit Studio changes dimensions in the implicit field. Sampling a photo from the resulting adjusted world position is incorrect because the source photograph still depicts the pre-adjustment silhouette. Keep the final positions and normals in adjusted world space, but calculate a photo-space position by inverting the nearest SDF contributor's local scale/offset. Core, face, arm, leg, hand, thumb and shoe regions each have an explicit inverse. Use this second coordinate stream for vertex-color sampling, per-triangle UV coordinates, foreground checks and the camera depth buffer. Use final world-space normals to choose which camera faces the triangle. The UV atlas must retain final world-space positions; only its camera lookup uses the inverse-mapped photo coordinates. Horizontal grid counts scale with the adjusted bounds, within device caps sized for the full +35% range, so voxel spacing stays consistent as slider settings change. This fixes coordinate correspondence only. Side-view overlap, hidden anatomy and the quality of the procedural shape priors remain unresolved. All processing stays in the browser.

`;
  if (!pipeline.includes('## v0.8.6: inverse-mapped photo coordinates for fitted geometry')) {
    const anchor = '## v0.8.5: local template Fit Studio';
    pipeline = replaceOnce(pipeline, anchor, pipelineSection + anchor, 'v0.8.6 pipeline section');
  }
  write(pipelineFile, pipeline);
}

patchTemplateGeometry();
patchTests();
patchPrepareAudit();
patchDocumentation();
console.log('✓ v0.8.6 photo-space Fit Studio patch applied: independent world/photo coordinates, inverse region mapping, camera-depth alignment, and fixed grid sampling envelope.');
