// Fixtures = extraits RÉELS des pages/modules wiki (capturés lors de l'implémentation, cf.
// docs/technical-notes.md) — pas des exemples inventés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCosmeticsLua, parseSigilsLua, buildFrameCodenameMap, frameFromInternalName, operatorTarget,
  petSpeciesTarget, parseCosmeticAcquisitionTable, cleanCosmeticText, classifyCosmeticAcquisition,
  cosmeticWordKey, defaultCosmeticOwner,
} from '../src/cosmetics.mjs';

const WFSKIN_LUA = `return {
	["Amir Gemini Skin"] = {
		CodexSecret = false,
		Description = "Amir Beckett, the Hex's quirky, upbeat technician, brings a human face to the Volt Warframe.\\r\\n\\r\\nSwitch between Volt and Amir's fully voiced, customizable Gemini Skin with the included Amir Gemini Emote, even during missions.",
		ExcludeFromCodex = false,
		Image = "AmirGeminiSkin.png",
		InternalName = "/Lotus/Upgrades/Skins/Volt/WF1999VoltSkin",
		Link = "Amir Gemini Skin",
		Name = "Amir Gemini Skin",
		Type = "Skin"
	},
	["Ash Bai Hu Skin"] = {
		CodexSecret = false,
		Description = "A unique skin for the Ash Warframe, designed by Hitsu San.",
		ExcludeFromCodex = false,
		Image = "AshBaiHuSkin.png",
		InternalName = "/Lotus/Upgrades/Skins/Ninja/SWBaihuSkin",
		Link = "Ash Bai Hu Skin",
		Name = "Ash Bai Hu Skin",
		Type = "Skin"
	},
	["Ash Prime Skin"] = {
		CodexSecret = false,
		Description = "The standard issue skin for the Ash Prime Warframe.",
		ExcludeFromCodex = true,
		Image = "AshPrimeSkin.png",
		InternalName = "/Lotus/Upgrades/Skins/Ninja/AshPrimeSkin",
		Link = "Ash Prime Skin",
		Name = "Ash Prime Skin",
		Type = "Skin"
	},
};`;

const ARMOR_LUA = `return {
    ["Acanthus Prime Chest Plate"] = {
        CodexSecret = false,
        Description = "Cast a shadow of pure menace.",
        ExcludeFromCodex = false,
        Image = "AcanthusPrimeChestPlate.png",
        InternalName = "/Lotus/Upgrades/Skins/Armor/PrimeSetThree/PrimeSetThreeC",
        Link = "Acanthus Prime Chest Plate",
        Name = "Acanthus Prime Chest Plate",
        Part = "Chest",
        Type = "Armor"
    },
};`;

const OPERATOR_CLOTHING_LUA = `return {
    ["Athletic Leggings (Drifter)"] = {
        CodexSecret = false,
        Description = "Get your game on with this exclusive line of sportswear-inspired Drifter garments and accessories.",
        ExcludeFromCodex = false,
        Image = "LeggingsAdultAthletic.png",
        InternalName = "/Lotus/Upgrades/Skins/Operator/Leggings/LeggingsAdultAthletic",
        Link = "Athletic Leggings (Drifter)",
        Name = "Athletic Leggings (Drifter)",
        Type = "Leggings"
    },
    ["Athletic Leggings (Operator)"] = {
        CodexSecret = false,
        Description = "Get your game on with this exclusive line of sportswear-inspired Drifter garments and accessories.",
        ExcludeFromCodex = false,
        Image = "LeggingsAthletic.png",
        InternalName = "/Lotus/Upgrades/Skins/Operator/Leggings/LeggingsAthletic",
        Link = "Athletic Leggings (Operator)",
        Name = "Athletic Leggings (Operator)",
        Type = "Leggings"
    },
};`;

const FACE_LUA = `return {
    ["AdultFemaleHeadA"] = {
        CodexSecret = false,
        Description = "A Drifter head.",
        ExcludeFromCodex = true,
        Image = "AdultHeadFemaleA.png",
        InternalName = "/Lotus/Upgrades/Skins/Operator/Heads/AdultFemaleHeadA",
        Link = "AdultFemaleHeadA",
        Name = "AdultFemaleHeadA",
        Type = "Face"
    },
};`;

