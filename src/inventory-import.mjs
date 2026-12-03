// src/inventory-import.mjs — parsing PUR (aucun accès DB) du dump d'inventaire authentifié complet
// (LoadOutInventory brut tel que produit par un outil comme WarframeAPIHelper qui se connecte au
// compte du joueur — schéma plat, PAS l'enveloppe { Results:[…] } du profil PUBLIC déjà géré par
// profileOwnedUniqueNames/server.mjs). Bien plus riche que le profil public : inventaire de mods
// AVEC rang (RawUpgrades/Upgrades), et surtout les rivens en clair (fingerprint brut buffs/curses)
// — ce que le profil public n'expose JAMAIS (cf. commentaire historique de profileOwnedUniqueNames).
//
// Toute résolution contre le catalogue (unique_name → item/mod/arcane) vit dans routes/account.mjs
// (a besoin de la DB) ; ce module ne fait que lire la forme brute du fichier + décoder les rivens
// via les modules PURS déjà partagés front↔serveur (public/js/riven-data.mjs + riven-grade.mjs).

import { RIVEN_TAGS, tagsForType } from '../public/js/riven-data.mjs';
import { buffRaw, curseRaw, displayFromRaw, rivenIntToFloat, MAX_RANK } from '../public/js/riven-grade.mjs';
import { RJ_ELITES } from './railjack.mjs';

// Tableaux d'équipement "actuellement possédé" au top-level du dump. Volontairement large (inclut
// des familles hors catalogue comme Hoverboards/Horses/Motorcycles) : une entrée qui ne matche
// aucun unique_name du catalogue est simplement ignorée côté résolution, sans risque à la lister
// ici — plus sûr qu'une liste trop stricte qui manquerait une famille réelle.
export const INVENTORY_EQUIP_ARRAYS = [
  'Suits', 'LongGuns', 'Pistols', 'Melee', 'Sentinels', 'SentinelWeapons',
  'SpaceGuns', 'SpaceMelee', 'SpaceSuits', 'KubrowPets', 'MoaPets', 'Hoverboards',
  'MechSuits', 'OperatorAmps', 'DataKnives', 'DrifterMelee', 'Antiques', 'OperatorSuits',
  'Horses', 'Motorcycles', 'CrewShipHarnesses', 'Scoops',
];

// Ensemble des unique_name « possédés » : XPInfo (maîtrisé au moins une fois, historique — même
// source que le profil public) UNION les tableaux d'équipement actuel ci-dessus (inventaire RÉEL,
// que le profil public n'expose pas pour la plupart de ces familles).
export function inventoryOwnedUniqueNames(inv) {
  const names = new Set();
  for (const e of inv.XPInfo || inv.XpInfo || []) if (e && e.ItemType) names.add(e.ItemType);
  for (const key of INVENTORY_EQUIP_ARRAYS) {
    for (const it of inv[key] || []) if (it && it.ItemType) names.add(it.ItemType);
  }
  return names;
}

// Un ItemType est "construit" (mod loadout réellement équipé, `Configs[].Upgrades` non vide sur
// au moins une entrée d'inventaire de ce type) — sert à désambiguïser LAQUELLE des variantes d'une
// famille d'arme (vanilla vs Prime/Vandal/…, quand plusieurs sont possédées) est réellement celle
// utilisée par le joueur, ex. distinguer une Soma Prime activement montée d'une Soma vanilla nue
// (mastérisée un jour, jamais équipée) — cf. `collectInstalledIncarnonNames` ci-dessous, dont le
// signal partagé entre variantes ne suffit pas seul à trancher.
// BUG RÉEL corrigé (2026-09-08, signalé « j'ai certains incarnon sans config pour le moment et
// donc il se met sur la mauvaise arme ») : testait `c.Upgrades.length` (longueur du TABLEAU) au
// lieu de son CONTENU — DE donne à CHAQUE arme un `Config` par défaut avec un tableau `Upgrades`
// de longueur FIXE (un slot par emplacement de mod, ex. 8), rempli de chaînes VIDES `""` tant
// qu'aucun mod n'est réellement équipé ; `.length` reste donc TOUJOURS truthy (8), y compris pour
// une variante jamais montée — la variante vanilla (souvent plus ancienne, avec ce Config par
// défaut résiduel) l'emportait à tort sur la variante Prime réellement construite mais SANS AUCUN
// Config pour l'instant (« sans config », le cas exact signalé), inversant le résultat voulu.
// Fix : `.some(Boolean)` (au moins UNE entrée non-vide), même critère déjà correctement utilisé
// par `collectRealConfigs` pour distinguer une config « jamais montée » d'une vraie.
export function collectBuiltWeaponUniqueNames(inv) {
  const names = new Set();
  for (const key of INVENTORY_EQUIP_ARRAYS) {
    for (const it of inv[key] || []) {
      if (!it || !it.ItemType) continue;
      const cfgs = Array.isArray(it.Configs) ? it.Configs : [];
      if (cfgs.some((c) => c && Array.isArray(c.Upgrades) && c.Upgrades.some(Boolean))) names.add(it.ItemType);
    }
  }
  return names;
}

// Fingerprint riven "brut" (formé, prêt à décoder) — buffs/curses non-vides, ItemType sous
// .../Randomized/<rivenType>. Renvoie null si l'entrée n'est pas un riven exploitable.
function parseRivenEntry(entry) {
  if (!entry || typeof entry.UpgradeFingerprint !== 'string') return null;
  const m = /\/Upgrades\/Mods\/Randomized\/([A-Za-z0-9]+)$/.exec(entry.ItemType || '');
  if (!m) return null;
  let fp;
  try { fp = JSON.parse(entry.UpgradeFingerprint); } catch { return null; }
  if (!fp || !Array.isArray(fp.buffs) || !fp.buffs.length) return null;
  const itemId = entry.ItemId && entry.ItemId.$oid ? entry.ItemId.$oid : null;
  return {
    itemId, rivenType: m[1],
    compat: fp.compat || null,
    lvlReq: Number.isFinite(fp.lvlReq) ? fp.lvlReq : null,
    rerolls: Number.isFinite(fp.rerolls) ? fp.rerolls : 0,
    pol: fp.pol || null,
    lvl: Number.isFinite(fp.lvl) ? fp.lvl : 0, // DE omet lvl quand 0 (rang jamais fusionné) — observé sur des rivens réels
    buffs: fp.buffs.map((b) => ({ tag: b && b.Tag, value: b && b.Value })).filter((b) => b.tag),
    curses: (Array.isArray(fp.curses) ? fp.curses : []).map((c) => ({ tag: c && c.Tag, value: c && c.Value })).filter((c) => c.tag),
  };
}

// Tous les rivens du dump (Upgrades[] — RawUpgrades ne contient jamais de riven : un riven, une
// fois obtenu, n'est JAMAIS un stack anonyme, toujours une instance suivie avec son fingerprint).
export function collectRivenFingerprints(inv) {
  const out = [];
  for (const e of inv.Upgrades || []) {
    const r = parseRivenEntry(e);
    if (r) out.push(r);
  }
  return out;
}

// État mod/arcane (hors riven) par unique_name : { count (copies non rank, RawUpgrades),
// maxLvl (plus haut rang vu parmi les instances fusionnées, Upgrades) }. Une entrée d'Upgrades
// shaped comme un riven (buffs) est EXCLUE (déjà couverte par collectRivenFingerprints).
export function collectUpgradeLevels(inv) {
  const map = new Map();
  const get = (name) => {
    let e = map.get(name);
    if (!e) { e = { count: 0, maxLvl: null }; map.set(name, e); }
    return e;
  };
  for (const u of inv.RawUpgrades || []) {
    if (!u || !u.ItemType) continue;
    get(u.ItemType).count += Number(u.ItemCount) || 0;
  }
  for (const u of inv.Upgrades || []) {
    if (!u || !u.ItemType || typeof u.UpgradeFingerprint !== 'string') continue;
    let fp; try { fp = JSON.parse(u.UpgradeFingerprint); } catch { continue; }
    if (!fp || Array.isArray(fp.buffs)) continue; // riven, pas un mod/arcane normal
    const lvl = Number.isFinite(fp.lvl) ? fp.lvl : 0;
    const e = get(u.ItemType);
    if (e.maxLvl == null || lvl > e.maxLvl) e.maxLvl = lvl;
  }
  return map;
}

// Codes de polarité DE (AP_*) → nom interne de l'app. Un riven ne roule QUE Madurai/Vazarin/
// Naramon en jeu (cf. RIVEN_POLARITIES, routes/rivens.mjs) — codes hors de ces 3 volontairement
// absents de la table : mieux vaut une polarité nulle (silencieuse) qu'une valeur inventée.
export const RIVEN_AP_POLARITY = { AP_ATTACK: 'madurai', AP_DEFENSE: 'vazarin', AP_TACTIC: 'naramon' };

