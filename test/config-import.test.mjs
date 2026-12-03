// test/config-import.test.mjs — Résolution PURE d'une config réelle importée (src/config-import.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deSlotOrder, AP_SLOT_POLARITY, resolveConfigLoadout } from '../src/config-import.mjs';

test('deSlotOrder — Warframe standard = 8 généraux (INVERSÉS : position brute 0 → s8) + Aura + Exilus, Jade = + Aura2', () => {
  assert.deepEqual(deSlotOrder('Warframe', 'Suits', 'Excalibur'),
    ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'aura', 'exilus']);
  assert.deepEqual(deSlotOrder('Warframe', 'Suits', 'Jade'),
    ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'aura', 'aura2', 'exilus']);
});

test('deSlotOrder — Melee = généraux (inversés) + Stance + Exilus ; Primary/Secondary/Exalted(non-Necramech) = généraux (inversés) + Exilus', () => {
  assert.deepEqual(deSlotOrder('Melee', 'Melee'), ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'stance', 'exilus']);
  assert.deepEqual(deSlotOrder('Primary', 'LongGuns'), ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'exilus']);
  assert.deepEqual(deSlotOrder('Secondary', 'Pistols'), ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'exilus']);
  assert.deepEqual(deSlotOrder('Exalted', 'SpecialItems', 'Regulators'), ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'exilus']);
});

