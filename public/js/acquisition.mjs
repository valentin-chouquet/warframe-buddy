// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import { $, $$, esc, debounce, api, IMG_BASE, wikiUrl, initials, imgTile, showModCard, modCardBase, acqNoteHTML } from './core.mjs';

// ============ ACQUISITION ============
// Onglet de consultation « où & comment obtenir » : requête → rail de résultats →
// dossier (recette de craft + relevé de drops façon table de butin du jeu). Lecture
// seule, ne touche jamais la possession. Tout le HTML est construit en DOM (textContent
// → pas d'échappement à gérer ; styles dynamiques via classes → CSP-safe).
const ACQ_RARITY = { Common: 'common', Uncommon: 'uncommon', Rare: 'rare', Legendary: 'legendary' };
// Le champ `rarity` de WFCD sur les drops de RELIQUE est faux : il estampille « Uncommon »
// sur presque toutes les pièces Prime. La vraie rareté est récupérable depuis la chance, car
// `normalizeDrops` (côté enrich) ne garde que la meilleure chance par relique — et ce pic est
// non ambigu : Common culmine à 25.33 % (Intact), Uncommon à 20 % (Radiant), Rare à 10 %
// (Radiant). On reclassifie donc par seuils.
function acqRelicTier(chance) {
  if (chance == null) return null;
  if (chance >= 24) return 'Common';     // 25.33 / 23.33
  if (chance >= 10.5) return 'Uncommon'; // 20 / 17 / 13 / 11
  return 'Rare';                         // 10 / 6 / 4 / 2
}
const ACQ_EXAMPLES = ['Rhino Prime', 'Serration', 'Saryn Systems', 'Soma Prime'];
const ACQ_RELIC_RE = /^(Lith|Meso|Neo|Axi|Requiem|Vanguard)\s+\S+\s+Relic$/; // « Axi S3 Relic » → cliquable
// Icône (par palier) d'une relique Void : l'image est partagée par tous les codes d'un même
// palier (RelicLithA.png couvre toutes les Lith). On la dérive du premier mot du nom.
const ACQ_RELIC_ICON = { Lith: 'RelicLithA.png', Meso: 'RelicMesoA.png', Neo: 'RelicNeoA.png', Axi: 'RelicAxiA.png', Requiem: 'RelicImmortalA.png', Vanguard: 'RelicAxiA.png' };
const acqRelicIcon = (loc) => ACQ_RELIC_ICON[loc.split(' ')[0]] || null;

// Syndicats : emblème + échelle de rang (titre → numéro 1-5) pour les drops « <Syndicat>, <Rang> ».
const SYNDICATES = {
  'New Loka':            { slug: 'new-loka',          ranks: { Humane: 1, Bountiful: 2, Benevolent: 3, Pure: 4, Flawless: 5 } },
  'Red Veil':            { slug: 'red-veil',          ranks: { Respected: 1, Honored: 2, Esteemed: 3, Revered: 4, Exalted: 5 } },
  'Steel Meridian':      { slug: 'steel-meridian',    ranks: { Brave: 1, Valiant: 2, Defender: 3, Protector: 4, General: 5 } },
  'Arbiters of Hexis':   { slug: 'arbiters-of-hexis', ranks: { Principled: 1, Authentic: 2, Lawful: 3, Crusader: 4, Maxim: 5 } },
  'Cephalon Suda':       { slug: 'cephalon-suda',     ranks: { Competent: 1, Intriguing: 2, Intelligent: 3, Wise: 4, Genius: 5 } },
  'The Perrin Sequence': { slug: 'perrin-sequence',   ranks: { Associate: 1, 'Senior Associate': 2, Executive: 3, 'Senior Executive': 4, Partner: 5 } },
};
// Union des titres → numéro (repli quand un drop affecte à un syndicat un titre partagé, ex. « New Loka, Exalted »)
const SYND_RANK_ANY = Object.assign({}, ...Object.values(SYNDICATES).map((s) => s.ranks));
// « New Loka, Exalted » → { name, slug, rank: 'Exalted', tier: 5 }, sinon null
function syndicateDrop(location) {
  const i = location.indexOf(', ');
  if (i < 0) return null;
  const name = location.slice(0, i), syn = SYNDICATES[name];
  if (!syn) return null;
  const rank = location.slice(i + 2).trim();
  return { name, slug: syn.slug, rank, tier: syn.ranks[rank] || SYND_RANK_ANY[rank] || null };
}
let acqBackRef = null; // dossier (item/mod) où revenir après avoir consulté une relique

function loadAcquisition() {
  const ex = $('#acqExamples');
  if (ex && !ex.dataset.done) {
    ex.dataset.done = '1';
    for (const q of ACQ_EXAMPLES) {
      const b = document.createElement('button');
      b.className = 'acq-ex'; b.type = 'button'; b.textContent = q;
      b.addEventListener('click', () => { $('#acqSearch').value = q; runAcqSearch(q); $('#acqSearch').focus(); });
      ex.appendChild(b);
    }
  }
  setTimeout(() => $('#acqSearch')?.focus(), 30);
}

async function runAcqSearch(q) {
  q = (q || '').trim();
  const box = $('#acqResults');
  if (q.length < 2) { box.hidden = true; box.innerHTML = ''; acqShowBlank(); return; }
  let data;
  try { data = await api('/api/acquisition?q=' + encodeURIComponent(q)); } catch { return; }
  renderAcqResults(data.results || []);
}
$('#acqSearch').addEventListener('input', debounce((e) => runAcqSearch(e.target.value)));

function acqShowBlank() {
  const dz = $('#acqDossier');
  const blank = $('#acqBlank');
  dz.innerHTML = '';
  if (blank) dz.appendChild(blank);
}

