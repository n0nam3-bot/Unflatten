import assert from 'node:assert/strict';
import { cleanSilhouetteMask, createSilhouetteMask, getMaskBounds, mirrorSilhouetteView } from '../src/utils/image-processing.js';
import { estimateModelDimensions, reconstructFromImages } from '../src/core/reconstructor.js';

function index(x, y, width) { return y * width + x; }

export async function runSilhouetteCleanupTests() {
  const width = 32, height = 32;
  const mask = new Uint8Array(width * height);
  for (let y = 5; y <= 26; y += 1) for (let x = 5; x <= 26; x += 1) mask[index(x, y, width)] = 1;
  for (let y = 12; y <= 13; y += 1) for (let x = 12; x <= 13; x += 1) mask[index(x, y, width)] = 0;
  for (let y = 19; y <= 21; y += 1) for (let x = 19; x <= 21; x += 1) mask[index(x, y, width)] = 0;
  mask[index(1, 1, width)] = 1;
  for (let y = 28; y <= 29; y += 1) for (let x = 28; x <= 29; x += 1) mask[index(x, y, width)] = 1;
  const result = cleanSilhouetteMask(mask, width, height, { minComponentPixels: 4, minComponentRatio: 0, maxHolePixels: 4 });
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
  for (let y = 4; y <= 27; y += 1) for (let x = 4; x <= 27; x += 1) openMask[index(x, y, width)] = 1;
  for (let x = 4; x <= 7; x += 1) openMask[index(x, 15, width)] = 0;
  const openResult = cleanSilhouetteMask(openMask, width, height, { maxHolePixels: 20 });
  assert.equal(openResult.mask[index(6, 15, width)], 0);
  assert.equal(openResult.filledHolePixels, 0);

  const smallMask = new Uint8Array(12 * 12);
  for (let y = 2; y <= 4; y += 1) for (let x = 2; x <= 4; x += 1) smallMask[index(x, y, 12)] = 1;
  smallMask[index(9, 9, 12)] = 1;
  const fallbackResult = cleanSilhouetteMask(smallMask, 12, 12, { minComponentPixels: 40, minComponentRatio: 0, maxHolePixels: 0 });
  assert.equal(fallbackResult.foregroundCount, 9);
  assert.throws(() => cleanSilhouetteMask(new Uint8Array(3), 2, 2), /Uint8Array/);

  const boundsMask = new Uint8Array(100);
  for (let y = 1; y <= 8; y += 1) for (let x = 3; x <= 6; x += 1) boundsMask[index(x, y, 10)] = 1;
  assert.deepEqual(getMaskBounds(boundsMask, 10, 10), {
    minX: 3, minY: 1, maxX: 6, maxY: 8, width: 4, height: 8,
    centerX: 4.5, centerY: 4.5, halfWidth: 1.5, halfHeight: 3.5
  });
  const fittedDimensions = estimateModelDimensions([
    { angleDegrees: 0, bounds: { width: 40, height: 80 } },
    { angleDegrees: 180, bounds: { width: 42, height: 84 } },
    { angleDegrees: 90, bounds: { width: 22, height: 80 } },
    { angleDegrees: 270, bounds: { width: 24, height: 80 } }
  ]);
  assert.ok(fittedDimensions.height > fittedDimensions.width);
  assert.ok(fittedDimensions.width > fittedDimensions.depth);
  const mirroredFixture = mirrorSilhouetteView({
    width: 2, height: 1, mask: new Uint8Array([1, 0]),
    pixels: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255])
  });
  assert.deepEqual([...mirroredFixture.mask], [0, 1]);
  assert.deepEqual([...mirroredFixture.pixels], [0, 0, 255, 255, 255, 0, 0, 255]);

  const makeCanvasImageData = (size, profile = 'square', sourceRect = null) => {
    const pixels = { data: new Uint8ClampedArray(size * size * 4) };
    if (profile.startsWith('portrait')) {
      const rect = sourceRect || { left: 0, top: 0, right: size - 1, bottom: size - 1 };
      const left = Math.round(rect.left), top = Math.round(rect.top);
      const right = Math.round(rect.right), bottom = Math.round(rect.bottom);
      const rectWidth = right - left + 1, rectHeight = bottom - top + 1;
      const paint = (x, y, color) => {
        if (x < left || x > right || y < top || y > bottom) return;
        const offset = index(x, y, size) * 4;
        pixels.data[offset] = color[0]; pixels.data[offset + 1] = color[1];
        pixels.data[offset + 2] = color[2]; pixels.data[offset + 3] = 255;
      };
      for (let y = top; y <= bottom; y += 1) for (let x = left; x <= right; x += 1) paint(x, y, [244, 242, 235]);
      const side = profile.includes('side');
      const cx = left + rectWidth * 0.5;
      const figureWidth = rectWidth * (side ? 0.22 : 0.46);
      const headRadiusX = rectWidth * (side ? 0.045 : 0.075);
      const headRadiusY = rectHeight * 0.075;
      for (let y = top; y <= bottom; y += 1) {
        for (let x = left; x <= right; x += 1) {
          const nx = (x - cx) / (figureWidth * 0.5);
          const ny = (y - top) / rectHeight;
          const head = ((x - cx) / headRadiusX) ** 2 + ((y - (top + rectHeight * 0.13)) / headRadiusY) ** 2 <= 1;
          const neck = Math.abs(nx) < 0.10 && ny >= 0.19 && ny < 0.26;
          const torso = Math.abs(nx) < (side ? 0.30 : 0.54) && ny >= 0.23 && ny < 0.51;
          const arms = !side && Math.abs(nx) < 1 && ny >= 0.28 && ny < 0.52;
          const skirt = Math.abs(nx) < (side ? 0.47 : 0.83) && ny >= 0.49 && ny < 0.68;
          const leftLeg = nx > -0.62 && nx < -0.04 && ny >= 0.65 && ny < 0.97;
          const rightLeg = nx > 0.04 && nx < 0.62 && ny >= 0.65 && ny < 0.97;
          if (head || neck || torso || arms || skirt || leftLeg || rightLeg) paint(x, y, [45, 70, 110]);
        }
      }
      const highlightX = Math.round(cx), highlightY = Math.round(top + rectHeight * 0.13);
      for (let oy = -1; oy <= 1; oy += 1) for (let ox = -1; ox <= 1; ox += 1) paint(highlightX + ox, highlightY + oy, [244, 242, 235]);
      return pixels;
    }
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
      const offset = index(x, y, size) * 4;
      pixels.data[offset + 3] = 255;
      const backdrop = profile === 'radial-gradient'
        ? Math.round(110 * (1 - Math.hypot(x - size * 0.5, y - size * 0.5) / (size * 0.7071)))
        : (x < size / 2 ? 0 : 28);
      pixels.data[offset] = backdrop; pixels.data[offset + 1] = backdrop; pixels.data[offset + 2] = backdrop;
    }
    const halfWidth = profile === 'side' ? 0.13 : profile === 'front' ? 0.25 : 0.22;
    const startX = Math.floor(size * (0.5 - halfWidth)), finishX = Math.ceil(size * (0.5 + halfWidth));
    const startY = Math.floor(size * (profile === 'radial-gradient' ? 0.35 : 0.1));
    const finishY = Math.ceil(size * (profile === 'radial-gradient' ? 0.65 : 0.9));
    for (let y = startY; y <= finishY; y += 1) for (let x = startX; x <= finishX; x += 1) {
      const offset = index(x, y, size) * 4;
      pixels.data[offset] = profile === 'radial-gradient' ? 245 : 255;
      pixels.data[offset + 1] = profile === 'radial-gradient' ? 35 : 255;
      pixels.data[offset + 2] = profile === 'radial-gradient' ? 35 : 255;
    }
    const holeStart = Math.floor(size * 0.48);
    for (let y = holeStart; y < holeStart + 2; y += 1) for (let x = holeStart; x < holeStart + 2; x += 1) pixels.data[index(x, y, size) * 4 + 3] = 0;
    const speckOffset = index(5, 5, size) * 4;
    pixels.data[speckOffset] = 255; pixels.data[speckOffset + 1] = 255; pixels.data[speckOffset + 2] = 255;
    return pixels;
  };

  const previousDocument = globalThis.document;
  globalThis.document = {
    createElement(tagName) {
      assert.equal(tagName, 'canvas');
      const canvas = { width: 0, height: 0, profile: 'square', sourceRect: null };
      canvas.getContext = () => ({
        clearRect() {},
        drawImage(source, x, y, drawWidth, drawHeight) {
          canvas.profile = source.profile || 'square';
          canvas.sourceRect = { left: x, top: y, right: x + drawWidth - 1, bottom: y + drawHeight - 1 };
        },
        save() {}, translate() {}, scale() {}, restore() {},
        getImageData() { return makeCanvasImageData(canvas.width, canvas.profile, canvas.sourceRect); }
      });
      return canvas;
    }
  };
  try {
    const canvasSize = 96;
    const processed = createSilhouetteMask({ width: 100, height: 100 }, { size: canvasSize, threshold: 40 });
    assert.equal(processed.cleanup.removedPixelCount, 1);
    assert.equal(processed.cleanup.filledHolePixels, 4);
    assert.equal(processed.mask[index(5, 5, canvasSize)], 0);
    assert.equal(processed.mask[index(90, 20, canvasSize)], 0);
    assert.ok(processed.backgroundPalette.length >= 2);
    assert.ok(processed.pixels[index(46, 46, canvasSize) * 4] > 200);

    const gradientProcessed = createSilhouetteMask({ width: 100, height: 100, profile: 'radial-gradient' }, { size: canvasSize, threshold: 35 });
    assert.equal(gradientProcessed.mask[index(48, 12, canvasSize)], 0);
    assert.equal(gradientProcessed.mask[index(48, 48, canvasSize)], 1);

    const portraitProcessed = createSilhouetteMask({ width: 100, height: 180, profile: 'portrait-front' }, { size: 128, threshold: 40 });
    assert.ok(portraitProcessed.backgroundPalette.length > 0);
    assert.ok(portraitProcessed.foregroundRatio < 0.78);
    assert.ok(portraitProcessed.bounds.width < portraitProcessed.sourceRect.width * 0.8);
    const portraitHighlightX = Math.round(portraitProcessed.sourceRect.left + portraitProcessed.sourceRect.width * 0.5);
    const portraitHighlightY = Math.round(portraitProcessed.sourceRect.top + portraitProcessed.sourceRect.height * 0.13);
    assert.equal(portraitProcessed.mask[index(portraitHighlightX, portraitHighlightY, 128)], 1);
    const portraitBackgroundX = Math.round(portraitProcessed.sourceRect.left + 2);
    const portraitBackgroundY = Math.round(portraitProcessed.sourceRect.top + portraitProcessed.sourceRect.height * 0.5);
    assert.equal(portraitProcessed.mask[index(portraitBackgroundX, portraitBackgroundY, 128)], 0);

    const portraitViews = [
      createSilhouetteMask({ width: 100, height: 180, profile: 'portrait-front' }, { size: 128, threshold: 40 }),
      createSilhouetteMask({ width: 100, height: 180, profile: 'portrait-side' }, { size: 128, threshold: 40 }),
      createSilhouetteMask({ width: 100, height: 180, profile: 'portrait-back' }, { size: 128, threshold: 40 }),
      createSilhouetteMask({ width: 100, height: 180, profile: 'portrait-side' }, { size: 128, threshold: 40 })
    ];
    const portraitMesh = await reconstructFromImages(
      [{ width: 100, height: 180 }, { width: 100, height: 180 }, { width: 100, height: 180 }, { width: 100, height: 180 }],
      { resolution: 24, viewAngles: [0, 90, 180, 270], preparedViews: portraitViews }
    );
    assert.ok(portraitMesh.voxelCount < portraitMesh.resolution ** 3 * 0.65);
    assert.ok(portraitMesh.dimensions.height > portraitMesh.dimensions.width);

    const progressMessages = [];
    const mesh = await reconstructFromImages(
      [{ width: 100, height: 100 }, { width: 100, height: 100 }],
      {
        resolution: 24, backgroundThreshold: 40, viewAngles: [15, 205], preparedViews: [processed, processed],
        mirroredViews: [{ sourceIndex: 0, direction: 'opposite side', angle: 195, flipX: true }],
        onProgress: ({ message }) => progressMessages.push(message)
      }
    );
    assert.ok(mesh.voxelCount > 12);
    assert.equal(mesh.silhouetteCleanup.length, 3);
    assert.deepEqual(mesh.viewAngles, [15, 205]);
    assert.equal(mesh.effectiveViewCount, 3);
    assert.equal(mesh.mirroredViews.length, 1);
    assert.ok(mesh.vertexCount > 0 && mesh.faceCount > 0);
    assert.equal(mesh.surfaceMethod, 'gaussian-isosurface-marching-tetrahedra');
    assert.equal(mesh.smoothingIterations, 0, 'the filtered scalar field replaces post-mesh Laplacian smoothing');
    assert.equal(mesh.surfaceDiagnostics.degenerateTriangleCount, 0);
    assert.equal(mesh.surfaceDiagnostics.watertight, true, 'the interpolated isosurface should close without boundary or non-manifold edges');
    assert.ok(mesh.surfaceDiagnostics.sampledColorVertexCount > 0, 'surface vertices should retain projected photo color');

    const manuallyEdited = { ...processed, mask: new Uint8Array(processed.mask) };
    for (let y = 42; y <= 54; y += 1) for (let x = 42; x <= 54; x += 1) manuallyEdited.mask[index(x, y, canvasSize)] = 0;
    const editedMaskMesh = await reconstructFromImages(
      [{ width: 100, height: 100 }, { width: 100, height: 100 }],
      {
        resolution: 24, viewAngles: [15, 205], preparedViews: [manuallyEdited, processed],
        mirroredViews: [{ sourceIndex: 0, direction: 'opposite side', angle: 195, flipX: true }]
      }
    );
    assert.ok(editedMaskMesh.voxelCount < mesh.voxelCount);
    assert.ok(progressMessages.some((message) => message.includes('Removing background from photo 1 of 2')));
    assert.ok(progressMessages.some((message) => message.includes('Mirrored the supplied side photo')));

    const directionalMesh = await reconstructFromImages([
      { width: 100, height: 100, profile: 'front' }, { width: 100, height: 100, profile: 'side' },
      { width: 100, height: 100, profile: 'front' }, { width: 100, height: 100, profile: 'side' }
    ], { resolution: 32, backgroundThreshold: 40, viewAngles: [0, 90, 180, 270] });
    assert.ok(directionalMesh.voxelCount > 12);
    assert.ok(directionalMesh.dimensions.height > directionalMesh.dimensions.width);
    assert.ok(directionalMesh.dimensions.width > directionalMesh.dimensions.depth);
    const minimum = [Infinity, Infinity, Infinity], maximum = [-Infinity, -Infinity, -Infinity];
    for (let offset = 0; offset < directionalMesh.positions.length; offset += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        minimum[axis] = Math.min(minimum[axis], directionalMesh.positions[offset + axis]);
        maximum[axis] = Math.max(maximum[axis], directionalMesh.positions[offset + axis]);
      }
    }
    assert.ok(maximum[1] - minimum[1] > maximum[0] - minimum[0]);
    assert.ok(maximum[0] - minimum[0] > maximum[2] - minimum[2]);

    // Regression: the carving kernel must consume all eight 45-degree views.
    const eightViewAngles = [0, 45, 90, 135, 180, 225, 270, 315];
    const eightViews = eightViewAngles.map((_, index) => ({
      width: processed.width, height: processed.height,
      profile: index % 2 ? 'side' : 'front'
    }));
    const eightPrepared = eightViewAngles.map((angle) => angle % 90 === 0 ? processed : processed);
    const eightViewMesh = await reconstructFromImages(eightViews, {
      resolution: 32, viewAngles: eightViewAngles, preparedViews: eightPrepared
    });
    assert.equal(eightViewMesh.viewCount, 8);
    assert.equal(eightViewMesh.effectiveViewCount, 8);
    assert.deepEqual(eightViewMesh.viewAngles, eightViewAngles);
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
