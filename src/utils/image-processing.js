/**
 * Browser-only foreground extraction for turntable-style object photos.
 * The perimeter color is treated as the background reference.
 */

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function getSourceDimensions(source) {
  const width = source.naturalWidth || source.videoWidth || source.width;
  const height = source.naturalHeight || source.videoHeight || source.height;
  if (!width || !height) throw new Error('A selected photo could not be decoded.');
  return { width, height };
}

function readPerimeter(imageData, width, height) {
  const channels = [[], [], []];
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 80));
  const add = (x, y) => {
    const offset = (y * width + x) * 4;
    if (imageData.data[offset + 3] < 24) return;
    for (let channel = 0; channel < 3; channel += 1) channels[channel].push(imageData.data[offset + channel]);
  };

  for (let x = 0; x < width; x += stride) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 0; y < height; y += stride) {
    add(0, y);
    add(width - 1, y);
  }

  return channels.map(median);
}

/**
 * Removes small disconnected foreground components and fills only small
 * enclosed background holes. Eight-connectivity is used for foreground
 * components; four-connectivity is used for background holes so diagonal
 * gaps do not accidentally merge separate cavities.
 *
 * The largest foreground component is always retained. By default, other
 * components smaller than max(4 pixels, 0.015% of the mask) are discarded.
 * Enclosed holes up to max(8 pixels, 0.035% of the mask) are filled. Larger
 * holes and background regions connected to an image edge are preserved.
 *
 * This function is intentionally pure so its behavior can be tested in Node.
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

  // Label foreground components with 8-connectivity.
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
    if (label && (label === largestComponentLabel || componentSizes[label] >= minComponentPixels)) {
      cleaned[index] = 1;
    }
  }

  // Flood-fill background connected to any image edge. This marks true
  // exterior background and protects large openings connected to the border.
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

  // Fill only enclosed background components below the conservative area cap.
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
      // Use the nearest ring of original foreground colors. Searching outward
      // lets the center of a filled multi-pixel pinhole receive a real object
      // color instead of retaining the background color from the source photo.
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
 * Draws a source image onto a square canvas and segments pixels that contrast
 * with the median perimeter color. The returned color buffer is reused for
 * vertex-color estimation during voxel meshing.
 */
export function createSilhouetteMask(source, options = {}) {
  const size = clamp(Math.floor(options.size ?? 192), 96, 384);
  const requestedThreshold = clamp(Number(options.threshold ?? 40), 8, 120);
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
  context.drawImage(source, (size - drawWidth) / 2, (size - drawHeight) / 2, drawWidth, drawHeight);

  const imageData = context.getImageData(0, 0, size, size);
  const background = readPerimeter(imageData, size, size);
  const perimeterDistances = [];
  for (let index = 0; index < imageData.data.length; index += 4 * Math.max(1, Math.floor(size / 80))) {
    if (imageData.data[index + 3] < 24) continue;
    const dr = imageData.data[index] - background[0];
    const dg = imageData.data[index + 1] - background[1];
    const db = imageData.data[index + 2] - background[2];
    perimeterDistances.push(Math.sqrt(dr * dr + dg * dg + db * db));
  }
  const adaptiveThreshold = percentile(perimeterDistances, 0.9) + 10;
  const threshold = clamp(Math.max(requestedThreshold, adaptiveThreshold), requestedThreshold, 112);
  const thresholdSquared = threshold * threshold;
  const mask = new Uint8Array(size * size);

  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    if (imageData.data[offset + 3] < 24) continue;
    const dr = imageData.data[offset] - background[0];
    const dg = imageData.data[offset + 1] - background[1];
    const db = imageData.data[offset + 2] - background[2];
    if (dr * dr + dg * dg + db * db > thresholdSquared) mask[pixel] = 1;
  }

  const cleanup = cleanSilhouetteMask(mask, size, size, options);
  colorFilledHoles(imageData, mask, cleanup.mask, size, size);
  if (cleanup.foregroundCount < 24) {
    throw new Error('The foreground mask is too small after cleanup. Try a clearer photo or adjust background tolerance.');
  }

  return {
    width: size,
    height: size,
    mask: cleanup.mask,
    pixels: imageData.data,
    foregroundCount: cleanup.foregroundCount,
    threshold,
    background,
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
  return images.map((image, index) => ({
    index,
    ...createSilhouetteMask(image, options)
  }));
}
