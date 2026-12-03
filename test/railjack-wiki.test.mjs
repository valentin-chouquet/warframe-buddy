// test/railjack-wiki.test.mjs — Lecture des sources wiki du Railjack (src/railjack-wiki.mjs).
//
// Les fixtures sont des extraits RÉELS des pages wiki (figés dans test/fixtures/). Ce qu'on
// verrouille ici, c'est le FORMAT du wiki et nos pièges vérifiés — pas les chiffres du jeu,
// qui bougent à chaque maj. Le wiki est la SEULE source du Railjack (ni DE ni WFCD ne le
// décrivent) : si son format change, ces tests doivent tomber avant la prod.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  cleanWikiCell, parseWikiRange, wikiSection,
  parseComponentTiers, parseComponentTraits, parsePlexusMods, rjArmamentRows,
  parseRjArmamentDisplayName, resolveRjArmamentUniqueNames,
} from '../src/railjack-wiki.mjs';
import { RJ_ARM_SLOTS } from '../src/railjack.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (n) => readFileSync(join(here, 'fixtures', n), 'utf8');
const WIKI = 'https://wiki.warframe.com/w';

test('cleanWikiCell — retire la mise en forme, garde la donnée', () => {
  assert.equal(cleanWikiCell('{{Text|DarkGreen|40-60%}}'), '40-60%');
  assert.equal(cleanWikiCell('[[File:HouseZetki.png|18px]] Zetki'), 'Zetki');
  assert.equal(cleanWikiCell("! '''Item Stats'''"), "! Item Stats");
  assert.equal(cleanWikiCell('[[House Lavan|Lavan]]'), 'Lavan');
});

test('parseWikiRange — fourchette, valeur seule, unités hétérogènes', () => {
  assert.deepEqual(parseWikiRange('{{Text|DarkGreen|40-60%}}'), { raw: '40-60%', min: 40, max: 60, unit: '%' });
  assert.deepEqual(parseWikiRange('15%'), { raw: '15%', min: 15, max: 15, unit: '%' });
  assert.deepEqual(parseWikiRange('0.30 - 0.60x'), { raw: '0.30 - 0.60x', min: 0.3, max: 0.6, unit: 'x' });
  assert.deepEqual(parseWikiRange('1,500'), { raw: '1,500', min: 1500, max: 1500, unit: '' });
  assert.deepEqual(parseWikiRange('30 - 60 m/s'), { raw: '30 - 60 m/s', min: 30, max: 60, unit: 'm/s' });
  assert.equal(parseWikiRange('   '), null);
});
test('parseWikiRange — unité répétée sur les DEUX bornes (Shield Array), pas juste en fin de chaîne', () => {
  // Bug réel corrigé 2026-09-07 : sans le token unité optionnel entre le 1er nombre et le tiret,
  // "1.00s - 4.00s" retombait sur le repli valeur-unique (min=max=1, unit="s - 4.00s") — le max
  // n'était jamais atteint, silencieusement faux.
  assert.deepEqual(parseWikiRange('1.00s - 4.00s'), { raw: '1.00s - 4.00s', min: 1, max: 4, unit: 's' });
  assert.deepEqual(parseWikiRange('10% - 12%'), { raw: '10% - 12%', min: 10, max: 12, unit: '%' });
  assert.deepEqual(parseWikiRange('0.20s - 1s'), { raw: '0.20s - 1s', min: 0.2, max: 1, unit: 's' });
});

// Piège vérifié : le wiki n'est pas homogène — Plating ferme sur `<section end="tierlist" />`
// (guillemets) là où Reactor/Engines/Shield Array ferment sur `<section end=tierlist />`.
// Exiger la forme nue rendait la table de Plating introuvable → onglet muet sur ce composant.
test('wikiSection — accepte le nom nu ET entre guillemets', () => {
  assert.ok(wikiSection(fixture('rj-reactor.wiki.txt'), 'tierlist').includes('Reactor Mk III'));
  assert.ok(wikiSection(fixture('rj-plating.wiki.txt'), 'tierlist').includes('Plating Mk III'));
  assert.equal(wikiSection('rien du tout', 'tierlist'), '');
});