// Décode un fingerprint riven BRUT (valeurs Value = entiers 32 bits obfusqués, PAS la valeur
// affichée en jeu) en stats affichées, via le MÊME algorithme que la saisie manuelle/OCR
// (buffRaw/curseRaw de riven-grade.mjs), en remplaçant juste la "quality" saisie/OCRisée par
// celle décodée depuis l'entier brut (rivenIntToFloat — cf. RivenParser.js, source du parseur).
// Renvoie null si le rivenType/tag est inconnu ou la disposition manquante (arme non enrichie).
export function decodeRivenFingerprint(fp, disposition) {
  if (!fp || disposition == null || !Number.isFinite(disposition)) return null;
  const rivenType = fp.rivenType;
  if (!RIVEN_TAGS[rivenType]) return null;
  const valid = new Set(tagsForType(rivenType));
  const numBuffs = fp.buffs.length, numCurses = fp.curses.length;
  if (!numBuffs) return null;
  const lvl = Math.max(0, Math.min(MAX_RANK, Number.isFinite(fp.lvl) ? fp.lvl : 0));
  const stats = [];
  for (const b of fp.buffs) {
    if (!valid.has(b.tag)) return null; // tag inconnu de ce type de riven → fingerprint pas fiable
    const raw = buffRaw({ rivenType, disposition, tag: b.tag, numBuffs, numCurses, lvl, quality: rivenIntToFloat(Number(b.value)) });
    if (raw == null) return null;
    stats.push({ tag: b.tag, value: Math.round(displayFromRaw(b.tag, raw) * 100) / 100, curse: false });
  }
  for (const c of fp.curses) {
    if (!valid.has(c.tag)) return null;
    const raw = curseRaw({ rivenType, disposition, tag: c.tag, numBuffs, numCurses, lvl, quality: rivenIntToFloat(Number(c.value)) });
    if (raw == null) return null;
    stats.push({ tag: c.tag, value: Math.round(displayFromRaw(c.tag, raw) * 100) / 100, curse: true });
  }
  return {
    stats,
    polarity: RIVEN_AP_POLARITY[fp.pol] || null,
    mastery_req: fp.lvlReq,
    rerolls: fp.rerolls || 0,
    rank: lvl,
  };
}

// Champs d'un riven décodables SANS connaître sa disposition (2026-09-06, demandé « je veux avoir
// tous mes rivens sans considération des items que je possède ») — polarité/mastery/rerolls/rang
// ne dépendent JAMAIS de la disposition (contrairement aux VALEURS de stats, qui passent par
// `buffRaw`/`curseRaw`, une formule multiplicative PAR la disposition de l'arme). Quand la cible
// (arme catalogue ou pièce Kitgun/Zaw) reste non résolue — catalogue incomplet pour cette arme,
// PAS une question de possession, cf. resolveRivenTarget — ce repli garde le riven réel plutôt que
// de le perdre entièrement comme avant. `stats` reste VOLONTAIREMENT VIDE (jamais de chiffre
// inventé, même contrat que `decodeRivenFingerprint` ci-dessus) : l'utilisateur pourra les saisir
// à la main une fois la riven identifiée (ou dès qu'un futur enrich ajoute l'arme au catalogue —
// un ré-import ne le redétectera pas automatiquement une fois cette ligne créée, import_uid dédup
// oblige, mais rien n'empêche une correction manuelle dans My Rivens en attendant).
export function decodeRivenFingerprintShell(fp) {
  if (!fp || !RIVEN_TAGS[fp.rivenType]) return null;
  const lvl = Math.max(0, Math.min(MAX_RANK, Number.isFinite(fp.lvl) ? fp.lvl : 0));
  return { stats: [], polarity: RIVEN_AP_POLARITY[fp.pol] || null, mastery_req: fp.lvlReq, rerolls: fp.rerolls || 0, rank: lvl };
}

// ---------- Glyphs (icônes de profil) ----------
// `FlavourItems` (dump réel, 2026-08-31) = liste PLATE de tout ce qui customise le profil/HUD :
// glyphs (`/Lotus/Types/StoreItems/AvatarImages/<Cat>/…`), titres/Honoria (`/Lotus/Types/Items/
// Titles/…Title`), couleurs de personnalisation (`SuitCustomizations/ColourPicker…`), etc. — tout
// mélangé, jamais séparé par sous-tableau. `glyph.unique_name` (src/glyphs.mjs) est DÉJÀ le même
// `uniqueName` WFCD que le jeu utilise en interne → match EXACT sans transformation, contrairement
// aux Titles/Honoria dont notre catalogue (`honorific`) utilise un id SYNTHÉTIQUE faute
// d'InternalName côté wiki (cf. src/honoria.mjs) : ces derniers ne peuvent donc PAS être résolus
// depuis ce même tableau sans une étape de correspondance supplémentaire (dictionnaire de
// traduction DE), non tentée ici — seuls les glyphs sont extraits.
export function collectOwnedFlavourNames(inv) {
  const names = new Set();
  for (const e of inv.FlavourItems || []) if (e && e.ItemType) names.add(e.ItemType);
  return names;
}

// ---------- Cosmétiques ----------
// `WeaponSkins` (nom trompeur — porte AUSSI syandanas/sigils/armures/voidshell/ephemera/etc,
// vérifié sur un dump réel) = la liste PLATE de tout cosmétique possédé, malgré tous les usages
// équipés dans les `Configs[].Skins` par ailleurs (qui eux ne listent que ce qui est PORTÉ, pas
// possédé). Simple ensemble d'unique_name — la résolution contre `cosmetic` vit dans account.mjs.
export function collectOwnedCosmeticNames(inv) {
  const names = new Set();
  for (const e of inv.WeaponSkins || []) if (e && e.ItemType) names.add(e.ItemType);
  return names;
}

// ---------- Assemblages modulaires (Kitgun/Zaw/Amp/MOA/Hound) ----------
// Un nom choisi en jeu peut arriver sous forme de CLÉ DE TRADUCTION non résolue
// (« /Lotus/Language/Pets/ZanukaPetName|LATAI DILLOX », vu sur un dump réel pour un Hound) : le
// nom RÉEL est after le dernier « | ». Un `ItemName` normal (pas de clé) traverse inchangé.
const LANG_TOKEN_RE = /^\/Lotus\/Language\/.*\|(.+)$/;
function cleanAssemblyName(raw) {
  if (!raw) return null;
  const m = LANG_TOKEN_RE.exec(raw);
  const name = (m ? m[1] : raw).trim();
  return name || null;
}

// `modularPartIndex` = Map(unique_name → {kind,part_slot}) construite par l'appelant depuis la
// table `modular_part` (catalogue déjà classé à l'enrich, cf. src/modular.mjs). On accepte une
// entrée SEULEMENT si TOUTES ses `ModularParts` résolvent, ET vers le MÊME kind — certaines
// familles hors catalogue (Kubrow/K-Drive) portent aussi un champ `ModularParts` (personnalisation
// cosmétique, pas un assemblage à stats) : elles ne résolvent jamais entièrement dans l'index et
// sont donc naturellement écartées, sans liste d'exclusion à maintenir à la main.
export function collectModularAssemblies(inv, modularPartIndex) {
  const out = [];
  for (const key of Object.keys(inv)) {
    const arr = inv[key];
    if (!Array.isArray(arr)) continue;
    for (const it of arr) {
      if (!it || !Array.isArray(it.ModularParts) || !it.ModularParts.length) continue;
      const resolved = it.ModularParts.map((p) => modularPartIndex.get(p));
      if (resolved.some((r) => !r)) continue;
      const kinds = new Set(resolved.map((r) => r.kind));
      if (kinds.size !== 1) continue;
      const [kind] = kinds;
      const parts = {};
      resolved.forEach((r, i) => { parts[r.part_slot] = it.ModularParts[i]; });
      const oid = it.ItemId && it.ItemId.$oid ? it.ItemId.$oid : null;
      out.push({ oid, kind, name: cleanAssemblyName(it.ItemName), parts });
    }
  }
  return out;
}

