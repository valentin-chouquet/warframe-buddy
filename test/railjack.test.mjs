// test/railjack.test.mjs — Normalisation de la configuration Railjack (src/railjack.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanRailjack, emptyRailjack, RJ_CATALOG,
  RJ_ARM_SLOTS, RJ_COMP_SLOTS, RJ_CREW_SLOTS, RJ_COMP_MAX, RJ_COMPETENCIES,
  RJ_TRAITS, RJ_ELITES, RJ_PLEXUS_SLOT_KEYS, RJ_PLEXUS_NATIVE_POLARITIES, rjArmHouses, rjArmMks, rjVariantName,
  plexusIntegratedSlotAtPosition,
} from '../src/railjack.mjs';

test('emptyRailjack — structure bien formée, tout vide', () => {
  const e = emptyRailjack();
  assert.deepEqual(Object.keys(e.armaments).sort(), RJ_ARM_SLOTS.map((s) => s.key).sort());
  assert.deepEqual(Object.keys(e.components).sort(), RJ_COMP_SLOTS.map((s) => s.key).sort());
  assert.equal(e.crew.length, RJ_CREW_SLOTS);
  assert.ok(RJ_ARM_SLOTS.every((s) => e.armaments[s.key] === null));
  assert.ok(e.crew.every((c) => c === null));
});

test('cleanRailjack — corps absurde → config vide valide', () => {
  assert.deepEqual(cleanRailjack(null), emptyRailjack());
  assert.deepEqual(cleanRailjack('garbage'), emptyRailjack());
});

test('cleanRailjack — armement : modèle inconnu → emplacement null', () => {
  const out = cleanRailjack({ armaments: { turret: { model: 'NotAGun', house: 'Vidar', mk: 'II' } } });
  assert.equal(out.armaments.turret, null);
});

test('cleanRailjack — armement valide, maison/MK invalides → défauts Sigma/III', () => {
  const out = cleanRailjack({ armaments: { turret: { model: 'Apoc', house: 'Bogus', mk: 'IX' } } });
  assert.deepEqual(out.armaments.turret, { model: 'Apoc', house: 'Sigma', mk: 'III' });
});

// Le jeu écrit « Zetki » (et non « Zekti », faute historique de ce code) : la maison mal
// orthographiée ne doit PAS passer, sinon elle traverse jusqu'à la base.
test('cleanRailjack — maison : « Zetki » accepté, « Zekti » rejeté', () => {
  assert.equal(cleanRailjack({ armaments: { turret: { model: 'Apoc', house: 'Zetki', mk: 'IV' } } }).armaments.turret.house, 'Zetki');
  assert.equal(cleanRailjack({ armaments: { turret: { model: 'Apoc', house: 'Zekti', mk: 'III' } } }).armaments.turret.house, 'Sigma');
});

// Mk IV n'existe QUE chez les maisons : le Sigma s'arrête à Mk III (vérifié wiki).
test('cleanRailjack — Sigma n\'a pas de Mk IV → replié sur son dernier palier', () => {
  const out = cleanRailjack({ armaments: { turret: { model: 'Apoc', house: 'Sigma', mk: 'IV' } } });
  assert.deepEqual(out.armaments.turret, { model: 'Apoc', house: 'Sigma', mk: 'III' });
  assert.equal(cleanRailjack({ armaments: { turret: { model: 'Apoc', house: 'Vidar', mk: 'IV' } } }).armaments.turret.mk, 'IV');
});

// Galvarc (Ordnance, PAS une tourelle — cf. src/railjack.mjs) et les autres ordonnances
// n'existent qu'en Sigma : demander une maison pour elles est un non-sens que le modèle doit
// ramener à Sigma.
test('cleanRailjack — famille Sigma-only : maison de maison refusée', () => {
  assert.equal(cleanRailjack({ armaments: { ordnance: { model: 'Galvarc', house: 'Zetki', mk: 'III' } } }).armaments.ordnance.house, 'Sigma');
  assert.equal(cleanRailjack({ armaments: { ordnance: { model: 'Milati', house: 'Lavan', mk: 'III' } } }).armaments.ordnance.house, 'Sigma');
});

