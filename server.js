'use strict';
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { Game, DEFAULTS, cleanSettings } = require('./game');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const rooms = new Map();

app.use(express.static(path.join(__dirname, 'public')));
app.get('/qr', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 300);
  if (!text) return res.sendStatus(400);
  res.type('image/svg+xml').send(await QRCode.toString(text, { type: 'svg', margin: 1 }));
});

function newCode() {
  let code;
  do code = String(crypto.randomInt(10000, 100000)); while (rooms.has(code));
  return code;
}

const cleanName = (n) => String(n || '').trim().slice(0, 14) || 'لاعب';
const newPlayer = (name) => ({ name: cleanName(name), token: crypto.randomUUID(), socket: null });

function view(room, seat) {
  const g = room.game;
  return {
    code: room.code,
    you: seat,
    host: room.players.findIndex((p) => p.token === room.host),
    settings: room.settings,
    players: room.players.map((p, i) => ({
      name: p.name, online: !!p.socket, count: g ? g.hands[i].length : 0,
    })),
    game: g && {
      phase: g.phase, round: g.round, turn: g.turn, starters: g.starters,
      chain: g.chain, up: g.up, down: g.down, spinner: g.spinner,
      teams: g.teams, scores: g.scores, result: g.result, winner: g.winner, last: g.last,
      boneyard: g.boneyard.length,
      hand: g.hands[seat],
      moves: g.canAct(seat) ? g.moves(seat) : [],
      canAct: g.canAct(seat),
      // قطع الباقين تنكشف فقط بعد نهاية الجولة
      hands: g.phase === 'play' ? null : g.hands,
      timeLeft: room.deadline ? Math.max(0, room.deadline - Date.now()) : null,
    },
  };
}

function broadcast(room) {
  room.touched = Date.now();
  room.players.forEach((p, i) => { if (p.socket) io.to(p.socket).emit('state', view(room, i)); });
}

function armTimer(room) {
  clearTimeout(room.timeout);
  room.deadline = null;
  const g = room.game;
  if (!g || g.phase !== 'play' || !room.settings.timer) return;
  const ms = room.settings.timer * 1000;
  room.deadline = Date.now() + ms;
  room.timeout = setTimeout(() => {
    g.auto();
    armTimer(room);
    broadcast(room);
  }, ms);
}

io.on('connection', (socket) => {
  let room = null;
  let token = null;
  const seat = () => room.players.findIndex((p) => p.token === token);

  function attach(r, player) {
    if (room && room !== r) detach();
    room = r;
    token = player.token;
    player.socket = socket.id;
  }
  function detach() {
    const p = room && room.players[seat()];
    if (p && p.socket === socket.id) { p.socket = null; broadcast(room); }
  }

  // كل حدث يرجع {ok} أو {error}
  function on(event, fn) {
    socket.on(event, (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        reply({ ok: true, ...fn(data || {}) });
      } catch (e) {
        reply({ error: e.message });
      }
    });
  }
  function inRoom(event, fn) {
    on(event, (data) => {
      if (!room || seat() < 0) throw new Error('أنت مو داخل غرفة');
      fn(data, seat());
      broadcast(room);
    });
  }
  const hostOnly = () => { if (token !== room.host) throw new Error('بس صاحب الغرفة'); };
  const lobbyOnly = () => { if (room.game) throw new Error('اللعبة بدأت'); };

  on('create', (d) => {
    const player = newPlayer(d.name);
    const r = {
      code: newCode(), players: [player], host: player.token, game: null,
      settings: { ...DEFAULTS }, touched: Date.now(), deadline: null, timeout: null,
    };
    rooms.set(r.code, r);
    attach(r, player);
    setImmediate(broadcast, r);
    return { code: r.code, token };
  });

  on('join', (d) => {
    const r = rooms.get(String(d.code));
    if (!r) throw new Error('الغرفة غير موجودة');
    if (r.game) throw new Error('اللعبة بدأت');
    if (r.players.length >= 4) throw new Error('الغرفة ممتلئة');
    const player = newPlayer(d.name);
    r.players.push(player);
    attach(r, player);
    setImmediate(broadcast, r);
    return { code: r.code, token };
  });

  on('resume', (d) => {
    const r = rooms.get(String(d.code));
    const player = r && r.players.find((p) => p.token === d.token);
    if (!player) throw new Error('انتهت الجلسة');
    attach(r, player);
    setImmediate(broadcast, r);
    return { code: r.code, token };
  });

  inRoom('settings', (d) => {
    hostOnly(); lobbyOnly();
    const next = { ...room.settings, ...d };
    // تغيير نوع اللعب يرجع المجموع الافتراضي له
    if (d.mode && d.mode !== room.settings.mode) delete next.target;
    room.settings = cleanSettings(next);
  });
  inRoom('swap', (d) => {
    hostOnly(); lobbyOnly();
    const i = Number(d.seat);
    const p = room.players;
    if (Number.isInteger(i) && i > 0 && i < p.length) [p[i - 1], p[i]] = [p[i], p[i - 1]];
  });
  inRoom('kick', (d) => {
    hostOnly(); lobbyOnly();
    const p = room.players[Number(d.seat)];
    if (!p || p.token === room.host) return;
    if (p.socket) io.to(p.socket).emit('kicked');
    room.players.splice(Number(d.seat), 1);
  });
  inRoom('start', () => {
    hostOnly(); lobbyOnly();
    room.game = new Game(room.players.length, room.settings);
    armTimer(room);
  });
  inRoom('play', (d, s) => { room.game.play(s, d.tile, d.side); armTimer(room); });
  inRoom('draw', (d, s) => {
    const before = room.game.turn;
    room.game.draw(s);
    // السحب ما يعيد الوقت من جديد إلا إذا انتهت الجولة
    if (room.game.phase !== 'play' || before === null) armTimer(room);
  });
  inRoom('pass', (d, s) => { room.game.pass(s); armTimer(room); });
  inRoom('autoplay', () => {
    hostOnly();
    const g = room.game;
    const current = g && room.players[g.turn === null ? g.starters[0] : g.turn];
    if (!current || current.socket) throw new Error('اللاعب متصل');
    g.auto();
    armTimer(room);
  });
  inRoom('next', () => {
    if (!room.game || room.game.phase !== 'roundEnd') return;
    room.game.startRound();
    armTimer(room);
  });
  inRoom('again', () => {
    hostOnly();
    if (!room.game || room.game.phase !== 'gameOver') return;
    room.game = null;
    armTimer(room);
  });

  socket.on('disconnect', detach);
});

// حذف الغرف المهجورة بعد 6 ساعات
setInterval(() => {
  for (const [code, r] of rooms) {
    if (Date.now() - r.touched > 6 * 3600e3) { clearTimeout(r.timeout); rooms.delete(code); }
  }
}, 600e3).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`http://localhost:${PORT}`));
