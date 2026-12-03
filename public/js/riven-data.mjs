// Données Riven (module PUR, testé). SEULE source des chiffres = le parseur riven autoritaire
// de calamity-inc (https://calamity-inc.github.io/warframe-riven-info/RivenParser.js), lui-même
// dérivé de l'export DE — le MÊME algorithme que browse.wf/rivencalc. Ni l'export DE public ni
// WFCD n'exposent les `value` par tag → cette table est copiée VERBATIM du parseur (générée,
// pas transcrite à la main). La disposition d'arme (`omegaAttenuation`) vit déjà dans
// item.base_stats.riven (enrich, cf. scripts/enrich-official.mjs) : ce module ne la connaît pas,
// l'appelant la fournit.
//
// Un « rivenType » = la clé du mod randomisé (partie après /Lotus/Upgrades/Mods/Randomized/).
// 7 types réels couvrent tout l'arsenal rivenable (Sentinel weapon écarté : pas de riven Rare) :
//   Rifle (fusils/arcs/snipers), Shotgun, Pistol (secondaires), Melee, Archgun,
//   ModularPistol (Kitgun), ModularMelee (Zaw). Primary = un seul type (Bow/Sniper repliés sur
//   Rifle) — même règle « un seul filtre » que les mods/arcanes du projet.
//
// `value` par tag = valeur de base par unité de qualité (le calcul de riven-grade.mjs la
// multiplie par 1.5 × disposition × 10 × qualité[0.9..1.1] × atténuation-nb-buffs × (rang+1)).

