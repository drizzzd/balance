/* Balance — core logic (no DOM). Shared by the app and the test suite. */
(function (root) {
  'use strict';

  var MIN = 60000;
  var STEP = 15; // qualifying activity credit increment, minutes

  var RULES = {
    gaming: { weekday: 60, weekend: 120 },
    otherWeekday: 60,
    earnedCap: { weekday: 60, weekend: 180 },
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
    weekendOtherMinutes: 60,         // "to be agreed" — configurable
    weekendEarnedGamingOnly: false,  // the PDF lists weekend earned time under gaming; the brief allows either
    trainingEnabled: true,
    trainingDays: [2, 4],            // Tuesday, Thursday
    trainingMinutes: 60,
    trainingLabel: 'Football morning weightlifting',
    schoolMorningEnds: '12:00',      // before this time on school days, the Preflight gate applies
    theme: 'system'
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
      sessions: [],      // {id, type:'gaming'|'other', ms, startedAt, endedAt, manual, note}
      activities: [],    // {id, cat, desc, minutes, approved, source:'timer'|'manual'|'training'}
      checklist: {},
      bedtime: '', wake: '',
      training: { done: false, exception: '' },
      exceptions: [],    // {id, text, gaming, other}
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
      notice: ''
    };
  }

  function normalize(s, now) {
    var d = defaultState(now);
    if (!s || typeof s !== 'object') return d;
    s.config = Object.assign({}, DEFAULT_CONFIG, s.config || {});
    s.agreement = Object.assign({ cashAt: null, dadAt: null }, s.agreement || {});
    s.day = s.day && s.day.date ? Object.assign(freshDay(s.day.date), s.day) : d.day;
    if (s.timer === undefined) s.timer = null;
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
    var extraG = 0, extraO = 0;
    day.exceptions.forEach(function (e) { extraG += +e.gaming || 0; extraO += +e.other || 0; });
    var gG = (weekend ? RULES.gaming.weekend : RULES.gaming.weekday) + extraG;
    var oG = (weekend ? (+cfg.weekendOtherMinutes || 0) : RULES.otherWeekday) + extraO;

    var usedMs = { gaming: 0, other: 0 };
    day.sessions.forEach(function (s) { usedMs[s.type] += s.ms; });
    if (t && (t.kind === 'gaming' || t.kind === 'other')) usedMs[t.kind] += timerElapsed(t, now);
    var gU = usedMs.gaming / MIN, oU = usedMs.other / MIN;

    var actTotal = 0, approvedTotal = 0, cats = {};
    day.activities.forEach(function (a) {
      actTotal += a.minutes;
      if (a.approved) approvedTotal += a.minutes;
      cats[a.cat] = (cats[a.cat] || 0) + a.minutes;
    });
    var cap = weekend ? RULES.earnedCap.weekend : RULES.earnedCap.weekday;
    var earnedApproved = Math.min(cap, approvedTotal);
    var earnedPotential = Math.min(cap, actTotal);
    var otherEarnable = !(weekend && cfg.weekendEarnedGamingOnly);

    // Guaranteed minutes are used first; anything beyond draws on the shared, approved earned pool.
    var gOver = Math.max(0, gU - gG), oOver = Math.max(0, oU - oG);
    var earnedDemand = gOver + (otherEarnable ? oOver : 0);
    var earnedUsedGaming = Math.min(gOver, earnedApproved);
    var earnedUsedOther = otherEarnable ? Math.min(oOver, earnedApproved - earnedUsedGaming) : 0;
    var earnedUsed = earnedUsedGaming + earnedUsedOther;
    var earnedLeft = Math.max(0, earnedApproved - earnedDemand);
    var overLimit = Math.max(0, earnedDemand - earnedApproved) + (otherEarnable ? 0 : oOver);

    var gRem = Math.max(0, gG - gU) + earnedLeft;
    var oRem = Math.max(0, oG - oU) + (otherEarnable ? earnedLeft : 0);

    var cl = checklistStatus(day);
    var morning = isSchoolMorning(state, now);

    return {
      weekend: weekend,
      gaming: { guaranteed: gG, used: gU, remaining: gRem, earnedUsed: earnedUsedGaming, extra: extraG },
      other: { guaranteed: oG, used: oU, remaining: oRem, earnedUsed: earnedUsedOther, extra: extraO, earnable: otherEarnable },
      earned: { cap: cap, approved: earnedApproved, potential: earnedPotential, pending: Math.max(0, earnedPotential - earnedApproved),
        used: earnedUsed, left: earnedLeft },
      overLimit: overLimit,
      activityMinutes: actTotal,
      categoryMinutes: cats,
      categoryCount: Object.keys(cats).length,
      entryEarned: earnedValues(day.activities, cap),
      checklist: cl,
      schoolDay: isSchoolDay(state),
      schoolMorning: morning,
      morningLocked: morning && !cl.complete,
      training: trainingToday(state)
    };
  }

  function canStart(state, kind, now) {
    if (state.timer) {
      var names = { gaming: 'gaming', other: 'other screens', activity: 'activity' };
      return { ok: false, reason: 'End your ' + names[state.timer.kind] + ' timer first. Only one timer can run at a time.' };
    }
    if (kind === 'activity') return { ok: true };
    var c = compute(state, now);
    if (c.morningLocked) {
      return { ok: false, reason: c.checklist.sleepShort
        ? 'Less than eight hours of sleep — skip morning screens today. Screens open again after ' + fmtClock(state.config.schoolMorningEnds) + '.'
        : 'Finish the Morning Preflight Checklist first.' };
    }
    if (c[kind].remaining < 1 / 60) return { ok: false, reason: 'No ' + (kind === 'gaming' ? 'gaming' : 'other screen') + ' time remaining today.' };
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

  function editSession(state, id, minutes, type) {
    var s = state.day.sessions.filter(function (x) { return x.id === id; })[0];
    if (!s) return false;
    s.ms = Math.max(0, Math.round(+minutes || 0)) * MIN;
    if (type) s.type = type;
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
    lines.push('Gaming used: ' + fmtMin(c.gaming.used) + ' of ' + c.gaming.guaranteed + ' guaranteed');
    lines.push('Other screens used: ' + fmtMin(c.other.used) + ' of ' + c.other.guaranteed + ' guaranteed');
    var catParts = Object.keys(c.categoryMinutes).map(function (k) { return catName(k, true) + ' ' + c.categoryMinutes[k]; });
    lines.push('Qualifying activity: ' + fmtMin(c.activityMinutes) + (catParts.length ? ' (' + catParts.join(', ') + ')' : ''));
    lines.push('Earned minutes: ' + Math.round(c.earned.approved) + ' approved' + (c.earned.pending ? ', ' + Math.round(c.earned.pending) + ' awaiting approval' : '') + ', ' + Math.round(c.earned.used) + ' used');
    lines.push('Remaining: gaming ' + fmtMin(c.gaming.remaining) + ', other screens ' + fmtMin(c.other.remaining));
    if (c.overLimit >= 1) lines.push('Over limit by: ' + fmtMin(c.overLimit));
    lines.push('Morning checklist: ' + (c.schoolDay ? c.checklist.count + '/' + c.checklist.total + (c.checklist.complete ? ' complete' : '') : 'not a school day'));
    if (c.checklist.sleepMins !== null) lines.push('Sleep reported: ' + fmtSleep(c.checklist.sleepMins));
    if (c.training) lines.push('Morning training: ' + (d.training.done ? 'completed' : d.training.exception ? 'excused (' + d.training.exception + ')' : 'not completed'));
    d.exceptions.forEach(function (e) {
      var bits = [];
      if (+e.gaming) bits.push('+' + e.gaming + ' gaming');
      if (+e.other) bits.push('+' + e.other + ' other');
      lines.push('Agreed exception: ' + e.text + (bits.length ? ' (' + bits.join(', ') + ')' : ''));
    });
    lines.push('');
    lines.push((d.ack ? '✓ ' : '☐ ') + 'I confirm that my log is accurate and reflects genuine effort.');
    lines.push('Parent review: ' + (d.parentReviewed ? 'done' : 'not yet'));
    return lines.join('\n');
  }

  var api = {
    MIN: MIN, STEP: STEP, RULES: RULES, CATEGORIES: CATEGORIES, CHECKLIST: CHECKLIST, DEFAULT_CONFIG: DEFAULT_CONFIG,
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
