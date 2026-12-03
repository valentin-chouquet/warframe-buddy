// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import { $, $$, esc, api, state, showModCard, modCardBase, arcaneImgSrc, toast, promptDialog, initials, confirmDialog, setCountBadge } from './core.mjs';
import { matchAllBountyAlerts, bountyAlertSummary, BOUNTY_HUB_LABEL, tierMissionTypeText, norm as baNorm, HUB_TASK_ID } from './bounty-alerts.mjs';

// ============ ALERTS ============
// Affiche les alertes de jeu. Pour l'instant : l'arbitration en cours, mise en forme
// comme la carte in-game (mission, niveau, faction, lieu, récompense, compte à rebours).
let alertsTimer = null;
let alertsLoading = false;   // garde anti ré-entrance (évite les fetch concurrents)
let lastAlertLoad = 0;       // horodatage du dernier fetch (cooldown anti-boucle)
let alertsReloadPending = false; // un rechargement post-expiration est déjà programmé
// Bounties : fusionnées dans le sous-onglet Alerts (rendues sous les alertes, dans #bountiesContainer,
// avec leurs propres compteur + auto-refresh, indépendants de ceux des alertes).
let bountyTimer = null;
let bountyLoading = false;
let lastBountyLoad = 0;
let bountyReloadPending = false;

async function loadAlerts() {
  if (alertsLoading) return;
  alertsLoading = true;
  lastAlertLoad = Date.now();
  const wrap = $('#alertsContainer');
  // On n'affiche « Loading… » qu'au tout premier chargement : lors des rafraîchissements
  // auto (expiration d'un compteur) on garde les cartes en place pour éviter le clignotement.
  const firstLoad = !wrap.querySelector('.alert-group');
  if (firstLoad) wrap.innerHTML = '<p class="empty">Loading alerts…</p>';
  try {
    renderAlerts(await api('/api/alerts'));
  } catch {
    if (firstLoad) wrap.innerHTML = '<p class="empty">Could not load alerts. Try again later.</p>';
  } finally {
    alertsLoading = false;
  }
}

// Métadonnées des cycles open world (libellés + symbole d'état). Cycles binaires :
// l'« état suivant » est l'autre clé. Le serveur ne renvoie que key/state/expiry.
const CYCLE_META = {
  cetus:   { name: 'Plains of Eidolon', sub: 'Cetus · Earth',
    states: { day: { label: 'Day', sym: '☀' }, night: { label: 'Night', sym: '☾' } } },
  vallis:  { name: 'Orb Vallis', sub: 'Fortuna · Venus',
    states: { warm: { label: 'Warm', sym: '♨' }, cold: { label: 'Cold', sym: '❄' } } },
  cambion: { name: 'Cambion Drift', sub: 'Deimos',
    states: { fass: { label: 'Fass', sym: '◑' }, vome: { label: 'Vome', sym: '◐' } } },
  // Le Duviri suit la « spirale » des humeurs : un cycle ORDONNÉ de 5 états (≠ bascule à 2),
  // d'où le champ `order` qui donne l'humeur suivante. La couleur d'accent encode l'humeur.
  duviri:  { name: 'Duviri', sub: 'The Duviri Paradox',
    order: ['joy', 'anger', 'envy', 'sorrow', 'fear'],
    states: {
      joy:    { label: 'Joy',    sym: '✦' },
      anger:  { label: 'Anger',  sym: '▲' },
      envy:   { label: 'Envy',   sym: '◆' },
      sorrow: { label: 'Sorrow', sym: '▾' },
      fear:   { label: 'Fear',   sym: '◈' },
    } },
};

function renderAlerts(data) {
  const wrap = $('#alertsContainer');
  stopAlertTimer();
  const a = data.arbitration;
  const cycles = (data.cycles || []).filter((c) => CYCLE_META[c.key]);
  wrap.innerHTML = `
    <div class="alerts-layout">
      <section class="alert-group ow-group" id="al-openworlds">
        <h3 class="alert-cat">Open Worlds</h3>
        ${cycles.length
          ? `<div class="cycle-grid">${cycles.map(cycleCard).join('')}</div>`
          : '<p class="empty">Open world cycle data is unavailable right now.</p>'}
      </section>
      <section class="alert-group arb-group" id="al-arbitration">
        <h3 class="alert-cat">Arbitration</h3>
        ${a ? arbitrationCard(a) : '<p class="empty">Arbitration data is unavailable right now.</p>'}
      </section>
    </div>`;
  // Circuit + Void Trader vivent dans #circuitContainer (APRÈS #bountiesContainer) : l'ordre
  // demandé est OW → Arbitration → Bounties → Circuit → Void Trader, or les bounties sont un
  // conteneur séparé chargé à part → ces deux sections passent après elles dans le DOM.
  // Les deux tiennent sur UNE rangée à 2 colonnes (`.circuit-row`) : Circuit à gauche (ses deux
  // chemins EMPILÉS), Void Trader à droite. `patchAlerts` remplace chaque section en outerHTML,
  // ce qui reste à l'intérieur de la rangée.
  const extra = $('#circuitContainer');
  if (extra) extra.innerHTML = `<div class="circuit-row">${circuitSection(data.circuit)}${voidTraderSection(data.voidTrader)}</div>`;
  wireBaroLightbox();
  startAlertCountdown();
}

// Délégation (attachée une seule fois au conteneur, stable entre les re-render) :
// un clic / Entrée / Espace sur une ligne de mod ouvre sa carte en grand.
let baroWired = false;
function wireBaroLightbox() {
  if (baroWired) return;
  const wrap = $('#circuitContainer');
  if (!wrap) return;
  baroWired = true;
  wrap.addEventListener('click', (e) => {
    const row = e.target.closest('.baro-ledger-row');
    if (row) baroOpenFromRow(row);
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.baro-ledger-row');
    if (row) { e.preventDefault(); baroOpenFromRow(row); }
  });
}

// ----- Void Trader (Baro Ki'Teer) -----
// Baro passe ~48 h toutes les deux semaines dans un relais. Deux états : absent (compte à
// rebours d'arrivée) / présent (compte à rebours de départ + registre de ses mods Primes).
// Le marchand du Vide se règle en ducats : chaque mod est une ligne de registre Orokin
// dont le prix est libellé en ducats (jeton or) + crédits — la signature de la section.
function baroSig(b) {
  if (!b) return 'none';
  return `${b.active ? 'in' : 'out'}|${b.expiry || ''}|${b.activation || ''}|${(b.primeMods || []).map((m) => m.name).join(',')}`;
}

function voidTraderSection(b) {
  if (!b) {
    return `<section class="alert-group baro-group" id="al-voidtrader" data-sig="none">
        <h3 class="alert-cat">Void Trader</h3>
        <p class="empty">Void Trader schedule is unavailable right now.</p>
      </section>`;
  }
  const cls = b.active ? 'baro-here' : 'baro-away';
  const loc = b.location
    ? `<span class="baro-loc">${esc(b.location)}</span>`
    : '<span class="baro-loc baro-loc-tba">Relay revealed on arrival</span>';
  // Le timer prend la classe .gcard-timer → capté par le ticker partagé. À l'arrivée comme au
  // départ, l'expiration recharge l'onglet, qui bascule alors l'état (absent ⇄ présent).
  const exp = b.active ? b.expiry : b.activation;
  const lbl = b.active ? 'Departs in' : 'Arrives in';
  const status = b.active
    ? '<span class="baro-status baro-status-live">Now trading</span>'
    : '<span class="baro-status">Inbound</span>';
  const manifest = b.active ? baroManifest(b.primeMods) : '';
  return `
    <section class="alert-group baro-group ${cls}" id="al-voidtrader" data-sig="${esc(baroSig(b))}">
      <h3 class="alert-cat">Void Trader</h3>
      <div class="baro">
        <div class="baro-head">
          <div class="baro-emblem" role="img" aria-label="Ducats"><i></i></div>
          <div class="baro-id">
            <span class="baro-name">${esc(b.character || "Baro Ki'Teer")}</span>
            ${loc}
          </div>
          ${status}
        </div>
        <div class="gcard-timer baro-timer" data-expiry="${exp || ''}">
          <span class="clk">◷</span> <span class="baro-timer-lbl">${lbl}</span> <span class="t">—</span>
        </div>
        ${manifest}
      </div>
    </section>`;
}

function baroManifest(mods) {
  const list = mods || [];
  const head = `<div class="baro-manifest-head"><span class="baro-manifest-title">Prime mods in stock</span><span class="baro-manifest-count">${list.length}</span></div>`;
  if (!list.length) {
    return `<div class="baro-manifest">${head}<p class="empty">No Prime mods on the manifest this visit.</p></div>`;
  }
  return `<div class="baro-manifest">${head}<ul class="baro-ledger">${list.map(baroLedgerRow).join('')}</ul></div>`;
}

function baroLedgerRow(m) {
  const ducats = m.ducats != null
    ? `<span class="baro-price baro-ducats"><i class="rew-icon ducats"></i>${m.ducats.toLocaleString('fr-FR')}</span>`
    : '';
  const credits = m.credits != null
    ? `<span class="baro-price baro-credits"><i class="rew-icon credits"></i>${m.credits.toLocaleString('fr-FR')}</span>`
    : '';
  const art = m.image
    ? `<img src="/img/${esc(m.image)}" alt="" loading="lazy">`
    : '<span class="baro-mod-noimg" aria-hidden="true">◈</span>';
  // Ligne cliquable → carte du mod en grand. Données portées en data-* (survivent au
  // re-render / patch des sections). role=button + tabindex pour l'accès clavier.
  const d = [
    `data-mod-name="${esc(m.name)}"`,
    m.card ? `data-mod-card="${esc(m.card)}"` : '',
    m.image ? `data-mod-img="${esc(m.image)}"` : '',
  ].filter(Boolean).join(' ');
  // Possession (demandé) : `m.owned` posé serveur par `annotateBaroOwnership` (routes/public.mjs,
  // depuis user_mod — page Mods de l'Arsenal), même grammaire que le badge ✓ du Circuit
  // (`.circuit-owned-badge`) : pastille verte en coin de la tuile, jamais la seule couleur.
  // Bug réel corrigé (2026-09-06, signalé « l'icône dépasse et on ne la voit pas complètement ») :
  // même piège déjà vécu et documenté pour `.circuit-owned-badge` — posée DANS `.baro-mod-art`,
  // qui a `overflow:hidden` (recadre l'image), la pastille se faisait tronquer par ce clip.
  // Fix identique : sortie dans un wrapper SANS clip (`.baro-mod-tile`), `.baro-mod-art` ne
  // contient plus que l'image.
  const owned = m.owned ? ' is-owned' : '';
  const badge = m.owned ? '<span class="baro-owned-badge" data-tip="Already owned">✓</span>' : '';
  return `
    <li class="baro-ledger-row${owned}" role="button" tabindex="0" aria-label="View ${esc(m.name)}" ${d}>
      <span class="baro-mod-tile"><span class="baro-mod-art">${art}</span>${badge}</span>
      <span class="baro-mod-name">${esc(m.name)}</span>
      <span class="baro-mod-prices">${ducats}${credits}</span>
      <span class="baro-mod-go" aria-hidden="true">›</span>
    </li>`;
}

// Ouvre la lightbox partagée (carte de mod en grand, inclinée selon la souris) depuis une
// ligne de registre — cf. showModCard dans core.mjs (mêmes interactions qu'en Acquisition).
function baroOpenFromRow(row) {
  if (!row) return;
  showModCard({
    name: row.dataset.modName,
    card: row.dataset.modCard || null,
    image: row.dataset.modImg || null,
  });
}

// Mise à jour EN PLACE (sans reconstruire tout le conteneur) : à la rotation d'un cycle ou de
// l'arbitration, on remplace UNIQUEMENT la carte dont l'état a changé. Le ticker tourne en
// continu et récupère le nouveau data-expiry au tick suivant → bascule fluide, aucun flash
// global. On retombe sur un rendu complet seulement si la structure a changé (carte apparue/
// disparue, nombre de cycles différent…).
function patchAlerts(data) {
  const wrap = $('#alertsContainer');
  if (!wrap.querySelector('.alerts-layout')) { renderAlerts(data); return; }

  // 1) Cycles open world : remplace en place chaque carte dont l'état/expiry a changé.
  const cycles = (data.cycles || []).filter((c) => CYCLE_META[c.key]);
  if (wrap.querySelectorAll('.wcard').length !== cycles.length) { renderAlerts(data); return; }
  for (const c of cycles) {
    const el = wrap.querySelector(`.wcard[data-key="${c.key}"]`);
    if (!el) { renderAlerts(data); return; }
    if (!el.classList.contains('st-' + c.state) || el.dataset.expiry !== String(c.expiry || '')) {
      el.outerHTML = cycleCard(c);
    }
  }

  // 2) Arbitration : remplace la carte si le nœud a changé (apparition/disparition → rebuild).
  const a = data.arbitration;
  const arbEl = wrap.querySelector('.gcard.arb');
  if (!!a !== !!arbEl) { renderAlerts(data); return; }
  if (a && arbEl.dataset.node !== a.node) arbEl.outerHTML = arbitrationCard(a);

  // 3) Void Trader : remplace la section si l'état (absent/présent), la fenêtre ou le stock
  // de mods Primes a changé (signature). À l'arrivée/départ de Baro, la carte bascule ici.
  // Circuit + Void Trader vivent dans #circuitContainer (cf. renderAlerts).
  const extra = $('#circuitContainer');
  const baroEl = extra && extra.querySelector('.baro-group');
  if (!baroEl) { renderAlerts(data); return; }
  if (baroEl.dataset.sig !== baroSig(data.voidTrader)) baroEl.outerHTML = voidTraderSection(data.voidTrader);

  // 4) Circuit : remplace la section seulement si son contenu (semaine/récompenses) a changé.
  const cgEl = extra.querySelector('.circuit-group');
  if (!cgEl) { renderAlerts(data); return; }
  if (cgEl.dataset.sig !== circuitSig(data.circuit)) cgEl.outerHTML = circuitSection(data.circuit);
}

// Signature du contenu Circuit : sert à la mise à jour en place (on ne reconstruit la section
// que si elle a réellement changé, pas à chaque rotation d'un cycle open world).
function circuitSig(c) {
  if (!c) return 'none';
  const names = (arr) => (arr || []).map((r) => r.name).join(',');
  return `${c.expiry || ''}|${names(c.normal)}|${names(c.hard)}`;
}

// Le Circuit (Duviri) tourne chaque semaine : mode normal → Warframes, Steel Path → armes
// Incarnon. Deux chemins distingués par leur accent (or Vitruvian / acier Steel Path).
function circuitSection(c) {
  if (!c || (!c.normal?.length && !c.hard?.length)) {
    return `<section class="alert-group circuit-group" id="al-circuit" data-sig="none">
        <h3 class="alert-cat">The Circuit</h3>
        <p class="empty">Circuit rewards are unavailable right now.</p>
      </section>`;
  }
  const reset = c.expiry
    ? `<span class="circuit-reset gcard-timer" data-expiry="${c.expiry}"><span class="clk">◷</span> resets in <span class="t">—</span></span>`
    : '';
  return `
    <section class="alert-group circuit-group" id="al-circuit" data-sig="${esc(circuitSig(c))}">
      <h3 class="alert-cat">The Circuit ${reset}</h3>
      <div class="circuit-panel">
        <div class="circuit-grid">
          ${circuitPath('normal', 'Normal', 'Warframes', c.normal)}
          <div class="circuit-div" aria-hidden="true"></div>
          ${circuitPath('steel', 'Steel Path', 'Incarnon weapons', c.hard)}
        </div>
      </div>
    </section>`;
}

function circuitPath(mod, name, sub, rewards) {
  const list = rewards || [];
  // « Owned » côté Steel Path = adaptateur Incarnon EN POCHE (colonne `incarnon_owned`, cf.
  // annotation serveur `annotateCircuitOwnership` — couvre aussi installé), pas la simple
  // possession de l'arme de base → libellé dédié pour ne pas laisser croire que « Owned » =
  // arme en poche.
  const ownedLabel = mod === 'steel' ? 'Incarnon adapter owned' : 'Already owned';
  // Panneau `flex:0 0 auto` (CSS) : largeur = contenu seul, aucun mou à distribuer ici.
  return `
    <div class="circuit-path cp-${mod}">
      <div class="circuit-path-head">
        <span class="circuit-path-name">${esc(name)}</span>
        <span class="circuit-path-sub">${esc(sub)}</span>
      </div>
      <div class="circuit-rewards">
        ${list.map((r) => circuitReward(r, ownedLabel)).join('') || '<p class="empty">No rewards listed.</p>'}
      </div>
    </div>`;
}

function circuitReward(r, ownedLabel) {
  const img = r.image
    ? `<img src="/img/${esc(r.image)}" alt="" loading="lazy">`
    : '<span class="circuit-noimg" aria-hidden="true">◆</span>';
  const owned = r.owned ? ' is-owned' : '';
  const badge = r.owned ? `<span class="circuit-owned-badge" data-tip="${esc(ownedLabel)}">✓</span>` : '';
  return `
    <div class="circuit-reward${owned}" data-tip="${esc(r.name)}${r.owned ? ' · ' + esc(ownedLabel) : ''}">
      <div class="circuit-reward-art">${img}</div>${badge}
      <span class="circuit-reward-name">${esc(r.name)}</span>
    </div>`;
}

function arbitrationCard(a) {
  const fc = 'fc-' + String(a.enemy || '').toLowerCase();
  return `
    <div class="gcard arb ${fc}" data-node="${esc(a.node || '')}">
      <div class="gcard-emblem arb-mark" role="img" aria-label="Arbitration"><i></i></div>
      <div class="gcard-body">
        <div class="gcard-title">${esc(a.type)} <span class="gcard-lvl">(${a.minLevel}-${a.maxLevel})</span> <span class="gcard-faction">${esc(a.enemy)}</span></div>
        <div class="gcard-loc">${esc(a.name)} (${esc(a.planet)})</div>
        <div class="gcard-reward">
          ${a.credits ? `<span class="gcard-credits"><i class="rew-icon credits"></i>${a.credits.toLocaleString('fr-FR')}</span><span class="gcard-plus">+</span>` : ''}
          <span class="gcard-vitusrew"><span class="gcard-vitus">◆</span> Vitus Essence</span>
        </div>
        <div class="gcard-timer" data-expiry="${a.expiry || ''}"><span class="clk">◷</span> <span class="t">—</span></div>
      </div>
      <div class="gcard-emblem fac-mark" role="img" aria-label="${esc(a.enemy)} faction"><i></i></div>
    </div>`;
}

function cycleCard(c) {
  const meta = CYCLE_META[c.key];
  const st = meta.states[c.state] || { label: c.state || '—', sym: '◷' };
  // Cycle ordonné (Duviri) → l'état suivant est le prochain de la spirale ; sinon (bascule à 2)
  // c'est simplement l'autre état.
  let nextKey;
  if (meta.order) {
    const i = meta.order.indexOf(c.state);
    nextKey = i >= 0 ? meta.order[(i + 1) % meta.order.length] : meta.order[0];
  } else {
    nextKey = Object.keys(meta.states).find((k) => k !== c.state);
  }
  const nextLabel = nextKey ? meta.states[nextKey].label : 'Next';
  return `
    <div class="wcard st-${esc(c.state || 'unknown')}" data-key="${esc(c.key)}" data-expiry="${c.expiry || ''}">
      <div class="wcard-head">
        <span class="wcard-name">${esc(meta.name)}</span>
        <span class="wcard-sub">${esc(meta.sub)}</span>
      </div>
      <div class="wcard-state"><span class="wsym">${st.sym}</span> ${esc(st.label)}</div>
      <div class="wcard-next">
        <span class="wcard-next-lbl">${esc(nextLabel)} in</span>
        <span class="gcard-timer wcard-timer" data-expiry="${c.expiry || ''}"><span class="t">—</span></span>
      </div>
    </div>`;
}

function stopAlertTimer() {
  if (alertsTimer) { clearInterval(alertsTimer); alertsTimer = null; }
}

function fmtCountdown(s) {
  // Au-delà de 24 h (seul le reset hebdo du Circuit y arrive) → format en jours, sans les
  // secondes (du bruit à cette échelle). Sinon, format h/m/s habituel (cycles, arbitration).
  if (s >= 86400) {
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d + 'd ' + h + 'h ' + String(m).padStart(2, '0') + 'm';
  }
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? h + 'h ' : '') + String(m).padStart(2, '0') + 'm ' + String(sec).padStart(2, '0') + 's';
}

