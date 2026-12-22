/* Логика игры: чистые функции без DOM — используются страницами и node-тестом */
(function (root) {
  'use strict';

  var TYPES = ['choice', 'free'];

  function initialState() {
    return {
      phase: 'lobby',   // lobby | rules | teams | roundintro | answering | results | scores | final
      round: -1,        // индекс текущего вопроса
      deadline: 0,      // epoch-ms окончания обсуждения
      answers: [],      // ответ каждой команды: choice — индекс варианта, free — текст, null — нет ответа
      credits: [],      // зачтённая строка: индекс, -1 (мимо) или null (ещё не судилась)
      revealed: [],     // индексы открытых строк с ответами
      misses: [],       // команды, чьи неотгаданные ответы ведущий открыл вручную
      history: [],      // завершённые раунды {round, answers, credits, revealed, misses}
      skipped: [],      // индексы вопросов, которые ведущий пропустил
      teamCount: 0,     // число команд, выбранное ведущим в лобби (0 — брать из конфига)
      sessionId: 0,     // метка сессии: сброс игры выдаёт новую, игроки со старой разлогиниваются
      music: true       // общий выключатель музыки (панель ведущего)
    };
  }

  function normalize(s) { return Object.assign(initialState(), s || {}); }

  var IMAGE_NAME = /^[A-Za-z0-9_-]{1,40}\.(png|jpg|jpeg|gif|webp)$/i;
  var IMAGE_HINT = 'имя файла картинки (png, jpg, gif, webp): латиница, цифры, дефис, подчёркивание';

  /* Файл вопросов: массив — только вопросы; {questions} — ещё и настройки; {rounds: [{title, questions}]} —
     вопросы, разбитые на тематические раунды (у игрока перед началом раунда — большая заставка).
     Правила те же, что в server.py (validate_content): панель показывает ошибку до отправки, сервер проверяет ещё раз */
  function parseContent(doc) {
    var list, roundsMeta = null;
    if (Array.isArray(doc)) list = doc;
    else if (doc && typeof doc === 'object' && Array.isArray(doc.questions)) list = doc.questions;
    else if (doc && typeof doc === 'object' && Array.isArray(doc.rounds)) {
      list = []; roundsMeta = [];
      doc.rounds.forEach(function (r, ri) {
        var n = 'Раунд ' + (ri + 1) + ': ';
        if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(n + 'должен быть объектом с "title" и "questions"');
        if (typeof r.title !== 'string' || !r.title.trim()) throw new Error(n + 'не заполнено название "title"');
        if (!Array.isArray(r.questions) || !r.questions.length) throw new Error(n + '«' + r.title.trim() + '»: нет ни одного вопроса');
        roundsMeta.push({ title: r.title.trim(), start: list.length, count: r.questions.length });
        r.questions.forEach(function (x) { list.push(x); });
      });
      if (roundsMeta.length < 2) throw new Error('Раундов должно быть хотя бы два — иначе просто перечислите вопросы списком');
    }
    if (!list) throw new Error('Файл не распознан: нужен список вопросов, объект с "questions" или с "rounds"');
    if (!Array.isArray(list) || !list.length) throw new Error('В файле нет ни одного вопроса');
    for (var i = 0; i < list.length; i++) {
      var q = list[i], n = 'Вопрос ' + (i + 1) + ': ';
      if (!q || typeof q !== 'object' || Array.isArray(q)) throw new Error(n + 'должен быть объектом в фигурных скобках');
      if (TYPES.indexOf(q.type) < 0) throw new Error(n + 'поле "type" должно быть "choice" (выбор из вариантов) или "free" (свободный ввод)');
      if (typeof q.question !== 'string' || !q.question.trim()) throw new Error(n + 'не заполнен текст "question"');
      var a = q.answers, withPts = 0, withPct = 0;
      if (!Array.isArray(a) || a.length < 2 || a.length > 7) throw new Error(n + 'поле "answers" должно содержать от 2 до 7 вариантов');
      for (var j = 0; j < a.length; j++) {
        var w = n + 'вариант ' + (j + 1) + ': ';
        if (!a[j] || typeof a[j] !== 'object' || typeof a[j].text !== 'string' || !a[j].text.trim()) throw new Error(w + 'нет текста');
        if (a[j].pct != null && (typeof a[j].pct !== 'number' || a[j].pct < 0 || a[j].pct > 100)) throw new Error(w + 'процент должен быть числом от 0 до 100');
        if (a[j].pts != null && !(Number.isInteger(a[j].pts) && a[j].pts >= 1 && a[j].pts <= 99)) throw new Error(w + 'очки должны быть целым числом от 1 до 99');
        if (a[j].pts != null) withPts++;
        if (a[j].pct != null) withPct++;
        if (a[j].pts == null && a[j].pct == null) throw new Error(w + 'нужен либо "pts" (очки), либо "pct" (процент)');
        if (a[j].image != null && !(typeof a[j].image === 'string' && IMAGE_NAME.test(a[j].image))) throw new Error(w + 'поле "image" — ' + IMAGE_HINT);
      }
      /* очки либо у всех вариантов, либо ни у одного; в последнем случае дальше они считаются из процентов */
      if (withPts > 0 && withPts < a.length) throw new Error(n + 'очки "pts" должны быть у всех вариантов или ни у одного');
      if (withPts === 0 && withPct < a.length) throw new Error(n + 'у всех вариантов должен быть процент "pct"');
      if (q.rare != null && typeof q.rare !== 'boolean') throw new Error(n + 'поле "rare" — включатель режима «наоборот» (угадай самое редкое), да/нет');
      if (q.placeholder != null && typeof q.placeholder !== 'string') throw new Error(n + 'поле "placeholder" — подсказка в поле ввода, текст');
      if (q.seconds != null && !(Number.isInteger(q.seconds) && q.seconds >= 5 && q.seconds <= 300)) throw new Error(n + 'поле "seconds" — время на вопрос, целое число от 5 до 300');
      if (q.image != null && !(typeof q.image === 'string' && IMAGE_NAME.test(q.image))) throw new Error(n + 'поле "image" — ' + IMAGE_HINT);
    }
    /* Очки строки: если очков нет, но проценты есть — считаем очки по популярности (самый популярный — максимум).
       В режиме «наоборот» порядок очков в файле уже инвертирован при сборке, здесь ничего переворачивать не нужно */
    list.forEach(function (q) {
      if (q.answers.every(function (a) { return a.pts != null; })) return;
      var order = q.answers.map(function (a, k) { return k; }).sort(function (x, y) { return q.answers[y].pct - q.answers[x].pct; });
      order.forEach(function (k, rank) { q.answers[k].pts = q.answers.length - rank; });
    });
    var settings = {}, s = Array.isArray(doc) ? {} : (doc.settings || {});
    if (typeof s !== 'object' || Array.isArray(s)) throw new Error('"settings" должен быть объектом');
    [['teamCount', 1, 12, 'Число команд'], ['defaultSeconds', 5, 300, 'Время на вопрос']].forEach(function (r) {
      if (s[r[0]] != null) {
        if (!Number.isInteger(s[r[0]]) || s[r[0]] < r[1] || s[r[0]] > r[2]) throw new Error(r[3] + ': целое число от ' + r[1] + ' до ' + r[2]);
        settings[r[0]] = s[r[0]];
      }
    });
    return { settings: settings, questions: list, rounds: roundsMeta || [] };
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
    state.answers = []; state.credits = []; state.revealed = []; state.misses = [];
    return state;
  }

  /* Ведущий закрыл обсуждение: ответы команд фиксируются, choice зачитывается автоматически.
     Ответы на карточках остаются скрытыми, пока не откроется строка, куда они попали (или ведущий не откроет «мимо» вручную) */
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
    state.misses = [];
    return state;
  }

  function judge(state, team, k) { if (state.phase === 'results') state.credits[team] = k; return state; }
  function reveal(state, k) { if (state.phase === 'results' && state.revealed.indexOf(k) < 0) state.revealed.push(k); return state; }
  function revealMiss(state, team) { if (state.phase === 'results' && state.misses.indexOf(team) < 0) state.misses.push(team); return state; }

  /* Текущий раунд уходит в историю; вызывается при переходе к следующему вопросу или к итогам */
  function finishRound(state) {
    if (state.phase === 'results' && !state.history.some(function (r) { return r.round === state.round; })) {
      state.history.push({ round: state.round, answers: state.answers.slice(), credits: state.credits.slice(), revealed: state.revealed.slice(), misses: state.misses.slice() });
    }
    state.answers = []; state.credits = []; state.revealed = []; state.misses = [];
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

  /* Очки раунда: очки зачтённой строки, но только если эта строка уже открыта */
  function roundScores(round, question) {
    var out = new Array(round.answers.length).fill(0);
    if (!question) return out;   // вопрос ещё не получен с сервера
    for (var i = 0; i < round.answers.length; i++) {
      var k = round.credits[i];
      if (Number.isInteger(k) && round.revealed.indexOf(k) >= 0) out[i] = question.answers[k].pts;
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

  /* Голосование внутри команды: каждый игрок голосует за вариант, ответ команды — вариант большинства.
     votes — [{a: индекс варианта, t: время голоса}]. При равенстве голосов побеждает вариант,
     за который проголосовали первым. Голоса за несуществующие варианты не считаются */
  function voteTally(votes, count) {
    var bins = [], voted = 0;
    (votes || []).forEach(function (v) {
      if (!v || !Number.isInteger(v.a) || v.a < 0 || v.a >= count) return;
      var b = bins[v.a] || (bins[v.a] = { a: v.a, n: 0, first: +v.t || 0 });
      b.n++; voted++;
      if ((+v.t || 0) < b.first) b.first = +v.t || 0;
    });
    var best = null;
    bins.forEach(function (b) { if (!best || b.n > best.n || (b.n === best.n && b.first < best.first)) best = b; });
    return {
      winner: best ? best.a : null, votes: best ? best.n : 0, voted: voted,
      tie: !!best && bins.filter(function (b) { return b.n === best.n; }).length > 1
    };
  }

  /* Прирост очков за вопрос, который только что сыграли (экран счёта после вопроса) */
  function lastDelta(state, questions, teamCount) {
    var done = state.history.filter(function (r) { return r.round === state.round; })[0];
    return done ? roundScores(done, questions[done.round]) : new Array(teamCount).fill(0);
  }

  var api = {
    initialState: initialState, normalize: normalize, validateQuestions: validateQuestions, parseContent: parseContent,
    secondsFor: secondsFor,
    timeLeftMs: timeLeftMs, isTimeUp: isTimeUp,
    startRound: startRound, closeRound: closeRound, judge: judge, reveal: reveal, revealMiss: revealMiss, finishRound: finishRound,
    nextIndex: nextIndex, upcoming: upcoming,
    roundScores: roundScores, totals: totals, lastDelta: lastDelta, answerText: answerText, voteTally: voteTally
  };
  root.L100Logic = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : this);
