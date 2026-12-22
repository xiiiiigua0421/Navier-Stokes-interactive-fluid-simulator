/* 模擬器本體：操作、上色與箭頭都照 main.py，畫在 2D 畫布上。 */
(function () {
  'use strict';
  const { P, Fluid, brushHue, percentile } = window.Flow;
  const V = P.VIEW_PIXELS;

  const COLORS = ['速度大小', '相對壓力', '渦度', '染料濃度'];
  const ARROWS = ['速度方向', '壓力力方向', '染料梯度', '關閉'];
  const STATES = ['泰勒–格林 + 微擾', '柏林噪聲渦流'];
  const RAMPS = [
    [[0, 0, 0], [177, 186, 200], [161, 187, 221], [160, 214, 219], [239, 191, 205]],
    [[153, 179, 225], [175, 189, 215], [0, 0, 0], [219, 179, 190], [242, 166, 180]],
    [[158, 211, 219], [176, 202, 211], [0, 0, 0], [207, 177, 206], [228, 165, 207]],
    [[239, 172, 202], [248, 196, 169], [246, 224, 166], [172, 223, 198], [190, 189, 240]],
  ];
  window.Flow.RAMPS = RAMPS;

  const LUTS = RAMPS.map((stops) => {
    const lut = new Uint8ClampedArray(1024 * 3);
    for (let i = 0; i < 1024; i++) {
      const s = (i / 1023) * (stops.length - 1), k = Math.min(Math.floor(s), stops.length - 2), f = s - k;
      for (let c = 0; c < 3; c++) lut[i * 3 + c] = Math.floor(stops[k][c] * (1 - f) + stops[k + 1][c] * f);
    }
    return lut;
  });

  const sci = (x) => {
    if (!isFinite(x) || x === 0) return '0';
    if (x >= 0.01 && x < 1000) return x.toFixed(2);
    const e = Math.floor(Math.log10(x));
    return `${(x / 10 ** e).toFixed(1)}e${e < 0 ? '−' : ''}${Math.abs(e)}`;
  };

  class Simulator {
    constructor(canvas) {
      this.canvas = canvas; this.ctx = canvas.getContext('2d', { alpha: false });
      this.small = document.createElement('canvas');
      this.color = 3; this.arrow = 0; this.state = 1; this.res = 2; this.boatSpeed = 1;
      this.smooth = true; this.paused = false; this.auto = true;
      this.held = new Set(); this.pointer = null; this.clock = 0; this.divClock = 0;
      this.rebuild();
    }

    rebuild() {
      const n = P.RESOLUTIONS[this.res];
      this.fluid = new Fluid({ nx: n, state: this.state });
      this.small.width = this.small.height = n;
      this.sctx = this.small.getContext('2d');
      this.image = this.sctx.createImageData(n, n);
      this.field = new Float64Array(n * n);
      this.home();
    }
    reset() { this.fluid.reset(); this.home(); }
    home() {
      this.boat = { x: V * 0.35, y: V * 0.5, hx: 0, hy: -1 };
      this.elapsed = 0; this.div = this.fluid.divergenceRMS();
    }

    resize() {
      const w = this.canvas.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2), size = Math.round(w * dpr);
      if (size && this.canvas.width !== size) { this.canvas.width = this.canvas.height = size; }
    }

    inject(x, y, dx, dy, push) {
      const k = this.fluid.nx / V;
      this.fluid.inject(x * k, y * k, dx * k, dy * k, push, brushHue(this.clock));
    }

    // 展示時的自動駕駛：一直前進，緩慢左右擺
    keys() {
      if (!this.auto) return this.held;
      const s = Math.sin(this.clock * 0.9) + 0.6 * Math.sin(this.clock * 0.37 + 1), k = new Set(['ahead']);
      if (s > 0.55) k.add('right'); else if (s < -0.45) k.add('left');
      return k;
    }

    advance(frame) {
      frame = Math.min(frame, 0.25);
      this.clock += frame;
      if (this.paused) return;
      const f = this.fluid, b = this.boat, held = this.keys(), n = f.nx;
      const throttle = (held.has('ahead') ? 1 : 0) - (held.has('back') ? 1 : 0);
      const turn = (held.has('right') ? 1 : 0) - (held.has('left') ? 1 : 0);
      if (turn) {
        const a = turn * P.BOAT_TURN_SPEED * frame * (this.auto ? 0.5 : 1), c = Math.cos(a), s = Math.sin(a);
        [b.hx, b.hy] = [b.hx * c - b.hy * s, b.hx * s + b.hy * c];
      }
      const speed = this.auto ? 270 : P.BOAT_SPEEDS[this.boatSpeed];
      const gx = (b.x * n) / V, gy = (b.y * n) / V;
      const cx = throttle * b.hx * speed * frame, cy = throttle * b.hy * speed * frame;
      const mx = (f.sample(f.u, gx, gy) * V * frame) / n + cx, my = (f.sample(f.v, gx, gy) * V * frame) / n + cy;
      if (throttle || turn || held.size) {
        const seg = Math.max(1, Math.ceil(Math.hypot(mx, my) / ((P.BRUSH_RADIUS * V) / P.DEFAULT_RESOLUTION)));
        for (let i = 1; i <= seg; i++) this.inject(b.x + (mx * i) / seg, b.y + (my * i) / seg, cx / seg, cy / seg, true);
      }
      b.x = (((b.x + mx) % V) + V) % V; b.y = (((b.y + my) % V) + V) % V;

      this.elapsed += frame;
      for (let i = 0; i < 5 && this.elapsed >= P.SIM_DT; i++) { f.step(); f.stepDye(); this.elapsed -= P.SIM_DT; }
      this.elapsed = Math.min(this.elapsed, P.SIM_DT);
      this.divClock += frame;
      if (this.divClock >= 1 / P.DIVERGENCE_FPS) { this.divClock = 0; this.div = f.divergenceRMS(); }
    }

    paint() {
      const f = this.fluid, out = this.image.data, lut = LUTS[this.color], N = f.size, a = this.field;
      if (this.color === 3) {
        for (let i = 0, o = 0; i < N; i++, o += 4) {
          const d = f.dye[i], h = d > 1e-8 ? f.hueMass[i] / d : 0.5, k = Math.min(1, d * 1.8);
          const j = Math.max(0, Math.min(1023, (h * 1023) | 0)) * 3;
          out[o] = lut[j] * k; out[o + 1] = lut[j + 1] * k; out[o + 2] = lut[j + 2] * k; out[o + 3] = 255;
        }
        this.scaleText = '0 到 1';
        return;
      }
      let scale, src = a;
      if (this.color === 0) {
        for (let i = 0; i < N; i++) a[i] = Math.hypot(f.u[i], f.v[i]);
        scale = Math.max(percentile(a, 0.98), 1); this.scaleText = `0 到 ${scale.toFixed(1)} 格/秒`;
      } else if (this.color === 1) {
        src = f.getPressure(); scale = Math.max(percentile(src, 0.98, true), 0.1); this.scaleText = `±${scale.toFixed(1)}`;
      } else {
        f.vorticity(a); scale = Math.max(percentile(a, 0.98, true), 0.05); this.scaleText = `±${scale.toFixed(2)} /秒`;
      }
      const signed = this.color > 0;
      for (let i = 0, o = 0; i < N; i++, o += 4) {
        const t = signed ? 0.5 + (0.5 * src[i]) / scale : src[i] / scale;
        const j = Math.max(0, Math.min(1023, (t * 1023) | 0)) * 3;
        out[o] = lut[j]; out[o + 1] = lut[j + 1]; out[o + 2] = lut[j + 2]; out[o + 3] = 255;
      }
    }

    arrows(ctx) {
      if (this.arrow === 3) return;
      const f = this.fluid, n = f.nx, step = n / 16, off = step >> 1, cell = V / n;
      const src = this.arrow === 1 ? f.getPressure() : f.dye, sign = this.arrow === 1 ? -0.5 : 0.5;
      const at = (x, y) => {
        const i = y * n + x;
        if (this.arrow === 0) return [f.u[i], f.v[i]];
        const r = y * n + ((x + 1) % n), l = y * n + ((x + n - 1) % n), d = ((y + 1) % n) * n + x, u = ((y + n - 1) % n) * n + x;
        return [sign * (src[r] - src[l]), sign * (src[d] - src[u])];
      };
      const list = [];
      for (let y = off; y < n; y += step) for (let x = off; x < n; x += step) { const [a, b] = at(x, y); list.push([x, y, a, b, Math.hypot(a, b)]); }
      const ref = Math.max(list.map((q) => q[4]).sort((a, b) => a - b)[Math.floor(list.length * 0.95)], 1e-9);
      ctx.beginPath();
      for (const [x, y, a, b, m] of list) {
        if (m < 0.06 * ref) continue;
        const L = Math.min(22, (20 * m) / ref) / 2, dx = a / m, dy = b / m, cx = (x + 0.5) * cell, cy = (y + 0.5) * cell;
        const ex = cx + L * dx, ey = cy + L * dy;
        ctx.moveTo(cx - L * dx, cy - L * dy); ctx.lineTo(ex, ey);
        ctx.moveTo(ex - 5 * dx - 3 * dy, ey - 5 * dy + 3 * dx); ctx.lineTo(ex, ey); ctx.lineTo(ex - 5 * dx + 3 * dy, ey - 5 * dy - 3 * dx);
      }
      ctx.strokeStyle = 'rgb(235,240,250)'; ctx.lineWidth = 1.1; ctx.stroke();
    }

    draw() {
      this.resize(); this.paint();
      const ctx = this.ctx, k = this.canvas.width / V, b = this.boat;
      this.sctx.putImageData(this.image, 0, 0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = this.smooth; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.small, 0, 0, this.canvas.width, this.canvas.height);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      this.arrows(ctx);
      // 週期邊界：靠邊時另一側也畫一艘
      for (const ox of [-V, 0, V]) for (const oy of [-V, 0, V]) {
        const x = b.x + ox, y = b.y + oy;
        if (x < -30 || y < -30 || x > V + 30 || y > V + 30) continue;
        ctx.beginPath();
        ctx.moveTo(x + 24 * b.hx, y + 24 * b.hy);
        ctx.lineTo(x - 16 * b.hx - 11 * b.hy, y - 16 * b.hy + 11 * b.hx);
        ctx.lineTo(x - 16 * b.hx + 11 * b.hy, y - 16 * b.hy - 11 * b.hx);
        ctx.closePath();
        ctx.fillStyle = 'rgb(255,250,225)'; ctx.fill(); ctx.strokeStyle = 'rgb(24,42,60)'; ctx.lineWidth = 2; ctx.stroke();
        ctx.beginPath(); ctx.arc(x, y, 5, 0, 7); ctx.fillStyle = 'rgb(24,42,60)'; ctx.fill();
      }
    }
  }

  /* ---------- 介面 ---------- */

  window.Flow.mountSimulator = function (still) {
    const $ = (s) => document.querySelector(s);
    const canvas = $('#tank'), section = $('#simulator'), form = $('#controls'), hint = $('#sim-hint');
    const sim = new Simulator(canvas);

    const seg = (name, title, keys, options, checked, wide) => `
      <fieldset><legend>${title} ${keys.map((k) => `<kbd>${k}</kbd>`).join('')}</legend>
      <div class="seg${wide ? ' seg--wide' : ''}">${options.map((o, i) =>
        `<label><input type="radio" name="${name}" value="${i}"${i === checked ? ' checked' : ''}>${o}</label>`).join('')}</div></fieldset>`;
    form.innerHTML =
      seg('color', '顏色', ['C'], COLORS, sim.color, true) +
      seg('arrow', '箭頭', ['X'], ARROWS, sim.arrow, true) +
      seg('state', '初始流場', ['I'], STATES, sim.state) +
      seg('res', '網格', ['[', ']'], P.RESOLUTIONS, sim.res) +
      `<div><div class="lab" id="speed-l">船速 <kbd>−</kbd><kbd>+</kbd></div>
        <div class="speed" role="group" aria-labelledby="speed-l"><button type="button" data-do="slower" aria-label="減速">−</button>
        <output id="speed-out"></output><button type="button" data-do="faster" aria-label="加速">+</button></div></div>
      <div class="row">
        <button class="key" type="button" data-do="smooth">插值 <kbd>H</kbd></button>
        <button class="key" type="button" data-do="pause">暫停 <kbd>空白</kbd></button>
        <button class="key" type="button" data-do="reset">重設 <kbd>R</kbd></button></div>`;

    const sync = () => {
      for (const k of ['color', 'arrow', 'state', 'res']) form.elements[k].value = String(sim[k]);
      form.querySelector('[data-do=smooth]').setAttribute('aria-pressed', sim.smooth);
      form.querySelector('[data-do=pause]').setAttribute('aria-pressed', sim.paused);
      $('#speed-out').textContent = `${P.BOAT_SPEEDS[sim.boatSpeed]} px/s`;
      const touch = matchMedia('(pointer: coarse)').matches;
      hint.textContent = sim.paused ? '已暫停'
        : sim.auto ? (touch ? '小船正在自動駕駛。按下面的方向鍵換你開' : '小船正在自動駕駛。點一下畫面，用 WASD 換你開') : '';
    };
    const takeOver = () => { if (sim.auto) { sim.auto = false; sync(); } };
    const act = {
      color: (i) => { sim.color = i; },
      arrow: (i) => { sim.arrow = i; },
      state: (i) => { sim.state = i; sim.rebuild(); },
      res: (i) => { const v = Math.max(0, Math.min(3, i)); if (v !== sim.res) { sim.res = v; sim.rebuild(); } },
      slower: () => { sim.boatSpeed = Math.max(0, sim.boatSpeed - 1); takeOver(); },
      faster: () => { sim.boatSpeed = Math.min(7, sim.boatSpeed + 1); takeOver(); },
      smooth: () => { sim.smooth = !sim.smooth; },
      pause: () => { sim.paused = !sim.paused; },
      reset: () => sim.reset(),
    };
    const run = (name, arg) => { act[name](arg); sync(); sim.draw(); meters(true); };

    form.addEventListener('submit', (e) => e.preventDefault());
    form.addEventListener('change', (e) => run(e.target.name, +e.target.value));
    form.addEventListener('click', (e) => { const b = e.target.closest('[data-do]'); if (b) run(b.dataset.do); });

    // 快捷鍵只在焦點落在模擬器裡時作用，不搶整頁的鍵盤
    const HOLD = { w: 'ahead', arrowup: 'ahead', s: 'back', arrowdown: 'back', a: 'left', arrowleft: 'left', d: 'right', arrowright: 'right' };
    section.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase(), onCanvas = e.target === canvas;
      if (HOLD[key] && (onCanvas || key.length === 1)) { sim.held.add(HOLD[key]); takeOver(); e.preventDefault(); return; }
      if (key === ' ' && onCanvas) { e.preventDefault(); if (!e.repeat) run('pause'); return; }
      if (key === 'escape' && onCanvas) { canvas.blur(); return; }
      if (e.repeat && key !== '+' && key !== '-' && key !== '=') return;
      const next = (k, n) => run(k, (sim[k] + 1) % n);
      if (key === 'c') next('color', 4); else if (key === 'x') next('arrow', 4); else if (key === 'i') next('state', 2);
      else if (key === '[') run('res', sim.res - 1); else if (key === ']') run('res', sim.res + 1);
      else if (key === 'h') run('smooth'); else if (key === 'r') run('reset');
      else if (key === '+' || key === '=') run('faster'); else if (key === '-') run('slower');
      else return;
      e.preventDefault();
    });
    addEventListener('keyup', (e) => sim.held.delete(HOLD[e.key.toLowerCase()]));
    addEventListener('blur', () => sim.held.clear());
    section.addEventListener('focusout', (e) => { if (!section.contains(e.relatedTarget)) sim.held.clear(); });

    // 左鍵推水並染色，右鍵只染色
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return [((e.clientX - r.left) * V) / r.width, ((e.clientY - r.top) * V) / r.height]; };
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true }); takeOver();
      const [x, y] = pos(e); sim.pointer = { x, y, push: e.button === 0 };
      sim.inject(x, y, 0, 0, false); if (sim.paused) sim.draw();
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = sim.pointer; if (!p) return;
      const [x, y] = pos(e), dx = x - p.x, dy = y - p.y, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 15));
      for (let i = 1; i <= n; i++) sim.inject(p.x + (dx * i) / n, p.y + (dy * i) / n, dx / n, dy / n, p.push);
      p.x = x; p.y = y; if (sim.paused) sim.draw();
    });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(t, () => { sim.pointer = null; });

    for (const b of section.querySelectorAll('[data-hold]')) {
      const on = (e) => { e.preventDefault(); b.classList.add('on'); sim.held.add(b.dataset.hold); takeOver(); };
      const off = () => { b.classList.remove('on'); sim.held.delete(b.dataset.hold); };
      b.addEventListener('pointerdown', on);
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, off);
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') on(e); });
      b.addEventListener('keyup', off);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    const md = $('#m-div'), ms = $('#m-scale'), mf = $('#m-fps');
    let fps = 60, meterClock = 1;
    function meters(force, dt = 0) {
      meterClock += dt;
      if (!force && meterClock < 0.25) return;
      meterClock = 0;
      md.textContent = sci(sim.div); ms.textContent = sim.scaleText; mf.textContent = sim.paused ? '–' : Math.round(fps);
    }

    sim.warming = true;
    window.Flow.warm(200, () => { if (sim.auto) sim.advance(1 / 30); }).then(() => {
      sim.warming = false; sim.paused = still && sim.auto;
      sync(); sim.draw(); meters(true);
    });
    sync(); sim.draw(); meters(true);
    addEventListener('resize', () => sim.draw());

    return {
      el: canvas, sim,
      frame(dt) { fps += (1 / Math.max(dt, 1e-3) - fps) * 0.06; if (!sim.paused) { if (!sim.warming || !sim.auto) sim.advance(dt); sim.draw(); } meters(false, dt); },
    };
  };
  window.Flow.sci = sci;
})();
