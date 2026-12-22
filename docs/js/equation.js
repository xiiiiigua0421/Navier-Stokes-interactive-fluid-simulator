/* 方程的每一項都是求解器裡的一段程式，關掉就真的不算。 */
(function () {
  'use strict';
  const { Water } = window.Flow;

  const SAY = {
    all: '四項都開著。兩支看不見的槳一直在攪，水把墨拉成細絲，散度停在浮點數誤差的大小。',
    advection: '少了平流，速度不再搬運自己。渦流留在原地，長不出新的捲曲。',
    pressure: '少了壓力，水開始互相擠壓，流線撞成一道道摺痕。右邊的數字本來該是零。',
    viscosity: '少了黏性，差別很小。平流每一步都在做內插，光是這樣就會把細小的渦流抹平。',
    force: '少了外力，槳停了，你也推不動水。剩下的流動只會越來越慢。',
    many: '關掉的項越多，它離真正的水就越遠。按回來就會慢慢恢復。',
  };

  window.Flow.mountEquation = function () {
    const canvas = document.getElementById('basin'), section = document.getElementById('equation');
    const water = new Water(canvas, {
      palette: ['#FFFAE1', '#F8C4A9', '#FFFAE1', '#EFACCA', '#FFFAE1', '#F6E0A6', '#FFFAE1', '#ACDFC6'],
      vein: '#182A3C', cells: 96, detail: 6, speed: 15, veinWidth: 0.13, bandsPerSecond: 0.8, seed: 11,
    });
    const on = { advection: true, pressure: true, viscosity: true, force: true };
    const say = document.getElementById('eq-say'), num = document.getElementById('eq-num');
    let clock = 0, meter = 1;

    const size = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (w && h) { water.resize(w, h, Math.min(devicePixelRatio || 1, 2)); Object.assign(water.fluid.terms, on); } };
    size();

    const paddles = [
      (t) => [0.3 + 0.17 * Math.cos(t * 0.9), 0.5 + 0.3 * Math.sin(t * 0.9)],
      (t) => [0.7 + 0.17 * Math.cos(-t * 0.8 + 1), 0.5 + 0.3 * Math.sin(-t * 0.8 + 1)],
    ];
    function step(dt) {
      const W = water.cssW, H = water.cssH;
      if (on.force) for (const p of paddles) {
        const a = p(clock), b = p(clock + dt);
        water.push(b[0] * W, b[1] * H, (b[0] - a[0]) * W, (b[1] - a[1]) * H, { radius: 20, ink: 0, force: 0.55 });
        water.brush = null;
      }
      clock += dt;
      // 兩支槳輪流下墨
      const [x, y] = paddles[Math.floor(clock / 1.1) % 2](clock);
      if (Math.floor(clock / 1.1) !== Math.floor((clock - dt) / 1.1)) water.drop(x * W, y * H, 46 + 40 * Math.abs(Math.sin(clock * 3)));
      water.step(dt, { drive: 0, hold: 0 });
    }

    const pretty = (x) => {
      if (x < 1e-3) { const e = Math.floor(Math.log10(Math.max(x, 1e-18))); return `${(x / 10 ** e).toFixed(1)} × 10<sup>−${-e}</sup>`; }
      return x.toFixed(2);
    };
    const measure = () => { num.innerHTML = pretty(water.fluid.divergenceRMS()); };

    function describe() {
      const off = Object.keys(on).filter((k) => !on[k]);
      say.textContent = off.length === 0 ? SAY.all : off.length === 1 ? SAY[off[0]] : SAY.many;
    }
    describe();
    const quiet = matchMedia('(prefers-reduced-motion: reduce)');
    section.addEventListener('click', (e) => {
      const b = e.target.closest('.term'); if (!b) return;
      const k = b.dataset.term; on[k] = !on[k];
      b.setAttribute('aria-pressed', on[k]);
      if (k !== 'force') water.fluid.terms[k] = on[k];
      describe();
      const A = window.anime;
      if (A && !quiet.matches) A.animate(b.querySelector('i'), on[k]
        ? { rotate: 0, y: 0, duration: 620, ease: 'outElastic(1, .6)' }
        : { rotate: [0, -7, -4], y: ['0em', '.1em'], duration: 520, ease: 'outBack(2)' });
      meter = 1;
    });

    let last = null;
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (last) { const dx = x - last[0], dy = y - last[1]; if (on.force) water.push(x, y, dx, dy, { radius: 24, ink: 0.5 }); }
      last = [x, y];
    });
    canvas.addEventListener('pointerleave', () => { last = null; });
    canvas.addEventListener('pointerdown', (e) => { const r = canvas.getBoundingClientRect(); water.drop(e.clientX - r.left, e.clientY - r.top, 70); });

    window.Flow.warm(90, () => step(1 / 20)).then(() => { water.draw(); measure(); });
    water.draw(); measure();
    addEventListener('resize', () => { size(); water.draw(); });
    return {
      el: canvas, water, on,
      frame(dt) { step(Math.min(dt, 1 / 30)); water.draw(); if ((meter += dt) > 0.25) { meter = 0; measure(); } },
    };
  };
})();
