// src/weapon-passives.mjs — traits/passifs INNÉS d'une arme (2026-09-05, demandé « les traits
// passifs exclusifs aux armes sont-ils pris en compte ? »). Module PUR (testé
// test/weapon-passives.test.mjs) : parse le wikitexte brut de wiki.warframe.com/w/Weapons/Passives
// (`?action=raw`) — SEULE source structurée (ni WFCD ni l'export DE ne modélisent ces mécaniques,
// vérifié : `item.abilities` de WFCD ne porte que les 4 aptitudes castées d'une Warframe, rien
// côté armes). Une page UNIQUE agrège TOUTES les armes (Primary/Secondary/Melee/Exalted/Incarnon,
// ~400 armes/790 lignes de passif au 2026-09-05), pas une page par arme — un seul fetch suffit.
//
// Format (tabber MediaWiki imbriqué, catégorie > sous-type > tableau) :
//   {{!-!}}Primary=              (catégorie de haut niveau : Primary/Secondary/Melee/Exalted/Incarnon)
//   |-|Bow=                      (sous-type, ignoré ici — pas utile pour un lookup par nom d'arme)
//   {| class="wikitable" ... |}  (tableau : 1 ligne = 1+ armes PARTAGEANT le même texte de passif)
//   | {{Weapon|Cernos Prime}}
//   |
//   * '''[Headshot]''' Deals '''+50%''' bonus damage on headshots.
//   * '''[On Kill]''' Ragdolls targets...
// `[Tag]` est une puce d'ACTIVATION (« Always Active », « Headshot », « On Kill », « Charged
// Shot », « Warframe Synergy »…) — PAS un vocabulaire fixe, tout ajout futur du wiki apparaît tel
// quel (le tag n'est qu'une ÉTIQUETTE affichée + un déclencheur de traitement conditionnel côté
// buildstats.mjs, jamais une liste de valeurs codées en dur ici). Une ligne SANS balise `[Tag]` en
// tête est traitée comme « Always Active » par convention (rare — la quasi-totalité des lignes du
// wiki en portent une).
//
// Sections exclues (méta, pas des données de passif vérifiées — la page elle-même le précise) :
// « Under Question » (« excluded from Overview counts... until confirmed »), « Passive
// Archetypes » (index thématique, pas par arme), « Notes »/« Disclaimer »/« See Also ».

const CATEGORY_START = '{{!-!}}Primary=';
const CATEGORY_END = '== Under Question ==';

// Wikitexte d'une clause → texte lisible (gras/templates/liens retirés). `{{D|Toxin}}` = type de
// dégât (macro couleur du wiki) ; `{{WF|Gauss}}` = lien vers une Warframe (garde juste son nom,
// pertinent pour les clauses « Warframe Synergy » qui NOMMENT une frame précise).
function cleanPassiveText(s) {
  return String(s)
    .replace(/\{\{D\|([^}]+)\}\}/g, '$1')
    .replace(/\{\{WF\|([^}|]+)(?:\|[^}]*)?\}\}/g, '$1')
    .replace(/'''/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/''/g, '')
    .trim();
}

// Une puce nettoyée → {tag, text}. `[Tag1] [Tag2] Texte` (rare, ex. Incarnon « [Alternate Fire
// Gauge] [Alternate Fire] ») fusionne les 2 balises (« Tag1 / Tag2 ») plutôt que d'en perdre une.
function splitTag(cleaned) {
  const m = cleaned.match(/^\[([^\]]+)\]\s*(?:\[([^\]]+)\]\s*)?(.+)$/);
  if (!m) return { tag: 'Always Active', text: cleaned };
  return { tag: m[2] ? `${m[1]} / ${m[2]}` : m[1], text: m[3] };
}

// Wikitexte COMPLET de la page → Map<nom d'arme (casse du wiki), [{tag,text},...]>. Plusieurs
// noms sur une même ligne (`{{Weapon|A}}, {{Weapon|B}}`) reçoivent le MÊME texte — le wiki les
// groupe ainsi précisément parce qu'ils partagent le passif à l'identique (Prime/Vandal/variantes).
export function parseWeaponPassivesWiki(wt) {
  const text = String(wt || '');
  const startIdx = text.indexOf(CATEGORY_START);
  if (startIdx < 0) return new Map(); // page inattendue → repli silencieux, jamais un crash
  const endIdx = text.indexOf(CATEGORY_END);
  const body = endIdx > startIdx ? text.slice(startIdx, endIdx) : text.slice(startIdx);

  const result = new Map();
  let pendingNames = null;
  for (const line of body.split('\n')) {
    const rowMatch = line.match(/^\|\s*(\{\{Weapon\|.+)$/);
    if (rowMatch) {
      const names = [...rowMatch[1].matchAll(/\{\{Weapon\|([^}|]+)(?:\|[^}]*)?\}\}/g)].map((m) => m[1].trim());
      if (names.length) pendingNames = names;
      continue;
    }
    const bulletMatch = line.match(/^\*\s*(.+)$/);
    if (bulletMatch && pendingNames) {
      const { tag, text: clauseText } = splitTag(cleanPassiveText(bulletMatch[1]));
      for (const name of pendingNames) {
        if (!result.has(name)) result.set(name, []);
        result.get(name).push({ tag, text: clauseText });
      }
      continue;
    }
    // Fin de ligne de tableau (`|-` ou `|}`) : la prochaine puce, s'il y en a une avant le prochain
    // nom d'arme, n'appartient à personne — évite qu'un texte orphelin (en-tête de tableau, note)
    // ne s'accroche par erreur aux dernières armes lues.
    if (/^\|[-}]/.test(line)) pendingNames = null;
  }
  return result;
}

// `item.weapon_passive` (colonne JSON à part, cf. src/db.mjs) fusionné dans l'objet `base_stats`
// exposé au front — PAS stocké dans `base_stats` lui-même (recalculé par mod/rang, `weapon_passive`
// ne l'est pas). Un seul point d'entrée partagé par les 3 endroits serveur qui construisent
// `base_stats` pour le front (routes/catalog.mjs `GET /api/items/:id`, server.mjs `loadoutBuild`/
// `getSharedBuild`) — jamais dupliqué 3 fois. `baseStatsObj` = déjà parsé (safeJsonObj) par
// l'appelant, ou `null` (préserve le contrat existant « null, jamais {} » — cf. commentaire
// routes/catalog.mjs : un `{}` truthy activerait à tort le panneau de stats sur un item qui n'en a
// pas). `weaponPassiveRaw` = valeur BRUTE de la colonne (déjà stringifiée JSON ou `null`).
export function mergeWeaponPassive(baseStatsObj, weaponPassiveRaw) {
  if (!baseStatsObj) return baseStatsObj;
  if (!weaponPassiveRaw) return baseStatsObj;
  let parsed;
  try { parsed = JSON.parse(weaponPassiveRaw); } catch { return baseStatsObj; }
  if (!Array.isArray(parsed) || !parsed.length) return baseStatsObj;
  return { ...baseStatsObj, weaponPassive: parsed };
}
