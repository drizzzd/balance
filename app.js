/* Balance — app UI. All data lives in this device's localStorage. */
(function () {
  'use strict';
  var C = window.BalanceCore;
  var KEY = 'balance.v1', UI_KEY = 'balance.ui';
  var state, ui = { tab: 'today', installDismissed: false, principlesOpen: false };
  var sheet = null, draft = {}, confirmFn = null;
  var dad = null; // read-only snapshot being viewed by Dad (never saved)
  var $ = function (s) { return document.querySelector(s); };
  var now = function () { return Date.now(); };

  /* ---------- storage ---------- */
  function load() {
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { raw = null; }
    state = C.normalize(raw, now());
    try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY)) || {}); } catch (e) {}
    ui.tab = ui.tab || 'today';
  }
  function save() {
    if (dad) return;
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('Could not save — storage is full or blocked.'); }
  }
  function saveUi() { try { localStorage.setItem(UI_KEY, JSON.stringify({ tab: ui.tab, installDismissed: ui.installDismissed })); } catch (e) {} }
  function ensureDay() {
    if (dad) return;
    if (C.rollover(state, now())) {
      save();
      if (state.notice) { toast(state.notice); state.notice = ''; save(); }
      closeSheet();
    }
  }
  function commit(msg) { save(); render(); if (msg) toast(msg); }

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function minsLeft(m) { return Math.max(0, Math.ceil(m - 1e-6)); }
  function isStandalone() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; }
  function fmtDateLong(iso) { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
  function keyToLabel(k, opts) { return C.parseKey(k).toLocaleDateString(undefined, opts || { weekday: 'long', month: 'long', day: 'numeric' }); }
  var I = {
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
    stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.2"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    share: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v9h14v-9h-1"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>'
  };
  function toggleHtml(action, on, extra) {
    return '<label class="toggle"><input type="checkbox" data-change="' + action + '"' + (extra || '') + (on ? ' checked' : '') + '><i></i></label>';
  }

  /* ---------- toast & alert ---------- */
  var toastT;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('on'); }, 3200);
  }
  function showAlert(title, body) {
    $('#alert-title').textContent = title; $('#alert-body').textContent = body; $('#alert').classList.add('on');
    if (navigator.vibrate) try { navigator.vibrate([200, 100, 200]); } catch (e) {}
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      navigator.serviceWorker.ready.then(function (r) { r.showNotification('Balance — ' + title, { body: body, icon: 'icons/icon-192.png', tag: 'balance-time' }); }).catch(function () {});
    }
  }

  /* ---------- render ---------- */
  var TITLES = { today: 'Today', log: 'Activity Log', morning: 'Morning Preflight', agreement: 'Agreement' };
  function render() {
    if (dad) return renderDad();
    var n = now(), c = C.compute(state, n);
    $('#hdr-eyebrow').textContent = keyToLabel(state.day.date, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + (c.weekend ? 'Weekend' : 'Weekday');
    $('#hdr-title').textContent = TITLES[ui.tab];
    document.querySelectorAll('nav.tabs button').forEach(function (b) {
      var on = b.getAttribute('data-tab') === ui.tab;
      b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    var html = ui.tab === 'log' ? viewLog(c, n) : ui.tab === 'morning' ? viewMorning(c) : ui.tab === 'agreement' ? viewAgreement(c) : viewToday(c, n);
    $('#view').innerHTML = html;
    document.title = state.timer ? timerTitle(c, n) : 'Balance';
  }
  function timerTitle(c, n) {
    var t = state.timer, el = C.fmtClockMs(C.timerElapsed(t, n));
    return el + ' · ' + (t.kind === 'gaming' ? 'Gaming' : t.kind === 'other' ? 'Screens' : 'Activity');
  }

  /* Today */
  function viewToday(c, n) {
    var h = '<div class="stack">';
    if (!isStandalone() && !ui.installDismissed) h += installCard();
    h += preflightCard(c);
    h += timerCard(c, n);
    if (c.training) h += trainingCard();
    h += balanceCard('gaming', c, n) + balanceCard('other', c, n) + earnedCard(c);
    if (c.overLimit >= 1) h += '<div class="card warn"><h3>Over today\'s limit by ' + C.fmtMin(c.overLimit) + '</h3><p class="small muted" style="margin-top:4px">Log it honestly — talk it through with Dad when you review the day.</p></div>';
    h += screenLogCard();
    h += flexibilityCard(c);
    h += summaryCard(c);
    return h + '</div>';
  }

  function checkItems(cl, readOnly) {
    return cl.items.map(function (it) {
      return '<' + (readOnly ? 'div' : 'button') + ' class="check' + (it.done ? ' on' : '') + '"' + (readOnly ? '' : ' data-action="check" data-id="' + it.id + '"' + (it.locked ? ' disabled' : '')) +
        '><span class="box">' + I.check + '</span><span class="label">' + esc(it.label) +
        (it.locked ? '<br><span class="small muted">Set from bedtime and wake-up times</span>' : '') + '</span></' + (readOnly ? 'div' : 'button') + '>';
    }).join('');
  }
  function preflightCard(c) {
    if (!c.schoolDay) return '';
    var cl = c.checklist;
    if (cl.complete) {
      return '<button class="card tint row" style="text-align:left;width:100%" data-action="tab" data-tab="morning"><span class="box on">' + I.check + '</span>' +
        '<div style="flex:1"><h3>Preflight complete</h3><p class="small muted">Ready means ready.' + (cl.sleepMins !== null ? ' Slept ' + C.fmtSleep(cl.sleepMins) + '.' : '') + '</p></div>' + I.chevron + '</button>';
    }
    return '<div class="card' + (c.schoolMorning ? ' warn' : '') + '"><div class="row between"><h2>Morning Preflight</h2><span class="pill num">' + cl.count + ' of ' + cl.total + '</span></div>' +
      '<p class="small muted" style="margin-top:4px">' + (cl.sleepShort ? 'Under eight hours of sleep — skip morning recreational screens today.' : 'Complete every item before recreational screens on school mornings.') + '</p>' +
      '<div class="bar green" style="margin:12px 0 4px"><i style="width:' + Math.round(cl.count / cl.total * 100) + '%"></i></div>' +
      '<div>' + checkItems(cl, false) + '</div>' +
      '<button class="linkbtn" data-action="tab" data-tab="morning">Enter bedtime and wake-up times</button></div>';
  }

  function installCard() {
    return '<div class="card tint"><div class="row between"><h3>Add Balance to your Home Screen</h3>' +
      '<button class="linkbtn" data-action="dismiss-install">Not now</button></div>' +
      '<ol class="small" style="margin:10px 0 0;padding-left:20px;line-height:1.7">' +
      '<li>Open this page in <b>Safari</b>.</li>' +
      '<li>Tap the <b>Share</b> button ' + I.share + '</li>' +
      '<li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>' +
      '<li>Open <b>Balance</b> from your Home Screen.</li></ol>' +
      '<p class="hint">Install first, then start tracking: the Home Screen app keeps its own copy of your data, separate from Safari. Everything stays on this phone.</p></div>';
  }

  function timerCard(c, n) {
    var t = state.timer; if (!t) return '';
    var el = C.timerElapsed(t, n), pause = t.paused
      ? '<button class="btn" data-action="timer-resume">' + I.play + 'Resume</button>'
      : '<button class="btn" data-action="timer-pause">' + I.pause + 'Pause</button>';
    if (t.kind === 'activity') {
      var credit = Math.floor(el / C.MIN / C.STEP) * C.STEP;
      return '<div class="card timer"><div class="row between"><span class="small" style="font-weight:600">' + esc(C.catName(t.cat)) + '</span>' +
        (t.paused ? '<span class="pill">Paused</span>' : '<span class="small muted">Activity timer</span>') + '</div>' +
        '<div class="clock">' + C.fmtClockMs(el) + '</div>' +
        '<p class="small muted">' + (t.desc ? esc(t.desc) + ' · ' : '') + 'Credit so far: ' + credit + ' min (15-minute blocks)</p>' +
        '<div class="btns">' + pause + '<button class="btn primary" data-action="timer-end">' + I.stop + 'Finish</button></div></div>';
    }
    var rem = c[t.kind].remaining * C.MIN, over = rem <= 0;
    return '<div class="card timer' + (over ? ' over' : '') + '"><div class="row between"><span class="small" style="font-weight:600">' + (t.kind === 'gaming' ? 'Gaming' : 'Other screens') + '</span>' +
      (t.paused ? '<span class="pill">Paused</span>' : '<span class="small muted">Elapsed</span>') + '</div>' +
      '<div class="clock">' + C.fmtClockMs(el) + '</div>' +
      '<p class="small muted">' + (over ? 'Time\'s up — please end this session.' : C.fmtClockMs(rem) + ' remaining') + '</p>' +
      '<div class="btns">' + pause + '<button class="btn primary" data-action="timer-end">' + I.stop + 'End session</button></div></div>';
  }

  function trainingCard() {
    var d = state.day.training, ex = d.exception;
    return '<div class="card' + (d.done ? ' tint' : '') + '">' +
      '<div class="row between"><span class="eyebrow">Today\'s commitment</span>' + (d.done ? '<span class="pill green">Completed</span>' : ex ? '<span class="pill">Excused</span>' : '') + '</div>' +
      '<button class="check' + (d.done ? ' on' : '') + '" data-action="training-toggle" style="padding-bottom:4px;border-top:0"' + (ex ? ' disabled' : '') + '>' +
      '<span class="box">' + I.check + '</span><span class="label"><b>' + esc(state.config.trainingLabel) + '</b><br><span class="small muted">' +
      'Counts as ' + C.roundStep(state.config.trainingMinutes) + ' min of physical exercise' + '</span></span></button>' +
      '<div class="chips" style="margin-top:10px">' + ['Illness', 'Injury', 'Session canceled'].map(function (r) {
        return '<button class="chip' + (ex === r ? ' on' : '') + '" data-action="training-exception" data-reason="' + r + '">' + r + '</button>';
      }).join('') + '</div></div>';
  }

  function balanceCard(kind, c, n) {
    var b = c[kind], label = kind === 'gaming' ? 'Gaming' : 'Other screens';
    var total = b.used + b.remaining, pct = total > 0 ? Math.min(100, b.used / total * 100) : (b.used > 0 ? 100 : 0);
    var running = state.timer && state.timer.kind === kind;
    var can = C.canStart(state, kind, n);
    var earnedNote = kind === 'other' && !b.earnable ? 'earned time is for gaming on weekends' : (c.earned.left >= 1 ? '+ ' + minsLeft(c.earned.left) + ' earned available' : 'no earned time available yet');
    var h = '<div class="card"><div class="row between"><h2>' + label + '</h2><span class="small muted num">' + b.guaranteed + ' min guaranteed' + '</span></div>' +
      '<div style="margin-top:12px" class="big">' + minsLeft(b.remaining) + '<small>min left</small></div>' +
      '<div class="bar' + (b.remaining <= 0 && b.used > 0 ? ' over' : '') + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span class="num">Used ' + C.fmtMin(b.used) + (b.earnedUsed >= 1 ? ' (' + Math.round(b.earnedUsed) + ' earned)' : '') + '</span><span>' + earnedNote + '</span></div>';
    if (kind === 'other') h += '<p class="hint">TV, streaming, YouTube, social media and recreational browsing on any device. Family movie time doesn\'t count.</p>';
    if (running) h += '<div class="btns"><span class="pill green" style="justify-content:center;min-height:44px">Running now</span></div>';
    else {
      h += '<div class="btns"><button class="btn primary" data-action="start" data-kind="' + kind + '"' + (can.ok ? '' : ' disabled') + '>' + I.play + 'Start ' + (kind === 'gaming' ? 'Gaming' : 'Other Screens') + '</button></div>';
      if (!can.ok && !state.timer) h += '<p class="hint warn">' + esc(can.reason) + '</p>';
    }
    return h + '</div>';
  }

  function earnedCard(c) {
    var e = c.earned, pct = e.cap ? e.approved / e.cap * 100 : 0;
    var h = '<div class="card"><div class="row between"><h2>Earned bonus</h2><span class="small muted num">up to ' + e.cap + ' min</span></div>' +
      '<div style="margin-top:12px" class="big">' + minsLeft(e.left) + '<small>min available</small></div>' +
      '<div class="bar green"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span class="num">Earned ' + Math.round(e.approved) + ' · used ' + Math.round(e.used) + '</span><span>' + C.fmtMin(c.activityMinutes) + ' activity</span></div>';
    if (e.pending >= 1) h += '<p class="hint">' + Math.round(e.pending) + ' min waiting for parent approval. <button class="linkbtn" data-action="tab" data-tab="log">Review</button></p>';
    else if (!c.activityMinutes) h += '<p class="hint">Every minute of qualifying activity earns one minute — shared between gaming and other screens.</p>';
    h += '<div class="btns"><button class="btn" data-action="open-activity" data-mode="timer">' + I.play + 'Start Activity</button><button class="btn" data-action="open-activity" data-mode="log">' + I.plus + 'Log Time</button></div>';
    return h + '</div>';
  }

  function screenLogCard() {
    var s = state.day.sessions;
    var h = '<div class="card"><div class="row between"><h3>Screen log</h3><button class="btn sm" data-action="open-session">' + I.plus + 'Add time</button></div>';
    if (!s.length) h += '<p class="small muted" style="margin-top:8px">Finished sessions appear here. Tap one to correct it.</p>';
    else {
      h += '<div class="list" style="margin-top:6px">';
      s.slice().reverse().forEach(function (x) {
        var when = x.startedAt ? new Date(x.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Manual entry';
        h += '<button class="item" style="background:none;border-left:0;border-right:0;border-bottom:0;text-align:left;width:100%" data-action="edit-session" data-id="' + x.id + '">' +
          '<div class="grow"><div class="title">' + (x.type === 'gaming' ? 'Gaming' : 'Other screens') + '</div><div class="sub">' + when + (x.note ? ' · ' + esc(x.note) : '') + (x.edited ? ' · corrected' : '') + '</div></div>' +
          '<span class="num" style="font-weight:600">' + C.fmtMin(x.ms / C.MIN) + '</span>' + I.chevron + '</button>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  function flexibilityCard(c) {
    var d = state.day;
    var h = '<div class="card"><h3>Flexibility</h3>';
    if (!c.weekend) h += '<div class="row between" style="margin-top:12px"><div><div style="font-weight:600">No school today</div><div class="small muted">Turns off the morning checklist requirement</div></div>' + toggleHtml('no-school', d.noSchool) + '</div>';
    if (d.exceptions.length) {
      h += '<div class="list" style="margin-top:10px">';
      d.exceptions.forEach(function (e) {
        var bits = []; if (+e.gaming) bits.push('+' + e.gaming + ' gaming'); if (+e.other) bits.push('+' + e.other + ' other screens');
        h += '<div class="item"><div class="grow"><div class="title">' + esc(e.text) + '</div><div class="sub">' + (bits.join(' · ') || 'Agreed together') + '</div></div>' +
          '<button class="mini" data-action="del-exception" data-id="' + e.id + '" aria-label="Remove">Remove</button></div>';
      });
      h += '</div>';
    }
    h += '<div class="btns"><button class="btn ghost" data-action="open-exception">' + I.plus + 'Record an agreed exception</button></div>' +
      '<p class="hint">Special occasions, difficult days, plans with friends — agree together, then note it here.</p></div>';
    return h;
  }

  function summaryCard(c) {
    var d = state.day, rows = [
      ['Gaming used', C.fmtMin(c.gaming.used)],
      ['Other screens used', C.fmtMin(c.other.used)],
      ['Qualifying activity', C.fmtMin(c.activityMinutes)],
      ['Earned minutes used', C.fmtMin(c.earned.used) + ' of ' + Math.round(c.earned.approved)],
      ['Remaining', 'Gaming ' + minsLeft(c.gaming.remaining) + ' · Other ' + minsLeft(c.other.remaining)],
      ['Morning checklist', c.schoolDay ? c.checklist.count + ' of ' + c.checklist.total : 'Not a school day']
    ];
    if (c.training) rows.push(['Morning training', d.training.done ? 'Completed' : d.training.exception ? 'Excused · ' + d.training.exception : 'Not yet']);
    var h = '<div class="card"><h3>Daily summary</h3><div style="margin-top:8px">' +
      rows.map(function (r) { return '<div class="sumrow"><span class="muted">' + r[0] + '</span><b class="num">' + esc(r[1]) + '</b></div>'; }).join('') + '</div>' +
      '<button class="check' + (d.ack ? ' on' : '') + '" data-action="toggle-ack" style="margin-top:6px"><span class="box">' + I.check + '</span><span class="label" style="font-weight:600">I confirm that my log is accurate and reflects genuine effort.</span></button>' +
      '<button class="check' + (d.parentReviewed ? ' on' : '') + '" data-action="toggle-parent"><span class="box">' + I.check + '</span><span class="label">Parent review <span class="muted small">(optional)</span></span></button>' +
      '<div class="btns"><button class="btn primary" data-action="send-dad">Send to Dad</button></div>' +
      '<div class="btns" style="margin-top:10px"><button class="btn" data-action="copy-summary">Copy Daily Summary</button></div>' +
      '<p class="hint">Send to Dad shares a private link to a read-only view of today, exactly as it looks right now.</p></div>';
    return h;
  }

  var PRINCIPLES = [
    'Sleep, school, health and family responsibilities take priority.',
    'Eight hours of sleep is the mandatory nightly minimum.',
    'Downtime is allowed. Not every moment needs to be productive.',
    'Family time is not transactional. Watching a movie or show together as a family does not count against your allowances.',
    'Special occasions, including planned online activities with friends, can be discussed and agreed on.',
    'Difficult days can be approached with flexibility.',
    'Effort matters more than performance.',
    'Asking for emotional support will never cost recreational screen privileges.',
    'The purpose is independence and self-regulation, not simply compliance.'
  ];
  function principlesList() { return '<ul class="principles">' + PRINCIPLES.map(function (p) { return '<li>' + p + '</li>'; }).join('') + '</ul>'; }

  /* Activity log */
  function viewLog(c, n) {
    var d = state.day, e = c.earned;
    var h = '<div class="stack">' + (state.timer && state.timer.kind === 'activity' ? timerCard(c, n) : '');
    h += '<div class="card"><div class="row between"><span class="eyebrow">Qualifying today</span><span class="small muted num">cap ' + e.cap + ' min</span></div>' +
      '<div class="big" style="margin-top:8px">' + c.activityMinutes + '<small>min</small></div>' +
      '<div class="bar green"><i style="width:' + Math.min(100, c.activityMinutes / e.cap * 100).toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span>Bonus earned: ' + Math.round(e.potential) + ' min</span><span>' + Math.round(e.approved) + ' approved</span></div>' +
      '<div class="row" style="margin-top:14px;gap:6px;flex-wrap:wrap">' + C.CATEGORIES.map(function (k) {
        var on = !!c.categoryMinutes[k.id];
        return '<span class="pill' + (on ? ' green' : '') + '">' + (on ? '✓ ' : '') + k.short + '</span>';
      }).join('') + '</div>' +
      '<p class="hint">' + (c.categoryCount >= 2 ? 'Nice — ' + c.categoryCount + ' different categories today.' : 'Aim for at least two different categories today.') + '</p>' +
      '<div class="btns"><button class="btn primary" data-action="open-activity" data-mode="timer"' + (state.timer ? ' disabled' : '') + '>' + I.play + 'Start Activity</button>' +
      '<button class="btn" data-action="open-activity" data-mode="log">' + I.plus + 'Log Time</button></div></div>';

    h += '<div class="card"><div class="row between"><h3>Entries</h3>' + (e.pending >= 1 || d.activities.some(function (a) { return !a.approved; }) ? '<button class="btn sm" data-action="approve-all">' + 'Approve all' + '</button>' : '') + '</div>';
    if (!d.activities.length) h += '<p class="empty">No activities yet. Start a timer or log time in 15-minute blocks.</p>';
    else {
      h += '<div class="list" style="margin-top:6px">';
      d.activities.forEach(function (a, i) {
        var val = c.entryEarned[i];
        h += '<div class="item"><button class="grow" style="background:none;border:0;padding:0;text-align:left" data-action="edit-activity" data-id="' + a.id + '">' +
          '<div class="title">' + esc(a.desc || C.catName(a.cat)) + '</div>' +
          '<div class="sub">' + C.catName(a.cat, true) + ' · ' + a.minutes + ' min · ' + (val ? '+' + val + ' earned' : 'over daily cap') + (a.source === 'training' ? ' · commitment' : '') + '</div></button>' +
          '<button class="mini' + (a.approved ? ' on' : '') + '" data-action="approve" data-id="' + a.id + '">' + (a.approved ? I.check + '' : 'Approve') + '</button></div>';
      });
      h += '</div>';
    }
    h += '<p class="hint">Approval is a shared acknowledgment with Dad — review the log together once a day. Editing an entry clears its approval.</p></div>';

    h += '<div class="card flat"><h3>What counts</h3><div class="list" style="margin-top:6px">' + C.CATEGORIES.map(function (k) {
      return '<div class="item"><div class="grow"><div class="title">' + k.name + '</div><div class="sub">' + k.examples + '</div></div></div>';
    }).join('') + '</div><p class="hint">Homework, recreational reading, passive attendance and simply being away from screens don\'t qualify. Agree on questionable activities beforehand.</p></div>';
    return h + '</div>';
  }

  /* Morning */
  function viewMorning(c) {
    var d = state.day, cl = c.checklist, pct = Math.round(cl.count / cl.total * 100);
    var h = '<div class="stack">';
    if (!c.schoolDay) h += '<div class="card flat"><p class="small muted">' + (c.weekend ? 'It\'s the weekend' : 'No school today') + ' — the Preflight Checklist is optional. Sleep still comes first.</p></div>';
    var status = !c.schoolDay ? 'Optional today' : cl.complete ? 'Ready. Morning screens unlocked.' : cl.sleepShort ? 'No morning screens today' : 'Complete every item before screens';
    h += '<div class="card"><div class="row"><div class="ring" style="--p:' + pct + '"><span>' + cl.count + '/' + cl.total + '</span></div>' +
      '<div><h2>' + (cl.complete ? 'Preflight complete' : 'Preflight') + '</h2><p class="small muted">' + status + '</p></div></div></div>';

    h += '<div class="card"><h3>Sleep</h3><div class="row" style="gap:10px;margin-top:4px">' +
      '<label class="field" style="flex:1"><span>Bedtime</span><input class="input" type="time" data-change="bedtime" value="' + esc(d.bedtime) + '"></label>' +
      '<label class="field" style="flex:1"><span>Wake-up</span><input class="input" type="time" data-change="wake" value="' + esc(d.wake) + '"></label></div>';
    if (cl.sleepMins !== null) {
      h += '<p class="hint' + (cl.sleepShort ? ' warn' : '') + '" style="font-size:15px"><b>' + C.fmtSleep(cl.sleepMins) + '</b> of sleep reported. ' +
        (cl.sleepShort ? 'That\'s under eight hours — skip morning recreational screens today.' : 'Eight-hour minimum met.') + '</p>';
    } else h += '<p class="hint">Optional. Enter both times to calculate your sleep automatically.</p>';
    h += '<p class="hint">Eight hours is the mandatory minimum. Staying up late or waking early to gain screen time isn\'t permitted.</p></div>';

    h += '<div class="card" style="padding-top:6px;padding-bottom:6px">' + checkItems(cl, false) + '</div>';
    h += '<div class="card tint"><p class="statement">Ready means ready. I can walk out the door immediately when my family is ready to leave.</p>' +
      '<p class="hint">Once everything is complete, I may use my available screen time until we leave. Morning screen time counts toward my daily allowance.</p></div>';
    return h + '</div>';
  }

  /* Agreement */
  function viewAgreement(c) {
    var a = state.agreement, cfg = state.config, review = C.reviewDate(a);
    var sec = function (n, title, body) { return '<div class="card doc"><div class="num-label">' + n + '</div><h2 style="margin:4px 0 10px">' + title + '</h2>' + body + '</div>'; };
    var h = '<div class="stack">';
    h += '<div class="card tint"><div class="eyebrow" style="color:var(--accent-text)">The Balance Plan</div><p class="statement" style="margin-top:6px">Confidence, connection and personal accountability.</p>' +
      '<p class="hint" style="color:var(--accent-text)">' + (review ? 'Two-week trial · review together on <b>' + keyToLabel(review, { weekday: 'long', month: 'long', day: 'numeric' }) + '</b>' : 'Two-week trial · the review date is set once Cash and Dad have both agreed') + '</p></div>';
    h += sec('01', 'Purpose', '<p>Build a balanced, fulfilling life through activities that develop confidence, skills, independence and meaningful relationships. Gaming and other recreational screens are one part of that life.</p>');
    h += sec('02', 'Recreational screen time',
      '<table class="allow"><tr><th></th><th>Gaming</th><th>Other screens</th><th>Earned</th></tr>' +
      '<tr><td><b>Mon–Fri</b></td><td>60 min</td><td>60 min</td><td>Up to 60 min</td></tr>' +
      '<tr><td><b>Sat–Sun</b></td><td>120 min</td><td>' + cfg.weekendOtherMinutes + ' min</td><td>Up to 180 min' + (cfg.weekendEarnedGamingOnly ? ' (gaming)' : '') + '</td></tr></table>' +
      '<p style="margin-top:12px">Two separate guaranteed allowances that never need to be earned. Gaming on any device counts as gaming. TV, streaming, YouTube, social media, recreational browsing and general entertainment on any device count as other screens. Schoolwork and necessary communication are excluded.</p>' +
      '<p><b>Earn more time.</b> One minute of qualifying activity earns one additional minute, tracked in 15-minute blocks. Use earned minutes for either allowance' + (cfg.weekendEarnedGamingOnly ? ' (gaming only on weekends)' : '') + ', but never count the same minutes twice. Guaranteed minutes are used first.</p>' +
      '<p>Nothing carries over — each day starts fresh.</p>');
    h += sec('03', 'Weekly commitments',
      (cfg.trainingEnabled ? '<p><b>Tuesday and Thursday:</b> attend the football team\'s morning weightlifting sessions until spring sports begin. These sessions count toward earned time. Illness, injury and canceled sessions are reasonable exceptions.</p>' : '<p>Morning weightlifting sessions are currently turned off (spring sports have begun).</p>') +
      '<p><b>School mornings:</b> complete the Morning Preflight Checklist before recreational screens. Morning use counts toward the daily allowance.</p>');
    h += sec('04', 'Qualifying activities', '<ul>' + C.CATEGORIES.map(function (k) { return '<li><b>' + k.name + '.</b> ' + k.examples + '</li>'; }).join('') + '</ul>');
    h += sec('05', 'Activity standards',
      '<p>Be intentional, engaged and constructive. Choose a purpose, participate actively and invest in yourself or contribute to others. Effort matters more than performance.</p>' +
      '<p>Aim for two activity categories each day. Assigned chores count. Homework, recreational reading, passive attendance and simply being off screens do not earn bonus time. Agree on questionable activities beforehand.</p>' +
      '<p>Track active time honestly in 15-minute increments, using reasonable estimates. Review the log together once a day rather than seeking approval for every activity. You own the process.</p>');
    h += sec('06', 'Balance and flexibility', principlesList());
    h += sec('07', 'Mutual commitments',
      '<h3>Cash agrees to</h3><ul><li>Track time honestly.</li><li>Honor agreed limits.</li><li>Participate meaningfully in qualifying activities.</li><li>Complete his responsibilities.</li><li>Take ownership of the process.</li></ul>' +
      '<h3 style="margin-top:14px">Dad agrees to</h3><ul><li>Honor guaranteed and legitimately earned time.</li><li>Apply expectations fairly and consistently.</li><li>Approach disagreements respectfully.</li><li>Discuss changes together.</li><li>Prioritize well-being over rigid enforcement.</li></ul>' +
      '<p style="margin-top:10px">We agree to treat each other with respect and prioritize well-being. We will try this plan for two weeks, then review what is working and what needs to change — together.</p>');
    var ack = function (who, label, at) {
      return '<button class="check' + (at ? ' on' : '') + '" data-action="agree" data-who="' + who + '"><span class="box">' + I.check + '</span><span class="label"><b>' + label + '</b>' +
        (at ? '<br><span class="small muted">Agreed ' + fmtDateLong(at) + '</span>' : '') + '</span></button>';
    };
    h += '<div class="card"><h2 style="margin-bottom:4px">Acknowledgment</h2>' +
      ack('cash', 'I am Cash. I have read, understood and agreed to the Balance Plan.', a.cashAt) +
      ack('dad', 'I am Dad. I have read, understood and agreed to the Balance Plan.', a.dadAt) +
      (review ? '<p class="hint">Trial review: <b>' + keyToLabel(review) + '</b></p>' : '') + '</div>';
    h += '<div class="card flat"><h3>Your data</h3><p class="small muted" style="margin-top:6px">Balance has no accounts, servers or tracking. Everything is stored only on this phone. Clearing Safari\'s website data or deleting the Home Screen app erases it, including these acknowledgments. Updates to the app keep your data.</p></div>';
    return h + '</div>';
  }

  /* ---------- Send to Dad: a read-only snapshot carried in the link's #fragment (never sent to any server) ---------- */
  function b64u(bytes) {
    var bin = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var bin = atob(str.replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function encodeSnap(obj) {
    var bytes = new TextEncoder().encode(JSON.stringify(obj));
    if (window.CompressionStream) {
      var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return new Response(stream).arrayBuffer().then(function (buf) { return 'z' + b64u(new Uint8Array(buf)); });
    }
    return Promise.resolve('j' + b64u(bytes));
  }
  function decodeSnap(code) {
    var bytes = unb64u(code.slice(1));
    if (code[0] === 'j') return Promise.resolve(JSON.parse(new TextDecoder().decode(bytes)));
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text().then(JSON.parse);
  }
  function makeSnapshot() {
    var n = now(), t = state.timer, d = state.day;
    return {
      v: 1, at: n, config: state.config, agreement: state.agreement,
      day: {
        date: d.date, checklist: d.checklist, bedtime: d.bedtime, wake: d.wake, training: d.training, noSchool: d.noSchool,
        ack: d.ack, parentReviewed: d.parentReviewed, exceptions: d.exceptions,
        sessions: d.sessions.map(function (x) { return { id: x.id, type: x.type, ms: Math.round(x.ms), startedAt: x.startedAt, manual: x.manual, note: x.note, edited: x.edited }; }),
        activities: d.activities
      },
      timer: t ? { kind: t.kind, cat: t.cat, desc: t.desc, paused: !!t.paused, accumulated: C.timerElapsed(t, n), startedAt: n, firstStartedAt: t.firstStartedAt } : null
    };
  }
  function sendToDad() {
    encodeSnap(makeSnapshot()).then(function (code) {
      var url = location.origin + location.pathname + '#dad=' + code;
      var text = 'Balance — my day so far';
      if (navigator.share) {
        navigator.share({ title: 'Balance', text: text, url: url }).catch(function (e) { if (e && e.name !== 'AbortError') copyLink(url); });
      } else copyLink(url);
    }).catch(function () { toast('Could not create the link.'); });
  }
  function copyLink(url) {
    var ok = function () { toast('Link copied — paste it in a text to Dad.'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(url).then(ok, function () { fallbackCopy(url) && ok(); });
    else if (fallbackCopy(url)) ok();
  }

  function renderDad() {
    var n = dad.at, c = C.compute(state, n), d = state.day;
    var asOf = new Date(dad.at), stale = d.date !== C.dateKey(new Date());
    $('#hdr-eyebrow').textContent = 'Dad view · ' + keyToLabel(d.date, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + (c.weekend ? 'Weekend' : 'Weekday');
    $('#hdr-title').textContent = 'Cash\'s day';
    document.title = 'Balance — Dad view';
    var h = '<div class="stack">';
    h += '<div class="card ' + (stale ? 'warn' : 'tint') + '"><div class="row between"><h3>As of ' + asOf.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (stale ? ', ' + asOf.toLocaleDateString(undefined, { weekday: 'long' }) : '') + '</h3><span class="pill">Read-only</span></div>' +
      '<p class="small muted" style="margin-top:6px">' + (stale ? 'This snapshot is from an earlier day. ' : '') + 'This is what Cash\'s app showed when he sent it. For an update, ask him to tap Send to Dad again. Approvals are made together on his phone.</p></div>';
    var t = state.timer;
    if (t) {
      var el = C.timerElapsed(t, n);
      h += '<div class="card timer"><div class="row between"><span class="small" style="font-weight:600">' + (t.kind === 'activity' ? esc(C.catName(t.cat)) : t.kind === 'gaming' ? 'Gaming' : 'Other screens') + '</span><span class="pill">' + (t.paused ? 'Paused' : 'Running') + '</span></div>' +
        '<div class="clock">' + C.fmtClockMs(el) + '</div><p class="small muted">' + (t.kind === 'activity' ? (t.desc ? esc(t.desc) + ' · ' : '') + 'activity timer when sent' : 'elapsed when sent') + '</p></div>';
    }
    if (c.schoolDay) {
      h += '<div class="card"><div class="row between"><h2>Morning Preflight</h2><span class="pill' + (c.checklist.complete ? ' green' : '') + ' num">' + c.checklist.count + ' of ' + c.checklist.total + '</span></div>' +
        (c.checklist.sleepMins !== null ? '<p class="small' + (c.checklist.sleepShort ? ' hint warn' : ' muted') + '" style="margin-top:6px">Reported sleep: <b>' + C.fmtSleep(c.checklist.sleepMins) + '</b> (bed ' + C.fmtClock(d.bedtime) + ', up ' + C.fmtClock(d.wake) + ')</p>' : '') +
        '<div style="margin-top:6px">' + checkItems(c.checklist, true) + '</div></div>';
    }
    if (c.training) h += '<div class="card"><div class="row between"><h3>' + esc(state.config.trainingLabel) + '</h3><span class="pill' + (d.training.done ? ' green' : '') + '">' + (d.training.done ? 'Completed' : d.training.exception ? 'Excused · ' + esc(d.training.exception) : 'Not yet') + '</span></div></div>';
    ['gaming', 'other'].forEach(function (kind) {
      var b = c[kind], total = b.used + b.remaining, pct = total > 0 ? Math.min(100, b.used / total * 100) : 0;
      h += '<div class="card"><div class="row between"><h2>' + (kind === 'gaming' ? 'Gaming' : 'Other screens') + '</h2><span class="small muted num">' + b.guaranteed + ' min guaranteed</span></div>' +
        '<div style="margin-top:12px" class="big">' + minsLeft(b.remaining) + '<small>min left</small></div>' +
        '<div class="bar' + (b.remaining <= 0 && b.used > 0 ? ' over' : '') + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
        '<div class="meta"><span class="num">Used ' + C.fmtMin(b.used) + (b.earnedUsed >= 1 ? ' (' + Math.round(b.earnedUsed) + ' earned)' : '') + '</span></div></div>';
    });
    var e = c.earned;
    h += '<div class="card"><div class="row between"><h2>Earned bonus</h2><span class="small muted num">up to ' + e.cap + ' min</span></div>' +
      '<div style="margin-top:12px" class="big">' + minsLeft(e.left) + '<small>min available</small></div>' +
      '<div class="bar green"><i style="width:' + (e.cap ? e.approved / e.cap * 100 : 0).toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span class="num">Approved ' + Math.round(e.approved) + ' · used ' + Math.round(e.used) + '</span><span>' + (e.pending >= 1 ? Math.round(e.pending) + ' awaiting approval' : '') + '</span></div></div>';
    if (c.overLimit >= 1) h += '<div class="card warn"><h3>Over the limit by ' + C.fmtMin(c.overLimit) + '</h3></div>';
    h += '<div class="card"><div class="row between"><h3>Qualifying activities</h3><span class="small muted num">' + C.fmtMin(c.activityMinutes) + ' · ' + c.categoryCount + ' categor' + (c.categoryCount === 1 ? 'y' : 'ies') + '</span></div>';
    if (!d.activities.length) h += '<p class="empty">No activities logged.</p>';
    else h += '<div class="list" style="margin-top:6px">' + d.activities.map(function (a, i) {
      return '<div class="item"><div class="grow"><div class="title">' + esc(a.desc || C.catName(a.cat)) + '</div><div class="sub">' + C.catName(a.cat, true) + ' · ' + a.minutes + ' min · ' + (c.entryEarned[i] ? '+' + c.entryEarned[i] + ' earned' : 'over daily cap') + '</div></div>' +
        '<span class="pill' + (a.approved ? ' green' : '') + '">' + (a.approved ? 'Approved' : 'Pending') + '</span></div>';
    }).join('') + '</div>';
    h += '</div>';
    h += '<div class="card"><h3>Screen log</h3>' + (d.sessions.length ? '<div class="list" style="margin-top:6px">' + d.sessions.slice().reverse().map(function (x) {
      var when = x.startedAt ? new Date(x.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Manual entry';
      return '<div class="item"><div class="grow"><div class="title">' + (x.type === 'gaming' ? 'Gaming' : 'Other screens') + '</div><div class="sub">' + when + (x.note ? ' · ' + esc(x.note) : '') + (x.edited ? ' · corrected' : '') + '</div></div><span class="num" style="font-weight:600">' + C.fmtMin(x.ms / C.MIN) + '</span></div>';
    }).join('') + '</div>' : '<p class="empty">No finished sessions.</p>') + '</div>';
    if (d.exceptions.length) h += '<div class="card"><h3>Agreed exceptions</h3><div class="list" style="margin-top:6px">' + d.exceptions.map(function (x) {
      var bits = []; if (+x.gaming) bits.push('+' + x.gaming + ' gaming'); if (+x.other) bits.push('+' + x.other + ' other');
      return '<div class="item"><div class="grow"><div class="title">' + esc(x.text) + '</div><div class="sub">' + (bits.join(' · ') || 'Agreed together') + '</div></div></div>';
    }).join('') + '</div></div>';
    h += '<div class="card"><h3>Accountability</h3><div style="margin-top:6px">' +
      '<div class="sumrow"><span class="muted">Log confirmed accurate by Cash</span><b>' + (d.ack ? 'Yes' : 'Not yet') + '</b></div>' +
      '<div class="sumrow"><span class="muted">Parent review</span><b>' + (d.parentReviewed ? 'Done' : 'Not yet') + '</b></div>' +
      '<div class="sumrow"><span class="muted">Agreement</span><b>' + (state.agreement.cashAt && state.agreement.dadAt ? 'Review ' + keyToLabel(C.reviewDate(state.agreement), { month: 'short', day: 'numeric' }) : 'Not yet agreed by both') + '</b></div></div>' +
      '<div class="btns"><button class="btn" data-action="dad-copy">Copy summary</button><button class="btn primary" data-action="dad-close">Done</button></div></div>';
    $('#view').innerHTML = h + '</div>';
  }

  /* ---------- sheets ---------- */
  function openSheet(type, data) {
    sheet = type; draft = data || {};
    renderSheet();
    $('#scrim').classList.add('on'); $('#sheet').classList.add('on');
  }
  function closeSheet() { sheet = null; $('#scrim').classList.remove('on'); $('#sheet').classList.remove('on'); }
  function sheetHead(title) { return '<div class="grab"></div><header><h2>' + title + '</h2><button class="linkbtn" data-action="close-sheet">Cancel</button></header>'; }
  function stepper(field, val, unit) {
    return '<div class="stepper"><button type="button" data-action="step" data-field="' + field + '" data-d="-1" aria-label="Less">−</button><output class="num">' + val + ' ' + unit + '</output><button type="button" data-action="step" data-field="' + field + '" data-d="1" aria-label="More">+</button></div>';
  }
  function renderSheet() {
    var h = '', d = draft;
    if (sheet === 'activity') {
      var editing = !!d.id;
      h = sheetHead(editing ? 'Edit activity' : d.mode === 'timer' ? 'Start an activity' : 'Log activity time');
      h += '<div class="field"><span>Category</span><div class="catgrid">' + C.CATEGORIES.map(function (k) {
        return '<button type="button" class="' + (d.cat === k.id ? 'on' : '') + '" data-action="pick-cat" data-cat="' + k.id + '">' + k.name + '</button>';
      }).join('') + '</div></div>';
      var catInfo = C.CATEGORIES.filter(function (k) { return k.id === d.cat; })[0];
      if (catInfo) h += '<p class="hint">' + catInfo.examples + '</p>';
      h += '<label class="field"><span>Description or goal</span><input class="input" data-field="desc" maxlength="80" placeholder="e.g. Bench + squats, practice new song" value="' + esc(d.desc || '') + '"></label>';
      if (d.mode === 'log' || editing) h += '<div class="field"><span>Time (15-minute blocks)</span>' + stepper('minutes', d.minutes, 'min') + '</div>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-activity"' + (d.cat ? '' : ' disabled') + '>' + (editing ? 'Save' : d.mode === 'timer' ? 'Start timer' : 'Log ' + d.minutes + ' min') + '</button></div>';
      if (editing) h += '<div class="btns"><button class="btn danger" data-action="delete-activity">Delete entry</button></div>';
    } else if (sheet === 'session') {
      h = sheetHead(d.id ? 'Correct session' : 'Add screen time');
      h += '<div class="field"><span>Type</span><div class="seg"><button type="button" class="' + (d.type === 'gaming' ? 'on' : '') + '" data-action="pick-type" data-type="gaming">Gaming</button><button type="button" class="' + (d.type === 'other' ? 'on' : '') + '" data-action="pick-type" data-type="other">Other screens</button></div></div>';
      h += '<label class="field"><span>Minutes</span><input class="input num" type="number" inputmode="numeric" min="0" max="900" data-field="minutes" value="' + d.minutes + '"></label>';
      if (!d.id) h += '<label class="field"><span>Note (optional)</span><input class="input" data-field="note" maxlength="60" placeholder="e.g. Forgot to start the timer" value="' + esc(d.note || '') + '"></label>';
      h += '<p class="hint">Use this for time you didn\'t track, or to fix a timer left running.</p>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-session">Save</button></div>';
      if (d.id) h += '<div class="btns"><button class="btn danger" data-action="delete-session">Delete session</button></div>';
    } else if (sheet === 'exception') {
      h = sheetHead('Agreed exception');
      h += '<label class="field"><span>What did you agree on?</span><input class="input" data-field="text" maxlength="80" placeholder="e.g. Online game night with friends" value="' + esc(d.text || '') + '"></label>';
      h += '<div class="row" style="gap:10px"><label class="field" style="flex:1"><span>Extra gaming (min)</span><input class="input num" type="number" inputmode="numeric" min="0" max="600" data-field="gaming" value="' + (d.gaming || 0) + '"></label>' +
        '<label class="field" style="flex:1"><span>Extra other (min)</span><input class="input num" type="number" inputmode="numeric" min="0" max="600" data-field="other" value="' + (d.other || 0) + '"></label></div>';
      h += '<p class="hint">Applies to today only. Leave the minutes at 0 to simply record the agreement.</p>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-exception">Save exception</button></div>';
    } else if (sheet === 'settings') {
      var cfg = state.config, days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      h = '<div class="grab"></div><header><h2>Settings</h2><button class="linkbtn" data-action="close-sheet">Done</button></header>';
      h += '<div class="field"><span>Appearance</span><div class="seg">' + ['system', 'light', 'dark'].map(function (t) {
        return '<button type="button" class="' + (cfg.theme === t ? 'on' : '') + '" data-action="set-theme" data-theme="' + t + '">' + t[0].toUpperCase() + t.slice(1) + '</button>';
      }).join('') + '</div></div>';
      h += '<div class="card flat" style="margin-top:16px"><h3>Weekend</h3><div class="field"><span>Other screens allowance</span>' + stepper('weekendOther', cfg.weekendOtherMinutes, 'min') + '</div>' +
        '<div class="field"><span>Weekend earned time can be used for</span><div class="seg"><button type="button" class="' + (!cfg.weekendEarnedGamingOnly ? 'on' : '') + '" data-action="set-earned-use" data-v="either">Either</button><button type="button" class="' + (cfg.weekendEarnedGamingOnly ? 'on' : '') + '" data-action="set-earned-use" data-v="gaming">Gaming only</button></div></div></div>';
      h += '<div class="card flat" style="margin-top:12px"><div class="row between"><div><h3>Morning weightlifting</h3><p class="small muted">Turn off when spring sports begin</p></div>' + toggleHtml('training-enabled', cfg.trainingEnabled) + '</div>';
      if (cfg.trainingEnabled) {
        h += '<div class="field"><span>Days</span><div class="chips">' + days.map(function (n, i) {
          return '<button type="button" class="chip' + (cfg.trainingDays.indexOf(i) !== -1 ? ' on' : '') + '" data-action="toggle-day" data-day="' + i + '">' + n + '</button>';
        }).join('') + '</div></div>' +
          '<div class="field"><span>Credited time</span>' + stepper('trainingMinutes', C.roundStep(cfg.trainingMinutes), 'min') + '</div>' +
          '<label class="field"><span>Label</span><input class="input" data-setting="trainingLabel" maxlength="50" value="' + esc(cfg.trainingLabel) + '"></label>';
      }
      h += '</div>';
      h += '<div class="card flat" style="margin-top:12px"><h3>School mornings</h3><label class="field"><span>Preflight rule applies until</span><input class="input" type="time" data-setting="schoolMorningEnds" value="' + esc(cfg.schoolMorningEnds) + '"></label>' +
        '<p class="hint">On school days, recreational screens before this time need a complete checklist and eight hours of sleep.</p></div>';
      if ('Notification' in window) {
        var perm = Notification.permission;
        h += '<div class="card flat" style="margin-top:12px"><h3>Time-up alerts</h3><p class="small muted" style="margin-top:4px">' +
          (perm === 'granted' ? 'Notifications are on.' : perm === 'denied' ? 'Notifications are blocked in iPhone Settings → Notifications → Balance.' : 'Get a notification when screen time runs out.') + '</p>' +
          (perm === 'default' ? '<div class="btns"><button class="btn" data-action="enable-notify">Turn on notifications</button></div>' : '') + '</div>';
      }
      h += '<div class="card flat" style="margin-top:12px"><h3>Your data</h3><p class="small muted" style="margin-top:4px">Stored only on this device — no accounts, servers or tracking. Clearing browser data or removing the app erases it. Each day starts fresh; nothing is archived.</p>' +
        '<div class="btns"><button class="btn danger" data-action="reset-day">Reset Day</button></div>' +
        (!isStandalone() ? '<div class="btns"><button class="btn ghost" data-action="show-install">Show install guide</button></div>' : '') + '</div>';
      h += '<p class="hint" style="text-align:center;margin-top:16px">Balance · Confidence, connection and personal accountability.</p>';
    } else if (sheet === 'confirm') {
      h = '<div class="grab"></div><h2 style="margin:6px 0 8px">' + esc(d.title) + '</h2><p class="muted">' + esc(d.body) + '</p>' +
        '<div class="btns" style="margin-top:20px"><button class="btn ghost" data-action="close-sheet">Cancel</button><button class="btn ' + (d.danger ? 'danger' : 'primary') + '" data-action="confirm-yes">' + esc(d.yes) + '</button></div>';
    }
    $('#sheet').innerHTML = h;
  }
  function confirmSheet(title, body, yes, fn, danger) { confirmFn = fn; openSheet('confirm', { title: title, body: body, yes: yes, danger: danger }); }

  /* ---------- actions ---------- */
  var actions = {
    'tab': function (el) { ui.tab = el.getAttribute('data-tab'); saveUi(); render(); window.scrollTo(0, 0); },
    'open-settings': function () { openSheet('settings'); },
    'close-sheet': closeSheet,
    'dismiss-install': function () { ui.installDismissed = true; saveUi(); render(); },
    'show-install': function () { ui.installDismissed = false; ui.tab = 'today'; saveUi(); closeSheet(); render(); window.scrollTo(0, 0); },
    'start': function (el) {
      var kind = el.getAttribute('data-kind'), r = C.startTimer(state, kind, now());
      if (!r.ok) return toast(r.reason);
      state.day.alerted[kind] = false; commit(); window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    'timer-pause': function () { C.pauseTimer(state, now()); commit(); },
    'timer-resume': function () { C.resumeTimer(state, now()); commit(); },
    'timer-end': function () {
      var r = C.endTimer(state, now());
      if (!r) return;
      if (r.kind === 'activity') commit(r.minutes ? 'Logged ' + r.minutes + ' min — add details or ask Dad to approve.' : 'Under 15 minutes, so no credit yet. Use Log Time if you kept going.');
      else commit('Session saved: ' + C.fmtMin(r.minutes) + '.');
    },
    'alert-end': function () { $('#alert').classList.remove('on'); if (state.timer) actions['timer-end'](); },
    'alert-dismiss': function () { $('#alert').classList.remove('on'); },
    'training-toggle': function () { C.setTraining(state, !state.day.training.done); commit(state.day.training.done ? 'Nice work. Logged as physical exercise.' : ''); },
    'training-exception': function (el) {
      var r = el.getAttribute('data-reason');
      C.setTrainingException(state, state.day.training.exception === r ? '' : r); commit();
    },
    'open-activity': function (el) {
      var mode = el.getAttribute('data-mode');
      if (mode === 'timer' && state.timer) return toast(C.canStart(state, 'activity', now()).reason);
      openSheet('activity', { mode: mode, cat: '', desc: '', minutes: 30 });
    },
    'edit-activity': function (el) {
      var a = state.day.activities.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
      if (a) openSheet('activity', { id: a.id, mode: 'log', cat: a.cat, desc: a.desc, minutes: a.minutes });
    },
    'pick-cat': function (el) { draft.cat = el.getAttribute('data-cat'); renderSheet(); },
    'pick-type': function (el) { draft.type = el.getAttribute('data-type'); renderSheet(); },
    'step': function (el) {
      var f = el.getAttribute('data-field'), d = +el.getAttribute('data-d');
      if (f === 'minutes') draft.minutes = Math.min(480, Math.max(15, draft.minutes + d * 15));
      else if (f === 'weekendOther') state.config.weekendOtherMinutes = Math.min(600, Math.max(0, state.config.weekendOtherMinutes + d * 15));
      else if (f === 'trainingMinutes') { state.config.trainingMinutes = Math.min(180, Math.max(15, C.roundStep(state.config.trainingMinutes) + d * 15)); syncTrainingEntry(); }
      if (sheet === 'settings') save();
      renderSheet(); render();
    },
    'save-activity': function () {
      if (!draft.cat) return toast('Choose a category.');
      var desc = (draft.desc || '').trim();
      if (draft.id) { C.editActivity(state, draft.id, { cat: draft.cat, desc: desc, minutes: draft.minutes }); closeSheet(); return commit('Entry updated.'); }
      if (draft.mode === 'timer') {
        var r = C.startTimer(state, 'activity', now(), { cat: draft.cat, desc: desc });
        if (!r.ok) return toast(r.reason);
        closeSheet(); return commit();
      }
      C.addActivity(state, draft.cat, desc, draft.minutes, 'manual'); closeSheet(); commit('Logged ' + draft.minutes + ' min.');
    },
    'delete-activity': function () {
      var id = draft.id;
      confirmSheet('Delete this entry?', 'Totals will be recalculated.', 'Delete', function () {
        var a = state.day.activities.filter(function (x) { return x.id === id; })[0];
        if (a && a.source === 'training') state.day.training.done = false;
        C.removeById(state.day.activities, id); commit('Entry deleted.');
      }, true);
    },
    'approve': function (el) {
      var a = state.day.activities.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
      if (a) { a.approved = !a.approved; commit(); }
    },
    'approve-all': function () {
      confirmSheet('Approve all entries?', 'Dad: this acknowledges today\'s logged activities so the earned minutes can be used.', 'Approve all', function () {
        state.day.activities.forEach(function (a) { a.approved = true; }); commit('All entries approved.');
      });
    },
    'open-session': function () { openSheet('session', { type: 'gaming', minutes: 15, note: '' }); },
    'edit-session': function (el) {
      var s = state.day.sessions.filter(function (x) { return x.id === el.getAttribute('data-id'); })[0];
      if (s) openSheet('session', { id: s.id, type: s.type, minutes: Math.round(s.ms / C.MIN) });
    },
    'save-session': function () {
      var m = Math.round(+draft.minutes);
      if (!(m >= 0) || m > 900) return toast('Enter minutes between 0 and 900.');
      if (draft.id) { C.editSession(state, draft.id, m, draft.type); closeSheet(); return commit('Session corrected.'); }
      if (!m) return toast('Enter at least 1 minute.');
      C.addSession(state, draft.type, m, (draft.note || '').trim()); closeSheet(); commit('Added ' + m + ' min.');
    },
    'delete-session': function () {
      var id = draft.id;
      confirmSheet('Delete this session?', 'Its minutes will be removed from today\'s totals.', 'Delete', function () { C.removeById(state.day.sessions, id); commit('Session deleted.'); }, true);
    },
    'open-exception': function () { openSheet('exception', { text: '', gaming: 0, other: 0 }); },
    'save-exception': function () {
      var text = (draft.text || '').trim();
      if (!text) return toast('Describe what you agreed on.');
      var g = Math.max(0, Math.min(600, Math.round(+draft.gaming || 0))), o = Math.max(0, Math.min(600, Math.round(+draft.other || 0)));
      state.day.exceptions.push({ id: C.uid(), text: text, gaming: g, other: o }); closeSheet(); commit('Exception recorded for today.');
    },
    'del-exception': function (el) { C.removeById(state.day.exceptions, el.getAttribute('data-id')); commit(); },
    'toggle-ack': function () { state.day.ack = !state.day.ack; commit(); },
    'toggle-parent': function () { state.day.parentReviewed = !state.day.parentReviewed; commit(); },
    'copy-summary': function () { copyText(C.summaryText(state, now())); },
    'send-dad': sendToDad,
    'dad-copy': function () { copyText(C.summaryText(state, dad.at)); },
    'dad-close': function () { location.replace(location.pathname); },
    'check': function (el) {
      var id = el.getAttribute('data-id'); state.day.checklist[id] = !state.day.checklist[id]; commit();
      var c = C.compute(state, now());
      if (c.checklist.complete && c.schoolDay) toast('Preflight complete. Ready means ready.');
    },
    'agree': function (el) {
      var who = el.getAttribute('data-who'), k = who + 'At', name = who === 'cash' ? 'Cash' : 'Dad';
      if (state.agreement[k]) {
        confirmSheet('Withdraw ' + name + '\'s acknowledgment?', 'The agreement date and review date will be cleared.', 'Withdraw', function () { state.agreement[k] = null; commit(); }, true);
      } else {
        state.agreement[k] = new Date().toISOString(); commit(C.reviewDate(state.agreement) ? 'Agreed. Review date set for two weeks from today.' : name + ' has agreed.');
      }
    },
    'set-theme': function (el) { state.config.theme = el.getAttribute('data-theme'); applyTheme(); save(); renderSheet(); },
    'set-earned-use': function (el) { state.config.weekendEarnedGamingOnly = el.getAttribute('data-v') === 'gaming'; save(); renderSheet(); render(); },
    'toggle-day': function (el) {
      var d = +el.getAttribute('data-day'), list = state.config.trainingDays, i = list.indexOf(d);
      if (i === -1) list.push(d); else list.splice(i, 1);
      list.sort(); save(); renderSheet(); render();
    },
    'enable-notify': function () {
      Notification.requestPermission().then(function () { renderSheet(); });
    },
    'reset-day': function () {
      confirmSheet('Reset today?', 'This clears today\'s sessions, activities, checklist, exceptions and any running timer. Your agreement and settings are kept. This can\'t be undone.', 'Reset Day', function () {
        state.timer = null; state.day = C.freshDay(C.dateKey(new Date())); commit('Today has been reset.');
      }, true);
    },
    'confirm-yes': function () { var fn = confirmFn; confirmFn = null; closeSheet(); if (fn) fn(); }
  };

  function syncTrainingEntry() {
    var a = state.day.activities.filter(function (x) { return x.source === 'training'; })[0];
    if (a) { a.minutes = C.roundStep(state.config.trainingMinutes); a.approved = false; }
  }

  var changes = {
    'no-school': function (el) { state.day.noSchool = el.checked; commit(); },
    'training-enabled': function (el) {
      state.config.trainingEnabled = el.checked;
      if (!el.checked && state.day.training.done) C.setTraining(state, false);
      save(); renderSheet(); render();
    },
    'bedtime': function (el) { state.day.bedtime = el.value; commit(); },
    'wake': function (el) { state.day.wake = el.value; commit(); }
  };

  function copyText(text) {
    var done = function () { toast('Daily summary copied — paste it in a message.'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text) ? done() : toast('Copy failed.'); });
    } else if (fallbackCopy(text)) done(); else toast('Copy failed.');
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta); return ok;
  }

  function applyTheme() {
    var t = state.config.theme;
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
  }

  /* ---------- events ---------- */
  document.addEventListener('click', function (e) {
    var tab = e.target.closest('nav.tabs button');
    if (tab) { actions.tab(tab); return; }
    var el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    ensureDay();
    var fn = actions[el.getAttribute('data-action')];
    if (fn) { e.preventDefault(); fn(el); }
  });
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.hasAttribute('data-change')) { ensureDay(); var fn = changes[el.getAttribute('data-change')]; if (fn) fn(el); }
    if (el.hasAttribute('data-setting')) {
      var k = el.getAttribute('data-setting'), v = el.value.trim();
      if (k === 'trainingLabel') { state.config.trainingLabel = v || C.DEFAULT_CONFIG.trainingLabel; state.day.activities.forEach(function (a) { if (a.source === 'training') a.desc = state.config.trainingLabel; }); }
      if (k === 'schoolMorningEnds' && v) state.config.schoolMorningEnds = v;
      save(); render();
    }
  });
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (el.hasAttribute('data-field') && sheet) draft[el.getAttribute('data-field')] = el.value;
  });
  window.addEventListener('storage', function (e) { if (e.key === KEY) { load(); render(); } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(true); });
  window.addEventListener('pageshow', function () { tick(true); });

  /* ---------- clock ---------- */
  var lastFull = 0;
  function tick(force) {
    if (dad) return;
    ensureDay();
    var n = now(), t = state.timer;
    if (t && (t.kind === 'gaming' || t.kind === 'other') && !t.paused) {
      var c = C.compute(state, n), out = c[t.kind].remaining <= 0;
      if (out && !state.day.alerted[t.kind]) {
        state.day.alerted[t.kind] = true; save();
        showAlert('Time\'s up', 'Your ' + (t.kind === 'gaming' ? 'gaming' : 'other screen') + ' time for today is used up. Please end the session.');
      } else if (!out && state.day.alerted[t.kind]) { state.day.alerted[t.kind] = false; save(); }
    }
    var active = document.activeElement, typing = active && $('#view').contains(active) && /INPUT|SELECT|TEXTAREA/.test(active.tagName);
    if (typing) return;
    if (force || t || n - lastFull > 30000) { lastFull = n; render(); }
  }

  /* ---------- boot ---------- */
  function boot() {
    var m = location.hash.match(/^#dad=([zj][A-Za-z0-9_-]+)/);
    load();
    if (!m) { dad = null; document.body.classList.remove('dad'); ensureDay(); applyTheme(); render(); return; }
    var theme = state.config.theme;
    decodeSnap(m[1]).then(function (snap) {
      dad = snap; document.body.classList.add('dad');
      state = C.normalize({ config: snap.config, agreement: snap.agreement, day: snap.day, timer: snap.timer }, snap.at);
      state.config.theme = theme; applyTheme(); render(); window.scrollTo(0, 0);
    }).catch(function () {
      dad = null; history.replaceState(null, '', location.pathname); ensureDay(); applyTheme(); render();
      toast('That Dad link could not be opened. Ask Cash to send a new one.');
    });
  }
  boot();
  window.addEventListener('hashchange', boot);
  setInterval(function () { tick(false); }, 1000);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  window.__balance = { get state() { return state; }, render: render };
})();
