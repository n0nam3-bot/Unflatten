/**
 * Confidence-weighted, multi-view vertex-color projection.
 * Colors are blended in linear light and returned in source sRGB so the
 * existing OBJ/GLB color-space boundary remains unchanged.
 */
function srgbToLinear(value) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value) {
  const channel = Math.max(0, Math.min(1, value));
  return channel <= 0.0031308 ? channel * 12.92 : 1.055 * (channel ** (1 / 2.4)) - 0.055;
}

/**
 * Blend source-photo colors for a surface point using only cameras looking
 * toward that point. A fourth-power facing weight makes the transition smooth
 * while still favoring the most face-on photograph. Returns null when no
 * horizontal camera faces the surface (top/bottom faces use the legacy
 * front/back fallback in the reconstructor).
 *
 * samplePixel(view, nx, ny, nz) must return a valid pixel index or -1.
 */
export function blendFacingViewColors(views, normal, nx, ny, nz, samplePixel) {
  if (!Array.isArray(views) || !views.length || !Array.isArray(normal)
    || normal.length !== 3 || typeof samplePixel !== 'function') return null;

  const linear = [0, 0, 0];
  let totalWeight = 0;
  let contributingViewCount = 0;

  for (const view of views) {
    const direction = view.cameraDirection || [Math.sin(view.angle || 0), 0, Math.cos(view.angle || 0)];
    const facing = Math.max(0, normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2]);
    if (facing <= 0.025 || !view.pixels) continue;

    const pixel = samplePixel(view, nx, ny, nz);
    if (!Number.isInteger(pixel) || pixel < 0 || pixel * 4 + 2 >= view.pixels.length) continue;

    const weight = facing ** 4;
    const offset = pixel * 4;
    linear[0] += srgbToLinear(view.pixels[offset] / 255) * weight;
    linear[1] += srgbToLinear(view.pixels[offset + 1] / 255) * weight;
    linear[2] += srgbToLinear(view.pixels[offset + 2] / 255) * weight;
    totalWeight += weight;
    contributingViewCount += 1;
  }

  if (totalWeight <= 1e-8) return null;
  const color = Float32Array.from(linear, (channel) => linearToSrgb(channel / totalWeight));
  return { color, contributingViewCount, totalWeight };
}
