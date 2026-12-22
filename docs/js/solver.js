/* main.py 的 Fluid 類別，改寫成 JavaScript。
   演算法相同：半拉格朗日平流 → 傅立葉黏性衰減 → 傅立葉壓力投影。
   差別只有兩處：網格可以是長方形；u 和 v 併成一個複數場做 FFT，少算一半。 */
(function (root) {
  'use strict';

  const TAU = Math.PI * 2;

  // main.py 頂部的可調參數
  const P = {
    RESOLUTIONS: [32, 64, 128, 192],
    DEFAULT_RESOLUTION: 128,
    VIEW_PIXELS: 768,
    SIM_DT: 1 / 60,
    INITIAL_FLOW_SPEED: 44,
    INITIAL_PERTURBATION: 0.02,
    PERLIN_CELLS: 4,
    PERLIN_OCTAVES: 3,
    VISCOSITY: 0.4,
    MOUSE_FORCE: 3,
    MAX_SPEED: 70,
    BRUSH_RADIUS: 2.5,
    DYE_STRENGTH: 0.5,
    DYE_FADE_RATE: 0.06,
    DYE_COLOR_PERIOD: 4,
    DIVERGENCE_FPS: 6,
    BOAT_SPEEDS: [120, 180, 270, 400, 600, 900, 1350, 2000],
    BOAT_TURN_SPEED: Math.PI,
  };

  /* ---------- FFT：Stockham，基數 4／3／2 ---------- */

  class FFT {
    constructor(n) {
      this.n = n;
      this.radices = [];
      let left = n;
      for (const r of [4, 3, 2]) while (left % r === 0) { this.radices.push(r); left /= r; }
      if (left !== 1) throw new Error('FFT 長度只能由 2 和 3 組成：' + n);
      this.cos = new Float64Array(n);
      this.sin = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        this.cos[i] = Math.cos((TAU * i) / n);
        this.sin[i] = -Math.sin((TAU * i) / n);
      }
    }

    // 沿慢軸轉換：資料排成 [t * batch + b]。回傳放著結果的那一對陣列。
    run(re, im, re2, im2, batch) {
      const N = this.n, C = this.cos, S = this.sin;
      let ar = re, ai = im, br = re2, bi = im2, n = N, s = batch;
      for (const r of this.radices) {
        const m = n / r, step = N / n;
        for (let p = 0; p < m; p++) {
          const w1r = C[p * step], w1i = S[p * step];
          const i0 = s * p, o0 = s * r * p;
          if (r === 4) {
            const w2r = C[2 * p * step], w2i = S[2 * p * step];
            const w3r = C[3 * p * step], w3i = S[3 * p * step];
            const sm = s * m;
            for (let q = 0; q < s; q++) {
              const a = i0 + q, b = a + sm, c = b + sm, d = c + sm;
              const t0r = ar[a] + ar[c], t0i = ai[a] + ai[c];
              const t1r = ar[a] - ar[c], t1i = ai[a] - ai[c];
              const t2r = ar[b] + ar[d], t2i = ai[b] + ai[d];
              const t3r = ai[b] - ai[d], t3i = ar[d] - ar[b];
              const o = o0 + q;
              br[o] = t0r + t2r; bi[o] = t0i + t2i;
              let xr = t1r + t3r, xi = t1i + t3i;
              br[o + s] = xr * w1r - xi * w1i; bi[o + s] = xr * w1i + xi * w1r;
              xr = t0r - t2r; xi = t0i - t2i;
              br[o + 2 * s] = xr * w2r - xi * w2i; bi[o + 2 * s] = xr * w2i + xi * w2r;
              xr = t1r - t3r; xi = t1i - t3i;
              br[o + 3 * s] = xr * w3r - xi * w3i; bi[o + 3 * s] = xr * w3i + xi * w3r;
            }
          } else if (r === 3) {
            const w2r = C[2 * p * step], w2i = S[2 * p * step];
            const h = Math.sqrt(3) / 2, sm = s * m;
            for (let q = 0; q < s; q++) {
              const a = i0 + q, b = a + sm, c = b + sm, o = o0 + q;
              const tr = ar[b] + ar[c], ti = ai[b] + ai[c];
              const dr = h * (ai[b] - ai[c]), di = h * (ar[c] - ar[b]);
              const mr = ar[a] - 0.5 * tr, mi = ai[a] - 0.5 * ti;
              br[o] = ar[a] + tr; bi[o] = ai[a] + ti;
              let xr = mr + dr, xi = mi + di;
              br[o + s] = xr * w1r - xi * w1i; bi[o + s] = xr * w1i + xi * w1r;
              xr = mr - dr; xi = mi - di;
              br[o + 2 * s] = xr * w2r - xi * w2i; bi[o + 2 * s] = xr * w2i + xi * w2r;
            }
          } else {
            const sm = s * m;
            for (let q = 0; q < s; q++) {
              const a = i0 + q, b = a + sm, o = o0 + q;
              br[o] = ar[a] + ar[b]; bi[o] = ai[a] + ai[b];
              const xr = ar[a] - ar[b], xi = ai[a] - ai[b];
              br[o + s] = xr * w1r - xi * w1i; bi[o + s] = xr * w1i + xi * w1r;
            }
          }
        }
        let t = ar; ar = br; br = t;
        t = ai; ai = bi; bi = t;
        n = m; s *= r;
      }
      return ar === re ? 0 : 1;
    }
  }

  const plans = new Map();
  const plan = (n) => plans.get(n) || (plans.set(n, new FFT(n)), plans.get(n));

  // 二維轉換。頻譜以 [kx * ny + ky] 排列，省下一次轉置。
  class FFT2 {
    constructor(nx, ny) {
      this.nx = nx; this.ny = ny;
      this.fx = plan(nx); this.fy = plan(ny);
      const size = nx * ny;
      this.tr = new Float64Array(size); this.ti = new Float64Array(size);
      this.wr = new Float64Array(size); this.wi = new Float64Array(size);
    }
    _pass(fft, re, im, batch) {
      if (fft.run(re, im, this.wr, this.wi, batch)) { re.set(this.wr); im.set(this.wi); }
    }
    _transpose(src, dst, w, h) {
      for (let y = 0; y < h; y++) for (let x = 0, i = y * w; x < w; x++, i++) dst[x * h + y] = src[i];
    }
    forward(re, im) {
      this._pass(this.fy, re, im, this.nx);
      this._transpose(re, this.tr, this.nx, this.ny);
      this._transpose(im, this.ti, this.nx, this.ny);
      this._pass(this.fx, this.tr, this.ti, this.ny);
      re.set(this.tr); im.set(this.ti);
    }
    // 對調實部與虛部，正轉換就成了反轉換
    inverse(re, im) {
      this._pass(this.fx, im, re, this.ny);
      this._transpose(im, this.ti, this.ny, this.nx);
      this._transpose(re, this.tr, this.ny, this.nx);
      this._pass(this.fy, this.ti, this.tr, this.nx);
      const k = 1 / (this.nx * this.ny);
      for (let i = 0; i < re.length; i++) { re[i] = this.tr[i] * k; im[i] = this.ti[i] * k; }
    }
  }

  /* ---------- 週期式柏林噪聲 ---------- */

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

  function periodicPerlin(nx, ny, cx, cy, seed) {
    const random = rng(seed), gx = [], gy = [];
    for (let i = 0; i < cx * cy; i++) { const a = random() * TAU; gx.push(Math.cos(a)); gy.push(Math.sin(a)); }
    const out = new Float64Array(nx * ny);
    for (let y = 0; y < ny; y++) {
      const Y = (y * cy) / ny, y0 = Math.floor(Y), ly = Y - y0, y1 = (y0 + 1) % cy, fy = fade(ly);
      for (let x = 0; x < nx; x++) {
        const X = (x * cx) / nx, x0 = Math.floor(X), lx = X - x0, x1 = (x0 + 1) % cx, fx = fade(lx);
        const dot = (ix, iy, dx, dy) => gx[iy * cx + ix] * dx + gy[iy * cx + ix] * dy;
        const a = dot(x0, y0, lx, ly), b = dot(x1, y0, lx - 1, ly);
        const c = dot(x0, y1, lx, ly - 1), d = dot(x1, y1, lx - 1, ly - 1);
        const lo = a + fx * (b - a), hi = c + fx * (d - c);
        out[y * nx + x] = lo + fy * (hi - lo);
      }
    }
    return out;
  }

  /* ---------- 流體 ---------- */

  class Fluid {
    constructor({ nx = P.DEFAULT_RESOLUTION, ny = nx, state = 0, seed = (Math.random() * 1e9) | 0,
      speed = P.INITIAL_FLOW_SPEED } = {}) {
      this.nx = nx; this.ny = ny; this.size = nx * ny;
      this.scale = ny / P.DEFAULT_RESOLUTION;
      this.state = state; this.seed = seed; this.speed = speed;
      this.viscosity = P.VISCOSITY;
      this.maxSpeed = P.MAX_SPEED;
      this.fadeRate = P.DYE_FADE_RATE;
      this.terms = { advection: true, pressure: true, viscosity: true };
      this.fft = new FFT2(nx, ny);
      for (const k of ['u', 'v', 'dye', 'hueMass', 'pressure', '_a', '_b', '_pr', '_pi'])
        this[k] = new Float64Array(this.size);
      this._bx = new Float64Array(nx); this._by = new Float64Array(ny);

      const freq = (n) => Float64Array.from({ length: n }, (_, i) => (TAU * (i < n / 2 ? i : i - n)) / n);
      this.fkx = freq(nx); this.fky = freq(ny);
      this.kx = this.fkx.slice(); this.ky = this.fky.slice();
      this.kx[nx / 2] = 0; this.ky[ny / 2] = 0; // Nyquist 的導數為零
      this.reset();
    }

    noiseVelocity(seed) {
      const { nx, ny, size, kx, ky } = this;
      const re = new Float64Array(size), im = new Float64Array(size);
      const aspect = Math.max(1, Math.round((nx / ny) * P.PERLIN_CELLS)), cy = P.PERLIN_CELLS;
      for (let o = 0; o < P.PERLIN_OCTAVES; o++) {
        const layer = periodicPerlin(nx, ny, aspect << o, cy << o, seed + o), w = 0.5 ** o;
        for (let i = 0; i < size; i++) re[i] += w * layer[i];
      }
      this.fft.forward(re, im);
      // û = i·ky·ψ，v̂ = −i·kx·ψ；併成 û + i·v̂ = (kx + i·ky)·ψ
      for (let a = 0, i = 0; a < nx; a++) for (let b = 0; b < ny; b++, i++) {
        const r = re[i], s = im[i];
        re[i] = kx[a] * r - ky[b] * s; im[i] = kx[a] * s + ky[b] * r;
      }
      this.fft.inverse(re, im);
      let sum = 0;
      for (let i = 0; i < size; i++) sum += re[i] * re[i] + im[i] * im[i];
      const k = 1 / Math.sqrt(sum / size);
      for (let i = 0; i < size; i++) { re[i] *= k; im[i] *= k; }
      return [re, im];
    }

    reset() {
      const { nx, ny, u, v } = this, speed = this.speed * this.scale;
      const [nu, nv] = this.noiseVelocity(this.seed + (this.state === 0 ? 7919 : 0));
      if (this.state === 0) {
        const e = speed * P.INITIAL_PERTURBATION;
        for (let y = 0, i = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) {
          const ax = (TAU * x) / nx, ay = (TAU * y) / ny;
          u[i] = speed * Math.sin(ax) * Math.cos(ay) + e * nu[i];
          v[i] = -speed * Math.cos(ax) * Math.sin(ay) + e * nv[i];
        }
      } else {
        const k = speed / Math.SQRT2;
        for (let i = 0; i < u.length; i++) { u[i] = k * nu[i]; v[i] = k * nv[i]; }
      }
      this.dye.fill(0);
      const s = this.scale;
      this._spot(20 * s, 24 * s, 7 * s, (i, g) => { this.dye[i] += g; });
      this._spot(44 * s, 40 * s, 7 * s, (i, g) => { this.dye[i] += g; });
      for (let i = 0; i < this.size; i++) {
        this.dye[i] = Math.min(1, this.dye[i]);
        this.hueMass[i] = 0.5 * this.dye[i];
      }
      this.pressure.fill(0); this._pr.fill(0); this._pi.fill(0);
      this._pressureStale = false;
    }

    // 週期高斯筆刷。高斯可分離，先算兩條一維再相乘。
    _spot(cx, cy, radius, each) {
      const { nx, ny, _bx, _by } = this, k = 1 / (2 * radius * radius);
      const mod = (a, n) => ((a % n) + n) % n;
      for (let x = 0; x < nx; x++) { const d = mod(x - cx + nx / 2, nx) - nx / 2; _bx[x] = Math.exp(-d * d * k); }
      for (let y = 0; y < ny; y++) { const d = mod(y - cy + ny / 2, ny) - ny / 2; _by[y] = Math.exp(-d * d * k); }
      for (let y = 0; y < ny; y++) {
        const b = _by[y];
        if (b < 1e-12) continue;
        for (let x = 0, i = y * nx; x < nx; x++, i++) each(i, b * _bx[x]);
      }
    }

    inject(x, y, dragX, dragY, push, hue, radius = P.BRUSH_RADIUS * this.scale, strength = P.DYE_STRENGTH) {
      const { u, v, dye, hueMass } = this, F = P.MOUSE_FORCE, M = this.maxSpeed * this.scale;
      this._spot(x, y, radius, (i, g) => {
        if (push) { u[i] += F * dragX * g; v[i] += F * dragY * g; }
        const amount = strength * g, total = dye[i] + amount;
        if (total > 1e-12) {
          const h = (hueMass[i] + amount * hue) / total;
          dye[i] = Math.min(total, 1);
          hueMass[i] = h * dye[i];
        }
      });
      if (push) this._clamp(u, v, M); // 跟 main.py 一樣，對整個場限速
    }

    _clamp(u, v, M) {
      for (let i = 0; i < u.length; i++) {
        if (u[i] > M) u[i] = M; else if (u[i] < -M) u[i] = -M;
        if (v[i] > M) v[i] = M; else if (v[i] < -M) v[i] = -M;
      }
    }

    // exp(−ν k² dt) 可以拆成 x、y 兩個一維表
    _decay(rate) {
      if (this._decayRate !== rate) {
        this._decayRate = rate;
        this._dx = this.fkx.map((k) => Math.exp(-rate * k * k));
        this._dy = this.fky.map((k) => Math.exp(-rate * k * k));
      }
    }

    sample(field, x, y) {
      const { nx, ny } = this;
      const fx = Math.floor(x), fy = Math.floor(y), wx = x - fx, wy = y - fy;
      const x0 = ((fx % nx) + nx) % nx, y0 = ((fy % ny) + ny) % ny;
      const x1 = x0 + 1 === nx ? 0 : x0 + 1, y1 = y0 + 1 === ny ? 0 : y0 + 1;
      return (field[y0 * nx + x0] * (1 - wx) + field[y0 * nx + x1] * wx) * (1 - wy)
        + (field[y1 * nx + x0] * (1 - wx) + field[y1 * nx + x1] * wx) * wy;
    }

    // 一次搬兩個場，共用同一組取樣位置
    _advect(f, g, u, v, dt, outF, outG, k) {
      const { nx, ny } = this;
      for (let y = 0, i = 0; y < ny; y++) for (let x = 0; x < nx; x++, i++) {
        const X = x - dt * u[i], Y = y - dt * v[i];
        const fx = Math.floor(X), fy = Math.floor(Y), wx = X - fx, wy = Y - fy;
        let x0 = fx % nx, y0 = fy % ny;
        if (x0 < 0) x0 += nx;
        if (y0 < 0) y0 += ny;
        const x1 = x0 + 1 === nx ? 0 : x0 + 1, r0 = y0 * nx, r1 = (y0 + 1 === ny ? 0 : y0 + 1) * nx;
        const a = (1 - wx) * (1 - wy), b = wx * (1 - wy), c = (1 - wx) * wy, d = wx * wy;
        outF[i] = k * (f[r0 + x0] * a + f[r0 + x1] * b + f[r1 + x0] * c + f[r1 + x1] * d);
        outG[i] = k * (g[r0 + x0] * a + g[r0 + x1] * b + g[r1 + x0] * c + g[r1 + x1] * d);
      }
    }

    step(dt = P.SIM_DT) {
      const { nx, ny, terms, _a: re, _b: im, _pr, _pi, kx, ky } = this;
      if (terms.advection) this._advect(this.u, this.v, this.u, this.v, dt, re, im, 1);
      else { re.set(this.u); im.set(this.v); }

      this.fft.forward(re, im);
      this._decay(terms.viscosity ? this.viscosity * this.scale * this.scale * dt : 0);
      const { _dx, _dy } = this;
      const hr = this.u, hi = this.v; // 借來放結果，反轉換後就是新的速度
      for (let a = 0, i = 0; a < nx; a++) {
        const ma = a === 0 ? 0 : nx - a;
        for (let b = 0; b < ny; b++, i++) {
          const j = ma * ny + (b === 0 ? 0 : ny - b);
          const decay = 0.5 * _dx[a] * _dy[b];
          // 從 û + i·v̂ 拆回兩個實數場的頻譜
          let ur = decay * (re[i] + re[j]), ui = decay * (im[i] - im[j]);
          let vr = decay * (im[i] + im[j]), vi = decay * (re[j] - re[i]);
          const k2 = kx[a] * kx[a] + ky[b] * ky[b];
          if (terms.pressure && k2 > 0) {
            const dr = (kx[a] * ur + ky[b] * vr) / k2, di = (kx[a] * ui + ky[b] * vi) / k2;
            _pr[i] = di / dt; _pi[i] = -dr / dt;
            ur -= kx[a] * dr; ui -= kx[a] * di;
            vr -= ky[b] * dr; vi -= ky[b] * di;
          } else { _pr[i] = 0; _pi[i] = 0; }
          hr[i] = ur - vi; hi[i] = ui + vr;
        }
      }
      this.fft.inverse(hr, hi);
      if (!terms.pressure) { // 沒有投影時速度可能一路長大
        this._clamp(hr, hi, this.maxSpeed * this.scale * 1.5);
      }
      this._pressureStale = true;
    }

    stepDye(dt = P.SIM_DT) {
      this._advect(this.dye, this.hueMass, this.u, this.v, dt, this._a, this._b, Math.exp(-this.fadeRate * dt));
      let t = this.dye; this.dye = this._a; this._a = t;
      t = this.hueMass; this.hueMass = this._b; this._b = t;
    }

    // 壓力只在要顯示時才轉回實空間
    getPressure() {
      if (this._pressureStale) {
        this.pressure.set(this._pr); this._a.set(this._pi);
        this.fft.inverse(this.pressure, this._a);
        this._pressureStale = false;
      }
      return this.pressure;
    }

    // 散度的均方根。由 Parseval 定理直接在頻譜上加總。
    divergenceRMS() {
      const { nx, ny, _a: re, _b: im, kx, ky } = this;
      re.set(this.u); im.set(this.v);
      this.fft.forward(re, im);
      let sum = 0;
      for (let a = 0, i = 0; a < nx; a++) for (let b = 0; b < ny; b++, i++) {
        const j = (a === 0 ? 0 : nx - a) * ny + (b === 0 ? 0 : ny - b);
        const dr = 0.5 * (kx[a] * (re[i] + re[j]) + ky[b] * (im[i] + im[j]));
        const di = 0.5 * (kx[a] * (im[i] - im[j]) + ky[b] * (re[j] - re[i]));
        sum += dr * dr + di * di;
      }
      return Math.sqrt(sum) / this.size;
    }

    // 中央差分，跟 main.py 的 np.roll 寫法一致
    vorticity(out = new Float64Array(this.size)) {
      const { nx, ny, u, v } = this;
      for (let y = 0, i = 0; y < ny; y++) {
        const up = (y + 1 === ny ? 0 : y + 1) * nx, dn = (y === 0 ? ny - 1 : y - 1) * nx, row = y * nx;
        for (let x = 0; x < nx; x++, i++) {
          const r = x + 1 === nx ? 0 : x + 1, l = x === 0 ? nx - 1 : x - 1;
          out[i] = (v[row + r] - v[row + l] - u[up + x] + u[dn + x]) / 2;
        }
      }
      return out;
    }

    rms() {
      let s = 0;
      for (let i = 0; i < this.size; i++) s += this.u[i] * this.u[i] + this.v[i] * this.v[i];
      return Math.sqrt(s / this.size);
    }
  }

  // 筆刷色相：4 秒一輪
  const brushHue = (seconds) => 0.5 + 0.5 * Math.sin((TAU * seconds) / P.DYE_COLOR_PERIOD);

  // 由直方圖估第 q 百分位數，免去每格排序
  const bins = new Uint32Array(2048);
  function percentile(values, q, signed) {
    let max = 0;
    for (let i = 0; i < values.length; i++) { const a = signed ? Math.abs(values[i]) : values[i]; if (a > max) max = a; }
    if (max === 0) return 0;
    bins.fill(0);
    const k = 2047 / max;
    for (let i = 0; i < values.length; i++) bins[((signed ? Math.abs(values[i]) : values[i]) * k) | 0]++;
    let need = values.length * (1 - q), b = 2047;
    for (; b > 0; b--) { need -= bins[b]; if (need <= 0) break; }
    return (b + 0.5) / k;
  }

  // 把暖機切成小段，塞進瀏覽器的空檔，不卡住畫面
  function warm(count, fn) {
    return new Promise((done) => {
      const idle = root.requestIdleCallback || ((f) => setTimeout(f, 16));
      (function chunk() {
        const end = performance.now() + 7;
        while (count > 0 && performance.now() < end) { fn(); count--; }
        if (count > 0) idle(chunk, { timeout: 120 }); else done();
      })();
    });
  }

  const Flow = { P, FFT, FFT2, Fluid, brushHue, percentile, rng, warm };
  if (typeof module !== 'undefined' && module.exports) module.exports = Flow;
  else root.Flow = Flow;
})(typeof window === 'undefined' ? globalThis : window);