// L'artillerie avant est FIXE : un seul canon, ni maison ni palier.
test('cleanRailjack — artillerie : ni maison ni MK', () => {
  const out = cleanRailjack({ armaments: { artillery: { model: 'Tunguska Cannon', house: 'Zetki', mk: 'IV' } } });
  assert.deepEqual(out.armaments.artillery, { model: 'Tunguska Cannon', house: 'Sigma', mk: null });
});

test('rjVariantName — nomme la variante comme le wiki', () => {
  assert.equal(rjVariantName('turret', 'Apoc', 'Zetki', 'IV'), 'Zetki Apoc Mk IV');
  assert.equal(rjVariantName('turret', 'Apoc', 'Sigma', 'III'), 'Apoc Mk III');   // Sigma non préfixé
  assert.equal(rjVariantName('artillery', 'Tunguska Cannon', 'Sigma', null), 'Tunguska Cannon');
});

test('rjArmHouses / rjArmMks — disponibilité réelle', () => {
  assert.deepEqual(rjArmHouses('turret', 'Galvarc'), ['Sigma']);
  assert.equal(rjArmHouses('turret', 'Apoc').length, 4);
  assert.deepEqual(rjArmMks('Sigma'), ['I', 'II', 'III']);
  assert.deepEqual(rjArmMks('Zetki'), ['I', 'II', 'III', 'IV']);
});

test('cleanRailjack — composant : ni maison ni MK valides → null', () => {
  assert.equal(cleanRailjack({ components: { reactor: { house: 'x', mk: 'y' } } }).components.reactor, null);
});

test('cleanRailjack — composant : maison seule suffit, MK comble en défaut', () => {
  const out = cleanRailjack({ components: { reactor: { house: 'Zetki' } } });
  assert.deepEqual(out.components.reactor, { house: 'Zetki', mk: 'III' });
});

// Les composants s'arrêtent au Mk III : pas de Mk IV côté coque (vérifié wiki).
test('cleanRailjack — composant : pas de Mk IV', () => {
  assert.equal(cleanRailjack({ components: { reactor: { house: 'Vidar', mk: 'IV' } } }).components.reactor.mk, 'III');
});

test('cleanRailjack — équipage : slot totalement vide → null', () => {
  const out = cleanRailjack({ crew: [{ name: '', role: null, comp: {} }] });
  assert.equal(out.crew[0], null);
});

test('cleanRailjack — équipage : nom tronqué, rôle validé, compétences clampées', () => {
  const out = cleanRailjack({ crew: [{
    name: 'n'.repeat(60), role: 'Pilot',
    comp: { piloting: 9, gunnery: -3, repair: 2.6 },
  }] });
  const c = out.crew[0];
  assert.equal(c.name.length, 40);
  assert.equal(c.role, 'Pilot');
  assert.equal(c.comp.piloting, RJ_COMP_MAX); // 9 → plafonné à 5
  assert.equal(c.comp.gunnery, 0);            // négatif → 0
  assert.equal(c.comp.repair, 3);             // 2.6 → arrondi
  assert.equal(c.comp.combat, 0);             // absent → 0
});

test('cleanRailjack — rôle inconnu rejeté mais slot gardé si compétences présentes', () => {
  const out = cleanRailjack({ crew: [{ name: '', role: 'Captain', comp: { combat: 4 } }] });
  assert.equal(out.crew[0].role, null);
  assert.equal(out.crew[0].comp.combat, 4);
});

test('cleanRailjack — équipage toujours aligné sur RJ_CREW_SLOTS', () => {
  const tooMany = Array.from({ length: 10 }, () => ({ name: 'x', role: 'Gunner', comp: {} }));
  assert.equal(cleanRailjack({ crew: tooMany }).crew.length, RJ_CREW_SLOTS);
});

// --- Équipage : traits & compétences ---