test('parseComponentTiers — 4 maisons × 3 paliers, valeurs par stat', () => {
  const t = parseComponentTiers(fixture('rj-reactor.wiki.txt'));
  assert.equal(t.size, 12); // Sigma/Lavan/Vidar/Zetki × Mk I/II/III
  const zetki3 = t.get('Zetki|III');
  assert.deepEqual(zetki3.map((s) => s.label), ['Duration', 'Range', 'Strength']);
  // Zetki privilégie la Strength (vérifié wiki) — la fourchette le dit.
  assert.deepEqual(zetki3.find((s) => s.label === 'Strength'), { group: null, label: 'Strength', raw: '40-60%', min: 40, max: 60, unit: '%' });
  assert.equal(zetki3.find((s) => s.label === 'Duration').max, 0);
  // L'onglet « Reactor » NU (sans palier) n'est pas un MK : il ne doit pas entrer.
  assert.ok(![...t.keys()].some((k) => k.endsWith('|')));
});

// Engines et Shield Array regroupent leurs lignes sous des intertitres (« Item Stats » vs
// « Equipped Stats ») : la même stat apparaît deux fois, le groupe est ce qui les distingue.
test('parseComponentTiers — intertitres de groupe conservés', () => {
  const t = parseComponentTiers(fixture('rj-engines.wiki.txt'));
  const vidar3 = t.get('Vidar|III');
  const groups = [...new Set(vidar3.map((s) => s.group))];
  assert.deepEqual(groups, ['Item Stats', 'Equipped Stats']);
  const speeds = vidar3.filter((s) => s.label === 'Engine Speed');
  assert.equal(speeds.length, 2);
  assert.notEqual(speeds[0].raw, speeds[1].raw); // sinon le groupe ne servirait à rien
});

test('parseComponentTraits — traits par maison ; le Sigma n\'en a aucun', () => {
  const tr = parseComponentTraits(fixture('rj-reactor.wiki.txt'));
  assert.deepEqual([...tr.keys()].sort(), ['Lavan', 'Vidar', 'Zetki']);
  assert.equal(tr.get('Zetki').length, 3);
  assert.ok(tr.get('Vidar')[0].length > 10);
  // Le Plating n'a aucun trait unique (vérifié wiki) → aucune section, aucun trait.
  assert.equal(parseComponentTraits(fixture('rj-plating.wiki.txt')).size, 0);
});

test('parsePlexusMods — classe les 49 mods du Plexus', () => {
  const m = parsePlexusMods(fixture('rj-plexus-mods.wiki.txt'));
  assert.equal(m.size, 49);
  // Battle/Tactical : 3 paliers de slot chacun, un seul mod montable par palier.
  const by = (t, g) => [...m.values()].filter((v) => v.type === t && v.group === g).length;
  for (const tier of ['defensive', 'offensive', 'super']) {
    assert.ok(by('battle', tier) > 0, `battle/${tier}`);
    assert.ok(by('tactical', tier) > 0, `tactical/${tier}`);
  }
  assert.deepEqual(m.get('blackout pulse'), { type: 'battle', group: 'defensive' });
  assert.deepEqual(m.get('void hole'), { type: 'battle', group: 'super' });
  assert.deepEqual(m.get('battle forge'), { type: 'tactical', group: 'super' });
  assert.deepEqual(m.get('breach quanta'), { type: 'tactical', group: 'defensive' });
  // Les Integrated gardent le THÈME de leur onglet ; les auras ont le leur.
  assert.deepEqual(m.get('hyperstrike'), { type: 'integrated', group: 'Turrets' });
  assert.deepEqual(m.get('ironclad matrix'), { type: 'integrated', group: 'Railjack Aura' });
  // Les noms sont normalisés en minuscules (appariement par nom, casse insensible).
  assert.ok([...m.keys()].every((k) => k === k.toLowerCase()));
});

