import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  weaponRivenType, tagName, tagUnit, tagsForType, RIVEN_TYPES, RIVEN_TAGS, TAG_META, UNGRADED_RIVEN_TYPES,
} from '../public/js/riven-data.mjs';
import {
  buffRaw, curseRaw, displayFromRaw, rawFromDisplay, qualityFromDisplay,
  floatToGrade, statRange, gradeRiven, godroll, clamp01, detectRivenRank,
  rivenModText, rivenUnmodeledStats, rivenDisplayStats,
} from '../public/js/riven-grade.mjs';

const approx = (a, b, eps = 0.05) => Math.abs(a - b) <= eps;

// --- Golden values générées par le parseur riven autoritaire (calamity-inc / rivencalc) ---
// Rifle, disposition 1.0, 2 buffs sans malédiction, rang 8.

test('forward buffRaw reproduit le parseur (Damage q=1 → 179.7%)', () => {
  const raw = buffRaw({ rivenType: 'LotusRifleRandomModRare', disposition: 1, tag: 'WeaponDamageAmountMod', numBuffs: 2, numCurses: 0, quality: 1 });
  assert.ok(approx(displayFromRaw('WeaponDamageAmountMod', raw), 179.7));
});

test('forward buffRaw (Crit Chance q=0.5 → 148.5%)', () => {
  const raw = buffRaw({ rivenType: 'LotusRifleRandomModRare', disposition: 1, tag: 'WeaponCritChanceMod', numBuffs: 2, numCurses: 0, quality: 0.5 });
  assert.ok(approx(displayFromRaw('WeaponCritChanceMod', raw), 148.5));
});

test('inversion round-trip : display → quality retrouve q', () => {
  const q = qualityFromDisplay({ rivenType: 'LotusRifleRandomModRare', disposition: 1, tag: 'WeaponDamageAmountMod', isCurse: false, numBuffs: 2, numCurses: 0, displayValue: 179.7 });
  assert.ok(approx(q, 1.0, 0.01));
  const q2 = qualityFromDisplay({ rivenType: 'LotusRifleRandomModRare', disposition: 1, tag: 'WeaponCritChanceMod', isCurse: false, numBuffs: 2, numCurses: 0, displayValue: 148.5 });
  assert.ok(approx(q2, 0.5, 0.01));
});

test('malédiction : recul +42.8% (2 buffs, 1 curse) → q≈0.30', () => {
  const q = qualityFromDisplay({ rivenType: 'LotusRifleRandomModRare', disposition: 1, tag: 'WeaponRecoilReductionMod', isCurse: true, numBuffs: 2, numCurses: 1, displayValue: 42.8 });
  assert.ok(approx(q, 0.30, 0.01));
});

test('faction damage = pourcentage in-game (÷ choix rivencalc brut)', () => {
  const raw = buffRaw({ rivenType: 'LotusRifleRandomModRare', disposition: 1.1, tag: 'WeaponFactionDamageGrineer', numBuffs: 2, numCurses: 0, quality: 1 });
  assert.equal(tagUnit('WeaponFactionDamageGrineer'), 'pct');
  assert.ok(approx(displayFromRaw('WeaponFactionDamageGrineer', raw), 53.9, 0.2));
});

test('flat stats : Combo Duration en secondes (pas de ×100)', () => {
  assert.equal(tagUnit('ComboDurationMod'), 'flat');
  assert.equal(rawFromDisplay('ComboDurationMod', 8.5), 8.5);
  assert.equal(rawFromDisplay('WeaponDamageAmountMod', 179.7), 1.797);
});

test('floatToGrade : bornes S/B/F/A+ = parseur', () => {
  assert.equal(floatToGrade(1.0), 'S');
  assert.equal(floatToGrade(0.5), 'B');
  assert.equal(floatToGrade(0.0), 'F');
  assert.equal(floatToGrade(0.95), 'A+');
  assert.equal(floatToGrade(2), 'X'); // hors bande
});

