import assert from 'node:assert/strict';
import {
  balanceFeaturesByPartRegions,
  buildCrossViewPartTracks,
  buildPartRegionMap,
  getPartRegionAt
} from '../src/core/part-regions.js';

function makeTwoColorView() {
  const width = 96;
  const height = 64;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const offset = index * 4;
      mask[index] = 1;
      if (x < 47) {
        pixels[offset] = 220; pixels[offset + 1] = 55; pixels[offset + 2] = 55;
      } else if (x > 48) {
        pixels[offset] = 45; pixels[offset + 1] = 75; pixels[offset + 2] = 220;
      } else {
        pixels[offset] = 18; pixels[offset + 1] = 18; pixels[offset + 2] = 18;
      }
      pixels[offset + 3] = 255;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const index = y * width;
    mask[index] = 0;
    pixels[index * 4 + 3] = 0;
  }
  return { width, height, mask, pixels };
}

function node(viewIndex, regionId, featureIndex) {
  return {
    id: `${viewIndex}:${featureIndex}`,
    view: { index: viewIndex },
    regionId,
    feature: { x: 10 + featureIndex, y: 20 }
  };
}

export function runPartRegionTests() {
  const view = makeTwoColorView();
  const regionMap = buildPartRegionMap(view, { maxSide: 160, scaleThreshold: 12, minimumRegionSize: 6 });
  assert.equal(regionMap.labels.length, regionMap.processedWidth * regionMap.processedHeight, 'region labels should stay at bounded resolution instead of expanding to full photo size');
  const leftRegion = getPartRegionAt(regionMap, 22, 30);
  const dividerRegion = getPartRegionAt(regionMap, 48, 30);
  const rightRegion = getPartRegionAt(regionMap, 76, 30);
  assert.ok(regionMap.regionCount >= 3, 'contrasting color areas and line-art divider should remain separate regions');
  assert.notEqual(leftRegion, rightRegion, 'opposite color regions must not share a component');
  assert.notEqual(leftRegion, dividerRegion, 'high-contrast line-art boundary must remain its own region');
  assert.equal(getPartRegionAt(regionMap, 0, 0), -1, 'transparent/background pixels must not receive a foreground region');

  const features = Array.from({ length: 28 }, (_, index) => ({
    x: 10 + (index % 30), y: 24 + Math.floor(index / 30), score: 100 - index
  }));
  features.push({ x: 72, y: 28, score: 16 }, { x: 76, y: 29, score: 15 });
  const balanced = balanceFeaturesByPartRegions(features, regionMap, 24);
  assert.equal(balanced.length, 24);
  assert.ok(balanced.some((feature) => feature.regionId === leftRegion));
  assert.ok(balanced.some((feature) => feature.regionId === rightRegion));

  const largeWidth = 512;
  const largeHeight = 768;
  const largePixels = new Uint8ClampedArray(largeWidth * largeHeight * 4);
  const largeMask = new Uint8Array(largeWidth * largeHeight);
  for (let y = 0; y < largeHeight; y += 1) {
    for (let x = 0; x < largeWidth; x += 1) {
      const pixel = y * largeWidth + x;
      const offset = pixel * 4;
      largeMask[pixel] = 1;
      largePixels[offset] = x < largeWidth / 2 ? 190 : 42;
      largePixels[offset + 1] = x < largeWidth / 2 ? 160 : 55;
      largePixels[offset + 2] = x < largeWidth / 2 ? 150 : 190;
      largePixels[offset + 3] = 255;
    }
  }
  const largeMap = buildPartRegionMap({
    width: largeWidth, height: largeHeight, pixels: largePixels, mask: largeMask
  });
  assert.ok(largeMap.processedWidth <= 192 && largeMap.processedHeight <= 192, 'large photos must be segmented at the bounded working size');
  assert.ok(largeMap.labels.length < largeWidth * largeHeight / 4, 'large-photo region labels must not expand to full source resolution');
  assert.notEqual(getPartRegionAt(largeMap, 60, 300), getPartRegionAt(largeMap, 450, 300), 'source-photo feature coordinates must map into the compact label grid correctly');

  const regionTracks = buildCrossViewPartTracks([
    { observations: new Map([[0, node(0, 1, 0)], [1, node(1, 4, 0)], [2, node(2, 8, 0)]]) },
    { observations: new Map([[0, node(0, 1, 1)], [1, node(1, 4, 1)], [2, node(2, 8, 1)]]) },
    { observations: new Map([[0, node(0, 1, 2)], [1, node(1, 4, 2)], [2, node(2, 8, 2)]]) },
    { observations: new Map([[0, node(0, 2, 3)], [1, node(1, 5, 3)], [2, node(2, 9, 3)]]) },
    { observations: new Map([[0, node(0, 2, 7)], [1, node(1, 5, 7)], [2, node(2, 9, 7)]]) },
    { observations: new Map([[0, node(0, 2, 8)], [1, node(1, 5, 8)], [2, node(2, 9, 8)]]) },
    // Two contradictory point tracks are not allowed to merge components
    // that would assign two different regions from the same camera.
    { observations: new Map([[0, node(0, 1, 4)], [1, node(1, 5, 4)], [2, node(2, 10, 4)]]) },
    { observations: new Map([[0, node(0, 1, 5)], [1, node(1, 5, 5)], [2, node(2, 10, 5)]]) },
    // A point track with only two region attributions is not sufficient.
    { observations: new Map([[0, node(0, 1, 6)], [1, node(1, 4, 6)], [2, node(2, -1, 6)]]) }
  ]);
  const firstPart = regionTracks.regionTrackByNode.get('0:1');
  const secondPart = regionTracks.regionTrackByNode.get('0:2');
  assert.ok(firstPart, 'three-view region component should receive a shared part ID');
  assert.ok(secondPart, 'second three-view region component should receive a shared part ID');
  assert.notEqual(firstPart, secondPart, 'different regions in the same view must never be merged');
  assert.equal(regionTracks.partTrackCount, 2);
  assert.equal(regionTracks.supportedPointTrackCount, 6, 'only fully mapped, conflict-free 3-view point tracks should count as supported');
  assert.equal(regionTracks.eligiblePointTrackCount, 8, 'all valid point tracks need three attributed view components before linking');
  assert.ok(regionTracks.acceptedRegionLinkCount < regionTracks.candidateRegionLinkCount, 'conflicting component links must be explicitly rejected');

  return {
    regions: regionMap.regionCount,
    largePhotoRegions: largeMap.regionCount,
    largePhotoLabelRatio: Number((largeMap.labels.length / (largeWidth * largeHeight)).toFixed(4)),
    boundaryPixels: regionMap.boundaryPixelCount,
    balancedFeatures: balanced.length,
    linkedParts: regionTracks.partTrackCount,
    linkedRegionNodes: regionTracks.trackedRegionCount,
    supportedPointTracks: regionTracks.supportedPointTrackCount
  };
}
