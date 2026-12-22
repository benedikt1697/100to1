/* Экран ведущего-шоумена (Иры): только просмотр — вопрос, варианты с очками, голоса, счёт.
   Никаких кнопок управления нет, что-либо менять эта страница не может */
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
    return '<div class="top">' + head + '<span class="grow"></span>' + timer + '</div>';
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

  function votesHTML(state, players) {
    if (state.phase !== 'answering') return '';
    var rows = [];
    for (var t = 1; t <= cfg.teamCount; t++) {
      var members = players.filter(function (p) { return p.team_id === t; });
      if (!members.length) continue;
      var parts = members.map(function (m) {
        var a = m.vote && m.vote.r === state.round ? m.vote.a : null;
        return esc(m.name) + (a != null && questions[state.round].answers[a] ? ' → «' + esc(questions[state.round].answers[a].text) + '»' : ' (думает)');
      });
      rows.push(C.icon(cfg, t - 1) + ' ' + parts.join(' · '));
    }
    return rows.length ? '<p class="muted" style="text-align:left">Голоса: ' + rows.join(' | ') + '</p>' : '';
  }

  function viewStage(state, players, now) {
    var teamCount = state.teamCount || cfg.teamCount;
    var blank = [];
    for (var i = 0; i < teamCount; i++) blank.push({ id: i + 1 });
    var names = C.teamNames(cfg, blank);
    var score = scoresHTML(names);
    var head = topHTML(state, now);

    if (state.phase === 'lobby' || state.phase === 'rules' || state.phase === 'teams') {
      var cards = names.map(function (nm, i) {
        var members = players.filter(function (p) { return p.team_id === i + 1; });
        return '<div class="tcard"><div class="tname">' + C.icon(cfg, i) + ' ' + esc(nm) + '</div><div class="members">' +
          (members.map(function (m) { return '<span class="mem">' + esc(m.name) + '</span>'; }).join('') || '<span class="muted">пока никого</span>') + '</div></div>';
      }).join('');
      var un = players.filter(function (p) { return !p.team_id; });
      return head + '<div class="wrap center"><h1 class="title md">Ждём начала игры</h1>' +
        '<div class="tcards" style="--n:' + teamCount + '">' + cards + '</div>' +
        (un.length ? '<p class="muted">Не распределены: ' + un.map(function (m) { return esc(m.name); }).join(', ') + '</p>' : '') + '</div>';
    }
    if (state.phase === 'scores' || state.phase === 'final') {
      return head + '<div class="wrap center">' + score(state, questions) + '</div>';
    }
    var q = questions[state.round];
    if (!q) return head + '<div class="wrap center"><p class="hint">Жду вопроса…</p></div>';
    var results = state.phase === 'results';
    var maxPts = Math.max.apply(null, q.answers.map(function (a) { return a.pts || 0; }));
    var html = head + '<div class="wrap">' +
      '<h1 class="q' + (results ? ' small' : '') + '">' + esc(q.question) + '</h1>' +
      (q.rare ? '<p class="rare">🔄 Наоборот! Очки — за самый редкий ответ</p>' : '') + votesHTML(state, players);
    html += '<div class="lines">' + q.answers.map(function (ans, k) {
      var open = !results || state.revealed.indexOf(k) >= 0;   // шоумен видит все варианты сразу
      var top = open && ans.pts === maxPts;
      return '<div class="line' + (open ? (top ? ' top pop' : '') : ' shut') + '"><span class="num">' + (k + 1) + '</span>' +
        (open ? '<span class="txt">' + esc(ans.text) + '</span>' + C.imageHTML(ans.image, 'lim') + '<span class="pct">' + ans.pts + '</span>'
              : '<span class="txt" style="color:var(--muted)">закрыто</span><span class="pct">' + ans.pts + '</span>') + '</div>';
    }).join('') + '</div>';
    if (results) html += C.teamCards(state, q, names, cfg, -1, []);
    html += '</div>' + score(state, questions);
    return html;
  }

  /* цикл: чтение и перерисовка при изменениях; управление невозможно по построению страницы */
  (async function poll() {
    for (;;) {
      try {
        if (session && !sync.locked()) {
          var st = L.normalize(await sync.getGame());
          var players = await sync.listPlayers();
          var html = viewStage(st, players, Date.now());
          var k = html.length + ':' + st.phase + ':' + st.round + ':' + st.revealed.join() + ':' + JSON.stringify(st.credits);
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
