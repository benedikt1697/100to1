/* Звук: эффекты синтезируются кодом, музыка — файлы из app-config.json */
window.L100Audio = (function () {
  'use strict';
  var ctx = null, master = null, vol = .1, unlocked = false, hooks = [];
  var el = new Audio(), tracks = [], finalSrc = '', order = [], pos = 0, current = '', mode = 'off', level = 0;
  function noop() {}

  function ac() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC(); master = ctx.createGain(); master.gain.value = vol; master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  /* Один тон: частота, задержка и длительность в секундах, громкость, скольжение частоты */
  function tone(f, at, dur, type, peak, slide) {
    if (!unlocked || !ac()) return;
    var o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + at;
    o.type = type; o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + .01);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + .05);
  }

  /* Шум с затуханием — для «вжуха» и гонга */
  function hiss(at, dur, peak, cut) {
    if (!unlocked || !ac()) return;
    var n = ctx.createBufferSource(), b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    n.buffer = b;
    var f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime + at;
    f.type = 'lowpass'; f.frequency.value = cut;
    g.gain.setValueAtTime(peak, t); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    n.connect(f); f.connect(g); g.connect(master);
    n.start(t);
  }

  /* ---------- музыка ---------- */
  function shuffle() {
    order = tracks.map(function (_, i) { return i; });
    for (var i = order.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; }
    pos = 0;
  }
  function play(src) {
    if (current !== src) { current = src; el.loop = src === finalSrc; el.src = src; }
    el.play().catch(noop);
  }
  function start() {
    if (!unlocked || mode === 'off' || !tracks.length) return;
    if (mode === 'final') { play(finalSrc || tracks[0]); return; }
    if (current === finalSrc || !current) shuffle();
    if (pos >= order.length) shuffle();
    play(tracks[order[pos++]]);
  }
  /* Слайдер v (0–1) → реальная громкость: нелинейная кривая, чтобы низ ползунка плавно уходил в тишину, а не резко */
  function curve(v) { return v <= 0 ? 0 : Math.min(1, Math.pow(v, 1.5)); }
  function apply() {
    var c = curve(vol);
    if (master) master.gain.value = c;
    el.volume = Math.max(0, Math.min(1, c * level));
  }
  el.addEventListener('ended', function () { if (current !== finalSrc) { if (pos >= order.length) shuffle(); play(tracks[order[pos++]]); } });

  return {
    sfx: {
      ding: function () { tone(1318.5, 0, .6, 'sine', .45); tone(2637, 0, .3, 'sine', .12); },
      win: function () { [523.3, 659.3, 784, 1046.5].forEach(function (f, i) { tone(f, i * .085, .35, 'triangle', .4); }); tone(1318.5, .34, .7, 'sine', .3); },
      gong: function () { tone(150, 0, 1.5, 'triangle', .55, 95); hiss(0, .5, .18, 500); },
      /* отсчёт последних секунд: last — три последние секунды, они звонче */
      beep: function (last) { tone(last ? 1174.7 : 880, 0, last ? .09 : .06, 'square', last ? .16 : .12); },
      count: function () { tone(987.8, 0, .07, 'sine', .18); },
      timeup: function () { tone(440, 0, .18, 'square', .18); tone(330, .2, .35, 'square', .18); },
      start: function () { hiss(0, .5, .2, 2600); tone(392, 0, .25, 'sine', .3, 784); },
      show: function () { tone(659.3, 0, .16, 'triangle', .35); tone(523.3, .16, .3, 'triangle', .35); },
      fanfare: function () {
        [523.3, 659.3, 784, 1046.5].forEach(function (f, i) { tone(f, i * .16, .2, 'sawtooth', .14); tone(f, i * .16, .2, 'triangle', .25); });
        [523.3, 659.3, 784, 1046.5].forEach(function (f) { tone(f, .64, 1.3, 'triangle', .2); tone(f / 2, .64, 1.3, 'sine', .12); });
      }
    },
    setVolume: function (v) { vol = Math.max(0, Math.min(1, +v || 0)); apply(); },
    getVolume: function () { return vol; },
    setPlaylist: function (list, finalTrack) { tracks = list || []; finalSrc = finalTrack || ''; },
    /* mode: 'off' | 'bg' | 'final'; lvl — доля громкости игрока (в обсуждении музыка тише) */
    setMode: function (m, lvl) {
      level = lvl;
      if (m === mode) { apply(); return; }
      if (m === 'off') { el.pause(); mode = m; return; }
      if (mode === 'final' && m === 'bg') current = '';
      mode = m;
      start();
    },
    /* Вызывать по первому клику или нажатию клавиши: браузер разрешает звук только после действия игрока */
    unlock: function () {
      var c = ac();
      if (!c) return;
      var first = !unlocked;
      unlocked = true;
      if (first) hooks.forEach(function (h) { h(); });
      if (mode !== 'off' && el.paused) start();
    },
    onUnlock: function (h) { hooks.push(h); },
    unlocked: function () { return unlocked; },
    state: function () { return { mode: mode, track: current, paused: el.paused, unlocked: unlocked, volume: el.volume }; }
  };
})();
