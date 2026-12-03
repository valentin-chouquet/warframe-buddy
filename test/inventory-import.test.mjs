import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  inventoryOwnedUniqueNames, collectUpgradeLevels, collectRivenFingerprints,
  decodeRivenFingerprint, decodeRivenFingerprintShell, RIVEN_AP_POLARITY,
  collectOwnedCosmeticNames, collectOwnedFlavourNames, collectModularAssemblies, collectModularConfigs, collectKuvaBonusFingerprints, decodeKuvaBonusPct,
  collectInstalledIncarnonNames, collectIncarnonRanks, collectOwnedIncarnonUnlockerNames, collectHelminthConsumedNames,
  collectBuiltWeaponUniqueNames,
  CONFIG_SCAN_ARRAYS, instanceIdToItemType, collectRealConfigs, collectNamedWarframeLoadouts, collectNamedVehicleLoadouts,
  tektolystUniqueNameFromAntiqueType, beastClawsUniqueNameFromPetWeaponType, resolveArchonShardSlot,
  collectRailjackArmaments, collectRailjackComponents, collectRailjackPlexus, collectRailjackCrew,
} from '../src/inventory-import.mjs';
import { buffRaw, curseRaw, displayFromRaw, rivenIntToFloat } from '../public/js/riven-grade.mjs';

// Fixture synthétique reprenant la FORME réelle d'un dump d'inventaire authentifié (LoadOutInventory
// plat, top-level) — jamais le vrai fichier d'un joueur, juste sa structure. Un seul exemplaire par
// famille suffit à couvrir chaque chemin de parsing.
const inv = {
  XPInfo: [{ ItemType: '/Lotus/Powersuits/Frost/FrostPrime', XP: 1 }, { ItemType: '/Lotus/Weapons/Sold/OldWeapon', XP: 1 }],
  Suits: [{ ItemType: '/Lotus/Powersuits/Frost/FrostPrime', ItemId: { $oid: 'a' } }],
  LongGuns: [{ ItemType: '/Lotus/Weapons/Tenno/LongGuns/Braton/Braton', ItemId: { $oid: 'b' } }],
  RawUpgrades: [
    { ItemCount: 1575, ItemType: '/Lotus/Upgrades/Mods/Warframe/AvatarShieldMaxMod' }, // jamais fusionné (rank 0 implicite)
  ],
  Upgrades: [
    { ItemType: '/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod', UpgradeFingerprint: '{"lvl":6}', ItemId: { $oid: 'c' } },
    { ItemType: '/Lotus/Upgrades/CosmeticEnhancers/Defensive/GolemArcaneShieldRegenOnDamage', UpgradeFingerprint: '{"lvl":5}', ItemId: { $oid: 'd' } },
    // riven réel (forme calquée sur un dump authentique) : Shotgun, 3 buffs, 0 curse, lvl omis (rang 0)
    {
      ItemType: '/Lotus/Upgrades/Mods/Randomized/LotusShotgunRandomModRare',
      UpgradeFingerprint: JSON.stringify({
        compat: '/Lotus/Weapons/Tenno/LongGuns/RevenantShotgun/RevenantShotgun',
        lim: 146530279, lvlReq: 10, rerolls: 8, pol: 'AP_ATTACK',
        buffs: [
          { Tag: 'WeaponFireIterationsMod', Value: 152812387 },
          { Tag: 'WeaponAmmoMaxMod', Value: 1059167380 },
          { Tag: 'WeaponCritDamageMod', Value: 120770296 },
        ],
        curses: [],
      }),
      ItemId: { $oid: 'e' },
    },
  ],
};

test('inventoryOwnedUniqueNames — XPInfo (historique) ∪ équipement actuel', () => {
  const names = inventoryOwnedUniqueNames(inv);
  assert.ok(names.has('/Lotus/Powersuits/Frost/FrostPrime'));
  assert.ok(names.has('/Lotus/Weapons/Tenno/LongGuns/Braton/Braton')); // dans Suits/LongGuns, pas XPInfo
  assert.ok(names.has('/Lotus/Weapons/Sold/OldWeapon')); // maîtrisé un jour mais plus dans l'inventaire actuel
});

test('collectUpgradeLevels — RawUpgrades (count seul, rang 0 implicite) + Upgrades (rang réel)', () => {
  const levels = collectUpgradeLevels(inv);
  const shield = levels.get('/Lotus/Upgrades/Mods/Warframe/AvatarShieldMaxMod');
  assert.equal(shield.count, 1575);
  assert.equal(shield.maxLvl, null); // jamais vu dans Upgrades → jamais fusionné
  const health = levels.get('/Lotus/Upgrades/Mods/Warframe/AvatarHealthMaxMod');
  assert.equal(health.maxLvl, 6);
  const arcane = levels.get('/Lotus/Upgrades/CosmeticEnhancers/Defensive/GolemArcaneShieldRegenOnDamage');
  assert.equal(arcane.maxLvl, 5);
});

test('collectUpgradeLevels — un fingerprint riven (buffs[]) est EXCLU (pas un mod/arcane normal)', () => {
  const levels = collectUpgradeLevels(inv);
  assert.equal(levels.has('/Lotus/Upgrades/Mods/Randomized/LotusShotgunRandomModRare'), false);
});

test('collectRivenFingerprints — un seul riven trouvé, buffs/curses/pol/rerolls corrects', () => {
  const rivens = collectRivenFingerprints(inv);
  assert.equal(rivens.length, 1);
  const r = rivens[0];
  assert.equal(r.rivenType, 'LotusShotgunRandomModRare');
  assert.equal(r.compat, '/Lotus/Weapons/Tenno/LongGuns/RevenantShotgun/RevenantShotgun');
  assert.equal(r.rerolls, 8);
  assert.equal(r.lvl, 0); // absent du fingerprint → rang jamais fusionné
  assert.equal(r.buffs.length, 3);
  assert.equal(r.curses.length, 0);
  assert.equal(r.itemId, 'e');
});

test('rivenIntToFloat — normalisation par le même dénominateur que le jeu (0x3FFFFFFF)', () => {
  assert.equal(rivenIntToFloat(0), 0);
  assert.ok(Math.abs(rivenIntToFloat(1073741823) - 1) < 1e-9);
  assert.ok(Math.abs(rivenIntToFloat(536870912) - 0.5) < 1e-6);
});

test('decodeRivenFingerprint — reproduit EXACTEMENT buffRaw/curseRaw sur le fingerprint brut', () => {
  const [fp] = collectRivenFingerprints(inv);
  const disposition = 1.05; // valeur arbitraire, cohérence interne seule testée ici
  const decoded = decodeRivenFingerprint(fp, disposition);
  assert.ok(decoded);
  assert.equal(decoded.polarity, 'madurai'); // AP_ATTACK
  assert.equal(decoded.mastery_req, 10);
  assert.equal(decoded.rerolls, 8);
  assert.equal(decoded.rank, 0);
  assert.equal(decoded.stats.length, 3);
  // Vérifie le 1er buff (WeaponFireIterationsMod) contre un calcul manuel via buffRaw, exactement
  // comme le ferait le parseur riven autoritaire sur ce même fingerprint.
  const q = rivenIntToFloat(152812387);
  const raw = buffRaw({ rivenType: 'LotusShotgunRandomModRare', disposition, tag: 'WeaponFireIterationsMod', numBuffs: 3, numCurses: 0, lvl: 0, quality: q });
  const expected = Math.round(displayFromRaw('WeaponFireIterationsMod', raw) * 100) / 100;
  const got = decoded.stats.find((s) => s.tag === 'WeaponFireIterationsMod');
  assert.equal(got.value, expected);
  assert.equal(got.curse, false);
});