test('statRange : min=q0, max=q1 encadrent une valeur affichée', () => {
  const r = statRange({ rivenType: 'LotusRifleRandomModRare', disposition: 1, tag: 'WeaponDamageAmountMod', isCurse: false, numBuffs: 2, numCurses: 0 });
  assert.ok(r.min < r.max);
  assert.ok(r.min <= 148.5 && 148.5 <= r.max); // roll q=0.5 dans la bande
});

test('gradeRiven : 2 buffs, note globale + par-stat cohérentes', () => {
  const g = gradeRiven({ rivenType: 'LotusRifleRandomModRare', disposition: 1, stats: [
    { tag: 'WeaponDamageAmountMod', displayValue: 179.7, isCurse: false },
    { tag: 'WeaponCritChanceMod', displayValue: 148.5, isCurse: false },
  ] });
  assert.equal(g.numBuffs, 2);
  assert.equal(g.numCurses, 0);
  assert.equal(g.stats[0].grade, 'S');
  assert.equal(g.stats[1].grade, 'B');
  // moyenne (1.0 + 0.5)/2 = 0.75 → A-
  assert.ok(approx(g.quality, 0.75, 0.01));
  assert.equal(g.grade, 'A-');
});

test('godroll : valeur idéale (q=1) ≥ n’importe quel roll', () => {
  const gr = godroll({ rivenType: 'LotusRifleRandomModRare', disposition: 1.1, buffs: ['WeaponDamageAmountMod', 'WeaponCritChanceMod'], curses: [] });
  assert.equal(gr.length, 2);
  const idealDmg = gr.find((x) => x.tag === 'WeaponDamageAmountMod').ideal;
  const someRoll = displayFromRaw('WeaponDamageAmountMod', buffRaw({ rivenType: 'LotusRifleRandomModRare', disposition: 1.1, tag: 'WeaponDamageAmountMod', numBuffs: 2, numCurses: 0, quality: 0.6 }));
  assert.ok(idealDmg >= someRoll);
});

test('weaponRivenType : mapping arsenal → type', () => {
  assert.equal(weaponRivenType({ category: 'Primary', weaponClass: 'Rifle' }), 'LotusRifleRandomModRare');
  assert.equal(weaponRivenType({ category: 'Primary', weaponClass: 'Bow' }), 'LotusRifleRandomModRare');
  assert.equal(weaponRivenType({ category: 'Primary', weaponClass: 'Shotgun' }), 'LotusShotgunRandomModRare');
  assert.equal(weaponRivenType({ category: 'Secondary', weaponClass: 'Pistol' }), 'LotusPistolRandomModRare');
  assert.equal(weaponRivenType({ category: 'Melee' }), 'PlayerMeleeWeaponRandomModRare');
  assert.equal(weaponRivenType({ category: 'Archgun' }), 'LotusArchgunRandomModRare');
  assert.equal(weaponRivenType({ modularKind: 'kitgun' }), 'LotusModularPistolRandomModRare');
  assert.equal(weaponRivenType({ modularKind: 'zaw' }), 'LotusModularMeleeRandomModRare');
  assert.equal(weaponRivenType({ category: 'Warframe' }), null);
  assert.equal(weaponRivenType({ category: 'Companion' }), null);
});

test('tagName : Fire Rate → Attack Speed sur la mêlée seulement', () => {
  assert.equal(tagName('WeaponFireRateMod', 'LotusRifleRandomModRare'), 'Fire Rate');
  assert.equal(tagName('WeaponFireRateMod', 'PlayerMeleeWeaponRandomModRare'), 'Attack Speed');
});

