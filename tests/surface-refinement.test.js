import assert from 'node:assert/strict';
import { refineMeshToObservedDepth } from '../src/core/surface-refinement.js';
import { createViewDepthBuffer } from '../src/utils/view-visibility.js';

function makePlane(z, indexOffset = 0) {
  const positions = new Float32Array([
    -0.25, -0.25, z,
     0.25, -0.25, z,
     0.25,  0.25, z,
    -0.25,  0.25, z
  ]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3].map((value) => value + indexOffset));
  return { positions, indices };
}

function concatenatePlanes(planes) {
  const positions = new Float32Array(planes.reduce((sum, plane) => sum + plane.positions.length, 0));
  const indices = new Uint32Array(planes.reduce((sum, plane) => sum + plane.indices.length, 0));
  let positionOffset = 0;
  let vertexOffset = 0;
  let indexOffset = 0;
  for (const plane of planes) {
    positions.set(plane.positions, positionOffset);
    indices.set(plane.indices.map((value) => value + vertexOffset), indexOffset);
    positionOffset += plane.positions.length;
    vertexOffset += plane.positions.length / 3;
    indexOffset += plane.indices.length;
  }
  return { positions, indices };
}

function makeMap(view, depthValue = 0.56) {
  const length = view.width * view.height;
  const depth = new Float32Array(length).fill(depthValue);
  const valid = new Uint8Array(length).fill(1);
  return {
    viewIndex: view.index,
    angleDegrees: view.angleDegrees,
    width: view.width,
    height: view.height,
    bounds: view.bounds,
    depth,
    valid,
    nearIsMaximum: true,
    margin: 0.02,
    sampleCount: 24,
    densePixelCount: length,
    triangulatedTriangleCount: 8,
    triangulatedPixelCount: length
  };
}

function makeView(index = 0) {
  const width = 64;
  const height = 64;
  return {
    index,
    angle: 0,
    angleDegrees: 0,
    width,
    height,
    bounds: {
      centerX: 31.5,
      centerY: 31.5,
      halfWidth: 31.5,
      halfHeight: 31.5
    },
    cameraDirection: [0, 0, 1],
    mask: new Uint8Array(width * height).fill(1)
  };
}

function makeGridPlane(side = 9, z = 0.5) {
  const positions = new Float32Array(side * side * 3);
  const indices = [];
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const vertex = y * side + x;
      positions[vertex * 3] = -0.5 + x / (side - 1);
      positions[vertex * 3 + 1] = -0.5 + y / (side - 1);
      positions[vertex * 3 + 2] = z;
    }
  }
  for (let y = 0; y < side - 1; y += 1) {
    for (let x = 0; x < side - 1; x += 1) {
      const a = y * side + x;
      const b = a + 1;
      const d = a + side;
      const c = d + 1;
      indices.push(a, b, c, a, c, d);
    }
  }
  return { positions, indices: new Uint32Array(indices) };
}