// Configs RÉELLES d'un objet MODULAIRE assemblé (Kitgun/Zaw/Amp/MOA/Hound, 2026-09-06, demandé
// « importer les configs de modular via inventory.json ») — MÊME entrée brute que
// `collectModularAssemblies` ci-dessus (une instance possédée porte À LA FOIS `ModularParts` ET
// `Configs[]`, comme n'importe quelle arme du catalogue : DE ne distingue pas structurellement un
// objet modulaire d'un objet catalogue dans son format d'inventaire) — même filtre d'acceptation
// (toutes les parts résolvent, même kind), même forme de sortie que `collectRealConfigs` MINUS
// les champs propres aux Warframes (`abilityOverride`/`archonShards`, aucun modulaire n'en a).
// Clé = `oid` (l'assemblage, résolu côté caller vers un `user_modular.id` déjà appliqué — JAMAIS
// un `itemType`, qui n'identifierait pas QUEL assemblage précis parmi plusieurs du même kind).
export function collectModularConfigs(inv, modularPartIndex) {
  const out = [];
  for (const key of Object.keys(inv)) {
    const arr = inv[key];
    if (!Array.isArray(arr)) continue;
    for (const it of arr) {
      if (!it || !Array.isArray(it.ModularParts) || !it.ModularParts.length) continue;
      const resolved = it.ModularParts.map((p) => modularPartIndex.get(p));
      if (resolved.some((r) => !r)) continue;
      const kinds = new Set(resolved.map((r) => r.kind));
      if (kinds.size !== 1) continue;
      const [kind] = kinds;
      const oid = it.ItemId && it.ItemId.$oid ? it.ItemId.$oid : null;
      if (!oid) continue;
      // Composition de l'assemblage (MÊME construction que collectModularAssemblies) : sert au
      // caller à retrouver le `user_modular` correspondant même s'il n'a jamais été importé (cf.
      // resolveModularConfigs, appariement par CONTENU en repli de l'appariement par import_uid).
      const parts = {};
      resolved.forEach((r, i) => { parts[r.part_slot] = it.ModularParts[i]; });
      const polarityRaw = Array.isArray(it.Polarity) ? it.Polarity : [];
      const configs = Array.isArray(it.Configs) ? it.Configs : [];
      configs.forEach((cfg, i) => {
        if (!cfg || typeof cfg !== 'object') return;
        const upgradesRaw = Array.isArray(cfg.Upgrades) ? cfg.Upgrades : [];
        if (!upgradesRaw.some(Boolean)) return;
        out.push({
          oid, kind, parts, configIndex: i,
          name: (typeof cfg.Name === 'string' && cfg.Name.trim()) ? cfg.Name.trim().slice(0, 80) : null,
          upgradesRaw, polarityRaw,
          importUid: `${oid}:cfg${i}`,
        });
      });
    }
  }
  return out;
}

// ---------- Bonus Valence (Kuva/Tenet/Coda) ----------
// Chaque arme Kuva/Tenet/Coda possédée porte un `UpgradeType` dédié (« …/InnateDamageRandomMod »,
// DISTINCT de `UpgradeFingerprint` des mods/rivens mais MÊME format `{compat,buffs:[{Tag,Value}]}`)
// directement sur son entrée d'inventaire (LongGuns/Pistols/Melee/SpaceGuns/SpaceMelee) — pas
// besoin de deviner via le nom catalogue (`isKuvaTenetCoda`), le signal est structurel.
// Tag « Innate<X>Damage » → nom d'élément (`KUVA_BONUS_ELEMENTS`, src/mod-compat.mjs). Formes
// IRRÉGULIÈRES vérifiées sur un compte réel (le jeu abrège différemment de la convention riven
// WeaponXDamageMod) : Freeze→cold, Fire/Heat→heat, Mag→magnetic, Rad→radiation. Aucune donnée
// réelle pour Blast/Gas/Viral/Corrosive/Impact/Puncture/Slash sur ce compte → repli générique
// (minuscule du segment entre Innate/Damage), à vérifier si un jour observé en vrai.
const KUVA_INNATE_ELEMENT = { Freeze: 'cold', Fire: 'heat', Heat: 'heat', Mag: 'magnetic', Rad: 'radiation' };
function innateElementFromTag(tag) {
  const m = /^Innate([A-Za-z]+)Damage$/.exec(tag || '');
  if (!m) return null;
  return KUVA_INNATE_ELEMENT[m[1]] || m[1].toLowerCase();
}

// Décodage du % (25-60, cf. KUVA_BONUS_MIN_PCT/MAX_PCT côté app) : MÊME dénominateur brut que
// `rivenIntToFloat` (le jeu réutilise apparemment le même codage obfusqué pour ce genre de roll),
// projeté sur la fenêtre [25,60] plutôt que [0,100] — cohérent avec le plancher à 25% déjà
// documenté dans l'app, mais **non vérifié contre une capture d'écran réelle** (contrairement au
// riven, validé par des tests contre le parseur autoritaire) : best-effort, assumé à la demande de
// l'utilisateur malgré l'incertitude.
export function decodeKuvaBonusPct(rawValue) {
  const q = rivenIntToFloat(Number(rawValue));
  return Math.round(25 + q * 35);
}

const KUVA_BONUS_ARRAYS = ['LongGuns', 'Pistols', 'Melee', 'SpaceGuns', 'SpaceMelee'];
export function collectKuvaBonusFingerprints(inv) {
  const out = [];
  for (const key of KUVA_BONUS_ARRAYS) {
    for (const it of inv[key] || []) {
      if (!it || typeof it.UpgradeType !== 'string' || !/InnateDamageRandomMod$/.test(it.UpgradeType)) continue;
      if (typeof it.UpgradeFingerprint !== 'string') continue;
      let fp; try { fp = JSON.parse(it.UpgradeFingerprint); } catch { continue; }
      const buff = fp && Array.isArray(fp.buffs) ? fp.buffs[0] : null;
      if (!buff || !buff.Tag) continue;
      const element = innateElementFromTag(buff.Tag);
      if (!element) continue;
      const uniqueName = fp.compat || it.ItemType;
      out.push({ uniqueName, element, pct: decodeKuvaBonusPct(buff.Value) });
    }
  }
  return out;
}

// ---------- Incarnon installé + adaptateurs possédés ----------
// `EvolutionProgress[]` (dump réel, 2026-09-01) = UNE entrée par arme Incarnon dont l'adaptateur
// est POSÉ en Arsenal (suivi de l'évolution : Rank/Progress) — `ItemType` EST déjà le unique_name
// de l'arme au catalogue (vérifié : 49/50 entrées d'un compte réel matchent un item flaggé
// is_incarnon/incarnon_innate, la 50ᵉ — Strun — révèle juste un catalogue local pas encore
// ré-enrichi pour cette arme, pas un défaut du dump). Présence dans ce tableau = INSTALLÉ, ce qui
// implique POSSÉDÉ (même invariant que le toggle manuel, cf. src/db.mjs `incarnon=1 ⇒
// incarnon_owned=1`) — armes Genesis (adaptateur) et innées (Duviri) mélangées sans distinction
// dans ce tableau, aucune n'en a besoin ici (la résolution catalogue tranche déjà les deux).
//
// PIÈGE VÉRIFIÉ (2026-09-04, signalé « incarnon mis sur la Soma normale au lieu de la Soma
// Prime ») : `ItemType` n'est PAS toujours celui de la variante que le joueur utilise réellement —
// DE PARTAGE la progression d'évolution Incarnon entre variantes d'une même arme (vanilla/Prime/
// Vandal/…) sous l'ItemType de la variante VANILLA, même quand le joueur possède ET équipe
// uniquement la Prime (vérifié sur un vrai dump : `TennoAR`=Soma alors que Soma Prime est la seule
// construite avec des mods, Soma restant une coque nue) — la résolution catalogue (routes/
// account.mjs) doit donc désambiguïser PAR FAMILLE (`baseWeaponKey`) + par signal de construction
// réelle (`collectBuiltWeaponUniqueNames`), jamais un simple match unique_name→item.
export function collectInstalledIncarnonNames(inv) {
  const names = new Set();
  for (const e of inv.EvolutionProgress || []) if (e && e.ItemType) names.add(e.ItemType);
  return names;
}

// `EvolutionProgress[].Rank` (2026-09-08, demandé « récupérer les traits de la forme incarnon
// automatiquement s'ils sont débloqués ») → `Map(ItemType → Rank)`. Confirmé contre la définition
// TypeScript autoritaire de SpaceNinjaServer (`IEvolutionProgress = {Progress,Rank,ItemType}`) :
// AUCUN champ n'encode JAMAIS l'option précise choisie à un palier EVOn à plusieurs choix — un
// vrai plafond structurel de la sauvegarde DE, pas un manque de recherche. `Rank` (0..N, paliers
// EVOn réellement débloqués/complétés) reste néanmoins exploitable pour LE SEUL palier EVO1, qui
// n'a jamais qu'UNE option nommée « Incarnon Form » sur les 97 armes Incarnon du catalogue
// (vérifié en base, 0 exception) — pas un vrai « choix », donc auto-sélectionnable sans deviner dès
// que `Rank>=1` (le caller lit la vraie option EVO1 du catalogue, jamais ce nom en dur ici). Les
// paliers EVO2+ (toujours 2-3 options réelles) restent structurellement hors de portée.
export function collectIncarnonRanks(inv) {
  const ranks = new Map();
  for (const e of inv.EvolutionProgress || []) {
    if (!e || !e.ItemType || !Number.isFinite(e.Rank)) continue;
    ranks.set(e.ItemType, e.Rank);
  }
  return ranks;
}

