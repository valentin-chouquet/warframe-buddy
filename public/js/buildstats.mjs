// public/js/buildstats.mjs — Calcul de stats de build en direct (esprit Overframe / Arsenal en jeu).
// PUR : zéro import (pas même core.mjs — importé par les tests node:test, qui n'ont pas de DOM).
// Trois étages :
//   1. parseModEffects(max_stats, conditionals) : texte WFCD « effet au rang max » → effets
//      structurés (fractions). Par défaut seules les lignes INCONDITIONNELLES comptent : tout ce
//      qui suit une ligne en « : » (On Kill:, When Damaged:…) ou qui porte « for Xs » est ignoré,
//      comme le panneau d'arsenal en jeu. Avec `conditionals=true` (toggle « Apply conditionals »,
//      esprit Overframe) les buffs conditionnels comptent aussi, à PLEINS stacks
//      (« Stacks up to 5x » → valeur ×5).
//   2. sumEffects(list)            : addition des effets de tous les mods équipés (tout est additif
//      en jeu au sein d'une même stat — vérifié wiki, ex. Serration+Heavy Caliber = +330%).
//   3. computeFrameStats / computeWeaponStats(base, eff) : stats finales depuis item.base_stats
//      (valeurs À RANG 30 : WFCD rang 0 + bonus plats +100 vie/+100 bouclier/+50 énergie ajoutés
//      à la capture pour les frames jouables — vérifié wiki (Excalibur 270→370, Umbra 175→225)
//      et Overframe/HUD : les mods multiplient bien la valeur rang 30, ex. Ash Prime + Primed
//      Flow +185 % → 150×2.85 = 427.5).
//
// Combinaison élémentaire (vérifiée wiki « Damage ») : les éléments de base des MODS s'apparient
// deux à deux dans l'ordre des slots (s1→s8, lecture de la grille en jeu) ; les éléments innés de
// l'arme rejoignent la file EN DERNIER (un solitaire de mod peut donc s'y combiner) ; un élément
// déjà présent fusionne dans son groupe existant au lieu d'en rouvrir un. Les éléments combinés
// (Blast, Radiation…) — innés ou donnés tels quels par un mod — ne se combinent jamais plus loin.

// Texte d'effet d'un mod AU RANG ÉQUIPÉ. Le rang est éditable dans le build creator (chip « R<n> »
// de la tuile) : tout ce qui lit l'effet d'un mod passe par ici, jamais par `mod.max_stats` en
// direct, sinon un mod sous-rangé afficherait/compterait son effet au rang max.
//   - `mod.level_stats` = tous les paliers WFCD, index = rang (colonne `mod.level_stats`, capturée
//     à l'enrich) → palier du rang demandé.
//   - NULL (base non ré-enrichie, ou mod utilitaire sans levelStats dont l'effet ne varie pas par
//     rang) → repli silencieux sur `max_stats` (comportement d'avant cette feature).
// `rank` absent → rang max (vues qui n'ont pas d'état de rack).
// PIÈGE VÉRIFIÉ (Intensify) : `levelStats` de WFCD déborde parfois le rang max RÉEL du mod —
// Intensify a `fusion_limit=5` (max en jeu = +30% Ability Strength, cf. `max_stats`) mais 11
// paliers listés, jusqu'à un +55% qui n'existe pas. L'index reste le rang, mais le plafond est
// `fusion_limit`, JAMAIS `tiers.length-1` — sinon un rang absent renverrait un palier fantôme.
export function modEffectText(mod, rank) {
  if (!mod) return null;
  const tiers = mod.level_stats;
  if (Array.isArray(tiers) && tiers.length) {
    const cap = Math.min(tiers.length - 1, mod.fusion_limit > 0 ? mod.fusion_limit : tiers.length - 1);
    const r = rank == null ? cap : Math.min(Math.max(rank, 0), cap);
    if (tiers[r]) return tiers[r];
  }
  return mod.max_stats || null;
}

export const BASE_ELEMENTS = ['heat', 'cold', 'electricity', 'toxin'];
export const PHYSICAL = ['impact', 'puncture', 'slash'];
// Clé = les deux éléments de base triés par ordre alphabétique, jointure '+'.
export const ELEMENT_COMBOS = {
  'cold+heat': 'blast',
  'electricity+heat': 'radiation',
  'heat+toxin': 'gas',
  'cold+electricity': 'magnetic',
  'cold+toxin': 'viral',
  'electricity+toxin': 'corrosive',
};
const COMBINED_ELEMENTS = ['blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive'];
// Autres types de dégâts innés possibles (void = amps/Xaku, true = finishers…) : jamais combinés.
const EXOTIC_ELEMENTS = ['void', 'tau', 'true'];

// ---------- Cible : faction + couche de défense (modèle post Update 36.0) ----------
// Depuis la refonte de l'armure (2024-06-18) les vulnérabilités ne dépendent PLUS du type de
// santé mais de la FACTION de l'ennemi : dégât Vulnérable ×1.5, Résistant ×0.5 (vérifié
// wiki.warframe.com/w/Damage). Les 4 couches de défense (Health/Armor/Shields/Overguard) ajoutent
// quelques amplis chiffrables (Magnetic ×2 vs boucliers/overguard, Viral ×2 vs vie) et des
// comportements de statut (Toxin traverse les boucliers ; Slash/Corrosive/Heat rognent l'armure)
// rendus en badges indicatifs. Sélectionner une faction seule = pas de couche (ratio faction seul).
export const FACTIONS = ['Grineer', 'Corpus', 'Infested', 'Corrupted', 'Sentient', 'Narmer', 'Murmur', 'Zariman'];
export const FACTION_MODS = {
  Grineer: { impact: 1.5, corrosive: 1.5 },
  Corpus: { puncture: 1.5, magnetic: 1.5 },
  Infested: { slash: 1.5, heat: 1.5 },
  Corrupted: { puncture: 1.5, viral: 1.5, radiation: 0.5 }, // Orokin/Corrupted
  Sentient: { cold: 1.5, radiation: 1.5, corrosive: 0.5 },
  Narmer: { slash: 1.5, toxin: 1.5, magnetic: 0.5 },
  Murmur: { electricity: 1.5, radiation: 1.5, viral: 0.5 },
  Zariman: { void: 1.5 },
};
export const DEFENSE_LAYERS = ['Health', 'Armor', 'Shields', 'Overguard'];
// Couche de défense DOMINANTE par faction, utilisée en « Auto » quand aucune couche n'est forcée
// (le sélecteur peut l'overrider). Cas nets seuls (Grineer blindé → Armor ; Corpus à boucliers →
// Shields), le reste retombe sur Health = couche finale de la plupart des ennemis, là où le Viral
// s'applique. Auto permet un DPS effectif « Bane × type × statut pertinent » en un seul choix.
export const FACTION_DEFAULT_LAYER = {
  Grineer: 'Armor', Corpus: 'Shields', Infested: 'Health', Corrupted: 'Health',
  Sentient: 'Health', Narmer: 'Health', Murmur: 'Health', Zariman: 'Health',
};
// Debuffs de STATUT par couche = multiplicateur GLOBAL sur les dégâts vs cette couche, si le build
// produit ce type (donc peut infliger le statut). MÉCANIQUE CLÉ : le statut agit sur l'ENNEMI, pas
// sur une part de dégât — le proc **Viral** ajoute +100 % aux dégâts de VIE de TOUTE source (pas
// juste la part virale), **Magnetic** +100 % aux BOUCLIERS/Overguard. D'où un ×2 appliqué au TOTAL
// effectif, pas à une ligne. (Modèle 1 stack, conservateur — Viral monte à +325 % à 10 stacks.)
const DEFENSE_AMP = {
  Health: { viral: 2 }, Shields: { magnetic: 2 }, Overguard: { magnetic: 2 }, Armor: {},
};
// Comportements de statut par couche = badges indicatifs SANS multiplicateur (le retrait d'armure
// dépend de l'armure de l'ennemi, non modélisée ici), affichés si le build inflige ce type.
const DEFENSE_STATUS = {
  Armor: [{ type: 'slash', note: 'ignores armor' }, { type: 'corrosive', note: 'strips armor' }, { type: 'heat', note: 'strips armor' }],
  Shields: [{ type: 'toxin', note: 'bypasses shields' }], Overguard: [], Health: [],
};
// Multiplicateur d'un type de dégât vs la FACTION seule (résistance/vulnérabilité sur le coup,
// ×1.5/×0.5). « Any » → 1. Les debuffs de statut sont séparés (globaux, cf. statusAmp).
export function targetMultiplier(type, faction) {
  const fm = FACTION_MODS[faction];
  return fm && fm[type] ? fm[type] : 1;
}
// Ratio de dégât effectif vs la FACTION = Σ(dmg×factionMult) / Σ(dmg). 1 si aucune faction ou
// total nul. Chaque ligne porte SON type (un combiné viral/magnetic/corrosive utilise son propre
// modificateur, jamais celui de ses composants). rows = [{type, dmg}].
export function targetRatio(damageRows, faction) {
  if (!faction) return 1;
  let base = 0, eff = 0;
  for (const r of damageRows || []) { base += r.dmg; eff += r.dmg * targetMultiplier(r.type, faction); }
  return base > 0 ? eff / base : 1;
}
// Multiplicateur GLOBAL de debuff de statut vs la couche : les STATUTS que ton arme inflige (Viral,
// Magnetic) amplifient TOUT le dégât contre cette couche. Gated sur la présence du type dans le
// build (proxy « j'inflige ce statut »). Corrosive/Heat (strip armure) restent hors calcul (badges).
export function statusAmp(damageTypes, layer) {
  const present = new Set(damageTypes || []);
  const amp = DEFENSE_AMP[layer] || {};
  let m = 1;
  for (const t in amp) if (present.has(t)) m *= amp[t];
  return m;
}
// Badges de statut pertinents pour la cible : debuff global chiffré (Viral/Magnetic « ×2 to
// health/shields ») + strip/bypass indicatifs de la couche, filtrés aux types réellement présents.
export function targetStatusBadges(damageTypes, faction, layer) {
  const present = new Set(damageTypes || []);
  const out = [];
  const amp = DEFENSE_AMP[layer] || {};
  for (const t of STATUS_ORDER) if (amp[t] && present.has(t)) out.push({ type: t, note: `×${amp[t]} to ${layer.toLowerCase()}` });
  for (const b of DEFENSE_STATUS[layer] || []) if (present.has(b.type)) out.push(b);
  return out;
}

// ---------- Statuts infligés par les aptitudes (Warframe) ----------
// Best-effort : une aptitude « donne un statut » si sa description mentionne un type de dégâts.
// Deux signaux, du plus fiable au moins : (1) balises couleur DE `<DT_*_COLOR>` (autorité — DE les
// pose là où l'effet est explicitement typé, ex. Saryn <DT_CORROSIVE_COLOR>) ; (2) à défaut, la
// prose, car beaucoup d'aptitudes iconiques n'ont PAS de balise (Ember « ignites », Frost
// « freezes », Volt « voltaic/electricity »). Prose volontairement CONSERVATRICE : verbes/noms
// sans ambiguïté de dégâts seulement — « shock » (Banshee « sonic shockwave », Grendel
// « shockwave ») et « electric current » (Volt Speed, simple buff de vitesse) écartés car ils
// produisaient des faux positifs vérifiés. Mieux vaut rater un statut que d'en inventer un.
const DT_TAG_STATUS = {
  FIRE: 'heat', FREEZE: 'cold', COLD: 'cold', ELECTRICITY: 'electricity', POISON: 'toxin',
  SLASH: 'slash', PUNCTURE: 'puncture', IMPACT: 'impact', EXPLOSION: 'blast', BLAST: 'blast',
  RADIATION: 'radiation', GAS: 'gas', MAGNETIC: 'magnetic', VIRAL: 'viral', CORROSIVE: 'corrosive',
  SENTIENT: 'tau', RADIANT: 'void',
};
const STATUS_PROSE = {
  heat: /ignit|incinerat|scorch|immolat|ablaze|\bburns?\b|\bburning\b|fiery|\bflames?\b|\bon fire\b|\bheat damage\b/i,
  cold: /\bfreezes?\b|\bfrozen\b|frigid|\bchill\w*|frostbite|\bdeep freeze\b|\bcold damage\b|\bicy\b|\bice\b/i,
  electricity: /electrocut\w*|voltaic|\btesla\b|\blightning\b|\belectrical\b|\belectrified\b|\belectricity\b/i,
  toxin: /\btoxin\b|\btoxic\b|\bpoison\w*|\bvenom\w*/i,
  corrosive: /\bcorrosive\b|\bcorrod\w*/i,
  radiation: /\bradiation\b|\birradiat\w*/i,
  viral: /\bviral\b/i,
  magnetic: /\bmagnetic\b/i,
  gas: /\bgas\b/i,
  blast: /\bblast damage\b/i,
  slash: /\bslash damage\b|\bbleed\w*|\blacerat\w*/i,
};
// Ordre d'affichage canonique (physiques, bases, combinés, exotiques).
const STATUS_ORDER = ['impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin',
  'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'tau', 'void'];
// Signal GÉNÉRIQUE haute précision : un type de dégâts (nom exact) COLLÉ à « damage/status/proc/
// effect » dans la même clause (`[^.<>]{0,18}` = pas de saut de phrase/balise entre les deux) est
// quasi toujours un vrai statut infligé — « Toxin Status Effect » (Oraxia), « Tau Status » (Caliban),
// « Slash Status » (Atlas/Mag), « Heat Damage » (Temple)… Complète les balises DE et la prose
// verbale, et rattrape les frames typées en toutes lettres sans balise. `void` exclu (Void n'a pas
// de proc de statut en jeu ; seule la balise DE explicite <DT_RADIANT_COLOR> le remonte, cf. Xaku).
const STATUS_GENERIC_TYPES = ['impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin',
  'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'tau'];
const STATUS_GENERIC = Object.fromEntries(
  STATUS_GENERIC_TYPES
    .map((s) => [s, new RegExp('\\b' + s + '\\b[^.<>]{0,18}?(?:damage|status|proc|effect)', 'i')]),
);
// ÉNUMÉRATIONS de types (« inflict Heat, Cold, Toxin, and Electricity Status Effects », Citrine
// Prismatic Gem) : la fenêtre de 18 caractères du signal générique ne voit que les DERNIERS types
// de la liste (Heat/Cold ratés sur Citrine — signalé : les triggers Archon Vitality/Flow passaient
// pour non couverts). Une suite de ≥2 noms de types séparés par virgules/and/or, suivie de
// damage/status/proc/effect, remonte CHAQUE type énuméré.
const STATUS_ENUM_WORD = '(?:' + STATUS_GENERIC_TYPES.join('|') + ')';
const STATUS_ENUM = new RegExp(
  '\\b(' + STATUS_ENUM_WORD + '(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:and|or)\\s+)' + STATUS_ENUM_WORD + ')+)\\b[^.<>]{0,18}?(?:damage|status|proc|effect)',
  'gi',
);
const STATUS_ENUM_PICK = new RegExp('\\b' + STATUS_ENUM_WORD + '\\b', 'gi');

// Détection des statuts dans UN texte (description d'aptitude OU texte de mod) : trois signaux
// combinés, du plus fiable au moins — balises DE <DT_*_COLOR> (autorité), prose verbale
// (STATUS_PROSE), signal générique « <type> … damage/status/proc/effect » (STATUS_GENERIC).
// Renvoie un Set de clés de statut. Partagé par abilityStatuses (frames) et modStatuses.
// `useProse` : la prose STATUS_PROSE contient des noms d'éléments NUS (« toxin », « electricity »,
// « radiation »…) fiables dans une description d'APTITUDE (le sort parle de ce qu'il fait) mais
// TROP larges dans un texte de MOD, où « +45% Toxin Resistance », « +275% Electricity on Bullet
// Jump », « during Bleedout » (→ slash via « bleed ») ne sont PAS des statuts infligés. Les mods
// (modStatuses) passent donc `useProse=false` : balises DE + générique seuls (le générique exige
// le type COLLÉ à damage/status/proc/effect, ce qui écarte ces faux positifs et garde Neutron Star
// « 240 Heat Damage with guaranteed Status effect », Viral Quills « 60 Viral Damage »…).
function detectStatuses(text, useProse = true) {
  const found = new Set();
  const desc = text ? String(text) : '';
  if (!desc) return found;
  for (const m of desc.matchAll(/<DT_([A-Z]+)_COLOR>/g)) { const s = DT_TAG_STATUS[m[1]]; if (s) found.add(s); }
  const plain = desc.replace(/<[^>]+>/g, ' '); // retire les balises DE avant prose/générique
  if (useProse) for (const s in STATUS_PROSE) if (STATUS_PROSE[s].test(plain)) found.add(s);
  for (const s in STATUS_GENERIC) if (STATUS_GENERIC[s].test(plain)) found.add(s);
  // Énumérations (cf. STATUS_ENUM) : chaque type listé compte, pas seulement ceux dans la fenêtre.
  for (const m of plain.matchAll(STATUS_ENUM)) {
    for (const w of m[1].match(STATUS_ENUM_PICK) || []) found.add(w.toLowerCase());
  }
  return found;
}

// abilities = [{name, description}] (item.abilities, aptitude Helminth substituée déjà appliquée
// côté appelant). Renvoie [{status, sources:[noms d'aptitudes]}] en ordre canonique — [] si rien.
export function abilityStatuses(abilities) {
  const byStatus = new Map();
  for (const a of abilities || []) {
    const desc = a && a.description ? a.description : '';
    for (const s of detectStatuses(desc)) {
      if (!byStatus.has(s)) byStatus.set(s, []);
      const names = byStatus.get(s);
      if (a.name && !names.includes(a.name)) names.push(a.name);
    }
  }
  return STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => ({ status: s, sources: byStatus.get(s) }));
}

// Statuts infligés par les MODS équipés (Warframe augments, précepts/mods de bête de compagnon…) :
// mods dont le texte mentionne infliger un type de dégâts — Nova Neutron Star « Particles deal 240
// Heat Damage with guaranteed Status effect », Viral Quills « 60 Viral Damage with 40% Status
// Chance », Arc Coil « 100 Electricity Damage », Venom Teeth « +60% Toxin / +60% Status Chance »…
// Source = `mod.max_stats` (augments/précepts y portent leur texte d'effet, pas des lignes « +X%
// Stat » ordinaires). `useProse=false` : balises DE + générique seuls — évite les faux positifs des
// mods de résistance/parkour élémentaire (« +45% Toxin Resistance », « +275% Electricity on Bullet
// Jump », « during Bleedout ») dont un texte de mod regorge, contrairement à une description
// d'aptitude. modSlots = [{mod:{name, max_stats}}] (mêmes objets que le rack). Rendu frame seulement
// (cf. bstatPanel ; une arme met ses mods de statut dans le calcul de dégâts, pas dans cette liste).
export function modStatuses(modSlots) {
  const byStatus = new Map();
  for (const sl of modSlots || []) {
    const mod = sl && sl.mod;
    const text = modEffectText(mod, sl && sl.rank);
    if (!mod || !text) continue;
    // Mod ABILITY-GATED (famille Archon : « abilities that deal Heat Damage »…) → sa clause
    // parle d'un déclencheur, pas d'un dégât qu'IL inflige lui-même → section dédiée
    // « Ability-gated mods » (cf. gatedMods plus bas), pas ici (évite le double-listage : Archon
    // Continuity apparaissait à tort en Toxin ET Corrosive alors qu'il ne fait qu'un lien
    // conditionnel entre les deux, 2026-07-16).
    if (detectAbilityGateTrigger(text)) continue;
    // Un mod qui IMBIBE tes ARMES d'un type (Fireball Frenzy « +100% Heat Damage to their attacks »)
    // appartient à « Weapon status buffs », pas ici — on écarte ces types pour ce mod (évite le
    // double-listage entre les deux sections).
    const wbuff = detectWeaponBuffs(text);
    for (const s of detectStatuses(text, false)) {
      if (wbuff.has(s)) continue;
      if (!byStatus.has(s)) byStatus.set(s, []);
      const names = byStatus.get(s);
      if (mod.name && !names.includes(mod.name)) names.push(mod.name);
    }
  }
  return STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => ({ status: s, sources: byStatus.get(s) }));
}

