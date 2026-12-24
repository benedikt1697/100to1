/* Транспорт — где живут данные игры. Одинаковый набор методов у всех режимов:
   'local'    — localStorage этого браузера: проверка игры в нескольких вкладках на одном компьютере
   'supabase' — база Supabase через REST: онлайн-игра
   'firebase' — база Firebase через REST, всё в шифре, ключ — ПИН игры (см. fire) */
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
      unlock: function (p) { return Promise.resolve(String(p).trim() === String(cfg.playerPin || '').trim()); },
      locked: function () { return false; },
      getPin: function () { return String(cfg.playerPin || ''); },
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
      deletePlayer: function (id) { return req('players?id=eq.' + id + '&', 'DELETE', undefined, 'return=minimal'); },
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

  /* —— Firebase Realtime Database (REST) ——
     Адрес базы знает каждый, у кого есть ссылка на игру, поэтому в базу уходит только шифр.
     Ключ выводится из ПИНа игры, а самого ПИНА на сайте нет: в настройке лежит лишь контрольная
     шифровка, по которой страница проверяет введённый ПИН. Посторонний без ПИНА видит набор {v: "..."} */
  function fire(cfg) {
    var base = String(cfg.firebaseUrl).replace(/\/+$/, '') + '/';
    var key = null, pin = '';
    var enc8 = new TextEncoder(), dec8 = new TextDecoder();
    function toB64(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); }
    function fromB64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
    async function derive(p) {
      var mat = await crypto.subtle.importKey('raw', enc8.encode(p), 'PBKDF2', false, ['deriveKey']);
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: enc8.encode('100to1-v1'), iterations: 100000, hash: 'SHA-256' }, mat, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }
    async function sealWith(k, value) {
      var iv = crypto.getRandomValues(new Uint8Array(12));
      var ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, enc8.encode(JSON.stringify(value)));
      return { v: toB64(iv) + toB64(ct) };   // первые 16 знаков — вектор, дальше шифр
    }
    async function openWith(k, cell) {
      if (!cell || typeof cell.v !== 'string' || cell.v.length < 24) return null;
      var plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(cell.v.slice(0, 16)) }, k, fromB64(cell.v.slice(16)));
      return JSON.parse(dec8.decode(plain));
    }
    async function seal(fields) { var out = {}; for (var f in fields) out[f] = await sealWith(key, fields[f]); return out; }
    async function openRow(id, row) { var out = { id: id }; if (!row) return out; for (var f in row) out[f] = await openWith(key, row[f]); return out; }

    function attempt(path, method, body) {
      var ctrl = new AbortController(), timer = setTimeout(function () { ctrl.abort(); }, 12000);
      return fetch(base + path, {
        method: method, cache: 'no-store', signal: ctrl.signal, body: body === undefined ? undefined : JSON.stringify(body)
      }).then(function (res) {
        return res.text().then(function (text) {
          if (!res.ok) throw Object.assign(new Error('сервер ответил ' + res.status), { http: true });
          return text ? JSON.parse(text) : null;
        });
      }, function () {
        throw new Error('сервер не отвечает');
      }).then(function (v) { clearTimeout(timer); return v; }, function (e) { clearTimeout(timer); throw e; });
    }
    /* как и в Supabase: оборвавшийся запрос повторяем один раз, ответ сервера с ошибкой — нет */
    function req(path, method, body) {
      return attempt(path, method, body).catch(function (e) { if (e.http) throw e; return attempt(path, method, body); });
    }

    function need() { if (!key) throw new Error('нужен ПИН'); }
    var now = function () { return new Date().toISOString(); };
    async function listTeams() {
      var map = (await req('teams.json')) || {}, rows = [];
      // ключи вида t1, t2: чистые номера Firebase превращает в массив и подставляет лишний пустой элемент
      for (var id in map) if (id.charAt(0) === 't') rows.push(await openRow(+id.slice(1), map[id]));
      rows.sort(function (a, b) { return a.id - b.id; });
      return rows;
    }
    async function listPlayers() {
      var map = (await req('players.json')) || {}, rows = [];
      for (var id in map) rows.push(await openRow(id, map[id]));
      rows.sort(function (a, b) { return String(b.last_seen || '').localeCompare(String(a.last_seen || '')); });
      return rows;
    }
    async function teamMap(n, names) {
      var map = {};
      for (var i = 1; i <= n; i++) map['t' + i] = await seal({ name: names[i - 1], answer: null });
      return map;
    }

    /* ПИН верен, если контрольная шифровка из настроек расшифровывается им в «ok».
       У игроков, ведущего и экрана-просмотра ПИНЫ разные: у каждого своя шифровка */
    async function tryPin(typed, which) {
      var p = String(typed).trim(), k = await derive(p), test;
      var target = which === 'host' ? (cfg.hostCheck || cfg.check) : which === 'cohost' ? (cfg.coHostCheck || cfg.check) : cfg.check;
      try { test = await openWith(k, { v: String(target || '') }); } catch (e) { return false; }
      if (test !== 'ok') return false;
      key = k; pin = p; return true;
    }

    var api = {
      unlock: function (typed) { return tryPin(typed, 'player'); },
      unlockHost: async function (typed) {   // панель проверяет доступ по hostCheck, но данные шифрует ключом игроков
        var ok = await tryPin(typed, 'host');
        if (!ok) return false;
        key = await derive(String(cfg.playerPin || typed));
        return true;
      },
      unlockView: async function (typed) {   // экран-просмотр (cohost): свой пин на вход, но данные читает игрокским ключом
        var ok = await tryPin(typed, 'cohost');
        if (!ok) return false;
        key = await derive(String(cfg.playerPin || typed));
        return true;
      },
      setPlayerId: function () {},                              // номер игрока этому транспорту не нужен: он в каждом вызове
      locked: function () { return !key; },
      getPin: function () { return pin || String(cfg.playerPin || ''); },   // игрокам рассылается playerPin
      makeCheck: function (p) { return derive(String(p).trim()).then(function (k) { return sealWith(k, 'ok'); }); },
      getGame: async function () { var cell = await req('game.json'); return cell ? openWith(key, cell) : null; },
      setGame: function (state) { return sealWith(key, state).then(function (cell) { return req('game.json', 'PUT', cell); }); },
      listTeams: listTeams,
      listPlayers: listPlayers,
      setTeam: function (id, fields) { return seal(fields).then(function (body) { return req('teams/t' + id + '.json', 'PATCH', body); }); },
      setPlayer: function (id, fields) { return seal(fields).then(function (body) { return req('players/' + encodeURIComponent(id) + '.json', 'PATCH', body); }); },
      clearAnswers: function () {
        // пути вида «t1/answer»: обычный PATCH по teams.json с вложенными объектами заменяет запись команды целиком —
        // вместе с названием. Так обновляется только поле ответа
        return req('teams.json').then(async function (map) {
          var body = {}, cell = null;
          for (var id in map || {}) if (id.charAt(0) === 't') body[id + '/answer'] = cell || (cell = await sealWith(key, null));
          return Object.keys(body).length ? req('teams.json', 'PATCH', body) : null;
        });
      },
      join: async function (name, teamId) {
        // игрок с таким именем уже есть — возвращаем его же запись: повторный «Войти», перезагрузка
        // страницы или вход с второго устройства не плодят одноимённых дублей в лобби
        var map = (await req('players.json')) || {}, wanted = String(name).trim().toLowerCase();
        for (var id in map) {
          var row;
          try { row = await openRow(id, map[id]); } catch (e) { continue; }
          if (row && String(row.name || '').trim().toLowerCase() === wanted) {
            var cell = await sealWith(key, now());
            await req('players/' + encodeURIComponent(id) + '/last_seen.json', 'PUT', cell);
            return { id: id, name: name, team_id: row.team_id || teamId || 0 };
          }
        }
        return seal({ name: name, team_id: teamId, last_seen: now() }).then(function (body) {
          return req('players.json', 'POST', body).then(function (res) { return { id: res.name, name: name, team_id: teamId }; });
        });
      },
      touch: function (id) { return sealWith(key, now()).then(function (cell) { return req('players/' + encodeURIComponent(id) + '/last_seen.json', 'PUT', cell); }); },
      deletePlayer: function (id) { return req('players/' + encodeURIComponent(id) + '.json', 'DELETE'); },
      ensureTeams: function (n, names) {
        return req('teams.json').then(async function (map) {
          map = map || {};
          var ops = [];
          for (var id in map) if (id.charAt(0) === 't' && +id.slice(1) > n) ops.push(req('teams/' + id + '.json', 'DELETE'));
          for (var i = 1; i <= n; i++) if (!map['t' + i]) ops.push((function (k) {   // k зафиксирован: i успеет уйти дальше до ответа
            return seal({ name: names[k - 1], answer: null }).then(function (row) { return req('teams/t' + k + '.json', 'PUT', row); });
          })(i));
          return Promise.all(ops);
        });
      },
      reset: function (n, names) {
        return req('players.json', 'DELETE').then(function () { return req('teams.json', 'DELETE'); })
          .then(function () { return teamMap(n, names); }).then(function (map) { return req('teams.json', 'PUT', map); });
      }
    };
    Object.keys(api).forEach(function (m) {
      if (m !== 'unlock' && m !== 'unlockView' && m !== 'locked' && m !== 'getPin' && m !== 'makeCheck' && m !== 'unlockHost' && m !== 'setPlayerId') api[m] = (function (fn) { return async function () { need(); return fn.apply(null, arguments); }; })(api[m]);
    });
    return api;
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
      unlock: function (p) { return Promise.resolve(String(p).trim() === String(cfg.playerPin || '').trim()); },
      locked: function () { return false; },
      getPin: function () { return String(cfg.playerPin || ''); },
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
      deletePlayer: function (id) { wr('players', rd('players', []).filter(function (p) { return p.id !== id; })); return done(); },
      ensureTeams: function (n, names) {
        var rows = rd('teams', []).filter(function (t) { return t.id <= n; });
        for (var i = 1; i <= n; i++) if (!byId(rows, i)) rows.push({ id: i, name: names[i - 1], answer: null });
        rows.sort(function (a, b) { return a.id - b.id; }); wr('teams', rows); return done();
      },
      reset: function (n, names) { wr('players', []); wr('teams', defaults(n, names)); return done(); }
    };
  }

  return { create: function (cfg) { return cfg.mode === 'supabase' ? rest(cfg) : cfg.mode === 'firebase' ? fire(cfg) : local(); } };
})();
