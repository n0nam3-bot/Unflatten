/**
 * Browser-side foreground extraction.
 *
 * The segmenter samples a palette of colors from all four image edges instead
 * of comparing pixels to one averaged perimeter RGB value. This is more
 * tolerant of gradients and multi-tone backdrops, and runs entirely locally.
 */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function getSourceDimensions(source) {
  const width = source.naturalWidth || source.videoWidth || source.width;
  const height = source.naturalHeight || source.videoHeight || source.height;
  if (!width || !height) throw new Error('A selected photo could not be decoded.');
  return { width, height };
}

function colorDistanceSquared(data, offset, color) {
  const dr = data[offset] - color[0];
  const dg = data[offset + 1] - color[1];
  const db = data[offset + 2] - color[2];
  return dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
}

function normalizePhotoRect(rect, width, height) {
  if (rect && Number.isInteger(rect.left) && Number.isInteger(rect.top)
    && Number.isInteger(rect.right) && Number.isInteger(rect.bottom)
    && Number.isInteger(rect.width) && Number.isInteger(rect.height)) {
    const left = clamp(rect.left, 0, width - 1);
    const top = clamp(rect.top, 0, height - 1);
    const right = clamp(rect.right, left, width - 1);
    const bottom = clamp(rect.bottom, top, height - 1);
    return { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 };
  }
  const left = clamp(Math.floor(rect?.left ?? 0), 0, width - 1);
  const top = clamp(Math.floor(rect?.top ?? 0), 0, height - 1);
  const right = clamp(Math.ceil(rect?.right ?? width) - 1, left, width - 1);
  const bottom = clamp(Math.ceil(rect?.bottom ?? height) - 1, top, height - 1);
  return { left, top, right, bottom, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Sample the actual photograph rectangle, not the square processing canvas.
 * Portrait/landscape images are letterboxed with transparent padding; those
 * outer canvas edges contain no backdrop colors and must never seed the
 * background palette.
 */
function sampleBackgroundPalette(imageData, width, height, sampleCount = 32, photoRect = null) {
  const data = imageData.data;
  const rect = normalizePhotoRect(photoRect, width, height);
  const palette = [];
  const add = (x, y) => {
    const offset = (y * width + x) * 4;
    if (data[offset + 3] < 24) return;
    const color = [data[offset], data[offset + 1], data[offset + 2]];
    if (palette.every((existing) => colorDistanceSquared(color, 0, existing) > 64)) palette.push(color);
  };

  for (let index = 0; index < sampleCount; index += 1) {
    const fraction = sampleCount <= 1 ? 0 : index / (sampleCount - 1);
    const x = clamp(Math.round(rect.left + fraction * (rect.right - rect.left)), rect.left, rect.right);
    const y = clamp(Math.round(rect.top + fraction * (rect.bottom - rect.top)), rect.top, rect.bottom);
    add(x, rect.top);
    add(x, rect.bottom);
    add(rect.left, y);
    add(rect.right, y);
  }
  return palette;
}

function nearestBackgroundDistanceSquared(data, offset, palette) {
  let nearest = Infinity;
  for (const color of palette) {
    const distance = colorDistanceSquared(data, offset, color);
    if (distance < nearest) nearest = distance;
  }
  return nearest;
}

function pixelColorDistanceSquared(data, leftOffset, rightOffset) {
  const dr = data[leftOffset] - data[rightOffset];
  const dg = data[leftOffset + 1] - data[rightOffset + 1];
  const db = data[leftOffset + 2] - data[rightOffset + 2];
  return dr * dr * 0.30 + dg * dg * 0.59 + db * db * 0.11;
}

/** Return the tight foreground rectangle used to register views consistently. */
export function getMaskBounds(mask, width, height) {
  if (!(mask instanceof Uint8Array) || mask.length !== width * height) {
    throw new TypeError('Mask bounds require a matching Uint8Array.');
  }
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    minX, minY, maxX, maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
    centerX: (minX + maxX) * 0.5,
    centerY: (minY + maxY) * 0.5,
    halfWidth: Math.max(1, (maxX - minX) * 0.5),
    halfHeight: Math.max(1, (maxY - minY) * 0.5)
  };
}

/**
 * Segment the border-connected backdrop. A palette handles broad color changes;
 * local color continuity lets a smooth gradient reach beyond individual palette
 * samples without allowing every matching color inside the object to be erased.
 */
function createBorderBackgroundMask(imageData, width, height, palette, threshold, photoRect = null) {
  const data = imageData.data;
  const total = width * height;
  const background = new Uint8Array(total);
  const queued = new Uint8Array(total);
  const queue = new Int32Array(total);
  const rect = normalizePhotoRect(photoRect, width, height);
  const thresholdSquared = threshold * threshold;
  const expandedPaletteLimit = (threshold * 2.25) ** 2;
  const localContinuityLimit = (Math.max(8, threshold * 0.48)) ** 2;
  let head = 0;
  let tail = 0;

  // Transparent letterbox pixels can be marked immediately. Opaque pixels
  // that merely resemble the edge palette are not background by themselves:
  // they must be reached by the edge-seeded flood below. This protects light
  // hair, skin, highlights, and clothing details inside the character when
  // those colors overlap the backdrop palette.
  for (let pixel = 0; pixel < total; pixel += 1) {
    if (data[pixel * 4 + 3] < 24) background[pixel] = 1;
  }

  const seed = (x, y) => {
    const pixel = y * width + x;
    const offset = pixel * 4;
    if (data[offset + 3] < 24
      || (palette.length && nearestBackgroundDistanceSquared(data, offset, palette) <= thresholdSquared)) {
      background[pixel] = 1;
      if (!queued[pixel]) {
        queued[pixel] = 1;
        queue[tail++] = pixel;
      }
    }
  };

  // Seed only the actual source-photo rectangle. Seeding the outer square
  // canvas fails for portrait images because those borders are transparent.
  for (let x = rect.left; x <= rect.right; x += 1) {
    seed(x, rect.top);
    seed(x, rect.bottom);
  }
  for (let y = rect.top + 1; y < rect.bottom; y += 1) {
    seed(rect.left, y);
    seed(rect.right, y);
  }

  while (head < tail) {
    const pixel = queue[head++];
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    const neighbors = [
      x > 0 ? pixel - 1 : -1,
      x + 1 < width ? pixel + 1 : -1,
      y > 0 ? pixel - width : -1,
      y + 1 < height ? pixel + width : -1
    ];
    for (const neighbor of neighbors) {
      if (neighbor < 0 || queued[neighbor]) continue;
      if (background[neighbor]) {
        queued[neighbor] = 1;
        queue[tail++] = neighbor;
        continue;
      }
      const offset = neighbor * 4;
      if (data[offset + 3] < 24) {
        background[neighbor] = 1;
        queued[neighbor] = 1;
        queue[tail++] = neighbor;
        continue;
      }
      if (!palette.length) continue;
      const paletteDistance = nearestBackgroundDistanceSquared(data, offset, palette);
      const localDistance = pixelColorDistanceSquared(data, offset, pixel * 4);
      if (paletteDistance <= thresholdSquared
        || (paletteDistance <= expandedPaletteLimit && localDistance <= localContinuityLimit)) {
        background[neighbor] = 1;
        queued[neighbor] = 1;
        queue[tail++] = neighbor;
      }
    }
  }
  return background;
}

/**
 * Removes small disconnected foreground components and fills only small
 * enclosed background holes. Eight-connectivity is used for foreground
 * components; four-connectivity is used for background holes.
 */
export function cleanSilhouetteMask(mask, width, height, options = {}) {
  if (!(mask instanceof Uint8Array) || !Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || mask.length !== width * height) {
    throw new TypeError('Silhouette cleanup requires a Uint8Array matching the supplied width and height.');
  }

  const totalPixels = mask.length;
  const labels = new Int32Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  const componentSizes = [0];
  let componentCount = 0;
  let largestComponentLabel = 0;
  let largestComponentSize = 0;

  for (let start = 0; start < totalPixels; start += 1) {
    if (!mask[start] || labels[start]) continue;
    componentCount += 1;
    const label = componentCount;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    labels[start] = label;

    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = Math.floor(index / width);
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
          if (!offsetX && !offsetY) continue;
          const neighborX = x + offsetX;
          const neighborY = y + offsetY;
          if (neighborX < 0 || neighborX >= width || neighborY < 0 || neighborY >= height) continue;
          const neighbor = neighborY * width + neighborX;
          if (!mask[neighbor] || labels[neighbor]) continue;
          labels[neighbor] = label;
          queue[tail++] = neighbor;
        }
      }
    }

    componentSizes[label] = tail;
    if (tail > largestComponentSize) {
      largestComponentSize = tail;
      largestComponentLabel = label;
    }
  }

  const minComponentPixels = Math.max(
    1,
    Math.floor(Number(options.minComponentPixels ?? 4)),
    Math.ceil(totalPixels * Number(options.minComponentRatio ?? 0.00015))
  );
  const cleaned = new Uint8Array(totalPixels);
  let retainedComponentCount = 0;
  let removedComponentCount = 0;
  let removedPixelCount = 0;

  for (let label = 1; label <= componentCount; label += 1) {
    const componentSize = componentSizes[label];
    const keep = label === largestComponentLabel || componentSize >= minComponentPixels;
    if (keep) retainedComponentCount += 1;
    else {
      removedComponentCount += 1;
      removedPixelCount += componentSize;
    }
  }
  for (let index = 0; index < totalPixels; index += 1) {
    const label = labels[index];
    if (label && (label === largestComponentLabel || componentSizes[label] >= minComponentPixels)) cleaned[index] = 1;
  }

  const exterior = new Uint8Array(totalPixels);
  let head = 0;
  let tail = 0;
  const enqueueExterior = (index) => {
    if (!cleaned[index] && !exterior[index]) {
      exterior[index] = 1;
      queue[tail++] = index;
    }
  };
  for (let x = 0; x < width; x += 1) {
    enqueueExterior(x);
    if (height > 1) enqueueExterior((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueueExterior(y * width);
    if (width > 1) enqueueExterior(y * width + width - 1);
  }
  while (head < tail) {
    const index = queue[head++];
    const x = index % width;
    const y = Math.floor(index / width);
    if (x > 0) enqueueExterior(index - 1);
    if (x + 1 < width) enqueueExterior(index + 1);
    if (y > 0) enqueueExterior(index - width);
    if (y + 1 < height) enqueueExterior(index + width);
  }

  const maxHolePixels = Math.max(
    0,
    Math.floor(Number(options.maxHolePixels ?? Math.max(8, Math.floor(totalPixels * 0.00035))))
  );
  let filledHoleCount = 0;
  let filledHolePixels = 0;
  for (let start = 0; start < totalPixels; start += 1) {
    if (cleaned[start] || exterior[start]) continue;
    head = 0;
    tail = 0;
    queue[tail++] = start;
    exterior[start] = 2;
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = Math.floor(index / width);
      const neighbors = [
        x > 0 ? index - 1 : -1,
        x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1,
        y + 1 < height ? index + width : -1
      ];
      for (const neighbor of neighbors) {
        if (neighbor < 0 || cleaned[neighbor] || exterior[neighbor]) continue;
        exterior[neighbor] = 2;
        queue[tail++] = neighbor;
      }
    }
    if (tail <= maxHolePixels) {
      filledHoleCount += 1;
      filledHolePixels += tail;
      for (let index = 0; index < tail; index += 1) cleaned[queue[index]] = 1;
    }
  }

  let foregroundCount = 0;
  for (let index = 0; index < cleaned.length; index += 1) foregroundCount += cleaned[index];
  return {
    mask: cleaned,
    foregroundCount,
    componentCount,
    retainedComponentCount,
    removedComponentCount,
    removedPixelCount,
    filledHoleCount,
    filledHolePixels,
    minComponentPixels,
    maxHolePixels
  };
}