// `MiscItems` porte un consommable `<Nom>IncarnonUnlocker` par arme Genesis (récompense Steel
// Path Circuit, FARMÉE avant d'être posée en Arsenal — tant qu'elle traîne ici, l'arme n'a PAS
// d'entrée dans EvolutionProgress) : `<Nom>` = nom d'affichage catalogue de l'arme, structurel
// (vérifié sur les 9 adaptateurs d'un compte réel : Burston/Hate/Zylok/Okina/Sicarus/Ballistica/
// Atomos/Miter/Cestra, tous résolus par un match EXACT sur `item.name`). La résolution contre le
// catalogue (avec garde anti-collision de nom) vit dans routes/account.mjs (a besoin de la DB) ;
// ce module se contente d'extraire le nom brut.
export function collectOwnedIncarnonUnlockerNames(inv) {
  const out = [];
  for (const e of inv.MiscItems || []) {
    if (!e || !e.ItemType) continue;
    const m = /\/IncarnonAdapters\/[^/]+\/([A-Za-z0-9]+)IncarnonUnlocker$/.exec(e.ItemType);
    if (m) out.push(m[1]);
  }
  return out;
}

// ---------- Helminth (frames subsumées) ----------
// `InfestedFoundry.ConsumedSuits[].s` (dump réel, 2026-09-01) = unique_name EXACT de CHAQUE
// variante de frame réellement nourrie au Helminth (Prime/Vanilla comptent séparément, comme
// `item.is_subsumable` le fait déjà côté catalogue) — vérifié : 65/65 entrées d'un compte réel
// matchent un item flaggé `is_subsumable=1`. Un `c` optionnel (présent sur certaines entrées)
// encode la config de la frame au moment de la consommation (valeurs obfusquées, forme proche d'un
// fingerprint) — PAS quelle aptitude a été choisie comme don Helminth (fixe par frame côté jeu,
// aucun choix à ce moment-là) : ignoré, seule la possession est récupérée, `chosen_ability` n'est
// jamais touché (reste au défaut catalogue `item.subsumed_ability` tant que l'utilisateur ne le
// change pas lui-même).
export function collectHelminthConsumedNames(inv) {
  const names = new Set();
  for (const c of (inv.InfestedFoundry && inv.InfestedFoundry.ConsumedSuits) || []) if (c && c.s) names.add(c.s);
  return names;
}

// ---------- Configs réelles + Loadouts nommés (2026-09-04, demandé) ----------
// Tableaux scannés pour les CONFIGS réelles (mods/arcanes/polarités par build) : mêmes tableaux
// que la possession (INVENTORY_EQUIP_ARRAYS) + `SpecialItems` (armes EXALTÉES, category='Exalted'
// au catalogue — possession implicite via leur frame, mais leurs vraies Configs vivent ici, jamais
// dans un tableau d'équipement standard).
export const CONFIG_SCAN_ARRAYS = [...INVENTORY_EQUIP_ARRAYS, 'SpecialItems'];

// Table ItemId (instance possédée, ex. LongGuns[3].ItemId) → ItemType (catalogue) — nécessaire
// pour résoudre les références de `LoadOutPresets` (`s`/`p`/`l`/`m`/`h`… ne portent QUE l'ItemId de
// l'INSTANCE possédée, jamais son type). Balaie CONFIG_SCAN_ARRAYS.
export function instanceIdToItemType(inv) {
  const map = new Map();
  for (const key of CONFIG_SCAN_ARRAYS) {
    for (const it of inv[key] || []) {
      const oid = it && it.ItemId && it.ItemId.$oid;
      if (oid && it.ItemType) map.set(oid, it.ItemType);
    }
  }
  return map;
}

// Une config réelle BRUTE (ItemType possédé + UNE de ses Configs[i]) — RIEN n'est résolu contre le
// catalogue ici (module PUR) : `upgradesRaw` = ids à déréférencer via le tableau global
// `Upgrades[]` du dump (fait par le caller, une seule passe dessus pour toutes les configs plutôt
// qu'une recherche répétée) ; `polarityRaw` = `item.Polarity` (PARTAGÉE par TOUTES les Configs de
// CET objet — une Forma est physique, pas un état par build, cf. src/config-import.mjs).
// `abilityOverride` = `cfg.AbilityOverride` brut (`{Ability,Index}`, l'ability Helminth choisie
// pour CETTE config — un vrai champ PAR Config, vérifié structurellement via SpaceNinjaServer,
// l'implémentation open-source du serveur DE qui partage exactement ce format de sauvegarde) ou
// `null`. `archonShards` = `it.ArchonCrystalUpgrades` brut (PARTAGÉ par toutes les Configs de CET
// objet, comme `polarityRaw` — un shard est physiquement socketé sur la frame, pas un état par
// build). `importUid` = `<ItemId DE>:cfg<index>`, stable d'un import à l'autre (dédup, cf.
// config.import_uid). Une config aux `Upgrades` entièrement vides (jamais montée) est IGNORÉE —
// rien à importer (limite connue : une config SANS mod mais avec SEULEMENT un AbilityOverride
// distinct de la config 0 de la même frame serait alors ratée — cas marginal, jamais vu au-delà
// d'un doublon identique à la config 0 sur un vrai compte).
// Table ItemId (instance d'upgrade — mod/arcane/riven fusionné) → l'entrée `Upgrades[]` COMPLÈTE
// (ItemType + UpgradeFingerprint) : nécessaire pour déréférencer les hex ids qu'un `Config.
// Upgrades[]` (arme normale) OU un `CrewShipHarnesses[].Configs[].Upgrades[]` (Plexus, même
// mécanisme) porte à la place d'un ItemType direct. Différente d'`instanceIdToItemType` (qui ne
// balaie QUE `CONFIG_SCAN_ARRAYS`, l'ItemType d'un objet POSSÉDÉ) : ici la source est TOUJOURS
// `inv.Upgrades[]`, la table plate de toute instance d'upgrade fusionnée du compte.
export function upgradesById(inv) {
  const map = new Map();
  for (const u of inv.Upgrades || []) {
    const oid = u && u.ItemId && u.ItemId.$oid;
    if (oid) map.set(oid, u);
  }
  return map;
}

export function collectRealConfigs(inv) {
  const out = [];
  for (const key of CONFIG_SCAN_ARRAYS) {
    for (const it of inv[key] || []) {
      if (!it || typeof it !== 'object' || !it.ItemType) continue;
      const itemId = it.ItemId && it.ItemId.$oid;
      const polarityRaw = Array.isArray(it.Polarity) ? it.Polarity : [];
      const archonShards = Array.isArray(it.ArchonCrystalUpgrades) ? it.ArchonCrystalUpgrades : [];
      const configs = Array.isArray(it.Configs) ? it.Configs : [];
      configs.forEach((cfg, i) => {
        if (!cfg || typeof cfg !== 'object') return;
        const upgradesRaw = Array.isArray(cfg.Upgrades) ? cfg.Upgrades : [];
        if (!upgradesRaw.some(Boolean)) return;
        out.push({
          itemType: it.ItemType,
          configIndex: i,
          name: (typeof cfg.Name === 'string' && cfg.Name.trim()) ? cfg.Name.trim().slice(0, 80) : null,
          upgradesRaw,
          polarityRaw,
          abilityOverride: (cfg.AbilityOverride && typeof cfg.AbilityOverride.Ability === 'string' && Number.isInteger(cfg.AbilityOverride.Index))
            ? { ability: cfg.AbilityOverride.Ability, index: cfg.AbilityOverride.Index } : null,
          archonShards,
          importUid: itemId ? `${itemId}:cfg${i}` : null,
        });
      });
    }
  }
  return out;
}

