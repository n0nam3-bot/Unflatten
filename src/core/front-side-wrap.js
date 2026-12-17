/**
 * Experimental side-to-front wrap surface.
 *
 * This deliberately bends each genuine cardinal side silhouette into a
 * quarter-arc whose front-facing edge lands on the front view's centerline.
 * The two side sheets therefore overlap the center of the front image by
 * design. This is a viewport diagnostic only: it does not alter occupancy,
 * the production hull, or OBJ/GLB exports.
 */

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const wrapAngle = (value) => ((Number(value) % 360) + 360) % 360;

function boundsOf(view) {
  if (view.bounds) return view.bounds;
  let minX = view.width;
  let minY = view.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < view.height; y += 1) {
    for (let x = 0; x < view.width; x += 1) {
      if (!view.mask[y * view.width + x]) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    minX, minY, maxX, maxY,
    centerX: (minX + maxX) * 0.5,
    centerY: (minY + maxY) * 0.5,
    halfHeight: Math.max(1, (maxY - minY) * 0.5)
  };
}

function rowExtent(mask, width, height, y) {
  if (y < 0 || y >= height) return null;
  const offset = y * width;
  let minX = width;
  let maxX = -1;
  for (let x = 0; x < width; x += 1) {
    if (!mask[offset + x]) continue;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
  }
  return maxX < minX ? null : { minX, maxX };
}

function steppedCoordinates(minimum, maximum, step) {
  const values = [];
  for (let value = minimum; value <= maximum; value += step) values.push(value);
  if (values.length && values[values.length - 1] !== maximum) values.push(maximum);
  return values;
}

function inactive(reason) {
  return {
    active: false,
    mode: "side-profile-quarter-arc-to-front-center",
    reason,
    positions: new Float32Array(0),
    colors: new Float32Array(0),
    indices: new Uint32Array(0),
    vertexCount: 0,
    triangleCount: 0,
    frontOverlapVertexCount: 0,
    sideAngles: []
  };
}

/**
 * Build a translucent, curved side-photo surface that starts at the shared
 * front centerline and sweeps toward the corresponding front silhouette edge.
 */
