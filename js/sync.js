/* Транспорт — где живут данные игры. Одинаковый набор методов у обоих режимов:
   'local'    — localStorage этого браузера: проверка игры в нескольких вкладках на одном компьютере
   'supabase' — база Supabase через REST: онлайн-игра */
window.L100Sync = (function () {
  'use strict';

  function rest(cfg) {
    var base = String(cfg.supabaseUrl).replace(/\/+$/, '') + '/rest/v1/';
    var key = String(cfg.supabaseKey || '').trim();
    // новым ключам (sb_publishable_…) хватает заголовка apikey; старый anon-ключ — это JWT, его шлём ещё и как Bearer
    var auth = { apikey: key };
    if (key.indexOf('eyJ') === 0) auth.Authorization = 'Bearer ' + key;

    function attempt(path, method, body, prefer) {
      var headers = Object.assign({}, auth);
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (prefer) headers.Prefer = prefer;
      var ctrl = new AbortController(), timer = setTimeout(function () { ctrl.abort(); }, 12000);
      return fetch(base + path, {
        method: method, headers: headers, cache: 'no-store', signal: ctrl.signal,
        body: body === undefined ? undefined : JSON.stringify(body)
      }).then(function (res) {
        // PostgREST отвечает 404, когда менять нечего (например, чистим уже пустые ответы) — это не ошибка
        if (res.status === 404 && method !== 'GET') return null;
        return res.text().then(function (text) {
          if (!res.ok) throw Object.assign(new Error('сервер ответил ' + res.status + (text ? ' — ' + text.slice(0, 160) : '')), { http: true });
          return text ? JSON.parse(text) : null;
        });
      }, function () {
        throw new Error('сервер не отвечает');   // обрыв сети или тайм-аут
      }).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
    }

    /* Сеть иногда роняет запрос без ответа (чаще — на подержанном соединении). Один повтор безопасен для всех
       запросов игры; ошибку самого сервера повторять смысла нет */
    function req(path, method, body, prefer) {
      return attempt(path, method, body, prefer).catch(function (e) {
        if (e.http) throw e;
        return attempt(path, method, body, prefer);
      });
    }

    function listTeams() { return req('teams?order=id.asc&select=id,name,answer', 'GET'); }
    function listPlayers() { return req('players?order=last_seen.desc&select=id,name,team_id,last_seen', 'GET'); }

    return {
      getGame: function () { return req('game?id=eq.1&select=state', 'GET').then(function (r) { return r && r[0] ? r[0].state : null; }); },
      setGame: function (state) { return req('game?', 'POST', { id: 1, state: state }, 'resolution=merge-duplicates,return=minimal'); },
      listTeams: listTeams,
      listPlayers: listPlayers,
      setTeam: function (id, fields) { return req('teams?id=eq.' + id + '&', 'PATCH', fields, 'return=minimal'); },
      setPlayer: function (id, fields) { return req('players?id=eq.' + encodeURIComponent(id) + '&', 'PATCH', fields, 'return=minimal'); },
      clearAnswers: function () { return req('teams?answer=not.is.null&', 'PATCH', { answer: null }, 'return=minimal'); },
      join: function (name, teamId) {
        return req('players?', 'POST', { name: name, team_id: teamId }, 'return=representation').then(function (r) { return r[0]; });
      },
      touch: function (id) { return req('players?id=eq.' + id + '&', 'PATCH', { last_seen: new Date().toISOString() }, 'return=minimal'); },
      ensureTeams: function (n, names) {
        return listTeams().then(function (rows) {
          var ops = [];
          rows.forEach(function (t) { if (t.id > n) ops.push(req('teams?id=eq.' + t.id + '&', 'DELETE', undefined, 'return=minimal')); });
          for (var i = 1; i <= n; i++) {
            if (!rows.some(function (t) { return t.id === i; })) ops.push(req('teams?', 'POST', { id: i, name: names[i - 1], answer: null }));
          }
          return Promise.all(ops);
        });
      },
      reset: function (n, names) {
        var rows = [];
        for (var i = 1; i <= n; i++) rows.push({ id: i, name: names[i - 1], answer: null });
        return req('players?id=not.is.null&', 'DELETE', undefined, 'return=minimal')
          .then(function () { return req('teams?id=not.is.null&', 'DELETE', undefined, 'return=minimal'); })
          .then(function () { return req('teams?', 'POST', rows, 'return=minimal'); });
      }
    };
  }

  function local() {
    var K = { game: 'g100.game', teams: 'g100.teams', players: 'g100.players' };
    var done = function (v) { return Promise.resolve(v); };
    function rd(k, dflt) { var v = localStorage.getItem(K[k]); return v == null ? dflt : JSON.parse(v); }
    function wr(k, v) { localStorage.setItem(K[k], JSON.stringify(v)); }
    function byId(rows, id) { for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i]; return null; }
    function defaults(n, names) {
      var rows = [];
      for (var i = 1; i <= n; i++) rows.push({ id: i, name: names[i - 1], answer: null });
      return rows;
    }

    return {
      getGame: function () { return done(rd('game', null)); },
      setGame: function (state) { wr('game', state); return done(); },
      listTeams: function () { return done(rd('teams', []).slice()); },
      listPlayers: function () { return done(rd('players', []).slice()); },
      setTeam: function (id, fields) { var rows = rd('teams', []); Object.assign(byId(rows, id) || {}, fields); wr('teams', rows); return done(); },
      setPlayer: function (id, fields) { var rows = rd('players', []); Object.assign(byId(rows, id) || {}, fields); wr('players', rows); return done(); },
      clearAnswers: function () { var rows = rd('teams', []); rows.forEach(function (t) { t.answer = null; }); wr('teams', rows); return done(); },
      join: function (name, teamId) {
        var rows = rd('players', []);
        var row = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name: name, team_id: teamId, last_seen: new Date().toISOString() };
        rows.push(row); wr('players', rows); return done(row);
      },
      touch: function (id) { var rows = rd('players', []); var p = byId(rows, id); if (p) p.last_seen = new Date().toISOString(); wr('players', rows); return done(); },
      ensureTeams: function (n, names) {
        var rows = rd('teams', []).filter(function (t) { return t.id <= n; });
        for (var i = 1; i <= n; i++) if (!byId(rows, i)) rows.push({ id: i, name: names[i - 1], answer: null });
        rows.sort(function (a, b) { return a.id - b.id; }); wr('teams', rows); return done();
      },
      reset: function (n, names) { wr('players', []); wr('teams', defaults(n, names)); return done(); }
    };
  }

  return { create: function (cfg) { return cfg.mode === 'supabase' ? rest(cfg) : local(); } };
})();