// Code couleur DE (`ArchonCrystalUpgrades[].Color`) → couleur interne de l'app (SHARD_COLORS,
// src/validation.mjs). Un suffixe `_MYTHIC` marque un shard Tauforged (`t:1`). 5/6 couleurs
// VÉRIFIÉES sur un vrai dump (Crimson=RED/Amber=YELLOW/Azure=BLUE/Emerald=GREEN/Violet=PURPLE) ;
// Topaz=ORANGE par élimination (seule couleur DE restante pour la seule couleur app restante,
// jamais observée directement — aucun Export*.json public ne liste les codes couleur de shard).
const ARCHON_SHARD_COLOR_CODE = {
  ACC_RED: 'crimson', ACC_YELLOW: 'amber', ACC_BLUE: 'azure',
  ACC_GREEN: 'emerald', ACC_ORANGE: 'topaz', ACC_PURPLE: 'violet',
};
// `ArchonCrystalUpgrades[].UpgradeType` (dernier segment du chemin, suffixe `Mythic` retiré) → id
// de bonus (SHARD_BONUS_IDS, src/validation.mjs). AUCUN Export*.json du dépôt public
// (warframe-public-export-plus) ne référence ce namespace `/Lotus/Upgrades/Invigorations/
// ArchonCrystalUpgrades/…` — seules les 8 entrées RÉELLEMENT observées sur un vrai dump sont
// mappées ici (vérifiées cohérentes avec les libellés déjà audités de SHARD_BONUSES, app.js).
// Repli honnête pour tout le reste : le shard s'importe quand même (couleur + Tauforged), juste
// sans bonus précis — jamais une valeur devinée. Extensible si un futur dump en révèle d'autres.
const ARCHON_SHARD_BONUS_MAP = {
  ArchonCrystalUpgradeWarframeCastingSpeed: 'casting_speed',       // amber
  ArchonCrystalUpgradeWarframeParkourVelocity: 'parkour',          // amber
  ArchonCrystalUpgradeWarframeEnergyMax: 'energy',                 // azure
  ArchonCrystalUpgradeWarframeHealthMax: 'health',                 // azure
  ArchonCrystalUpgradeWarframeCorrosiveStack: 'corrosive_stacks',  // emerald
  ArchonCrystalUpgradeEquilibrium: 'health_energy',                // violet
  ArchonCrystalUpgradeWarframeCritDamageBoost: 'melee_cd_energy',  // violet
  ArchonCrystalUpgradeWarframeAbilityStrength: 'strength',         // crimson
};
// Azure (bleu) est la SEULE couleur où un `UpgradeType` non mappé peut être résolu PAR
// ÉLIMINATION (2026-09-08, signalé « les archon shards bleues sont toutes détectées sauf celle de
// health regeneration ») : `SHARD_BONUSES.azure` (app.js) liste EXACTEMENT 5 bonus possibles pour
// cette couleur (health/shield/energy/armor/health_regen, ensemble fermé et déjà audité) — une
// fois `health`/`shield`/`energy`/`armor` exclus (par un match EXACT ci-dessus, ou par ce même
// filtre), le SEUL candidat qui reste structurellement est `health_regen`. Repose sur le même
// principe déjà établi pour `ACC_ORANGE→topaz` (élimination sur un ensemble fermé et déjà vérifié,
// jamais un chiffre deviné) — AUCUNE des 3 autres couleurs (crimson/amber/emerald/violet/topaz)
// n'a ce traitement : chacune a plusieurs bonus jamais observés, une exclusion n'y désignerait pas
// un candidat unique.
// Un slot `{c,t,b?}` (forme cleanShards) depuis UNE entrée brute `ArchonCrystalUpgrades[]`, ou
// `null` si la couleur DE est inconnue (repli honnête — jamais une couleur devinée).
export function resolveArchonShardSlot(color, upgradeType) {
  if (typeof color !== 'string') return null;
  const tau = /_MYTHIC$/.test(color) ? 1 : 0;
  const base = color.replace(/_MYTHIC$/, '');
  const c = ARCHON_SHARD_COLOR_CODE[base];
  if (!c) return null;
  const slot = { c, t: tau };
  if (typeof upgradeType === 'string') {
    const seg = (upgradeType.split('/').pop() || '').replace(/Mythic$/, '');
    const b = ARCHON_SHARD_BONUS_MAP[seg];
    if (b) slot.b = b;
    else if (c === 'azure') slot.b = 'health_regen';
  } else if (c === 'azure') {
    // Aucun UpgradeType du tout (jamais vu sur un vrai dump jusqu'ici, mais même raisonnement
    // s'applique honnêtement) → même élimination.
    slot.b = 'health_regen';
  }
  return slot;
}

// Code AP_* du champ `LoadOutPresets[].FocusSchool` → école de Focus — DIFFÉRENT du contexte
// polarité de slot (`AP_SLOT_POLARITY`, src/config-import.mjs) : `AP_WARD` n'apparaît QUE dans ce
// contexte précis, JAMAIS dans `item.Polarity[]` — 2 enums DE distincts pour le même concept
// (Unairu), trouvé en confrontant les 2 listes de valeurs réellement présentes plutôt qu'en
// devinant une cohérence de nommage entre les deux contextes.
const AP_FOCUS_SCHOOL = { AP_ATTACK: 'madurai', AP_DEFENSE: 'vazarin', AP_TACTIC: 'naramon', AP_POWER: 'zenurik', AP_WARD: 'unairu' };
// École de Focus → nom du Tektolyst Artifact qui la porte (5 armes synthétiques, une par école —
// vérifié wiki, déjà établi ailleurs dans l'app, cf. CLAUDE.md « Tektolyst Artifacts / Focus
// Schools »). La résolution FINALE vers l'item catalogue (par nom) vit côté caller (a besoin de la DB).
export const FOCUS_SCHOOL_ARTIFACT = { zenurik: 'Lorak', naramon: 'Vexoric', madurai: 'Thara', unairu: 'Cogron', vazarin: 'Nidri' };

// Le dump encode l'Antique elle-même (tableau top-level `Antiques`, scanné par CONFIG_SCAN_ARRAYS)
// sous son VRAI unique_name DE — `/Lotus/Weapons/Operator/Antiques/<École><Arme>/<École><Arme>
// Antique` (ex. `VazarinStaffAntique`, vérifié sur un vrai dump : 6 mods réellement équipés dessus)
// — JAMAIS le unique_name SYNTHÉTIQUE du catalogue (`/Lotus/Synthetic/Tektolyst/<Slug>`, cf.
// scripts/enrich-official.mjs) : une résolution catalogue directe par unique_name échoue donc
// toujours pour ces 5 armes. Le nom d'école apparaît en préfixe du segment d'arme pour les 3 cas
// vérifiés (VazarinStaff/MaduraiBow/NaramonBlade) → détection par SOUS-CHAÎNE plutôt qu'une table
// de chemins complets (résiste à une variante de nom d'arme par école qu'on n'aurait pas vue,
// Zenurik/Unairu compris). Retourne le unique_name SYNTHÉTIQUE prêt à chercher au catalogue, ou
// `null` si `itemType` n'est pas une Antique (repli silencieux — le caller garde son échec normal).
export function tektolystUniqueNameFromAntiqueType(itemType) {
  if (typeof itemType !== 'string' || !itemType.includes('/Antiques/')) return null;
  const lower = itemType.toLowerCase();
  for (const [school, slug] of Object.entries(FOCUS_SCHOOL_ARTIFACT)) {
    if (lower.includes(school)) return `/Lotus/Synthetic/Tektolyst/${slug}`;
  }
  return null;
}

// Le loadout de Claws d'un compagnon (arme innée synthétique du catalogue, category='Pet'
// type='BeastClaws', cf. CLAUDE.md « Beast Claws ») vit dans le dump sous SON PROPRE vrai chemin
// DE (`SpecialItems[]`, `.../BeastWeapons/<X>PetWeapon` — un par ESPÈCE, pas par pet individuel :
// vérifié sur un vrai dump que 2 pets différents de la même espèce partagent le MÊME ItemId de
// mod équipé) — JAMAIS le unique_name SYNTHÉTIQUE du catalogue (`/Lotus/Synthetic/BeastClaws/
// <Slug>`, posé à l'enrich, cf. scripts/enrich-official.mjs) : une résolution catalogue directe
// par unique_name échoue donc toujours pour ces armes, exactement comme pour l'Antique Tektolyst
// ci-dessus. Table CURÉE par espèce plutôt qu'une transformation générique de chaîne (demandé
// explicitement — « indépendant pour chaque companion différent ») : la convention de nommage DE
// est IRRÉGULIÈRE d'une espèce à l'autre (`SmeetaPetWeapon`→ajoute le type d'espèce `Kavat`,
// `PharaohPredasitePetWeapon`→n'en ajoute aucun, `HelminthPetWeapon`→nom totalement différent
// `HelminthCharger` — aucune règle mécanique commune n'aurait couvert les 3 à la fois), vérifiée
// sur les 15 espèces du catalogue Beast Claws (les 8 possédées dans un vrai dump + les 7 autres
// reprises telles quelles du même schéma DE, wiki-vérifié). Venari/Venari Prime (compagnon UNIQUE
// de Khora) volontairement ABSENTS de la table : pas de Claws, exalté via `KhoraWhipclawWeapon`
// (table `Exalted`, cf. plus haut) — `VenariPetWeapon`/`VenariPrimePetWeapon` retombent
// honnêtement sur `null`, jamais une entrée inventée.
const PET_WEAPON_CLAWS_SLUG = {
  ChesaPetWeapon: 'ChesaKubrow',
  HurasPetWeapon: 'HurasKubrow',
  RaksaPetWeapon: 'RaksaKubrow',
  SahasaPetWeapon: 'SahasaKubrow',
  SunikaPetWeapon: 'SunikaKubrow',
  AdarzaPetWeapon: 'AdarzaKavat',
  SmeetaPetWeapon: 'SmeetaKavat',
  VascaPetWeapon: 'VascaKavat',
  MedjayPredasitePetWeapon: 'MedjayPredasite',
  PharaohPredasitePetWeapon: 'PharaohPredasite',
  VizierPredasitePetWeapon: 'VizierPredasite',
  CrescentVulpaphylaPetWeapon: 'CrescentVulpaphyla',
  PanzerVulpaphylaPetWeapon: 'PanzerVulpaphyla',
  SlyVulpaphylaPetWeapon: 'SlyVulpaphyla',
  HelminthPetWeapon: 'HelminthCharger',
};
export function beastClawsUniqueNameFromPetWeaponType(itemType) {
  const seg = typeof itemType === 'string' ? itemType.split('/').pop() : null;
  const slug = seg && PET_WEAPON_CLAWS_SLUG[seg];
  return slug ? `/Lotus/Synthetic/BeastClaws/${slug}` : null;
}