const EPHEMERA_WIKITABLE = `Some intro text.

{| class="wikitable sortable stickyHeader" style="width:80%;text-align:center;"
|-
! width=20%|Ephemera
! width=20%|Animation
! width=60%|Acquisition
|-
|[[File:VengefulChargeEphemera.png|120px|link=Vengeful Charge Ephemera]]<br>[[Vengeful Charge Ephemera]]
|[[File:VengefulChargeEphemera.gif|120px|link=Vengeful Charge Ephemera]]
| Appears on [[Kuva Liches]] with the {{D|Electricity}} element.
|-
|[[File:GlorianaEphemera.png|120px|link=Gloriana Ephemera]]<br>[[Gloriana Ephemera]]
|[[File:GlorianaEphemera.gif|120px|link=Gloriana Ephemera]]
|Appears on Sisters with the {{D|Cold}} element.
|}
`;

test('parseCosmeticsLua extrait les enregistrements à plat', () => {
  const recs = parseCosmeticsLua(WFSKIN_LUA);
  assert.equal(recs.length, 3);
  const amir = recs.find((r) => r.name === 'Amir Gemini Skin');
  assert.equal(amir.internalName, '/Lotus/Upgrades/Skins/Volt/WF1999VoltSkin');
  assert.equal(amir.image, 'AmirGeminiSkin.png');
  assert.ok(amir.description.includes("brings a human face to the Volt Warframe"));
  assert.ok(!amir.description.includes('\\r\\n')); // \r\n littéral converti
  assert.equal(amir.isTennogen, false);
  const bai = recs.find((r) => r.name === 'Ash Bai Hu Skin');
  assert.equal(bai.excludeFromCodex, false);
});

test('parseCosmeticsLua lit le champ de slot (Part/Type) quand demandé', () => {
  const recs = parseCosmeticsLua(ARMOR_LUA, 'Part');
  assert.equal(recs[0].slot, 'Chest');
  const clothing = parseCosmeticsLua(OPERATOR_CLOTHING_LUA, 'Type');
  assert.equal(clothing[0].slot, 'Leggings');
});

test('buildFrameCodenameMap + frameFromInternalName résolvent le codename réel du catalogue', () => {
  const items = [
    { name: 'Ash', unique_name: '/Lotus/Powersuits/Ninja/Ninja' },
    { name: 'Ash Prime', unique_name: '/Lotus/Powersuits/Ninja/AshPrime' },
    { name: 'Volt', unique_name: '/Lotus/Powersuits/Volt/Volt' },
    { name: 'Volt Prime', unique_name: '/Lotus/Powersuits/Volt/VoltPrime' },
    { name: 'Atlas', unique_name: '/Lotus/Powersuits/Brawler/Brawler' },
  ];
  const map = buildFrameCodenameMap(items);
  assert.equal(map.get('ninja'), 'Ash');
  assert.equal(map.get('brawler'), 'Atlas');
  assert.equal(frameFromInternalName('/Lotus/Upgrades/Skins/Ninja/SWBaihuSkin', map), 'Ash');
  assert.equal(frameFromInternalName('/Lotus/Upgrades/Skins/Volt/WF1999VoltSkin', map), 'Volt');
  // codename inconnu (regroupement communautaire générique) → repli honnête null
  assert.equal(frameFromInternalName('/Lotus/Upgrades/Skins/SteamWorkshop/Whatever', map), null);
});

test('operatorTarget distingue Operator/Drifter par suffixe, préfixe Adult/Child, puis description', () => {
  assert.equal(operatorTarget('Athletic Leggings (Drifter)', '', ''), 'drifter');
  assert.equal(operatorTarget('Athletic Leggings (Operator)', '', ''), 'operator');
  assert.equal(operatorTarget('AdultFemaleHeadA', '/Lotus/Upgrades/Skins/Operator/Heads/AdultFemaleHeadA', 'A Drifter head.'), 'drifter');
  assert.equal(operatorTarget('ChildMaleHeadB', '/Lotus/Upgrades/Skins/Operator/Heads/ChildMaleHeadB', 'An Operator head.'), 'operator');
  assert.equal(operatorTarget('Something', '', 'A fashionable accessory for your Operator.'), 'operator');
  assert.equal(operatorTarget('Something', '', 'No signal here.'), 'both');
});

