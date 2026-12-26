#!/usr/bin/env node
/* smoke.test.js — 纯 Node、零依赖（只用 node:vm / node:fs / node:path）
 * 用 mock DOM + mock Canvas 2D context + 虚拟时钟 驱动 src/snow.js，
 * 覆盖：季节门 / 卡片雪盖分支 / 点击塌雪与回积 / ❄✧ 开关 / 中法双语 / destroy 清理 / i18n 对齐。
 * 运行： node tests/smoke.test.js   （退出码 0 = 全部通过）
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('node:vm');

var ROOT = path.join(__dirname, '..');
var SNOW_JS = path.join(ROOT, 'src', 'snow.js');
var ORIG_I18N = path.join(ROOT, 'original', 'modules', 'snow', 'i18n.json');

var passed = 0, failed = 0;
function ok(cond, name, extra) {
  if (cond) { passed++; console.log('  PASS  ' + name + (extra ? '  — ' + extra : '')); }
  else { failed++; console.log('  FAIL  ' + name + (extra ? '  — ' + extra : '')); }
}
function section(t) { console.log('\n[' + t + ']'); }

/* ------------------------------------------------------------------ *
 *  mock DOM
 * ------------------------------------------------------------------ */
function makeStyle() {
  var s = {};
  var css = '';
  Object.defineProperty(s, 'cssText', {
    get: function () { return css; },
    set: function (v) {
      css = String(v);
      css.split(';').forEach(function (p) {
        var i = p.indexOf(':');
        if (i > 0) {
          var k = p.slice(0, i).trim().replace(/-([a-z])/g, function (m, c) { return c.toUpperCase(); });
          s[k] = p.slice(i + 1).trim();
        }
      });
    }
  });
  return s;
}

function makeCtx() {
  var c = {
    fillStyle: '#000', globalAlpha: 1, imageSmoothingEnabled: true,
    calls: { fillRect: 0, clearRect: 0, drawImage: 0, arc: 0, other: 0 },
    fillRects: [],      /* 自上次 clearRect 起的所有 fillRect（含当次的 fillStyle） */
    setTransform: function () { c.calls.other++; },
    save: function () {}, restore: function () {},
    beginPath: function () {}, fill: function () {}, stroke: function () {}, arc: function () {},
    clearRect: function () { c.calls.clearRect++; c.fillRects = []; },
    fillRect: function (x, y, w, h) {
      c.calls.fillRect++;
      c.fillRects.push({ x: x, y: y, w: w, h: h, fill: String(c.fillStyle) });
    },
    drawImage: function () { c.calls.drawImage++; }
  };
  return c;
}

/* ------------------------------------------------------------------ */

function El(tag, doc) {
  this.tagName = String(tag).toUpperCase();
  this.ownerDocument = doc;
  this.parentNode = null;
  this.children = [];
  this.attrs = {};
  this.listeners = {};
  this.style = makeStyle();
  this.dataset = {};
  this._text = '';
  this._classes = [];
  this.clientWidth = 0;
  this.width = 300; this.height = 150;
  this.__overflow = 'visible';
  this._rect = { left: 0, top: 0, right: 300, bottom: 150, width: 300, height: 150 };
  this._ctx = null;
}
Object.defineProperty(El.prototype, 'id', {
  get: function () { return this.attrs.id || ''; },
  set: function (v) { this.attrs.id = String(v); }
});
Object.defineProperty(El.prototype, 'className', {
  get: function () { return this._classes.join(' '); },
  set: function (v) { this._classes = String(v).split(/\s+/).filter(Boolean); }
});
Object.defineProperty(El.prototype, 'textContent', {
  get: function () { return this._text; },
  set: function (v) { this._text = String(v); }
});
Object.defineProperty(El.prototype, 'classList', {
  get: function () {
    var el = this;
    if (!el.__cl) {
      el.__cl = {
        add: function (c) { if (el._classes.indexOf(c) < 0) el._classes.push(c); },
        remove: function (c) { var i = el._classes.indexOf(c); if (i >= 0) el._classes.splice(i, 1); },
        contains: function (c) { return el._classes.indexOf(c) >= 0; },
        toggle: function (c, force) {
          var has = el._classes.indexOf(c) >= 0;
          if (force === undefined) force = !has;
          if (force && !has) el._classes.push(c);
          if (!force && has) el._classes.splice(el._classes.indexOf(c), 1);
          return force;
        }
      };
    }
    return el.__cl;
  }
});
El.prototype.appendChild = function (ch) {
  if (ch.parentNode) ch.parentNode.removeChild(ch);
  ch.parentNode = this; this.children.push(ch); return ch;
};
El.prototype.removeChild = function (ch) {
  var i = this.children.indexOf(ch);
  if (i >= 0) this.children.splice(i, 1);
  ch.parentNode = null; return ch;
};
El.prototype.setAttribute = function (k, v) { this.attrs[k] = String(v); };
El.prototype.getAttribute = function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; };
El.prototype.addEventListener = function (t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); };
El.prototype.removeEventListener = function (t, fn) {
  var a = this.listeners[t] || []; var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
};
El.prototype.dispatchEvent = function (ev) {
  ev = ev || {};
  if (!ev.type) ev.type = 'event';
  if (!ev.preventDefault) ev.preventDefault = function () {};
  if (!ev.stopPropagation) ev.stopPropagation = function () {};
  var a = (this.listeners[ev.type] || []).slice();
  for (var i = 0; i < a.length; i++) a[i].call(this, ev);
  return true;
};
El.prototype.getBoundingClientRect = function () {
  var r = this._rect;
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
};
El.prototype.getContext = function () {
  if (!this._ctx) this._ctx = makeCtx();
  return this._ctx;
};
Object.defineProperty(El.prototype, 'isConnected', {
  get: function () {
    var n = this;
    while (n) { if (n.__isDoc) return true; n = n.parentNode; }
    return false;
  }
});