// Un seul ticker rafraîchit tous les compteurs présents (arbitration + cycles). Dès
// qu'un compteur arrive à expiration, on recharge l'onglet pour récupérer le nouvel état.
function startAlertCountdown() {
  const tick = () => {
    const timers = $$('.gcard-timer[data-expiry]');
    if (!timers.length) { stopAlertTimer(); return; }
    let expired = false;
    for (const node of timers) {
      const tnode = node.querySelector('.t');
      const exp = +node.dataset.expiry;
      if (!exp) { if (tnode) tnode.textContent = '—'; continue; }
      const s = Math.floor((exp - Date.now()) / 1000);
      if (s <= 0) { expired = true; if (tnode) tnode.textContent = 'rotating…'; continue; }
      if (tnode) tnode.textContent = fmtCountdown(s);
    }
    // Un compteur a expiré → on va chercher le nouvel état et on met à jour EN PLACE (patchAlerts,
    // pas de reconstruction du conteneur ni de rechargement de page). Throttlé (flag + cooldown
    // 12 s) et SANS arrêter le ticker : les autres compteurs continuent d'avancer pendant ce temps.
    if (expired && !alertsReloadPending) {
      alertsReloadPending = true;
      const wait = Math.max(1500, 12000 - (Date.now() - lastAlertLoad));
      setTimeout(async () => {
        alertsReloadPending = false;
        if (!$('#view-alerts').classList.contains('active')) return;
        try {
          lastAlertLoad = Date.now();
          patchAlerts(await api('/api/alerts'));
        } catch { /* on retentera à la prochaine expiration */ }
      }, wait);
    }
  };
  tick();
  alertsTimer = setInterval(tick, 1000);
}

// ============ BOUNTIES ============
// Bounties tournantes des 3 hubs « modernes » (Zariman / Sanctum Anatomica / Höllvania).
// Leur contenu (type de mission + objectif + niveau, par palier) n'est PAS dans le
// worldstate public → résolu côté serveur via browse.wf (/api/bounties). On met en avant
// le TYPE DE MISSION par palier (l'info recherchée). Signature : une échelle verticale par
// zone — le niveau monte de palier en palier (vraie escalade → l'ordre porte du sens).
// Accent par zone (encode QUELLE zone) via une classe CSS (pas de style inline → CSP).
const BOUNTY_ZONE_CLASS = {
  ZarimanSyndicate: 'bz-holdfasts',
  EntratiLabSyndicate: 'bz-cavia',
  HexSyndicate: 'bz-hex',
};

async function loadBounties() {
  if (bountyLoading) return;
  bountyLoading = true;
  lastBountyLoad = Date.now();
  const wrap = $('#bountiesContainer');
  // « Loading… » seulement au 1er chargement ; aux refresh auto on garde l'affichage.
  const firstLoad = !wrap.querySelector('.bounty-zone');
  if (firstLoad) wrap.innerHTML = '<p class="empty">Loading bounties…</p>';
  try {
    // Règles Bounty Alerts chargées EN PLUS du cycle live (2026-09-15, demandé « highlight la
    // bounty correspondant à une alert dans cycles & bounties ») — `fetchBaRules()` ne rejette
    // jamais (catch interne → `[]`), même cache que le badge/le sous-onglet Bounty Alerts, donc un
    // simple `Promise.all` suffit sans coût réseau supplémentaire si déjà chargé ailleurs.
    const [data, rules] = await Promise.all([api('/api/bounties'), fetchBaRules()]);
    renderBounties(data, rules);
  } catch {
    if (firstLoad) wrap.innerHTML = '<p class="empty">Could not load bounties. Try again later.</p>';
  } finally {
    bountyLoading = false;
  }
}

function renderBounties(data, rules) {
  const wrap = $('#bountiesContainer');
  stopBountyTimer();
  const zones = (data && data.zones) || [];
  if (!zones.length) {
    wrap.innerHTML = '<p class="empty">Bounties are unavailable right now.</p>';
    return;
  }
  const reset = data.expiry
    ? `<span class="bounty-reset" data-expiry="${data.expiry}"><span class="clk">◷</span> resets in <span class="t">—</span></span>`
    : '';
  // Paliers qui matchent une alerte ACTIVE (2026-09-15, demandé) : réutilise `matchAllBountyAlerts`
  // (module PUR déjà testé, même fonction que le panneau « Matching right now » de l'onglet Bounty
  // Alerts — filtre déjà les règles désactivées) plutôt que refaire le matching ici. Regroupé par
  // zone puis par numéro de palier pour un lookup O(1) dans `bountyTierRow` ; chaque entrée porte
  // les RÈGLES qui ont matché (pour la tooltip), pas juste un booléen.
  const hitsByZone = new Map();
  for (const h of matchAllBountyAlerts(rules, zones)) {
    let byTier = hitsByZone.get(h.zoneKey);
    if (!byTier) hitsByZone.set(h.zoneKey, (byTier = new Map()));
    byTier.set(h.tier.tier, h.rules);
  }
  wrap.innerHTML = `
    <div class="bounty-board" id="al-bounties">
      <div class="bounty-head">
        <span class="bounty-eyebrow">Current rotation</span>
        ${reset}
      </div>
      <div class="bounty-zones">
        ${zones.map((z) => bountyZoneCard(data, z, hitsByZone.get(z.key))).join('')}
      </div>
    </div>`;
  startBountyCountdown();
}

function bountyZoneCard(data, z, matchByTier) {
  const cls = BOUNTY_ZONE_CLASS[z.key] || '';
  // Bandeau spécifique Zariman : faction du jour (badge en tête, à droite) + récompenses
  // de rotation (Caliban / armes Archon / pièce Sporothrix), qui ne concernent que cette zone.
  let faction = '', meta = '';
  if (z.key === 'ZarimanSyndicate') {
    if (data.zarimanFaction) {
      const fc = esc(data.zarimanFaction.toLowerCase());
      faction = `<span class="bounty-faction fc-${fc}"><i></i>${esc(data.zarimanFaction)}</span>`;
    }
    const bits = [];
    if (data.rotRewards && data.rotRewards.length)
      bits.push(`<span class="bounty-rot"><b>Rot ${esc(data.rot || '?')}</b> ${esc(data.rotRewards.join(', '))}</span>`);
    if (data.vaultRewards && data.vaultRewards.length)
      bits.push(`<span class="bounty-rot"><b>Vault ${esc(data.vaultRot || '?')}</b> ${esc(data.vaultRewards.join(', '))}</span>`);
    if (bits.length) meta = `<div class="bounty-zone-meta">${bits.join('')}</div>`;
  }
  return `
    <section class="bounty-zone ${cls}">
      <header class="bounty-zone-head">
        <div class="bounty-zone-titles">
          <h3 class="bounty-zone-name">${esc(z.syndicate)}</h3>
          <span class="bounty-zone-place">${esc(z.place)}</span>
        </div>
        ${faction}
      </header>
      ${meta}
      <ol class="bounty-ladder">
        ${(z.tiers || [])
          // Re-signalé (Deimos) : masquer le seul niveau ne suffisait pas, la rangée restait
          // affichée VIDE (juste le losange de la piste) — « emplacements en trop ». Ces paliers
          // « Isolation Vault » n'ont structurellement AUCUN nom exploitable (`jobType` absent du
          // worldstate DE lui-même, cf. commentaire de `bountyTierRow`) : sans titre ET sans nœud,
          // la rangée n'apporte rien à afficher — retirée de la liste plutôt que rendue à vide.
          .filter((t) => t.missionType || t.node)
          .map((t) => bountyTierRow(t, matchByTier && matchByTier.get(t.tier)))
          .join('') || '<li class="bounty-empty">No bounties listed.</li>'}
      </ol>
    </section>`;
}

// `matchedRules` = tableau des règles Bounty Alerts ACTIVES qui matchent CE palier (déjà résolu par
// `renderBounties`/`matchAllBountyAlerts`), ou undefined/vide si aucune. La tuile entière est
// surlignée (fond + rail gauche, jamais la seule couleur — règle du site) + une puce dédiée nommant
// explicitement « Alert », tooltip = résumé(s) de la/les règle(s) qui ont matché (réutilise
// `bountyAlertSummary`, module pur déjà testé, même texte que l'info-bulle du sous-onglet Bounty
// Alerts).
function bountyTierRow(t, matchedRules) {
  // Le type de mission est mis en avant. Pour les nœuds Höllvania dont le nom le contient
  // déjà (missionType null), le nom du nœud fait office de titre.
  const headline = t.missionType || t.node;
  // Signalé sur capture (Deimos) : quelques paliers « Isolation Vault » n'ont AUCUN `jobType` dans
  // le worldstate DE (vérifié sur le brut — `Jobs[]` y porte `jobType:null` pour ces 3 entrées
  // précises, juste une table de récompenses `VaultBountyTier*` sans nom associable) → `headline`
  // reste vide, aucun repli honnête possible (deviner un nom serait fabriquer une donnée). Le
  // niveau affiché SEUL, sans savoir à quelle mission il s'applique, n'a plus de sens ni de valeur
  // informative → masqué pour CES rangées précises (jamais pour les autres, dont « Brute Force »
  // qui a un vrai nom malgré un niveau déjà documenté comme suspect).
  const lvl = headline ? ((t.minLevel != null && t.maxLevel != null) ? `${t.minLevel}–${t.maxLevel}` : '—') : '';
  const node = t.missionType ? `<span class="bounty-node">${esc(t.node)}</span>` : '';
  const ally = t.ally ? `<span class="bounty-ally" data-tip="Hex member who joins the mission"><i class="bounty-ally-ic" aria-hidden="true"></i>${esc(t.ally)}</span>` : '';
  const isMatch = !!(matchedRules && matchedRules.length);
  const alertTitle = isMatch
    ? matchedRules.map((r) => (r.label ? r.label : bountyAlertSummary(r, (n) => baTierLabel(n, r.hub)))).join(' · ')
    : '';
  const alertTag = isMatch
    ? `<span class="bounty-alert-tag" data-tip="Matches your alert: ${esc(alertTitle)}">🔔 Alert</span>`
    : '';
  return `
    <li class="bounty-tier${isMatch ? ' is-alert-match' : ''}">
      <div class="bounty-rung">${lvl ? `<span class="bounty-lvl">${esc(lvl)}</span>` : ''}</div>
      <div class="bounty-tier-main">
        <div class="bounty-tier-top">
          <span class="bounty-tier-titles"><span class="bounty-mt">${esc(headline)}</span>${node}</span>
          <span class="bounty-tier-tags">${alertTag}${ally}</span>
        </div>
        <p class="bounty-obj">${esc(t.objective || '')}</p>
      </div>
    </li>`;
}

function stopBountyTimer() {
  if (bountyTimer) { clearInterval(bountyTimer); bountyTimer = null; }
}

// Compteur de reset (rotation unique pour les 3 zones). À l'expiration, la rotation a
// tourné → on recharge tout (re-render complet : le board entier change), throttlé et
// sans arrêter le ticker.
function startBountyCountdown() {
  const tick = () => {
    const node = $('#bountiesContainer .bounty-reset[data-expiry]');
    if (!node) { stopBountyTimer(); return; }
    const tnode = node.querySelector('.t');
    const exp = +node.dataset.expiry;
    if (!exp) { if (tnode) tnode.textContent = '—'; return; }
    const s = Math.floor((exp - Date.now()) / 1000);
    if (s > 0) { if (tnode) tnode.textContent = fmtCountdown(s); return; }
    if (tnode) tnode.textContent = 'rotating…';
    if (!bountyReloadPending) {
      bountyReloadPending = true;
      const wait = Math.max(1500, 12000 - (Date.now() - lastBountyLoad));
      setTimeout(async () => {
        bountyReloadPending = false;
        if (!$('#view-alerts').classList.contains('active')) return;
        try {
          lastBountyLoad = Date.now();
          const [data, rules] = await Promise.all([api('/api/bounties'), fetchBaRules()]);
          renderBounties(data, rules);
        } catch { /* on retentera au prochain tick */ }
      }, wait);
    }
  };
  tick();
  bountyTimer = setInterval(tick, 1000);
}

// Arrêt du compteur Alerts quand on quitte l'onglet (appelé par activateTab dans app.js).
function stopAlertsTimer() { if (alertsTimer) { clearInterval(alertsTimer); alertsTimer = null; } }

// ============ BOUNTY ALERTS ============
// Sous-onglet dédié (2026-09-13, demandé « un onglet dédié au paramétrage d'alerte de bounties
// qui me permet de configurer une alerte pour un style de mission / des objectifs secondaires
// spéciaux et un palier minimum ») : règles persistées SERVEUR (user_bounty_alert, cross-device —
// routes/bounty-alerts.mjs), matchées CLIENT-SIDE contre le cycle de bounties EN COURS (module PUR
// `bounty-alerts.mjs`, zéro recalcul serveur — même principe que les favoris de nœud de Fissures).
// Une veille de fond (jamais arrêtée, patron `fissWatcher`) pose badge + toast même hors de ce
// sous-onglet et de l'onglet Alerts tout entier, dès la 1ʳᵉ visite de la session.
let baRules = null;      // cache des règles (invalidé à chaque mutation ou ouverture du panneau)
let baBounties = null;   // dernier payload /api/bounties (2026-09-13) : ALIMENTE les 3 selects
                          // cascadés mission style/objectif/niveau (cf. baMissionTypesFor/
                          // baObjectivesFor, qui lisent désormais `.catalog` — le catalogue STATIQUE
                          // de tout ce qu'un hub peut rotationner, PAS seulement le cycle en cours,
                          // cf. commentaire dédié plus bas) ET les libellés « niveau des mobs » du
                          // champ Minimum tier — un seul cache module au lieu de threader `bounties`
                          // à travers baFormHTML/tierOptionsHTML/baStartEdit à chaque appel.
let baWatcher = null;    // intervalle de fond, jamais arrêté une fois démarré
let baSeenExpiry = null; // dernier `data.expiry` de cycle déjà « vu » (dédup du toast au cycle)

// État du formulaire d'ajout/édition (2026-09-15, refonte : chips à un seul clic + remplace le
// `<select multiple>`/checkbox — même patron `fst`/`loDraft` que rivens.mjs/app.js, plus adapté
// que relire un `<select multiple>` DOM à chaque clic puisque les chips sont de simples boutons
// nus, sans valeur de champ native à lire). `baFormOpen` : le formulaire est replié par défaut
// derrière un bouton « + Add alert », jamais affiché en permanence (page réorganisée pour mettre
// « qu'est-ce qui matche MAINTENANT » en premier, cf. `renderBountyAlerts`).
let baDraft = null;
let baFormOpen = false;

// Construit un draft depuis une règle existante (édition) ou `{}` (création) — un axe déjà en
// exclusion (liste non vide) rouvre directement en mode Exclude, sinon Match avec sa valeur
// spécifique éventuelle.
function baDraftFromRule(r) {
  return {
    id: r.id || null,
    label: r.label || '',
    hub: r.hub || '',
    mt: (r.missionTypeExclude && r.missionTypeExclude.length)
      ? { mode: 'exclude', value: '', exclude: [...r.missionTypeExclude] }
      : { mode: 'match', value: r.missionType || '', exclude: [] },
    obj: (r.objectiveExclude && r.objectiveExclude.length)
      ? { mode: 'exclude', value: '', exclude: [...r.objectiveExclude] }
      : { mode: 'match', value: r.objective || '', exclude: [] },
    tier: (r.minTierExclude && r.minTierExclude.length)
      ? { mode: 'exclude', value: '', exclude: r.minTierExclude.map(String) }
      : { mode: 'match', value: r.minTier != null ? String(r.minTier) : '', exclude: [] },
  };
}

async function fetchBaRules() {
  if (baRules) return baRules;
  try { baRules = (await api('/api/bounty-alerts')).rules || []; }
  catch { baRules = []; }
  return baRules;
}

function hubOptionsHTML(selected) {
  const opts = ['<option value="">Any hub</option>'];
  for (const [key, label] of Object.entries(BOUNTY_HUB_LABEL)) {
    opts.push(`<option value="${esc(key)}"${key === selected ? ' selected' : ''}>${esc(label)}</option>`);
  }
  return opts.join('');
}

// Zones du cycle live filtrées au hub choisi (ou toutes si « Any hub »).
function baZones(hub) {
  const zones = (baBounties && baBounties.zones) || [];
  return hub ? zones.filter((z) => z.key === hub) : zones;
}

// Types de mission possibles pour le hub choisi (2026-09-14) : `baBounties.catalog[hub]`
// (server.mjs `bountyCatalog`) — dérivé des exports PUBLICS DE (`ExportRegions.json`) mais
// INDÉPENDANT de la rotation : tous les nœuds du tileset propre au hub donnent tous les types de
// mission qu'il peut jamais tirer. Cycle live gardé en UNION pure défensive.
function baMissionTypesFor(hub) {
  // Dédup par FORME normalisée (`baNorm`), pas par chaîne exacte — cf. `baObjectivesFor` pour le
  // même correctif motivé par un vrai bug observé (casse différente catalogue↔cycle live).
  const map = new Map();
  const cat = baBounties && baBounties.catalog && baBounties.catalog[hub];
  if (cat) for (const v of cat.missionTypes || []) { const k = baNorm(v); if (k && !map.has(k)) map.set(k, v); }
  for (const z of baZones(hub)) for (const t of z.tiers || []) {
    const v = tierMissionTypeText(t); const k = baNorm(v);
    if (k && !map.has(k)) map.set(k, v);
  }
  return [...map.values()].sort();
}

// Objectifs possibles pour le hub + le TYPE choisi — 2ᵉ passe (2026-09-14, re-précisé « zariman
// extermination je ne veux pas avoir accès aux secondaires exclusifs au void cascade ou flood »).
// La 1ʳᵉ version (catalogue statique par NAMESPACE de challenge entier, hub-scopé mais PAS
// type-scopé — aucune source ne documente fiablement quel objectif appartient à quel type,
// l'utiliser pour un scoping par type aurait soit tout montré soit inventé une corrélation fausse.
// Remplacé par le journal OBSERVÉ `catalog[hub].objectivesByType` (server.mjs
// `recordBountySightings`) : ne contient QUE les (type,objectif) RÉELLEMENT vus ensemble sur un
// cycle live traversé par le serveur — jamais un objectif exclusif à Void Cascade/Flood ne peut
// apparaître sous Exterminate, puisqu'il n'aura jamais été observé sous cette clé. `missionType`
// vide n'est PLUS appelé côté select (3ᵉ passe, 2026-09-14, converti texte+datalist → cascade
// STRICTE « seulement ceux exclusifs aux paramètres précédents ») : le champ Objective reste
// VERROUILLÉ tant qu'aucun style n'est choisi (cf. `baFormHTML`/`objLocked`), ce repli hub-large ne
// sert donc plus qu'à la reconstitution ponctuelle d'un `matchAllBountyAlerts`/tri déjà persistés
// sans type —
// gardé pour ne jamais planter sur une règle ancienne créée avant ce verrouillage. Match du type en
// substring insensible à la casse (comme `matchBountyAlertRule`), le cycle live du hub est croisé
// en plus (toujours certain pour CE cycle précis, même avant tout journal accumulé). **Bug réel
// corrigé (2026-09-15, signalé sur capture « doublons dans les objectifs secondaires » — « Find A
// Zarium Accolade And Take It To Melica » / « Find a Zarium Accolade and take it to Melica »,
// « Complete this Bounty in 6 Minutes » / « Complete this bounty in minutes »)** : le catalogue
// serveur (`cat.objectivesByType`, déjà dédupliqué par FORME normalisée côté server.mjs) et le
// cycle LIVE du hub (`t.objective`, texte BRUT non normalisé — casse/comptage réels de CE cycle)
// atterrissaient dans le MÊME `Set` JS, qui ne dédup que par égalité de chaîne STRICTE — le même
// objectif conceptuel, orthographié différemment par les 2 sources, formait 2 entrées distinctes.
// Remplacé par un `Map` clé=`baNorm(v)` (même normalisation que `matchBountyAlertRule`/le
// catalogue serveur) → une seule entrée par objectif réel, quelle que soit la source qui l'a
// fournie en premier. **Portée hub+type vérifiée saine par ailleurs** (pas de fuite trouvée au-delà
// de ce doublon de forme) : `cat` est déjà scopé au HUB choisi (`catalog[hub]`, jamais les autres
// hubs) ; au sein d'un hub, le seul cas où un type « hérite » des objectifs d'un AUTRE typeKey est
// le type COMPOSÉ documenté de Höllvania (« Techrot Exterminate » ⊃ « Exterminate »), cohérent avec
// `matchBountyAlertRule` elle-même (un rule mission_type="Exterminate" matche AUSSI une occurrence
// live « Techrot Exterminate » par substring) — proposer ces objectifs comme candidats est donc
// fidèle à ce que la règle matchera réellement, pas une fuite.
function baObjectivesFor(hub, missionType) {
  const mt = String(missionType || '').trim();
  const cat = baBounties && baBounties.catalog && baBounties.catalog[hub];
  const map = new Map();
  const add = (v) => { const k = baNorm(v); if (k && !map.has(k)) map.set(k, v); };
  if (!mt) {
    if (cat) for (const v of cat.objectivesAll || []) add(v);
    for (const z of baZones(hub)) for (const t of z.tiers || []) if (t.objective) add(t.objective);
  } else {
    const mtLower = mt.toLowerCase();
    if (cat && cat.objectivesByType) {
      for (const [typeKey, objs] of Object.entries(cat.objectivesByType)) {
        if (typeKey.toLowerCase().includes(mtLower) || mtLower.includes(typeKey.toLowerCase())) {
          for (const v of objs) add(v);
        }
      }
    }
    for (const z of baZones(hub)) {
      for (const t of z.tiers || []) {
        if (t.objective && tierMissionTypeText(t).toLowerCase().includes(mtLower)) add(t.objective);
      }
    }
  }
  return [...map.values()].sort();
}