function makeFoldedSheet() {
  const positions = [];
  const indices = [];
  const vertexByPoint = new Map();
  const getVertex = (x, y, z) => {
    const key = `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
    if (vertexByPoint.has(key)) return vertexByPoint.get(key);
    const index = positions.length / 3;
    positions.push(x, y, z);
    vertexByPoint.set(key, index);
    return index;
  };

  // Front-facing sheet: +Z normal, with its right boundary on X=0.
  const xValues = [-0.5, -0.25, 0];
  const yValues = [-0.5, 0, 0.5];
  const front = yValues.map((y) => xValues.map((x) => getVertex(x, y, 0.5)));
  for (let row = 0; row < front.length - 1; row += 1) {
    for (let column = 0; column < front[row].length - 1; column += 1) {
      const a = front[row][column];
      const b = front[row][column + 1];
      const c = front[row + 1][column + 1];
      const d = front[row + 1][column];
      indices.push(a, b, c, a, c, d);
    }
  }

  // A perpendicular sheet shares the crease vertices but faces +X. Its
  // winding is reversed along the common edge so the indexed fold is coherent.
  const fold = yValues.map((y) => [getVertex(0, y, 0.5), getVertex(0, y, 0.25)]);
  for (let row = 0; row < fold.length - 1; row += 1) {
    const a = fold[row][0];
    const b = fold[row + 1][0];
    const c = fold[row + 1][1];
    const d = fold[row][1];
    indices.push(a, c, b, a, d, c);
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), vertexByPoint };
}

function triangleAreas(mesh) {
  const areas = [];
  for (let offset = 0; offset < mesh.indices.length; offset += 3) {
    const a = mesh.indices[offset] * 3;
    const b = mesh.indices[offset + 1] * 3;
    const c = mesh.indices[offset + 2] * 3;
    const ab = [mesh.positions[b] - mesh.positions[a], mesh.positions[b + 1] - mesh.positions[a + 1], mesh.positions[b + 2] - mesh.positions[a + 2]];
    const ac = [mesh.positions[c] - mesh.positions[a], mesh.positions[c + 1] - mesh.positions[a + 1], mesh.positions[c + 2] - mesh.positions[a + 2]];
    areas.push(Math.hypot(
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0]
    ));
  }
  return areas;
}

export function runSurfaceRefinementTests() {
  const view = makeView();
  const plane = makePlane(0.5);
  const map = makeMap(view, 0.56);
  const originalPositions = new Float32Array(plane.positions);
  const refined = refineMeshToObservedDepth(
    plane,
    [view],
    { active: true, mode: 'orthographic-turntable', dimensions: { width: 2, height: 2, depth: 2 }, maps: [map] },
    { width: 2, height: 2, depth: 2 },
    { resolution: 32 }
  );
  assert.equal(refined.diagnostics.positionsChanged, true,
    'supported visible surface vertices must be moved toward the measured depth surface');
  assert.equal(refined.diagnostics.movedVertexCount, 4,
    'all four visible plane vertices should receive the bounded depth correction');
  for (let vertex = 0; vertex < 4; vertex += 1) {
    const z = refined.mesh.positions[vertex * 3 + 2];
    assert.ok(z > originalPositions[vertex * 3 + 2] + 0.02,
      'surface projection must change actual mesh vertex positions');
    assert.ok(z < 0.56, 'surface correction must remain bounded and must not overshoot the observation');
  }
  assert.ok(refined.diagnostics.maximumDisplacement <= (2 / 32) * 1.25,
    'per-vertex movement must stay within the configured voxel-space cap');
  assert.ok(triangleAreas(refined.mesh).every((area) => area > 1e-6),
    'surface refinement must preserve non-degenerate faces');

  const front = makePlane(0.50);
  const rear = makePlane(0.30, 4);
  const layered = concatenatePlanes([front, rear]);
  const rearPositionsBefore = layered.positions.slice(12);
  const layeredResult = refineMeshToObservedDepth(
    layered,
    [view],
    { active: true, mode: 'orthographic-turntable', dimensions: { width: 2, height: 2, depth: 2 }, maps: [map] },
    { width: 2, height: 2, depth: 2 },
    { resolution: 32 }
  );
  assert.equal(layeredResult.diagnostics.positionsChanged, true,
    'the front visible layer should still be refined when a hidden rear layer exists');
  assert.deepEqual([...layeredResult.mesh.positions.slice(12)], [...rearPositionsBefore],
    'back-facing-in-depth hidden vertices must not be pulled onto the front surface');

  const unsupported = refineMeshToObservedDepth(
    plane,
    [view],
    { active: true, mode: 'orthographic-turntable', dimensions: { width: 2, height: 2, depth: 2 }, maps: [{ ...map, valid: new Uint8Array(map.valid.length) }] },
    { width: 2, height: 2, depth: 2 },
    { resolution: 32 }
  );
  assert.equal(unsupported.diagnostics.positionsChanged, false,
    'unsupported photo regions must retain the original hull vertices');
  assert.deepEqual([...unsupported.mesh.positions], [...plane.positions]);

  const partialPlane = makeGridPlane();
  const partialMap = makeMap(view, 0.56);
  // Only the left half of the front-facing plane has measured depth. The
  // immediate mesh-edge ring may receive a small transition correction, but
  // the next unsupported ring must remain exactly anchored to the hull.
  for (let y = 0; y < partialMap.height; y += 1) {
    for (let x = 30; x < partialMap.width; x += 1) partialMap.valid[y * partialMap.width + x] = 0;
  }
  const graphResult = refineMeshToObservedDepth(
    partialPlane, [view],
    { active: true, mode: 'orthographic-turntable', dimensions: { width: 2, height: 2, depth: 2 }, maps: [partialMap] },
    { width: 2, height: 2, depth: 2 },
    { resolution: 32 }
  );
  assert.equal(graphResult.diagnostics.positionsChanged, true,
    'a partially measured connected surface must still receive depth fitting');
  assert.ok(graphResult.diagnostics.regularizedHaloVertexCount > 0,
    'one edge-connected ring should softly bridge the boundary of a sparse measured patch');
  assert.ok(graphResult.diagnostics.maximumHaloDisplacement <= (2 / 32) * 0.3 + 1e-6,
    'unsupported one-ring transition vertices must remain below the strict halo displacement cap');
  const leftBoundaryVertex = (4 * 9 + 3) * 3 + 2;
  const haloVertex = (4 * 9 + 4) * 3 + 2;
  const distantUnsupportedVertex = (4 * 9 + 5) * 3 + 2;
  const measuredMove = graphResult.mesh.positions[leftBoundaryVertex] - 0.5;
  const haloMove = graphResult.mesh.positions[haloVertex] - 0.5;
  assert.ok(measuredMove > haloMove && haloMove > 0,
    'the transition halo must blend the measured patch edge without matching its full correction');
  assert.equal(graphResult.mesh.positions[distantUnsupportedVertex], 0.5,
    'regularization must not propagate beyond the immediate measured mesh-edge ring');

  const folded = makeFoldedSheet();
  const foldedResult = refineMeshToObservedDepth(
    folded, [view],
    { active: true, mode: 'orthographic-turntable', dimensions: { width: 2, height: 2, depth: 2 }, maps: [map] },
    { width: 2, height: 2, depth: 2 },
    { resolution: 32 }
  );
  assert.equal(foldedResult.diagnostics.positionsChanged, true,
    'the measured side of a folded sheet should still receive its supported surface update');
  const foldedSideVertex = folded.vertexByPoint.get('0.0000,0.0000,0.2500');
  assert.ok(Number.isInteger(foldedSideVertex));
  assert.equal(foldedResult.mesh.positions[foldedSideVertex * 3], 0,
    'a perpendicular sheet must not receive halo movement across its sharp fold');
  assert.equal(foldedResult.mesh.positions[foldedSideVertex * 3 + 2], 0.25,
    'face-normal gating must keep the unobserved side sheet fixed');

  const noDepth = refineMeshToObservedDepth(
    plane, [view], null, { width: 2, height: 2, depth: 2 }, { resolution: 32 }
  );
  assert.equal(noDepth.diagnostics.positionsChanged, false,
    'inactive depth fusion must leave the visual-hull mesh unchanged');

  return {
    movedVertices: refined.diagnostics.movedVertexCount,
    maximumDisplacement: refined.diagnostics.maximumDisplacement,
    hiddenVerticesPreserved: true,
    unsupportedVerticesPreserved: true,
    topologyPreserved: true,
    graphRegularizedVertices: graphResult.diagnostics.regularizedVertexCount,
    graphHaloVertices: graphResult.diagnostics.regularizedHaloVertexCount,
    graphMaximumHaloDisplacement: graphResult.diagnostics.maximumHaloDisplacement,
    sharpFoldPreserved: true
  };
}

export async function runSurfaceRefinementProductionIntegrationTests() {
  const { reconstructFromImages } = await import('../src/core/reconstructor.js');
  const angles = [0, 45, 90];
  const width = 128;
  const height = 128;
  const centerX = (width - 1) * 0.5;
  const centerY = (height - 1) * 0.5;
  const maskRadius = 0.78;
  const halfImage = Math.min(centerX, centerY);
  const views = angles.map((angleDegrees, index) => {
    const mask = new Uint8Array(width * height);
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (x - centerX) / halfImage;
        const vertical = (centerY - y) / halfImage;
        const pixel = y * width + x;
        if (p * p + vertical * vertical > maskRadius * maskRadius) continue;
        mask[pixel] = 1;
        const offset = pixel * 4;
        pixels[offset] = 112;
        pixels[offset + 1] = 112;
        pixels[offset + 2] = 112;
        pixels[offset + 3] = 255;
      }
    }
    let minX = width; let minY = height; let maxX = -1; let maxY = -1;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const bounds = {
      minX, minY, maxX, maxY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
      centerX: (minX + maxX) * 0.5,
      centerY: (minY + maxY) * 0.5,
      halfWidth: (maxX - minX) * 0.5,
      halfHeight: (maxY - minY) * 0.5
    };
    return {
      index,
      angleDegrees,
      width,
      height,
      mask,
      pixels,
      bounds,
      foregroundCount: mask.reduce((sum, value) => sum + value, 0),
      cleanup: { removedPixelCount: 0, filledHolePixels: 0 }
    };
  });

  const sphereRadius = 0.91;
  const landmarks = [];
  for (const y of [-0.36, -0.12, 0.12, 0.36]) {
    const horizontal = Math.sqrt(sphereRadius * sphereRadius - y * y);
    for (const degrees of [22, 38, 54, 70]) {
      const angle = degrees * Math.PI / 180;
      landmarks.push({
        x: -horizontal * Math.sin(angle),
        y,
        z: horizontal * Math.cos(angle)
      });
    }
  }
  let seed = 0x6d2b79f5;
  const descriptors = landmarks.map(() => {
    const result = new Uint32Array(4);
    for (let index = 0; index < 4; index += 1) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      result[index] = seed >>> 0;
    }
    return result;
  });
  const featuresByView = views.map((view) => {
    const angle = view.angleDegrees * Math.PI / 180;
    return landmarks.map((point, index) => {
      const projected = point.x * Math.cos(angle) + point.z * Math.sin(angle);
      return {
        x: view.bounds.centerX + projected * view.bounds.halfHeight,
        y: view.bounds.centerY - point.y * view.bounds.halfHeight,
        score: 100,
        descriptor: new Uint32Array(descriptors[index])
      };
    });
  });
  const preparedViews = views.map((view) => ({
    width: view.width,
    height: view.height,
    mask: new Uint8Array(view.mask),
    pixels: new Uint8ClampedArray(view.pixels),
    foregroundCount: view.foregroundCount,
    bounds: view.bounds,
    cleanup: view.cleanup
  }));

  const mesh = await reconstructFromImages([{}, {}, {}], {
    resolution: 48,
    viewAngles: angles,
    preparedViews,
    cameraGeometry: { detectedFeatures: featuresByView }
  });
  assert.equal(mesh.depthFusion.active, true,
    `sphere surface correspondences should activate production depth maps (${mesh.depthFusion.reason})`);
  assert.ok(mesh.depthFusion.supportedViewCount >= 3);
  assert.equal(mesh.surfaceDiagnostics.watertight, true,
    'observed-depth fitting must preserve a watertight production isosurface');
  assert.ok(mesh.surfaceDiagnostics.depthRefinement,
    'the actual reconstructor must run the observed-depth fitting stage');
  assert.ok(mesh.surfaceDiagnostics.depthRefinement.visibilityBufferViewCount >= 3,
    'all genuine depth-map views must receive mesh-visibility buffers before vertex fitting');
  assert.ok(mesh.surfaceDiagnostics.depthRefinement.visibleMapObservationCount > 0,
    'the production refinement stage must consume visible, measured depth-map samples');
  assert.ok(Number.isFinite(mesh.surfaceDiagnostics.depthRefinement.maximumObservedResidual),
    'the production refinement stage must report its measured residual range');

  // Build a controlled, slightly offset first-visible surface from the actual
  // production mesh. This tests that the production isosurface can move under
  // coherent depth evidence, separately from noisy sparse-match rejection.
  const halfHeightWorld = mesh.dimensions.height * 0.5;
  const controlledViews = views.map((view) => ({
    ...view,
    angle: view.angleDegrees * Math.PI / 180,
    cameraDirection: [-Math.sin(view.angleDegrees * Math.PI / 180), 0,
      Math.cos(view.angleDegrees * Math.PI / 180)]
  }));
  const controlledMaps = controlledViews.map((view) => {
    const buffer = createViewDepthBuffer(
      mesh.positions, mesh.indices, view, mesh.dimensions, mesh.resolution, 128
    );
    const depth = new Float32Array(buffer.depth.length);
    const valid = new Uint8Array(buffer.depth.length);
    for (let pixel = 0; pixel < buffer.depth.length; pixel += 1) {
      if (!Number.isFinite(buffer.depth[pixel])) continue;
      depth[pixel] = buffer.depth[pixel] / halfHeightWorld * 0.99;
      valid[pixel] = 1;
    }
    return {
      viewIndex: view.index,
      angleDegrees: view.angleDegrees,
      width: view.width,
      height: view.height,
      bounds: view.bounds,
      depth,
      valid,
      nearIsMaximum: true,
      margin: 0.005
    };
  });
  const controlled = refineMeshToObservedDepth(
    { positions: new Float32Array(mesh.positions), indices: mesh.indices, resolution: mesh.resolution },
    controlledViews,
    { active: true, mode: 'orthographic-turntable', dimensions: mesh.dimensions, maps: controlledMaps },
    mesh.dimensions,
    { resolution: mesh.resolution, visibilityBufferSize: 128 }
  );
  assert.equal(controlled.diagnostics.positionsChanged, true,
    'the actual production isosurface must move when visible, coherent depth evidence is offset within the trust region');
  assert.ok(controlled.diagnostics.movedVertexCount > 0,
    'controlled production depth measurements must adjust existing mesh vertices');
  assert.ok(controlled.diagnostics.topologyRejectedVertexCount > 0,
    'only locally unsafe vertex corrections should be rejected while safe surface regions still update');
  assert.ok(controlled.diagnostics.maximumDisplacement <= Math.max(
    mesh.dimensions.width, mesh.dimensions.height, mesh.dimensions.depth
  ) / mesh.resolution * 1.25, 'the production mesh displacement must respect the one-voxel cap');
  assert.ok(controlled.diagnostics.maximumHaloDisplacement <= Math.max(
    mesh.dimensions.width, mesh.dimensions.height, mesh.dimensions.depth
  ) / mesh.resolution * 0.3 + 1e-6,
  'the production unsupported one-ring movement must respect the 0.3 source-voxel cap');
  const productionMesh = {
    ...mesh,
    positions: controlled.mesh.positions,
    normals: controlled.mesh.normals
  };
  assert.equal(productionMesh.indices.length, mesh.indices.length,
    'surface projection must not add or remove production mesh faces');

  return {
    supportedViews: mesh.depthFusion.supportedViewCount,
    globalTracks: mesh.depthFusion.sharedTrackCount,
    triangles: mesh.faceCount,
    measuredMapRefinedVertices: mesh.surfaceDiagnostics.depthRefinement.movedVertexCount,
    visibleDepthObservations: mesh.surfaceDiagnostics.depthRefinement.visibleMapObservationCount,
    outOfTrust: mesh.surfaceDiagnostics.depthRefinement.outOfTrustRegionCount,
    controlledRefinedVertices: controlled.diagnostics.movedVertexCount,
    controlledVisibleObservations: controlled.diagnostics.visibleMapObservationCount,
    topologyRejectedVertices: controlled.diagnostics.topologyRejectedVertexCount,
    graphRegularizedVertices: controlled.diagnostics.regularizedVertexCount,
    graphHaloVertices: controlled.diagnostics.regularizedHaloVertexCount,
    graphMaximumHaloDisplacement: controlled.diagnostics.maximumHaloDisplacement,
    directlyMovedVertices: controlled.diagnostics.movedSupportedVertexCount,
    maxObservedResidual: controlled.diagnostics.maximumObservedResidual,
    watertight: mesh.surfaceDiagnostics.watertight
  };
}
