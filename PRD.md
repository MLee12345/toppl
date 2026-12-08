# Toppl

Open [index.html](index.html) in a browser to play. The standalone prototype includes Solo Endless, local Pass & Play for two or more players, and a Daily Tower seeded by the UTC date. It runs offline with wooden blocks and a local tower stability simulation. Your best Solo score, personal streak, and Daily attempt are saved in the current browser when storage is available. Online multiplayer, native apps, and the wider progression system are covered in the roadmap below.

Tap or click a block below the top three layers and drag it along its length. The stack rocks against its points of support and falls if its weight shifts too far past them. Carry the extracted block up to the top. The game turns it to match the layer, and new layers run crosswise. Drag the block into position, let go, then click it to drop it. The game lines it up with an open spot. The turn advances once the block lands, and the tower keeps wobbling afterward. Drag empty space to orbit the tower. While carrying or placing, you can also drag the stack to orbit. Scroll or pinch to zoom.

## Product Requirements Document

App Store Subtitle: Multiplayer Physics Tower Party

Platforms: iOS, Android, Mobile Web

### Overview

Toppl is a fast-paced, physics-based multiplayer stacking and extraction game inspired by classic Jenga and Tetris. Players take turns (or team up in Co-Op mode) to extract glowing, material-diverse blocks from a precarious central tower balanced on a floating platform and place them on top—without causing the structure to collapse. By introducing elemental block physics (ice, rubber, magnets, heavy lead, fragile glass) alongside Duolingo-style daily and friend streaks, Toppl transforms a familiar tabletop classic into an unpredictable, high-retention digital party game.

### Audience

- Primary Audience: Casual mobile and web gamers (ages 13–28) who enjoy quick-session social games, party games, and physics-based chaos (e.g., fans of Tetris, Suika Game, Overcooked, and Among Us).
- User Personas:
  - The Social Competitor: Plays during lunch breaks, on the bus, or over voice chat with friends; loves trash-talking and sharing funny fail clips.
  - The Arcade Perfectionist: Enjoys mastering spatial physics, climbing daily solo leaderboards, and experimenting with how different materials interact.
  - The Streak Collector: Motivated by daily habits, cosmetic unlocks, and maintaining long play streaks with friends.

### Core Gameplay

1. Observe & Assess: Players orbit the 3D tower to inspect its current center of gravity, structural weak points, and block materials.
2. Grip & Extract: The active player selects a block (excluding the top three layers) and drags or nudges it out using touch or mouse physics, navigating friction and surrounding block weights.
3. Place & Balance: Once extracted, the block automatically transitions above the top of the tower, where the player positions, rotates, and drops it onto the highest layer.
4. Survive: Once the block lands, the turn passes or points are awarded. If blocks fall into the abyss below, the active player triggers a collapse and loses.

### Block Materials

To keep every tower unique, blocks spawn with distinct physical properties:

- Standard Wood: Baseline weight (1.0x) and moderate surface friction.
- Glacial Ice: Near-zero friction (0.05x); slides out effortlessly with minimal disturbance, but makes the layers resting directly above it prone to sliding off when tilted.
- Bouncy Rubber: High elasticity; absorbs vertical impact when dropped on top, but causes the tower to oscillate and wobble violently if bumped laterally.
- Neodymium Magnet: Emits a short-range magnetic field that pulls adjacent metal-trimmed blocks together, holding unstable overhangs in place—or yanking neighboring blocks out of alignment when extracted.
- Lead Core: Heavy density (3.0x standard weight); dramatically shifts the tower's center of gravity toward whichever side it is placed on.
- Fragile Glass (Event/High-Tier): Cracks if more than 3 layers are stacked directly on top of it or if dropped from too high, shattering into harmless dust and causing the upper tower to drop suddenly.

### Game Modes

