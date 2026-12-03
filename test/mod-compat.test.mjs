// test/mod-compat.test.mjs — Formules de capacité + compat mod/arcane (src/mod-compat.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  modDrain, polarityCost, auraBonus, companionCreaturePenjagaCost, fusionLimitOf, arcaneMaxRankOf,
  modCompatTags, exaltedCompatType, sentinelWeaponCompatType, modularModCompatTags, arcaneCompatTags, arcaneCompatTagsForSlot, modularArcaneCompatTags, modularArcaneCompatTagsForSlot,
  arcaneSlotsFor, modularArcaneSlotsFor, modSlotsFor, modularSlotCategory, baseCapacityFor, isStanceMod, isPostureMod, beastClawsCompatTags, petCompatTags, isAuraSlotKey,
  isKuvaTenetCoda, KUVA_BONUS_ELEMENTS, KUVA_BONUS_MAX_PCT,
  MOD_SLOTS, ARCANE_SLOTS, POLARITIES,
} from '../src/mod-compat.mjs';

test('modDrain — +1 de magnitude par rang (vérifié sur la table de coût wiki de Serration : 4..14 à rang 0..10)', () => {
  assert.equal(modDrain(4, 10, 0), 4);
  assert.equal(modDrain(4, 10, 10), 14);
  assert.equal(modDrain(4, 10, 5), 9);
  assert.equal(modDrain(6, 3, 3), 9); // fusionLimit réduit (augment) : même règle à son propre max
});

test('modDrain — Aura à coût négatif (Steel Charge, vérifié sur le wiki : -4..-9 à rang 0..5)', () => {
  assert.equal(modDrain(-4, 5, 0), -4);
  assert.equal(modDrain(-4, 5, 5), -9);
  assert.equal(modDrain(-4, 5, 2), -6);
});

test('modDrain — clamp le rang dans [0, fusionLimit]', () => {
  assert.equal(modDrain(4, 10, -1), 4);
  assert.equal(modDrain(4, 10, 99), 14);
});

test('polarityCost — match -50% (arrondi au-dessus), différent +25%, non polarisé inchangé', () => {
  assert.equal(polarityCost(9, 'madurai', 'madurai'), 5); // ceil(9/2)
  assert.equal(polarityCost(10, 'madurai', 'madurai'), 5);
  assert.equal(polarityCost(10, 'madurai', 'vazarin'), 13); // round(10*1.25) — Constitution rang3: 13
  assert.equal(polarityCost(10, null, 'madurai'), 10);
});

test('auraBonus — match double, différent -20%, non polarisé inchangé (toujours positif)', () => {
  assert.equal(auraBonus(9, 'zenurik', 'zenurik'), 18);
  assert.equal(auraBonus(9, 'zenurik', 'vazarin'), Math.round(9 * 0.8));
  assert.equal(auraBonus(9, null, 'zenurik'), 9);
});

test('auraBonus — drain négatif (mod Aura réel, cf. modDrain) : bonus toujours positif', () => {
  assert.equal(auraBonus(-9, 'madurai', 'madurai'), 18);
  assert.equal(auraBonus(-9, 'madurai', 'vazarin'), Math.round(9 * 0.8));
  assert.equal(auraBonus(-4, null, 'madurai'), 4);
});

test('polarityCost/auraBonus — slot Omni : joker (−50%) sauf mod Umbra → neutre (inchangé)', () => {
  assert.equal(polarityCost(9, 'omni', 'madurai'), 5); // ceil(9/2), comme un match normal
  assert.equal(polarityCost(9, 'omni', 'vazarin'), 5);
  assert.equal(polarityCost(10, 'omni', 'umbra'), 10); // Umbra en slot Omni = NEUTRE (inchangé), ni bonus ni malus
  assert.equal(auraBonus(9, 'omni', 'zenurik'), 18);
  assert.equal(auraBonus(9, 'omni', 'umbra'), 9); // neutre : magnitude inchangée
});

test('companionCreaturePenjagaCost — slot null + mod Penjaga sur une vraie créature-compagnon → match', () => {
  // Sentinelle réelle (Helios Prime : Guardian slot null → coût de match, capture réelle confirmée)
  assert.equal(companionCreaturePenjagaCost('Sentinel', 'Sentinels', null, 'penjaga'), 'penjaga');
  // Pet réel (Kubrow/Kavat...), toujours slot null + mod penjaga → match
  assert.equal(companionCreaturePenjagaCost('Pet', 'Kubrows', null, 'penjaga'), 'penjaga');
});