const presetLinkId = (p) => p && p.ItemId && p.ItemId.$oid;

// Loadouts NOMMÉS du jeu (`LoadOutPresets.NORMAL`, uniquement ceux que le joueur a RENOMMÉS — `n`
// absent = jamais distingué du défaut, pas un vrai loadout à importer) → candidats de loadout
// 'warframe'. Compagnon (`SENTINEL`) et Amp (`OPERATOR`) liés par le MÊME `ItemId` (top-level,
// PAS les sous-objets s/p/l/m) que CE preset NORMAL précis — même patron des deux côtés, vérifié
// sur un vrai dump (le lien `l`→OperatorAmps d'un OPERATOR préset partageant l'ItemId d'un NORMAL
// nommé). `SENTINEL.s` = la CRÉATURE (KubrowPets/Sentinels…), `SENTINEL.l` = l'ARME de sentinelle
// (`SentinelWeapons/*`, TOUJOURS présente sur ce champ même quand le compagnon actuel n'est PAS
// une sentinelle — un dump réel la montre peuplée pour un Kubrow tout comme pour un Wyrm Prime,
// résidu du dernier choix ; sans conséquence, `cleanLoadoutSlots`/`companionWeaponPool` ct
// `sentinelWeaponPool` — src/loadout.mjs — la rejettent déjà si le compagnon RÉSOLU n'est pas une
// sentinelle/MOA/Hound). `SENTINEL.b` = griffes (Beast Claws), reste hors scope loadout (2026-09-19,
// pas de slot `companion_claws` sélectionnable — dérivé automatiquement du compagnon au récap
// seulement, cf. `companion_claws` synthétique dans public/app.js/src/links.mjs). **Bug réel
// corrigé (signalé « l'auto import ne détecte pas l'arme de sentinel (Vulklok) »)** : `.l` n'était
// jusqu'ici capturé NULLE PART — le slot `companion_weapon` (ajouté au modèle de Loadout le
// 2026-09-07, POSTÉRIEUR à ce commentaire jamais mis à jour depuis) restait donc invisible à
// l'import quel que soit le nombre de réimports, alors que Vulklok reste un item catalogue normal
// (possession EXPLICITE via `user_item`, jamais implicite comme la créature elle-même). RIEN
// d'autre n'est résolu contre le catalogue ici (module PUR, instanceIdToItemType fait juste le
// pont ItemId→ItemType, pas de DB).
// `slotOids` (2026-09-08, cf. bullet "modulars invisibles dans les loadouts") : l'`ItemId` BRUT de
// chaque slot, EN PLUS de `slotItemTypes` — un Kitgun/Zaw/Amp/Hound/MOA assemblé partage un
// `ItemType` GÉNÉRIQUE (placeholder, commun à TOUTE instance du même kind, ex. `ZawMeleeWeapon`)
// qui ne matche jamais rien au catalogue `item` ; sa vraie identité vit dans son `ModularParts`
// (résolu ailleurs, cf. collectModularAssemblies) et se retrouve via CE `ItemId`, le même que
// `collectModularAssemblies` capture comme `oid` — le caller (resolveNamedWarframeLoadouts,
// routes/account.mjs) recoupe donc `slotOids[key]` contre `user_modular.import_uid` en repli
// quand `slotItemTypes[key]` ne résout à rien au catalogue. Module PUR : aucune résolution ici,
// juste l'extraction brute du dump.
export function collectNamedWarframeLoadouts(inv) {
  const presets = (inv.LoadOutPresets && inv.LoadOutPresets.NORMAL) || [];
  const sentinelByLink = new Map(((inv.LoadOutPresets && inv.LoadOutPresets.SENTINEL) || []).map((s) => [presetLinkId(s), s]));
  const operatorByLink = new Map(((inv.LoadOutPresets && inv.LoadOutPresets.OPERATOR) || []).map((s) => [presetLinkId(s), s]));
  const idMap = instanceIdToItemType(inv);
  const resolve = (slotObj) => {
    const iid = slotObj && slotObj.ItemId && slotObj.ItemId.$oid;
    return iid ? (idMap.get(iid) || null) : null;
  };
  const oidOf = (slotObj) => (slotObj && slotObj.ItemId && slotObj.ItemId.$oid) || null;
  const out = [];
  for (const p of presets) {
    if (!p || typeof p !== 'object' || !p.n) continue;
    const link = presetLinkId(p);
    const sentinel = sentinelByLink.get(link);
    const operator = operatorByLink.get(link);
    const school = p.FocusSchool && AP_FOCUS_SCHOOL[p.FocusSchool];
    out.push({
      name: String(p.n).trim().slice(0, 80),
      importUid: link || null,
      slotItemTypes: {
        warframe: resolve(p.s),
        primary: resolve(p.l),
        secondary: resolve(p.p),
        melee: resolve(p.m),
        archgun: resolve(p.h),
        companion: sentinel ? resolve(sentinel.s) : null,
        companion_weapon: sentinel ? resolve(sentinel.l) : null,
        amp: operator ? resolve(operator.l) : null,
      },
      slotOids: {
        primary: oidOf(p.l),
        secondary: oidOf(p.p),
        melee: oidOf(p.m),
        companion: sentinel ? oidOf(sentinel.s) : null,
        companion_weapon: sentinel ? oidOf(sentinel.l) : null,
        amp: operator ? oidOf(operator.l) : null,
      },
      focusArtifactName: school ? FOCUS_SCHOOL_ARTIFACT[school] : null,
    });
  }
  return out;
}

// Loadouts VÉHICULE nommés du jeu (`ARCHWING` frame+gun+melee + `MECH` suit+arme, DEUX presets
// SÉPARÉS côté jeu — jamais de lien direct entre eux, contrairement à NORMAL/SENTINEL/OPERATOR).
// Association par INDEX (vérifié : comptes réels n'ont qu'UNE entrée de chaque, le cas courant ;
// au-delà, un appariement par contenu serait une supposition — l'index reste le repli le plus
// honnête). Aucun des deux presets n'a de champ `n` (jamais nommés par le joueur en jeu, cf. dump
// réel) : nom générique posé par le caller, éditable après import comme tout loadout.
export function collectNamedVehicleLoadouts(inv) {
  const archwing = (inv.LoadOutPresets && inv.LoadOutPresets.ARCHWING) || [];
  const mech = (inv.LoadOutPresets && inv.LoadOutPresets.MECH) || [];
  const idMap = instanceIdToItemType(inv);
  const resolve = (slotObj) => {
    const iid = slotObj && slotObj.ItemId && slotObj.ItemId.$oid;
    return iid ? (idMap.get(iid) || null) : null;
  };
  const n = Math.max(archwing.length, mech.length);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = archwing[i], m = mech[i];
    const slotItemTypes = {
      archframe: a ? resolve(a.s) : null,
      archgun: a ? resolve(a.l) : null,
      archmelee: a ? resolve(a.m) : null,
      necramech: m ? resolve(m.s) : null,
      // Arch-Gun DU necramech (mécanique Gravimag, distinct de l'Arch-Gun de l'Archwing ci-dessus)
      // — champ `h`, EXACTEMENT le même que celui du preset NORMAL pour l'Arch-Gun du loadout
      // Warframe (`ILoadoutConfigClient` : forme de champs UNIQUE partagée par tous les presets,
      // vérifiée via la source de SpaceNinjaServer, 2026-09-06, signalé sur capture in-game réelle).
      necramechgun: m ? resolve(m.h) : null,
    };
    if (!Object.values(slotItemTypes).some(Boolean)) continue;
    out.push({
      importUid: [presetLinkId(a), presetLinkId(m)].filter(Boolean).join('+') || `vehicle${i}`,
      slotItemTypes,
    });
  }
  return out;
}

// ---------- Railjack (import inventory.json, 2026-09-07, demandé « importer les éléments ajoutés
// au railjack — polarités/mods/composants shield/turrets ») ----------