function colorFilledHoles(imageData, originalMask, cleanedMask, width, height) {
  const data = imageData.data;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const pixel = y * width + x;
      if (originalMask[pixel] || !cleanedMask[pixel]) continue;
      let red = 0;
      let green = 0;
      let blue = 0;
      let samples = 0;
      for (let radius = 1; radius <= 8 && !samples; radius += 1) {
        for (let offsetY = -radius; offsetY <= radius; offsetY += 1) {
          for (let offsetX = -radius; offsetX <= radius; offsetX += 1) {
            if (Math.max(Math.abs(offsetX), Math.abs(offsetY)) !== radius) continue;
            const neighborX = x + offsetX;
            const neighborY = y + offsetY;
            if (neighborX < 0 || neighborX >= width || neighborY < 0 || neighborY >= height) continue;
            const neighbor = neighborY * width + neighborX;
            if (!originalMask[neighbor] || !cleanedMask[neighbor]) continue;
            const offset = neighbor * 4;
            red += data[offset];
            green += data[offset + 1];
            blue += data[offset + 2];
            samples += 1;
          }
        }
      }
      if (!samples) continue;
      const offset = pixel * 4;
      data[offset] = Math.round(red / samples);
      data[offset + 1] = Math.round(green / samples);
      data[offset + 2] = Math.round(blue / samples);
      data[offset + 3] = 255;
    }
  }
}

