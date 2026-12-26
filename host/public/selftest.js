// Development aid, loaded only when the page is opened with #selftest.
// It measures the layout and writes the findings into the page as text, so a
// headless browser can check the page without anyone looking at it.
(function () {
  'use strict';
  var errors = [];
  window.addEventListener('error', function (e) { errors.push(String(e.message)); });
  // An inline style or a third-party request refused by the security policy.
  document.addEventListener('securitypolicyviolation', function (e) { errors.push('policy refused ' + e.violatedDirective + ' ' + (e.blockedURI || '')); });

  function rect(el) {
    var r = el.getBoundingClientRect();
    return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
  }
  function overlaps(a, b) { return a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b; }
  function inside(a, b) { return a.l >= b.l - 1 && a.r <= b.r + 1 && a.t >= b.t - 1 && a.b <= b.b + 1; }

  function measure(label) {
    var $ = function (id) { return document.getElementById(id); };
    var out = { label: label, problems: [], errors: errors.slice() };
    var view = { l: 0, t: 0, r: window.innerWidth, b: window.innerHeight };
    out.view = view.r + 'x' + view.b;
    var left = rect($('left'));
    var right = rect($('right'));
    var ids = ['clock', 'ampm', 'date', 'agenda', 'day-title', 'place', 'advisory', 'temp', 'conditions', 'strip'].filter(function (id) { return $(id).offsetHeight > 0; });
    out.rects = {};
    ids.forEach(function (id) {
      var el = $(id);
      var r = rect(el);
      out.rects[id] = [r.l, r.t, r.r, r.b].join(',');
      if (!inside(r, view)) out.problems.push(id + ' leaves the screen');
      var home = el.closest('#left') ? left : right;
      if (id !== 'strip' && !inside(r, home)) out.problems.push(id + ' leaves its panel');
    });
    if (overlaps(rect($('ampm')), rect($('sky')))) out.problems.push('clock overlaps the sun/moon icon');
    if (overlaps(rect($('date')), rect($('ampm')))) out.problems.push('date overlaps AM/PM');
    if (overlaps(rect($('dateline')), rect($('clock')))) out.problems.push('date overlaps the clock');
    if ($('agenda').scrollTop === 0 && rect($('clock')).b > rect($('agenda').firstElementChild).t) out.problems.push('clock overlaps the first event');
    if ($('conditions').offsetHeight && overlaps(rect($('conditions')), rect($('strip')))) out.problems.push('conditions overlap the day strip');
    if (!$('hourly').hidden && overlaps(rect($('hourly')), rect($('strip')))) out.problems.push('hourly graph overlaps the day strip');
    if (!$('hourly').hidden && rect($('hourly')).b - rect($('hourly')).t < 120) out.problems.push('hourly graph is squeezed to ' + (rect($('hourly')).b - rect($('hourly')).t) + 'px');
    if ($('day').classList.contains('roomy')) {
      // Every advice title has to fit, not only the one showing now.
      var advTitle = document.querySelector('#advisory .adv-title');
      var shownTitle = advTitle.textContent;
      ['Storms', 'Boots', 'Umbrella', 'Bundle up', 'Windy', 'Sunscreen', 'Stay cool', 'All clear'].forEach(function (word) {
        advTitle.textContent = word;
        var spare = $('advisory').clientWidth - advTitle.offsetWidth;
        out.adviceSpare = Math.min(out.adviceSpare === undefined ? spare : out.adviceSpare, spare);
        if (spare < 16) out.problems.push('advice title "' + word + '" is too wide, ' + spare + 'px to spare');
      });
      advTitle.textContent = shownTitle;
      var advIcon = rect(document.querySelector('#advisory svg'));
      out.adviceRows = [rect($('advisory')).t, advIcon.t, advIcon.b, rect(advTitle).t, rect(advTitle).b, rect($('advisory')).b].join(',');
      var free = rect($('strip')).t - rect($('conditions')).b;
      if (free > 60) out.problems.push('at rest ' + free + 'px sits empty under the conditions');
      if ($('temp').scrollHeight > $('temp').clientHeight + 2) out.problems.push('temperature content is taller than its button');
      var num = document.querySelector('#temp .t-num').getBoundingClientRect();
      out.tempDigits = Math.round(num.height) + 'px tall, ' + Math.round(num.width) + ' wide in ' + $('temp').clientWidth;
    }
    var t = $('temp');
    // Three-character temperatures are the widest. The sum of the parts is
    // compared, since centered content can spill on the left unnoticed.
    var nums = [t.querySelector('.t-num')].concat([].slice.call(t.querySelectorAll('.t-range span')));
    var real = nums.map(function (el) { return el.textContent; });
    ['100', '-18'].forEach(function (n) {
      nums.forEach(function (el, i) { el.textContent = i ? real[i].charAt(0) + ' ' + n + '°' : n; });
      var box = t.getBoundingClientRect();
      [].forEach.call(t.querySelectorAll('svg, .t-num, .t-unit, .t-range span'), function (el) {
        var b = el.getBoundingClientRect();
        var gap = Math.round(Math.min(b.left - box.left, box.right - b.right, b.top - box.top, box.bottom - b.bottom));
        if (b.left < box.left + 5 || b.right > box.right - 5) out.problems.push('at ' + n + ' degrees the temperature box is too tight, ' + gap + 'px');
        if (out.tempGap === undefined || Math.min(b.left - box.left, box.right - b.right) < out.tempGap) out.tempGap = Math.round(Math.min(b.left - box.left, box.right - b.right));
      });
    });
    nums.forEach(function (el, i) { el.textContent = real[i]; });
    [].forEach.call(t.querySelectorAll('.t-range span'), function (el) {
      if (el.offsetHeight > 70) out.problems.push('a high or low wraps onto two lines');
    });
    [].forEach.call(document.querySelectorAll('.ev'), function (ev, i) {
      if (ev.scrollWidth > ev.clientWidth + 1) out.problems.push('event ' + i + ' overflows');
    });
    [].forEach.call(document.querySelectorAll('.dcard, .cond, #advisory'), function (el) {
      if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 8) out.problems.push((el.id || el.className) + ' content overflows by ' + (el.scrollWidth - el.clientWidth) + 'x' + (el.scrollHeight - el.clientHeight));
    });
    // Decorations may only live inside the two scrolling lists.
    [].forEach.call(document.querySelectorAll('.deco'), function (el) {
      if (!el.closest('#agenda') && !el.closest('#strip')) out.problems.push('a decoration sits outside the scrolling lists');
    });
    if (!document.querySelectorAll('#agenda .deco').length) out.problems.push('no decorations in the agenda');
    [].forEach.call(document.querySelectorAll('.ag-day'), function (row, i) {
      var d = row.querySelector('.deco');
      if (d && overlaps(rect(d), rect(row.querySelector('span')))) out.problems.push('agenda decoration ' + i + ' overlaps its heading text');
      if (d && rect(d).r > rect($('agenda')).r) out.problems.push('agenda decoration ' + i + ' pokes out of the agenda');
    });
    [].forEach.call(document.querySelectorAll('#strip .deco'), function (d, i) {
      if (rect(d).t < rect($('strip')).t || rect(d).b > rect($('strip')).b) out.problems.push('strip decoration ' + i + ' is cut off');
    });
    if (!document.querySelectorAll('#strip .deco').length) out.problems.push('no decorations in the day strip');
    out.counts = {
      events: document.querySelectorAll('.ev').length,
      urgent: document.querySelectorAll('.ev.urgent').length,
      next: document.querySelectorAll('.ev.next').length,
      dayCards: document.querySelectorAll('.dcard').length,
      visibleCards: [].filter.call(document.querySelectorAll('.dcard'), function (c) { return inside(rect(c), rect($('strip'))); }).length,
      hourBars: document.querySelectorAll('.hbar').length,
      icons: document.querySelectorAll('svg.ic').length,
      decor: document.querySelectorAll('.deco').length,
    };
    out.text = {
      time: $('time').textContent + ' ' + $('ampm').textContent,
      date: $('date').textContent,
      title: $('day-title').textContent,
      temp: $('temp').textContent,
      advisory: $('advisory').textContent,
      note: $('note').hidden ? '' : $('note').textContent,
      decor: document.getElementById('root').getAttribute('data-decor'),
      font: getComputedStyle($('time')).fontFamily.split(',')[0],
      fontsLoaded: document.fonts ? [].map.call(document.fonts, function (f) { return f.family + ':' + f.status; }).join(' ') : 'n/a',
    };
    return out;
  }

  function run() {
    var results = [measure('at rest')];
    document.getElementById('temp').click();
    results.push(measure('hourly open'));
    document.getElementById('advisory').click();
    results.push(measure('hourly and advice open'));
    document.getElementById('temp').click();
    results.push(measure('advice open'));
    document.getElementById('temp').click();
    document.getElementById('temp').click();
    document.getElementById('advisory').click();
    // Drag the strip somewhere, tap a day, and the strip must not move.
    var stripEl = document.getElementById('strip');
    stripEl.scrollLeft = 20;
    var card = document.querySelectorAll('.dcard:not(.past)')[2];
    if (card) {
      card.click();
      var r = measure('another day selected');
      if (stripEl.scrollLeft !== 20) r.problems.push('tapping a day moved the strip from 20 to ' + stripEl.scrollLeft);
      results.push(r);
    }
    var past = document.querySelector('.dcard.past');
    if (past) {
      past.click();
      var pr = measure('past day selected');
      var labels = [].map.call(document.querySelectorAll('.cond-label'), function (l) { return l.textContent; }).join(',');
      if (labels !== 'Humidity,Feels like,Wind') pr.problems.push('past day conditions are ' + labels);
      results.push(pr);
    }
    document.getElementById('drawer').style.transition = 'none';
    window.statpad.openDrawer(true);
    var d = document.getElementById('drawer').getBoundingClientRect();
    // The look, tried before the drag below, which mutes taps for a moment: light is ink on paper, dark is the reverse, and each button works.
    var lookProblems = [];
    var bright = function (color) {
      var n = color.match(/\d+/g);
      return n ? Number(n[0]) + Number(n[1]) + Number(n[2]) : -1;
    };
    var tapLook = function (name) {
      var b = document.querySelector('[data-theme="' + name + '"]');
      if (!b) { lookProblems.push('no ' + name + ' button'); return; }
      b.click();
      var on = document.querySelector('[data-theme].on');
      if (!on || on.getAttribute('data-theme') !== name) lookProblems.push(name + ' is not marked after tapping it');
    };
    var before = window.statpad.state.theme;
    tapLook('light');
    var paper = bright(getComputedStyle(document.body).backgroundColor);
    var ink = bright(getComputedStyle(document.body).color);
    if (!(paper > 600 && ink < 200)) lookProblems.push('light look is not dark ink on a pale page: page ' + paper + ', ink ' + ink);
    tapLook('dark');
    paper = bright(getComputedStyle(document.body).backgroundColor);
    ink = bright(getComputedStyle(document.body).color);
    if (!(paper < 60 && ink > 600)) lookProblems.push('dark look is not pale ink on a dark page: page ' + paper + ', ink ' + ink);
    tapLook(before);
    var locProblems = [];
    if (!document.querySelectorAll('#loc-recent .loc-btn').length) locProblems.push('no saved location buttons');
    if (!document.querySelector('#loc-recent .loc-btn.on')) locProblems.push('current location is not marked');
    var input = document.getElementById('loc-input').getBoundingClientRect();
    if (input.width < 200 || input.bottom > window.innerHeight || input.top < 0) locProblems.push('search box is off screen');
    if (d.height > window.innerHeight) locProblems.push('drawer is taller than the screen');
    if (document.querySelectorAll('[data-units]').length !== 2 || document.querySelectorAll('[data-units].on').length !== 1) locProblems.push('temperature unit buttons are missing or none is marked');
    // A short, slow drag on a saved place must settle back and remove nothing.
    var saved = document.querySelectorAll('#loc-recent .loc-btn');
    var target = saved[saved.length - 1];
    var box = target.getBoundingClientRect();
    var fire = function (type, dx) {
      (type === 'mousedown' ? target : document).dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: box.left + 20 + dx, clientY: box.top + 20 }));
    };
    fire('mousedown', 0); fire('mousemove', 15); fire('mousemove', 30); fire('mouseup', 30);
    if (target.style.transform !== '' || target.style.opacity === '0') locProblems.push('a short drag did not settle back');
    if (document.querySelectorAll('#loc-recent .loc-btn').length !== saved.length) locProblems.push('a short drag removed a place');
    if (document.querySelectorAll('[data-boil]').length !== 4) locProblems.push('expected four boil choices');
    results.push({ label: 'location picker', problems: locProblems, saved: document.querySelectorAll('#loc-recent .loc-btn').length });
    results.push({ label: 'look', problems: lookProblems });
    results.push({ label: 'drawer', height: Math.round(d.height), rows: document.querySelectorAll('.set-row').length, problems: document.getElementById('drawer').classList.contains('open') ? [] : ['drawer did not open'] });
    // Mess everything up, reset, and the screen must be back at rest.
    // The drag above mutes clicks for a moment, as it should. Wait it out.
    setTimeout(function () {
    var st = window.statpad.state;
    var ep = [];
    var pane = document.getElementById('event-pane');
    // Looked at as plain read-only events first, whatever the host allows.
    st.data.calendar = { canEdit: false, calendars: [], problem: '' };
    window.statpad.renderAll();
    var rows = document.querySelectorAll('.ev');
    if (rows.length < 2) ep.push('fewer than two events to try');
    else {
      rows[0].click();
      var right = document.getElementById('right').getBoundingClientRect();
      var pr = pane.getBoundingClientRect();
      if (pane.hidden) ep.push('tapping an event did not open it');
      if (Math.abs(pr.width - right.width) > 1 || Math.abs(pr.height - right.height) > 1) ep.push('the event does not cover the whole weather side');
      if (pane.querySelector('.ep-title').textContent !== rows[0].querySelector('.ev-title').textContent) ep.push('wrong event shown');
      if (document.querySelectorAll('.ev.sel').length !== 1) ep.push('the open event is not marked in the list');
      var filler = document.createElement('div');
      filler.className = 'ep-text';
      filler.textContent = new Array(200).join('long notes ');
      pane.appendChild(filler);
      pane.scrollTop = 200;
      if (pane.scrollTop !== 200) ep.push('long event details cannot be scrolled');
      if (pane.scrollWidth > pane.clientWidth) ep.push('event details spill sideways');
      pane.removeChild(filler);
      pane.querySelector('.ep-title').click();
      if (pane.hidden) ep.push('a tap inside the event closed it');
      document.querySelectorAll('.ev')[1].click();
      if (pane.hidden || pane.querySelector('.ep-title').textContent !== document.querySelectorAll('.ev')[1].querySelector('.ev-title').textContent) ep.push('tapping another event did not switch to it');
      document.querySelectorAll('.ev')[1].click();
      if (!pane.hidden) ep.push('tapping the open event again did not close it');
      document.querySelectorAll('.ev')[0].click();
      document.getElementById('time').click();
      if (!pane.hidden || document.querySelector('.ev.sel')) ep.push('a tap outside did not close it');
      document.querySelectorAll('.ev')[0].click();
    }
    results.push({ label: 'event opened', problems: ep });

    // The editor, tried on a pretend editable event. Nothing is saved.
    var edp = [];
    st.eventId = '';
    window.statpad.reset();
    var first = st.data.agenda[0].events[0];
    st.data.calendar = { canEdit: true, calendars: [{ id: 'x', name: 'x', primary: true }], problem: '' };
    first.edit = { calendarId: 'x', eventId: 'y', calendar: 'x', canEdit: true, repeats: false, startKey: st.data.agenda[0].key, endKey: st.data.agenda[0].key, startMin: 600, endMin: 660, reminders: [30] };
    var click = function (what) { pane.querySelector('[data-ed="' + what + '"]').click(); };
    var value = function (n) { return pane.querySelectorAll('.ed-value')[n].textContent; };
    document.querySelector('.ev').click();
    if (!document.getElementById('ed-title')) edp.push('an editable event did not open the editor');
    else {
      if (document.getElementById('ed-title').value !== first.title) edp.push('the title field does not hold the title');
      document.getElementById('ed-title').value = 'Typed';
      click('start:15');
      if (value(1) !== '10:15 AM' || value(2) !== '11:15 AM') edp.push('moving the start did not keep the length: ' + value(1) + ' to ' + value(2));
      click('end:-60'); click('end:-60');
      if (value(2) !== '10:15 AM') edp.push('the end went before the start: ' + value(2));
      if (document.getElementById('ed-title').value !== 'Typed') edp.push('typed text was lost on a tap');
      var dayBefore = value(0);
      click('day:1');
      if (value(0) === dayBefore) edp.push('the day did not change');
      click('rem:30'); click('rem:60');
      if (st.draft.reminders.join() !== '60') edp.push('reminders did not toggle: ' + st.draft.reminders.join());
      [].forEach.call(pane.querySelectorAll('.ed-row'), function (row) {
        if (row.classList.contains('top')) {
          var lines = {};
          [].forEach.call(row.querySelectorAll('.btn'), function (b) { lines[Math.round(b.getBoundingClientRect().top / 20)] = 1; });
          if (Object.keys(lines).length !== 2) edp.push('the repeat choices take ' + Object.keys(lines).length + ' lines');
          return;
        }
        var tops = [].map.call(row.children, function (c) { return Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2); });
        if (Math.max.apply(null, tops) - Math.min.apply(null, tops) > 12) edp.push('a row wraps onto a second line: ' + row.querySelector('.ed-label').textContent);
        if (row.lastElementChild.getBoundingClientRect().right > pane.getBoundingClientRect().right - 30) edp.push('a row runs past the edge: ' + row.querySelector('.ed-label').textContent);
      });
      var del = pane.querySelector('[data-ed="delete"]').getBoundingClientRect();
      var sav = pane.querySelector('[data-ed="save"]').getBoundingClientRect();
      if (del.left - sav.right < 200) edp.push('Delete is too close to Save');
      var acts = pane.querySelector('.ed-actions').getBoundingClientRect();
      if (acts.bottom > pane.getBoundingClientRect().bottom) edp.push('Save is below the fold by ' + Math.round(acts.bottom - pane.getBoundingClientRect().bottom) + ' px');
      click('allday');
      if (pane.querySelectorAll('.ed-value').length !== 2) edp.push('all day still shows times');
      click('delete');
      if (pane.querySelector('[data-ed="delete"]').textContent !== 'Really delete?') edp.push('delete does not ask first');
      // A repeating event: Save opens into three choices that fit on one line.
      st.draft.repeats = true;
      click('save');
      var three = pane.querySelectorAll('.ed-choice .btn');
      if (three.length !== 3 || pane.querySelector('[data-ed="save"]')) edp.push('Save on a repeating event did not become three choices');
      else {
        var paneBox = pane.getBoundingClientRect();
        if (three[2].getBoundingClientRect().right > paneBox.right - 30) edp.push('the three choices run past the edge');
        if (Math.abs(three[0].getBoundingClientRect().top - three[2].getBoundingClientRect().top) > 2) edp.push('the three choices wrap');
        if (three[0].getBoundingClientRect().bottom > paneBox.bottom) edp.push('the three choices are below the fold');
        click('day:1');
        if (!pane.querySelector('[data-ed="save"]')) edp.push('another tap did not bring Save back');
        click('delete');
        if (pane.querySelectorAll('.ed-choice .btn.danger').length !== 3) edp.push('Delete on a repeating event did not become three choices');
        click('day:-1');
      }
      // Changing how often it repeats leaves no "just this one".
      st.draft.repeats = true;
      st.draft.repeat0 = 'biweekly'; st.draft.repeat = 'biweekly';
      click('repeat:monthly');
      if (!pane.querySelector('[data-ed="repeat:monthly"]').classList.contains('on')) edp.push('the repeat choice did not take');
      click('save');
      if (pane.querySelectorAll('.ed-choice .btn').length !== 2 || pane.querySelector('[data-ed="scope:one"]')) edp.push('a changed repeat still offers just this one');
      click('repeat:biweekly');
      st.draft.repeat0 = 'none'; st.draft.repeat = 'none';
      st.draft.repeats = false;
      window.statpad.renderAll();
      if (!document.getElementById('ed-title') || document.getElementById('ed-title').value !== 'Typed') edp.push('a background refresh wiped the editor');
      var pb = pane.getBoundingClientRect();
      [].forEach.call(pane.querySelectorAll('.btn, .ed-input'), function (el) {
        var b = el.getBoundingClientRect();
        if (b.left < pb.left || b.right > pb.right + 1) edp.push('a control sticks out sideways: ' + (el.getAttribute('data-ed') || el.id));
      });
    }
    document.getElementById('time').click();
    if (st.draft || !pane.hidden) edp.push('a tap outside did not close the editor');
    var plus = document.querySelector('.ev-new');
    if (!plus) edp.push('no new-event button');
    else {
      var pb2 = plus.getBoundingClientRect();
      var ab = document.getElementById('agenda').getBoundingClientRect();
      if (Math.abs((pb2.left + pb2.right) / 2 - (ab.left + ab.right) / 2) > 6) edp.push('the new-event button is not centered');
      if (plus.scrollWidth > plus.clientWidth) edp.push('the new-event label touches its border');
      plus.click();
      if (!st.draft || st.draft.eventId || pane.querySelector('[data-ed="delete"]')) edp.push('the new-event button did not open a blank event');
      click('save');
      if (pane.querySelector('.ed-msg').textContent !== 'Give it a title first.') edp.push('saving without a title was not stopped');
      document.getElementById('time').click();
    }
    delete first.edit;
    st.data.calendar.canEdit = false;
    window.statpad.renderAll();
    if (document.querySelector('.ev-new')) edp.push('the new-event button shows without the Google connection');
    results.push({ label: 'event editor', problems: edp });
    document.querySelectorAll('.ev')[0].click();

    // The clock: every time of day and every date has to fit, and scrolling the
    // agenda folds it by exactly the distance scrolled.
    var ck = [];
    var get = function (id) { return document.getElementById(id); };
    var keepTime = [get('time').className, get('time').innerHTML, get('date').textContent];
    var widest = 0;
    for (var h = 1; h <= 12; h += 1) {
      for (var m = 0; m < 60; m += 1) {
        get('time').className = h > 9 ? 'wide' : '';
        get('time').innerHTML = h + '<span class="colon">:</span>' + (m < 10 ? '0' : '') + m;
        widest = Math.max(widest, get('time').offsetWidth);
      }
    }
    if (widest > get('clock').offsetWidth) ck.push('the widest time needs ' + widest + 'px');
    get('time').className = keepTime[0];
    get('time').innerHTML = keepTime[1];
    var tightest = 999;
    for (var dd = 0; dd < 366; dd += 1) {
      get('date').textContent = new Date(2028, 0, 1 + dd).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
      tightest = Math.min(tightest, get('ampm').getBoundingClientRect().left - get('date').getBoundingClientRect().right);
    }
    if (tightest < 12) ck.push('the longest date leaves ' + Math.round(tightest) + 'px before AM/PM');
    get('date').textContent = keepTime[2];
    var list = get('agenda');
    var folds = [0, 40, 110, 200].map(function (top) {
      list.scrollTop = top;
      list.dispatchEvent(new Event('scroll'));
      var c = get('clock').getBoundingClientRect();
      var d = get('cover').getBoundingClientRect();
      if (list.scrollTop !== top) ck.push('the agenda is too short to test a scroll of ' + top);
      if (c.bottom > d.bottom) ck.push('the clock pokes out of its cover at ' + top);
      if (top >= 110 && d.bottom > list.getBoundingClientRect().top) ck.push('the clock covers events at ' + top);
      if (top < 110 && d.bottom > list.firstElementChild.getBoundingClientRect().top) ck.push('the clock covers the first event at ' + top);
      return Math.round(c.height) + '/' + Math.round(d.bottom);
    });
    results.push({ label: 'clock folds with the agenda', problems: ck, widest: widest, tightest: Math.round(tightest), folds: folds });

    document.getElementById('agenda').scrollTop = 120;
    document.getElementById('strip').scrollLeft = 300;
    document.getElementById('temp').click();
    var again = window.statpad.reset();
    var rp = [];
    if (!again) rp.push('reset reported nothing to do');
    if (st.eventId || !pane.hidden) rp.push('an event is still open');
    if (st.selected || st.showHourly || st.showAdvice || st.drawerOpen) rp.push('a selection or toggle survived the reset');
    if (document.querySelectorAll('.btn.on').length !== document.querySelectorAll('#drawer .btn.on').length) rp.push('a button is still pressed');
    if (document.getElementById('agenda').scrollTop !== 0) rp.push('agenda is not at the top');
    if (Math.round(document.getElementById('clock').getBoundingClientRect().height) !== 200) rp.push('the clock did not grow back');
    if (document.getElementById('day-title').textContent !== 'Today') rp.push('today is not selected');
    var strip = document.getElementById('strip').getBoundingClientRect();
    var firstFull = [].filter.call(document.querySelectorAll('.dcard'), function (c) { var b = c.getBoundingClientRect(); return b.left >= strip.left; })[0];
    var upcoming = document.querySelector('.dcard:not(.past)');
    if (firstFull !== upcoming) rp.push('the first fully shown day tile is not the next day');
    if (document.getElementById('drawer').classList.contains('open')) rp.push('settings are still open');
    if (window.statpad.reset()) rp.push('a second reset still found something to change');
    results.push({ label: 'reset to rest', problems: rp });

    var pre = document.createElement('pre');
    pre.id = 'selftest';
    pre.textContent = JSON.stringify(results);
    document.body.appendChild(pre);
    }, 400);
  }

  var tries = 0;
  (function wait() {
    tries += 1;
    if (window.statpad && window.statpad.state.data && window.statpad.state.data.weather) return setTimeout(run, 600);
    if (tries > 40) {
      var pre = document.createElement('pre');
      pre.id = 'selftest';
      pre.textContent = JSON.stringify([{ label: 'no data', errors: errors }]);
      return document.body.appendChild(pre);
    }
    setTimeout(wait, 250);
  })();
})();
