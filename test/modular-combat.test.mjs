// test/modular-combat.test.mjs — Combinaison des stats de combat Kitgun/Zaw (src/modular-combat.mjs).
// Fixtures reprenant la FORME réelle de Module:Modular/data (wiki), valeurs Rattleguts/Balla
// vérifiées en direct sur un enrich réel (2026-08-31). Le wiki capitalise ses clés de type de
// dégât ("Impact"...) — les fixtures d'ENTRÉE les gardent capitalisées à dessein (fidèles à la
// vraie source), seules les assertions de SORTIE attendent des clés minuscules (lowerDmgKeys).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kitgunBaseStats, zawBaseStats, houndBaseStats, moaBaseStats, ampBaseStats } from '../src/modular-combat.mjs';

const rattlegutsCombat = {
  secondary: {
    critChance: 0.19, critMultiplier: 2, statusChance: 0.19,
    magazine: { Low: 45, Med: 57, High: 64 },
    multishot: 1, trigger: 'Auto',
    damage: {
      Base: { Impact: 2, Puncture: 10, Radiation: 13, Slash: 8 },
      Gibber: { Impact: 0, Puncture: 7, Radiation: 10, Slash: 5 },
    },
    fireRate: { Gibber: 11 },
  },
  primary: {
    critChance: 0.19, critMultiplier: 2, statusChance: 0.19,
    magazine: { Low: 45, Med: 57, High: 64 },
    multishot: 1, trigger: 'Auto',
    damage: {
      Base: { Impact: 2, Puncture: 10, Radiation: 13, Slash: 8 },
      Brash: { Impact: 1.5, Puncture: 4.5, Radiation: 8.5, Slash: 2.5 },
    },
    fireRate: { Brash: 17 },
  },
};
const arcroidLoader = { critChance: 0.03, critMultiplier: 0, statusChance: 0.03, magazineTier: 'Med', reload: 1.5 };

test('kitgunBaseStats — secondaire (Gibber) : dégâts/cadence du grip, crit/status = Chamber+Loader (delta), magasin résolu via le palier du Loader', () => {
  const s = kitgunBaseStats(rattlegutsCombat, arcroidLoader, 'secondary', 'Gibber');
  assert.equal(s.kind, 'gun');
  assert.deepEqual(s.dmg, { puncture: 7, radiation: 10, slash: 5 }); // impact=0 exclu (filtré >0), clés en minuscules
  assert.equal(s.fireRate, 11);
  assert.equal(s.crit, 0.22); // 0.19 + 0.03
  assert.equal(s.status, 0.22);
  assert.equal(s.critMult, 2); // 2 + 0 (delta loader nul)
  assert.equal(s.magazine, 57); // palier "Med" du Chamber, PAS du Loader
  assert.equal(s.reload, 1.5);
  assert.equal(s.trigger, 'Auto');
});

test('kitgunBaseStats — primaire (Brash) : variante Chamber DIFFÉRENTE (dégâts/cadence propres au Grip Primary)', () => {
  const s = kitgunBaseStats(rattlegutsCombat, arcroidLoader, 'primary', 'Brash');
  assert.deepEqual(s.dmg, { impact: 1.5, puncture: 4.5, radiation: 8.5, slash: 2.5 });
  assert.equal(s.fireRate, 17);
});

test('kitgunBaseStats — repli sur secondary si gripClass inconnu (Grip pas encore choisi)', () => {
  const s = kitgunBaseStats(rattlegutsCombat, null, null, null);
  assert.deepEqual(s.dmg, { impact: 2, puncture: 10, radiation: 13, slash: 8 }); // Damage.Base (gripName absent)
  assert.equal(s.crit, 0.19); // pas de loader → pas de delta
  assert.equal(s.magazine, 0); // pas de loader → pas de palier résolu
});

test('kitgunBaseStats — Chamber absent → null (pas encore assemblé)', () => {
  assert.equal(kitgunBaseStats(null, arcroidLoader, 'secondary', 'Gibber'), null);
});

const ballaCombat = { damage: { Impact: 11.2, Puncture: 134.4, Slash: 78.4 }, critChance: 0.18, critMultiplier: 2, statusChance: 0.18 };
const jayapGrip = { speedMult: 0.917, damageBonus: 0, type: 'TwoHanded' };

test('zawBaseStats — dégâts/crit/status EXACTS du Strike, vitesse = multiplicateur du Grip seul', () => {
  const s = zawBaseStats(ballaCombat, jayapGrip);
  assert.equal(s.kind, 'melee');
  assert.deepEqual(s.dmg, { impact: 11.2, puncture: 134.4, slash: 78.4 });
  assert.equal(s.crit, 0.18);
  assert.equal(s.critMult, 2);
  assert.equal(s.status, 0.18);
  assert.equal(s.speed, 0.92); // arrondi 2 décimales (r2)
});

test('zawBaseStats — Grip absent → vitesse repliée à 1 (neutre)', () => {
  const s = zawBaseStats(ballaCombat, null);
  assert.equal(s.speed, 1);
});

test('zawBaseStats — Strike absent → null (pas encore assemblé)', () => {
  assert.equal(zawBaseStats(null, jayapGrip), null);
});

// Adlet Core (350/450/350 Health/Shield/Armor) + Cela Bracket (+10%/+15%/-5%) — valeurs réelles
// vérifiées wiki.warframe.com/w/Hound_(Companion).
const adletCore = { health: 350, shield: 450, armor: 350 };
const celaBracket = { healthPct: 0.1, shieldPct: 0.15, armorPct: -0.05 };