// Mods dont le bonus ne s'active QUE si TES APTITUDES infligent un élément déclencheur (famille
// Archon — Vitality→Heat, Stretch→Electricity, Continuity→Toxin, Flow→Cold). Croise le
// déclencheur requis avec `abilityStatuses` (aptitudes natives + Helminth subsumé déjà résolu côté
// appelant) : ✓ si une aptitude du kit inflige ce type, ⚠ sinon (mod inerte). Rendu frame seule
// (cf. gatedModHTML/bstatPanel).
export function gatedMods(modSlots, abilities) {
  const abilList = abilityStatuses(abilities);
  const bySrc = new Map(abilList.map((a) => [a.status, a.sources]));
  const out = [];
  for (const sl of modSlots || []) {
    const mod = sl && sl.mod;
    const text = modEffectText(mod, sl && sl.rank);
    if (!mod || !text) continue;
    const trigger = detectAbilityGateTrigger(text);
    if (!trigger) continue;
    const ok = bySrc.has(trigger);
    // Élément(s) de SORTIE (ex. Archon Continuity : Toxin déclenche, applique EN PLUS Corrosive) —
    // tout statut détecté par detectStatuses AUTRE que le déclencheur lui-même. Vitality/Stretch/Flow
    // n'ajoutent aucun élément (juste un bonus non-élémentaire conditionné), `outputs` reste [].
    // Sans intérêt si le mod n'est pas satisfait (rien à ajouter tant qu'il est inerte).
    const outputs = ok ? [...detectStatuses(text, false)].filter((s) => s !== trigger) : [];
    out.push({ name: mod.name, trigger, ok, sources: ok ? bySrc.get(trigger) : [], outputs });
  }
  return out;
}
// Reforme gatedMods() en liste {status,sources} (même forme que abilityStatuses/modStatuses) pour
// les fondre dans « Ability status effects » — source = le NOM DU MOD (c'est lui qui ajoute ce
// statut, l'aptitude déclenchante n'apparaît que dans la section « Ability-gated mods »).
function gatedOutputStatuses(modSlots, abilities) {
  const byStatus = new Map();
  for (const g of gatedMods(modSlots, abilities)) {
    if (!g.ok) continue;
    for (const s of g.outputs) {
      if (!byStatus.has(s)) byStatus.set(s, []);
      const names = byStatus.get(s);
      if (!names.includes(g.name)) names.push(g.name);
    }
  }
  return STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => ({ status: s, sources: byStatus.get(s) }));
}

// ---------- Aptitudes ET mods qui AJOUTENT un statut aux ARMES (sous-ensemble ciblé) ----------
// Distinct de abilityStatuses/modStatuses (qui remontent ce qui inflige un type de dégâts LUI-MÊME).
// Ici : SEULEMENT ce qui imbibe tes ARMES d'un élément/statut — aptitudes (Saryn Toxic Lash
// « attacks deal additional Toxin Damage », Volt Electric Shield « adds Electricity Damage to
// projectiles », Oraxia Silken Stride « Ranged Weapons are imbued with Toxin ») ET mods/augments
// (Fireball Frenzy « grant all allies an additional 100% Heat Damage to their attacks », Freeze
// Force Cold, Shock Trooper Electricity, Smite Infusion Radiation, Venom Dose Corrosive…).
// Conservateur : une PHRASE doit contenir À LA FOIS une cible d'arme (WEAPON_TARGET), un verbe
// d'ajout (ADD_VERB), et un type explicitement suivi de « Damage » (ou balise DE) — sinon on rate
// plutôt que d'inventer (Rhino Roar « increased damage » sans type → ignoré ; Vex Armor « Weapon
// Damage » pas un type élémentaire → ignoré ; Neutron Star « Particles deal … Heat Damage » n'a pas
// de cible d'arme → reste dans modStatuses, pas ici).
const WEAPON_TARGET = /\b(weapons?|attacks?|projectiles?|shots?|bullets?|gunfire|rounds?|strikes?|melee|gun)\b/i;
const ADD_VERB = /\b(adds?|added|additional|deals?|imbue[ds]?|coats?|infus\w*|convert)\b/i;
// Détection commune à un texte (description d'aptitude OU texte de mod) → Set de statuts imbibés
// à l'arme. Phrase par phrase (co-occurrence cible+verbe+type dans la MÊME phrase).
function detectWeaponBuffs(text) {
  const found = new Set();
  const desc = text ? String(text) : '';
  if (!desc) return found;
  for (const sent of desc.split(/(?<=[.\n])/)) {
    if (!WEAPON_TARGET.test(sent) || !ADD_VERB.test(sent)) continue;
    for (const m of sent.matchAll(/<DT_([A-Z]+)_COLOR>/g)) { const s = DT_TAG_STATUS[m[1]]; if (s) found.add(s); }
    const plain = sent.replace(/<[^>]+>/g, ' ');
    for (const s of STATUS_ORDER) {
      if (s === 'void' || s === 'tau') continue; // pas de proc de statut arme classique
      if (new RegExp('\\b' + DMG_LABEL[s] + '\\s+Damage\\b', 'i').test(plain)) found.add(s);
    }
  }
  return found;
}
// Combine plusieurs listes [{status, sources}] en une, sources uniques, ordre canonique STATUS_ORDER.
function mergeStatusLists(...lists) {
  const byStatus = new Map();
  for (const list of lists) for (const { status, sources } of list) {
    if (!byStatus.has(status)) byStatus.set(status, []);
    const names = byStatus.get(status);
    for (const n of sources) if (n && !names.includes(n)) names.push(n);
  }
  return STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => ({ status: s, sources: byStatus.get(s) }));
}
export function weaponStatusBuffs(abilities) {
  const byStatus = new Map();
  for (const a of abilities || []) {
    for (const s of detectWeaponBuffs(a && a.description)) {
      if (!byStatus.has(s)) byStatus.set(s, []);
      const names = byStatus.get(s);
      if (a && a.name && !names.includes(a.name)) names.push(a.name);
    }
  }
  return STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => ({ status: s, sources: byStatus.get(s) }));
}
// Mods/augments équipés qui imbibent tes ARMES d'un type (cf. detectWeaponBuffs) — source = nom du
// mod. Fusionné avec weaponStatusBuffs dans la même section « Weapon status buffs ».
export function modWeaponBuffs(modSlots) {
  const byStatus = new Map();
  for (const sl of modSlots || []) {
    const mod = sl && sl.mod;
    const text = modEffectText(mod, sl && sl.rank);
    if (!mod || !text) continue;
    for (const s of detectWeaponBuffs(text)) {
      if (!byStatus.has(s)) byStatus.set(s, []);
      const names = byStatus.get(s);
      if (mod.name && !names.includes(mod.name)) names.push(mod.name);
    }
  }
  return STATUS_ORDER.filter((s) => byStatus.has(s)).map((s) => ({ status: s, sources: byStatus.get(s) }));
}

// Nom de stat (MAJUSCULES, parenthèses retirées) → clé d'effet. Correspondance EXACTE seulement :
// « Melee Damage on Heavy Attack » (Killing Blow) ne doit PAS compter comme du Melee Damage global.
const STAT_KEYS = {
  'DAMAGE': 'dmg',
  'MELEE DAMAGE': 'dmg',
  'MULTISHOT': 'multishot',
  'CRITICAL CHANCE': 'critChance',
  'CRITICAL DAMAGE': 'critDamage',
  'STATUS CHANCE': 'status',
  'FIRE RATE': 'fireRate',
  'FIRE/CHARGE RATE': 'fireRate', // mods Archgun (Archgun Ace…)
  'ATTACK SPEED': 'fireRate',
  'RELOAD SPEED': 'reload',
  'MAGAZINE CAPACITY': 'magazine',
  'HEALTH': 'health',
  'SHIELD CAPACITY': 'shield',
  'ARMOR': 'armor',
  'ENERGY MAX': 'energy',
  'SPRINT SPEED': 'sprint',
  'ABILITY STRENGTH': 'strength',
  'ABILITY DURATION': 'duration',
  'ABILITY EFFICIENCY': 'efficiency',
  'ABILITY RANGE': 'abilityRange',
  // Bug réel corrigé (2026-09-05, audit exhaustif du catalogue mod réel) : `computeWeaponStats`
  // affichait déjà `base.accuracy` (fiche d'identité, cf. plus bas) mais AUCUN mod ne le modifiait
  // jamais — Heavy Caliber/Magnum Force (-55% Accuracy) et consorts n'avaient aucune clé pour
  // atterrir. Ajoutée, même scaling multiplicatif que les autres stats simples.
  'ACCURACY': 'accuracy',
};
const ELEMENT_KEYS = { HEAT: 'heat', COLD: 'cold', ELECTRICITY: 'electricity', TOXIN: 'toxin' };
const COMBINED_KEYS = { BLAST: 'blast', RADIATION: 'radiation', GAS: 'gas', MAGNETIC: 'magnetic', VIRAL: 'viral', CORROSIVE: 'corrosive' };
const PHYSICAL_KEYS = { IMPACT: 'impact', PUNCTURE: 'puncture', SLASH: 'slash' };

// Compteur de combo maximum en jeu (12×) : les scalants « per Combo Multiplier » (Blood Rush,
// Weeping Wounds) sont comptés à ce plafond sous le toggle conditionnels — bonus = valeur ×
// (COMBO_MAX − 1), la formule du jeu étant base × (1 + v × (combo − 1)).
export const COMBO_MAX = 12;

export function emptyEffects() {
  return {
    dmg: 0, multishot: 0, critChance: 0, critDamage: 0, status: 0, fireRate: 0,
    reload: 0, magazine: 0,
    health: 0, shield: 0, armor: 0, energy: 0, sprint: 0,
    strength: 0, duration: 0, efficiency: 0, abilityRange: 0,
    // Bonus plats (Archon Shards azur — Health/Shield/Armor/Max Energy) : AJOUTÉS après le
    // multiplicateur en %, jamais scalés par lui (même esprit que critMultFlat ci-dessous —
    // un nombre fixe n'est pas un pourcentage de la base). Cf. computeFrameStats.
    healthFlat: 0, shieldFlat: 0, armorFlat: 0, energyFlat: 0,
    meleeRange: 0, comboDuration: 0, throwRadius: 0, volatileBounce: 0,
    // Multiplicateur de crit FLAT (« +1.2x Final Critical Damage Multiplier », Tenacious Bond) :
    // s'AJOUTE au multiplicateur final au lieu de scaler la base — critMult = base×(1+critDamage)
    // + critMultFlat (vérifié wiki Tenacious Bond : « +1.2x » additif au multiplicateur final).
    critMultFlat: 0,
    // Accuracy moddable (« -55% Accuracy », Heavy Caliber/Magnum Force — 2026-09-05, bug réel
    // corrigé : `computeWeaponStats` affichait `base.accuracy` BRUT, aucun mod ne le modifiait
    // jamais alors que la stat est DÉJÀ affichée en lecture seule). Même scaling que STAT_KEYS
    // (multiplicatif sur la base), pas un flat — cf. computeWeaponStats.
    accuracy: 0,
    // Effets numériques RECONNUS dans le texte (`+/-N(%|x|s)? Stat`) mais qui ne correspondent à
    // AUCUN champ modélisé ci-dessus (mobilité/QoL/gestion de munitions/procs enemy-state… hors
    // du périmètre du moteur de calcul, cf. audit 2026-09-05) — jamais silencieusement perdus,
    // affichés en section « Other effects » (buildstats.mjs otherEffectsHTML), même esprit que
    // « Riven — other stats » pour les rivens (mécanisme séparé, plus fin/normalisé par tag).
    // [{stat, val, unit, cond}] — jamais rempli en mode cross-slot (`opts.crossClass`, cf.
    // parseModEffects) : un mod inapplicable à une AUTRE arme du loadout n'est pas « un effet
    // manqué », juste hors sujet pour cette cible.
    unmodeled: [],
    // Siphon de stat compagnon (Hunter Synergy/Mecha Overdrive, cf. parseCompanionSiphon) : une
    // FRACTION du crit/status chance déjà calculé d'une AUTRE arme du loadout, ajoutée en FLAT
    // (points de %, pas un multiplicateur de la base du compagnon — même esprit que critMultFlat).
    // Résolu par l'appelant (loCompanionSiphonEff, app.js — a besoin du stat FINAL d'une autre
    // arme, buildstats.mjs reste PUR et ne connaît pas les autres slots du loadout).
    critChanceFlat: 0, statusFlat: 0,
    // Scalants « per Status Type affecting the target » : résolus dans computeWeaponStats (il
    // faut connaître les types de dégâts FINAUX du build). dmgPerStatus = Melee Damage
    // (Condition Overload), directPerStatus = Direct Damage, part projectile seulement
    // (Galvanized Aptitude/Savvy/Shot).
    dmgPerStatus: 0, directPerStatus: 0,
    // Éléments donnés par les mods, DANS L'ORDRE d'équipement : [{el:'heat', v:0.9}, …]
    // (l'ordre pilote la combinaison — un objet {heat:0.9} le perdrait).
    elements: [],
    phys: { impact: 0, puncture: 0, slash: 0 },
    // Mods de faction (Bane/Expel/Cleanse/Smite + Primed, « x1.55 Damage to Grineer ») :
    // multiplicateur PUREMENT conditionnel à l'ennemi — n'entre PAS dans le total de base
    // (comme l'écran d'arsenal en jeu), affiché en ligne « vs <Faction> » à part. Bonus additif
    // par faction (x1.55 → +0.55) : { Grineer: 0.55, … }.
    faction: {},
  };
}

// Un effet est-il vide (tous zéros, aucun élément/faction) ? Sert à décider si un buff cross-slot
// mérite un panneau conditionnel (duo) sur une arme qui n'a pas de conditionnel propre.
export function effIsEmpty(eff) {
  if (!eff) return true;
  for (const k of Object.keys(eff)) {
    if (k === 'elements') { if (eff.elements.length) return false; }
    else if (k === 'phys') { for (const p of PHYSICAL) if (eff.phys[p]) return false; }
    else if (k === 'faction') { if (Object.keys(eff.faction).length) return false; }
    // `unmodeled` (2026-09-05) : métadonnée d'AFFICHAGE seule (cf. otherEffectsHTML), un tableau
    // TOUJOURS truthy même vide — sans ce cas, effIsEmpty ne renverrait plus jamais true pour AUCUN
    // effet (bug réel évité en écrivant ce champ, jamais commis) : même garde que `elements`.
    else if (k === 'unmodeled') { if (eff.unmodeled.length) return false; }
    else if (eff[k]) return false;
  }
  return true;
}