// --- Armements ---
// Faux module Lua (déjà converti en objet JS) reprenant les formes RÉELLES rencontrées.
const armFixture = {
  Apoc: { Name: 'Apoc', Family: 'Apoc', Slot: 'Railjack Turret', Attacks: [] },           // gabarit nu (_IgnoreEntry)
  'Apoc Mk I': { Name: 'Apoc Mk I', Family: 'Apoc', Image: 'TurretApoc.png', Link: 'Apoc', Magazine: 1000,
    Attacks: [{ AttackName: 'Normal Attack', Damage: { Puncture: 158.9, Slash: 68.1 }, CritChance: 0.1, CritMultiplier: 2, StatusChance: 0.05, FireRate: 8.33, Multishot: 1 }] },
  'Zetki Apoc Mk IV': { Name: 'Zetki Apoc Mk IV', Family: 'Apoc', Image: 'TurretApoc.png', Link: 'Apoc',
    Attacks: [{ AttackName: 'Normal Attack', Damage: { Puncture: 500, Slash: 200 }, CritChance: 0.2, CritMultiplier: 2, StatusChance: 0.1, FireRate: 8.33 }] },
  'Apoc Mk IV': { Name: 'Apoc Mk IV', Family: 'Apoc', Attacks: [] },                       // Sigma Mk IV : n'existe pas
  'Zetki Milati Mk I': { Name: 'Zetki Milati Mk I', Family: 'Milati', Attacks: [] },        // ordonnance de maison : n'existe pas
  'Milati Mk I': { Name: 'Milati Mk I', Family: 'Milati', Attacks: [] },
  'Tunguska Cannon': { Name: 'Tunguska Cannon', Image: 'TunguskaCannon.png', Link: 'Tunguska Cannon', Magazine: 1,
    Attacks: [{ AttackName: 'Normal Attack', Damage: { Impact: 5650, Puncture: 48025, Slash: 2825 } }] },
  Fluctus: { Name: 'Fluctus', Family: 'Fluctus', Attacks: [] },                             // pas un armement de Railjack
};

test('rjArmamentRows — ne garde que ce qui existe vraiment', () => {
  const rows = rjArmamentRows(armFixture, RJ_ARM_SLOTS, WIKI);
  const names = rows.map((r) => r.name).sort();
  assert.deepEqual(names, ['Apoc Mk I', 'Milati Mk I', 'Tunguska Cannon', 'Zetki Apoc Mk IV']);
  // Écartés : le gabarit nu « Apoc », le Sigma Mk IV, l'ordonnance de maison, l'arme hors Railjack.
});

test('rjArmamentRows — maison/palier déduits du nom, Sigma par défaut', () => {
  const rows = rjArmamentRows(armFixture, RJ_ARM_SLOTS, WIKI);
  const zetki = rows.find((r) => r.name === 'Zetki Apoc Mk IV');
  assert.equal(zetki.house, 'Zetki');
  assert.equal(zetki.mk, 'IV');
  assert.equal(zetki.arm_slot, 'turret');
  const sigma = rows.find((r) => r.name === 'Apoc Mk I');
  assert.equal(sigma.house, 'Sigma');
  assert.equal(sigma.mk, 'I');
});

// Bug réel corrigé 2026-09-07 (« il manque la turret du gunner ») : `gunnerTurret` (RJ_ARM_SLOTS)
// partage le catalogue Apoc/Carcinnox/… via `poolKey:'turret'` — sans le filtre `poolKey` dans
// `rjArmamentRows`, une Map construite en itérant les slots dans l'ordre écrase l'assignation
// `arm_slot` selon le DERNIER slot partageant ce modèle, pas le slot canonique.
test('rjArmamentRows — un slot à poolKey ne reçoit JAMAIS sa propre valeur arm_slot (toujours le pool canonique)', () => {
  const rows = rjArmamentRows(armFixture, RJ_ARM_SLOTS, WIKI);
  const zetki = rows.find((r) => r.name === 'Zetki Apoc Mk IV');
  assert.equal(zetki.arm_slot, 'turret'); // jamais 'gunnerTurret'
  assert.ok(!rows.some((r) => r.arm_slot === 'gunnerTurret'));
});

