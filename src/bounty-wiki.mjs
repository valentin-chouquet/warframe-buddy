// Catalogue type↔objectif des bounties Zariman/Cavia/Höllvania, depuis la table CURÉE
// COMMUNAUTAIRE du wiki (2026-09-14, re-signalé « les objectifs secondaires pour le type de
// mission ne sont pas tous disponibles, c'est donc impossible de prévoir des notifications à
// l'avance ») : le journal OBSERVÉ (`meta.bounty_seen_combos`, server.mjs) ne grandit qu'un cycle
// live à la fois (~2h30/hub) — bien trop lent pour couvrir tous les couples type↔objectif réels
// avant qu'un utilisateur puisse configurer une alerte dessus. Le wiki, lui, documente cette
// correspondance depuis des ANNÉES d'observation communautaire, en table structurée par hub, sur
// LA MÊME page `Bounty` (`wiki.warframe.com/w/Bounty?action=raw`) : chaque ligne = un objectif +
// la/les colonne(s) de type(s) de mission qui peuvent le recevoir (« All », « All (except X) », un
// type unique, ou un type composé « Techrot Exterminate » pour Höllvania). Confirme au passage la
// prémisse de l'utilisateur (« zariman extermination je ne veux pas les secondaires exclusifs au
// void cascade ou flood ») : la table RÉELLE a bien des lignes marquées « Void Armageddon » seul,
// « Void Cascade » seul, etc. — la contrainte existe bel et bien en jeu, elle n'était simplement
// pas encore observable localement.

// Parseur de wikitable MediaWiki GÉNÉRIQUE — pas un parseur MediaWiki complet, ciblé sur le style
// de CETTE page (1 cellule par ligne `|`, header `!`/`!!`, lignes de continuation pour les cellules
// multi-paragraphes comme « Community Notes ») : suffisant pour les 3 tables réelles, vérifié
// dessus dans `test/bounty-wiki.test.mjs`.
export function parseWikiTable(wikitext) {
  const lines = String(wikitext || '').split('\n');
  const header = [];
  const rows = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (/^\{\|/.test(line)) continue;
    if (/^\|\}/.test(line)) break;
    if (/^!/.test(line)) {
      header.push(...line.replace(/^!\s*/, '').split('!!').map((s) => s.trim()));
      continue;
    }
    if (/^\|-/.test(line)) {
      if (cur) rows.push(cur);
      cur = [];
      continue;
    }
    if (/^\|(?!\})/.test(line)) {
      if (!cur) cur = [];
      let cell = line.replace(/^\|\s*/, '');
      // Attribut de cellule (`style="…" |`) précédant le vrai contenu — coupé au dernier `|`.
      const m = cell.match(/^[\w-]+\s*=\s*"[^"]*"(?:\s+[\w-]+\s*=\s*"[^"]*")*\s*\|\s*(.*)$/);
      if (m) cell = m[1];
      cur.push(cell.trim());
      continue;
    }
    // Ligne de continuation d'une cellule multi-paragraphes (ex. puces `*` des Community Notes).
    if (cur && cur.length) cur[cur.length - 1] += (cur[cur.length - 1] ? '\n' : '') + line;
  }
  if (cur) rows.push(cur);
  return { header, rows };
}

// Isole le wikitext de la table « Objectifs et types de mission » d'UN hub : cherche le titre du
// hub (`hubHeadingRe`), puis le sous-titre `===Objectives and Mission Types===` dans SA section
// (bornée par le PROCHAIN titre `==`), puis le 1ᵉʳ bloc de table `{| … |}` qui suit. `null` si la
// page a changé de structure — jamais une exception, le catalogue statique existant reste servi.
export function extractHubTable(pageWikitext, hubHeadingRe) {
  const text = String(pageWikitext || '');
  const hm = hubHeadingRe.exec(text);
  if (!hm) return null;
  const afterHub = hm.index + hm[0].length;
  const nextHubIdx = text.slice(afterHub).search(/^==[^=]/m);
  const hubSection = nextHubIdx === -1 ? text.slice(afterHub) : text.slice(afterHub, afterHub + nextHubIdx);
  const sub = /===\s*Objectives and Mission Types\s*===/i.exec(hubSection);
  if (!sub) return null;
  const afterSub = hubSection.slice(sub.index + sub[0].length);
  const tableStart = afterSub.indexOf('{|');
  if (tableStart === -1) return null;
  const rest = afterSub.slice(tableStart);
  const tableEnd = rest.search(/^\|\}/m);
  return tableEnd === -1 ? rest : rest.slice(0, tableEnd + 2);
}

