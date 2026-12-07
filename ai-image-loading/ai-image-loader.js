/*!
 * AiImageLoader —— AI 图片生成的等待动画（Canvas 粒子，零依赖）
 *
 * 效果：黑底上有一片透视"地面"上的白点 → 白点升空聚成一团漂浮的云 →
 *       每个点落到它在图片里的位置并染上采样到的颜色 → 图片从中心由模糊变清晰 → 点阵淡出。
 *
 * 两种用法：
 *
 * 1. 已有图片的演示：按 duration 播放完整动画，可循环
 *    const loader = new AiImageLoader(el, { src: photo, duration: 10, loop: true });
 *    loader.setSource(other);   // 换图并重新播放
 *    loader.play();             // 重播
 *    loader.seek(0.4);          // 冻结在指定进度，方便截图 / 调试
 *
 * 2. 真实生成任务：等待多久由宿主决定
 *    const loader = new AiImageLoader(el, {
 *      onResult(img) {},        // 结果图片可绘制
 *      onComplete() {},         // 结果已展示
 *      onError(reason) {},      // 失败
 *      onFailureShown(reason) {}, // 失败提示入场完成，可安排宿主退场
 *      onRetry() {},            // 失败后重试，由宿主重新提交
 *      onRegenerate() {},       // 成功后再次生成，也可以与 onRetry 共用提交函数
 *    });
 *    const task = loader.start();   // 提交任务：立刻出现点阵和已等待时间
 *    task.setStage('排队中');       // 可选：排队阶段文案
 *    task.setProgress(0.4);         // 可选：有真实进度时才显示百分比
 *    task.resolve(imageUrl);        // 交付结果：图片可绘制后约 0.8 秒显影
 *    task.fail(err);                // 报告失败：点阵按 failStyle 收场，出现"重新生成"
 *    // 旧任务晚到的 resolve / fail 会被忽略
 *
 * 真实任务卡片在宿主提供对应回调时显示重新生成操作。
 * 原生 ES 模块入口为 ai-image-loader.mjs，支持默认导出与具名导出 AiImageLoader。
 */
