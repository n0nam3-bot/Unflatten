/**
 * Browser-side foreground extraction.
 *
 * Automatic matte extraction is edge-connected and edge-aware: an opaque
 * pixel must be reachable from the real photo boundary, remain close to the
 * sampled edge palette, and remain locally continuous with the accepted
 * background. The local continuity gate is applied even when a pixel matches
 * the palette, which prevents pale hair and highlights from being swallowed
 * just because their RGB values resemble the backdrop.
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

function pixelColorDistanceSquared(data, leftOffset, rightOffset) {
  const dr = data[leftOffset] - data[rightOffset];
  const dg = data[leftOffset + 1] - data[rightOffset + 1];
  const db = data[leftOffset + 2] - data[rightOffset + 2];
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

function nearestBackgroundDistanceSquared(data, offset, palette) {
  let nearest = Infinity;
  for (const color of palette) {
    const distance = colorDistanceSquared(data, offset, color);
    if (distance < nearest) nearest = distance;
  }
  return nearest;
}

/**
 * Sample the actual photograph boundary densely enough to follow gentle
 * backdrop gradients. Sampling never uses transparent square-canvas margins.
 */
function sampleBackgroundPalette(imageData, width, height, sampleCount = 96, photoRect = null) {
  const data = imageData.data;
  const rect = normalizePhotoRect(photoRect, width, height);
  const palette = [];
  const add = (x, y) => {
    const offset = (y * width + x) * 4;
    if (data[offset + 3] < 24) return;
    const color = [data[offset], data[offset + 1], data[offset + 2]];
    if (palette.every((existing) => colorDistanceSquared(color, 0, existing) > 100)) {
      palette.push(color);
    }
  };

  const countX = Math.min(sampleCount, rect.width);
  const countY = Math.min(sampleCount, rect.height);
  for (let index = 0; index < Math.max(countX, countY); index += 1) {
    if (index < countX) {
      const fractionX = countX <= 1 ? 0 : index / (countX - 1);
      const x = Math.round(rect.left + fractionX * (rect.right - rect.left));
      add(x, rect.top);
      add(x, rect.bottom);
    }
    if (index < countY) {
      const fractionY = countY <= 1 ? 0 : index / (countY - 1);
      const y = Math.round(rect.top + fractionY * (rect.bottom - rect.top));
      add(rect.left, y);
      add(rect.right, y);
    }
  }
  return palette;
}

