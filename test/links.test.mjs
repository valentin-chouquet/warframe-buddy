// test/links.test.mjs — Liens objet dépendant ↔ porteur (src/links.mjs).
// Couvre les cas piégeux : variantes base/Prime/Umbra, frames multi-exaltées (Titania),
// Necramech (hors Powersuits → map par nom), Venari (Pet exalté), sentinelle↔arme, Kubrow sans arme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLinks } from '../src/links.mjs';

// Mini-catalogue représentatif (ids arbitraires mais stables).
const ITEMS = [
  // Warframes (base / Prime / Umbra)
  { id: 1, name: 'Excalibur', category: 'Warframe', slot: 'Warframe', unique_name: '/Lotus/Powersuits/Excalibur/Excalibur' },
  { id: 2, name: 'Excalibur Prime', category: 'Warframe', slot: 'Warframe', unique_name: '/Lotus/Powersuits/Excalibur/ExcaliburPrime' },
  { id: 3, name: 'Excalibur Umbra', category: 'Warframe', slot: 'Warframe', unique_name: '/Lotus/Powersuits/Excalibur/ExcaliburUmbra' },
  { id: 10, name: 'Titania', category: 'Warframe', slot: 'Warframe', unique_name: '/Lotus/Powersuits/Fairy/Fairy' },
  { id: 11, name: 'Titania Prime', category: 'Warframe', slot: 'Warframe', unique_name: '/Lotus/Powersuits/Fairy/TitaniaPrime' },
  { id: 20, name: 'Khora', category: 'Warframe', slot: 'Warframe', unique_name: '/Lotus/Powersuits/Khora/Khora' },
  { id: 30, name: 'Voidrig', category: 'Necramech', slot: 'Necramech', unique_name: '/Lotus/Powersuits/EntratiMech/NechroTech' },
  { id: 31, name: 'Bonewidow', category: 'Necramech', slot: 'Necramech', unique_name: '/Lotus/Powersuits/EntratiMech/ThanoTech' },
  // Exaltées
  { id: 100, name: 'Exalted Blade', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Powersuits/Excalibur/DoomSword' },
  { id: 101, name: 'Exalted Prime Blade', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Powersuits/Excalibur/DoomSwordPrime' },
  { id: 102, name: 'Exalted Umbra Blade', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Powersuits/Excalibur/DoomSwordUmbra' },
  { id: 110, name: 'Dex Pixia', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Powersuits/Fairy/FlightPistols' },
  { id: 111, name: 'Diwata', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Powersuits/Fairy/FlightSword' },
  { id: 120, name: 'Arquebex', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Types/Enemies/Orokin/Entrati/EntratiTech/NechroTech/ExaltedArtilleryWeapon' },
  { id: 121, name: 'Ironbride', category: 'Exalted', slot: 'Weapon', unique_name: '/Lotus/Types/Enemies/Orokin/Entrati/EntratiTech/NechroTech/AbilitySword/NechroTechSwordWeapon' },
  // Venari (Pet exalté de Khora)
  { id: 130, name: 'Venari', category: 'Pet', slot: 'Companion', unique_name: '/Lotus/Powersuits/Khora/Kavat/KhoraKavatPowerSuit' },
  // Sentinelle + arme
  { id: 200, name: 'Carrier', category: 'Sentinel', slot: 'Companion', unique_name: '/Lotus/Types/Sentinels/SentinelPowersuits/CarrierPowerSuit' },
  { id: 201, name: 'Carrier Prime', category: 'Sentinel', slot: 'Companion', unique_name: '/Lotus/Types/Sentinels/SentinelPowersuits/PrimeCarrierPowerSuit' },
  { id: 210, name: 'Sweeper', category: 'Sentinel', slot: 'Weapon', unique_name: '/Lotus/Types/Sentinels/SentinelWeapons/SentShotgun' },
  { id: 211, name: 'Sweeper Prime', category: 'Sentinel', slot: 'Weapon', unique_name: '/Lotus/Types/Sentinels/SentinelWeapons/PrimeSentShotgun' },
  // Kubrow (aucune arme)
  { id: 300, name: 'Sahasa Kubrow', category: 'Pet', slot: 'Companion', unique_name: '/Lotus/Types/Game/KubrowPet/AdventurerKubrowPetPowerSuit' },
];

test('exaltée → frame par variante (base/Prime/Umbra)', () => {
  const L = buildLinks(ITEMS);
  assert.equal(L.exaltedParent.get(100), 1);   // Exalted Blade → Excalibur
  assert.equal(L.exaltedParent.get(101), 2);   // Prime Blade → Excalibur Prime
  assert.equal(L.exaltedParent.get(102), 3);   // Umbra Blade → Excalibur Umbra
});

test('frame multi-exaltées (Titania → Dex Pixia + Diwata)', () => {
  const L = buildLinks(ITEMS);
  assert.deepEqual([...(L.frameExalted.get(10) || [])].sort((a, b) => a - b), [110, 111]);
});

test('Necramech exaltée par map de nom (hors Powersuits)', () => {
  const L = buildLinks(ITEMS);
  assert.equal(L.exaltedParent.get(120), 30); // Arquebex → Voidrig
  assert.equal(L.exaltedParent.get(121), 31); // Ironbride → Bonewidow
});

test('Venari → Khora, traité comme exaltée (possession implicite)', () => {
  const L = buildLinks(ITEMS);
  assert.equal(L.exaltedParent.get(130), 20);
  assert.ok(L.implicitOwned.has(130));
  assert.ok(L.frameExalted.get(20).includes(130));
});

test('toutes les exaltées + Venari sont en possession implicite', () => {
  const L = buildLinks(ITEMS);
  for (const id of [100, 101, 102, 110, 111, 120, 121, 130]) assert.ok(L.implicitOwned.has(id), `id ${id}`);
});

test('arme de sentinelle : AUCUN lien à une sentinelle précise (2026-09-07)', () => {
  // Le joueur équipe librement une arme de sentinelle sur n'importe quelle sentinelle possédée —
  // buildLinks ne doit donc plus produire de pairage figé (ex-Carrier→Sweeper), quelle que soit
  // la présence d'items homonymes dans le catalogue. Possession/implicitOwned restent les siennes.
  const L = buildLinks(ITEMS);
  assert.ok(!('sentinelWeapon' in L));
  assert.ok(!('weaponSentinel' in L));
  assert.ok(!L.implicitOwned.has(210));
  assert.ok(!L.implicitOwned.has(211));
});

test('Kubrow/Kavat sans arme → drapeau noWeapon, pas Venari', () => {
  const L = buildLinks(ITEMS);
  assert.ok(L.petNoWeapon.has(300));
  assert.ok(!L.petNoWeapon.has(130)); // Venari est exalté, pas « sans arme »
});

test('Beast Claws : pairage par nom, possession implicite, plus de noWeapon', () => {
  const items = [...ITEMS, { id: 301, name: 'Sahasa Kubrow Claws', category: 'Pet', slot: 'Weapon', unique_name: '/Lotus/Synthetic/BeastClaws/SahasaKubrow' }];
  const L = buildLinks(items);
  assert.equal(L.petClaws.get(300), 301);
  assert.equal(L.clawsPet.get(301), 300);
  assert.ok(L.implicitOwned.has(301));
  assert.ok(!L.petNoWeapon.has(300));
});

test('Venari n\'a jamais de Claws même si un item homonyme existe', () => {
  const items = [...ITEMS, { id: 131, name: 'Venari Claws', category: 'Pet', slot: 'Weapon', unique_name: '/Lotus/Synthetic/BeastClaws/Venari' }];
  const L = buildLinks(items);
  assert.ok(!L.petClaws.has(130));
});