function renderAcqResults(list) {
  const box = $('#acqResults');
  box.innerHTML = '';
  if (!list.length) {
    box.hidden = true;
    const dz = $('#acqDossier');
    dz.innerHTML = '';
    const e = document.createElement('div'); e.className = 'acq-blank';
    e.innerHTML = '<span class="acq-blank-glyph" aria-hidden="true">∅</span>';
    const t = document.createElement('p'); t.className = 'acq-blank-t'; t.textContent = 'Nothing on record';
    const s = document.createElement('p'); s.className = 'acq-blank-s'; s.textContent = 'No Warframe, weapon, part, mod or resource matches that. Try another name.';
    e.append(t, s); dz.appendChild(e);
    return;
  }
  box.hidden = false;
  for (const r of list) {
    const row = document.createElement('button');
    row.className = 'acq-row'; row.type = 'button';
    row.dataset.kind = r.kind; row.dataset.id = r.id;
    row.appendChild(imgTile(r, 'acq-row-thumb'));
    const body = document.createElement('div'); body.className = 'acq-row-body';
    const top = document.createElement('div'); top.className = 'acq-row-top';
    const chip = document.createElement('span');
    chip.className = 'acq-chip ' + (r.kind === 'mod' ? 'k-mod' : r.kind === 'arcane' ? 'k-arcane' : r.kind === 'resource' ? 'k-resource' : 'k-item');
    chip.textContent = r.kind === 'mod' ? 'Mod' : r.kind === 'arcane' ? 'Arcane' : r.kind === 'resource' ? 'Resource' : (r.category || r.slot || 'Item');
    const nm = document.createElement('span'); nm.className = 'acq-row-name'; nm.textContent = r.name;
    top.append(chip, nm);
    if (r.vaulted) { const v = document.createElement('span'); v.className = 'acq-row-vault'; v.title = 'Vaulted'; v.innerHTML = ACQ_VAULT_SVG; top.appendChild(v); }
    const meta = document.createElement('div'); meta.className = 'acq-row-meta';
    meta.textContent = r.kind === 'mod'
      ? [r.rarity, acqPrettyCompat(r.compat)].filter(Boolean).join(' · ')
      : r.kind === 'arcane'
      ? [r.rarity, r.type].filter(Boolean).join(' · ')
      : r.kind === 'resource'
      ? (r.type || 'Resource')
      : [r.is_prime ? 'Prime' : null, r.mastery_req ? ('MR ' + r.mastery_req) : null].filter(Boolean).join(' · ');
    body.append(top, meta);
    row.appendChild(body);
    row.addEventListener('click', () => acqSelect(r.kind, r.id, row));
    box.appendChild(row);
  }
  acqSelect(list[0].kind, list[0].id, box.firstChild); // ouvre d'emblée le meilleur résultat
}

// Ouverture externe (autre onglet → « View in Acquisition ») : pas de recherche, dossier direct.
function openAcqEntry(kind, id) {
  $('#acqResults').hidden = true;
  $('#acqResults').innerHTML = '';
  acqSelect(kind, id, null);
}

async function acqSelect(kind, id, rowEl) {
  $$('.acq-row').forEach((r) => r.classList.toggle('sel', r === rowEl));
  const dz = $('#acqDossier');
  dz.innerHTML = '<div class="acq-loading">Loading…</div>';
  try {
    if (kind === 'mod') { const d = await api('/api/acquisition/mod/' + id); renderModDossier(d.mod); }
    else if (kind === 'arcane') { const d = await api('/api/acquisition/arcane/' + id); renderArcaneDossier(d.arcane); }
    else if (kind === 'resource') { const d = await api('/api/acquisition/resource/' + id); renderResourceDossier(d.resource); }
    else { const d = await api('/api/acquisition/item/' + id); renderItemDossier(d.item); }
  } catch { dz.innerHTML = '<div class="acq-loading">Could not load this entry.</div>'; }
}

// Badge « Vaulted » (Prime Vault / relique vaultée) : icône de coffre au trésor fermé (couvercle bombé + serrure).
const ACQ_VAULT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="8" width="18" height="12" rx="2"/><path d="M3 12h18"/><path d="M3 12c0-2.2 1.8-4 4-4h10c2.2 0 4 1.8 4 4"/><path d="M11 12v2h2v-2"/></svg>';
function acqVaultBadge() {
  const b = document.createElement('span'); b.className = 'acq-vault';
  b.dataset.tip = 'Vaulted — out of rotation (trade with players, or wait for an unvault)';
  b.innerHTML = ACQ_VAULT_SVG;
  b.appendChild(document.createTextNode('Vaulted'));
  return b;
}

// Vignette + titre + lien wiki, partagés item/mod/relique. `vaulted` → badge cadenas.
function acqHead(obj, chipText, subParts, vaulted) {
  const head = document.createElement('div'); head.className = 'acq-head';
  const img = imgTile(obj, 'acq-hero-img'); if (obj.is_prime) img.classList.add('prime');
  head.appendChild(img);
  const body = document.createElement('div'); body.className = 'acq-head-body';
  const tr = document.createElement('div'); tr.className = 'acq-title-row';
  const chip = document.createElement('span'); chip.className = 'acq-chip ' + (chipText === 'Mod' ? 'k-mod' : chipText === 'Arcane' ? 'k-arcane' : chipText === 'Resource' ? 'k-resource' : 'k-item'); chip.textContent = chipText;
  const h = document.createElement('h2'); h.className = 'acq-title'; h.textContent = obj.name;
  tr.append(chip, h);
  if (vaulted) tr.appendChild(acqVaultBadge());
  const sub = document.createElement('p'); sub.className = 'acq-sub'; sub.textContent = subParts.filter(Boolean).join('  ·  ');
  body.append(tr, sub);
  head.appendChild(body);
  const wiki = document.createElement('a');
  wiki.className = 'acq-wiki'; wiki.href = obj.wiki_url || wikiUrl(obj.name);
  wiki.target = '_blank'; wiki.rel = 'noopener noreferrer'; wiki.textContent = 'Wiki ↗';
  head.appendChild(wiki);
  return head;
}

function acqLabel(text) {
  const l = document.createElement('p'); l.className = 'acq-sec-label'; l.textContent = text; return l;
}
function acqPct(n) { return (Math.round(n * 100) / 100) + '%'; }
function acqPrettyCompat(c) {
  if (!c) return '';
  return (c.length >= 3 && c === c.toUpperCase()) ? c[0] + c.slice(1).toLowerCase() : c;
}
function acqFmtTime(sec) {
  if (!sec) return null;
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600);
  return d ? (h ? `${d}d ${h}h` : `${d}d`) : `${h}h`;
}

