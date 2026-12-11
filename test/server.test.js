import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import { createTopplServer } from '../server.js';

async function fixture(t, options = {}) {
  const instance = createTopplServer(options);
  instance.server.listen(0, '127.0.0.1');
  await once(instance.server, 'listening');
  const address = instance.server.address();
  const base = `http://127.0.0.1:${address.port}`;
  t.after(() => instance.close());
  async function post(route, body = {}, cookie = '') {
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
    return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie, data: await response.json() };
  }
  async function connect(result) {
    const ws = new WebSocket(`${base.replace('http:', 'ws:')}/ws?room=${result.data.roomCode}&playerId=${result.data.playerId}`, { headers: { Cookie: result.cookie } });
    const queue = [];
    const waiters = [];
    ws.on('message', raw => {
      const message = JSON.parse(raw.toString());
      const index = waiters.findIndex(w => w.type === message.type);
      if (index >= 0) { const [waiter] = waiters.splice(index, 1); clearTimeout(waiter.timer); waiter.resolve(message); }
      else queue.push(message);
    });
    ws.next = type => {
      const index = queue.findIndex(m => m.type === type);
      if (index >= 0) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { type, resolve, timer: setTimeout(() => { waiters.splice(waiters.indexOf(waiter), 1); reject(new Error(`Missing ${type}`)); }, 2500) };
        waiters.push(waiter);
      });
    };
    ws.sendMessage = message => ws.send(JSON.stringify(message));
    await once(ws, 'open');
    await ws.next('room.joined');
    return ws;
  }
  const host = await post('/api/rooms', { name: 'Madeline' });
  const guest = await post(`/api/rooms/${host.data.roomCode}/join`, { name: 'Alex' });
  return { ...instance, base, post, connect, host, guest };
}

test('creates short rooms without accounts and stores names only in public room session state', async t => {
  const f = await fixture(t);
  assert.equal(f.host.status, 201);
  assert.match(f.host.data.roomCode, /^\d{4}$/);
  assert.equal(f.host.data.room.players[0].name, 'Madeline');
  const response = await fetch(`${f.base}/api/rooms/${f.host.data.roomCode.toLowerCase()}`);
  const room = await response.json();
  assert.equal(room.players.length, 2);
  assert.equal(room.players[1].number, 2);
  assert.equal(room.turnPlayerId, f.host.data.playerId);
  assert.equal(room.settingsPlayerId, f.host.data.playerId);
  assert.equal(room.players[0].sessionKey, undefined);
  const blank = await f.post('/api/rooms');
  assert.equal(blank.status, 400);
  assert.match(blank.data.message, /name/i);
});

test('adds room chat without changing the synchronized tower state', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  host.sendMessage({ type: 'chat.message', text: 'Nice pull!' });
  const message = await guest.next('chat.message');
  assert.equal(message.message.name, 'Madeline');
  assert.equal(message.message.text, 'Nice pull!');
  assert.equal(f.rooms.get(f.host.data.roomCode).state, null);
  assert.equal(f.rooms.get(f.host.data.roomCode).version, 0);
});

test('only the active player can submit state', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  guest.sendMessage({ type: 'state.update', action: 'pull', state: { tower: [1] } });
  assert.equal((await guest.next('room.error')).message, 'It is not your turn.');
  assert.equal(f.rooms.get(f.host.data.roomCode).state, null);
  host.close();
});

test('broadcasts the same accepted tower state to other computers with increasing versions', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const state = { tower: [{ blocks: [1, 2, 3] }], phase: 'carry' };
  host.sendMessage({ type: 'state.update', action: 'pull', state });
  const update = await guest.next('state.update');
  assert.deepEqual(update.state, state);
  assert.equal(update.version, 1);
  assert.equal(update.playerId, f.host.data.playerId);
  assert.deepEqual(f.rooms.get(f.host.data.roomCode).state, state);
});

