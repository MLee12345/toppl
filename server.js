import express from 'express';
import { createServer } from 'node:http';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';

const directory = path.dirname(fileURLToPath(import.meta.url));
const CODE_ALPHABET = '0123456789';
const ACTIONS = new Set(['pull', 'place', 'drop', 'reset', 'init', 'update', 'extract', 'dock', 'move', 'fall']);
const TOUCH_ACTIONS = new Set(['pull', 'extract', 'move']);
const MOVE_ACTIONS = new Set(['place', 'drop', 'move']);
const SPECIAL_BLOCK_EFFECTS = ['double', 'double', 'skip', 'skip', 'reverse', 'reverse', 'time', 'time'];
// The starting tower has twelve layers of three blocks, with the top three locked.
const STARTING_PULLABLE_LAYERS = 9;
const BLOCKS_PER_LAYER = 3;
const TIME_BONUS_SECONDS = 5;

function dealSpecialBlocks(previous = {}) {
  const layers = Array.from({ length: STARTING_PULLABLE_LAYERS }, (_, layer) => layer);
  const blocks = {};
  for (const effect of SPECIAL_BLOCK_EFFECTS) {
    const [layer] = layers.splice(randomInt(layers.length), 1);
    const ids = Array.from({ length: BLOCKS_PER_LAYER }, (_, slot) => layer * BLOCKS_PER_LAYER + slot)
      .filter(id => !Object.hasOwn(previous, id));
    blocks[ids[randomInt(ids.length)]] = effect;
  }
  return blocks;
}

function visibleSpecialBlocks(room) {
  if (!room.settings.specialBlocks) return {};
  if (room.settings.turnSeconds) return room.specialBlocks;
  return Object.fromEntries(Object.entries(room.specialBlocks).filter(([, effect]) => effect !== 'time'));
}