test('companionCreaturePenjagaCost — n\'invente RIEN en dehors de ce cas précis', () => {
  // Slot DÉJÀ polarisé (vraie Forma posée) → jamais écrasé, quelle que soit la catégorie.
  assert.equal(companionCreaturePenjagaCost('Sentinel', 'Sentinels', 'vazarin', 'penjaga'), 'vazarin');
  // Mod NON-Penjaga sur un slot vide → jamais de repli natif (mécanique Precept seule).
  assert.equal(companionCreaturePenjagaCost('Sentinel', 'Sentinels', null, 'madurai'), null);
  // Arme de sentinelle (SentinelWeapons, PAS la créature elle-même) → pas concernée.
  assert.equal(companionCreaturePenjagaCost('Sentinel', 'SentinelWeapons', null, 'penjaga'), null);
  // Beast Claws (arme synthétique du compagnon, pas la créature) → exclue explicitement.
  assert.equal(companionCreaturePenjagaCost('Pet', 'BeastClaws', null, 'penjaga'), null);
  // Tout autre item (arme normale, Warframe...) → jamais de repli.
  assert.equal(companionCreaturePenjagaCost('Primary', 'LongGuns', null, 'penjaga'), null);
});

test('fusionLimitOf / arcaneMaxRankOf — repli si donnée manquante', () => {
  assert.equal(fusionLimitOf(null), 5);
  assert.equal(fusionLimitOf({ fusion_limit: 0 }), 5);
  assert.equal(fusionLimitOf({ fusion_limit: 3 }), 3);
  assert.equal(arcaneMaxRankOf(null), 5);
  assert.equal(arcaneMaxRankOf({ max_rank: 3 }), 3);
});

test('modCompatTags — bucket par catégorie + fallback universel', () => {
  const wf = modCompatTags('Warframe', 'Suits');
  assert.ok(wf.includes('WARFRAME'));
  assert.ok(wf.includes('ANY'));
  const melee = modCompatTags('Melee', 'Melee');
  assert.ok(melee.includes('MELEE'));
  const unknown = modCompatTags('Nope', 'Nope');
  assert.deepEqual(unknown, ['ANY', 'UNIVERSAL']);
});

test('exaltedCompatType — sous-type curé pour les guns, repli Melee/Rifle par kind', () => {
  // Table curée (par base_name) : classe d'arme réelle malgré category='Exalted'.
  assert.deepEqual(exaltedCompatType('Artemis Bow', 'gun'), { category: 'Primary', type: 'LongGuns', weaponClass: 'Bow' });
  assert.deepEqual(exaltedCompatType('Dex Pixia', 'gun'), { category: 'Secondary', type: 'Pistols', weaponClass: 'Pistol' });
  assert.deepEqual(exaltedCompatType('Arquebex', 'gun'), { category: 'Archwing', type: 'SpaceGuns', weaponClass: null });
  // Ironbride (Bonewidow, Necramech) : Archmelee, PAS le bucket melee générique (bug signalé —
  // sans entrée dédiée, retombait sur le repli 'melee' ci-dessous = tous les mods mêlée standards).
  assert.deepEqual(exaltedCompatType('Ironbride', 'melee'), { category: 'Archwing', type: 'SpaceMelee', weaponClass: null });
  // Melee absent de la table → bucket Melee ; gun absent → repli Rifle (Primary).
  assert.deepEqual(exaltedCompatType('Exalted Blade', 'melee'), { category: 'Melee', type: '*', weaponClass: null });
  assert.deepEqual(exaltedCompatType('Future Gun', 'gun'), { category: 'Primary', type: 'LongGuns', weaponClass: 'Rifle' });
  // Une exaltée mêlée résout vers le bucket MELEE (208 mods vs 20 universels avant le fix).
  const tags = modCompatTags(...Object.values(exaltedCompatType('Whipclaw', 'melee')));
  assert.ok(tags.includes('MELEE') && tags.includes('WHIPS'));
});

