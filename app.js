/* Balance — app UI. All data lives in this device's localStorage. */
(function () {
  'use strict';
  var C = window.BalanceCore;
  var KEY = 'balance.v1', UI_KEY = 'balance.ui';
  var state, ui = { tab: 'today', installDismissed: false };
  var sheet = null, draft = {}, confirmFn = null, pinFn = null;
  var dad = null;              // read-only snapshot being viewed by Dad (never saved)
  var dadUnlockedUntil = 0;    // PIN unlock lasts a few minutes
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
      if (state.day.rolledIn) toast(state.day.rolledIn + ' min rolled over from yesterday!');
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
  function find(list, id) { return list.filter(function (x) { return x.id === id; })[0]; }

  /* ---------- pixel icons ---------- */
  function px(rows, cls) {
    var r = '';
    rows.forEach(function (row, y) {
      for (var x = 0; x < row.length; x++) {
        if (row[x] !== '#') continue;
        var w = 1; while (row[x + w] === '#') w++;
        r += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="1"/>'; x += w - 1;
      }
    });
    return '<svg class="px ' + (cls || '') + '" viewBox="0 0 ' + rows[0].length + ' ' + rows.length + '" fill="currentColor" aria-hidden="true">' + r + '</svg>';
  }
  var I = {
    check: px(['..........', '.........#', '........##', '.......##.', '#.....##..', '##...##...', '.##.##....', '..###.....', '...#......', '..........']),
    play: px(['##........', '####......', '######....', '########..', '##########', '##########', '########..', '######....', '####......', '##........']),
    pause: px(['###..###..', '###..###..', '###..###..', '###..###..', '###..###..', '###..###..', '###..###..', '###..###..', '###..###..', '###..###..']),
    stop: px(['..........', '.########.', '.########.', '.########.', '.########.', '.########.', '.########.', '.########.', '.########.', '..........']),
    plus: px(['....##....', '....##....', '....##....', '....##....', '##########', '##########', '....##....', '....##....', '....##....', '....##....']),
    star: px(['.....#.....', '.....#.....', '....###....', '###########', '.#########.', '..#######..', '..#######..', '.####.####.', '.###...###.', '##.......##', '...........'], 'star'),
    share: px(['....##....', '...####...', '..######..', '....##....', '....##....', '##..##..##', '##......##', '##......##', '##########', '##########']),
    chevron: px(['##......', '.##.....', '..##....', '...##...', '....##..', '...##...', '..##....', '.##.....', '##......']),
    arrow: px(['....#.....', '....##....', '#########.', '##########', '#########.', '....##....', '....#.....']),
    lock: px(['...####...', '..#....#..', '..#....#..', '..#....#..', '##########', '##########', '####..####', '####..####', '##########', '##########']),
    clock: px(['...######...', '.##......##.', '.#........#.', '#....#.....#', '#....#.....#', '#....#.....#', '#....####..#', '#..........#', '#..........#', '.#........#.', '.##......##.', '...######...']),
    bolt: px(['.......####.', '......####..', '.....####...', '....####....', '...#######..', '..#######...', '.....###....', '....###.....', '...###......', '..##........', '.##.........', '#...........']),
    sun: px(['.....##.....', '.#...##...#.', '..#......#..', '....####....', '...######...', '##.######.##', '##.######.##', '...######...', '....####....', '..#......#..', '.#...##...#.', '.....##.....']),
    scroll: px(['.#########..', '#.........#.', '.#.######.#.', '.#........#.', '.#.######.#.', '.#........#.', '.#.#####..#.', '.#........#.', '.#.######.#.', '.#........#.', '..#########.', '............']),
    gear: px(['............', '..##........', '############', '..##........', '............', '........##..', '############', '........##..', '............', '....##......', '############', '....##......'])
  };
  function paintIcons(root) {
    (root || document).querySelectorAll('[data-ico]').forEach(function (el) { if (!el.firstChild) el.innerHTML = I[el.getAttribute('data-ico')] || ''; });
  }
  function toggleHtml(action, on) {
    return '<label class="toggle"><input type="checkbox" data-change="' + action + '"' + (on ? ' checked' : '') + '><i></i></label>';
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

  /* ---------- Dad approval gate ---------- */
  function hasPin() { return !!state.config.dadPinHash; }
  function dadUnlocked() { return !hasPin() || now() < dadUnlockedUntil; }
  function dadGate(title, body, yes, fn) {
    if (!hasPin()) return confirmSheet(title, body, yes, fn);
    if (now() < dadUnlockedUntil) return fn();
    pinFn = fn; openSheet('pin', { title: title, body: body, yes: yes, pin: '' });
  }

  /* ---------- render ---------- */
  var TITLES = { today: 'Today', log: 'Activity', morning: 'Morning', agreement: 'Agreement' };
  function render() {
    if (dad) return renderDad();
    var n = now(), c = C.compute(state, n);
    $('#hdr-eyebrow').textContent = keyToLabel(state.day.date, { weekday: 'short', month: 'short', day: 'numeric' }) + ' · ' + (c.freeDay ? 'Free day' : c.weekend ? 'Weekend' : 'Weekday');
    $('#hdr-title').textContent = TITLES[ui.tab];
    document.querySelectorAll('nav.tabs button').forEach(function (b) {
      var on = b.getAttribute('data-tab') === ui.tab;
      b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    $('#view').innerHTML = ui.tab === 'log' ? viewLog(c, n) : ui.tab === 'morning' ? viewMorning(c) : ui.tab === 'agreement' ? viewAgreement(c) : viewToday(c, n);
    document.title = state.timer ? C.fmtClockMs(C.timerElapsed(state.timer, n)) + ' · ' + (state.timer.kind === 'screen' ? 'Screen time' : 'Activity') : 'Balance';
  }

  /* Today */
  function viewToday(c, n) {
    var h = '<div class="stack">';
    if (!isStandalone() && !ui.installDismissed) h += installCard();
    h += freeDayCard(c);
    h += preflightCard(c);
    h += timerCard(c, n);
    if (c.training) h += trainingCard();
    h += screenCard(c, n) + bonusCard(c);
    if (c.overLimit >= 1) h += '<div class="card warn"><h3>Over the limit by ' + C.fmtMin(c.overLimit) + '</h3><p class="small muted" style="margin-top:6px">Log it honestly — talk it through with Dad when you review the day.</p></div>';
    h += screenLogCard() + flexibilityCard(c) + summaryCard(c);
    return h + '</div>';
  }

  function installCard() {
    return '<div class="card tint"><div class="row between"><h3>Install Balance</h3>' +
      '<button class="linkbtn" data-action="dismiss-install">Not now</button></div>' +
      '<ol style="margin:10px 0 0;padding-left:26px;line-height:1.3">' +
      '<li>Open this page in <b>Safari</b>.</li>' +
      '<li>Tap <b>Share</b> <span style="display:inline-block;width:18px;vertical-align:-2px">' + I.share + '</span></li>' +
      '<li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>' +
      '<li>Open <b>Balance</b> from your Home Screen.</li></ol>' +
      '<p class="hint">Install first, then start tracking: the Home Screen app keeps its own copy of your data. Everything stays on this phone.</p></div>';
  }

  function freeDayCard(c) {
    if (c.freeDay) {
      return '<div class="card free"><div class="row">' + I.star + '<h2 style="flex:1">Free Day!</h2><span class="pill gold">Dad approved</span></div>' +
        '<p style="margin-top:10px">No screen limits today. Enjoy it — sleep and responsibilities still come first.</p>' +
        '<div class="btns"><button class="btn sm" data-action="end-free-day">End Free Day</button></div></div>';
    }
    return '<button class="card row" style="width:100%;text-align:left;padding:12px 16px" data-action="free-day">' + I.star +
      '<div style="flex:1"><h3>Free Day</h3><p class="small muted" style="margin-top:4px">No screen limits for today · Dad approves</p></div>' + I.chevron + '</button>';
  }

  function checkItems(cl, readOnly) {
    return cl.items.map(function (it) {
      var tag = readOnly ? 'div' : 'button';
      return '<' + tag + ' class="check' + (it.done ? ' on' : '') + '"' + (readOnly ? '' : ' data-action="check" data-id="' + it.id + '"' + (it.locked ? ' disabled' : '')) +
        '><span class="box">' + I.check + '</span><span class="label">' + esc(it.label) +
        (it.locked ? '<br><span class="small muted">Set from bedtime and wake-up times</span>' : '') + '</span></' + tag + '>';
    }).join('');
  }
  function preflightCard(c) {
    if (!c.schoolDay) return '';
    var cl = c.checklist;
    if (cl.complete) {
      return '<button class="card tint row" style="text-align:left;width:100%" data-action="tab" data-tab="morning"><span class="count done">' + cl.count + '/' + cl.total + '</span>' +
        '<div style="flex:1"><h3>Preflight clear!</h3><p class="small muted" style="margin-top:4px">Ready means ready.' + (cl.sleepMins !== null ? ' Slept ' + C.fmtSleep(cl.sleepMins) + '.' : '') + '</p></div>' + I.chevron + '</button>';
    }
    return '<div class="card' + (c.schoolMorning && !c.freeDay ? ' warn' : '') + '"><div class="row between"><h2>Morning Preflight</h2><span class="pill">' + cl.count + '/' + cl.total + '</span></div>' +
      '<p class="small muted" style="margin-top:8px">' + (cl.sleepShort ? 'Under eight hours of sleep — skip morning screens today.' : 'Complete every item before screens on school mornings.') + '</p>' +
      '<div class="bar green" style="margin:12px 0 4px"><i style="width:' + Math.round(cl.count / cl.total * 100) + '%"></i></div>' +
      '<div>' + checkItems(cl, false) + '</div>' +
      '<button class="linkbtn" data-action="tab" data-tab="morning">Enter sleep times</button></div>';
  }

  function timerCard(c, n) {
    var t = state.timer; if (!t) return '';
    var el = C.timerElapsed(t, n), pause = t.paused
      ? '<button class="btn" data-action="timer-resume">' + I.play + 'Resume</button>'
      : '<button class="btn" data-action="timer-pause">' + I.pause + 'Pause</button>';
    var status = t.paused ? '<span class="pill blink">Paused</span>' : '<span class="pill">● Rec</span>';
    if (t.kind === 'activity') {
      var credit = Math.floor(el / C.MIN / C.STEP) * C.STEP;
      return '<div class="card timer"><div class="row between"><h3>' + esc(C.catName(t.cat, true)) + '</h3>' + status + '</div>' +
        '<div class="clock">' + C.fmtClockMs(el) + '</div>' +
        '<p class="small muted">' + (t.desc ? esc(t.desc) + ' · ' : '') + 'XP so far: ' + credit + ' min</p>' +
        '<div class="btns">' + pause + '<button class="btn primary" data-action="timer-end">' + I.stop + 'Finish</button></div></div>';
    }
    var rem = c.screen.remaining * C.MIN, over = !c.freeDay && rem <= 0;
    return '<div class="card timer' + (over ? ' over' : '') + '"><div class="row between"><h3>Screen time</h3>' + status + '</div>' +
      '<div class="clock">' + C.fmtClockMs(el) + '</div>' +
      '<p class="small muted">' + (c.freeDay ? 'Free Day — no limit' : over ? 'GAME OVER — time\'s up. Please end this session.' : C.fmtClockMs(rem) + ' left') + '</p>' +
      '<div class="btns">' + pause + '<button class="btn primary" data-action="timer-end">' + I.stop + 'End</button></div></div>';
  }

  function trainingCard() {
    var d = state.day.training, ex = d.exception;
    return '<div class="card' + (d.done ? ' tint' : '') + '">' +
      '<div class="row between"><span class="eyebrow">Today\'s quest</span>' + (d.done ? '<span class="pill green">Done</span>' : ex ? '<span class="pill">Excused</span>' : '') + '</div>' +
      '<button class="check' + (d.done ? ' on' : '') + '" data-action="training-toggle" style="border-top:0"' + (ex ? ' disabled' : '') + '>' +
      '<span class="box">' + I.check + '</span><span class="label">' + esc(state.config.trainingLabel) + '<br><span class="small muted">+' + C.roundStep(state.config.trainingMinutes) + ' min physical exercise</span></span></button>' +
      '<div class="chips" style="margin-top:8px">' + ['Illness', 'Injury', 'Session canceled'].map(function (r) {
        return '<button class="chip' + (ex === r ? ' on' : '') + '" data-action="training-exception" data-reason="' + r + '">' + r + '</button>';
      }).join('') + '</div></div>';
  }

  function screenCard(c, n) {
    var b = c.screen, running = state.timer && state.timer.kind === 'screen', can = C.canStart(state, 'screen', n);
    var h = '<div class="card"><div class="row between"><h2>Screen time</h2><span class="pill">' + (c.freeDay ? 'Unlimited' : b.guaranteed + ' min base') + '</span></div>';
    if (c.freeDay) {
      h += '<div style="margin-top:14px" class="big">∞<small>Free day</small></div><div class="meta" style="margin-top:12px"><span>Used ' + C.fmtMin(b.used) + '</span></div>';
    } else {
      var total = b.used + b.rolledOut + b.remaining, pct = total > 0 ? Math.min(100, (b.used + b.rolledOut) / total * 100) : (b.used > 0 ? 100 : 0);
      var extras = [];
      if (b.rolledIn) extras.push('+' + b.rolledIn + ' rolled over');
      if (c.bonus.total) extras.push('+' + Math.round(c.bonus.total) + ' bonus');
      h += '<div style="margin-top:14px" class="big">' + minsLeft(b.remaining) + '<small>min left</small></div>' +
        '<div class="bar' + (b.remaining <= 0 && b.used > 0 ? ' over' : '') + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
        '<div class="meta"><span>Used ' + C.fmtMin(b.used) + '</span><span>' + (extras.join(' · ') || 'Earn more below') + '</span></div>';
    }
    h += '<p class="hint">Games, TV, YouTube, social, browsing — any mix. Family movie time doesn\'t count.</p>';
    if (running) h += '<div class="btns"><span class="pill green" style="justify-content:center;min-height:46px">▶ Running now</span></div>';
    else {
      h += '<div class="btns"><button class="btn primary" data-action="start" data-kind="screen"' + (can.ok ? '' : ' disabled') + '>' + I.play + 'Start Screen Time</button></div>';
      if (!can.ok && !state.timer) h += '<p class="hint warn">' + esc(can.reason) + '</p>';
    }
    if (!c.freeDay) {
      if (b.rolledOut) h += '<div class="row between" style="margin-top:14px"><span class="small">' + I.arrow.replace('class="px ', 'style="width:18px;vertical-align:-2px" class="px ') + ' ' + b.rolledOut + ' min banked for tomorrow</span><button class="linkbtn" data-action="undo-rollover">Undo</button></div>';
      if (b.remaining >= 1 && !running) h += '<div class="btns"><button class="btn ghost" data-action="rollover">' + I.arrow + 'Roll ' + Math.floor(b.remaining + 1e-6) + ' min to tomorrow</button></div>';
    }
    return h + '</div>';
  }

  function bonusCard(c) {
    var e = c.earned, pct = e.cap ? e.approved / e.cap * 100 : 0;
    var h = '<div class="card"><div class="row between"><h2>Bonus XP</h2><span class="pill">Up to ' + e.cap / 60 + ' hr</span></div>' +
      '<div style="margin-top:14px" class="big">' + minsLeft(c.bonus.left) + '<small>bonus min</small></div>' +
      '<div class="bar green"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span>Activity ' + Math.round(e.approved) + '/' + e.cap + '</span><span>Level-ups +' + Math.round(c.achievements.approved) + '</span></div>';
    var pending = Math.round(e.pending + c.achievements.pending);
    if (pending >= 1) h += '<p class="hint">' + pending + ' min waiting for Dad\'s approval. <button class="linkbtn" data-action="tab" data-tab="log">Review</button></p>';
    else if (!c.activityMinutes) h += '<p class="hint">Every minute of qualifying activity earns one more minute of screen time.</p>';
    h += '<div class="btns"><button class="btn" data-action="open-activity" data-mode="timer">' + I.play + 'Activity</button><button class="btn" data-action="open-activity" data-mode="log">' + I.plus + 'Log time</button></div>' +
      '<div class="btns"><button class="btn gold" data-action="open-achievement">' + I.star + 'Level up</button></div>';
    return h + '</div>';
  }

  function screenLogCard() {
    var s = state.day.sessions;
    var h = '<div class="card"><div class="row between"><h3>Screen log</h3><button class="btn sm" data-action="open-session">' + I.plus + 'Add</button></div>';
    if (!s.length) h += '<p class="small muted" style="margin-top:10px">Finished sessions show up here. Tap one to fix it.</p>';
    else {
      h += '<div class="list" style="margin-top:6px">';
      s.slice().reverse().forEach(function (x) {
        var when = x.startedAt ? new Date(x.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Manual entry';
        h += '<button class="item" style="background:none;border-left:0;border-right:0;border-bottom:0;text-align:left;width:100%" data-action="edit-session" data-id="' + x.id + '">' +
          '<div class="grow"><div class="title">Screen time</div><div class="sub">' + when + (x.note ? ' · ' + esc(x.note) : '') + (x.edited ? ' · corrected' : '') + '</div></div>' +
          '<span class="num">' + C.fmtMin(x.ms / C.MIN) + '</span><span style="width:10px">' + I.chevron + '</span></button>';
      });
      h += '</div>';
    }
    return h + '</div>';
  }

  function flexibilityCard(c) {
    var d = state.day;
    var h = '<div class="card"><h3>Flexibility</h3>';
    if (!c.weekend) h += '<div class="row between" style="margin-top:12px"><div><div>No school today</div><div class="small muted">Turns off the morning checklist rule</div></div>' + toggleHtml('no-school', d.noSchool) + '</div>';
    if (d.exceptions.length) {
      h += '<div class="list" style="margin-top:10px">' + d.exceptions.map(function (e) {
        return '<div class="item"><div class="grow"><div class="title">' + esc(e.text) + '</div><div class="sub">' + (+e.minutes ? '+' + e.minutes + ' min screen time' : 'Agreed together') + '</div></div>' +
          '<button class="mini" data-action="del-exception" data-id="' + e.id + '">Remove</button></div>';
      }).join('') + '</div>';
    }
    h += '<div class="btns"><button class="btn ghost" data-action="open-exception">' + I.plus + 'Agreed exception</button></div>' +
      '<p class="hint">Special occasions, tough days, plans with friends — agree together, then note it here.</p></div>';
    return h;
  }

  function summaryCard(c) {
    var d = state.day, rows = [
      ['Screen time used', C.fmtMin(c.screen.used)],
      ['Qualifying activity', C.fmtMin(c.activityMinutes)],
      ['Bonus used', C.fmtMin(c.bonus.used) + ' of ' + Math.round(c.bonus.total)],
      ['Remaining', c.freeDay ? 'Free Day' : C.fmtMin(c.screen.remaining)],
      ['Morning checklist', c.schoolDay ? c.checklist.count + ' of ' + c.checklist.total : 'No school']
    ];
    if (c.screen.rolledIn) rows.splice(1, 0, ['Rolled in', C.fmtMin(c.screen.rolledIn)]);
    if (c.screen.rolledOut) rows.push(['Banked for tomorrow', C.fmtMin(c.screen.rolledOut)]);
    if (c.training) rows.push(['Morning training', d.training.done ? 'Done' : d.training.exception ? 'Excused · ' + d.training.exception : 'Not yet']);
    return '<div class="card"><h3>Daily summary</h3><div style="margin-top:8px">' +
      rows.map(function (r) { return '<div class="sumrow"><span class="muted">' + r[0] + '</span><b>' + esc(r[1]) + '</b></div>'; }).join('') + '</div>' +
      '<button class="check' + (d.ack ? ' on' : '') + '" data-action="toggle-ack" style="margin-top:6px"><span class="box">' + I.check + '</span><span class="label">I confirm that my log is accurate and reflects genuine effort.</span></button>' +
      '<button class="check' + (d.parentReviewed ? ' on' : '') + '" data-action="toggle-parent"><span class="box">' + I.check + '</span><span class="label">Parent review <span class="muted">(Dad)</span></span></button>' +
      '<div class="btns"><button class="btn primary" data-action="send-dad">' + I.share + 'Send to Dad</button></div>' +
      '<div class="btns"><button class="btn" data-action="copy-summary">Copy summary</button></div>' +
      '<p class="hint">Send to Dad shares a private link to a read-only view of today, as it looks right now.</p></div>';
  }

  var PRINCIPLES = [
    'Sleep, school, health and family responsibilities take priority.',
    'Eight hours of sleep is the mandatory nightly minimum.',
    'Downtime is allowed. Not every moment needs to be productive.',
    'Family time is not transactional. Watching a movie or show together as a family does not count against screen time.',
    'Special occasions, including planned online activities with friends, can be discussed and agreed on.',
    'Difficult days can be approached with flexibility.',
    'Effort matters more than performance.',
    'Asking for emotional support will never cost recreational screen privileges.',
    'The purpose is independence and self-regulation, not simply compliance.'
  ];
  function principlesList() { return '<ul class="principles">' + PRINCIPLES.map(function (p) { return '<li>' + p + '</li>'; }).join('') + '</ul>'; }

  /* Activity */
  function viewLog(c, n) {
    var d = state.day, e = c.earned;
    var h = '<div class="stack">' + (state.timer && state.timer.kind === 'activity' ? timerCard(c, n) : '');
    h += '<div class="card"><div class="row between"><span class="eyebrow">Activity XP today</span><span class="pill">Cap ' + e.cap + '</span></div>' +
      '<div class="big" style="margin-top:10px">' + c.activityMinutes + '<small>min</small></div>' +
      '<div class="bar green"><i style="width:' + Math.min(100, c.activityMinutes / e.cap * 100).toFixed(1) + '%"></i></div>' +
      '<div class="meta"><span>Earned ' + Math.round(e.potential) + '</span><span>' + Math.round(e.approved) + ' approved</span></div>' +
      '<div class="chips" style="margin-top:14px">' + C.CATEGORIES.map(function (k) {
        var on = !!c.categoryMinutes[k.id];
        return '<span class="pill' + (on ? ' green' : '') + '">' + k.short + '</span>';
      }).join('') + '</div>' +
      '<p class="hint">' + (c.categoryCount >= 2 ? 'Combo! ' + c.categoryCount + ' different categories today.' : 'Aim for at least two different categories today.') + '</p>' +
      '<div class="btns"><button class="btn primary" data-action="open-activity" data-mode="timer"' + (state.timer ? ' disabled' : '') + '>' + I.play + 'Start</button>' +
      '<button class="btn" data-action="open-activity" data-mode="log">' + I.plus + 'Log time</button></div></div>';

    var anyPending = d.activities.some(function (a) { return !a.approved; });
    h += '<div class="card"><div class="row between"><h3>Entries</h3>' + (anyPending ? '<button class="btn sm" data-action="approve-all">Approve all</button>' : '') + '</div>';
    if (!d.activities.length) h += '<p class="empty">No activities yet. Start a timer or log time in 15-minute blocks.</p>';
    else {
      h += '<div class="list" style="margin-top:6px">' + d.activities.map(function (a, i) {
        var val = c.entryEarned[i];
        return '<div class="item"><button class="grow" style="background:none;border:0;padding:0;text-align:left" data-action="edit-activity" data-id="' + a.id + '">' +
          '<div class="title">' + esc(a.desc || C.catName(a.cat)) + '</div>' +
          '<div class="sub">' + C.catName(a.cat, true) + ' · ' + a.minutes + ' min · ' + (val ? '+' + val + ' XP' : 'over daily cap') + (a.source === 'training' ? ' · quest' : '') + '</div></button>' +
          '<button class="mini' + (a.approved ? ' on' : '') + '" data-action="approve" data-id="' + a.id + '">' + (a.approved ? I.check : 'OK?') + '</button></div>';
      }).join('') + '</div>';
    }
    h += '<p class="hint">Dad approves entries when you review the log together. Editing an entry clears its approval.</p></div>';

    h += '<div class="card"><div class="row">' + I.star + '<h2 style="flex:1">Level up</h2><span class="pill gold">+' + Math.round(c.achievements.approved) + ' min</span></div>' +
      '<p class="small muted" style="margin-top:8px">Big wins earn extra screen time for the day — raising a grade, recognition from a teacher, an award, a personal best. Not limited by the daily cap.</p>';
    if (d.achievements.length) {
      h += '<div class="list" style="margin-top:8px">' + d.achievements.map(function (a) {
        return '<div class="item"><div class="grow"><div class="title">' + esc(a.kind) + '</div><div class="sub">' + (a.desc ? esc(a.desc) + ' · ' : '') + '+' + a.minutes + ' min</div></div>' +
          '<button class="mini' + (a.approved ? ' on' : '') + '" data-action="approve-ach" data-id="' + a.id + '">' + (a.approved ? I.check : 'OK?') + '</button>' +
          '<button class="mini" data-action="del-ach" data-id="' + a.id + '" aria-label="Remove">Del</button></div>';
      }).join('') + '</div>';
    }
    h += '<div class="btns"><button class="btn gold" data-action="open-achievement">' + I.star + 'Add achievement</button></div></div>';

    h += '<div class="card flat"><h3>What counts</h3><div class="list" style="margin-top:6px">' + C.CATEGORIES.map(function (k) {
      return '<div class="item"><div class="grow"><div class="title">' + k.name + '</div><div class="sub">' + k.examples + '</div></div></div>';
    }).join('') + '</div><p class="hint">Homework, recreational reading, passive attendance and simply being away from screens don\'t qualify. Agree on questionable activities beforehand.</p></div>';
    return h + '</div>';
  }

  /* Morning */
  function viewMorning(c) {
    var d = state.day, cl = c.checklist;
    var h = '<div class="stack">';
    if (!c.schoolDay) h += '<div class="card flat"><p class="muted">' + (c.weekend ? 'It\'s the weekend' : 'No school today') + ' — the Preflight Checklist is optional. Sleep still comes first.</p></div>';
    var status = !c.schoolDay ? 'Optional today' : cl.complete ? 'Ready. Morning screens unlocked.' : cl.sleepShort ? 'No morning screens today' : 'Complete every item before screens';
    h += '<div class="card"><div class="row"><span class="count' + (cl.complete ? ' done' : '') + '">' + cl.count + '/' + cl.total + '</span>' +
      '<div><h2>' + (cl.complete ? 'Preflight clear!' : 'Preflight') + '</h2><p class="muted" style="margin-top:6px">' + status + '</p></div></div>' +
      '<div class="bar green"><i style="width:' + Math.round(cl.count / cl.total * 100) + '%"></i></div></div>';
    h += '<div class="card"><h3>Sleep</h3><div class="row" style="gap:10px;margin-top:4px">' +
      '<label class="field" style="flex:1"><span>Bedtime</span><input class="input" type="time" data-change="bedtime" value="' + esc(d.bedtime) + '"></label>' +
      '<label class="field" style="flex:1"><span>Wake-up</span><input class="input" type="time" data-change="wake" value="' + esc(d.wake) + '"></label></div>';
    if (cl.sleepMins !== null) {
      h += '<p class="hint' + (cl.sleepShort ? ' warn' : '') + '"><b>' + C.fmtSleep(cl.sleepMins) + '</b> of sleep. ' +
        (cl.sleepShort ? 'Under eight hours — skip morning screens today.' : 'Eight-hour minimum met.') + '</p>';
    } else h += '<p class="hint">Optional. Enter both times to calculate sleep automatically.</p>';
    h += '<p class="hint">Eight hours is the mandatory minimum. Staying up late or waking early for screens isn\'t allowed.</p></div>';
    h += '<div class="card" style="padding-top:6px;padding-bottom:6px">' + checkItems(cl, false) + '</div>';
    h += '<div class="card tint"><p class="statement">Ready means ready. I can walk out the door immediately when my family is ready to leave.</p>' +
      '<p class="hint">Once everything is complete, I may use my screen time until we leave. Morning screen time counts toward my daily allowance.</p></div>';
    return h + '</div>';
  }

  /* Agreement */
  function viewAgreement(c) {
    var a = state.agreement, cfg = state.config, review = C.reviewDate(a);
    var sec = function (n, title, body) { return '<div class="card doc"><div class="num-label">' + n + '</div><h2 style="margin:6px 0 10px">' + title + '</h2>' + body + '</div>'; };
    var h = '<div class="stack">';
    h += '<div class="card tint"><div class="eyebrow">The Balance Plan</div><p class="statement" style="margin-top:8px">Confidence, connection and personal accountability.</p>' +
      '<p class="hint">' + (review ? 'Two-week trial · review together on <b>' + keyToLabel(review, { weekday: 'long', month: 'long', day: 'numeric' }) + '</b>' : 'Two-week trial · the review date is set once Cash and Dad have both agreed') + '</p></div>';
    h += sec('01', 'Purpose', '<p>Build a balanced, fulfilling life through activities that develop confidence, skills, independence and meaningful relationships. Recreational screen time is one part of that life.</p>');
    h += sec('02', 'Screen time',
      '<table class="allow"><tr><th></th><th>Guaranteed</th><th>Bonus (earned)</th></tr>' +
      '<tr><td>Mon–Fri</td><td>120 min</td><td>Up to 2 hr</td></tr>' +
      '<tr><td>Sat–Sun</td><td>' + cfg.weekendScreenMinutes + ' min</td><td>Up to 3 hr</td></tr></table>' +
      '<p style="margin-top:12px">One shared allowance that never needs to be earned. It covers gaming and all other recreational screens — TV, streaming, YouTube, social media and browsing on any device — in any mix. Schoolwork and necessary communication are excluded.</p>' +
      '<p><b>Earn more.</b> One minute of qualifying activity earns one more minute of screen time, in 15-minute blocks, up to the daily bonus cap.</p>' +
      '<p><b>Level up.</b> Real achievements — a raised grade, recognition from a teacher, an award or personal best — can earn extra time for that day, agreed with Dad.</p>' +
      '<p><b>Roll over.</b> Unused time (guaranteed, rolled-in or approved bonus) can be banked for the next day only. Pending minutes don\'t roll over.</p>' +
      '<p><b>Free Day.</b> With Dad\'s approval, a day can be a Free Day with no screen limits.</p>');
    h += sec('03', 'Weekly commitments',
      (cfg.trainingEnabled ? '<p><b>Tuesday and Thursday:</b> attend the football team\'s morning weightlifting sessions until spring sports begin. These sessions count toward earned time. Illness, injury and canceled sessions are reasonable exceptions.</p>' : '<p>Morning weightlifting sessions are currently turned off (spring sports have begun).</p>') +
      '<p><b>School mornings:</b> complete the Morning Preflight Checklist before recreational screens. Morning use counts toward the daily allowance.</p>');
    h += sec('04', 'Qualifying activities', '<ul>' + C.CATEGORIES.map(function (k) { return '<li><b>' + k.name + '.</b> ' + k.examples + '</li>'; }).join('') + '</ul>');
    h += sec('05', 'Activity standards',
      '<p>Be intentional, engaged and constructive. Choose a purpose, participate actively and invest in yourself or contribute to others. Effort matters more than performance.</p>' +
      '<p>Aim for two activity categories each day. Assigned chores count. Homework, recreational reading, passive attendance and simply being off screens do not earn bonus time. Agree on questionable activities beforehand.</p>' +
      '<p>Track active time honestly in 15-minute increments, using reasonable estimates. Review the log together once a day. You own the process.</p>');
    h += sec('06', 'Balance and flexibility', principlesList());
    h += sec('07', 'Mutual commitments',
      '<h3>Cash agrees to</h3><ul><li>Track time honestly.</li><li>Honor agreed limits.</li><li>Participate meaningfully in qualifying activities.</li><li>Complete his responsibilities.</li><li>Take ownership of the process.</li></ul>' +
      '<h3 style="margin-top:16px">Dad agrees to</h3><ul><li>Honor guaranteed and legitimately earned time.</li><li>Apply expectations fairly and consistently.</li><li>Approach disagreements respectfully.</li><li>Discuss changes together.</li><li>Prioritize well-being over rigid enforcement.</li></ul>' +
      '<p style="margin-top:10px">We agree to treat each other with respect and prioritize well-being. We will try this plan for two weeks, then review what is working and what needs to change — together.</p>');
    var ack = function (who, label, at) {
      return '<button class="check' + (at ? ' on' : '') + '" data-action="agree" data-who="' + who + '"><span class="box">' + I.check + '</span><span class="label">' + label +
        (at ? '<br><span class="small muted">Agreed ' + fmtDateLong(at) + '</span>' : '') + '</span></button>';
    };
    h += '<div class="card"><h2 style="margin-bottom:6px">Acknowledgment</h2>' +
      ack('cash', 'I am Cash. I have read, understood and agreed to the Balance Plan.', a.cashAt) +
      ack('dad', 'I am Dad. I have read, understood and agreed to the Balance Plan.', a.dadAt) +
      (review ? '<p class="hint">Trial review: <b>' + keyToLabel(review) + '</b></p>' : '') + '</div>';
    h += '<div class="card flat"><h3>Your data</h3><p class="muted" style="margin-top:8px">Balance has no accounts, servers or tracking. Everything is stored only on this phone. Clearing Safari\'s website data or deleting the Home Screen app erases it, including these acknowledgments. App updates keep your data.</p></div>';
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
    var cfg = Object.assign({}, state.config); delete cfg.dadPinHash;
    return {
      v: 2, at: n, config: cfg, agreement: state.agreement,
      day: {
        date: d.date, checklist: d.checklist, bedtime: d.bedtime, wake: d.wake, training: d.training, noSchool: d.noSchool,
        ack: d.ack, parentReviewed: d.parentReviewed, exceptions: d.exceptions, achievements: d.achievements,
        rolledIn: d.rolledIn, rolledOut: d.rolledOut, freeDay: d.freeDay,
        sessions: d.sessions.map(function (x) { return { id: x.id, type: x.type, ms: Math.round(x.ms), startedAt: x.startedAt, manual: x.manual, note: x.note, edited: x.edited }; }),
        activities: d.activities
      },
      timer: t ? { kind: t.kind, cat: t.cat, desc: t.desc, paused: !!t.paused, accumulated: C.timerElapsed(t, n), startedAt: n, firstStartedAt: t.firstStartedAt } : null
    };
  }
  function sendToDad() {
    encodeSnap(makeSnapshot()).then(function (code) {
      var url = location.origin + location.pathname + '#dad=' + code;
      if (navigator.share) {
        navigator.share({ title: 'Balance', text: 'Balance — my day so far', url: url }).catch(function (e) { if (e && e.name !== 'AbortError') copyLink(url); });
      } else copyLink(url);
    }).catch(function () { toast('Could not create the link.'); });
  }
  function copyLink(url) {
    var ok = function () { toast('Link copied — paste it in a text to Dad.'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(url).then(ok, function () { if (fallbackCopy(url)) ok(); });
    else if (fallbackCopy(url)) ok();
  }

  function renderDad() {
    var n = dad.at, c = C.compute(state, n), d = state.day;
    var asOf = new Date(dad.at), stale = d.date !== C.dateKey(new Date());
    $('#hdr-eyebrow').textContent = 'Dad view · ' + keyToLabel(d.date, { weekday: 'short', month: 'short', day: 'numeric' });
    $('#hdr-title').textContent = 'Cash\'s day';
    document.title = 'Balance — Dad view';
    var h = '<div class="stack">';
    h += '<div class="card ' + (stale ? 'warn' : 'tint') + '"><div class="row between"><h3>As of ' + asOf.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + (stale ? ', ' + asOf.toLocaleDateString(undefined, { weekday: 'short' }) : '') + '</h3><span class="pill">Read-only</span></div>' +
      '<p class="muted" style="margin-top:8px">' + (stale ? 'This snapshot is from an earlier day. ' : '') + 'This is what Cash\'s app showed when he sent it. For an update, ask him to tap Send to Dad again. Approvals happen on his phone.</p></div>';
    if (c.freeDay) h += '<div class="card free"><div class="row">' + I.star + '<h2>Free Day</h2></div><p style="margin-top:8px">No screen limits today (approved).</p></div>';
    var t = state.timer;
    if (t) {
      h += '<div class="card timer"><div class="row between"><h3>' + (t.kind === 'activity' ? esc(C.catName(t.cat, true)) : 'Screen time') + '</h3><span class="pill">' + (t.paused ? 'Paused' : 'Running') + '</span></div>' +
        '<div class="clock">' + C.fmtClockMs(C.timerElapsed(t, n)) + '</div><p class="small muted">' + (t.kind === 'activity' ? (t.desc ? esc(t.desc) + ' · ' : '') + 'activity timer when sent' : 'elapsed when sent') + '</p></div>';
    }
    if (c.schoolDay) {
      h += '<div class="card"><div class="row between"><h2>Preflight</h2><span class="pill' + (c.checklist.complete ? ' green' : '') + '">' + c.checklist.count + '/' + c.checklist.total + '</span></div>' +
        (c.checklist.sleepMins !== null ? '<p class="' + (c.checklist.sleepShort ? 'hint warn' : 'hint') + '">Sleep: <b>' + C.fmtSleep(c.checklist.sleepMins) + '</b> (bed ' + C.fmtClock(d.bedtime) + ', up ' + C.fmtClock(d.wake) + ')</p>' : '') +
        '<div style="margin-top:6px">' + checkItems(c.checklist, true) + '</div></div>';
    }
    if (c.training) h += '<div class="card"><div class="row between"><h3 style="flex:1">' + esc(state.config.trainingLabel) + '</h3><span class="pill' + (d.training.done ? ' green' : '') + '">' + (d.training.done ? 'Done' : d.training.exception ? 'Excused' : 'Not yet') + '</span></div>' +
      (d.training.exception ? '<p class="hint">' + esc(d.training.exception) + '</p>' : '') + '</div>';
    var b = c.screen, tot = b.used + b.rolledOut + b.remaining, pct = tot > 0 ? Math.min(100, (b.used + b.rolledOut) / tot * 100) : 0;
    h += '<div class="card"><div class="row between"><h2>Screen time</h2><span class="pill">' + (c.freeDay ? 'Unlimited' : b.guaranteed + ' min base') + '</span></div>' +
      '<div style="margin-top:14px" class="big">' + (c.freeDay ? '∞' : minsLeft(b.remaining)) + '<small>' + (c.freeDay ? 'free day' : 'min left') + '</small></div>' +
      (c.freeDay ? '' : '<div class="bar' + (b.remaining <= 0 && b.used > 0 ? ' over' : '') + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>') +
      '<div class="meta"><span>Used ' + C.fmtMin(b.used) + '</span><span>' + [b.rolledIn ? '+' + b.rolledIn + ' rolled in' : '', b.rolledOut ? b.rolledOut + ' banked' : ''].filter(Boolean).join(' · ') + '</span></div></div>';
    var e = c.earned;
    h += '<div class="card"><div class="row between"><h2>Bonus XP</h2><span class="pill">Cap ' + e.cap + '</span></div>' +
      '<div style="margin-top:14px" class="big">' + minsLeft(c.bonus.left) + '<small>bonus min</small></div>' +
      '<div class="meta" style="margin-top:12px"><span>Activity ' + Math.round(e.approved) + ' approved' + (e.pending ? ', ' + Math.round(e.pending) + ' pending' : '') + '</span><span>Level-ups +' + Math.round(c.achievements.approved) + '</span></div></div>';
    if (c.overLimit >= 1) h += '<div class="card warn"><h3>Over the limit by ' + C.fmtMin(c.overLimit) + '</h3></div>';
    h += '<div class="card"><div class="row between"><h3>Activities</h3><span class="small muted">' + C.fmtMin(c.activityMinutes) + ' · ' + c.categoryCount + ' categor' + (c.categoryCount === 1 ? 'y' : 'ies') + '</span></div>';
    h += d.activities.length ? '<div class="list" style="margin-top:6px">' + d.activities.map(function (a, i) {
      return '<div class="item"><div class="grow"><div class="title">' + esc(a.desc || C.catName(a.cat)) + '</div><div class="sub">' + C.catName(a.cat, true) + ' · ' + a.minutes + ' min · ' + (c.entryEarned[i] ? '+' + c.entryEarned[i] + ' XP' : 'over cap') + '</div></div>' +
        '<span class="pill' + (a.approved ? ' green' : '') + '">' + (a.approved ? 'OK' : 'Pending') + '</span></div>';
    }).join('') + '</div>' : '<p class="empty">No activities logged.</p>';
    h += '</div>';
    if (d.achievements.length) h += '<div class="card"><div class="row">' + I.star + '<h3>Level-ups</h3></div><div class="list" style="margin-top:6px">' + d.achievements.map(function (a) {
      return '<div class="item"><div class="grow"><div class="title">' + esc(a.kind) + '</div><div class="sub">' + (a.desc ? esc(a.desc) + ' · ' : '') + '+' + a.minutes + ' min</div></div><span class="pill' + (a.approved ? ' green' : '') + '">' + (a.approved ? 'OK' : 'Pending') + '</span></div>';
    }).join('') + '</div></div>';
    h += '<div class="card"><h3>Screen log</h3>' + (d.sessions.length ? '<div class="list" style="margin-top:6px">' + d.sessions.slice().reverse().map(function (x) {
      var when = x.startedAt ? new Date(x.startedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Manual entry';
      return '<div class="item"><div class="grow"><div class="title">Screen time</div><div class="sub">' + when + (x.note ? ' · ' + esc(x.note) : '') + (x.edited ? ' · corrected' : '') + '</div></div><span>' + C.fmtMin(x.ms / C.MIN) + '</span></div>';
    }).join('') + '</div>' : '<p class="empty">No finished sessions.</p>') + '</div>';
    if (d.exceptions.length) h += '<div class="card"><h3>Agreed exceptions</h3><div class="list" style="margin-top:6px">' + d.exceptions.map(function (x) {
      return '<div class="item"><div class="grow"><div class="title">' + esc(x.text) + '</div><div class="sub">' + (+x.minutes ? '+' + x.minutes + ' min screen time' : 'Agreed together') + '</div></div></div>';
    }).join('') + '</div></div>';
    h += '<div class="card"><h3>Accountability</h3><div style="margin-top:8px">' +
      '<div class="sumrow"><span class="muted">Log confirmed by Cash</span><b>' + (d.ack ? 'Yes' : 'Not yet') + '</b></div>' +
      '<div class="sumrow"><span class="muted">Parent review</span><b>' + (d.parentReviewed ? 'Done' : 'Not yet') + '</b></div>' +
      '<div class="sumrow"><span class="muted">Agreement</span><b>' + (state.agreement.cashAt && state.agreement.dadAt ? 'Review ' + keyToLabel(C.reviewDate(state.agreement), { month: 'short', day: 'numeric' }) : 'Not yet agreed by both') + '</b></div></div>' +
      '<div class="btns"><button class="btn" data-action="dad-copy">Copy</button><button class="btn primary" data-action="dad-close">Done</button></div></div>';
    $('#view').innerHTML = h + '</div>';
  }

  /* ---------- sheets ---------- */
  function openSheet(type, data) {
    sheet = type; draft = data || {};
    renderSheet();
    $('#scrim').classList.add('on'); $('#sheet').classList.add('on');
    if (type === 'pin' || type === 'setpin') setTimeout(function () { var i = $('#sheet input'); if (i) i.focus(); }, 250);
  }
  function closeSheet() { sheet = null; $('#scrim').classList.remove('on'); $('#sheet').classList.remove('on'); }
  function sheetHead(title, close) { return '<div class="grab"></div><header><h2>' + title + '</h2><button class="linkbtn" data-action="close-sheet">' + (close || 'Cancel') + '</button></header>'; }
  function stepper(field, val, unit) {
    return '<div class="stepper"><button type="button" data-action="step" data-field="' + field + '" data-d="-1" aria-label="Less">−</button><output>' + val + ' ' + unit + '</output><button type="button" data-action="step" data-field="' + field + '" data-d="1" aria-label="More">+</button></div>';
  }
  function pinInput(field) { return '<input class="input" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="8" data-field="' + field + '" value="">'; }
  function renderSheet() {
    var h = '', d = draft;
    if (sheet === 'activity') {
      var editing = !!d.id;
      h = sheetHead(editing ? 'Edit activity' : d.mode === 'timer' ? 'Start activity' : 'Log activity');
      h += '<div class="field"><span>Category</span><div class="catgrid">' + C.CATEGORIES.map(function (k) {
        return '<button type="button" class="' + (d.cat === k.id ? 'on' : '') + '" data-action="pick-cat" data-cat="' + k.id + '">' + k.name + '</button>';
      }).join('') + '</div></div>';
      var catInfo = C.CATEGORIES.filter(function (k) { return k.id === d.cat; })[0];
      if (catInfo) h += '<p class="hint">' + catInfo.examples + '</p>';
      h += '<label class="field"><span>Description or goal</span><input class="input" data-field="desc" maxlength="80" placeholder="e.g. Bench + squats, new song" value="' + esc(d.desc || '') + '"></label>';
      if (d.mode === 'log' || editing) h += '<div class="field"><span>Time (15-min blocks)</span>' + stepper('minutes', d.minutes, 'min') + '</div>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-activity"' + (d.cat ? '' : ' disabled') + '>' + (editing ? 'Save' : d.mode === 'timer' ? 'Start timer' : 'Log ' + d.minutes + ' min') + '</button></div>';
      if (editing) h += '<div class="btns"><button class="btn danger" data-action="delete-activity">Delete entry</button></div>';
    } else if (sheet === 'achievement') {
      h = sheetHead('Level up');
      h += '<p class="muted">Record a real win. Dad approves the bonus.</p>';
      h += '<div class="field"><span>What happened?</span><div class="chips">' + C.ACHIEVEMENT_KINDS.map(function (k) {
        return '<button type="button" class="chip' + (d.kind === k ? ' on' : '') + '" data-action="pick-ach" data-kind="' + esc(k) + '">' + esc(k) + '</button>';
      }).join('') + '</div></div>';
      h += '<label class="field"><span>Details</span><input class="input" data-field="desc" maxlength="80" placeholder="e.g. Chemistry C+ to B, Coach shout-out" value="' + esc(d.desc || '') + '"></label>';
      h += '<div class="field"><span>Bonus screen time</span>' + stepper('achMinutes', d.minutes, 'min') + '</div>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn gold" data-action="save-achievement"' + (d.kind ? '' : ' disabled') + '>' + I.star + 'Add level-up</button></div>';
    } else if (sheet === 'session') {
      h = sheetHead(d.id ? 'Fix session' : 'Add screen time');
      h += '<label class="field"><span>Minutes</span><input class="input" type="number" inputmode="numeric" min="0" max="900" data-field="minutes" value="' + d.minutes + '"></label>';
      if (!d.id) h += '<label class="field"><span>Note (optional)</span><input class="input" data-field="note" maxlength="60" placeholder="e.g. Forgot to start the timer" value="' + esc(d.note || '') + '"></label>';
      h += '<p class="hint">Use this for time you didn\'t track, or to fix a timer left running.</p>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-session">Save</button></div>';
      if (d.id) h += '<div class="btns"><button class="btn danger" data-action="delete-session">Delete session</button></div>';
    } else if (sheet === 'exception') {
      h = sheetHead('Agreed exception');
      h += '<label class="field"><span>What did you agree on?</span><input class="input" data-field="text" maxlength="80" placeholder="e.g. Online game night with friends" value="' + esc(d.text || '') + '"></label>';
      h += '<label class="field"><span>Extra screen time (min)</span><input class="input" type="number" inputmode="numeric" min="0" max="600" data-field="minutes" value="' + (d.minutes || 0) + '"></label>';
      h += '<p class="hint">Today only. Extra minutes need Dad\'s OK; leave 0 to just record the agreement.</p>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-exception">Save</button></div>';
    } else if (sheet === 'pin') {
      h = sheetHead(esc(d.title));
      h += '<p class="muted">' + esc(d.body) + '</p>';
      h += '<label class="field"><span>Dad PIN</span>' + pinInput('pin') + '</label>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="pin-submit">' + I.lock + esc(d.yes || 'Approve') + '</button></div>';
    } else if (sheet === 'setpin') {
      h = sheetHead(hasPin() ? 'Change Dad PIN' : 'Set Dad PIN');
      h += '<p class="muted">4–8 digits. Needed for Dad approvals: Free Day, approving time, extra-time exceptions and plan settings.</p>';
      h += '<label class="field"><span>New PIN</span>' + pinInput('p1') + '</label>';
      h += '<label class="field"><span>Repeat PIN</span>' + pinInput('p2') + '</label>';
      h += '<div class="btns" style="margin-top:20px"><button class="btn primary" data-action="save-pin">Save PIN</button></div>';
    } else if (sheet === 'settings') {
      var cfg = state.config, days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      h = sheetHead('Settings', 'Done');
      h += '<div class="field"><span>Look</span><div class="seg">' + ['system', 'light', 'dark'].map(function (t) {
        return '<button type="button" class="' + (cfg.theme === t ? 'on' : '') + '" data-action="set-theme" data-theme="' + t + '">' + (t === 'system' ? 'Auto' : t) + '</button>';
      }).join('') + '</div></div>';
      if ('Notification' in window) {
        var perm = Notification.permission;
        h += '<div class="card flat" style="margin-top:16px"><h3>Time-up alerts</h3><p class="muted" style="margin-top:6px">' +
          (perm === 'granted' ? 'Notifications are on.' : perm === 'denied' ? 'Blocked in iPhone Settings → Notifications → Balance.' : 'Get a notification when screen time runs out.') + '</p>' +
          (perm === 'default' ? '<div class="btns"><button class="btn" data-action="enable-notify">Turn on</button></div>' : '') + '</div>';
      }
      h += '<div class="card flat" style="margin-top:14px"><div class="row between"><h3>Dad PIN</h3><span class="pill' + (hasPin() ? ' green' : '') + '">' + (hasPin() ? 'On' : 'Off') + '</span></div>' +
        '<p class="muted" style="margin-top:6px">' + (hasPin() ? 'Dad approvals and plan settings need the PIN.' : 'Optional. Set one so only Dad can approve time, Free Days and plan changes.') + '</p>' +
        '<div class="btns"><button class="btn" data-action="set-pin">' + (hasPin() ? 'Change' : 'Set PIN') + '</button>' + (hasPin() ? '<button class="btn" data-action="remove-pin">Remove</button>' : '') + '</div></div>';
      if (!dadUnlocked()) {
        h += '<div class="card flat" style="margin-top:14px"><div class="row">' + I.lock.replace('class="px ', 'style="width:22px" class="px ') + '<h3>Plan settings</h3></div><p class="muted" style="margin-top:6px">Weekend allowance, weightlifting days, school mornings and Reset Day.</p>' +
          '<div class="btns"><button class="btn primary" data-action="unlock-settings">Unlock (Dad)</button></div></div>';
      } else {
        h += '<div class="card flat" style="margin-top:14px"><h3>Weekend</h3><div class="field"><span>Screen time per weekend day</span>' + stepper('weekendScreen', cfg.weekendScreenMinutes, 'min') + '</div>' +
          '<p class="hint">Weekdays: 120 min. Bonus: up to 2 hr weekdays, 3 hr weekends, plus level-ups.</p></div>';
        h += '<div class="card flat" style="margin-top:14px"><div class="row between"><div><h3>Morning lifting</h3><p class="muted" style="margin-top:6px">Turn off when spring sports begin</p></div>' + toggleHtml('training-enabled', cfg.trainingEnabled) + '</div>';
        if (cfg.trainingEnabled) {
          h += '<div class="field"><span>Days</span><div class="chips">' + days.map(function (nm, i) {
            return '<button type="button" class="chip' + (cfg.trainingDays.indexOf(i) !== -1 ? ' on' : '') + '" data-action="toggle-day" data-day="' + i + '">' + nm + '</button>';
          }).join('') + '</div></div>' +
            '<div class="field"><span>Credited time</span>' + stepper('trainingMinutes', C.roundStep(cfg.trainingMinutes), 'min') + '</div>' +
            '<label class="field"><span>Label</span><input class="input" data-setting="trainingLabel" maxlength="50" value="' + esc(cfg.trainingLabel) + '"></label>';
        }
        h += '</div>';
        h += '<div class="card flat" style="margin-top:14px"><h3>School mornings</h3><label class="field"><span>Preflight rule until</span><input class="input" type="time" data-setting="schoolMorningEnds" value="' + esc(cfg.schoolMorningEnds) + '"></label>' +
          '<p class="hint">On school days, screens before this time need a complete checklist and eight hours of sleep.</p></div>';
        h += '<div class="card flat" style="margin-top:14px"><h3>Reset</h3><p class="muted" style="margin-top:6px">Each day starts fresh automatically at midnight.</p><div class="btns"><button class="btn danger" data-action="reset-day">Reset Day</button></div></div>';
      }
      h += '<div class="card flat" style="margin-top:14px"><h3>Your data</h3><p class="muted" style="margin-top:6px">Stored only on this device — no accounts, servers or tracking. Clearing browser data or removing the app erases it. Nothing is archived.</p>' +
        (!isStandalone() ? '<div class="btns"><button class="btn ghost" data-action="show-install">Show install guide</button></div>' : '') + '</div>';
    } else if (sheet === 'confirm') {
      h = '<div class="grab"></div><h2 style="margin:6px 0 12px">' + esc(d.title) + '</h2><p class="muted">' + esc(d.body) + '</p>' +
        '<div class="btns" style="margin-top:20px"><button class="btn ghost" data-action="close-sheet">Cancel</button><button class="btn ' + (d.danger ? 'danger' : 'primary') + '" data-action="confirm-yes">' + esc(d.yes) + '</button></div>';
    }
    $('#sheet').innerHTML = h;
  }
  function confirmSheet(title, body, yes, fn, danger) { confirmFn = fn; openSheet('confirm', { title: title, body: body, yes: yes, danger: danger }); }

  /* ---------- actions ---------- */
  var actions = {
    'tab': function (el) { ui.tab = el.getAttribute('data-tab'); saveUi(); render(); window.scrollTo(0, 0); },
    'open-settings': function () { openSheet('settings'); },
    'close-sheet': function () { closeSheet(); pinFn = null; },
    'dismiss-install': function () { ui.installDismissed = true; saveUi(); render(); },
    'show-install': function () { ui.installDismissed = false; ui.tab = 'today'; saveUi(); closeSheet(); render(); window.scrollTo(0, 0); },
    'start': function () {
      var r = C.startTimer(state, 'screen', now());
      if (!r.ok) return toast(r.reason);
      state.day.alerted.screen = false; commit(); window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    'timer-pause': function () { C.pauseTimer(state, now()); commit(); },
    'timer-resume': function () { C.resumeTimer(state, now()); commit(); },
    'timer-end': function () {
      var r = C.endTimer(state, now());
      if (!r) return;
      if (r.kind === 'activity') commit(r.minutes ? '+' + r.minutes + ' XP! Ask Dad to approve it.' : 'Under 15 minutes, so no XP yet. Use Log time if you kept going.');
      else commit('Session saved: ' + C.fmtMin(r.minutes) + '.');
    },
    'alert-end': function () { $('#alert').classList.remove('on'); if (state.timer) actions['timer-end'](); },
    'alert-dismiss': function () { $('#alert').classList.remove('on'); },
    'free-day': function () {
      dadGate('Free Day?', 'Dad: approve a Free Day for today. All screen limits are lifted until midnight.', 'Approve Free Day', function () {
        state.day.freeDay = true; commit('Free Day approved. Have fun!');
      });
    },
    'end-free-day': function () {
      confirmSheet('End Free Day?', 'Normal screen limits return for the rest of today.', 'End it', function () { state.day.freeDay = false; commit(); });
    },
    'rollover': function () {
      var m = Math.floor(C.compute(state, now()).screen.remaining + 1e-6);
      confirmSheet('Roll over ' + m + ' min?', 'Your unused time moves to tomorrow (tomorrow only) and today\'s screen time ends. Minutes still waiting for approval don\'t roll over.', 'Roll over', function () {
        var r = C.rollOver(state, now());
        if (!r.ok) return toast(r.reason);
        commit(r.minutes + ' min banked for tomorrow.');
      });
    },
    'undo-rollover': function () { C.undoRollover(state); commit('Rollover undone.'); },
    'training-toggle': function () { C.setTraining(state, !state.day.training.done); commit(state.day.training.done ? 'Quest complete! Logged as physical exercise.' : ''); },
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
      var a = find(state.day.activities, el.getAttribute('data-id'));
      if (a) openSheet('activity', { id: a.id, mode: 'log', cat: a.cat, desc: a.desc, minutes: a.minutes });
    },
    'pick-cat': function (el) { draft.cat = el.getAttribute('data-cat'); renderSheet(); },
    'pick-ach': function (el) { draft.kind = el.getAttribute('data-kind'); renderSheet(); },
    'step': function (el) {
      var f = el.getAttribute('data-field'), dd = +el.getAttribute('data-d');
      if (f === 'minutes') draft.minutes = Math.min(480, Math.max(15, draft.minutes + dd * 15));
      else if (f === 'achMinutes') draft.minutes = Math.min(240, Math.max(15, draft.minutes + dd * 15));
      else if (f === 'weekendScreen') state.config.weekendScreenMinutes = Math.min(720, Math.max(0, state.config.weekendScreenMinutes + dd * 15));
      else if (f === 'trainingMinutes') { state.config.trainingMinutes = Math.min(180, Math.max(15, C.roundStep(state.config.trainingMinutes) + dd * 15)); syncTrainingEntry(); }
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
      C.addActivity(state, draft.cat, desc, draft.minutes, 'manual'); closeSheet(); commit('+' + draft.minutes + ' XP logged.');
    },
    'delete-activity': function () {
      var id = draft.id;
      confirmSheet('Delete this entry?', 'Totals will be recalculated.', 'Delete', function () {
        var a = find(state.day.activities, id);
        if (a && a.source === 'training') state.day.training.done = false;
        C.removeById(state.day.activities, id); commit('Entry deleted.');
      }, true);
    },
    'approve': function (el) {
      var a = find(state.day.activities, el.getAttribute('data-id')); if (!a) return;
      if (a.approved) { a.approved = false; return commit(); }
      dadGate('Approve entry?', (a.desc || C.catName(a.cat)) + ' · ' + a.minutes + ' min', 'Approve', function () { a.approved = true; commit('Approved.'); });
    },
    'approve-all': function () {
      dadGate('Approve all entries?', 'Dad: this approves today\'s logged activities so the bonus minutes can be used.', 'Approve all', function () {
        state.day.activities.forEach(function (a) { a.approved = true; }); commit('All entries approved.');
      });
    },
    'open-achievement': function () { openSheet('achievement', { kind: '', desc: '', minutes: 30 }); },
    'save-achievement': function () {
      if (!draft.kind) return toast('Choose what happened.');
      C.addAchievement(state, draft.kind, (draft.desc || '').trim(), draft.minutes); closeSheet();
      if (ui.tab !== 'log') { ui.tab = 'log'; saveUi(); }
      commit('Level-up added — Dad approves the bonus.');
    },
    'approve-ach': function (el) {
      var a = find(state.day.achievements, el.getAttribute('data-id')); if (!a) return;
      if (a.approved) { a.approved = false; return commit(); }
      dadGate('Approve level-up?', a.kind + (a.desc ? ' — ' + a.desc : '') + ' · +' + a.minutes + ' min', 'Approve', function () { a.approved = true; commit('Level up! +' + a.minutes + ' min.'); });
    },
    'del-ach': function (el) {
      var id = el.getAttribute('data-id');
      confirmSheet('Remove this level-up?', 'Its bonus minutes will be removed.', 'Remove', function () { C.removeById(state.day.achievements, id); commit(); }, true);
    },
    'open-session': function () { openSheet('session', { minutes: 15, note: '' }); },
    'edit-session': function (el) {
      var s = find(state.day.sessions, el.getAttribute('data-id'));
      if (s) openSheet('session', { id: s.id, minutes: Math.round(s.ms / C.MIN) });
    },
    'save-session': function () {
      var m = Math.round(+draft.minutes);
      if (!(m >= 0) || m > 900) return toast('Enter minutes between 0 and 900.');
      if (draft.id) { C.editSession(state, draft.id, m); closeSheet(); return commit('Session fixed.'); }
      if (!m) return toast('Enter at least 1 minute.');
      C.addSession(state, 'screen', m, (draft.note || '').trim()); closeSheet(); commit('Added ' + m + ' min.');
    },
    'delete-session': function () {
      var id = draft.id;
      confirmSheet('Delete this session?', 'Its minutes will be removed from today\'s totals.', 'Delete', function () { C.removeById(state.day.sessions, id); commit('Session deleted.'); }, true);
    },
    'open-exception': function () { openSheet('exception', { text: '', minutes: 0 }); },
    'save-exception': function () {
      var text = (draft.text || '').trim();
      if (!text) return toast('Describe what you agreed on.');
      var m = Math.max(0, Math.min(600, Math.round(+draft.minutes || 0)));
      var add = function () { state.day.exceptions.push({ id: C.uid(), text: text, minutes: m }); commit('Exception recorded for today.'); };
      closeSheet();
      if (m > 0) dadGate('Approve extra time?', text + ' · +' + m + ' min today', 'Approve', add); else add();
    },
    'del-exception': function (el) { C.removeById(state.day.exceptions, el.getAttribute('data-id')); commit(); },
    'toggle-ack': function () { state.day.ack = !state.day.ack; commit(); },
    'toggle-parent': function () {
      if (state.day.parentReviewed) { state.day.parentReviewed = false; return commit(); }
      dadGate('Parent review', 'Dad: mark today\'s log as reviewed together.', 'Reviewed', function () { state.day.parentReviewed = true; commit(); });
    },
    'copy-summary': function () { copyText(C.summaryText(state, now())); },
    'send-dad': sendToDad,
    'dad-copy': function () { copyText(C.summaryText(state, dad.at)); },
    'dad-close': function () { location.replace(location.pathname); },
    'check': function (el) {
      var id = el.getAttribute('data-id'); state.day.checklist[id] = !state.day.checklist[id]; commit();
      var c = C.compute(state, now());
      if (c.checklist.complete && c.schoolDay) toast('Preflight clear! Ready means ready.');
    },
    'agree': function (el) {
      var who = el.getAttribute('data-who'), k = who + 'At', name = who === 'cash' ? 'Cash' : 'Dad';
      if (state.agreement[k]) {
        confirmSheet('Withdraw ' + name + '\'s acknowledgment?', 'The agreement date and review date will be cleared.', 'Withdraw', function () { state.agreement[k] = null; commit(); }, true);
      } else {
        var sign = function () { state.agreement[k] = new Date().toISOString(); commit(C.reviewDate(state.agreement) ? 'Agreed. Review date set for two weeks from today.' : name + ' has agreed.'); };
        if (who === 'dad' && hasPin()) dadGate('Dad\'s agreement', 'Confirm with your PIN.', 'Agree', sign); else sign();
      }
    },
    'set-theme': function (el) { state.config.theme = el.getAttribute('data-theme'); applyTheme(); save(); renderSheet(); },
    'toggle-day': function (el) {
      var dd = +el.getAttribute('data-day'), list = state.config.trainingDays, i = list.indexOf(dd);
      if (i === -1) list.push(dd); else list.splice(i, 1);
      list.sort(); save(); renderSheet(); render();
    },
    'enable-notify': function () { Notification.requestPermission().then(function () { renderSheet(); }); },
    'unlock-settings': function () { dadGate('Plan settings', 'Enter the Dad PIN to change plan settings.', 'Unlock', function () { openSheet('settings'); }); },
    'set-pin': function () {
      if (hasPin()) dadGate('Change PIN', 'Enter the current PIN first.', 'Continue', function () { openSheet('setpin', {}); });
      else openSheet('setpin', {});
    },
    'remove-pin': function () {
      dadGate('Remove PIN?', 'Enter the current PIN to turn it off.', 'Remove PIN', function () { state.config.dadPinHash = ''; save(); openSheet('settings'); toast('Dad PIN removed.'); });
    },
    'save-pin': function () {
      var a = String(draft.p1 || ''), b = String(draft.p2 || '');
      if (!/^\d{4,8}$/.test(a)) return toast('Use 4 to 8 digits.');
      if (a !== b) return toast('PINs don\'t match.');
      state.config.dadPinHash = C.hashPin(a); dadUnlockedUntil = now() + 5 * C.MIN; save();
      openSheet('settings'); toast('Dad PIN saved.');
    },
    'pin-submit': function () {
      if (C.hashPin(String(draft.pin || '')) !== state.config.dadPinHash) {
        var i = $('#sheet input'); if (i) { i.value = ''; i.focus(); } draft.pin = '';
        return toast('Wrong PIN.');
      }
      dadUnlockedUntil = now() + 5 * C.MIN;
      var fn = pinFn; pinFn = null; closeSheet(); if (fn) fn();
    },
    'reset-day': function () {
      confirmSheet('Reset today?', 'Clears today\'s sessions, activities, level-ups, checklist, exceptions, any running timer and any time banked for tomorrow. Your agreement, settings and time rolled in from yesterday are kept. This can\'t be undone.', 'Reset Day', function () {
        var rolledIn = state.day.rolledIn;
        state.timer = null; state.bank = null; state.day = C.freshDay(C.dateKey(new Date())); state.day.rolledIn = rolledIn;
        commit('Today has been reset.');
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
    var done = function () { toast('Summary copied — paste it in a message.'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { if (fallbackCopy(text)) done(); else toast('Copy failed.'); });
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
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && sheet === 'pin' && e.target.matches('#sheet input')) { e.preventDefault(); actions['pin-submit'](); }
  });
  window.addEventListener('storage', function (e) { if (e.key === KEY && !dad) { load(); render(); } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(true); });
  window.addEventListener('pageshow', function () { tick(true); });

  /* ---------- clock ---------- */
  var lastFull = 0;
  function tick(force) {
    if (dad) return;
    ensureDay();
    var n = now(), t = state.timer;
    if (t && t.kind === 'screen' && !t.paused) {
      var c = C.compute(state, n), out = !c.freeDay && c.screen.remaining <= 0;
      if (out && !state.day.alerted.screen) {
        state.day.alerted.screen = true; save();
        showAlert('GAME OVER', 'Your screen time for today is used up. Please end the session.');
      } else if (!out && state.day.alerted.screen) { state.day.alerted.screen = false; save(); }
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
  paintIcons();
  boot();
  window.addEventListener('hashchange', boot);
  setInterval(function () { tick(false); }, 1000);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
  window.__balance = { get state() { return state; }, render: render };
})();