// Routage cross-slot : quels buffs d'un AUTRE slot du loadout touchent l'arme affichée. Mécanique
// vérifiée wiki (2026-07-10, wiki.warframe.com/w/Primary_Dexterity + /w/Archgun) : un arcane d'arme
// ne buffe QUE l'arme qui le porte — SEULE exception, Primary/Secondary Dexterity dont la CombO
// Duration (pas le +Damage) bénéficie à la mêlée. Donc un « +60% Damage » NU ne folde JAMAIS ailleurs
// (il reste sur son arme, y compris sur l'arch-gun). Foldent cross-slot UNIQUEMENT :
//  (a) les buffs à préfixe de classe EXPLICITE (« Melee Damage », « Rifle Critical Chance », aura
//      Steel Charge/Rifle Amp…) — vrais buffs d'escouade/de classe, de tout mod OU arcane ;
//  (b) « all Weapon Damage » (buffs toutes armes) ;
//  (c) « Combo Duration »/« Combo Efficiency » → mêlée seulement (l'effet transféré des Dexterity).
// Renvoie le nom de stat DÉBARRASSÉ du préfixe (« MELEE DAMAGE » → « DAMAGE »), ou null si hors cible.
// Mot de classe d'arme → classe normalisée. Rifle/Shotgun/Sniper/Bow = sous-types Primary ; Pistol =
// Secondary. Sert au repérage de la cible d'un buff, EN PRÉFIXE (« Secondary Damage ») comme en
// SUFFIXE (« Damage on Secondary Weapon », phrasé des arcanes de Warframe type Arcane Precision).
const CROSS_CLASS_WORD = {
  MELEE: 'melee', PRIMARY: 'primary', RIFLE: 'primary', SHOTGUN: 'primary', SNIPER: 'primary',
  BOW: 'primary', SECONDARY: 'secondary', PISTOL: 'secondary', THROWN: 'secondary',
  ARCHGUN: 'archgun', 'ARCH-GUN': 'archgun',
};
// Mots de SOUS-TYPE (2026-09-06, demandé « que du conditionnel qui peut vraiment être activé ») :
// contrairement à « Primary »/« Secondary »/« Melee » (générique, s'applique à TOUTE arme de la
// classe), ces mots nomment une famille D'ARME PRÉCISE au sein d'une classe — un bug réel restait
// caché derrière `CROSS_CLASS_WORD` : « Arcane Momentum »/« Arcane Tempo » (arcanes de WARFRAME,
// donc cross-slot vers N'IMPORTE QUELLE arme primaire du loadout) ciblent respectivement « Sniper
// Rifles »/« Shotguns » SEULS, mais `CROSS_CLASS_WORD` les collapse tous deux vers `'primary'`
// générique → leur bonus se serait appliqué à un Rifle/Bow/Pistol quelconque du loadout, pas
// seulement au bon sous-type. `item.weapon_class` (WFCD, déjà en base) porte la valeur RÉELLE à
// comparer. Non couvert : Pistol/Dual Pistols (aucun mod/arcane réel trouvé les distinguant l'un
// de l'autre au 2026-09-06 — rien à corriger tant qu'aucun exemple ne l'exige).
const CROSS_SUBTYPE_WEAPON_CLASS = { RIFLE: 'Rifle', SHOTGUN: 'Shotgun', SNIPER: 'Sniper', BOW: 'Bow', PISTOL: 'Pistol', THROWN: 'Throwing' };
// `S?` hors groupe : accepte les pluriels des arcanes (« to Pistols », « to Shotguns ») en gardant
// la clé de CROSS_CLASS_WORD au singulier.
const CROSS_WORD_RE = '(MELEE|PRIMARY|RIFLE|SHOTGUN|SNIPER|BOW|SECONDARY|PISTOL|THROWN|ARCH-?GUN)S?';
const CROSS_ALL_WEAPON = /^(?:WEAPON|ALL WEAPON|ALL WEAPONS)\s+/;
// « FOR » (2026-09-05, bug réel corrigé — signalé « Amalgam Furax Body Count augmente le fire
// rate des secondaires, bien calculé ? ») : « +45% Fire Rate for Secondary Weapons » n'était PAS
// reconnu (seuls ON/TO l'étaient) → invisible dans le calcul du loadout (jamais appliqué à la
// Secondary), silencieusement affiché à part sur le panneau de la Melee elle-même via « Other
// effects » — deux lectures possibles pour le même mod, une seule vraie.
// 2 classes jointes par « AND » (2026-09-05, bug réel corrigé — « +150% Damage to Primary and
// Secondary weapons for 30s », Arcane Arachne) : le motif à un SEUL mot de classe ne matchait
// jamais « Primary and Secondary weapons » → invisible sur les DEUX armes en loadout. `m[2]`
// capture la phrase de classe ENTIÈRE (« PRIMARY AND SECONDARY » ou juste « PRIMARY »), parsée à
// la main dans crossStatTarget (pas de dépendance aux sous-groupes internes de CROSS_WORD_RE).
const CROSS_SUFFIX = new RegExp(`^(.*\\S)\\s+(?:ON|TO|FOR)\\s+(?:YOUR\\s+|ALL\\s+|EQUIPPED\\s+)?(${CROSS_WORD_RE}(?:\\s+AND\\s+${CROSS_WORD_RE})?)(?:\\s+WEAPONS?)?$`);
// « Primary Weapon Damage » (2026-09-05, bug réel corrigé — « Arcane Primary Charger »/« Thrall
// Pact ») : « WEAPON » redondant entre la classe et le nom de stat (« Primary Weapon Damage » =
// Primary + [Weapon] + Damage) laissait « WEAPON DAMAGE » comme base, qu'aucune clé ne matche
// jamais (`STAT_KEYS` n'a que « DAMAGE »). `WEAPON` optionnel avalé juste après la classe.
const CROSS_PREFIX = new RegExp(`^${CROSS_WORD_RE}\\s+(?:WEAPON\\s+)?(.+)$`);
// Cible d'un buff : {base (nom de stat nettoyé), cls (classe visée | 'all' | null)}. Un buff nu sans
// mot de classe → cls null (reste LOCAL à l'arme qui le porte). Combo Duration/Efficiency → mêlée.
// `bases` (pluriel, 2026-09-05 : « +120% Status and Critical Chance for Secondary Weapon », Mark
// Of The Beast) : le suffixe/préfixe de classe ôté peut laisser DEUX noms de stat joints par
// « AND » qui partagent la MÊME valeur/cible (« Status » et « Critical Chance » prennent chacun
// +120%, pas +60%) — jamais un seul « STATUS AND CRITICAL CHANCE » (aucune clé ne matchera jamais
// ça). Le cas courant (une seule stat) reste un tableau à 1 élément, transparent pour les 2 sites
// qui construisaient `t.base` avant cette date.
// « Sniper Rifle » (2026-09-05, bug réel corrigé — re-signalé « Amalgam Furax Body Count, bien
// calculé ? » a mené à un balayage plus large) : SNIPER seul est le mot de classe reconnu
// (CROSS_CLASS_WORD), mais c'est un ADJECTIF — son nom complet en jeu est « Sniper Rifle(s) », qui
// apparaît tel quel aussi bien en PRÉFIXE (« Squad receives +52.5% Sniper Rifle Damage », Dead Eye
// — `dmg` restait à 0, aura pourtant très utilisée) qu'en SUFFIXE (« … to Sniper Rifles », Arcane
// Momentum). Aucune autre classe n'a ce problème (MELEE/PRIMARY/SECONDARY/RIFLE/SHOTGUN/BOW/
// PISTOL/THROWN/ARCH-GUN sont déjà des noms complets) — normalisé en un point unique, avant tout
// autre matching, pour couvrir les 2 formes d'un coup.
const SNIPER_RIFLE_RE = /\bSNIPER\s+RIFLES?\b/g;
function crossStatTarget(stat) {
  stat = stat.replace(SNIPER_RIFLE_RE, 'SNIPER');
  let base = stat, cls = null, subtypes = [];
  let m = stat.match(CROSS_SUFFIX); // « Damage on/for Secondary Weapon(s) », 1 OU 2 classes
  if (m) {
    base = m[1];
    const rawWords = m[2].split(/\s+AND\s+/).map((w) => w.replace(/S$/, '').replace('ARCHGUN', 'ARCH-GUN'));
    const words = rawWords.map((w) => CROSS_CLASS_WORD[w]).filter(Boolean);
    subtypes = rawWords.filter((w) => CROSS_SUBTYPE_WEAPON_CLASS[w]);
    cls = words.length > 1 ? words : (words[0] || null);
  } else {
    m = stat.match(CROSS_PREFIX); // « Secondary Damage »
    if (m) {
      const rawWord = m[1].replace('ARCHGUN', 'ARCH-GUN');
      base = m[2]; cls = CROSS_CLASS_WORD[rawWord] || null;
      if (CROSS_SUBTYPE_WEAPON_CLASS[rawWord]) subtypes = [rawWord];
    }
    else if (CROSS_ALL_WEAPON.test(stat)) { base = stat.replace(CROSS_ALL_WEAPON, ''); cls = 'all'; }
    else if (stat === 'COMBO DURATION' || stat === 'COMBO EFFICIENCY') { cls = 'melee'; }
  }
  const rawBases = base.split(/\s+AND\s+/);
  // Ellipse anglaise (« Status and Critical Chance » = « Status [Chance] and Critical Chance » —
  // le nom partagé « Chance » n'est écrit qu'une fois, sur le DERNIER membre) : sans ça « STATUS »
  // seul ne matche jamais `STAT_KEYS['STATUS CHANCE']`. Récupéré en empruntant le DERNIER MOT du
  // dernier membre pour tout membre PRÉCÉDENT qui ne l'a pas déjà — heuristique bornée (un seul mot,
  // jamais appliquée hors d'un split « AND » déjà identifié comme buff cross-slot), un mauvais essai
  // échoue simplement au lookup `STAT_KEYS` suivant comme avant (aucun risque de pire régression).
  const bases = rawBases.length < 2 ? rawBases : (() => {
    const words = rawBases[rawBases.length - 1].trim().split(/\s+/);
    const tail = words[words.length - 1];
    return rawBases.map((b, i) => (i < rawBases.length - 1 && !b.endsWith(tail) ? `${b} ${tail}` : b));
  })();
  return { bases, cls, subtypes };
}
// `targetWeaponClass` (2026-09-06, demandé « que du conditionnel qui peut vraiment être activé ») :
// `item.weapon_class` RÉEL de l'arme visée (« Sniper »/« Shotgun »/« Rifle »/« Bow »/« Pistol »/
// « Throwing », WFCD) — fourni par `loCrossEff` (app.js, seul endroit qui connaît quelle arme
// occupe chaque slot du loadout). Un buff nommant un SOUS-TYPE précis (`t.subtypes`) exige que ce
// soit LE bon sous-type, jamais juste « une arme de la même classe » — bug réel corrigé : Arcane
// Momentum (Sniper Rifles seul) et Arcane Tempo (Shotguns seul) sont des arcanes de WARFRAME
// (cross-slot vers N'IMPORTE QUELLE arme primaire du loadout) que `CROSS_CLASS_WORD` collapse en
// `'primary'` générique — sans ce garde-fou, leur bonus se serait appliqué à un Rifle/Bow/Pistol
// quelconque, jamais vérifié contre l'arme RÉELLEMENT équipée. `targetWeaponClass` absent (build
// creator single-item, pas de contexte loadout) → jamais un match, honnête par défaut.
function classifyCrossStat(stat, cls, playerFacing = false, targetWeaponClass = null) {
  const t = crossStatTarget(stat);
  if (t.subtypes && t.subtypes.length && !t.subtypes.some((s) => CROSS_SUBTYPE_WEAPON_CLASS[s] === targetWeaponClass)) return null;
  if (t.cls === 'all') return cls === 'frame' ? null : t.bases; // buff toutes ARMES (jamais la frame)
  // `t.cls` tableau (2026-09-05, « Damage to Primary and Secondary weapons », Arcane Arachne) : la
  // cible visée est l'UNE OU L'AUTRE des classes nommées, pas une classe composite à part.
  if (Array.isArray(t.cls) ? t.cls.includes(cls) : t.cls === cls) return t.bases; // buff ciblant explicitement cette classe
  // Buff « joueur » sans classe (« your Fire Rate is increased 60% », « you gain +1.2x… » — Bond
  // mods de compagnon, cf. normalisation prose dans applyLine) : suit le PORTEUR du buff, pas le
  // mod → folde dans toute cible (armes ET frame, ex. Seismic Bond « your Ability Efficiency »).
  if (playerFacing && !t.cls) return t.bases;
  return null; // pas pour cette arme (buff nu local, ou ciblé sur une autre classe)
}

// ---------- Siphon de stat vers le compagnon (Hunter Synergy / Mecha Overdrive) ----------
// Mods de Beast Claws au texte « +X% <Classe> Weapon <Stat> added to Companion » (vérifié wiki
// 2026-09-05 : Hunter Synergy = Critical Chance, Mecha Overdrive = Status Chance, tous deux
// depuis Primary) — PAS un buff cross-slot classique (classifyCrossStat suppose « buff TA PROPRE
// stat ») : ici une FRACTION du stat FINAL déjà calculé d'une AUTRE arme du loadout est copiée,
// en flat, sur une AUTRE stat du compagnon. Motif gardé générique (classe/stat) pour couvrir tout
// futur mod DE similaire sans modification — seuls 2 mods réels connus aujourd'hui.
const SIPHON_CLASS_WORD = { PRIMARY: 'primary', SECONDARY: 'secondary', MELEE: 'melee', ARCHGUN: 'archgun', 'ARCH-GUN': 'archgun' };
const SIPHON_STAT_WORD = { 'CRITICAL CHANCE': 'critChance', 'STATUS CHANCE': 'status' };
const SIPHON_RE = new RegExp(
  `^\\+?(\\d+(?:\\.\\d+)?)%\\s+(${Object.keys(SIPHON_CLASS_WORD).join('|')})\\s+WEAPON\\s+(${Object.keys(SIPHON_STAT_WORD).join('|')})\\s+ADDED\\s+TO\\s+COMPANION\\.?$`, 'i',
);
// Texte d'un mod (AU RANG ÉQUIPÉ, cf. modEffectText) → siphons détectés : [{cls, stat, frac}]
// (cls = classe d'arme SOURCE ; stat = 'critChance'|'status', même nom que STAT_KEYS ; frac 0..1).
export function parseCompanionSiphon(text) {
  if (!text) return [];
  const out = [];
  for (const rawLine of text.split(/\n+/)) {
    const m = rawLine.trim().toUpperCase().match(SIPHON_RE);
    if (!m) continue;
    out.push({ cls: SIPHON_CLASS_WORD[m[2]], stat: SIPHON_STAT_WORD[m[3]], frac: parseFloat(m[1]) / 100 });
  }
  return out;
}

// ---------- Siphon de stat Warframe → compagnon (Link Fiber/Redirection/Vitality) ----------
// Mods de compagnon (créature elle-même, pas Beast Claws) au texte « Increase <Stat> by +X% of
// Warframe's <Stat> » (vérifié en base 2026-09-06, en répondant à « d'autres connexions comme
// Amalgam Furax/Hunter Synergy ? ») : même famille que `parseCompanionSiphon` — une FRACTION du
// stat FINAL déjà calculé de la WARFRAME du loadout est copiée, en flat, sur le stat propre du
// compagnon (`healthFlat`/`shieldFlat`/`armorFlat`, déjà modélisés pour le panneau `kind:'companion'`
// cf. computeFrameStats). Seuls 3 mods réels connus (Health/Shield/Armor), motif générique par mot
// de stat pour couvrir tout futur mod DE similaire.
const FRAME_SIPHON_STAT_WORD = { ARMOR: 'armor', SHIELD: 'shield', HEALTH: 'health' };
const FRAME_SIPHON_RE = new RegExp(
  `^INCREASE\\s+(?:MAX\\s+)?(${Object.keys(FRAME_SIPHON_STAT_WORD).join('|')})\\s+BY\\s+\\+?(\\d+(?:\\.\\d+)?)%\\s+OF\\s+WARFRAME'?S\\s+(?:MAX\\s+)?(${Object.keys(FRAME_SIPHON_STAT_WORD).join('|')})\\.?$`, 'i',
);
// Texte d'un mod (AU RANG ÉQUIPÉ) → siphons détectés : [{stat, frac}] (stat = 'health'|'shield'|
// 'armor', même nom que les champs `xxxFlat` d'`emptyEffects` — la stat SOURCE (Warframe) et CIBLE
// (compagnon) sont toujours identiques sur les 3 mods réels, un seul nom suffit).
export function parseFrameStatSiphon(text) {
  if (!text) return [];
  const out = [];
  for (const rawLine of text.split(/\n+/)) {
    const m = rawLine.trim().toUpperCase().match(FRAME_SIPHON_RE);
    if (!m) continue;
    out.push({ stat: FRAME_SIPHON_STAT_WORD[m[3]] || FRAME_SIPHON_STAT_WORD[m[1]], frac: parseFloat(m[2]) / 100 });
  }
  return out;
}