test('petSpeciesTarget distingue les espèces par préfixe InternalName (gene_masking_kit/fur_pattern)', () => {
  assert.equal(petSpeciesTarget('/Lotus/Types/Game/KubrowPet/Colors/KubrowPetColorVibrantG'), 'Kubrow');
  assert.equal(petSpeciesTarget('/Lotus/Types/Game/CatbrowPet/Colors/CatbrowPetColorTertiaryEntrati'), 'Kavat');
  assert.equal(petSpeciesTarget('/Lotus/Types/Game/InfestedPredatorPet/Colors/PredasiteColorA'), 'Predasite');
  assert.equal(petSpeciesTarget('/Lotus/Types/Game/InfestedKavatPet/Colors/VulpaphylaColorA'), 'Vulpaphyla');
  assert.equal(petSpeciesTarget('/Lotus/Upgrades/Skins/Khora/VenariPatternA'), 'Venari');
  // Préfixe inconnu → repli honnête, pas de cible inventée.
  assert.equal(petSpeciesTarget('/Lotus/Upgrades/Skins/Whatever/Something'), null);
  assert.equal(petSpeciesTarget(''), null);
});

test('parseCosmeticAcquisitionTable lit la colonne Acquisition des pages hub', () => {
  const map = parseCosmeticAcquisitionTable(EPHEMERA_WIKITABLE);
  assert.equal(map.get('vengeful charge ephemera'), 'Appears on Kuva Liches with the Electricity element.');
  assert.equal(map.get('gloriana ephemera'), 'Appears on Sisters with the Cold element.');
});

test('cleanCosmeticText résout les templates {{D|X}} au dernier paramètre et retire les liens', () => {
  assert.equal(cleanCosmeticText('Appears on [[Kuva Liches]] with the {{D|Electricity}} element.'),
    'Appears on Kuva Liches with the Electricity element.');
  assert.equal(cleanCosmeticText("The '''Excalibur Proto-Armor Skin''' is available in the [[Market]] for {{pc|150}}."),
    'The Excalibur Proto-Armor Skin is available in the Market for 150.');
});

test('classifyCosmeticAcquisition — signaux vérifiés sur des pages réelles', () => {
  assert.equal(classifyCosmeticAcquisition({
    name: 'Ash Bai Hu Skin', description: 'A unique skin for the Ash Warframe, designed by Hitsu San.',
    acquisitionText: 'For PC players, this item is available only to players whose Warframe accounts are linked with Steam…',
  }), 'tennogen');
  assert.equal(classifyCosmeticAcquisition({
    name: 'Excalibur Proto-Armor Skin', description: 'Discovering the precise nature…',
    acquisitionText: 'The Excalibur Proto-Armor Skin is available in the Market for 150.',
  }), 'market');
  assert.equal(classifyCosmeticAcquisition({
    name: 'Amir Gemini Skin', description: '…',
    acquisitionText: 'The Amir Gemini Skin is available for individual purchase for 275, or as part of the 1999 Gemini Pact Collection for 1200.',
  }), 'market');
  assert.equal(classifyCosmeticAcquisition({
    name: 'Vengeful Charge Ephemera', description: null,
    acquisitionText: 'Appears on Kuva Liches with the Electricity element.',
  }), 'lich');
  assert.equal(classifyCosmeticAcquisition({
    name: 'Gloriana Ephemera', description: null,
    acquisitionText: 'Appears on Sisters with the Cold element.',
  }), 'lich');
  // Aucune page (redirect/absente) mais nom Prime explicite → fourni avec l'accès Prime.
  assert.equal(classifyCosmeticAcquisition({
    name: 'Ash Prime Skin', description: 'The standard issue skin for the Ash Prime Warframe.',
    acquisitionText: null,
  }), 'prime_bundle');
  // Ni page ni indice Prime → repli honnête, pas de faux positif.
  assert.equal(classifyCosmeticAcquisition({
    name: 'Acanthus Chest Plate', description: 'Cast a shadow of pure menace.', acquisitionText: null,
  }), 'other');
  // Champ Artists présent dans l'enregistrement lui-même (TennoGen sans texte d'acquisition dédié).
  assert.equal(classifyCosmeticAcquisition({
    name: 'Aures Diadem', description: 'A fashionable accessory.', acquisitionText: null, isTennogen: true,
  }), 'tennogen');
  // Nom de syndicat DIRECT (ancre de Sigil, ex. « Sigils#Ostron ») — signal plus précis que le mot
  // générique "syndicate"/"standing", reconnu via SYNDICATE_VENDORS (src/syndicates.mjs).
  assert.equal(classifyCosmeticAcquisition({
    name: 'Ostron Trusted Sigil', description: 'A sigil representing prestige gained with the Ostron.',
    acquisitionText: 'Ostron',
  }), 'syndicate');
  assert.equal(classifyCosmeticAcquisition({
    name: 'Perrin Loyalty Sigil', description: 'A sigil.', acquisitionText: 'Perrin Sequence',
  }), 'syndicate');
  // Une ancre sans correspondance connue (Arbitration, Enemy Drop…) reste 'other', honnête.
  assert.equal(classifyCosmeticAcquisition({
    name: 'Alad V Sigil', description: 'A sigil depicting Alad V.', acquisitionText: 'Enemy Drop Sigils',
  }), 'other');
});