// CINQ compétences, pas six : « Engineering » n'existe pas en jeu (c'est Repair).
test('RJ_COMPETENCIES — 5 compétences, barème à 6 rangs (0..5)', () => {
  assert.deepEqual(RJ_COMPETENCIES.map((c) => c.key), ['piloting', 'gunnery', 'repair', 'combat', 'endurance']);
  for (const c of RJ_COMPETENCIES) {
    for (const e of c.effects) {
      assert.equal(e.values.length, RJ_COMP_MAX + 1, `${c.key}/${e.stat}`);
      assert.equal(e.values[0], 0, `${c.key}/${e.stat} : le rang 0 ne rapporte rien`);
    }
  }
});

test('cleanRailjack — trait : clé connue gardée, inconnue rejetée', () => {
  assert.equal(cleanRailjack({ crew: [{ trait: 'vampiric' }] }).crew[0].trait, 'vampiric');
  assert.equal(cleanRailjack({ crew: [{ trait: 'nope', comp: { combat: 1 } }] }).crew[0].trait, null);
});

// Un trait seul suffit à « poster » un membre : sinon un slot où l'on n'a choisi qu'un passif
// serait effacé au rechargement.
test('cleanRailjack — un trait seul garde le slot', () => {
  assert.notEqual(cleanRailjack({ crew: [{ trait: 'bulwark' }] }).crew[0], null);
});

test('RJ_TRAITS / RJ_ELITES — cohérents avec les compétences', () => {
  const comps = new Set(RJ_COMPETENCIES.map((c) => c.key));
  for (const t of RJ_TRAITS) assert.ok(comps.has(t.comp), `trait ${t.key} → compétence inconnue`);
  const traits = new Set(RJ_TRAITS.map((t) => t.key));
  const comps2 = new Set(RJ_COMPETENCIES.map((c) => c.key));
  for (const e of RJ_ELITES) {
    assert.ok(traits.has(e.trait), `élite ${e.key} → trait inconnu`);
    for (const k of Object.keys(e.comp)) assert.ok(comps2.has(k), `élite ${e.key} → compétence ${k} inconnue`);
  }
  // La règle « le trait vient de la compétence dominante » ne vaut que pour les élites TIRÉS
  // chez Ticker. Les élites UNIQUES sont écrits à la main par DE et s'en écartent : Latrox Une
  // domine en Repair mais porte un trait d'Endurance (vérifié wiki). D'où un picker qui
  // n'INTERDIT pas un trait hors dominante — il le signale seulement (cf. rjRenderTraits).
  const latrox = RJ_ELITES.find((e) => e.key === 'latrox_une');
  assert.equal(latrox.comp.repair, 5);
  assert.equal(RJ_TRAITS.find((t) => t.key === latrox.trait).comp, 'endurance');
});

// --- Plexus ---

test('cleanRailjack — plexus : slot inconnu et id absurde écartés', () => {
  const out = cleanRailjack({ plexus: { mods: {
    i1: { id: 12, rank: 3 },
    nope: { id: 5, rank: 0 },
    i2: { id: 0 }, i3: { id: 'x' },
  } } });
  assert.deepEqual(Object.keys(out.plexus.mods), ['i1']);
  assert.deepEqual(out.plexus.mods.i1, { id: 12, rank: 3 });
});

test('cleanRailjack — plexus : polarité validée, rang borné', () => {
  const out = cleanRailjack({ plexus: {
    mods: { i1: { id: 3, rank: 99, polarity: 'madurai' }, i2: { id: 4, rank: -2, polarity: 'bogus' } },
    polarities: { i1: 'naramon', aura: 'nope', zzz: 'madurai' },
  } });
  assert.equal(out.plexus.mods.i1.rank, 10);
  assert.equal(out.plexus.mods.i1.polarity, 'madurai');
  assert.equal(out.plexus.mods.i2.rank, 0);
  assert.equal(out.plexus.mods.i2.polarity, undefined);
  assert.deepEqual(out.plexus.polarities, { i1: 'naramon' });
});

test('RJ_PLEXUS_SLOT_KEYS — 8 integrated + aura + 3 battle + 3 tactical', () => {
  assert.equal(RJ_PLEXUS_SLOT_KEYS.length, 15);
  assert.equal(new Set(RJ_PLEXUS_SLOT_KEYS).size, 15);
  assert.deepEqual(RJ_CATALOG.plexusSlots.filter((s) => s.kind === 'integrated').length, 8);
  assert.equal(RJ_CATALOG.plexusSlots.filter((s) => s.kind === 'aura').length, 1);
  // Les polarités natives se posent sur des slots qui existent.
  for (const k of Object.keys(RJ_CATALOG.plexusNativePolarities)) assert.ok(RJ_PLEXUS_SLOT_KEYS.includes(k));
});