// Lieu de farm d'une source : planète + mission (nœud), rotation retirée pour dédupliquer les
// A/B/C d'un même nœud — « Uranus/Desdemona (Caches), Rotation C » → « Uranus · Desdemona (Caches) ».
function acqPlace(loc) {
  const syn = syndicateDrop(loc);
  if (syn) return syn.name;                               // syndicat → son nom
  if (loc.includes('/')) {                               // « Planète/Nœud … » → destination star-chart
    return loc.replace(/,\s*Rotation\s+\w+\s*$/i, '').replace('/', ' · ').trim();
  }
  return null;                                            // nom d'ennemi/boss/mode = pas une destination
}

// Résumé « où farmer » : lieux DISTINCTS (non vaultés) où l'objet drop, ordonnés par meilleure
// chance vue sur le lieu — la vue d'ensemble géographique absente du relevé (qui liste chaque
// nœud). Renvoie null si un seul lieu (le relevé suffit alors).
function acqFarmLocations(drops) {
  const best = new Map();                                 // lieu → meilleure chance
  for (const d of (drops || [])) {
    if (d.vaulted) continue;
    const place = acqPlace(d.location);
    if (!place) continue;                                 // ennemi/boss/mode → hors résumé de lieux
    const ch = typeof d.chance === 'number' ? d.chance : -1;
    if (!best.has(place) || ch > best.get(place)) best.set(place, ch);
  }
  if (best.size < 2) return null;
  return [...best.entries()].sort((a, b) => b[1] - a[1]).map(([place]) => place);
}

// Bandeau « Where to farm » : chips des lieux distincts, meilleur lieu en tête.
function acqLocBanner(drops) {
  const places = acqFarmLocations(drops);
  if (!places) return null;
  const wrap = document.createElement('div'); wrap.className = 'acq-best';
  const eye = document.createElement('div'); eye.className = 'acq-best-eye';
  eye.textContent = 'Where to farm';
  wrap.appendChild(eye);
  const chips = document.createElement('div'); chips.className = 'acq-loc-chips';
  const LIMIT = 5;
  const els = places.map((p) => {
    const chip = document.createElement('span'); chip.className = 'acq-loc-chip'; chip.textContent = p;
    return chip;
  });
  const overflow = els.length > LIMIT + 1;                // +1 : pas de « +1 more »
  els.forEach((c, i) => { if (overflow && i >= LIMIT) c.classList.add('hide'); chips.appendChild(c); });
  if (overflow) {
    const more = document.createElement('button'); more.type = 'button'; more.className = 'acq-loc-more';
    more.textContent = '+' + (els.length - LIMIT) + ' more';
    more.addEventListener('click', () => { els.forEach((c) => c.classList.remove('hide')); more.remove(); });
    chips.appendChild(more);
  }
  wrap.appendChild(chips);
  return wrap;
}

// Section de farm complète : intitulé + bandeau « Where to farm » (si ≥2 lieux) + relevé trié.
function acqFarmSection(labelText, drops) {
  const frag = document.createDocumentFragment();
  frag.appendChild(acqLabel(labelText));
  const banner = acqLocBanner(drops);
  if (banner) frag.appendChild(banner);
  frag.appendChild(acqDropList(drops));
  return frag;
}

// Relevé de sources de drop (partagé pièces d'item & mods) — l'arête colorée encode la rareté.
// Trié meilleure chance d'abord (vaultées reléguées en fin), la meilleure ligne non vaultée
// étoilée ; les listes longues sont repliées derrière un « Show all ».
function acqDropList(drops, opts) {
  const collapse = !(opts && opts.collapse === false);
  const wrap = document.createElement('div'); wrap.className = 'acq-drops';
  const sorted = drops.slice().sort((a, b) => {
    const av = a.vaulted ? 1 : 0, bv = b.vaulted ? 1 : 0;
    if (av !== bv) return av - bv;                       // vivantes avant vaultées
    return (b.chance ?? -1) - (a.chance ?? -1);          // chance décroissante
  });
  const live = sorted.filter((d) => !d.vaulted && typeof d.chance === 'number');
  const bestChance = live.length ? Math.max(...live.map((d) => d.chance)) : null;

  const buildRow = (d) => {
    const row = document.createElement('div');
    const isBest = bestChance != null && !d.vaulted && typeof d.chance === 'number'
      && Math.abs(d.chance - bestChance) < 1e-6;
    row.className = 'acq-drop r-' + (ACQ_RARITY[d.rarity] || 'common') + (isBest ? ' is-best' : '');
    const syn = syndicateDrop(d.location);
    if (syn) {                                     // syndicat → emblème tout à gauche
      const em = document.createElement('img'); em.className = 'acq-drop-syn';
      em.src = '/icons/syndicates/' + syn.slug + '.png'; em.alt = syn.name; em.title = syn.name;
      em.loading = 'lazy'; row.appendChild(em);
    }
    if (isBest) {                                  // ★ = meilleure chance de la liste
      const st = document.createElement('span'); st.className = 'acq-drop-star';
      st.textContent = '★'; st.title = 'Best drop chance'; row.appendChild(st);
    }
    let loc;
    if (ACQ_RELIC_RE.test(d.location)) {           // une relique → cliquable pour voir où la farmer
      loc = document.createElement('button'); loc.type = 'button';
      loc.className = 'acq-drop-loc acq-relic-link' + (d.vaulted ? ' vaulted' : '');
      loc.appendChild(document.createTextNode(d.location));
      loc.dataset.tip = d.vaulted ? 'Vaulted — no longer drops; trade or wait for an unvault' : 'Where to farm this relic';
      if (d.vaulted) {
        const v = document.createElement('span'); v.className = 'acq-relic-link-vault';
        v.innerHTML = ACQ_VAULT_SVG; loc.appendChild(v);
      }
      loc.addEventListener('click', () => acqShowRelic(d.location));
    } else if (syn) {                              // « New Loka, Exalted » + badge « Rank 5 »
      loc = document.createElement('span'); loc.className = 'acq-drop-loc';
      loc.appendChild(document.createTextNode(d.location));
      if (syn.tier) {
        const rk = document.createElement('span'); rk.className = 'acq-drop-rank';
        rk.textContent = 'Rank ' + syn.tier; loc.appendChild(rk);
      }
    } else {
      loc = document.createElement('span'); loc.className = 'acq-drop-loc'; loc.textContent = d.location;
    }
    const right = document.createElement('span'); right.className = 'acq-drop-right';
    if (d.rarity) { const rt = document.createElement('span'); rt.className = 'acq-drop-rar'; rt.textContent = d.rarity; right.appendChild(rt); }
    if (d.chance != null) { const ch = document.createElement('span'); ch.className = 'acq-drop-pct'; ch.textContent = acqPct(d.chance); right.appendChild(ch); }
    row.append(loc, right);
    return row;
  };

  const LIMIT = 6;
  const rows = sorted.map(buildRow);
  const overflow = collapse && rows.length > LIMIT + 1;      // +1 : pas de « show 1 more »
  rows.forEach((r, i) => { if (overflow && i >= LIMIT) r.classList.add('hide'); wrap.appendChild(r); });
  if (overflow) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'acq-drops-more';
    btn.textContent = 'Show all ' + rows.length + ' sources';
    btn.addEventListener('click', () => { rows.forEach((r) => r.classList.remove('hide')); btn.remove(); });
    wrap.appendChild(btn);
  }
  return wrap;
}