test('turn advances in server join order after a completed move', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  host.sendMessage({ type: 'state.update', action: 'drop', state: { moves: 1 } });
  host.sendMessage({ type: 'turn.advance' });
  const turn = await guest.next('turn.update');
  assert.equal(turn.turnPlayerId, f.guest.data.playerId);
  host.sendMessage({ type: 'state.update', action: 'pull', state: { moves: 99 } });
  assert.equal((await host.next('room.error')).message, 'It is not your turn.');
  assert.equal(f.rooms.get(f.host.data.roomCode).state.moves, 1);
});

test('cannot advance a turn without placing or dropping', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  host.sendMessage({ type: 'turn.advance' });
  assert.match((await host.next('room.error')).message, /Complete a place or drop/);
  assert.equal(f.rooms.get(f.host.data.roomCode).turnPlayerId, f.host.data.playerId);
});

test('only the starter of the current game can change settings, even during another player’s turn', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const settings = { turnSeconds: 25, specialBlocks: true };
  guest.sendMessage({ type: 'settings.update', settings });
  assert.match((await guest.next('room.error')).message, /Only the player who started this game/);
  host.sendMessage({ type: 'settings.update', settings: { ...settings, turnSeconds: 601 } });
  await host.next('room.error');
  host.sendMessage({ type: 'state.update', action: 'drop', state: { phase: 'pull', moves: 1 } });
  host.sendMessage({ type: 'turn.advance' });
  await guest.next('turn.update');
  host.sendMessage({ type: 'settings.update', settings });
  const [{ room }] = await Promise.all([guest.next('settings.update'), host.next('settings.update')]);
  assert.deepEqual(room.settings, settings);
  assert.equal(room.turnPlayerId, f.guest.data.playerId);
  assert.ok(room.turn.deadline > room.serverTime);

  guest.sendMessage({ type: 'state.update', action: 'fall', state: { phase: 'end' } });
  guest.sendMessage({ type: 'game.rematch', state: { phase: 'pull', moves: 0 } });
  const rematch = await host.next('game.rematch');
  assert.equal(rematch.room.settingsPlayerId, f.guest.data.playerId);
  assert.deepEqual(rematch.room.settings, settings);
  host.sendMessage({ type: 'game.rematch', state: { phase: 'pull', moves: 0 } });
  assert.match((await host.next('room.error')).message, /rematch is not ready/);
  host.sendMessage({ type: 'settings.update', settings: { turnSeconds: 0, specialBlocks: false } });
  assert.match((await host.next('room.error')).message, /Only the player who started this game/);
  guest.sendMessage({ type: 'settings.update', settings: { turnSeconds: 0, specialBlocks: false } });
  const updated = (await host.next('settings.update')).room;
  assert.deepEqual(updated.settings, { turnSeconds: 0, specialBlocks: false });
  assert.equal(updated.settingsPlayerId, f.guest.data.playerId);
});

test('an expired turn ends the game even if the player is carrying a block', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  host.sendMessage({ type: 'state.update', action: 'init', state: { phase: 'pull', moves: 0 } });
  host.sendMessage({ type: 'settings.update', settings: { turnSeconds: 1, specialBlocks: true } });
  const initial = (await host.next('settings.update')).room;
  host.sendMessage({ type: 'state.update', action: 'extract', turnNumber: initial.turn.number, state: { phase: 'carry', held: { id: 1 }, moves: 0 } });
  const { room } = await guest.next('turn.update');
  assert.equal(room.state.phase, 'end');
  assert.equal(room.state.timedOutPlayerId, f.host.data.playerId);
  assert.equal(room.state.held.id, 1);
  assert.equal(room.turn.deadline, null);
  assert.deepEqual((await host.next('turn.update')).room.state, room.state);
  host.sendMessage({ type: 'state.update', action: 'move', turnNumber: initial.turn.number, state: { phase: 'pull', moves: 1 } });
  host.sendMessage({ type: 'ping' });
  await host.next('pong');
  const publicState = await (await fetch(`${f.base}/api/rooms/${f.host.data.roomCode}`)).json();
  assert.deepEqual(publicState.state, room.state);

  const nextState = { phase: 'pull', moves: 0 };
  guest.sendMessage({ type: 'game.rematch', state: nextState });
  const rematch = (await host.next('game.rematch')).room;
  assert.deepEqual(rematch.state, nextState);
  assert.deepEqual(rematch.settings, room.settings);
  assert.equal(rematch.turnPlayerId, f.guest.data.playerId);
  assert.ok(rematch.turn.deadline > rematch.serverTime);
});

