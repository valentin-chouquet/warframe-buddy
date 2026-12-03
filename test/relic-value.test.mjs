import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relicValue, rankRelics, RELIC_SORTS } from '../src/relic-value.mjs';

// Relique modèle : 3 Common @25.33, 2 Uncommon @11, 1 Rare @2 (somme ≈ 100 %).
const REWARDS = [
  { name: 'A Prime Blueprint', rarity: 'Common', chance: 25.33, ducats: 15 },
  { name: 'B Prime Barrel', rarity: 'Common', chance: 25.33, ducats: 15 },
  { name: 'Forma Blueprint', rarity: 'Common', chance: 25.33, ducats: null },
  { name: 'C Prime Receiver', rarity: 'Uncommon', chance: 11, ducats: 45 },
  { name: 'D Prime Grip', rarity: 'Uncommon', chance: 11, ducats: 45 },
  { name: 'E Prime Chassis', rarity: 'Rare', chance: 2, ducats: 100 },
];
// Prix plat par pièce (E = la rare chère).
const PRICES = { 'A Prime Blueprint': 5, 'B Prime Barrel': 8, 'C Prime Receiver': 20, 'D Prime Grip': 12, 'E Prime Chassis': 120 };
const platOf = (n) => PRICES[n] ?? null;

test('relicValue — pic = meilleure pièce', () => {
  const v = relicValue(REWARDS, platOf);
  assert.equal(v.peakPlat, 120);   // E
  assert.equal(v.peakDucats, 100); // E
});

test('relicValue — espérance = somme chance×valeur', () => {
  const v = relicValue(REWARDS, platOf);
  // plat : .2533*5 + .2533*8 + 0(Forma) + .11*20 + .11*12 + .02*120 = 1.2665+2.0264+2.2+1.32+2.4 = 9.2129 → 9.2
  assert.equal(v.expPlat, 9.2);
  // ducats : .2533*15*2 + .11*45*2 + .02*100 = 7.599+9.9+2 = 19.499 → 19.5
  assert.equal(v.expDucats, 19.5);
});

test('relicValue — Forma sans plat/ducat compte 0, hasPlat vrai', () => {
  const v = relicValue(REWARDS, platOf);
  assert.equal(v.hasPlat, true);
  const forma = v.byReward.find((r) => r.name === 'Forma Blueprint');
  assert.equal(forma.plat, null);
  assert.equal(forma.ducats, null);
});

test('relicValue — aucun prix connu → hasPlat faux, pic plat 0', () => {
  const v = relicValue(REWARDS, () => null);
  assert.equal(v.hasPlat, false);
  assert.equal(v.peakPlat, 0);
  assert.equal(v.expPlat, 0);
  assert.equal(v.peakDucats, 100); // ducats indépendants du marché
});

test('relicValue — rewards vide / non tableau', () => {
  const v = relicValue(null, platOf);
  assert.deepEqual([v.peakPlat, v.expPlat, v.peakDucats, v.hasPlat], [0, 0, 0, false]);
});

test('rankRelics — tri décroissant par métrique, égalité stable par nom', () => {
  const relics = [
    { name: 'R-low', rewards: [{ name: 'A Prime Blueprint', chance: 100, ducats: 15 }] },   // peak 5
    { name: 'R-high', rewards: [{ name: 'E Prime Chassis', chance: 100, ducats: 100 }] },    // peak 120
    { name: 'R-mid', rewards: [{ name: 'C Prime Receiver', chance: 100, ducats: 45 }] },      // peak 20
  ];
  const byPlat = rankRelics(relics, platOf, 'peakPlat').map((r) => r.name);
  assert.deepEqual(byPlat, ['R-high', 'R-mid', 'R-low']);
  const byDuc = rankRelics(relics, platOf, 'peakDucats').map((r) => r.name);
  assert.deepEqual(byDuc, ['R-high', 'R-mid', 'R-low']);
});

test('rankRelics — métrique inconnue → repli peakPlat', () => {
  const relics = [{ name: 'X', rewards: REWARDS }];
  assert.equal(RELIC_SORTS.peakPlat, RELIC_SORTS.peakPlat);
  const r = rankRelics(relics, platOf, 'bogus');
  assert.equal(r[0].value.peakPlat, 120);
});
