/*!
 * AiModelSelector · 零依赖模型选择器。详见同目录的接入说明.md。
 * Adapted from Baby UI Model Selector, Copyright 2026 Baby UI contributors.
 * Apache-2.0, see licenses/Baby-UI-Apache-2.0.txt. Rewritten for the DOM
 * with native popovers, viewport collision handling and a native range input.
 */
(function (root, factory) {
  const Selector = factory();
  if (typeof module === 'object' && module.exports) module.exports = Selector;
  else root.AiModelSelector = Selector;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const light = `
    --ams-ink:oklch(16% .002 265); --ams-dim:oklch(50% .004 265);
    --ams-bg:white; --ams-paper:white; --ams-tint:oklch(95.3% .002 265);
    --ams-blue:oklch(54.6% .245 262.88); --ams-warning:oklch(78.19% .1585 72.33);
    --ams-warning-ink:oklch(47% .12 60);
    --ams-checked:4%; --ams-active:6%; --ams-both:8%;
    --ams-tab:white; --ams-pane:white;
    --ams-shadow:0 12px 28px -10px #00000029,0 1px 2px #0000000d;
    --ams-lift:0 1px 2px #0000000d;
  `;
  const dark = `
    --ams-ink:oklch(96% .001 265); --ams-dim:oklch(66% .004 265);
    --ams-bg:oklch(17% .002 265); --ams-paper:oklch(19.6% .002 265); --ams-tint:oklch(27% .004 265);
    --ams-blue:oklch(70% .19 259); --ams-warning:oklch(82.03% .1388 76.34);
    --ams-warning-ink:oklab(.858019 .0239051 .098189);
    --ams-checked:6%; --ams-active:8%; --ams-both:10%;
    --ams-tab:oklch(96% .001 265 / .1); --ams-pane:oklch(96% .001 265 / .04);
    --ams-shadow:inset 0 1px #ffffff0d,0 1px 2px #0006;
    --ams-lift:0 1px 2px #0000002e;
  `;
  const css = `
    :root,:host,.light{${light}}
    @media(prefers-color-scheme:dark){:root:not(.light),:host(:not(.light)){${dark}}}
    .dark{${dark}}
    .ams {
      display:inline-flex; max-width:100%; min-width:0; vertical-align:middle;
      --ams-ease:cubic-bezier(.16,1,.3,1);
      --ams-soft:color-mix(in oklab,var(--ams-ink) 6%,transparent);
    }
    .ams,.ams * {box-sizing:border-box; letter-spacing:normal}
    .ams .ams-popup,.ams button,.ams input {
      font:400 13px/20px var(--ams-font,"Inter Variable",Inter,ui-sans-serif,system-ui,sans-serif);
      text-transform:none; color:var(--ams-ink); text-align:left; background:none;
      border:0; padding:0; margin:0; outline:none; min-width:0; appearance:none;
    }
    .ams button {
      display:inline-flex; align-items:center; justify-content:center; flex-shrink:0;
      font-weight:500; cursor:pointer; transition:background-color .15s var(--ams-ease),color .15s var(--ams-ease),box-shadow .15s var(--ams-ease);
    }
    .ams button:focus-visible {box-shadow:0 0 0 2px var(--ams-blue)}
    .ams button:disabled,.ams-row[aria-disabled=true] {opacity:.5; pointer-events:none}
    .ams svg {display:block; flex:none; width:14px; height:14px; color:var(--ams-dim)}
    .ams .ams-trigger {max-width:100%; height:32px; gap:6px; padding:0 10px; border-radius:8px}
    .ams .ams-trigger:is(:hover,[aria-expanded=true]) {background:var(--ams-soft)}
    .ams-cut {display:block; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; min-width:0}
    .ams .ams-popup {
      position:fixed; inset:auto; z-index:1000; background:var(--ams-paper); border-radius:10px;
      box-shadow:var(--ams-shadow); padding:4px; overflow:visible; width:288px;
      max-width:calc(100vw - 12px); transform-origin:var(--origin,left top);
      transition:opacity .15s ease,scale .15s ease,translate .15s ease,display .1s allow-discrete,overlay .1s allow-discrete;
    }
    .ams-popup[hidden] {display:none!important}
    .ams .ams-popup[data-exiting] {opacity:0; scale:.98; translate:var(--shift); transition-duration:.1s; pointer-events:none}
    @starting-style {.ams .ams-popup:not([hidden]) {scale:.97; opacity:0; translate:var(--shift)}}
    .ams .ams-side {width:256px; z-index:1001}
    .ams-list,.ams-rail {
      display:flex; flex-direction:column; gap:1px; overflow-y:auto; overscroll-behavior:contain;
      scrollbar-width:none; scroll-padding:4px; outline:none; max-height:min(320px,var(--available,100dvh));
    }
    .ams-list::-webkit-scrollbar,.ams-rail::-webkit-scrollbar {display:none}
    .ams-row {
      display:flex; position:relative; flex:none; align-items:center; gap:10px; width:100%;
      padding:6px 8px; border-radius:6px; user-select:none; cursor:default;
    }
    .ams-row[aria-checked=true] {background:color-mix(in oklab,var(--ams-ink) var(--ams-checked),transparent)}
    .ams-row[aria-selected=true] {background:color-mix(in oklab,var(--ams-ink) var(--ams-active),transparent)}
    .ams-row[aria-checked=true][aria-selected=true],.ams-row:active {background:color-mix(in oklab,var(--ams-ink) var(--ams-both),transparent)}
    .ams-text {display:flex; flex:1; min-width:0; flex-direction:column}
    .ams-row[aria-checked=true] .ams-name {font-weight:500}
    .ams-small {font-size:12px; line-height:16px; color:var(--ams-dim)}
    .ams .ams-check,.ams .ams-icon {width:16px; height:16px}
    .ams img.ams-icon {display:block; flex:none; object-fit:contain}
    .ams-row:not([aria-checked=true]) .ams-check {visibility:hidden}
    .ams-dot {width:16px; height:16px; flex:none; border-radius:50%; border:1px solid color-mix(in oklab,var(--ams-ink) 20%,transparent)}
    .ams-row[aria-checked=true] .ams-dot {border:5px solid var(--ams-blue)}
    .ams-rule {flex:none; height:.5px; margin:4px -4px; background:color-mix(in oklab,var(--ams-ink) var(--ams-active),transparent)}
    .ams-empty {text-align:center; padding:24px 8px}
    .ams .ams-multi {width:320px}
    .ams-grid {display:grid; grid-template-columns:40px minmax(0,1fr); gap:4px}
    .ams-rail {contain:size; max-height:none; gap:2px; border-radius:6px; padding:4px; background:color-mix(in oklab,var(--ams-ink) var(--ams-checked),transparent)}
    .ams-rail:empty {visibility:hidden}
    .ams .ams-tab {width:32px; height:32px; border-radius:6px; color:var(--ams-dim)}
    .ams .ams-tab .ams-icon {width:18px; height:18px; color:inherit}
    .ams .ams-tab:hover {color:var(--ams-ink)}
    .ams .ams-tab[aria-selected=true] {background:var(--ams-tab); color:var(--ams-ink); box-shadow:var(--ams-lift)}
    .ams .ams-tab:focus-visible {box-shadow:0 0 0 2px var(--ams-blue)}
    .ams-pane {display:flex; flex-direction:column; min-width:0}
    .ams-framed .ams-rail {background:transparent}
    .ams-framed .ams-pane {background:var(--ams-pane); border-radius:6px; padding:4px; box-shadow:var(--ams-lift)}
    .ams-pane .ams-list {height:164px}
    .ams-head {display:flex; align-items:center; height:32px; gap:8px; padding:0 8px; font-weight:500}
    .ams-head>.ams-cut {flex:1 1 0}
    label.ams-search {display:flex; align-items:center; margin-left:auto; gap:6px; min-width:0; cursor:text}
    .ams .ams-search input {font:inherit; width:144px; text-align:left}
    .ams .ams-search input::placeholder {color:var(--ams-dim); opacity:1}
    .ams-note {padding:6px 8px 4px; line-height:19.5px}
    .ams-levels {gap:0}
    .ams-levels .ams-text {flex-direction:row; align-items:center; gap:6px}
    .ams-badge {
      display:inline-flex; align-items:center; gap:4px; height:20px; border-radius:4px; padding:0 6px;
      border:1px solid transparent; color:var(--ams-ink); background:var(--ams-tint); font-weight:500; white-space:nowrap;
    }
    .ams-badge[data-warning] {color:var(--ams-warning-ink); background:color-mix(in oklab,var(--ams-warning) 15%,transparent)}
    .ams .ams-badge svg,.ams .ams-pill svg {color:inherit; width:12px; height:12px}
    .ams .ams-pill {gap:4px; height:24px; padding:0 8px; background:var(--ams-soft); border-radius:999px; font-size:12px; line-height:16px; max-width:50%}
    .ams .ams-pill:is(:hover,[aria-expanded=true]) {background:color-mix(in oklab,var(--ams-ink) 10%,transparent)}
    .ams .ams-slider {padding:12px}
    .ams-summary,.ams-ends {display:flex; gap:6px; margin-bottom:6px}
    .ams-current {font-weight:500; color:var(--ams-ink)}
    .ams-ends {justify-content:space-between}
    .ams-track {
      position:relative; height:32px; background:var(--ams-tint); border-radius:8px;
      --glide:.4s linear(0,.049,.158,.285,.412,.526,.624,.706,.772,.825,.867,.899,.924,.943,.957,.968,.976,.983,.987,.991,.993,.995,.996,.997,1);
    }
    .ams-track:has(:focus-visible) {box-shadow:0 0 0 2px var(--ams-blue)}
    .ams-fill,.ams-thumb,.ams-ticks,.ams .ams-track input {position:absolute; inset:0; height:100%}
    .ams-fill {width:calc(12px + (100% - 24px) * var(--ratio)); border-radius:8px 0 0 8px; background:color-mix(in oklab,var(--ams-ink) 15%,transparent); transition:width var(--glide)}
    .ams-thumb {left:calc((100% - 24px) * var(--ratio)); width:24px; border-radius:8px; background:var(--ams-bg); box-shadow:0 1px 3px #0001,0 1px 2px -1px #0001; transition:left var(--glide)}
    .ams-ticks {inset-inline:12px; display:flex; align-items:center; justify-content:space-between}
    .ams-ticks span {width:2px; height:14px; border-radius:1px; background:color-mix(in oklab,var(--ams-ink) 25%,transparent)}
    .ams .ams-track input {opacity:0; width:100%; cursor:pointer; touch-action:pan-y}
    .ams-track input::-webkit-slider-thumb {-webkit-appearance:none; width:24px; height:32px}
    .ams-track input::-moz-range-thumb {width:24px; height:32px; border:none}
    .ams-track:active * {transition:none}
    /* Bottom sheets share the same rows, search and keyboard handlers as popovers. */
    :root:has(dialog.ams-sheet:modal) {overflow:hidden}
    .ams .ams-popup.ams-sheet {
      width:100%; max-width:none; max-height:calc(var(--screen,100dvh) - 12px);
      border-radius:20px 20px 0 0; padding:6px 12px max(12px,env(safe-area-inset-bottom));
      overflow-y:auto; overscroll-behavior:contain; color:var(--ams-ink);
      transition:translate .24s var(--ams-ease),display .16s allow-discrete,overlay .16s allow-discrete;
    }
    .ams .ams-sheet[open] {display:flex; flex-direction:column}
    .ams .ams-sheet::backdrop {
      background:rgb(0 0 0 / .42); touch-action:none;
      transition:opacity .16s ease,display .16s allow-discrete,overlay .16s allow-discrete;
    }
    .ams .ams-sheet.ams-side::backdrop {background:rgb(0 0 0 / .28)}
    .ams .ams-sheet[data-exiting] {opacity:1; translate:0 100%; scale:1}
    .ams .ams-sheet[data-exiting]::backdrop {opacity:0}
    @starting-style {
      .ams .ams-popup.ams-sheet[open] {scale:1; translate:0 100%; opacity:1}
      .ams .ams-sheet[open]::backdrop {opacity:0}
    }
    .ams-sheet-header {display:flex; flex:none; align-items:center; min-height:48px; padding-left:6px; font-size:16px; font-weight:600}
    .ams-sheet-provider {margin-left:10px; font-size:14px; font-weight:400; color:var(--ams-dim)}
    .ams .ams-close {width:44px; height:44px; border-radius:50%; margin-left:auto}
    .ams .ams-close svg {width:20px; height:20px; color:var(--ams-ink)}
    .ams .ams-close:active {background:var(--ams-soft)}
    .ams-sheet .ams-grid,.ams-sheet .ams-pane {display:flex; flex-direction:column; gap:8px; min-height:0}
    .ams-sheet .ams-rail {
      flex-direction:row; flex:none; contain:none; gap:2px; padding:2px; border-radius:12px;
      overflow:auto hidden; overscroll-behavior:contain; background:transparent;
    }
    .ams-sheet .ams-tab {width:44px; min-width:34px; flex-shrink:1; height:44px; border-radius:11px}
    .ams-sheet .ams-tab[aria-selected=true] {background:var(--ams-tint); box-shadow:inset 0 0 0 1px var(--ams-soft)}
    .ams-sheet .ams-tab .ams-icon {width:22px; height:22px}
    .ams-sheet .ams-head {flex:none; height:44px; padding:0; gap:0}
    .ams-sheet .ams-head>span {display:none}
    .ams-sheet label.ams-search {width:100%; height:100%; flex-direction:row-reverse; background:var(--ams-soft); border-radius:12px; gap:8px; padding:0 12px}
    .ams .ams-sheet .ams-search input {width:100%; height:100%; text-align:left; font-size:16px; font-weight:400}
    .ams-sheet .ams-search svg {width:18px; height:18px}
    .ams-sheet .ams-search:focus-within {box-shadow:inset 0 0 0 1.5px var(--ams-blue)}
    .ams-sheet .ams-list {max-height:min(62dvh,480px); min-height:0}
    .ams-sheet .ams-pane .ams-list {height:min(42dvh,252px)}
    .ams-sheet .ams-row {min-height:48px; border-radius:11px; font-size:15px; gap:8px}
    .ams-sheet .ams-name {
      display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2;
      white-space:normal; overflow-wrap:anywhere;
    }
    .ams-sheet .ams-pill {height:34px; font-size:13px; padding:0 10px}
    .ams-sheet .ams-empty {margin:auto; font-size:14px; line-height:20px}
    .ams-sheet .ams-note {padding:0 8px 10px; font-size:13px}
    .ams-sheet .ams-track {height:44px; flex:none; border-radius:12px}
    .ams-sheet .ams-summary {display:none}
    .ams-sheet .ams-current {font-size:14px; margin-left:10px; color:var(--ams-dim)}
    .ams-sheet .ams-ends {margin:6px 2px 10px; font-size:13px}
    @media(prefers-reduced-motion:reduce) {
      .ams *,.ams .ams-popup,.ams .ams-sheet::backdrop {transition:none!important}
    }
  `;

  const icons = {
    close: 'M6 6l12 12M6 18 18 6',
    down: 'm6 9 6 6 6-6',
    right: 'm9 6 6 6-6 6',
    check: 'M5 12.5 10 17l9-10',
    search: 'm20 20-3.5-3.5M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z',
    warning: 'M12 9v4m0 3.5h.01M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z'
  };
  const labels = {
    models: 'Models', providers: 'Providers', search: 'Quick search', empty: 'No models match.',
    emptyProvider: 'This provider has no models.', emptyCatalog: 'No models available.', close: 'Close',
    effort: 'Effort', more: 'More models', low: 'Faster', high: 'Smarter', placeholder: 'Select model'
  };
  // Legacy models without a provider must never appear under another brand.
  const moreGroup = Symbol('moreModels');
  let nextId = 0;
  function attrs(el, values) {
    for (const [key, value] of Object.entries(values)) el.setAttribute(key, value);
    return el;
  }

  // Start abbreviations like "clsn" at a word boundary, never at the "de" in Claude.
  function matchesShorthand(text, query) {
    let at = 0;
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== query[at]) continue;
      if (!at && i && /[\p{L}\p{N}]/u.test(text[i - 1])) continue;
      if (++at === query.length) return true;
    }
    return false;
  }

  function matchesModel(model, provider, terms, allowShorthand) {
    const fields = [model.id, model.name, ...(model.keywords || [])].map(value => String(value).toLowerCase());
    const source = provider && [provider.id, provider.name].map(value => value.toLowerCase());
    return terms.every(term => fields.some(field => field.includes(term)) ||
      source?.some(field => field.includes(term)) ||
      (allowShorthand && fields.some(field => matchesShorthand(field, term))));
  }

  function configure(opts) {
    const { models = [], moreModels = [], levels = [], providers = [] } = opts;
    const all = [...models, ...moreModels];
    const validate = (items, key) => {
      if (!Array.isArray(items)) throw new TypeError('AiModelSelector requires an array for ' + key);
      const ids = items.map(item => item[key]);
      if (ids.some(id => typeof id !== 'string' || !id) || new Set(ids).size !== ids.length) {
        throw new TypeError('AiModelSelector requires unique, non-empty strings for ' + key);
      }
    };
    validate(all, 'id');
    validate(providers, 'id');
    validate(levels, 'value');
    for (const model of all) {
      if (model.levels !== undefined) validate(model.levels, 'value');
    }
    const byProvider = new Map(providers.map(p => [p.id, p]));
    if (providers.length && models.some(m => !byProvider.has(m.provider))) {
      throw new TypeError('Unknown model provider');
    }
    const selected = all.find(m => m.id === opts.value);
    const provider = byProvider.get(opts.provider)?.id ?? byProvider.get(selected?.provider)?.id ?? providers[0]?.id;
    return {
      models, moreModels, catalogue: all, providers, byProvider, selected, provider,
      slider: (opts.effortVariant ?? (providers.length ? 'slider' : 'list')) === 'slider',
      labels: { ...labels, ...opts.labels }
    };
  }

  class AiModelSelector {
    constructor(mount, options = {}) {
      this.doc = mount.ownerDocument;
      this.win = this.doc.defaultView;
      this.narrow = this.win.matchMedia('(max-width: 600px)');
      const root = mount.getRootNode();
      do { this.id = 'ams-' + (++nextId); } while (root.querySelector('#' + this.id + '-trigger'));
      this.options = {};
      this.efforts = new Map();
      this.el = this.node('span', 'ams');
      this.trigger = attrs(this.node('button', 'ams-trigger'), {
        type: 'button', id: this.id + '-trigger', 'aria-haspopup': 'dialog', 'aria-expanded': false
      });
      this.title = this.node('span', 'ams-cut');
      this.trigger.append(this.title, this.icon('down'));
      this.trigger.onclick = () => this.panel ? this.close() : this.open();
      this.trigger.onkeydown = e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          this.open();
        }
      };
      this.el.append(this.trigger);
      this.update(options);
      const host = root.host ? root : this.doc;
      if (!host.getElementById('ams-style')) {
        const style = this.node('style', '', css);
        style.id = 'ams-style';
        (host.head || host).append(style);
      }
      mount.append(this.el);
    }

    node(tag, cls, text) {
      const el = this.doc.createElement(tag);
      if (cls) el.className = cls;
      if (text != null) el.textContent = text;
      return el;
    }

    icon(name, mark) {
      const create = tag => this.doc.createElementNS('http://www.w3.org/2000/svg', tag);
      const svg = attrs(create('svg'), { viewBox: '0 0 24 24', 'aria-hidden': true });
      if (mark) attrs(svg, { fill: 'currentColor', class: 'ams-icon' });
      else attrs(svg, {
        fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round',
        'stroke-linejoin': 'round', class: 'ams-' + name
      });
      svg.append(attrs(create('path'), { d: mark || icons[name] }));
      return svg;
    }

    get value() { return this.selected?.id; }
    get isOpen() { return !!this.panel; }

    // Models without an override keep sharing the original selector-wide setting.
    syncEffort(requested) {
      const model = this.selected;
      this.levels = model?.levels ?? this.options.levels ?? [];
      this.effortKey = model?.levels ? model.id : null;
      this.closeAfterEffort = this.levels.length > 0 && this.options.closeOnSelect == null;
      const candidates = [requested, this.efforts.get(this.effortKey), model?.defaultEffort, this.options.effort];
      this.effort = candidates.find(value => this.levels.some(level => level.value === value))
        ?? this.levels[0]?.value;
    }

    rememberEffort(value) {
      this.effort = value;
      this.efforts.set(this.effortKey, value);
    }

    // Prefer the model's image or path, then the provider's own artwork.
    appendMark(parent, item, provider) {
      const fallback = () => {
        if (item.mark) parent.append(this.icon(null, item.mark));
        else if (provider) this.appendMark(parent, provider);
        else if (parent.classList.contains('ams-tab')) parent.textContent = item.name.slice(0, 1);
        else parent.remove();
      };
      if (!item.iconUrl) return fallback();
      const img = attrs(this.node('img', 'ams-icon'), {
        alt: '', draggable: false, referrerpolicy: 'no-referrer', 'aria-hidden': true
      });
      img.onerror = () => {
        img.remove();
        fallback();
      };
      img.src = item.iconUrl;
      parent.append(img);
    }

    update(patch) {
      if (this.destroyed) return;
      const opts = { ...this.options, value: this.value, provider: this.provider, ...patch };
      if ('value' in patch && !('provider' in patch)) delete opts.provider;
      const config = configure(opts);
      this.resumeSearch = null;
      const reopen = this.isOpen;
      if (reopen) this.close(false, false);
      Object.assign(this, config);
      this.options = opts;
      if ('models' in patch || 'moreModels' in patch || 'levels' in patch) {
        const scopes = new Map([[null, opts.levels]]);
        for (const model of [...this.models, ...this.moreModels]) {
          if (model.levels) scopes.set(model.id, model.levels);
        }
        for (const [key, value] of this.efforts) {
          if (!scopes.get(key)?.some(level => level.value === value)) this.efforts.delete(key);
        }
      }
      this.syncEffort(patch.effort);
      if ('effort' in patch && this.effort != null) this.rememberEffort(this.effort);
      this.el.className = 'ams ' + (opts.className || '');
      this.trigger.disabled = !!opts.disabled;
      this.title.textContent = this.selected?.name ?? this.labels.placeholder;
      if (reopen && !opts.disabled) this.open(false);
      else if (reopen) opts.onOpenChange?.(false);
    }

    popup(kind, label, anchor) {
      const panel = attrs(this.node(this.sheet ? 'dialog' : 'div', 'ams-popup ' + kind), {
        role: 'dialog', 'aria-label': label,
        id: this.id + (anchor === this.trigger ? '-main' : '-sub')
      });
      attrs(anchor, { 'aria-expanded': true, 'aria-controls': panel.id });
      this.el.append(panel);
      if (this.sheet) {
        panel.classList.add('ams-sheet');
        const header = this.node('div', 'ams-sheet-header');
        header.append(this.node('span', 'ams-cut', label));
        if (anchor === this.trigger && this.providers.length) {
          header.append(this.node('span', 'ams-sheet-provider ams-cut'));
        }
        const close = attrs(this.node('button', 'ams-close'), { type: 'button', 'aria-label': this.labels.close });
        close.append(this.icon('close'));
        header.append(close);
        panel.append(header);
        const dismiss = () => anchor === this.trigger ? this.close() : this.closeSub();
        close.onclick = dismiss;
        panel.oncancel = event => { event.preventDefault(); dismiss(); };
        panel.onclick = event => {
          if (event.target !== panel) return;
          const r = panel.getBoundingClientRect();
          if (event.clientY < r.top || event.clientY > r.bottom ||
              event.clientX < r.left || event.clientX > r.right) dismiss();
        };
        panel.showModal();
      } else {
        panel.setAttribute('popover', 'manual');
        panel.showPopover?.();
      }
      return panel;
    }

    dismiss(panel, anchor) {
      if (!panel) return;
      anchor.removeAttribute('aria-controls');
      anchor.setAttribute('aria-expanded', 'false');
      panel.removeAttribute('id');
      panel.inert = true;
      panel.dataset.exiting = '';
      if (panel.open) panel.close();
      // Detach the old IDs immediately so rapid reopening never duplicates a listbox.
      panel.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
      if (this.win.matchMedia('(prefers-reduced-motion:reduce)').matches) panel.remove();
      else this.win.setTimeout(() => panel.remove(), this.sheet ? 170 : 105);
    }

    open(notify = true) {
      if (this.destroyed || this.panel || this.trigger.disabled) return;
      const multi = this.providers.length > 0;
      this.session = new this.win.AbortController();
      const signal = this.session.signal;
      const layout = this.options.presentation ?? 'auto';
      this.sheet = layout === 'sheet' || (layout === 'auto' && this.narrow.matches);
      if (layout === 'auto') {
        this.narrow.addEventListener('change', () => {
          this.rememberSearch();
          this.close(false, false);
          this.open(false);
        }, { signal });
      }
      this.panel = this.popup(multi ? 'ams-multi' : '', this.labels.models, this.trigger);
      this.panel.classList.toggle('ams-framed', this.options.variant === 'framed');
      const pane = multi ? this.buildProviders() : this.panel;
      this.main = this.list(pane, this.labels.models, this.search);
      this.render(true);
      const outside = e => {
        if (!e.composedPath().includes(this.el)) this.close(false);
        else if (this.sub && !e.composedPath().includes(this.sub) &&
          !e.composedPath().includes(this.anchor) && e.type === 'pointerdown') this.closeSub(false);
      };
      this.doc.addEventListener('pointerdown', outside, { capture: true, signal });
      this.doc.addEventListener('focusin', outside, { capture: true, signal });
      this.el.addEventListener('keydown', e => this.onKey(e), { signal });
      const position = () => this.position();
      this.win.addEventListener('resize', position, { signal });
      this.win.addEventListener('scroll', position, { capture: true, signal });
      this.win.visualViewport?.addEventListener('resize', position, { signal });
      this.win.visualViewport?.addEventListener('scroll', position, { signal });
      if (this.win.ResizeObserver) {
        this.observer = new this.win.ResizeObserver(position);
        this.observer.observe(this.trigger);
        this.observer.observe(this.panel);
      }
      this.position();
      this.main.focus.focus({ preventScroll: true });
      if (notify) this.options.onOpenChange?.(true);
    }

    closeSub(restore = true) {
      clearTimeout(this.hoverTimer);
      if (!this.sub) return;
      const { sub, anchor } = this;
      if (this.closeAfterEffort && anchor === this.pill) {
        this.setPillLabel(this.levels.find(level => level.value === this.effort).label);
      }
      this.sub = this.anchor = this.secondary = null;
      this.dismiss(sub, anchor);
      if (restore) (anchor === this.pill ? anchor : this.main.focus).focus({ preventScroll: true });
    }

    close(restore = true, notify = true) {
      if (!this.panel) return;
      this.session.abort();
      this.observer?.disconnect();
      this.closeSub(false);
      this.dismiss(this.panel, this.trigger);
      this.panel = this.main = this.search = this.rail = this.pill = this.effortRow = null;
      this.providerTabs = this.searchProvider = null;
      if (restore) this.trigger.focus({ preventScroll: true });
      if (notify) this.options.onOpenChange?.(false);
    }

    destroy() {
      this.destroyed = true;
      this.close(false, false);
      this.el.remove();
    }

    // The main menu prefers the space below its anchor. If neither side fits,
    // keep the list scrollable and move the submenu inside the visual viewport.
    position() {
      if (!this.panel) return;
      const vp = this.win.visualViewport;
      const left = vp?.offsetLeft || 0, top = vp?.offsetTop || 0;
      const right = left + (vp?.width || this.win.innerWidth);
      const bottom = top + (vp?.height || this.win.innerHeight);
      if (this.sheet) {
        for (const panel of [this.panel, this.sub]) {
          if (!panel) continue;
          const style = panel.style;
          style.setProperty('--screen', (bottom - top) + 'px');
          style.width = (right - left) + 'px';
          style.left = left + 'px';
          style.bottom = (this.win.innerHeight - bottom) + 'px';
        }
        return;
      }
      const fit = (x, a, b) => Math.max(a, Math.min(x, b));
      const place = (panel, x, y, origin, shift) => {
        const { style } = panel;
        style.left = fit(x, left + 4, right - panel.offsetWidth - 10) + 'px';
        style.top = fit(y, top + 2, bottom - panel.offsetHeight - 2) + 'px';
        style.setProperty('--origin', origin);
        style.setProperty('--shift', shift);
      };
      const r = this.trigger.getBoundingClientRect();
      const below = bottom - r.bottom - 8, above = r.top - top - 8;
      const extra = this.rail ? (this.options.variant === 'framed' ? 48 : 40) : 8;
      const wanted = (this.rail ? 164 : Math.min(320, this.main.el.scrollHeight)) + extra;
      const up = below < wanted && above > below;
      const space = up ? above : below;
      // With a virtual keyboard the trigger may be outside the visible region.
      const available = space < extra + 64 ? bottom - top - 4 : space;
      this.panel.style.setProperty('--available', Math.max(32, available - extra) + 'px');
      place(this.panel, r.left, up ? r.top - 6 - this.panel.offsetHeight : r.bottom + 6,
        up ? 'left bottom' : 'left top', up ? '0 4px' : '0 -4px');
      if (!this.sub) return;
      const a = this.anchor.getBoundingClientRect(), sub = this.sub;
      sub.style.setProperty('--available', Math.max(32, bottom - top - 12 - (sub.querySelector('.ams-note')?.offsetHeight || 0)) + 'px');
      if (this.anchor === this.pill) {
        const flip = a.bottom + 6 + sub.offsetHeight > bottom && a.top - top > sub.offsetHeight + 6;
        place(sub, a.right - sub.offsetWidth, flip ? a.top - sub.offsetHeight - 6 : a.bottom + 6,
          flip ? 'right bottom' : 'right top', flip ? '0 4px' : '0 -4px');
      } else {
        const flip = a.right + 8 + sub.offsetWidth > right && a.left - left >= sub.offsetWidth + 8;
        const x = flip ? a.left - 8 - sub.offsetWidth : a.right + 8;
        const y = x + sub.offsetWidth > right && a.top - top >= sub.offsetHeight + 4
          ? a.top - sub.offsetHeight - 4 : a.top - 4;
        place(sub, x, y, flip ? 'right top' : 'left top', flip ? '4px 0' : '-4px 0');
      }
    }

    buildProviders() {
      const grid = this.node('div', 'ams-grid');
      const rail = this.rail = attrs(this.node('div', 'ams-rail'), {
        role: 'tablist', 'aria-orientation': this.sheet ? 'horizontal' : 'vertical', 'aria-label': this.labels.providers
      });
      const pane = this.node('div', 'ams-pane');
      const head = this.node('div', 'ams-head ams-small');
      const label = this.node('label', 'ams-search');
      const input = this.search = attrs(this.node('input'), {
        type: 'text', role: 'combobox', 'aria-expanded': true, 'aria-autocomplete': 'list',
        'aria-label': this.labels.search, placeholder: this.labels.search,
        spellcheck: false, autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off'
      });
      // Resume the query and its provider together, including on layout changes.
      input.value = this.resumeSearch?.query ?? '';
      this.searchProvider = this.resumeSearch?.provider;
      this.resumeSearch = null;
      input.oninput = () => {
        this.resumeSearch = null;
        this.render();
      };
      label.append(input, this.icon('search'));
      head.append(this.node('span', 'ams-cut', this.labels.models), label);
      pane.append(head);
      grid.append(rail, pane);
      this.panel.append(grid);
      this.providerTabs = new Map();
      const sources = [...this.providers];
      if (this.moreModels.some(model => !this.byProvider.has(model.provider))) {
        sources.push({ id: moreGroup, name: this.labels.more });
      }
      for (const p of sources) {
        const tab = attrs(this.node('button', 'ams-tab'), {
          type: 'button', role: 'tab', title: p.name, 'aria-label': p.name,
          'aria-controls': this.id + '-models'
        });
        if (p.id === moreGroup) tab.textContent = '…';
        else this.appendMark(tab, p);
        tab.onclick = () => {
          if (input.value.trim()) {
            if (this.searchProvider === p.id) return;
            this.searchProvider = p.id;
            this.render();
            return;
          }
          const changed = this.provider !== p.id;
          this.provider = p.id;
          input.value = '';
          this.resumeSearch = null;
          this.render();
          if (changed) this.options.onProviderChange?.(p.id);
        };
        this.providerTabs.set(p.id, tab);
      }
      return pane;
    }

    searchGroups(query) {
      const groups = new Map();
      const terms = query.split(/\s+/);
      // A literal hit anywhere in the catalogue takes priority over abbreviations.
      for (const allowShorthand of [false, true]) {
        for (const model of this.catalogue) {
          const provider = this.byProvider.get(model.provider);
          if (!matchesModel(model, provider, terms, allowShorthand)) continue;
          const id = provider?.id ?? moreGroup;
          if (!groups.has(id)) groups.set(id, []);
          groups.get(id).push(model);
        }
        if (groups.size) break;
      }
      return groups;
    }

    renderProviders(groups, initial) {
      let selected = this.provider;
      if (groups) {
        const preferred = this.searchProvider ?? this.provider;
        selected = groups.has(preferred) ? preferred : [...this.providerTabs.keys()].find(id => groups.has(id));
        if (selected !== undefined) this.searchProvider = selected;
      } else {
        this.searchProvider = null;
      }
      const tabs = [];
      for (const [id, tab] of this.providerTabs) {
        if (groups && !groups.has(id)) continue;
        if (id === moreGroup && (!groups || groups.size === 1)) continue;
        tab.setAttribute('aria-selected', id === selected);
        tab.tabIndex = id === selected ? 0 : -1;
        tabs.push(tab);
      }
      // Keep focused buttons attached while navigating between matching providers.
      const current = this.rail.children;
      const changed = current.length !== tabs.length || tabs.some((tab, i) => current[i] !== tab);
      if (changed) this.rail.replaceChildren(...tabs);
      const entry = this.providerTabs.get(selected);
      if (entry?.parentElement && (initial || changed)) this.reveal(this.rail, entry);
      const source = entry?.title ?? '';
      const heading = this.panel.querySelector(this.sheet ? '.ams-sheet-provider' : '.ams-head>.ams-cut');
      heading.textContent = this.sheet || (groups && source) ? source : this.labels.models;
      heading.title = heading.textContent;
      this.main.el.setAttribute('aria-label', groups && source ? this.labels.models + ' · ' + source : this.labels.models);
      return selected;
    }

    list(parent, name, input) {
      const el = attrs(this.node('div', 'ams-list'), {
        role: 'listbox', 'aria-label': name, id: this.id + (parent === this.sub ? '-items' : '-models')
      });
      if (input) input.setAttribute('aria-controls', el.id);
      el.tabIndex = -1;
      parent.append(el);
      const focus = input && this.options.autoFocusSearch === true ? input : el;
      return { el, input, focus, rows: [], active: -1, prefix: '', time: 0 };
    }

    highlight(list, index, scroll = true) {
      const row = list.rows[index];
      if (!row) return;
      list.rows[list.active]?.setAttribute('aria-selected', 'false');
      list.active = index;
      row.setAttribute('aria-selected', 'true');
      list.focus.setAttribute('aria-activedescendant', row.id);
      if (list.input !== list.focus) list.input?.setAttribute('aria-activedescendant', row.id);
      if (scroll) this.reveal(list.el, row);
    }

    reveal(container, row) {
      const a = container.getBoundingClientRect(), b = row.getBoundingClientRect();
      if (this.sheet && container === this.rail) {
        if (b.left < a.left) container.scrollLeft -= a.left - b.left + 2;
        if (b.right > a.right) container.scrollLeft += b.right - a.right + 2;
        return;
      }
      if (b.top < a.top) container.scrollTop -= a.top - b.top + 4;
      if (b.bottom > a.bottom) container.scrollTop += b.bottom - a.bottom + 4;
    }

    row(list, name, action, disabled = false) {
      const row = attrs(this.node('div', 'ams-row'), {
        role: 'option', 'aria-selected': false, id: list.el.id + '-' + list.el.childElementCount
      });
      const text = this.node('span', 'ams-text');
      text.append(this.node('span', 'ams-name ams-cut', name));
      row.append(text);
      list.el.append(row);
      if (disabled) row.setAttribute('aria-disabled', 'true');
      else {
        const index = list.rows.push(row) - 1;
        row.onpointermove = e => {
          if (e.pointerType !== 'mouse' || list.active === index) return;
          // The pointer can cross other rows on its way to the effort panel.
          if (list === this.main && this.sub?.dataset.kind === 'effort') return;
          if (list === this.main && this.sub && row !== this.anchor) this.closeSub();
          this.highlight(list, index, false);
        };
        row.onmousedown = e => { if (!e.target.closest('button')) e.preventDefault(); };
        row.onclick = () => {
          this.highlight(list, index, false);
          action(row);
        };
      }
      return { row, text };
    }

    rememberSearch() {
      this.resumeSearch = this.search?.value.trim()
        ? { query: this.search.value, provider: this.searchProvider }
        : null;
    }

    finishSelection() {
      this.rememberSearch();
      this.close();
    }

    confirmEffort(value) {
      this.rememberEffort(value);
      if (this.closeAfterEffort) this.finishSelection();
      else this.closeSub();
      this.options.onEffortChange?.(value);
    }

    selectModel(model) {
      this.closeSub(false);
      this.selected = model;
      this.syncEffort();
      this.title.textContent = model.name;
      if (!this.closeAfterEffort && this.options.closeOnSelect !== false) {
        this.finishSelection();
      } else {
        // The model is already selected even if the user dismisses without changing effort.
        if (this.closeAfterEffort) this.rememberSearch();
        this.render(true);
        this.position();
        this.main.focus.focus({ preventScroll: true });
      }
      this.options.onValueChange?.(model.id, model, this.effort);
    }

    modelRow(list, model) {
      const chosen = this.value === model.id;
      const { row, text } = this.row(list, model.name, () => this.selectModel(model), model.disabled);
      row.setAttribute('aria-checked', chosen);
      const provider = this.byProvider.get(model.provider);
      if (model.iconUrl || model.mark || provider?.iconUrl || provider?.mark) {
        const slot = this.node('span', 'ams-mark');
        row.prepend(slot);
        this.appendMark(slot, model, provider);
      }
      if (model.description) text.append(this.node('span', 'ams-small ams-cut', model.description));
      if (chosen && this.slider && this.levels.length && list === this.main) {
        const level = this.levels.find(l => l.value === this.effort);
        const pill = this.pill = attrs(this.node('button', 'ams-pill'), {
          type: 'button', 'aria-expanded': false, 'aria-haspopup': 'dialog',
          'aria-label': this.labels.effort + ': ' + level.label
        });
        pill.disabled = !!model.disabled;
        pill.append(this.node('span', 'ams-cut', level.label), this.icon('down'));
        pill.onclick = e => {
          e.stopPropagation();
          if (this.anchor === pill) this.closeSub();
          else this.openSlider(pill);
        };
        row.append(pill);
      }
      row.append(this.rail && list === this.main
        ? attrs(this.node('span', 'ams-dot'), { 'aria-hidden': true }) : this.icon('check'));
    }

    subRow(kind) {
      const list = this.main;
      list.el.append(attrs(this.node('div', 'ams-rule'), { role: 'presentation' }));
      const { row } = this.row(list, this.labels[kind], anchor => {
        clearTimeout(this.hoverTimer);
        if (this.anchor === anchor) this.closeSub();
        else this.openList(anchor, kind);
      });
      attrs(row, { 'aria-haspopup': 'dialog', 'aria-expanded': false });
      if (kind === 'effort') {
        const level = this.levels.find(l => l.value === this.effort);
        row.append(this.node('span', 'ams-small ams-cut', level.label));
      }
      row.append(this.icon('right'));
      if (kind === 'effort' || this.sheet) return row;
      row.onpointerenter = e => {
        if (e.pointerType !== 'mouse' || this.sub?.dataset.kind === 'effort') return;
        clearTimeout(this.hoverTimer);
        this.hoverTimer = setTimeout(() => {
          if (this.anchor !== row && row.isConnected) this.openList(row, kind);
        }, 120);
      };
      row.onpointerleave = () => clearTimeout(this.hoverTimer);
      return row;
    }

    render(initial = false) {
      this.closeSub(false);
      this.pill = this.effortRow = null;
      const list = this.main;
      list.el.replaceChildren();
      list.el.scrollTop = 0;
      list.rows = [];
      list.active = -1;
      list.focus.removeAttribute('aria-activedescendant');
      list.input?.removeAttribute('aria-activedescendant');
      const query = this.search?.value.trim().toLowerCase();
      let results = this.models;
      if (this.rail) {
        const groups = query ? this.searchGroups(query) : null;
        const scope = this.renderProviders(groups, initial);
        results = groups ? groups.get(scope) ?? [] : this.models.filter(model => model.provider === scope);
      }
      for (const model of results) this.modelRow(list, model);
      const checked = list.rows.findIndex(row => row.getAttribute('aria-checked') === 'true');
      if (!list.el.childElementCount) {
        const message = query ? this.labels.empty : this.rail ? this.labels.emptyProvider : this.labels.emptyCatalog;
        list.el.append(attrs(this.node('div', 'ams-empty ams-small', message), { role: 'status' }));
      }
      // An entry from More models has no inline button in the main list.
      const legacy = !query && this.moreModels.includes(this.selected);
      const showListEffort = !this.slider && (checked >= 0 || (!this.rail && !this.selected && this.models.length));
      if (this.levels.length && (legacy || showListEffort)) {
        this.effortRow = this.subRow('effort');
      }
      if (!query && this.moreModels.length) this.subRow('more');
      this.highlight(list, initial && checked >= 0 ? checked : 0);
    }

    openList(anchor, kind) {
      this.closeSub(false);
      this.anchor = anchor;
      const name = this.labels[kind];
      const sub = this.sub = this.popup('ams-side', name, anchor);
      sub.dataset.kind = kind;
      const description = this.options.effortDescription;
      if (kind === 'effort' && description) sub.append(this.node('div', 'ams-note ams-small', description));
      const list = this.secondary = this.list(sub, name);
      if (kind === 'more') {
        for (const m of this.moreModels) this.modelRow(list, m);
      } else {
        list.el.classList.add('ams-levels');
        for (const level of this.levels) {
          const { row, text } = this.row(list, level.label, () => {
            if (this.effortRow) this.effortRow.querySelector('.ams-small').textContent = level.label;
            this.confirmEffort(level.value);
          });
          row.setAttribute('aria-checked', this.effort === level.value);
          if (level.badge) {
            const badge = this.node('span', 'ams-badge ams-small', level.badge);
            if (level.tone === 'warning') {
              badge.dataset.warning = '';
              badge.prepend(this.icon('warning'));
            }
            text.append(badge);
          }
          row.append(this.icon('check'));
        }
      }
      this.position();
      this.highlight(list, 0);
      list.el.focus({ preventScroll: true });
    }

    setPillLabel(label) {
      this.pill.firstChild.textContent = label;
      this.pill.setAttribute('aria-label', this.labels.effort + ': ' + label);
    }

    openSlider(pill) {
      this.closeSub(false);
      this.anchor = pill;
      const sub = this.sub = this.popup('ams-side ams-slider', this.labels.effort, pill);
      sub.dataset.kind = 'effort';
      const summary = this.node('div', 'ams-summary ams-small', this.labels.effort);
      const current = this.node('span', 'ams-current ams-cut');
      if (this.sheet) sub.querySelector('.ams-close').before(current);
      else summary.append(current);
      const ends = this.node('div', 'ams-ends ams-small');
      ends.append(this.node('span', '', this.labels.low), this.node('span', '', this.labels.high));
      const track = this.node('div', 'ams-track');
      const ticks = attrs(this.node('div', 'ams-ticks'), { 'aria-hidden': true });
      const max = this.levels.length - 1;
      for (let i = 0; i <= max; i++) ticks.append(this.node('span'));
      const input = attrs(this.node('input'), {
        type: 'range', min: 0, max, step: 1, 'aria-label': this.labels.effort
      });
      input.value = this.levels.findIndex(level => level.value === this.effort);
      const paint = () => {
        const level = this.levels[input.valueAsNumber];
        current.textContent = level.label;
        this.setPillLabel(level.label);
        input.setAttribute('aria-valuetext', level.label);
        track.style.setProperty('--ratio', input.valueAsNumber / (max || 1));
        return level.value;
      };
      paint();
      input.oninput = () => {
        const value = paint();
        if (!this.closeAfterEffort) {
          this.rememberEffort(value);
          this.options.onEffortChange?.(value);
        }
      };
      if (this.closeAfterEffort) {
        // A native range emits change after dragging, but also on every arrow key.
        // A click on the existing notch emits no change, so handle that too.
        let pointer = false;
        const commit = () => {
          if (this.sub === sub) this.confirmEffort(this.levels[input.valueAsNumber].value);
        };
        input.onpointerdown = e => { pointer = e.button === 0; };
        input.onpointercancel = () => { pointer = false; };
        input.onchange = () => { if (pointer) commit(); };
        input.onclick = commit;
        input.onkeydown = e => {
          pointer = false;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            commit();
          }
        };
      }
      track.append(this.node('span', 'ams-fill'), this.node('span', 'ams-thumb'), ticks, input);
      sub.append(summary, ends, track);
      this.position();
      input.focus({ preventScroll: true });
    }

    onKey(e) {
      if (e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      const { key, target } = e;
      clearTimeout(this.hoverTimer);
      if (key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (this.sub) this.closeSub();
        else this.close();
        return;
      }
      if (key === 'Tab' && this.sub && !this.sheet) {
        e.preventDefault();
        this.closeSub();
        return;
      }
      if (target === this.pill || target.type === 'range' || target === this.trigger || target.classList.contains('ams-close')) return;
      const navigation = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
      const next = (index, count) => {
        if (key === 'Home') return 0;
        if (key === 'End') return count - 1;
        return (index + (key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1) + count) % count;
      };
      if (this.rail?.contains(target)) {
        if (key === (this.sheet ? 'ArrowDown' : 'ArrowRight')) {
          e.preventDefault();
          this.main.focus.focus({ preventScroll: true });
        } else if (navigation.includes(key) || (this.sheet && (key === 'ArrowRight' || key === 'ArrowLeft'))) {
          e.preventDefault();
          const tabs = Array.from(this.rail.children);
          const tab = tabs[next(tabs.indexOf(target), tabs.length)];
          tab.focus({ preventScroll: true });
          this.reveal(this.rail, tab);
          tab.click();
        }
        return;
      }
      const list = this.secondary || this.main;
      const row = list.rows[list.active];
      const input = target === this.search;
      if (key === 'ArrowLeft' && this.secondary) {
        e.preventDefault();
        this.closeSub();
      } else if (key === 'ArrowLeft' && this.rail?.childElementCount && (!input || !target.selectionStart)) {
        e.preventDefault();
        this.rail.querySelector('[tabindex="0"]').focus();
      } else if (key === 'ArrowRight' && !target.value) {
        if (row?.hasAttribute('aria-haspopup')) {
          e.preventDefault();
          row.click();
        } else if (this.pill && row?.contains(this.pill)) {
          e.preventDefault();
          this.pill.focus({ preventScroll: true });
        }
      } else if (key === 'Enter' || (key === ' ' && !input)) {
        e.preventDefault();
        row?.click();
      } else if (navigation.includes(key) && !(input && target.value && (key === 'Home' || key === 'End'))) {
        e.preventDefault();
        if (list.rows.length) this.highlight(list, next(list.active, list.rows.length));
      } else if (!input && key.length === 1) {
        const now = Date.now();
        list.prefix = (now - list.time < 500 ? list.prefix : '') + key.toLowerCase();
        list.time = now;
        const start = list.active + (list.prefix.length === 1 ? 1 : 0);
        for (let i = 0; i < list.rows.length; i++) {
          const index = (start + i) % list.rows.length;
          const name = list.rows[index].querySelector('.ams-name').textContent;
          if (name.toLowerCase().startsWith(list.prefix)) {
            e.preventDefault();
            this.highlight(list, index);
            break;
          }
        }
      }
    }
  }

  return AiModelSelector;
});
