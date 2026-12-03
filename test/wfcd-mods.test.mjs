// test/wfcd-mods.test.mjs — Lecture du catalogue WFCD Mods.json (src/wfcd-mods.mjs, module PUR).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripDeTags, cleanName, tierText, modMaxStats, modLevelStats, pickCanonicalMods } from '../src/wfcd-mods.mjs';

test('stripDeTags — retire les balises DE, <LINE_SEPARATOR> → \\n, pas de lignes vides', () => {
  assert.equal(stripDeTags('<DT_PUNCTURE_COLOR>+120% Puncture'), '+120% Puncture');
  assert.equal(stripDeTags('+10% Damage<LINE_SEPARATOR>\n+5% Status'), '+10% Damage\n+5% Status');
  assert.equal(stripDeTags('<LOWER_IS_BETTER>-20% Reload'), '-20% Reload');
});

test('cleanName — retire le préfixe balisé de WFCD', () => {
  assert.equal(cleanName('<ARCHWING> Hyperion Thrusters'), 'Hyperion Thrusters');
  assert.equal(cleanName('  Serration '), 'Serration');
});

test('tierText — une ligne par stat, \\n littéraux rétablis, vide → null', () => {
  assert.equal(tierText({ stats: ['+15% Damage', '+5% Status Chance'] }), '+15% Damage\n+5% Status Chance');
  assert.equal(tierText({ stats: ['+10% Damage\\n+2% Crit'] }), '+10% Damage\n+2% Crit');
  assert.equal(tierText({ stats: [] }), null);
  assert.equal(tierText(null), null);
});

test('modMaxStats — dernier palier, repli sur la description', () => {
  const m = { levelStats: [{ stats: ['+15% Damage'] }, { stats: ['+30% Damage'] }] };
  assert.equal(modMaxStats(m), '+30% Damage');
  // Mod utilitaire sans levelStats → description nettoyée.
  assert.equal(modMaxStats({ description: '<ENERGY>Restores 25 Energy' }), 'Restores 25 Energy');
  assert.equal(modMaxStats({}), null);
});

test('modLevelStats — JSON de tous les paliers, index = rang ; aucun palier → null', () => {
  const m = { levelStats: [{ stats: ['+15% Damage'] }, { stats: ['+30% Damage'] }] };
  assert.deepEqual(JSON.parse(modLevelStats(m)), ['+15% Damage', '+30% Damage']);
  assert.equal(modLevelStats({ description: 'Utilitaire' }), null);
  assert.equal(modLevelStats({ levelStats: [] }), null);
});

// Le piège qui a produit un vrai bug : deux dédups différentes apparient `level_stats` et
// `max_stats` à des variantes WFCD différentes (Intensify héritait des paliers d'une variante
// montant à +55% alors que le mod plafonne à +30%). La règle canonique = le plus de drops, puis
// l'uniqueName le plus court.
test('pickCanonicalMods — garde le plus de drops, puis l\'uniqueName le plus court', () => {
  const mods = [
    { uniqueName: '/Mods/IntensifyBeginner', name: 'Intensify', drops: [], levelStats: [{ stats: ['+55%'] }] },
    { uniqueName: '/Mods/Intensify', name: 'Intensify', drops: [{ location: 'X' }], levelStats: [{ stats: ['+30%'] }] },
  ];
  assert.equal(pickCanonicalMods(mods).get('intensify').uniqueName, '/Mods/Intensify'); // + de drops gagne
  // À drops égaux, l'uniqueName le plus court (forme sans suffixe de palier) gagne.
  const tie = [
    { uniqueName: '/Mods/SerrationIntermediate', name: 'Serration', drops: [] },
    { uniqueName: '/Mods/Serration', name: 'Serration', drops: [] },
  ];
  assert.equal(pickCanonicalMods(tie).get('serration').uniqueName, '/Mods/Serration');
  // Prédicat d'exclusion (fantômes/mods retirés, cf. skipMod de l'enrich).
  assert.equal(pickCanonicalMods(tie, (m) => m.name === 'Serration').size, 0);
  // Entrées inexploitables ignorées sans crasher.
  assert.equal(pickCanonicalMods([{ name: 'Sans uniqueName' }, null]).size, 0);
});