// Un palier n'est « réel » que s'il a un nom exploitable — EXACTEMENT le filtre déjà appliqué par
// `bountyZoneCard` (`.filter((t) => t.missionType || t.node)`) avant de le rendre sur le board
// Cycles & Bounties. Certains paliers Deimos (Isolation Vault, `jobType` absent du worldstate DE,
// cf. `deimosBountyZone` server.mjs) portent quand même un `minLevel`/`maxLevel` réels sans aucun
// titre associable — le board les masque entièrement (rangée vide sans valeur), mais rien ne
// filtrait ce même signal côté Bounty Alerts : `baTierLabel`/`baTierChipRowHTML` les comptaient
// comme des paliers normaux, la « répartition des niveaux » du picker « Minimum mob level »
// divergeait donc de celle réellement affichée sur le board (2026-09-21, signalé).
function baIsNamedTier(t) {
  return !!(t && (t.missionType || t.node));
}

// Libellé « niveau des mobs » d'un palier de tier abstrait (2026-09-13, demandé « indique plutôt
// le lvl des mobs… plutôt que le tier » — même convention que le board Bounties lui-même, qui
// n'affiche JAMAIS de numéro de tier nu, cf. `bountyTierRow`/`.bounty-lvl`). `min_tier` reste un
// palier 1..7 en base (un seuil « au moins aussi profond dans la rotation », valable quel que soit
// le hub) — seul le LIBELLÉ affiché change, résolu depuis le cycle live : borne min/max au tier
// donné à travers le(s) hub(s) considéré(s) (un seul si `hub` choisi, sinon amplitude sur les 3).
// Seuls les paliers NOMMÉS (`baIsNamedTier`) alimentent l'amplitude — un palier fantôme (Isolation
// Vault) n'a jamais fait partie de la rotation visible, son niveau ne doit jamais s'y mélanger.
// Repli sur « Tier N+ » si aucune donnée live n'est encore chargée (formulaire ouvert avant le
// 1ᵉʳ fetch), ou si le tier N référencé par une règle déjà sauvée ne correspond plus à aucun palier
// nommé (ex. règle créée avant ce correctif sur un ex-palier fantôme) — jamais un blanc.
function baTierLabel(tierNum, hub) {
  let lo = null, hi = null;
  for (const z of baZones(hub)) {
    const t = (z.tiers || []).find((x) => x.tier === tierNum && baIsNamedTier(x));
    if (!t || t.minLevel == null) continue;
    if (lo == null || t.minLevel < lo) lo = t.minLevel;
    if (hi == null || t.maxLevel > hi) hi = t.maxLevel;
  }
  return lo == null ? `Tier ${tierNum}+` : `Lv ${lo}–${hi}+`;
}

// Toggle Match/Exclude (2026-09-15 : chips à un clic, remplace le select simple + `<select
// multiple>` + checkbox ; re-signalé le même jour « pas de segmented bouton pour cette partie
// plutôt toggle » — un `.seg` à 2 états mutuellement exclusifs EST déjà un binaire, exactement ce
// qu'un `.switch` exprime avec un seul contrôle au lieu de 2 boutons ; même composant que « Hide
// completed »/« Show hidden tasks » ailleurs sur le site) : décoché = Match (une seule chip active
// à la fois, recliquer la chip active la désélectionne, retour à « Any ») ; coché = Exclude
// (plusieurs chips actives en même temps, chacune togglée par son propre clic).
function baModeSegHTML(axis, mode) {
  const checked = mode === 'exclude';
  return `<label class="switch energy ba-mode-toggle">
    <input type="checkbox" class="ba-mode-check" data-axis="${axis}"${checked ? ' checked' : ''}>
    <span></span> Exclude
  </label>`;
}

// Rangée de chips pour un axe texte (Mission style/Objective) — `activeSet` porte soit la seule
// valeur Match choisie (0 ou 1 élément), soit toute la liste Exclude.
function baChipRowHTML(axis, candidates, activeSet) {
  if (!candidates.length) return '<p class="ba-chip-empty">Nothing known yet for this hub.</p>';
  return `<div class="chips">${candidates.map((v) => {
    const on = activeSet.has(v);
    return `<button type="button" class="chip ba-chip${on ? ' on' : ''}" data-axis="${axis}" data-v="${esc(v)}" aria-pressed="${on}">${esc(v)}</button>`;
  }).join('')}</div>`;
}

// Rangée de chips « Minimum mob level » : un chip par numéro de tier RÉELLEMENT nommé dans au
// moins une des zones considérées (`baIsNamedTier` — dérivé du cycle LIVE, jamais une constante
// fixe, 2026-09-15 demandé « adapte le level des missions/mobs au hub »). Zariman/Cavia s'arrêtent
// à 5 paliers, Höllvania à 7, Deimos à 6 au moment d'écrire ceci (PAS un catalogue figé comme les 3
// autres hubs) — un chiffre fixe (l'ex-« 7 » codé en dur) coupait les paliers 8-9 de Deimos. Seuls
// les paliers NOMMÉS comptent (2026-09-21) : Deimos porte aussi 3 paliers « Isolation Vault » sans
// aucun titre (`jobType` absent du worldstate DE) mais avec un `minLevel`/`maxLevel` réels — le
// board Cycles & Bounties les masque déjà entièrement (rangée sans rien à afficher), les compter
// ici gonflait le nombre de paliers du picker au-delà de ce que la rotation affiche vraiment.
// Énumérer les numéros RÉELLEMENT nommés (plutôt qu'un simple 1..max) reste robuste même si un
// futur palier fantôme s'intercalait entre 2 paliers nommés au lieu de rester en fin de liste comme
// aujourd'hui. « Any hub » (hub='') prend l'union des numéros nommés sur les 4 zones — cohérent
// avec `baTierLabel(n,'')` qui balaie déjà toutes les zones pour calculer l'amplitude d'un palier.
function baTierChipRowHTML(hub, activeSet) {
  const nums = new Set();
  for (const z of baZones(hub)) for (const t of z.tiers || []) if (baIsNamedTier(t)) nums.add(t.tier);
  const out = [];
  for (const i of [...nums].sort((a, b) => a - b)) {
    const v = String(i);
    const on = activeSet.has(v);
    out.push(`<button type="button" class="chip ba-chip${on ? ' on' : ''}" data-axis="tier" data-v="${v}" aria-pressed="${on}">${esc(baTierLabel(i, hub))}</button>`);
  }
  return `<div class="chips">${out.join('')}</div>`;
}

// Rendue depuis l'état module `baDraft` (pas de paramètre : un seul formulaire à la fois, ouvert
// soit en création soit en édition — cf. `baDraftFromRule`/`baFormOpen`). `data-edit-id` sur le
// conteneur dit à `baSaveForm` s'il faut PUT ou POST, sans variable séparée à garder synchro.
function baFormHTML() {
  const d = baDraft;
  const hub = d.hub || '';
  const mt = d.mt.mode === 'match' ? d.mt.value : ''; // exclusion = aucun type précis → Objective reste verrouillé
  const objLocked = !mt;
  return `
    <div class="ba-form" id="baForm" data-edit-id="${d.id || ''}">
      <div class="rv-sec">
        <div class="ba-form-row">
          <label class="ba-field ba-field-label">Label (optional)
            <input type="text" id="baLabel" maxlength="60" placeholder="e.g. Rescue farming" value="${esc(d.label || '')}">
          </label>
          <label class="ba-field ba-field-hub">Hub
            <select id="baHub">${hubOptionsHTML(hub)}</select>
          </label>
        </div>
      </div>
      <div class="rv-sec" id="baMtField">
        <div class="ba-sec-head">
          <h3 class="rv-sec-h">Mission style</h3>
          ${baModeSegHTML('mt', d.mt.mode)}
        </div>
        ${baChipRowHTML('mt', baMissionTypesFor(hub), d.mt.mode === 'match' ? new Set(d.mt.value ? [d.mt.value] : []) : new Set(d.mt.exclude))}
      </div>
      <div class="rv-sec" id="baObjField"${hub === 'EntratiSyndicate' ? ' hidden' : ''}>
        <div class="ba-sec-head">
          <h3 class="rv-sec-h">Secondary objective</h3>
          ${objLocked ? '' : baModeSegHTML('obj', d.obj.mode)}
        </div>
        ${objLocked
          ? '<p class="ba-chip-empty">Pick a mission style first.</p>'
          : baChipRowHTML('obj', baObjectivesFor(hub, mt), d.obj.mode === 'match' ? new Set(d.obj.value ? [d.obj.value] : []) : new Set(d.obj.exclude))}
      </div>
      <div class="rv-sec" id="baTierField">
        <div class="ba-sec-head">
          <h3 class="rv-sec-h">Minimum mob level</h3>
          ${baModeSegHTML('tier', d.tier.mode)}
        </div>
        ${baTierChipRowHTML(hub, d.tier.mode === 'match' ? new Set(d.tier.value ? [d.tier.value] : []) : new Set(d.tier.exclude))}
      </div>
      <div class="rv-sec">
        <p class="hint">At least one filter is required. Click a value once to match it, click it again for Any. Switch a field to Exclude to match every value except the ones you pick — no ctrl/cmd-click needed.</p>
        <div class="ba-form-foot">
          <button type="button" class="btn primary" id="baSave">${d.id ? 'Save changes' : 'Add alert'}</button>
          <button type="button" class="btn ghost" id="baCancel">Cancel</button>
        </div>
      </div>
    </div>`;
}

// Rangée de chips par critère (2026-09-15, refonte — remplace la phrase auto-générée d'un bloc
// (« … except "A", "B", "C" » collée bout à bout) par UNE chip par valeur, cohérent avec le
// formulaire d'édition juste au-dessus qui montre déjà chaque valeur comme une chip séparée) :
// chip neutre = valeur MATCH exacte, chip teintée danger = valeur EXCLUE (« ≠ » préfixé, même code
// couleur que les chips en mode Exclude du formulaire).
function baRuleCriteriaHTML(r) {
  const chips = [];
  const chip = (text, exclude) => `<span class="chip ba-rule-chip${exclude ? ' is-exclude' : ''}">${exclude ? '≠ ' : ''}${esc(text)}</span>`;
  if (r.hub) chips.push(chip(BOUNTY_HUB_LABEL[r.hub] || r.hub, false));
  if (r.missionType) chips.push(chip(r.missionType, false));
  else for (const v of r.missionTypeExclude || []) chips.push(chip(v, true));
  if (r.objective) chips.push(chip(r.objective, false));
  else for (const v of r.objectiveExclude || []) chips.push(chip(v, true));
  if (r.minTier != null && r.minTier !== '') chips.push(chip(baTierLabel(Number(r.minTier), r.hub), false));
  else for (const n of r.minTierExclude || []) chips.push(chip(baTierLabel(Number(n), r.hub), true));
  return chips.length ? chips.join('') : '<span class="ba-rule-crit-empty">Any bounty</span>';
}

function baRuleRowHTML(r) {
  // `data-tip` (popover stylé `.tip-pop`, 2026-09-16 — remplace l'ex-`title` natif) = la phrase
  // complète en 1 ligne (module PUR déjà testé), gardée pour qui préfère lire une phrase — le
  // rendu visuel passe désormais par des chips (cf. ci-dessus), bien plus lisible qu'un seul bloc
  // de texte tronqué chargé de guillemets et de virgules.
  const summary = bountyAlertSummary(r, (n) => baTierLabel(n, r.hub));
  return `
    <div class="ba-rule${r.enabled ? '' : ' is-off'}" data-id="${r.id}">
      <label class="switch energy ba-rule-toggle">
        <input type="checkbox" class="ba-toggle" ${r.enabled ? 'checked' : ''}>
        <span></span>
      </label>
      <div class="ba-rule-body">
        ${r.label ? `<div class="ba-rule-title">${esc(r.label)}</div>` : ''}
        <div class="ba-rule-crit" data-tip="${esc(summary)}">${baRuleCriteriaHTML(r)}</div>
      </div>
      <div class="ba-rule-actions">
        <button type="button" class="ba-edit" data-tip="Edit" aria-label="Edit alert">✎</button>
        <button type="button" class="ba-del" data-tip="Delete" aria-label="Delete alert">✕</button>
      </div>
    </div>`;
}

// Niveau des mobs plutôt qu'un numéro de tier nu (2026-09-13, demandé — même convention que le
// board Bounties lui-même, `bountyTierRow`/`.bounty-lvl`, qui n'affiche jamais « Tier N »).
function baHitLevel(t) {
  return (t.minLevel != null && t.maxLevel != null) ? `Lv ${t.minLevel}–${t.maxLevel}` : `Tier ${t.tier}`;
}

function baHitsHTML(rules, bounties) {
  if (!bounties || !bounties.zones) return '<p class="empty">Bounty data unavailable right now.</p>';
  const hits = matchAllBountyAlerts(rules, bounties.zones);
  if (!hits.length) return '<p class="empty">No bounty in the current rotation matches your alerts.</p>';
  return `<ul class="ba-hits">${hits.map((h) => `
    <li class="ba-hit">
      <span class="ba-hit-zone">${esc(h.syndicate)}</span>
      <span class="ba-hit-tier">${esc(baHitLevel(h.tier))}</span>
      <span class="ba-hit-mt">${esc(h.tier.missionType || h.tier.node)}</span>
      <span class="ba-hit-obj">${esc(h.tier.objective || '')}</span>
    </li>`).join('')}</ul>`;
}

// Réorganisée (2026-09-15, demandé « remets en forme la page ») autour de la vraie question de
// cet onglet — « est-ce que quelque chose matche MAINTENANT » avant « quelles règles j'ai posées » :
// statbar (compte total/actives/matches) → panneau hero « Matching right now » → liste des règles,
// avec le formulaire replié par défaut derrière un bouton « + Add alert » (`baFormOpen`) plutôt
// qu'un gros bloc toujours grand ouvert.
function renderBountyAlerts(rules, bounties) {
  const wrap = $('#bountyAlertsContainer');
  if (!baDraft) baDraft = baDraftFromRule({}); // 1er montage : formulaire de création vierge
  const enabledCount = rules.filter((r) => r.enabled !== false).length;
  const hits = (bounties && bounties.zones) ? matchAllBountyAlerts(rules, bounties.zones) : [];
  wrap.innerHTML = `
    <div class="statbar ba-statbar">
      <div class="stat"><div class="n">${rules.length}</div><div class="l">Alerts</div></div>
      <div class="stat owned"><div class="n">${enabledCount}</div><div class="l">Active</div></div>
      <div class="stat prime"><div class="n">${hits.length}</div><div class="l">Matching now</div></div>
    </div>
    <div class="ba-hero">
      <h3>Matching right now</h3>
      ${baHitsHTML(rules, bounties)}
    </div>
    <div class="ba-rules-head">
      <h3>Your alerts</h3>
      ${baFormOpen ? '' : '<button type="button" class="btn primary small" id="baAddBtn">＋ Add alert</button>'}
    </div>
    ${baFormOpen ? `<div class="ba-form-wrap">${baFormHTML()}</div>` : ''}
    <div class="ba-list" id="baList">
      ${rules.length ? rules.map(baRuleRowHTML).join('') : '<p class="empty">No bounty alert yet — add one above.</p>'}
    </div>`;
}

let baLoading = false;
async function loadBountyAlerts() {
  if (baLoading) return;
  baLoading = true;
  const wrap = $('#bountyAlertsContainer');
  if (!wrap.querySelector('.ba-list')) wrap.innerHTML = '<p class="empty">Loading…</p>';
  try {
    baRules = null; // re-fetch franc (petite liste, coût négligeable) : reflète les mutations d'ailleurs
    const [rules, bounties] = await Promise.all([fetchBaRules(), api('/api/bounties').catch(() => null)]);
    baBounties = bounties; // cache module (chips cascadées + libellés « niveau », cf. plus haut)
    renderBountyAlerts(rules, bounties);
  } finally {
    baLoading = false;
  }
}

// Re-render du formulaire SEUL (mode/chip togglés, hub changé) — pas besoin de refetch, l'état vit
// entièrement dans `baDraft`. `outerHTML` (pas `innerHTML`) : le conteneur `#baForm` lui-même porte
// `data-edit-id`, reconstruit à chaque fois par `baFormHTML()`.
function baRenderForm() {
  const form = $('#baForm');
  if (form) form.outerHTML = baFormHTML();
}

function baSetMode(axis, mode) {
  const a = baDraft[axis];
  if (a.mode === mode) return;
  a.mode = mode; a.value = ''; a.exclude = [];
  if (axis === 'mt') { baDraft.obj.value = ''; baDraft.obj.exclude = []; } // cascade Objective
  baRenderForm();
}

function baToggleChip(axis, v) {
  const a = baDraft[axis];
  if (a.mode === 'match') {
    a.value = (a.value === v) ? '' : v; // recliquer la chip active = retour à Any
    if (axis === 'mt') { baDraft.obj.value = ''; baDraft.obj.exclude = []; } // cascade Objective
  } else {
    const i = a.exclude.indexOf(v);
    if (i >= 0) a.exclude.splice(i, 1); else a.exclude.push(v);
  }
  baRenderForm();
}

// Les candidats de Mission style/Objective dépendent du hub — repartent à Any (le palier minimum,
// lui, garde sa valeur : ses 7 candidats 1..7 ne dépendent pas du hub, seul leur LIBELLÉ de niveau
// change, recalculé par `baRenderForm` tout seul).
function baSetHub(hub) {
  if (baDraft.hub === hub) return;
  baDraft.hub = hub;
  baDraft.mt.value = ''; baDraft.mt.exclude = [];
  baDraft.obj.value = ''; baDraft.obj.exclude = [];
  baRenderForm();
}

async function baSaveForm() {
  const form = $('#baForm');
  if (!form) return;
  const editId = form.dataset.editId;
  const d = baDraft;
  const hub = d.hub || null;
  const deimos = hub === 'EntratiSyndicate'; // pas d'objectif sur ce hub, forcé vide des 2 côtés
  const body = {
    label: $('#baLabel').value,
    hub,
    missionType: d.mt.mode === 'match' ? (d.mt.value || null) : null,
    missionTypeExclude: d.mt.mode === 'exclude' ? [...d.mt.exclude] : [],
    objective: (!deimos && d.obj.mode === 'match') ? (d.obj.value || null) : null,
    objectiveExclude: (!deimos && d.obj.mode === 'exclude') ? [...d.obj.exclude] : [],
    minTier: d.tier.mode === 'match' ? (d.tier.value ? Number(d.tier.value) : null) : null,
    minTierExclude: d.tier.mode === 'exclude' ? d.tier.exclude.map(Number) : [],
  };
  try {
    if (editId) await api(`/api/bounty-alerts/${editId}`, { method: 'PUT', body });
    else await api('/api/bounty-alerts', { method: 'POST', body });
    toast(editId ? 'Alert updated' : 'Alert added');
    baDraft = baDraftFromRule({});
    baFormOpen = false;
    await loadBountyAlerts();
    checkBountyAlerts();
  } catch (e) { toast(e.message); }
}

function baStartEdit(id) {
  const r = (baRules || []).find((x) => x.id === id);
  if (!r) return;
  baDraft = baDraftFromRule(r);
  baFormOpen = true;
  renderBountyAlerts(baRules || [], baBounties);
  $('#baLabel')?.focus();
}

function baCancelEdit() {
  baDraft = baDraftFromRule({});
  baFormOpen = false;
  renderBountyAlerts(baRules || [], baBounties);
}

async function baDeleteRule(id) {
  if (!await confirmDialog('Delete this bounty alert?', { title: 'Delete alert' })) return;
  try {
    await api(`/api/bounty-alerts/${id}`, { method: 'DELETE' });
    toast('Alert deleted');
    await loadBountyAlerts();
    checkBountyAlerts();
  } catch (e) { toast(e.message); }
}

