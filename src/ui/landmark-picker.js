import { FRONT_MARKS, SIDE_MARKS } from '../core/guided-model.js?v=0.9.6';

// Full-screen tap-to-mark screen. Resolves { front, side } in photo pixels, or null if cancelled.
export function pickLandmarks(views) {
  const front = views.find((v) => v.angleDegrees === 0);
  const side = views.find((v) => v.angleDegrees === 90) || views.find((v) => v.angleDegrees === 270);
  if (!front || !side) return Promise.reject(new Error('Guided mode needs a front photo and a left or right side photo.'));
  const steps = [...FRONT_MARKS.map(([k, t]) => ['front', front, k, t]), ...SIDE_MARKS.map(([k, t]) => ['side', side, k, t])];
  const box = document.createElement('div');
  box.setAttribute('role', 'dialog');
  box.style.cssText = 'position:fixed;inset:0;z-index:999;background:#0b0f17;color:#fff;display:flex;flex-direction:column;gap:8px;padding:12px;font:16px system-ui';
  box.innerHTML = '<div aria-live="polite"></div><div style="flex:1;min-height:0;overflow:auto"><canvas style="display:block;margin:auto;touch-action:pan-x pan-y pinch-zoom"></canvas></div><div style="display:flex;gap:8px"></div>';
  const [label, holder, bar] = box.children, canvas = holder.firstChild, marks = { front: {}, side: {} };
  let i = 0;
  return new Promise((resolve) => {
    const done = (value) => { box.remove(); resolve(value); };
    const draw = () => {
      if (i >= steps.length) return done(marks);
      const [name, view, , text] = steps[i];
      label.textContent = `${i + 1} of ${steps.length} · ${name} photo: tap the ${text}`;
      const b = view.bounds, pad = 12, x0 = Math.max(0, b.minX - pad), y0 = Math.max(0, b.minY - pad);
      const w = Math.min(view.width, b.maxX + pad) - x0, h = Math.min(view.height, b.maxY + pad) - y0;
      canvas.width = w; canvas.height = h;
      const k = Math.min(holder.clientWidth / w, holder.clientHeight / h);
      canvas.style.width = `${w * k}px`;
      const g = canvas.getContext('2d');
      g.putImageData(new ImageData(new Uint8ClampedArray(view.pixels), view.width, view.height), -x0, -y0);
      g.fillStyle = '#ff2d7a';
      for (const p of Object.values(marks[name])) { g.beginPath(); g.arc(p.x - x0, p.y - y0, Math.max(2, h / 220), 0, 7); g.fill(); }
      canvas.onclick = (e) => {
        const r = canvas.getBoundingClientRect();
        marks[name][steps[i][2]] = { x: x0 + (e.clientX - r.left) * w / r.width, y: y0 + (e.clientY - r.top) * h / r.height };
        i += 1; draw();
      };
    };
    const button = (text, action) => {
      const el = document.createElement('button');
      el.type = 'button'; el.textContent = text; el.onclick = action;
      el.style.cssText = 'flex:1;padding:14px;border-radius:8px;border:1px solid #445;background:#161c28;color:#fff;font:inherit';
      bar.append(el);
    };
    button('Undo', () => { if (i > 0) { i -= 1; delete marks[steps[i][0]][steps[i][2]]; draw(); } });
    button('Skip point', () => { i += 1; draw(); });
    button('Cancel', () => done(null));
    document.body.append(box);
    draw();
  });
}