/**
 * Fits a source image into a square canvas and classifies colors against a
 * palette sampled around the actual source-photo rectangle. `flipX` creates a mirrored view for a
 * missing opposite-side silhouette without changing the source image.
 */
export function createSilhouetteMask(source, options = {}) {
  const size = clamp(Math.floor(options.size ?? 256), 96, 384);
  const threshold = clamp(Number(options.threshold ?? 40), 8, 120);
  const { width: sourceWidth, height: sourceHeight } = getSourceDimensions(source);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not create an image-processing canvas.');

  context.clearRect(0, 0, size, size);
  const padding = Math.max(3, Math.round(size * 0.035));
  const scale = Math.min((size - padding * 2) / sourceWidth, (size - padding * 2) / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  const drawX = (size - drawWidth) / 2;
  const drawY = (size - drawHeight) / 2;
  if (options.flipX && typeof context.save === 'function') {
    context.save();
    context.translate(size, 0);
    context.scale(-1, 1);
    context.drawImage(source, drawX, drawY, drawWidth, drawHeight);
    context.restore();
  } else {
    context.drawImage(source, drawX, drawY, drawWidth, drawHeight);
  }

  const imageData = context.getImageData(0, 0, size, size);
  const sourceRect = normalizePhotoRect({
    left: drawX, top: drawY, right: drawX + drawWidth, bottom: drawY + drawHeight
  }, size, size);
  const backgroundPalette = sampleBackgroundPalette(imageData, size, size, 32, sourceRect);
  const background = createBorderBackgroundMask(imageData, size, size, backgroundPalette, threshold, sourceRect);
  const mask = new Uint8Array(size * size);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (imageData.data[pixel * 4 + 3] >= 24 && !background[pixel]) mask[pixel] = 1;
  }

  const cleanup = cleanSilhouetteMask(mask, size, size, options);
  colorFilledHoles(imageData, mask, cleanup.mask, size, size);
  if (cleanup.foregroundCount < 24) {
    throw new Error('Background removal found too little foreground. Lower Background tolerance or use a more contrasting background.');
  }

  const bounds = getMaskBounds(cleanup.mask, size, size);
  if (!bounds || bounds.width < 4 || bounds.height < 4) {
    throw new Error('Background removal could not isolate a clear subject. Use a more contrasting background or adjust tolerance.');
  }
  const photoArea = sourceRect.width * sourceRect.height;
  const foregroundRatio = photoArea ? cleanup.foregroundCount / photoArea : 1;
  if (!Number.isFinite(foregroundRatio) || foregroundRatio > 0.78) {
    throw new Error(`Background removal failed: ${(foregroundRatio * 100).toFixed(0)}% of the photo is still marked as foreground. Try adjusting Background tolerance or using a more contrasting backdrop; optional mask refinement is available for this exceptional case.`);
  }
  return {
    width: size,
    height: size,
    mask: cleanup.mask,
    pixels: imageData.data,
    bounds,
    foregroundCount: cleanup.foregroundCount,
    foregroundRatio,
    sourceRect,
    threshold,
    backgroundPalette,
    cleanup: {
      componentCount: cleanup.componentCount,
      retainedComponentCount: cleanup.retainedComponentCount,
      removedComponentCount: cleanup.removedComponentCount,
      removedPixelCount: cleanup.removedPixelCount,
      filledHoleCount: cleanup.filledHoleCount,
      filledHolePixels: cleanup.filledHolePixels
    }
  };
}

