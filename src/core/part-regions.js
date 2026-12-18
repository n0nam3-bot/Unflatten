/**
 * Deterministic edge-aware image regions and cross-view region correspondences.
 *
 * These are appearance-bound image components, not semantic labels. Their
 * identities become shared only when multiple independently validated 3D
 * landmark tracks connect the same components across three or more views.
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
  const y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750);
  const z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883;
  const transform = (value) => value > 0.0088564517
    ? Math.cbrt(value)
    : 7.787037 * value + 16 / 116;
  const fx = transform(x);
  const fy = transform(y);
  const fz = transform(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function createDisjointSet(size) {
  const parent = new Int32Array(size);
  const componentSize = new Int32Array(size);
  const internalDifference = new Float32Array(size);
  for (let index = 0; index < size; index += 1) {
    parent[index] = index;
    componentSize[index] = 1;
  }
  const find = (value) => {
    let root = value;
    while (parent[root] !== root) root = parent[root];
    let current = value;
    while (parent[current] !== current) {
      const next = parent[current];
      parent[current] = root;
      current = next;
    }
    return root;
  };
  const join = (first, second, edgeWeight) => {
    let a = find(first);
    let b = find(second);
    if (a === b) return a;
    if (componentSize[a] < componentSize[b]
      || (componentSize[a] === componentSize[b] && a > b)) [a, b] = [b, a];
    parent[b] = a;
    componentSize[a] += componentSize[b];
    internalDifference[a] = Math.max(edgeWeight, internalDifference[a], internalDifference[b]);
    return a;
  };
  return { parent, componentSize, internalDifference, find, join };
}

/**
 * Segment a prepared foreground into edge-bounded components using a
 * Felzenszwalb-Huttenlocher graph criterion in CIELab. Work is capped by
 * maxSide; the compact labels are then expanded to source-photo resolution.
 */
