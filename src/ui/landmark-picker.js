import { FRONT_MARKS, SIDE_MARKS } from '../core/guided-model.js?v=0.9.10';
import { estimateSilhouetteCenterX } from '../core/turntable-coordinates.js?v=0.9.10';

let saved = { key: '', front: {}, side: {} }; // kept for this page visit so rebuilds need no retapping

// Point-marking screen: tap, type or nudge each point. Resolves { front, side } in photo pixels, or null.
export function pickLandmarks(views) {
  const front = views.find((v) => v.angleDegrees === 0);
  const side = views.find((v) => v.angleDegrees === 90) || views.find((v) => v.angleDegrees === 270);
  if (!front || !side) return Promise.reject(new Error('Guided mode needs a front photo and a left or right side photo.'));
  const steps = [...FRONT_MARKS.map(([k, t]) => ['front', front, k, t]), ...SIDE_MARKS.map(([k, t]) => ['side', side, k, t])];
  const key = [front, side].map((v) => `${v.width}x${v.height}:${v.bounds.minX},${v.bounds.maxX},${v.bounds.minY}`).join('|');
  if (saved.key !== key) {
    saved = { key, front: {}, side: {} };
    try { const old = JSON.parse(localStorage.getItem('unflatten-marks')); if (old?.key === key) saved = old; } catch { /* storage unavailable */ }
  }
  const marks = { front: { ...saved.front }, side: { ...saved.side } };
  const center = (v) => estimateSilhouetteCenterX(v.mask, v.width, v.height, v.bounds);

  // Starting position: your saved point, else the mirrored partner, else the matching front height.
  const suggest = ([name, view, k]) => {
    if (marks[name][k]) return [{ ...marks[name][k] }, 'Your saved point.'];
    const partner = name === 'front' && k.endsWith('R') && marks.front[k.slice(0, -1) + 'L'];
    if (partner) return [{ x: 2 * center(front) - partner.x, y: partner.y }, 'Mirrored from the other side.'];
    const match = name === 'side' && (marks.front[k] || marks.front[k + 'L']);
    if (match) return [{ x: center(side), y: side.bounds.minY + (match.y - front.bounds.minY) / front.bounds.height * side.bounds.height },
      'Height copied from the front photo. Move it sideways.'];
    return [null, 'Tap the photo or type X and Y.'];
  };

  const box = document.createElement('div');
  box.setAttribute('role', 'dialog');
  box.style.cssText = 'position:fixed;inset:0;z-index:999;background:#0b0f17;color:#fff;display:flex;flex-direction:column;gap:8px;padding:10px;font:16px system-ui';
  const btn = (a, t, extra = '') => `<button type="button" data-a="${a}" style="flex:1;min-height:44px;border-radius:8px;border:1px solid #445;background:#161c28;color:#fff;font:inherit;${extra}">${t}</button>`;
  const num = (id) => `<label style="flex:1">${id.toUpperCase()} <input data-i="${id}" type="number" inputmode="numeric" style="width:70%;min-height:40px;font:inherit;background:#161c28;color:#fff;border:1px solid #445;border-radius:8px"></label>`;
  box.innerHTML = `<div aria-live="polite"></div><div style="flex:1;min-height:0;overflow:auto"><canvas style="display:block;margin:auto"></canvas></div>
    <div style="display:flex;gap:8px">${num('x')}${num('y')}${btn('zoom', 'Zoom', 'flex:0 0 72px')}</div>
    <div style="display:flex;gap:8px">${btn('left', '←')}${btn('up', '↑')}${btn('down', '↓')}${btn('right', '→')}</div>
    <div style="display:flex;gap:8px">${btn('cancel', 'Cancel')}${btn('back', 'Back')}${btn('skip', 'Skip')}${btn('next', 'Next', 'background:#c6f432;color:#000')}</div>`;
  const [label, holder] = box.children, canvas = holder.firstChild;
  const inX = box.querySelector('[data-i=x]'), inY = box.querySelector('[data-i=y]');
  let i = 0, draft = null, note = '', zoom = 1;

  return new Promise((resolve) => {
    const done = (value) => { if (value) { saved = { key, ...value }; try { localStorage.setItem('unflatten-marks', JSON.stringify(saved)); } catch { /* storage unavailable */ } } box.remove(); resolve(value); };
    const draw = (typing) => {
      const [name, view, k, text] = steps[i];
      label.textContent = `${i + 1} of ${steps.length} · ${name} photo: ${text}. ${note}`;
      canvas.width = view.width; canvas.height = view.height;
      const b = view.bounds, fit = Math.min(holder.clientWidth / view.width, holder.clientHeight / (b.maxY - b.minY + 20));
      canvas.style.width = `${view.width * fit * zoom}px`;
      const g = canvas.getContext('2d'), line = Math.max(1, view.height / 700);
      g.putImageData(new ImageData(new Uint8ClampedArray(view.pixels), view.width, view.height), 0, 0);
      g.fillStyle = 'rgba(255,45,122,.55)';
      for (const [other, p] of Object.entries(marks[name])) if (other !== k) g.fillRect(p.x - line * 2, p.y - line * 2, line * 4, line * 4);
      if (draft) {
        g.fillStyle = 'rgba(0,120,255,.55)';
        g.fillRect(0, draft.y - line / 2, view.width, line); g.fillRect(draft.x - line / 2, 0, line, view.height);
        g.strokeStyle = '#ff2d7a'; g.lineWidth = line * 1.5; g.beginPath(); g.arc(draft.x, draft.y, line * 6, 0, 7); g.stroke();
      }
      if (!typing) { inX.value = draft ? Math.round(draft.x) : ''; inY.value = draft ? Math.round(draft.y) : ''; }
      const scale = canvas.getBoundingClientRect().width / view.width, at = draft || { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
      if (!typing) { holder.scrollLeft = at.x * scale - holder.clientWidth / 2; holder.scrollTop = at.y * scale - holder.clientHeight / 2; }
    };
    const show = () => { [draft, note] = suggest(steps[i]); draw(); };
    const advance = () => { if (i === steps.length - 1) return done(marks); i += 1; show(); };
    const move = (x, y) => {
      const v = steps[i][1];
      draft = { x: Math.max(0, Math.min(v.width - 1, x)), y: Math.max(0, Math.min(v.height - 1, y)) };
    };
    canvas.onclick = (e) => {
      const r = canvas.getBoundingClientRect(), v = steps[i][1];
      move((e.clientX - r.left) * v.width / r.width, (e.clientY - r.top) * v.height / r.height); draw();
    };
    box.oninput = () => {
      if (inX.value === '' || inY.value === '') return;
      move(Number(inX.value), Number(inY.value)); draw(true);
    };
    const actions = {
      cancel: () => done(null),
      back: () => { if (i > 0) { i -= 1; show(); } },
      skip: () => { delete marks[steps[i][0]][steps[i][2]]; advance(); },
      next: () => { if (!draft) { note = 'Place the point first, or press Skip.'; return draw(); } marks[steps[i][0]][steps[i][2]] = draft; advance(); },
      zoom: () => { zoom = zoom === 1 ? 3 : 1; draw(); },
      left: () => nudge(-1, 0), right: () => nudge(1, 0), up: () => nudge(0, -1), down: () => nudge(0, 1)
    };
    const nudge = (dx, dy) => { if (draft) { move(Math.round(draft.x) + dx, Math.round(draft.y) + dy); draw(); } };
    box.onclick = (e) => actions[e.target.dataset.a]?.();
    document.body.append(box);
    show();
  });
}
