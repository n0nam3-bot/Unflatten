/**
 * Client-side feature matching, relative camera geometry, and robust pose-graph
 * refinement. Foreground-only FAST-9 + oriented BRIEF, adaptive mutual Hamming
 * matches, normalized eight-point F estimation with deterministic RANSAC,
 * essential-matrix pose decomposition, and arbitrary-scale camera graph
 * optimization. Landmark bundle adjustment and dense depth fusion remain later.
 */
const FAST = [[0,-3],[1,-3],[2,-2],[3,-1],[3,0],[3,1],[2,2],[1,3],[0,3],[-1,3],[-2,2],[-3,1],[-3,0],[-3,-1],[-2,-2],[-1,-3]];
const BITS = 128;
const random32 = (seed) => () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
function briefPattern() {
  const random = random32(0x51f15e);
  const pattern = [];
  while (pattern.length < BITS) {
    const point = () => [Math.floor(random() * 15) - 7, Math.floor(random() * 15) - 7];
    const a = point(); const b = point();
    if (a[0] ** 2 + a[1] ** 2 <= 58 && b[0] ** 2 + b[1] ** 2 <= 58 && (a[0] !== b[0] || a[1] !== b[1])) pattern.push([a, b]);
  }
  return pattern;
}
const PATTERN = briefPattern();

function grayscale(view, maxSide = 256) {
  if (!view || !(view.mask instanceof Uint8Array) || !view.pixels
    || !Number.isInteger(view.width) || !Number.isInteger(view.height)
    || view.mask.length !== view.width * view.height || view.pixels.length !== view.width * view.height * 4) {
    throw new TypeError('Camera geometry requires a prepared RGBA view and matching foreground mask.');
  }
  const scale = Math.min(1, maxSide / Math.max(view.width, view.height));
  const width = Math.max(32, Math.round(view.width * scale));
  const height = Math.max(32, Math.round(view.height * scale));
  const gray = new Uint8Array(width * height);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const sx = Math.min(view.width - 1, Math.floor((x + 0.5) * view.width / width));
    const sy = Math.min(view.height - 1, Math.floor((y + 0.5) * view.height / height));
    const source = sy * view.width + sx;
    const offset = source * 4;
    const target = y * width + x;
    gray[target] = Math.round(view.pixels[offset] * 0.299 + view.pixels[offset + 1] * 0.587 + view.pixels[offset + 2] * 0.114);
    mask[target] = view.mask[source] ? 1 : 0;
  }
  return { width, height, gray, mask, scaleX: width / view.width, scaleY: height / view.height };
}

function fastScore(gray, width, x, y, threshold) {
  const center = gray[y * width + x];
  let best = 0;
  for (let start = 0; start < 16; start += 1) {
    let light = 255; let dark = 255;
    for (let step = 0; step < 9; step += 1) {
      const [dx, dy] = FAST[(start + step) & 15];
      const delta = gray[(y + dy) * width + x + dx] - center;
      light = Math.min(light, delta); dark = Math.min(dark, -delta);
    }
    best = Math.max(best, light, dark);
  }
  return best >= threshold ? best : 0;
}

function orientation(gray, width, x, y) {
  let mx = 0; let my = 0;
  for (let dy = -7; dy <= 7; dy += 1) for (let dx = -7; dx <= 7; dx += 1) {
    const intensity = gray[(y + dy) * width + x + dx];
    mx += dx * intensity; my += dy * intensity;
  }
  return Math.atan2(my, mx);
}

function describe(gray, width, x, y, angle) {
  const descriptor = new Uint32Array(4);
  const c = Math.cos(angle); const s = Math.sin(angle);
  for (let bit = 0; bit < PATTERN.length; bit += 1) {
    const [a, b] = PATTERN[bit];
    const ax = Math.round(x + a[0] * c - a[1] * s); const ay = Math.round(y + a[0] * s + a[1] * c);
    const bx = Math.round(x + b[0] * c - b[1] * s); const by = Math.round(y + b[0] * s + b[1] * c);
    if (gray[ay * width + ax] < gray[by * width + bx]) descriptor[bit >>> 5] |= 1 << (bit & 31);
  }
  return descriptor;
}

