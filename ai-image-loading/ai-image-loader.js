/*!
 * AiImageLoader —— AI 图片生成的等待动画（Canvas 粒子，零依赖）
 *
 * 效果：黑底上有一片透视"地面"上的白点 → 白点升空聚成一团漂浮的云 →
 *       每个点落到它在图片里的位置并染上采样到的颜色 → 图片从中心由模糊变清晰 → 点阵淡出。
 *
 * 用法：
 *   const loader = new AiImageLoader(document.getElementById('slot'), {
 *     src: '/photo.jpg',   // 图片地址，也可以直接传 <img> / <canvas> / ImageBitmap
 *     alt: '生成结果',
 *     duration: 10,        // 生成耗时（秒），最短 2
 *     loop: true,          // 完成后是否自动重播
 *     color: '#ffffff',    // 点在采样到图片颜色之前的颜色
 *     onComplete() {},     // 进度到 100% 时触发
 *   });
 *   loader.play();           // 重新生成
 *   loader.setSource(url);   // 换图并重新生成
 *   loader.fail(reason);     // 生成失败：点阵下落消散，显示失败提示和"重新生成"
 *   loader.seek(0.4);        // 冻结在指定进度（0~1），方便截图 / 调试
 *   loader.destroy();
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api.AiImageLoader;
  else root.AiImageLoader = api.AiImageLoader;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ───────── 动画参数 ───────── */
  var COLS = 72;                    // 点阵列数
  var ROWS = 40;                    // 点阵行数
  var COUNT = COLS * ROWS;          // 点的总数：2880
  var SAMPLE_WIDTH = 128;           // 采样缩略图的宽度（px）
  var MIN_DURATION = 2;             // 生成耗时下限（秒）
  var MAX_WIDTH = 2560;             // 画布像素宽度上限，防止超大卡片拖慢动画
  var FAIL_DURATION = 0.8;          // 失败时点阵下落消散的时长（秒）
  var RING_RADIUS = 5.25;           // 进度环半径（SVG 坐标）
  var RING_LENGTH = 2 * Math.PI * RING_RADIUS;
  var TAU = Math.PI * 2;

  /* ───────── 小工具 ───────── */
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) { var t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }
  function hash(n) { var s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

  /** 进度（0~1）→ 显示的百分比：前快后慢，100% 只在真正完成时出现 */
  function percentFor(p) {
    if (p >= 1) return 100;
    return Math.min(99, Math.floor((0.55 * p + 0.45 * (1 - (1 - p) * (1 - p))) * 100));
  }

  /** 点的初始颜色：太暗的颜色会提亮到能在黑底上看见 */
  function parseDotColor(hex) {
    var s = String(hex == null ? '' : hex).trim().replace('#', '');
    if (s.length === 3) s = s.split('').map(function (c) { return c + c; }).join('');
    if (!/^[0-9a-f]{6}$/i.test(s)) return { r: 255, g: 255, b: 255 };
    var r = parseInt(s.slice(0, 2), 16), g = parseInt(s.slice(2, 4), 16), b = parseInt(s.slice(4, 6), 16);
    var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (lum < 0.55) {
      var k = 0.55 / Math.max(lum, 0.05);
      r = Math.min(255, r * k); g = Math.min(255, g * k); b = Math.min(255, b * k);
    }
    return { r: r, g: g, b: b };
  }

  /** 把图片缩到 128px 宽读出像素；读不到（跨域）时返回 null */
  function samplePixels(img) {
    var size = imageSize(img);
    if (!size.width || !size.height) return null;
    var h = Math.max(1, Math.round(SAMPLE_WIDTH * size.height / size.width));
    var c = document.createElement('canvas');
    c.width = SAMPLE_WIDTH; c.height = h;
    var ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, SAMPLE_WIDTH, h);
    try {
      return { width: SAMPLE_WIDTH, height: h, data: ctx.getImageData(0, 0, SAMPLE_WIDTH, h).data };
    } catch (err) {
      return null;
    }
  }

  function imageSize(img) {
    return { width: img.naturalWidth || img.width || 0, height: img.naturalHeight || img.height || 0 };
  }

  /** 等比铺满（cover）：返回图片在画布上的绘制矩形 */
  function coverRect(cw, ch, iw, ih) {
    var k = Math.max(cw / iw, ch / ih);
    var w = iw * k, h = ih * k;
    return { x: (cw - w) / 2, y: (ch - h) / 2, w: w, h: h };
  }

  /**
   * 给每个点算好四个位置和颜色：
   *   floor  地面上的位置（透视梯形）
   *   guess  空中"猜测云"里的位置
   *   real   最终落在图片里的位置（带抖动的 72×40 网格）
   *   shape  目标像素的亮度（0~1），越暗越不愿离开地面
   */
  function buildLayout(width, height, cover, pixels, base) {
    var L = {
      width: width, height: height,
      seed: new Float32Array(COUNT), depth: new Float32Array(COUNT),
      floorX: new Float32Array(COUNT), floorY: new Float32Array(COUNT),
      guessX: new Float32Array(COUNT), guessY: new Float32Array(COUNT),
      realX: new Float32Array(COUNT), realY: new Float32Array(COUNT),
      shape: new Float32Array(COUNT),
      red: new Float32Array(COUNT), green: new Float32Array(COUNT), blue: new Float32Array(COUNT)
    };
    var cellW = width / COLS, cellH = height / ROWS;
    for (var row = 0; row < ROWS; row++) {
      var t = row / (ROWS - 1);
      var depth = t * t * 0.8 + t * 0.2;                       // 0 = 最远一排，1 = 最近一排
      var floorY = lerp(height * 0.6, height + cellH, depth);  // 地面：远排靠上，近排贴底
      var floorSpan = lerp(width * 0.46, width * 1.4, depth);  // 近排更宽，形成透视
      for (var col = 0; col < COLS; col++) {
        var i = row * COLS + col;
        var u = (col + 0.5) / COLS;
        var realX = u * width + (hash(i * 3.1) - 0.5) * cellW * 0.9;
        var realY = (row + 0.5) / ROWS * height + (hash(i * 7.7) - 0.5) * cellH * 0.9;
        var gx = (hash(row * 17 + col * 3) + hash(col * 41 + row * 7)) / 2;
        var gy = (hash(row * 5 + col * 29) + hash(col * 11 + row * 23)) / 2;
        L.seed[i] = hash(row * 97 + col * 13);
        L.depth[i] = depth;
        L.floorX[i] = width * 0.5 + (u - 0.5) * floorSpan;
        L.floorY[i] = floorY;
        L.guessX[i] = width * (0.5 + (gx - 0.5) * 1.3);
        L.guessY[i] = height * (0.46 + (gy - 0.5) * 1.15);
        L.realX[i] = realX;
        L.realY[i] = realY;

        var shape = 1, r = base.r, g = base.g, b = base.b;     // 读不到像素时的退路：全白点阵
        if (pixels) {
          var px = (realX - cover.x) / cover.w, py = (realY - cover.y) / cover.h;
          if (px >= 0 && px <= 1 && py >= 0 && py <= 1) {
            var sx = Math.min(pixels.width - 1, Math.floor(px * pixels.width));
            var sy = Math.min(pixels.height - 1, Math.floor(py * pixels.height));
            var k = (sy * pixels.width + sx) * 4;
            var pr = pixels.data[k], pg = pixels.data[k + 1], pb = pixels.data[k + 2];
            var peak = Math.max(pr, pg, pb);
            shape = smoothstep(0.08, 0.36, peak / 255);
            var gain = Math.max(1, 170 / Math.max(peak, 1));   // 暗色提亮，保证点在黑底上可见
            r = Math.min(255, pr * gain); g = Math.min(255, pg * gain); b = Math.min(255, pb * gain);
          } else {
            shape = 0;
          }
        }
        L.shape[i] = shape; L.red[i] = r; L.green[i] = g; L.blue[i] = b;
      }
    }
    return L;
  }

  /* ───────── 样式（只注入一次） ───────── */
  var STYLE_ID = 'ail-styles';
  var CSS = [
    '.ail{display:flex;flex-direction:column;gap:12px;width:100%;max-width:var(--ail-max-width,400px);cursor:pointer;user-select:none;-webkit-user-select:none;text-align:left;outline:none;border-radius:24px;color:#0a0a0b;font:500 14px/1.2 ui-sans-serif,system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}',
    '.ail:focus-visible{box-shadow:0 0 0 2px rgba(10,10,11,.25),0 0 0 6px transparent}',
    '.ail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;height:24px;padding:0 4px}',
    '.ail-title{position:relative;flex:1;min-width:0;height:24px;letter-spacing:-.01em}',
    '.ail-title>span{position:absolute;left:0;top:0;bottom:0;display:flex;align-items:center;gap:6px;white-space:nowrap;transition:opacity .3s ease-out,transform .3s ease-out,filter .3s ease-out}',
    '.ail-title-on{opacity:1;transform:none;filter:none}',
    '.ail-shimmer{-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.42) 35%,#000 50%,rgba(0,0,0,.42) 65%);mask-image:linear-gradient(90deg,rgba(0,0,0,.42) 35%,#000 50%,rgba(0,0,0,.42) 65%);-webkit-mask-size:250% 100%;mask-size:250% 100%;animation:ail-shimmer 2.2s linear infinite}',
    '@keyframes ail-shimmer{from{-webkit-mask-position:150% 0;mask-position:150% 0}to{-webkit-mask-position:-50% 0;mask-position:-50% 0}}',
    '.ail-title-off{opacity:0;transform:translateY(4px);filter:blur(2px)}',
    '.ail[data-state="ready"] .ail-title-on{opacity:0;transform:translateY(-4px);filter:blur(2px)}',
    '.ail[data-state="ready"] .ail-title-off{opacity:1;transform:none;filter:none}',
    '.ail-title-fail{opacity:0;transform:translateY(4px);filter:blur(2px)}',
    '.ail[data-state="failing"] .ail-title-on,.ail[data-state="failed"] .ail-title-on{opacity:0;transform:translateY(-4px);filter:blur(2px)}',
    '.ail[data-state="failing"] .ail-title-fail,.ail[data-state="failed"] .ail-title-fail{opacity:1;transform:none;filter:none}',
    '.ail-check{width:16px;height:16px;color:#059669}',
    '.ail-alert{width:16px;height:16px;color:#e11d48}',
    '.ail-time{flex:none;font-size:13px;font-variant-numeric:tabular-nums;color:#737373;transition:opacity .3s ease-out}',
    '.ail[data-state="failing"] .ail-time,.ail[data-state="failed"] .ail-time{opacity:0}',
    '.ail-frame{position:relative;width:100%;aspect-ratio:var(--ail-aspect,3 / 2);overflow:hidden;border-radius:20px;background:#000;box-shadow:0 0 0 1px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.18),0 12px 32px -14px rgba(0,0,0,.45)}',
    '.ail-canvas{position:absolute;inset:0;display:block;width:100%;height:100%}',
    '.ail-sheen{position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),inset 0 0 0 1px rgba(255,255,255,.03)}',
    '.ail-pills{position:absolute;right:12px;bottom:12px;z-index:1;display:grid;pointer-events:none}',
    '.ail-pill{grid-area:1/1;justify-self:end;display:flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 8px;border-radius:999px;background:rgba(0,0,0,.55);color:rgba(255,255,255,.9);font-size:12px;font-variant-numeric:tabular-nums;box-shadow:inset 0 0 0 1px rgba(255,255,255,.1);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);transition:opacity .3s ease-out,transform .3s ease-out,filter .3s ease-out}',
    '.ail-ring{width:14px;height:14px;transform:rotate(-90deg)}',
    '.ail-regen-icon{width:14px;height:14px}',
    '.ail-ring-bar{transition:stroke-dashoffset .2s ease-out}',
    '.ail-percent{min-width:3ch;text-align:right}',
    '.ail-pill-progress{opacity:1;transform:none;filter:none}',
    '.ail-pill-regen{opacity:0;transform:translateY(4px);filter:blur(2px)}',
    '.ail[data-state="ready"] .ail-pill-progress{opacity:0;transform:translateY(4px) scale(.95);filter:blur(2px)}',
    '.ail[data-state="failing"] .ail-pill-progress,.ail[data-state="failed"] .ail-pill-progress{opacity:0;transform:translateY(4px) scale(.95);filter:blur(2px)}',
    '.ail[data-state="ready"]:hover .ail-pill-regen,.ail[data-state="ready"]:focus-visible .ail-pill-regen{opacity:1;transform:none;filter:none}',
    '.ail-fail{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;opacity:0;transform:scale(.96);filter:blur(2px);pointer-events:none;transition:opacity .3s ease-out,transform .3s ease-out,filter .3s ease-out}',
    '.ail[data-state="failed"] .ail-fail{opacity:1;transform:none;filter:none}',
    '.ail-fail-icon{width:36px;height:36px;color:#fb7185}',
    '.ail-fail-text{font-size:14px;font-weight:500;color:rgba(255,255,255,.92)}',
    '.ail-retry{display:flex;align-items:center;gap:6px;height:32px;margin-top:2px;padding:0 14px 0 12px;border-radius:999px;background:rgba(255,255,255,.12);box-shadow:inset 0 0 0 1px rgba(255,255,255,.16);color:#fff;font-size:13px;font-weight:500;pointer-events:auto;transition:background .15s}',
    '.ail-retry:hover{background:rgba(255,255,255,.22)}',
    '@media (prefers-color-scheme:dark){',
    '.ail{color:#fff}',
    '.ail:focus-visible{box-shadow:0 0 0 2px rgba(255,255,255,.3),0 0 0 6px transparent}',
    '.ail-time{color:rgba(255,255,255,.45)}',
    '.ail-check{color:#34d399}',
    '.ail-alert{color:#fb7185}',
    '.ail-frame{box-shadow:0 0 0 1px rgba(255,255,255,.07),0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6)}',
    '}',
    '@media (prefers-reduced-motion:reduce){.ail-shimmer{animation:none;-webkit-mask-image:none;mask-image:none}.ail-time,.ail-pills{display:none}}'
  ].join('\n');

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  /* ───────── DOM 小工具 ───────── */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  /** 只用于下面这些固定的 SVG 片段 */
  function svg(markup, cls) {
    var box = document.createElement('div');
    box.innerHTML = markup.trim();
    var node = box.firstElementChild;
    if (cls) node.setAttribute('class', cls);
    return node;
  }

  var ICON_CHECK = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor" opacity=".15"/><path d="M5 8.2 7 10.2 11 6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var ICON_RING = '<svg viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="' + RING_RADIUS + '" stroke="currentColor" stroke-opacity=".2" stroke-width="1.5"/><circle cx="7" cy="7" r="' + RING_RADIUS + '" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="' + RING_LENGTH + '" stroke-dashoffset="' + RING_LENGTH + '"/></svg>';
  var ICON_REGEN = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 8A5.2 5.2 0 1 1 11.6 4.3"/><path d="M13.3 2.6v2.9h-2.9"/></svg>';
  var ICON_ALERT = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor" opacity=".15"/><path d="M8 4.6v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="8" cy="11.3" r=".9" fill="currentColor"/></svg>';

  /* ───────── 主体 ───────── */
  class AiImageLoader {
    /**
     * @param {HTMLElement} container  挂载容器，卡片会追加到它的末尾。容器要有确定的宽度；
     *                                 放进 flex 行时，给容器加上 width 或 flex-basis
     * @param {object} [options]
     * @param {string|HTMLImageElement|HTMLCanvasElement|ImageBitmap} [options.src]
     * @param {string} [options.alt]            图片的替代文本
     * @param {number} [options.duration=10]    生成耗时（秒）
     * @param {boolean} [options.loop=true]     完成后是否自动重播
     * @param {string} [options.color='#ffffff'] 点的初始颜色
     * @param {number} [options.hold=3.2]       完成后停留多久再重播（秒）
     * @param {number} [options.reset=0.9]      重播前的淡出时长（秒）
     * @param {boolean} [options.showHeader=true] 是否显示标题行
     * @param {boolean} [options.showPill=true]   是否显示进度胶囊
     * @param {string} [options.className]      追加到卡片根元素上的类名
     * @param {object} [options.style]          追加到卡片根元素上的样式；可用 --ail-max-width、--ail-aspect 改卡片宽度和比例
     * @param {{creating?:string,ready?:string,failed?:string,regenerate?:string,again?:string}} [options.labels] 界面文案
     * @param {() => void} [options.onComplete]  进度到 100% 时触发
     * @param {(reason: any) => void} [options.onError]  进入失败态时触发；reason 来自 fail()，图片加载失败时是 Error
     */
    constructor(container, options) {
      if (!container) throw new Error('AiImageLoader: 需要传入一个容器元素');
      injectStyles();
      this.host = container;
      this.opt = Object.assign({
        src: '', alt: 'Generated image', duration: 10, loop: true, color: '#ffffff',
        hold: 3.2, reset: 0.9, showHeader: true, showPill: true,
        className: '', style: null, labels: {}, onComplete: null, onError: null
      }, options);
      this.opt.labels = Object.assign({
        creating: 'Creating image', ready: 'Image ready', failed: 'Generation failed',
        regenerate: 'Regenerate', again: 'Activate to generate again.'
      }, this.opt.labels);

      this.state = 'loading';     // loading → generating → holding → resetting → generating …
      this.phase = '';            // 对外的几种状态：generating | ready | failing | failed
      this.progress = 0;          // 生成进度 0~1
      this.holdTime = 0;
      this.resetT = 0;
      this.resetFrom = 1;         // 重置开始时图片层显现了多少
      this.resetDots = 0;         // 重置开始时点阵停在哪个进度
      this.failT = 0;             // 失败过渡的进度 0~1
      this.failFrom = 0;          // 失败时图片层显现了多少
      this.failDots = null;       // 失败时点阵停在哪个进度；null 表示当时没有点阵
      this.failPop = false;       // 失败时点阵是否需要先淡入（当时并不在画面上）
      this.src = null;            // 最近一次给的图片来源，重试时用
      this.clock = 0;             // 漂浮 / 闪烁用的时钟
      this.image = null;
      this.pixels = null;
      this.layout = null;
      this.base = parseDotColor(this.opt.color);
      this.width = 0; this.height = 0; this.unit = 1;
      this.raf = 0; this.last = 0;
      this.visible = true; this.frozen = false; this.dead = false;
      this._loadToken = 0;
      this._shownPercent = -1; this._shownSeconds = -1;
      this._tick = this._tick.bind(this);

      this._build();
      this._bind();
      this.setSource(this.opt.src, this.opt.alt);
    }

    get duration() { return Math.max(MIN_DURATION, Number(this.opt.duration) || 10); }

    /* ── 公开方法 ── */

    /**
     * 重新生成。图片已显示时会先淡出再开始；还在加载图片时忽略。
     * 失败后调用则重试：图片还在就重新生成，图片没加载成功就重新加载。
     */
    play() {
      if (this.dead) return;
      this.frozen = false;
      if (this.state === 'failed' || this.state === 'failing') {
        if (this.image) { this._beginReset(); this._wake(); }
        else if (this.src) this._load(this.src);
        return;
      }
      if (this.state === 'loading' || !this.image) return;
      if (this.reduced) {
        this.state = 'generating'; this.progress = 0; this._setPhase('generating');
      } else if (this.state !== 'resetting') {
        this._beginReset();
      }
      this._wake();
    }

    /**
     * 标记生成失败：点阵下落消散，然后显示失败提示和"重新生成"。
     * reason 原样传给 onError。图片加载失败时会自动进入这个状态。
     */
    fail(reason) {
      if (this.dead || this.state === 'failed' || this.state === 'failing') return;
      this._fail(reason);
    }

    /** 换一张图并重新生成。alt 可选。 */
    setSource(src, alt) {
      if (this.dead) return;
      if (alt != null) this.opt.alt = alt;
      this.canvas.setAttribute('aria-label', this.opt.alt);
      this.frozen = false;
      this._setPhase('generating');
      this._load(src);
    }

    setDuration(seconds) { this.opt.duration = seconds; }
    setLoop(loop) { this.opt.loop = !!loop; this._wake(); }
    setColor(hex) {
      this.opt.color = hex; this.base = parseDotColor(hex);
      if (!this.pixels) this.layout = null;   // 读不到像素时点阵直接用这个颜色，需要重算
    }

    /**
     * 冻结在指定进度（0~1）并立刻画出这一帧，用于截图 / 调试。
     * 之后调用 play() 会从头重新生成。
     */
    seek(progress, opts) {
      if (this.dead) return;
      this.frozen = true;
      this._stop();
      this.progress = clamp01(Number(progress) || 0);
      if (opts && opts.clock != null) this.clock = opts.clock;
      this.state = this.progress >= 1 ? 'holding' : 'generating';
      this._setPhase(this.progress >= 1 ? 'ready' : 'generating');
      this._render();
    }

    destroy() {
      if (this.dead) return;
      this.dead = true;
      this._stop();
      this.io.disconnect();
      this.ro.disconnect();
      this.mq.removeEventListener('change', this._onMotionChange);
      this.root.removeEventListener('click', this._onClick);
      this.root.removeEventListener('keydown', this._onKey);
      this.root.remove();
      this.image = this.pixels = this.layout = null;
    }

    /* ── 搭建 DOM ── */

    _build() {
      var labels = this.opt.labels;
      var root = this.root = el('div', 'ail');
      root.setAttribute('role', 'button');
      root.tabIndex = 0;
      root.dataset.state = 'generating';
      if (this.opt.className) root.className += ' ' + this.opt.className;
      if (this.opt.style) {
        Object.keys(this.opt.style).forEach(function (key) {
          if (key.indexOf('--') === 0) root.style.setProperty(key, this.opt.style[key]);
          else root.style[key] = this.opt.style[key];
        }, this);
      }

      if (this.opt.showHeader) {
        var head = el('div', 'ail-head');
        var title = el('div', 'ail-title');
        var on = el('span', 'ail-title-on');
        on.appendChild(el('span', 'ail-shimmer', labels.creating));
        var off = el('span', 'ail-title-off');
        off.appendChild(svg(ICON_CHECK, 'ail-check'));
        off.appendChild(document.createTextNode(labels.ready));
        var bad = el('span', 'ail-title-fail');
        bad.appendChild(svg(ICON_ALERT, 'ail-alert'));
        bad.appendChild(document.createTextNode(labels.failed));
        title.appendChild(on);
        title.appendChild(off);
        title.appendChild(bad);
        this.timeEl = el('span', 'ail-time', '0s');
        head.appendChild(title);
        head.appendChild(this.timeEl);
        root.appendChild(head);
      }

      var frame = el('div', 'ail-frame');
      this.canvas = el('canvas', 'ail-canvas');
      this.canvas.setAttribute('role', 'img');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      frame.appendChild(this.canvas);
      frame.appendChild(el('div', 'ail-sheen'));

      // 失败提示：图标 + 文案 + 重新生成。整张卡片本身就能点，所以这里不需要真的按钮
      var fail = el('div', 'ail-fail');
      fail.setAttribute('aria-hidden', 'true');
      fail.appendChild(svg(ICON_ALERT, 'ail-fail-icon'));
      fail.appendChild(el('span', 'ail-fail-text', labels.failed));
      var retry = el('span', 'ail-retry');
      retry.appendChild(svg(ICON_REGEN, 'ail-regen-icon'));
      retry.appendChild(document.createTextNode(labels.regenerate));
      fail.appendChild(retry);
      frame.appendChild(fail);

      if (this.opt.showPill) {
        var pills = el('div', 'ail-pills');
        pills.setAttribute('aria-hidden', 'true');
        var progressPill = el('span', 'ail-pill ail-pill-progress');
        var ring = svg(ICON_RING, 'ail-ring');
        this.ringBar = ring.lastElementChild;
        this.percentEl = el('span', 'ail-percent', '0%');
        progressPill.appendChild(ring);
        progressPill.appendChild(this.percentEl);
        var regenPill = el('span', 'ail-pill ail-pill-regen');
        regenPill.appendChild(svg(ICON_REGEN, 'ail-regen-icon'));
        regenPill.appendChild(document.createTextNode(labels.regenerate));
        pills.appendChild(progressPill);
        pills.appendChild(regenPill);
        frame.appendChild(pills);
      }
      root.appendChild(frame);

      // 图片层：先画到离屏画布（做模糊和中心遮罩），再贴到主画布
      this.layer = document.createElement('canvas');
      this.layerCtx = this.layer.getContext('2d');
      this.scratch = document.createElement('canvas');
      this.scratchCtx = this.scratch.getContext('2d');
      this._hasFilter = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

      this.host.appendChild(root);
    }

    _bind() {
      var self = this;
      this._onClick = function () { self.play(); };
      this._onKey = function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); self.play(); }
      };
      this.root.addEventListener('click', this._onClick);
      this.root.addEventListener('keydown', this._onKey);

      this.mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reduced = this.mq.matches;
      this._onMotionChange = function () {
        self.reduced = self.mq.matches;
        if (self.reduced && (self.state === 'generating' || self.state === 'resetting')) {
          self._finish(); self._render();
        } else if (self.reduced && self.state === 'failing') {
          self.state = 'failed'; self._setPhase('failed'); self._render();
        }
        self._wake();
      };
      this.mq.addEventListener('change', this._onMotionChange);

      // 滚出视口就停，滚回来再继续
      this.io = new IntersectionObserver(function (entries) {
        var visible = entries[0].isIntersecting;
        if (visible === self.visible) return;
        self.visible = visible;
        if (visible) self._wake(); else self._stop();
      });
      this.io.observe(this.root);

      this.ro = new ResizeObserver(function () {
        if (self.frozen) self._render(); else self._wake();
      });
      this.ro.observe(this.canvas);
    }

    /* ── 图片加载 ── */

    _load(src) {
      var token = ++this._loadToken;
      var self = this;
      this.src = src;
      this.image = null; this.pixels = null; this.layout = null;
      this.state = 'loading'; this.progress = 0; this.holdTime = 0; this.resetT = 0;
      this._setPhase('generating');
      this._render();
      if (!src) return;

      if (typeof src === 'string') {
        var img = new Image();
        var canRetry = !/^(data:|blob:)/i.test(src);
        img.crossOrigin = 'anonymous';      // 需要能读像素，所以先按 CORS 加载
        img.onload = function () { if (token === self._loadToken) self._adopt(img); };
        img.onerror = function () {
          if (token !== self._loadToken) return;
          if (canRetry) {
            // 带 crossOrigin 加载不了的图片（比如 file:// 下的本地图片）去掉它再试一次。
            // 这样图片至少能显示，只是读不到像素，点阵会保持纯色。
            canRetry = false;
            var plain = new Image();
            plain.onload = function () { if (token === self._loadToken) self._adopt(plain); };
            plain.onerror = function () {
              if (token !== self._loadToken) return;
              self._fail(new Error('AiImageLoader: 图片加载失败 ' + src));
            };
            plain.src = src;
            return;
          }
          self._fail(new Error('AiImageLoader: 图片加载失败 ' + src));
        };
        img.src = src;
      } else if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement && !src.complete) {
        src.addEventListener('load', function () { if (token === self._loadToken) self._adopt(src); }, { once: true });
        src.addEventListener('error', function () {
          if (token === self._loadToken) self._fail(new Error('AiImageLoader: 图片加载失败'));
        }, { once: true });
      } else {
        this._adopt(src);
      }
    }

    _adopt(img) {
      var size = imageSize(img);
      if (size.width < 1 || size.height < 1) {
        this.image = null; this.pixels = null;
        this._fail(new Error('AiImageLoader: 图片没有尺寸，无法生成动画'));
        return;
      }
      this.image = img;
      this.pixels = samplePixels(img);
      if (!this.pixels) console.warn('AiImageLoader: 读不到图片像素（通常是跨域或 file:// 下的本地图片），点阵将保持纯色。');
      this.layout = null;
      this.state = 'generating'; this.progress = 0; this.holdTime = 0;
      this._wake();
    }

    /* ── 循环 ── */

    _wake() {
      if (this.dead || this.frozen || this.raf || !this.visible) return;
      this.last = 0;
      this.raf = requestAnimationFrame(this._tick);
    }

    _stop() {
      if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    }

    _tick(now) {
      this.raf = 0;
      if (this.dead || this.frozen) return;
      var dt = this.last ? Math.min(0.05, (now - this.last) / 1000) : 0;
      this.last = now;
      this.clock += dt;

      if (this.reduced && (this.state === 'generating' || this.state === 'resetting')) {
        this._finish();                                   // 减少动效：直接给出结果
      } else if (this.state === 'generating') {
        this.progress = Math.min(1, this.progress + dt / this.duration);
        if (this.progress >= 1) this._finish();
      } else if (this.state === 'holding') {
        this.holdTime += dt;
        if (this.opt.loop && !this.reduced && this.holdTime >= this.opt.hold) this._beginReset();
      } else if (this.state === 'resetting') {
        this.resetT = Math.min(1, this.resetT + dt / this.opt.reset);
        if (this.resetT >= 1) { this.state = 'generating'; this.progress = 0; }
      } else if (this.state === 'failing') {
        this.failT = Math.min(1, this.failT + dt / FAIL_DURATION);
        if (this.failT >= 1) { this.state = 'failed'; this._setPhase('failed'); }
      }

      this._render();

      var keepGoing = this.state === 'generating' || this.state === 'resetting' || this.state === 'failing' ||
        (this.state === 'holding' && this.opt.loop && !this.reduced);
      if (keepGoing) this.raf = requestAnimationFrame(this._tick);
    }

    /** 进入失败态：记下当前画面，点阵从那里开始下落消散。 */
    _fail(reason) {
      this._loadToken++;                                  // 作废还没完成的图片加载
      this.frozen = false;
      var st = this.state;
      this.failFrom = st === 'holding' ? 1 : st === 'generating' ? smoothstep(0.64, 1, this.progress) : 0;
      this.failDots = st === 'generating' ? this.progress : st === 'holding' ? null : 0;
      this.failPop = st !== 'generating' || this.progress < 0.02;
      this.failT = 0;
      if (this.reduced) {
        this.state = 'failed'; this._setPhase('failed');
        this._render();
      } else {
        this.state = 'failing'; this._setPhase('failing');
        this._wake();
      }
      if (reason instanceof Error) console.warn(reason.message);
      if (typeof this.opt.onError === 'function') this.opt.onError(reason);
    }

    /**
     * 进入重置：记下当前画面，之后从它淡出。
     * 生成到一半被打断时，不会先闪出完整图片，而是当前画面直接淡出。
     */
    _beginReset() {
      var finished = this.state === 'holding';
      var failed = this.state === 'failed' || this.state === 'failing';
      this.resetFrom = finished ? 1 : failed ? 0 : smoothstep(0.64, 1, this.progress);
      this.resetDots = finished || failed || this.progress <= 0.04 ? 0 : this.progress;
      this.state = 'resetting'; this.resetT = 0;
      this._setPhase('generating');
    }

    _finish() {
      this.state = 'holding'; this.holdTime = 0; this.progress = 1;
      this._setPhase('ready');
      if (typeof this.opt.onComplete === 'function') this.opt.onComplete();
    }

    _setPhase(phase) {
      if (phase === this.phase) return;
      this.phase = phase;
      this.root.dataset.state = phase;
      var labels = this.opt.labels;
      var label = phase === 'ready' ? labels.ready : phase === 'generating' ? labels.creating : labels.failed;
      this.root.setAttribute('aria-label', this.opt.alt + '. ' + label + '. ' + labels.again);
    }

    /* ── 绘制 ── */

    /** 让画布跟上 CSS 尺寸和 DPR；还没布局好（尺寸为 0）时返回 false */
    _syncSize() {
      var rect = this.canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      var dpr = Math.min(window.devicePixelRatio || 1, 2, MAX_WIDTH / rect.width);
      var w = Math.max(1, Math.round(rect.width * dpr));
      var h = Math.max(1, Math.round(rect.height * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = this.layer.width = w;
        this.canvas.height = this.layer.height = h;
      }
      this.width = w; this.height = h;
      // 点的大小以 400px 宽的卡片为基准，随卡片宽度等比缩放
      this.unit = dpr * Math.max(0.6, rect.width / 400);
      return true;
    }

    _render() {
      if (!this._syncSize()) return;
      var ctx = this.ctx, W = this.width, H = this.height;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);

      if (this.state === 'loading') { this._hud(0, 0); return; }
      if (this.state === 'failed') return;

      // 没有图片时（加载失败）也按画布大小摆一份纯色点阵，失败过渡才有东西可落
      var size = this.image ? imageSize(this.image) : null;
      var cover = size ? coverRect(W, H, size.width, size.height) : { x: 0, y: 0, w: W, h: H };
      if (!this.layout || this.layout.width !== W || this.layout.height !== H) {
        this.layout = buildLayout(W, H, cover, this.pixels, this.base);
      }

      if (this.state === 'failing') {
        // 点阵从当前位置加速下落、边落边淡出；已经显现的图片同时变模糊消失
        if (this.image) this._drawImage(this.failFrom * (1 - smoothstep(0, 0.5, this.failT)), cover);
        if (this.failDots !== null) {
          this._drawDots(this.failDots, this.failPop ? smoothstep(0, 0.25, this.failT) : 1, this.failT);
        }
        return;
      }
      if (!this.image) { this._hud(0, 0); return; }

      if (this.state === 'resetting') {
        // 旧画面从当前状态淡出（完成后重播时就是完整图片），地面上的点重新浮现
        this._drawImage(this.resetFrom * (1 - smoothstep(0, 0.75, this.resetT)), cover);
        if (this.resetDots > 0) this._drawDots(this.resetDots, 1 - smoothstep(0, 0.6, this.resetT));
        // 刚开头就被打断时，点还在地面上，保持原样直接进入下一轮
        var floorFade = this.resetFrom === 0 && this.resetDots === 0 ? 1 : smoothstep(0.35, 1, this.resetT);
        this._drawDots(0, floorFade);
        this._hud(0, 0);
      } else if (this.state === 'holding') {
        this._drawImage(1, cover);
        this._hud(100, this.duration);
      } else {
        this._drawImage(smoothstep(0.64, 1, this.progress), cover);
        this._drawDots(this.progress, 1);
        this._hud(percentFor(this.progress), this.progress * this.duration);
      }
    }

    /** 画图片层：reveal 0 = 完全模糊且只露中心一点，1 = 完全清晰 */
    _drawImage(reveal, cover) {
      if (reveal <= 0.001) return;                           // 还没开始显现时不用画
      var img = this.image, W = this.width, H = this.height;
      var layer = this.layerCtx, ctx = this.ctx;
      var rest = 1 - reveal;
      var zoom = 1 + rest * rest * 0.06;
      var w = cover.w * zoom, h = cover.h * zoom;
      var dx = cover.x - (w - cover.w) / 2, dy = cover.y - (h - cover.h) / 2;

      layer.setTransform(1, 0, 0, 1, 0, 0);
      layer.globalCompositeOperation = 'source-over';
      layer.clearRect(0, 0, W, H);
      layer.imageSmoothingEnabled = true;
      layer.imageSmoothingQuality = 'high';

      var blur = rest * rest * 16 * this.unit;
      if (blur > 0.3) {
        if (this._hasFilter) {
          layer.filter = 'blur(' + blur.toFixed(2) + 'px)';
          layer.drawImage(img, dx, dy, w, h);
          layer.filter = 'none';
        } else {
          this._drawBlurred(img, dx, dy, w, h, blur);
        }
      } else {
        layer.drawImage(img, dx, dy, w, h);
      }

      if (reveal < 0.999) {
        // 中心向外的圆形遮罩：圆内不透明，边缘渐隐
        var cx = W * 0.5, cy = H * 0.48, radius = Math.hypot(W, H) * (0.08 + reveal * 0.9);
        var mask = layer.createRadialGradient(cx, cy, 0, cx, cy, radius);
        mask.addColorStop(0, 'rgba(0,0,0,1)');
        mask.addColorStop(0.55, 'rgba(0,0,0,1)');
        mask.addColorStop(1, 'rgba(0,0,0,0)');
        layer.globalCompositeOperation = 'destination-in';
        layer.fillStyle = mask;
        layer.fillRect(0, 0, W, H);
        layer.globalCompositeOperation = 'source-over';
      }

      ctx.globalAlpha = smoothstep(0, 0.55, reveal);
      ctx.drawImage(this.layer, 0, 0);
      ctx.globalAlpha = 1;
    }

    /** 不支持 canvas filter 的浏览器：缩小再放大来近似模糊 */
    _drawBlurred(img, dx, dy, w, h, blur) {
      var W = this.width, H = this.height;
      var k = 1 / (1 + blur * 1.5);
      var sw = Math.max(2, Math.round(W * k)), sh = Math.max(2, Math.round(H * k));
      var small = this.scratch, sctx = this.scratchCtx;
      if (small.width !== sw || small.height !== sh) { small.width = sw; small.height = sh; }
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      sctx.clearRect(0, 0, sw, sh);
      sctx.drawImage(img, dx, dy, w, h, 0, 0, sw, sh);
      this.layerCtx.drawImage(small, 0, 0, sw, sh, 0, 0, W, H);
    }

    /**
     * 画点阵。progress 0~1 是生成进度，fade 是整体透明度。
     * 每个点依次经历：地面 → 升空 → 落位染色 → 淡出。
     * fall 是失败时的下落进度（0~1），可省略。
     */
    _drawDots(progress, fade, fall) {
      if (fade <= 0.01) return;
      fall = fall || 0;
      var L = this.layout, ctx = this.ctx, W = this.width, H = this.height, unit = this.unit;
      var base = this.base, clock = this.clock;
      var cx = W * 0.5, cy = H * 0.48;
      var floorFade = 1 - smoothstep(0.02, 0.2, progress);   // 地面整体淡出

      for (var i = 0; i < COUNT; i++) {
        var seed = L.seed[i], depth = L.depth[i], shape = L.shape[i];
        var delay = seed * 0.12;                             // 每个点错开一点时间
        var lift = smoothstep(0.04 + delay, 0.26 + delay * 0.5, progress);            // 地面 → 云
        var settle = smoothstep(0.24 + delay * 0.6, 0.56 + delay * 0.3, progress);    // 云 → 落位
        var vanish = smoothstep(0.76 + seed * 0.08, 0.9 + seed * 0.06, progress);     // 淡出
        var rise = lift * shape;                             // 目标越暗，越不离开地面
        var drift = 1 - settle;                              // 落位后停止漂浮

        var x = lerp(L.guessX[i] + Math.sin(clock * 0.7 + seed * TAU) * W * 0.035 * drift, L.realX[i], settle);
        var y = lerp(L.guessY[i] + Math.cos(clock * 0.55 + seed * 9.1) * H * 0.045 * drift, L.realY[i], settle);
        var px = lerp(L.floorX[i], x, rise);
        var py = lerp(L.floorY[i], y, rise);
        px += (px - cx) * vanish * 0.08;                     // 淡出时略微向中心收拢并上飘
        py += (py - cy) * vanish * 0.08 - vanish * 6 * unit;
        if (fall > 0) {                                      // 失败：像沙子一样加速下落，略微散开
          py += fall * fall * H * (0.22 + seed * 0.5);
          px += fall * (hash(i * 5.3 + 1.7) - 0.5) * W * 0.07;
        }
        if (py < -4 || py > H + 4) continue;

        var twinkle = floorFade * (0.5 + 0.5 * Math.sin(clock * 2.4 - depth * 7));
        var floorAlpha = 0.1 + depth * 0.5 + twinkle * 0.25;  // 近排更亮，带闪烁
        var gate = shape > 0.08 ? 1 : 1 - lift;              // 暗处的点升空时淡掉
        var alpha = lerp(floorAlpha, lerp(0.7, 0.95, settle), rise) * gate * (1 - vanish) * fade;
        if (fall > 0) alpha *= 1 - smoothstep(seed * 0.3, 0.6 + seed * 0.4, fall);
        if (alpha < 0.025) continue;

        var tint = rise * settle;                            // 落位后才染上图片的颜色
        var radius = (0.45 + depth * 0.65 + rise * 0.75) * (1 - vanish * 0.7) * unit;
        ctx.fillStyle = 'rgba(' +
          (lerp(base.r, L.red[i], tint) | 0) + ',' +
          (lerp(base.g, L.green[i], tint) | 0) + ',' +
          (lerp(base.b, L.blue[i], tint) | 0) + ',' +
          alpha.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.35, radius), 0, TAU);
        ctx.fill();
      }
    }

    _hud(percent, seconds) {
      if (percent !== this._shownPercent) {
        this._shownPercent = percent;
        if (this.percentEl) this.percentEl.textContent = percent + '%';
        if (this.ringBar) this.ringBar.style.strokeDashoffset = String(RING_LENGTH * (1 - percent / 100));
      }
      var s = Math.floor(seconds);
      if (s !== this._shownSeconds) {
        this._shownSeconds = s;
        if (this.timeEl) this.timeEl.textContent = s + 's';
      }
    }
  }

  return { AiImageLoader: AiImageLoader };
});
