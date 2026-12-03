// src/syndicates.mjs — module PUR (testé) : agrégation « qu'est-ce que chaque syndicat
// vend » pour l'onglet Alerts → sous-onglet « Syndicates ».
//
// La donnée existe DÉJÀ dans le catalogue : un mod/arcane vendu par un syndicat porte, dans
// son champ `drops`, une location de la forme « <Syndicat> [(<vendeur>)], <Rang> » (ex.
// « Steel Meridian, General », « The Holdfasts (Cavalero), Fallen »). On fait le chemin
// INVERSE : regrouper les objets PAR syndicat, puis PAR rang de standing quand l'échelle est
// connue. On ne garde que le REVENDABLE (tradable ≠ 0 — filtre les mods K-Drive/stances Conclave
// non échangeables ; NULL = base non ré-enrichie → gardé, repli silencieux façon CLAUDE.md).
//
// Bruit écarté SANS liste noire : les drops de MISSION se déguisent parfois en syndicat
// (« Saturn/Lunaro (Conclave), Rotation A », « Nokko: … (Steel Path), Rotation B »). Leur tête
// (après retrait du « (vendeur) ») n'est PAS dans SYNDICATE_VENDORS → écartée d'office. Seule
// la tête « Conclave » nue (offres de standing de Teshin) est retenue.

// Tête de syndicat canonique → libellé + emblème + échelle de rangs. L'ORDRE des clés = ordre
// d'affichage. Icônes factions dans /icons/syndicates/, hubs dans /tasks-icons/ (mêmes assets
// que les tâches quotidiennes) ; `icon:null` → monogramme d'initiales côté front (garde-fou : les
// 17 syndicats ont désormais une icône). Les icônes de hubs sont des silhouettes NOIRES et celles
// de factions des BLANCHES — le front les uniformise en blanc (`filter:brightness(0) invert(1)`).
//
// `ranks` = échelle de standing du BAS vers le HAUT (le rang réel où l'objet se débloque sert
// à le grouper). Absent (Cephalon Simaris = « rangs » = noms d'offres, pas des tiers ; Ventkids
// = titres incertains ; Kahl = un seul rang) → la maison s'affiche à plat, sans groupes.
export const SYNDICATE_VENDORS = {
  'Steel Meridian':      { display: 'Steel Meridian',      icon: '/icons/syndicates/steel-meridian.png',    ranks: ['Brave', 'Valiant', 'Defender', 'Protector', 'General'] },
  'Arbiters of Hexis':   { display: 'Arbiters of Hexis',   icon: '/icons/syndicates/arbiters-of-hexis.png',  ranks: ['Principled', 'Authentic', 'Lawful', 'Crusader', 'Maxim'] },
  'Cephalon Suda':       { display: 'Cephalon Suda',       icon: '/icons/syndicates/cephalon-suda.png',      ranks: ['Competent', 'Intriguing', 'Intelligent', 'Wise', 'Genius'] },
  'The Perrin Sequence': { display: 'The Perrin Sequence', icon: '/icons/syndicates/perrin-sequence.png',    ranks: ['Associate', 'Senior Associate', 'Executive', 'Senior Executive', 'Partner'] },
  'Red Veil':            { display: 'Red Veil',            icon: '/icons/syndicates/red-veil.png',           ranks: ['Respected', 'Honored', 'Esteemed', 'Revered', 'Exalted'] },
  'New Loka':            { display: 'New Loka',            icon: '/icons/syndicates/new-loka.png',           ranks: ['Humane', 'Bountiful', 'Benevolent', 'Pure', 'Flawless'] },
  'Cephalon Simaris':    { display: 'Cephalon Simaris',    icon: '/tasks-icons/syndicates_IconSimaris.png' },
  'Conclave':            { display: 'Conclave (Teshin)',   icon: '/icons/syndicates/conclave.png',           ranks: ['Mistral', 'Tempest', 'Storm', 'Whirlwind', 'Hurricane', 'Typhoon'] },
  'Ostron':              { display: 'Ostron',              icon: '/tasks-icons/syndicates_IconCetusElder.png', ranks: ['Visitor', 'Trusted', 'Surefoot', 'Kin', 'Family'] },
  'Solaris United':      { display: 'Solaris United',      icon: '/tasks-icons/syndicates_SolarisUnited1.png', ranks: ['Outworlder', 'Rapscallion', 'Doer', 'Cove', 'Old Mate'] },
  'Vox Solaris':         { display: 'Vox Solaris',         icon: '/tasks-icons/syndicates_IconSolaris.png',  ranks: ['Operative', 'Agent', 'Hand', 'Instrument', 'Shadow'] },
  'The Quills':          { display: 'The Quills',          icon: '/tasks-icons/syndicates_TheQuillsSigil.png', ranks: ['Cursory', 'Adherent', 'Observer', 'Instrument', 'Architect'] },
  'The Holdfasts':       { display: 'The Holdfasts',       icon: '/tasks-icons/syndicates_TheHoldfastsIcon.png', ranks: ['Fallen', 'Guardian', 'Watcher', 'Angel', 'Seraph'] },
  'Entrati':             { display: 'Entrati',             icon: '/tasks-icons/syndicates_IconEntrati.png',  ranks: ['Stranger', 'Acquaintance', 'Associate', 'Friend', 'Old Friend', 'Family'] },
  'NecraLoid':           { display: 'Necraloid',           icon: '/tasks-icons/syndicates_Loid.png',         ranks: ['Clearance Modus', 'Clearance Odima'] },
  'Ventkids':            { display: 'Ventkids',            icon: '/tasks-icons/syndicates_FactionVentKidz.png' },
  "Kahl's Garrison":     { display: "Kahl's Garrison",     icon: '/tasks-icons/GarrisonIcon.png' },
};

