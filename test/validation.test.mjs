// test/validation.test.mjs — Validateurs purs du corps des requêtes (src/validation.mjs).
// Lancement : npm test   (node --test, zéro dépendance).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCustomTask, cleanShards, cleanTags, cleanIncarnonPerks,
  SHARD_COLORS, BUILD_TAGS,
} from '../src/validation.mjs';

test('normalizeCustomTask — rejette texte vide ou catégorie inconnue', () => {
  assert.equal(normalizeCustomTask(null), null);
  assert.equal(normalizeCustomTask({}), null);
  assert.equal(normalizeCustomTask({ text: '   ', category: 'daily' }), null);
  assert.equal(normalizeCustomTask({ text: 'ok', category: 'bogus' }), null);
});

test('normalizeCustomTask — daily/weekly : pas de période ni ref', () => {
  const t = normalizeCustomTask({ text: 'Sortie', category: 'daily', period: '8h' });
  assert.equal(t.text, 'Sortie');
  assert.equal(t.category, 'daily');
  assert.equal(t.period, null);
  assert.equal(t.ref, null);
});

test('normalizeCustomTask — other : période valide ancre une ref ISO', () => {
  const t = normalizeCustomTask({ text: 'Reset', category: 'other', period: '2D' });
  assert.equal(t.period, '2d'); // normalisé en minuscules
  assert.ok(t.ref && !Number.isNaN(Date.parse(t.ref)));
});

test('normalizeCustomTask — other : période invalide → null', () => {
  const t = normalizeCustomTask({ text: 'Reset', category: 'other', period: 'soon' });
  assert.equal(t.period, null);
  assert.equal(t.ref, null);
});

test('normalizeCustomTask — reset_hour (daily seul) borné 0-23, ignoré ailleurs', () => {
  assert.equal(normalizeCustomTask({ text: 'Baro', category: 'daily', reset_hour: '18' }).reset_hour, 18);
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', reset_hour: '0' }).reset_hour, 0);
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', reset_hour: '24' }).reset_hour, null); // hors 0-23
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', reset_hour: '' }).reset_hour, null);
  assert.equal(normalizeCustomTask({ text: 'x', category: 'weekly', reset_hour: '18' }).reset_hour, null); // pas daily
  assert.equal(normalizeCustomTask({ text: 'x', category: 'other', reset_hour: '18' }).reset_hour, null);
});

test('normalizeCustomTask — group_label : section perso nettoyée/tronquée, vide → null', () => {
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', group: '  Vendors  ' }).group_label, 'Vendors');
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', group: '' }).group_label, null);
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily' }).group_label, null);
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', group: 'z'.repeat(60) }).group_label.length, 40);
  // group == catégorie (rangement sous sa propre section native) = redondant → null
  assert.equal(normalizeCustomTask({ text: 'x', category: 'daily', group: 'Daily' }).group_label, null);
  assert.equal(normalizeCustomTask({ text: 'x', category: 'weekly', group: 'weekly' }).group_label, null);
  // group ≠ catégorie → conservé (route vers une autre section native ou perso)
  assert.equal(normalizeCustomTask({ text: 'x', category: 'other', group: 'Daily' }).group_label, 'Daily');
});

test('normalizeCustomTask — tronque et nettoie les champs optionnels', () => {
  const t = normalizeCustomTask({
    text: 'x'.repeat(400), category: 'weekly',
    location: '  Cetus  ', npc: '', info: 'y'.repeat(300),
  });
  assert.equal(t.text.length, 300);
  assert.equal(t.location, 'Cetus');
  assert.equal(t.npc, null);        // chaîne vide → null
  assert.equal(t.info.length, 200);
});

test('cleanShards — non-tableau → null', () => {
  assert.equal(cleanShards(null), null);
  assert.equal(cleanShards('crimson'), null);
  assert.equal(cleanShards({}), null);
});

