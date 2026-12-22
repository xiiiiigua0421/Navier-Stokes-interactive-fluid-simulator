/* 墨流渲染。
   速度場由 solver.js 在 CPU 上算好，這裡只負責把墨搬走並畫出來。
   每一點存的是「這滴墨什麼時候落下」，畫面再把時間切成一圈圈平塗的色帶，
   所以離字越遠的顏色越舊。 */
(function () {
  'use strict';
  const { Fluid } = window.Flow;

  const VERT = `#version 300 es
  out vec2 uv;
  void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = p; gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

  const HEAD = `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 uv; out vec4 o;`;

  // 往回追一步（一階）
  const BACK = `${HEAD}
  uniform sampler2D ink, vel; uniform vec2 toUV;
  void main(){ o = texture(ink, uv - toUV * texture(vel, uv).xy); }`;

  // MacCormack 修正，再疊上字、筆刷、滴墨
  const CORRECT = `${HEAD}
  uniform sampler2D ink, ahead, vel, mask; uniform vec2 toUV, texel, span;
  uniform vec4 maskBox, brush; uniform vec3 brushInk; uniform float now, maskRate;
  vec2 wrap(vec2 d){ return d - round(d); }
  float seg(vec2 p, vec2 a, vec2 b){
    vec2 pa = wrap(p - a) * span, ba = wrap(b - a) * span;
    return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0., 1.));
  }
  void main(){
    vec2 v = toUV * texture(vel, uv).xy, back = uv - v;
    float guess = texture(ahead, uv).r;
    float fixedInk = guess + .5 * (texture(ink, uv).r - texture(ahead, uv + v).r);
    vec2 c = (floor(back / texel - .5) + .5) * texel;
    float a = texture(ink, c).r, b = texture(ink, c + vec2(texel.x, 0.)).r;
    float d = texture(ink, c + vec2(0., texel.y)).r, e = texture(ink, c + texel).r;
    float t = clamp(fixedInk, min(min(a, b), min(d, e)), max(max(a, b), max(d, e)));
    if (maskRate > 0.) {
      vec2 m = (uv - maskBox.xy) / maskBox.zw;
      if (all(greaterThan(m, vec2(0.))) && all(lessThan(m, vec2(1.))))
        t = mix(t, now, texture(mask, m).r * maskRate);
    }
    if (brushInk.z > 0.) t = mix(t, now + brushInk.x, brushInk.y * smoothstep(brushInk.z, brushInk.z * .8, seg(uv, brush.xy, brush.zw)));
    o = vec4(t, 0., 0., 1.);
  }`;

  // 滴墨：新墨佔掉一塊面積，周圍的墨等面積往外讓
  const DROP = `${HEAD}
  uniform sampler2D ink; uniform vec2 at, span; uniform float r0, r1, now;
  void main(){
    vec2 d = uv - at; d -= round(d); d *= span;
    float l2 = dot(d, d), grow = r1 * r1 - r0 * r0;
    if (l2 < grow) { o = vec4(now, 0., 0., 1.); return; }
    o = texture(ink, at + d * sqrt(1. - grow / l2) / span);
  }`;

  const SHIFT = `${HEAD}
  uniform sampler2D ink; uniform float by;
  void main(){ float t = texture(ink, uv).r - by; if (t < -40.) t += 8.; o = vec4(t, 0., 0., 1.); }`;

  const SEED = `${HEAD}
  uniform vec2 span; uniform float seed;
  void main(){
    vec2 p = uv * 6.2831853;
    float w = sin(p.x + seed) * .8 + sin(p.y * 2. + p.x + seed * 2.) * .5 + cos(p.x * 2. - p.y + seed) * .45;
    o = vec4(-9. + w * 2.6 + sin(p.y + w) * 3., 0., 0., 1.);
  }`;

  const SHOW = `${HEAD}
  uniform sampler2D ink; uniform vec2 inkSize, offset, window_; uniform vec3 pal[8]; uniform vec3 vein, mean;
  uniform float veinWidth, now;
  // 三次 B-spline，四次雙線性取樣
  float soft(vec2 p){
    p = p * inkSize - .5; vec2 f = fract(p); p -= f;
    vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6.;
    vec2 w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
    vec2 g0 = w0 + w1, g1 = w2 + w3;
    vec2 a = (p + w1 / g0 - .5) / inkSize, b = (p + w3 / g1 + 1.5) / inkSize;
    return g0.y * (g0.x * texture(ink, a).r + g1.x * texture(ink, vec2(b.x, a.y)).r)
         + g1.y * (g0.x * texture(ink, vec2(a.x, b.y)).r + g1.x * texture(ink, b).r);
  }
  vec3 band(float k){ return pal[int(mod(k, 8.))]; }
  void main(){
    float t = soft(offset + uv * window_), w = max(fwidth(t), 1e-5);
    float k = floor(t), f = t - k, e = min(w * .75, .5);
    vec3 c = mix(band(k), band(k + 1.), smoothstep(1. - e, 1., f) * .5);
    c = mix(c, band(k - 1.), (1. - smoothstep(0., e, f)) * .5);
    // 每八條色帶夾一道墨線，流得慢的地方線就粗
    float v = abs(mod(t + .5, 8.) - .5);
    // 剛落下的墨先不畫線，免得貼著同色的字把字形糊掉
    float line = (1. - smoothstep(veinWidth - e * .7, veinWidth + e * .7, v)) * step(w, .6);
    c = mix(c, vein, line * smoothstep(.55, .8, now - t));
    c = mix(c, mean, smoothstep(.55, 1.6, w));
    o = vec4(c, 1.);
  }`;

  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

  function program(gl, frag) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', '');
      at[name] = gl.getUniformLocation(p, name);
    }
    return { p, at };
  }

  // 挑一組能蓋滿畫面的網格：短邊固定 ny，長邊照比例湊到 2、3 的乘積
  function gridFor(w, h, ny) {
    const sizes = [32, 48, 64, 96, 128, 192, 256, 384];
    if (w >= h) return [sizes.find((s) => s >= (ny * w) / h - 1) || 384, ny];
    return [ny, sizes.find((s) => s >= (ny * h) / w - 1) || 384];
  }

  class Water {
    constructor(canvas, { palette, vein, cells = 96, detail = 6, speed = 13, veinWidth = 0.09, bandsPerSecond = 0.55, seed = 7 }) {
      const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('no webgl2');
      const full = gl.getExtension('EXT_color_buffer_float') && gl.getExtension('OES_texture_float_linear');
      if (!full && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('no float target');
      Object.assign(this, { canvas, gl, cells, detail, speed, veinWidth, bandsPerSecond, seed });
      this.inkFormat = full ? [gl.R32F, gl.RED, gl.FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
      this.palette = palette.map(hex); this.vein = hex(vein);
      this.mean = [0, 1, 2].map((c) => this.palette.reduce((s, p) => s + p[c], 0) / 8);
      this.prog = Object.fromEntries(Object.entries({ BACK, CORRECT, DROP, SHIFT, SEED, SHOW }).map(([k, f]) => [k, program(gl, f)]));
      gl.bindVertexArray(gl.createVertexArray());
      this.now = 0; this.drops = []; this.mask = null; this.brush = null;
      this.lost = false;
      canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    }

    texture(w, h, [internal, format, type], data = null) {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    }

    // 尺寸變了才重建水盆；同樣比例只改畫布
    resize(cssW, cssH, dpr) {
      const gl = this.gl;
      this.cssW = cssW; this.cssH = cssH;
      this.canvas.width = Math.round(cssW * dpr); this.canvas.height = Math.round(cssH * dpr);
      const [nx, ny] = gridFor(cssW, cssH, this.cells);
      if (!this.fluid || nx !== this.fluid.nx || ny !== this.fluid.ny) {
        this.fluid = new Fluid({ nx, ny, state: 1, seed: this.seed });
        this.fluid.scale = 1; // 這裡的單位就是格，不跟 128 格換算
        this.drive = [1, 2, 3].map((k) => this.fluid.noiseVelocity(this.seed + 31 * k));
        const k = this.speed / this.fluid.rms();
        for (let i = 0; i < this.fluid.size; i++) { this.fluid.u[i] *= k; this.fluid.v[i] *= k; }
        if (this.ink) for (const t of this.ink) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
        const iw = nx * this.detail, ih = ny * this.detail;
        this.inkSize = [iw, ih];
        this.ink = [0, 1, 2].map(() => {
          const tex = this.texture(iw, ih, this.inkFormat), fbo = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          return { tex, fbo };
        });
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('float target refused');
        if (this.velTex) gl.deleteTexture(this.velTex);
        this.velTex = this.texture(nx, ny, [gl.RG16F, gl.RG, gl.FLOAT]);
        this.velData = new Float32Array(nx * ny * 2);
        this.pass('SEED', 0, () => { this.u2('span', nx, ny); this.u1('seed', this.seed); });
        this.now = 0;
      }
      // 「蓋滿」：一格在螢幕上是幾個 CSS 像素
      this.cell = Math.max(cssW / this.fluid.nx, cssH / this.fluid.ny);
      this.window = [cssW / this.cell / this.fluid.nx, cssH / this.cell / this.fluid.ny];
      this.offset = [(1 - this.window[0]) / 2, (1 - this.window[1]) / 2];
    }

    toUV(x, y) { return [this.offset[0] + (x / this.cssW) * this.window[0], this.offset[1] + (y / this.cssH) * this.window[1]]; }
    toGrid(x, y) { const [a, b] = this.toUV(x, y); return [a * this.fluid.nx - 0.5, b * this.fluid.ny - 0.5]; }

    u1(n, a) { this.gl.uniform1f(this.cur.at[n], a); }
    u2(n, a, b) { this.gl.uniform2f(this.cur.at[n], a, b); }
    bind(n, unit, tex) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(this.cur.at[n], unit);
    }
    pass(name, target, set) {
      const gl = this.gl; this.cur = this.prog[name];
      gl.useProgram(this.cur.p);
      if (target === null) { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.canvas.width, this.canvas.height); }
      else { gl.bindFramebuffer(gl.FRAMEBUFFER, this.ink[target].fbo); gl.viewport(0, 0, ...this.inkSize); }
      set();
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    swap(a, b) { const t = this.ink[a]; this.ink[a] = this.ink[b]; this.ink[b] = t; }

    // 會一直出墨的形狀（標題的字）。source 是白底透明的畫布，box 以 CSS 像素給位置。
    setMask(source) {
      const gl = this.gl;
      if (this.maskTex) gl.deleteTexture(this.maskTex);
      this.maskTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
        gl.texParameteri(gl.TEXTURE_2D, k, v);
    }

    drop(x, y, radius) { this.drops.push({ at: this.toUV(x, y), r: 0, to: radius / this.cell, ink: this.now + 1 + ((Math.random() * 7) | 0) }); }

    // 推水：從 (x,y) 拖了 (dx,dy)，單位 CSS 像素
    push(x, y, dx, dy, { radius = 26, ink = 3, force = 1 } = {}) {
      const [gx, gy] = this.toGrid(x, y), M = this.speed * 6;
      const a = Math.max(-9, Math.min(9, dx / this.cell)), b = Math.max(-9, Math.min(9, dy / this.cell));
      const f = this.fluid, keep = f.maxSpeed; f.maxSpeed = M;
      f.inject(gx, gy, a * force, b * force, true, 0, Math.max(1.6, radius / this.cell), 0);
      f.maxSpeed = keep;
      const from = this.toUV(x - dx, y - dy), to = this.toUV(x, y);
      this.brush = this.brush ? { ...this.brush, to } : { from, to, radius: radius / this.cell, ink };
    }

    step(dt, { drive = 1, hold = 1 } = {}) {
      if (this.lost) return;
      const gl = this.gl, f = this.fluid;
      this.time = (this.time || 0) + dt;
      // 緩慢變化的外力，加上把平均速度拉回設定值
      if (drive) {
        const s = this.time * 0.11;
        for (let k = 0; k < 3; k++) {
          const w = Math.sin(s * (1 + k * 0.37) + k * 2.1) * this.speed * 0.35 * dt * drive, [du, dv] = this.drive[k];
          for (let i = 0; i < f.size; i++) { f.u[i] += w * du[i]; f.v[i] += w * dv[i]; }
        }
      }
      if (hold) {
        const rms = f.rms(), g = 1 + Math.max(-0.5, Math.min(0.5, this.speed / Math.max(rms, 1e-6) - 1)) * dt * 0.9 * hold;
        for (let i = 0; i < f.size; i++) { f.u[i] *= g; f.v[i] *= g; }
      }
      f.step(dt);

      for (let i = 0, j = 0; i < f.size; i++) { this.velData[j++] = f.u[i]; this.velData[j++] = f.v[i]; }
      gl.bindTexture(gl.TEXTURE_2D, this.velTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, f.nx, f.ny, gl.RG, gl.FLOAT, this.velData);

      this.now += dt * this.bandsPerSecond;
      const toUV = [dt / f.nx, dt / f.ny];
      this.pass('BACK', 1, () => { this.bind('ink', 0, this.ink[0].tex); this.bind('vel', 1, this.velTex); this.u2('toUV', ...toUV); });
      this.pass('CORRECT', 2, () => {
        this.bind('ink', 0, this.ink[0].tex); this.bind('ahead', 1, this.ink[1].tex); this.bind('vel', 2, this.velTex);
        this.bind('mask', 3, this.maskTex || this.velTex);
        this.u2('toUV', ...toUV); this.u2('texel', 1 / this.inkSize[0], 1 / this.inkSize[1]); this.u2('span', f.nx, f.ny);
        this.u1('now', this.now);
        const m = this.maskTex && this.mask;
        this.u1('maskRate', m ? m.rate : 0);
        if (m) {
          const a = this.toUV(m.x, m.y), b = this.toUV(m.x + m.w, m.y + m.h);
          gl.uniform4f(this.cur.at.maskBox, a[0], a[1], b[0] - a[0], b[1] - a[1]);
        }
        const b = this.brush;
        if (b) { gl.uniform4f(this.cur.at.brush, ...b.from, ...b.to); gl.uniform3f(this.cur.at.brushInk, b.ink, 0.9, b.radius); }
        else gl.uniform3f(this.cur.at.brushInk, 0, 0, 0);
      });
      this.brush = null;
      this.swap(0, 2);

      for (const d of this.drops) {
        const next = d.r + (d.to - d.r) * Math.min(1, dt * 7) + d.to * 0.004;
        this.pass('DROP', 1, () => {
          this.bind('ink', 0, this.ink[0].tex); this.u2('at', ...d.at); this.u2('span', f.nx, f.ny);
          this.u1('r0', d.r); this.u1('r1', next); this.u1('now', d.ink);
        });
        this.swap(0, 1);
        d.r = next;
      }
      this.drops = this.drops.filter((d) => d.r < d.to);

      if (this.now > 8) {
        this.pass('SHIFT', 1, () => { this.bind('ink', 0, this.ink[0].tex); this.u1('by', 8); });
        this.swap(0, 1); this.now -= 8;
        for (const d of this.drops) d.ink -= 8;
      }
    }

    draw() {
      if (this.lost) return;
      this.pass('SHOW', null, () => {
        const gl = this.gl, at = this.cur.at;
        this.bind('ink', 0, this.ink[0].tex); this.u2('inkSize', ...this.inkSize);
        // 畫布的 y 朝上，水盆的 y 朝下
        this.u2('offset', this.offset[0], this.offset[1] + this.window[1]); this.u2('window_', this.window[0], -this.window[1]);
        gl.uniform3fv(at.pal, this.palette.flat()); gl.uniform3fv(at.vein, this.vein); gl.uniform3fv(at.mean, this.mean);
        this.u1('veinWidth', this.veinWidth); this.u1('now', this.now);
      });
    }
  }

  window.Flow.Water = Water;
})();
