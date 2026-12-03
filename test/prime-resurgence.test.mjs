import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  classifyManifestEntry, parseProjection, storeLookupPath, humanizeName,
  splitFrameNames, parseFeaturedItem, resolveSchedule, extractVaultRelicCodes,
  guessOtherImage, otherItemKey, armorSetPrefix,
} from '../src/prime-resurgence.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (n) => readFileSync(join(here, 'fixtures', n), 'utf8');

const dt = (n) => ({ $date: { $numberLong: String(n) } });
const FRAMES = ['Revenant', 'Baruuk', 'Banshee', 'Mirage', 'Ash', 'Vauban', 'Mag', 'Rhino', 'Nova', 'Equinox', 'Wukong'];

test('parseProjection : décode tier + vault, null hors forme', () => {
  assert.deepEqual(
    parseProjection('/Lotus/StoreItems/Types/Game/Projections/T1VoidProjectionRevenantBaruukVaultABronze'),
    { tier: 'Lith', vault: 'A' },
  );
  assert.deepEqual(
    parseProjection('/Lotus/StoreItems/Types/Game/Projections/T4VoidProjectionRevenantBaruukVaultBBronze'),
    { tier: 'Axi', vault: 'B' },
  );
  assert.equal(parseProjection('/Lotus/StoreItems/Powersuits/Revenant/RevenantPrime'), null);
  assert.equal(parseProjection(''), null);
});

test('classifyManifestEntry : relique / pack vedette / catalogue', () => {
  assert.equal(
    classifyManifestEntry('/Lotus/StoreItems/Types/Game/Projections/T2VoidProjectionRevenantBaruukVaultABronze').kind,
    'relic',
  );
  assert.equal(
    classifyManifestEntry('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVRevenantBaruukPrimeDualPack').kind,
    'pack',
  );
  // Même dossier Packages/MegaPrimeVault, mais PAS un des 3 packs vedettes (single/dual) →
  // reste 'catalog' (bundle affiché comme un item normal, pas une des 3 "hero cards").
  const armor = classifyManifestEntry('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVetalaPrimeArmorSet');
  assert.equal(armor.kind, 'catalog');
  const frame = classifyManifestEntry('/Lotus/StoreItems/Powersuits/Revenant/RevenantPrime');
  assert.equal(frame.kind, 'catalog');
  assert.equal(frame.storeLookupPath, '/Lotus/Powersuits/Revenant/RevenantPrime');
});

test('storeLookupPath : retire le seul segment StoreItems, matche les chemins internes du catalogue', () => {
  assert.equal(
    storeLookupPath('/Lotus/StoreItems/Upgrades/Skins/Effects/BaruukPrimeEphemera'),
    '/Lotus/Upgrades/Skins/Effects/BaruukPrimeEphemera',
  );
});

test('humanizeName : CamelCase → mots, préfixe MPV retiré', () => {
  assert.equal(humanizeName('/Lotus/StoreItems/Types/Items/ShipDecos/BaruukPrimeBobbleHead'), 'Baruuk Prime Bobble Head');
  assert.equal(humanizeName('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVetalaPrimeArmorSet'), 'Vetala Prime Armor Set');
});

test('splitFrameNames : segmentation gloutonne par préfixe, null si irrésoluble', () => {
  assert.deepEqual(splitFrameNames('RevenantBaruuk', FRAMES), ['Revenant', 'Baruuk']);
  assert.deepEqual(splitFrameNames('Baruuk', FRAMES), ['Baruuk']);
  assert.equal(splitFrameNames('Zephyrus', FRAMES), null); // aucun nom connu ne préfixe
});

test('parseFeaturedItem : décode un SKU de pack vedette, null pour les offres spéciales', () => {
  assert.deepEqual(
    parseFeaturedItem('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVBansheeMiragePrimeDualPack', FRAMES),
    { packKey: 'dual', frames: ['Banshee', 'Mirage'] },
  );
  assert.deepEqual(
    parseFeaturedItem('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVBaruukPrimeSinglePack', FRAMES),
    { packKey: 'single', frames: ['Baruuk'] },
  );
  // « LastChanceItemC » : offre spéciale du calendrier réel DE, sans frame identifiable.
  assert.equal(parseFeaturedItem('/Lotus/StoreItems/Types/StoreItems/Packages/MegaPrimeVault/LastChanceItemC', FRAMES), null);
});