// Synchronise le Label tapé dans `baDraft` (2026-09-15, bug réel trouvé en testant : `baRenderForm`
// remplace `#baForm` en ENTIER — pas seulement les selects comme l'ex-`baRefreshFormOptions` — donc
// changer de hub/mode/chip APRÈS avoir tapé un label le regénérait depuis `d.label` resté vide,
// effaçant silencieusement ce que l'utilisateur venait de taper). `baSaveForm` continue de lire
// `.value` en direct au moment du Save (source de vérité immédiate), ce listener sert seulement à
// ce que le champ SURVIVE à un re-render déclenché par un AUTRE contrôle du formulaire.
$('#bountyAlertsContainer').addEventListener('input', (e) => {
  if (e.target.id === 'baLabel' && baDraft) baDraft.label = e.target.value;
});

// Câblage UNE FOIS (le conteneur est statique dans index.html, seul son innerHTML change).
$('#bountyAlertsContainer').addEventListener('click', (e) => {
  if (e.target.id === 'baAddBtn') {
    baDraft = baDraftFromRule({});
    baFormOpen = true;
    renderBountyAlerts(baRules || [], baBounties);
    $('#baLabel')?.focus();
    return;
  }
  // Chip de valeur (Mission style/Objective/Minimum mob level) : UN clic la sélectionne (Match)
  // ou la coche/décoche (Exclude) — remplace le `<select multiple>` (ctrl/cmd-clic) d'origine.
  const chipBtn = e.target.closest('.ba-chip');
  if (chipBtn) { baToggleChip(chipBtn.dataset.axis, chipBtn.dataset.v); return; }
  if (e.target.id === 'baSave') { baSaveForm(); return; }
  if (e.target.id === 'baCancel') { baCancelEdit(); return; }
  const editBtn = e.target.closest('.ba-edit');
  if (editBtn) { baStartEdit(Number(editBtn.closest('.ba-rule').dataset.id)); return; }
  const delBtn = e.target.closest('.ba-del');
  if (delBtn) { baDeleteRule(Number(delBtn.closest('.ba-rule').dataset.id)); return; }
});
$('#bountyAlertsContainer').addEventListener('change', async (e) => {
  if (e.target.id === 'baHub') { baSetHub(e.target.value); return; }
  if (e.target.classList.contains('ba-mode-check')) { baSetMode(e.target.dataset.axis, e.target.checked ? 'exclude' : 'match'); return; }
  if (!e.target.classList.contains('ba-toggle')) return;
  const row = e.target.closest('.ba-rule');
  const id = Number(row.dataset.id);
  const enabled = e.target.checked;
  row.classList.toggle('is-off', !enabled); // patch EN PLACE (pas de re-render : liste inchangée sinon)
  try {
    await api(`/api/bounty-alerts/${id}`, { method: 'PUT', body: { enabled } });
    // Patch le cache EN PLACE plutôt qu'un `baRules=null` (un clic Edit synchrone juste après ce
    // toggle lirait sinon `baRules` encore null — `checkBountyAlerts()` ci-dessous le repeuple bien,
    // mais de façon asynchrone, une fenêtre de course évitée en gardant le cache toujours cohérent).
    const cached = (baRules || []).find((r) => r.id === id);
    if (cached) cached.enabled = enabled;
    checkBountyAlerts();
  } catch (e2) { e.target.checked = !enabled; row.classList.toggle('is-off', enabled); toast(e2.message); }
});

// Statut « fait aujourd'hui » d'une task DAILY simple (reset minuit UTC, catalogue, sans
// period/reset_hour/selfCooldown) — les 4 tasks de `HUB_TASK_ID` (bounty-alerts.mjs) sont TOUTES de
// cette forme. Même formule que `taskBoundaries(t)`/`taskEffective(t)` pour ce cas précis
// (tasks.mjs), dupliquée ici en PETIT : `worldstate.mjs` ne peut pas importer cette feuille (règle
// ES modules), et le reste de la logique de reset (period/reset_hour/selfCooldown) ne s'applique à
// aucune des 3 tasks concernées — pas la peine d'en importer/dupliquer plus que ce cas précis.
function dailyTaskDoneToday(entry) {
  if (!entry || !entry.checked || !entry.checked_at) return false;
  const now = new Date();
  const lastReset = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Date.parse(entry.checked_at) >= lastReset;
}
// État des tasks (`GET /api/tasks`, juste `state` — la partie qui varie) : PAS de cache ici (contrairement
// à `fetchBaRules`) — `checkBountyAlerts` n'appelle ce chemin que sur son propre tick 5 min ou sur une
// vraie mutation de règle/task, jamais en rafale ; un cache aurait fait traîner le badge en retard
// jusqu'à 60 s après avoir coché la task correspondante ailleurs sur le site (`tasks.mjs`, module
// distinct — aucun moyen d'invalider ce cache depuis là-bas sans violer la règle ES modules).
async function fetchTaskDoneState() {
  try { return (await api('/api/tasks')).state || {}; }
  catch { return {}; }
}

// Posé sur l'onglet PRINCIPAL Alerts ET sur le sous-onglet « Bounty Alerts » (2026-09-15, demandé
// « afficher nb alertes au niveau du tabs, le placer en second item du tab ») : même compte, même
// patron d'affichage (texte de l'onglet en 1er enfant, badge en 2ᵉ) — juste 2 endroits distincts où
// ce nombre est utile à voir sans devoir ouvrir la page. **Teinté par l'état de la task correspondante
// (2026-09-17, demandé « je veux que le badge Alerts change aussi de couleur »)** : par HUB
// distinctement matché (pas par palier — 2 paliers du même hub comptent 1 seule fois), la daily de
// standing `HUB_TASK_ID[hub]` (2026-09-21 : les 4 hubs en ont désormais une, cf. bug corrigé sur
// `HUB_TASK_ID`) est « faite » ou « à faire ». Rouge = aucune faite, vert = toutes faites, orange
// (`--warn`) = mélange (l'onglet Tasks lui-même n'a plus de badge équivalent, retiré 2026-09-18 —
// seul le fond des lignes concernées reste teinté là-bas).
async function updateBountyAlertBadge(count, hits = []) {
  const zoneKeys = [...new Set(hits.map((h) => h.zoneKey))];
  const taskState = zoneKeys.length ? await fetchTaskDoneState() : {};
  let doneN = 0, pendingN = 0;
  for (const zk of zoneKeys) {
    const done = HUB_TASK_ID[zk] && dailyTaskDoneToday(taskState[HUB_TASK_ID[zk]]);
    if (done) doneN++; else pendingN++;
  }
  for (const id of ['#bountyAlertsBadge', '#bountyAlertsSubBadge']) {
    const badge = $(id);
    if (!badge) continue;
    badge.classList.remove('is-pending', 'is-done', 'is-mixed');
    if (count > 0) {
      // `hidden=false` AVANT setCountBadge : getBBox() (cf. core.mjs) exige l'élément réellement
      // mis en page, un ancêtre `display:none` (posé par `[hidden]`) le laisserait mesurer à vide.
      badge.hidden = false;
      setCountBadge(badge, count);
      badge.classList.add(pendingN && doneN ? 'is-mixed' : pendingN ? 'is-pending' : 'is-done');
      badge.dataset.tip = `${count} bounty tier${count > 1 ? 's' : ''} matching your alerts right now`;
    } else badge.hidden = true;
  }
}

function announceBountyAlertHits(hits) {
  const h = hits[0];
  const label = h.tier.missionType || h.tier.node;
  toast(`Bounty alert: ${label} · Tier ${h.tier.tier} (${h.syndicate})${hits.length > 1 ? ` +${hits.length - 1} more` : ''}`);
}

// Cœur de la veille : rejoué au démarrage, à chaque tick de fond, et immédiatement après toute
// mutation de règle (toggle/add/edit/delete) pour que badge+« matching right now » ne traînent
// jamais en retard. Dédup du TOAST par CYCLE (`data.expiry`, PAS par palier individuel — les 3
// zones tournent ENSEMBLE toutes les ~2h30, cf. server.mjs getBounties) : persistant en
// localStorage pour survivre à un reload, jamais de toast au tout premier check de la session
// (adopte l'état courant en silence, même logique que `diffNewFissures`).
async function checkBountyAlerts() {
  let rules;
  try { rules = await fetchBaRules(); } catch { return; }
  if (!rules.length) { updateBountyAlertBadge(0); return; }
  let data;
  try { data = await api('/api/bounties'); } catch { return; }
  const hits = matchAllBountyAlerts(rules, data.zones || []);
  updateBountyAlertBadge(hits.length, hits);
  if (baSeenExpiry === null) {
    try { baSeenExpiry = localStorage.getItem('wf_ba_seen_expiry') || ''; } catch { baSeenExpiry = ''; }
  }
  const expiry = data.expiry ? String(data.expiry) : '';
  if (expiry && expiry !== baSeenExpiry) {
    const firstEver = !baSeenExpiry;
    baSeenExpiry = expiry;
    try { localStorage.setItem('wf_ba_seen_expiry', expiry); } catch { /* stockage indisponible, dédup best-effort seulement */ }
    if (!firstEver && hits.length) announceBountyAlertHits(hits);
  }
}

// Rappelée à CHAQUE visite de l'onglet Alerts (app.js) + une fois au BOOT — seul l'INTERVALLE de
// fond est idempotent (`if (baWatcher) return` APRÈS le refresh, pas avant, cf. bug corrigé
// 2026-09-17 : l'ancien garde-fou AVANT `checkBountyAlerts()` empêchait tout rafraîchissement au-
// delà du tout 1ᵉʳ appel, y compris en revisitant l'onglet — le badge restait bloqué sur son état du
// boot jusqu'au prochain tick 5 min, ex. « je coche ma task Holdfasts, je vais sur Alerts, le badge
// est toujours rouge » alors que la daily correspondante venait d'être faite). Mutation de règle
// (toggle/add/edit/delete) rappelle aussi `checkBountyAlerts()` directement, hors de cette fonction.
function startBountyAlertWatcher() {
  checkBountyAlerts();
  if (baWatcher) return;
  baWatcher = setInterval(checkBountyAlerts, 300000); // 5 min : large marge sur un cycle de 2h30
}

// ============ SYNDICATES (offres revendables par syndicat) ============
// Récap read-only « qui vend quoi » : on inverse les drops du catalogue (cf. src/syndicates.mjs)
// pour lister, par syndicat, les mods/arcanes ÉCHANGEABLES entre joueurs. Catalogue statique →
// un seul fetch (pas de compteur, pas d'auto-refresh).
let synLoading = false;

async function loadSyndicates() {
  if (synLoading) return;
  const wrap = $('#syndicatesContainer');
  if (wrap.querySelector('.syn-board')) return; // déjà chargé (données statiques)
  synLoading = true;
  wrap.innerHTML = '<p class="empty">Loading syndicate offerings…</p>';
  try {
    renderSyndicates(await api('/api/syndicates'));
  } catch {
    wrap.innerHTML = '<p class="empty">Could not load syndicate offerings. Try again later.</p>';
  } finally {
    synLoading = false;
  }
}