test('decodeRivenFingerprint — sans disposition connue, renvoie null (jamais de chiffre inventé)', () => {
  const [fp] = collectRivenFingerprints(inv);
  assert.equal(decodeRivenFingerprint(fp, null), null);
});

test('decodeRivenFingerprint — tag inconnu du type → null (fingerprint pas fiable)', () => {
  const bogus = { rivenType: 'LotusShotgunRandomModRare', lvl: 0, buffs: [{ tag: 'NotARealTag', value: 500000000 }], curses: [] };
  assert.equal(decodeRivenFingerprint(bogus, 1), null);
});

test('decodeRivenFingerprintShell — cible non résolue : polarité/mastery/rerolls/rang décodés, stats VOLONTAIREMENT vides', () => {
  const [fp] = collectRivenFingerprints(inv);
  const shell = decodeRivenFingerprintShell(fp);
  assert.ok(shell);
  assert.equal(shell.polarity, 'madurai'); // AP_ATTACK — ne dépend pas de la disposition
  assert.equal(shell.mastery_req, 10);
  assert.equal(shell.rerolls, 8);
  assert.equal(shell.rank, 0);
  assert.deepEqual(shell.stats, []); // jamais un chiffre inventé sans disposition connue
});

test('decodeRivenFingerprintShell — rivenType inconnu (fingerprint corrompu) → null, rien à sauver', () => {
  assert.equal(decodeRivenFingerprintShell({ rivenType: 'NotARealRivenType', lvl: 0 }), null);
  assert.equal(decodeRivenFingerprintShell(null), null);
});

test('RIVEN_AP_POLARITY — seules les 3 polarités réellement possibles sur un riven', () => {
  assert.deepEqual(Object.keys(RIVEN_AP_POLARITY).sort(), ['AP_ATTACK', 'AP_DEFENSE', 'AP_TACTIC'].sort());
  assert.equal(RIVEN_AP_POLARITY.AP_DEFENSE, 'vazarin');
  assert.equal(RIVEN_AP_POLARITY.AP_TACTIC, 'naramon');
});

// ---- Cosmétiques ----
test('collectOwnedCosmeticNames — WeaponSkins (nom trompeur, porte aussi syandanas/sigils/etc)', () => {
  const invCos = { WeaponSkins: [{ ItemType: '/Lotus/Upgrades/Skins/Sigils/BossSigilJackal' }, { ItemType: '' }, null] };
  const names = collectOwnedCosmeticNames(invCos);
  assert.equal(names.size, 1);
  assert.ok(names.has('/Lotus/Upgrades/Skins/Sigils/BossSigilJackal'));
});

// ---- Glyphs (FlavourItems, fixture reconstituée depuis un dump réel 2026-08-31) ----
test('collectOwnedFlavourNames — FlavourItems mélange glyphs/titres/couleurs, tout retourné tel quel', () => {
  const inv = {
    FlavourItems: [
      { ItemType: '/Lotus/Types/StoreItems/AvatarImages/Warframes/ImageGaussDeluxeIISupporter' },
      { ItemType: '/Lotus/Types/Items/Titles/MR30Title' },
      { ItemType: '/Lotus/Types/StoreItems/SuitCustomizations/ColourPickerItemB' },
      { ItemType: '' }, null,
    ],
  };
  const names = collectOwnedFlavourNames(inv);
  assert.equal(names.size, 3);
  assert.ok(names.has('/Lotus/Types/StoreItems/AvatarImages/Warframes/ImageGaussDeluxeIISupporter'));
  // Titres/couleurs présents tels quels — le tri glyph-vs-reste se fait côté résolution
  // (routes/account.mjs, match par unique_name contre `glyph` seul), pas dans le collecteur.
  assert.ok(names.has('/Lotus/Types/Items/Titles/MR30Title'));
});
test('collectOwnedFlavourNames — sans FlavourItems → ensemble vide', () => {
  assert.equal(collectOwnedFlavourNames({}).size, 0);
});

// ---- Assemblages modulaires ----
const modularPartIndex = new Map([
  ['/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart', { kind: 'kitgun', part_slot: 'Grip' }],
  ['/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart', { kind: 'kitgun', part_slot: 'Chamber' }],
  ['/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Clip/SUModularCritIICapIClipPart', { kind: 'kitgun', part_slot: 'Loader' }],
]);
test('collectModularAssemblies — 3 pièces du même kind → un assemblage, nom = ItemName', () => {
  const invMod = {
    LongGuns: [{
      ItemType: '/Lotus/Weapons/SolarisUnited/Primary/LotusModularPrimaryShotgun',
      ItemName: 'Catchmoon Primary',
      ItemId: { $oid: 'abc' },
      ModularParts: [
        '/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart',
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart',
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Clip/SUModularCritIICapIClipPart',
      ],
    }],
  };
  const out = collectModularAssemblies(invMod, modularPartIndex);
  assert.equal(out.length, 1);
  assert.equal(out[0].kind, 'kitgun');
  assert.equal(out[0].oid, 'abc');
  assert.equal(out[0].name, 'Catchmoon Primary');
  assert.deepEqual(out[0].parts, {
    Grip: '/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart',
    Chamber: '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart',
    Loader: '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Clip/SUModularCritIICapIClipPart',
  });
});
test('collectModularAssemblies — nom en clé de traduction non résolue → texte après le dernier |', () => {
  const invMod = {
    MoaPets: [{
      ItemType: '/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetBPowerSuit',
      ItemName: '/Lotus/Language/Pets/ZanukaPetName|LATAI DILLOX',
      ItemId: { $oid: 'xyz' },
      ModularParts: [
        '/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart',
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart',
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Clip/SUModularCritIICapIClipPart',
      ],
    }],
  };
  const out = collectModularAssemblies(invMod, modularPartIndex);
  assert.equal(out[0].name, 'LATAI DILLOX');
});
test('collectModularAssemblies — pièce non catégorisée OU kinds mélangés → ignoré', () => {
  const invMod = {
    KubrowPets: [{ ItemType: '/X', ModularParts: ['/unknown/part/one', '/unknown/part/two'], ItemId: { $oid: 'k1' } }],
    Melee: [{
      ItemType: '/X',
      ItemId: { $oid: 'k2' },
      ModularParts: [
        '/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart', // kitgun
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart', // kitgun aussi, mais on force un 2e kind ci-dessous
      ],
    }],
  };
  // Force un mélange de kinds sur le 2e cas pour vérifier le rejet.
  const mixedIndex = new Map(modularPartIndex);
  mixedIndex.set('/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart', { kind: 'zaw', part_slot: 'Strike' });
  const out = collectModularAssemblies(invMod, mixedIndex);
  assert.equal(out.length, 0);
});

