/* Balance — core logic (no DOM). Shared by the app and the test suite. */
(function (root) {
  'use strict';

  var MIN = 60000;
  var STEP = 15; // qualifying activity credit increment, minutes

  var RULES = {
    screenWeekday: 120,               // 60 gaming + 60 other, now one shared allowance
    earnedCap: { weekday: 120, weekend: 180 },
    sleepMinimum: 480
  };

  var CATEGORIES = [
    { id: 'physical', name: 'Physical exercise', short: 'Physical',
      examples: 'Weightlifting, walking, running, biking, organized sports, practices and competitions.' },
    { id: 'creative', name: 'Creative development', short: 'Creative',
      examples: 'Instrument practice, drawing, painting, making music and creative projects.' },
    { id: 'skill', name: 'Skill development', short: 'Skill',
      examples: 'Learning a skill, practicing a craft, building something or challenging yourself.' },
    { id: 'social', name: 'Social engagement', short: 'Social',
      examples: 'Meaningful activities with friends and family, board games and shared projects.' },
    { id: 'household', name: 'Household contributions', short: 'Household',
      examples: 'Chores, cleaning, yard work, cooking, organizing and home improvement.' }
  ];

  var ACHIEVEMENT_KINDS = ['Raised a grade', 'Teacher recognition', 'Award or accolade', 'Personal best', 'Other'];

  var CHECKLIST = [
    { id: 'sleep', label: 'Get at least eight hours of sleep.' },
    { id: 'hygiene', label: 'Complete all personal hygiene.' },
    { id: 'teeth', label: 'Brush teeth.' },
    { id: 'dressed', label: 'Get fully dressed for school.' },
    { id: 'jacket', label: 'Have a jacket and weather-appropriate clothing ready.' },
    { id: 'breakfast', label: 'Eat a balanced breakfast.' },
    { id: 'dogs', label: 'Take the dogs outside.' },
    { id: 'pack', label: 'Pack schoolbooks, computer and necessary supplies.' },
    { id: 'door', label: 'Have backpack and belongings together and ready by the door.' }
  ];

  var DEFAULT_CONFIG = {
    weekendScreenMinutes: 180,       // 120 gaming + 60 other; configurable
    trainingEnabled: true,
    trainingDays: [2, 4],            // Tuesday, Thursday
    trainingMinutes: 60,
    trainingLabel: 'Football morning weightlifting',
    schoolMorningEnds: '12:00',      // before this time on school days, the Preflight gate applies
    theme: 'system',
    dadPinHash: ''                   // optional; when set, Dad approvals need the PIN
  };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function parseKey(k) { var p = k.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function startOfDay(ts) { var d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function weekdayOf(k) { return parseKey(k).getDay(); }
  function isWeekendKey(k) { var w = weekdayOf(k); return w === 0 || w === 6; }
  function hm(str) { if (!str) return null; var p = str.split(':').map(Number); return p[0] * 60 + p[1]; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function addDaysKey(iso, days) { var d = new Date(iso); d.setDate(d.getDate() + days); return dateKey(d); }

  function freshDay(key) {
    return {
      date: key,
      sessions: [],      // {id, type:'screen', ms, startedAt, endedAt, manual, note}
      activities: [],    // {id, cat, desc, minutes, approved, source:'timer'|'manual'|'training'}
      checklist: {},
      bedtime: '', wake: '',
      training: { done: false, exception: '' },
      exceptions: [],    // {id, text, minutes}
      achievements: [],  // {id, kind, desc, minutes, approved}  — level-up bonus, not capped
      rolledIn: 0,       // minutes banked yesterday for today
      rolledOut: 0,      // minutes banked today for tomorrow
      freeDay: false,    // Dad-approved: no screen restrictions today
      noSchool: false,
      ack: false, parentReviewed: false,
      alerted: {}
    };
  }

  function defaultState(now) {
    return {
      version: 1,
      config: Object.assign({}, DEFAULT_CONFIG),
      agreement: { cashAt: null, dadAt: null },
      day: freshDay(dateKey(new Date(now))),
      timer: null,
      bank: null,        // {forDate, minutes} rolled-over time waiting for the next day
      notice: ''
    };
  }

  function normalize(s, now) {
    var d = defaultState(now);
    if (!s || typeof s !== 'object') return d;
    var oldCfg = s.config || {};
    s.config = Object.assign({}, DEFAULT_CONFIG, oldCfg);
    if (oldCfg.weekendScreenMinutes === undefined && oldCfg.weekendOtherMinutes !== undefined) s.config.weekendScreenMinutes = 120 + (+oldCfg.weekendOtherMinutes || 0);
    delete s.config.weekendOtherMinutes; delete s.config.weekendEarnedGamingOnly;
    s.agreement = Object.assign({ cashAt: null, dadAt: null }, s.agreement || {});
    s.day = s.day && s.day.date ? Object.assign(freshDay(s.day.date), s.day) : d.day;
    if (s.timer === undefined) s.timer = null;
    if (s.bank === undefined) s.bank = null;
    // one shared screen-time model: fold any older gaming/other records into "screen"
    s.day.sessions.forEach(function (x) { x.type = 'screen'; });
    s.day.exceptions.forEach(function (e) {
      if (e.minutes === undefined) e.minutes = (+e.gaming || 0) + (+e.other || 0);
      delete e.gaming; delete e.other;
    });
    if (s.timer && s.timer.kind !== 'activity') s.timer.kind = 'screen';
    var al = s.day.alerted || {}; s.day.alerted = { screen: !!(al.screen || al.gaming || al.other) };
    return s;
  }

  function timerElapsed(t, now) {
    if (!t) return 0;
    return t.accumulated + (t.paused ? 0 : Math.max(0, now - t.startedAt));
  }

  /* Start a fresh day when the local date changes. A running timer that crosses midnight is split:
     time before midnight belonged to the previous day (which is not archived), time after midnight
     counts toward the new day. A paused timer is closed at rollover. Returns true if a rollover happened. */
  function rollover(state, now) {
    var key = dateKey(new Date(now));
    if (state.day && state.day.date === key) return false;
    var midnight = startOfDay(now);
    var t = state.timer;
    state.notice = '';
    if (t) {
      if (t.paused) {
        state.timer = null;
        state.notice = 'A paused timer from yesterday was closed when the new day started.';
      } else {
        t.accumulated = 0;
        if (t.startedAt < midnight) t.startedAt = midnight;
        t.firstStartedAt = t.startedAt;
        state.notice = 'Your timer ran past midnight. Time after midnight counts toward today.';
      }
    }
    state.day = freshDay(key);
    if (state.bank && state.bank.forDate === key) state.day.rolledIn = +state.bank.minutes || 0;
    state.bank = null; // banked time is for the following day only
    return true;
  }

  function sleepMinutes(bed, wake) {
    var b = hm(bed), w = hm(wake);
    if (b === null || w === null) return null;
    var diff = w - b;
    if (diff <= 0) diff += 1440;
    return diff;
  }

  function checklistStatus(day) {
    var sm = sleepMinutes(day.bedtime, day.wake);
    var items = CHECKLIST.map(function (it) {
      var done = !!day.checklist[it.id];
      var locked = false;
      if (it.id === 'sleep' && sm !== null) { done = sm >= RULES.sleepMinimum; locked = true; }
      return { id: it.id, label: it.label, done: done, locked: locked };
    });
    var count = items.filter(function (i) { return i.done; }).length;
    return {
      items: items, count: count, total: items.length, complete: count === items.length,
      sleepMins: sm, sleepOk: items[0].done, sleepShort: sm !== null && sm < RULES.sleepMinimum
    };
  }

  function isSchoolDay(state) { return !isWeekendKey(state.day.date) && !state.day.noSchool; }

  function isSchoolMorning(state, now) {
    if (!isSchoolDay(state)) return false;
    var d = new Date(now);
    var cutoff = hm(state.config.schoolMorningEnds) || 720;
    return d.getHours() * 60 + d.getMinutes() < cutoff;
  }

  function trainingToday(state) {
    var c = state.config;
    return !!c.trainingEnabled && c.trainingDays.indexOf(weekdayOf(state.day.date)) !== -1;
  }

  function nextKey(k) { var d = parseKey(k); d.setDate(d.getDate() + 1); return dateKey(d); }

  function earnedValues(activities, cap) {
    // Earned value of each entry in list order, honoring the daily cap.
    var used = 0;
    return activities.map(function (a) {
      var v = Math.max(0, Math.min(a.minutes, cap - used));
      used += v;
      return v;
    });
  }

  function compute(state, now) {
    var day = state.day, cfg = state.config, t = state.timer;
    var weekend = isWeekendKey(day.date);
    var extra = 0;
    day.exceptions.forEach(function (e) { extra += +e.minutes || 0; });
    var guaranteed = (weekend ? (+cfg.weekendScreenMinutes || 0) : RULES.screenWeekday) + extra;

    var usedMs = 0;
    day.sessions.forEach(function (s) { usedMs += s.ms; });
    if (t && t.kind === 'screen') usedMs += timerElapsed(t, now);
    var used = usedMs / MIN;

    var actTotal = 0, approvedTotal = 0, cats = {};
    day.activities.forEach(function (a) {
      actTotal += a.minutes;
      if (a.approved) approvedTotal += a.minutes;
      cats[a.cat] = (cats[a.cat] || 0) + a.minutes;
    });
    var cap = weekend ? RULES.earnedCap.weekend : RULES.earnedCap.weekday;
    var earnedApproved = Math.min(cap, approvedTotal);
    var earnedPotential = Math.min(cap, actTotal);
    var achApproved = 0, achPending = 0;
    (day.achievements || []).forEach(function (a) { if (a.approved) achApproved += a.minutes; else achPending += a.minutes; });
    var rolledIn = +day.rolledIn || 0, rolledOut = +day.rolledOut || 0;
    var bonus = earnedApproved + achApproved;

    // Order of use: guaranteed, then rolled-over, then bonus (activity + level-ups). Rolling time out spends it today.
    var total = guaranteed + rolledIn + bonus;
    var spent = used + rolledOut;
    var bonusUsed = Math.min(bonus, Math.max(0, spent - guaranteed - rolledIn));
    var remaining = Math.max(0, total - spent);
    var overLimit = day.freeDay ? 0 : Math.max(0, spent - total);

    var cl = checklistStatus(day);
    var morning = isSchoolMorning(state, now);

    return {
      weekend: weekend,
      screen: { guaranteed: guaranteed, used: used, remaining: remaining, earnedUsed: bonusUsed, extra: extra,
        total: total, rolledIn: rolledIn, rolledOut: rolledOut },
      freeDay: !!day.freeDay,
      achievements: { approved: achApproved, pending: achPending },
      bonus: { total: bonus, used: bonusUsed, left: Math.max(0, bonus - bonusUsed) },
      earned: { cap: cap, approved: earnedApproved, potential: earnedPotential, pending: Math.max(0, earnedPotential - earnedApproved) },
      overLimit: overLimit,
      activityMinutes: actTotal,
      categoryMinutes: cats,
      categoryCount: Object.keys(cats).length,
      entryEarned: earnedValues(day.activities, cap),
      checklist: cl,
      schoolDay: isSchoolDay(state),
      schoolMorning: morning,
      morningLocked: morning && !cl.complete && !day.freeDay,
      training: trainingToday(state)
    };
  }

  function canStart(state, kind, now) {
    if (state.timer) {
      var names = { screen: 'screen time', activity: 'activity' };
      return { ok: false, reason: 'End your ' + names[state.timer.kind] + ' timer first. Only one timer can run at a time.' };
    }
    if (kind === 'activity') return { ok: true };
    var c = compute(state, now);
    if (c.morningLocked) {
      return { ok: false, reason: c.checklist.sleepShort
        ? 'Less than eight hours of sleep — skip morning screens today. Screens open again after ' + fmtClock(state.config.schoolMorningEnds) + '.'
        : 'Finish the Morning Preflight Checklist first.' };
    }
    if (c.freeDay) return { ok: true };
    if (c.screen.remaining < 1 / 60) return { ok: false, reason: 'No screen time remaining today.' };
    return { ok: true };
  }

  function startTimer(state, kind, now, meta) {
    var check = canStart(state, kind, now);
    if (!check.ok) return check;
    state.timer = { kind: kind, startedAt: now, firstStartedAt: now, accumulated: 0, paused: false,
      cat: meta && meta.cat, desc: meta && meta.desc };
    return { ok: true };
  }

  function pauseTimer(state, now) {
    var t = state.timer; if (!t || t.paused) return;
    t.accumulated += Math.max(0, now - t.startedAt); t.paused = true; t.pausedAt = now;
  }

  function resumeTimer(state, now) {
    var t = state.timer; if (!t || !t.paused) return;
    t.paused = false; t.startedAt = now;
  }

  function endTimer(state, now) {
    var t = state.timer; if (!t) return null;
    var ms = timerElapsed(t, now);
    state.timer = null;
    if (t.kind === 'activity') {
      var minutes = Math.floor(ms / MIN / STEP) * STEP;
      if (minutes > 0) {
        state.day.activities.push({ id: uid(), cat: t.cat, desc: t.desc || '', minutes: minutes, approved: false, source: 'timer' });
      }
      return { kind: 'activity', minutes: minutes, rawMinutes: ms / MIN };
    }
    if (ms >= 1000) {
      state.day.sessions.push({ id: uid(), type: t.kind, ms: ms, startedAt: t.firstStartedAt || t.startedAt, endedAt: now, manual: false, note: '' });
    }
    return { kind: t.kind, minutes: ms / MIN };
  }

  function addSession(state, type, minutes, note) {
    var m = Math.max(0, Math.round(+minutes || 0));
    if (!m) return false;
    state.day.sessions.push({ id: uid(), type: type, ms: m * MIN, startedAt: null, endedAt: Date.now(), manual: true, note: note || '' });
    return true;
  }

  function editSession(state, id, minutes) {
    var s = state.day.sessions.filter(function (x) { return x.id === id; })[0];
    if (!s) return false;
    s.ms = Math.max(0, Math.round(+minutes || 0)) * MIN;
    s.edited = true;
    return true;
  }

  function roundStep(m) { return Math.max(STEP, Math.round((+m || 0) / STEP) * STEP); }

  function addActivity(state, cat, desc, minutes, source) {
    var a = { id: uid(), cat: cat, desc: desc || '', minutes: roundStep(minutes), approved: false, source: source || 'manual' };
    state.day.activities.push(a);
    return a;
  }

  function editActivity(state, id, fields) {
    var a = state.day.activities.filter(function (x) { return x.id === id; })[0];
    if (!a) return false;
    if (fields.cat) a.cat = fields.cat;
    if (fields.desc !== undefined) a.desc = fields.desc;
    if (fields.minutes !== undefined) a.minutes = roundStep(fields.minutes);
    a.approved = false; // edited entries need a fresh acknowledgment
    return true;
  }

  function removeById(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { list.splice(i, 1); return true; }
    return false;
  }

  function setTraining(state, done) {
    var d = state.day;
    d.training.done = !!done;
    d.activities = d.activities.filter(function (a) { return a.source !== 'training'; });
    if (done) {
      d.training.exception = '';
      d.activities.unshift({ id: uid(), cat: 'physical', desc: state.config.trainingLabel,
        minutes: roundStep(state.config.trainingMinutes), approved: false, source: 'training' });
    }
  }

  function setTrainingException(state, reason) {
    if (reason) setTraining(state, false);
    state.day.training.exception = reason || '';
  }

  function rollOver(state, now) {
    if (state.timer && state.timer.kind === 'screen') return { ok: false, reason: 'End your screen time session first.' };
    var c = compute(state, now);
    if (c.freeDay) return { ok: false, reason: 'Nothing to roll over on a Free Day.' };
    var m = Math.floor(c.screen.remaining + 1e-6);
    if (m < 1) return { ok: false, reason: 'No unused time to roll over.' };
    var tomorrow = nextKey(state.day.date);
    state.day.rolledOut = (+state.day.rolledOut || 0) + m;
    state.bank = { forDate: tomorrow, minutes: (state.bank && state.bank.forDate === tomorrow ? +state.bank.minutes : 0) + m };
    return { ok: true, minutes: m };
  }

  function undoRollover(state) {
    state.day.rolledOut = 0;
    state.bank = null;
  }

  function addAchievement(state, kind, desc, minutes) {
    var a = { id: uid(), kind: kind, desc: desc || '', minutes: roundStep(minutes), approved: false };
    state.day.achievements.push(a);
    return a;
  }

  function hashPin(pin) {
    // small, dependency-free hash (FNV-1a, salted) — keeps the PIN from sitting in storage as plain text
    var str = 'balance:' + pin, h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16);
  }

  function reviewDate(agreement) {
    if (!agreement.cashAt || !agreement.dadAt) return null;
    var later = agreement.cashAt > agreement.dadAt ? agreement.cashAt : agreement.dadAt;
    return addDaysKey(later, 14);
  }

  function fmtClock(str) {
    var m = hm(str); if (m === null) return '';
    var h = Math.floor(m / 60), mm = m % 60, ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return h + ':' + pad(mm) + ' ' + ap;
  }

  function fmtMin(m) {
    m = Math.max(0, Math.round(m));
    if (m < 60) return m + ' min';
    var h = Math.floor(m / 60), r = m % 60;
    return h + ' hr' + (r ? ' ' + r + ' min' : '');
  }

  function fmtSleep(m) { if (m === null) return ''; return Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm'; }

  function fmtClockMs(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
    return (h ? h + ':' + pad(mm) : mm) + ':' + pad(ss);
  }

  function catName(id, short) {
    var c = CATEGORIES.filter(function (x) { return x.id === id; })[0];
    return c ? (short ? c.short : c.name) : id;
  }

  function summaryText(state, now) {
    var c = compute(state, now), d = state.day;
    var date = parseKey(d.date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    var lines = ['Balance — ' + date + ' (' + (c.weekend ? 'weekend' : 'weekday') + ')', ''];
    if (c.freeDay) lines.push('FREE DAY (approved by Dad) — no screen limits');
    lines.push('Screen time used: ' + fmtMin(c.screen.used) + ' (' + c.screen.guaranteed + ' guaranteed)');
    if (c.screen.rolledIn) lines.push('Rolled over from yesterday: ' + fmtMin(c.screen.rolledIn));
    var catParts = Object.keys(c.categoryMinutes).map(function (k) { return catName(k, true) + ' ' + c.categoryMinutes[k]; });
    lines.push('Qualifying activity: ' + fmtMin(c.activityMinutes) + (catParts.length ? ' (' + catParts.join(', ') + ')' : ''));
    lines.push('Earned minutes: ' + Math.round(c.earned.approved) + ' approved' + (c.earned.pending ? ', ' + Math.round(c.earned.pending) + ' awaiting approval' : '') + '; bonus used ' + Math.round(c.bonus.used));
    d.achievements.forEach(function (a) { lines.push('Level up: ' + a.kind + (a.desc ? ' — ' + a.desc : '') + ' (+' + a.minutes + ' min, ' + (a.approved ? 'approved' : 'pending') + ')'); });
    if (!c.freeDay) lines.push('Screen time remaining: ' + fmtMin(c.screen.remaining));
    if (c.screen.rolledOut) lines.push('Rolled over to tomorrow: ' + fmtMin(c.screen.rolledOut));
    if (c.overLimit >= 1) lines.push('Over limit by: ' + fmtMin(c.overLimit));
    lines.push('Morning checklist: ' + (c.schoolDay ? c.checklist.count + '/' + c.checklist.total + (c.checklist.complete ? ' complete' : '') : 'not a school day'));
    if (c.checklist.sleepMins !== null) lines.push('Sleep reported: ' + fmtSleep(c.checklist.sleepMins));
    if (c.training) lines.push('Morning training: ' + (d.training.done ? 'completed' : d.training.exception ? 'excused (' + d.training.exception + ')' : 'not completed'));
    d.exceptions.forEach(function (e) {
      lines.push('Agreed exception: ' + e.text + (+e.minutes ? ' (+' + e.minutes + ' min)' : ''));
    });
    lines.push('');
    lines.push((d.ack ? '✓ ' : '☐ ') + 'I confirm that my log is accurate and reflects genuine effort.');
    lines.push('Parent review: ' + (d.parentReviewed ? 'done' : 'not yet'));
    return lines.join('\n');
  }

  var api = {
    MIN: MIN, STEP: STEP, ACHIEVEMENT_KINDS: ACHIEVEMENT_KINDS, nextKey: nextKey, rollOver: rollOver, undoRollover: undoRollover,
    addAchievement: addAchievement, hashPin: hashPin, RULES: RULES, CATEGORIES: CATEGORIES, CHECKLIST: CHECKLIST, DEFAULT_CONFIG: DEFAULT_CONFIG,
    dateKey: dateKey, parseKey: parseKey, isWeekendKey: isWeekendKey, weekdayOf: weekdayOf, startOfDay: startOfDay,
    freshDay: freshDay, defaultState: defaultState, normalize: normalize, rollover: rollover,
    timerElapsed: timerElapsed, sleepMinutes: sleepMinutes, checklistStatus: checklistStatus,
    compute: compute, canStart: canStart, startTimer: startTimer, pauseTimer: pauseTimer,
    resumeTimer: resumeTimer, endTimer: endTimer, addSession: addSession, editSession: editSession,
    addActivity: addActivity, editActivity: editActivity, removeById: removeById, roundStep: roundStep,
    setTraining: setTraining, setTrainingException: setTrainingException, reviewDate: reviewDate,
    fmtMin: fmtMin, fmtClock: fmtClock, fmtSleep: fmtSleep, fmtClockMs: fmtClockMs, catName: catName,
    summaryText: summaryText, uid: uid, hm: hm
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BalanceCore = api;
})(this);
