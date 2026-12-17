/* Прогон онлайн-режима с 20 виртуальными игроками против настоящей базы:
   node test\online-sim.js <Project URL> <publishable key>          — Supabase
   node test\online-sim.js firebase <ПИН>                            — Firebase (адрес берётся из app-config.json)
   База остаётся в чистом лобби. */
'use strict';
globalThis.window = globalThis;
const L = require('../js/logic.js');
require('../js/sync.js');
const questions = L.parseContent(require('../questions.json')).questions;

const url = process.argv[2], secret = process.argv[3], isFire = url === 'firebase';
if (!url || !secret || (isFire ? false : url.indexOf('http') !== 0)) { console.error('Usage: node test\\online-sim.js <Project URL> <publishable key> | firebase <ПИН>'); process.exit(2); }

const TEAMS = 5;
const NAMES = ['Ольга', 'Дмитрий', 'Анна', 'Игорь', 'Мария', 'Сергей', 'Елена', 'Павел', 'Ксения', 'Виктор', 'Дарья', 'Никита', 'Алексей', 'Юлия', 'Роман', 'Полина', 'Ирина', 'Максим', 'Светлана', 'Борис'];
const S = isFire ? window.L100Sync.create(require('../app-config.json')) : window.L100Sync.create({ mode: 'supabase', supabaseUrl: url, supabaseKey: secret });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stable = (s) => JSON.stringify(L.normalize(s));

// замер длительности каждого обращения к базе
const stat = {};
for (const m of ['getGame', 'setGame', 'listTeams', 'listPlayers', 'setTeam', 'setPlayer', 'join', 'touch']) {
  const orig = S[m].bind(S);
  S[m] = async function () {
    const t0 = performance.now();
    try { return await orig.apply(null, arguments); } finally { (stat[m] = stat[m] || []).push(performance.now() - t0); }
  };
}

let fails = 0, checks = 0;
function check(ok, msg) { checks++; if (!ok) { fails++; console.log('ПРОВАЛ: ' + msg); } }

