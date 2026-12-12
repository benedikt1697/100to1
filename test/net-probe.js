/* Диагностика сети: как база отвечает на одиночные и одновременные запросы из Node.
   node test\net-probe.js <Project URL> <publishable key> — следы в базе не оставляет. */
const url = process.argv[2], key = process.argv[3];
const t0 = performance.now();
const log = (m) => console.log(((performance.now() - t0) / 1000).toFixed(1).padStart(5) + ' с  ' + m);
const each = (arr) => arr.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).forEach(log);

async function one(i, method, path, body) {
  const t = performance.now(), ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(url + '/rest/v1/' + path, {
      method, signal: ctrl.signal,
      headers: Object.assign({ apikey: key }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await r.text();
    clearTimeout(timer);
    return method + ' #' + String(i).padStart(2) + '  HTTP ' + r.status + '  ' + (performance.now() - t).toFixed(0).padStart(5) + ' мс' + (method !== 'GET' ? '  ' + text.slice(0, 40) : '');
  } catch (e) { return method + ' #' + String(i).padStart(2) + '  СБОЙ ' + e.name + '  ' + (performance.now() - t).toFixed(0) + ' мс'; }
}

(async () => {
  const N = 20;
  log('1. десять запросов подряд, один соединением (keep-alive)');
  for (let i = 0; i < N / 2; i++) log(await one(i, 'GET', 'game?id=eq.1&select=state'));
  log('2. двадцать одновременных чтений');
  each(await Promise.all(Array.from({ length: N }, (_, i) => one(i, 'GET', 'game?id=eq.1&select=state'))));
  log('3. двадцать одновременных записей (временные игроки)');
  each(await Promise.all(Array.from({ length: N }, (_, i) => one(i, 'POST', 'players?', { name: 'Тест' + i, team_id: 0 }))));
  log('4. читаем список игроков');
  log(await one(0, 'GET', 'players?order=last_seen.desc&select=id,name,team_id,last_seen'));
  log('5. удаляем временных игроков');
  log(await one(0, 'DELETE', 'players?id=not.is.null&'));
  process.exitCode = 0;
})().catch((e) => { console.error('ОШИБКА: ' + (e.message || e)); process.exitCode = 1; });