/* ------------------------------------------------------------------ *
 *  environment
 * ------------------------------------------------------------------ */
function makeEnv(cfg) {
  cfg = cfg || {};
  var fixedMs = cfg.fixedDate ? Date.parse(cfg.fixedDate) : Date.parse('2027-01-15T12:00:00Z');
  var now = 0;                       /* 虚拟 performance.now() 毫秒 */
  var timers = [];                   /* {id,t,fn,interval} */
  var nextTimerId = 1;
  var rafQ = [];                     /* {id,cb} */
  var rafNext = 1;
  var allCtx = [];
  var store = {};
  var RealDate = Date;

  /* --- Date mock --- */
  function MockDate() {
    if (!(this instanceof MockDate)) return new RealDate(fixedMs).toString();
    if (arguments.length === 0) return new RealDate(fixedMs);
    return new (Function.prototype.bind.apply(RealDate, [null].concat(Array.prototype.slice.call(arguments))))();
  }
  MockDate.prototype = Object.create(RealDate.prototype);
  MockDate.now = function () { return fixedMs; };
  MockDate.parse = RealDate.parse;
  MockDate.UTC = RealDate.UTC;

  function Document() { this.__isDoc = true; }
  var doc = new Document();
  doc.documentElement = new El('html', doc);
  doc.documentElement.parentNode = doc;
  doc.body = new El('body', doc);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = function (tag) {
    var el = new El(tag, doc);
    if (String(tag).toLowerCase() === 'canvas') {
      var origGet = el.getContext.bind(el);
      el.getContext = function (t) {
        var c = origGet(t);
        if (allCtx.indexOf(c) < 0) { allCtx.push(c); }
        return c;
      };
    }
    return el;
  };
  function walk(node, fn) {
    for (var i = 0; i < node.children.length; i++) { fn(node.children[i]); walk(node.children[i], fn); }
  }
  function matchOne(el, sel) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel.charAt(0) === '#') return el.id === sel.slice(1);
    if (sel.charAt(0) === '.') return el.classList.contains(sel.slice(1));
    return el.tagName.toLowerCase() === sel.toLowerCase();
  }
  doc.querySelectorAll = function (selStr) {
    var toks = String(selStr).split(',');
    var out = [];
    walk(doc.documentElement, function (el) {
      for (var i = 0; i < toks.length; i++) if (matchOne(el, toks[i])) { out.push(el); return; }
    });
    return out;
  };
  doc.querySelector = function (selStr) { return doc.querySelectorAll(selStr)[0] || null; };
  doc.getElementById = function (id) {
    var found = null;
    walk(doc.documentElement, function (el) { if (!found && el.id === id) found = el; });
    return found;
  };
  doc.listeners = {};
  doc.addEventListener = function (t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); };
  doc.removeEventListener = function (t, fn) {
    var a = doc.listeners[t] || []; var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
  };
  doc.dispatchEvent = function (ev) {
    ev = ev || {};
    if (!ev.preventDefault) ev.preventDefault = function () {};
    if (!ev.stopPropagation) ev.stopPropagation = function () {};
    var a = (doc.listeners[ev.type] || []).slice();
    for (var i = 0; i < a.length; i++) a[i].call(doc, ev);
    return true;
  };

  var winListeners = {};
  var win = {
    innerWidth: cfg.innerWidth || 390,
    innerHeight: cfg.innerHeight || 844,
    devicePixelRatio: 2,
    listeners: winListeners,
    addEventListener: function (t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
    removeEventListener: function (t, fn) {
      var a = winListeners[t] || []; var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1);
    },
    dispatchEvent: function (ev) {
      var a = (winListeners[ev.type] || []).slice();
      for (var i = 0; i < a.length; i++) a[i].call(sandbox, ev);
    },
    matchMedia: function (q) { return { matches: q.indexOf('dark') >= 0 ? !!cfg.prefersDark : false }; }
  };

  function LocalStorage() {}
  LocalStorage.prototype.getItem = function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; };
  LocalStorage.prototype.setItem = function (k, v) { store[k] = String(v); };
  LocalStorage.prototype.removeItem = function (k) { delete store[k]; };
  var ls = new LocalStorage();

  function MutationObserverMock(cb) { this.cb = cb; this.connected = false; }
  MutationObserverMock.prototype.observe = function () { this.connected = true; };
  MutationObserverMock.prototype.disconnect = function () { this.connected = false; };
  MutationObserverMock.prototype.takeRecords = function () { return []; };

  function setTimeoutMock(fn, ms) {
    var id = nextTimerId++;
    timers.push({ id: id, t: now + (ms || 0), fn: fn, interval: null });
    return id;
  }
  function setIntervalMock(fn, ms) {
    var id = nextTimerId++;
    timers.push({ id: id, t: now + (ms || 0), fn: fn, interval: ms || 1 });
    return id;
  }
  function clearTimerMock(id) {
    for (var i = 0; i < timers.length; i++) if (timers[i].id === id) { timers.splice(i, 1); return; }
  }
  function rafMock(cb) { var id = rafNext++; rafQ.push({ id: id, cb: cb }); return id; }
  function cafMock(id) { for (var i = 0; i < rafQ.length; i++) if (rafQ[i].id === id) { rafQ.splice(i, 1); return; } }

  var sandbox = {
    document: doc,
    navigator: { language: cfg.language || 'zh-CN', userAgent: 'node-smoke' },
    localStorage: ls,
    performance: { now: function () { return now; } },
    requestAnimationFrame: rafMock,
    cancelAnimationFrame: cafMock,
    setTimeout: setTimeoutMock,
    clearTimeout: clearTimerMock,
    setInterval: setIntervalMock,
    clearInterval: clearTimerMock,
    MutationObserver: MutationObserverMock,
    getComputedStyle: function (el) {
      return {
        position: el.style.position || 'static',
        overflow: el.__overflow || 'visible',
        overflowY: el.__overflow || 'visible'
      };
    },
    console: console,
    Intl: Intl,
    /* window 上的属性直接铺到全局对象（vm 里 window === globalThis） */
    innerWidth: win.innerWidth,
    innerHeight: win.innerHeight,
    devicePixelRatio: win.devicePixelRatio,
    listeners: winListeners,
    addEventListener: win.addEventListener,
    removeEventListener: win.removeEventListener,
    dispatchEvent: win.dispatchEvent,
    matchMedia: win.matchMedia
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.Date = MockDate;
  vm.createContext(sandbox);
  vm.runInContext('this.window = this; this.self = this; this.globalThis = this;', sandbox);

  /* --- 虚拟时钟推进 --- */
  function step(dt) {
    dt = dt === undefined ? 16 : dt;
    now += dt;
    var rq = rafQ.slice(); rafQ.length = 0;
    for (var i = 0; i < rq.length; i++) rq[i].cb(now);
    var due = timers.filter(function (e) { return e.t <= now; }).sort(function (a, b) { return a.t - b.t; });
    for (var j = 0; j < due.length; j++) {
      var e = due[j];
      if (timers.indexOf(e) < 0) continue;
      if (e.interval) { e.t = now + e.interval; } else { timers.splice(timers.indexOf(e), 1); }
      e.fn();
    }
  }
  function advance(ms, dt) {
    dt = dt || 16;
    var left = ms;
    while (left > 0) { var d = Math.min(dt, left); step(d); left -= d; }
  }
  function totalFillRect() { return allCtx.reduce(function (a, c) { return a + c.calls.fillRect; }, 0); }
  function totalDrawImage() { return allCtx.reduce(function (a, c) { return a + c.calls.drawImage; }, 0); }
  function totalCalls() {
    return allCtx.reduce(function (a, c) {
      return a + c.calls.fillRect + c.calls.clearRect + c.calls.drawImage + c.calls.arc + c.calls.other;
    }, 0);
  }

  var code = fs.readFileSync(SNOW_JS, 'utf8');
  vm.runInContext(code, sandbox, { filename: 'src/snow.js' });

  return {
    sandbox: sandbox, document: doc, body: doc.body, docEl: doc.documentElement,
    ls: ls, step: step, advance: advance, now: function () { return now; },
    totalFillRect: totalFillRect, totalDrawImage: totalDrawImage, totalCalls: totalCalls,
    NeilaSnow: sandbox.NeilaSnow
  };
}

