/* 把各段接起來：首屏的水、標題出墨、小船、進場動態，以及只在看得到時才計算。 */
(function () {
  'use strict';
  const { Water, mountSimulator, mountReadings, mountEquation, mountSingularity } = window.Flow;
  const A = window.anime, $ = (s) => document.querySelector(s);
  const quiet = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let paused = quiet;

  /* ---------- 一個迴圈管全部 ---------- */
  const scenes = [];
  const seen = new IntersectionObserver((list) => {
    for (const e of list) for (const s of scenes) if (s.watch.includes(e.target)) {
      s.on.set(e.target, e.isIntersecting);
      if (e.isIntersecting && s.enter && e.intersectionRatio >= 0.25) { s.enter(); s.enter = null; }
    }
  }, { threshold: [0, 0.25] });
  function add(scene, watch, always) {
    scene.watch = watch; scene.on = new Map(); scene.always = always; scenes.push(scene);
    watch.forEach((w) => seen.observe(w));
  }
  let before = 0;
  function tick(now) {
    const dt = Math.min((now - before) / 1000, 0.1); before = now;
    for (const s of scenes) if ((s.always || !paused) && [...s.on.values()].some(Boolean)) s.frame(dt);
    requestAnimationFrame(tick);
  }

  /* ---------- 首屏與結尾共用的那盆水 ---------- */
  const heroEl = $('#hero'), closeEl = $('#close'), lines = [...document.querySelectorAll('.word .line > span')];
  let water = null;
  const boat = { el: $('#boat'), x: 0, y: 0, a: 0.6 };

  // 把標題的字照螢幕上的位置畫成一張遮罩，這些像素會一直出墨
  function maskTitle() {
    const rects = lines.map((l) => l.getBoundingClientRect()), pad = 4;
    const x = Math.min(...rects.map((r) => r.left)) - pad, y = Math.min(...rects.map((r) => r.top)) - pad;
    const w = Math.max(...rects.map((r) => r.right)) + pad - x, h = Math.max(...rects.map((r) => r.bottom)) + pad - y;
    const c = document.createElement('canvas'), k = Math.min(1, 1400 / w);
    c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
    const g = c.getContext('2d'), css = getComputedStyle(lines[0]);
    g.scale(k, k); g.fillStyle = '#fff'; g.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    if ('letterSpacing' in g) g.letterSpacing = css.letterSpacing;
    lines.forEach((l, i) => {
      const m = g.measureText(l.textContent), r = rects[i];
      const base = r.top + (r.height - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
      g.fillText(l.textContent, r.left - x, base - y);
    });
    water.setMask(c);
    water.mask = { x, w, h, top: y + scrollY, y, rate: 0 };
  }

  function sail(dt) {
    const f = water.fluid;
    boat.x = (boat.x + f.sample(f.u, boat.x, boat.y) * dt + f.nx) % f.nx;
    boat.y = (boat.y + f.sample(f.v, boat.x, boat.y) * dt + f.ny) % f.ny;
    // 漂浮物的自轉角速度是當地渦度的一半
    const e = 1.5, w = (f.sample(f.v, boat.x + e, boat.y) - f.sample(f.v, boat.x - e, boat.y) - f.sample(f.u, boat.x, boat.y + e) + f.sample(f.u, boat.x, boat.y - e)) / (2 * e);
    boat.a += 0.5 * w * dt;
    const px = (boat.x + 0.5 - water.offset[0] * f.nx) * water.cell, py = (boat.y + 0.5 - water.offset[1] * f.ny) * water.cell;
    boat.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) rotate(${boat.a.toFixed(3)}rad)`;
  }

  function mountWater() {
    water = new Water($('#water'), {
      palette: ['#EFACCA', '#FFFAE1', '#EFACCA', '#F8C4A9', '#EFACCA', '#F6E0A6', '#EFACCA', '#ACDFC6'],
      vein: '#182A3C', cells: 96, detail: 8, speed: 9, veinWidth: 0.1, bandsPerSecond: 1.15, seed: 5,
    });
    // 高度用 lvh，手機網址列收合時水盆不會重建
    const size = () => water.resize(water.canvas.clientWidth, water.canvas.clientHeight, Math.min(devicePixelRatio || 1, 2));
    size();
    const place = (x, y) => { [boat.x, boat.y] = water.toGrid(innerWidth * x, innerHeight * y); };
    place(0.86, 0.6);
    maskTitle();

    let rain = 0, last = null, scrolled = scrollY;
    const step = (dt, auto = true) => {
      if (auto && (rain -= dt) < 0) {
        rain = 1.6 + Math.random() * 1.8;
        water.drop(innerWidth * Math.random(), innerHeight * Math.random(), 34 + Math.random() * 90);
      }
      if (water.mask) water.mask.y = water.mask.top - scrollY;
      water.step(dt);
    };
    // 先跑一段，第一眼就是攪過的水
    for (let i = 0; i < 9; i++) water.drop(innerWidth * ((i * 0.618 + 0.1) % 1), innerHeight * ((i * 0.382 + 0.3) % 1), 60 + (i % 3) * 70);
    for (let i = 0; i < 70; i++) { if (i === 25) water.mask.rate = 0.6; step(1 / 15); }
    sail(0); water.draw();

    // 捲動時字被拖過水面，順手把水往上帶
    addEventListener('scroll', () => {
      const d = scrollY - scrolled; scrolled = scrollY;
      const m = water.mask;
      if (paused || !m || m.top - scrollY + m.h < 0) return;
      for (const fx of [0.2, 0.5, 0.8]) water.push(m.x + m.w * fx, m.top - scrollY + m.h / 2, 0, -Math.max(-40, Math.min(40, d)), { radius: m.h * 0.3, force: 0.2 });
      water.brush = null;
    }, { passive: true });

    for (const zone of [heroEl, closeEl, $('.top')]) {
      zone.addEventListener('pointermove', (e) => {
        if (last && !paused) { const dx = e.clientX - last[0], dy = e.clientY - last[1]; if (dx || dy) water.push(e.clientX, e.clientY, dx, dy, { radius: 20, ink: 4, force: 0.8 }); }
        last = [e.clientX, e.clientY];
      });
      zone.addEventListener('pointerleave', () => { last = null; });
    }
    for (const zone of [heroEl, closeEl]) zone.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.label, .what')) return;
      water.drop(e.clientX, e.clientY, 60 + Math.random() * 60);
      if (paused) { for (let i = 0; i < 20; i++) water.step(1 / 60); water.draw(); }
    });

    let wait = 0;
    addEventListener('resize', () => {
      if (water.canvas.clientWidth === water.cssW && water.canvas.clientHeight === water.cssH) return;
      clearTimeout(wait);
      wait = setTimeout(() => { const n = water.fluid; size(); maskTitle(); water.mask.rate = 0.6; if (n !== water.fluid) { place(0.86, 0.6); for (let i = 0; i < 40; i++) step(1 / 15); } water.draw(); }, 120);
    });
    add({ frame(dt) { const d = Math.min(dt, 1 / 30); step(d); sail(d); water.draw(); } }, [heroEl, closeEl]);
  }

  /* ---------- 進場 ---------- */
  function enter() {
    if (!A || quiet) { boat.el.style.opacity = water ? 1 : 0; return; }
    A.createTimeline({ defaults: { ease: 'outExpo' } })
      .add(lines, { y: ['112%', '0%'], rotate: [5, 0], duration: 1300, delay: A.stagger(130) }, 0)
      .add('.what, .hero .label', { opacity: [0, 1], y: [28, 0], duration: 800 }, 520)
      .add('.top > *', { opacity: [0, 1], y: [-16, 0], duration: 700, delay: A.stagger(80) }, 640)
      .add(boat.el, { opacity: [0, water ? 1 : 0], duration: 600, ease: 'linear' }, 900);
  }

  /* ---------- 開始 ---------- */
  const attempt = (name, fn) => { try { return fn(); } catch (e) { console.warn(`${name} 沒有啟動：`, e.message); return null; } };

  async function start() {
    // 字型要先到，遮罩才會跟標題對齊
    await Promise.race([document.fonts.load("400 200px Caprasimo", 'Navier–Stokes'), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
    attempt('首屏的水', mountWater);
    enter();
    before = performance.now(); requestAnimationFrame(tick);

    // 其餘場景等首屏畫完再建立
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 60));
    idle(() => {
      const sim = attempt('模擬器', () => mountSimulator(quiet));
      if (sim) { add(sim, [sim.el], true); window.Flow.simulator = sim; }
      idle(() => {
        const r = attempt('四種讀法', mountReadings); if (r) add(r, [r.el]); else $('#readings').classList.add('no-gl');
        idle(() => {
          const q = attempt('方程', mountEquation); if (q) { add(q, [q.el]); window.Flow.equation = q; } else $('#equation').classList.add('no-gl');
          idle(() => { const s = attempt('奇點', mountSingularity); if (s) { add(s, [s.el]); window.Flow.singularity = s; } else $('#singularity').classList.add('no-gl'); });
        });
      });
    });
  }

  const still = $('#still');
  still.setAttribute('aria-pressed', paused);
  still.addEventListener('click', () => { paused = !paused; still.setAttribute('aria-pressed', paused); });

  const copy = $('#copy');
  copy.addEventListener('click', async () => {
    const text = [...document.querySelectorAll('.cmds code')].map((c) => c.textContent).join('\n'), label = '複製四行指令';
    try { await navigator.clipboard.writeText(text); copy.textContent = '已複製'; }
    catch { getSelection().selectAllChildren($('.cmds')); copy.textContent = '請按 Ctrl 或 ⌘ + C'; }
    setTimeout(() => { copy.textContent = label; }, 2200);
  });

  start();
  window.Flow.page = { get water() { return water; }, scenes };
})();