test('room members see the same special blocks and rematches mark different blocks', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const settings = { turnSeconds: 30, specialBlocks: true };

  async function updateSettings(changes) {
    host.sendMessage({ type: 'settings.update', settings: { ...settings, ...changes } });
    const [hostView, guestView] = await Promise.all([host.next('settings.update'), guest.next('settings.update')]);
    assert.deepEqual(hostView.room.specialBlocks, guestView.room.specialBlocks);
    return hostView.room.specialBlocks;
  }

  function checkLayout(blocks) {
    assert.deepEqual(Object.values(blocks).sort(), ['double', 'double', 'reverse', 'reverse', 'skip', 'skip', 'time', 'time']);
    const ids = Object.keys(blocks).map(Number);
    assert.ok(ids.every(id => id >= 0 && id < 27));
    assert.equal(new Set(ids.map(id => Math.floor(id / 3))).size, 8);
  }

  const first = await updateSettings();
  checkLayout(first);
  const untimed = await updateSettings({ turnSeconds: 0 });
  assert.deepEqual(untimed, Object.fromEntries(Object.entries(first).filter(([, effect]) => effect !== 'time')));
  assert.deepEqual(await updateSettings({ specialBlocks: false }), {});
  assert.deepEqual(await updateSettings(), first);

  host.sendMessage({ type: 'state.update', action: 'fall', state: { phase: 'end' } });
  await guest.next('state.update');
  guest.sendMessage({ type: 'game.rematch', state: { phase: 'pull', moves: 0 } });
  const [hostRematch, guestRematch] = await Promise.all([host.next('game.rematch'), guest.next('game.rematch')]);
  const next = hostRematch.room.specialBlocks;
  assert.deepEqual(next, guestRematch.room.specialBlocks);
  checkLayout(next);
  assert.ok(Object.keys(next).every(id => !Object.hasOwn(first, id)));
  const response = await fetch(`${f.base}/api/rooms/${f.host.data.roomCode}`);
  assert.deepEqual((await response.json()).specialBlocks, next);
});

