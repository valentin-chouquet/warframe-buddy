import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFlavourText, resolveSigilRealNames } from '../src/de-flavour-resolve.mjs';

test('normalizeFlavourText — casse, apostrophe typographique, espaces', () => {
  assert.equal(normalizeFlavourText('Plague-bearer'), normalizeFlavourText('Plague-Bearer'));
  assert.equal(normalizeFlavourText('90’s Kid'), normalizeFlavourText("90's Kid"));
  assert.equal(normalizeFlavourText('  Big   Spender '), 'big spender');
});

test('resolveSigilRealNames — texte brut sans balisage TITLE_START', () => {
  const exportCustoms = {
    '/Lotus/Upgrades/Skins/Sigils/Syndicate/CaviaRankFive': { name: '/Lotus/Language/Sigils/CaviaRankFiveSigilName' },
    '/Lotus/Upgrades/Skins/LunarNewYear/LNY2024DragonSigil': { name: '/Lotus/Language/Sigils/LNY2024DragonSigilName' },
    '/Lotus/Upgrades/Skins/Warframe/SomeSkin': { name: '/Lotus/Language/Skins/SomeSkinName' }, // pas un sigil
  };
  const dict = {
    '/Lotus/Language/Sigils/CaviaRankFiveSigilName': 'Cavia Illuminate Sigil',
    '/Lotus/Language/Sigils/LNY2024DragonSigilName': 'Lunar Renewal Soar Sigil',
    '/Lotus/Language/Skins/SomeSkinName': 'Some Skin',
  };
  const map = resolveSigilRealNames(exportCustoms, dict);
  assert.equal(map.size, 2);
  assert.equal(map.get('cavia illuminate sigil'), '/Lotus/Upgrades/Skins/Sigils/Syndicate/CaviaRankFive');
  assert.equal(map.get('lunar renewal soar sigil'), '/Lotus/Upgrades/Skins/LunarNewYear/LNY2024DragonSigil');
});

test('resolveSigilRealNames — entrées vides/invalides tolérées', () => {
  assert.equal(resolveSigilRealNames(null, {}).size, 0);
  assert.equal(resolveSigilRealNames({}, null).size, 0);
});
