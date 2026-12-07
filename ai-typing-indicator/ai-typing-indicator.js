/*!
 * AiTypingIndicator —— AI「正在输入 / 正在思考」指示器（零依赖，原生 DOM）
 *
 * 四种形态：
 *   shimmer  动态图标，首次轮播和主动更新时各扫一次高光，重复轮播轻柔淡入
 *   wave     文字逐字起伏（没有图标）
 *   dots     三个依次弹起的点（默认带气泡）
 *   matrix   3×3 点阵，由中心向外扩散
 *
 * 用法：
 *   const ati = new AiTypingIndicator(document.getElementById('slot'), {
 *     variant: 'shimmer',       // 'shimmer' | 'wave' | 'dots' | 'matrix'
 *     label: 'Thinking',        // 状态名称，phrases 为空时也是当前文案
 *     phrases: ['Thinking', 'Searching the web', 'Reading 4 sources', 'Running the code', 'Writing'],
 *                               // 也可以是 [{ label, icon }]，icon: think | search | read | write | code
 *     icon: undefined,          // phrases 为空时指定图标；不给就按文案关键词自动匹配
 *     interval: 2400,           // 每条文案停留多久（ms），最小 600
 *     showElapsed: false,       // 本次任务累计时间（shimmer / wave），如 9s、3:01、1:00:00
 *     announce: true,           // 由宿主统一播报时传 false，也可通过 update() 切换
 *     bubble: true,             // dots 是否带气泡
 *     size: 'md',               // 'sm' 13px | 'md' 14px | 'lg' 16px
 *     className: '',            // 追加到根节点上的类名（写颜色等覆盖用）
 *   });
 *   ati.update({ phrases: [], label: 'Reading the document', icon: 'read' }); // 接收真实阶段事件
 *   ati.destroy();              // 任务完成或取消。新任务创建新实例，计时从头开始
 *
 * 主题跟随最近的 .dark / .light，未指定时使用系统偏好。
 * 原生 ES 模块入口为 ai-typing-indicator.mjs，支持默认导出与具名导出 AiTypingIndicator。
 * 减弱动态效果：自动遵循系统的 prefers-reduced-motion。
 */