test('special blocks apply to the room order and refresh the clock for a double pull', async t => {
  let time = 1000;
  const f = await fixture(t, { now: () => time });
  const third = await f.post(`/api/rooms/${f.host.data.roomCode}/join`, { name: 'Sam' });
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const other = await f.connect(third);
  host.sendMessage({ type: 'state.update', action: 'init', state: { phase: 'pull', moves: 0 } });
  host.sendMessage({ type: 'settings.update', settings: { turnSeconds: 0, specialBlocks: true } });
  const untimed = (await host.next('settings.update')).room;
  assert.deepEqual(new Set(Object.values(untimed.specialBlocks)), new Set(['double', 'skip', 'reverse']));
  host.sendMessage({ type: 'settings.update', settings: { turnSeconds: 30, specialBlocks: true } });
  let room = (await host.next('settings.update')).room;
  assert.equal(room.timeBonusSeconds, 5);
  const blockId = effect => Number(Object.keys(room.specialBlocks).find(id => room.specialBlocks[id] === effect));
  let regularId = 0;
  while (Object.hasOwn(room.specialBlocks, regularId)) regularId++;
  let moves = 0;
  async function move(ws, id) {
    time += 1000;
    const turnNumber = room.turn.number;
    ws.sendMessage({ type: 'state.update', action: 'extract', turnNumber, state: { phase: 'carry', held: { id }, moves } });
    ws.sendMessage({ type: 'state.update', action: 'move', turnNumber, state: { phase: 'pull', held: null, moves: ++moves } });
    ws.sendMessage({ type: 'turn.advance', turnNumber });
    const turns = await Promise.all([host.next('turn.update'), guest.next('turn.update'), other.next('turn.update')]);
    assert.ok(turns.every(turn => turn.room.turn.number === turnNumber + 1));
    room = turns[0].room;
  }

  await move(host, blockId('double'));
  assert.equal(room.turnPlayerId, f.guest.data.playerId);
  assert.equal(room.turn.pullsRemaining, 2);
  const oldTurn = room.turn.number;
  const firstDeadline = room.turn.deadline;
  await move(guest, blockId('time'));
  assert.equal(room.turnPlayerId, f.guest.data.playerId);
  assert.equal(room.turn.pullsRemaining, 1);
  assert.ok(room.turn.deadline > firstDeadline);
  assert.equal(room.turn.deadline - time, 30_000);
  guest.sendMessage({ type: 'state.update', action: 'pull', turnNumber: oldTurn, state: { phase: 'pull', moves: 99 } });
  guest.sendMessage({ type: 'ping' });
  await guest.next('pong');
  assert.equal(f.rooms.get(f.host.data.roomCode).state.moves, 2);
  await move(guest, blockId('skip'));
  assert.equal(room.turnPlayerId, third.data.playerId);
  assert.equal(room.turn.deadline - time, 30_000);
  await move(other, blockId('reverse'));
  // The reversed order reaches the guest first, then consumes their skip.
  assert.equal(room.turnPlayerId, f.host.data.playerId);
  await move(host, regularId);
  assert.equal(room.turnPlayerId, third.data.playerId);
  await move(other, regularId);
  assert.equal(room.turnPlayerId, f.guest.data.playerId);
  assert.equal(room.turn.deadline - time, 35_000);
  await move(guest, regularId);
  assert.equal(room.turn.deadline - time, 30_000);

  // Both stopwatch blocks earned in one turn grant a single five-second bonus.
  const timeBlocks = Object.keys(room.specialBlocks).filter(id => room.specialBlocks[id] === 'time').map(Number);
  await move(host, blockId('double'));
  await move(other, timeBlocks[0]);
  await move(other, timeBlocks[1]);
  await move(guest, regularId);
  await move(host, regularId);
  assert.equal(room.turnPlayerId, third.data.playerId);
  assert.equal(room.turn.deadline - time, 35_000);
});

test('the stopwatch credits the player who places the block after a handoff', async t => {
  const time = 1000;
  const f = await fixture(t, { now: () => time });
  const third = await f.post(`/api/rooms/${f.host.data.roomCode}/join`, { name: 'Sam' });
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const other = await f.connect(third);
  host.sendMessage({ type: 'state.update', action: 'init', state: { phase: 'pull', moves: 0 } });
  await guest.next('state.update');
  host.sendMessage({ type: 'settings.update', settings: { turnSeconds: 30, specialBlocks: true } });
  const initial = (await host.next('settings.update')).room;
  const timerBlock = Number(Object.keys(initial.specialBlocks).find(id => initial.specialBlocks[id] === 'time'));
  host.sendMessage({ type: 'state.update', action: 'extract', turnNumber: initial.turn.number, state: { phase: 'carry', held: { id: timerBlock }, moves: 0 } });
  assert.equal((await guest.next('state.update')).state.held.id, timerBlock);
  host.close();

  const takeover = (await guest.next('turn.update')).room;
  assert.equal(takeover.turnPlayerId, f.guest.data.playerId);
  guest.sendMessage({ type: 'state.update', action: 'move', turnNumber: takeover.turn.number, state: { phase: 'pull', held: null, moves: 1 } });
  guest.sendMessage({ type: 'turn.advance', turnNumber: takeover.turn.number });
  const next = (await guest.next('turn.update')).room;
  assert.equal(next.turnPlayerId, third.data.playerId);
  assert.equal(next.turn.deadline - time, 30_000);

  const reconnectedHost = await f.connect(f.host);
  other.sendMessage({ type: 'state.update', action: 'move', turnNumber: next.turn.number, state: { phase: 'pull', moves: 2 } });
  other.sendMessage({ type: 'turn.advance', turnNumber: next.turn.number });
  const extractorTurn = (await reconnectedHost.next('turn.update')).room;
  assert.equal(extractorTurn.turnPlayerId, f.host.data.playerId);
  assert.equal(extractorTurn.turn.deadline - time, 30_000);
  reconnectedHost.sendMessage({ type: 'state.update', action: 'move', turnNumber: extractorTurn.turn.number, state: { phase: 'pull', moves: 3 } });
  reconnectedHost.sendMessage({ type: 'turn.advance', turnNumber: extractorTurn.turn.number });
  const placerTurn = (await reconnectedHost.next('turn.update')).room;
  assert.equal(placerTurn.turnPlayerId, f.guest.data.playerId);
  assert.equal(placerTurn.turn.deadline - time, 35_000);
});