(function (root, factory) {
  var Loader = factory();
  if (typeof module === 'object' && module.exports) module.exports = Loader;
  else root.AiImageLoader = Loader;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ───────── 动画参数 ───────── */
  var COLS = 72, ROWS = 40;                    // 细网格：显影和演示用
  var COLS_SPARSE = 48, ROWS_SPARSE = 27;      // 稀疏网格：长等待阶段用，点数约为细网格的 45%
  var SAMPLE_EDGE = 128;                       // 采样缩略图的最长边（px）
  var MIN_DURATION = 2;                        // 演示生成耗时下限（秒）
  var MAX_WIDTH = 2560;                        // 画布像素宽度上限，防止超大卡片拖慢动画
  var FAIL_DURATION = 0.8;                     // 失败过渡的时长（秒）
  var GHOST_MS = 300;                          // 重试时失败画面淡出的时长（毫秒）
  var FAIL_STYLES = ['floor', 'freeze', 'glyph', 'horizon', 'grid', 'frame', 'classic'];
  var RISE_DURATION = 1.2;                     // 等待开始时点阵从地面升到云团的时长（秒）
  var WAIT_PROGRESS = 0.3;                     // 等待阶段点阵停在时间轴的哪里（云团）
  var WAIT_FRAME_MS = 1000 / 30;               // 稳定漂浮阶段的目标绘制间隔
  var DARK_LIT_RATIO = 0.08;                   // 可见点占比低于它时，保留少量暗粒子，避免深色图整屏变黑
  var RING_RADIUS = 5.25;                      // 进度环半径（SVG 坐标）
  var RING_LENGTH = 2 * Math.PI * RING_RADIUS;
  var TAU = Math.PI * 2;

  /* ───────── 小工具 ───────── */
  function now() { return performance.now(); }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(a, b, x) { var t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }
  function hash(n) { var s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

  /** 演示进度（0~1）→ 显示的百分比：前快后慢，100% 只在真正完成时出现 */
  function percentFor(p) {
    if (p >= 1) return 100;
    return Math.min(99, Math.floor((0.55 * p + 0.45 * (1 - (1 - p) * (1 - p))) * 100));
  }

  var COPY = {
    en: { alt: 'Generated image', creating: 'Creating image', waiting: 'Generating', ready: 'Image ready', failed: 'Generation failed', regenerate: 'Regenerate', again: 'Activate to generate again.', units: ['h', 'm', 's'], space: ' ' },
    zh: { alt: '生成的图片', creating: '正在生成图片', waiting: '生成中', ready: '图片已生成', failed: '生成失败', regenerate: '重新生成', again: '按下可重新生成', units: ['小时', '分', '秒'], space: '' },
    'zh-Hant': { alt: '產生的圖片', creating: '正在產生圖片', waiting: '產生中', ready: '圖片已產生', failed: '產生失敗', regenerate: '重新產生', again: '按下即可重新產生', units: ['小時', '分', '秒'], space: '' },
    ja: { alt: '生成された画像', creating: '画像を作成中', waiting: '生成中', ready: '画像が完成しました', failed: '生成に失敗しました', regenerate: '再生成', again: '押すと再生成します', units: ['時間', '分', '秒'], space: '' }
  };
  function hostLocale(host, locale) {
    var ancestor = host.closest('[lang]');
    return String(locale || (ancestor && ancestor.lang) || navigator.language || 'en');
  }
  function copyFor(locale) {
    if (/^zh(?:-|$)/i.test(locale)) {
      var traditional = !/-Hans(?:-|$)/i.test(locale) && /-(?:Hant|TW|HK|MO)(?:-|$)/i.test(locale);
      return traditional ? COPY['zh-Hant'] : COPY.zh;
    }
    return /^ja(?:-|$)/i.test(locale) ? COPY.ja : COPY.en;
  }
  function formatElapsed(s, copy, demo) {
    var units = copy.units;
    if (s < 60 || demo) return s + units[2];
    var m = Math.floor(s / 60);
    if (m < 60) return m + units[1] + copy.space + String(s % 60).padStart(2, '0') + units[2];
    return Math.floor(m / 60) + units[0] + copy.space + String(m % 60).padStart(2, '0') + units[1];
  }

  function context2D(canvas, options) {
    try { return canvas.getContext('2d', options); } catch (err) { return null; }
  }

  function transitionsFinished(node) {
    if (node.getAnimations) {
      return Promise.all(node.getAnimations().filter(function (a) { return 'transitionProperty' in a; })
        .map(function (a) { return a.finished.catch(function () { /* 宿主可取消入场过渡 */ }); }));
    }
    var css = getComputedStyle(node);
    var durations = css.transitionDuration.split(',').map(parseFloat);
    var delays = css.transitionDelay.split(',').map(parseFloat);
    var end = Math.max.apply(null, css.transitionProperty.split(',').map(function (property, i) {
      return property.trim() === 'none' ? 0 : durations[i % durations.length] + delays[i % delays.length];
    }));
    return end > 0 ? new Promise(function (resolve) { setTimeout(resolve, end * 1000); }) : Promise.resolve();
  }

  /** 点的初始颜色：太暗的颜色会提亮到能在黑底上看见 */
  function parseDotColor(hex) {
    var s = String(hex == null ? '' : hex).trim().replace('#', '');
    if (s.length === 3) s = s.split('').map(function (c) { return c + c; }).join('');
    if (!/^[0-9a-f]{6}$/i.test(s)) return { r: 255, g: 255, b: 255 };
    var r = parseInt(s.slice(0, 2), 16), g = parseInt(s.slice(2, 4), 16), b = parseInt(s.slice(4, 6), 16);
    var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    if (lum < 0.55) {
      var peak = Math.max(r, g, b);
      var gain = peak ? Math.min(255 / peak, 0.55 / lum) : 1;
      var lift = Math.max(0, (0.55 - lum * gain) / (1 - lum * gain));
      r = lerp(r * gain, 255, lift); g = lerp(g * gain, 255, lift); b = lerp(b * gain, 255, lift);
    }
    return { r: r, g: g, b: b };
  }

  /** 读取小尺寸缩略图，同时限制宽和高，避免细长图片产生巨大的采样画布。 */
  function samplePixels(img) {
    var size = imageSize(img);
    if (!size.width || !size.height) return null;
    var scale = Math.min(1, SAMPLE_EDGE / Math.max(size.width, size.height));
    var w = Math.max(1, Math.round(size.width * scale)), h = Math.max(1, Math.round(size.height * scale));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = context2D(c, { willReadFrequently: true });
    if (!ctx) return null;
    try {
      ctx.drawImage(img, 0, 0, w, h);
      return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
    } catch (err) {
      return null;
    }
  }

  function imageSize(img) {
    return {
      width: img.naturalWidth == null ? img.width || 0 : img.naturalWidth,
      height: img.naturalHeight == null ? img.height || 0 : img.naturalHeight
    };
  }

  /** 等比铺满（cover）：返回图片在画布上的绘制矩形 */
  function coverRect(cw, ch, iw, ih) {
    var k = Math.max(cw / iw, ch / ih);
    var w = iw * k, h = ih * k;
    return { x: (cw - w) / 2, y: (ch - h) / 2, w: w, h: h };
  }

  /**
   * 给每个点算好位置和颜色：
   *   floor  地面上的位置（透视梯形）
   *   guess  空中"猜测云"里的位置
   *   real   最终落在图片里的位置（带抖动的网格）
   *   shape  目标像素的亮度（0~1），越暗越不愿离开地面
   * pixels 为 null 时（还没有图片，或读不到像素）全部是纯色点。
   */
  function buildLayout(width, height, cols, rows, cover, pixels, base) {
    var count = cols * rows;
    var L = {
      width: width, height: height, cols: cols, rows: rows, count: count, pixels: pixels,
      seed: new Float32Array(count), depth: new Float32Array(count),
      floorX: new Float32Array(count), floorY: new Float32Array(count),
      guessX: new Float32Array(count), guessY: new Float32Array(count),
      realX: new Float32Array(count), realY: new Float32Array(count),
      shape: new Float32Array(count), rise: new Float32Array(count), dim: new Float32Array(count),
      red: new Float32Array(count), green: new Float32Array(count), blue: new Float32Array(count)
    };
    var cellW = width / cols, cellH = height / rows;
    var lit = 0;
    for (var row = 0; row < rows; row++) {
      var t = row / (rows - 1);
      var depth = t * t * 0.8 + t * 0.2;                       // 0 = 最远一排，1 = 最近一排
      var floorY = lerp(height * 0.6, height + cellH, depth);  // 地面：远排靠上，近排贴底
      var floorSpan = lerp(width * 0.46, width * 1.4, depth);  // 近排更宽，形成透视
      for (var col = 0; col < cols; col++) {
        var i = row * cols + col;
        var u = (col + 0.5) / cols;
        var realX = u * width + (hash(i * 3.1) - 0.5) * cellW * 0.9;
        var realY = (row + 0.5) / rows * height + (hash(i * 7.7) - 0.5) * cellH * 0.9;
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

        var shape = 1, r = base.r, g = base.g, b = base.b;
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
        if (shape > 0.08) lit++;
        L.shape[i] = shape; L.rise[i] = shape; L.dim[i] = 1;
        L.red[i] = r; L.green[i] = g; L.blue[i] = b;
      }
    }

    // 深色图：几乎没有点能离开地面，图片显影前会整屏变黑。
    // 这时让三分之一的暗点以低亮度照常升空、落位，画面上始终能看出还在生成。
    if (pixels && lit / count < DARK_LIT_RATIO) {
      for (var j = 0; j < count; j++) {
        if (L.shape[j] > 0.08 || j % 3 !== 0) continue;
        var pk = Math.max(L.red[j], L.green[j], L.blue[j]);
        var mix = pk < 110 ? 1 - pk / 110 : 0;                 // 纯黑像素的提亮结果仍是黑的，往点的初始颜色靠
        L.red[j] = lerp(L.red[j], base.r * 0.6, mix);
        L.green[j] = lerp(L.green[j], base.g * 0.6, mix);
        L.blue[j] = lerp(L.blue[j], base.b * 0.6, mix);
        L.rise[j] = 1; L.dim[j] = 0.4;
      }
    }
    return L;
  }

  /** 顺时针重试符号，以半径为单位。圆弧和两翼共用一个端点，缩小时也不脱节。 */
  function buildRetryGlyph(count) {
    var points = new Float32Array(count * 2);
    var wingCount = Math.round(count * 0.07);
    var arcCount = count - 2 * wingCount;
    var tipAngle = TAU - Math.PI / 4;
    var tipX = Math.cos(tipAngle), tipY = Math.sin(tipAngle);
    for (var i = 0; i < count; i++) {
      var x, y;
      var scatter = hash(i * 9.1 + 3.3) - 0.5;
      if (i < arcCount) {
        var angle = lerp(0.08, tipAngle, i / (arcCount - 1));
        var reach = 1 + scatter * 0.105 * Math.min(1, (arcCount - 1 - i) / 5);
        x = Math.cos(angle) * reach;
        y = Math.sin(angle) * reach;
      } else {
        var step = (i - arcCount) % wingCount;
        var length = 0.40 * step / (wingCount - 1);
        var spread = scatter * 0.085 * Math.min(1, step / 4);
        var horizontal = i < arcCount + wingCount;
        x = tipX + (horizontal ? -length : spread);
        y = tipY + (horizontal ? spread : -length);
      }
      // 均匀采样保证笔画连续，打乱目标顺序让云团各处的粒子一起汇入箭头。
      var slot = Math.floor(hash(i + 19) * (i + 1)) * 2;
      points[2 * i] = points[slot];
      points[2 * i + 1] = points[slot + 1];
      points[slot] = x;
      points[slot + 1] = y;
    }
    return points;
  }

  /* ───────── 样式（只注入一次） ───────── */
  var STYLE_ID = 'ail-styles';
  var lightTheme = '--ail-ink:#0a0a0b;--ail-focus:rgba(10,10,11,.25);--ail-time:#737373;--ail-ok:#059669;--ail-alert:#e11d48;--ail-shadow:0 0 0 1px rgba(0,0,0,.06),0 1px 2px rgba(0,0,0,.18),0 12px 32px -14px rgba(0,0,0,.45)';
  var darkTheme = '--ail-ink:#fff;--ail-focus:rgba(255,255,255,.3);--ail-time:rgba(255,255,255,.45);--ail-ok:#34d399;--ail-alert:#fb7185;--ail-shadow:0 0 0 1px rgba(255,255,255,.07),0 1px 2px rgba(0,0,0,.4),0 8px 24px -12px rgba(0,0,0,.6)';
  var CSS = [
    ':root{' + lightTheme + '}',
    '@media (prefers-color-scheme:dark){:root{' + darkTheme + '}}',
    '.light{' + lightTheme + '}.dark{' + darkTheme + '}',
    '.ail{display:flex;flex-direction:column;gap:12px;width:100%;max-width:var(--ail-max-width,400px);cursor:pointer;user-select:none;-webkit-user-select:none;text-align:left;outline:none;border-radius:24px;color:var(--ail-ink);font:500 14px/1.2 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}',
    '.ail:focus-visible{box-shadow:0 0 0 2px var(--ail-focus),0 0 0 6px transparent}',
    '.ail[role="group"]{cursor:default}',
    '.ail[role="group"] .ail-retry,.ail[role="group"] .ail-pill-regen{display:none}',
    '.ail-head{display:flex;align-items:center;justify-content:space-between;gap:12px;height:24px;padding:0 4px}',
    '.ail-title{position:relative;flex:1;min-width:0;height:24px;letter-spacing:-.01em}',
    '.ail-title>span{position:absolute;left:0;top:0;bottom:0;display:flex;align-items:center;gap:6px;max-width:100%;white-space:nowrap;transition:opacity .3s ease-out,transform .3s ease-out,filter .3s ease-out}',
    '.ail-title>span>span{min-width:0;overflow:hidden;text-overflow:ellipsis}',
    '.ail-title svg{flex:none}',
    '.ail-title-on{opacity:1;transform:none;filter:none}',
    '.ail-shimmer{-webkit-mask-image:linear-gradient(90deg,rgba(0,0,0,.42) 35%,#000 50%,rgba(0,0,0,.42) 65%);mask-image:linear-gradient(90deg,rgba(0,0,0,.42) 35%,#000 50%,rgba(0,0,0,.42) 65%);-webkit-mask-size:250% 100%;mask-size:250% 100%;animation:ail-shimmer 2.2s linear infinite}',
    '.ail:not([data-state="generating"]) .ail-shimmer{animation-play-state:paused}',
    '@keyframes ail-shimmer{from{-webkit-mask-position:150% 0;mask-position:150% 0}to{-webkit-mask-position:-50% 0;mask-position:-50% 0}}',
    '.ail-title-off{opacity:0;transform:translateY(4px);filter:blur(2px)}',
    '.ail-title-fail{opacity:0;transform:translateY(4px);filter:blur(2px)}',
    '.ail[data-state="ready"] .ail-title-on{opacity:0;transform:translateY(-4px);filter:blur(2px)}',
    '.ail[data-state="ready"] .ail-title-off{opacity:1;transform:none;filter:none}',
    '.ail[data-state="failing"] .ail-title-on,.ail[data-state="failed"] .ail-title-on{opacity:0;transform:translateY(-4px);filter:blur(2px)}',
    '.ail[data-state="failing"] .ail-title-fail,.ail[data-state="failed"] .ail-title-fail{opacity:1;transform:none;filter:none}',
    '.ail-check{width:16px;height:16px;color:var(--ail-ok)}',
    '.ail-alert{width:16px;height:16px;color:var(--ail-alert)}',
    '.ail-time{flex:none;font-size:13px;font-variant-numeric:tabular-nums;color:var(--ail-time);transition:opacity .3s ease-out}',
    '.ail[data-state="failing"] .ail-time,.ail[data-state="failed"] .ail-time{opacity:0}',
    '.ail-frame{position:relative;width:100%;aspect-ratio:var(--ail-aspect,3 / 2);overflow:hidden;border-radius:20px;background:#000;box-shadow:var(--ail-shadow)}',
    '.ail-canvas{position:absolute;inset:0;display:block;width:100%;height:100%}',
    '.ail-static{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;visibility:hidden}.ail[data-state="ready"] .ail-static{visibility:visible}',
    '.ail-sheen{position:absolute;inset:0;border-radius:inherit;pointer-events:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),inset 0 0 0 1px rgba(255,255,255,.03)}',
    '.ail-pills{position:absolute;right:12px;bottom:12px;z-index:1;display:grid;pointer-events:none}',
    '.ail-pill{grid-area:1/1;justify-self:end;display:flex;align-items:center;gap:6px;height:28px;padding:0 10px 0 8px;border-radius:999px;background:rgba(0,0,0,.55);color:rgba(255,255,255,.9);font-size:12px;font-variant-numeric:tabular-nums;box-shadow:inset 0 0 0 1px rgba(255,255,255,.1);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);transition:opacity .3s ease-out,transform .3s ease-out,filter .3s ease-out}',
    '.ail-ring{width:14px;height:14px;transform:rotate(-90deg)}',
    '.ail-ring-bar{transition:stroke-dashoffset .2s ease-out}',
    '.ail-regen-icon{width:14px;height:14px}',
    '.ail-percent{min-width:3ch;text-align:right}',
    '.ail-pill-progress{opacity:1;transform:none;filter:none}',
    '.ail-pill-regen{opacity:0;transform:translateY(4px);filter:blur(2px)}',
    '.ail[data-state="ready"] .ail-pill-progress,.ail[data-pct="off"] .ail-pill-progress{opacity:0;transform:translateY(4px) scale(.95);filter:blur(2px)}',
    '.ail[data-state="failing"] .ail-pill-progress,.ail[data-state="failed"] .ail-pill-progress{opacity:0;transform:translateY(4px) scale(.95);filter:blur(2px)}',
    '.ail[data-state="ready"]:hover .ail-pill-regen,.ail[data-state="ready"]:focus-visible .ail-pill-regen{opacity:1;transform:none;filter:none}',
    '.ail-fail{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;opacity:0;transform:scale(.96);filter:blur(2px);pointer-events:none;transition:opacity .3s ease-out,transform .3s ease-out,filter .3s ease-out}',
    '.ail[data-state="failed"] .ail-fail{opacity:1;transform:none;filter:none}',
    '.ail-fail-icon{width:36px;height:36px;color:#fb7185}',
    '.ail-fail-text{max-width:calc(100% - 32px);overflow-wrap:anywhere;text-align:center;font-size:14px;font-weight:500;color:rgba(255,255,255,.92)}',
    '.ail-retry,.ail-pill{white-space:nowrap}',
    '.ail-retry{display:flex;align-items:center;gap:6px;height:32px;margin-top:2px;padding:0 14px 0 12px;border-radius:999px;background:rgba(255,255,255,.12);box-shadow:inset 0 0 0 1px rgba(255,255,255,.16);color:#fff;font-size:13px;font-weight:500;pointer-events:auto;transition:background .15s}',
    '.ail-retry:hover{background:rgba(255,255,255,.22)}',
    // 有标题栏时省略重复提示；无标题栏时让失败文案和可选的重试入口一起居中。
    '.ail:not([data-fail="classic"]) .ail-fail-icon,.ail:not([data-fail="classic"]) .ail-head + .ail-frame .ail-fail-text{display:none}',
    '.ail:not([data-fail="classic"]) .ail-frame:first-child .ail-fail{flex-flow:row wrap;align-items:center;align-content:center;justify-content:center;gap:6px 10px;padding:0 8px}',
    // floor / freeze / grid：右下角胶囊，和成功后的"重新生成"同位置同样式
    '.ail[data-fail="floor"] .ail-head + .ail-frame .ail-fail,.ail[data-fail="freeze"] .ail-head + .ail-frame .ail-fail,.ail[data-fail="grid"] .ail-head + .ail-frame .ail-fail{align-items:flex-end;justify-content:flex-end;padding:12px}',
    '.ail[data-fail="floor"] .ail-retry,.ail[data-fail="freeze"] .ail-retry,.ail[data-fail="grid"] .ail-retry{height:28px;margin:0;padding:0 10px 0 8px;background:rgba(0,0,0,.55);box-shadow:inset 0 0 0 1px rgba(255,255,255,.1);color:rgba(255,255,255,.9);font-size:12px;-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}',
    '.ail[data-fail="floor"] .ail-retry:hover,.ail[data-fail="freeze"] .ail-retry:hover,.ail[data-fail="grid"] .ail-retry:hover{background:rgba(40,40,40,.7)}',
    // glyph / horizon：按钮在图形下方居中；frame：按钮在取景框正中（默认居中）
    '.ail[data-fail="glyph"] .ail-head + .ail-frame .ail-fail{justify-content:flex-end;bottom:clamp(0px,13.5%,calc(100% - 34px))}',
    '.ail[data-fail="horizon"] .ail-head + .ail-frame .ail-fail{justify-content:flex-end;bottom:clamp(0px,28.5%,calc(100% - 34px))}',
    '.ail-status{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
    // 触屏 WebKit 上，随画布刷新的模糊阴影会带来长帧。描边保留暗色画框的轮廓。
    '@media (pointer:coarse){.ail-frame,.ail-sheen{box-shadow:none}.ail-sheen{box-sizing:border-box;border:1px solid rgba(255,255,255,.08);border-top-color:rgba(255,255,255,.14)}}',
    '@media (hover:none){.ail[role="button"][data-state="ready"] .ail-pill-regen{opacity:1;transform:none;filter:none}}',
    '@media (prefers-reduced-motion:reduce){.ail-shimmer{animation:none;-webkit-mask-image:none;mask-image:none}.ail-title>span,.ail-time,.ail-pill,.ail-fail,.ail-ring-bar{transition:none}.ail[data-state="ready"] .ail-time{display:none}}'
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
     * @param {string|HTMLImageElement|HTMLCanvasElement|ImageBitmap} [options.src]  演示用的图片
     * @param {string} [options.alt]            图片的替代文本
     * @param {number} [options.duration=10]    演示生成耗时（秒），最短 2
     * @param {boolean} [options.loop=true]     演示完成后是否自动重播
     * @param {string} [options.color='#ffffff'] 点的初始颜色
     * @param {number} [options.hold=3.2]       演示完成后停留多久再重播（秒）
     * @param {number} [options.reset=0.9]      重播前的淡出时长（秒）
     * @param {number} [options.reveal=0.8]     真实任务的结果显影时长（秒）
     * @param {'auto'|'fine'|'sparse'} [options.density='auto']  点阵密度：auto 表示长等待用稀疏网格、显影用细网格
     * @param {'floor'|'freeze'|'glyph'|'horizon'|'grid'|'frame'|'classic'} [options.failStyle='floor']  失败页样式：
     *        floor 点阵落回地面；freeze 点阵原地凝固变暗；glyph 点阵聚成断开的圆环；
     *        horizon 点阵压成一条水平线；grid 点阵排回整齐的网格；frame 点阵聚成空的取景框；
     *        classic 点阵落出画面，黑底上显示图标和文字。可用 setFailStyle() 随时更换
     * @param {boolean} [options.showHeader=true] 是否显示标题行
     * @param {boolean} [options.showElapsed=true] 在标题行中显示计时
     * @param {(seconds:number, locale:string) => string} [options.formatElapsed] 自定义整数秒的显示格式
     * @param {string} [options.locale] 默认取挂载点的语言，然后取浏览器语言；内置中、英、日文
     * @param {boolean} [options.announce=true] 创建独立的读屏状态播报区域
     * @param {boolean} [options.showPill=true]   是否显示进度胶囊
     * @param {string} [options.className]      追加到卡片根元素上的类名
     * @param {object} [options.style]          追加到卡片根元素上的样式；可用 --ail-max-width、--ail-aspect 改卡片宽度和比例
     * @param {{creating?:string,waiting?:string,ready?:string,failed?:string,regenerate?:string,again?:string}} [options.labels] 界面文案
     * @param {() => void} [options.onComplete]  显影结束。可见画布已绘出最终帧，离屏画布下次可见时补画。
     * @param {(img: any) => void} [options.onResult]  真实任务的结果图片可绘制
     * @param {(reason: any) => void} [options.onError]  进入失败态时触发；reason 来自 fail()，图片加载失败时是 Error
     * @param {(reason: any) => void} [options.onFailureShown] 失败界面入场完成后触发一次；重试、换图或销毁会取消旧通知
     * @param {() => void} [options.onRetry]   真实任务失败后用户点了"重新生成"
     * @param {() => void} [options.onRegenerate] 真实任务成功后用户点了"重新生成"
     */
    constructor(container, options) {
      if (!container) throw new Error('AiImageLoader: 需要传入一个容器元素');
      injectStyles();
      this.host = container;
      var defaults = {
        src: '', alt: null, duration: 10, loop: true, color: '#ffffff',
        hold: 3.2, reset: 0.9, reveal: 0.8, density: 'auto', failStyle: 'floor',
        showHeader: true, showPill: true, showElapsed: true, announce: true, locale: null, formatElapsed: null, className: '', style: null,
        labels: {}, onComplete: null, onError: null, onFailureShown: null, onResult: null, onRetry: null, onRegenerate: null
      };
      this.opt = Object.assign({}, defaults, options);
      // 透传进来的 undefined / null 不覆盖默认值；时长类选项必须是有限数字
      Object.keys(defaults).forEach(function (key) {
        if (this.opt[key] == null) this.opt[key] = defaults[key];
      }, this);
      this.locale = hostLocale(container, this.opt.locale);
      this._customLabels = Object.assign({}, this.opt.labels);
      this._defaultAlt = this.opt.alt == null;
      this._localize();
      ['hold', 'reset', 'reveal'].forEach(function (key) {
        var value = Number(this.opt[key]);
        this.opt[key] = Number.isFinite(value) ? value : defaults[key];
      }, this);

      this.state = 'loading';     // loading | generating | holding | resetting | waiting | receiving | revealing | failing | failed
      this.phase = '';            // 对外的几种状态：generating | ready | failing | failed
      this.mode = 'demo';         // demo：已有图片的演示；task：真实生成任务
      this.progress = 0;          // 时间轴进度 0~1
      this.clock = 0;             // 漂浮 / 闪烁用的时钟（用限幅的帧间隔推进）
      this.t0 = 0;                // 当前阶段开始的时间戳（ms）
      this.startedAt = 0;         // 真实任务提交的时间戳（ms）
      this.revealStart = 0;       // 结果到达前最后画出的点阵进度
      this.resetT = 0;
      this.resetFrom = 1;         // 重置开始时图片层显现了多少
      this.resetDots = 0;         // 重置开始时点阵停在哪个进度
      this.resetNext = 'generating';
      this.failT = 0;             // 失败过渡的进度 0~1
      this.failFrom = 0;          // 失败时图片层显现了多少
      this.failDots = null;       // 失败时点阵停在哪个进度；null 表示当时没有点阵
      this.failPop = false;       // 失败时点阵是否需要先淡入（当时并不在画面上）
      this.failPopFrom = 0;       // 淡入的起点：失败时地面点已经有多亮
      this.failWaitLayout = false; // 失败画面用等待点阵还是按图片采样的点阵
      this.failStyle = 'floor';   // 这次失败采用的样式
      this.failReveal = false;    // 失败过渡是否沿用显影时的两层点阵
      this.failOld = false;       // 失败时画面上是否还有需要淡出的残余点阵
      this.failProgress = 0;      // 失败那一刻的时间轴进度
      this.failFloor = 0;         // 失败那一刻地面点有多亮（只有旧图淡出途中才不为 0）
      this.failResetWait = false; // 失败时是否正在淡出旧图、准备进入等待
      this.failClock = 0;         // 失败那一刻的漂浮时钟，凝固样式从这里减速停住
      this.ghostFrame = null;     // 重试或中断重置时，短暂保留用户看到的上一帧
      this.ghostT0 = 0;
      this.failOrigin = '';       // 失败时正在绘制的阶段
      this.stage = null;          // 宿主给的排队阶段文案
      this.hostProgress = null;   // 宿主给的真实进度；null 表示未知
      this.image = null;
      this._resultFrame = null;   // 宿主交付的画面及尺寸，供显影和后续重绘使用
      this._paintedUnreadable = false;
      this.pixels = null;
      this.layout = null;         // 按当前图片采样的点阵
      this.waitLayout = null;     // 不依赖图片的等待点阵，显影交接时仍需绘制
      this.base = parseDotColor(this.opt.color);
      this.width = 0; this.height = 0; this.unit = 1;
      this.raf = 0; this.timer = 0; this.last = null; this._stamp = -1;
      this.visible = true; this.frozen = false; this.dead = false; this.dirty = true;
      this.src = null;            // 演示最近一次给的图片来源，重试时用
      this._loadToken = 0;
      this._pending = [];         // 还没完成的图片加载的清理函数
      this._deferred = null;      // 旧图淡出期间就交付了的结果
      this._taskId = 0;
      this._shownPercent = -1; this._shownSeconds = -1; this._shownTitle = '';
      this._tick = this._tick.bind(this);
      this._onTimer = this._onTimer.bind(this);

      this._build();
      this._bind();
      this.setSource(this.opt.src);
    }

    get duration() { return Math.max(MIN_DURATION, Number(this.opt.duration) || 10); }

    /* ── 公开方法 ── */

    /**
     * 重新生成。
     * 演示：图片已显示时会先淡出再开始；还在加载图片时忽略。
     * 真实任务在成功后调用 onRegenerate，在失败后调用 onRetry。
     */
    play() {
      if (this.dead) return;
      var st = this.state;
      if (this.mode === 'task') {
        var action = this._taskAction();
        if (typeof action === 'function') action.call(this.opt);
        return;
      }
      this.frozen = false;
      if (st === 'failed' || st === 'failing') {
        if (this.image) { this._beginReset('generating'); this._wake(); }
        else if (this.src) this._load(this.src);
        return;
      }
      if (st === 'loading' || !this.image) return;
      if (this.reduced) {
        this._finish();
        return;
      }
      if (st !== 'resetting') this._beginReset('generating');
      this._wake();
    }

    /**
     * 开始等待一个真实生成任务：立刻出现点阵和已等待时间，不需要图片地址。
     * 返回的任务句柄只对这一次任务有效，旧任务晚到的 resolve / fail 会被忽略。
     */
    start() {
      if (this.dead) return null;
      this.frozen = false;
      var id = ++this._taskId;
      var self = this;
      this.mode = 'task';
      this.stage = null; this.hostProgress = null;
      this._deferred = null;
      this._setPct(false);
      this._invalidateLoads();
      this.startedAt = now();
      if (this.reduced || this.fallbackImage) this._enterWaiting();
      else if (this.state === 'resetting') {
        this.resetNext = 'waiting';
        this._setPhase('generating');
        this._updateTitle();
      }
      else if (this.image && (this.state === 'holding' || this.state === 'generating' || this.state === 'revealing')) this._beginReset('waiting');
      else this._enterWaiting();
      this._wake();
      return {
        id: id,
        resolve: function (src, alt) { if (self._taskId === id) self.resolve(src, alt); },
        fail: function (reason) { if (self._taskId === id) self.fail(reason); },
        setStage: function (text) { if (self._taskId === id) self.setStage(text); },
        setProgress: function (p) { if (self._taskId === id) self.setProgress(p); }
      };
    }

    /** 交付真实任务的结果图片（地址 / <img> / <canvas> / ImageBitmap）。图片可绘制后短显影并进入就绪。 */
    resolve(src, alt) {
      if (this.dead || this.mode !== 'task') return;
      if (this.state === 'resetting' && this.resetNext === 'waiting') {
        this._deferred = { src: src, alt: alt };              // 旧图还在淡出：记下结果，进入等待后立刻交付
        return;
      }
      if (this.state !== 'waiting' && this.state !== 'receiving') return;
      if (alt != null) { this._defaultAlt = false; this.opt.alt = alt; }
      this.canvas.setAttribute('aria-label', this.opt.alt);
      this._updateAria();
      if (!src) { this._fail(new Error('AiImageLoader: 没有提供结果图片')); return; }
      this.state = 'receiving';
      this._invalidateLoads();                              // 重复交付时，只认最后一次
      var self = this;
      this._loadImage(src, typeof src !== 'string', function (img) { self._onResult(img); });
    }

    /**
     * 标记生成失败：点阵下落消散，然后显示失败提示和"重新生成"。
     * reason 原样传给 onError。图片加载失败时会自动进入这个状态。
     */
    fail(reason) {
      if (this.dead || this.state === 'failed' || this.state === 'failing') return;
      if (this.mode === 'task' && this.state === 'holding') return;
      this._fail(reason);
    }

    /** 真实任务：设置排队阶段文案（传空串恢复默认的等待文案）。 */
    setStage(text) {
      if (this.dead || this.mode !== 'task' || this.phase !== 'generating') return;
      this.stage = text ? String(text) : null;
      this._updateTitle();
      this._updateAria();
    }

    /** 真实任务：报告真实进度（0~1）。只有调用过才显示百分比。 */
    setProgress(p) {
      if (this.dead || this.mode !== 'task' || this.phase !== 'generating') return;
      this.hostProgress = clamp01(Number(p) || 0);
      this._setPct(true);
      this._hud();
    }

    /** 演示：换一张图并按 duration 重新播放。alt 可选。 */
    setSource(src, alt) {
      if (this.dead) return;
      if (this.mode === 'task') {
        this.mode = 'demo';
        this._taskId++;
        this._deferred = null;
        this.stage = null; this.hostProgress = null;
        this._setPct(true);
      }
      if (alt != null) { this._defaultAlt = false; this.opt.alt = alt; }
      this.canvas.setAttribute('aria-label', this.opt.alt);
      this._updateAria();
      this.frozen = false;
      this._load(src);
    }

    setDuration(seconds) {
      this.opt.duration = seconds;
      // 播放中改时长：保持当前进度不变，只改变剩余部分的速度
      if (this.state === 'generating') this.t0 = now() - this.progress * this.duration * 1000;
      this._arm();
    }
    setLoop(loop) { this.opt.loop = !!loop; this._arm(); }
    setColor(hex) {
      this.opt.color = hex; this.base = parseDotColor(hex);
      this.layout = this.waitLayout = null;
      this.dirty = true;
      if (this.visible && !document.hidden) this._render();
    }

    /**
     * 运行中更换界面文案（比如宿主切换了语言）。只需要传要改的那几项。
     * 字体跟随页面：给卡片或它的祖先元素设置 lang（zh-CN、ja 等），浏览器会选对应语言的字形。
     */
    setLabels(labels) {
      if (this.dead || !labels) return;
      Object.keys(labels).forEach(function (key) {
        if (labels[key] != null) this._customLabels[key] = String(labels[key]);
      }, this);
      this._localize();
      this._refreshLabels();
    }

    /** 切换内置文案、默认图片说明及计时语言，保留宿主提供的文字和当前任务。 */
    setLocale(locale) {
      if (this.dead) return;
      this.locale = hostLocale(this.host, locale);
      this.root.lang = this.locale;
      this._localize();
      this._shownSeconds = -1;
      this.canvas.setAttribute('aria-label', this.opt.alt);
      if (this.fallbackImage) this.fallbackImage.alt = this.opt.alt;
      this._refreshLabels();
      this._hud();
    }

    _localize() {
      var copy = this._copy = copyFor(this.locale);
      if (this._defaultAlt) this.opt.alt = copy.alt;
      var labels = this.opt.labels = Object.assign({}, this._customLabels);
      ['creating', 'waiting', 'ready', 'failed', 'regenerate', 'again'].forEach(function (key) {
        if (labels[key] == null) labels[key] = copy[key];
      });
    }

    _refreshLabels() {
      var L = this.opt.labels;
      if (this.readyEl) this.readyEl.textContent = L.ready;
      if (this.failTitleEl) this.failTitleEl.textContent = L.failed;
      this.failTextEl.textContent = L.failed;
      this.retryText.nodeValue = L.regenerate;
      if (this.regenText) this.regenText.nodeValue = L.regenerate;
      this._updateStatus();
      this._updateTitle();
      this._updateAria();
    }

    /**
     * 换一套失败样式：FAIL_STYLES 里的任意一个，其他值按 'floor' 处理。
     * 已经在失败页（或失败过渡中）时立刻按新样式重画。
     */
    setFailStyle(name) {
      if (this.dead) return;
      this.opt.failStyle = name;
      this.root.dataset.fail = this._failStyleName();
      if (this.state !== 'failed' && this.state !== 'failing') return;
      this._applyFailStyle();
      this.dirty = true;
      if (this.state === 'failed' && this.visible && !document.hidden) this._render();
      else this._wake();
    }

    /**
     * 演示模式中冻结在指定进度（0~1）。图片仍在加载时，到图后画出指定帧。
     * 之后调用 play() 会从头重新生成。
     */
    seek(progress, opts) {
      if (this.dead || this.mode !== 'demo' || (!this.image && (this.state !== 'loading' || !this.src))) return;
      this.frozen = true;
      this._stop(); this._clearTimer();
      this.progress = clamp01(Number(progress) || 0);
      if (opts && opts.clock != null) this.clock = opts.clock;
      if (!this.image) return;
      this.state = this.progress >= 1 ? 'holding' : 'generating';
      this._setPhase(this.progress >= 1 ? 'ready' : 'generating');
      this.dirty = true;
      this._render(true);
    }

    destroy() {
      if (this.dead) return;
      this.dead = true;
      this._invalidateLoads();
      this._stop(); this._clearTimer();
      this.io.disconnect();
      this.ro.disconnect();
      this.mq.removeEventListener('change', this._onMotionChange);
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
      this.root.removeEventListener('click', this._onClick);
      this.root.removeEventListener('keydown', this._onKey);
      this.root.remove();
      if (this.statusEl) this.statusEl.remove();
      this._deferred = this._resultFrame = this.image = this.pixels = this.layout = this.waitLayout = null;
    }

    /* ── 搭建 DOM ── */

    _build() {
      var labels = this.opt.labels;
      var root = this.root = el('div', 'ail');
      if (this.opt.locale || !this.host.closest('[lang]')) root.lang = this.locale;
      root.setAttribute('role', 'button');
      root.tabIndex = 0;
      root.dataset.state = 'generating';
      root.dataset.pct = 'on';
      root.dataset.fail = this._failStyleName();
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
        title.setAttribute('aria-hidden', 'true');     // 当前状态已包含在卡片的可访问名称中
        var on = el('span', 'ail-title-on');
        this.titleEl = el('span', 'ail-shimmer', labels.creating);
        on.appendChild(this.titleEl);
        var off = el('span', 'ail-title-off');
        off.appendChild(svg(ICON_CHECK, 'ail-check'));
        off.appendChild(this.readyEl = el('span', '', labels.ready));
        var bad = el('span', 'ail-title-fail');
        bad.appendChild(svg(ICON_ALERT, 'ail-alert'));
        bad.appendChild(this.failTitleEl = el('span', '', labels.failed));
        title.appendChild(on);
        title.appendChild(off);
        title.appendChild(bad);
        head.appendChild(title);
        if (this.opt.showElapsed) head.appendChild(this.timeEl = el('span', 'ail-time'));
        root.appendChild(head);
      }

      var frame = el('div', 'ail-frame');
      this.canvas = el('canvas', 'ail-canvas');
      this.canvas.setAttribute('role', 'img');
      this.ctx = context2D(this.canvas, { alpha: false });
      frame.appendChild(this.canvas);
      frame.appendChild(el('div', 'ail-sheen'));

      // 失败提示：图标 + 文案 + 重新生成。整张卡片本身就能点，所以这里不需要真的按钮
      var fail = this.failEl = el('div', 'ail-fail');
      fail.setAttribute('aria-hidden', 'true');
      fail.appendChild(svg(ICON_ALERT, 'ail-fail-icon'));
      fail.appendChild(this.failTextEl = el('span', 'ail-fail-text', labels.failed));
      var retry = el('span', 'ail-retry');
      retry.appendChild(svg(ICON_REGEN, 'ail-regen-icon'));
      retry.appendChild(this.retryText = document.createTextNode(labels.regenerate));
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
        regenPill.appendChild(this.regenText = document.createTextNode(labels.regenerate));
        pills.appendChild(progressPill);
        pills.appendChild(regenPill);
        frame.appendChild(pills);
      }
      root.appendChild(frame);

      // 图片层：先画到离屏画布（做模糊和中心遮罩），再贴到主画布
      this.layer = document.createElement('canvas');
      this.layerCtx = context2D(this.layer);
      this.scratch = document.createElement('canvas');
      this.scratchCtx = context2D(this.scratch);
      if (!this.ctx || !this.layerCtx) this._enableStaticImage();
      this._hasFilter = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

      this.host.appendChild(root);

      // 完成 / 失败的播报。按钮的子节点不进无障碍树，所以放在卡片外面，紧跟其后
      if (this.opt.announce) {
        this.statusEl = el('span', 'ail-status');
        this.statusEl.setAttribute('role', 'status');
        this.host.appendChild(this.statusEl);
      }
    }

    _bind() {
      var self = this;
      this._onClick = function () { self.play(); };
      this._onKey = function (e) {
        if (self.root.getAttribute('role') === 'button' && !e.repeat && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault(); self.play();
        }
      };
      this.root.addEventListener('click', this._onClick);
      this.root.addEventListener('keydown', this._onKey);

      this.mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reduced = this.mq.matches;
      this._onMotionChange = function () {
        if (self.dead) return;
        self._stop();
        self.reduced = self.mq.matches;
        self.dirty = true;
        if (self.frozen) { self._wake(); return; }
        if (self.reduced && self.state === 'resetting' && self.resetNext === 'waiting') {
          self._enterWaiting();
        } else if (self.reduced && (self.state === 'generating' || self.state === 'resetting' || self.state === 'revealing')) {
          self._finish();                                   // 减少动效：直接给出结果
        } else if (self.reduced && self.state === 'failing') {
          self._finishFailure();
        } else if (self.reduced && (self.state === 'waiting' || self.state === 'receiving')) {
          self.progress = WAIT_PROGRESS;
        }
        self._arm();
        self._wake();
      };
      this.mq.addEventListener('change', this._onMotionChange);
      this._onVisibilityChange = function () {
        if (document.hidden) self._leaveView(); else self._wake();
      };
      document.addEventListener('visibilitychange', this._onVisibilityChange);

      // 滚出视口就停笔，返回时按真实时间接上
      this.io = new IntersectionObserver(function (entries) {
        var visible = entries[entries.length - 1].isIntersecting;
        if (visible === self.visible) return;
        self.visible = visible;
        if (visible) self._wake(); else self._leaveView();
      });
      this.io.observe(this.root);

      this.ro = new ResizeObserver(function () {
        self.dirty = true;
        self._wake();
      });
      if (!this.fallbackImage) this.ro.observe(this.canvas);
    }

    /* ── 图片加载 ── */

    /** 作废还没完成的加载，并摘掉它们的监听 */
    _invalidateLoads() {
      this._loadToken++;
      this._failureNotice = null;
      this._failureReason = null;
      this._clearLoadListeners();
    }

    _clearLoadListeners() {
      var list = this._pending;
      this._pending = [];
      for (var i = 0; i < list.length; i++) {
        try { list[i](); } catch (err) { /* 清理失败不影响主流程 */ }
      }
    }

    /** 等图片可绘制。ok / err 只在这次加载仍然有效（没被换图、失败或销毁）时触发 */
    _await(src, ok, err) {
      var token = this._loadToken, self = this;
      var settled = false;
      function settle(callback, value) {
        if (settled || token !== self._loadToken || self.dead) return;
        settled = true;
        self._clearLoadListeners();
        callback(value);
      }

      if (typeof src === 'string') {
        var img = new Image();
        var canRetry = !/^(data:|blob:)/i.test(src);
        img.crossOrigin = 'anonymous';      // 需要能读像素，所以先按 CORS 加载
        img.onload = function () { settle(ok, img); };
        img.onerror = function () {
          if (token !== self._loadToken || self.dead) return;
          if (canRetry) {
            // 带 crossOrigin 加载不了的图片（比如 file:// 下的本地图片）去掉它再试一次。
            // 这样图片至少能显示，只是读不到像素，点阵会保持纯色。
            canRetry = false;
            var plain = new Image();
            plain.onload = function () { settle(ok, plain); };
            plain.onerror = function () { settle(err, 'AiImageLoader: 图片加载失败 ' + src); };
            self._pending.push(function () { plain.onload = plain.onerror = null; });
            plain.src = src;
            return;
          }
          settle(err, 'AiImageLoader: 图片加载失败 ' + src);
        };
        this._pending.push(function () { img.onload = img.onerror = null; });
        img.src = src;
      } else if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement &&
                 !(src.complete && (src.currentSrc || src.getAttribute('src')))) {
        // <img> 还没给地址，或者还在加载：等它的 load / error
        var load = function () { settle(ok, src); };
        var error = function () { settle(err, 'AiImageLoader: 图片加载失败'); };
        src.addEventListener('load', load, { once: true });
        src.addEventListener('error', error, { once: true });
        this._pending.push(function () {
          src.removeEventListener('load', load);
          src.removeEventListener('error', error);
        });
      } else {
        settle(ok, src);
      }
    }

    _enableStaticImage() {
      if (this.fallbackImage) return;
      if (this.ro) this.ro.unobserve(this.canvas);
      this.fallbackImage = el('img', 'ail-static');
      this.fallbackImage.alt = this.opt.alt;
      this.canvas.replaceWith(this.fallbackImage);
      this.ghostFrame = null;
    }

    /** 静态结果也由组件持有，宿主可以在 onResult 中立刻复用它交付的元素。 */
    _loadImage(src, snapshot, ready) {
      var self = this;
      function reject(message) { self._fail(new Error(message)); }
      function accept(img) {
        self.image = img;
        self.pixels = self.fallbackImage ? null : samplePixels(img);
        self.layout = null;
        if (!self.fallbackImage && !self.pixels) console.warn('AiImageLoader: 读不到图片像素（通常是跨域或 file:// 下的本地图片），点阵将保持纯色。');
        ready(img);
      }
      this._await(src, function (img) {
        var size = imageSize(img);
        if (!size.width || !size.height) { reject('AiImageLoader: 图片没有可显示的尺寸'); return; }
        self._resultFrame = null;
        if (snapshot && !self.fallbackImage) {
          var pattern;
          try { pattern = self.ctx.createPattern(img, 'no-repeat'); } catch (err) { /* 改用静态图片 */ }
          if (pattern) self._resultFrame = { width: size.width, height: size.height, pattern: pattern };
          else self._enableStaticImage();
        }
        if (!self.fallbackImage) { accept(img); return; }
        var picture = el('img', 'ail-static');
        var url = img.currentSrc || img.src;
        if (!url) {
          try {
            var bitmap = img;
            if (typeof bitmap.toDataURL !== 'function') {
              bitmap = document.createElement('canvas');
              bitmap.width = size.width; bitmap.height = size.height;
              var ctx = context2D(bitmap);
              if (!ctx) throw new Error('没有可用的 2D 画布来转换位图');
              ctx.drawImage(img, 0, 0);
            }
            url = bitmap.toDataURL();
          } catch (err) { reject('AiImageLoader: 无法显示静态位图。' + err.message); return; }
        }
        if (img.crossOrigin != null) picture.crossOrigin = img.crossOrigin;
        if (img.referrerPolicy) picture.referrerPolicy = img.referrerPolicy;
        self._await(picture, function () {
          picture.alt = self.opt.alt;
          self.fallbackImage.replaceWith(picture);
          self.fallbackImage = picture;
          accept(img);
        }, reject);
        picture.src = url;
      }, reject);
    }

    /** 演示：加载 src，图片可绘制后从头播放 */
    _load(src) {
      this._invalidateLoads();
      var self = this;
      this.src = src;
      this.image = this._resultFrame = this.pixels = this.layout = null;
      this.progress = 0;
      this._setState('loading');
      this._setPhase('generating');
      this._updateTitle();
      this.dirty = true;
      this._render();
      if (!src) return;
      this._loadImage(src, false, function () { self._adopt(); });
    }

    _adopt() {
      if (this.frozen) { this.seek(this.progress); return; }
      if (this.fallbackImage) { this._finish(); return; }
      this._beginGenerating();
      this._wake();
    }

    /** 真实任务：结果图片可绘制 */
    _onResult(img) {
      this.dirty = true;
      var delivery = this._loadToken;
      try {
        if (typeof this.opt.onResult === 'function') this.opt.onResult(img);
      } finally {
        // 宿主抛错时继续完成已接收的结果；回调中已改交付或任务时，沿用新的状态。
        if (delivery === this._loadToken && this.state === 'receiving') {
          this.revealStart = this.progress;
          if (this.reduced || this.fallbackImage) this._finish();
          else { this._setState('revealing'); this._wake(); }
        }
      }
    }

    /* ── 调度 ── */

    _wake() {
      if (this.dead || this.raf || !this.visible || document.hidden) return;
      if (this.frozen) { if (this.dirty) this._render(); return; }
      this.raf = requestAnimationFrame(this._tick);
    }

    _stop() {
      if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
      this.last = null;
      this.ghostFrame = null;
    }

    _leaveView() {
      this._stop();
      if (this._failureNotice) this._failureNotice();
    }

    _clearTimer() {
      if (this.timer) { clearTimeout(this.timer); this.timer = 0; }
    }

    /** 下一次状态切换的时间戳；没有就返回 Infinity */
    _deadline() {
      var t = this.t0;
      switch (this.state) {
        case 'generating': return t + this.duration * 1000;
        case 'revealing': return t + Math.max(0, this.opt.reveal) * 1000;
        case 'resetting': return t + Math.max(0, this.opt.reset) * 1000;
        case 'failing': return t + FAIL_DURATION * 1000;
        case 'holding': return this.mode === 'demo' && this.opt.loop && !this.reduced && !this.fallbackImage ? t + Math.max(0, this.opt.hold) * 1000 : Infinity;
        case 'waiting': case 'receiving': return this.timeEl && (this.reduced || this.fallbackImage) ? now() + 1000 : Infinity;
        default: return Infinity;
      }
    }

    /**
     * 定时器只负责按时推进状态和回调：停留态不重绘、卡片在视口外或标签页在后台时，
     * 都靠它让 onComplete / 重播准时发生。
     */
    _arm() {
      this._clearTimer();
      if (this.dead || this.frozen) return;
      var at = this._deadline();
      if (!Number.isFinite(at)) return;
      this.timer = setTimeout(this._onTimer, Math.max(0, at - now()));
    }

    _onTimer() {
      this.timer = 0;
      if (this.dead || this.frozen) return;
      var changed = this._update(now());
      if (this.dead || this.frozen) return;
      this._arm();
      if (changed && this.visible) this._wake();
      else this._hud();
    }

    _tick(nowTs) {
      this.raf = 0;
      if (this.dead || this.frozen) return;
      if (nowTs === this._stamp) return;                    // 同一个刷新时刻只处理一次
      this._stamp = nowTs;
      var interval = this.last === null ? 0 : Math.max(0, nowTs - this.last);
      var cruising = (this.state === 'waiting' || this.state === 'receiving') && this.progress === WAIT_PROGRESS;
      // 允许浏览器时间戳有小幅抖动。升空、显影和失败过渡仍跟随屏幕刷新。
      if (cruising && !this.dirty && !this.reduced && this.last !== null && interval < WAIT_FRAME_MS - 1) {
        this._wake();
        return;
      }
      this.last = nowTs;
      if (!this.reduced) this.clock += Math.min(interval / 1000, 0.05);
      var changed = this._update(nowTs);
      if (this.dead || this.frozen) return;
      var animated = this._animated();
      if (changed || this.dirty || animated) this._render();
      if (animated) this._wake(); else this.last = null;
    }

    /** 这个状态下画面是否在持续变化（需要逐帧绘制） */
    _animated() {
      if (this.fallbackImage) return false;
      var st = this.state;
      if (st === 'waiting' || st === 'receiving') return !this.reduced;
      return st === 'revealing' || st === 'generating' || st === 'resetting' || st === 'failing';
    }

    /** 按真实时间推进状态。返回画面是否发生了阶段性的变化。 */
    _update(ts) {
      var st = this.state, t = this.t0, changed = false;
      if (this.reduced || this.fallbackImage) {
        if (st === 'resetting' && this.resetNext === 'waiting') {
          this._enterWaiting();                             // 减少动效：跳过旧图淡出，直接进入等待
          return true;
        }
        if (st === 'generating' || st === 'resetting' || st === 'revealing') {
          this._finish();                                   // 减少动效：直接给出结果
          return true;
        }
      }
      switch (st) {
        case 'generating':
          this.progress = clamp01((ts - t) / (this.duration * 1000));
          if (this.progress >= 1) { this._finish(); changed = true; }
          break;
        case 'waiting': case 'receiving':
          this.progress = WAIT_PROGRESS * (this.reduced ? 1 : smoothstep(0, RISE_DURATION * 1000, ts - t));
          break;
        case 'revealing':
          var span = Math.max(0, this.opt.reveal) * 1000;
          this.progress = lerp(this.revealStart, 1, span > 0 ? clamp01((ts - t) / span) : 1);
          if (this.progress >= 1) { this._finish(); changed = true; }
          break;
        case 'holding':
          if (this.mode === 'demo' && this.opt.loop && !this.reduced && !this.fallbackImage && ts - t >= Math.max(0, this.opt.hold) * 1000) {
            this._beginReset('generating'); changed = true;
          }
          break;
        case 'resetting':
          var resetSpan = Math.max(0, this.opt.reset) * 1000;
          this.resetT = resetSpan > 0 ? clamp01((ts - t) / resetSpan) : 1;
          if (this.resetT >= 1) {
            if (this.resetNext === 'waiting') this._enterWaiting(); else this._beginGenerating();
            changed = true;
          }
          break;
        case 'failing':
          this.failT = clamp01((ts - t) / (FAIL_DURATION * 1000));
          if (this.failT >= 1) { this._finishFailure(); changed = true; }
          break;
      }
      return changed;
    }

    /* ── 状态切换 ── */

    _setState(state) {
      this.state = state;
      if (state === 'holding' || state === 'failed' || state === 'loading') this.ghostFrame = null;
      this.t0 = now();
      this._arm();
    }

    _beginGenerating() {
      this._setState('generating');
      this.progress = 0;
      this._setPhase('generating');
      this._updateTitle();
      this.dirty = true;
    }

    _enterWaiting() {
      this._startGhost();
      this._setState('waiting');
      this.progress = this.reduced ? WAIT_PROGRESS : 0;
      this.image = this._resultFrame = this.pixels = this.layout = null;
      this._setPhase('generating');
      this._updateTitle();
      this.dirty = true;
      var d = this._deferred;
      this._deferred = null;
      if (d) this.resolve(d.src, d.alt);
    }

    /** 进入重置：记下当前画面，之后从它淡出。next 是重置结束后进入的状态。 */
    _beginReset(next) {
      var st = this.state;
      var finished = st === 'holding';
      var failed = st === 'failed' || st === 'failing';
      this.resetFrom = finished ? 1 : failed ? 0 : smoothstep(0.64, 1, this.progress);
      this.resetDots = finished || failed || st === 'revealing' || this.progress <= 0.04 ? 0 : this.progress;
      this.resetNext = next || 'generating';
      this.resetT = 0;
      this._startGhost();
      this._setState('resetting');
      this._setPhase('generating');
      this._updateTitle();
      this.dirty = true;
    }

    /** 进入失败态：记下当前画面，点阵从那里开始下落消散。 */
    _fail(reason) {
      this._invalidateLoads();
      this._deferred = null;
      this.frozen = false;
      var st = this.state;
      var dots = st === 'generating' || st === 'revealing';
      var resetting = st === 'resetting';
      // 旧图淡出途中失败：从当前的图片透明度和地面点亮度接着走，不让画面跳变
      this.failFrom = st === 'holding' ? 1 : dots ? smoothstep(0.64, 1, this.progress)
        : resetting ? this.resetFrom * (1 - smoothstep(0, 0.75, this.resetT)) : 0;
      this.failOrigin = st === 'receiving' ? 'waiting' : st;
      this.failProgress = this.progress;
      this.failFloor = !resetting ? 0 : this.resetFrom === 0 && this.resetDots === 0 ? 1 : smoothstep(0.35, 1, this.resetT);
      this.failResetWait = resetting && this.resetNext === 'waiting';
      this.failClock = this.clock;
      this._failureReason = reason;
      // 重置或重试的混合画面可能同时含有旧图、两组点阵。让失败过渡从实际可见的一帧接上。
      if (resetting || this.ghostFrame) this.ghostFrame = this._captureFrame();
      this._applyFailStyle();
      this.failT = 0;
      if (this.reduced || this.fallbackImage) {
        this._finishFailure();
      } else {
        this._setState('failing');
        this._setPhase('failing');
        this._wake();
      }
      if (reason instanceof Error) console.warn(reason.message);
      if (typeof this.opt.onError === 'function') this.opt.onError(reason);
    }

    _finishFailure() {
      this.failT = 1;
      this._setState('failed');
      this._setPhase('failed');
      this.dirty = true;
      this._render();
      var callback = this.opt.onFailureShown;
      if (typeof callback !== 'function') return;
      var self = this, token = this._loadToken, reason = this._failureReason;
      var notify = this._failureNotice = function () {
        if (self._failureNotice !== notify) return;
        self._failureNotice = null;
        if (!self.dead && self.state === 'failed' && self._loadToken === token) callback.call(self.opt, reason);
      };
      var pending = [];
      if (!this.reduced && this.visible && !document.hidden) {
        pending.push(transitionsFinished(this.failEl));
        if (this.failTitleEl) pending.push(transitionsFinished(this.failTitleEl.parentNode));
      }
      // 即使入场时长为零，也先让 onError 返回；宿主可以在其中取消、重试或销毁。
      Promise.all(pending).then(notify);
    }

    _failStyleName() {
      var name = this.opt.failStyle;
      return FAIL_STYLES.indexOf(name) >= 0 ? name : 'floor';
    }

    /**
     * 按当前样式决定失败画面用哪组点阵、从哪里开始。
     * 失败那一刻的画面记在 failOrigin / failProgress 等字段里，所以失败后换样式也能重新推导。
     */
    _applyFailStyle() {
      var style = this.failStyle = this._failStyleName();
      var st = this.failOrigin, p = this.failProgress;
      var classic = style === 'classic';
      var dots = st === 'generating' || st === 'revealing';
      var waiting = st === 'waiting', resetting = st === 'resetting';
      // 画面上有没有可以接着用的点阵；显影后段点已经基本淡完，新样式改为另起一组
      var live = waiting || (dots && (classic || p <= 0.82));
      this.failReveal = st === 'revealing' && live;
      this.failOld = dots && !live;                          // 另起一组时，画面上残余的旧点要淡出而不是直接消失
      if (classic) {
        this.failDots = dots || waiting ? p : st === 'holding' ? null : 0;
        this.failPop = !waiting && (!dots || p < 0.02);
        this.failPopFrom = this.failFloor;
        this.failWaitLayout = waiting || this.failResetWait;
      } else if (live) {
        this.failDots = p;
        this.failPop = false;
        this.failPopFrom = 0;
        this.failWaitLayout = waiting;
      } else {
        // 画面上没有点阵（图片已显示、还在加载、旧图淡出中）：凝固样式淡入一团云，其余从地面开始
        var cloud = style === 'freeze';
        this.failDots = cloud ? WAIT_PROGRESS : 0;
        this.failPop = true;
        this.failPopFrom = cloud ? 0 : this.failFloor;
        this.failWaitLayout = cloud || !resetting || this.failResetWait;
      }
    }

    /** 只在过渡被打断时复制一次画布。截图后仍可释放原图、切换点阵布局或调整卡片尺寸。 */
    _captureFrame() {
      if (this.reduced || this.fallbackImage || !this.visible || document.hidden || !this.width || !this.height) return null;
      var frame = document.createElement('canvas');
      frame.width = this.canvas.width;
      frame.height = this.canvas.height;
      var ctx = context2D(frame, { alpha: false });
      if (!ctx) return null;
      ctx.drawImage(this.canvas, 0, 0);
      this.ghostT0 = now();
      return frame;
    }

    _ghost() {
      if (!this.ghostFrame) return 1;
      var elapsed = this.state === 'failing' ? this.failT * FAIL_DURATION * 1000 : now() - this.ghostT0;
      return clamp01(elapsed / GHOST_MS);
    }

    _startGhost() {
      var failed = this.state === 'failed' || this.state === 'failing';
      // 受限图片的像素不能带进下一次任务，否则新任务的画布也无法导出。
      this.ghostFrame = failed && !this._paintedUnreadable && (this.state === 'failing' || this.failStyle !== 'classic')
        ? this._captureFrame() : null;
    }

    _finish() {
      this._setState('holding');
      this.progress = 1;
      this._setPhase('ready');
      this.dirty = true;
      this._render();
      if (typeof this.opt.onComplete === 'function') this.opt.onComplete();
    }

    _setPhase(phase) {
      if (phase !== this.phase) {
        this.phase = phase;
        this.root.dataset.state = phase;
        this._updateStatus();
      }
      this._updateAria();        // 阶段没变时也要刷新：图片描述或等待文案可能变了
    }

    _updateStatus() {
      if (!this.statusEl) return;
      // 播报节点和卡片是兄弟元素。卡片单独指定的语言需要同步，祖先的语言则自然继承。
      var lang = this.root.getAttribute('lang');
      if (lang !== this.statusEl.getAttribute('lang')) {
        if (lang === null) this.statusEl.removeAttribute('lang'); else this.statusEl.lang = lang;
      }
      var labels = this.opt.labels;
      var message = this.phase === 'ready' ? labels.ready : this.phase === 'generating' ? '' : labels.failed;
      if (this.statusEl.textContent !== message) this.statusEl.textContent = message;
    }

    _setPct(on) { this.root.dataset.pct = on ? 'on' : 'off'; }

    /* ── 文案 ── */

    _titleText() {
      var st = this.state;
      var task = this.mode === 'task' && (st === 'waiting' || st === 'receiving' || st === 'revealing' ||
        (st === 'resetting' && this.resetNext === 'waiting'));
      if (task) return this.stage || this.opt.labels.waiting;
      return this.opt.labels.creating;
    }

    _updateTitle() {
      var text = this._titleText();
      if (text === this._shownTitle) return;
      this._shownTitle = text;
      if (this.titleEl) this.titleEl.textContent = text;
    }

    _taskAction() {
      if (this.state === 'holding') return this.opt.onRegenerate;
      if (this.state === 'failed' || this.state === 'failing') return this.opt.onRetry;
      return null;
    }

    /** 只在卡片有实际操作时显示操作提示并加入键盘焦点顺序。 */
    _updateAria() {
      var labels = this.opt.labels;
      var label = this.phase === 'ready' ? labels.ready : this.phase === 'generating' ? this._titleText() : labels.failed;
      var active = this.mode === 'task' ? typeof this._taskAction() === 'function' : this.state !== 'loading' && !!(this.image || this.src);
      this.root.tabIndex = active ? 0 : -1;
      this.root.setAttribute('role', active ? 'button' : 'group');
      var parts = [this.opt.alt, label];
      if (active) parts.push(labels.again);
      this.root.setAttribute('aria-label', parts.filter(Boolean).join(this._copy === COPY.en ? '. ' : '。'));
    }

    _hud() {
      var st = this.state;
      if (st === 'failing' || st === 'failed') return;
      var percent, seconds;
      if (this.mode === 'task') {
        seconds = Math.max(0, Math.floor(((st === 'holding' ? this.t0 : now()) - this.startedAt) / 1000));
        percent = this.hostProgress == null ? null : Math.floor(this.hostProgress * 100);
      } else if (st === 'loading' || st === 'resetting') {
        seconds = 0; percent = 0;
      } else {
        seconds = Math.floor(st === 'holding' ? this.duration : this.progress * this.duration);
        percent = percentFor(this.progress);
      }
      if (percent !== this._shownPercent) {
        this._shownPercent = percent;
        if (this.percentEl) this.percentEl.textContent = (percent == null ? 0 : percent) + '%';
        if (this.ringBar) this.ringBar.style.strokeDashoffset = String(RING_LENGTH * (1 - (percent || 0) / 100));
      }
      if (this.timeEl && seconds !== this._shownSeconds) {
        this._shownSeconds = seconds;
        this.timeEl.textContent = typeof this.opt.formatElapsed === 'function'
          ? this.opt.formatElapsed(seconds, this.locale) : formatElapsed(seconds, this._copy, this.mode === 'demo');
      }
    }

    /* ── 绘制 ── */

    /** 让画布跟上 CSS 尺寸和 DPR；还没布局好（尺寸为 0）时返回 false */
    _syncSize() {
      var rect = this.canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return false;
      var dpr = Math.min(window.devicePixelRatio || 1, 2, MAX_WIDTH / rect.width);
      var w = Math.max(1, Math.round(rect.width * dpr));
      var h = Math.max(1, Math.round(rect.height * dpr));
      // 一张无 CORS 授权的图会使画布无法导出。进入下一张可读图或空画面时丢弃旧的像素缓冲。
      var clearPrevious = this._paintedUnreadable && (!this.image || this.pixels !== null);
      if (this.canvas.width !== w || this.canvas.height !== h || clearPrevious) {
        this.canvas.width = this.layer.width = w;
        this.canvas.height = this.layer.height = h;
        if (clearPrevious) { this.scratch.width = 1; this._paintedUnreadable = false; }
      }
      this.width = w; this.height = h;
      // 点的大小以 400px 宽的卡片为基准，随卡片宽度等比缩放
      this.unit = dpr * Math.max(0.6, rect.width / 400);
      return true;
    }

    _render(force) {
      if (!this.fallbackImage && (force || (this.visible && !document.hidden)) && (this.dirty || this._animated()) && this._syncSize()) {
        var ctx = this.ctx, W = this.width, H = this.height;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
        this._draw();
        if (this.ghostFrame) {
          var opacity = 1 - this._ghost();
          if (opacity > 0) {
            ctx.globalAlpha = opacity;
            ctx.drawImage(this.ghostFrame, 0, 0, W, H);
            ctx.globalAlpha = 1;
          } else this.ghostFrame = null;
        }
        this.dirty = false;
      }
      this._hud();
    }

    /** 等待云团与结果图各保留一份布局，显影时可以同时取用。 */
    _layoutFor(cover, waiting) {
      var W = this.width, H = this.height;
      var sparse = waiting ? this.opt.density !== 'fine' : this.opt.density === 'sparse';
      var cols = sparse ? COLS_SPARSE : COLS;
      var pixels = waiting ? null : this.pixels;
      var L = waiting ? this.waitLayout : this.layout;
      if (!L || L.width !== W || L.height !== H || L.cols !== cols || L.pixels !== pixels) {
        L = buildLayout(W, H, cols, sparse ? ROWS_SPARSE : ROWS, cover, pixels, this.base);
        if (waiting) this.waitLayout = L; else this.layout = L;
      }
      return L;
    }

    _draw() {
      var st = this.state, W = this.width, H = this.height;
      if (st === 'loading') return;
      var size = this._resultFrame || (this.image ? imageSize(this.image) : null);
      var cover = size ? coverRect(W, H, size.width, size.height) : { x: 0, y: 0, w: W, h: H };

      if (st === 'failing' || st === 'failed') {
        // 失败页就是失败过渡的最后一帧；classic 的最后一帧是空画面
        if (st === 'failing' || this.failStyle !== 'classic') this._drawFail(cover);
        return;
      }
      if (st === 'waiting' || st === 'receiving') {
        this._drawDots(this._layoutFor(cover, true), this.progress, 1);
        return;
      }
      if (!this.image) return;

      if (st === 'revealing') {
        this._drawReveal(cover, this.progress, null);
        return;
      }
      if (st === 'resetting') {
        // 旧画面从当前状态淡出（完成后重播时就是完整图片），地面上的点重新浮现
        this._drawImage(this.resetFrom * (1 - smoothstep(0, 0.75, this.resetT)), cover);
        if (this.resetDots > 0) this._drawDots(this._layoutFor(cover), this.resetDots, 1 - smoothstep(0, 0.6, this.resetT));
        // 刚开头就被打断时，点还在地面上，保持原样直接进入下一轮
        var floorFade = this.resetFrom === 0 && this.resetDots === 0 ? 1 : smoothstep(0.35, 1, this.resetT);
        this._drawDots(this._layoutFor(cover, this.resetNext === 'waiting'), 0, floorFade);
        return;
      }
      if (st === 'holding') {
        this._drawImage(1, cover);
        return;
      }
      this._drawImage(smoothstep(0.64, 1, this.progress), cover);
      this._drawDots(this._layoutFor(cover), this.progress, 1);
    }

    /** 画失败过渡（failT 0~1）或失败页（failT = 1）。 */
    _drawFail(cover) {
      var t = this.failT;
      // 凝固样式的漂浮时钟：速度从 1 匀减到 0，之后不再变化
      var fx = { style: this.failStyle, t: t, clock: this.failClock + (t - t * t / 2) * FAIL_DURATION };
      if (this.failReveal) {
        this._drawReveal(cover, this.failDots, fx);
        return;
      }
      this._drawImage(this.failFrom * (1 - smoothstep(0, 0.5, t)), cover);
      if (this.failOld && this.image) {
        this._drawDots(this._layoutFor(cover), this.failProgress, 1 - smoothstep(0, 0.35, t));
      }
      if (this.failDots !== null) {
        var pop = this.failPop ? lerp(this.failPopFrom, 1, smoothstep(0, 0.25, t)) : 1;
        this._drawDots(this._layoutFor(cover, this.failWaitLayout), this.failDots, pop, fx);
      }
    }

    /** 从到图时的姿态接入显影，途中失败时让同一组粒子按失败样式离场。 */
    _drawReveal(cover, progress, fx) {
      var k = (progress - this.revealStart) / (1 - this.revealStart);
      var blend = smoothstep(0, 0.35, k);
      var fall = fx ? fx.t : 0;
      if (blend < 1) this._drawDots(this._layoutFor(cover, true), this.revealStart, 1 - blend, fx);
      this._drawImage(smoothstep(0.64, 1, progress) * (1 - smoothstep(0, 0.5, fall)), cover);
      if (blend > 0) this._drawDots(this._layoutFor(cover), progress, blend, fx);
    }

    /** 画图片层：reveal 0 = 完全模糊且只露中心一点，1 = 完全清晰 */
    _drawImage(reveal, cover) {
      if (reveal <= 0.001 || !this.image) return;            // 还没开始显现时不用画
      var W = this.width, H = this.height;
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
          this._paintSource(layer, dx, dy, w, h);
          layer.filter = 'none';
        } else if (this.scratchCtx) {
          this._drawBlurred(dx, dy, w, h, blur);
        } else {
          this._paintSource(layer, dx, dy, w, h);
        }
      } else {
        this._paintSource(layer, dx, dy, w, h);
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

    _paintSource(ctx, x, y, w, h) {
      var frame = this._resultFrame;
      if (!this.pixels) this._paintedUnreadable = true;
      if (!frame) { ctx.drawImage(this.image, x, y, w, h); return; }
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(w / frame.width, h / frame.height);
      ctx.fillStyle = frame.pattern;
      ctx.fillRect(0, 0, frame.width, frame.height);
      ctx.restore();
    }

    /** 不支持 canvas filter 的浏览器：缩小再放大来近似模糊。取景和原生模糊保持一致 */
    _drawBlurred(dx, dy, w, h, blur) {
      var W = this.width, H = this.height;
      var k = 1 / (1 + blur * 1.5);
      var sw = Math.max(2, Math.round(W * k)), sh = Math.max(2, Math.round(H * k));
      var small = this.scratch, sctx = this.scratchCtx;
      if (small.width !== sw || small.height !== sh) { small.width = sw; small.height = sh; }
      sctx.imageSmoothingEnabled = true;
      sctx.imageSmoothingQuality = 'high';
      sctx.clearRect(0, 0, sw, sh);
      // 把主画布上的绘制矩形换算到小画布的坐标，整张源图一起画
      this._paintSource(sctx, dx * sw / W, dy * sh / H, w * sw / W, h * sh / H);
      this.layerCtx.drawImage(small, 0, 0, sw, sh, 0, 0, W, H);
    }

    /**
     * 画点阵。progress 0~1 是时间轴进度，fade 是整体透明度。
     * 每个点依次经历：地面 → 升空 → 落位染色 → 淡出。
     * fx 是失败过渡 { style, t, clock }，可省略。各样式如下：
     *   floor   落回地面并压暗
     *   freeze  原地减速停住并变暗
     *   glyph   一部分点聚成一个带箭头的断开圆环（重新生成的图形），其余淡出
     *   horizon 一部分点压成一条水平线，其余淡出
     *   grid    所有点排回整齐的网格
     *   frame   一部分点聚到四个角上，围出空的取景框
     *   classic 像沙子一样落出画面
     */
    _drawDots(L, progress, fade, fx) {
      if (fade <= 0.01) return;
      var style = fx ? fx.style : '', fall = fx ? fx.t : 0;
      var ctx = this.ctx, W = this.width, H = this.height, unit = this.unit;
      var base = this.base, clock = style === 'freeze' ? fx.clock : this.clock;
      var cx = W * 0.5, cy = H * 0.48;
      var ringX = W * 0.5, ringY = H * 0.43, ringR = Math.min(W, H) * 0.19;
      var ringStep = L.count > 2000 ? 6 : 3;                // 细网格和稀疏网格拼出的圆环点数相近
      if (style === 'glyph' && !L.retryGlyph) L.retryGlyph = buildRetryGlyph(Math.ceil(L.count / ringStep));
      var freezeDim = lerp(1, 0.34, smoothstep(0, 1, fall));
      var floorFade = 1 - smoothstep(0.02, 0.2, progress);   // 地面整体淡出

      for (var i = 0; i < L.count; i++) {
        var seed = L.seed[i], depth = L.depth[i], shape = L.shape[i], dim = L.dim[i];
        var delay = seed * 0.12;                             // 每个点错开一点时间
        var lift = smoothstep(0.04 + delay, 0.26 + delay * 0.5, progress);            // 地面 → 云
        var settle = smoothstep(0.24 + delay * 0.6, 0.56 + delay * 0.3, progress);    // 云 → 落位
        var vanish = smoothstep(0.76 + seed * 0.08, 0.9 + seed * 0.06, progress);     // 淡出
        var rise = lift * L.rise[i];                         // 目标越暗，越不离开地面
        var drift = 1 - settle;                              // 落位后停止漂浮

        var x = lerp(L.guessX[i] + Math.sin(clock * 0.7 + seed * TAU) * W * 0.035 * drift, L.realX[i], settle);
        var y = lerp(L.guessY[i] + Math.cos(clock * 0.55 + seed * 9.1) * H * 0.045 * drift, L.realY[i], settle);
        var px = lerp(L.floorX[i], x, rise);
        var py = lerp(L.floorY[i], y, rise);
        px += (px - cx) * vanish * 0.08;                     // 淡出时略微向中心收拢并上飘
        py += (py - cy) * vanish * 0.08 - vanish * 6 * unit;
        var twinkle = floorFade * (0.5 + 0.5 * Math.sin(clock * 2.4 - depth * 7));
        var floorAlpha = 0.1 + depth * 0.5 + twinkle * 0.25;  // 近排更亮，带闪烁
        var gate = dim < 1 ? 1 : (shape > 0.08 ? 1 : 1 - lift);   // 暗处的点升空时淡掉
        var alpha = lerp(floorAlpha, lerp(0.7, 0.95, settle), rise) * gate * dim * (1 - vanish) * fade;
        var tint = rise * settle;                            // 落位后才染上图片的颜色
        var radius = (0.45 + depth * 0.65 + rise * 0.75) * (1 - vanish * 0.7) * unit;

        if (style === 'floor') {                             // 落回地面：每个点错开一点时间，回到起点的位置和大小
          var back = smoothstep(seed * 0.3, 0.7 + seed * 0.3, fall);
          px = lerp(px, L.floorX[i], back);
          py = lerp(py, L.floorY[i], back);
          alpha = lerp(alpha, (0.16 + depth * 0.34) * fade, back);
          radius = lerp(radius, (0.45 + depth * 0.65) * unit, back);
          tint *= 1 - back;
        } else if (style === 'freeze') {                     // 凝固：位置由减速的时钟决定，这里只压暗
          alpha *= freezeDim;
        } else if (style === 'glyph') {
          if (i % ringStep === 0) {                          // 聚成圆环，右上方留一个缺口
            var join = smoothstep(seed * 0.25, 0.75 + seed * 0.25, fall);
            var offset = 2 * (i / ringStep);
            px = lerp(px, ringX + L.retryGlyph[offset] * ringR, join);
            py = lerp(py, ringY + L.retryGlyph[offset + 1] * ringR, join);
            alpha = lerp(alpha, (0.60 + seed * 0.34) * fade, join);
            radius = lerp(radius, (0.72 + seed * 0.50) * unit, join);
            tint *= 1 - join;
          } else {
            alpha *= 1 - smoothstep(0, 0.45, fall);
          }
        } else if (style === 'horizon') {
          if (i % ringStep === 0) {                          // 压成一条水平线，两端渐隐
            var flat = smoothstep(seed * 0.25, 0.75 + seed * 0.25, fall);
            var along = hash(i * 4.7 + 0.3);
            px = lerp(px, W * (0.12 + along * 0.76), flat);
            py = lerp(py, H * 0.45 + (hash(i * 8.3 + 1.1) - 0.5) * unit * 3, flat);
            alpha = lerp(alpha, (0.35 + seed * 0.5) * Math.sqrt(Math.sin(along * Math.PI)) * fade, flat);
            radius = lerp(radius, (0.5 + seed * 0.4) * unit, flat);
            tint *= 1 - flat;
          } else {
            alpha *= 1 - smoothstep(0, 0.45, fall);
          }
        } else if (style === 'grid') {                       // 排回整齐的网格，像一块没有内容的点阵屏，四周渐暗
          var align = smoothstep(seed * 0.3, 0.7 + seed * 0.3, fall);
          var gx = (i % L.cols + 0.5) / L.cols, gy = (Math.floor(i / L.cols) + 0.5) / L.rows;
          var edge = Math.min(1, Math.hypot(gx - 0.5, gy - 0.5) * 1.5);
          px = lerp(px, gx * W, align);
          py = lerp(py, gy * H, align);
          alpha = lerp(alpha, (0.52 - edge * 0.36) * fade, align);
          radius = lerp(radius, 0.7 * unit, align);
          tint *= 1 - align;
        } else if (style === 'frame') {
          if (i % ringStep === 0) {                          // 聚到四个角上，围出一个空的取景框
            var snap = smoothstep(seed * 0.25, 0.75 + seed * 0.25, fall);
            var corner = Math.floor(hash(i * 2.3 + 0.7) * 4) % 4;
            var arm = hash(i * 6.1 + 2.9) * Math.min(W, H) * 0.16;
            var sideways = hash(i * 9.1 + 3.3) < 0.5;
            var right = corner === 1 || corner === 2, low = corner >= 2;
            var fx0 = W * (right ? 0.86 : 0.14), fy0 = H * (low ? 0.84 : 0.16);
            var wobble = (hash(i * 3.7 + 5.1) - 0.5) * unit * 2.4;
            px = lerp(px, fx0 + (sideways ? (right ? -arm : arm) : wobble), snap);
            py = lerp(py, fy0 + (sideways ? wobble : (low ? -arm : arm)), snap);
            alpha = lerp(alpha, (0.5 + seed * 0.4) * fade, snap);
            radius = lerp(radius, (0.5 + seed * 0.45) * unit, snap);
            tint *= 1 - snap;
          } else {
            alpha *= 1 - smoothstep(0, 0.45, fall);
          }
        } else if (fall > 0) {                               // classic：像沙子一样加速下落，略微散开
          py += fall * fall * H * (0.22 + seed * 0.5);
          px += fall * (hash(i * 5.3 + 1.7) - 0.5) * W * 0.07;
          alpha *= 1 - smoothstep(seed * 0.3, 0.6 + seed * 0.4, fall);
        }
        if (py < -4 || py > H + 4) continue;
        if (alpha < 0.025) continue;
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
  }

  return AiImageLoader;
});
