/* Локальный статический сервер для проверки игры: node serve.js [порт] */
const http = require('http'), fs = require('fs'), path = require('path');
const root = __dirname, port = +process.argv[2] || 8137;
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.sql': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg'
};

http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(root, p));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const head = {
      'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store'
    };
    // музыка просит файл кусками (Range) — как настоящий хостинг
    const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    let start = 0, end = st.size - 1;
    if (range) {
      if (range[1]) start = +range[1];
      else start = Math.max(0, st.size - +range[2]);   // «последние N байт»
      if (range[1] && range[2]) end = Math.min(+range[2], end);
      if (start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
    }
    head['Content-Length'] = end - start + 1;
    res.writeHead(range ? 206 : 200, head);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file, { start, end }).pipe(res);
  });
}).listen(port, () => console.log('Game is at http://localhost:' + port + '/'));