test('sentinelWeaponCompatType — vraie classe d\'arme par base_name (vérifié wiki), repli Rifle', () => {
  assert.deepEqual(sentinelWeaponCompatType('Sweeper'), { category: 'Primary', type: 'LongGuns', weaponClass: 'Shotgun' });
  assert.deepEqual(sentinelWeaponCompatType('Burst Laser'), { category: 'Secondary', type: 'Pistols', weaponClass: 'Pistol' });
  assert.deepEqual(sentinelWeaponCompatType('Prisma Burst Laser'), { category: 'Secondary', type: 'Pistols', weaponClass: 'Pistol' });
  assert.deepEqual(sentinelWeaponCompatType('Deconstructor'), { category: 'Melee', type: '*', weaponClass: null });
  // Repli Rifle : Deth Machine Rifle / Laser Rifle / Artax / Stinger / Verglas / Vulklok.
  assert.deepEqual(sentinelWeaponCompatType('Deth Machine Rifle'), { category: 'Primary', type: 'LongGuns', weaponClass: 'Rifle' });
  assert.deepEqual(sentinelWeaponCompatType('Vulklok'), { category: 'Primary', type: 'LongGuns', weaponClass: 'Rifle' });
  // Sweeper résout vers le bucket SHOTGUN (mods d'arme réels, pas les précepts 'Sentinel').
  const tags = modCompatTags(...Object.values(sentinelWeaponCompatType('Sweeper')));
  assert.ok(tags.includes('SHOTGUN') && !tags.includes('SENTINEL'));
});

test('modularModCompatTags — amp = aucun mod (arcanes seulement en jeu)', () => {
  assert.deepEqual(modularModCompatTags('amp'), []);
  assert.ok(modularModCompatTags('kitgun').includes('PISTOL'));
  assert.ok(modularModCompatTags('zaw').includes('MELEE'));
});

test('modularModCompatTags — hound = pool COMPANION + HOUND (compat WFCD réel des precepts Audit/Denial/Prospectus)', () => {
  const tags = modularModCompatTags('hound');
  assert.ok(tags.includes('HOUND'));
  assert.ok(tags.includes('COMPANION'));
});

test('arcaneCompatTags — repli générique pour catégories sans type WFCD dédié', () => {
  assert.ok(arcaneCompatTags('Warframe', 'Suits').includes('WARFRAME ARCANE'));
  assert.deepEqual(arcaneCompatTags('Necramech', 'MechSuits'), ['ARCANE']);
  assert.deepEqual(arcaneCompatTags('Pet', 'KubrowPets'), ['ARCANE']);
});

test('modularArcaneCompatTags — un type par kind, moa en repli générique', () => {
  assert.deepEqual(modularArcaneCompatTags('kitgun'), ['KITGUN ARCANE']);
  assert.deepEqual(modularArcaneCompatTags('amp'), ['AMP ARCANE']);
  assert.deepEqual(modularArcaneCompatTags('moa'), ['ARCANE']);
});

test('constantes de slots — formes attendues', () => {
  assert.equal(MOD_SLOTS.length, 11);
  assert.deepEqual(ARCANE_SLOTS, ['a1', 'a2']);
  assert.equal(POLARITIES.length, 8);
});

test('baseCapacityFor — 30 par défaut, 40 pour le Necramech (vérifié en jeu, rank max 40 vs 30)', () => {
  assert.equal(baseCapacityFor('Warframe'), 30);
  assert.equal(baseCapacityFor('Primary'), 30);
  assert.equal(baseCapacityFor('Pet'), 30);
  assert.equal(baseCapacityFor(null), 30);
  assert.equal(baseCapacityFor('Necramech'), 40);
});

test('baseCapacityFor/isKuvaTenetCoda — 40 pour Kuva/Tenet/Coda (rang max 40, préfixe du nom)', () => {
  assert.equal(isKuvaTenetCoda('Kuva Bramma'), true);
  assert.equal(isKuvaTenetCoda('Tenet Envoy'), true);
  assert.equal(isKuvaTenetCoda('Coda Sporothrix'), true);
  assert.equal(isKuvaTenetCoda('Kuvaka Prime'), false); // pas d'espace après "Kuva" : faux positif évité
  assert.equal(isKuvaTenetCoda('Soma Prime'), false);
  assert.equal(isKuvaTenetCoda(null), false);
  assert.equal(isKuvaTenetCoda('Dual Coda Torxica'), true); // arme à 2 mains : le préfixe "Dual" vient avant
  assert.equal(isKuvaTenetCoda('Dual Kamas Prime'), false); // "Dual" seul sans Kuva/Tenet/Coda derrière
  assert.equal(baseCapacityFor('Primary', 'Kuva Bramma'), 40);
  assert.equal(baseCapacityFor('Melee', 'Tenet Agendus'), 40);
  assert.equal(baseCapacityFor('Primary', 'Soma Prime'), 30);
});