/** Detect a spatially balanced set of foreground-only FAST-9/BRIEF features. */
export function detectBriefFeatures(view, options = {}) {
  const image = grayscale(view, Math.max(96, Math.min(384, Number(options.maxSide ?? 256))));
  const { width, height, gray, mask, scaleX, scaleY } = image;
  const threshold = Math.max(6, Math.min(60, Number(options.threshold ?? 14)));
  const maxFeatures = Math.max(24, Math.min(600, Math.floor(options.maxFeatures ?? 240)));
  const candidates = [];
  for (let y = 11; y < height - 11; y += 1) for (let x = 11; x < width - 11; x += 1) {
    const pixel = y * width + x;
    if (!mask[pixel]) continue;
    let patchInside = true;
    for (const [dx, dy] of FAST) if (!mask[(y + dy) * width + x + dx]) { patchInside = false; break; }
    if (!patchInside) continue;
    const score = fastScore(gray, width, x, y, threshold);
    if (score) candidates.push({ x, y, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  const selected = [];
  const cells = new Map();
  for (const candidate of candidates) {
    const cell = `${Math.floor(candidate.x / 12)},${Math.floor(candidate.y / 12)}`;
    if ((cells.get(cell) || 0) >= 5) continue;
    if (selected.some((other) => (other.sampleX - candidate.x) ** 2 + (other.sampleY - candidate.y) ** 2 < 36)) continue;
    const angle = orientation(gray, width, candidate.x, candidate.y);
    const cosine = Math.cos(angle); const sine = Math.sin(angle);
    let descriptorInside = true;
    for (const [a, b] of PATTERN) {
      const ax = Math.round(candidate.x + a[0] * cosine - a[1] * sine);
      const ay = Math.round(candidate.y + a[0] * sine + a[1] * cosine);
      const bx = Math.round(candidate.x + b[0] * cosine - b[1] * sine);
      const by = Math.round(candidate.y + b[0] * sine + b[1] * cosine);
      if (!mask[ay * width + ax] || !mask[by * width + bx]) { descriptorInside = false; break; }
    }
    if (!descriptorInside) continue;
    cells.set(cell, (cells.get(cell) || 0) + 1);
    selected.push({
      x: (candidate.x + 0.5) / scaleX, y: (candidate.y + 0.5) / scaleY,
      sampleX: candidate.x, sampleY: candidate.y,
      score: candidate.score, angle,
      descriptor: describe(gray, width, candidate.x, candidate.y, angle)
    });
    if (selected.length >= maxFeatures) break;
  }
  return selected;
}

function hamming(a, b) {
  let count = 0;
  for (let i = 0; i < 4; i += 1) {
    let value = a[i] ^ b[i];
    value -= (value >>> 1) & 0x55555555;
    value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
    count += (((value + (value >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return count;
}

function nearest(source, target) {
  return source.map((feature) => {
    let best = -1; let d1 = Infinity; let d2 = Infinity;
    for (let i = 0; i < target.length; i += 1) {
      const distance = hamming(feature.descriptor, target[i].descriptor);
      if (distance < d1) { d2 = d1; d1 = distance; best = i; }
      else if (distance < d2) d2 = distance;
    }
    return { best, d1, d2 };
  });
}

/** Mutual-nearest BRIEF matches filtered by the nearest/second-nearest ratio. */
export function matchBriefFeatures(first, second, options = {}) {
  if (!Array.isArray(first) || !Array.isArray(second)) throw new TypeError('Feature matching requires two feature arrays.');
  if (!first.length || !second.length) return [];
  const ratio = Math.max(0.55, Math.min(0.95, Number(options.ratio ?? 0.82)));
  const maxDistance = Math.max(8, Math.min(BITS, Number(options.maxDistance ?? 78)));
  const forward = nearest(first, second); const reverse = nearest(second, first);
  const matches = [];
  for (let i = 0; i < forward.length; i += 1) {
    const m = forward[i];
    if (m.best < 0 || m.d1 > maxDistance || (m.d2 < Infinity && m.d1 >= m.d2 * ratio)) continue;
    if (reverse[m.best]?.best !== i) continue;
    matches.push({ first: first[i], second: second[m.best], distance: m.d1 });
  }
  return matches.sort((a, b) => a.distance - b.distance);
}

const identity = (n) => Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => r === c ? 1 : 0));
function eigenSymmetric(source) {
  const n = source.length; const a = source.map((row) => [...row]); const vectors = identity(n);
  for (let sweep = 0; sweep < 120; sweep += 1) {
    let p = 0; let q = 1; let largest = 0;
    for (let r = 0; r < n; r += 1) for (let c = r + 1; c < n; c += 1) {
      if (Math.abs(a[r][c]) > largest) { largest = Math.abs(a[r][c]); p = r; q = c; }
    }
    if (largest < 1e-11) break;
    const angle = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
    const cs = Math.cos(angle); const sn = Math.sin(angle);
    const pp = a[p][p]; const qq = a[q][q]; const pq = a[p][q];
    a[p][p] = cs * cs * pp - 2 * sn * cs * pq + sn * sn * qq;
    a[q][q] = sn * sn * pp + 2 * sn * cs * pq + cs * cs * qq;
    a[p][q] = 0; a[q][p] = 0;
    for (let k = 0; k < n; k += 1) if (k !== p && k !== q) {
      const kp = a[k][p]; const kq = a[k][q];
      a[k][p] = cs * kp - sn * kq; a[p][k] = a[k][p];
      a[k][q] = sn * kp + cs * kq; a[q][k] = a[k][q];
    }
    for (let k = 0; k < n; k += 1) {
      const vp = vectors[k][p]; const vq = vectors[k][q];
      vectors[k][p] = cs * vp - sn * vq; vectors[k][q] = sn * vp + cs * vq;
    }
  }
  return { values: a.map((row, i) => row[i]), vectors };
}

function normalizePoints(points) {
  const mx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const my = points.reduce((s, p) => s + p.y, 0) / points.length;
  const distance = points.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / points.length;
  if (distance < 1e-6) return null;
  const scale = Math.SQRT2 / distance;
  return { points: points.map((p) => ({ x: (p.x - mx) * scale, y: (p.y - my) * scale })), T: [[scale, 0, -scale * mx], [0, scale, -scale * my], [0, 0, 1]] };
}
const transpose3 = (m) => m[0].map((_, c) => m.map((row) => row[c]));
const multiply3 = (a, b) => a.map((row) => b[0].map((_, c) => row.reduce((s, value, k) => s + value * b[k][c], 0)));
const multiplyVector = (m, v) => m.map((row) => row.reduce((s, value, i) => s + value * v[i], 0));
const dot3 = (a, b) => a.reduce((s, value, i) => s + value * b[i], 0);
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize3 = (v) => { const l = Math.hypot(...v); return l > 1e-12 ? v.map((x) => x / l) : [0, 0, 0]; };
function det3(m) { return m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]); }

function fitFundamental(matches) {
  if (matches.length < 8) return null;
  const n1 = normalizePoints(matches.map((m) => m.first)); const n2 = normalizePoints(matches.map((m) => m.second));
  if (!n1 || !n2) return null;
  const ata = Array.from({ length: 9 }, () => new Float64Array(9));
  for (let i = 0; i < matches.length; i += 1) {
    const { x, y } = n1.points[i]; const { x: u, y: v } = n2.points[i];
    const row = [u * x, u * y, u, v * x, v * y, v, x, y, 1];
    for (let r = 0; r < 9; r += 1) for (let c = r; c < 9; c += 1) ata[r][c] += row[r] * row[c];
  }
  const symmetric = ata.map((row, r) => Float64Array.from(row, (value, c) => c < r ? ata[c][r] : value));
  const eigen = eigenSymmetric(symmetric); let smallest = 0;
  for (let i = 1; i < 9; i += 1) if (eigen.values[i] < eigen.values[smallest]) smallest = i;
  const vector = eigen.vectors.map((row) => row[smallest]);
  const fn = [vector.slice(0, 3), vector.slice(3, 6), vector.slice(6, 9)];
  let f = multiply3(multiply3(transpose3(n2.T), fn), n1.T);
  // Enforce the defining rank-two constraint before scoring epipolar error.
  const gram = multiply3(transpose3(f), f);
  const singular = eigenSymmetric(gram);
  let smallestSingular = 0;
  for (let i = 1; i < 3; i += 1) if (singular.values[i] < singular.values[smallestSingular]) smallestSingular = i;
  const sigma = Math.sqrt(Math.max(0, singular.values[smallestSingular]));
  if (sigma > 1e-12) {
    const v = normalize3(singular.vectors.map((row) => row[smallestSingular]));
    const u = normalize3(multiplyVector(f, v));
    f = f.map((row, r) => row.map((value, c) => value - sigma * u[r] * v[c]));
  }
  const norm = Math.sqrt(f.flat().reduce((s, value) => s + value * value, 0));
  return norm > 1e-12 && Number.isFinite(norm) ? f.map((row) => row.map((x) => x / norm)) : null;
}

function sampsonSquared(f, a, b) {
  const x1 = [a.x, a.y, 1]; const x2 = [b.x, b.y, 1];
  const fx = multiplyVector(f, x1); const ftx = multiplyVector(transpose3(f), x2);
  const residual = dot3(x2, fx); const denominator = fx[0] ** 2 + fx[1] ** 2 + ftx[0] ** 2 + ftx[1] ** 2;
  return denominator > 1e-12 ? residual ** 2 / denominator : Infinity;
}

/** Normalized eight-point fundamental matrix with deterministic RANSAC. */
export function estimateFundamentalMatrixRansac(matches, options = {}) {
  if (!Array.isArray(matches) || matches.length < 8) return null;
  const iterations = Math.max(20, Math.min(400, Math.floor(options.iterations ?? 90)));
  const threshold = Math.max(0.5, Math.min(12, Number(options.threshold ?? 2.8)));
  const random = random32(((matches.length * 2654435761) ^ 0x1f123bb5) >>> 0);
  let best = []; let bestError = Infinity;
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sample = []; const used = new Set();
    while (sample.length < 8 && used.size < matches.length) { const i = Math.floor(random() * matches.length); if (!used.has(i)) { used.add(i); sample.push(matches[i]); } }
    if (sample.length !== 8) break;
    const f = fitFundamental(sample); if (!f) continue;
    const inliers = []; let error = 0;
    for (const match of matches) { const e = sampsonSquared(f, match.first, match.second); if (e <= threshold ** 2) { inliers.push(match); error += e; } }
    if (inliers.length > best.length || (inliers.length === best.length && error < bestError)) { best = inliers; bestError = error; }
  }
  if (best.length < 8) return null;
  const matrix = fitFundamental(best); if (!matrix) return null;
  const errors = best.map((m) => Math.sqrt(sampsonSquared(matrix, m.first, m.second))).sort((a, b) => a - b);
  return { matrix, inliers: best, inlierCount: best.length, inlierRatio: best.length / matches.length, medianError: errors[Math.floor(errors.length / 2)], threshold };
}

function solve3(a, b) {
  const rows = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < 3; col += 1) {
    let pivot = col; for (let r = col + 1; r < 3; r += 1) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    if (Math.abs(rows[pivot][col]) < 1e-10) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const d = rows[col][col]; for (let c = col; c < 4; c += 1) rows[col][c] /= d;
    for (let r = 0; r < 3; r += 1) if (r !== col) { const k = rows[r][col]; for (let c = col; c < 4; c += 1) rows[r][c] -= k * rows[col][c]; }
  }
  return rows.map((row) => row[3]);
}

function triangulate(match, rotation, translation, k) {
  const x = (match.first.x - k.cx) / k.f; const y = (match.first.y - k.cy) / k.f;
  const u = (match.second.x - k.cx) / k.f; const v = (match.second.y - k.cy) / k.f;
  const rows = [[1, 0, -x], [0, 1, -y], rotation[0].map((q, i) => q - u * rotation[2][i]), rotation[1].map((q, i) => q - v * rotation[2][i])];
  const rhs = [0, 0, u * translation[2] - translation[0], v * translation[2] - translation[1]];
  const normal = Array.from({ length: 3 }, () => [0, 0, 0]); const target = [0, 0, 0];
  for (let r = 0; r < 4; r += 1) for (let i = 0; i < 3; i += 1) { target[i] += rows[r][i] * rhs[r]; for (let j = 0; j < 3; j += 1) normal[i][j] += rows[r][i] * rows[r][j]; }
  const point = solve3(normal, target); if (!point) return null;
  return { firstDepth: point[2], secondDepth: dot3(rotation[2], point) + translation[2] };
}

function essentialCandidates(essential) {
  const ev = eigenSymmetric(multiply3(transpose3(essential), essential));
  const order = ev.values.map((value, index) => ({ value, index })).sort((a, b) => b.value - a.value);
  const v0 = normalize3(ev.vectors.map((row) => row[order[0].index]));
  const rawV1 = normalize3(ev.vectors.map((row) => row[order[1].index]));
  const v1 = normalize3(rawV1.map((value, i) => value - dot3(v0, rawV1) * v0[i]));
  const v2 = normalize3(cross3(v0, v1));
  const v = [[v0[0], v1[0], v2[0]], [v0[1], v1[1], v2[1]], [v0[2], v1[2], v2[2]]];
  const u0 = normalize3(multiplyVector(essential, v0));
  const rawU1 = normalize3(multiplyVector(essential, v1));
  const u1 = normalize3(rawU1.map((value, i) => value - dot3(u0, rawU1) * u0[i]));
  const u2 = normalize3(cross3(u0, u1));
  const u = [[u0[0], u1[0], u2[0]], [u0[1], u1[1], u2[1]], [u0[2], u1[2], u2[2]]];
  const w = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const vt = transpose3(v);
  const rotations = [multiply3(multiply3(u, w), vt), multiply3(multiply3(u, transpose3(w)), vt)];
  return rotations.map((rotation) => ({ rotation: det3(rotation) < 0 ? rotation.map((row) => row.map((x) => -x)) : rotation, translation: u2 }));
}

/** Recover relative rotation and translation direction with a focal-length prior. */
export function estimateRelativeCameraPose(fundamental, matches, options = {}) {
  if (!fundamental || !Array.isArray(matches) || matches.length < 8) return null;
  const width = Math.max(32, Number(options.width ?? 256)); const height = Math.max(32, Number(options.height ?? width));
  const f = Math.max(width, height) * Math.max(0.65, Math.min(2.2, Number(options.focalScale ?? 1.2)));
  const k = { f, cx: width * 0.5, cy: height * 0.5 };
  const camera = [[f, 0, k.cx], [0, f, k.cy], [0, 0, 1]];
  const essential = multiply3(multiply3(transpose3(camera), fundamental), camera);
  const candidates = essentialCandidates(essential); let best = null;
  for (const candidate of candidates) for (const sign of [1, -1]) {
    const translation = candidate.translation.map((x) => x * sign); let positive = 0; let triangulated = 0;
    for (const match of matches) { const point = triangulate(match, candidate.rotation, translation, k); if (!point) continue; triangulated += 1; if (point.firstDepth > 1e-6 && point.secondDepth > 1e-6) positive += 1; }
    const ratio = triangulated ? positive / triangulated : 0;
    if (!best || positive > best.positive || (positive === best.positive && ratio > best.ratio)) best = { rotation: candidate.rotation, translation, positive, triangulated, ratio };
  }
  if (!best || best.triangulated < 8) return null;
  return {
    rotation: best.rotation,
    translationDirection: normalize3(best.translation),
    triangulatedPointCount: best.triangulated,
    positiveDepthCount: best.positive,
    cheiralityRatio: best.ratio,
    focalLengthEstimate: f,
    intrinsicAssumption: 'square pixels, centered principal point, focal length = 1.2 × longest image dimension'
  };
}



function isRotationMatrix(matrix) {
  return Array.isArray(matrix) && matrix.length === 3
    && matrix.every((row) => Array.isArray(row) && row.length === 3 && row.every(Number.isFinite));
}

function projectRotation(matrix) {
  // Project a noisy matrix average onto SO(3) with a stable Gram-Schmidt pass.
  const c0 = normalize3([matrix[0][0], matrix[1][0], matrix[2][0]]);
  const raw1 = [matrix[0][1], matrix[1][1], matrix[2][1]];
  const c1 = normalize3(raw1.map((value, index) => value - dot3(c0, raw1) * c0[index]));
  const c2 = normalize3(cross3(c0, c1));
  if (Math.hypot(...c0) < 0.9 || Math.hypot(...c1) < 0.9 || Math.hypot(...c2) < 0.9) return identity(3);
  return [[c0[0], c1[0], c2[0]], [c0[1], c1[1], c2[1]], [c0[2], c1[2], c2[2]]];
}

function rotationErrorRadians(first, second) {
  const relative = multiply3(first, transpose3(second));
  const cosine = Math.max(-1, Math.min(1, (relative[0][0] + relative[1][1] + relative[2][2] - 1) * 0.5));
  return Math.acos(cosine);
}

function solveDenseSystem(matrix, vector) {
  const n = vector.length;
  if (!n) return [];
  const rows = matrix.map((row, index) => [...row, vector[index]]);
  for (let column = 0; column < n; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < n; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-10) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let c = column; c <= n; c += 1) rows[column][c] /= divisor;
    for (let row = 0; row < n; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let c = column; c <= n; c += 1) rows[row][c] -= factor * rows[column][c];
    }
  }
  return rows.map((row) => row[n]);
}