- 1v1 Online Ranked & Casual (Core Mode): Real-time, turn-based matches against friends or global matchmaking with a 15-second shot clock per move to prevent stalling.
- Co-Op Tower Climb (2 Players): Two players team up on the same tower to reach a target height (e.g., 50 layers) using shared, limited "Stabilize" power-ups.
- Local Pass & Play (2+ Players): Players share a single device in person, passing the phone/tablet after each turn—ideal for lunch tables, road trips, or parties.
- Solo Endless Zen/Arcade: Single-player high-score chase where each successful pull increases a score multiplier based on block rarity and tower height.
- Daily Tower Challenge: A single, seeded tower layout identical for all players worldwide each day. Players get one attempt to complete as many successful moves as possible before the tower falls. The Daily Tower tab shows their move count, and the result screen offers a watch-only replay with a draggable timeline and 1×/2×/4× playback speed control.
- 4-Player Party Rumble (Phase 3): Four players take turns on a massive, extra-wide tower featuring sabotage modifiers (e.g., forcing the next player to pull a Lead block or spinning their camera).

### Controls

- Intuitive Two-Phase Input:
  - Phase 1 (Pull): Tap a block to lock onto it; drag smoothly to apply directional force. Dynamic tension lines and subtle haptic vibrations indicate how much friction and weight are pinning the block.
  - Phase 2 (Place): Drag the block up to the top layer. The game rotates it automatically. Drag it into position, let go, then click it to drop.
- Micro-Nudge Mechanic: Players can tap the opposite end of a block to "poke" it loose before pulling from the other side.

### Multiplayer and Social

- Zero-Friction Friend Invites: Players can generate a deep link (toppl.gg/play/xyz) or 4-digit room code from the home screen to launch a 1v1 or Co-Op lobby via iMessage, Discord, Snapchat, or WhatsApp—allowing guests to join directly via mobile web even before downloading the app.
- Matchmaking & Skill Rating: Casual 1v1 prioritizes sub-3-second queue times; Ranked 1v1 uses an Elo-based hidden MMR paired with League tiers to ensure fair matchups.
- Live Spectating & Turn Reactions: While waiting for an opponent's turn, players can orbit the tower freely, see a live ghost outline of which block their opponent is touching, and trigger animated quick-chat stickers (Sweating Block, Evil Grin, Calculated, RIP Tower).
- Disconnect & AFK Handling: If a player runs out the 15-second shot clock, the game automatically pulls and drops a random valid block on their behalf. Two consecutive timeouts forfeit the match.

#### Current Multiplayer UX

- Existing cross-computer tower snapshots, turn permission, reconnect behavior, and host reset flow remain unchanged.
- Active rooms keep the normal full-width top navigation. The left room/player rail matches the Chat panel’s width, uses title-case labels matching Chat’s size and ink color, and shows a four-digit numeric code in a larger, high-contrast, tabular style with an icon-only copy control. A full-width divider separates the room code from the player list. Rounded player rows are wide enough to show full generated names, and every player name—including non-local players—uses the established dark green text at a smaller size than the `Players` heading while the local `you` label stays muted gray and each card stays neutral. Turn ownership is communicated only in the right-side turn banner as `Your turn` or `<player name>'s turn`; the subtext for a waiting player is `Plan your next move.`. The padded, rounded right-side panel is titled simply `Chat` and uses consistent all-sides padding for its header, turn banner, message area, and composer. Chat messages, player names, and turn instructions use the larger readable multiplayer type scale. Chat is an additive room message stream and does not alter the tower-state protocol. The in-arena room/turn pill is not shown.
- The room sidebar begins below the multiplayer header instead of covering the top navigation. While another player acts, spectators continue receiving interpolated scene snapshots and can orbit, zoom, and inspect the tower; incoming snapshots do not cancel an active camera gesture.
- In desktop multiplayer, the four arena view controls remain visible in the gap immediately left of the Chat panel instead of being covered by it; compact layouts retain the controls in the stage toolbar.
- Multiplayer host restarts use the existing server-authorized reset flow without opening a blocking restart dialog over the live room.
- Creating or joining a room requires a display name. The empty field shows the neutral `Player` placeholder, while the in-field dice action generates a large adjective+animal combination bank (14,000+ combinations) for quick anonymous names. The room-code field always opens blank and is never prefilled from browser history; the empty-room status pill stays hidden until a room exists.
- Room codes are exactly four numeric digits. Clients reject outdated servers that return another format so joining remains predictable across computers.
- The multiplayer setup does not expose a server field. Hosted pages use the shared HTTPS backend by default; local Node/file pages use their local fallback, and a different backend can be selected through deployment/query configuration (`?backend=` or `TOPPL_BACKEND_URL`) without exposing infrastructure details in the game UI.
- Chat failures are surfaced inside the Chat panel, reconnecting chat can be retried without reloading the room, and a missed turn-advance is retried so clients do not remain frozen between turns. Existing cross-computer snapshots and turn authorization remain unchanged.
- Multiplayer collapse results show `You won!` or `You lost`; the detail reads `You toppled the tower.` when the local player caused the collapse, otherwise `<player name> toppled the tower.`. The result no longer includes a move-count summary. Players must explicitly choose `Play again` to enter the rematch; the additive rematch-ready flow keeps unselected players out until they opt in, then resets the shared tower without changing cross-computer snapshot or turn authorization behavior.