// Noms de Warframe cités après « wielded by »/« equipped by » dans une clause de passif d'arme
// (Warframe Synergy, cf. Volnus/Epitaph/Khora…) : capture les tokens capitalisés qui suivent,
// jusqu'au premier mot non-capitalisé (arrête la capture avant la suite de la phrase — « wielded
// by Dagath, striking an enemy… » ne doit PAS avaler « striking »). Volontairement SANS le drapeau
// `i` global sur les tokens de nom (la casse EST le signal qui délimite un nom propre d'un mot de
// phrase normal ; `i` ferait aussi matcher un mot lambda en minuscule, bug vécu en calibrant).
const WIELDED_BY_RE = /\b(?:[Ww]ielded|[Ee]quipped)\s+by\s+([A-Z][A-Za-z0-9'-]*(?:\s+[A-Z][A-Za-z0-9'-]*)*(?:\s*(?:\/|,|\bor\b)\s*[A-Z][A-Za-z0-9'-]*(?:\s+[A-Z][A-Za-z0-9'-]*)*)*)/g;
export function parseWieldedByFrames(text) {
  const out = [];
  let m;
  WIELDED_BY_RE.lastIndex = 0;
  while ((m = WIELDED_BY_RE.exec(String(text || '')))) {
    for (const piece of m[1].split(/\s*(?:\/|,|\bor\b)\s*/)) {
      const name = piece.trim();
      if (name) out.push(name);
    }
  }
  return out;
}
// Un nom de la liste cite-t-il la frame RÉELLEMENT équipée dans ce loadout ? Comparaison par
// base_name (Prime ignoré des 2 côtés — le catalogue ET le texte du wiki écrivent parfois « X »,
// parfois « X Prime », pour la MÊME frame propriétaire du bonus), insensible à la casse.
// `equippedFrameName` absent (single-item build creator, pas de loadout connu) → jamais un match.
export function frameNameMatches(names, equippedFrameName) {
  if (!equippedFrameName || !names || !names.length) return false;
  const norm = (s) => String(s).replace(/\s+prime$/i, '').trim().toLowerCase();
  const want = norm(equippedFrameName);
  return names.some((n) => norm(n) === want);
}
// Texte « effet au rang max » d'un mod → effets structurés (fractions : +165% → 1.65).
// `conditionals` : inclure aussi les lignes conditionnelles (durée « for Xs » retirée, stacks
// appliqués au max — Galvanized Chamber « +30% Multishot for 20s. Stacks up to 5x. » → +150 %).
// `opts.crossClass` : mode CROSS-SLOT — ne garde que les buffs concernant cette classe d'arme (cf.
// classifyCrossStat), pour agréger les buffs à préfixe explicite/combo des AUTRES slots d'un loadout.
// `opts.skipUnmodeled` : n'alimente PAS `eff.unmodeled` (cf. « Other effects », otherEffectsHTML) —
// réservé au texte d'un RIVEN équipé (`rivenModText`, injecté tel quel comme `max_stats` de son
// pseudo-mod) : ses stats non absorbées ont DÉJÀ leur propre section dédiée, plus précise
// (`rivenUnmodeledStats`/`rivenExtraStatsHTML`, normalisée par tag via TAG_META — unités/curses
// exacts) — sans ce flag, le même stat (ex. Punch Through) apparaissait EN DOUBLE : une fois
// correctement dans « Riven — other stats », une fois de façon plus brute dans « Other effects »
// (bug réel corrigé 2026-09-05, re-signalé « la moindre exception doit être calculée ET affichée » —
// affichée DEUX FOIS n'est pas mieux qu'une fois, juste confus).
export function parseModEffects(text, conditionals = false, opts = {}) {
  const cross = opts.crossClass || null;
  const skipUnmodeled = !!opts.skipUnmodeled;
  const equippedFrameName = opts.equippedFrameName || null;
  const targetWeaponClass = opts.targetWeaponClass || null;
  const eff = emptyEffects();
  if (!text) return eff;
  // Volatile Rebound/Volatile Quick Return : « +100% Chance to explode on Bounce » — bascule le
  // Glaive de l'explosion Recall (Heavy Attack en vol) vers l'explosion Bounce, base de dégâts
  // DIFFÉRENTE (vérifié wiki Cerata : Recall 666 Toxin vs Bounce 333). Marqueur de TEXTE, pas une
  // stat chiffrée classique → détecté hors de la boucle de clauses, toujours actif si équipé
  // (inconditionnel, indépendant du toggle « Apply conditionals »).
  if (/explode\s+on\s+bounce/i.test(text)) eff.volatileBounce = 1;
  const applyLine = (line, stacks, playerFacingAll = false, blockCond = false) => {
    // Mods de faction (« x1.55 Damage to Grineer ») : format multiplicatif propre, pas le
    // « +X% Stat » habituel — jamais dans le total de base (conditionnel à l'ennemi), routé vers
    // eff.faction, bonus additif par faction (x1.55 → +0.55). Inconditionnel, ignore stacks.
    const fm = line.match(/^x(\d+(?:\.\d+)?)\s+Damage to (Grineer|Corpus|Infested|Orokin|Corrupted)\b/i);
    if (fm && !cross) {
      const f = fm[2][0].toUpperCase() + fm[2].slice(1).toLowerCase();
      eff.faction[f] = (eff.faction[f] || 0) + (parseFloat(fm[1]) - 1);
      return;
    }
    // Scalants « stacks with / per Combo Multiplier » (Blood Rush, Weeping Wounds) : texte
    // inconditionnel mais bonus NUL à 1× combo → conditionnels de fait. Sous le toggle,
    // comptés au combo max : valeur × (COMBO_MAX − 1).
    let comboMult = 1;
    if (/(?:stacks\s+with|per)\s+(?:the\s+)?combo\s+multiplier/i.test(line)) {
      if (!conditionals) return;
      comboMult = COMBO_MAX - 1;
      line = line.replace(/\s*(?:stacks\s+with|per)\s+(?:the\s+)?combo\s+multiplier/i, '');
    }
    // Scalants « per Status Type affecting the target » (Condition Overload, Galvanized
    // Aptitude…) : même logique (0 statut au repos) — routés vers dmgPerStatus/directPerStatus,
    // résolus dans computeWeaponStats (× types de dégâts du build).
    let perStatus = false;
    if (/per\s+status\s+type\b/i.test(line)) {
      if (!conditionals) return;
      perStatus = true;
      line = line.replace(/\s*per\s+status\s+type(?:\s+affecting\s+the\s+target)?/i, '');
    }
    line = line
      .replace(/\.?\s*(?:stacks?\s+up\s+to|max(?:imum)?)\s+\d+\s*(?:x\b|stacks?)\.?/i, '')
      .replace(/\s+for\s+\d+(?:\.\d+)?\s*s(?:econds?)?\b/i, '')
      // Qualifieur de visée (« +135% Critical Chance when Aiming », Argon Scope) : la condition
      // est déjà actée par le toggle, on le retire pour que le nom de stat matche exactement.
      .replace(/\s+(?:when|while)\s+aiming\b/i, '')
      .replace(/[.\s]+$/, '').trim();
    // Prose des arcanes (≠ mods, une ligne = un effet) : « Gain +30% Status Chance and +6% Ammo
    // Efficiency » empile PLUSIEURS clauses sur une ligne. On coupe seulement devant un « and »
    // qui précède un nouveau signe +/- (pas « Primary and Secondary weapons », qui n'en a pas).
    const clauses = line.split(/\s+and\s+(?=[+-]\d)/i);
    for (const rawClause of clauses) {
      // « Squad receives +60% Melee Damage » (Auras) : l'effet s'applique aussi à soi. « Gain/
      // Grant(s) +X% Y » (verbe d'introduction des arcanes) est purement décoratif. « You gain »
      // (Bond mods : « you gain +1.2x Final Critical Damage Multiplier ») marque un buff JOUEUR.
      let playerFacing = playerFacingAll;
      let clause = rawClause.replace(/^Squad receives\s+/i, '');
      if (/^You\s+gain\s+/i.test(clause)) { playerFacing = true; clause = clause.replace(/^You\s+gain\s+/i, ''); }
      clause = clause.replace(/^(?:Gain|Grant)s?\s+/i, '');
      // Passifs d'arme/Warframe en PROSE (2026-09-05, re-signalé « même si le wording diffère,
      // certains passifs ajoutent bien des dégâts non ? ») : contrairement à un mod (toujours
      // « +N% Stat » en tête), une clause de passif décrit souvent le signe PLUS LOIN dans la
      // phrase (« Highlights weak points and grants +40% Critical Damage », « Deals +50% bonus
      // damage on headshots ») — le regex de tête ci-dessous ne matche alors JAMAIS, la clause
      // ENTIÈRE (nombre inclus) disparaissant sans même atteindre `unmodeled`. Si la clause ne
      // commence pas déjà par le signe mais en contient un plus loin, on tronque au signe —
      // SAUF si la clause porte un marqueur qui rendrait un flat extrait FAUX : scaling par
      // coup/pile/ennemi (« per »/« for each »/« stacks », cf. Cedo « +60% … for each unique
      // status effect on target » — un flat de +60% serait un mensonge, le vrai bonus dépend du
      // nombre de statuts sur la cible).
      // « Wielded by <Frame> »/« Equipped by <Frame> » (Warframe Synergy, cf. Volnus/Epitaph) :
      // dépend d'une AUTRE Warframe du loadout — jamais un flat aveugle. VÉRIFIÉ EN PREMIER,
      // indépendamment de la position du signe dans la clause : un « Gains +100% … when wielded
      // by Gara » commence DÉJÀ par le signe une fois le préfixe « Gain(s) » retiré ci-dessus (le
      // strip existant, pensé pour les arcanes, s'applique tout autant ici) — sans ce garde-fou
      // à part, une synergie de frame se calculait pour N'IMPORTE QUELLE Warframe équipée dès que
      // le texte démarrait par un verbe déjà géré, bug réel trouvé en vérifiant (Volnus computait
      // son bonus même avec Ash dans le loadout). `equippedFrameName` (2026-09-06, demandé « fais
      // que ça marche… conditionnel ou non sur un item ou un autre du loadout ») est fourni par
      // `loRecapHTML` (app.js, SEUL contexte qui connaît la frame RÉELLE du loadout) : si elle ne
      // matche AUCUN des noms cités (comparaison base_name, Prime ignoré des 2 côtés), la clause
      // ENTIÈRE est ignorée (single-item build creator sans loadout, ou mauvaise frame équipée) —
      // honnête, jamais une supposition.
      const wieldedNames = parseWieldedByFrames(clause);
      if (wieldedNames.length && !frameNameMatches(wieldedNames, equippedFrameName)) continue;
      // Siphon Warframe→compagnon (2026-09-06, Link Fiber/Redirection/Vitality, cf.
      // parseFrameStatSiphon) : VÉRIFIÉ ICI, AVANT la troncature au signe ci-dessous — le texte
      // (« Increase Max Armor by +125% of Warframe's Armor ») porte son signe APRÈS le préfixe
      // « Increase X by », que la troncature couperait sinon (perdant « Increase Max Armor by »,
      // le nom de stat CIBLE désormais illisible) — même bug de principe que le garde-fou
      // wielded-by juste au-dessus, qui doit lui aussi passer AVANT toute troncature. Le calcul
      // réel (dépend du stat FINAL de la Warframe du loadout) reste externe à ce module PUR — cf.
      // `loFrameSiphonEff`/app.js — la clause est simplement retirée du pipeline numérique local
      // pour ne jamais afficher son chiffre BRUT (125, un pourcentage) comme si c'était un flat.
      if (parseFrameStatSiphon(clause).length) continue;
      // `truncEligible`/`preTrunc` (audit exhaustif final, calc dégâts/stats/mods — cf. filet
      // `fallbackStatBefore` plus bas) : capturés AVANT la troncature destructive qui suit, pour
      // pouvoir retomber sur la description ORIGINALE si la troncature perd le nom de stat.
      const truncEligible = !/^[+-]\d/.test(clause) && !/\b(per|for each|stacks?)\b/i.test(clause);
      const preTrunc = clause;
      if (truncEligible) {
        const sm = clause.match(/[+-]\d/);
        if (sm) clause = clause.slice(sm.index);
      }
      // Buffs PROBABILISTES (« 60% chance for +180% Melee Damage to Melee Weapons » — Arcane
      // Fury/Rage/Velocity/Precision/Merciless…) : la chance est une CONDITION comme une autre —
      // ignorés au repos, comptés à 100 % de proc sous le toggle (esprit Overframe pleins stacks).
      const chance = clause.match(/^\d+(?:\.\d+)?%\s+chance\s+(?:for|to|of)\s+/i);
      if (chance) {
        if (!conditionals) continue;
        clause = clause.slice(chance[0].length);
      }
      // `\d{1,3}(?:,\d{3})*` (2026-09-05, bug réel corrigé — « +1,200 Armor », Arcane Tanker/
      // Ultimatum/Pack Leader) : une valeur à 4 chiffres+ s'écrit avec virgule de milliers dans le
      // texte WFCD — l'ancien `\d+` seul s'arrêtait à la virgule (« +1 »), le reste (« ,200 Armor »)
      // ne matchant plus rien juste après → toute la clause silencieusement perdue, PAS même dans
      // `unmodeled` (le regex entier échouait, `m` restait `null`).
      const m = clause.match(/^([+-])(\d{1,3}(?:,\d{3})*(?:\.\d+)?)(%|s|x)?\s+(.+)$/);
      if (!m) {
        // Repli DISPLAY-ONLY (audit exhaustif final « calcul de dégâts/stats/mods », 2026-09-08) :
        // une clause dont la description PRÉCÈDE le nombre, SANS rien de significatif après (« Increase
        // height of owner's jumps by +40%. », augment de compagnon/aptitude — le nombre clôt la
        // phrase) échoue à la fois à la troncature ci-dessus (rien à garder après le %) et au match
        // ci-dessus (aucun `\s+(.+)$` après le nombre) → silencieusement PERDUE, ni calculée ni
        // affichée en « Other effects », depuis la création de ce filet générique (2026-09-05).
        // Trouvé en balayant TOUT le catalogue mod/arcane réel (21 candidats, dont 4 déjà légitimement
        // gérés ailleurs — siphons compagnon/frame, marqués `captured` sans toucher `eff`). Repli
        // scopé UNIQUEMENT à `unmodeled` (JAMAIS mappé à un STAT_KEYS existant, pour ne jamais risquer
        // de fausser un calcul réel avec un nom de stat deviné) — retente sur la clause BRUTE
        // (`preTrunc`, avant la troncature destructive), et seulement si la clause était éligible à
        // cette troncature (`truncEligible`) : une clause à marqueur de scaling (per/for each/stacks,
        // ex. Mecha Pulse « +60% Armor … for each enemy », Strain Fever/Infection « per Cyst »)
        // reste délibérément invisible — un flat serait FAUX (dépend d'un compte non modélisé), pas
        // seulement « non calculé » — cohérent avec le comportement déjà établi pour ces cas.
        if (truncEligible && !cross && !skipUnmodeled) {
          const fb = preTrunc.match(/^(.+?)\s+(?:by|of)\s+([+-]\d{1,3}(?:,\d{3})*(?:\.\d+)?)(%|s|x)?\.?\s*$/i);
          // Garde qualité (« Reaping Chakram » — « …by 2x and…by +0.25x. » : le PREMIER « by »
          // dans la phrase précède un nombre NON signé, le `.+?` non-gourmand rebondit sur le
          // SECOND « by » et avale toute la phrase du milieu comme « nom de stat » — techniquement
          // la VALEUR reste juste, mais le libellé devient un mur de texte illisible) : un libellé
          // qui embarque encore un point/deux-points (signe de plusieurs clauses fusionnées) ou
          // dépasse une longueur raisonnable est REJETÉ plutôt qu'affiché tel quel — display-only,
          // mieux vaut l'omettre qu'un libellé garbage (même esprit que « jamais un chiffre inventé »,
          // appliqué ici à la LISIBILITÉ plutôt qu'à la valeur elle-même).
          if (fb && fb[1].trim().length <= 60 && !/[.:]/.test(fb[1])) {
            const fbSign = fb[2][0] === '-' ? -1 : 1;
            eff.unmodeled.push({
              stat: fb[1].trim(), val: fbSign * parseFloat(fb[2].slice(1).replace(/,/g, '')) * stacks * comboMult,
              unit: fb[3] || '', cond: blockCond,
            });
          }
        }
        continue;
      }
      const sign = m[1] === '-' ? -1 : 1;
      const val = sign * parseFloat(m[2].replace(/,/g, '')) * stacks * comboMult;
      const unit = m[3] || '';
      // « (Excludes Shotguns) » (2026-09-06, Arcane Acceleration réelle — « +90% Fire Rate to
      // Primary Weapons (Excludes Shotguns) ») : le sous-type exclu doit être retiré AVANT que le
      // parenthétique ne soit strippé plus bas, sinon l'exclusion est perdue en silence et le buff
      // s'appliquerait à tort à un Shotgun du loadout. `targetWeaponClass` absent (pas de contexte
      // loadout) → jamais exclu par défaut, comme le reste du mécanisme de sous-type.
      const exclMatch = m[4].match(/\(\s*excludes?\s+([^)]+)\)\s*$/i);
      if (exclMatch && targetWeaponClass) {
        const excluded = exclMatch[1].toUpperCase().split(/\s*(?:,|\band\b)\s*/).map((w) => w.replace(/S$/, ''));
        if (excluded.some((w) => CROSS_SUBTYPE_WEAPON_CLASS[w] === targetWeaponClass)) continue;
      }
      const rawStat = m[4].replace(/\s*\(.*\)\s*$/, '').trim();
      // Liste de stats à appliquer — 1 élément dans l'immense majorité des cas, 2 pour un buff
      // COMPOSÉ (« +120% Status and Critical Chance for Secondary Weapon », Mark Of The Beast :
      // les 2 stats prennent chacune la valeur PLEINE, jamais divisée — cf. crossStatTarget).
      let stats = [rawStat.toUpperCase()];
      // Mode cross-slot : ne garder que les buffs ciblant explicitement cette classe d'arme —
      // ou les buffs « joueur » (playerFacing), qui suivent le porteur vers toute cible —
      // préfixe de classe retiré (« MELEE DAMAGE » → « DAMAGE »). Sinon la clause est ignorée
      // (elle appartient à l'arme qui porte le mod/arcane, pas à l'arme affichée).
      if (cross) {
        const routed = classifyCrossStat(stats[0], cross, playerFacing, targetWeaponClass);
        if (routed == null) continue;
        stats = routed;
      }
      // Mode LOCAL : un buff à SUFFIXE de classe (« +180% Melee Damage to Melee Weapons », arcane
      // de frame) ne matche naturellement AUCUNE clé locale (STAT_KEYS/éléments) → il ne compte
      // que via le routage cross-slot du loadout, sans garde dédiée.
      // `captured` : la clause a-t-elle atteint un champ modélisé (sur AU MOINS une des `stats`) ?
      // Sert à détecter, en fin de fonction, les effets numériques RECONNUS mais hors du périmètre
      // du moteur (cf. eff.unmodeled) — jamais marqué tant qu'AUCUNE des stats n'a matché.
      let captured = false;
      for (const stat of stats) {
        // Multiplicateur de crit FLAT (« +1.2x Final Critical Damage Multiplier », Tenacious Bond).
        if (unit === 'x') {
          if (/CRITICAL DAMAGE/.test(stat)) { eff.critMultFlat += val; captured = true; }
        } else if (unit === '%') {
          const frac = val / 100;
          if (perStatus) {
            if (stat === 'MELEE DAMAGE' || stat === 'DAMAGE') { eff.dmgPerStatus += frac; captured = true; }
            else if (stat === 'DIRECT DAMAGE') { eff.directPerStatus += frac; captured = true; }
          } else if (STAT_KEYS[stat]) { eff[STAT_KEYS[stat]] += frac; captured = true; }
          else if (ELEMENT_KEYS[stat] || COMBINED_KEYS[stat]) { eff.elements.push({ el: ELEMENT_KEYS[stat] || COMBINED_KEYS[stat], v: frac }); captured = true; }
          else if (PHYSICAL_KEYS[stat]) { eff.phys[PHYSICAL_KEYS[stat]] += frac; captured = true; }
        } else if (unit === 's' && stat === 'COMBO DURATION') {
          eff.comboDuration += val; captured = true;
        } else if (!unit && (stat === 'RANGE' || stat === 'MELEE RANGE')) {
          eff.meleeRange += val; captured = true; // « +3 Range » (Primed Reach) : portée mêlée FLAT, en mètres
        } else if (!unit && stat === 'BLAST RADIUS') {
          eff.throwRadius += val; captured = true; // « +3 Blast Radius » (Volatile Quick Return) : rayon d'explosion Throw FLAT, en mètres
        } else if (!unit && stat === 'ARMOR') {
          // « +900 Armor for 20s » (Arcane Guardian/Reaper/Tanker/Ultimatum, Melee Fortification,
          // vérifiés en base) : bonus FLAT temporaire, jamais un pourcentage — même champ que les
          // Archon Shards azur (`armorFlat`, cf. computeFrameStats). Bug réel corrigé 2026-09-05
          // (avec la virgule des milliers ci-dessus) : ces 5 arcanes/mods étaient jusqu'ici
          // totalement invisibles, le nombre n'atteignant même pas `unmodeled`. Pas de « +N Health »
          // flat symétrique ajouté : aucun mod RÉEL/ATTEIGNABLE trouvé en base pour ce cas (le seul
          // trouvé, Magus Vigor, est un arcane Opérateur — aucun emplacement Opérateur n'existe
          // dans l'app) ; ajouter le champ sans un seul cas vérifié serait une supposition, pas un
          // fix (cf. règle du projet : jamais de valeur non vérifiée).
          eff.armorFlat += val; captured = true;
        }
      }
      // Bug réel corrigé (2026-09-05, re-signalé « la moindre exception doit être calculée ET
      // affichée ») : « +30% Primary Weapon Critical Chance added to Companion » (Hunter Synergy)
      // ne matchait AUCUN champ local (STAT_KEYS n'a pas de clé pour ce libellé composite) →
      // atterrissait dans `unmodeled` avec un chiffre BRUT (+30%) qui ne correspond à RIEN de
      // calculé (le vrai chiffre appliqué — 9 points de crit — dépend du stat FINAL d'une AUTRE
      // arme du loadout, résolu à part par loCompanionSiphonEff/app.js) — 2 lectures contradictoires
      // du même mod sur le même panneau (« Other effects: +30% » vs le crit réellement affiché).
      // Reconnu ici via le MÊME motif que `parseCompanionSiphon` (déjà défini plus haut dans ce
      // module) et marqué `captured` SANS rien calculer localement — le calcul réel reste externe
      // (a besoin du loadout), seule la double-lecture générique est supprimée ; en dehors d'un
      // loadout (aucune arme à siphonner), ce mod n'a justement AUCUN impact stat à afficher ici,
      // son texte reste consultable via la tuile/le picker de mod comme n'importe quel autre.
      if (!captured && parseCompanionSiphon(clause).length) captured = true;
      // Toute AUTRE clause numérique reconnue qui n'a atteint AUCUN champ modélisé (cf. audit
      // 2026-09-05, grep exhaustif du catalogue mod/arcane réel contre STAT_KEYS/ELEMENT_KEYS/…) :
      // un effet RÉEL du mod que le moteur ne calcule pas — mobilité (Parkour Velocity), gestion de
      // munitions (Ammo Maximum, Recoil), procs liés à l'état de l'ennemi (Weak Point Damage),
      // régénération de compagnon, etc. Jamais silencieusement perdu : affiché en section
      // « Other effects » (cf. otherEffectsHTML), même esprit que « Riven — other stats » pour les
      // rivens (mécanisme séparé, plus fin/normalisé par tag — celui-ci est un filet GÉNÉRIQUE pour
      // tout le reste). Exclu en mode cross-slot (`cross` truthy) : un mod inapplicable à une AUTRE
      // arme du loadout n'est pas « un effet manqué », juste hors sujet pour cette cible-là — il
      // reste visible sur le panneau de SA PROPRE arme.
      if (!captured && !cross && !skipUnmodeled) eff.unmodeled.push({ stat: rawStat, val, unit, cond: blockCond });
    }
  };
  // Découpage en BLOCS : bloc initial inconditionnel, chaque header (« On Kill: », ligne en
  // « : »…) ouvre un bloc conditionnel — tout ce qui suit l'est aussi (pas de retour en arrière
  // observé dans les données : le conditionnel est toujours en fin de texte). Une ligne datée
  // (« for Xs ») hors bloc est conditionnelle à elle seule.
  const blocks = [{ cond: false, lines: [] }];
  let cur = blocks[0];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/:\s*$/.test(line) || /^(On|When|While|After|If|During)\s/i.test(line)) {
      cur = { cond: true, lines: [] };
      blocks.push(cur);
      // Effet inline après le deux-points (« On Kill: +120% Damage for 8s ») — ou après « then »
      // pour les conditions en prose sans deux-points (« If the Companion exceeds 1200 Max
      // Shields … then your fire rate is increased 60% », Reinforced/Tenacious Bond).
      const i = line.indexOf(':');
      if (i >= 0 && line.slice(i + 1).trim()) cur.lines.push(line.slice(i + 1).trim());
      else {
        const tm = line.match(/\bthen\s+(.+)$/i);
        if (tm) cur.lines.push(tm[1].trim());
      }
      continue;
    }
    if (!cur.cond && / for \d+(\.\d+)?\s*s(econds?)?\b/i.test(line)) { blocks.push({ cond: true, lines: [line] }); continue; }
    cur.lines.push(line);
  }
  for (const b of blocks) {
    if (b.cond && !conditionals) continue;
    // « Stacks up to Nx » (pleins stacks, comme Overframe) porte sur SA ligne et les lignes qui la
    // PRÉCÈDENT dans le bloc — le buff empilable est décrit jusqu'à la clause (Split Flights :
    // « +100% Multishot / -180% Accuracy … Stacks up to 4x » → multishot ×4) ; ce qui SUIT est un
    // effet statique séparé, jamais multiplié (vérifié wiki : Primary Merciless « +30% Damage …
    // Stacks up to 12x. / +30% Reload Speed » → reload +30 % fixe ; Primary Dexterity idem
    // « +7.5s Combo Duration » fixe après la clause de stacks du +Damage).
    const mult = b.lines.map(() => 1);
    b.lines.forEach((l, i) => {
      const st = l.match(/(?:stacks?\s+up\s+to|max(?:imum)?)\s+(\d+)\s*(?:x\b|stacks?)/i);
      if (!st) return;
      const n = parseInt(st[1], 10) || 1;
      for (let j = 0; j <= i; j++) if (mult[j] === 1) mult[j] = n;
    });
    b.lines.forEach((l, i) => applyLine(l, b.cond ? mult[i] : 1, false, b.cond));
  }
  // ---- Balayage PROSE des buffs « joueur » (Bond mods de compagnon, Growing Power…) ----
  // Textes sans clause « +X% Stat » structurée, souvent en MILIEU de phrase (donc hors d'atteinte
  // du découpage en blocs/clauses) : « your fire rate is increased 60% » (Reinforced Bond),
  // « increases your Ability Efficiency by 3% … Max 10 stacks » (Seismic Bond), « you gain +1.2x
  // Final Critical Damage Multiplier » (Tenacious Bond), « Squad increases personal Ability
  // Strength by 25% » (Growing Power). Phrase par phrase sur le texte ENTIER, réécrits en clause
  // standard et rejoués via applyLine avec le marqueur playerFacing (le buff suit le JOUEUR →
  // cross-slot vers toute cible, cf. classifyCrossStat). Conditionnels PAR NATURE (état du
  // compagnon, stacks, proc) → uniquement sous le toggle. La clause de stacks (« Max 10 stacks »)
  // vit dans la même phrase ou la suivante.
  if (conditionals) {
    const sentences = String(text).replace(/<[^>]+>/g, ' ').split(/(?<=[.!?])\s+/);
    const stacksOf = (s) => {
      const st = (s || '').match(/(?:stacks?\s+up\s+to|max(?:imum)?)\s+(\d+)\s*(?:x\b|stacks?)/i);
      return st ? (parseInt(st[1], 10) || 1) : 0;
    };
    sentences.forEach((sent, i) => {
      let m = sent.match(/\byour\s+([A-Za-z ]+?)\s+is\s+increased\s+(?:by\s+)?(\d+(?:\.\d+)?)\s*%/i)
        || sent.match(/\bincreases?\s+(?:your|personal)\s+([A-Za-z ]+?)\s+by\s+(\d+(?:\.\d+)?)\s*%/i);
      let clause = m ? `+${m[2]}% ${m[1]}` : null;
      if (!clause) {
        m = sent.match(/\byou\s+gains?\s+\+?(\d+(?:\.\d+)?)(x|%)\s+([A-Za-z][A-Za-z ]*[A-Za-z])/i);
        if (m) clause = `+${m[1]}${m[2]} ${m[3]}`;
      }
      if (!clause) return;
      const stacks = stacksOf(sent) || stacksOf(sentences[i + 1]) || 1;
      applyLine(clause, stacks, true, true);
    });
  }
  return eff;
}