/* --- 卡片工厂 --- */
function addCard(env, cls, top, hidden) {
  var el = env.document.createElement('article');
  el.className = cls;
  el.__overflow = hidden ? 'hidden' : 'visible';
  el.clientWidth = 300;
  el._rect = { left: 20, top: top, right: 320, bottom: top + 160, width: 300, height: 160 };
  env.body.appendChild(el);
  return el;
}
function capOf(card) {
  for (var i = 0; i < card.children.length; i++) if (card.children[i].classList.contains('xm-cap-cv')) return card.children[i];
  return null;
}
/* 从雪盖 canvas 的 fillRect 记录里还原每条柱子的像素高度（排除冰凌色 #dceafb） */
function colHeights(ctx) {
  var map = new Map();
  ctx.fillRects.forEach(function (r) {
    if (r.fill === '#dceafb') return;
    map.set(r.x, (map.get(r.x) || 0) + r.h);
  });
  return map;
}
function maxCol(map) {
  var bk = null, bv = -1;
  map.forEach(function (v, k) { if (v > bv) { bv = v; bk = k; } });
  return { x: bk, h: bv };
}
function sumCols(map) { var s = 0; map.forEach(function (v) { s += v; }); return s; }

/* ================================================================== *
 *  测试 1：季节门
 * ================================================================== */
