'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;
const ROOM_TTL_MS = 1000 * 60 * 60 * 6;
const MAX_MESSAGE_BYTES = 1024 * 1024;
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rooms = new Map();

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type'
  });
  res.end(data);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > MAX_MESSAGE_BYTES) {
        reject(Object.assign(new Error('Request is too large'), { statusCode: 413 }));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { statusCode: 400 })); }
    });
    req.on('error', reject);
  });
}

function makeId(bytes = 16) {
  return crypto.randomBytes(bytes).toString('hex');
}

function makeRoomCode() {
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    for (let index = 0; index < 5; index++) {
      code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return makeId(3).toUpperCase();
}

function cleanName(name) {
  const trimmed = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  return trimmed || 'Player';
}

function publicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    number: player.number,
    connected: Boolean(player.socket),
    joinedAt: player.joinedAt,
    lastSeenAt: player.lastSeenAt
  };
}

function publicRoom(room) {
  return {
    code: room.code,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    version: room.version,
    hostId: room.hostId,
    turnPlayerId: room.turnPlayerId,
    players: [...room.players.values()].map(publicPlayer),
    state: room.state
  };
}

function createRoom() {
  const createdAt = Date.now();
  const room = {
    code: makeRoomCode(),
    createdAt,
    updatedAt: createdAt,
    version: 0,
    hostId: null,
    turnPlayerId: null,
    state: null,
    players: new Map()
  };
  rooms.set(room.code, room);
  return room;
}

function getRoom(code) {
  return rooms.get(String(code || '').trim().toUpperCase());
}

function getOrCreatePlayer(room, requestedId, name) {
  const existingId = requestedId && room.players.has(requestedId) ? requestedId : null;
  const playerId = existingId || makeId(8);
  let player = room.players.get(playerId);
  if (!player) {
    player = {
      id: playerId,
      name: cleanName(name),
      number: room.players.size + 1,
      joinedAt: Date.now(),
      lastSeenAt: Date.now(),
      socket: null
    };
    room.players.set(player.id, player);
    room.hostId ||= player.id;
    room.turnPlayerId ||= player.id;
  } else {
    player.name = cleanName(name || player.name);
    player.lastSeenAt = Date.now();
  }
  return player;
}

function send(socket, type, payload = {}) {
  if (!socket.writable || socket.destroyed) return;
  const data = Buffer.from(JSON.stringify({ type, ...payload }));
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x81, data.length]);
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  socket.write(Buffer.concat([header, data]));
}

function broadcast(room, type, payload = {}) {
  for (const player of room.players.values()) {
    if (player.socket) send(player.socket, type, payload);
  }
}

function broadcastPresence(room) {
  broadcast(room, 'room.presence', { room: publicRoom(room) });
}

function decodeFrames(socket, chunk) {
  socket.buffer = socket.buffer ? Buffer.concat([socket.buffer, chunk]) : chunk;
  const messages = [];
  while (socket.buffer.length >= 2) {
    const first = socket.buffer[0];
    const second = socket.buffer[1];
    const opcode = first & 0x0f;
    const masked = Boolean(second & 0x80);
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (socket.buffer.length < 4) break;
      length = socket.buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (socket.buffer.length < 10) break;
      const wideLength = socket.buffer.readBigUInt64BE(2);
      if (wideLength > BigInt(MAX_MESSAGE_BYTES)) {
        socket.destroy();
        return messages;
      }
      length = Number(wideLength);
      offset = 10;
    }
    if (!masked || length > MAX_MESSAGE_BYTES) {
      socket.destroy();
      return messages;
    }
    if (socket.buffer.length < offset + 4 + length) break;
    const mask = socket.buffer.subarray(offset, offset + 4);
    offset += 4;
    const payload = socket.buffer.subarray(offset, offset + length);
    socket.buffer = socket.buffer.subarray(offset + length);
    if (opcode === 0x8) {
      socket.end();
      return messages;
    }
    if (opcode !== 0x1) continue;
    const output = Buffer.alloc(length);
    for (let index = 0; index < length; index++) output[index] = payload[index] ^ mask[index % 4];
    messages.push(output.toString('utf8'));
  }
  return messages;
}

function parseMessage(text) {
  try { return JSON.parse(text); }
  catch { return null; }
}

function connectedPlayers(room) {
  return [...room.players.values()].filter(player => player.socket);
}

function chooseNextTurn(room, currentId = room.turnPlayerId) {
  const players = connectedPlayers(room);
  if (!players.length) return room.turnPlayerId;
  const currentIndex = players.findIndex(player => player.id === currentId);
  return players[(currentIndex + 1 + players.length) % players.length].id;
}