export function buildPartRegionMap(view, options = {}) {
  if (!view || !Number.isInteger(view.width) || !Number.isInteger(view.height)
    || !(view.mask instanceof Uint8Array) || !view.pixels
    || view.mask.length !== view.width * view.height
    || view.pixels.length !== view.width * view.height * 4) {
    throw new TypeError('Part-region segmentation requires a prepared RGBA photo and foreground mask.');
  }
  const maxSide = clamp(Math.floor(options.maxSide ?? 192), 64, 320);
  const scale = Math.min(1, maxSide / Math.max(view.width, view.height));
  const width = Math.max(1, Math.round(view.width * scale));
  const height = Math.max(1, Math.round(view.height * scale));
  const count = width * height;
  const mask = new Uint8Array(count);
  const lab = new Float32Array(count * 3);
  let foregroundCount = 0;

  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.min(view.height - 1, Math.floor((y + 0.5) * view.height / height));
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.min(view.width - 1, Math.floor((x + 0.5) * view.width / width));
      const sourceIndex = sourceY * view.width + sourceX;
      const index = y * width + x;
      if (!view.mask[sourceIndex]) continue;
      const offset = sourceIndex * 4;
      if (view.pixels[offset + 3] < 16) continue;
      mask[index] = 1;
      foregroundCount += 1;
      const color = rgbToLab(view.pixels[offset], view.pixels[offset + 1], view.pixels[offset + 2]);
      lab[index * 3] = color[0];
      lab[index * 3 + 1] = color[1];
      lab[index * 3 + 2] = color[2];
    }
  }

  if (foregroundCount < 16) {
    const labels = new Int32Array(count);
    labels.fill(-1);
    return {
      labels, regions: [], width: view.width, height: view.height,
      processedWidth: width, processedHeight: height,
      foregroundCount, edgeCount: 0, regionCount: 0, boundaryPixelCount: 0
    };
  }

  const edgeCapacity = (width - 1) * height + width * (height - 1);
  const edgeA = new Int32Array(edgeCapacity);
  const edgeB = new Int32Array(edgeCapacity);
  const edgeWeight = new Float32Array(edgeCapacity);
  let edgeCount = 0;
  const addEdge = (a, b) => {
    if (!mask[a] || !mask[b]) return;
    const offsetA = a * 3;
    const offsetB = b * 3;
    const dL = (lab[offsetA] - lab[offsetB]) * 0.72;
    const da = lab[offsetA + 1] - lab[offsetB + 1];
    const db = lab[offsetA + 2] - lab[offsetB + 2];
    edgeA[edgeCount] = a;
    edgeB[edgeCount] = b;
    edgeWeight[edgeCount] = Math.hypot(dL, da, db);
    edgeCount += 1;
  };
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const index = row + x;
      if (x + 1 < width) addEdge(index, index + 1);
      if (y + 1 < height) addEdge(index, index + width);
    }
  }

  const order = Array.from({ length: edgeCount }, (_, index) => index);
  order.sort((a, b) => edgeWeight[a] - edgeWeight[b] || a - b);
  const sets = createDisjointSet(count);
  const scaleThreshold = clamp(Number(options.scaleThreshold ?? 22), 6, 48);
  for (const edgeIndex of order) {
    const a = sets.find(edgeA[edgeIndex]);
    const b = sets.find(edgeB[edgeIndex]);
    if (a === b) continue;
    const weight = edgeWeight[edgeIndex];
    const thresholdA = sets.internalDifference[a] + scaleThreshold / sets.componentSize[a];
    const thresholdB = sets.internalDifference[b] + scaleThreshold / sets.componentSize[b];
    if (weight <= Math.min(thresholdA, thresholdB)) sets.join(a, b, weight);
  }

  const minimumRegionSize = clamp(Math.floor(options.minimumRegionSize ?? 8), 3, 64);
  for (const edgeIndex of order) {
    const a = sets.find(edgeA[edgeIndex]);
    const b = sets.find(edgeB[edgeIndex]);
    if (a !== b && (sets.componentSize[a] < minimumRegionSize || sets.componentSize[b] < minimumRegionSize)) {
      sets.join(a, b, edgeWeight[edgeIndex]);
    }
  }

  const rootToRegion = new Map();
  const lowLabels = new Int32Array(count);
  lowLabels.fill(-1);
  const regions = [];
  for (let index = 0; index < count; index += 1) {
    if (!mask[index]) continue;
    const root = sets.find(index);
    let regionId = rootToRegion.get(root);
    if (regionId === undefined) {
      regionId = regions.length;
      rootToRegion.set(root, regionId);
      regions.push({
        id: regionId, area: 0, centerX: 0, centerY: 0,
        minX: width, minY: height, maxX: -1, maxY: -1,
        meanLab: [0, 0, 0]
      });
    }
    lowLabels[index] = regionId;
    const x = index % width;
    const y = Math.floor(index / width);
    const region = regions[regionId];
    region.area += 1;
    region.centerX += x;
    region.centerY += y;
    region.minX = Math.min(region.minX, x);
    region.minY = Math.min(region.minY, y);
    region.maxX = Math.max(region.maxX, x);
    region.maxY = Math.max(region.maxY, y);
    region.meanLab[0] += lab[index * 3];
    region.meanLab[1] += lab[index * 3 + 1];
    region.meanLab[2] += lab[index * 3 + 2];
  }
  for (const region of regions) {
    const inverseArea = 1 / Math.max(1, region.area);
    region.centerX *= inverseArea;
    region.centerY *= inverseArea;
    region.meanLab = region.meanLab.map((value) => value * inverseArea);
    region.width = region.maxX - region.minX + 1;
    region.height = region.maxY - region.minY + 1;
    region.normalizedArea = region.area / Math.max(1, foregroundCount);
  }

  // Keep labels at the bounded processing resolution. Feature coordinates
  // are mapped into this compact grid by getPartRegionAt; expanding one Int32
  // label per source pixel wastes several MiB on high-resolution mobile photos.
  return {
    labels: lowLabels,
    regions,
    width: view.width,
    height: view.height,
    processedWidth: width,
    processedHeight: height,
    foregroundCount,
    edgeCount,
    regionCount: regions.length,
    boundaryPixelCount: countRegionBoundaryPixels(lowLabels, mask, width, height)
  };
}

