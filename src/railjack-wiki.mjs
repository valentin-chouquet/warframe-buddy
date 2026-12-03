// src/railjack-wiki.mjs — Lecture des sources WIKI du Railjack (module PUR, testé).
//
// Le Railjack est le seul contenu majeur que ni l'export DE ni WFCD ne décrivent utilement :
// ses armements ne figurent dans aucun Export*.json exploitable et WFCD ne les publie pas. Le
// wiki est donc la SEULE source — même situation que la console d'arcanes (Module:Arcane/data).
//
// Ces fonctions ne font QUE transformer du texte/AST déjà téléchargé en lignes prêtes pour la
// base : aucun réseau, aucune DB. scripts/enrich-official.mjs les appelle avec ce qu'il a
// téléchargé, test/railjack-wiki.test.mjs les appelle avec des extraits réels figés.
//
// Sources :
//   - Module:Weapons/data/railjack → une entrée par variante concrète (« Zetki Apoc Mk IV »).
//   - Reactor / Engines / Plating / Shield Array → tables de tier + traits uniques Mk III.
//   - Plexus Mods → le classement Integrated / Battle / Tactical des mods du Plexus.
import { RJ_HOUSES, rjArmHouses, rjArmMks } from './railjack.mjs';

// ---------- Helpers wikitext ----------
// Retire le balisage de PRÉSENTATION d'une cellule : {{Text|Couleur|X}} → X, liens, fichiers,
// gras. Les tables de composant colorent leurs valeurs (vert = meilleure maison) — c'est de la
// mise en forme, pas de la donnée.
export function cleanWikiCell(s) {
  return String(s || '')
    .replace(/\{\{Text\|[^|}]*\|([^}]*)\}\}/g, '$1')
    .replace(/\[\[File:[^\]]*\]\]/g, '')
    .replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/'''/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}
// « 40-60% » → {min:40,max:60,unit:'%'} ; « 1,500 » → {min:1500,max:1500,unit:''} ;
// « 0.30 - 0.60x » → {min:0.3,max:0.6,unit:'x'}. `raw` reste la chaîne affichable telle quelle :
// les unités du wiki sont hétérogènes (%, x, s, m/s, rien) et l'UI montre `raw`, pas les bornes.
export function parseWikiRange(raw) {
  const s = cleanWikiCell(raw);
  if (!s) return null;
  const num = (t) => Number(String(t).replace(/[, ]/g, ''));
  // `[a-zA-Z%]*` optionnel entre le 1er nombre et le tiret : certaines tables de composant
  // (Shield Array) répètent l'unité SUR LES DEUX BORNES (« 1.00s - 4.00s », « 10% - 12% »)
  // plutôt qu'une seule fois en fin de chaîne (« 155 - 160 m/s ») — bug réel corrigé 2026-09-07,
  // trouvé en recoupant les chiffres du panneau de stats Railjack contre une vraie capture :
  // sans ce token, le 1er nombre « colle » son unité (« 1.00s ») et la regex échoue à matcher le
  // tiret qui suit, retombant sur le repli « valeur unique » (min=max=1re borne, unité = tout le
  // reste de la chaîne, « s - 4.00s ») — silencieusement FAUX (`max` jamais atteint).
  const m = s.match(/^([\d.,]+)\s*[a-zA-Z%]*\s*[-–]\s*([\d.,]+)\s*(.*)$/);
  if (m) return { raw: s, min: num(m[1]), max: num(m[2]), unit: m[3].trim() };
  const one = s.match(/^([\d.,]+)\s*(.*)$/);
  if (one) return { raw: s, min: num(one[1]), max: num(one[1]), unit: one[2].trim() };
  return { raw: s, min: null, max: null, unit: '' };
}
// Extrait une section `<section begin=X />…<section end=X />` : les pages de composant exposent
// leurs tables ainsi, pour être transcluses dans Railjack/Components.
// Le nom est tantôt nu, tantôt entre guillemets — le wiki n'est pas homogène (piège vérifié :
// Plating ferme sur `<section end="tierlist" />` là où Reactor/Engines/Shield Array ferment sur
// `<section end=tierlist />`, et exiger la forme nue rendait la table de Plating INTROUVABLE,
// donc l'onglet muet sur ce seul composant). D'où les guillemets optionnels des deux côtés.
export function wikiSection(wt, name) {
  const tag = (kind) => `<section ${kind}="?${name}"?\\s*/>`;
  const re = new RegExp(`${tag('begin')}([\\s\\S]*?)${tag('end')}`);
  return String(wt || '').match(re)?.[1] || '';
}

// ---------- Armements ----------
// AST du module Lua (déjà converti en objet JS) → lignes rj_armament. Le MODÈLE
// (src/railjack.mjs) fait foi sur ce qui existe : une famille inconnue, ou une combinaison
// maison/MK que le modèle refuse (Sigma Mk IV, Zetki Milati…), est sautée plutôt qu'insérée —
// cleanRailjack la rejetterait de toute façon, elle ne serait jamais sélectionnable.
export function rjArmamentRows(data, armSlots, wikiBase) {
  // Un slot à `poolKey` (postes latéraux du Gunner, cf. RJ_ARM_SLOTS) partage le catalogue d'un
  // slot canonique — il n'a AUCUNE identité `arm_slot` propre, jamais assigné ici (sinon, comme
  // ses modèles sont les MÊMES que le slot canonique, une simple Map écraserait l'assignation
  // selon l'ordre d'itération — bug réel vécu : « Zetki Apoc Mk IV » retombait sur le DERNIER
  // slot partageant ce modèle plutôt que 'turret').
  const famSlot = new Map();
  for (const s of armSlots) { if (s.poolKey) continue; for (const m of s.models) famSlot.set(m.name, s.key); }
  const rows = [];
  for (const e of Object.values(data || {})) {
    if (!e || !e.Name) continue;
    // `Family` regroupe les déclinaisons maison/palier d'un même modèle. Le Tunguska Cannon,
    // seul de son espèce, n'en a PAS (vérifié) : son nom EST sa famille — sans ce repli,
    // l'artillerie disparaissait entièrement du catalogue.
    const family = e.Family || e.Name;
    const arm_slot = famSlot.get(family);
    if (!arm_slot) continue;
    // Les entrées NUES (« Apoc » sans palier) sont les gabarits internes du wiki (_IgnoreEntry) :
    // le jeu ne les vend pas. Seule exception, l'artillerie n'a pas de palier du tout.
    const mk = e.Name.match(/\bMk\s+(IV|III|II|I)\s*$/)?.[1] || null;
    const fixed = arm_slot === 'artillery';
    if (!mk && !fixed) continue;
    const house = RJ_HOUSES.find((h) => h !== 'Sigma' && e.Name.startsWith(h + ' ')) || 'Sigma';
    if (!fixed && (!rjArmHouses(arm_slot, family).includes(house) || !rjArmMks(house).includes(mk))) continue;
    const atk = Array.isArray(e.Attacks) ? e.Attacks : [];
    rows.push({
      name: e.Name, family, house, mk: fixed ? null : mk, arm_slot,
      image_name: e.Image || null,
      wiki_url: `${wikiBase}/${encodeURIComponent(String(e.Link || family).replace(/ /g, '_'))}`,
      stats: JSON.stringify({
        accuracy: e.Accuracy ?? null,
        // Une tourelle n'a pas de chargeur mais une jauge de CHALEUR : le wiki la modélise en
        // Magazine + ReloadStyle « Regenerate/Cooldown ». On garde ses mots.
        magazine: e.Magazine ?? null, reload: e.Reload ?? null, reloadStyle: e.ReloadStyle || null,
        ammoType: e.AmmoType || null, trigger: e.Trigger || null,
        attacks: atk.map((a) => ({
          name: a.AttackName || null,
          damage: a.Damage || {},
          total: Object.values(a.Damage || {}).reduce((s, v) => s + (Number(v) || 0), 0),
          crit: a.CritChance ?? null, critMult: a.CritMultiplier ?? null, status: a.StatusChance ?? null,
          fireRate: a.FireRate ?? null, multishot: a.Multishot ?? null, punchThrough: a.PunchThrough ?? null,
          shotType: a.ShotType || null, ammoCost: a.AmmoCost ?? null, falloff: a.Falloff || null,
        })),
      }),
    });
  }
  return rows;
}

// ---------- Résolution unique_name DE (import inventory.json, 2026-09-07) ----------
// Un armement RÉELLEMENT équipé dans un dump d'inventaire authentifié (CrewShips[0].Weapon.*)
// est identifié par son `ItemType` DE brut (ex. `/Lotus/Weapons/CrewShip/Laser/Beam/
// ZektiRailJackBeamWeaponTierD`), jamais par le nom affiché « Zetki Photor Mk IV » que porte
// `rj_armament.name`. `ExportRailjackWeapons.json` (warframe-public-export-plus, même dépôt déjà
// utilisé pour Honoria/Sigils) donne CE unique_name en clé, avec un champ `name` = clé de
// localisation (`dict.en.json`) qui résout en EXACTEMENT le même texte affiché que `rj_armament`
// (« Zetki Photor MK IV », casse de « MK » différente du wiki mais sans conséquence, comparé
// insensible à la casse par l'appelant). Aucune formule DE→famille : on PARSE ce texte affiché
// avec la même grammaire que `rjVariantName` (src/railjack.mjs) EN SENS INVERSE — maison en
// préfixe optionnel (repli Sigma), palier en suffixe optionnel « MK <romain> ».
const MK_ROMAN = { I: 'I', II: 'II', III: 'III', IV: 'IV' };
export function parseRjArmamentDisplayName(disp) {
  const s = String(disp || '').trim();
  const m = s.match(/^(.*?)(?:\s+MK\s+(I{1,3}|IV))?$/i);
  let rest = (m ? m[1] : s).trim();
  const mk = m && m[2] ? MK_ROMAN[m[2].toUpperCase()] || null : null;
  let house = 'Sigma';
  const firstWord = rest.split(' ')[0];
  if (RJ_HOUSES.includes(firstWord)) { house = firstWord; rest = rest.slice(firstWord.length).trim(); }
  return { family: rest, house, mk };
}

// `exportRj` (objet unique_name → {name,…}) + `dict` (clé → texte affiché) → Map('<Famille>|
// <Maison>|<MK ou "">' → unique_name). Une entrée sans `name` résolu, ou dont le nom affiché ne
// contient aucun palier « MK … » alors qu'on en attendait un (page « parente » abstraite du wiki,
// jamais équipée telle quelle en jeu — vérifié : 100% des variantes RÉELLEMENT équipables portent
// un palier), est ignorée : repli honnête, jamais une clé inventée.
export function resolveRjArmamentUniqueNames(exportRj, dict) {
  const out = new Map();
  if (!exportRj || typeof exportRj !== 'object') return out;
  for (const [uniqueName, entry] of Object.entries(exportRj)) {
    const nameKey = entry && entry.name;
    const disp = nameKey ? dict?.[nameKey] : null;
    if (!disp) continue;
    const { family, house, mk } = parseRjArmamentDisplayName(disp);
    if (!family || !mk) continue; // pas de palier reconnu → gabarit abstrait, jamais équipé tel quel
    out.set(`${family}|${house}|${mk}`, uniqueName);
  }
  return out;
}

// ---------- Composants ----------
// Tables de tier : un onglet `|-|Reactor Mk III=` par palier, colonnes = maisons, lignes = stats
// (parfois regroupées par un intertitre « Item Stats » / « Equipped Stats »).
// → Map('<Maison>|<MK>' → [{group,label,raw,min,max,unit}, …]).
export function parseComponentTiers(wt) {
  const out = new Map();
  const tabs = wikiSection(wt, 'tierlist').split(/^\|-\|(.+?)=\s*$/m);
  for (let i = 1; i < tabs.length; i += 2) {
    const mk = tabs[i].match(/\bMk\s+(IV|III|II|I)\s*$/)?.[1];
    if (!mk) continue; // onglet « Reactor » nu (pré-palier) : aucun MK → hors modèle
    const lines = tabs[i + 1].split('\n').map((l) => l.trim());
    let houses = null, group = null;
    for (let k = 0; k < lines.length; k++) {
      const line = lines[k];
      // En-tête de colonnes : la 1re cellule est vide, les suivantes nomment les maisons.
      if (!houses && /\[\[File:House/.test(line)) {
        houses = [];
        for (let h = k; h < lines.length && lines[h].startsWith('!'); h++) {
          const nm = cleanWikiCell(lines[h].replace(/^!\s*(style="[^"]*"\s*\|)?/, ''));
          if (nm) houses.push(nm);
        }
        continue;
      }
      const grp = line.match(/^!\s*\|\|\s*colspan="\d+"\s*\|\s*(.+)$/);
      if (grp) { group = cleanWikiCell(grp[1]) || null; continue; }
      if (!houses || !line.startsWith('!')) continue;
      const label = cleanWikiCell(line.replace(/^!\s*(style="[^"]*"\s*\|)?/, ''));
      const values = lines[k + 1];
      if (!label || !values || !values.startsWith('|')) continue;
      const cells = values.replace(/^\|/, '').split('||');
      houses.forEach((house, ci) => {
        const v = parseWikiRange(cells[ci]);
        if (!v) return;
        const key = `${house}|${mk}`;
        if (!out.has(key)) out.set(key, []);
        out.get(key).push({ group, label, ...v });
      });
    }
  }
  return out;
}
// Traits uniques (Mk III seulement) : table Maison / Composant / Trait → Map(maison → [texte]).
export function parseComponentTraits(wt) {
  const out = new Map();
  const rows = wikiSection(wt, 'traits').split(/^\|-\s*$/m);
  for (const r of rows) {
    const cells = r.split('\n').map((l) => l.trim())
      .filter((l) => l.startsWith('|') && !l.startsWith('|}') && !l.startsWith('|-'))
      .map((l) => cleanWikiCell(l.replace(/^\|\s*/, '')));
    if (cells.length < 3) continue;
    const house = cells[0], trait = cells[2];
    if (!RJ_HOUSES.includes(house) || !trait) continue;
    if (!out.has(house)) out.set(house, []);
    out.get(house).push(trait);
  }
  return out;
}

// ---------- Mods Plexus ----------
// Page « Plexus Mods » : sections ==Integrated== / ==Battle== / ==Tactical==, chacune découpée en
// onglets (`Nom=`) qui listent leurs mods en {{M|Nom}}. L'onglet donne le GROUPE : thème pour les
// Integrated (Turrets, Engines, Faction…), palier de slot pour les Battle/Tactical
// (Defensive/Offensive/Super). Module:Avionics/data ferait doublon mais il est PÉRIMÉ (il liste
// encore les avioniques d'avant le Plexus et ignore 15 mods actuels — vérifié) : on l'ignore.
// → Map(nom minuscule → {type, group}).
export function parsePlexusMods(wt) {
  const out = new Map();
  const secs = String(wt || '').split(/^==\s*([^=]+?)\s*==\s*$/m);
  for (let i = 1; i < secs.length; i += 2) {
    const type = secs[i].toLowerCase();
    if (!['integrated', 'battle', 'tactical'].includes(type)) continue;
    const tabs = secs[i + 1].split(/^([A-Za-z][A-Za-z '’]*)=\s*$/m);
    for (let t = 1; t < tabs.length; t += 2) {
      const tab = tabs[t].trim();
      const group = type === 'integrated' ? tab : tab.toLowerCase();
      for (const m of tabs[t + 1].matchAll(/\{\{M\|([^}|]+)/g)) {
        const name = m[1].trim();
        if (name) out.set(name.toLowerCase(), { type, group });
      }
    }
  }
  return out;
}
