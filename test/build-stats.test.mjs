// test/build-stats.test.mjs — Calcul de stats de build (public/js/buildstats.mjs, module PUR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseModEffects, sumEffects, emptyEffects, modHasConditionals, effIsEmpty,
  computeFrameStats, computeWeaponStats, combineDamage, buildStatsPanelHTML,
  abilityStatuses, weaponStatusBuffs, modStatuses, modWeaponBuffs,
  targetMultiplier, targetRatio, statusAmp, targetStatusBadges, modEffectText,
  parseCompanionSiphon, parseFrameStatSiphon, parseIncarnonPerkEffect, parseWieldedByFrames, frameNameMatches,
} from '../public/js/buildstats.mjs';

// ---------- Routage cross-slot (buffs des autres slots d'un loadout) ----------
test('parseModEffects crossClass — buff ciblé explicitement folde, buff nu ignoré', () => {
  // Aura Steel Charge sur la frame → +Melee Damage : folde vers la mêlée, PAS vers une arme à feu.
  assert.equal(parseModEffects('+60% Melee Damage', true, { crossClass: 'melee' }).dmg, 0.6);
  assert.equal(parseModEffects('+60% Melee Damage', true, { crossClass: 'primary' }).dmg, 0);
  // Primary Dexterity sur l'arch-gun : « +60% Damage » nu buff son arme, PAS la mêlée (dmg=0) ;
  // seul « +Combo Duration » (stat de mêlée) rejoint la mêlée.
  // Primary Dexterity sur l'arch-gun (vérifié wiki) : le +Damage NU ne folde JAMAIS (l'arcane ne
  // buffe que son arme) ; SEUL le Combo Duration traverse vers la mêlée.
  const dex = 'On Melee Kill:\n+60% Damage for 20s. Stacks up to 6x.\n+7.5s Combo Duration';
  assert.equal(parseModEffects(dex, true, { crossClass: 'melee' }).dmg, 0);
  // « Stacks up to 6x » porte sur le +Damage (sa ligne et les précédentes), PAS sur le
  // « +7.5s Combo Duration » qui SUIT — effet statique (vérifié wiki Primary Dexterity).
  assert.equal(parseModEffects(dex, true, { crossClass: 'melee' }).comboDuration, 7.5);
  assert.equal(parseModEffects(dex, true, { crossClass: 'primary' }).dmg, 0); // pas de fold vers l'arme primary
  assert.equal(parseModEffects(dex, true, { crossClass: 'primary' }).comboDuration, 0); // combo = mêlée seule
  // Un buff générique (Serration) ne folde nulle part.
  assert.equal(parseModEffects('+165% Damage', true, { crossClass: 'primary' }).dmg, 0);
  // Cible en SUFFIXE (arcane de Warframe Arcane Precision : « +300% Damage … on Secondary Weapon »).
  const prec = 'On Headshot:\n+300% Damage for 18s on Secondary Weapon';
  assert.equal(parseModEffects(prec, true, { crossClass: 'secondary' }).dmg, 3); // folde sur la secondaire
  assert.equal(parseModEffects(prec, true, { crossClass: 'primary' }).dmg, 0);   // pas sur la primaire
  assert.equal(parseModEffects(prec, false, { crossClass: 'secondary' }).dmg, 0); // conditionnel (On Headshot)
  // « all Weapon Damage » (arcane loadout-wide) folde vers toutes les armes.
  assert.equal(parseModEffects('+30% Weapon Damage', true, { crossClass: 'melee' }).dmg, 0.3);
  assert.equal(parseModEffects('+30% Weapon Damage', true, { crossClass: 'secondary' }).dmg, 0.3);
  // Sous-type nommé (« Rifle », pas juste « Primary » générique — 2026-09-06, demandé « que du
  // conditionnel qui peut vraiment être activé ») : la CLASSE seule (primary) ne suffit plus, il
  // faut aussi que l'arme visée soit RÉELLEMENT ce sous-type (`targetWeaponClass`, item.weapon_class
  // WFCD) — bug réel corrigé, cf. Arcane Momentum/Tempo (Sniper Rifles/Shotguns SEULS, arcanes de
  // WARFRAME donc cross-slot vers N'IMPORTE QUELLE primaire) qui se seraient appliqués à N'IMPORTE
  // QUEL Rifle/Bow/Pistol du loadout sans ce garde-fou.
  assert.equal(parseModEffects('+27% Rifle Damage', true, { crossClass: 'primary' }).dmg, 0); // targetWeaponClass absent → jamais un flat aveugle
  assert.equal(parseModEffects('+27% Rifle Damage', true, { crossClass: 'primary', targetWeaponClass: 'Shotgun' }).dmg, 0); // mauvais sous-type
  assert.equal(parseModEffects('+27% Rifle Damage', true, { crossClass: 'primary', targetWeaponClass: 'Rifle' }).dmg, 0.27); // bon sous-type
  assert.equal(parseModEffects('+27% Rifle Damage', true, { crossClass: 'melee', targetWeaponClass: 'Rifle' }).dmg, 0); // mauvaise classe malgré le bon sous-type
});
test('classifyCrossStat — sous-type précis (Sniper/Shotgun) exige le VRAI weapon_class de la cible (2026-09-06, Arcane Momentum/Tempo)', () => {
  const momentum = 'On Critical Hit:\n60% chance for +150% Reload Speed to Sniper Rifles for 12s\n+1 Arcane Revive';
  assert.equal(parseModEffects(momentum, true, { crossClass: 'primary' }).reload, 0); // pas de cible connue
  assert.equal(parseModEffects(momentum, true, { crossClass: 'primary', targetWeaponClass: 'Rifle' }).reload, 0); // Rifle normal, PAS un Sniper
  assert.equal(parseModEffects(momentum, true, { crossClass: 'primary', targetWeaponClass: 'Sniper' }).reload, 1.5); // le VRAI Sniper Rifle
  const tempo = 'On Critical Hit:\n15% chance for +90% Fire Rate to Shotguns for 12s\n+1 Arcane Revive';
  assert.equal(parseModEffects(tempo, true, { crossClass: 'primary', targetWeaponClass: 'Rifle' }).fireRate, 0);
  assert.equal(parseModEffects(tempo, true, { crossClass: 'primary', targetWeaponClass: 'Shotgun' }).fireRate, 0.9);
});

// Textes générés par app.js `loShardCrossTexts` (SHARD_CROSS_STAT) pour les bonus de shard qui
// ciblent une classe d'arme (demandé 2026-08-29 : « une shard qui a un impact sur le loadout
// complet » — ex. Melee Critical Damage n'affecte pas la Warframe mais doit booster l'arme de
// mêlée du loadout) — même format texte que les mods/arcanes, même routage crossClass.
test('parseModEffects crossClass — bonus de shard reformulés en texte cross-slot (Melee Critical Damage, Primary Status Chance, Secondary Critical Chance, Primary Electricity)', () => {
  assert.equal(parseModEffects('+25% Melee Critical Damage', true, { crossClass: 'melee' }).critDamage, 0.25);
  assert.equal(parseModEffects('+25% Melee Critical Damage', true, { crossClass: 'primary' }).critDamage, 0); // pas sur une autre classe
  assert.equal(parseModEffects('+37.5% Melee Critical Damage', true, { crossClass: 'melee' }).critDamage, 0.375); // Tauforged
  assert.equal(parseModEffects('+25% Primary Status Chance', true, { crossClass: 'primary' }).status, 0.25);
  assert.equal(parseModEffects('+25% Secondary Critical Chance', true, { crossClass: 'secondary' }).critChance, 0.25);
  // Primary Electricity (sans le mot « Damage » du libellé d'affichage, qui casserait le match
  // d'élément) → élément, pas une stat simple.
  const elEff = parseModEffects('+30% Primary Electricity', true, { crossClass: 'primary' });
  assert.deepEqual(elEff.elements, [{ el: 'electricity', v: 0.3 }]);
  assert.equal(parseModEffects('+30% Primary Electricity', true, { crossClass: 'secondary' }).elements.length, 0);
});

// Audit wiki.warframe.com/w/Archon_Shard (2026-08-29, re-demandé « toutes les shards calculables
// le sont ») : 3 textes supplémentaires générés par loShardCrossTexts une fois les vrais mécanismes
// identifiés (plafond topaz, stacking violet, condition d'énergie violet) — mêmes vérifications
// texte→eff que les autres, la logique de CHOIX de la valeur (plafond/stacking/seuil) vit dans
// app.js (glue non testable ici sans DOM) mais le TEXTE qu'elle produit doit parser comme attendu.
test('parseModEffects crossClass — shard topaz (Crit Chance on Heat Kill, PLAFOND 50/75% pas l\'incrément par kill) et violet stacking/seuil d\'énergie', () => {
  // Topaz heat_crit : le fold cross-slot utilise le PLAFOND (« Max 50%(75%) »), jamais l'incrément
  // affiché (+1%/+1.5% par kill) — cible Secondary explicitement (vérifié wiki, pas générique).
  assert.equal(parseModEffects('+50% Secondary Critical Chance', true, { crossClass: 'secondary' }).critChance, 0.5);
  assert.equal(parseModEffects('+75% Secondary Critical Chance', true, { crossClass: 'secondary' }).critChance, 0.75);
  // Violet pri_electric : base 30%/45% + 10%/15% par shard Crimson/Azure/Violet équipé (soi-même
  // inclus) — ex. 1 seul shard violet (lui-même) → 30+10=40% ; 3 shards de ces couleurs → 30+30=60%.
  assert.equal(parseModEffects('+40% Primary Electricity', true, { crossClass: 'primary' }).elements[0].v, 0.4);
  assert.equal(parseModEffects('+60% Primary Electricity', true, { crossClass: 'primary' }).elements[0].v, 0.6);
  // Violet melee_cd_energy : +25%/+37.5% de base, DOUBLE (50%/75%) si Max Energy du build > 500
  // (condition évaluée PRÉCISÉMENT côté app.js via computeFrameStats, pas assumée).
  assert.equal(parseModEffects('+25% Melee Critical Damage', true, { crossClass: 'melee' }).critDamage, 0.25);
  assert.equal(parseModEffects('+50% Melee Critical Damage', true, { crossClass: 'melee' }).critDamage, 0.5);
});

test('parseModEffects — buffs PROBABILISTES (« N% chance for … ») : ignorés au repos, pleins procs sous conditionnels (arcanes de frame)', () => {
  // Arcane Fury : « 60% chance for +180% Melee Damage to Melee Weapons » → folde vers la mêlée.
  const fury = 'On Critical Hit:\n60% chance for +180% Melee Damage to Melee Weapons for 18s\n+1 Arcane Revive';
  assert.equal(parseModEffects(fury, true, { crossClass: 'melee' }).dmg, 1.8);
  assert.equal(parseModEffects(fury, false, { crossClass: 'melee' }).dmg, 0);
  assert.equal(parseModEffects(fury, true, { crossClass: 'primary' }).dmg, 0); // ciblé mêlée seulement
  assert.equal(parseModEffects(fury, true).dmg, 0); // local (frame porteuse) : rien
  // Cibles au PLURIEL (« to Pistols », « to Primary Weapons ») — Arcane Velocity/Acceleration.
  // « Pistols » EST un sous-type (Pistol ≠ Dual Pistols, cf. CROSS_SUBTYPE_WEAPON_CLASS) → exige
  // targetWeaponClass:'Pistol', comme Rifle/Sniper/Shotgun/Bow ci-dessus.
  const velo = 'On Critical Hit:\n90% chance for +120% Fire Rate to Pistols for 9s';
  assert.equal(parseModEffects(velo, true, { crossClass: 'secondary' }).fireRate, 0);
  assert.equal(parseModEffects(velo, true, { crossClass: 'secondary', targetWeaponClass: 'Dual Pistols' }).fireRate, 0);
  assert.equal(parseModEffects(velo, true, { crossClass: 'secondary', targetWeaponClass: 'Pistol' }).fireRate, 1.2);
  // « Primary Weapons » = classe GÉNÉRIQUE (pas un sous-type, contrairement à Rifle/Shotgun/etc.) →
  // s'applique à toute primaire SANS targetWeaponClass, mais « (Excludes Shotguns) » (2026-09-06,
  // même audit) doit quand même EXCLURE un Shotgun précis — Arcane Acceleration réelle.
  const accel = 'On Critical Hit:\n30% chance for +90% Fire Rate to Primary Weapons (Excludes Shotguns) for 9s';
  assert.equal(parseModEffects(accel, true, { crossClass: 'primary' }).fireRate, 0.9); // pas de cible connue → pas exclu par défaut
  assert.equal(parseModEffects(accel, true, { crossClass: 'primary', targetWeaponClass: 'Rifle' }).fireRate, 0.9);
  assert.equal(parseModEffects(accel, true, { crossClass: 'primary', targetWeaponClass: 'Shotgun' }).fireRate, 0); // exclu explicitement
});

