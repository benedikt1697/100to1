/* Логика игры: чистые функции без DOM — используются страницами и node-тестом */
(function (root) {
  'use strict';

  var TYPES = ['choice', 'free'];

  function initialState() {
    return {
      phase: 'lobby',   // lobby | answering | results | final
      round: -1,        // индекс текущего вопроса
      deadline: 0,      // epoch-ms окончания обсуждения
      answers: [],      // ответ каждой команды: choice — индекс варианта, free — текст, null — нет ответа
      credits: [],      // зачтённая строка: индекс, -1 (мимо) или null (ещё не судилась)
      revealed: [],     // индексы открытых строк с ответами
      history: [],      // завершённые раунды {round, answers, credits, revealed}
      skipped: [],      // индексы вопросов, которые ведущий пропустил
      music: true       // общий выключатель музыки (панель ведущего)
    };
  }

  function normalize(s) { return Object.assign(initialState(), s || {}); }

  function validateQuestions(list) {
    if (!Array.isArray(list) || !list.length) return 'questions.json: нужен массив хотя бы из одного вопроса';
    for (var i = 0; i < list.length; i++) {
      var q = list[i], n = 'Вопрос ' + (i + 1) + ': ';
      if (!q || TYPES.indexOf(q.type) < 0) return n + 'поле "type" должно быть "choice" или "free"';
      if (typeof q.question !== 'string' || !q.question.trim()) return n + 'не заполнен текст "question"';
      var a = q.answers;
      if (!Array.isArray(a) || a.length < 2 || a.length > 7) return n + 'поле "answers" должно содержать от 2 до 7 вариантов';
      for (var j = 0; j < a.length; j++) {
        if (!a[j] || typeof a[j].text !== 'string' || !a[j].text.trim()) return n + 'у варианта ' + (j + 1) + ' нет текста';
        if (typeof a[j].pct !== 'number' || a[j].pct < 0 || a[j].pct > 100) return n + 'у варианта "' + a[j].text + '" процент должен быть числом от 0 до 100';
      }
    }
    return null;
  }

  function secondsFor(q, cfg) { return Math.max(5, Math.round(+q.seconds) || Math.round(+cfg.defaultSeconds) || 30); }

  function timeLeftMs(state, nowMs) { return state.phase === 'answering' ? Math.max(0, state.deadline - nowMs) : 0; }
  function isTimeUp(state, nowMs) { return state.phase === 'answering' && nowMs >= state.deadline; }

  function startRound(state, idx, nowMs, seconds) {
    state.phase = 'answering';
    state.round = idx;
    state.deadline = nowMs + seconds * 1000;
    state.answers = []; state.credits = []; state.revealed = [];
    return state;
  }

  /* Ведущий закрыл обсуждение: ответы команд фиксируются, choice зачитывается автоматически */
  function closeRound(state, teamAnswers, question) {
    state.phase = 'results';
    state.deadline = 0;
    state.answers = teamAnswers.map(function (a) {
      return question.type === 'free' ? (typeof a === 'string' && a.trim() ? a.trim() : null) : a;
    });
    state.credits = state.answers.map(function (a) {
      if (a == null) return -1;   // без ответа судить нечего
      return question.type === 'free' ? null : (Number.isInteger(a) && question.answers[a] ? a : -1);
    });
    state.revealed = [];
    return state;
  }

  function judge(state, team, k) { if (state.phase === 'results') state.credits[team] = k; return state; }
  function reveal(state, k) { if (state.phase === 'results' && state.revealed.indexOf(k) < 0) state.revealed.push(k); return state; }

  /* Текущий раунд уходит в историю; вызывается при переходе к следующему вопросу или к итогам */
  function finishRound(state) {
    if (state.phase === 'results' && !state.history.some(function (r) { return r.round === state.round; })) {
      state.history.push({ round: state.round, answers: state.answers.slice(), credits: state.credits.slice(), revealed: state.revealed.slice() });
    }
    state.answers = []; state.credits = []; state.revealed = [];
    return state;
  }

  /* Вопрос после текущего, который ещё не сыгран и не пропущен; -1 — вопросы кончились */
  function nextIndex(state, count) {
    for (var i = state.round + 1; i < count; i++) if (state.skipped.indexOf(i) < 0) return i;
    return -1;
  }
  function upcoming(state, count) {
    var out = [];
    for (var i = state.round + 1; i < count; i++) if (state.skipped.indexOf(i) < 0) out.push(i);
    return out;
  }

  /* Очки раунда: процент зачтённой строки, но только если эта строка уже открыта */
  function roundScores(round, question) {
    var out = new Array(round.answers.length).fill(0);
    for (var i = 0; i < round.answers.length; i++) {
      var k = round.credits[i];
      if (Number.isInteger(k) && round.revealed.indexOf(k) >= 0) out[i] = question.answers[k].pct;
    }
    return out;
  }

  function totals(state, questions, teamCount) {
    var out = new Array(teamCount).fill(0);
    var add = function (round) {
      var sc = roundScores(round, questions[round.round]);
      for (var i = 0; i < sc.length; i++) out[i] += sc[i];
    };
    state.history.forEach(add);
    if (state.phase === 'results') add(state);
    return out;
  }

  function answerText(answer, question) {
    if (answer == null || answer === '') return 'Нет ответа';
    return question.type === 'free' ? String(answer) : (question.answers[answer] ? question.answers[answer].text : 'Нет ответа');
  }

  var api = {
    initialState: initialState, normalize: normalize, validateQuestions: validateQuestions, secondsFor: secondsFor,
    timeLeftMs: timeLeftMs, isTimeUp: isTimeUp,
    startRound: startRound, closeRound: closeRound, judge: judge, reveal: reveal, finishRound: finishRound,
    nextIndex: nextIndex, upcoming: upcoming,
    roundScores: roundScores, totals: totals, answerText: answerText
  };
  root.L100Logic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
