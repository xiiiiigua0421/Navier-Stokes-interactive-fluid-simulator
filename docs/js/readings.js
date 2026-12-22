/* 四種讀法：同一個流場切成四條，各用一種上色。拉動的只有邊界，水流本身不動。 */
(function () {
  'use strict';
  const { Fluid, brushHue, percentile, P } = window.Flow;

  const TEXT = [
    ['速度大小', '黑色幾乎不動，由藍轉綠，再到粉的地方流得最快。', (s) => `0 到 ${s.speed.toFixed(1)} 格/秒`],
    ['相對壓力', '藍是低壓，粉是高壓。渦流的中心通常是藍的。', (s) => `±${s.pressure.toFixed(1)}`],
    ['渦度', '粉的順時針轉，青的逆時針轉，越亮轉得越急。', (s) => `±${s.curl.toFixed(2)} /秒`],
    ['染料濃度', '染料只跟著水走，推不動水。花紋是水流過的痕跡。', () => '0 到 1'],
  ];

  const VERT = `#version 300 es
  out vec2 uv; void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); uv = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;
  const FRAG = `#version 300 es
  precision highp float; precision highp sampler2D;
  in vec2 uv; out vec4 o;
  uniform sampler2D flow, dye; uniform vec2 size, offset, span; uniform vec3 cut; uniform bool rows;
  uniform vec3 scale, ramp[20], gapInk; uniform float gap;
  vec4 soft(sampler2D s, vec2 p){
    p = p * size - .5; vec2 f = fract(p); p -= f;
    vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
    vec2 g0 = w0 + w1, g1 = w2 + w3, a = (p + w1 / g0 - .5) / size, b = (p + w3 / g1 + 1.5) / size;
    return g0.y * (g0.x * texture(s, a) + g1.x * texture(s, vec2(b.x, a.y))) + g1.y * (g0.x * texture(s, vec2(a.x, b.y)) + g1.x * texture(s, b));
  }
  vec3 pick(int mode, float t){ t = clamp(t, 0., 1.) * 4.; int k = min(int(t), 3); return mix(ramp[mode * 5 + k], ramp[mode * 5 + k + 1], t - float(k)); }
  void main(){
    float x = rows ? uv.y : uv.x;
    int m = x < cut.x ? 0 : x < cut.y ? 1 : x < cut.z ? 2 : 3;
    vec2 p = offset + uv * span; vec3 c;
    if (m == 3) { vec2 d = soft(dye, p).rg; c = pick(3, d.r > 1e-5 ? d.g / d.r : .5) * clamp(d.r * 1.8, 0., 1.); }
    else {
      vec4 q = soft(flow, p);
      c = pick(m, m == 0 ? length(q.xy) / scale.x : .5 + .5 * (m == 1 ? q.z / scale.y : q.w / scale.z));
    }
    vec3 g = abs(x - cut);
    if (min(g.x, min(g.y, g.z)) < gap) c = gapInk;
    o = vec4(c, 1.);
  }`;

  window.Flow.mountReadings = function () {
    const canvas = document.getElementById('strips'), box = document.getElementById('reading-keys');
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
    if (!gl) throw new Error('no webgl2');
    gl.getExtension('OES_texture_float_linear');

    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h);
      if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h));
      gl.attachShader(p, h);
    }
    gl.linkProgram(p); gl.useProgram(p); gl.bindVertexArray(gl.createVertexArray());
    const at = (n) => gl.getUniformLocation(p, n), U = {};
    for (const n of ['flow', 'dye', 'size', 'offset', 'span', 'cut', 'rows', 'scale', 'ramp', 'gapInk', 'gap']) U[n] = at(n);
    gl.uniform3fv(U.ramp, window.Flow.RAMPS.flat(2).map((v) => v / 255));
    gl.uniform3f(U.gapInk, 24 / 255, 42 / 255, 60 / 255);
    gl.uniform1i(U.flow, 0); gl.uniform1i(U.dye, 1);

    let f, tex, flow, dye, boats, curl, speed, clock = 0;
    const scales = { speed: 1, pressure: 1, curl: 1 };
    const cut = { a: 0.25, b: 0.5, c: 0.75 };
    let rows = false, wide = -1;

    function build(nx, ny) {
      f = new Fluid({ nx, ny, state: 1, seed: 21 });
      curl = new Float64Array(f.size); speed = new Float64Array(f.size);
      flow = new Float32Array(f.size * 4); dye = new Float32Array(f.size * 2);
      f.fadeRate = 0.1;
      if (tex) tex.forEach((t) => gl.deleteTexture(t));
      tex = [[gl.RGBA16F, gl.RGBA], [gl.RG16F, gl.RG]].map(([i, fm]) => {
        const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, i, nx, ny, 0, fm, gl.FLOAT, null);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        return t;
      });
      // 看不見的小船，只負責一直補染料和推水
      boats = Array.from({ length: Math.round(f.size / 3600) }, (_, i) => ({ x: (nx * (i * 0.618)) % nx, y: (ny * (i * 0.382 + 0.2)) % ny, a: i * 2.4, p: i * 0.9 }));
      for (let i = 0; i < 6; i++) step(1 / 24);
      window.Flow.warm(90, () => step(1 / 24)).then(draw);
    }

    function step(dt) {
      clock += dt;
      for (const b of boats) {
        b.a += Math.sin(clock * 0.8 + b.p * 3) * 1.8 * dt;
        const s = 26, dx = Math.cos(b.a) * s * dt, dy = Math.sin(b.a) * s * dt;
        b.x += dx + f.sample(f.u, b.x, b.y) * dt; b.y += dy + f.sample(f.v, b.x, b.y) * dt;
        f.inject(b.x, b.y, dx, dy, true, brushHue(clock + b.p), 2.4, 0.35);
      }
      f.step(dt); f.stepDye(dt);
    }

    function draw() {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
      if (!w || !h) return;
      const W = Math.round(w * dpr), H = Math.round(h * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      rows = matchMedia('(max-width: 640px)').matches;
      const want = rows ? [64, 192] : w / h > 2.7 ? [384, 128] : [256, 128];
      if (!f || f.nx !== want[0] || f.ny !== want[1]) build(...want);
      const pr = f.getPressure(); f.vorticity(curl);
      for (let i = 0, a = 0, b = 0; i < f.size; i++) {
        speed[i] = Math.hypot(f.u[i], f.v[i]);
        flow[a++] = f.u[i]; flow[a++] = f.v[i]; flow[a++] = pr[i]; flow[a++] = curl[i];
        dye[b++] = f.dye[i]; dye[b++] = f.hueMass[i];
      }
      const ease = (k, v) => { scales[k] += (v - scales[k]) * (scales[k] === 1 ? 1 : 0.1); };
      ease('speed', Math.max(1, percentile(speed, 0.98))); ease('pressure', Math.max(0.1, percentile(pr, 0.98, true))); ease('curl', Math.max(0.05, percentile(curl, 0.98, true)));
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex[0]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, f.nx, f.ny, gl.RGBA, gl.FLOAT, flow);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex[1]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, f.nx, f.ny, gl.RG, gl.FLOAT, dye);
      const cell = Math.max(w / f.nx, h / f.ny), sx = w / cell / f.nx, sy = h / cell / f.ny;
      gl.viewport(0, 0, W, H);
      gl.uniform2f(U.size, f.nx, f.ny); gl.uniform2f(U.offset, (1 - sx) / 2, (1 - sy) / 2); gl.uniform2f(U.span, sx, sy);
      gl.uniform3f(U.cut, cut.a, cut.b, cut.c); gl.uniform1i(U.rows, rows ? 1 : 0);
      gl.uniform3f(U.scale, scales.speed, scales.pressure, scales.curl);
      gl.uniform1f(U.gap, 2 / (rows ? h : w));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    box.innerHTML = TEXT.map(([t, d], i) => `<button type="button" class="reading" aria-pressed="false" data-i="${i}"><b>${t}</b><span>${d}</span><small></small></button>`).join('');
    const buttons = [...box.children];
    const place = () => {
      const t = [cut.a, cut.b - cut.a, cut.c - cut.b, 1 - cut.c].map((v) => `minmax(0, ${v.toFixed(4)}fr)`).join(' ');
      box.style.gridTemplateColumns = matchMedia('(max-width: 640px)').matches ? '' : t;
      box.style.gridTemplateRows = matchMedia('(max-width: 640px)').matches ? t : '';
    };
    const quiet = matchMedia('(prefers-reduced-motion: reduce)');
    function go(to, duration = 900) {
      const A = window.anime;
      if (!A || quiet.matches) { Object.assign(cut, to); place(); draw(); return; }
      A.animate(cut, { ...to, duration, ease: 'inOutQuart', onUpdate: () => { place(); draw(); } });
    }
    function open(i) {
      wide = wide === i ? -1 : i;
      buttons.forEach((b, k) => b.setAttribute('aria-pressed', k === wide));
      const small = matchMedia('(max-width: 640px)').matches ? 0.2 : 0.17;
      const w = [0, 1, 2, 3].map((k) => (wide < 0 ? 0.25 : k === wide ? 1 - 3 * small : small));
      go({ a: w[0], b: w[0] + w[1], c: w[0] + w[1] + w[2] });
    }
    box.addEventListener('click', (e) => { const b = e.target.closest('.reading'); if (b) open(+b.dataset.i); });
    canvas.addEventListener('click', (e) => {
      const r = canvas.getBoundingClientRect(), x = rows ? (e.clientY - r.top) / r.height : (e.clientX - r.left) / r.width;
      open(x < cut.a ? 0 : x < cut.b ? 1 : x < cut.c ? 2 : 3);
    });

    const say = () => buttons.forEach((b, i) => { b.lastElementChild.textContent = TEXT[i][2](scales); });
    place(); draw(); say();
    addEventListener('resize', () => { place(); draw(); });
    let t = 0;
    return {
      el: canvas,
      frame(dt) { step(Math.min(dt, 1 / 30)); draw(); if ((t += dt) > 0.4) { t = 0; say(); } },
      // 第一次捲到時，從整片速度場切開成四條
      enter() { if (window.anime && !quiet.matches) { Object.assign(cut, { a: 1, b: 1, c: 1 }); place(); go({ a: 0.25, b: 0.5, c: 0.75 }, 1300); } },
    };
  };
})();
