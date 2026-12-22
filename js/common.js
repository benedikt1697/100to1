/* Общее для страниц: конфиг, опрос сервера, общие куски игрового экрана */
window.L100 = (function () {
  'use strict';
  var L = window.L100Logic;
  var ICONS = ['🐧', '🎄', '⛄', '❄', '🎅', '🎁', '🐲', '🚀', '⭐', '🦊', '🐸', '🐯'];
  var RING = 163.4;   // длина кольца таймера

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtClock(ms) {
    var s = Math.ceil(ms / 1000);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  function fatal(msg) {
    document.body.innerHTML = '<div class="fatal"><b>Игра не запустилась</b><p>' + esc(msg) + '</p></div>';
  }

  /* Красная плашка «нет связи» — чтобы на празднике сразу было видно, куда смотреть */
  function setErr(msg) {
    var box = document.getElementById('conn');
    if (!box) return;
    box.textContent = msg;
    box.hidden = !msg;
  }

  /* Красная плашка «нет связи» — чтобы на празднике сразу было видно, куда смотреть.
     Разовый сбой сети не показываем: плашка появляется только после трёх неудач подряд */
  function loop(fn, ms) {
    var sleep = function (m) { return new Promise(function (r) { setTimeout(r, m); }); };
    var fails = 0;
    return (async function run() {
      while (true) {
        try { await fn(); fails = 0; setErr(''); } catch (e) {
          if (++fails >= 3) setErr(e.name === 'OperationError'
            ? 'Обновите страницу: Ctrl+F5 (в базе данные с другим ПИНом)'
            : 'Нет связи с сервером: ' + (e.message || e));
        }
        await sleep(ms);
      }
    })();
  }

  async function fetchJSON(url) {
    var res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('не читается файл ' + url + ' (код ' + res.status + ')');
    try { return await res.json(); } catch (e) { throw new Error('в файле ' + url + ' ошибка синтаксиса — проверьте запятые и кавычки'); }
  }

  function applyConfigDefaults(cfg) {
    cfg.teamCount = Math.max(1, Math.min(12, Math.round(+cfg.teamCount) || 5));
    cfg.music = Array.isArray(cfg.music) ? cfg.music : [];
    return cfg;
  }

  /* Вопросы: в режиме server их выдаёт сервер (ведущий может заменить их через панель), иначе это файл questions.json.
     Файл вопросов может заодно задать число команд и время на вопрос по умолчанию */
  function applyQuestions(cfg, list, settings) {
    var err = L.validateQuestions(list);
    if (err) throw new Error(err);
    ['teamCount', 'defaultSeconds'].forEach(function (k) { if (settings && settings[k] != null) cfg[k] = settings[k]; });
    applyConfigDefaults(cfg);
    return list;
  }

  async function loadConfig() {
    var cfg = await fetchJSON('app-config.json');
    applyConfigDefaults(cfg);
    if (cfg.mode === 'server') return { cfg: cfg, questions: [], rounds: [] };   // вопросы придут с сервера после входа по ПИНу
    var parsed = L.parseContent(await fetchJSON('questions.json'));   // понимает и список, и файл с раундами
    return { cfg: cfg, questions: applyQuestions(cfg, parsed.questions, parsed.settings), rounds: parsed.rounds };
  }

  /* Картинка к вопросу или к ответу — файл, загруженный ведущим вместе с вопросами */
  function imageHTML(name, cls) { return name ? '<img class="' + cls + '" src="img/' + encodeURIComponent(name) + '" alt="">' : ''; }
  function imagesOf(q) {
    return [q.image].concat(q.answers.map(function (a) { return a.image; })).filter(Boolean);
  }
  function imageUrl(name) { return 'img/' + encodeURIComponent(name); }

  function defaultTeamName(i) { return 'Команда ' + (i + 1); }

  /* Названия команд: живое имя из таблицы teams, иначе имя из конфига, иначе «Команда N» */
  function teamNames(cfg, teams) {
    var out = [];
    for (var i = 0; i < cfg.teamCount; i++) {
      var row = teams.filter(function (t) { return t.id === i + 1; })[0];
      out.push(row && row.name ? row.name : ((cfg.teamNames || [])[i] || defaultTeamName(i)));
    }
    return out;
  }

  function isOnline(p, now) { return now - Date.parse(p.last_seen) < 45000; }

  /* Страница снова на виду (переключились на вкладку, кликнули в окно) — обновиться сразу, не ждать опроса */
  function onWake(fn) {
    var run = function () { fn().catch(function () {}); };
    document.addEventListener('visibilitychange', function () { if (!document.hidden) run(); });
    window.addEventListener('focus', run);
  }

  function icon(cfg, i) { var list = cfg.teamIcons && cfg.teamIcons.length ? cfg.teamIcons : ICONS; return list[i % list.length]; }

  function timerHTML() {
    return '<div class="timer" id="timer"><svg viewBox="0 0 60 60"><defs><linearGradient id="tgrad" x1="0" y1="1" x2="1" y2="0"><stop offset="35%" stop-color="#aa5aff"/><stop offset="100%" stop-color="#3cb9ff"/></linearGradient></defs><circle class="tbg" cx="30" cy="30" r="26"/><circle class="tfg" cx="30" cy="30" r="26"/></svg><b></b></div>';
  }

  /* Обновляет кольцо и цифры таймера; возвращает оставшиеся миллисекунды */
  function drawTimer(state, seconds) {
    var el = document.getElementById('timer');
    if (!el) return 0;
    var left = L.timeLeftMs(state, Date.now());
    el.querySelector('b').textContent = fmtClock(left);
    el.querySelector('.tfg').style.strokeDashoffset = (RING * (1 - Math.min(1, left / (seconds * 1000)))).toFixed(1);
    el.classList.toggle('warn', left <= 10000);
    return left;
  }

  function scoreHTML(tot, names, cfg, me) {
    var best = Math.max.apply(null, tot);
    return '<div class="scorebar">' + names.map(function (nm, i) {
      return '<span class="srow' + (tot[i] === best && best > 0 ? ' lead' : '') + (me === i ? ' mine' : '') + '">' + icon(cfg, i) + ' ' + esc(nm) + ' <b class="spts">' + tot[i] + '</b></span>';
    }).join('') + '</div>';
  }

  /* Карточки команд с их ответами; fresh — команды, у которых только что зачислились очки.
     До открытия строк чужие ответы скрыты: видно свой ответ и карточки, чья строка уже открыта
     (или те, что ведущий раскрыл вручную кнопкой «открыть ответ») */
  function teamCards(state, q, names, cfg, me, fresh) {
    return '<div class="tcards" style="--n:' + names.length + '">' + names.map(function (nm, i) {
      var c = state.credits[i];
      var hit = Number.isInteger(c) && state.revealed.indexOf(c) >= 0;
      var opened = hit || state.misses.indexOf(i) >= 0 || i === me;
      var txt = opened ? esc(L.answerText(state.answers[i], q)) : '<span class="tans secret">🔒 ответ скрыт</span>';
      return '<div class="tcard' + (hit ? ' hit' : '') + (opened && c === -1 ? ' miss' : '') + (i === me ? ' mine' : '') + (hit && fresh && fresh.indexOf(i) >= 0 ? ' pop' : '') + '" data-team="' + i + '">' +
        '<div class="tname">' + icon(cfg, i) + ' ' + esc(nm) + '</div><div class="tans">' + txt + '</div>' +
        (hit ? '<div class="tpts">+' + q.answers[c].pts + '</div>' : '') + '</div>';
    }).join('') + '</div>';
  }

  /* Строки с ответами: закрытые пустые, у открытых текст, очки и картинка (если к ответу приложена);
     fresh — только что открытые; top — самая популярная строка (максимум очков), она с градиентной заливкой */
  function linesHTML(state, q, fresh) {
    var top = Math.max.apply(null, q.answers.map(function (a) { return a.pts || 0; }));
    return '<div class="lines">' + q.answers.map(function (a, k) {
      var open = state.revealed.indexOf(k) >= 0;
      return '<div class="line' + (open ? ' open' : ' shut') + (open && fresh && fresh.indexOf(k) >= 0 ? ' pop' : '') + (open && a.pts === top ? ' top' : '') + '" data-k="' + k + '"><span class="num">' + (k + 1) + '</span>' +
        (open ? '<span class="txt">' + esc(a.text) + '</span>' + imageHTML(a.image, 'lim') + '<span class="pct">' + a.pts + '</span>' : '') + '</div>';
    }).join('') + '</div>';
  }

  function podiumHTML(tot, names, cfg, me) {
    var order = names.map(function (_, i) { return i; }).sort(function (a, b) { return tot[b] - tot[a]; });
    var best = tot[order[0]];
    return '<div class="podium">' + order.map(function (i, place) {
      return '<div class="prow' + (best > 0 && tot[i] === best ? ' win' : '') + (me === i ? ' mine' : '') + '"><span class="place">' + (place + 1) + '</span><span>' + icon(cfg, i) + '</span><span class="pname">' + esc(names[i]) + '</span><span class="ppts">' + tot[i] + '</span></div>';
    }).join('') + '</div>';
  }

  return {
    esc: esc, fmtClock: fmtClock, fatal: fatal, setErr: setErr, loop: loop, loadConfig: loadConfig,
    createSync: function (cfg) { return window.L100Sync.create(cfg); },
    teamNames: teamNames, defaultTeamName: defaultTeamName, isOnline: isOnline, onWake: onWake, icon: icon,
    applyQuestions: applyQuestions, imageHTML: imageHTML, imagesOf: imagesOf, imageUrl: imageUrl,
    timerHTML: timerHTML, drawTimer: drawTimer, scoreHTML: scoreHTML, teamCards: teamCards, linesHTML: linesHTML, podiumHTML: podiumHTML
  };
})();
