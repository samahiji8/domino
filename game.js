// محرك قوانين الدومينو - بدون أي اعتماد على الشبكة
'use strict';

// إذا تبي الجهتين العلوية والسفلية تنفتح فقط بعد تغطية اليمين واليسار خلها true
const SPINNER_NEEDS_SIDES = false;

const DEFAULTS = { mode: 'classic', target: 101, drawMode: 'draw', blockRule: 'team', timer: 0, branches: 2 };

function cleanSettings(s = {}) {
  const mode = s.mode === 'american' ? 'american' : 'classic';
  let target = Math.floor(Number(s.target));
  if (!(target >= 10 && target <= 1000)) target = mode === 'american' ? 151 : 101;
  return {
    mode,
    target,
    drawMode: s.drawMode === 'pass' ? 'pass' : 'draw',
    blockRule: s.blockRule === 'player' ? 'player' : 'team',
    branches: Number(s.branches) === 4 ? 4 : 2, // أمريكاني: جهات أول دبل
    timer: [0, 15, 30, 60].includes(Number(s.timer)) ? Number(s.timer) : 0,
  };
}

const pips = (hand) => hand.reduce((n, t) => n + t[0] + t[1], 0);
const same = (x, y) => (x[0] === y[0] && x[1] === y[1]) || (x[0] === y[1] && x[1] === y[0]);

function shuffledDeck(rnd) {
  const d = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) d.push([a, b]);
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

class Game {
  constructor(playerCount, settings, rnd = Math.random) {
    if (![2, 3, 4].includes(playerCount)) throw new Error('عدد اللاعبين من 2 إلى 4');
    this.n = playerCount;
    this.settings = cleanSettings(settings);
    this.rnd = rnd;
    this.teams = this.n === 4 ? [[0, 2], [1, 3]] : Array.from({ length: this.n }, (_, i) => [i]);
    this.scores = this.teams.map(() => 0);
    this.round = 0;
    this.nextStarters = null;
    this.winner = null;
    this.startRound();
  }

  teamOf(seat) { return this.teams.findIndex((t) => t.includes(seat)); }

  startRound() {
    const deck = shuffledDeck(this.rnd);
    this.round++;
    this.hands = Array.from({ length: this.n }, () => deck.splice(0, 7));
    this.boneyard = deck;
    this.chain = [];      // [يسار, يمين] لكل قطعة، من اليسار لليمين
    this.up = [];         // [داخلي, خارجي]
    this.down = [];
    this.spinner = null;  // مكان أول دبل داخل chain (أمريكاني فقط)
    this.result = null;
    this.last = null;
    this.phase = 'play';
    this.required = null;

    if (this.nextStarters) {
      // أي لاعب من الفريق الفائز يقدر يبدأ
      this.starters = [...this.nextStarters];
      this.turn = this.starters.length === 1 ? this.starters[0] : null;
    } else {
      // الجولة الأولى: 6-6 ثم أعلى دبل ثم أعلى قطعة
      let best = null;
      this.hands.forEach((hand, seat) => hand.forEach((t) => {
        const rank = (t[0] === t[1] ? 100 : 0) + t[0] + t[1] + t[1] / 10;
        if (!best || rank > best.rank) best = { rank, seat, tile: t };
      }));
      this.starters = [best.seat];
      this.turn = best.seat;
      this.required = best.tile;
    }
  }

  canAct(seat) {
    if (this.phase !== 'play') return false;
    return this.turn === null ? this.starters.includes(seat) : this.turn === seat;
  }

  openEnds() {
    if (!this.chain.length) return {};
    const ends = { left: this.chain[0][0], right: this.chain[this.chain.length - 1][1] };
    if (this.spinner !== null) {
      const v = this.chain[this.spinner][0];
      const sidesCovered = this.spinner > 0 && this.spinner < this.chain.length - 1;
      if (!SPINNER_NEEDS_SIDES || sidesCovered) {
        ends.up = this.up.length ? this.up[this.up.length - 1][1] : v;
        ends.down = this.down.length ? this.down[this.down.length - 1][1] : v;
      }
    }
    return ends;
  }

  // كل الحركات الممكنة للاعب
  moves(seat) {
    const out = [];
    const ends = this.openEnds();
    for (const tile of this.hands[seat]) {
      if (!this.chain.length) {
        if (!this.required || same(tile, this.required)) out.push({ tile, side: 'first' });
        continue;
      }
      for (const [side, v] of Object.entries(ends)) {
        if (tile[0] === v || tile[1] === v) out.push({ tile, side });
      }
    }
    return out;
  }

  // مجموع الأطراف المفتوحة (الدبل على الطرف ينحسب بنصفيه)
  endsSum() {
    const c = this.chain;
    if (c.length === 1) return c[0][0] + c[0][1];
    const val = (outer, t) => (t[0] === t[1] ? outer * 2 : outer);
    let sum = val(c[0][0], c[0]) + val(c[c.length - 1][1], c[c.length - 1]);
    for (const arm of [this.up, this.down]) {
      if (arm.length) sum += val(arm[arm.length - 1][1], arm[arm.length - 1]);
    }
    return sum;
  }