test('broadcasts reset and returns turn to the host', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const state = { tower: [1, 2], moves: 0 };
  host.sendMessage({ type: 'game.reset', state });
  const reset = await guest.next('game.reset');
  assert.deepEqual(reset.state, state);
  assert.equal(reset.room.turnPlayerId, f.host.data.playerId);
  assert.equal(reset.version, 1);
});

test('rejects spectator resets', async t => {
  const f = await fixture(t);
  const guest = await f.connect(f.guest);
  guest.sendMessage({ type: 'game.reset', state: { moves: 0 } });
  assert.equal((await guest.next('room.error')).message, 'Only the room host can restart.');
  assert.equal(f.rooms.get(f.host.data.roomCode).version, 0);
});

test('rematches start immediately without waiting for connected players', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const finished = { phase: 'end', tower: [{ slots: [1, 2, 3] }] };
  host.sendMessage({ type: 'state.update', action: 'pull', state: finished });
  await guest.next('state.update');

  const nextState = { phase: 'pull', tower: [{ slots: [4, 5, 6] }], moves: 0 };
  host.sendMessage({ type: 'game.rematch', state: nextState });
  const rematch = await guest.next('game.rematch');
  assert.deepEqual(rematch.state, nextState);
  assert.equal(rematch.playerId, f.host.data.playerId);
  assert.deepEqual(rematch.room.rematchPlayerIds, []);
  assert.equal(rematch.room.turnPlayerId, f.host.data.playerId);
  assert.deepEqual(f.rooms.get(f.host.data.roomCode).state, nextState);

  const late = await f.post(`/api/rooms/${f.host.data.roomCode}/join`, { name: 'Late player' });
  assert.equal(late.status, 200);
  assert.deepEqual(late.data.room.state, nextState);
  assert.equal(late.data.room.players.length, 3);

  const hostRematch = await host.next('game.rematch');
  assert.deepEqual(hostRematch.state, nextState);
});

test('reconnect preserves playerId, seat, and latest room state', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  host.sendMessage({ type: 'state.update', action: 'pull', state: { tower: [42] } });
  await host.next('state.update');
  host.close();
  await once(host, 'close');
  const reconnect = await f.post(`/api/rooms/${f.host.data.roomCode}/join`, { playerId: f.host.data.playerId }, f.host.cookie);
  assert.equal(reconnect.status, 200);
  assert.equal(reconnect.data.playerId, f.host.data.playerId);
  assert.equal(reconnect.data.room.players.length, 2);
  assert.deepEqual(reconnect.data.room.state, { tower: [42] });
  const restored = await f.connect(reconnect);
  restored.sendMessage({ type: 'ping' });
  assert.equal((await restored.next('pong')).type, 'pong');
});

