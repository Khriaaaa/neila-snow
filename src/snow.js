/*! NeilaSnow v1.0.0 — 圣诞落雪 · 卡片积雪盖 · 点击塌雪互动（独立通用版）
 *
 * 来源：Neila 项目的 lego 模块 `modules/snow`（client.js）。本文件是它的 standalone 提取版：
 * 物理、绘制、卡通用的默认行为逐行保留，只把 LEGO.define 外壳换成 UMD 并提供少量可选配置。
 * 原样模块留在本仓库 `original/modules/snow/` 以便对照。
 *
 * MIT License — Copyright (c) 2026 Neila Snow contributors
 *
 * 用法：
 *   <link rel="stylesheet" href="src/snow.css">
 *   <script src="src/snow.js"></script>
 *   <script>
 *     var snow = NeilaSnow.mount({ forceSeason: true });   // 不传 options = 原版行为
 *     snow.setOff(true);   // 等价于点了 ✧ 按钮
 *     snow.destroy();      // 彻底卸载，可再次 mount
 *   </script>
 *
 * 与原版的差异（只有这几处，核心逻辑/数值/注释未改）：
 *   1. `LEGO.define('snow', { mount(api) {...} })` 外壳 → UMD：`window.NeilaSnow.mount(options)`，返回句柄。
 *   2. pointerdown / neila:lang / resize 监听改为命名函数引用，destroy() 才能真正移除
 *      （原版 pointerdown 是匿名函数挂在 document 上，永远摘不掉）。
 *   3. 新增可选 options：forceSeason / selectors / buttonHost / showButton / labels（全部缺省 = 原版）。
 *   4. 30s 季节轮询的 setInterval id 被记录，destroy() 时 clearInterval。
 *   5. 季节轮询到「非季节」时用内部 teardown() 卸载（原版此处调 dispose()，会置 disposed=true 且不再启动；
 *      独立版为了支持句柄在页面不重载的情况下再次 start()，把「暂离季节卸载」与「永久销毁 destroy()」拆开）。
 *   6. ensureBtn() 在 `#sealwrite-root` 分支下复用已有的 `#xm-snow-btn-row`（原版每次新建，因为原版 dispose 后不会再
 *      start；独立版支持反复 start/teardown，复用可避免残留多个同名空容器）。
 *   其余（含 drawFlakes 的 `imageSmoothingEnabled = false` 与 `clearRect`）与原版逐行一致。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else if (typeof define === 'function' && define.amd) define([], factory);
  else root.NeilaSnow = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var DEFAULT_SELECTORS = '.lumicard, .rcard, .it';
  var DEFAULT_LABELS = {
    zh: { on: '下雪中 · 点击关掉雪花', off: '下雪已关 · 点击打开雪花' },
    fr: { on: 'Neige activée · toucher pour l’arrêter', off: 'Neige désactivée · toucher pour la relancer' }
  };

  /* 圣诞落雪 v2（雪盖内嵌卡片 DOM，原生滚动零延迟跟手）
     - 雪盖：每片雪是一只挂在卡片元素内部的小 canvas（position:absolute，作为卡片的子节点），
       浏览器合成器滚动卡片时连雪一起搬 → 滑多快跟多快，不靠定时器追坐标。
       平时静止完全不重绘，只有点击掉雪/雪慢慢回积时才重画自己那张小画布。
     - 点击掉雪：挖圆润缺口 + 雪块/雪粉/冰晶粒子画在屏幕层往下掉（自由落体本来就是屏幕物理）。
     - 飘落雪：全屏三层景深 canvas（pointer-events:none，雪花是空气里飘的，屏幕层正确）。
     - 事件监听不拦截任何原点击。 */
  function mount(options) {
    var W_ = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
    if (W_.__NEILA_SNOW__) return null;          /* 防重守卫：同一页面只允许一份实例 */

    var opts = options || {};
    var forceSeason = opts.forceSeason === true;
    var selectors = opts.selectors || DEFAULT_SELECTORS;
    if (Object.prototype.toString.call(selectors) === '[object Array]') selectors = selectors.join(',');
    var showButton = opts.showButton !== false;
    var buttonHost = opts.buttonHost || null;     /* CSS 选择器或 HTMLElement；缺省走原回退链 */
    var labels = opts.labels || null;             /* { zh:{on,off}, fr:{on,off} } 覆盖按钮文案 */

    var K_OFF = 'neila_snow_off';
    function inSeason() {
      if (forceSeason) return true;
      try {
        var ps = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
        var mo = 0, da = 0;
        for (var i = 0; i < ps.length; i++) { if (ps[i].type === 'month') mo = +ps[i].value; if (ps[i].type === 'day') da = +ps[i].value; }
        var md = mo * 100 + da;
        return md >= 1224 && md <= 1226;
      } catch (e) { var d = new Date(); return d.getMonth() === 11 && d.getDate() >= 24 && d.getDate() <= 26; }
    }
    function isOff() { try { return localStorage.getItem(K_OFF) === '1'; } catch (e) { return false; } }
    function writeOff(v) { try { localStorage.setItem(K_OFF, v ? '1' : '0'); } catch (e) {} }
    function useFr() {
      var s = null;
      try { s = localStorage.getItem('neila_lang'); } catch (e) {}
      if (s === 'fr') return true;
      if (s === 'zh') return false;
      if (document.documentElement.lang === 'fr') return true;
      return (navigator.language || '').toLowerCase().indexOf('fr') === 0;
    }
    function labelText() {
      var fr = useFr();
      var L = labels && (fr ? labels.fr : labels.zh);
      var onTxt = (L && L.on) || (fr ? DEFAULT_LABELS.fr.on : DEFAULT_LABELS.zh.on);
      var offTxt = (L && L.off) || (fr ? DEFAULT_LABELS.fr.off : DEFAULT_LABELS.zh.off);
      return isOff() ? offTxt : onTxt;
    }

    var started = false, disposed = false, running = false;
    var fallCv = null, dropCv = null, fctx = null, dctx = null, btn = null;
    var W = 0, H = 0, dpr = 1;
    var flakes = [], chunks = [], dust = [], sparks = [];
    var items = new Map();       /* el -> {el, cv, ctx, cols, h, base, icicles, dirty, outsideTop} */
    var mo = null;
    var rafId = 0, timerId = 0, lastT = 0, lastSync = 0, pollId = 0;

    function isDark() {
      var th = document.documentElement.dataset.theme || '';
      if (th === 'night') return true;
      if (th === 'paper') return false;
      try { return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; }
    }

    /* 像素雪花 sprite：预生成像素矩阵图案 + 4 个 90° 预旋转版本，绘制时整数对齐 → 锐利像素颗粒，零模糊 */
    var SPR = null;
    function makeSpriteMatrix(mat, fg, rim, scalePx) {
      var n = mat.length, pad = rim ? 1 : 0, full = (n + pad * 2) * scalePx;
      var variants = [];
      for (var rot = 0; rot < 4; rot++) {
        var c = document.createElement('canvas'); c.width = full; c.height = full;
        var x = c.getContext('2d'); x.imageSmoothingEnabled = false;
        var map = [];
        for (var r = 0; r < n; r++) { map[r] = mat[r].split(''); }
        for (var k = 0; k < rot; k++) {
          var m2 = [];
          for (var i = 0; i < n; i++) { m2[i] = new Array(n); for (var j = 0; j < n; j++) m2[i][j] = map[n - 1 - j][i]; }
          map = m2;
        }
        function cell(col, row, colr) { x.fillStyle = colr; x.fillRect((col + pad) * scalePx, (row + pad) * scalePx, scalePx, scalePx); }
        if (rim) {
          for (var r2 = 0; r2 < n; r2++) for (var c2 = 0; c2 < n; c2++) if (map[r2][c2] === '#') {
            var nb = [[1,0],[-1,0],[0,1],[0,-1]];
            for (var q = 0; q < 4; q++) { var cc = c2 + nb[q][0], rr = r2 + nb[q][1]; if (cc >= 0 && cc < n && rr >= 0 && rr < n && map[rr][cc] !== '#') cell(cc + pad, rr + pad, rim); }
          }
        }
        for (var r3 = 0; r3 < n; r3++) for (var c3 = 0; c3 < n; c3++) if (map[r3][c3] === '#') cell(c3, r3, fg);
        variants.push(c);
      }
      return variants;
    }
    function buildSprites(dark) {
      var fg = dark ? '#f4faff' : '#ffffff', rim = dark ? null : '#9db8dc';
      SPR = {
        dot: makeSpriteMatrix(['##'], fg, rim, 2),
        star5: makeSpriteMatrix(['..#..', '.###.', '#####', '.###.', '..#..'], fg, rim, 2),
        flake7: makeSpriteMatrix([
          '#..#..#',
          '.#####.',
          '..###..',
          '#######',
          '..###..',
          '.#####.',
          '#..#..#'
        ], fg, rim, 2)
      };
    }

    /* ---------------- 飘落雪花（屏幕层） ---------------- */
    function makeFlake(seedInit) {
      var u = Math.random();
      var layer = u < 0.42 ? 0 : (u < 0.80 ? 1 : 2);
      var vy = layer === 0 ? (16 + Math.random() * 14) : layer === 1 ? (32 + Math.random() * 22) : (54 + Math.random() * 34);
      return {
        x: Math.round(Math.random() * (W || 800)), y: seedInit ? Math.round(Math.random() * (H || 800)) : -16 - Math.random() * 30,
        vy: vy, layer: layer,
        amp: 4 + Math.floor(Math.random() * 10), freq: 0.35 + Math.random() * 0.6,
        ph: Math.random() * 6.28, rotIdx: Math.floor(Math.random() * 4), rotSpeed: (0.8 + Math.random() * 1.6) * (Math.random() < 0.5 ? -1 : 1), acc: 0,
        a: layer === 0 ? 0.75 : layer === 1 ? 0.88 : 1
      };
    }
    function resize() {
      if (!fallCv || !dropCv) return;
      W = window.innerWidth || 390; H = window.innerHeight || 844;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      for (var i = 0; i < 2; i++) {
        var cv = i === 0 ? fallCv : dropCv;
        cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
        cv.style.width = W + 'px'; cv.style.height = H + 'px';
      }
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var want = Math.max(24, Math.min(105, Math.round(W * H / 11000)));
      while (flakes.length < want) flakes.push(makeFlake(flakes.length < want));
      if (flakes.length > want) flakes.length = want;
      items.forEach(function (it) { sizeCapCv(it, true); });
    }

    /* ---------------- 雪盖（每张卡片内嵌一只小 canvas） ---------------- */
    function sizeCapCv(it, force) {
      var wCss = Math.max(20, it.el.clientWidth || it.el.getBoundingClientRect().width || 300);
      var hCss = 30;
      if (!force && Math.abs((it.cvW || 0) - wCss) < 4) return;
      it.cvW = wCss;
      it.cv.style.height = hCss + 'px';
      it.cv.width = Math.round(wCss * dpr);
      it.cv.height = Math.round(hCss * dpr);
      it.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      it.dirty = true;
    }

    function genProfile(widthPx) {
      var cols = Math.max(8, Math.round(widthPx / 4));
      var base = new Float32Array(cols), n = 2 + Math.floor(Math.random() * 2), clusters = [];
      for (var k = 0; k < n; k++) clusters.push({ c: cols * (0.12 + Math.random() * 0.76), amp: 4.2 + Math.random() * 3.8, sig: 5 + Math.random() * 6 });
      for (var i = 0; i < cols; i++) {
        var v = 0;
        for (var j = 0; j < clusters.length; j++) { var d = (i - clusters[j].c) / clusters[j].sig; v += clusters[j].amp * Math.exp(-d * d * 0.5); }
        base[i] = Math.min(10, v);
      }
      var icicles = [];
      for (var m = 0; m < 3; m++) { var idx = Math.floor(Math.random() * cols); if (base[idx] > 4) icicles.push({ idx: idx, len: 3 + Math.random() * 4 }); }
      return { h: new Float32Array(base), base: base, icicles: icicles, shakeUntil: 0, cols: cols, cvW: 0, dirty: true, outsideTop: true };
    }

    function paintCapCanvas(it, now) {
      var ctx = it.ctx, p = it, cols = p.cols, wCss = it.cvW || 300;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, wCss, 30);
      var dark = isDark(), outside = it.outsideTop;
      var y0 = outside ? 14 : 2;   /* 顶线在画布中的像素行（留整数余量） */
      var sh = p.shakeUntil > now ? Math.round(Math.sin(now * 0.06)) : 0;
      var cTop = dark ? '#ffffff' : '#ffffff', cMid = dark ? '#e8f1ff' : '#f4f8ff', cShade = dark ? '#b9cdee' : '#cfe0f5';
      var heights = [];
      for (var k = 0; k < cols; k++) {
        var hv = Math.max(0, p.h[k] + (sh ? sh * ((k % 2) ? 1 : -1) * 0.7 : 0));
        heights.push(Math.max(0, Math.round(hv / 2) * 2));   /* 2px 台阶量化 → 像素阶梯轮廓 */
      }
      var colW = wCss / cols;
      for (var i = 0; i < cols; i++) {
        var h = heights[i]; if (h < 1) continue;
        var x0 = Math.floor(i * colW), x1 = Math.ceil((i + 1) * colW), ww = Math.max(1, x1 - x0);
        var dir = outside ? -1 : 1;
        function rectY(off, hh, colr) {
          var a = y0 + dir * off, b = y0 + dir * (off + hh), yy = Math.min(a, b), ht = Math.abs(b - a);
          ctx.fillStyle = colr; ctx.fillRect(x0, yy, ww, ht);
        }
        /* 自底向上：2px 阴影层 + 中段 + 顶 2px 亮白 */
        var shH = Math.min(2, h), topH = Math.min(2, Math.max(0, h - 2)), midH = Math.max(0, h - shH - topH);
        rectY(0, shH, cShade);
        if (midH > 0) rectY(shH, midH, cMid);
        if (topH > 0) rectY(h - topH, topH, cTop);
      }
      /* 像素冰凌：4px 宽一段 + 2px 收窄尖 */
      if (!dark) {
        for (var q = 0; q < p.icicles.length; q++) {
          var ic = p.icicles[q], ix = Math.floor((ic.idx + 0.5) * colW / 2) * 2;
          if (p.h[ic.idx] < 3 || ix > wCss - 4) continue;
          var iy = outside ? y0 : y0 + heights[ic.idx] - 1;
          ctx.fillStyle = '#dceafb';
          ctx.fillRect(ix, iy, 4, 3);
          ctx.fillRect(ix + 1, iy + 3, 2, 2);
        }
      }
      it.dirty = false;
    }

    function attach(el) {
      if (items.has(el) || !el.isConnected) return;
      var st = getComputedStyle(el);
      if (st.position === 'static') el.style.position = 'relative';
      var overflowHidden = /hidden|scroll|auto/.test(st.overflow + st.overflowY);
      var cv = document.createElement('canvas');
      cv.className = 'xm-cap-cv';
      cv.setAttribute('aria-hidden', 'true');
      cv.style.cssText = 'position:absolute;left:0;right:0;width:100%;pointer-events:none;z-index:6;display:block;' +
        (overflowHidden ? 'top:0px;' : 'top:-13px;');
      el.appendChild(cv);
      var p = genProfile(Math.max(20, el.clientWidth || 300));
      var it = { el: el, cv: cv, ctx: cv.getContext('2d'), outsideTop: !overflowHidden };
      for (var k in p) it[k] = p[k];
      sizeCapCv(it, true);
      paintCapCanvas(it, performance.now());
      items.set(el, it);
    }

    function scanDom() {
      if (!running) return;
      var nodes = document.querySelectorAll(selectors);
      for (var i = 0; i < nodes.length; i++) attach(nodes[i]);
      items.forEach(function (it, el) { if (!el.isConnected) items.delete(el); });
    }

    function drawDrops(dt, now) {
      /* 回积（只改内存剖面，只在变化时重画自己那张小 canvas） */
      items.forEach(function (it, el) {
        if (!el.isConnected) { items.delete(el); return; }
        var changed = false;
        for (var c = 0; c < it.cols; c++) {
          if (it.h[c] !== it.base[c]) {
            it.h[c] += (it.base[c] - it.h[c]) * Math.min(1, dt * 0.28);
            if (Math.abs(it.base[c] - it.h[c]) < 0.05) it.h[c] = it.base[c];
            changed = true;
          }
        }
        if (it.shakeUntil > now) changed = true;
        if (changed || it.dirty) paintCapCanvas(it, now);
      });

      dctx.clearRect(0, 0, W, H);
      var dark = isDark(), g = 720;
      dctx.imageSmoothingEnabled = false;
      for (var a = chunks.length - 1; a >= 0; a--) {
        var ch = chunks[a];
        ch.life -= dt; if (ch.life <= 0 || ch.y > H + 20) { chunks.splice(a, 1); continue; }
        ch.vy += g * dt; ch.x += ch.vx * dt; ch.y += ch.vy * dt; ch.rot += ch.vr * dt;
        var bs = ch.s > 3.2 ? 6 : 4, xx = Math.round(ch.x), yy = Math.round(ch.y);
        dctx.globalAlpha = Math.min(1, ch.life * 1.8);
        dctx.fillStyle = '#cfe0f5'; dctx.fillRect(xx - (bs >> 1), yy - (bs >> 1), bs, bs);
        dctx.fillStyle = '#ffffff'; dctx.fillRect(xx - (bs >> 1), yy - (bs >> 1) - 2, bs, bs);
        dctx.globalAlpha = 1;
      }
      for (var b = dust.length - 1; b >= 0; b--) {
        var d = dust[b];
        d.life -= dt; if (d.life <= 0 || d.y > H + 10) { dust.splice(b, 1); continue; }
        d.vy += 90 * dt; if (d.vy > 55) d.vy = 55;
        d.x += (d.vx + Math.sin(now * 0.003 + b) * 14) * dt; d.y += d.vy * dt;
        dctx.globalAlpha = Math.min(1, d.life);
        dctx.fillStyle = '#ffffff';
        dctx.fillRect(Math.round(d.x / 2) * 2, Math.round(d.y / 2) * 2, 3, 3);
        dctx.globalAlpha = 1;
      }
      for (var s = sparks.length - 1; s >= 0; s--) {
        var sp = sparks[s];
        sp.life -= dt; if (sp.life <= 0) { sparks.splice(s, 1); continue; }
        sp.y += 30 * dt;
        var al = sp.life / sp.max, xx = Math.round(sp.x), yy = Math.round(sp.y);
        dctx.globalAlpha = al;
        dctx.fillStyle = '#ffd66b';
        dctx.fillRect(xx - 4, yy, 9, 2); dctx.fillRect(xx, yy - 4, 2, 9);
        dctx.globalAlpha = 1;
      }
    }

    /* 点击掉落（实时查 rect，低频操作不卡顿；不拦截原事件）
       独立版：改成命名函数 onPointerDown，destroy() 才能 removeEventListener */
    function onPointerDown(ev) {
      if (!running || isOff()) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      var x = ev.clientX, y = ev.clientY;
      items.forEach(function (p, el) {
        if (!el.isConnected || !items.has(el)) return;
        var r = el.getBoundingClientRect();
        if (r.bottom < 0 || r.top > H) return;
        if (x < r.left || x > r.right || y < r.top - 14 || y > r.top + (p.outsideTop ? 4 : 12)) return;
        var ci = Math.max(0, Math.min(p.cols - 1, Math.round((x - r.left) / 4)));
        var mH = 0;
        for (var k = Math.max(0, ci - 2); k <= Math.min(p.cols - 1, ci + 2); k++) if (p.h[k] > mH) mH = p.h[k];
        if (mH < 2.2) return;
        for (var j = Math.max(0, ci - 5); j <= Math.min(p.cols - 1, ci + 5); j++) {
          var dd = (j - ci) / 5; p.h[j] = Math.max(0.1, p.h[j] * (dd * dd));
        }
        p.shakeUntil = performance.now() + 220;
        paintCapCanvas(p, performance.now());
        var bx = r.left + (ci + 0.5) * 4;
        for (var q = 0; q < 8; q++) chunks.push({ x: bx + (Math.random() - 0.5) * 26, y: r.top - Math.random() * 4, vx: (Math.random() - 0.5) * 95, vy: -30 + Math.random() * 70, s: 2 + Math.random() * 2.6, rot: Math.random() * 3, vr: (Math.random() - 0.5) * 8, life: 0.85 + Math.random() * 0.35 });
        for (var u = 0; u < 28; u++) dust.push({ x: bx + (Math.random() - 0.5) * 36, y: r.top - Math.random() * 6, vx: (Math.random() - 0.5) * 60, vy: -10 + Math.random() * 50, r: 0.9 + Math.random() * 1.5, life: 1 + Math.random() * 0.8 });
        for (var v = 0; v < 5; v++) sparks.push({ x: bx + (Math.random() - 0.5) * 30, y: r.top - Math.random() * 8, life: 0.4 + Math.random() * 0.25, max: 0.65 });
        if (chunks.length > 320) chunks.splice(0, chunks.length - 320);
        if (dust.length > 600) dust.splice(0, dust.length - 600);
      });
    }

    /* ---------------- 飘落雪花绘制 ---------------- */
    function drawFlakes(dt, now) {
      fctx.imageSmoothingEnabled = false;
      fctx.clearRect(0, 0, W, H);
      var dark = isDark();
      if (!SPR || SPR._dark !== dark) { buildSprites(dark); SPR._dark = dark; }
      var wind = Math.round(Math.sin(now * 0.00025) * 10);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.vy * dt;
        f.x += wind * dt;
        f.acc += dt;
        if (f.acc > 1 / f.rotSpeed && f.layer > 0) { f.acc = 0; f.rotIdx = (f.rotIdx + 1 + 4) % 4; }
        var sway = Math.round(Math.sin(now * 0.001 * f.freq + f.ph) * f.amp);
        var x = Math.round(f.x + sway), y = Math.round(f.y);
        if (f.y > H + 15) { var nf = makeFlake(false); for (var k in nf) f[k] = nf[k]; f.y = -10; continue; }
        if (f.x < -30) f.x = W + 20; else if (f.x > W + 30) f.x = -20;
        fctx.globalAlpha = f.a;
        var sp = f.layer === 0 ? SPR.dot[f.rotIdx] : (f.layer === 1 ? SPR.star5[f.rotIdx] : SPR.flake7[f.rotIdx]);
        fctx.drawImage(sp, x - (sp.width >> 1), y - (sp.height >> 1));
        fctx.globalAlpha = 1;
      }
    }

    function tick(now) {
      if (!running || disposed) return;
      if (timerId) { clearTimeout(timerId); timerId = 0; }
      var dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 0.016;
      lastT = now;
      if (isOff()) { stopLoop(); return; }
      if (now - lastSync > 1200) { lastSync = now; scanDom(); }
      drawDrops(dt, now);
      drawFlakes(dt, now);
      schedule();
    }
    function schedule() {
      if (!running) return;
      rafId = requestAnimationFrame(function (t) { if (rafId) { cancelAnimationFrame(rafId); rafId = 0; } tick(t); });
      timerId = setTimeout(function () { if (timerId) { timerId = 0; cancelAnimationFrame(rafId); rafId = 0; } tick(performance.now()); }, 60);
    }
    function startLoop() {
      if (running || disposed) return;
      running = true; lastT = 0;
      scanDom();
      fallCv.style.display = 'block'; dropCv.style.display = 'block';
      schedule();
    }
    function stopLoop() {
      running = false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (timerId) { clearTimeout(timerId); timerId = 0; }
      if (fctx) fctx.clearRect(0, 0, W, H);
      if (dctx) dctx.clearRect(0, 0, W, H);
      items.forEach(function (it) { if (it.cv && it.cv.parentNode) it.cv.parentNode.removeChild(it.cv); });
      items.clear();
      if (fallCv) fallCv.style.display = 'none';
      if (dropCv) dropCv.style.display = 'none';
    }

    function syncBtn() {
      if (!btn) return;
      var on = !isOff() && running;
      btn.classList.toggle('snow-on', on);
      btn.textContent = on ? '❄' : '✧';
      var L = labelText();
      btn.setAttribute('aria-label', L); btn.title = L;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    function onLang() { syncBtn(); }
    function onBtnClick(e) {
      if (e && e.preventDefault) e.preventDefault();
      if (e && e.stopPropagation) e.stopPropagation();
      setOff(!isOff());
    }
    function ensureBtn() {
      if (btn || !document.body || !showButton) return;
      btn = document.createElement('button');
      btn.id = 'xm-snow-btn'; btn.type = 'button';
      btn.addEventListener('click', onBtnClick);
      var host = null;
      if (buttonHost) host = typeof buttonHost === 'string' ? document.querySelector(buttonHost) : buttonHost;
      if (!host) host = document.getElementById('rose-egg-row');
      if (!host) {
        var root = document.getElementById('sealwrite-root');
        if (root) {
          host = document.getElementById('xm-snow-btn-row');
          if (!host) { host = document.createElement('div'); host.id = 'xm-snow-btn-row'; root.appendChild(host); }
        }
      }
      (host || document.body).appendChild(btn);
      syncBtn();
    }

    function start() {
      if (disposed || !inSeason()) return false;
      if (!started) {
        started = true;
        dropCv = document.createElement('canvas'); dropCv.id = 'xm-snowdrop'; dropCv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:63;display:block';
        fallCv = document.createElement('canvas'); fallCv.id = 'xm-snowfall';
        document.body.appendChild(dropCv); document.body.appendChild(fallCv);
        dctx = dropCv.getContext('2d'); fctx = fallCv.getContext('2d');
        resize();
        try {
          mo = new MutationObserver(function () { if (running) scanDom(); });
          mo.observe(document.body, { childList: true, subtree: true });
        } catch (e) {}
        ensureBtn();
      }
      if (!isOff()) startLoop(); else stopLoop();
      syncBtn();
      return running;
    }

    /* 卸载运行期产物但保留监听（供 30s 季节轮询在非季节时使用，等明年还能再开） */
    function teardown() {
      stopLoop();
      if (mo) { try { mo.disconnect(); } catch (e) {} mo = null; }
      if (dropCv && dropCv.parentNode) dropCv.parentNode.removeChild(dropCv);
      if (fallCv && fallCv.parentNode) fallCv.parentNode.removeChild(fallCv);
      if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
      dropCv = null; fallCv = null; fctx = null; dctx = null; btn = null;
      chunks.length = 0; dust.length = 0; sparks.length = 0; flakes.length = 0;
      started = false;
    }

    function destroy() {
      if (disposed) return;
      disposed = true;
      teardown();
      if (pollId) { clearInterval(pollId); pollId = 0; }
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('neila:lang', onLang);
      window.removeEventListener('resize', resize);
      try { delete window.__NEILA_SNOW__; } catch (e) { window.__NEILA_SNOW__ = undefined; }
    }

    /* 句柄上的 setOff：写 localStorage + 立即生效 + 同步按钮 */
    function setOff(v) {
      writeOff(!!v);
      if (disposed) return;
      if (isOff()) stopLoop();
      else if (started) { resize(); startLoop(); }
      else start();
      syncBtn();
    }
    function toggle() { setOff(!isOff()); return !isOff(); }

    var handle = {
      version: VERSION,
      start: start,
      stop: function () { stopLoop(); syncBtn(); return false; },
      toggle: toggle,
      setOff: setOff,
      isOff: isOff,
      isRunning: function () { return running; },
      destroy: destroy
    };
    window.__NEILA_SNOW__ = handle;   /* 防重守卫（原版是 1；这里直接放句柄，仍为真值） */

    document.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true });
    document.addEventListener('neila:lang', onLang);
    window.addEventListener('resize', resize);

    start();
    pollId = setInterval(function () {
      if (disposed) return;
      if (!inSeason()) { if (started) teardown(); } else if (!started) start();
    }, 30000);

    return handle;
  }

  return { version: VERSION, mount: mount };
});