// Un mod porte-t-il des effets conditionnels PARSABLES ? Pilote l'affichage du toggle « Apply
// conditionals » : un texte conditionnel non chiffré (recharge de munitions…) ne le justifie pas.
// `equippedFrameName` (2026-09-06) : SANS lui, une Warframe Synergy (« wielded by X ») ressort
// TOUJOURS vide dans les 2 modes (le garde-fou de `applyLine` l'exclut faute de contexte, quel que
// soit `conditionals`) → aucune différence détectée, le toggle « Apply conditionals » n'apparaît
// JAMAIS pour ce genre de passif (bug réel trouvé en vérifiant au harnais Chromium : Volnus+Gara
// dans un vrai loadout ne montrait aucun toggle malgré une synergie confirmée). Avec la frame
// fournie aux 2 appels, le bloc synthétique « On Warframe Synergy: » (conditionnel par construction,
// cf. weaponPassiveContributors) diffère bien entre les 2 modes, comme n'importe quel autre bloc.
export function modHasConditionals(text, equippedFrameName = null) {
  return JSON.stringify(parseModEffects(text, false, { equippedFrameName })) !== JSON.stringify(parseModEffects(text, true, { equippedFrameName }));
}

// ---------- Perks Incarnon (évolutions choisies, 2026-09-05) ----------
// `item.incarnon_perks[].options[].e` (texte de l'option CHOISIE par palier, résolu par l'appelant
// — cf. app.js incarnonChosenTexts) sépare ses clauses par « · » (puce wiki), pas par ligne — sinon
// même format que le texte d'effet d'un mod (« +100% Melee Damage », parfois « On Kill: +15%
// Attack Speed for 15s. Stacks up to 3x. »), donc rejoué tel quel via parseModEffects une fois les
// puces converties en sauts de ligne. Toujours `conditionals=true` (jamais un contributeur du
// panneau DE BASE) : les bonus d'évolution ne s'appliquent en jeu QUE dans l'état transformé
// « Incarnon Form » (déclenché par combo/aptitude selon l'arme) — une condition RÉELLE que le
// texte de l'option ne marque pas toujours explicitement (ex. Prisma Skana EVO1 : « +100% Melee
// Damage » sans qualificatif, la condition est dans la clause D'ACTIVATION qui précède, pas
// per-stat) → compter certaines évolutions comme permanentes serait un pari non vérifié par arme,
// le repli honnête est de toutes les traiter comme conditionnelles. Texte comportemental
// (déclenchement, procs on-kill non chiffrables) : aucune clause « +X% Y » ne matche, ignoré
// silencieusement (pas une erreur, cf. repli silencieux CLAUDE.md).
export function parseIncarnonPerkEffect(text) {
  if (!text) return emptyEffects();
  return parseModEffects(text.replace(/·/g, '\n'), true);
}

// Additionne les effets d'une liste de mods (ordre = ordre des slots : il est PRÉSERVÉ dans
// `elements`, c'est lui qui pilote la combinaison élémentaire).
export function sumEffects(list) {
  const out = emptyEffects();
  for (const eff of list) {
    if (!eff) continue;
    for (const k of Object.keys(out)) {
      if (k === 'elements') out.elements.push(...eff.elements);
      else if (k === 'phys') for (const p of PHYSICAL) out.phys[p] += eff.phys[p];
      else if (k === 'faction') for (const f of Object.keys(eff.faction)) out.faction[f] = (out.faction[f] || 0) + eff.faction[f];
      // `unmodeled` (2026-09-05) : liste à CONCATÉNER comme `elements`, jamais `+=` (un tableau,
      // pas un nombre — bug réel évité en l'écrivant : `out.unmodeled += eff.unmodeled` produirait
      // une chaîne corrompue "[object Object],[object Object]..." au lieu d'une somme).
      else if (k === 'unmodeled') out.unmodeled.push(...eff.unmodeled);
      else out[k] += eff[k];
    }
  }
  return out;
}

const round1 = (x) => Math.round(x * 10) / 10;
const round2 = (x) => Math.round(x * 100) / 100;

// ---------- Warframe (et toute « frame » : sentinelle, compagnon, archwing, necramech) ----------
// base = item.base_stats {kind:'frame', health, shield, armor, energy, sprint} — déjà à rang 30
// pour les frames jouables (bonus plats appliqués à la capture, cf. en-tête).
export function computeFrameStats(base, eff) {
  // Le jeu TRONQUE ces 4 stats (pas d'arrondi au plus proche) — vérifié : Ash Prime énergie
  // 150×2.85=427.5 affiche 427 en jeu/Overframe, pas 428. Bonus plats (Archon Shards azur)
  // ajoutés APRÈS le floor — ce sont des points fixes, pas des % de la base, donc jamais
  // scalés par les mods (bug corrigé : les shards n'étaient comptés dans AUCUNE stat avant).
  // Epsilon AVANT floor (bug corrigé, révélé par le multiplicateur de set Umbra) : 100×(1+1×1.3)
  // vaut mathématiquement 230 mais 229.99999999999997 en flottant JS (1.3 n'est pas représentable
  // exactement) → Math.floor tronquait à 229, 1 point sous la vraie valeur entière. 1e-9 est bien
  // en dessous de toute fraction RÉELLE que le jeu voudrait tronquer (ex. 427.5 reste tronqué 427).
  const health = Math.floor((base.health || 0) * (1 + eff.health) + 1e-9) + (eff.healthFlat || 0);
  const shield = Math.floor((base.shield || 0) * (1 + eff.shield) + 1e-9) + (eff.shieldFlat || 0);
  const armor = Math.floor((base.armor || 0) * (1 + eff.armor) + 1e-9) + (eff.armorFlat || 0);
  const energy = Math.floor((base.energy || 0) * (1 + eff.energy) + 1e-9) + (eff.energyFlat || 0);
  const sprint = round2((base.sprint || 0) * (1 + eff.sprint));
  // Efficacité plafonnée à 175 % (cap du jeu) ; les trois autres ne plafonnent pas.
  // 1 décimale : Transient Fortitude -27.5 % donne des demi-points réels (226.5 %, pas 227).
  const efficiency = Math.min(175, round1(100 * (1 + eff.efficiency)));
  // Armure → réduction de dégâts : armor/(armor+300). EHP : la vie profite de l'armure, le
  // bouclier NON — mais il a 50 % de réduction innée (vérifié wiki.warframe.com/w/Shield +
  // /w/Damage_Reduction : « shields of player's Warframes … enjoy a 50% Damage Reduction ») :
  // 555 HP/465 SH/185 armure → 897.25 + 930 = 1827.
  const dr = armor / (armor + 300);
  const ehp = Math.round(health * (1 + armor / 300) + shield / 0.5);
  return {
    kind: 'frame',
    health, shield, armor, energy, sprint,
    duration: round1(100 * (1 + eff.duration)),
    efficiency,
    range: round1(100 * (1 + eff.abilityRange)),
    strength: round1(100 * (1 + eff.strength)),
    dr: Math.round(dr * 1000) / 10, // en %
    ehp,
  };
}

// ---------- Combinaison élémentaire ----------
// baseDmg = {impact:…, heat:…} (types à valeur non nulle de l'arme) ; modElements = eff.elements
// (ordre des slots). Renvoie la liste ORDONNÉE des lignes de dégâts : physiques d'abord (ordre
// impact/puncture/slash comme en jeu), puis éléments (combinés ou simples) dans l'ordre de
// formation, puis exotiques (void/true/tau).
export function combineDamage(baseDmg, modElements, dmgMult, physEff) {
  const totalBase = Object.values(baseDmg).reduce((a, b) => a + (b || 0), 0);
  const rows = [];
  for (const p of PHYSICAL) {
    if (baseDmg[p]) rows.push({ type: p, dmg: baseDmg[p] * dmgMult * (1 + (physEff?.[p] || 0)) });
  }
  // File des éléments de BASE, ordre d'apparition (mods dans l'ordre des slots, puis innés) ;
  // un élément déjà vu fusionne dans son entrée existante.
  const queue = []; // [{el, dmg}]
  const addBase = (el, dmg) => {
    const hit = queue.find((q) => q.el === el);
    if (hit) hit.dmg += dmg; else queue.push({ el, dmg });
  };
  const combined = []; // éléments déjà combinés (mod « +90% Radiation », inné Blast…) : à part
  const addCombined = (el, dmg) => {
    const hit = combined.find((q) => q.el === el);
    if (hit) hit.dmg += dmg; else combined.push({ el, dmg });
  };
  for (const { el, v } of modElements) {
    const dmg = totalBase * dmgMult * v;
    if (BASE_ELEMENTS.includes(el)) addBase(el, dmg); else addCombined(el, dmg);
  }
  for (const el of BASE_ELEMENTS) if (baseDmg[el]) addBase(el, baseDmg[el] * dmgMult);
  for (const el of COMBINED_ELEMENTS) if (baseDmg[el]) addCombined(el, baseDmg[el] * dmgMult);
  // Appariement deux à deux dans l'ordre de la file ; le solitaire final reste simple.
  for (let i = 0; i < queue.length; i += 2) {
    const a = queue[i], b = queue[i + 1];
    if (b) {
      const name = ELEMENT_COMBOS[[a.el, b.el].sort().join('+')];
      rows.push({ type: name, parts: [a.el, b.el], dmg: a.dmg + b.dmg });
    } else {
      rows.push({ type: a.el, dmg: a.dmg });
    }
  }
  rows.push(...combined.map((c) => ({ type: c.el, dmg: c.dmg })));
  for (const el of EXOTIC_ELEMENTS) if (baseDmg[el]) rows.push({ type: el, dmg: baseDmg[el] * dmgMult });
  return rows;
}

