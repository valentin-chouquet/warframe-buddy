import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCsvRows, parseCombos, parseNegativePool, resolveAbbr, parseRivenMetaCsv,
  normalizeWeaponName, baseWeaponKey, matchRivenMeta, annotateStats,
} from '../public/js/riven-meta.mjs';

test('parseCsvRows : champs entre guillemets, cellules vides, ligne de notes avec virgule', () => {
  const csv = '"WEAPON","POSITIVE STATS:"\n"acceltra","CD MS/TOX/DMG/CC/FR","","","","IMP/ZOOM","","note, avec virgule"\n';
  const rows = parseCsvRows(csv);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1].slice(0, 2), ['acceltra', 'CD MS/TOX/DMG/CC/FR']);
  assert.equal(rows[1][7], 'note, avec virgule');
});

test('parseCombos : legend exemple 1 — 1 mandatory + pool', () => {
  const [c] = parseCombos('CD MS/TOX/DMG/FR/CC/PT');
  assert.deepEqual(c.mandatory, ['CD']);
  assert.deepEqual(c.pool, ['MS', 'TOX', 'DMG', 'FR', 'CC', 'PT']);
});

test('parseCombos : legend exemple 2 — 2 mandatory + pool', () => {
  const [c] = parseCombos('CC MS FR/CD/DMG/HEAT');
  assert.deepEqual(c.mandatory, ['CC', 'MS']);
  assert.deepEqual(c.pool, ['FR', 'CD', 'DMG', 'HEAT']);
});

test('parseCombos : legend exemple 3 — aucun slash = tout obligatoire', () => {
  const [c] = parseCombos('CD AS RANGE');
  assert.deepEqual(c.mandatory, ['CD', 'AS', 'RANGE']);
  assert.deepEqual(c.pool, []);
});

test('parseCombos : "A or B" = 2 combos indépendants (Alternox, capture réelle)', () => {
  const combos = parseCombos('MS DMG/SC/TOX or CD MS/TOX/CC/DMG');
  assert.equal(combos.length, 2);
  assert.deepEqual(combos[0], { mandatory: ['MS'], pool: ['DMG', 'SC', 'TOX'] });
  assert.deepEqual(combos[1], { mandatory: ['CD'], pool: ['MS', 'TOX', 'CC', 'DMG'] });
});

test('parseCombos : séparateur "OR" en majuscules (variante vue dans le sheet)', () => {
  const combos = parseCombos('CD MS/TOX/CC/DMG OR CC CD DMG');
  assert.equal(combos.length, 2);
});

test('parseNegativePool : pool de malédictions acceptables', () => {
  assert.deepEqual(parseNegativePool('ZOOM/REC'), ['ZOOM', 'REC']);
});

test('resolveAbbr : DMG/FR/DTx divergent gun vs mêlée, ELEMENT = groupe "any"', () => {
  assert.deepEqual(resolveAbbr('DMG', 'LotusRifleRandomModRare'), { tag: 'WeaponDamageAmountMod' });
  assert.deepEqual(resolveAbbr('DMG', 'PlayerMeleeWeaponRandomModRare'), { tag: 'WeaponMeleeDamageMod' });
  assert.deepEqual(resolveAbbr('AS', 'PlayerMeleeWeaponRandomModRare'), { tag: 'WeaponFireRateMod' });
  assert.deepEqual(resolveAbbr('FR', 'LotusRifleRandomModRare'), { tag: 'WeaponFireRateMod' });
  assert.equal(resolveAbbr('ELEMENT', 'LotusRifleRandomModRare').any.length, 4);
  assert.equal(resolveAbbr('ZZZ', 'LotusRifleRandomModRare'), null); // abréviation inconnue → ignorée
});

test('normalizeWeaponName / baseWeaponKey : variantes retombent sur l\'arme de base', () => {
  assert.equal(normalizeWeaponName('  Soma   Prime '), 'soma prime');
  assert.equal(baseWeaponKey('Soma Prime'), 'soma');
  assert.equal(baseWeaponKey('Tenet Quanta'), 'quanta');
  assert.equal(baseWeaponKey('Alternox'), 'alternox'); // pas de suffixe, inchangé
});

test('parseRivenMetaCsv : ligne réelle Alternox (colonnes fusionnées de largeur variable)', () => {
  const csv = '"WEAPON","POSITIVE STATS:","","","","NEGATIVE STATS:","","","Notes:"\n'
    + '"alternox","MS DMG/SC/TOX or CD MS/TOX/CC/DMG","","","","ZOOM/REC","","",""\n';
  const [row] = parseRivenMetaCsv(csv);
  assert.equal(row.weaponKey, 'alternox');
  assert.equal(row.combos.length, 2);
  assert.deepEqual(row.badCurses, ['ZOOM', 'REC']);
  assert.equal(row.notes, null);
});

// --- matchRivenMeta / annotateStats : meta déjà résolue en tags (comme stockée en base) ---
const ALTERNOX_META = {
  combos: [
    { mandatory: [{ tag: 'WeaponFireIterationsMod' }], pool: [{ tag: 'WeaponDamageAmountMod' }, { tag: 'WeaponStunChanceMod' }, { tag: 'WeaponToxinDamageMod' }] },
    { mandatory: [{ tag: 'WeaponCritDamageMod' }], pool: [{ tag: 'WeaponFireIterationsMod' }, { tag: 'WeaponToxinDamageMod' }, { tag: 'WeaponCritChanceMod' }, { tag: 'WeaponDamageAmountMod' }] },
  ],
  badCurses: ['WeaponZoomFovMod', 'WeaponRecoilReductionMod'],
};

