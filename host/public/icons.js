// Placeholder line-art icons, drawn in code until Alan's hand-drawn set exists.
// Each icon is a few strokes on a 48 x 48 grid. For the boil, every icon is
// drawn three times with its points nudged by under a pixel, and the page shows
// one of the three at a time. Nothing is distorted live.
//
// Written for Chrome 66: no optional chaining, no newer array helpers.

(function () {
  'use strict';

  function line(x1, y1, x2, y2) {
    return { pts: [[x1, y1], [(x1 + x2) / 2, (y1 + y2) / 2], [x2, y2]] };
  }
  function arc(cx, cy, r, from, to, n) {
    var pts = [];
    for (var i = 0; i <= n; i += 1) {
      var a = (from + ((to - from) * i) / n) * Math.PI / 180;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return { pts: pts };
  }
  function ring(cx, cy, r, n) {
    var s = arc(cx, cy, r, 0, 360 - 360 / n, n - 1);
    s.closed = true;
    return s;
  }
  function shape(pts) { return { pts: pts, closed: true }; }
  function path(pts) { return { pts: pts }; }
  function move(strokes, dx, dy, scale) {
    var k = scale || 1;
    return strokes.map(function (s) {
      return { closed: s.closed, pts: s.pts.map(function (p) { return [p[0] * k + dx, p[1] * k + dy]; }) };
    });
  }

  function rays(cx, cy, r1, r2, n) {
    var out = [];
    for (var i = 0; i < n; i += 1) {
      var a = (i * 2 * Math.PI) / n;
      out.push(line(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a), cx + r2 * Math.cos(a), cy + r2 * Math.sin(a)));
    }
    return out;
  }
  function flake(cx, cy, r) {
    var out = rays(cx, cy, 0, r, 6);
    if (r >= 8) {
      for (var i = 0; i < 6; i += 1) {
        var a = (i * Math.PI) / 3;
        var mx = cx + r * 0.6 * Math.cos(a);
        var my = cy + r * 0.6 * Math.sin(a);
        out.push(line(mx, my, mx + r * 0.3 * Math.cos(a + 1), my + r * 0.3 * Math.sin(a + 1)));
        out.push(line(mx, my, mx + r * 0.3 * Math.cos(a - 1), my + r * 0.3 * Math.sin(a - 1)));
      }
    }
    return out;
  }

  var CLOUD = [shape([[9, 34], [6, 28], [10, 22], [16, 22], [19, 15], [27, 13], [33, 18], [39, 19], [43, 25], [41, 32], [36, 34]])];
  var CLOUD_HIGH = move(CLOUD, 0, -8);
  var SUN = [ring(24, 24, 8, 10)].concat(rays(24, 24, 12, 18, 8));
  var MOON = [shape([[30, 8], [22, 10], [16, 16], [14, 24], [16, 32], [22, 38], [30, 40], [25, 33], [23, 24], [25, 15]])];
  var DROP = [shape([[24, 8], [18, 20], [15, 28], [17, 35], [24, 39], [31, 35], [33, 28], [30, 20]])];
  var THERMO = [path([[21, 28], [21, 10], [24, 7], [27, 10], [27, 28]]), ring(24, 33, 6, 8), line(24, 30, 24, 18)];
  var WIND = [
    path([[6, 18], [20, 18], [28, 17], [32, 13], [29, 9], [25, 11]]),
    path([[6, 26], [26, 26], [36, 25], [41, 29], [38, 34], [33, 32]]),
    path([[6, 34], [16, 34], [22, 35], [25, 39]]),
  ];

  var ICONS = {
    clear: SUN,
    moon: MOON,
    cloudy: CLOUD,
    partly: move(SUN, 14, 0, 0.6).concat(move(CLOUD, 0, 6)),
    fog: [
      path([[6, 16], [14, 13], [22, 16], [30, 19], [42, 15]]),
      path([[6, 25], [14, 22], [22, 25], [30, 28], [42, 24]]),
      path([[6, 34], [14, 31], [22, 34], [30, 37], [42, 33]]),
    ],
    drizzle: CLOUD_HIGH.concat([line(18, 32, 16, 37), line(30, 32, 28, 37)]),
    rain: CLOUD_HIGH.concat([line(15, 31, 12, 40), line(24, 31, 21, 40), line(33, 31, 30, 40)]),
    snow: CLOUD_HIGH.concat(flake(14, 36, 4), flake(25, 39, 4), flake(36, 36, 4)),
    storm: CLOUD_HIGH.concat([path([[26, 28], [20, 36], [26, 36], [21, 45]])]),
    wind: WIND,

    umbrella: [path([[6, 24], [10, 14], [18, 8], [24, 7], [30, 8], [38, 14], [42, 24]]), path([[6, 24], [12, 21], [18, 24], [24, 21], [30, 24], [36, 21], [42, 24]]), path([[24, 21], [24, 38], [22, 42], [18, 41], [17, 38]])],
    boots: [shape([[16, 6], [16, 30], [14, 36], [14, 41], [38, 41], [39, 36], [34, 32], [27, 30], [27, 6]]), line(14, 37, 39, 37)],
    bundle: [shape([[14, 40], [14, 22], [17, 12], [24, 8], [31, 12], [33, 22], [37, 19], [41, 21], [40, 26], [33, 32], [33, 40]]), line(14, 35, 33, 35)],
    sunscreen: [shape([[16, 18], [16, 40], [32, 40], [32, 18]]), shape([[20, 18], [20, 11], [28, 11], [28, 18]]), ring(24, 29, 4, 8)],
    heat: THERMO.concat(rays(38, 14, 3, 6, 6)),
    none: [shape([[24, 6], [27, 20], [42, 24], [27, 28], [24, 42], [21, 28], [6, 24], [21, 20]])],

    drop: DROP,
    thermo: THERMO,

    flake: flake(24, 24, 16),
    frost: flake(24, 24, 12).concat([ring(24, 24, 3, 6)]),
    leaf: [shape([[8, 38], [12, 24], [22, 14], [38, 10], [36, 24], [28, 34], [16, 38]]), line(8, 40, 32, 16)],
    twig: [path([[6, 42], [18, 32], [28, 20], [40, 8]]), line(18, 32, 14, 20), line(28, 20, 40, 22), line(23, 26, 18, 14)],
    star: [shape([[24, 10], [26, 21], [38, 24], [26, 27], [24, 38], [22, 27], [10, 24], [22, 21]])],
    pine: [path([[8, 40], [24, 26], [40, 10]]), line(14, 35, 12, 26), line(14, 35, 23, 37), line(21, 29, 19, 19), line(21, 29, 31, 31), line(28, 22, 26, 12), line(28, 22, 38, 24), line(35, 15, 34, 7), line(35, 15, 43, 17)],
    icicle: [line(4, 8, 44, 8), path([[8, 8], [11, 28], [14, 8]]), path([[18, 8], [22, 40], [26, 8]]), path([[30, 8], [33, 24], [36, 8]])],
    breath: [shape([[10, 30], [8, 24], [12, 19], [18, 20], [22, 15], [29, 16], [32, 22], [37, 24], [36, 30], [30, 33], [16, 33]]), ring(40, 36, 2.5, 6), ring(44, 41, 1.5, 5)],
    sprout: [path([[24, 42], [24, 30], [24, 22]]), shape([[24, 24], [16, 20], [10, 12], [18, 12], [24, 18]]), shape([[24, 22], [30, 14], [40, 12], [36, 20], [28, 24]])],
  };

  // Small repeatable random source, so the three frames of an icon are the
  // same every time the page loads.
  function rng(seed) {
    var t = seed >>> 0;
    return function () {
      t += 0x6d2b79f5;
      var x = Math.imul(t ^ (t >>> 15), 1 | t);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function r1(n) { return Math.round(n * 10) / 10; }

  // Smooth path through the points, each nudged by up to `wobble` grid units.
  function strokeToPath(stroke, rand, wobble) {
    var pts = stroke.pts.map(function (p) {
      return [p[0] + (rand() - 0.5) * 2 * wobble, p[1] + (rand() - 0.5) * 2 * wobble];
    });
    var n = pts.length;
    var d;
    var i;
    if (stroke.closed) {
      var mx = (pts[n - 1][0] + pts[0][0]) / 2;
      var my = (pts[n - 1][1] + pts[0][1]) / 2;
      d = 'M' + r1(mx) + ' ' + r1(my);
      for (i = 0; i < n; i += 1) {
        var nx = pts[(i + 1) % n];
        d += 'Q' + r1(pts[i][0]) + ' ' + r1(pts[i][1]) + ' ' + r1((pts[i][0] + nx[0]) / 2) + ' ' + r1((pts[i][1] + nx[1]) / 2);
      }
      return d + 'Z';
    }
    d = 'M' + r1(pts[0][0]) + ' ' + r1(pts[0][1]);
    for (i = 1; i < n - 1; i += 1) {
      var last = i === n - 2;
      var ex = last ? pts[i + 1][0] : (pts[i][0] + pts[i + 1][0]) / 2;
      var ey = last ? pts[i + 1][1] : (pts[i][1] + pts[i + 1][1]) / 2;
      d += 'Q' + r1(pts[i][0]) + ' ' + r1(pts[i][1]) + ' ' + r1(ex) + ' ' + r1(ey);
    }
    if (n === 2) d += 'L' + r1(pts[1][0]) + ' ' + r1(pts[1][1]);
    return d;
  }

  var cache = {};

  // Returns SVG markup for an icon at the given pixel size.
  function icon(name, size) {
    var key = name + '@' + size;
    if (cache[key]) return cache[key];
    var strokes = ICONS[name] || ICONS.none;
    // About one screen pixel of movement, whatever the icon size.
    var wobble = Math.min(0.9, 48 / size);
    var out = '<svg class="ic" width="' + size + '" height="' + size + '" viewBox="0 0 48 48">';
    for (var f = 0; f < 3; f += 1) {
      var rand = rng(hash(name) + f * 7919);
      out += '<g class="f' + f + '">';
      for (var s = 0; s < strokes.length; s += 1) {
        out += '<path d="' + strokeToPath(strokes[s], rand, wobble) + '"/>';
      }
      out += '</g>';
    }
    out += '</svg>';
    cache[key] = out;
    return out;
  }

  window.StatpadIcons = { icon: icon, names: Object.keys(ICONS) };
})();
