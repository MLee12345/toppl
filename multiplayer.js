// Browser-only adapter, loaded before the existing game script.
window.TopplMultiplayer = class TopplMultiplayer extends EventTarget {
  constructor({ backendUrl = '' } = {}) {
    super();
    this.backendUrl = backendUrl.replace(/\/$/, '');
    this.storageKey = `toppl.room:${this.backendUrl || location.origin}`;
    this.sessionToken = '';
    this.room = null;
    this.playerId = null;
    this.socket = null;
    this.reconnectTimer = null;
    this.retry = 0;
    this.stopped = true;
    this.heartbeat = null;
  }
  get canInteract() { return this.socket?.readyState === WebSocket.OPEN && this.room?.turnPlayerId === this.playerId; }
  get canManageSettings() {
    const owner = this.room?.settingsPlayerId ?? this.room?.hostId;
    return Boolean(this.room?.settings && owner === this.playerId);
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  setBackendUrl(backendUrl = '') {
    const next = backendUrl.replace(/\/$/, '');
    if (next === this.backendUrl) return;
    this.forget();
    this.backendUrl = next;
    this.storageKey = `toppl.room:${this.backendUrl || location.origin}`;
  }
  endpoint(path) { return `${this.backendUrl}${path}`; }
  async request(url, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.sessionToken) headers['X-Toppl-Session'] = this.sessionToken;
    const server = this.backendUrl || location.origin;
    let response;
    try { response = await fetch(this.endpoint(url), { method: 'POST', credentials: 'omit', headers, body: JSON.stringify(body) }); }
    catch { throw new Error(`Could not reach the multiplayer server at ${server}. Check that the shared multiplayer service is running.`); }
    let result;
    try { result = await response.json(); } catch { throw new Error(`No Toppl server answered at ${server}. Check that the shared multiplayer service is running.`); }
    if (!response.ok) throw new Error(result.message || 'Unable to connect to room.');
    if (!result.room || !result.playerId || !result.sessionToken) throw new Error('This server is not running a compatible version of Toppl multiplayer.');
    this.disconnect();
    this.playerId = result.playerId;
    this.room = result.room;
    this.sessionToken = result.sessionToken;
    try {
      localStorage.setItem(this.storageKey, JSON.stringify({ playerId: result.playerId, roomCode: result.roomCode, sessionToken: result.sessionToken }));
    } catch { this.emit('room.error', { message: 'Browser storage is disabled; reconnect will not survive a reload.' }); }
    this.stopped = false;
    this.retry = 0;
    await new Promise((resolve, reject) => {
      const onJoined = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); this.disconnect(); reject(new Error('Unable to open the live room connection. Check that the server supports WebSockets.')); };
      const timer = setTimeout(onError, 10_000);
      const cleanup = () => { clearTimeout(timer); this.removeEventListener('room.joined', onJoined); this.removeEventListener('connection.error', onError); };
      this.addEventListener('room.joined', onJoined);
      this.addEventListener('connection.error', onError);
      this.connect();
    });
    return result;
  }
  create(name) { return this.request('/api/rooms', { name }); }
  join(code, name) { return this.request(`/api/rooms/${encodeURIComponent(code.trim().toUpperCase())}/join`, { name }); }
  reconnect() {
    let code, playerId;
    try {
      const saved = JSON.parse(localStorage.getItem(this.storageKey) || 'null');
      code = saved?.roomCode; playerId = saved?.playerId; this.sessionToken = saved?.sessionToken || '';
    } catch { return Promise.resolve(null); }
    if (!code || !playerId) return Promise.resolve(null);
    return this.request(`/api/rooms/${encodeURIComponent(code)}/join`, { playerId });
  }
  connect() {
    if (this.stopped || !this.room || !this.playerId) return;
    const url = new URL('/ws', this.backendUrl || location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('room', this.room.code);
    url.searchParams.set('playerId', this.playerId);
    url.searchParams.set('sessionToken', this.sessionToken);
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      this.retry = 0;
      this.heartbeat = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping' })); }, 25_000);
    };
    socket.onmessage = (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { this.emit('room.error', { message: 'Invalid server response.' }); return; }
      if (message.room) this.room = message.room;
      if (message.type === 'state.update' && this.room) this.room = { ...this.room, state: message.state, version: message.version };
      this.emit(message.type, message);
    };
    socket.onerror = () => this.emit('connection.error', { message: 'Connection interrupted.' });
    socket.onclose = (event) => {
      clearInterval(this.heartbeat);
      if (this.socket !== socket || this.stopped) return;
      this.emit('connection.closed', { message: event.reason || 'Reconnecting…' });
      if (event.code === 1001 && event.reason === 'Room expired') { this.stopped = true; return; }
      this.reconnectTimer = setTimeout(async () => {
        try {
          const response = await fetch(this.endpoint(`/api/rooms/${encodeURIComponent(this.room.code)}`), { credentials: 'omit' });
          if (response.status === 404) { this.stopped = true; this.emit('room.error', { message: 'Room expired or the server restarted.' }); return; }
          if (this.retry > 5) { this.stopped = true; this.emit('room.error', { message: 'Unable to reconnect. Rejoin the room to continue.' }); return; }
          this.connect();
        } catch { this.connect(); }
      }, Math.min(1000 * 2 ** this.retry++, 15_000));
    };
  }
  send(message) {
    const mayReset = message.type === 'game.reset' && this.room?.hostId === this.playerId && this.socket?.readyState === WebSocket.OPEN;
    const mayChangeSettings = message.type === 'settings.update' && this.canManageSettings && this.socket?.readyState === WebSocket.OPEN;
    const mayChat = message.type === 'chat.message' && this.socket?.readyState === WebSocket.OPEN && this.room;
    const mayRematch = message.type === 'game.rematch' && this.socket?.readyState === WebSocket.OPEN && this.room;
    if (!this.canInteract && !mayReset && !mayChangeSettings && !mayChat && !mayRematch) throw new Error('Wait for your turn and a live connection.');
    if (message.type === 'state.update' || message.type === 'turn.advance') {
      message = { ...message, turnNumber: this.room?.turn?.number };
    }
    this.socket.send(JSON.stringify(message));
  }
  update(state, action) { this.send({ type: 'state.update', state, action }); }
  completeMove(state, action = 'place') {
    if (action !== 'place' && action !== 'drop') throw new Error('A completed move must place or drop.');
    this.update(state, action);
    this.send({ type: 'turn.advance' });
  }
  reset(state) { this.send({ type: 'game.reset', state }); }
  disconnect() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeat);
    const socket = this.socket;
    this.socket = null;
    if (socket) { socket.onclose = null; socket.close(); }
  }
  forget() {
    this.disconnect();
    try { localStorage.removeItem(this.storageKey); } catch {}
    this.room = null;
    this.playerId = null;
    this.sessionToken = '';
  }
};
