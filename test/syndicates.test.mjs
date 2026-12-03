// test/syndicates.test.mjs — Agrégation « offres par syndicat » (src/syndicates.mjs).
// Couvre : parsing tête/rang avec (vendeur), écart du bruit de mission (têtes hors map,
// « X/Y (Conclave) », Nokko), filtre revendable (tradable), dédup, ordre d'affichage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVendorLocation, groupSyndicateWares, rankTier, normName } from '../src/syndicates.mjs';

test('parseVendorLocation retire le (vendeur) et isole le rang', () => {
  assert.deepEqual(parseVendorLocation('Steel Meridian, General'), { head: 'Steel Meridian', rank: 'General' });
  assert.deepEqual(parseVendorLocation('The Holdfasts (Cavalero), Fallen'), { head: 'The Holdfasts', rank: 'Fallen' });
  assert.deepEqual(parseVendorLocation('Solaris United (The Business), Doer'), { head: 'Solaris United', rank: 'Doer' });
  assert.deepEqual(parseVendorLocation("Kahl's Garrison (Chipper), Fort"), { head: "Kahl's Garrison", rank: 'Fort' });
  assert.equal(parseVendorLocation('Void Angel'), null); // pas de virgule
  assert.equal(parseVendorLocation(null), null);
});

test('groupSyndicateWares regroupe par syndicat et garde l\'ordre canonique', () => {
  const rows = [
    { name: 'Abundant Mutation', kind: 'mod', tradable: 1, drops: [
      { location: 'Steel Meridian, General' }, { location: 'The Perrin Sequence, Partner' }] },
    { name: 'Cascadia Flare', kind: 'arcane', tradable: 1, drops: [
      { location: 'The Holdfasts (Cavalero), Watcher' }] },
  ];
  const out = groupSyndicateWares(rows);
  const heads = out.map((s) => s.head);
  // Steel Meridian avant The Perrin Sequence (ordre de SYNDICATE_VENDORS), Holdfasts après.
  assert.deepEqual(heads, ['Steel Meridian', 'The Perrin Sequence', 'The Holdfasts']);
  assert.equal(out[0].wares[0].name, 'Abundant Mutation');
  assert.equal(out[2].wares[0].kind, 'arcane');
});

test('écarte le bruit de mission (tête inconnue) et Nokko/Steel Path', () => {
  const rows = [
    { name: 'Air Recon', kind: 'mod', tradable: 1, drops: [
      { location: 'Conclave, Mistral' },                     // vrai standing → gardé
      { location: 'Saturn/Lunaro (Conclave), Rotation A' }] }, // drop de mission → écarté
    { name: 'Junk', kind: 'mod', tradable: 1, drops: [
      { location: 'Nokko: Weed The Gardens Rewards (Steel Path), Rotation C' }] },
  ];
  const out = groupSyndicateWares(rows);
  assert.equal(out.length, 1);
  assert.equal(out[0].head, 'Conclave');
  assert.equal(out[0].wares.length, 1);
  assert.equal(out[0].wares[0].name, 'Air Recon'); // une seule fois (le drop mission n'ajoute rien)
});

test('filtre le non-revendable (tradable=0), garde NULL/1', () => {
  const rows = [
    { name: 'Bound', kind: 'mod', tradable: 0, drops: [{ location: 'Ventkids, Glinty' }] },
    { name: 'Legacy', kind: 'mod', tradable: null, drops: [{ location: 'Ventkids, Glinty' }] },
    { name: 'Sellable', kind: 'mod', tradable: 1, drops: [{ location: 'Ventkids, Glinty' }] },
  ];
  const out = groupSyndicateWares(rows);
  assert.equal(out.length, 1);
  const names = out[0].wares.map((w) => w.name);
  assert.deepEqual(names, ['Legacy', 'Sellable']); // trié, 'Bound' exclu
});

