/* Winglass live wallpaper: built-in canvas animations, video / GIF / image files, or a web page. */
(async () => {
  'use strict';
  await W.init();
  const c = document.getElementById('c'), v = document.getElementById('v'), im = document.getElementById('i'), fr = document.getElementById('f');
  const ctx = c.getContext('2d');
  let paused = false, pauseRust = false, pauseVis = false, raf = 0, last = 0, kind = '', sig = '', anim = null, t0 = performance.now();
  const cfg = () => W.settings.wallpapers.live;
  const show = (n) => { for (const x of [c, v, im, fr]) x.style.display = x === n ? 'block' : 'none'; };
  const accent = () => W.hexToRgb(W.settings.appearance.accent);
  const hsl = (h, s, l, a = 1) => `hsla(${((h % 360) + 360) % 360},${s}%,${l}%,${a})`;
  const hueOf = ([r, g, b]) => {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return 210;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };

  // --------------------------------------------------------------- animations
  const A = {
    aurora(w, h, t, hue) {
      ctx.globalCompositeOperation = 'source-over';
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, hsl(hue + 200, 55, 7)); bg.addColorStop(1, hsl(hue + 230, 60, 4));
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 5; i++) {
        const x = w * (0.5 + 0.42 * Math.sin(t * 0.00011 * (i + 1.3) + i * 1.7));
        const y = h * (0.5 + 0.34 * Math.cos(t * 0.00009 * (i + 1.1) + i * 2.3));
        const r = Math.max(w, h) * (0.32 + 0.08 * Math.sin(t * 0.0002 + i));
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, hsl(hue + i * 38, 85, 52, 0.5)); g.addColorStop(1, hsl(hue + i * 38, 85, 40, 0));
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
    },
    gradient(w, h, t, hue) {
      ctx.globalCompositeOperation = 'source-over';
      const a = t * 0.00006, cx = w / 2, cy = h / 2, R = Math.hypot(w, h) / 2;
      const g = ctx.createLinearGradient(cx - Math.cos(a) * R, cy - Math.sin(a) * R, cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      const s = Math.sin(t * 0.00005) * 30;
      g.addColorStop(0, hsl(hue + s, 80, 38)); g.addColorStop(0.5, hsl(hue + 70 + s, 75, 30)); g.addColorStop(1, hsl(hue + 150 - s, 70, 20));
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    },
    waves(w, h, t, hue) {
      ctx.globalCompositeOperation = 'source-over';
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, hsl(hue + 180, 55, 14)); bg.addColorStop(1, hsl(hue + 200, 60, 6));
      ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
      for (let k = 0; k < 5; k++) {
        ctx.beginPath(); ctx.moveTo(0, h);
        const amp = h * (0.035 + k * 0.012), base = h * (0.55 + k * 0.09), fq = 0.0016 + k * 0.0004, sp = t * (0.0004 + k * 0.00013);
        for (let x = 0; x <= w; x += 8) ctx.lineTo(x, base + Math.sin(x * fq + sp) * amp + Math.sin(x * fq * 2.1 - sp * 1.3) * amp * 0.45);
        ctx.lineTo(w, h); ctx.closePath();
        ctx.fillStyle = hsl(hue + k * 14, 75, 38 - k * 4, 0.42); ctx.fill();
      }
    },
    particles: (() => {
      let pts = null, W0 = 0, H0 = 0;
      return (w, h, t, hue) => {
        if (!pts || W0 !== w || H0 !== h) { W0 = w; H0 = h; pts = Array.from({ length: Math.round((w * h) / 22000) }, () => ({ x: Math.random() * w, y: Math.random() * h, vx: (Math.random() - 0.5) * 0.35, vy: (Math.random() - 0.5) * 0.35 })); }
        ctx.globalCompositeOperation = 'source-over';
        const bg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
        bg.addColorStop(0, hsl(hue + 200, 45, 12)); bg.addColorStop(1, hsl(hue + 220, 55, 4));
        ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
        for (const p of pts) { p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > w) p.vx *= -1; if (p.y < 0 || p.y > h) p.vy *= -1; }
        const D = Math.min(w, h) * 0.16;
        ctx.lineWidth = 1;
        for (let i = 0; i < pts.length; i++) {
          for (let j = i + 1; j < pts.length; j++) {
            const dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y, d = dx * dx + dy * dy;
            if (d < D * D) { ctx.strokeStyle = hsl(hue, 80, 65, (1 - Math.sqrt(d) / D) * 0.35); ctx.beginPath(); ctx.moveTo(pts[i].x, pts[i].y); ctx.lineTo(pts[j].x, pts[j].y); ctx.stroke(); }
          }
          ctx.fillStyle = hsl(hue, 85, 72, 0.85); ctx.beginPath(); ctx.arc(pts[i].x, pts[i].y, 1.8, 0, 6.283); ctx.fill();
        }
      };
    })(),
    stars: (() => {
      let st = null, W0 = 0, H0 = 0;
      return (w, h, t, hue) => {
        if (!st || W0 !== w || H0 !== h) { W0 = w; H0 = h; st = Array.from({ length: 260 }, () => ({ x: (Math.random() - 0.5) * w * 2, y: (Math.random() - 0.5) * h * 2, z: Math.random() * w })); }
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = hsl(hue + 220, 50, 4); ctx.fillRect(0, 0, w, h);
        const cx = w / 2, cy = h / 2;
        for (const s of st) {
          s.z -= 1.6; if (s.z < 1) { s.z = w; s.x = (Math.random() - 0.5) * w * 2; s.y = (Math.random() - 0.5) * h * 2; }
          const k = 128 / s.z, x = cx + s.x * k, y = cy + s.y * k;
          if (x < 0 || x > w || y < 0 || y > h) continue;
          const r = (1 - s.z / w) * 2.4 + 0.3;
          ctx.fillStyle = hsl(hue + 30, 40, 92, Math.min(1, (1 - s.z / w) + 0.2)); ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
        }
      };
    })(),
  };

  // ------------------------------------------------------------------- loop
  function size() {
    const low = ['aurora', 'gradient'].includes(cfg().builtin);
    const sc = low ? 0.4 : Math.min(1, 1280 / Math.max(innerWidth, 1280));
    c.width = Math.max(2, Math.round(innerWidth * sc)); c.height = Math.max(2, Math.round(innerHeight * sc));
  }
  function loop(now) {
    raf = 0;
    if (paused || kind !== 'builtin') return;
    const p = W.settings.performance || {};
    const fps = p.lowPower ? 30 : Math.min(60, p.fps || 60);
    if (now - last >= 1000 / fps - 2) {
      last = now;
      const fn = A[cfg().builtin] || A.aurora;
      fn(c.width, c.height, now - t0, hueOf(accent()));
    }
    raf = requestAnimationFrame(loop);
  }
  function applyPause() {
    if (kind === 'builtin') { if (paused) { cancelAnimationFrame(raf); raf = 0; } else if (!raf) raf = requestAnimationFrame(loop); }
    else if (kind === 'file-video') { if (paused) v.pause(); else v.play().catch(() => {}); }
  }

  // ----------------------------------------------------------------- source
  function apply() {
    const l = cfg();
    const s = JSON.stringify([l.kind, l.builtin, l.path, l.url, l.fit, l.muted]);
    if (l.kind === 'builtin') {
      kind = 'builtin';
      show(c); size();
      if (s !== sig) { v.pause(); v.removeAttribute('src'); im.removeAttribute('src'); fr.removeAttribute('src'); }
    } else if (l.kind === 'file') {
      const p = l.path || '';
      const ext = (p.split('.').pop() || '').toLowerCase();
      const isImg = ['gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'avif', 'svg'].includes(ext);
      if (s !== sig) {
        cancelAnimationFrame(raf); raf = 0;
        v.pause(); v.removeAttribute('src'); fr.removeAttribute('src');
        if (!p) { kind = 'builtin'; show(c); size(); }
        else if (isImg) { kind = 'file-img'; im.src = W.fileSrc(p); im.style.objectFit = l.fit || 'cover'; show(im); }
        else { kind = 'file-video'; v.src = W.fileSrc(p); v.muted = l.muted !== false; v.style.objectFit = l.fit || 'cover'; show(v); if (!paused) v.play().catch(() => {}); }
      }
      v.muted = l.muted !== false; v.style.objectFit = l.fit || 'cover'; im.style.objectFit = l.fit || 'cover';
    } else if (l.kind === 'web') {
      kind = 'web';
      cancelAnimationFrame(raf); raf = 0; v.pause();
      if (s !== sig) { fr.src = /^https?:\/\//i.test(l.url || '') && !W.get('privacy.offline') ? l.url : 'about:blank'; }
      show(fr);
    }
    sig = s;
    applyPause();
    if (kind === 'builtin' && !paused && !raf) raf = requestAnimationFrame(loop);
  }

  W.listen('wallpaper-pause', (p) => { pauseRust = !!p; paused = pauseRust || pauseVis; applyPause(); });
  document.addEventListener('visibilitychange', () => { pauseVis = document.hidden; paused = pauseRust || pauseVis; applyPause(); });
  W.onChange(apply);
  window.addEventListener('resize', () => { if (kind === 'builtin') size(); });
  apply();
})();
