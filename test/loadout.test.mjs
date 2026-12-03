// test/loadout.test.mjs — Catalogue de slots + façonnage PUR des loadouts (src/loadout.mjs).
// Le db-dépendant cleanLoadoutSlots (server.mjs) n'est pas testé ici, comme cleanModularParts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOADOUT_SLOTS, LOADOUT_SLOT_KEYS, loadoutSlotDef, shapeLoadoutSlots,
  VEHICLE_LOADOUT_SLOTS, VEHICLE_LOADOUT_SLOT_KEYS, LOADOUT_KINDS, slotsForKind,
  COMBINED_LOADOUT_SLOTS, COMBINED_LOADOUT_SLOT_KEYS,
  companionWeaponPool, sentinelWeaponPool,
} from '../src/loadout.mjs';

test('LOADOUT_SLOTS — 9 slots, clés uniques, forme attendue (item catalogue / modulaire / hybride)', () => {
  assert.equal(LOADOUT_SLOTS.length, 9);
  assert.deepEqual(LOADOUT_SLOT_KEYS, ['warframe', 'primary', 'secondary', 'melee', 'companion', 'companion_weapon', 'archgun', 'focus', 'amp']);
  assert.equal(new Set(LOADOUT_SLOT_KEYS).size, 9);
  for (const s of LOADOUT_SLOTS) {
    assert.ok(s.key && s.label, 'key/label requis');
    // Slot PUR-modulaire (Amp) : jamais de slot/category/type. Tout le reste (item pur, ou
    // Companion HYBRIDE item+modulaire) porte au minimum slot/category/type.
    if (s.modularKinds && !s.slot) assert.ok(!('category' in s) && !('type' in s));
    else assert.ok(s.slot && 'category' in s && 'type' in s);
  }
});

test('LOADOUT_SLOTS — Amp = PUR-modulaire (pas un item catalogue, possession implicite via user_modular)', () => {
  const amp = loadoutSlotDef('amp');
  assert.deepEqual(amp.modularKinds, ['amp']);
  assert.equal(amp.slot, undefined);
});

test('LOADOUT_SLOTS — Companion = HYBRIDE (item Pet/Sentinel catalogue OU modulaire Hound/MOA)', () => {
  const companion = loadoutSlotDef('companion');
  assert.deepEqual([companion.slot, companion.category, companion.type], ['Companion', null, null]);
  assert.deepEqual(companion.modularKinds, ['hound', 'moa']);
});

test('LOADOUT_SLOTS — Companion Weapon (2026-09-07) : item catalogue normal, PAS modulaire lui-même', () => {
  const cw = loadoutSlotDef('companion_weapon');
  assert.deepEqual([cw.slot, cw.category, cw.type], ['Weapon', 'Sentinel', 'SentinelWeapons']);
  assert.equal(cw.modularKinds, undefined);
});

test('companionWeaponPool — Sentinel/MOA partagent le pool "shared", Hound son propre pool "hound", Pet/rien → null', () => {
  assert.equal(companionWeaponPool('Sentinel'), 'shared');
  assert.equal(companionWeaponPool('moa'), 'shared');
  assert.equal(companionWeaponPool('hound'), 'hound');
  assert.equal(companionWeaponPool('Pet'), null);
  assert.equal(companionWeaponPool(null), null);
  assert.equal(companionWeaponPool(undefined), null);
});

test('sentinelWeaponPool — classement par chemin DE réel (24 armes du catalogue) : ZanukaPets=hound, le reste=shared', () => {
  assert.equal(sentinelWeaponPool('/Lotus/Types/Sentinels/SentinelWeapons/SentShotgun'), 'shared');   // Sweeper
  assert.equal(sentinelWeaponPool('/Lotus/Types/Friendly/Pets/MoaPets/MoaPetComponents/CryoxionWeapon'), 'shared'); // Cryotra (MOA)
  assert.equal(sentinelWeaponPool('/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetMeleeWeaponPS'), 'hound'); // Akaten
  assert.equal(sentinelWeaponPool('/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetMeleeWeaponIP'), 'hound'); // Batoten
  assert.equal(sentinelWeaponPool('/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetMeleeWeaponIS'), 'hound'); // Lacerten
  assert.equal(sentinelWeaponPool('/Lotus/Powersuits/Excalibur/Excalibur'), null); // rien à voir, pas une arme de sentinelle
  assert.equal(sentinelWeaponPool(null), null);
  assert.equal(sentinelWeaponPool(undefined), null);
});