test('resolveSchedule : fenêtre courante depuis Activation/Expiry, suivante depuis ScheduleInfo', () => {
  const vt = {
    Activation: dt(1_000_000),
    Expiry: dt(2_000_000),
    ScheduleInfo: [
      { Expiry: dt(1_000_000), FeaturedItem: '/Lotus/.../MPVAshVaubanPrimeDualPack' },
      { Expiry: dt(2_000_000), FeaturedItem: '/Lotus/.../MPVRevenantBaruukPrimeDualPack' },
      { Expiry: dt(3_000_000), PreviewHiddenUntil: dt(1_800_000), FeaturedItem: '/Lotus/.../MPVBansheeMiragePrimeDualPack' },
    ],
  };
  // Avant PreviewHiddenUntil : la suivante n'est pas encore révélée (le jeu ne montre qu'un
  // compte à rebours), mais ses dates sont déjà connues.
  const before = resolveSchedule(vt, 1_500_000, FRAMES);
  assert.deepEqual(before.current, { start: 1_000_000, end: 2_000_000 });
  assert.equal(before.next.revealed, false);
  assert.equal(before.next.pack, null);
  assert.deepEqual([before.next.start, before.next.end], [2_000_000, 3_000_000]);

  // Après : révélée, avec ses frames décodées.
  const after = resolveSchedule(vt, 1_900_000, FRAMES);
  assert.equal(after.next.revealed, true);
  assert.deepEqual(after.next.pack, { packKey: 'dual', frames: ['Banshee', 'Mirage'] });

  // Fin de calendrier connu (pas d'entrée après la courante) → next null, pas une erreur.
  const short = resolveSchedule({ ...vt, ScheduleInfo: vt.ScheduleInfo.slice(0, 2) }, 1_500_000, FRAMES);
  assert.equal(short.next, null);
});

test('guessOtherImage : bobblehead → Noggle, bundle → préfixe MPV retiré, override curé, sinon null', () => {
  assert.equal(guessOtherImage('/Lotus/StoreItems/Types/Items/ShipDecos/RevenantPrimeBobbleHead'), 'NoggleRevenantPrime.png');
  assert.equal(guessOtherImage('/Lotus/StoreItems/Types/Items/ShipDecos/BaruukPrimeBobbleHead'), 'NoggleBaruukPrime.png');
  assert.equal(guessOtherImage('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVetalaPrimeArmorSet'), 'VetalaPrimeArmorSet.png');
  assert.equal(guessOtherImage('/Lotus/StoreItems/Types/Items/ShipDecos/BaruukPrimePattern'), 'BaruukPrimeMandala.png');
  assert.equal(guessOtherImage('/Lotus/StoreItems/Types/Items/ShipDecos/SomeUnknownThing'), null);
  assert.equal(guessOtherImage(''), null);
});

test('armorSetPrefix : déduit le préfixe des pièces catalogue depuis le SKU du bundle', () => {
  assert.equal(
    armorSetPrefix('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVetalaPrimeArmorSet'),
    'Vetala Prime',
  );
  assert.equal(armorSetPrefix('/Lotus/Types/StoreItems/Packages/MegaPrimeVault/MPVVetalaPrimeArmorSet'), 'Vetala Prime');
  assert.equal(armorSetPrefix('/Lotus/StoreItems/Types/Items/ShipDecos/RevenantPrimeBobbleHead'), null);
  assert.equal(armorSetPrefix(''), null);
});

test('otherItemKey : dernier segment du chemin, stable au sein d\'une rotation', () => {
  assert.equal(otherItemKey('/Lotus/StoreItems/Types/Items/ShipDecos/BaruukPrimePattern'), 'BaruukPrimePattern');
  assert.equal(otherItemKey(''), null);
});

test('extractVaultRelicCodes : résout les 6 reliques par nom de combo (fixture wiki réelle)', () => {
  const wiki = fixture('prime-resurgence.wiki.txt');
  const codes = extractVaultRelicCodes(wiki, ['Revenant', 'Baruuk']);
  assert.deepEqual(codes, ['Lith A9', 'Lith T13', 'Meso R6', 'Neo P8', 'Axi B9', 'Axi C9']);
  // Ordre des mots insensible : le combo dans la page est "Revenant Baruuk", pas l'inverse.
  assert.deepEqual(extractVaultRelicCodes(wiki, ['Baruuk', 'Revenant']), codes);
  // Casse insensible.
  assert.deepEqual(extractVaultRelicCodes(wiki, ['revenant', 'BARUUK']), codes);
  // Combo absent de cet extrait de page → repli honnête, pas une liste inventée.
  assert.equal(extractVaultRelicCodes(wiki, ['Mag', 'Rhino']), null);
  assert.equal(extractVaultRelicCodes(wiki, []), null);
});