test('drops en chaîne JSON tolérés, dédup par nom', () => {
  const rows = [
    { name: 'Dup', kind: 'mod', tradable: 1, drops: JSON.stringify([
      { location: 'Red Veil, Exalted' }, { location: 'Red Veil, Revered' }]) },
  ];
  const out = groupSyndicateWares(rows);
  assert.equal(out[0].wares.length, 1); // même nom → une entrée
});

test('rankTier suit l\'échelle de standing (bas→haut), null hors échelle', () => {
  assert.equal(rankTier('Steel Meridian', 'Brave'), 1);
  assert.equal(rankTier('Steel Meridian', 'General'), 5);
  assert.equal(rankTier('Steel Meridian', 'Nope'), null);
  assert.equal(rankTier('Cephalon Simaris', 'Ambush'), null); // pas d'échelle
});

test('groupe par rang (tier décroissant, rang le plus haut d\'abord) quand l\'échelle est connue', () => {
  const rows = [
    { name: 'Zeta', kind: 'mod', tradable: 1, drops: [{ location: 'Steel Meridian, General' }] },
    { name: 'Alpha', kind: 'mod', tradable: 1, drops: [{ location: 'Steel Meridian, General' }] },
    { name: 'Low', kind: 'mod', tradable: 1, drops: [{ location: 'Steel Meridian, Protector' }] },
  ];
  const h = groupSyndicateWares(rows)[0];
  assert.equal(h.grouped, true);
  // General (tier 5) avant Protector (tier 4) ; tier exposé sur chaque groupe ; tri par nom interne.
  assert.deepEqual(h.groups.map((g) => g.rank), ['General', 'Protector']);
  assert.deepEqual(h.groups.map((g) => g.tier), [5, 4]);
  assert.deepEqual(h.groups[0].wares.map((w) => w.name), ['Alpha', 'Zeta']);
});

test('rendu plat (un seul groupe rank:null) sans échelle ou rang unique', () => {
  const simaris = groupSyndicateWares([
    { name: 'A', kind: 'mod', tradable: 1, drops: [{ location: 'Cephalon Simaris, Ambush' }] },
    { name: 'B', kind: 'mod', tradable: 1, drops: [{ location: 'Cephalon Simaris, Botanist' }] },
  ])[0];
  assert.equal(simaris.grouped, false);
  assert.equal(simaris.groups.length, 1);
  assert.equal(simaris.groups[0].rank, null);
  // Rang unique (tout au même) → pas de groupement non plus.
  const oneRank = groupSyndicateWares([
    { name: 'A', kind: 'mod', tradable: 1, drops: [{ location: 'Steel Meridian, General' }] },
    { name: 'B', kind: 'mod', tradable: 1, drops: [{ location: 'Steel Meridian, General' }] },
  ])[0];
  assert.equal(oneRank.grouped, false);
});

test('normName replie casse, espaces et underscores', () => {
  assert.equal(normName('Restorative_Bond'), 'restorative bond');
  assert.equal(normName('  Archon  Continuity '), 'archon continuity');
  assert.equal(normName(null), '');
});

test('liste-blanche offeredNames écarte le bruit de drop non vendu', () => {
  const rows = [
    { name: 'Contagious Bond', kind: 'mod', tradable: 1, drops: [{ location: 'Entrati, Associate' }] },
    { name: 'Hunt', kind: 'mod', tradable: 1, drops: [{ location: 'Ostron (Hok), Kin' }] }, // precept, non vendu
  ];
  // Sans liste-blanche : les deux passent (repli, base non ré-enrichie).
  assert.equal(groupSyndicateWares(rows).flatMap((h) => h.wares).length, 2);
  // Avec liste-blanche (noms NORMALISÉS) : seul « Contagious Bond » (offert) subsiste, « Hunt » écarté.
  const offered = new Set(['contagious bond']);
  const out = groupSyndicateWares(rows, offered);
  const names = out.flatMap((h) => h.wares.map((w) => w.name));
  assert.deepEqual(names, ['Contagious Bond']);
});