function countRegionBoundaryPixels(labels, mask, width, height) {
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!mask[index]) continue;
      const region = labels[index];
      if ((x + 1 < width && mask[index + 1] && labels[index + 1] !== region)
        || (y + 1 < height && mask[index + width] && labels[index + width] !== region)) count += 1;
    }
  }
  return count;
}

export function getPartRegionAt(regionMap, x, y) {
  if (!regionMap || !Number.isFinite(x) || !Number.isFinite(y)
    || !Number.isInteger(regionMap.width) || !Number.isInteger(regionMap.height)
    || !(regionMap.labels instanceof Int32Array)) return -1;
  if (x < 0 || x >= regionMap.width || y < 0 || y >= regionMap.height) return -1;
  const processedWidth = Math.max(1, Math.floor(regionMap.processedWidth || regionMap.width));
  const processedHeight = Math.max(1, Math.floor(regionMap.processedHeight || regionMap.height));
  if (regionMap.labels.length !== processedWidth * processedHeight) return -1;
  const px = Math.min(processedWidth - 1, Math.floor((x + 0.5) * processedWidth / regionMap.width));
  const py = Math.min(processedHeight - 1, Math.floor((y + 0.5) * processedHeight / regionMap.height));
  return regionMap.labels[py * processedWidth + px];
}

/**
 * Balance FAST/BRIEF features over segmented components. The strongest global
 * corner detector previously allowed plaid/line-heavy clothing to consume most
 * of the feature budget; round-robin region quotas retain evidence from small
 * facial, hair, and accessory regions too.
 */
export function balanceFeaturesByPartRegions(features, regionMap, maximum = 480) {
  if (!Array.isArray(features) || !features.length) return [];
  const limit = clamp(Math.floor(maximum || 480), 24, 600);
  const groups = new Map();
  for (const feature of features) {
    const regionId = Number.isInteger(feature.regionId)
      ? feature.regionId
      : getPartRegionAt(regionMap, feature.x, feature.y);
    const enriched = { ...feature, regionId };
    const key = regionId >= 0 ? regionId : -1;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(enriched);
  }
  const orderedGroups = [...groups.entries()].map(([regionId, items]) => {
    items.sort((a, b) => (b.score || 0) - (a.score || 0));
    const region = regionId >= 0 ? regionMap?.regions?.[regionId] : null;
    return {
      regionId,
      items,
      priority: (items[0]?.score || 0) * (region && region.area < 120 ? 1.15 : 1)
    };
  }).sort((a, b) => b.priority - a.priority || a.regionId - b.regionId);

  const selected = [];
  for (let round = 0; selected.length < limit; round += 1) {
    let added = false;
    for (const group of orderedGroups) {
      const feature = group.items[round];
      if (!feature) continue;
      selected.push(feature);
      added = true;
      if (selected.length >= limit) break;
    }
    if (!added) break;
  }
  return selected;
}

/**
 * Link local image components only when at least two independent, globally
 * fitted 3+ view 3D landmark tracks support the same component-to-component
 * relationship. A component track may contain at most one region per view.
 */