section('1. 季节门（mock Date = 2027-01-15，巴黎时间不在 12/24–12/26）');
(function () {
  var env = makeEnv({ fixedDate: '2027-01-15T12:00:00Z' });
  ok(typeof env.NeilaSnow === 'object' && typeof env.NeilaSnow.mount === 'function', 'window.NeilaSnow.mount 存在');

  var h = env.NeilaSnow.mount();
  ok(h && typeof h.destroy === 'function', 'mount() 返回句柄', Object.keys(h || {}).join(','));

  env.advance(600);
  ok(env.document.getElementById('xm-snowfall') === null, '非季节：不创建全屏雪花 canvas');
  ok(env.document.querySelectorAll('.xm-cap-cv').length === 0, '非季节：不挂卡片雪盖');
  ok(env.totalDrawImage() === 0, '非季节：无 drawImage（drawImage=' + env.totalDrawImage() + '）');
  ok(env.sandbox.__NEILA_SNOW__ === h, 'window.__NEILA_SNOW__ 已设防重标记');
  ok(env.NeilaSnow.mount() === null, '重复 mount() 被防重守卫挡下（返回 null）');

  h.destroy();
  ok(env.sandbox.__NEILA_SNOW__ === undefined, 'destroy() 后 __NEILA_SNOW__ 被删除，可再次 mount');

  var h2 = env.NeilaSnow.mount({ forceSeason: true });
  ok(!!h2, 'forceSeason:true 可绕过季节门');
  env.advance(500);
  ok(env.totalDrawImage() > 0, 'forceSeason:true 推进虚拟帧后有像素雪花 sprite 绘制（drawImage=' + env.totalDrawImage() + '）');
  ok(h2.isRunning() === true, 'isRunning() === true');
  h2.destroy();
})();

/* ================================================================== *
 *  测试 2：卡片雪盖（选择器 + overflow 分支）
 * ================================================================== */
section('2. 卡片雪盖 .xm-cap-cv（.lumicard / .rcard / .it 与 overflow:hidden 分支）');
(function () {
  var env = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  var c1 = addCard(env, 'lumicard', 120, false);
  var c2 = addCard(env, 'rcard overflow-hidden', 360, true);
  var c3 = addCard(env, 'it', 600, false);
  var other = addCard(env, 'plaindiv', 780, false);        /* 非目标选择器，不该挂雪 */

  var h = env.NeilaSnow.mount({ forceSeason: true });      /* 日期本身也在季节内 */
  env.advance(200);

  var cap1 = capOf(c1), cap2 = capOf(c2), cap3 = capOf(c3);
  ok(!!cap1 && !!cap2 && !!cap3, '三张卡片都挂上了 .xm-cap-cv');
  ok(capOf(other) === null, '非目标元素（.plaindiv）不挂雪盖');
  ok(cap1 && cap1.style.top === '-13px', '.lumicard(可见 overflow) → top:-13px', cap1 && cap1.style.top);
  ok(cap2 && cap2.style.top === '0px', '.rcard(overflow:hidden) → top:0px 内嵌分支', cap2 && cap2.style.top);
  ok(cap3 && cap3.style.top === '-13px', '.it → top:-13px', cap3 && cap3.style.top);
  ok(cap1 && cap1.style.zIndex === '6' && cap1.style.pointerEvents === 'none', '雪盖 z-index:6 + pointer-events:none',
    cap1 && (cap1.style.zIndex + ' / ' + cap1.style.pointerEvents));
  ok(cap1 && cap1.getAttribute('aria-hidden') === 'true', '雪盖 canvas aria-hidden="true"');
  ok(cap1 && cap1._ctx && cap1._ctx.calls.fillRect > 0, '雪盖小画布 fillRect > 0（真的画了雪）',
    cap1 && cap1._ctx ? String(cap1._ctx.calls.fillRect) : 'n/a');
  ok(cap1 && cap1.style.position === 'absolute' && cap1.style.width === '100%', '雪盖 style 为 position:absolute;width:100%');
  ok(env.document.getElementById('xm-snowfall') && env.document.getElementById('xm-snowdrop'), '两个全屏 canvas 已挂 body');
  var fallCtx = env.document.getElementById('xm-snowfall')._ctx;
  ok(fallCtx.calls.clearRect >= 5, '雪花层每帧 clearRect（防拖尾白带）', 'clearRect=' + fallCtx.calls.clearRect);
  ok(fallCtx.imageSmoothingEnabled === false, '雪花层 imageSmoothingEnabled === false（像素颗粒不糊边，与原版 L304 一致）');
  var mx = maxCol(colHeights(cap1._ctx));
  ok(mx.h > 0 && mx.h <= 12, '剖面柱高在合理范围（max=' + mx.h + 'px，origin max 10 + 2px 冰凌余量）');
  h.destroy();
})();