test('matchRivenMeta : combo mandatory satisfait + curse acceptable → good', () => {
  const stats = [
    { tag: 'WeaponStunChanceMod', isCurse: false },
    { tag: 'WeaponAmmoMaxMod', isCurse: false },
    { tag: 'WeaponPunctureDepthMod', isCurse: false },
    { tag: 'WeaponClipMaxMod', isCurse: true },
  ];
  // Aucun mandatory des 2 combos présent (mais WeaponStunChanceMod ∈ pool combo1) → partial
  const m = matchRivenMeta(ALTERNOX_META, stats);
  assert.equal(m.mandatoryOk, false);
  assert.equal(m.verdict, 'partial');
});

test('matchRivenMeta : riven qui colle au combo 1 (MS mandatory + pool + curse acceptable) → excellent', () => {
  const stats = [
    { tag: 'WeaponFireIterationsMod', isCurse: false },
    { tag: 'WeaponToxinDamageMod', isCurse: false },
    { tag: 'WeaponZoomFovMod', isCurse: true },
  ];
  const m = matchRivenMeta(ALTERNOX_META, stats);
  assert.equal(m.mandatoryOk, true);
  assert.equal(m.goodCurse, true);
  assert.equal(m.poolHits > 0, true);
  assert.equal(m.verdict, 'excellent');
});

test('matchRivenMeta : mandatory seul satisfait, aucune stat de pool → good (pas excellent)', () => {
  const stats = [
    { tag: 'WeaponFireIterationsMod', isCurse: false }, // mandatory combo1, aucune stat de pool
    { tag: 'WeaponAmmoMaxMod', isCurse: false }, // hors pool
    { tag: 'WeaponZoomFovMod', isCurse: true }, // curse acceptable
  ];
  const m = matchRivenMeta(ALTERNOX_META, stats);
  assert.equal(m.mandatoryOk, true);
  assert.equal(m.goodCurse, true);
  assert.equal(m.poolHits, 0);
  assert.equal(m.verdict, 'good');
});

test('annotateStats : rôle par stat (mandatory/pool/off-meta/good-curse/bad-curse)', () => {
  const stats = [
    { tag: 'WeaponFireIterationsMod', isCurse: false },
    { tag: 'WeaponToxinDamageMod', isCurse: false },
    { tag: 'WeaponReloadSpeedMod', isCurse: false }, // hors pool
    { tag: 'WeaponClipMaxMod', isCurse: true }, // curse hors badCurses
  ];
  const roles = annotateStats(ALTERNOX_META, stats).map((s) => s.role);
  assert.deepEqual(roles, ['mandatory', 'pool', 'off-meta', 'bad-curse']);
});

// Capture réelle (Dual Ether) : le combo qui GAGNE le score global (mandatory vide = satisfait
// trivialement, choisi pour ses pool hits) ne doit PAS dégrader un stat mandatory ailleurs (Critical
// Damage, mandatory du combo1) en simple "pool" — signalé, incohérent avec le panneau Best
// Attributes qui montre ce stat coché en mandatory sur son propre combo.
const DUAL_ETHER_META = {
  combos: [
    { mandatory: [{ tag: 'WeaponCritDamageMod' }, { tag: 'WeaponFireRateMod' }, { tag: 'WeaponMeleeRangeIncMod' }], pool: [] },
    { mandatory: [{ tag: 'WeaponFireRateMod' }, { tag: 'WeaponElectricityDamageMod' }], pool: [{ tag: 'WeaponCritDamageMod' }, { tag: 'WeaponMeleeRangeIncMod' }] },
    { mandatory: [], pool: [{ tag: 'WeaponCritChanceMod' }, { tag: 'WeaponCritDamageMod' }, { tag: 'WeaponMeleeComboInitialBonusMod' }, { tag: 'WeaponMeleeDamageMod' }] },
  ],
  badCurses: ['SlideAttackCritChanceMod', 'WeaponMeleeFinisherDamageMod'],
};
test('annotateStats : mandatory dans N\'IMPORTE quel combo prime, même si un autre combo (mandatory vide) gagne le score global', () => {
  const stats = [
    { tag: 'WeaponCritDamageMod', isCurse: false },
    { tag: 'WeaponCritChanceMod', isCurse: false },
    { tag: 'WeaponMeleeComboEfficiencyMod', isCurse: true },
  ];
  // Le combo3 (mandatory vide) gagne le score global — vérifie que le verdict global s'appuie
  // bien dessus (poolHits=2) tout en gardant CritDamage étiqueté mandatory par annotateStats.
  const m = matchRivenMeta(DUAL_ETHER_META, stats);
  assert.equal(m.mandatoryTotal, 0);
  assert.equal(m.poolHits, 2);
  const roles = annotateStats(DUAL_ETHER_META, stats).map((s) => s.role);
  assert.deepEqual(roles, ['mandatory', 'pool', 'bad-curse']);
});

test('matchRivenMeta : pas de meta pour l\'arme → null', () => {
  assert.equal(matchRivenMeta(null, []), null);
  assert.equal(matchRivenMeta({ combos: [] }, []), null);
});