test('intégrité données : 7 types gradables + 1 type sentinelle SANS grade, chaque tag a une méta', () => {
  // 8ᵉ type (2026-08-31) : `SentinelWeaponRiven`, synthétique — RivenParser.js (source des 7
  // autres) n'a aucune table de valeurs pour les rivens de sentinelle. Emprunte le vocabulaire
  // (tags) de Rifle pour que la saisie reste possible, mais figure dans UNGRADED_RIVEN_TYPES —
  // aucun grade ne doit jamais en être calculé (cf. tests dédiés plus bas).
  assert.equal(RIVEN_TYPES.length, 8);
  for (const type of RIVEN_TYPES) {
    for (const e of RIVEN_TAGS[type]) {
      assert.ok(TAG_META[e.tag], `méta manquante pour ${e.tag}`);
      assert.ok(typeof e.value === 'number');
    }
  }
  // Faction damage PEUT être une malédiction (capture réelle « x0,68 Damage to Infested » vue en
  // jeu, cf. riven-data.mjs) — plus de flag noCurse à vérifier ici.
  assert.deepEqual(tagsForType('LotusShotgunRandomModRare').includes('WeaponZoomFovMod'), false); // shotgun n'a pas de zoom
});

test('SentinelWeaponRiven : vocabulaire disponible mais type marqué UNGRADED (jamais de grade calculé)', () => {
  assert.ok(UNGRADED_RIVEN_TYPES.has('SentinelWeaponRiven'));
  assert.ok(tagsForType('SentinelWeaponRiven').length > 0);
  assert.equal(weaponRivenType({ category: 'Sentinel' }), 'SentinelWeaponRiven');
});

test('clamp01', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(1.5), 1);
  assert.equal(clamp01(0.3), 0.3);
});

// --- detectRivenRank : le rang n'est lisible nulle part sur la carte (pas de pip/chiffre) → on
// l'infère depuis les valeurs affichées (facteur (rang+1) commun à toutes les stats). Golden values
// = 2 rivens capturées en jeu (screenshots réels).
test('detectRivenRank : riven unranked (rang 0) — Alternox, capture réelle', () => {
  const stats = [
    { tag: 'WeaponStunChanceMod', displayValue: 9.9, isCurse: false },
    { tag: 'WeaponAmmoMaxMod', displayValue: 6.4, isCurse: false },
    { tag: 'WeaponPunctureDepthMod', displayValue: 0.3, isCurse: false },
    { tag: 'WeaponClipMaxMod', displayValue: -5.2, isCurse: true },
  ];
  const det = detectRivenRank({ rivenType: 'LotusRifleRandomModRare', disposition: 1.15, stats });
  assert.equal(det.ambiguous, false);
  assert.equal(det.rank, 0);
});

test('detectRivenRank : riven maxée (rang 8) — Quanta, capture réelle', () => {
  const stats = [
    { tag: 'WeaponCritDamageMod', displayValue: 189.1, isCurse: false },
    { tag: 'WeaponFireRateMod', displayValue: 100.3, isCurse: false },
    { tag: 'WeaponFactionDamageInfested', displayValue: -32, isCurse: true },
  ];
  const det = detectRivenRank({ rivenType: 'LotusRifleRandomModRare', disposition: 1.4, stats });
  assert.equal(det.ambiguous, false);
  assert.equal(det.rank, 8);
});

test('detectRivenRank : tolère le demi-pas d\'arrondi 1 décimale — Flux Rifle Croninok rang 0, capture réelle', () => {
  // Punch Through +0,5 tombe à 0,018 SOUS le minimum de sa bande à rang 0 (bande étroite, ~0.1
  // large) — sans tolérance d'arrondi, rang 0 est rejeté et rang 8 devient le seul candidat resté
  // (bug réel signalé : rang 0 détecté rang 8).
  const stats = [
    { tag: 'WeaponPunctureDepthMod', displayValue: 0.5, isCurse: false },
    { tag: 'WeaponFireRateMod', displayValue: 13.8, isCurse: false },
    { tag: 'WeaponRecoilReductionMod', displayValue: 7.2, isCurse: true },
  ];
  const det = detectRivenRank({ rivenType: 'LotusRifleRandomModRare', disposition: 1.55, stats });
  assert.equal(det.ambiguous, false);
  assert.equal(det.rank, 0);
});