/* ================================================================== *
 *  测试 3：点击塌雪 → 粒子掉落 → 回积
 * ================================================================== */
section('3. 点击塌雪（pointerdown 命中雪盖）→ 挖缺口 + 粒子 → 雪回积');
(function () {
  var env = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  var card = addCard(env, 'lumicard', 200, false);
  var h = env.NeilaSnow.mount({ forceSeason: true });
  env.advance(200);

  var cap = capOf(card);
  var ctx = cap._ctx;
  var before = colHeights(ctx);
  var peak = maxCol(before);
  var r = card.getBoundingClientRect();
  var clickX = r.left + peak.x + 2;      /* 峰顶那一列的中心附近 */
  var clickY = r.top - 3;                /* 命中带 r.top-14 … r.top+4（外沿分支） */
  ok(peak.h > 2.2, '点击前峰顶柱高 > 2.2（满足触发阈值）', 'peak=' + peak.h + ' @x=' + peak.x);

  var dropCv = env.document.getElementById('xm-snowdrop');
  var dropBefore = dropCv._ctx.calls.fillRect;

  env.document.dispatchEvent({ type: 'pointerdown', clientX: clickX, clientY: clickY, pointerType: 'touch', button: 0 });

  var after = colHeights(ctx);
  var dug = (after.get(peak.x) || 0);
  ok(dug < peak.h * 0.6, '雪盖剖面出现低于初始 base 的列（挖缺口）', 'before=' + peak.h + ' → after=' + dug);
  ok(sumCols(after) < sumCols(before), '整条剖面总高度下降', sumCols(before) + ' → ' + sumCols(after));

  env.advance(64);       /* 跑几帧让粒子被绘制 */
  ok(dropCv._ctx.calls.fillRect > dropBefore, 'dropCv 上下文出现粒子 fillRect 绘制',
    dropBefore + ' → ' + dropCv._ctx.calls.fillRect);

  /* 点击「空白处」（卡片底下）不该触发 */
  var sumBefore = sumCols(colHeights(ctx));
  env.document.dispatchEvent({ type: 'pointerdown', clientX: r.left + 100, clientY: r.top + 120, pointerType: 'touch', button: 0 });
  ok(sumCols(colHeights(ctx)) === sumBefore, '未命中雪盖带的点击不产生任何变化');

  /* 推进 40 秒虚拟时间让 h 充分回积：
     原版每步按 dt*0.28 指数趋近 base，残差比例 (1-0.014)^800 ≈ 1.3e-5，
     必然触发产品代码的 `Math.abs(base-h) < 0.05` 精确吸附（h === base），
     因此 2px 量化后的柱高严格等于初始值，不受 Math.random() 剖面随机性影响。 */
  env.advance(40000, 50);
  var rec = colHeights(ctx);
  var recovered = rec.get(peak.x) || 0;
  ok(recovered > dug, '推进回积后缺口回升（h 向 base 回积）', dug + ' → ' + recovered);
  ok(recovered === peak.h, '充分回积后精确恢复初始量化柱高（h 已吸附回 base）', recovered + ' vs 初始 ' + peak.h);
  h.destroy();
})();

/* ================================================================== *
 *  测试 4：❄/✧ 开关按钮
 * ================================================================== */
