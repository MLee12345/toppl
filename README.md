# Toppl: portable online multiplayer

The updated uploaded game is in `public/index.html`. Solo Endless and Daily Tower still run locally; Online Multiplayer replaces Pass & Play. The Node server serves the game, handles room APIs and WebSockets, and keeps rooms in memory. No accounts, database, external API, or backend service is required.

## Run locally

1. `npm install`
2. `npm start`
3. Open `http://localhost:8787`

Choose Online Multiplayer and enter a display name, or use the dice button to generate an adjective+animal name. Hosted pages use the shared HTTPS multiplayer backend automatically; a different backend can be configured with the `?backend=` query parameter or `TOPPL_BACKEND_URL`, and infrastructure details stay hidden in the game UI. Create room enters a room immediately and shows a copyable four-digit numeric room code in a left room rail, a neutral player list, and a right-side panel titled **Chat**. The **Room code** and **Players** labels match Chat’s size and color, every player name is dark green, and chat/player/turn text uses the larger readable multiplayer type scale. The right-side turn banner says **Your turn** or `<player name>'s turn`. On another computer, open the same game site, press Join room, paste the four-digit code, and press Join room. Clients reject outdated servers that return another room-code format. Chat errors are shown in the Chat panel and missed turn advances are retried automatically. The chat panel stays below the header and spectators can keep orbiting and zooming while another player moves; tower snapshots, turn enforcement, and reconnects work across browsers. Back returns to the choices without losing the name. For LAN testing from the directly served Node game, use the server computer's IP, for example `http://192.168.1.20:8787`; localhost always refers to the computer you're using. Allow port 8787 through the server computer's firewall if needed. An HTTPS game page requires an HTTPS game server.

Opening the HTML directly uses the shared multiplayer server, and room invites open its online copy of Toppl. To test against your local server, open `http://127.0.0.1:8787` after starting it. A direct file URL can also point to a running local server with `?backend=http://127.0.0.1:8787`.

The active player can pull/place/drop; everyone else can orbit and zoom. A landed block advances the turn. The latest tower, held block, physics joints, and collapse scene are broadcast approximately ten times per second. Incoming snapshots never change a spectator's camera. The active client simulates physics; the server owns turn permission, the accepted snapshot, and monotonically increasing state versions. This is a lightweight snapshot-sync model, **not** server-run physics or an anti-cheat engine.

## Multiplayer settings

The player who creates the room or starts a rematch with **Play again** can open **Room settings** to the right of Share. Turn time and special blocks each start off in a new room. With a time limit enabled, the countdown appears below the view controls once two players are connected. It runs until the block lands. If time reaches zero first, the active player loses and the game ends for everyone.

Special blocks have matching symbols on both ends. Each game, including a rematch, assigns the symbols to a random set of pullable blocks. Hover over **?** below the view controls or tap it to see each effect. A special block takes effect after it lands.

| Symbol | Effect |
| --- | --- |
| ×2 | The next player pulls two blocks. Their timer resets after the first block lands. |
| ⊘ | Skip your next turn. |
| ⇄ | Reverse the turn order. |
| + stopwatch | Add 5 seconds to the next turn of the player who placed it. Each turn can receive one bonus. |

The stopwatch appears on blocks and in the guide when the turn timer is enabled. **Play again** keeps the room settings and starts a fresh game.

## Reconnecting

The browser adapter saves an opaque room token, player ID and room code in localStorage, separately for each backend address. The token proves room ownership without third-party cookies or player accounts, so public player IDs cannot steal turns. Never share or log the token. Interrupted WebSockets reconnect automatically while the page remains open. Reloading returns to the game's normal mode; use Join room to return to the room. The adapter also exposes `reconnect()` for explicit session restoration. Names and seats exist only in memory; clearing browser storage loses that identity.

Disconnected players are skipped when a move advances. If the active player disconnects, the next connected player takes over the latest accepted tower state. Center view affects only that browser’s camera.

## Deploy to a Node host

Use Node 22 or later, one running process, and WebSocket support. Deploy this folder, not the surrounding Lovable/TanStack preview app. The portable Express server cannot be published as a long-running Node process through the Lovable publish button.

- **Render:** create a Node web service; build command `npm install`, start command `npm start`, health check `/health`.
- **Railway:** deploy this folder as a Node service; start command `npm start` and generate a public domain.
- **Fly.io:** use the included Dockerfile; configure `internal_port = 8787`, keep one machine running, and deploy it.
- Any VPS or local Node host works with the same commands. For HTTPS, put a WebSocket-capable reverse proxy in front of the process. The browser automatically uses `wss://` on HTTPS.

Set `PUBLIC_ORIGIN=https://your-actual-backend-domain` on hosted HTTPS deployments. `PORT` defaults to 8787 and can be supplied by the host. `ALLOWED_ORIGINS` defaults to `*`, accepting valid HTTP/HTTPS browser origins including Lovable preview and deployed domains; set it to a comma-separated list of exact origins to restrict access. API preflights allow Content-Type and X-Toppl-Session, and API errors always return JSON. Requests omit cookies and authenticate room membership with the opaque token. You do not need a private key, API key, or authentication provider. Hosts may require an account or charge for hosting; the software itself has no service dependency.

