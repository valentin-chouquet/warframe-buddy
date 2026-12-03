// src/warframe-passives.mjs — passif INNÉ d'une Warframe (2026-09-05, 2e moitié de « les traits
// passifs exclusifs aux armes/Warframes sont-ils pris en compte ? », suite de src/weapon-passives.mjs).
// Module PUR (testé test/warframe-passives.test.mjs). Contrairement aux armes (une page wiki
// UNIQUE agrège tout), AUCUNE page n'agrège les passifs de Warframe — chaque frame a sa propre
// page `<Frame>/Abilities`, section « Passive », qui TRANSCLUT presque toujours (64/65 vérifiées
// sur les 66 frames du catalogue) une sous-page dédiée `<Frame>/Abilities/Passive` (Ash seule a le
// texte inline directement sur `/Abilities`, sans sous-page) — 2 fetches par frame, tous deux
// BATCHABLES via `fetchWikitextBatch` déjà existant (le 2e batch ne vise que les frames qui
// transcluent réellement, connu après le 1er).
//
// Format de sous-page : un simple bloc de prose (une frame = 1 seul passif, ex. Ash/Frost/Temple),
// ou un TABBER listant plusieurs traits nommés — 3 syntaxes wiki ÉQUIVALENTES rencontrées dans la
// nature (~20/64 frames), toutes normalisées vers `|-|Nom=` avant découpage :
//   `{{#tag:tabber|{{!-!}} Nom = …}}`   (majorité, template moderne)
//   `{{#tag:tabber|{{!}}-{{!}} Nom = …}}` (alias équivalent, templates bruts au lieu du raccourci)
//   `<tabber>|-|Nom=…</tabber>`         (syntaxe native historique, encore utilisée — ex. Lavos)
// Onglets EXCLUS car pas un vrai trait de jeu : « Augment » (transclut la page d'un mod déjà suivi
// ailleurs dans l'app, cf. onglet Mods — pas le passif lui-même) et « Bugs »/« Known Bugs » (liste
// de bugs wiki, pas une mécanique). Le reste s'affiche TEL QUEL, vocabulaire libre par frame (comme
// les armes : jamais une liste de tags codée en dur).
//
// Unconditionnel/conditionnel : un bloc SANS tabber (frame à passif unique) est TOUJOURS actif en
// jeu → unconditionnel (plié dans le panneau de BASE si une clause chiffrée matche un champ
// modélisé de `computeFrameStats`). Un onglet de TABBER décrit une variante/état que l'app ne peut
// jamais savoir actif (élément choisi de Chroma, forme Jour/Nuit d'Equinox, mécanique annexe d'un
// compagnon-ombre…) → toujours CONDITIONNEL (même traitement que les évolutions Incarnon), montré
// en texte complet dans tous les cas — la classification ne change QUE le fold numérique, jamais
// l'affichage.
//
// Cas particulier vérifié : Excalibur Umbra n'a PAS sa propre page `/Abilities` (`Excalibur_Umbra`
// redirige vers `Excalibur/Umbra`, sans section Passive exploitable) — son passif de sentience vit
// en réalité comme un ONGLET du tabber `Excalibur/Abilities/Passive` lui-même (« Umbra's
// Sentience »). `WARFRAME_PASSIVE_ALIAS` route Excalibur Umbra vers la page Excalibur ; le texte
// de l'onglet « Swordsmanship » nomme EXPLICITEMENT Excalibur/Excalibur Prime (jamais Umbra) → lu
// tel quel plutôt que supposé partagé : Excalibur Umbra ne garde QUE les onglets nommant Umbra,
// Excalibur lui-même garde l'inverse (tous SAUF ceux nommant Umbra).

export const WARFRAME_PASSIVE_ALIAS = { 'Excalibur Umbra': 'Excalibur' };

const EXCLUDED_TAB_RE = /^(augment|bugs|known bugs)$/i;
const INFOBOX_LEAK_RE = /^[A-Za-z]{0,20}=?\s*(WarframeInfobox|CompanionBox)\|/i;
// Séparateur de tab, les 3 syntaxes réelles normalisées en une seule regex (voir commentaire ci-dessus).
const TAB_SPLIT_RE = /(?:\{\{!-!\}\}|\{\{!\}\}-\{\{!\}\}|\|-\|)\s*([^=\n]+?)\s*=\s*\n?/g;

