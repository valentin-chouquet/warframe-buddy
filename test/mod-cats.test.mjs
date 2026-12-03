// test/mod-cats.test.mjs — catégorisation d'affichage des mods (src/mod-cats.mjs), calée sur les
// filtres réels du menu mods in-game (vérifié wiki.warframe.com).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modCategories, MOD_CATEGORY_KEYS } from '../src/mod-cats.mjs';

test('modCategories — Warframe : générique vs Aura vs Augments', () => {
  assert.deepEqual(modCategories('Warframe Mod', 'WARFRAME'), ['warframe']);   // Vitality
  assert.deepEqual(modCategories('Warframe Mod', 'AURA'), ['aura']);           // Steel Charge
  assert.deepEqual(modCategories('Warframe Mod', 'Volt'), ['augments']);       // augment d'aptitude
});

test('modCategories — Peculiar Mod (compat=WARFRAME générique) → warframe', () => {
  assert.deepEqual(modCategories('Peculiar Mod', 'WARFRAME'), ['warframe']);
});

test('modCategories — Primary fusionne Rifle/Shotgun/Sniper/Bow (un seul filtre in-game)', () => {
  assert.deepEqual(modCategories('Primary Mod', 'Rifle'), ['primary']);
  assert.deepEqual(modCategories('Primary Mod', 'Sniper'), ['primary']);
  assert.deepEqual(modCategories('Primary Mod', 'Bow'), ['primary']);
  assert.deepEqual(modCategories('Shotgun Mod', 'Sobek'), ['primary']); // exclusif shotgun, même filtre
});

test('modCategories — Secondary, et Tome extrait (Grimoire/Noctua typés Secondary Mod par WFCD)', () => {
  assert.deepEqual(modCategories('Secondary Mod', 'Pistol'), ['secondary']);
  assert.deepEqual(modCategories('Secondary Mod', 'Tome'), ['tome']);
});

test('modCategories — Melee, Stance et Posture (Posture = variante Stance pour les Claws)', () => {
  assert.deepEqual(modCategories('Melee Mod', 'Melee'), ['melee']);
  assert.deepEqual(modCategories('Stance Mod', 'Polearms'), ['stance']);
  assert.deepEqual(modCategories('Posture Mod', 'Claws'), ['stance']);
});

test('modCategories — Vehicle regroupe Archwing (suit) + K-Drive + Necramech (wiki confirmé)', () => {
  assert.deepEqual(modCategories('Archwing Mod', 'ARCHWING'), ['vehicle']);
  assert.deepEqual(modCategories('K-Drive Mod', 'K-Drive'), ['vehicle']);
  assert.deepEqual(modCategories('Necramech Mod', 'NECRAMECH'), ['vehicle']);
});

test('modCategories — Archgun et Archmelee restent séparés de Vehicle', () => {
  assert.deepEqual(modCategories('Arch-Gun Mod', 'ARCHGUN'), ['archgun']);
  assert.deepEqual(modCategories('Arch-Melee Mod', 'ARCHMELEE'), ['archmelee']);
});

test('modCategories — Robotic (Sentinel/MOA/Hound) vs Beast (Kubrow/Kavat), wiki confirmé mutuellement exclusifs', () => {
  assert.deepEqual(modCategories('Companion Mod', 'ROBOTIC'), ['robotic']);   // Vacuum, Guardian
  assert.deepEqual(modCategories('Companion Mod', 'MOA'), ['robotic']);
  assert.deepEqual(modCategories('Companion Mod', 'Hound'), ['robotic']);
  assert.deepEqual(modCategories('Companion Mod', 'BEAST'), ['beast']);       // Animal Instinct
  assert.deepEqual(modCategories('Companion Mod', 'Claws'), ['beast']);       // précepte griffes Kubrow/Kavat
});

test('modCategories — tags génériques d\'espèce (pas des noms d\'objet catalogue)', () => {
  assert.deepEqual(modCategories('Companion Mod', 'Sentinel'), ['robotic']);      // Regen, Sacrifice
  assert.deepEqual(modCategories('Companion Mod', 'Kavat'), ['beast']);           // Pounce, Fear Sense
  assert.deepEqual(modCategories('Companion Mod', 'Kubrow'), ['beast']);          // Mecha Recharge
  assert.deepEqual(modCategories('Companion Mod', 'VULPAPHYLA'), ['beast']);
  assert.deepEqual(modCategories('Companion Mod', 'PREDASITE'), ['beast']);
  assert.deepEqual(modCategories('Companion Mod', 'Kubrow Claws'), ['beast']);
  assert.deepEqual(modCategories('Companion Mod', 'Kavat Claws'), ['beast']);
  assert.deepEqual(modCategories('Companion Mod', 'Helminth Claws'), ['beast']);
});

test('modCategories — Companion Mod exclusif résolu via l\'objet porteur (ownerCategory)', () => {
  assert.deepEqual(modCategories('Companion Mod', 'Carrier', false, 'Sentinel'), ['robotic']);
  assert.deepEqual(modCategories('Companion Mod', 'Smeeta Kavat', false, 'Pet'), ['beast']);
  assert.deepEqual(modCategories('Companion Mod', 'Unknown Thing', false, null), ['other']); // hors catalogue
});

test('modCategories — compat COMPANION (Bond mods) = universel → Robotic ET Beast', () => {
  assert.deepEqual(modCategories('Companion Mod', 'COMPANION'), ['robotic', 'beast']);
});

test('modCategories — Railjack (Plexus Mod) et Antique (Tektolyst Artifact, wiki confirmé)', () => {
  assert.deepEqual(modCategories('Plexus Mod', null), ['railjack']);
  assert.deepEqual(modCategories('Tektolyst Artifact Mod', 'ANY'), ['antique']);
});

test('modCategories — Parazon', () => {
  assert.deepEqual(modCategories('Parazon Mod', 'Parazon'), ['parazon']);
});

test('modCategories — type inconnu/absent → other', () => {
  assert.deepEqual(modCategories(null, null), ['other']);
  assert.deepEqual(modCategories('', ''), ['other']);
});

test('modCategories — Exilus est un filtre TRANSVERSAL (s\'ajoute, ne remplace pas la catégorie)', () => {
  assert.deepEqual(modCategories('Primary Mod', 'Rifle', true), ['primary', 'exilus']);
  assert.deepEqual(modCategories('Warframe Mod', 'WARFRAME', true), ['warframe', 'exilus']);
  assert.deepEqual(modCategories('Primary Mod', 'Rifle', false), ['primary']); // pas exilus → pas de 2e entrée
});

test('MOD_CATEGORY_KEYS — couvre tous les buckets produits, pas de Riven (0 mod trackable)', () => {
  const produced = new Set([
    'warframe', 'aura', 'augments', 'primary', 'secondary', 'melee', 'stance', 'exilus',
    'vehicle', 'archgun', 'archmelee', 'robotic', 'beast', 'railjack', 'antique', 'parazon', 'tome', 'other',
  ]);
  for (const k of produced) assert.ok(MOD_CATEGORY_KEYS.includes(k), k);
  assert.ok(!MOD_CATEGORY_KEYS.includes('riven'));
});
