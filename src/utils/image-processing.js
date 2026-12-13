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
  let foregroundCount = 0;

  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    if (imageData.data[offset + 3] < 24) continue;
    const dr = imageData.data[offset] - background[0];
    const dg = imageData.data[offset + 1] - background[1];
    const db = imageData.data[offset + 2] - background[2];
    if (dr * dr + dg * dg + db * db > thresholdSquared) {
      mask[pixel] = 1;
      foregroundCount += 1;
    }
  }

  // Drop isolated sensor/compression specks without eroding narrow features.
  const cleaned = mask.slice();
  for (let y = 1; y < size - 1; y += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      const index = y * size + x;
      if (!mask[index]) continue;
      let neighbors = 0;
      for (let oy = -1; oy <= 1; oy += 1) {
        for (let ox = -1; ox <= 1; ox += 1) {
          if (ox || oy) neighbors += mask[index + oy * size + ox];
        }
      }
      if (neighbors === 0) cleaned[index] = 0;
    }
  }
  foregroundCount = 0;
  for (let index = 0; index < cleaned.length; index += 1) foregroundCount += cleaned[index];

  return {
    width: size,
    height: size,
    mask: cleaned,
    pixels: imageData.data,
    foregroundCount,
    threshold,
    background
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