// ---------- Arme ----------
// base = item.base_stats {kind:'gun'|'melee', dmg:{…}, crit, critMult, status, fireRate|speed,
// magazine, reload, multishot, range, slide, heavy, combo…}. eff = sumEffects des mods équipés.
// `noSpeed` (Beast Claws, cf. enrich-official.mjs) : crit/status/dmg par race CONNUS (wiki
// « Claws (Beast) ») mais aucune source ne donne l'attack speed → `speed` absent (fireRate=0),
// bstatPanel masque Attack speed/Range/DPS pour ce kind plutôt que d'afficher un 0 trompeur ;
// Critical chance/Status chance/Average hit restent affichés (n'ont jamais eu besoin de fireRate).
// base.dmg = table FUSIONNÉE (somme des attaques, héritage WFCD `damage`) ; base.radial = la
// part explosion des armes AoE (Zarr, Tenet Envoy…) → part directe par SOUSTRACTION, chaque
// attaque combinant ses éléments sur SON propre total de base (vérifié Overframe : Wildfire
// +60% Heat donne 63.4 sur la grenade ET 76.4 sur l'explosion).
// kuvaBonus = {type, pct} (arme Kuva/Tenet/Coda, cf. src/mod-compat.mjs KUVA_BONUS_ELEMENTS) :
// bonus Valence = un dégât de BASE élémentaire (magnitude = pct% du total de base ORIGINAL de
// l'arme) FONDU dans le pool de base du tir principal AVANT la combinaison des mods — donc il
// gonfle le total dont partent les pourcentages des mods élémentaires, exactement comme les
// éléments innés. Vérifié Overframe ET arsenal en jeu (Kuva Nukor +60% Magnetic : base 21 → 33.6,
// mods Heat +165% → 55.4 et Viral +180% → 60.5, PAS 34.7/37.8 ; total/hit 149.5 × multishot 2.7 =
// 403.7). L'ancien modèle (ligne PUREMENT additive posée APRÈS combinaison, sans inflation) était
// FAUX : sa « vérif in-game » avait été faite sans mods élémentaires équipés, cas où l'inflation
// reste invisible (radiation seule inchangée). Fondu dans directBase, le bonus forme sa propre
// ligne (élément combiné jamais recombiné) OU rejoint la file des éléments de base s'il en est un
// (peut alors se combiner comme un inné) selon combineDamage. altFire/ranged/throw toujours
// exclus (règle non vérifiée sur ces cas exotiques). base.dmg jamais muté (copie).
// Arme à radiale (Bramma/Zarr/Ogris/Tonkor/Chakkhurr/Seer/Ayanga/Grattler/Coda Pox/Tenet
// Spirex/Envoy…) : bug corrigé (signalé « le Bramma marche pas » — le bonus restait invisible sur
// la quasi-totalité du dégât réel) — le bonus ne gonflait QUE directBase, avec pour magnitude
// totalBaseAll (tout le dégât de l'arme) : sur Bramma (explosion=82% du dégât total) l'explosion
// ne recevait RIEN et le tir direct recevait un bonus dimensionné comme s'il portait 100% du
// dégât, donc surdosé. Réparti désormais au PRORATA du poids de CHAQUE attaque dans le dégât de
// base (directSum% + radialSum% = totalBaseAll%, magnitude globale inchangée) — même esprit que
// les mods élémentaires, déjà combinés PAR attaque sur SON propre total (note ci-dessus). Non
// vérifié en jeu sur une arme à radiale (seul Nukor, sans radiale, l'a été) : modèle cohérent avec
// le split déjà en place, pas un fait confirmé par capture — à revoir si une vérif contredit.
export function computeWeaponStats(base, eff, kuvaBonus) {
  const melee = base.kind === 'melee';
  const baseDmg = base.dmg || {};
  let radialBase = !melee && base.radial && Object.keys(base.radial).length ? base.radial : null;
  let directBase = baseDmg;
  if (radialBase) {
    directBase = {};
    for (const [k, v] of Object.entries(baseDmg)) {
      const d = v - (radialBase[k] || 0);
      if (d > 0.004) directBase[k] = Math.round(d * 100) / 100;
    }
  }
  if (kuvaBonus && kuvaBonus.type && kuvaBonus.pct > 0) {
    directBase = { ...directBase };
    const directSum = Object.values(directBase).reduce((a, b) => a + (b || 0), 0);
    directBase[kuvaBonus.type] = (directBase[kuvaBonus.type] || 0) + directSum * (kuvaBonus.pct / 100);
    if (radialBase) {
      radialBase = { ...radialBase };
      const radialSum = Object.values(radialBase).reduce((a, b) => a + (b || 0), 0);
      radialBase[kuvaBonus.type] = (radialBase[kuvaBonus.type] || 0) + radialSum * (kuvaBonus.pct / 100);
    }
  }
  // Scalants per-Status (Condition Overload, Galvanized Aptitude…) : « pleins stacks » = un
  // statut par TYPE de dégât que le build inflige lui-même. Les types ne dépendent pas des
  // multiplicateurs → comptés à mult neutre avant le calcul final. Le type du bonus Valence
  // compte lui aussi (il inflige réellement ce type de dégât).
  let typeCount = 0;
  if (eff.dmgPerStatus || eff.directPerStatus) {
    const seen = new Set();
    // directBase inclut déjà le type du bonus Valence (fondu plus haut) → compté sans ajout dédié.
    for (const r of combineDamage(directBase, eff.elements, 1, eff.phys)) seen.add(r.type);
    if (radialBase) for (const r of combineDamage(radialBase, eff.elements, 1, eff.phys)) seen.add(r.type);
    typeCount = seen.size;
  }
  const directMult = 1 + eff.dmg + (eff.dmgPerStatus + eff.directPerStatus) * typeCount;
  const radialMult = 1 + eff.dmg + eff.dmgPerStatus * typeCount; // Direct Damage épargne l'explosion
  const damage = combineDamage(directBase, eff.elements, directMult, eff.phys);
  const radial = radialBase ? combineDamage(radialBase, eff.elements, radialMult, eff.phys) : null;
  const directTotal = damage.reduce((a, r) => a + r.dmg, 0);
  const total = directTotal + (radial ? radial.reduce((a, r) => a + r.dmg, 0) : 0);
  const totalBase = Object.values(baseDmg).reduce((a, b) => a + (b || 0), 0);
  // critChanceFlat/statusFlat : siphon compagnon (Hunter Synergy/Mecha Overdrive, cf.
  // parseCompanionSiphon) — additif en points de %, jamais scalé par la base (même esprit que
  // critMultFlat juste en dessous).
  const critChance = (base.crit || 0) * (1 + eff.critChance) + (eff.critChanceFlat || 0);
  // critMultFlat : bonus FLAT au multiplicateur final (« +1.2x », Tenacious Bond) — additif après
  // le scaling des mods, cf. emptyEffects.
  const critMult = (base.critMult || 1) * (1 + eff.critDamage) + (eff.critMultFlat || 0);
  const status = (base.status || 0) * (1 + eff.status) + (eff.statusFlat || 0);
  const fireRate = round2((melee ? base.speed : base.fireRate) * (1 + eff.fireRate) || 0);
  const multishot = melee ? 1 : round2((base.multishot || 1) * (1 + eff.multishot));
  // Coup moyen : linéaire même au-delà de 100 % de crit (les rangs orange/rouge prolongent la
  // droite), ×multishot pour les armes à distance (parité Overframe : le coup moyen agrège tous
  // les projectiles d'une pression de gâchette).
  const avgHit = total * (1 + critChance * (critMult - 1)) * multishot;
  const out = {
    kind: base.kind, damage, radial,
    total: round1(total),
    directTotal: round1(directTotal),
    radialTotal: radial ? round1(total - directTotal) : null,
    critChance: round1(critChance * 100),
    critMult: round1(critMult * 10) / 10,
    status: round1(status * 100),
    fireRate,
    avgHit: round1(avgHit),
    // Fiche d'identité NON moddable — aucun mod ne modifie la disposition d'un riven.
    dispositionTier: base.dispositionTier || null,
    riven: base.riven != null ? base.riven : null,
  };
  if (melee) {
    // La mêlée n'a ni chargeur ni multishot ; portée/combo sont FLAT. Slide/heavy suivent le
    // même multiplicateur global que le total (approximation : mêmes mods de dégâts/éléments).
    const ratio = totalBase ? total / totalBase : 1 + eff.dmg;
    out.range = round1((base.range || 0) + eff.meleeRange);
    out.combo = base.combo ? round1(base.combo + eff.comboDuration) : null;
    out.slide = base.slide ? round1(base.slide * ratio) : null;
    out.heavy = base.heavy ? round1(base.heavy * ratio) : null;
    out.burst = round1(avgHit * fireRate);
    // Gunblades (Redeemer/Sarpa/Vastilok/Stropha…) : mode alt-fire projectile, table de dégâts
    // ET status chance PROPRES (vérifié WFCD : status diffère du combo mêlée) mais crit/crit mult
    // PARTAGÉS avec le combo (identiques dans la donnée source) — mêmes mods de Dégâts/éléments
    // mêlée s'appliquent (c'est la même arme, cf. `directMult` réutilisé ; approximation sur les
    // scalants per-Status, comptés sur les types du combo seulement, cf. `typeCount` plus haut).
    if (base.ranged && base.ranged.dmg) {
      const rangedDamage = combineDamage(base.ranged.dmg, eff.elements, directMult, eff.phys);
      const rangedTotal = rangedDamage.reduce((a, r) => a + r.dmg, 0);
      const rangedStatus = (base.ranged.status || 0) * (1 + eff.status);
      // Multishot inné du tir (Redeemer Prime : 10 pellets — jamais dans WFCD, scrapé wiki à
      // l'enrich, cf. commentaire enrich-official.mjs) — mêmes mods de Multishot que les guns
      // s'appliquent dessus s'il y en a d'équipés (rare en pratique, formule symétrique guns).
      const rangedMultishot = round2((base.ranged.multishot || 1) * (1 + eff.multishot));
      const rangedAvgHit = rangedTotal * (1 + critChance * (critMult - 1)) * rangedMultishot;
      out.ranged = {
        damage: rangedDamage, total: round1(rangedTotal),
        status: round1(rangedStatus * 100),
        multishot: rangedMultishot,
        punchThrough: base.ranged.punchThrough || null,
        avgHit: round1(rangedAvgHit),
        dps: round1(rangedAvgHit * fireRate),
        falloff: base.ranged.falloff || null,
      };
    }
    // Glaives : mode Throw, direct + radiale (explosion au retour) — CONTRAIREMENT au gunblade,
    // crit/crit mult/status PROPRES au mode (pas partagés avec le combo, cf. enrich-official.mjs).
    // Mêmes mods de Dégâts/éléments/Crit/Statut mêlée s'appliquent (même arme) : `directMult`/
    // `radialMult`/`eff.critChance`/`eff.critDamage`/`eff.status` réutilisés, mais appliqués aux
    // bases PROPRES du Throw (approximation sur les scalants per-Status : types du combo seuls,
    // cf. `typeCount` plus haut — même limite que le gunblade).
    if (base.throw && base.throw.dmg) {
      // Volatile Rebound/Volatile Quick Return équipé (eff.volatileBounce) : explosion Bounce
      // remplace la Recall par défaut, base de dégâts et rayon PROPRES (cf. enrich-official.mjs).
      const useBounce = eff.volatileBounce && base.throw.radialBounce;
      const radialBase = useBounce ? base.throw.radialBounce : base.throw.radial;
      const radiusBase = useBounce ? base.throw.radiusBounce : base.throw.radius;
      const tRadialBase = radialBase && Object.keys(radialBase).length ? radialBase : null;
      const tDamage = combineDamage(base.throw.dmg, eff.elements, directMult, eff.phys);
      const tRadial = tRadialBase ? combineDamage(tRadialBase, eff.elements, radialMult, eff.phys) : null;
      const tDirectTotal = tDamage.reduce((a, r) => a + r.dmg, 0);
      const tTotal = tDirectTotal + (tRadial ? tRadial.reduce((a, r) => a + r.dmg, 0) : 0);
      const tCritChance = (base.throw.crit || 0) * (1 + eff.critChance);
      const tCritMult = (base.throw.critMult || 1) * (1 + eff.critDamage) + (eff.critMultFlat || 0);
      const tStatus = (base.throw.status || 0) * (1 + eff.status);
      const tAvgHit = tTotal * (1 + tCritChance * (tCritMult - 1));
      out.throw = {
        damage: tDamage, radial: tRadial,
        directTotal: round1(tDirectTotal),
        radialTotal: tRadial ? round1(tTotal - tDirectTotal) : null,
        total: round1(tTotal),
        critChance: round1(tCritChance * 100),
        critMult: round1(tCritMult * 10) / 10,
        status: round1(tStatus * 100),
        avgHit: round1(tAvgHit),
        dps: round1(tAvgHit * fireRate),
        radius: radiusBase ? round1(radiusBase + eff.throwRadius) : null,
      };
    }
    // Throw CHARGÉ (12/13 glaives, cf. enrich-official.mjs) : même construction que le Throw
    // normal ci-dessus (bases/crit/status PROPRES, sélection Bounce/Recall par `eff.volatileBounce`
    // — même mods glaive-exclusifs, comportement Bounce vs Recall identique tenu du chargé/non).
    if (base.throwCharged && base.throwCharged.dmg) {
      const useBounceC = eff.volatileBounce && base.throwCharged.radialBounce;
      const cRadialBase = useBounceC ? base.throwCharged.radialBounce : base.throwCharged.radial;
      const cRadiusBase = useBounceC ? base.throwCharged.radiusBounce : base.throwCharged.radius;
      const cRadialBaseObj = cRadialBase && Object.keys(cRadialBase).length ? cRadialBase : null;
      const cDamage = combineDamage(base.throwCharged.dmg, eff.elements, directMult, eff.phys);
      const cRadial = cRadialBaseObj ? combineDamage(cRadialBaseObj, eff.elements, radialMult, eff.phys) : null;
      const cDirectTotal = cDamage.reduce((a, r) => a + r.dmg, 0);
      const cTotal = cDirectTotal + (cRadial ? cRadial.reduce((a, r) => a + r.dmg, 0) : 0);
      const cCritChance = (base.throwCharged.crit || 0) * (1 + eff.critChance);
      const cCritMult = (base.throwCharged.critMult || 1) * (1 + eff.critDamage) + (eff.critMultFlat || 0);
      const cStatus = (base.throwCharged.status || 0) * (1 + eff.status);
      const cAvgHit = cTotal * (1 + cCritChance * (cCritMult - 1));
      out.throwCharged = {
        damage: cDamage, radial: cRadial,
        directTotal: round1(cDirectTotal),
        radialTotal: cRadial ? round1(cTotal - cDirectTotal) : null,
        total: round1(cTotal),
        critChance: round1(cCritChance * 100),
        critMult: round1(cCritMult * 10) / 10,
        status: round1(cStatus * 100),
        avgHit: round1(cAvgHit),
        dps: round1(cAvgHit * fireRate),
        radius: cRadiusBase ? round1(cRadiusBase + eff.throwRadius) : null,
      };
    }
  } else {
    const magazine = Math.round((base.magazine || 0) * (1 + eff.magazine));
    const reload = round2((base.reload || 0) / (1 + eff.reload));
    out.multishot = multishot;
    out.magazine = magazine;
    out.reload = reload;
    // Fiche d'identité de l'arme (non moddable — trigger/noise n'ont aucun mod qui les cible).
    out.trigger = base.trigger || null;
    out.noise = base.noise || null;
    // Accuracy MODDABLE (2026-09-05, cf. STAT_KEYS.ACCURACY) : Heavy Caliber/Magnum Force
    // (-55% Accuracy) et consorts scalent désormais la base, comme toute autre stat simple.
    out.accuracy = base.accuracy != null ? round1(base.accuracy * (1 + eff.accuracy)) : null;
    const burst = avgHit * fireRate; // multishot déjà dans avgHit
    out.burst = round1(burst);
    // DPS soutenu : vidage du chargeur + rechargement. Sans cadence/chargeur (rayon continu
    // exotique) on retombe sur le burst.
    const dumpTime = fireRate > 0 ? magazine / fireRate : 0;
    out.sustained = round1(dumpTime + reload > 0 ? burst * dumpTime / (dumpTime + reload) : burst);
    // Modes de tir secondaires GÉNÉRIQUES (Alt-Fire, Quick/Uncharged Shot, Lock-On, Cannon vs
    // Cluster Bomb…, cf. enrich-official.mjs `pickAltFireModes`) : même esprit `ranged`/`throw`
    // ci-dessus — mêmes mods de Dégâts/éléments/Crit/Statut de l'arme s'appliquent (même arme),
    // `directMult`/`radialMult`/`multishot`/`fireRate` réutilisés, mais crit/critMult/status base
    // PROPRES à chaque mode (vérifié : varient réellement, ex. Argonak Semi-Auto vs Full-Auto).
    if (base.altFire && base.altFire.length) {
      out.altFire = base.altFire.map((m) => {
        const mRadialBase = m.radial && Object.keys(m.radial).length ? m.radial : null;
        const mDamage = combineDamage(m.dmg, eff.elements, directMult, eff.phys);
        const mRadial = mRadialBase ? combineDamage(mRadialBase, eff.elements, radialMult, eff.phys) : null;
        const mDirectTotal = mDamage.reduce((a, r) => a + r.dmg, 0);
        const mTotal = mDirectTotal + (mRadial ? mRadial.reduce((a, r) => a + r.dmg, 0) : 0);
        const mCritChance = (m.crit || 0) * (1 + eff.critChance);
        const mCritMult = (m.critMult || 1) * (1 + eff.critDamage) + (eff.critMultFlat || 0);
        const mStatus = (m.status || 0) * (1 + eff.status);
        const mAvgHit = mTotal * (1 + mCritChance * (mCritMult - 1)) * multishot;
        return {
          name: m.name,
          damage: mDamage, radial: mRadial,
          directTotal: round1(mDirectTotal),
          radialTotal: mRadial ? round1(mTotal - mDirectTotal) : null,
          total: round1(mTotal),
          critChance: round1(mCritChance * 100),
          critMult: round1(mCritMult * 10) / 10,
          status: round1(mStatus * 100),
          avgHit: round1(mAvgHit),
          dps: round1(mAvgHit * fireRate),
          falloff: m.falloff || null,
        };
      });
    }
  }
  // Multiplicateurs de faction (Bane/Expel/…) : purement conditionnels à l'ennemi, JAMAIS dans le
  // total de base (parité écran arsenal en jeu) — exposés à part pour une ligne « vs <Faction> ».
  // Multiplicateur linéaire sur les dégâts → s'applique tel quel à avgHit/burst/sustained.
  const factionMult = {};
  for (const [f, b] of Object.entries(eff.faction || {})) if (b > 0) factionMult[f] = round2(1 + b);
  if (Object.keys(factionMult).length) out.faction = factionMult;
  return out;
}

// ---------- Rendu (chaînes HTML pures, AUCUN DOM — le câblage vit dans app.js) ----------
// Le readout d'arsenal : sections séparées par hairlines, valeur moddée ≠ base teintée (classe
// `up` or / `down` rouge — l'équivalent du bleu du jeu). Les largeurs de la barre de composition
// sont portées en data-pct et posées par wireBuildStats (app.js) en CSSOM (CSP : pas de style="").
const DMG_LABEL = {
  impact: 'Impact', puncture: 'Puncture', slash: 'Slash',
  heat: 'Heat', cold: 'Cold', electricity: 'Electricity', toxin: 'Toxin',
  blast: 'Blast', radiation: 'Radiation', gas: 'Gas', magnetic: 'Magnetic', viral: 'Viral', corrosive: 'Corrosive',
  void: 'Void', tau: 'Tau', true: 'True',
};
const bsNum = (v) => {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r) >= 1000 ? Math.round(r).toLocaleString('en-US') : String(r);
};
const bsPct = (v) => `${bsNum(v)}%`;

// Élément déclencheur d'un mod ability-gated : 2 tournures COLLÉES au verbe/adjectif — adjectif
// (« Cold Abilities have… ») ou verbe+objet (« abilities that deal Heat Damage », « abilities that
// inflict a Toxin status effect »). Pas l'élément de SORTIE (Archon Continuity applique aussi
// Corrosive après « also apply » — clause suivante, hors de la fenêtre du motif verbe+objet).
const GATE_ADJ = Object.fromEntries(STATUS_GENERIC_TYPES.map((s) => [s, new RegExp('\\b' + DMG_LABEL[s] + '\\s+Abilit', 'i')]));
const GATE_VERB = Object.fromEntries(STATUS_GENERIC_TYPES.map((s) => [s,
  new RegExp('abilit[a-z]*[^.<>]{0,30}?(?:deal|inflict)[a-z]*\\s+(?:a\\s+)?' + DMG_LABEL[s], 'i')]));
