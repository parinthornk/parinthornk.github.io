# Crownward — Digital Edition

A complete, offline-playable browser implementation of the Crownward v09 board game rules.

## Play now

Open [index.html](index.html) in a modern browser. No server, build step, account, or internet connection is required.

The game opens directly into the setup phase for a 4-player table: **Crimson is you, and the other three seats are computer opponents**. Click a highlighted outer-ring hex for your starting Village, then click one of the six highlighted sides for your starting Road. The computers will place their own starting realms and Round 1 will begin.

Use **New game** at the top right to choose 4, 5, or 6 players, make any seat Human or Computer, and choose the First Player Crown. Multiple Human seats support pass-and-play on one device. All-Computer tables play themselves.

## What is implemented

- **Maps for 4–6 players:** exact v09 terrain bags (37 / 49 / 61 hexes), 1 / 2 / 3 Crown Citadels, 4 / 4 / 6 Ruins and Discovery tokens, and the full road/network model including boundary-side Roads.
- **Full turn loop:** clockwise setup, rotating First Player Crown, two actions per turn, Harvest once per turn, Build, Tax, Bank Trade, player-to-player bundle trades, Charters, and end-of-turn timing.
- **All structures:** Road, Village, Town, Keep, and Grand Wonder, including Keep overlays, linked Citadel placement, one-time Wonder adjacency VP, immediate VP, Market Toll, and Coin substitution.
- **Complete content:** all 18 Decrees, 24 Charters, 6 Royal Council Bonus Tiles, and 15 Discovery Tokens from the design document.
- **Every scoring ceremony:** Age I terrain/Road scoring, Age II Town/Keep scoring and per-Citadel influence, the secret Council vote with tie-break, final Keep/kingdom/Charter scoring, Council Bonus Tiles, and the full tie-breaker chain.
- **Computer opponents:** heuristic players that place starting realms, Harvest, build and upgrade, choose Goldpeak outputs, claim Charters, vote in the Council, and evaluate trade offers.
- **Playable interface:** clickable SVG map with legal-target highlighting, Harvest and Build dialogs, Bank/Rival trade dialogs, Charter claiming, Council ballots, help guide, final standings, and automatic local save/resume.

The in-game **How to play** dialog contains a summarized reference. The full design document remains in [kingdom-builder-design.html](kingdom-builder-design.html).

## Tips for playing

- When you choose a Build option, the board changes into **placement mode**: all legal hexes or sides glow gold. Click one to finish the build, or use **Cancel build** above the map.
- A free Road from **Surveyor’s Charter** is a forced pending choice. Choose a highlighted side; it costs no action or Timber.
- Claimable Royal Charters pulse gold and show a **Claim Charter** button. **Crown Treasury** only appears in the end-of-turn window once both actions are spent.
- The game saves after every change in the browser’s local storage. **New game** replaces the saved realm only after you confirm the new table.

## Verification

The rules engine has no dependencies. Run its automated suite with Node.js:

```powershell
node tests/engine.test.js
```

The suite covers the board graph, all 4/5/6-player bags, setup, Coin substitution, every cost-changing Decree, Harvest yields, all 24 Charter predicates, Wonders, Market Toll, Discovery choices, trading, scoring, Council ties, final ties, and complete all-computer games across each player count.

During development the interface was additionally exercised with jsdom, including 15 DOM/UI scenarios and three complete 4-player human-vs-computers games driven entirely through clicks. The playable build itself has no test-only dependencies.

## Files

| File | Purpose |
| --- | --- |
| [index.html](index.html) | Game shell and layout |
| [styles.css](styles.css) | Responsive parchment-and-crimson visual design |
| [game.js](game.js) | Pure rules engine and complete content data |
| [ai.js](ai.js) | Heuristic computer opponents |
| [app.js](app.js) | Board renderer, dialogs, controls, save/resume, and AI pacing |
| [tests/engine.test.js](tests/engine.test.js) | Dependency-free rules and simulation tests |
