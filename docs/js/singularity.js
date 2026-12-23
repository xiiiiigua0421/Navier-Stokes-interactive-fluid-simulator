/* 三維的漩渦被越拉越快，在有限時間內拉出奇點。
 *
 * 這是三維 Navier–Stokes 的精確解（Burgers 漩渦加上隨時間變化的應變）：
 *   u_r = −α r/2,  u_z = α z,  u_θ = Γ/(2πr) · (1 − e^{−r²/δ²}),  dδ²/dt = 4ν − α δ²
 * 令 a = α δ² / 4ν，也就是「拉伸是黏性的幾倍」，上式變成 dδ²/dt = 4ν (1 − a)：
 *   a < 1 漩渦越散越寬，a = 1 剛好打平，a > 1 時 δ 在 T = δ₀² / 4ν(a−1) 歸零，渦度衝到無限大。
 * 緞帶是墨從外圈一路被帶進來的軌跡，形狀完全由上面的速度場決定。 */
(function () {
  'use strict';

  const NU = 1e-6, GAMMA = 3e-4, D0 = 0.01;          // 水的黏性 m²/s、環量 m²/s、一開始的渦核半徑 m
  const SPIN = GAMMA / (8 * Math.PI * NU);           // 渦核每過一個 δ²/4ν 轉幾弧度
  const END = 1.5e-10;                               // 渦核半徑小到這裡就停，寬度等於一個水分子
  const ROWS = 272, DX = 0.0125, SEGS = 84;          // 緞帶的網格：沿著流線 × 繞一圈
  const R_OUT = 5.4, X_OUT = Math.log(R_OUT);
  const FOLLOW = 0.7;                                // 渦核縮到畫面單位的 0.7 倍後，鏡頭開始跟著放大
  const TOP = 4.5;                                   // 畫面上緣的高度
  const SHEETS = [                                   // 三層墨：從哪個半徑進來、升到畫面上緣時多細、幾條
    { from: 5.4, throat: 1.02, arms: 15 },
    { from: 2.9, throat: 0.56, arms: 9 },
    { from: 1.5, throat: 0.27, arms: 5 },
  ];
  const X_FROM = SHEETS.map((s) => Math.log(s.from));

  const VERT = `#version 300 es
  precision highp float;
  uniform highp sampler2D rows;
  uniform vec4 view;        // 中心 x、中心 y（NDC）、縮放 x、縮放 y
  uniform vec4 cam;         // sin 俯角、cos 俯角、鏡頭距離、轉角
  uniform float head, side, sheet, start;
  out vec3 vN; out vec3 vP; out float vAng, vPhi, vS, vX, vZ;
  vec4 A(float i) { return texelFetch(rows, ivec2(int(mod(head - i + ${ROWS}.0, ${ROWS}.0)), 0), 0); }
  float H(float i) { return texelFetch(rows, ivec2(int(mod(head - i + ${ROWS}.0, ${ROWS}.0)), 1), 0)[int(sheet)]; }
  void main() {
    float i = float(gl_VertexID / ${SEGS + 1}), j = float(gl_VertexID % ${SEGS + 1});
    vec4 a = A(i);
    float i0 = max(i - 1.0, 0.0), i1 = min(i + 1.0, ${ROWS - 1}.0);
    float r = exp(min(a.x, start)), z = exp(min(H(i), 4.2)), ang = j / ${SEGS}.0 * 6.2831853;
    float dr = exp(min(A(i1).x, start)) - exp(min(A(i0).x, start)) - 1e-6, dz = exp(min(H(i1), 4.2)) - exp(min(H(i0), 4.2));
    float c = cos(ang + cam.w), s = sin(ang + cam.w);
    vec3 p = vec3(r * c, side * z, r * s);
    vec3 n = normalize(vec3(dz * c, -side * dr, dz * s) + 1e-9);
    vec3 q = vec3(p.x, p.y * cam.y - p.z * cam.x, p.y * cam.x + p.z * cam.y);
    vN = vec3(n.x, n.y * cam.y - n.z * cam.x, n.y * cam.x + n.z * cam.y);
    vP = q; vAng = ang; vPhi = a.y; vS = a.z; vX = a.x; vZ = z;
    float w = (cam.z - q.z) / cam.z;
    gl_Position = vec4(q.xy * view.zw + view.xy * w, w - 0.1, w);
  }`;

  const FRAG = `#version 300 es
  precision highp float;
  in vec3 vN; in vec3 vP; in float vAng, vPhi, vS, vX, vZ;
  uniform vec4 cam;
  uniform float arms, start, sheet, grain, reach;
  uniform vec3 ink, tint[6];
  out vec4 o;
  float hash(float n) { return fract(sin(n * 127.1 + sheet * 31.7) * 43758.5453); }
  void main() {
    float u = (vAng - vPhi) / 6.2831853 * arms, arm = floor(u), id = mod(arm, arms), f = fract(u) - 0.5;
    // 每條墨有自己的長短與粗細
    float len = 0.9 + 1.1 * hash(id + 3.0), s = vS / len + hash(id) * 9.0, drop = floor(s), t = fract(s);
    float wide = 0.30 + 0.12 * hash(id + drop * 7.0) + 0.035 * sin(vS * 5.0 + id * 2.0);
    float tip = min(t, 1.0 - t) * len;                                  // 離墨跡兩端多遠
    wide *= sqrt(clamp(tip / 0.16, 0.0, 1.0)) * smoothstep(0.0, 0.45, start - vX);
    wide *= sqrt(clamp((reach - vZ) / (0.45 * reach), 0.0, 1.0));       // 窄螢幕上，到舞台邊緣就收尖
    float px = max(fwidth(u), 1e-5);
    float edge = (wide - abs(f)) / px;
    // 縮到分子大小時，連續的墨散成一顆一顆
    if (grain > 0.0) {
      float v = fract(vS * 9.0) - 0.5;
      float bead = mix(1.3, 0.5, smoothstep(0.0, 1.0, grain)) - length(vec2(f / 0.8, v));
      edge = min(edge, bead / max(fwidth(bead), 1e-5));
    }
    float cover = clamp(edge + 0.5, 0.0, 1.0) * clamp(wide / px * 3.0 - 0.1, 0.0, 1.0);
    if (cover < 0.02) discard;
    vec3 eye = normalize(vec3(0.0, 0.0, cam.z) - vP), n = normalize(vN);
    float facing = dot(n, eye);
    int k = int(mod(id + drop + sheet * 2.0, 6.0));
    vec3 col = tint[k];
    col = facing < 0.0 ? mix(col, ink, 0.13) : col;                                           // 內側與外側各一個平塗色
    float rim = min(1.6, 0.4 * wide / px);                              // 緞帶被捲得很細時，墨線跟著變細
    col = mix(ink, col, clamp((edge - rim) / max(rim * 0.75, 0.2), 0.0, 1.0));
    o = vec4(col, cover);
  }`;

  const RING_VERT = `#version 300 es
  precision highp float;
  uniform vec4 view, cam; uniform vec2 px; uniform float radius, thick, lift;
  vec4 at(float a) {
    vec3 p = vec3(radius * cos(a), lift, radius * sin(a)), q = vec3(p.x, p.y * cam.y - p.z * cam.x, p.y * cam.x + p.z * cam.y);
    float w = (cam.z - q.z) / cam.z;
    return vec4(q.xy * view.zw + view.xy * w, w - 0.102, w);
  }
  void main() {
    float a = float(gl_VertexID / 2) / 160.0 * 6.2831853, s = float(gl_VertexID % 2) * 2.0 - 1.0;
    vec4 p = at(a), b = at(a + 0.02);
    vec2 d = normalize((b.xy / b.w - p.xy / p.w) / px);
    p.xy += vec2(-d.y, d.x) * s * thick * px * p.w;
    gl_Position = p;
  }`;
  const RING_FRAG = `#version 300 es
  precision highp float; uniform vec4 color; out vec4 o; void main() { o = color; }`;

  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

  function program(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const at = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
      const name = gl.getActiveUniform(p, i).name.replace('[0]', ''); at[name] = gl.getUniformLocation(p, name);
    }
    return { p, at };
  }

  /* ---------- 流體：只有 δ 和 a，其餘都是精確解 ---------- */
  class Vortex {
    constructor() { this.rows = new Float32Array(ROWS * 8); this.reset(); }
    reset() {
      this.a = this.a ?? 2; this.lift = X_FROM.map((_, j) => this.liftFor(j)); this.lnD = 0; this.lnl = this.zoomFor(0); this.head = ROWS - 1; this.count = 0;
      for (let i = 0; i < ROWS; i++) this.put((this.head - i + ROWS) % ROWS, X_OUT - i * DX, 0, i * DX);
    }
    put(k, x, phi, s) {
      const r = this.rows; r[k * 4] = x; r[k * 4 + 1] = phi; r[k * 4 + 2] = -s;
      for (let j = 0; j < 3; j++) r[(ROWS + k) * 4 + j] = this.lift[j];
    }
    /* 墨從離中央平面多高的地方放進來，讓它升到畫面上緣時剛好收成想要的粗細。
       穩定時軌跡是 z ∝ r^−p，a ≤ 1 時 p = 2，鏡頭跟著放大時 p = 3a − 1 */
    liftFor(j) { const { from, throat } = SHEETS[j], a = this.a; return Math.log(TOP * (throat / from) ** (a > 1 ? 3 * a - 1 : 2) * Math.min(1, Math.max(a, 0.12))); }
    zoomFor(lnD) { const b = 5, x = 0.5 * lnD - Math.log(FOLLOW); return -Math.log(1 + Math.exp(-b * x)) / b; }
    get delta() { return D0 * Math.exp(0.5 * this.lnD); }
    get remaining() { return this.a > 1 ? this.delta ** 2 / (4 * NU * (this.a - 1)) : Infinity; }
    get turns() { return GAMMA / (4 * Math.PI ** 2 * this.delta ** 2); }

    /* 前進 dτ。渦核比起點細時，時間用 δ²/4ν 當單位，越接近奇點看得越慢 */
    step(dtau) {
      const D = Math.exp(this.lnD), dth = Math.min(D, 1) * dtau;
      const lnD = Math.log(Math.max(D + (1 - this.a) * dth, D * 1e-3)), lnl = this.zoomFor(lnD);
      const per = Math.abs(1 - this.a) < 1e-6 ? dth / D : (lnD - this.lnD) / (1 - this.a);   // ∫ 4ν dt / δ²，有精確值
      const mid = Math.exp(0.25 * (this.lnD + lnD) - 0.5 * (this.lnl + lnl));    // δ / 畫面單位
      for (let j = 0; j < 3; j++) this.lift[j] += (this.liftFor(j) - this.lift[j]) * Math.min(1, per);
      this.move(-0.5 * this.a * per - (lnl - this.lnl), this.a * per - (lnl - this.lnl), SPIN * per, mid);
      this.lnD = lnD; this.lnl = lnl;
    }
    move(dx, dh, spin, core) {
      const r = this.rows;
      // 這一步走到一半才進場的墨，只算進場之後的那一段
      const share = (x, j) => dx < 0 ? Math.max(0, Math.min(1, (X_FROM[j] - x) / -dx)) : x < X_FROM[j] ? 1 : 0;
      for (let k = 0; k < ROWS; k++) {
        const x = r[k * 4], q = Math.exp(x + 0.5 * dx) / core, q2 = q * q;
        r[k * 4 + 1] += spin * (q2 < 1e-4 ? 1 : -Math.expm1(-q2) / q2);
        for (let j = 0; j < 3; j++) r[(ROWS + k) * 4 + j] += dh * share(x + dx, j);
        r[k * 4] = x + dx;
      }
      // 外圈空出來的地方補上新的墨
      for (let n = 0; n < ROWS && r[this.head * 4] < X_OUT - DX; n++) {
        const x = r[this.head * 4], phi = r[this.head * 4 + 1], s = r[this.head * 4 + 2];
        this.head = (this.head + 1) % ROWS;
        this.put(this.head, x + DX, phi, -s - DX);
        for (let j = 0; j < 3; j++) r[(ROWS + this.head) * 4 + j] += dh * share(x + DX, j);
      }
    }
    /* 倒帶：鏡頭一路拉回起點，流體同時回到還沒開始拉的樣子 */
    rewind(lnD, keep) {
      const lnl = this.zoomFor(lnD), r = this.rows, outer = r[this.head * 4 + 1];
      this.move(-(lnl - this.lnl), -(lnl - this.lnl), 0, 1); this.lnD = lnD; this.lnl = lnl;
      for (let j = 0; j < 3; j++) this.lift[j] = this.liftFor(j);
      for (let k = 0; k < ROWS; k++) {
        r[k * 4 + 1] = outer + (r[k * 4 + 1] - outer) * keep;
        for (let j = 0; j < 3; j++) { const h = (ROWS + k) * 4 + j; r[h] = this.lift[j] + (r[h] - this.lift[j]) * keep; }
      }
    }
    /* 半徑 rad 的地方，最外層的墨離中央平面多高 */
    height(rad) { const i = Math.max(0, Math.min(ROWS - 1, Math.round((this.rows[this.head * 4] - Math.log(rad)) / DX))); return Math.exp(Math.min(this.rows[(ROWS + (this.head - i + ROWS) % ROWS) * 4], 3)); }
  }

  /* ---------- 數字怎麼念 ---------- */
  const sig = (x) => x >= 100 ? String(Math.round(x)) : x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toFixed(2);
  const unit = (x, list) => { for (const [size, name] of list) if (x >= size * 0.9995) return `${sig(x / size)} ${name}`; const [size, name] = list[list.length - 1]; return `${sig(x / size)} ${name}`; };
  const length = (m) => unit(m, [[1, '公尺'], [1e-2, '公分'], [1e-3, '公釐'], [1e-6, '微米'], [1e-9, '奈米']]);
  const time = (s) => s === Infinity ? '沒有奇點' : unit(s, [[60, '分鐘'], [1, '秒'], [1e-3, '毫秒'], [1e-6, '微秒'], [1e-9, '奈秒'], [1e-12, '皮秒'], [1e-15, '飛秒']]);
  const rate = (n) => n < 1 ? `${unit(1 / n, [[3600, '小時'], [60, '分鐘'], [1, '秒']])}一圈` : `每秒 ${unit(n, [[1e12, '兆圈'], [1e8, '億圈'], [1e4, '萬圈'], [1, '圈']])}`;
  const LIKE = [[2.4e-2, ''], [1.2e-2, '一元硬幣'], [3.5e-3, '一粒米'], [1.2e-3, '一粒芝麻'], [1.5e-4, '一粒砂'], [3e-5, '一根頭髮'], [4e-6, '一顆紅血球'], [4e-7, '一隻細菌'], [3e-8, '一顆病毒'], [1.2e-9, '一股 DNA'], [0, '一個水分子']];

  const SAY = {
    none: '沒有拉伸，跟二維的水一樣。黏性把漩渦越攤越寬，轉速一路往下掉。',
    weak: '拉伸不夠力。漩渦還是會散掉，只是散得比較慢。',
    even: '拉伸和黏性剛好打平。渦核的寬度不變，可以一直轉下去。',
    wins: '黏性擋不住了。渦核越細就拉得越快，轉速會在有限的時間內衝到無限大。',
    end: '渦核已經跟一個水分子一樣窄。方程還能繼續算，真的水早就不能當成連續的流體了。',
  };

  window.Flow.Vortex = Vortex;
  window.Flow.mountSingularity = function () {
    const $ = (id) => document.getElementById(id);
    const canvas = $('funnel'), stage = $('funnel-stage'), slider = $('stretch'), section = $('singularity');
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'low-power' });
    if (!gl) throw new Error('沒有 WebGL 2');
    const ribbon = program(gl, VERT, FRAG), ring = program(gl, RING_VERT, RING_FRAG);
    const css = getComputedStyle(section), color = (n) => hex(css.getPropertyValue(n).trim());
    const ground = color('--ground'), ink = color('--ink');
    const tints = ['--pink', '--ground', '--mint', '--peach', '--ground', '--butter'].flatMap(color);

    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const idx = new Uint32Array((ROWS - 1) * SEGS * 6);
    for (let i = 0, n = 0; i < ROWS - 1; i++) for (let j = 0; j < SEGS; j++) {
      const p = i * (SEGS + 1) + j, q = p + SEGS + 1;
      idx.set([p, q, p + 1, p + 1, q, q + 1], n); n += 6;
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, ROWS, 2);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);

    const flow = new Vortex();
    const cam = { pitch: 0.24, yaw: 0, far: 19 }, view = { x: 0, y: 0, unit: 80, w: 1, h: 1, dpr: 1 };
    const marks = [0, 1, 2, 3].map(() => { const e = document.createElement('span'); e.className = 'ruler'; stage.append(e); return e; });

    function size() {
      const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
      const dpr = Math.min(devicePixelRatio || 1, 2), box = canvas.getBoundingClientRect(), s = stage.getBoundingClientRect();
      Object.assign(view, { w, h, dpr, x: s.left - box.left + s.width / 2, y: s.top - box.top + s.height / 2, unit: Math.max(s.width / (2 * R_OUT * 1.12), Math.min(s.width / 7, s.height / 7.5)), left: s.left - box.left, top: s.top - box.top });
      // 舞台佔滿整段時讓柱身一路伸出畫面，只佔一部分時就在舞台裡收尖
      view.reach = s.height > h * 0.6 ? 99 : s.height * 0.44 / view.unit / Math.cos(cam.pitch);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }

    const project = (x, y, z) => {
      const S = Math.sin(cam.pitch), C = Math.cos(cam.pitch), w = (cam.far - (y * S + z * C)) / cam.far;
      return [view.x + x / w * view.unit, view.y - (y * C - z * S) / w * view.unit];
    };

    function draw() {
      const sx = 2 * view.unit / view.w, sy = 2 * view.unit / view.h, cx = 2 * view.x / view.w - 1, cy = 1 - 2 * view.y / view.h;
      const eye = [Math.sin(cam.pitch), Math.cos(cam.pitch), cam.far, cam.yaw];
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...ground, 1); gl.enable(gl.DEPTH_TEST); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(vao); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ROWS, 2, gl.RGBA, gl.FLOAT, flow.rows);

      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.useProgram(ribbon.p); const u = ribbon.at;
      gl.uniform4f(u.view, cx, cy, sx, sy); gl.uniform4f(u.cam, ...eye); gl.uniform1f(u.head, flow.head);
      gl.uniform1f(u.reach, view.reach); gl.uniform3f(u.ink, ...ink); gl.uniform3fv(u.tint, tints);
      gl.uniform1f(u.grain, Math.min(Math.max(1.5 - (Math.log(flow.delta / END)) / 1.1, 0), 1));
      SHEETS.forEach((s, i) => {
        gl.uniform1f(u.sheet, i); gl.uniform1f(u.arms, s.arms); gl.uniform1f(u.start, Math.log(s.from));
        for (const side of [1, -1]) { gl.uniform1f(u.side, side); gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_INT, 0); }
      });
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthFunc(gl.LEQUAL); gl.depthMask(false);

      // 尺：每一圈的半徑是上一圈的十分之一
      gl.useProgram(ring.p);
      gl.uniform4f(ring.at.view, cx, cy, sx, sy); gl.uniform4f(ring.at.cam, ...eye); gl.uniform2f(ring.at.px, 2 / view.w, 2 / view.h);
      const l = D0 * Math.exp(flow.lnl); let used = 0;
      for (let n = Math.ceil(Math.log10(l * 1.45)); 10 ** n / l < R_OUT * 1.12 && used < marks.length; n++) {
        const rad = 10 ** n / l, el = marks[used++], up = flow.height(rad) + 0.012, [x, y] = project(rad * Math.cos(2.86), up, rad * Math.sin(2.86));
        const fade = Math.min(1, Math.max(0, (rad - 1.45) / 0.35)) * Math.min(1, Math.max(0, (0.7 - up) / 0.4)) * Math.min(1, Math.max(0, (R_OUT * 1.12 - rad) / 0.9));
        gl.uniform1f(ring.at.radius, rad); gl.uniform1f(ring.at.lift, up);
        if (fade > 0.02) for (const [thick, c] of [[2.6, ground], [1, ink]]) {
          gl.uniform1f(ring.at.thick, thick); gl.uniform4f(ring.at.color, ...c, fade); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 322);
        }
        el.textContent = length(10 ** n).replace('.0', ''); el.style.opacity = fade.toFixed(2);
        el.style.transform = `translate(${(x - view.left).toFixed(1)}px, ${(y - view.top).toFixed(1)}px)`;
      }
      gl.disable(gl.BLEND); gl.depthMask(true);
      for (; used < marks.length; used++) marks[used].style.opacity = 0;
    }

    /* ---------- 數字與說明 ---------- */
    const out = { left: $('s-left'), width: $('s-width'), like: $('s-like'), spin: $('s-spin'), a: $('s-a'), say: $('s-say') };
    let phase = 'run', clock = 0, from = 0, pace = 1, shown = '', tick = 1;
    function read() {
      const w = 2 * flow.delta;
      out.left.textContent = time(flow.remaining); out.width.textContent = length(w); out.spin.textContent = rate(flow.turns);
      const like = LIKE.find(([m]) => w >= m)[1]; out.like.textContent = like ? `跟${like}差不多` : '';
      const key = phase === 'hold' && flow.a > 1 ? 'end' : flow.a < 0.03 ? 'none' : flow.a < 0.98 ? 'weak' : flow.a < 1.02 ? 'even' : 'wins';
      if (key !== shown) { shown = key; out.say.textContent = SAY[key]; }
    }
    function set() {
      flow.a = +slider.value; out.a.textContent = flow.a.toFixed(1);
      slider.style.setProperty('--fill', `${(flow.a / slider.max) * 100}%`);
      slider.setAttribute('aria-valuetext', `${flow.a.toFixed(1)} 倍`);
      if (phase === 'hold') phase = 'run';
      read();
    }

    function advance(dt) {
      if (phase === 'rewind') {
        clock = Math.min(clock + dt / 1.8, 1);
        const e = clock < 0.5 ? 4 * clock ** 3 : 1 - (2 - 2 * clock) ** 3 / 2;
        flow.rewind(from * (1 - e), Math.exp(-dt * 4.5));
        if (clock === 1) { flow.rewind(0, 0); phase = 'run'; pace = 0; }
      } else if (phase === 'hold') {
        if ((clock += dt) > (flow.a > 1 ? 4.5 : 2)) again();
      } else {
        const near = Math.log(flow.delta / END);
        pace = Math.min(pace + dt / 0.8, 1);
        // 散開的時候放慢一點，才看得清墨怎麼被捲起來
        flow.step(1.15 * dt * pace * (flow.a > 1 ? Math.min(1, 0.04 + near / 0.7) : 0.3 + 0.7 * flow.a));
        if (flow.a > 1 ? flow.delta <= END * 1.01 : flow.delta > D0 * 2.6) { phase = 'hold'; clock = 0; }
      }
    }
    function again() { from = flow.lnD; clock = 0; phase = 'rewind'; }

    slider.addEventListener('input', () => { const was = flow.a; set(); if (still()) preview(); else if (flow.a === 0 && was > 0) again(); });
    section.querySelector('.stretch__marks').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      slider.value = b.dataset.a; set(); if (still()) preview(); else again();
    });
    $('s-again').addEventListener('click', () => { if (still()) { flow.reset(); preview(); } else again(); });
    // 畫面暫停時，拉桿改一下就直接跳到幾秒後的樣子
    let lastFrame = -1e9; const still = () => performance.now() - lastFrame > 300;
    function preview(far = 5) { flow.reset(); for (let i = 0; i < far * 30; i++) flow.step(1 / 30); draw(); read(); }

    // 拖曳可以繞著漩渦看
    let grab = null;
    stage.addEventListener('pointerdown', (e) => { grab = [e.clientX, e.clientY]; stage.setPointerCapture(e.pointerId); });
    stage.addEventListener('pointermove', (e) => {
      if (!grab) return;
      cam.yaw -= (e.clientX - grab[0]) * 0.006;
      cam.pitch = Math.max(0.04, Math.min(0.32, cam.pitch + (e.clientY - grab[1]) * 0.005));
      grab = [e.clientX, e.clientY]; if (still()) draw();
    });
    for (const t of ['pointerup', 'pointercancel']) stage.addEventListener(t, () => { grab = null; });

    size(); set(); preview();
    new ResizeObserver(() => { size(); draw(); }).observe(canvas);
    return {
      el: canvas, flow, cam, draw,
      probe(a, far) { slider.value = a; set(); preview(far); return [flow.delta, flow.lnl]; },     // 直接跳到某個時刻，檢查畫面用
      enter() { flow.reset(); phase = 'run'; pace = 0; },
      frame(dt) { lastFrame = performance.now(); advance(Math.min(dt, 1 / 24)); draw(); if ((tick += dt) > 0.08) { tick = 0; read(); } },
    };
  };
})();
