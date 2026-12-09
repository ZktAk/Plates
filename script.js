(() => {
  'use strict';

  // ---------- Data ----------
  // Real plate dimensions in inches. Every plate is drawn with the same
  // inches-to-pixels scale, so diameter/thickness ratios stay accurate.
  // Bumpers (45–10 lb) share the IWF-standard 450 mm (17.72") diameter and
  // differ in thickness (Rogue US-MIL Spec V2 widths). The 5 and 2.5 lb
  // change plates are smaller in diameter.
  const PLATES = [
    { weight: 45,  label: '45',  diameter: 17.72, thickness: 3.00, color: '#e5383b', edge: '#8f1d1f', ink: '#ffffff' },
    { weight: 35,  label: '35',  diameter: 17.72, thickness: 2.50, color: '#2f6bff', edge: '#1b3f99', ink: '#ffffff' },
    { weight: 25,  label: '25',  diameter: 17.72, thickness: 1.95, color: '#f5c518', edge: '#a3800a', ink: '#1b1c1f' },
    { weight: 10,  label: '10',  diameter: 17.72, thickness: 1.20, color: '#22a55a', edge: '#146235', ink: '#ffffff' },
    { weight: 5,   label: '5',   diameter: 7.50,  thickness: 0.57, color: '#f3f4f6', edge: '#9ca3af', ink: '#1b1c1f' },
    { weight: 2.5, label: '2.5', diameter: 6.30,  thickness: 0.45, color: '#22a55a', edge: '#146235', ink: '#ffffff' },
  ];

  const BLACK_BODY = '#121214';
  const BLACK_EDGE = '#5a5d65';
  const BLACK_INK = '#d4d4d8';

  const BAR_PRESETS = {
    '45': { weight: 45, name: 'Olympic bar' },
    '35': { weight: 35, name: 'Women’s Olympic bar' },
  };

  const DEFAULT_CUSTOM_BAR = '25';

  // ---------- State ----------
  const state = {
    counts: PLATES.map(() => 0),
    useBar: true,
    barType: '45',
    style: 'color',
  };

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const dom = {
    useBar: $('use-bar'),
    barType: $('bar-type'),
    barRow: $('bar-select-row'),
    customWrap: $('custom-bar-wrap'),
    customBar: $('custom-bar'),
    barError: $('bar-error'),
    viz: $('viz'),
    vizCaption: $('viz-caption'),
    platesHeading: $('plates-heading'),
    plateList: $('plate-list'),
    totalForm: $('total-form'),
    total: $('total'),
    totalMessage: $('total-message'),
    breakdown: $('breakdown'),
    reset: $('reset'),
    styleRadios: document.querySelectorAll('input[name="plate-style"]'),
  };

  // ---------- Helpers ----------
  // Work in hundredths of a pound so 2.5 lb plates never cause float errors.
  const toCents = (lb) => Math.round(lb * 100);
  const round2 = (lb) => Math.round(lb * 100) / 100;
  const fmt = (lb) => round2(lb).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  function getBar() {
    if (!state.useBar) return { weight: 0, name: 'None', valid: true };
    if (state.barType === 'custom') {
      const raw = dom.customBar.value.trim();
      const value = Number(raw);
      if (raw === '' || !Number.isFinite(value) || value < 0) {
        return { weight: 0, name: 'Custom bar', valid: false };
      }
      return { weight: value, name: 'Custom bar', valid: true };
    }
    return { ...BAR_PRESETS[state.barType], valid: true };
  }

  function getTotals() {
    const bar = getBar();
    const sides = state.useBar ? 2 : 1;
    const setCents = PLATES.reduce((sum, p, i) => sum + toCents(p.weight) * state.counts[i], 0);
    const plateCents = setCents * sides;
    return {
      bar,
      sides,
      perSide: setCents / 100,
      plates: plateCents / 100,
      total: (toCents(bar.weight) + plateCents) / 100,
    };
  }

  // Plate indices in loading order: largest first (closest to the bar / bottom of pole).
  function loadingOrder() {
    const order = [];
    PLATES.forEach((_, i) => {
      for (let n = 0; n < state.counts[i]; n++) order.push(i);
    });
    return order;
  }

  // ---------- Target-weight solver ----------
  function solveTarget(rawValue) {
    const raw = String(rawValue).trim();
    const target = Number(raw);
    const bar = getBar();

    if (raw === '' || !Number.isFinite(target)) {
      return { ok: false, message: 'Enter a total weight in pounds.' };
    }
    if (target < 0) {
      return { ok: false, message: 'The total weight can’t be negative.' };
    }
    if (!bar.valid) {
      return { ok: false, message: 'Enter a valid custom bar weight before calculating plates.' };
    }

    const sides = state.useBar ? 2 : 1;
    const plateTotal = target * 100 - toCents(bar.weight); // in hundredths, may be fractional
    const smallest = toCents(PLATES[PLATES.length - 1].weight); // 250
    const step = smallest * sides;

    if (plateTotal < -1e-6) {
      return {
        ok: false,
        message: `${fmt(target)} lb is lighter than the ${fmt(bar.weight)} lb bar. Enter at least ${fmt(bar.weight)} lb.`,
      };
    }

    const isExact = Math.abs(plateTotal - Math.round(plateTotal)) < 1e-6 && Math.round(plateTotal) % step === 0;
    if (!isExact) {
      const lower = (toCents(bar.weight) + Math.floor(plateTotal / step) * step) / 100;
      const upper = lower + step / 100;
      const rule = state.useBar
        ? `Plates go on in matching pairs, so the total has to be the ${fmt(bar.weight)} lb bar plus a multiple of 5 lb.`
        : 'The smallest plate is 2.5 lb, so the total has to be a multiple of 2.5 lb.';
      return {
        ok: false,
        message: `No exact plate combination makes ${fmt(target)} lb. ${rule} The nearest loads are ${fmt(lower)} lb and ${fmt(upper)} lb.`,
      };
    }

    // Greedy, largest plate first. Because 2.5 lb divides every plate size,
    // this always reaches the exact amount and uses the biggest plates possible.
    let remaining = Math.round(plateTotal) / sides;
    const counts = PLATES.map((p) => {
      const c = toCents(p.weight);
      const n = Math.floor(remaining / c);
      remaining -= n * c;
      return n;
    });

    return { ok: true, counts, target };
  }

  // ---------- SVG drawing ----------
  const SVG_DEFS = `
    <defs>
      <linearGradient id="steel-h" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e6e8ec"/><stop offset="0.45" stop-color="#9aa0a8"/><stop offset="1" stop-color="#5d636b"/>
      </linearGradient>
      <linearGradient id="steel-v" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#5d636b"/><stop offset="0.5" stop-color="#e6e8ec"/><stop offset="1" stop-color="#5d636b"/>
      </linearGradient>
      <linearGradient id="metal" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#d9dde3"/><stop offset="0.5" stop-color="#9ca3ad"/><stop offset="1" stop-color="#c9ced6"/>
      </linearGradient>
    </defs>`;

  // Draws one plate seen edge-on. `upright` = true for a barbell (thickness runs left-right).
  function plateShape(p, x, y, w, h, upright) {
    const black = state.style === 'black';
    const thick = upright ? w : h;
    const r = Math.min(thick * 0.25, 0.3);
    let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${black ? BLACK_BODY : p.color}" stroke="${black ? BLACK_EDGE : p.edge}" stroke-width="0.08"/>`;

    // Weight label on the plate edge, when the plate is thick enough to hold it.
    if (thick >= 0.75) {
      const size = Math.min(thick * 0.6, 1.5);
      const tx = upright ? x + w / 2 : x + w * 0.8;
      const ty = upright ? y + h * 0.18 : y + h / 2;
      const rotate = upright ? ` transform="rotate(-90 ${tx} ${ty})"` : '';
      s += `<text x="${tx}" y="${ty}"${rotate} font-size="${size}" font-weight="700" font-family="system-ui, sans-serif" text-anchor="middle" dominant-baseline="central" fill="${black ? BLACK_INK : p.ink}">${p.label}</text>`;
    }
    return s;
  }

  const GAP = 0.06; // small visual gap between plates, in inches

  function drawBarbell(order) {
    const H = PLATES[0].diameter; // tallest plate sets the view height
    const stack = order.reduce((s, i) => s + PLATES[i].thickness + GAP, 0);
    const shaftHalf = 10;          // shaft is shortened for display; it doesn't affect plate proportions
    const collarW = 1.2;
    const sleeveLen = Math.max(16.4, stack + 1.2);
    const inner = shaftHalf + collarW;
    const outer = inner + sleeveLen;
    const pad = 0.8;

    let s = SVG_DEFS;
    // Shaft
    s += `<rect x="${-shaftHalf}" y="-0.57" width="${shaftHalf * 2}" height="1.14" fill="url(#steel-h)"/>`;
    // Sleeves
    s += `<rect x="${inner}" y="-0.985" width="${sleeveLen}" height="1.97" rx="0.2" fill="url(#steel-h)"/>`;
    s += `<rect x="${-outer}" y="-0.985" width="${sleeveLen}" height="1.97" rx="0.2" fill="url(#steel-h)"/>`;
    // Inner collars
    s += `<rect x="${shaftHalf}" y="-1.5" width="${collarW}" height="3" rx="0.25" fill="url(#steel-h)"/>`;
    s += `<rect x="${-inner}" y="-1.5" width="${collarW}" height="3" rx="0.25" fill="url(#steel-h)"/>`;

    // Plates, mirrored, largest closest to the collar
    let x = inner + GAP;
    order.forEach((i) => {
      const p = PLATES[i];
      const y = -p.diameter / 2;
      s += plateShape(p, x, y, p.thickness, p.diameter, true);
      s += plateShape(p, -x - p.thickness, y, p.thickness, p.diameter, true);
      x += p.thickness + GAP;
    });

    if (!order.length) {
      s += `<text x="0" y="-4" text-anchor="middle" font-size="1.7" fill="#7d828b" font-family="system-ui, sans-serif">No plates loaded</text>`;
    }

    return {
      viewBox: `${-outer - pad} ${-H / 2 - pad} ${2 * (outer + pad)} ${H + 2 * pad}`,
      body: s,
    };
  }

  function drawPole(order) {
    const baseW = 22;
    const baseH = 1.2;
    const flangeH = 0.5;
    const poleD = 1.97;
    const stack = order.reduce((s, i) => s + PLATES[i].thickness + GAP, 0);
    const poleH = Math.max(14, stack + 3);
    const floor = -(baseH + flangeH);
    const top = floor - poleH;
    const pad = 0.8;

    let s = SVG_DEFS;
    // Base and flange
    s += `<rect x="${-baseW / 2}" y="${-baseH}" width="${baseW}" height="${baseH}" rx="0.3" fill="#4b4f57"/>`;
    s += `<rect x="-2.4" y="${floor}" width="4.8" height="${flangeH}" rx="0.15" fill="url(#steel-v)"/>`;
    // Pole
    s += `<rect x="${-poleD / 2}" y="${top}" width="${poleD}" height="${poleH}" rx="0.35" fill="url(#steel-v)"/>`;

    // Plates stacked from the bottom, largest first
    let y = floor - GAP;
    order.forEach((i) => {
      const p = PLATES[i];
      y -= p.thickness;
      s += plateShape(p, -p.diameter / 2, y, p.diameter, p.thickness, false);
      y -= GAP;
    });

    if (!order.length) {
      s += `<text x="0" y="${floor - 6}" text-anchor="middle" font-size="1.4" fill="#7d828b" font-family="system-ui, sans-serif">No plates loaded</text>`;
    }

    const minY = top - pad;
    return {
      viewBox: `${-baseW / 2 - pad} ${minY} ${baseW + 2 * pad} ${-minY + pad}`,
      body: s,
    };
  }

  // Face-on plate icon for each selector row, scaled by real diameter.
  function swatchSVG(p) {
    const r = 9.6 * (p.diameter / PLATES[0].diameter);
    const hole = 9.6 * (2 / PLATES[0].diameter) + 0.4;
    const black = state.style === 'black';
    const face = black ? BLACK_BODY : (p.swatch || p.color);
    const edge = black ? BLACK_EDGE : p.edge;
    return `<svg viewBox="-10 -10 20 20">
      <circle r="${r}" fill="${face}" stroke="${edge}" stroke-width="0.6"/>
      <circle r="${hole + 1.1}" fill="#c3c8cf"/>
      <circle r="${hole}" fill="#222327"/></svg>`;
  }

  // ---------- Rendering ----------
  function buildPlateRows() {
    dom.plateList.innerHTML = PLATES.map((p, i) => `
      <li class="plate-row">
        <span class="swatch" aria-hidden="true" data-swatch="${i}"></span>
        <span class="plate-name">${p.label} lb</span>
        <button type="button" class="step" data-index="${i}" data-delta="-1" aria-label="Remove one ${p.label} pound plate">−</button>
        <output class="qty" data-qty="${i}" aria-label="${p.label} pound plates">0</output>
        <button type="button" class="step" data-index="${i}" data-delta="1" aria-label="Add one ${p.label} pound plate">+</button>
      </li>`).join('');
  }

  function setMessage(el, text, kind) {
    if (!text) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'message';
      return;
    }
    el.textContent = text;
    el.className = `message ${kind === 'ok' ? 'is-ok' : 'is-error'}`;
    el.setAttribute('role', kind === 'ok' ? 'status' : 'alert');
    el.hidden = false;
  }

  function render({ keepTotalInput = false } = {}) {
    const t = getTotals();

    // Barbell controls
    dom.useBar.checked = state.useBar;
    dom.barType.value = state.barType;
    dom.barType.disabled = !state.useBar;
    dom.customWrap.hidden = state.barType !== 'custom';
    dom.customBar.disabled = state.barType !== 'custom' || !state.useBar;
    setMessage(dom.barError, t.bar.valid ? '' : 'Enter a custom bar weight of 0 lb or more.', 'error');
    dom.styleRadios.forEach((r) => { r.checked = r.value === state.style; });

    // Plate selectors
    dom.platesHeading.textContent = state.useBar ? 'Plates per side' : 'Total plates';
    PLATES.forEach((p, i) => {
      dom.plateList.querySelector(`[data-qty="${i}"]`).textContent = state.counts[i];
      dom.plateList.querySelector(`[data-index="${i}"][data-delta="-1"]`).disabled = state.counts[i] === 0;
      dom.plateList.querySelector(`[data-swatch="${i}"]`).innerHTML = swatchSVG(p);
    });

    // Total field
    if (!keepTotalInput) dom.total.value = String(round2(t.total));

    // Breakdown
    if (state.useBar) {
      dom.breakdown.innerHTML = `
        <dt>Bar</dt><dd>${fmt(t.bar.weight)} lb · ${t.bar.name}</dd>
        <dt>Plates</dt><dd>${fmt(t.plates)} lb (${fmt(t.perSide)} lb × 2 sides)</dd>
        <dt class="is-total">Total</dt><dd class="is-total">${fmt(t.total)} lb</dd>`;
    } else {
      dom.breakdown.innerHTML = `
        <dt>Load</dt><dd>Single-sided · no bar</dd>
        <dt>Bar</dt><dd>0 lb</dd>
        <dt>Plates</dt><dd>${fmt(t.plates)} lb</dd>
        <dt class="is-total">Total</dt><dd class="is-total">${fmt(t.total)} lb</dd>`;
    }

    // Visualization
    const order = loadingOrder();
    const drawing = state.useBar ? drawBarbell(order) : drawPole(order);
    dom.viz.setAttribute('viewBox', drawing.viewBox);
    dom.viz.innerHTML = drawing.body;

    const list = order.map((i) => PLATES[i].label).join(' · ');
    let caption;
    if (!order.length) {
      caption = state.useBar ? 'Empty bar.' : 'Nothing on the pole.';
    } else if (state.useBar) {
      caption = `Each side, bar → outward: ${list}`;
    } else {
      caption = `Stack, bottom → top: ${list}`;
    }
    dom.vizCaption.textContent = caption;
    dom.viz.setAttribute('aria-label', `${state.useBar ? 'Barbell' : 'Single-sided pole'}. ${caption} Total ${fmt(t.total)} pounds.`);
  }

  // ---------- Events ----------
  dom.plateList.addEventListener('click', (e) => {
    const btn = e.target.closest('button.step');
    if (!btn) return;
    const i = Number(btn.dataset.index);
    state.counts[i] = Math.max(0, state.counts[i] + Number(btn.dataset.delta));
    setMessage(dom.totalMessage, '');
    render();
  });

  dom.useBar.addEventListener('change', () => {
    state.useBar = dom.useBar.checked;
    setMessage(dom.totalMessage, '');
    render();
  });

  dom.barType.addEventListener('change', () => {
    state.barType = dom.barType.value;
    setMessage(dom.totalMessage, '');
    render();
    if (state.barType === 'custom') dom.customBar.focus();
  });

  dom.customBar.addEventListener('input', () => {
    setMessage(dom.totalMessage, '');
    render();
  });

  dom.styleRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      if (radio.checked) {
        state.style = radio.value;
        render({ keepTotalInput: true });
      }
    });
  });

  dom.total.addEventListener('input', () => setMessage(dom.totalMessage, ''));

  dom.totalForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const result = solveTarget(dom.total.value);
    if (!result.ok) {
      setMessage(dom.totalMessage, result.message, 'error');
      render({ keepTotalInput: true });
      return;
    }
    state.counts = result.counts;
    render();
    setMessage(dom.totalMessage, `Plates set for ${fmt(result.target)} lb.`, 'ok');
  });

  dom.reset.addEventListener('click', () => {
    state.counts = PLATES.map(() => 0);
    state.useBar = true;
    state.barType = '45';
    state.style = 'color';
    dom.customBar.value = DEFAULT_CUSTOM_BAR;
    setMessage(dom.totalMessage, '');
    render();
  });

  // ---------- Start ----------
  buildPlateRows();
  render();

  // Offline support: only works when the app is served over http(s),
  // not when index.html is opened straight from disk.
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
})();