// ---- Configs d'objets modulaires (2026-09-06) ----
test('collectModularConfigs — Config non vide → 1 candidat par Config, clé oid:cfgN, Polarity capturée', () => {
  const invMod = {
    LongGuns: [{
      ItemType: '/Lotus/Weapons/SolarisUnited/Primary/LotusModularPrimaryShotgun',
      ItemId: { $oid: 'abc' },
      Polarity: [{ Slot: 0, Value: 'AP_ATTACK' }],
      ModularParts: [
        '/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart',
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart',
        '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Clip/SUModularCritIICapIClipPart',
      ],
      Configs: [
        { Name: 'Config A', Upgrades: ['u1', null, 'u2'] },
        { Upgrades: [null, null, null] }, // aucune entrée réelle → pas un candidat
      ],
    }],
  };
  const out = collectModularConfigs(invMod, modularPartIndex);
  assert.equal(out.length, 1);
  assert.equal(out[0].oid, 'abc');
  assert.equal(out[0].kind, 'kitgun');
  assert.equal(out[0].configIndex, 0);
  assert.equal(out[0].name, 'Config A');
  assert.equal(out[0].importUid, 'abc:cfg0');
  assert.deepEqual(out[0].upgradesRaw, ['u1', null, 'u2']);
  assert.deepEqual(out[0].polarityRaw, [{ Slot: 0, Value: 'AP_ATTACK' }]);
  assert.deepEqual(out[0].parts, {
    Grip: '/Lotus/Weapons/SolarisUnited/Primary/SUModularPrimarySet1/Handles/SUModularPrimaryHandleDPart',
    Chamber: '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Barrel/SUModularSecondaryBarrelAPart',
    Loader: '/Lotus/Weapons/SolarisUnited/Secondary/SUModularSecondarySet1/Clip/SUModularCritIICapIClipPart',
  });
});
test('collectModularConfigs — kinds mélangés ou pièce non catégorisée → aucun candidat', () => {
  const invMod = {
    Melee: [{
      ItemType: '/X', ItemId: { $oid: 'k2' },
      ModularParts: ['/unknown/part/one', '/unknown/part/two'],
      Configs: [{ Upgrades: ['u1'] }],
    }],
  };
  assert.equal(collectModularConfigs(invMod, modularPartIndex).length, 0);
});

// ---- Bonus Valence (Kuva/Tenet/Coda) ----
test('decodeKuvaBonusPct — projeté sur la fenêtre 25-60% (jamais 0-100%)', () => {
  assert.equal(decodeKuvaBonusPct(0), 25);
  assert.equal(decodeKuvaBonusPct(1073741823), 60);
});
test('collectKuvaBonusFingerprints — élément lu du Tag (formes irrégulières Freeze/Mag/Rad/Heat), % décodé', () => {
  const invKuva = {
    LongGuns: [{
      ItemType: '/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Zarr/KuvaZarr',
      UpgradeType: '/Lotus/Weapons/Grineer/KuvaLich/Upgrades/InnateDamageRandomMod',
      UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Weapons/Grineer/KuvaLich/LongGuns/Zarr/KuvaZarr', buffs: [{ Tag: 'InnateFreezeDamage', Value: 467158464 }] }),
    }],
    Pistols: [{
      ItemType: '/Lotus/Weapons/Grineer/KuvaLich/Pistols/Nukor/KuvaNukor',
      UpgradeType: '/Lotus/Weapons/Grineer/KuvaLich/Upgrades/InnateDamageRandomMod',
      UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Weapons/Grineer/KuvaLich/Pistols/Nukor/KuvaNukor', buffs: [{ Tag: 'InnateMagDamage', Value: 1073741823 }] }),
    }],
    Melee: [{
      // pas un riven/valence : fingerprint sans UpgradeType matching → ignoré
      ItemType: '/Lotus/Weapons/Foo/Bar', UpgradeType: '/Lotus/Upgrades/Something/Else', UpgradeFingerprint: '{}',
    }],
  };
  const out = collectKuvaBonusFingerprints(invKuva);
  assert.equal(out.length, 2);
  assert.equal(out[0].element, 'cold');
  assert.equal(out[0].pct, decodeKuvaBonusPct(467158464));
  assert.equal(out[1].element, 'magnetic');
  assert.equal(out[1].pct, 60);
});

// ---- collectBuiltWeaponUniqueNames (désambiguïsation de variante Incarnon/famille d'arme) ----
// BUG RÉEL corrigé (2026-09-08, signalé « j'ai certains incarnon sans config… il se met sur la
// mauvaise arme ») : un Config par défaut (jamais monté, tableau Upgrades rempli de "" mais de
// longueur non-nulle) ne doit JAMAIS compter comme "construit" — seul un VRAI mod dans au moins
// un slot compte.
test('collectBuiltWeaponUniqueNames — un Config par défaut (Upgrades tout vide) ne compte PAS comme construit', () => {
  const inv = { LongGuns: [
    // Soma vanilla : Config PAR DÉFAUT résiduel, jamais réellement monté (tous les slots vides).
    { ItemType: '/Lotus/Weapons/Tenno/LongGuns/Soma/Soma', Configs: [{ Upgrades: ['', '', '', '', '', '', '', ''] }] },
    // Soma Prime : AUCUN Config du tout (pas encore construite) — le cas exact signalé.
    { ItemType: '/Lotus/Weapons/Tenno/LongGuns/Soma/SomaPrime', Configs: [] },
    // Lex : réellement montée (1 slot rempli).
    { ItemType: '/Lotus/Weapons/Tenno/Pistols/Lex/Lex', Configs: [{ Upgrades: ['ModA', '', '', '', '', '', '', ''] }] },
  ] };
  const built = collectBuiltWeaponUniqueNames(inv);
  assert.equal(built.has('/Lotus/Weapons/Tenno/LongGuns/Soma/Soma'), false);
  assert.equal(built.has('/Lotus/Weapons/Tenno/LongGuns/Soma/SomaPrime'), false);
  assert.equal(built.has('/Lotus/Weapons/Tenno/Pistols/Lex/Lex'), true);
});

// ---- Incarnon (EvolutionProgress = installé, MiscItems Unlocker = possédé pas encore posé) ----
test('collectInstalledIncarnonNames — un unique_name par entrée EvolutionProgress', () => {
  const invInc = { EvolutionProgress: [
    { Progress: 11, Rank: 0, ItemType: '/Lotus/Weapons/Tenno/Rifle/BurstRifle' },
    { Progress: 0, Rank: 4, ItemType: '/Lotus/Weapons/Tenno/Shotgun/Shotgun' },
    { ItemType: '' }, null,
  ] };
  const names = collectInstalledIncarnonNames(invInc);
  assert.equal(names.size, 2);
  assert.ok(names.has('/Lotus/Weapons/Tenno/Rifle/BurstRifle'));
});
test('collectInstalledIncarnonNames — sans EvolutionProgress → ensemble vide', () => {
  assert.equal(collectInstalledIncarnonNames({}).size, 0);
});