test('gradeRiven : même tolérance sur le grade AFFICHÉ — Punch Through grade F au lieu de X une fois le rang confirmé', () => {
  const stats = [
    { tag: 'WeaponPunctureDepthMod', displayValue: 0.5, isCurse: false },
    { tag: 'WeaponFireRateMod', displayValue: 13.8, isCurse: false },
    { tag: 'WeaponRecoilReductionMod', displayValue: 7.2, isCurse: true },
  ];
  const g = gradeRiven({ rivenType: 'LotusRifleRandomModRare', disposition: 1.55, lvl: 0, stats });
  const by = Object.fromEntries(g.stats.map((s) => [s.tag, s]));
  assert.equal(by.WeaponPunctureDepthMod.grade, 'F'); // collé au pire bord de sa bande, pas 'X'
  assert.equal(by.WeaponFireRateMod.grade, 'A+');
  assert.equal(by.WeaponRecoilReductionMod.grade, 'A');
});

test('detectRivenRank : moins de 2 stats → pas fiable, renvoie null', () => {
  const det = detectRivenRank({ rivenType: 'LotusRifleRandomModRare', disposition: 1.4, stats: [{ tag: 'WeaponCritDamageMod', displayValue: 189.1, isCurse: false }] });
  assert.equal(det, null);
});

// ---------------------------------------------------------------- OCR (parseRivenScan)
import { parseRivenScan } from '../public/js/riven-ocr.mjs';

const WEAPONS = [
  { id: 1, name: 'Soma Prime', riven_type: 'LotusRifleRandomModRare', disposition: 1.1 },
  { id: 2, name: 'Soma', riven_type: 'LotusRifleRandomModRare', disposition: 1.05 },
  { id: 3, name: 'Kronen Prime', riven_type: 'PlayerMeleeWeaponRandomModRare', disposition: 0.9 },
];

test('OCR : arme (nom le plus long) + buffs/curse par signe', () => {
  const text = `SOMA PRIME
Crita-visicaninsi
+120.5% Critical Chance
+88.2% Damage
-64.8% Zoom`;
  const r = parseRivenScan(text, WEAPONS);
  assert.equal(r.weapon.id, 1); // « Soma Prime » > « Soma »
  assert.equal(r.riven_type, 'LotusRifleRandomModRare');
  const by = Object.fromEntries(r.stats.map((s) => [s.tag, s]));
  assert.deepEqual({ v: by.WeaponCritChanceMod.value, c: by.WeaponCritChanceMod.curse }, { v: 120.5, c: false });
  assert.deepEqual({ v: by.WeaponDamageAmountMod.value, c: by.WeaponDamageAmountMod.curse }, { v: 88.2, c: false });
  assert.deepEqual({ v: by.WeaponZoomFovMod.value, c: by.WeaponZoomFovMod.curse }, { v: -64.8, c: true }); // négatif = curse
});

test('OCR : « Critical Damage » ne matche pas le tag « Damage »', () => {
  const r = parseRivenScan('Soma Prime\n+150.2% Critical Damage', WEAPONS);
  assert.equal(r.stats.length, 1);
  assert.equal(r.stats[0].tag, 'WeaponCritDamageMod');
});

test('OCR : mêlée, Attack Speed (Fire Rate) + curse par signe, virgule décimale', () => {
  const text = `KRONEN PRIME
+180,4% Melee Damage
+90% Critical Chance
-58,6% Attack Speed`;
  const r = parseRivenScan(text, WEAPONS);
  assert.equal(r.weapon.id, 3);
  const by = Object.fromEntries(r.stats.map((s) => [s.tag, s]));
  assert.equal(by.WeaponMeleeDamageMod.value, 180.4);
  assert.equal(by.WeaponFireRateMod.value, -58.6);
  assert.equal(by.WeaponFireRateMod.curse, true);
});

