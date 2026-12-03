// public/js/bounty-alerts.mjs — module PUR (testé) : logique de correspondance pour l'onglet
// « Bounty Alerts » (Alerts, sous-onglet dédié, 2026-09-13, demandé « configurer une alerte pour
// un style de mission / des objectifs secondaires spéciaux et un palier minimum »). Les règles
// elles-mêmes vivent en base (`user_bounty_alert`, routes/bounty-alerts.mjs) — ce module se
// contente de les faire matcher contre le payload PUBLIC `/api/bounties` (server.mjs getBounties),
// entièrement côté client, même principe que les favoris de Fissures (`prefOf(f.node).favorite`,
// jamais recalculés serveur — cf. worldstate.mjs).

// Libellés des zones (clé BOUNTY_ZONES/EntratiSyndicate côté serveur → nom affiché). Le payload
// live porte déjà `syndicate`/`place` par zone, mais ce module est PUR (aucune dépendance au
// dernier fetch) donc un rule-form doit pouvoir lister les hubs AVANT que /api/bounties n'ait
// répondu. **4ᵉ hub Deimos (2026-09-14, demandé « ajouter aussi les différents types de bounties
// de cetus » ; remplacé Cetus le 2026-09-15, demandé « remplace Cetus par Deimos »)** : source
// DIFFÉRENTE des 3 premiers (worldstate officiel direct, cf. `deimosBountyZone` server.mjs, clé
// réelle `EntratiSyndicate` — DISTINCTE d'`EntratiLabSyndicate`/Cavia ci-dessous, 2 syndicats de
// bounty séparés) — Deimos n'a jamais d'objectif secondaire (`objective` toujours `null` pour ce
// hub), seul le mission style s'y applique ; `matchBountyAlertRule`/`tierMissionTypeText` ci-dessous
// restent 100% génériques, aucun changement nécessaire pour l'accueillir.
export const BOUNTY_HUB_LABEL = {
  ZarimanSyndicate: 'Zariman · The Holdfasts',
  EntratiLabSyndicate: 'Cavia · Sanctum Anatomica',
  HexSyndicate: 'The Hex · Höllvania',
  EntratiSyndicate: 'Deimos · Entrati',
};

// Task de standing syndicale DAILY correspondant à chaque hub (2026-09-17, demandé « colorer une
// ligne task si elle correspond à une custom alert en cours », puis « je veux que le badge Alerts
// change aussi de couleur ») : SEULES les dailies de standing (Holdfasts/Cavia/Hex/Entrati) sont
// réellement gagnées en écrasante majorité via leurs bounties respectives (vérifié contre tout
// `src/tasks-catalog.mjs` — les autres tasks au même hub sont des achats/visites de boutique ou des
// modes DISTINCTS du mode Bounty comme Netracells/Deep Archimedea, cf. bug déjà corrigé). Vit ici
// (module PUR, zéro dépendance) plutôt que dans `tasks.mjs` car DEUX feuilles en ont besoin —
// `tasks.mjs` pour colorer la ligne/puce d'une task, `worldstate.mjs` pour teinter le badge de
// l'onglet Alerts selon que la task correspondante est faite — et une feuille ne peut jamais en
// importer une autre (cf. règle ES modules), seul un module pur partagé le peut. **Bug réel corrigé
// (2026-09-21, signalé « les bounties de Deimos ne s'affichent pas en rouge/vert »)** : Deimos
// (`EntratiSyndicate`) avait été déclaré ici « volontairement ABSENT : aucune daily de standing
// équivalente au catalogue » — FAUX, jamais revérifié depuis l'affirmation d'origine — le catalogue
// porte bien `daily_world_syndicate_entrati` (« Entrati », sous-tâche de `daily_world_syndicate_
// parent`, même forme EXACTE que les 3 autres : Necralisk/Deimos, gagnée via les bounties données
// par Daughter, PAS `daily_world_syndicate_necraloid` — la standing Necraloid de Loid se gagne par
// artisanat/déconstruction à la table de bioingénierie, jamais via une bounty).
export const HUB_TASK_ID = {
  ZarimanSyndicate: 'daily_world_syndicate_holdfasts',
  EntratiLabSyndicate: 'daily_world_syndicate_cavia',
  HexSyndicate: 'daily_world_syndicate_hex',
  EntratiSyndicate: 'daily_world_syndicate_entrati',
};