section('4. #xm-snow-btn 开关（❄ 开 / ✧ 关 + localStorage neila_snow_off）');
(function () {
  var env = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  var card = addCard(env, 'lumicard', 200, false);
  var row = env.document.createElement('div'); row.id = 'rose-egg-row';
  env.body.appendChild(row);

  var h = env.NeilaSnow.mount({ forceSeason: true });
  env.advance(200);

  var btn = env.document.getElementById('xm-snow-btn');
  ok(!!btn, '按钮已创建 #xm-snow-btn');
  ok(btn && btn.parentNode === row, '按钮挂到了 #rose-egg-row（原版宿主回退链首项）');
  ok(btn && btn.textContent === '❄', '开启状态按钮文本 = ❄', btn && btn.textContent);
  ok(btn && btn.classList.contains('snow-on'), '开启状态带 class snow-on');
  ok(btn && btn.getAttribute('aria-pressed') === 'true', 'aria-pressed = true');
  var capCount0 = env.document.querySelectorAll('.xm-cap-cv').length;
  ok(capCount0 === 1, '开启时有 1 张雪盖', String(capCount0));

  var fallCv = env.document.getElementById('xm-snowfall');
  /* 点一下 → 关 */
  btn.dispatchEvent({ type: 'click' });
  ok(env.ls.getItem('neila_snow_off') === '1', "localStorage['neila_snow_off'] === '1'", String(env.ls.getItem('neila_snow_off')));
  ok(btn.textContent === '✧', '关闭后按钮文本 = ✧', btn.textContent);
  ok(!btn.classList.contains('snow-on'), '关闭后移除 snow-on');
  ok(btn.getAttribute('aria-pressed') === 'false', '关闭后 aria-pressed = false');
  ok(env.document.querySelectorAll('.xm-cap-cv').length === 0, '雪盖 canvas 从 DOM 移除', String(env.document.querySelectorAll('.xm-cap-cv').length));
  ok(fallCv.style.display === 'none' && env.document.getElementById('xm-snowdrop').style.display === 'none',
    '全屏 canvas display = none', fallCv.style.display + '/' + env.document.getElementById('xm-snowdrop').style.display);
  ok(h.isOff() === true && h.isRunning() === false, 'isOff()=true 且 isRunning()=false');

  /* 再点一下 → 开 */
  btn.dispatchEvent({ type: 'click' });
  ok(env.ls.getItem('neila_snow_off') === '0', "再点一次 → 'neila_snow_off' === '0'", String(env.ls.getItem('neila_snow_off')));
  ok(btn.textContent === '❄', '文本恢复 ❄', btn.textContent);
  ok(env.document.querySelectorAll('.xm-cap-cv').length === 1, '雪盖重新挂载', String(env.document.querySelectorAll('.xm-cap-cv').length));
  ok(fallCv.style.display === 'block', '全屏 canvas display = block', fallCv.style.display);
  ok(h.isRunning() === true, 'isRunning() 恢复 true');

  /* 句柄 API 等价可控 */
  h.setOff(true);
  ok(h.isOff() === true && btn.textContent === '✧' && !h.isRunning(), 'handle.setOff(true) 等价于点按钮');
  h.toggle();
  ok(h.isOff() === false && h.isRunning() === true, 'handle.toggle() 切回开启');
  h.stop();
  ok(h.isRunning() === false && env.document.querySelectorAll('.xm-cap-cv').length === 0, 'handle.stop() 停止并移除雪盖');
  h.start();
  ok(h.isRunning() === true, 'handle.start() 重新启动');

  /* 刷新后记忆：新环境里 neila_snow_off=1 应先处于关 */
  var env2 = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  env2.ls.setItem('neila_snow_off', '1');
  addCard(env2, 'lumicard', 200, false);
  var h2 = env2.NeilaSnow.mount({ forceSeason: true });
  env2.advance(100);
  var btn2 = env2.document.getElementById('xm-snow-btn');
  ok(btn2 && btn2.textContent === '✧' && h2.isRunning() === false, '记忆生效：neila_snow_off=1 时初始为关（✧）');
  h2.destroy();
  h.destroy();
})();

/* ================================================================== *
 *  测试 5：中法双语（neila:lang）
 * ================================================================== */