// Monogramme de repli quand un syndicat n'a pas d'emblème (Conclave, Kahl's Garrison).
function synInitials(name) {
  return name.replace(/[^A-Za-z ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '◈';
}

// Les icônes de factions (/icons/syndicates/) sont des silhouettes BLANCHES, celles des hubs
// (/tasks-icons/) des silhouettes NOIRES → sur la carte sombre, les noires disparaissaient. On
// uniformise via `filter:brightness(0) invert(1)` (CSS) : brightness(0) aplatit tout pixel opaque
// en noir (alpha conservé), invert(1) le passe en blanc → toute source devient une silhouette
// BLANCHE lisible, quelle que soit sa couleur d'origine. Repli monogramme si pas d'icône.
function synEmblem(h, cls) {
  return h.icon
    ? `<span class="${cls}"><img src="${esc(h.icon)}" alt="" loading="lazy"></span>`
    : `<span class="${cls} syn-mono">${esc(synInitials(h.display))}</span>`;
}

// Rareté WFCD → classe (accent de bordure via var --rar-*). Repli common si absent/inconnu.
const SYN_RAR = { common: 'common', uncommon: 'uncommon', rare: 'rare', legendary: 'legendary' };
function synRarKey(w) { return SYN_RAR[String(w.rarity || '').toLowerCase()] || 'common'; }
function synRarClass(w) { return 'rar-' + synRarKey(w); }
const byNameAsc = (a, b) => a.name.localeCompare(b.name);

// Master-detail : un ROSTER d'emblèmes (grille qui s'enroule, aucun scroll horizontal, les 17
// visibles d'un coup) sert de navigation ; cliquer un syndicat affiche SES offres dans le
// panneau de détail sous la grille. Un seul syndicat à l'écran → fini la liste à dérouler.
let synData = null;

function renderSyndicates(data) {
  const wrap = $('#syndicatesContainer');
  const houses = (data && data.syndicates) || [];
  if (!houses.length) {
    wrap.innerHTML = '<p class="empty">No syndicate offerings on record.</p>';
    return;
  }
  synData = houses;
  // Index nom → { ware, house } (1re occurrence) : sert au classement plat à retrouver l'art, la
  // rareté, l'effet et le syndicat d'origine d'un item à partir de son seul nom (clé des prix).
  synWareIndex = new Map();
  for (const h of houses) {
    for (const w of h.wares) if (!synWareIndex.has(w.name)) synWareIndex.set(w.name, { w, house: h.display });
  }
  const total = houses.reduce((n, h) => n + h.wares.length, 0);
  const arcs = houses.reduce((n, h) => n + h.wares.filter((w) => w.kind === 'arcane').length, 0);
  const mods = total - arcs;
  wrap.innerHTML = `
    <div class="syn-board">
      <div class="syn-lede">
        <span class="syn-lede-tag">Syndicate storefronts</span>
        <span class="syn-lede-count">${mods} mods · ${arcs} arcanes</span>
      </div>
      <section class="syn-plat" aria-labelledby="synPlatTitle">
        <header class="syn-plat-head">
          <div class="syn-plat-titles">
            <span class="syn-plat-eyebrow">Platinum resale · warframe.market · auto-refresh 1h · avg/sold = last 48h</span>
            <h3 class="syn-plat-title" id="synPlatTitle">Most profitable to sell</h3>
          </div>
          <span class="syn-plat-sub" id="synPlatSub">Fetching live prices…</span>
        </header>
        <ol class="syn-plat-list" id="synPlatList"><li class="syn-plat-empty">Fetching lowest online sell prices…</li></ol>
      </section>
      <div class="syn-roster" role="tablist" aria-label="Syndicates">${houses.map(synRosterCard).join('')}</div>
      <div class="syn-detail" id="synDetail" role="tabpanel"></div>
    </div>`;
  wireSyndicate();
  // Reprend le dernier syndicat consulté, sinon le premier.
  const saved = localStorage.getItem('wf_syn_sel');
  const start = houses.find((h) => h.head === saved) || houses[0];
  selectSyndicate(start.head, false);
  loadSynPrices();
}

// ===== Classement « plus rentable à vendre » (prix plat le plus bas en ligne, warframe.market) =====
// La route /api/syndicates/prices sert le cache serveur + `refreshing` (le prix est fetch en fond,
// item par item, cf. server.mjs). On reboucle tant que `refreshing` est vrai pour voir le classement
// se remplir. Seuil : on n'affiche QUE les offres à plus de 5 plat (le petit fretin n'intéresse pas).
let synWareIndex = new Map();
let synPriceTimer = null;
const SYN_PLAT_MIN = 5;    // exclut les offres ≤ 5 plat
const SYN_PLAT_TOP = 15;   // profondeur AFFICHÉE (le reste du pool sert de réserve de backfill)

// Pool trié complet (toutes les offres > 5p) + statut courant : le classement N'AFFICHE que 15
// lignes, mais garde tout le reste en réserve. Masquer une ligne (bouton ×) la met dans `synHidden`
// (persisté) → la suivante non masquée remonte pour garder 15 à l'écran. `wf_syn_hidden` = noms.
let synRankPool = [];
let synRankStatus = 'loading';
let synFetchedAt = 0; // horodatage du cache serveur (ms) → « updated Nm ago »
let synHidden = new Set(readHidden());
// Prix par NOM d'offre, partagé entre le classement ET les tuiles du détail de syndicat. Une
// arcane non fusible porte un jeu UNIQUE `{plat,avg,vol}` (plat = plus bas en ligne, avg = prix
// moyen pondéré 48h, vol = ventes conclues sur 48h). Un MOD ou une arcane FUSIBLE porte DEUX jeux
// — `{base:{...}, max:{...}, maxRank}` — le rang 0 (non rangé, tel que dropé/obtenu) se vendant à
// un prix très différent du rang max (`maxRank` = `fusion_limit` pour un mod, `max_rank` pour une
// arcane). Rempli à chaque loadSynPrices.
let synPrices = new Map();

// Prix « à plat » utilisé pour trier/filtrer/afficher un chiffre unique : direct pour un jeu
// unique, repli sur le rang 0 (« tel que dropée ») pour une arcane fusible, puis sur son rang max
// si jamais aucune offre en ligne au rang 0.
function entryPlat(p) {
  if (!p) return null;
  if (p.plat != null) return p.plat;
  if (p.base && p.base.plat != null) return p.base.plat;
  if (p.max && p.max.plat != null) return p.max.plat;
  return null;
}

// « plat par 1000 points de standing » = densité de valeur (plat gagné à la revente pour le standing
// dépensé à l'achat). 2 décimales sous 1, 1 sinon (ex. 45p / 25 000 standing → 1.8).
function platPer1k(plat, cost) {
  const v = (plat / cost) * 1000;
  return v < 1 ? v.toFixed(2) : v.toFixed(1);
}

// Une CELLULE de la grille de prix (toujours rendue, même vide) : `.syn-ware-price` est une grille
// CSS et chaque `.syn-ware-row` un `display:contents` → ses enfants deviennent les cellules de la
// grille du parent. Émettre une cellule vide (plutôt que rien) préserve l'alignement des colonnes
// entre les 2 lignes d'une arcane fusible (Unranked / R<n>) même quand une valeur manque à l'une.
function cell(cls, html, title) {
  return `<span class="${cls}"${title ? ` data-tip="${esc(title)}"` : ''}>${html || ''}</span>`;
}

// Une ligne de prix (rang + gemme/Np + avg 48h + N sold + 5e cellule libre) pour un jeu
// `{plat,avg,vol}`. `label` optionnel (« Unranked »/« R5 ») distingue les deux jeux d'un mod/d'une
// arcane fusible ; `tailCell` = HTML déjà construit (via `cell()`) pour la 5e colonne — p/1k
// standing (mod/arcane au rang 0, arcane au rang max) ou endo requis (mod au rang max) : le sens de
// cette colonne DIFFÈRE selon la ligne, `priceBlock` décide laquelle émettre.
function priceRow(set, prefix, label, tailCell) {
  if (!set || set.plat == null) return '';
  const plat = `<img class="syn-prank-gem" src="/icons/platinum.png" alt="" loading="lazy"><span class="syn-prank-num">${set.plat}</span><span class="syn-prank-unit">p</span>`;
  // `set.stale` = aucune vente conclue en 48h à ce rang → avg/sold viennent du dernier bucket 90j
  // (repli PAR RANG, cf. `priceForRank`/`marketStatsBuckets` côté serveur). Marqué « ~ » + tooltip
  // dédiée pour ne pas faire croire que c'est une donnée 48h fraîche (ex. Exodia Brave rang 0).
  const staleMark = set.stale ? '~' : '';
  const staleNote = set.stale ? ' (no sale in last 48h — showing latest 90-day data instead)' : '';
  // avg/sold + 5e cellule (p/1k ou endo) groupés dans `.{prefix}-tail`. Le classement
  // (`.syn-prank-tail{display:inline-flex}`) les PACKE juste après le plat → pas de colonne
  // avg/vol partagée qui laisse un trou béant quand une ligne n'a pas de vente (bug « Unranked/
  // R<n> désalignés »). Le détail (`.syn-ware-tail{display:contents}`) laisse ces 3 cellules
  // retomber en enfants directs de la grille → alignement colonne à colonne INCHANGÉ.
  return `<span class="${prefix}-row">`
    + cell(`${prefix}-ranktag`, label ? esc(label) : '')
    + cell(`${prefix}-plat`, plat)
    + `<span class="${prefix}-tail">`
      + cell(`${prefix}-avg${set.stale ? ' is-stale' : ''}`, set.avg != null ? `avg ${staleMark}${set.avg}p` : '', `Average sell price${set.stale ? ', last 90 days' : ', last 48h'}${staleNote} · warframe.market`)
      + cell(`${prefix}-vol${set.stale ? ' is-stale' : ''}`, set.vol ? `${staleMark}${set.vol} sold` : '', `Sales concluded${set.stale ? ', last 90 days' : ', last 48h'}${staleNote} · warframe.market`)
      + (tailCell || cell(`${prefix}-perrep`, ''))
    + `</span>`
    + `</span>`;
}

// Copies à ACHETER à un vendeur pour fusionner une ARCANE du rang 0 au rang `n` (fusion Warframe :
// 1→2 coûte 1 copie, 2→3 en coûte 2, puis +2 par palier — total = n²-n+1 ; R5 = 21, R3 = 7).
// `n<=1` → une seule copie (pas de fusion, ou rang max non fusible). Un MOD, lui, se range avec
// N'IMPORTE quel mod comme carburant (endo) — une seule copie achetée suffit, jamais de multiple.
function arcaneFuseCopies(n) { return n > 1 ? n * n - n + 1 : 1; }

// Endo CUMULÉ pour fusionner un MOD du rang 0 au rang `maxRank` (formule officielle, wiki Fusion :
// Cost = E_BC × (2^rang − 1), E_BC dépend de la rareté). PUR/LOCAL — zéro requête réseau
// (contrairement au prix, qui vient de warframe.market) : donnée de jeu statique, pas de marché.
// `rarityKey` = même vocabulaire que `synRarKey` (common/uncommon/rare/legendary).
const MOD_ENDO_BASE_COST = { common: 10, uncommon: 20, rare: 30, legendary: 40 };
function modEndoToMax(rarityKey, maxRank) {
  if (!(maxRank > 0)) return 0;
  const base = MOD_ENDO_BASE_COST[rarityKey] || MOD_ENDO_BASE_COST.common;
  return base * (2 ** maxRank - 1);
}

// Endo compact : ≥1000 → « 10k » (arrondi au millier) pour tenir dans la colonne de queue à largeur
// fixe du classement (« 10 230 endo » débordait/tronquait) ; <1000 exact. Ledger approximatif, la
// précision au endo près n'apporte rien.
function fmtEndo(n) { return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n); }

// Bloc de prix complet pour une offre : une ligne (arcane non fusible), ou DEUX lignes pour un mod
// ou une arcane fusible (rang 0 « Unranked » au-dessus, rang max « R<n> » en dessous — les deux se
// vendent à des prix très différents, chacune avec son propre avg/sold). `cost` optionnel (coût
// standing D'UNE COPIE) : absent dans le classement (pas de notion d'achat là-bas), présent sur les
// tuiles du détail. `kindLike` = `{kind,rarityKey}` de l'offre (nécessaire pour choisir la 5e
// colonne du rang max : p/1k arcane vs endo mod — cf. `priceRow`).
//   - Rang 0 : toujours p/1k (standing d'UNE copie, tel que dropé/obtenu).
//   - Rang max ARCANE : p/1k basé sur le standing de TOUTES les copies à acheter pour fusionner
//     jusque-là (`arcaneFuseCopies`), pas une seule — sinon la densité de valeur serait fausse.
//   - Rang max MOD : PAS de p/1k (une seule copie achetée suffit, le reste du coût est de l'endo/
//     crédits, pas du standing) → endo cumulé nécessaire à la place (`modEndoToMax`).
function priceBlock(entry, prefix, cost, kindLike) {
  if (!entry) return '';
  const baseTail = cost > 0 ? cell(`${prefix}-perrep`, `${platPer1k(entry.plat, cost)} p/1k`, 'Platinum per 1000 standing, at this rank') : undefined;
  if (!entry.base && !entry.max) return priceRow(entry, prefix, null, baseTail);

  const isArcane = kindLike && kindLike.kind === 'arcane';
  const baseRowTail = cost > 0 ? cell(`${prefix}-perrep`, `${platPer1k(entry.base.plat, cost)} p/1k`, 'Platinum per 1000 standing, at this rank') : undefined;

  let maxRowTail;
  if (isArcane) {
    const copies = arcaneFuseCopies(entry.maxRank || 0);
    const maxCost = cost > 0 ? cost * copies : cost;
    const maxTitle = copies > 1
      ? `Platinum per 1000 standing — accounts for buying ${copies} copies to fuse to R${entry.maxRank}`
      : 'Platinum per 1000 standing, at this rank';
    maxRowTail = maxCost > 0 ? cell(`${prefix}-perrep`, `${platPer1k(entry.max.plat, maxCost)} p/1k`, maxTitle) : undefined;
  } else {
    const endo = modEndoToMax(kindLike && kindLike.rarityKey, entry.maxRank || 0);
    maxRowTail = endo > 0
      ? cell(`${prefix}-endo`, `${fmtEndo(endo)} endo`, `${endo.toLocaleString()} endo required to fuse from Unranked to R${entry.maxRank} (credits also required, not shown)`)
      : undefined;
  }

  return [
    priceRow(entry.base, prefix, 'Unranked', baseRowTail),
    priceRow(entry.max, prefix, `R${entry.maxRank}`, maxRowTail),
  ].filter(Boolean).join('');
}

// « 12m ago » / « 2h ago » à partir d'un timestamp ms (vide si 0/absent).
function synAgo(ts) {
  if (!ts) return '';
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
}

function readHidden() {
  try { const a = JSON.parse(localStorage.getItem('wf_syn_hidden') || '[]'); return Array.isArray(a) ? a : []; }
  catch { return []; }
}
function saveHidden() { localStorage.setItem('wf_syn_hidden', JSON.stringify([...synHidden])); }

async function loadSynPrices() {
  clearTimeout(synPriceTimer);
  let data;
  try { data = await api('/api/syndicates/prices'); }
  catch { renderSynRanking(null, 'error'); return; }
  // Le conteneur a pu être reconstruit (changement d'onglet) → on arrête si le classement a disparu.
  if (!$('#synPlatList')) return;
  renderSynRanking(data.prices || {}, data.refreshing ? 'loading' : 'done', data.fetchedAt || 0);
  if (data.refreshing) synPriceTimer = setTimeout(loadSynPrices, 6000);
}

// Reconstruit le POOL (tri complet) à chaque rafraîchissement des prix, puis peint.
function renderSynRanking(prices, status, fetchedAt) {
  synRankStatus = status;
  synFetchedAt = fetchedAt || 0;
  // Index nom→prix pour les badges de tuile (toute offre valorisée, pas seulement le classement > 5p).
  synPrices = prices
    ? new Map(Object.entries(prices).filter(([, p]) => entryPlat(p) > 0))
    : new Map();
  synRankPool = prices
    ? Object.entries(prices)
        .filter(([name, p]) => entryPlat(p) > SYN_PLAT_MIN && synWareIndex.has(name))
        .map(([name, p]) => ({ ...synWareIndex.get(name), name, entry: p, plat: entryPlat(p) }))
        .sort((a, b) => b.plat - a.plat)
    : [];
  paintRanking();
  // Tri actif : l'ORDRE des tuiles dépend du prix, donc un re-render complet est nécessaire à
  // chaque nouveau lot de prix (contrairement à `paintDetailPrices`, sans jank, qui se contente de
  // valoriser des tuiles déjà en place). Reste sur « Default » (groupé par rang) → pas de re-render.
  const h = synSort !== 'default' && synData && synData.find((x) => x.head === synCurrentHead);
  if (h) renderDetailBody(h);
  else paintDetailPrices();
}

// Injecte le badge « Np » + « plat/rep » sur les tuiles du syndicat actuellement affiché, SANS
// re-render (pas de jank de scroll pendant le polling). Chaque tuile porte data-name (+ data-cost
// si le coût de standing est connu) ; le prix vient de synPrices, rempli par loadSynPrices.
function paintDetailPrices() {
  const root = $('#synDetail');
  if (!root) return;
  root.querySelectorAll('.syn-ware[data-name]').forEach((li) => {
    const el = li.querySelector('.syn-ware-price');
    if (!el) return;
    const entry = synPrices.get(li.dataset.name);
    if (!entryPlat(entry)) { el.hidden = true; el.textContent = ''; return; }
    const cost = Number(li.dataset.cost) || 0;
    // kind/rareté lus depuis les classes déjà posées par `synWare` (`is-arcane`, `rar-<key>`) —
    // pas de re-lookup catalogue, cohérent avec le reste de cette fonction (SANS re-render).
    const rarityKey = [...li.classList].find((c) => c.startsWith('rar-'))?.slice(4);
    const kindLike = { kind: li.classList.contains('is-arcane') ? 'arcane' : 'mod', rarityKey };
    el.innerHTML = priceBlock(entry, 'syn-ware', cost, kindLike);
    el.hidden = false;
  });
}

// Applique les masquages sur le pool, garde 15 lignes, met à jour le sous-titre. Appelé aussi seul
// après un masquage/restauration (pas besoin de re-fetch : on re-tranche le pool en réserve).
function paintRanking() {
  const list = $('#synPlatList');
  const sub = $('#synPlatSub');
  if (!list) return;
  const visible = synRankPool.filter((r) => !synHidden.has(r.name)).slice(0, SYN_PLAT_TOP);
  const hiddenN = synRankPool.reduce((n, r) => n + (synHidden.has(r.name) ? 1 : 0), 0);
  if (sub) {
    const restore = hiddenN ? ` · <button class="syn-plat-reset" type="button">restore ${hiddenN} hidden</button>` : '';
    sub.innerHTML = synRankStatus === 'error'
      ? 'Prices unavailable — try again later.'
      : synRankStatus === 'loading'
        ? `Updating… ${synRankPool.length} priced so far${restore}`
        : synRankPool.length ? `Top ${visible.length} of ${synRankPool.length}${synFetchedAt ? ` · updated ${synAgo(synFetchedAt)}` : ''}${restore}` : 'No offerings above 5p right now.';
  }
  if (!visible.length) {
    list.innerHTML = `<li class="syn-plat-empty">${synRankStatus === 'loading' ? 'Fetching lowest online sell prices…' : synRankStatus === 'error' ? 'Could not reach warframe.market.' : hiddenN ? 'All ranked offerings hidden — restore some above.' : 'Nothing tradable above 5p right now.'}</li>`;
    return;
  }
  list.innerHTML = visible.map(synRankRow).join('');
}

// Masque une offre du classement (le suivant du pool remonte) / restaure tout.
function hideRank(name) { if (name) { synHidden.add(name); saveHidden(); paintRanking(); } }
function restoreRanks() { synHidden.clear(); saveHidden(); paintRanking(); }

function synRankRow(r, i) {
  const w = r.w;
  const isArc = w.kind === 'arcane';
  // Classement compact : art HOMOGÈNE = l'ICÔNE de l'item (`image_name`) pour mods ET arcanes (la
  // carte-mod complète est trop chargée à 42px). `card` sert quand même à la lightbox (data-card →
  // showModCard affiche la carte entière au clic). Repli ◈ si pas d'icône.
  const card = isArc ? null : modCardBase(w) + 'Mod.png';
  const img = w.image_name
    ? `<img src="/img/${esc(w.image_name)}" alt="" loading="lazy">`
    : '<span class="syn-ware-noart" aria-hidden="true">◈</span>';
  const tag = isArc ? '<span class="syn-ware-tag">Arcane</span>' : '';
  return `
    <li class="syn-prank ${synRarClass(w)}${isArc ? ' is-arcane' : ''}" role="button" tabindex="0" aria-label="View ${esc(w.name)}, ${r.plat} platinum" ${synWareData(w, card)}>
      <span class="syn-prank-pos">${i + 1}</span>
      <span class="syn-ware-art syn-prank-art">${img}</span>
      <span class="syn-prank-body">
        <span class="syn-prank-name">${esc(w.name)}</span>
        <span class="syn-prank-house"><span class="syn-prank-house-name">${esc(r.house)}</span>${tag}</span>
      </span>
      <span class="syn-prank-price">${priceBlock(r.entry, 'syn-prank', 0, { kind: w.kind, rarityKey: synRarKey(w) })}</span>
      <button class="syn-prank-x" type="button" aria-label="Hide ${esc(w.name)} from ranking" data-tip="Hide from ranking">×</button>
    </li>`;
}

function synRosterCard(h) {
  const arcs = h.wares.filter((w) => w.kind === 'arcane').length;
  const mods = h.wares.length - arcs;
  const count = arcs ? `${mods} mods · ${arcs} arcanes` : `${mods} mods`;
  return `
    <button class="syn-card" role="tab" data-head="${esc(h.head)}" aria-selected="false" aria-label="${esc(h.display)}, ${count}">
      ${synEmblem(h, 'syn-card-em')}
      <span class="syn-card-body">
        <span class="syn-card-name">${esc(h.display)}</span>
        <span class="syn-card-count">${esc(count)}</span>
      </span>
    </button>`;
}

// Tri des offres du syndicat SÉLECTIONNÉ : « Default » garde le groupement par rang (grille plate
// si non groupable) ; les autres aplatissent en une seule liste triée par métrique warframe.market
// DÉCROISSANTE (le rang n'a plus de sens une fois trié par prix/demande). Persisté (s'applique au
// prochain syndicat consulté aussi — c'est une préférence d'affichage, pas un filtre par syndicat).
const SYN_SORT_LABELS = {
  default: 'Default (by rank)',
  price: 'Price',
  avg: 'Avg price (48h)',
  vol: 'Sold (48h)',
  perrep: 'Plat / 1k standing',
};
let synSort = localStorage.getItem('wf_syn_sort') || 'default';
let synCurrentHead = null;

// Valeur numérique d'une offre pour un critère de tri, ou `null` si pas encore connue (prix pas
// arrivé du polling warframe.market → poussée en fin de liste). Pour une arcane fusible (entrée
// `{base,max}`), avg/vol se lisent sur le jeu « base » (rang 0, tel que dropée) — cohérent avec
// `entryPlat` qui fait le même choix pour le prix.
function synSortValue(w, key) {
  const entry = synPrices.get(w.name);
  if (!entry) return null;
  if (key === 'price') return entryPlat(entry);
  const set = entry.base || entry;
  if (key === 'avg') return set.avg ?? (entry.max && entry.max.avg) ?? null;
  if (key === 'vol') return set.vol ?? (entry.max && entry.max.vol) ?? null;
  if (key === 'perrep') {
    const plat = entryPlat(entry);
    return (plat != null && w.cost) ? (plat / w.cost) * 1000 : null;
  }
  return null;
}

function setSynSort(val) {
  if (!(val in SYN_SORT_LABELS) || val === synSort) return;
  synSort = val;
  localStorage.setItem('wf_syn_sort', val);
  const h = synData && synData.find((x) => x.head === synCurrentHead);
  if (h) renderDetailBody(h);
}

function renderDetailBody(h) {
  $('#synDetail').innerHTML = synDetail(h);
  paintDetailPrices(); // valorise les tuiles avec les prix déjà en cache (le polling comblera le reste)
}

function selectSyndicate(head, scroll) {
  const h = synData && synData.find((x) => x.head === head);
  if (!h) return;
  synCurrentHead = head;
  localStorage.setItem('wf_syn_sel', head);
  const wrap = $('#syndicatesContainer');
  wrap.querySelectorAll('.syn-card').forEach((c) => {
    const on = c.dataset.head === head;
    c.classList.toggle('on', on);
    c.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  renderDetailBody(h);
  if (scroll) $('#synDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function synDetail(h) {
  const n = h.wares.length;
  const arcs = h.wares.filter((w) => w.kind === 'arcane').length;
  const mods = n - arcs;
  const countLabel = arcs ? `${mods} mod${mods === 1 ? '' : 's'} · ${arcs} arcane${arcs === 1 ? '' : 's'}` : `${mods} mod${mods === 1 ? '' : 's'}`;
  const sortBar = `
    <div class="syn-sort">
      <label class="syn-sort-label" for="synSortSelect">Sort</label>
      <select class="syn-sort-select" id="synSortSelect">
        ${Object.entries(SYN_SORT_LABELS).map(([k, label]) => `<option value="${k}"${k === synSort ? ' selected' : ''}>${esc(label)}</option>`).join('')}
      </select>
    </div>`;
  let body;
  if (synSort === 'default') {
    body = h.grouped
      ? h.groups.map(synRankGroup).join('')
      : `<ul class="syn-wares">${h.wares.map((w) => synWare(w, false)).join('')}</ul>`;
  } else {
    // Rang OMIS (withRank=false) une fois trié par une métrique : le groupement qui le portait a
    // disparu et il n'est plus le critère d'ordre → l'afficher n'aiderait pas, autant regagner la
    // place pour les 5 colonnes de prix déjà denses. Valeur manquante (prix pas encore arrivé)
    // triée en dernier, quel que soit le sens.
    const sorted = [...h.wares].sort((a, b) => {
      const va = synSortValue(a, synSort), vb = synSortValue(b, synSort);
      if (va == null && vb == null) return byNameAsc(a, b);
      if (va == null) return 1;
      if (vb == null) return -1;
      return vb - va || byNameAsc(a, b);
    });
    body = `<ul class="syn-wares">${sorted.map((w) => synWare(w, false)).join('')}</ul>`;
  }
  return `
    <div class="syn-detail-head">
      ${synEmblem(h, 'syn-house-em')}
      <div class="syn-house-titles">
        <h3 class="syn-house-name">${esc(h.display)}</h3>
        <span class="syn-house-count">${countLabel}</span>
      </div>
      ${sortBar}
    </div>
    <div class="syn-house-body">${body}</div>`;
}

// Un palier de standing : intitulé de rang + grille. Le rang est déjà l'en-tête → on ne répète
// pas la pastille sur chaque tuile (synWare withRank=false).
function synRankGroup(g) {
  // Tier (rang de standing 1-based) affiché à côté du nom quand l'échelle est connue.
  const tier = g.tier ? `<span class="syn-rank-tier" data-tip="Standing rank">R${g.tier}</span>` : '';
  return `
    <div class="syn-rank-group">
      <div class="syn-rank-label"><span class="syn-rank-dot" aria-hidden="true"></span>${esc(g.rank)}${tier}<span class="syn-rank-n">${g.wares.length}</span></div>
      <ul class="syn-wares">${g.wares.map((w) => synWare(w, false)).join('')}</ul>
    </div>`;
}

// Art (image de carte-mod / illustration d'arcane, repli initiales) partagé par la tuile de
// syndicat ET la ligne de classement plat. Mods : carte composite « <Nom>Mod.png » (mêmes règles
// que Baro/Acquisition, repli wiki du proxy) ; arcanes : illustration seule. Repli JS en cascade
// (carte → image_name → ◈) posé une fois en capture dans wireSyndicate (l'event error ne bubble pas).
function synWareArt(w) {
  const card = w.kind === 'arcane' ? null : modCardBase(w) + 'Mod.png';
  const img = card
    ? `<img src="/img/${esc(card)}" alt="" loading="lazy"${w.image_name ? ` data-fallback="/img/${esc(w.image_name)}"` : ''}>`
    : w.image_name
      // Arcane (pas de carte plate) : passe par arcaneImgSrc pour son `?v=` anti-cache-empoisonné.
      ? `<img src="${esc(arcaneImgSrc(w.image_name))}" alt="" loading="lazy">`
      : '<span class="syn-ware-noart" aria-hidden="true">◈</span>';
  return { card, img };
}

// Attributs data-* pour la lightbox partagée showModCard (nom + carte/illustration + effet).
function synWareData(w, card) {
  return [
    `data-name="${esc(w.name)}"`,
    card ? `data-card="${esc(card)}"` : '',
    w.image_name ? `data-img="${esc(w.image_name)}"` : '',
    w.effect ? `data-desc="${esc(w.effect)}"` : '',
  ].filter(Boolean).join(' ');
}

function synWare(w, withRank) {
  const isArc = w.kind === 'arcane';
  const { card, img } = synWareArt(w);
  const tag = isArc ? '<span class="syn-ware-tag">Arcane</span>' : '';
  const rarLabel = `<span class="syn-ware-rar">${synRarKey(w)}</span>`;
  // Rang répété sur la tuile UNIQUEMENT en rendu plat (sinon l'en-tête de groupe le porte déjà).
  const rank = withRank ? `<span class="syn-ware-rank" data-tip="Minimum standing rank to purchase">${esc(w.rank)}</span>` : '';
  // data-cost = coût de standing (si connu) → paintDetailPrices calcule le « plat/rep ». La ligne de
  // prix est vide au render (hidden) et se remplit quand loadSynPrices a le prix plat de l'offre.
  const costAttr = w.cost ? ` data-cost="${w.cost}"` : '';
  return `
    <li class="syn-ware ${synRarClass(w)}${isArc ? ' is-arcane' : ''}" role="button" tabindex="0" aria-label="View ${esc(w.name)}" ${synWareData(w, card)}${costAttr}>
      <span class="syn-ware-art">${img}</span>
      <span class="syn-ware-body">
        <span class="syn-ware-name">${esc(w.name)}</span>
        <span class="syn-ware-meta">${rarLabel}${tag}${rank}</span>
        <span class="syn-ware-price" hidden></span>
      </span>
    </li>`;
}

// Délégation posée UNE fois sur le conteneur (contenu reconstruit à chaque render/sélection) :
// clic sur une carte du roster → change de syndicat ; clic/Entrée/Espace sur une offre → lightbox
// partagée showModCard (carte en grand, tilt 3D). Les cartes du roster sont des <button> → Entrée/
// Espace déclenchent nativement le clic.
let synWired = false;
function wireSyndicate() {
  if (synWired) return;
  synWired = true;
  const wrap = $('#syndicatesContainer');
  const open = (row) => { if (row) showModCard({ name: row.dataset.name, card: row.dataset.card || null, image: row.dataset.img || null, effect: row.dataset.desc || null }); };
  // Repli d'image en cascade (carte complète → illustration recadrée → initiales). L'event
  // "error" ne bubble pas, mais la phase de capture le traverse quand même de haut en bas :
  // un seul listener ici évite d'en attacher un par <img> recréée à chaque sélection.
  wrap.addEventListener('error', (e) => {
    const img = e.target;
    if (!img.closest || !img.closest('.syn-ware-art')) return;
    if (img.dataset.fallback) {
      const next = img.dataset.fallback;
      delete img.dataset.fallback;
      img.src = next;
    } else {
      const fb = document.createElement('span');
      fb.className = 'syn-ware-noart'; fb.setAttribute('aria-hidden', 'true'); fb.textContent = '◈';
      img.replaceWith(fb);
    }
  }, true);
  wrap.addEventListener('click', (e) => {
    const card = e.target.closest('.syn-card');
    if (card) { selectSyndicate(card.dataset.head, true); return; }
    if (e.target.closest('.syn-plat-reset')) { restoreRanks(); return; }
    const x = e.target.closest('.syn-prank-x'); // masquer : ne PAS ouvrir la lightbox
    if (x) { const row = x.closest('.syn-prank'); if (row) hideRank(row.dataset.name); return; }
    open(e.target.closest('.syn-ware, .syn-prank'));
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.syn-prank-x, .syn-plat-reset')) return; // le bouton gère lui-même
    const row = e.target.closest('.syn-ware, .syn-prank');
    if (row) { e.preventDefault(); open(row); }
  });
  wrap.addEventListener('change', (e) => {
    if (e.target.id === 'synSortSelect') setSynSort(e.target.value);
  });
}

// ============ FISSURES VOID ============
// Fissures live (normales + Acier + Void Storms). L'utilisateur ancre ses préférences AU NŒUD
// (favori/masqué/tags) : les instances rotent (~1 h+) mais le nœud est stable. Reliques
// compatibles (non vaultées de l'ère) fournies par le serveur. Une veille de fond (fissWatcher)
// détecte l'arrivée de nouvelles fissures et pose un badge + toast, même hors de l'onglet.

let fissuresTimer = null;      // ticker des compte-à-rebours (onglet actif seul)
let fissWatcher = null;        // veille de fond : badge/toast sur nouvelle fissure (toujours)
let fissuresLoading = false;
let fissReloadPending = false;
let fissData = null;           // dernier payload serveur
let fissPrefs = {};            // node → {favorite,hidden,tags}
let fissPrefsLoaded = false;
let fissSeen = null;           // Set des id de fissures déjà vues (diff « nouvelle »)

const ERA_CLASS = { Lith: 'lith', Meso: 'meso', Neo: 'neo', Axi: 'axi', Requiem: 'requiem', Omnia: 'omnia' };
const fissType = (f) => (f.storm ? 'storm' : f.steelPath ? 'sp' : 'normal');
const TYPE_LABEL = { normal: 'Normal', sp: 'Steel Path', storm: 'Void Storm' };

// Persistance des filtres (localStorage).
const fissGet = (k, d) => localStorage.getItem('wf_fiss_' + k) ?? d;
const fissSet = (k, v) => localStorage.setItem('wf_fiss_' + k, v);

function stopFissuresTimer() {
  if (fissuresTimer) { clearInterval(fissuresTimer); fissuresTimer = null; }
}

// Charge les préférences une fois (session requise ; en invité l'appel 401 → prefs vides,
// les contrôles restent visibles mais l'enregistrement échouera silencieusement — cas rare).
async function loadFissPrefs() {
  if (fissPrefsLoaded) return;
  try { fissPrefs = (await api('/api/fissures/prefs')).prefs || {}; }
  catch { fissPrefs = {}; }
  fissPrefsLoaded = true;
}

function prefOf(node) { return fissPrefs[node] || { favorite: false, hidden: false, tags: [] }; }

async function loadFissures() {
  if (fissuresLoading) return;
  fissuresLoading = true;
  const wrap = $('#fissuresContainer');
  const firstLoad = !wrap.querySelector('.fi-board');
  if (firstLoad) wrap.innerHTML = '<p class="empty">Loading fissures…</p>';
  try {
    await loadFissPrefs();
    const data = await api('/api/fissures');
    renderFissures(data);
  } catch {
    if (firstLoad) wrap.innerHTML = '<p class="empty">Could not load fissures. Try again later.</p>';
  } finally {
    fissuresLoading = false;
  }
  startFissWatcher();
}

// Détecte les fissures nouvellement apparues depuis la dernière observation, met à jour le badge
// d'onglet et lève un toast. `render` = on est en train d'afficher l'onglet (marque les cartes
// neuves), sinon veille de fond silencieuse (badge + toast seuls).
function diffNewFissures(list) {
  const ids = new Set(list.map((f) => f.id));
  let fresh = [];
  if (fissSeen === null) {
    // Amorçage depuis le dernier snapshot persistant : au tout premier boot rien n'est « neuf ».
    try { fissSeen = new Set(JSON.parse(localStorage.getItem('wf_fiss_seen') || '[]')); }
    catch { fissSeen = new Set(); }
    // Si le snapshot est vide (premier usage), on adopte l'état courant sans rien signaler.
    if (fissSeen.size === 0) fissSeen = new Set(ids);
  }
  fresh = list.filter((f) => !fissSeen.has(f.id));
  fissSeen = ids;
  localStorage.setItem('wf_fiss_seen', JSON.stringify([...ids]));
  return fresh;
}

function updateFissBadge(list) {
  const badge = $('#fissuresBadge');
  if (!badge) return;
  // Signal = fissures actives sur un nœud FAVORI (ce que l'utilisateur surveille).
  const n = list.filter((f) => prefOf(f.node).favorite).length;
  if (n > 0) {
    badge.hidden = false; // AVANT setCountBadge : getBBox() (core.mjs) exige l'élément mis en page.
    setCountBadge(badge, n);
    badge.title = `${n} active fissure${n > 1 ? 's' : ''} on your favorite node${n > 1 ? 's' : ''}`;
  } else { badge.hidden = true; }
}

function announceNew(fresh) {
  if (!fresh.length) return;
  const favNew = fresh.filter((f) => prefOf(f.node).favorite);
  if (favNew.length) {
    const f = favNew[0];
    toast(`★ New ${f.era} fissure on ${f.nodeName}${favNew.length > 1 ? ` (+${favNew.length - 1} more favorites)` : ''}`);
  } else {
    toast(`${fresh.length} new fissure${fresh.length > 1 ? 's' : ''} available`);
  }
}

// Veille de fond : toutes les 120 s, rafraîchit la liste pour piloter badge + toast même quand
// l'onglet Fissures n'est pas affiché. Démarrée à la 1re visite, jamais arrêtée (léger : 1 fetch
// caché serveur 60 s). Idempotente.
async function fissWatcherTick() {
  try {
    // Le badge filtre par nœud FAVORI (`prefOf`, lit `fissPrefs`) — jamais peuplé si la veille
    // démarre au boot sans qu'on ait jamais visité l'onglet (`loadFissures` est le seul autre
    // appelant de `loadFissPrefs`). Idempotent (`fissPrefsLoaded`), coût nul une fois chargé.
    await loadFissPrefs();
    const data = await api('/api/fissures');
    const list = data.fissures || [];
    const onTab = $('#view-fissures').classList.contains('active');
    const fresh = diffNewFissures(list);
    updateFissBadge(list);
    if (!onTab) announceNew(fresh);   // sur l'onglet, renderFissures s'en charge
    if (onTab) { fissData = data; }   // laisser le ticker/render gérer l'affichage
  } catch { /* réseau : on réessaiera au prochain tick */ }
}
// Bug réel corrigé (2026-09-17, signalé « les badges ne s'affichent qu'au click ») : `setInterval`
// n'exécute JAMAIS son callback immédiatement — le badge restait `hidden` jusqu'au 1er tick, 120 s
// après le 1ᵉʳ appel (ou après une visite RÉELLE de l'onglet, `loadFissures` faisant l'update
// elle-même). Tick initial explicite avant de poser l'intervalle (même patron que
// `startBountyAlertWatcher`, qui appelait déjà `checkBountyAlerts()` avant son propre `setInterval`).
function startFissWatcher() {
  if (fissWatcher) return;
  fissWatcherTick();
  fissWatcher = setInterval(fissWatcherTick, 120000);
}

function relicChipHTML(r) {
  const img = r.image
    ? `<img src="/img/${esc(r.image)}" alt="" loading="lazy">`
    : '<span class="fi-relic-noimg" aria-hidden="true">◈</span>';
  return `<span class="fi-relic">${img}<span class="fi-relic-name">${esc(r.name)}</span></span>`;
}

function tagChipsHTML(tags) {
  return tags.map((t) => `<span class="fi-tag">${esc(t)}<button type="button" class="fi-tag-x" data-tag="${esc(t)}" aria-label="Remove tag ${esc(t)}">×</button></span>`).join('');
}

// Tri intra-groupe (dans une ère). Défaut « time » = expiry croissant (plus urgent d'abord,
// déjà l'ordre serveur). L'expiry reste le départage secondaire pour type/level.
function fissSortCmp(mode) {
  const byExp = (a, b) => (a.expiry || Infinity) - (b.expiry || Infinity);
  if (mode === 'type') return (a, b) => (a.missionType || '').localeCompare(b.missionType || '') || byExp(a, b);
  if (mode === 'level') return (a, b) => ((a.minLevel ?? Infinity) - (b.minLevel ?? Infinity)) || byExp(a, b);
  return byExp;
}

// Médaillon d'ère gravé (losange Orokin façon icône de relique in-game), tinté par --era.
// Une seule forme, la couleur porte le tier — sert d'ancre de section reconnaissable.
function eraGlyphSVG() {
  return `<svg class="fi-eramed" viewBox="0 0 24 24" aria-hidden="true">
    <path class="fi-eramed-o" d="M12 1.5 L21.5 8 L12 22.5 L2.5 8 Z"/>
    <path class="fi-eramed-f" d="M12 1.5 L12 22.5 M2.5 8 L21.5 8 M12 8 L7 15.5 M12 8 L17 15.5"/>
  </svg>`;
}

function fissCardHTML(f) {
  const p = prefOf(f.node);
  const era = ERA_CLASS[f.era] || 'lith';
  const typ = fissType(f);
  const modeClass = typ === 'sp' ? ' is-sp' : typ === 'storm' ? ' is-storm' : '';
  const typeBadge = typ === 'sp'
    ? '<span class="fi-badge fi-badge-sp">Steel Path</span>'
    : typ === 'storm'
      ? '<span class="fi-badge fi-badge-storm" data-tip="Void Storm (Railjack)">Void Storm</span>'
      : '';
  const relics = f.relics || [];
  const fc = esc(String(f.enemy || '').toLowerCase());
  // Tuile HORIZONTALE façon panneau « Void Fissures » in-game : type de mission en tête,
  // lieu + faction (icône), badges SP/Storm, compte à rebours à droite. L'ère n'est PAS
  // répétée par ligne (portée par l'en-tête de groupe + le rail coloré à gauche).
  return `
  <article class="fi-card fi-era-${era}${modeClass}${p.favorite ? ' is-fav' : ''}${p.hidden ? ' is-hidden' : ''}"
    data-node="${esc(f.node)}" data-era="${esc(f.era)}" data-type="${typ}">
    <div class="fi-main">
      <div class="fi-ident">
        <span class="fi-mission">${esc(f.missionType || 'Mission')}</span>
        <span class="fi-where">${esc(f.nodeName)}${f.planet ? ` <span class="fi-planet">· ${esc(f.planet)}</span>` : ''}</span>
      </div>
      <span class="fi-lvl-slot">${f.minLevel != null ? `<span class="fi-lvl">Lv ${f.minLevel}–${f.maxLevel}</span>` : ''}</span>
      <span class="fi-faction fc-${fc}"><i></i>${esc(f.enemy || '')}</span>
      <span class="fi-badge-wrap">${typeBadge}</span>
      <div class="fi-timer gcard-timer" data-expiry="${f.expiry || ''}" data-activation="${f.activation || ''}"><span class="clk">◷</span> <span class="t">—</span></div>
      <button type="button" class="fi-relics-btn" aria-expanded="false" aria-label="Un-vaulted relics" data-tip="Un-vaulted relics">
        <span class="fi-relic-ico">◈</span> <span class="fi-relic-n">${relics.length}</span> <span class="fi-caret">▾</span></button>
      <div class="fi-actions">
        <button type="button" class="fi-tag-add" aria-label="Add tag" data-tip="Add tag">+ tag</button>
        <button type="button" class="fi-star" aria-pressed="${p.favorite}" aria-label="Favorite this node" data-tip="Favorite">${p.favorite ? '★' : '☆'}</button>
        <button type="button" class="fi-hide" aria-pressed="${p.hidden}" aria-label="${p.hidden ? 'Un-hide this node' : 'Hide this node'}" data-tip="${p.hidden ? 'Un-hide' : 'Hide'}">⊘</button>
      </div>
    </div>
    ${p.tags.length ? `<div class="fi-tags">${tagChipsHTML(p.tags)}</div>` : ''}
    <div class="fi-relics" hidden>${relics.length ? relics.map(relicChipHTML).join('') : '<span class="fi-relics-empty">No un-vaulted relics for this era.</span>'}</div>
    <div class="fi-life"><span></span></div>
  </article>`;
}

function renderFissures(data) {
  fissData = data;
  const wrap = $('#fissuresContainer');
  const list = (data && data.fissures) || [];
  if (data && data.unavailable) { wrap.innerHTML = '<p class="empty">Fissures are unavailable right now. Try again later.</p>'; return; }

  const fresh = diffNewFissures(list);
  updateFissBadge(list);
  announceNew(fresh);

  const eraSel = fissGet('era', 'all');
  const typeSel = fissGet('type', 'all');
  const sortSel = fissGet('sort', 'time');
  const favOnly = fissGet('fav', '0') === '1';
  const showHidden = fissGet('hidden', '0') === '1';

  const erasPresent = (data.eras || []).filter((e) => list.some((f) => f.era === e));
  const counts = {
    total: list.length,
    fav: list.filter((f) => prefOf(f.node).favorite).length,
    sp: list.filter((f) => f.steelPath).length,
    storm: list.filter((f) => f.storm).length,
  };

  const statbar = `
    <div class="statbar fi-statbar">
      <div class="stat"><div class="n">${counts.total}</div><div class="l">Active</div></div>
      <div class="stat"><div class="n">${counts.fav}</div><div class="l">Favorites</div></div>
      <div class="stat"><div class="n">${counts.sp}</div><div class="l">Steel Path</div></div>
      <div class="stat"><div class="n">${counts.storm}</div><div class="l">Void Storms</div></div>
    </div>`;

  const eraSeg = ['all', ...erasPresent].map((e) =>
    `<button type="button" data-era="${e}" class="${e === eraSel ? 'on' : ''}">${e === 'all' ? 'All eras' : e}</button>`).join('');
  const typeSeg = ['all', 'normal', 'sp', 'storm'].map((t) =>
    `<button type="button" data-type="${t}" class="${t === typeSel ? 'on' : ''}">${t === 'all' ? 'All' : TYPE_LABEL[t]}</button>`).join('');

  const sortOpts = [['time', 'Time left'], ['type', 'Mission type'], ['level', 'Level']]
    .map(([v, l]) => `<option value="${v}"${v === sortSel ? ' selected' : ''}>${l}</option>`).join('');

  const filters = `
    <div class="fi-filters">
      <div class="seg fi-seg-era">${eraSeg}</div>
      <div class="seg fi-seg-type">${typeSeg}</div>
      <label class="fi-sortlbl">Sort <select class="fi-sort" id="fiSort">${sortOpts}</select></label>
      <label class="switch energy fi-toggle"><input type="checkbox" id="fiFav"${favOnly ? ' checked' : ''}><span></span> Favorites only</label>
      <label class="switch energy fi-toggle"><input type="checkbox" id="fiHidden"${showHidden ? ' checked' : ''}><span></span> Show hidden</label>
    </div>`;

  // Groupé par ère, dans l'ordre du jeu ; tri intra-groupe piloté par le select.
  const cmp = fissSortCmp(sortSel);
  const groups = erasPresent.map((era) => {
    const cards = list.filter((f) => f.era === era).sort(cmp).map(fissCardHTML).join('');
    return `<section class="fi-group fi-era-${ERA_CLASS[era] || 'lith'}" data-era="${esc(era)}">
      <h3 class="fi-group-h">${eraGlyphSVG()}<span class="fi-group-name">${esc(era)}</span><span class="fi-group-count"></span></h3>
      <div class="fi-list">${cards}</div>
      <p class="fi-group-empty empty" hidden>Nothing here with the current filters.</p>
    </section>`;
  }).join('');

  wrap.innerHTML = statbar + filters + `<div class="fi-board">${groups || '<p class="empty">No active fissures.</p>'}</div>`;
  wireFissures(wrap);
  applyFissFilters();
  startFissCountdown();
}

// Filtrage EN PLACE (visibilité), sans re-render : garde l'état d'expansion des reliques.
function applyFissFilters() {
  const eraSel = fissGet('era', 'all');
  const typeSel = fissGet('type', 'all');
  const favOnly = fissGet('fav', '0') === '1';
  const showHidden = fissGet('hidden', '0') === '1';
  for (const card of $$('#fissuresContainer .fi-card')) {
    const p = prefOf(card.dataset.node);
    let show = true;
    if (eraSel !== 'all' && card.dataset.era !== eraSel) show = false;
    if (typeSel !== 'all' && card.dataset.type !== typeSel) show = false;
    if (favOnly && !p.favorite) show = false;
    if (!showHidden && p.hidden) show = false;
    card.classList.toggle('is-filtered', !show);
  }
  // En-têtes de groupe : compte visible + repli « vide ».
  for (const g of $$('#fissuresContainer .fi-group')) {
    const vis = g.querySelectorAll('.fi-card:not(.is-filtered)').length;
    g.querySelector('.fi-group-count').textContent = vis;
    g.querySelector('.fi-group-empty').hidden = vis > 0;
    g.hidden = (eraSel !== 'all' && g.dataset.era !== eraSel) ? true : false;
  }
}

// Enregistre une préférence de nœud (upsert serveur) + met à jour l'état local. `patch` =
// champs modifiés ({favorite}/{hidden}/{tags}).
async function saveFissPref(node, patch) {
  const cur = prefOf(node);
  const next = { ...cur, ...patch };
  fissPrefs[node] = next;
  try {
    const r = await api(`/api/fissures/pref/${encodeURIComponent(node)}`, { method: 'PUT', body: patch });
    if (r && r.pref) fissPrefs[node] = r.pref;
  } catch (e) { toast(e.message || 'Could not save'); fissPrefs[node] = cur; }
  return fissPrefs[node];
}

// Réapplique l'état d'un nœud à TOUTES ses cartes (un nœud peut avoir plusieurs types actifs).
function refreshNodeCards(node) {
  const p = prefOf(node);
  for (const card of $$(`#fissuresContainer .fi-card[data-node="${CSS.escape(node)}"]`)) {
    card.classList.toggle('is-fav', p.favorite);
    card.classList.toggle('is-hidden', p.hidden);
    const star = card.querySelector('.fi-star');
    star.textContent = p.favorite ? '★' : '☆'; star.setAttribute('aria-pressed', p.favorite);
    const hide = card.querySelector('.fi-hide');
    hide.setAttribute('aria-pressed', p.hidden);
    hide.title = p.hidden ? 'Un-hide' : 'Hide';
    hide.setAttribute('aria-label', p.hidden ? 'Un-hide this node' : 'Hide this node');
    card.querySelector('.fi-tags').innerHTML = tagChipsHTML(p.tags) + '<button type="button" class="fi-tag-add" aria-label="Add tag">+ tag</button>';
  }
}

let fissWired = false;
function wireFissures(wrap) {
  if (fissWired) return; // délégation posée une fois (le conteneur est réutilisé)
  fissWired = true;

  wrap.addEventListener('click', async (e) => {
    const eraBtn = e.target.closest('.fi-seg-era button');
    if (eraBtn) {
      fissSet('era', eraBtn.dataset.era);
      for (const b of wrap.querySelectorAll('.fi-seg-era button')) b.classList.toggle('on', b === eraBtn);
      applyFissFilters(); return;
    }
    const typeBtn = e.target.closest('.fi-seg-type button');
    if (typeBtn) {
      fissSet('type', typeBtn.dataset.type);
      for (const b of wrap.querySelectorAll('.fi-seg-type button')) b.classList.toggle('on', b === typeBtn);
      applyFissFilters(); return;
    }
    const card = e.target.closest('.fi-card');
    if (!card) return;
    const node = card.dataset.node;

    if (e.target.closest('.fi-star')) {
      const nowFav = !prefOf(node).favorite;
      await saveFissPref(node, { favorite: nowFav });
      const name = card.querySelector('.fi-where')?.textContent.trim() || node;
      toast(nowFav ? `★ Watching ${name} — you'll be alerted on new fissures here` : `Stopped watching ${name}`);
      refreshNodeCards(node); updateFissBadge(fissData?.fissures || []); applyFissFilters(); return;
    }
    if (e.target.closest('.fi-hide')) {
      await saveFissPref(node, { hidden: !prefOf(node).hidden });
      refreshNodeCards(node); applyFissFilters(); return;
    }
    const relBtn = e.target.closest('.fi-relics-btn');
    if (relBtn) {
      const panel = card.querySelector('.fi-relics');
      const open = panel.hidden;
      panel.hidden = !open;
      relBtn.setAttribute('aria-expanded', String(open));
      const caret = relBtn.querySelector('.fi-caret');
      if (caret) caret.textContent = open ? '▴' : '▾';
      return;
    }
    const tagX = e.target.closest('.fi-tag-x');
    if (tagX) {
      const tags = prefOf(node).tags.filter((t) => t !== tagX.dataset.tag);
      await saveFissPref(node, { tags });
      refreshNodeCards(node); return;
    }
    const tagAdd = e.target.closest('.fi-tag-add');
    if (tagAdd) {
      const val = await promptDialog('Name a farm route or note for this node.', {
        title: 'Add a tag', confirmLabel: 'Add', placeholder: 'e.g. Relic run, Focus farm', maxLength: 24,
      });
      if (!val) return;
      const tags = [...prefOf(node).tags, val];
      await saveFissPref(node, { tags });
      refreshNodeCards(node); return;
    }
  });

  wrap.addEventListener('change', (e) => {
    if (e.target.id === 'fiFav') { fissSet('fav', e.target.checked ? '1' : '0'); applyFissFilters(); }
    if (e.target.id === 'fiHidden') { fissSet('hidden', e.target.checked ? '1' : '0'); applyFissFilters(); }
    // Le tri réordonne les tuiles → re-render (fissData en cache, pas de fetch).
    if (e.target.id === 'fiSort') { fissSet('sort', e.target.value); if (fissData) renderFissures(fissData); }
  });
}

// Ticker des compte-à-rebours de l'onglet. À expiration → recharge (débounce 12 s) EN PLACE.
function startFissCountdown() {
  stopFissuresTimer();
  const tick = () => {
    const timers = $$('#fissuresContainer .fi-timer[data-expiry]');
    if (!timers.length) { stopFissuresTimer(); return; }
    let expired = false;
    for (const node of timers) {
      const t = node.querySelector('.t');
      const exp = +node.dataset.expiry;
      if (!exp) { if (t) t.textContent = '—'; continue; }
      const now = Date.now();
      const s = Math.floor((exp - now) / 1000);
      const card = node.closest('.fi-card');
      if (s <= 0) { expired = true; if (t) t.textContent = 'rotating…'; if (card) card.classList.add('is-soon'); continue; }
      if (t) t.textContent = fmtCountdown(s);
      if (card) card.classList.toggle('is-soon', s <= 300); // <5 min → accent d'urgence (comme le jeu)
      // Barre de vie : fraction de la fenêtre de la fissure encore ouverte (activation→expiry).
      const life = card && card.querySelector('.fi-life');
      if (life) {
        const act = +node.dataset.activation;
        const pct = (act && exp > act) ? Math.max(0, Math.min(1, (exp - now) / (exp - act))) : 1;
        life.style.setProperty('--life', String(pct));
      }
    }
    if (expired && !fissReloadPending) {
      fissReloadPending = true;
      setTimeout(async () => {
        fissReloadPending = false;
        if (!$('#view-fissures').classList.contains('active')) return;
        try { renderFissures(await api('/api/fissures')); } catch { /* réessai au prochain tick */ }
      }, 4000);
    }
  };
  tick();
  fissuresTimer = setInterval(tick, 1000);
}

// ============ RELIC LEDGER (sous-onglet de Fissures) ============
// Reliques Void classées par valeur à ouvrir : platine (warframe.market, prix courant par pièce)
// et ducats (valeur Baro fixe). Deux mesures par devise — PIC (meilleure pièce) et ESPÉRÉE
// (moyenne pondérée par chance) — calculées serveur (src/relic-value.mjs) ; le front trie/filtre.
// Les missions ouvrables viennent des fissures live (missionsByTier), jointes par le tier de l'ère.

let relicsTimer = null;        // ticker des compte-à-rebours de missions (onglet actif seul)
let relicsLoading = false;
let relData = null;            // dernier payload serveur
let relWired = false;

const rlGet = (k, d) => localStorage.getItem('wf_rl_' + k) ?? d;
const rlSet = (k, v) => localStorage.setItem('wf_rl_' + k, v);

// Métriques de tri (miroir de RELIC_SORTS côté serveur) : libellé + devise pour l'affichage.
const RL_SORTS = [
  ['peakPlat', 'Best platinum', 'plat'],
  ['expPlat', 'Avg platinum / run', 'plat'],
  ['peakDucats', 'Best ducats', 'ducats'],
  ['expDucats', 'Avg ducats / run', 'ducats'],
];

function stopRelicsTimer() { if (relicsTimer) { clearInterval(relicsTimer); relicsTimer = null; } }

async function loadRelics() {
  if (relicsLoading) return;
  relicsLoading = true;
  const wrap = $('#relicsContainer');
  const firstLoad = !wrap.querySelector('.rl-board');
  if (firstLoad) wrap.innerHTML = '<p class="empty">Loading relics…</p>';
  try {
    relData = await api('/api/relics');
    renderRelics(relData);
  } catch {
    if (firstLoad) wrap.innerHTML = '<p class="empty">Could not load relics. Try again later.</p>';
  } finally {
    relicsLoading = false;
  }
}

// Nombre rond lisible (plat/ducats sont entiers ; l'espérance garde 1 décimale).
function rlInt(n) { return Math.round(n).toLocaleString('en-US'); }
function rlDec(n) { return (Math.round(n * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 1 : 0 }); }

// Fraîcheur des prix (« 12m ago »), miroir de synAgo.
function relAgo(ts) {
  if (!ts) return '';
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 90) return 'just now';
  if (s < 5400) return `${Math.round(s / 60)}m ago`;
  if (s < 129600) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

// Bloc de valeur d'une devise dans une ligne : pic en gros, espérance en petit. « — » si aucune
// pièce cotée (cache plat encore froid) — distinct d'un vrai 0.
function rlValueCell(peak, exp, unit, known) {
  const cls = unit === 'plat' ? 'rl-plat' : 'rl-duc'; // classe CSS courte (.rl-duc), distincte du nom de devise 'ducats' passé en unit
  if (!known) return `<div class="rl-val ${cls}"><span class="rl-peak">—</span></div>`;
  return `<div class="rl-val ${cls}">
    <span class="rl-peak">${rlInt(peak)}<img class="rl-unit" src="/icons/${unit === 'plat' ? 'platinum' : 'ducats'}.png" alt="${unit === 'plat' ? 'platinum' : 'ducats'}" loading="lazy"></span>
    <span class="rl-exp" data-tip="Average per run (chance-weighted)">avg ${rlDec(exp)}</span>
  </div>`;
}

function rlRowHTML(r, i, openTiers) {
  const era = ERA_CLASS[r.tier] || 'lith';
  const v = r.value || {};
  const openable = openTiers.has(r.tier);   // ère avec fissure live — vaultée comprise (ouvrable si possédée)
  const art = r.image
    ? `<img src="/img/${esc(r.image)}" alt="" loading="lazy">`
    : '<span class="rl-noimg" aria-hidden="true">◈</span>';
  return `<li class="rl-row fi-era-${era}${r.vaulted ? ' is-vaulted' : ''}" data-name="${esc(r.name)}" data-tier="${esc(r.tier)}">
    <button type="button" class="rl-head" aria-expanded="false">
      <span class="rl-rank">${i + 1}</span>
      <span class="rl-art">${art}</span>
      <span class="rl-id">
        <span class="rl-name">${esc(r.name.replace(/ Relic$/, ''))}</span>
        <span class="rl-meta"><span class="rl-era">${esc(r.tier)}</span>${r.vaulted ? '<span class="rl-vault">Vaulted</span>' : ''}${openable ? '<span class="rl-open">◈ Openable now</span>' : !r.vaulted ? '<span class="rl-noopen">No live fissure</span>' : ''}</span>
      </span>
      ${rlValueCell(v.peakPlat, v.expPlat, 'plat', v.hasPlat)}
      ${rlValueCell(v.peakDucats, v.expDucats, 'ducats', true)}
      <span class="rl-caret" aria-hidden="true">▾</span>
    </button>
    <div class="rl-detail" hidden></div>
  </li>`;
}

// Table des récompenses valorisées d'une relique — partagée entre le détail du Relic Ledger et
// celui de la Prime Resurgence (mêmes colonnes, même donnée `value.byReward`).
function rlRewardsTableHTML(rewards) {
  const rows = (rewards || []).map((rw) => {
    const rar = String(rw.rarity || '').toLowerCase() || 'common';
    return `<tr class="rar-${rar}">
      <td class="rl-rw-name">${esc(rw.name)}</td>
      <td class="rl-rw-chance">${rw.chance ? rw.chance + '%' : '—'}</td>
      <td class="rl-rw-plat">${rw.plat != null ? rlInt(rw.plat) + ' p' : '—'}</td>
      <td class="rl-rw-duc">${rw.ducats != null ? rlInt(rw.ducats) + ' d' : '—'}</td>
    </tr>`;
  }).join('');
  return `<table class="rl-rewards"><thead><tr><th>Reward</th><th>Chance</th><th>Plat</th><th>Ducats</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// Détail construit paresseusement à l'ouverture (772 reliques → on ne peuple pas 772 tables d'un
// coup). Récompenses valorisées + missions ouvrables du tier (fissures live).
function rlDetailHTML(r) {
  const missions = (relData && relData.missionsByTier && relData.missionsByTier[r.tier]) || [];
  // Une relique vaultée reste ouvrable dans N'IMPORTE quelle fissure live de son ère SI on la possède
  // déjà (DE ne la distribue simplement plus). On liste donc les mêmes fissures que pour une non
  // vaultée, précédées d'une note « il faut déjà l'avoir ».
  const vaultNote = r.vaulted
    ? '<p class="rl-mis-note">Vaulted — only openable from a relic you already own, but any live fissure below works.</p>'
    : '';
  const misBody = missions.length
    ? vaultNote + `<div class="rl-mis-list">${missions.map(rlMissionHTML).join('')}</div>`
    : r.vaulted
      ? '<p class="rl-mis-empty">Vaulted — openable only from a relic you already own; no live fissure for this era right now.</p>'
      : '<p class="rl-mis-empty">No live fissure for this era right now.</p>';
  return `<div class="rl-detail-in">
    ${rlRewardsTableHTML((r.value && r.value.byReward) || [])}
    <div class="rl-missions"><h4 class="rl-mis-h">Open it now</h4>${misBody}</div>
  </div>`;
}

function rlMissionHTML(m) {
  const era = ERA_CLASS[m.era] || 'lith';
  const mode = m.storm ? ' is-storm' : m.steelPath ? ' is-sp' : '';
  const badge = m.storm ? '<span class="rl-mis-badge storm">Void Storm</span>'
    : m.steelPath ? '<span class="rl-mis-badge sp">Steel Path</span>' : '';
  const lvl = m.minLevel != null ? `<span class="rl-mis-lvl">Lv ${m.minLevel}–${m.maxLevel}</span>` : '';
  const where = m.planet ? `${m.nodeName} · ${m.planet}` : m.nodeName;
  return `<div class="rl-mis fi-era-${era}${mode}">
    <span class="rl-mis-where"><span class="rl-mis-node">${esc(where)}</span><span class="rl-mis-type">${esc(m.missionType || '')}</span></span>
    ${lvl}${badge}
    <span class="rl-timer" data-expiry="${m.expiry || ''}"><span class="clk">◷</span> <span class="t">—</span></span>
  </div>`;
}

function renderRelics(data) {
  relData = data;
  const wrap = $('#relicsContainer');
  const all = (data && data.relics) || [];
  if (!all.length) { wrap.innerHTML = '<p class="empty">No relics in the catalogue yet.</p>'; return; }

  const scope = rlGet('scope', 'available');   // available (un-vaulted) | all
  const sort = rlGet('sort', 'peakPlat');
  const openTiers = new Set(Object.keys((data && data.missionsByTier) || {}));

  // La recherche filtre EN PLACE (cf. applyRelicFilter) pour ne pas voler le focus du champ ni
  // perdre l'expansion des lignes ; scope/tri, eux, re-rendent (aucune saisie active).
  let list = all.slice();
  if (scope === 'available') list = list.filter((r) => !r.vaulted);

  const getV = (r) => (r.value && r.value[sort]) || 0;
  list.sort((a, b) => (getV(b) - getV(a)) || a.name.localeCompare(b.name));

  const anyPlat = all.some((r) => r.value && r.value.hasPlat);
  const openableCount = all.filter((r) => !r.vaulted && openTiers.has(r.tier)).length;
  const topPlat = all.reduce((m, r) => Math.max(m, (r.value && r.value.peakPlat) || 0), 0);
  const fresh = data.prices && data.prices.fetchedAt ? relAgo(data.prices.fetchedAt) : '';
  const freshNote = anyPlat
    ? `Platinum from warframe.market · updated ${fresh}${data.prices && data.prices.refreshing ? ' · refreshing…' : ''}`
    : 'Platinum prices are refreshing (hourly) — ducats are ready now.';

  const statbar = `
    <div class="statbar rl-statbar">
      <div class="stat"><div class="n" id="rlShown">${list.length}</div><div class="l">Shown</div></div>
      <div class="stat"><div class="n">${openableCount}</div><div class="l">Openable now</div></div>
      <div class="stat"><div class="n">${topPlat ? rlInt(topPlat) : '—'}</div><div class="l">Top peak plat</div></div>
      <div class="stat rl-fresh"><div class="l">${esc(freshNote)}</div></div>
    </div>`;

  const scopeSeg = [['available', 'Available'], ['all', 'All']].map(([v, l]) =>
    `<button type="button" data-scope="${v}" class="${v === scope ? 'on' : ''}">${l}</button>`).join('');
  const sortOpts = RL_SORTS.map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('');

  const controls = `
    <div class="rl-controls">
      <div class="seg rl-scope">${scopeSeg}</div>
      <label class="rl-sortlbl">Rank by <select class="rl-sort" id="rlSort">${sortOpts}</select></label>
      <input type="search" class="rl-search" id="rlSearch" placeholder="Filter by relic or reward…" value="${esc(rlGet('q', ''))}">
    </div>`;

  const rows = list.map((r, i) => rlRowHTML(r, i, openTiers)).join('');
  wrap.innerHTML = statbar + controls + `<ol class="rl-board">${rows || '<li class="empty rl-empty">Nothing here — switch to All to see vaulted relics.</li>'}</ol>`;
  wireRelics(wrap);
  applyRelicFilter();
  startRelicsCountdown();
}

// Recherche EN PLACE : masque les lignes qui ne matchent ni le nom de relique ni un nom de
// récompense, met à jour le compteur « Shown ». Le rang affiché reste le rang absolu de la liste
// triée (les trous sont voulus : la position dit la vraie rentabilité, pas l'ordre du sous-ensemble).
function applyRelicFilter() {
  const q = (rlGet('q', '') || '').toLowerCase();
  const byName = new Map((relData.relics || []).map((r) => [r.name, r]));
  let shown = 0;
  for (const row of $$('#relicsContainer .rl-row')) {
    const r = byName.get(row.dataset.name);
    const hit = !q || (r && (r.name.toLowerCase().includes(q)
      || ((r.value && r.value.byReward) || []).some((rw) => rw.name.toLowerCase().includes(q))));
    row.hidden = !hit;
    if (hit) shown++;
  }
  const n = $('#rlShown'); if (n) n.textContent = shown;
}

let relSearchDeb = null;
function wireRelics(wrap) {
  if (relWired) return;
  relWired = true;

  wrap.addEventListener('click', (e) => {
    const scopeBtn = e.target.closest('.rl-scope button');
    if (scopeBtn) { rlSet('scope', scopeBtn.dataset.scope); renderRelics(relData); return; }
    const head = e.target.closest('.rl-head');
    if (head) {
      const row = head.closest('.rl-row');
      const detail = row.querySelector('.rl-detail');
      const open = row.classList.toggle('open');
      head.setAttribute('aria-expanded', open);
      if (open) {
        if (!detail.dataset.built) {
          const r = (relData.relics || []).find((x) => x.name === row.dataset.name);
          if (r) { detail.innerHTML = rlDetailHTML(r); detail.dataset.built = '1'; startRelicsCountdown(); }
        }
        detail.hidden = false;
      } else { detail.hidden = true; }
    }
  });

  wrap.addEventListener('change', (e) => {
    if (e.target.id === 'rlSort') { rlSet('sort', e.target.value); renderRelics(relData); }
  });

  wrap.addEventListener('input', (e) => {
    if (e.target.id === 'rlSearch') {
      clearTimeout(relSearchDeb);
      const v = e.target.value;
      relSearchDeb = setTimeout(() => { rlSet('q', v.trim()); applyRelicFilter(); }, 180);
    }
  });
}

// Ticker des compte-à-rebours de missions (mêmes règles que les fissures : rouge <5 min).
function startRelicsCountdown() {
  stopRelicsTimer();
  const tick = () => {
    const timers = $$('#relicsContainer .rl-timer[data-expiry]');
    if (!timers.length) { stopRelicsTimer(); return; }
    for (const node of timers) {
      const t = node.querySelector('.t');
      const exp = +node.dataset.expiry;
      if (!exp) { if (t) t.textContent = '—'; continue; }
      const s = Math.floor((exp - Date.now()) / 1000);
      const mis = node.closest('.rl-mis');
      if (s <= 0) { if (t) t.textContent = 'rotating…'; if (mis) mis.classList.add('is-soon'); continue; }
      if (t) t.textContent = fmtCountdown(s);
      if (mis) mis.classList.toggle('is-soon', s <= 300);
    }
  };
  tick();
  relicsTimer = setInterval(tick, 1000);
}

// ============ PRIME RESURGENCE (sous-onglet de Fissures) ============
// Varzia (Maroo's Bazaar) fait revenir 2 Primes vaultés ~28 jours, avec leurs packs (Regal Aya),
// armes/cosmétiques (Regal Aya) et leurs 6 reliques d'ORIGINE (Aya) — données live, résolues
// serveur (cf. src/prime-resurgence.mjs). Les reliques réutilisent le châssis exact du Relic
// Ledger (`.rl-row`/`.rl-head`/rlValueCell/rlRewardsTableHTML) : même info, même tri 4 métriques
// (screenshot fourni par l'utilisateur), juste bornée aux 6 de cette rotation.

let resurgenceTimer = null;
let resurgenceLoading = false;
let resurgenceData = null;
let resWired = false;
let resReloadPending = false; // un rechargement post-expiration est déjà programmé

const prGet = (k, d) => localStorage.getItem('wf_pr_' + k) ?? d;
const prSet = (k, v) => localStorage.setItem('wf_pr_' + k, v);

function stopResurgenceTimer() { if (resurgenceTimer) { clearInterval(resurgenceTimer); resurgenceTimer = null; } }

async function loadResurgence() {
  if (resurgenceLoading) return;
  resurgenceLoading = true;
  const wrap = $('#resurgenceContainer');
  const firstLoad = !wrap.querySelector('.pr-board');
  if (firstLoad) wrap.innerHTML = '<p class="empty">Loading Prime Resurgence…</p>';
  try {
    resurgenceData = await api('/api/resurgence');
    renderResurgence(resurgenceData);
  } catch {
    if (firstLoad) wrap.innerHTML = '<p class="empty">Could not load Prime Resurgence. Try again later.</p>';
  } finally {
    resurgenceLoading = false;
  }
}

// `cur.frames` (résolus catalogue, avec portrait) indexés par nom SANS « Prime » — un pack ne
// porte que ces noms courts (`pack.frames`, décodé du SKU), jamais l'objet complet.
function prFrameMap(frames) {
  const map = new Map();
  for (const f of frames || []) map.set(f.name.replace(/ Prime$/, ''), f);
  return map;
}

function prPortraitsHTML(images, cls) {
  if (!images.length) return `<div class="${cls} pr-art-fb" aria-hidden="true">◈</div>`;
  return `<div class="${cls}${images.length > 1 ? ' is-dual' : ''}">${images.map((img) => `<img src="/img/${esc(img)}" alt="" loading="lazy">`).join('')}</div>`;
}

// Les packs vedettes de la rotation (médaillon+portrait(s)+plaque de nom, inspiré du kiosque
// Varzia). Prix retiré (demandé) — l'ex-badge Regal Aya en haut à gauche est libéré pour le
// ruban « NEXT » de `prNextCardHTML` juste en dessous : les cartes courantes restent nues.
function prPackHTML(pack, frameMap) {
  const images = (pack.frames || []).map((n) => frameMap.get(n)).filter(Boolean).map((f) => f.image);
  return `<div class="pr-pack">
    ${prPortraitsHTML(images, 'pr-pack-art')}
    <div class="pr-pack-plate"><div class="pr-pack-name">${esc(pack.name)}</div></div>
  </div>`;
}

// Prochaine rotation EN CARTE illustrée, même châssis `.pr-pack` que la rotation en cours
// (demandé « au format card avec illustration ») — seul un ruban « NEXT » + une 2e ligne
// (compte à rebours) la distinguent visuellement des 2 cartes courantes dans la même rangée.
// Non révélée (`PreviewHiddenUntil` pas encore passé, comme le kiosque Varzia en jeu) : pas de
// portrait connu → silhouette éteinte + nom « Not revealed yet » + rebours vers la révélation.
function prNextCardHTML(next, frameMap) {
  if (!next) return '';
  if (!next.revealed) {
    return `<div class="pr-pack pr-pack-next is-hidden">
      <span class="pr-pack-ribbon">Next</span>
      ${prPortraitsHTML([], 'pr-pack-art')}
      <div class="pr-pack-plate">
        <div class="pr-pack-name">Not revealed yet</div>
        <div class="pr-pack-sub">Revealed in <span class="pr-cd" data-expiry="${next.previewAt}">—</span></div>
      </div>
    </div>`;
  }
  const pack = next.pack;
  const images = pack ? (pack.frameItems || []).map((f) => f.image) : [];
  const name = pack ? pack.frames.map((n) => n + ' Prime').join(' & ') : 'Special offer';
  return `<div class="pr-pack pr-pack-next">
    <span class="pr-pack-ribbon">Next</span>
    ${prPortraitsHTML(images, 'pr-pack-art')}
    <div class="pr-pack-plate">
      <div class="pr-pack-name">${esc(name)}</div>
      <div class="pr-pack-sub">Begins in <span class="pr-cd" data-expiry="${next.start}">—</span></div>
    </div>
  </div>`;
}

// Format CARTE Arsenal Items littéral (`.card`/`.card-img`/`.card-body`/`.card-name`/`.card-sub`/
// `.card-footer`/`.card-own`, classes globales déjà stylées — zéro CSS bespoke pour la structure,
// demandé « au format cards comme pour items »). `owned` = coche Owned (frame/arme → user_item,
// cosmétique → user_cosmetic, « other » ship deco/bundle → user_resurgence_item par `key` — les 3
// annotées serveur, cf. routes/public.mjs/routes/fissures.mjs). Clic sur la carte = lien vers sa
// fiche (Arsenal pour frame/arme, onglet Cosmetics pour un cosmétique) — un « other » n'a pas de
// fiche à ouvrir (jamais catalogué) mais reste cochable : coche affichée quand même, carte non
// cliquable (`.is-inert`, cursor par défaut). Prix retiré (demandé).
// Libellé de la coche : un « cosmetic_set » (bundle d'armure, cf. resolveArmorSetPieces côté
// serveur) peut être PARTIELLEMENT possédé (certaines pièces déjà cochées ailleurs, dans
// Cosmetics) — le dire explicitement plutôt qu'un binaire Owned/Not owned qui mentirait par
// omission (bug réel signalé : le set semblait « Not owned » alors que 3/3 pièces l'étaient
// déjà, juste jamais additionnées).
function prOwnLabel(it) {
  if (it.kind === 'cosmetic_set') {
    const total = (it.pieceIds || []).length;
    if (it.owned) return 'Owned';
    if (it.ownedCount > 0) return `${it.ownedCount}/${total} owned`;
    return 'Not owned';
  }
  return it.owned ? 'Owned' : 'Not owned';
}

function prItemCardHTML(it) {
  // Un « cosmetic_set » n'a pas d'id unique (plusieurs pièces catalogue) mais ouvre bien sa page
  // (Cosmetics, filtré par préfixe partagé — cf. wireResurgence) et se coche (bulk sur ses pièces).
  const hasLink = it.id != null || it.kind === 'cosmetic_set';
  const hasToggle = hasLink || !!it.key;
  const isPrime = /\bPrime\b/.test(it.name);
  const art = it.image
    ? `<img src="/img/${esc(it.image)}" alt="" loading="lazy">`
    : `<span class="img-fb">${esc(initials(it.name))}</span>`;
  const label = prOwnLabel(it);
  const footer = hasToggle ? `
    <div class="card-footer">
      <label class="switch energy card-own">
        <input type="checkbox" ${it.owned ? 'checked' : ''}><span></span><em class="card-own-lbl">${esc(label)}</em>
      </label>
    </div>` : '';
  // Un « cosmetic_set » n'a pas d'id à ouvrir → sa page Cosmetics se trouve par RECHERCHE sur le
  // préfixe partagé de ses pièces (« Vetala Prime Chest Plate » etc. commencent tous par « Vetala
  // Prime »), déduit une fois ici plutôt que redemandé à `resurgenceData` au clic.
  // `prefix` posé serveur (resolveArmorSetPieces/resolveSentAccessoriesPieces) — préfixe RÉEL
  // partagé par les pièces, plus fiable qu'un strip de suffixe par regex (couvre tout bundle
  // futur sans qu'un nouveau suffixe doive être ajouté ici).
  const query = it.kind === 'cosmetic_set' ? (it.prefix || it.name.replace(/ Armor Set$/, '')) : '';
  const isPartial = it.kind === 'cosmetic_set' && !it.owned && it.ownedCount > 0;
  return `<div class="card pr-icard${it.owned ? ' owned' : ''}${isPartial ? ' is-partial' : ''}${hasLink ? '' : ' is-inert'}"
      data-id="${it.id ?? ''}" data-key="${esc(it.key || '')}" data-kind="${esc(it.kind)}"
      data-pieces="${(it.pieceIds || []).join(',')}" data-query="${esc(query)}">
    <div class="card-img${isPrime ? ' prime' : ''}">${art}</div>
    <div class="card-body">
      <div class="card-name${isPrime ? ' prime' : ''}">${esc(it.name)}</div>
      ${it.sub ? `<div class="card-sub">${esc(it.sub)}</div>` : ''}
    </div>
    ${footer}
  </div>`;
}

// Une des 6 reliques — port LITTÉRAL de `rlRowHTML` (mêmes classes `.rl-*`), sans le badge
// « Openable now » (ces reliques sont vaultées : achetables chez Varzia, pas en fissure).
function prRelicRowHTML(r, i) {
  const era = ERA_CLASS[r.tier] || 'lith';
  const v = r.value || {};
  const art = r.image
    ? `<img src="/img/${esc(r.image)}" alt="" loading="lazy">`
    : '<span class="rl-noimg" aria-hidden="true">◈</span>';
  return `<li class="rl-row fi-era-${era} is-vaulted" data-name="${esc(r.name)}">
    <button type="button" class="rl-head" aria-expanded="false">
      <span class="rl-rank">${i + 1}</span>
      <span class="rl-art">${art}</span>
      <span class="rl-id">
        <span class="rl-name">${esc(r.name.replace(/ Relic$/, ''))}</span>
        <span class="rl-meta"><span class="rl-era">${esc(r.tier)}</span><span class="rl-vault">Vaulted</span></span>
      </span>
      ${rlValueCell(v.peakPlat, v.expPlat, 'plat', v.hasPlat)}
      ${rlValueCell(v.peakDucats, v.expDucats, 'ducats', true)}
      <span class="rl-caret" aria-hidden="true">▾</span>
    </button>
    <div class="rl-detail" hidden></div>
  </li>`;
}

// Pas `.rl-detail-in` (grille à 2 colonnes pensée pour récompenses+missions côte à côte) : une
// relique de résurgence n'a pas de missions ouvrables (vaultée, achetable chez Varzia seule) —
// wrapper dédié, 1 seule colonne, mêmes tables/notes réutilisées telles quelles.
function prRelicDetailHTML(r) {
  return `<div class="pr-relic-detail">
    ${rlRewardsTableHTML((r.value && r.value.byReward) || [])}
    <p class="rl-mis-note">Only sold by Varzia while this Prime is vaulted — no live fissure drops it right now.</p>
  </div>`;
}

function renderResurgence(data) {
  resurgenceData = data;
  const wrap = $('#resurgenceContainer');
  const cur = data && data.current;
  if (!cur) { wrap.innerHTML = '<p class="empty">Prime Resurgence data is unavailable right now — try again later.</p>'; return; }

  const frameMap = prFrameMap(cur.frames);
  const heroNames = cur.frames.length ? cur.frames.map((f) => f.name).join(' & ') : 'Unknown offering';

  const sort = prGet('sort', 'peakPlat');
  const relics = (cur.relics || []).slice();
  const getV = (r) => (r.value && r.value[sort]) || 0;
  relics.sort((a, b) => (getV(b) - getV(a)) || a.name.localeCompare(b.name));

  // Dual pack retiré de L'AFFICHAGE (demandé) : compté hors du stat « Packs » pour matcher ce qui
  // est réellement montré, pas le Manifest brut (qui, lui, garde les 3 — cf. plus bas).
  const packCount = (cur.packs || []).filter((p) => p.packKey !== 'dual').length;
  const statbar = `
    <div class="statbar pr-statbar">
      <div class="stat"><div class="n">${cur.frames.length}</div><div class="l">Primes back</div></div>
      <div class="stat"><div class="n">${packCount}</div><div class="l">Packs</div></div>
      <div class="stat"><div class="n">${(cur.items || []).length}</div><div class="l">Extra items</div></div>
      <div class="stat"><div class="n">${relics.length}</div><div class="l">Relics</div></div>
    </div>`;

  // Re-agencé (demandé) : un simple bandeau de titre (nom + compte à rebours de fin) — le rôle
  // « hero » visuel revient aux cartes illustrées juste en dessous, qui portent maintenant AUSSI
  // la rotation suivante (`prNextCardHTML`, même châssis `.pr-pack`) plutôt qu'un bandeau séparé.
  const hero = `
    <div class="pr-hero">
      <span class="pr-hero-eyebrow">Current Resurgence</span>
      <span class="pr-hero-name">${esc(heroNames)}</span>
      <span class="pr-hero-cd"><span class="l">Ends in</span><span class="pr-cd" data-expiry="${cur.end}">—</span></span>
    </div>`;

  // Dual pack retiré (demandé) : les 2 packs Single restent, le contenu du Dual (mêmes items,
  // juste groupés) est déjà entièrement couvert par la grille d'items ci-dessous. La rotation
  // suivante rejoint la MÊME rangée, en carte illustrée (demandé) plutôt qu'un bandeau à part.
  const packs = (cur.packs || []).filter((p) => p.packKey !== 'dual');
  const packsHTML = `<div class="pr-packs">${packs.map((p) => prPackHTML(p, frameMap)).join('')}${prNextCardHTML(data.next, frameMap)}</div>`;

  // Format carte Arsenal Items (demandé), grille `.cards` réutilisée telle quelle.
  const itemsHTML = (cur.items || []).length
    ? `<div class="pr-section"><h3 class="pr-section-h">Weapons &amp; cosmetics included</h3><div class="cards pr-icards">${cur.items.map(prItemCardHTML).join('')}</div></div>`
    : '';

  const sortOpts = RL_SORTS.map(([v, l]) => `<option value="${v}"${v === sort ? ' selected' : ''}>${l}</option>`).join('');
  const relicsHTML = relics.length
    ? `<div class="pr-section pr-board">
        <div class="pr-section-headrow">
          <h3 class="pr-section-h">The 6 vault relics</h3>
          <label class="rl-sortlbl pr-sortlbl">Rank by <select class="rl-sort" id="prSort">${sortOpts}</select></label>
        </div>
        <ol class="rl-board pr-relics">${relics.map((r, i) => prRelicRowHTML(r, i)).join('')}</ol>
      </div>`
    : '<div class="pr-section pr-board"><p class="empty">Relic list unavailable for this pairing — the wiki hasn’t logged it (yet).</p></div>';

  wrap.innerHTML = statbar + hero + packsHTML + itemsHTML + relicsHTML;
  // Repli honnête si l'image devinée pour un item « other » (cf. guessOtherImage, non couvert
  // par le catalogue) n'existe finalement pas sur le CDN/wiki — même fallback texte que l'absence
  // d'image dès le rendu (prItemCardHTML), jamais une icône cassée visible (bug réel corrigé
  // 2026-09-05 : « Ictus Prime Sent Accessories » 404 restait affiché en image brisée).
  $$('.pr-icard .card-img img', wrap).forEach((im) => {
    im.addEventListener('error', () => {
      const card = im.closest('.pr-icard');
      im.parentElement.innerHTML = `<span class="img-fb">${esc(initials(card?.querySelector('.card-name')?.textContent || ''))}</span>`;
    }, { once: true });
  });
  wireResurgence(wrap);
  startResurgenceCountdown();
}

// Retrouve l'item d'origine dans `resurgenceData` (pour muter son `owned` en place après un PUT
// réussi) — un « other » (ship deco/bundle) n'a pas d'id catalogue, retrouvé par `key` à la place
// (scopé par kind pour ne jamais confondre l'id d'un `item` avec celui d'un `cosmetic` — 2 tables
// distinctes, même espace d'id possible par coïncidence).
function prFindItem(idOrKey, kind, query) {
  const items = (resurgenceData.current && resurgenceData.current.items) || [];
  if (kind === 'other') return items.find((x) => x.kind === 'other' && x.key === idOrKey);
  // Pas d'id pour un bundle (plusieurs pièces) : retrouvé par le même préfixe que celui posé
  // en `data-query` au montage de la carte (cf. prItemCardHTML).
  if (kind === 'cosmetic_set') return items.find((x) => x.kind === 'cosmetic_set' && x.name.replace(/ Armor Set$/, '') === query);
  return items.find((x) => x.id === idOrKey && (kind === 'cosmetic' ? x.kind === 'cosmetic' : x.kind !== 'cosmetic'));
}

function wireResurgence(wrap) {
  if (resWired) return;
  resWired = true;

  wrap.addEventListener('click', (e) => {
    const head = e.target.closest('.pr-relics .rl-head');
    if (head) {
      const row = head.closest('.rl-row');
      const detail = row.querySelector('.rl-detail');
      const open = row.classList.toggle('open');
      head.setAttribute('aria-expanded', open);
      if (open) {
        if (!detail.dataset.built) {
          const r = ((resurgenceData.current && resurgenceData.current.relics) || []).find((x) => x.name === row.dataset.name);
          if (r) { detail.innerHTML = prRelicDetailHTML(r); detail.dataset.built = '1'; }
        }
        detail.hidden = false;
      } else { detail.hidden = true; }
      return;
    }
    // La coche Owned a son propre bouton ; ne pas la laisser ouvrir la fiche par-dessus.
    if (e.target.closest('.pr-icard .card-own')) return;
    const card = e.target.closest('.pr-icard');
    if (!card) return;
    const kind = card.dataset.kind;
    if (kind === 'cosmetic_set') {
      // Pas d'id unique (plusieurs pièces) : sa page se trouve par recherche sur leur préfixe
      // partagé (cf. cosmetics.mjs focusCosmeticQuery — même mécanisme que focusCosmetic, texte
      // libre au lieu d'un nom exact).
      if (card.dataset.query) document.dispatchEvent(new CustomEvent('pr:openCosmetic', { detail: { query: card.dataset.query } }));
    } else if (card.dataset.id) {
      const id = +card.dataset.id;
      document.dispatchEvent(new CustomEvent(kind === 'cosmetic' ? 'pr:openCosmetic' : 'pr:openItem', { detail: { id } }));
    }
  });

  wrap.addEventListener('change', (e) => {
    if (e.target.id === 'prSort') { prSet('sort', e.target.value); renderResurgence(resurgenceData); return; }
    const cb = e.target.closest('.pr-icard .card-own input');
    if (!cb) return;
    const card = cb.closest('.pr-icard');
    const kind = card.dataset.kind;
    const owned = cb.checked;
    // 4 tables selon le kind : frame/arme → user_item, cosmétique → user_cosmetic, « cosmetic_set »
    // (bundle résolu vers ses vraies pièces, cf. resolveArmorSetPieces) → user_cosmetic EN BULK
    // sur chaque pièce, « other » (rien de catalogué) → user_resurgence_item par clé texte.
    if (kind === 'cosmetic_set') {
      const ids = (card.dataset.pieces || '').split(',').filter(Boolean).map(Number);
      Promise.all(ids.map((id) => api(`/api/cosmetics/${id}`, { method: 'PUT', body: { owned } }))).then(() => {
        const it = prFindItem(null, 'cosmetic_set', card.dataset.query);
        if (it) { it.owned = owned; it.ownedCount = owned ? ids.length : 0; }
        card.classList.toggle('owned', owned);
        const label = prOwnLabel({ kind: 'cosmetic_set', owned, ownedCount: owned ? ids.length : 0, pieceIds: ids });
        const lbl = card.querySelector('.card-own'); if (lbl) lbl.title = label;
        const em = card.querySelector('.card-own-lbl'); if (em) em.textContent = label;
      }).catch((err) => {
        cb.checked = !owned;
        toast(err.message);
      });
      return;
    }
    const idOrKey = kind === 'other' ? card.dataset.key : +card.dataset.id;
    const endpoint = kind === 'other' ? `/api/resurgence/item/${encodeURIComponent(idOrKey)}`
      : kind === 'cosmetic' ? `/api/cosmetics/${idOrKey}` : `/api/items/${idOrKey}/ownership`;
    api(endpoint, { method: 'PUT', body: { owned } }).then(() => {
      const it = prFindItem(idOrKey, kind);
      if (it) it.owned = owned;
      card.classList.toggle('owned', owned);
      const label = card.querySelector('.card-own'); if (label) label.title = owned ? 'Owned' : 'Not owned';
      const lbl = card.querySelector('.card-own-lbl'); if (lbl) lbl.textContent = owned ? 'Owned' : 'Not owned';
    }).catch((err) => {
      cb.checked = !owned; // le serveur a refusé (ex. configs existantes pour cet item) : on rétablit
      toast(err.message);
    });
  });
}

// Un seul ticker pour les 3 comptes à rebours possibles (fin de rotation, révélation/début de
// la suivante). Une échéance atteinte → recharge (nouvelle rotation ou reveal fraîchement passé).
function startResurgenceCountdown() {
  stopResurgenceTimer();
  const tick = () => {
    const timers = $$('#resurgenceContainer .pr-cd[data-expiry]');
    if (!timers.length) { stopResurgenceTimer(); return; }
    let expired = false;
    for (const node of timers) {
      const exp = +node.dataset.expiry;
      if (!exp) { node.textContent = '—'; continue; }
      const s = Math.floor((exp - Date.now()) / 1000);
      if (s <= 0) { node.textContent = 'now'; expired = true; continue; }
      node.textContent = fmtCountdown(s);
    }
    if (expired && !resReloadPending) {
      resReloadPending = true;
      setTimeout(async () => {
        resReloadPending = false;
        if (!$('#view-fissures').classList.contains('active')) return;
        try { renderResurgence(await api('/api/resurgence')); } catch { /* réessai au prochain tick */ }
      }, 4000);
    }
  };
  tick();
  resurgenceTimer = setInterval(tick, 1000);
}

export {
  loadAlerts, loadBounties, loadSyndicates, loadFissures, loadRelics, loadResurgence,
  stopAlertsTimer, stopBountyTimer, stopFissuresTimer, stopRelicsTimer, stopResurgenceTimer,
  loadBountyAlerts, startBountyAlertWatcher, startFissWatcher,
};