// Armements ÉQUIPÉS (tourelle du pilote + ordonnance + tourelles latérales du Gunner) :
// l'ItemType est déjà INLINE sur `CrewShips[0].Weapon.<POSTE>.{PRIMARY_A,SECONDARY_A}` (structure
// DE, PAS une référence à résoudre — contrairement aux mods/composants ci-dessous). L'artillerie
// (Tunguska Cannon) est FIXE (aucune variante à importer) et n'apparaît jamais distinctement dans
// `Weapon` — hors scope.
//
// Tourelle latérale du Gunner (`PORT_GUNS`/`STARBOARD_GUNS`, 2026-09-07, demandé « n'oublie pas
// la turret manquante… celle du gunner ») : jusqu'ici jugée hors scope car opérée par l'équipage
// PNJ plutôt que le joueur — FAUX, c'est une VRAIE tourelle que le joueur choisit et équipe au
// Dry Dock comme la tourelle du nez (même catalogue `RJ_TURRETS`, cf. `poolKey`/src/railjack.mjs),
// seule son UTILISATION en mission est déléguée à un Gunner. **UN SEUL résultat malgré 2 clés DE**
// (re-précisé par l'utilisateur : « les 2 tourelles passagers doivent être et sont les mêmes à
// l'utilisation » — bâbord/tribord sont TOUJOURS le même modèle, contrainte du jeu) : on lit
// `PORT_GUNS` en priorité, repli sur `STARBOARD_GUNS` si absent (les 2 ne devraient jamais
// diverger, mais un dump pourrait en théorie n'avoir renseigné que l'un des deux). Même sous-clé
// `PRIMARY_A` que `PILOT` (vérifié sur un vrai dump) ; une seule instance par poste (jamais
// `SECONDARY_A` observée sous un poste latéral — une tourelle n'a pas d'ordonnance propre).
export function collectRailjackArmaments(inv) {
  const ship = (inv.CrewShips || [])[0];
  const w = (ship && ship.Weapon) || {};
  const itemType = (station) => (w[station] && w[station].PRIMARY_A && w[station].PRIMARY_A.ItemType) || null;
  return {
    turret: itemType('PILOT'),
    ordnance: (w.PILOT && w.PILOT.SECONDARY_A && w.PILOT.SECONDARY_A.ItemType) || null,
    gunnerTurret: itemType('PORT_GUNS') || itemType('STARBOARD_GUNS'),
  };
}

// Composants de coque (reactor/engines/shield/plating) ÉQUIPÉS : contrairement aux armes, DE les
// représente comme des « skins » du vaisseau (`CrewShips[0].Configs[0].Skins[]`, référencés par
// ItemId) — un composant EST mécaniquement un fingerprint appliqué comme habillage (vérifié sur
// un vrai dump : les 4 ItemId des composants équipés apparaissent tels quels dans ce tableau, aux
// côtés d'un vrai skin cosmétique de coque). L'instance elle-même (avec son fingerprint) vit dans
// `CrewShipWeaponSkins[]` (nom trompeur — même piège que `WeaponSkins` pour les cosmétiques
// normales, cf. collectOwnedCosmeticNames : ce tableau porte bien plus que des « skins d'arme »).
// `compat` du fingerprint encode `<Slot><Maison?><Lettre>` (ex. `ShieldArrayZektiC`, maison
// absente = Sigma, vérifié sur `CrewShipRawSalvage` qui n'a que des exemples à maison — repli
// honnête) — classification par CONTENU (le nom du slot est DANS la chaîne), jamais par position
// dans Skins[] (qui mélange composants et vrais cosmétiques sans ordre garanti).
// **Piège vérifié (2026-09-07)** : l'identifiant DE BRUT orthographie la 4ᵉ maison « Zekti »
// (k avant t), PAS « Zetki » (le nom AFFICHÉ correct, déjà établi partout ailleurs dans l'app —
// cf. `rj_zetki_fix`/src/db.mjs, une migration passée avait déjà dû corriger cette même faute
// dans du JSON stocké). Les 2 orthographes sont acceptées en entrée, normalisées vers `Zetki` en
// sortie — jamais l'inverse, ce serait réintroduire la faute que ce correctif a déjà éliminée.
const RJ_COMPONENT_SLOT = { Reactor: 'reactor', Engines: 'engines', ShieldArray: 'shield', HullMaterials: 'plating' };
const RJ_TIER_LETTER = { A: 'I', B: 'II', C: 'III', D: 'IV' };
const RJ_COMPONENT_RE = /^\/Lotus\/Upgrades\/Skins\/RailJack\/(Reactor|Engines|ShieldArray|HullMaterials)(Sigma|Lavan|Vidar|Zetki|Zekti)?([A-D])$/;
export function collectRailjackComponents(inv) {
  const ship = (inv.CrewShips || [])[0];
  const skinIds = ((ship && ship.Configs && ship.Configs[0] && ship.Configs[0].Skins) || []).filter(Boolean);
  const out = {};
  if (!skinIds.length) return out;
  const bySkinId = new Map();
  for (const s of inv.CrewShipWeaponSkins || []) {
    const oid = s && s.ItemId && s.ItemId.$oid;
    if (oid) bySkinId.set(oid, s);
  }
  for (const id of skinIds) {
    const s = bySkinId.get(id);
    if (!s || typeof s.UpgradeFingerprint !== 'string') continue;
    let fp; try { fp = JSON.parse(s.UpgradeFingerprint); } catch { continue; }
    const m = RJ_COMPONENT_RE.exec((fp && fp.compat) || '');
    if (!m) continue; // pas un composant reconnu (ex. un vrai skin cosmétique) — ignoré
    const slot = RJ_COMPONENT_SLOT[m[1]];
    const mk = RJ_TIER_LETTER[m[3]] || null;
    const house = m[2] === 'Zekti' ? 'Zetki' : (m[2] || 'Sigma');
    // Qualité du roll PAR STAT (2026-09-07, demandé un panneau de stats exact) : chaque `buff`
    // du fingerprint encode sa propre qualité 32 bits obfusquée EXACTEMENT comme un riven —
    // `rivenIntToFloat` (déjà importée pour les rivens/le bonus Valence) la décode en q∈[0,1].
    // Vérifié sur un vrai compte : Value=1073741823 sur les 2-3 buffs d'un composant Zetki III
    // → q=1.0 (roll parfait) → Hull/Armor/Shield Capacity/Engine Speed/Battle Mod Strength&Range
    // recalculés à la main tombent pile (à l'arrondi près) sur les chiffres d'une VRAIE capture
    // en jeu. `rolls` reste un objet {Tag:q} — la résolution vers un STAT nommé (quel Tag
    // correspond à quel label du tableau wiki) vit dans `src/railjack-stats.mjs`, ce module ne
    // fait que porter les paires Tag→q brutes.
    const rolls = {};
    for (const b of Array.isArray(fp.buffs) ? fp.buffs : []) {
      if (b && b.Tag && Number.isFinite(Number(b.Value))) rolls[b.Tag] = rivenIntToFloat(Number(b.Value));
    }
    if (slot && mk) out[slot] = { house, mk, ...(Object.keys(rolls).length ? { rolls } : {}) };
  }
  return out;
}

// Rack Plexus (mods + polarités) : `Configs[0].Upgrades[]` référence des instances par ItemId
// (même mécanisme qu'un mod/arcane de config normale, cf. resolveRealConfigs/routes/account.mjs)
// — RIEN n'est résolu contre le catalogue ici (module PUR, ne connaît ni `mod.plexus_type` ni
// `plexus_group`) : le caller reclasse chaque entrée par CONTENU (routage vers Integrated/Aura/
// Battle/Tactical selon la classification du mod lui-même, jamais par position — l'ordre brut du
// tableau n'a AUCUNE sémantique vérifiée pour le Plexus, contrairement aux slots numérotés d'une
// arme). `polarityRaw` reste `[{Slot,Value}]` brut (même index que `upgradesRaw`), à traduire une
// fois que le caller connaît le slot key attribué à chaque position.
export function collectRailjackPlexus(inv) {
  const harness = (inv.CrewShipHarnesses || [])[0];
  const cfg = harness && harness.Configs && harness.Configs[0];
  return {
    upgradesRaw: (cfg && cfg.Upgrades) || [],
    polarityRaw: (harness && harness.Polarity) || [],
  };
}