test('a public playerId cannot hijack a different browser session', async t => {
  const f = await fixture(t);
  const result = await f.post(`/api/rooms/${f.host.data.roomCode}/join`, { playerId: f.host.data.playerId }, f.guest.cookie);
  assert.equal(result.status, 403);
  const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/ws?room=${f.host.data.roomCode}&playerId=${f.host.data.playerId}`, { headers: { Cookie: f.guest.cookie } });
  const [error] = await once(ws, 'error');
  assert.match(error.message, /403/);
});

test('presence goes offline only after all sockets for that player disconnect', async t => {
  const f = await fixture(t);
  const first = await f.connect(f.host);
  const second = await f.connect(f.host);
  assert.equal(f.rooms.get(f.host.data.roomCode).players[0].connected, true);
  first.close(); await once(first, 'close');
  assert.equal(f.rooms.get(f.host.data.roomCode).players[0].connected, true);
  second.close(); await once(second, 'close');
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(f.rooms.get(f.host.data.roomCode).players[0].connected, false);
});

test('tower collapse final state is shared and available on reconnect', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  const final = { phase: 'end', falling: [{ id: 1, x: 3, y: 0 }], moves: 4 };
  host.sendMessage({ type: 'state.update', action: 'pull', state: final });
  assert.deepEqual((await guest.next('state.update')).state, final);
  const publicState = await (await fetch(`${f.base}/api/rooms/${f.host.data.roomCode}`)).json();
  assert.deepEqual(publicState.state, final);
});

test('inactive rooms expire after six hours while public reads do not prolong them', async t => {
  let time = 1000;
  const f = await fixture(t, { now: () => time });
  time += 6 * 60 * 60 * 1000 - 1;
  f.cleanup();
  assert.equal(f.rooms.has(f.host.data.roomCode), true);
  await fetch(`${f.base}/api/rooms/${f.host.data.roomCode}`);
  time++;
  f.cleanup();
  assert.equal(f.rooms.has(f.host.data.roomCode), false);
  assert.equal((await fetch(`${f.base}/api/rooms/${f.host.data.roomCode}`)).status, 404);
});

test('invalid messages and stale versions return errors without changing state', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  host.send('{broken');
  await host.next('room.error');
  host.sendMessage({ type: 'state.update', action: 'invented', state: {} });
  assert.equal((await host.next('room.error')).message, 'Invalid action.');
  host.sendMessage({ type: 'state.update', action: 'pull', state: null });
  assert.equal((await host.next('room.error')).message, 'State must be a JSON object.');
  host.sendMessage({ type: 'state.update', action: 'pull', state: {}, version: 99 });
  assert.match((await host.next('room.error')).message, /out of date/);
  assert.equal(f.rooms.get(f.host.data.roomCode).version, 0);
});

test('serves the original game and browser adapter as static files', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(f.base + '/')).status, 200);
  assert.equal((await fetch(f.base + '/multiplayer.js')).status, 200);
  assert.equal((await fetch(f.base + '/server.js')).status, 404);
});

test('file origins can create rooms and open WebSockets for local play', async t => {
  const f = await fixture(t);
  const result = await fetch(`${f.base}/api/rooms`, { method: 'POST', headers: { Origin: 'null', 'Content-Type': 'application/json' }, body: '{"name":"File Player"}' });
  assert.equal(result.status, 201);
  const created = await result.json();
  const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/ws?room=${created.roomCode}&playerId=${created.playerId}`, { headers: { Cookie: result.headers.get('set-cookie')?.split(';')[0], Origin: 'null' } });
  await once(ws, 'open');
  ws.close();
  assert.equal((await fetch(f.base + '/health')).status, 200);
});