export function detectAbilityGateTrigger(text) {
  const desc = text ? String(text) : '';
  if (!desc) return null;
  const plain = desc.replace(/<[^>]+>/g, ' ');
  for (const s of STATUS_GENERIC_TYPES) {
    if (GATE_ADJ[s].test(plain) || GATE_VERB[s].test(plain)) return s;
  }
  return null;
}
const bsX = (v) => `${bsNum(v)}×`;
// Pastilles de palier riven (1-5, écho des pips de rareté du rack `.wfr`) — tier absent (0/null)
// → aucune pastille, juste la valeur numérique.
const rivenDots = (tier) => (tier ? `<span class="bstat-riven-dots" aria-hidden="true">${
  Array.from({ length: 5 }, (_, i) => `<i class="bstat-riven-dot${i < tier ? ' on' : ''}"></i>`).join('')
}</span>` : '');
// Une ligne du readout. `lower` : stat où MOINS = MIEUX (temps de rechargement) pour teinter juste.
// `scale` : ligne de sortie de dégât (Total/Average hit/DPS…) reponderée par la cible — porte
// `data-base` (valeur brute) pour que wireBuildStats recalcule `base×ratio` sans re-render.
function bsRow(label, val, baseVal, fmt = bsNum, lower = false, scale = false) {
  if (val == null) return '';
  const changed = baseVal != null && val !== baseVal;
  const cls = !changed ? '' : ((lower ? val < baseVal : val > baseVal) ? ' up' : ' down');
  const data = scale ? ` data-base="${val}"` : '';
  return `<div class="bstat-row${cls}"><span class="bstat-lab">${label}</span><span class="bstat-val"${data}>${fmt(val)}</span></div>`;
}
// Sérialise les lignes de dégât d'une attaque pour le recalcul de ratio côté client (types courts).
const dmgData = (rows) => ` data-dmg='${JSON.stringify((rows || []).map((r) => ({ t: r.type, d: r.dmg })))}'`;
// Lignes de dégâts par type : UN SEUL losange par ligne, dans la couleur du type RÉEL du coup —
// un combiné (Viral, Magnetic…) porte SON PROPRE losange (`--dmg-<type>`), pas les deux losanges
// de ses composants (bug corrigé 2026-08-29 : d'abord fusionné dans la BARRE seule, puis re-signalé
// sur capture — le libellé gardait 2 losanges de couleurs DIFFÉRENTES à côté d'une barre à 1
// couleur, lu comme « la couleur de Viral n'apparaît nulle part / il y a 2 couleurs au lieu d'1 » ;
// le jeu lui-même n'affiche qu'UNE icône par type de dégât combiné, jamais ses 2 composants côte à
// côte). `d.parts` reste porté par la donnée (utile ailleurs) mais n'influence plus le rendu ici.
function bsDamageSection(damage, total, baseTotal, label = 'Damage') {
  if (!damage || !damage.length || !total) return '';
  const rows = damage.map((d) =>
    `<div class="bstat-row bstat-dmg"><span class="bstat-lab"><i class="bstat-el el-${d.type}" aria-hidden="true"></i>${DMG_LABEL[d.type] || d.type}</span><span class="bstat-val">${bsNum(d.dmg)}</span></div>`
  ).join('');
  const bar = `<div class="bstat-bar" aria-hidden="true">${damage.map((d) =>
    `<i class="el-${d.type}" data-pct="${(d.dmg / total * 100).toFixed(2)}"></i>`
  ).join('')}</div>`;
  // La section « Dégâts » garde l'identité BRUTE de l'arme (composition + total par coup) : la
  // cible ne repondère que le bloc de sortie (Average hit / DPS), pas la fiche de composition —
  // sinon le total repondéré ne collerait plus à la somme des lignes affichées.
  return `<div class="bstat-sec">
    <div class="bstat-sechead"><span>${label}</span><span class="bstat-total${total > baseTotal ? ' up' : ''}">${bsNum(total)}</span></div>
    ${bar}<div class="bstat-grid">${rows}</div>
  </div>`;
}
// Échappement : les noms d'aptitudes viennent de WFCD (confiance) mais contiennent des « & »
// (Rest & Rage, Mend & Maim) — jamais injectés bruts dans innerHTML. `"` échappé aussi (2026-09-08,
// nécessaire dès qu'un texte échappé atterrit DANS un attribut entre guillemets, ex. `data-tip="…"`
// — un nom contenant un guillemet fermerait l'attribut prématurément) : même couverture que `esc()`
// de core.mjs, ce module reste volontairement sans dépendance (PUR) donc garde sa propre copie.
const bsEsc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Section « Ability status effects » (Warframe seulement) : un losange coloré par type de statut
// détecté (cf. abilityStatuses) + les aptitudes qui l'infligent. Vide → chaîne vide (pas de bloc).
// Ligne PARTAGÉE des 3 sections « … status … » (Ability/Weapon/Mod) : losange coloré + libellé,
// le récap des items qui l'appliquent passe en TOOLTIP STYLÉ au survol du losange (2026-09-08,
// demandé « je veux le tooltip de recap des items appliquant le status en question stylisé ») —
// avant, affiché en TEXTE BRUT à côté du libellé (`.bstat-abil-src`), pouvait s'étirer sur toute
// la largeur de la ligne dès que plusieurs sources contribuaient. `data-tip` (générique, `app.js`
// — délégué sur `document`, aucun câblage à ajouter ici, ce module reste PUR) rend le popover
// `.tip-pop` déjà utilisé pour les tuiles Helminth ; une source par ligne (`\n`, `.tip-pop` a déjà
// `white-space:pre-line`). Posé sur `.bstat-lab` ENTIER (losange + libellé texte), pas sur le seul
// losange (`.bstat-el` ne fait que 6×6px, une cible tactile/souris bien trop petite en isolation —
// même cible minimum déjà établie ailleurs sur le site) — l'icône reste `aria-hidden`, décorative.
// `tabindex="0"` (un `<span>` n'est jamais nativement focusable) : le popover répond aussi au
// clavier (`focusin`, cf. app.js), pas seulement à la souris.
function statusRowHTML(status, sources) {
  const tip = bsEsc(sources.join('\n'));
  return `<div class="bstat-row bstat-abil-row">
    <span class="bstat-lab has-tip" data-tip="${tip}" tabindex="0" aria-label="${DMG_LABEL[status] || status}, applied by: ${bsEsc(sources.join(', '))}">
      <i class="bstat-el el-${status}" aria-hidden="true"></i>${DMG_LABEL[status] || status}
    </span>
  </div>`;
}
// modSlots optionnel : injecte l'élément de SORTIE d'un mod ability-gated SATISFAIT (Archon
// Continuity : Toxin infligé par le kit → Corrosive rejoint la liste, source = le mod lui-même,
// pas une aptitude — c'est bien lui qui ajoute ce statut, l'aptitude ne fait que le débloquer).
function abilityStatusHTML(abilities, modSlots) {
  const list = mergeStatusLists(abilityStatuses(abilities), gatedOutputStatuses(modSlots, abilities));
  if (!list.length) return '';
  const rows = list.map(({ status, sources }) => statusRowHTML(status, sources)).join('');
  return `<div class="bstat-sec bstat-abil">
    <div class="bstat-sechead"><span>Ability status effects</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// Section « Archon shards » (Warframe seulement) : une ligne par shard serti, avec son bonus.
// Les lignes arrivent DÉJÀ résolues du côté app.js (label/valeur/couleur) — buildstats reste pur
// (aucun accès au catalogue SHARD_BONUSES). Couleur de pastille posée via CSSOM (data-xc → --xc,
// wireBuildStats), jamais en style inline (CSP). Vide → chaîne vide (pas de bloc).
export function shardSectionHTML(rows) {
  rows = rows || [];
  if (!rows.length) return '';
  const body = rows.map((r) => `<div class="bstat-row bstat-shard-row">
    <span class="bstat-lab"><i class="bstat-shard-dot${r.tau ? ' tau' : ''}" data-xc="${bsEsc(r.color || '#888')}" aria-hidden="true"></i>${bsEsc(r.label)}</span>
    <span class="bstat-val">${bsEsc(r.val || '')}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-shards">
    <div class="bstat-sechead"><span>Archon shards</span></div>
    <div class="bstat-grid">${body}</div>
  </div>`;
}
// Section « Riven — other stats » (arme seulement) : stats d'un riven équipé qu'AUCUNE formule
// du readout n'absorbe (Zoom, Ammo Maximum, Recoil…) — informationnel seul, jamais dans le calcul
// de DPS (rien à quoi les rattacher). Lignes déjà résolues côté app.js (rivenUnmodeledStats,
// riven-grade.mjs) — buildstats reste pur, ne connaît pas TAG_META. Vide → chaîne vide.
export function rivenExtraStatsHTML(rows) {
  rows = rows || [];
  if (!rows.length) return '';
  const body = rows.map((r) => `<div class="bstat-row bstat-riven-row${r.curse ? ' down' : ''}">
    <span class="bstat-lab">${bsEsc(r.label)}</span><span class="bstat-val">${bsEsc(r.val)}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-riven-extra">
    <div class="bstat-sechead"><span>Riven — other stats</span></div>
    <div class="bstat-grid">${body}</div>
  </div>`;
}
// Section « Other effects » (2026-09-05, audit exhaustif du catalogue mod/arcane réel) : clauses
// numériques RECONNUES (« +/-N(%|x|s)? Stat ») mais qui ne correspondent à AUCUN champ modélisé
// (cf. eff.unmodeled, applyLine) — mobilité (Parkour Velocity, Aim Glide Duration), gestion de
// munitions (Ammo Maximum, Recoil, Punch Through), procs liés à l'état de l'ennemi (Weak Point
// Damage, Damage on First Shot in Magazine), régénération de compagnon, résistances de statut…
// Jamais silencieusement perdues (même esprit que « Riven — other stats », mécanisme séparé/plus
// fin par tag — celui-ci est un filet GÉNÉRIQUE pour tout le reste, mods/arcanes/perks Incarnon
// compris, puisqu'ils passent tous par le même applyLine). Regroupées par (stat+unité+conditionnel)
// et SOMMÉES (2 mods donnant la même stat s'additionnent, comme en jeu — jamais 2 lignes séparées).
// Marqueur ◆ sur les entrées qui ne comptent QUE sous le toggle « Apply conditionals » (mêmes
// puce/esprit que le reste du panneau).
function otherEffectsHTML(unmodeled) {
  const rows = unmodeled || [];
  if (!rows.length) return '';
  const grouped = new Map();
  for (const r of rows) {
    const key = `${r.stat}|${r.unit}|${r.cond ? 1 : 0}`;
    if (!grouped.has(key)) grouped.set(key, { stat: r.stat, unit: r.unit, cond: r.cond, val: 0 });
    grouped.get(key).val += r.val;
  }
  const fmtVal = (v, unit) => {
    const sign = v >= 0 ? '+' : '';
    if (unit === '%') return `${sign}${round1(v)}%`;
    if (unit === 'x') return `${sign}${round2(v)}×`;
    if (unit === 's') return `${sign}${round1(v)}s`;
    return `${sign}${round2(v)}`;
  };
  const body = [...grouped.values()].map((g) => `<div class="bstat-row bstat-other-row">
    <span class="bstat-lab">${bsEsc(g.stat)}${g.cond ? ' <i class="bstat-cond-mark" data-tip="Only under Apply conditionals">◆</i>' : ''}</span>
    <span class="bstat-val">${fmtVal(g.val, g.unit)}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-other">
    <div class="bstat-sechead"><span>Other effects</span></div>
    <div class="bstat-grid">${body}</div>
  </div>`;
}
// Section « Active conditionals » (2026-09-05, demandé « je veux un encart dédié listant les
// conditionnels ayant un effet sur la page config ») : mods/arcanes équipés sur CET objet dont
// l'effet dépend du toggle « Apply conditionals » (`buildStatsPanelHTML`, via `modHasConditionals`)
// + sources EXTERNES (cross-slot loadout/siphon compagnon/perks Incarnon, cf. `crossSources`).
// Texte COMPLET du mod (pas un extrait de sa seule clause conditionnelle — séparer proprement
// demanderait de dupliquer le découpage en blocs d'applyLine, risque de désynchronisation ; le
// texte entier reste honnête). Rendu UNIQUEMENT dans le panneau conditionnel (activeConditionals
// n'est jamais passé au panneau cond=0, cf. buildStatsPanelHTML).
function activeConditionalsHTML(list) {
  if (!list || !list.length) return '';
  const rows = list.map((c) => `<div class="bstat-row bstat-condlist-row">
    <span class="bstat-lab">${bsEsc(c.label)}</span>
    <span class="bstat-val bstat-condlist-text">${bsEsc(c.text).replace(/\n/g, '<br>')}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-condlist">
    <div class="bstat-sechead"><span>Active conditionals</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// ---------- Passif(s) d'arme (2026-09-05, cf. src/weapon-passives.mjs) ----------
// Un tag de puce wiki décrit-il un trait TOUJOURS actif (compte dans le panneau de BASE) ou un
// trait déclenché par une action du joueur (compte SEULEMENT sous « Apply conditionals ») ? Seule
// « Always Active » et les qualificatifs de VARIANTE (« Base/Prime/Vandal/Wraith/… Specific » —
// décrivent CETTE arme précise, pas une condition de jeu) sont permanents ; un tag composé
// (« Base Specific / Reload ») reste conditionnel dès qu'UN de ses membres nomme un vrai
// déclencheur (ici « Reload »), jamais traité comme permanent sous prétexte qu'un des 2 l'est.
function isUnconditionalPassiveTag(tag) {
  return tag.split(/\s*\/\s*/).every((t) => t === 'Always Active' || /\bSpecific$/i.test(t.trim()));
}
// `base.weaponPassive` ([{tag,text}]) → contributeurs pour `buildStatsPanelHTML` (même pipeline que
// les mods/arcanes, cf. STAT_KEYS/applyLine). Un trait « Always Active »/« […] Specific » devient
// une ligne LOCALE nue (comptée dans le panneau de base ET conditionnel, comme un mod inconditionnel
// équipé) ; tout autre trait est préfixé d'un en-tête synthétique « On <Tag>: » pour profiter du
// MÊME découpage en blocs conditionnels qu'un « On Kill: » de mod réel — aucune nouvelle mécanique
// de condition (headshot/visée/synergie de Warframe…) n'est inventée ici, le texte est simplement
// rejoué par le moteur générique déjà vérifié. `isPassive`/`tag`/`rawText` : métadonnée pour
// l'étiquette d'« Active conditionals » (le texte AFFICHÉ y est le texte ORIGINAL, jamais l'en-tête
// synthétique ajouté pour le parsing).
function weaponPassiveContributors(list) {
  if (!list || !list.length) return [];
  return list.map((p) => ({
    mod: null,
    isPassive: true,
    tag: p.tag,
    rawText: p.text,
    text: isUnconditionalPassiveTag(p.tag) ? p.text : `On ${p.tag}:\n${p.text}`,
  }));
}
// Section « Weapon passive » : TOUJOURS affichée (tag + texte intégral), que le moteur ait réussi
// à en extraire un nombre ou non — synergie de Warframe/mobilité/comportements d'alt-fire ne
// produisent souvent RIEN de calculable, mais restent une info réelle du jeu, jamais cachée. Rendu
// dans LES DEUX panneaux (base et conditionnel, cf. bstatPanel) — contrairement à « Active
// conditionals », c'est une fiche d'identité de l'arme, pas une conséquence du toggle.
function weaponPassiveHTML(list) {
  if (!list || !list.length) return '';
  const rows = list.map((p) => `<div class="bstat-row bstat-condlist-row">
    <span class="bstat-lab">${bsEsc(p.tag)}</span>
    <span class="bstat-val bstat-condlist-text">${bsEsc(p.text)}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-condlist bstat-passive">
    <div class="bstat-sechead"><span>Weapon passive</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// `base.warframePassive` ([{tag,text,unconditional}] — cf. src/warframe-passives.mjs) → mêmes
// contributeurs que `weaponPassiveContributors`, sur une frame plutôt qu'une arme. Différence
// structurelle avec les armes : `unconditional` est déjà porté par la DONNÉE (un bloc SANS tabber
// est toujours actif en jeu, un onglet de tabber décrit une variante/état inconnue de l'app), pas
// déduit d'un nom de balise — pas de `isUnconditionalPassiveTag` équivalent nécessaire ici.
function warframePassiveContributors(list) {
  if (!list || !list.length) return [];
  return list.map((p) => ({
    mod: null,
    isPassive: true,
    passiveKind: 'warframe',
    tag: p.tag,
    rawText: p.text,
    text: p.unconditional ? p.text : `On ${p.tag}:\n${p.text}`,
  }));
}
// Section « Warframe passive » — même gabarit/logique que « Weapon passive » (TOUJOURS affichée,
// texte intégral, que le moteur en tire un nombre ou non).
function warframePassiveHTML(list) {
  if (!list || !list.length) return '';
  const rows = list.map((p) => `<div class="bstat-row bstat-condlist-row">
    <span class="bstat-lab">${bsEsc(p.tag)}</span>
    <span class="bstat-val bstat-condlist-text">${bsEsc(p.text)}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-condlist bstat-passive">
    <div class="bstat-sechead"><span>Warframe passive</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// Section « Weapon status buffs » : aptitudes du kit qui imbibent tes ARMES d'un statut/élément
// (cf. weaponStatusBuffs — sous-ensemble ciblé, ex. Toxic Lash, Electric Shield). Même gabarit que
// « Ability status effects ». Vide → chaîne vide.
function weaponBuffHTML(abilities, modSlots) {
  const list = mergeStatusLists(weaponStatusBuffs(abilities), modWeaponBuffs(modSlots));
  if (!list.length) return '';
  const rows = list.map(({ status, sources }) => statusRowHTML(status, sources)).join('');
  return `<div class="bstat-sec bstat-abil">
    <div class="bstat-sechead"><span>Weapon status buffs</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// Section « Mod status effects » (compagnons seulement) : un losange coloré par type de statut
// infligé par un précepte/mod de bête équipé (cf. modStatuses) + les mods qui l'infligent. Même
// gabarit que « Ability status effects ». Vide → chaîne vide.
function modStatusHTML(modSlots) {
  const list = modStatuses(modSlots);
  if (!list.length) return '';
  const rows = list.map(({ status, sources }) => statusRowHTML(status, sources)).join('');
  return `<div class="bstat-sec bstat-abil">
    <div class="bstat-sechead"><span>Mod status effects</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// Section « Ability-gated mods » (Warframe seulement, cf. gatedMods) : ✓ vert + aptitude source si
// le déclencheur requis est fourni par le kit, ⚠ ambre « needs X ability » sinon (ligne estompée,
// mod inerte). Répond « ai-je de quoi faire fonctionner ce mod ».
function gatedModHTML(modSlots, abilities) {
  const list = gatedMods(modSlots, abilities);
  if (!list.length) return '';
  const rows = list.map((g) => `<div class="bstat-row bstat-gate-row${g.ok ? ' ok' : ' unmet'}">
    <span class="bstat-lab"><i class="bstat-gate-ic" aria-hidden="true">${g.ok ? '✓' : '⚠'}</i>${bsEsc(g.name)}</span>
    <span class="bstat-val bstat-abil-src">${g.ok ? g.sources.map(bsEsc).join(', ') : `needs ${DMG_LABEL[g.trigger]} ability`}</span>
  </div>`).join('');
  return `<div class="bstat-sec bstat-abil bstat-gated">
    <div class="bstat-sechead"><span>Ability-gated mods</span></div>
    <div class="bstat-grid">${rows}</div>
  </div>`;
}
// Un readout complet pour UN jeu d'effets. `cond` marque le panneau (0 = inconditionnel,
// 1 = conditionnels appliqués) — le duo est bascule par classe CSS, cf. buildStatsPanelHTML.
function bstatPanel(base, eff, cond, kuvaBonus, abilities, shardRows, modSlots, rivenRows, activeConditionals = []) {
  const zero = emptyEffects();
  // Compagnon (Kubrow/Kavat/Predasite/Vulpaphyla/Sentinelle, `kind:'companion'` — 2026-08-31,
  // demandé « même système de stats que pour les kubrows ») : réutilise `computeFrameStats` TEL
  // QUEL pour Health/Shield/Armor/EHP (formule EHP/armure du jeu, pas propre aux Warframes — armor/
  // (armor+300) est une constante GLOBALE, vérifiée applicable à toute entité avec de l'armure) mais
  // un panneau TRIMMÉ : ni Energy (aucun compagnon n'a de pool d'énergie), ni Sprint (donnée
  // absente/non vérifiée chez WFCD pour un compagnon), ni Duration/Efficiency/Range/Strength
  // (modificateurs d'APTITUDE — un compagnon ne lance pas d'aptitude active à la Warframe, ses
  // précepts sont des procs passifs) — un readout honnête n'affiche que ce qui est réellement
  // modélisé/vérifié pour cette catégorie d'objet. `abilityStatusHTML`/`weaponBuffHTML`/
  // `gatedModHTML` (déclenchés par `item.abilities`, toujours vide pour un compagnon) sautés aussi.
  if (base.kind === 'companion') {
    const s = computeFrameStats(base, eff);
    const s0 = computeFrameStats(base, zero);
    return `<div class="bstat" data-kind="companion" data-cond="${cond}">
      <div class="bstat-sec bstat-grid">
        ${bsRow('Health', s.health, s0.health)}
        ${bsRow('Shield', s.shield, s0.shield)}
        ${bsRow('Armor', s.armor, s0.armor)}
      </div>
      <div class="bstat-sec bstat-out bstat-grid">
        ${bsRow('Damage reduction', s.dr, s0.dr, bsPct)}
        ${bsRow('Effective HP', s.ehp, s0.ehp)}
      </div>
      ${shardSectionHTML(shardRows)}
      ${modStatusHTML(modSlots)}
      ${otherEffectsHTML(eff.unmodeled)}
      ${activeConditionalsHTML(activeConditionals)}
    </div>`;
  }
  if (base.kind === 'frame') {
    const s = computeFrameStats(base, eff);
    const s0 = computeFrameStats(base, zero);
    return `<div class="bstat" data-kind="frame" data-cond="${cond}">
      <div class="bstat-sec bstat-grid">
        ${bsRow('Health', s.health, s0.health)}
        ${bsRow('Shield', s.shield, s0.shield)}
        ${bsRow('Energy', s.energy, s0.energy)}
        ${bsRow('Armor', s.armor, s0.armor)}
        ${bsRow('Sprint speed', s.sprint, s0.sprint)}
      </div>
      <div class="bstat-sec bstat-grid">
        ${bsRow('Duration', s.duration, 100, bsPct)}
        ${bsRow('Efficiency', s.efficiency, 100, bsPct)}
        ${bsRow('Range', s.range, 100, bsPct)}
        ${bsRow('Strength', s.strength, 100, bsPct)}
      </div>
      <div class="bstat-sec bstat-out bstat-grid">
        ${bsRow('Damage reduction', s.dr, s0.dr, bsPct)}
        ${bsRow('Effective HP', s.ehp, s0.ehp)}
      </div>
      ${shardSectionHTML(shardRows)}
      ${abilityStatusHTML(abilities, modSlots)}
      ${weaponBuffHTML(abilities, modSlots)}
      ${modStatusHTML(modSlots)}
      ${gatedModHTML(modSlots, abilities)}
      ${warframePassiveHTML(base.warframePassive)}
      ${otherEffectsHTML(eff.unmodeled)}
      ${activeConditionalsHTML(activeConditionals)}
    </div>`;
  }
  // kuvaBonus appliqué aux DEUX (s ET s0) : c'est une propriété de l'arme, pas d'un mod — le
  // delta de couleur (or/rouge) doit rester réservé aux effets des mods équipés.
  const s = computeWeaponStats(base, eff, kuvaBonus);
  const s0 = computeWeaponStats(base, zero, kuvaBonus);
  const melee = base.kind === 'melee';
  // data-faction = multiplicateurs Bane par faction (ex. {"Grineer":1.3}) : wireBuildTarget les
  // plie dans le DPS effectif quand la cible = cette faction (et masque la section « vs F »
  // redondante), sinon les sections restent affichées pour les AUTRES factions.
  const factionData = s.faction ? ` data-faction='${JSON.stringify(s.faction)}'` : '';
  return `<div class="bstat" data-kind="${base.kind}" data-cond="${cond}"${factionData}>
    ${s.radial
      ? `${bsDamageSection(s.damage, s.directTotal, s0.directTotal, 'Projectile')}${bsDamageSection(s.radial, s.radialTotal, s0.radialTotal, 'Radial attack')}`
      : bsDamageSection(s.damage, s.total, s0.total)}
    <div class="bstat-sec bstat-grid">
      ${bsRow('Critical chance', s.critChance, s0.critChance, bsPct)}
      ${bsRow('Critical damage', s.critMult, s0.critMult, bsX)}
      ${bsRow('Status chance', s.status, s0.status, bsPct)}
      ${base.noSpeed ? '' : bsRow(melee ? 'Attack speed' : 'Fire rate', s.fireRate, s0.fireRate)}
      ${melee ? (base.noSpeed ? '' : bsRow('Range', s.range, s0.range, (v) => `${bsNum(v)} m`)) : `
        ${bsRow('Multishot', s.multishot, s0.multishot)}
        ${bsRow('Magazine', s.magazine, s0.magazine)}
        ${bsRow('Reload', s.reload, s0.reload, (v) => `${bsNum(v)} s`, true)}
        ${bsRow('Trigger', s.trigger, null, (v) => v)}
        ${bsRow('Noise', s.noise, null, (v) => v)}
        ${bsRow('Accuracy', s.accuracy, s0.accuracy)}`}
      ${melee && s.combo != null ? bsRow('Combo duration', s.combo, s0.combo, (v) => `${bsNum(v)} s`) : ''}
      ${s.riven != null ? bsRow('Riven disposition', s.riven, null, (v) => `${round2(v)}${rivenDots(s.dispositionTier)}`) : ''}
    </div>
    <div class="bstat-sec bstat-out bstat-grid"${dmgData(s.radial ? s.damage.concat(s.radial) : s.damage)}>
      ${s.radial ? bsRow('Total damage', round1(s.total * s.multishot), round1(s0.total * s0.multishot), bsNum, false, true) : ''}
      ${bsRow('Average hit', s.avgHit, s0.avgHit, bsNum, false, true)}
      ${melee ? `${bsRow('Slide attack', s.slide, s0.slide, bsNum, false, true)}${bsRow('Heavy attack', s.heavy, s0.heavy, bsNum, false, true)}` : ''}
      ${base.noSpeed ? '' : bsRow(melee ? 'DPS' : 'Burst DPS', s.burst, s0.burst, bsNum, false, true)}
      ${melee || base.noSpeed ? '' : bsRow('Sustained DPS', s.sustained, s0.sustained, bsNum, false, true)}
    </div>
    ${rivenExtraStatsHTML(rivenRows)}
    ${s.faction ? Object.entries(s.faction).map(([f, m]) => `
    <div class="bstat-sec bstat-grid bstat-faction" data-faction-name="${f}">
      <div class="bstat-row bstat-faction-head"><span class="bstat-lab">vs ${f}</span><span class="bstat-val">${m}×</span></div>
      ${bsRow('Average hit', round1(s.avgHit * m), s.avgHit)}
      ${base.noSpeed ? '' : bsRow(melee ? 'DPS' : 'Burst DPS', round1(s.burst * m), s.burst)}
      ${melee || base.noSpeed ? '' : bsRow('Sustained DPS', round1(s.sustained * m), s.sustained)}
    </div>`).join('') : ''}
    ${s.ranged ? `
    ${bsDamageSection(s.ranged.damage, s.ranged.total, s0.ranged.total, 'Projectile')}
    <div class="bstat-sec bstat-grid">
      ${s.ranged.multishot > 1 || s0.ranged.multishot > 1 ? bsRow('Multishot', s.ranged.multishot, s0.ranged.multishot) : ''}
      ${s.ranged.punchThrough ? bsRow('Punch through', s.ranged.punchThrough, null, (v) => `${bsNum(v)} m`) : ''}
      ${bsRow('Status chance', s.ranged.status, s0.ranged.status, bsPct)}
      ${s.ranged.falloff ? bsRow('Falloff', `${bsNum(s.ranged.falloff.start)}m – ${bsNum(s.ranged.falloff.end)}m`, null, (v) => v) : ''}
    </div>
    <div class="bstat-sec bstat-out bstat-grid"${dmgData(s.ranged.damage)}>
      ${s.ranged.multishot > 1 ? bsRow('Total damage', round1(s.ranged.total * s.ranged.multishot), round1(s0.ranged.total * s0.ranged.multishot), bsNum, false, true) : ''}
      ${bsRow('Average hit', s.ranged.avgHit, s0.ranged.avgHit, bsNum, false, true)}
      ${bsRow('DPS', s.ranged.dps, s0.ranged.dps, bsNum, false, true)}
    </div>` : ''}
    ${s.throw ? `
    ${s.throw.radial
      ? `${bsDamageSection(s.throw.damage, s.throw.directTotal, s0.throw.directTotal, 'Throw')}${bsDamageSection(s.throw.radial, s.throw.radialTotal, s0.throw.radialTotal, 'Radial attack')}`
      : bsDamageSection(s.throw.damage, s.throw.total, s0.throw.total, 'Throw')}
    <div class="bstat-sec bstat-grid">
      ${bsRow('Critical chance', s.throw.critChance, s0.throw.critChance, bsPct)}
      ${bsRow('Critical damage', s.throw.critMult, s0.throw.critMult, bsX)}
      ${bsRow('Status chance', s.throw.status, s0.throw.status, bsPct)}
      ${s.throw.radius ? bsRow('Range', `${bsNum(s.throw.radius)}m`, null, (v) => v) : ''}
    </div>
    <div class="bstat-sec bstat-out bstat-grid"${dmgData(s.throw.radial ? s.throw.damage.concat(s.throw.radial) : s.throw.damage)}>
      ${s.throw.radial ? bsRow('Total damage', s.throw.total, s0.throw.total, bsNum, false, true) : ''}
      ${bsRow('Average hit', s.throw.avgHit, s0.throw.avgHit, bsNum, false, true)}
      ${bsRow('DPS', s.throw.dps, s0.throw.dps, bsNum, false, true)}
    </div>` : ''}
    ${s.throwCharged ? `
    ${s.throwCharged.radial
      ? `${bsDamageSection(s.throwCharged.damage, s.throwCharged.directTotal, s0.throwCharged.directTotal, 'Charged Throw')}${bsDamageSection(s.throwCharged.radial, s.throwCharged.radialTotal, s0.throwCharged.radialTotal, 'Radial attack')}`
      : bsDamageSection(s.throwCharged.damage, s.throwCharged.total, s0.throwCharged.total, 'Charged Throw')}
    <div class="bstat-sec bstat-grid">
      ${bsRow('Critical chance', s.throwCharged.critChance, s0.throwCharged.critChance, bsPct)}
      ${bsRow('Critical damage', s.throwCharged.critMult, s0.throwCharged.critMult, bsX)}
      ${bsRow('Status chance', s.throwCharged.status, s0.throwCharged.status, bsPct)}
      ${s.throwCharged.radius ? bsRow('Range', `${bsNum(s.throwCharged.radius)}m`, null, (v) => v) : ''}
    </div>
    <div class="bstat-sec bstat-out bstat-grid"${dmgData(s.throwCharged.radial ? s.throwCharged.damage.concat(s.throwCharged.radial) : s.throwCharged.damage)}>
      ${s.throwCharged.radial ? bsRow('Total damage', s.throwCharged.total, s0.throwCharged.total, bsNum, false, true) : ''}
      ${bsRow('Average hit', s.throwCharged.avgHit, s0.throwCharged.avgHit, bsNum, false, true)}
      ${bsRow('DPS', s.throwCharged.dps, s0.throwCharged.dps, bsNum, false, true)}
    </div>` : ''}
    ${s.altFire ? s.altFire.map((m, i) => {
      const m0 = s0.altFire[i];
      return `
    ${m.radial
      ? `${bsDamageSection(m.damage, m.directTotal, m0.directTotal, m.name)}${bsDamageSection(m.radial, m.radialTotal, m0.radialTotal, 'Radial attack')}`
      : bsDamageSection(m.damage, m.total, m0.total, m.name)}
    <div class="bstat-sec bstat-grid">
      ${bsRow('Critical chance', m.critChance, m0.critChance, bsPct)}
      ${bsRow('Critical damage', m.critMult, m0.critMult, bsX)}
      ${bsRow('Status chance', m.status, m0.status, bsPct)}
      ${m.falloff ? bsRow('Falloff', `${bsNum(m.falloff.start)}m – ${bsNum(m.falloff.end)}m`, null, (v) => v) : ''}
    </div>
    <div class="bstat-sec bstat-out bstat-grid"${dmgData(m.radial ? m.damage.concat(m.radial) : m.damage)}>
      ${m.radial ? bsRow('Total damage', round1(m.total * s.multishot), round1(m0.total * s0.multishot), bsNum, false, true) : ''}
      ${bsRow('Average hit', m.avgHit, m0.avgHit, bsNum, false, true)}
      ${bsRow('DPS', m.dps, m0.dps, bsNum, false, true)}
    </div>`;
    }).join('') : ''}
    ${weaponPassiveHTML(base.weaponPassive)}
    ${otherEffectsHTML(eff.unmodeled)}
    ${activeConditionalsHTML(activeConditionals)}
  </div>`;
}
// Sélecteur de cible (faction + couche de défense), rendu au-dessus du readout — armes seulement
// (les frames n'ont pas de dégâts à repondérer). Valeur « Any » vide par défaut ; wireBuildStats
// (app.js) restaure l'état global (localStorage) et applique la reponderation par pur DOM.
export function targetSelectorHTML(base) {
  if (!base || base.kind === 'frame' || base.kind === 'companion') return '';
  const opt = (v) => `<option value="${v}">${v || 'Any faction'}</option>`;
  const optL = (v) => `<option value="${v}">${v || 'Auto layer'}</option>`;
  return `<div class="bstat-target" data-tip="Adapt DPS to enemy faction weaknesses/resistances (post-Update 36)">
    <span class="bstat-target-lab">vs</span>
    <select class="bstat-target-faction" aria-label="Enemy faction">${['', ...FACTIONS].map(opt).join('')}</select>
    <select class="bstat-target-layer" aria-label="Defense layer">${['', ...DEFENSE_LAYERS].map(optL).join('')}</select>
  </div>`;
}
// ---------- Bonus de SET de mods (Vigilante, Augur, Umbra…) ----------
// `mod.set_uid`/`set_name`/`set_count`/`set_bonus` (JSON, un texte par palier WFCD, index 0 = 1
// pièce) sont déjà résolus sur chaque slot équipé (resolveModLoadout, server.mjs) mais n'étaient
// jusqu'ici QU'un badge ◆ + tooltip (core.mjs) — jamais pliés dans le calcul de stats, pour AUCUN
// set (bug signalé sur Umbra, généralisé à tous : « les mods umbra appliquent pas les bonus de
// set », demande explicite de généraliser). Comptage par set_uid = même décompte que le badge.
// Palier actif = nb de mods équipés de CE set (borné à set_count, jamais en dessous de 2 pièces —
// aucun set du jeu n'a de bonus à 1 pièce), texte = set_bonus[palier-1].
// Généralisé en FOLD GÉNÉRIQUE du texte de palier via le même parseModEffects que les mods : la
// quasi-totalité des 20 sets (Hawk/Amar/Mecha/Boreal/Gladiator…) ont un texte de PROSE sans
// motif "+X% Stat" reconnu (téléportation, spawn de ver, chance conditionnelle…) → ne produit
// RIEN (statu quo honnête, pas une fausse promesse de modéliser leurs 20 mécaniques propres).
// Umbra est l'EXCEPTION : son texte WFCD (« Enhance mods in this set. ») n'est pas un texte de
// stat à parser, c'est un MULTIPLICATEUR sur la valeur PROPRE de chaque mod Umbral déjà équipé —
// géré À PART ci-dessous (cf. UMBRA_SET_MULT), jamais par ce fold générique.
const UMBRA_SET_NAME = 'Umbra';
// Vérifié wiki.warframe.com/w/Umbral_Set : « increases the effects of Umbral Vitality and Umbral
// Fiber by 30%[2 pièces]/80%[3], and Umbral Intensify by 25%/75% » — taux PROPRE à chaque mod
// (Intensify diverge des 2 autres), donc par NOM et pas déductible du seul set_uid/set_count.
const UMBRA_SET_MULT = { 'Umbral Fiber': [0.30, 0.80], 'Umbral Vitality': [0.30, 0.80], 'Umbral Intensify': [0.25, 0.75] };
// Multiplie TOUS les champs numériques d'un effet déjà parsé par `factor` (mod Umbral : un seul
// champ non nul en pratique — armor/health/strength selon le mod — les autres restent à 0×factor).
function scaleEffect(eff, factor) {
  const out = { ...eff };
  for (const k of Object.keys(out)) {
    if (k === 'elements') out.elements = eff.elements.map((e) => ({ ...e, v: e.v * factor }));
    else if (k === 'phys') { out.phys = {}; for (const p of Object.keys(eff.phys)) out.phys[p] = eff.phys[p] * factor; }
    else if (k === 'faction') { out.faction = {}; for (const f of Object.keys(eff.faction)) out.faction[f] = eff.faction[f] * factor; }
    // `unmodeled` : texte descriptif, pas un multiplicateur numérique — `eff[k]*factor` sur un
    // tableau produirait `NaN` (bug réel évité en l'écrivant). Copié tel quel (Umbral n'affecte
    // que le multiplicateur du mod qui le porte, jamais le texte d'un effet non modélisé).
    else if (k === 'unmodeled') out.unmodeled = eff.unmodeled;
    else out[k] = eff[k] * factor;
  }
  return out;
}
// `contributors` = [{mod, text}] (mod=null pour une arcane — jamais de set). Renvoie la liste des
// effets parsés PAR CONTRIBUTEUR (Umbral scalé individuellement) + les textes de palier des
// AUTRES sets (génériques, ajoutés en PLUS comme un texte de mod de plus).
function setAwareEffects(contributors, conditionals, equippedFrameName = null) {
  const setCounts = new Map();
  for (const { mod } of contributors) if (mod && mod.set_uid) setCounts.set(mod.set_uid, (setCounts.get(mod.set_uid) || 0) + 1);
  const seenSets = new Set();
  const list = [];
  for (const { mod, text, isPassive } of contributors) {
    // `skipUnmodeled` sur un riven OU un passif d'arme (cf. parseModEffects) : leurs stats non
    // absorbées ont déjà leur PROPRE section (« Riven — other stats »/« Weapon passive ») — sans ce
    // flag, le même texte alimenterait AUSSI « Other effects », affichant deux fois la même info
    // (bug réel corrigé 2026-09-05, trouvé une 1ʳᵉ fois sur les rivens puis reproduit à l'identique
    // en ajoutant les passifs d'arme — même classe de bug, même correctif).
    // `equippedFrameName` (2026-09-06) : SEULE utile ici pour la Warframe Synergy d'un passif
    // d'arme (« wielded by X », cf. parseWieldedByFrames) — sans effet sur un mod/une arcane
    // classique (aucun n'a ce tournure), transmis uniformément par simplicité.
    let e = parseModEffects(text, conditionals, { skipUnmodeled: !!(mod && mod.isRiven) || !!isPassive, equippedFrameName });
    if (mod && mod.set_name === UMBRA_SET_NAME && UMBRA_SET_MULT[mod.name]) {
      const count = setCounts.get(mod.set_uid) || 0;
      const mult = count >= 3 ? UMBRA_SET_MULT[mod.name][1] : count === 2 ? UMBRA_SET_MULT[mod.name][0] : 0;
      if (mult) e = scaleEffect(e, 1 + mult);
    }
    list.push(e);
    if (mod && mod.set_uid && mod.set_name !== UMBRA_SET_NAME && !seenSets.has(mod.set_uid)) {
      seenSets.add(mod.set_uid);
      const count = setCounts.get(mod.set_uid) || 0;
      if (count >= 2 && Array.isArray(mod.set_bonus) && mod.set_bonus.length) {
        const tier = Math.min(count, mod.set_count || mod.set_bonus.length) - 1;
        if (mod.set_bonus[tier]) list.push(parseModEffects(mod.set_bonus[tier], conditionals));
      }
    }
  }
  return list;
}
// `crossEff` (optionnel) : effet AGRÉGÉ des mods/arcanes des AUTRES slots du loadout qui ciblent
// cette arme (calculé par l'appelant via parseModEffects(..,{crossClass}) — cf. loadout recap).
// Fold UNIQUEMENT dans le panneau conditionnel (le panneau de base = l'arme SEULE, façon écran
// d'arsenal) ; force l'apparition du duo même si l'arme n'a pas de conditionnel propre.
// `shardEff` (optionnel, frame seule) : effet structuré des Archon Shards sertis (strength/
// duration/healthFlat/shieldFlat/armorFlat/energyFlat — cf. app.js shardStatEffects), DÉJÀ résolu
// par l'appelant (buildstats.mjs reste PUR, ne connaît pas la table SHARD_BONUSES) — comme
// kuvaBonus, propriété de l'OBJET, pas d'un mod : foldé dans les DEUX côtés du duo conditionnel
// (jamais de coloration or/rouge dessus). Bug corrigé : les shards n'étaient comptés dans AUCUNE
// stat avant (listés en lecture seule dans la section « Archon shards » seulement).
// `crossSources` (2026-09-05, demandé « encart dédié listant les conditionnels ayant un effet ») :
// [{label, text}] fourni par l'appelant pour décrire la PROVENANCE de `crossEff` (quel slot/mod/
// perk du loadout) — buildstats.mjs reste PUR, il ne sait pas d'où vient `crossEff`, seul
// l'appelant (loCrossEff/loCompanionSiphonEff/incarnonEffFromChoice, app.js) le sait.
// `equippedFrameName` (2026-09-06, demandé « fais que ça marche… conditionnel ou non sur un item
// ou un autre du loadout ») : nom (base_name) de la Warframe RÉELLEMENT équipée dans CE loadout,
// fourni par `loRecapHTML` (app.js) pour les rangées ARME seulement — seul cas d'usage actuel :
// résoudre la Warframe Synergy d'un passif d'arme (« wielded by X », cf. parseWieldedByFrames/
// frameNameMatches). `null` en dehors d'un loadout (build creator single-item, vue publique d'un
// item seul) : la synergie reste alors honnêtement invisible, faute de savoir quelle frame
// accompagne l'arme.
export function buildStatsPanelHTML(base, modSlots, arcaneSlots = [], kuvaBonus = null, abilities = null, shardRows = [], crossEff = null, shardEff = null, rivenRows = [], crossSources = [], equippedFrameName = null) {
  if (!base || !base.kind) return '';
  // Effets cumulés des mods équipés, DANS L'ORDRE des slots (l'ordre pilote la combinaison
  // élémentaire — les racks sont déjà en ordre aura,exilus,s1..s8, l'ordre de lecture en jeu).
  // Arcanes ajoutées EN DERNIER (même parseur : `arcane.description` est le même format WFCD
  // « effet au rang max » que `mod.max_stats », cf. enrich-official.mjs) — un weapon n'a qu'1-2
  // slots, jamais d'élément, l'ordre relatif aux mods n'a donc pas d'incidence sur la combinaison.
  // Effet lu AU RANG ÉQUIPÉ de chaque mod (`modEffectText`) : le rang est éditable (chip « R<n> »),
  // le readout doit suivre — un Serration rang 5/10 compte +90%, pas +165%.
  // Passif(s) d'arme (2026-09-05, `base.weaponPassive` — cf. src/weapon-passives.mjs) : traité
  // comme un contributeur DE PLUS (mod=null, comme une arcane), pas un mécanisme à part — réutilise
  // TOUT le pipeline (STAT_KEYS, block-splitting conditionnel, « Active conditionals ») sans
  // dupliquer de logique. `isPassive`/`tag` en métadonnée pour l'étiquette d'« Active conditionals ».
  const contributors = modSlots.filter((s) => s.mod).map((s) => ({ mod: s.mod, text: modEffectText(s.mod, s.rank) }))
    .concat(arcaneSlots.filter((s) => s.arcane).map((s) => ({ mod: null, text: s.arcane.description })))
    .concat(weaponPassiveContributors(base.weaponPassive))
    .concat(warframePassiveContributors(base.warframePassive))
    .filter((c) => c.text);
  const texts = contributors.map((c) => c.text);
  let eff = sumEffects(setAwareEffects(contributors, false, equippedFrameName));
  if (shardEff) eff = sumEffects([eff, shardEff]);
  const sel = targetSelectorHTML(base);
  const hasCross = crossEff && !effIsEmpty(crossEff);
  // Liste des CONDITIONNELS ACTIFS (2026-09-05) : mods/arcanes/passifs ÉQUIPÉS sur CET objet dont
  // l'effet change selon le toggle (`modHasConditionals`, déjà utilisé juste en dessous pour
  // décider du duo) + sources EXTERNES fournies par l'appelant (`crossSources` — cross-slot
  // loadout/siphon compagnon/perks Incarnon, déjà filtrées à celles réellement actives). Texte
  // COMPLET du mod plutôt qu'un extrait de sa seule clause conditionnelle : séparer proprement
  // demanderait de dupliquer le découpage en blocs d'applyLine (risque de désynchronisation), le
  // texte entier reste honnête et généralement court. Rendu SEULEMENT dans le panneau conditionnel
  // (cf. cond=1 plus bas) — une liste de choses qui « ne comptent que sous le toggle » n'a pas de
  // sens ailleurs.
  const activeConditionals = contributors.filter((c) => modHasConditionals(c.text, equippedFrameName))
    .map((c) => ({ label: c.isPassive ? `${c.passiveKind === 'warframe' ? 'Warframe' : 'Weapon'} passive · ${c.tag}` : (c.mod ? c.mod.name : 'Arcane'), text: c.isPassive ? c.rawText : c.text }))
    .concat(crossSources || []);
  // `.some((t) => modHasConditionals(t, ...))` — JAMAIS le raccourci `.some(modHasConditionals)` :
  // `Array.prototype.some` passe `(élément, INDEX, tableau)` à son callback, l'index atterrirait
  // silencieusement dans le paramètre `equippedFrameName` (bug évité en écrivant ce fil, pas un
  // vécu — un index numérique ne matche jamais un vrai nom de frame, mais reste un piège classique
  // à éviter dès qu'une fonction shorthand gagne un 2ᵉ paramètre).
  if (!texts.some((t) => modHasConditionals(t, equippedFrameName)) && !hasCross) return sel + bstatPanel(base, eff, 0, kuvaBonus, abilities, shardRows, modSlots, rivenRows);
  // Toggle « Apply conditionals » : les DEUX panneaux sont pré-rendus, la bascule est une simple
  // classe CSS posée par wireBuildStats (app.js) — zéro recalcul au clic, et le toggle marche
  // aussi sur les vues read-only (profils publics, builds partagés) qui n'ont pas d'état de rack.
  // Buffs cross-slot (crossEff) ajoutés EN DERNIER dans le panneau conditionnel seulement.
  const condList = setAwareEffects(contributors, true, equippedFrameName);
  if (hasCross) condList.push(crossEff);
  let effCond = sumEffects(condList);
  if (shardEff) effCond = sumEffects([effCond, shardEff]);
  return `${sel}<div class="bstat-duo">
    <button type="button" class="bstat-cond-toggle" aria-pressed="false" data-tip="Conditional buffs at full stacks · 12× combo · one status per damage type dealt · loadout-wide buffs"><span class="bstat-cond-knob" aria-hidden="true"></span>Apply conditionals</button>
    ${bstatPanel(base, eff, 0, kuvaBonus, abilities, shardRows, modSlots, rivenRows)}${bstatPanel(base, effCond, 1, kuvaBonus, abilities, shardRows, modSlots, rivenRows, activeConditionals)}
  </div>`;
}