test('OCR : recul (negBase) — positif = curse, négatif = buff', () => {
  const buff = parseRivenScan('Soma Prime\n-88.4% Recoil', WEAPONS);
  assert.equal(buff.stats[0].tag, 'WeaponRecoilReductionMod');
  assert.equal(buff.stats[0].curse, false); // négatif = moins de recul = buff
  const curse = parseRivenScan('Soma Prime\n+42.8% Recoil', WEAPONS);
  assert.equal(curse.stats[0].curse, true); // positif = plus de recul = curse
});

test('OCR : faction damage suit la règle du signe comme les autres stats (peut être curse)', () => {
  const buff = parseRivenScan('Soma Prime\n+53.9% Damage to Grineer', WEAPONS);
  assert.equal(buff.stats[0].tag, 'WeaponFactionDamageGrineer');
  assert.equal(buff.stats[0].curse, false);
  const curse = parseRivenScan('Soma Prime\n-53.9% Damage to Grineer', WEAPONS);
  assert.equal(curse.stats[0].curse, true);
});

test('OCR : arme inconnue → pas de stats (type inconnu)', () => {
  const r = parseRivenScan('Zorblax Ultra\n+100% Damage', WEAPONS);
  assert.equal(r.weapon, null);
  assert.equal(r.stats.length, 0);
});

test('OCR FR : carte française (Nukor, Chances de Critique / Dégâts)', () => {
  const W = [
    { id: 10, name: 'Nukor', riven_type: 'LotusPistolRandomModRare', disposition: 1.0 },
    { id: 11, name: 'Kuva Nukor', riven_type: 'LotusPistolRandomModRare', disposition: 1.0 },
  ];
  const text = '18 V\nNukor Critaata\n+210,4% de Chances de Critique\n+284,4% de Dégâts\nPM 8   ↻ 39';
  const r = parseRivenScan(text, W);
  assert.equal(r.weapon.id, 10);
  const by = Object.fromEntries(r.stats.map((s) => [s.tag, s]));
  assert.equal(by.WeaponCritChanceMod.value, 210.4);
  assert.equal(by.WeaponCritChanceMod.curse, false);
  assert.equal(by.WeaponDamageAmountMod.value, 284.4);
});

test('OCR FR : « Dégâts de Critique » ≠ « Dégâts », curse par signe FR', () => {
  const W = [{ id: 1, name: 'Soma Prime', riven_type: 'LotusRifleRandomModRare', disposition: 1.1 }];
  const r = parseRivenScan('Soma Prime\n+150,2% de Dégâts de Critique\n-30,5% de Zoom', W);
  const by = Object.fromEntries(r.stats.map((s) => [s.tag, s]));
  assert.ok(by.WeaponCritDamageMod && !by.WeaponDamageAmountMod); // crit damage, pas damage
  assert.equal(by.WeaponCritDamageMod.value, 150.2);
  assert.equal(by.WeaponZoomFovMod.curse, true); // négatif = curse
});

test('OCR : intitulé COUPÉ sur 2 lignes (wrapping) — les 2 stats sortent', () => {
  const W = [{ id: 1, name: 'Nukor', riven_type: 'LotusPistolRandomModRare', disposition: 1.45 }];
  // « Chances de Critique » coupé, + « 1284,4 » (chiffre parasite OCR) → doit redonner 284,4
  const text = '16 V\nNukor Critaata\n+210,4% de Chances de\nCritique\n+1284,4% de Dégâts\nPM 8   ↻ 39';
  const r = parseRivenScan(text, W);
  assert.equal(r.stats.length, 2);
  const by = Object.fromEntries(r.stats.map((s) => [s.tag, s]));
  assert.equal(by.WeaponCritChanceMod.value, 210.4);
  assert.equal(by.WeaponDamageAmountMod.value, 284.4); // garde anti-chiffre parasite (1284→284)
  // méta : MR (bandeau court « 16 V »), polarité V=madurai, rerolls ↻ 39, nom
  assert.equal(r.mastery_req, 16);
  assert.equal(r.polarity, 'madurai');
  assert.equal(r.rerolls, 39);
  assert.equal(r.riven_name, 'Critaata');
});

