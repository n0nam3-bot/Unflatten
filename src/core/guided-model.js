// Landmark-guided character: each part is built separately from user-marked points and silhouettes.
import { estimateSilhouetteCenterX } from './turntable-coordinates.js?v=0.9.11';
import { buildTemplateTextureAtlas, sampleTemplateViewColor } from './template-fitting.js?v=0.9.11';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const FRONT_MARKS = [['chin', 'chin'], ['nose', 'tip of the nose'], ['brow', 'eyebrows, midway between them'],
  ['faceL', 'edge of the face beside the eye, LEFT side of picture'], ['faceR', 'edge of the face beside the eye, RIGHT side of picture'], ['neck', 'base of the neck'],
  ...['L', 'R'].flatMap((s) => { const w = s === 'L' ? 'LEFT side of picture' : 'RIGHT side of picture';
    return [['shoulder' + s, `shoulder, ${w}`], ['elbow' + s, `elbow, ${w}`], ['wrist' + s, `wrist, ${w}`], ['tip' + s, `fingertips, ${w}`]]; }),
  ['hem', 'bottom edge of skirt or top, or the crotch'],
  ['kneeL', 'knee, LEFT side of picture'], ['ankleL', 'ankle, LEFT side of picture'],
  ['kneeR', 'knee, RIGHT side of picture'], ['ankleR', 'ankle, RIGHT side of picture']];
export const SIDE_MARKS = [['nose', 'tip of the nose'], ['chin', 'tip of the chin'], ['neck', 'middle of the neck'], ['shoulder', 'middle of the shoulder'], ['elbow', 'middle of the elbow'],
  ['wrist', 'middle of the wrist'], ['tip', 'fingertips'], ['knee', 'middle of the knee'], ['ankle', 'middle of the ankle']];