export function createTopplServer({ roomTtlMs = 6 * 60 * 60 * 1000, now = Date.now, staticDir = path.join(directory, 'public'), publicOrigin = process.env.PUBLIC_ORIGIN, allowedOrigins = process.env.ALLOWED_ORIGINS || '*' } = {}) {
  const app = express();
  const server = createServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  const rooms = new Map();
  const peers = new Map();
  app.disable('x-powered-by');
  // CORS runs before parsing so malformed JSON and oversized bodies get it too.
  app.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = req.headers.origin;
    if (!originAllowed(req)) return res.status(403).json({ message: 'This site is not allowed to connect to the game server.' });
    res.setHeader('Access-Control-Allow-Origin', allowedOrigins === '*' ? '*' : origin || publicOrigin || 'null');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Toppl-Session, X-Requested-With, Accept');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '256kb' }));

  function session(req, res) {
    const supplied = req.headers['x-toppl-session'];
    if (typeof supplied === 'string' && /^[a-f0-9]{64}$/.test(supplied)) return supplied;
    const match = /(?:^|;\s*)topplSession=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '');
    if (match?.[1]) return match[1];
    const value = randomBytes(32).toString('hex');
    res.cookie('topplSession', value, { httpOnly: true, sameSite: 'strict', secure: publicOrigin?.startsWith('https://') ?? false, maxAge: 7 * 24 * 60 * 60 * 1000, path: '/' });
    return value;
  }
  const sessionFrom = (req) => /(?:^|;\s*)topplSession=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
  const publicRoom = (room) => ({
    code: room.code, createdAt: room.createdAt, updatedAt: room.updatedAt, version: room.version,
    hostId: room.hostId, settingsPlayerId: room.settingsPlayerId, turnPlayerId: room.turnPlayerId,
    players: room.players.map(({ sessionKey, ...player }) => player),
    state: room.state, chat: room.chat.slice(-50), rematchPlayerIds: [...room.rematchPlayerIds],
    settings: room.settings,
    specialBlocks: visibleSpecialBlocks(room),
    timeBonusSeconds: TIME_BONUS_SECONDS,
    serverTime: now(), turn: { number: room.turnNumber, deadline: room.deadline, pullsRemaining: room.pullsRemaining }
  });
  const send = (ws, data) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); };
  const broadcast = (room, data) => { for (const ws of peers.get(room.code) ?? []) send(ws, data); };
  const touch = (room) => { room.updatedAt = now(); };

  function announceTurn(room) {
    broadcast(room, { type: 'turn.update', turnPlayerId: room.turnPlayerId, room: publicRoom(room) });
  }

  function clockAvailable(room) {
    return room.settings.turnSeconds > 0 && room.state && !['fall', 'end'].includes(room.state.phase) &&
      room.players.filter(player => player.connected).length >= 2 &&
      room.players.some(player => player.id === room.turnPlayerId && player.connected);
  }

  function stopClock(room) {
    clearTimeout(room.clock);
    room.clock = null;
    room.deadline = null;
  }

  function updateClock(room, restart = false) {
    if (!clockAvailable(room)) { stopClock(room); return; }
    if (room.clock && !restart) return;
    stopClock(room);
    const duration = (room.settings.turnSeconds + room.bonusSeconds) * 1000;
    room.deadline = now() + duration;
    const checkDeadline = () => {
      if (!rooms.has(room.code) || expireTurn(room)) return;
      room.clock = setTimeout(checkDeadline, Math.max(1, room.deadline - now()));
      room.clock.unref();
    };
    room.clock = setTimeout(checkDeadline, duration);
    room.clock.unref();
  }

  function expireTurn(room) {
    if (room.deadline === null || now() < room.deadline) return false;
    if (room.canAdvance) {
      advanceTurn(room, 'move');
    } else {
      room.state = { ...room.state, phase: 'end', timedOutPlayerId: room.turnPlayerId };
      room.version++;
      room.turnNumber++;
      stopClock(room);
      announceTurn(room);
    }
    return true;
  }

  function nextConnectedPlayer(room) {
    const { players, direction } = room;
    const current = players.findIndex(player => player.id === room.turnPlayerId);
    // A skipped player may be the only connected seat. A second circuit
    // gives them the following turn after their skip has been consumed.
    for (let offset = 1; offset <= players.length * 2; offset++) {
      const player = players[(current + direction * offset % players.length + players.length) % players.length];
      if (player.connected && !room.skippedPlayers.delete(player.id)) return player.id;
    }
    return room.turnPlayerId;
  }

  function assignTurn(room, playerId) {
    room.turnPlayerId = playerId;
    room.bonusSeconds = room.pendingTimeBonuses.delete(playerId) ? TIME_BONUS_SECONDS : 0;
  }

  function advanceTurn(room, reason) {
    if (reason === 'move') applySpecialBlock(room, room.turnPlayerId, room.completedBlockId);
    if (reason === 'move' && room.pullsRemaining > 1) {
      room.pullsRemaining--;
      room.bonusSeconds = 0;
    } else {
      assignTurn(room, nextConnectedPlayer(room));
      room.pullsRemaining = room.nextTurnDouble ? 2 : 1;
      room.nextTurnDouble = false;
    }
    room.canAdvance = false;
    room.completedBlockId = null;
    room.turnNumber++;
    updateClock(room, true);
    announceTurn(room);
  }

  function applySpecialBlock(room, playerId, blockId) {
    if (!room.settings.specialBlocks || !Number.isInteger(blockId)) return;
    switch (room.specialBlocks[blockId]) {
      case 'double': room.nextTurnDouble = true; break;
      case 'skip': room.skippedPlayers.add(playerId); break;
      case 'reverse': room.direction *= -1; break;
      case 'time':
        if (room.settings.turnSeconds) room.pendingTimeBonuses.add(playerId);
        break;
    }
  }

  function resetTurn(room, playerId) {
    room.specialBlocks = dealSpecialBlocks(room.specialBlocks);
    room.settingsPlayerId = playerId;
    room.turnPlayerId = playerId;
    room.turnNumber++;
    room.direction = 1;
    room.pullsRemaining = 1;
    room.nextTurnDouble = false;
    room.skippedPlayers.clear();
    room.bonusSeconds = 0;
    room.pendingTimeBonuses.clear();
    updateClock(room, true);
  }
  function code() {
    let result;
    do { result = [...randomBytes(4)].map((v) => CODE_ALPHABET[v % CODE_ALPHABET.length]).join(''); } while (rooms.has(result));
    return result;
  }
  function name(value, number) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('Enter a name before joining the room.');
    return value.trim().slice(0, 32);
  }
  function addPlayer(room, value, sessionKey) {
    const player = { id: randomUUID(), name: name(value, room.players.length + 1), number: room.players.length + 1, connected: false, joinedAt: now(), lastSeenAt: now(), sessionKey };
    room.players.push(player);
    return player;
  }
  const getRoom = (value) => rooms.get(String(value ?? '').trim().toUpperCase());
  function originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    // Browsers use the opaque `null` origin for local file:// pages and
    // sandboxed previews. The room still requires its session token; allow
    // this origin so the documented local file workflow can use HTTP/WS.
    if (origin === 'null') return true;
    try {
      const url = new URL(origin);
      if (!['http:', 'https:'].includes(url.protocol)) return false;
      return allowedOrigins === '*' || origin === publicOrigin || allowedOrigins.split(',').map(value => value.trim()).includes(origin) || url.host === req.headers.host;
    } catch { return false; }
  }
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!originAllowed(req)) return res.status(403).json({ message: 'Use the same site as the game.' });
    next();
  });
  app.post('/api/rooms', (req, res) => {
    if (rooms.size >= 1000) return res.status(503).json({ message: 'Room limit reached. Try later.' });
    const room = {
      code: code(), createdAt: now(), updatedAt: now(), version: 0, hostId: '', settingsPlayerId: '', turnPlayerId: '',
      players: [], state: null, canAdvance: false, chat: [], rematchPlayerIds: new Set(),
      settings: { turnSeconds: 0, specialBlocks: false }, specialBlocks: dealSpecialBlocks(), deadline: null, clock: null,
      turnNumber: 0, direction: 1, pullsRemaining: 1,
      nextTurnDouble: false, skippedPlayers: new Set(), bonusSeconds: 0, pendingTimeBonuses: new Set()
    };
    if (typeof req.body?.name !== 'string' || !req.body.name.trim()) return res.status(400).json({ message: 'Enter a name before creating a room.' });
    const player = addPlayer(room, req.body.name, session(req, res));
    room.hostId = player.id;
    room.settingsPlayerId = player.id;
    room.turnPlayerId = player.id;
    rooms.set(room.code, room);
    res.status(201).json({ roomCode: room.code, playerId: player.id, sessionToken: player.sessionKey, room: publicRoom(room) });
  });
  app.post('/api/rooms/:code/join', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ message: 'Room not found or expired.' });
    const key = session(req, res);
    let player;
    if (req.body?.playerId) {
      player = room.players.find((p) => p.id === req.body.playerId);
      if (!player || player.sessionKey !== key) return res.status(403).json({ message: 'This player belongs to a different browser session.' });
    } else {
      player = room.players.find((p) => p.sessionKey === key);
      if (!player) {
        if (room.players.length >= 16) return res.status(409).json({ message: 'Room is full.' });
        if (typeof req.body?.name !== 'string' || !req.body.name.trim()) return res.status(400).json({ message: 'Enter a name before joining the room.' });
        player = addPlayer(room, req.body?.name, key);
      }
    }
    if (req.body?.name !== undefined) player.name = name(req.body.name, player.number);
    player.lastSeenAt = now();
    touch(room);
    broadcast(room, { type: 'room.presence', room: publicRoom(room) });
    res.json({ roomCode: room.code, playerId: player.id, sessionToken: player.sessionKey, room: publicRoom(room) });
  });
  app.get('/api/rooms/:code', (req, res) => {
    const room = getRoom(req.params.code);
    if (!room) return res.status(404).json({ message: 'Room not found or expired.' });
    res.json(publicRoom(room));
  });
  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use('/api', (_req, res) => res.status(404).json({ message: 'API endpoint not found.' }));
  app.use(express.static(staticDir, { dotfiles: 'deny' }));
  app.get('/', (_req, res) => res.status(503).type('text').send('Toppl game files have not been added yet. Place your existing index.html and static assets in public/.'));
  app.use((error, _req, res, _next) => res.status(error.status || 400).json({ message: error.type === 'entity.too.large' ? 'State is too large.' : error.message || 'Invalid request.' }));

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const room = getRoom(url.searchParams.get('room'));
    const player = room?.players.find((p) => p.id === url.searchParams.get('playerId'));
    const proof = url.searchParams.get('sessionToken') || sessionFrom(req);
    if (url.pathname !== '/ws' || !room || !player || player.sessionKey !== proof || !originAllowed(req)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, room, player));
  });
  wss.on('connection', (ws, room, player) => {
    ws.playerId = player.id;
    ws.alive = true;
    const sockets = peers.get(room.code) ?? new Set();
    peers.set(room.code, sockets);
    sockets.add(ws);
    player.connected = true;
    player.lastSeenAt = now();
    touch(room);
    let reassignedTurn = false;
    if (room.state?.phase !== 'end' && !room.players.some((candidate) => candidate.id === room.turnPlayerId && candidate.connected)) {
      assignTurn(room, player.id);
      room.turnNumber++;
      reassignedTurn = true;
    }
    updateClock(room);
    send(ws, { type: 'room.joined', playerId: player.id, room: publicRoom(room) });
    broadcast(room, { type: 'room.presence', room: publicRoom(room) });
    if (reassignedTurn) announceTurn(room);
    ws.on('pong', () => { ws.alive = true; player.lastSeenAt = now(); });
    ws.on('error', () => ws.close());
    ws.on('message', (raw) => {
      try {
        const message = JSON.parse(raw.toString());
        if (!message || typeof message !== 'object' || Array.isArray(message)) throw new Error('Invalid message.');
        player.lastSeenAt = now();
        touch(room);
        const expired = expireTurn(room);
        if (message.type === 'ping') { send(ws, { type: 'pong' }); return; }
        if (message.type === 'chat.message') {
          if (typeof message.text !== 'string' || !message.text.trim()) throw new Error('Chat messages cannot be empty.');
          const chatMessage = { id: randomUUID(), playerId: player.id, name: player.name, text: message.text.trim().slice(0, 240), sentAt: now() };
          room.chat.push(chatMessage);
          if (room.chat.length > 50) room.chat.splice(0, room.chat.length - 50);
          broadcast(room, { type: 'chat.message', message: chatMessage });
          return;
        }
        if (message.type === 'settings.update') {
          if (player.id !== room.settingsPlayerId) throw new Error('Only the player who started this game can change settings.');
          const { turnSeconds, specialBlocks } = message.settings || {};
          if (!Number.isInteger(turnSeconds) || turnSeconds < 0 || turnSeconds > 600 || typeof specialBlocks !== 'boolean') {
            throw new Error('Choose a whole number of seconds between 1 and 600, or turn the timer off.');
          }
          const restartClock = turnSeconds !== room.settings.turnSeconds || (!specialBlocks && room.bonusSeconds > 0);
          if (!specialBlocks) {
            room.direction = 1;
            room.pullsRemaining = 1;
            room.nextTurnDouble = false;
            room.skippedPlayers.clear();
          }
          if (!specialBlocks || !turnSeconds) {
            room.bonusSeconds = 0;
            room.pendingTimeBonuses.clear();
          }
          room.settings = { turnSeconds, specialBlocks };
          updateClock(room, restartClock);
          broadcast(room, { type: 'settings.update', room: publicRoom(room) });
          return;
        }
        // A delayed packet from an expired or completed pull cannot modify
        // the next pull, even when the same player still owns the turn.
        if ((message.type === 'state.update' || message.type === 'turn.advance') &&
            (expired || (message.turnNumber !== undefined && message.turnNumber !== room.turnNumber))) return;
        const rematch = message.type === 'game.rematch';
        const reset = message.type === 'game.reset' || message.action === 'reset';
        if (!rematch && !reset && room.state?.timedOutPlayerId) return;
        if (!rematch && (reset ? player.id !== room.hostId : player.id !== room.turnPlayerId)) throw new Error(reset ? 'Only the room host can restart.' : 'It is not your turn.');
        if (message.type === 'turn.advance') {
          if (!room.canAdvance) throw new Error('Complete a place or drop before advancing the turn.');
          advanceTurn(room, 'move');
          return;
        }
        if (message.type !== 'state.update' && message.type !== 'game.reset' && !rematch) throw new Error('Unknown message type.');
        if (!message.state || typeof message.state !== 'object' || Array.isArray(message.state)) throw new Error('State must be a JSON object.');
        if (message.type === 'state.update' && !ACTIONS.has(message.action)) throw new Error('Invalid action.');
        if (rematch) {
          if (room.state?.phase !== 'end') throw new Error('The rematch is not ready yet.');
        }
        // Optional optimistic version prevents stale tabs overwriting newer snapshots.
        if (message.version !== undefined && message.version !== room.version) throw new Error('State is out of date. Reconnect to receive the latest state.');
        // Keep the player attribution authoritative for actions that actually
        // touch or complete a tower move. The client also records this locally
        // so a collapse during a pull/carry is attributed before placement,
        // while the server prevents a stale client snapshot from overwriting it.
        let nextState = message.state;
        delete nextState.timedOutPlayerId;
        if (message.type === 'state.update' && TOUCH_ACTIONS.has(message.action) && nextState.lastMovePlayerId) {
          nextState = { ...nextState, lastMovePlayerId: player.id };
        } else if (message.type === 'state.update' && room.state?.lastMovePlayerId) {
          // Periodic physics snapshots and the fall animation must not erase
          // the player who caused the instability.
          nextState = { ...nextState, lastMovePlayerId: room.state.lastMovePlayerId };
        }
        room.canAdvance = !reset && !rematch && MOVE_ACTIONS.has(message.action);
        room.completedBlockId = room.canAdvance ? room.state?.held?.id : null;
        room.state = nextState;
        room.version++;
        if (reset) {
          resetTurn(room, room.hostId);
          broadcast(room, { type: 'game.reset', version: room.version, state: room.state, room: publicRoom(room) });
          announceTurn(room);
        } else if (rematch) {
          room.rematchPlayerIds.clear();
          resetTurn(room, player.id);
          broadcast(room, { type: 'game.rematch', version: room.version, playerId: player.id, state: room.state, room: publicRoom(room) });
          announceTurn(room);
        } else {
          const deadline = room.deadline;
          updateClock(room);
          broadcast(room, { type: 'state.update', version: room.version, playerId: player.id, action: message.action, state: room.state });
          if (deadline !== room.deadline) broadcast(room, { type: 'room.presence', room: publicRoom(room) });
        }
      } catch (error) { send(ws, { type: 'room.error', message: error instanceof Error ? error.message : 'Invalid message.' }); }
    });
    ws.on('close', () => {
      sockets.delete(ws);
      if (rooms.has(room.code)) expireTurn(room);
      player.connected = [...sockets].some((other) => other.playerId === player.id && other.readyState === WebSocket.OPEN);
      player.lastSeenAt = now();
      if (rooms.has(room.code)) {
        touch(room);
        if (!player.connected && room.turnPlayerId === player.id && room.state?.phase !== 'end') {
          if (room.canAdvance) advanceTurn(room, 'move');
          if (room.turnPlayerId === player.id) advanceTurn(room, 'disconnect');
        } else updateClock(room);
        broadcast(room, { type: 'room.presence', room: publicRoom(room) });
      }
      if (!sockets.size) peers.delete(room.code);
    });
  });
  function cleanup() {
    for (const room of rooms.values()) {
      if (now() - room.updatedAt < roomTtlMs) continue;
      stopClock(room);
      rooms.delete(room.code);
      for (const ws of peers.get(room.code) ?? []) ws.close(1001, 'Room expired');
      peers.delete(room.code);
    }
  }
  const cleanupTimer = setInterval(cleanup, 60_000);
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
  }, 30_000);
  cleanupTimer.unref();
  heartbeat.unref();
  async function close() {
    clearInterval(cleanupTimer);
    clearInterval(heartbeat);
    for (const room of rooms.values()) stopClock(room);
    for (const ws of wss.clients) ws.terminate();
    await new Promise((resolve) => wss.close(resolve));
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  }
  return { app, server, rooms, cleanup, close };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const instance = createTopplServer();
  const port = Number(process.env.PORT || 8787);
  instance.server.listen(port, '0.0.0.0', () => console.log(`Toppl listening on port ${port}`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { instance.close().then(() => process.exit(0)); });
}
