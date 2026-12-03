// test/modular.test.mjs — Classification des pièces modulaires (src/modular.mjs).
// Couvre les cas piégeux documentés (kitguns infestés type "Pistol", variantes PvP…).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  partSlotOf, slotsOf, isModularKind, MODULAR_KINDS, MODULAR_KIND_LIST, kitgunGripClass,
} from '../src/modular.mjs';

test('isModularKind / slotsOf — types connus seulement', () => {
  for (const k of MODULAR_KIND_LIST) {
    assert.ok(isModularKind(k));
    assert.equal(slotsOf(k).length, MODULAR_KINDS[k].slots.length);
  }
  assert.equal(isModularKind('hammer'), false);
  assert.deepEqual(slotsOf('hammer'), []);
});

test('slotsOf — ordre d\'assemblage stable par type', () => {
  assert.deepEqual(slotsOf('kitgun'), ['Chamber', 'Grip', 'Loader']);
  assert.deepEqual(slotsOf('amp'), ['Prism', 'Scaffold', 'Brace']);
  assert.deepEqual(slotsOf('zaw'), ['Strike', 'Grip', 'Link']);
  assert.deepEqual(slotsOf('moa'), ['Model', 'Core', 'Gyro', 'Bracket']);
  assert.deepEqual(slotsOf('hound'), ['Head', 'Core', 'Bracket', 'Stabilizer']);
});

test('partSlotOf — entrées non modulaires → null', () => {
  assert.equal(partSlotOf(null), null);
  assert.equal(partSlotOf({}), null);
  assert.equal(partSlotOf({ uniqueName: '/Lotus/Weapons/Tenno/Rifle/SomeRifle' }), null);
});

test('partSlotOf — kitgun standard par type + segment', () => {
  assert.deepEqual(
    partSlotOf({ uniqueName: '/Lotus/Weapons/Sentients/OperatorAmplifiers/Barrel/Foo', type: 'Kitgun Component' }),
    { kind: 'kitgun', part_slot: 'Chamber' });
  assert.deepEqual(
    partSlotOf({ uniqueName: '/x/Handle/Foo', type: 'Kitgun Component' }),
    { kind: 'kitgun', part_slot: 'Grip' });
  assert.deepEqual(
    partSlotOf({ uniqueName: '/x/Handles/Foo', type: 'Kitgun Component' }),
    { kind: 'kitgun', part_slot: 'Grip' });
  assert.deepEqual(
    partSlotOf({ uniqueName: '/x/Clip/Foo', type: 'Kitgun Component' }),
    { kind: 'kitgun', part_slot: 'Loader' });
});

test('partSlotOf — kitgun INFESTÉ (type "Pistol") via /InfKitGun/ AVANT le test de type', () => {
  // Vermisplicer/Sporelacer : InfBarrel → Chamber
  assert.deepEqual(
    partSlotOf({ uniqueName: '/Lotus/Weapons/Infested/InfKitGun/InfBarrelVermisplicer/Foo', type: 'Pistol' }),
    { kind: 'kitgun', part_slot: 'Chamber' });
  // Palmaris/Ulnaris : *Handle → Grip
  assert.deepEqual(
    partSlotOf({ uniqueName: '/Lotus/Weapons/Infested/InfKitGun/PalmarisHandle/Foo', type: 'Pistol' }),
    { kind: 'kitgun', part_slot: 'Grip' });
  // Arcroid/Thymoid : *Clip* → Loader
  assert.deepEqual(
    partSlotOf({ uniqueName: '/Lotus/Weapons/Infested/InfKitGun/ArcroidClipMacro/Foo', type: 'Pistol' }),
    { kind: 'kitgun', part_slot: 'Loader' });
  // segment infesté non reconnu → null (pas de fallback type)
  assert.equal(
    partSlotOf({ uniqueName: '/x/InfKitGun/Mystery/Foo', type: 'Pistol' }), null);
});

test('partSlotOf — zaw par type "Zaw Component"', () => {
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Tip/Foo', type: 'Zaw Component' }), { kind: 'zaw', part_slot: 'Strike' });
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Tips/Foo', type: 'Zaw Component' }), { kind: 'zaw', part_slot: 'Strike' });
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Handle/Foo', type: 'Zaw Component' }), { kind: 'zaw', part_slot: 'Grip' });
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Balance/Foo', type: 'Zaw Component' }), { kind: 'zaw', part_slot: 'Link' });
});

