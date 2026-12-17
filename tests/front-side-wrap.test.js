import assert from "node:assert/strict";
import { buildFrontCenteredSideWrap } from "../src/core/front-side-wrap.js";

function makeView(angleDegrees, color, halfWidth) {
  const width = 64;
  const height = 64;
  const mask = new Uint8Array(width * height);
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 7; y <= 56; y += 1) {
    const phase = (y - 7) / 49;
    const rowHalfWidth = Math.max(3, Math.round(halfWidth * (0.62 + 0.38 * Math.sin(Math.PI * phase))));
    for (let x = 32 - rowHalfWidth; x <= 32 + rowHalfWidth; x += 1) {
      const pixel = y * width + x;
      mask[pixel] = 1;
      pixels[pixel * 4] = color[0];
      pixels[pixel * 4 + 1] = color[1];
      pixels[pixel * 4 + 2] = color[2];
      pixels[pixel * 4 + 3] = 255;
    }
  }
  return {
    angleDegrees,
    mirrored: false,
    width,
    height,
    mask,
    pixels,
    bounds: {
      minX: 32 - halfWidth,
      maxX: 32 + halfWidth,
      minY: 7,
      maxY: 56,
      centerX: 32,
      centerY: 31.5,
      halfHeight: 24.5
    }
  };
}

export function runFrontSideWrapTests() {
  const front = makeView(0, [210, 170, 150], 14);
  const right = makeView(90, [30, 120, 220], 10);
  const left = makeView(270, [220, 90, 40], 9);
  const result = buildFrontCenteredSideWrap([front, right, left], {
    width: 0.8,
    height: 1.8,
    depth: 0.6
  }, { maxSide: 64 });

  assert.equal(result.active, true, `front-centered wrap should activate with real front and side photos (${result.reason})`);
  assert.deepEqual(result.sideAngles, [90, 270], "both genuine cardinal side profiles should contribute");
  assert.ok(result.vertexCount > 500, "the wrap should contain a visible sampled surface, not just a few landmarks");
  assert.ok(result.triangleCount > 500, "neighboring side-profile samples should form a connected curved sheet");
  assert.ok(result.frontOverlapVertexCount > 40, "the side sheets must deliberately reach and overlap the front centerline");
  assert.equal(result.viewportOnly, true);
  assert.equal(result.exported, false);
  assert.equal(result.intentionalFrontOverlap, true);
  assert.equal(result.positions.length, result.colors.length);
  assert.equal(result.indices.length % 3, 0);
  assert.ok([...result.positions].every(Number.isFinite));
  assert.ok([...result.colors].every(Number.isFinite));

  const rightStats = result.sideDiagnostics.find((entry) => entry.angleDegrees === 90);
  const leftStats = result.sideDiagnostics.find((entry) => entry.angleDegrees === 270);
  assert.ok(rightStats && rightStats.maxModelX > 0.1,
    "the Right profile should sweep from the front center into positive model X");
  assert.ok(leftStats && leftStats.minModelX < -0.1,
    "the Left profile should sweep from the front center into negative model X");
  assert.ok(rightStats.frontAnchorVertexCount > 0 && leftStats.frontAnchorVertexCount > 0,
    "both sides should terminate at the same front-centered overlap region");

  const noSide = buildFrontCenteredSideWrap([front], { height: 1.8 });
  assert.equal(noSide.active, false, "a front-only set must not invent side curvature");

  const mirroredSide = { ...right, mirrored: true };
  const mirroredOnly = buildFrontCenteredSideWrap([front, mirroredSide], { height: 1.8 });
  assert.equal(mirroredOnly.active, false, "a mirrored side must not be treated as measured geometry");

  return {
    sideAngles: result.sideAngles,
    vertices: result.vertexCount,
    triangles: result.triangleCount,
    frontOverlapVertices: result.frontOverlapVertexCount,
    mirroredEvidenceRejected: true
  };
}
