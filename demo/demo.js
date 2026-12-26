/* demo.js — 演示页的开关：主题 night/paper、语言 zh/fr、season 参数。和雪核心逻辑无关。 */
(function () {
  'use strict';

  var html = document.documentElement;
  var K_THEME = 'neila_snow_demo_theme';
  var K_LANG = 'neila_lang';        /* 和原站同名的语言键，雪脚本的 useFr() 正是读它 */

  /* ---------- 主题 ---------- */
  var btnTheme = document.getElementById('btn-theme');
  function isDarkNow() { return html.dataset.theme !== 'paper'; }
  function applyTheme(th) {
    html.dataset.theme = th;
    try { localStorage.setItem(K_THEME, th); } catch (e) {}
    if (btnTheme) {
      btnTheme.textContent = th === 'paper' ? (useFr() ? '☀️ Papier' : '☀️ 白天') : (useFr() ? '🌙 Nuit' : '🌙 夜晚');
    }
  }
  var savedTheme = null;
  try { savedTheme = localStorage.getItem(K_THEME); } catch (e) {}
  applyTheme(savedTheme === 'paper' ? 'paper' : 'night');
  if (btnTheme) btnTheme.addEventListener('click', function () { applyTheme(isDarkNow() ? 'paper' : 'night'); });

  /* ---------- 语言 ---------- */
  var btnLang = document.getElementById('btn-lang');
  var hint = document.getElementById('hint');
  var TEXT = {
    zh: { hint: '点击卡片顶部积雪试试', lang: 'FR' },
    fr: { hint: 'Touche la neige des cartes', lang: '中文' }
  };
  function useFr() {
    var s = null;
    try { s = localStorage.getItem(K_LANG); } catch (e) {}
    return s === 'fr';
  }
  function applyLang(lang) {
    var fr = lang === 'fr';
    try { localStorage.setItem(K_LANG, fr ? 'fr' : 'zh'); } catch (e) {}
    html.lang = fr ? 'fr' : 'zh';
    if (hint) hint.textContent = fr ? TEXT.fr.hint : TEXT.zh.hint;
    if (btnLang) btnLang.textContent = fr ? TEXT.fr.lang : TEXT.zh.lang;
    if (btnTheme) btnTheme.textContent = isDarkNow() ? (fr ? '🌙 Nuit' : '🌙 夜晚') : (fr ? '☀️ Papier' : '☀️ 白天');
    /* 雪脚本监听 neila:lang，收到后按钮 aria/title 立刻换语言（原版行为） */
    document.dispatchEvent(new Event('neila:lang'));
  }
  applyLang(useFr() ? 'fr' : 'zh');
  if (btnLang) btnLang.addEventListener('click', function () { applyLang(useFr() ? 'zh' : 'fr'); });

  /* ---------- 挂载雪 ---------- */
  var seasonParam = false;
  try { seasonParam = /[?&]season=1\b/.test(location.search || ''); } catch (e) {}
  var note = document.getElementById('seasonNote');
  if (seasonParam && note) {
    note.textContent = '当前按原版季节门运行：只有巴黎时间 12/24–12/26 才会自动开雪。想随时看雪，去掉地址里的 ?season=1。';
  }
  if (window.NeilaSnow && typeof window.NeilaSnow.mount === 'function') {
    window.__snowDemo = window.NeilaSnow.mount({ forceSeason: !seasonParam });
  }
})();