test('modSlotsFor — standard Aura+Stance+Exilus+8 généraux, Necramech 12 généraux, Pet 10 généraux (vérifié capture d\'écran, aucun Aura/Stance/Exilus)', () => {
  assert.deepEqual(modSlotsFor(null), ['aura', 'stance', 'exilus', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
  assert.deepEqual(modSlotsFor('Warframe'), modSlotsFor(null));
  const necra = modSlotsFor('Necramech');
  assert.equal(necra.length, 12);
  assert.ok(!necra.includes('aura') && !necra.includes('stance') && !necra.includes('exilus'));
  assert.deepEqual(necra, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 's12']);
  const pet = modSlotsFor('Pet');
  assert.equal(pet.length, 10);
  assert.ok(!pet.includes('aura') && !pet.includes('stance') && !pet.includes('exilus'));
});

test('modSlotsFor — Sentinelle (créature) = 10 généraux comme un Pet (corrigé, vérifié « ten mod slots » wiki+TheGamer)', () => {
  const sentinel = modSlotsFor('Sentinel', 'Sentinels');
  assert.deepEqual(sentinel, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
});

test('modSlotsFor — arme de sentinelle = 8 généraux, PAS d\'Exilus (corrigé 2026-09-01, vérifié wiki « Robotic weapons do not possess an Exilus slot »)', () => {
  const weapon = modSlotsFor('Sentinel', 'SentinelWeapons');
  assert.deepEqual(weapon, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
  assert.ok(!weapon.includes('exilus') && !weapon.includes('aura') && !weapon.includes('stance'));
});

test('modSlotsFor — Beast Claws = 1 Posture + 8 généraux, pas d\'Exilus (vérifié wiki Claws (Beast))', () => {
  const claws = modSlotsFor('Pet', 'BeastClaws');
  assert.deepEqual(claws, ['posture', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
});

test('modSlotsFor — Tektolyst Artifact = 5 généraux, pas d\'Aura/Stance/Exilus (« 5 mod slots », wiki)', () => {
  assert.deepEqual(modSlotsFor('Focus', 'TektolystArtifact'), ['s1', 's2', 's3', 's4', 's5']);
});

test('modSlotsFor — Necramech exalted (Arquebex/Ironbride) = 8 généraux, pas d\'Aura/Stance/Exilus (signalé, vérifié wiki.warframe.com/w/Arquebex + Exalted_Weapon)', () => {
  assert.deepEqual(modSlotsFor('Exalted', 'SpecialItems', 'Arquebex'), ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
  assert.deepEqual(modSlotsFor('Exalted', 'SpecialItems', 'Ironbride'), ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
  // Une autre exaltée (frame) garde la disposition standard désormais Aura+Stance+Exilus+8.
  assert.deepEqual(modSlotsFor('Exalted', 'SpecialItems', 'Exalted Blade'), modSlotsFor(null));
});

test('modSlotsFor — Archwing (frame + Arch-Gun + Arch-Melee) = 8 généraux SEULS, pas d\'Aura/Stance/Exilus (2026-09-04, corrigé en vérifiant contre un vrai dump d\'inventaire — la frame ET les 2 armes tombaient sur le gabarit par défaut à tort, qui offrait un Exilus jamais équipé sur aucune des deux armes réelles vérifiées, et Aura/Stance jamais possibles sur une frame Archwing)', () => {
  const gen8 = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
  assert.deepEqual(modSlotsFor('Archwing', 'SpaceSuits'), gen8);
  assert.deepEqual(modSlotsFor('Archwing', 'SpaceGuns'), gen8);
  assert.deepEqual(modSlotsFor('Archwing', 'SpaceMelee'), gen8);
});

test('modSlotsFor — Jade = 2 emplacements d\'Aura (passif unique, vérifié wiki + item.Polarity.length=11 sur un vrai dump contre 10 pour toute autre Warframe), n\'affecte AUCUNE autre Warframe', () => {
  assert.deepEqual(modSlotsFor('Warframe', 'Suits', 'Jade'),
    ['aura', 'aura2', 'stance', 'exilus', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
  assert.deepEqual(modSlotsFor('Warframe', 'Suits', 'Excalibur'), modSlotsFor(null));
});

test('isAuraSlotKey — aura ET aura2 (Jade), rien d\'autre', () => {
  assert.equal(isAuraSlotKey('aura'), true);
  assert.equal(isAuraSlotKey('aura2'), true);
  assert.equal(isAuraSlotKey('stance'), false);
  assert.equal(isAuraSlotKey('exilus'), false);
  assert.equal(isAuraSlotKey('s1'), false);
});

test('isStanceMod — repère par mod.type, jamais compat', () => {
  assert.equal(isStanceMod({ type: 'Stance Mod' }), true);
  assert.equal(isStanceMod({ type: 'Melee Mod' }), false);
  assert.equal(isStanceMod({ type: 'stance mod' }), true);
  assert.equal(isStanceMod(null), false);
});

test('isPostureMod — repère par mod.type (Beast Claws), jamais compat', () => {
  assert.equal(isPostureMod({ type: 'Posture Mod' }), true);
  assert.equal(isPostureMod({ type: 'Companion Mod' }), false);
  assert.equal(isPostureMod(null), false);
});

test('modCompatTags — Beast Claws = pool distinct de la créature (CLAWS, pas COMPANION/BEAST)', () => {
  const tags = modCompatTags('Pet', 'BeastClaws');
  assert.ok(tags.includes('CLAWS'));
  assert.ok(!tags.includes('COMPANION') && !tags.includes('BEAST'));
});

test('beastClawsCompatTags — restriction par lignée (Kubrow/Predasite vs Kavat/Vulpaphyla), Helminth Charger cumule', () => {
  assert.deepEqual(beastClawsCompatTags('Sahasa Kubrow'), ['KUBROW CLAWS']);
  assert.deepEqual(beastClawsCompatTags('Vizier Predasite'), ['KUBROW CLAWS']); // suit Kubrow (même tableau wiki)
  assert.deepEqual(beastClawsCompatTags('Smeeta Kavat'), ['KAVAT CLAWS']);
  assert.deepEqual(beastClawsCompatTags('Sly Vulpaphyla'), ['KAVAT CLAWS']); // suit Kavat (même tableau wiki)
  assert.deepEqual(beastClawsCompatTags('Helminth Charger'), ['KUBROW CLAWS', 'HELMINTH CLAWS']);
  assert.deepEqual(beastClawsCompatTags('Venari'), []); // hors périmètre (déjà exalté via Khora)
});

test('modCompatTags — Tektolyst Artifact retombe sur ANY/UNIVERSAL (pool des 20 mods compat=ANY chez WFCD)', () => {
  assert.deepEqual(modCompatTags('Focus', 'TektolystArtifact'), ['ANY', 'UNIVERSAL']);
});

test('arcaneCompatTags/arcaneSlotsFor — Tektolyst Artifact = 1 slot, pool dédié (5 Zid-An)', () => {
  assert.deepEqual(arcaneCompatTags('Focus', 'TektolystArtifact'), ['TEKTOLYST ARTIFACT ARCANE']);
  assert.deepEqual(arcaneSlotsFor('Focus', 'TektolystArtifact'), ['a1']);
});

test('petCompatTags — pool par espèce de la créature elle-même (compat="Kubrow"/"Kavat"/"PREDASITE"/"VULPAPHYLA", 4 pools SÉPARÉS, pas d\'héritage)', () => {
  assert.deepEqual(petCompatTags('Sahasa Kubrow'), ['KUBROW']);
  assert.deepEqual(petCompatTags('Helminth Charger'), ['KUBROW']);
  assert.deepEqual(petCompatTags('Smeeta Kavat'), ['KAVAT']);
  assert.deepEqual(petCompatTags('Vizier Predasite'), ['PREDASITE']); // PAS 'KUBROW' : pool distinct ici (≠ Claws)
  assert.deepEqual(petCompatTags('Sly Vulpaphyla'), ['VULPAPHYLA']); // PAS 'KAVAT'
  assert.deepEqual(petCompatTags('Venari'), []);
  assert.deepEqual(petCompatTags('Carrier'), []); // Sentinel, hors périmètre de cette fonction
});

test('arcaneSlotsFor — 1 arcane par arme (Primary/Secondary/Melee), 2 pour Warframe, 0 pour Necramech/Archwing/Sentinel/Pet (vérifié wiki Arcane Enhancement)', () => {
  assert.deepEqual(arcaneSlotsFor('Warframe', 'Suits'), ['a1', 'a2']);
  assert.deepEqual(arcaneSlotsFor('Primary', 'LongGuns'), ['a1']);
  assert.deepEqual(arcaneSlotsFor('Secondary', 'Pistols'), ['a1']);
  assert.deepEqual(arcaneSlotsFor('Melee', 'LongSwords'), ['a1']);
  assert.deepEqual(arcaneSlotsFor('Necramech', 'MechSuits'), []);
  assert.deepEqual(arcaneSlotsFor('Archwing', 'SpaceSuits'), []); // frame Archwing : 0
  assert.deepEqual(arcaneSlotsFor('Archwing', 'SpaceGuns'), ['a1', 'a2']); // Arch-Gun (Gravimag) : 2 (Primary+Secondary)
  assert.deepEqual(arcaneSlotsFor('Archwing', 'SpaceMelee'), []); // Arch-Melee : 0
  assert.deepEqual(arcaneSlotsFor('Sentinel', 'Sentinels'), []);
  assert.deepEqual(arcaneSlotsFor('Pet', 'KubrowPets'), []);
  assert.deepEqual(arcaneSlotsFor('Unknown', 'Whatever'), ['a1', 'a2']); // repli généreux
});

test('arcaneSlotsFor — Necramech exalted (Arquebex/Ironbride) = 0, une autre exaltée = 1 comme une arme normale (2026-09-04, corrigé en vérifiant contre un vrai dump d\'inventaire : 4 exaltées réelles — Regulators/Dex Pixia/Balefire Charger/Talons — ont chacune exactement UN arcane équipé, jamais deux ni zéro)', () => {
  assert.deepEqual(arcaneSlotsFor('Exalted', 'SpecialItems', 'Arquebex'), []);
  assert.deepEqual(arcaneSlotsFor('Exalted', 'SpecialItems', 'Ironbride'), []);
  // Une autre exaltée (frame) : UN seul arcane (ARCANE_SLOT_COUNT['Exalted|SpecialItems']=1),
  // PAS le repli générique 2 (l'ancienne valeur, jamais vérifiée contre de vraies données).
  assert.deepEqual(arcaneSlotsFor('Exalted', 'SpecialItems', 'Exalted Blade'), ['a1']);
});

test('arcaneCompatTags — Arch-Gun (Gravimag) accepte les pools Primary + Secondary (2 emplacements)', () => {
  assert.deepEqual(arcaneCompatTags('Archwing', 'SpaceGuns'), ['PRIMARY ARCANE', 'SECONDARY ARCANE']);
});

test('arcaneCompatTagsForSlot — Arch-Gun STRICT : a1=Primary, a2=Secondary ; item homogène = même pool par slot', () => {
  assert.deepEqual(arcaneCompatTagsForSlot('Archwing', 'SpaceGuns', 'a1'), ['PRIMARY ARCANE']);
  assert.deepEqual(arcaneCompatTagsForSlot('Archwing', 'SpaceGuns', 'a2'), ['SECONDARY ARCANE']);
  // item sans override par-emplacement → compat homogène quel que soit le slot
  assert.deepEqual(arcaneCompatTagsForSlot('Warframe', 'Suits', 'a1'), arcaneCompatTags('Warframe', 'Suits'));
  assert.deepEqual(arcaneCompatTagsForSlot('Warframe', 'Suits', 'a2'), arcaneCompatTags('Warframe', 'Suits'));
});

test('modularArcaneSlotsFor — kitgun = 2 (Pax/Residual + Primary/Secondary Arcane), zaw = 2 (Exodia + Melee Arcane), amp = 2 (Operator Amp), moa = 0', () => {
  assert.deepEqual(modularArcaneSlotsFor('kitgun'), ['a1', 'a2']);
  assert.deepEqual(modularArcaneSlotsFor('zaw'), ['a1', 'a2']);
  assert.deepEqual(modularArcaneSlotsFor('amp'), ['a1', 'a2']);
  assert.deepEqual(modularArcaneSlotsFor('moa'), []);
  assert.deepEqual(modularArcaneSlotsFor('hound'), []); // compagnon, pas d'arcane en jeu — comme MOA
});

test('modularArcaneCompatTagsForSlot — Zaw a1=Zaw Arcane (Exodia), a2=Melee Arcane ; autre kind homogène', () => {
  assert.deepEqual(modularArcaneCompatTagsForSlot('zaw', 'a1'), ['ZAW ARCANE']);
  assert.deepEqual(modularArcaneCompatTagsForSlot('zaw', 'a2'), ['MELEE ARCANE']);
  // Kitgun a1 = Pax/Residual (Kitgun Arcane) toujours, quel que soit le Grip
  assert.deepEqual(modularArcaneCompatTagsForSlot('kitgun', 'a1'), ['KITGUN ARCANE']);
  assert.deepEqual(modularArcaneCompatTagsForSlot('kitgun', 'a1', 'primary'), ['KITGUN ARCANE']);
  // kind sans override par-emplacement → compat homogène quel que soit le slot
  assert.deepEqual(modularArcaneCompatTagsForSlot('amp', 'a2'), modularArcaneCompatTags('amp'));
});

test('modularArcaneCompatTagsForSlot — Kitgun a2 = Primary/Secondary Arcane selon gripClass, repli secondary si absent (2026-08-31, demandé « emplacement d\'arme principale/secondaire »)', () => {
  assert.deepEqual(modularArcaneCompatTagsForSlot('kitgun', 'a2', 'primary'), ['PRIMARY ARCANE']);
  assert.deepEqual(modularArcaneCompatTagsForSlot('kitgun', 'a2', 'secondary'), ['SECONDARY ARCANE']);
  assert.deepEqual(modularArcaneCompatTagsForSlot('kitgun', 'a2'), ['SECONDARY ARCANE']); // Grip pas encore choisi
});

test('modularModCompatTags — Kitgun Rifle si Grip Primary, Pistol si Secondary/absent (2026-08-31)', () => {
  const primary = modularModCompatTags('kitgun', 'primary');
  assert.ok(primary.includes('RIFLE') && primary.includes('ASSAULT RIFLE'));
  assert.ok(!primary.includes('PISTOL'));
  const secondary = modularModCompatTags('kitgun', 'secondary');
  assert.ok(secondary.includes('PISTOL'));
  assert.ok(!secondary.includes('RIFLE'));
  assert.deepEqual(modularModCompatTags('kitgun'), secondary); // repli sans Grip choisi
});

test('modularModCompatTags — zaw inclut aussi les sous-types Stance (bug corrigé : compat="MELEE" seul ne donnait accès à AUCUNE Stance)', () => {
  const tags = modularModCompatTags('zaw');
  assert.ok(tags.includes('MELEE'));
  assert.ok(tags.includes('POLEARMS'));
  assert.ok(tags.includes('NIKANAS'));
});

test('modularSlotCategory — hound/moa = Pet (10 généraux, ni Aura/Stance/Exilus), amp = gabarit vide, kitgun/zaw = arme standard (2026-08-31, demandé « prends le même modèle que pour les companion »)', () => {
  assert.equal(modularSlotCategory('hound'), 'Pet');
  assert.equal(modularSlotCategory('moa'), 'Pet');
  assert.equal(modularSlotCategory('amp'), 'Amp');
  assert.equal(modularSlotCategory('kitgun'), null);
  assert.equal(modularSlotCategory('zaw'), null);
  assert.deepEqual(modSlotsFor(modularSlotCategory('hound')), ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10']);
  assert.deepEqual(modSlotsFor(modularSlotCategory('moa')), modSlotsFor('Pet')); // même gabarit qu'un compagnon catalogue
  assert.deepEqual(modSlotsFor(modularSlotCategory('amp')), []); // 0 mod en jeu, arcanes seules
  assert.deepEqual(modSlotsFor(modularSlotCategory('kitgun')), ['aura', 'stance', 'exilus', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']); // inchangé
});