test('LOADOUT_SLOTS — Focus School (Tektolyst Artifact), désambiguïsée par type', () => {
  const focus = loadoutSlotDef('focus');
  assert.deepEqual([focus.slot, focus.category, focus.type], ['Weapon', 'Focus', 'TektolystArtifact']);
});

test('LOADOUT_SLOTS — Arch-Gun seule pièce véhicule, désambiguïsée par type ; pas d\'Archwing/Arch-Melee', () => {
  const gun = loadoutSlotDef('archgun');
  assert.deepEqual([gun.slot, gun.category, gun.type], ['Weapon', 'Archwing', 'SpaceGuns']);
  assert.equal(loadoutSlotDef('archwing'), null);
  assert.equal(loadoutSlotDef('archmelee'), null);
});

test('LOADOUT_SLOTS — armes coopératives par category, Warframe/Companion par slot seul', () => {
  assert.deepEqual([loadoutSlotDef('primary').slot, loadoutSlotDef('primary').category], ['Weapon', 'Primary']);
  assert.deepEqual([loadoutSlotDef('secondary').slot, loadoutSlotDef('secondary').category], ['Weapon', 'Secondary']);
  assert.deepEqual([loadoutSlotDef('melee').slot, loadoutSlotDef('melee').category], ['Weapon', 'Melee']);
  assert.equal(loadoutSlotDef('warframe').category, null);
  assert.equal(loadoutSlotDef('companion').category, null);
});

test('loadoutSlotDef — clé inconnue → null', () => {
  assert.equal(loadoutSlotDef('archwing'), null);
  assert.equal(loadoutSlotDef(''), null);
  assert.equal(loadoutSlotDef(undefined), null);
});

test('shapeLoadoutSlots — entrées non-objet → {}', () => {
  assert.deepEqual(shapeLoadoutSlots(null), {});
  assert.deepEqual(shapeLoadoutSlots(undefined), {});
  assert.deepEqual(shapeLoadoutSlots('x'), {});
  assert.deepEqual(shapeLoadoutSlots(42), {});
});

test('shapeLoadoutSlots — ne garde que les clés connues', () => {
  const out = shapeLoadoutSlots({ warframe: { item_id: 5 }, focus: { item_id: 9 }, junk: 1 });
  assert.deepEqual(Object.keys(out), ['warframe', 'focus']);
  assert.deepEqual(out.warframe, { item_id: 5, config_id: null });
  assert.deepEqual(out.focus, { item_id: 9, config_id: null });
});

test('shapeLoadoutSlots — item_id coercé en entier > 0, sinon slot ignoré', () => {
  const out = shapeLoadoutSlots({
    warframe: { item_id: '12' },        // string numérique → 12
    primary: { item_id: 0 },            // 0 → ignoré
    secondary: { item_id: -3 },         // négatif → ignoré
    melee: { item_id: 4.5 },            // non entier → ignoré
    companion: { item_id: 'abc' },      // NaN → ignoré
  });
  assert.deepEqual(Object.keys(out), ['warframe']);
  assert.equal(out.warframe.item_id, 12);
});

test('shapeLoadoutSlots — config_id : entier > 0 conservé, sinon null', () => {
  const out = shapeLoadoutSlots({
    warframe: { item_id: 5, config_id: 20 },
    primary: { item_id: 6, config_id: '0' },     // 0 → null
    secondary: { item_id: 7, config_id: 'x' },   // NaN → null
    melee: { item_id: 8, config_id: -1 },        // négatif → null
  });
  assert.equal(out.warframe.config_id, 20);
  assert.equal(out.primary.config_id, null);
  assert.equal(out.secondary.config_id, null);
  assert.equal(out.melee.config_id, null);
});