// Fixture RÉELLE : extrait de Module:Sigils/data (?action=raw, 2026-08-31) — module SÉPARÉ de
// `Module:Cosmetics/data/*` (agrégé par le compilateur Lua du wiki dans la même table, cf.
// commentaire de tête de src/cosmetics.mjs), forme SANS `InternalName` contrairement aux autres
// sous-modules.
const SIGILS_LUA = `return {
	["Alad V Sigil"] = {
		Description = "A sigil depicting Alad V.",
		Image = "AladV_sigil.png",
		Name = "Alad V Sigil",
		Link = "Sigils#Enemy Drop Sigils",
		SellPrice = 1000,
	},
	["Ostron Trusted Sigil"] = {
		Image = "OstronTrustedSigil.png",
		Name = "Ostron Trusted Sigil",
		Description = "A sigil representing prestige gained with the Ostron.",
		Link = "Sigils#Ostron"
	},
	["Imminent Eclipse Sigil"] = {
		Image = "ImminentEclipse_w.png",
		Name = "Imminent Eclipse Sigil",
		Description = "Captures the moment when the darkness overcomes the light.",
		Link = "Sigils#Daily Tribute Milestone Sigils"
	},
}`;

test('parseSigilsLua — pas d\'InternalName (forme différente des autres sous-modules), unique_name synthétique STABLE dérivé de la clé Lua, ancre de Link extraite', () => {
  const rows = parseSigilsLua(SIGILS_LUA);
  assert.equal(rows.length, 3);
  const alad = rows.find((r) => r.name === 'Alad V Sigil');
  assert.equal(alad.internalName, '/Lotus/Synthetic/Sigil/AladVSigil');
  assert.equal(alad.image, 'AladV_sigil.png');
  assert.equal(alad.anchor, 'Enemy Drop Sigils');
  assert.equal(alad.link, 'Sigils'); // page unique, jamais un lien individuel (aucune page par sigil)
  const ostron = rows.find((r) => r.name === 'Ostron Trusted Sigil');
  assert.equal(ostron.anchor, 'Ostron');
  const tribute = rows.find((r) => r.name === 'Imminent Eclipse Sigil');
  assert.equal(tribute.anchor, 'Daily Tribute Milestone Sigils');
  // Rejoue la même clé → même unique_name (stabilité entre 2 enrich successifs).
  const again = parseSigilsLua(SIGILS_LUA).find((r) => r.name === 'Alad V Sigil');
  assert.equal(again.internalName, alad.internalName);
});

// Fixtures = vraies lignes du catalogue réel (data/warframe-tracker.db, inspectées lors de
// l'implémentation, 2026-09-10, signalé « les cosmetics de base — skin standard du railjack — ne
// sont pas cochés comme possédés »).
test('cosmeticWordKey — comparaison par ENSEMBLE de mots, insensible à l\'ordre et au jeton "default"', () => {
  assert.equal(cosmeticWordKey('Shade Prisma'), cosmeticWordKey('Prisma Shade')); // DE inverse l'ordre pour ce sentinel précis, vérifié réel
  assert.equal(cosmeticWordKey('Nautilus Prime Default'), cosmeticWordKey('Nautilus Prime'));
  assert.notEqual(cosmeticWordKey('Voidrig'), cosmeticWordKey('Bonewidow'));
});

test('defaultCosmeticOwner — railjack_skin toujours possédé (vaisseau singulier, aucun hull alternatif à débloquer)', () => {
  assert.deepEqual(
    defaultCosmeticOwner('railjack_skin', 'Railjack Skin', '/Lotus/Upgrades/Skins/RailJack/RailjackDefaultSkin', null),
    { mode: 'always' },
  );
});