export function buildCrossViewPartTracks(validTracks, options = {}) {
  const minimumSupport = clamp(Math.floor(options.minimumSharedPointTracks ?? 2), 2, 20);
  const links = new Map();
  const nodeRecords = new Map();
  let eligiblePointTrackCount = 0;

  for (let trackIndex = 0; trackIndex < (Array.isArray(validTracks) ? validTracks.length : 0); trackIndex += 1) {
    const track = validTracks[trackIndex];
    const observations = [...(track.observations?.values?.() || [])]
      .filter((node) => Number.isInteger(node.regionId) && node.regionId >= 0 && Number.isInteger(node.view?.index));
    const unique = new Map();
    for (const node of observations) {
      const key = `${node.view.index}:${node.regionId}`;
      unique.set(key, { viewIndex: node.view.index, regionId: node.regionId });
      nodeRecords.set(key, { viewIndex: node.view.index, regionId: node.regionId });
    }
    const nodes = [...unique.entries()].map(([key, value]) => ({ key, ...value }));
    if (nodes.length < 3) continue;
    eligiblePointTrackCount += 1;
    for (let first = 0; first < nodes.length; first += 1) {
      for (let second = first + 1; second < nodes.length; second += 1) {
        const a = nodes[first];
        const b = nodes[second];
        if (a.viewIndex === b.viewIndex) continue;
        const ordered = a.key < b.key ? [a, b] : [b, a];
        const key = `${ordered[0].key}|${ordered[1].key}`;
        let link = links.get(key);
        if (!link) {
          link = { first: ordered[0], second: ordered[1], support: new Set() };
          links.set(key, link);
        }
        link.support.add(trackIndex);
      }
    }
  }

  const parent = new Map();
  const members = new Map();
  const ensure = (node) => {
    if (parent.has(node.key)) return;
    parent.set(node.key, node.key);
    members.set(node.key, new Map([[node.viewIndex, node.regionId]]));
  };
  const find = (key) => {
    let root = key;
    while (parent.get(root) !== root) root = parent.get(root);
    let current = key;
    while (parent.get(current) !== current) {
      const next = parent.get(current);
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const acceptedLinks = [...links.values()]
    .filter((link) => link.support.size >= minimumSupport)
    .sort((a, b) => b.support.size - a.support.size
      || a.first.key.localeCompare(b.first.key)
      || a.second.key.localeCompare(b.second.key));
  let acceptedRegionLinkCount = 0;

  for (const link of acceptedLinks) {
    ensure(link.first);
    ensure(link.second);
    const rootA = find(link.first.key);
    const rootB = find(link.second.key);
    if (rootA === rootB) {
      acceptedRegionLinkCount += 1;
      continue;
    }
    const mapA = members.get(rootA);
    const mapB = members.get(rootB);
    let conflict = false;
    for (const [viewIndex, regionId] of mapB) {
      if (mapA.has(viewIndex) && mapA.get(viewIndex) !== regionId) {
        conflict = true;
        break;
      }
    }
    if (conflict) continue;
    parent.set(rootB, rootA);
    for (const [viewIndex, regionId] of mapB) mapA.set(viewIndex, regionId);
    members.delete(rootB);
    acceptedRegionLinkCount += 1;
  }

  const clusters = new Map();
  for (const key of parent.keys()) {
    const root = find(key);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(key);
  }
  const acceptedClusters = [...clusters.values()]
    .filter((keys) => new Set(keys.map((key) => nodeRecords.get(key)?.viewIndex)).size >= 3)
    .sort((a, b) => a.slice().sort()[0].localeCompare(b.slice().sort()[0]));
  const regionTrackByNode = new Map();
  acceptedClusters.forEach((keys, index) => {
    const id = `part-${index + 1}`;
    for (const key of keys) regionTrackByNode.set(key, id);
  });

  let supportedPointTrackCount = 0;
  for (const track of (Array.isArray(validTracks) ? validTracks : [])) {
    const ids = new Set();
    for (const node of track.observations?.values?.() || []) {
      const id = regionTrackByNode.get(`${node.view?.index}:${node.regionId}`);
      if (id) ids.add(id);
    }
    const mappedObservationCount = [...(track.observations?.values?.() || [])]
      .filter((node) => regionTrackByNode.has(`${node.view?.index}:${node.regionId}`)).length;
    if (mappedObservationCount >= 3 && ids.size === 1) supportedPointTrackCount += 1;
  }

  return {
    regionTrackByNode,
    partTrackCount: acceptedClusters.length,
    trackedRegionCount: regionTrackByNode.size,
    candidateRegionLinkCount: links.size,
    acceptedRegionLinkCount,
    eligiblePointTrackCount,
    supportedPointTrackCount,
    minimumSharedPointTracks: minimumSupport
  };
}