test('parseModEffects — « Stacks up to Nx » porte sur SA ligne et les PRÉCÉDENTES, pas les suivantes (Merciless : reload statique)', () => {
  const merci = 'On Kill:\n+30% Damage for 4s. Stacks up to 12x.\n+30% Reload Speed';
  const e = parseModEffects(merci, true);
  assert.equal(e.dmg, 3.6);      // 0.3 × 12 stacks
  assert.equal(e.reload, 0.3);   // statique, APRÈS la clause de stacks — jamais ×12
  // Split Flights : la clause vit sur la ligne SUIVANT le multishot → le bloc en amont stacke bien.
  const sf = parseModEffects('On Hit:\n+100% Multishot\n-180% Accuracy for 2s. Stacks up to 4x.', true);
  assert.equal(sf.multishot, 4);
  // Variante « Max N stacks » (Bond mods) reconnue comme clause de stacks.
  const molt = 'On Kill:\n+0.24% Ability Strength. Stacks up to 250x.';
  assert.equal(Math.round(parseModEffects(molt, true).strength * 100) / 100, 0.6);
});

test('parseModEffects — prose « joueur » des Bond mods : folde vers TOUTES les cibles du loadout sous conditionnels', () => {
  // Reinforced Bond (compagnon) : « your fire rate is increased 60% » → toutes les armes.
  const reinf = 'If the Companion exceeds 1200 Max Shields or Overshields then your fire rate is increased 60%. Reloading restores 150 Overshields to your companion.';
  assert.equal(parseModEffects(reinf, true, { crossClass: 'primary' }).fireRate, 0.6);
  assert.equal(parseModEffects(reinf, true, { crossClass: 'archgun' }).fireRate, 0.6);
  assert.equal(parseModEffects(reinf, false, { crossClass: 'primary' }).fireRate, 0);
  // Tenacious Bond : « you gain +1.2x Final Critical Damage Multiplier » → critMultFlat (additif
  // au multiplicateur final, cf. computeWeaponStats).
  const tena = "Headshot kills reduce Companion Recovery timer by 3s. If the Companion's Critical Chance is over 50% then you gain +1.2x Final Critical Damage Multiplier.";
  assert.equal(parseModEffects(tena, true, { crossClass: 'melee' }).critMultFlat, 1.2);
  const eff = sumEffects([parseModEffects(tena, true, { crossClass: 'primary' })]);
  const s = computeWeaponStats({ kind: 'gun', dmg: { slash: 100 }, crit: 0.3, critMult: 2, status: 0.2, fireRate: 10, magazine: 40, reload: 2 }, eff);
  assert.equal(s.critMult, 3.2); // 2 × (1+0) + 1.2
  // Seismic Bond : « increases your Ability Efficiency by 3% … Max 10 stacks » → la FRAME est
  // aussi cible cross-slot (cls 'frame').
  const seis = 'While a channeled Ability is active, Companion melee attacks create a 4m shockwave for 30% of their melee attack damage. Damage dealt by your Companion increases your Ability Efficiency by 3% for 12 seconds. Max 10 stacks.';
  assert.equal(Math.round(parseModEffects(seis, true, { crossClass: 'frame' }).efficiency * 100) / 100, 0.3);
  assert.equal(parseModEffects(seis, true, { crossClass: 'frame' }).strength, 0); // pas de parasite (30% shockwave)
  // « all Weapon » ne folde jamais vers la frame ; un buff « joueur » si.
  assert.equal(parseModEffects('+30% Weapon Damage', true, { crossClass: 'frame' }).dmg, 0);
  // Growing Power (aura, LOCAL sur la frame) : « Squad increases personal Ability Strength by 25% ».
  const grow = 'On Status Effect with Weapon: Squad increases personal Ability Strength by 25% for 6s.';
  assert.equal(parseModEffects(grow, true).strength, 0.25);
  assert.equal(parseModEffects(grow, false).strength, 0);
});

test('effIsEmpty — distingue effet nul et effet porteur', () => {
  assert.equal(effIsEmpty(emptyEffects()), true);
  assert.equal(effIsEmpty(null), true);
  const e = emptyEffects(); e.dmg = 0.6;
  assert.equal(effIsEmpty(e), false);
});

// ---------- Parseur ----------

test('parseModEffects — pourcentages simples (Serration, Vitality, Stretch)', () => {
  assert.equal(parseModEffects('+165% Damage').dmg, 1.65);
  assert.equal(parseModEffects('+100% Health').health, 1);
  assert.equal(parseModEffects('+45% Ability Range').abilityRange, 0.45);
  assert.equal(parseModEffects('+30% Ability Efficiency').efficiency, 0.3);
});

test('parseModEffects — multi-lignes + malus (mods corrompus)', () => {
  const br = parseModEffects('+99% Ability Strength\n-55% Ability Efficiency'); // Blind Rage
  assert.equal(br.strength, 0.99);
  assert.equal(br.efficiency, -0.55);
  const hc = parseModEffects('+165% Damage\n-55% Accuracy'); // Heavy Caliber (Accuracy ignorée)
  assert.equal(hc.dmg, 1.65);
});

test('parseModEffects — bloc conditionnel ignoré (Galvanized Chamber : seul le +80% compte)', () => {
  const eff = parseModEffects('+80% Multishot\nOn Kill:\n+30% Multishot for 20s. Stacks up to 5x.');
  assert.equal(eff.multishot, 0.8);
});

test('parseModEffects — conditionals=true : buffs à pleins stacks (Galvanized Chamber : 80 + 30×5)', () => {
  const eff = parseModEffects('+80% Multishot\nOn Kill:\n+30% Multishot for 20s. Stacks up to 5x.', true);
  assert.equal(eff.multishot, 0.8 + 1.5);
});

test('parseModEffects — conditionals=true : effet inline après le deux-points + « for Xs » retiré', () => {
  assert.equal(parseModEffects('On Kill: +120% Damage for 8s').dmg, 0);
  assert.equal(parseModEffects('On Kill: +120% Damage for 8s', true).dmg, 1.2);
  // Ligne « for Xs » sans header : conditionnelle aussi.
  assert.equal(parseModEffects('+90% Reload Speed for 9s', true).reload, 0.9);
});

test('parseModEffects — conditionals=true : « Stacks up to Nx » multiplie TOUT son bloc (Split Flights)', () => {
  const eff = parseModEffects('On Hit:\n+100% Multishot\n-180% Accuracy for 2s. Stacks up to 4x.\n(Non-AOE Bows)', true);
  assert.equal(eff.multishot, 4); // la clause vit sur la ligne Accuracy mais porte sur le buff entier
});

test('parseModEffects — conditionals=true : qualifieur « when Aiming » retiré (Argon Scope)', () => {
  const eff = parseModEffects('On Headshot:\n+135% Critical Chance when Aiming for 9s', true);
  assert.equal(eff.critChance, 1.35);
  assert.equal(parseModEffects('On Headshot:\n+135% Critical Chance when Aiming for 9s').critChance, 0);
});

test('parseModEffects — scalants per-Combo : nuls sans toggle (combo 1×), combo max 12× avec (Blood Rush, Weeping Wounds)', () => {
  assert.equal(parseModEffects('+40% Critical Chance stacks with Combo Multiplier').critChance, 0);
  assert.equal(parseModEffects('+40% Critical Chance stacks with Combo Multiplier', true).critChance, 0.4 * 11); // +440 % à 12×
  assert.equal(parseModEffects('+40% Status Chance per Combo Multiplier', true).status, 4.4);
});

test('parseModEffects — « per Status Type » routé vers dmgPerStatus/directPerStatus (Condition Overload, Galvanized Aptitude)', () => {
  assert.equal(parseModEffects('+80% Melee Damage per Status Type affecting the target').dmgPerStatus, 0);
  assert.equal(parseModEffects('+80% Melee Damage per Status Type affecting the target', true).dmgPerStatus, 0.8);
  const ga = parseModEffects('+80% Status Chance\nOn Kill:\n+40% Direct Damage per Status Type affecting the target for 20s. Stacks up to 2x.', true);
  assert.equal(ga.status, 0.8);
  assert.equal(Math.round(ga.directPerStatus * 100) / 100, 0.8); // 40 % × 2 stacks
});

test('computeWeaponStats — Condition Overload : ×(1 + 0.8×types de dégâts du build)', () => {
  const base = { kind: 'melee', dmg: { impact: 50, slash: 50 }, crit: 0.1, critMult: 2, status: 0.1, speed: 1, range: 2.5 };
  const eff = sumEffects([parseModEffects('+80% Melee Damage per Status Type affecting the target', true), parseModEffects('+90% Heat')]);
  const s = computeWeaponStats(base, eff);
  // types finaux : impact, slash, heat → 3 ; mult = 1 + 0.8×3 = 3.4 ; (100 + 90 d'heat) × 3.4
  assert.equal(s.total, 646);
});

test('computeWeaponStats — split projectile/radiale : éléments combinés PAR attaque sur SON total de base', () => {
  const base = { kind: 'gun', dmg: { impact: 100, cold: 640 }, radial: { cold: 640 }, crit: 0.28, critMult: 2.6, status: 0.24, fireRate: 0.83, magazine: 8, reload: 4, multishot: 1 }; // Tenet Envoy
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+90% Heat')]));
  assert.ok(s.radial);
  assert.equal(s.directTotal, 190); // impact 100 + heat 100×0.9 (le cold inné vit dans la radiale)
  assert.equal(s.radialTotal, 1216); // blast (heat 576 + cold inné 640)
  assert.equal(s.total, 1406);
  assert.equal(s.radial[0].type, 'blast');
});

