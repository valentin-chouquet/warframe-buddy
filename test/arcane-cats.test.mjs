// test/arcane-cats.test.mjs — catégorisation d'affichage des arcanes (src/arcane-cats.mjs),
// calée sur les filtres réels de la console d'arcanes du jeu. Les libellés testés sont les valeurs
// RÉELLES du champ `Type` du wiki (Module:Arcane/data → colonne game_type) et, en repli, celles de
// `arcane.type` (WFCD).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arcaneCategory, ARCANE_CATEGORY_KEYS, ARCANE_CATEGORIES } from '../src/arcane-cats.mjs';

test('arcaneCategory — un libellé de filtre in-game par bucket', () => {
  assert.equal(arcaneCategory('Warframe'), 'warframe');              // Arcane Energize
  assert.equal(arcaneCategory('Operator'), 'operator');              // Magus …
  assert.equal(arcaneCategory('Amp'), 'amp');                        // Virtuos / Eternal …
  assert.equal(arcaneCategory('Tektolyst Artifacts'), 'tektolyst');  // Zid-An … (absentes de WFCD)
  assert.equal(arcaneCategory('Secondary'), 'secondary');
  assert.equal(arcaneCategory('Melee'), 'melee');
  assert.equal(arcaneCategory('Kitgun'), 'kitgun');                  // Pax …
  assert.equal(arcaneCategory('Zaw'), 'zaw');                        // Exodia …
});

test('arcaneCategory — Primary absorbe Bow et Shotgun (un seul filtre in-game)', () => {
  assert.equal(arcaneCategory('Primary'), 'primary');
  assert.equal(arcaneCategory('Bow'), 'primary');
  assert.equal(arcaneCategory('Shotgun'), 'primary');
});

test('arcaneCategory — repli sur les libellés WFCD (base non ré-enrichie, game_type vide)', () => {
  assert.equal(arcaneCategory('Warframe Arcane'), 'warframe');
  assert.equal(arcaneCategory('Zaw Arcane'), 'zaw');
  assert.equal(arcaneCategory('Shotgun Arcane'), 'primary');
  assert.equal(arcaneCategory('Tektolyst Artifact Arcane'), 'tektolyst');
});

test('arcaneCategory — hors console du jeu → null (masquée)', () => {
  assert.equal(arcaneCategory('Arcane'), null);   // les 7 héritées des Trials (Arcane Defense…)
  assert.equal(arcaneCategory(null), null);       // game_type NULL = absente de la console
  assert.equal(arcaneCategory(''), null);
  assert.equal(arcaneCategory(undefined), null);
  assert.equal(arcaneCategory('Sentinel Arcane'), null); // type inconnu → jamais inventer un bucket
});

test('arcaneCategory — ne renvoie jamais une clé non déclarée ; ordre = ordre du jeu', () => {
  for (const t of ['Warframe', 'Tektolyst Artifacts', 'Bow', 'Arcane', null]) {
    const c = arcaneCategory(t);
    assert.ok(c === null || ARCANE_CATEGORY_KEYS.includes(c));
  }
  assert.equal(new Set(ARCANE_CATEGORY_KEYS).size, ARCANE_CATEGORIES.length); // pas de doublon
  // Ordre relevé en jeu : Warframe / Operator / Amps / Tektolyst / Primary / Secondary / Melee /
  // Kitgun / Zaws (All et Incomplete ne sont pas des catégories : filtre d'état, cf. front).
  assert.deepEqual(ARCANE_CATEGORY_KEYS,
    ['warframe', 'operator', 'amp', 'tektolyst', 'primary', 'secondary', 'melee', 'kitgun', 'zaw']);
});
