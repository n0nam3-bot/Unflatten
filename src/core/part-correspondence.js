/**
 * Appearance-region support for multi-view landmark correspondence.
 *
 * This is deliberately a local, deterministic image cue rather than a semantic
 * classifier. It helps prevent a visually similar FAST/BRIEF corner on one
 * garment/limb region from being paired with a different region in another
 * view. It never assigns anatomical names or creates geometry by itself.
 */
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function srgbToLinear(value) {
  const channel = clamp(Number(value) / 255, 0, 1);
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function rgbToLab(red, green, blue) {
  const r = srgbToLinear(red);
  const g = srgbToLinear(green);
  const b = srgbToLinear(blue);
  const x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750;
  const z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883;
  const transform = (value) => value > 0.0088564517
    ? Math.cbrt(value)
    : 7.787037 * value + 16 / 116;
  const fx = transform(x);
  const fy = transform(y);
  const fz = transform(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Average a small foreground-only color patch in perceptual Lab space. */
export function describeFeatureAppearance(feature, view, options = {}) {
  if (!feature || !view || !view.pixels || !(view.mask instanceof Uint8Array)
    || !Number.isInteger(view.width) || !Number.isInteger(view.height)
    || view.mask.length !== view.width * view.height
    || view.pixels.length !== view.width * view.height * 4
    || !Number.isFinite(feature.x) || !Number.isFinite(feature.y)) return null;

  const radius = clamp(Math.floor(options.radius ?? 4), 1, 8);
  const stride = Math.max(1, Math.floor(options.stride ?? 2));
  const centerX = Math.round(feature.x);
  const centerY = Math.round(feature.y);
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let dy = -radius; dy <= radius; dy += stride) {
    const y = centerY + dy;
    if (y < 0 || y >= view.height) continue;
    for (let dx = -radius; dx <= radius; dx += stride) {
      const x = centerX + dx;
      if (x < 0 || x >= view.width) continue;
      const pixel = y * view.width + x;
      if (!view.mask[pixel]) continue;
      const offset = pixel * 4;
      if (view.pixels[offset + 3] < 24) continue;
      red += view.pixels[offset];
      green += view.pixels[offset + 1];
      blue += view.pixels[offset + 2];
      count += 1;
    }
  }
  if (count < 4) return null;
  const lab = rgbToLab(red / count, green / count, blue / count);
  const chroma = Math.hypot(lab[1], lab[2]);
  const hue = (Math.atan2(lab[2], lab[1]) / (Math.PI * 2) + 1) % 1;
  return { lab, chroma, hue, sampleCount: count };
}

/** A lightness-tolerant Lab distance; chroma mismatches remain expensive. */
export function featureAppearanceDistance(first, second) {
  if (!first || !second) return 0;
  const lightness = (first.lab[0] - second.lab[0]) * 0.42;
  const a = first.lab[1] - second.lab[1];
  const b = first.lab[2] - second.lab[2];
  return clamp(Math.hypot(lightness, a, b) / 100, 0, 1);
}

/**
 * A coarse, view-independent region key used only to keep local Delaunay
 * patches from bridging unrelated colors/heights. It is not a semantic part ID.
 */
export function getAppearanceRegionKey(appearance, normalizedY, options = {}) {
  const bands = clamp(Math.floor(options.heightBands ?? 3), 3, 16);
  const heightBand = clamp(Math.floor(((clamp(Number(normalizedY) || 0, -1, 1) + 1) * 0.5) * bands), 0, bands - 1);
  if (!appearance) return `${heightBand}:unknown`;
  const chromaThreshold = Math.max(4, Number(options.neutralChroma ?? 12));
  const hueBands = clamp(Math.floor(options.hueBands ?? 8), 4, 16);
  const hueBand = appearance.chroma < chromaThreshold
    ? 'neutral'
    : String(Math.floor(appearance.hue * hueBands) % hueBands);
  const chromaBand = appearance.chroma < chromaThreshold
    ? 0
    : appearance.chroma < 28 ? 1 : 2;
  return `${heightBand}:${hueBand}:${chromaBand}`;
}

function descriptorDistance(first, second) {
  if (!first?.descriptor || !second?.descriptor) return Infinity;
  let count = 0;
  for (let index = 0; index < 4; index += 1) {
    let value = first.descriptor[index] ^ second.descriptor[index];
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    count += (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return count;
}

/**
 * Mutual-nearest BRIEF matching with a conservative color-region consistency
 * term. The return value includes the source array indices for global tracks.
 */
export function matchPartAwareFeatures(source, target, sourceView, targetView, options = {}) {
  if (!Array.isArray(source) || !Array.isArray(target)) {
    throw new TypeError('Part-aware matching requires two feature arrays.');
  }
  if (!source.length || !target.length) return { matches: [], appearanceRejectedCount: 0 };
  const verticalTolerance = clamp(Number(options.verticalTolerance ?? 0.035), 0.005, 0.12);
  const maxDistance = clamp(Number(options.maxHamming ?? 76), 8, 128);
  const ratio = clamp(Number(options.ratio ?? 0.94), 0.55, 0.995);
  const minimumGap = clamp(Number(options.minimumUniqueness ?? 4), 0, 32);
  const appearanceWeight = clamp(Number(options.appearanceWeight ?? 4), 0, 40);
  const maximumAppearanceDistance = clamp(Number(options.maximumAppearanceDistance ?? 0.62), 0.08, 0.9);
  const sourceCoordinates = source.map((feature) => ({
    y: sourceView?.bounds?.centerY != null && sourceView?.bounds?.halfHeight
      ? (sourceView.bounds.centerY - feature.y) / sourceView.bounds.halfHeight
      : (sourceView.height * 0.5 - feature.y) / Math.max(1, sourceView.height * 0.5),
    appearance: describeFeatureAppearance(feature, sourceView, options.appearance)
  }));
  const targetCoordinates = target.map((feature) => ({
    y: targetView?.bounds?.centerY != null && targetView?.bounds?.halfHeight
      ? (targetView.bounds.centerY - feature.y) / targetView.bounds.halfHeight
      : (targetView.height * 0.5 - feature.y) / Math.max(1, targetView.height * 0.5),
    appearance: describeFeatureAppearance(feature, targetView, options.appearance)
  }));
  let appearanceRejectedCount = 0;

  const findNearest = (left, right, leftCoordinates, rightCoordinates, countRejections = false) => left.map((feature, leftIndex) => {
    let best = -1;
    let bestDistance = Infinity;
    let secondDistance = Infinity;
    let bestAppearanceDistance = 0;
    for (let rightIndex = 0; rightIndex < right.length; rightIndex += 1) {
      const verticalError = Math.abs(leftCoordinates[leftIndex].y - rightCoordinates[rightIndex].y);
      if (verticalError > verticalTolerance) continue;
      const appearanceDistance = featureAppearanceDistance(
        leftCoordinates[leftIndex].appearance,
        rightCoordinates[rightIndex].appearance
      );
      if (appearanceDistance > maximumAppearanceDistance) {
        if (countRejections) appearanceRejectedCount += 1;
        continue;
      }
      const visualDistance = descriptorDistance(feature, right[rightIndex]);
      if (!Number.isFinite(visualDistance) || visualDistance > maxDistance) continue;
      const combinedDistance = visualDistance + appearanceDistance * appearanceWeight;
      if (combinedDistance < bestDistance) {
        secondDistance = bestDistance;
        bestDistance = combinedDistance;
        best = rightIndex;
        bestAppearanceDistance = appearanceDistance;
      } else if (combinedDistance < secondDistance) {
        secondDistance = combinedDistance;
      }
    }
    const unique = best >= 0
      && (!Number.isFinite(secondDistance)
        || (secondDistance - bestDistance >= minimumGap && bestDistance < secondDistance * ratio));
    return {
      best: unique ? best : -1,
      distance: bestDistance,
      appearanceDistance: bestAppearanceDistance
    };
  });

  // Rejection counts are diagnostics only; evaluate both directions separately.
  const forward = findNearest(source, target, sourceCoordinates, targetCoordinates, true);
  const reverse = findNearest(target, source, targetCoordinates, sourceCoordinates, false);
  const matches = [];
  for (let index = 0; index < forward.length; index += 1) {
    const match = forward[index];
    if (match.best < 0 || reverse[match.best]?.best !== index) continue;
    const firstAppearance = sourceCoordinates[index].appearance;
    const secondAppearance = targetCoordinates[match.best].appearance;
    const averageAppearance = firstAppearance && secondAppearance
      ? {
        lab: firstAppearance.lab.map((value, channel) => (value + secondAppearance.lab[channel]) * 0.5),
        chroma: (firstAppearance.chroma + secondAppearance.chroma) * 0.5,
        hue: firstAppearance.chroma + secondAppearance.chroma < 1e-6
          ? 0
          : (Math.atan2(
            Math.sin(firstAppearance.hue * Math.PI * 2) + Math.sin(secondAppearance.hue * Math.PI * 2),
            Math.cos(firstAppearance.hue * Math.PI * 2) + Math.cos(secondAppearance.hue * Math.PI * 2)
          ) / (Math.PI * 2) + 1) % 1
      }
      : null;
    const verticalError = Math.abs(sourceCoordinates[index].y - targetCoordinates[match.best].y);
    const rawHamming = descriptorDistance(source[index], target[match.best]);
    matches.push({
      first: source[index],
      second: target[match.best],
      firstIndex: index,
      secondIndex: match.best,
      distance: match.distance,
      hammingDistance: rawHamming,
      appearanceDistance: match.appearanceDistance,
      verticalError,
      partKey: getAppearanceRegionKey(averageAppearance,
        (sourceCoordinates[index].y + targetCoordinates[match.best].y) * 0.5),
      confidence: clamp(1 - (rawHamming / Math.max(1, maxDistance)) * 0.72
        - match.appearanceDistance * 0.28, 0.1, 1)
    });
  }
  return { matches, appearanceRejectedCount };
}