test('houndBaseStats — Core absolu × Bracket %, valeurs réelles Adlet+Cela', () => {
  const s = houndBaseStats(adletCore, celaBracket);
  assert.equal(s.kind, 'companion');
  assert.equal(s.health, 385); // 350×1.10
  assert.equal(s.shield, 518); // 450×1.15 = 517.5 → arrondi 518
  assert.equal(s.armor, 333); // 350×0.95 = 332.5 → arrondi 333
});

test('houndBaseStats — Bracket absent → Core brut sans modificateur', () => {
  const s = houndBaseStats(adletCore, null);
  assert.equal(s.health, 350);
  assert.equal(s.shield, 450);
  assert.equal(s.armor, 350);
});

test('houndBaseStats — Core absent → null (pas encore assemblé)', () => {
  assert.equal(houndBaseStats(null, celaBracket), null);
});

// Lehan Core (+7.5%/0%/+7.5%) + Atheca Gyro (+10%/-2.5%/-2.5%) — valeurs réelles vérifiées
// wiki.warframe.com/w/MOA_(Companion).
const lehanCore = { healthPct: 0.075, shieldPct: 0, armorPct: 0.075 };
const athecaGyro = { healthPct: 0.1, shieldPct: -0.025, armorPct: -0.025 };

test('moaBaseStats — base 350 flat × (Core%+Gyro% cumulés), valeurs réelles Lehan+Atheca', () => {
  const s = moaBaseStats(lehanCore, athecaGyro);
  assert.equal(s.kind, 'companion');
  assert.equal(s.health, 411); // 350×(1+0.075+0.10) = 411.25 → arrondi 411
  assert.equal(s.shield, 341); // 350×(1+0-0.025) = 341.25 → arrondi 341
  assert.equal(s.armor, 368); // 350×(1+0.075-0.025) = 367.5 → arrondi 368
});

test('moaBaseStats — Core OU Gyro seul → l\'autre traité comme 0% (pas de modificateur)', () => {
  const s = moaBaseStats(lehanCore, null);
  assert.equal(s.health, 376); // 350×1.075 = 376.25 → arrondi 376
});

test('moaBaseStats — les deux absents → null (pas encore assemblé)', () => {
  assert.equal(moaBaseStats(null, null), null);
});

// Cantic Prism / Dissic Scaffold / Certus+Lohrin Brace — valeurs réelles vérifiées en direct
// (2026-09-06) sur wiki.warframe.com Module:Weapons/data/modular + pages individuelles des Braces.
const canticPrism = { damage: { Void: 1460 }, radial: null, critChance: 0.34, critMultiplier: 2.2, statusChance: 0.1, fireRate: 2.67, multishot: 1, falloff: null };
const dissicScaffold = { damage: { Impact: 15 }, radial: { Void: 6600 }, critChance: 0.03, critMultiplier: 1.5, statusChance: 0.37, fireRate: 1, multishot: 1, falloff: { start: 0, end: 7 } };
const certusBrace = { critChance: 0.2, statusChance: 0 };
const lohrinBrace = { critChance: 0.12, statusChance: 0.12 };

test('ampBaseStats — Prism seul (pas encore de Scaffold/Brace assemblé) : mode principal exact, pas d\'altFire', () => {
  const s = ampBaseStats(canticPrism, null, null);
  assert.equal(s.kind, 'gun');
  assert.deepEqual(s.dmg, { void: 1460 });
  assert.equal(s.radial, null);
  assert.equal(s.crit, 0.34);
  assert.equal(s.critMult, 2.2);
  assert.equal(s.status, 0.1);
  assert.equal(s.fireRate, 2.67);
  assert.equal(s.multishot, 1);
  assert.equal(s.altFire, undefined);
});

test('ampBaseStats — Prism+Scaffold : Scaffold devient altFire[0] avec sa propre radiale (Explosion)', () => {
  const s = ampBaseStats(canticPrism, dissicScaffold, null);
  assert.equal(s.altFire.length, 1);
  const alt = s.altFire[0];
  assert.equal(alt.name, 'Scaffold');
  assert.deepEqual(alt.dmg, { impact: 15 });
  assert.deepEqual(alt.radial, { void: 6600 });
  assert.equal(alt.crit, 0.03);
  assert.equal(alt.status, 0.37);
  assert.deepEqual(alt.falloff, { start: 0, end: 7 });
});

test('ampBaseStats — Brace Certus (crit seul) : bonus PLAT ajouté aux DEUX modes (Prism ET Scaffold)', () => {
  const s = ampBaseStats(canticPrism, dissicScaffold, certusBrace);
  assert.equal(s.crit, 0.54); // 0.34 + 0.20
  assert.equal(s.status, 0.1); // inchangé (Certus n'ajoute rien au statut)
  assert.equal(s.altFire[0].crit, 0.23); // 0.03 + 0.20
  assert.equal(s.altFire[0].status, 0.37); // inchangé
});

test('ampBaseStats — Brace Lohrin (crit ET statut) : les 2 bonus s\'ajoutent', () => {
  const s = ampBaseStats(canticPrism, dissicScaffold, lohrinBrace);
  assert.equal(s.crit, 0.46); // 0.34 + 0.12
  assert.equal(s.status, 0.22); // 0.1 + 0.12
});

test('ampBaseStats — Prism absent → null (pas encore assemblé)', () => {
  assert.equal(ampBaseStats(null, dissicScaffold, certusBrace), null);
});