(function (root, factory) {
  var Indicator = factory();
  if (typeof module === 'object' && module.exports) module.exports = Indicator;
  else root.AiTypingIndicator = Indicator;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ───────── 动效参数 ───────── */
  var EASE_CSS = 'cubic-bezier(0.23, 1, 0.32, 1)';
  var SIZES = { sm: 13, md: 14, lg: 16 };
  var MIN_INTERVAL = 600;
  var SWAP_MS = 230;
  var WAVE_LIMIT = 24; // 一个波次内的活动字数，较长文案的其余部分保持可读

  /* ───────── 文案 → 图标 ───────── */
  var ICON_RULES = [
    // 英文关键词只在词首匹配，避免 latest 命中 test、profile 命中 file
    // 中文和日文没有词边界，按词直接匹配（实行 / 実行、检索 / 検索 等两种字形都列出）
    [/\b(?:search|brows|look|find|web|query)|搜索|检索|查找|查询|浏览|検索|調べ|探し|ウェブ/i, 'search'],
    [/\b(?:read|source|scan|review|analy|doc|file)|阅读|读取|分析|文档|文件|読|解析|確認|資料|ファイル/i, 'read'],
    [/\b(?:code|run|build|compil|debug|test|execut)|运行|编译|执行|测试|代码|调试|構築|実行|コード|ビルド|テスト|デバッグ/i, 'code'],
    [/\b(?:writ|draft|typ|compos|answer|reply|respond)|撰写|起草|回复|回答|编写|输入|書|作成|執筆|返信|入力/i, 'write']
  ];
  function iconFor(label) {
    for (var i = 0; i < ICON_RULES.length; i++) {
      if (ICON_RULES[i][0].test(label)) return ICON_RULES[i][1];
    }
    return 'think';
  }
  function buildList(props) {
    var list = [];
    if (Array.isArray(props.phrases)) {
      props.phrases.forEach(function (phrase) {
        var item = typeof phrase === 'string' ? { label: phrase } : phrase;
        if (item && typeof item.label === 'string') {
          list.push({ label: item.label, icon: item.icon || iconFor(item.label) });
        }
      });
    }
    if (!list.length) list.push({ label: props.label, icon: props.icon || iconFor(props.label) });
    return list;
  }

  /* ───────── 图标 ───────── */
  var SVG_OPEN = '<svg viewBox="0 0 24 24" width="1.3em" height="1.3em" fill="none" stroke="currentColor"' +
    ' stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">';
  var ICONS = {
    // 三个点连成三角形，整体缓慢旋转，每个点轮流闪一下
    think: '<g class="ati-constellation">' +
      '<path d="M12 5.25 17.85 15.4H6.15z" stroke-width="1.25" opacity="0.22"></path>' +
      '<circle cx="12" cy="5.25" r="2.15" fill="currentColor" stroke="none" class="ati-star" style="animation-delay: 0s;"></circle>' +
      '<circle cx="17.85" cy="15.4" r="2.15" fill="currentColor" stroke="none" class="ati-star" style="animation-delay: 0.45s;"></circle>' +
      '<circle cx="6.15" cy="15.4" r="2.15" fill="currentColor" stroke="none" class="ati-star" style="animation-delay: 0.9s;"></circle>' +
      '</g>',
    // 放大镜四处张望，右上角的星芒闪烁
    search: '<g class="ati-lens"><circle cx="10" cy="10.5" r="5.25"></circle><path d="m14 14.5 4.25 4.25"></path></g>' +
      '<path d="M18.5 2.75c.25 1.45.95 2.15 2.4 2.4-1.45.25-2.15.95-2.4 2.4-.25-1.45-.95-2.15-2.4-2.4 1.45-.25 2.15-.95 2.4-2.4z"' +
      ' fill="currentColor" stroke-width="1" class="ati-spark"></path>',
    // 右页翻过书脊落到左边
    read: '<path d="M12 6.75C10 5.5 7 5.1 3.5 5.5v12.25c3.5-.4 6.5 0 8.5 1.25"></path>' +
      '<path d="M12 6.75c2-1.25 5-1.65 8.5-1.25v12.25c-3.5-.4-6.5 0-8.5 1.25"></path>' +
      '<path d="M12 6.75V19" opacity="0.35"></path>' +
      '<path d="M12 6.75c1.6-1 4-1.45 6.75-1.3v12.1c-2.75-.2-5.15.25-6.75 1.25" class="ati-page"></path>',
    // 三行字依次写出来
    write: '<path d="M5 7h14" pathLength="1" class="ati-ink ati-ink-1"></path>' +
      '<path d="M5 12h14" pathLength="1" class="ati-ink ati-ink-2"></path>' +
      '<path d="M5 17h8" pathLength="1" class="ati-ink ati-ink-3"></path>',
    // 尖括号一张一合，光标闪烁
    code: '<path d="m8 7.5-4.5 4.5L8 16.5" class="ati-bracket"></path>' +
      '<path d="m16 7.5 4.5 4.5-4.5 4.5" class="ati-bracket ati-bracket-r"></path>' +
      '<path d="M12 8.5v7" stroke-width="2" class="ati-caret"></path>'
  };
  function svg(kind) {
    var shape = Object.prototype.hasOwnProperty.call(ICONS, kind) ? ICONS[kind] : ICONS.think;
    return SVG_OPEN + shape + '</svg>';
  }

  /* ───────── 样式（只注入一次） ───────── */
  var STYLE_ID = 'ati-style';
  var lightTheme = '--ati-ink:#71717a;--ati-ink-wide:oklch(55.2% 0.016 285.938);--ati-theme-dim:#62626c;--ati-theme-bright:#18181b;--ati-bubble:#fff;--ati-bubble-wide:#fff;--ati-shadow:0 0 0 1px rgba(0,0,0,.08),0 1px 2px rgba(0,0,0,.05)';
  var darkTheme = '--ati-ink:#a1a1aa;--ati-ink-wide:oklch(70.5% 0.015 286.067);--ati-theme-dim:#a1a1aa;--ati-theme-bright:#fafafa;--ati-bubble:#18181b;--ati-bubble-wide:oklch(21% 0.006 285.885);--ati-shadow:0 0 0 1px rgba(255,255,255,.06)';
  var CSS = [
    ':root{' + lightTheme + '}',
    '@media (prefers-color-scheme:dark){:root{' + darkTheme + '}}',
    '.light{' + lightTheme + '}.dark{' + darkTheme + '}',
    '.ati-root {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  color: var(--ati-ink);',
    '  --ati-dim: var(--ati-theme-dim);',
    '  --ati-bright: var(--ati-theme-bright);',
    '}',
    '.ati-row { display: inline-flex; align-items: center; }',
    '.ati-root, .ati-row, .ati-main { min-inline-size: 0; max-inline-size: 100%; }',
    '.ati-status-text { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }',
    '.ati-root[data-ati-paused] * { animation-play-state: paused !important; }',
    '',
    '/* dots */',
    '.ati-bubble {',
    '  display: inline-flex;',
    '  align-items: center;',
    '  padding: 0.9em 1.05em;',
    '  border-radius: 1.4em 1.4em 1.4em 0.45em;',
    '  background: var(--ati-bubble);',
    '  box-shadow: var(--ati-shadow);',
    '}',
    '@supports (color:oklch(50% 0 0)){.ati-root{color:var(--ati-ink-wide)}.ati-bubble{background:var(--ati-bubble-wide)}}',
    '.ati-dots { display: inline-flex; height: 1em; align-items: center; gap: 0.32em; }',
    '.ati-dot {',
    '  width: 0.5em;',
    '  height: 0.5em;',
    '  border-radius: 9999px;',
    '  background-color: currentColor;',
    '  animation: ati-dot 1.32s cubic-bezier(0.45, 0, 0.55, 1) infinite;',
    '}',
    '',
    '/* matrix */',
    '.ati-matrix { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.22em; }',
    '.ati-cell {',
    '  width: 0.36em;',
    '  height: 0.36em;',
    '  border-radius: 9999px;',
    '  background-color: currentColor;',
    '  animation: ati-cell 1.5s cubic-bezier(0.45, 0, 0.55, 1) infinite;',
    '}',
    '',
    '/* shimmer / wave */',
    '.ati-main { display: inline-flex; align-items: center; gap: 0.55em; line-height: 1.3; }',
    '.ati-icon {',
    '  position: relative;',
    '  display: grid;',
    '  width: 1.3em;',
    '  height: 1.3em;',
    '  flex-shrink: 0;',
    '  place-items: center;',
    '}',
    '.ati-icon-item { display: grid; grid-column: 1; grid-row: 1; place-items: center; }',
    '.ati-icon-item svg { display: block; }',
    '.ati-label {',
    '  position: relative;',
    '  display: block;',
    '  min-inline-size: 0;',
    '  overflow: hidden;',
    '  padding-top: 0.25em;',
    '  padding-bottom: 0.25em;',
    '}',
    '.ati-label-inner { display: grid; position: relative; grid-template-columns: minmax(0, 1fr); font-weight: 500; }',
    '.ati-text {',
    '  grid-column: 1;',
    '  grid-row: 1;',
    '  min-inline-size: 0;',
    '  white-space: pre-wrap;',
    '  overflow-wrap: anywhere;',
    '}',
    '.ati-leaving { position: absolute; inset-inline-start: 0; inset-block-start: 0; pointer-events: none; }',
    '.ati-elapsed {',
    '  flex: none;',
    '  white-space: nowrap;',
    '  font-variant-numeric: tabular-nums;',
    '  color: var(--ati-dim);',
    '}',
    '',
    '/* Shimmer：一道高光从右向左扫过文字 */',
    '.ati-shimmer {',
    '  color: var(--ati-dim);',
    '  --ati-sheen: linear-gradient(90deg, var(--ati-dim) 38%, var(--ati-bright) 50%, var(--ati-dim) 62%);',
    '  background-size: 260% 100%;',
    '  -webkit-background-clip: text;',
    '  background-clip: text;',
    '}',
    '@supports ((background-clip: text) or (-webkit-background-clip: text)) {',
    '  .ati-shimmer { animation: ati-shimmer 1.5s linear; }',
    '}',
    '.ati-shimmer.ati-steady { animation: none; }',
    '@keyframes ati-shimmer {',
    '  0%, 100% { color: transparent; background-image: var(--ati-sheen); }',
    '  from { background-position: 100% 0; }',
    '  to { background-position: 0% 0; }',
    '}',
    '',
    '/* Dots：每个点略微升起、变亮，再落回；不过冲 */',
    '@keyframes ati-dot {',
    '  0%, 56%, 100% { transform: translateY(0); opacity: 0.32; }',
    '  28% { transform: translateY(-0.28em); opacity: 1; }',
    '}',
    '',
    '/* Wave：字母一个接一个抬起 */',
    '.ati-word { display: inline-block; max-inline-size: 100%; }',
    '.ati-letter { display: inline-block; white-space: pre; color: var(--ati-bright); animation: ati-letter 1.6s cubic-bezier(0.45, 0, 0.55, 1) infinite; }',
    '@keyframes ati-letter {',
    '  0%, 48%, 100% { transform: translateY(0); opacity: 0.72; }',
    '  22% { transform: translateY(-0.14em); opacity: 1; }',
    '}',
    '',
    '/* Matrix：一圈圈的点由中心向外鼓胀、变亮 */',
    '@keyframes ati-cell {',
    '  0%, 64%, 100% { transform: scale(0.55); opacity: 0.22; }',
    '  28% { transform: scale(1); opacity: 1; }',
    '}',
    '',
    '/* Think：整体缓慢旋转，每个点轮流变亮 */',
    '.ati-constellation { transform-origin: 12px 12px; animation: ati-revolve 4.8s linear infinite; }',
    '@keyframes ati-revolve { to { transform: rotate(360deg); } }',
    '.ati-star { transform-box: fill-box; transform-origin: center; animation: ati-twinkle 1.35s ease-in-out infinite; }',
    '@keyframes ati-twinkle {',
    '  0%, 100% { transform: scale(0.62); opacity: 0.4; }',
    '  45% { transform: scale(1); opacity: 1; }',
    '}',
    '',
    '/* Search：镜片绕一圈，星芒闪烁 */',
    '.ati-lens { animation: ati-lens 2s cubic-bezier(0.45, 0, 0.55, 1) infinite; }',
    '@keyframes ati-lens {',
    '  0%, 100% { transform: translate(0, 0); }',
    '  25% { transform: translate(2.75px, -2px); }',
    '  50% { transform: translate(3.5px, 1.25px); }',
    '  75% { transform: translate(0.75px, 2.5px); }',
    '}',
    '.ati-spark { transform-box: fill-box; transform-origin: center; animation: ati-glint 1.4s ease-in-out infinite; }',
    '@keyframes ati-glint {',
    '  0%, 100% { transform: scale(0.55) rotate(0deg); opacity: 0.45; }',
    '  50% { transform: scale(1) rotate(45deg); opacity: 1; }',
    '}',
    '',
    '/* Read：右页翻过书脊落到左边，接着翻下一页 */',
    '.ati-page { transform-origin: 12px 12px; animation: ati-page 1.6s cubic-bezier(0.65, 0, 0.35, 1) infinite; }',
    '@keyframes ati-page {',
    '  0%, 18% { transform: scaleX(1); opacity: 0; }',
    '  22% { transform: scaleX(1); opacity: 1; }',
    '  78% { transform: scaleX(-1); opacity: 1; }',
    '  86%, 100% { transform: scaleX(-1); opacity: 0; }',
    '}',
    '',
    '/* Write：三行字依次写出 */',
    '.ati-ink { stroke-dasharray: 1; stroke-dashoffset: 1; animation: 2.4s cubic-bezier(0.65, 0, 0.35, 1) infinite; }',
    '.ati-ink-1 { animation-name: ati-ink-1; }',
    '.ati-ink-2 { animation-name: ati-ink-2; }',
    '.ati-ink-3 { animation-name: ati-ink-3; }',
    '@keyframes ati-ink-1 { 0% { stroke-dashoffset: 1; opacity: 1; } 22%, 82% { stroke-dashoffset: 0; opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 0; } }',
    '@keyframes ati-ink-2 { 0%, 22% { stroke-dashoffset: 1; opacity: 1; } 44%, 82% { stroke-dashoffset: 0; opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 0; } }',
    '@keyframes ati-ink-3 { 0%, 44% { stroke-dashoffset: 1; opacity: 1; } 60%, 82% { stroke-dashoffset: 0; opacity: 1; } 100% { stroke-dashoffset: 0; opacity: 0; } }',
    '',
    '/* Code：尖括号一张一合，光标闪烁 */',
    '.ati-bracket { animation: ati-bracket-l 1.6s cubic-bezier(0.45, 0, 0.55, 1) infinite; }',
    '.ati-bracket-r { animation-name: ati-bracket-r; }',
    '@keyframes ati-bracket-l { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(-2.25px); } }',
    '@keyframes ati-bracket-r { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(2.25px); } }',
    '.ati-caret { animation: ati-caret 1.1s steps(1, end) infinite; }',
    '@keyframes ati-caret { 0%, 50% { opacity: 1; } 50.01%, 100% { opacity: 0; } }',
    '',
    '@media (prefers-reduced-motion: reduce) {',
    '  .ati-lens, .ati-spark, .ati-page, .ati-bracket, .ati-caret { animation: none !important; }',
    '  .ati-ink { animation: none; stroke-dashoffset: 0; }',
    '  .ati-page { opacity: 0; }',
    '  .ati-shimmer, .ati-letter { animation: none; color: inherit; background: none; }',
    '  .ati-dot { animation: none; opacity: 0.55; }',
    '  .ati-cell { animation: none; opacity: 0.4; transform: scale(0.8); }',
    '  .ati-constellation, .ati-star { animation: none; }',
    '}',
    '@media (forced-colors: active) {',
    '  .ati-shimmer { animation: none; color: CanvasText; }',
    '  .ati-cell, .ati-dot { forced-color-adjust: none; background: CanvasText; }',
    '}'
  ].join('\n');

  function injectStyle(doc) {
    if (doc.getElementById(STYLE_ID)) return;
    var style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }

  /* ───────── 小工具 ───────── */
  var graphemes;
  function appendWave(parent, text) {
    if (graphemes === undefined) {
      graphemes = typeof Intl !== 'undefined' && Intl.Segmenter
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    }
    // 旧环境保留完整的复合字符。ASCII 仍可逐字起伏。
    if (!graphemes && /[^\x20-\x7e]/.test(text)) { parent.textContent = text; return; }
    var parts = graphemes ? graphemes.segment(text) : text;
    var doc = parent.ownerDocument, offset = 0, index = 0, word = null;
    for (var part of parts) {
      if (index === WAVE_LIMIT) break;
      var ch = graphemes ? part.segment : part;
      if (/^\s+$/.test(ch)) {
        parent.appendChild(doc.createTextNode(ch));
        word = null;
      } else {
        // 一个词的字母包在一起，换行落在词与词之间；比容器还宽的词仍可在内部折行
        if (!word) {
          word = doc.createElement('span');
          word.className = 'ati-word';
          parent.appendChild(word);
        }
        var letter = doc.createElement('span');
        letter.className = 'ati-letter';
        letter.style.animationDelay = (index * 55) + 'ms';
        letter.textContent = ch;
        word.appendChild(letter);
      }
      offset += ch.length;
      index++;
    }
    var rest = text.slice(offset);
    var tail = word && /^\S+/.exec(rest);                    // 波次在词中间截止：这个词剩下的部分留在同一个词里
    if (tail) { word.appendChild(doc.createTextNode(tail[0])); rest = rest.slice(tail[0].length); }
    if (rest) parent.appendChild(doc.createTextNode(rest));
  }

  function elapsedText(seconds) {
    if (seconds < 60) return seconds + 's';
    var minutes = Math.floor(seconds / 60), tail = ':' + String(seconds % 60).padStart(2, '0');
    if (minutes < 60) return minutes + tail;
    return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0') + tail;
  }

  function cancelMotion(el) {
    if (el && el._atiMotion) {
      el._atiMotion.onfinish = null;
      el._atiMotion.cancel();
      el._atiMotion = null;
    }
  }
  function play(el, frames, done) {
    var anim = el.animate(frames, { duration: SWAP_MS, easing: EASE_CSS });
    el._atiMotion = anim;
    anim.onfinish = function () {
      if (el._atiMotion !== anim) return;
      el._atiMotion = null;
      if (done) done();
    };
  }
  function discard(el) {
    cancelMotion(el);
    el.remove();
  }

  // 入退场同一次提交，每层最多保留当前节点和一个正在退场的节点。
  function swapLayer(box, next, animate, enter, exit) {
    var current = box.lastElementChild;
    if (!animate || !current) {
      while (box.firstElementChild) discard(box.firstElementChild);
      box.appendChild(next);
      return;
    }
    var from = { opacity: 1, transform: 'none' };
    if (current._atiMotion) {
      var style = current.ownerDocument.defaultView.getComputedStyle(current);
      from = { opacity: Number(style.opacity), transform: style.transform };
    }
    if (from.opacity < 0.01) {
      discard(current); // 同一帧内被替换，还没画出来的中间状态直接丢弃
    } else {
      if (box.firstElementChild !== current) discard(box.firstElementChild);
      var width = current.offsetWidth;
      cancelMotion(current);
      current.style.inlineSize = width + 'px';
      current.classList.add('ati-leaving');
      play(current, [from, { opacity: 0, transform: exit }], function () { current.remove(); });
    }
    box.appendChild(next);
    play(next, [{ opacity: 0, transform: enter }, { opacity: 1, transform: 'none' }]);
  }

  function slide(el, distance) {
    if (Math.abs(distance) > 0.5) {
      play(el, [{ transform: 'translateX(' + distance + 'px)' }, { transform: 'none' }]);
    }
  }

  /* ───────── 组件 ───────── */
  function AiTypingIndicator(container, options) {
    var o = options || {};
    this.props = {
      variant: o.variant || 'shimmer',
      label: o.label == null ? 'Thinking' : String(o.label),
      phrases: o.phrases,
      icon: o.icon,
      interval: o.interval == null ? 2400 : o.interval,
      showElapsed: !!o.showElapsed,
      announce: o.announce !== false,
      bubble: o.bubble !== false,
      size: o.size || 'md',
      className: o.className || ''
    };
    this._doc = (container && container.ownerDocument) || document;
    this._view = this._doc.defaultView || window;
    this._named = o.label != null;
    this._startedAt = Date.now();
    this._cycleTimer = this._elapsedTimer = 0;
    this._onElapsed = this._tickElapsed.bind(this);
    this._index = 0;
    this._hasLooped = false;
    this._inView = true;
    this._active = null;
    this._destroyed = false;
    this._motion = this._view.matchMedia && this._view.matchMedia('(prefers-reduced-motion: reduce)');
    this._list = buildList(this.props);
    this._build();
    this._show(this._list[0]);
    if (container) container.appendChild(this.el);

    this._onVisibility = this._syncActivity.bind(this);
    this._doc.addEventListener('visibilitychange', this._onVisibility);
    if (this._view.IntersectionObserver) {
      var self = this;
      this._observer = new this._view.IntersectionObserver(function (entries) {
        self._inView = entries[entries.length - 1].isIntersecting;
        self._syncActivity();
      });
      this._observer.observe(this.el);
    }
    this._syncActivity();
  }

  AiTypingIndicator.prototype._build = function () {
    var doc = this._doc;
    injectStyle(doc);
    var root = (this.el = doc.createElement('div'));
    this._statusText = null;
    this._row = doc.createElement('span');
    this._row.className = 'ati-row';
    this._row.setAttribute('aria-hidden', 'true');
    root.appendChild(this._row);
    this._renderVariant();
    this._syncRoot();
  };

  AiTypingIndicator.prototype._syncRoot = function () {
    var p = this.props;
    // 轮播文案可主动读取。由调用方更新的真实阶段使用礼貌播报。
    if (p.announce !== false) {
      this.el.setAttribute('role', 'status');
      this.el.setAttribute('aria-atomic', 'true');
      this.el.setAttribute('aria-live', this._labelInner && this._list.length > 1 ? 'off' : 'polite');
      if (!this._statusText) {
        this._statusText = this._doc.createElement('span');
        this._statusText.className = 'ati-status-text';
        this.el.insertBefore(this._statusText, this._row);
      }
    } else {
      this.el.setAttribute('role', 'img');
      this.el.removeAttribute('aria-live');
      this.el.removeAttribute('aria-atomic');
      if (this._statusText) { this._statusText.remove(); this._statusText = null; }
    }
    this.el.className = 'ati-root' + (p.className ? ' ' + p.className : '');
    this.el.style.fontSize = (SIZES[p.size] || SIZES.md) + 'px';
  };

  // 按 variant 搭好骨架（不含文字 / 图标内容）
  AiTypingIndicator.prototype._renderVariant = function () {
    var doc = this._doc, row = this._row, v = this.props.variant, i;
    this._clearLayers();
    row.textContent = '';
    this._main = this._iconBox = this._labelInner = this._elapsedEl = null;
    this._label = this._icon = undefined;

    if (v === 'dots') {
      var dots = doc.createElement('span');
      dots.className = 'ati-dots';
      for (i = 0; i < 3; i++) {
        var dot = doc.createElement('span');
        dot.className = 'ati-dot';
        dot.style.animationDelay = i * 0.16 + 's';
        dots.appendChild(dot);
      }
      if (this.props.bubble) {
        var bubble = doc.createElement('span');
        bubble.className = 'ati-bubble';
        bubble.appendChild(dots);
        row.appendChild(bubble);
      } else {
        row.appendChild(dots);
      }
      return;
    }

    if (v === 'matrix') {
      var grid = doc.createElement('span');
      grid.className = 'ati-matrix';
      for (i = 0; i < 9; i++) {
        var cell = doc.createElement('span');
        cell.className = 'ati-cell';
        var ring = Math.abs(i % 3 - 1) + Math.abs(Math.floor(i / 3) - 1);   // 到中心的圈数
        cell.style.animationDelay = ring * 0.14 + 's';
        grid.appendChild(cell);
      }
      row.appendChild(grid);
      return;
    }

    var main = (this._main = doc.createElement('span'));
    main.className = 'ati-main';
    var label = doc.createElement('span');
    label.className = 'ati-label';
    var inner = (this._labelInner = doc.createElement('span'));
    inner.className = 'ati-label-inner';
    label.appendChild(inner);
    if (v === 'shimmer') {   // 只有 shimmer 带图标
      var iconBox = (this._iconBox = doc.createElement('span'));
      iconBox.className = 'ati-icon';
      main.appendChild(iconBox);
    }
    main.appendChild(label);
    row.appendChild(main);
  };

  AiTypingIndicator.prototype._clearLayers = function () {
    cancelMotion(this._row);
    cancelMotion(this._elapsedEl);
    var layers = this._row.querySelectorAll('.ati-text, .ati-icon-item');
    for (var i = 0; i < layers.length; i++) cancelMotion(layers[i]);
  };

  AiTypingIndicator.prototype._show = function (phrase, repeated) {
    var label = this._labelInner ? phrase.label : this.props.label;
    var name = this._named ? this.props.label : label;
    if (this.el.getAttribute('aria-label') !== name) this.el.setAttribute('aria-label', name);
    if (this._statusText && this._statusText.textContent !== label) this._statusText.textContent = label;
    if (!this._labelInner) return;
    var textChanged = label !== this._label;
    var iconChanged = this._iconBox && this._icon !== phrase.icon;
    if (!textChanged && !iconChanged) return;

    var animate = this._active && this.el.isConnected && this.el.animate &&
      this._label !== undefined && !(this._motion && this._motion.matches);
    var move = animate && textChanged, row = this._row, timer = this._elapsedEl;
    var oldLeft, oldTimeLeft;
    if (move) {
      oldLeft = row.getBoundingClientRect().left;
      if (timer) oldTimeLeft = timer.getBoundingClientRect().left;
    }
    cancelMotion(row);
    cancelMotion(timer);
    if (textChanged) {
      var text = this._doc.createElement('span');
      text.className = 'ati-text';
      if (this.props.variant === 'wave') appendWave(text, label);
      else {
        text.classList.add('ati-shimmer');
        if (repeated) text.classList.add('ati-steady');
        text.textContent = label;
      }
      swapLayer(this._labelInner, text, animate, 'translateY(0.22em)', 'translateY(-0.16em)');
      this._label = label;
    }
    if (iconChanged) {
      var icon = this._doc.createElement('span');
      icon.className = 'ati-icon-item';
      icon.innerHTML = svg(phrase.icon);
      swapLayer(this._iconBox, icon, animate, 'scale(0.88)', 'scale(0.88)');
      this._icon = phrase.icon;
    }
    if (move) {
      // 让浏览器一次排好新文案，再用位移衔接位置。窄屏和字体变化可自然换行。
      var dx = oldLeft - row.getBoundingClientRect().left;
      var timeDx = timer ? oldTimeLeft - timer.getBoundingClientRect().left - dx : 0;
      slide(row, dx);
      if (timer) slide(timer, timeDx);
    }
  };

  AiTypingIndicator.prototype._syncActivity = function () {
    var active = this._inView && !this._doc.hidden;
    if (this._destroyed || this._active === active) return;
    this._active = active;
    if (active) this.el.removeAttribute('data-ati-paused');
    else this.el.setAttribute('data-ati-paused', '');
    this._syncTimers(false);
  };

  AiTypingIndicator.prototype._renderElapsed = function () {
    var ms = Math.max(0, Date.now() - this._startedAt), seconds = Math.floor(ms / 1000);
    if (seconds >= 1) {
      var value = elapsedText(seconds), timer = this._elapsedEl, created = !timer;
      if (timer && timer.textContent === value) return ms;
      // 计时出现或变宽会挪动居中的整行：用位移衔接，和切换文案时一致
      var move = (created || timer.textContent.length !== value.length) && this._active &&
        this.el.isConnected && this.el.animate && !(this._motion && this._motion.matches);
      var row = this._row, oldLeft;
      if (move) oldLeft = row.getBoundingClientRect().left;
      if (created) {
        timer = this._elapsedEl = this._doc.createElement('span');
        timer.className = 'ati-elapsed';
        this._main.appendChild(timer);
      }
      timer.textContent = value;
      if (move) {
        cancelMotion(row);
        slide(row, oldLeft - row.getBoundingClientRect().left);
        if (created) play(timer, [{ opacity: 0 }, { opacity: 1 }]);
      }
    }
    return ms;
  };

  AiTypingIndicator.prototype._tickElapsed = function () {
    var ms = this._renderElapsed();
    this._elapsedTimer = this._view.setTimeout(this._onElapsed, 1000 - ms % 1000);
  };

  AiTypingIndicator.prototype._syncTimers = function (restartCycle) {
    var view = this._view, self = this;
    var cycle = this._active && this._labelInner && this._list.length > 1;
    if (!cycle || restartCycle) {
      view.clearInterval(this._cycleTimer);
      this._cycleTimer = 0;
    }
    if (cycle && !this._cycleTimer) {
      var interval = Number(this.props.interval);
      interval = Number.isFinite(interval) ? Math.min(2147483647, Math.max(MIN_INTERVAL, interval)) : 2400;
      this._cycleTimer = view.setInterval(function () {
        self._index = (self._index + 1) % self._list.length;
        if (self._index === 0) self._hasLooped = true;
        self._show(self._list[self._index], self._hasLooped);
      }, interval);
    }
    var timed = this._main && this.props.showElapsed;
    if (timed && this._active) {
      if (!this._elapsedTimer) this._tickElapsed();
      else if (!this._elapsedEl) this._renderElapsed();
    } else {
      view.clearTimeout(this._elapsedTimer);
      this._elapsedTimer = 0;
      if (!timed && this._elapsedEl) { discard(this._elapsedEl); this._elapsedEl = null; }
    }
  };

  /** 更新当前任务的显示选项，保留任务开始时间。 */
  AiTypingIndicator.prototype.update = function (next) {
    if (this._destroyed || !next) return;
    var p = this.props, oldVariant = p.variant, oldBubble = p.bubble, oldInterval = p.interval;
    var previousCount = this._list.length;
    Object.assign(p, next);
    if ('label' in next) {
      this._named = p.label != null;
      p.label = this._named ? String(p.label) : 'Thinking';
    }
    if ('label' in next || 'icon' in next || 'phrases' in next) this._list = buildList(p);
    var restart = this._list.length !== previousCount || p.interval !== oldInterval;
    if (restart) this._index = 0;
    if (restart || 'phrases' in next) this._hasLooped = false;
    if (p.variant !== oldVariant || (p.variant === 'dots' && p.bubble !== oldBubble)) {
      this._renderVariant();
    }
    this._syncRoot();
    this._show(this._list[this._index]);
    this._syncTimers(restart);
  };

  AiTypingIndicator.prototype.destroy = function () {
    if (this._destroyed) return;
    this._destroyed = true;
    this._view.clearInterval(this._cycleTimer);
    this._view.clearTimeout(this._elapsedTimer);
    this._cycleTimer = this._elapsedTimer = 0;
    this._doc.removeEventListener('visibilitychange', this._onVisibility);
    if (this._observer) this._observer.disconnect();
    this._clearLayers();
    this.el.remove();
  };

  return AiTypingIndicator;
});
