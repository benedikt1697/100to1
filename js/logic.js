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

  var IMAGE_NAME = /^[A-Za-z0-9_-]{1,40}\.(png|jpg|jpeg|gif|webp)$/i;
  var IMAGE_HINT = 'имя файла картинки (png, jpg, gif, webp): латиница, цифры, дефис, подчёркивание';

  /* Файл вопросов: массив — только вопросы; объект вида {settings, questions} — ещё и настройки игры.
     Правила те же, что в server.py (validate_content): панель показывает ошибку до отправки, сервер проверяет ещё раз */
  function parseContent(doc) {
    var list = Array.isArray(doc) ? doc : (doc && typeof doc === 'object' && Array.isArray(doc.questions) ? doc.questions : null);
    if (!list) throw new Error('Файл не распознан: нужен список вопросов (или объект с полем "questions")');
    if (!Array.isArray(list) || !list.length) throw new Error('В файле нет ни одного вопроса');
    for (var i = 0; i < list.length; i++) {
      var q = list[i], n = 'Вопрос ' + (i + 1) + ': ';
      if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Error(n + 'должен быть объектом в фигурных скобках');
      if (TYPES.indexOf(q.type) < 0) throw new Error(n + 'поле "type" должно быть "choice" (выбор из вариантов) или "free" (свободный ввод)');
      if (typeof q.question !== 'string' || !q.question.trim()) throw new Error(n + 'не заполнен текст "question"');
      var a = q.answers;
      if (!Array.isArray(a) || a.length < 2 || a.length > 7) throw new Error(n + 'поле "answers" должно содержать от 2 до 7 вариантов');
      for (var j = 0; j < a.length; j++) {
        var w = n + 'вариант ' + (j + 1) + ': ';
        if (!a[j] || typeof a[j] !== 'object' || typeof a[j].text !== 'string' || !a[j].text.trim()) throw new Error(w + 'нет текста');
        if (typeof a[j].pct !== 'number' || a[j].pct < 0 || a[j].pct > 100) throw new Error(w + 'процент должен быть числом от 0 до 100');
        if (a[j].image != null && !(typeof a[j].image === 'string' && IMAGE_NAME.test(a[j].image))) throw new Error(w + 'поле "image" — ' + IMAGE_HINT);
      }
      if (q.placeholder != null && typeof q.placeholder !== 'string') throw new Error(n + 'поле "placeholder" — подсказка в поле ввода, текст');
      if (q.seconds != null && !(Number.isInteger(q.seconds) && q.seconds >= 5 && q.seconds <= 300)) throw new Error(n + 'поле "seconds" — время на вопрос, целое число от 5 до 300');
      if (q.image != null && !(typeof q.image === 'string' && IMAGE_NAME.test(q.image))) throw new Error(n + 'поле "image" — ' + IMAGE_HINT);
    }
    var settings = {}, s = Array.isArray(doc) ? {} : (doc.settings || {});
    if (typeof s !== 'object' || Array.isArray(s)) throw new Error('"settings" должен быть объектом');
    [['teamCount', 1, 12, 'Число команд'], ['defaultSeconds', 5, 300, 'Время на вопрос']].forEach(function (r) {
      if (s[r[0]] != null) {
        if (!Number.isInteger(s[r[0]]) || s[r[0]] < r[1] || s[r[0]] > r[2]) throw new Error(r[3] + ': целое число от ' + r[1] + ' до ' + r[2]);
        settings[r[0]] = s[r[0]];
      }
    });
    return { settings: settings, questions: list };
  }

  /* Старый формат файла questions.json проверяется мягче — он лежит в папке программы, его правят руками */
  function validateQuestions(list) {
    try { parseContent(list); return null; } catch (e) { return 'questions.json: ' + e.message; }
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
    if (!question) return out;   // вопрос ещё не получен с сервера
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
    if (!question || answer == null || answer === '') return 'Нет ответа';
    return question.type === 'free' ? String(answer) : (question.answers[answer] ? question.answers[answer].text : 'Нет ответа');
  }

  var api = {
    initialState: initialState, normalize: normalize, validateQuestions: validateQuestions, parseContent: parseContent,
    secondsFor: secondsFor,
    timeLeftMs: timeLeftMs, isTimeUp: isTimeUp,
    startRound: startRound, closeRound: closeRound, judge: judge, reveal: reveal, finishRound: finishRound,
    nextIndex: nextIndex, upcoming: upcoming,
    roundScores: roundScores, totals: totals, answerText: answerText
  };
  root.L100Logic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