// Texte de « type de mission » EFFECTIF d'un palier : repli sur le nom du nœud pour les quelques
// paliers Höllvania dont `missionType` est `null` par construction (le nom contient déjà le type,
// ex. « Exterminate: Scaldra ») — même convention que `bountyTierRow`/le popover de tâches déjà
// établis (`t.missionType || t.node`, cf. CLAUDE.md « Bug réel corrigé … BOUNTY_NO_MT »).
export function tierMissionTypeText(tier) {
  return (tier && (tier.missionType || tier.node)) || '';
}

// Chiffres retirés (2026-09-14, découvert en implémentant le catalogue statique d'objectifs) :
// le texte d'un objectif « Destroy |COUNT| backpacks on Scaldra units » embarque le nombre requis
// EN PLEIN MILIEU de la phrase, et ce nombre change selon le palier de difficulté réellement tiré
// (Easy=3, Hard=8…) — une règle créée à partir d'une suggestion catalogue (comptage générique ou
// d'une autre difficulté) ne matcherait alors JAMAIS le même objectif une fois qu'il retombe à un
// autre palier en rotation, un substring littéral échouant dès que le nombre diffère. Les chiffres
// n'apportent rien au sens de la règle (« quel objectif », pas « combien exactement ») → retirés
// des DEUX côtés de la comparaison, substring insensible au comptage.
// Exportée (2026-09-15, bug réel corrigé « doublons dans les objectifs secondaires ») : la MÊME
// normalisation sert aussi à `baObjectivesFor` (worldstate.mjs) pour dédupliquer par FORME plutôt
// que par chaîne exacte — sans ça, un objectif catalogué (texte wiki, casse Title Case) et le MÊME
// objectif VU en direct ce cycle (`t.objective`, casse/comptage réels de DE, ex. « Find a Zarium
// Accolade and take it to Melica » vs « Find A Zarium Accolade And Take It To Melica ») formaient
// 2 entrées distinctes dans un `Set` JS (égalité de chaîne stricte), affichées comme 2 chips
// séparées pour ce qui est littéralement le même objectif.
export const norm = (s) => String(s || '').toLowerCase().replace(/\d+/g, ' ').replace(/\s+/g, ' ').trim();

// Sélection globale avec exclusion (2026-09-14, demandé « possible de faire une sélection
// globale avec exclusion pour les bounties ») : un axe (mission style OU objectif) matche si SA
// valeur spécifique correspond (comme avant), OU — quand aucune valeur spécifique n'est posée
// (« Any ») — si le texte du palier n'est un substring d'AUCUNE entrée de la liste d'exclusion.
// `excludeList` vide/absente = aucune exclusion, le joker « Any » reste total (comportement
// inchangé pour toute règle créée avant ce chantier, ses 2 nouveaux champs sont alors absents).
function matchAxis(specific, excludeList, text) {
  if (specific) return norm(text).includes(norm(specific));
  if (!excludeList || !excludeList.length) return true;
  const t = norm(text);
  return !excludeList.some((x) => t.includes(norm(x)));
}

// Palier minimum : SEUIL (« au moins ce palier ») quand une valeur spécifique est posée, mais une
// exclusion (2026-09-15, demandé « exclude plusieurs éléments de la même catégorie, seulement pour
// les 3 dernières colonnes ») porte une liste de paliers EXACTS à écarter — sémantique différente
// de `matchAxis` (substring), donc fonction dédiée plutôt qu'un réemploi impropre.
function matchMinTierAxis(minTier, minTierExclude, tierNum) {
  if (minTier != null && minTier !== '') return Number(tierNum) >= Number(minTier);
  if (!minTierExclude || !minTierExclude.length) return true;
  return !minTierExclude.map(Number).includes(Number(tierNum));
}