function cameraEdgeWeight(pair) {
  const inlierQuality = Math.max(0.05, Math.min(1, Number(pair.inlierRatio) || 0));
  const inlierSupport = Math.max(0.1, Math.min(1, (Number(pair.inlierCount) || 0) / 36));
  const cheirality = Math.max(0.05, Math.min(1, Number(pair.relativePose?.cheiralityRatio) || 0));
  const epipolarQuality = 1 / (1 + Math.max(0, Number(pair.medianEpipolarError) || 0));
  return inlierQuality * inlierSupport * cheirality * epipolarQuality;
}

/**
 * Reconcile reliable relative poses into a globally consistent camera graph.
 * Translation has no metric scale, so each edge contributes a unit baseline;
 * the resulting camera positions are explicitly arbitrary-scale diagnostics.
 */
export function optimizeCameraPoseGraph(pairResults, viewCount, options = {}) {
  if (!Array.isArray(pairResults) || !Number.isInteger(viewCount) || viewCount < 2 || viewCount > 8) {
    throw new TypeError('Pose-graph refinement requires pair results and between 2 and 8 views.');
  }
  const edges = pairResults.filter((pair) => pair?.reliable
    && Number.isInteger(pair.fromIndex) && Number.isInteger(pair.toIndex)
    && pair.fromIndex >= 0 && pair.toIndex >= 0 && pair.fromIndex < viewCount && pair.toIndex < viewCount
    && pair.fromIndex !== pair.toIndex
    && isRotationMatrix(pair.relativePose?.rotation)
    && Array.isArray(pair.relativePose?.translationDirection)
    && pair.relativePose.translationDirection.length === 3
    && pair.relativePose.translationDirection.every(Number.isFinite)
    && Math.hypot(...pair.relativePose.translationDirection) > 1e-8)
    .map((pair) => ({
      from: pair.fromIndex,
      to: pair.toIndex,
      rotation: pair.relativePose.rotation,
      translation: normalize3(pair.relativePose.translationDirection),
      weight: cameraEdgeWeight(pair),
      pair
    }));

  const adjacency = Array.from({ length: viewCount }, () => []);
  for (const edge of edges) {
    adjacency[edge.from].push({ edge, neighbor: edge.to, forward: true });
    adjacency[edge.to].push({ edge, neighbor: edge.from, forward: false });
  }

  const rotations = Array.from({ length: viewCount }, () => null);
  const componentIds = Array(viewCount).fill(-1);
  const componentAnchors = [];
  let componentCount = 0;
  for (let start = 0; start < viewCount; start += 1) {
    if (componentIds[start] !== -1) continue;
    const component = componentCount++;
    componentAnchors.push(start);
    componentIds[start] = component;
    rotations[start] = identity(3);
    const queue = [start];
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head];
      for (const link of adjacency[current]) {
        if (componentIds[link.neighbor] !== -1) continue;
        const relative = link.forward ? link.edge.rotation : transpose3(link.edge.rotation);
        rotations[link.neighbor] = multiply3(relative, rotations[current]);
        componentIds[link.neighbor] = component;
        queue.push(link.neighbor);
      }
    }
  }

  const anchors = new Set(componentAnchors);
  const iterations = Math.max(1, Math.min(40, Math.floor(options.iterations ?? 16)));
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const next = rotations.map((rotation) => rotation);
    for (let view = 0; view < viewCount; view += 1) {
      if (anchors.has(view) || !adjacency[view].length) continue;
      const candidates = [];
      for (const link of adjacency[view]) {
        const neighborRotation = rotations[link.neighbor];
        if (!neighborRotation) continue;
        const relative = link.forward ? transpose3(link.edge.rotation) : link.edge.rotation;
        const candidate = multiply3(relative, neighborRotation);
        const residual = rotationErrorRadians(candidate, rotations[view]);
        const robust = residual <= 0.22 ? 1 : 0.22 / Math.max(residual, 1e-9);
        candidates.push({ matrix: candidate, weight: link.edge.weight * robust });
      }
      if (!candidates.length) continue;
      const average = Array.from({ length: 3 }, () => [0, 0, 0]);
      let totalWeight = 0;
      for (const candidate of candidates) {
        totalWeight += candidate.weight;
        for (let row = 0; row < 3; row += 1) for (let column = 0; column < 3; column += 1) {
          average[row][column] += candidate.matrix[row][column] * candidate.weight;
        }
      }
      if (totalWeight > 1e-8) next[view] = projectRotation(average);
    }
    for (let view = 0; view < viewCount; view += 1) rotations[view] = next[view];
  }

  // Convert each relative translation to a world-space camera-centre direction.
  for (const edge of edges) {
    const centerInFrom = multiplyVector(transpose3(edge.rotation), edge.translation).map((value) => -value);
    edge.worldDirection = normalize3(multiplyVector(transpose3(rotations[edge.from]), centerInFrom));
  }

  const positions = Array.from({ length: viewCount }, () => [0, 0, 0]);
  const irlsIterations = Math.max(1, Math.min(12, Math.floor(options.translationIterations ?? 5)));
  for (let component = 0; component < componentCount; component += 1) {
    const members = componentIds.map((id, index) => id === component ? index : -1).filter((index) => index >= 0);
    if (members.length < 2) continue;
    const anchor = componentAnchors[component];
    const variableViews = members.filter((index) => index !== anchor);
    const variableIndex = new Map(variableViews.map((view, index) => [view, index]));
    const componentEdges = edges.filter((edge) => componentIds[edge.from] === component && componentIds[edge.to] === component);
    let weights = componentEdges.map((edge) => edge.weight);
    let solution = null;
    for (let iteration = 0; iteration < irlsIterations; iteration += 1) {
      const normal = Array.from({ length: variableViews.length }, () => Array(variableViews.length).fill(0));
      const rhs = Array.from({ length: 3 }, () => Array(variableViews.length).fill(0));
      for (let edgeIndex = 0; edgeIndex < componentEdges.length; edgeIndex += 1) {
        const edge = componentEdges[edgeIndex];
        const a = variableIndex.get(edge.from);
        const b = variableIndex.get(edge.to);
        const weight = weights[edgeIndex];
        if (a !== undefined) normal[a][a] += weight;
        if (b !== undefined) normal[b][b] += weight;
        if (a !== undefined && b !== undefined) {
          normal[a][b] -= weight;
          normal[b][a] -= weight;
        }
        for (let axis = 0; axis < 3; axis += 1) {
          if (a !== undefined) rhs[axis][a] -= weight * edge.worldDirection[axis];
          if (b !== undefined) rhs[axis][b] += weight * edge.worldDirection[axis];
        }
      }
      const solvedAxes = rhs.map((values) => solveDenseSystem(normal, values));
      if (solvedAxes.some((axis) => !axis)) break;
      solution = variableViews.map((_, index) => [solvedAxes[0][index], solvedAxes[1][index], solvedAxes[2][index]]);
      for (let index = 0; index < variableViews.length; index += 1) positions[variableViews[index]] = solution[index];
      for (let edgeIndex = 0; edgeIndex < componentEdges.length; edgeIndex += 1) {
        const edge = componentEdges[edgeIndex];
        const delta = positions[edge.to].map((value, axis) => value - positions[edge.from][axis]);
        const residual = Math.hypot(...delta.map((value, axis) => value - edge.worldDirection[axis]));
        const huber = residual > 0.35 ? 0.35 / residual : 1;
        weights[edgeIndex] = edge.weight * huber;
      }
    }
  }

  const edgeDiagnostics = edges.map((edge) => {
    const expectedRotation = multiply3(rotations[edge.to], transpose3(rotations[edge.from]));
    const rotationErrorDegrees = rotationErrorRadians(expectedRotation, edge.rotation) * 180 / Math.PI;
    const delta = positions[edge.to].map((value, axis) => value - positions[edge.from][axis]);
    const translationLength = Math.hypot(...delta);
    const translationDirectionErrorDegrees = translationLength > 1e-8
      ? Math.acos(Math.max(-1, Math.min(1, dot3(normalize3(delta), edge.worldDirection)))) * 180 / Math.PI
      : null;
    return {
      fromIndex: edge.from,
      toIndex: edge.to,
      weight: edge.weight,
      rotationErrorDegrees,
      translationDirectionErrorDegrees
    };
  });
  const rotationErrors = edgeDiagnostics.map((edge) => edge.rotationErrorDegrees).filter(Number.isFinite);
  const translationErrors = edgeDiagnostics.map((edge) => edge.translationDirectionErrorDegrees).filter(Number.isFinite);
  const connectedViewCount = componentIds.filter((component, index) => adjacency[index].length > 0).length;
  return {
    viewCount,
    edgeCount: edges.length,
    connectedComponentCount: componentCount,
    connectedViewCount,
    arbitraryTranslationScale: true,
    refinedIterations: iterations,
    translationIterations: irlsIterations,
    meanRotationErrorDegrees: rotationErrors.length ? rotationErrors.reduce((sum, value) => sum + value, 0) / rotationErrors.length : null,
    maxRotationErrorDegrees: rotationErrors.length ? Math.max(...rotationErrors) : null,
    meanTranslationDirectionErrorDegrees: translationErrors.length ? translationErrors.reduce((sum, value) => sum + value, 0) / translationErrors.length : null,
    maxTranslationDirectionErrorDegrees: translationErrors.length ? Math.max(...translationErrors) : null,
    cameras: rotations.map((rotation, index) => ({
      viewIndex: index,
      component: componentIds[index],
      connected: adjacency[index].length > 0,
      rotationWorldToCamera: rotation,
      positionWorld: positions[index]
    })),
    edgeDiagnostics
  };
}

