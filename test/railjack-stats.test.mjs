import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeShipStats, RJ_BASE_STATS } from '../src/railjack-stats.mjs';

// Lignes rj_component MINIMALES mais réalistes (mêmes libellés/units que le vrai tableau wiki),
// pour un seul composant par slot — assez pour exercer la résolution Tag→label.
const ROWS = [
  { comp_slot: 'plating', house: 'Zetki', mk: 'III', stats: [
    { label: 'Hull (Health)', min: 3600, max: 4800, unit: '' },
    { label: 'Armor', min: 2350, max: 2938, unit: '' },
  ] },
  { comp_slot: 'shield', house: 'Zetki', mk: 'III', stats: [
    { group: 'Item Stats', label: 'Shield Capacity', min: 1050, max: 1500, unit: '' },
    { group: 'Item Stats', label: 'Shield Recharge Delay Reduction', min: 1, max: 4, unit: 's' },
    { group: 'Item Stats', label: 'Shield Recharge per second', min: 10, max: 12, unit: '%' },
  ] },
  { comp_slot: 'engines', house: 'Zetki', mk: 'III', stats: [
    { group: 'Item Stats', label: 'Engine Speed', min: 20, max: 40, unit: 'm/s' },
    { group: 'Equipped Stats', label: 'Engine Speed', min: 170, max: 190, unit: 'm/s' },
    { group: 'Equipped Stats', label: 'Engine Boost', min: 1.35, max: 1.55, unit: 'x' },
  ] },
  { comp_slot: 'reactor', house: 'Zetki', mk: 'III', stats: [
    { label: 'Duration', min: 0, max: 0, unit: '%' },
    { label: 'Range', min: 20, max: 40, unit: '%' },
    { label: 'Strength', min: 40, max: 60, unit: '%' },
  ] },
];

test('computeShipStats — roll connu (q=1, roll parfait vérifié sur un vrai compte) : Shield/Engine Speed/Battle Mod exacts', () => {
  const components = {
    plating: { house: 'Zetki', mk: 'III', rolls: { Hull: 1, Armour: 1 } },
    shield: { house: 'Zetki', mk: 'III', rolls: { ShieldMax: 1, ShieldRegenDelay: 1, ShieldRegenRate: 1 } },
    engines: { house: 'Zetki', mk: 'III', rolls: { EngineSpeed: 1, BoostSpeed: 1 } },
    reactor: { house: 'Zetki', mk: 'III', rolls: { PowerStr: 1, PowerRange: 1 } },
  };
  const { ship, battle } = computeShipStats(components, ROWS);
  assert.equal(ship.health, 4800);
  assert.equal(ship.armor, 2938);
  assert.equal(ship.shield, 1500); // vérifié EXACT contre une vraie capture en jeu
  assert.equal(ship.engineSpeed, 190); // vérifié EXACT contre une vraie capture en jeu
  assert.equal(ship.engineBoost, 1.55);
  assert.equal(ship.forgeCapacity, 200); // jamais affecté par aucun composant (fixe, wiki infobox)
  assert.equal(battle.strength, 160); // 100 + 60 (max Zetki) — vérifié EXACT contre une vraie capture
  assert.equal(battle.range, 140); // 100 + 40 (max Zetki) — vérifié EXACT contre une vraie capture
  assert.equal(battle.duration, 100); // Zetki : Duration figée à 0% de bonus — vérifié EXACT
});
test('computeShipStats — roll INCONNU (composant posé à la main, sans import) → fourchette, jamais un point deviné', () => {
  const components = { plating: { house: 'Zetki', mk: 'III' } }; // pas de `rolls`
  const { ship } = computeShipStats(components, ROWS);
  assert.deepEqual(ship.health, { min: 3600, max: 4800 });
  assert.deepEqual(ship.armor, { min: 2350, max: 2938 });
});
test('computeShipStats — stat FIGÉE (min===max, ex. Duration Zetki) → la valeur seule, roll connu ou pas', () => {
  const { battle: withRoll } = computeShipStats({ reactor: { house: 'Zetki', mk: 'III', rolls: { PowerStr: 0.5 } } }, ROWS);
  const { battle: withoutRoll } = computeShipStats({ reactor: { house: 'Zetki', mk: 'III' } }, ROWS);
  assert.equal(withRoll.duration, 100);
  assert.equal(withoutRoll.duration, 100);
});
test('computeShipStats — aucun composant équipé → base seule (wiki Railjack/Main infobox)', () => {
  const { ship, battle } = computeShipStats({}, ROWS);
  assert.deepEqual(ship, RJ_BASE_STATS);
  assert.deepEqual(battle, { strength: 100, duration: 100, range: 100 });
});
test('computeShipStats — house/mk sans ligne catalogue (base non ré-enrichie) → repli silencieux sur la base, jamais un crash', () => {
  const { ship } = computeShipStats({ plating: { house: 'Lavan', mk: 'I' } }, ROWS);
  assert.equal(ship.health, RJ_BASE_STATS.health);
});
