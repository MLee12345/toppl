# Toppl

Toppl is a standalone browser prototype for a wooden tower stacking game with Solo Endless, Daily Tower, and cross-computer online rooms.

## Run locally

```bash
npm start
```

Open `http://localhost:8787`.

## Online multiplayer

The Online Multiplayer tab replaces Pass & Play. One player creates a room and shares the room code. Other players open the same Toppl site, choose Online Multiplayer, enter their name and the room code, then join.

The included `server.js` serves `index.html`, creates rooms, handles WebSocket presence, syncs the tower state, and advances turns. It stores rooms in memory, so rooms reset when the server restarts.

## Lovable wrapper

Lovable’s `index.tsx` wrapper can keep using an iframe pointed at `/toppl/index.html`. This server also serves that path so the existing wrapper works.
