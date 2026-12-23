/* Экран ведущего-шоумена (Иры): только просмотр — правила, вопрос, варианты с очками,
   счёт голосов по командам, счёт игры. Никаких кнопок управления нет и не нужно */
(async function () {
  'use strict';
  var L = window.L100Logic, C = window.L100;
  var esc = C.esc, app = document.getElementById('app');
  var cfg, questions, sync, rounds = [];
  var session = sessionStorage.getItem('cohost.ok') === '1';
  var key = '', errN = 0;

  try {
    var c = await C.loadConfig();
    cfg = c.cfg; questions = c.questions; rounds = c.rounds;
  } catch (e) { return C.fatal(e.message); }
  sync = C.createSync(cfg);
  document.title = cfg.title + ' — экран шоумена';

  function roundMeta(idx) {
    for (var i = 0; i < rounds.length; i++) {
      var r = rounds[i];
      if (idx >= r.start && idx < r.start + r.count) return { n: i + 1, title: r.title };
    }
    return null;
  }

  function viewGate(err) {
    app.innerHTML = '<div class="wrap center">' +
      '<h1 class="title md">Экран шоумена</h1>' +
      '<form id="gate" class="card joincard">' + (err ? '<p class="err">' + esc(err) + '</p>' : '') +
      '<label>Пин шоумена<input name="pin" maxlength="30" required autocomplete="off" placeholder="Скажет технарь"></label>' +
      '<button class="btn primary" type="submit">Войти</button></form></div>';
    var form = document.getElementById('gate');
    form.onsubmit = async function (e) {
      e.preventDefault();
      var ok = false;
      try { ok = await sync.unlockView(form.elements.pin.value.trim()); } catch (err2) { return pErr('Нет связи — попробуйте ещё раз'); }
      if (!ok) return pErr('Неверный пин');
      sessionStorage.setItem('cohost.ok', '1');
      session = true;
      key = '';
    };
    function pErr(msg) {
      var old = document.getElementById('gerr');
      if (old) old.remove();
      var el = document.createElement('p');
      el.id = 'gerr'; el.className = 'err'; el.textContent = msg;
      form.insertBefore(el, form.firstChild);
    }
  }

  function nextScreenHTML(state, questions2) {
    var txt = '';
    if (state.phase === 'lobby') txt = 'правила игры';
    else if (state.phase === 'rules') txt = 'составы команд';
    else if (state.phase === 'teams') txt = 'заставка раунда';
    else if (state.phase === 'roundintro') txt = 'вопрос';
    else if (state.phase === 'answering') txt = 'разбор ответов';
    else if (state.phase === 'results') txt = L.nextIndex(state, questions2.length) < 0 ? 'итоги игры' : 'счёт после вопроса';
    else if (state.phase === 'scores') txt = L.nextIndex(state, questions2.length) < 0 ? 'итоги игры' : (function () {
      var n = L.nextIndex(state, questions2.length);
      var m = typeof roundMeta === 'function' ? roundMeta(n) : null;
      return m ? 'заставка раунда' : 'вопрос';
    })();
    else return '';
    return '<span class="tag">дальше: ' + txt + '</span>';
  }

  function topHTML(state, now) {
    var answering = state.phase === 'answering';
    var head = state.phase === 'final' ? '<span class="round">🏆 Финал</span>' : state.phase === 'scores'
      ? '<span class="round">📋 Счёт после вопроса ' + (state.round + 1) + '</span>'
      : (function () {
        var m = roundMeta(state.round);
        return '<span class="round">' + (m ? 'Раунд ' + m.n + ' · ' + esc(m.title) : 'Раунд ' + (state.round + 1)) + '</span><span class="tag">' + (answering ? 'обсуждение' : 'разбор') + '</span>';
      })();
    var timer = '';
    if (answering) {
      var left = Math.max(0, Math.ceil(L.timeLeftMs(state, now) / 1000));
      timer = '<span class="team-pill">⏱ ' + Math.floor(left / 60) + ':' + ('0' + (left % 60)).slice(-2) + '</span>';
    }
    return '<div class="top">' + head + nextScreenHTML(state, questions) + '<span class="grow"></span>' + timer + '</div>';
  }

  function scoresHTML(names) {
    return function (state, questions2) {
      var tot = L.totals(state, questions2, names.length);
      var best = Math.max.apply(null, tot);
      return '<div class="scorebar">' + names.map(function (nm, i) {
        return '<span class="srow' + (tot[i] === best && best > 0 ? ' lead' : '') + '">' + C.icon(cfg, i) + ' ' + esc(nm) + ' <b class="spts">' + tot[i] + '</b></span>';
      }).join('') + '</div>';
    };
  }

  /* Голоса: сколько игроков команды уже выбрали вариант — «3/4 ответили» */
  function votesHTML(state, players) {
    if (state.phase !== 'answering') return '';
    var rows = [];
    for (var t = 1; t <= cfg.teamCount; t++) {
      var members = players.filter(function (p) { return p.team_id === t; });
      if (!members.length) continue;
      var voted = members.filter(function (m) { return m.vote && m.vote.r === state.round; }).length;
      rows.push(C.icon(cfg, t - 1) + ' ' + voted + '/' + members.length + ' ответили');
    }
    return rows.length ? '<p class="muted" style="text-align:left">Голоса: ' + rows.join(' · ') + '</p>' : '';
  }

  function rulesHTML(names) {
    return '<div class="wrap center"><h1 class="title md">Правила игры</h1>' +
      '<div class="card rules">' +
      '<p class="rule">На табло — самые популярные у россиян ответы, по данным поисковиков. Чем популярнее запрос, тем больше за него очков.</p>' +
      '<p class="rule">Каждый игрок голосует за один из вариантов. Ответ команды — тот, за который проголосовало большинство.</p>' +
      '<p class="rule">Обычно выигрывает самый популярный ответ. В вопросах с пометкой «Наоборот» — самый непопулярный: там очки достаются за редкость.</p>' +
      '<p class="rule">Победитель — по сумме очков за все раунды.</p>' +
      '</div></div>';
  }

  function lobbyHTML(names, players) {
    var cards = names.map(function (nm, i) {
      var members = players.filter(function (p) { return p.team_id === i + 1; });
      return '<div class="tcard"><div class="tname">' + C.icon(cfg, i) + ' ' + esc(nm) + '</div><div class="members">' +
        (members.map(function (m) { return '<span class="mem">' + esc(m.name) + '</span>'; }).join('') || '<span class="muted">пока никого</span>') + '</div></div>';
    }).join('');
    var un = players.filter(function (p) { return !p.team_id; });
    return '<div class="wrap center"><h1 class="title md">Ждём начала игры</h1>' +
      '<div class="tcards" style="--n:' + names.length + '">' + cards + '</div>' +
      (un.length ? '<p class="muted">Не распределены: ' + un.map(function (m) { return esc(m.name); }).join(', ') + '</p>' : '') + '</div>';
  }

  function viewStage(state, teams, players, now) {
    var teamCount = state.teamCount || cfg.teamCount;
    var names = C.teamNames(cfg, teams);
    var score = scoresHTML(names);
    var head = topHTML(state, now);

    if (state.phase === 'lobby') return head + lobbyHTML(names, players);
    if (state.phase === 'rules') return head + rulesHTML(names);
    if (state.phase === 'teams') return head + lobbyHTML(names, players);
    if (state.phase === 'roundintro') {
      var mr = roundMeta(state.round) || { n: '', title: '' };
      return head + '<div class="wrap center"><p class="roundbig">Раунд ' + mr.n + '</p>' +
        '<h1 class="title md">' + esc(mr.title) + '</h1><p class="hint">Объявите раунд — вопроса у зала ещё нет</p></div>';
    }
    if (state.phase === 'scores') return head + '<div class="wrap center"><h1 class="title md">Счёт</h1>' + score(state, questions) + '</div>';
    if (state.phase === 'final') {
      var tot = L.totals(state, questions, names.length);
      var order = names.map(function (_, i) { return i; }).sort(function (a, b) { return tot[b] - tot[a]; });
      var best = tot[order[0]];
      var podium = order.map(function (i, place) {
        return '<div class="prow' + (best > 0 && tot[i] === best ? ' win' : '') + '"><span class="place">' + (place + 1) + '</span><span>' + C.icon(cfg, i) + '</span><span class="pname">' + esc(names[i]) + '</span><span class="ppts">' + tot[i] + '</span></div>';
      }).join('');
      return head + '<div class="wrap center"><h1 class="title md">🏆 Итоги игры</h1>' +
        '<div class="podium" style="width:min(100%,44rem);margin-top:.8rem">' + podium + '</div>' + score(state, questions) + '</div>';
    }
    var q = questions[state.round];
    if (!q) return head + '<div class="wrap center"><p class="hint">Жду вопроса…</p></div>';
    var results = state.phase === 'results';
    var maxPts = Math.max.apply(null, q.answers.map(function (a) { return a.pts || 0; }));
    /* при обсуждении варианты перемешаны так же, как у игроков (seed от дедлайна); при разборе — по порядку */
    var seed = state.deadline || (state.round + 1) * 1000;
    var order = results ? q.answers.map(function (_, k) { return k; })
      : (function () { var idx = []; for (var i = 0; i < q.answers.length; i++) idx.push(i); return idx.sort(function (a, b) { return (Math.sin((a + 1) * 12.9898 + seed * 78.233) * 43758.5453 % 1) - (Math.sin((b + 1) * 12.9898 + seed * 78.233) * 43758.5453 % 1); }); })();
    var html = head + '<div class="wrap">' +
      '<h1 class="q' + (results ? ' small' : '') + '">' + esc(q.question) + '</h1>' +
      (q.rare ? '<p class="rare">🔄 Наоборот! Очки — за самый редкий ответ</p>' : '') + votesHTML(state, players);
    /* голосование: варианты перемешаны */
    if (!results) {
      html += '<div class="choices">' + order.map(function (k) {
        var ans = q.answers[k];
        return '<button class="choice" data-a="' + k + '"><span class="num">' + (order.indexOf(k) + 1) + '</span><span class="ctext">' + esc(ans.text) + '</span>' + C.imageHTML(ans.image, 'cimg') + '</button>';
      }).join('') + '</div>';
      /* бледное будущее табло: что ведущий откроет при разборе */
      html += '<div class="lines" style="opacity:.5">' + q.answers.map(function (ans, k) {
        var top = ans.pts === maxPts;
        return '<div class="line shut' + (top ? ' top' : '') + '"><span class="num">' + (k + 1) + '</span>' +
          '<span class="txt" style="color:var(--muted)">' + esc(ans.text) + '</span>' + C.imageHTML(ans.image, 'lim') + '<span class="pct" style="color:var(--muted)">' + ans.pts + '</span></div>';
      }).join('') + '</div>';
    } else {
      /* разбор: строки в исходном порядке, неоткрытые — бледно с ответом */
      html += '<div class="lines">' + q.answers.map(function (ans, k) {
        var revealed = state.revealed.indexOf(k) >= 0;
        var top = revealed && ans.pts === maxPts;
        var body = revealed
          ? '<span class="txt">' + esc(ans.text) + '</span>' + C.imageHTML(ans.image, 'lim') + '<span class="pct">' + ans.pts + '</span>'
          : '<span class="txt" style="color:var(--muted)">закрыто — ' + esc(ans.text) + '</span><span class="pct" style="color:var(--muted)">' + ans.pts + '</span>';
        return '<div class="line' + (top ? ' top pop' : '') + '"><span class="num">' + (k + 1) + '</span>' + body + '</div>';
      }).join('') + '</div>';
      html += C.teamCards(state, q, names, cfg, -1, []);
    }
    html += '</div>' + score(state, questions);
    return html;
  }

  (async function poll() {
    for (;;) {
      try {
        if (session && !sync.locked()) {
          var st = L.normalize(await sync.getGame());
          var teams = await sync.listTeams();
          var players = await sync.listPlayers();
          var now = Date.now();
          var html = viewStage(st, teams, players, now);
          var tick = st.phase === 'answering' ? Math.ceil(L.timeLeftMs(st, now) / 1000) : 0;   // таймер обновляет экран раз в секунду
          var k = html.length + ':' + st.phase + ':' + st.round + ':' + tick + ':' + st.revealed.join() + ':' + JSON.stringify(st.credits) + ':' + JSON.stringify(st.answers || []);
          if (k !== key) { key = k; app.innerHTML = html; }
          errN = 0;
          C.setErr('');
        }
      } catch (e) {
        if (++errN >= 3) C.setErr(e.name === 'OperationError' ? 'Обновите страницу: Ctrl+F5 (данные под другим ПИНом)' : 'Нет связи: ' + (e.message || e));
      }
      await new Promise(function (r) { setTimeout(r, 900); });
    }
  })();

  if (!session) viewGate();
})();
