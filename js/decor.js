/* Декор и эффекты: гирлянда, снег, ёлки, Дед Мороз, конфетти и салюты */
window.L100Decor = (function () {
  'use strict';
  var COLORS = ['#aaff00', '#3cb9ff', '#aa5aff', '#e64de6', '#ffffff'];   /* дополнительные цвета бренда */
  var PHRASES = ['Я на созвоне. Подарки согласуем', 'Перезвоню после курантов', 'Отчёт по снегу сдал? Хорошо', 'Минуты тают, как и я', 'Ёлку ставим по регламенту', 'Салют запускаем без опозданий'];
  var cv, cx, ps = [], raining = false, running = false;

  /* Гирлянда: провод провисает по синусоиде, лампочки висят на нём */
  function garland() {
    var g = document.querySelector('.garland'), W = innerWidth, step = 54, n = Math.ceil(W / step) + 1, P = [], h = '';
    for (var i = 0; i < n; i++) {
      var x = i * step + step / 2, y = 10 + 14 * (.5 + .5 * Math.sin(i * .9)), c = COLORS[i % 5];
      P.push([x, y]);
      h += '<b style="left:' + x + 'px;top:' + y + 'px;background:' + c + ';box-shadow:0 0 .8rem .15rem ' + c + ';animation-delay:-' + (Math.random() * 2.6).toFixed(2) + 's"></b>';
    }
    var d = 'M' + P[0];
    for (i = 1; i < P.length - 1; i++) d += ' Q' + P[i] + ' ' + (P[i][0] + P[i + 1][0]) / 2 + ' ' + (P[i][1] + P[i + 1][1]) / 2;
    g.innerHTML = '<svg viewBox="0 0 ' + W + ' 60" preserveAspectRatio="none"><path d="' + d + '"/></svg>' + h;
  }

  function snow() {
    for (var h = '', i = 0; i < 44; i++) {
      var z = (3 + Math.random() * 5).toFixed(1), t = (9 + Math.random() * 14).toFixed(1);
      h += '<i style="left:' + (Math.random() * 100).toFixed(1) + 'vw;width:' + z + 'px;height:' + z + 'px;opacity:' + (.35 + Math.random() * .5).toFixed(2) + ';animation-duration:' + t + 's;animation-delay:-' + (Math.random() * t).toFixed(1) + 's"></i>';
    }
    document.querySelector('.snow').innerHTML = h;
  }

  /* Дед Мороз идёт по экрану и с кем-то говорит по телефону */
  function santa() {
    var s = document.querySelector('.santa');
    s.innerHTML = '<span class="fig">🎅</span><div class="bubble"><i></i></div>';
    var t = s.querySelector('i'), k = 0;
    t.textContent = PHRASES[0];
    setInterval(function () { t.textContent = PHRASES[++k % PHRASES.length]; }, 7000);
  }

  /* Ёлка: h — высота в rem. Настоящий размер задаёт --fk на контейнере ёлок (.forest): если до края экрана
     полноразмерные ёлки не влезают, они уменьшаются */
  function tree(h) {
    function lamp(x, y, c, k) { return '<circle class="lamp l' + k + '" cx="' + x + '" cy="' + y + '" r="5" fill="' + c + '" style="color:' + c + '"/>'; }
    return '<svg class="tree" style="--h:' + h + 'rem" viewBox="0 0 200 260" preserveAspectRatio="xMidYMax meet" aria-hidden="true">' +
      '<rect x="88" y="220" width="24" height="36" rx="4" fill="#6b4423"/>' +
      '<polygon points="100,98 188,220 12,220" fill="#0b6b3d"/><polygon points="100,56 166,160 34,160" fill="#0d7d47"/><polygon points="100,22 146,104 54,104" fill="#109954"/>' +
      '<polygon points="100,1 104.1,12.3 116.2,12.7 106.7,20.2 110,31.7 100,25 90,31.7 93.3,20.2 83.8,12.7 95.9,12.3" fill="#ffd166"/>' +
      lamp(100, 80, '#aa5aff', 0) + lamp(76, 128, '#3cb9ff', 1) + lamp(128, 140, '#e64de6', 2) + lamp(58, 190, '#1efa64', 1) +
      lamp(146, 186, '#aaff00', 2) + lamp(100, 168, '#3cb9ff', 0) + lamp(84, 214, '#aa5aff', 2) + lamp(118, 206, '#e64de6', 1) +
      '</svg>';
  }
  function forest() { return '<div class="forest">' + [8, 12, 7, 14, 9, 13, 8].map(tree).join('') + '</div>'; }

  /* ---------- конфетти и салюты (один холст, частицы трёх видов) ---------- */
  function resize() { cv.width = innerWidth; cv.height = innerHeight; }

  function add(x, y, n, kind) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.283, sp = kind === 'spark' ? 2 + Math.random() * 5 : 2 + Math.random() * 3;
      ps.push({
        x: x, y: y, kind: kind,
        vx: Math.cos(a) * sp, vy: kind === 'spark' ? Math.sin(a) * sp : -Math.abs(Math.sin(a) * sp) - 2,
        g: kind === 'spark' ? .06 : .13, life: kind === 'spark' ? 55 + Math.random() * 30 : 120 + Math.random() * 60, age: 0, born: performance.now(),
        r: kind === 'spark' ? 1.5 + Math.random() * 1.5 : 2.5 + Math.random() * 3,
        c: COLORS[Math.floor(Math.random() * COLORS.length)], w: Math.random() * 6.3, vw: (Math.random() - .5) * .3
      });
    }
    run();
  }

  function step() {
    cx.clearRect(0, 0, cv.width, cv.height);
    if (raining && ps.length < 180) {
      for (var j = 0; j < 3; j++) ps.push({ x: Math.random() * cv.width, y: -10, kind: 'rain', vx: (Math.random() - .5) * .6, vy: 1 + Math.random() * 2, g: 0, life: 900, age: 0, born: performance.now(), r: 2.5 + Math.random() * 3, c: COLORS[Math.floor(Math.random() * COLORS.length)], w: Math.random() * 6.3, vw: (Math.random() - .5) * .25 });
    }
    // возраст считается по настоящему времени, а не по кадрам: эффект, замерший в скрытой вкладке, не «выстрелит» с опозданием
    var now = performance.now();
    for (var i = ps.length - 1; i >= 0; i--) {
      var p = ps[i];
      p.age = (now - p.born) / 16.7; p.vy += p.g;
      if (p.kind !== 'rain') { p.vx *= .985; p.vy *= .99; }   // у дождя конфетти своя постоянная скорость
      p.w += p.vw;
      p.x += p.vx + (p.kind === 'rain' ? Math.sin((p.age + p.w * 50) / 30) * .8 : 0);
      p.y += p.vy;
      if (p.age > p.life || p.y > cv.height + 12 || p.x < -12 || p.x > cv.width + 12) { ps.splice(i, 1); continue; }
      cx.globalAlpha = p.kind === 'spark' ? 1 - p.age / p.life : Math.min(1, (p.life - p.age) / 30);
      if (p.kind === 'spark') { cx.fillStyle = p.c; cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 6.283); cx.fill(); }
      else { cx.save(); cx.translate(p.x, p.y); cx.rotate(p.w); cx.fillStyle = p.c; cx.fillRect(-p.r, -p.r * .6, p.r * 2, p.r * 1.2); cx.restore(); }
    }
    cx.globalAlpha = 1;
  }

  function run() {
    if (running) return;
    running = true;
    (function frame() {
      if (!ps.length) { running = false; cx.clearRect(0, 0, cv.width, cv.height); return; }
      step();
      requestAnimationFrame(frame);
    })();
  }

  function firework() { add(80 + Math.random() * (cv.width - 160), 60 + Math.random() * cv.height * .4, 70, 'spark'); }

  return {
    init: function () {
      document.body.insertAdjacentHTML('beforeend', '<div class="snow" aria-hidden="true"></div><div class="garland" aria-hidden="true"></div><canvas class="fx" aria-hidden="true"></canvas><div class="santa" aria-hidden="true"></div>');
      garland(); snow(); santa();
      cv = document.querySelector('.fx'); cx = cv.getContext('2d'); resize();
      var t;
      window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(function () { garland(); resize(); }, 200); });
    },
    tree: tree, forest: forest,
    /* Ёлки внизу не должны наползать на текст: не влезают до края экрана — уменьшаются,
       не помещаются даже маленькими — прячутся. Вызывается после каждой перерисовки страницы игрока */
    fit: function () {
      var f = document.querySelector('.forest'), box = document.getElementById('app');
      if (!f || !box) return;
      f.hidden = false; f.style.setProperty('--fk', 1);
      var full = parseFloat(getComputedStyle(document.documentElement).fontSize) * 14, rest = box.scrollHeight - f.offsetHeight;
      var k = Math.max(0, Math.min(1, (box.clientHeight - rest) / full));
      if (k < .2) { f.hidden = true; return; }
      f.style.setProperty('--fk', k.toFixed(3));
    },
    /* Вспышка конфетти над элементом (селектор или сам элемент) */
    pop: function (sel) {
      var el = typeof sel === 'string' ? document.querySelector(sel) : sel;
      if (!el) return;
      var r = el.getBoundingClientRect();
      add(r.left + r.width / 2, r.top + r.height / 2, 36, 'pop');
    },
    firework: firework,
    /* Итоги: конфетти идёт дождём, салюты — серией */
    celebrate: function () { raining = true; firework(); var k = 0, iv = setInterval(function () { firework(); if (++k >= 9) clearInterval(iv); }, 700); run(); },
    calm: function () { raining = false; }
  };
})();