const angleGap = (a, b) => { const d = Math.abs(((a - b) % 360 + 360) % 360); return Math.min(d, 360 - d); };

/** Match every unordered turntable-view pair and reconcile reliable relative poses. */
export async function analyzeMultiViewGeometry(views, options = {}) {
  if (!Array.isArray(views) || views.length < 2 || views.length > 8) throw new RangeError('Camera geometry analysis requires between 2 and 8 real views.');
  const detected = [];
  for (let index = 0; index < views.length; index += 1) {
    detected.push(detectBriefFeatures(views[index], options));
    options.onProgress?.({ stage: 'features', overall: (index + 1) / views.length, message: `Finding image features in view ${index + 1} of ${views.length}…` });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const ordered = views.map((view, index) => ({ view, index, angle: Number(view.angleDegrees ?? 0) })).sort((a, b) => a.angle - b.angle);
  const adjacentKeys = new Set();
  for (let index = 0; index < ordered.length; index += 1) {
    const a = ordered[index];
    const b = ordered[(index + 1) % ordered.length];
    adjacentKeys.add([Math.min(a.index, b.index), Math.max(a.index, b.index)].join(':'));
  }
  // Check every unordered pair, not just neighbours. A view may have useful
  // overlap with a non-adjacent image even when its closest angular neighbour
  // has a radically different visible surface.
  const pairs = [];
  for (let first = 0; first < views.length; first += 1) {
    for (let second = first + 1; second < views.length; second += 1) {
      const a = { view: views[first], index: first, angle: Number(views[first].angleDegrees ?? 0) };
      const b = { view: views[second], index: second, angle: Number(views[second].angleDegrees ?? 0) };
      const key = `${first}:${second}`;
      pairs.push({ a, b, gap: angleGap(a.angle, b.angle), adjacent: adjacentKeys.has(key) });
    }
  }
  const pairResults = [];
  for (let i = 0; i < pairs.length; i += 1) {
    const pair = pairs[i];
    const firstFeatures = detected[pair.a.index];
    const secondFeatures = detected[pair.b.index];
    let matches = matchBriefFeatures(firstFeatures, secondFeatures, {
      ratio: options.matchRatio ?? 0.88,
      maxDistance: options.maxDescriptorDistance ?? 96
    });
    // Relax descriptor filtering only when the strict pass is too small to fit
    // a fundamental matrix. RANSAC still rejects geometrically inconsistent
    // candidates, so low-texture views get a chance without trusting raw matches.
    if (matches.length < 8) {
      const relaxed = matchBriefFeatures(firstFeatures, secondFeatures, { ratio: 0.94, maxDistance: 116 });
      if (relaxed.length > matches.length) matches = relaxed;
    }
    const fit = estimateFundamentalMatrixRansac(matches, { iterations: options.ransacIterations ?? 90, threshold: options.epipolarThreshold ?? 2.8 });
    const pose = fit ? estimateRelativeCameraPose(fit.matrix, fit.inliers, { width: pair.a.view.width, height: pair.a.view.height, focalScale: options.focalScale ?? 1.2 }) : null;
    const reliable = Boolean(fit && pose && fit.inlierCount >= 10 && fit.inlierRatio >= 0.22 && pose.cheiralityRatio >= 0.55);
    pairResults.push({
      fromIndex: pair.a.index, toIndex: pair.b.index,
      fromDirection: pair.a.view.direction ?? null, toDirection: pair.b.view.direction ?? null,
      angularGapDegrees: pair.gap,
      adjacent: pair.adjacent,
      pairType: pair.adjacent ? 'adjacent' : 'loop-closure-candidate',
      featureCountFrom: detected[pair.a.index].length, featureCountTo: detected[pair.b.index].length,
      matchCount: matches.length, inlierCount: fit?.inlierCount ?? 0, inlierRatio: fit?.inlierRatio ?? 0,
      medianEpipolarError: fit?.medianError ?? null, reliable,
      fundamentalMatrix: fit?.matrix ?? null, relativePose: pose,
      status: reliable ? 'reliable' : matches.length < 8 ? 'insufficient-matches' : 'low-confidence'
    });
    options.onProgress?.({ stage: 'geometry', overall: (i + 1) / pairs.length, message: `Checking camera geometry for view pair ${i + 1} of ${pairs.length}…` });
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  const reliablePairCount = pairResults.filter((pair) => pair.reliable).length;
  const reliableAdjacentPairCount = pairResults.filter((pair) => pair.reliable && pair.adjacent).length;
  const poseGraph = optimizeCameraPoseGraph(pairResults, views.length, options.poseGraphOptions);
  return {
    viewCount: views.length,
    detectedFeatures: detected,
    detectedFeatureCounts: detected.map((features) => features.length),
    pairResults,
    pairCount: pairResults.length,
    adjacentPairCount: pairResults.filter((pair) => pair.adjacent).length,
    reliablePairCount,
    reliableAdjacentPairCount,
    totalMatches: pairResults.reduce((sum, pair) => sum + pair.matchCount, 0),
    poseGraph,
    readyForDepthFusion: reliablePairCount >= Math.min(2, pairResults.length)
      && poseGraph.connectedComponentCount === 1 && poseGraph.connectedViewCount >= Math.min(3, views.length),
    status: reliablePairCount ? 'partial-camera-geometry' : 'weak-feature-overlap',
    limitations: [
      'Relative camera poses use an initialized focal-length prior; the pose graph reconciles pairwise rotations and arbitrary-scale translation directions but is not landmark bundle adjustment.',
      'Sparse matches do not yet change the visual-hull surface or create dense depth maps.',
      'Repeated patterns, large viewpoint changes, flat regions, and stylized artwork can produce ambiguous correspondences.'
    ]
  };
}
