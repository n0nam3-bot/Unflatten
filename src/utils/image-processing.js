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

function sampleBackgroundPalette(imageData, width, height, sampleCount = 16) {
  const data = imageData.data;
  const palette = [];
  const add = (x, y) => {
    const offset = (y * width + x) * 4;
    if (data[offset + 3] < 24) return;
    const color = [data[offset], data[offset + 1], data[offset + 2]];
    if (palette.every((existing) => colorDistanceSquared(color, 0, existing) > 64)) palette.push(color);
  };

  for (let index = 0; index < sampleCount; index += 1) {
    const fraction = sampleCount <= 1 ? 0 : index / (sampleCount - 1);
    const x = Math.round(fraction * (width - 1));
    const y = Math.round(fraction * (height - 1));
    add(x, 0);
    add(x, height - 1);
    add(0, y);
    add(width - 1, y);
  }
  if (!palette.length) palette.push([0, 0, 0]);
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
 * palette sampled around its perimeter. `flipX` creates a mirrored view for a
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
  const backgroundPalette = sampleBackgroundPalette(imageData, size, size);
  const mask = new Uint8Array(size * size);
  const thresholdSquared = threshold * threshold;
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    if (imageData.data[offset + 3] < 24) continue;
    if (nearestBackgroundDistanceSquared(imageData.data, offset, backgroundPalette) > thresholdSquared) mask[pixel] = 1;
  }

  const cleanup = cleanSilhouetteMask(mask, size, size, options);
  colorFilledHoles(imageData, mask, cleanup.mask, size, size);
  if (cleanup.foregroundCount < 24) {
    throw new Error('Background removal found too little foreground. Lower Background tolerance or use a more contrasting background.');
  }

  return {
    width: size,
    height: size,
    mask: cleanup.mask,
    pixels: imageData.data,
    foregroundCount: cleanup.foregroundCount,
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

export function prepareViewSilhouettes(images, options = {}) {
  if (!Array.isArray(images) || images.length < 2 || images.length > 8) {
    throw new Error('Choose between 2 and 8 photos of the same object.');
  }
  return images.map((image, index) => ({ index, ...createSilhouetteMask(image, options) }));
}
