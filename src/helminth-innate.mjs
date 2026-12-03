// Capacités Helminth « innées » : les pouvoirs propres au système Helminth lui-même,
// débloqués en montant le rang (Metamorphosis) de l'Helminth — PAS par subsomption d'une
// Warframe. Elles s'injectent dans n'importe quelle frame comme une aptitude subsumée.
//
// Catalogue statique maintenu à la main (même esprit que data/helminth-seed.json). Source :
// WFCD/warframe-items → data/json/Warframes.json → entrée « Helminth » → champ `abilities`
// (uniqueName /Lotus/Powersuits/PowersuitAbilities/Helminth*). À régénérer si DE en ajoute.
// `image` = imageName WFCD, servi tel quel par le proxy /img/ (CDN cdn.warframestat.us).
//
// `key` = slug stable (kebab-case) utilisé en base (user_helminth_innate.ability_key) et dans
// l'URL PUT /api/helminth-innate/:key.

// `uniqueName` (2026-09-04, ajouté) : les 13 identifiants DE réels, tirés de l'entrée pseudo-frame
// « Helminth » du dump source WFCD/warframe-items (Warframes.json) — le pseudo-frame liste les 13
// aptitudes innées avec leur vrai `uniqueName`, vérifié un par un contre le nom/description/image
// déjà en place ici. Sert à résoudre `AbilityOverride.Ability` d'un dump d'inventaire brut (cf.
// src/inventory-import.mjs) vers CETTE aptitude, sans dépendre du nom de fichier d'icône (qui ne
// suit PAS toujours le même schéma que le uniqueName, ex. HelminthEnergyShareAbility ↔ image
// HelminthAbilitiesEnergyTransfer.png — diverge du uniqueName, jamais dérivable l'un de l'autre).
export const HELMINTH_INNATE = [
  { key: 'empower', name: 'Empower', description: 'Increase the strength of your next ability use.', image: 'HelminthStrengthAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthStrengthAbility' },
  { key: 'energized-munitions', name: 'Energized Munitions', description: 'Increase the efficiency of your ammo consumption.', image: 'HelminthEfficiencyAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthEfficiencyAbility' },
  { key: 'expedite-suffering', name: 'Expedite Suffering', description: 'Condense all <DT_SLASH_COLOR>Slash and <DT_POISON_COLOR>Toxin Status Effects into a single damage instance.', image: 'HelminthStatusAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthStatusAbility' },
  { key: 'golden-instinct', name: 'Golden Instinct', description: 'Send out a short-lived Void Spark that is drawn toward the nearest Medallion, Ayatan Sculpture, rare crate, unscanned Kuria or unscanned Fragment.', image: 'HelminthAbilitiesTreasureSeeker.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthTreasureAbility' },
  { key: 'hideous-resistance', name: 'Hideous Resistance', description: 'Grant yourself immunity to Status effects.', image: 'HelminthAbilitiesUnstoppableForce.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthProcBlockAbility' },
  { key: 'infested-mobility', name: 'Infested Mobility', description: 'Increase your parkour velocity.', image: 'HelminthSpeedAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthSpeedAbility' },
  { key: 'marked-for-death', name: 'Marked For Death', description: 'Stun an enemy; a portion of the next damage you deal to it will be dealt to all enemies around it.', image: 'HelminthStunAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthStunAbility' },
  { key: 'masters-summons', name: "Master's Summons", description: 'Heal your companion and call it to your side.', image: 'HelminthCompanionAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthCompanionAbility' },
  { key: 'parasitic-armor', name: 'Parasitic Armor', description: 'Sacrifice Shields to reinforce Armor for a period of time.', image: 'HelminthAbilitiesRerouteShields.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthShieldArmorAbility' },
  { key: 'perspicacity', name: 'Perspicacity', description: 'Automatically succeed at your next hack attempt.', image: 'HelminthHackAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthHackAbility' },
  { key: 'rebuild-shields', name: 'Rebuild Shields', description: 'Instantly restore your shields.', image: 'HelmintShieldAbility.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthShieldsAbility' },
  { key: 'sickening-pulse', name: 'Sickening Pulse', description: 'Emit a pulse that adds stacks to Status Effects already afflicting enemies. The damage of <DT_SLASH_COLOR>Slash, <DT_FIRE_COLOR>Heat, and <DT_POISON_COLOR>Toxin effects, excluding those created by Sickening Pulse itself, are added together to create a new instance of the Effect with a refreshed timer', image: 'HelminthAbilitiesMaximizeStatus.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthMaxStatusAbility' },
  { key: 'voracious-metastasis', name: 'Voracious Metastasis', description: 'Consume Energy to heal yourself and grant matching Energy to each ally.', image: 'HelminthAbilitiesEnergyTransfer.png', uniqueName: '/Lotus/Powersuits/PowersuitAbilities/HelminthEnergyShareAbility' },
];

// Lookups. Par clé (DB/URL), par nom (résolution depuis config.helminth_ability, insensible à la
// casse) et par uniqueName DE (résolution depuis AbilityOverride.Ability d'un dump brut).
export const INNATE_BY_KEY = new Map(HELMINTH_INNATE.map((a) => [a.key, a]));
export const INNATE_BY_NAME = new Map(HELMINTH_INNATE.map((a) => [a.name.toLowerCase(), a]));
export const INNATE_BY_UNIQUE_NAME = new Map(HELMINTH_INNATE.map((a) => [a.uniqueName, a]));