test('collectIncarnonRanks — Map ItemType→Rank, ignore Rank non numérique/entrée invalide', () => {
  const invInc = { EvolutionProgress: [
    { Progress: 11, Rank: 0, ItemType: '/Lotus/Weapons/Tenno/Rifle/BurstRifle' },
    { Progress: 0, Rank: 4, ItemType: '/Lotus/Weapons/Tenno/Shotgun/Shotgun' },
    { ItemType: '/Lotus/Weapons/NoRank' }, // Rank absent → ignoré
    { ItemType: '' }, null,
  ] };
  const ranks = collectIncarnonRanks(invInc);
  assert.equal(ranks.size, 2);
  assert.equal(ranks.get('/Lotus/Weapons/Tenno/Rifle/BurstRifle'), 0);
  assert.equal(ranks.get('/Lotus/Weapons/Tenno/Shotgun/Shotgun'), 4);
  assert.equal(ranks.has('/Lotus/Weapons/NoRank'), false);
});
test('collectIncarnonRanks — sans EvolutionProgress → Map vide', () => {
  assert.equal(collectIncarnonRanks({}).size, 0);
});

test('collectOwnedIncarnonUnlockerNames — extrait le nom d\'arme du consommable, ignore le reste de MiscItems', () => {
  const invMisc = { MiscItems: [
    { ItemCount: 1, ItemType: '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Primary/BurstonIncarnonUnlocker' },
    { ItemCount: 1, ItemType: '/Lotus/Types/Items/MiscItems/IncarnonAdapters/Melee/HateIncarnonUnlocker' },
    { ItemCount: 500, ItemType: '/Lotus/Types/Items/MiscItems/Alloy Plate' }, // pas un adaptateur
    { ItemType: '' }, null,
  ] };
  const names = collectOwnedIncarnonUnlockerNames(invMisc);
  assert.deepEqual(names.sort(), ['Burston', 'Hate']);
});
test('collectOwnedIncarnonUnlockerNames — sans MiscItems → tableau vide', () => {
  assert.deepEqual(collectOwnedIncarnonUnlockerNames({}), []);
});

// ---- Helminth (InfestedFoundry.ConsumedSuits = frames réellement nourries) ----
test('collectHelminthConsumedNames — un unique_name par frame consommée (le champ "c" est ignoré)', () => {
  const invHelm = { InfestedFoundry: { Name: 'Helminth', ConsumedSuits: [
    { s: '/Lotus/Powersuits/Rhino/Rhino' },
    { s: '/Lotus/Powersuits/Volt/Volt', c: { t0: -4673625, t1: -267579 } },
    {}, null,
  ] } };
  const names = collectHelminthConsumedNames(invHelm);
  assert.equal(names.size, 2);
  assert.ok(names.has('/Lotus/Powersuits/Rhino/Rhino'));
  assert.ok(names.has('/Lotus/Powersuits/Volt/Volt'));
});
test('collectHelminthConsumedNames — sans InfestedFoundry → ensemble vide', () => {
  assert.equal(collectHelminthConsumedNames({}).size, 0);
});

// ---- Configs réelles + Loadouts nommés (2026-09-04) : fixture reprenant la FORME exacte vérifiée
// sur un vrai dump (Configs/Polarity/LoadOutPresets NORMAL+SENTINEL+OPERATOR+ARCHWING+MECH).
const invLoadouts = {
  Suits: [
    { ItemType: '/Lotus/Powersuits/Loki/LokiPrime', ItemId: { $oid: 'wfid1' },
      Polarity: [{ Slot: 0, Value: 'AP_DEFENSE' }],
      ArchonCrystalUpgrades: [
        { Color: 'ACC_YELLOW', UpgradeType: '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeCastingSpeed' },
        { Color: 'ACC_BLUE_MYTHIC', UpgradeType: '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeUnknownBonus' },
      ],
      Configs: [
        { Name: 'Duration', Upgrades: ['ModA', '', '/Lotus/Upgrades/CosmeticEnhancers/Offensive/Arc'],
          AbilityOverride: { Ability: '/Lotus/Powersuits/Volt/Abilities/ShockAbility', Index: 2 } },
        { Upgrades: ['', '', ''] }, // jamais montée → doit être ignorée
      ] },
  ],
  LongGuns: [{ ItemType: '/Lotus/Weapons/Tenno/LongGuns/Soma/Soma', ItemId: { $oid: 'gunid1' } }],
  Pistols: [{ ItemType: '/Lotus/Weapons/Tenno/Pistols/Lex/Lex', ItemId: { $oid: 'secid1' } }],
  Melee: [{ ItemType: '/Lotus/Weapons/Tenno/Melee/Bo/Bo', ItemId: { $oid: 'meleeid1' } }],
  SpaceGuns: [
    { ItemType: '/Lotus/Weapons/Tenno/Archwing/Primary/Imperator/Imperator', ItemId: { $oid: 'archgunid1' } },
    { ItemType: '/Lotus/Weapons/Grineer/Kuva/KuvaLich/LongGuns/Mausolon/Mausolon', ItemId: { $oid: 'necragunid1' } },
  ],
  SpaceMelee: [{ ItemType: '/Lotus/Weapons/Tenno/Archwing/Melee/ArchSword/ArchSword', ItemId: { $oid: 'archmeleeid1' } }],
  SpaceSuits: [{ ItemType: '/Lotus/Powersuits/Archwing/Itzal/Itzal', ItemId: { $oid: 'archframeid1' } }],
  MechSuits: [{ ItemType: '/Lotus/Powersuits/EntratiMech/Voidrig', ItemId: { $oid: 'mechid1' } }],
  KubrowPets: [{ ItemType: '/Lotus/Types/Game/KubrowPet/Kubrow', ItemId: { $oid: 'petid1' } }],
  SentinelWeapons: [{ ItemType: '/Lotus/Types/Sentinels/SentinelWeapons/SentElecRailgun', ItemId: { $oid: 'senweaponid1' } }],
  OperatorAmps: [{ ItemType: '/Lotus/Weapons/Sentients/OperatorAmplifiers/AmpWeapon', ItemId: { $oid: 'ampid1' } }],
  SpecialItems: [{ ItemType: '/Lotus/Powersuits/Cowgirl/PrimeSlingerPistols', ItemId: { $oid: 'exaltedid1' },
    Configs: [{ Upgrades: ['ExaltedModA'] }] }],
  LoadOutPresets: {
    NORMAL: [
      { n: 'My Build', FocusSchool: 'AP_ATTACK', s: { ItemId: { $oid: 'wfid1' } }, l: { ItemId: { $oid: 'gunid1' } },
        p: { ItemId: { $oid: 'secid1' } }, m: { ItemId: { $oid: 'meleeid1' } }, h: { ItemId: { $oid: 'archgunid1' } },
        ItemId: { $oid: 'link1' } },
      { s: { ItemId: { $oid: 'wfid1' } }, ItemId: { $oid: 'link2' } }, // sans nom (jamais renommé) → ignoré
    ],
    SENTINEL: [{ s: { ItemId: { $oid: 'petid1' } }, l: { ItemId: { $oid: 'senweaponid1' } }, ItemId: { $oid: 'link1' } }],
    OPERATOR: [{ l: { ItemId: { $oid: 'ampid1' } }, ItemId: { $oid: 'link1' } }],
    ARCHWING: [{ s: { ItemId: { $oid: 'archframeid1' } }, l: { ItemId: { $oid: 'archgunid1' } }, m: { ItemId: { $oid: 'archmeleeid1' } } }],
    MECH: [{ s: { ItemId: { $oid: 'mechid1' } }, h: { ItemId: { $oid: 'necragunid1' } } }],
  },
};

