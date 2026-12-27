/* Charter & Crown — game data and icon library */
(function () {
  'use strict';

  const CC = (window.CC = window.CC || {});

  CC.TERRAIN_TYPES = ['plains', 'forest', 'highlands', 'coast', 'ruins'];

  CC.TERRAINS = {
    citadel: {
      name: 'High Citadel', short: 'Citadel', color: '#8f3030', color2: '#c6574f', stroke: '#4a1717',
      icon: 'citadel', resource: 'gold', defenseText: '+2 Defense',
      yieldText: '1 Gold + 2 Prestige each Upkeep (3 with 6 players)',
      rule: 'The seat of power. It can never hold a building or be a Home Hex. Its controller earns 1 Gold and 2 Prestige (3 with six players) during Upkeep, and defenders add +2 Defence here.'
    },
    plains: {
      name: 'Plains', short: 'Plains', color: '#b48b36', color2: '#dcb85b', stroke: '#6e5318',
      icon: 'wheat', resource: 'grain', defenseText: '+0 Defense',
      yieldText: '1 Grain · 2 with a Keep · +1 beside your Granary',
      rule: 'The breadbasket of the realm. A Granary makes adjacent Plains hexes you control yield +1 extra Grain when harvested. Bountiful Harvest adds another +1.'
    },
    forest: {
      name: 'Timberland', short: 'Timberland', color: '#2d6148', color2: '#4c8c67', stroke: '#163525',
      icon: 'leaf', resource: 'wood', defenseText: '+0 Defense',
      yieldText: '1 Wood · 2 with a Keep',
      rule: 'Dense timber, vital for Settlements, Guildhalls and Granaries. Each Keep doubles the hex’s harvest.'
    },
    highlands: {
      name: 'Highlands', short: 'Highlands', color: '#5c6876', color2: '#8794a3', stroke: '#303a45',
      icon: 'mountain', resource: 'stone', defenseText: '+1 Defense (+2 for House Ironhold)',
      yieldText: '1 Stone · 2 with a Keep',
      rule: 'Natural fortifications. Defenders add +1 here, and House Ironhold adds another +1. Stone fuels Keeps, Watchtowers and Cathedrals.'
    },
    coast: {
      name: 'Coast / River', short: 'Coast', color: '#2b6284', color2: '#5091b7', stroke: '#15384e',
      icon: 'wave', resource: 'gold', defenseText: '+0 Defense',
      yieldText: '1 Gold · 2 with a Keep',
      rule: 'Waterways let any house place a Charter Settlement on an empty Coast / River hex. House Alver treats all Coast / River hexes as adjacent when marching banners.'
    },
    ruins: {
      name: 'Ancient Ruins', short: 'Ruins', color: '#684878', color2: '#9670a8', stroke: '#36233f',
      icon: 'ruin', resource: 'choice', defenseText: '+0 Defense',
      yieldText: '1 resource of your choice · 2 with a Keep',
      rule: 'The first player to place a Settlement here draws 1 Secret Charter and gains 1 Influence (once per hex). A controlled Ruins hex yields 1 resource of your choice when harvested.'
    }
  };

  CC.TERRAIN_ICONS = {
    bountiful: 'wheat', raiders: 'sword', fair: 'scales', iron: 'stone',
    pilgrimage: 'cathedral', tax: 'coin', frost: 'snow', tournament: 'shield'
  };

  CC.ORDERS = [
    {
      id: 'charter', name: 'Charter', tag: 'Expand', icon: 'flag',
      desc: 'Place 1 Settlement for free on an empty hex (no building, no Banners) adjacent to your territory or on any Coast / River hex. If it is Ancient Ruins, claim its first-claim reward. The hex joins your territory.',
      bonus: 'Also gain 1 resource of the hex’s type.'
    },
    {
      id: 'raise', name: 'Raise', tag: 'Build', icon: 'hammer',
      desc: 'Construct 1 building on a hex you control (paying its cost), or upgrade your Settlement into a Keep. Pay +1 extra Gold to build a second structure this turn.',
      bonus: 'Save 1 Wood or 1 Stone on this turn’s build.'
    },
    {
      id: 'harvest', name: 'Harvest', tag: 'Produce', icon: 'wheat',
      desc: 'Collect the yield of up to 3 controlled hexes (a hex with a Keep yields 2). Each Guildhall / Port you control adds +2 Gold (max +4 Gold).',
      bonus: 'Also gain 1 Grain or 1 Wood.'
    },
    {
      id: 'muster', name: 'Muster', tag: 'Recruit · March', icon: 'shield',
      desc: 'Place up to 2 Banners from your supply onto hexes you control, then move any of your Banners up to 2 hexes each. Entering a hex with enemy Banners triggers a Skirmish and ends that Banner’s move.',
      bonus: '+1 strength in one Skirmish you fight this round.'
    },
    {
      id: 'trade', name: 'Trade', tag: 'Market · Pacts', icon: 'scales',
      desc: 'Make up to 2 Royal Market exchanges (buy or sell). You may form a Trade Pact with a table neighbour or invoke an existing Pact: both partners gain +1 Gold (once per Trade play).',
      bonus: '+1 Gold.'
    },
    {
      id: 'court', name: 'Court', tag: 'Recall · Herald', icon: 'crown',
      desc: 'Recall ALL your exhausted Orders — Court itself is never exhausted. Gain 2 Influence, claim the First Herald for next round, and draw 2 Charters, keeping 1.',
      bonus: '+1 Influence.'
    }
  ];
  CC.ORDERS_BY_ID = Object.fromEntries(CC.ORDERS.map((o) => [o.id, o]));

  CC.HOUSES = [
    {
      id: 'vance', name: 'House Vance', seat: 'Suncrest', sigil: 'sun', color: '#d5a13d', light: '#ffe3a1',
      short: '+1 Gold · pact windfalls pay +1 extra Gold',
      desc: 'Whenever a Trade Pact you hold pays out (including when you form it), gain +1 extra Gold. Start with 1 additional Gold coin.',
      identity: 'Wealth & Bribes'
    },
    {
      id: 'briar', name: 'House Briar', seat: 'Greenmarch', sigil: 'leaf', color: '#4d9d6c', light: '#b8e6c8',
      short: 'Charter also brings 1 Wood (2 on Timberland)',
      desc: 'Whenever you play Charter, also gain 1 Wood — or 2 Wood if the Settlement is placed on Timberland.',
      identity: 'Rapid Expansion'
    },
    {
      id: 'ironhold', name: 'House Ironhold', seat: 'Cragmoor', sigil: 'mountain', color: '#a7b1c2', light: '#edf1f8',
      short: 'Keeps & Watchtowers cost 1 less Stone · Highlands +1 Defence',
      desc: 'Keeps and Watchtowers cost 1 less Stone (minimum 1). Your Highlands hexes gain +1 additional Defence in Skirmishes.',
      identity: 'Stone Bastion'
    },
    {
      id: 'alver', name: 'House Alver', seat: 'Tidewatch', sigil: 'wave', color: '#438fc3', light: '#b9e2fb',
      short: 'All Coast / River hexes count as adjacent when marching',
      desc: 'You may treat all Coast / River hexes as adjacent to one another for Charter placement and Banner movement (each hop still costs 1 step, max 2 steps).',
      identity: 'Maritime Reach'
    },
    {
      id: 'korr', name: 'House Korr', seat: 'Redvale', sigil: 'sword', color: '#cf5d56', light: '#ffc0b9',
      short: 'Muster recruits 3 · win ties when attacking with 3+ Banners',
      desc: 'Muster recruits 1 extra Banner (3 total). You win ties on non-Citadel hexes when attacking with 3+ Banners.',
      identity: 'Martial Tempo'
    },
    {
      id: 'solis', name: 'House Solis', seat: 'Ashenspire', sigil: 'flame', color: '#a575c3', light: '#e5c5f7',
      short: '+1 Charter · Court draws 3 keep 2, or once per game +2 Prestige',
      desc: 'Start with 1 extra Royal Charter card. When playing Court, draw 3 Charters and keep 2 — or once per game gain +2 Prestige instead of drawing.',
      identity: 'Intrigue & Council'
    }
  ];
  CC.HOUSES_BY_ID = Object.fromEntries(CC.HOUSES.map((h) => [h.id, h]));

  CC.EVENTS = [
    {
      id: 'bountiful', title: 'Bountiful Harvest', tag: 'Economy',
      desc: 'All Plains hexes produce +1 extra Grain whenever harvested this round.',
      foot: 'Favourable Season'
    },
    {
      id: 'raiders', title: 'Border Raiders', tag: 'Threat',
      desc: 'Each player who controls no Watchtower and no Keep loses 1 resource of their choice from their stock (or 1 Gold).',
      foot: 'Defence Check'
    },
    {
      id: 'fair', title: 'Royal Fair', tag: 'Trade',
      desc: 'Market rates are 1-for-1 this round: sell 1 resource for 1 Gold, or buy 1 resource for 1 Gold. Each Guildhall / Port adds +1 extra Gold to its owner’s Harvest.',
      foot: 'Market Boom'
    },
    {
      id: 'iron', title: 'Iron Shortage', tag: 'Scarcity',
      desc: 'Buying Stone from the Market costs +1 Gold this round. During Upkeep, each player who controls a Highlands hex gains +1 Influence.',
      foot: 'Highlands Bonus'
    },
    {
      id: 'pilgrimage', title: 'Pilgrimage', tag: 'Monuments',
      desc: 'Building a Cathedral this round costs 1 less Stone (2 Stone + 2 Gold) and immediately awards +2 bonus Prestige.',
      foot: 'Builder’s Window'
    },
    {
      id: 'tax', title: 'Tax Collector', tag: 'Upkeep',
      desc: 'During Upkeep, each player holding more than 8 Grain, Wood and Stone combined must pay 1 Gold or discard 2 resources. Gold coins do not count.',
      foot: 'Anti-Hoarding'
    },
    {
      id: 'frost', title: 'Early Frost', tag: 'Winter',
      desc: 'This round, Harvest yields from outer-rim hexes (the furthest ring from the Citadel) are reduced by 1 (minimum 1) unless the hex has a Keep or is adjacent to one of your Granaries.',
      foot: 'Tall Kingdom Buff'
    },
    {
      id: 'tournament', title: 'Grand Tournament', tag: 'Prestige',
      desc: 'At the end of Phase 2, the player with the most Banners on the board gains +2 Influence and +2 Gold. Tied players each gain +1 Influence and +1 Gold.',
      foot: 'Military Check'
    }
  ];
  CC.EVENTS_BY_ID = Object.fromEntries(CC.EVENTS.map((e) => [e.id, e]));

  CC.CHARTERS = [
    { id: 'ruinsWarden', title: 'Warden of the Ruins', tag: 'Territory', desc: 'Score 1 Prestige for each Ancient Ruins hex you control (maximum 6).' },
    { id: 'breadbasket', title: 'Breadbasket', tag: 'Territory', desc: 'Score 3 Prestige if you control at least 5 Plains hexes, or 6 Prestige if you control 8 or more.' },
    { id: 'timberBaron', title: 'Timber Baron', tag: 'Territory', desc: 'Score 1 Prestige for every 2 Timberland hexes you control (maximum 6).' },
    { id: 'highlandBastion', title: 'Highland Bastion', tag: 'Buildings', desc: 'Score 2 Prestige for each Keep you control on a Highlands hex (maximum 6).' },
    { id: 'merchantGuild', title: 'Merchant Guild', tag: 'Buildings', desc: 'Score 2 Prestige for each Guildhall / Port you control (maximum 6).' },
    { id: 'devoutRealm', title: 'Devout Realm', tag: 'Buildings', desc: 'Score 2 Prestige for each Cathedral you control (maximum 6).' },
    { id: 'citadelLoyalist', title: 'Citadel Loyalist', tag: 'Crown', desc: 'Score 1 Prestige for each round you controlled the High Citadel, including the final round (maximum 6).' },
    { id: 'marchBanners', title: 'March of Banners', tag: 'Territory', desc: 'Score 1 Prestige for each outer-rim hex you control (maximum 6).' },
    { id: 'courtIntrigue', title: 'Court Intrigue', tag: 'Crown', desc: 'Score 2 Prestige if you hold at least 3 Influence at the end of the game, or 5 Prestige if you hold 6 or more.' },
    { id: 'royalTreasury', title: 'Royal Treasury', tag: 'Wealth', desc: 'Score 1 Prestige for every 3 Gold coins you hold at the end of the game (maximum 6).' },
    { id: 'fortifiedRealm', title: 'Fortified Realm', tag: 'Buildings', desc: 'Score 2 Prestige for each Watchtower you control (maximum 6).' },
    { id: 'heartland', title: 'Heartland', tag: 'Territory', desc: 'Score 2 Prestige for each hex you control within 2 steps of the High Citadel (maximum 6).' }
  ];
  CC.CHARTERS_BY_ID = Object.fromEntries(CC.CHARTERS.map((c) => [c.id, c]));

  CC.BUILDINGS = {
    settlement: {
      name: 'Settlement', cost: { wood: 1, grain: 1 }, vp: 1, defense: 0, icon: 'settlement',
      rule: 'A foothold of civilization. Charter places one for free on an eligible empty hex; Raise can build one on any controlled, building-free hex.'
    },
    keep: {
      name: 'Keep', cost: { stone: 2, wood: 1 }, vp: 3, defense: 2, icon: 'keep', upgradeOnly: true,
      rule: 'Upgrade a controlled Settlement. A controlled Keep hex yields twice its terrain resource, adds +2 Defence, and is required beside a Cathedral.'
    },
    granary: {
      name: 'Granary', cost: { wood: 1, stone: 1 }, vp: 1, defense: 0, icon: 'granary',
      rule: 'Plains hexes you control adjacent to your Granary yield +1 extra Grain when harvested.'
    },
    watchtower: {
      name: 'Watchtower', cost: { stone: 2 }, vp: 1, defense: 2, icon: 'watchtower',
      rule: 'Adds +2 Defence here and makes its controller immune to Border Raiders.'
    },
    guildhall: {
      name: 'Guildhall', cost: { wood: 2, gold: 1 }, vp: 2, defense: 0, icon: 'guildhall',
      rule: 'Each Guildhall you control adds +2 Gold to Harvest (max +4), lets you make 2 Upkeep market exchanges, and buys market resources for 1 Gold.'
    },
    cathedral: {
      name: 'Cathedral', cost: { stone: 3, gold: 2 }, vp: 5, defense: 1, icon: 'cathedral',
      rule: 'Build on a controlled, building-free hex adjacent to a controlled Keep. It grants +2 Influence, adds +1 Defence, counts as one extra hex of its terrain for Majorities, and takes one miniature from the Monument Pool.'
    }
  };
  CC.BUILDING_TYPES = ['settlement', 'keep', 'granary', 'watchtower', 'guildhall', 'cathedral'];

  CC.ICONS = {
    crown: '<path d="M3 19h18M4 8l4 4 4-7 4 7 4-4-2 9H6L4 8z"/><path d="M8 13v3M12 12v4M16 13v3"/>',
    scroll: '<path d="M7 4h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z"/><path d="M8 8h7M8 12h7M8 16h4"/>',
    hammer: '<path d="M13 5l6 6-3 3-6-6 3-3zM10 8l-1 2M4 20l9-9M3 21l1-1"/>',
    wheat: '<path d="M12 21V8M12 8c0-3 2-5 4-6 1 2 1 5-1 7M12 10c0-3-2-5-4-6-1 2-1 5 1 7M12 15c0-2 2-4 4-5 0 3-1 5-4 6M12 15c0-2-2-4-4-5 0 3 1 5 4 6M12 19c0-2 2-3 4-4 0 2-1 4-4 5M12 19c0-2-2-3-4-4 0 2 1 4 4 5"/>',
    shield: '<path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6l8-3z"/><path d="M12 7v10M8 10h8"/>',
    scales: '<path d="M12 4v16M5 7h14M5 7l-3 6a4 4 0 0 0 6 0L5 7zm14 0l-3 6a4 4 0 0 0 6 0l-3-6zM8 20h8"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/>',
    book: '<path d="M4 5a3 3 0 0 1 3-2h13v16H7a3 3 0 0 0-3 3V5zM4 19a3 3 0 0 1 3-3h13"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 8a7 7 0 0 1 11.6-1L20 12M4 12l2.3 5a7 7 0 0 0 11.6-1"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-4 2-6 6-6s6 2 6 6M16 5a3 3 0 0 1 0 6M17 14c2.5.4 4 2.3 4 6"/>',
    coin: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M9 10h6M9 14h6"/>',
    wood: '<path d="M5 19C5 9 11 4 20 4c0 9-5 15-15 15zM5 19L14 10M10 14l1-4M14 10l-1 4"/>',
    stone: '<path d="M4 17l4-10 8-3 4 6-3 9H6l-2-2zM8 7l5 6 7-3M13 13l1 6"/>',
    influence: '<path d="M12 2.5l3.2 6.6 7.3 1-5.3 5.2 1.3 7.2L12 19.1l-6.5 3.4 1.3-7.2L1.5 10l7.3-1L12 2.5z"/>',
    flag: '<path d="M6 21V4M6 5h11l-2 4 2 4H6"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1"/>',
    leaf: '<path d="M5 19C5 9 11 4 20 4c0 9-5 15-15 15zM5 19L14 10"/>',
    mountain: '<path d="M2 20l7-12 4 7 3-4 6 9H2zM7 10l2 3M15 12l2 2"/>',
    wave: '<path d="M2 8c3-3 5-3 8 0s5 3 8 0 4-2 4-2M2 14c3-3 5-3 8 0s5 3 8 0 4-2 4-2M2 20c3-3 5-3 8 0s5 3 8 0 4-2 4-2"/>',
    sword: '<path d="M14 4h6v6l-9 9-3-3 9-9M5 14l5 5M4 20l4-4M16 6l2 2"/>',
    flame: '<path d="M12 22c4 0 7-3 7-7 0-5-5-7-4-12-5 3-8 7-8 11 0 1 .2 2 .5 3-.8-.3-1.5-1-2-1.5C5 17 8 22 12 22z"/>',
    snow: '<path d="M12 2v20M3.3 7l17.4 10M20.7 7L3.3 17M8.5 3.5L12 7l3.5-3.5M8.5 20.5L12 17l3.5 3.5"/>',
    settlement: '<path d="M3 11l9-8 9 8v9h-6v-6H9v6H3v-9z"/><path d="M12 3v5"/>',
    keep: '<path d="M5 21V8h3V4h2v4h4V4h2v4h3v13h-5v-5h-4v5H5z"/><path d="M8 12h2M14 12h2"/>',
    granary: '<path d="M3 10l9-7 9 7v11H3V10zM8 21v-7h8v7M8 11h8M12 8v8"/>',
    watchtower: '<path d="M7 21V8h10v13M5 8h4V5h2v3h2V5h2v3h4M10 21v-5h4v5M10 11h4"/>',
    guildhall: '<path d="M3 21h18M5 21V10h14v11M8 10V6h8v4M9 14h2M13 14h2M9 17h2M13 17h2M12 2v4"/>',
    cathedral: '<path d="M12 2v6M9 5h6M5 21V11l7-5 7 5v10h-4v-6h-6v6H5zM12 11v2"/>',
    star: '<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9L12 2.5z"/>',
    swords: '<path d="M4 4l10 10M20 4L10 14M3 15l6 6M21 15l-6 6M14 14l4 4M10 14l-4 4"/>',
    check: '<path d="M4 12l5 5L20 6"/>',
    close: '<path d="M5 5l14 14M19 5L5 19"/>',
    map: '<path d="M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3V6zM9 3v15M15 6v15"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    ruin: '<path d="M4 21h16M6 21V9h3v12M11 21V5h3v16M16 21V11h3v10M4 9l3-3 3 2 3-4 3 3 2-1M9 9v3M14 11v4M19 14v2"/>',
    citadel: '<path d="M3 21h18M4 21V9h4V5h2v4h4V5h2v4h4v12M8 13h2M14 13h2M11 21v-5h2v5M12 4V2"/>',
    arrow: '<path d="M4 12h16M14 6l6 6-6 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
  };

  CC.icon = function (name, size, cls) {
    const s = size || 18;
    const c = cls ? ' ' + cls : '';
    return '<svg class="i' + c + '" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (CC.ICONS[name] || CC.ICONS.star) + '</svg>';
  };

  /* Nested SVG icon for use inside a parent <svg>. */
  CC.svgIcon = function (name, cx, cy, size, cls) {
    const s = size;
    const half = s / 2;
    const c = cls ? ' ' + cls : '';
    return '<svg class="i svg-i' + c + '" x="' + (cx - half).toFixed(2) + '" y="' + (cy - half).toFixed(2) + '" width="' + s.toFixed(2) + '" height="' + s.toFixed(2) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (CC.ICONS[name] || CC.ICONS.star) + '</svg>';
  };
})();