### Lovable preview and production frontend

The preview has development-only proxies to the local Node process on port 8787. Published Lovable/Vercel pages use the shared backend default; if you deploy a different Node server, open the game site with `?backend=https://your-actual-backend-domain` (or set the public build variable). Both computers must use the **same backend URL**, not their own localhost; the backend configuration remains outside the gameplay UI.

For a permanent frontend default, set the public build variable `VITE_TOPPL_BACKEND_URL` to that HTTPS URL before publishing. When embedding the HTML directly, use its `backend` query parameter or assign `window.TOPPL_BACKEND_URL` before the game script loads. A query parameter takes priority over the configured default. No backend URL is invented or deployed automatically. HTTPS frontends must use an HTTPS backend (`wss://` is selected automatically).

Rooms expire after **six hours without room activity**, checked once per minute. Game updates, app pings, joins, and disconnects update activity; HTTP reads do not. Server restarts/deployments destroy all rooms. Do not scale across multiple instances: in-memory rooms are not shared. On handoff, the next active browser resumes physics from the last accepted state.

## API and protocol

- `POST /api/rooms`, required `{ "name": "Player name" }` → `{ roomCode, playerId, sessionToken, room }` (201).
- `POST /api/rooms/:code/join`, `{ "name": "Player name", "playerId": "optional existing id" }` → `{ roomCode, playerId, sessionToken, room }`; existing identities require the matching `X-Toppl-Session` header or same-origin session cookie.
- `GET /api/rooms/:code` → public room state (no private session credentials).
- `/ws?room=ROOMCODE&playerId=PLAYERID&sessionToken=PRIVATE_ROOM_TOKEN` → WebSocket with room membership proof; the legacy same-origin cookie is also accepted. Configure reverse-proxy access logs not to record WebSocket query strings.

Client messages: `state.update` with JSON-object `state` and `action` (`init`, `update`, `pull`, `extract`, `dock`, `move`, `fall`, and legacy `place`, `drop`, `reset`), `turn.advance`, `settings.update` from `room.settingsPlayerId` with `settings: { turnSeconds, specialBlocks }`, `game.reset` with `state`, `game.rematch` with `state`, `chat.message` with `text`, and `ping`. Use `turnSeconds: 0` to disable the clock, or a whole number from 1 to 600 to enable it. An optional `version` rejects stale state updates. The browser sends the current `turn.number` as `turnNumber` with state updates and turn advances. A turn can only advance after an accepted `move` (sent after landing), or legacy `place`/`drop`. Client `force` flags never override permission. `state.update` with action `reset` is treated as a host-only reset. Chat messages are capped at 240 characters and do not participate in state versioning or turn advancement. `game.rematch` starts immediately from the player who pressed **Play again**; other players can reconnect or join the room during the new game.

Server messages: `room.joined`, `room.presence`, `settings.update`, `state.update`, `turn.update`, `game.reset`, `game.rematch`, `chat.message`, `room.error`, `pong`, using the shapes in the supplied brief. The current server generates exactly four numeric room codes, and clients reject outdated deployments that return another format. Names are required and trimmed to 32 characters; rooms allow 16 player seats, 1000 total live rooms, and 256 KiB per state/message. These are simple safety caps, not matchmaking rules. Player numbers preserve join order. Public presence includes offline seats. Chat is additive and does not change tower-state synchronization. When a tower falls, the result text identifies the collapsing player without a move-count table; **Play again** starts immediately and does not require every connected player to opt in.

## Verify

`npm test` tests real HTTP and WebSocket clients, turn enforcement, resets, presence, session ownership, cross-origin CORS, JSON errors, reconnects, shared final state, and room expiry. To test the UI, use two separate browser profiles, create/join, finish a move, confirm both towers match and the guest receives the turn, then enable the turn timer from the host and confirm both browsers show the same timeout result. Enable special blocks and use the symbol guide to check each effect.

## Files

- `server.js`: Express, WebSockets, room lifecycle, and session proof.
- `public/index.html`: original game with room controls and snapshot integration.
- `public/multiplayer.js`: small browser connection/reconnect adapter.
- `public/wood-samples.js` bundles the CC0 wood sounds for online and offline play. The slide uses a wood-rubbing recording by StarNinjas, and the knocks use Kenney’s wooden impacts. [StarNinjas’ recording](https://opengameart.org/content/saw-or-wood-impact) · [Kenney’s Impact Sounds](https://kenney.nl/assets/impact-sounds)
- `test/server.test.js`: backend regression tests.
- `Dockerfile`, `.dockerignore`: optional deployment packaging.

The surrounding Lovable project mirrors `public/` into `public/toppl/` and uses development-only proxies to the local Node process for interactive preview. A published static preview preserves Solo and Daily but cannot provide online rooms unless deployed with the portable Node server.