// Équipage Railjack (2026-09-07, demandé) : `CrewShips[0].CrewMembers.{SLOT_A,SLOT_B,SLOT_C}`
// référence par ItemId les 3 membres RÉELLEMENT postés (≠ tout `inv.CrewMembers[]`, qui inclut
// aussi les membres en réserve — un membre en réserve garde un `AssignedRole` non nul, jamais un
// signal fiable de « posté »). Compétences : `SkillEfficiency.{PILOTING,GUNNERY,ENGINEERING,COMBAT,
// SURVIVABILITY}.Assigned` → mêmes 5 clés que `RJ_COMPETENCIES` (src/railjack.mjs) SAUF
// Engineering→repair (le jeu appelle « Engineering » ce que l'app nomme « Repair », déjà
// documenté).
//
// **`Assigned` n'est PAS le total affiché en jeu — bug réel corrigé 2026-09-07, signalé « les
// points de compétence ne sont pas bons », résolu via 4 captures d'écran réelles (base ET après
// bonus, Vena et Ryoku)** : pour un Protoframe (Vena/Ryoku, base FIXE = `RJ_ELITES`, vérifiée
// EXACTE contre les captures « stats de base »), `Assigned` n'est que le BONUS que le joueur a
// investi PAR-DESSUS cette base — jamais le total. Ex. Ryoku base `{repair:2,endurance:3}`,
// capture « après bonus » `{repair:3,endurance:5}` → bonus RÉEL `{repair:1,endurance:2}`,
// EXACTEMENT la valeur que ce module décodait déjà comme si c'était le total. Pour un
// recrutement Ticker générique (base non-nulle mais ALÉATOIRE, donc structurellement
// indécodable), `Assigned` reste affiché tel quel — comprendre que ce nombre est probablement
// LUI AUSSI un delta au-dessus d'un socle inconnu, pas le total réel, reste disclosed pour ces
// cas (cf. commentaire de collectRailjackCrew ci-dessous).
//
// Rôle (Pilot/Gunner/Defender/Engineer) : DÉCODABLE — `AssignedRole` (numérique, jamais documenté
// officiellement) résolu via 3 captures d'écran réelles fournies par l'utilisateur, nommant
// EXPLICITEMENT le rôle affiché sous 3 des 4 codes (`AssignedRole=1`→Ryoku/Defender,
// `AssignedRole=3`→Vena/Gunner, `AssignedRole=4`→« Disp-Arch Ayhat »/Engineer, ce dernier étant
// le membre Cephalon Suda de ce même compte — même `AssignedRole=4` que dans le dump) ; le 4ᵉ
// code (2) est déterminé par ÉLIMINATION (4 rôles au total, un seul reste). La précédente
// conclusion « FALSIFIÉE par 2 membres au même code mais compétence dominante différente » était
// une fausse piste : le rôle n'a jamais de raison de corréler avec la compétence dominante (un
// joueur assigne un rôle librement, indépendamment de ses points) — ce n'était donc PAS une
// contradiction avec un mapping fixe code→rôle, juste une heuristique de corrélation erronée.
export const RJ_ASSIGNED_ROLE = { 1: 'Defender', 2: 'Pilot', 3: 'Gunner', 4: 'Engineer' };
//
// Nom : GÉNÉRALEMENT généré côté CLIENT depuis `Seed` (comme un nom de Kubrow/Kavat), jamais
// stocké serveur — SAUF pour les 2 Protoframes recrutables via la quête « Jade Shadows:
// Constellations » (Ryoku/Ash, Vena/Garuda — confirmé par l'utilisateur sur son propre compte +
// devstream/wiki officiels : « either partnered Protoframe as a contract Railjack crew member »),
// dont le nom RÉEL est démasquable via une table curée sur `ItemType` (le champ code le SKIN
// affiché — « Ash-crewed »/« Garuda-crewed » — jamais le nom du personnage lui-même, d'où l'échec
// de la 1ʳᵉ recherche « aucune clé "name" dans tout le fichier »). Arme personnelle (`WeaponId`) :
// résolue par ItemId contre les tableaux d'équipement déjà listés (`INVENTORY_EQUIP_ARRAYS` —
// Primary/Secondary/Melee en pratique, mais toute famille listée y est cherchée pour rester
// générique) plutôt qu'un sous-ensemble à part qui pourrait diverger.
//
// ORDRE de sortie (2026-09-07, demandé « slot 1 = gunnery / slot 2 = combat / slot 3 = repair,
// tu peux te baser sur la stat montée pour les disposer automatiquement ») : les 3 membres postés
// (A/B/C, ordre BRUT sans signification particulière) sont RÉARRANGÉS par compétence dominante
// selon cette priorité — chaque cran prend, parmi les membres pas encore placés, celui dont la
// compétence visée est la plus haute (glouton, stable sur l'ordre A/B/C en cas d'égalité/absence
// de signal) ; un membre qui ne matche aucune des 3 compétences nommées atterrit dans le dernier
// cran resté libre par élimination. Vérifié sur un vrai compte (3 membres, chacun avec une
// compétence dominante DIFFÉRENTE parmi les 3 visées) : reproduit exactement l'ordre demandé.
const RJ_CREW_SLOT_ORDER = ['SLOT_A', 'SLOT_B', 'SLOT_C'];
const RJ_CREW_SKILL_KEY = {
  PILOTING: 'piloting', GUNNERY: 'gunnery', ENGINEERING: 'repair', COMBAT: 'combat', SURVIVABILITY: 'endurance',
};
const RJ_CREW_SLOT_PRIORITY = ['gunnery', 'combat', 'repair'];
// Protoframes de « Jade Shadows: Constellations » — SEULS crewmates dont le nom réel est connu
// d'avance (pas de wordlist procédurale à percer) : le dernier segment de l'`ItemType` nomme le
// SKIN qu'ils portent (celui de la Warframe dont ils sont le Protoframe), jamais leur identité.
// Table volontairement close à ces 2 seuls cas confirmés — jamais étendue par supposition. Sert
// AUSSI à retrouver leur base fixe (`RJ_ELITES`, vérifiée exacte) pour additionner le bonus.
const JADE_SHADOWS_CREW_NAME = {
  AshCrewedCaptainGenerator: 'Ryoku',
  GarudaCrewedCaptainGenerator: 'Vena',
};
const RJ_ELITE_BASE_BY_NAME = new Map(RJ_ELITES.map((e) => [e.name, e.comp]));
export function collectRailjackCrew(inv) {
  const ship = (inv.CrewShips || [])[0];
  const slots = (ship && ship.CrewMembers) || {};
  const byId = new Map();
  for (const c of inv.CrewMembers || []) {
    const oid = c && c.ItemId && c.ItemId.$oid;
    if (oid) byId.set(oid, c);
  }
  // Index ItemId → ItemType sur les tableaux d'équipement déjà établis (arme personnelle du membre).
  const itemTypeById = new Map();
  for (const key of INVENTORY_EQUIP_ARRAYS) {
    for (const it of inv[key] || []) {
      const oid = it && it.ItemId && it.ItemId.$oid;
      if (oid && it.ItemType) itemTypeById.set(oid, it.ItemType);
    }
  }
  const posted = [];
  for (const slotKey of RJ_CREW_SLOT_ORDER) {
    const oid = slots[slotKey] && slots[slotKey].ItemId && slots[slotKey].ItemId.$oid;
    const c = oid ? byId.get(oid) : null;
    if (!c) continue;
    // Nom réel connu SEULEMENT pour les 2 Protoframes Jade Shadows (cf. JADE_SHADOWS_CREW_NAME) —
    // le dernier segment de l'ItemType est le nom du SKIN, jamais celui d'un recrutement Ticker
    // normal (qui reste honnêtement sans nom).
    const seg = typeof c.ItemType === 'string' ? c.ItemType.split('/').pop() : null;
    const name = (seg && JADE_SHADOWS_CREW_NAME[seg]) || null;
    // Base fixe (Protoframe connu) + bonus `Assigned` par-dessus, plafonné au cap réel du jeu
    // (5/skill, jamais observé dépassé) — un recrutement générique (base inconnue) garde le
    // bonus BRUT tel quel, seul chiffre qu'on puisse honnêtement afficher pour lui.
    const base = name ? RJ_ELITE_BASE_BY_NAME.get(name) : null;
    const comp = {};
    for (const [rawKey, appKey] of Object.entries(RJ_CREW_SKILL_KEY)) {
      const bonus = Math.max(0, Number(c.SkillEfficiency && c.SkillEfficiency[rawKey] && c.SkillEfficiency[rawKey].Assigned) || 0);
      comp[appKey] = Math.max(0, Math.min(5, (base ? base[appKey] : 0) + bonus));
    }
    const weaponOid = c.WeaponId && c.WeaponId.$oid;
    const weaponUniqueName = weaponOid ? itemTypeById.get(weaponOid) || null : null;
    const role = RJ_ASSIGNED_ROLE[c.AssignedRole] || null;
    posted.push({ comp, weaponUniqueName, name, role });
  }
  // Glouton : pour chaque compétence visée (dans l'ordre), retire du pool le membre restant qui
  // la porte le plus haut (>0 requis — sinon le cran reste vide pour l'élimination finale).
  const pool = posted.slice();
  const ordered = [];
  for (const key of RJ_CREW_SLOT_PRIORITY) {
    let bestIdx = -1, bestVal = 0;
    pool.forEach((m, i) => { if (m.comp[key] > bestVal) { bestVal = m.comp[key]; bestIdx = i; } });
    ordered.push(bestIdx >= 0 ? pool.splice(bestIdx, 1)[0] : null);
  }
  // Élimination : les membres jamais choisis (aucune des 3 compétences visées comme leur max, ou
  // pool déjà épuisé) comblent les crans restés vides, dans leur ordre A/B/C d'origine.
  for (let i = 0; i < ordered.length && pool.length; i++) if (!ordered[i]) ordered[i] = pool.shift();
  while (ordered.length < 3) ordered.push(null);
  return ordered;
}