test('cleanShards — garde les couleurs valides, normalise tauforged en 0/1', () => {
  const out = JSON.parse(cleanShards([{ c: 'crimson', t: true }, { c: 'azure' }]));
  assert.deepEqual(out, [{ c: 'crimson', t: 1 }, { c: 'azure', t: 0 }]);
});

test('cleanShards — couleur inconnue → slot null', () => {
  const out = JSON.parse(cleanShards([{ c: 'crimson', t: 1 }, { c: 'rainbow' }, { c: 'topaz' }]));
  assert.deepEqual(out, [{ c: 'crimson', t: 1 }, null, { c: 'topaz', t: 0 }]);
});

test('cleanShards — retire les slots vides en fin, plafonne à 5', () => {
  assert.equal(cleanShards([null, { c: 'bad' }]), null); // tout vide → null
  const out = JSON.parse(cleanShards([
    { c: 'amber' }, { c: 'emerald' }, { c: 'topaz' }, { c: 'violet' }, { c: 'azure' }, { c: 'crimson' },
  ]));
  assert.equal(out.length, 5); // 6ᵉ ignoré
});

test('cleanShards — couvre toutes les couleurs déclarées', () => {
  for (const c of SHARD_COLORS) {
    assert.deepEqual(JSON.parse(cleanShards([{ c, t: 0 }])), [{ c, t: 0 }]);
  }
});

test('cleanShards — garde un bonus valide pour la couleur, ignore un bonus étranger/inconnu', () => {
  assert.deepEqual(JSON.parse(cleanShards([{ c: 'crimson', t: 1, b: 'melee_cd' }])), [{ c: 'crimson', t: 1, b: 'melee_cd' }]);
  assert.deepEqual(JSON.parse(cleanShards([{ c: 'azure', t: 0, b: 'melee_cd' }])), [{ c: 'azure', t: 0 }]); // bonus d'une autre couleur
  assert.deepEqual(JSON.parse(cleanShards([{ c: 'amber', t: 0, b: 'nope' }])), [{ c: 'amber', t: 0 }]); // id inconnu
});

test('cleanTags — ne garde que les clés connues, dans l\'ordre fixe', () => {
  const out = JSON.parse(cleanTags(['arcane_unmaxed', 'mod_prime_missing', 'inventé']));
  assert.deepEqual(out, ['mod_prime_missing', 'arcane_unmaxed']); // ordre = BUILD_TAGS, intrus écarté
});

test('cleanTags — vide / non-tableau / aucune clé connue → null', () => {
  assert.equal(cleanTags(null), null);
  assert.equal(cleanTags([]), null);
  assert.equal(cleanTags(['nope']), null);
});

test('cleanTags — accepte chaque tag déclaré', () => {
  assert.equal(JSON.parse(cleanTags(BUILD_TAGS)).length, BUILD_TAGS.length);
});

const INC_CATALOG = [
  { tier: 'EVO1', options: [{ n: 'Sharpshooter', e: '...' }, { n: 'Deadhead', e: '...' }] },
  { tier: 'EVO2', options: ['Legacy String'] }, // ancien format (chaîne nue) toléré
];

test('cleanIncarnonPerks — sans catalogue → null', () => {
  assert.equal(cleanIncarnonPerks({ EVO1: 'Sharpshooter' }, null), null);
  assert.equal(cleanIncarnonPerks({ EVO1: 'Sharpshooter' }, []), null);
  assert.equal(cleanIncarnonPerks(null, INC_CATALOG), null);
});

test('cleanIncarnonPerks — ne garde que paliers et options valides', () => {
  const out = JSON.parse(cleanIncarnonPerks(
    { EVO1: 'Deadhead', EVO2: 'Legacy String', EVO3: 'Ghost' }, INC_CATALOG));
  assert.deepEqual(out, { EVO1: 'Deadhead', EVO2: 'Legacy String' }); // EVO3 hors catalogue
});

test('cleanIncarnonPerks — option inexistante dans le palier → ignorée', () => {
  assert.equal(cleanIncarnonPerks({ EVO1: 'NotAnOption' }, INC_CATALOG), null);
});