section('5. 语言切换（localStorage neila_lang / neila:lang 事件）');
(function () {
  var env = makeEnv({ fixedDate: '2026-12-25T10:00:00Z', language: 'zh-CN' });
  addCard(env, 'lumicard', 200, false);
  var h = env.NeilaSnow.mount({ forceSeason: true });
  env.advance(100);
  var btn = env.document.getElementById('xm-snow-btn');
  ok(btn.getAttribute('aria-label') === '下雪中 · 点击关掉雪花', '默认中文 aria-label', btn.getAttribute('aria-label'));

  env.ls.setItem('neila_lang', 'fr');
  env.document.dispatchEvent({ type: 'neila:lang' });
  ok(/^Neige /.test(btn.getAttribute('aria-label')), 'fr 后 aria-label 变法语 Neige …', btn.getAttribute('aria-label'));
  ok(btn.title === btn.getAttribute('aria-label'), 'title 与 aria-label 同步');
  ok(btn.getAttribute('aria-label') === 'Neige activée · toucher pour l’arrêter', '法语开启文案与 i18n.json 一致');

  btn.dispatchEvent({ type: 'click' });   /* 关掉 → 法语「关」文案 */
  ok(btn.getAttribute('aria-label') === 'Neige désactivée · toucher pour la relancer', '法语关闭文案与 i18n.json 一致', btn.getAttribute('aria-label'));

  env.ls.setItem('neila_lang', 'zh');
  env.document.dispatchEvent({ type: 'neila:lang' });
  ok(btn.getAttribute('aria-label') === '下雪已关 · 点击打开雪花', '切回中文（关闭态文案）', btn.getAttribute('aria-label'));

  /* labels option 覆盖 */
  h.destroy();
  env.ls.setItem('neila_lang', 'zh');
  var env3 = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  addCard(env3, 'lumicard', 200, false);
  var h3 = env3.NeilaSnow.mount({ forceSeason: true, labels: { zh: { on: '自定义开', off: '自定义关' }, fr: { on: 'Perso on', off: 'Perso off' } } });
  env3.advance(100);
  var b3 = env3.document.getElementById('xm-snow-btn');
  ok(b3.getAttribute('aria-label') === '自定义开', 'options.labels 覆盖生效', b3.getAttribute('aria-label'));
  env3.ls.setItem('neila_lang', 'fr');
  env3.document.dispatchEvent({ type: 'neila:lang' });
  ok(b3.getAttribute('aria-label') === 'Perso on', 'options.labels.fr 生效', b3.getAttribute('aria-label'));
  h3.destroy();

  /* showButton:false */
  var env4 = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  addCard(env4, 'lumicard', 200, false);
  var h4 = env4.NeilaSnow.mount({ forceSeason: true, showButton: false });
  env4.advance(100);
  ok(env4.document.getElementById('xm-snow-btn') === null, 'showButton:false → 不创建按钮');
  h4.setOff(true);
  ok(h4.isOff() === true && h4.isRunning() === false && env4.document.querySelectorAll('.xm-cap-cv').length === 0,
    'showButton:false 仍可用 setOff 控制');
  h4.setOff(false);
  ok(h4.isRunning() === true, 'setOff(false) 恢复运行');
  h4.destroy();

  /* 自定义 selectors */
  var env5 = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  var cA = addCard(env5, 'lumicard', 120, false);
  var cB = addCard(env5, 'my-card', 320, false);
  var h5 = env5.NeilaSnow.mount({ forceSeason: true, selectors: ['.my-card'] });
  env5.advance(100);
  ok(capOf(cB) && !capOf(cA), 'options.selectors 数组生效（只挂 .my-card）');
  h5.destroy();
  h.destroy();
})();

/* ================================================================== *
 *  测试 6：destroy 彻底清理
 * ================================================================== */
section('6. destroy() 彻底清理（DOM / 标记 / 监听 / 定时器）');
(function () {
  var env = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  var c1 = addCard(env, 'lumicard', 200, false);
  var c2 = addCard(env, 'rcard overflow-hidden', 420, true);
  var h = env.NeilaSnow.mount({ forceSeason: true });
  env.advance(300);
  ok(env.document.querySelectorAll('.xm-cap-cv').length === 2, 'destroy 前有 2 张雪盖');
  ok(env.totalDrawImage() > 0, 'destroy 前有雪花绘制');

  h.destroy();
  ok(env.document.getElementById('xm-snowfall') === null, '#xm-snowfall 已从 body 移除');
  ok(env.document.getElementById('xm-snowdrop') === null, '#xm-snowdrop 已从 body 移除');
  ok(env.document.getElementById('xm-snow-btn') === null, '#xm-snow-btn 已移除');
  ok(env.document.querySelectorAll('.xm-cap-cv').length === 0, '卡片内 .xm-cap-cv 清空');
  ok(c1.children.length === 0 && c2.children.length === 0, '两张卡片子节点均被清空');
  ok(env.sandbox.__NEILA_SNOW__ === undefined, 'window.__NEILA_SNOW__ 被清除');
  ok((env.document.listeners.pointerdown || []).length === 0, 'document pointerdown 监听已移除');
  ok((env.document.listeners['neila:lang'] || []).length === 0, 'document neila:lang 监听已移除');
  ok((env.sandbox.listeners.resize || []).length === 0, 'window resize 监听已移除');

  var before = env.totalCalls();
  env.advance(1000);
  ok(env.totalCalls() === before, 'destroy 后继续推进帧不再产生任何 2D 绘制调用', before + ' → ' + env.totalCalls());

  /* destroy 后可重新 mount */
  var h2 = env.NeilaSnow.mount({ forceSeason: true });
  env.advance(200);
  ok(!!h2 && env.document.getElementById('xm-snowfall') !== null && env.document.querySelectorAll('.xm-cap-cv').length === 2,
    'destroy 后可重新 mount 并恢复全部功能');
  h2.destroy();

  /* 季节轮询：非季节时 teardown（30s 后） */
  var envS = makeEnv({ fixedDate: '2026-12-25T10:00:00Z' });
  addCard(envS, 'lumicard', 200, false);
  var hs = envS.NeilaSnow.mount({ forceSeason: false });   /* 12/25 → 在季节内，会启动 */
  envS.advance(200);
  ok(envS.document.getElementById('xm-snowfall') !== null, '12/25（巴黎）默认应自动开启');
  hs.destroy();
})();

/* ================================================================== *
 *  测试 7：i18n key 对齐
 * ================================================================== */