// Le Tunguska Cannon, seul de son espèce, n'a PAS de champ `Family` : son nom EST sa famille.
// Sans ce repli, l'artillerie disparaissait entièrement du catalogue (piège vérifié).
test('rjArmamentRows — artillerie sans Family : nom = famille, aucun palier', () => {
  const t = rjArmamentRows(armFixture, RJ_ARM_SLOTS, WIKI).find((r) => r.arm_slot === 'artillery');
  assert.ok(t, "l'artillerie doit être captée");
  assert.equal(t.name, 'Tunguska Cannon');
  assert.equal(t.family, 'Tunguska Cannon');
  assert.equal(t.mk, null);
});

test('rjArmamentRows — stats : total dérivé, lien wiki sur la famille', () => {
  const rows = rjArmamentRows(armFixture, RJ_ARM_SLOTS, WIKI);
  const s = JSON.parse(rows.find((r) => r.name === 'Apoc Mk I').stats);
  assert.equal(s.attacks[0].total, 227);           // 158.9 + 68.1
  assert.deepEqual(s.attacks[0].damage, { Puncture: 158.9, Slash: 68.1 });
  assert.equal(s.magazine, 1000);
  assert.equal(rows.find((r) => r.name === 'Apoc Mk I').wiki_url, `${WIKI}/Apoc`);
});

// ---------- parseRjArmamentDisplayName / resolveRjArmamentUniqueNames (import inventory.json) ----------
test('parseRjArmamentDisplayName — maison en préfixe + palier "MK <romain>", repli Sigma sans maison', () => {
  assert.deepEqual(parseRjArmamentDisplayName('Zetki Photor MK IV'), { family: 'Photor', house: 'Zetki', mk: 'IV' });
  assert.deepEqual(parseRjArmamentDisplayName('Tycho Seeker MK III'), { family: 'Tycho Seeker', house: 'Sigma', mk: 'III' });
  assert.deepEqual(parseRjArmamentDisplayName('Apoc MK I'), { family: 'Apoc', house: 'Sigma', mk: 'I' });
});
test('parseRjArmamentDisplayName — aucun palier (gabarit abstrait du wiki, jamais équipé) → mk null', () => {
  assert.deepEqual(parseRjArmamentDisplayName('Tunguska Cannon'), { family: 'Tunguska Cannon', house: 'Sigma', mk: null });
  assert.deepEqual(parseRjArmamentDisplayName('Photor'), { family: 'Photor', house: 'Sigma', mk: null });
});
test('resolveRjArmamentUniqueNames — clé "famille|maison|palier" → unique_name, sans palier ignoré', () => {
  const dict = {
    '/Lang/Wpn_ZektiBeamTierD': 'Zetki Photor MK IV',
    '/Lang/Wpn_MissileC': 'Tycho Seeker MK III',
    '/Lang/Wpn_BeamAbstract': 'Photor', // gabarit sans palier, jamais équipé
  };
  const exportRj = {
    '/Lotus/Weapons/CrewShip/Laser/Beam/ZektiRailJackBeamWeaponTierD': { name: '/Lang/Wpn_ZektiBeamTierD' },
    '/Lotus/Weapons/CrewShip/Missiles/MissleLauncherWeaponTierC': { name: '/Lang/Wpn_MissileC' },
    '/Lotus/Weapons/CrewShip/Laser/Beam/RailJackBeamWeapon': { name: '/Lang/Wpn_BeamAbstract' },
    '/Lotus/Weapons/CrewShip/Countermeasures/DecoyCountermeasure': { name: '/Lang/Missing' }, // clé absente du dict
  };
  const map = resolveRjArmamentUniqueNames(exportRj, dict);
  assert.equal(map.get('Photor|Zetki|IV'), '/Lotus/Weapons/CrewShip/Laser/Beam/ZektiRailJackBeamWeaponTierD');
  assert.equal(map.get('Tycho Seeker|Sigma|III'), '/Lotus/Weapons/CrewShip/Missiles/MissleLauncherWeaponTierC');
  assert.equal(map.size, 2); // ni le gabarit sans palier, ni l'entrée sans texte résolu
});