test('CONFIG_SCAN_ARRAYS — inclut SpecialItems (exaltées) en plus des tableaux de possession', () => {
  assert.ok(CONFIG_SCAN_ARRAYS.includes('SpecialItems'));
  assert.ok(CONFIG_SCAN_ARRAYS.includes('Suits'));
});

test('instanceIdToItemType — mappe chaque instance possédée à son ItemType', () => {
  const map = instanceIdToItemType(invLoadouts);
  assert.equal(map.get('wfid1'), '/Lotus/Powersuits/Loki/LokiPrime');
  assert.equal(map.get('exaltedid1'), '/Lotus/Powersuits/Cowgirl/PrimeSlingerPistols');
  assert.equal(map.get('inconnu'), undefined);
});

test('collectRealConfigs — une config jamais montée (Upgrades tout vide) est IGNORÉE, importUid stable, polarité partagée', () => {
  const cfgs = collectRealConfigs(invLoadouts);
  const loki = cfgs.filter((c) => c.itemType === '/Lotus/Powersuits/Loki/LokiPrime');
  assert.equal(loki.length, 1); // Configs[1] (tout vide) écartée
  assert.equal(loki[0].configIndex, 0);
  assert.equal(loki[0].name, 'Duration');
  assert.equal(loki[0].importUid, 'wfid1:cfg0');
  assert.deepEqual(loki[0].polarityRaw, [{ Slot: 0, Value: 'AP_DEFENSE' }]);
  assert.deepEqual(loki[0].upgradesRaw, ['ModA', '', '/Lotus/Upgrades/CosmeticEnhancers/Offensive/Arc']);
  // AbilityOverride (Helminth) : vrai champ PAR Config, capté tel quel.
  assert.deepEqual(loki[0].abilityOverride, { ability: '/Lotus/Powersuits/Volt/Abilities/ShockAbility', index: 2 });
  // Archon Shards : PARTAGÉS par toutes les Configs de cette frame (physique, comme la polarité).
  assert.deepEqual(loki[0].archonShards, [
    { Color: 'ACC_YELLOW', UpgradeType: '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeCastingSpeed' },
    { Color: 'ACC_BLUE_MYTHIC', UpgradeType: '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeUnknownBonus' },
  ]);
  // Exaltée (SpecialItems) aussi couverte, sans AbilityOverride/shards (jamais présents).
  const exalted = cfgs.filter((c) => c.itemType === '/Lotus/Powersuits/Cowgirl/PrimeSlingerPistols');
  assert.equal(exalted.length, 1);
  assert.equal(exalted[0].abilityOverride, null);
  assert.deepEqual(exalted[0].archonShards, []);
});

