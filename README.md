# Charter & Crown — Playable Digital Edition

A complete, browser-playable adaptation of the **Charter & Crown v0.2** tabletop design document.

**First time playing?** Read the full player manual: [HOW-TO-PLAY.md](HOW-TO-PLAY.md).

## Play now

Open [index.html](index.html) in a modern browser (Chrome, Edge, Firefox, Safari). There is no build step, server, account, network call, or external dependency.

- **Solo vs AI** — play one noble house against 3–5 rival houses.
- **Pass & Play** — 4–6 human sovereigns share one screen, choosing Royal Orders in secret.
- **Autosave** — the current realm is stored in this browser's local storage and resumes on reload.
- **Rules built in** — click **Codex** at any time for the full rules, card references, buildings and scoring.

The original design document is preserved as [design-doc.html](design-doc.html).

## What is implemented

- Modular **37 / 49 / 61 hex** realms for 4 / 5 / 6 players, with terrain distribution, evenly spaced Home Hexes and guaranteed non-Ruins starting seats.
- All **six Royal Orders** — Charter, Raise, Harvest, Muster, Trade, Court — with their Influence-powered Bonus lines.
- All **six asymmetric Noble Houses**: Vance, Briar, Ironhold, Alver, Korr and Solis.
- All **eight Season Events**, including Upkeep obligations, Market shifts, Early Frost, Pilgrimage and the Grand Tournament.
- **Six building types**: Settlements, Keeps, Granaries, Watchtowers, Guildhalls/Ports and Cathedrals, with captures intact and Monument Pool tracking.
- **Skirmishes** with secret 0–2 Gold commitments, terrain/building/Keep/Watchtower/Cathedral Defence, Korr tie-breaking, non-elimination retreats, and an eight-Banner supply per house.
- **Trade Pacts**, neighbour swapping, Vance windfalls, the Royal Market, Guildhall discounts, and the full 1-for-1 Royal Fair rates.
- **Exhaustion cycle** (Court recalls all), Upkeep Gold recalls, Influence hoarding, and Court's First Herald claim.
- **Final scoring** for controlled buildings, five terrain Majorities (with Cathedrals counting twice for their terrain), Citadel Prestige, all twelve Secret Charter designs, stock sets, and the three tiebreakers.
- **Interactive map**: hover/click any hex to inspect its terrain, control, building, Banners, yield and rule. Valid targets glow, enemy skirmish targets glow red, and your movable Banner stacks have blue rings.
- **Responsive layout** for desktop and mobile, keyboard-activatable hexes, autosave/resume, pause-free AI turns, and a built-in tabbed card/rules Codex.

## Digital table conventions

- Seat 1 (the first human in Solo, or Player 1 in Pass & Play) begins Season I as First Herald.
- Every house begins with **1 Secret Charter**; House Solis begins with **2**.
- The eight Season Events and 24 Secret Charter cards are shuffled without exposing hidden information. Discarded Charters are recycled if a draw ever needs them.
- House Solis's once-per-game Court choice is offered as **Draw 3, keep 2** or **take +2 Prestige instead**.
- An empowered Raise's resource discount is applied automatically to a matching build cost when possible and shown on the structure buttons.
- If the Monument Pool empties, the current season finishes and final scoring follows immediately; otherwise the game ends after Season VI.
- AI houses use the same costs, events, movement limits, defence and scoring as human players.

## Files

| File | Purpose |
| --- | --- |
| [index.html](index.html) | Entry point and page shell |
| [styles.css](styles.css) | Visual system, responsive layout and animations |
| [data.js](data.js) | Card, house, event, terrain, building and icon data |
| [game.js](game.js) | Rules engine, AI opponents, rendering, persistence and interaction |
| [HOW-TO-PLAY.md](HOW-TO-PLAY.md) | Complete player manual: setup, screens, Orders, Skirmishes, scoring, tips and troubleshooting |
| [design-doc.html](design-doc.html) | Preserved original Charter & Crown v0.2 design document |
| [tests/](tests/) | Optional automated browser tests (no runtime dependency) |

## Tests

The optional tests drive a headless Chrome instance through the real interface. They require Node 22+ and Chrome installed at the default Windows path.

```powershell
node tests/rules-test.mjs        # 119 rules assertions (realm, orders, houses, skirmishes, scoring…)
node tests/ui-edge-tests.mjs     # Solis Court, empowerment, early ending, reload persistence
node tests/playthrough.mjs       # full 4-player Solo game through the UI; PLAYERS=5/6, MODE=pass supported
```

Additional scripts under [tests/](tests/) capture the key screens for visual review.

## Design credit

**Charter & Crown** — Game Design Document v0.2 · A 4–6 player area-control / engine-building kingdom builder. This implementation follows that document's rules and uses the same card, house, event and terrain text.
