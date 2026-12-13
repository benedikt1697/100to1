/* Панель ведущего: запуск раундов, судейство, открытие строк, пропуск и отмена действий */
(async function () {
  'use strict';
  var L = window.L100Logic, C = window.L100, D = window.L100Decor;
  var esc = C.esc, $ = function (id) { return document.getElementById(id); };
  var gate = $('gate'), app = $('app'), stage = $('stage'), teamsBox = $('teams'), dlg = $('dlg'), dlgBody = $('dlg-body');
  var cfg, questions, sync, state = L.normalize(null), teams = [], players = [], key = '', editTeam = -1, wasUp = false;
  var undoStack = [];

  try {
    var c = await C.loadConfig();
    cfg = c.cfg; questions = c.questions;
  } catch (e) { return C.fatal(e.message); }
  sync = C.createSync(cfg);
  D.init();
  try { undoStack = JSON.parse(sessionStorage.getItem('g100.undo') || '[]'); } catch (e) { undoStack = []; }

  // режим firebase: ПИНа в настройках нет, введённый ПИН проверяется по контрольной шифровке в базе-транспорте
  var enc = cfg.mode === 'firebase', hostPin = String(cfg.hostPin || '').trim(), savedHost = '';
  try { savedHost = localStorage.getItem('g100.host') || ''; } catch (e) { /* хранилище недоступно */ }
  $('title').textContent = cfg.title + ' — панель ведущего';
  document.title = cfg.title + ' — панель ведущего';
  function enter() {
    gate.querySelector('form').onsubmit = async function (e) {
      e.preventDefault();
      var typed = $('gate-pin').value.trim(), ok = false;
      if (enc) { try { ok = await sync.unlock(typed); } catch (err) { ok = false; } } else ok = typed === hostPin;
      if (!ok) { $('gate-err').textContent = 'Неверный ПИН'; return; }
      try { localStorage.setItem('g100.host', typed); } catch (err) { /* хранилище недоступно */ }
      start();
    };
    gate.hidden = false;
  }
  // ПИН, введённый в прошлый раз, проверяем снова: его могли сменить
  if (enc && savedHost) sync.unlock(savedHost).then(function (ok) { ok ? start() : enter(); }, enter);
  else if (!enc && savedHost === hostPin && hostPin) start(); else enter();

  async function start() {
    gate.hidden = true; app.hidden = false;
    try { await pull(); } catch (e) { /* ошибку связи покажет опрос ниже */ }
    key = ''; drawStage(); drawTeams(); drawUndo();
    C.loop(refresh, 1000);
    setInterval(tick, 250);
    C.onWake(refresh);
  }

  /* Состояние перечитывается с сервера перед каждым действием: панель, перезагруженная посреди игры,
     не затрёт её устаревшими данными */
  async function pull() { state = L.normalize(await sync.getGame()); }

  async function refresh() {
    var both = await Promise.all([sync.listTeams(), sync.listPlayers()]);
    teams = both[0]; players = both[1];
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
      return '<div class="card"><h2>Лобби</h2><h3>Рассадка по командам</h3>' + (un.length
        ? '<div class="seats">' + un.map(function (p) {
          return '<div class="seat"><span class="sname">' + esc(p.name) + '</span>' + names.map(function (nm, i) {
            return '<button class="chip" data-seat="' + p.id + ':' + (i + 1) + '" title="' + esc(nm) + '">' + C.icon(cfg, i) + '</button>';
          }).join('') + '</div>';
        }).join('') + '</div>'
        : '<p class="ok">Все распределены по командам</p>') +
        '<p class="muted">Пересадить позже — кликом по имени в таблице.</p>' + upnextHTML() +
        '<div class="actions"><button class="btn primary" data-act="start">▶ Начать игру</button></div></div>';
    }
    if (state.phase === 'final') {
      return '<div class="card"><h2>🏆 Игра завершена — итоги у игроков на экранах</h2><div class="actions"><button class="btn danger" data-act="reset">Сбросить и начать заново</button></div></div>';
    }
    var q = questions[state.round], answering = state.phase === 'answering';
    var html = '<div class="card"><div class="phead"><span class="round">' + (answering ? 'Обсуждение · ' : 'Разбор · ') + 'вопрос ' + (state.round + 1) + ' из ' + questions.length +
      '<span class="tag">' + (q.type === 'choice' ? 'выбор из вариантов' : 'свободный ввод') + '</span></span>' +
      (answering ? (L.isTimeUp(state, Date.now()) ? '<span class="timeup">⏰ Время вышло</span>' : C.timerHTML()) : '') + '</div>' +
      '<h2 class="q">' + esc(q.question) + '</h2>';
    if (answering) {
      if (q.type === 'choice') html += '<ol class="options small">' + q.answers.map(function (a) { return '<li>' + esc(a.text) + '</li>'; }).join('') + '</ol>';
      html += '<div class="actions"><button class="btn primary" data-act="show">Показать ответы команд</button><button class="btn" data-act="skip">Пропустить вопрос</button></div>' +
        '<p class="muted">Кто ответил — в таблице ниже; там же можно вписать ответ за команду.</p>';
    } else {
      html += q.answers.map(function (a, k) {
        var open = state.revealed.indexOf(k) >= 0;
        return '<div class="pline' + (open ? ' open' : '') + '" data-reveal="' + k + '"><span class="num">' + (k + 1) + '</span><span class="txt">' + esc(a.text) + '</span>' +
          '<span class="pct">' + a.pct + '%</span>' + (open ? '<span class="ok">открыто</span>' : '<button class="mini">Открыть</button>') + '</div>';
      }).join('');
      var last = L.nextIndex(state, questions.length) < 0;
      html += '<div class="actions">' + (state.revealed.length < q.answers.length ? '<button class="btn" data-act="reveal-all">Открыть все</button>' : '') +
        (last ? '<button class="btn primary" data-act="next">🏆 Показать итоги</button>' : '<button class="btn primary" data-act="next">Следующий вопрос →</button>') + '</div>';
      if (q.type === 'free' && state.credits.some(function (x) { return x == null; })) {
        html += '<p class="note">Свободный ввод: в таблице ниже для каждой команды нажмите цифру строки, совпадающей с её ответом (или «мимо»). Потом открывайте строки — в любом порядке.</p>';
      }
    }
    return html + upnextHTML() + '</div>';
  }

  function drawTeams() {
    var names = C.teamNames(cfg, teams), tot = L.totals(state, questions, names.length);
    var live = state.phase === 'answering' || state.phase === 'results';
    var un = unassigned(), online = players.filter(function (p) { return C.isOnline(p, Date.now()); }).length;
    teamsBox.innerHTML = '<div class="tcap"><span>Команды</span><span class="muted">онлайн: ' + online + ' · вошли в игру: ' + players.length + (un.length ? ' · не распределены: ' + un.length : '') + '</span></div>' +
      '<table class="teams"><thead><tr><th>#</th><th>Команда</th><th>Игроки</th><th>Ответ</th><th>Строка</th><th>Очки</th><th></th></tr></thead><tbody>' +
      names.map(function (nm, i) { return teamRow(nm, i, tot, live); }).join('') + '</tbody></table>';
  }

  function teamRow(nm, i, tot, live) {
    var row = teams.filter(function (t) { return t.id === i + 1; })[0];
    var now = Date.now();
    var who = players.filter(function (p) { return p.team_id === i + 1; }).map(function (p) {
      return '<span class="mem link' + (C.isOnline(p, now) ? '' : ' off') + '" data-player="' + p.id + '" title="Пересадить">' + esc(p.name) + '</span>';
    }).join('') || '<span class="muted">никого</span>';
    var ans = '', judge = '';
    if (state.phase === 'answering') {
      ans = row && row.answer != null && row.answer !== '' ? '<span class="ok">✓ ответил</span>' : '<span class="muted">—</span>';
    } else if (state.phase === 'results') {
      var q = questions[state.round], c = state.credits[i];
      ans = '<b>' + esc(L.answerText(state.answers[i], q)) + '</b>';
      if (q.type === 'choice') {
        judge = Number.isInteger(c) && state.revealed.indexOf(c) >= 0 ? '<span class="ok">+' + q.answers[c].pct + '</span>'
          : (c === -1 ? '<span class="muted">0</span>' : '<span class="muted">' + q.answers[c].pct + '% после открытия строки</span>');
      } else {
        judge = q.answers.map(function (a, k) {
          return '<button class="chip' + (c === k ? ' on' : '') + '" data-judge="' + i + ':' + k + '" title="' + esc(a.text) + '">' + (k + 1) + '</button>';
        }).join('') + '<button class="chip miss' + (c === -1 ? ' on' : '') + '" data-judge="' + i + ':-1">мимо</button>';
      }
    }
    return '<tr><td>' + C.icon(cfg, i) + '</td><td><b>' + esc(nm) + '</b></td><td>' + who + '</td><td>' + ans + '</td><td>' + judge + '</td>' +
      '<td><b>' + tot[i] + '</b></td><td>' + (live ? '<button class="mini" data-edit="' + i + '">✎ вписать</button>' : '') + '</td></tr>';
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
    L.startRound(state, n, Date.now(), L.secondsFor(questions[n], cfg));
  }

  async function doAct(act, arg) {
    var label = '', snap;
    try {
      if (act === 'reset') {
        if (!window.confirm('Сбросить игру? Очки, ответы и список игроков обнулятся.')) return;
        state = L.normalize(null); undoStack = []; cleared = null; saveUndo();
        await sync.reset(cfg.teamCount, C.teamNames(cfg, []));
      } else {
        await pull();
        snap = JSON.stringify(state);
        if (act === 'start') {
          state.history = []; state.skipped = [];   // «Начать игру» в лобби — всегда с чистого счёта
          var first = L.nextIndex(state, questions.length);
          await sync.clearAnswers();
          if (first < 0) state.phase = 'final'; else L.startRound(state, first, Date.now(), L.secondsFor(questions[first], cfg));
          label = 'начало игры';
        } else if (act === 'show') {
          L.closeRound(state, (await sync.listTeams()).map(function (t) { return t.answer; }), questions[state.round]);
          label = 'показ ответов';
        } else if (act === 'reveal') {
          L.reveal(state, arg);
          label = 'открытие строки ' + (arg + 1);
        } else if (act === 'reveal-all') {
          for (var k = 0; k < questions[state.round].answers.length; k++) L.reveal(state, k);
          label = 'открыть все';
        } else if (act === 'next') {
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
    // страница игры лежит рядом с панелью: сайт может жить не в корне адреса (например, имя.github.io/100to1/)
    var text = '🎮 Игра «' + cfg.title + '»: ' + location.href.replace(/panel\.html.*$/, '') + ' — ПИН: ' + sync.getPin();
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
    if (!chip) return;
    try {
      var p = chip.dataset.judge.split(':');
      await pull();
      var snap = JSON.stringify(state);
      L.judge(state, +p[0], +p[1]);
      await sync.setGame(state);
      pushUndo('судейство', snap);
      key = ''; await refresh();
    } catch (err) { C.setErr('Не получилось: ' + (err.message || err)); }
  });

  /* Рассадка: клик по имени игрока открывает диалог, кнопки с data-seat сажают сразу (в лобби и в диалоге) */
  function openSeat(pid) {
    var p = players.filter(function (x) { return x.id === pid; })[0];
    if (!p) return;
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
    editTeam = i;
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

  function tick() {
    var now = Date.now();
    if (state.phase === 'answering') C.drawTimer(state, L.secondsFor(questions[state.round], cfg));
    if (L.isTimeUp(state, now) !== wasUp) { wasUp = !wasUp; key = ''; drawStage(); }
  }
})();