test('computeWeaponStats — bonus Valence (Kuva/Tenet/Coda) : dégât de base élémentaire fondu AVANT les mods → inflate le pool dont partent leurs %', () => {
  const base = { kind: 'gun', dmg: { impact: 100 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 1, magazine: 10, reload: 1, multishot: 1 };
  const s0 = computeWeaponStats(base, emptyEffects());
  assert.equal(s0.total, 100); // pas de bonus : inchangé
  const sBonus = computeWeaponStats(base, emptyEffects(), { type: 'heat', pct: 50 });
  assert.equal(sBonus.total, 150); // +50% du total de base (100) ajouté en Heat de base
  const sBonusMod = computeWeaponStats(base, sumEffects([parseModEffects('+100% Heat')]), { type: 'heat', pct: 50 });
  // Le bonus Valence (heat 50) rejoint le pool de base → le mod +100% Heat scale depuis 100+50=150.
  // heat = mod (150×1.0 = 150) + base bonus (50) = 200 ; impact 100 → total 300. Vérifié Overframe.
  assert.equal(sBonusMod.total, 300);

  // Cas réel Kuva Nukor +60% Magnetic (base radiation 21) vs Overframe : base 21 → 33.6, les mods
  // élémentaires (Heat +165%, Cold+Toxin → Viral +180%) scalent sur 33.6.
  const nukor = { kind: 'gun', dmg: { radiation: 21 }, crit: 0.07, critMult: 5, status: 0.5, fireRate: 10, magazine: 77, reload: 2, multishot: 1 };
  const eff = sumEffects(['+90% Cold', '+90% Toxin', '+165% Heat', '+60% Multishot'].map((t) => parseModEffects(t)));
  const sN = computeWeaponStats(nukor, eff, { type: 'magnetic', pct: 60 });
  const row = (ty) => Math.round((sN.damage.find((r) => r.type === ty)?.dmg || 0) * 10) / 10;
  assert.equal(row('heat'), 55.4);   // 33.6 × 1.65
  assert.equal(row('viral'), 60.5);  // 33.6 × 1.80
  assert.equal(row('magnetic'), 12.6);
  assert.equal(row('radiation'), 21);
  assert.equal(sN.total, 149.5);
});

test('computeWeaponStats — bonus Valence sur arme à radiale (Kuva Bramma) : réparti au prorata direct/radial, pas QUE sur le direct (bug corrigé, « le Bramma marche pas »)', () => {
  const bramma = { kind: 'gun', dmg: { impact: 187, blast: 839 }, radial: { blast: 839 }, crit: 0.35, critMult: 2.1, status: 0.21, fireRate: 0.67, magazine: 1, reload: 0.6, multishot: 1 };
  const s0 = computeWeaponStats(bramma, emptyEffects(), null);
  assert.equal(s0.directTotal, 187);
  assert.equal(s0.radialTotal, 839);
  // +60% Heat : magnitude totale = 60% de 1026 (187+839) = 615.6, répartie au prorata de chaque
  // attaque dans le dégât de base (187/1026 direct, 839/1026 radial) — PAS tout sur le direct.
  const s = computeWeaponStats(bramma, emptyEffects(), { type: 'heat', pct: 60 });
  assert.equal(s.directTotal, 299.2); // 187 + 60% × 187 (prorata du poids direct) = 187 + 112.2
  assert.equal(s.radialTotal, 1342.4); // 839 + 60% × 839 (prorata du poids radial) = 839 + 503.4
  // Magnitude globale préservée (direct+radial = ancien total + pct% du total de base).
  assert.equal(Math.round((s.directTotal + s.radialTotal) * 10) / 10, Math.round((s0.directTotal + s0.radialTotal + 1026 * 0.6) * 10) / 10);
  // Avant fix : directTotal aurait absorbé TOUT le bonus (187+615.6=802.6) et radialTotal serait
  // resté à 839 pile (inchangé) — l'explosion (82% du dégât) ignorait totalement le choix du joueur.
  assert.notEqual(s.radialTotal, 839);
});

test('parseModEffects — mod de faction (« x1.55 Damage to Grineer ») : hors total de base, routé vers eff.faction (bonus additif), même faction additionne', () => {
  const one = parseModEffects('x1.55 Damage to Grineer');
  assert.deepEqual(one.faction, { Grineer: 0.55 }); // x1.55 → +0.55
  assert.equal(one.dmg, 0); // JAMAIS dans le total de base
  // Deux mods même faction (Primed Expel + Bane Grineer) : additif.
  const sum = sumEffects([parseModEffects('x1.55 Damage to Grineer'), parseModEffects('x1.3 Damage to Grineer')]);
  assert.ok(Math.abs(sum.faction.Grineer - 0.85) < 1e-9); // 0.55 + 0.3 (flottant)
});

test('computeWeaponStats — mod de faction : total de base INCHANGÉ, out.faction porte le multiplicateur (vérifié Nukor + Primed Expel Grineer vs Overframe ×1.55)', () => {
  const base = { kind: 'gun', dmg: { impact: 100 }, crit: 0, critMult: 1, status: 0.1, fireRate: 1, magazine: 10, reload: 1, multishot: 1 };
  const s = computeWeaponStats(base, sumEffects([parseModEffects('x1.55 Damage to Grineer')]));
  assert.equal(s.total, 100); // total de base intact (conditionnel à l'ennemi, comme l'arsenal en jeu)
  assert.deepEqual(s.faction, { Grineer: 1.55 }); // multiplicateur exposé à part
  assert.equal(Math.round(s.avgHit * s.faction.Grineer * 10) / 10, 155); // avgHit 100 × 1.55
  // Sans mod de faction : pas de champ faction.
  const s0 = computeWeaponStats(base, emptyEffects());
  assert.equal(s0.faction, undefined);
});

test('computeWeaponStats — bonus Valence : appliqué identiquement à s ET s0 dans bstatPanel (propriété d\'arme, pas un mod — pas de coloration)', () => {
  // buildStatsPanelHTML applique kuvaBonus aux deux côtés de la comparaison (cf. bstatPanel) :
  // ce test vérifie juste l'API publique n'exige pas kuvaBonus (repli null = comportement identique).
  const base = { kind: 'gun', dmg: { impact: 100 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 1, magazine: 10, reload: 1, multishot: 1 };
  const s1 = computeWeaponStats(base, emptyEffects());
  const s2 = computeWeaponStats(base, emptyEffects(), null);
  assert.equal(s1.total, s2.total);
});

test('computeWeaponStats — gunblade : mode Projectile a sa PROPRE table de dégâts/status mais partage crit/mods (Redeemer Prime)', () => {
  const base = {
    kind: 'melee', dmg: { impact: 21.2, slash: 148.4, puncture: 42.4 }, crit: 0.24, critMult: 2.2, status: 0.3, speed: 0.917, range: 2,
    ranged: { dmg: { blast: 80 }, status: 0.09, falloff: { start: 10, end: 30, reduction: 0.9375 } },
  };
  const s0 = computeWeaponStats(base, emptyEffects());
  assert.equal(s0.ranged.total, 80);
  assert.equal(s0.ranged.status, 9); // status PROPRE (9%), pas le 30% du combo mêlée
  assert.equal(s0.ranged.falloff.start, 10);
  assert.equal(s0.ranged.falloff.end, 30);
  // Melee Damage mod boost LES DEUX modes (même arme) : +165% sur 212 (combo) ET sur 80 (ranged).
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+165% Melee Damage')]));
  assert.equal(s.total, 561.8); // 212 × 2.65
  assert.equal(s.ranged.total, 212); // 80 × 2.65
  // Crit chance/mult PARTAGÉS avec le combo (même base.crit/critMult) : avgHit = total×(1+cc×(cd-1))
  const cc = 0.24, cd = 2.2;
  assert.equal(s.ranged.avgHit, Math.round(212 * (1 + cc * (cd - 1)) * 10) / 10);
});

test('computeWeaponStats — gunblade : multishot inné du tir (Redeemer Prime, 10 pellets — jamais dans WFCD, scrapé wiki à l\'enrich) manquait au calcul, avgHit/DPS 10× trop bas', () => {
  const base = {
    kind: 'melee', dmg: { impact: 21.2, slash: 148.4, puncture: 42.4 }, crit: 0.24, critMult: 2.2, status: 0.3, speed: 0.917, range: 2,
    ranged: { dmg: { blast: 80 }, status: 0.09, falloff: { start: 10, end: 30, reduction: 0.9375 }, multishot: 10, punchThrough: 1 },
  };
  const s = computeWeaponStats(base, emptyEffects());
  assert.equal(s.ranged.multishot, 10);
  assert.equal(s.ranged.punchThrough, 1);
  const cc = 0.24, cd = 2.2;
  assert.equal(s.ranged.avgHit, Math.round(80 * (1 + cc * (cd - 1)) * 10 * 10) / 10);
});

test('computeWeaponStats — mêlée SANS mode Projectile (arme normale) : pas de champ `ranged`', () => {
  const base = { kind: 'melee', dmg: { slash: 100 }, crit: 0.1, critMult: 2, status: 0.1, speed: 1, range: 2.5 };
  const s = computeWeaponStats(base, emptyEffects());
  assert.equal(s.ranged, undefined);
});

test('computeWeaponStats — glaive : mode Throw a sa PROPRE table de dégâts/crit/status + radiale (explosion), direct+radial comme un gun AoE (Glaive Prime)', () => {
  const base = {
    kind: 'melee', dmg: { impact: 24.6, slash: 114.8, puncture: 24.6 }, crit: 0.22, critMult: 2, status: 0.3, speed: 1.25, range: 1.25,
    throw: { dmg: { impact: 27, slash: 126, puncture: 27 }, crit: 0.24, critMult: 2.2, status: 0.32, radial: { blast: 592 }, radius: 4.8 },
  };
  const s0 = computeWeaponStats(base, emptyEffects());
  assert.equal(s0.throw.directTotal, 180); // 27+126+27
  assert.equal(s0.throw.radialTotal, 592);
  assert.equal(s0.throw.total, 772);
  assert.equal(s0.throw.critChance, 24); // PAS 22 (combo) — crit propre au Throw
  assert.equal(s0.throw.critMult, 2.2); // PAS 2.0 (combo)
  assert.equal(s0.throw.status, 32); // PAS 30 (combo)
  assert.equal(s0.throw.radius, 4.8);
  // Même mod de Dégâts mêlée boost direct ET radiale (même arme) :
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+165% Melee Damage')]));
  assert.equal(s.throw.directTotal, 477); // 180 × 2.65
  assert.equal(s.throw.radialTotal, 1568.8); // 592 × 2.65
});

test('computeWeaponStats — mêlée SANS mode Throw (arme normale) : pas de champ `throw`', () => {
  const base = { kind: 'melee', dmg: { slash: 100 }, crit: 0.1, critMult: 2, status: 0.1, speed: 1, range: 2.5 };
  const s = computeWeaponStats(base, emptyEffects());
  assert.equal(s.throw, undefined);
});

test('computeWeaponStats — glaive : mode Charged Throw distinct du Throw normal, PROPRE crit/status/base (12/13 glaives, Glaive Prime)', () => {
  const base = {
    kind: 'melee', dmg: { impact: 24.6, slash: 114.8, puncture: 24.6 }, crit: 0.22, critMult: 2, status: 0.3, speed: 1.25, range: 1.25,
    throw: { dmg: { impact: 27, slash: 126, puncture: 27 }, crit: 0.24, critMult: 2.2, status: 0.32, radial: { blast: 592 }, radius: 4.8 },
    throwCharged: { dmg: { impact: 54, slash: 252, puncture: 54 }, crit: 0.26, critMult: 2.4, status: 0.34, radial: { blast: 1184 }, radius: 4.8 },
  };
  const s0 = computeWeaponStats(base, emptyEffects());
  assert.equal(s0.throwCharged.directTotal, 360); // 2× le Throw normal en base, pas un simple facteur figé
  assert.equal(s0.throwCharged.radialTotal, 1184);
  assert.equal(s0.throwCharged.critChance, 26); // PAS 24 (Throw normal) ni 22 (combo)
  assert.equal(s0.throwCharged.critMult, 2.4);
  assert.equal(s0.throwCharged.status, 34);
  // Même mod de Dégâts mêlée boost direct ET radiale (même arme) :
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+165% Melee Damage')]));
  assert.equal(s.throwCharged.directTotal, 954); // 360 × 2.65
  assert.equal(s.throw.directTotal, 477); // le Throw normal boosté indépendamment, même mod
});

test('computeWeaponStats — Wolf Sledge (glaive SANS Charged Throw) : pas de champ `throwCharged`', () => {
  const base = {
    kind: 'melee', dmg: { impact: 30, slash: 60, puncture: 30 }, crit: 0.1, critMult: 2, status: 0.14, speed: 0.83, range: 2.5,
    throw: { dmg: { impact: 40, slash: 80, puncture: 40 }, crit: 0.1, critMult: 2, status: 0.14, radial: { blast: 200 }, radius: 4 },
  };
  const s = computeWeaponStats(base, emptyEffects());
  assert.ok(s.throw);
  assert.equal(s.throwCharged, undefined);
});

test('computeWeaponStats — altFire GÉNÉRIQUE : mode secondaire (Alt-Fire/Lock-On/Cannon…) a sa PROPRE table dmg/crit/status, mêmes mods d\'arme s\'appliquent (Corinth Air Burst)', () => {
  const base = {
    kind: 'gun', dmg: { impact: 25.2, slash: 27, puncture: 37.8 }, crit: 0.3, critMult: 2.8, status: 0.06, fireRate: 1.17, magazine: 10, reload: 2.3, multishot: 6,
    altFire: [{ name: 'Air Burst', dmg: { impact: 100 }, radial: { blast: 404 }, crit: 0.04, critMult: 1.6, status: 0.28 }],
  };
  const s0 = computeWeaponStats(base, emptyEffects());
  assert.equal(s0.altFire.length, 1);
  assert.equal(s0.altFire[0].name, 'Air Burst');
  assert.equal(s0.altFire[0].directTotal, 100);
  assert.equal(s0.altFire[0].radialTotal, 404);
  assert.equal(s0.altFire[0].critChance, 4); // PAS 30 (mode principal Buckshot) — crit propre au mode
  assert.equal(s0.altFire[0].critMult, 1.6);
  assert.equal(s0.altFire[0].status, 28);
  // Damage mod boost le mode principal ET le mode secondaire (même arme) :
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+165% Damage')]));
  assert.equal(s.altFire[0].directTotal, 265); // 100 × 2.65
  assert.equal(s.altFire[0].radialTotal, 1070.6); // 404 × 2.65
});

test('computeWeaponStats — arme SANS altFire (arme normale) : pas de champ `altFire`', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1 };
  const s = computeWeaponStats(base, emptyEffects());
  assert.equal(s.altFire, undefined);
});

test('computeWeaponStats — riven disposition passe telle quelle (non moddable)', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1, dispositionTier: 3, riven: 1.1 };
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+165% Damage')]));
  assert.equal(s.dispositionTier, 3);
  assert.equal(s.riven, 1.1);
});

test('buildStatsPanelHTML — ligne Riven disposition présente si riven connu, absente sinon', () => {
  const withRiven = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1, dispositionTier: 3, riven: 1.1 };
  assert.ok(buildStatsPanelHTML(withRiven, []).includes('Riven disposition'));
  const noRiven = { ...withRiven, dispositionTier: null, riven: null };
  assert.ok(!buildStatsPanelHTML(noRiven, []).includes('Riven disposition'));
});

test('buildStatsPanelHTML — arcane.description plié dans le calcul (même parseur que mod.max_stats)', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1 };
  const withArcane = buildStatsPanelHTML(
    base,
    [{ slot: 's1', mod: { max_stats: '+165% Damage' } }],
    [{ slot: 'a1', rank: 5, arcane: { description: '+90% Heat' } }],
  );
  // impact 10×2.65 + heat (10×2.65×0.9, le total de base sert de référence au bonus élémentaire).
  const s = computeWeaponStats(base, sumEffects([parseModEffects('+165% Damage'), parseModEffects('+90% Heat')]));
  assert.equal(s.total, 50.4);
  assert.ok(withArcane.includes('50.4'));
});