// Templates qu'on retire ENTIÈREMENT (infobox/formule/transclusion — jamais de la prose de trait),
// nom reconnu sur la 1ʳᵉ lettre après `{{` (insensible casse, avec ou sans `:`/`|` derrière) : gros
// blocs de données structurées (`WarframeInfobox`/`CompanionBox`, la fiche d'un compagnon-ombre
// annexe type Venari/Sevagoth's Shadow), illustrations de formule (`Math`/`MathText`, un exemple
// chiffré, pas le trait lui-même), transclusion de page (`Transclude`/`main`/`#lst`/`#lsth`, et la
// forme "deux-points" `{{:Page|...}}`), et le séparateur vide `{{clr}}`.
const DROP_WHOLE_RE = /^(warframeinfobox|companionbox|math|mathtext|transclude|main|#lst|#lsth|clr|:)/i;

// Retire un gabarit `{{...}}` par BALANCED-BRACE (imbrication réelle constatée — ex. un `{{Math|…}}`
// qui contient lui-même des `{{M|X}}` non résolus) : la seule regex `\{\{[^{}]*\}\}` d'une passe
// unique laisse toujours un résidu si le gabarit contient un AUTRE `{{...}}` non déjà aplati. Ici
// on scanne les `{{`/`}}` en profondeur, et pour CHAQUE gabarit top-level trouvé : templates connus
// (D/WF/A/M/…) → remplacés par leur 1ᵉʳ paramètre (le CONTENU interne est d'abord nettoyé
// récursivement, donc un paramètre imbriqué est déjà résolu) ; `DROP_WHOLE_RE` → retiré en bloc ;
// `#tag:tabber` NESTED (ex. Volt « Increasing Damage »/Lavos, un sous-tabber DANS un trait) →
// APLATI : les séparateurs d'onglets internes deviennent un simple saut de ligne, le nom d'onglet
// interne est perdu (reste conceptuellement DANS le trait parent) plutôt que de dupliquer la
// hiérarchie — un choix de simplicité assumé, jamais un trait perdu ; tout gabarit non reconnu
// restant → retiré en repli (mieux qu'un `{{Chose|X}}` brut affiché au joueur).
function stripTemplates(s) {
  let text = String(s);
  for (let guard = 0; guard < 400; guard++) {
    let depth = 0, start = -1, found = null;
    for (let i = 0; i < text.length - 1; i++) {
      if (text[i] === '{' && text[i + 1] === '{') { if (depth === 0) start = i; depth++; i++; }
      // Un `}}` alors que `depth` est déjà à 0 (une fermeture de tabber IMBRIQUÉ mal appariée,
      // vue en pratique — cf. Uriel/Vythelas) desynchronise sinon le compteur pour TOUT le reste
      // du texte (`depth` passerait négatif et ne retomberait plus jamais pile sur 0 au bon
      // moment, gelant l'écriture de tout gabarit légitime plus loin) : on l'ignore silencieusement
      // plutôt que de laisser `depth` filer sous 0.
      else if (text[i] === '}' && text[i + 1] === '}') { if (depth > 0) { depth--; i++; if (depth === 0 && start >= 0) { found = [start, i + 1]; break; } } else { i++; } }
    }
    if (!found) break;
    const [s0, e0] = found;
    const whole = text.slice(s0, e0);
    const inner = whole.slice(2, -2);
    const bar = inner.indexOf('|');
    const name = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
    let repl;
    if (/^#tag:tabber$/i.test(name)) {
      const body = bar >= 0 ? inner.slice(bar + 1) : '';
      repl = body.replace(TAB_SPLIT_RE, '\n\n');
    } else if (DROP_WHOLE_RE.test(name)) {
      repl = '';
    } else if (/^(D|WF|A|M|Weapon|Arcane|Focus|Resource|Keybind|ver|Pol)$/i.test(name) && bar >= 0) {
      repl = inner.slice(bar + 1).split('|')[0];
    } else if (/^Stat$/i.test(name) && bar >= 0) {
      const parts = inner.slice(bar + 1).split('|');
      repl = /icon=only/i.test(parts[1] || '') ? '' : parts[0];
    } else if (/^Faction$/i.test(name) && bar >= 0) {
      const parts = inner.slice(bar + 1).split('|');
      repl = parts[1] || parts[0];
    } else if (/^E$/i.test(name) && bar >= 0) {
      repl = inner.slice(bar + 1).split('|')[0]; // {{E|Nom}} = lien ennemi/boss
    } else if (/^for$/i.test(name)) {
      repl = ''; // {{for|...}} = bandeau « voir aussi » (hatnote), jamais du contenu de trait
    } else {
      repl = ''; // gabarit non reconnu (rare, ex. {{UpdateMe|...}} éditorial) → retiré en repli
    }
    text = text.slice(0, s0) + repl + text.slice(e0);
  }
  return text;
}

// Wikitexte d'une clause → texte lisible. Vocabulaire plus large que weapon-passives.mjs (prose de
// Warframe plus variée : compétences, ressources, factions, versions, ennemis…), templates résolus
// par `stripTemplates` (imbrication réelle constatée, une seule passe de regex simple ne suffit
// pas). `<math>` (formule LaTeX illustrative, ex. décroissance de Rage de Valkyr) retiré en bloc —
// illisible sans rendu, jamais la valeur du trait lui-même, juste sa dérivation. `<onlyinclude>`/
// `<noinclude>` = balises de TRANSCLUSION MediaWiki (contrôlent ce qui est copié vers une AUTRE
// page), jamais du contenu utilisateur — `onlyinclude` retire seulement ses balises (contenu
// gardé, c'est le CAS NORMAL de toute sous-page de passif), `noinclude` retire tout (métadonnées
// wiki, catégories de maintenance). `[[Category:X]]` retiré ENTIER (classement wiki, jamais un
// texte à afficher — contrairement à un lien normal `[[X|Y]]` où le texte affiché EST pertinent).
function cleanText(s) {
  // Blocs HTML/wiki à retirer AVANT `stripTemplates` — un `<math>` (LaTeX, peut contenir des `{`/
  // `}` isolés qui faussent le compteur de profondeur du scanner de gabarits) ou une longue
  // `<gallery>`/`<ref>` de citation confondait le scanner (guard épuisé avant d'atteindre les
  // VRAIS gabarits `{{M|X}}`/`{{A|X}}` plus loin dans le texte — bug vécu sur Valkyr/Rage).
  const pre = String(s)
    .replace(/<noinclude>[\s\S]*?<\/noinclude>/gi, '')
    .replace(/<\/?onlyinclude>/gi, '')
    .replace(/<math[^>]*>[\s\S]*?<\/math>/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<gallery[^>]*>[\s\S]*?<\/gallery>/gi, '');
  return stripTemplates(pre)
    // Balises HTML/wiki structurelles restantes, sans rapport avec le TEXTE du trait — juste
    // leurs balises retirées (mise en forme neutre pour un lecteur), contenu gardé.
    .replace(/<section\s+(?:begin|end)=[^>]*\/?>/gi, '')
    .replace(/<\/?(?:div|p|tabber)[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\s*\/?>/gi, '')
    .replace(/\[\[Category:[^\]]*\]\]/gi, '')
    .replace(/\[\[File:[^\]]*\]\]/gi, '')
    .replace(/'''/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/''/g, '')
    .replace(/<\/?u>/g, '')
    // Filet final : un `{{`/`}}` isolé restant (artefact source non apparié, cf. Uriel/Vythelas
    // ci-dessus — le scanner l'ignore plutôt que de planter dessus, mais le laisse en place) vaut
    // toujours mieux invisible qu'affiché brut au joueur.
    .replace(/\{\{|\}\}/g, '')
    // Résidu d'un tabber NATIF imbriqué dans une infobox (ex. Sevagoth/Khora : un carnet
    // « Vanilla=…WarframeInfobox…|-|Prime=… » décrivant la fiche d'un compagnon-ombre annexe,
    // 2 niveaux d'imbrication sous une balise `<tabber>` que ce module n'a pas cherché à
    // re-découper — hors scope, l'infobox elle-même est déjà droppée) — un « Mot= » isolé en
    // tête de texte n'arrive JAMAIS dans une vraie phrase de passif, seul signe fiable du résidu.
    .replace(/^[A-Za-z][A-Za-z0-9' -]{0,20}=\s*/, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Balise `==Passive==`/`===Passive===` (niveau variable, cf. Equinox/Chroma en 3 égals contre Ash
// en 2) → texte jusqu'au prochain en-tête wiki (niveau quelconque). `null` si absente/page vide.
export function extractPassiveSection(abilitiesWt) {
  const text = String(abilitiesWt || '');
  // En 2 temps plutôt qu'une seule regex avec `\Z` (BUG vécu : `\Z` n'existe pas en JS — traité
  // comme le caractère littéral "Z", qui matchait par accident le "Z" de "Zephyr" dans le nom de
  // la sous-page transcluse et tronquait la capture à "{{Transclude|"). `$` seul (sans `/m`) sur
  // le RESTE du texte donne la vraie fin de chaîne sans ce piège.
  const startM = /^=+\s*Passive\s*=+\s*$/m.exec(text);
  if (!startM) return null;
  const rest = text.slice(startM.index + startM[0].length);
  const nextM = /^=+[^=].*=+\s*$/m.exec(rest);
  const body = (nextM ? rest.slice(0, nextM.index) : rest).trim();
  return body || null;
}

// Section Passive → soit une transclusion `{{Transclude|X}}` (nom de la sous-page à fetcher en
// 2e temps), soit du texte déjà exploitable directement (Ash seule, aucune sous-page nécessaire).
export function passiveTranscludeTarget(passiveSection) {
  if (!passiveSection) return null;
  const m = /^\{\{Transclude\|([^}|#]+)/.exec(passiveSection);
  return m && passiveSection.length < 200 ? m[1].trim() : null;
}

// Contenu d'une sous-page (ou d'une section Passive inline) → [{tag,text}]. Détecte un tabber
// (3 syntaxes, cf. en-tête) ; sans tabber, un seul trait nommé « Passive ». `unconditional` marque
// le SEUL cas où l'app peut fonder un fold numérique sans deviner un état de jeu inconnu.
export function parsePassiveContent(wt) {
  const text = String(wt || '');
  const positions = [];
  let m;
  TAB_SPLIT_RE.lastIndex = 0;
  while ((m = TAB_SPLIT_RE.exec(text))) positions.push({ tag: m[1].trim(), start: m.index, contentStart: m.index + m[0].length });
  if (!positions.length) {
    const cleaned = cleanText(text);
    return cleaned ? [{ tag: 'Passive', text: cleaned, unconditional: true }] : [];
  }
  const out = [];
  // Certaines frames (Frost/Temple) ont un passif UNIQUE en prose AVANT un tabber sans rapport
  // (souvent l'onglet « Augment » du mod associé) — ce préambule est le VRAI passif, jamais un
  // reliquat de balisage (`<div ...>`/`{{#tag:tabber|` seuls, cleanText les réduit à rien).
  //
  // Piège vérifié (Volt) : la syntaxe MediaWiki réelle du tabber ne répète PAS le séparateur
  // avant le 1ᵉʳ onglet (`{{#tag:tabber|Nom1=…{{!-!}}Nom2=…}}`) — certaines pages (Chroma/Equinox)
  // le font quand même par convention locale (redondant mais inoffensif), d'AUTRES (Volt) suivent
  // la syntaxe stricte, ce qui fait que le « 1ᵉʳ onglet » (ex. « Info ») n'a AUCUNE frontière
  // détectable par `TAB_SPLIT_RE` et se retrouve fondu dans le préambule avec le VRAI texte du
  // passif juste avant lui. Détecté en cherchant l'ouverture du wrapper (`{{#tag:tabber|`/
  // `<tabber>`) : si elle tombe AVANT `positions[0]`, tout ce qui suit son ouverture (jusqu'à
  // `positions[0]`) est le 1ᵉʳ onglet SANS préfixe (nom extrait s'il y en a un, sinon onglet
  // ignoré plutôt qu'un texte tronqué affiché comme "Passive") — seul ce qui précède l'ouverture
  // est le VRAI préambule inconditionnel.
  const wrapperM = /\{\{#tag:tabber\||<tabber>/i.exec(text.slice(0, positions[0].start));
  const preambleEnd = wrapperM ? wrapperM.index : positions[0].start;
  const preambleWt = text.slice(0, preambleEnd)
    .replace(/<\/?div[^>]*>/gi, '')
    .replace(/\{\{#tag:tabber\|\s*$/i, '');
  const preamble = cleanText(preambleWt);
  if (preamble) out.push({ tag: 'Passive', text: preamble, unconditional: true });
  if (wrapperM) {
    const leadWt = text.slice(preambleEnd + wrapperM[0].length, positions[0].start);
    const leadName = /^\s*([^=\n]{1,60}?)\s*=\s*\n?/.exec(leadWt);
    if (leadName && !EXCLUDED_TAB_RE.test(leadName[1].trim())) {
      const cleaned = cleanText(leadWt.slice(leadName[0].length));
      if (cleaned) out.push({ tag: leadName[1].trim(), text: cleaned, unconditional: false });
    }
  }
  for (let i = 0; i < positions.length; i++) {
    const { tag, contentStart } = positions[i];
    if (EXCLUDED_TAB_RE.test(tag)) continue;
    const end = i + 1 < positions.length ? positions[i + 1].start : text.length;
    // Fermeture du wrapper de tabber (`}}` du `{{#tag:tabber|`, `</div>` du conteneur optionnel) :
    // UN SEUL passage, jamais 2 replace indépendants — sinon un `}}` de fin de contenu LÉGITIME
    // (ex. un `{{#lsth:...}}` propre dont la fermeture tombe juste avant celle du wrapper) se fait
    // manger par le 2ᵉ replace en plus du vrai wrapper (bug vécu, cf. Garuda's Talons).
    const raw = text.slice(contentStart, end).replace(/(?:\}\}|<\/tabber>)\s*(?:<\/div>\s*)?$/, '');
    const cleaned = cleanText(raw);
    // Onglet qui n'est QUE l'appel corrompu d'une infobox de compagnon annexe (ex. Sevagoth's
    // Shadow / Venari) : un `WarframeInfobox`/`CompanionBox` niché dans un tabber NATIF lui-même
    // niché dans CET onglet — 2 niveaux d'imbrication que `stripTemplates` (balanced-brace, mais
    // sensible aux accolades isolées mal appariées à cette profondeur) ne résout jamais proprement,
    // cf. commentaire de `stripTemplates`. Rien à afficher de toute façon (l'infobox est un tableau
    // de données de fiche, pas une phrase de trait) → onglet DROPPÉ plutôt qu'un texte tronqué.
    if (INFOBOX_LEAK_RE.test(cleaned)) continue;
    if (cleaned) out.push({ tag, text: cleaned, unconditional: false });
  }
  return out;
}

// Nom de page wiki (alias résolu) pour une frame — clé de lookup dans les 2 batches de fetch.
export function warframePassivePage(baseName) {
  return WARFRAME_PASSIVE_ALIAS[baseName] || baseName;
}

// Filtre les onglets d'un tabber PARTAGÉ (Excalibur/Excalibur Umbra) selon qui est explicitement
// nommé dans le TEXTE de l'onglet — jamais une supposition de partage, cf. commentaire d'en-tête.
export function filterSharedPageEntries(baseName, entries) {
  if (baseName === 'Excalibur Umbra') return entries.filter((e) => /umbra/i.test(e.tag) || /umbra/i.test(e.text));
  if (baseName === 'Excalibur') return entries.filter((e) => !(/umbra/i.test(e.tag) || /\bumbra\b/i.test(e.text)));
  return entries;
}

// Pipeline complet (utilisé par l'enrich ET les tests) : wikitexte de `<Frame>/Abilities` +
// (si transclusion) wikitexte de la sous-page → `[{tag,text,unconditional}]` final pour CE
// base_name (alias/filtrage déjà appliqués).
export function resolveWarframePassive(baseName, abilitiesWt, subpageWt) {
  const section = extractPassiveSection(abilitiesWt);
  if (!section) return [];
  const target = passiveTranscludeTarget(section);
  const raw = target ? subpageWt : section;
  if (!raw) return [];
  const entries = parsePassiveContent(raw);
  return filterSharedPageEntries(baseName, entries);
}

// `item.warframe_passive` (colonne JSON à part) fusionné dans `base_stats` exposé au front — même
// patron que `mergeWeaponPassive` (src/weapon-passives.mjs) : PAS stocké dans `base_stats` lui-même
// (pas recalculé par mod/rang), un seul point d'entrée partagé par les endroits serveur qui
// construisent `base_stats` pour le front. Préserve le contrat `null` (jamais {} truthy).
export function mergeWarframePassive(baseStatsObj, warframePassiveRaw) {
  if (!baseStatsObj) return baseStatsObj;
  if (!warframePassiveRaw) return baseStatsObj;
  let parsed;
  try { parsed = JSON.parse(warframePassiveRaw); } catch { return baseStatsObj; }
  if (!Array.isArray(parsed) || !parsed.length) return baseStatsObj;
  return { ...baseStatsObj, warframePassive: parsed };
}