test('OCR méta réel : « MR16 O10 » → MR 16 + rerolls 10 (↻ lu « O »)', () => {
  const W = [{ id: 6, name: 'Arca Plasmor', riven_type: 'LotusShotgunRandomModRare', disposition: 0.85 }];
  const r = parseRivenScan('Arca Plasmor Sati-\n+7.1% Critical Chance\n+10% Multishot\n{%MR16 O10', W);
  assert.equal(r.mastery_req, 16);
  assert.equal(r.rerolls, 10); // nombre après le token MR
  assert.equal(r.stats.length, 2);
});

test('OCR méta : Vazarin (D), nom composé, MR adjacent au glyphe', () => {
  const W = [{ id: 2, name: 'Kronen Prime', riven_type: 'PlayerMeleeWeaponRandomModRare', disposition: 0.9 }];
  const r = parseRivenScan('16 D\nKronen Prime Critacan-visitio\n+90% Melee Damage\nPM 8 ↻ 12', W);
  assert.equal(r.mastery_req, 16);
  assert.equal(r.polarity, 'vazarin');
  assert.equal(r.riven_name, 'Critacan-visitio');
  assert.equal(r.rerolls, 12);
});

test('OCR : tolérant aux fautes (Critigue, Dégats) via racines', () => {
  const W = [{ id: 1, name: 'Nukor', riven_type: 'LotusPistolRandomModRare', disposition: 1.45 }];
  const r = parseRivenScan('Nukor\n+210% de Chances de Critigue\n+284% de Dégats', W);
  assert.equal(r.stats.length, 2);
  assert.ok(r.stats.some((s) => s.tag === 'WeaponCritChanceMod'));
});

test('OCR polarité : CONSERVATRICE — V/D propre seulement, jamais de faux', () => {
  const W = [{ id: 1, name: 'Nukor', riven_type: 'LotusPistolRandomModRare', disposition: 1.45 }];
  const p = (top) => parseRivenScan(top + '\nNukor Cri\n+210% de Chances de Critique', W).polarity;
  assert.equal(p('16 V'), 'madurai'); // bandeau haut court et propre
  assert.equal(p('14 D'), 'vazarin');
  assert.equal(p('MR16 V'), 'madurai'); // ancré au token MR
  assert.equal(p('12'), null); // pas de glyphe → pas de polarité
  // bandeau bruité (cas réel) → PAS de faux positif
  assert.equal(parseRivenScan('À 4 v v Fo\nNukor\n+210% de Chances de Critique', W).polarity, null);
});

test('OCR : arme courte pas soudée à une arme plus longue par un caractère parasite (Furis ≠ Afuris)', () => {
  const W = [
    { id: 1, name: 'Furis', riven_type: 'LotusPistolRandomModRare', disposition: 1.0 },
    { id: 2, name: 'Afuris', riven_type: 'LotusPistolRandomModRare', disposition: 1.0 },
  ];
  // glyphe décoratif mal OCR juste avant « Furis » : sur le blob aplati ça soude « aFuris ».
  const r = parseRivenScan('A\nFuris Hexa-puratis\n+121,2% Status Chance', W);
  assert.equal(r.weapon.id, 1); // frontière de mot → Furis, pas le blob « aFuris »
});

test('OCR : « Damage to Infested » ne retombe pas sur le tag générique « Damage » (racines de même longueur)', () => {
  const W = [{ id: 1, name: 'Furis', riven_type: 'LotusPistolRandomModRare', disposition: 1.0 }];
  const r = parseRivenScan('Furis\n+121,2% Status Chance\n+56% Damage to Infested', W);
  const by = Object.fromEntries(r.stats.map((s) => [s.tag, s]));
  assert.ok(by.WeaponFactionDamageInfested && !by.WeaponDamageAmountMod);
  assert.equal(by.WeaponFactionDamageInfested.value, 56);
});