test('buildStatsPanelHTML — arcane conditionnelle (on-proc) ignorée sans toggle, comptée à pleins stacks avec', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1 };
  const arcaneSlots = [{ slot: 'a1', rank: 5, arcane: { description: 'On Weak Point Hit:\n+30% Status Chance for 10s. Stacks up to 10x.' } }];
  const html = buildStatsPanelHTML(base, [], arcaneSlots);
  assert.ok(html.includes('bstat-duo')); // conditionnel parsable → toggle affiché
  const base0 = sumEffects([parseModEffects(arcaneSlots[0].arcane.description)]);
  const baseCond = sumEffects([parseModEffects(arcaneSlots[0].arcane.description, true)]);
  assert.equal(base0.status, 0);
  assert.equal(Math.round(baseCond.status * 100) / 100, 3); // 30% × 10 stacks
});

test('parseModEffects — prose arcane « Gain +X% A and +Y% B » : deux clauses par ligne (Primary Crux)', () => {
  const desc = 'On Weak Point Hit: Gain +30% Status Chance and +6% Ammo Efficiency for 10s. Stacks up to 10x.';
  const eff = parseModEffects(desc, true);
  assert.equal(eff.status, 3); // 30% × 10 stacks (Ammo Efficiency non modélisée, ignorée sans casser le reste)
  assert.equal(parseModEffects(desc).status, 0); // conditionnel : rien sans le toggle
});

test('parseModEffects — « and » ne coupe PAS une clause sans nouveau signe (« Primary and Secondary weapons »)', () => {
  // Une seule clause (pas de coupe : « and » ne précède pas un +/-) ; ignorée par la correspondance
  // EXACTE de nom de stat (« Damage to Primary and Secondary weapons » ≠ « Damage »), même limite
  // que « Melee Damage on Heavy Attack » — pas une régression de la coupe en clauses.
  const eff = parseModEffects('+150% Damage to Primary and Secondary weapons for 30s', true);
  assert.equal(eff.dmg, 0);
});

test('modHasConditionals — vrai seulement si le conditionnel est PARSABLE', () => {
  assert.equal(modHasConditionals('+80% Multishot\nOn Kill:\n+30% Multishot for 20s. Stacks up to 5x.'), true);
  assert.equal(modHasConditionals('+165% Damage'), false); // Serration : rien de conditionnel
  assert.equal(modHasConditionals('Converts Secondary ammo pickups to 30% of Ammo Pick Up.'), false); // Vigilante Supplies : conditionnel non chiffré
  assert.equal(modHasConditionals(null), false);
});

test('buildStatsPanelHTML — duo + toggle seulement si un mod équipé a des conditionnels', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1 };
  const plain = buildStatsPanelHTML(base, [{ slot: 's1', mod: { max_stats: '+165% Damage' } }]);
  assert.ok(!plain.includes('bstat-duo'));
  const duo = buildStatsPanelHTML(base, [{ slot: 's1', mod: { max_stats: '+80% Multishot\nOn Kill:\n+30% Multishot for 20s. Stacks up to 5x.' } }]);
  assert.ok(duo.includes('bstat-duo'));
  assert.ok(duo.includes('data-cond="0"') && duo.includes('data-cond="1"'));
});

test('parseModEffects — « Squad receives » (Aura) s\'applique à soi (Steel Charge)', () => {
  assert.equal(parseModEffects('Squad receives +60% Melee Damage').dmg, 0.6);
});

test('parseModEffects — parenthèses retirées (Speed Trigger, True Steel)', () => {
  assert.equal(parseModEffects('+60% Fire Rate (x2 for Bows)').fireRate, 0.6);
  assert.equal(parseModEffects('+120% Critical Chance (x2 for Heavy Attacks)').critChance, 1.2);
});

test('parseModEffects — correspondance EXACTE : « Melee Damage on Heavy Attack » ne compte pas', () => {
  const eff = parseModEffects('+120% Melee Damage on Heavy Attack\n+60% Heavy Attack Wind Up Speed'); // Killing Blow
  assert.equal(eff.dmg, 0);
});

test('parseModEffects — éléments ordonnés + physiques + flats mêlée', () => {
  const heat = parseModEffects('+90% Heat'); // Hellfire
  assert.deepEqual(heat.elements, [{ el: 'heat', v: 0.9 }]);
  assert.equal(parseModEffects('+120% Slash').phys.slash, 1.2); // Buzz Kill
  assert.equal(parseModEffects('+3 Range').meleeRange, 3); // Primed Reach
  assert.equal(parseModEffects('+12s Combo Duration').comboDuration, 12); // Body Count
  assert.equal(parseModEffects(null).dmg, 0);
});

test('sumEffects — additif, ordre des éléments préservé', () => {
  const s = sumEffects([parseModEffects('+90% Cold'), parseModEffects('+90% Electricity'), parseModEffects('+165% Damage')]);
  assert.equal(s.dmg, 1.65);
  assert.deepEqual(s.elements.map((e) => e.el), ['cold', 'electricity']);
});

// ---------- Warframe ----------

// base_stats stocke la valeur RANG 30 (WFCD rang 0 + bonus plats +100/+100/+50 appliqués à la
// capture, cf. wfcdBaseStats) — les mods multiplient cette valeur (vérifié Overframe/HUD en jeu).
test('computeFrameStats — Excalibur + Vitality/Steel Fiber/Intensify (base = rang 30 : 370)', () => {
  const base = { kind: 'frame', health: 370, shield: 370, armor: 240, energy: 150, sprint: 1 };
  const eff = sumEffects([parseModEffects('+100% Health'), parseModEffects('+100% Armor'), parseModEffects('+30% Ability Strength')]);
  const s = computeFrameStats(base, eff);
  assert.equal(s.health, 740);
  assert.equal(s.armor, 480);
  assert.equal(s.strength, 130);
  assert.equal(s.duration, 100);
});

test('computeFrameStats — efficacité plafonnée à 175 %, % à 1 décimale (Transient Fortitude)', () => {
  const base = { kind: 'frame', health: 370, shield: 370, armor: 240, energy: 150, sprint: 1 };
  const eff = sumEffects([parseModEffects('+60% Ability Efficiency\n-60% Ability Duration'), parseModEffects('+30% Ability Efficiency')]);
  const s = computeFrameStats(base, eff);
  assert.equal(s.efficiency, 175); // 190 → cap
  assert.equal(s.duration, 40);
  // Demi-points réels : P.Continuity 55 + Narrow Minded 99 + Transient Fortitude -27.5 → 226.5 %
  const d = computeFrameStats(base, sumEffects([parseModEffects('+55% Ability Duration'), parseModEffects('+99% Ability Duration'), parseModEffects('+55% Ability Strength\n-27.5% Ability Duration')]));
  assert.equal(d.duration, 226.5);
});

test('computeFrameStats — health/shield/armor/energy TRONQUÉS, pas arrondis (Ash Prime + Primed Flow : 150×2.85=427.5 → 427 en jeu, pas 428)', () => {
  const base = { kind: 'frame', health: 555, shield: 465, armor: 185, energy: 150, sprint: 1 };
  const s = computeFrameStats(base, sumEffects([parseModEffects('+185% Energy Max')]));
  assert.equal(s.energy, 427);
});

test('computeFrameStats — EHP : vie×(1+armure/300) + bouclier×2 (DR innée bouclier 50 %, wiki Shield/Damage_Reduction : 555/465/185 → 1827)', () => {
  const base = { kind: 'frame', health: 555, shield: 465, armor: 185, energy: 150, sprint: 1.38 };
  const s = computeFrameStats(base, emptyEffects());
  assert.equal(s.ehp, 1827);
  assert.equal(s.dr, 38.1);
});

test('buildStatsPanelHTML — kind:companion (Kubrow/Kavat/Sentinelle) : Health/Shield/Armor/EHP seuls, jamais Energy/Sprint/Duration/Efficiency/Range/Strength ni sélecteur de cible', () => {
  const base = { kind: 'companion', health: 940, shield: 290, armor: 300 };
  const html = buildStatsPanelHTML(base, []);
  assert.ok(html.includes('data-kind="companion"'));
  assert.ok(html.includes('Health'));
  assert.ok(html.includes('940'));
  assert.ok(html.includes('Shield'));
  assert.ok(html.includes('Armor'));
  assert.ok(html.includes('Effective HP'));
  assert.ok(!html.includes('Energy'));
  assert.ok(!html.includes('Sprint'));
  assert.ok(!html.includes('Duration'));
  assert.ok(!html.includes('Efficiency'));
  assert.ok(!html.includes('Strength'));
  assert.ok(!html.includes('>Range<'));
  assert.ok(!html.includes('bstat-target')); // pas de sélecteur de cible DPS, un compagnon n'inflige rien lui-même
});

test('computeFrameStats — bonus plats (Archon Shards azur : Health/Shield/Armor/Max Energy) ajoutés APRÈS le %, jamais scalés par les mods (bug corrigé : shards non comptés)', () => {
  const base = { kind: 'frame', health: 370, shield: 370, armor: 240, energy: 150, sprint: 1 };
  const eff = sumEffects([parseModEffects('+100% Health'), parseModEffects('+100% Armor')]);
  eff.healthFlat = 150; eff.shieldFlat = 150; eff.armorFlat = 150; eff.energyFlat = 50;
  const s = computeFrameStats(base, eff);
  assert.equal(s.health, 740 + 150); // 370×2 + flat, PAS (370+150)×2
  assert.equal(s.shield, 370 + 150); // pas de mod % sur shield ici → flat seul
  assert.equal(s.armor, 480 + 150);
  assert.equal(s.energy, 150 + 50);
});

// ---------- Combinaison élémentaire ----------

test('combineDamage — deux éléments de mods se combinent dans l\'ordre des slots (Cold+Electricity → Magnetic)', () => {
  const rows = combineDamage({ impact: 10, puncture: 10, slash: 10 }, [{ el: 'cold', v: 0.9 }, { el: 'electricity', v: 0.9 }], 1, {});
  const mag = rows.find((r) => r.type === 'magnetic');
  assert.ok(mag);
  assert.deepEqual(mag.parts, ['cold', 'electricity']);
  assert.equal(Math.round(mag.dmg), 54); // 2 × (30 × 0.9)
});

test('combineDamage — l\'élément inné rejoint la file en dernier (mod Cold + inné Heat → Blast)', () => {
  const rows = combineDamage({ impact: 10, heat: 20 }, [{ el: 'cold', v: 0.9 }], 1, {});
  const blast = rows.find((r) => r.type === 'blast');
  assert.ok(blast);
  assert.equal(Math.round(blast.dmg), 47); // 30×0.9 (cold) + 20 (heat inné)
  assert.ok(!rows.find((r) => r.type === 'heat' || r.type === 'cold'));
});

test('combineDamage — même élément fusionné, pas dupliqué (2× Heat = un seul Heat)', () => {
  const rows = combineDamage({ impact: 10 }, [{ el: 'heat', v: 0.9 }, { el: 'heat', v: 0.6 }], 1, {});
  const heats = rows.filter((r) => r.type === 'heat');
  assert.equal(heats.length, 1);
  assert.equal(Math.round(heats[0].dmg), 15);
});

test('combineDamage — élément combiné (mod Radiation, inné Blast) jamais recombiné', () => {
  const rows = combineDamage({ impact: 10, blast: 5 }, [{ el: 'radiation', v: 0.9 }, { el: 'heat', v: 0.9 }], 1, {});
  assert.ok(rows.find((r) => r.type === 'radiation'));
  assert.ok(rows.find((r) => r.type === 'blast'));
  assert.ok(rows.find((r) => r.type === 'heat')); // solitaire : reste simple
});

test('combineDamage — mods physiques ne multiplient QUE leur composante', () => {
  const rows = combineDamage({ impact: 10, slash: 20 }, [], 1.65 + 1, { slash: 1.2 }); // Serration+Buzz Kill
  const sl = rows.find((r) => r.type === 'slash');
  const im = rows.find((r) => r.type === 'impact');
  assert.equal(Math.round(sl.dmg), Math.round(20 * 2.65 * 2.2));
  assert.equal(Math.round(im.dmg), Math.round(10 * 2.65));
});

// ---------- Arme ----------

test('computeWeaponStats — Braton moddé (Serration + Split Chamber + Point Strike)', () => {
  const base = {
    kind: 'gun', dmg: { impact: 7.92, puncture: 8.16, slash: 7.92 },
    crit: 0.12, critMult: 1.6, status: 0.06, fireRate: 8.75, magazine: 45, reload: 2, multishot: 1,
  };
  const eff = sumEffects([parseModEffects('+165% Damage'), parseModEffects('+90% Multishot'), parseModEffects('+150% Critical Chance')]);
  const s = computeWeaponStats(base, eff);
  assert.equal(s.total, 63.6); // 24 × 2.65
  assert.equal(s.multishot, 1.9);
  assert.equal(s.critChance, 30); // 12 × 2.5
  assert.equal(s.critMult, 1.6);
  // Coup moyen ×multishot (parité Overframe — tous les projectiles d'un tir) :
  // 63.6 × (1 + 0.3×0.6) × 1.9 = 142.59 ; burst = ×8.75 (multishot déjà dedans)
  assert.equal(s.avgHit, 142.6);
  assert.equal(Math.round(s.burst), 1248);
  assert.ok(s.sustained < s.burst);
});