// Une règle matche un palier si CHAQUE filtre renseigné est satisfait (ET logique) ; un filtre
// vide/null/undefined est toujours satisfait (joker). `zoneKey` = clé de zone (BOUNTY_ZONES) du
// palier testé — comparée telle quelle à `rule.hub`.
export function matchBountyAlertRule(rule, tier, zoneKey) {
  if (!rule || !tier) return false;
  if (rule.hub && rule.hub !== zoneKey) return false;
  if (!matchAxis(rule.missionType, rule.missionTypeExclude, tierMissionTypeText(tier))) return false;
  if (!matchAxis(rule.objective, rule.objectiveExclude, tier.objective)) return false;
  if (!matchMinTierAxis(rule.minTier, rule.minTierExclude, tier.tier)) return false;
  return true;
}

// Parcourt tout le cycle de bounties (les 3 zones) et retourne un HIT par palier qui matche AU
// MOINS une règle ACTIVE, chacun annoté des règles qui l'ont fait matcher (pour composer le texte
// du toast/badge sans recalculer ailleurs). `zones` = `data.zones` du payload /api/bounties.
export function matchAllBountyAlerts(rules, zones) {
  const active = (rules || []).filter((r) => r.enabled !== false);
  if (!active.length) return [];
  const out = [];
  for (const z of zones || []) {
    for (const t of z.tiers || []) {
      const hits = active.filter((r) => matchBountyAlertRule(r, t, z.key));
      if (hits.length) out.push({ zoneKey: z.key, syndicate: z.syndicate, tier: t, rules: hits });
    }
  }
  return out;
}

// Résumé lisible d'une règle pour l'affichage (carte de règle sans libellé personnalisé posé par
// l'utilisateur) — reconstruit ce que la règle EXIGE en une phrase courte, jamais vide (une règle
// sans aucun filtre est rejetée à la création côté serveur, cf. routes/bounty-alerts.mjs).
// `tierLabel(n)` optionnel (2026-09-13) : formate le palier minimum — par défaut "tier N+", un
// appelant qui connaît le cycle LIVE (worldstate.mjs, `baTierLabel`) peut y substituer le niveau
// de mobs réel (« Lv 70–90+ »), même convention que le reste de la page (jamais un tier nu affiché
// à l'écran). Reste un paramètre PUR (fonction sans effet de bord) — la testabilité du module
// n'en dépend pas, le repli par défaut couvre déjà tous les tests existants.
// Formatte une liste d'exclusion en phrase « except A, B » (jamais silencieux : une règle « Any
// except X » qui s'afficherait comme « Any bounty » masquerait sa propre restriction). Gabarit
// PAR AXE conservé (pas une fonction générique) pour garder EXACTEMENT le même ordre de mots que
// le cas « valeur spécifique » déjà établi pour chaque axe — « "Rescue" mission » (adjectif après)
// vs « objective "Excavation" » (nom après) sont 2 conventions différentes, déjà en place.
const exceptList = (list) => `except ${list.map((x) => `"${x}"`).join(', ')}`;

export function bountyAlertSummary(rule, tierLabel = (n) => `tier ${n}+`) {
  const bits = [];
  if (rule.hub) bits.push(BOUNTY_HUB_LABEL[rule.hub] || rule.hub);
  if (rule.missionType) bits.push(`"${rule.missionType}" mission`);
  else if (rule.missionTypeExclude && rule.missionTypeExclude.length) bits.push(`any mission ${exceptList(rule.missionTypeExclude)}`);
  if (rule.objective) bits.push(`objective "${rule.objective}"`);
  else if (rule.objectiveExclude && rule.objectiveExclude.length) bits.push(`any objective ${exceptList(rule.objectiveExclude)}`);
  if (rule.minTier != null && rule.minTier !== '') bits.push(tierLabel(Number(rule.minTier)));
  else if (rule.minTierExclude && rule.minTierExclude.length) bits.push(`any level ${exceptList(rule.minTierExclude.map((n) => tierLabel(Number(n))))}`);
  return bits.length ? bits.join(' · ') : 'Any bounty';
}
