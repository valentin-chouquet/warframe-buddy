// Fixture = extrait RÉEL de WFCD Glyphs.json (capturé lors de l'implémentation, 2026-08-31).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLYPH_ORDER, parseGlyphsWfcd } from '../src/glyphs.mjs';

const WFCD_GLYPHS = [
  {
    uniqueName: '/Lotus/Types/StoreItems/AvatarImages/FanChannel/AvatarImageChromaPrimePartner',
    name: '-Chroma- Prime Partner Glyph', description: 'A Glyph for your profile.',
    imageName: 'PartnerChromaPrime.png', category: 'Glyphs', type: 'Glyph',
  },
  {
    uniqueName: '/Lotus/Types/StoreItems/AvatarImages/Warframes/AvatarImageExcalibur',
    name: 'Excalibur Glyph', description: 'A glyph depicting Excalibur.',
    imageName: 'ExcaliburAvatar.png', category: 'Glyphs', type: 'Glyph',
  },
  {
    uniqueName: '/Lotus/Types/StoreItems/AvatarImages/ImageLokiDeluxe',
    name: 'Loki Knave Glyph', description: 'A glyph depicting Loki Knave.',
    imageName: 'LokiAvatarDeluxe.png', category: 'Glyphs', type: 'Glyph',
  },
  // Sans image → écarté (repli honnête, rien à afficher).
  { uniqueName: '/Lotus/Types/StoreItems/AvatarImages/Primes/AvatarImageNoImage', name: 'No Image Glyph' },
];

test('parseGlyphsWfcd — écarte les partenaires Twitch (FanChannel), garde un glyph SANS sous-dossier en Other', () => {
  const rows = parseGlyphsWfcd(WFCD_GLYPHS);
  assert.equal(rows.length, 2);
  const excal = rows.find((r) => r.name === 'Excalibur Glyph');
  assert.equal(excal.category, 'Warframes');
  assert.equal(excal.image_name, 'ExcaliburAvatar.png');
  assert.equal(excal.unique_name, '/Lotus/Types/StoreItems/AvatarImages/Warframes/AvatarImageExcalibur');
  // Bug corrigé 2026-09-01 : la majorité des vrais glyphs WFCD n'ont AUCUN sous-dossier
  // (`/AvatarImages/<Nom>` direct) — l'ancien regex à 2 slashes les rejetait tous à tort.
  const loki = rows.find((r) => r.name === 'Loki Knave Glyph');
  assert.ok(loki, 'glyph plat (sans sous-dossier) doit être gardé');
  assert.equal(loki.category, 'Other');
  assert.equal(loki.image_name, 'LokiAvatarDeluxe.png');
});
test('parseGlyphsWfcd — écarte un sous-dossier connu mais hors GLYPH_ORDER (Sony)', () => {
  const rows = parseGlyphsWfcd([{
    uniqueName: '/Lotus/Types/StoreItems/AvatarImages/Sony/AvatarImageOkinaGlyph',
    name: 'Mesa Okina Glyph', imageName: 'OkinaGlyph.png',
  }]);
  assert.equal(rows.length, 0);
});
test('parseGlyphsWfcd — écarte un enregistrement sans imageName (repli honnête)', () => {
  const rows = parseGlyphsWfcd([{ uniqueName: '/Lotus/Types/StoreItems/AvatarImages/Primes/X', name: 'X' }]);
  assert.equal(rows.length, 0);
});
test('GLYPH_ORDER — 8 catégories du jeu + Other (catch-all sans sous-dossier), aucune partenaire', () => {
  assert.equal(GLYPH_ORDER.length, 9);
  assert.ok(!GLYPH_ORDER.includes('FanChannel'));
  assert.ok(!GLYPH_ORDER.includes('Sony'));
  assert.ok(GLYPH_ORDER.includes('Other'));
});
