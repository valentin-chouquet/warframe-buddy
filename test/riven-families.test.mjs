import test from 'node:test';
import assert from 'node:assert/strict';
import { RIVEN_WEAPON_FAMILIES, RIVEN_FAMILY_BY_COMPAT, familyKeyForCompat, familyKeyForUniqueName } from '../public/js/riven-families.mjs';

test('RIVEN_WEAPON_FAMILIES — famille Hek : 3 membres, tous des unique_names distincts', () => {
  const fam = RIVEN_WEAPON_FAMILIES.hek;
  assert.ok(fam);
  assert.equal(fam.members.length, 3);
  assert.equal(new Set(fam.members).size, 3);
});

test('familyKeyForCompat — parentName partagé DE → clé de famille, inconnu → null', () => {
  assert.equal(familyKeyForCompat('/Lotus/Weapons/Tenno/Shotgun/QuadShotgunBase'), 'hek');
  assert.equal(familyKeyForCompat('/Lotus/Weapons/Nowhere/Foo'), null);
  assert.equal(familyKeyForCompat(null), null);
  assert.equal(familyKeyForCompat(undefined), null);
});

test('familyKeyForUniqueName — chaque membre de la famille Hek retrouvé, arme hors famille → null', () => {
  assert.equal(familyKeyForUniqueName('/Lotus/Weapons/Tenno/Shotgun/QuadShotgun'), 'hek');
  assert.equal(familyKeyForUniqueName('/Lotus/Weapons/Syndicates/SteelMeridian/LongGuns/SMHek'), 'hek');
  assert.equal(familyKeyForUniqueName('/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Hek/KuvaHekWeapon'), 'hek');
  assert.equal(familyKeyForUniqueName('/Lotus/Weapons/Tenno/Rifle/Braton'), null);
  assert.equal(familyKeyForUniqueName(null), null);
});

test('RIVEN_FAMILY_BY_COMPAT — cohérent avec RIVEN_WEAPON_FAMILIES (aucune clé orpheline)', () => {
  for (const key of Object.values(RIVEN_FAMILY_BY_COMPAT)) {
    assert.ok(RIVEN_WEAPON_FAMILIES[key], `famille "${key}" référencée sans entrée RIVEN_WEAPON_FAMILIES`);
  }
});
