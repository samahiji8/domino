'use strict';
const assert = require('assert');
const { Game } = require('./game');

let games = 0;
for (const players of [2, 3, 4]) {
  for (const mode of ['classic', 'american']) {
    for (const drawMode of ['draw', 'pass']) {
      for (const blockRule of ['team', 'player']) {
        for (let k = 0; k < 150; k++) {
          const branches = k % 2 ? 4 : 2;
          const g = new Game(players, { mode, drawMode, blockRule, branches });
          let steps = 0;
          while (g.phase !== 'gameOver') {
            assert(++steps < 20000, 'اللعبة علقت');
            if (g.phase === 'roundEnd') { g.startRound(); continue; }
            g.auto();
            if (mode === 'classic' || branches === 2) assert.strictEqual(g.up.length + g.down.length, 0);
            const all = [...g.hands.flat(), ...g.boneyard, ...g.chain, ...g.up, ...g.down];
            assert.strictEqual(all.length, 28);
            assert.strictEqual(new Set(all.map((t) => [...t].sort().join())).size, 28);
            g.chain.forEach((t, i) => i && assert.strictEqual(t[0], g.chain[i - 1][1]));
          }
          assert(g.scores[g.winner] >= g.settings.target);
          games++;
        }
      }
    }
  }
}

// حساب الخمسات
const g = new Game(2, { mode: 'american', branches: 4 });
g.required = null; g.turn = 0; g.starters = [0];
g.hands = [[[5, 5], [0, 1]], [[5, 0], [2, 2]]];
g.play(0, [5, 5], 'first');
assert.strictEqual(g.scores[0], 10);
g.play(1, [5, 0], 'right');
assert.strictEqual(g.scores[1], 10);
assert.deepStrictEqual(Object.keys(g.openEnds()).sort(), ['down', 'left', 'right', 'up']);
assert.strictEqual(new Game(2, { mode: 'american' }).settings.target, 151);
assert.strictEqual(new Game(2, {}).settings.target, 101);
// جهتين فقط: الكلاسيك، والأمريكاني الافتراضي
for (const mode of ['classic', 'american']) {
  const t = new Game(2, { mode });
  t.required = null; t.turn = 0; t.starters = [0];
  t.hands = [[[6, 6], [0, 1]], [[6, 4], [2, 2]]];
  t.play(0, [6, 6], 'first');
  assert.deepStrictEqual(Object.keys(t.openEnds()).sort(), ['left', 'right']);
}
console.log(`نجحت ${games} لعبة كاملة بكل الإعدادات`);