function handleRoomMessage(room, player, socket, message) {
  player.lastSeenAt = Date.now();
  room.updatedAt = Date.now();
  if (!message || typeof message.type !== 'string') {
    send(socket, 'room.error', { message: 'Invalid message' });
    return;
  }
  if (message.type === 'ping') {
    send(socket, 'pong');
    return;
  }
  if (message.type === 'state.update') {
    if (room.turnPlayerId && room.turnPlayerId !== player.id && !message.force) {
      send(socket, 'room.error', { message: 'It is not your turn' });
      return;
    }
    room.version += 1;
    room.state = message.state || null;
    broadcast(room, 'state.update', {
      version: room.version,
      playerId: player.id,
      action: message.action || 'update',
      state: room.state,
      room: publicRoom(room)
    });
    return;
  }
  if (message.type === 'turn.advance') {
    if (room.turnPlayerId && room.turnPlayerId !== player.id && room.hostId !== player.id) {
      send(socket, 'room.error', { message: 'Only the current player can advance the turn' });
      return;
    }
    room.turnPlayerId = message.nextPlayerId && room.players.has(message.nextPlayerId)
      ? message.nextPlayerId
      : chooseNextTurn(room, player.id);
    room.updatedAt = Date.now();
    broadcast(room, 'turn.update', { turnPlayerId: room.turnPlayerId, room: publicRoom(room) });
    return;
  }
  if (message.type === 'game.reset') {
    if (room.hostId !== player.id) {
      send(socket, 'room.error', { message: 'Only the host can reset this room' });
      return;
    }
    room.version += 1;
    room.state = message.state || null;
    room.turnPlayerId = room.hostId;
    room.updatedAt = Date.now();
    broadcast(room, 'game.reset', { version: room.version, state: room.state, room: publicRoom(room) });
    return;
  }
  send(socket, 'room.error', { message: `Unknown message type: ${message.type}` });
}

function contentType(filePath) {
  return {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml'
  }[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function serveStatic(req, res, url) {
  let pathname = url.pathname;
  if (pathname === '/toppl' || pathname === '/toppl/') pathname = '/index.html';
  else if (pathname.startsWith('/toppl/')) pathname = pathname.slice('/toppl'.length) || '/index.html';
  const requested = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(ROOT, requested));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'content-type': contentType(filePath) });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type'
    });
    res.end();
    return;
  }
  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return json(res, 200, { ok: true, service: 'toppl-server' });
    }
    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      const body = await readBody(req);
      const room = createRoom();
      const player = getOrCreatePlayer(room, null, body.name);
      return json(res, 201, {
        roomCode: room.code,
        playerId: player.id,
        room: publicRoom(room)
      });
    }
    const roomMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]+)(?:\/join)?$/i);
    if (req.method === 'GET' && roomMatch) {
      const room = getRoom(roomMatch[1]);
      if (!room) return json(res, 404, { error: 'Room not found' });
      return json(res, 200, { roomCode: room.code, room: publicRoom(room) });
    }
    if (req.method === 'POST' && roomMatch) {
      const room = getRoom(roomMatch[1]);
      if (!room) return json(res, 404, { error: 'Room not found' });
      const body = await readBody(req);
      const player = getOrCreatePlayer(room, body.playerId, body.name);
      return json(res, 200, {
        roomCode: room.code,
        playerId: player.id,
        room: publicRoom(room)
      });
    }
    serveStatic(req, res, url);
  } catch (error) {
    json(res, error.statusCode || 500, { error: error.message || 'Server error' });
  }
});

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  const room = getRoom(url.searchParams.get('room'));
  if (!room) {
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    ''
  ].join('\r\n'));

  const player = getOrCreatePlayer(room, url.searchParams.get('playerId'), url.searchParams.get('name'));
  if (player.socket && !player.socket.destroyed) player.socket.destroy();
  player.socket = socket;
  room.updatedAt = Date.now();
  send(socket, 'room.joined', { playerId: player.id, room: publicRoom(room) });
  broadcastPresence(room);

  socket.on('data', chunk => {
    for (const text of decodeFrames(socket, chunk)) {
      handleRoomMessage(room, player, socket, parseMessage(text));
    }
  });
  socket.on('close', () => {
    if (player.socket === socket) player.socket = null;
    player.lastSeenAt = Date.now();
    room.updatedAt = Date.now();
    const connected = connectedPlayers(room);
    if (connected.length) {
      if (room.hostId === player.id) room.hostId = connected[0].id;
      if (room.turnPlayerId === player.id) room.turnPlayerId = chooseNextTurn(room, player.id);
    }
    broadcastPresence(room);
  });
  socket.on('error', () => {});
});

setInterval(() => {
  const cutoff = Date.now() - ROOM_TTL_MS;
  for (const [code, room] of rooms) {
    const hasConnections = [...room.players.values()].some(player => player.socket);
    if (!hasConnections && room.updatedAt < cutoff) rooms.delete(code);
  }
}, 1000 * 60 * 15).unref();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Toppl server running at http://localhost:${PORT}`);
});