test('deSlotOrder — catégories sans Exilus/Aura/Stance : Necramech(12), Archwing(8), Compagnon(10), arme de sentinelle(8), Necramech exalté(8), Tektolyst(5), Amp(0)', () => {
  assert.equal(deSlotOrder('Necramech', 'MechSuits').length, 12);
  assert.equal(deSlotOrder('Archwing', 'SpaceSuits').length, 8);
  assert.equal(deSlotOrder('Archwing', 'SpaceGuns').length, 8);
  assert.equal(deSlotOrder('Archwing', 'SpaceMelee').length, 8);
  assert.equal(deSlotOrder('Sentinel', 'Sentinels').length, 10);
  assert.equal(deSlotOrder('Sentinel', 'SentinelWeapons').length, 8);
  assert.deepEqual(deSlotOrder('Exalted', 'SpecialItems', 'Arquebex'), ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1']);
  assert.equal(deSlotOrder('Focus', 'TektolystArtifact').length, 5);
  assert.deepEqual(deSlotOrder('Amp'), []);
});

test('deSlotOrder — Beast Claws = 8 généraux (inversés) PUIS Posture (en dernier, pas en tête)', () => {
  assert.deepEqual(deSlotOrder('Pet', 'BeastClaws'), ['s8', 's7', 's6', 's5', 's4', 's3', 's2', 's1', 'posture']);
});

test('AP_SLOT_POLARITY — codes réellement observés sur un vrai dump ; AP_ANY = omni, AP_UNIVERSAL = aucune polarité (2 codes DIFFÉRENTS, vérifié captures réelles) ; AP_PRECEPT = Penjaga PAS Unairu (2026-09-07, corrigé sur 3 captures réelles + wiki Module:Enum/data)', () => {
  assert.equal(AP_SLOT_POLARITY.AP_ATTACK, 'madurai');
  assert.equal(AP_SLOT_POLARITY.AP_DEFENSE, 'vazarin');
  assert.equal(AP_SLOT_POLARITY.AP_TACTIC, 'naramon');
  assert.equal(AP_SLOT_POLARITY.AP_POWER, 'zenurik');
  assert.equal(AP_SLOT_POLARITY.AP_PRECEPT, 'penjaga');
  assert.equal(AP_SLOT_POLARITY.AP_WARD, 'unairu');
  assert.equal(AP_SLOT_POLARITY.AP_UMBRA, 'umbra');
  assert.equal(AP_SLOT_POLARITY.AP_UNIVERSAL, null);
  assert.equal(AP_SLOT_POLARITY.AP_ANY, 'omni');
});

// Fixture inspirée de "Chroma Prime" réel : 8 généraux + Aura, positions 10-11 = arcanes.
function entry(itemType, lvl, isArcane, mod) { return { itemType, lvl, isArcane, mod: mod || null }; }

test('resolveConfigLoadout — Warframe standard : 8 généraux INVERSÉS (position brute 0 → s8), Aura, 2 arcanes en toute fin, polarités positionnelles', () => {
  const gen = (i) => entry(`GenMod${i}`, 10, false, { unique_name: `GenMod${i}`, compat: 'WARFRAME', type: 'Warframe Mod', is_exilus: false });
  const aura = entry('AuraMod', 5, false, { unique_name: 'AuraMod', compat: 'AURA', type: 'Warframe Mod', is_exilus: false });
  const arc1 = entry('ArcaneA', 3, true);
  const arc2 = entry('ArcaneB', 5, true);
  const entries = [gen(0), gen(1), gen(2), gen(3), gen(4), gen(5), gen(6), gen(7), aura, arc1, arc2];
  const polarityBySlot = new Map([[0, 'AP_DEFENSE'], [8, 'AP_UMBRA'], [5, 'AP_ANY'], [99, 'AP_ATTACK']]);
  const { mod_loadout, arcane_loadout } = resolveConfigLoadout(entries, polarityBySlot, 'Warframe', 'Suits', 'Excalibur', ['a1', 'a2']);
  // Position brute 0 (GenMod0) → dernier slot visuel s8 (cf. piège d'ordre inversé, deSlotOrder).
  assert.equal(mod_loadout.s8.unique_name, 'GenMod0');
  assert.equal(mod_loadout.s8.polarity, 'vazarin');
  assert.equal(mod_loadout.aura.unique_name, 'AuraMod');
  assert.equal(mod_loadout.aura.polarity, 'umbra');
  // Position brute 5 (GenMod5) → s3 (8-5=3) ; AP_ANY → omni (vérifié captures réelles, cf. AP_SLOT_POLARITY).
  assert.equal(mod_loadout.s3.unique_name, 'GenMod5');
  assert.equal(mod_loadout.s3.polarity, 'omni');
  assert.equal(mod_loadout.exilus, undefined); // jamais rempli ici, absent
  assert.deepEqual(arcane_loadout, { a1: { unique_name: 'ArcaneA', rank: 3 }, a2: { unique_name: 'ArcaneB', rank: 5 } });
});

test('resolveConfigLoadout — Jade : 2 mods Aura distincts vont dans aura PUIS aura2 (positions 8 et 9)', () => {
  const auraMod = (n) => ({ unique_name: n, compat: 'AURA', type: 'Warframe Mod', is_exilus: false });
  const entries = [null, null, null, null, null, null, null, null,
    entry('Aura1', 5, false, auraMod('Aura1')), entry('Aura2', 3, false, auraMod('Aura2'))];
  const { mod_loadout } = resolveConfigLoadout(entries, new Map(), 'Warframe', 'Suits', 'Jade', []);
  assert.equal(mod_loadout.aura.unique_name, 'Aura1');
  assert.equal(mod_loadout.aura2.unique_name, 'Aura2');
});

test('resolveConfigLoadout — arme de sentinelle : un mod Exilus n\'a NULLE PART où aller (pas de slot Exilus dans l\'ordre) → placé en général plutôt que mal placé', () => {
  const exilusMod = { unique_name: 'Aero Periphery', compat: 'PRIMARY', type: 'Primary Mod', is_exilus: true };
  // Position 0 = le DERNIER slot général (order[0]='s8', cf. piège d'ordre inversé) mais le mod
  // PORTE le flag is_exilus : on ne le "détecte" pas spécialement ici, c'est justement le point
  // vérifié — cette fonction ne route QUE par POSITION, jamais par le flag is_exilus du mod.
  const entries = [entry('Aero Periphery', 10, false, exilusMod)];
  const { mod_loadout } = resolveConfigLoadout(entries, new Map(), 'Sentinel', 'SentinelWeapons', 'Sweeper', []);
  assert.equal(mod_loadout.s8.unique_name, 'Aero Periphery'); // atterrit en général, jamais un slot Exilus inexistant
  assert.equal(mod_loadout.exilus, undefined);
});

test('resolveConfigLoadout — positions vides (null) préservent l\'alignement, rien n\'est décalé', () => {
  const g = (n) => entry(n, 10, false, { unique_name: n, compat: 'WARFRAME', type: 'Warframe Mod', is_exilus: false });
  const entries = [null, g('B'), null, g('D')];
  // Necramech = 12 généraux inversés : position 0→s12, 1→s11, 2→s10, 3→s9.
  const { mod_loadout } = resolveConfigLoadout(entries, new Map(), 'Necramech', 'MechSuits', null, []);
  assert.equal(mod_loadout.s12, undefined);
  assert.equal(mod_loadout.s11.unique_name, 'B');
  assert.equal(mod_loadout.s10, undefined);
  assert.equal(mod_loadout.s9.unique_name, 'D');
});

test('resolveConfigLoadout — aucune entrée / tout vide → null (pas d\'objet vide)', () => {
  const { mod_loadout, arcane_loadout } = resolveConfigLoadout([], new Map(), 'Warframe', 'Suits', 'Excalibur', ['a1', 'a2']);
  assert.equal(mod_loadout, null);
  assert.equal(arcane_loadout, null);
});
