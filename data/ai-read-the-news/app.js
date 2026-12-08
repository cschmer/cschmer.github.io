/* Can AI Read the News? explorer. Static JSON produced by scripts/build_news_data.py. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var HZ = ['1d', '1w', '1m', '1q', '6m', '1y'];
  var HZ_LONG = { '1d': '1 day', '1w': '1 week', '1m': '1 month', '1q': '1 quarter', '6m': '6 months', '1y': '1 year' };
  /* categorical colors follow the horizon; validated for CVD separation on the paper surface */
  var HZ_COLOR = { '1d': '#b8322e', '1w': '#2a78d6', '1m': '#199e70', '1q': '#c98500', '6m': '#4a3aa7', '1y': '#e87ba4' };
  var BOOK_COLOR = { 'long-top': '#2a78d6', 'long-bottom': '#eb6834', 'long-U': '#1c1917', 'long-EW': '#8a837d' };
  var LS_KEYS = ['top-bottom', 'U-bottom', 'top-U', 'top-EW', 'U-EW'];
  var LS_COLOR = { 'top-bottom': '#b8322e', 'U-bottom': '#eb6834', 'top-U': '#2a78d6', 'top-EW': '#199e70', 'U-EW': '#4a3aa7' };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  var manifest, days, tables, tickers;
  var dates = [], dateIdx = {};
  var dayCache = {}, letterCache = {}, calCache = {};
  var state = {
    di: 0, h: '1d', open: null, sortCol: null, sortDir: -1, filter: '', unmatched: true,
    showAll: false, q: '', stockHz: { '1d': true, '1w': false, '1m': true, '1q': false, '6m': false, '1y': true },
    evH: '1d', evSort: 'decile', evVar: 'raw',
    calH: '1d', calSort: 'decile', calVar: 'raw', ls: { 'top-bottom': true, 'U-bottom': true, 'top-U': true, 'top-EW': false, 'U-EW': false },
    rollH: '1d', rollW: 63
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
    if (v === null || v === undefined || isNaN(v)) return '—';
    var a = Math.abs(v).toFixed(d);
    if (Math.abs(v) >= 1000) a = Number(a).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
    return (v < 0 && +Math.abs(v).toFixed(d) !== 0 ? '−' : '') + a;
  }
  function pct(v, d) { return v === null || v === undefined ? '—' : num(v * 100, d === undefined ? 2 : d) + '%'; }
  function signed(v, d) { return v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + pct(v, d); }
  function dLabel(d) { return MONTHS[+d.slice(5, 7) - 1] + ' ' + (+d.slice(8, 10)) + ', ' + d.slice(0, 4); }
  function dShort(d) { return MONTHS[+d.slice(5, 7) - 1] + ' ' + (+d.slice(8, 10)) + " '" + d.slice(2, 4); }
  function xDate(d) {
    var y = +d.slice(0, 4), m = +d.slice(5, 7), day = +d.slice(8, 10);
    var start = Date.UTC(y, 0, 1), end = Date.UTC(y + 1, 0, 1);
    return y + (Date.UTC(y, m - 1, day) - start) / (end - start);
  }
  function unpack(t) {
    return t.rows.map(function (row) {
      var o = {};
      t.cols.forEach(function (c, i) { o[c] = row[i]; });
      return o;
    });
  }
  /* diverging fill around a midpoint: blue above, red below */
  function mix(hex, t) {
    var paper = [0xfa, 0xf8, 0xf5];
    var c = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    t = Math.min(1, Math.max(0, t)) * 0.78;
    return 'rgb(' + c.map(function (v, i) { return Math.round(paper[i] + (v - paper[i]) * t); }).join(',') + ')';
  }
  function probFill(p) { return mix(p >= 50 ? '#2a78d6' : '#e34948', Math.min(1, Math.abs(p - 50) / 30)); }
  function divFill(v, maxAbs) { return mix(v >= 0 ? '#2a78d6' : '#e34948', maxAbs ? Math.sqrt(Math.abs(v) / maxAbs) : 0); }

  function hRadios(id, name, cur) {
    $(id).innerHTML = HZ.map(function (h) {
      return '<label><input type="radio" name="' + name + '" value="' + h + '"' + (h === cur ? ' checked' : '') + '> ' + HZ_LONG[h] + '</label>';
    }).join('');
  }
  function onRadio(name, fn) {
    document.querySelectorAll('input[name="' + name + '"]').forEach(function (r) {
      r.addEventListener('change', function () { fn(this.value); });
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
  function logTicks(lo, hi) {
    var t = [], k = Math.floor(Math.log(lo) / Math.LN10) - 1;
    for (; k < 6; k++) {
      var base = Math.pow(10, k);
      if (base > hi) break;
      [1, 2, 5].forEach(function (m) {
        var v = +(m * base).toPrecision(12);
        if (v >= lo && v <= hi) t.push(v);
      });
    }
    if (t.length < 3) {
      [1.5, 3, 7].forEach(function (m) {
        for (var kk = -2; kk < 3; kk++) {
          var v = +(m * Math.pow(10, kk)).toPrecision(12);
          if (v >= lo && v <= hi) t.push(v);
        }
      });
      t.sort(function (a, b) { return a - b; });
    }
    return t;
  }
  function dateTicks(x0, x1, width) {
    var t = [], months = (x1 - x0) * 12, every = months / (width < 520 ? 4 : 8);
    var step = every <= 1 ? 1 : every <= 3 ? 3 : every <= 6 ? 6 : 12;
    for (var y = Math.floor(x0); y <= Math.ceil(x1); y++) {
      for (var m = 0; m < 12; m += step) {
        var x = y + m / 12;
        if (x >= x0 - 1e-9 && x <= x1 + 1e-9) t.push({ x: x, label: m === 0 ? String(y) : MONTHS[m] + " '" + String(y).slice(2) });
      }
    }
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
  function placeTip(tip, el, cx, cy) {
    tip.removeAttribute('hidden');
    var width = el.clientWidth, tw = tip.offsetWidth;
    var left = cx + 12;
    if (left + tw > width - 4) left = Math.max(4, cx - tw - 12);
    tip.style.left = left + 'px';
    tip.style.top = cy + 'px';
  }

  /*
   * Line chart. series: [{label, short, color, xs, values, dash, width, tips}]
   * opts: { height, log, yFmt(v, tip), tipTitle(s, i), refLines, xBands, xLines, dots, ariaLabel, xTicks }
   */
  function drawLines(el, list, opts) {
    var width = Math.max(300, el.clientWidth || 640);
    var H = opts.height || 280;
    var lo = Infinity, hi = -Infinity, maxShort = 3;
    list.forEach(function (s) {
      s.values.forEach(function (v) { if (v === null) return; if (v < lo) lo = v; if (v > hi) hi = v; });
      maxShort = Math.max(maxShort, (s.short || s.label).length);
    });
    (opts.refLines || []).forEach(function (r) { lo = Math.min(lo, r.y); hi = Math.max(hi, r.y); });
    var ticks;
    if (opts.log) {
      lo *= 0.92; hi *= 1.08;
      ticks = logTicks(lo, hi);
    } else {
      var padY = (hi - lo) * 0.08 || 1;
      lo -= padY; hi += padY;
      ticks = linTicks(lo, hi, H > 200 ? 6 : 4);
    }
    var maxLabel = 3;
    ticks.forEach(function (v) { maxLabel = Math.max(maxLabel, opts.yFmt(v).length); });
    var narrow = width < 520 || opts.noEnd;
    var padL = 12 + maxLabel * 6.6, padR = narrow ? 10 : 16 + maxShort * 6.4, padT = 16, padB = 26;
    var plotW = width - padL - padR;
    var x0 = Infinity, x1 = -Infinity;
    list.forEach(function (s) { x0 = Math.min(x0, s.xs[0]); x1 = Math.max(x1, s.xs[s.xs.length - 1]); });
    if (opts.xRange) { x0 = opts.xRange[0]; x1 = opts.xRange[1]; }
    if (x1 === x0) { x0 -= 0.02; x1 += 0.02; }
    var sx = function (x) { return padL + (x - x0) / (x1 - x0) * plotW; };
    var sy = opts.log
      ? function (v) { return padT + H - (Math.log(v) - Math.log(lo)) / (Math.log(hi) - Math.log(lo)) * H; }
      : function (v) { return padT + H - (v - lo) / (hi - lo) * H; };
    var totalH = padT + H + padB;
    var svg = '<svg class="ts-svg" width="' + width + '" height="' + totalH + '" viewBox="0 0 ' + width + ' ' + totalH +
      '" role="img" aria-label="' + esc(opts.ariaLabel || 'Chart') + '">';
    (opts.xBands || []).forEach(function (b) {
      var a = sx(Math.max(b.from, x0)), z = sx(Math.min(b.to, x1));
      if (z <= a) return;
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
      if (r.label) svg += '<text class="ts-tick ts-ref-label" x="' + (padL + plotW - 4) + '" y="' + (y - 5) + '" text-anchor="end">' + esc(r.label) + '</text>';
    });
    (opts.xLines || []).forEach(function (l) {
      if (l.x < x0 || l.x > x1) return;
      var x = sx(l.x);
      svg += '<line class="ctc-marker" x1="' + x + '" x2="' + x + '" y1="' + padT + '" y2="' + (padT + H) + '"/>';
      if (l.label) svg += '<text class="ts-tick ctc-band-label news-nocaps" x="' + (x + 4) + '" y="' + (padT + H - 6) + '">' + esc(l.label) + '</text>';
    });
    list.forEach(function (s) {
      var d = '', pen = false;
      for (var i = 0; i < s.xs.length; i++) {
        if (s.values[i] === null) { pen = false; continue; }
        d += (pen ? 'L' : 'M') + sx(s.xs[i]).toFixed(1) + ' ' + sy(s.values[i]).toFixed(1);
        pen = true;
      }
      svg += '<path class="ts-line" d="' + d + '" stroke="' + s.color + '" stroke-width="' + (s.width || 2) + '"' +
        (s.dash ? ' stroke-dasharray="' + s.dash + '"' : '') + ' fill="none"/>';
      if (opts.dots) {
        for (i = 0; i < s.xs.length; i++) {
          if (s.values[i] === null) continue;
          svg += '<circle class="ctc-pt" r="' + (opts.dotR || 3) + '" cx="' + sx(s.xs[i]).toFixed(1) + '" cy="' + sy(s.values[i]).toFixed(1) + '" fill="' + s.color + '"/>';
        }
      }
    });
    if (!narrow) {
      var labels = list.map(function (s) {
        var j = s.values.length - 1;
        while (j > 0 && s.values[j] === null) j--;
        return { s: s, y: sy(s.values[j]), text: s.short || s.label };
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
    (opts.xTicks || dateTicks)(x0, x1, width).forEach(function (t) {
      svg += '<text class="ts-tick" x="' + sx(t.x) + '" y="' + (padT + H + 16) + '" text-anchor="middle">' + esc(t.label) + '</text>';
    });
    svg += '<g class="ts-hover" hidden><line class="ts-crosshair" y1="' + padT + '" y2="' + (padT + H) + '"/>';
    list.forEach(function (s, si) { svg += '<circle class="ts-dot" r="4.5" data-s="' + si + '" fill="' + s.color + '"/>'; });
    svg += '</g><rect class="ts-hit" x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + H + '" fill="transparent"/></svg>' +
      '<div class="ts-tooltip sans" hidden></div>';
    el.innerHTML = svg;

    var svgEl = el.querySelector('svg'), hover = el.querySelector('.ts-hover'), tip = el.querySelector('.ts-tooltip');
    var cross = el.querySelector('.ts-crosshair');
    var lastHit = null;
    function move(clientX) {
      var rect = svgEl.getBoundingClientRect();
      var x = x0 + (clientX - rect.left - padL) / plotW * (x1 - x0);
      if (x < x0 - 1e-9 || x > x1 + 1e-9) { hide(); return; }
      var rows = [], cx = null, title = '';
      list.forEach(function (s, si) {
        var dot = el.querySelector('.ts-dot[data-s="' + si + '"]');
        var i = nearestIndex(s.xs, x);
        if (s.values[i] === null || Math.abs(s.xs[i] - x) > (opts.snap || Infinity)) { dot.setAttribute('hidden', ''); return; }
        dot.removeAttribute('hidden');
        dot.setAttribute('cx', sx(s.xs[i])); dot.setAttribute('cy', sy(s.values[i]));
        if (cx === null) { cx = sx(s.xs[i]); title = opts.tipTitle(s, i); lastHit = { s: s, i: i }; }
        rows.push({ v: s.values[i], html: '<span class="ts-sw" style="background:' + s.color + '"></span>' + esc(s.label) +
          ' <b>' + esc(opts.yFmt(s.values[i], true)) + '</b>' + (s.tips ? ' <span class="muted">' + esc(s.tips[i]) + '</span>' : '') });
      });
      if (cx === null) { hide(); return; }
      rows.sort(function (a, b) { return b.v - a.v; });
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx);
      hover.removeAttribute('hidden');
      tip.innerHTML = '<div class="ts-tip-date">' + esc(title) + '</div>' + rows.map(function (r) { return r.html; }).join('<br>') +
        (opts.onClick ? '<div class="muted news-tip-hint">Click to open this day</div>' : '');
      placeTip(tip, el, cx, padT + 4);
    }
    function hide() { hover.setAttribute('hidden', ''); tip.setAttribute('hidden', ''); lastHit = null; }
    svgEl.addEventListener('mousemove', function (ev) { move(ev.clientX); });
    svgEl.addEventListener('mouseleave', hide);
    svgEl.addEventListener('touchstart', function (ev) { move(ev.touches[0].clientX); }, { passive: true });
    svgEl.addEventListener('touchmove', function (ev) { move(ev.touches[0].clientX); }, { passive: true });
    if (opts.onClick) {
      svgEl.style.cursor = 'pointer';
      svgEl.addEventListener('click', function (ev) { move(ev.clientX); if (lastHit) opts.onClick(lastHit.s, lastHit.i); });
    }
  }

  /* bar with 4px rounded data-end, square at the baseline */
  function barPath(x, y, w, h, up, color, extra) {
    var r = Math.min(4, w / 2, h);
    if (h < 0.5) return '';
    var d = up
      ? 'M' + x + ' ' + (y + h) + 'V' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'H' + (x + w - r) +
        'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'V' + (y + h) + 'Z'
      : 'M' + x + ' ' + y + 'V' + (y + h - r) + 'Q' + x + ' ' + (y + h) + ' ' + (x + r) + ' ' + (y + h) + 'H' + (x + w - r) +
        'Q' + (x + w) + ' ' + (y + h) + ' ' + (x + w) + ' ' + (y + h - r) + 'V' + y + 'Z';
    return '<path d="' + d + '" fill="' + color + '"' + (extra || '') + '/>';
  }

  /* Vertical grouped bars. list: [{label, color, values}] ; opts: {height, yFmt, tipTitle(i), tipExtra(si, i), catSub} */
  function drawBars(el, cats, list, opts) {
    var width = Math.max(300, el.clientWidth || 640);
    var H = opts.height || 230;
    var lo = 0, hi = 0;
    list.forEach(function (s) { s.values.forEach(function (v) { if (v === null) return; lo = Math.min(lo, v); hi = Math.max(hi, v); }); });
    var pad = (hi - lo) * 0.1 || 1;
    if (hi > 0) hi += pad;
    if (lo < 0) lo -= pad;
    var ticks = linTicks(lo, hi, 5);
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1]);
    var maxLabel = 3;
    ticks.forEach(function (v) { maxLabel = Math.max(maxLabel, opts.yFmt(v).length); });
    var padL = 12 + maxLabel * 6.6, padR = 8, padT = 12, padB = opts.catSub ? 36 : 24;
    var plotW = width - padL - padR;
    var groupW = plotW / cats.length, inner = Math.min(groupW * 0.76, 24 * list.length + 2 * (list.length - 1));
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
        var v = s.values[ci];
        if (v === null) return;
        var y = sy(v);
        svg += barPath(gx + si * (barW + 2), Math.min(y, y0), barW, Math.abs(y - y0), v >= 0, s.color);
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
        tip.innerHTML = '<div class="ts-tip-date">' + esc(opts.tipTitle(i)) + '</div>' + list.map(function (s, si) {
          return '<span class="ts-sw" style="background:' + s.color + '"></span>' + esc(s.label) + ' <b>' + esc(opts.yFmt(s.values[i], true)) + '</b>' +
            (opts.tipExtra ? ' <span class="muted">' + esc(opts.tipExtra(si, i)) + '</span>' : '');
        }).join('<br>');
        placeTip(tip, el, padL + (i + 0.5) * groupW, padT + 4);
      };
      r.addEventListener('mouseenter', show);
      r.addEventListener('touchstart', show, { passive: true });
      r.addEventListener('mouseleave', function () { r.classList.remove('is-on'); tip.setAttribute('hidden', ''); });
    });
  }

  /* ---------- hash routing ---------- */

  function writeHash() {
    var parts = ['d=' + dates[state.di], 'h=' + state.h];
    if (state.open) parts.push('s=' + encodeURIComponent(state.open));
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    var h = '#' + parts.join('&');
    selfHash = h;
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search + h);
    else location.hash = h;
  }
  function readHash() {
    var h = (location.hash || '').replace(/^#/, '');
    if (!h) return false;
    var q = {};
    h.split('&').forEach(function (kv) {
      var i = kv.indexOf('=');
      if (i > 0) q[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1));
    });
    if (q.d && dateIdx[q.d] !== undefined) state.di = dateIdx[q.d];
    if (q.h && HZ.indexOf(q.h) >= 0) state.h = q.h;
    state.open = q.s || null;
    if (q.q) state.q = q.q.toUpperCase();
    return true;
  }

  /* ---------- A day in the news ---------- */

  function hi(h) { return HZ.indexOf(h); }

  function renderTimeline() {
    var el = $('timeline');
    var width = Math.max(300, el.clientWidth || 640);
    var H = 90, padL = 46, padR = 8, padT = 10, padB = 22;
    var plotW = width - padL - padR, n = dates.length;
    var vals = days.q[state.h];
    var lo = 0, hiV = 0;
    vals.forEach(function (v) { if (v !== null) { lo = Math.min(lo, v); hiV = Math.max(hiV, v); } });
    /* clip extremes so a few outliers do not flatten the strip */
    var sorted = vals.filter(function (v) { return v !== null; }).map(Math.abs).sort(function (a, b) { return a - b; });
    var cap = sorted.length ? sorted[Math.floor(sorted.length * 0.98)] * 1.1 : 1;
    lo = Math.max(lo, -cap); hiV = Math.min(hiV, cap);
    var sy = function (v) { v = Math.max(lo, Math.min(hiV, v)); return padT + H - (v - lo) / (hiV - lo || 1) * H; };
    var bw = plotW / n;
    var y0 = sy(0);
    var svg = '<svg class="ts-svg" width="' + width + '" height="' + (padT + H + padB) + '" role="img" aria-label="Daily top-minus-bottom quintile return at the selected horizon">';
    var rel = dateIdx[manifest.release] !== undefined ? dateIdx[manifest.release] : dates.findIndex(function (d) { return d >= manifest.release; });
    var lseg = dates.findIndex(function (d) { return d >= manifest.lseg_start; });
    var lsegEnd = dates.findIndex(function (d) { return d >= '2026-09-18'; });
    if (lseg >= 0) svg += '<rect class="ts-band" x="' + (padL + lseg * bw) + '" y="' + padT + '" width="' + ((lsegEnd - lseg) * bw) + '" height="' + H + '"/>';
    [lo, 0, hiV].forEach(function (v, k) {
      if (k !== 1 && Math.abs(v) < 1e-12) return;
      svg += '<text class="ts-tick" x="' + (padL - 6) + '" y="' + (sy(v) + 3.5) + '" text-anchor="end">' + esc(signed(v, 1)) + '</text>';
    });
    for (var i = 0; i < n; i++) {
      var v = vals[i];
      if (v === null) continue;
      var y = sy(v);
      svg += '<rect x="' + (padL + i * bw).toFixed(2) + '" y="' + Math.min(y, y0).toFixed(2) + '" width="' + Math.max(0.6, bw - 0.25).toFixed(2) +
        '" height="' + Math.max(0.5, Math.abs(y - y0)).toFixed(2) + '" fill="' + (v >= 0 ? '#2a78d6' : '#e34948') + '" opacity="0.75"/>';
    }
    svg += '<line class="ts-ref" x1="' + padL + '" x2="' + (padL + plotW) + '" y1="' + y0 + '" y2="' + y0 + '"/>';
    if (rel >= 0) {
      svg += '<line class="ctc-marker" x1="' + (padL + rel * bw) + '" x2="' + (padL + rel * bw) + '" y1="' + padT + '" y2="' + (padT + H) + '"/>';
    }
    var yrs = {};
    dates.forEach(function (d, k) {
      var key = d.slice(0, 7);
      if (yrs[key]) return;
      yrs[key] = true;
      var m = +d.slice(5, 7);
      if (m === 1 || (m === 7 && width >= 520) || k === 0) {
        svg += '<text class="ts-tick" x="' + (padL + k * bw) + '" y="' + (padT + H + 15) + '" text-anchor="' + (k === 0 ? 'start' : 'middle') + '">' +
          (m === 1 ? d.slice(0, 4) : MONTHS[m - 1] + " '" + d.slice(2, 4)) + '</text>';
      }
    });
    var sx = padL + (state.di + 0.5) * bw;
    svg += '<line class="news-sel" x1="' + sx + '" x2="' + sx + '" y1="' + (padT - 4) + '" y2="' + (padT + H + 4) + '"/>' +
      '<rect class="ts-hit" x="' + padL + '" y="0" width="' + plotW + '" height="' + (padT + H + padB) + '" fill="transparent"/></svg>' +
      '<div class="ts-tooltip sans" hidden></div>';
    el.innerHTML = svg;
    var svgEl = el.querySelector('svg'), tip = el.querySelector('.ts-tooltip');
    var idxAt = function (clientX) {
      var r = svgEl.getBoundingClientRect();
      return Math.max(0, Math.min(n - 1, Math.floor((clientX - r.left - padL) / bw)));
    };
    svgEl.style.cursor = 'pointer';
    svgEl.addEventListener('mousemove', function (ev) {
      var k = idxAt(ev.clientX);
      tip.innerHTML = '<div class="ts-tip-date">' + esc(dLabel(dates[k])) + '</div>' + days.n[k] + ' stocks rated<br>Q5−Q1, ' + HZ_LONG[state.h] +
        ': <b>' + esc(signed(days.q[state.h][k])) + '</b><br>IC <b>' + esc(num(days.ic[state.h][k], 3)) + '</b>';
      placeTip(tip, el, padL + (k + 0.5) * bw, 0);
    });
    svgEl.addEventListener('mouseleave', function () { tip.setAttribute('hidden', ''); });
    svgEl.addEventListener('click', function (ev) { setDay(idxAt(ev.clientX)); });
  }

  function tile(label, value, sub, tone) {
    return '<div class="ctc-tile' + (tone ? ' ctc-tile--' + tone : '') + '"><div class="ctc-tile__label">' + esc(label) + '</div>' +
      '<div class="ctc-tile__value">' + esc(value) + '</div><div class="ctc-tile__sub">' + sub + '</div></div>';
  }

  function renderDayTiles() {
    var i = state.di, h = state.h;
    var q = days.q[h][i], ic = days.ic[h][i], r = days.r1;
    var pending = q === null;
    $('day-tiles').innerHTML =
      tile('Stocks rated', String(days.n[i]), days.m[i] + ' matched to CRSP', '') +
      tile('Top − bottom quintile', pending ? 'pending' : signed(q), pending ? 'holding period not complete by Oct 30, 2026' : 'excess return over ' + HZ_LONG[h], pending ? '' : q > 0 ? 'pos' : 'neg') +
      tile('Rank correlation (IC)', pending ? 'pending' : num(ic, 3), 'P(up) vs. ' + HZ_LONG[h] + ' excess return', '') +
      tile('Bottom decile, that day', signed(r.bottom[i]), 'open to close; top decile ' + esc(signed(r.top[i])), '') +
      tile('All news stocks (U)', signed(r.U[i]), 'open to close; all stocks ' + esc(signed(r.EW[i])), '');
  }

  function dayRows() {
    var day = dayCache[dates[state.di]];
    if (!day) return [];
    var k = hi(state.h), f = state.filter.toLowerCase();
    var rows = day.rows.filter(function (r) {
      if (!state.unmatched && !r[1]) return false;
      if (!f) return true;
      return r[0].toLowerCase().indexOf(f) === 0 || r[15].toLowerCase().indexOf(f) >= 0;
    });
    var col = state.sortCol === null ? 2 + k : state.sortCol, dir = state.sortDir;
    rows.sort(function (a, b) {
      var va = a[col], vb = b[col];
      if (col === 0) return dir * (va < vb ? -1 : va > vb ? 1 : 0);
      if (va === null && vb === null) return a[0] < b[0] ? -1 : 1;
      if (va === null) return 1;
      if (vb === null) return -1;
      return va === vb ? (a[0] < b[0] ? -1 : 1) : dir * (va - vb);
    });
    return rows;
  }

  function renderStrip() {
    var day = dayCache[dates[state.di]];
    var el = $('strip');
    if (!day) { el.innerHTML = ''; return; }
    var k = hi(state.h);
    var width = Math.max(300, el.clientWidth || 640);
    var rowH = 26, padL = 44, padR = 10, padT = 6, padB = 22;
    var groups = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    var H = groups.length * rowH;
    var pmin = 100, pmax = 0;
    day.rows.forEach(function (r) { pmin = Math.min(pmin, r[2 + k]); pmax = Math.max(pmax, r[2 + k]); });
    var lo = Math.max(0, Math.floor((pmin - 3) / 5) * 5), hiP = Math.min(100, Math.ceil((pmax + 3) / 5) * 5);
    var plotW = width - padL - padR;
    var sx = function (p) { return padL + (p - lo) / (hiP - lo) * plotW; };
    var svg = '<svg class="ts-svg" width="' + width + '" height="' + (padT + H + padB) + '" role="img" aria-label="Stocks by probability and decile">';
    linTicks(lo, hiP, width < 520 ? 5 : 10).forEach(function (p) {
      svg += '<line class="ts-grid" x1="' + sx(p) + '" x2="' + sx(p) + '" y1="' + padT + '" y2="' + (padT + H) + '"/>' +
        '<text class="ts-tick" x="' + sx(p) + '" y="' + (padT + H + 15) + '" text-anchor="middle">' + p + '</text>';
    });
    if (50 >= lo && 50 <= hiP) svg += '<line class="ts-ref" x1="' + sx(50) + '" x2="' + sx(50) + '" y1="' + padT + '" y2="' + (padT + H) + '"/>';
    groups.forEach(function (g, gi) {
      if (gi % 2 === 0) svg += '<rect class="news-band" x="' + padL + '" y="' + (padT + gi * rowH) + '" width="' + plotW + '" height="' + rowH + '"/>';
      svg += '<text class="ts-tick" x="' + (padL - 8) + '" y="' + (padT + gi * rowH + rowH / 2 + 3.5) + '" text-anchor="end">' + (g ? 'D' + g : 'n/a') + '</text>';
    });
    /* dot plot: stocks with the same probability in the same decile stack vertically, centred on the row */
    var gOf = function (r) { return r[8 + k] === null ? 0 : Math.round(r[8 + k]); };
    var tot = {}, seen = {};
    day.rows.forEach(function (r) { var key = gOf(r) + ':' + r[2 + k]; tot[key] = (tot[key] || 0) + 1; });
    var dotR = width < 520 ? 3 : 3.6;
    day.rows.forEach(function (r, ri) {
      var g = gOf(r), gi = groups.indexOf(g), key = g + ':' + r[2 + k];
      var c = seen[key] = (seen[key] || 0) + 1, n = tot[key];
      var step = Math.min(2 * dotR + 0.6, (rowH - 2 * dotR - 2) / Math.max(1, n - 1));
      var cx = sx(r[2 + k]), cy = padT + gi * rowH + rowH / 2 + (c - 1 - (n - 1) / 2) * step;
      var isOpen = state.open === r[0];
      svg += '<circle class="news-dot' + (r[1] ? '' : ' news-dot--nm') + (isOpen ? ' is-open' : '') + '" data-r="' + ri + '" cx="' + cx.toFixed(1) +
        '" cy="' + cy.toFixed(1) + '" r="' + (isOpen ? dotR + 1.6 : dotR) + '" fill="' + (r[1] ? probFill(r[2 + k]) : 'transparent') + '"/>';
    });
    svg += '<text class="ts-tick" x="' + (padL + plotW) + '" y="' + (padT + H + 15) + '" text-anchor="end"></text>';
    svg += '</svg><div class="ts-tooltip sans" hidden></div>';
    el.innerHTML = svg;
    var tip = el.querySelector('.ts-tooltip');
    el.querySelectorAll('.news-dot').forEach(function (c) {
      var r = day.rows[+c.dataset.r];
      c.addEventListener('mouseenter', function () {
        tip.innerHTML = '<div class="ts-tip-date">' + esc(r[0]) + '</div>P(up), ' + HZ_LONG[state.h] + ': <b>' + r[2 + k] + '</b>' +
          (r[8 + k] === null ? '<br><span class="muted">not in CRSP</span>' : '<br>Decile ' + num(r[8 + k], r[8 + k] % 1 ? 1 : 0));
        placeTip(tip, el, +c.getAttribute('cx'), Math.max(0, +c.getAttribute('cy') - 50));
      });
      c.addEventListener('mouseleave', function () { tip.setAttribute('hidden', ''); });
      c.addEventListener('click', function () { openStock(r[0], true); });
    });
  }

  function renderDayTable() {
    var day = dayCache[dates[state.di]];
    if (!day) { $('day-table').innerHTML = '<p class="muted">Loading&hellip;</p>'; return; }
    var k = hi(state.h), rows = dayRows();
    var activeCol = state.sortCol === null ? 2 + k : state.sortCol;
    var arrow = function (col) { return col === activeCol ? (state.sortDir < 0 ? ' ↓' : ' ↑') : ''; };
    var th = function (label, col, cls) {
      return '<th class="' + (cls || '') + ' news-sort' + (col === activeCol ? ' is-sorted' : '') + '" data-col="' + col + '" tabindex="0" role="button">' + label + arrow(col) + '</th>';
    };
    var html = '<table class="rank-table news-table"><thead><tr>' + th('Ticker', 0) +
      HZ.map(function (h, j) { return th(h, 2 + j, 'num news-pcol' + (j === k ? ' is-h' : '')); }).join('') +
      th('Decile', 8 + k, 'num') + th('Articles', 14, 'num') + '</tr></thead><tbody>';
    var limit = state.showAll || state.filter ? rows.length : 30;
    if (state.open) { var oi = rows.findIndex(function (r) { return r[0] === state.open; }); if (oi >= limit) limit = oi + 1; }
    rows.slice(0, limit).forEach(function (r) {
      var open = state.open === r[0];
      html += '<tr class="news-row' + (open ? ' is-open' : '') + (r[1] ? '' : ' news-nm') + '" data-t="' + esc(r[0]) + '" tabindex="0" aria-expanded="' + open + '">' +
        '<td class="tick">' + esc(r[0]) + '</td>' +
        HZ.map(function (h, j) {
          return '<td class="num news-p' + (j === k ? ' is-h' : '') + '" style="background:' + probFill(r[2 + j]) + '">' + r[2 + j] + '</td>';
        }).join('') +
        '<td class="num">' + (r[8 + k] === null ? '<span class="muted">—</span>' : decBadge(r[8 + k])) + '</td>' +
        '<td class="num">' + r[14] + '</td></tr>';
      if (open) html += '<tr class="news-detail"><td colspan="9">' + detailHTML(r, day) + '</td></tr>';
    });
    if (!rows.length) html += '<tr><td colspan="9" class="muted">No stocks match the filter.</td></tr>';
    $('day-table').innerHTML = html + '</tbody></table>' + (limit < rows.length
      ? '<p class="sans news-more"><button type="button" class="news-more__btn" id="day-more">Show all ' + rows.length + ' stocks</button></p>'
      : state.showAll && rows.length > 30 ? '<p class="sans news-more"><button type="button" class="news-more__btn" id="day-more">Show fewer</button></p>' : '');
    if ($('day-more')) $('day-more').addEventListener('click', function () { state.showAll = !state.showAll; renderDayTable(); });
    $('day-count').textContent = rows.length + ' of ' + day.rows.length + ' stocks';
    $('day-table').querySelectorAll('.news-row').forEach(function (tr) {
      var act = function () { openStock(tr.dataset.t === state.open ? null : tr.dataset.t, false); };
      tr.addEventListener('click', function (ev) { if (ev.target.closest('a')) return; act(); });
      tr.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); act(); } });
    });
    $('day-table').querySelectorAll('.news-sort').forEach(function (thEl) {
      var act = function () {
        var col = +thEl.dataset.col;
        if (col === activeCol) state.sortDir = -state.sortDir;
        else { state.sortCol = col; state.sortDir = col === 0 ? 1 : -1; }
        renderDayTable();
      };
      thEl.addEventListener('click', act);
      thEl.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); act(); } });
    });
    var lk = $('day-table').querySelector('[data-lookup]');
    if (lk) lk.addEventListener('click', function (ev) { ev.preventDefault(); lookup(lk.dataset.lookup, true); });
  }

  function decBadge(d) {
    var t = (d - 5.5) / 4.5;
    return '<span class="news-dec" style="background:' + mix(t >= 0 ? '#2a78d6' : '#e34948', Math.abs(t)) + '">' + num(d, d % 1 ? 1 : 0) + '</span>';
  }

  function detailHTML(r, day) {
    var stories = r[16].map(function (id) {
      var short = id.replace(/^urn:newsml:reuters\.com:\d+:/, '');
      var t = day.stories[id] || '';
      return '<li><code>' + esc(short) + '</code> <span class="muted">' + esc(t ? dShort(t.slice(0, 10)) + ' ' + t.slice(11) + ' ET' : '') + '</span></li>';
    }).join('');
    var decs = HZ.map(function (h, j) {
      return '<span class="news-mini"><span class="muted">' + h + '</span> ' + (r[8 + j] === null ? '—' : 'D' + num(r[8 + j], r[8 + j] % 1 ? 1 : 0)) + '</span>';
    }).join('');
    return '<div class="news-detail__body">' +
      '<p class="news-reason">&ldquo;' + esc(r[15]) + '&rdquo;</p>' +
      '<div class="news-detail__meta sans"><div><span class="ctl__label">Decile by horizon</span><div class="news-minis">' + decs + '</div></div>' +
      '<div><span class="ctl__label">Reuters stories read (' + r[16].length + ')</span><ul class="news-stories">' + stories + '</ul></div></div>' +
      '<p class="sans news-detail__foot">' + (r[1] ? '' : '<span class="muted">Ticker not matched to a CRSP common stock; excluded from portfolios. </span>') +
      '<a href="#stock" data-lookup="' + esc(r[0]) + '">Every day o3 rated ' + esc(r[0]) + ' &rarr;</a></p></div>';
  }

  function openStock(t, scroll) {
    state.open = t;
    writeHash();
    renderStrip();
    renderDayTable();
    if (t && scroll) {
      var tr = $('day-table').querySelector('.news-row.is-open');
      if (tr) tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function renderDay() {
    var d = dates[state.di];
    $('day-date').value = d;
    $('day-prev').disabled = state.di === 0;
    $('day-next').disabled = state.di === dates.length - 1;
    $('strip-h').innerHTML = 'The ranking on ' + esc(dLabel(d)) + ', ' + HZ_LONG[state.h];
    renderTimeline();
    renderDayTiles();
    writeHash();
    var loadFor = d;
    (dayCache[d] ? Promise.resolve() : getJSON('d/' + d + '.json').then(function (o) { dayCache[d] = o; }))
      .then(function () {
        if (dates[state.di] !== loadFor) return;
        if (state.open && !dayCache[d].rows.some(function (r) { return r[0] === state.open; })) state.open = null;
        renderStrip();
        renderDayTable();
        if (state.open) {
          var tr = $('day-table').querySelector('.news-row.is-open');
          if (tr && pendingScroll) { tr.scrollIntoView({ block: 'center' }); }
        }
        pendingScroll = false;
        prefetch(state.di + 1); prefetch(state.di - 1);
      })
      .catch(function (e) { $('day-table').innerHTML = '<p class="muted">Failed to load: ' + esc(e.message) + '</p>'; });
  }
  var pendingScroll = false;
  function prefetch(i) {
    if (i < 0 || i >= dates.length || dayCache[dates[i]]) return;
    getJSON('d/' + dates[i] + '.json').then(function (o) { dayCache[dates[i]] = o; }).catch(function () {});
  }
  function setDay(i) {
    state.di = Math.max(0, Math.min(dates.length - 1, i));
    renderDay();
  }

  /* ---------- Look up a stock ---------- */

  function lookup(t, scroll) {
    t = (t || '').trim().toUpperCase();
    state.q = t;
    $('stock-q').value = t;
    writeHash();
    if (scroll) $('stock').scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!t) { renderStockEmpty(); return; }
    var L = t[0];
    (letterCache[L] ? Promise.resolve() : getJSON('t/' + L + '.json').then(function (o) { letterCache[L] = o; }).catch(function () { letterCache[L] = {}; }))
      .then(function () { if (state.q === t) renderStock(); });
  }

  function renderStockEmpty() {
    $('stock-view').innerHTML = '<p class="muted sans">Type a ticker. The most-covered names are ' +
      tickers.slice(0, 10).map(function (x) { return '<a href="#stock" data-q="' + esc(x[0]) + '">' + esc(x[0]) + '</a>'; }).join(', ') + '.</p>';
    bindQ();
  }
  function bindQ() {
    $('stock-view').querySelectorAll('[data-q]').forEach(function (a) {
      a.addEventListener('click', function (ev) { ev.preventDefault(); lookup(a.dataset.q, false); });
    });
  }

  function renderStock() {
    var t = state.q, list = (letterCache[t[0]] || {})[t];
    if (!list) {
      var near = tickers.filter(function (x) { return x[0].indexOf(t) === 0; }).slice(0, 8);
      $('stock-view').innerHTML = '<p class="sans">o3 was never asked about <strong>' + esc(t) + '</strong>.' +
        (near.length ? ' Did you mean ' + near.map(function (x) { return '<a href="#stock" data-q="' + esc(x[0]) + '">' + esc(x[0]) + '</a>'; }).join(', ') + '?' : '') + '</p>';
      bindQ();
      return;
    }
    var first = dates[list[0][0]], last = dates[list[list.length - 1][0]];
    var mean = function (j) { return list.reduce(function (s, r) { return s + r[j]; }, 0) / list.length; };
    var d1 = list.filter(function (r) { return r[7] !== null && r[7] <= 1.5; }).length;
    var d10 = list.filter(function (r) { return r[7] !== null && r[7] >= 9.5; }).length;
    var head = '<p class="sans news-stock-head"><span class="stock-title"><span class="tick">' + esc(t) + '</span></span> rated on <strong>' + list.length +
      '</strong> decision day' + (list.length === 1 ? '' : 's') + ', ' + esc(dLabel(first)) + (list.length > 1 ? ' to ' + esc(dLabel(last)) : '') +
      '. Mean P(up): ' + HZ.map(function (h, j) { return h + ' ' + num(mean(1 + j), 0); }).join(' · ') +
      '. In the bottom one-day decile ' + d1 + ' time' + (d1 === 1 ? '' : 's') + ', the top ' + d10 + '.</p>';
    $('stock-view').innerHTML = head + '<div id="stock-chart" class="ts-chart"></div>' +
      '<div class="table-scroll news-stock-table" id="stock-table"></div>';
    var xs = list.map(function (r) { return xDate(dates[r[0]]); });
    var shown = HZ.filter(function (h) { return state.stockHz[h]; });
    if (shown.length) {
      drawLines($('stock-chart'), shown.map(function (h) {
        var j = hi(h);
        return { label: HZ_LONG[h], short: h, color: HZ_COLOR[h], xs: xs, values: list.map(function (r) { return r[1 + j]; }), di: list.map(function (r) { return r[0]; }), width: 1.75 };
      }), {
        height: 220, dots: list.length <= 120, dotR: 2.5, refLines: [{ y: 50 }],
        xRange: list.length < 3 ? [xs[0] - 0.08, xs[xs.length - 1] + 0.08] : null,
        yFmt: function (v) { return num(v, 0); },
        tipTitle: function (s, i) { return dLabel(dates[s.di[i]]) + ' · P(up)'; },
        ariaLabel: 'o3 probability of a rise over time for ' + t,
        onClick: function (s, i) { goDay(s.di[i], t); }
      });
    } else {
      $('stock-chart').innerHTML = '<p class="muted">Select at least one horizon.</p>';
    }
    var html = '<table class="rank-table news-table"><thead><tr><th>Decision day</th>' + HZ.map(function (h) { return '<th class="num news-pcol">' + h + '</th>'; }).join('') +
      '<th class="num">1d decile</th><th class="num">Day Q5−Q1, 1d</th></tr></thead><tbody>';
    list.slice().reverse().forEach(function (r) {
      html += '<tr class="news-row" data-di="' + r[0] + '" tabindex="0"><td class="nowrap"><a href="#day">' + esc(dates[r[0]]) + '</a></td>' +
        HZ.map(function (h, j) { return '<td class="num news-p" style="background:' + probFill(r[1 + j]) + '">' + r[1 + j] + '</td>'; }).join('') +
        '<td class="num">' + (r[7] === null ? '<span class="muted">—</span>' : decBadge(r[7])) + '</td>' +
        '<td class="num nowrap">' + esc(signed(days.q['1d'][r[0]])) + '</td></tr>';
    });
    $('stock-table').innerHTML = html + '</tbody></table>';
    $('stock-table').querySelectorAll('.news-row').forEach(function (tr) {
      var act = function (ev) { if (ev) ev.preventDefault(); goDay(+tr.dataset.di, t); };
      tr.addEventListener('click', act);
      tr.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') act(ev); });
    });
  }

  function goDay(i, t) {
    state.open = t;
    state.filter = '';
    $('day-filter').value = '';
    pendingScroll = true;
    setDay(i);
    $('day').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- The main tests ---------- */

  function renderTests() {
    var mt = unpack(tables.main_tests), sn = unpack(tables.size_neutral_ic);
    var get = function (h, stat) { return mt.filter(function (r) { return r.horizon === h && r.stat === stat; })[0]; };
    var getS = function (h) { return sn.filter(function (r) { return r.horizon === h; })[0]; };
    drawBars($('ic-chart'), HZ.map(function (h) { return HZ_LONG[h]; }), [
      { label: 'Mean daily IC', color: '#2a78d6', values: HZ.map(function (h) { return get(h, 'ic').mean; }) },
      { label: 'IC, size removed', color: '#8a837d', values: HZ.map(function (h) { return getS(h).ic_size_neutral; }) }
    ], {
      height: 200, ariaLabel: 'Mean daily IC by horizon, with and without size',
      yFmt: function (v, tip) { return num(v, tip ? 3 : 2); },
      tipTitle: function (i) { return HZ_LONG[HZ[i]] + ' · ' + get(HZ[i], 'ic').days + ' days'; },
      tipExtra: function (si, i) { return si === 0 ? '(t = ' + num(get(HZ[i], 'ic').t, 1) + ')' : ''; }
    });
    var html = '<table class="rank-table"><thead><tr><th>Horizon</th><th class="num">Days</th><th class="num">IC</th><th class="num">t</th><th class="num">p (Holm)</th>' +
      '<th class="num">Q5−Q1</th><th class="num">t</th><th class="num">p (Holm)</th><th class="num">IC, size-neutral</th><th class="num">corr(P, size)</th></tr></thead><tbody>';
    HZ.forEach(function (h) {
      var a = get(h, 'ic'), b = get(h, 'q5q1'), s = getS(h);
      var p = function (v) { return v < 0.001 ? '&lt;0.001' : num(v, 3); };
      html += '<tr><td class="nowrap"><span class="ts-sw" style="background:' + HZ_COLOR[h] + '"></span>' + HZ_LONG[h] + '</td><td class="num">' + a.days + '</td>' +
        '<td class="num">' + num(a.mean, 3) + '</td><td class="num">' + num(a.t, 1) + '</td><td class="num">' + p(a.p_holm) + '</td>' +
        '<td class="num">' + pct(b.mean, 2) + '</td><td class="num">' + num(b.t, 1) + '</td><td class="num">' + p(b.p_holm) + '</td>' +
        '<td class="num">' + num(s.ic_size_neutral, 3) + '</td><td class="num">' + num(s.corr_prob_size, 2) + '</td></tr>';
    });
    $('tests-wrap').innerHTML = html + '</tbody></table><p class="data-finenote sans muted">IC: daily cross-sectional Spearman correlation of P(up) with the excess return from the open of t over the horizon, averaged over days. Q5−Q1: top-minus-bottom quintile excess return over the whole holding period. Newey–West t-statistics with h lags; one-sided p-values, Holm-adjusted across the six horizons. Long horizons overlap almost completely, so their t-statistics overstate the evidence.</p>';
  }

  /* ---------- Event-time groups ---------- */

  function renderEvent() {
    var t = unpack(tables[state.evSort + '_event_time']).filter(function (r) { return r.horizon === state.evH && r.variant === state.evVar; });
    var g = state.evSort === 'decile' ? 10 : 5, L = state.evSort === 'decile' ? 'D' : 'Q';
    var by = {};
    t.forEach(function (r) { by[r.portfolio] = r; });
    var cats = [], vals = [], ts = [];
    for (var i = 1; i <= g; i++) { cats.push(L + i); vals.push(by['T' + i] ? by['T' + i].mean_excess : null); ts.push(by['T' + i] ? by['T' + i].t : null); }
    cats.push('U'); vals.push(by.U ? by.U.mean_excess : null); ts.push(by.U ? by.U.t : null);
    var sub = cats.map(function (c, k) { return k === 0 ? 'least likely' : k === g - 1 ? 'most likely' : k === g ? 'all rated' : ''; });
    drawBars($('ev-chart'), cats, [{ label: 'Mean excess return', color: '#2a78d6', values: vals }], {
      height: 230, catSub: sub, ariaLabel: 'Mean excess return by group',
      yFmt: function (v, tip) { return v === null ? '—' : num(v * 100, tip ? 2 : (Math.abs(hiAbs(vals)) < 0.02 ? 2 : 1)) + '%'; },
      tipTitle: function (i) { return cats[i] + ', ' + HZ_LONG[state.evH]; },
      tipExtra: function (si, i) { return ts[i] === null ? '' : '(t = ' + num(ts[i], 1) + ')'; }
    });
    /* color the bottom group bar differently? keep one hue: identity is the group, sign is position */
    var spreads = [['top-bottom', 'Top − bottom'], ['U-bottom', 'U − bottom'], ['top-U', 'Top − U']];
    var n = t[0] ? t[0].days : '';
    $('ev-spreads').innerHTML = '<table class="rank-table"><thead><tr><th>Spread, ' + HZ_LONG[state.evH] + ', ' + (state.evVar === 'raw' ? 'all stocks' : 'within size terciles') +
      '</th><th class="num">Mean</th><th class="num">t</th></tr></thead><tbody>' + spreads.map(function (s) {
        var r = by[s[0]];
        return r ? '<tr><td>' + s[1] + '</td><td class="num">' + pct(r.mean_excess, 2) + '</td><td class="num">' + num(r.t, 1) + '</td></tr>' : '';
      }).join('') + '</tbody></table><p class="data-finenote sans muted">' + n + ' decision days with a complete holding period. Excess return over the whole holding period, against the equal-weighted return of CRSP common stocks priced at $5 or more; Newey–West t with h lags. U = every stock o3 rated that day.</p>';
  }
  function hiAbs(a) { return a.reduce(function (m, v) { return v === null ? m : Math.max(m, Math.abs(v)); }, 0); }

  /* ---------- Calendar-time books ---------- */

  function loadCal(sort) {
    return calCache[sort] ? Promise.resolve(calCache[sort]) : getJSON('c/' + sort + '.json').then(function (o) { calCache[sort] = o; return o; });
  }
  var LS_LABEL = { 'top-bottom': 'Top − bottom', 'U-bottom': 'U − bottom', 'top-U': 'Top − U', 'top-EW': 'Top − all stocks', 'U-EW': 'U − all stocks' };
  var LO_LABEL = { 'long-top': 'Top group', 'long-bottom': 'Bottom group', 'long-U': 'News universe U', 'long-EW': 'All stocks, EW' };

  function renderCal() {
    loadCal(state.calSort).then(function (c) {
      var b = c[state.calH][state.calVar];
      var xs = c.dates.map(xDate);
      var g = state.calSort === 'decile' ? 'decile' : 'quintile';
      var yFmt = function (v, tip) { var r = (v - 1) * 100; return (r > 0 ? '+' : '') + num(r, tip ? 1 : 0) + '%'; };
      var tipT = function (s, i) { return dLabel(c.dates[i]); };
      var marks = [{ x: xDate(manifest.release), label: 'o3 released' }];
      var ls = LS_KEYS.filter(function (k) { return state.ls[k]; }).map(function (k) {
        return { label: LS_LABEL[k], short: LS_LABEL[k], color: LS_COLOR[k], xs: xs, values: b[k] };
      });
      if (ls.length) {
        drawLines($('cal-ls-chart'), ls, { height: 260, log: true, refLines: [{ y: 1 }], xLines: marks, yFmt: yFmt, tipTitle: tipT, ariaLabel: 'Cumulative return of long-short books, log scale' });
      } else {
        $('cal-ls-chart').innerHTML = '<p class="muted">Select at least one book.</p>';
      }
      drawLines($('cal-lo-chart'), ['long-top', 'long-U', 'long-EW', 'long-bottom'].map(function (k) {
        return { label: LO_LABEL[k].replace('group', g), short: LO_LABEL[k].replace(' group', '').replace('News universe ', ''), color: BOOK_COLOR[k], xs: xs, values: b[k], dash: k === 'long-EW' ? '5 3' : null };
      }), { height: 240, log: true, refLines: [{ y: 1 }], xLines: marks, yFmt: yFmt, tipTitle: tipT, ariaLabel: 'Cumulative return of long-only books, log scale' });

      var sm = unpack(tables[state.calSort + '_calendar_summary']).filter(function (r) { return r.horizon === state.calH && r.variant === state.calVar; });
      var order = ['top-bottom', 'U-bottom', 'top-U', 'top-EW', 'U-EW', 'long-top', 'long-U', 'long-EW', 'long-bottom'];
      sm.sort(function (a, b2) { return order.indexOf(a.portfolio) - order.indexOf(b2.portfolio); });
      $('cal-table').innerHTML = '<table class="rank-table"><thead><tr><th>Book, ' + HZ_LONG[state.calH] + '</th><th class="num">Mean p.a.</th><th class="num">Compounded</th><th class="num">Volatility</th>' +
        '<th class="num">Sharpe</th><th class="num">Max drawdown</th><th class="num">t</th></tr></thead><tbody>' + sm.map(function (r) {
          var lab = LS_LABEL[r.portfolio] || LO_LABEL[r.portfolio].replace('group', g) + ' (long only)';
          var col = LS_COLOR[r.portfolio] || BOOK_COLOR[r.portfolio];
          return '<tr><td class="nowrap"><span class="ts-sw" style="background:' + col + '"></span>' + esc(lab) + '</td><td class="num">' + pct(r.sharpe * r.ann_vol, 1) + '</td><td class="num">' + pct(r.ann_ret, 1) + '</td><td class="num">' + pct(r.ann_vol, 1) +
            '</td><td class="num">' + num(r.sharpe, 2) + '</td><td class="num">' + pct(r.max_dd, 1) + '</td><td class="num">' + num(r.t_nw5, 1) + '</td></tr>';
        }).join('') + '</tbody></table><p class="data-finenote sans muted">Mean p.a.: mean daily return × 252, as in the paper. Compounded: the book’s annual growth rate. Volatility: daily × √252. t: Newey–West, 5 lags, on the mean. Before trading costs; the one-day book trades both legs at the open and the close every day.</p>';
      renderAlphas();
    }).catch(function (e) { $('cal-ls-chart').innerHTML = '<p class="muted">Failed to load: ' + esc(e.message) + '</p>'; });
  }

  function renderAlphas() {
    var fa = unpack(tables.factor_alphas).filter(function (r) { return r.sort === state.calSort && r.variant === state.calVar; });
    var get = function (h, p) { return fa.filter(function (r) { return r.horizon === h && r.portfolio === p; })[0]; };
    var html = '<table class="rank-table news-fa"><thead><tr><th>Top − bottom</th><th class="num">Mean</th><th class="num">Alpha</th><th class="num">t</th>' +
      '<th class="num">Alpha, + NEWS</th><th class="num">t</th><th class="num">NEWS beta</th><th class="num">R²</th><th class="num">U − all, alpha</th></tr></thead><tbody>';
    HZ.forEach(function (h) {
      var r = get(h, 'top-bottom'), u = get(h, 'U-EW');
      if (!r) return;
      html += '<tr' + (h === state.calH ? ' class="news-hl"' : '') + '><td class="nowrap"><span class="ts-sw" style="background:' + HZ_COLOR[h] + '"></span>' + HZ_LONG[h] + '</td>' +
        '<td class="num">' + pct(r.mean_pa, 0) + '</td><td class="num"><b>' + pct(r.alpha_pa, 0) + '</b></td><td class="num">' + num(r.t_alpha, 1) + '</td>' +
        '<td class="num">' + pct(r.alpha7_pa, 0) + '</td><td class="num">' + num(r.t_alpha7, 1) + '</td><td class="num">' + num(r.b_news, 2) + '</td>' +
        '<td class="num">' + num(r.r2, 2) + '</td><td class="num nowrap">' + (u ? pct(u.alpha_pa, 0) + ' <span class="muted">(' + num(u.t_alpha, 1) + ')</span>' : '—') + '</td></tr>';
    });
    $('fa-table').innerHTML = html + '</tbody></table><p class="data-finenote sans muted">' + (state.calSort === 'decile' ? 'Deciles' : 'Quintiles') + ', ' +
      (state.calVar === 'raw' ? 'all stocks' : 'formed within size terciles') + '. Means and alphas in % a year (daily × 252), before costs; Newey–West t with 5 lags. ' +
      'The books are self-financing, so no risk-free rate is subtracted. NEWS = the daily return of U minus all stocks at the same holding period; books load negatively on it because their short leg holds the news stocks that fall. Daily returns August 1, 2024 to September 30, 2026.</p>';
  }

  function buildLsPicker() {
    $('cal-ls').innerHTML = LS_KEYS.map(function (k) {
      return '<label><input type="checkbox" name="cal-ls" value="' + k + '"' + (state.ls[k] ? ' checked' : '') + '> <span class="ts-sw" style="background:' + LS_COLOR[k] + '"></span>' + LS_LABEL[k] + '</label>';
    }).join('');
    document.querySelectorAll('input[name=cal-ls]').forEach(function (c) {
      c.addEventListener('change', function () { state.ls[this.value] = this.checked; renderCal(); });
    });
  }

  /* ---------- IC over time ---------- */

  function renderRolling() {
    var v = days.ic[state.rollH], w = state.rollW;
    var xs = [], vals = [], ds = [];
    for (var i = 0; i < dates.length; i++) {
      var s = 0, n = 0;
      for (var j = Math.max(0, i - w + 1); j <= i; j++) if (v[j] !== null) { s += v[j]; n++; }
      if (i >= w - 1 && v[i] !== null && n >= w * 0.8) { xs.push(xDate(dates[i])); vals.push(s / n); ds.push(dates[i]); }
    }
    var mean = (function () { var s = 0, n = 0; v.forEach(function (x) { if (x !== null) { s += x; n++; } }); return s / n; })();
    drawLines($('roll-chart'), [{ label: 'Trailing ' + w + '-day mean IC, ' + HZ_LONG[state.rollH], short: 'IC ' + state.rollH, color: HZ_COLOR[state.rollH], xs: xs, values: vals }], {
      height: 220, refLines: [{ y: 0 }, { y: mean, label: 'full-sample mean ' + num(mean, 3) }],
      xBands: [{ from: xDate(manifest.lseg_start), to: xDate('2026-09-17'), label: 'LSEG summer' }],
      xLines: [{ x: xDate(manifest.release), label: 'o3 released' }],
      xRange: [xDate(dates[0]), xDate(dates[dates.length - 1])],
      yFmt: function (x, tip) { return num(x, tip ? 3 : 2); },
      tipTitle: function (s, i) { return 'Window ending ' + dLabel(ds[i]); }, ariaLabel: 'Rolling mean IC'
    });
    var pre = [], post = [];
    v.forEach(function (x, k) { if (x === null) return; (dates[k] < manifest.release ? pre : post).push(x); });
    var m = function (a) { return a.reduce(function (s, x) { return s + x; }, 0) / a.length; };
    $('roll-note').innerHTML = HZ_LONG[state.rollH] + ': mean daily IC ' + num(m(pre), 3) + ' over ' + pre.length + ' days before o3&rsquo;s release and ' + num(m(post), 3) +
      ' over ' + post.length + ' days after. <span class="muted">Long-horizon windows end ' + HZ_LONG[state.rollH] + ' before October 30, 2026, when the returns run out.</span>';
  }

  /* ---------- Why the bottom decile works ---------- */

  function renderWhy() {
    /* return legs: grid rows 3.. are legs; columns: leg, D1 %, D10 %, D1 t, D10 t */
    var g = tables.why_path.slice(3);
    var LEG = { news_day: 'News day', overnight: 'Overnight', d0: 'Decision day', d1_4: 'Days t+1 to t+4', d5_20: 'Days t+5 to t+20' };
    var LEG_SUB = { news_day: 'close t−2 → t−1', overnight: 'close t−1 → open t', d0: 'open → close t', d1_4: '', d5_20: '' };
    drawBars($('why-path'), g.map(function (r) { return LEG[r[0]]; }), [
      { label: 'D1 − U (bottom decile)', color: '#eb6834', values: g.map(function (r) { return r[1] / 100; }) },
      { label: 'D10 − U (top decile)', color: '#2a78d6', values: g.map(function (r) { return r[2] / 100; }) }
    ], {
      height: 220, catSub: g.map(function (r) { return LEG_SUB[r[0]]; }), ariaLabel: 'Return legs around the decision day, in excess of U',
      yFmt: function (v, tip) { return num(v * 100, tip ? 2 : 1) + '%'; },
      tipTitle: function (i) { return LEG[g[i][0]] + (LEG_SUB[g[i][0]] ? ' · ' + LEG_SUB[g[i][0]] : ''); },
      tipExtra: function (si, i) { return '(t = ' + num(g[i][3 + si], 1) + ')'; }
    });

    var CAT = {
      'earnings miss / guidance cut': 'Earnings miss or guidance cut', 'offering / dilution / financing': 'Share offering, dilution, financing',
      'other': 'Other', 'macro / tariffs / sector': 'Macro, tariffs, sector', 'legal / regulatory / probe': 'Legal, regulatory, probe',
      'deal / m&a': 'Deal or M&A', 'drug / trial / fda setback': 'Drug, trial or FDA setback', 'downgrade / price-target cut': 'Downgrade or price-target cut',
      'bankruptcy / distress / delisting': 'Bankruptcy, distress, delisting', 'management / layoffs': 'Management, layoffs'
    };
    var rs = unpack(tables.why_reasons);
    var mx = 0;
    rs.forEach(function (r) { mx = Math.max(mx, r['D1 share'], r['D2-D9 share'], r['D10 share']); });
    var bar = function (v, color) {
      return '<span class="news-bar"><span style="width:' + (100 * v / mx).toFixed(1) + '%;background:' + color + '"></span></span><span class="news-barv">' + pct(v, 0) + '</span>';
    };
    $('why-reasons').innerHTML = '<table class="rank-table news-reasons"><thead><tr><th>News category</th><th>Bottom decile (D1)</th><th>Middle (D2–D9)</th><th>Top decile (D10)</th></tr></thead><tbody>' +
      rs.map(function (r) {
        return '<tr><td>' + esc(CAT[r.category] || r.category) + '</td><td>' + bar(r['D1 share'], '#eb6834') + '</td><td>' + bar(r['D2-D9 share'], '#8a837d') +
          '</td><td>' + bar(r['D10 share'], '#2a78d6') + '</td></tr>';
      }).join('') + '</tbody></table>';

    var pf = unpack(tables.why_profile), P = {};
    pf.forEach(function (r) { P[r.grp] = r; });
    var cols = ['D1', 'D2-D9', 'D10', 'U (all rated)'];
    var rowsP = [
      ['Typical market cap', function (r) { return '$' + num(Math.exp(r.logcap) / 1e6, 1) + 'bn'; }],
      ['Share priced below $5', function (r) { return pct(r.price_lt5, 0); }],
      ['Daily volatility (21 days)', function (r) { return pct(r.vol21, 1); }],
      ['Daily turnover (21 days)', function (r) { return pct(r.turn21, 1); }],
      ['Articles per stock', function (r) { return num(r.n_art, 1); }],
      ['Articles published after the close', function (r) { return pct(r.after_close, 0); }],
      ['Mean P(up), 1 day', function (r) { return num(r.p_1d, 0); }],
      ['Mean P(up), 1 year', function (r) { return num(r.p_1y, 0); }]
    ];
    $('why-profile').innerHTML = '<table class="rank-table"><thead><tr><th>Characteristic at t−1</th>' + cols.map(function (c) { return '<th class="num">' + esc(c.replace('U (all rated)', 'U')) + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rowsP.map(function (rw) {
        return '<tr><td>' + rw[0] + '</td>' + cols.map(function (c) { return '<td class="num">' + esc(rw[1](P[c])) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table><p class="data-finenote sans muted">Typical market cap is the exponential of the mean log market cap. Deciles of the one-day probability.</p>';

    var sp = unpack(tables.why_splits);
    var maxA = 0;
    sp.forEach(function (r) { maxA = Math.max(maxA, Math.abs(r['D1-U %'])); });
    $('why-splits').innerHTML = '<table class="heat-table ctc-heat news-splits"><thead><tr><th class="heat-corner"><span class="heat-axis">Subgroup</span></th><th class="num">Share of D1</th>' +
      '<th>D1 − U, open to close</th><th class="num">t</th><th class="num">D10 − U</th></tr></thead><tbody>' + sp.map(function (r) {
        return '<tr><th scope="row">' + esc(r.split.charAt(0).toUpperCase() + r.split.slice(1)) + '</th><td class="num ctc-n">' + pct(r.share_of_D1, 0) + '</td>' +
          '<td class="heat-cell" style="background:' + divFill(r['D1-U %'], maxA) + '">' + num(r['D1-U %'], 2) + '%</td><td class="num ctc-n">' + num(r['D1-U t'], 1) +
          '</td><td class="num ctc-n">' + num(r['D10-U %'], 2) + '% <span class="muted">(' + num(r['D10-U t'], 1) + ')</span></td></tr>';
      }).join('') + '</tbody></table><p class="data-finenote sans muted">Deciles formed on all rated stocks; D1 minus U within each subgroup, open to close on the decision day. The loss concentrates in small and low-priced stocks and is there before and after o3&rsquo;s release.</p>';

    var tr = unpack(tables.why_tradable);
    var fm = tables.why_fm;
    var fmRows = fm.slice(3);
    var html = '<table class="rank-table"><thead><tr><th>Deciles re-formed among</th><th class="num">Stocks / day</th><th class="num">D1 − U</th><th class="num">t</th><th class="num">D10 − U</th><th class="num">t</th></tr></thead><tbody>' +
      tr.map(function (r) {
        return '<tr><td>' + esc(r.subset.replace('>=', '≥').replace('>', '>')) + '</td><td class="num">' + num(r.stocks_per_day, 0) + '</td><td class="num">' + num(r['D1-U %'], 2) + '%</td><td class="num">' + num(r['D1-U t'], 1) +
          '</td><td class="num">' + num(r['D10-U %'], 2) + '%</td><td class="num">' + num(r['D10-U t'], 1) + '</td></tr>';
      }).join('') + '</tbody></table>';
    var FM = { const: 'Constant', D1: 'D1 dummy', D10: 'D10 dummy', news_day: 'News-day return', overnight: 'Overnight gap', logcap: 'Log size', logprice: 'Log price', ret21: '21-day return', vol21: 'Volatility', turn21: 'Turnover', n_art: 'Articles', after_close: 'Share after the close' };
    html += '<table class="rank-table news-fm"><thead><tr><th>Fama–MacBeth, coefficient %</th><th class="num">Decision day</th><th class="num">t</th><th class="num">+ controls</th><th class="num">t</th>' +
      '<th class="num">Days t+1–t+4</th><th class="num">t</th><th class="num">+ controls</th><th class="num">t</th></tr></thead><tbody>' +
      fmRows.map(function (r) {
        return '<tr><td>' + esc(FM[r[0]] || r[0]) + '</td>' + [1, 2, 3, 4, 5, 6, 7, 8].map(function (j) {
          var v = r[j];
          if (v === null || v === '' || v === undefined) return '<td class="num muted">—</td>';
          return '<td class="num">' + (j % 2 ? num(v * 100, 2) : num(v, 1)) + '</td>';
        }).join('') + '</tr>';
      }).join('') + '</tbody></table><p class="data-finenote sans muted">Controls are standardised. Controlling for the gap, size, price, past return, volatility, turnover and the news itself lowers the D1 coefficient on the decision day from −0.47% to −0.29% (t = −3.5).</p>';
    $('why-more').innerHTML = html;
  }

  /* ---------- wiring ---------- */

  function renderAll() {
    renderDay();
    renderTests();
    renderEvent();
    renderCal();
    renderRolling();
    renderWhy();
  }

  function init() {
    Promise.all([getJSON('manifest.json'), getJSON('days.json'), getJSON('tables.json'), getJSON('tickers.json')])
      .then(function (res) {
        manifest = res[0]; days = res[1]; tables = res[2]; tickers = res[3];
        dates = manifest.dates;
        dates.forEach(function (d, i) { dateIdx[d] = i; });
        state.di = dates.length - 1;
        if (readHash() && state.open) pendingScroll = true;

        hRadios('h-radios', 'h', state.h);
        hRadios('ev-h', 'ev-h', state.evH);
        hRadios('cal-h-radios', 'cal-h', state.calH);
        hRadios('roll-h', 'roll-h', state.rollH);
        $('stock-hz').innerHTML = HZ.map(function (h) {
          return '<label><input type="checkbox" name="stock-hz" value="' + h + '"' + (state.stockHz[h] ? ' checked' : '') + '> <span class="ts-sw" style="background:' + HZ_COLOR[h] + '"></span>' + HZ_LONG[h] + '</label>';
        }).join('');
        $('ticker-list').innerHTML = tickers.slice(0, 1500).map(function (t) { return '<option value="' + esc(t[0]) + '">'; }).join('');
        $('day-date').min = dates[0];
        $('day-date').max = dates[dates.length - 1];
        buildLsPicker();

        onRadio('h', function (v) { state.h = v; state.sortCol = null; state.sortDir = -1; renderDay(); });
        onRadio('ev-h', function (v) { state.evH = v; renderEvent(); });
        onRadio('ev-sort', function (v) { state.evSort = v; renderEvent(); });
        onRadio('ev-var', function (v) { state.evVar = v; renderEvent(); });
        onRadio('cal-h', function (v) { state.calH = v; renderCal(); });
        onRadio('cal-sort', function (v) { state.calSort = v; renderCal(); });
        onRadio('cal-var', function (v) { state.calVar = v; renderCal(); });
        onRadio('roll-h', function (v) { state.rollH = v; renderRolling(); });
        onRadio('roll-w', function (v) { state.rollW = +v; renderRolling(); });
        document.querySelectorAll('input[name=stock-hz]').forEach(function (c) {
          c.addEventListener('change', function () { state.stockHz[this.value] = this.checked; if (state.q) renderStock(); });
        });
        $('day-prev').addEventListener('click', function () { setDay(state.di - 1); });
        $('day-next').addEventListener('click', function () { setDay(state.di + 1); });
        $('day-date').addEventListener('change', function () {
          var v = this.value;
          if (!v) return;
          var i = dates.findIndex(function (d) { return d >= v; });
          setDay(i < 0 ? dates.length - 1 : i);
        });
        var ft = null;
        $('day-filter').addEventListener('input', function () {
          var v = this.value;
          clearTimeout(ft);
          ft = setTimeout(function () { state.filter = v.trim(); renderDayTable(); }, 120);
        });
        $('day-unmatched').addEventListener('change', function () { state.unmatched = this.checked; renderDayTable(); });
        $('stock-q').addEventListener('change', function () { lookup(this.value, false); });
        $('stock-q').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); lookup(this.value, false); } });
        document.addEventListener('keydown', function (ev) {
          if (ev.target.closest('input, select, textarea')) return;
          if (ev.key === 'ArrowLeft' && isInView($('day'))) { setDay(state.di - 1); }
          if (ev.key === 'ArrowRight' && isInView($('day'))) { setDay(state.di + 1); }
        });

        var resizeTimer = null, lastW = window.innerWidth;
        window.addEventListener('resize', function () {
          if (window.innerWidth === lastW) return;
          lastW = window.innerWidth;
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(function () { renderTimeline(); renderStrip(); renderTests(); renderEvent(); renderCal(); renderRolling(); renderWhy(); if (state.q) renderStock(); }, 150);
        });
        window.addEventListener('hashchange', function () {
          if (location.hash === selfHash) return;
          readHash();
          document.querySelectorAll('input[name=h]').forEach(function (r) { r.checked = r.value === state.h; });
          renderDay();
          if (state.q) lookup(state.q, false);
        });

        renderAll();
        if (state.q) lookup(state.q, false); else renderStockEmpty();
      })
      .catch(function (e) {
        $('day-table').innerHTML = '<p class="muted">Failed to load data: ' + esc(e.message) + '</p>';
        if (window.console) console.error(e);
      });
  }
  function isInView(el) {
    var r = el.getBoundingClientRect();
    return r.top < window.innerHeight && r.bottom > 0;
  }

  init();
})();