test('RJ_PLEXUS_NATIVE_POLARITIES — i2/i3/i5, PAS i1/i2/i3 (bug réel corrigé 2026-09-07, vérifié en recalculant le coût des 8 mods d\'une vraie capture)', () => {
  // L'ex-placement « 3 premiers Integrated » (i1/i2/i3) était un pari jamais vérifié — recalcul
  // du coût (`polarityCost`, core.mjs) des 8 mods d'un vrai compte contre les valeurs affichées
  // EN JEU isole 3 slots à coût demi (natif présent, matchant la polarité PROPRE du mod qui y est
  // posé) : i2/i3/i5 — jamais i1/i2/i3.
  assert.deepEqual(RJ_PLEXUS_NATIVE_POLARITIES, { i2: 'vazarin', i3: 'madurai', i5: 'naramon' });
  assert.equal(RJ_PLEXUS_NATIVE_POLARITIES.i1, undefined);
});

test('emptyRailjack — plexus vide bien formé', () => {
  assert.deepEqual(emptyRailjack().plexus, { mods: {}, polarities: {} });
});

test('RJ_CATALOG — sérialisable et cohérent', () => {
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(RJ_CATALOG)));
  assert.equal(RJ_CATALOG.crewSlots, RJ_CREW_SLOTS);
  assert.equal(RJ_CATALOG.compMax, RJ_COMP_MAX);
});

test('plexusIntegratedSlotAtPosition — position brute 0 du bloc Integrated (offset 6) → i8, position 7 → i1 (RENVERSÉ, cf. gen(n) des armes), 2026-09-07 fixture tirée d\'une vraie capture (8 mods d\'un compte réel, offset 6..13)', () => {
  // Ordre brut réel : Ion Burn(6) Section Density(7) Crimson Fugue(8) Cruising Speed(9)
  // Hyperstrike(10) Warhead(11) Conic Nozzle(12) Predator(13) → slots i8..i1 dans cet ordre,
  // exactement l'inverse visuel de la capture (Predator/Conic Nozzle/Warhead/Hyperstrike en
  // ligne 1, Cruising Speed/Crimson Fugue/Section Density/Ion Burn en ligne 2).
  assert.equal(plexusIntegratedSlotAtPosition(6), 'i8');
  assert.equal(plexusIntegratedSlotAtPosition(7), 'i7');
  assert.equal(plexusIntegratedSlotAtPosition(8), 'i6');
  assert.equal(plexusIntegratedSlotAtPosition(9), 'i5');
  assert.equal(plexusIntegratedSlotAtPosition(10), 'i4');
  assert.equal(plexusIntegratedSlotAtPosition(11), 'i3');
  assert.equal(plexusIntegratedSlotAtPosition(12), 'i2');
  assert.equal(plexusIntegratedSlotAtPosition(13), 'i1');
});
test('plexusIntegratedSlotAtPosition — hors du bloc (Battle/Tactical avant, Aura après) → null', () => {
  for (let i = 0; i < 6; i++) assert.equal(plexusIntegratedSlotAtPosition(i), null);
  assert.equal(plexusIntegratedSlotAtPosition(14), null);
  assert.equal(plexusIntegratedSlotAtPosition(20), null);
});
test('plexusIntegratedSlotAtPosition — robuste à un slot VIDE au milieu du bloc (position brute préservée, pas un compteur séquentiel)', () => {
  // Si la position brute 9 (i5) est vide/absente (oid null, skip côté caller), les positions
  // SUIVANTES (10..13) gardent leur VRAI slot (i4..i1) — jamais décalées d'un cran comme le
  // ferait un compteur « Nᵉ mod Integrated rencontré ».
  assert.equal(plexusIntegratedSlotAtPosition(10), 'i4');
  assert.equal(plexusIntegratedSlotAtPosition(13), 'i1');
});