### Streaks

To drive daily habit formation and social accountability, Toppl features a dual-tier streak system:

- Personal Daily Streak:
  - Activation: Maintained by completing at least one full match (any mode) or finishing the Daily Tower Challenge within a 24-hour window.
  - Visual Escalation: The streak flame icon evolves as milestones are hit:
    - Days 1–6: Standard Orange Flame
    - Days 7–29: Electric Blue Flame
    - Days 30–99: Royal Purple Plasma Flame
    - Days 100+: Prismatic Rainbow Flame with animated sparks
  - Streak Freezes: Players can hold up to 2 "Ice Block Freezes" (purchased with earned Timber Tokens or won from chests) that automatically protect their streak if they miss a day.
  - Weekend Streak Wagers: Every Friday, players can opt into a "Double or Nothing" challenge—wager 100 Timber Tokens, complete games on both Saturday and Sunday, and receive 250 Timber Tokens on Monday.
- Co-Op Friend Streaks:
  - Players can link a shared streak with up to 5 friends. Both players must play at least one 1v1 or Co-Op match together (or send a "Streak Nudge" after completing their own daily game) to keep the shared flame alive.
  - Reaching 14-, 30-, and 100-day Friend Streaks unlocks exclusive duo-themed banners and matching block skins.

### Progression and Rewards

Players earn two non-pay-to-win currencies through gameplay: Timber Tokens (soft currency earned every match) and Golden Bolts (milestone currency earned from quests, streaks, and ranked tiers).

- Daily & Weekly Quests:
  - Daily (3 slots, refreshes every 24h): Quick objectives like "Extract 10 blocks," "Win 1 match in under 2 minutes," or "Successfully place 3 Rubber blocks." Completing all 3 opens a Daily Supply Crate containing Timber Tokens and a chance at a Streak Freeze.
  - Weekly (5 slots): Longer goals like "Reach Layer 35 in Co-Op Climb" or "Play 5 matches with a friend."
- Block Mastery Tracks:
  - Each elemental block type has its own 10-level mastery meter. Extracting and surviving turns with Ice, Magnet, or Lead blocks levels up that specific mastery, eventually unlocking a Master-Tier Foil Skin for that block type.
- Weekly Ranked Leagues:
  - Players are grouped into 30-person leaderboards each week based on trophies earned in 1v1 Ranked matches.
  - Tiers: Cardboard → Wood → Stone → Bronze → Silver → Gold → Diamond → Obsidian.
  - Top 5 players in each cohort promote to the next league every Sunday night and earn Golden Bolts; bottom 5 demote.

### Technical and Experience Requirements

