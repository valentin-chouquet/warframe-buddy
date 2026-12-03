import test from 'node:test';
import assert from 'node:assert/strict';
import { modFamily, MOD_FAMILIES } from '../public/js/mod-family.mjs';

test('reconnaît les cinq familles par préfixe', () => {
  assert.equal(modFamily('Galvanized Chamber'), 'galvanized');
  assert.equal(modFamily('Amalgam Barrel Diffusion'), 'amalgam');
  assert.equal(modFamily('Umbral Vitality'), 'umbral');
  assert.equal(modFamily('Archon Vitality'), 'archon');
  assert.equal(modFamily('Primed Flow'), 'primed');
});

test('mod ordinaire = pas de famille (cadre de sa rareté)', () => {
  for (const n of ['Vitality', 'Serration', 'Flow', 'Blind Rage', 'Steel Charge'])
    assert.equal(modFamily(n), null, n);
});

// Le préfixe doit être un MOT, pas une sous-chaîne : un mod dont le nom commence par les mêmes
// lettres n'appartient pas à la famille.
test('préfixe collé ou partiel ne compte pas', () => {
  assert.equal(modFamily('Primer'), null);
  assert.equal(modFamily('Archonic'), null);
  assert.equal(modFamily('Deep Freeze Amalgam'), null); // famille = préfixe, jamais suffixe
});

test('entrées vides tolérées', () => {
  for (const v of [null, undefined, '']) assert.equal(modFamily(v), null);
});

test('casse indifférente', () => {
  assert.equal(modFamily('PRIMED FLOW'), 'primed');
  assert.equal(modFamily('galvanized shot'), 'galvanized');
});

test('MOD_FAMILIES liste les cinq familles', () => {
  assert.deepEqual([...MOD_FAMILIES].sort(),
    ['amalgam', 'archon', 'galvanized', 'primed', 'umbral']);
});