test('computeWeaponStats — magazine arrondi, reload divisé (Fast Hands)', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 10, magazine: 45, reload: 2, multishot: 1 };
  const eff = sumEffects([parseModEffects('+30% Magazine Capacity'), parseModEffects('+30% Reload Speed')]);
  const s = computeWeaponStats(base, eff);
  assert.equal(s.magazine, 59); // round(58.5)
  assert.equal(s.reload, 1.54); // 2/1.3
});

test('computeWeaponStats — mêlée : vitesse, portée flat, slide/heavy suivent le multiplicateur global', () => {
  const base = { kind: 'melee', dmg: { impact: 18, puncture: 84, slash: 18 }, crit: 0.05, critMult: 1.5, status: 0.16, speed: 0.83, range: 2.5, slide: 120, heavy: 600, combo: 5 };
  const eff = sumEffects([parseModEffects('+120% Melee Damage'), parseModEffects('+30% Attack Speed'), parseModEffects('+3 Range')]);
  const s = computeWeaponStats(base, eff);
  assert.equal(s.total, 264); // 120 × 2.2
  assert.equal(s.fireRate, 1.08); // 0.83 × 1.3
  assert.equal(s.range, 5.5);
  assert.equal(s.slide, 264); // 120 × 2.2
  assert.equal(s.heavy, 1320);
  assert.equal(s.magazine, undefined);
});

// ---------- Statuts infligés par les aptitudes (Warframe) ----------

test('abilityStatuses — balise couleur DE = signal autorité (Saryn)', () => {
  const out = abilityStatuses([
    { name: 'Spores', description: 'Inflict a target with a pox of <DT_CORROSIVE_COLOR>Corrosive spores.' },
    { name: 'Miasma', description: 'Release a poisonous miasma that deals <DT_VIRAL_COLOR>Viral Damage.' },
  ]);
  const map = Object.fromEntries(out.map((x) => [x.status, x.sources]));
  assert.deepEqual(map.corrosive, ['Spores']);
  assert.deepEqual(map.viral, ['Miasma']);
});

test('abilityStatuses — prose détecte les iconiques sans balise (Ember heat, Frost cold)', () => {
  assert.deepEqual(abilityStatuses([{ name: 'Fireball', description: 'Release a fiery projectile that ignites enemies on contact.' }]), [{ status: 'heat', sources: ['Fireball'] }]);
  assert.deepEqual(abilityStatuses([{ name: 'Freeze', description: 'A frigid energy blast that freezes targets in their tracks.' }]), [{ status: 'cold', sources: ['Freeze'] }]);
});

test('abilityStatuses — prose conservatrice : pas de faux positif « shockwave » (Banshee)', () => {
  assert.deepEqual(abilityStatuses([{ name: 'Sonic Boom', description: 'Banshee emits a sonic shockwave that pushes targets in range.' }]), []);
});

test('abilityStatuses — ÉNUMÉRATION de types (Citrine Prismatic Gem) : chaque type listé compte, pas seulement ceux collés au mot Status', () => {
  // Signalé : Heat/Cold ratés (hors fenêtre de 18 caractères du signal générique) — les triggers
  // des mods Archon Vitality (Heat) et Archon Flow (Cold) passaient pour non couverts sur Citrine.
  const out = abilityStatuses([{ name: 'Prismatic Gem', description: 'Deploy a gem that shoots prismatic beams. Its beams inflict Heat, Cold, Toxin, and Electricity Status Effects.' }]);
  assert.deepEqual(out.map((x) => x.status), ['heat', 'cold', 'electricity', 'toxin']); // ordre canonique
  // Énumération à « or » aussi ; un type seul reste soumis à la fenêtre stricte (pas de régression).
  const or2 = abilityStatuses([{ name: 'Ward', description: 'Grants a chance to inflict Impact or Puncture Status on hit.' }]);
  assert.deepEqual(or2.map((x) => x.status), ['impact', 'puncture']);
});

test('abilityStatuses — une aptitude peut infliger plusieurs statuts, ordre canonique', () => {
  const out = abilityStatuses([{ name: 'Multi', description: 'Deals <DT_VIRAL_COLOR>Viral and ignites for <DT_FIRE_COLOR>heat.' }]);
  assert.deepEqual(out.map((x) => x.status), ['heat', 'viral']); // heat avant viral (STATUS_ORDER)
});

test('abilityStatuses — entrée vide / sans description → []', () => {
  assert.deepEqual(abilityStatuses(null), []);
  assert.deepEqual(abilityStatuses([{ name: 'X' }]), []);
});

test('modStatuses — précepte de compagnon qui inflige un statut (Viral Quills, Arc Coil)', () => {
  const out = modStatuses([
    { mod: { name: 'Viral Quills', max_stats: 'Launches 6 quills at enemies within 20m, each dealing 60 Viral Damage with 40% Status Chance.' } },
    { mod: { name: 'Arc Coil', max_stats: 'Sentinel will zap up to 7 enemies within 10m, dealing 100 Electricity Damage with a 10% Status Chance.' } },
  ]);
  const map = Object.fromEntries(out.map((x) => [x.status, x.sources]));
  assert.deepEqual(map.viral, ['Viral Quills']);
  assert.deepEqual(map.electricity, ['Arc Coil']);
});

test('modStatuses — augment de Warframe qui ajoute un statut (Nova Neutron Star)', () => {
  assert.deepEqual(modStatuses([{ mod: { name: 'Neutron Star', max_stats: 'Null Star Augment: Particles deal 240 Heat Damage with guaranteed Status effect in 8m.' } }]),
    [{ status: 'heat', sources: ['Neutron Star'] }]);
});

test('modStatuses — mod de bête élément+statut (Venom Teeth Toxin)', () => {
  assert.deepEqual(modStatuses([{ mod: { name: 'Venom Teeth', max_stats: '+60% Toxin\n+60% Status Chance' } }]),
    [{ status: 'toxin', sources: ['Venom Teeth'] }]);
});

test('modStatuses — pas de faux positif : survie, « Blast » verbe, résistance/parkour élémentaire', () => {
  // Ces mods de Warframe/compagnon mentionnent un type SANS l'infliger — le générique-seul (pas de
  // prose nue) doit tous les écarter (cf. detectStatuses useProse=false).
  assert.deepEqual(modStatuses([
    { mod: { name: 'Link Health', max_stats: '+220% Health' } },
    { mod: { name: 'Molecular Conversion', max_stats: 'Blast enemies within 10m, converting 200 Damage into Shields for the Warframe.' } },
    { mod: { name: 'Antitoxin', max_stats: '+45% Toxin Resistance' } },
    { mod: { name: 'Lightning Rod', max_stats: '+60% Electricity Resistance' } },
    { mod: { name: 'Toxic Flight', max_stats: '+24.2% to Parkour Velocity\n+275% Toxin on Bullet Jump' } },
    { mod: { name: 'Provoked', max_stats: '+110% Damage during Bleedout' } },
  ]), []);
});

test('modStatuses — slot vide / sans max_stats → ignoré', () => {
  assert.deepEqual(modStatuses([{ slot: 's1' }, { mod: { name: 'X' } }, null]), []);
});

test('modWeaponBuffs — augment qui imbibe les ARMES (Fireball Frenzy, Shock Trooper, Venom Dose)', () => {
  const out = modWeaponBuffs([
    { mod: { name: 'Fireball Frenzy', max_stats: 'Fireball Augment: Hold to cast will grant all allies within 15m an additional 100% Heat Damage to their attacks for 40s.' } },
    { mod: { name: 'Shock Trooper', max_stats: 'Shock Augment: Hold to cast will grant all allies within 15m an additional 100% Electricity Damage to their attacks for 40s.' } },
    { mod: { name: 'Venom Dose', max_stats: 'Spores Augment: Hold to cast will grant all allies within 15m an additional 100% Corrosive Damage to their attacks for 40s.' } },
  ]);
  const map = Object.fromEntries(out.map((x) => [x.status, x.sources]));
  assert.deepEqual(map.heat, ['Fireball Frenzy']);
  assert.deepEqual(map.electricity, ['Shock Trooper']);
  assert.deepEqual(map.corrosive, ['Venom Dose']);
});

test('modWeaponBuffs — un mod qui inflige LUI-MÊME (Neutron Star, sans cible d\'arme) n\'est PAS un buff d\'arme', () => {
  const slots = [{ mod: { name: 'Neutron Star', max_stats: 'Null Star Augment: Particles deal 240 Heat Damage with guaranteed Status effect in 8m.' } }];
  assert.deepEqual(modWeaponBuffs(slots), []);
  assert.deepEqual(modStatuses(slots), [{ status: 'heat', sources: ['Neutron Star'] }]); // reste en mod status
});

test('modStatuses — un buff d\'arme n\'est PAS dupliqué en mod status (Fireball Frenzy → weapon buff seul)', () => {
  const slots = [{ mod: { name: 'Fireball Frenzy', max_stats: 'Fireball Augment: grant all allies an additional 100% Heat Damage to their attacks.' } }];
  assert.deepEqual(modWeaponBuffs(slots), [{ status: 'heat', sources: ['Fireball Frenzy'] }]);
  assert.deepEqual(modStatuses(slots), []); // écarté ici (routé vers weapon buffs)
});

test('weaponStatusBuffs — buff d\'arme réel (Toxic Lash, Electric Shield, Silken Stride)', () => {
  assert.deepEqual(weaponStatusBuffs([
    { name: 'Toxic Lash', description: 'While active, attacks deal additional <DT_POISON_COLOR>Toxin Damage; doubled for Melee Strikes.' },
  ]), [{ status: 'toxin', sources: ['Toxic Lash'] }]);
  assert.deepEqual(weaponStatusBuffs([
    { name: 'Electric Shield', description: 'Volt deploys an electric shield that adds <DT_ELECTRICITY_COLOR>Electricity Damage to projectiles.' },
  ]), [{ status: 'electricity', sources: ['Electric Shield'] }]);
  assert.deepEqual(weaponStatusBuffs([
    { name: 'Silken Stride', description: 'Ranged Weapons are imbued with <DT_POISON_COLOR>Toxin Damage.' },
  ]), [{ status: 'toxin', sources: ['Silken Stride'] }]);
});

test('weaponStatusBuffs — conservateur : ni Spores/Miasma (statut propre) ni buff de dégât nu', () => {
  // Aptitude qui inflige un statut MAIS ne touche pas tes armes → pas listée ici.
  assert.deepEqual(weaponStatusBuffs([{ name: 'Spores', description: 'Inflict a target with <DT_CORROSIVE_COLOR>Corrosive spores.' }]), []);
  // « increased damage » / « Weapon Damage » = pas un type élémentaire → ignoré (Roar, Vex Armor).
  assert.deepEqual(weaponStatusBuffs([{ name: 'Roar', description: 'Grants all nearby Warframes increased damage for a short duration.' }]), []);
  assert.deepEqual(weaponStatusBuffs([{ name: 'Vex Armor', description: 'He increases squad Weapon Damage when he loses Health.' }]), []);
});

test('buildStatsPanelHTML — section statuts rendue pour une frame, échappe « & »', () => {
  const base = { kind: 'frame', health: 100, shield: 100, armor: 100, energy: 100, sprint: 1 };
  const html = buildStatsPanelHTML(base, [], [], null, [{ name: 'Mend & Maim', description: 'Deals <DT_SLASH_COLOR>Slash.' }]);
  assert.match(html, /Ability status effects/);
  assert.match(html, /Mend &amp; Maim/);
  assert.match(html, /el-slash/);
});

test('buildStatsPanelHTML — shardEff (Archon Shards) plié dans le Health affiché (bug corrigé : shards non comptés)', () => {
  const base = { kind: 'frame', health: 100, shield: 100, armor: 100, energy: 100, sprint: 1 };
  const without = buildStatsPanelHTML(base, [], [], null, null, [], null, null);
  assert.match(without, />100</);
  const shardEff = { ...emptyEffects(), healthFlat: 150 };
  const withShard = buildStatsPanelHTML(base, [], [], null, null, [], null, shardEff);
  assert.match(withShard, />250</); // 100 + 150 flat, sans mod % ici
});