// Nettoyage commun : wikiliens `[[X|Y]]`→Y / `[[X]]`→X, templates `{{…}}` retirés, gras/italique
// retirés, `<br>`/`<br/>` normalisés en séparateur `|SEP|` (pour découper les types composés
// Höllvania), balises HTML restantes retirées, espaces multiples collapsés.
export function cleanWikiText(s) {
  return String(s || '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/'''?/g, '')
    .replace(/<br\s*\/?>/gi, '|SEP|')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Retire tout comptage/note de palier (« 1 (T1-3) / 2 (T4-5) », « 2/3 », « 9? (T4) »…) d'un texte
// d'objectif déjà nettoyé — le comptage RÉEL varie par palier de difficulté (même raison que le
// `|COUNT|` de la donnée DE live, cf. `bountyCatalog`/server.mjs), la table wiki regroupe parfois
// plusieurs variantes dans UNE cellule séparées par `/` : aucune des deux formes n'a de sens hors
// contexte de rotation → chiffres retirés PARTOUT (même principe que `BOUNTY_OBJ_NORM` côté
// matching, ici appliqué aussi à l'affichage — cohérent avec le catalogue namespace existant qui
// ne montre jamais de `|COUNT|` littéral), le texte restant reste le cœur stable de l'objectif.
export function stripTierCounts(s) {
  return String(s || '')
    .replace(/\d+\??/g, ' ')
    .replace(/\(\s*T\s*[-/]*\s*\)/gi, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s*\/\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Résout la/les colonne(s) « Mission Type » d'une ligne vers un sous-ensemble de `allTypes` (les
// VRAIS noms de type déjà résolus structurellement par `bountyCatalog`, tileset scan — jamais une
// liste devinée ici). Gère : « All » (tout `allTypes`), « All (except X and Y) » (tout SAUF les
// types nommés, matchés en substring insensible à la casse), un type unique, ou plusieurs types
// séparés par `<br>` (Höllvania) — chaque token peut être un libellé COMPOSÉ (« Techrot
// Exterminate ») : matché si un nom de `allTypes` est une sous-chaîne du token (ou l'inverse).
export function resolveMissionTypeCell(rawCell, allTypes) {
  const cleaned = cleanWikiText(rawCell);
  const tokens = cleaned.split('|SEP|').map((t) => t.trim()).filter(Boolean);
  const out = new Set();
  for (const tok of tokens) {
    const allMatch = /^all\b\s*(?:\(\s*except\s+(.*)\)\s*)?$/i.exec(tok);
    if (allMatch) {
      const excluded = allMatch[1]
        ? allMatch[1].split(/\s+and\s+|,\s*/i).map((x) => x.trim().toLowerCase()).filter(Boolean)
        : [];
      for (const t of allTypes) {
        const tl = t.toLowerCase();
        if (!excluded.some((ex) => tl.includes(ex) || ex.includes(tl))) out.add(t);
      }
      continue;
    }
    const tokLower = tok.toLowerCase();
    for (const t of allTypes) {
      const tl = t.toLowerCase();
      if (tokLower.includes(tl) || tl.includes(tokLower)) out.add(t);
    }
  }
  return [...out];
}

// Point d'entrée : wikitext ENTIER de la page `Bounty`, le titre `==…==` du hub visé, et la liste
// des types de mission réels de ce hub (`bountyCatalog`, tileset scan) → `{[missionType]: objectif[]}`
// (objectifs affichables, comptages/paliers retirés, DÉDUPLIQUÉS par forme). `{}` si la table n'a
// pas pu être localisée/parsée — jamais une exception qui casserait `/api/bounties`.
export function parseHubMissionObjectives(pageWikitext, hubHeadingRe, allTypes) {
  const tableWt = extractHubTable(pageWikitext, hubHeadingRe);
  if (!tableWt) return {};
  const { header, rows } = parseWikiTable(tableWt);
  const objIdx = header.findIndex((h) => /^bounty objective$/i.test(h.trim()));
  if (objIdx === -1 || !rows.length) return {};
  // `Bounty Name` (2026-09-15, signalé « Collect Credits proposé sous Exterminate sur Zariman, je
  // crois que c'est exclusif à Höllvania ») : vérifié contre le wikitexte réel — la table Zariman
  // porte bien une ligne « All / Collect ? (T?) Credits », mais son nom ET sa description valent
  // LITTÉRALEMENT `?` (placeholder du wiki pour « donnée totalement inconnue », page marquée
  // `{{UpdateMe|Missing details}}` en tête de section) — SEULE ligne des 3 tables du hub dans ce cas
  // (vérifié par balayage : `grep '^| ?$'` ne matche que ces 2 cellules). Un objectif dont le NOM
  // n'est même pas confirmé n'est pas une donnée fiable à proposer dans le formulaire d'alerte —
  // écarté, jamais un chiffre/texte inventé ou une donnée douteuse présentée comme sûre (règle
  // déjà appliquée ailleurs : disposition/bonus de shard non vérifiés → repli honnête plutôt qu'une
  // valeur affichée à tort). Repli `-1` (colonne absente) laisse la ligne passer, comme avant.
  const nameIdx = header.findIndex((h) => /^bounty name$/i.test(h.trim()));
  const out = {};
  for (const row of rows) {
    if (row.length <= objIdx) continue;
    if (nameIdx !== -1 && cleanWikiText(row[nameIdx] || '') === '?') continue;
    const types = resolveMissionTypeCell(row[0] || '', allTypes);
    if (!types.length) continue;
    const objText = stripTierCounts(cleanWikiText(row[objIdx] || ''));
    if (!objText) continue;
    for (const t of types) {
      const set = out[t] || (out[t] = new Set());
      set.add(objText);
    }
  }
  const flat = {};
  for (const [t, set] of Object.entries(out)) flat[t] = [...set].sort();
  return flat;
}