function acqNoData(msg) {
  const e = document.createElement('div'); e.className = 'acq-nodata';
  e.textContent = msg;
  return e;
}

function renderItemDossier(item) {
  acqBackRef = { kind: 'item', id: item.id, name: item.name };
  const dz = $('#acqDossier'); dz.innerHTML = '';
  const card = document.createElement('div'); card.className = 'acq-dossier-card';
  card.appendChild(acqHead(item, item.category || 'Item',
    [item.is_prime ? 'Prime' : null, item.slot && item.slot !== item.category ? item.slot : null, item.mastery_req ? ('MR ' + item.mastery_req) : null], item.vaulted));
  const a = item.acquisition;
  if (!a) {
    if (item.acquisition_note) { card.appendChild(acqLabel('How to obtain')); card.appendChild(acqNoteHTML(item.acquisition_note)); }
    else card.appendChild(acqNoData('No farm or craft data on record for this one. It may be a starter, founder, event or shop-only item — the Wiki link above has the details.'));
    dz.appendChild(card); return;
  }
  // Source farmable ? détermine si la note est une INTRO (au-dessus des drops) ou un REMPLACEMENT de recette.
  const parts = (a.components || []).filter((c) => c.drops && c.drops.length);
  const hasFarm = parts.length || (a.drops && a.drops.length);

  // How to obtain — note d'intro (prose wiki, ex. Jade : quête + Vestigial Motes) puis chips marché / craft.
  const getRow = document.createElement('div'); getRow.className = 'acq-get';
  if (a.marketCost != null) getRow.appendChild(acqGetChip('◈', a.marketCost.toLocaleString('en-US'), 'Platinum · Market'));
  if (a.marketCredits != null) getRow.appendChild(acqGetChip(acqCreditIcon(), a.marketCredits.toLocaleString('en-US'), 'Credits · Market'));
  if (a.buildPrice || a.buildTime) {
    const bits = [a.buildPrice ? a.buildPrice.toLocaleString('en-US') + ' cr' : null, acqFmtTime(a.buildTime)].filter(Boolean).join(' · ');
    getRow.appendChild(acqGetChip('⚒', bits, 'Foundry build'));
  }
  const introNote = item.acquisition_note && hasFarm;   // prose contextuelle au-dessus des sections de farm
  if (introNote || getRow.children.length) {
    card.appendChild(acqLabel('How to obtain'));
    if (introNote) card.appendChild(acqNoteHTML(item.acquisition_note));
    if (getRow.children.length) card.appendChild(getRow);
  }

  // Note curée SANS source farmable : remplace la recette auto (« Main blueprint from the Market »
  // serait faux — ex. Kullervo=Duviri, Dagath=Dojo). Source vérifiée wiki/manuelle.
  if (item.acquisition_note && !hasFarm) {
    if (!getRow.children.length) card.appendChild(acqLabel('How to obtain'));
    card.appendChild(acqNoteHTML(item.acquisition_note));
    dz.appendChild(card); return;
  }

  // Composants : pièces farmables (avec drops) listées avec leurs sources de drop
  if (parts.length) {
    card.appendChild(acqLabel(item.is_prime ? 'Where the parts drop' : 'Where to farm the parts'));
    for (const c of parts) card.appendChild(acqPart(c, item.name));
  }
  if (a.drops && a.drops.length) {
    card.appendChild(acqFarmSection('Drops directly from', a.drops));
  }
  // Recette de fonderie COMPLÈTE = TOUS les composants (pièces farmables incluses) + ressources.
  // Sinon, pour un Prime, seule la ressource finale (« Orokin Cell ») s'afficherait, comme si
  // la frame ne demandait QUE ça (les pièces étant reléguées à « Where the parts drop »).
  const comps = a.components || [];
  const isBp = (c) => c.blueprint || /^blueprint$/i.test(c.name);
  if (comps.length) {
    card.appendChild(acqLabel('Build requirements'));
    const list = document.createElement('div'); list.className = 'acq-build';
    // Une pièce qui DROP n'est pas « au marché » → le drop prime sur le prix marché.
    // « Drops from relics » est propre aux Primes ; les frames farmées (Protea…) viennent
    // de missions (Granum Void…) → libellé générique selon is_prime.
    const dropSub = item.is_prime ? 'Drops from relics' : 'Drops from missions';
    const bp = comps.find(isBp);
    if (bp) {                                                  // plan principal = comment obtenir la recette
      const sub = (bp.drops && bp.drops.length) ? dropSub
        : (a.marketCost != null || a.marketCredits != null) ? 'Buy from Market' : null;
      list.appendChild(acqMatRow('item', 'Main Blueprint', null, sub));
    }
    for (const c of comps) {                                   // pièces (farmables ou à fabriquer), puis ressources
      if (isBp(c)) continue;
      const dropped = !!(c.drops && c.drops.length);
      const nm = c.part ? c.part.replace(/\s+Blueprint$/i, '') : c.name;
      if (c.recipe && c.recipe.ingredients && c.recipe.ingredients.length) {
        list.appendChild(acqCraftPanel(nm, dropped ? dropSub : 'Component blueprint', c.recipe));
      } else {
        const part = dropped || isItemPart(c.name);
        const sub = dropped ? dropSub : part ? 'Component blueprint' : null;
        list.appendChild(acqMatRow(part ? 'part' : 'resource', nm, c.itemCount, sub));
      }
    }
    card.appendChild(list);
  }
  dz.appendChild(card);
}