/** Mirror a prepared mask and its pixel buffer without re-running segmentation. */
export function mirrorSilhouetteView(view) {
  if (!view || !(view.mask instanceof Uint8Array) || !view.pixels
    || !Number.isInteger(view.width) || !Number.isInteger(view.height)) {
    throw new TypeError('A prepared silhouette view is required for mirroring.');
  }
  const mask = new Uint8Array(view.mask.length);
  const pixels = new Uint8ClampedArray(view.pixels.length);
  for (let y = 0; y < view.height; y += 1) {
    for (let x = 0; x < view.width; x += 1) {
      const sourcePixel = y * view.width + (view.width - 1 - x);
      const targetPixel = y * view.width + x;
      mask[targetPixel] = view.mask[sourcePixel];
      const sourceOffset = sourcePixel * 4;
      const targetOffset = targetPixel * 4;
      pixels[targetOffset] = view.pixels[sourceOffset];
      pixels[targetOffset + 1] = view.pixels[sourceOffset + 1];
      pixels[targetOffset + 2] = view.pixels[sourceOffset + 2];
      pixels[targetOffset + 3] = view.pixels[sourceOffset + 3];
    }
  }
  const foregroundCount = mask.reduce((sum, value) => sum + value, 0);
  return {
    ...view,
    mask,
    pixels,
    foregroundCount,
    bounds: getMaskBounds(mask, view.width, view.height),
    backgroundPalette: view.backgroundPalette ? view.backgroundPalette.map((color) => [...color]) : []
  };
}

export function prepareViewSilhouettes(images, options = {}) {
  if (!Array.isArray(images) || images.length < 2 || images.length > 8) {
    throw new Error('Choose between 2 and 8 photos of the same object.');
  }
  return images.map((image, index) => ({ index, ...createSilhouetteMask(image, options) }));
}