test('defaultCosmeticOwner — landing_craft_livery : SEUL le Liset (vaisseau de départ gratuit), pas les autres hulls (chacun un déblocage séparé)', () => {
  assert.deepEqual(
    defaultCosmeticOwner('landing_craft_livery', 'Liset Skin', '/Lotus/Upgrades/Skins/Liset/LisetSkinFlavourItemDefault', null),
    { mode: 'always' },
  );
  // « Scimitar Skin » (déblocage quête séparé, jamais tracé par cet outil) — repli honnête null.
  assert.equal(
    defaultCosmeticOwner('landing_craft_livery', 'Scimitar Skin', '/Lotus/Upgrades/Skins/Liset/LisetBlueSkyDefault', null),
    null,
  );
});

test('defaultCosmeticOwner — sentinel_skin/archwing_skin : possession dérivée du NOM de l\'item catalogue (mots comparés par ensemble)', () => {
  assert.deepEqual(
    defaultCosmeticOwner('sentinel_skin', 'Carrier Skin', '/Lotus/Upgrades/Skins/Sentinels/Skins/Defaults/DefaultCarrierSkin', null),
    { mode: 'item', words: cosmeticWordKey('Carrier') },
  );
  // Cas réel du réordonnement DE : cosmétique « Shade Prisma », item catalogue « Prisma Shade ».
  assert.deepEqual(
    defaultCosmeticOwner('sentinel_skin', 'Shade Prisma Skin', '/Lotus/Upgrades/Skins/Sentinels/Skins/Defaults/DefaultShadePrismaSkin', null).words,
    cosmeticWordKey('Prisma Shade'),
  );
  assert.deepEqual(
    defaultCosmeticOwner('archwing_skin', 'Odonata Prime Skin', '/Lotus/Upgrades/Skins/Archwing/PrimeDefaultArchwingSkin', null),
    { mode: 'item', words: cosmeticWordKey('Odonata Prime') },
  );
});

test('defaultCosmeticOwner — necramech_skin : Skin ET Helmet dérivent tous deux le nom du Necramech seul', () => {
  const skin = defaultCosmeticOwner('necramech_skin', 'Voidrig Necramech Skin', '/Lotus/Upgrades/Skins/Necramech/NecramechVoidRigDefaultSkin', null);
  const helm = defaultCosmeticOwner('necramech_skin', 'Voidrig Necramech Helmet', '/Lotus/Upgrades/Skins/Necramech/NecramechVoidRigDefaultHelmet', null);
  assert.deepEqual(skin, { mode: 'item', words: cosmeticWordKey('Voidrig') });
  assert.deepEqual(helm, { mode: 'item', words: cosmeticWordKey('Voidrig') });
});

test('defaultCosmeticOwner — fur_pattern : SEULES Predasite/Vulpaphyla ont une entrée Default, gérées par espèce (`target`)', () => {
  assert.deepEqual(
    defaultCosmeticOwner('fur_pattern', 'Deimos Predasite Pattern', '/Lotus/Types/Game/InfestedPredatorPet/Patterns/InfestedPredatorPatternDefault', 'Predasite'),
    { mode: 'species', species: 'Predasite' },
  );
});

test('defaultCosmeticOwner — repli null honnête pour les kinds sans signal de possession fiable (armor/kaithe_tack/kubrow_collar/atomicycle_livery) et tout cosmétique NON "Default"', () => {
  // `armor` : le dossier "WarframeDefaults" du wiki n'est PAS le look de base, ce sont des pièces
  // bundled avec un skin précis payant (ex. Ember Pyraxis Shoulder Pads) — jamais couvert ici.
  assert.equal(defaultCosmeticOwner('armor', 'Frost Ion Armor', '/Lotus/Upgrades/Skins/Armor/WarframeDefaults/SWIonFrostArmArmor', null), null);
  assert.equal(defaultCosmeticOwner('kaithe_tack', 'Aetigo Tail', '/Lotus/Upgrades/Skins/Horse/ErsatzHorseTailDefaultA', null), null);
  assert.equal(defaultCosmeticOwner('kubrow_collar', 'Taichen Kubrow Collar', '/Lotus/Upgrades/Skins/Kubrows/Collars/KubrowCollarDefault', null), null);
  assert.equal(defaultCosmeticOwner('atomicycle_livery', 'Standard Livery', '/Lotus/Upgrades/Skins/Motorcycle/MotorcycleDefaultSkin', null), null);
  // Un skin RÉELLEMENT acquis (pas "Default" dans son unique_name) reste géré par `user_cosmetic` seul.
  assert.equal(defaultCosmeticOwner('sentinel_skin', 'Wyrm Coalitium Skin', '/Lotus/Upgrades/Skins/Sentinels/Skins/WyrmCoalitiumSkin', null), null);
});