(async () => {
  const names = Array.from({ length: TEAMS }, (_, i) => 'Команда ' + (i + 1));
  const started = Date.now();

  if (isFire && !(await S.unlock(secret))) { console.error('ПИН не подходит к контрольной шифровке в app-config.json'); process.exit(2); }

  // 1. чистое лобби
  await S.reset(TEAMS, names);
  await S.setGame(L.normalize(null));
  check(stable(await S.getGame()) === stable(L.normalize(null)), 'лобби после сброса');

  // 2. двадцать игроков входят одновременно, ведущий рассаживает
  const players = await Promise.all(NAMES.map((n) => S.join(n, 0)));
  check(players.length === NAMES.length && players.every((p, i) => p.name === NAMES[i] && p.team_id === 0 && p.id), 'вход 20 игроков');
  players.forEach((p, i) => { p.team = i % TEAMS + 1; });
  await Promise.all(players.map((p) => S.setPlayer(p.id, { team_id: p.team })));
  const seated = await S.listPlayers();
  check(seated.length === NAMES.length && seated.every((p) => players.find((x) => x.id === p.id).team === p.team_id), 'рассадка');
  await S.setTeam(1, { name: 'Снежные барсы' });

  // опрос игроками: состояние каждые 600 мс, команды каждый четвёртый раз
  let polling = false, polls = 0, pollErrors = 0;
  const errorKinds = {};
  const pollLoop = async () => {
    let n = 0;
    while (polling) {
      try { await S.getGame(); polls++; if (++n % 4 === 0) await S.listTeams(); } catch (e) { pollErrors++; errorKinds[e.message] = (errorKinds[e.message] || 0) + 1; }
      await sleep(600);
    }
  };

  // 3. три раунда: выбор, свободный ввод, выбор
  const state = L.normalize(null);
  for (const r of [0, 1, 2]) {
    const q = questions[r];
    await S.clearAnswers();
    if (r === 0) check((await S.listTeams())[0].name === 'Снежные барсы', 'очистка ответов не стирает названия команд');
    L.startRound(state, r, Date.now(), 30);
    await S.setGame(state);
    polling = true;
    const pollers = players.map(pollLoop);
    await sleep(1500);
    // вся двадцатка голосует одновременно — ответ каждой команды определяет большинство её голосов
    const cast = players.map((p, i) => ({ id: p.id, vote: { r: r, a: i % 3, t: Date.now() - (NAMES.length - i) } }));
    await Promise.all(cast.map((c) => S.setPlayer(c.id, { vote: c.vote })));
    const voted = await S.listPlayers();
    check(voted.length === NAMES.length && cast.every((c) => { const got = voted.find((p) => p.id === c.id); return got && JSON.stringify(got.vote) === JSON.stringify(c.vote); }), 'раунд ' + (r + 1) + ': голоса игроков не искажены');
    const answers = Array.from({ length: TEAMS }, (_, t) => L.voteTally(voted.filter((p) => p.team_id === t + 1).map((p) => p.vote), q.answers.length).winner);
    check(answers.every((a) => a != null && a >= 0 && a < q.answers.length), 'раунд ' + (r + 1) + ': у каждой команды есть ответ по большинству');
    await sleep(1500);
    polling = false;
    await Promise.all(pollers);
    await Promise.all(players.map((p) => S.touch(p.id)));
    const seen = await S.listPlayers();
    check(seen.every((p) => Date.now() - Date.parse(p.last_seen) < 5000), 'раунд ' + (r + 1) + ': все игроки на связи');
    // ведущий закрывает обсуждение и открывает строки; после каждого действия двадцатка перечитывает
    L.closeRound(state, answers, q);
    await S.setGame(state);
    if (q.type === 'free') { state.credits = state.answers.map((a, i) => (i % 2 ? 0 : -1)); await S.setGame(state); }
    for (let k = 0; k < q.answers.length; k += 2) {
      L.reveal(state, k);
      await S.setGame(state);
      const views = await Promise.all(players.map(() => S.getGame()));
      check(views.every((v) => stable(v) === stable(state)), 'раунд ' + (r + 1) + ': игрок ' + (k + 1) + '-я строка видна всем сразу');
    }
    L.finishRound(state);
  }

  // 4. итоги: каждый игрок считает очки из своего представления
  state.phase = 'final';
  await S.setGame(state);
  const finalViews = await Promise.all(players.map(() => S.getGame()));
  const totals = finalViews.map((v) => L.totals(L.normalize(v), questions, TEAMS).join());
  check(totals.every((t) => t === totals[0]) && totals[0] !== '0,0,0,0,0', 'итоги одинаковы у всех: ' + totals[0]);

  // 5. база остаётся в чистом лобби
  await S.reset(TEAMS, names);
  await S.setGame(L.normalize(null));

  const pct = (arr, p) => arr.length ? arr.slice().sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(arr.length * p))] : 0;
  console.log('Запросов: ' + Object.keys(stat).reduce((n, m) => n + stat[m].length, 0) + ' за ' + Math.round((Date.now() - started) / 1000) + ' с; опросов состояния: ' + polls + ', ошибок опроса: ' + pollErrors);
  for (const m of Object.keys(stat)) console.log('  ' + m.padEnd(11) + String(stat[m].length).padStart(4) + ' шт  медиана ' + pct(stat[m], .5).toFixed(0).padStart(4) + ' мс  95% ' + pct(stat[m], .95).toFixed(0).padStart(4) + ' мс  макс ' + Math.max.apply(null, stat[m]).toFixed(0).padStart(4) + ' мс');
  const slow = Object.keys(stat).reduce((n, m) => n + stat[m].filter((x) => x > 11000).length, 0);
  console.log('Запросов, переживших тайм-аут и повторённых ( >11 с): ' + slow);
  for (const k of Object.keys(errorKinds)) console.log('  ошибка опроса ×' + errorKinds[k] + ': ' + k);
  console.log('Проверок: ' + checks + ', провалов: ' + fails);
  process.exitCode = fails || pollErrors ? 1 : 0;
})().catch((e) => { console.error('ОШИБКА ПРОГОНА: ' + (e.message || e)); process.exitCode = 1; });