export async function buildGuidedMesh(inputViews, marks, { targetHeight: H = 1.8, resolution = 96 } = {}) {
  const views = inputViews.filter((v) => !v.mirrored).map((v) => ({ ...v,
    templateCenterX: estimateSilhouetteCenterX(v.mask, v.width, v.height, v.bounds) }));
  const front = views.find((v) => v.angleDegrees === 0);
  const side = views.find((v) => v.angleDegrees === 90) || views.find((v) => v.angleDegrees === 270);
  if (!front || !side) throw new Error('Guided mode needs a front photo and a left or right side photo.');
  const sign = side.angleDegrees === 90 ? 1 : -1;
  const scale = (v) => v.bounds.height / H;
  const row = (v, y) => Math.round(clamp(v.bounds.minY + (0.5 - y / H) * v.bounds.height, v.bounds.minY, v.bounds.maxY));
  const F = {}, S = {};
  for (const [k, p] of Object.entries(marks.front)) F[k] = { x: (p.x - front.templateCenterX) / scale(front), y: (0.5 - (p.y - front.bounds.minY) / front.bounds.height) * H };
  for (const [k, p] of Object.entries(marks.side)) S[k] = sign * (p.x - side.templateCenterX) / scale(side);

  // Foreground run at height y that contains (or is nearest to) world coordinate `at`.
  const runsAt = (v, y, dir) => {
    const py = row(v, y), out = [];
    for (let x = 0, start = -1; x <= v.width; x++) {
      const on = x < v.width && v.mask[py * v.width + x];
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        const ends = [start, x].map((e) => dir * (e - v.templateCenterX) / scale(v));
        out.push([Math.min(...ends), Math.max(...ends)]); start = -1;
      }
    }
    return out;
  };
  const run = (v, y, at, dir = 1) => {
    const gap = ([a, b]) => Math.max(a - at, at - b, 0);
    return runsAt(v, y, dir).reduce((m, r) => (!m || gap(r) < gap(m) ? r : m), null);
  };
  // Outer extent of a solid part, so pale holes in a mask cannot shred it.
  const span = (v, y, dir = 1, lo = -9, hi = 9) => {
    const r = runsAt(v, y, dir).map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)]).filter(([a, b]) => b > a);
    return r.length ? [Math.min(...r.map((q) => q[0])), Math.max(...r.map((q) => q[1]))] : null;
  };
  const track = (pts) => (y) => {
    const p = pts.filter((q) => q && Number.isFinite(q.y)).sort((a, b) => b.y - a.y);
    let i = 0; while (i < p.length - 2 && y < p[i + 1].y) i++;
    const a = p[i], b = p[i + 1] || a, t = a.y === b.y ? 0 : clamp((a.y - y) / (a.y - b.y), 0, 1);
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
  };
  const joint = (f, s) => F[f] && { x: F[f].x, y: F[f].y, z: S[s] ?? 0 };

  const positions = [], inset = [], flats = [], info = [], indices = [], parts = [], gone = new Set();
  const loft = (name, top, bottom, rows, section, power = 2, N = 32, shape, cut) => {
    let rings = [];
    for (let i = 0; i <= rows; i++) { const y = top + (bottom - top) * i / rows, s = section(y); if (s) rings.push({ y, ...s }); }
    if (rings.length < 2) return;
    for (let pass = 0; pass < (name === 'body' ? 6 : 2); pass++) rings = rings.map((r, i) => {
      const n = [rings[i - 1] || r, r, rings[i + 1] || r], avg = (k) => (n[0][k] + 2 * n[1][k] + n[2][k]) / 4;
      return { y: r.y, cx: avg('cx'), cz: avg('cz'), rx: avg('rx'), rz: avg('rz') };
    });
    const base = positions.length / 3, curve = (c) => Math.sign(c) * Math.abs(c) ** (2 / power);
    for (const r of rings) for (let j = 0; j < N; j++) {
      const a = j / N * Math.PI * 2;
      const dx = r.rx * curve(Math.cos(a)), dz = r.rz * curve(Math.sin(a));
      let x = r.cx + dx;
      const z = shape ? shape(x, r.y, r.cz + dz) : r.cz + dz;
      // Vertices inside the face opening slide to its edge, so the hair ends in a clean line.
      if (cut && cut.test(x, r.y, z)) { gone.add(positions.length / 3); x = cut.edge(x, r.y); }
      positions.push(x, r.y, z);
      // Sample slightly inside the outline so edges do not pick up background colour.
      const k = name === 'face' ? 0.95 : name === 'body' ? 0.95 : 0.65;
      // Flattened depth makes limbs and cheeks use the clean front/back photos instead of the side photo.
      const flat = name === 'face' ? 0.5 : name === 'body' ? 1 : 0.15;
      inset.push(r.cx + (x - r.cx) * k, name.startsWith('arm') ? Math.min(r.y, top - 0.09) : r.y, r.cz + (z - r.cz) * k * flat);
      flats.push(flat);
      info.push({ name, cx: r.cx, cz: r.cz, rx: r.rx, top });
    }
    const at = (i, j) => base + i * N + (j % N);
    const tri = (...t) => {
      const moved = t.filter((i) => gone.has(i)).length;
      // Drop the cells on the opening's top and bottom edges; they would stretch across the face.
      if (moved === 3 || (moved && t.some((i) => !gone.has(i) && cut.column(positions[i * 3])))) return;
      indices.push(...t);
    };
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < N; j++) {
      tri(at(i, j), at(i, j + 1), at(i + 1, j));
      tri(at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
    }
    for (const [i, up] of [[0, true], [rings.length - 1, false]]) {
      const c = positions.length / 3; positions.push(rings[i].cx, rings[i].y, rings[i].cz);
      inset.push(rings[i].cx, rings[i].y, rings[i].cz);
      flats.push(1);
      info.push({ name, cx: rings[i].cx, cz: rings[i].cz, rx: rings[i].rx, top });
      for (let j = 0; j < N; j++) indices.push(c, at(i, up ? j + 1 : j), at(i, up ? j : j + 1));
    }
    parts.push(name);
  };
  const ellipse = (x, z) => ({ cx: (x[0] + x[1]) / 2, cz: (z[0] + z[1]) / 2, rx: Math.max(0.006, (x[1] - x[0]) / 2), rz: Math.max(0.006, (z[1] - z[0]) / 2) });

  const arms = ['L', 'R'].map((s) => {
    const pts = [joint('shoulder' + s, 'shoulder'), joint('elbow' + s, 'elbow'), joint('wrist' + s, 'wrist')];
    if (pts.some((p) => !p)) return null;
    const w = run(front, pts[2].y, pts[2].x);
    return { s, pts, at: track(pts), tipY: F['tip' + s]?.y ?? pts[2].y, r: clamp(w ? (w[1] - w[0]) / 2 : 0.03, 0.015, 0.05) };
  }).filter(Boolean);

  const topY = H / 2, hem = F.hem?.y ?? -0.1, chin = F.chin?.y ?? H * 0.33, neck = F.neck?.y ?? chin - 0.04;
  const core = (y) => {
    let lo = -9, hi = 9;
    for (const arm of arms) {
      if (y > arm.pts[0].y - 0.08 || y < arm.tipY - 0.12) continue;
      const edge = arm.at(Math.max(y, arm.pts[2].y)).x;
      const pad = arm.r * (y < arm.pts[2].y + 0.02 ? 1.8 : 1);
      if (edge < 0) lo = Math.max(lo, edge + pad); else hi = Math.min(hi, edge - pad);
    }
    let x = span(front, y, 1, lo, hi);
    if (y < neck - 0.15) {
      const joined = runsAt(front, y, 1).sort((a, b) => a[0] - b[0]).reduce((out, r) => {
        const last = out[out.length - 1];
        if (last && r[0] - last[1] < 3 / scale(front)) last[1] = r[1]; else out.push([...r]);
        return out;
      }, []);
      const mid = joined.find(([a, b]) => a <= 0 && b >= 0);
      if (mid) x = [Math.max(mid[0], lo), Math.min(mid[1], hi)];
    }
    const z = span(side, y, sign);
    return x && z ? ellipse(x, z) : null;
  };
  // Separate face: an egg-shaped head with a real nose; the hair shell is pushed back to open a window for it.
  let face = null;
  if (F.nose && F.brow && F.faceL && F.faceR && Number.isFinite(S.nose) && Number.isFinite(S.chin)) {
    const half = clamp(Math.abs(F.faceR.x - F.faceL.x) / 2, 0.025, 0.2), cx = (F.faceL.x + F.faceR.x) / 2;
    const noseY = F.nose.y, browY = F.brow.y, crown = browY + (browY - chin) * 0.75;
    const bump = half * 0.1, base = S.nose - bump, cz = base - half * 1.05;
    const profile = track([{ x: S.chin - 0.004, z: 0, y: chin }, { x: base, z: 0, y: noseY }, { x: base - 0.004, z: 0, y: browY }, { x: cz + half * 0.3, z: 0, y: crown }]);
    const zf = (y) => profile(y).x;
    const rx = (y) => y > browY ? half * Math.sqrt(Math.max(0.05, 1 - ((y - browY) / (crown - browY)) ** 2))
      : y > noseY ? half : half * (1 - 0.62 * clamp((noseY - y) / (noseY - chin), 0, 1) ** 1.6);
    face = { half, cx, cz, noseY, browY, crown, bump, zf, rx };
  }
  const opening = face && {
    column: (x) => Math.abs(x - face.cx) < face.half * 0.85,
    test: (x, y, z) => y > chin + 0.012 && y < face.browY - 0.012 && Math.abs(x - face.cx) < face.rx(y) * 0.93
      && z > face.cz + (face.zf(y) - face.cz) * 0.2,
    edge: (x, y) => face.cx + (x < face.cx ? -1 : 1) * face.rx(y) * 0.93
  };
  let low = hem;
  while (low > hem - 0.1 && runsAt(front, low - 0.01, 1).some(([a, b]) => a < 0 && b > 0)) low -= 0.01;
  loft('body', topY - 0.004, low, 110, core, 2.3, 64, undefined, opening);
  if (face) {
    loft('face', face.crown, chin, 56, (y) => ({ cx: face.cx, cz: face.cz, rx: face.rx(y), rz: face.zf(y) - face.cz }), 2, 64,
      (x, y, z) => z > face.cz ? z + face.bump * Math.exp(-(((x - face.cx) / (face.half * 0.2)) ** 2) - ((y - face.noseY) / (face.half * 0.22)) ** 2) : z);
  }
  for (const arm of arms) {
    loft('arm-' + arm.s, arm.pts[0].y, arm.pts[2].y, 30, (y) => {
      const c = arm.at(y), w = run(front, y, c.x), half = w ? (w[1] - w[0]) / 2 : 9;
      const alone = half <= arm.r * 2, r = (alone ? half : arm.r * 1.5) * Math.sqrt(clamp(0.1 + (arm.pts[0].y - y) / (arm.r * 3), 0.1, 1));
      return { cx: alone ? (w[0] + w[1]) / 2 : c.x, cz: c.z, rx: r, rz: r };
    });
    const tip = joint('tip' + arm.s, 'tip');
    if (tip) {
      const hand = track([arm.pts[2], tip]);
      loft('hand-' + arm.s, arm.pts[2].y, tip.y, 14, (y) => {
        const c = hand(y), w = run(front, y, c.x), r = clamp(w ? (w[1] - w[0]) / 2 : arm.r, arm.r * 0.4, arm.r * 1.6);
        return { cx: c.x, cz: c.z, rx: r, rz: r * 0.7 };
      });
    }
  }
  for (const s of ['L', 'R']) {
    const knee = joint('knee' + s, 'knee'), ankle = joint('ankle' + s, 'ankle'); if (!knee || !ankle) continue;
    const leg = track([{ x: ankle.x, y: hem + 0.06, z: knee.z }, knee, ankle]);
    const kx = run(front, knee.y, knee.x), kz = run(side, knee.y, knee.z, sign);
    const cap = (r, c, ref) => {
      const max = ref ? (ref[1] - ref[0]) * 0.72 : 0.08;
      return r[1] - r[0] > max * 2 ? [c - max, c + max] : r;
    };
    loft('leg-' + s, hem + 0.06, -H / 2 + 0.004, 56, (y) => {
      const c = leg(Math.max(y, ankle.y)), x = run(front, y, c.x), z = run(side, y, c.z, sign);
      if (!x || !z) return null;
      if (x[1] - x[0] > 0.2) { if (c.x < 0) x[1] = Math.min(x[1], 0); else x[0] = Math.max(x[0], 0); }
      return ellipse(cap(x, c.x, kx), cap(z, c.z, kz));
    });
  }

  const P = new Float32Array(positions), Q = new Float32Array(inset), normals = new Float32Array(P.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), v = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) normals[i + k] += n[k];
  }
  const colors = new Float32Array(P.length).fill(0.45), seen = new Uint8Array(P.length / 3);
  const head = core(chin + (topY - chin) * 0.3);
  const faceRegion = face ? { shape: 'anterior-head-face-band', center: [face.cx, (face.browY + chin) / 2, face.cz],
    radii: [face.half, (face.browY - chin) * 0.75, face.half], minZ: face.cz, maxZ: S.nose + 0.03 } : head && { shape: 'anterior-head-face-band', center: [head.cx, chin + (topY - chin) * 0.35, head.cz],
    radii: [head.rx * 1.05, (topY - chin) * 0.45, head.rz], minZ: head.cz, maxZ: head.cz + head.rz * 1.3 };
  for (let i = 0; i < P.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[i + k] /= l;
    const k = flats[i / 3], n = [normals[i] * k, normals[i + 1] * k, normals[i + 2]], m = Math.hypot(...n) || 1;
    const color = sampleTemplateViewColor(views, [Q[i], Q[i + 1], Q[i + 2]], n.map((v) => v / m), H, { faceRegion });
    if (color) { colors.set(color.slice(0, 3), i); seen[i / 3] = 1; }
  }
  // Points no photo can see take the colour of their neighbours instead of staying grey.
  for (let pass = 0; pass < 24; pass++) {
    const next = [];
    for (let t = 0; t < indices.length; t += 3) {
      const tri = indices.slice(t, t + 3), from = tri.find((i) => seen[i]);
      if (from !== undefined) for (const i of tri) if (!seen[i]) next.push([i, from]);
    }
    for (const [i, from] of next) { colors.copyWithin(i * 3, from * 3, from * 3 + 3); seen[i] = 1; }
  }
  // Limbs, the front of the face and the neck are painted straight from the front/back photos,
  // clamped inside their own outline, so they cannot pick up background or neighbouring parts.
  function paintDirect(atlas) {
    const back = views.find((v) => v.angleDegrees === 180) || front;
    const sameOrder = atlas.indices.length === indices.length && indices.every((v, n) =>
      [0, 1, 2].every((k) => Math.abs(atlas.positions[atlas.indices[n] * 3 + k] - P[v * 3 + k]) < 1e-5));
    if (!sameOrder) return;
    // One corner per triangle, so a front-painted face never shares a texture point with a back-painted one.
    const source = atlas.indices, unshare = (a, size) => {
      const out = new a.constructor(source.length * size);
      source.forEach((v, n) => out.set(a.subarray(v * size, v * size + size), n * size));
      return out;
    };
    for (const key of ['positions', 'normals', 'textureColors']) atlas[key] = unshare(atlas[key], 3);
    atlas.uvs = unshare(atlas.uvs, 2);
    atlas.indices = Uint32Array.from(source, (_, n) => n);
    const old = atlas.textureAtlas, W = Math.max(old.width, front.width + back.width);
    const h = old.height + Math.max(front.height, back.height), pixels = new Uint8ClampedArray(W * h * 4);
    const copy = (src, sw, sh, x, y) => {
      for (let r = 0; r < sh; r++) pixels.set(src.subarray(r * sw * 4, (r + 1) * sw * 4), ((y + r) * W + x) * 4);
    };
    copy(old.pixels, old.width, old.height, 0, 0);
    copy(front.pixels, front.width, front.height, 0, old.height);
    copy(back.pixels, back.width, back.height, front.width, old.height);
    for (let i = old.height * W * 4 + 3; i < pixels.length; i += 4) pixels[i] = 255;
    for (let i = 0; i < atlas.uvs.length; i += 2) { atlas.uvs[i] *= old.width / W; atlas.uvs[i + 1] *= old.height / h; }
    for (let t = 0; t < indices.length; t += 3) {
      const ids = indices.slice(t, t + 3), a = info[ids[0]];
      const limb = /^(arm|hand|leg)/.test(a.name);
      const faceFront = a.name === 'face' && ids.every((i) => P[i * 3 + 2] > info[i].cz && Math.abs(P[i * 3] - info[i].cx) < info[i].rx * 0.92);
      const neckBand = face && a.name === 'body' && ids.every((i) => P[i * 3 + 1] > chin - 0.09 && P[i * 3 + 1] < chin + 0.012
        && P[i * 3 + 2] > info[i].cz && Math.abs(P[i * 3] - face.cx) < face.half * 0.8);
      if (!limb && !faceFront && !neckBand) continue;
      const isFront = ids.reduce((sum, i) => sum + P[i * 3 + 2] - info[i].cz, 0) >= 0;
      const view = isFront ? front : back, dir = isFront ? 1 : -1, margin = 3 / scale(view);
      ids.forEach((i, c) => {
        const { cx, rx, top } = info[i];
        const y = a.name.startsWith('arm') ? Math.min(P[i * 3 + 1], top - 0.09) : Math.max(P[i * 3 + 1], -H / 2 + 0.015);
        let x = P[i * 3];
        if (limb) {
          const r = run(view, y, cx, dir) || [cx - rx, cx + rx];
          const lo = Math.max(r[0], cx - rx) + margin, hi = Math.min(r[1], cx + rx) - margin;
          x = lo < hi ? clamp(cx + (x - cx) * 0.8, lo, hi) : (r[0] + r[1]) / 2;
        }
        const px = view.templateCenterX + dir * x * scale(view) + (view === front ? 0 : front.width);
        const py = view.bounds.minY + (0.5 - y / H) * view.bounds.height + old.height;
        const n = atlas.indices[t + c];
        atlas.uvs[n * 2] = px / W; atlas.uvs[n * 2 + 1] = py / h;
        atlas.textureColors.fill(1, n * 3, n * 3 + 3);
      });
    }
    atlas.textureAtlas = { ...old, width: W, height: h, pixels };
  }
  const atlas = buildTemplateTextureAtlas({ positions: P, photoProjectionPositions: Q, normals, colors,
    indices: new Uint32Array(indices), faceProjectionRegion: faceRegion }, views, H, { depthBufferSize: 640 });
  paintDirect(atlas);
  const out = atlas.positions, size = [0, 1, 2].map((k) => {
    let lo = Infinity, hi = -Infinity; for (let i = k; i < out.length; i += 3) { lo = Math.min(lo, out[i]); hi = Math.max(hi, out[i]); }
    return hi - lo;
  });
  return { ...atlas, colors: atlas.textureColors, indices: atlas.indices, vertexCount: out.length / 3, faceCount: atlas.indices.length / 3,
    dimensions: { width: size[0], height: size[1], depth: size[2] }, resolution, effectiveViewCount: views.length,
    surfaceMethod: 'guided-landmark-parts', marks, mirroredViews: [], parts };
}