function estimateLocalContinuityLimit(data, width, rect) {
  const deltas = [];
  const sample = (a, b) => {
    const distance = Math.sqrt(pixelColorDistanceSquared(data, a * 4, b * 4));
    if (Number.isFinite(distance)) deltas.push(distance);
  };
  for (let x = rect.left; x < rect.right; x += 1) {
    sample(rect.top * width + x, rect.top * width + x + 1);
    sample(rect.bottom * width + x, rect.bottom * width + x + 1);
  }
  for (let y = rect.top; y < rect.bottom; y += 1) {
    sample(y * width + rect.left, (y + 1) * width + rect.left);
    sample(y * width + rect.right, (y + 1) * width + rect.right);
  }
  if (!deltas.length) return 12;
  deltas.sort((a, b) => a - b);
  const percentile = deltas[Math.floor((deltas.length - 1) * 0.85)];
  // Calibrate to JPEG noise and gentle gradients without allowing a large
  // foreground edge to become a path into the character.
  return clamp(percentile * 2 + 6, 10, 18);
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
 * Clean detached noise and tiny enclosed holes while keeping the largest
 * foreground component. Eight-connectivity preserves diagonal hair/limb links;
 * four-connectivity is used for enclosed-hole detection.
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
      const pixel = queue[head++];
      const x = pixel % width;
      const y = Math.floor(pixel / width);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const neighbor = ny * width + nx;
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
    if (label === largestComponentLabel || componentSizes[label] >= minComponentPixels) retainedComponentCount += 1;
    else {
      removedComponentCount += 1;
      removedPixelCount += componentSizes[label];
    }
  }
  for (let pixel = 0; pixel < totalPixels; pixel += 1) {
    const label = labels[pixel];
    if (label && (label === largestComponentLabel || componentSizes[label] >= minComponentPixels)) cleaned[pixel] = 1;
  }

  const visited = new Uint8Array(totalPixels);
  let head = 0;
  let tail = 0;
  const enqueueExterior = (pixel) => {
    if (!cleaned[pixel] && !visited[pixel]) {
      visited[pixel] = 1;
      queue[tail++] = pixel;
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
    const pixel = queue[head++];
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    if (x > 0) enqueueExterior(pixel - 1);
    if (x + 1 < width) enqueueExterior(pixel + 1);
    if (y > 0) enqueueExterior(pixel - width);
    if (y + 1 < height) enqueueExterior(pixel + width);
  }

  const maxHolePixels = Math.max(
    0,
    Math.floor(Number(options.maxHolePixels ?? Math.max(8, Math.floor(totalPixels * 0.00035))))
  );
  let filledHoleCount = 0;
  let filledHolePixels = 0;
  for (let start = 0; start < totalPixels; start += 1) {
    if (cleaned[start] || visited[start]) continue;
    head = 0;
    tail = 0;
    queue[tail++] = start;
    visited[start] = 2;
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
        if (neighbor < 0 || cleaned[neighbor] || visited[neighbor]) continue;
        visited[neighbor] = 2;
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
  for (const value of cleaned) foregroundCount += value;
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

/**
 * Remove only background reachable from a real photo edge. The edge palette
 * permits broad backdrop gradients, while the local continuity condition must
 * also pass for every flood step. A foreground color that matches the palette
 * is therefore not erased merely because its RGB values are similar.
 */
export function createBorderBackgroundMask(imageData, width, height, palette, threshold, photoRect = null) {
  const data = imageData.data;
  const total = width * height;
  const background = new Uint8Array(total);
  const queued = new Uint8Array(total);
  const queue = new Int32Array(total);
  const rect = normalizePhotoRect(photoRect, width, height);
  const paletteLimit = (Math.max(8, Number(threshold))) ** 2;
  const seedLimit = Number(threshold) ** 2;
  const continuityLimit = estimateLocalContinuityLimit(data, width, rect);
  const continuityLimitSquared = continuityLimit * continuityLimit;
  let head = 0;
  let tail = 0;

  for (let pixel = 0; pixel < total; pixel += 1) {
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    // Only pixels inside the drawn photograph can belong to the subject.
    // Treat the square-canvas padding as background even in test doubles or
    // browser canvas implementations that expose opaque padding.
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom
      || data[pixel * 4 + 3] < 24) background[pixel] = 1;
  }

  const seed = (x, y) => {
    const pixel = y * width + x;
    const offset = pixel * 4;
    if (data[offset + 3] < 24
      || (palette.length && nearestBackgroundDistanceSquared(data, offset, palette) <= seedLimit)) {
      background[pixel] = 1;
      if (!queued[pixel]) {
        queued[pixel] = 1;
        queue[tail++] = pixel;
      }
    }
  };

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
      x > rect.left ? pixel - 1 : -1,
      x < rect.right ? pixel + 1 : -1,
      y > rect.top ? pixel - width : -1,
      y < rect.bottom ? pixel + width : -1
    ];
    for (const neighbor of neighbors) {
      if (neighbor < 0 || queued[neighbor] || background[neighbor]) continue;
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
      if (paletteDistance <= paletteLimit && localDistance <= continuityLimitSquared) {
        background[neighbor] = 1;
        queued[neighbor] = 1;
        queue[tail++] = neighbor;
      }
    }
  }

  return background;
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
        for (let dy = -radius; dy <= radius; dy += 1) {
          for (let dx = -radius; dx <= radius; dx += 1) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
            const neighbor = ny * width + nx;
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

/** Fit a source image into a square and derive an automatic transparent mask. */
export function createSilhouetteMask(source, options = {}) {
  const size = clamp(Math.floor(options.size ?? 256), 96, 512);
  const threshold = clamp(Number(options.threshold ?? 26), 8, 120);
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
  const backgroundPalette = sampleBackgroundPalette(imageData, size, size, 96, sourceRect);
  const background = createBorderBackgroundMask(imageData, size, size, backgroundPalette, threshold, sourceRect);
  const rawMask = new Uint8Array(size * size);
  for (let pixel = 0; pixel < rawMask.length; pixel += 1) {
    if (imageData.data[pixel * 4 + 3] >= 24 && !background[pixel]) rawMask[pixel] = 1;
  }

  const cleanup = cleanSilhouetteMask(rawMask, size, size, options);
  colorFilledHoles(imageData, rawMask, cleanup.mask, size, size);
  if (cleanup.foregroundCount < 24) {
    throw new Error('Automatic background removal found too little foreground. Use a clearer view with visible contrast around the character.');
  }

  const bounds = getMaskBounds(cleanup.mask, size, size);
  if (!bounds || bounds.width < 4 || bounds.height < 4) {
    throw new Error('Automatic background removal could not isolate a clear subject. Use a more evenly lit backdrop.');
  }
  const photoArea = sourceRect.width * sourceRect.height;
  const foregroundRatio = photoArea ? cleanup.foregroundCount / photoArea : 1;
  if (!Number.isFinite(foregroundRatio) || foregroundRatio > 0.78) {
    throw new Error(`Automatic background removal could not confidently separate this image (${(foregroundRatio * 100).toFixed(0)}% remains foreground). Use a plain, evenly lit background or open Refine for a small correction.`);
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
