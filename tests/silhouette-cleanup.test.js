import assert from 'node:assert/strict';
import { cleanSilhouetteMask, createSilhouetteMask } from '../src/utils/image-processing.js';
import { reconstructFromImages } from '../src/core/reconstructor.js';

function index(x, y, width) {
  return y * width + x;
}

export async function runSilhouetteCleanupTests() {
  const width = 32;
  const height = 32;
  const mask = new Uint8Array(width * height);

  // Main foreground component.
  for (let y = 5; y <= 26; y += 1) {
    for (let x = 5; x <= 26; x += 1) mask[index(x, y, width)] = 1;
  }

  // Two enclosed holes: a 2x2 pinhole should fill, a 3x3 opening should remain.
  for (let y = 12; y <= 13; y += 1) {
    for (let x = 12; x <= 13; x += 1) mask[index(x, y, width)] = 0;
  }
  for (let y = 19; y <= 21; y += 1) {
    for (let x = 19; x <= 21; x += 1) mask[index(x, y, width)] = 0;
  }

  // One isolated pixel and one separate four-pixel component.
  mask[index(1, 1, width)] = 1;
  for (let y = 28; y <= 29; y += 1) {
    for (let x = 28; x <= 29; x += 1) mask[index(x, y, width)] = 1;
  }

  const result = cleanSilhouetteMask(mask, width, height, {
    minComponentPixels: 4,
    minComponentRatio: 0,
    maxHolePixels: 4
  });

  assert.equal(result.componentCount, 3, 'foreground components should be labeled independently');
  assert.equal(result.retainedComponentCount, 2, 'the main component and a four-pixel component should remain');
  assert.equal(result.removedComponentCount, 1, 'one isolated pixel component should be removed');
  assert.equal(result.removedPixelCount, 1, 'the isolated speck should be counted');
  assert.equal(result.filledHoleCount, 1, 'only the small enclosed hole should be filled');
  assert.equal(result.filledHolePixels, 4, 'the 2x2 hole should be filled');
  assert.equal(result.mask[index(12, 12, width)], 1, 'small enclosed hole should become foreground');
  assert.equal(result.mask[index(20, 20, width)], 0, 'larger enclosed hole should remain open');
  assert.equal(result.mask[index(1, 1, width)], 0, 'isolated speck should be removed');
  assert.equal(result.mask[index(28, 28, width)], 1, 'meaningful detached component should be preserved');
  assert.equal(result.mask[index(0, 0, width)], 0, 'exterior background should remain background');

  // A gap connected to the image edge is exterior background, not a hole.
  const openMask = new Uint8Array(width * height);
  for (let y = 4; y <= 27; y += 1) {
    for (let x = 4; x <= 27; x += 1) openMask[index(x, y, width)] = 1;
  }
  for (let x = 4; x <= 7; x += 1) openMask[index(x, 15, width)] = 0;
  const openResult = cleanSilhouetteMask(openMask, width, height, { maxHolePixels: 20 });
  assert.equal(openResult.mask[index(6, 15, width)], 0, 'an opening connected to the edge must not be filled');
  assert.equal(openResult.filledHolePixels, 0, 'an edge-connected opening is not an enclosed hole');

  // Even with a high threshold, the largest component is never discarded.
  const smallMask = new Uint8Array(12 * 12);
  for (let y = 2; y <= 4; y += 1) {
    for (let x = 2; x <= 4; x += 1) smallMask[index(x, y, 12)] = 1;
  }
  smallMask[index(9, 9, 12)] = 1;
  const fallbackResult = cleanSilhouetteMask(smallMask, 12, 12, {
    minComponentPixels: 40,
    minComponentRatio: 0,
    maxHolePixels: 0
  });
  assert.equal(fallbackResult.foregroundCount, 9, 'largest component should survive an aggressive cleanup threshold');
  assert.throws(() => cleanSilhouetteMask(new Uint8Array(3), 2, 2), /Uint8Array/, 'invalid dimensions should throw');

  // Exercise the browser image-processing wrapper with a deterministic canvas mock.
  const makeCanvasImageData = (size) => {
    const pixels = { data: new Uint8ClampedArray(size * size * 4) };
    for (let pixel = 0; pixel < size * size; pixel += 1) pixels.data[pixel * 4 + 3] = 255;
    const start = Math.floor(size * 0.3);
    const finish = Math.ceil(size * 0.7);
    for (let y = start; y <= finish; y += 1) {
      for (let x = start; x <= finish; x += 1) {
        const offset = index(x, y, size) * 4;
        pixels.data[offset] = 255;
        pixels.data[offset + 1] = 255;
        pixels.data[offset + 2] = 255;
      }
    }
    const holeStart = Math.floor(size * 0.48);
    for (let y = holeStart; y < holeStart + 2; y += 1) {
      for (let x = holeStart; x < holeStart + 2; x += 1) {
        const offset = index(x, y, size) * 4;
        pixels.data[offset] = 0;
        pixels.data[offset + 1] = 0;
        pixels.data[offset + 2] = 0;
      }
    }
    const speckOffset = index(5, 5, size) * 4;
    pixels.data[speckOffset] = 255;
    pixels.data[speckOffset + 1] = 255;
    pixels.data[speckOffset + 2] = 255;
    return pixels;
  };

  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement(tagName) {
      assert.equal(tagName, 'canvas');
      const canvas = { width: 0, height: 0 };
      canvas.getContext = () => ({
        clearRect() {},
        drawImage() {},
        getImageData() { return makeCanvasImageData(canvas.width); }
      });
      return canvas;
    }
  };
  try {
    const canvasSize = 96;
    const processed = createSilhouetteMask({ width: 100, height: 100 }, { size: canvasSize, threshold: 40 });
    assert.equal(processed.cleanup.removedPixelCount, 1, 'canvas segmentation should remove an isolated speck');
    assert.equal(processed.cleanup.filledHolePixels, 4, 'canvas segmentation should fill a tiny enclosed gap');
    assert.equal(processed.mask[index(5, 5, canvasSize)], 0, 'canvas result should exclude isolated noise');
    assert.ok(processed.pixels[index(46, 46, canvasSize) * 4] > 200,
      'filled pinhole color should be interpolated from neighboring foreground pixels');

    // The reconstructor segments views individually. This catches the previous
    // regression where it passed a one-image array to a 2–8 image batch helper.
    const progressMessages = [];
    const mesh = await reconstructFromImages(
      [{ width: 100, height: 100 }, { width: 100, height: 100 }],
      { resolution: 20, backgroundThreshold: 40, viewAngles: [15, 205], onProgress: ({ message }) => progressMessages.push(message) }
    );
    assert.ok(mesh.voxelCount > 12, 'two views should reach visual-hull carving and create occupied voxels');
    assert.equal(mesh.silhouetteCleanup.length, 2, 'cleanup diagnostics should be returned for every input view');
    assert.deepEqual(mesh.viewAngles, [15, 205], 'custom view angles should be retained in the reconstructed mesh metadata');
    assert.ok(progressMessages.some((message) => message.includes('Segmenting photo 1 of 2')),
      'reconstruction should report the first individually segmented image');
  } finally {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }

  return {
    componentCount: result.componentCount,
    removedPixelCount: result.removedPixelCount,
    filledHolePixels: result.filledHolePixels
  };
}