test('buildStatsPanelHTML — bonus de set Umbra : multiplie la valeur PROPRE de chaque mod Umbral (30/80% Fiber&Vitality, 25/75% Intensify — vérifié wiki.warframe.com/w/Umbral_Set), pas un bonus générique séparé', () => {
  const base = { kind: 'frame', health: 100, shield: 100, armor: 100, energy: 100, sprint: 1 };
  const fiber = { id: 1, name: 'Umbral Fiber', set_uid: 'umbra', set_name: 'Umbra', set_count: 3, set_bonus: ['Enhance mods in this set.', 'Enhance mods in this set.', 'Enhance mods in this set.'], max_stats: '+100% Armor', fusion_limit: 10 };
  const vitality = { id: 2, name: 'Umbral Vitality', set_uid: 'umbra', set_name: 'Umbra', set_count: 3, set_bonus: fiber.set_bonus, max_stats: '+100% Health', fusion_limit: 10 };
  const intensify = { id: 3, name: 'Umbral Intensify', set_uid: 'umbra', set_name: 'Umbra', set_count: 3, set_bonus: fiber.set_bonus, max_stats: '+44% Ability Strength', fusion_limit: 10 };
  // 1 seule pièce Umbra équipée : AUCUN multiplicateur (bug corrigé : avant, rien n'était compté
  // du tout, même la valeur nue du mod — donc ce cas seul ne distinguait pas la régression).
  const one = buildStatsPanelHTML(base, [{ slot: 's1', mod: fiber, rank: null }], []);
  assert.match(one, />200</); // armor 100×(1+1.0), sans bonus de set
  // 2 pièces (Fiber + Vitality) : +30% sur la valeur PROPRE de CHAQUE mod → armor 1.0×1.30=1.30,
  // health 1.0×1.30=1.30. floor(100×2.30)=230 pour les deux.
  const two = buildStatsPanelHTML(base, [{ slot: 's1', mod: fiber, rank: null }, { slot: 's2', mod: vitality, rank: null }], []);
  assert.match(two, />230</);
  assert.equal((two.match(/>230</g) || []).length, 2); // armor ET health
  // 3 pièces : Fiber/Vitality → +80% (1.0×1.8=1.8 → floor(100×2.8)=280) ; Intensify → +75%
  // (0.44×1.75=0.77 → strength affiché en % : round1(100×1.77)=177), taux DIFFÉRENT vérifié.
  const three = buildStatsPanelHTML(base, [{ slot: 's1', mod: fiber, rank: null }, { slot: 's2', mod: vitality, rank: null }, { slot: 's3', mod: intensify, rank: null }], []);
  assert.match(three, />280</);
  assert.equal((three.match(/>280</g) || []).length, 2);
  assert.match(three, />177%</);
});

test('buildStatsPanelHTML — bonus de set générique (Augur, texte non modélisé) : plié sans crasher, aucun champ connu → aucun effet (statu quo honnête)', () => {
  const base = { kind: 'frame', health: 100, shield: 100, armor: 100, energy: 100, sprint: 1 };
  const augur = (n) => ({ id: n, name: `Augur ${n}`, set_uid: 'augur', set_name: 'Augur', set_count: 4, set_bonus: ['a', '40% Energy spent on abilities is converted to Shields.', 'b', 'c'], max_stats: '+55% Ability Strength', fusion_limit: 10 });
  const html = buildStatsPanelHTML(base, [{ slot: 's1', mod: augur(1), rank: null }, { slot: 's2', mod: augur(2), rank: null }], []);
  // 2× +55% Ability Strength (les mods eux-mêmes) = 210%, AUCUN bonus de set ajouté par-dessus
  // (texte « Energy spent… converted to Shields » non reconnu par parseModEffects).
  assert.match(html, />210%</);
});

test('abilityStatuses — signal générique « Type + Status/Damage » (Oraxia toxin, Atlas slash)', () => {
  assert.deepEqual(abilityStatuses([{ name: "Widow's Brood", description: 'launches darts that applies <DT_POISON_COLOR> Toxin Status Effect.' }]), [{ status: 'toxin', sources: ["Widow's Brood"] }]);
  // Atlas Tectonics : « area-of-effect Slash » suivi de rien ne suffit PAS, mais « Slash Status » oui.
  assert.deepEqual(abilityStatuses([{ name: 'Polarize', description: 'Nearby Shards cut enemies, inflicting Slash Status Effect.' }]), [{ status: 'slash', sources: ['Polarize'] }]);
});

test('abilityStatuses — Tau (balise SENTIENT + « Tau Status ») détecté (Caliban)', () => {
  assert.deepEqual(abilityStatuses([{ name: 'Razor Gyre', description: 'enemies are inflicted with <DT_SENTIENT_COLOR>Tau Status Effect.' }]), [{ status: 'tau', sources: ['Razor Gyre'] }]);
});

test('abilityStatuses — générique n\'invente pas sur un verbe (« Blast enemies » sans mot-clé)', () => {
  assert.deepEqual(abilityStatuses([{ name: 'Desiccation', description: 'Blast enemies with a wave of cursed sand that blinds them.' }]), []);
});

// ---------- Cible : faction + couche de défense ----------

test('targetMultiplier — vulnérabilité/résistance/neutre de faction (×1.5 / ×0.5 / ×1)', () => {
  assert.equal(targetMultiplier('corrosive', 'Grineer'), 1.5); // Grineer vulnérable Corrosive
  assert.equal(targetMultiplier('impact', 'Grineer'), 1.5);
  assert.equal(targetMultiplier('radiation', 'Corrupted'), 0.5); // Corrupted résistant Radiation
  assert.equal(targetMultiplier('heat', 'Grineer'), 1); // neutre
  assert.equal(targetMultiplier('viral', ''), 1); // « Any » faction → neutre
});

test('targetRatio — reponderation par type vs faction (corrosive+heat vs Grineer)', () => {
  const rows = [{ type: 'corrosive', dmg: 100 }, { type: 'heat', dmg: 100 }];
  // corrosive ×1.5 + heat ×1 → 250/200 = 1.25
  assert.equal(targetRatio(rows, 'Grineer'), 1.25);
  // Sentient : corrosive ×0.5 + heat ×1 → 150/200 = 0.75
  assert.equal(targetRatio(rows, 'Sentient'), 0.75);
  // « Any » faction = identité ; total nul = 1
  assert.equal(targetRatio(rows, ''), 1);
  assert.equal(targetRatio([], 'Grineer'), 1);
});

test('statusAmp — debuff GLOBAL selon les statuts du build vs la couche', () => {
  // Viral présent + couche Health → tout le dégât vs vie ×2 (proc Viral = +100% aux dégâts de vie).
  assert.equal(statusAmp(['impact', 'viral'], 'Health'), 2);
  // Magnetic présent + Shields/Overguard → ×2.
  assert.equal(statusAmp(['magnetic'], 'Shields'), 2);
  assert.equal(statusAmp(['magnetic'], 'Overguard'), 2);
  // Statut absent, ou couche sans ampli chiffrable (Armor = strip = badge seul) → 1.
  assert.equal(statusAmp(['impact'], 'Health'), 1);
  assert.equal(statusAmp(['corrosive'], 'Armor'), 1);
  assert.equal(statusAmp(['viral'], ''), 1);
});

test('targetStatusBadges — debuff global chiffré + strip/bypass filtrés aux types présents', () => {
  // Armor : corrosive présent → « strips armor » ; slash absent → pas de badge slash.
  assert.deepEqual(targetStatusBadges(['corrosive', 'heat'], 'Grineer', 'Armor'),
    [{ type: 'corrosive', note: 'strips armor' }, { type: 'heat', note: 'strips armor' }]);
  // Shields : toxin présent → « bypasses shields ».
  assert.deepEqual(targetStatusBadges(['toxin'], 'Corpus', 'Shields'), [{ type: 'toxin', note: 'bypasses shields' }]);
  // Health + viral présent → debuff global chiffré « ×2 to health ».
  assert.deepEqual(targetStatusBadges(['viral'], 'Corrupted', 'Health'), [{ type: 'viral', note: '×2 to health' }]);
  // Aucune couche → aucun badge.
  assert.deepEqual(targetStatusBadges(['corrosive'], 'Grineer', ''), []);
});

// Rang de mod éditable dans le build creator : l'effet lu doit être celui du rang ÉQUIPÉ, pas le
// rang max (cf. `mod.level_stats`, colonne capturée à l'enrich = tous les paliers WFCD).
test('modEffectText — palier du rang équipé, repli max_stats', () => {
  const serration = {
    max_stats: '+165% Damage',
    level_stats: ['+15% Damage', '+30% Damage', '+45% Damage', '+60% Damage', '+75% Damage',
      '+90% Damage', '+105% Damage', '+120% Damage', '+135% Damage', '+150% Damage', '+165% Damage'],
  };
  assert.equal(modEffectText(serration, 0), '+15% Damage');
  assert.equal(modEffectText(serration, 5), '+90% Damage');
  assert.equal(modEffectText(serration, 10), '+165% Damage');
  // Rang hors bornes → clampé (le serveur clampe déjà, garde-fou côté rendu).
  assert.equal(modEffectText(serration, 99), '+165% Damage');
  assert.equal(modEffectText(serration, -3), '+15% Damage');
  // Rang absent (vues sans état de rack) → rang max.
  assert.equal(modEffectText(serration), '+165% Damage');
  // Base non ré-enrichie (level_stats NULL/[] — safeJsonArr renvoie []) → repli silencieux sur
  // max_stats : comportement d'avant la feature, jamais un crash ni un texte vide.
  assert.equal(modEffectText({ max_stats: '+165% Damage', level_stats: [] }, 3), '+165% Damage');
  assert.equal(modEffectText({ max_stats: '+165% Damage' }, 3), '+165% Damage');
  assert.equal(modEffectText(null, 0), null);
});

// Piège vérifié sur données réelles : WFCD liste parfois des paliers AU-DELÀ du rang max réel du
// mod (levelStats plus long que fusion_limit+1). Le plafond est `fusion_limit`, pas la longueur du
// tableau — sinon « rang absent » renvoie un palier qui n'existe pas en jeu.
test('modEffectText — plafonné par fusion_limit, pas par la longueur de level_stats', () => {
  // Intensify : max rang 5 = +30% (cf. max_stats), mais WFCD a listé jusqu'à +55%.
  const intensify = {
    max_stats: '+30% Ability Strength', fusion_limit: 5,
    level_stats: Array.from({ length: 11 }, (_, r) => `+${5 * (r + 1)}% Ability Strength`),
  };
  assert.equal(modEffectText(intensify, 5), '+30% Ability Strength');
  assert.equal(modEffectText(intensify), '+30% Ability Strength');   // rang absent → rang max RÉEL
  assert.equal(modEffectText(intensify, 10), '+30% Ability Strength'); // rang fantôme → clampé au max
  // fusion_limit absent (base non ré-enrichie) → dernier palier, faute de mieux.
  assert.equal(modEffectText({ ...intensify, fusion_limit: undefined }), '+55% Ability Strength');
});

// Le readout de stats suit le rang : un Serration à mi-rang ne doit pas compter son +165%.
test('buildStatsPanelHTML — un mod sous-rangé compte son effet au rang équipé', () => {
  const base = { kind: 'gun', dmg: { impact: 100 }, cc: 0, cd: 2, fireRate: 1, magazineSize: 10, reload: 1, multishot: 1 };
  const mk = (rank) => [{
    slot: 's1', rank, polarity: null,
    mod: { name: 'Serration', base_drain: 4, fusion_limit: 10, max_stats: '+165% Damage',
      level_stats: Array.from({ length: 11 }, (_, r) => `+${15 * (r + 1)}% Damage`) },
  }];
  // Rang 10 → 100 × 2.65 = 265 ; rang 5 → 100 × 1.90 = 190 (et non 265).
  assert.match(buildStatsPanelHTML(base, mk(10), []), />265</);
  assert.match(buildStatsPanelHTML(base, mk(5), []), />190</);
});

// ---------- Siphon de stat compagnon (Hunter Synergy / Mecha Overdrive, 2026-09-05) ----------
test('parseCompanionSiphon — reconnaît les 2 mods réels vérifiés wiki, ignore le reste', () => {
  assert.deepEqual(parseCompanionSiphon('+30% Primary Weapon Critical Chance added to Companion'),
    [{ cls: 'primary', stat: 'critChance', frac: 0.30 }]);
  // Mecha Overdrive : 2ᵉ ligne locale (Status Duration) n'est PAS un siphon, ignorée sans planter.
  assert.deepEqual(parseCompanionSiphon('+60% Primary Weapon Status Chance added to Companion\n+90% Status Duration'),
    [{ cls: 'primary', stat: 'status', frac: 0.60 }]);
  assert.deepEqual(parseCompanionSiphon('+165% Damage'), []);
  assert.deepEqual(parseCompanionSiphon(''), []);
  assert.deepEqual(parseCompanionSiphon(null), []);
  // Insensible à la casse (texte déjà en cache mixte selon la source).
  assert.deepEqual(parseCompanionSiphon('+30% primary weapon critical chance added to companion'),
    [{ cls: 'primary', stat: 'critChance', frac: 0.30 }]);
});