// Pièce à FABRIQUER : panneau (nom + coût de fonderie) + ses matériaux (icône + ×n).
function acqCraftPanel(name, subText, recipe) {
  const panel = document.createElement('div'); panel.className = 'acq-craft';
  const head = document.createElement('div'); head.className = 'acq-craft-head';
  const ic = document.createElement('span'); ic.className = 'acq-mat-ic'; ic.appendChild(acqMatGlyph('part'));
  const body = document.createElement('span'); body.className = 'acq-mat-body';
  const nm = document.createElement('span'); nm.className = 'acq-mat-name'; nm.textContent = name;
  const sub = document.createElement('span'); sub.className = 'acq-mat-sub';
  sub.textContent = subText;
  body.append(nm, sub); head.append(ic, body);
  if (recipe.buildPrice || recipe.buildTime) {                // coût de fabrication de la pièce
    const cost = document.createElement('span'); cost.className = 'acq-craft-cost';
    if (recipe.buildPrice) {
      cost.appendChild(acqCreditIcon());
      const v = document.createElement('span'); v.textContent = recipe.buildPrice.toLocaleString('en-US'); cost.appendChild(v);
    }
    const t = acqFmtTime(recipe.buildTime);
    if (t) { const ts = document.createElement('span'); ts.className = 'acq-craft-time'; ts.textContent = t; cost.appendChild(ts); }
    head.appendChild(cost);
  }
  panel.appendChild(head);
  const mats = document.createElement('div'); mats.className = 'acq-craft-mats';
  for (const g of recipe.ingredients) mats.appendChild(acqMatChip(g.name, g.itemCount));
  panel.appendChild(mats);
  return panel;
}

// Matériau (ingrédient) : pastille icône + nom + ×n. Icône via le proxy /img/, repli glyphe.
function acqMatChip(name, count) {
  const chip = document.createElement('span'); chip.className = 'acq-craft-mat';
  const ic = document.createElement('span'); ic.className = 'acq-craft-mat-ic';
  const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
  img.src = '/img/' + String(name).replace(/\s+/g, '') + '.png';
  img.onerror = () => { img.remove(); ic.appendChild(acqMatGlyph('resource')); };
  ic.appendChild(img);
  const nm = document.createElement('span'); nm.className = 'acq-craft-mat-name'; nm.textContent = name;
  chip.append(ic, nm);
  if (count && count > 1) { const x = document.createElement('span'); x.className = 'acq-craft-mat-x'; x.textContent = '×' + count.toLocaleString('en-US'); chip.appendChild(x); }
  return chip;
}

// Pièces de l'item (composants à fabriquer) vs ressources brutes : on distingue par le
// dernier mot du nom (Chassis/Neuroptics/Systems/Barrel… = pièce → icône schéma ; tout le
// reste = ressource → vraie icône via le proxy /img/).
const ACQ_PART_WORDS = new Set(['chassis', 'neuroptics', 'systems', 'harness', 'wings', 'barrel',
  'receiver', 'stock', 'blade', 'blades', 'grip', 'handle', 'hilt', 'heatsink', 'link', 'string',
  'pouch', 'head', 'disc', 'boot', 'guard', 'ornament', 'motor', 'module', 'chain', 'gauntlet',
  'limb', 'limbs', 'carapace', 'cerebrum', 'capsule', 'casing', 'engine', 'pod', 'star', 'hammer',
  'band', 'mechanism', 'spring', 'blueprint']);
function isItemPart(name) {
  const w = String(name || '').toLowerCase().replace(/\s+blueprint$/, '').trim().split(/\s+/);
  return ACQ_PART_WORDS.has(w[w.length - 1]);
}

// Une ligne de la liste de fabrication : [icône] nom (sous-libellé) … [×n].
function acqMatRow(kind, name, count, sub) {
  const row = document.createElement('div'); row.className = 'acq-mat k-' + kind;
  const ic = document.createElement('span'); ic.className = 'acq-mat-ic';
  if (kind === 'resource') {                                  // vraie icône de ressource (proxy)
    const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
    img.src = '/img/' + String(name).replace(/\s+/g, '') + '.png';
    img.onerror = () => { img.remove(); ic.appendChild(acqMatGlyph('resource')); };
    ic.appendChild(img);
  } else ic.appendChild(acqMatGlyph(kind));                   // 'item' ou 'part' : glyphe schéma
  const body = document.createElement('span'); body.className = 'acq-mat-body';
  const nm = document.createElement('span'); nm.className = 'acq-mat-name'; nm.textContent = name;
  body.appendChild(nm);
  if (sub) { const s = document.createElement('span'); s.className = 'acq-mat-sub'; s.textContent = sub; body.appendChild(s); }
  row.append(ic, body);
  if (count && count > 1) { const x = document.createElement('span'); x.className = 'acq-mat-x'; x.textContent = '×' + count; row.appendChild(x); }
  return row;
}

// Glyphes SVG construits en DOM (createElementNS) → CSP-safe, recolorés via currentColor.
const ACQ_GLYPHS = {
  item: ['M5 3.3h9.6L18.7 7v13.7H5z', 'M14.6 3.3V7h4.1', 'M8 11h7M8 14h7M8 17h4.5'],     // plan complet
  part: ['M12 3.2l7.3 4.2v8.4L12 20l-7.3-4.2V7.4z', 'M12 9a3 3 0 100 6 3 3 0 000-6z'],   // module hexa
  resource: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M12 3v9l8-4.5M12 12v9M12 12L4 7.5'],     // cube de matière
};
function acqMatGlyph(kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  for (const d of ACQ_GLYPHS[kind] || ACQ_GLYPHS.resource) {
    const p = document.createElementNS(ns, 'path'); p.setAttribute('d', d); svg.appendChild(p);
  }
  return svg;
}

function acqGetChip(icon, value, label) {
  const el = document.createElement('span'); el.className = 'acq-get-item';
  const ic = document.createElement('span'); ic.className = 'g-ic';
  if (icon instanceof Node) ic.appendChild(icon); else ic.textContent = icon;  // texte (◈/⚒) ou icône
  const v = document.createElement('span'); v.className = 'g-v'; v.textContent = value;
  const l = document.createElement('span'); l.className = 'g-l'; l.textContent = label;
  el.append(ic, v, l);
  return el;
}
// Logo crédits officiel (mask CSS recoloré en or, comme la carte d'arbitration)
function acqCreditIcon() { const i = document.createElement('span'); i.className = 'rew-icon credits'; return i; }