test('shapeLoadoutSlots — amp (PUR-modulaire) coercé en modular_id, PAS item_id ; item_id sur amp est ignoré', () => {
  const out = shapeLoadoutSlots({
    amp: { modular_id: '9', config_id: 3 },
    warframe: { modular_id: 9 }, // un slot item catalogue ignore modular_id (pas d'identifiant valide)
  });
  assert.deepEqual(Object.keys(out), ['amp']);
  assert.deepEqual(out.amp, { modular_id: 9, config_id: 3 });
  // item_id fourni par erreur sur un slot PUR-modulaire (pas de def.slot) n'est jamais lu.
  const out2 = shapeLoadoutSlots({ amp: { item_id: 9, modular_id: 0 } });
  assert.deepEqual(out2, {});
});

test('shapeLoadoutSlots — companion (HYBRIDE) : modular_id prioritaire s\'il est valide, replie sur item_id sinon', () => {
  // Compagnon modulaire (Hound/MOA) : modular_id valide → retenu, item_id ignoré même fourni.
  const out1 = shapeLoadoutSlots({ companion: { modular_id: '4', item_id: 999, config_id: 1 } });
  assert.deepEqual(out1.companion, { modular_id: 4, config_id: 1 });
  // Compagnon catalogue (Pet/Sentinel) : pas de modular_id valide → replie sur item_id.
  const out2 = shapeLoadoutSlots({ companion: { item_id: '7', config_id: 2 } });
  assert.deepEqual(out2.companion, { item_id: 7, config_id: 2 });
  // Ni l'un ni l'autre valide → slot ignoré.
  const out3 = shapeLoadoutSlots({ companion: { modular_id: 0, item_id: -1 } });
  assert.deepEqual(out3, {});
});

test('VEHICLE_LOADOUT_SLOTS — 5 slots (Archwing/Arch-Gun/Arch-Melee/Necramech/Arch-Gun du Necramech), tous item catalogue', () => {
  assert.equal(VEHICLE_LOADOUT_SLOTS.length, 5);
  assert.deepEqual(VEHICLE_LOADOUT_SLOT_KEYS, ['archframe', 'archgun', 'archmelee', 'necramech', 'necramechgun']);
  for (const s of VEHICLE_LOADOUT_SLOTS) assert.ok(s.slot && 'category' in s && 'type' in s && !s.modularKinds);
  const arch = VEHICLE_LOADOUT_SLOTS.find((s) => s.key === 'archframe');
  assert.deepEqual([arch.slot, arch.category, arch.type], ['Archwing', 'Archwing', 'SpaceSuits']);
  const mech = VEHICLE_LOADOUT_SLOTS.find((s) => s.key === 'necramech');
  assert.deepEqual([mech.slot, mech.category, mech.type], ['Necramech', 'Necramech', 'MechSuits']);
  // Arch-Gun DU necramech (2026-09-06) : MÊME category/type que l'Arch-Gun de l'Archwing (c'est le
  // même catalogue d'armes, seul le véhicule porteur diffère en jeu).
  const mechgun = VEHICLE_LOADOUT_SLOTS.find((s) => s.key === 'necramechgun');
  assert.deepEqual([mechgun.slot, mechgun.category, mechgun.type], ['Weapon', 'Archwing', 'SpaceGuns']);
});

test('slotsForKind — "vehicle" → VEHICLE_LOADOUT_SLOTS, "combined" → COMBINED_LOADOUT_SLOTS, "warframe"/inconnu → LOADOUT_SLOTS (repli)', () => {
  assert.equal(slotsForKind('vehicle'), VEHICLE_LOADOUT_SLOTS);
  assert.equal(slotsForKind('combined'), COMBINED_LOADOUT_SLOTS);
  assert.equal(slotsForKind('warframe'), LOADOUT_SLOTS);
  assert.equal(slotsForKind('bogus'), LOADOUT_SLOTS);
  assert.equal(slotsForKind(undefined), LOADOUT_SLOTS);
  assert.deepEqual(Object.keys(LOADOUT_KINDS), ['warframe', 'vehicle', 'combined']);
});

