// statpad dashboard page. Draws everything from one document, /api/dashboard,
// served by the same host. It never contacts any other server.
//
// Written for Chrome 66 (the oldest WebView it has to run on): no optional
// chaining, no nullish operator, no newer array helpers.

(function () {
  'use strict';

  // Ideas from the handoff doc that Alan has not confirmed yet. Each one can be
  // switched off here without touching anything else.
  var PROPOSED = {
    countdown: true,       // "(26m)" on an event that starts soon
    sunMoon: true,         // sun or moon beside the clock
    hideTodayHeading: true, // spec v1.0 keeps a date heading for every day
    fastBoilWhenCritical: true,
  };

  var POLL_MS = 60000;
  var URGENT_MS = 30 * 60000;
  var RETURN_TO_TODAY_MS = 5 * 60000;
  // Milliseconds between swaps. Fast is four swaps a second.
  var BOIL_CHOICES = [['Off', 0], ['Slow', 650], ['Normal', 400], ['Fast', 250]];

  var icon = window.StatpadIcons.icon;
  var kiosk = window.StatpadKiosk || null;
  var $ = function (id) { return document.getElementById(id); };
  var root = $('root');

  var state = {
    data: null,
    selected: null,      // day key, or null for today
    showHourly: false,
    showAdvice: false,
    failures: 0,
    lastTouch: 0,
    boilMs: 400,
    theme: 'auto',       // auto, light or dark
    decorSet: '',
    drawerOpen: false,
    stripDay: '',
  };

  try {
    var saved = JSON.parse(localStorage.getItem('statpad.settings') || '{}');
    if (typeof saved.boilMs === 'number') state.boilMs = saved.boilMs;
    if (saved.theme === 'auto' || saved.theme === 'light' || saved.theme === 'dark') state.theme = saved.theme;
    var cached = localStorage.getItem('statpad.data');
    if (cached) state.data = JSON.parse(cached);
  } catch (e) { /* a broken cache is simply ignored */ }

  // The light look is for daytime. On "auto" the page is light while the sun
  // is up where the weather is for, and dark otherwise. Before any weather has
  // arrived, 7 in the morning to 7 in the evening counts as day.
  function applyTheme() {
    var light = state.theme === 'light';
    if (state.theme === 'auto') {
      var current = state.data && state.data.weather && state.data.weather.current;
      if (current && typeof current.isDay === 'boolean') {
        light = current.isDay;
      } else {
        var hour = new Date().getHours();
        light = hour >= 7 && hour < 19;
      }
    }
    document.documentElement.classList.toggle('light', light);
  }
  applyTheme();

  function esc(text) {
    return String(text).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // Only touches the page when the markup really changed, so scroll positions
  // survive the once-a-minute redraw.
  function setHtml(el, html) {
    if (el.__html !== html) {
      el.innerHTML = html;
      el.__html = html;
    }
  }

  // ---------- clock ----------

  var timeFormat = null;
  var dateFormat = null;
  var formatZone = '';

  function formats() {
    var tz = state.data && state.data.tz ? state.data.tz : undefined;
    if (!timeFormat || formatZone !== tz) {
      try {
        timeFormat = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true });
        dateFormat = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' });
      } catch (e) {
        timeFormat = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
        dateFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      }
      formatZone = tz;
    }
  }

  var lastClock = '';
  function renderClock() {
    formats();
    var now = new Date();
    var parts = timeFormat.formatToParts(now);
    var hm = '';
    var ampm = '';
    for (var i = 0; i < parts.length; i += 1) {
      if (parts[i].type === 'hour' || parts[i].type === 'minute') hm += parts[i].value;
      else if (parts[i].type === 'literal' && parts[i].value.indexOf(':') !== -1) hm += ':';
      else if (parts[i].type === 'dayPeriod' || parts[i].type === 'dayperiod') ampm = parts[i].value;
    }
    if (hm !== lastClock) {
      lastClock = hm;
      // A two-digit hour is drawn narrower, at the same height.
      $('time').className = hm.length > 4 ? 'wide' : '';
      $('time').innerHTML = hm.replace(':', '<span class="colon">:</span>');
      $('ampm').textContent = ampm;
      $('date').textContent = dateFormat.format(now);
      // The minute changed: event countdowns and "next" markers move too.
      renderAgenda();
      applyTheme();
    }
  }

  // The clock shrinks as the agenda scrolls and grows back at the top. It
  // follows the scroll position exactly, so it can never lag or disagree with
  // it. FOLD matches --fold in style.css.
  var FOLD = 110;
  var CLOCK_HEIGHT = 200;
  var folded = -1;
  function placeClock() {
    var by = Math.max(0, Math.min(FOLD, $('agenda').scrollTop));
    if (by === folded) return;
    folded = by;
    $('clock').style.transform = 'scale(' + (1 - by / CLOCK_HEIGHT) + ')';
    $('cover').style.transform = 'translateY(' + -by + 'px)';
  }
  $('agenda').addEventListener('scroll', placeClock, { passive: true });

  // ---------- agenda ----------

  function renderAgenda() {
    var data = state.data;
    if (!data) return;
    var now = Date.now();
    var next = null;
    var d;
    var e;
    for (d = 0; d < data.agenda.length && !next; d += 1) {
      for (e = 0; e < data.agenda[d].events.length; e += 1) {
        var cand = data.agenda[d].events[e];
        if (!cand.allDay && cand.startMs > now) { next = cand; break; }
      }
    }

    var html = '';
    var urgent = false;
    for (d = 0; d < data.agenda.length; d += 1) {
      var day = data.agenda[d];
      if (!(PROPOSED.hideTodayHeading && day.isToday)) {
        var two = day.dayNum < 10 ? '0' + day.dayNum : String(day.dayNum);
        // Staggered: middle, left, right, and round again, so they wander
        // down the list on a diagonal instead of lining up.
        html += '<div class="ag-day"><span>' + two + ' ' + esc(day.weekday) + '</span>' + deco(d, 38, 'lane-' + (d % 3)) + '</div>';
      }
      for (e = 0; e < day.events.length; e += 1) {
        var ev = day.events[e];
        var cls = 'ev';
        var count = '';
        if (!ev.allDay) {
          var until = ev.startMs - now;
          if (ev.endMs <= now) cls += ' past';
          else if (until > 0 && until <= URGENT_MS) {
            cls += ' urgent';
            urgent = true;
            if (PROPOSED.countdown) count = '<span class="ev-count">(' + Math.max(1, Math.round(until / 60000)) + 'm)</span>';
          } else if (ev === next) cls += ' next';
        }
        if (ev.id === state.eventId) cls += ' sel';
        html += '<div class="' + cls + '" data-ev="' + esc(ev.id) + '"><span class="ev-time">' + esc(ev.timeLabel) + '</span><span class="ev-title">' +
          esc(ev.title) + '</span>' + count + '</div>';
      }
    }
    // Only with the Google connection, which is what makes changes possible.
    if (data.calendar && data.calendar.canEdit) html += '<button type="button" class="btn ev-new" data-new="1">+ New event</button>';
    if (html && state.decorSet) html += '<div class="ag-end">' + deco(0, 40, 'drop-a') + deco(1, 52, 'drop-b') + deco(2, 40, 'drop-c') + '</div>';
    if (!html) {
      html = '<div class="empty">' + (data.status.calendar.ok ? 'Nothing coming up.' : 'Calendar unavailable.') + '</div>';
    }
    setHtml($('agenda'), html);
    state.urgentEvent = urgent;
    applyBoil();
  }

  // ---------- one event, opened over the weather side ----------

  function findEvent(id) {
    var days = state.data ? state.data.agenda : [];
    for (var d = 0; d < days.length; d += 1) {
      for (var e = 0; e < days[d].events.length; e += 1) {
        if (days[d].events[e].id === id) return { day: days[d], ev: days[d].events[e] };
      }
    }
    return null;
  }

  // Web addresses in an event become links. Everything else stays plain text.
  function linked(text) {
    return String(text).split(/(https?:\/\/[^\s<>"']+)/).map(function (part, i) {
      if (i % 2 === 0) return esc(part);
      var tail = (part.match(/[.,;:!?)\]]+$/) || [''])[0];
      var url = tail ? part.slice(0, -tail.length) : part;
      var label = url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
      if (label.length > 44) label = label.slice(0, 43) + '…';
      return '<a class="ep-link" target="_blank" rel="noopener noreferrer" href="' + esc(url) + '">' + esc(label) + '</a>' + esc(tail);
    }).join('');
  }

  function renderEvent() {
    var pane = $('event-pane');
    // While an event is being edited the pane belongs to the editor, so a
    // background refresh never wipes what is being typed.
    if (state.draft) return;
    pane.classList.remove('editing');
    var found = state.eventId ? findEvent(state.eventId) : null;
    if (!found) {
      // Also covers an event that vanished from the calendar while open.
      state.eventId = '';
      pane.hidden = true;
      return;
    }
    var ev = found.ev;
    var day = found.day;
    var when = (day.isToday ? 'Today' : day.weekday + ' ' + day.dayNum) + ', ' +
      (ev.allDay ? 'all day' : ev.timeLabel + (ev.endLabel ? ' to ' + ev.endLabel : ''));
    var html = '<div class="ep-when">' + esc(when) + '</div><div class="ep-title">' + esc(ev.title) + '</div>';
    if (ev.where) html += '<div class="ep-label">Where</div><div class="ep-text">' + linked(ev.where) + '</div>';
    if (ev.notes) html += '<div class="ep-label">Notes</div><div class="ep-text">' + linked(ev.notes) + '</div>';
    setHtml(pane, html);
    pane.hidden = false;
  }

  function openEvent(id) {
    state.eventId = id || '';
    state.draft = null;
    var found = id ? findEvent(id) : null;
    if (found && canEdit(found.ev)) {
      state.draft = draftFor(found.ev);
      renderEditor();
    }
    renderEvent();
    $('event-pane').scrollTop = 0;
    renderAgenda();
  }

  // ---------- changing an event (needs the Google connection on the host) ----------

  var REMINDER_CHOICES = [[0, 'At start'], [10, '10m'], [30, '30m'], [60, '1h'], [1440, '1d']];
  var REPEAT_CHOICES = [['none', 'Never'], ['daily', 'Day'], ['weekly', 'Week'], ['biweekly', '2 wk'], ['monthly', 'Month'], ['quarterly', '3 mo'], ['halfyearly', '6 mo'], ['yearly', 'Year']];
  var LAST_SLOT = 1425; // 11:45 PM

  function canEdit(ev) {
    return Boolean(state.data.calendar && state.data.calendar.canEdit && ev.edit && ev.edit.canEdit);
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function minLabel(min) {
    var h = Math.floor(min / 60);
    return (h % 12 === 0 ? 12 : h % 12) + ':' + pad2(min % 60) + ' ' + (h < 12 ? 'AM' : 'PM');
  }

  function keyLabel(key) {
    return new Date(key + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  function shiftKey(key, days) {
    var d = new Date(key + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function reminderLabel(min) {
    for (var i = 0; i < REMINDER_CHOICES.length; i += 1) if (REMINDER_CHOICES[i][0] === min) return REMINDER_CHOICES[i][1];
    if (min % 1440 === 0) return min / 1440 + 'd';
    if (min % 60 === 0) return min / 60 + 'h';
    return min + 'm';
  }

  // Now, in the home time zone, as a day key and minutes into the day.
  function homeNow() {
    var parts = {};
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: state.data.tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
        .formatToParts(new Date()).forEach(function (p) { parts[p.type] = p.value; });
    } catch (e) { /* fall through to the device clock */ }
    if (!parts.year) {
      var n = new Date();
      return { key: n.getFullYear() + '-' + pad2(n.getMonth() + 1) + '-' + pad2(n.getDate()), min: n.getHours() * 60 + n.getMinutes() };
    }
    return { key: parts.year + '-' + parts.month + '-' + parts.day, min: (Number(parts.hour) % 24) * 60 + Number(parts.minute) };
  }

  function draftFor(ev) {
    var e = ev.edit;
    return {
      eventId: e.eventId, calendarId: e.calendarId, repeats: e.repeats, title: ev.title, where: ev.where, notes: ev.notes,
      allDay: ev.allDay, startKey: e.startKey, endKey: e.endKey, startMin: e.startMin, endMin: e.endMin,
      repeat: e.repeat || 'none', repeat0: e.repeat || 'none',
      reminders: e.reminders.slice(), msg: '', busy: false, sure: false, choose: ''
    };
  }

  function newDraft() {
    var now = homeNow();
    var start = Math.min(LAST_SLOT - 45, Math.ceil((now.min + 1) / 60) * 60);
    return {
      eventId: '', calendarId: '', repeats: false, title: '', where: '', notes: '',
      allDay: false, startKey: now.key, endKey: now.key, startMin: start, endMin: start + 60,
      repeat: 'none', repeat0: 'none',
      reminders: [30], msg: '', busy: false, sure: false, choose: ''
    };
  }

  function edBtn(what, label, cls) {
    return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '" data-ed="' + what + '">' + label + '</button>';
  }

  function renderEditor() {
    var d = state.draft;
    var pane = $('event-pane');
    var html = '<input id="ed-title" class="ed-input ed-title" type="text" maxlength="200" placeholder="Title" autocomplete="off" autocorrect="off" spellcheck="false" value="' + esc(d.title) + '">' +
      '<div class="ed-row"><span class="ed-label">Day</span>' + edBtn('day:-1', '-') + '<span class="ed-value wide">' + esc(keyLabel(d.startKey)) + '</span>' + edBtn('day:1', '+') +
      edBtn('allday', 'All day', d.allDay ? 'on' : '') + '</div>';
    if (d.allDay) {
      html += '<div class="ed-row"><span class="ed-label">Until</span>' + edBtn('endday:-1', '-') + '<span class="ed-value wide">' + esc(keyLabel(d.endKey)) + '</span>' + edBtn('endday:1', '+') + '</div>';
    } else {
      html += '<div class="ed-row"><span class="ed-label">Starts</span>' + edBtn('start:-60', '-1h') + edBtn('start:-15', '-15') + '<span class="ed-value">' + minLabel(d.startMin) + '</span>' + edBtn('start:15', '+15') + edBtn('start:60', '+1h') + '</div>' +
        '<div class="ed-row"><span class="ed-label">Ends</span>' + edBtn('end:-60', '-1h') + edBtn('end:-15', '-15') + '<span class="ed-value">' + minLabel(d.endMin) + (d.endKey > d.startKey ? ', ' + esc(keyLabel(d.endKey)) : '') + '</span>' + edBtn('end:15', '+15') + edBtn('end:60', '+1h') + '</div>';
    }
    var choices = REMINDER_CHOICES.map(function (c) { return c[0]; });
    d.reminders.forEach(function (m) { if (choices.indexOf(m) < 0) choices.push(m); });
    choices.sort(function (a, b) { return a - b; });
    html += '<div class="ed-row wrap"><span class="ed-label">Remind</span>';
    choices.forEach(function (m) { html += edBtn('rem:' + m, reminderLabel(m), d.reminders.indexOf(m) >= 0 ? 'on' : ''); });
    html += '</div><div class="ed-row top"><span class="ed-label">Repeat</span><div class="ed-chips">';
    REPEAT_CHOICES.forEach(function (c) { html += edBtn('repeat:' + c[0], c[1], d.repeat === c[0] ? 'on' : ''); });
    // A rule the dashboard cannot describe. It is kept unless another is picked.
    if (d.repeat0 === 'custom') html += edBtn('repeat:custom', 'Idk', d.repeat === 'custom' ? 'on' : '');
    html += '</div></div><input id="ed-where" class="ed-input" type="text" maxlength="200" placeholder="Where" autocomplete="off" autocorrect="off" spellcheck="false" value="' + esc(d.where) + '">' +
      '<div class="ed-actions">';
    if (d.choose && !d.busy) {
      // A repeating event: Save or Delete opens into these three.
      var tone = d.choose === 'delete' ? 'danger pop' : 'pop';
      // How often it repeats belongs to the series, never to one occurrence.
      html += '<div class="ed-choice">' + (d.choose === 'save' && d.repeat !== d.repeat0 ? '' : edBtn('scope:one', 'Just this one', tone)) + edBtn('scope:future', 'This and future', tone) + edBtn('scope:all', 'All', tone) + '</div></div>';
      if (d.notes) html += '<div class="ep-label">Notes</div><div class="ep-text">' + linked(d.notes) + '</div>';
      setHtml(pane, html);
      pane.classList.add('editing');
      pane.hidden = false;
      return;
    }
    html += edBtn('save', d.busy ? (d.choose === 'delete' ? 'Deleting' : 'Saving') : 'Save') +
      (d.msg ? '<span class="ed-msg">' + esc(d.msg) + '</span>' : '<span class="ed-msg quiet"></span>') +
      // Far from Save, and it asks again before it deletes.
      (d.eventId ? edBtn('delete', d.sure ? 'Really delete?' : 'Delete', 'danger') : '') + '</div>';
    if (d.notes) html += '<div class="ep-label">Notes</div><div class="ep-text">' + linked(d.notes) + '</div>';
    setHtml(pane, html);
    pane.classList.add('editing');
    pane.hidden = false;
  }

  // Typed text lives in the fields until something redraws the editor.
  function keepTyped() {
    var d = state.draft;
    if ($('ed-title')) d.title = $('ed-title').value;
    if ($('ed-where')) d.where = $('ed-where').value;
  }

  var sureTimer = 0;

  function clampMin(min) { return Math.max(0, Math.min(LAST_SLOT, min)); }

  function editorTap(target) {
    var btn = closestWith(target, 'data-ed');
    var d = state.draft;
    if (!btn || !d || d.busy) return;
    keepTyped();
    var bits = btn.getAttribute('data-ed').split(':');
    var n = Number(bits[1]);
    var wasSure = d.sure;
    var choosing = d.choose;
    d.choose = '';
    d.sure = false;
    d.msg = '';
    if (bits[0] === 'day') {
      d.startKey = shiftKey(d.startKey, n);
      d.endKey = shiftKey(d.endKey, n);
    } else if (bits[0] === 'endday') {
      var next = shiftKey(d.endKey, n);
      if (next >= d.startKey) d.endKey = next;
    } else if (bits[0] === 'allday') {
      d.allDay = !d.allDay;
      if (!d.allDay && d.endKey === d.startKey && d.endMin <= d.startMin) d.endMin = clampMin(d.startMin + 60);
    } else if (bits[0] === 'start') {
      var start = clampMin(d.startMin + n);
      // The length stays the same when the start moves.
      if (d.endKey === d.startKey) d.endMin = Math.max(start, clampMin(d.endMin + start - d.startMin));
      d.startMin = start;
    } else if (bits[0] === 'end') {
      var end = clampMin(d.endMin + n);
      if (d.endKey > d.startKey || end >= d.startMin) d.endMin = end;
    } else if (bits[0] === 'repeat') {
      d.repeat = bits[1];
    } else if (bits[0] === 'rem') {
      var at = d.reminders.indexOf(n);
      if (at >= 0) d.reminders.splice(at, 1);
      else if (d.reminders.length < 5) d.reminders.push(n);
    } else if (bits[0] === 'delete') {
      // For a repeating event the three choices are the second tap.
      if (d.repeats) d.choose = 'delete';
      else if (wasSure) return sendDraft('api/event/delete');
      if (d.repeats) { renderEditor(); return; }
      d.sure = true;
      // The question goes away by itself, so a stray tap later is a first tap again.
      clearTimeout(sureTimer);
      sureTimer = setTimeout(function () {
        if (state.draft === d && d.sure && !d.busy) { keepTyped(); d.sure = false; renderEditor(); }
      }, 4000);
    } else if (bits[0] === 'save') {
      if (!d.title.trim()) d.msg = 'Give it a title first.';
      else if (d.repeats) d.choose = 'save';
      else return sendDraft(d.eventId ? 'api/event/update' : 'api/event');
    } else if (bits[0] === 'scope' && choosing) {
      d.choose = choosing;
      return sendDraft(choosing === 'delete' ? 'api/event/delete' : 'api/event/update', bits[1]);
    }
    renderEditor();
  }

  function sendDraft(url, scope) {
    var d = state.draft;
    d.busy = true;
    renderEditor();
    var body = {
      calendarId: d.calendarId, eventId: d.eventId, scope: scope || 'one', title: d.title.trim(), where: d.where.trim(), allDay: d.allDay,
      startKey: d.startKey, endKey: d.endKey, startMin: d.startMin, endMin: d.endMin, reminders: d.reminders, repeat: d.repeat
    };
    request('POST', url, JSON.stringify(body), function (answer, raw) {
      if (state.draft !== d) return; // closed while saving
      if (!answer) {
        var why = '';
        try { why = JSON.parse(raw).error || ''; } catch (e) { /* no reason given */ }
        d.busy = false;
        d.choose = '';
        d.msg = why || 'Could not reach the host. Nothing was changed.';
        renderEditor();
        return;
      }
      state.data = answer;
      try { localStorage.setItem('statpad.data', raw); } catch (e) { /* ignore */ }
      state.draft = null;
      state.eventId = '';
      renderAll();
    });
  }

  // Typing counts as using the tablet, so the idle reset leaves it alone.
  $('event-pane').addEventListener('input', function () { state.lastTouch = Date.now(); });

  // ---------- weather ----------

  function findDay(key) {
    var days = state.data.weather.days;
    for (var i = 0; i < days.length; i += 1) if (days[i].key === key) return days[i];
    return null;
  }

  function skyKind(kind, isDay) {
    return kind === 'clear' && !isDay ? 'moon' : kind;
  }

  function cond(iconName, label, value) {
    return '<div class="cond">' + icon(iconName, 58) + '<div><div class="cond-label">' + label +
      '</div><div class="cond-value">' + value + '</div></div></div>';
  }

  function hourlyFor(day, w) {
    var out = [];
    var i;
    if (day.isToday) {
      var at = -1;
      for (i = 0; i < w.hours.length; i += 1) if (w.hours[i].key === w.nowHourKey) { at = i; break; }
      if (at === -1) return out;
      // Two past hours, the current hour, eight upcoming.
      for (i = Math.max(0, at - 2); i <= at + 8 && i < w.hours.length; i += 1) {
        out.push({ h: w.hours[i], cls: i < at ? 'past' : i === at ? 'now' : '' });
      }
    } else {
      for (i = 0; i < w.hours.length; i += 1) {
        if (w.hours[i].day === day.key && w.hours[i].hour >= 8 && w.hours[i].hour <= 18) {
          out.push({ h: w.hours[i], cls: day.isPast ? 'past' : '' });
        }
      }
    }
    return out;
  }

  function renderHourly(day, w) {
    var bars = hourlyFor(day, w);
    if (!bars.length) return '';
    var lo = Infinity;
    var hi = -Infinity;
    bars.forEach(function (b) { lo = Math.min(lo, b.h.temp); hi = Math.max(hi, b.h.temp); });
    // Bars never start from zero height and the scale spans at least 20
    // degrees, so a ten degree drop reads as a modest change, not a halving.
    var span = Math.max(20, hi - lo);
    var base = hi - span;
    var html = '';
    bars.forEach(function (b) {
      var pct = Math.round(22 + 48 * ((b.h.temp - base) / span));
      html += '<div class="hbar ' + b.cls + '"><div class="hbar-temp">' + b.h.temp + '°</div>' +
        '<div class="hbar-fill" data-h="' + pct + '"></div>' +
        '<div class="hbar-hour">' + b.h.label.replace(' ', '') + '</div></div>';
    });
    return html;
  }

  function renderWeather() {
    var data = state.data;
    if (!data || !data.weather) {
      if (data) {
        setHtml($('day-title'), 'Weather');
        setHtml($('conditions'), '<div class="empty">Weather unavailable. Retrying.</div>');
        root.classList.remove('loading');
        $('day-main').style.visibility = 'hidden';
      }
      return;
    }
    $('day-main').style.visibility = '';
    var w = data.weather;
    renderDecor(w);
    var day = findDay(state.selected || w.todayKey) || findDay(w.todayKey) || w.days[0];
    var isToday = day.isToday;
    var u = w.units;

    setHtml($('day-title'), isToday ? 'Today' : esc(day.weekday) + ' ' + day.dayNum);
    setHtml($('place'), esc(data.place) + (data.placeholders.indexOf('location') !== -1 ? ' (placeholder)' : ''));

    var adv = day.advisory;
    $('advisory').className = 'btn' + (state.showAdvice ? ' on' : '');
    // Three sizes. At rest the two boxes fill the space, to be read from
    // across the room. They step down when the advice or the hours open.
    var roomy = !state.showHourly && !state.showAdvice;
    setHtml($('advisory'), '<span class="adv-icon">' + icon(adv.kind, state.showHourly ? 70 : roomy ? 186 : 104) +
      '</span><span class="adv-title">' + esc(adv.title) + '</span>');
    $('advice').hidden = !state.showAdvice;
    setHtml($('advice'), esc(adv.detail));

    var big = isToday ? w.current.temp : day.high;
    var kind = isToday ? skyKind(w.current.kind, w.current.isDay) : day.kind;
    var range = (isToday ? '<span>H ' + day.high + '°</span>' : '') + '<span>L ' + day.low + '°</span>';
    $('temp').className = 'btn' + (state.showHourly ? ' on' : '');
    setHtml($('temp'), '<span class="t-icon">' + icon(kind, state.showHourly ? 80 : roomy ? 92 : 96) + '</span><span class="t-fig"><span class="t-num">' + big +
      '</span><span class="t-unit">' + u.temp + '</span></span><span class="t-range">' + range + '</span>');

    var conditions;
    // Every day shows the same three conditions. The high and low already sit
    // in the temperature box, so they are never repeated here.
    if (isToday) {
      conditions = cond('drop', 'Humidity', w.current.humidity + '%') + cond('thermo', 'Feels like', w.current.feels + '°') +
        cond('wind', 'Wind', w.current.wind + ' ' + u.wind);
    } else {
      conditions = cond('drop', 'Humidity', day.humidity + '%') + cond('thermo', 'Feels like', day.feelsHigh + '°') +
        cond('wind', 'Wind', day.wind + ' ' + u.wind);
    }
    setHtml($('conditions'), conditions);

    $('day').classList.toggle('roomy', roomy);
    $('day').classList.toggle('with-hourly', state.showHourly);
    $('day').classList.toggle('with-advice', state.showAdvice);
    $('hourly').hidden = !state.showHourly;
    setHtml($('hourly'), state.showHourly ? renderHourly(day, w) : '');
    // Sizes are set from script, not written into the markup: the page's
    // security policy refuses inline styles.
    [].forEach.call($('hourly').querySelectorAll('.hbar-fill'), function (bar) {
      bar.style.height = bar.getAttribute('data-h') + '%';
    });

    // The expanded day never also appears in the strip.
    var strip = deco(0, 44, 'strip-deco rise-0');
    var before = null;
    var marks = 1;
    w.days.forEach(function (d) {
      if (d.key === day.key) return;
      // Where the past ends, and where a new week starts.
      if (before && ((before.isPast && !d.isPast) || (!d.isPast && d.weekday === 'Monday'))) {
        strip += deco(marks, 44, 'strip-deco rise-' + (marks % 3));
        marks += 1;
      }
      before = d;
      strip += '<button type="button" class="btn dcard' + (d.isPast ? ' past' : '') + (d.isToday ? ' today' : '') +
        '" data-day="' + d.key + '"><span class="dc-day">' + (d.isToday ? 'Today' : esc(d.weekday.slice(0, 3)) + ' ' + d.dayNum) +
        '</span>' + icon(d.kind, 62) + '<span class="dc-high">' + d.high + '°</span><span class="dc-low">' + d.low + '°</span></button>';
    });
    strip += deco(marks, 44, 'strip-deco rise-' + (marks % 3));
    // Redrawing the strip must never move it. Wherever it has been dragged
    // to, it stays there when a day is tapped.
    var stripEl = $('strip');
    var keep = stripEl.scrollLeft;
    setHtml(stripEl, strip);
    // Only a fresh start puts the strip back at today: the first draw, a new
    // day at midnight, a new location, or the idle return to today. Past days
    // then sit off to the left and appear when it is dragged.
    if (state.stripDay !== w.todayKey) {
      state.stripDay = w.todayKey;
      var first = stripEl.querySelector('.dcard:not(.past)');
      if (first) stripEl.scrollLeft = first.offsetLeft - 35;
      stripEl.__rest = stripEl.scrollLeft;
    } else if (stripEl.scrollLeft !== keep) {
      stripEl.scrollLeft = keep;
    }

    if (PROPOSED.sunMoon) {
      $('sky').className = w.current.isDay ? '' : 'night';
      setHtml($('sky'), icon(w.current.isDay ? 'clear' : 'moon', 50));
    }
    root.classList.remove('loading');
  }

  // ---------- severe weather ----------

  function endsLabel(alert) {
    if (!alert.ends) return '';
    formats();
    return 'Until ' + timeFormat.format(new Date(alert.ends));
  }

  function renderAlerts() {
    var alerts = state.data ? state.data.alerts : [];
    var shelter = null;
    var warning = null;
    alerts.forEach(function (a) {
      if (a.tier === 'shelter' && !shelter) shelter = a;
      if (a.tier === 'warning' && !warning) warning = a;
    });
    $('alert-full').hidden = !shelter;
    if (shelter) {
      $('alert-full-event').textContent = shelter.event;
      $('alert-full-instruction').textContent = shelter.instruction;
      $('alert-full-ends').textContent = endsLabel(shelter);
    }
    $('alert-panel').hidden = !warning;
    $('day').classList.toggle('alert', Boolean(warning));
    if (warning) {
      setHtml($('alert-panel'), '<div class="al-event">' + esc(warning.event) + ' ' + esc(endsLabel(warning).toLowerCase()) +
        '</div><div class="al-instruction">' + esc(warning.instruction) + '</div>');
    }
    state.severe = Boolean(shelter || warning);
    applyBoil();
  }

  // ---------- decorations ----------

  // Priority: falling precipitation, then wind, then a clear night sky, then the
  // season. The season is judged by temperature as well as month.
  function decorSetFor(w) {
    var c = w.current;
    var f = w.units.temp === '°F';
    var cold = c.temp <= (f ? 40 : 4);
    if (c.kind === 'snow') return 'snow';
    if (c.kind === 'rain' || c.kind === 'drizzle' || c.kind === 'storm') return 'rain';
    if (c.wind >= (f ? 20 : 32)) return cold ? 'wind-cold' : 'wind';
    if (c.kind === 'clear' && !c.isDay) return 'night';
    return cold ? 'cold' : 'mild';
  }

  var DECOR = {
    snow: [['flake', 'sky'], ['flake', 'ink'], ['flake', 'sky'], ['frost', 'ink']],
    rain: [['drop', 'sky'], ['drop', 'sky'], ['drop', 'mint'], ['drop', 'sky']],
    wind: [['leaf', 'mint'], ['leaf', 'sun'], ['wind', 'ink'], ['leaf', 'mint']],
    'wind-cold': [['twig', 'ink'], ['wind', 'sky'], ['twig', 'ink'], ['wind', 'sky']],
    night: [['star', 'sun'], ['star', 'ink'], ['moon', 'sky'], ['star', 'sun']],
    cold: [['frost', 'sky'], ['pine', 'mint'], ['icicle', 'sky'], ['breath', 'ink']],
    mild: [['sprout', 'mint'], ['star', 'pink'], ['leaf', 'mint'], ['sprout', 'mint']],
  };
  // Decorations live inside the things that scroll, so they travel with the
  // agenda and the day strip under a finger. The fixed parts of the screen
  // carry none. Placement follows fixed rules, never chance: one at the end of
  // every agenda day heading, a small group closing the agenda, one at each
  // end of the day strip and one wherever the strip crosses from the past
  // into today or from one week into the next.
  function deco(i, size, extra) {
    var set = DECOR[state.decorSet];
    if (!set) return '';
    var item = set[i % set.length];
    return '<span class="deco c-' + item[1] + (extra ? ' ' + extra : '') + '">' + icon(item[0], size) + '</span>';
  }

  function renderDecor(w) {
    var set = decorSetFor(w);
    // Decorations change only when conditions change.
    if (set === state.decorSet) return;
    state.decorSet = set;
    root.setAttribute('data-decor', set);
    renderAgenda();
  }

  // ---------- notes: stale, offline, sample data ----------

  function renderNote() {
    var data = state.data;
    var text = '';
    if (!data) text = state.failures ? 'Cannot reach the dashboard host. Retrying.' : '';
    else if (state.failures >= 3) {
      formats();
      text = 'Offline. Last updated ' + timeFormat.format(new Date(data.now)) + '.';
    } else if (data.status.weather.stale || !data.status.weather.ok) text = 'Weather may be out of date.';
    else if (!data.status.calendar.ok) text = 'Calendar may be out of date.';
    $('note').hidden = !text;
    $('note').textContent = text;
  }

  // ---------- boil ----------

  var boilTimer = null;
  var boilFrame = 0;
  var boilRunning = -1;

  function applyBoil() {
    var ms = state.boilMs;
    // A faster, harsher boil is a second urgency signal besides red.
    if (ms && PROPOSED.fastBoilWhenCritical && (state.urgentEvent || state.severe)) ms = Math.max(160, Math.round(ms / 2));
    if (ms === boilRunning) return;
    boilRunning = ms;
    if (boilTimer) clearInterval(boilTimer);
    boilTimer = null;
    if (!ms) {
      root.className = root.className.replace(/boil-\d/, 'boil-0');
      return;
    }
    // One shared clock: every icon, decoration and line of text changes on the
    // same tick.
    boilTimer = setInterval(function () {
      // Never swap drawings while a finger is down or a scroll is coasting:
      // the swap must not compete with the scroll for frame time.
      if (Date.now() < touch.quietUntil) return;
      boilFrame = (boilFrame + 1) % 3;
      root.className = root.className.replace(/boil-\d/, 'boil-' + boilFrame);
    }, ms);
  }

  // ---------- touch smoothness ----------

  // While a finger is down the boil is paused and frame times are measured.
  // The result goes to the kiosk log, so the real tablet reports how smooth
  // scrolling actually is. The screen refreshes 60 times a second, so a frame
  // longer than about 25 ms is a visible stutter.
  var canvasScale = 1;
  var suppressClickUntil = 0;
  var touch = { quietUntil: 0, down: false, frames: 0, slow: 0, worst: 0, last: 0, first: 0, raf: 0 };

  function frameTick(t) {
    if (!touch.last) touch.first = t;
    if (touch.last) {
      var dt = t - touch.last;
      touch.frames += 1;
      if (dt > 25) touch.slow += 1;
      if (dt > touch.worst) touch.worst = dt;
    }
    touch.last = t;
    touch.raf = Date.now() < touch.quietUntil ? requestAnimationFrame(frameTick) : 0;
    if (!touch.raf) reportFrames();
  }

  function reportFrames() {
    var ms = Math.round(touch.last - touch.first);
    if (touch.frames >= 3 && ms > 0) {
      var line = 'frames=' + touch.frames + ' over_ms=' + ms + ' fps=' + Math.round((touch.frames * 1000) / ms) +
        ' slow=' + touch.slow + ' worst_ms=' + Math.round(touch.worst);
      window.statpadLastPerf = line;
      if (kiosk && kiosk.perf) {
        try { kiosk.perf(line); } catch (e) { /* ignore */ }
      }
    }
    touch.frames = 0; touch.slow = 0; touch.worst = 0; touch.last = 0; touch.first = 0;
  }

  function touchActive(holdMs) {
    touch.quietUntil = Math.max(touch.quietUntil, Date.now() + holdMs);
    state.lastTouch = Date.now();
    if (!touch.raf) touch.raf = requestAnimationFrame(frameTick);
  }

  document.addEventListener('touchstart', function () { touch.down = true; touchActive(60000); }, { passive: true });
  document.addEventListener('touchmove', function () { touchActive(60000); }, { passive: true });
  document.addEventListener('touchend', function () { touch.down = false; touch.quietUntil = Date.now() + 400; }, { passive: true });
  document.addEventListener('touchcancel', function () { touch.down = false; touch.quietUntil = Date.now() + 400; }, { passive: true });
  // A flick keeps scrolling after the finger lifts. Stay quiet until it stops.
  document.addEventListener('scroll', function () { if (!touch.down) touchActive(400); }, true);

  // ---------- settings drawer ----------

  function saveSettings() {
    try { localStorage.setItem('statpad.settings', JSON.stringify({ boilMs: state.boilMs, theme: state.theme })); } catch (e) { /* ignore */ }
  }

  function kioskSettings() {
    if (!kiosk) return null;
    try { return JSON.parse(kiosk.getSettings()); } catch (e) { return null; }
  }

  function stepper(label, key, value, unit, step) {
    return '<div class="set-row"><span class="set-label">' + label + '</span>' +
      '<button type="button" class="btn" data-kiosk="' + key + '" data-delta="-' + step + '">less</button>' +
      '<span class="set-value">' + value + ' ' + unit + '</span>' +
      '<button type="button" class="btn" data-kiosk="' + key + '" data-delta="' + step + '">more</button></div>';
  }

  // Brightness: a slider, and a tick box for auto. With auto on, moving the
  // slider corrects the automatic level, which then keeps following the room.
  function brightnessRow(ks) {
    return '<div class="set-row"><span class="set-label">Brightness</span>' +
      '<input id="bright" class="slider" type="range" min="0" max="100" step="1" value="' + ks.brightness + '">' +
      '<button type="button" class="btn tick' + (ks.brightnessAuto ? ' on' : '') + '" data-bright-auto="' + (ks.brightnessAuto ? 0 : 1) + '">' +
      '<span class="tick-box"></span>Auto</button></div>';
  }

  function brightnessMoved(ev, final) {
    if (!kiosk || !ev.target || ev.target.id !== 'bright') return;
    state.lastTouch = Date.now();
    try { kiosk.setBrightness(Number(ev.target.value), final); } catch (e) { /* ignore */ }
    // The slider keeps its place when the drawer is drawn again.
    if (final) { $('drawer-rows').__html = null; renderDrawer(); }
  }
  $('drawer-rows').addEventListener('input', function (ev) { brightnessMoved(ev, false); });
  $('drawer-rows').addEventListener('change', function (ev) { brightnessMoved(ev, true); });
  // A finger rarely lands on the round handle itself. So any touch on the
  // slider counts, anywhere along it and across its whole height, and the
  // handle jumps to the finger and follows it, also once the finger has
  // strayed above or below.
  var BRIGHT_HANDLE_HALF = 32;
  function brightnessTouched(ev, final) {
    var el = ev.target;
    if (!el || el.id !== 'bright') return;
    ev.preventDefault();
    var t = ev.touches && ev.touches.length ? ev.touches[0] : (ev.changedTouches ? ev.changedTouches[0] : null);
    if (t) {
      var box = el.getBoundingClientRect();
      var along = (t.clientX - box.left - BRIGHT_HANDLE_HALF) / (box.width - 2 * BRIGHT_HANDLE_HALF);
      el.value = Math.round(Math.max(0, Math.min(1, along)) * 100);
    }
    brightnessMoved({ target: el }, final);
  }
  ['touchstart', 'touchmove'].forEach(function (name) {
    $('drawer-rows').addEventListener(name, function (ev) { brightnessTouched(ev, false); }, { passive: false });
  });
  ['touchend', 'touchcancel'].forEach(function (name) {
    $('drawer-rows').addEventListener(name, function (ev) { brightnessTouched(ev, true); }, { passive: false });
  });

  // ---------- weather location ----------

  var loc = { results: null, message: '', busy: false };

  function locLabel(l) {
    return l.name + (l.region ? ', ' + l.region : '');
  }

  function renderLocations() {
    var data = state.data;
    var recent = data && data.locations ? data.locations.recent : [];
    var html = '';
    recent.forEach(function (l, i) {
      html += '<button type="button" class="btn loc-btn' + (i === 0 ? ' on' : '') + '" data-recent="' + i + '">' + esc(locLabel(l)) + '</button>';
    });
    setHtml($('loc-recent'), html);

    var out = '';
    if (loc.message) out += '<div class="loc-msg">' + esc(loc.message) + '</div>';
    (loc.results || []).forEach(function (l, i) {
      out += '<button type="button" class="btn loc-btn" data-result="' + i + '">' + esc(locLabel(l)) + '</button>';
    });
    setHtml($('loc-results'), out);
  }

  // Sends one data request. On the tablet the host runs inside the kiosk app,
  // so the request goes to the app and the answer comes back through
  // window.statpad.apiDone. Anywhere else it goes to the host over the network.
  // done(status, text) gets status 0 when no answer came.
  var viaApp = false;
  try { viaApp = Boolean(kiosk && kiosk.local && kiosk.api && kiosk.local()); } catch (e) { /* not the app */ }
  var apiWaiting = {};
  var apiNext = 1;
  function send(method, url, body, timeoutMs, done) {
    if (viaApp) {
      var id = apiNext++;
      apiWaiting[id] = { done: done, timer: setTimeout(function () { apiDone(id, 0, ''); }, timeoutMs) };
      try { kiosk.api(id, method, url, body || ''); } catch (e) { apiDone(id, 0, ''); }
      return;
    }
    var xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.timeout = timeoutMs;
    if (body) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () { done(xhr.status, xhr.responseText); };
    xhr.onerror = xhr.ontimeout = function () { done(0, ''); };
    xhr.send(body || null);
  }
  function apiDone(id, status, text) {
    var entry = apiWaiting[id];
    if (!entry) return;
    delete apiWaiting[id];
    clearTimeout(entry.timer);
    entry.done(status, text);
  }

  function request(method, url, body, done) {
    send(method, url, body, 25000, function (status, text) {
      var parsed = null;
      try { parsed = JSON.parse(text); } catch (e) { /* handled below */ }
      done(status === 200 ? parsed : null, text);
    });
  }

  function searchLocation() {
    var text = $('loc-input').value.trim();
    if (text.length < 2 || loc.busy) return;
    loc.busy = true;
    loc.results = null;
    loc.message = 'Searching...';
    renderLocations();
    request('GET', 'api/locations/search?q=' + encodeURIComponent(text), null, function (answer) {
      loc.busy = false;
      loc.results = answer ? answer.results : [];
      loc.message = !answer ? 'Could not search right now.' : answer.error ? answer.error :
        loc.results.length ? 'Pick one:' : 'No place found by that name.';
      renderLocations();
    });
  }

  // Makes a place the weather location. The host remembers the last ten.
  function chooseLocation(place) {
    if (!place || loc.busy) return;
    loc.busy = true;
    loc.results = null;
    loc.message = 'Loading weather for ' + place.name + '...';
    renderLocations();
    request('POST', 'api/location', JSON.stringify(place), function (answer, raw) {
      loc.busy = false;
      if (!answer) {
        loc.message = 'Could not change the location.';
        renderLocations();
        return;
      }
      state.data = answer;
      state.selected = null;
      state.stripDay = '';
      try { localStorage.setItem('statpad.data', raw); } catch (e) { /* ignore */ }
      loc.message = '';
      $('loc-input').value = '';
      $('loc-input').blur();
      liftDrawer(false);
      renderAll();
      renderDrawer();
      if (kiosk && kiosk.note) {
        try { kiosk.note('weather location changed'); } catch (e) { /* ignore */ }
      }
    });
  }

  // On the tablet an on-screen keyboard covers the bottom half of the screen,
  // which is exactly where the drawer sits. So when the search box is tapped
  // with a finger, the drawer slides up to the top edge, out of the keyboard's
  // way. With a mouse there is no on-screen keyboard and it stays put.
  var lastInputWasTouch = false;
  document.addEventListener('touchstart', function () { lastInputWasTouch = true; }, true);
  document.addEventListener('mousedown', function () { lastInputWasTouch = false; }, true);

  function liftDrawer(lift) {
    var drawer = $('drawer');
    if (!lift) { drawer.style.transform = ''; return; }
    var top = drawer.offsetTop;
    if (top > 0) drawer.style.transform = 'translateY(' + -top + 'px)';
  }

  $('loc-input').addEventListener('focus', function () { if (lastInputWasTouch) liftDrawer(true); });
  $('loc-input').addEventListener('blur', function () {
    // Stay up while there are search results to pick from.
    if (!loc.results && !loc.busy) liftDrawer(false);
  });

  // ---------- flick a saved place away ----------

  // A saved place follows the finger while dragged. Let go while moving fast
  // and it flies off and is forgotten. Let go slowly and it settles back.
  var fling = null;
  var FLING_SPEED = 0.55; // canvas pixels per millisecond
  var FLING_DISTANCE = 50;

  function pointOf(ev) {
    var t = ev.touches && ev.touches.length ? ev.touches[0] : ev.changedTouches && ev.changedTouches.length ? ev.changedTouches[0] : ev;
    return { x: t.clientX / canvasScale, y: t.clientY / canvasScale, t: Date.now() };
  }

  function flingStart(ev) {
    var btn = closestWith(ev.target, 'data-recent');
    if (!btn || loc.busy) return;
    var p = pointOf(ev);
    fling = { btn: btn, index: Number(btn.getAttribute('data-recent')), start: p, trail: [p], dx: 0, dy: 0, moved: false };
  }

  function flingMove(ev) {
    if (!fling) return;
    var p = pointOf(ev);
    fling.dx = p.x - fling.start.x;
    fling.dy = p.y - fling.start.y;
    if (!fling.moved && Math.abs(fling.dx) + Math.abs(fling.dy) < 8) return;
    fling.moved = true;
    fling.trail.push(p);
    if (fling.trail.length > 6) fling.trail.shift();
    fling.btn.classList.add('held');
    fling.btn.style.transition = 'none';
    fling.btn.style.transform = 'translate(' + Math.round(fling.dx) + 'px,' + Math.round(fling.dy) + 'px)';
  }

  function flingEnd() {
    var f = fling;
    fling = null;
    if (!f || !f.moved) return;
    suppressClickUntil = Date.now() + 300;
    // Speed over the last tenth of a second or so, not the whole drag.
    var last = f.trail[f.trail.length - 1];
    var from = f.trail[0];
    for (var i = 0; i < f.trail.length; i += 1) {
      if (last.t - f.trail[i].t <= 120) { from = f.trail[i]; break; }
    }
    var ms = Math.max(1, last.t - from.t);
    var vx = (last.x - from.x) / ms;
    var vy = (last.y - from.y) / ms;
    var speed = Math.sqrt(vx * vx + vy * vy);
    var far = Math.sqrt(f.dx * f.dx + f.dy * f.dy) > FLING_DISTANCE;
    var places = state.data.locations.recent;

    if (speed >= FLING_SPEED && far && places.length > 1) {
      // Carry on in the direction it was thrown, spinning and fading.
      f.btn.style.transition = 'transform 280ms ease-out, opacity 280ms ease-out';
      f.btn.style.transform = 'translate(' + Math.round(f.dx + vx * 520) + 'px,' + Math.round(f.dy + vy * 520) + 'px) rotate(' + (vx >= 0 ? 28 : -28) + 'deg)';
      f.btn.style.opacity = '0';
      setTimeout(function () { forgetLocation(places[f.index]); }, 260);
    } else {
      f.btn.style.transition = 'transform 180ms ease-out';
      f.btn.style.transform = '';
      f.btn.classList.remove('held');
    }
  }

  function forgetLocation(place) {
    loc.busy = true;
    request('POST', 'api/location/forget', JSON.stringify(place), function (answer, raw) {
      loc.busy = false;
      if (answer) {
        state.data = answer;
        state.stripDay = '';
        try { localStorage.setItem('statpad.data', raw); } catch (e) { /* ignore */ }
        renderAll();
      }
      // Redraw the buttons either way, which also brings back one that could
      // not be removed.
      $('loc-recent').__html = null;
      renderDrawer();
    });
  }

  $('loc-recent').addEventListener('touchstart', flingStart, { passive: true });
  $('loc-recent').addEventListener('mousedown', flingStart);
  document.addEventListener('touchmove', flingMove, { passive: true });
  document.addEventListener('mousemove', flingMove);
  document.addEventListener('touchend', flingEnd);
  document.addEventListener('touchcancel', flingEnd);
  document.addEventListener('mouseup', flingEnd);
  $('loc-input').addEventListener('keydown', function (ev) {
    state.lastTouch = Date.now();
    if (ev.keyCode === 13) { ev.preventDefault(); searchLocation(); }
  });

  function renderDrawer() {
    var rows = '<div class="set-row"><span class="set-label">Boil animation</span>';
    BOIL_CHOICES.forEach(function (c) {
      rows += '<button type="button" class="btn' + (state.boilMs === c[1] ? ' on' : '') + '" data-boil="' + c[1] + '">' + c[0] + '</button>';
    });
    rows += '</div>';
    rows += '<div class="set-row"><span class="set-label">Look</span>';
    [['Auto', 'auto'], ['Light', 'light'], ['Dark', 'dark']].forEach(function (c) {
      rows += '<button type="button" class="btn' + (state.theme === c[1] ? ' on' : '') + '" data-theme="' + c[1] + '">' + c[0] + '</button>';
    });
    rows += '</div>';
    var units = state.data && state.data.settings ? state.data.settings.units : '';
    rows += '<div class="set-row"><span class="set-label">Temperature</span>' +
      '<button type="button" class="btn' + (units === 'fahrenheit' ? ' on' : '') + '" data-units="fahrenheit">°F</button>' +
      '<button type="button" class="btn' + (units === 'celsius' ? ' on' : '') + '" data-units="celsius">°C</button></div>';
    var ks = kioskSettings();
    if (ks) {
      rows += stepper('Screen stays on for', 'holdMinutes', ks.holdMinutes, 'min', 15);
      rows += stepper('Tap guard after wake', 'tapGuardMs', ks.tapGuardMs, 'ms', 100);
      if (typeof ks.brightness === 'number') rows = brightnessRow(ks) + rows;
    }
    renderLocations();
    setHtml($('drawer-rows'), rows);
    var info = [];
    if (state.data && state.data.placeholders.length) info.push('Placeholders in use: ' + state.data.placeholders.join(', '));
    // Last, because it hardly matters on a tablet that is always plugged in.
    if (ks && typeof ks.battery === 'number') info.push('Battery ' + ks.battery + '%' + (ks.batteryPlugged ? ', plugged in' : ', on battery'));
    setHtml($('drawer-info'), esc(info.join('  ·  ')));
  }

  function openDrawer(open) {
    if (open) renderDrawer();
    if (state.drawerOpen !== open && kiosk && kiosk.note) {
      try { kiosk.note(open ? 'settings drawer opened' : 'settings drawer closed'); } catch (e) { /* ignore */ }
    }
    if (!open) {
      $('loc-input').blur();
      liftDrawer(false);
      loc.results = null;
      loc.message = '';
    }
    state.drawerOpen = open;
    // The drawer slides by moving, never by resizing, so the graphics chip
    // can do it without the page being laid out again.
    $('drawer').classList.toggle('open', open);
  }

  // ---------- data ----------

  function renderAll() {
    applyTheme();
    renderWeather();
    renderAgenda();
    renderEvent();
    renderAlerts();
    renderNote();
  }

  function load() {
    send('GET', 'api/dashboard', null, 20000, function (status, text) {
      if (status !== 200) return fail();
      try {
        state.data = JSON.parse(text);
      } catch (e) { return fail(); }
      state.failures = 0;
      try { localStorage.setItem('statpad.data', text); } catch (e) { /* ignore */ }
      renderAll();
      if (kiosk && !state.reported) {
        state.reported = true;
        try { kiosk.pageReady('view=' + window.innerWidth + 'x' + window.innerHeight + ' days=' + (state.data.weather ? state.data.weather.days.length : 0) + ' agenda=' + state.data.agenda.length); } catch (e) { /* ignore */ }
      }
    });
  }

  function fail() {
    state.failures += 1;
    renderNote();
  }

  // ---------- input ----------

  function closestWith(el, attr) {
    while (el && el !== root) {
      if (el.getAttribute && el.getAttribute(attr) !== null) return el;
      el = el.parentNode;
    }
    return null;
  }

  root.addEventListener('click', function (ev) {
    state.lastTouch = Date.now();
    var target = ev.target;
    var card = closestWith(target, 'data-day');
    var boil = closestWith(target, 'data-boil');
    var kset = closestWith(target, 'data-kiosk');

    // An open event closes on a tap anywhere outside it. Tapping another
    // event switches to that one, tapping the same one closes it.
    var evRow = closestWith(target, 'data-ev');
    if (closestWith(target, 'data-new') && !state.draft) {
      state.eventId = 'new';
      state.draft = newDraft();
      renderEditor();
      renderAgenda();
      $('event-pane').scrollTop = 0;
      return;
    }
    if (state.eventId) {
      if ($('event-pane').contains(target)) { editorTap(target); return; }
      var tapped = evRow ? evRow.getAttribute('data-ev') : '';
      openEvent(tapped && tapped !== state.eventId ? tapped : '');
      return;
    }
    if (evRow) { openEvent(evRow.getAttribute('data-ev')); return; }

    var recentBtn = closestWith(target, 'data-recent');
    var resultBtn = closestWith(target, 'data-result');
    if (recentBtn) {
      var ri = Number(recentBtn.getAttribute('data-recent'));
      if (ri > 0) chooseLocation(state.data.locations.recent[ri]);
      return;
    }
    if (resultBtn) {
      chooseLocation((loc.results || [])[Number(resultBtn.getAttribute('data-result'))]);
      return;
    }
    var unitsBtn = closestWith(target, 'data-units');
    if (unitsBtn) {
      // Saved on the host, so it survives restarts and applies everywhere.
      // Show the press right away rather than when the host answers, so the
      // button does not pop back out for a moment.
      if (state.data && state.data.settings) {
        state.data.settings.units = unitsBtn.getAttribute('data-units');
        renderDrawer();
      }
      request('POST', 'api/settings', JSON.stringify({ units: unitsBtn.getAttribute('data-units') }), function (answer, raw) {
        if (!answer) return;
        state.data = answer;
        try { localStorage.setItem('statpad.data', raw); } catch (e) { /* ignore */ }
        renderAll();
        renderDrawer();
      });
      return;
    }
    var themeBtn = closestWith(target, 'data-theme');
    if (themeBtn) {
      state.theme = themeBtn.getAttribute('data-theme');
      saveSettings();
      applyTheme();
      renderDrawer();
      return;
    }
    var autoBtn = closestWith(target, 'data-bright-auto');
    if (autoBtn && kiosk) {
      try { kiosk.setBrightnessAuto(autoBtn.getAttribute('data-bright-auto') === '1'); } catch (e) { /* ignore */ }
      renderDrawer();
      return;
    }
    if (target === $('loc-go')) { searchLocation(); return; }
    if (target === $('place')) { openDrawer(true); return; }

    if (boil) {
      state.boilMs = Number(boil.getAttribute('data-boil'));
      saveSettings();
      applyBoil();
      renderDrawer();
    } else if (kset && kiosk) {
      var ks = kioskSettings();
      var key = kset.getAttribute('data-kiosk');
      if (ks) kiosk.setSetting(key, ks[key] + Number(kset.getAttribute('data-delta')));
      renderDrawer();
    } else if (card) {
      var key2 = card.getAttribute('data-day');
      state.selected = key2 === state.data.weather.todayKey ? null : key2;
      state.showAdvice = false;
      renderWeather();
      // A short fade marks the change of day. Opacity only: cheap to draw.
      $('day').classList.remove('swap');
      void $('day').offsetWidth;
      $('day').classList.add('swap');
    } else if (target === $('temp') || $('temp').contains(target)) {
      state.showHourly = !state.showHourly;
      renderWeather();
    } else if (target === $('advisory') || $('advisory').contains(target)) {
      state.showAdvice = !state.showAdvice;
      renderWeather();
    } else if (state.drawerOpen && !$('drawer').contains(target)) {
      openDrawer(false);
    }
  });

  // Settings are hidden at rest. Swipe up from the very bottom edge to open the
  // drawer, swipe down on it to close.
  var drag = null;
  function dragStart(ev, opening) {
    if (closestWith(ev.target, 'data-recent')) return;
    // Dragging the brightness slider must not also drag the drawer shut.
    if (ev.target && ev.target.id === 'bright') return;
    var t = ev.touches ? ev.touches[0] : ev;
    drag = { y: t.clientY, opening: opening };
  }
  function dragMove(ev) {
    if (!drag) return;
    var t = ev.touches ? ev.touches[0] : ev;
    var dy = t.clientY - drag.y;
    if (drag.opening && dy < -30) { openDrawer(true); drag = null; }
    else if (!drag.opening && dy > 40) { openDrawer(false); drag = null; }
  }
  function dragEnd() { drag = null; }
  $('edge').addEventListener('touchstart', function (ev) { dragStart(ev, true); }, { passive: true });
  $('drawer').addEventListener('touchstart', function (ev) { dragStart(ev, false); }, { passive: true });
  $('edge').addEventListener('mousedown', function (ev) { dragStart(ev, true); });
  $('drawer').addEventListener('mousedown', function (ev) { dragStart(ev, false); });
  document.addEventListener('touchmove', dragMove, { passive: true });
  document.addEventListener('mousemove', dragMove);
  document.addEventListener('touchend', dragEnd);
  document.addEventListener('mouseup', dragEnd);

  // With a mouse (previewing on a PC) the lists scroll by click and drag, the
  // way a finger drags them on the tablet.
  var mouseDrag = null;
  document.addEventListener('mousedown', function (ev) {
    var el = ev.target;
    while (el && el !== root && !(el.classList && (el.classList.contains('scroll-x') || el.classList.contains('scroll-y')))) el = el.parentNode;
    if (!el || el === root) return;
    mouseDrag = { el: el, x: ev.clientX, y: ev.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
  });
  document.addEventListener('mousemove', function (ev) {
    if (!mouseDrag) return;
    var dx = (ev.clientX - mouseDrag.x) / canvasScale;
    var dy = (ev.clientY - mouseDrag.y) / canvasScale;
    if (!mouseDrag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    mouseDrag.moved = true;
    mouseDrag.el.classList.add('dragging');
    mouseDrag.el.scrollLeft = mouseDrag.left - dx;
    mouseDrag.el.scrollTop = mouseDrag.top - dy;
  });
  document.addEventListener('mouseup', function () {
    if (!mouseDrag) return;
    mouseDrag.el.classList.remove('dragging');
    // A drag must not also count as a click on whatever was under the pointer.
    if (mouseDrag.moved) suppressClickUntil = Date.now() + 250;
    mouseDrag = null;
  });
  document.addEventListener('click', function (ev) {
    if (Date.now() < suppressClickUntil) { ev.stopPropagation(); ev.preventDefault(); }
  }, true);

  // ---------- fit the fixed canvas to the window ----------

  function fit() {
    var scale = Math.min(window.innerWidth / 1280, window.innerHeight / 800);
    // On the tablet the canvas is the screen, so nothing is scaled at all.
    if (Math.abs(scale - 1) < 0.01 && window.innerWidth <= 1290) {
      canvasScale = 1;
      root.style.transform = '';
      return;
    }
    canvasScale = scale;
    var x = Math.round((window.innerWidth - 1280 * scale) / 2);
    var y = Math.round((window.innerHeight - 800 * scale) / 2);
    root.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')';
  }
  window.addEventListener('resize', fit);
  fit();

  // ---------- timers ----------

  setInterval(renderClock, 1000);

  // A freeze of the page itself leaves a line in the tablet's log. A timer
  // that should run every second and comes back seconds late means the page
  // was stuck. Longer gaps are the screen having been off, not a freeze.
  var lastBeat = Date.now();
  setInterval(function () {
    var now = Date.now();
    var gap = now - lastBeat;
    lastBeat = now;
    if (gap > 3000 && gap < 60000 && kiosk && kiosk.note) {
      try { kiosk.note('page stuck ms=' + gap); } catch (e) { /* ignore */ }
    }
  }, 1000);
  setInterval(load, POLL_MS);
  // Puts the screen back to how it looks at rest: today selected, every
  // toggle button released, settings shut, the day strip starting at tomorrow
  // and the agenda scrolled to the top. The kiosk app calls this when the
  // tablet goes to sleep, so every wake starts from the same familiar screen.
  // Returns true if anything had to change.
  function resetView() {
    var changed = Boolean(state.eventId || state.selected || state.showHourly || state.showAdvice || state.drawerOpen ||
      $('agenda').scrollTop > 0 || $('strip').scrollLeft !== $('strip').__rest);
    state.selected = null;
    state.showHourly = false;
    state.showAdvice = false;
    state.stripDay = '';
    state.eventId = '';
    state.draft = null;
    renderEvent();
    renderAgenda();
    openDrawer(false);
    $('day').classList.remove('swap');
    $('agenda').scrollTop = 0;
    placeClock();
    renderWeather();
    if (changed && kiosk && kiosk.note) {
      try { kiosk.note('view reset to rest'); } catch (e) { /* ignore */ }
    }
    return changed;
  }

  setInterval(function () {
    // Left alone with the screen still on, it drifts back to rest by itself.
    if (state.lastTouch && Date.now() - state.lastTouch > RETURN_TO_TODAY_MS) {
      state.lastTouch = 0;
      resetView();
    }
  }, 30000);

  if (location.hash === '#selftest') {
    var st = document.createElement('script');
    st.src = 'selftest.js';
    document.body.appendChild(st);
  }

  // Fetch all three boil fonts up front, so the first swaps never flash a
  // fallback font.
  if (document.fonts && document.fonts.load) {
    [0, 1, 2].forEach(function (i) { document.fonts.load('30px StatpadHand' + i); });
  }

  if (state.data) renderAll();
  renderClock();
  applyBoil();
  load();

  // Small hook for tests and for poking at states from a browser console.
  window.statpad = { state: state, renderAll: renderAll, openDrawer: openDrawer, reset: resetView, apiDone: apiDone, PROPOSED: PROPOSED };
})();