// Bug réel corrigé (2026-09-05, re-signalé « la moindre exception doit être calculée ET affichée ») :
// une clause de siphon compagnon parsée LOCALEMENT (sans crossClass, cf. panneau de la Claws elle-
// même) ne matchait AUCUN champ modélisé et retombait dans `eff.unmodeled` avec le chiffre BRUT du
// mod (+30%) — un 2ᵉ chiffre qui ne correspond à RIEN de calculé (le vrai montant appliqué dépend
// du stat FINAL d'une autre arme du loadout, résolu à part). applyLine doit reconnaître le motif et
// le SUPPRIMER de la liste générique, sans rien calculer localement (le calcul réel reste externe).
test('parseModEffects (local, sans crossClass) — clause de siphon compagnon EXCLUE de `unmodeled`', () => {
  const rage = parseModEffects('+30% Primary Weapon Critical Chance added to Companion', true);
  assert.deepEqual(rage.unmodeled, []);
  assert.equal(rage.critChanceFlat, 0); // rien calculé ici — a besoin du loadout, cf. loCompanionSiphonEff
  // Mecha Overdrive : la ligne de siphon est exclue, mais la 2ᵉ ligne (Status Duration, un VRAI
  // effet non-siphon non modélisé) continue d'apparaître normalement dans `unmodeled`.
  const overdrive = parseModEffects('+60% Primary Weapon Status Chance added to Companion\n+90% Status Duration', true);
  assert.deepEqual(overdrive.unmodeled, [{ stat: 'Status Duration', val: 90, unit: '%', cond: false }]);
});

// 3ᵉ connexion cross-item réelle trouvée en cherchant d'autres cas de la famille Amalgam Furax/
// Hunter Synergy (2026-09-06, demandé « d'autres exemples de connexions manquantes ? ») : Link
// Fiber/Redirection/Vitality (Companion Mod) siphonnent un % du stat FINAL de la WARFRAME (pas
// une arme) vers le stat propre du compagnon — même famille que parseCompanionSiphon, texte
// différent (« Increase X by +N% of Warframe's Y », le signe suit un préfixe « Increase…by »,
// pas en tête de clause comme un mod normal).
test('parseFrameStatSiphon — reconnaît les 3 mods réels (Health/Shield/Armor), ignore le reste', () => {
  assert.deepEqual(parseFrameStatSiphon("Increase Max Armor by +125% of Warframe's Armor"),
    [{ stat: 'armor', frac: 1.25 }]);
  assert.deepEqual(parseFrameStatSiphon("Increase Shield by +125% of Warframe's Max Shield"),
    [{ stat: 'shield', frac: 1.25 }]);
  assert.deepEqual(parseFrameStatSiphon("Increase Health by +125% of Warframe's Max Health"),
    [{ stat: 'health', frac: 1.25 }]);
  assert.deepEqual(parseFrameStatSiphon('+165% Damage'), []);
  assert.deepEqual(parseFrameStatSiphon(''), []);
  assert.deepEqual(parseFrameStatSiphon(null), []);
  // Insensible à la casse.
  assert.deepEqual(parseFrameStatSiphon("increase max armor by +125% of warframe's armor"),
    [{ stat: 'armor', frac: 1.25 }]);
});

// Le signe suit « Increase X by » (pas en tête de clause) : le mécanisme générique de troncature
// « prose de passif » (cf. plus haut, tronque au 1er signe rencontré) couperait « Increase Max
// Armor by » et laisserait « +125% of Warframe's Armor » — toujours pas un champ modélisé, mais
// PERDU AVANT que le garde-fou dédié n'ait la moindre chance de le reconnaître (bug réel trouvé en
// implémentant, pas dans le catalogue : le garde-fou doit passer AVANT la troncature générique,
// comme wielded-by).
test('parseModEffects (local, sans crossClass) — clause de siphon Warframe→compagnon EXCLUE de `unmodeled`', () => {
  const fiber = parseModEffects("Increase Max Armor by +125% of Warframe's Armor", true);
  assert.deepEqual(fiber.unmodeled, []);
  assert.equal(fiber.armorFlat, 0); // rien calculé ici — a besoin du loadout, cf. loFrameSiphonEff
});

// Bug réel corrigé (2026-09-05, re-signalé « la moindre exception doit être calculée ET affichée »,
// trouvé en re-vérifiant systématiquement toute AUTRE collision du même type) : le texte combiné
// d'un riven équipé (`rivenModText`, injecté tel quel comme `max_stats` de son pseudo-mod) traverse
// le MÊME `parseModEffects` que tout mod normal — ses stats non absorbées (Punch Through, Zoom,
// Recoil…) atterrissaient donc DANS `eff.unmodeled` EN PLUS de la section dédiée déjà existante
// (« Riven — other stats », plus précise/normalisée par tag), affichant la même stat DEUX FOIS.
test('parseModEffects (opts.skipUnmodeled) — un riven ne remplit jamais `unmodeled` (section dédiée séparée)', () => {
  const withFlag = parseModEffects('+2.5 Punch Through', true, { skipUnmodeled: true });
  assert.deepEqual(withFlag.unmodeled, []);
  // Sans le flag (mod normal, pas un riven) : comportement inchangé, toujours capté.
  const withoutFlag = parseModEffects('+2.5 Punch Through', true);
  assert.deepEqual(withoutFlag.unmodeled, [{ stat: 'Punch Through', val: 2.5, unit: '', cond: false }]);
});

test('buildStatsPanelHTML — un riven équipé n\'affiche sa stat non absorbée QU\'une fois (Riven — other stats, jamais aussi Other effects)', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.2, critMult: 2, status: 0.1, fireRate: 5 };
  const rivenMod = { name: 'Test Riven', isRiven: true, rivenType: 'Rifle', max_stats: '+2.5 Punch Through', level_stats: null };
  const rivenRows = [{ label: 'Punch Through', val: '+2.5', curse: false }];
  const html = buildStatsPanelHTML(base, [{ slot: 's1', rank: 0, mod: rivenMod }], [], null, null, [], null, null, rivenRows);
  assert.match(html, /Riven — other stats/);
  assert.doesNotMatch(html, />Other effects</);
  assert.equal((html.match(/Punch Through/g) || []).length, 1);
});

test('computeWeaponStats — critChanceFlat/statusFlat additifs en points de %, jamais scalés par la base', () => {
  const base = { kind: 'melee', noSpeed: true, dmg: { slash: 80 }, crit: 0.20, critMult: 2, status: 0.075 };
  const eff = emptyEffects();
  // Hunter Synergy niveau max sur une Primary à 75% de crit chance : +30% × 75% = +22.5 points.
  eff.critChanceFlat = 0.30 * 0.75;
  const s = computeWeaponStats(base, eff, null);
  assert.equal(s.critChance, 42.5); // 20% base + 22.5 points ajoutés, PAS 20%×(1+0.225)
  assert.equal(s.status, 7.5); // statusFlat=0 → base seule, inchangée
});

test('buildStatsPanelHTML — base.noSpeed masque Attack speed/Range/DPS, garde Crit/Status/Average hit', () => {
  const base = { kind: 'melee', noSpeed: true, dmg: { slash: 80 }, crit: 0.20, critMult: 2, status: 0.075 };
  const html = buildStatsPanelHTML(base, [], []);
  assert.match(html, /Critical chance/);
  assert.match(html, /Status chance/);
  assert.match(html, /Average hit/);
  assert.doesNotMatch(html, /Attack speed/);
  assert.doesNotMatch(html, />DPS</);
  assert.doesNotMatch(html, /Range/);
  // Une vraie mêlée (sans noSpeed) garde ces 3 lignes — le flag ne masque rien globalement.
  const meleeBase = { kind: 'melee', dmg: { slash: 80 }, crit: 0.20, critMult: 2, status: 0.075, speed: 1 };
  const meleeHtml = buildStatsPanelHTML(meleeBase, [], []);
  assert.match(meleeHtml, /Attack speed/);
  assert.match(meleeHtml, />DPS</);
});

// ---------- Perks Incarnon (évolutions choisies, 2026-09-05) ----------
test('parseIncarnonPerkEffect — puces "·" traitées comme des lignes, clauses numériques captées', () => {
  // Prisma Skana EVO1 (texte réel) : 2 clauses comportementales (activation/stun) ignorées, 3
  // clauses numériques captées, jamais confondues entre elles malgré l'absence de saut de ligne.
  const skana = 'Reach 6x Combo and then Heavy Attack to activate Incarnon Form. · Incarnon Form stuns nearby enemies when it enters Incarnon Form and after Finisher attacks. · +100% Melee Damage · +20% Sprint Speed · +20% Parkour Velocity';
  const eff = parseIncarnonPerkEffect(skana);
  assert.equal(eff.dmg, 1); // +100% Melee Damage
  assert.equal(eff.sprint, 0.2);
  // Onos EVO2 : une seule clause chiffrée par option (les 2 autres options du même palier ne sont
  // JAMAIS lues ici — c'est à l'appelant de ne passer que le texte de l'option choisie).
  assert.equal(parseIncarnonPerkEffect('-30% Recoil').fireRate, 0); // Recoil non modélisé, ignoré sans planter
  assert.equal(parseIncarnonPerkEffect('+25% Fire Rate').fireRate, 0.25);
  // Vide/null → effet neutre, jamais un crash.
  assert.ok(effIsEmpty(parseIncarnonPerkEffect(null)));
  assert.ok(effIsEmpty(parseIncarnonPerkEffect('')));
  // Texte purement comportemental (aucune clause +X% Y) → effet neutre, pas une erreur.
  assert.ok(effIsEmpty(parseIncarnonPerkEffect('Weakpoint Hits charge Incarnon Transmutation; Alt Fire transmutes.')));
});

test('buildStatsPanelHTML — perk Incarnon plié UNIQUEMENT dans le panneau conditionnel (jamais la base)', () => {
  const base = { kind: 'melee', dmg: { slash: 100 }, crit: 0.2, critMult: 2, status: 0.1, speed: 1 };
  const incarnonEff = parseIncarnonPerkEffect('+100% Melee Damage');
  const html = buildStatsPanelHTML(base, [], [], null, null, [], incarnonEff);
  assert.match(html, /bstat-cond-toggle/); // duo forcé même sans mod conditionnel propre
  assert.match(html, />100<\/span>/); // base : 100 dmg (mêlée), perk pas compté
  assert.match(html, />200<\/span>/); // conditionnel : perk plié, +100% → 200
});

// ---------- Audit exhaustif catalogue mod/arcane (2026-09-05) ----------
test('computeWeaponStats — Accuracy moddable (bug réel corrigé : Heavy Caliber ne la modifiait jamais)', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.2, critMult: 2, status: 0.1, fireRate: 5, accuracy: 27 };
  const heavyCaliber = { fusion_limit: 5, max_stats: '+165% Damage\n-55% Accuracy', level_stats: null };
  const eff = parseModEffects(modEffectText(heavyCaliber), true);
  const s = computeWeaponStats(base, eff, null);
  assert.equal(s.accuracy, 12.1); // 27 × (1-0.55) = 12.15, round1 (flottant JS : 12.1 pas 12.2)
  // Base non moddée reste inchangée (repli déjà en place).
  assert.equal(computeWeaponStats(base, emptyEffects(), null).accuracy, 27);
});

test('otherEffectsHTML (via buildStatsPanelHTML) — clause numérique reconnue mais non modélisée : affichée, jamais perdue', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.2, critMult: 2, status: 0.1, fireRate: 5 };
  const metalAuger = { name: 'Metal Auger', fusion_limit: 5, max_stats: '+2.1 Punch Through', level_stats: null };
  const html = buildStatsPanelHTML(base, [{ slot: 's1', rank: 5, mod: metalAuger }], []);
  assert.match(html, /Other effects/);
  assert.match(html, /Punch Through/);
  assert.match(html, /\+2\.1/);
});

test('otherEffectsHTML — 2 mods donnant la même stat non modélisée s\'additionnent (1 ligne, pas 2)', () => {
  const base = { kind: 'gun', dmg: { impact: 10 }, crit: 0.2, critMult: 2, status: 0.1, fireRate: 5 };
  const a = { name: 'Metal Auger', fusion_limit: 5, max_stats: '+2 Punch Through', level_stats: null };
  const b = { name: 'Amalgam Argonak Metal Auger', fusion_limit: 5, max_stats: '+3 Punch Through', level_stats: null };
  const html = buildStatsPanelHTML(base, [{ slot: 's1', rank: 5, mod: a }, { slot: 's2', rank: 5, mod: b }], []);
  assert.equal((html.match(/Punch Through/g) || []).length, 1);
  assert.match(html, /\+5/); // 2+3 sommés
});

test('sumEffects/scaleEffect/effIsEmpty — `unmodeled` jamais corrompu (bug réel évité en l\'ajoutant)', () => {
  // effIsEmpty : un tableau `unmodeled` vide (toujours truthy en JS) ne doit PAS faire échouer la
  // détection "effet totalement vide" — sinon crossEff/le duo apparaîtrait sur TOUT, en permanence.
  assert.ok(effIsEmpty(emptyEffects()));
  const withUnmodeled = { ...emptyEffects(), unmodeled: [{ stat: 'Zoom', val: 40, unit: '%', cond: false }] };
  assert.ok(!effIsEmpty(withUnmodeled));
  // sumEffects : concaténation, jamais une addition numérique sur le tableau.
  const summed = sumEffects([withUnmodeled, withUnmodeled]);
  assert.equal(summed.unmodeled.length, 2);
});