test('resolveArchonShardSlot — couleur DE → couleur app, Mythic → Tauforged, bonus connu/inconnu, couleur inconnue → null', () => {
  assert.deepEqual(resolveArchonShardSlot('ACC_YELLOW', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeCastingSpeed'), { c: 'amber', t: 0, b: 'casting_speed' });
  assert.deepEqual(resolveArchonShardSlot('ACC_YELLOW_MYTHIC', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeCastingSpeedMythic'), { c: 'amber', t: 1, b: 'casting_speed' });
  assert.deepEqual(resolveArchonShardSlot('ACC_BLUE', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeHealthMax'), { c: 'azure', t: 0, b: 'health' });
  assert.deepEqual(resolveArchonShardSlot('ACC_PURPLE', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeEquilibrium'), { c: 'violet', t: 0, b: 'health_energy' });
  // Bonus inconnu → couleur seule, jamais une valeur devinée (SAUF azure, cf. juste en dessous —
  // c'est la SEULE couleur avec un ensemble de bonus fermé assez petit pour une élimination sûre).
  assert.deepEqual(resolveArchonShardSlot('ACC_GREEN', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeSomethingNew'), { c: 'emerald', t: 0 });
  // Couleur DE inconnue → null.
  assert.equal(resolveArchonShardSlot('ACC_PINK', 'whatever'), null);
  assert.equal(resolveArchonShardSlot(null, null), null);
});

// Azure/bleu (2026-09-08, signalé « les archon shards bleues sont toutes détectées sauf celle de
// health regeneration ») : health_regen n'a jamais de UpgradeType connu (pas dans
// ARCHON_SHARD_BONUS_MAP) → seul candidat restant par élimination sur les 5 bonus azure possibles.
test('resolveArchonShardSlot — azure : UpgradeType non mappé → health_regen par élimination (5 bonus possibles, jamais deviné pour les autres couleurs)', () => {
  assert.deepEqual(resolveArchonShardSlot('ACC_BLUE', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeHealthRegen'), { c: 'azure', t: 0, b: 'health_regen' });
  assert.deepEqual(resolveArchonShardSlot('ACC_BLUE_MYTHIC', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeHealthRegenMythic'), { c: 'azure', t: 1, b: 'health_regen' });
  // Même repli si l'UpgradeType est totalement absent.
  assert.deepEqual(resolveArchonShardSlot('ACC_BLUE', null), { c: 'azure', t: 0, b: 'health_regen' });
  // Les 2 bonus azure DÉJÀ mappés restent prioritaires sur l'élimination (jamais écrasés).
  assert.deepEqual(resolveArchonShardSlot('ACC_BLUE', '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeEnergyMax'), { c: 'azure', t: 0, b: 'energy' });
});

test('collectNamedWarframeLoadouts — résout warframe/armes/companion/arme de sentinelle/amp/école de Focus par LIEN d\'ItemId, ignore un preset sans nom', () => {
  const out = collectNamedWarframeLoadouts(invLoadouts);
  assert.equal(out.length, 1); // le 2e preset NORMAL (sans "n") est écarté
  const lo = out[0];
  assert.equal(lo.name, 'My Build');
  assert.equal(lo.importUid, 'link1');
  assert.deepEqual(lo.slotItemTypes, {
    warframe: '/Lotus/Powersuits/Loki/LokiPrime',
    primary: '/Lotus/Weapons/Tenno/LongGuns/Soma/Soma',
    secondary: '/Lotus/Weapons/Tenno/Pistols/Lex/Lex',
    melee: '/Lotus/Weapons/Tenno/Melee/Bo/Bo',
    archgun: '/Lotus/Weapons/Tenno/Archwing/Primary/Imperator/Imperator',
    companion: '/Lotus/Types/Game/KubrowPet/Kubrow',
    companion_weapon: '/Lotus/Types/Sentinels/SentinelWeapons/SentElecRailgun',
    amp: '/Lotus/Weapons/Sentients/OperatorAmplifiers/AmpWeapon',
  });
  assert.equal(lo.focusArtifactName, 'Thara'); // AP_ATTACK → madurai → Thara
});

// `slotOids` (2026-09-08) : l'ItemId BRUT de chaque slot modulaire-capable, EN PLUS de
// slotItemTypes — permet au caller (routes/account.mjs) de recouper contre `user_modular.
// import_uid` quand le catalogue ne matche rien (Kitgun/Zaw/Amp/Hound/MOA n'ont pas d'ItemType
// propre, un placeholder générique partagé par toute instance du même kind).
test('collectNamedWarframeLoadouts — slotOids expose l\'ItemId brut des slots modulaire-capables', () => {
  const out = collectNamedWarframeLoadouts(invLoadouts);
  assert.deepEqual(out[0].slotOids, {
    primary: 'gunid1',
    secondary: 'secid1',
    melee: 'meleeid1',
    companion: 'petid1',
    companion_weapon: 'senweaponid1',
    amp: 'ampid1',
  });
});

test('collectNamedWarframeLoadouts — sans LoadOutPresets → tableau vide', () => {
  assert.deepEqual(collectNamedWarframeLoadouts({}), []);
});

test('collectNamedVehicleLoadouts — combine ARCHWING (frame+gun+melee) et MECH (necramech) par index en UN candidat', () => {
  const out = collectNamedVehicleLoadouts(invLoadouts);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].slotItemTypes, {
    archframe: '/Lotus/Powersuits/Archwing/Itzal/Itzal',
    archgun: '/Lotus/Weapons/Tenno/Archwing/Primary/Imperator/Imperator',
    archmelee: '/Lotus/Weapons/Tenno/Archwing/Melee/ArchSword/ArchSword',
    necramech: '/Lotus/Powersuits/EntratiMech/Voidrig',
    // Arch-Gun DU necramech (champ `h`, DISTINCT de celui de l'archwing ci-dessus) — 2026-09-06,
    // signalé sur capture in-game réelle « il manque l'archgun en necramech ».
    necramechgun: '/Lotus/Weapons/Grineer/Kuva/KuvaLich/LongGuns/Mausolon/Mausolon',
  });
});

test('collectNamedVehicleLoadouts — aucun preset ARCHWING/MECH → tableau vide', () => {
  assert.deepEqual(collectNamedVehicleLoadouts({}), []);
});

test('tektolystUniqueNameFromAntiqueType — résout les 3 écoles vérifiées sur un vrai dump + repli null', () => {
  assert.equal(tektolystUniqueNameFromAntiqueType('/Lotus/Weapons/Operator/Antiques/VazarinStaff/VazarinStaffAntique'), '/Lotus/Synthetic/Tektolyst/Nidri');
  assert.equal(tektolystUniqueNameFromAntiqueType('/Lotus/Weapons/Operator/Antiques/MaduraiBow/MaduraiBowAntique'), '/Lotus/Synthetic/Tektolyst/Thara');
  assert.equal(tektolystUniqueNameFromAntiqueType('/Lotus/Weapons/Operator/Antiques/NaramonBlade/NaramonBladeAntique'), '/Lotus/Synthetic/Tektolyst/Vexoric');
  // Zenurik/Unairu : pas de dump réel vu porteur, mais même convention de préfixe d'école.
  assert.equal(tektolystUniqueNameFromAntiqueType('/Lotus/Weapons/Operator/Antiques/ZenurikCannon/ZenurikCannonAntique'), '/Lotus/Synthetic/Tektolyst/Lorak');
  assert.equal(tektolystUniqueNameFromAntiqueType('/Lotus/Weapons/Operator/Antiques/UnairuGauntlet/UnairuGauntletAntique'), '/Lotus/Synthetic/Tektolyst/Cogron');
  assert.equal(tektolystUniqueNameFromAntiqueType('/Lotus/Weapons/Tenno/LongGuns/Soma/Soma'), null);
  assert.equal(tektolystUniqueNameFromAntiqueType(null), null);
});

test('beastClawsUniqueNameFromPetWeaponType — résout les 15 espèces du catalogue Beast Claws + repli null', () => {
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Types/Friendly/Pets/BeastWeapons/SmeetaPetWeapon'), '/Lotus/Synthetic/BeastClaws/SmeetaKavat');
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Types/Friendly/Pets/BeastWeapons/ChesaPetWeapon'), '/Lotus/Synthetic/BeastClaws/ChesaKubrow');
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Types/Friendly/Pets/BeastWeapons/PanzerVulpaphylaPetWeapon'), '/Lotus/Synthetic/BeastClaws/PanzerVulpaphyla');
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Types/Friendly/Pets/BeastWeapons/PharaohPredasitePetWeapon'), '/Lotus/Synthetic/BeastClaws/PharaohPredasite');
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Types/Friendly/Pets/BeastWeapons/HelminthPetWeapon'), '/Lotus/Synthetic/BeastClaws/HelminthCharger');
  // Venari/Venari Prime (compagnon unique de Khora) : pas de Claws, jamais dans la table.
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Types/Friendly/Pets/BeastWeapons/VenariPetWeapon'), null);
  assert.equal(beastClawsUniqueNameFromPetWeaponType('/Lotus/Weapons/Tenno/LongGuns/Soma/Soma'), null);
  assert.equal(beastClawsUniqueNameFromPetWeaponType(null), null);
});

// ---------- Railjack (import inventory.json, 2026-09-07) ----------
// Fixtures structurellement calquées sur un VRAI dump (formes/clés réelles), valeurs synthétiques.

test('collectRailjackArmaments — tourelle du pilote + ordonnance + tourelle du Gunner (PORT_GUNS prioritaire, repli STARBOARD_GUNS)', () => {
  const inv = {
    CrewShips: [{
      Weapon: {
        PILOT: {
          PRIMARY_A: { ItemId: { $oid: 'a' }, ItemType: '/Lotus/Weapons/CrewShip/Laser/Beam/ZektiRailJackBeamWeaponTierD' },
          SECONDARY_A: { ItemId: { $oid: 'b' }, ItemType: '/Lotus/Weapons/CrewShip/Missiles/MissleLauncherWeaponTierC' },
        },
        PORT_GUNS: { PRIMARY_A: { ItemId: { $oid: 'c' }, ItemType: '/Lotus/Weapons/CrewShip/MassDriver/AutoCannon/ZektiAutoCannonTierD' } },
      },
    }],
  };
  assert.deepEqual(collectRailjackArmaments(inv), {
    turret: '/Lotus/Weapons/CrewShip/Laser/Beam/ZektiRailJackBeamWeaponTierD',
    ordnance: '/Lotus/Weapons/CrewShip/Missiles/MissleLauncherWeaponTierC',
    gunnerTurret: '/Lotus/Weapons/CrewShip/MassDriver/AutoCannon/ZektiAutoCannonTierD',
  });
  // Bâbord/tribord doivent TOUJOURS être le même modèle (re-précisé par l'utilisateur) — seul
  // `STARBOARD_GUNS` renseigné (PORT absent) doit donner le MÊME résultat, jamais un manque.
  const invStarboardOnly = {
    CrewShips: [{ Weapon: { STARBOARD_GUNS: { PRIMARY_A: { ItemType: '/Lotus/Weapons/CrewShip/MassDriver/AutoCannon/ZektiAutoCannonTierD' } } } }],
  };
  assert.equal(collectRailjackArmaments(invStarboardOnly).gunnerTurret, '/Lotus/Weapons/CrewShip/MassDriver/AutoCannon/ZektiAutoCannonTierD');
});
test('collectRailjackArmaments — aucun CrewShip → aucun armement (jamais un crash)', () => {
  const empty = { turret: null, ordnance: null, gunnerTurret: null };
  assert.deepEqual(collectRailjackArmaments({}), empty);
  assert.deepEqual(collectRailjackArmaments({ CrewShips: [] }), empty);
});

test('collectRailjackComponents — 4 composants résolus via Skins[]→CrewShipWeaponSkins par ItemId, maison+palier depuis compat', () => {
  const inv = {
    CrewShips: [{ Configs: [{ Skins: ['', '', '6a85129c', 'shieldOid', 'engineOid', 'reactorOid', 'plateOid'] }] }],
    CrewShipWeaponSkins: [
      { ItemId: { $oid: 'shieldOid' }, ItemType: '/Lotus/Upgrades/Skins/RailJack/ShieldArrayZektiC', UpgradeFingerprint: JSON.stringify({ SubroutineIndex: 1, compat: '/Lotus/Upgrades/Skins/RailJack/ShieldArrayZektiC', buffs: [] }) },
      { ItemId: { $oid: 'engineOid' }, ItemType: '/Lotus/Upgrades/Skins/RailJack/EnginesZektiC', UpgradeFingerprint: JSON.stringify({ SubroutineIndex: 1, compat: '/Lotus/Upgrades/Skins/RailJack/EnginesZektiC', buffs: [] }) },
      { ItemId: { $oid: 'reactorOid' }, ItemType: '/Lotus/Upgrades/Skins/RailJack/ReactorZektiC', UpgradeFingerprint: JSON.stringify({ SubroutineIndex: 0, compat: '/Lotus/Upgrades/Skins/RailJack/ReactorZektiC', buffs: [] }) },
      { ItemId: { $oid: 'plateOid' }, ItemType: '/Lotus/Upgrades/Skins/RailJack/HullMaterialsZektiC', UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Upgrades/Skins/RailJack/HullMaterialsZektiC', buffs: [] }) },
      // Un vrai skin cosmétique (compat ne matche pas le motif composant) mélangé dans le même tableau — doit être ignoré.
      { ItemId: { $oid: '6a85129c' }, ItemType: '/Lotus/Upgrades/Skins/Liset/SomeCosmeticSkin', UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Upgrades/Skins/Liset/SomeCosmeticSkin', buffs: [] }) },
    ],
  };
  assert.deepEqual(collectRailjackComponents(inv), {
    shield: { house: 'Zetki', mk: 'III' },
    engines: { house: 'Zetki', mk: 'III' },
    reactor: { house: 'Zetki', mk: 'III' },
    plating: { house: 'Zetki', mk: 'III' },
  });
});
test('collectRailjackComponents — maison ABSENTE du compat → Sigma (jamais une maison devinée)', () => {
  const inv = {
    CrewShips: [{ Configs: [{ Skins: ['reactorOid'] }] }],
    CrewShipWeaponSkins: [
      { ItemId: { $oid: 'reactorOid' }, UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Upgrades/Skins/RailJack/ReactorB', buffs: [] }) },
    ],
  };
  assert.deepEqual(collectRailjackComponents(inv), { reactor: { house: 'Sigma', mk: 'II' } });
});
test('collectRailjackComponents — "Zekti" (orthographe BRUTE de DE) normalisé en "Zetki" (nom affiché correct)', () => {
  // Piège déjà vécu ailleurs (rj_zetki_fix/src/db.mjs) : l'identifiant DE brut orthographie la
  // 4e maison "Zekti" (k avant t), jamais "Zetki" — les 2 graphies doivent produire le même résultat.
  const invZekti = {
    CrewShips: [{ Configs: [{ Skins: ['reactorOid'] }] }],
    CrewShipWeaponSkins: [
      { ItemId: { $oid: 'reactorOid' }, UpgradeFingerprint: JSON.stringify({ compat: '/Lotus/Upgrades/Skins/RailJack/ReactorZektiC', buffs: [] }) },
    ],
  };
  assert.deepEqual(collectRailjackComponents(invZekti), { reactor: { house: 'Zetki', mk: 'III' } });
});
test('collectRailjackComponents — rien d\'équipé/pas de Skins → objet vide', () => {
  assert.deepEqual(collectRailjackComponents({}), {});
  assert.deepEqual(collectRailjackComponents({ CrewShips: [{ Configs: [{ Skins: ['', '', ''] }] }] }), {});
});

test('collectRailjackPlexus — Upgrades[] + Polarity[] BRUTS, aucune résolution catalogue (module pur)', () => {
  const inv = {
    CrewShipHarnesses: [{
      Configs: [{ Upgrades: ['a', 'b', ''] }, [], []],
      Polarity: [{ Slot: 1, Value: 'AP_ATTACK' }],
    }],
  };
  assert.deepEqual(collectRailjackPlexus(inv), {
    upgradesRaw: ['a', 'b', ''],
    polarityRaw: [{ Slot: 1, Value: 'AP_ATTACK' }],
  });
});
test('collectRailjackPlexus — aucun Harness → tableaux vides (jamais un crash)', () => {
  assert.deepEqual(collectRailjackPlexus({}), { upgradesRaw: [], polarityRaw: [] });
});

test('collectRailjackCrew — 3 membres postés (A/B/C), compétences + arme personnelle résolus, réordonnés par priorité gunnery→combat→repair', () => {
  const inv = {
    CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'ash' } }, SLOT_B: { ItemId: { $oid: 'garuda' } }, SLOT_C: { ItemId: { $oid: 'suda' } } } }],
    CrewMembers: [
      { ItemId: { $oid: 'ash' }, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 1 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 2 } }, WeaponId: { $oid: 'wAcceltra' } },
      { ItemId: { $oid: 'garuda' }, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 3 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 0 } }, WeaponId: { $oid: 'wVip' } },
      { ItemId: { $oid: 'suda' }, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 3 }, SURVIVABILITY: { Assigned: 0 } }, WeaponId: { $oid: 'wBurston' } },
      // Membre en réserve (pas dans SLOT_A/B/C) : jamais listé, un AssignedRole non nul n'est pas
      // un signal de « posté ».
      { ItemId: { $oid: 'bench' }, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 5 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 0 } } },
    ],
    LongGuns: [
      { ItemId: { $oid: 'wAcceltra' }, ItemType: '/Lotus/Weapons/Tenno/LongGuns/PrimeAcceltra/PrimeAcceltraWeapon' },
      { ItemId: { $oid: 'wBurston' }, ItemType: '/Lotus/Weapons/Tenno/LongGuns/PrimeBurston/PrimeBurston' },
      { ItemId: { $oid: 'wVip' }, ItemType: '/Lotus/Weapons/Tenno/Rifle/VIPRifle' },
    ],
  };
  const out = collectRailjackCrew(inv);
  assert.equal(out.length, 3);
  // slot0 = gunnery le plus haut (Garuda, 3) ; slot1 = combat le plus haut restant (Suda, 3) ;
  // slot2 = ce qui reste (Ash, repair=1/endurance=2) — l'ordre demandé, pas l'ordre A/B/C brut.
  assert.equal(out[0].weaponUniqueName, '/Lotus/Weapons/Tenno/Rifle/VIPRifle');
  assert.equal(out[0].comp.gunnery, 3);
  assert.equal(out[1].weaponUniqueName, '/Lotus/Weapons/Tenno/LongGuns/PrimeBurston/PrimeBurston');
  assert.equal(out[1].comp.combat, 3);
  assert.equal(out[2].weaponUniqueName, '/Lotus/Weapons/Tenno/LongGuns/PrimeAcceltra/PrimeAcceltraWeapon');
  assert.equal(out[2].comp.repair, 1);
  assert.equal(out[2].comp.endurance, 2);
  // ENGINEERING (brut DE) → repair (nom app), jamais une clé "engineering" — déjà documenté.
  assert.deepEqual(Object.keys(out[2].comp).sort(), ['combat', 'endurance', 'gunnery', 'piloting', 'repair']);
});
test('collectRailjackCrew — moins de 3 postés, arme non résolue (retirée du jeu) → weaponUniqueName null', () => {
  const inv = {
    CrewShips: [{ CrewMembers: { SLOT_B: { ItemId: { $oid: 'x' } } } }],
    CrewMembers: [{ ItemId: { $oid: 'x' }, SkillEfficiency: { PILOTING: { Assigned: 1 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 0 } }, WeaponId: { $oid: 'ghost' } }],
  };
  const out = collectRailjackCrew(inv);
  assert.equal(out.filter(Boolean).length, 1);
  const posted = out.find(Boolean);
  assert.equal(posted.weaponUniqueName, null);
  assert.equal(posted.comp.piloting, 1);
});
test('collectRailjackCrew — aucun CrewShip/membre → 3 crans vides (jamais un crash)', () => {
  assert.deepEqual(collectRailjackCrew({}), [null, null, null]);
});
test('collectRailjackCrew — Protoframes Jade Shadows (Ryoku/Ash, Vena/Garuda) : nom réel démasqué via le SKIN, un recrutement Ticker normal reste sans nom', () => {
  const inv = {
    CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'ashcap' } }, SLOT_B: { ItemId: { $oid: 'garudacap' } }, SLOT_C: { ItemId: { $oid: 'ticker' } } } }],
    CrewMembers: [
      { ItemId: { $oid: 'ashcap' }, ItemType: '/Lotus/Types/JadeShadowsPart2Mission/CrewMembers/AshCrewedCaptainGenerator', SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 1 } } },
      { ItemId: { $oid: 'garudacap' }, ItemType: '/Lotus/Types/JadeShadowsPart2Mission/CrewMembers/GarudaCrewedCaptainGenerator', SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 0 } } },
      { ItemId: { $oid: 'ticker' }, ItemType: '/Lotus/Types/Game/CrewShip/CrewMember/CephalonSudaCrewMemberGeneratorVersionTwo', SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 5 }, SURVIVABILITY: { Assigned: 0 } } },
    ],
  };
  const out = collectRailjackCrew(inv);
  const byName = new Map(out.filter(Boolean).map((c) => [c.name, c]));
  assert.equal(byName.get('Ryoku') != null, true);
  assert.equal(byName.get('Vena') != null, true);
  // Base réelle ajoutée au bonus (cf. RJ_ELITES) : Vena a NATIVEMENT combat=5, à égalité avec le
  // bonus brut du Ticker (Suda) — départagé par l'ordre de pose (Vena postée avant Suda) → Vena
  // prend le cran combat, le Ticker atterrit sans nom sur le dernier cran par élimination.
  assert.equal(out[1].name, 'Vena');
  assert.equal(out[1].comp.combat, 5);
  assert.equal(out[2].name, null);
  assert.equal(out[2].comp.combat, 5);
});
test('collectRailjackCrew — Protoframe : `Assigned` est un BONUS par-dessus la base fixe RJ_ELITES, jamais le total (2026-09-07, fixture tirée de vraies captures Ryoku/Vena)', () => {
  const inv = {
    CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'ryoku' } }, SLOT_B: { ItemId: { $oid: 'vena' } } } }],
    CrewMembers: [
      // Ryoku : base réelle {piloting:0,gunnery:2,repair:2,combat:5,endurance:3} — capture
      // "stats de base" — bonus investi {repair:+1,endurance:+2} → final {repair:3,endurance:5},
      // capture "après application des points bonus". AssignedRole 1 → Defender (capture rôle).
      { ItemId: { $oid: 'ryoku' }, ItemType: '/Lotus/Types/JadeShadowsPart2Mission/CrewMembers/AshCrewedCaptainGenerator', AssignedRole: 1, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 1 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 2 } } },
      // Vena : base réelle {piloting:0,gunnery:2,repair:0,combat:5,endurance:5} — bonus
      // {gunnery:+3} → final gunnery=5. AssignedRole 3 → Gunner (capture rôle).
      { ItemId: { $oid: 'vena' }, ItemType: '/Lotus/Types/JadeShadowsPart2Mission/CrewMembers/GarudaCrewedCaptainGenerator', AssignedRole: 3, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 3 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 0 }, SURVIVABILITY: { Assigned: 0 } } },
    ],
  };
  const out = collectRailjackCrew(inv).filter(Boolean);
  const ryoku = out.find((c) => c.name === 'Ryoku');
  const vena = out.find((c) => c.name === 'Vena');
  assert.deepEqual(ryoku.comp, { piloting: 0, gunnery: 2, repair: 3, combat: 5, endurance: 5 });
  assert.equal(ryoku.role, 'Defender');
  assert.deepEqual(vena.comp, { piloting: 0, gunnery: 5, repair: 0, combat: 5, endurance: 5 });
  assert.equal(vena.role, 'Gunner');
});
test('collectRailjackCrew — AssignedRole décodé pour les 4 rôles (1..4), absent/inconnu → null', () => {
  const mk = (oid, r) => ({ ItemId: { $oid: oid }, AssignedRole: r, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 1 }, SURVIVABILITY: { Assigned: 0 } } });
  const inv = {
    CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'a' } } } }],
    CrewMembers: [mk('a', 4)],
  };
  assert.equal(collectRailjackCrew(inv).find(Boolean).role, 'Engineer');
  assert.equal(collectRailjackCrew({ CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'a' } } } }], CrewMembers: [mk('a', 2)] }).find(Boolean).role, 'Pilot');
  assert.equal(collectRailjackCrew({ CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'a' } } } }], CrewMembers: [mk('a', 99)] }).find(Boolean).role, null);
  assert.equal(collectRailjackCrew({ CrewShips: [{ CrewMembers: { SLOT_A: { ItemId: { $oid: 'a' } } } }], CrewMembers: [{ ItemId: { $oid: 'a' }, SkillEfficiency: { PILOTING: { Assigned: 0 }, GUNNERY: { Assigned: 0 }, ENGINEERING: { Assigned: 0 }, COMBAT: { Assigned: 1 }, SURVIVABILITY: { Assigned: 0 } } }] }).find(Boolean).role, null);
});