test('COMBINED_LOADOUT_SLOTS — 14 slots (9 Warframe inchangés + 5 Véhicule PRÉFIXÉS veh_*, aucune collision de clé)', () => {
  assert.equal(COMBINED_LOADOUT_SLOTS.length, 14);
  assert.deepEqual(COMBINED_LOADOUT_SLOT_KEYS, ['warframe', 'primary', 'secondary', 'melee', 'companion', 'companion_weapon', 'archgun', 'focus', 'amp', 'veh_archframe', 'veh_archgun', 'veh_archmelee', 'veh_necramech', 'veh_necramechgun']);
  assert.equal(new Set(COMBINED_LOADOUT_SLOT_KEYS).size, 14); // pas de doublon
  // La moitié Warframe est un sous-ensemble LITTÉRAL de LOADOUT_SLOTS (mêmes objets, pas une copie).
  for (const s of LOADOUT_SLOTS) assert.ok(COMBINED_LOADOUT_SLOTS.includes(s));
  // La moitié Véhicule pointe les MÊMES catégories catalogue que VEHICLE_LOADOUT_SLOTS, sous clé préfixée.
  const vehArchgun = COMBINED_LOADOUT_SLOTS.find((s) => s.key === 'veh_archgun');
  assert.deepEqual([vehArchgun.slot, vehArchgun.category, vehArchgun.type], ['Weapon', 'Archwing', 'SpaceGuns']);
  const archgun = COMBINED_LOADOUT_SLOTS.find((s) => s.key === 'archgun'); // l'Arch-Gun "Arsenal", pas renommé
  assert.deepEqual([archgun.slot, archgun.category, archgun.type], ['Weapon', 'Archwing', 'SpaceGuns']);
  const vehMech = COMBINED_LOADOUT_SLOTS.find((s) => s.key === 'veh_necramech');
  assert.deepEqual([vehMech.slot, vehMech.category, vehMech.type], ['Necramech', 'Necramech', 'MechSuits']);
});

test('loadoutSlotDef/shapeLoadoutSlots — kind "combined" résout les 12 clés, jamais de collision "archgun" vs "veh_archgun"', () => {
  assert.equal(loadoutSlotDef('warframe', 'combined').slot, 'Warframe');
  assert.equal(loadoutSlotDef('archgun', 'combined').category, 'Archwing');
  assert.equal(loadoutSlotDef('veh_archgun', 'combined').category, 'Archwing');
  assert.equal(loadoutSlotDef('archframe', 'combined'), null); // clé Véhicule NUE absente du kind combiné
  const out = shapeLoadoutSlots({
    warframe: { item_id: 1 }, archgun: { item_id: 2 }, veh_archgun: { item_id: 3 }, veh_archframe: { item_id: 4 },
  }, 'combined');
  assert.deepEqual(Object.keys(out).sort(), ['archgun', 'veh_archframe', 'veh_archgun', 'warframe']);
  assert.deepEqual(out.archgun, { item_id: 2, config_id: null });
  assert.deepEqual(out.veh_archgun, { item_id: 3, config_id: null }); // resté distinct de out.archgun
});

test('loadoutSlotDef — kind sélectionne le bon registre, "archgun" existe dans les DEUX sans collision', () => {
  assert.equal(loadoutSlotDef('archgun', 'warframe').category, 'Archwing');
  assert.equal(loadoutSlotDef('archgun', 'vehicle').category, 'Archwing');
  assert.equal(loadoutSlotDef('necramech', 'warframe'), null); // pas un slot du loadout Warframe
  assert.equal(loadoutSlotDef('necramech', 'vehicle').slot, 'Necramech');
  assert.equal(loadoutSlotDef('warframe', 'vehicle'), null); // pas un slot du loadout Véhicule
});

test('shapeLoadoutSlots — kind "vehicle" ne façonne que les clés véhicule, ignore les clés Warframe', () => {
  const out = shapeLoadoutSlots({ archframe: { item_id: 5 }, warframe: { item_id: 9 }, necramech: { item_id: 7 } }, 'vehicle');
  assert.deepEqual(Object.keys(out).sort(), ['archframe', 'necramech']);
});
