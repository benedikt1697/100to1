/* Панель ведущего: запуск раундов, судейство, открытие строк, пропуск и отмена действий */
(async function () {
  'use strict';
  var L = window.L100Logic, C = window.L100, D = window.L100Decor;
  var esc = C.esc, $ = function (id) { return document.getElementById(id); };
  var gate = $('gate'), app = $('app'), stage = $('stage'), teamsBox = $('teams'), dlg = $('dlg'), dlgBody = $('dlg-body');
  var cfg, questions, sync, rounds = [], state = L.normalize(null), teams = [], players = [], key = '', editTeam = -1, wasUp = false;
  var undoStack = [];

  try {
    var c = await C.loadConfig();
    cfg = c.cfg; questions = c.questions; rounds = c.rounds || [];
  } catch (e) { return C.fatal(e.message); }
  sync = C.createSync(cfg);
  D.init();
  try { undoStack = JSON.parse(sessionStorage.getItem('g100.undo') || '[]'); } catch (e) { undoStack = []; }

  // в режиме server ПИН ведущего знает только сервер; в firebase у игры один ПИН (он же ключ шифра);
  // в local (проверка на одном компьютере) оба ПИНа лежат в настройках
  var srv = cfg.mode === 'server', remote = srv || cfg.mode === 'firebase', hostPin = String(cfg.hostPin || '').trim(), savedHost = '';
  var contentVersion = -1, dlgMode = '', upload = null;
  try { savedHost = localStorage.getItem('g100.host') || ''; } catch (e) { /* хранилище недоступно */ }
  $('title').textContent = cfg.title + ' — панель ведущего';
  document.title = cfg.title + ' — панель ведущего';
  async function checkHost(typed) {
    try { return remote ? await sync.unlockHost(typed) : typed === hostPin && !!hostPin; } catch (err) {
      $('gate-err').textContent = srv ? 'Сервер не отвечает. Проверьте, запущена ли программа, и попробуйте ещё раз.'
                                      : 'Нет связи с базой. Проверьте интернет и попробуйте ещё раз.';
      return false;
    }
  }
  function enter() {
    gate.querySelector('form').onsubmit = async function (e) {
      e.preventDefault();
      if (gate.dataset.busy) return;
      gate.dataset.busy = '1';
      var typed = $('gate-pin').value.trim();
      $('gate-err').textContent = '';
      var ok = await checkHost(typed);
      if (ok) {
        try { localStorage.setItem('g100.host', typed); } catch (err) { /* хранилище недоступно */ }
        start();
      } else if (!$('gate-err').textContent) $('gate-err').textContent = srv ? 'Неверный ПИН ведущего' : 'Неверный ПИН';
      gate.dataset.busy = '';
    };
    gate.hidden = false;
  }
  // ПИН, введённый в прошлый раз, проверяем снова: его могли сменить
  if (remote && savedHost) sync.unlockHost(savedHost).then(function (ok) { ok ? start() : enter(); }, enter);
  else if (!remote && savedHost === hostPin && hostPin) start(); else enter();

  async function start() {
    gate.hidden = true; app.hidden = false;
    try { await loadContent(true); await pull(); } catch (e) { /* ошибку связи покажет опрос ниже */ }
    key = ''; drawStage(); drawTeams(); drawUndo();
    C.loop(refresh, 1000);
    setInterval(tick, 250);
    C.onWake(refresh);
  }

  /* Вопросы и настройки панель получает с сервера; номер версии в каждом ответе показывает, не заменил ли их
     ведущий с другой вкладки панели */
  async function loadContent(force) {
    if (cfg.mode !== 'server' || (!force && sync.contentVersion() === contentVersion)) return;
    var c = await sync.getContent();
    questions = C.applyQuestions(cfg, c.questions, c.settings);
    contentVersion = c.version; key = '';
  }

  /* Состояние перечитывается с сервера перед каждым действием: панель, перезагруженная посреди игры,
     не затрёт её устаревшими данными */
  async function pull() { state = L.normalize(await sync.getGame()); if (state.teamCount) cfg.teamCount = state.teamCount; }

  async function refresh() {
    var both = await Promise.all([sync.listTeams(), sync.listPlayers()]);
    await loadContent();
    teams = both[0]; players = both[1];
    // зомби: heartbeat воскрешает удалённых игроков записью с одним last_seen — вычищаем
    var ghosts = players.filter(function (pl) { return !pl.name; });
    for (var gi = 0; gi < ghosts.length; gi++) await sync.deletePlayer(ghosts[gi].id);
    if (ghosts.length) { players = players.filter(function (pl) { return pl.name; }); }
    // база ещё пустая или в конфиге поменяли число команд
    if (teams.length !== cfg.teamCount) await sync.ensureTeams(cfg.teamCount, C.teamNames(cfg, []));
    drawStage(); drawTeams();
  }

  /* Сцена перерисовывается при изменении состояния ИЛИ рассадки — клики по строкам не «прыгают» */
  function drawStage() {
    var k = JSON.stringify(state) + '|' + players.map(function (p) { return p.id + ':' + p.team_id; }).join(',') + '|' + (L.isTimeUp(state, Date.now()) ? 'up' : '');
    if (k === key) return;
    key = k;
    stage.innerHTML = viewStage();
    $('music').textContent = state.music ? '🎵 Музыка у игроков: вкл.' : '🔇 Музыка у игроков: выкл.';
  }

  function unassigned() { return players.filter(function (p) { return !p.team_id || p.team_id > cfg.teamCount; }); }

  /* Метаданные тематического раунда для индекса вопроса */
  function roundMeta(idx) {
    for (var i = 0; i < rounds.length; i++) {
      var r = rounds[i];
      if (idx >= r.start && idx < r.start + r.count) return { n: i + 1, title: r.title };
    }
    return null;
  }
  function roundStart(idx) {
    return rounds.some(function (r) { return r.start === idx; });
  }

  /* Какие вопросы ещё впереди — свёрнуто, чтобы не отодвигать таблицу команд */
  function plural(n, one, few, many) { var m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) ? few : many; }
  function upnextHTML() {
    var up = L.upcoming(state, questions.length);
    if (!up.length) return '<p class="muted upnext">Это был последний вопрос</p>';
    return '<details class="upnext"><summary>Дальше: ещё ' + up.length + ' ' + plural(up.length, 'вопрос', 'вопроса', 'вопросов') + ' из ' + questions.length + '</summary><ol class="plan">' + up.map(function (i) {
      return '<li><span class="tag">' + (i + 1) + ' · ' + (questions[i].type === 'choice' ? 'выбор' : 'ввод') + '</span> ' + esc(questions[i].question) + '</li>';
    }).join('') + '</ol></details>';
  }

  function viewStage() {
    if (state.phase === 'lobby') {
      var names = C.teamNames(cfg, teams), un = unassigned();
      return '<div class="card"><h2>Лобби</h2><h3>Рассадка по командам</h3>' +
        '<p class="muted">Число команд (можно менять до начала игры): <button class="mini" data-act="teams-dec" title="Минус команда">−</button> <b>' + cfg.teamCount + '</b> <button class="mini" data-act="teams-inc" title="Плюс команда">+</button></p>' + (un.length
        ? '<div class="seats">' + un.map(function (p) {
          return '<div class="seat"><span class="sname">' + esc(p.name) + '</span>' + names.map(function (nm, i) {
            return '<button class="chip" data-seat="' + p.id + ':' + (i + 1) + '" title="' + esc(nm) + '">' + C.icon(cfg, i) + ' ' + (i + 1) + '</button>';
          }).join('') + '</div>';
        }).join('') + '</div>'
        : '<p class="ok">Все распределены по командам</p>') +
        '<p class="muted">Пересадить позже — кликом по имени в таблице.</p>' + upnextHTML() +
        '<div class="actions"><button class="btn primary" data-act="start">▶ Начать игру</button></div></div>';
    }
    if (state.phase === 'rules') {
      return '<div class="card"><h2>У игроков — экран «Правила»</h2>' +
        '<p class="muted">Проговорите правила устно; на экране у игроков они же, плюс напоминание придумать название команды. Переименовать можно прямо с этого экрана.</p>' +
        '<div class="actions"><button class="btn primary" data-act="to-teams">Составы команд →</button></div></div>';
    }
    if (state.phase === 'teams') {
      var un2 = unassigned();
      return '<div class="card"><h2>У игроков — составы команд</h2>' +
        (un2.length ? '<p class="note">⚠ Не распределены: ' + un2.map(function (p) { return esc(p.name); }).join(', ') + ' — пересадите, кликом по имени в таблице.</p>' : '<p class="ok">Все распределены по командам</p>') +
        '<div class="actions"><button class="btn primary" data-act="to-play">▶ К первому вопросу</button></div></div>';
    }
    if (state.phase === 'roundintro') {
      var mi = roundMeta(state.round) || { n: '?', title: '' };
      return '<div class="card"><h2>🎬 У игроков заставка: Раунд ' + mi.n + ' — «' + esc(mi.title) + '»</h2>' +
        '<p class="muted">Объявите раунд голосом и переходите к первому вопросу.</p>' +
        '<div class="actions"><button class="btn primary" data-act="to-question">К вопросу →</button></div></div>';
    }
    if (state.phase === 'scores') {
      var nx = L.nextIndex(state, questions.length), mr = nx < 0 ? null : roundMeta(nx);
      return '<div class="card"><h2>📋 У игроков — таблица очков после вопроса ' + (state.round + 1) + '</h2>' +
        '<p class="muted">Было · за вопрос · стало. Прокомментируйте счёт и ведите дальше.</p>' +
        '<div class="actions">' + (nx < 0 ? '<button class="btn primary" data-act="proceed">🏆 Показать итоги</button>'
          : '<button class="btn primary" data-act="proceed">' + (roundStart(nx) && mr ? '🎬 Объявить раунд ' + mr.n + ': «' + esc(mr.title) + '» →' : '▶ Следующий вопрос →') + '</button>') + '</div></div>';
    }
    if (state.phase === 'final') {
      return '<div class="card"><h2>🏆 Игра завершена — итоги у игроков на экранах</h2><div class="actions"><button class="btn danger" data-act="reset">Сбросить и начать заново</button></div></div>';
    }
    var q = questions[state.round], answering = state.phase === 'answering';
    if (!q) return '<div class="card"><h2>Получаю вопросы…</h2></div>';
    var m = roundMeta(state.round);
    var html = '<div class="card"><div class="phead"><span class="round">' + (answering ? 'Обсуждение · ' : 'Разбор · ') + 'вопрос ' + (state.round + 1) + ' из ' + questions.length +
      (m ? '<span class="tag">Раунд ' + m.n + ' · ' + esc(m.title) + '</span>' : '') +
      '<span class="tag">' + (q.type === 'choice' ? 'выбор из вариантов' : 'свободный ввод') + '</span>' + (q.rare ? '<span class="tag raremark">🔄 НАОБОРОТ: очки за самое редкое</span>' : '') + '</span>' +
      (answering ? (L.isTimeUp(state, Date.now()) ? '<span class="timeup">⏰ Время вышло</span>' : C.timerHTML()) : '') + '</div>' +
      '<h2 class="q">' + esc(q.question) + '</h2>' + C.imageHTML(q.image, 'qimg');
    if (answering) {
      if (q.type === 'choice') html += '<ol class="options small">' + q.answers.map(function (a) { return '<li>' + esc(a.text) + '</li>'; }).join('') + '</ol>';
      html += '<div class="actions"><button class="btn primary" data-act="show">Завершить обсуждение</button><button class="btn" data-act="skip">Пропустить вопрос</button></div>' +
        '<p class="muted">Кто за что голосует — в таблице ниже: ответ команды — вариант большинства, при равенстве голосов засчитывается тот, что выбрали первым. Там же можно вписать ответ за команду. По окончании времени обсуждение закроется само.</p>';
    } else {
      var allLines = state.revealed.length >= q.answers.length;
      html += q.answers.map(function (a, k) {
        var open = state.revealed.indexOf(k) >= 0;
        return '<div class="pline' + (open ? ' open' : '') + '" data-reveal="' + k + '"><span class="num">' + (k + 1) + '</span><span class="txt">' + esc(a.text) + '</span>' + (open ? C.imageHTML(a.image, 'lim') : '') +
          '<span class="pct">' + a.pts + '</span>' + (open ? '<span class="ok">открыто</span>' : '<button class="mini">Открыть</button>') + '</div>';
      }).join('');
      var hiddenTeams = [], names = C.teamNames(cfg, teams);
      for (var i = 0; i < state.credits.length; i++) {
        var c = state.credits[i];
        if (!(Number.isInteger(c) && state.revealed.indexOf(c) >= 0) && state.misses.indexOf(i) < 0) hiddenTeams.push(names[i] + ' («' + esc(L.answerText(state.answers[i], q)) + '»)');
      }
      html += '<div class="actions">' + (!allLines || hiddenTeams.length ? '<button class="btn" data-act="reveal-all">⚡ Открыть всё</button>' : '') +
        '<button class="btn primary" data-act="next">' + (L.nextIndex(state, questions.length) < 0 ? '🏆 Показать итоги' : '📋 Счёт после вопроса →') + '</button></div>';
      if (q.type === 'free' && state.credits.some(function (x) { return x == null; })) {
        html += '<p class="note">Свободный ввод: сначала в таблице ниже свяжите ответы команд со строками (цифра строки или «мимо»). Потом открывайте строки — угадавшие команды откроются сами. Неугадавшие открываются кнопкой «👁 открыть» в таблице.</p>';
      } else if (hiddenTeams.length) {
        html += '<p class="note">Не угадали: ' + hiddenTeams.join(', ') + ' — их ответы игроки увидят после «👁 открыть» в таблице (или «⚡ Открыть всё»).</p>';
      }
    }
    return html + upnextHTML() + '</div>';
  }

  function drawTeams() {
    var names = C.teamNames(cfg, teams), tot = L.totals(state, questions, names.length);
    var live = state.phase === 'answering' || state.phase === 'results';
    var un = unassigned(), online = players.filter(function (p) { return C.isOnline(p, Date.now()); }).length;
    var seatControls = function (pid) {
      return names.map(function (_, i) {
        return '<button class="chip" data-seat="' + pid + ':' + (i + 1) + '" title="В команду ' + (i + 1) + '">' + C.icon(cfg, i) + ' ' + (i + 1) + '</button>';
      }).join('');
    };
    var noTeam = state.phase !== 'lobby' && un.length
      ? '<p class="muted">Без команды (посадите кликом): ' + un.map(function (pl) {
        return esc(pl.name) + ' ' + seatControls(pl.id);
      }).join(' · ') + '</p>'
      : '';
    teamsBox.innerHTML = '<div class="tcap"><span>Команды</span><span class="muted">онлайн: ' + online + ' · вошли в игру: ' + players.length + (un.length ? ' · не распределены: ' + un.length : '') + '</span></div>' +
      '<table class="teams"><thead><tr><th>#</th><th>Команда</th><th>Игроки</th><th>Ответ</th><th>Строка</th><th>Очки</th><th></th></tr></thead><tbody>' +
      names.map(function (nm, i) { return teamRow(nm, i, tot, live); }).join('') + '</tbody></table>' + noTeam;
  }

  function teamRow(nm, i, tot, live) {
    var row = teams.filter(function (t) { return t.id === i + 1; })[0];
    var now = Date.now();
    var who = players.filter(function (p) { return p.team_id === i + 1; }).map(function (p) {
      return '<span class="mem link' + (C.isOnline(p, now) ? '' : ' off') + '" data-player="' + p.id + '" title="Пересадить">' + esc(p.name) + '</span>';
    }).join('') || '<span class="muted">никого</span>';
    var ans = '', judge = '';
    if (state.phase === 'answering') ans = voteCell(i);
    else if (state.phase === 'results') {
      var q = questions[state.round], c = state.credits[i];
      var hit = Number.isInteger(c) && state.revealed.indexOf(c) >= 0, opened = hit || state.misses.indexOf(i) >= 0;
      ans = '<b>' + esc(L.answerText(state.answers[i], q)) + '</b>';
      if (q.type === 'choice') {
        judge = hit ? '<span class="ok">+' + q.answers[c].pts + '</span>'
          : (c === -1 ? (opened ? '<span class="ok">мимо — открыто</span>' : '<button class="chip" data-miss="' + i + '">👁 открыть</button>')
            : '<span class="muted">+' + q.answers[c].pts + ' после открытия строки</span>');
      } else {
        judge = q.answers.map(function (a, k) {
          return '<button class="chip' + (c === k ? ' on' : '') + '" data-judge="' + i + ':' + k + '" title="' + esc(a.text) + '">' + (k + 1) + '</button>';
        }).join('') + '<button class="chip miss' + (c === -1 ? ' on' : '') + '" data-judge="' + i + ':-1">мимо</button>' +
          (!opened ? '<button class="chip" data-miss="' + i + '">👁 открыть</button>' : '<span class="ok">открыто</span>');
      }
    }
    return '<tr><td>' + C.icon(cfg, i) + '</td><td><b>' + esc(nm) + '</b></td><td>' + who + '</td><td>' + ans + '</td><td>' + judge + '</td>' +
      '<td><b>' + tot[i] + '</b></td><td>' + (live ? '<button class="mini" data-edit="' + i + '">✎ вписать</button>' : '') + '</td></tr>';
  }

  /* Обсуждение в таблице команд: какой вариант сейчас даёт команде большинство голосов и сколько человек проголосовало */
  function voteCell(i) {
    var q = questions[state.round], row = teams.filter(function (t) { return t.id === i + 1; })[0];
    var members = players.filter(function (p) { return p.team_id === i + 1; });
    if (!q) return '<span class="muted">—</span>';
    if (q.type !== 'choice') return row && row.answer != null && row.answer !== '' ? '<span class="ok">✓ ответил</span>' : '<span class="muted">—</span>';
    if (row && row.answer != null) return '<span class="note">✎ вписано: ' + esc(q.answers[row.answer].text) + '</span>';
    var tally = L.voteTally(members.filter(function (p) { return p.vote && p.vote.r === state.round; }).map(function (p) { return p.vote; }), q.answers.length);
    var part = tally.voted + ' из ' + members.length;
    return tally.winner == null ? '<span class="muted">— · ' + part + '</span>'
      : '<span class="' + (tally.tie ? 'note' : 'ok') + '">' + (tally.tie ? '⚖ ничья, сейчас зачтётся: ' : '✓ ') + esc(q.answers[tally.winner].text) + ' · ' + part + '</span>';
  }

  /* Ответы команд на вопрос: каждый игрок голосует за вариант, ответ команды — большинство голосов её игроков;
     ответ, вписанный ведущим вручную, важнее голосов */
  async function teamAnswers(q) {
    var rows = await sync.listTeams();
    if (q.type !== 'choice') return rows.map(function (t) { return t.answer; });
    var ps = await sync.listPlayers();
    return rows.map(function (t) {
      if (t.answer != null) return t.answer;
      return L.voteTally(ps.filter(function (p) { return p.team_id === t.id && p.vote && p.vote.r === state.round; }).map(function (p) { return p.vote; }), q.answers.length).winner;
    });
  }

  /* ---------- отмена: перед каждым действием ведущего сохраняем снимок состояния ---------- */
  function saveUndo() {
    try { sessionStorage.setItem('g100.undo', JSON.stringify(undoStack)); } catch (e) { /* хранилище недоступно */ }
    drawUndo();
  }
  function pushUndo(label, snap) {
    undoStack.push({ label: label, state: JSON.parse(snap) });
    if (undoStack.length > 100) undoStack.shift();
    saveUndo();
  }
  function drawUndo() {
    var u = undoStack[undoStack.length - 1];
    $('undo').disabled = !u;
    $('undo').textContent = u ? '↩ Отменить: ' + u.label : '↩ Отменить';
  }
  /* Ответы команд, стёртые при переходе дальше: отмена к обсуждению вернёт их игрокам */
  var cleared = null;
  try { cleared = JSON.parse(sessionStorage.getItem('g100.cleared') || 'null'); } catch (e) { cleared = null; }

  async function undo() {
    var u = undoStack.pop();
    if (!u) return;
    try {
      var s = L.normalize(u.state);
      if (s.phase === 'answering') {
        s.deadline = Date.now() + L.secondsFor(questions[s.round], cfg) * 1000;   // возврат к обсуждению запускает таймер заново
        if (cleared && cleared.round === s.round) {
          await Promise.all(cleared.answers.map(function (a, i) { return sync.setTeam(i + 1, { answer: a == null ? null : a }); }));
          cleared = null;
        }
      }
      state = s;
      await sync.setGame(state);
      saveUndo();
      key = ''; await refresh();
    } catch (e) { undoStack.push(u); saveUndo(); C.setErr('Не получилось отменить: ' + (e.message || e)); }
  }

  async function goNext() {
    L.finishRound(state);
    var n = L.nextIndex(state, questions.length);
    if (n < 0) { state.phase = 'final'; return; }
    cleared = { round: state.round, answers: (await sync.listTeams()).map(function (t) { return t.answer; }) };
    try { sessionStorage.setItem('g100.cleared', JSON.stringify(cleared)); } catch (e) { /* хранилище недоступно */ }
    await sync.clearAnswers();
    /* начало тематического раунда: сначала заставка у игроков, вопрос запускает ведущий */
    if (roundStart(n)) { state.round = n; state.phase = 'roundintro'; return; }
    L.startRound(state, n, Date.now(), L.secondsFor(questions[n], cfg));
  }

  async function doAct(act, arg) {
    var label = '', snap;
    try {
      if (act === 'reset') {
        if (!window.confirm('Сбросить игру? Очки, ответы и список игроков обнулятся.')) return;
        state = L.normalize(null);
        state.sessionId = Date.now();   // новая сессия: все игроки разлогиниваются и входят заново
        undoStack = []; cleared = null; saveUndo();
        await sync.reset(cfg.teamCount, C.teamNames(cfg, []));
      } else {
        await pull();
        snap = JSON.stringify(state);
        if (act === 'teams-dec' || act === 'teams-inc') {
          var n = cfg.teamCount + (act === 'teams-inc' ? 1 : -1);
          if (n < 1 || n > 12) { C.setErr('Число команд — от 1 до 12'); return; }
          state.teamCount = n;
          cfg.teamCount = n;
          await sync.ensureTeams(n, C.teamNames(cfg, []));
          label = 'число команд: ' + n;
        } else if (act === 'start') {
          state.history = []; state.skipped = []; state.misses = [];   // «Начать игру» в лобби — всегда с чистого счёта
          state.phase = 'rules';
          label = 'правила';
        } else if (act === 'to-teams') {
          state.phase = 'teams';
          label = 'составы';
        } else if (act === 'to-play') {
          var first = L.nextIndex(state, questions.length);
          await sync.clearAnswers();
          if (first < 0) state.phase = 'final';
          else if (roundStart(first)) { state.round = first; state.phase = 'roundintro'; }
          else L.startRound(state, first, Date.now(), L.secondsFor(questions[first], cfg));
          label = 'первый вопрос';
        } else if (act === 'to-question') {
          L.startRound(state, state.round, Date.now(), L.secondsFor(questions[state.round], cfg));
          label = 'вопрос раунда';
        } else if (act === 'show') {
          L.closeRound(state, await teamAnswers(questions[state.round]), questions[state.round]);
          label = 'завершение обсуждения';
        } else if (act === 'reveal') {
          L.reveal(state, arg);
          label = 'открытие строки ' + (arg + 1);
        } else if (act === 'reveal-miss') {
          L.revealMiss(state, arg);
          label = 'открытие ответа команды';
        } else if (act === 'reveal-all') {
          for (var k = 0; k < questions[state.round].answers.length; k++) L.reveal(state, k);
          for (var t = 0; t < state.credits.length; t++) {
            var cc = state.credits[t];
            if (!(Number.isInteger(cc) && state.revealed.indexOf(cc) >= 0)) L.revealMiss(state, t);
          }
          label = 'открыть всё';
        } else if (act === 'next') {
          L.finishRound(state);
          var lastQ = L.nextIndex(state, questions.length) < 0;
          // после последнего вопроса таблицу счёта не показываем — сразу итоги
          state.phase = lastQ ? 'final' : 'scores';
          label = lastQ ? 'итоги' : 'таблица очков';
        } else if (act === 'proceed') {
          label = L.nextIndex(state, questions.length) < 0 ? 'итоги' : 'следующий вопрос';
          await goNext();
        } else if (act === 'skip') {
          state.skipped.push(state.round);
          label = 'пропуск вопроса';
          await goNext();
        } else if (act === 'music') {
          state.music = !state.music;
        }
      }
      await sync.setGame(state);
      if (label) pushUndo(label, snap);
      key = ''; await refresh();
    } catch (e) {
      C.setErr('Не получилось: ' + (e.message || e));
      try { await pull(); key = ''; drawStage(); } catch (e2) { /* связь пропала — покажет опрос */ }
    }
  }

  app.addEventListener('click', function (e) {
    var up = e.target.closest('[data-upload]');
    if (up) { openUpload(); return; }
    var t = e.target.closest('[data-act]');
    if (t) { doAct(t.dataset.act); return; }
    var line = e.target.closest('[data-reveal]');
    if (line && state.revealed.indexOf(+line.dataset.reveal) < 0) doAct('reveal', +line.dataset.reveal);
  });
  $('music').onclick = function () { doAct('music'); };
  $('undo').onclick = undo;
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ' && !e.shiftKey && !typing) { e.preventDefault(); undo(); }
  });

  $('copy').onclick = function () {
    // страница игры лежит в одной папке с панелью: берём адрес текущей страницы без имени файла
    var text = '🎮 Игра «' + cfg.title + '»: ' + location.href.replace(/panel\.html.*$/, '') + ' — ПИН: ' + (cfg.playerPin || sync.getPin());
    var done = function () {
      $('copy').textContent = '✅ Скопировано';
      setTimeout(function () { $('copy').textContent = '🔗 Скопировать ссылку и ПИН'; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { window.prompt('Скопируйте вручную:', text); });
    else window.prompt('Скопируйте вручную:', text);
  };

  /* Судейство свободного ввода: цифра = строка топ-ответа, «мимо» = не совпало */
  teamsBox.addEventListener('click', async function (e) {
    var pl = e.target.closest('[data-player]');
    if (pl) { openSeat(pl.dataset.player); return; }
    var edit = e.target.closest('[data-edit]');
    if (edit) { openEdit(+edit.dataset.edit); return; }
    var chip = e.target.closest('[data-judge]');
    if (chip) {
      try {
        var p = chip.dataset.judge.split(':');
        await pull();
        var snap = JSON.stringify(state);
        L.judge(state, +p[0], +p[1]);
        await sync.setGame(state);
        pushUndo('судейство', snap);
        key = ''; await refresh();
      } catch (err) { C.setErr('Не получилось: ' + (err.message || err)); }
      return;
    }
    var miss = e.target.closest('[data-miss]');
    if (miss) await doAct('reveal-miss', +miss.dataset.miss);
  });

  /* Рассадка: клик по имени игрока открывает диалог, кнопки с data-seat сажают сразу (в лобби и в диалоге) */
  function openSeat(pid) {
    var p = players.filter(function (x) { return x.id === pid; })[0];
    if (!p) return;
    dlgMode = 'seat';
    dlgBody.innerHTML = '<h3>Куда посадить «' + esc(p.name) + '»?</h3><div class="pick">' +
      C.teamNames(cfg, teams).map(function (nm, i) {
        return '<button class="pick-team' + (p.team_id === i + 1 ? ' on' : '') + '" data-seat="' + pid + ':' + (i + 1) + '">' + C.icon(cfg, i) + ' ' + esc(nm) + '</button>';
      }).join('') + '</div>' +
      (p.team_id ? '<button class="btn danger" data-seat="' + pid + ':0">Убрать из команды</button>' : '');
    $('dlg-save').hidden = true;
    dlg.hidden = false;
  }
  document.addEventListener('click', function (e) {
    var s = e.target.closest('[data-seat]');
    if (!s) return;
    var parts = s.dataset.seat.split(':');
    doSeat(parts[0], +parts[1]);
  });
  async function doSeat(pid, team) {
    try {
      await sync.setPlayer(pid, { team_id: team });
      dlg.hidden = true;
      await refresh();
    } catch (err) { C.setErr('Не получилось: ' + (err.message || err)); }
  }

  /* Ручной ввод ответа за команду — страховка, если у неё не открылась страница */
  function openEdit(i) {
    var q = questions[state.round], row = teams.filter(function (t) { return t.id === i + 1; })[0];
    var cur = state.phase === 'results' ? state.answers[i] : (row ? row.answer : null);
    editTeam = i; dlgMode = 'edit';
    $('dlg-save').textContent = 'Сохранить';
    dlgBody.innerHTML = '<h3>Ответ за команду «' + esc(C.teamNames(cfg, teams)[i]) + '»</h3>' + (q.type === 'choice'
      ? '<select id="dlg-val"><option value="">— нет ответа —</option>' + q.answers.map(function (a, k) {
        return '<option value="' + k + '"' + (cur != null && +cur === k ? ' selected' : '') + '>' + (k + 1) + '. ' + esc(a.text) + '</option>';
      }).join('') + '</select>'
      : '<input id="dlg-val" maxlength="60" value="' + esc(cur == null ? '' : cur) + '">');
    $('dlg-save').hidden = false;
    dlg.hidden = false;
    $('dlg-val').focus();
  }
  $('dlg-save').onclick = async function () {
    if (dlgMode === 'upload') return saveUpload();
    var q = questions[state.round], v = $('dlg-val').value;
    var a = q.type === 'choice' ? (v === '' ? null : +v) : v.trim();
    try {
      if (state.phase === 'answering') await sync.setTeam(editTeam + 1, { answer: a });
      else {
        await pull();
        var snap = JSON.stringify(state);
        state.answers[editTeam] = a;
        state.credits[editTeam] = q.type === 'choice' ? (a == null ? -1 : a) : null;
        await sync.setGame(state);
        pushUndo('ответ за команду', snap);
      }
      dlg.hidden = true;
      key = ''; await refresh();
    } catch (e) { C.setErr('Не получилось: ' + (e.message || e)); }
  };
  $('dlg-cancel').onclick = function () { dlg.hidden = true; };

  /* ---------- вопросы из файла ----------
     Ведущий выбирает файл .json и, если в вопросах есть картинки, файлы png/jpg к нему. Панель проверяет файл
     и показывает итог; после подтверждения картинки и файл уходят на сервер, тот проверяет ещё раз и сохраняет.
     Заменить вопросы можно только в лобби — счёт уже сыгранных раундов ссылается на их номера */
  function openUpload() {
    dlgMode = 'upload'; upload = null;
    $('dlg-save').textContent = 'Заменить вопросы'; $('dlg-save').hidden = true;
    dlgBody.innerHTML = '<h3>Вопросы из файла</h3>' +
      '<label>Файл вопросов (.json) и картинки к нему<input id="dlg-file" type="file" multiple accept=".json,.png,.jpg,.jpeg"></label>' +
      '<div id="dlg-check" class="check"></div>' +
      '<p class="muted small">Картинки — файлы png или jpg, названные так, как указано в файле вопросов в поле "image" ' +
      '(латиница, цифры, дефис, подчёркивание). Перед отправлением они ужимаются до 1000 пикселей по длинной стороне.</p>' +
      '<p class="muted small"><a href="#" id="dlg-sample">Скачать текущие вопросы — образец файла</a></p>';
    dlg.hidden = false;
    $('dlg-file').onchange = checkUpload;
    $('dlg-sample').onclick = downloadSample;
  }
  function downloadSample(e) {
    e.preventDefault();
    var text = JSON.stringify({ settings: { teamCount: cfg.teamCount, defaultSeconds: +cfg.defaultSeconds || 30 }, questions: questions }, null, 2);
    var url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url; a.download = 'questions.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }
  function readAs(file, how) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(r.result); };
      r.onerror = function () { rej(new Error('не читается файл ' + file.name)); };
      r['readAs' + how](file);
    });
  }
  async function checkUpload() {
    var box = $('dlg-check'), files = Array.prototype.slice.call(($('dlg-file') || {}).files || []);
    upload = null; $('dlg-save').hidden = true;
    box.innerHTML = '';
    if (!files.length) return;
    var err = function (m) { box.innerHTML = '<p class="err">' + esc(m) + '</p>'; };
    var jq = files.filter(function (f) { return /\.json$/i.test(f.name); }), ims = files.filter(function (f) { return /\.(png|jpe?g)$/i.test(f.name); });
    if (jq.length + ims.length !== files.length) return err('Подходят только файл .json и картинки .png, .jpg');
    if (jq.length !== 1) return err(jq.length ? 'Нужен один файл .json с вопросами' : 'Среди выбранных файлов нет .json с вопросами');
    if (ims.some(function (f) { return !/^[A-Za-z0-9_-]{1,40}\.(png|jpg|jpeg)$/i.test(f.name); })) {
      return err('Имена картинок — только латиница, цифры, дефис и подчёркивание, например meme1.png. Переименуйте файлы так же, как они названы в файле вопросов.');
    }
    var doc, parsed;
    try { doc = JSON.parse((await readAs(jq[0], 'Text')).replace(/^\uFEFF/, '')); } catch (e) { return err('Файл не читается как JSON: ' + e.message + '. Проверьте запятые и кавычки'); }
    try { parsed = L.parseContent(doc); } catch (e) { return err(e.message); }
    // каждая картинка из вопросов должна быть либо выбрана сейчас, либо уже лежать на сервере
    var need = {}; parsed.questions.forEach(function (q) { C.imagesOf(q).forEach(function (n) { need[n] = 1; }); });
    var have = {}; ims.forEach(function (f) { have[f.name] = 1; });
    var missing = Object.keys(need).filter(function (n) { return !have[n]; });
    if (missing.length) {
      var known;
      try { known = await sync.listImages(); } catch (e) { return err('Не получилось проверить картинки на сервере: ' + (e.message || e)); }
      missing = missing.filter(function (n) { return known.indexOf(n) < 0; });
      if (missing.length) return err('К файлу не хватает картинок: ' + missing.join(', ') + '. Добавьте их к выбранному.');
    }
    upload = { doc: doc, images: ims };
    var choice = parsed.questions.filter(function (q) { return q.type === 'choice'; }).length;
    box.innerHTML = '<p><b>Файл прочитан:</b> вопросов — ' + parsed.questions.length + ' (выбор из вариантов — ' + choice +
      ', свободный ввод — ' + (parsed.questions.length - choice) + '), картинок — ' + Object.keys(need).length + '.</p>' +
      (Object.keys(parsed.settings).length ? '<p class="muted">Настройки из файла: команд — ' + (parsed.settings.teamCount || cfg.teamCount) +
        ', время на вопрос — ' + (parsed.settings.defaultSeconds || cfg.defaultSeconds) + ' с.</p>' : '') +
      '<p class="muted">Сейчас в игре ' + questions.length + ' ' + plural(questions.length, 'вопрос', 'вопроса', 'вопросов') +
      '. После замены игроки получат новые вопросы сами.</p>';
    $('dlg-save').hidden = false;
  }
  /* Формат картинки сохраняем (png остаётся png, jpg — jpg): на имя файла ссылается файл вопросов */
  function shrinkImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        try {
          var k = Math.min(1, 1000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL(/\.jpe?g$/i.test(file.name) ? 'image/jpeg' : 'image/png', 0.86).split(',')[1]);
        } catch (e) { reject(new Error('не удалось обработать картинку ' + file.name)); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('это не картинка: ' + file.name)); };
      img.src = url;
    }).then(function (data) {
      if (data.length > 5 * 1024 * 1024) throw new Error('картинка ' + file.name + ' после обработки тяжелее 4 МБ — возьмите файл поменьше');
      return data;
    });
  }
  async function saveUpload() {
    var box = $('dlg-check'), btn = $('dlg-save');
    if (!upload) return;
    btn.disabled = true;
    try {
      for (var i = 0; i < upload.images.length; i++) {
        box.innerHTML = '<p class="muted">Загружаю картинки: ' + (i + 1) + ' из ' + upload.images.length + '…</p>';
        await sync.uploadImage(upload.images[i].name, await shrinkImage(upload.images[i]));
      }
      box.innerHTML = '<p class="muted">Сохраняю вопросы…</p>';
      await sync.uploadContent(upload.doc);   // вопросы в игре меняются только в этот момент
      dlg.hidden = true;
      await loadContent(true);
      key = ''; await refresh();
    } catch (e) {
      box.innerHTML = '<p class="err">Не получилось: ' + esc(e.message || e) + '. Вопросы в игре не изменились.</p>';
    } finally { btn.disabled = false; }
  }

  var autoClosing = false;
  function tick() {
    var now = Date.now();
    if (state.phase === 'answering' && questions[state.round]) C.drawTimer(state, L.secondsFor(questions[state.round], cfg));
    if (L.isTimeUp(state, now) !== wasUp) { wasUp = !wasUp; key = ''; drawStage(); }
    /* время обсуждения вышло — закрываем обсуждение сами, один раз */
    if (state.phase === 'answering' && !autoClosing && L.isTimeUp(state, now)) {
      autoClosing = true;
      doAct('show').then(function () { autoClosing = false; }, function () { autoClosing = false; });
    }
  }
})();