section('7. original/modules/snow/i18n.json 的 zh/fr key 集合对齐');
(function () {
  var j = JSON.parse(fs.readFileSync(ORIG_I18N, 'utf8'));
  var zh = Object.keys(j.zh || {}).sort();
  var fr = Object.keys(j.fr || {}).sort();
  ok(JSON.stringify(zh) === JSON.stringify(fr), 'zh/fr key 排序后完全相等', '{' + zh.join(',') + '} vs {' + fr.join(',') + '}');
  ok(j.zh && j.fr && Object.keys(j.zh).length === 2, 'i18n 含 zh/fr 且各 2 条');
  var src = fs.readFileSync(path.join(ROOT, 'src', 'snow.js'), 'utf8');
  ok(src.indexOf(j.zh.snowOnLabel) >= 0 && src.indexOf(j.zh.snowOffLabel) >= 0, '独立版默认中文文案与 i18n.json 一致');
  ok(src.indexOf(j.fr.snowOnLabel) >= 0 && src.indexOf(j.fr.snowOffLabel) >= 0, '独立版默认法语文案与 i18n.json 一致');
})();

/* ================================================================== *
 *  测试 8：独立 demo 静态约束
 * ================================================================== */
section('8. demo 静态约束（无 module / 无 fetch / 无外链）');
(function () {
  function stripComments(s) {
    return s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  }
  function checkHtml(p) {
    var raw = fs.readFileSync(p, 'utf8');
    var s = stripComments(raw);
    var rel = path.relative(ROOT, p);
    ok(s.indexOf('type="module"') < 0 && s.indexOf("type='module'") < 0, rel + ' 不含 type="module"');
    ok(s.indexOf('fetch(') < 0, rel + ' 不含 fetch(');
    ok(!/(src|href)\s*=\s*["']https?:\/\//.test(s), rel + ' 不含 http(s) 外链脚本/样式');
    ok(!/https?:\/\//.test(s), rel + ' 正文里也没有任何 http(s) 链接');
    return raw;
  }
  var idx = checkHtml(path.join(ROOT, 'index.html'));
  checkHtml(path.join(ROOT, 'extras', 'weather-snow.html'));
  ok(/<script src="src\/snow\.js\?v=[0-9a-f]{8}"><\/script>/.test(idx), 'index.html 用带版本号的普通 <script src="src/snow.js?v=..."> 引入');
  ok(idx.indexOf('src/snow.css?v=') > 0, 'index.html 引入带版本号的 src/snow.css?v=');
  /* ?v= 必须等于被引用文件真实 md5 前 8 位（防浏览器 immutable/minis:// 缓存旧资源） */
  (function () {
    var refs = [];
    var re = /(?:src|href)="((?:src|demo)\/[^"?]+\.(?:css|js))\?v=([0-9a-f]{8})"/g, m;
    while ((m = re.exec(idx))) refs.push({ file: m[1], v: m[2] });
    ok(refs.length === 4, 'index.html 的 4 个本地 css/js 引用均带 ?v= 版本号', 'found=' + refs.length);
    var bad = refs.filter(function (r) {
      var md5 = require('crypto').createHash('md5').update(fs.readFileSync(path.join(ROOT, r.file))).digest('hex').slice(0, 8);
      return md5 !== r.v;
    });
    ok(bad.length === 0, '?v= 版本号与文件真实 md5 前 8 位完全一致', JSON.stringify(refs.map(function (r) { return r.file + '?v=' + r.v; })));
  })();
  var scriptFiles = ['demo/demo.js'];
  scriptFiles.forEach(function (f) {
    var raw = fs.readFileSync(path.join(ROOT, f), 'utf8');
    var s = stripComments(raw);
    ok(s.indexOf('fetch(') < 0 && !/https?:\/\//.test(s), f + ' 无 fetch / 无外链');
    ok(s.indexOf('forceSeason') >= 0, f + ' 传入 forceSeason 选项');
    ok(s.indexOf("dataset.theme") >= 0, f + ' 支持主题切换（dataset.theme）');
    ok(s.indexOf('neila:lang') >= 0, f + ' 触发 neila:lang 语言事件');
  });
  var html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok(/lumicard/.test(html) && /rcard/.test(html) && /\bclass="it\b/.test(html), 'demo 混用 .lumicard / .rcard / .it 卡片');
  var cards = (html.match(/<article class="/g) || []).length;
  ok(cards >= 8 && cards <= 12, '模拟卡片 8~10 张左右（实际 ' + cards + ' 张）');
  ok((html.match(/overflow-hidden/g) || []).length >= 2, '至少 2 张 overflow:hidden 卡片');
  ok(html.indexOf('id="rose-egg-row"') > 0, '提供 #rose-egg-row 作为原版按钮宿主');
  ok(html.indexOf('?season=1') > 0 || html.indexOf('season=1') > 0, '演示页注明 ?season=1 季节门体验');
})();

/* ================================================================== *
 *  汇总
 * ================================================================== */
console.log('\n==============================');
console.log('  PASS ' + passed + '   FAIL ' + failed);
console.log('==============================');
if (failed > 0) process.exit(1);
process.exit(0);