export const RIVEN_TAGS = {
  "LotusArchgunRandomModRare": [
    { tag: "WeaponArmorPiercingDamageMod", value: 0.01, prefix: "insi", suffix: "cak" },
    { tag: "WeaponCritChanceMod", value: 0.0111, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.0089, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.0133, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.0133, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFireRateMod", value: 0.00667, prefix: "croni", suffix: "dra" },
    { tag: "WeaponFreezeDamageMod", value: 0.0133, prefix: "geli", suffix: "do" },
    { tag: "WeaponImpactDamageMod", value: 0.01, prefix: "magna", suffix: "ton" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponSlashDamageMod", value: 0.01, prefix: "sci", suffix: "sus" },
    { tag: "WeaponStunChanceMod", value: 0.0067, prefix: "hexa", suffix: "dex" },
    { tag: "WeaponToxinDamageMod", value: 0.0133, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponAmmoMaxMod", value: 0.0111, prefix: "ampi", suffix: "bin" },
    { tag: "WeaponClipMaxMod", value: 0.0067, prefix: "arma", suffix: "tin" },
    { tag: "WeaponDamageAmountMod", value: 0.0111, prefix: "visi", suffix: "ata" },
    { tag: "WeaponFireIterationsMod", value: 0.0067, prefix: "sati", suffix: "can" },
    { tag: "WeaponPunctureDepthMod", value: 0.03, prefix: "lexi", suffix: "nok" },
    { tag: "WeaponRecoilReductionMod", value: -0.01, prefix: "zeti", suffix: "mag" },
    { tag: "WeaponReloadSpeedMod", value: 0.0111, prefix: "feva", suffix: "tak" },
    { tag: "WeaponFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponZoomFovMod", value: 0.006666, prefix: "hera", suffix: "lis" },
  ],
  "LotusModularMeleeRandomModRare": [
    { tag: "WeaponMeleeDamageMod", value: 0.0183, prefix: "visi", suffix: "ata" },
    { tag: "WeaponArmorPiercingDamageMod", value: 0.0133, prefix: "insi", suffix: "cak" },
    { tag: "WeaponImpactDamageMod", value: 0.0133, prefix: "magna", suffix: "ton" },
    { tag: "WeaponSlashDamageMod", value: 0.0133, prefix: "sci", suffix: "sus" },
    { tag: "WeaponCritChanceMod", value: 0.02, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.01, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.01, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.01, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFreezeDamageMod", value: 0.01, prefix: "geli", suffix: "do" },
    { tag: "WeaponToxinDamageMod", value: 0.01, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponMeleeFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponMeleeFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponMeleeFactionDamageInfested", value: 0.005, prefix: "pura", suffix: "ada" },
    { tag: "WeaponFireRateMod", value: 0.0061, prefix: "croni", suffix: "dra" },
    { tag: "WeaponStunChanceMod", value: 0.01, prefix: "hexa", suffix: "dex" },
    { tag: "ComboDurationMod", value: 0.09, prefix: "tempi", suffix: "nem" },
    { tag: "SlideAttackCritChanceMod", value: 0.013334, prefix: "pleci", suffix: "nent" },
    { tag: "WeaponMeleeRangeIncMod", value: 0.02158, prefix: "locti", suffix: "tor" },
    { tag: "WeaponMeleeFinisherDamageMod", value: 0.0133, prefix: "exi", suffix: "cta" },
    { tag: "WeaponMeleeComboEfficiencyMod", value: 0.00816, prefix: "forti", suffix: "us" },
    { tag: "WeaponMeleeComboInitialBonusMod", value: 0.27224, prefix: "para", suffix: "um" },
    { tag: "WeaponMeleeComboPointsOnHitMod", value: -0.01165, prefix: null, suffix: null },
    { tag: "WeaponMeleeComboBonusOnHitMod", value: 0.00653, prefix: "laci", suffix: "nus" },
  ],
  "LotusModularPistolRandomModRare": [
    { tag: "WeaponArmorPiercingDamageMod", value: 0.01333, prefix: "insi", suffix: "cak" },
    { tag: "WeaponCritChanceMod", value: 0.016666, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.01, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.01, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.01, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFireRateMod", value: 0.0083, prefix: "croni", suffix: "dra" },
    { tag: "WeaponFreezeDamageMod", value: 0.01, prefix: "geli", suffix: "do" },
    { tag: "WeaponImpactDamageMod", value: 0.013333, prefix: "magna", suffix: "ton" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponSlashDamageMod", value: 0.013333, prefix: "sci", suffix: "sus" },
    { tag: "WeaponStunChanceMod", value: 0.01, prefix: "hexa", suffix: "dex" },
    { tag: "WeaponToxinDamageMod", value: 0.01, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponAmmoMaxMod", value: 0.01, prefix: "ampi", suffix: "bin" },
    { tag: "WeaponClipMaxMod", value: 0.005555, prefix: "arma", suffix: "tin" },
    { tag: "WeaponDamageAmountMod", value: 0.0244, prefix: "visi", suffix: "ata" },
    { tag: "WeaponFireIterationsMod", value: 0.0133, prefix: "sati", suffix: "can" },
    { tag: "WeaponProjectileSpeedMod", value: 0.01, prefix: "conci", suffix: "nak" },
    { tag: "WeaponPunctureDepthMod", value: 0.03, prefix: "lexi", suffix: "nok" },
    { tag: "WeaponRecoilReductionMod", value: -0.01, prefix: "zeti", suffix: "mag" },
    { tag: "WeaponReloadSpeedMod", value: 0.005555, prefix: "feva", suffix: "tak" },
    { tag: "WeaponFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponFactionDamageInfested", value: 0.005, prefix: "pura", suffix: "ada" },
    { tag: "WeaponZoomFovMod", value: 0.0089, prefix: "hera", suffix: "lis" },
  ],
  "LotusPistolRandomModRare": [
    { tag: "WeaponArmorPiercingDamageMod", value: 0.01333, prefix: "insi", suffix: "cak" },
    { tag: "WeaponCritChanceMod", value: 0.016666, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.01, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.01, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.01, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFireRateMod", value: 0.0083, prefix: "croni", suffix: "dra" },
    { tag: "WeaponFreezeDamageMod", value: 0.01, prefix: "geli", suffix: "do" },
    { tag: "WeaponImpactDamageMod", value: 0.013333, prefix: "magna", suffix: "ton" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponSlashDamageMod", value: 0.013333, prefix: "sci", suffix: "sus" },
    { tag: "WeaponStunChanceMod", value: 0.01, prefix: "hexa", suffix: "dex" },
    { tag: "WeaponToxinDamageMod", value: 0.01, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponAmmoMaxMod", value: 0.01, prefix: "ampi", suffix: "bin" },
    { tag: "WeaponClipMaxMod", value: 0.005555, prefix: "arma", suffix: "tin" },
    { tag: "WeaponDamageAmountMod", value: 0.0244, prefix: "visi", suffix: "ata" },
    { tag: "WeaponFireIterationsMod", value: 0.0133, prefix: "sati", suffix: "can" },
    { tag: "WeaponProjectileSpeedMod", value: 0.01, prefix: "conci", suffix: "nak" },
    { tag: "WeaponPunctureDepthMod", value: 0.03, prefix: "lexi", suffix: "nok" },
    { tag: "WeaponRecoilReductionMod", value: -0.01, prefix: "zeti", suffix: "mag" },
    { tag: "WeaponReloadSpeedMod", value: 0.005555, prefix: "feva", suffix: "tak" },
    { tag: "WeaponFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponFactionDamageInfested", value: 0.005, prefix: "pura", suffix: "ada" },
    { tag: "WeaponZoomFovMod", value: 0.0089, prefix: "hera", suffix: "lis" },
  ],
  "LotusRifleRandomModRare": [
    { tag: "WeaponArmorPiercingDamageMod", value: 0.01333, prefix: "insi", suffix: "cak" },
    { tag: "WeaponCritChanceMod", value: 0.016666, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.013333, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.01, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.01, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFireRateMod", value: 0.00667, prefix: "croni", suffix: "dra" },
    { tag: "WeaponFreezeDamageMod", value: 0.01, prefix: "geli", suffix: "do" },
    { tag: "WeaponImpactDamageMod", value: 0.013333, prefix: "magna", suffix: "ton" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponSlashDamageMod", value: 0.013333, prefix: "sci", suffix: "sus" },
    { tag: "WeaponStunChanceMod", value: 0.01, prefix: "hexa", suffix: "dex" },
    { tag: "WeaponToxinDamageMod", value: 0.01, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponAmmoMaxMod", value: 0.00555, prefix: "ampi", suffix: "bin" },
    { tag: "WeaponClipMaxMod", value: 0.005555, prefix: "arma", suffix: "tin" },
    { tag: "WeaponDamageAmountMod", value: 0.018333, prefix: "visi", suffix: "ata" },
    { tag: "WeaponFireIterationsMod", value: 0.01, prefix: "sati", suffix: "can" },
    { tag: "WeaponProjectileSpeedMod", value: 0.01, prefix: "conci", suffix: "nak" },
    { tag: "WeaponPunctureDepthMod", value: 0.03, prefix: "lexi", suffix: "nok" },
    { tag: "WeaponRecoilReductionMod", value: -0.01, prefix: "zeti", suffix: "mag" },
    { tag: "WeaponReloadSpeedMod", value: 0.005555, prefix: "feva", suffix: "tak" },
    { tag: "WeaponFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponFactionDamageInfested", value: 0.005, prefix: "pura", suffix: "ada" },
    { tag: "WeaponZoomFovMod", value: 0.006666, prefix: "hera", suffix: "lis" },
  ],
  "LotusShotgunRandomModRare": [
    { tag: "WeaponArmorPiercingDamageMod", value: 0.01333, prefix: "insi", suffix: "cak" },
    { tag: "WeaponCritChanceMod", value: 0.01, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.01, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.01, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.01, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFireRateMod", value: 0.01, prefix: "croni", suffix: "dra" },
    { tag: "WeaponFreezeDamageMod", value: 0.01, prefix: "geli", suffix: "do" },
    { tag: "WeaponImpactDamageMod", value: 0.013333, prefix: "magna", suffix: "ton" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponSlashDamageMod", value: 0.013333, prefix: "sci", suffix: "sus" },
    { tag: "WeaponStunChanceMod", value: 0.01, prefix: "hexa", suffix: "dex" },
    { tag: "WeaponToxinDamageMod", value: 0.01, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponAmmoMaxMod", value: 0.01, prefix: "ampi", suffix: "bin" },
    { tag: "WeaponClipMaxMod", value: 0.005555, prefix: "arma", suffix: "tin" },
    { tag: "WeaponDamageAmountMod", value: 0.0183, prefix: "visi", suffix: "ata" },
    { tag: "WeaponFireIterationsMod", value: 0.0133, prefix: "sati", suffix: "can" },
    { tag: "WeaponProjectileSpeedMod", value: 0.01, prefix: "conci", suffix: "nak" },
    { tag: "WeaponPunctureDepthMod", value: 0.03, prefix: "lexi", suffix: "nok" },
    { tag: "WeaponRecoilReductionMod", value: -0.01, prefix: "zeti", suffix: "mag" },
    { tag: "WeaponReloadSpeedMod", value: 0.005555, prefix: "feva", suffix: "tak" },
    { tag: "WeaponFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponFactionDamageInfested", value: 0.005, prefix: "pura", suffix: "ada" },
  ],
  "PlayerMeleeWeaponRandomModRare": [
    { tag: "WeaponMeleeDamageMod", value: 0.0183, prefix: "visi", suffix: "ata" },
    { tag: "WeaponArmorPiercingDamageMod", value: 0.0133, prefix: "insi", suffix: "cak" },
    { tag: "WeaponImpactDamageMod", value: 0.0133, prefix: "magna", suffix: "ton" },
    { tag: "WeaponSlashDamageMod", value: 0.0133, prefix: "sci", suffix: "sus" },
    { tag: "WeaponCritChanceMod", value: 0.02, prefix: "crita", suffix: "cron" },
    { tag: "WeaponCritDamageMod", value: 0.01, prefix: "acri", suffix: "tis" },
    { tag: "WeaponElectricityDamageMod", value: 0.01, prefix: "vexi", suffix: "tio" },
    { tag: "WeaponFireDamageMod", value: 0.01, prefix: "igni", suffix: "pha" },
    { tag: "WeaponFreezeDamageMod", value: 0.01, prefix: "geli", suffix: "do" },
    { tag: "WeaponToxinDamageMod", value: 0.01, prefix: "toxi", suffix: "tox" },
    { tag: "WeaponProcTimeMod", value: 0.01111, prefix: "deci", suffix: "des" },
    { tag: "WeaponMeleeFactionDamageCorpus", value: 0.005, prefix: "manti", suffix: "tron" },
    { tag: "WeaponMeleeFactionDamageGrineer", value: 0.005, prefix: "argi", suffix: "con" },
    { tag: "WeaponMeleeFactionDamageInfested", value: 0.005, prefix: "pura", suffix: "ada" },
    { tag: "WeaponFireRateMod", value: 0.0061, prefix: "croni", suffix: "dra" },
    { tag: "WeaponStunChanceMod", value: 0.01, prefix: "hexa", suffix: "dex" },
    { tag: "ComboDurationMod", value: 0.09, prefix: "tempi", suffix: "nem" },
    { tag: "SlideAttackCritChanceMod", value: 0.013334, prefix: "pleci", suffix: "nent" },
    { tag: "WeaponMeleeRangeIncMod", value: 0.02158, prefix: "locti", suffix: "tor" },
    { tag: "WeaponMeleeFinisherDamageMod", value: 0.0133, prefix: "exi", suffix: "cta" },
    { tag: "WeaponMeleeComboEfficiencyMod", value: 0.00816, prefix: "forti", suffix: "us" },
    { tag: "WeaponMeleeComboInitialBonusMod", value: 0.27224, prefix: "para", suffix: "um" },
    { tag: "WeaponMeleeComboPointsOnHitMod", value: -0.01165, prefix: null, suffix: null },
    { tag: "WeaponMeleeComboBonusOnHitMod", value: 0.00653, prefix: "laci", suffix: "nus" },
  ],
};

// Atténuations selon le NOMBRE de stats (index = nombre). Portées verbatim du parseur.
export const NUM_BUFFS_ATTEN = [0, 1, 0.66000003, 0.5, 0.40000001, 0.34999999];
export const NUM_BUFFS_CURSE_ATTEN = [0, 1, 0.33000001, 0.5, 1.25, 1.5];

// « SentinelWeaponRiven » (2026-08-31) : PAS une clé DE authentique (aucune source ne la confirme,
// contrairement aux 7 ci-dessus copiées verbatim de RivenParser.js) — même LISTE de tags que Rifle
// (vocabulaire de saisie seulement, cf. UNGRADED_RIVEN_TYPES plus bas : `value` jamais consommé,
// gradeRiven n'est jamais appelée pour ce type).
RIVEN_TAGS.SentinelWeaponRiven = RIVEN_TAGS.LotusRifleRandomModRare;

export const RIVEN_TYPES = Object.keys(RIVEN_TAGS);

// Ordre humain + libellé court de chaque type (affichage / choix manuel quand l'arme n'est pas
// dans l'arsenal). ModularPistol = Kitgun, ModularMelee = Zaw.
export const RIVEN_TYPE_LABELS = {
  LotusRifleRandomModRare: 'Rifle',
  LotusShotgunRandomModRare: 'Shotgun',
  LotusPistolRandomModRare: 'Pistol',
  PlayerMeleeWeaponRandomModRare: 'Melee',
  LotusArchgunRandomModRare: 'Archgun',
  LotusModularPistolRandomModRare: 'Kitgun',
  LotusModularMeleeRandomModRare: 'Zaw',
  SentinelWeaponRiven: 'Sentinel',
};

// Méta par tag : nom affiché + unité + règles de forme.
//   unit 'pct'  → l'affichage in-game est value×100 (« +165% »). Faction damage compris : le jeu
//                 l'affiche en pourcentage, contrairement au brut de rivencalc (choix assumé,
//                 pour matcher ce que le joueur LIT en jeu).
//   unit 'flat' → l'affichage est la valeur brute (secondes, mètres, points de combo).
//   melee       → nom alternatif quand le tag est sur une arme de mêlée (Fire Rate → Attack Speed).
//   negBase     → base négative : un roll POSITIF (bon) réduit une nuisance (recul, points de
//                 combo perdus) ; l'affichage garde le signe du calcul.
// (ex-flag noCurse sur faction damage RETIRÉ 2026-07-20 : une capture réelle montre
//  « x0,68 Damage to Infested » en malédiction — le "jamais en malédiction" était faux, faction
//  damage suit la règle par défaut : négatif affiché = malédiction.)
export const TAG_META = {
  WeaponDamageAmountMod:        { name: 'Damage', unit: 'pct' },
  WeaponMeleeDamageMod:         { name: 'Melee Damage', unit: 'pct' },
  WeaponCritChanceMod:          { name: 'Critical Chance', unit: 'pct' },
  WeaponCritDamageMod:          { name: 'Critical Damage', unit: 'pct' },
  WeaponFireRateMod:            { name: 'Fire Rate', melee: 'Attack Speed', unit: 'pct' },
  WeaponFireIterationsMod:      { name: 'Multishot', unit: 'pct' },
  WeaponStunChanceMod:          { name: 'Status Chance', unit: 'pct' },
  WeaponProcTimeMod:            { name: 'Status Duration', unit: 'pct' },
  WeaponClipMaxMod:             { name: 'Magazine Capacity', unit: 'pct' },
  WeaponAmmoMaxMod:             { name: 'Ammo Maximum', unit: 'pct' },
  WeaponReloadSpeedMod:         { name: 'Reload Speed', unit: 'pct' },
  WeaponRecoilReductionMod:     { name: 'Recoil', unit: 'pct', negBase: true },
  WeaponZoomFovMod:             { name: 'Zoom', unit: 'pct' },
  WeaponProjectileSpeedMod:     { name: 'Projectile Flight Speed', unit: 'pct' },
  WeaponPunctureDepthMod:       { name: 'Punch Through', unit: 'flat' },
  WeaponArmorPiercingDamageMod: { name: 'Puncture', unit: 'pct' },
  WeaponImpactDamageMod:        { name: 'Impact', unit: 'pct' },
  WeaponSlashDamageMod:         { name: 'Slash', unit: 'pct' },
  WeaponFireDamageMod:          { name: 'Heat', unit: 'pct' },
  WeaponFreezeDamageMod:        { name: 'Cold', unit: 'pct' },
  WeaponElectricityDamageMod:   { name: 'Electricity', unit: 'pct' },
  WeaponToxinDamageMod:         { name: 'Toxin', unit: 'pct' },
  WeaponFactionDamageGrineer:      { name: 'Damage to Grineer', unit: 'pct' },
  WeaponFactionDamageCorpus:       { name: 'Damage to Corpus', unit: 'pct' },
  WeaponFactionDamageInfested:     { name: 'Damage to Infested', unit: 'pct' },
  WeaponMeleeFactionDamageGrineer:  { name: 'Damage to Grineer', unit: 'pct' },
  WeaponMeleeFactionDamageCorpus:   { name: 'Damage to Corpus', unit: 'pct' },
  WeaponMeleeFactionDamageInfested: { name: 'Damage to Infested', unit: 'pct' },
  ComboDurationMod:             { name: 'Combo Duration', unit: 'flat' },
  SlideAttackCritChanceMod:     { name: 'Slide Attack Critical Chance', unit: 'pct' },
  WeaponMeleeRangeIncMod:       { name: 'Range', unit: 'flat' },
  WeaponMeleeFinisherDamageMod: { name: 'Finisher Damage', unit: 'pct' },
  WeaponMeleeComboEfficiencyMod:    { name: 'Heavy Attack Efficiency', unit: 'pct' },
  WeaponMeleeComboInitialBonusMod:  { name: 'Initial Combo', unit: 'flat' },
  WeaponMeleeComboPointsOnHitMod:   { name: 'Additional Combo Count Chance', unit: 'pct', negBase: true },
  WeaponMeleeComboBonusOnHitMod:    { name: 'Chance to gain Combo Count', unit: 'pct' },
};

// Nom affiché d'un tag pour un type donné (résout Fire Rate → Attack Speed sur la mêlée).
export function tagName(tag, rivenType) {
  const m = TAG_META[tag];
  if (!m) return tag;
  const isMelee = rivenType === 'PlayerMeleeWeaponRandomModRare' || rivenType === 'LotusModularMeleeRandomModRare';
  return (isMelee && m.melee) ? m.melee : m.name;
}

export const tagUnit = (tag) => TAG_META[tag]?.unit || 'pct';

// Liste des tags valides d'un type (pour peupler les sélecteurs de stat).
export const tagsForType = (rivenType) => (RIVEN_TAGS[rivenType] || []).map((e) => e.tag);

// Map catégorie d'arsenal + sous-classe → rivenType. `category`/`weaponClass` = colonnes item ;
// `modularKind` = kind d'un assemblage modulaire (kitgun/zaw) quand l'arme n'est pas dans `item`.
// Renvoie null si l'arme n'accepte pas de riven (Warframe, arch-melee, etc.).
export function weaponRivenType({ category, weaponClass, modularKind } = {}) {
  if (modularKind === 'kitgun') return 'LotusModularPistolRandomModRare';
  if (modularKind === 'zaw') return 'LotusModularMeleeRandomModRare';
  const cat = (category || '').toLowerCase();
  const cls = (weaponClass || '').toLowerCase();
  // Armes de sentinelle (Deth Machine Rifle, Sweeper, Stinger…) : « Companion Weapon » riven en
  // jeu (vérifié wiki.warframe.com/w/Riven_Mods), disposition RÉELLE déjà en base
  // (item.base_stats.riven, WFCD la fournit comme pour toute arme) — mais AUCUNE table de valeurs
  // par tag dans RivenParser.js (la source déjà utilisée pour tout le reste, cf. RIVEN_TAGS) :
  // grade DÉLIBÉRÉMENT désactivé pour ce type (choix explicite de l'utilisateur, cf.
  // UNGRADED_RIVEN_TYPES/CLAUDE.md) — stats suivies telles que saisies, sans lettre S..F ni roll%.
  if (cat === 'sentinel') return 'SentinelWeaponRiven';
  if (cat === 'melee') return 'PlayerMeleeWeaponRandomModRare';
  if (cat === 'archgun' || cat === 'arch-gun') return 'LotusArchgunRandomModRare';
  if (cat === 'secondary') return 'LotusPistolRandomModRare';
  if (cat === 'primary') {
    return cls === 'shotgun' ? 'LotusShotgunRandomModRare' : 'LotusRifleRandomModRare';
  }
  // Repli sur la sous-classe seule (arme hors catégorie standard mais typée).
  if (cls === 'shotgun') return 'LotusShotgunRandomModRare';
  if (['rifle', 'bow', 'sniper'].includes(cls)) return 'LotusRifleRandomModRare';
  if (['pistol', 'dual pistols', 'throwing'].includes(cls)) return 'LotusPistolRandomModRare';
  return null;
}

// Type SANS grade (2026-08-31, demandé) : RivenParser.js (source des valeurs par tag pour les 7
// autres types, cf. en-tête de fichier) n'a AUCUNE entrée pour les rivens de sentinelle — inventer
// des magnitudes serait présenter un faux grade comme réel. `RIVEN_TAGS['SentinelWeaponRiven']`
// existe seulement pour donner un VOCABULAIRE de stats valide à `cleanRivenStats` (les mêmes noms
// que Rifle, univers mécaniquement le plus proche — arme automatique à distance) ; ses `value`
// n'alimentent jamais un calcul, cf. le garde-fou dans resolveRiven/routes/rivens.mjs et
// renderPreview/public/js/rivens.mjs, qui sautent gradeRiven pour tout type listé ici.
export const UNGRADED_RIVEN_TYPES = new Set(['SentinelWeaponRiven']);
