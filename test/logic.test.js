/* Запуск: node test/logic.test.js */
var assert = require('assert');
var L = require('../js/logic.js');

var questions = [
  { type: 'choice', question: 'q1', answers: [{ text: 'A', pct: 40 }, { text: 'B', pct: 35 }, { text: 'C', pct: 25 }] },
  { type: 'free', question: 'q2', answers: [{ text: 'X', pct: 50 }, { text: 'Y', pct: 30 }, { text: 'Z', pct: 20 }] }
];
var cfg = { defaultSeconds: 60 };
var s;

// lobby -> answering
s = L.normalize(null);
assert.strictEqual(s.phase, 'lobby');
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
assert.strictEqual(L.totals(s, questions, 3).join(), '0,0,0');
L.reveal(s, 0);
assert.strictEqual(L.totals(s, questions, 3).join(), '0,0,40');
L.reveal(s, 1);
assert.strictEqual(L.totals(s, questions, 3).join(), '35,0,40');
L.reveal(s, 1);
assert.deepStrictEqual(s.revealed, [0, 1]);

// next round keeps the score
L.finishRound(s);
assert.strictEqual(s.history.length, 1);
assert.strictEqual(L.totals(s, questions, 3).join(), '35,0,40');
L.startRound(s, 1, 2000, 60);
assert.strictEqual(L.isTimeUp(s, 5000), false);
assert.strictEqual(L.totals(s, questions, 3).join(), '35,0,40');

// free: the host judges against the lines
L.closeRound(s, ['  y  ', '', 'X'], questions[1]);
assert.deepStrictEqual(s.answers, ['y', null, 'X']);
assert.deepStrictEqual(s.credits, [null, -1, null], 'free: ответившие ждут судью, без ответа — сразу мимо');
L.judge(s, 2, 0); L.judge(s, 0, -1);
assert.strictEqual(L.totals(s, questions, 3).join(), '35,0,40');
L.reveal(s, 0);
assert.strictEqual(L.totals(s, questions, 3).join(), '35,0,90');
assert.strictEqual(L.answerText(s.answers[1], questions[1]), 'Нет ответа');
assert.strictEqual(L.answerText(2, questions[0]), 'C');
assert.strictEqual(L.answerText(null, questions[0]), 'Нет ответа');

// finish
L.finishRound(s); s.phase = 'final';
assert.strictEqual(s.history.length, 2);
assert.strictEqual(L.totals(s, questions, 3).join(), '35,0,90');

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
assert.ok(L.validateQuestions([{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 101 }] }]));
assert.ok(L.validateQuestions([{ type: 'free', question: 'q', answers: [{ text: 'a', pct: 10 }] }]));
assert.strictEqual(L.secondsFor({ seconds: 0 }, cfg), 60);
assert.strictEqual(L.secondsFor({ seconds: 90 }, cfg), 90);

// content file: same rules as in server.py (validate_content)
var full = [
  { type: 'choice', question: 'q1', seconds: 45, image: 'tree.png', answers: [{ text: 'A', pct: 40, image: 'meme-1.jpg' }, { text: 'B', pct: 35 }] },
  { type: 'free', question: 'q2', placeholder: 'Напишите', answers: [{ text: 'X', pct: 50 }, { text: 'Y', pct: 30 }, { text: 'Z', pct: 20 }] }
];
assert.deepStrictEqual(L.parseContent(full), { settings: {}, questions: full });
assert.deepStrictEqual(L.parseContent({ settings: { teamCount: 4, defaultSeconds: 20 }, questions: full }).settings, { teamCount: 4, defaultSeconds: 20 });
assert.deepStrictEqual(L.parseContent({ settings: { junk: 1 }, questions: full }).settings, {});
var badContent = [
  null, {}, { settings: {} }, 'x', [[]],
  [{ type: 'quiz', question: 'q', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: ' ', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 10 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 101 }] }],
  [{ type: 'choice', question: 'q', image: 'мем.png', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', answers: [{ text: 'a', pct: 10, image: 'a.png/../../x' }, { text: 'b', pct: 5 }] }],
  [{ type: 'choice', question: 'q', seconds: 2, answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 5 }] }],
  { settings: { teamCount: 0 }, questions: full },
  { settings: { defaultSeconds: 900 }, questions: full },
  { settings: [], questions: full }
];
badContent.forEach(function (doc) { assert.throws(function () { L.parseContent(doc); }, Error); });
// the message names the exact question and variant
assert.throws(function () {
  L.parseContent([full[0], { type: 'free', question: 'q', answers: [{ text: 'a', pct: 10 }, { text: 'b', pct: 'x' }] }]);
}, /Вопрос 2: вариант 2: процент/);

// totals survive a missing question (content is still on its way from the server)
assert.deepStrictEqual(L.totals({ history: [{ round: 0, answers: [1], credits: [1], revealed: [1] }], phase: 'lobby' }, [], 2), [0, 0]);
assert.strictEqual(L.answerText(1, undefined), 'Нет ответа');

console.log('OK: logic tests passed');