test('partSlotOf — amp par segment et par suffixe de nom (Mote)', () => {
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Barrel/Foo', type: 'Amp' }), { kind: 'amp', part_slot: 'Prism' });
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Chassis/Foo', type: 'Amp' }), { kind: 'amp', part_slot: 'Scaffold' });
  assert.deepEqual(partSlotOf({ uniqueName: '/x/Grip/Foo', type: 'Amp' }), { kind: 'amp', part_slot: 'Brace' });
  // Mote amp : segment SentTrainingAmplifier, slot déduit du suffixe de nom
  assert.deepEqual(
    partSlotOf({ uniqueName: '/x/SentTrainingAmplifier/Foo', type: 'Amp', name: 'Mote Prism' }),
    { kind: 'amp', part_slot: 'Prism' });
  assert.deepEqual(
    partSlotOf({ uniqueName: '/x/SentTrainingAmplifier/Foo', type: 'Amp', name: 'Mote Brace' }),
    { kind: 'amp', part_slot: 'Brace' });
});

test('partSlotOf — MOA par MoaPetParts + dernier segment', () => {
  const base = '/Lotus/Types/Friendly/Pets/MoaPetParts/';
  assert.deepEqual(partSlotOf({ uniqueName: base + 'MoaPetHeadFoo' }), { kind: 'moa', part_slot: 'Model' });
  assert.deepEqual(partSlotOf({ uniqueName: base + 'MoaPetEngineFoo' }), { kind: 'moa', part_slot: 'Core' });
  assert.deepEqual(partSlotOf({ uniqueName: base + 'MoaPetPayloadFoo' }), { kind: 'moa', part_slot: 'Gyro' });
  assert.deepEqual(partSlotOf({ uniqueName: base + 'MoaPetLegFoo' }), { kind: 'moa', part_slot: 'Bracket' });
});

test('partSlotOf — Hound par ZanukaPetParts + dernier segment (fixture réelle WFCD)', () => {
  const base = '/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetParts/';
  assert.deepEqual(partSlotOf({ uniqueName: base + 'ZanukaPetPartHeadB', type: 'Pets' }), { kind: 'hound', part_slot: 'Head' });
  assert.deepEqual(partSlotOf({ uniqueName: base + 'ZanukaPetPartBodyA', type: 'Pet Resource' }), { kind: 'hound', part_slot: 'Core' });
  assert.deepEqual(partSlotOf({ uniqueName: base + 'ZanukaPetPartLegsA', type: 'Pet Resource' }), { kind: 'hound', part_slot: 'Bracket' });
  assert.deepEqual(partSlotOf({ uniqueName: base + 'ZanukaPetPartTailC', type: 'Pet Resource' }), { kind: 'hound', part_slot: 'Stabilizer' });
  assert.equal(partSlotOf({ uniqueName: base + 'ZanukaPetPartMystery' }), null);
});

test('partSlotOf — variantes PvP écartées', () => {
  assert.equal(partSlotOf({ uniqueName: '/x/Barrel/FooPvPVariant', type: 'Kitgun Component' }), null);
});

test('kitgunGripClass — les 10 grips réels du catalogue (5 Primary + 5 Secondary, vérifiés wiki.warframe.com/w/Kitgun)', () => {
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleAPart'), 'primary'); // Brash
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleBPart'), 'primary'); // Shrewd
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleCPart'), 'primary'); // Steadyslam
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart'), 'primary'); // Tremor
  assert.equal(kitgunGripClass('/Lotus/Weapons/Infested/Pistols/InfKitGun/Handles/InfPrimaryHandle/InfModularPrimaryHandlePart'), 'primary'); // Palmaris (infesté)
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Handle/SUModularSecondaryHandleAPart'), 'secondary'); // Ramble
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Handle/SUModularSecondaryHandleBPart'), 'secondary'); // Lovetap
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Handle/SUModularSecondaryHandleCPart'), 'secondary'); // Haymaker
  assert.equal(kitgunGripClass('/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Handle/SUModularSecondaryHandleDPart'), 'secondary'); // Gibber
  assert.equal(kitgunGripClass('/Lotus/Weapons/Infested/Pistols/InfKitGun/Handles/InfSecondaryHandle/InfModularSecondaryHandlePart'), 'secondary'); // Ulnaris (infesté)
  assert.equal(kitgunGripClass('/Lotus/Weapons/Foo/Bar'), null);
  assert.equal(kitgunGripClass(null), null);
});
