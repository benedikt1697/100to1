/* Запуск: node test/logic.test.js */
var assert = require('assert');
var L = require('../js/logic.js');

/* файл с процентами: parseContent сам считает очки по популярности (A=3, B=2, C=1 / X=3, Y=2, Z=1) */
var questions = L.parseContent([
  { type: 'choice', question: 'q1', answers: [{ text: 'A', pct: 40 }, { text: 'B', pct: 35 }, { text: 'C', pct: 25 }] },
  { type: 'free', question: 'q2', answers: [{ text: 'X', pct: 50 }, { text: 'Y', pct: 30 }, { text: 'Z', pct: 20 }] }
]).questions;
assert.deepStrictEqual(questions[0].answers.map(function (a) { return a.pts; }), [3, 2, 1]);
var cfg = { defaultSeconds: 60 };
var s;

// lobby -> answering
s = L.normalize(null);
assert.strictEqual(s.phase, 'lobby');
assert.deepStrictEqual(s.misses, []);
L.startRound(s, 0, 1000, L.secondsFor(questions[0], cfg));
assert.strictEqual(s.phase, 'answering');
assert.strictEqual(s.deadline, 61000);
assert.strictEqual(L.isTimeUp(s, 60999), false);
assert.strictEqual(L.isTimeUp(s, 61000), true);
assert.strictEqual(L.totals(s, questions, 3).join(), '0,0,0');

// choice: credit is automatic, points appear only when the line is revealed
L.closeRound(s, [1, null, 0], questions[0]);
assert.deepStrictEqual(s.answers, [1, null, 0]);
assert.deepStrictEqual(s.credits, [1, -1, 0]);
assert.deepStrictEqual(s.misses, []);
assert.strictEqual(L.totals(s, questions, 3).join(), '0,0,0');
L.reveal(s, 0);
assert.strictEqual(L.totals(s, questions, 3).join(), '0,0,3');
L.reveal(s, 1);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,3');
L.reveal(s, 1);
assert.deepStrictEqual(s.revealed, [0, 1]);

// неугадавшая команда видна игрокам только после «открыть ответ» ведущего
assert.strictEqual(L.revealMiss(s, 1), s);
L.revealMiss(s, 1);
assert.deepStrictEqual(s.misses, [1]);

// next round keeps the score
L.finishRound(s);
assert.strictEqual(s.history.length, 1);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,3');
assert.deepStrictEqual(s.misses, [], 'переход к следующему вопросу сбрасывает открытия «мимо»');
L.startRound(s, 1, 2000, 60);
assert.strictEqual(L.isTimeUp(s, 5000), false);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,3');

// free: the host judges against the lines
L.closeRound(s, ['  y  ', '', 'X'], questions[1]);
assert.deepStrictEqual(s.answers, ['y', null, 'X']);
assert.deepStrictEqual(s.credits, [null, -1, null], 'free: ответившие ждут судью, без ответа — сразу мимо');
L.judge(s, 2, 0); L.judge(s, 0, -1);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,3');
L.reveal(s, 0);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,6');
assert.strictEqual(L.answerText(s.answers[1], questions[1]), 'Нет ответа');
assert.strictEqual(L.answerText(2, questions[0]), 'C');
assert.strictEqual(L.answerText(null, questions[0]), 'Нет ответа');

// finish
L.finishRound(s); s.phase = 'final';
assert.strictEqual(s.history.length, 2);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,6');

// skipping: a skipped question never comes back, the rest keep their order
s = L.normalize(null);
assert.strictEqual(s.music, true);
assert.deepStrictEqual(L.upcoming(s, 3), [0, 1, 2]);
L.startRound(s, 1, 0, 30); s.skipped.push(1); L.finishRound(s);
assert.strictEqual(L.nextIndex(s, 3), 2);
assert.deepStrictEqual(L.upcoming(s, 3), [2]);
s.skipped.push(2);
assert.strictEqual(L.nextIndex(s, 3), -1);
assert.strictEqual(L.secondsFor({ seconds: 0 }, { defaultSeconds: 30 }), 30);

// config validation
assert.strictEqual(L.validateQuestions(questions), null);
assert.ok(L.validateQuestions([]));
assert.ok(L.validateQuestions([{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 101 }, { text: 'b', pct: 5 }] }]));
assert.ok(L.validateQuestions([{ type: 'free', question: 'q', answers: [{ text: 'a', pct: 10 }] }]));
assert.strictEqual(L.secondsFor({ seconds: 0 }, cfg), 60);
assert.strictEqual(L.secondsFor({ seconds: 90 }, cfg), 90);