export function buildFrontCenteredSideWrap(views, dimensions, options = {}) {
  if (!Array.isArray(views) || !dimensions || !(dimensions.height > 0)) {
    return inactive("The side-wrap test requires prepared views and valid model height.");
  }

  const front = views.find((view) => !view.mirrored && Math.abs(wrapAngle(view.angleDegrees)) < 0.5);
  if (!front || !(front.mask instanceof Uint8Array) || !front.pixels) {
    return inactive("A genuine Front view is required to anchor the side wrap.");
  }

  const sideViews = views.filter((view) => !view.mirrored
    && (Math.abs(wrapAngle(view.angleDegrees) - 90) < 0.5
      || Math.abs(wrapAngle(view.angleDegrees) - 270) < 0.5)
    && view.mask instanceof Uint8Array && view.pixels);
  if (!sideViews.length) {
    return inactive("At least one genuine Right or Left side view is required.");
  }

  const frontBounds = boundsOf(front);
  if (!frontBounds) return inactive("The Front view has no usable foreground.");
  const maxSide = clamp(Math.floor(options.maxSide ?? 192), 64, 256);
  const halfWorldHeight = dimensions.height * 0.5;
  const positions = [];
  const colors = [];
  const indices = [];
  const sideDiagnostics = [];
  let frontOverlapVertexCount = 0;

  for (const side of sideViews) {
    const angle = wrapAngle(side.angleDegrees);
    const sideSign = angle === 90 ? 1 : -1;
    const sine = angle === 90 ? 1 : -1;
    const sideBounds = boundsOf(side);
    if (!sideBounds) continue;

    const step = Math.max(1, Math.ceil(Math.max(side.width, side.height) / maxSide));
    const yCoordinates = steppedCoordinates(sideBounds.minY, sideBounds.maxY, step);
    const previousRow = { ids: null, y: -Infinity };
    let sideVertices = 0;
    let sideTriangles = 0;
    let sideAnchors = 0;
    let minModelX = Infinity;
    let maxModelX = -Infinity;

    let priorIds = null;
    let priorY = -Infinity;

    for (const sideY of yCoordinates) {
      const sideRow = rowExtent(side.mask, side.width, side.height, sideY);
      if (!sideRow) {
        priorIds = null;
        priorY = sideY;
        continue;
      }

      const modelY = (sideBounds.centerY - sideY) / Math.max(1, sideBounds.halfHeight);
      const frontY = Math.round(frontBounds.centerY - modelY * Math.max(1, frontBounds.halfHeight));
      const frontRow = rowExtent(front.mask, front.width, front.height, frontY);
      if (!frontRow) {
        priorIds = null;
        priorY = sideY;
        continue;
      }

      const frontHalfWidth = (frontRow.maxX - frontRow.minX) * 0.5 / Math.max(1, frontBounds.halfHeight);
      if (!(frontHalfWidth > 0.004)) {
        priorIds = null;
        priorY = sideY;
        continue;
      }

      // In the Right (90°) view, the subject's front is at the right edge.
      // In the Left (270°) view, the subject's front is at the left edge.
      const frontEdge = angle === 90 ? sideRow.maxX : sideRow.minX;
      const farEdge = angle === 90 ? sideRow.minX : sideRow.maxX;
      const direction = farEdge >= frontEdge ? 1 : -1;
      const xCoordinates = [frontEdge];
      for (let x = frontEdge + direction * step;
        direction > 0 ? x < farEdge : x > farEdge;
        x += direction * step) {
        xCoordinates.push(x);
      }
      if (xCoordinates[xCoordinates.length - 1] !== farEdge) xCoordinates.push(farEdge);

      const rowIds = new Int32Array(xCoordinates.length);
      rowIds.fill(-1);

      for (let column = 0; column < xCoordinates.length; column += 1) {
        const sideX = xCoordinates[column];
        const sourcePixel = sideY * side.width + sideX;
        if (!side.mask[sourcePixel]) continue;

        const profileSpan = Math.max(1, sideRow.maxX - sideRow.minX);
        const progress = clamp(Math.abs(sideX - frontEdge) / profileSpan, 0, 1);
        // A quarter-circle sweep: q=0 is the front image centerline; q=1
        // reaches the corresponding half-width measured in the Front image.
        const theta = progress * Math.PI * 0.5;
        const modelX = sideSign * frontHalfWidth * Math.sin(theta);
        // The side image's horizontal coordinate is the shared physical Z
        // coordinate at 90°/270°; retain that measured profile depth.
        const projectedSideX = (sideX - sideBounds.centerX) / Math.max(1, sideBounds.halfHeight);
        const modelZ = projectedSideX / sine;

        const vertex = positions.length / 3;
        positions.push(
          modelX * halfWorldHeight,
          modelY * halfWorldHeight,
          modelZ * halfWorldHeight
        );
        const colorOffset = sourcePixel * 4;
        colors.push(
          side.pixels[colorOffset] / 255,
          side.pixels[colorOffset + 1] / 255,
          side.pixels[colorOffset + 2] / 255
        );
        rowIds[column] = vertex;
        sideVertices += 1;
        minModelX = Math.min(minModelX, modelX);
        maxModelX = Math.max(maxModelX, modelX);
        if (progress <= 1e-6) {
          sideAnchors += 1;
          frontOverlapVertexCount += 1;
        }
      }

      if (priorIds && sideY - priorY <= step + 1) {
        const columns = Math.min(priorIds.length, rowIds.length);
        for (let column = 0; column + 1 < columns; column += 1) {
          const a = priorIds[column];
          const b = priorIds[column + 1];
          const c = rowIds[column];
          const d = rowIds[column + 1];
          if (a < 0 || b < 0 || c < 0 || d < 0) continue;
          indices.push(a, c, b, b, c, d);
          sideTriangles += 2;
        }
      }

      priorIds = rowIds;
      priorY = sideY;
    }

    if (sideVertices && sideTriangles) {
      sideDiagnostics.push({
        angleDegrees: angle,
        vertexCount: sideVertices,
        triangleCount: sideTriangles,
        frontAnchorVertexCount: sideAnchors,
        minModelX,
        maxModelX
      });
    }
  }

  if (!indices.length || !frontOverlapVertexCount) {
    return inactive("The supplied side rows could not be aligned to the Front silhouette; no wrap surface was created.");
  }

  const sideAngles = sideDiagnostics.map((entry) => entry.angleDegrees);
  return {
    active: true,
    mode: "side-profile-quarter-arc-to-front-center",
    reason: "Genuine side silhouettes were bent into quarter-arc sheets that intentionally overlap the Front centerline.",
    positions: new Float32Array(positions),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
    frontOverlapVertexCount,
    sideAngles,
    sideDiagnostics,
    viewportOnly: true,
    exported: false,
    intentionalFrontOverlap: true
  };
}