test('invalid browser origins cannot create rooms or crash WebSocket upgrades', async t => {
  const f = await fixture(t, { allowedOrigins: 'https://allowed.example' });
  const result = await fetch(`${f.base}/api/rooms`, { method: 'POST', headers: { Origin: 'https://untrusted.example', 'Content-Type': 'application/json' }, body: '{"name":"Player"}' });
  assert.equal(result.status, 403);
  const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/ws?room=${f.host.data.roomCode}&playerId=${f.host.data.playerId}`, { headers: { Cookie: f.host.cookie, Origin: 'https://untrusted.example' } });
  const [error] = await once(ws, 'error');
  assert.match(error.message, /403/);
});

test('cross-origin room creation, preflights and JSON errors work from preview and deployed domains', async t => {
  const f = await fixture(t);
  for (const origin of ['https://id-preview--8b1f9214-bd13-4ee7-b119-208416b8e050.lovable.app', 'https://playtoppl.lovable.app']) {
    const preflight = await fetch(`${f.base}/api/rooms`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-toppl-session' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
    assert.match(preflight.headers.get('access-control-allow-headers'), /X-Toppl-Session/);
    const created = await fetch(`${f.base}/api/rooms`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{"name":"Player"}' });
    assert.equal(created.status, 201);
    assert.match((await created.json()).sessionToken, /^[a-f0-9]{64}$/);
    const malformed = await fetch(`${f.base}/api/rooms`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{broken' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.headers.get('access-control-allow-origin'), '*');
    assert.equal(typeof (await malformed.json()).message, 'string');
    const missing = await fetch(`${f.base}/api/missing`, { headers: { Origin: origin } });
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { message: 'API endpoint not found.' });
  }
});

test('cross-origin reconnect requires a private room token, not a public player ID', async t => {
  const f = await fixture(t);
  const url = `${f.base}/api/rooms/${f.host.data.roomCode}/join`;
  const response = await fetch(url, { method: 'POST', headers: { Origin: 'https://playtoppl.lovable.app', 'Content-Type': 'application/json', 'X-Toppl-Session': f.host.data.sessionToken }, body: JSON.stringify({ playerId: f.host.data.playerId }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).playerId, f.host.data.playerId);
  const ws = new WebSocket(`${f.base.replace('http:', 'ws:')}/ws?room=${f.host.data.roomCode}&playerId=${f.host.data.playerId}&sessionToken=${f.guest.data.sessionToken}`, { headers: { Origin: 'https://playtoppl.lovable.app' } });
  const [error] = await once(ws, 'error');
  assert.match(error.message, /403/);
});

test('force cannot bypass turn ownership and the updated frontend completes a move before handoff', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  guest.sendMessage({ type: 'state.update', action: 'init', force: true, state: { moves: 99 } });
  assert.equal((await guest.next('room.error')).message, 'It is not your turn.');
  for (const action of ['init', 'extract', 'dock', 'update']) {
    host.sendMessage({ type: 'state.update', action, state: { phase: 'place', moves: 0 } });
    await host.next('state.update');
    host.sendMessage({ type: 'turn.advance' });
    assert.match((await host.next('room.error')).message, /Complete a place or drop/);
  }
  const state = { phase: 'pull', moves: 1, physics: { joints: [{ x: 0.2 }] }, scene: { layers: 13, blocks: [{ id: 1 }] } };
  host.sendMessage({ type: 'state.update', action: 'move', state });
  host.sendMessage({ type: 'turn.advance' });
  const turn = await guest.next('turn.update');
  assert.equal(turn.turnPlayerId, f.guest.data.playerId);
  assert.deepEqual(turn.room.state, state);
});

test('the host can restart during a guest turn and both receive a fresh tower', async t => {
  const f = await fixture(t);
  const host = await f.connect(f.host);
  const guest = await f.connect(f.guest);
  host.sendMessage({ type: 'state.update', action: 'move', state: { moves: 1 } });
  host.sendMessage({ type: 'turn.advance' });
  await guest.next('turn.update');
  const state = { phase: 'pull', moves: 0, tower: [1, 2, 3] };
  host.sendMessage({ type: 'game.reset', state });
  assert.deepEqual((await guest.next('game.reset')).state, state);
  assert.equal(f.rooms.get(f.host.data.roomCode).turnPlayerId, f.host.data.playerId);
});

test('configured origin restrictions reject unlisted browser sites', async t => {
  const f = await fixture(t, { allowedOrigins: 'https://playtoppl.lovable.app' });
  const response = await fetch(`${f.base}/api/rooms`, { method: 'POST', headers: { Origin: 'https://unlisted.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 403);
  assert.equal(typeof (await response.json()).message, 'string');
});