// content file: same rules as in server.py (validate_content)
var full = [
  { type: 'choice', question: 'q1', seconds: 45, image: 'tree.png', answers: [{ text: 'A', pct: 40, image: 'meme-1.jpg' }, { text: 'B', pct: 35 }] },
  { type: 'free', question: 'q2', placeholder: 'Напишите', answers: [{ text: 'X', pct: 50 }, { text: 'Y', pct: 30 }, { text: 'Z', pct: 20 }] }
];
assert.deepStrictEqual(L.parseContent(full), { settings: {}, questions: full, rounds: [] });
assert.deepStrictEqual(L.parseContent({ settings: { teamCount: 4, defaultSeconds: 20 }, questions: full }).settings, { teamCount: 4, defaultSeconds: 20 });
assert.deepStrictEqual(L.parseContent({ settings: { junk: 1 }, questions: full }).settings, {});

// тематические раунды: вопросы склеиваются в один список, метаданные раундов возвращаются отдельно
var validQ = { type: 'choice', question: 'q', answers: [{ text: 'a', pts: 2 }, { text: 'b', pts: 1 }] };
var rd = L.parseContent({ rounds: [
  { title: 'Стол', questions: [validQ] },
  { title: 'Тренды', questions: [validQ, validQ] }
] });
assert.deepStrictEqual(rd.rounds, [{ title: 'Стол', start: 0, count: 1 }, { title: 'Тренды', start: 1, count: 2 }]);
assert.strictEqual(rd.questions.length, 3);

// файл с готовыми очками: parseContent их не трогает, «rare» включается флагом
var byPts = L.parseContent([
  { type: 'choice', question: 'наоборот', rare: true, answers: [{ text: 'A', pts: 5 }, { text: 'B', pts: 2 }, { text: 'C', pts: 1 }] }
]).questions[0];
assert.deepStrictEqual(byPts.answers.map(function (a) { return a.pts; }), [5, 2, 1]);
assert.strictEqual(byPts.rare, true);

var badContent = [
  null, {}, { settings: {} }, 'x', [[]],
  [{ type: 'quiz', question: 'q', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: ' ', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 10 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 101 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pts: 0 }, { text: 'b', pts: 5 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pts: 2 }, { text: 'b', pts: 'x' }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pts: 2 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a' }, { text: 'b' }] }],
  [{ type: 'choice', question: 'q', rare: 'yes', answers: [{ text: 'a', pts: 2 }, { text: 'b', pts: 1 }] }],
  [{ type: 'choice', question: 'q', image: 'мем.png', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 10, image: 'a.png/../../x' }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', seconds: 2, answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  { settings: { teamCount: 0 }, questions: full },
  { settings: { defaultSeconds: 900 }, questions: full },
  { settings: [], questions: full },
  { rounds: [{ title: '', questions: [validQ] }, { title: 'x', questions: [validQ] }] },
  { rounds: [{ title: 'x' }, { title: 'y', questions: [validQ] }] },
  { rounds: [{ title: 'x', questions: [] }, { title: 'y', questions: [validQ] }] },
  { rounds: [{ title: 'x', questions: [validQ] }] }
];
badContent.forEach(function (doc) { assert.throws(function () { L.parseContent(doc); }, Error); });
// the message names the exact question and variant
assert.throws(function () {
  L.parseContent([full[0], { type: 'free', question: 'q', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 'x' }] }]);
}, /Вопрос 2: вариант 2: процент/);

// totals survive a missing question (content is still on its way from the server)
assert.deepStrictEqual(L.totals({ history: [{ round: 0, answers: [1], credits: [1], revealed: [1] }], phase: 'lobby' }, [], 2), [0, 0]);
assert.strictEqual(L.answerText(1, undefined), 'Нет ответа');

// голосование в команде: побеждает вариант большинства, при равенстве — тот, что выбрали первым
var v = function (a, t) { return { a: a, t: t }; };
assert.deepStrictEqual(L.voteTally([v(1, 30), v(0, 10), v(1, 50), v(2, 5)], 3), { winner: 1, votes: 2, voted: 4, tie: false });
assert.deepStrictEqual(L.voteTally([v(1, 30), v(0, 10)], 3), { winner: 0, votes: 1, voted: 2, tie: true });
assert.deepStrictEqual(L.voteTally([], 3), { winner: null, votes: 0, voted: 0, tie: false });
assert.strictEqual(L.voteTally([v(7, 1), 'x', null], 3).voted, 0, 'голоса за несуществующие варианты не считаются');

// после вопроса — таблица счёта: прирост за только что сыгранный вопрос, сумма — за всю игру
s = L.normalize(null);
L.startRound(s, 0, 0, 30);
L.closeRound(s, [1, null, 0], questions[0]); L.reveal(s, 1);
L.finishRound(s); s.phase = 'scores';
assert.deepStrictEqual(L.lastDelta(s, questions, 3), [2, 0, 0]);
assert.strictEqual(L.totals(s, questions, 3).join(), '2,0,0', 'в фазе scores сыгранный вопрос уже в истории и считается один раз');
L.startRound(s, 1, 100000, 30);
assert.deepStrictEqual(L.lastDelta(s, questions, 3), [0, 0, 0], 'во время следующего вопроса прироста нет');

console.log('OK: logic tests passed');