// Nom de pièce épuré : on retire le préfixe redondant du nom de l'item (le dossier le porte
// déjà) puis le suffixe « Blueprint » des composants → « Rhino Prime Chassis Blueprint » se
// lit « Chassis », « Rhino Prime Blueprint » reste « Blueprint ».
function acqPartLabel(part, itemName) {
  let s = String(part || '');
  if (itemName) {
    const esc = String(itemName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    s = s.replace(new RegExp('^' + esc + '\\s+', 'i'), '');
  }
  return s.replace(/\s+Blueprint$/i, '').trim() || s.trim() || String(part || '');
}

function acqPart(c, itemName) {
  const panel = document.createElement('div'); panel.className = 'acq-part';
  const head = document.createElement('div'); head.className = 'acq-part-head';
  const label = acqPartLabel(c.part || c.name, itemName);
  const ic = document.createElement('span'); ic.className = 'acq-part-ic';
  ic.appendChild(acqMatGlyph(/^blueprint$/i.test(label) ? 'item' : 'part'));  // schéma complet vs module
  head.appendChild(ic);
  const nm = document.createElement('span'); nm.className = 'acq-part-name'; nm.textContent = label;
  head.appendChild(nm);
  // Pièce farmée de RELIQUES (Prime) : souvent 3-5+ reliques de MÊME rareté/chance → la
  // liste pleine largeur gaspille de la place. On affiche la rareté·chance UNE fois dans
  // l'entête et on compacte les reliques en grille de pastilles cliquables.
  const allRelics = c.drops.length > 0 && c.drops.every((d) => ACQ_RELIC_RE.test(d.location));
  if (allRelics) {
    // Rareté dérivée de la chance (cf. acqRelicTier) — le champ WFCD est inexploitable. Une même
    // pièce peut être Common dans une relique et Uncommon dans une autre : on n'affiche le badge
    // groupé que si la rareté RÉELLE est uniforme, et on n'y porte la chance que si elle l'est aussi
    // (sinon la chance reste sur chaque pastille).
    const tiers = c.drops.map((d) => acqRelicTier(d.chance) || d.rarity);
    const uniformRarity = tiers.every((t) => t === tiers[0]);
    const uniformChance = uniformRarity && c.drops.every((d) => d.chance === c.drops[0].chance);
    const meta = document.createElement('span'); meta.className = 'acq-part-meta';
    if (uniformRarity && tiers[0]) {
      const rar = ACQ_RARITY[tiers[0]] || 'common';
      const badge = document.createElement('span');
      badge.className = 'acq-part-rar r-' + rar;               // rareté cantonnée à son badge
      badge.textContent = tiers[0] + (uniformChance && c.drops[0].chance != null ? ' · ' + acqPct(c.drops[0].chance) : '');
      meta.appendChild(badge);
    }
    const n = document.createElement('span'); n.className = 'acq-part-n';
    n.textContent = c.drops.length + (c.drops.length > 1 ? ' relics' : ' relic');
    meta.appendChild(n); head.appendChild(meta); panel.appendChild(head);
    panel.appendChild(acqRelicGrid(c.drops, uniformChance));
  } else {
    const n = document.createElement('span'); n.className = 'acq-part-n';
    n.textContent = c.drops.length + (c.drops.length > 1 ? ' sources' : ' source');
    head.appendChild(n); panel.appendChild(head);
    panel.appendChild(acqDropList(c.drops));
  }
  return panel;
}

// Grille compacte de reliques (pastilles cliquables). Rareté encodée par l'arête colorée ;
// la chance n'est portée par chaque pastille QUE si elle varie d'une relique à l'autre
// (sinon elle est déjà dans le badge d'entête).
function acqRelicGrid(drops, uniform) {
  const grid = document.createElement('div'); grid.className = 'acq-relics';
  for (const d of drops) {
    const chip = document.createElement('button'); chip.type = 'button';
    chip.className = 'acq-relic-chip r-' + (ACQ_RARITY[acqRelicTier(d.chance) || d.rarity] || 'common') + (d.vaulted ? ' vaulted' : '');
    chip.dataset.tip = d.vaulted
      ? d.location + ' is vaulted — no longer drops. Trade with players or wait for an unvault.'
      : 'Where to farm ' + d.location;
    chip.addEventListener('click', () => acqShowRelic(d.location));
    const icon = acqRelicIcon(d.location);
    if (icon) {
      const img = document.createElement('img'); img.className = 'acq-relic-chip-ic';
      img.src = '/img/' + icon; img.alt = ''; img.loading = 'lazy';
      chip.appendChild(img);
    }
    const nm = document.createElement('span'); nm.className = 'acq-relic-chip-name';
    nm.textContent = d.location.replace(/\s+Relic$/, '');     // « Axi S3 Relic » → « Axi S3 »
    chip.appendChild(nm);
    if (!uniform && d.chance != null) {
      const ch = document.createElement('span'); ch.className = 'acq-relic-chip-pct'; ch.textContent = acqPct(d.chance);
      chip.appendChild(ch);
    }
    if (d.vaulted) {
      const v = document.createElement('span'); v.className = 'acq-relic-chip-vault';
      v.innerHTML = ACQ_VAULT_SVG; v.title = 'Vaulted'; chip.appendChild(v);
    }
    const go = document.createElement('span'); go.className = 'acq-relic-chip-go'; go.textContent = '›';
    chip.appendChild(go);
    grid.appendChild(chip);
  }
  return grid;
}

// Polarité d'un mod rendue comme SYMBOLE (logo), pas en toutes lettres. Icônes officielles
// (silhouettes) dans /icons/polarities/, tintées via CSS mask (background = couleur).
const ACQ_POL_FILE = { madurai: 'madurai.svg', naramon: 'naramon.svg', vazarin: 'vazarin.svg', zenurik: 'zenurik.svg', unairu: 'unairu.svg', penjaga: 'penjaga.svg', umbra: 'umbra.svg', universal: 'universal.png' };
function acqPolarity(pol) {
  if (!pol) return null;
  const file = ACQ_POL_FILE[pol];
  if (!file) return null; // ex. « aura » (1 seul mod) → pas de symbole connu
  const t = document.createElement('span'); t.className = 'acq-pol';
  t.title = acqPrettyCompat(pol) + ' polarity';
  // <img> + filtre CSS (recolore la silhouette en or) : fiable et CSP-safe — un mask CSS
  // ne rend pas ces SVG (Chromium les masque en mode luminance, symbole sombre → invisible).
  const ic = document.createElement('img'); ic.className = 'acq-pol-ic'; ic.alt = ''; ic.src = '/icons/polarities/' + file;
  t.appendChild(ic);
  return t;
}

// Carte de mod COMPLÈTE (portrait) — le vrai visuel du mod, pas juste son illustration.
// Source = vignette wiki « <Nom>Mod.png » (servie par le proxy /img/ via le repli wiki) ;
// repli sur l'art carré (image_name) puis sur les initiales si rien ne résout.
function acqModCardImg(mod) {
  const card = modCardBase(mod) + 'Mod.png';
  const wrap = document.createElement('div'); wrap.className = 'acq-mod-card';
  wrap.setAttribute('role', 'button'); wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', 'View ' + mod.name);
  const fb = document.createElement('span'); fb.className = 'img-fb'; fb.textContent = initials(mod.name);
  wrap.appendChild(fb);
  const im = document.createElement('img'); im.alt = mod.name; im.loading = 'lazy';
  im.src = IMG_BASE + card;
  im.onload = () => wrap.classList.add('has-img');
  im.onerror = () => {
    if (mod.image_name && im.dataset.fb !== '1') { im.dataset.fb = '1'; im.src = IMG_BASE + mod.image_name; }
    else im.remove();
  };
  wrap.appendChild(im);
  // Survol → petit effet (cf. .acq-mod-card:hover) ; clic/Entrée/Espace → carte en grand,
  // inclinée selon la souris (lightbox partagée showModCard, comme le registre du Void Trader).
  const open = () => { if (wrap.classList.contains('has-img')) showModCard({ name: mod.name, card, image: mod.image_name }); };
  wrap.addEventListener('click', open);
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return wrap;
}

function renderModDossier(mod) {
  acqBackRef = { kind: 'mod', id: mod.id, name: mod.name };
  const dz = $('#acqDossier'); dz.innerHTML = '';
  const card = document.createElement('div'); card.className = 'acq-dossier-card';
  // En-tête : carte de mod complète (portrait) + titre/meta + rareté & polarité + wiki
  const head = document.createElement('div'); head.className = 'acq-head acq-mod-head';
  head.appendChild(acqModCardImg(mod));
  const body = document.createElement('div'); body.className = 'acq-head-body';
  const tr = document.createElement('div'); tr.className = 'acq-title-row';
  const chip = document.createElement('span'); chip.className = 'acq-chip k-mod'; chip.textContent = 'Mod';
  const h = document.createElement('h2'); h.className = 'acq-title'; h.textContent = mod.name;
  tr.append(chip, h);
  const sub = document.createElement('p'); sub.className = 'acq-sub';
  sub.textContent = [mod.is_augment ? 'Augment' : (mod.type || null), acqPrettyCompat(mod.compat) ? 'For ' + acqPrettyCompat(mod.compat) : null].filter(Boolean).join('  ·  ');
  body.append(tr, sub);
  const tags = document.createElement('div'); tags.className = 'acq-tags';
  if (mod.rarity) { const t = document.createElement('span'); t.className = 'acq-tag rar r-' + (ACQ_RARITY[mod.rarity] || 'common'); t.textContent = mod.rarity; tags.appendChild(t); }
  const pol = acqPolarity(mod.polarity); if (pol) tags.appendChild(pol);
  if (tags.children.length) body.appendChild(tags);
  head.appendChild(body);
  const wiki = document.createElement('a'); wiki.className = 'acq-wiki'; wiki.href = mod.wiki_url || wikiUrl(mod.name);
  wiki.target = '_blank'; wiki.rel = 'noopener noreferrer'; wiki.textContent = 'Wiki ↗';
  head.appendChild(wiki);
  card.appendChild(head);
  if (mod.drops && mod.drops.length) {
    card.appendChild(acqFarmSection('Where it drops', mod.drops));
  } else if (mod.acquisition_note) {     // pas de drop, mais section « Acquisition » du wiki
    card.appendChild(acqLabel('How to obtain'));
    card.appendChild(acqNoteHTML(mod.acquisition_note));
  } else {
    card.appendChild(acqNoData('No public drop source on record. It usually comes from Baro Ki’Teer, a syndicate, the Market or a quest — see the Wiki link above.'));
  }
  dz.appendChild(card);
}

// Arcane : carte d'identité (image + rareté/type + effet) puis relevé de drops. Pas de carte
// de mod inclinable (ce ne sont pas des mods) — vignette carrée façon item.
function renderArcaneDossier(arcane) {
  acqBackRef = { kind: 'arcane', id: arcane.id, name: arcane.name };
  const dz = $('#acqDossier'); dz.innerHTML = '';
  const card = document.createElement('div'); card.className = 'acq-dossier-card';
  card.appendChild(acqHead(arcane, 'Arcane', [arcane.rarity, arcane.type], false));
  if (arcane.description) {
    const note = document.createElement('div'); note.className = 'acq-vendor';
    const body = document.createElement('div'); body.className = 'acq-vendor-body';
    // Effet multi-lignes : la 1ʳᵉ ligne (le déclencheur, « On Shield Damaged: ») mène, les
    // suivantes sont des puces d'effet. \n issus du nettoyage enrich.
    const lines = arcane.description.split('\n').map((s) => s.trim()).filter(Boolean);
    lines.forEach((line, i) => {
      const p = document.createElement('p');
      p.className = i === 0 ? 'acq-vendor-how' : 'acq-vendor-li';
      p.textContent = line; body.appendChild(p);
    });
    note.appendChild(body); card.appendChild(note);
  }
  if (arcane.drops && arcane.drops.length) {
    card.appendChild(acqFarmSection('Where it drops', arcane.drops));
  } else {
    card.appendChild(acqNoData('No public drop source on record — it may come from a vendor, event or quest. See the Wiki link above.'));
  }
  dz.appendChild(card);
}

// Dossier d'une ressource de craft : identité + prose WFCD (flavor + « Location: … ») + drops.
// Miroir de renderArcaneDossier (pas de carte inclinable ≠ mod). Les ressources sans table de
// drop (vendeur, mission, event) s'appuient sur la prose ; sinon la liste de drops mène.
function renderResourceDossier(resource) {
  acqBackRef = { kind: 'resource', id: resource.id, name: resource.name };
  const dz = $('#acqDossier'); dz.innerHTML = '';
  const card = document.createElement('div'); card.className = 'acq-dossier-card';
  card.appendChild(acqHead(resource, 'Resource', [resource.type], false));
  if (resource.description) {
    const note = document.createElement('div'); note.className = 'acq-vendor';
    const body = document.createElement('div'); body.className = 'acq-vendor-body';
    const lines = resource.description.split('\n').map((s) => s.trim()).filter(Boolean);
    lines.forEach((line, i) => {
      const p = document.createElement('p');
      p.className = i === 0 ? 'acq-vendor-how' : 'acq-vendor-li';
      p.textContent = line; body.appendChild(p);
    });
    note.appendChild(body); card.appendChild(note);
  }
  // Deux relevés distincts : « Where to farm » (lieux CURÉS du wiki, recommandés, sans chance) et
  // « Drop table » (sources exhaustives avec chance). Les drops WFCD génériques (caches) sont
  // trompeurs → la table curée mène (cf. src/wiki-farm.mjs).
  const farm = resource.farm_locations;
  if (farm && farm.length) {
    card.appendChild(acqLabel('Where to farm'));
    card.appendChild(acqFarmTable(farm));
  }
  if (resource.drops && resource.drops.length) {
    card.appendChild(acqLabel('Drop table'));
    card.appendChild(acqDropList(resource.drops));
  }
  if (!(farm && farm.length) && !(resource.drops && resource.drops.length) && !resource.description) {
    card.appendChild(acqNoData('No public drop source on record — it may come from a vendor, mission reward or event. See the Wiki link above.'));
  }
  dz.appendChild(card);
}

// Table « Where to farm » : lieux curés du wiki (planète/nœud/type/niveau) — rendu propre en
// colonnes, pas des chips serrés. Ordre du wiki (déjà priorisé), pas de chance (la table n'en a pas).
function acqFarmTable(list) {
  const wrap = document.createElement('div'); wrap.className = 'acq-farm';
  for (const f of list) {
    const row = document.createElement('div'); row.className = 'acq-farm-row';
    const main = document.createElement('div'); main.className = 'acq-farm-main';
    const nd = document.createElement('span'); nd.className = 'acq-farm-node'; nd.textContent = f.node;
    main.appendChild(nd);
    if (f.planet) { const pl = document.createElement('span'); pl.className = 'acq-farm-planet'; pl.textContent = f.planet; main.appendChild(pl); }
    row.appendChild(main);
    if (f.type) { const ty = document.createElement('span'); ty.className = 'acq-farm-type'; ty.textContent = f.type; row.appendChild(ty); }
    if (f.level) { const lv = document.createElement('span'); lv.className = 'acq-farm-lvl'; lv.textContent = f.level; row.appendChild(lv); }
    wrap.appendChild(row);
  }
  return wrap;
}

// Note d'acquisition issue du wiki : rendu partagé, cf. `acqNoteHTML` (core.mjs) — déplacée là
// (2026-08-29) quand l'onglet Cosmetics en a eu besoin aussi (une feuille n'importe jamais une
// autre feuille).

// Relique cliquée depuis un dossier de Prime → fiche « où la farmer » (ou « vaultée »),
// avec un retour vers l'item d'origine (acqBackRef, posé au rendu du dossier item/mod).
async function acqShowRelic(name) {
  const dz = $('#acqDossier'); dz.innerHTML = '<div class="acq-loading">Loading…</div>';
  let relic;
  try { relic = (await api('/api/acquisition/relic/' + encodeURIComponent(name))).relic; }
  catch {
    dz.innerHTML = '';
    const card = document.createElement('div'); card.className = 'acq-dossier-card';
    card.appendChild(acqRelicBack());
    card.appendChild(acqNoData('No drop data on record for ' + name + ' — check the Warframe Wiki.'));
    dz.appendChild(card); return;
  }
  renderRelicDossier(relic);
}

function acqRelicBack() {
  const b = document.createElement('button'); b.type = 'button'; b.className = 'acq-back';
  b.textContent = acqBackRef ? ('‹ Back to ' + acqBackRef.name) : '‹ Back';
  b.addEventListener('click', () => {
    if (!acqBackRef) return;
    const row = $(`.acq-row[data-kind="${acqBackRef.kind}"][data-id="${acqBackRef.id}"]`);
    acqSelect(acqBackRef.kind, acqBackRef.id, row);
  });
  return b;
}

function renderRelicDossier(relic) {
  const dz = $('#acqDossier'); dz.innerHTML = '';
  const card = document.createElement('div'); card.className = 'acq-dossier-card';
  card.appendChild(acqRelicBack());
  // Lien wiki : les pages du wiki sont nommées par la désignation seule (« Axi S3 »).
  const wikiObj = { ...relic, wiki_url: wikiUrl(relic.name.replace(/\s+Relic$/i, '')) };
  card.appendChild(acqHead(wikiObj, 'Relic', [relic.tier ? relic.tier + ' tier' : null, relic.vaulted ? null : 'Available'], relic.vaulted));
  // Contenu de la relique : ce qu'elle donne une fois ouverte. Connu même vaultée (le contenu
  // ne change pas) — chances de la forme Intact. Réutilise le relevé de drops (location=nom).
  if (relic.rewards && relic.rewards.length) {
    card.appendChild(acqLabel('What it holds'));
    card.appendChild(acqDropList(relic.rewards.map((r) => ({ location: r.name, rarity: r.rarity, chance: r.chance }))));
  }
  if (relic.drops && relic.drops.length) {
    card.appendChild(acqLabel('Where it drops'));
    card.appendChild(acqDropList(relic.drops));
  } else if (relic.vaulted) {
    card.appendChild(acqNoData('This relic is vaulted — it no longer drops in missions. Trade for it with other players, or wait for it to be unvaulted.'));
  } else {
    card.appendChild(acqNoData('No public drop source on record — see the Wiki link above.'));
  }
  dz.appendChild(card);
}

export { loadAcquisition, openAcqEntry };