test('OCR : format multiplicatif « xN » (faction damage) converti en delta %, buff si >1 curse si <1', () => {
  const W = [{ id: 1, name: 'Furis', riven_type: 'LotusPistolRandomModRare', disposition: 1.0 }];
  const buff = parseRivenScan('Furis\nx1,56 Damage to Infested', W);
  assert.equal(buff.stats[0].tag, 'WeaponFactionDamageInfested');
  assert.equal(buff.stats[0].value, 56);
  assert.equal(buff.stats[0].curse, false);
  const curse = parseRivenScan('Furis\nx0,68 Damage to Infested', W);
  assert.equal(Math.round(curse.stats[0].value), -32);
  assert.equal(curse.stats[0].curse, true);
  // pas de faux positif sur un « x » de fin de mot ordinaire (« Max 8 »).
  const noisy = parseRivenScan('Furis\nMax 8% Ammo Maximum', W);
  assert.equal(noisy.stats[0].value, 8);
});

// --- rivenModText / rivenUnmodeledStats (2026-08-31, riven équipé dans le build creator) ---
test('rivenModText génère une ligne "mod description" par stat, consommable par parseModEffects', () => {
  const stats = [
    { tag: 'WeaponCritChanceMod', name: 'Critical Chance', unit: 'pct', displayValue: 120, isCurse: false },
    { tag: 'WeaponCritDamageMod', name: 'Critical Damage', unit: 'pct', displayValue: -14, isCurse: true },
    { tag: 'WeaponFactionDamageGrineer', name: 'Damage to Grineer', unit: 'pct', displayValue: 55, isCurse: false },
    { tag: 'WeaponMeleeRangeIncMod', name: 'Range', unit: 'flat', displayValue: 3.2, isCurse: false },
  ];
  const text = rivenModText(stats, 'LotusRifleRandomModRare');
  assert.equal(text, '+120% Critical Chance\n-14% Critical Damage\nx1.55 Damage to Grineer\n+3.2 Range');
});

test('rivenUnmodeledStats ne garde que les stats qu\'AUCUNE formule du build creator n\'absorbe', () => {
  const stats = [
    { tag: 'WeaponCritChanceMod', name: 'Critical Chance', unit: 'pct', displayValue: 120, isCurse: false }, // modélisée
    { tag: 'WeaponZoomFovMod', name: 'Zoom', unit: 'pct', displayValue: 15, isCurse: false }, // PAS modélisée
    { tag: 'WeaponAmmoMaxMod', name: 'Ammo Maximum', unit: 'pct', displayValue: 90, isCurse: false }, // PAS modélisée
  ];
  const extra = rivenUnmodeledStats(stats, 'LotusRifleRandomModRare');
  assert.deepEqual(extra.map((s) => s.tag), ['WeaponZoomFovMod', 'WeaponAmmoMaxMod']);
});

test('rivenUnmodeledStats : liste vide quand toutes les stats sont absorbées (aucune ligne "other" superflue)', () => {
  const stats = [
    { tag: 'WeaponCritChanceMod', name: 'Critical Chance', unit: 'pct', displayValue: 100, isCurse: false },
    { tag: 'WeaponDamageAmountMod', name: 'Damage', unit: 'pct', displayValue: 80, isCurse: false },
  ];
  assert.deepEqual(rivenUnmodeledStats(stats, 'LotusRifleRandomModRare'), []);
});

test('rivenDisplayStats : normalise un riven gradé (grade.stats) ou sans grade (stats bruts, sentinelle)', () => {
  const graded = { grade: { stats: [{ tag: 'WeaponCritChanceMod', name: 'Critical Chance', unit: 'pct', displayValue: 90, isCurse: false }] } };
  assert.deepEqual(rivenDisplayStats(graded), graded.grade.stats);
  const ungraded = { grade: null, stats: [{ tag: 'WeaponCritChanceMod', name: 'Critical Chance', unit: 'pct', value: 90, curse: false }] };
  assert.deepEqual(rivenDisplayStats(ungraded), [{ tag: 'WeaponCritChanceMod', name: 'Critical Chance', unit: 'pct', displayValue: 90, isCurse: false }]);
});