// ---------- « Active conditionals » (2026-09-05, demandé) ----------
test('buildStatsPanelHTML — Active conditionals liste les mods LOCAUX dont l\'effet dépend du toggle', () => {
  const base = { kind: 'gun', dmg: { impact: 100 }, crit: 0.1, critMult: 2, status: 0.1, fireRate: 5 };
  const galvChamber = { name: 'Galvanized Chamber', fusion_limit: 5, max_stats: '+80% Multishot\nOn Kill:\n+30% Multishot for 20s. Stacks up to 5x.', level_stats: null };
  const serration = { name: 'Serration', fusion_limit: 10, max_stats: '+165% Damage', level_stats: null };
  const html = buildStatsPanelHTML(base, [{ slot: 's1', rank: 5, mod: galvChamber }, { slot: 's2', rank: 10, mod: serration }], []);
  assert.match(html, /Active conditionals/);
  assert.match(html, /Galvanized Chamber/);
  // Serration (aucune clause conditionnelle) n'apparaît PAS dans la liste des conditionnels actifs
  // (elle apparaît ailleurs dans le panneau — Damage — mais pas dans bstat-condlist).
  const condSection = html.match(/<div class="bstat-sec bstat-condlist">[\s\S]*?<\/div>\s*<\/div>/)[0];
  assert.doesNotMatch(condSection, /Serration/);
});

test('buildStatsPanelHTML — Active conditionals inclut les sources externes (crossSources), absentes du panneau de base', () => {
  const base = { kind: 'melee', dmg: { slash: 50 }, crit: 0.15, critMult: 2, status: 0.1, speed: 1 };
  const crossEff = parseModEffects('+60% Melee Damage', true, { crossClass: 'melee' });
  const html = buildStatsPanelHTML(base, [], [], null, null, [], crossEff, null, [], [{ label: 'Warframe · Steel Charge', text: '+60% Melee Damage' }]);
  const panels = html.split('bstat-duo')[1];
  const [basePanel, condPanel] = panels.split('data-cond="1"');
  assert.doesNotMatch(basePanel, /Active conditionals/); // jamais dans le panneau de base
  assert.match(condPanel, /Active conditionals/);
  assert.match(condPanel, /Warframe · Steel Charge/);
});

// ---------- 6 bugs réels de plus, re-signalé « Amalgam Furax Body Count, bien calculé ? »
// (2026-09-05) — balayage exhaustif du catalogue réel qui a suivi cette question précise ----------
test('classifyCrossStat — préposition FOR reconnue (Amalgam Furax Body Count : "for Secondary Weapons")', () => {
  assert.equal(parseModEffects('+45% Fire Rate for Secondary Weapons', true, { crossClass: 'secondary' }).fireRate, 0.45);
  assert.equal(parseModEffects('+45% Fire Rate for Secondary Weapons', true, { crossClass: 'melee' }).fireRate, 0);
});
test('crossStatTarget — ellipse anglaise "X and Y <suffixe partagé>" (Mark Of The Beast : "Status and Critical Chance")', () => {
  const eff = parseModEffects('On 6 Melee Kills within 6s:\n+120% Status and Critical Chance for Secondary Weapon for 24s', true, { crossClass: 'secondary' });
  assert.equal(eff.status, 1.2);
  assert.equal(eff.critChance, 1.2);
});
test('crossStatTarget — "Sniper Rifle(s)" (nom complet à 2 mots, SNIPER seul est le mot de classe reconnu)', () => {
  // Dead Eye (préfixe) : `dmg` restait à 0 malgré une aura très utilisée. « Sniper » EST un
  // sous-type (2026-09-06) → exige targetWeaponClass:'Sniper', pas juste crossClass:'primary'.
  assert.equal(parseModEffects('Squad receives +52.5% Sniper Rifle Damage', true, { crossClass: 'primary' }).dmg, 0);
  assert.equal(parseModEffects('Squad receives +52.5% Sniper Rifle Damage', true, { crossClass: 'primary', targetWeaponClass: 'Rifle' }).dmg, 0); // Rifle normal, pas un Sniper
  assert.equal(parseModEffects('Squad receives +52.5% Sniper Rifle Damage', true, { crossClass: 'primary', targetWeaponClass: 'Sniper' }).dmg, 0.525);
  // Arcane Momentum (suffixe) — même exigence.
  const momentumText = 'On Critical Hit:\n60% chance for +150% Reload Speed to Sniper Rifles for 12s\n+1 Arcane Revive';
  assert.equal(parseModEffects(momentumText, true, { crossClass: 'primary', targetWeaponClass: 'Sniper' }).reload, 1.5);
});
test('crossStatTarget — 2 classes jointes par AND (Arcane Arachne : "Primary and Secondary weapons")', () => {
  const text = 'On Wall Latch:\n+150% Damage to Primary and Secondary weapons for 30s\n+1 Arcane Revive';
  assert.equal(parseModEffects(text, true, { crossClass: 'primary' }).dmg, 1.5);
  assert.equal(parseModEffects(text, true, { crossClass: 'secondary' }).dmg, 1.5);
  assert.equal(parseModEffects(text, true, { crossClass: 'melee' }).dmg, 0);
});
test('CROSS_PREFIX — "WEAPON" redondant entre classe et stat (Arcane Primary Charger : "Primary Weapon Damage")', () => {
  const text = 'On Melee Kill:\n30% chance for +300% Primary Weapon Damage for 12s\n+1 Arcane Revive';
  assert.equal(parseModEffects(text, true, { crossClass: 'primary' }).dmg, 3);
});
test('parseModEffects — virgule des milliers (Arcane Tanker/Ultimatum/Pack Leader : "+1,200 Armor")', () => {
  // Sans le fix, `m` ne matchait même pas (regex \d+ s'arrête à la virgule) — clause perdue avant
  // même d'atteindre `unmodeled`.
  assert.equal(parseModEffects('On Archgun Equipped:\n+1,200 Armor for 60s\n+1 Arcane Revive', true).armorFlat, 1200);
  // Stat non modélisée (Overguard Max) : atteint désormais `unmodeled` avec la bonne valeur (1200,
  // pas 1 comme avant le fix de la virgule).
  assert.deepEqual(parseModEffects('+1,200 Overguard Max', true).unmodeled, [{ stat: 'Overguard Max', val: 1200, unit: '', cond: false }]);
});
test('applyLine — bonus Armor FLAT (Arcane Guardian/Reaper/Tanker/Ultimatum, Melee Fortification)', () => {
  assert.equal(parseModEffects('On Melee Kill: +210 Armor for 10s', true).armorFlat, 210);
  assert.equal(parseModEffects('On Damaged:\n15% chance for +900 Armor for 20s\n+1 Arcane Revive', true).armorFlat, 900);
});

// ---------- Warframe Synergy (« wielded by <Frame> », passif d'arme cross-item, 2026-09-06) ----------
test('parseWieldedByFrames — noms capitalisés capturés, arrêt au 1er mot en minuscule', () => {
  assert.deepEqual(parseWieldedByFrames('Deals +20% headshot damage when wielded by Sevagoth / Sevagoth Prime.'), ['Sevagoth', 'Sevagoth Prime']);
  assert.deepEqual(parseWieldedByFrames('Grants 20% Heavy Attack Efficiency when wielded by Khora or Khora Prime.'), ['Khora', 'Khora Prime']);
  assert.deepEqual(parseWieldedByFrames('When wielded by Dagath, striking an enemy restores 6 Health.'), ['Dagath']);
  assert.deepEqual(parseWieldedByFrames('When equipped by Kullervo, his melee weapon gains +7s Melee Combo Duration.'), ['Kullervo']);
  assert.deepEqual(parseWieldedByFrames('Innate 1m punch through when wielded by Garuda or Garuda Prime.'), ['Garuda', 'Garuda Prime']);
  assert.deepEqual(parseWieldedByFrames('Deals +50% bonus damage on headshots.'), []); // pas de "wielded/equipped by" du tout
});
test('frameNameMatches — comparaison par base_name, Prime ignoré des 2 côtés, jamais de match sans frame connue', () => {
  assert.equal(frameNameMatches(['Sevagoth', 'Sevagoth Prime'], 'Sevagoth'), true);
  assert.equal(frameNameMatches(['Sevagoth', 'Sevagoth Prime'], 'Sevagoth Prime'), true); // le texte du wiki cite parfois le nom nu, parfois +Prime
  assert.equal(frameNameMatches(['Gara', 'Gara Prime'], 'Ash'), false);
  assert.equal(frameNameMatches(['Gara'], null), false); // single-item build creator, pas de loadout connu
  assert.equal(frameNameMatches([], 'Gara'), false);
});
test('parseModEffects — Warframe Synergy : invisible sans frame connue OU frame incorrecte, calculé SEULEMENT si la bonne frame est fournie', () => {
  const t = 'Gains +100% radial Slam Attack damage when wielded by Gara or Gara Prime.';
  assert.deepEqual(parseModEffects(t, true, {}).unmodeled, []); // pas de contexte loadout (single-item)
  assert.deepEqual(parseModEffects(t, true, { equippedFrameName: 'Ash' }).unmodeled, []); // mauvaise frame équipée
  assert.deepEqual(parseModEffects(t, true, { equippedFrameName: 'Gara' }).unmodeled, [{ stat: 'radial Slam Attack damage when wielded by Gara or Gara Prime', val: 100, unit: '%', cond: false }]);
});
test('parseModEffects — bug réel corrigé : un « Gains +N% … wielded by X » démarre DÉJÀ par le signe une fois « Gains » retiré (strip existant, pensé pour les arcanes) — sans garde-fou dédié, calculait pour N\'IMPORTE QUELLE frame', () => {
  // Avant le fix, ce cas passait le test `^[+-]\d` AVANT même d'atteindre la vérification
  // wielded-by (réservée à la branche de troncature), le laissant filer sans contrôle de frame.
  const t = 'Gains +20% Heavy Attack Wind-Up Speed when wielded by Citrine.';
  assert.deepEqual(parseModEffects(t, true, {}).unmodeled, []);
  assert.deepEqual(parseModEffects(t, true, { equippedFrameName: 'Ash' }).unmodeled, []);
  assert.notDeepEqual(parseModEffects(t, true, { equippedFrameName: 'Citrine' }).unmodeled, []);
});

// ---------- Repli "stat précède le nombre" (audit exhaustif final, 2026-09-08) ----------
test('parseModEffects — clause "Increase <stat> by/of <sign>N%[.]" (rien après le nombre) atteint désormais `unmodeled` au lieu d\'être silencieusement perdue', () => {
  // Cf. Anti-Grav Array/Motus Signal/Pax Charge (mods/arcanes réels) : la troncature-au-signe
  // existante perd le nom de stat quand rien de significatif ne suit le nombre — le repli retente
  // sur la clause BRUTE via un motif "<description> by/of <sign>N<unit>".
  assert.deepEqual(parseModEffects("Increase height of owner's jumps by +40%.", true).unmodeled,
    [{ stat: "Increase height of owner's jumps", val: 40, unit: '%', cond: false }]);
  assert.deepEqual(parseModEffects('Battery Recharge Delay is reduced by +50%', true).unmodeled,
    [{ stat: 'Battery Recharge Delay is reduced', val: 50, unit: '%', cond: false }]);
});
test('parseModEffects — le repli reste SCOPÉ : jamais en mode cross-slot, jamais avec skipUnmodeled (riven), jamais sur une clause à marqueur de scaling (per/for each/stacks)', () => {
  const t = "Increase height of owner's jumps by +40%.";
  assert.deepEqual(parseModEffects(t, true, { crossClass: 'melee' }).unmodeled, []);
  assert.deepEqual(parseModEffects(t, true, { skipUnmodeled: true }).unmodeled, []);
  // "per Cyst" : un flat serait FAUX (dépend d'un compte non modélisé) — reste invisible, comme
  // avant ce repli (comportement déjà établi pour Mecha Pulse/Strain Fever-Infection).
  assert.deepEqual(parseModEffects('Helminth Charger gains +40% Damage per Cyst.', true).unmodeled, []);
});
test('parseModEffects — repli garde-fou qualité : un libellé garbage (plusieurs clauses fusionnées, point/deux-points embarqué, ou trop long) est OMIS plutôt qu\'affiché tel quel', () => {
  // Reaping Chakram réel : "…Damage by 2x and…death by +0.25x." — le "by" NON signé (2x) fait
  // rebondir le motif non-gourmand sur le second "by", avalant toute la phrase du milieu comme
  // "nom de stat" — valeur juste (0.25x) mais libellé illisible → rejeté (le point/deux-points de
  // "Augment:" trahit la fusion de plusieurs clauses).
  const t = "Blazing Chakram Augment: Each enemy hit increases the ring's Damage by 2x and the chance for enemies to drop Health Orbs on death by +0.25x.";
  assert.deepEqual(parseModEffects(t, true).unmodeled, []);
});