  play(seat, tile, side) {
    this.must(this.canAct(seat), 'مو دورك');
    const move = this.moves(seat).find((m) => same(m.tile, tile) && m.side === side);
    this.must(move, 'هالقطعة ما تركب هنا');
    const [a, b] = move.tile;
    const v = this.openEnds()[side];
    const other = a === v ? b : a;

    if (side === 'first') {
      this.chain.push([a, b]);
      this.starters = [seat];
    } else if (side === 'left') {
      this.chain.unshift([other, v]);
      if (this.spinner !== null) this.spinner++;
    } else if (side === 'right') {
      this.chain.push([v, other]);
    } else {
      this[side].push([v, other]);
    }

    if (this.settings.mode === 'american' && this.settings.branches === 4 && this.spinner === null && a === b) {
      this.spinner = side === 'left' ? 0 : this.chain.length - 1;
    }

    this.turn = seat;
    this.required = null;
    this.hands[seat].splice(this.hands[seat].indexOf(move.tile), 1);
    this.last = { seat, type: 'play', tile: [a, b], points: 0 };

    if (this.settings.mode === 'american') {
      const sum = this.endsSum();
      if (sum > 0 && sum % 5 === 0) {
        const team = this.teamOf(seat);
        this.scores[team] += sum;
        this.last.points = sum;
        if (this.scores[team] >= this.settings.target) return this.finishGame(team, 'points', seat);
      }
    }

    if (!this.hands[seat].length) return this.endRound('domino', this.teamOf(seat), seat);
    this.advance();
  }

  draw(seat) {
    this.must(this.canAct(seat) && this.chain.length, 'مو دورك');
    this.must(this.settings.drawMode === 'draw' && this.boneyard.length, 'ما تقدر تسحب');
    this.must(!this.moves(seat).length, 'عندك قطعة تركب');
    this.hands[seat].push(this.boneyard.pop());
    this.last = { seat, type: 'draw' };
    this.checkBlocked();
  }

  pass(seat) {
    this.must(this.canAct(seat) && this.chain.length, 'مو دورك');
    this.must(!this.moves(seat).length, 'عندك قطعة تركب');
    this.must(this.settings.drawMode === 'pass' || !this.boneyard.length, 'لازم تسحب');
    this.last = { seat, type: 'pass' };
    this.advance();
  }

  // يلعب عن اللاعب إذا خلص وقته
  auto() {
    if (this.phase !== 'play') return;
    const seat = this.turn === null ? this.starters[0] : this.turn;
    while (!this.moves(seat).length && this.settings.drawMode === 'draw' && this.boneyard.length && this.phase === 'play') {
      this.draw(seat);
    }
    if (this.phase !== 'play') return;
    const moves = this.moves(seat);
    if (!moves.length) return this.pass(seat);
    moves.sort((x, y) => (y.tile[0] + y.tile[1]) - (x.tile[0] + x.tile[1]));
    this.play(seat, moves[0].tile, moves[0].side);
  }

  advance() {
    this.turn = (this.turn + 1) % this.n;
    this.checkBlocked();
  }

  checkBlocked() {
    if (this.settings.drawMode === 'draw' && this.boneyard.length) return;
    if (this.hands.some((_, s) => this.moves(s).length)) return;
    const teamPips = this.teams.map((t) => t.reduce((n, s) => n + pips(this.hands[s]), 0));
    const values = this.n === 4 && this.settings.blockRule === 'player'
      ? this.hands.map((h, s) => ({ team: this.teamOf(s), v: pips(h) }))
      : teamPips.map((v, team) => ({ team, v }));
    const min = Math.min(...values.map((x) => x.v));
    const winners = [...new Set(values.filter((x) => x.v === min).map((x) => x.team))];
    this.endRound('blocked', winners.length === 1 ? winners[0] : null, null);
  }

  endRound(reason, team, seat) {
    let points = 0;
    if (team !== null) {
      this.teams.forEach((t, i) => {
        if (i !== team) t.forEach((s) => { points += pips(this.hands[s]); });
      });
      if (this.settings.mode === 'american') points = Math.round(points / 5) * 5;
      this.scores[team] += points;
      this.nextStarters = seat === null
        ? [...this.teams[team]]
        : [seat, ...this.teams[team].filter((s) => s !== seat)];
    } else {
      this.nextStarters = [...this.starters]; // تعادل: نفس اللي بدأ
    }
    this.result = { reason, team, points };
    this.phase = 'roundEnd';
    if (team !== null && this.scores[team] >= this.settings.target) this.finishGame(team, reason, seat, points);
  }

  finishGame(team, reason, seat, points = this.last.points) {
    this.winner = team;
    this.result = { reason, team, points };
    this.phase = 'gameOver';
  }

  must(ok, msg) { if (!ok) throw new Error(msg); }
}

module.exports = { Game, DEFAULTS, cleanSettings, pips };
