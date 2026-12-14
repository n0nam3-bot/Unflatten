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
  for (let y = 5; y <= 26; y += 1) {
    for (let x = 5; x <= 26; x += 1) mask[index(x, y, width)] = 1;
  }
  for (let y = 12; y <= 13; y += 1) {
    for (let x = 12; x <= 13; x += 1) mask[index(x, y, width)] = 0;
  }
  for (let y = 19; y <= 21; y += 1) {
    for (let x = 19; x <= 21; x += 1) mask[index(x, y, width)] = 0;
  }
  mask[index(1, 1, width)] = 1;
  for (let y = 28; y <= 29; y += 1) {
    for (let x = 28; x <= 29; x += 1) mask[index(x, y, width)] = 1;
  }
  const result = cleanSilhouetteMask(mask, width, height, {
    minComponentPixels: 4,
    minComponentRatio: 0,
    maxHolePixels: 4
  });
  assert.equal(result.componentCount, 3);
  assert.equal(result.retainedComponentCount, 2);
  assert.equal(result.removedComponentCount, 1);
  assert.equal(result.removedPixelCount, 1);
  assert.equal(result.filledHoleCount, 1);
  assert.equal(result.filledHolePixels, 4);
  assert.equal(result.mask[index(12, 12, width)], 1);
  assert.equal(result.mask[index(20, 20, width)], 0);
  assert.equal(result.mask[index(1, 1, width)], 0);
  assert.equal(result.mask[index(28, 28, width)], 1);
  assert.equal(result.mask[index(0, 0, width)], 0);

  const openMask = new Uint8Array(width * height);
  for (let y = 4; y <= 27; y += 1) {
    for (let x = 4; x <= 27; x += 1) openMask[index(x, y, width)] = 1;
  }
  for (let x = 4; x <= 7; x += 1) openMask[index(x, 15, width)] = 0;
  const openResult = cleanSilhouetteMask(openMask, width, height, { maxHolePixels: 20 });
  assert.equal(openResult.mask[index(6, 15, width)], 0);
  assert.equal(openResult.filledHolePixels, 0);

  const smallMask = new Uint8Array(12 * 12);
  for (let y = 2; y <= 4; y += 1) {
    for (let x = 2; x <= 4; x += 1) smallMask[index(x, y, 12)] = 1;
  }
  smallMask[index(9, 9, 12)] = 1;
  const fallbackResult = cleanSilhouetteMask(smallMask, 12, 12, {
    minComponentPixels: 40, minComponentRatio: 0, maxHolePixels: 0
  });
  assert.equal(fallbackResult.foregroundCount, 9);
  assert.throws(() => cleanSilhouetteMask(new Uint8Array(3), 2, 2), /Uint8Array/);

  const makeCanvasImageData = (size) => {
    const pixels = { data: new Uint8ClampedArray(size * size * 4) };
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const offset = index(x, y, size) * 4;
        pixels.data[offset + 3] = 255;
        // A two-tone perimeter background exercises the multi-color palette.
        const backdrop = x < size / 2 ? 0 : 28;
        pixels.data[offset] = backdrop;
        pixels.data[offset + 1] = backdrop;
        pixels.data[offset + 2] = backdrop;
      }
    }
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
    assert.equal(processed.cleanup.removedPixelCount, 1, 'small detached foreground noise should be removed');
    assert.equal(processed.cleanup.filledHolePixels, 4, 'tiny enclosed segmentation holes should be filled');
    assert.equal(processed.mask[index(5, 5, canvasSize)], 0, 'isolated noise must be excluded');
    assert.equal(processed.mask[index(90, 20, canvasSize)], 0, 'the second perimeter background color must be removed');
    assert.ok(processed.backgroundPalette.length >= 2, 'distinct perimeter colors should be preserved in the background palette');
    assert.ok(processed.pixels[index(46, 46, canvasSize) * 4] > 200, 'filled pinhole color should be interpolated from foreground pixels');

    const progressMessages = [];
    const mesh = await reconstructFromImages(
      [{ width: 100, height: 100 }, { width: 100, height: 100 }],
      {
        resolution: 24,
        backgroundThreshold: 40,
        viewAngles: [15, 205],
        mirroredViews: [{ sourceIndex: 0, direction: 'opposite side', angle: 195, flipX: true }],
        onProgress: ({ message }) => progressMessages.push(message)
      }
    );
    assert.ok(mesh.voxelCount > 12, 'two views should reach visual-hull carving and create occupied voxels');
    assert.equal(mesh.silhouetteCleanup.length, 3, 'cleanup diagnostics should include actual and mirrored views');
    assert.deepEqual(mesh.viewAngles, [15, 205]);
    assert.equal(mesh.effectiveViewCount, 3, 'a mirrored profile should add a third carving constraint');
    assert.equal(mesh.mirroredViews.length, 1);
    assert.ok(mesh.vertexCount > 0 && mesh.smoothingIterations === 2, 'the generated surface should include smoothed vertices');
    assert.ok(progressMessages.some((message) => message.includes('Removing background from photo 1 of 2')));
    assert.ok(progressMessages.some((message) => message.includes('Mirrored the supplied side photo')));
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
