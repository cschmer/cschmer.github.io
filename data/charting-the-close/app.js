/* Charting the Close explorer. Static JSON produced by scripts/build_ctc_data.py. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  /* Categorical colors follow the entity (a return measure, a training label),
     never its position. Validated for CVD separation on the site's paper surface. */
  var MEASURES = ['on_trd', 'on_mid', 'cc_mid', 'exec', 'ccexec', 'd10_exec'];
  var M_COLOR = { on_trd: '#b8322e', on_mid: '#2a78d6', cc_mid: '#199e70', exec: '#c98500', ccexec: '#4a3aa7', d10_exec: '#e87ba4' };
  var M_SHORT = { on_trd: 'Trade', on_mid: 'Midquote', cc_mid: 'Close→close', exec: 'Executable', ccexec: 'Exec. C→C', d10_exec: 'D10 at ask' };
  var M_LONG = {
    on_trd: 'Close→open, trade prices',
    on_mid: 'Close→open, from closing midquote',
    cc_mid: 'Close→close, midquote to midquote',
    exec: 'Executable: buy ask, short bid, exit at open',
    ccexec: 'Executable close→close',
    d10_exec: 'Long leg alone, bought at the ask',
    oc_mid: 'Next day, open→closing midquote',
    bounce0: 'Close relative to midquote'
  };
  var LABELS = ['trade_c2o', 'mid_c2o', 'mid_c2c'];
  var L_COLOR = { trade_c2o: '#4a3aa7', mid_c2o: '#eb6834', mid_c2c: '#199e70' };
  var L_LONG = { trade_c2o: 'Trained on trade close→open', mid_c2o: 'Trained on midquote close→open', mid_c2c: 'Trained on midquote close→close' };
  var L_SHORT = { trade_c2o: 'Trade label', mid_c2o: 'Mid C→O label', mid_c2c: 'Mid C→C label' };
  var SAMPLE_SUMMARY = { all: 'all', top30: 'size top 30%' };
  var SAMPLE_LONG = { all: 'all stocks', top30: 'size top 30%' };
  var WEIGHT_LONG = { ew: 'equal weight', vw: 'value weight' };
  var COST_EV = {
    rolling_2004_2025: 'Rolling out-of-sample, 2004–2025',
    rolling_2001_2025: 'Rolling out-of-sample, 2001–2025',
    fixed_mid_c2o_label_2020_2025: 'Midquote-label retrain, test 2020–2025',
    fixed_mid_c2o_label_2016_2019: 'Midquote-label retrain, validation 2016–2019'
  };
  var MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var manifest = null, series = null, fixed = null, tables = null;
  var SUM = null;     // summary rows as objects
  var state = {
    sample: 'all', weight: 'ew',
    cum: { on_trd: true, on_mid: true, cc_mid: true, exec: true, ccexec: false, d10_exec: false },
    dm: 'on_trd', pm: 'side', ds: 'LS_bp', fm: 'on_mid',
    cy: '1', ev: 'rolling_2004_2025', book: 0
  };
  var selfHash = null;

  /* ---------- helpers ---------- */

  function getJSON(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
      return r.json();
    });
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function num(v, d) {
    var a = Math.abs(v).toFixed(d);
    if (Math.abs(v) >= 1000) a = Number(a).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    return (v < 0 && +Math.abs(v).toFixed(d) !== 0 ? '−' : '') + a;
  }
  function pct(v, d) { return num(v, d) + '%'; }
  function bp(v, d) { return num(v, d === undefined ? 1 : d) + ' bp'; }
  function trim(s) { return s.replace(/\.0$/, ''); }
  function usd(v) {
    if (v >= 1e9) return '$' + trim(num(v / 1e9, v >= 1e10 ? 0 : 1)) + 'B';
    if (v >= 1e6) return '$' + trim(num(v / 1e6, v >= 1e7 ? 0 : 1)) + 'M';
    if (v >= 1e3) return '$' + num(v / 1e3, 0) + 'K';
    return '$' + num(v, 0);
  }
  function combo() { return state.sample + '_' + state.weight; }
  function xMonth(ym) { return +ym.slice(0, 4) + (+ym.slice(5, 7) - 0.5) / 12; }
  function ymLabel(ym) { return MONTHS_SHORT[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); }

  function sumRow(f) {
    for (var i = 0; i < SUM.length; i++) {
      var r = SUM[i], ok = true;
      for (var k in f) if (r[k] !== f[k]) { ok = false; break; }
      if (ok) return r;
    }
    return null;
  }
  function unpack(t) {
    return t.rows.map(function (row) {
      var o = {};
      t.cols.forEach(function (c, i) { o[c] = row[i]; });
      return o;
    });
  }

  /* diverging cell fill: paper -> blue (positive) or red (negative) */
  function mix(hex, t) {
    var paper = [0xf0, 0xef, 0xec];
    var c = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    t = Math.min(1, Math.max(0, t)) * 0.8;
    return 'rgb(' + c.map(function (v, i) { return Math.round(paper[i] + (v - paper[i]) * t); }).join(',') + ')';
  }
  function divFill(v, maxAbs) { return mix(v >= 0 ? '#2a78d6' : '#e34948', maxAbs ? Math.sqrt(Math.abs(v) / maxAbs) : 0); }

  /* ---------- hash routing (sample and weighting only) ---------- */

  function writeHash() {
    var h = '#s=' + state.sample + '&w=' + state.weight;
    selfHash = h;
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search + h);
    else location.hash = h;
  }
  function readHash() {
    var h = decodeURIComponent(location.hash || '').replace(/^#/, '');
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1);
      if (k === 's' && (v === 'all' || v === 'top30')) state.sample = v;
      if (k === 'w' && (v === 'ew' || v === 'vw')) state.weight = v;
    });
  }

  /* ---------- ticks ---------- */

  function linTicks(lo, hi, target) {
    var range = hi - lo || 1;
    var raw = range / (target || 5);
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var step = [1, 2, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return s >= raw; })[0];
    var t = [];
    for (var v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) t.push(+v.toPrecision(12));
    return t;
  }
  function yearTicks(x0, x1, width) {
    var span = x1 - x0, every = span > 15 ? (width < 480 ? 10 : 5) : (width < 480 ? 2 : 1);
    var t = [];
    for (var y = Math.ceil(x0 / every) * every; y <= x1 + 1e-9; y += every) t.push({ x: y, label: String(y) });
    return t;
  }
  function nearestIndex(xs, x) {
    var lo = 0, hi = xs.length - 1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (xs[mid] < x) lo = mid + 1; else hi = mid;
    }
    if (lo > 0 && Math.abs(xs[lo - 1] - x) < Math.abs(xs[lo] - x)) lo--;
    return lo;
  }

  /* ---------- shared tooltip placement ---------- */

  function placeTip(tip, el, cx, cy) {
    tip.removeAttribute('hidden');
    var width = el.clientWidth, tw = tip.offsetWidth;
    var left = cx + 12;
    if (left + tw > width - 4) left = Math.max(4, cx - tw - 12);
    tip.style.left = left + 'px';
    tip.style.top = cy + 'px';
  }

  /*
   * Line chart. opts: { height, yFmt(v, tip), xTicks(x0, x1, width) -> [{x, label}],
   *   tipTitle(series0, i), refLines: [{y, label}], xBands: [{from, to, label}],
   *   xMarker: x, dots: bool, ariaLabel }
   * series: [{label, short, color, xs, values, dash, width}]
   */
  function drawLines(el, list, opts) {
    var width = Math.max(300, el.clientWidth || 640);
    var H = opts.height || 300;
    var lo = Infinity, hi = -Infinity, maxShort = 4;
    list.forEach(function (s) {
      s.values.forEach(function (v) { if (v < lo) lo = v; if (v > hi) hi = v; });
      maxShort = Math.max(maxShort, (s.short || s.label).length);
    });
    (opts.refLines || []).forEach(function (r) { lo = Math.min(lo, r.y); hi = Math.max(hi, r.y); });
    var padY = (hi - lo) * 0.08 || 1;
    lo -= padY; hi += padY;
    var ticks = linTicks(lo, hi, H > 220 ? 6 : 4);
    var maxLabel = 3;
    ticks.forEach(function (v) { maxLabel = Math.max(maxLabel, opts.yFmt(v).length); });
    var narrow = width < 520;
    var padL = 12 + maxLabel * 6.6, padR = narrow ? 10 : 14 + maxShort * 6.4, padT = 16, padB = 26;
    var plotW = width - padL - padR;
    var x0 = Infinity, x1 = -Infinity;
    list.forEach(function (s) { x0 = Math.min(x0, s.xs[0]); x1 = Math.max(x1, s.xs[s.xs.length - 1]); });
    if (x1 === x0) x1 = x0 + 1;
    var sx = function (x) { return padL + (x - x0) / (x1 - x0) * plotW; };
    var sy = function (v) { return padT + H - (v - lo) / (hi - lo) * H; };
    var totalH = padT + H + padB;

    var svg = '<svg class="ts-svg" width="' + width + '" height="' + totalH + '" viewBox="0 0 ' + width + ' ' + totalH +
      '" role="img" aria-label="' + esc(opts.ariaLabel || 'Chart') + '">';
    (opts.xBands || []).forEach(function (b) {
      var a = sx(Math.max(b.from, x0)), z = sx(Math.min(b.to, x1));
      svg += '<rect class="ts-band" x="' + a + '" y="' + padT + '" width="' + (z - a) + '" height="' + H + '"/>';
      if (b.label) svg += '<text class="ts-tick ctc-band-label" x="' + (a + 5) + '" y="' + (padT + 12) + '">' + esc(b.label) + '</text>';
    });
    ticks.forEach(function (v) {
      var y = sy(v);
      svg += '<line class="ts-grid" x1="' + padL + '" x2="' + (padL + plotW) + '" y1="' + y + '" y2="' + y + '"/>' +
        '<text class="ts-tick" x="' + (padL - 8) + '" y="' + (y + 3.5) + '" text-anchor="end">' + esc(opts.yFmt(v)) + '</text>';
    });
    (opts.refLines || []).forEach(function (r) {
      var y = sy(r.y);
      svg += '<line class="ts-ref" x1="' + padL + '" x2="' + (padL + plotW) + '" y1="' + y + '" y2="' + y + '"/>';
      if (r.label) svg += '<text class="ts-tick ts-ref-label" x="' + (padL + 4) + '" y="' + (y - 4) + '">' + esc(r.label) + '</text>';
    });
    if (opts.xMarker !== undefined) {
      var mx = sx(opts.xMarker);
      svg += '<line class="ctc-marker" x1="' + mx + '" x2="' + mx + '" y1="' + padT + '" y2="' + (padT + H) + '"/>';
    }
    list.forEach(function (s) {
      var d = '';
      for (var i = 0; i < s.xs.length; i++) d += (i ? 'L' : 'M') + sx(s.xs[i]).toFixed(1) + ' ' + sy(s.values[i]).toFixed(1);
      svg += '<path class="ts-line" d="' + d + '" stroke="' + s.color + '" stroke-width="' + (s.width || 2) + '"' +
        (s.dash ? ' stroke-dasharray="' + s.dash + '"' : '') + ' fill="none"/>';
      if (opts.dots) {
        for (i = 0; i < s.xs.length; i++) {
          svg += '<circle class="ctc-pt" r="3" cx="' + sx(s.xs[i]).toFixed(1) + '" cy="' + sy(s.values[i]).toFixed(1) + '" fill="' + s.color + '"/>';
        }
      }
    });
    if (!narrow) {
      var labels = list.map(function (s) {
        return { s: s, y: sy(s.values[s.values.length - 1]), text: s.short || s.label };
      }).sort(function (a, b) { return a.y - b.y; });
      for (var li = 1; li < labels.length; li++) if (labels[li].y - labels[li - 1].y < 12) labels[li].y = labels[li - 1].y + 12;
      for (li = labels.length - 1; li > 0; li--) {
        if (labels[li].y > padT + H + 4) labels[li].y = padT + H + 4;
        if (labels[li].y - labels[li - 1].y < 12) labels[li - 1].y = labels[li].y - 12;
      }
      labels.forEach(function (l) {
        svg += '<circle r="3" cx="' + (padL + plotW + 7) + '" cy="' + l.y + '" fill="' + l.s.color + '"/>' +
          '<text class="ts-endlabel ctc-endlabel" x="' + (padL + plotW + 13) + '" y="' + (l.y + 3.5) + '">' + esc(l.text) + '</text>';
      });
    }
    svg += '<line class="ts-axis" x1="' + padL + '" x2="' + (padL + plotW) + '" y1="' + (padT + H) + '" y2="' + (padT + H) + '"/>';
    (opts.xTicks || yearTicks)(x0, x1, width).forEach(function (t) {
      svg += '<text class="ts-tick" x="' + sx(t.x) + '" y="' + (padT + H + 16) + '" text-anchor="middle">' + esc(t.label) + '</text>';
    });
    svg += '<g class="ts-hover" hidden><line class="ts-crosshair" y1="' + padT + '" y2="' + (padT + H) + '"/>';
    list.forEach(function (s, si) { svg += '<circle class="ts-dot" r="4.5" data-s="' + si + '" fill="' + s.color + '"/>'; });
    svg += '</g><rect class="ts-hit" x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + H + '" fill="transparent"/></svg>' +
      '<div class="ts-tooltip sans" hidden></div>';
    el.innerHTML = svg;

    var svgEl = el.querySelector('svg'), hover = el.querySelector('.ts-hover'), tip = el.querySelector('.ts-tooltip');
    var cross = el.querySelector('.ts-crosshair');
    function move(clientX) {
      var rect = svgEl.getBoundingClientRect();
      var x = x0 + (clientX - rect.left - padL) / plotW * (x1 - x0);
      if (x < x0 - 1e-9 || x > x1 + 1e-9) { hide(); return; }
      var rows = [], cx = null, title = '';
      list.forEach(function (s, si) {
        var dot = el.querySelector('.ts-dot[data-s="' + si + '"]');
        var i = nearestIndex(s.xs, x);
        dot.setAttribute('cx', sx(s.xs[i])); dot.setAttribute('cy', sy(s.values[i]));
        if (cx === null) { cx = sx(s.xs[i]); title = opts.tipTitle(s, i); }
        rows.push({ v: s.values[i], html: '<span class="ts-sw" style="background:' + s.color + '"></span>' + esc(s.label) +
          ' <b>' + esc(opts.yFmt(s.values[i], true)) + '</b>' });
      });
      rows.sort(function (a, b) { return b.v - a.v; });
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx);
      hover.removeAttribute('hidden');
      tip.innerHTML = '<div class="ts-tip-date">' + esc(title) + '</div>' + rows.map(function (r) { return r.html; }).join('<br>');
      placeTip(tip, el, cx, padT + 4);
    }
    function hide() { hover.setAttribute('hidden', ''); tip.setAttribute('hidden', ''); }
    svgEl.addEventListener('mousemove', function (ev) { move(ev.clientX); });
    svgEl.addEventListener('mouseleave', hide);
    svgEl.addEventListener('touchstart', function (ev) { move(ev.touches[0].clientX); }, { passive: true });
    svgEl.addEventListener('touchmove', function (ev) { move(ev.touches[0].clientX); }, { passive: true });
  }

  /*
   * Vertical grouped bars. cats: category labels; list: [{label, color, values}];
   * opts: { height, yFmt(v, tip), tipTitle(i), ariaLabel, catSub: [..] }
   */
  function drawBars(el, cats, list, opts) {
    var width = Math.max(300, el.clientWidth || 640);
    var H = opts.height || 240;
    var lo = 0, hi = 0;
    list.forEach(function (s) { s.values.forEach(function (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); }); });
    var pad = (hi - lo) * 0.1 || 1;
    if (hi > 0) hi += pad;
    if (lo < 0) lo -= pad;
    var ticks = linTicks(lo, hi, 5);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    var maxLabel = 3;
    ticks.forEach(function (v) { maxLabel = Math.max(maxLabel, opts.yFmt(v).length); });
    var padL = 12 + maxLabel * 6.6, padR = 8, padT = 12, padB = opts.catSub ? 36 : 24;
    var plotW = width - padL - padR;
    var groupW = plotW / cats.length, inner = Math.min(groupW * 0.76, 22 * list.length + 2 * (list.length - 1));
    var barW = (inner - 2 * (list.length - 1)) / list.length;
    var sy = function (v) { return padT + H - (v - lo) / (hi - lo) * H; };
    var totalH = padT + H + padB;
    var svg = '<svg class="ts-svg" width="' + width + '" height="' + totalH + '" viewBox="0 0 ' + width + ' ' + totalH +
      '" role="img" aria-label="' + esc(opts.ariaLabel || 'Bar chart') + '">';
    ticks.forEach(function (v) {
      var y = sy(v);
      svg += '<line class="ts-grid" x1="' + padL + '" x2="' + (padL + plotW) + '" y1="' + y + '" y2="' + y + '"/>' +
        '<text class="ts-tick" x="' + (padL - 8) + '" y="' + (y + 3.5) + '" text-anchor="end">' + esc(opts.yFmt(v)) + '</text>';
    });
    var y0 = sy(0);
    cats.forEach(function (c, ci) {
      var gx = padL + ci * groupW + (groupW - inner) / 2;
      list.forEach(function (s, si) {
        var v = s.values[ci], y = sy(v), x = gx + si * (barW + 2);
        svg += barPath(x, Math.min(y, y0), barW, Math.abs(y - y0), v >= 0, s.color);
      });
      svg += '<text class="ts-tick" x="' + (padL + (ci + 0.5) * groupW) + '" y="' + (padT + H + 15) + '" text-anchor="middle">' + esc(c) + '</text>';
      if (opts.catSub && opts.catSub[ci]) {
        svg += '<text class="ts-tick ctc-catsub" x="' + (padL + (ci + 0.5) * groupW) + '" y="' + (padT + H + 28) + '" text-anchor="middle">' + esc(opts.catSub[ci]) + '</text>';
      }
    });
    svg += '<line class="ts-ref" x1="' + padL + '" x2="' + (padL + plotW) + '" y1="' + y0 + '" y2="' + y0 + '"/>';
    cats.forEach(function (c, ci) {
      svg += '<rect class="ctc-hit" data-i="' + ci + '" x="' + (padL + ci * groupW) + '" y="' + padT + '" width="' + groupW + '" height="' + H + '"/>';
    });
    svg += '</svg><div class="ts-tooltip sans" hidden></div>';
    el.innerHTML = svg;
    var tip = el.querySelector('.ts-tooltip');
    el.querySelectorAll('.ctc-hit').forEach(function (r) {
      var show = function () {
        var i = +r.dataset.i;
        el.querySelectorAll('.ctc-hit').forEach(function (o) { o.classList.toggle('is-on', o === r); });
        tip.innerHTML = '<div class="ts-tip-date">' + esc(opts.tipTitle(i)) + '</div>' + list.map(function (s) {
          return '<span class="ts-sw" style="background:' + s.color + '"></span>' + esc(s.label) + ' <b>' + esc(opts.yFmt(s.values[i], true)) + '</b>';
        }).join('<br>');
        placeTip(tip, el, padL + (i + 0.5) * groupW, padT + 4);
      };
      r.addEventListener('mouseenter', show);
      r.addEventListener('touchstart', show, { passive: true });
      r.addEventListener('mouseleave', function () { r.classList.remove('is-on'); tip.setAttribute('hidden', ''); });
    });
  }

  /* bar with 4px rounded data-end, square at the baseline */
  function barPath(x, y, w, h, up, color) {
    var r = Math.min(4, w / 2, h);
    var d;
    if (h < 0.5) return '';
    if (up) {
      d = 'M' + x + ' ' + (y + h) + 'V' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'H' + (x + w - r) +
        'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'V' + (y + h) + 'Z';
    } else {
      d = 'M' + x + ' ' + y + 'V' + (y + h - r) + 'Q' + x + ' ' + (y + h) + ' ' + (x + r) + ' ' + (y + h) + 'H' + (x + w - r) +
        'Q' + (x + w) + ' ' + (y + h) + ' ' + (x + w) + ' ' + (y + h - r) + 'V' + y + 'Z';
    }
    return '<path d="' + d + '" fill="' + color + '"/>';
  }

  /* Horizontal diverging bars, one row per item: [{label, sub, value, color, tip}] */
  function drawHBars(el, rows, opts) {
    var width = Math.max(300, el.clientWidth || 640);
    var narrow = width < 520;
    var rowH = 34, padT = 6, padB = 22;
    var labelW = narrow ? 0 : 190;
    var lo = 0, hi = 0;
    rows.forEach(function (r) { lo = Math.min(lo, r.value); hi = Math.max(hi, r.value); });
    var span = hi - lo || 1;
    var valW = 66;
    var plotL = labelW + (lo < 0 ? valW : 8), plotW = width - plotL - (hi > 0 ? valW : 8);
    var sx = function (v) { return plotL + (v - lo) / span * plotW; };
    var rowGap = narrow ? 16 : 0;
    var totalH = padT + rows.length * (rowH + rowGap) + padB;
    var svg = '<svg class="ts-svg" width="' + width + '" height="' + totalH + '" viewBox="0 0 ' + width + ' ' + totalH +
      '" role="img" aria-label="' + esc(opts.ariaLabel || 'Bar chart') + '">';
    linTicks(lo, hi, narrow ? 4 : 6).forEach(function (v) {
      var x = sx(v);
      svg += '<line class="ts-grid" x1="' + x + '" x2="' + x + '" y1="' + padT + '" y2="' + (totalH - padB) + '"/>' +
        '<text class="ts-tick" x="' + x + '" y="' + (totalH - padB + 15) + '" text-anchor="middle">' + esc(opts.xFmt(v)) + '</text>';
    });
    var x0 = sx(0);
    rows.forEach(function (r, i) {
      var top = padT + i * (rowH + rowGap) + rowGap;
      var bh = 16, by = top + (rowH - bh) / 2;
      if (narrow) {
        svg += '<text class="ctc-hlabel" x="0" y="' + (top - 3) + '">' + esc(r.label) + '</text>';
      } else {
        svg += '<text class="ctc-hlabel" x="0" y="' + (top + rowH / 2 - 1) + '">' + esc(r.label) + '</text>' +
          '<text class="ts-tick" x="0" y="' + (top + rowH / 2 + 12) + '">' + esc(r.sub) + '</text>';
      }
      var x = sx(r.value), w = Math.abs(x - x0);
      svg += hbarPath(Math.min(x, x0), by, w, bh, r.value >= 0, r.color);
      svg += '<text class="ctc-hval" x="' + (r.value >= 0 ? x + 6 : x - 6) + '" y="' + (by + 12) + '" text-anchor="' + (r.value >= 0 ? 'start' : 'end') + '">' + esc(opts.xFmt(r.value, true)) + '</text>';
      svg += '<rect class="ctc-hit" data-i="' + i + '" x="0" y="' + (top - rowGap) + '" width="' + width + '" height="' + (rowH + rowGap) + '"/>';
    });
    svg += '<line class="ts-ref" x1="' + x0 + '" x2="' + x0 + '" y1="' + padT + '" y2="' + (totalH - padB) + '"/>';
    svg += '</svg><div class="ts-tooltip sans" hidden></div>';
    el.innerHTML = svg;
    var tip = el.querySelector('.ts-tooltip');
    el.querySelectorAll('.ctc-hit').forEach(function (h) {
      var show = function () {
        var i = +h.dataset.i;
        el.querySelectorAll('.ctc-hit').forEach(function (o) { o.classList.toggle('is-on', o === h); });
        tip.innerHTML = rows[i].tip;
        placeTip(tip, el, Math.max(sx(rows[i].value), x0), padT + i * (rowH + rowGap) + rowH);
      };
      h.addEventListener('mouseenter', show);
      h.addEventListener('touchstart', show, { passive: true });
      h.addEventListener('mouseleave', function () { h.classList.remove('is-on'); tip.setAttribute('hidden', ''); });
    });
  }
  function hbarPath(x, y, w, h, right, color) {
    var r = Math.min(4, h / 2, w);
    if (w < 0.5) return '';
    var d = right
      ? 'M' + x + ' ' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'V' + (y + h - r) +
        'Q' + (x + w) + ' ' + (y + h) + ' ' + (x + w - r) + ' ' + (y + h) + 'H' + x + 'Z'
      : 'M' + (x + w) + ' ' + y + 'H' + (x + r) + 'Q' + x + ' ' + y + ' ' + x + ' ' + (y + r) + 'V' + (y + h - r) +
        'Q' + x + ' ' + (y + h) + ' ' + (x + r) + ' ' + (y + h) + 'H' + (x + w) + 'Z';
    return '<path d="' + d + '" fill="' + color + '"/>';
  }

  /* table twin for month-indexed series: December values plus the last month */
  function tableView(el, dates, list, fmt) {
    var html = '<table class="rank-table"><thead><tr><th>Month</th>' +
      list.map(function (s) { return '<th class="num">' + esc(s.label) + '</th>'; }).join('') + '</tr></thead><tbody>';
    dates.forEach(function (d, i) {
      if (d.slice(5) !== '12' && i !== dates.length - 1) return;
      html += '<tr><td>' + d + '</td>' + list.map(function (s) { return '<td class="num">' + esc(fmt(s.values[i])) + '</td>'; }).join('') + '</tr>';
    });
    el.innerHTML = html + '</tbody></table>';
  }

  /* ---------- 1. the measure ladder ---------- */

  function renderLadder() {
    var c = series.combos[combo()];
    var rows = ['on_trd', 'on_mid', 'cc_mid', 'exec', 'ccexec'].map(function (m) {
      var r = sumRow({ evaluation: 'rolling_2001_2025', sample: SAMPLE_SUMMARY[state.sample], weight: state.weight.toUpperCase(), portfolio: 'LS', measure: m });
      return {
        label: M_SHORT[m], sub: M_LONG[m], value: c.nightly[m], color: M_COLOR[m],
        tip: '<div class="ts-tip-date">' + esc(M_LONG[m]) + '</div>Mean <b>' + esc(bp(r.raw_bp, 1)) + '</b>/night (t = ' + esc(num(r.raw_t, 1)) + ')' +
          '<br>Six-factor alpha <b>' + esc(bp(r.alpha6_bp, 1)) + '</b> (t = ' + esc(num(r.alpha6_t, 1)) + ')' +
          '<br>Annualized Sharpe <b>' + esc(num(r.sharpe_ann, 2)) + '</b>'
      };
    });
    drawHBars($('ladder'), rows, { ariaLabel: 'Mean nightly D10 minus D1 return under five return measures', xFmt: function (v, full) { return full ? bp(v, 1) : num(v, 0); } });
    var n = c.nightly, keep = n.on_mid / n.on_trd;
    $('ladder-note').innerHTML = '<strong>' + esc(SAMPLE_LONG[state.sample] + ', ' + WEIGHT_LONG[state.weight]) + '.</strong> ' +
      'Valuing the close at the midquote keeps ' + Math.round(100 * keep) + '% of the trade-price spread (' + esc(bp(n.on_trd)) + ' → ' + esc(bp(n.on_mid)) + '). ' +
      'Close to close it is ' + esc(bp(n.cc_mid)) + '; paying the closing spread leaves ' + esc(bp(n.exec)) + ' a night. ' +
      '<span class="muted">Axis in bp per night; 6,282 nights, January 2001 to December 2025.</span>';
  }

  /* ---------- 2. cumulative ---------- */

  function renderCumulative() {
    var c = series.combos[combo()];
    var xs = series.dates.map(xMonth);
    var list = MEASURES.filter(function (m) { return state.cum[m]; }).map(function (m) {
      return { key: m, label: M_LONG[m], short: M_SHORT[m], color: M_COLOR[m], xs: xs, values: c.cum[m], dates: series.dates };
    });
    if (!list.length) {
      $('cum-chart').innerHTML = '<p class="muted">Select at least one return measure.</p>';
      $('cum-table').innerHTML = '';
      return;
    }
    drawLines($('cum-chart'), list, {
      ariaLabel: 'Cumulative D10 minus D1 return, summed daily, ' + SAMPLE_LONG[state.sample] + ', ' + WEIGHT_LONG[state.weight],
      height: 300, refLines: [{ y: 0 }],
      yFmt: function (v, tip) { return tip ? pct(v, 1) : num(v, 0) + '%'; },
      tipTitle: function (s, i) { return 'Through ' + ymLabel(s.dates[i]); }
    });
    tableView($('cum-table'), series.dates, list, function (v) { return pct(v, 1); });
  }

  function buildCumPicker() {
    $('cum-measures').innerHTML = MEASURES.map(function (m) {
      return '<label><input type="checkbox" name="cm" value="' + m + '"' + (state.cum[m] ? ' checked' : '') + '> <span class="ts-sw" style="background:' +
        M_COLOR[m] + '"></span>' + esc(M_SHORT[m]) + '</label>';
    }).join('');
  }

  /* ---------- 3. deciles and closing-quote profile ---------- */

  var DECILES = ['D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'D8', 'D9', 'D10'];

  function renderDeciles() {
    var c = series.combos[combo()];
    var ms = state.dm === 'all' ? ['on_trd', 'on_mid', 'cc_mid'] : [state.dm];
    drawBars($('dec-chart'), DECILES, ms.map(function (m) {
      return { label: M_SHORT[m], color: M_COLOR[m], values: c.deciles[m] };
    }), {
      height: 230, ariaLabel: 'Mean nightly return by score decile',
      yFmt: function (v, tip) { return tip ? bp(v, 1) : num(v, 0) + ' bp'; },
      tipTitle: function (i) { return 'Decile ' + (i + 1) + ', ' + SAMPLE_LONG[state.sample] + ', ' + WEIGHT_LONG[state.weight]; },
      catSub: ['bearish', '', '', '', '', '', '', '', '', 'bullish']
    });
  }

  function renderProfile() {
    var p = tables.profile, list, fmt, note;
    var col = function (k, scale) { return p.map(function (r) { return r[k] * (scale || 1); }); };
    var d1 = p[0], d10 = p[9];
    if (state.pm === 'side') {
      list = [{ label: 'Closed at the bid', color: '#4a3aa7', values: col('at_bid', 100) },
              { label: 'Closed at the ask', color: '#eb6834', values: col('at_ask', 100) }];
      fmt = function (v, tip) { return tip ? pct(v, 1) : num(v, 0) + '%'; };
      note = 'Top decile: ' + pct(d10.at_bid * 100, 0) + ' of closing prints at the bid, ' + pct(d10.at_ask * 100, 0) + ' at the ask. ' +
        'Bottom decile: ' + pct(d1.at_bid * 100, 0) + ' at the bid, ' + pct(d1.at_ask * 100, 0) + ' at the ask. The rest print inside the quote.';
    } else if (state.pm === 'bounce') {
      list = [{ label: 'Close vs. midquote', color: '#4a3aa7', values: col('bounce0_bp') }];
      fmt = function (v, tip) { return tip ? bp(v, 1) : num(v, 0) + ' bp'; };
      note = 'The closing trade sits ' + bp(Math.abs(d10.bounce0_bp), 1) + ' below the midquote in D10 and ' + bp(d1.bounce0_bp, 1) +
        ' above it in D1: the reversion to the mid at the open is the bounce the trade-price return records.';
    } else if (state.pm === 'spread') {
      list = [{ label: 'Closing quoted spread', color: '#4a3aa7', values: col('spread_bp') }];
      fmt = function (v, tip) { return tip ? bp(v, 1) : num(v, 0) + ' bp'; };
      note = 'The extreme deciles are the widest-spread stocks: ' + bp(d1.spread_bp, 0) + ' in D1 and ' + bp(d10.spread_bp, 0) +
        ' in D10, against about ' + bp(p[4].spread_bp, 0) + ' in the middle. The network finds the stocks where the bounce is largest.';
    } else {
      list = [{ label: 'Overnight, close→open (mid)', color: M_COLOR.on_mid, values: col('on_mid_bp') },
              { label: 'Next day, open→close (mid)', color: '#4a3aa7', values: col('oc_mid_bp') },
              { label: 'Close→close (mid)', color: M_COLOR.cc_mid, values: col('cc_mid_bp') }];
      fmt = function (v, tip) { return tip ? bp(v, 1) : num(v, 0) + ' bp'; };
      note = 'Measured from the midquote, D10 gains ' + bp(d10.on_mid_bp, 1) + ' overnight and gives back ' + bp(Math.abs(d10.oc_mid_bp), 1) +
        ' the next trading day, ending at ' + bp(d10.cc_mid_bp, 1) + ' close to close. D1 mirrors it.';
    }
    drawBars($('prof-chart'), DECILES, list, {
      height: 210, ariaLabel: 'Closing-quote diagnostics by decile',
      yFmt: fmt,
      tipTitle: function (i) { return 'Decile ' + (i + 1) + ' · ' + Math.round(p[i].n / 1000).toLocaleString('en-US') + 'K stock-nights'; },
      catSub: ['bearish', '', '', '', '', '', '', '', '', 'bullish']
    });
    $('prof-note').innerHTML = esc(note);
  }

  /* ---------- 4. yearly ---------- */

  function renderYearly() {
    var y = series.yearly;
    var list = ['on_trd', 'on_mid', 'cc_mid'].map(function (m) {
      return { label: M_LONG[m], short: M_SHORT[m], color: M_COLOR[m], xs: y.years, values: y[m], years: y.years };
    });
    drawLines($('year-chart'), list, {
      ariaLabel: 'Mean nightly D10 minus D1 by year', height: 240, dots: true, refLines: [{ y: 0 }],
      yFmt: function (v, tip) { return tip ? bp(v, 1) : num(v, 0); },
      tipTitle: function (s, i) { return String(s.years[i]) + ' · bp per night'; }
    });
    var html = '<table class="rank-table"><thead><tr><th>Year</th>' + list.map(function (s) { return '<th class="num">' + esc(s.short) + '</th>'; }).join('') + '</tr></thead><tbody>';
    y.years.forEach(function (yr, i) {
      html += '<tr><td>' + yr + '</td>' + list.map(function (s) { return '<td class="num">' + esc(bp(s.values[i], 1)) + '</td>'; }).join('') + '</tr>';
    });
    $('year-table').innerHTML = html + '</tbody></table>';
    var pos = function (m) { return y[m].filter(function (v) { return v > 0; }).length; };
    var late = y.years.map(function (yr, i) { return yr >= 2014 ? y.cc_mid[i] : null; }).filter(function (v) { return v !== null; });
    var lateNeg = late.filter(function (v) { return v < 0; }).length;
    $('year-note').innerHTML = 'Positive in ' + pos('on_trd') + ' of ' + y.years.length + ' years with trade prices and ' + pos('on_mid') +
      ' of ' + y.years.length + ' from the midquote. Close to close, negative in ' + lateNeg + ' of the ' + late.length + ' years since 2014. ' +
      '<span class="muted">Axis in bp per night.</span>';
  }

  /* ---------- 5. decomposition ---------- */

  var DEC_SAMPLES = ['all', 'price>=5', 'spread<=1%', 'size bottom 30%', 'size mid 40%', 'size top 30%'];
  var DEC_SAMPLE_LABEL = { all: 'All stocks', 'price>=5': 'Price ≥ $5', 'spread<=1%': 'Spread ≤ 1%', 'size bottom 30%': 'Size bottom 30%', 'size mid 40%': 'Size middle 40%', 'size top 30%': 'Size top 30%' };
  var DEC_MEASURES = ['on_trd', 'on_mid', 'cc_mid', 'oc_mid', 'bounce0'];
  var DEC_M_SHORT = { on_trd: 'Trade C→O', on_mid: 'Mid C→O', cc_mid: 'Mid C→C', oc_mid: 'Next day O→C', bounce0: 'Close vs. mid' };

  function decCell(s, m) {
    for (var i = 0; i < tables.decomposition.length; i++) {
      var r = tables.decomposition[i];
      if (r.sample === s && r.measure === m) return r;
    }
    return null;
  }
  function decFmt(v) { return state.ds === 'rank_ic' ? num(v, 3) : num(v, 1); }
  function renderDecomp() {
    var maxAbs = 0;
    DEC_SAMPLES.forEach(function (s) { DEC_MEASURES.forEach(function (m) { maxAbs = Math.max(maxAbs, Math.abs(decCell(s, m)[state.ds])); }); });
    var html = '<table class="heat-table ctc-heat"><thead><tr><th class="heat-corner"><span class="heat-axis">Subsample</span></th>' +
      '<th class="num">Stocks / day</th>' + DEC_MEASURES.map(function (m) { return '<th scope="col">' + esc(DEC_M_SHORT[m]) + '</th>'; }).join('') + '</tr></thead><tbody>';
    DEC_SAMPLES.forEach(function (s) {
      html += '<tr><th scope="row">' + esc(DEC_SAMPLE_LABEL[s]) + '</th><td class="num ctc-n">' + Math.round(decCell(s, 'on_trd').stocks_per_day).toLocaleString('en-US') + '</td>';
      DEC_MEASURES.forEach(function (m) {
        var r = decCell(s, m), v = r[state.ds];
        html += '<td class="heat-cell" tabindex="0" data-s="' + esc(s) + '" data-m="' + m + '" style="background:' + divFill(v, maxAbs) + '">' + esc(decFmt(v)) + '</td>';
      });
      html += '</tr>';
    });
    $('decomp-wrap').innerHTML = html + '</tbody></table>';
    decDetail('all', 'on_trd');
    $('decomp-wrap').querySelectorAll('.heat-cell').forEach(function (td) {
      var f = function () { decDetail(td.dataset.s, td.dataset.m); };
      td.addEventListener('mouseenter', f); td.addEventListener('focus', f); td.addEventListener('click', f);
    });
  }
  function decDetail(s, m) {
    var r = decCell(s, m);
    $('decomp-detail').innerHTML = '<span class="tick">' + esc(DEC_SAMPLE_LABEL[s]) + ' · ' + esc(M_LONG[m]) + '</span>: D10 ' + esc(bp(r.D10_bp)) +
      ', D1 ' + esc(bp(r.D1_bp)) + ', D10−D1 <b>' + esc(bp(r.LS_bp)) + '</b> (t = ' + esc(num(r.LS_t, 1)) + '), rank IC ' + esc(num(r.rank_ic, 3)) +
      ' (t = ' + esc(num(r.rank_ic_t, 1)) + ').';
  }

  /* ---------- 6. fixed split ---------- */

  function renderFixed() {
    var cb = combo(), m = state.fm;
    var xs = fixed.dates.map(xMonth);
    var list = LABELS.map(function (l) {
      return { label: L_LONG[l], short: L_SHORT[l], color: L_COLOR[l], xs: xs, values: fixed.series[l][cb][m], dates: fixed.dates };
    });
    drawLines($('fixed-chart'), list, {
      ariaLabel: 'Cumulative D10 minus D1 for networks trained on three labels, fixed split', height: 260,
      refLines: [{ y: 0 }], xBands: [{ from: xMonth('2016-01') - 1 / 12, to: xMonth('2019-12'), label: 'early-stop window' }],
      yFmt: function (v, tip) { return tip ? pct(v, 1) : num(v, 0) + '%'; },
      tipTitle: function (s, i) { return M_SHORT[m] + ' · through ' + ymLabel(s.dates[i]); },
      xTicks: function (x0, x1, w) { return yearTicks(x0, x1, w); }
    });
    var hdr = '<table class="rank-table"><thead><tr><th>Training label</th>' +
      '<th class="num">2016–19 mean</th><th class="num">2016–19 alpha</th><th class="num">2020–25 mean</th><th class="num">2020–25 alpha</th></tr></thead><tbody>';
    var rows = LABELS.map(function (l) {
      var cells = ['2016-2019', '2020-2025'].map(function (per) {
        var r = sumRow({ evaluation: 'fixed_split', training_label: l, period: per, sample: SAMPLE_SUMMARY[state.sample], weight: state.weight.toUpperCase(), portfolio: 'LS', measure: m });
        return '<td class="num nowrap">' + esc(bp(r.raw_bp)) + '</td><td class="num nowrap">' + esc(bp(r.alpha6_bp)) + '<span class="ctc-t">t = ' + esc(num(r.alpha6_t, 1)) + '</span></td>';
      }).join('');
      return '<tr><td class="nowrap" title="' + esc(L_LONG[l]) + '"><span class="ts-sw" style="background:' + L_COLOR[l] + '"></span>' + esc(L_SHORT[l]) + '</td>' + cells + '</tr>';
    });
    $('fixed-table').innerHTML = hdr + rows.join('') + '</tbody></table><p class="data-finenote sans">D10−D1 evaluated on ' + esc(M_LONG[m].charAt(0).toLowerCase() + M_LONG[m].slice(1)) +
      '; ' + esc(SAMPLE_LONG[state.sample] + ', ' + WEIGHT_LONG[state.weight]) + '. Mean and six-factor alpha in bp per night.</p>';
  }

  /* ---------- 7. cost calculator ---------- */

  function renderCost() {
    var ev = tables.costs[state.ev], sc = ev.scalars, Y = ev.Y[state.cy];
    var b = state.book, book = ev.books[b];
    $('cost-book').max = String(ev.books.length - 1);
    $('cost-book-label').textContent = usd(book * 1e6);
    var tile = function (label, value, sub, tone) {
      return '<div class="ctc-tile' + (tone ? ' ctc-tile--' + tone : '') + '"><div class="ctc-tile__label">' + esc(label) + '</div>' +
        '<div class="ctc-tile__value">' + esc(value) + '</div><div class="ctc-tile__sub">' + sub + '</div></div>';
    };
    var tone = function (v, t) { return v > 0 && t > 1.96 ? 'pos' : v < 0 && t < -1.96 ? 'neg' : ''; };
    $('cost-tiles').innerHTML =
      tile('Executable alpha', bp(sc.exec_alpha6_LS_bp, 1), 'before impact, t = ' + esc(num(sc.exec_alpha6_LS_t, 1)), '') +
      tile('Impact cost', bp(Y.impact[b], 1), 'long–short at ' + esc(usd(book * 1e6)) + ', Y = ' + esc(state.cy), '') +
      tile('Net long–short alpha', bp(Y.net_ls[b], 1), 't = ' + esc(num(Y.net_ls_t[b], 1)), tone(Y.net_ls[b], Y.net_ls_t[b])) +
      tile('Net long-only alpha', bp(Y.net_d10[b], 1), 't = ' + esc(num(Y.net_d10_t[b], 1)), tone(Y.net_d10[b], Y.net_d10_t[b])) +
      tile('Break-even book', usd(Y.be_ls), 'long–short; long-only ' + esc(usd(Y.be_d10)), '');
    var lx = ev.books.map(function (v) { return Math.log(v) / Math.LN10; });
    drawLines($('cost-chart'), [
      { label: 'Net long–short α', short: 'Long–short', color: M_COLOR.exec, xs: lx, values: Y.net_ls, books: ev.books },
      { label: 'Net long-only D10 α', short: 'Long-only D10', color: M_COLOR.d10_exec, xs: lx, values: Y.net_d10, books: ev.books }
    ], {
      ariaLabel: 'Net six-factor alpha after price impact by book size', height: 220, dots: true,
      refLines: [{ y: 0 }], xMarker: lx[b],
      yFmt: function (v, tip) { return tip ? bp(v, 1) : num(v, 0) + ' bp'; },
      tipTitle: function (s, i) { return usd(s.books[i] * 1e6) + ' per leg, Y = ' + state.cy; },
      xTicks: function (x0, x1) {
        return [0, 1, 2, 3].filter(function (k) { return k >= x0 - 1e-9 && k <= x1 + 1e-9; })
          .map(function (k) { return { x: k, label: usd(Math.pow(10, k) * 1e6) }; });
      }
    });
    $('cost-note').innerHTML = '<strong>' + esc(COST_EV[state.ev] || state.ev) + '</strong>, ' + Math.round(sc.days).toLocaleString('en-US') + ' nights, about ' +
      Math.round(sc.stocks_per_leg_long) + ' stocks per leg. ' +
      (Y.net_ls[b] > 0 && Y.net_ls_t[b] > 1.96 ? 'At this book the long–short alpha survives impact and stays significant.'
        : Y.net_ls[b] > 0 ? 'At this book the long–short alpha is still positive after impact but no longer statistically significant.'
        : 'At this book impact exceeds the executable alpha.') +
      ' <span class="muted">Chart: net six-factor alpha (bp per night) against book size per leg, log scale; the vertical line marks the slider.</span>';

    var rows = [
      ['Half closing spread, long leg', bp(sc.half_spread_bp_long, 2)],
      ['Half closing spread, short leg', bp(sc.half_spread_bp_short, 2)],
      ['Extra one-way cost to break even, long–short', bp(sc.breakeven_extra_oneway_bp_LS, 2)],
      ['Extra one-way cost to break even, long-only D10', bp(sc.breakeven_extra_oneway_bp_D10, 2)],
      ['Break-even annual borrow fee on the short leg', pct(sc.breakeven_borrow_fee_pct_per_year, 1)]
    ];
    Object.keys(ev.borrow).sort(function (a, b2) { return +a - +b2; }).forEach(function (f) {
      rows.push(['Long–short α with a ' + f + '% borrow fee', bp(ev.borrow[f].bp, 2) + ' (t = ' + num(ev.borrow[f].t, 2) + ')']);
    });
    rows.push(['Participation per $1M, median stock', pct(sc.participation_pct_adv_per_1m_median_stock, 4) + ' of ADV']);
    rows.push(['Participation per $1M, largest position, median day', pct(sc.participation_pct_adv_per_1m_largest_position_median_day, 3) + ' of ADV']);
    $('cost-detail').innerHTML = '<table class="rank-table"><tbody>' + rows.map(function (r) {
      return '<tr><td>' + esc(r[0]) + '</td><td class="num nowrap">' + esc(r[1]) + '</td></tr>';
    }).join('') + '</tbody></table>';
  }

  /* ---------- 8. subperiods, encodings, live ---------- */

  var SUB_SERIES = ['ls_on_trd', 'ls_on_mid', 'ls_cc_mid', 'ls_exec', 'ls_ccexec', 'd10_exec'];
  var PERIODS = [[2001, 2003], [2004, 2015], [2016, 2025], [2004, 2025], [2001, 2025]];
  function renderSubperiods() {
    var rows = unpack(tables.subperiod).filter(function (r) { return r.sample === state.sample && r.weight === state.weight.toUpperCase(); });
    var html = '<table class="rank-table"><thead><tr><th>' + esc(SAMPLE_LONG[state.sample] + ', ' + WEIGHT_LONG[state.weight]) + '</th>' +
      PERIODS.map(function (p) { return '<th class="num">' + p[0] + '–' + String(p[1]).slice(2) + '</th>'; }).join('') + '</tr></thead><tbody>';
    SUB_SERIES.forEach(function (sname) {
      var m = sname.replace(/^ls_/, '');
      html += '<tr><td><span class="ts-sw" style="background:' + M_COLOR[m] + '"></span>' + esc(M_SHORT[m]) + '</td>' + PERIODS.map(function (p) {
        var r = rows.filter(function (x) { return x.series === sname && x.start_year === p[0] && x.end_year === p[1]; })[0];
        return '<td class="num nowrap">' + esc(num(r.alpha6_bp, 1)) + '<span class="ctc-t">t = ' + esc(num(r.alpha6_t, 1)) + '</span></td>';
      }).join('') + '</tr>';
    });
    $('sub-wrap').innerHTML = html + '</tbody></table><p class="data-finenote sans muted">Six-factor alpha, bp per night (Newey–West t). ' +
      'D10 at ask is the long leg alone, not net of the T-bill.</p>';
  }

  function renderEncodings() {
    var html = '<table class="rank-table"><thead><tr><th>Encoding</th><th class="num">Validation, bp</th><th class="num">Test, bp</th>' +
      '<th class="num">Test rank IC</th><th class="num">Ensemble test, bp (t)</th></tr></thead><tbody>';
    tables.encodings.forEach(function (r) {
      html += '<tr><td>' + esc(r.label) + '</td><td class="num nowrap">' + esc(num(r.val_ls_bp_mean, 1)) + ' <span class="muted">± ' + esc(num(r.val_ls_bp_sd, 1)) + '</span></td>' +
        '<td class="num nowrap">' + esc(num(r.test_ls_bp_mean, 1)) + ' <span class="muted">± ' + esc(num(r.test_ls_bp_sd, 1)) + '</span></td>' +
        '<td class="num">' + esc(num(r.test_rank_ic_mean, 3)) + '</td>' +
        '<td class="num nowrap">' + esc(num(r.ensemble_test_ls_bp, 1)) + ' <span class="muted">(' + esc(num(r.ensemble_test_ls_t, 1)) + ')</span></td></tr>';
    });
    $('enc-wrap').innerHTML = html + '</tbody></table><p class="data-finenote sans muted">Mean ± standard deviation across ' +
      tables.encodings[0].n_seeds + ' seeds. Validation 2016–2019, test 2020–2025.</p>';
  }

  var LIVE_LABEL = { 'alpaca-live': 'Live brokerage account', 'alpaca-paper': 'Paper account', sim: 'Simulator' };
  function renderLive() {
    var html = '<table class="rank-table"><thead><tr><th>Mode</th><th>Window</th><th class="num">Nights</th><th class="num">Positions</th>' +
      '<th class="num">Mean / position</th><th class="num">Hit rate</th><th class="num">Mean / night (t)</th></tr></thead><tbody>';
    tables.live.forEach(function (r) {
      html += '<tr><td>' + esc(LIVE_LABEL[r.mode] || r.mode) + '</td><td class="nowrap">' + esc(r.first.slice(5) + ' → ' + r.last.slice(5)) + '</td>' +
        '<td class="num">' + r.nights + '</td><td class="num">' + r.positions + '</td>' +
        '<td class="num nowrap">' + esc(bp(r.mean_bp, 1)) + '</td><td class="num">' + esc(pct(r.hit_rate * 100, 0)) + '</td>' +
        '<td class="num nowrap">' + esc(bp(r.night_mean_bp, 1)) + ' <span class="muted">(' + esc(num(r.night_t, 2)) + ')</span></td></tr>';
    });
    $('live-wrap').innerHTML = html + '</tbody></table><p class="data-finenote sans muted">All dates 2026. Individual trades are not published.</p>';
  }

  /* ---------- 9. summary statistics explorer ---------- */

  var SUM_EV = [
    { v: 'rolling_2001_2025|trade_c2o|2001-2025', t: 'Rolling OOS, 2001–2025' },
    { v: 'fixed_split|trade_c2o|2016-2019', t: 'Fixed split, trade label, 2016–19 (val.)' },
    { v: 'fixed_split|trade_c2o|2020-2025', t: 'Fixed split, trade label, 2020–25 (test)' },
    { v: 'fixed_split|mid_c2o|2016-2019', t: 'Fixed split, mid C→O label, 2016–19 (val.)' },
    { v: 'fixed_split|mid_c2o|2020-2025', t: 'Fixed split, mid C→O label, 2020–25 (test)' },
    { v: 'fixed_split|mid_c2c|2016-2019', t: 'Fixed split, mid C→C label, 2016–19 (val.)' },
    { v: 'fixed_split|mid_c2c|2020-2025', t: 'Fixed split, mid C→C label, 2020–25 (test)' }
  ];
  var SUM_SAMPLES = [
    { v: 'all', t: 'All stocks' }, { v: 'price>=5', t: 'Price ≥ $5' },
    { v: 'size top 70%', t: 'Size top 70%' }, { v: 'size top 30%', t: 'Size top 30%' }
  ];
  var SUM_ROWS = [['LS', 'on_trd'], ['LS', 'on_mid'], ['LS', 'cc_mid'], ['LS', 'exec'], ['LS', 'ccexec'],
    ['D10', 'on_trd'], ['D10', 'on_mid'], ['D10', 'cc_mid'], ['D10', 'exec'], ['D10', 'ccexec'],
    ['D1', 'on_trd'], ['D1', 'on_mid'], ['D1', 'cc_mid']];
  var PORT_LABEL = { LS: 'D10−D1', D10: 'D10', D1: 'D1' };

  function renderSummary() {
    var ev = $('sum-ev').value.split('|'), sample = $('sum-sample').value, weight = $('sum-weight').value;
    var html = '<table class="rank-table"><thead><tr><th>Portfolio</th><th>Measure</th><th class="num">Mean, bp</th><th class="num">t</th>' +
      '<th class="num">Ann. %</th><th class="num">Sharpe</th><th class="num">Alpha, bp</th><th class="num">t</th><th class="num">R²</th>' +
      '<th class="num">Mkt beta</th><th class="num">UMD beta</th></tr></thead><tbody>';
    var last = null, days = null;
    SUM_ROWS.forEach(function (pm) {
      var r = sumRow({ evaluation: ev[0], training_label: ev[1], period: ev[2], sample: sample, weight: weight, portfolio: pm[0], measure: pm[1] });
      if (!r) return;
      days = r.days;
      html += '<tr' + (pm[0] !== last && last !== null ? ' class="ctc-group"' : '') + '><td class="tick">' + (pm[0] !== last ? PORT_LABEL[pm[0]] : '') + '</td>' +
        '<td class="nowrap"><span class="ts-sw" style="background:' + M_COLOR[pm[1]] + '"></span>' + esc(M_SHORT[pm[1]]) + '</td>' +
        '<td class="num">' + esc(num(r.raw_bp, 1)) + '</td><td class="num">' + esc(num(r.raw_t, 1)) + '</td>' +
        '<td class="num">' + esc(num(r.ann_raw_pct, 1)) + '</td><td class="num">' + esc(num(r.sharpe_ann, 2)) + '</td>' +
        '<td class="num">' + esc(num(r.alpha6_bp, 1)) + '</td><td class="num">' + esc(num(r.alpha6_t, 1)) + '</td>' +
        '<td class="num">' + esc(num(r.r2, 2)) + '</td><td class="num">' + esc(num(r.beta_mktrf, 2)) + '</td><td class="num">' + esc(num(r.beta_umd, 2)) + '</td></tr>';
      last = pm[0];
    });
    $('sum-wrap').innerHTML = html + '</tbody></table>';

    var msg = days ? Number(days).toLocaleString('en-US') + ' nights. ' : '';
    if (ev[0] === 'rolling_2001_2025' && sample === 'all' && weight === 'EW') {
      var ok = manifest.checks.filter(function (c) { return c.measure; }).every(function (c) {
        var r = sumRow({ evaluation: 'rolling_2001_2025', sample: 'all', weight: 'EW', portfolio: 'LS', measure: c.measure });
        return Math.abs(+r.raw_bp.toFixed(1) - c.raw_bp) < 1e-9 && (c.alpha6_t === undefined || Math.abs(+r.alpha6_t.toFixed(1) - c.alpha6_t) < 1e-9);
      });
      msg += ok ? 'Matches the paper’s headline numbers: 130.6, 40.9, 3.4 and −93.1 bp a night, six-factor t = 48.5 on the trade-price spread.'
        : 'Headline check failed; please report.';
    }
    $('sum-check').innerHTML = esc(msg);
  }

  function buildSummaryControls() {
    $('sum-ev').innerHTML = SUM_EV.map(function (o) { return '<option value="' + esc(o.v) + '">' + esc(o.t) + '</option>'; }).join('');
    $('sum-sample').innerHTML = SUM_SAMPLES.map(function (o) { return '<option value="' + esc(o.v) + '">' + esc(o.t) + '</option>'; }).join('');
    $('cost-ev').innerHTML = Object.keys(COST_EV).filter(function (k) { return tables.costs[k]; })
      .map(function (k) { return '<option value="' + k + '">' + esc(COST_EV[k]) + '</option>'; }).join('');
    $('cost-ev').value = state.ev;
  }

  function syncFromTop() {
    /* the summary table follows the top-level sample and weighting until changed directly */
    $('sum-sample').value = SAMPLE_SUMMARY[state.sample];
    $('sum-weight').value = state.weight.toUpperCase();
  }

  /* ---------- wiring ---------- */

  function renderHero() {
    var n = series.combos.all_ew.nightly;
    $('hero-trd').textContent = bp(n.on_trd, 1);
    $('hero-mid').textContent = bp(n.on_mid, 1);
    $('hero-cc').textContent = bp(n.cc_mid, 1);
    $('hero-exec').textContent = bp(n.exec, 1);
  }

  function renderCombo() {
    document.querySelectorAll('input[name=sample]').forEach(function (r) { r.checked = r.value === state.sample; });
    document.querySelectorAll('input[name=weight]').forEach(function (r) { r.checked = r.value === state.weight; });
    writeHash();
    syncFromTop();
    renderLadder(); renderCumulative(); renderDeciles(); renderFixed(); renderSubperiods(); renderSummary();
  }

  function renderCharts() {
    renderLadder(); renderCumulative(); renderDeciles(); renderProfile(); renderYearly(); renderFixed(); renderCost();
  }

  function onRadio(name, fn) {
    document.querySelectorAll('input[name=' + name + ']').forEach(function (r) {
      r.addEventListener('change', function () { fn(this.value); });
    });
  }

  function init() {
    Promise.all([getJSON('manifest.json'), getJSON('series.json'), getJSON('fixed.json'), getJSON('tables.json')])
      .then(function (res) {
        manifest = res[0]; series = res[1]; fixed = res[2]; tables = res[3];
        SUM = unpack(tables.summary);
        readHash();
        buildCumPicker();
        buildSummaryControls();
        renderHero();

        onRadio('sample', function (v) { state.sample = v; renderCombo(); });
        onRadio('weight', function (v) { state.weight = v; renderCombo(); });
        onRadio('dm', function (v) { state.dm = v; renderDeciles(); });
        onRadio('pm', function (v) { state.pm = v; renderProfile(); });
        onRadio('ds', function (v) { state.ds = v; renderDecomp(); });
        onRadio('fm', function (v) { state.fm = v; renderFixed(); });
        onRadio('cy', function (v) { state.cy = v; renderCost(); });
        document.querySelectorAll('input[name=cm]').forEach(function (c) {
          c.addEventListener('change', function () { state.cum[this.value] = this.checked; renderCumulative(); });
        });
        $('cost-ev').addEventListener('change', function () { state.ev = this.value; renderCost(); });
        $('cost-book').addEventListener('input', function () { state.book = +this.value; renderCost(); });
        ['sum-ev', 'sum-sample', 'sum-weight'].forEach(function (id) { $(id).addEventListener('change', renderSummary); });

        var resizeTimer = null, lastW = window.innerWidth;
        window.addEventListener('resize', function () {
          if (window.innerWidth === lastW) return;
          lastW = window.innerWidth;
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(renderCharts, 150);
        });
        window.addEventListener('hashchange', function () {
          if (location.hash === selfHash) return;
          readHash(); renderCombo();
        });

        renderCombo();
        renderProfile(); renderYearly(); renderDecomp(); renderCost(); renderEncodings(); renderLive();
      })
      .catch(function (e) {
        $('ladder').innerHTML = '<p class="muted">Failed to load data: ' + esc(e.message) + '</p>';
        if (window.console) console.error(e);
      });
  }

  init();
})();