- Deterministic Physics Engine: Multiplayer matches must use synchronized, deterministic rigid-body physics so both players see the exact same wobble and collapse in real time with minimal latency (<100ms).
- Physics Rules: Standard wood blocks use explicit mass, static friction, kinetic friction, restitution, and inertia. Each supported tower section evaluates its mass-weighted centre of gravity against the convex contact polygon; damped angular motion, static friction, kinetic sliding, and impact impulses keep supported rows seated while the tower settles. A sustained centre-of-gravity overhang triggers collapse, and the resulting physics is serialized through the existing multiplayer snapshots.
- Physical Feedback: Landings use impact-energy-driven wood thumps and filtered contact noise; extraction uses friction-sensitive scrape noise; collapses use a low-frequency impact bed. Canvas rendering adds a depth gradient, contact shadows, grain, and face shading to make the same physical events visually legible.
- Placement Rendering: A dropped block is committed to its target immediately and rendered once, eliminating a translucent preview/falling-block race and preserving the block’s material shade after landing.
- Occlusion Rendering: Structural rows are painted bottom-to-top, with camera-space depth used only between blocks in the same row; this keeps the tower solid while preserving believable same-layer occlusion.
- Backend Configuration: Hosted pages use the shared HTTPS Node backend by default; a different backend can be supplied through the `backend` query parameter or `TOPPL_BACKEND_URL`, while file pages use the documented loopback fallback. The backend field remains hidden from players. The local server accepts the browser’s opaque `Origin: null` from `file://` pages for both HTTP and WebSocket room connections. Cross-computer room synchronization remains unchanged.
- Performance: Maintain a locked 60 FPS on mid-range mobile devices and mobile web browsers, even when 60+ physics objects are colliding simultaneously.
- Instant Rematch Loop: Post-game collapse screen must allow a zero-loading-screen rematch within 2 seconds.
- Offline Support: Solo Endless mode and Local Pass & Play must work fully offline, syncing streak progress and earned Timber Tokens automatically once reconnected.
- Minimalist HUD: Clean, unobstructed view of the tower with a subtle top bar showing the turn timer, current tower height, active player indicator, and a quick-emote button.
- Camera Orbit & Inspection: Single-finger swipe on empty background space smoothly orbits 360 degrees around the tower; pinch-to-zoom allows inspection of tight gaps; a "Center View" button resets the camera immediately.
- Home Screen Streak Widget: Supports iOS/Android home screen widgets displaying the player's current streak flame and friend streak status (showing a sweating, nervous block character when less than 3 hours remain in the day).

### Monetization

- Zero Pay-to-Win Guarantee: All purchasable items are strictly visual. Hitboxes, friction coefficients, and weights remain identical across every skin.
- Starter & Theme Bundles: Direct purchase options for curated cosmetic packs (e.g., Midnight Neon Bundle containing a tower theme, collapse animation, and 2 Streak Freezes).
- Non-Intrusive Rewarded Ads: Optional rewarded video ads in Solo Mode to trigger a "Time Rewind" (undoing a fatal collapse once per run) or to double the Timber Tokens earned from a Daily Supply Crate.

### Success Metrics

- Day 1 / Day 7 / Day 30 Retention: Target >45% D1, >22% D7, and >10% D30 retention driven by the streak and friend-streak loops.
- Streak Participation Rate: >55% of daily active users (DAU) maintaining a streak of 3+ days.
- Viral Coefficient (K-Factor): >1.2, measured by new installs originating from Friend Streak invites.
- Average Session Length: 7–12 minutes (roughly 3–5 rapid matches per session).
- Rematch Rate: >60% of 1v1 matches resulting in an immediate rematch.

### Release Roadmap

- Phase 1 (MVP): Core deterministic physics engine, Standard/Ice/Rubber/Lead blocks, 1v1 Online + Pass & Play, Solo Endless mode, basic Personal Daily Streak, and Timber Token store.
- Phase 2 (Social & Retention): Magnet & Glass blocks, Co-Op Tower Climb, Friend Streaks, Home Screen Widgets, and Daily Quests.
- Phase 3 (Live Ops & Competitive): Weekly Ranked Leagues, Block Mastery tracks, seasonal tower modifiers (e.g., windy gusts, zero-gravity bursts), and 4-player Party Rumble mode.