// Tier (1-based) d'un rang dans l'échelle d'un syndicat, ou null si inconnu/sans échelle.
export function rankTier(head, rank) {
  const ladder = SYNDICATE_VENDORS[head] && SYNDICATE_VENDORS[head].ranks;
  if (!ladder) return null;
  const i = ladder.indexOf(rank);
  return i < 0 ? null : i + 1;
}

// « The Holdfasts (Cavalero), Fallen » → { head:'The Holdfasts', rank:'Fallen' } (le vendeur
// entre parenthèses est retiré : on agrège au niveau du syndicat, pas du PNJ). Le rang est le
// texte après la DERNIÈRE virgule. null si la location n'a pas la forme attendue.
export function parseVendorLocation(loc) {
  if (typeof loc !== 'string') return null;
  const i = loc.lastIndexOf(', ');
  if (i < 0) return null;
  const rank = loc.slice(i + 2).trim();
  const head = loc.slice(0, i).replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (!head || !rank) return null;
  return { head, rank };
}

const byNameAsc = (a, b) => a.name.localeCompare(b.name);

// Normalisation de nom partagée avec l'enrich (`parseSynOfferBoxes`) : minuscules, espaces ET
// underscores repliés (le wiki nomme parfois une offre par sa page, `Vicious_Bond`). Sert à
// comparer un nom de catalogue à la liste-blanche des noms RÉELLEMENT offerts par un vendeur.
export function normName(s) {
  return String(s || '').replace(/[\s_]+/g, ' ').trim().toLowerCase();
}

// Découpe les offres d'une maison en groupes de rang ordonnés (tier DÉCROISSANT — rang le plus haut
// en premier, rang inconnu en dernier). N'est appelé que si la maison est jugée « groupable » (cf.
// groupSyndicateWares).
function rankGroups(head, wares) {
  const by = new Map(); // rank -> wares[]
  for (const w of wares) {
    if (!by.has(w.rank)) by.set(w.rank, []);
    by.get(w.rank).push(w);
  }
  return [...by.entries()]
    .map(([rank, ws]) => ({ rank, tier: rankTier(head, rank), wares: ws.sort(byNameAsc) }))
    .sort((a, b) => (b.tier || 0) - (a.tier || 0) || a.rank.localeCompare(b.rank));
}

// rows = [{ name, image_name, wiki_url, rarity, type, kind:'mod'|'arcane', tradable, standing_cost, drops }]
// (`drops` = tableau déjà parsé ou JSON string). `offeredNames` (optionnel) = Set de noms
// NORMALISÉS (via `normName`) réellement offerts par un vendeur au wiki (SynOfferBox) : quand il
// est fourni, un objet dont le nom n'y figure PAS est écarté — c'est du BRUIT de drop WFCD (mod
// générique/precept portant une location de syndicat sans être vendu là, ex. « Hunt »/« Ghost »
// precepts auto-acquis, « Flow »/« Continuity » génériques dont l'offre réelle est la variante
// préfixée « Necramech Flow »/« Archon Continuity »). Absent/null → aucun filtre (repli façon
// CLAUDE.md : base non ré-enrichie = tout s'affiche). Renvoie [{ head, display, icon, wares,
// grouped, groups }] dans l'ordre de SYNDICATE_VENDORS, syndicats vides omis.
//   wares  = liste plate triée par nom (dédup par nom) — compat + repli.
//   groups = wares découpées par rang (tier croissant) ; si non groupable, un seul groupe rank:null.
//   grouped = true si l'échelle de rangs est connue et discriminante (≥2 rangs, ≥50% des offres à
//             un rang connu) — sinon la maison s'affiche à plat.
export function groupSyndicateWares(rows, offeredNames = null) {
  const buckets = new Map(); // head -> Map(name -> ware)
  for (const r of rows || []) {
    if (r.tradable === 0) continue; // non revendable → écarté (NULL/1 gardés)
    if (offeredNames && !offeredNames.has(normName(r.name))) continue; // bruit de drop non vendu
    let drops = r.drops;
    if (typeof drops === 'string') { try { drops = JSON.parse(drops); } catch { drops = null; } }
    if (!Array.isArray(drops)) continue;
    for (const d of drops) {
      const p = parseVendorLocation(d && d.location);
      if (!p || !(p.head in SYNDICATE_VENDORS)) continue;
      let byName = buckets.get(p.head);
      if (!byName) buckets.set(p.head, (byName = new Map()));
      if (!byName.has(r.name)) {
        byName.set(r.name, {
          name: r.name,
          image_name: r.image_name || null,
          wiki_url: r.wiki_url || null,
          rarity: r.rarity || null,
          type: r.type || null,
          kind: r.kind || 'mod',
          effect: r.effect || null,
          cost: r.standing_cost || null, // coût en standing chez le vendeur → plat/rep côté front
          rank: p.rank,
        });
      }
    }
  }
  const out = [];
  for (const [head, meta] of Object.entries(SYNDICATE_VENDORS)) {
    const byName = buckets.get(head);
    if (!byName || !byName.size) continue;
    const wares = [...byName.values()].sort(byNameAsc);
    const distinct = new Set(wares.map((w) => w.rank));
    const known = wares.filter((w) => rankTier(head, w.rank) != null).length;
    const grouped = !!meta.ranks && distinct.size >= 2 && known / wares.length >= 0.5;
    const groups = grouped ? rankGroups(head, wares) : [{ rank: null, tier: 0, wares }];
    out.push({ head, display: meta.display, icon: meta.icon, wares, grouped, groups });
  }
  return out;
}
