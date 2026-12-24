/* Страница игрока: весь игровой экран — общее видно всем, командное только своей команде */
(async function () {
  'use strict';
  var L = window.L100Logic, C = window.L100, A = window.L100Audio, D = window.L100Decor;
  var esc = C.esc, app = document.getElementById('app'), hint = document.getElementById('soundhint');
  var cfg, questions, sync, rounds = [], me = null;
  var state = L.normalize(null), teams = [], players = [], prev = null, key = '';
  var joinErr = '', joinDraft = { name: '', pin: '' }, nameDraft = '', freeDraft = '', editingRound = -1, editingName = false, joining = false;
  var wasUp = false, tickSec = -1, tickN = 0, teamsDirty = true, playersDirty = true, scoredRound = -2;
  var freshLines = [], freshCards = [], freshMiss = false;
  var contentVersion = -1;   // номер версии вопросов, которую страница уже получила

  try {
    var c = await C.loadConfig();
    cfg = c.cfg; questions = c.questions; rounds = c.rounds || [];
  } catch (e) { return C.fatal(e.message); }
  sync = C.createSync(cfg);
  document.title = cfg.title;
  me = loadMe();
  /* Вход сохраняется в браузере: после перезагрузки страницы сохранённый ПИН проверяем до первого опроса.
     «Неверный ПИН» (его могли сменить) возвращает на форму входа, сбой связи — нет: её покажет плашка */
  if (me && cfg.mode !== 'local') {
    sync.setPlayerId(me.id);
    var restored = await sync.unlock(me.pin || '').then(function () { return true; }, function (e) { return e.status !== 401; });
    if (!restored) me = null;
    if (me) await loadContent().catch(function () {});
  }
  A.setPlaylist(cfg.music, cfg.finalMusic);
  D.init();
  /* Громкость по умолчанию — треть; кто уже заходил, тоже начинает с неё (ключ хранения новый) */
  /* Громкость по умолчанию — 10% (с кривой это совсем негромко); ключ хранения новый */
  try { A.setVolume((localStorage.getItem('g100.vol.v2') || 10) / 100); } catch (e) { A.setVolume(.1); }

  /* Браузер даёт звук только после первого клика — подсказываем, если его ещё не было */
  setTimeout(function () { hint.hidden = A.unlocked() || !cfg.music.length; }, 1500);
  A.onUnlock(function () { hint.hidden = true; });
  document.addEventListener('pointerdown', function () { A.unlock(); });
  document.addEventListener('keydown', function () { A.unlock(); });

  /* Личность игрока: в sessionStorage — чтобы в локальном режиме каждая вкладка была отдельным игроком.
     В онлайн-игре дублируем в localStorage, чтобы после открытия ссылки в новой вкладке не входить заново */
  function loadMe() {
    try { return JSON.parse(sessionStorage.getItem('g100.me') || (cfg.mode !== 'local' && localStorage.getItem('g100.me')) || 'null'); } catch (e) { return null; }
  }
  function saveMe() {
    var s = JSON.stringify(me);
    try { sessionStorage.setItem('g100.me', s); if (cfg.mode !== 'local') localStorage.setItem('g100.me', s); } catch (e) { /* хранилище недоступно */ }
  }
  function myTeam() { for (var i = 0; i < teams.length; i++) if (teams[i].id === me.team) return teams[i]; return null; }
  function bump() { teamsDirty = true; playersDirty = true; }

  /* Вопросы и настройки игра получает с сервера; если ведущий заменил вопросы — подхватывает новые */
  async function loadContent(force) {
    if (cfg.mode !== 'server' || (!force && sync.contentVersion() === contentVersion)) return;
    var c = await sync.getContent();
    questions = C.applyQuestions(cfg, c.questions, c.settings);
    contentVersion = c.version; key = '';
    if (state.phase === 'answering' || state.phase === 'results') preload(questions[state.round]);
  }

  /* Картинки вопроса грузим в начале раунда: к показу они уже в кэше экрана */
  function preload(q) { if (q) C.imagesOf(q).forEach(function (n) { var i = new Image(); i.src = C.imageUrl(n); }); }

  /* Картинки к вариантам — только миниатюры в строках: полные мемы на весь экран убраны, чтобы не тормозили игру */

  /* Одновременные обновления (опрос и «проснувшаяся» вкладка) не должны входить в игру дважды: пока одно идёт, другое пропускается.
     Без ПИНА читать сервер нечего — ждём входа */
  var refreshing = false;
  async function refresh() {
    if (refreshing || sync.locked()) return;
    refreshing = true;
    try {
      /* во время обсуждения список игроков нужен тоже: рядом с вариантами видны голоса соседей по команде */
      var withPlayers = true;   // список игроков нужен во всех фазах: голоса в обсуждении и пересадка в любой момент
      var r = await Promise.all([sync.getGame(), teamsDirty ? sync.listTeams() : null, withPlayers && playersDirty ? sync.listPlayers() : null]);
      state = L.normalize(r[0]);
      if (state.teamCount && state.teamCount !== cfg.teamCount) cfg.teamCount = state.teamCount;   // ведущий поменял число команд
      // сброс игры выдаёт новую сессию — игроки со старой разлогиниваются на форму входа
      if (me && state.sessionId && me.sessionId !== state.sessionId) {
        me = null;
        try { sessionStorage.removeItem('g100.me'); localStorage.removeItem('g100.me'); } catch (e) {}
      }
      await loadContent();
      if (r[1]) { teams = r[1]; teamsDirty = false; }
      if (me && me.team > cfg.teamCount) { me.team = 0; saveMe(); }
      if (r[2]) { players = r[2]; playersDirty = false; }
      if (me) {
        // игру сбросили — запись игрока стёрлась, заходим заново (снова без команды).
        // Только по свежему списку (r[2]): по устаревшему кэшу после сброса решаем «перевойти» и плодим дубли
        if (r[2] && !players.some(function (p) { return p.id === me.id; })) {
          me.id = (await sync.join(me.name, 0)).id; saveMe();
          players = await sync.listPlayers(); playersDirty = false;
        }
        // ведущий посадил или пересадил игрока — подтягиваем его команду в любой момент игры
        var row = players.filter(function (p) { return p.id === me.id; })[0];
        if (row && (row.team_id || 0) !== me.team) { me.team = row.team_id || 0; saveMe(); teamsDirty = true; }
      }
      computeFresh();
      draw();
      effects();
    } finally { refreshing = false; }
  }

  /* Что изменилось с прошлого опроса: для анимаций и звуков */
  function hit(st, i) { var c = st.credits[i]; return Number.isInteger(c) && st.revealed.indexOf(c) >= 0; }
  function computeFresh() {
    freshLines = []; freshCards = []; freshMiss = false;
    if (!prev || state.phase !== 'results' || prev.phase !== 'results' || prev.round !== state.round) return;
    state.revealed.forEach(function (k) { if (prev.revealed.indexOf(k) < 0) freshLines.push(k); });
    for (var i = 0; i < state.credits.length; i++) if (!hit(prev, i) && hit(state, i)) freshCards.push(i);
    var my = me && me.team ? me.team - 1 : -1;
    freshMiss = my >= 0 && ((prev.credits[my] == null && state.credits[my] === -1) || (prev.misses.indexOf(my) < 0 && state.misses.indexOf(my) >= 0));
  }

  function effects() {
    var my = me && me.team ? me.team - 1 : -1;
    if (prev && prev.phase !== state.phase) {
      if (state.phase === 'answering') { A.sfx.start(); preload(questions[state.round]); }
      else if (state.phase === 'results') A.sfx.show();
      else if (state.phase === 'final') { A.sfx.fanfare(); D.celebrate(); }
      if (state.phase !== 'final') D.calm();
      if (state.phase !== 'scores') scoredRound = -2;   // возврат к таблице очков того же вопроса снова её оживит
    }
    // после вопроса у игроков большая таблица очков: строки оживают один раз за показ
    if (state.phase === 'scores' && scoredRound !== state.round) { scoredRound = state.round; scoreAnim(); }
    if (prev && state.phase === 'results') {
      var q = questions[state.round];
      var maxPts = q ? Math.max.apply(null, q.answers.map(function (a) { return a.pts || 0; })) : 0;
      freshLines.forEach(function (k) {
        var isTop = q && q.answers[k] && q.answers[k].pts === maxPts;
        if (isTop) A.sfx.fanfare();   // самая «дорогая» строка — фанфара у всех
        if (my >= 0 && state.credits[my] === k) { A.sfx.win(); D.firework(); } else if (!isTop) A.sfx.ding();
      });
      if (freshMiss) A.sfx.gong();
    }
    // музыка: в обсуждении — тихо, на итогах — праздничная
    A.setMode(state.music ? (state.phase === 'final' ? 'final' : 'bg') : 'off', state.phase === 'final' ? 1 : state.phase === 'answering' ? .25 : .6);
    prev = JSON.parse(JSON.stringify(state));
  }

  /* Перерисовка только когда данные изменились — иначе опрос стирал бы то, что игрок печатает */
  function draw(force) {
    // вопросы ещё не получены с сервера — раунд рисовать нечем, перерисуем, когда придут
    if (me && me.team && (state.phase === 'answering' || state.phase === 'results' || state.phase === 'roundintro') && !questions[state.round]) return;
    var names = C.teamNames(cfg, teams), now = Date.now(), up = L.isTimeUp(state, now);
    var withPlayers = true;   // см. refresh: игроки нужны во всех фазах
    // голоса своей команды входят в ключ: чужой голос рядом с вариантом должен появиться без ожидания иного повода
    var votes = me && me.team && state.phase === 'answering' ? players.filter(function (p) { return p.team_id === me.team; }).map(function (p) {
      return p.id + (p.vote ? ':' + p.vote.r + '.' + p.vote.a : '');
    }).sort().join(',') : '';
    var k = me
      ? [JSON.stringify(state), JSON.stringify(myTeam()), names.join('|'), up ? 'up' : '', me.team, editingRound, editingName, freshLines.join(), freshCards.join(), freshMiss, votes,
         // список отсортирован по времени захода и меняет порядок при каждом «я на связи» — сортируем, чтобы страница не перерисовывалась без причины
         withPlayers ? players.map(function (p) { return p.id + ':' + p.team_id + ':' + (C.isOnline(p, now) ? 1 : 0); }).sort().join(',') : ''].join('|')
      : ['join', names.join('|'), joinErr, state.music].join('|');
    if (!force && k === key) return;
    key = k;
    document.body.classList.toggle('welcome', state.phase === 'lobby');
    app.innerHTML = !me ? viewJoin() : !me.team ? viewWaiting() : state.phase === 'lobby' ? viewLobby(names)
      : state.phase === 'rules' ? viewRules(names) : state.phase === 'teams' ? viewTeams(names)
      : state.phase === 'roundintro' ? viewIntro()
      : state.phase === 'answering' ? viewAnswering(names) : state.phase === 'results' ? viewResults(names)
      : state.phase === 'scores' ? viewScores(names) : viewFinal(names);
    bind();
    D.fit();   // ёлки внизу уменьшаются, если им не хватает места до края экрана
    freshLines.forEach(function (k) { D.pop('.line[data-k="' + k + '"]'); });
    if (freshMiss) { var card = app.querySelector('.tcard[data-team="' + (me.team - 1) + '"]'); if (card) card.classList.add('shake'); }
  }

  /* Метаданные тематического раунда для индекса вопроса (или null, если файл вопросов без раундов) */
  function roundMeta(idx) {
    for (var i = 0; i < rounds.length; i++) {
      var r = rounds[i];
      if (idx >= r.start && idx < r.start + r.count) return { n: i + 1, title: r.title };
    }
    return null;
  }
  function roundLabel() {
    var m = roundMeta(state.round);
    return m ? 'Раунд ' + m.n + ' · ' + m.title : 'Раунд ' + (state.round + 1) + ' из ' + questions.length;
  }
  function volHTML() {
    var v = Math.round(A.getVolume() * 100);
    return '<label class="vol" title="Громкость музыки и звуков">' + (v ? '🔊' : '🔇') + '<input id="vol" type="range" min="0" max="100" value="' + v + '"></label>';
  }
  /* детерминированный порядок отображения: стабилен в течение всего вопроса (seed от дедлайна) */
  function st_deadline(state) { return state.deadline || (state.round + 1) * 1000; }
  function shuffleOrder(count, seed) {
    var idx = [];
    for (var i = 0; i < count; i++) idx.push(i);
    return idx.sort(function (a, b) {
      return (Math.sin((a + 1) * 12.9898 + seed * 78.233) * 43758.5453 % 1) - (Math.sin((b + 1) * 12.9898 + seed * 78.233) * 43758.5453 % 1);
    });
  }

  function topHTML(tag, names, withTimer) {
    var m = roundMeta(state.round), pos = m ? '<span class="tag">вопрос ' + (state.round + 1) + ' из ' + questions.length + '</span>' : '';
    return '<div class="top"><span class="round">' + roundLabel() + '<span class="tag">' + tag + '</span>' + pos + '</span><span class="grow"></span>' +
      (me.team ? '<span class="team-pill">' + C.icon(cfg, me.team - 1) + ' ' + esc(names[me.team - 1]) + '</span>' : '') + volHTML() + (withTimer ? C.timerHTML() : '') + '</div>';
  }
  var lobbyTop = '<div class="top"><span class="grow"></span>' + volHTML() + '</div>';
  var emblem = '<div class="logo" aria-hidden="true">❄</div>';   // эмблема над заголовком, рисуется кодом

  function viewJoin() {
    return lobbyTop + '<div class="wrap center">' + emblem + '<h1 class="title">' + esc(cfg.title) + '</h1>' +
      '<form id="join" class="card joincard">' + (joinErr ? '<p class="err">' + esc(joinErr) + '</p>' : '') +
      '<label>Ваше имя<input name="name" maxlength="30" required autocomplete="off" placeholder="Как зовут коллеги"></label>' +
      '<label>ПИН<input name="pin" maxlength="30" required autocomplete="off" placeholder="Скажет ведущий"></label>' +
      '<button class="btn primary" type="submit">Войти в игру</button></form></div>' + D.forest();
  }

  function viewWaiting() {
    return lobbyTop + '<div class="wrap center">' + emblem + '<h1 class="title">' + esc(cfg.title) + '</h1>' +
      '<div class="card joincard"><div class="mebar"><span class="meteam">' + esc(me.name) + ', вы в списке игры</span></div>' +
      '<p class="waiting">Ждём остальных участников — скоро начнём</p><p class="muted small"><a href="#" id="quit">Это не я — выйти</a></p></div></div>' + D.forest();
  }

  function viewLobby(names) {
    var now = Date.now();
    return lobbyTop + '<div class="wrap">' + emblem + '<h1 class="title md">' + esc(cfg.title) + '</h1>' + myTeamCard(names) +
      '<p class="waiting">Ждём начала игры — оставьте вкладку открытой</p>' + lobbyCards(names, now) + '</div>' + D.forest();
  }

  /* Карточки команд с составом — общий кусок лобби и экрана «Составы» */
  function lobbyCards(names, now) {
    return '<div class="tcards" style="--n:' + names.length + '">' + names.map(function (nm, i) {
      var members = players.filter(function (p) { return p.team_id === i + 1; });
      return '<div class="tcard' + (me && i === me.team - 1 ? ' mine' : '') + '"><div class="tname">' + C.icon(cfg, i) + ' ' + esc(nm) + '</div><div class="members">' +
        (members.map(function (p) { return '<span class="mem' + (C.isOnline(p, now) ? '' : ' off') + '">' + esc(p.name) + '</span>'; }).join('') || '<span class="muted">пока никого</span>') +
        '</div></div>';
    }).join('') + '</div>';
  }

  /* Название команды: пока не придумали — форма, после сохранения — подтверждение вместо пустого поля,
     чтобы было видно, что название принято */
  function namingHTML(names) {
    var i = me.team - 1, custom = names[i] !== C.defaultTeamName(i) && names[i] !== (cfg.teamNames || [])[i];
    if (custom && !editingName) return '<p class="named">✅ Название принято: <b>«' + esc(names[i]) + '»</b></p><button class="btn" id="rename-edit">✎ Изменить название</button>';
    return '<p class="naming">🎄 <b>' + (custom ? 'Новое название команды' : 'Придумайте название команды!') + '</b></p>' +
      '<form id="rename" class="rowform"><input name="name" maxlength="30" autocomplete="off" placeholder="Название команды"><button class="btn">Сохранить</button></form>';
  }
  function myTeamCard(names) {
    return '<div class="card myteam"><div class="mebar"><span class="meteam">' + C.icon(cfg, me.team - 1) + ' Вы в команде «' + esc(names[me.team - 1]) + '»</span><span class="muted">' + esc(me.name) + '</span></div>' +
      namingHTML(names) + '</div>';
  }

  function viewRules(names) {
    return lobbyTop + '<div class="wrap center">' + emblem + '<h1 class="title md">Правила игры</h1>' +
      '<div class="card rules"><p class="rule">На табло — самые популярные у россиян ответы, по данным поисковиков. Чем популярнее ответ, тем больше за него очков.</p>' +
      '<p class="rule">Каждый игрок голосует за один из вариантов. Ответ команды — тот, за который проголосовало большинство.</p>' +
      '<p class="rule">Обычно выигрывает самый популярный ответ. В вопросах с пометкой «Наоборот» — самый непопулярный: там очки достаются за редкость.</p>' +
      '<p class="rule">Победитель — по сумме очков за все раунды.</p></div>' +
      myTeamCard(names) +
      '<p class="waiting">Ждём ведущего — оставьте вкладку открытой</p></div>' + D.forest();
  }

  function viewTeams(names) {
    return lobbyTop + '<div class="wrap center">' + emblem + '<h1 class="title md">Составы команд</h1>' +
      lobbyCards(names, Date.now()) +
      '<p class="waiting">Ждём ведущего — скоро первый вопрос</p></div>' + D.forest();
  }

  function viewIntro() {
    var m = roundMeta(state.round) || { n: '', title: cfg.title };
    return lobbyTop + '<div class="wrap center">' + emblem +
      '<p class="roundbig">Раунд ' + m.n + '</p>' +
      '<h1 class="title md">' + esc(m.title) + '</h1>' +
      '<p class="waiting">Ждём ведущего — оставьте вкладку открытой</p></div>' + D.forest();
  }

  function viewAnswering(names) {
    var q = questions[state.round], cur = myTeam() ? myTeam().answer : null, locked = L.isTimeUp(state, Date.now());
    var html = '<div class="wrap">' + topHTML(q.type === 'choice' ? 'выбор из вариантов' : 'свободный ввод', names, true) + '<h1 class="q">' + esc(q.question) + '</h1>' +
      (q.rare ? '<p class="rare">🔄 Наоборот! Очки — за самый <b>редкий</b> ответ</p>' : '');
    var side = '';
    if (q.type === 'choice') {
      // голосование: рядом с каждым вариантом вся команда видит, кто его выбрал; ответ команды — вариант большинства.
      // cur задан, только если ведущий вписал ответ за команду вручную — тогда он важнее голосов
      var voted = function (p) { return p.vote && p.vote.r === state.round && Number.isInteger(p.vote.a); };
      var mates = players.filter(function (p) { return p.team_id === me.team; });
      var mine = players.filter(function (p) { return p.id === me.id; })[0];
      var myVote = mine && voted(mine) ? mine.vote.a : null;
      var tally = L.voteTally(mates.filter(voted).map(function (p) { return p.vote; }), q.answers.length);
      var forced = cur != null && q.answers[cur] != null, answerText = q.answers[forced ? cur : tally.winner];
      /* варианты при голосовании перемешаны (детерминированно по вопросу), при разборе — по порядку */
      var seed = st_deadline(state);
      var order = shuffleOrder(q.answers.length, seed);
      side += '<div class="choices">' + order.map(function (orig) {
        var a = q.answers[orig], i = orig;
        var on = myVote === i, who = mates.filter(function (p) { return voted(p) && p.vote.a === i; });
        return '<button class="choice' + (!forced && tally.winner === i ? ' lead' : '') + (on ? ' on' : '') + '" data-a="' + i + '"' + (locked ? ' disabled' : '') + '><span class="ctext">' + esc(a.text) + '</span>' + C.imageHTML(a.image, 'cimg') +
          (who.length ? '<span class="voters">' + who.map(function (p) { return p.id === me.id ? '<b>' + esc(p.name) + '</b>' : esc(p.name); }).join(', ') + '</span>' : '') +
          (on ? '<span class="tick">✓</span>' : '') + '</button>';
      }).join('') + '</div>';
      var lead = answerText ? '«' + esc(answerText.text) + '»' : '';
      side += locked ? (answerText ? '<p class="hint">⏰ Время вышло. Ответ команды: <b>' + lead + '</b></p>' : '<p class="hint">⏰ Время вышло — команда не успела выбрать ответ</p>')
        : forced ? '<p class="hint">Ответ команды вписан ведущим: <b>' + lead + '</b></p>'
        : tally.tie ? '<p class="hint tie">⚡ Голоса разделились! Сейчас засчитается <b>' + lead + '</b> — этот вариант выбрали первым. Ваш голос может всё решить</p>'
        : !answerText ? '<p class="hint">Выберите один вариант — ответ команды определится по большинству голосов</p>'
        : '<p class="hint' + (myVote != null ? ' ok' : '') + '">' + (myVote != null ? '✓ Ваш голос принят. ' : '') + 'Ответ команды: <b>' + lead + '</b> (' + tally.votes + ' из ' + mates.length + ')' +
          (myVote != null ? ' — можно изменить до конца времени' : ' — вы ещё не голосовали') + '</p>';
    } else if (cur && editingRound !== state.round) {
      side += '<p class="accepted">✅ Ответ принят: <b>«' + esc(cur) + '»</b></p>' + (locked ? '' : '<button class="btn" id="edit">Изменить ответ</button>');
    } else {
      side += '<form id="free" class="rowform"><input name="text" maxlength="60" autocomplete="off" placeholder="' + esc(q.placeholder || 'Напишите ответ команды') + '"' + (locked ? ' disabled' : '') + '>' +
        '<button class="btn primary" type="submit"' + (locked ? ' disabled' : '') + '>Ответить</button></form>';
    }
    if (q.type === 'free') side += '<p class="hint">Ответ видит только ваша команда — на табло он появится, когда ведущий откроет совпавшую строку</p>';
    // с картинкой к вопросу варианты стоят справа от неё: по высоте экран ничего не тесняет
    html += q.image ? '<div class="qsplit">' + C.imageHTML(q.image, 'qimg') + '<div class="qside">' + side + '</div></div>' : side;
    return html + '</div>' + C.scoreHTML(L.totals(state, questions, names.length), names, cfg, me.team - 1);
  }

  function viewResults(names) {
    var q = questions[state.round];
    return '<div class="wrap">' + topHTML('голоса команд', names, false) + '<h1 class="q small">' + esc(q.question) + '</h1>' +
      (q.rare ? '<p class="rare">🔄 Наоборот! Победил самый редкий ответ</p>' : '') +
      C.imageHTML(q.image, 'qimg small') +
      C.teamCards(state, q, names, cfg, me.team - 1, freshCards) + C.linesHTML(state, q, freshLines) + '</div>' +
      C.scoreHTML(L.totals(state, questions, names.length), names, cfg, me.team - 1);
  }

  /* После вопроса — большая таблица очков: сколько было, сколько прибавилось за вопрос, сколько стало */
  function viewScores(names) {
    var tot = L.totals(state, questions, names.length), delta = L.lastDelta(state, questions, names.length), m = roundMeta(state.round);
    var order = names.map(function (_, i) { return i; }).sort(function (a, b) { return tot[b] - tot[a] || a - b; });
    var cols = function (a, b, c, zero) { return '<span class="bold">' + a + '</span><span class="bplus show' + (zero ? ' zero' : '') + '">' + b + '</span><span class="bnew">' + c + '</span>'; };
    return '<div class="wrap center">' + (m ? '<p class="roundbig">Раунд ' + m.n + '</p>' : '') + '<h1 class="title md">Счёт после вопроса ' + (state.round + 1) + '</h1>' +
      (m ? '<p class="sub muted">' + esc(m.title) + '</p>' : '') +
      '<div class="bscore"><div class="brow bcap"><span class="place"></span><span></span><span class="bname"></span>' + cols('было', 'за вопрос', 'стало') + '</div>' +
      order.map(function (i, place) {
        return '<div class="brow' + (place === 0 && tot[i] > 0 ? ' lead' : '') + (i === me.team - 1 ? ' mine' : '') + '" data-team="' + i + '" data-old="' + (tot[i] - delta[i]) + '"><span class="place">' + (place + 1) + '</span><span>' + C.icon(cfg, i) + '</span>' +
          '<span class="bname">' + esc(names[i]) + '</span>' + cols(tot[i] - delta[i], '+' + delta[i], tot[i], !delta[i]) + '</div>';
      }).join('') + '</div></div>';
  }

  /* Строки таблицы оживают снизу вверх, от последнего места к первому: появляется «+N», и счётчик дорастает
     от старых очков к новым */
  function scoreAnim() {
    var names = C.teamNames(cfg, teams), delta = L.lastDelta(state, questions, names.length);
    Array.prototype.slice.call(app.querySelectorAll('.brow:not(.bcap)')).reverse().forEach(function (r, k) {
      var i = +r.dataset.team, from = +r.dataset.old, num = r.querySelector('.bnew');
      r.querySelector('.bplus').classList.remove('show');
      num.textContent = from;
      setTimeout(function () {
        if (!r.isConnected) return;
        r.querySelector('.bplus').classList.add('show');
        if (!delta[i]) return;
        A.sfx[i === me.team - 1 ? 'win' : 'count']();
        if (i === me.team - 1) D.pop(r.querySelector('.bplus'));
        var t0 = performance.now();
        (function step(now) {
          if (!r.isConnected) return;
          var p = Math.min(1, (now - t0) / 700);
          num.textContent = from + Math.round(delta[i] * p);
          if (p < 1) requestAnimationFrame(step);
        })(t0);
      }, 600 + k * 450);
    });
  }

  function viewFinal(names) {
    return '<div class="wrap center">' + emblem + '<h1 class="title">Итоги игры</h1>' +
      '<div class="finalrow">' + D.tree(15) + C.podiumHTML(L.totals(state, questions, names.length), names, cfg, me.team - 1) + D.tree(15) + '</div></div>';
  }

  function bind() {
    var fail = function (e) { C.setErr('Не получилось: ' + (e.message || e)); };
    var vol = document.getElementById('vol');
    if (vol) vol.oninput = function () {
      A.setVolume(this.value / 100);
      try { localStorage.setItem('g100.vol.v2', this.value); } catch (e) { /* хранилище недоступно — громкость не запомнится */ }
      this.parentNode.firstChild.nodeValue = this.value === '0' ? '🔇' : '🔊';
    };
    var join = document.getElementById('join');
    if (join) {
      // набранное переживает перерисовку (например, после «Неверный ПИН»)
      join.elements.name.value = joinDraft.name;
      join.elements.pin.value = joinDraft.pin;
      join.elements.name.oninput = function () { joinDraft.name = this.value; };
      join.elements.pin.oninput = function () { joinDraft.pin = this.value; };
      join.onsubmit = async function (e) {
        e.preventDefault();
        if (joining) return;   // повторные «Войти», пока первый запрос ещё идёт, не создают дубли игрока
        joining = true;
        var btn = join.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Входим…'; }
        try {
          var name = join.elements.name.value.trim().slice(0, 30) || 'Игрок';
          var typed = join.elements.pin.value.trim(), ok = false;
          try { ok = await sync.unlock(typed); } catch (err) { return fail(err); }
          if (!ok) { joinErr = 'Неверный ПИН — спросите ведущего'; return draw(true); }
          try {
            var row = await sync.join(name, 0);   // команду назначит ведущий
            me = { id: row.id, name: name, team: row.team_id || 0, sessionId: state.sessionId || 0 };
            if (cfg.mode !== 'local') { me.pin = typed; sync.setPlayerId(me.id); }   // по ПИНу вход возобновится после перезагрузки
            saveMe();
            joinErr = ''; joinDraft = { name: '', pin: '' };
            await loadContent(true);
            bump(); await refresh();
          } catch (err) { fail(err); }
        } finally { joining = false; if (btn) { btn.disabled = false; btn.textContent = 'Войти в игру'; } }
      };
    }
    var quit = document.getElementById('quit');
    if (quit) quit.onclick = function (e) {
      e.preventDefault();
      me = null;
      try { sessionStorage.removeItem('g100.me'); localStorage.removeItem('g100.me'); } catch (err) { /* хранилище недоступно */ }
      sync.setPlayerId('');
      key = ''; draw();
    };
    var renEdit = document.getElementById('rename-edit');
    if (renEdit) renEdit.onclick = function () { editingName = true; nameDraft = ''; key = ''; draw(); };
    var ren = document.getElementById('rename');
    if (ren) {
      ren.elements.name.value = nameDraft;
      ren.elements.name.oninput = function () { nameDraft = this.value; };
      ren.onsubmit = async function (e) {
        e.preventDefault();
        try { await sync.setTeam(me.team, { name: nameDraft.trim().slice(0, 30) || C.defaultTeamName(me.team - 1) }); nameDraft = ''; editingName = false; bump(); await refresh(); } catch (err) { fail(err); }
      };
    }
    var edit = document.getElementById('edit');
    if (edit) edit.onclick = function () { editingRound = state.round; freeDraft = ''; key = ''; draw(); };
    var free = document.getElementById('free');
    if (free) {
      free.elements.text.value = freeDraft;
      free.elements.text.oninput = function () { freeDraft = this.value; };
      free.onsubmit = async function (e) {
        e.preventDefault();
        var v = free.elements.text.value.trim().slice(0, 60);
        if (!v) return;
        try { await sync.setTeam(me.team, { answer: v }); editingRound = -1; freeDraft = ''; bump(); await refresh(); } catch (err) { fail(err); }
      };
    }
    // голос: свой выбор показываем сразу, не дожидаясь ответа базы; соседям по команде он придёт со следующим опросом
    Array.prototype.forEach.call(app.querySelectorAll('.choice'), function (b) {
      b.onclick = async function () {
        var vote = { r: state.round, a: +b.dataset.a, t: Date.now() }, own = players.filter(function (p) { return p.id === me.id; })[0];
        if (own) own.vote = vote; else players.push({ id: me.id, name: me.name, team_id: me.team, vote: vote });
        key = ''; draw();
        try { await sync.setPlayer(me.id, { vote: vote }); } catch (err) { fail(err); }
        playersDirty = true; await refresh();
      };
    });
  }

  function tick() {
    var now = Date.now();
    if (state.phase !== 'answering' || !questions[state.round]) { wasUp = false; return; }
    var left = C.drawTimer(state, L.secondsFor(questions[state.round], cfg)), up = left <= 0;
    // последние десять секунд — отсчёт пиканием: негромко, а на последних трёх — звонче
    if (!up && left <= 10000 && Math.ceil(left / 1000) !== tickSec) { tickSec = Math.ceil(left / 1000); A.sfx.beep(tickSec <= 3); }
    if (up !== wasUp) { wasUp = up; if (up) A.sfx.timeup(); key = ''; draw(); }
  }

  /* «Сердцебиение»: по нему панель ведущего видит, кто сейчас на связи */
  function heartbeat() { if (me && me.id && !document.hidden) sync.touch(me.id).catch(function () {}); }

  draw();
  C.loop(function () {
    tickN++;
    if (tickN % 4 === 0) teamsDirty = true;
    if (tickN % 3 === 0) playersDirty = true;
    return refresh();
  }, 600);
  setInterval(tick, 200);
  setInterval(heartbeat, 15000);
  setInterval(function () { if (state.phase === 'final') D.firework(); }, 2400);
  C.onWake(function () { heartbeat(); bump(); return refresh(); });
  // высота экрана или шрифт заголовка изменились — ёлки внизу подгоняются заново
  var fitTimer;
  window.addEventListener('resize', function () { clearTimeout(fitTimer); fitTimer = setTimeout(function () { D.fit(); }, 150); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { D.fit(); });
})();
