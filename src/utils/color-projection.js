/**
 * Confidence-weighted, outlier-resistant multi-view vertex-color projection.
 * Colors are compared and blended in linear light, then returned in source
 * sRGB so the existing OBJ/GLB color-space boundary remains unchanged.
 *
 * A shared scratch buffer avoids allocating candidate arrays once per vertex.
 * Reconstruction is synchronous during this pass and supports at most eight
 * effective views, so the scratch storage is safe to reuse between calls.
 */
const MAX_PROJECTION_VIEWS = 8;
const COLOR_AGREEMENT_LIMIT = 0.22;
const candidateScratch = new Float64Array(MAX_PROJECTION_VIEWS * 6);

function srgbToLinear(value) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const channel = Math.max(0, Math.min(1, value));
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * (channel ** (1 / 2.4)) - 0.055;
}

/**
 * Blend source-photo colors for a surface point using only cameras looking
 * toward that point. The strongest-facing valid sample is the consistency
 * anchor. Other views contribute only when their linear-RGB sample is close
 * enough to that anchor; incompatible samples are rejected instead of
 * creating doubled edges or ghosted facial/clothing details.
 *
 * A fourth-power facing weight still favors the most face-on photograph.
 * Returns null when no horizontal camera faces a valid foreground pixel.
 * samplePixel(view, nx, ny, nz) must return a valid pixel index or -1.
 */
export function blendFacingViewColors(views, normal, nx, ny, nz, samplePixel, options = {}) {
  if (!Array.isArray(views) || !views.length || views.length > MAX_PROJECTION_VIEWS
    || !Array.isArray(normal) || normal.length !== 3 || typeof samplePixel !== 'function') return null;

  const agreementLimit = Number.isFinite(options?.maxColorDistance)
    ? Math.max(0, Math.min(Math.sqrt(3), options.maxColorDistance))
    : COLOR_AGREEMENT_LIMIT;
  let candidateCount = 0;
  let dominantIndex = -1;
  let dominantWeight = -1;
  let dominantAxisPriority = -1;

  for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
    const view = views[viewIndex];
    const direction = view.cameraDirection || [Math.sin(view.angle || 0), 0, Math.cos(view.angle || 0)];
    const facing = Math.max(0, normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2]);
    if (facing <= 0.025 || !view.pixels) continue;

    const pixel = samplePixel(view, nx, ny, nz);
    if (!Number.isInteger(pixel) || pixel < 0 || pixel * 4 + 2 >= view.pixels.length) continue;

    const weight = facing ** 4;
    const pixelOffset = pixel * 4;
    const scratchOffset = candidateCount * 6;
    candidateScratch[scratchOffset] = weight;
    candidateScratch[scratchOffset + 1] = srgbToLinear(view.pixels[pixelOffset] / 255);
    candidateScratch[scratchOffset + 2] = srgbToLinear(view.pixels[pixelOffset + 1] / 255);
    candidateScratch[scratchOffset + 3] = srgbToLinear(view.pixels[pixelOffset + 2] / 255);
    candidateScratch[scratchOffset + 4] = viewIndex;

    // At an exact front/side diagonal, both cameras can have the same normal
    // weight. Choosing whichever photo happened to be uploaded first made the
    // face texture order-dependent. Prefer the axis most aligned with the
    // surface normal; on a perfect tie, prefer Front/Back for face-facing
    // surfaces so side-profile facial features do not arbitrarily overwrite
    // the front portrait at the diagonal seam.
    const frontAxisAlignment = Math.abs(normal[2]);
    const sideAxisAlignment = Math.abs(normal[0]);
    const preferFrontAxis = frontAxisAlignment >= sideAxisAlignment - 1e-9;
    const viewIsFrontAxis = Math.abs(direction[2]) >= Math.abs(direction[0]);
    const axisPriority = preferFrontAxis === viewIsFrontAxis ? 1 : 0;
    candidateScratch[scratchOffset + 5] = axisPriority;

    if (weight > dominantWeight + 1e-12
      || (Math.abs(weight - dominantWeight) <= 1e-12 && axisPriority > dominantAxisPriority)) {
      dominantWeight = weight;
      dominantAxisPriority = axisPriority;
      dominantIndex = candidateCount;
    }
    candidateCount += 1;
  }

  if (candidateCount === 0 || dominantIndex < 0) return null;

  const dominantOffset = dominantIndex * 6;
  const anchorRed = candidateScratch[dominantOffset + 1];
  const anchorGreen = candidateScratch[dominantOffset + 2];
  const anchorBlue = candidateScratch[dominantOffset + 3];
  const agreementLimitSquared = agreementLimit * agreementLimit;
  const linear = [0, 0, 0];
  let totalWeight = 0;
  let contributingViewCount = 0;
  let rejectedViewCount = 0;

  for (let candidate = 0; candidate < candidateCount; candidate += 1) {
    const offset = candidate * 6;
    const red = candidateScratch[offset + 1];
    const green = candidateScratch[offset + 2];
    const blue = candidateScratch[offset + 3];
    const redDifference = red - anchorRed;
    const greenDifference = green - anchorGreen;
    const blueDifference = blue - anchorBlue;
    const distanceSquared = redDifference * redDifference
      + greenDifference * greenDifference
      + blueDifference * blueDifference;

    if (distanceSquared > agreementLimitSquared) {
      rejectedViewCount += 1;
      continue;
    }

    const weight = candidateScratch[offset];
    linear[0] += red * weight;
    linear[1] += green * weight;
    linear[2] += blue * weight;
    totalWeight += weight;
    contributingViewCount += 1;
  }

  if (totalWeight <= 1e-8) return null;
  const color = Float32Array.from(linear, (channel) => linearToSrgb(channel / totalWeight));
  return {
    color,
    contributingViewCount,
    rejectedViewCount,
    dominantViewIndex: candidateScratch[dominantOffset + 4],
    totalWeight
  };
}
