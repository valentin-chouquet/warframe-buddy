// app.js — Warframe Buddy (point d'entrée ES module ; sous-systèmes dans public/js/).
import {
  $, $$, esc, debounce, api, setUnauthorizedHandler, toast, confirmDialog, IMG_BASE, arcaneImgSrc, WIKI_BASE, wikiUrl, WEAPON_TYPE_LABELS, MODULAR_KINDS, MODULAR_KIND_ORDER, state, initials, imgTile, renderStats, refreshStats, modCardHTML, showCardPeek, showArcanePeek, hideCardPeek,
  modDrain, polarityCost, auraBonus, POLARITY_ICON,
  // Tuile de rack + câblage de son peek : PARTAGÉS avec le rack Plexus du Railjack
  // (public/js/railjack.mjs, une feuille qui ne peut pas importer app.js) → ils vivent dans
  // core.mjs, qui n'importe rien : `label`/`family`/`stats` lui sont passés en DONNÉE.
  modTileHTML, wireCardArt, modTileCost,
  ensureTesseract, wireNewBadges,
} from './js/core.mjs';
// Import screenshot de build (2026-09-02, demandé) : parsing PUR (matching de nom) — orchestration
// Canvas/tesseract ci-dessous (glue navigateur, comme riven-ocr.mjs/rivens.mjs). Rang de mod/
// arcane : plus lu au pixel (retiré 2026-09-02, demandé « ne cherche pas à lire le niveau des mods
// et arcanes, mets-les au max, éditable avant confirmation ») — la mesure par comptage de pics de
// luminosité restait imprécise sur certaines captures malgré plusieurs passes de calibration au
// pixel réel (cf. docs/build-creator.md, plafond de fiabilité documenté). Helminth (hash perceptuel
// des 4 positions d'aptitude) : retiré du même coup (2026-09-02, demandé « enlève l'helminth pour
// le moment, c'est pas au point ») — jamais stabilisé sur compte réel avec un vrai pool d'aptitudes
// possédées, cf. docs/build-creator.md. `dHash72`/`bestHashMatch`/`helmRowRegionFromAnchor`/
// `helmSegmentRect`/`findHelmAnchorBbox` restent exportés par build-import.mjs (testés) même si
// plus consommés ICI — un futur retour du Helminth n'aurait qu'à les réimporter.
import {
  matchWordsToCandidates, flattenWordTokens,
  parseItemHeader,
  MOD_ROW_PITCH_FRACTION, ARC_ROW_PITCH_FRACTION, computeRowPitch, sortMatchesReadingOrder,
} from './js/build-import.mjs';
import { loadHelminth, helmAbilityHTML } from './js/helminth.mjs';
import { loadTasks, taskCounts, startTaskAlertWatcher } from './js/tasks.mjs';
import { loadRailjack, rjShipMarkup, rjRenderSummary, rjArmLabel, RJ_NODES, RJ_ROMAN } from './js/railjack.mjs';
import { buildStatsPanelHTML, targetRatio, statusAmp, targetStatusBadges, FACTION_DEFAULT_LAYER,
  computeFrameStats, computeWeaponStats, parseModEffects, sumEffects, emptyEffects, effIsEmpty, abilityStatuses, modStatuses, gatedMods,
  weaponStatusBuffs, modWeaponBuffs,
  modEffectText, modHasConditionals, detectAbilityGateTrigger, parseCompanionSiphon, parseFrameStatSiphon, parseIncarnonPerkEffect } from './js/buildstats.mjs';
import { parseHash, formatRoute, ROUTE_TABS } from './js/router.mjs';
import { focusStatsPanelHTML } from './js/tektolyst-stats.mjs';
import { modFamily } from './js/mod-family.mjs';
import { mountStatusCodex } from './js/status-codex.mjs';
// Riven équipé dans le rack (2026-08-31, demandé) : rivenModText génère son texte d'effet
// (consommé par modEffectText/parseModEffects ci-dessus, comme un vrai mod) ; rivenUnmodeledStats
// liste ses stats qu'aucune formule du readout n'absorbe (→ section « Riven — other stats »).
import { rivenModText, rivenUnmodeledStats, rivenDisplayStats, RIVEN_MAX_RANK } from './js/riven-grade.mjs';

// Chargement paresseux des onglets « feuilles » : ces modules ne sont utilisés QUE lorsqu'on
// ouvre leur onglet (aucune référence synchrone ailleurs), donc on les sort du bundle de boot
// (~80 Ko cumulés). L'import dynamique est mis en cache (le module ne se re-fetch pas). worldstate
// expose des stop-timers appelés à CHAQUE changement d'onglet : on ne les invoque que si le module
// a déjà été chargé (sinon il n'y a par définition aucun timer à arrêter).
// Écrans tactiles : pas de vrai survol → le premier tap sur une tuile déclenche quand même
// `mouseenter` (évènement souris synthétique standard sur mobile), ouvrant le peek de carte AU
// LIEU du bouton de polarité visé (trop petit pour un doigt, cf. wireCardArt/openPolarityPicker).
// On coupe le peek au survol sur ces appareils : le tap va alors directement au vrai bouton en
// dessous, sans "zoom" fantôme à écarter d'abord.
const HAS_HOVER = matchMedia('(hover: hover)').matches;
const _lazyAcq = () => import('./js/acquisition.mjs');
const _lazyCosmetics = () => import('./js/cosmetics.mjs');
const _lazyGlyphs = () => import('./js/glyphs.mjs');
const _lazyMods = () => import('./js/mods.mjs');
const _lazyArcanes = () => import('./js/arcanes.mjs');
const _lazyAdmin = () => import('./js/admin.mjs');
const _lazyGoals = () => import('./js/goals.mjs');
const _lazyRivens = () => import('./js/rivens.mjs');
const _lazyLiches = () => import('./js/liches.mjs');
let _dvMod = null;
const _lazyDuviri = () => (_dvMod ||= import('./js/duviri.mjs'));
function stopDuviriTimer() { if (_dvMod) _dvMod.then((m) => m.stopDuviriTimer()); }
let _wsMod = null;
const _lazyWs = () => (_wsMod ||= import('./js/worldstate.mjs'));
function stopAlertsTimer() { if (_wsMod) _wsMod.then((m) => m.stopAlertsTimer()); }
function stopBountyTimer() { if (_wsMod) _wsMod.then((m) => m.stopBountyTimer()); }
function stopFissuresTimer() { if (_wsMod) _wsMod.then((m) => m.stopFissuresTimer()); }
function stopRelicsTimer() { if (_wsMod) _wsMod.then((m) => m.stopRelicsTimer()); }
function stopResurgenceTimer() { if (_wsMod) _wsMod.then((m) => m.stopResurgenceTimer()); }
// Sous-onglets Fissures | Relics | Resurgence (un seul onglet, trois panneaux). Chaque panneau
// charge ses propres données paresseusement ; la sous-nav ne fait que les montrer.
function activateFiSub(sub, save = true) {
  $$('#fiSubNav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('#view-fissures .fi-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  if (sub === 'relics') { stopFissuresTimer(); stopResurgenceTimer(); _lazyWs().then((m) => m.loadRelics()); }
  else if (sub === 'resurgence') { stopFissuresTimer(); stopRelicsTimer(); _lazyWs().then((m) => m.loadResurgence()); }
  else { stopRelicsTimer(); stopResurgenceTimer(); _lazyWs().then((m) => m.loadFissures()); }
  if (save) localStorage.setItem('fiSub', sub);
  if (!navSuppressed) go({ sub, modal: null });
}

// Sous-onglets Acquisition : Codex (recherche read-only d'origine) | Cosmetics (2026-08-29,
// demandé) | Glyphs & Honoria (2026-08-31, demandé). Même patron que Fissures/Relics — un pane
// par sous-onglet, chargement paresseux.
function activateAcSub(sub, save = true) {
  $$('#acSubNav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('#view-acquisition .ac-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  if (sub === 'cosmetics') _lazyCosmetics().then((m) => m.loadCosmetics());
  else if (sub === 'glyphs') _lazyGlyphs().then((m) => m.loadGlyphs());
  else _lazyAcq().then((m) => m.loadAcquisition());
  if (save) localStorage.setItem('acSub', sub);
  if (!navSuppressed) go({ sub, modal: null });
}
$('#acSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  activateAcSub(b.dataset.sub);
});

// Sous-onglets Alerts (2026-08-28, « système de tabs équivalent [à l'Arsenal] », ex-page unique +
// jump-nav sticky ; 2026-08-29, demandé « fusionner Open World/Arbitration/Bounties dans Alert » —
// 3 sous-onglets → 2, Bounties rejoint Cycles dans UN même pane `data-sub="cycles"`, Circuit&Void
// Trader reste à part car nature différente, items/mods plutôt qu'un cycle qui tourne) : Cycles
// (OW+Arbitration+Bounties) et Circuit partagent SEULEMENT 2 requêtes au total (Cycles+Circuit
// viennent tous deux de `loadAlerts()`, Bounties de `loadBounties()`) — lancées UNE fois à l'entrée
// sur l'onglet (cf. activateTab), PAS ICI : contrairement à `activateFiSub` (Fissures/Relics = 2
// jeux de données distincts), basculer entre Cycles/Circuit ne change AUCUNE donnée à recharger,
// `activateAlSub` ne fait que montrer/masquer un panneau déjà rempli (patron Railjack Ship|Plexus,
// un fetch partagé — mais SANS son unique appel `loadRailjack()` ici, `loadAlerts`/`loadBounties`
// n'ont pas son garde-fou anti-refetch, un appel à chaque clic coûterait une requête réseau pour rien).
function activateAlSub(sub, save = true) {
  $$('#alSubNav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('#view-alerts .al-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  // Bounty Alerts (2026-09-13) : SEUL sous-onglet avec ses propres données (la liste de règles de
  // l'utilisateur) — Cycles/Circuit partagent déjà loadAlerts()/loadBounties() (appelés une fois à
  // l'entrée sur l'onglet, cf. activateTab), rien de plus à charger pour eux ici.
  if (sub === 'bounty-alerts') _lazyWs().then((m) => m.loadBountyAlerts());
  if (save) localStorage.setItem('alSub', sub);
  if (!navSuppressed) go({ sub, modal: null });
}
$('#alSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  activateAlSub(b.dataset.sub);
});

// Sous-nav Rivens (My Rivens | Dispositions) : vit DANS le pane Mods (#modsRivenPane), montrée à
// la place de la grille de mods quand la tuile « Riven » du rail est sélectionnée (cf. écouteur
// 'mods:railcat' plus bas). Pas de route dédiée (comme le filtre de catégorie Mods lui-même) :
// l'état My Rivens/Dispositions reste en localStorage seul.
function activateRvSub(sub, save = true) {
  $$('#rvSubNav button[data-sub]').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('#modsRivenPane .rv-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  // Recherche par nom d'arme : n'a de sens que sur My Rivens (Dispositions a sa propre recherche+tri,
  // `#rvDispControls` — même ligne de tabs, alignée à droite comme `#rvSearch`, cf. index.html).
  $('#rvSearch').hidden = sub !== 'collection';
  $('#rvMultiToggle').hidden = sub !== 'collection';
  $('#rvDispControls').hidden = sub !== 'dispositions';
  if (sub === 'dispositions') _lazyRivens().then((m) => m.loadDispositions());
  else _lazyRivens().then((m) => m.loadRivens());
  if (save) localStorage.setItem('rvSub', sub);
}
// `[data-sub]` : `#rvDispControls` (recherche+tri Dispositions, 2026-09-01) loge maintenant DANS
// `#rvSubNav`, sur la même ligne que les tabs — son select auto-enrobé (`enhanceSelect`, core.mjs)
// est fait de VRAIS <button> (`.csel-btn` + options du panneau), qui matchaient `closest('button')`
// et rebondissaient dans `activateRvSub(undefined)` (bug réel : cliquer le tri fermait tout — aucun
// bouton `[data-sub]`, donc plus aucun `.on`/`.active` ne matchait, pane et tabs désactivés d'un
// coup). Restreint aux boutons de tab RÉELS (`[data-sub]` posé uniquement sur My Rivens/Dispositions).
$('#rvSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-sub]'); if (!b) return;
  activateRvSub(b.dataset.sub);
});

// Mods rail : la tuile « Riven » (ajoutée par mods.mjs, une feuille qui ne peut pas importer une
// autre feuille — cf. CLAUDE.md) bascule le pane Mods entre grille de mods et collection de rivens.
// mods.mjs dispatche l'événement à CHAQUE clic sur le rail (y compris un clic sur une catégorie de
// mod normale, pour fermer la vue riven si elle était ouverte) ; app.js possède la visibilité des
// deux zones ET le montage paresseux de rivens.mjs (patron acq:open).
document.addEventListener('mods:railcat', (e) => {
  const isRiven = e.detail?.cat === 'riven';
  $('#modsStat').hidden = isRiven;
  $('#modsFilters').hidden = isRiven;
  $('#modsGrid').hidden = isRiven;
  if (isRiven) $('#modsEmpty').hidden = true;
  $('#modsRivenPane').hidden = !isRiven;
  if (isRiven) activateRvSub(localStorage.getItem('rvSub') || 'collection', false);
});

// api() délègue la gestion du 401 à ce handler (cf. core.mjs setUnauthorizedHandler).
setUnauthorizedHandler(showAuth);

// ============ AUTH ============
let authMode = 'login';
let claiming = false; // écran d'auth ouvert DEPUIS une session invité (créer un compte = « claim »)
let turnstileSiteKey = '';       // clé publique servie par /api/config (vide = anti-bot off)
let turnstileToken = '';         // jeton résolu par le widget, envoyé à l'inscription
let turnstileWidgetId = null;
let turnstileScriptLoading = null;

function showAuth() { $('#app').hidden = true; $('#auth').hidden = false; }
function showApp() {
  $('#auth').hidden = true; $('#app').hidden = false;
  const topbar = document.querySelector('.topbar');
  const syncTopbarH = () => document.documentElement.style.setProperty('--topbar-h', topbar.offsetHeight + 'px');
  syncTopbarH();
  new ResizeObserver(syncTopbarH).observe(topbar);

  new ResizeObserver(syncSubnavH).observe(document.querySelector('main'));
  // `.modx-rail` (Mods/Arcanes) passe sticky (2026-08-29, demandé « tous les éléments de filtre
  // passent en sticky ») → `.filters` doit décaler son propre seuil sticky de la hauteur du rail
  // ACTUELLEMENT affiché. Un ResizeObserver PAR rail (pas juste `main`) : le rail est vide dans le
  // HTML statique et se peuple après le fetch (`loadMods`/`loadArcanes`, asynchrone) — `main` seul
  // ne capte que le redimensionnement de fenêtre, pas l'injection de contenu qui fait passer le
  // rail de 0 à sa hauteur réelle une fois les données arrivées.
  const railObs = new ResizeObserver(syncRailH);
  ['#modsRail', '#arcRail'].forEach((sel) => { const r = document.querySelector(sel); if (r) railObs.observe(r); });
  // `.deck-after` (espace+divider APRÈS `#deck`, cf. sa doc CSS) doit décaler son seuil sticky de
  // la hauteur RÉELLE de `#deck` — variable (modules de filtre repliables, puces « Active »,
  // wrap au redimensionnement). `#deck` est déjà dans le HTML statique (pas de fetch à attendre
  // comme pour le rail) : un seul ResizeObserver dessus suffit, il se redéclenche à chaque
  // changement de hauteur quelle qu'en soit la cause.
  const deckEl = document.querySelector('#deck');
  if (deckEl) new ResizeObserver(() => {
    document.documentElement.style.setProperty('--deck-h', deckEl.offsetHeight + 'px');
  }).observe(deckEl);
}
// Hauteur du sous-menu visible (Arsenal/Tasks/Alerts) → offset sticky pour ce qui suit (.filters).
// Mesuré à chaque activation d'onglet plutôt que via ResizeObserver seul sur `.subnav` : au boot,
// si l'onglet sauvegardé a déjà un sous-menu actif, l'observer livre sa 1ère mesure trop tôt
// (0px, avant que la classe `.view.active` prenne effet) et ne se redéclenche plus ensuite.
function syncSubnavH() {
  const nav = document.querySelector('.view.active .subnav');
  document.documentElement.style.setProperty('--subnav-h', (nav ? nav.offsetHeight : 0) + 'px');
  syncRailH();
}
// Hauteur du rail de catégories STICKY actuellement affiché (Mods #modsRail / Arcanes #arcRail —
// un seul visible à la fois, l'autre est dans un `.ar-pane{display:none}` donc 0). Ignore un
// rapport à 0 (pane qu'on vient de quitter, ou rail pas encore peuplé au 1ᵉʳ chargement) : GARDE
// la dernière hauteur réelle connue plutôt que de faire clignoter `.filters` à un mauvais offset
// le temps qu'un fetch termine — se corrige de toute façon dès que le rail visible se peuple.
function syncRailH() {
  const rail = document.querySelector('.ar-pane.active .modx-rail');
  if (!rail) return;
  const h = rail.offsetHeight;
  if (h <= 0) return;
  const mb = parseFloat(getComputedStyle(rail).marginBottom) || 0;
  document.documentElement.style.setProperty('--rail-h', (h + mb) + 'px');
}
function authError(msg) { const e = $('#authErr'); if (!msg) { e.hidden = true; return; } e.textContent = msg; e.hidden = false; }

// --- Anti-bot Cloudflare Turnstile ---
// Script chargé à la demande, et UNIQUEMENT si une clé est configurée → en l'absence d'anti-bot
// la CSP reste 100 % same-origin (aucune ressource tierce). Une seule injection (mémoïsée).
function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve();
  if (turnstileScriptLoading) return turnstileScriptLoading;
  turnstileScriptLoading = new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true; s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => resolve();
    document.head.appendChild(s);
  });
  return turnstileScriptLoading;
}
async function renderTurnstile() {
  if (!turnstileSiteKey) return;
  await loadTurnstileScript();
  if (!window.turnstile) return;
  if (turnstileWidgetId !== null) { try { window.turnstile.reset(turnstileWidgetId); } catch {} turnstileToken = ''; return; }
  turnstileWidgetId = window.turnstile.render($('#turnstileBox'), {
    sitekey: turnstileSiteKey,
    theme: 'dark',
    callback: (t) => { turnstileToken = t; },
    'expired-callback': () => { turnstileToken = ''; },
    'error-callback': () => { turnstileToken = ''; },
  });
}
function resetTurnstile() {
  turnstileToken = '';
  if (turnstileWidgetId !== null && window.turnstile) { try { window.turnstile.reset(turnstileWidgetId); } catch {} }
}
// Le widget n'est affiché qu'en mode « Create account » (l'anti-bot vise la création).
function applyTurnstileVisibility() {
  const show = !!turnstileSiteKey && authMode === 'register';
  $('#turnstileBox').hidden = !show;
  if (show) renderTurnstile();
}

$$('.auth-tab').forEach((b) => b.addEventListener('click', () => {
  authMode = b.dataset.mode;
  $$('.auth-tab').forEach((x) => x.classList.toggle('active', x === b));
  $('#authSubmit').textContent = authMode === 'login' ? 'Log in' : 'Create my account';
  $('#authPass').autocomplete = authMode === 'login' ? 'current-password' : 'new-password';
  authError('');
  // Note « progrès conservé » : valable au claim (créer un compte depuis un invité), PAS à la
  // connexion à un autre compte (elle bascule de compte, les données invité restent orphelines).
  const note = $('#authGuestNote');
  if (note) note.hidden = !(claiming && authMode === 'register');
  applyTurnstileVisibility();
}));

async function submitAuth() {
  authError('');
  const username = $('#authUser').value.trim();
  const password = $('#authPass').value;
  if (!username || !password) return authError('Please enter a username and password.');
  if (authMode === 'register' && turnstileSiteKey && !turnstileToken) return authError('Please complete the anti-bot check.');
  $('#authSubmit').disabled = true;
  try {
    // Créer un compte depuis une session invité = « claim » (attache identifiants au compte
    // courant, DONNÉES conservées). Sinon inscription/connexion classiques.
    const isClaim = authMode === 'register' && claiming && state.user && state.user.is_guest;
    const path = isClaim ? '/api/auth/claim'
      : authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
    const body = (authMode === 'register') ? { username, password, turnstileToken } : { username, password };
    const { user } = await api(path, { method: 'POST', body });
    $('#authPass').value = '';
    onLoggedIn(user);
  } catch (e) {
    authError(e.message);
    if (authMode === 'register') resetTurnstile(); // jeton à usage unique → nouveau défi
  }
  finally { $('#authSubmit').disabled = false; }
}
$('#authSubmit').addEventListener('click', submitAuth);
$('#authPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAuth(); });
$('#authUser').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#authPass').focus(); });

async function doLogout() {
  await api('/api/auth/logout', { method: 'POST' });
  location.reload();
}
$('#logoutBtn').addEventListener('click', doLogout);
// Doublon dans le tiroir mobile (2026-09-19, demandé « mettre le logout dans le menu burger ») :
// `#logoutBtn` (topbar) reste caché en CSS ≤900px — pas assez de place à côté du burger/logo une
// fois la barre d'onglets repliée en tiroir —, ce bouton-ci vit DANS `#tabs` et n'apparaît QUE là
// (CSS), même handler, même invisibilité pour un compte invité (`applyAccountChrome` gère les 2
// d'un coup, cf. plus bas).
$('#navLogoutBtn').addEventListener('click', doLogout);

// Invité : « Log in » (header + bandeau) ouvre l'écran de création de compte / connexion.
$('#saveProgressBtn')?.addEventListener('click', enterClaim);
$('#guestBannerLogin')?.addEventListener('click', enterClaim);
// Fermer le bandeau invité : mémorisé (le bouton « Log in » du header reste, lui, disponible).
$('#guestBannerX')?.addEventListener('click', () => {
  localStorage.setItem('wf_guest_banner_dismissed', '1');
  $('#guestBanner').hidden = true;
});
// « ← Continue as guest » : referme l'écran d'auth, la session invité est toujours active.
$('#authGuestBack')?.addEventListener('click', () => {
  claiming = false;
  $('#authGuestBack').hidden = true;
  $('#authGuestNote').hidden = true;
  $('#auth').classList.remove('from-guest');
  restoreAuthTag();
  showApp();
});

function onLoggedIn(user) {
  state.user = user;
  claiming = false;
  applyAccountChrome(user);
  renderProfileAvatar();
  // Onglet Admin réservé à l'administrateur : bouton nav retiré (2026-08-28, demandé « dans le
  // dropdown de profil ») mais gardé en DOM `.tab-hidden` + attribut `hidden` dynamique — c'est
  // toujours lui que lit `activateTab('admin')` (recherche `.tab[data-tab=admin]`, `btn.hidden`
  // bloque un non-admin même en forçant `#admin` dans l'URL). Le vrai point d'entrée visible est
  // désormais `#adminMenuBtn` dans le menu profil, montré/masqué en miroir.
  $('#adminTab').hidden = !user.isAdmin;
  $('#adminMenuBtn').hidden = !user.isAdmin;
  $('#guestLogin').style.display = 'none'; // session active : jamais le CTA invité, même si body.guest traînait
  showApp();
  // Active la vue cible AVANT le premier rendu (aucune vue n'est active par défaut dans le
  // HTML → pas de flash de Home avant d'arriver là où on va). L'URL fait foi ; sans URL, on
  // reprend l'onglet mémorisé. Repli Home si l'onglet est masqué/inconnu (Admin pour un non-admin).
  routeReady = true;
  // Migration : Syndicates est passé d'ex-sous-onglet d'Alerts à onglet principal. Un utilisateur
  // qui l'avait ouvert avait activeTab='alerts' + abSub='syndicates' → on le renvoie sur le nouvel
  // onglet et on purge la clé de sous-onglet devenue caduque.
  if (localStorage.getItem('abSub') === 'syndicates') {
    if (localStorage.getItem('activeTab') === 'alerts') localStorage.setItem('activeTab', 'syndicates');
  }
  localStorage.removeItem('abSub');
  // Migration : Rivens est passé d'onglet principal à sous-onglet de l'Arsenal (après Arcanes).
  if (localStorage.getItem('activeTab') === 'rivens') {
    localStorage.setItem('activeTab', 'arsenal');
    localStorage.setItem('arSub', 'rivens');
  }
  // Migration : Liches est passé d'onglet principal à sous-onglet de l'Arsenal (2026-08-28).
  if (localStorage.getItem('activeTab') === 'liches') {
    localStorage.setItem('activeTab', 'arsenal');
    localStorage.setItem('arSub', 'liches');
  }
  // Migration : Bounties a fusionné dans le sous-onglet Cycles d'Alerts (2026-08-29, demandé
  // « fusionner OW/Arbitration/Bounties dans Alert ») — 3 sous-onglets → 2 (Cycles&Bounties,
  // Circuit&Void Trader). `alSub='bounties'` devenu caduc, repli sur le nouveau sous-onglet fusionné.
  if (localStorage.getItem('alSub') === 'bounties') localStorage.setItem('alSub', 'cycles');
  const r = parseHash(location.hash);
  applyRoute(r && r.kind !== 'share' ? r : { kind: 'app', tab: localStorage.getItem('activeTab') || 'home', sub: null, modal: null });
  boot();
  refreshNewBadgeDots();
  // Veilles de badge de nav (2026-09-17, signalé « les badges ne s'affichent qu'au click ») :
  // `startBountyAlertWatcher`/`startFissWatcher`/`startTaskAlertWatcher` n'étaient déclenchées qu'à
  // la 1ʳᵉ visite de leur propre onglet — un badge est censé signaler SANS ouvrir la page (même
  // esprit que `.tab-dot`/refreshNewBadgeDots juste au-dessus), pas rester éteint tant qu'on n'a pas
  // cliqué dessus une fois. Démarrées ici, au boot, pour TOUT compte (invité compris) ; les 3 sont
  // idempotentes (un `setInterval` déjà posé n'est jamais recréé) donc revisiter l'onglet plus tard
  // ne fait que rafraîchir immédiatement, sans dupliquer la veille de fond.
  startTaskAlertWatcher();
  _lazyWs().then((m) => { m.startBountyAlertWatcher(); m.startFissWatcher(); });
}

// Adapte l'en-tête au type de compte. Invité : bouton « Save progress » (créer un compte),
// pas de « Log out » (se déconnecter d'un invité = abandonner ses données sans retour), pas
// de bascule profil public (pas de pseudo choisi). Compte réel : l'inverse.
function applyAccountChrome(user) {
  const isGuest = !!(user && user.is_guest);
  document.body.classList.toggle('is-guest', isGuest);
  const save = $('#saveProgressBtn'), logout = $('#logoutBtn'), navLogout = $('#navLogoutBtn'), pubToggle = $('#profilePublicRow');
  if (save) save.hidden = !isGuest;
  if (logout) logout.hidden = isGuest;
  if (navLogout) navLogout.hidden = isGuest;
  if (pubToggle) pubToggle.hidden = isGuest;
  // Bandeau invité (masquable, mémorisé). Un vrai compte ne le voit jamais.
  const banner = $('#guestBanner');
  if (banner) banner.hidden = !(isGuest && localStorage.getItem('wf_guest_banner_dismissed') !== '1');
}

// Invité → ouvre l'écran d'auth en mode « créer un compte » (= claim). On garde la session
// invité active DERRIÈRE : « Continue as guest » y ramène sans rien perdre.
const DEFAULT_AUTH_TAG = 'Track your WARFRAME progression. Log in to find your arsenal.';
function restoreAuthTag() { const t = $('#authTag'); if (t) t.textContent = DEFAULT_AUTH_TAG; }
function enterClaim() {
  claiming = true;
  closeProfileMenu();
  authMode = 'register';
  $$('.auth-tab').forEach((x) => x.classList.toggle('active', x.dataset.mode === 'register'));
  $('#authSubmit').textContent = 'Create my account';
  $('#authPass').autocomplete = 'new-password';
  authError('');
  const tag = $('#authTag'); if (tag) tag.textContent = 'Create an account to keep your progress across devices.';
  $('#authGuestNote').hidden = false;   // « your current progress will be kept »
  $('#authGuestBack').hidden = false;   // ← Continue as guest
  $('#auth').classList.add('from-guest');
  showAuth();
  applyTurnstileVisibility();
  $('#authUser').focus();
}

// ============ BUILD PARTAGÉ (public, read-only) ============
// #build=<token> → vue autonome, accessible SANS session. Court-circuite l'auth : on n'affiche
// ni l'app ni l'écran de connexion, juste le build transmis. Réutilise le rendu read-only
// (publicBuildConfig) des dossiers Tenno publics.
async function renderSharedBuild(token) {
  const view = $('#shareView'); view.hidden = false;
  $('#auth').hidden = true; $('#app').hidden = true;
  const body = $('#shareBody');
  let data;
  try { data = await api(`/api/share/${encodeURIComponent(token)}`); }
  catch { body.innerHTML = '<p class="empty">This shared build no longer exists or the link was revoked.</p>'; return; }
  const it = data.item;
  $('#shareImg').replaceWith(Object.assign(imgTile(it, 'modal-img'), { id: 'shareImg' }));
  $('#shareTitle').innerHTML = `${esc(it.name)}${it.is_prime ? ' <span class="badge-prime">Prime</span>' : ''}`;
  $('#shareMeta').textContent = `${it.category}${it.type ? ' · ' + it.type : ''}${it.mastery_req ? ' · MR' + it.mastery_req : ''}`;
  // « Shared by X » → lien vers le dossier public de l'auteur, SI son profil est public
  // (sinon /api/players/:u répondrait 403 au visiteur anonyme : on laisse un texte simple).
  const ownerEl = $('#shareOwner');
  ownerEl.textContent = '';
  if (data.owner && data.ownerPublic) {
    const a = document.createElement('a');
    a.className = 'shareview-ownerlink';
    a.href = `/#players/${encodeURIComponent(data.owner)}`;
    a.textContent = data.owner;
    a.title = `View ${data.owner}'s arsenal`;
    ownerEl.append('Shared by ', a);
  } else if (data.owner) ownerEl.textContent = `Shared by ${data.owner}`;
  const isWf = it.slot === 'Warframe';
  const isMelee = it.category === 'Melee';
  const list = it.configs?.list || [];
  const kuvaBonus = it.kuva_bonus_element ? { type: it.kuva_bonus_element, pct: it.kuva_bonus_pct || 0 } : null;
  body.innerHTML = list.length ? list.map((c) => publicBuildConfig(c, isWf, baseStatsOf(it, c.alt_form), isMelee, kuvaBonus, abilitiesOf(it, c.alt_form), publicNativePolFn(it, c.alt_form), it.is_incarnon ? it.incarnon_perks : null)).join('') : '<p class="empty">No build on record.</p>';
  wireCapGauges(body);
  wireCardArt(body);
  wireBuildStats(body);
  $$('.shard-socket', body).forEach(paintCrystal); // arc rail read-only (cf. renderPublicConfigTabs)
  // Bouton « Open Warframe Buddy → » = invite l'invité ANONYME à entrer dans l'app. Inutile si le
  // visiteur a déjà une session (il est déjà dans le site) → masqué (CSSOM, pas de style inline HTML).
  const openBtn = $('#shareOpenApp');
  if (openBtn) { try { const { user } = await api('/api/auth/me'); openBtn.style.display = user ? 'none' : ''; } catch { openBtn.style.display = ''; } }
}

// ============ DÉMARRAGE ============
async function start() {
  // Lien de build partagé : prioritaire sur l'auth (vue publique autonome).
  const r0 = parseHash(location.hash);
  if (r0 && r0.kind === 'share') { renderSharedBuild(r0.token); return; }
  try {
    const { user } = await api('/api/auth/me');
    if (user) { onLoggedIn(user); return; }
  } catch {}
  // Pas de session. Un dossier de joueur NOMMÉ (#players/<pseudo>) reste consultable en invité
  // (même logique que le build partagé) — l'annuaire nu #players, lui, exige de se connecter.
  if (r0 && r0.kind === 'players' && r0.username) { startGuestProfile(r0.username); return; }
  // Clé publique Turnstile (anti-bot), utile si l'invité choisit ensuite de créer un compte.
  try { turnstileSiteKey = (await api('/api/config')).turnstileSiteKey || ''; } catch {}
  // Aucune inscription requise : on ouvre un compte INVITÉ silencieux (patron Figma/Notion). Les
  // données persistent via le cookie de session longue durée (« sauvegarde du navigateur »).
  // L'utilisateur pourra à tout moment « claimer » un vrai compte (menu profil) sans rien perdre.
  try {
    const { user } = await api('/api/auth/guest', { method: 'POST' });
    if (user) { onLoggedIn(user); return; }
  } catch {}
  // Repli si la création d'invité échoue (rate-limit, serveur) : écran d'auth classique.
  showAuth();
  applyTurnstileVisibility();
}

// Consultation d'un dossier public SANS session. On réutilise le shell de l'app (mêmes vues,
// mêmes rendus read-only que pour un utilisateur connecté) mais en mode « invité » : onglets,
// menu profil et retour vers l'annuaire masqués (CSS `body.guest`), et surtout PAS de `boot()`
// (qui chargerait le catalogue via des routes authentifiées).
function startGuestProfile(username) {
  guest = true;
  document.body.classList.add('guest');
  showApp();
  routeReady = true;
  applyPlayersRoute(username);
}

async function boot() {
  const meta = await api('/api/meta');
  state.mainlineMajor = meta.mainlineMajor;
  $('#footVersion').textContent = meta.latestVersion?.version ?? '—';
  $('#footUpdated').textContent = meta.enrichedAt ? `catalog updated ${new Date(meta.enrichedAt).toLocaleDateString('en-US')}` : 'catalog never enriched';
  renderStats(meta.stats);
  const vd = await api('/api/versions');
  state.lines = vd.lines;
  state.mainlineMajor = vd.mainlineMajor;
  await loadCatalog();
}

// ============ ROUTAGE (hash) ============
// L'URL reflète OÙ on est (onglet / sous-onglet / joueur / modale ouverte) pour que la page
// soit partageable, rechargeable (F5) et navigable au bouton Retour. Grammaire + parseur purs
// dans `js/router.mjs`. Ce qui relève de l'AFFICHAGE (filtres, tri, scroll) reste en localStorage.
//
// Trois drapeaux gouvernent le sens de circulation :
//   routing      → on applique l'URL au DOM ; les activateX() ne doivent PAS réécrire l'URL.
//   navSuppressed→ activateTab() pilote lui-même son sous-onglet : une seule entrée d'historique.
//   modalPushed  → la modale ouverte a poussé une entrée → la fermer = history.back() (Retour ferme).
let routeReady = false;
let routing = false;
let navSuppressed = false;
let modalPushed = false;
let guest = false; // session absente + dossier public ouvert : shell réduit, pas de boot()

const SUBNAV = { arsenal: '#arSubNav', railjack: '#rjSubNav', tasks: '#tgSubNav', fissures: '#fiSubNav', alerts: '#alSubNav', acquisition: '#acSubNav' };
function currentSub(tab) {
  const nav = SUBNAV[tab]; if (!nav) return null;
  const b = $(`${nav} button.on`);
  return b ? b.dataset.sub : null;
}
// Modale ouverte, lue sur le DOM (source de vérité). `openModularId` null + modale visible = brouillon.
function currentModal() {
  if (!modal.hidden && state.openItemId) return { type: 'item', id: state.openItemId };
  if (!modModal.hidden) return { type: 'modular', id: state.openModularId || 'new' };
  return null;
}
function currentRoute() {
  if ($('#view-players').classList.contains('active'))
    return { kind: 'players', username: $('#playerProfile').hidden ? null : playerView.username };
  const tab = $('.tab.active')?.dataset.tab || 'home';
  return { kind: 'app', tab, sub: currentSub(tab), modal: currentModal() };
}

// Écrit l'URL. No-op pendant `applyRoute` (on lit l'URL, on ne l'écrit pas) et tant que l'app
// n'est pas affichée. `replace` = pas de nouvelle entrée d'historique (normalisation, refresh).
function navigate(route, replace = false) {
  if (!routeReady || routing) return;
  const h = formatRoute(route);
  if (h === location.hash) return;
  if (replace) history.replaceState(null, '', h); else history.pushState(null, '', h);
}
// Navigue en ne changeant qu'une partie de la route courante (ex. `go({ modal: null })`).
function go(patch, replace = false) { navigate({ ...currentRoute(), ...patch }, replace); }

// URL → DOM. Idempotent : rejouer la même route ne casse rien (Retour/Avant, F5, lien collé).
function applyRoute(r) {
  routing = true;
  let final = r;
  try {
    if (r.kind === 'players') { applyPlayersRoute(r.username); return; }
    // Onglet inconnu ou masqué (Admin pour un non-admin) → repli Home.
    const tab = activateTab(r.tab, true, r.sub) ? r.tab : (activateTab('home', true), 'home');
    const m = r.modal;
    // Une modale ouverte par l'URL n'a poussé aucune entrée : la fermer ne doit pas faire back().
    modalPushed = false;
    if (!m) { closeModalDom(); closeModularDom(); }
    else if (m.type === 'item') {
      closeModularDom();
      if (modal.hidden || state.openItemId !== m.id) openItem(m.id).catch((e) => routeModalFailed(r, e));
    } else {
      closeModalDom();
      const want = m.id === 'new' ? null : m.id;
      if (modModal.hidden || state.openModularId !== want) openModular(want).catch((e) => routeModalFailed(r, e));
    }
    final = { kind: 'app', tab, sub: currentSub(tab), modal: m };
  } finally {
    routing = false;
    // Normalise l'URL (sous-onglet inconnu, onglet masqué, `#` vide) SANS entrée d'historique.
    // On formate depuis `final`, pas depuis le DOM : les ouvertures de modale sont asynchrones,
    // le DOM ne porte pas encore la modale à cet instant.
    history.replaceState(null, '', formatRoute(final));
  }
}
// Une modale s'ouvre : elle pousse une entrée d'historique (Retour la ferme) — sauf si une
// modale était déjà ouverte (on remplace son entrée : A→B ne doit pas empiler deux Retours)
// ou si c'est l'URL qui l'ouvre (aucune entrée poussée → sa fermeture ne fera pas back()).
function routeModalOpened(m) {
  if (routing) { modalPushed = false; return; }
  const had = !!currentModal();
  go({ modal: m }, had);
  if (!had) modalPushed = true;
}
// Fermeture par l'utilisateur : on défait l'entrée poussée à l'ouverture plutôt que d'en
// empiler une nouvelle (sinon Retour rouvrirait la modale qu'on vient de fermer).
function routeModalClosed() {
  if (routing) return;
  if (modalPushed) { modalPushed = false; history.back(); }
  else go({ modal: null }, true);
}

// Une modale demandée par l'URL n'existe pas (id supprimé, lien périmé) → on nettoie l'URL
// plutôt que de laisser une adresse qui rejoue l'erreur à chaque rechargement.
function routeModalFailed(r, e) {
  state.openItemId = null; state.openModularId = null;
  toast(e?.message || 'This build no longer exists.');
  navigate({ ...r, modal: null }, true);
}

window.addEventListener('hashchange', () => {
  const r = parseHash(location.hash);
  // Vue de partage et app sont deux modes exclusifs tranchés au démarrage (`start()`) : l'une
  // court-circuite l'auth, l'autre l'exige. Coller un `#build=…` dans la barre d'adresse ne
  // recharge pas la page (même document) → on recharge nous-mêmes, dans les deux sens.
  if ((r && r.kind === 'share') || !$('#shareView').hidden) { location.reload(); return; }
  if (!routeReady) return;
  // Invité : seuls les dossiers nommés #players/<pseudo> sont accessibles ; toute autre
  // destination (annuaire, onglet, build partagé) exige une session → on recharge sur `/`,
  // ce qui aiguille vers l'écran de connexion (ou le dossier si le hash reste un joueur).
  if (guest) {
    if (r && r.kind === 'players' && r.username) applyPlayersRoute(r.username);
    // Toute autre destination exige une session → rechargement complet : `start()` réévalue et
    // aboutit à l'écran de connexion (un `location.href` vers le même chemin ne changerait que
    // le fragment sans recharger, donc sans réévaluer l'auth).
    else location.reload();
    return;
  }
  applyRoute(r || { kind: 'app', tab: 'home', sub: null, modal: null });
});

// ============ ONGLETS ============
// Active un onglet (DOM + chargement paresseux) et le mémorise pour le restaurer au
// prochain rechargement. Renvoie false si l'onglet est inconnu ou masqué (ex: Admin
// pour un non-admin), auquel cas l'appelant garde l'onglet courant.
// `sub` force le sous-onglet (route explicite) ; sinon on reprend le dernier utilisé.
function activateTab(tab, save = true, sub = null) {
  const btn = $(`.tab[data-tab="${tab}"]`);
  if (!btn || btn.hidden) return false;
  const subs = ROUTE_TABS[tab] || [];
  const want = subs.includes(sub) ? sub : null;
  $$('.tab').forEach((t) => t.classList.toggle('active', t === btn));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + tab));
  // Le sous-onglet est appliqué ici : on n'écrit l'URL qu'une fois, avec sa valeur finale.
  navSuppressed = true;
  try {
    if (tab === 'home') loadHome();
    if (tab === 'arsenal') activateArSub(want || localStorage.getItem('arSub') || 'items');
    if (tab === 'acquisition') activateAcSub(want || localStorage.getItem('acSub') || 'codex');
    if (tab === 'railjack') activateRjSub(want || localStorage.getItem('rjSub') || 'ship');
    if (tab === 'tasks') activateTgSub(want || localStorage.getItem('tgSub') || 'tasks');
    // Alerts = alertes + bounties fusionnées (deux fetches/tickers indépendants, un seul chargement
    // à l'entrée sur l'onglet — la sous-nav ci-dessous ne fait QUE choisir quel panneau montrer).
    if (tab === 'alerts') { activateAlSub(want || localStorage.getItem('alSub') || 'cycles'); _lazyWs().then((m) => { m.loadAlerts(); m.loadBounties(); m.startBountyAlertWatcher(); }); }
    if (tab === 'fissures') activateFiSub(want || localStorage.getItem('fiSub') || 'fissures');
    if (tab === 'duviri') _lazyDuviri().then((m) => m.loadDuviri());
    if (tab === 'syndicates') _lazyWs().then((m) => m.loadSyndicates());
    if (tab === 'admin') _lazyAdmin().then((m) => m.loadAdmin());
  } finally { navSuppressed = false; }
  // Les compteurs (alertes + bounties) ne tournent que tant qu'on est sur l'onglet Alerts.
  if (tab !== 'alerts') { stopAlertsTimer(); stopBountyTimer(); }
  if (tab !== 'fissures') { stopFissuresTimer(); stopRelicsTimer(); stopResurgenceTimer(); }
  // Le compte à rebours de la Spirale ne tourne que sur l'onglet Duviri.
  if (tab !== 'duviri') stopDuviriTimer();
  if (save) localStorage.setItem('activeTab', tab);
  syncSubnavH();
  // Changer d'onglet ferme la modale ouverte : elle appartient à l'onglet qu'on quitte.
  closeModalDom(); closeModularDom(); modalPushed = false;
  navigate({ kind: 'app', tab, sub: currentSub(tab), modal: null }, !save);
  return true;
}
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('.tab'); if (!b) return;
  activateTab(b.dataset.tab);
  closeNavDrawer(); // no-op au-dessus de 900px (le tiroir n'existe pas visuellement)
});

// ---- Tiroir de navigation mobile (2026-09-19, demandé « le main menu à passer en burger ») ----
// `.tabs` ne change JAMAIS de structure/JS entre desktop et mobile — seul le CSS (≤900px, cf.
// style.css) le transforme en tiroir positionné en absolu sous la topbar ; ce toggle ne fait que
// poser/retirer la classe qui le montre, même patron que `closeProfileMenu`/`profileMenu.hidden`.
const navToggle = $('#navToggle');
function closeNavDrawer() {
  $('#tabs').classList.remove('is-open');
  navToggle.setAttribute('aria-expanded', 'false');
}
navToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = !$('#tabs').classList.contains('is-open');
  $('#tabs').classList.toggle('is-open', willOpen);
  navToggle.setAttribute('aria-expanded', String(willOpen));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#tabs') && !e.target.closest('#navToggle')) closeNavDrawer();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeNavDrawer(); });

// Pastilles "New" de nav (2026-09-12, demandé « pastille rouge sur le menu-item/tab ayant une
// card avec le badge new ») : `GET /api/home/new-badges` (routes/home.mjs, lecture seule, EXISTS
// par domaine) → 5 pastilles `.tab-dot` (onglet Arsenal + sous-onglet Items ; onglet Acquisition +
// sous-onglets Cosmetics/Glyphs & Honoria). Recalculée au login ET à chaque `newbadges:cleared`
// (dispatché par wireNewBadges/openItem/openModular — une feuille ne peut pas appeler cette
// fonction directement, ni importer app.js). Debounce léger : un scroll rapide sur la grille Items
// peut flush plusieurs lots wireNewBadges de suite, une seule requête suffit à les couvrir tous.
let newBadgeDotsTimer = null;
async function refreshNewBadgeDots() {
  if (!state.user) return;
  let d;
  try { d = await api('/api/home/new-badges'); } catch { return; }
  const show = (id, on) => { const el = $(id); if (el) el.hidden = !on; };
  show('#itemsNewDot', d.items);
  show('#arsenalNewDot', d.items);
  show('#cosmeticsNewDot', d.cosmetics);
  show('#glyphsNewDot', d.glyphs);
  show('#acquisitionNewDot', d.cosmetics || d.glyphs);
}
document.addEventListener('newbadges:cleared', () => {
  clearTimeout(newBadgeDotsTimer);
  newBadgeDotsTimer = setTimeout(refreshNewBadgeDots, 500);
});

// Lien « View in Acquisition » depuis la lightbox de carte de mod (Mods, Baro, Syndicates…) :
// événement plutôt qu'un import direct (les feuilles n'importent jamais app.js ni une autre feuille).
document.addEventListener('acq:open', (e) => {
  const { kind, id } = e.detail || {};
  if (!id) return;
  activateTab('acquisition', true, 'codex'); // toujours le Codex, jamais Cosmetics
  _lazyAcq().then((m) => m.openAcqEntry(kind, +id));
});

// ---- Ponts pour le rack Plexus du Railjack (public/js/railjack.mjs, une FEUILLE qui ne peut
// pas importer app.js — cf. CLAUDE.md, même patron que `acq:open`). La feuille possède l'état
// (rjConfig) et dispatche ; app.js possède le modal de picker et les popovers de tuile, et les
// pilote via les callbacks portés dans `detail`. Ainsi le rack Plexus a EXACTEMENT le même
// picker en popup, le même clic-droit, le même chaînage et la même Forma que le build creator.
document.addEventListener('rj:pick', (e) => {
  const d = e.detail || {}; if (!d.options) return;
  // slot passé à modTileCost : 'aura' pour le bonus de capacité, sinon la clé du slot. Le titre
  // du modal et l'absence de coût (Battle/Tactical) sont fournis par la feuille.
  openModPicker('mod', d.costSlot || d.slotKey, d.current || null, d.options, d.commit, d.defaultPolarity || null, null,
    { label: d.label, freeCost: !!d.free });
});
document.addEventListener('rj:polarity', (e) => {
  const d = e.detail || {}; if (!d.anchor) return;
  openPolarityPicker(d.anchor, d.current || null, d.onPick, d.slotKey);
});
document.addEventListener('rj:rank', (e) => {
  const d = e.detail || {}; if (!d.anchor) return;
  openRankPicker(d.anchor, d.current || 0, d.maxRank || 5, d.onPick);
});

// Case arme cliquable dans le form riven (public/js/rivens.mjs, une FEUILLE) → ouvre la fiche
// objet #modal EMPILÉE par-dessus (cf. .rv-form-backdrop abaissé sous #modal en CSS + garde Échap
// côté rivens.mjs). Retour : closeModalDom() détecte le form riven encore ouvert dessous (même
// esprit que le retour vers l'éditeur de Loadout) et prévient la feuille pour qu'elle rafraîchisse
// son aperçu de build (l'utilisateur a pu changer des mods pendant qu'il regardait la fiche).
document.addEventListener('rv:openBuild', (e) => {
  const id = e.detail?.id; if (!id) return;
  openItem(+id);
});

// Cartes d'item de la Prime Resurgence (public/js/worldstate.mjs, une FEUILLE) → même patron
// événement que rv:openBuild : une frame/arme résolue au catalogue ouvre sa fiche Arsenal
// EMPILÉE ; un cosmétique n'a pas de fiche dédiée (Acquisition → Cosmetics est un catalogue de
// cartes, pas de modale par objet) → on bascule sur cet onglet et on y fait défiler/mettre en
// évidence l'objet visé (`focusCosmetic` par id, ou `focusCosmeticQuery` par texte libre pour un
// bundle « cosmetic_set » résolu vers PLUSIEURS pièces sans id unique — cf. resolveArmorSetPieces
// côté serveur, ex. « Vetala Prime Armor Set » → ses 3 pièces cherchées par préfixe partagé).
document.addEventListener('pr:openItem', (e) => {
  const id = e.detail?.id; if (!id) return;
  openItem(+id);
});
document.addEventListener('pr:openCosmetic', (e) => {
  const { id, query } = e.detail || {};
  if (!id && !query) return;
  activateTab('acquisition', true, 'cosmetics');
  _lazyCosmetics().then((m) => (id ? m.focusCosmetic(+id) : m.focusCosmeticQuery(query)));
});

// Aperçu du build ACTUEL (rack de mods, PAS les stats) sous la case arme du form riven : rivens.mjs
// possède un élément cible mais pas modRackHTML/arcRackHTML (app.js-only) → le détail porte
// l'élément DOM directement (patron le plus simple ici, pas besoin de callback/retour d'event :
// app.js écrit dedans lui-même). item_id absent (arme modulaire/hors-catalogue) filtré côté feuille.
document.addEventListener('rv:modPreview', async (e) => {
  const { id, box } = e.detail || {};
  if (!id || !box) return;
  const token = (box.dataset.token = String(Date.now()));
  const d = await api('/api/items/' + id).catch(() => null);
  if (!d || box.dataset.token !== token) return; // arme changée entre-temps
  const cfg = d.configs.find((c) => c.is_favorite) || d.configs[0];
  if (!cfg) { box.innerHTML = '<p class="hint">No build saved for this weapon yet.</p>'; return; }
  const modSlots = cfg.mod_loadout?.slots || [];
  const arcSlots = cfg.arcane_loadout?.slots || [];
  const capacity = cfg.mod_loadout?.capacity || { used: 0, base: 0, bonus: 0 };
  const showStance = d.item.category === 'Melee';
  box.innerHTML = `<h4 class="rv-wbuild-h">Current build${cfg.name ? ` · ${esc(cfg.name)}` : ''}</h4>
    <div class="mrack-wrap">${modRackHTML(modSlots, capacity, false, showStance, true, false, null, !!cfg.reactor)}</div>
    ${arcSlots.length ? `<div class="arack-wrap">${arcRackHTML(arcSlots, true)}</div>` : ''}`;
  wireCardArt(box); wireCapGauges(box);
});

// ============ PLAYERS (accès via menu profil, plus un onglet) ============
// Overlay au-dessus de l'onglet courant ; sortie via logo Home (#brandHomeBtn) qui réactive toutes les vues.
function openPlayers() {
  navigate({ kind: 'players', username: null });
  applyPlayersRoute(null);
}
// `#players` → annuaire ; `#players/<nom>` → dossier. Appelé aussi par le bouton Retour du
// navigateur : chaque branche est idempotente (ne recharge pas ce qui est déjà à l'écran).
function applyPlayersRoute(username) {
  closeModalDom(); closeModularDom();
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-players'));
  if (username) { if ($('#playerProfile').hidden || playerView.username !== username) openPlayer(username); }
  else if (!$('#playerProfile').hidden || !playerList.length) loadPlayers();
}
$('#playersMenuBtn').addEventListener('click', () => { closeProfileMenu(); openPlayers(); });
$('#adminMenuBtn').addEventListener('click', () => { closeProfileMenu(); activateTab('admin'); });

// ============ TASKS / GOALS (sous-onglets) ============
function activateTgSub(sub, save = true) {
  $$('#tgSubNav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('.tg-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  if (sub === 'tasks') loadTasks();
  if (sub === 'goals') _lazyGoals().then((m) => m.loadGoals());
  if (save) localStorage.setItem('tgSub', sub);
  if (!navSuppressed) go({ sub, modal: null });
}
$('#tgSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  activateTgSub(b.dataset.sub);
});
$('#brandHomeBtn').addEventListener('click', () => { if (guest) location.href = '/'; else activateTab('home'); });

// ============ ARSENAL / LOADOUTS / HELMINTH / MODS (sous-onglets) ============
function activateArSub(sub, save = true) {
  $$('#arSubNav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('.ar-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  if (sub === 'loadouts') loadLoadouts();
  if (sub === 'helminth') loadHelminth();
  if (sub === 'mods') _lazyMods().then((m) => m.loadMods());
  if (sub === 'arcanes') _lazyArcanes().then((m) => m.loadArcanes());
  if (sub === 'liches') _lazyLiches().then((m) => m.loadLiches());
  if (save) localStorage.setItem('arSub', sub);
  if (!navSuppressed) go({ sub, modal: null });
}
$('#arSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  activateArSub(b.dataset.sub);
});

// Railjack : Ship (console tactique) / Plexus (le build). Le chargement est COMMUN aux deux
// (un seul GET /api/railjack sert les deux panneaux) → `loadRailjack` une fois, quel que soit
// le sous-onglet d'entrée ; il rend les deux panneaux, la sous-nav ne fait que les montrer.
function activateRjSub(sub, save = true) {
  $$('#rjSubNav button').forEach((b) => b.classList.toggle('on', b.dataset.sub === sub));
  $$('.rj-pane').forEach((p) => p.classList.toggle('active', p.dataset.sub === sub));
  $('#rjIntro').textContent = sub === 'plexus'
    ? 'Your Railjack build. Integrated mods and the aura spend capacity; Battle and Tactical abilities are free. It follows you onto any Railjack you crew, and your NPC crew copies it.'
    : 'Your ship at a glance. Click a station on the hull to fit its armament or post a crew member — pick a role and set competencies, the way you do in the Drydock. Everything saves to your account.';
  loadRailjack();
  if (save) localStorage.setItem('rjSub', sub);
  if (!navSuppressed) go({ sub, modal: null });
}
$('#rjSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  activateRjSub(b.dataset.sub);
});
$('#fiSubNav').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  activateFiSub(b.dataset.sub);
});


// Détecte quand `.deck` (sticky) est réellement ACCROCHÉ en haut de viewport, pour ne poser un
// `margin-top` (espace avant les tabs) QUE dans cet état — `position:sticky` seul ne permet pas de
// cibler « en train de coller » en CSS pur (contrairement à `:hover`/`:focus`, ni pseudo-classe ni
// media query ne l'exposent). Patron « sentinelle » : un repère de 1px juste AU-DESSUS de `.deck`,
// observé par IntersectionObserver avec un `rootMargin` négatif = le seuil sticky (`top` calculé,
// résout `calc(var(--topbar-h)+var(--subnav-h))` en px) — dès que ce repère sort du viewport par
// le haut (au-delà du seuil), `.deck` est forcément collé. Plus robuste qu'un scroll listener :
// se recalcule aussi tout seul quand `.ar-pane` redevient visible après un changement d'onglet
// (position restaurée sans qu'aucun `scroll` ne se déclenche), pas seulement au défilement.
// Généralisé (2026-08-29, demandé « même dropdown shadow aux autres éléments sticky, ex. les
// tabs Railjack ») à TOUTE barre sticky du site collée sous le topbar/subnav — `.subnav` (tabs,
// classe PARTAGÉE par les 6 sous-nav du site : Arsenal/Rivens/Railjack/Tasks/Alerts/Fissures, un
// seul appel couvre les tabs Railjack demandés en exemple) et `.filters`/`.player-arsenal-filters`
// (ex-bandeau plat encore utilisé sur Mods/Arcanes/profil joueur) rejoignent `#deck`.
function wireStickyShadow(el) {
  if (!el) return;
  const sentinel = document.createElement('div');
  sentinel.style.position = 'relative';
  sentinel.style.height = '1px';
  el.parentNode.insertBefore(sentinel, el);
  const stickyTop = parseFloat(getComputedStyle(el).top) || 0;
  new IntersectionObserver(([entry]) => el.classList.toggle('is-stuck', !entry.isIntersecting),
    { rootMargin: `-${stickyTop + 1}px 0px 0px 0px`, threshold: 0 }).observe(sentinel);
}
// `.deck-after` (pas `#deck`) porte le vrai divider et son ombre — cf. commentaire CSS de
// `.deck-after` (le divider vit sur ce spacer dédié, pas le panneau "carte" lui-même).
[$('.deck-after'), ...$$('.subnav'), ...$$('.modx-rail'), ...$$('.filters'), ...$$('.player-arsenal-filters')].forEach(wireStickyShadow);

// Tooltip générique STYLÉE (2026-09-01, demandé « styliser le tooltip du sort avec le style du
// site ») : remplace un `title=""` natif (bulle OS, hors palette) par un popover `.tip-pop`, même
// grammaire que `.tloc-pop`/`.rv-hint-pop` (position:fixed calculée en JS — un élément peut vivre
// dans un conteneur `overflow`, piège déjà documenté pour ces 2 popovers). Tout élément portant
// `data-tip="<texte>"` en bénéficie ; usage actuel = `.helm-tile` (tuile d'aptitude native, éditeur
// ET vue de config partagée) mais générique à dessein, pas un composant Helminth-only. Délégué sur
// `document`, posé une seule fois (module chargé une fois) — survit à tout re-render.
let _tipEl = null, _tipAnchor = null;
function hideDescTip() { if (_tipEl) { _tipEl.remove(); _tipEl = null; } _tipAnchor = null; }
function positionDescTip(el, pop) {
  const r = el.getBoundingClientRect();
  const pw = pop.offsetWidth || 240;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  let top = r.top - pop.offsetHeight - 8;
  if (top < 8) top = r.bottom + 8; // pas de place au-dessus → bascule sous l'élément
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
}
function showDescTip(el) {
  const text = el.dataset.tip;
  if (!text) return;
  _tipAnchor = el;
  const pop = document.createElement('div');
  pop.className = 'tip-pop';
  pop.textContent = text;
  document.body.appendChild(pop);
  if (_tipEl) _tipEl.remove();
  _tipEl = pop;
  positionDescTip(el, pop);
}
document.addEventListener('mouseover', (e) => { const el = e.target.closest('[data-tip]'); if (el && el !== _tipAnchor) showDescTip(el); });
document.addEventListener('mouseout', (e) => { const el = e.target.closest('[data-tip]'); if (el && el === _tipAnchor && !el.contains(e.relatedTarget)) hideDescTip(); });
document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-tip]'); if (el && el !== _tipAnchor) showDescTip(el); });
document.addEventListener('focusout', (e) => { if (e.target.closest('[data-tip]') === _tipAnchor) hideDescTip(); });

// ============ CATALOGUE (cartes) — Filter Deck ============
// Port LITTÉRAL de la maquette artifact (« Filter Deck »), classes/logique reprises telles quelles
// (`.deck`/`.mod`/`.pillrow`/`.switchrow`/`.xswitch`/`.tagchip`, `applyExtrasRelevance`/
// `updateSummary`) — seule différence : la maquette ne repliait QUE le module Extras selon le
// Type ; ici Rarity/Ownership doivent AUSSI se replier sur Modular (cas hors du périmètre de la
// maquette), via `setModuleEmpty` généralisée à `.is-collapsible`.
$('#search').addEventListener('input', debounce((e) => { state.filters.q = e.target.value.trim(); loadCatalog(); updateSummary(); }));
function wireSeg(id, key) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', $(id)).forEach((x) => x.classList.toggle('on', x === b));
    state.filters[key] = b.dataset.v; loadCatalog(); updateSummary();
  });
}
wireSeg('#filterPrime', 'prime'); wireSeg('#filterOwned', 'owned');
wireSeg('#filterWeaponType', 'weaponType');
wireSeg('#filterCompanionType', 'companionType');
wireSeg('#filterConfigStatus', 'configStatus');
wireSeg('#filterModularKind', 'modularKind');

function setModuleEmpty(id, empty) { $(id).classList.toggle('is-empty', empty); }

// « Affiche les extras que quand c'est utile » — Helminth/Archon shards n'ont de sens que sur des
// Warframes, Incarnon que sur des armes. Chorégraphie EN 2 TEMPS (mockup) : fermeture = switches
// sortent D'ABORD (fondu+translation), module replié ENSUITE (170ms) — sinon le dernier switch
// encore visible se clippe en plein vol pendant que son module rétrécit dessous lui. Ouverture =
// module ouvert D'ABORD, switches pertinents entrent ENSUITE (160ms). Module resté ouvert des 2
// côtés (ex. Warframe→Weapon) : aucun délai, rien ne rétrécit en parallèle.
let extrasTimer = null;
function applyExtrasRelevance(type) {
  clearTimeout(extrasTimer);
  const sws = [
    { el: $('#filterHelminth').closest('label'), need: 'warframe' },
    { el: $('#filterShards').closest('label'), need: 'warframe' },
    { el: $('#filterIncarnon').closest('label'), need: 'weapon' },
  ];
  const relevant = (need) => type === '' || need === type;
  const mod = $('#fdModExtras');
  const wasEmpty = mod.classList.contains('is-empty');
  const willBeEmpty = !sws.some((s) => relevant(s.need));
  if (!relevant('warframe') && state.filters.helminth) { $('#filterHelminth').checked = false; state.filters.helminth = false; }
  if (!relevant('warframe') && state.filters.shards) { $('#filterShards').checked = false; state.filters.shards = false; }
  if (!relevant('weapon') && state.filters.incarnon) { $('#filterIncarnon').checked = false; state.filters.incarnon = false; }

  if (willBeEmpty && !wasEmpty) {
    sws.forEach((s) => s.el.classList.add('is-hidden'));
    extrasTimer = setTimeout(() => setModuleEmpty('#fdModExtras', true), 170);
  } else if (!willBeEmpty && wasEmpty) {
    setModuleEmpty('#fdModExtras', false);
    extrasTimer = setTimeout(() => sws.forEach((s) => s.el.classList.toggle('is-hidden', !relevant(s.need))), 160);
  } else {
    sws.forEach((s) => s.el.classList.toggle('is-hidden', !relevant(s.need)));
    setModuleEmpty('#fdModExtras', willBeEmpty);
  }
}

// Gestion du filtre de slot (sous-filtres + Helminth)
$('#filterSlot').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $$('button', $('#filterSlot')).forEach((x) => x.classList.toggle('on', x === b));
  state.filters.slot = b.dataset.v;
  const isWeapon = b.dataset.v === 'Weapon';
  const isCompanion = b.dataset.v === 'Companion';
  const isWarframe = !b.dataset.v || b.dataset.v === 'Warframe';
  // Modular : sous-arsenal d'objets assemblés (possession implicite, pas de Prime) → les
  // filtres Prime/Owned et les switches Warframe/Incarnon n'ont pas de sens ici ; le filtre
  // de statut de build, lui, s'applique (les modulaires ont des builds comme les autres items).
  const isModular = b.dataset.v === 'Modular';
  setModuleEmpty('#fdModPrime', isModular);
  setModuleEmpty('#fdModOwned', isModular);
  setModuleEmpty('#fdModWeaponType', !isWeapon);
  setModuleEmpty('#fdModCompanionType', !isCompanion);
  setModuleEmpty('#fdModModularKind', !isModular);
  // « With Incarnon » : les armes Incarnon sont toutes en slot Weapon → visible là (ou sur « All »),
  // sauf sur Modular (isModular force willBeEmpty via `relevant()` toujours faux → géré ici en amont).
  applyExtrasRelevance(isModular ? '__none__' : (b.dataset.v ? b.dataset.v.toLowerCase() : ''));
  if (!isWeapon) {
    state.filters.weaponType = '';
    $$('button', $('#filterWeaponType')).forEach((x) => x.classList.toggle('on', x.dataset.v === ''));
  }
  if (!isCompanion) {
    state.filters.companionType = '';
    $$('button', $('#filterCompanionType')).forEach((x) => x.classList.toggle('on', x.dataset.v === ''));
  }
  if (!isModular) {
    state.filters.modularKind = '';
    $$('button', $('#filterModularKind')).forEach((x) => x.classList.toggle('on', x.dataset.v === ''));
  }
  loadCatalog();
  updateSummary();
});
$('#filterHelminth').addEventListener('change', (e) => { state.filters.helminth = e.target.checked; loadCatalog(); updateSummary(); });
$('#filterShards').addEventListener('change', (e) => { state.filters.shards = e.target.checked; loadCatalog(); updateSummary(); });
$('#filterIncarnon').addEventListener('change', (e) => { state.filters.incarnon = e.target.checked; loadCatalog(); updateSummary(); });

// ---------- Puces « Active » ----------
// Diff par label (jamais un innerHTML sec) : une puce déjà là n'est jamais recréée, une puce qui
// apparaît/disparaît anime en fondu+scale (`tc-enter`/`tc-leave`, retirée du DOM à transitionend).
const activeChips = new Map(); // label -> élément puce
let phEl = $('#activePh'); // placeholder déjà dans le HTML statique — sinon jamais retiré (bug vécu)
function updateSummary() {
  const set = $('#activeSet');
  const clearBtn = $('#clearAll');
  const parts = [];
  if (state.filters.q) parts.push(`Search: "${state.filters.q}"`);
  const segLabel = (id) => { const on = $(`${id} button.on`); return on && on.dataset.v ? on.textContent.trim() : null; };
  [segLabel('#filterSlot'), segLabel('#filterPrime'), segLabel('#filterOwned'), segLabel('#filterConfigStatus'),
    !$('#fdModWeaponType').classList.contains('is-empty') ? segLabel('#filterWeaponType') : null,
    !$('#fdModCompanionType').classList.contains('is-empty') ? segLabel('#filterCompanionType') : null,
    !$('#fdModModularKind').classList.contains('is-empty') ? segLabel('#filterModularKind') : null,
  ].forEach((l) => { if (l) parts.push(l); });
  if (state.filters.helminth) parts.push('With Helminth');
  if (state.filters.shards) parts.push('With Archon shards');
  if (state.filters.incarnon) parts.push('With Incarnon');

  let lbl = set.querySelector('.lbl');
  if (!lbl) { lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.textContent = 'Active'; set.appendChild(lbl); }

  const wanted = new Set(parts);
  for (const [label, chip] of [...activeChips]) {
    if (!wanted.has(label)) {
      chip.classList.add('tc-leave');
      chip.addEventListener('transitionend', () => chip.remove(), { once: true });
      activeChips.delete(label);
    }
  }
  parts.forEach((label) => {
    if (activeChips.has(label)) return;
    const chip = document.createElement('span');
    chip.className = 'tagchip tc-enter';
    chip.innerHTML = `${esc(label)}<button type="button" aria-label="Remove">✕</button>`;
    chip.querySelector('button').addEventListener('click', () => removeFilter(label));
    set.appendChild(chip);
    activeChips.set(label, chip);
    requestAnimationFrame(() => requestAnimationFrame(() => chip.classList.remove('tc-enter')));
  });

  if (!parts.length) {
    if (!phEl) {
      phEl = document.createElement('span');
      phEl.className = 'active-ph';
      phEl.textContent = '— none, showing everything';
      set.appendChild(phEl);
      requestAnimationFrame(() => requestAnimationFrame(() => phEl.classList.add('is-in')));
    }
  } else if (phEl) {
    phEl.classList.remove('is-in');
    const dead = phEl;
    dead.addEventListener('transitionend', () => dead.remove(), { once: true });
    phEl = null;
  }

  clearBtn.hidden = parts.length === 0;
}

// Retire UN filtre depuis sa puce (retrouve quel contrôle porte ce label et le remet à défaut).
function removeFilter(label) {
  if (label.startsWith('Search: ')) { $('#search').value = ''; state.filters.q = ''; loadCatalog(); updateSummary(); return; }
  if (label === 'With Helminth') { $('#filterHelminth').checked = false; $('#filterHelminth').dispatchEvent(new Event('change')); return; }
  if (label === 'With Archon shards') { $('#filterShards').checked = false; $('#filterShards').dispatchEvent(new Event('change')); return; }
  if (label === 'With Incarnon') { $('#filterIncarnon').checked = false; $('#filterIncarnon').dispatchEvent(new Event('change')); return; }
  for (const id of ['#filterSlot', '#filterPrime', '#filterOwned', '#filterConfigStatus', '#filterWeaponType', '#filterCompanionType', '#filterModularKind']) {
    const on = $$('button', $(id)).find((x) => x.classList.contains('on'));
    if (on && on.textContent.trim() === label) { $$('button', $(id)).find((x) => x.dataset.v === '')?.click(); return; }
  }
}
$('#clearAll').addEventListener('click', () => {
  $$('#filterSlot button').find((x) => x.dataset.v === '')?.click(); // repasse Type sur All (relance toute la logique ci-dessus)
  resetArsenalFilters();
  loadCatalog();
  updateSummary();
});

// Remet tous les filtres de l'arsenal à leur défaut SAUF le slot (et sans recharger : l'appelant
// pilote ensuite le bouton de slot qui déclenche loadCatalog). Utilisé par les accès directs depuis
// Home pour atterrir sur une catégorie « propre », sans traîner les derniers sous-filtres.
function resetArsenalFilters() {
  const f = state.filters;
  f.prime = f.owned = f.configStatus = f.weaponType = f.companionType = f.modularKind = f.q = '';
  f.helminth = f.shards = f.incarnon = false;
  ['#filterPrime', '#filterOwned', '#filterConfigStatus', '#filterWeaponType', '#filterCompanionType', '#filterModularKind']
    .forEach((id) => $$('button', $(id)).forEach((x) => x.classList.toggle('on', x.dataset.v === '')));
  $('#filterHelminth').checked = $('#filterShards').checked = $('#filterIncarnon').checked = false;
  $('#search').value = '';
  updateSummary();
}

// Séquence de requête : la recherche déclenche un fetch par frappe (debounced). Sur réseau lent,
// une réponse ancienne peut arriver APRÈS une plus récente et réafficher un résultat périmé.
// Chaque appel prend un numéro ; après chaque await on abandonne si un appel plus récent a démarré.
let catalogSeq = 0;
// Ordre "new-en-tête" GELÉ pour la durée de la session (2026-09-15, demandé « ne pas changer
// l'ordre des cards selon le badge new ou non, changer l'ordre que suite à un rechargement de la
// page ») : chaque id (item OU modulaire, tables séparées) capture son statut `is_new` la 1ʳᵉ fois
// qu'il est rencontré dans CETTE session — un filtre changé ensuite (ou le badge effacé au survol/
// clic, cf. `wireNewBadges`) ne fait plus bouger sa position, seul un VRAI rechargement de page
// (réinitialise ces `Map` module-level en rechargeant tout le script) rejoue le tri à froid.
const catalogNewSeen = new Map();
const catalogNewSeenModular = new Map();
async function loadCatalog() {
  const f = state.filters;
  if (f.slot === 'Modular') return loadModular();
  const seq = ++catalogSeq;
  const qs = new URLSearchParams();
  if (f.slot) qs.set('slot', f.slot);
  if (f.prime === 'unique') qs.set('unique', '1');
  else if (f.prime) qs.set('prime', f.prime);
  if (f.owned === 'configured') qs.set('configured', '1'); // segment « Configured » = raffinement de la possession
  else if (f.owned) qs.set('owned', f.owned);
  if (f.q) qs.set('q', f.q);
  if (f.helminth) qs.set('helminth', '1');
  if (f.shards) qs.set('shards', '1');
  if (f.incarnon) qs.set('incarnon', '1');
  if (f.weaponType) qs.set('weaponType', f.weaponType);
  if (f.companionType) qs.set('companionType', f.companionType);
  const data = await api('/api/catalog?' + qs.toString());
  if (seq !== catalogSeq) return; // une frappe plus récente a pris la main → réponse périmée
  state.mainlineMajor = data.mainlineMajor;
  if (state.filters.slot === 'Weapon' && data.weaponTypes?.length) {
    const seg = $('#filterWeaponType');
    const current = state.filters.weaponType;
    seg.innerHTML = '<button class="' + (current === '' ? 'on' : '') + '" data-v="">All types</button>'
      + data.weaponTypes.map((t) => `<button class="${current === t ? 'on' : ''}" data-v="${esc(t)}">${esc(WEAPON_TYPE_LABELS[t] ?? t)}</button>`).join('');
  }
  if (state.filters.slot === 'Companion' && data.companionTypes?.length) {
    const seg = $('#filterCompanionType');
    const current = state.filters.companionType;
    seg.innerHTML = '<button class="' + (current === '' ? 'on' : '') + '" data-v="">All types</button>'
      + data.companionTypes.map((t) => `<button class="${current === t ? 'on' : ''}" data-v="${esc(t)}">${esc(t)}</button>`).join('');
  }
  const wrap = $('#catalog');
  let items = data.items;
  if (f.configStatus) {
    items = items.filter((it) => {
      const cs = it.configs;
      if (f.configStatus === 'in_progress') return cs.inProgress > 0;
      if (f.configStatus === 'to_build') return cs.toBuild > 0;
      if (f.configStatus === 'done') return cs.done > 0;
      if (f.configStatus === 'needs_update') return cs.outdated > 0;
      if (f.configStatus === 'auto_import') return cs.autoImport > 0;
      return true;
    });
  }
  // Construit hors-DOM (DocumentFragment) puis attache en un seul reflow, au lieu de N append
  // successifs sur un élément vivant (806 cartes en « All ») → un seul recalcul de layout.
  // Cartes "New" (2026-09-12, demandé « mettre automatique la/les cards avec le badge new au
  // début de la page parente ») : posées en tête via un TRI STABLE (`.sort` ES2019+, jamais
  // réordonnancé entre elles ni parmi le reste) sur des ENTRÉES {node,isNew} plutôt que sur les
  // données brutes — items catalogue ET assemblages modulaires partagent la MÊME grille (onglet
  // « All ») donc doivent être triés ENSEMBLE, pas item-puis-modulaire comme avant (sinon une
  // config modulaire neuve resterait après TOUS les items, jamais réellement "au début").
  const entries = items.map((it) => {
    if (!catalogNewSeen.has(it.id)) catalogNewSeen.set(it.id, !!it.is_new);
    return { node: cardFor(it), isNew: catalogNewSeen.get(it.id) };
  });
  let shown = items.length;
  // Onglet « All » : les modulaires (sous-arsenal) sont injectés à la suite, filtrés comme
  // les autres items. Inutile de les charger si Prime/switches/Owned=missing les excluent tous.
  if (!f.slot && !(f.prime || f.helminth || f.shards || f.incarnon || f.owned === '0')) {
    const md = await api('/api/modular');
    if (seq !== catalogSeq) return; // idem : une recherche plus récente a démarré
    modularCache = md.items;
    const mods = md.items.filter((m) => modularPasses(m, f, true));
    for (const m of mods) {
      if (!catalogNewSeenModular.has(m.id)) catalogNewSeenModular.set(m.id, !!m.is_new);
      entries.push({ node: modularCardFor(m), isNew: catalogNewSeenModular.get(m.id) });
    }
    shown += mods.length;
  }
  entries.sort((a, b) => (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0));
  const frag = document.createDocumentFragment();
  for (const e of entries) frag.appendChild(e.node);
  wrap.replaceChildren(frag); // remplace tout l'ancien contenu + insère le neuf en une opération
  $('#catalogEmpty').hidden = shown > 0;
  $('#deckCount').textContent = shown === 1 ? '1 item' : `${shown} items`;
  wireNewBadges(wrap, { item: { url: '/api/items/seen', key: 'ids' }, modular: { url: '/api/modular-configs/seen', key: 'modularIds' } });
}

// ============ HOME (readout d'orbiter) ============
// Page d'accueil : agrège l'existant — possession par catégorie, totaux, builds épinglés,
// snapshot du board Goals. Vit dans app.js car couplée à openItem/openModular/activateTab
// (même cluster que catalogue↔modale). Lecture seule côté serveur (/api/home).
const SLOT_LABELS = { Warframe: 'Warframes', Weapon: 'Weapons', Companion: 'Companions', Archwing: 'Archwing', Necramech: 'Necramechs' };
const GOAL_PRIO = { 2: 'High', 1: 'Medium', 0: 'Low' };

async function loadHome() {
  const wrap = $('#homeContainer');
  let d;
  try { d = await api('/api/home'); }
  catch { wrap.innerHTML = '<p class="empty">Could not load your overview.</p>'; return; }
  // Tâches restantes — non bloquant : un échec ne casse pas la page.
  let tc = null;
  try { tc = await taskCounts().catch(() => null); } catch {}
  const s = d.stats;
  const name = (state.user?.is_guest ? 'Tenno' : state.user?.username) || 'Tenno';
  const ver = d.version || state.lines?.find?.((l) => l.latest)?.version || '';

  // Hero : transmission Tenno (relais pulsé) + accueil + readout de totaux clés.
  const readout = [
    { n: s.owned, l: 'Owned', cls: 'owned' },
    { n: s.configs, l: 'Builds', cls: 'prime' },
    { n: s.helminthOwned, l: 'Subsumed', cls: 'helm' },
    { n: `${s.incarnonUnlocked}/${s.incarnonTotal}`, l: 'Incarnon', cls: 'incarnon' },
  ].map((r) => `<div class="ho-read ${r.cls}"><span class="ho-read-n">${esc(String(r.n))}</span><span class="ho-read-l">${esc(r.l)}</span></div>`).join('');

  // Barres de complétion de l'arsenal par catégorie (élément signature : % réel, pas un compteur).
  const bars = (d.categories || []).map((c) => {
    const pct = c.total ? Math.round((c.owned / c.total) * 100) : 0;
    return `<button class="ho-bar" data-slot="${esc(c.slot)}" data-pct="${pct}" data-tip="Open ${esc(SLOT_LABELS[c.slot] || c.slot)} in Arsenal">
      <span class="ho-bar-top"><span class="ho-bar-name">${esc(SLOT_LABELS[c.slot] || c.slot)}</span><span class="ho-bar-count">${c.owned}<span class="ho-bar-of">/${c.total}</span></span></span>
      <span class="ho-bar-track"><span class="ho-bar-fill"></span></span>
      <span class="ho-bar-pct">${pct}%</span>
    </button>`;
  }).join('');

  // Builds favoris (épinglés). Cliquables → fiche objet / modulaire.
  const favs = (d.favorites || []);
  const favHTML = favs.length ? `<div class="ho-favs">${favs.map((f, i) => {
    const stCls = f.status === 'done' ? 'done' : f.status === 'to_build' ? 'tbuild' : 'wip';
    const stTxt = f.status === 'done' ? 'Done' : f.status === 'to_build' ? 'To build' : 'In progress';
    return `<button class="ho-fav" data-i="${i}">
      <span class="ho-fav-img card-img${f.is_prime ? ' prime' : ''}"><span class="img-fb">${esc(initials(f.name))}</span>${f.image_name ? `<img loading="lazy" alt="" src="/img/${esc(f.image_name)}">` : ''}</span>
      <span class="ho-fav-body">
        <span class="ho-fav-name">${esc(f.name)}${f.is_prime ? ' <span class="badge-prime">Prime</span>' : ''}</span>
        <span class="ho-fav-cfg">${esc(f.config_name)}</span>
        <span class="ho-fav-meta"><span class="ho-fav-st ${stCls}">${stTxt}</span>${f.build_version ? `<span class="ho-fav-ver">${esc(f.build_version)}</span>` : ''}${f.up_to_date ? '' : '<span class="ho-fav-out">needs update</span>'}</span>
        ${f.notes ? `<span class="ho-fav-role">${esc(f.notes)}</span>` : ''}
      </span>
    </button>`;
  }).join('')}</div>`
    : `<div class="ho-empty"><span class="ho-empty-glyph" aria-hidden="true">☆</span><p>No pinned builds yet. Open any build and tap the ★ to keep your go-to loadouts here.</p></div>`;

  // Snapshot Goals.
  const g = d.goals || { counts: { todo: 0, in_progress: 0, done: 0 }, active: [] };
  const gc = g.counts;
  const goalActive = (g.active || []).map((x) =>
    `<li class="ho-goal"><span class="ho-goal-prio p${x.priority}" data-tip="${esc(GOAL_PRIO[x.priority] || '')} priority"></span><span class="ho-goal-t">${esc(x.title)}</span><span class="ho-goal-h">${esc(x.horizon)}</span></li>`).join('');

  // Tâches restantes : hebdo en premier (priorité — fenêtre plus courte à ne pas rater), puis daily.
  const taskRow = (label, c, cls) => {
    if (!c || !c.total) return '';
    const done = c.total - c.remaining, pct = Math.round((done / c.total) * 100), clear = c.remaining === 0;
    return `<button class="ho-task-row ${cls}${clear ? ' clear' : ''}" data-goto="tasks" data-pct="${pct}">
      <span class="ho-task-head"><span class="ho-task-k">${esc(label)}</span><span class="ho-task-v">${clear ? 'All clear ✓' : `<b>${c.remaining}</b> left`}</span></span>
      <span class="ho-task-track"><span class="ho-task-fill"></span></span>
      <span class="ho-task-sub">${done}/${c.total} done</span>
    </button>`;
  };
  const tasksInner = tc ? `${taskRow('Weekly', tc.weekly, 'weekly')}${taskRow('Daily', tc.daily, 'daily')}` : '';
  const tasksHTML = tasksInner ? `<section class="ho-block">
      <header class="ho-head"><h3>Tasks left</h3><button class="ho-head-link" data-goto="tasks">Open ›</button></header>
      <div class="ho-tasks">${tasksInner}</div>
    </section>` : '';

  wrap.innerHTML = `
    <section class="ho-hero">
      <div class="ho-hero-main">
        <div class="ho-eyebrow"><span class="shareview-relay"></span>${ver ? `Build ${esc(ver)}` : 'Orbiter online'}</div>
        <h2 class="ho-hi">Welcome back, <span>${esc(name)}</span></h2>
        <p class="ho-sub">Your orbiter at a glance — own, build, and jump straight to where you left off.</p>
      </div>
      <div class="ho-readout">${readout}</div>
    </section>

    <div class="ho-grid">
      <div class="ho-main">
        <section class="ho-block">
          <header class="ho-head"><h3>Build pipeline</h3><span class="ho-head-sub">${s.configs} build${s.configs === 1 ? '' : 's'} total</span></header>
          <div class="ho-pipe">
            <button class="ho-pipe-chip wip" data-status="in_progress"><span class="ho-pipe-n">${s.configsWip || 0}</span><span class="ho-pipe-l">In progress</span></button>
            <button class="ho-pipe-chip tbuild" data-status="to_build"><span class="ho-pipe-n">${s.configsToBuild || 0}</span><span class="ho-pipe-l">To build</span></button>
            <button class="ho-pipe-chip done" data-status="done"><span class="ho-pipe-n">${s.configsDone || 0}</span><span class="ho-pipe-l">Done</span></button>
          </div>
        </section>
        <section class="ho-block">
          <header class="ho-head"><h3>Arsenal completion</h3><span class="ho-head-sub">${s.owned} of ${s.items} cataloged items</span></header>
          <div class="ho-bars">${bars}</div>
        </section>
      </div>

      <aside class="ho-side">
        ${tasksHTML}
        <section class="ho-block">
          <header class="ho-head"><h3>Goals</h3><button class="ho-head-link" data-goto="goals">Open board ›</button></header>
          <div class="ho-goals">
            <div class="ho-goal-counts">
              <div class="ho-gcount todo"><span class="n">${gc.todo}</span><span class="l">To do</span></div>
              <div class="ho-gcount wip"><span class="n">${gc.in_progress}</span><span class="l">In progress</span></div>
              <div class="ho-gcount done"><span class="n">${gc.done}</span><span class="l">Done</span></div>
            </div>
            ${goalActive ? `<ul class="ho-goal-list">${goalActive}</ul>` : '<p class="ho-goal-none">Nothing in progress. Move a goal to “In Progress” to see it here.</p>'}
          </div>
        </section>
      </aside>
    </div>

    <section class="ho-block ho-pinned">
      <header class="ho-head"><h3>Pinned builds</h3><span class="ho-head-sub">${favs.length || 'No'} favorite${favs.length === 1 ? '' : 's'}</span></header>
      ${favHTML}
    </section>`;

  // Wiring.
  $$('.ho-bar', wrap).forEach((b) => {
    // CSP bloque les style="" inline dans innerHTML → on pose la largeur de remplissage en CSSOM.
    $('.ho-bar-fill', b).style.setProperty('--pct', (b.dataset.pct || 0) + '%');
    b.addEventListener('click', () => {
    activateTab('arsenal', true, 'items');
    // Atterrissage propre : on efface les sous-filtres traînants puis on pilote le vrai bouton de
    // slot (qui réapplique sa logique de sous-filtres + loadCatalog).
    resetArsenalFilters();
    const target = $$('#filterSlot button').find((x) => x.dataset.v === b.dataset.slot);
    if (target) target.click(); else loadCatalog();
    });
  });
  $$('.ho-fav', wrap).forEach((b) => b.addEventListener('click', () => {
    const f = favs[+b.dataset.i];
    if (f.kind === 'modular') openModular(f.modular_id); else openItem(f.item_id);
  }));
  // Pipeline de build : chip → Arsenal filtré sur ce statut (slot remis à All pour la vue d'ensemble).
  $$('.ho-pipe-chip', wrap).forEach((b) => b.addEventListener('click', () => {
    activateTab('arsenal', true, 'items');
    if (state.filters.slot) $$('#filterSlot button').find((x) => x.dataset.v === '')?.click();
    $$('#filterConfigStatus button').find((x) => x.dataset.v === b.dataset.status)?.click();
  }));
  // Tâches restantes : largeur de remplissage en CSSOM (CSP bloque le style inline).
  $$('.ho-task-row', wrap).forEach((b) => $('.ho-task-fill', b).style.setProperty('--pct', (b.dataset.pct || 0) + '%'));
  $$('[data-goto]', wrap).forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.goto === 'goals') { activateTab('tasks', true, 'goals'); return; }
    activateTab(b.dataset.goto);
  }));
}

function configPills(c) {
  const pills = [];
  if (!c.total) pills.push(`<span class="pill muted">no config</span>`);
  else {
    if (c.total > 1) pills.push(`<span class="pill">${c.total} configs</span>`);
    if (c.done) pills.push(`<span class="pill done">${c.done} done</span>`);
    if (c.toBuild) pills.push(`<span class="pill tbuild">${c.toBuild} to build</span>`);
    if (c.inProgress) pills.push(`<span class="pill wip">${c.inProgress} in progress</span>`);
    if (c.upToDate) pills.push(`<span class="pill ok">${c.upToDate} up to date</span>`);
    if (c.outdated) pills.push(`<span class="pill out">${c.outdated} to update</span>`);
  }
  return pills.join('');
}
// Zone basse de la carte (possession + liste des configs)
function cardExtra(it) {
  if (!it.owned) return '';
  const list = it.configs.list || [];
  if (!list.length) return ''; // possédé mais aucune config : carte laissée vide
  const isWf = it.slot === 'Warframe';
  const rows = list.map((c) => {
    const statusCls = c.status === 'done' ? 'done' : c.status === 'to_build' ? 'tbuild' : 'wip';
    // Icône en IMAGE plutôt qu'un glyphe Unicode texte (✓/◇/◈, 2026-09-05, signalé « décalé » —
    // la métrique verticale d'un glyphe texte dépend de la police système du navigateur, jamais
    // garantie identique à celle du harnais de vérification) : couleur déjà cuite dans le SVG,
    // plus besoin de `.ccfg-build.done{color:…}` pour la piloter.
    const statusIco = `<img src="/icons/status-${statusCls}.svg" alt="">`;
    const statusTtl = c.status === 'done' ? 'Build done' : c.status === 'to_build' ? 'To build' : 'Build in progress';
    // Ligne 2 (Warframes uniquement) : helminth (logo + pouvoir subsumé, ou « no helminth ») à gauche,
    // les 5 shards à droite (grisés si vides).
    // Survol du nom du pouvoir → tooltip natif avec sa description (+ souligné pointillé pour l'affordance).
    // Frame à double forme (Sirius & Orion) : le Helminth affiché est celui de la forme ACTIVE
    // (c.alt_form), même logique que publicBuildConfig — pas partagé entre les 2 formes.
    const cHas = c.alt_form ? c.alt_has_helminth : c.has_helminth;
    const cAbility = c.alt_form ? c.alt_helminth_ability : c.helminth_ability;
    const cImage = c.alt_form ? c.alt_helminth_image : c.helminth_image;
    const cDesc = c.alt_form ? c.alt_helminth_desc : c.helminth_desc;
    const habTip = cDesc ? ` data-tip="${esc(cDesc)}"` : '';
    const helm = cHas
      ? `${cImage ? `<img class="hab-ic" src="/img/${esc(cImage)}" alt="">` : ''}<span class="hab-name${cDesc ? ' has-desc' : ''}"${habTip}>${esc(cAbility || 'Helminth')}</span>`
      : '<span class="hnone">no helminth</span>';
    const line2 = isWf ? `
      <div class="ccfg-l2">
        <span class="ccfg-helm2${cHas ? '' : ' off'}"><span class="hlogo" aria-hidden="true">⬡</span>${helm}</span>
        ${shardStrip(c.archon_shards)}
      </div>` : '';
    const tags = (c.tags || []).filter((k) => BUILD_TAG_BY_KEY[k]);
    const tagLine = tags.length
      ? `<div class="ccfg-tags">${tags.map((k) => buildTagChip(k, true)).join('')}</div>`
      : '';
    // Mini-épine d'évolution (armes Incarnon) : les perks choisis, en miniature de l'éditeur —
    // nœuds numérotés reliés par une ligne d'énergie or, l'EVO1 (Incarnon Form) en radiance.
    // L'effet de chaque perk (récupéré du catalogue de l'item) est en tooltip au survol.
    const incTiers = (it.is_incarnon && c.incarnon_perks && typeof c.incarnon_perks === 'object') ? Object.keys(c.incarnon_perks).sort() : [];
    let incLine = '';
    if (incTiers.length) {
      const cat = {};
      (it.incarnon_perks || []).forEach((t) => { cat[t.tier] = t.options || []; });
      incLine = `<div class="ccfg-evo">${incTiers.map((t) => {
        const name = c.incarnon_perks[t];
        const opt = (cat[t] || []).find((o) => (o && o.n ? o.n : o) === name);
        const eff = opt && opt.e ? opt.e : '';
        const num = String(t).replace(/^EVO/i, '');
        return `<div class="ccfg-evo-step" data-tip="${esc(eff ? name + ' — ' + eff : name)}">
          <span class="ccfg-evo-node">${esc(num)}</span>
          <span class="ccfg-evo-name">${esc(name)}</span>
        </div>`;
      }).join('')}</div>`;
    }
    return `
    <div class="ccfg">
      <div class="ccfg-l1">
        <span class="cdot ${c.up_to_date ? 'ok' : 'out'}" data-tip="${c.up_to_date ? 'up to date' : 'needs update'}"></span>
        <span class="ccfg-build ${statusCls}" data-tip="${statusTtl}">${statusIco}</span>
        <span class="ccfg-name">${esc(c.name)}</span>
        ${c.notes ? `<span class="ccfg-role">${esc(c.notes)}</span>` : ''}
        <span class="ccfg-ver">${esc(c.build_version || '—')}</span>
        ${c.is_auto_import ? '<span class="cfg-tab-auto" data-tip="Auto imported"><img src="/icons/auto-import.svg" alt=""></span>' : ''}
        ${c.is_new ? '<span class="ccfg-newchip" data-tip="New build from your last import">New</span>' : ''}
      </div>
      ${line2}
      ${tagLine}
      ${incLine}
    </div>`;
  }).join('');
  return `<div class="card-extra"><div class="card-pills">${configPills(it.configs)}</div><div class="card-configs">${rows}</div></div>`;
}

// Bande des 5 shards pour la carte catalogue : socle plein (icône colorée + halo si Tauforged)
// ou alvéole grisée si vide. Couleur via classe (pas d'inline style → CSP-safe).
function shardStrip(shards) {
  const arr = shards || [];
  const cells = [0, 1, 2, 3, 4].map((i) => {
    const s = arr[i] || null;
    // Alvéole vide = silhouette grisée du shard générique (garde la forme). Classe `vacant` (PAS `empty`
    // qui est une classe utilitaire globale avec padding:40px → collision = alvéoles géantes).
    if (!s) return '<span class="cs5 vacant" aria-hidden="true"><img src="/icons/shards/shard.png" width="15" height="15" alt=""></span>';
    const m = SHARD_META[s.c] || {};
    return `<span class="cs5 filled${s.t ? ' tau' : ''}" data-tip="${esc(m.label || s.c)}${s.t ? ' Tauforged' : ''}"><img src="${shardImg(s.c)}" width="15" height="15" alt=""></span>`;
  }).join('');
  return `<span class="ccfg-shards5" data-tip="Archon Shards" aria-label="Archon shards">${cells}</span>`;
}

function cardFor(it) {
  const card = document.createElement('article');
  card.className = 'card' + (it.owned ? ' owned' : '');
  card.appendChild(imgTile(it));
  if (it.is_new) card.insertAdjacentHTML('beforeend', `<span class="badge-new" data-new-id="${it.id}">New</span>`);
  const body = document.createElement('div'); body.className = 'card-body';
  body.innerHTML = `
    <div class="card-name ${it.is_prime ? 'prime' : ''}">${esc(it.name)}${it.is_prime ? '<span class="badge-prime">Prime</span>' : ''}${it.user_notes ? `<span class="card-item-note">${esc(it.user_notes)}</span>` : ''}</div>
    <div class="card-sub">${esc(it.category)}${it.type ? ' · ' + esc(it.type) : ''}${it.mastery_req ? ' · MR' + it.mastery_req : ''}</div>
    ${incCardChip(it)}
    ${cardExtra(it)}`;
  card.appendChild(body);

  // Bascule « Incarnon installé » (armes Incarnon possédées) : ne déclenche pas l'ouverture du modal.
  const incBtn = $('button.card-inc', body);
  if (incBtn) {
    incBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const want = !incBtn.classList.contains('on');
      try {
        await api(`/api/items/${it.id}/incarnon`, { method: 'PUT', body: { unlocked: want } });
      } catch (err) { toast(err.message); return; }
      it.incarnon = want;
      const L = incLabels(it.incarnon_innate);
      incBtn.classList.toggle('on', want);
      incBtn.setAttribute('aria-pressed', want ? 'true' : 'false');
      $('.card-inc-lbl', incBtn).textContent = want ? L.on : L.off;
      incBtn.title = want ? L.onTip : L.offTip;
      toast(want ? L.on : (it.incarnon_innate ? 'Incarnon locked' : 'Incarnon not installed'));
      refreshStats();
    });
  }

  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const own = document.createElement('label');
  own.className = 'switch energy card-own';
  own.title = it.owned ? 'Owned' : 'Not owned';
  own.innerHTML = `<input type="checkbox" ${it.owned ? 'checked' : ''}><span></span><em class="card-own-lbl">${it.owned ? 'Owned' : 'Not owned'}</em>`;
  own.addEventListener('click', (e) => e.stopPropagation());
  $('input', own).addEventListener('change', async (e) => {
    const want = e.target.checked;
    try {
      await api(`/api/items/${it.id}/ownership`, { method: 'PUT', body: { owned: want, notes: it.user_notes || '' } });
    } catch (err) {
      e.target.checked = !want; // le serveur a refusé (ex. configs existantes) : on rétablit
      toast(err.message);
      return;
    }
    it.owned = want;
    card.classList.toggle('owned', it.owned);
    own.title = it.owned ? 'Owned' : 'Not owned';
    $('em', own).textContent = it.owned ? 'Owned' : 'Not owned';
    const ex = $('.card-extra', card); if (ex) ex.outerHTML = cardExtra(it);
    toast(it.owned ? 'Marked as owned' : 'Marked as not owned');
    refreshStats();
  });
  footer.appendChild(own);

  const wiki = document.createElement('a');
  wiki.className = 'card-wiki';
  wiki.href = wikiUrl(it.name);
  wiki.target = '_blank'; wiki.rel = 'noopener noreferrer';
  wiki.title = 'Open on Warframe Wiki';
  wiki.setAttribute('aria-label', 'Open on Warframe Wiki');
  wiki.textContent = 'Wiki ↗';
  wiki.addEventListener('click', (e) => e.stopPropagation());
  footer.appendChild(wiki);

  const btn = document.createElement('button');
  btn.className = 'card-cfgbtn'; btn.textContent = '⚙ Configs';
  btn.addEventListener('click', (e) => { e.stopPropagation(); openItem(it.id); });
  footer.appendChild(btn);

  card.appendChild(footer);

  card.addEventListener('click', () => openItem(it.id));
  return card;
}

// ============ MODULAIRES (kitgun / amp / zaw / moa) ============
// Sous-arsenal d'objets ASSEMBLÉS à partir de pièces. Possession implicite. Signature visuelle :
// le « schéma d'assemblage » — les pièces reliées en chaîne, comme un plan d'établi-foundry.

let modularCache = [];
async function loadModular() {
  const data = await api('/api/modular');
  state.mainlineMajor = data.mainlineMajor;
  modularCache = data.items;
  const wrap = $('#catalog'); wrap.innerHTML = '';
  $('#catalogEmpty').hidden = true;
  wrap.appendChild(modAddCard());
  const items = modularCache.filter((m) => modularPasses(m, state.filters, false));
  for (const m of items) wrap.appendChild(modularCardFor(m));
  $('#deckCount').textContent = items.length === 1 ? '1 item' : `${items.length} items`;
  // Bug réel corrigé (2026-09-18, signalé « le point rouge de l'onglet Arsenal persiste malgré le
  // survol de tous les items ») : `loadCatalog()` (vue « All ») câble déjà `wireNewBadges` pour les
  // 2 domaines qui partagent sa grille (item + modulaire), mais CETTE fonction — le sous-filtre Type
  // dédié « Modular » (`f.slot==='Modular'`, sa PROPRE grille `#catalog`) — ne l'avait jamais fait :
  // les cartes `modularCardFor` posent bien un `.badge-new[data-new-kind="modular"]` mais rien
  // n'écoutait le survol pour l'effacer côté SERVEUR, donc `user_modular_config.is_new` restait à 1
  // indéfiniment sur cette vue précise, gardant la pastille `#arsenalNewDot` allumée sans fin.
  wireNewBadges(wrap, { modular: { url: '/api/modular-configs/seen', key: 'modularIds' } });
}

// Un modulaire passe-t-il les filtres courants ? `arsenal` = true dans la vue « All »
// (où s'appliquent aussi Prime/Owned/switches), false dans l'onglet Modular dédié.
function modularPasses(m, f, arsenal) {
  if (f.modularKind && m.kind !== f.modularKind) return false;
  const q = (f.q || '').toLowerCase();
  if (q && !(m.name.toLowerCase().includes(q) || m.parts.some((p) => (p.name || '').toLowerCase().includes(q)))) return false;
  const c = m.configs;
  if (f.configStatus === 'in_progress' && !(c.inProgress > 0)) return false;
  if (f.configStatus === 'to_build' && !(c.toBuild > 0)) return false;
  if (f.configStatus === 'done' && !(c.done > 0)) return false;
  if (f.configStatus === 'needs_update' && !(c.outdated > 0)) return false;
  if (f.configStatus === 'auto_import' && !(c.autoImport > 0)) return false;
  if (arsenal) {
    // Vue « All » : pas de variante Prime, possession implicite (jamais « missing »),
    // pas de Helminth/Shards/Incarnon → ces filtres écartent les modulaires.
    if (f.prime || f.helminth || f.shards || f.incarnon || f.owned === '0') return false;
    if (f.owned === 'configured' && !(c.total > 0)) return false;
  }
  return true;
}

// Carte « établi vide » : le geste d'assembler un nouveau modulaire.
function modAddCard() {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'card mod-add';
  card.innerHTML = `<span class="mod-add-plus" aria-hidden="true">+</span>
    <span class="mod-add-t">Build modular</span>
    <span class="mod-add-s">${esc(MODULAR_KIND_ORDER.map((k) => MODULAR_KINDS[k].label).join(' · '))}</span>`;
  card.addEventListener('click', () => openModular(null));
  return card;
}

// Chaîne d'assemblage compacte (sur la carte) : les pièces en pastilles reliées.
function modChainCompact(parts) {
  return `<div class="mod-chain">${parts.map((p) => {
    const ic = p.image_name ? `<img src="${IMG_BASE}${esc(p.image_name)}" alt="" loading="lazy">` : `<span class="mod-chip-fb">${esc(p.slot[0])}</span>`;
    return `<span class="mod-chip${p.unique_name ? '' : ' vacant'}" data-tip="${esc(p.slot)}${p.name ? ': ' + p.name : ' — empty'}">${ic}</span>`;
  }).join('<span class="mod-chip-link" aria-hidden="true"></span>')}</div>`;
}

function modularCardFor(m) {
  const meta = MODULAR_KINDS[m.kind] || { label: m.kind, where: '' };
  const card = document.createElement('article');
  card.className = 'card owned mod-card';
  card.appendChild(imgTile({ name: m.name, image_name: m.image_name }));
  if (m.is_new) card.insertAdjacentHTML('beforeend', `<span class="badge-new" data-new-id="${m.id}" data-new-kind="modular">New</span>`);
  const body = document.createElement('div'); body.className = 'card-body';
  // cardExtra réutilisé tel quel : les builds modulaires ont la même forme que les configs.
  const extra = cardExtra({ owned: true, slot: 'Modular', is_incarnon: false, configs: m.configs });
  body.innerHTML = `
    <div class="card-name">${esc(m.name)}<span class="mod-kind-badge">${esc(meta.label)}</span></div>
    ${m.is_auto_import ? `<div class="lo-auto-row"><span class="chip-auto" data-tip="Created automatically from your imported inventory file"><img src="/icons/auto-import.svg" alt=""> Auto imported</span><button type="button" class="chip-auto-confirm" data-tip="I've reviewed this modular — remove this badge" aria-label="Mark as reviewed">✓</button></div>` : ''}
    ${modChainCompact(m.parts)}
    ${extra}`;
  card.appendChild(body);
  // « Auto imported » : même geste explicite que les configs d'item / loadouts (cf. plus haut).
  body.querySelector('.chip-auto-confirm')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    await api(`/api/modular/${m.id}/auto-import`, { method: 'PUT' });
    toast('Marked as reviewed');
    loadCatalog();
  });

  const footer = document.createElement('div');
  footer.className = 'card-footer';
  const info = document.createElement('span');
  info.className = 'mod-foot-info';
  info.textContent = meta.where || meta.label;
  footer.appendChild(info);

  const del = document.createElement('button');
  del.className = 'card-cfgbtn mod-del'; del.textContent = '✕';
  del.title = 'Delete this modular';
  del.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!await confirmDialog(`Delete "${m.name}" and its builds?`, { title: 'Delete modular' })) return;
    try { await api(`/api/modular/${m.id}`, { method: 'DELETE' }); } catch (err) { toast(err.message); return; }
    toast('Modular deleted'); loadCatalog(); refreshStats();
  });
  footer.appendChild(del);

  const open = document.createElement('button');
  open.className = 'card-cfgbtn'; open.textContent = '⚙ Configs';
  open.addEventListener('click', (e) => { e.stopPropagation(); openModular(m.id); });
  footer.appendChild(open);
  card.appendChild(footer);

  card.addEventListener('click', () => openModular(m.id));
  return card;
}

// ---- Modale d'assemblage / édition d'un modulaire ----
const modModal = $('#modularModal');
let modDraft = null;        // { id|null, kind, name, notes, parts:{slot:unique_name}, _configs }
let modPartsCache = {};     // kind -> { slots, parts:{slot:[…]} }
let modOpenTray = null;     // slot dont la palette de pièces est ouverte

async function ensureParts(kind) {
  if (!modPartsCache[kind]) modPartsCache[kind] = await api(`/api/modular/parts?kind=${kind}`);
  return modPartsCache[kind];
}
function findPart(cat, slot, un) { return ((cat.parts || {})[slot] || []).find((p) => p.unique_name === un) || null; }

async function openModular(id) {
  routeModalOpened({ type: 'modular', id: id || 'new' });
  state.openModularId = id;
  if (id) {
    const data = await api('/api/modular');
    state.mainlineMajor = data.mainlineMajor;
    const m = data.items.find((x) => x.id === id);
    // Rejeté (pas juste un toast) : l'id peut venir de l'URL → le routeur doit pouvoir nettoyer.
    if (!m) throw new Error('This modular no longer exists.');
    modDraft = { id, kind: m.kind, name: m.name, notes: m.notes || '', parts: {}, _configs: m.configs, primaryPartId: null, baseStats: m.base_stats || null };
    // Badge "new" des configs (2026-09-11) : ouvrir la fiche = "vu", efface le signal serveur
    // sans attendre (optimiste, comme le reste du site) — évite une requête si rien à effacer.
    if (m.configs?.list?.some((c) => c.is_new)) {
      api('/api/modular-configs/seen', { method: 'PUT', body: { modularIds: [id] } }).catch(() => {});
      document.dispatchEvent(new CustomEvent('newbadges:cleared'));
    }
    // Riven de Kitgun (Chamber) / Zaw (Strike) — cf. rivenOptionsForItem : la pièce PRINCIPALE
    // (toujours le 1ᵉʳ slot de MODULAR_KINDS[kind].slots) porte la disposition, si assemblée.
    const primarySlot = MODULAR_KINDS[m.kind]?.slots[0];
    for (const p of m.parts) {
      if (p.unique_name) modDraft.parts[p.slot] = p.unique_name;
      if (p.slot === primarySlot) modDraft.primaryPartId = p.modular_part_id || null;
    }
  } else {
    modDraft = { id: null, kind: 'kitgun', name: '', notes: '', parts: {}, _configs: { list: [] }, primaryPartId: null, baseStats: null };
  }
  modOpenTray = null;
  await ensureParts(modDraft.kind);
  // Contexte pour configCard : les builds modulaires (pas une Warframe, pas d'Incarnon).
  state.openItemSlot = 'Modular';
  state.openModularKind = modDraft.kind;
  state.openModularPrimaryPartId = modDraft.primaryPartId;
  state.openItemIncarnon = null;
  state.openItemIncarnonInstalled = false;
  // Modulaires assemblés : aucune polarité native connue (pas de catalogue WFCD dédié) —
  // le build creator ne pré-remplit aucun slot pour eux (cf. state.openItemPolarities).
  state.openItemPolarities = [];
  state.openItemExilusPolarity = null;
  // Stats de combat (2026-08-31, demandé « recap des stats… avec les stats qui changent selon
  // les mods ») : Kitgun/Zaw assemblés portent désormais un base_stats calculé serveur (Chamber+
  // Grip+Loader / Strike+Grip, cf. resolveModular/src/modular-combat.mjs) — null si pièce(s) pas
  // encore assemblée(s), ou pour amp/moa/hound (hors données wiki, panneau masqué comme avant).
  state.openItemBaseStats = modDraft.baseStats;
  state.openCtx = { cfgBase: '/api/modular-configs', reload: () => openModular(state.openModularId).catch((e) => toast(e.message)) };
  renderModularModal();
  modModal.hidden = false;
}
// Fermeture en deux temps : `…Dom` ne touche QUE l'écran (appelé par le routeur, idempotent),
// `closeModular` y ajoute la navigation (appelé par l'utilisateur : croix, backdrop, Échap).
function closeModularDom() {
  if (modModal.hidden) return;
  modModal.hidden = true; state.openModularId = null; loadCatalog(); refreshStats();
  // Éditeur de Loadout resté ouvert DESSOUS (slot Amp, « Open <build> ↗ » → openModular, cf.
  // renderLoadoutPicker) : même retour en place que closeModalDom pour la fiche item — l'Amp a pu
  // être renommé/reconfiguré pendant la visite.
  if (!loModal.hidden) refreshLoadoutAfterBuild();
}
function closeModular() { if (!modModal.hidden) { closeModularDom(); routeModalClosed(); } }

// Le schéma d'assemblage : une ardoise par slot (icône-nœud + nom), reliées par une ligne
// d'énergie. Cliquer un slot ouvre sa palette de pièces. C'est l'élément signature.
function modSchematicHTML() {
  const meta = MODULAR_KINDS[modDraft.kind];
  const cat = modPartsCache[modDraft.kind] || { parts: {} };
  return `<div class="mod-schematic">${meta.slots.map((slot, i) => {
    const un = modDraft.parts[slot];
    const part = un ? findPart(cat, slot, un) : null;
    const tileIc = part && part.image_name ? `<img src="${IMG_BASE}${esc(part.image_name)}" alt="">` : `<span class="mod-slot-fb">${esc(slot[0])}</span>`;
    const opts = (cat.parts || {})[slot] || [];
    return `
      <div class="mod-slot${i ? ' linked' : ''}" data-slot="${esc(slot)}">
        <button type="button" class="mod-slot-tile${part ? '' : ' vacant'}${modOpenTray === slot ? ' open' : ''}" data-slot="${esc(slot)}" aria-expanded="${modOpenTray === slot}">
          <span class="mod-slot-ic">${tileIc}</span>
          <span class="mod-slot-txt"><span class="mod-slot-key">${esc(slot)}</span><span class="mod-slot-name">${part ? esc(part.name) : 'Choose a part…'}</span></span>
          <span class="mod-slot-caret" aria-hidden="true"></span>
        </button>
        <div class="mod-tray" data-slot="${esc(slot)}"${modOpenTray === slot ? '' : ' hidden'}>
          ${opts.length ? opts.map((o) => `
            <button type="button" class="mod-opt${o.unique_name === un ? ' sel' : ''}" data-slot="${esc(slot)}" data-un="${esc(o.unique_name)}" data-tip="${esc(o.name)}${o.mastery_req ? ' · MR' + o.mastery_req : ''}">
              <span class="mod-opt-ic">${o.image_name ? `<img src="${IMG_BASE}${esc(o.image_name)}" alt="" loading="lazy">` : `<span class="mod-slot-fb">${esc(slot[0])}</span>`}</span>
              <span class="mod-opt-name">${esc(o.name)}</span>
            </button>`).join('') : '<p class="empty">No parts in catalog.</p>'}
        </div>
      </div>`;
  }).join('')}</div>`;
}

async function saveModularMeta() {
  if (!modDraft.id) return;
  await api(`/api/modular/${modDraft.id}`, { method: 'PUT', body: { name: modDraft.name, parts: modDraft.parts, notes: modDraft.notes } });
}

async function assembleModular() {
  let r;
  try { r = await api('/api/modular', { method: 'POST', body: { kind: modDraft.kind, name: modDraft.name, parts: modDraft.parts } }); }
  catch (e) { toast(e.message); return; }
  toast('Assembled'); refreshStats();
  openModular(r.id); // bascule en mode édition (on peut désormais attacher des builds)
}

function renderModularModal() {
  const isEdit = !!modDraft.id;
  const meta = MODULAR_KINDS[modDraft.kind];
  const cat = modPartsCache[modDraft.kind] || { parts: {} };
  const primaryUn = modDraft.parts[meta.slots[0]];
  const primaryPart = primaryUn ? findPart(cat, meta.slots[0], primaryUn) : null;
  $('#modImg').replaceWith(Object.assign(imgTile({ name: modDraft.name || meta.label, image_name: primaryPart ? primaryPart.image_name : null }, 'modal-img'), { id: 'modImg' }));
  $('#modTitle').textContent = isEdit ? (modDraft.name || meta.label) : `Build a ${meta.label}`;
  $('#modMeta').textContent = isEdit ? `${meta.label} · ${meta.where}` : `Pick the parts · assemble at ${meta.where}`;

  const kindPick = isEdit ? '' : `
    <div class="seg mod-kindpick" role="group" aria-label="Modular type">
      ${MODULAR_KIND_ORDER.map((k) => `<button type="button" data-k="${k}" class="${k === modDraft.kind ? 'on' : ''}">${esc(MODULAR_KINDS[k].label)}</button>`).join('')}
    </div>`;
  const nameSuggest = primaryPart ? primaryPart.name : meta.label;
  const nameField = `<label class="mod-field"><span>Name</span><input class="mod-name" type="text" maxlength="80" value="${esc(modDraft.name)}" placeholder="${esc(nameSuggest)}"></label>`;

  const builds = isEdit ? `
    <div class="mod-builds">
      <div class="cfg-head"><h3>Builds</h3><button class="btn primary mod-addbuild">+ Add build</button></div>
      <div id="modConfigList" class="cfg-list"></div>
      <button type="button" class="mod-delete">Delete this ${esc(meta.label)}</button>
    </div>` : `
    <button type="button" class="btn primary mod-assemble">Assemble ${esc(meta.label)}</button>
    <p class="mod-hint">Assemble it, then track your builds on it.</p>`;

  $('#modBody').innerHTML = `${kindPick}${nameField}${modSchematicHTML()}${builds}`;

  // Type (création) : change le kind, repart de zéro sur les pièces.
  $$('.mod-kindpick button', modModal).forEach((b) => b.addEventListener('click', async () => {
    if (b.dataset.k === modDraft.kind) return;
    modDraft.kind = b.dataset.k; modDraft.parts = {}; modOpenTray = null;
    await ensureParts(modDraft.kind);
    renderModularModal();
  }));

  // Nom : suivi en direct (préservé au re-render) ; persistance en édition au blur.
  const nameI = $('.mod-name', modModal);
  nameI.addEventListener('input', () => { modDraft.name = nameI.value; });
  nameI.addEventListener('change', () => { if (modDraft.id) saveModularMeta().catch((e) => toast(e.message)); });

  // Ardoise de slot : ouvre/ferme sa palette (une seule ouverte).
  $$('.mod-slot-tile', modModal).forEach((t) => t.addEventListener('click', () => {
    const slot = t.dataset.slot;
    const willOpen = modOpenTray !== slot;
    modOpenTray = willOpen ? slot : null;
    $$('.mod-tray', modModal).forEach((x) => { x.hidden = x.dataset.slot !== modOpenTray; });
    $$('.mod-slot-tile', modModal).forEach((x) => {
      const on = x.dataset.slot === modOpenTray;
      x.classList.toggle('open', on); x.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
  }));

  // Choix d'une pièce : remplit le slot, persiste (édition), re-render (image/nom suggéré).
  $$('.mod-opt', modModal).forEach((o) => o.addEventListener('click', async () => {
    modDraft.parts[o.dataset.slot] = o.dataset.un;
    modOpenTray = null;
    if (modDraft.id) {
      // Re-fetch complet (pas juste renderModularModal) : le base_stats calculé serveur (Chamber/
      // Strike+Grip+Loader) doit se réactualiser dès qu'une pièce change, sinon le panneau de
      // stats reste sur l'ancienne pièce jusqu'à fermeture/réouverture de la modale.
      try { await saveModularMeta(); await openModular(modDraft.id); } catch (e) { toast(e.message); }
      return;
    }
    renderModularModal();
  }));

  if (!isEdit) {
    $('.mod-assemble', modModal).addEventListener('click', assembleModular);
  } else {
    $('.mod-addbuild', modModal).addEventListener('click', async () => {
      const latest = state.lines.find((l) => l.latest);
      const r = await api(`/api/modular/${modDraft.id}/configs`, { method: 'POST', body: { build_version: latest ? latest.value : null } });
      state.activeConfigId = r.id; // ouvre directement le nouvel onglet
      openModular(modDraft.id);
    });
    $('.mod-delete', modModal).addEventListener('click', async () => {
      if (!await confirmDialog(`Delete "${modDraft.name || meta.label}" and its builds?`, { title: 'Delete modular' })) return;
      await api(`/api/modular/${modDraft.id}`, { method: 'DELETE' });
      toast('Modular deleted'); closeModular();
    });
    const list = $('#modConfigList', modModal);
    const cfgs = (modDraft._configs && modDraft._configs.list) || [];
    renderConfigTabs(list, cfgs, 'No build yet. Add one to track a loadout.');
  }
}

$('#modularClose').addEventListener('click', closeModular);
modModal.addEventListener('click', (e) => { if (e.target === modModal) closeModular(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modModal.hidden) closeModular(); });

// ============ LOADOUTS ============
// Presets d'arsenal façon in-game : une Warframe + ses armes + compagnon (banque « Arsenal ») et
// l'Arch-Gun seul (banque « Arch-Gun » — Archwing-frame/Arch-Melee retirés, pas d'arcane à
// agréger). Chaque slot pointe un objet POSSÉDÉ + optionnellement un
// de ses builds (mémoire de Config A/B/C du jeu). Vit dans app.js (couplé à openItem / activateTab /
// catalogue), comme loadHome. Données via routes/loadouts.mjs ; rack signature en classes .lo-*.
// L'ordre des banques/slots DOIT rester aligné sur src/loadout.mjs (LOADOUT_SLOTS).
// `companionWeaponPool`/`sentinelWeaponPool` — miroir front de src/loadout.mjs (2026-09-07, cf.
// commentaire là-bas pour le détail et la source du classement) : petites fonctions PURES, dupliquées
// à la main (règle du projet, pas d'import de src/ côté front — cf. LOADOUT_SLOTS/LOADOUT_BANKS
// déjà miroités ci-dessous). Servent à activer/filtrer le slot `companion_weapon` côté éditeur.
function companionWeaponPool(companionKind) {
  if (companionKind === 'hound') return 'hound';
  if (companionKind === 'Sentinel' || companionKind === 'moa') return 'shared';
  return null;
}
function sentinelWeaponPool(uniqueName) {
  if (typeof uniqueName !== 'string') return null;
  if (uniqueName.includes('/ZanukaPets/')) return 'hound';
  if (uniqueName.includes('/Sentinels/SentinelWeapons/') || uniqueName.includes('/MoaPets/')) return 'shared';
  return null;
}
// Pool d'un objet companion DÉJÀ résolu (item du picker OU item resolveLoadout — même forme dans
// les 2 cas : `category`/`isModular`/`modularKind`, cf. server.mjs) — factorisé car consommé à la
// fois par l'éditeur (loCompanionWeaponPool) et par le rail de la carte repliée (loGearRail).
function companionKindPool(companionItem) {
  if (!companionItem) return null;
  return companionWeaponPool(companionItem.isModular ? companionItem.modularKind : companionItem.category);
}
const LOADOUT_BANKS = [
  { label: 'Arsenal', slots: [
    { key: 'warframe', label: 'Warframe', abbr: 'WF' },
    // primary/secondary/melee HYBRIDES (2026-09-08, signalé « les modulars ne s'ajoutent pas dans
    // les loadouts, ex. le zaw dans mon loadout Chroma ») : Kitgun/Zaw assemblés, miroir front de
    // src/loadout.mjs — `modularKinds` documentaire ici (le picker est entièrement piloté par la
    // réponse server-filtrée de `/api/loadouts/options`, le grip class Primary/Secondary d'un
    // Kitgun n'est filtré QUE côté serveur, jamais recalculé ici).
    { key: 'primary', label: 'Primary', abbr: 'PR', modularKinds: ['kitgun'] },
    { key: 'secondary', label: 'Secondary', abbr: 'SE', modularKinds: ['kitgun'] },
    { key: 'melee', label: 'Melee', abbr: 'ME', modularKinds: ['zaw'] },
    { key: 'companion', label: 'Companion', abbr: 'CO', modularKinds: ['hound', 'moa'] },
    // 'companion_weapon' (2026-09-07, demandé « pouvoir mettre une arme de sentinel dans le
    // loadout seulement quand le loadout comporte une sentinel/moa/hound ») : item catalogue
    // NORMAL, mais dont la VALIDITÉ dépend du compagnon choisi juste au-dessus (cf.
    // loCompanionWeaponPool/renderLoadoutEditor plus bas — inerte/filtré si aucun pool).
    { key: 'companion_weapon', label: 'Companion Weapon', abbr: 'CW' }] },
  { label: 'Arch-Gun', slots: [
    { key: 'archgun', label: 'Arch-Gun', abbr: 'AG' }] },
  // Focus School + Amp regroupés (Operator/Drifter gear, tous deux utilisés en Transference —
  // 2026-09-04, demandé « ajoute un emplacement pour les Amps dans loadout warframe ») : `amp`
  // seul porte `modularKinds` (PAS un item catalogue — un Amp assemblé, `user_modular` kind='amp',
  // cf. src/loadout.mjs) → `LOADOUT_SLOT_META['amp'].modularKinds` piloté ici, lu par
  // persistLoadout/loSlotClick pour router vers modular_id/openModular au lieu de item_id/openItem.
  { label: 'Operator', slots: [
    { key: 'focus', label: 'Focus School', abbr: 'FO' },
    { key: 'amp', label: 'Amp', abbr: 'AM', modularKinds: ['amp'] }] },
];
const LOADOUT_SLOT_META = Object.fromEntries(LOADOUT_BANKS.flatMap((b) => b.slots).map((s) => [s.key, s]));
// Slots du rail (tout sauf la pièce héros de la carte, cf. loHeroKeyFor). Arch-Gun fait partie du
// même rail que le reste (2026-07-16, reproché sur l'éditeur ET la carte repliée). Déclaré ICI
// (remonté du bas du fichier, 2026-09-05) : COMBINED_LOADOUT_RAIL en a besoin plus bas, `const`
// n'est pas hissé (TDZ) — garder cette déclaration AVANT tout ce qui la consomme.
const LOADOUT_RAIL = ['primary', 'secondary', 'melee', 'companion', 'companion_weapon', 'archgun', 'focus', 'amp'];

// Loadout VÉHICULE (2026-09-04, demandé « un loadout de véhicule (archwing/necramech/kdrive) »,
// K-Drive écarté — non catalogué) : miroir front de VEHICLE_LOADOUT_SLOTS (src/loadout.mjs). Pas
// de récap de stats (Vehicle n'a ni double-forme ni Helminth ni companion à agréger) : les
// fonctions qui en dépendent (renderLoadoutRecap) restent scopées au kind 'warframe' seul.
// 5ᵉ slot `necramechgun` (2026-09-06, signalé sur capture in-game réelle « il manque l'archgun en
// necramech ») : miroir front du 5ᵉ slot ajouté à VEHICLE_LOADOUT_SLOTS (src/loadout.mjs, cf.
// commentaire dédié là-bas pour la source du champ DE `h`).
const VEHICLE_LOADOUT_BANKS = [
  { label: 'Vehicles', slots: [
    { key: 'archframe', label: 'Archwing', abbr: 'AW' }, { key: 'archgun', label: 'Arch-Gun', abbr: 'AG' },
    { key: 'archmelee', label: 'Arch-Melee', abbr: 'AM' }, { key: 'necramech', label: 'Necramech', abbr: 'NM' },
    { key: 'necramechgun', label: 'Arch-Gun (Necramech)', abbr: 'NG' }] },
];
const VEHICLE_LOADOUT_SLOT_META = Object.fromEntries(VEHICLE_LOADOUT_BANKS.flatMap((b) => b.slots).map((s) => [s.key, s]));
const VEHICLE_LOADOUT_RAIL = ['archgun', 'archmelee', 'necramech', 'necramechgun']; // archframe = héros de la carte, comme warframe

// Loadout COMBINÉ (2026-09-05, demandé « je veux la possibilité de faire un loadout listant les
// éléments d'un loadout warframe + vehicles dans le même — pas une liste des deux premiers tabs »)
// : miroir front de COMBINED_LOADOUT_SLOTS (src/loadout.mjs) — les 8 slots Arsenal/Operator de
// LOADOUT_BANKS TELS QUELS (mêmes clés, un loadout Combined et un loadout Warframe partagent le
// même vocabulaire pour cette moitié) + une 4ᵉ banque « Vehicles » aux clés PRÉFIXÉES `veh_*`
// (jamais `archgun`/etc. nus — collision avec l'Arch-Gun de l'Arsenal sinon, cf. commentaire de
// COMBINED_LOADOUT_SLOTS). Héros de carte = 'warframe' (loHeroKeyFor par défaut, pas de cas
// spécial ici) → `veh_archframe` doit donc figurer dans le rail (contrairement à Vehicle seul, où
// `archframe` EST le héros et sort du rail).
const COMBINED_LOADOUT_BANKS = [
  ...LOADOUT_BANKS,
  { label: 'Vehicles', slots: [
    { key: 'veh_archframe', label: 'Archwing', abbr: 'AW' }, { key: 'veh_archgun', label: 'Arch-Gun', abbr: 'AG' },
    { key: 'veh_archmelee', label: 'Arch-Melee', abbr: 'AM' }, { key: 'veh_necramech', label: 'Necramech', abbr: 'NM' },
    { key: 'veh_necramechgun', label: 'Arch-Gun (Necramech)', abbr: 'NG' }] },
];
const COMBINED_LOADOUT_SLOT_META = Object.fromEntries(COMBINED_LOADOUT_BANKS.flatMap((b) => b.slots).map((s) => [s.key, s]));
const COMBINED_LOADOUT_RAIL = [...LOADOUT_RAIL, 'veh_archframe', 'veh_archgun', 'veh_archmelee', 'veh_necramech', 'veh_necramechgun'];

// Sélectionne le bon jeu de définitions selon le `kind` d'un loadout (résolu, `lo.kind`) ou du
// brouillon en cours d'édition (`loDraft.kind`) — TOUTE la mécanique d'éditeur/carte/picker déjà
// écrite pour 'warframe' reste générique (elle ne lit que def.key/label/abbr/modularKind), seuls
// CES 3 helpers changent selon le kind, pas la logique elle-même.
function loBanksFor(kind) { return kind === 'vehicle' ? VEHICLE_LOADOUT_BANKS : kind === 'combined' ? COMBINED_LOADOUT_BANKS : LOADOUT_BANKS; }
function loMetaFor(kind) { return kind === 'vehicle' ? VEHICLE_LOADOUT_SLOT_META : kind === 'combined' ? COMBINED_LOADOUT_SLOT_META : LOADOUT_SLOT_META; }
function loRailFor(kind) { return kind === 'vehicle' ? VEHICLE_LOADOUT_RAIL : kind === 'combined' ? COMBINED_LOADOUT_RAIL : LOADOUT_RAIL; }
function loHeroKeyFor(kind) { return kind === 'vehicle' ? 'archframe' : 'warframe'; }

let loadoutCache = [];
// Onglet actif du sous-nav Loadouts ('warframe'|'vehicle'|'combined') — filtre de VUE persisté
// comme les autres wf_* (pas une destination routée, cf. commentaire de #loKindNav, index.html).
// 'combined' est un VRAI kind depuis 2026-09-05 (demandé « un loadout listant warframe+vehicles
// dans le même, pas une liste des deux premiers tabs ») — plus le "kind=null, mélange en lecture
// seule des 2 autres kinds" d'avant cette date.
let loActiveKind = (() => {
  const v = localStorage.getItem('wf_lo_kind');
  return v === 'vehicle' || v === 'combined' ? v : 'warframe';
})();

async function loadLoadouts(kind = loActiveKind) {
  loActiveKind = kind;
  const data = await api(`/api/loadouts?kind=${kind}`);
  loadoutCache = data.items || [];
  $('#loadoutStats').innerHTML = loStatsHTML(loadoutCache);
  const grid = $('#loadoutGrid'); grid.innerHTML = '';
  grid.appendChild(loAddCard(kind)); // Combined a désormais sa propre carte « + », comme les 2 autres.
  for (const lo of loadoutCache) grid.appendChild(loadoutCardFor(lo));
  $('#loadoutEmpty').hidden = loadoutCache.length > 0;
}
// Reflète loActiveKind sur le sous-nav (bouton `.on` + attribut réel du DOM, restauré au boot
// avant tout fetch — évite un flash "Warframe" puis bascule si l'utilisateur avait choisi Vehicle).
function syncLoKindNav() {
  $$('#loKindNav button').forEach((b) => b.classList.toggle('on', b.dataset.kind === loActiveKind));
}
syncLoKindNav();
$('#loKindNav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-kind]');
  if (!b || b.classList.contains('on')) return;
  const kind = b.dataset.kind;
  localStorage.setItem('wf_lo_kind', kind);
  loActiveKind = kind; // mémorisé même si l'éditeur est ouvert (grid pas re-rendue tant qu'il l'est)
  syncLoKindNav();
  if (!$('#loadoutModal').hidden) return; // éditeur ouvert : la bascule prendra effet à sa fermeture
  loadLoadouts(kind);
});

// Grappe de jauges (grammaire HUD .statbar/.stat) : presets + slots équipés.
function loStatsHTML(list) {
  const slotsFilled = list.reduce((n, lo) => n + lo.filled, 0);
  const cell = (n, l, mod = '') => `<div class="stat${mod ? ' ' + mod : ''}"><div class="n">${n}</div><div class="l">${l}</div></div>`;
  return cell(list.length, 'Loadouts') + cell(slotsFilled, 'Slots equipped', 'owned');
}

// Carte « nouveau loadout » : le geste de forger un preset. `kind` fixe le sous-nav qui l'a créée
// (Vehicle depuis l'onglet Vehicle) — immuable ensuite (cf. routes/loadouts.mjs).
function loAddCard(kind) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'lo-card lo-add';
  card.innerHTML = kind === 'vehicle'
    ? `<span class="lo-add-plus" aria-hidden="true">+</span>
    <span class="lo-add-t">New vehicle loadout</span>
    <span class="lo-add-s">Archwing · Arch-Gun · Arch-Melee · Necramech</span>`
    : kind === 'combined'
    ? `<span class="lo-add-plus" aria-hidden="true">+</span>
    <span class="lo-add-t">New combined loadout</span>
    <span class="lo-add-s">Warframe · weapons · companion · vehicles</span>`
    : `<span class="lo-add-plus" aria-hidden="true">+</span>
    <span class="lo-add-t">New loadout</span>
    <span class="lo-add-s">Warframe · weapons · companion</span>`;
  card.addEventListener('click', () => openLoadoutEditor(null, kind));
  return card;
}

// Le rail signature : une hairline d'énergie verticale d'où pend chaque pièce (armes + compagnon +
// Arch-Gun, ou pour un loadout Vehicle : Arch-Gun/Arch-Melee/Necramech). Chaque rangée = nœud
// d'énergie sur la spine + vignette de l'objet (reconnaissance visuelle façon Arsenal in-game,
// parité avec l'éditeur) + libellé/nom + losange de statut de build. Rangée remplie cliquable →
// fiche objet.
function loGearRail(lo) {
  const bySlot = Object.fromEntries(lo.slots.map((s) => [s.key, s]));
  const rail = document.createElement('div'); rail.className = 'lo-rail';
  const meta = loMetaFor(lo.kind);
  // Clés synthétiques (2026-09-06) : arme exaltée de la Warframe/du Necramech, ajoutée par le
  // serveur (`resolveLoadout`/`exaltedLoadoutSlots`) UNIQUEMENT si ce loadout en a une — jamais
  // dans `loRailFor` (liste STATIQUE par kind), donc listée ici depuis `lo.slots` lui-même.
  // companion_weapon (2026-09-07, demandé « affiche le slot... que si l'un des 3 est équipé en
  // tant que companion ») : masqué de la carte repliée AUSSI, même règle que l'éditeur.
  const cwPool = companionKindPool(bySlot.companion && bySlot.companion.item);
  const railKeys = [...loRailFor(lo.kind), ...lo.slots.filter((s) => s.synthetic).map((s) => s.key)]
    .filter((key) => key !== 'companion_weapon' || cwPool);
  for (const key of railKeys) {
    const def = meta[key] || { key, label: bySlot[key]?.label || key };
    const s = bySlot[key];
    const it = s && s.item;
    const cfg = s && s.config;
    const row = document.createElement('div');
    row.className = `lo-grow${it ? ' set' : ''}`;
    row.title = it ? `${def.label}: ${it.name}${cfg ? ' · ' + cfg.name : ''} — view` : `${def.label} — empty`;
    // Amp (it.isModular) : même geste « cliquer = voir/éditer », mais ouvre l'éditeur MODULAIRE
    // (openModular) plutôt que la fiche item — data-modular distingue les deux au clic délégué.
    if (it) { row.dataset.item = it.id; if (it.isModular) row.dataset.modular = '1'; row.setAttribute('role', 'button'); row.tabIndex = 0; }

    const thumb = it ? imgTile(it, 'lo-gthumb') : (() => {
      const e = document.createElement('div'); e.className = 'lo-gthumb vacant'; return e;
    })();
    // Pastille de statut de build en coin de la vignette (même grammaire que le pip du portrait
    // Warframe) : plein or/ok=fait ou wip, creux bleu=à faire.
    if (cfg) {
      const pip = document.createElement('span');
      pip.className = `lo-gpip ${loBuildDotCls(cfg.status)}`;
      pip.title = `${cfg.name}${cfg.build_version ? ' · ' + cfg.build_version : ''}`;
      thumb.appendChild(pip);
    }
    row.appendChild(thumb);

    const txt = document.createElement('div'); txt.className = 'lo-gtext';
    txt.innerHTML = `<span class="lo-glabel">${esc(def.label)}</span>` +
      `<span class="lo-gname${it ? (it.is_prime ? ' prime' : '') : ' vac'}">${it ? esc(it.name) : 'Empty'}</span>` +
      (cfg ? `<span class="lo-gcfg">${esc(cfg.name)}</span>` : '');
    row.appendChild(txt);
    rail.appendChild(row);
  }
  return rail;
}

function loadoutCardFor(lo) {
  const card = document.createElement('article');
  card.className = 'lo-card';
  // Pièce héros de la carte : Warframe (kind='warframe') ou frame Archwing (kind='vehicle',
  // cf. loHeroKeyFor) — même patron des deux côtés, seul le slot ciblé change.
  const wf = lo.slots.find((s) => s.key === loHeroKeyFor(lo.kind));
  const wfItem = wf && wf.item;
  const wfCfg = wf && wf.config;

  // Suppression (révélée au survol).
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'lo-del'; del.textContent = '✕';
  del.title = 'Delete loadout'; del.setAttribute('aria-label', `Delete ${lo.name}`);
  del.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!await confirmDialog(`Delete "${lo.name}"?`, { title: 'Delete loadout' })) return;
    try { await api(`/api/loadouts/${lo.id}`, { method: 'DELETE' }); } catch (err) { toast(err.message); return; }
    toast('Loadout deleted'); loadLoadouts();
  });
  card.appendChild(del);

  // Plaque : portrait Warframe en héros (+ losange de build de la frame) + identité + jauge.
  const plate = document.createElement('div'); plate.className = 'lo-plate';
  const hero = imgTile({ name: lo.name, image_name: lo.icon }, 'lo-hero');
  // Portrait Warframe cliquable → fiche objet (parité avec les rangées du rail : la frame
  // s'édite comme les autres pièces, sans changer d'onglet).
  const heroLabel = loMetaFor(lo.kind)[loHeroKeyFor(lo.kind)]?.label || 'Warframe';
  if (wfItem) {
    hero.dataset.item = wfItem.id; hero.setAttribute('role', 'button'); hero.tabIndex = 0;
    hero.title = `${heroLabel}: ${wfItem.name} — view`;
  }
  if (wfCfg) {
    const pip = document.createElement('span');
    pip.className = `lo-hero-pip ${loBuildDotCls(wfCfg.status)}`;
    pip.title = `${heroLabel} build: ${wfCfg.name}`;
    hero.appendChild(pip);
  }
  plate.appendChild(hero);
  const idz = document.createElement('div'); idz.className = 'lo-id';
  const pct = Math.round((lo.filled / lo.total) * 100);
  const full = lo.filled >= lo.total;
  idz.innerHTML = `<div class="lo-name" tabindex="0" role="button" data-tip="Click to rename">${esc(lo.name)}</div>
    ${lo.is_auto_import ? `<div class="lo-auto-row"><span class="chip-auto" data-tip="Created automatically from your imported inventory file"><img src="/icons/auto-import.svg" alt=""> Auto imported</span><button type="button" class="chip-auto-confirm" data-tip="I've reviewed this loadout — remove this badge" aria-label="Mark as reviewed">✓</button></div>` : ''}
    <div class="lo-meter${full ? ' full' : ''}"><span class="lo-meter-t">${full ? 'Complete' : `<b>${lo.filled}</b> / ${lo.total} gear`}</span><span class="lo-meter-bar"><i></i></span></div>`;
  idz.querySelector('.lo-meter-bar > i').style.width = pct + '%';
  // Renommage en ligne : cliquer (ou Entrée) le nom le transforme en champ (façon Arsenal en jeu).
  const nameEl = idz.querySelector('.lo-name');
  nameEl.addEventListener('click', (e) => { e.stopPropagation(); startLoadoutRename(lo, nameEl); });
  nameEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); startLoadoutRename(lo, nameEl); } });
  // « Auto imported » : même geste explicite que les configs d'item (cf. plus haut).
  idz.querySelector('.chip-auto-confirm')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    await api(`/api/loadouts/${lo.id}/auto-import`, { method: 'PUT' });
    toast('Marked as reviewed');
    loadLoadouts();
  });
  plate.appendChild(idz);
  card.appendChild(plate);

  card.appendChild(loGearRail(lo));

  // Carte = inspection : cliquer une rangée remplie ouvre la fiche objet en modale, SANS changer
  // d'onglet (on reste sur Loadouts) ; le reste de la carte ouvre l'éditeur du loadout.
  card.addEventListener('click', (e) => {
    const el = e.target.closest('[data-item]');
    if (el) { el.dataset.modular ? openModular(+el.dataset.item) : openItem(+el.dataset.item); return; }
    openLoadoutEditor(lo.id);
  });
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = e.target.closest('[data-item]');
    if (el) { e.preventDefault(); el.dataset.modular ? openModular(+el.dataset.item) : openItem(+el.dataset.item); }
  });
  return card;
}

// Reconstruit le payload de slots depuis un loadout résolu (pour un PUT name-only qui ne doit
// pas effacer l'équipement : le serveur fait un remplacement complet des slots). Forme API
// (`{item_id|modular_id, config_id}`, cf. shapeLoadoutSlots server.mjs) — PAS la forme interne de
// `loDraft.slots` (`{item_id, isModular, config_id}`, cf. loBuildSaveBody juste en dessous et le
// clic du picker) : les deux se distinguent UNIQUEMENT par le nom de champ modulaire, ne jamais
// assigner le résultat de CETTE fonction directement à `loDraft.slots` (cf. loDraftSlotsFromResolved).
function loResolvedToSlots(lo) {
  const s = {};
  for (const x of lo.slots) if (x.item) {
    s[x.key] = x.item.isModular
      ? { modular_id: x.item.id, config_id: x.config ? x.config.id : null }
      : { item_id: x.item.id, config_id: x.config ? x.config.id : null };
  }
  return s;
}

// Même conversion que `loResolvedToSlots` mais vers la forme INTERNE de `loDraft.slots`
// (`{item_id, isModular, config_id}`, forme unique utilisée par le picker/loOptionItem/loGearRail/
// loBuildSaveBody — jamais `modular_id` comme nom de champ dans `loDraft`, seulement à la
// sérialisation vers l'API). BUG RÉEL corrigé (2026-09-08, signalé « je ne vois pas le Zaw sur le
// build de mon Chroma quand je le sélectionne » — le raccourci "copier depuis" d'un Combined) :
// `loDraft.slots = loResolvedToSlots(loadout)` posait `{modular_id}` directement dans `loDraft`,
// où tout le reste du code lit `sel.item_id`/`sel.isModular` — un slot modulaire copié depuis le
// loadout lié (Zaw/Kitgun/Amp/Hound/MOA) se retrouvait donc avec `item_id` UNDEFINED, traité comme
// vide partout (picker, rail, éditeur), alors que la sauvegarde serveur restait déjà correcte.
// Porte aussi `label`/`image_name`/`synthetic` (armes exaltées, cf. `openLoadoutEditor`) — SANS ça
// une exaltée liée via ce même raccourci (Arquebex/Ironbride sur un Necramech lié) disparaîtrait du
// récap (`syntheticEntries` filtre sur `s.synthetic`) alors qu'elle survit à un simple rechargement.
function loDraftSlotsFromResolved(lo) {
  const s = {};
  for (const x of lo.slots) if (x.item) {
    s[x.key] = { item_id: x.item.id, config_id: x.config ? x.config.id : null, isModular: !!x.item.isModular, label: x.synthetic ? x.label : undefined, image_name: x.synthetic ? x.item.image_name : undefined, synthetic: !!x.synthetic };
  }
  return s;
}

// Renommage en ligne d'un loadout depuis sa carte : remplace le nom par un champ, valide à
// Entrée/blur (Échap annule). Conserve l'équipement (slots renvoyés tels quels).
function startLoadoutRename(lo, nameEl) {
  const input = document.createElement('input');
  input.className = 'lo-name-edit'; input.type = 'text'; input.maxLength = 80; input.value = lo.name;
  nameEl.replaceWith(input);
  input.focus(); input.select();
  input.addEventListener('click', (e) => e.stopPropagation());
  let done = false;
  const commit = async (save) => {
    if (done) return; done = true;
    const val = input.value.trim();
    if (save && val && val !== lo.name) {
      try { await api(`/api/loadouts/${lo.id}`, { method: 'PUT', body: { name: val, slots: loResolvedToSlots(lo) } }); toast('Loadout renamed'); }
      catch (e) { toast(e.message); }
    }
    loadLoadouts();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
  });
  input.addEventListener('blur', () => commit(true));
}

// ---- Éditeur de loadout ----
const loModal = $('#loadoutModal');
let loDraft = null;          // { id|null, name, slots: { key: {item_id, config_id} } }
let loOptionsCache = {};     // key -> [ { id, name, image_name, …, configs:[…] } ] (objets possédés)
let loPickerKey = null;      // slot dont le sélecteur plein-panneau est ouvert (null = vue éditeur)
let loSaveTimer = null;      // debounce de la sauvegarde auto
let loSaving = false;        // requête de sauvegarde en vol (sérialise POST→PUT)
let loPending = false;       // mutation survenue pendant une requête → re-save au retour
let loSaveState = 'saved';   // saved | saving | dirty | error (pilote l'indicateur du footer)
let loPickQuery = '';        // recherche du picker — état MODULE : survit à un re-render en place
let loPickPrime = '';        // filtre Prime du picker, idem ('' | '1' | '0')
// Loadouts Warframe/Vehicle EXISTANTS, pour le raccourci "copier depuis" de l'éditeur Combined
// (2026-09-05, demandé « je veux pouvoir sélectionner un loadout warframe et un loadout vehicles
// déjà créés en plus de pouvoir choisir les items un par un ») — peuplé UNIQUEMENT à l'ouverture
// d'un éditeur 'combined' (openLoadoutEditor), jamais consulté sinon.
let loSourceLoadouts = { warframe: [], vehicle: [] };

// Retour d'un « Open <build> ↗ » : l'éditeur n'a jamais été fermé (il attend sous la fiche), donc
// rien à remonter — on le remet juste à jour, car la fiche a pu renommer/ajouter/SUPPRIMER un
// build de cet objet. Re-render en place du picker (filtres préservés par loPickQuery/loPickPrime)
// plutôt qu'un openLoadoutEditor : fermer la fiche doit REVENIR où on était, pas rejouer un
// démontage/remontage à l'écran. Branché sur `closeModalDom` → couvre ✕, clic à côté, Échap et le
// bouton Retour (le routeur ferme la modale par ce chemin).
async function refreshLoadoutAfterBuild() {
  loBuildCache.clear();      // mods/arcanes ont pu changer → le récap de l'éditeur doit recalculer
  const key = loPickerKey;
  if (!key) { renderLoadoutEditor(); return; }
  delete loOptionsCache[key];
  await ensureLoadoutOptions(key);
  const sel = loDraft && loDraft.slots[key];
  const it = sel ? loOptionItem(key, sel.item_id, sel.isModular) : null;
  // Build lié supprimé depuis la fiche : le slot retombe sur l'objet seul (même règle que la
  // résolution serveur, `resolveLoadout`) plutôt que de pointer une config morte.
  if (sel && sel.config_id && it && !(it.configs || []).some((c) => c.id === sel.config_id)) {
    sel.config_id = null; scheduleLoadoutSave();
  }
  if (loPickerKey === key && !loModal.hidden) renderLoadoutPicker();
}

async function ensureLoadoutOptions(key) {
  const kind = (loDraft && loDraft.kind) || 'warframe';
  if (!loOptionsCache[key]) loOptionsCache[key] = (await api(`/api/loadouts/options?slot=${key}&kind=${kind}`)).items || [];
  return loOptionsCache[key];
}
// `isModular` désambiguïse un slot HYBRIDE (Companion) : `item.id`/`user_modular.id` sont 2
// séquences autoincrement DISTINCTES, un même nombre peut désigner 2 objets différents dans la
// MÊME palette combinée (cf. loadoutOptions, server.mjs) — comparer id SEUL suffit pour tout autre
// slot (jamais 2 familles d'objet dans la même palette), mais serait un piège latent pour Companion.
function loOptionItem(key, id, isModular) { return (loOptionsCache[key] || []).find((o) => o.id === id && !!o.isModular === !!isModular) || null; }

// Pool d'armes de compagnon dispo pour le brouillon en cours d'édition (2026-09-07, demandé
// « pouvoir mettre une arme de sentinel dans le loadout seulement quand le loadout comporte une
// sentinel/moa/hound ») — lit le slot 'companion' déjà choisi, résout son item (Sentinel catalogue)
// ou modulaire (Hound/MOA) DÉJÀ EN CACHE (préchargé par openLoadoutEditor si le slot est rempli, ou
// par le picker au moment où on le remplit). `null` = pas de compagnon, ou un Pet (Kubrow/Kavat/…)
// sans arme séparée (Beast Claws couvre déjà ce cas, mécanisme distinct) — companion_weapon reste
// alors inerte/vide (cf. loSlotHTML/renderLoadoutEditor).
function loCompanionWeaponPool() {
  const sel = loDraft && loDraft.slots.companion;
  if (!sel) return null;
  return companionKindPool(loOptionItem('companion', sel.item_id, sel.isModular));
}

async function openLoadoutEditor(id, kind = 'warframe') {
  loOptionsCache = {}; loPickerKey = null; loBuildCache.clear(); loRecapTab = 0;
  loPickQuery = ''; loPickPrime = '';
  clearTimeout(loSaveTimer); loSaveTimer = null; loSaving = false; loPending = false; loSaveState = 'saved';
  if (id != null) {
    const lo = loadoutCache.find((x) => x.id === id);
    if (!lo) { toast('Loadout not found'); return; }
    loDraft = { id, name: lo.name, kind: lo.kind || 'warframe', is_auto_import: !!lo.is_auto_import, slots: {}, link_warframe_id: lo.link_warframe_id || null, link_vehicle_id: lo.link_vehicle_id || null };
    // `label`/`synthetic` (2026-09-06) : slots DÉRIVÉS ajoutés par le serveur (arme exaltée de la
    // Warframe/du Necramech, cf. resolveLoadout/exaltedLoadoutSlots) — pas dans slotsForKind, donc
    // sans libellé connu côté front ; portés ici pour que le récap (renderLoadoutRecap) puisse les
    // afficher sans requête supplémentaire. `shapeLoadoutSlots` (sauvegarde) ignore de toute façon
    // toute clé hors gabarit connu — ces entrées ne sont jamais ré-écrites. Même conversion que le
    // raccourci "copier depuis" (cf. loDraftSlotsFromResolved), factorisée là pour ne pas diverger.
    loDraft.slots = loDraftSlotsFromResolved(lo);
  } else {
    loDraft = { id: null, name: '', kind, slots: {}, link_warframe_id: null, link_vehicle_id: null };
  }
  // Précharge les options des slots déjà remplis (pour peupler leurs sélecteurs de build).
  await Promise.all(Object.keys(loDraft.slots).map(ensureLoadoutOptions));
  // Combined seul : liste des loadouts Warframe/Vehicle déjà créés, pour le raccourci "copier
  // depuis" (cf. loSourceLoadouts) — jamais utile aux 2 autres kinds, jamais fetché pour eux.
  if (loDraft.kind === 'combined') {
    const [wf, veh] = await Promise.all([api('/api/loadouts?kind=warframe'), api('/api/loadouts?kind=vehicle')]);
    loSourceLoadouts = { warframe: wf.items || [], vehicle: veh.items || [] };
  }
  renderLoadoutEditor();
  loModal.hidden = false;
  setTimeout(() => $('.lo-name-input', loModal)?.focus(), 30);
}
// Ferme l'éditeur en garantissant que toute modification en attente est persistée (auto-save) avant
// de rafraîchir la grille. Fini le bouton « Save » : le simple fait de fermer valide.
async function closeLoadout() {
  clearTimeout(loSaveTimer); loSaveTimer = null;
  // Vide la file avant de fermer : attend une requête déjà en vol, rejoue toute mutation restante
  // (borné à ~1,2 s pour ne jamais bloquer la fermeture). Garantit qu'aucun changement n'est perdu.
  for (let i = 0; i < 20 && loDraft && (loSaveState === 'dirty' || loSaveState === 'saving'); i++) {
    if (loSaving) await new Promise((r) => setTimeout(r, 60));
    else await persistLoadout();   // persistLoadout absorbe ses erreurs (→ état 'error', sort de la boucle)
  }
  hideLoadout(); loadLoadouts();
}
function hideLoadout() {
  clearTimeout(loSaveTimer); loSaveTimer = null;
  loModal.hidden = true; loDraft = null; loPickerKey = null;
  loSaving = false; loPending = false; loSaveState = 'saved';
}

// Pastille de statut de build (réutilisée carte de slot + rack), esprit cardExtra/loPip.
function loBuildDotCls(status) { return status === 'done' ? 'done' : status === 'to_build' ? 'tbuild' : 'wip'; }

// Rangée de slot de l'éditeur (même rail signature que la carte) : vignette + libellé + nom +
// losange de build. Le build lié n'est qu'un losange de statut ici — le choix réel se fait dans le
// picker (clic sur la rangée), pour ne pas empiler les configs.
// UN SEUL format de rangée pour les 6 slots (Warframe/Arch-Gun compris, roster vertical pleine
// largeur — un ancien format « hero » agrandi pour Warframe/Arch-Gun cassait la cohérence de
// cadre avec le reste, reproché 2026-07-16). Chaque slot porte une couleur d'ACCENT dédiée
// (`lo-acc-<key>`, cf. CSS) reprise à l'identique sur son onglet du récap de droite (colonne droite)
// → l'utilisateur relie un slot à son readout de stats d'un coup d'œil, sans lire l'abréviation.
// Div (pas <button>) : la croix ✕ est un <button> imbriqué.
function loSlotHTML(def, variant) {
  const sel = loDraft.slots[def.key];
  const it = sel ? loOptionItem(def.key, sel.item_id, sel.isModular) : null;
  const cfg = it && sel.config_id ? (it.configs || []).find((c) => c.id === sel.config_id) : null;
  const ic = it && it.image_name ? `<img src="${IMG_BASE}${esc(it.image_name)}" alt="">` : `<span class="lo-efb">${esc(def.abbr)}</span>`;
  const dia = cfg ? `<span class="lo-dia ${loBuildDotCls(cfg.status)}" data-tip="${esc(cfg.name)} · ${esc(cfg.build_version || '—')}"></span>` : '';
  const clear = it ? `<button type="button" class="lo-eslot-clear" data-slot="${def.key}" data-tip="Remove ${esc(def.label)}" aria-label="Remove ${esc(def.label)}">✕</button>` : '';
  const nameCls = it && it.is_prime ? ' prime' : '';
  // Pastille de build : nomme la config liée (comble l'espace vide à droite du hero, informe la
  // rangée) ; « No build » discret si l'objet est posé sans config ; rien si slot vide.
  const build = it
    ? (cfg
      ? `<span class="lo-ebuild">${esc(cfg.name)}${cfg.build_version ? ` <span class="lo-ebuild-v">${esc(cfg.build_version)}</span>` : ''}</span>`
      : '<span class="lo-ebuild none">No build</span>')
    : '';

  return `<div class="lo-erow lo-v-${variant} lo-acc-${def.key}${it ? ' set' : ' vacant'}" data-slot="${def.key}" tabindex="0" role="button" aria-label="${esc(def.label)}${it ? ': ' + esc(it.name) : ' — empty'}">
    <span class="lo-ethumb">${ic}${dia}</span>
    <span class="lo-etext"><span class="lo-elabel">${esc(def.label)}</span><span class="lo-ename${nameCls}">${it ? esc(it.name) : 'Empty'}</span></span>
    ${build}${clear}
  </div>`;
}

// Choix de build contextuel (esprit onglets Config A/B/C) : chips pastille de statut + nom +
// version, chip actif en or plein, « No build » inclus. Vit dans le picker (pas dans l'éditeur) :
// on ne le voit que pour le slot qu'on est en train de régler, pas empilé sous chaque ligne.
function loBuildChipsHTML(it, sel) {
  const cfgs = it.configs || [];
  if (!cfgs.length) return '<p class="lo-build-empty">No builds for this item yet.</p>';
  const noneChip = `<button type="button" class="lo-build-chip${sel.config_id ? '' : ' active'}" data-cfg="">
    <span class="lo-build-dot none"></span><span class="lo-build-name">No build</span></button>`;
  const chips = cfgs.map((c) => `<button type="button" class="lo-build-chip${c.id === sel.config_id ? ' active' : ''}" data-cfg="${c.id}" data-tip="${esc(c.name)} · ${esc(c.build_version || '—')}${c.up_to_date ? '' : ' · needs update'}">
    <span class="lo-build-dot ${loBuildDotCls(c.status)}"></span><span class="lo-build-name">${esc(c.name)}</span><span class="lo-build-ver">${esc(c.build_version || '—')}</span>${c.up_to_date ? '' : '<span class="lo-build-upd" aria-hidden="true">↻</span>'}</button>`).join('');
  return `<div class="lo-build-chips">${noneChip}${chips}</div>`;
}

// Le bouton nomme CE QU'IL OUVRE, pas le geste : la config liée si le slot en porte une, sinon la
// fiche de l'objet (là où on en crée une). « Open build » était vague ET redondant avec le libellé
// « Build for X » juste à côté. Suivi en direct au clic d'un chip (le picker ne re-rend pas).
function loPickOpenLabel(it, sel) {
  const cfg = sel && sel.config_id ? (it.configs || []).find((c) => c.id === sel.config_id) : null;
  return `Open ${cfg ? cfg.name : it.name} ↗`;
}

// Sélecteur d'objet plein-panneau (remplace la liste étriquée) : recherche + filtre Prime +
// grille d'images des objets POSSÉDÉS du slot. Ouvert au clic d'une carte de slot. Si un objet
// est choisi, une section « Build » contextuelle apparaît au-dessus de la grille (le choix de
// build ne vit plus en permanence dans l'éditeur).
function renderLoadoutPicker() {
  const def = loMetaFor(loDraft.kind)[loPickerKey];
  const rawOpts = loOptionsCache[loPickerKey] || [];
  const sel = loDraft.slots[loPickerKey];
  const it = sel ? loOptionItem(loPickerKey, sel.item_id, sel.isModular) : null;
  // companion_weapon (2026-09-07) : la palette complète (24 armes) est fetchée UNE fois comme tout
  // slot, mais REPLIÉE ici au pool du compagnon ACTUELLEMENT choisi (shared = Sentinel/MOA, hound =
  // les 3 armes Hound seules) — jamais mise en cache filtrée (le pool peut changer sans nouveau
  // fetch si l'utilisateur revient éditer le compagnon puis rouvre ce picker).
  const pool = loPickerKey === 'companion_weapon' ? loCompanionWeaponPool() : null;
  const opts = loPickerKey === 'companion_weapon' ? rawOpts.filter((o) => sentinelWeaponPool(o.unique_name) === pool) : rawOpts;
  $('#loTitle').textContent = `Choose ${def.label}`;
  $('#loMeta').textContent = opts.length ? `${opts.length} owned · search or filter` : 'None owned';

  // Le build lié ne se choisit pas seulement ici : le bouton de tête emmène sur la fiche d'arsenal
  // de l'objet, sur l'onglet de la config liée (l'éditeur reste ouvert dessous).
  const buildSection = it ? `<div class="lo-pick-build">
    <div class="lo-pick-build-head">
      <span class="lo-pick-build-label">Build for ${esc(it.name)}</span>
      <button type="button" class="lo-pick-open" data-id="${it.id}" data-modular="${it.isModular ? 1 : 0}">${esc(loPickOpenLabel(it, sel))}</button>
    </div>
    ${loBuildChipsHTML(it, sel)}
  </div>` : '';

  // Recherche et filtre Prime sont rendus DEPUIS l'état module : un re-render en place (choix d'un
  // objet, retour d'une fiche de build) ne doit pas balayer ce que l'utilisateur a tapé/choisi.
  const hasPrime = opts.some((o) => o.is_prime);
  const seg = hasPrime ? `<div class="seg lo-pick-prime" role="group" aria-label="Prime filter">
    ${[['', 'All'], ['1', 'Prime'], ['0', 'Non-Prime']].map(([v, l]) =>
      `<button class="${loPickPrime === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>` : '';

  // `data-modular` (+ comparaison isModular du sélectionné) : `item.id`/`user_modular.id` sont 2
  // séquences autoincrement DISTINCTES, un même nombre peut désigner 2 objets différents dans une
  // palette hybride (Companion) — comparer id seul cocherait la mauvaise carte.
  const grid = !opts.length
    ? `<div class="lo-pick-empty"><p>You don't own any ${esc(def.label)} yet.</p>
        <p class="lo-pick-empty-s">Mark some as owned in the Arsenal tab — they'll show up here.</p></div>`
    : `<div class="lo-pick-grid">${opts.map((o) => `
        <button type="button" class="lo-pick-card${sel && sel.item_id === o.id && !!sel.isModular === !!o.isModular ? ' sel' : ''}" data-id="${o.id}" data-modular="${o.isModular ? 1 : 0}" data-name="${esc(o.name.toLowerCase())}" data-prime="${o.is_prime ? 1 : 0}">
          <span class="lo-pick-img">${o.image_name ? `<img src="${IMG_BASE}${esc(o.image_name)}" alt="" loading="lazy">` : `<span class="lo-pick-fb">${esc(def.abbr)}</span>`}</span>
          <span class="lo-pick-name${o.is_prime ? ' prime' : ''}">${esc(o.name)}</span>
          <span class="lo-pick-meta">${o.mastery_req ? 'MR' + o.mastery_req : '—'}${o.configs.length ? ' · ' + o.configs.length + ' build' + (o.configs.length > 1 ? 's' : '') : ''}</span>
        </button>`).join('')}</div>`;

  $('#loBody').innerHTML = `
    <div class="lo-pick-bar">
      <button type="button" class="lo-pick-back">‹ Back</button>
      <input type="search" class="lo-pick-search" placeholder="Search ${esc(def.label.toLowerCase())}…" autocomplete="off" spellcheck="false" value="${esc(loPickQuery)}">
      ${sel ? '<button type="button" class="lo-pick-remove">Clear slot</button>' : ''}
    </div>
    ${buildSection}${seg}${grid}`;

  const back = () => { loPickerKey = null; renderLoadoutEditor(); };
  $('.lo-pick-back', loModal).addEventListener('click', back);
  if (sel) $('.lo-pick-remove', loModal).addEventListener('click', () => { delete loDraft.slots[loPickerKey]; scheduleLoadoutSave(); back(); });

  // Sélection d'un objet : remplit le slot et RESTE sur le picker (conserve la config si même
  // objet) pour révéler/mettre à jour la section Build juste au-dessus — pas de saut d'écran.
  $$('.lo-pick-card', loModal).forEach((c) => c.addEventListener('click', () => {
    const id = +c.dataset.id;
    const isModular = c.dataset.modular === '1';
    const prev = loDraft.slots[loPickerKey];
    // Compagnon changé de pool (2026-09-07) : une arme de compagnon déjà choisie sous l'ANCIEN pool
    // (Sentinel/MOA ↔ Hound, disjoints par construction) devient incohérente — purgée pour ne pas
    // laisser affiché un choix que la prochaine sauvegarde rejetterait silencieusement de toute
    // façon (cf. cleanLoadoutSlots, server.mjs).
    const prevPool = loPickerKey === 'companion' ? loCompanionWeaponPool() : null;
    loDraft.slots[loPickerKey] = { item_id: id, isModular, config_id: prev && prev.item_id === id && !!prev.isModular === isModular ? prev.config_id : null };
    if (loPickerKey === 'companion' && loCompanionWeaponPool() !== prevPool) delete loDraft.slots.companion_weapon;
    scheduleLoadoutSave();
    renderLoadoutPicker();
  }));

  // Choix de build par chips : lie/délie une config en place (pas de re-render complet).
  $$('.lo-build-chip', loModal).forEach((chip) => chip.addEventListener('click', () => {
    if (!sel) return;
    sel.config_id = chip.dataset.cfg ? +chip.dataset.cfg : null;
    $$('.lo-build-chip', loModal).forEach((c) => c.classList.toggle('active', c === chip));
    const openLbl = $('.lo-pick-open', loModal);
    if (openLbl) { openLbl.textContent = loPickOpenLabel(it, sel); openLbl.title = openLbl.textContent; }
    scheduleLoadoutSave();
  }));

  // Ouvre la fiche d'arsenal de l'objet sur le build lié (`state.activeConfigId` → bon onglet de
  // config, cf. renderConfigTabs). L'éditeur reste OUVERT sous la fiche (`#modal` passe au-dessus,
  // cf. style.css) : fermer la fiche le redécouvre tel quel — aucun démontage/remontage à l'écran.
  // `refreshLoadoutAfterBuild` (closeModalDom) le remet à jour en place.
  const openBuildBtn = $('.lo-pick-open', loModal);
  if (openBuildBtn) openBuildBtn.addEventListener('click', () => {
    const cur = loDraft.slots[loPickerKey];
    if (cur && cur.config_id) state.activeConfigId = cur.config_id;
    // Objet MODULAIRE (Amp, ou Companion sur Hound/MOA — 2026-09-07) : la fiche d'arsenal n'existe
    // pas pour un modulaire, ouvre son éditeur dédié à la place. Décidé à l'INSTANCE (`data-modular`
    // du choix courant), pas à la définition statique du slot (Companion est hybride).
    if (openBuildBtn.dataset.modular === '1') openModular(+openBuildBtn.dataset.id);
    else openItem(+openBuildBtn.dataset.id);
  });

  // Filtres en place (recherche + Prime) : masque/affiche sans re-render (préserve le focus).
  // La section « Build for X » suit ce que la grille montre : si l'objet sélectionné est filtré,
  // ses builds ne correspondent plus à la recherche → on les masque (plus de chips orphelins
  // au-dessus d'une grille où l'objet n'apparaît pas).
  const search = $('.lo-pick-search', loModal);
  const buildBox = $('.lo-pick-build', loModal);
  const apply = () => {
    const q = loPickQuery.trim().toLowerCase();
    $$('.lo-pick-card', loModal).forEach((c) => {
      const okName = !q || c.dataset.name.includes(q);
      const okPrime = !loPickPrime || c.dataset.prime === loPickPrime;
      c.hidden = !(okName && okPrime);
    });
    if (buildBox) buildBox.hidden = !!$('.lo-pick-card.sel', loModal)?.hidden;
  };
  search.addEventListener('input', () => { loPickQuery = search.value; apply(); });
  if (hasPrime) $$('.lo-pick-prime button', loModal).forEach((b) => b.addEventListener('click', () => {
    $$('.lo-pick-prime button', loModal).forEach((x) => x.classList.toggle('on', x === b));
    loPickPrime = b.dataset.v; apply();
  }));
  apply();                              // filtres repris de l'état module (re-render en place)
  setTimeout(() => search.focus(), 30);
}

// Un des 2 selects du raccourci "copier depuis" (éditeur Combined seul, cf. renderLoadoutEditor) —
// désactivé + libellé honnête si l'utilisateur n'a encore aucun loadout de ce kind à copier.
// `currentLinkId` (2026-09-06, lien permanent) : pré-sélectionne l'option déjà liée, si présente
// dans la liste (peut être absente si le loadout source a depuis changé de kind — improbable, kind
// immuable — ou a été supprimé, auquel cas `ON DELETE SET NULL` l'aurait déjà retiré côté serveur).
function loCopySelectHTML(kind, list, currentLinkId) {
  const label = kind === 'vehicle' ? 'Vehicle' : 'Warframe';
  if (!list.length) {
    return `<label class="lo-field lo-copyfrom-field"><span>Linked ${label} loadout</span>
      <select class="lo-copy-select" disabled><option>No ${label} loadouts yet</option></select></label>`;
  }
  return `<label class="lo-field lo-copyfrom-field"><span>Linked ${label} loadout</span>
    <select class="lo-copy-select" data-kind="${kind}">
      <option value=""${currentLinkId ? '' : ' selected'}>— none —</option>
      ${list.map((lo) => `<option value="${lo.id}"${lo.id === currentLinkId ? ' selected' : ''}>${esc(lo.name)} (${lo.filled}/${lo.total})</option>`).join('')}
    </select></label>`;
}

function renderLoadoutEditor() {
  if (loPickerKey) { renderLoadoutPicker(); return; }
  // companion_weapon dépend du compagnon choisi (2026-09-07) : purge silencieuse si le compagnon
  // actuel ne supporte plus le pool de l'arme déjà choisie (compagnon retiré, ou changé de type
  // Sentinel/MOA↔Hound depuis) — le serveur l'aurait de toute façon rejetée à la prochaine
  // sauvegarde (cleanLoadoutSlots), ceci évite juste d'afficher un choix devenu incohérent entre-
  // temps. Repose sur la palette DÉJÀ chargée (`loOptionsCache`, préchargée par openLoadoutEditor
  // pour tout slot rempli) — si absente (jamais ouvert son picker cette session), suppose le choix
  // encore valide plutôt que de le purger à l'aveugle, le serveur tranchera à la sauvegarde.
  {
    const cw = loDraft.slots.companion_weapon;
    if (cw && (loDraft.kind === 'warframe' || loDraft.kind === 'combined')) {
      const pool = loCompanionWeaponPool();
      const wIt = loOptionItem('companion_weapon', cw.item_id, false);
      const wPool = wIt ? sentinelWeaponPool(wIt.unique_name) : pool;
      if (!pool || wPool !== pool) { delete loDraft.slots.companion_weapon; scheduleLoadoutSave(); }
    }
  }
  const isEdit = loDraft.id != null;
  const heroKey = loHeroKeyFor(loDraft.kind);
  const wf = loDraft.slots[heroKey] ? loOptionItem(heroKey, loDraft.slots[heroKey].item_id, loDraft.slots[heroKey].isModular) : null;
  $('#loImg').replaceWith(Object.assign(imgTile({ name: loDraft.name || 'Loadout', image_name: wf ? wf.image_name : null }, 'modal-img'), { id: 'loImg' }));
  $('#loTitle').textContent = isEdit ? (loDraft.name || 'Loadout') : (loDraft.kind === 'vehicle' ? 'New vehicle loadout' : 'New loadout');
  const banksForKind = loBanksFor(loDraft.kind);
  const meta = loMetaFor(loDraft.kind);
  const total = Object.keys(meta).length;
  const filled = Object.keys(loDraft.slots).filter((k) => meta[k]).length;
  $('#loMeta').textContent = `${filled}/${total} slots set`;

  // Roster vertical pleine largeur, UNE seule liste (Arch-Gun fait partie de l'Arsenal, pas de
  // séparation demandée — 2026-07-16 : la banque Arch-Gun n'a plus d'en-tête propre, un simple
  // rang de plus sous la même liste). Titre de tête = le label de la 1ʳᵉ banque du kind courant
  // ("Arsenal" pour warframe, "Vehicle" pour vehicle) — banksForKind reste utilisé côté récap
  // (séparateur d'onglet), la liste elle-même les aplatit toutes ensemble.
  // companion_weapon (2026-09-07, demandé « affiche le slot... que si l'un des 3 est équipé en
  // tant que companion ») : rangée entièrement MASQUÉE (pas grisée) tant que le compagnon choisi
  // n'est ni une Sentinelle catalogue ni un MOA/Hound modulaire — Kubrow/Kavat ont déjà leur propre
  // arme innée (Beast Claws, mécanisme séparé, hors de ce slot).
  const banks = `<div class="lo-ebank">
      <div class="lo-ebank-head">${esc(banksForKind[0]?.label || 'Arsenal')}</div>
      ${banksForKind.flatMap((bank) => bank.slots).filter((d) => d.key !== 'companion_weapon' || loCompanionWeaponPool()).map((d) => loSlotHTML(d, 'row')).join('')}
    </div>`;

  // Combined SEUL : raccourci "copier depuis" un loadout Warframe/Vehicle déjà créé (2026-09-05,
  // demandé « en plus de pouvoir choisir les items un par un »), devenu un LIEN PERMANENT
  // (2026-09-06, demandé « transforme le raccourci en lien permanent ») : les slots de la moitié
  // liée reflètent désormais l'état ACTUEL du loadout source à chaque ouverture/lecture — modifier
  // Titania met AUTOMATIQUEMENT à jour ce Combined, sans repasser par ce select.
  const copyFrom = loDraft.kind === 'combined' ? `<div class="lo-copyfrom">
      <div class="lo-copyfrom-row">${loCopySelectHTML('warframe', loSourceLoadouts.warframe, loDraft.link_warframe_id)}${loCopySelectHTML('vehicle', loSourceLoadouts.vehicle, loDraft.link_vehicle_id)}</div>
      <p class="hint">Linked slots always reflect the source loadout's current state — edit the source to update this Combined loadout automatically. Choose "— none —" to unlink and edit those slots independently.</p>
    </div>` : '';

  // Deux colonnes : à gauche l'équipement (nom + banques), à droite le récap de stats agrégé
  // (façon fiche d'objet). Casse la lecture « liste de course » et étale l'affichage. Le pied
  // (Done/Delete/état) reste pleine largeur sous les colonnes.
  $('#loBody').innerHTML = `
    <div class="lo-editcols">
      <div class="lo-editmain">
        <label class="lo-field"><span>Name</span>
          <input class="lo-name-input" type="text" maxlength="80" value="${esc(loDraft.name)}" placeholder="e.g. Steel Path survival"></label>
        ${copyFrom}
        <div class="lo-editor">${banks}</div>
      </div>
      <aside class="lo-editaside">
        <div class="lo-recap" id="loRecap" aria-live="polite"></div>
      </aside>
    </div>
    <div class="lo-editor-foot">
      ${loDraft.id != null ? '<button type="button" class="lo-delete">Delete loadout</button>' : ''}
      <span class="spacer"></span>
      ${loDraft.is_auto_import ? '<button type="button" class="btn ghost lo-confirm-auto" data-tip="I\'ve reviewed this loadout — remove the Auto imported badge">✓ Confirm loadout</button>' : ''}
      <span class="lo-savestate" data-state="saved" aria-live="polite">Saved</span>
      <button type="button" class="btn primary lo-done">Done</button>
    </div>`;
  syncLoadoutSaveState();
  // Colonne droite (récap de stats) bornée à la hauteur de la colonne gauche (équipement) + scroll
  // interne (2026-09-06, signalé sur capture : le récap dépassait sous le bas visible de la page,
  // aucun moyen d'atteindre le reste du contenu — même famille de bug/mécanisme que `.arack-row`/
  // `.bstat-wrap` juste plus haut dans ce fichier : `position:sticky` seul ne borne jamais la
  // hauteur d'un enfant, il ne fait que le clouer en haut tant que la page défile, son PROPRE
  // dépassement au-delà de la hauteur voulue reste hors d'atteinte de ce scroll). CSS Grid seul ne
  // suffit pas ici (un enfant `overflow:auto` peut quand même faire grandir la piste `auto` — testé
  // au harnais avant d'écrire ce JS) : mesure DIRECTE de `.lo-editmain`, appliquée en `max-height`
  // sur `.lo-editaside` (CSSOM, jamais `style=""`). Repliée <940px (colonnes empilées, cf. media
  // query) : aucune limite n'y a de sens, `.lo-editmain` n'est plus "à côté". **Un seul
  // `ResizeObserver` par render, PAS de `window.addEventListener('resize',…)`** : `renderLoadoutEditor`
  // remplace `#loBody.innerHTML` en ENTIER à chaque appel (contrairement à `configCard`/`renderRacks`
  // qui ne touche que l'INTÉRIEUR d'un `.arack-row` déjà observé) — un listener posé sur `window`
  // s'accumulerait à chaque re-render sans jamais être retiré (fuite) ; un `ResizeObserver` local
  // devient lui-même récupérable par le GC une fois son nœud observé détaché, la largeur de
  // viewport passant sous 940px provoque de toute façon un reflow de `mainCol` qui déclenche déjà
  // ce même observer (breakpoint capté sans listener dédié).
  {
    const mainCol = $('.lo-editmain', loModal), asideCol = $('.lo-editaside', loModal);
    if (mainCol && asideCol) {
      const sync = () => {
        if (window.innerWidth <= 940) { asideCol.style.maxHeight = ''; return; }
        asideCol.style.maxHeight = mainCol.offsetHeight + 'px';
      };
      new ResizeObserver(sync).observe(mainCol);
      sync(); // état initial correct sans attendre le 1er callback du ResizeObserver
    }
  }
  // « Confirm loadout » (2026-09-06, demandé « ajouter un bouton valider le loadout à côté de
  // save ») : même geste que le ✓ de la carte repliée (`.chip-auto-confirm`), mais accessible
  // SANS quitter l'éditeur — utile quand on vient de revoir/ajuster un loadout auto-importé.
  $('.lo-confirm-auto', loModal)?.addEventListener('click', async () => {
    if (loDraft.id == null) return;
    await api(`/api/loadouts/${loDraft.id}/auto-import`, { method: 'PUT' });
    loDraft.is_auto_import = false;
    const lo = loadoutCache.find((x) => x.id === loDraft.id);
    if (lo) lo.is_auto_import = false;
    renderLoadoutEditor();
  });

  // Nom (suivi en direct, préservé au re-render) → sauvegarde auto debounce.
  const nameI = $('.lo-name-input', loModal);
  nameI.addEventListener('input', () => {
    loDraft.name = nameI.value; $('#loTitle').textContent = nameI.value || (isEdit ? 'Loadout' : 'New loadout');
    scheduleLoadoutSave();
  });

  // Lien PERMANENT "copier depuis" (Combined seul, 2026-09-06, demandé « transforme le raccourci
  // en lien permanent ») : choisir un loadout source ne copie plus une SEULE fois ses slots, mais
  // POSE un lien persistant (`link_warframe_id`/`link_vehicle_id`) — à CHAQUE lecture du Combined
  // (cf. resolveLoadout, server.mjs), les slots de cette moitié sont résolus EN DIRECT depuis
  // l'état ACTUEL du loadout source, pas depuis une copie figée. Round-trip IMMÉDIAT (pas
  // `scheduleLoadoutSave`, débounce pensé pour la frappe/les clics répétés) : le choix d'un lien
  // est un geste ponctuel et rare, on veut voir le résultat tout de suite. `loDraft.id==null`
  // (Combined tout juste ouvert, jamais sauvé) → 1ʳᵉ sauvegarde (POST) pour obtenir un id avant de
  // pouvoir poser un lien dessus. `ensureLoadoutOptions` sur les clés résolues AVANT le re-render
  // (sinon la ligne resterait affichée "vacant", le picker/loSlotHTML résout l'item via
  // loOptionsCache, jamais rempli pour une clé qu'on vient de toucher par ce lien).
  // BUG RÉEL corrigé (2026-09-09, signalé « ma config Chroma n'affiche plus aucun item quand je
  // veux faire un combined loadout ») : sur un Combined TOUT JUSTE ouvert (`loDraft.id==null`),
  // `persistLoadout()` (POST) sauve DÉJÀ la ligne AVEC le lien (posé sur `loDraft` juste au-dessus,
  // lu par `loBuildSaveBody`) — mais le code enchaînait ENSUITE, INCONDITIONNELLEMENT, avec un 2ᵉ
  // appel réseau (PUT) portant le MÊME corps encore VIDE (`loDraft.slots` n'a pas encore été
  // reconstruit à ce stade). Ce PUT arrivait au serveur avec le lien DÉJÀ posé par le POST qui
  // vient de précéder — la propagation en écriture (routes/loadouts.mjs, `PUT /api/loadouts/:id`,
  // 2026-09-09) le lit comme « lien inchangé depuis la requête précédente », son signal pour un
  // save légitime, et écrivait ce corps vide PAR-DESSUS le loadout Warframe source (Chroma),
  // l'EFFAÇANT — exactement le symptôme signalé, reproduit puis corrigé via `DOM.setFileInputFiles`
  // en aveugle sur ce clic précis avant de trouver la cause. Fix : pour ce cas précis (loadout
  // TOUT JUSTE créé par le POST ci-dessus), plus AUCUN 2ᵉ appel en ÉCRITURE — un simple `GET
  // /api/loadouts?kind=` (déjà résolu par le serveur, lecture pure, aucun risque d'écraser quoi
  // que ce soit) suffit à peupler l'affichage. Le PUT reste utilisé tel quel pour un Combined DÉJÀ
  // existant (lien changé sur un loadout déjà sauvé au moins une fois), cas où `loDraft.slots`
  // est déjà fidèle (rechargé par le save précédent) — jamais concerné par ce bug.
  $$('.lo-copy-select', loModal).forEach((s) => s.addEventListener('change', async () => {
    const srcKind = s.dataset.kind;
    const val = s.value ? Number(s.value) : null;
    loDraft[srcKind === 'vehicle' ? 'link_vehicle_id' : 'link_warframe_id'] = val;
    try {
      const wasNew = loDraft.id == null;
      if (wasNew) await persistLoadout();
      let loadout = null;
      if (wasNew) {
        const { items } = await api(`/api/loadouts?kind=${loDraft.kind}`);
        loadout = items.find((it) => it.id === loDraft.id) || null;
      } else if (loDraft.id != null) {
        ({ loadout } = await api(`/api/loadouts/${loDraft.id}`, { method: 'PUT', body: loBuildSaveBody() }));
      }
      if (loadout) {
        loDraft.slots = loDraftSlotsFromResolved(loadout);
        await Promise.all(Object.keys(loDraft.slots).map(ensureLoadoutOptions));
      }
      setLoSaveState('saved');
    } catch (e) { toast(e.message); }
    renderLoadoutEditor();
  }));

  // Rangée de slot (div, pas bouton — héberge un bouton « ✕ » imbriqué) : ouvre le sélecteur
  // plein-panneau (chargement paresseux des options). Clic ou Entrée/Espace (clavier).
  const openPicker = async (key) => {
    loPickerKey = key;
    loPickQuery = ''; loPickPrime = '';   // filtres propres à une session de picker
    await ensureLoadoutOptions(key);
    if (loPickerKey === key) renderLoadoutPicker();
  };
  $$('.lo-erow', loModal).forEach((t) => {
    t.addEventListener('click', () => openPicker(t.dataset.slot));
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); openPicker(t.dataset.slot);
    });
  });

  // Retirer un objet du slot directement depuis la carte (sans passer par le picker).
  $$('.lo-eslot-clear', loModal).forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    delete loDraft.slots[b.dataset.slot]; scheduleLoadoutSave(); renderLoadoutEditor();
  }));

  $('.lo-done', loModal).addEventListener('click', closeLoadout);
  if (loDraft.id != null) $('.lo-delete', loModal).addEventListener('click', deleteLoadout);

  renderLoadoutRecap();
}

// ===== Récap de stats du loadout (live, dans l'éditeur) =====
// Agrège les stats des slots qui portent un BUILD (config) : frame (EHP/force/durée/… + shards +
// statuts d'aptitude), armes (dégâts finaux + éléments infligés), puis une couverture de statuts
// avec AVERTISSEMENT si deux armes ont exactement le même set d'éléments (résistances non
// couvertes). Conditionnels APPLIQUÉS (pleins stacks) — demandé explicitement. Le build de chaque
// slot est résolu paresseusement côté serveur (/api/loadouts/build) puis mis en cache par item:config.
const loBuildCache = new Map();
let loRecapToken = 0;
let loRecapTab = 0;   // slot dont le readout d'objet est affiché (les autres masqués, pas empilés)
// `configId` optionnel (2026-09-06, cf. synthetic entries de renderLoadoutRecap) : une arme
// exaltée/des Claws jamais construites n'ont aucune config, mais leurs stats de BASE catalogue
// restent affichables — `config` omis de la requête plutôt qu'envoyé "null"/NaN, `loadoutBuild`
// (server.mjs) sait renvoyer un build sans mods/arcanes/helminth/shards dans ce cas.
// `isModular` (2026-09-08, demandé « pourquoi exclure les modulars des récaps de loadout ? ») :
// `item`/`user_modular` sont 2 séquences d'id SÉPARÉES, un même nombre peut désigner 2 objets
// différents — clé de cache préfixée (`m`/`i`) pour ne jamais confondre un Kitgun#12 et une
// arme#12 déjà en cache, requête routée vers `?modular=` au lieu de `?item=`.
async function loEnsureBuild(id, configId, isModular) {
  const key = (isModular ? 'm' : 'i') + id + ':' + (configId || 'none');
  if (loBuildCache.has(key)) return loBuildCache.get(key);
  let build = null;
  try {
    const q = isModular ? `modular=${id}` : `item=${id}`;
    build = (await api(`/api/loadouts/build?${q}${configId ? `&config=${configId}` : ''}`)).build || null;
  } catch { build = null; }
  loBuildCache.set(key, build);
  return build;
}
// Effets cumulés des mods + arcanes d'un build (même pipeline que buildStatsPanelHTML), conditionnels ON.
function loBuildEff(b) {
  const texts = loBuildTexts(b);
  return sumEffects(texts.map((t) => parseModEffects(t, true)));
}
// Textes d'effet d'un build (mods AU RANG ÉQUIPÉ via modEffectText + arcanes), dans l'ordre des
// slots — factorisé entre le récap d'un slot (loBuildEff) et l'agrégation cross-slot (loCrossEff),
// qui doivent voir exactement les mêmes effets.
function loBuildTexts(b) {
  return (b.modSlots || []).filter((s) => s.mod).map((s) => modEffectText(s.mod, s.rank))
    .concat((b.arcaneSlots || []).filter((s) => s.arcane).map((s) => s.arcane.description))
    .filter(Boolean);
}
// Comme loBuildTexts, mais garde le NOM du mod/arcane (2026-09-05, cf. « Active conditionals ») —
// fonction À PART plutôt que de changer la forme de loBuildTexts (consommée ailleurs en simple
// liste de textes ; la changer risquerait loBuildEff/loCrossEff sans bénéfice pour eux).
function loBuildContributors(b) {
  return (b.modSlots || []).filter((s) => s.mod).map((s) => ({ name: s.mod.name, text: modEffectText(s.mod, s.rank) }))
    .concat((b.arcaneSlots || []).filter((s) => s.arcane).map((s) => ({ name: s.arcane.name, text: s.arcane.description })))
    // Passif INNÉ de la Warframe (2026-09-06, demandé « fais que ça marche… un item ou un autre du
    // loadout ») : Mesa (« +15% fire rate with dual wielded sidearms »)/Qorvex (« all weapons…
    // gain +3 Punch Through ») buffent directement les ARMES du loadout depuis leur PROPRE passif,
    // jamais un mod/une arcane — même contributeur de plus, réutilise le pipeline cross-slot sans
    // rien dupliquer (`classifyCrossStat` route déjà « to X Weapons »/suffixes de classe ; un
    // passif SANS ce tournure ne matche simplement rien, honnête). N'existe QUE sur `b.base_stats`
    // d'une Warframe (weaponPassive vit sur les armes, jamais ici).
    .concat(((b.base_stats && b.base_stats.warframePassive) || []).map((p) => ({ name: `Passive · ${p.tag}`, text: p.text })))
    .filter((c) => c.text);
}
// Stats d'un riven équipé (dans un slot général du rack) qu'AUCUNE formule du readout n'absorbe
// (Zoom, Ammo Maximum, Recoil…) — alimente la section « Riven — other stats » du panneau
// (buildstats.mjs, rivenExtraStatsHTML/9ᵉ param de buildStatsPanelHTML). Un riven porte son grade
// + son riven_type DIRECTEMENT sur son objet `mod` (posé par le picker OU par resolveModLoadout
// côté serveur, cf. routes/configs.mjs) — zéro requête supplémentaire ici. Partagé par les 3
// call sites de buildStatsPanelHTML (récap loadout, build creator, vue publique/partagée).
function collectRivenExtraRows(modSlots) {
  const rows = [];
  for (const s of modSlots || []) {
    if (!s.mod || !s.mod.isRiven || !s.mod.rivenStats) continue;
    for (const stat of rivenUnmodeledStats(s.mod.rivenStats, s.mod.rivenType)) {
      const suffix = stat.unit === 'pct' ? '%' : (stat.name === 'Combo Duration' ? 's' : '');
      rows.push({ label: stat.name, val: `${stat.displayValue >= 0 ? '+' : ''}${stat.displayValue}${suffix}`, curse: stat.isCurse });
    }
  }
  return rows;
}
const LO_EL_ORDER = ['impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin',
  'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'void', 'tau', 'true'];
const LO_ELEMENTS = new Set(['heat', 'cold', 'electricity', 'toxin', 'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive', 'void', 'tau']);
const LO_EL_LABEL = { impact: 'Impact', puncture: 'Puncture', slash: 'Slash', heat: 'Heat', cold: 'Cold', electricity: 'Electricity', toxin: 'Toxin', blast: 'Blast', radiation: 'Radiation', gas: 'Gas', magnetic: 'Magnetic', viral: 'Viral', corrosive: 'Corrosive', void: 'Void', tau: 'Tau', true: 'True' };
const loSortTypes = (arr) => LO_EL_ORDER.filter((t) => arr.includes(t));
// Puce d'élément = pastille teintée par la couleur du type (el-* pose --elc sur le parent, hérité
// par le losange enfant ET par le fond/bordure de la pastille).
const loElChip = (t) => `<span class="lo-el el-${t}"><i class="bstat-el" aria-hidden="true"></i>${LO_EL_LABEL[t] || t}</span>`;
// Types de dégâts (non nuls) infligés par une arme après combinaison élémentaire.
function loWeaponTypes(s) {
  const seen = new Set();
  for (const r of (s.damage || []).concat(s.radial || [])) if (r.dmg > 0.0001) seen.add(r.type);
  return loSortTypes([...seen]);
}
async function renderLoadoutRecap() {
  const host = $('#loRecap', loModal);
  if (!host) return;
  const token = ++loRecapToken;
  // Slots RÉELS calculables : la banque Warframe (double-forme/Helminth/companion, câblé) + la
  // banque Vehicles côté 'combined' (clés `veh_*`, cf. COMBINED_LOADOUT_BANKS). `archgun` reste une
  // clé PARTAGÉE avec VEHICLE_LOADOUT_SLOTS (cf. src/loadout.mjs) : sur un loadout kind='vehicle'
  // PUR, `loDraft.slots.archgun` désigne l'Arch-Gun DU VÉHICULE, pas celui de la banque Warframe —
  // matcherait à tort si on laissait `realEntries` tourner pour ce kind (piège déjà identifié une
  // fois) — 'vehicle' pur reste donc à 0 entrée réelle (aucun calcul câblé pour ses 4 slots, jamais
  // demandé). Sur 'combined', AUCUNE ambiguïté (le Véhicule y vit sous les clés `veh_*`,
  // distinctes) — armes exaltées SYNTHÉTIQUES (ci-dessous) restent affichables dans TOUS les kinds,
  // cette exclusion ne les concerne pas.
  // Slot MODULAIRE à l'INSTANCE (`s.isModular`, pas `def.modularKind` — Companion/Primary/
  // Secondary/Melee sont hybrides depuis 2026-09-07/09-08, chacun peut valoir item OU modulaire
  // selon ce qui est choisi) INCLUS dans le récap (2026-09-08, demandé « pourquoi exclure les
  // modulars des récaps de loadout ? » → implémenté) : `loEnsureBuild` route désormais vers
  // `?modular=` au lieu de `?item=` quand `s.isModular` (cf. `loadoutModularBuild`, server.mjs) —
  // Kitgun/Zaw/Amp/Hound/MOA ont TOUS un `base_stats` calculé (Chamber+Grip+Loader/Strike+Grip/
  // Core+Bracket/Core+Gyro/Prism+Scaffold+Brace, cf. src/modular-combat.mjs), la même formule déjà
  // utilisée sur leur propre fiche — plus aucune raison technique de les écarter ici.
  // BUG RÉEL corrigé (2026-09-08, signalé « je ne vois pas les stats de l'archgun necramech, je ne
  // peux choisir aucun item du loadout vehicules ») : cette liste utilisait TOUJOURS `LOADOUT_BANKS`
  // en dur, jamais `loBanksFor(loDraft.kind)` — malgré le commentaire ci-dessus qui affirmait déjà
  // « la moitié Warframe du Combined profite normalement du récap », rien n'ajoutait JAMAIS la
  // banque Vehicles (`veh_*`) elle-même : les 5 slots véhicule d'un Combined (dont l'Arch-Gun du
  // Necramech, `veh_necramechgun`) n'apparaissaient donc jamais comme onglet de stats, quel que
  // soit leur contenu — `loBanksFor` a toujours eu les bonnes définitions (label/abbr), seul ce
  // point de lecture ne les consultait pas.
  const realEntries = loDraft.kind === 'vehicle' ? [] : loBanksFor(loDraft.kind).flatMap((b) => b.slots)
    .map((def) => { const s = loDraft.slots[def.key]; return (s && s.item_id && s.config_id) ? { def, ...s } : null; })
    .filter(Boolean);
  // Armes exaltées SYNTHÉTIQUES (2026-09-06, demandé « si le loadout comporte une Warframe/
  // Necramech ayant une arme exaltée, l'ajouter et l'afficher ») : déjà résolues côté serveur
  // (`resolveLoadout`/`exaltedLoadoutSlots`, `s.label`/`s.synthetic` portés jusqu'ici par
  // `openLoadoutEditor`) — dans TOUS les kinds où elles apparaissent, peu importe que le parent
  // (Warframe/Necramech) soit lui-même dans `realEntries` ou non (cas Vehicle : le Necramech n'a
  // aucun calcul propre, son arme exaltée reste affichable quand même).
  // `config_id` NON requis (2026-09-06, signalé « il manque la seconde arme » — l'exalté n'a
  // encore AUCUN build créé, courant : rien ne force un joueur à construire ses 2 exaltées) :
  // `loadoutBuild` sait désormais renvoyer les stats de BASE seules sans config (cf. server.mjs),
  // `loEnsureBuild` omet le paramètre `config` de la requête quand il est absent.
  const syntheticEntries = Object.entries(loDraft.slots)
    .filter(([, s]) => s.synthetic && s.item_id)
    .map(([key, s]) => ({ def: { key, label: s.label, abbr: 'EX', image_name: s.image_name }, ...s }));
  const entries = [...realEntries, ...syntheticEntries];
  if (!entries.length) {
    host.innerHTML = `<div class="lo-recap-inner"><div class="lo-rc-top"><div class="lo-rc-head">Combined stats</div></div>
      <div class="lo-rc-empty">Attach a build to a slot to see this loadout's frame, weapon and element stats aggregated here.</div></div>`;
    return;
  }
  host.innerHTML = '<div class="lo-recap-inner"><div class="lo-rc-top"><div class="lo-rc-head">Combined stats</div></div><div class="lo-recap-load">Computing…</div></div>';
  const builds = await Promise.all(entries.map((e) => loEnsureBuild(e.item_id, e.config_id, e.isModular)));
  if (token !== loRecapToken) return; // draft a changé pendant l'attente
  const recapRows = entries.map((e, i) => ({ def: e.def, build: builds[i] })).filter((x) => x.build && (x.build.base_stats || x.build.category === 'Focus'));
  // Compagnon → SON arme liée (2026-09-05, demandé « les combinaisons d'items dans un loadout qui
  // influent les uns sur les autres ») : le slot 'companion' pointe la CRÉATURE (Health/Shield/
  // Armor), jamais l'arme — Beast Claws est un item À PART (`links.weapon`, cf. src/links.mjs/
  // server.mjs), avec sa PROPRE config, invisible du loadout sinon. Ajoutée en entrée SYNTHÉTIQUE
  // (def.key 'companion_claws', jamais dans LOADOUT_BANKS) uniquement si possédée+configurée —
  // sinon rien à afficher (repli silencieux, jamais bloquant pour le reste du récap si un fetch
  // échoue). L'arme de sentinelle N'A PLUS ce lien (2026-09-07, plus de pairage figé à une
  // sentinelle précise, cf. src/links.mjs) : `pet.links.weapon` reste toujours vide pour une
  // sentinelle désormais, seule Beast Claws alimente cette branche (le ternaire Claws/Sentinel
  // weapon ci-dessous n'est plus qu'un filet de sécurité, jamais réellement pris côté sentinelle).
  const companionEntry = entries.find((e) => e.def.key === 'companion');
  if (companionEntry) {
    try {
      const pet = await api(`/api/items/${companionEntry.item_id}`);
      const clawsId = pet?.links?.weapon?.id;
      if (clawsId && pet.links.weapon.owned) {
        const claws = await api(`/api/items/${clawsId}`);
        const cfg = (claws.configs || []).find((c) => c.is_favorite) || (claws.configs || [])[0];
        // Config optionnelle (2026-09-06, signalé « il manque la seconde arme » — même limite que
        // les armes exaltées ci-dessous) : `loadoutBuild` sait désormais renvoyer les stats de
        // BASE seules sans config (`config=null`) — jamais rien à afficher n'était le cas AVANT
        // que la 1ʳᵉ config de cette arme soit créée, alors que son catalogue a déjà de vraies
        // stats à montrer.
        const clawsBuild = await loEnsureBuild(clawsId, cfg ? cfg.id : null);
        if (token !== loRecapToken) return;
        const isClaws = claws.item ? claws.item.type === 'BeastClaws' : claws.type === 'BeastClaws';
        const clawsImg = claws.item ? claws.item.image_name : claws.image_name;
        if (clawsBuild && clawsBuild.base_stats) recapRows.push({ def: { key: 'companion_claws', label: isClaws ? 'Claws' : 'Sentinel weapon', abbr: isClaws ? 'CLW' : 'WPN', image_name: clawsImg }, build: clawsBuild });
      }
    } catch { /* best-effort : le récap reste utile sans le tab Claws */ }
  }
  if (token !== loRecapToken) return;
  // Focus School (base_stats NULL, aucun panel via buildStatsPanelHTML) reste dans le récap malgré
  // le filtre habituel : ses mods ont leur PROPRE panneau (focusStatsPanelHTML), cf. loRecapHTML.
  host.innerHTML = loRecapHTML(recapRows);
  // Câblage des panneaux d'objet (barres, pastilles de shard, toggle conditionnels, cible) — MÊME
  // pipeline que le readout d'objet du build creator (les stats du loadout ont la même forme).
  wireBuildStats(host);
  // Onglets de slot : bascule quel readout est visible (pur DOM, aucun recalcul — les panneaux sont
  // déjà rendus et câblés ; masqués via classe). Évite l'empilement « liste de courses ».
  $$('.lo-rc-tab', host).forEach((t) => t.addEventListener('click', () => {
    loRecapTab = +t.dataset.tab;
    $$('.lo-rc-tab', host).forEach((x) => x.classList.toggle('active', x === t));
    $$('.lo-rc-panel', host).forEach((p) => p.classList.toggle('active', +p.dataset.tab === loRecapTab));
    if (host._loSyncCond) host._loSyncCond(); // le toggle se grise/s'active selon le slot montré
  }));

  // Un slot ne « répond » au toggle que si SON build porte des buffs conditionnels (mods/arcanes) →
  // son panneau contient un `.bstat-duo`. On marque ces onglets (pastille ◆) pour que l'utilisateur
  // voie d'un coup d'œil lesquels bougent — sans ça le toggle semble mort sur un slot sans
  // conditionnels (frame nue, arme au build vide), même si l'archgun (2 arcanes) réagit dans un
  // autre onglet.
  $$('.lo-rc-panel', host).forEach((p) => {
    const t = $(`.lo-rc-tab[data-tab="${p.dataset.tab}"]`, host);
    if (t) t.classList.toggle('has-cond', !!$('.bstat-duo', p));
  });

  // Toggle « Apply conditionals » GLOBAL (en-tête) : pilote d'un coup TOUS les panneaux qui ont des
  // buffs conditionnels (arcanes/mods) — chaque panneau a un duo `.bstat-duo` (base + conditionnel),
  // on pose/retire `.cond-on` sur tous. Retiré s'il n'existe aucun conditionnel dans le loadout.
  // Même clé localStorage que le readout d'objet (`wf_bstat_cond`) → état cohérent partout.
  const gCond = $('.lo-rc-cond', host);
  const duos = $$('.bstat-duo', host);
  if (gCond) {
    if (!duos.length) gCond.remove();
    else {
      const apply = (on) => { duos.forEach((d) => d.classList.toggle('cond-on', on)); gCond.setAttribute('aria-pressed', String(on)); };
      // Grise le toggle quand le slot AFFICHÉ n'a aucun conditionnel (rien à appliquer ici) — évite
      // le « bouton mort ». Reste global : cliquer applique quand même à tous les slots qui réagissent.
      const syncInert = () => {
        const act = $('.lo-rc-panel.active', host);
        const inert = !act || !$('.bstat-duo', act);
        gCond.classList.toggle('is-inert', inert);
        gCond.dataset.tip = inert
          ? 'This slot has no conditional buff — switch to a slot marked ◆ to apply mods/arcanes buffs at full strength'
          : 'Conditional buffs at full stacks · 12× combo · one status per damage type dealt · arcanes included — Archon Shards always shown separately, outside this toggle';
      };
      apply(localStorage.getItem('wf_bstat_cond') === '1');
      syncInert();
      host._loSyncCond = syncInert; // relu par le handler d'onglet
      gCond.addEventListener('click', () => {
        const on = gCond.getAttribute('aria-pressed') !== 'true';
        localStorage.setItem('wf_bstat_cond', on ? '1' : '0');
        apply(on);
      });
    }
  }
}

// Classe d'arme d'un slot pour le ROUTAGE cross-slot (buffs des autres slots). Warframe/compagnon
// = pas d'arme → pas de cible. Arch-Gun = classe propre (accepte aussi « all weapons »).
const LO_CROSS_CLASS = { primary: 'primary', secondary: 'secondary', melee: 'melee', archgun: 'archgun' };
// Bonus de shard (Archon Shards, Warframe SEULE) qui ciblent une CLASSE D'ARME et non la frame
// elle-même (demandé 2026-08-29 : « une shard qui a un impact sur le loadout complet soit calculée
// quand on crée celui-ci » — ex. Melee Critical Damage d'un shard crimson n'a aucune incidence sur
// la Warframe mais doit augmenter l'arme de mêlée du loadout). `stat` = nom EXACT attendu par
// `crossStatTarget`/STAT_KEYS une fois le préfixe de classe retiré (cf. buildstats.mjs) ; `pri_electric`
// route vers ELEMENT_KEYS (élément, pas une stat simple) — texte généré SANS le mot « Damage » du
// libellé d'affichage (« Primary Electricity Damage »), qui casserait le match.
// **Audit wiki.warframe.com/w/Archon_Shard complet (2026-08-29, re-demandé « toutes les shards
// calculables le sont »)** : 3 écarts trouvés et corrigés ici (valeurs EXACTES citées en commentaire
// à chaque entrée) — `heat_crit` (topaz) avait un libellé générique « Crit Chance on Heat Kill »
// sans classe d'arme ET sans le VRAI plafond (texte d'affichage = l'incrément par kill, pas le
// plafond réel) → jamais foldable en l'état ; `pri_electric` (violet) manquait son propre bonus de
// stacking (scale avec la composition des 5 shards) ; `melee_cd_energy` (violet) était traité comme
// un cross-slot "à plat" au lieu d'évaluer sa VRAIE condition (seuil d'énergie), que le build
// permet pourtant de calculer EXACTEMENT (cf. loCrossEff). Les 20 autres bonus de shard (orbes,
// vitesse de cast, parkour, ability strength/duration — déjà pliés dans la frame elle-même, procs
// on-kill non plafonnés, régénération, conversion…) n'ont toujours aucun champ modélisé par
// buildstats.mjs (aucune stat de vitesse de cast/parkour/régén/dégât d'aptitude générique n'existe
// dans computeFrameStats) → restent hors de cette table, affichage seul, statu quo honnête.
const SHARD_CROSS_STAT = {
  melee_cd: { cls: 'melee', stat: 'Critical Damage' },
  melee_cd_energy: { cls: 'melee', stat: 'Critical Damage' },
  pri_status: { cls: 'primary', stat: 'Status Chance' },
  sec_crit: { cls: 'secondary', stat: 'Critical Chance' },
  pri_electric: { cls: 'primary', stat: 'Electricity' },
  // Topaz : « Increase Secondary Critical Chance by 1%(1.5%) every time you kill an enemy affected
  // by Heat Status. Max 50%(75%) » — a bien une classe d'arme EXPLICITE (Secondary) et un plafond
  // connu, donc foldable comme un scalant à « pleins stacks » (même esprit que le combo multiplier,
  // COMBO_MAX) : la valeur cross-slot est le PLAFOND (50/75), pas l'incrément par kill (1/1.5, resté
  // le texte affiché dans la section « Archon shards », inchangé).
  heat_crit: { cls: 'secondary', stat: 'Critical Chance', capBase: 50, capTau: 75 },
};
const SHARD_CROSS_CLS_WORD = { melee: 'Melee', primary: 'Primary', secondary: 'Secondary' };
// Violet « Melee Critical Damage » : condition RÉELLE et calculable — « +25%(+37.5%) Melee
// Critical Damage. When Max Energy is over 500, the damage boost DOUBLES » (wiki) — le build
// connaît l'Energy Max EXACT (mods + shards azur déjà pliés), donc la condition est évaluée
// PRÉCISÉMENT plutôt qu'assumée en pire/meilleur cas comme un scalant générique. `frameEnergy` =
// Max Energy déjà calculé du build (loCrossEff), null si pas une frame/pas de base_stats connu →
// traité comme condition NON remplie (valeur de base seule).
function loShardCrossTexts(shards, frameEnergy) {
  const out = [];
  const colorCount = (shards || []).filter((s) => s && ['crimson', 'azure', 'violet'].includes(s.c)).length;
  for (const s of (shards || [])) {
    if (!s || !s.c || !s.b) continue;
    const m = SHARD_CROSS_STAT[s.b];
    if (!m) continue;
    const tau = !!s.t;
    let pct;
    if (m.capBase != null) {
      pct = tau ? m.capTau : m.capBase;
    } else if (s.b === 'pri_electric') {
      // « Gain +30%(+45%) Primary Electricity Damage. Gain an additional +10%(+15%) per Crimson,
      // Azure, or Violet Archon Shard equipped » (wiki) — scale avec la composition des 5 shards
      // de CETTE frame (soi-même inclus, c'est un shard violet), pas juste sa propre valeur plate.
      pct = (tau ? 45 : 30) + colorCount * (tau ? 15 : 10);
    } else if (s.b === 'melee_cd_energy') {
      const base = tau ? 37.5 : 25;
      pct = (frameEnergy != null && frameEnergy > 500) ? base * 2 : base;
    } else {
      const bi = shardBonusInfo(s.c, s.b, tau);
      if (!bi) continue;
      pct = parseFloat(bi.val); // déjà le format "+X%" (ou "+Xx"), ici toujours un %
    }
    out.push(`+${pct}% ${SHARD_CROSS_CLS_WORD[m.cls]} ${m.stat}`);
  }
  return out;
}
// Agrège les buffs des AUTRES slots du loadout qui touchent cette arme (cf. classifyCrossStat) :
// buffs à préfixe explicite (« Melee Damage », aura Steel Charge/Rifle Amp…) de tout mod/arcane +
// Combo Duration→mêlée + shards de la Warframe qui ciblent une classe d'arme (cf. SHARD_CROSS_STAT).
// Un buff générique nu (« +60% Damage » d'un arcane d'arme) ne folde PAS : un arcane d'arme ne
// buffe que l'arme qui le porte (vérifié wiki — cf. classifyCrossStat). Pleins stacks
// (conditionals=true) → appliqués dans le panneau conditionnel.
// Renvoie `{eff, sources}` (2026-09-05, `sources` alimente « Active conditionals », cf.
// buildStatsPanelHTML `crossSources`) — UNE SEULE passe calcule les deux plutôt que de dupliquer
// la boucle (risque de drift entre « ce qui compte » et « ce qui s'affiche »).
function loCrossEff(rows, selfIndex, cls) {
  if (!cls) return { eff: null, sources: [] };
  const list = [];
  const sources = [];
  // Nécessaire au cas Qorvex ci-dessus : sa PROPRE clause « wielded by Qorvex » (parseWieldedByFrames)
  // doit se reconnaître ELLE-MÊME comme active — sans ce nom, elle serait exclue par le même
  // garde-fou anti-supposition qui protège les VRAIES synergies cross-item (Volnus/wielded by Gara).
  const frameRow = rows.find((r) => r.def.key === 'warframe');
  const equippedFrameName = frameRow && frameRow.build && frameRow.build.base_stats && frameRow.build.base_stats.kind === 'frame' ? frameRow.build.name : null;
  // Sous-type RÉEL de l'arme CIBLE (2026-09-06, demandé « que du conditionnel qui peut vraiment
  // être activé ») : Rifle/Shotgun/Sniper/Bow/Pistol/Dual Pistols/Throwing (WFCD, `weapon_class`
  // exposé par `loadoutBuild`, server.mjs) — sans lui, un buff nommant un sous-type PRÉCIS (Arcane
  // Momentum « Sniper Rifles », Arcane Tempo « Shotguns »…) s'appliquerait à N'IMPORTE QUELLE arme
  // de la classe générique (cf. `classifyCrossStat`), jamais vérifié contre l'arme réellement visée.
  const targetWeaponClass = rows[selfIndex] && rows[selfIndex].build ? rows[selfIndex].build.weapon_class || null : null;
  rows.forEach(({ def, build: b }, j) => {
    // Focus School (Tektolyst Artifact) exclu : ses mods buffent l'Opérateur/l'Amp, jamais une
    // arme — même texte contient parfois « Damage » (Ubri-Kaneph : « Damage to Amps ») sans mot de
    // classe d'arme, filtré par classifyCrossStat en théorie, mais exclu ici en amont par sûreté
    // (sémantiquement hors-sujet, cf. focusStatsPanelHTML pour son propre calcul dédié).
    // BUG RÉEL corrigé (2026-09-08, signalé « je vois les mods de Claws de mon Kubrow dans les
    // conditionnels du Zaw, es-tu certain qu'ils ont un effet dessus ? ») — NON : `classifyCrossStat`
    // ne sait pas distinguer un mod qui buffe SA PROPRE arme (« +X% Melee Damage » sur un mod de
    // Companion/Claws, self-buff, Claws EST une arme de mêlée en interne) d'un VRAI buff
    // cross-loadout (Aura de Warframe, arcane d'arme) — le texte seul matche le même motif de préfixe
    // « MELEE … » dans les deux cas. Aucun mod de Companion/Claws ne buffe réellement une AUTRE arme
    // du loadout en jeu (la seule vraie interaction Companion↔arme est le SIPHON dédié — Hunter
    // Synergy/Mecha Overdrive — déjà géré séparément par `loCompanionSiphonEff`, jamais via ce
    // texte-matching générique) → companion/companion_claws/companion_weapon exclus de ce scan.
    if (j === selfIndex || !b || b.category === 'Focus' || def.key === 'companion' || def.key === 'companion_claws' || def.key === 'companion_weapon') return;
    for (const c of loBuildContributors(b)) {
      const e = parseModEffects(c.text, true, { crossClass: cls, equippedFrameName, targetWeaponClass });
      list.push(e);
      if (!effIsEmpty(e)) sources.push({ label: `${def.label} · ${c.name}`, text: c.text });
    }
    // Shards : seule la Warframe en porte (b.shards), mais routé comme le reste via crossClass —
    // aucun risque qu'un shard de la mêlée "déborde" sur une autre arme, il n'y en a pas sur elles.
    // Max Energy EXACT du build (mods conditionnels pleins + shards azur déjà pliés) pour évaluer
    // la condition réelle de melee_cd_energy (cf. loShardCrossTexts) — seulement si frame connue.
    if (b.shards && b.shards.length) {
      let frameEnergy = null;
      if (b.base_stats && b.base_stats.kind === 'frame') {
        const modEff = sumEffects(loBuildTexts(b).map((t) => parseModEffects(t, true)));
        const eff = sumEffects([modEff, shardStatEffects(b.shards)]);
        frameEnergy = computeFrameStats(b.base_stats, eff).energy;
      }
      for (const t of loShardCrossTexts(b.shards, frameEnergy)) {
        const e = parseModEffects(t, true, { crossClass: cls });
        list.push(e);
        if (!effIsEmpty(e)) sources.push({ label: `${def.label} · Archon Shard`, text: t });
      }
    }
  });
  return { eff: list.length ? sumEffects(list) : null, sources };
}
// Siphon de stat compagnon (Hunter Synergy/Mecha Overdrive, cf. parseCompanionSiphon buildstats.mjs) :
// contrairement à loCrossEff (buffs texte-only), le siphon copie une FRACTION du stat FINAL déjà
// calculé d'une AUTRE arme du loadout — a besoin du build RÉSOLU de la classe source (`rows`, pas
// juste son texte brut), donc reste ici plutôt que dans buildstats.mjs (module PUR sans accès aux
// autres slots). `clawsModSlots` = mods équipés sur les Beast Claws (arme liée au compagnon via
// `links.weapon`, cf. renderLoadoutRecap) ; `rows` = toutes les entrées du loadout (LO_CROSS_CLASS
// retrouve la ligne « primary »/« secondary »/… visée par chaque siphon détecté).
// Renvoie `{eff, sources}` (2026-09-05, `sources` alimente « Active conditionals ») — un mod peut
// porter plusieurs siphons (rare), regroupés sous UNE seule source par mod (pas un doublon par ligne).
function loCompanionSiphonEff(rows, clawsModSlots) {
  const eff = emptyEffects();
  const sources = [];
  let any = false;
  for (const s of (clawsModSlots || [])) {
    if (!s.mod) continue;
    const text = modEffectText(s.mod, s.rank);
    const siphons = parseCompanionSiphon(text);
    if (!siphons.length) continue;
    let modContributed = false;
    for (const sp of siphons) {
      const row = rows.find((r) => LO_CROSS_CLASS[r.def.key] === sp.cls);
      if (!row || !row.build || !row.build.base_stats) continue;
      const stats = computeWeaponStats(row.build.base_stats, loBuildEff(row.build), row.build.kuvaBonus);
      const srcPct = sp.stat === 'critChance' ? stats.critChance : stats.status; // déjà en % (0-100)
      if (srcPct == null) continue;
      eff[sp.stat === 'critChance' ? 'critChanceFlat' : 'statusFlat'] += sp.frac * (srcPct / 100);
      any = true; modContributed = true;
    }
    if (modContributed) sources.push({ label: `Companion · ${s.mod.name}`, text });
  }
  return { eff: any ? eff : null, sources };
}
// Siphon de stat Warframe→compagnon (Link Fiber/Redirection/Vitality, cf. parseFrameStatSiphon
// buildstats.mjs) : symétrique de `loCompanionSiphonEff` — la source est ici la WARFRAME du
// loadout (pas une arme), la cible le stat PROPRE du compagnon (`healthFlat`/`shieldFlat`/
// `armorFlat`, déjà lus par le panneau `kind:'companion'`, cf. computeFrameStats). Stat de la
// frame évaluée à PLEIN POTENTIEL (mods+arcanes conditionnels ON + shards, même précédent que
// `frameEnergy` pour `melee_cd_energy` un peu plus haut) — jamais une supposition si la Warframe
// n'est pas encore résolue dans CE loadout. `companionModSlots` = mods équipés sur la CRÉATURE
// elle-même (`def.key==='companion'`, PAS Beast Claws — Link Fiber est un vrai Companion Mod,
// pas un mod de Claws).
function loFrameSiphonEff(rows, companionModSlots) {
  const eff = emptyEffects();
  const sources = [];
  let any = false;
  const frameRow = rows.find((r) => r.def.key === 'warframe');
  if (!frameRow || !frameRow.build || !frameRow.build.base_stats || frameRow.build.base_stats.kind !== 'frame') return { eff: null, sources: [] };
  const b = frameRow.build;
  const modEff = sumEffects(loBuildTexts(b).map((t) => parseModEffects(t, true)));
  const fullEff = b.shards && b.shards.length ? sumEffects([modEff, shardStatEffects(b.shards)]) : modEff;
  const frameStats = computeFrameStats(b.base_stats, fullEff);
  for (const s of (companionModSlots || [])) {
    if (!s.mod) continue;
    const text = modEffectText(s.mod, s.rank);
    const siphons = parseFrameStatSiphon(text);
    if (!siphons.length) continue;
    let modContributed = false;
    for (const sp of siphons) {
      const srcVal = frameStats[sp.stat];
      if (srcVal == null) continue;
      eff[`${sp.stat}Flat`] += sp.frac * srcVal;
      any = true; modContributed = true;
    }
    if (modContributed) sources.push({ label: `Warframe · ${s.mod.name}`, text });
  }
  return { eff: any ? eff : null, sources };
}
// Perks Incarnon (évolutions, 2026-09-05, cf. parseIncarnonPerkEffect buildstats.mjs) : `catalog`
// = item.incarnon_perks ([{tier,options:[{n,e}]}]), `chosen` = config.incarnon_perks ({tier:nom}).
// Résout le texte d'effet de l'option RÉELLEMENT choisie par palier (jamais les autres options du
// même palier, non équipées) — un palier sans choix, ou une arme non Incarnon, n'ajoute rien.
function incarnonChosenTexts(catalog, chosen) {
  if (!catalog || !chosen) return [];
  const out = [];
  for (const tier of catalog) {
    const name = chosen[tier.tier];
    if (!name) continue;
    const opt = (tier.options || []).find((o) => o.n === name);
    if (opt && opt.e) out.push({ name, text: opt.e });
  }
  return out;
}
// Renvoie `{eff, sources}` — TOUS les perks choisis sont des sources « Active conditionals »
// potentielles (une évolution Incarnon n'a pas de version "hors toggle", cf. parseIncarnonPerkEffect),
// filtrées à celles dont l'effet parsé n'est pas totalement vide (numérique OU juste `unmodeled`).
function incarnonEffFromChoice(catalog, chosen) {
  const perks = incarnonChosenTexts(catalog, chosen);
  if (!perks.length) return { eff: null, sources: [] };
  const parsed = perks.map((p) => ({ ...p, eff: parseIncarnonPerkEffect(p.text) }));
  const eff = sumEffects(parsed.map((p) => p.eff));
  const sources = parsed.filter((p) => !effIsEmpty(p.eff)).map((p) => ({ label: `Incarnon · ${p.name}`, text: p.text }));
  return { eff: effIsEmpty(eff) ? null : eff, sources };
}
// Combine plusieurs `{eff, sources}` (cross-slot loadout + siphon compagnon + perks Incarnon) avant
// de les passer en arguments de buildStatsPanelHTML : `eff` agrégé (numérique, ou null) + `sources`
// concaténées (labels « Active conditionals »).
function mergeCrossEff(...items) {
  const effs = [];
  const sources = [];
  for (const it of items) {
    if (!it) continue;
    if (it.eff) effs.push(it.eff);
    if (it.sources) sources.push(...it.sources);
  }
  return { eff: effs.length ? sumEffects(effs) : null, sources };
}

// Fiche compacte : un RANG D'ONGLETS de slot (vignettes) au-dessus, et UN SEUL readout d'objet à la
// fois en dessous — même forme que le readout de l'objet individuel (buildStatsPanelHTML : label à
// gauche/valeur à droite, sections, toggle conditionnels, cible faction — arcanes de l'arch-gun
// incluses et répercutées quand les conditionnels sont appliqués). Sous « Apply conditionals », le
// readout de chaque arme fold AUSSI les buffs des autres slots qui la ciblent (aura mêlée sur la
// frame, arcane « all weapons »…). Une bande de synthèse (couverture élémentaire + warning doublons)
// coiffe le tout, seul élément « agrégé » toujours visible.
// Index de banque par clé de slot (Arsenal=0, Arch-Gun=1…) — sert juste à tracer un séparateur
// entre banques dans le rang d'onglets, écho de la coupure « ARSENAL / ARCH-GUN » de la colonne
// gauche (les onglets étaient un rang plat, ne distinguait pas visuellement le véhicule du reste).
const LO_BANK_OF_SLOT = Object.fromEntries(LOADOUT_BANKS.flatMap((bank, bi) => bank.slots.map((s) => [s.key, bi])));
// Beast Claws liées au compagnon (def.key synthétique 'companion_claws', cf. renderLoadoutRecap) :
// pas un vrai slot de LOADOUT_BANKS, rangé dans la même banque que 'companion' pour ne pas déclencher
// un séparateur de banque fantôme dans le rang d'onglets.
LO_BANK_OF_SLOT.companion_claws = LO_BANK_OF_SLOT.companion;

function loRecapHTML(rows) {
  if (!rows.length) return '';
  if (loRecapTab >= rows.length) loRecapTab = 0;
  const statusSources = []; // {label, types} — armes ET Warframe (statuts d'aptitude)
  const tabs = [];
  const panels = [];
  let lastBank = null;
  // Warframe RÉELLEMENT équipée dans CE loadout (2026-09-06, demandé « fais que ça marche… un item
  // ou un autre du loadout ») — seule connue ICI (`loRecapHTML` a la vue de TOUS les slots), jamais
  // par `buildStatsPanelHTML` seule (module pur, single-item). Résout la Warframe Synergy d'un
  // passif d'arme (« wielded by X », cf. parseWieldedByFrames/frameNameMatches, buildstats.mjs) —
  // `null` si aucun slot Warframe rempli (loadout Vehicle) ou build absent, jamais une supposition.
  const frameRow = rows.find((r) => r.def.key === 'warframe');
  const equippedFrameName = frameRow && frameRow.build && frameRow.build.base_stats && frameRow.build.base_stats.kind === 'frame' ? frameRow.build.name : null;
  // Dégâts d'une arme exaltée de LA Warframe = dégâts d'APTITUDE en jeu (2026-09-06, signalé
  // « Archon Continuity ne se déclenche pas alors que Dex Pixia inflige du Toxin ») : l'arme
  // exaltée EST l'effet du cast qui l'invoque (Titania Razorwing, Mesa Peacemaker…) — confirmé par
  // retour utilisateur, compte donc pour les mods ability-gated (famille Archon) comme n'importe
  // quelle vraie aptitude. Synthétisé en PSEUDO-APTITUDE (nom de l'arme + description reconnue par
  // `detectStatuses`, exactement comme une vraie description d'aptitude) plutôt que de threader un
  // nouveau paramètre à travers `buildStatsPanelHTML`/`gatedMods` (déjà 11 paramètres) — transparent
  // pour le reste du pipeline, aucune formule dupliquée. Calculé AVANT la boucle principale : les
  // entrées `warframe_exalted_<id>` peuvent apparaître APRÈS la Warframe dans `rows`.
  const exaltedAbilities = rows
    .filter((r) => r.def.key.startsWith('warframe_exalted_') && r.build && r.build.base_stats
      && (r.build.base_stats.kind === 'gun' || r.build.base_stats.kind === 'melee'))
    .flatMap((r) => {
      const s = computeWeaponStats(r.build.base_stats, loBuildEff(r.build), r.build.kuvaBonus);
      const types = loWeaponTypes(s);
      return types.length ? [{ name: r.def.label, description: types.map((t) => `Inflicts ${LO_EL_LABEL[t] || t} damage.`).join(' ') }] : [];
    });
  rows.forEach(({ def, build: b }, i) => {
    const isFocus = b.category === 'Focus';
    const isFrame = !isFocus && b.base_stats.kind === 'frame' && def.key === 'warframe';
    const isWeapon = !isFocus && (b.base_stats.kind === 'gun' || b.base_stats.kind === 'melee');
    // Aptitudes natives + exaltées (frame seule — cf. exaltedAbilities ci-dessus).
    const framedAbilities = isFrame ? (b.abilities || []).concat(exaltedAbilities) : b.abilities;
    if (isWeapon) {
      const s = computeWeaponStats(b.base_stats, loBuildEff(b), b.kuvaBonus);
      statusSources.push({ label: def.label, types: loWeaponTypes(s) });
    } else {
      // Warframe ET compagnon comptent aussi : statuts d'aptitude (frame — Heat d'Ember,
      // Toxin/Viral de Saryn) + statuts infligés par les MODS équipés (augments de Warframe,
      // préceptes de compagnon — ex. Viral Quills du Panzer Vulpaphyla → Viral) + élément de
      // SORTIE d'un mod ability-gated SATISFAIT (Archon Continuity : Toxin infligé par le kit →
      // Corrosive s'ajoute à la couverture, 2026-07-16 — un mod non déclenché n'ajoute rien).
      const types = [];
      if (isFrame) types.push(...abilityStatuses(framedAbilities).map((a) => a.status));
      types.push(...modStatuses(b.modSlots || []).map((m) => m.status));
      for (const g of gatedMods(b.modSlots || [], framedAbilities)) if (g.ok) types.push(...g.outputs);
      // BUG RÉEL corrigé (2026-09-08, signalé « je ne vois pas le status electrique alors que
      // j'ai l'helminth de volt ainsi que son mod augment qui en donne sur les armes ») : cette
      // couverture ignorait ENTIÈREMENT les statuts qu'une aptitude/un mod IMBIBE sur les ARMES
      // du joueur (Electric Shield, Shock Trooper, Toxic Lash…) — déjà correctement détectés par
      // `weaponStatusBuffs`/`modWeaponBuffs` et affichés dans la section « Weapon status buffs »
      // du panneau de CETTE frame, mais jamais pliés dans la couverture élémentaire du loadout
      // (ces sections sont peuplées séparément juste plus bas, `weaponBuffHTML` dans
      // buildStatsPanelHTML) — un buff qui s'applique réellement aux attaques armées du joueur
      // n'apparaissait donc jamais ici, contrairement aux statuts que la frame inflige elle-même.
      if (isFrame) types.push(...weaponStatusBuffs(framedAbilities).map((w) => w.status));
      types.push(...modWeaponBuffs(b.modSlots || []).map((w) => w.status));
      if (types.length) statusSources.push({ label: def.label, types });
    }
    // `loOptionItem` cherche dans la palette du PICKER (`loOptionsCache`, peuplée seulement pour
    // les VRAIS slots d'un kind, cf. ensureLoadoutOptions/loadoutOptions) — vide pour toute clé
    // synthétique (exalted/claws, jamais dans slotsForKind) → repli sur `def.image_name`, porté
    // directement par l'entrée synthétique (déjà résolu côté serveur, cf. exaltedLoadoutSlots),
    // sinon la vignette tombait sur le texte "EX"/"CLW" au lieu de l'icône réelle de l'arme
    // (2026-09-06, signalé sur capture — même bug pour companion_claws, jamais remarqué avant).
    const it = loOptionItem(def.key, (loDraft.slots[def.key] || {}).item_id, (loDraft.slots[def.key] || {}).isModular);
    const imgName = (it && it.image_name) || def.image_name || null;
    const img = imgName ? `<img src="${IMG_BASE}${esc(imgName)}" alt="" loading="lazy">` : `<span class="lo-rc-tabfb">${esc(def.abbr)}</span>`;
    const on = i === loRecapTab ? ' active' : '';
    const bank = LO_BANK_OF_SLOT[def.key];
    const newBank = lastBank !== null && bank !== lastBank ? ' newbank' : '';
    lastBank = bank;
    tabs.push(`<button type="button" class="lo-rc-tab lo-acc-${def.key}${on}${newBank}" data-tab="${i}" role="tab" aria-selected="${i === loRecapTab}" data-tip="${esc(def.label)} · ${esc(b.name)}" aria-label="${esc(def.label)}: ${esc(b.name)}">
      <span class="lo-rc-tabimg">${img}</span><span class="lo-rc-tablab">${esc(def.abbr)}</span></button>`);
    // La frame est AUSSI cible du cross-slot (cls 'frame') : elle ne reçoit que les buffs
    // « joueur » des autres slots (Bond mods du compagnon — Seismic Bond « your Ability
    // Efficiency » ×10 stacks…), jamais les buffs d'arme (cf. classifyCrossStat).
    let cross = isWeapon ? loCrossEff(rows, i, LO_CROSS_CLASS[def.key])
      : (isFrame ? loCrossEff(rows, i, 'frame') : { eff: null, sources: [] });
    // Beast Claws liées au compagnon (def.key synthétique 'companion_claws', cf. renderLoadoutRecap) :
    // aucune classe de cross-slot normale (LO_CROSS_CLASS n'a pas 'companion_claws', volontaire —
    // rien ne cible « Companion » comme une arme) MAIS peuvent porter Hunter Synergy/Mecha Overdrive
    // (siphon, cf. loCompanionSiphonEff) — plié dans le MÊME panneau conditionnel que le cross-slot.
    if (def.key === 'companion_claws') cross = mergeCrossEff(cross, loCompanionSiphonEff(rows, b.modSlots || []));
    // Compagnon (créature elle-même) : peut porter Link Fiber/Redirection/Vitality (siphon
    // Warframe→compagnon, cf. loFrameSiphonEff/parseFrameStatSiphon) — même panneau conditionnel.
    if (def.key === 'companion') cross = mergeCrossEff(cross, loFrameSiphonEff(rows, b.modSlots || []));
    // Perks Incarnon (armes seules — is_incarnon n'existe pas sur une Warframe) : cf.
    // incarnonEffFromChoice, toujours conditionnel (jamais dans le panneau de base).
    if (isWeapon) cross = mergeCrossEff(cross, incarnonEffFromChoice(b.incarnonCatalog, b.incarnonChosen));
    // Focus School (Tektolyst Artifact, base_stats NULL) : panneau DÉDIÉ (bonus Opérateur/Amp des
    // mods équipés, pas un combat stat panel) — modEffectText calculé ici (module pur sans import,
    // cf. tektolyst-stats.mjs) plutôt que dans focusStatsPanelHTML.
    const panel = isFocus
      ? focusStatsPanelHTML((b.modSlots || []).map((s) => ({ ...s, effectText: s.mod ? modEffectText(s.mod, s.rank) : null })))
      : buildStatsPanelHTML(b.base_stats, b.modSlots || [], b.arcaneSlots || [],
        isWeapon ? b.kuvaBonus : null, isFrame ? framedAbilities : null, isFrame ? resolveShardRows(b.shards) : [], cross.eff,
        isFrame ? shardStatEffects(b.shards) : null, collectRivenExtraRows(b.modSlots || []), cross.sources,
        isWeapon ? equippedFrameName : null);
    panels.push(`<div class="lo-rc-panel lo-acc-${def.key}${on}" data-tab="${i}" role="tabpanel">
      <div class="lo-rc-blockhead"><span class="lo-rc-bk">${esc(def.label)}</span><span class="lo-rc-bn">${esc(b.name)}</span></div>
      ${panel || '<div class="lo-rc-empty">No base stats for this item.</div>'}</div>`);
  });

  // Couverture élémentaire AVEC SOURCE : par type de statut (élément), quel(s) slot(s) l'infligent
  // (armes + Warframe). Un élément couvert par ≥2 sources = redondance → warning + ligne surlignée.
  const bySrc = new Map(); // element → [labels de slot]
  for (const w of statusSources) {
    for (const t of w.types.filter((x) => LO_ELEMENTS.has(x))) {
      if (!bySrc.has(t)) bySrc.set(t, []);
      if (!bySrc.get(t).includes(w.label)) bySrc.get(t).push(w.label);
    }
  }
  const covEls = loSortTypes([...bySrc.keys()]);

  // Rang de PUCES compact (une ligne, pas une liste empilée) : reste visible d'un coup d'œil sans
  // manger de hauteur — 2026-07-15, l'ancienne liste 1-ligne-par-élément forçait à tout renvoyer en
  // pied de carte pour ne pas écraser les onglets/le readout. Source(s) + flag redondance en tooltip
  // (pas de texte inline) : la puce porte déjà l'essentiel (élément + un point d'alerte si doublon).
  // STYLÉE (2026-09-08, re-signalé « je ne sais pas à quel endroit tu as stylisé le tooltip, je
  // parlais de l'endroit du screenshot » — CETTE puce précisément) : `title` natif (bulle OS, hors
  // palette) → `data-tip` (popover `.tip-pop` générique, cf. app.js, même mécanisme déjà posé sur
  // les 3 sections Ability/Weapon/Mod status effects juste avant).
  const coverageHTML = covEls.length ? `<div class="lo-rc-cover">
    <span class="lo-rc-covlabel">Element coverage</span>
    <div class="lo-rc-covchips">${covEls.map((t) => {
      const src = bySrc.get(t);
      const dup = src.length >= 2;
      const tip = `${src.join(' · ')}${dup ? ' — applied by multiple slots, diversify to cover more enemy resistances' : ''}`;
      return `<span class="lo-rc-covchip${dup ? ' dup' : ''}" data-tip="${esc(tip)}" tabindex="0">${loElChip(t)}${dup ? '<span class="lo-rc-covflag" aria-hidden="true">⚠</span>' : ''}</span>`;
    }).join('')}</div>
  </div>` : '';

  // 2026-09-06, demandé (screenshot) : cette entête (couverture élémentaire + onglets de slot +
  // toggle conditionnels) reste STICKY en haut de la colonne droite pendant que `.lo-rc-panels`
  // (le readout, potentiellement long) défile SOUS elle — même esprit que le reste du site
  // (`.subnav`/`.filters`), possible depuis que `.lo-editaside` défile en interne (cf. style.css).
  return `<div class="lo-recap-inner">
    <div class="lo-rc-sticky">
      <div class="lo-rc-top">
        <div class="lo-rc-head">Combined stats</div>
        ${coverageHTML}
      </div>
      <div class="lo-rc-tabs" role="tablist" aria-label="Loadout slots">${tabs.join('')}</div>
      <button type="button" class="bstat-cond-toggle lo-rc-cond" aria-pressed="false" data-tip="Conditional buffs at full stacks · 12× combo · one status per damage type dealt · arcanes included — Archon Shards always shown separately, outside this toggle"><span class="bstat-cond-knob" aria-hidden="true"></span>Apply conditionals</button>
    </div>
    <div class="lo-rc-panels">${panels.join('')}</div>
  </div>`;
}

// ===== Sauvegarde auto (debounce) =====
// Toute mutation de l'éditeur programme une sauvegarde différée : POST la 1re fois (capture l'id
// renvoyé → les suivantes sont des PUT). Sérialisé : une seule requête en vol, une mutation
// survenue entre-temps est rejouée au retour (loPending). Plus de bouton « Save » explicite.
function scheduleLoadoutSave() {
  if (!loDraft) return;
  setLoSaveState('dirty');
  clearTimeout(loSaveTimer);
  loSaveTimer = setTimeout(persistLoadout, 550);
}

// Corps de sauvegarde PARTAGÉ (persistLoadout ci-dessous + le changement de lien "copier depuis",
// cf. renderLoadoutEditor) — un seul endroit construit {name,slots,kind,link_*} pour ne jamais les
// désynchroniser entre les 2 chemins d'écriture.
function loBuildSaveBody() {
  const slots = {};
  // Slot modulaire (Amp, Companion sur Hound/MOA) : `v.item_id` reste le nom de champ interne côté
  // front (loDraft ne distingue pas item/modulaire par un 2ᵉ nom de champ, cf. openLoadoutEditor/
  // picker), mais le serveur (cleanLoadoutSlots) attend `modular_id` pour ces sélections — traduit
  // ici SEUL point de contact avec l'API. Décidé par `v.isModular` (À L'INSTANCE, posé par le
  // picker/l'hydratation, 2026-09-07) et non par une définition statique de slot : Companion est
  // HYBRIDE (item Pet/Sentinel OU modulaire Hound/MOA selon ce qui est réellement choisi).
  for (const [k, v] of Object.entries(loDraft.slots)) {
    slots[k] = v.isModular
      ? { modular_id: v.item_id, config_id: v.config_id || null }
      : { item_id: v.item_id, config_id: v.config_id || null };
  }
  const body = { name: (loDraft.name || '').trim() || 'Loadout', slots, kind: loDraft.kind };
  // Lien permanent Combined→Warframe/Vehicle (2026-09-06, demandé « transforme le raccourci en
  // lien permanent ») : envoyé à CHAQUE sauvegarde (pas seulement au changement de lien) pour
  // qu'un lien déjà posé survive à toute mutation ultérieure (pick d'item, renommage…) — `null`
  // explicite si jamais posé, jamais omis (omettre laisserait le serveur PRÉSERVER l'ancienne
  // valeur, correct seulement si `loDraft` la reflète déjà fidèlement, ce qui est le cas ici).
  if (loDraft.kind === 'combined') {
    body.link_warframe_id = loDraft.link_warframe_id ?? null;
    body.link_vehicle_id = loDraft.link_vehicle_id ?? null;
  }
  return body;
}
async function persistLoadout() {
  clearTimeout(loSaveTimer); loSaveTimer = null;
  if (!loDraft) return;
  if (loSaving) { loPending = true; return; }   // requête déjà en vol → rejouer après
  loSaving = true; loPending = false;
  setLoSaveState('saving');
  const body = loBuildSaveBody();
  try {
    if (loDraft.id != null) await api(`/api/loadouts/${loDraft.id}`, { method: 'PUT', body });
    else { const r = await api('/api/loadouts', { method: 'POST', body }); if (loDraft) loDraft.id = r.id ?? null; }
    setLoSaveState(loPending ? 'dirty' : 'saved');
  } catch (e) {
    setLoSaveState('error'); toast(e.message);
  } finally {
    loSaving = false;
    if (loPending && loDraft) persistLoadout();   // rejoue la dernière mutation
  }
}

// Indicateur d'état de sauvegarde (footer de l'éditeur).
const LO_SAVE_LABEL = { saved: 'Saved', saving: 'Saving…', dirty: 'Unsaved changes', error: 'Save failed — retry' };
function setLoSaveState(s) { loSaveState = s; syncLoadoutSaveState(); }
function syncLoadoutSaveState() {
  const el = $('.lo-savestate', loModal); if (!el) return;
  el.textContent = LO_SAVE_LABEL[loSaveState] || '';
  el.dataset.state = loSaveState;
}

async function deleteLoadout() {
  if (!loDraft || loDraft.id == null) return;
  if (!await confirmDialog(`Delete "${loDraft.name || 'this loadout'}"?`, { title: 'Delete loadout' })) return;
  clearTimeout(loSaveTimer); loSaveTimer = null; loSaveState = 'saved';
  const id = loDraft.id;
  try { await api(`/api/loadouts/${id}`, { method: 'DELETE' }); } catch (e) { toast(e.message); return; }
  toast('Loadout deleted'); hideLoadout(); loadLoadouts();
}

$('#loadoutClose').addEventListener('click', closeLoadout);
loModal.addEventListener('click', (e) => {
  if (e.target !== loModal) return;
  if (loPickerKey) { loPickerKey = null; renderLoadoutEditor(); } // picker ouvert : revient à l'éditeur
  else closeLoadout();
});
// Échap : l'éditeur ne réagit QUE s'il est l'écran du dessus. « Open <build> ↗ » laisse l'éditeur
// ouvert SOUS la fiche d'objet (ou, pour le slot Amp, SOUS l'éditeur modulaire, cf.
// renderLoadoutPicker) → sans ce garde, un seul Échap fermait les deux (les deux écouteurs se
// déclenchent sur le même événement, celui-ci étant enregistré en premier).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || loModal.hidden || !modal.hidden || !modModal.hidden) return;
  if (loPickerKey) { loPickerKey = null; renderLoadoutEditor(); } // picker ouvert : revient à l'éditeur
  else closeLoadout();
});

// ============ MODAL OBJET ============
const modal = $('#modal');
function closeModalDom() {
  if (modal.hidden) return;
  modal.hidden = true; state.openItemId = null; loadCatalog(); refreshStats();
  // Fiche ouverte DEPUIS l'éditeur de loadout (resté ouvert dessous) : on le remet à jour en place,
  // sans le rouvrir. Sinon : un changement de build (statut, nom…) via la fiche doit se répercuter
  // sur les pastilles de la grille Loadouts (sinon obsolètes jusqu'au reload).
  if (!loModal.hidden) refreshLoadoutAfterBuild();
  else if ($('#arPaneLoadouts')?.classList.contains('active')) loadLoadouts();
  // Fiche ouverte DEPUIS le form riven (rv-wpick) : pas de handle direct sur la feuille (elle
  // n'est jamais importée ici) → événement, elle rafraîchit son aperçu de build en place si besoin.
  const rvForm = $('#rvFormModal');
  if (rvForm && !rvForm.hidden) document.dispatchEvent(new CustomEvent('rv:buildClosed'));
}
function closeModal() { if (!modal.hidden) { closeModalDom(); routeModalClosed(); } }
$('#modalClose').addEventListener('click', closeModal);
modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden && statusCodexModal.hidden) closeModal(); });

async function openItem(id) {
  routeModalOpened({ type: 'item', id });
  state.openItemId = id;
  state.openCtx = { cfgBase: '/api/configs', reload: () => openItem(id) };
  const d = await api('/api/items/' + id);
  state.openItemSlot = d.item.slot;
  state.openItemCategory = d.item.category;
  state.openItemType = d.item.type;
  state.openItemName = d.item.name;
  state.openModularKind = null;
  state.openModularPrimaryPartId = null;
  // Polarités natives (non-forma) de l'objet (WFCD polarities/exilus_polarity) → pré-remplit
  // les slots s1..s8/exilus du build creator avec la vraie polarité de départ (configCard).
  state.openItemPolarities = d.item.polarities || [];
  state.openItemExilusPolarity = d.item.exilus_polarity || null;
  // Polarité Aura native (WFCD `aura`) — forme principale, et forme JUMELLE pour une frame à
  // double forme (Sirius & Orion) : toggle dans configCard (state.openItemAltAbilities.length).
  state.openItemAuraPolarity = d.item.aura_polarity || null;
  state.openItemAltAuraPolarity = d.item.alt_aura_polarity || null;
  // Stats de base rang 30 (WFCD) → panneau de stats de build en direct (null = pas de panneau,
  // ex. base non ré-enrichie ou objet trop récent pour WFCD).
  state.openItemBaseStats = d.item.base_stats || null;
  // Frame à double forme (Sirius & Orion) : stats de base PROPRES de la forme jumelle (répartition
  // vie/bouclier/armure différente, vérifié wiki) — vide pour toute Warframe à forme unique.
  state.openItemAltBaseStats = d.item.alt_base_stats || null;
  // Bonus Valence (Kuva/Tenet/Coda) : propriété de l'exemplaire (user_item), lu à part de
  // base_stats (WFCD, partagé catalogue) — cf. renderKuvaBonusStrip.
  state.openItemKuvaBonus = (d.item.is_kuva_tenet_coda && d.user.kuva_bonus_element)
    ? { type: d.user.kuva_bonus_element, pct: d.user.kuva_bonus_pct || 0 } : null;
  // Catalogue des perks Incarnon de l'arme (null si non-Incarnon) → lu par configCard.
  state.openItemIncarnon = d.item.is_incarnon ? (d.item.incarnon_perks || []) : null;
  // Adaptateur INSTALLÉ (≠ simplement possédé/capable) sur CET exemplaire → seul cas où le tag
  // « Incarnon traits missing » a un sens (buildTagVisible).
  state.openItemIncarnonInstalled = d.item.is_incarnon ? !!d.user.incarnon : false;
  // 4 aptitudes natives (WFCD, capturées enrich) → rangée cliquable Helminth dans configCard
  // (remplace le vieux menu déroulant « Uses a Helminth ability », cf. wireHelmClicks).
  state.openItemAbilities = (state.openItemSlot === 'Warframe' && d.item.abilities) ? d.item.abilities : [];
  // Frame à double forme (hold-swap, ex. Sirius & Orion) : les 4 aptitudes propres de la forme
  // JUMELLE (même forme que abilities) — vide pour toute Warframe à forme unique.
  state.openItemAltAbilities = (state.openItemSlot === 'Warframe' && d.item.alt_abilities) ? d.item.alt_abilities : [];
  // Le menu Helminth n'apparaît que pour les Warframes : inutile de charger les
  // aptitudes possédées pour une arme ou un compagnon.
  // Aptitudes proposées dans le picker de build : Warframes subsumées + capacités innées débloquées.
  if (d.item.slot === 'Warframe') {
    const h = await api('/api/helminth-owned');
    state.ownedHelminth = [...h.abilities, ...(h.innate || [])];
  } else {
    state.ownedHelminth = [];
  }
  $('#mImg').replaceWith(Object.assign(imgTile(d.item, 'modal-img'), { id: 'mImg' }));
  $('#mTitle').innerHTML = `${esc(d.item.name)}${d.item.is_prime ? ' <span class="badge-prime">Prime</span>' : ''}`;
  $('#mMeta').textContent = `${d.item.category}${d.item.type ? ' · ' + d.item.type : ''}${d.item.mastery_req ? ' · MR' + d.item.mastery_req : ''}${d.item.introduced ? ' · introduced ' + d.item.introduced : ''}`;
  // Beast Claws : page wiki PARTAGÉE par toutes les races (« Claws (Beast) »), pas une page par
  // arme — wikiUrl(name) dériverait une URL 404 (« Smeeta_Kavat_Claws » n'existe pas).
  $('#mWiki').href = d.item.type === 'BeastClaws' ? 'https://wiki.warframe.com/w/Claws_(Beast)' : wikiUrl(d.item.name);
  $('#mOwned').checked = d.user.owned;
  $('#mNotes').value = d.user.notes || '';
  renderIncarnonStrip(d.item, d.user.owned, d.user.incarnon, d.user.incarnon_owned);
  renderKuvaBonusStrip(d.item, d.user.owned, state.openItemKuvaBonus, () => openItem(id));
  renderLinks(d);
  renderConfigs(d.configs);
  // Badge "New" (2026-09-12) : ce GET vient d'effacer config.is_new côté serveur (cf.
  // renderConfigTabs) si l'une des configs en portait un — signale aux pastilles de nav de se
  // recalculer (même patron que openModular ci-dessous), sans savoir ICI si l'onglet Arsenal
  // doit vraiment se masquer (peut rester allumé par un AUTRE item/config non vu).
  if (d.configs.some((c) => c.is_new)) document.dispatchEvent(new CustomEvent('newbadges:cleared'));
  modal.hidden = false;
  // Possession implicite (exaltée/Venari = posséder la frame) : le toggle « Owned » n'a pas de
  // sens ici, on le masque ; l'état réel et le porteur sont montrés par renderLinks.
  state.openImplicit = !!(d.links && d.links.implicitOwned);
  const ownRow = $('.own-row'); if (ownRow) ownRow.hidden = state.openImplicit;
  const saveOwn = async () => {
    const want = $('#mOwned').checked;
    try {
      await api(`/api/items/${id}/ownership`, { method: 'PUT', body: { owned: want, notes: $('#mNotes').value } });
    } catch (err) {
      $('#mOwned').checked = !want; // refus serveur (ex. configs existantes) : on rétablit
      toast(err.message);
      return;
    }
    // Le toggle Incarnon ne s'active que si l'arme est possédée → on re-rend le bandeau.
    if (d.item.is_incarnon) renderIncarnonStrip(d.item, want, $('#mIncToggle')?.checked || false, $('#mIncOwnToggle')?.checked || false);
    toast('Saved');
  };
  $('#mOwned').onchange = saveOwn;
  $('#mNotes').onchange = saveOwn;
  $('#addConfig').onclick = async () => {
    // Le bouton reste cliquable même non possédé : on explique pourquoi l'ajout est refusé.
    // Exaltée/Venari : possession implicite → on laisse le serveur trancher (il vérifie la frame).
    if (!state.openImplicit && !$('#mOwned').checked) { toast('You must own this item to add a config.'); return; }
    const latest = state.lines.find((l) => l.latest);
    try {
      const r = await api(`/api/items/${id}/configs`, { method: 'POST', body: { build_version: latest ? latest.value : null } });
      state.activeConfigId = r.id; // ouvre directement le nouvel onglet
      openItem(id);
    } catch (err) { toast(err.message); } // ex. exaltée dont la frame n'est pas possédée (409)
  };
}

// Section « liens » du modal : exaltées d'une Warframe, Beast Claws d'un compagnon, porteur
// d'une exaltée/Claws, ou note « pas d'arme » (Kubrow/Kavat). Tuiles cliquables →
// ouvrent l'objet lié dans le même modal (où l'on peut créer ses builds).
function renderLinks(d) {
  const box = $('#mLinks'); box.innerHTML = ''; box.hidden = true;
  const L = d.links || {};
  const tile = (t, sub) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'mlink-tile' + (t.owned ? ' owned' : '');
    el.append(imgTile(t, 'mlink-img'));
    const meta = document.createElement('div'); meta.className = 'mlink-meta';
    meta.innerHTML = `<span class="mlink-name">${esc(t.name)}${t.is_prime ? '<span class="badge-prime">Prime</span>' : ''}</span><span class="mlink-sub">${esc(sub || t.category)}</span>`;
    el.append(meta);
    const dot = document.createElement('span');
    dot.className = 'mlink-own' + (t.owned ? ' on' : ''); dot.title = t.owned ? 'Owned' : 'Not owned';
    el.append(dot);
    el.addEventListener('click', () => openItem(t.id));
    return el;
  };
  const group = (label, tiles) => {
    const g = document.createElement('div'); g.className = 'mlink-group';
    const h = document.createElement('span'); h.className = 'mlink-label'; h.textContent = label; g.append(h);
    const row = document.createElement('div'); row.className = 'mlink-row';
    tiles.forEach((el) => row.append(el)); g.append(row);
    return g;
  };
  const parts = [];
  if (L.grantedBy) parts.push(group('Granted by', [tile(L.grantedBy, L.grantedBy.category)]));
  if (L.exalted && L.exalted.length) parts.push(group(L.exalted.length > 1 ? 'Exalted weapons' : 'Exalted weapon',
    L.exalted.map((t) => tile(t, t.category === 'Pet' ? 'Exalted companion' : 'Exalted'))));
  // Petite tuile comme les autres groupes de liens (pas la carte pleine — trop lourd ici,
  // essayé puis rejeté 2026-07-30) : cliquer ouvre quand même la fiche/build de l'arme. `L.weapon`
  // ne couvre plus QUE les Beast Claws (2026-09-07 : l'arme de sentinelle n'a plus de lien à un
  // porteur précis, le joueur l'équipe librement — cf. resolveItemLinks/src/links.mjs).
  if (L.weapon) parts.push(group('Claws', [tile(L.weapon, 'Beast Claws')]));
  if (L.companion) parts.push(group('Equipped by', [tile(L.companion, L.companion.category)]));
  if (L.noWeapon) {
    const note = document.createElement('p'); note.className = 'mlink-note';
    note.textContent = 'This companion fights with innate attacks — no separate weapon to equip.';
    parts.push(note);
  }
  if (!parts.length) return;
  parts.forEach((p) => box.append(p));
  box.hidden = false;
}

function lineLabel(l) {
  if (l.latest) return `${l.major} — LATEST`;
  return l.kind === 'mainline' ? `${l.major} — MAINLINE` : `${l.major}.${l.minor} — HOTFIX`;
}
function versionOptions(selected) {
  // placeholder masqué dans la liste déroulante (cf. enhanceSelect) : sert seulement de libellé quand aucune version n'est choisie
  const opts = ['<option value="" hidden>— build version —</option>'];
  for (const l of state.lines) opts.push(`<option value="${l.value}" ${l.value === selected ? 'selected' : ''}>${esc(lineLabel(l))}</option>`);
  return opts.join('');
}
function renderConfigs(configs) {
  renderConfigTabs($('#configList'), configs, 'No configuration. Add one to track your builds.');
}

// Sélecteur de configs façon arsenal : un onglet par loadout, une seule config affichée à la
// fois. L'onglet actif persiste à travers les rechargements via state.activeConfigId (sinon
// éditer un nom rebasculerait sur la première config). Partagé par le modal objet et modulaire.
function renderConfigTabs(listEl, configs, emptyMsg) {
  listEl.innerHTML = '';
  if (!configs.length) { listEl.innerHTML = `<p class="empty">${esc(emptyMsg)}</p>`; return; }

  let active = configs.findIndex((c) => c.id === state.activeConfigId);
  if (active < 0) active = 0;

  const tabs = document.createElement('div');
  tabs.className = 'cfg-tabs';
  tabs.setAttribute('role', 'tablist');
  configs.forEach((c, i) => {
    const sev = c.status === 'done' ? 'done' : c.status === 'to_build' ? 'tbuild' : 'wip';
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'cfg-tab' + (i === active ? ' active' : '');
    tab.dataset.idx = i;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', i === active ? 'true' : 'false');
    // (icône import) = « Auto imported » (indicateur de provenance, jamais un statut) — même icône que le chip
    // plein de configCard, réduite à un glyphe seul faute de place dans un onglet skewé étroit.
    // Badge "New" (2026-09-11/12, corrigé) : ouvrir la fiche efface `config.is_new` côté serveur
    // (cf. GET /api/items/:id) — sans cet indicateur, l'effacement était TOTALEMENT silencieux, le
    // signalé « je ne vois jamais le badge » venait de là (ouvrir la fiche pour vérifier suffisait
    // à l'effacer avant même de le voir une seule fois, sur la carte catalogue ou ici). Toujours
    // affiché sur CETTE ouverture (la réponse le porte encore `true`), disparaît à la suivante.
    tab.innerHTML = `<span class="cfg-tab-dot ${sev}" aria-hidden="true"></span><span class="cfg-tab-name">${esc(c.name || 'Config')}</span>${c.is_new ? '<span class="cfg-tab-new" data-tip="New build from your last import">New</span>' : ''}${c.is_auto_import ? '<span class="cfg-tab-auto" data-tip="Auto imported"><img src="/icons/auto-import.svg" alt=""></span>' : ''}`;
    tabs.appendChild(tab);
  });
  listEl.appendChild(tabs);

  const panel = document.createElement('div');
  panel.className = 'cfg-panel';
  panel.setAttribute('role', 'tabpanel');
  listEl.appendChild(panel);

  const show = (i) => {
    state.activeConfigId = configs[i].id;
    $$('.cfg-tab', tabs).forEach((t, j) => {
      const on = j === i;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panel.innerHTML = '';
    const card = configCard(configs[i]);
    panel.appendChild(card);
    // Le nom se met à jour en direct sur l'onglet pendant la frappe (le save/reload ne survient
    // qu'au blur) pour que l'étiquette reste fidèle au champ.
    const nameInput = $('.cname', card);
    if (nameInput) nameInput.addEventListener('input', () => {
      $('.cfg-tab-name', tabs.children[i]).textContent = nameInput.value || 'Config';
    });
  };
  $$('.cfg-tab', tabs).forEach((t) => t.addEventListener('click', () => show(+t.dataset.idx)));
  show(active);
}

// Bandeau « Incarnon Genesis » du modal (armes Incarnon) : état adaptateur EN POCHE / INSTALLÉ.
// 2 toggles distincts (armes Genesis seulement — un Incarnon INNÉ n'a pas d'adaptateur à farmer,
// juste un état débloqué/verrouillé). « Adapter owned » sert aussi la tuile Circuit Steel Path
// (annotateCircuitOwnership, routes/public.mjs) : sans lui, une arme dont l'adaptateur est déjà
// en poche mais pas encore posé réapparaissait « à farmer » sur le Circuit (signalé). Les 2
// toggles sont désactivés tant que l'arme n'est pas possédée (on ne track que ce qu'on a) ;
// « Installed » est en plus désactivé tant que l'adaptateur n'est pas en poche (couplage
// serveur identique, cf. routes/catalog.mjs PUT /items/:id/incarnon).
function renderIncarnonStrip(item, owned, unlocked, adapterOwned) {
  const box = $('#mIncarnon');
  if (!item.is_incarnon) { box.hidden = true; box.innerHTML = ''; return; }
  const innate = item.incarnon_innate;
  const onWord = innate ? 'Unlocked' : 'Installed', offWord = innate ? 'Locked' : 'Not installed';
  const title = innate ? 'Innate Incarnon' : 'Incarnon Genesis';
  const sub = !owned ? 'Own this weapon to track its Incarnon.'
    : (innate ? 'This weapon’s Incarnon is innate — unlock its evolutions through its weekly challenges.'
              : 'Earn the adapter from Steel Path Circuit, then install it at Cavalero.');
  box.hidden = false;
  const rerender = (u, a) => renderIncarnonStrip(item, owned, u, a);
  const adapterToggle = (!innate) ? `
    <label class="switch energy minc-toggle">
      <input type="checkbox" id="mIncOwnToggle" ${adapterOwned ? 'checked' : ''} ${owned ? '' : 'disabled'}>
      <span></span><em>${adapterOwned ? 'Adapter owned' : 'No adapter yet'}</em>
    </label>` : '';
  box.innerHTML = `
    <span class="minc-emblem">${INC_EMBLEM}</span>
    <div class="minc-body">
      <span class="minc-title">${title}</span>
      <span class="minc-sub">${sub}</span>
    </div>
    <div class="minc-toggles">
      ${adapterToggle}
      <label class="switch energy minc-toggle">
        <input type="checkbox" id="mIncToggle" ${unlocked ? 'checked' : ''} ${(owned && (innate || adapterOwned)) ? '' : 'disabled'}>
        <span></span><em>${unlocked ? onWord : offWord}</em>
      </label>
    </div>`;
  // Un <input disabled> ne déclenche ni click ni change → un clic dessus reste muet, sans
  // expliquer pourquoi (signalé : cliquer « Adapter owned » sans posséder l'arme ne dit rien,
  // contrairement au reste de l'app où une action refusée affiche toujours un toast). Le
  // <label> lui, reçoit le clic même si son input est désactivé → interceptée là.
  $$('.minc-toggle', box).forEach((label) => {
    label.addEventListener('click', (e) => {
      const input = label.querySelector('input');
      if (!input.disabled) return;
      e.preventDefault();
      toast(!owned ? 'You must own this weapon first.' : 'Own the Incarnon adapter first.');
    });
  });
  const ownCb = $('#mIncOwnToggle', box);
  if (ownCb) ownCb.addEventListener('change', async (e) => {
    const want = e.target.checked;
    let r;
    try { r = await api(`/api/items/${item.id}/incarnon`, { method: 'PUT', body: { owned: want } }); }
    catch (err) { e.target.checked = !want; toast(err.message); return; }
    toast(want ? 'Adapter marked owned' : 'Adapter marked not owned');
    rerender(r.unlocked, r.owned);
    refreshStats();
  });
  const cb = $('#mIncToggle', box);
  if (cb) cb.addEventListener('change', async (e) => {
    const want = e.target.checked;
    let r;
    try { r = await api(`/api/items/${item.id}/incarnon`, { method: 'PUT', body: { unlocked: want } }); }
    catch (err) { e.target.checked = !want; toast(err.message); return; }
    toast(want ? `Incarnon ${onWord.toLowerCase()}` : `Incarnon ${offWord.toLowerCase()}`);
    rerender(r.unlocked, r.owned);
    refreshStats();
  });
}

// ===== Bonus Valence (Kuva/Tenet/Coda) =====
// Choix de l'élément + magnitude (0-60%) du bonus roulé/affiné en jeu (Valence Fusion) — propre
// à l'exemplaire possédé (user_item), PAS à un build (cf. cleanKuvaBonus, server.mjs). `onSaved`
// recharge tout le modal (les configCard ouvertes lisent state.openItemKuvaBonus à leur montage,
// pas de dépendance réactive — plus simple qu'un re-render ciblé de chaque rack ouvert).
function renderKuvaBonusStrip(item, owned, bonus, onSaved) {
  const box = $('#mKuvaBonus');
  if (!item.is_kuva_tenet_coda) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  const el = bonus?.type || '';
  const pct = bonus?.pct ?? KUVA_BONUS_MIN_PCT;
  box.innerHTML = `
    <span class="minc-emblem mkuva-emblem">✦</span>
    <div class="minc-body">
      <span class="minc-title">Valence bonus</span>
      <span class="minc-sub">${owned ? 'Bonus damage type rolled on this weapon (Valence Fusion) — feeds the stats readout.' : 'Own this weapon to track its Valence bonus.'}</span>
    </div>
    <div class="mkuva-picker">
      <select id="mKuvaEl" ${owned ? '' : 'disabled'}>
        <option value="">No bonus</option>
        ${KUVA_BONUS_ELEMENTS.map((k) => `<option value="${k}" ${k === el ? 'selected' : ''}>${k[0].toUpperCase()}${k.slice(1)}</option>`).join('')}
      </select>
      <div class="mkuva-pct">
        <input type="number" id="mKuvaPct" min="${KUVA_BONUS_MIN_PCT}" max="${KUVA_BONUS_MAX_PCT}" step="1" value="${pct}" ${owned ? '' : 'disabled'}>
        <span class="mkuva-pct-sign">%</span>
      </div>
      <div class="mkuva-steps">
        <button type="button" class="mkuva-step" data-d="-1" aria-label="Decrease" ${owned ? '' : 'disabled'}>−</button>
        <button type="button" class="mkuva-step" data-d="1" aria-label="Increase" ${owned ? '' : 'disabled'}>+</button>
      </div>
    </div>`;
  if (!owned) return;
  // Sauvegarde silencieuse (pas de reload complet du modal, esprit léger — un reload plein
  // ferait retomber les rack de mods ouverts, cf. le bug « la popup se ferme » signalé) : on ne
  // recharge que si l'élément change vraiment (affecte le nom/l'icône affichés ailleurs) ; le %
  // seul se contente de patcher state + toast, pas de re-render de tout le modal.
  let saved = { element: el || null, pct };
  const commitPct = async (pctVal) => {
    pctVal = Math.min(Math.max(Math.round(pctVal) || KUVA_BONUS_MIN_PCT, KUVA_BONUS_MIN_PCT), KUVA_BONUS_MAX_PCT);
    $('#mKuvaPct', box).value = pctVal;
    if (pctVal === saved.pct) return;
    try { await api(`/api/items/${item.id}/kuva-bonus`, { method: 'PUT', body: { element: saved.element, pct: pctVal } }); }
    catch (err) { toast(err.message); return; }
    saved.pct = pctVal;
    if (bonus) bonus.pct = pctVal;
    toast('Valence bonus saved');
  };
  $('#mKuvaEl', box).addEventListener('change', async () => {
    const element = $('#mKuvaEl', box).value || null;
    try { await api(`/api/items/${item.id}/kuva-bonus`, { method: 'PUT', body: { element, pct: saved.pct } }); }
    catch (err) { toast(err.message); return; }
    saved.element = element;
    toast('Valence bonus saved');
    onSaved();
  });
  // 'change' seul (pas 'input') : ne se déclenche qu'au blur/Enter/flèches natives, jamais à
  // chaque frappe — évite de spammer l'API et de perdre le focus pendant la saisie.
  $('#mKuvaPct', box).addEventListener('change', () => commitPct(+$('#mKuvaPct', box).value));
  $$('.mkuva-step', box).forEach((b) => b.addEventListener('click', () => {
    const input = $('#mKuvaPct', box);
    commitPct((+input.value || 0) + (+b.dataset.d));
  }));
}

// ===== Archon Shards (Warframes) =====
// 6 couleurs in-game ; chaque slot peut être normal ou Tauforged (variante boostée, plus brillante).
// On affiche les VRAIES icônes du jeu (PNG officiels bundlés dans /icons/shards/) ; la couleur
// sert au halo Tauforged. Pas d'image Tauforged dédiée côté WFCD (juste un calque de glow seul,
// inexploitable) → Tauforged = même icône + glow CSS qui épouse l'alpha du PNG.
const SHARD_META = {
  crimson: { label: 'Crimson', color: '#ff4d5e' },
  amber:   { label: 'Amber',   color: '#ffb24d' },
  azure:   { label: 'Azure',   color: '#4bb8ff' },
  emerald: { label: 'Emerald', color: '#43e0a0' },
  topaz:   { label: 'Topaz',   color: '#ffe04d' },
  violet:  { label: 'Violet',  color: '#b97dff' },
};
const SHARD_ORDER = ['crimson', 'amber', 'azure', 'emerald', 'topaz', 'violet'];
const shardImg = (c) => `/icons/shards/${c}.png`;

// Bonus par couleur (comme en jeu). `base` = valeur normale, `tau` = valeur Tauforged (plus forte).
// Miroir de SHARD_BONUS_IDS côté serveur (src/validation.mjs) — garder les ids synchrones.
const SHARD_BONUSES = {
  crimson: [
    { id: 'melee_cd', label: 'Melee Critical Damage', base: '+25%', tau: '+37.5%' },
    { id: 'pri_status', label: 'Primary Status Chance', base: '+25%', tau: '+37.5%' },
    { id: 'sec_crit', label: 'Secondary Critical Chance', base: '+25%', tau: '+37.5%' },
    { id: 'strength', label: 'Ability Strength', base: '+10%', tau: '+15%' },
    { id: 'duration', label: 'Ability Duration', base: '+10%', tau: '+15%' },
  ],
  amber: [
    { id: 'max_energy_spawn', label: 'Max Energy on Spawn', base: '+30%', tau: '+45%' },
    { id: 'health_orb', label: 'Health Orb Effectiveness', base: '+100%', tau: '+150%' },
    { id: 'energy_orb', label: 'Energy Orb Effectiveness', base: '+50%', tau: '+75%' },
    { id: 'casting_speed', label: 'Casting Speed', base: '+25%', tau: '+37.5%' },
    { id: 'parkour', label: 'Parkour Velocity', base: '+15%', tau: '+22.5%' },
  ],
  azure: [
    { id: 'health', label: 'Health', base: '+150', tau: '+225' },
    { id: 'shield', label: 'Shield Capacity', base: '+150', tau: '+225' },
    { id: 'energy', label: 'Max Energy', base: '+50', tau: '+75' },
    { id: 'armor', label: 'Armor', base: '+150', tau: '+225' },
    { id: 'health_regen', label: 'Health Regeneration', base: '+5/s', tau: '+7.5/s' },
  ],
  emerald: [
    { id: 'toxin_status', label: 'Toxin Status Damage', base: '+30%', tau: '+45%' },
    { id: 'toxin_heal', label: 'Health from Toxin Procs', base: '+2/hit', tau: '+3/hit' },
    { id: 'corrosive_ability', label: 'Ability Damage vs Corroded', base: '+10%', tau: '+15%' },
    { id: 'corrosive_stacks', label: 'Corrosive Max Stacks', base: '+2', tau: '+3' },
  ],
  topaz: [
    { id: 'blast_health', label: 'Health on Blast Kill', base: '+1', tau: '+2' },
    { id: 'blast_shield', label: 'Shield Regen on Blast Kill', base: '+5', tau: '+7.5' },
    { id: 'heat_crit', label: 'Crit Chance on Heat Kill', base: '+1%', tau: '+1.5%' },
    { id: 'radiation_ability', label: 'Radiation Ability Damage', base: '+10%', tau: '+15%' },
  ],
  violet: [
    { id: 'electric_ability', label: 'Electricity Ability Damage', base: '+10%', tau: '+15%' },
    { id: 'pri_electric', label: 'Primary Electricity Damage', base: '+30%', tau: '+45%' },
    { id: 'melee_cd_energy', label: 'Melee Crit Damage (high energy)', base: '+25%', tau: '+37.5%' },
    { id: 'health_energy', label: 'Health-to-Energy Conversion', base: '+20%', tau: '+30%' },
  ],
};
// Bonus d'un slot → {label, val} (val selon Tauforged), ou null si non défini/inconnu.
function shardBonusInfo(color, id, tau) {
  const b = (SHARD_BONUSES[color] || []).find((x) => x.id === id);
  return b ? { label: b.label, val: tau ? b.tau : b.base } : null;
}
// Lignes shard prêtes à afficher dans le readout de stats (buildstats.mjs reste pur : il reçoit
// label/valeur/couleur déjà résolus). Sans bonus choisi → label = couleur, valeur vide.
function resolveShardRows(shards) {
  return (shards || []).filter((s) => s && s.c).map((s) => {
    const m = SHARD_META[s.c] || {};
    const tau = !!s.t;
    const bi = shardBonusInfo(s.c, s.b, tau);
    return {
      color: m.color || '#888', tau,
      label: bi ? bi.label : `${m.label || s.c}${tau ? ' Tauforged' : ''}`,
      val: bi ? bi.val : '',
    };
  });
}
// Idem depuis les socles VIVANTS de l'éditeur (data-attributs), pour un readout à jour à chaque édition.
function collectShardRows(el) {
  const socks = el ? $$('.shard-socket', el) : [];
  // Ordre = position du socle (gauche→droite = data-slot 0..4), pas l'ordre d'insertion.
  return resolveShardRows(socks
    .filter((b) => b.dataset.color)
    .sort((a, b) => (+a.dataset.slot || 0) - (+b.dataset.slot || 0))
    .map((b) => ({ c: b.dataset.color, t: b.dataset.tau === '1' ? 1 : 0, b: b.dataset.bonus || undefined })));
}
// Bonus de shard qui correspondent à une stat RÉELLEMENT calculée par buildstats.mjs (Ability
// Strength/Duration en %, Health/Shield/Armor/Max Energy en valeur PLATE) → pliés dans le readout
// de stats via shardStatEffects (bug corrigé : les shards n'étaient comptés dans AUCUNE stat,
// juste listés en lecture dans la section « Archon shards »). Les AUTRES bonus (status/crit
// d'arme, orbes, vitesse de cast, parkour, procs on-kill/on-proc, stacks de Corrosive…) ne
// correspondent à AUCUN champ modélisé par buildstats.mjs (pas de stat de vitesse de cast/parkour,
// pas de mécanique de proc conditionnel de ce genre) → restent affichage seul, comme avant ;
// `field` = clé de emptyEffects() (buildstats.mjs), `base`/`tau` = valeur numérique (cf.
// SHARD_BONUSES ci-dessus pour les mêmes valeurs en texte d'affichage).
const SHARD_STAT_MAP = {
  strength: { field: 'strength', base: 0.10, tau: 0.15 },
  duration: { field: 'duration', base: 0.10, tau: 0.15 },
  health: { field: 'healthFlat', base: 150, tau: 225 },
  shield: { field: 'shieldFlat', base: 150, tau: 225 },
  armor: { field: 'armorFlat', base: 150, tau: 225 },
  energy: { field: 'energyFlat', base: 50, tau: 75 },
};
// `shards` = même format brut que archon_shards/collectShards() : [{c,t,b}] ou null. Renvoie un
// objet de forme emptyEffects() (field par défaut 0) passable direct à buildStatsPanelHTML.
function shardStatEffects(shards) {
  const eff = emptyEffects();
  for (const s of (shards || [])) {
    if (!s || !s.c || !s.b) continue;
    const m = SHARD_STAT_MAP[s.b];
    if (!m) continue;
    eff[m.field] += s.t ? m.tau : m.base;
  }
  return eff;
}

// ===== Incarnon Genesis (armes Incarnon) =====
// Signature visuelle : « épine d'évolution » — les paliers EVO1→EVO4 sont une vraie
// séquence ordonnée à points de branchement (chaque palier = un choix de perk), donc les
// marqueurs EVOn portent une info réelle. Une ligne d'énergie or relie les nœuds, l'EVO1
// (« Incarnon Form ») reçoit la radiance Void. Tout en or Vitruvian (--energy), CSP-safe.
// Emblème Incarnon : losange Void anguleux (SVG inline, recoloré par currentColor).
const INC_EMBLEM = '<svg class="inc-emblem" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1l3.2 6.4L22 9l-5 4.6L18.3 21 12 17.3 5.7 21 7 13.6 2 9l6.8-1.6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="11.5" r="2.4" fill="currentColor"/></svg>';

// Éditeur du chemin d'évolution pour une config. `catalog` = [{tier,options[]}] de l'arme,
// `chosen` = {EVOn: 'perk'}. Sélection radio par palier (1 perk choisi/palier en jeu).
function incPerkPath(catalog, chosen) {
  if (!catalog || !catalog.length) return '<p class="inc-empty">Evolution perks aren’t documented on the wiki yet for this weapon — they’ll appear after the next catalog refresh.</p>';
  chosen = chosen || {};
  const tiers = (catalog || []).map((t) => {
    const opts = t.options.map((p) => {
      // options = {n:nom, e:effet} (ou ancienne chaîne nue) → survol du nom = effet (tooltip).
      const name = typeof p === 'string' ? p : p.n;
      const eff = typeof p === 'string' ? '' : (p.e || '');
      const on = chosen[t.tier] === name;
      return `<button type="button" class="inc-perk${on ? ' on' : ''}" data-tier="${esc(t.tier)}" data-perk="${esc(name)}" aria-pressed="${on ? 'true' : 'false'}"${eff ? ` data-tip="${esc(eff)}"` : ''}>${esc(name)}${eff ? '<span class="inc-q" aria-hidden="true">?</span>' : ''}</button>`;
    }).join('');
    return `<div class="inc-tier" data-tier="${esc(t.tier)}">
      <span class="inc-node" aria-hidden="true">${esc(t.tier)}</span>
      <div class="inc-opts">${opts}</div>
    </div>`;
  }).join('');
  return `<div class="inc-path" role="group" aria-label="Incarnon evolutions">${tiers}</div>`;
}

// Chip Incarnon de la carte catalogue. Possédé → bouton de bascule « installé/débloqué » ;
// non possédé → badge informatif (on ne débloque que ce qu'on possède).
// Libellés Incarnon selon la famille : INNÉ → « unlocked »/« Unlock » ; GENESIS → « installed »/« Install ».
function incLabels(innate) {
  return innate
    ? { on: 'Incarnon unlocked', off: 'Unlock Incarnon', onTip: 'Incarnon evolutions unlocked — click to mark as locked', offTip: 'Mark this weapon’s Incarnon as unlocked' }
    : { on: 'Incarnon installed', off: 'Install Incarnon', onTip: 'Incarnon Genesis installed — click to mark as not installed', offTip: 'Mark Incarnon Genesis as installed' };
}
function incCardChip(it) {
  if (!it.is_incarnon) return '';
  if (!it.owned) return `<span class="card-inc info" data-tip="${it.incarnon_innate ? 'Has an innate Incarnon' : 'Has an Incarnon Genesis'}">${INC_EMBLEM}Incarnon</span>`;
  const on = !!it.incarnon, L = incLabels(it.incarnon_innate);
  return `<button type="button" class="card-inc${on ? ' on' : ''}" aria-pressed="${on ? 'true' : 'false'}" data-tip="${on ? L.onTip : L.offTip}">${INC_EMBLEM}<span class="card-inc-lbl">${on ? L.on : L.off}</span></button>`;
}

// Tags de complétude d'un build : ce qu'il manque encore pour considérer le build « fini ».
// sev encode la gravité par une pastille : 'missing' = anneau creux (absent, rouge) /
// 'unmaxed' = disque à moitié rempli (partiel, ambre). Ordre = ordre d'affichage GLOBAL demandé
// (2026-09-06, cf. BUILD_TAGS src/validation.mjs pour le détail du raisonnement) — seul le SOUS-
// ENSEMBLE pertinent pour l'item ouvert est réellement affiché (`buildTagVisible` ci-dessous).
const BUILD_TAGS = [
  { key: 'mod_missing',       label: 'Missing mods',      sev: 'missing' },
  { key: 'mod_prime_missing', label: 'Missing Prime mod', sev: 'missing' },
  { key: 'mod_unmaxed',       label: 'Unmaxed mod',       sev: 'unmaxed' },
  { key: 'aura_missing',      label: 'Missing Aura',      sev: 'missing' },
  { key: 'exilus_missing',    label: 'Missing Exilus',    sev: 'missing' },
  { key: 'stance_missing',    label: 'Missing Stance',    sev: 'missing' },
  { key: 'riven_missing',     label: 'Missing Riven',     sev: 'missing' },
  { key: 'arcane_missing',    label: 'Missing Arcane',    sev: 'missing' },
  { key: 'arcane_unmaxed',    label: 'Unmaxed Arcane',    sev: 'unmaxed' },
  { key: 'helminth_missing',  label: 'Missing Helminth',  sev: 'missing' },
  { key: 'shard_missing',     label: 'Missing Archon shards', sev: 'missing' },
  // Toutes les 5 Archon Shards sont serties mais PAS toutes Tauforged (mutuellement exclusif avec
  // shard_missing ci-dessus, cf. buildTagVisible) — 2026-09-06, demandé.
  { key: 'shard_tauforged_missing', label: 'Missing Tauforged shards', sev: 'missing' },
  // Incarnon traits (embranchement d'évolution choisi par le joueur) : jamais importable depuis
  // inventory.json (aucun champ du dump ne l'encode, cf. CLAUDE.md « Traits d'Incarnon ») — ce tag
  // signale l'absence d'info plutôt que de laisser croire que le build importé est complet.
  { key: 'incarnon_traits_missing', label: 'Incarnon traits missing', sev: 'missing' },
];
const BUILD_TAG_BY_KEY = Object.fromEntries(BUILD_TAGS.map((t) => [t.key, t]));
// Tri INTELLIGENT des tags proposés (2026-08-31, demandé « si config sans exilus = ne pas
// afficher missing exilus / si config sans mod ne pas afficher les boutons en rapport avec les
// mods etc » — remplace un 1ᵉʳ jet à base d'exceptions codées en dur par kind, ex. « Amp »,
// rejeté au profit d'une règle GÉNÉRIQUE dérivée de la STRUCTURE RÉELLE de l'objet ouvert plutôt
// que de sa catégorie : couvre Amp/Hound/MOA/Tektolyst/etc. sans exception à maintenir à la main
// à chaque nouveau cas). `c.mod_loadout.slots` est déjà le gabarit COMPLET résolu serveur
// (`resolveModLoadout`/`modSlotsFor`, une entrée par slot MÊME VIDE) — aucune donnée à deviner.
function buildTagVisible(key, c, arcSlotKeys) {
  const slotKeys = new Set((c.mod_loadout?.slots || []).map((s) => s.slot));
  switch (key) {
    // Helminth/Archon shards (les 2 variantes) n'existent QUE sur une Warframe (rail de socles
    // réservé aux frames, cf. shardRailHTML) — pas une propriété du gabarit de slots, seul cas
    // encore basé sur le slot.
    case 'helminth_missing': case 'shard_missing': case 'shard_tauforged_missing':
      return state.openItemSlot === 'Warframe';
    // Exilus : visible seulement si CE gabarit en a un (Warframe/arme standard oui, Necramech/
    // Compagnon/Hound/MOA/Tektolyst/Amp non).
    case 'exilus_missing':
      return slotKeys.has('exilus');
    // Aura/Stance : `slotKeys.has(...)` NE SUFFIT PAS ici, contrairement à Exilus — `modSlotsFor`
    // (src/mod-compat.mjs) réutilise le MÊME gabarit générique `['aura','stance','exilus',...gen(8)]`
    // pour TOUTE catégorie qui n'a pas de branche dédiée (Warframe ET Primary/Secondary/Melee/Kitgun/
    // Zaw à la fois), en laissant le FRONT masquer le tile Aura/Stance qui ne s'applique pas
    // (`showAura`/`showStance`, configCard) — donc `c.mod_loadout.slots` contient TOUJOURS 'aura'
    // ET 'stance', même sur une arme/un Warframe qui n'en a jamais réellement. Bug réel trouvé en
    // vérifiant ces 2 nouveaux tags (Prisma Skana affichait à tort « Missing Aura », Titania Prime
    // affichait à tort « Missing Stance ») : mêmes conditions EXACTES que `showAura`/`showStance`
    // reprises ici, jamais la présence brute dans le gabarit.
    case 'aura_missing':
      return state.openItemSlot === 'Warframe';
    case 'stance_missing': {
      const cat = state.openModularKind ? modularSlotCategory(state.openModularKind) : state.openItemCategory;
      return cat === 'Melee' || state.openModularKind === 'zaw';
    }
    // Incarnon traits : visible seulement si CET item a un adaptateur Incarnon INSTALLÉ (pas
    // seulement possédé/capable — sans adaptateur posé, il n'y a structurellement aucun trait à
    // renseigner, cf. CLAUDE.md « Traits d'Incarnon »).
    case 'incarnon_traits_missing':
      return !!state.openItemIncarnonInstalled;
    // Mods (généraux/Prime/Unmaxed) : visible seulement si AU MOINS un slot général existe (s1..sN)
    // — 0 sur un Amp (arcanes seules en jeu, gabarit désormais vide pour ce kind).
    case 'mod_missing': case 'mod_prime_missing': case 'mod_unmaxed':
      return [...slotKeys].some((k) => /^s\d+$/.test(k));
    // Arcanes : visible seulement si l'objet prend au moins un slot d'arcane (0 sur Necramech/
    // Archwing-frame/Sentinelle/Compagnon/MOA/Hound).
    case 'arcane_missing': case 'arcane_unmaxed':
      return arcSlotKeys.length > 0;
    // Riven : seuls les armes catalogue (kind='gun'/'melee' de base_stats) et Kitgun/Zaw en jeu.
    case 'riven_missing':
      return state.openModularKind
        ? (state.openModularKind === 'kitgun' || state.openModularKind === 'zaw')
        : !!(state.openItemBaseStats && (state.openItemBaseStats.kind === 'gun' || state.openItemBaseStats.kind === 'melee'));
    default:
      return true;
  }
}
// Chip de tag : pastille de gravité (.bgap-ic) + libellé. compact=true pour la carte catalogue.
function buildTagChip(key, compact) {
  const t = BUILD_TAG_BY_KEY[key];
  if (!t) return '';
  return `<span class="bgap ${t.sev}${compact ? ' compact' : ''}"><span class="bgap-ic" aria-hidden="true"></span>${esc(t.label)}</span>`;
}

// Rail des 5 socles. État (couleur/Tauforged) porté par les data-attributs ; l'image + le halo
// sont posés par paintCrystal (src d'image et --xc via CSSOM, jamais d'attribut style inline).
function shardRailHTML(shards) {
  const slots = [0, 1, 2, 3, 4].map((i) => {
    const s = shards[i] || null;
    const col = s ? s.c : '';
    const tau = (s && s.t) ? '1' : '0';
    const bonus = (s && s.b) ? s.b : '';
    return `<button type="button" class="shard-socket" data-slot="${i}" data-color="${col}" data-tau="${tau}" data-bonus="${esc(bonus)}" aria-haspopup="true" aria-label="Shard slot ${i + 1}">
      <img class="shard-img" src="${shardImg('shard')}" alt="" draggable="false">
    </button>`;
  }).join('');
  return `<div class="shard-rail" role="group" aria-label="Archon shard slots">${slots}</div>`;
}

// Liste des bonus d'une couleur (radio-like). `chosen` = id sélectionné, `tau` → affiche la valeur boostée.
function shardBonusListHTML(color, chosen, tau) {
  if (!color) return '';
  const opts = (SHARD_BONUSES[color] || []).map((b) => {
    const on = b.id === chosen;
    return `<button type="button" class="pick-bonus${on ? ' on' : ''}" data-bonus="${b.id}" aria-pressed="${on ? 'true' : 'false'}">
      <span class="pick-bonus-lbl">${esc(b.label)}</span><span class="pick-bonus-val">${esc(tau ? b.tau : b.base)}</span>
    </button>`;
  }).join('');
  return opts;
}

// Palette de sertissage : 6 vraies icônes + interrupteur Tauforged + retrait. Une seule par config.
function shardPickerHTML() {
  const swatches = SHARD_ORDER.map((c) =>
    `<button type="button" class="pick-c" data-color="${c}" data-tip="${SHARD_META[c].label}" aria-label="${SHARD_META[c].label}"><img class="pick-img" src="${shardImg(c)}" alt="" draggable="false"></button>`).join('');
  return `<div class="shard-picker" hidden>
    <div class="pick-row">${swatches}</div>
    <div class="pick-foot">
      <label class="pick-tau"><input type="checkbox" class="pick-tau-cb"><span class="pick-tau-box"></span>Tauforged</label>
      <button type="button" class="pick-clear">Remove shard</button>
    </div>
    <div class="pick-bonuses" hidden></div>
  </div>`;
}

// Peint un socle d'après ses data-attributs : pose l'image du shard + la couleur (--xc, CSSOM) qui
// alimente le halo Tauforged. Slot vide → cristal générique assombri (géré en CSS), pas d'image retirée.
function paintCrystal(el) {
  const col = el.dataset.color;
  const img = el.querySelector('.shard-img');
  if (!col) {
    el.classList.remove('filled', 'tau');
    el.style.removeProperty('--xc');
    if (img) { img.src = shardImg('shard'); img.alt = ''; }
    return;
  }
  const m = SHARD_META[col] || {};
  const tau = el.dataset.tau === '1';
  el.style.setProperty('--xc', m.color || '#888');
  const bi = shardBonusInfo(col, el.dataset.bonus, tau);
  const name = `${m.label || col}${tau ? ' Tauforged' : ''}`;
  if (img) { img.src = shardImg(col); img.alt = bi ? `${name} — ${bi.label} ${bi.val}` : name; }
  el.title = bi ? `${name} — ${bi.label} ${bi.val}` : name;
  el.classList.add('filled');
  el.classList.toggle('tau', tau);
  el.classList.toggle('has-bonus', !!bi);
}

// ---- Build creator : mods + arcanes (rack + picker plein-écran) ----
// Miroir léger des constantes/formules serveur (src/mod-compat.mjs), esprit MODULAR_KINDS/
// LOADOUT_SLOTS déjà mirroités : mêmes slots + même formule de capacité, pour un aperçu de
// rang/polarité en direct sans aller-retour serveur après chaque changement.
// Disposition des slots par catégorie (miroir de modSlotsFor, src/mod-compat.mjs — vérifié en jeu
// par capture d'écran + wiki/TheGamer, cf. CLAUDE.md) : standard = Aura(Warframe seulement,
// showAura)+Exilus+8 généraux ; Necramech = 12 généraux (ni Aura ni Exilus) ; COMPAGNON (créature,
// category='Pet' quel que soit le type OU category='Sentinel'∧type='Sentinels') = 10 généraux (ni
// Aura ni Exilus) ; Beast Claws (category='Pet', type='BeastClaws', arme innée) = 1 Posture
// (équivalent Stance) + 8 généraux, pas d'Exilus.
// Necramech EXALTED (Arquebex/Ironbride, category='Exalted' comme toute exaltée — indiscernable
// par category/type seul) : 8 généraux SEULEMENT, ni Aura/Stance/Exilus ni arcane (cf.
// NECRAMECH_EXALTED_NAMES miroir serveur, src/mod-compat.mjs).
const NECRAMECH_EXALTED_NAMES = new Set(['Arquebex', 'Ironbride']);
// Jade : passif unique, 2 emplacements d'Aura (miroir DOUBLE_AURA_NAMES, src/mod-compat.mjs —
// vérifié wiki + `item.Polarity.length`=11 sur un vrai dump, cf. commentaire serveur).
const DOUBLE_AURA_NAMES = new Set(['Jade']);
// Un slot est-il de TYPE Aura (bonus de capacité, mods compat='AURA' seuls) ? Miroir de
// isAuraSlotKey (src/mod-compat.mjs) — 'aura2' = 2ᵉ emplacement de Jade.
function isAuraSlotKey(slot) { return slot === 'aura' || slot === 'aura2'; }
function modSlotsFor(category, type, name) {
  const gen = (n) => Array.from({ length: n }, (_, i) => `s${i + 1}`);
  if (category === 'Exalted' && NECRAMECH_EXALTED_NAMES.has(name)) return gen(8);
  if (category === 'Necramech') return gen(12);
  if (category === 'Pet' && type === 'BeastClaws') return ['posture', ...gen(8)];
  if (category === 'Pet') return gen(10);
  if (category === 'Sentinel' && type === 'Sentinels') return gen(10);
  // Arme de sentinelle (Sweeper/Deconstructor/…) : 8 généraux SEULS, jamais d'Exilus (vérifié wiki,
  // cf. commentaire miroir src/mod-compat.mjs) — corrigé 2026-09-01, l'Exilus restait montrée à
  // tort faute de branche dédiée (Aura/Stance étaient déjà masquées côté front par showAura/showStance).
  if (category === 'Sentinel' && type === 'SentinelWeapons') return gen(8);
  if (category === 'Focus' && type === 'TektolystArtifact') return gen(5);
  if (category === 'Amp') return [];
  // Archwing (frame + Arch-Gun/Arch-Melee) : 8 généraux SEULS, jamais d'Aura/Stance/Exilus — miroir
  // du fix serveur (src/mod-compat.mjs), trouvé faux en vérifiant contre un vrai dump d'inventaire
  // (2026-09-04) avant le chantier d'import de loadouts.
  if (category === 'Archwing' && type === 'SpaceSuits') return gen(8);
  if (category === 'Archwing' && (type === 'SpaceGuns' || type === 'SpaceMelee')) return gen(8);
  if (DOUBLE_AURA_NAMES.has(name)) return ['aura', 'aura2', 'stance', 'exilus', ...gen(8)];
  return ['aura', 'stance', 'exilus', ...gen(8)];
}
// Miroir serveur modularSlotCategory (src/mod-compat.mjs) : hound/moa = gabarit compagnon ('Pet'),
// amp = gabarit vide ('Amp'), kitgun/zaw = gabarit arme standard (null).
function modularSlotCategory(kind) {
  if (kind === 'hound' || kind === 'moa') return 'Pet';
  if (kind === 'amp') return 'Amp';
  return null;
}
const MOD_SLOTS = modSlotsFor(null);
const ARCANE_SLOTS = ['a1', 'a2'];
const POLARITIES = ['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga', 'umbra', 'omni'];
// Nombre de slots d'arcane par catégorie (miroir de arcaneSlotsFor/modularArcaneSlotsFor,
// src/mod-compat.mjs — vérifié wiki : 1 par arme, 2 pour Warframe/Amp, 0 pour Necramech/
// Archwing/Sentinelle/Compagnon/MOA). Sert seulement à préremplir un build TOUT NEUF sans
// arcane_loadout — le serveur reste maître (troncature à la sauvegarde).
const ARCANE_SLOT_COUNT = {
  'Warframe|Suits': 2, 'Primary|LongGuns': 1, 'Secondary|Pistols': 1, 'Melee|*': 1,
  'Archwing|SpaceSuits': 0, 'Archwing|SpaceGuns': 2, 'Archwing|SpaceMelee': 0, // Arch-Gun = 2 (Gravimag : Primary + Secondary)
  'Necramech|MechSuits': 0, 'Sentinel|Sentinels': 0, 'Sentinel|SentinelWeapons': 0, 'Pet|*': 0,
  'Focus|TektolystArtifact': 1,
};
function arcaneSlotsFor(category, type, name) {
  if (category === 'Exalted' && NECRAMECH_EXALTED_NAMES.has(name)) return [];
  const n = ARCANE_SLOT_COUNT[`${category}|${type}`] ?? ARCANE_SLOT_COUNT[`${category}|*`] ?? 2;
  return ARCANE_SLOTS.slice(0, n);
}
// kitgun=2 (Pax/Residual + Primary/Secondary Arcane selon le Grip), zaw=2 (Exodia/Zaw Arcane +
// Melee Arcane normal) — cf. MODULAR_ARCANE_SLOT_COMPAT côté serveur/mod-compat.mjs, miroir à
// garder synchro.
const MODULAR_ARCANE_SLOT_COUNT = { kitgun: 2, zaw: 2, amp: 2, moa: 0 };
function modularArcaneSlotsFor(kind) { return ARCANE_SLOTS.slice(0, MODULAR_ARCANE_SLOT_COUNT[kind] ?? 0); }
const MOD_SLOT_LABEL = { aura: 'Aura', aura2: 'Aura 2', stance: 'Stance', exilus: 'Exilus', posture: 'Posture' };
// Label d'un slot général ('s1'..'s12' selon la catégorie, cf. modSlotsFor) : juste le numéro.
function slotLabel(slot) { return MOD_SLOT_LABEL[slot] || slot.replace(/^s/, ''); }
// Polarité native (non-forma) d'un slot pour l'objet ouvert (state.openItemPolarities = WFCD
// `polarities`, ordre s1..s8 ; state.openItemExilusPolarity = WFCD `exilusPolarity`). Aura :
// state.openItemAuraPolarity (WFCD `aura`, absente sur beaucoup d'items — repli null = comme
// avant, l'utilisateur pose sa propre polarité via Forma). `altForm` (frame à double forme,
// cf. toggle Sirius/Orion dans configCard) bascule sur la polarité Aura de la forme JUMELLE.
function nativePolarityFor(slot, altForm) {
  if (slot === 'stance') return null;
  // Posture (Beast Claws) : polarité Penjaga FIGÉE en jeu, jamais Forma-able (« Beast Claw Stance
  // Mods and Slots all use the Penjaga Polarity » — wiki, patch 37.0.4). Approximation assumée :
  // cette app laisse le slot Forma-able comme un Stance normal (chip cliquable, cf. formaHTML),
  // simplification mineure plutôt que d'ajouter un état "verrouillé" dédié pour un seul slot.
  if (slot === 'posture') return 'penjaga';
  if (slot === 'aura') return (altForm ? state.openItemAltAuraPolarity : state.openItemAuraPolarity) || null;
  // aura2 (2ᵉ Aura de Jade seule) : AUCUNE polarité native connue — la colonne `item.aura_polarity`
  // n'en porte qu'une seule (cf. DOUBLE_AURA_NAMES) ; ce 2ᵉ emplacement démarre non polarisé, comme
  // un slot général jamais forma, jusqu'à ce que le joueur y pose sa propre Forma.
  if (slot === 'aura2') return null;
  if (slot === 'exilus') return state.openItemExilusPolarity || null;
  const i = parseInt(slot.slice(1), 10) - 1; // 's1'->0, 's12'->11 (indépendant de la disposition)
  return (state.openItemPolarities || [])[i] || null;
}
// Capacité de base AVANT réacteur (miroir de baseCapacityFor, src/mod-compat.mjs) : 30 pour tout
// le monde SAUF le Necramech (40, vérifié en jeu). Réacteur Orokin = toggle front (localStorage
// wf_reactor, ON par défaut) qui DOUBLE cette base — reproduit donc les anciens 60/120 par défaut
// pour tout ce qui n'est pas Necramech (80 pour le Necramech, cf. .reactor-toggle plus bas).
const BASE_CAPACITY_DEFAULT = 30;
const BASE_CAPACITY_NECRAMECH = 40;
// Kuva/Tenet/Coda : rang max 40 (comme Necramech), détecté par préfixe du nom — miroir de
// isKuvaTenetCoda/BASE_CAPACITY_KUVA_TENET_CODA, src/mod-compat.mjs.
const BASE_CAPACITY_KUVA_TENET_CODA = 40;
function isKuvaTenetCoda(name) { return /^(Kuva|Tenet|Coda)\s/.test(name || ''); }
function baseCapacityFor(category, name) {
  if (isKuvaTenetCoda(name)) return BASE_CAPACITY_KUVA_TENET_CODA;
  return category === 'Necramech' ? BASE_CAPACITY_NECRAMECH : BASE_CAPACITY_DEFAULT;
}
// Miroir de KUVA_BONUS_ELEMENTS/KUVA_BONUS_MAX_PCT/KUVA_BONUS_MIN_PCT (src/mod-compat.mjs) —
// pilote le picker d'élément du bonus Valence (#mKuvaBonus). Le roll ne descend jamais sous 25%
// en jeu (Valence Fusion affine seulement vers le haut, 25→60).
const KUVA_BONUS_ELEMENTS = ['impact', 'puncture', 'slash', 'heat', 'cold', 'electricity', 'toxin', 'blast', 'radiation', 'gas', 'magnetic', 'viral', 'corrosive'];
const KUVA_BONUS_MAX_PCT = 60;
const KUVA_BONUS_MIN_PCT = 25;
function isReactorOn() { return localStorage.getItem('wf_reactor') !== '0'; }
// modDrain / polarityCost / auraBonus vivent dans core.mjs (importés ci-dessus) : la feuille
// railjack.mjs en a besoin AUSSI pour la capacité du rack Plexus, et elle ne peut pas importer
// app.js (graphe acyclique). Les garder ici en aurait fait une 3e copie de formules déjà
// miroir de src/mod-compat.mjs. Il en reste donc deux : le serveur et core.mjs.
// Miroir de `companionCreaturePenjagaCost` (src/mod-compat.mjs, importée par server.mjs — cette
// feuille ne peut pas l'importer, hors du dossier public/) : un compagnon-créature (Sentinelle/Pet —
// PAS son arme séparée, PAS Beast Claws) a « four matching-polarity slots on every companion »
// pour les mods de PRÉCEPTE (Penjaga, SANS Forma — wiki.warframe.com/w/Precept, 2026-09-07,
// signalé sur captures réelles). `slotPolarity` reste honnêtement `null` en base (jamais réécrit) ;
// c'est ICI, à l'usage (coût affiché + icône), que le native se substitue — cf. commentaire complet
// côté serveur pour la portée assumée (tout slot `null` tenant un mod Penjaga, pas seulement 4).
function companionCreaturePenjagaCost(category, type, slotPolarity, modPolarity) {
  if (slotPolarity || modPolarity !== 'penjaga') return slotPolarity;
  const isCompanionCreature = (category === 'Sentinel' && type === 'Sentinels') || (category === 'Pet' && type !== 'BeastClaws');
  return isCompanionCreature ? 'penjaga' : slotPolarity;
}
// Recalcule {used,base} à partir des slots en mémoire (esprit resolveModLoadout côté serveur) —
// permet un aperçu instantané après un Apply/Remove dans le picker, sans recharger la config.
// `base` = capacité SANS réacteur (le toggle Réacteur la double au rendu, cf. wireCapGauges).
// `s.costPolarity` (posé par buildModSlots pour un compagnon-créature réel) prime sur `s.polarity`
// quand présent — cf. companionCreaturePenjagaCost ci-dessus.
function computeCapacity(modSlots, category, itemName) {
  let used = 0, bonus = 0;
  for (const s of modSlots) {
    if (!s.mod) continue;
    // Stance/Posture : comme l'Aura, DONNENT de la capacité (wiki Polarity : même système de bonus
    // que l'Aura — ×2 si polarité assortie, -20 % si différente). Miroir de resolveModLoadout.
    const drain = modDrain(s.mod.base_drain, s.mod.fusion_limit, s.rank);
    const pol = s.costPolarity !== undefined ? s.costPolarity : s.polarity;
    if (isAuraSlotKey(s.slot) || s.slot === 'stance' || s.slot === 'posture') bonus += auraBonus(drain, pol, s.mod.polarity);
    else used += polarityCost(drain, pol, s.mod.polarity);
  }
  // `base` BRUT + `bonus` (Aura/Stance) À PART : le réacteur double SEULEMENT base, l'Aura est
  // ajoutée APRÈS le ×2 (cf. resolveModLoadout serveur + wireCapGauges). Miroir server.mjs.
  return { used, base: baseCapacityFor(category, itemName), bonus };
}

// Coût d'un mod dans un slot (esprit resolveModLoadout côté serveur) + son "sens" pour le badge :
// bonus (Aura, toujours positif) / discount (polarité slot=mod, -50%) / surcharge (différente,
// +25%) / neutral (slot non polarisé). Overframe affiche ce coût directement sur la carte plutôt
// que le rang seul — bien plus utile en un coup d'œil que "rang X/Y" une fois qu'on suppose
// toujours le rang max (cf. plus bas, plus de slider).
// Popover de tuile (polarité, rang) : UN SEUL à la fois — les deux chips vivent côte à côte dans
// la même barre, ouvrir l'un doit fermer l'autre → état partagé plutôt qu'un par picker.
let _tilePopEl = null;
function closeTilePopover() {
  if (!_tilePopEl) return;
  _tilePopEl.remove(); _tilePopEl = null;
  document.removeEventListener('mousedown', tilePopOutside, true);
  document.removeEventListener('keydown', tilePopKeydown);
}
const closePolarityPicker = closeTilePopover; // nom historique (appelé depuis le rack)
function tilePopOutside(e) { if (_tilePopEl && !_tilePopEl.contains(e.target)) closeTilePopover(); }
function tilePopKeydown(e) { if (e.key === 'Escape') closeTilePopover(); }
// Ouvre un popover ancré sous `anchorEl` (rabattu au-dessus s'il déborde en bas, clampé à
// l'écran) : `html` = les chips, `chipSel` = leur sélecteur, `onPick` reçoit le dataset du chip
// cliqué. Ferme sur clic dehors / Échap. Facteur commun des pickers de polarité et de rang.
function openTilePopover(anchorEl, cls, html, chipSel, onPick) {
  closeTilePopover();
  _tilePopEl = document.createElement('div');
  _tilePopEl.className = cls;
  _tilePopEl.innerHTML = html;
  document.body.appendChild(_tilePopEl);
  const r = anchorEl.getBoundingClientRect();
  const pw = _tilePopEl.offsetWidth, ph = _tilePopEl.offsetHeight;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - pw / 2, window.innerWidth - pw - 8));
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
  _tilePopEl.style.left = left + 'px';
  _tilePopEl.style.top = top + 'px';
  $$(chipSel, _tilePopEl).forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    onPick(b);
    closeTilePopover();
  }));
  setTimeout(() => {
    document.addEventListener('mousedown', tilePopOutside, true);
    document.addEventListener('keydown', tilePopKeydown);
  }, 0);
}
// Popover léger pour ajouter/changer la polarité d'un slot — Forma simulée, indépendante du mod
// qui l'occupe. PAS le picker plein-écran (réservé au choix du mod lui-même).
function openPolarityPicker(anchorEl, current, onPick, slot) {
  const none = `<button type="button" class="polpop-chip${current ? '' : ' on'}" data-pol="" data-tip="No polarity" aria-label="No polarity">—</button>`;
  // Omni Forma : posable sur n'importe quel slot SAUF Stance (vérifié wiki — Stance a son propre
  // « Stance Forma » à part, non modélisé ici).
  const pols = slot === 'stance' ? POLARITIES.filter((p) => p !== 'omni') : POLARITIES;
  const chips = pols.map((p) => `<button type="button" class="polpop-chip${current === p ? ' on' : ''}" data-pol="${p}" data-tip="${p}"><img src="/icons/polarities/${POLARITY_ICON[p]}" alt="${p}"></button>`).join('');
  openTilePopover(anchorEl, 'polpop', none + chips, '.polpop-chip', (b) => onPick(b.dataset.pol || null));
}
// Popover de RANG d'un mod équipé (0..maxRank) : le build creator équipe au rang max par défaut
// (objet assumé fini) mais un mod sous-rangé est un choix de build légitime (capacité serrée,
// Narrow Minded/Heavy Caliber dont le malus scale avec le rang) → le rang est éditable, et coût,
// capacité ET readout de stats suivent (cf. modEffectText, buildstats.mjs).
function openRankPicker(anchorEl, current, maxRank, onPick) {
  const chips = Array.from({ length: maxRank + 1 }, (_, r) =>
    `<button type="button" class="rankpop-chip${current === r ? ' on' : ''}" data-rank="${r}">${r}</button>`).join('');
  openTilePopover(anchorEl, 'rankpop', chips, '.rankpop-chip', (b) => onPick(+b.dataset.rank));
}
// Arcane = médaillon circulaire + nom sous l'anneau (≠ carte de mod) : dans le jeu comme sur
// Overframe, un arcane est une icône ronde, pas une carte rectangulaire — copier le rack de mods
// ici casserait la lisibilité (moins d'info par arcane : juste un rang, pas de polarité/coût).
function arcTileHTML(s, readonly) {
  const label = (s.slot || '').toUpperCase();
  if (!s.arcane) {
    return `<button type="button" class="artile vacant${readonly ? ' ro' : ''}" data-slot="${s.slot}" aria-label="${esc(label)}: empty">
      <span class="artile-ring"><span class="mtile-plus" aria-hidden="true">+</span></span>
      <span class="artile-name">${esc(label)}</span>
    </button>`;
  }
  const rar = (s.arcane.rarity || 'Common').toLowerCase();
  // Survol du médaillon = carte d'arcane composite (showArcanePeek, câblée par wireCardArt) — même
  // cadre teinté rareté que le peek des mods mais art circulaire + effet au rang max
  // (`arcane.description`) : consultable stylisé, sans quoi aucun moyen de vérifier ce qui entre
  // dans le calcul de stats (cf. buildStatsPanelHTML). Données portées en data-* comme les mods.
  return `<button type="button" class="artile filled r-${rar}${readonly ? ' ro' : ''}" data-slot="${s.slot}" data-img="${esc(s.arcane.image_name || '')}" data-name="${esc(s.arcane.name)}" data-rarity="${esc(s.arcane.rarity || 'Common')}" data-desc="${esc(s.arcane.description || '')}" data-rank="${s.rank}" data-maxrank="${s.arcane.max_rank}" aria-label="${esc(s.arcane.name)}, rank ${s.rank} of ${s.arcane.max_rank}">
    <span class="artile-ring"><span class="artile-img-mask"><span class="mtile-art"><img src="${esc(arcaneImgSrc(s.arcane.image_name || ''))}" alt="" loading="lazy"><span class="mtile-fb">${esc(initials(s.arcane.name))}</span></span></span><span class="artile-rank">${s.rank}</span></span>
    <span class="artile-name">${esc(s.arcane.name)}</span>
  </button>`;
}
// Icône affichée (`mod.image_name`/`arcane.image_name`) → repli initiales si le sprite manque.
// Couvre le rack ET le picker (mêmes classes `.mtile.filled`/`.artile.filled`, cf. renderMpkPicker).
// Câble aussi le PEEK de carte complète au survol/focus (showCardPeek, esprit Overframe) sur les
// tuiles de mod du RACK uniquement — pas le picker (`.mpk-mod-card`, déjà en carte complète),
// pas les arcanes (médaillon, pas de carte). Peek caché au clic (le picker s'ouvre par-dessus).
// Jauge de capacité — élément signature du build creator : conduit d'énergie Orokin gradué,
// rouge quand la capacité est dépassée (le serveur ne bloque pas, juste un avertissement visuel).
// `capacity.base` = capacité de base BRUTE (rang max, SANS réacteur ni Aura), `capacity.bonus` =
// capacité donnée par Aura/Stance À PART (cf. computeCapacity/resolveModLoadout). Total affiché =
// base×réacteur + bonus (l'Aura ajoutée APRÈS le ×2, comme in-game — cf. wireCapGauges), jamais figé.
// `reactorOn` (0/1) présent → réacteur figé PAR BUILD (data-reactor lu par wireCapGauges au lieu de
// l'état global localStorage) : éditeur (état de la config) ET vue publique (état du proprio). Absent
// (null) → repli sur le toggle global (jauges hors build : loadout recap, home…).
function capGaugeHTML(capacity, reactorOn = null) {
  const base = capacity.base || BASE_CAPACITY_DEFAULT, used = capacity.used || 0, bonus = capacity.bonus || 0;
  const attr = reactorOn == null ? '' : ` data-reactor="${reactorOn ? 1 : 0}"`;
  return `<div class="mcap" data-used="${used}" data-base="${base}" data-bonus="${bonus}"${attr}>
    <span class="mcap-label">Capacity</span>
    <div class="mcap-track"><div class="mcap-fill"></div></div>
    <span class="mcap-n"></span>
  </div>`;
}
// Compte les Forma investies par ce build. Les polarités natives de l'objet (WFCD
// polarities/exilusPolarity) forment un STOCK (multiset), PAS un verrou par slot : déplacer une
// polarité native d'un slot à un autre ne doit PAS coûter une Forma tant qu'on reste dans le stock
// natif du même type (retour utilisateur — l'ancien compare slot-par-slot comptait à tort tout
// déplacement). Chaque polarité posée consomme une unité du stock de son type si dispo (gratuite) ;
// au-delà = Forma. Slot sans polarité = pas de Forma. `nativePolFn` absent (vues lecture seule sans
// contexte d'objet, cf. publicBuildConfig) → pas de ligne affichée (best effort, pas de faux 0/N).
function formaHTML(modSlots, nativePolFn, readonly) {
  if (!nativePolFn) return '';
  const supply = {}; // stock natif par type ('omni' compris : un slot natif Universal accepte
  // n'importe quel mod SANS Forma — en jeu il est déjà polarisé Universal, Umbra en neutre).
  for (const s of modSlots) { const nat = nativePolFn(s.slot); if (nat) supply[nat] = (supply[nat] || 0) + 1; }
  // Demande = polarités EXPLICITEMENT posées par l'utilisateur (`rawPolarity`), JAMAIS le repli
  // natif d'affichage (`polarity` rempli du natif) : un slot laissé vide qui montre juste sa
  // polarité native ne crée AUCUNE demande — sinon il « verrouille » le stock que l'utilisateur a
  // déplacé ailleurs → faux Forma (retour utilisateur : « je l'ai juste changé de place et ça
  // compte encore un omni »). Modèle multiset : les natifs forment un STOCK redistribuable.
  // Support des vues sans `rawPolarity` (repli sur `polarity`, ne devrait pas arriver — nativePolFn
  // absent renvoie déjà '' plus haut).
  const placed = modSlots.filter((s) => (s.rawPolarity !== undefined ? s.rawPolarity : s.polarity));
  const polOf = (s) => (s.rawPolarity !== undefined ? s.rawPolarity : s.polarity);
  // DEUX passes : 1) match EXACT du type (une polarité 'omni' posée consomme le stock 'omni' natif
  // ici) ; 2) le stock 'omni' RESTANT sert de joker aux polarités spécifiques non couvertes.
  const remaining = placed.filter((s) => {
    const p = polOf(s);
    if (supply[p] > 0) { supply[p]--; return false; } // couvert exact (Forma nulle)
    return true;
  });
  const invested = remaining.filter((s) => {
    if (polOf(s) !== 'omni' && supply.omni > 0) { supply.omni--; return false; } // joker Universal natif
    return true; // 'omni' non couvert exact = vrai Omni Forma ; ou spécifique sans joker dispo
  });
  if (!invested.length) return '';
  const placedCount = invested.filter((s) => s.placed).length;
  // Chaque polarité de la liste = un clic pour cocher "posée en jeu" (`s.placed`, suivi manuel
  // pur, cf. cleanModLoadout côté serveur) — indépendant de la polarité du slot elle-même, qui
  // reste éditable via le popover dédié (openPolarityPicker sur la tuile).
  const chips = invested.map((s) => `<button type="button" class="mforma-chip${s.placed ? ' placed' : ''}" data-slot="${esc(s.slot)}"
      data-tip="${esc(slotLabel(s.slot))} — ${esc(s.polarity)}${s.placed ? ' — placed in-game (click to undo)' : ' — still to place (click when done in-game)'}"
      aria-pressed="${s.placed ? 'true' : 'false'}">
    ${POLARITY_ICON[s.polarity] ? `<img src="/icons/polarities/${POLARITY_ICON[s.polarity]}" alt="${esc(s.polarity)}">` : ''}
  </button>`).join('');
  return `<div class="mforma" data-tip="Forma invested on this build — native item polarities excluded">
    <div class="mforma-head">
      <img class="mforma-icon" src="${IMG_BASE}Forma.png" alt="" aria-hidden="true">
      <span class="mforma-label">${invested.length} Forma <span class="mforma-progress">(${placedCount}/${invested.length} placed)</span></span>
    </div>
    <p class="hint">${readonly ? "Forma required for this build — native item polarities excluded." : "Personal checklist — click a Forma once you've actually placed it in-game. Doesn't change this build's stats or capacity."}</p>
    <div class="mforma-list">${chips}</div>
  </div>`;
}
// Toggle Réacteur Orokin — double la capacité de base (PAS le coût des mods), ON par défaut
// (reproduit les anciens 60/120 par défaut, cf. baseCapacityFor). État GLOBAL (localStorage
// wf_reactor) partagé par toutes les jauges de la page (esprit Apply conditionals) — cliquer un
// toggle en met à jour un rafraîchit TOUTES les jauges du document, pas seulement son propre rack
// (un profil public peut afficher plusieurs builds à la fois, cf. publicBuildConfig).
// `ro` (vue publique) : variante allégée `.reactor-ro` — pas de boîte pleine largeur (elle faisait
// un « trou » au-dessus du sélecteur de cible), juste la ligne label+tick alignée sur la couleur
// des autres infos ; toujours cliquable (câblé par wireCapGauges comme l'éditeur).
// `build` → réacteur PAR BUILD (classe `.reactor-build`, ignorée par la synchro globale de
// wireCapGauges) : l'état `on` est figé au rendu (état de la config, pas localStorage). `readonly`
// (vue publique) → rendu en `<span>` non cliquable (affichage seul du choix du proprio, jamais
// basculable par le visiteur). Sinon `<button>` : éditeur (câblé à la main dans renderModDraft) ou
// legacy global (repli localStorage).
function reactorToggleHTML(ro = false, build = false, on = false, readonly = false) {
  const cls = `reactor-toggle${ro ? ' reactor-ro' : ''}${build ? ' reactor-build' : ''}${build && on ? ' on' : ''}`;
  const knob = '<span class="reactor-knob" aria-hidden="true"></span>Orokin Reactor';
  if (readonly) return `<span class="${cls} reactor-static" role="img" aria-label="Orokin Reactor ${on ? 'installed' : 'not installed'}" data-tip="Orokin Reactor: ${on ? 'installed (capacity doubled)' : 'not installed'}">${knob}</span>`;
  return `<button type="button" class="${cls}" aria-pressed="${build ? String(on) : 'false'}" data-tip="Orokin Reactor: doubles mod capacity">${knob}</button>`;
}
// Applique le % de remplissage + le texte "N / total" (CSSOM, jamais de style="" inline — cf.
// règle CSP) aux jauges/toggles sous `root` (par défaut le document entier). `root` scopé est
// nécessaire pour le premier rendu : configCard() appelle renderRacks() AVANT que l'élément ne
// soit inséré dans le DOM visible (arbre détaché) — `document.querySelectorAll` n'y trouverait
// rien. Le clic sur un toggle, lui, resynchronise TOUT le document (esprit Apply conditionals) :
// à ce moment l'élément est forcément attaché (l'utilisateur vient de cliquer dessus), et un
// profil public peut afficher plusieurs builds/gauges à la fois qui doivent rester en phase.
function wireCapGauges(root = document) {
  const on = isReactorOn();
  // Toggles PAR BUILD (`.reactor-build`) : état figé au rendu (config/proprio), câblés ailleurs
  // (éditeur) ou statiques (vue publique) — jamais touchés par la synchro globale localStorage.
  $$('.reactor-toggle:not(.reactor-build)', root).forEach((b) => {
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    if (b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', () => {
      localStorage.setItem('wf_reactor', isReactorOn() ? '0' : '1');
      wireCapGauges(document);
    });
  });
  $$('.mcap', root).forEach((g) => {
    const base = +g.dataset.base || BASE_CAPACITY_DEFAULT, used = +g.dataset.used || 0, bonus = +g.dataset.bonus || 0;
    // Réacteur par build (data-reactor) prioritaire sur l'état global (jauges hors build).
    const gOn = g.dataset.reactor != null ? g.dataset.reactor === '1' : on;
    // Réacteur double SEULEMENT la base ; l'Aura/Stance (bonus) est ajoutée APRÈS le ×2 (in-game).
    const total = (gOn ? base * 2 : base) + bonus;
    const pct = Math.min(100, Math.round((used / Math.max(1, total)) * 100));
    const fill = $('.mcap-fill', g);
    if (fill) fill.style.setProperty('--pct', pct + '%');
    const n = $('.mcap-n', g);
    if (n) n.textContent = `${used} / ${total}`;
    g.classList.toggle('over', used > total);
  });
}
// ---- Panneau de stats de build (readout d'arsenal, esprit écran de stats en jeu) ----
// Calcul ET rendu (chaînes pures) dans public/js/buildstats.mjs — ici seulement le câblage DOM.
// Recalculé à chaque re-render du rack → les stats bougent EN DIRECT quand on pose/retire un
// mod, sans round-trip serveur (esprit computeCapacity).
// Largeurs des segments de la barre de composition (CSSOM — la CSP interdit style="" inline).
// + toggle « Apply conditionals » : les deux panneaux sont pré-rendus par buildStatsPanelHTML,
// la bascule est une pure classe CSS (aucun recalcul) — état partagé entre tous les readouts
// (éditeur, profils publics, builds partagés) via localStorage.
function wireBuildStats(root) {
  $$('.bstat-bar i', root).forEach((i) => { i.style.width = i.dataset.pct + '%'; });
  $$('.bstat-shard-dot', root).forEach((d) => d.style.setProperty('--xc', d.dataset.xc || '#888'));
  $$('.bstat-duo', root).forEach((duo) => {
    const btn = $('.bstat-cond-toggle', duo);
    if (!btn) return;
    const set = (on) => { duo.classList.toggle('cond-on', on); btn.setAttribute('aria-pressed', String(on)); };
    set(localStorage.getItem('wf_bstat_cond') === '1');
    btn.addEventListener('click', () => {
      const on = !duo.classList.contains('cond-on');
      set(on);
      localStorage.setItem('wf_bstat_cond', on ? '1' : '0');
    });
  });
  wireBuildTarget(root);
}
// Reponderation de DPS par cible (faction + couche) : POST-PROCESS DOM pur, aucun re-render
// (même esprit que le toggle « Apply conditionals »). Les stats principales restent BRUTES ; on
// APPEND un bloc dédié « Effective vs <faction> » (accent ennemi rouge, pas l'or des mods) après le
// bloc de sortie principal, listant Total/coup moyen/DPS effectifs + multiplicateur global + badges
// de statut. État global partagé (localStorage wf_bstat_target = "faction|layer").
const bstatFmt = (v) => {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r) >= 1000 ? Math.round(r).toLocaleString('en-US') : String(r);
};
function applyBuildTarget(scope, faction, layer) {
  // Couche « Auto » (layer vide + faction choisie) → couche dominante de la faction : applique le
  // statut pertinent (Corrosive/Heat vs Armor Grineer, Magnetic vs Shields Corpus, Viral vs Health)
  // sans clic. Un layer explicite l'override.
  const effLayer = layer || (faction ? FACTION_DEFAULT_LAYER[faction] || '' : '');
  $$('.bstat', scope).forEach((panel) => {
    // Reconstruit à chaque changement : purge l'ancien bloc effectif, ré-affiche les sections Bane.
    $$('.bstat-eff', panel).forEach((e) => e.remove());
    $$('.bstat-faction', panel).forEach((fs) => { fs.style.display = ''; });
    if (!faction) return; // « Any faction » → stats brutes seules
    let bane = {}; try { bane = JSON.parse(panel.dataset.faction || '{}'); } catch { bane = {}; }
    const baneMult = bane[faction] || 1; // s.faction stocke déjà le multiplicateur (1.3)
    // Bloc de sortie PRINCIPAL (première attaque) = source du bloc effectif ; ses lignes data-base
    // (Total/coup moyen/DPS) partagent toutes le même ratio (mêmes types de dégâts).
    const mainOut = $('.bstat-out[data-dmg]', panel);
    if (!mainOut) return;
    let rows; try { rows = JSON.parse(mainOut.dataset.dmg); } catch { rows = []; }
    // Types de statut présents (union du panneau) — pilote le debuff GLOBAL Viral/Magnetic.
    const types = new Set();
    $$('[data-dmg]', panel).forEach((sec) => { try { JSON.parse(sec.dataset.dmg).forEach((r) => types.add(r.t)); } catch { /* ignore */ } });
    // Effectif = faction (par type) × debuff de statut (GLOBAL vs couche, cf. Viral +100% vie) × Bane.
    const ratio = targetRatio(rows.map((r) => ({ type: r.t, dmg: r.d })), faction) * statusAmp([...types], effLayer) * baneMult;
    // Lignes effectives = miroir des lignes de sortie brutes, valeur = base×ratio.
    const outRows = $$('.bstat-row', mainOut).filter((r) => $('.bstat-val[data-base]', r)).map((r) => {
      const lab = $('.bstat-lab', r).textContent;
      const base = parseFloat($('.bstat-val[data-base]', r).dataset.base);
      return `<div class="bstat-row"><span class="bstat-lab">${lab}</span><span class="bstat-val">${bstatFmt(base * ratio)}</span></div>`;
    }).join('');
    const badges = targetStatusBadges([...types], faction, effLayer)
      .map((b) => `<span class="bstat-badge el-${b.type}"><i class="bstat-el el-${b.type}" aria-hidden="true"></i>${b.type[0].toUpperCase() + b.type.slice(1)} ${b.note}</span>`).join('');
    const title = effLayer ? `${faction} · ${effLayer}` : faction;
    const block = `<div class="bstat-sec bstat-eff">
      <div class="bstat-eff-head"><span class="bstat-eff-title">Effective vs ${title}</span><span class="bstat-eff-mult">×${Math.round(ratio * 100) / 100}</span></div>
      ${badges ? `<div class="bstat-eff-badges">${badges}</div>` : ''}
      <div class="bstat-grid">${outRows}</div>
    </div>`;
    mainOut.insertAdjacentHTML('afterend', block);
    // La section Bane de la faction ciblée fait doublon avec le bloc effectif → masquée.
    $$('.bstat-faction', panel).forEach((fs) => { if (fs.dataset.factionName === faction) fs.style.display = 'none'; });
  });
}
function wireBuildTarget(root) {
  $$('.bstat-target', root).forEach((sel) => {
    const scope = sel.parentElement; // sélecteur et panneaux .bstat partagent le même parent
    const fSel = $('.bstat-target-faction', sel);
    const lSel = $('.bstat-target-layer', sel);
    const [f0, l0] = (localStorage.getItem('wf_bstat_target') || '|').split('|');
    fSel.value = f0 || ''; lSel.value = l0 || '';
    const apply = () => {
      const f = fSel.value, l = lSel.value;
      // Reflète la couche résolue par « Auto » dans le libellé de la première option (Auto: Armor).
      lSel.options[0].text = f ? `Auto: ${FACTION_DEFAULT_LAYER[f] || 'Health'}` : 'Auto layer';
      localStorage.setItem('wf_bstat_target', `${f}|${l}`);
      applyBuildTarget(scope, f, l);
    };
    fSel.addEventListener('change', apply);
    lSel.addEventListener('change', apply);
    apply();
  });
}
// base_stats arrive parsé (fiche item, build partagé) ou en JSON brut (cartes buildCatalog qui
// font SELECT i.*) → normalise les deux formes. `altForm` (frame à double forme, ex. Sirius &
// Orion) : lit `alt_base_stats` à la place — Sirius/Orion ont une répartition vie/bouclier/armure
// DIFFÉRENTE (vérifié wiki : Sirius 475/355/160, Orion 350/270/300), pas un simple habillage.
function baseStatsOf(it, altForm) {
  const raw = (altForm && it && it.alt_base_stats) ? it.alt_base_stats : (it && it.base_stats);
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}
// Aptitudes d'un item, normalisées (les cartes de catalogue portent `abilities` en string JSON
// brut via `...r`, les payloads dédiés en tableau) — sert au readout « Ability status effects ».
// `altForm` (frame à double forme, ex. Sirius & Orion) : lit `alt_abilities` à la place — vide
// pour toute Warframe à forme unique, repli silencieux sur `abilities`.
function abilitiesOf(it, altForm) {
  const raw = (altForm && it && it.alt_abilities && (!Array.isArray(it.alt_abilities) || it.alt_abilities.length)) ? it.alt_abilities : (it && it.abilities);
  if (!raw) return null;
  if (Array.isArray(raw)) return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

// Esprit Arsenal en jeu : Aura + Stance/Posture + Exilus forment leur propre rangée EN HAUT (statut
// à part, séparés visuellement des 8 slots numérotés), pas mélangés dans la grille principale.
// Stance (Melee/zaw seulement, cf. showStance) : slot dédié, PAS un mod comme un autre. Posture
// (Beast Claws, cf. modSlotsFor) : même esprit, mais SANS flag showX dédié — n'existe que dans les
// modSlots d'une arme Claws, donc toujours affiché quand présent (comme Exilus).
function modRackHTML(modSlots, capacity, showAura, showStance, readonly, includeReactor = true, nativePolFn = null, reactorOn = null, formToggleHTML = '') {
  // Lecture seule (build d'un autre joueur, cf. publicBuildConfig) : on montre TOUTE la grille,
  // slots vides inclus (tuile `.mtile.vacant.ro` non cliquable, comme l'arcane A1) — un rack avec
  // 1 seul mod isolé au milieu du vide paraissait cassé. Toujours afficher la grille complète.
  const shown = () => true;
  const special = modSlots.filter((s) => ((isAuraSlotKey(s.slot) && showAura) || (s.slot === 'stance' && showStance) || s.slot === 'exilus' || s.slot === 'posture') && shown(s));
  const main = modSlots.filter((s) => !isAuraSlotKey(s.slot) && s.slot !== 'stance' && s.slot !== 'exilus' && s.slot !== 'posture' && shown(s));
  // Pièces du même set actuellement équipées, TOUS slots confondus (esprit écran d'arsenal : le
  // bonus de set dépend du build entier, pas d'un slot isolé) — calculé une fois pour le rack.
  const setCounts = new Map();
  for (const s of modSlots) {
    if (s.mod && s.mod.set_uid) setCounts.set(s.mod.set_uid, (setCounts.get(s.mod.set_uid) || 0) + 1);
  }
  // `modTileHTML` vit dans core.mjs, qui n'importe rien : ce qui vient d'une feuille (libellé du
  // slot, famille de cadre, effet au rang équipé) lui est passé en DONNÉE. Décoré ici, une fois.
  const deco = (s) => ({
    ...s,
    label: slotLabel(s.slot),
    // Riven équipé (`isRiven`) : jamais de vraie famille de cadre (son NOM est celui du riven,
    // pas un préfixe de mod réel — `modFamily` y renverrait toujours null) → famille SYNTHÉTIQUE
    // 'riven' dédiée (2026-08-31, demandé « couleur officielle du mod riven ») : même mécanique
    // que Galvanized/Amalgam/Archon (`.mtile.f-riven{--rar}`/`.wfcard.f-riven{--wfe}`, cf.
    // style.css), un riven en jeu a son PROPRE cadre violet, jamais le platine Legendary générique.
    family: s.mod ? (s.mod.isRiven ? 'riven' : modFamily(s.mod.name)) : null,
    stats: s.mod ? modEffectText(s.mod, s.rank) : '',
  });
  // Toggle Réacteur au-dessus des items (esprit Apply conditionals côté stats) : Necramech/Pet
  // n'ont pas de rangée spéciale Aura/Exilus (special vide, cf. modSlotsFor) → pas de div morte.
  const build = reactorOn != null;
  return `${includeReactor ? reactorToggleHTML(readonly, build, !!reactorOn, readonly) : ''}
    ${formToggleHTML}
    ${special.length ? `<div class="mrack-special">${special.map((s) => modTileHTML(deco(s), readonly, setCounts)).join('')}</div>` : ''}
    <div class="mrack${(main.length === 5 || main.length === 10) ? ' mrack-5' : ''}">${main.map((s) => modTileHTML(deco(s), readonly, setCounts)).join('')}</div>${capGaugeHTML(capacity, build ? !!reactorOn : null)}${formaHTML(modSlots, nativePolFn, readonly)}`;
}
function arcRackHTML(arcSlots, readonly) {
  // On montre TOUJOURS tous les slots (même vides) — l'arsenal expose 2 slots pour une Warframe,
  // 1 par arme, etc. Lecture seule : les slots vides sont des `.artile.vacant.ro` non cliquables
  // (cf. arcTileHTML + `.artile.ro`), pas de « + » trompeur en terme d'action mais l'emplacement
  // reste visible (un joueur doit voir qu'il RESTE un slot d'arcane libre, comme dans l'arsenal).
  return `<div class="arack">${arcSlots.map((s) => arcTileHTML(s, readonly)).join('')}</div>`;
}

// Picker plein-écran (esprit renderLoadoutPicker) : recherche + grille, puis section
// contextuelle. Un seul picker actif à la fois. Esprit Overframe : cliquer un mod l'équipe
// IMMÉDIATEMENT (rang max + polarité auto, jamais demandés — cf. defaultPolarity) et ferme le
// picker ; aucune étape de configuration manuelle entre le choix et l'équipement.
const mpkModal = $('#mpkModal');
let mpkCtx = null;   // { kind, slot, current, options, commit(selOrNull), defaultPolarity }

async function openModPicker(kind, slot, current, optionsOrUrl, commit, defaultPolarity, setCounts, opts = {}) {
  // `optionsOrUrl` : une URL /api à fetcher (arsenal) OU un tableau d'options déjà en mémoire
  // (rack Plexus du Railjack — son catalogue est déjà chargé). Array = pas de requête.
  const fetched = Array.isArray(optionsOrUrl) ? optionsOrUrl
    : (kind === 'mod' ? (await api(optionsOrUrl)).mods : (await api(optionsOrUrl)).arcanes);
  // `opts.extraOptions` : options supplémentaires à mélanger, en mémoire (rivens compatibles de
  // l'arme, cf. openModSlotPicker) — pas une 2ᵉ requête réseau, juste une concaténation.
  const options = opts.extraOptions && opts.extraOptions.length ? fetched.concat(opts.extraOptions) : fetched;
  mpkCtx = { kind, slot, current, options, commit, defaultPolarity: defaultPolarity || null, setCounts: setCounts || null, label: opts.label || null, freeCost: !!opts.freeCost };
  renderMpkPicker();
  mpkModal.hidden = false;
  setTimeout(() => $('.mpk-search', mpkModal)?.focus(), 30);
}
function closeMpk() { mpkModal.hidden = true; mpkCtx = null; }

// Picker Helminth (esprit openModPicker, mais options déjà en mémoire — state.ownedHelminth,
// chargées une fois à l'ouverture de l'objet — pas de round-trip réseau par clic). `idx` = index
// du slot d'aptitude native cliqué (0..3, ordre state.openItemAbilities) ; `current` = {id,ability}
// si ce slot remplace déjà une aptitude, sinon null.
function openHelmPicker(idx, current, commit) {
  mpkCtx = { kind: 'helminth', slot: idx, current, options: state.ownedHelminth, commit, defaultPolarity: null, setCounts: null };
  renderMpkPicker();
  mpkModal.hidden = false;
  setTimeout(() => $('.mpk-search', mpkModal)?.focus(), 30);
}

// Texte de méta régénéré à chaque filtre/recherche (pas juste au render initial) : "N of M shown"
// dès que la liste affichée diffère du total, sinon la phrase pleine d'origine.
function mpkMetaText(visible, total, kind) {
  if (kind === 'helminth') return total ? `<span class="mm-n">${total}</span> subsumed ${total === 1 ? 'ability' : 'abilities'} — pick one to infuse` : 'No subsumed abilities yet';
  if (!total) return 'None available';
  if (visible === total) return `<span class="mm-n">${total}</span> available — click to equip at max rank, best polarity`;
  return `<span class="mm-n">${visible}</span> of ${total} shown — click to equip at max rank, best polarity`;
}
const rarityRank = { common: 0, uncommon: 1, rare: 2, legendary: 3 };

function renderMpkPicker() {
  const { kind, slot, options, current } = mpkCtx;
  const label = mpkCtx.label || (kind === 'mod' ? slotLabel(slot) : kind === 'arcane' ? slot.toUpperCase() : 'Helminth ability');
  const curId = kind === 'helminth' ? null : (current ? (current.mod ? current.mod.id : current.arcane.id) : null);
  // Un id de riven (user_riven.id) peut numériquement COLLIDER avec un id de mod (séquences
  // indépendantes) — sans ce drapeau, la pastille "sel"/le clic du picker pourraient viser le
  // MAUVAIS des deux quand ça arrive (cf. .mpk-mod-card ci-dessous, click handler plus bas).
  const curIsRiven = !!(current && current.mod && current.mod.isRiven);
  const kindNoun = kind === 'mod' ? 'mod' : kind === 'arcane' ? 'arcane' : 'Helminth ability';
  $('#mpkTitle').textContent = kind === 'helminth' ? 'Choose Helminth ability' : `Choose ${kindNoun} — ${label}`;
  $('#mpkMeta').innerHTML = mpkMetaText(options.length, options.length, kind);

  const removeBar = current
    ? `<div class="mpk-current-bar"><span>Currently equipped: <b>${esc(kind === 'helminth' ? current.ability : (current.mod ? current.mod.name : current.arcane.name))}</b></span><button type="button" class="btn danger ghost mpk-remove">Remove from slot</button></div>`
    : '';

  // Cartes de mod du picker = carte COMPOSITE partagée (modCardHTML, même rendu que le peek du
  // rack — art + nom + effet rang max + compat + pips), taggée `.mpk-mod-card` (= conteneur de
  // container queries, la carte se dimensionne en cqw). Coût/polarité PRÉVISUALISÉS avec les
  // valeurs qui seraient auto-appliquées au clic (rang max, meilleur rabais) — jamais demandés
  // (cf. openModPicker) : cliquer une carte équipe direct et ferme le picker.
  const grid = !options.length
    ? `<div class="lo-pick-empty"><p>No ${kind === 'mod' ? 'compatible mods' : kind === 'arcane' ? 'compatible arcanes' : 'owned Helminth abilities'} found.</p></div>`
    : kind === 'helminth'
      ? `<div class="mpk-grid mpk-grid-helm">${options.map((o, idx) => {
          const sel = current && current.id === o.id && current.ability === o.ability;
          return `<button type="button" class="helm-tile mpk-helm-card${sel ? ' sel' : ''}" data-idx="${idx}" data-name="${esc((o.ability + ' ' + o.name).toLowerCase())}" data-tip="${esc(o.innate ? o.ability : o.ability + ' — ' + o.name)}">
            <span class="helm-plate">${o.image_name ? `<img src="${IMG_BASE}${esc(o.image_name)}" alt="" loading="lazy">` : ''}</span>
            <span class="helm-label"><span class="helm-name">${esc(o.ability)}</span>${o.innate ? '' : `<span class="helm-src">${esc(o.name)}</span>`}</span>
          </button>`;
        }).join('')}</div>`
      : kind === 'mod'
      ? `<div class="mpk-grid mpk-grid-mod">${options.map((o) => {
          // Riven équipable (mélangé aux mods, cf. openModSlotPicker) : rang FIXE (celui du riven
          // réel, pas "toujours au max" comme un mod) — les pips/coût prévisualisés reflètent donc
          // sa vraie graduation, pas une hypothèse.
          const maxR = o.isRiven ? RIVEN_MAX_RANK : (o.fusion_limit || 5);
          const rank = o.isRiven ? o.rank : maxR;
          // Polarité prévisualisée = celle DÉJÀ investie sur le slot (Forma existante/native),
          // JAMAIS celle du mod — poser un mod ne doit pas décider tout seul d'y mettre une Forma
          // (piège corrigé : le repli sur o.polarity auto-appliquait la polarité du mod au slot).
          const pol = mpkCtx.defaultPolarity || null;
          // Slot « gratuit » (abilities Battle/Tactical du Plexus) : leur base_drain nul ferait
          // afficher le RANG comme coût → pas de badge de coût du tout.
          const { cost, cls, sign } = mpkCtx.freeCost ? { cost: null, cls: 'neutral', sign: '' } : modTileCost({ mod: o, polarity: pol, rank, slot });
          const rar = (o.rarity || 'Common').toLowerCase();
          // Glyphe = polarité DU MOD (comme en jeu) ; la couleur du badge prévisualise le
          // rabais/surcoût avec la polarité RÉELLEMENT en place sur le slot (jamais inventée).
          // Aperçu du bonus de set : compte les pièces du MÊME set déjà équipées ailleurs dans le
          // build (mpkCtx.setCounts, calculé à l'ouverture du picker) + 1 pour celle-ci (le clic
          // l'équipe direct) — esprit en jeu : le picker montre le palier qui serait ATTEINT.
          const set = o.set_uid ? { name: o.set_name, count: o.set_count, bonus: o.set_bonus || [], owned: ((mpkCtx.setCounts && mpkCtx.setCounts.get(o.set_uid)) || 0) + 1 } : null;
          // data-search = corpus de recherche (nom + description + effet au rang max), en minuscules :
          // permet de trouver un mod par son effet, pas seulement son nom (cf. applyMpkFilters).
          // Un riven porte AUSSI le mot « riven » explicitement (demandé « je tape riven et il y a
          // mon riven de dispo ») — indépendant de son nom/celui de l'arme.
          const modHay = esc(`${o.name} ${o.description || ''} ${o.max_stats || ''}${o.isRiven ? ' riven' : ''}`.toLowerCase());
          const fam = o.isRiven ? 'riven' : modFamily(o.name); // cf. deco() de modRackHTML, même famille synthétique
          const sel = curId === o.id && curIsRiven === !!o.isRiven;
          return `<button type="button" class="mpk-mod-card r-${rar}${fam ? ` f-${fam}` : ''}${o.isRiven ? ' mpk-riven-card' : ''}${sel ? ' sel' : ''}" data-id="${o.id}" data-riven="${o.isRiven ? '1' : '0'}" data-name="${esc(o.name.toLowerCase())}" data-search="${modHay}" data-rarity="${rar}" data-cost="${cost == null ? '' : cost}" data-augment="${o.is_item_mod ? '1' : '0'}">
            ${modCardHTML({
              name: o.name, image: o.image_name, rarity: o.rarity, compat: o.compat,
              stats: o.max_stats, rank, maxRank: maxR,
              cost: cost == null ? null : { text: `${sign}${cost}`, cls, icon: o.polarity && POLARITY_ICON[o.polarity] ? `/icons/polarities/${POLARITY_ICON[o.polarity]}` : null },
              set, family: fam,
            })}
          </button>`;
        }).join('')}</div>`
      : `<div class="mpk-grid mpk-grid-arc">${options.map((o) => {
          const rar = (o.rarity || 'Common').toLowerCase();
          // data-* pour le peek stylisé au survol (showArcanePeek, cf. wireCardArt) — effet au rang
          // max lisible AVANT de cliquer. rank affiché = max (le picker équipe toujours au rang max).
          const amax = o.max_rank || 5;
          const arcHay = esc(`${o.name} ${o.description || ''}`.toLowerCase());
          return `<button type="button" class="artile filled mpk-arc-card r-${rar}${curId === o.id ? ' sel' : ''}" data-id="${o.id}" data-name="${esc(o.name.toLowerCase())}" data-search="${arcHay}" data-cardname="${esc(o.name)}" data-img="${esc(o.image_name || '')}" data-rarity="${esc(o.rarity || 'Common')}" data-desc="${esc(o.description || '')}" data-rank="${amax}" data-maxrank="${amax}">
            <span class="artile-ring"><span class="artile-img-mask"><span class="mtile-art"><img src="${IMG_BASE}${esc(o.image_name || '')}" alt="" loading="lazy"><span class="mtile-fb">${esc(initials(o.name))}</span></span></span></span>
            <span class="artile-name">${esc(o.name)}</span>
          </button>`;
        }).join('')}</div>`;

  // Barre tri/filtre : seulement mod/arcane (rareté + coût pertinents) — inutile pour Helminth,
  // liste courte sans rareté. Toggle « Augments » (mods.is_item_mod — exclusifs à CET item précis,
  // `compat` = son nom exact serveur-side, cf. docs/build-creator.md — englobe AUSSI les mods
  // d'arme exclusifs type Sobek/Rubico, pas seulement les augments d'aptitude Warframe) rendu
  // SEULEMENT si le lot en contient au moins un (esprit repli silencieux du projet, cf. slot
  // Exilus) — indépendant des chips rareté (un mod exclusif peut être n'importe quelle rareté),
  // toggle à part, pas mutuellement exclusif.
  const hasAugments = kind === 'mod' && options.some((o) => o.is_item_mod);
  const filterBar = (kind === 'mod' || kind === 'arcane') && options.length
    ? `<div class="mpk-filters">
        <div class="mpk-chips" role="group" aria-label="Filter by rarity">
          <button type="button" class="mpk-chip on" data-rarity="all">All</button>
          <button type="button" class="mpk-chip" data-rarity="common">Common</button>
          <button type="button" class="mpk-chip" data-rarity="uncommon">Uncommon</button>
          <button type="button" class="mpk-chip" data-rarity="rare">Rare</button>
          <button type="button" class="mpk-chip" data-rarity="legendary">Legendary</button>
          ${hasAugments ? '<button type="button" class="mpk-chip mpk-chip-aug" data-rarity="augment" data-tip="Mods exclusive to this item">Augments</button>' : ''}
        </div>
        <select class="mpk-sort" aria-label="Sort by">
          <option value="name">Name A–Z</option>
          <option value="rarity-asc">Rarity: low to high</option>
          <option value="rarity-desc">Rarity: high to low</option>
          ${kind === 'mod' ? '<option value="cost">Capacity cost</option>' : ''}
        </select>
      </div>`
    : '';

  $('#mpkBody').innerHTML = `<div class="mpk-bar"><input type="search" class="mpk-search" placeholder="${kind === 'helminth' ? 'Search…' : 'Search name or effect…'}" autocomplete="off" spellcheck="false"></div>${filterBar}${removeBar}${grid}`;
  wireCardArt(mpkModal);

  $$('.mpk-mod-card, .mpk-arc-card', mpkModal).forEach((c) => c.addEventListener('click', () => {
    const id = +c.dataset.id;
    // `data-riven` désambiguïse une COLLISION d'id entre un mod du catalogue et un riven
    // (séquences indépendantes, cf. curIsRiven plus haut) — sans ça `.find` pourrait renvoyer le
    // mauvais des deux si leurs id numériques coïncident.
    const isRivenCard = c.dataset.riven === '1';
    const opt = options.find((o) => o.id === id && !!o.isRiven === isRivenCard);
    // Un riven a un rang FIXE (le sien, pas "toujours au max" comme un mod) — cf. renderMpkPicker.
    const maxR = kind === 'mod' ? (opt?.isRiven ? opt.rank : (opt?.fusion_limit || 5)) : (opt?.max_rank || 5);
    // Rang max par défaut (build creator suppose l'objet fini) — mais la polarité du SLOT n'est
    // JAMAIS décidée par le choix du mod : on ne fait que reconduire celle déjà en place (native
    // WFCD ou Forma déjà posée). Ajouter/changer une Forma reste une action manuelle distincte
    // (barre polarité au-dessus de la tuile, cf. openPolarityPicker) — piège corrigé : poser un
    // mod sur un slot sans polarité y investissait silencieusement une Forma à la polarité du mod.
    const autoPol = kind === 'mod' ? (mpkCtx.defaultPolarity || null) : null;
    // commit() renvoie true s'il enchaîne déjà sur le slot vide suivant (cf. nextEmptyModSlot,
    // configCard) — dans ce cas on NE ferme PAS le picker : le fetch du prochain slot est async,
    // fermer ici puis rouvrir au retour du fetch faisait clignoter le modal (piège corrigé,
    // signalé par l'utilisateur : « je veux pas que ça quitte et rouvre, juste que ça continue »).
    const chained = mpkCtx.commit({ id, rank: maxR, polarity: autoPol, option: opt });
    if (!chained) closeMpk();
  }));
  // Picker Helminth : indexé par POSITION (`data-idx`), pas par id — les aptitudes innées
  // partagent toutes `id:''` (pas un item réel), un lookup par id collisionnerait (cf.
  // openHelmPicker/GET /api/helminth-owned).
  $$('.mpk-helm-card', mpkModal).forEach((c) => c.addEventListener('click', () => {
    const opt = options[+c.dataset.idx];
    mpkCtx.commit(opt);
    closeMpk();
  }));
  const removeBtn = $('.mpk-remove', mpkModal);
  if (removeBtn) removeBtn.addEventListener('click', () => { mpkCtx.commit(null); closeMpk(); });

  // Recherche + rareté + tri combinés en un seul passage : filtre (hidden) puis réordonne le DOM
  // de la grille visée (esprit : la grille reste la source de vérité, pas un état séparé à
  // resynchroniser). Recompte à chaque passage → mpkMeta reflète "N of M shown" en direct.
  const search = $('.mpk-search', mpkModal);
  const sortSel = $('.mpk-sort', mpkModal);
  function applyMpkFilters() {
    const q = search.value.trim().toLowerCase();
    const activeChip = $('.mpk-chip[data-rarity].on', mpkModal);
    const activeRarity = activeChip ? activeChip.dataset.rarity : 'all';
    // "augment" = valeur sentinelle dans le même groupe mono-sélection que la rareté (pas un
    // second axe croisé) — demandé : cliquer Augments doit se comporter EXACTEMENT comme une
    // rareté (allume lui, éteint tout le reste, montre TOUS les augments sans intersection
    // rareté surprise), pas un toggle indépendant combinable.
    const augOnly = activeRarity === 'augment';
    const cards = $$('.mpk-mod-card, .mpk-arc-card, .mpk-helm-card', mpkModal);
    let visible = 0;
    cards.forEach((c) => {
      // Recherche sur le corpus (nom + description + effet) si présent, sinon repli sur le nom seul
      // (helm-card n'a pas de data-search) — trouver un mod/arcane par son effet, pas juste son nom.
      const hay = c.dataset.search || c.dataset.name;
      const match = (!q || hay.includes(q)) && (augOnly ? c.dataset.augment === '1' : activeRarity === 'all' || c.dataset.rarity === activeRarity);
      c.hidden = !match;
      if (match) visible++;
    });
    if (sortSel && cards.length) {
      const mode = sortSel.value;
      const grid = cards[0].parentElement;
      const sorted = [...cards].sort((a, b) => {
        if (mode === 'rarity-asc') return (rarityRank[a.dataset.rarity] ?? 0) - (rarityRank[b.dataset.rarity] ?? 0) || a.dataset.name.localeCompare(b.dataset.name);
        if (mode === 'rarity-desc') return (rarityRank[b.dataset.rarity] ?? 0) - (rarityRank[a.dataset.rarity] ?? 0) || a.dataset.name.localeCompare(b.dataset.name);
        if (mode === 'cost') return (+a.dataset.cost || 0) - (+b.dataset.cost || 0) || a.dataset.name.localeCompare(b.dataset.name);
        return a.dataset.name.localeCompare(b.dataset.name);
      });
      sorted.forEach((el) => grid.appendChild(el));
    }
    $('#mpkMeta').innerHTML = mpkMetaText(visible, options.length, kind);
  }
  search.addEventListener('input', applyMpkFilters);
  sortSel?.addEventListener('change', applyMpkFilters);
  // Un seul groupe mono-sélection : rareté (all/common/…/legendary) ET Augments (sentinelle
  // `data-rarity="augment"`) — cliquer l'un éteint tous les autres, même comportement partout.
  $$('.mpk-chip[data-rarity]', mpkModal).forEach((chip) => chip.addEventListener('click', () => {
    $$('.mpk-chip[data-rarity]', mpkModal).forEach((x) => x.classList.remove('on'));
    chip.classList.add('on');
    applyMpkFilters();
  }));
  if (sortSel) applyMpkFilters(); // tri par nom appliqué dès l'ouverture (esprit "Name A–Z" par défaut)
}
$('#mpkClose').addEventListener('click', closeMpk);
mpkModal.addEventListener('click', (e) => { if (e.target === mpkModal) closeMpk(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mpkModal.hidden) closeMpk(); });

// ---------- Import d'un screenshot de build (2026-09-02, demandé) ----------
// Lit l'écran « Upgrades » du jeu : OCR (tesseract.js, déjà vendorisé pour les rivens) pour les
// NOMS (mods/arcanes/config), analyse d'image PURE JS (Canvas, zéro dépendance/coût — décision
// utilisateur contre une API IA payante) pour ce qui est purement visuel : rang par pips (barre de
// mod cyan / losanges d'arcane or) et aptitude Helminth (comparaison d'icônes par hachage
// perceptuel). Parsing PUR dans public/js/build-import.mjs (testé) ; orchestration Canvas/tesseract
// ici, comme riven-ocr.mjs/rivens.mjs. Résultat TOUJOURS revu (checkboxes + rang éditable) avant
// application — jamais appliqué à l'aveugle, même esprit que tout autre import du site.
const biModal = $('#biModal');
// { pools:{mods,arcanes,helmNative,helmOwned}, commit(selection) } posé par openBuildImport, lu
// par les handlers de scan/apply. `commit` reçoit la sélection DÉJÀ FILTRÉE par les checkboxes.
let biCtx = null;
let biResult = null; // dernier scan brut (avant filtrage par les checkboxes de la revue)
// { data, cx } d'un OCR DÉJÀ EXÉCUTÉ par startCatalogImport (bouton page Items, item pas encore
// connu au moment du scan) — posé juste avant de déclencher PROGRAMMATIQUEMENT le bouton
// .mods-import du config nouvellement ouvert/créé, pour que openBuildImport lance l'analyse
// directement au lieu d'attendre un fichier (sinon l'OCR tournerait 2 fois sur le même screenshot).
let biPendingScan = null;

function openBuildImport(pools, commit) {
  biCtx = { pools, commit };
  biResult = null;
  $('#biBody', biModal).innerHTML = '';
  $('.bi-foot', biModal).hidden = true;
  $('.bi-scan-status', biModal).hidden = true;
  biModal.hidden = false;
  if (biPendingScan) {
    const pending = biPendingScan;
    biPendingScan = null;
    (async () => {
      biResult = await biAnalyze(pending.data, pending.data2, pending.data3, pending.cx, pools);
      renderBuildImportReview();
      if (!biResult.mods.length && !biResult.arcanes.length && !biResult.helminth.length) toast('Nothing recognized — try a clearer/closer screenshot of the Upgrades screen.');
    })();
  }
}
function closeBuildImport() { biModal.hidden = true; biCtx = null; biResult = null; }

// Mots OCR aplatis (blocks→paragraphs→lines→words de tesseract.js) avec bbox en pixels de l'image
// SOURCE. PAR MOT et non par ligne : tesseract regroupe souvent PLUSIEURS tuiles voisines de même
// hauteur (toute une rangée de mods) sur une seule « ligne » détectée (vérifié réel, 2026-09-02,
// cf. docs/build-creator.md) — matcher par ligne n'en retenait qu'UN par ligne. matchWordsToCandidates
// (build-import.mjs) reconstruit une bbox PRÉCISE par mod même dans ce cas, via une fenêtre glissante
// sur les mots.
function biOcrWords(data) {
  // Bug réel corrigé (2026-09-02, même passe que le PSM 11 ci-dessus) : les LIGNES tesseract
  // ressortent dans l'ordre d'énumération bloc→paragraphe de TESSERACT, PAS l'ordre visuel à
  // l'écran — en PSM 11 (« sparse text », scène 3D texturée avec du texte épars, cf. biRunOcr) cet
  // ordre peut carrément diverger de la position réelle. `matchWordsToCandidates` exige des mots
  // CONSÉCUTIFS dans le tableau pour un nom à plusieurs mots (« Sentient Surge ») — un mot
  // légitimement lisible manquait son match parce que sa LIGNE voisine visuellement n'était plus sa
  // voisine de tableau. Fix : trie les LIGNES en ordre de lecture (pas les mots un par un — une
  // 1ʳᵉ tentative mot-par-mot a été REJETÉE après test : la hauteur de mot varie énormément sur
  // cette page, du gros total de plat aux petits noms de mod, un pas de ligne unique dérivé de leur
  // médiane globale mélangeait tout, résultat PIRE qu'avant, 1 seul mod matché sur 6). Les mots
  // GARDENT l'ordre gauche-droite déjà correct que tesseract leur donne À L'INTÉRIEUR d'une ligne.
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const words = (l.words || []).filter((w) => w.text && w.text.trim()).map((w) => ({ text: w.text.trim(), bbox: w.bbox }));
    if (words.length) lines.push({ bbox: l.bbox, words });
  }
  if (lines.length < 2) return lines.flatMap((l) => l.words);
  const heights = lines.map((l) => l.bbox.y1 - l.bbox.y0).sort((a, b) => a - b);
  const fallbackPitch = Math.max(10, heights[Math.floor(heights.length / 2)] * 1.6);
  const pitch = computeRowPitch(lines.map((l) => l.bbox), fallbackPitch);
  return sortMatchesReadingOrder(lines, pitch).flatMap((l) => l.words);
}
// Effet CONDITIONNEL (demandé « prévoir les mods/arcanes qui ont un prérequis pour fonctionner
// (ex. minimum d'armure) et m'indiquer lesquels tu as trouvé ») — 2 signaux COMBINÉS, réutilisant
// chacun une détection déjà établie/testée du readout de stats (buildstats.mjs), pas une nouvelle
// heuristique inventée pour l'import : (1) `modHasConditionals` = un bonus PARSABLE seulement sous
// condition/seuil numérique (durée, stacks, combo…), même notion que le toggle « Apply
// conditionals » ; (2) `detectAbilityGateTrigger` = un bonus qui ne s'active QUE si les aptitudes de
// la frame infligent un élément déclencheur donné (famille Archon — Vitality/Intensify/Continuity/
// Flow), même détection que la section « Ability-gated mods » du build creator. Combinés car aucun
// des 2 seuls ne couvre tout : Blind Rage/Overextended (drawback fixe, sans condition) → aucun des
// 2 ; Archon Vitality (« Status Effects from abilities that deal Heat Damage… ») → SEULEMENT le 2ᵉ,
// modHasConditionals ne reconnaît pas ce motif ability-gated.
function biIsConditional(text) {
  const t = text || '';
  return modHasConditionals(t) || !!detectAbilityGateTrigger(t);
}

// Analyse complète : OCR + pixels → candidats matchés (jamais appliqués directement, cf. revue).
// Nom de config NON détecté (retiré après test réel, 2026-09-02) : le bandeau d'onglets se
// retrouve lui aussi fusionné avec le mod voisin sur une seule « ligne » tesseract, sans séparation
// fiable entre onglets — mieux vaut ne rien proposer qu'un nom d'onglet faux/mélangé (2 secondes à
// taper à la main de toute façon, contrairement aux ~10 mods que ce screenshot évite de retaper).
async function biAnalyze(data, data2, data3, cx, pools) {
  // Mots des 3 passes (2 pleine page + 1 ciblée Aura/Exilus, cf. biRunOcr) FUSIONNÉS —
  // `matchWordsToCandidates` ne prend qu'UNE occurrence par candidat de toute façon, fusionner ne
  // fait que donner une chance de plus à un mod qu'une passe seule aurait raté.
  const words = flattenWordTokens([...biOcrWords(data), ...(data2 ? biOcrWords(data2) : []), ...(data3 ? biOcrWords(data3) : [])]);
  const result = {
    itemHeader: parseItemHeader(data.text), mods: [], arcanes: [], helminth: [],
    expectedGeneralSlots: pools.expectedGeneralSlots || 0, expectedArcSlots: pools.expectedArcSlots || 0,
  };

  // Pas de rangée mesuré DANS ce scan (cf. computeRowPitch, build-import.mjs) — bien plus stable
  // que la hauteur du bbox OCR d'un seul mot (vérifiée varier du simple au double d'un screenshot
  // à l'autre, bug réel corrigé le 2026-09-02, cf. docs/build-creator.md). Repli proportionnel à
  // la hauteur de l'image si une seule rangée est visible (rien à mesurer directement).
  // Trié dans l'ordre de LECTURE de la capture (sortMatchesReadingOrder) AVANT de pousser dans
  // `result` : la revue affiche les rangées dans l'ordre visuel ET le commit (app.js) pose les mods
  // dans les slots généraux dans cet ordre — sans ce tri les 2 suivaient l'ordre du POOL de
  // candidats (nom le plus long d'abord), sans rapport avec la disposition réelle à l'écran
  // (signalé « pas le bon ordre de mods »).
  // Rang = MAX de base, éditable dans la revue avant confirmation (2026-09-02, simplifié à la
  // demande explicite — le comptage de rang par pics de luminosité, malgré plusieurs passes de
  // calibration au pixel réel, restait imprécis sur certaines captures compressées/anti-aliasées,
  // cf. le plafond de fiabilité documenté juste avant ce fix ; l'utilisateur corrige le rang à la
  // main pour les rares mods pas encore maxés, plutôt que de faire confiance à une mesure fragile).
  const modMatchesRaw = matchWordsToCandidates(words, pools.mods);
  const modPitch = computeRowPitch(modMatchesRaw.map((m) => m.bbox), cx.canvas.height * MOD_ROW_PITCH_FRACTION);
  const modMatches = sortMatchesReadingOrder(modMatchesRaw, modPitch);
  for (const m of modMatches) {
    const maxRank = m.candidate.fusion_limit || 5;
    // Effet CONDITIONNEL (demandé « prévoir les mods/arcanes qui ont un prérequis pour fonctionner
    // ») : réutilise `modHasConditionals` (buildstats.mjs), déjà établi/testé pour piloter le
    // toggle « Apply conditionals » du readout de stats — même notion exactement (un bonus qui ne
    // s'active que sous une condition/un seuil, pas garanti actif). Texte AU RANG MAX (le rang ici
    // vaut toujours maxRank, cf. juste au-dessus) via `modEffectText`, seule source pour un mod.
    const conditional = biIsConditional(modEffectText(m.candidate, maxRank));
    result.mods.push({ candidate: m.candidate, rank: maxRank, maxRank, conditional });
  }
  const arcMatchesRaw = matchWordsToCandidates(words, pools.arcanes);
  const arcPitch = computeRowPitch(arcMatchesRaw.map((a) => a.bbox), cx.canvas.height * ARC_ROW_PITCH_FRACTION);
  const arcMatches = sortMatchesReadingOrder(arcMatchesRaw, arcPitch);
  for (const a of arcMatches) {
    const maxRank = a.candidate.max_rank || 5;
    // Une arcane n'a pas de `max_stats`/`level_stats` (mod-only) — son texte d'effet vit dans
    // `description` (même convention que le reste du site pour une arcane). `modHasConditionals`
    // est un parseur de TEXTE générique, indifférent à la provenance mod/arcane.
    const conditional = biIsConditional(a.candidate.description);
    result.arcanes.push({ candidate: a.candidate, rank: maxRank, maxRank, conditional });
  }

  // Helminth RETIRÉ de l'import (2026-09-02, demandé « enlève l'helminth pour le moment lors de
  // l'import c'est pas au point ») — la détection (hash perceptuel des 4 positions d'aptitude
  // contre les aptitudes possédées) reste un vrai risque de faux positif jamais totalement
  // stabilisé sur compte réel (cf. historique des 2 bugs déjà trouvés/corrigés). Code supprimé
  // ICI (pas juste désactivé par un flag mort) conformément à la règle du projet contre le code
  // mort — récupérable via l'historique git si la détection doit être réactivée plus tard une
  // fois davantage fiabilisée.
  return result;
}

// OCR + décodage image seuls (sans matching contre un pool) — PARTAGÉ par les 2 points d'entrée :
// le bouton dans l'éditeur de config (pools déjà connus, cf. runBuildImportScan) et le bouton de la
// page Items (item pas encore connu, cf. startCatalogImport — l'OCR tourne UNE fois, le résultat
// sert ensuite à détecter l'item PUIS à matcher, jamais un 2ᵉ passage tesseract sur le même fichier).
// `onStatus(text)` : rappel de progression, forme libre selon l'appelant (texte inline vs toast).
async function biRunOcr(file, onStatus) {
  onStatus?.('Loading OCR…');
  const T = await ensureTesseract();
  // Bilingue eng+fra (2026-09-16, signalé « le screenshot [en français] n'est pas bon ») : ce
  // worker était resté 'eng' seul, contrairement à celui des rivens (riven-ocr.mjs, déjà 'eng+fra'
  // depuis l'origine — le client Warframe peut tourner en anglais OU en français) — un client
  // français ne pouvait donc jamais être lu correctement (lettres accentuées/mots français
  // méconnaissables pour un modèle anglais seul). Le pack `fra.traineddata.gz` est déjà vendorisé
  // pour les rivens, zéro poids supplémentaire à charger. **Limite non résolue par ce seul fix** :
  // le POOL de noms de mods candidats contre lequel le texte lu est ensuite APPARIÉ reste 100%
  // anglais (catalogue WFCD, aucune traduction française stockée) — un client français lira
  // désormais correctement « Chambre Galvanisée », mais rien ne la reconnaîtra encore comme
  // « Galvanized Chamber » sans un dictionnaire de noms FR→EN dédié (chantier séparé, pas fait ici).
  const worker = await T.createWorker('eng+fra', 1, {
    workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract/', langPath: '/vendor/tesseract/', workerBlobURL: false,
    logger: (m) => { if (m.status === 'recognizing text') onStatus?.('Reading… ' + Math.round(m.progress * 100) + '%'); },
  });
  onStatus?.('Reading…');
  // 2 PASSES avec 2 PSM différents, mots FUSIONNÉS (2026-09-02, re-signalé « il n'y a même pas
  // tous les mods », creusé au pixel : un crop isolé de « Galvanized Diffusion » est parfaitement
  // net à l'œil, ce que l'OCR pleine page rendait « Bites Diffusion » méconnaissable — donc pas une
  // limite de netteté d'image, une limite de SEGMENTATION). PSM 3 (page complète automatique,
  // défaut) est pensé pour un DOCUMENT — colonnes de texte homogènes ; sur un HUD de jeu (cartes de
  // mod éparpillées sur une scène 3D texturée) sa segmentation se perd sur CERTAINES zones. PSM 11
  // (« sparse text », texte épars sans ordre) récupère souvent CES zones-là — mais perd parfois des
  // mots que PSM 3 lisait bien (mesuré : sur une même capture, PSM 11 seul a fait apparaître un mod
  // resté invisible en PSM 3 ET en faire disparaître 3 autres lus correctement par PSM 3 — pas un
  // remplacement strictement meilleur, un profil de forces DIFFÉRENT). Les 2 essais tentés séparés
  // (PSM 3 seul, PSM 11 seul) each laissaient filer un candidat que l'autre passe trouvait → les 2
  // jeux de mots sont conservés et FUSIONNÉS avant le matching (biAnalyze) : `matchWordsToCandidates`
  // ne retient qu'UNE occurrence par candidat de toute façon (1ʳᵉ trouvée), donc fusionner ne crée
  // aucun risque de doublon, seulement une 2ᵉ chance de matcher ce qu'une seule passe aurait raté.
  const { data } = await worker.recognize(file, {}, { blocks: true });
  await worker.setParameters({ tessedit_pageseg_mode: '11' });
  const { data: data2 } = await worker.recognize(file, {}, { blocks: true });
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const cx = canvas.getContext('2d', { willReadFrequently: true });
  cx.drawImage(bitmap, 0, 0);
  // 3ᵉ passe CIBLÉE sur la rangée Aura+Exilus, à l'échelle 2× (2026-09-02, re-signalé « l'aura ne
  // s'importe toujours pas », sur 2 captures DIFFÉRENTES cette fois — Uriel PUIS Dante, toutes deux
  // « Growing Power »/« Summoner's Wrath » manquantes) : un crop ISOLÉ de « Growing Power » (Dante)
  // se lit PARFAITEMENT à l'OCR (vérifié en direct), ce que les 2 passes pleine page perdaient
  // TOUTES LES DEUX (PSM 3 ET 11) — confirme que ni le PSM ni la tolérance de correspondance ne
  // peuvent rattraper ce cas précis, le texte n'atteint simplement JAMAIS le pool de mots à matcher.
  // La rangée Aura+Exilus (toujours la plus HAUTE du rack, juste sous les onglets CONFIG) est un
  // angle mort RÉCURRENT plutôt qu'aléatoire (2/2 captures Warframe testées) — probablement son
  // rendu plus compact/sa proximité avec le texte des onglets qui perturbe la segmentation pleine
  // page. Fix ciblé : recadre CETTE zone (mesurée sur les captures réelles disponibles, marge
  // généreuse des 2 côtés) à 2× l'échelle native (plus de pixels par lettre, sans le bruit du reste
  // de l'image) et relance une 3ᵉ reconnaissance dessus SEULEMENT — ses mots sont fusionnés au pool
  // comme les 2 autres passes (cf. biAnalyze), bbox retraduites en repère image PLEINE TAILLE.
  // Fractions mesurées au pixel sur une VRAIE capture (Dante, 3440×842) — crop (1500,130,750,320)
  // capture EXACTEMENT « Growing Power » + « Power Drift » sans rien d'autre, marge de sécurité
  // ajoutée des 2 côtés pour tolérer une résolution/un cadrage légèrement différents.
  const rx0 = Math.round(canvas.width * 0.40), rx1 = Math.round(canvas.width * 0.68);
  const ry0 = Math.round(canvas.height * 0.12), ry1 = Math.round(canvas.height * 0.56);
  const rw = rx1 - rx0, rh = ry1 - ry0;
  const auraCanvas = document.createElement('canvas');
  auraCanvas.width = rw * 2; auraCanvas.height = rh * 2;
  const auraCx = auraCanvas.getContext('2d');
  auraCx.imageSmoothingEnabled = true;
  auraCx.drawImage(canvas, rx0, ry0, rw, rh, 0, 0, rw * 2, rh * 2);
  const auraBlob = await new Promise((res) => auraCanvas.toBlob(res, 'image/png'));
  await worker.setParameters({ tessedit_pageseg_mode: '11' });
  const { data: data3raw } = await worker.recognize(auraBlob, {}, { blocks: true });
  // Retraduit CHAQUE bbox du repère recadré+2× vers le repère de l'image pleine taille (÷2 puis
  // + l'offset du crop) — sinon ces mots pointeraient vers un coin de l'image sans rapport une fois
  // fusionnés au pool des 2 autres passes.
  const untranslate = (b) => ({ x0: b.x0 / 2 + rx0, y0: b.y0 / 2 + ry0, x1: b.x1 / 2 + rx0, y1: b.y1 / 2 + ry0 });
  for (const b of data3raw.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    l.bbox = untranslate(l.bbox);
    for (const w of l.words || []) w.bbox = untranslate(w.bbox);
  }
  await worker.terminate();
  console.log('[build import] texte lu (PSM 3):\n' + data.text); // debug : si un mod manque, comparer au brut
  console.log('[build import] texte lu (PSM 11):\n' + data2.text);
  console.log('[build import] texte lu (aura/exilus 2×):\n' + data3raw.text);
  return { data, data2, data3: data3raw, cx };
}

async function runBuildImportScan(file) {
  // Garde défensive : le champ fichier/coller/glisser ne devrait être atteignable qu'après avoir
  // ouvert le panneau (openBuildImport pose biCtx), mais un déclenchement hors contexte (ex. un
  // input file manipulé directement, script externe) ne doit pas planter en lisant `.pools` de null.
  if (!biCtx) return;
  const status = $('.bi-scan-status', biModal);
  const btn = $('.bi-scan-btn', biModal);
  status.hidden = false; btn.disabled = true;
  try {
    const { data, data2, data3, cx } = await biRunOcr(file, (t) => { status.textContent = t; });
    biResult = await biAnalyze(data, data2, data3, cx, biCtx.pools);
    renderBuildImportReview();
    status.hidden = true;
    if (!biResult.mods.length && !biResult.arcanes.length && !biResult.helminth.length) toast('Nothing recognized — try a clearer/closer screenshot of the Upgrades screen.');
  } catch (e) {
    console.error('[build import] scan failed', e);
    status.hidden = true;
    toast('Scan failed — try again or fill the build manually.');
  } finally { btn.disabled = false; }
}

// Bouton page Items (2026-09-02, demandé « comme le site peut détecter le nom de l'item, le bouton
// devrait être sur la page parente ») : détecte l'ITEM depuis l'en-tête OCR (parseItemHeader) avant
// même de savoir quel objet ouvrir — contrairement au bouton dans l'éditeur de config (item déjà
// connu). N'invente rien côté correspondance : ne procède que sur une correspondance EXACTE (nom
// normalisé) et unique dans le catalogue, sinon renvoie l'utilisateur vers le flux manuel plutôt que
// de deviner/ouvrir le mauvais objet. Réutilise TOUT le pipeline existant (pools/commit/apply,
// .mods-import déjà entièrement câblé) via biPendingScan — l'OCR ne tourne qu'UNE fois.
async function startCatalogImport(file) {
  toast('Reading screenshot…');
  let data, data2, data3, cx;
  try {
    ({ data, data2, data3, cx } = await biRunOcr(file, () => {}));
  } catch (e) {
    console.error('[build import] catalog scan failed', e);
    toast('Scan failed — try again.');
    return;
  }
  const itemHeader = parseItemHeader(data.text);
  if (!itemHeader) { toast('Couldn’t read the item name from this screenshot — open its page and use Import there.'); return; }
  let matches;
  try { matches = (await api('/api/catalog?q=' + encodeURIComponent(itemHeader))).items || []; }
  catch { matches = []; }
  // `q=` est une recherche SOUPLE (réduit le volume) — la décision finale se prend sur une égalité
  // STRICTE de nom normalisé, jamais un « ça ressemble » qui ouvrirait potentiellement le mauvais
  // objet (ex. "Chroma" seul matcherait aussi bien Chroma que Chroma Prime).
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const exact = matches.filter((m) => norm(m.name) === norm(itemHeader));
  if (!exact.length) { toast(`Couldn't find "${itemHeader}" in the catalog — open its page and use Import there.`); return; }
  if (exact.length > 1) { toast(`Found several items named "${itemHeader}" — open the right one and use Import there.`); return; }
  const item = exact[0];
  await openItem(item.id);
  // openItem rend le modal en 2 temps (fetch puis DOM) sans événement "terminé" exposé — même délai
  // d'attente qu'ailleurs dans ce câblage (esprit `#addConfig`/`renderMpkPicker`).
  await new Promise((r) => setTimeout(r, 400));
  if (!$('#mOwned')?.checked) { toast(`You don't own ${item.name} — mark it owned first, then use Import from its page.`); return; }
  let cfgEl = $('.cfg', $('#modal'));
  if (!cfgEl) {
    // Aucune config existante : en crée une (même bouton que « + Add config ») avant de poursuivre
    // — sans config, il n'y a ni rack de mods ni bouton .mods-import à déclencher.
    const addBtn = $('#addConfig');
    if (!addBtn) { toast('Could not open a build for this item.'); return; }
    addBtn.click();
    await new Promise((r) => setTimeout(r, 600));
    cfgEl = $('.cfg', $('#modal'));
  }
  const importBtn = cfgEl && $('.mods-import', cfgEl);
  if (!importBtn) { toast('This item has no mod build to import into.'); return; }
  biPendingScan = { data, data2, data3, cx };
  importBtn.click();
}
{
  const fileInput = $('#catalogImportFile');
  $('#catalogImportBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) startCatalogImport(fileInput.files[0]); fileInput.value = ''; });
}

function biRowHTML(kind, i, imageName, name, extra) {
  return `<label class="bi-row" data-kind="${kind}" data-i="${i}">
    <input type="checkbox" checked>
    <span class="bi-ic${imageName ? '' : ' bi-ic-fb'}">${imageName ? `<img src="${IMG_BASE}${esc(imageName)}" alt="" loading="lazy">` : '?'}</span>
    <span class="bi-name">${esc(name)}</span>
    ${extra || ''}
  </label>`;
}
function renderBuildImportReview() {
  const r = biResult;
  const body = $('#biBody', biModal);
  const warn = r.itemHeader ? `<p class="bi-warn">Screenshot looks like <b>${esc(r.itemHeader)}</b> — make sure that's the build you have open.</p>` : '';
  // Avertit si le scan a trouvé MOINS de mods/arcanes que de slots généraux sur ce gabarit — jamais
  // bloquant (un build réel peut légitimement avoir des slots vides) mais évite d'avoir à COMPTER
  // soi-même les tuiles du screenshot à chaque scan pour repérer un import incomplet (demandé
  // « faire en sorte de ne pas devoir envoyer un screenshot de chaque item pour ne pas avoir de
  // problème » — l'app doit signaler elle-même un scan probablement incomplet, pas l'utilisateur).
  const shortMods = r.expectedGeneralSlots && r.mods.length < r.expectedGeneralSlots;
  const shortArcs = r.expectedArcSlots && r.arcanes.length < r.expectedArcSlots;
  const shortWarn = (shortMods || shortArcs) ? `<p class="bi-warn">Only ${r.mods.length}/${r.expectedGeneralSlots} mod slot${r.expectedGeneralSlots === 1 ? '' : 's'}${shortArcs ? ` and ${r.arcanes.length}/${r.expectedArcSlots} arcane slot${r.expectedArcSlots === 1 ? '' : 's'}` : ''} matched — some text may have been unreadable on this screenshot. Check the rack against your screenshot after applying.</p>` : '';
  // Recherche manuelle pour COMPLÉTER les emplacements manquants (2026-09-02, demandé) : réutilise
  // openModPicker (même modal que le rack manuel) sur les pools DÉJÀ chargés en mémoire (biCtx.pools,
  // récupérés pour le scan lui-même) — zéro requête réseau en plus. Toujours visible (pas seulement
  // quand la section est vide) : un scan à moitié détecté a aussi besoin de compléter le reste.
  // Chip « Conditional » (demandé « prévoir les mods/arcanes qui ont un prérequis pour fonctionner
  // (ex. minimum d'armure) et m'indiquer lesquels tu as trouvé ») : réutilise `modHasConditionals`
  // (buildstats.mjs), déjà établi/testé pour la même notion exactement côté readout de stats — un
  // bonus qui ne s'active que sous une condition/un seuil, jamais garanti actif. Calculé une fois
  // dans biAnalyze (cf. `conditional` sur chaque entrée), affiché ici seulement.
  const condBadge = (c) => c ? '<span class="bi-cond" data-tip="This effect has a condition/threshold to trigger — check its full text before relying on it">⚠ Conditional</span>' : '';
  const modSec = `<section class="bi-sec"><h3>Mods (${r.mods.length})</h3>${
    r.mods.length ? r.mods.map((m, i) => biRowHTML('mod', i, m.candidate.image_name, m.candidate.name,
      `<span class="bi-rank">rank <input type="number" class="bi-rank-in" min="0" max="${m.maxRank}" value="${m.rank}"> / ${m.maxRank}</span>${condBadge(m.conditional)}`)).join('')
      : '<p class="hint">No mod matched — equip manually.</p>'}<button type="button" class="bi-add" data-kind="mod">+ Search a mod to add</button></section>`;
  const arcSec = pools_hasArcanes(r) ? `<section class="bi-sec"><h3>Arcanes (${r.arcanes.length})</h3>${
    r.arcanes.length ? r.arcanes.map((a, i) => biRowHTML('arcane', i, a.candidate.image_name, a.candidate.name,
      `<span class="bi-rank">rank <input type="number" class="bi-rank-in" min="0" max="${a.maxRank}" value="${a.rank}"> / ${a.maxRank}</span>${condBadge(a.conditional)}`)).join('')
      : '<p class="hint">No arcane matched.</p>'}<button type="button" class="bi-add" data-kind="arcane">+ Search an arcane to add</button></section>` : '';
  const helmSec = r.helminth.length ? `<section class="bi-sec"><h3>Helminth</h3>${
    r.helminth.map((h, i) => biRowHTML('helm', i, h.ability.image_name, h.ability.ability, `<span class="hint">→ ability slot ${h.idx + 1}</span>`)).join('')}</section>` : '';
  body.innerHTML = warn + shortWarn + '<div class="bi-review">' + modSec + arcSec + helmSec + '</div>';
  $('.bi-foot', biModal).hidden = false;
  const applyBtn = $('.bi-apply', biModal);
  applyBtn.disabled = !(r.mods.length || r.arcanes.length || r.helminth.length);
}
// Placeholder de garde : n'affiche la section Arcanes que si le build ouvert en accepte (le pool
// peut être vide sur un objet sans slot d'arcane, ex. MOA) — évite une section "0/0" trompeuse.
function pools_hasArcanes(r) { return biCtx?.pools?.arcanes?.length > 0 || r.arcanes.length > 0; }

function biCollectSelection() {
  const r = biResult;
  const sel = { mods: [], arcanes: [], helminth: [] };
  $$('.bi-row', biModal).forEach((row) => {
    if (!row.querySelector('input[type=checkbox]').checked) return;
    const kind = row.dataset.kind, i = +row.dataset.i;
    if (kind === 'mod') { const rankIn = row.querySelector('.bi-rank-in'); sel.mods.push({ candidate: r.mods[i].candidate, rank: rankIn ? Math.max(0, Math.min(r.mods[i].maxRank, +rankIn.value || 0)) : r.mods[i].rank }); }
    else if (kind === 'arcane') { const rankIn = row.querySelector('.bi-rank-in'); sel.arcanes.push({ candidate: r.arcanes[i].candidate, rank: rankIn ? Math.max(0, Math.min(r.arcanes[i].maxRank, +rankIn.value || 0)) : r.arcanes[i].rank }); }
    else if (kind === 'helm') sel.helminth.push(r.helminth[i]);
  });
  return sel;
}

$('#biClose').addEventListener('click', closeBuildImport);
biModal.addEventListener('click', (e) => {
  if (e.target === biModal || e.target.dataset.act === 'close') { closeBuildImport(); return; }
  // « + Search a mod/arcane to add » : ouvre le MÊME picker que le rack manuel (mpkModal, z-index
  // 62 > #biModal 63… non, l'inverse : mpkModal doit passer AU-DESSUS de #biModal pour rester
  // cliquable — cf. règle CSS dédiée plus bas) sur les pools déjà en mémoire pour ce scan. La
  // sélection est ajoutée à `biResult` (dédupliquée par id — pas de 2ᵉ exemplaire du même mod/
  // arcane) puis la revue est ré-affichée pour montrer la nouvelle ligne, cochée, au rang max.
  const addBtn = e.target.closest('.bi-add');
  if (addBtn && biCtx && biResult) {
    const kind = addBtn.dataset.kind;
    const pool = kind === 'mod' ? biCtx.pools.mods : biCtx.pools.arcanes;
    const list = kind === 'mod' ? biResult.mods : biResult.arcanes;
    openModPicker(kind, 's1', null, pool, (sel) => {
      if (!sel) return;
      if (list.some((x) => x.candidate.id === sel.option.id)) { toast('Already in the list'); return; }
      const maxRank = kind === 'mod' ? (sel.option.fusion_limit || 5) : (sel.option.max_rank || 5);
      const conditional = biIsConditional(kind === 'mod' ? modEffectText(sel.option, maxRank) : sel.option.description);
      list.push({ candidate: sel.option, rank: maxRank, maxRank, conditional });
      renderBuildImportReview();
    }, null, null, { label: kind === 'mod' ? 'Add mod' : 'Add arcane' });
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !biModal.hidden) closeBuildImport(); });
$('.bi-apply', biModal).addEventListener('click', () => {
  if (!biCtx || !biResult) return;
  const sel = biCollectSelection();
  biCtx.commit(sel);
  closeBuildImport();
  toast('Screenshot applied — review the build before saving further changes.');
});
{
  const fileInput = $('.bi-scan-file', biModal);
  $('.bi-scan-btn', biModal).addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) runBuildImportScan(fileInput.files[0]); fileInput.value = ''; });
  document.addEventListener('paste', (e) => {
    if (biModal.hidden) return;
    const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
    if (!item) return;
    const file = item.getAsFile();
    if (file) { e.preventDefault(); runBuildImportScan(file); }
  });
  const scan = $('.bi-scan', biModal);
  scan.addEventListener('dragover', (e) => { e.preventDefault(); scan.classList.add('drag'); });
  scan.addEventListener('dragleave', () => scan.classList.remove('drag'));
  scan.addEventListener('drop', (e) => {
    e.preventDefault(); scan.classList.remove('drag');
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) runBuildImportScan(file);
  });
}

function configCard(c) {
  const el = document.createElement('div');
  el.className = 'cfg';
  // Slots d'arcane autorisés pour CET objet (1 arme, 2 Warframe/Amp, 0 Necramech/Archwing/
  // Sentinelle/Compagnon/MOA) — pilote à la fois le repli d'un build tout neuf ET la visibilité
  // du champ Arcanes (masqué si l'objet n'en prend aucun, ex. MOA).
  const arcSlotKeys = state.openModularKind ? modularArcaneSlotsFor(state.openModularKind) : arcaneSlotsFor(state.openItemCategory, state.openItemType, state.openItemName);
  // Frame à double forme (hold-swap, ex. Sirius & Orion) : noms de forme dérivés du nom de
  // l'item (« Sirius & Orion » -> ["Sirius","Orion"]) — pas de colonne dédiée, le nom porte déjà
  // les 2 formes pour toute Warframe de ce genre.
  const formNames = state.openItemName ? state.openItemName.split(' & ') : ['A', 'B'];
  // Focus School (Tektolyst Artifact, base_stats NULL) : jamais de base_stats catalogue (aucune
  // source dmg/crit/status pour ces armes-là) mais un VRAI panneau de stats Opérateur/Amp existe
  // (focusStatsPanelHTML, déjà câblé dans le récap Loadouts, cf. tektolyst-stats.mjs) — étendu ici
  // (2026-09-06, demandé « ajouter les stats de l'opérateur… sur les pages configs d'armes de
  // focus ») pour que la fiche de build de l'arme elle-même l'affiche aussi, pas seulement le
  // récap d'un loadout qui la contient.
  const isFocus = !state.openModularKind && state.openItemCategory === 'Focus';
  el.innerHTML = `
    <div class="cfg-top">
      <input type="text" class="cname" value="${esc(c.name)}" placeholder="Nom de la config">
      <select class="cstatus build-status ${c.status === 'done' ? 'done' : c.status === 'to_build' ? 'tbuild' : 'wip'}" data-tip="Build status">
        <option value="to_build" ${c.status === 'to_build' ? 'selected' : ''}>To Build</option>
        <option value="in_progress" ${c.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
        <option value="done" ${c.status === 'done' ? 'selected' : ''}>Done</option>
      </select>
      <span class="cfg-status ${c.up_to_date ? 'ok' : 'out'}">${c.up_to_date ? '● up to date' : '○ needs update'}</span>
      ${c.is_auto_import ? `<span class="chip-auto" data-tip="Created automatically from your imported inventory file"><img src="/icons/auto-import.svg" alt=""> Auto imported</span><button class="chip-auto-confirm" data-tip="I've reviewed this build — remove this badge" aria-label="Mark as reviewed">✓</button>` : ''}
      ${c.import_missing ? `<span class="chip-auto is-missing" data-tip="This build had no equipped mod/arcane at its usual slot in the last scanned inventory file — it may have been deleted in-game, or the file was incomplete">⚠ Not found in last scan</span><button class="chip-missing-confirm" data-tip="I've checked — keep this build on the site anyway" aria-label="Dismiss">✓</button>` : ''}
      <button class="cfg-fav${c.is_favorite ? ' on' : ''}" data-tip="Pin to Home" aria-pressed="${c.is_favorite ? 'true' : 'false'}" aria-label="Pin this build to Home">${c.is_favorite ? '★' : '☆'}</button>
      <button class="btn danger ghost del" data-tip="Delete" aria-label="Delete this build">✕</button>
    </div>
    <div class="cfg-grid">
      <div class="field"><span>Build version</span><select class="cver">${versionOptions(c.build_version)}</select></div>
      <div class="field"><span>Template link</span><input class="ctpl" type="url" value="${esc(c.template_url || '')}" placeholder="https://overframe.gg/build/…"></div>
      <div class="field full"><span>Utility / role</span><input type="text" class="cnotes" value="${esc(c.notes || '')}" placeholder="e.g.: Steel Path, armor strip, farm…"></div>
      <div class="field full bgap-field">
        <span>Build gaps</span>
        <div class="bgap-pick">${BUILD_TAGS.filter((t) => buildTagVisible(t.key, c, arcSlotKeys)).map((t) => `
          <button type="button" class="bgap ${t.sev}${(c.tags || []).includes(t.key) ? ' on' : ''}" data-tag="${t.key}" aria-pressed="${(c.tags || []).includes(t.key) ? 'true' : 'false'}">
            <span class="bgap-ic" aria-hidden="true"></span>${esc(t.label)}
          </button>`).join('')}</div>
      </div>
      ${state.openItemIncarnon ? `<div class="field full inc-field">
        <span>Incarnon evolutions</span>
        ${incPerkPath(state.openItemIncarnon, c.incarnon_perks)}
      </div>` : ''}
      ${(state.openItemSlot === 'Warframe' && state.openItemAbilities.length) ? `<div class="field full helm-field">
        <span>Helminth</span>
        <p class="hint">Click an ability to replace it with one you own.</p>
        <div class="helm-abilities"></div>
      </div>` : ''}
      ${state.openModularKind !== 'amp' ? `<div class="field full mods-field">
        <div class="mods-field-head">
          <span>Mods</span>
          <div class="mods-field-actions">
            <button type="button" class="mods-import" data-tip="Import mods/arcanes/config name from a screenshot of the game's Upgrades screen" aria-label="Import from screenshot"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/><path d="M8 5l1.2-2h5.6L16 5"/></svg> Import screenshot</button>
            <button type="button" class="mods-cheat" id="statusCodexOpen" data-tip="Status effects & faction weakness cheat sheet" aria-label="Open status effects cheat sheet"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="9" y1="7" x2="15" y2="7"/><line x1="9" y1="11" x2="15" y2="11"/></svg> Cheat sheet</button>
            <button type="button" class="mods-reset" data-tip="Reset build: clear all mods and polarities back to default">↺ Reset build</button>
          </div>
        </div>
        <div class="mods-flex${state.openItemSlot === 'Warframe' ? ' mf-frame' : ''}">
          ${(state.openItemBaseStats || isFocus) ? `<aside class="bstat-wrap" aria-label="${isFocus ? 'Operator stats' : 'Build stats'}"></aside>` : ''}
          <div class="mrack-wrap"></div>
        </div>
        ${arcSlotKeys.length ? `<div class="arack-row">
          ${(state.openItemBaseStats || isFocus) ? '<div class="arack-spacer"></div>' : ''}
          <div class="arack-col"><div class="arack-head">Arcanes</div><div class="arack-wrap"></div></div>
        </div>` : ''}
      </div>` : ''}
      ${state.openModularKind === 'amp' ? `<div class="field full amp-stats-field">
        <!-- Amp : 0 slot de mod général (vérifié wiki, jamais de rack ici) MAIS un base_stats
             RÉEL depuis 2026-09-06 (Prism+Scaffold+Brace, cf. ampBaseStats/modular-combat.mjs) —
             panneau de stats affiché SEUL (pas de mrack-wrap, rien à rack). Arcanes CENTRÉES sur
             TOUTE la largeur (2026-09-06, signalé « centre les slots d'arcane ») : le patron
             arack-row/arack-spacer (repris une 1ʳᵉ fois par erreur) suppose un bstat-wrap fixe à
             300px collé à un rack voisin (mods-flex) — ici bstat-wrap est SEUL, sans rack, il
             s'étire donc sur toute la largeur du champ ; réserver un spacer de 300px décalait
             la colonne Arcanes vers la droite au lieu de la centrer. Bloc dédié, sans spacer. -->
        ${state.openItemBaseStats ? '<aside class="bstat-wrap" aria-label="Build stats"></aside>' : ''}
        ${arcSlotKeys.length ? `<div class="arack-col"><div class="arack-head">Arcanes</div><div class="arack-wrap"></div></div>` : ''}
      </div>` : ''}
      ${state.openItemSlot === 'Warframe' ? `<div class="field full shard-field">
        <div class="arack-row">
          ${state.openItemBaseStats ? '<div class="arack-spacer"></div>' : ''}
          <div class="arack-col shard-col">
            ${shardRailHTML(c.archon_shards || [])}
            ${shardPickerHTML()}
          </div>
        </div>
      </div>` : ''}
    </div>
    <div class="cfg-foot">
      <div class="cfg-share" data-shared="${c.share_token ? '1' : '0'}">
        <div class="cfg-share-top">
          ${c.template_url ? `<a class="btn ghost linkout" href="${esc(c.template_url)}" target="_blank" rel="noopener">↗ open template</a>` : ''}
          <button type="button" class="btn ghost cfg-share-btn">⇆ Share build</button>
        </div>
        <div class="cfg-share-bar" ${c.share_token ? '' : 'hidden'}>
          <input class="cfg-share-url" type="text" readonly value="${c.share_token ? esc(shareUrl(c.share_token)) : ''}" aria-label="Shareable build link">
          <button type="button" class="btn cfg-share-copy">Copy link</button>
          <button type="button" class="btn danger ghost cfg-share-revoke">Revoke</button>
        </div>
        <p class="cfg-share-note" ${c.share_token ? '' : 'hidden'}>Anyone with this link can view this build, read-only — no login needed.</p>
      </div>
    </div>`;

  // Tags de complétude actuellement actifs (boutons .bgap.on), dans l'ordre du catalogue.
  const collectTags = () => $$('.bgap-pick .bgap.on', el).map((b) => b.dataset.tag);

  // Lit l'état courant des 5 socles (null = vide). null si l'objet n'est pas une Warframe.
  const collectShards = () => $('.shard-rail', el)
    ? $$('.shard-socket', el).map((b) => b.dataset.color
        ? { c: b.dataset.color, t: b.dataset.tau === '1' ? 1 : 0, ...(b.dataset.bonus ? { b: b.dataset.bonus } : {}) }
        : null)
    : null;

  // Perks Incarnon choisis : {EVOn: perk} d'après les chips allumés. {} si arme non Incarnon.
  const collectPerks = () => {
    const o = {};
    $$('.inc-path .inc-perk.on', el).forEach((b) => { o[b.dataset.tier] = b.dataset.perk; });
    return o;
  };

  // Build creator : rack de mods/arcanes en mémoire (esprit modDraft.parts pour les modulaires),
  // muté par le picker plein-écran puis persisté au save() suivant. Aura seulement pour une Warframe.
  const showAura = state.openItemSlot === 'Warframe';
  // Modulaires (kitgun/zaw/moa/amp) : pas de `category` d'arsenal → disposition standard
  // (modSlotsFor(null)), esprit arcaneSlotsFor/modularArcaneSlotsFor juste au-dessus.
  const modCategory = state.openModularKind ? modularSlotCategory(state.openModularKind) : state.openItemCategory;
  const modType = state.openModularKind ? null : state.openItemType;
  const modItemName = state.openModularKind ? null : state.openItemName;
  // Stance : Melee (armes) ET zaw (mêlée modulaire) seulement — jamais kitgun/moa/amp.
  const showStance = modCategory === 'Melee' || state.openModularKind === 'zaw';
  // Beast Claws (arme innée des compagnons Beast) : catalyseur Orokin intégré d'origine (wiki
  // U37, « Each weapon includes a built-in Orokin Catalyst ») → réacteur TOUJOURS actif, pas de
  // toggle (contrairement à tout le reste où c'est un choix du joueur, cf. reactorA/B + renderRacks).
  const isBeastClaws = modCategory === 'Pet' && modType === 'BeastClaws';
  // Frame à double forme (Sirius & Orion) : forme active POUR CE BUILD (choix joueur, persisté),
  // pilote la polarité Aura native, quelle rangée d'aptitudes (Helminth) est affichée, ET quel
  // build (mods/arcanes/réacteur) est affiché — demande utilisateur : « un build par forme », pas
  // un seul build partagé entre les 2. `modSlotsA`/`arcSlotsA`/`reactorA` = forme principale,
  // `[...]B` = jumelle ; `modSlots`/`arcSlots`/`reactor` (lus PARTOUT ailleurs dans configCard, y
  // compris par mutation en place `modSlots[idx]=…`) sont réassignés vers A ou B au toggle — les
  // mutations continuent de marcher sans changement puisqu'elles touchent la même référence.
  let altForm = !!c.alt_form;
  // Repli natif (nativePolarityFor) réservé à une config JAMAIS SAUVÉE (aucun `loadout.slots` du
  // tout, brand new) — hint légitime de ce qui est gratuit sur un build vierge. Une config RÉELLE
  // (loadout.slots existe — sauvée ou importée) garde `polarity` TEL QUEL, null inclus : appliquer
  // le repli natif par-dessus une valeur DÉJÀ résolue par le serveur produisait un affichage FAUX
  // dès que la native devinée (par position dans `item.polarities[]`, jamais garantie alignée au
  // VRAI numéro de slot — ni `aura_polarity`/`exilus_polarity` d'ailleurs) ne correspond pas à la
  // réalité du jeu (2026-09-05, signalé sur 2 comptes réels — Equinox Prime/Hildryn Prime,
  // plusieurs slots confirmés VIERGES en jeu — icône blanche — mais coloriés par ce repli sur le
  // site, alors que la donnée stockée en base était déjà correctement `null`).
  // `rawPolarity` = polarité EXPLICITEMENT posée (Forma), jamais le repli — formaHTML compte les
  // Forma là-dessus, pas sur `polarity` (qui peut porter le hint natif pour un slot vierge neuf).
  // `costPolarity` (2026-09-07) : repli Penjaga NATIF d'un compagnon-créature réel — DIFFÉRENT du
  // repli `nativePolarityFor` ci-dessous (celui-là réservé aux configs jamais sauvées, cf.
  // commentaire au-dessus) : ici la config est RÉELLE (`loadout.slots` existe), `polarity` reste
  // donc INTACT (jamais réécrit, même leçon Equinox/Hildryn), seul `costPolarity` porte le repli —
  // consommé par computeCapacity/modTileCost/modTileHTML (coût affiché + icône), jamais par
  // `rawPolarity` (Forma-checklist, qui doit rester basée sur ce qui est VRAIMENT posé).
  const buildModSlots = (loadout, isAlt) => (loadout?.slots
    ? loadout.slots.map((s) => ({ ...s, rawPolarity: s.polarity || null, costPolarity: companionCreaturePenjagaCost(modCategory, modType, s.polarity, s.mod ? s.mod.polarity : null) }))
    : modSlotsFor(modCategory, modType, modItemName).map((slot) => ({ slot, rawPolarity: null, polarity: nativePolarityFor(slot, isAlt), mod: null, rank: 0 })));
  let modSlotsA = buildModSlots(c.mod_loadout, false);
  let modSlotsB = buildModSlots(c.alt_mod_loadout, true);
  let modSlots = altForm ? modSlotsB : modSlotsA;
  const buildArcSlots = (loadout) => (loadout || arcSlotKeys.map((slot) => ({ slot, arcane: null, rank: 0 }))).map((s) => ({ ...s }));
  let arcSlotsA = buildArcSlots(c.arcane_loadout);
  let arcSlotsB = buildArcSlots(c.alt_arcane_loadout);
  let arcSlots = altForm ? arcSlotsB : arcSlotsA;
  // Réacteur Orokin PAR BUILD (ex-pref globale) : état de la config, persisté au save, affiché
  // read-only côté vue publique. Défaut ON (nouvelle config = c.reactor undefined → 1).
  let reactorA = isBeastClaws ? 1 : (c.reactor === 0 ? 0 : 1);
  let reactorB = isBeastClaws ? 1 : (c.alt_reactor === 0 ? 0 : 1);
  let reactor = altForm ? reactorB : reactorA;

  // Aptitudes natives de la forme actuellement affichée (principale, ou jumelle si altForm) —
  // même index 0..3 dans les 2 formes (le hold-swap relie ability[i] d'une forme à ability[i] de
  // l'autre, y compris l'ultime partagé) : le slot Helminth remplacé reste valide au toggle.
  const currentAbilities = () => (altForm && state.openItemAltAbilities.length) ? state.openItemAltAbilities : state.openItemAbilities;

  // Helminth : état en mémoire (esprit modSlots/arcSlots) — remplace le vieux menu déroulant.
  // `slot` = index (0..3) dans state.openItemAbilities de l'aptitude native REMPLACÉE (choisie
  // par le joueur, pas fixe par frame — cf. docs/build-creator.md). `image`/`desc` = ceux de
  // l'aptitude Helminth choisie (résolus serveur, cf. helmAbilOf), affichés à la place du natif.
  // Frame à double forme (Sirius & Orion) : chaque forme a ses PROPRES aptitudes donc son PROPRE
  // choix Helminth — 2 états séparés (`helmStore[0]`=principale, `[1]`=jumelle), jamais partagés.
  // `curHelm()`/`setCurHelm()` lisent/écrivent celui de la forme ACTIVE (altForm) ; `save()` envoie
  // les 2 (l'inactif ne doit pas être perdu au prochain save).
  const helmStore = [
    { has: !!c.has_helminth, id: c.helminth_id, ability: c.helminth_ability, slot: (c.helminth_slot ?? null), image: c.helminth_image, desc: c.helminth_desc },
    { has: !!c.alt_has_helminth, id: c.alt_helminth_id, ability: c.alt_helminth_ability, slot: (c.alt_helminth_slot ?? null), image: c.alt_helminth_image, desc: c.alt_helminth_desc },
  ];
  const curHelm = () => helmStore[altForm ? 1 : 0];
  const setCurHelm = (v) => { helmStore[altForm ? 1 : 0] = v; };
  const renderHelmRow = () => {
    const wrap = $('.helm-abilities', el);
    if (!wrap) return;
    const helm = curHelm();
    wrap.innerHTML = currentAbilities().map((a, idx) => {
      const replaced = helm.has && helm.slot === idx;
      const img = replaced ? helm.image : a.imageName;
      const name = replaced ? helm.ability : a.name;
      const desc = replaced ? helm.desc : a.description;
      return `<button type="button" class="helm-tile${replaced ? ' replaced' : ''}" data-idx="${idx}"${desc ? ` data-tip="${esc(desc)}"` : ''}>
        <span class="helm-plate">${img ? `<img src="${IMG_BASE}${esc(img)}" alt="" loading="lazy">` : ''}${replaced ? '<span class="helm-badge" aria-hidden="true">⬡</span>' : ''}</span>
        <span class="helm-name">${esc(name || a.name)}</span>
      </button>`;
    }).join('');
    $$('.helm-tile', wrap).forEach((b) => b.addEventListener('click', () => {
      const idx = +b.dataset.idx;
      const h = curHelm();
      const current = h.has && h.slot === idx ? { id: h.id, ability: h.ability } : null;
      openHelmPicker(idx, current, (sel) => {
        setCurHelm(sel
          ? { has: true, id: sel.id || null, ability: sel.ability, slot: idx, image: sel.image_name || null, desc: sel.description || null }
          : { has: false, id: null, ability: null, slot: null, image: null, desc: null });
        renderHelmRow();
        renderRacks(); // le statut infligé par un pouvoir subsumé apparaît dans le readout
        save(false);
      });
    }));
  };

  // Slot source du drag en cours — hors de wireRackClicks : renderRacks() recâble tout à chaque
  // rendu, l'état du geste ne doit pas mourir avec le closure précédent.
  let dragFrom = null;

  // Rivens compatibles de l'arme/pièce ouverte (2026-08-31, demandé « taper riven dans le picker
  // et voir mon riven de dispo », étendu le même jour aux Kitgun/Zaw) — 1 seul fetch pour toute la
  // session d'édition (chaque slot général en a besoin, cf. openModSlotPicker), pas un par slot
  // ouvert. `key` = item_id (arme catalogue) OU modular_part_id de la Chamber/Strike (Kitgun/Zaw).
  let rivenPickCache = null;
  async function rivenOptionsForItem() {
    // Kitgun (Chamber) / Zaw (Strike) : le riven est lié à la PIÈCE, pas à l'assemblage entier
    // (2026-08-31, demandé « le riven s'adapte à la chamber/strike ») — n'importe lequel des
    // kitguns/zaws de l'utilisateur utilisant CETTE MÊME pièce peut l'équiper. amp/moa/hound n'ont
    // pas de riven ; pièce primary pas encore assemblée (brouillon) → rien à proposer.
    const isModularRivenKind = state.openModularKind === 'kitgun' || state.openModularKind === 'zaw';
    if (state.openModularKind && !isModularRivenKind) return [];
    const matchKey = isModularRivenKind ? state.openModularPrimaryPartId : state.openItemId;
    if (!matchKey) return [];
    if (rivenPickCache && rivenPickCache.key === matchKey) return rivenPickCache.list;
    let list = [];
    try {
      // Filtrage EN SERVEUR (2026-09-08, familles de riven partagées ex. Hek/Vaykor Hek/Kuva Hek) :
      // `GET /api/rivens?item=`/`?modular_part=` renvoie déjà les rivens équipables sur CET
      // objet — match direct OU même famille (familyKeyForItemId, routes/rivens.mjs), une
      // résolution que le front n'a pas les moyens de refaire lui-même (nécessite l'unique_name
      // de l'item, jamais exposé côté state). `r.grade` n'est PAS un critère d'inclusion (piège
      // déjà corrigé) : un type UNGRADED (sentinelle) a `grade:null` par conception.
      const q = isModularRivenKind ? `modular_part=${matchKey}` : `item=${matchKey}`;
      const { items } = await api(`/api/rivens?${q}`);
      list = items.map((r) => {
        const dispStats = rivenDisplayStats(r);
        return {
          id: r.id, isRiven: true, name: r.riven_name || r.weapon_name, image_name: r.image_name,
          rarity: 'Legendary', compat: r.weapon_name, polarity: r.polarity, rank: r.rank,
          max_stats: rivenModText(dispStats, r.riven_type), fusion_limit: RIVEN_MAX_RANK, base_drain: 6,
          rivenStats: dispStats, rivenType: r.riven_type,
        };
      });
    } catch { list = []; }
    rivenPickCache = { key: matchKey, list };
    return list;
  }

  const wireRackClicks = () => {
    // "Faire le tour" du build : après avoir posé un mod, ouvre directement le picker du PROCHAIN
    // slot vide (ordre visuel aura/stance/exilus puis s1..sN, cf. modRackHTML) pour ne pas avoir à
    // recliquer chaque tuile une par une — demandé explicitement. Part de `fromSlot` (le slot qu'on
    // vient de remplir), avance en boucle (wrap sur le début si on n'avait pas commencé au premier
    // slot) et s'arrête dès qu'on est revenu dessus (plus rien à remplir) ou qu'aucun slot vide ne
    // reste.
    const visibleSlotOrder = () => modSlots
      .filter((s) => (isAuraSlotKey(s.slot) ? showAura : s.slot === 'stance' ? showStance : true))
      .map((s) => s.slot);
    const nextEmptyModSlot = (fromSlot) => {
      const order = visibleSlotOrder();
      const start = order.indexOf(fromSlot);
      if (start < 0) return null;
      for (let i = 1; i <= order.length; i++) {
        const slot = order[(start + i) % order.length];
        if (slot === fromSlot) return null; // tour complet, retour au point de départ
        const s = modSlots.find((x) => x.slot === slot);
        if (s && !s.mod) return slot;
      }
      return null;
    };
    const openModSlotPicker = async (slot) => {
      const s = modSlots.find((x) => x.slot === slot);
      // aura2 (2ᵉ Aura de Jade) demande le MÊME pool que aura côté API — n'importe quel mod
      // d'Aura convient aux deux emplacements, cf. isAuraSlotKey/DOUBLE_AURA_NAMES.
      const slotQS = isAuraSlotKey(slot) ? '&slot=aura' : slot === 'stance' ? '&slot=stance' : slot === 'exilus' ? '&slot=exilus' : slot === 'posture' ? '&slot=posture' : '';
      // `&modular_id=` (Kitgun seul, cf. server) : résout le Grip ACTUELLEMENT assemblé pour cibler
      // le bon pool Rifle/Pistol (« ajouter un emplacement d'arme principale/secondaire ») — omis
      // sur un brouillon jamais sauvé (`state.openModularId` falsy), repli serveur sur 'secondary'.
      const modUrl = state.openModularKind
        ? `/api/mods?modular=${state.openModularKind}${slotQS}${state.openModularId ? `&modular_id=${state.openModularId}` : ''}`
        : `/api/mods?item=${state.openItemId}${slotQS}`;
      // Pièces du même set déjà équipées dans les AUTRES slots (le picker prévisualise le palier
      // atteint EN PLUS de celle qu'on est en train de choisir, cf. renderMpkPicker).
      const setCounts = new Map();
      for (const x of modSlots) {
        if (x.slot !== slot && x.mod && x.mod.set_uid) setCounts.set(x.mod.set_uid, (setCounts.get(x.mod.set_uid) || 0) + 1);
      }
      // Rivens compatibles (slots généraux SEULEMENT — un riven n'est ni Aura, ni Stance, ni
      // Exilus, ni Posture en jeu) : mélangés aux mods du picker, cherchables par « riven » (le nom
      // du riven inclut déjà le mot dans data-search, cf. renderMpkPicker) — exclut un riven déjà
      // posé dans un AUTRE slot de ce même build (un riven est un exemplaire unique, pas un mod du
      // catalogue réutilisable à l'infini).
      const isGeneralSlot = !isAuraSlotKey(slot) && slot !== 'stance' && slot !== 'exilus' && slot !== 'posture';
      const rivenElsewhere = new Set(modSlots.filter((x) => x.slot !== slot && x.mod && x.mod.isRiven).map((x) => x.mod.riven_id));
      const extraOptions = isGeneralSlot
        ? (await rivenOptionsForItem()).filter((r) => !rivenElsewhere.has(r.id))
        : [];
      openModPicker('mod', slot, s.mod ? s : null, modUrl,
        (sel) => {
          const idx = modSlots.findIndex((x) => x.slot === slot);
          // Retirer un mod ne retire PAS la polarité du slot : c'est de la Forma investie, pas
          // liée au mod qui l'occupe — elle doit survivre au clear (sinon on perd le rabais natif
          // affiché sur le slot vacant, cf. nativePolarityFor).
          // max_stats/compat/set_* copiés du picker : le readout de stats ET le peek de carte en
          // ont besoin AVANT le prochain reload (resolveModLoadout les renverra ensuite).
          modSlots[idx] = sel
            ? sel.option.isRiven
              // Riven : rang FIXE (celui du riven, éditable seulement depuis My Rivens — cf.
              // wireRackClicks/mtile-rank-btn), pas de set_*, `riven_id` distingue du catalogue.
              ? { slot, polarity: sel.polarity, rank: sel.option.rank, mod: { id: sel.option.id, isRiven: true, riven_id: sel.option.id, name: sel.option.name, image_name: sel.option.image_name, rarity: sel.option.rarity, polarity: sel.option.polarity, compat: sel.option.compat || '', type: null, max_stats: sel.option.max_stats || null, level_stats: null, fusion_limit: sel.option.fusion_limit || RIVEN_MAX_RANK, base_drain: sel.option.base_drain ?? 6, wiki_url: null, set_uid: null, set_name: null, set_count: null, set_bonus: null, rivenStats: sel.option.rivenStats, rivenType: sel.option.rivenType } }
              : { slot, polarity: sel.polarity, rank: sel.rank, mod: { id: sel.option.id, name: sel.option.name, image_name: sel.option.image_name, rarity: sel.option.rarity, polarity: sel.option.polarity, compat: sel.option.compat || '', type: sel.option.type || null, max_stats: sel.option.max_stats || null, level_stats: sel.option.level_stats || null, fusion_limit: sel.option.fusion_limit || 5, base_drain: sel.option.base_drain ?? 6, wiki_url: sel.option.wiki_url || null, set_uid: sel.option.set_uid || null, set_name: sel.option.set_name || null, set_count: sel.option.set_count || null, set_bonus: sel.option.set_bonus || null } }
            : { slot, polarity: s.polarity, mod: null, rank: 0 };
          renderRacks();
          save(false);
          // Uniquement après un ÉQUIPEMENT (pas un retrait) : enchaîne sur le prochain slot vide,
          // SANS fermer le picker (cf. renderMpkPicker — valeur de retour `true` = "je m'en occupe").
          if (sel) {
            const next = nextEmptyModSlot(slot);
            if (next) { openModSlotPicker(next); return true; }
          }
          return false;
        }, s.polarity, setCounts, { extraOptions });
    };
    // Retire le mod d'un slot en gardant sa polarité (Forma investie, cf. openModSlotPicker).
    const clearModSlot = (slot) => {
      const idx = modSlots.findIndex((x) => x.slot === slot);
      if (idx < 0 || !modSlots[idx].mod) return;
      modSlots[idx] = { slot, polarity: modSlots[idx].polarity, mod: null, rank: 0 };
      renderRacks();
      save(false);
    };
    // Un slot Aura n'accepte QUE des mods d'Aura (compat==='AURA'), un slot Stance QUE des mods
    // de Stance (mod.type==='Stance Mod' — jamais compat, cf. isStanceMod src/mod-compat.mjs), un
    // slot Posture (Beast Claws) QUE des mods de Posture (mod.type==='Posture Mod', même esprit),
    // et inversement pour les trois. Un riven équipé n'entre QUE dans un slot général, jamais
    // Exilus non plus (aucun des trois autres cas ne le filtrait avant — un riven n'est ni Aura
    // ni Stance ni Posture, donc `slotAccepts` l'aurait laissé passer en Exilus par glisser-déposer).
    const isAuraMod = (m) => m && (m.compat || '').toUpperCase() === 'AURA';
    const isStanceMod = (m) => m && (m.type || '').toUpperCase() === 'STANCE MOD';
    const isPostureMod = (m) => m && (m.type || '').toUpperCase() === 'POSTURE MOD';
    const slotAccepts = (slot, mod) => !mod || (isAuraSlotKey(slot) ? isAuraMod(mod) : slot === 'stance' ? isStanceMod(mod) : slot === 'posture' ? isPostureMod(mod) : slot === 'exilus' ? (!isAuraMod(mod) && !isStanceMod(mod) && !isPostureMod(mod) && !mod.isRiven) : !isAuraMod(mod) && !isStanceMod(mod) && !isPostureMod(mod));
    // Déplace/échange le mod (+rang) entre deux slots ; les polarités RESTENT en place (Forma du
    // slot, pas du mod — même règle que le clear).
    const swapModSlots = (from, to) => {
      if (from === to) return;
      const a = modSlots.find((x) => x.slot === from), b = modSlots.find((x) => x.slot === to);
      if (!a || !b || !a.mod) return;
      if (!slotAccepts(to, a.mod) || !slotAccepts(from, b.mod)) { toast('This mod does not fit that slot.'); return; }
      const am = a.mod, ar = a.rank;
      a.mod = b.mod; a.rank = b.rank;
      b.mod = am; b.rank = ar;
      renderRacks();
      save(false);
    };
    $$('.mtile', el).forEach((b) => {
      b.addEventListener('click', () => openModSlotPicker(b.dataset.slot));
      b.addEventListener('keydown', (e) => {
        if (e.target.closest('.mtile-pol-btn')) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault(); openModSlotPicker(b.dataset.slot);
      });
      // Clic droit sur une tuile pleine → retire le mod (garde la polarité).
      b.addEventListener('contextmenu', (e) => {
        if (!b.classList.contains('filled')) return;
        e.preventDefault();
        clearModSlot(b.dataset.slot);
      });
      // Drag&drop : réordonne/échange les mods entre slots. Seules les tuiles pleines partent
      // (draggable), toutes les tuiles (pleines OU vides) reçoivent.
      const clearDragCues = () => $$('.mtile.drag-over,.mtile.drag-bad,.mtile.dragging', el)
        .forEach((t) => t.classList.remove('drag-over', 'drag-bad', 'dragging'));
      b.addEventListener('dragstart', (e) => {
        if (!b.classList.contains('filled')) { e.preventDefault(); return; }
        // La tuile sous le curseur est en `.peeking` (sa plaque est à opacity:0, la carte
        // composite la recouvre). Chromium prend le snapshot du fantôme APRÈS ce handler :
        // sans retirer `.peeking` ici, il capture une plaque invisible — le mod ET sa case
        // disparaissent le temps du geste (piège vérifié). Idem `.dragging` (opacity:.4),
        // posé au frame suivant pour ne pas estomper le fantôme.
        b.classList.remove('peeking');
        hideCardPeek();
        dragFrom = b.dataset.slot;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', b.dataset.slot);
        const plate = $('.mtile-plate', b);
        if (plate) e.dataTransfer.setDragImage(plate, plate.offsetWidth / 2, plate.offsetHeight / 2);
        requestAnimationFrame(() => b.classList.add('dragging'));
      });
      b.addEventListener('dragend', () => { dragFrom = null; clearDragCues(); });
      // Cible refusée (Aura↔général, Stance↔général) : `dropEffect='none'` → curseur no-drop et
      // AUCUN événement drop, au lieu d'accepter puis rejeter par un toast.
      b.addEventListener('dragover', (e) => {
        if (!dragFrom || dragFrom === b.dataset.slot) return;
        e.preventDefault();
        const src = modSlots.find((x) => x.slot === dragFrom);
        const dst = modSlots.find((x) => x.slot === b.dataset.slot);
        const ok = src && dst && slotAccepts(b.dataset.slot, src.mod) && slotAccepts(dragFrom, dst.mod);
        e.dataTransfer.dropEffect = ok ? 'move' : 'none';
        b.classList.toggle('drag-over', ok);
        b.classList.toggle('drag-bad', !ok);
      });
      // `dragleave` part aussi quand le curseur passe sur un ENFANT de la tuile → on ne nettoie
      // que si on quitte vraiment la tuile.
      b.addEventListener('dragleave', (e) => {
        if (b.contains(e.relatedTarget)) return;
        b.classList.remove('drag-over', 'drag-bad');
      });
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = e.dataTransfer.getData('text/plain') || dragFrom;
        dragFrom = null;
        clearDragCues();
        if (from) swapModSlots(from, b.dataset.slot);
      });
    });
    // Bouton de polarité imbriqué : stoppe la bulle pour ne pas rouvrir le picker de mod, ouvre
    // le popover de polarité (ajouter/changer, indépendant du mod posé dans le slot).
    $$('.mtile-pol-btn', el).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.closest('.mtile')?.classList.remove('peeking');
      hideCardPeek();
      const slot = b.dataset.slot;
      const s = modSlots.find((x) => x.slot === slot);
      openPolarityPicker(b, s.polarity, (pol) => {
        const idx = modSlots.findIndex((x) => x.slot === slot);
        modSlots[idx] = { ...modSlots[idx], polarity: pol };
        renderRacks();
        save(false);
      }, slot);
    }));
    // Chip de rang (même barre que la polarité, même garde-fous : stopPropagation pour ne pas
    // rouvrir le picker de mod, peek écarté avant d'ancrer le popover). Changer le rang recalcule
    // coût/capacité (modDrain) ET readout de stats (modEffectText lit le palier du rang) via le
    // renderRacks() habituel — le serveur clampe déjà le rang à `fusion_limit` (cleanModLoadout).
    $$('.mtile-rank-btn', el).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.closest('.mtile')?.classList.remove('peeking');
      hideCardPeek();
      const slot = b.dataset.slot;
      const s = modSlots.find((x) => x.slot === slot);
      if (!s || !s.mod) return;
      // Le rang d'un riven équipé N'EST PAS éditable ici : c'est une propriété du riven lui-même
      // (user_riven.rank, qui pilote son GRADE — la valeur affichée de chaque stat en dépend),
      // pas un choix indépendant par slot comme pour un mod. Éditable depuis My Rivens seulement.
      if (s.mod.isRiven) { toast('Edit this riven’s rank from My Rivens.'); return; }
      openRankPicker(b, s.rank, s.mod.fusion_limit || 5, (rank) => {
        const idx = modSlots.findIndex((x) => x.slot === slot);
        modSlots[idx] = { ...modSlots[idx], rank };
        renderRacks();
        save(false);
      });
    }));
    // Checklist Forma : coche/décoche "posée en jeu" sur un slot déjà polarisé (pur suivi manuel,
    // ne touche ni la polarité ni le mod du slot — cf. formaHTML).
    $$('.mforma-chip', el).forEach((b) => b.addEventListener('click', () => {
      const idx = modSlots.findIndex((x) => x.slot === b.dataset.slot);
      if (idx < 0) return;
      modSlots[idx] = { ...modSlots[idx], placed: !modSlots[idx].placed };
      renderRacks();
      save(false);
    }));
    $$('.artile', el).forEach((b) => {
      // Clic droit sur un médaillon plein → retire l'arcane (même geste que le clic droit sur un mod).
      b.addEventListener('contextmenu', (e) => {
        if (!b.classList.contains('filled')) return;
        e.preventDefault();
        const idx = arcSlots.findIndex((x) => x.slot === b.dataset.slot);
        if (idx < 0) return;
        arcSlots[idx] = { slot: b.dataset.slot, arcane: null, rank: 0 };
        renderRacks();
        save(false);
      });
      b.addEventListener('click', () => {
      const slot = b.dataset.slot;
      const s = arcSlots.find((x) => x.slot === slot);
      openModPicker('arcane', slot, s.arcane ? s : null,
        state.openModularKind
          ? `/api/arcanes?modular=${state.openModularKind}&slot=${slot}${state.openModularId ? `&modular_id=${state.openModularId}` : ''}`
          : `/api/arcanes?item=${state.openItemId}&slot=${slot}`,
        (sel) => {
          const idx = arcSlots.findIndex((x) => x.slot === slot);
          arcSlots[idx] = sel
            ? { slot, rank: sel.rank, arcane: { id: sel.option.id, name: sel.option.name, image_name: sel.option.image_name, rarity: sel.option.rarity, max_rank: sel.option.max_rank || 5, description: sel.option.description || null } }
            : { slot, arcane: null, rank: 0 };
          renderRacks();
          save(false);
        });
      });
    });
    // Toggle forme active (frame à double forme, ex. Sirius & Orion) : rendu dans modRackHTML
    // (formToggleHTML) donc recréé à chaque renderRacks — re-câblé ici comme le reste du rack.
    // Bascule la polarité Aura native + la rangée d'aptitudes Helminth affichée. La polarité Aura
    // ne se remet PAS en jeu automatiquement : seul le repli par défaut (slot pas encore forma)
    // suit le nouveau natif — un slot déjà forma manuellement reste inchangé.
    $$('.form-pill', el).forEach((b) => b.addEventListener('click', () => {
      const next = b.dataset.form === '1';
      if (next === altForm) return;
      altForm = next;
      // Bascule vers le build (mods/arcanes/réacteur) de l'AUTRE forme — chacune a le sien
      // (modSlotsA/B, arcSlotsA/B, reactorA/B), déjà pré-rempli avec sa propre polarité Aura
      // native à la construction (buildModSlots) : plus besoin de resynchroniser quoi que ce soit.
      modSlots = altForm ? modSlotsB : modSlotsA;
      arcSlots = altForm ? arcSlotsB : arcSlotsA;
      reactor = altForm ? reactorB : reactorA;
      renderHelmRow();
      renderRacks();
      save(false);
    }));
  };
  // Aptitudes effectives de la frame pour le readout « Ability status effects » : la liste native
  // avec l'aptitude Helminth substituée à sa place (helm.slot) — c'est le statut réellement
  // disponible sur CE build (l'utilisateur veut voir le statut d'un pouvoir subsumé aussi).
  const effectiveAbilities = () => {
    if (state.openItemSlot !== 'Warframe') return null;
    const abils = currentAbilities() || [];
    if (!abils.length) return null;
    const helm = curHelm();
    return abils.map((a, idx) => (helm.has && helm.slot === idx && helm.ability)
      ? { name: helm.ability, description: helm.desc }
      : { name: a.name, description: a.description });
  };
  // Toggle forme active (Sirius & Orion…) : rendu directement au-dessus de la rangée Aura/Exilus
  // (mrack-special) dans le rack, PAS un field séparé — demandé par capture (juste au-dessus des
  // 2 tuiles, centré). Régénéré à chaque renderRacks (mwrap.innerHTML remplacé en entier), re-câblé
  // dans wireRackClicks (appelée juste après, même esprit que le reste du rack).
  const formToggleHTML = () => (state.openItemSlot === 'Warframe' && state.openItemAltAbilities.length) ? `
    <div class="form-toggle-row">
      <div class="seg form-toggle" role="group" aria-label="Active form">
        <button type="button" class="form-pill${altForm ? '' : ' on'}" data-form="0" aria-pressed="${altForm ? 'false' : 'true'}">${esc(formNames[0])}</button>
        <button type="button" class="form-pill${altForm ? ' on' : ''}" data-form="1" aria-pressed="${altForm ? 'true' : 'false'}">${esc(formNames[1])}</button>
      </div>
    </div>` : '';
  // Compense le décalage de `.arack-row`/`.shard-field` quand la hauteur de `.bstat-wrap` varie
  // (assignée plus bas, après la 1ʳᵉ passe de renderRacks — cf. bloc ResizeObserver). Appelée ICI
  // en SYNCHRONE à la fin de CHAQUE renderRacks (pas seulement via ResizeObserver, qui ne
  // retombe juste qu'APRÈS le paint suivant) : bug corrigé, signalé « la page jump/drop quand on
  // modifie un shard » — entre l'innerHTML de bwrap (hauteur qui change, section Archon Shards
  // apparaît/grandit/rétrécit) et le rattrapage async du ResizeObserver, un décalage sans
  // correction était peint au moins une frame → perçu comme un saut à chaque clic sur la palette.
  let syncArackGap = null;
  const renderRacks = () => {
    const mwrap = $('.mrack-wrap', el);
    const bwrap = $('.bstat-wrap', el);
    // Toggle Réacteur groupé avec le toggle Apply conditionals dans la colonne stats (bwrap), au
    // lieu du rack — sauf si aucune stat de base connue (pas de bwrap) : repli dans le rack.
    if (mwrap) { mwrap.innerHTML = modRackHTML(modSlots, computeCapacity(modSlots, modCategory, modItemName), showAura, showStance, false, !bwrap && !isBeastClaws, (slot) => nativePolarityFor(slot, altForm), reactor, formToggleHTML()); wireCapGauges(mwrap); }
    // Readout de stats EN DIRECT (esprit écran d'arsenal) : recalculé à chaque changement de mod.
    // Frame à double forme (Sirius & Orion) : stats de base de la forme ACTIVE (répartition vie/
    // bouclier/armure différente entre les 2, vérifié wiki) — repli sur la principale si la
    // jumelle n'a pas de stats propres (ne devrait pas arriver, mais pas de panneau vide).
    const curBaseStats = (altForm && state.openItemAltBaseStats) ? state.openItemAltBaseStats : state.openItemBaseStats;
    // Perks Incarnon choisis (chip .inc-perk.on) : pliés dans le 7ᵉ argument de buildStatsPanelHTML
    // (crossEff — aucun cross-slot loadout ici, pas de loadout dans ce contexte, mais le même
    // paramètre sert de véhicule) + `sources` alimente « Active conditionals ».
    const incarnon = state.openItemIncarnon ? incarnonEffFromChoice(state.openItemIncarnon, collectPerks()) : { eff: null, sources: [] };
    // Toggle Réacteur OMIS si 0 slot général (ex. Amp, cf. ampBaseStats) : un Orokin Reactor
    // double une capacité de mods qui n'existe pas pour cet objet — l'afficher quand même
    // suggérerait à tort une mécanique de jeu inexistante (vérifié : Amps 0 mod capacity, ne
    // reçoivent jamais de Catalyseur en jeu). Condition générique (`modSlots.length`), pas un
    // cas Amp codé en dur — vaut pour tout futur objet à stats connues mais sans rack.
    const reactorHTML = modSlots.length ? reactorToggleHTML(false, true, !!reactor, false) : '';
    // Focus School (Tektolyst Artifact) : panneau DÉDIÉ (bonus Opérateur/Amp des mods équipés,
    // esprit loRecapHTML plus haut) au lieu de buildStatsPanelHTML — base_stats catalogue toujours
    // NULL pour ces armes (aucune source dmg/crit/status), rien à modéliser en dégâts d'arme.
    if (bwrap) {
      bwrap.innerHTML = reactorHTML + (isFocus
        ? focusStatsPanelHTML(modSlots.map((s) => ({ ...s, effectText: s.mod ? modEffectText(s.mod, s.rank) : null })))
        : buildStatsPanelHTML(curBaseStats, modSlots, arcSlots, state.openModularKind ? null : state.openItemKuvaBonus, effectiveAbilities(), collectShardRows(el), incarnon.eff, shardStatEffects(collectShards()), collectRivenExtraRows(modSlots), incarnon.sources));
      wireBuildStats(bwrap); wireCapGauges(bwrap);
    }
    const awrap = $('.arack-wrap', el);
    if (awrap) awrap.innerHTML = arcRackHTML(arcSlots, false);
    // Réacteur PAR BUILD : clic → bascule l'état de CETTE config (pas localStorage global), re-rend
    // (jauge de capacité doublée/non) et persiste. `.reactor-build` non-statique = le toggle éditeur.
    $$('.reactor-build:not(.reactor-static)', el).forEach((b) => b.addEventListener('click', () => {
      reactor = reactor ? 0 : 1;
      if (altForm) reactorB = reactor; else reactorA = reactor; // par forme (esprit modSlotsA/B)
      renderRacks(); save(false);
    }));
    wireRackClicks();
    wireCardArt(el);
    syncArackGap?.();
    // « Missing Archon shards »/« Missing Tauforged shards » MUTUELLEMENT EXCLUSIFS à l'AFFICHAGE
    // (2026-09-06, demandé) : réévalués à CHAQUE renderRacks() (mods/arcanes/réacteur/shards —
    // wireShards appelle renderRacks comme onChange, cf. plus bas) plutôt qu'une seule fois au
    // chargement, pour suivre l'édition EN DIRECT des shards dans le picker sans devoir rouvrir
    // la fiche. `buildTagVisible` garde les deux VISIBLES DANS LE DOM (toute Warframe) — masqués
    // ici en CSS (`hidden`) selon l'état RÉEL des 5 socles, jamais retirés/reconstruits.
    if (state.openItemSlot === 'Warframe') {
      const shardBtn = $('.bgap-pick .bgap[data-tag="shard_missing"]', el);
      const tauBtn = $('.bgap-pick .bgap[data-tag="shard_tauforged_missing"]', el);
      if (shardBtn && tauBtn) {
        const allFive = (collectShards() || []).filter(Boolean).length === 5;
        shardBtn.hidden = allFive;
        tauBtn.hidden = !allFive;
      }
    }
  };
  // Corps API {slot:{id,rank,polarity?}} : slots vides omis (le serveur reste maître, esprit
  // collectShards/collectTags — un mod_id absent d'un slot vaut « retiré »), SAUF si une
  // polarité a été posée sur le slot vide (Forma simulée sans mod) → on l'envoie quand même
  // pour qu'elle survive au reload (cf. cleanModLoadout côté serveur).
  // `slots` paramétrable (pas juste `modSlots`/`arcSlots` courants) : le save() envoie les 2 formes
  // à la fois (esprit helmStore) — il faut pouvoir collecter modSlotsA/B et arcSlotsA/B séparément.
  const collectModLoadout = (slots = modSlots) => {
    const o = {};
    for (const s of slots) {
      // Riven équipé : `riven_id` (pas `id`/`rank` — le rang appartient au riven lui-même,
      // user_riven.rank, jamais dupliqué dans le slot, cf. cleanModLoadout côté serveur).
      if (s.mod && s.mod.isRiven) o[s.slot] = { riven_id: s.mod.riven_id, polarity: s.polarity || null, placed: !!s.placed };
      else if (s.mod) o[s.slot] = { id: s.mod.id, rank: s.rank, polarity: s.polarity || null, placed: !!s.placed };
      else if (s.polarity) o[s.slot] = { polarity: s.polarity, placed: !!s.placed };
    }
    return o;
  };
  const collectArcaneLoadout = (slots = arcSlots) => {
    const o = {};
    for (const s of slots) if (s.arcane) o[s.slot] = { id: s.arcane.id, rank: s.rank };
    return o;
  };
  renderRacks();
  renderHelmRow();
  // .arack-row suit .mods-flex en flux normal, qui se cale sur la hauteur du PLUS GRAND des deux
  // (stats vs rack). Si les stats sont plus hautes (armes — Projectile/Radial/crit/etc.), le rack
  // centré laisse un vide sous lui DANS la ligne flex ; .arack-row démarre après toute la ligne,
  // pas après le rack visuel → grand trou avant les arcanes (bug vérifié par capture, invisible
  // sur Warframe où le rack est la colonne la plus haute). Mesuré en direct (hauteur des stats
  // variable : toggle Apply conditionals, ajout/retrait de mod) plutôt que recalculé au clic.
  {
    const bwrap = $('.bstat-wrap', el), mwrap = $('.mrack-wrap', el), arow = $('.arack-row', el);
    if (bwrap && mwrap && arow) {
      // Rack ancré HAUT sur frame (.mf-frame, align-items:flex-start) → l'écart stats-rack est PLEIN
      // (rack en haut, stats descendent sous lui) ; centré ailleurs → écart / 2 (cf. .mods-flex CSS).
      const topAligned = mwrap.closest('.mods-flex')?.classList.contains('mf-frame');
      const sync = () => {
        const diff = bwrap.offsetHeight - mwrap.offsetHeight;
        const overhang = topAligned ? diff : diff / 2;
        arow.style.marginTop = (overhang > 0 ? 14 - overhang : 14) + 'px';
      };
      const ro = new ResizeObserver(sync);
      ro.observe(bwrap); ro.observe(mwrap);
      // Exposée à renderRacks (déclarée plus haut) : appelée en SYNCHRONE dès la fin de chaque
      // renderRacks, le ResizeObserver restant un filet de sécurité pour les AUTRES déclencheurs
      // (resize fenêtre, police qui finit de charger) — cf. note au-dessus de renderRacks.
      syncArackGap = sync;
      sync(); // état initial correct sans attendre le 1er callback du ResizeObserver
    }
  }

  // reload=false : sauvegarde sans recharger le modal (garde la palette de shards ouverte).
  // Chaînées via saveQueue : sans ça, des clics rapprochés (mods/perks/tags) envoient des PUT
  // concurrents dont les réponses peuvent arriver dans le désordre — le serveur écrase l'état
  // avec le PUT arrivé en dernier, qui peut être un snapshot PLUS ANCIEN (overwrite total en
  // base, cf. routes/configs.mjs) → build qui "reset" au hasard, perte de mods déjà posés.
  let saveQueue = Promise.resolve();
  const save = (reload = true) => {
    const run = async () => {
      // Endpoint + rechargement selon le contexte ouvert (item classique vs modulaire).
      const ctx = state.openCtx || { cfgBase: '/api/configs', reload: () => openItem(state.openItemId) };
      await api(`${ctx.cfgBase}/${c.id}`, { method: 'PUT', body: {
        name: $('.cname', el).value || 'Config',
        build_version: $('.cver', el).value || null,
        notes: $('.cnotes', el).value,
        template_url: $('.ctpl', el).value || null,
        status: $('.cstatus', el).value,
        // Les 2 formes (helmStore[0]/[1]) envoyées TOUJOURS — pas juste celle active (altForm) —
        // sinon un save() pendant que Sirius est affiché écraserait le choix Helminth d'Orion.
        has_helminth: helmStore[0].has,
        helminth_id: helmStore[0].has ? (helmStore[0].id || null) : null,
        helminth_ability: helmStore[0].has ? helmStore[0].ability : null,
        helminth_slot: helmStore[0].has ? helmStore[0].slot : null,
        alt_has_helminth: helmStore[1].has,
        alt_helminth_id: helmStore[1].has ? (helmStore[1].id || null) : null,
        alt_helminth_ability: helmStore[1].has ? helmStore[1].ability : null,
        alt_helminth_slot: helmStore[1].has ? helmStore[1].slot : null,
        archon_shards: collectShards(),
        tags: collectTags(),
        incarnon_perks: collectPerks(),
        // Les 2 formes envoyées TOUJOURS (esprit Helminth ci-dessus) — modSlotsA/arcSlotsA/reactorA
        // = principale, [...]B = jumelle ; jamais juste celle affiché à l'instant du save().
        mod_loadout: collectModLoadout(modSlotsA),
        arcane_loadout: collectArcaneLoadout(arcSlotsA),
        reactor: reactorA,
        alt_mod_loadout: collectModLoadout(modSlotsB),
        alt_arcane_loadout: collectArcaneLoadout(arcSlotsB),
        alt_reactor: reactorB,
        alt_form: altForm,
      } });
      toast('Config saved');
      if (reload !== false) ctx.reload();
    };
    saveQueue = saveQueue.then(run, run);
    return saveQueue;
  };
  $$('.cname,.cver,.ctpl,.cnotes,.cstatus', el).forEach((i) => i.addEventListener('change', save));
  // Tags de complétude : clic = bascule l'état + sauvegarde (sans recharger le modal).
  $$('.bgap-pick .bgap', el).forEach((b) => b.addEventListener('click', () => {
    const on = !b.classList.contains('on');
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    save(false);
  }));
  // Perks Incarnon : un seul perk choisi par palier (radio) ; re-clic = on désélectionne.
  // `renderRacks()` (pas seulement `save`) : le readout de stats plie désormais l'évolution
  // choisie (cf. incarnonEff, 2026-09-05) — sans ce re-render, changer de perk ne mettrait pas le
  // panneau à jour avant le prochain clic sur un mod.
  $$('.inc-path .inc-perk', el).forEach((b) => b.addEventListener('click', () => {
    const wasOn = b.classList.contains('on');
    const tier = b.dataset.tier;
    $$('.inc-path .inc-perk', el).forEach((x) => { if (x.dataset.tier === tier) { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); } });
    if (!wasOn) { b.classList.add('on'); b.setAttribute('aria-pressed', 'true'); }
    save(false);
    renderRacks();
  }));
  wireShards(el, save, renderRacks);
  wireShare(el, c);
  // Favori : épingle le build sur la page d'accueil (endpoint scopé par openCtx, item vs modulaire).
  $('.cfg-fav', el).addEventListener('click', async () => {
    const fav = !$('.cfg-fav', el).classList.contains('on');
    const ctx = state.openCtx || { cfgBase: '/api/configs' };
    await api(`${ctx.cfgBase}/${c.id}/favorite`, { method: 'PUT', body: { favorite: fav } });
    c.is_favorite = fav;
    const b = $('.cfg-fav', el);
    b.classList.toggle('on', fav); b.setAttribute('aria-pressed', fav ? 'true' : 'false');
    b.textContent = fav ? '★' : '☆';
    toast(fav ? 'Pinned to Home' : 'Unpinned');
  });
  // « Auto imported » : geste EXPLICITE de l'utilisateur (bouton dédié, pas un effacement
  // silencieux au moindre save) — cf. PUT .../auto-import (routes/configs.mjs). Reload complet
  // (comme .del) car le chip apparaît AUSSI dans la bande d'onglets (renderConfigTabs), pas
  // seulement ici — un simple patch DOM local laisserait l'icône « auto imported » affichée là-bas.
  $('.chip-auto-confirm', el)?.addEventListener('click', async () => {
    const ctx = state.openCtx || { cfgBase: '/api/configs', reload: () => openItem(state.openItemId) };
    await api(`${ctx.cfgBase}/${c.id}/auto-import`, { method: 'PUT' });
    toast('Marked as reviewed');
    ctx.reload();
  });
  // « Not found in last scan » : geste EXPLICITE « je sais, garde-la quand même » — jamais une
  // suppression (cf. PUT .../clear-missing, routes/configs.mjs) ; re-posé automatiquement par le
  // PROCHAIN scan si la config manque encore, ce clic ne fait taire le signal QUE temporairement.
  $('.chip-missing-confirm', el)?.addEventListener('click', async () => {
    const ctx = state.openCtx || { cfgBase: '/api/configs', reload: () => openItem(state.openItemId) };
    await api(`${ctx.cfgBase}/${c.id}/clear-missing`, { method: 'PUT' });
    toast('Dismissed — a future scan will flag it again if it\'s still missing');
    ctx.reload();
  });
  $('.del', el).addEventListener('click', async () => {
    if (!await confirmDialog('Delete this configuration?', { title: 'Delete configuration' })) return;
    const ctx = state.openCtx || { cfgBase: '/api/configs', reload: () => openItem(state.openItemId) };
    await api(`${ctx.cfgBase}/${c.id}`, { method: 'DELETE' });
    ctx.reload();
  });
  // Reset build : revient à l'état neuf (aucun mod, polarités natives par défaut — même repli
  // que la construction initiale de modSlots, cf. nativePolarityFor) — n'efface PAS les arcanes,
  // demande explicite portait sur "mods avec polarité par défaut" seulement.
  const codexBtn = $('#statusCodexOpen', el);
  if (codexBtn) codexBtn.addEventListener('click', openStatusCodex);
  const resetBtn = $('.mods-reset', el);
  if (resetBtn) resetBtn.addEventListener('click', async () => {
    if (!await confirmDialog('Clear all mods and polarities on this build?', { title: 'Reset build' })) return;
    modSlots = modSlotsFor(modCategory, modType, modItemName).map((slot) => ({ slot, polarity: nativePolarityFor(slot, altForm), mod: null, rank: 0 }));
    if (altForm) modSlotsB = modSlots; else modSlotsA = modSlots; // resynchronise le store (reset = seule réassignation totale de modSlots)
    renderRacks();
    save(false);
    toast('Build reset');
  });
  // Import screenshot : construit les pools de candidats EXACTEMENT comme le picker manuel (mêmes
  // routes /api/mods|arcanes, mêmes slots spéciaux déjà résolus dans `modSlots` — pas de logique de
  // compat dupliquée), ouvre #biModal, applique la sélection revue par l'utilisateur dans les MÊMES
  // structures que le picker manuel (modSlots/arcSlots/helmStore) → renderRacks/save inchangés.
  const importBtn = $('.mods-import', el);
  if (importBtn) importBtn.addEventListener('click', async () => {
    const specialSlots = new Set(modSlots.map((s) => s.slot));
    const baseModUrl = state.openModularKind
      ? `/api/mods?modular=${state.openModularKind}${state.openModularId ? `&modular_id=${state.openModularId}` : ''}`
      : `/api/mods?item=${state.openItemId}`;
    const modUrls = [baseModUrl];
    if (specialSlots.has('aura')) modUrls.push(baseModUrl + '&slot=aura');
    if (specialSlots.has('stance')) modUrls.push(baseModUrl + '&slot=stance');
    if (specialSlots.has('posture')) modUrls.push(baseModUrl + '&slot=posture');
    // Exilus À PART (comme aura/stance/posture) : le pool général (`baseModUrl` seul) ne porte
    // PAS `is_exilus` dans son SELECT (routes/catalog.mjs) — sans ce 2ᵉ fetch dédié, impossible de
    // savoir lequel des candidats matchés est éligible Exilus, un mod général usurpait le slot
    // (signalé « pas les bons ranks de mods… manque exilus » — en fait mal ROUTÉ, pas manquant).
    const hasExilusSlot = specialSlots.has('exilus');
    if (hasExilusSlot) modUrls.push(baseModUrl + '&slot=exilus');
    const modLists = await Promise.all(modUrls.map((u) => api(u).then((r) => r.mods || []).catch(() => [])));
    const exilusIds = hasExilusSlot ? new Set((modLists[modLists.length - 1] || []).map((m) => m.id)) : new Set();
    const seenMod = new Set(); const modsPool = [];
    for (const list of modLists) for (const m of list) if (!seenMod.has(m.id)) { seenMod.add(m.id); modsPool.push(m); }
    const arcUrls = arcSlotKeys.map((k) => state.openModularKind
      ? `/api/arcanes?modular=${state.openModularKind}&slot=${k}${state.openModularId ? `&modular_id=${state.openModularId}` : ''}`
      : `/api/arcanes?item=${state.openItemId}&slot=${k}`);
    const arcLists = await Promise.all(arcUrls.map((u) => api(u).then((r) => r.arcanes || []).catch(() => [])));
    const seenArc = new Set(); const arcsPool = [];
    for (const list of arcLists) for (const a of list) if (!seenArc.has(a.id)) { seenArc.add(a.id); arcsPool.push(a); }
    const isWarframe = state.openItemSlot === 'Warframe';
    // Nombre de slots ATTENDUS (généraux + arcanes) sur CE gabarit — sert à avertir dans la revue si
    // le scan en a trouvé MOINS, sans bloquer (un build réel peut légitimement avoir des slots vides).
    const expectedGeneralSlots = modSlots.filter((s) => !['aura', 'aura2', 'stance', 'posture', 'exilus'].includes(s.slot)).length;
    const pools = { mods: modsPool, arcanes: arcsPool, expectedGeneralSlots, expectedArcSlots: arcSlotKeys.length };
    openBuildImport(pools, (sel) => {
      // Bug réel corrigé (2026-09-02, re-signalé « toujours de gros problèmes » sur un build DÉJÀ
      // équipé) : « slot dédié déjà occupé → ne remplace pas »/« prochain slot général VIDE »
      // laissaient les mods d'un import PRÉCÉDENT (ou d'une édition manuelle antérieure) en place —
      // un 2ᵉ scan se posait alors PAR-DESSUS un rack déjà rempli, produisant un mélange incohérent
      // (un mod détecté cette fois dans le slot Exilus alors que le VRAI mod Exilus atterrissait
      // dans un slot général déjà libre par hasard, capacité qui explose…) plutôt que de refléter
      // fidèlement la capture. « Apply to build » doit reproduire l'état de LA capture, pas fusionner
      // avec ce qui traînait avant — les slots généraux/spéciaux (hors riven, que ce scanner ne sait
      // jamais représenter) sont donc VIDÉS (mod+rang, polarité gardée) juste avant d'appliquer
      // `sel`, rendant l'import idempotent quel que soit l'état du rack au moment du scan.
      for (const s of modSlots) if (s.mod && !s.mod.isRiven) { s.mod = null; s.rank = 0; }
      for (const s of arcSlots) if (s.arcane) { s.arcane = null; s.rank = 0; }
      // sel.mods/arcanes DÉJÀ dans l'ordre de lecture de la capture (trié dans biAnalyze, avant
      // même l'affichage de la revue) — « le prochain slot général vide » les pose donc dans le
      // bon ordre visuel (signalé « pas le bon ordre de mods »).
      for (const m of sel.mods) {
        const cand = m.candidate;
        const isAura = (cand.compat || '').toUpperCase() === 'AURA';
        const isStance = (cand.type || '').toUpperCase() === 'STANCE MOD';
        const isPosture = (cand.type || '').toUpperCase() === 'POSTURE MOD';
        const isExilus = exilusIds.has(cand.id);
        // Slot dédié (Aura/Stance/Posture/Exilus, unique) si le mod détecté en est un ; sinon le
        // prochain slot général vide (esprit nextEmptyModSlot du picker manuel — l'ordre exact des
        // slots généraux ne compte pas au-delà de l'ordre de lecture déjà appliqué ci-dessus).
        // aura2 (2ᵉ Aura de Jade) : le 1er mod d'Aura détecté prend 'aura', un 2ᵉ (rare — le scan
        // ne sait pas dire dans quel ordre le joueur les a rangés) prend 'aura2' plutôt que d'être
        // silencieusement perdu (« slot dédié déjà occupé → ne remplace pas », juste en dessous).
        const targetSlot = isAura ? modSlots.find((s) => isAuraSlotKey(s.slot) && !s.mod)?.slot
          : isStance ? 'stance' : isPosture ? 'posture' : isExilus ? 'exilus'
          : modSlots.find((s) => !['aura', 'aura2', 'stance', 'posture', 'exilus'].includes(s.slot) && !s.mod)?.slot;
        if (!targetSlot) continue;
        const idx = modSlots.findIndex((s) => s.slot === targetSlot);
        if (idx < 0 || modSlots[idx].mod) continue; // slot dédié déjà occupé → ne remplace pas un choix existant
        // Bug réel corrigé (2026-09-16, signalé « les points affichés sont au-dessus de 60 alors
        // qu'il m'en reste en jeu ») : `polarity` porte le repli DEVINÉ `nativePolarityFor` sur une
        // config JAMAIS encore sauvée (cf. commentaire de `buildModSlots` plus haut) — le garder tel
        // quel ici gravait cette devinette dans le build importé comme si c'était une vraie polarité,
        // gonflant le coût de mismatches fictifs. `rawPolarity` (jamais deviné, null tant que rien
        // n'a été explicitement posé) est la valeur à préserver : identique à `polarity` sur une
        // config RÉELLE déjà sauvée (donc la ré-importation d'un build existant garde bien ses vraies
        // polarités, comportement inchangé), mais reste honnêtement `null` sur une config neuve —
        // l'OCR ne peut pas lire la polarité d'un mod sur une capture, jamais une confiance aveugle.
        modSlots[idx] = { slot: targetSlot, polarity: modSlots[idx].rawPolarity ?? null, rank: m.rank,
          mod: { id: cand.id, name: cand.name, image_name: cand.image_name, rarity: cand.rarity, polarity: cand.polarity, compat: cand.compat || '', type: cand.type || null, max_stats: cand.max_stats || null, level_stats: cand.level_stats || null, fusion_limit: cand.fusion_limit || 5, base_drain: cand.base_drain ?? 6, wiki_url: cand.wiki_url || null, set_uid: cand.set_uid || null, set_name: cand.set_name || null, set_count: cand.set_count || null, set_bonus: cand.set_bonus || null } };
      }
      for (const a of sel.arcanes) {
        // Compat exacte par slot (a1 vs a2) volontairement PAS revérifiée ici (le pool fusionne
        // plusieurs slots) : filet de sécurité serveur (cleanArcaneLoadout) au save si mal placée —
        // limitation connue du 1er jet, cf. docs/build-creator.md.
        const free = arcSlots.find((s) => !s.arcane);
        if (!free) continue;
        const idx = arcSlots.findIndex((s) => s.slot === free.slot);
        arcSlots[idx] = { slot: free.slot, rank: a.rank, arcane: { id: a.candidate.id, name: a.candidate.name, image_name: a.candidate.image_name, rarity: a.candidate.rarity, max_rank: a.candidate.max_rank || 5, description: a.candidate.description || null } };
      }
      for (const h of sel.helminth) {
        if (altForm) continue; // le screenshot ne montre qu'UNE forme à la fois (celle affichée en jeu) — jamais la jumelle
        setCurHelm({ has: true, id: h.ability.id || null, ability: h.ability.ability, slot: h.idx, image: h.ability.image_name || null, desc: h.ability.description || null });
      }
      renderHelmRow();
      renderRacks();
      // Tags « Build gaps » précochés d'après l'état RÉEL une fois l'import appliqué (partie de la
      // demande d'origine jamais câblée) : seuls les signaux directement dérivables du rack/des
      // arcanes/du Helminth — Prime mod/Riven restent manuels, rien dans un screenshot d'Upgrades
      // ne les révèle. Coche seulement (n'éteint jamais un tag déjà coché à la main). **Shards
      // (2026-09-06, demandé)** : un screenshot du rack de mods ne montre JAMAIS les socles d'Archon
      // Shard (écran de jeu différent) — mais leur état est déjà connu de l'ÉDITEUR lui-même
      // (`collectShards()`, posé AVANT cet import, pas extrait de la capture) : lu ici comme une
      // 6ᵉ source de vérité au même titre que `modSlots`/`arcSlots`/`curHelm()`.
      const gaps = new Set();
      if (modSlots.some((s) => !['aura', 'aura2', 'stance', 'posture', 'exilus'].includes(s.slot) && !s.mod)) gaps.add('mod_missing');
      // Aura/Stance : `modSlots` contient TOUJOURS ces 2 clés (gabarit générique partagé Warframe/
      // Primary/Secondary/Melee/Kitgun/Zaw, cf. `modSlotsFor`/buildTagVisible) — `showAura`/
      // `showStance` (déjà calculés plus haut dans cette fonction) sont les VRAIES conditions,
      // jamais la seule présence de la clé (bug réel trouvé en vérifiant : une arme quelconque
      // aurait sinon coché à tort « Missing Aura », un Warframe « Missing Stance »).
      if (showAura) {
        const auraSlots = modSlots.filter((s) => isAuraSlotKey(s.slot));
        if (auraSlots.length && auraSlots.some((s) => !s.mod)) gaps.add('aura_missing');
      }
      if (hasExilusSlot && !modSlots.find((s) => s.slot === 'exilus')?.mod) gaps.add('exilus_missing');
      if (showStance && !modSlots.find((s) => s.slot === 'stance')?.mod) gaps.add('stance_missing');
      if (arcSlotKeys.length && arcSlots.some((s) => !s.arcane)) gaps.add('arcane_missing');
      if (isWarframe && !curHelm().has) gaps.add('helminth_missing');
      if (modSlots.some((s) => s.mod && !s.mod.isRiven && (s.rank || 0) < (s.mod.fusion_limit || 5))) gaps.add('mod_unmaxed');
      if (arcSlots.some((s) => s.arcane && (s.rank || 0) < (s.arcane.max_rank || 5))) gaps.add('arcane_unmaxed');
      if (isWarframe) {
        const shards = (collectShards() || []).filter(Boolean);
        if (shards.length < 5) gaps.add('shard_missing');
        else if (shards.some((s) => !s.t)) gaps.add('shard_tauforged_missing');
      }
      for (const key of gaps) {
        const btn = $(`.bgap-pick .bgap[data-tag="${key}"]`, el);
        if (btn && !btn.classList.contains('on')) { btn.classList.add('on'); btn.setAttribute('aria-pressed', 'true'); }
      }
      save(false);
    });
  });
  return el;
}

// Lien permanent d'un build partagé : #build=<token> sur l'origine courante (route front, pas API).
function shareUrl(token) { return `${location.origin}/#build=${token}`; }

// Partage de build : bouton « Share » → POST idempotent (cfgBase/:id/share) → révèle la barre
// (lien + copier + révoquer). État initial déduit de c.share_token. Endpoint scopé par openCtx
// comme la sauvegarde (item vs modulaire).
function wireShare(el, c) {
  const box = $('.cfg-share', el);
  if (!box) return;
  const bar = $('.cfg-share-bar', box);
  const note = $('.cfg-share-note', box);
  const urlInput = $('.cfg-share-url', box);
  const btn = $('.cfg-share-btn', box);
  const base = () => (state.openCtx || { cfgBase: '/api/configs' }).cfgBase;
  const reveal = (token) => {
    box.dataset.shared = '1';
    urlInput.value = shareUrl(token);
    bar.hidden = false; note.hidden = false;
    btn.textContent = '⇆ Sharing on';
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(urlInput.value); }
    catch { urlInput.focus(); urlInput.select(); document.execCommand && document.execCommand('copy'); }
    toast('Link copied');
  };
  btn.addEventListener('click', async () => {
    if (box.dataset.shared === '1') { copy(); return; }
    const { token } = await api(`${base()}/${c.id}/share`, { method: 'POST' });
    c.share_token = token; reveal(token); copy();
  });
  $('.cfg-share-copy', box).addEventListener('click', copy);
  $('.cfg-share-revoke', box).addEventListener('click', async () => {
    if (!await confirmDialog('Revoke this share link? The current link will stop working.', { title: 'Revoke share link' })) return;
    await api(`${base()}/${c.id}/share`, { method: 'DELETE' });
    c.share_token = null;
    box.dataset.shared = '0'; bar.hidden = true; note.hidden = true;
    btn.textContent = '⇆ Share build';
    toast('Share link revoked');
  });
  if (c.share_token) btn.textContent = '⇆ Sharing on';
}

// Sertissage des Archon Shards : rail de 5 socles + palette partagée. Cliquer un socle ouvre
// la palette ; choisir un cristal le sertit (couleur + état Tauforged courant). Sauvegarde sans
// recharger le modal (save(false)) pour ne pas refermer la palette en pleine sélection.
function wireShards(el, save, onChange) {
  const rail = $('.shard-rail', el);
  if (!rail) return; // pas une Warframe
  // Répercute les shards sertis dans le readout de stats (section « Archon shards ») en direct.
  const syncStats = () => { if (typeof onChange === 'function') onChange(); };
  const picker = $('.shard-picker', el);
  const sockets = $$('.shard-socket', el);
  const tauCb = $('.pick-tau-cb', el);
  const count = $('.shard-count', el);
  const bonusBox = $('.pick-bonuses', el);
  let editing = null;

  sockets.forEach(paintCrystal);
  $$('.pick-c', el).forEach((b) => b.style.setProperty('--xc', SHARD_META[b.dataset.color].color));

  // Micro-sertissage : le cristal se « pose » dans l'alvéole (scale-settle), sauf reduced-motion.
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seat = (sock) => {
    const img = sock.querySelector('.shard-img');
    if (img && img.getAttribute('src') && !reduce) {
      img.animate([{ transform: 'scale(1.22)', opacity: .3 }, { transform: 'scale(1)', opacity: 1 }],
        { duration: 240, easing: 'cubic-bezier(.2,.7,.3,1)' });
    }
  };

  const refreshCount = () => {
    const filled = sockets.filter((s) => s.dataset.color);
    const tau = filled.filter((s) => s.dataset.tau === '1').length;
    if (count) count.textContent = filled.length ? `${filled.length}/5 socketed${tau ? ` · ${tau} Tauforged` : ''}` : 'No shards installed';
  };
  const syncPicker = () => {
    $$('.pick-c', el).forEach((b) => b.classList.toggle('on', !!editing && b.dataset.color === editing.dataset.color));
    tauCb.checked = !!(editing && editing.dataset.tau === '1');
    // Volet des bonus : visible dès qu'une couleur est sertie sur le slot édité.
    const col = editing && editing.dataset.color;
    bonusBox.hidden = !col;
    bonusBox.innerHTML = col ? shardBonusListHTML(col, editing.dataset.bonus, tauCb.checked) : '';
  };
  const markActive = () => sockets.forEach((s) => s.classList.toggle('editing', s === editing));
  // Clic hors des socles ET de la palette → ferme. (Pas « hors du champ » : le champ fait toute la
  // largeur alors que les shards sont centrés, donc l'espace vide à côté doit aussi fermer.)
  // L'écouteur est posé via setTimeout(0) pour ne devenir actif QU'APRÈS le clic d'ouverture (sinon
  // ce même clic le déclencherait), et retiré à la fermeture → aucune fuite entre re-rendus de cartes.
  // « Dedans » = un SOCLE précis (pas le fond du rail, qui est pleine largeur) ou la palette.
  const onDoc = (e) => {
    const sock = e.target.closest('.shard-socket');
    if (!(sock && rail.contains(sock)) && !picker.contains(e.target)) close();
  };
  const close = () => {
    if (picker.hidden) return;
    editing = null; markActive(); picker.hidden = true;
    document.removeEventListener('click', onDoc);
  };
  const open = (s) => {
    const wasClosed = picker.hidden;
    editing = s; markActive(); syncPicker(); picker.hidden = false;
    if (wasClosed) setTimeout(() => { if (!picker.hidden) document.addEventListener('click', onDoc); });
  };

  sockets.forEach((s) => s.addEventListener('click', () => (editing === s ? close() : open(s))));
  // Clic droit sur un socle serti → retire le shard (même geste que le clic droit sur un mod/arcane).
  sockets.forEach((s) => s.addEventListener('contextmenu', (e) => {
    if (!s.dataset.color) return;
    e.preventDefault();
    s.dataset.color = ''; s.dataset.tau = '0'; s.dataset.bonus = '';
    paintCrystal(s); refreshCount(); syncStats(); save(false);
    if (editing === s) close();
  }));
  $$('.pick-c', el).forEach((b) => b.addEventListener('click', () => {
    if (!editing) return;
    // Changer de couleur invalide le bonus choisi (propre à la couleur) → on le remet à zéro.
    if (editing.dataset.color !== b.dataset.color) editing.dataset.bonus = '';
    editing.dataset.color = b.dataset.color;
    editing.dataset.tau = tauCb.checked ? '1' : '0';
    paintCrystal(editing); seat(editing); refreshCount(); syncPicker(); syncStats(); save(false);
  }));
  // Choix du bonus (délégué : le volet est re-rendu à chaque changement de couleur/Tauforged).
  bonusBox.addEventListener('click', (e) => {
    const b = e.target.closest('.pick-bonus');
    if (!b || !editing || !editing.dataset.color) return;
    editing.dataset.bonus = b.dataset.bonus;
    paintCrystal(editing); syncPicker(); syncStats(); save(false);
  });
  tauCb.addEventListener('change', () => {
    if (!editing || !editing.dataset.color) return;
    editing.dataset.tau = tauCb.checked ? '1' : '0';
    paintCrystal(editing); seat(editing); refreshCount(); syncPicker(); syncStats(); save(false);
  });
  $('.pick-clear', el).addEventListener('click', () => {
    if (!editing) return;
    editing.dataset.color = ''; editing.dataset.tau = '0'; editing.dataset.bonus = '';
    paintCrystal(editing); refreshCount(); syncStats(); save(false); close();
  });
  $('.shard-field', el).addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !picker.hidden) { const s = editing; close(); s?.focus(); }
  });

  refreshCount();
}


// ============ PLAYERS (profils publics, lecture seule) ============
// Annuaire des comptes ayant rendu leur profil public, puis consultation read-only de leur
// arsenal / Helminth / Railjack. AUCUN contrôle d'édition n'est rendu ici, et les routes
// /api/players* sont en GET seul → on ne peut jamais modifier le compte d'autrui.
let playerList = [];
const playerView = { username: null, slot: '', q: '', prime: '', weaponType: '', companionType: '', modularKind: '', configStatus: '', helminth: false, shards: false, loaded: { helminth: false, railjack: false, mods: false, arcanes: false, rivens: false, loadouts: false, tasks: false, goals: false } };
let playerIsAdminView = false; // profil consulté en admin (contourne is_public) : dévoile les panneaux internes (Mods/Arcanes/Rivens/Loadouts/Tasks/Goals)
// Modulaires du profil visité, chargés à la demande (slot « Modular ») puis filtrés côté client.
let playerModularCache = null;

async function loadPlayers() {
  showPlayersDirectory();
  $('#playerGrid').innerHTML = '<p class="avatar-loading">Loading…</p>';
  try {
    const { players } = await api('/api/players');
    playerList = players || [];
    renderPlayerGrid($('#playerSearch').value || '');
  } catch (e) { $('#playerGrid').innerHTML = ''; toast(e.message); }
}

function showPlayersDirectory() {
  $('#playersDirectory').hidden = false;
  $('#playerProfile').hidden = true;
}

function renderPlayerGrid(q) {
  const grid = $('#playerGrid'); grid.innerHTML = '';
  const ql = (q || '').trim().toLowerCase();
  const items = ql ? playerList.filter((p) => p.username.toLowerCase().includes(ql)) : playerList;
  $('#playersEmpty').hidden = playerList.length > 0;
  if (playerList.length && !items.length) {
    const m = document.createElement('p'); m.className = 'empty'; m.textContent = 'No Tenno matches.'; grid.append(m); return;
  }
  const frag = document.createDocumentFragment();
  for (const pl of items) frag.append(playerCard(pl));
  grid.append(frag);
}

// Médaillon-glyph (avatar) façon carte d'identité Tenno ; repli sur l'initiale du pseudo.
// Image posée via le CSSOM (jamais d'attribut style= inline → CSP-safe).
function playerMedallion(pl, cls) {
  const el = document.createElement('span');
  el.className = cls;
  if (pl.avatar) el.style.backgroundImage = `url("${IMG_BASE}${encodeURIComponent(pl.avatar)}")`;
  else { const s = document.createElement('span'); s.className = 'player-ava-letter'; s.textContent = (pl.username || '?').charAt(0).toUpperCase(); el.append(s); }
  return el;
}

function playerCard(pl) {
  const card = document.createElement('button');
  card.type = 'button'; card.className = 'player-card';
  card.append(playerMedallion(pl, 'player-ava'));
  const body = document.createElement('div'); body.className = 'player-card-body';
  body.innerHTML = `
    <span class="player-card-name">${esc(pl.username)}</span>
    <span class="player-card-tag">${pl.isSelf ? 'You · Tenno' : 'Tenno'}</span>
    <span class="player-card-stats"><b>${pl.owned}</b> owned · <b>${pl.configs}</b> configs</span>`;
  card.addEventListener('click', () => openPlayer(pl.username));
  card.append(body);
  return card;
}

async function openPlayer(username) {
  navigate({ kind: 'players', username });
  Object.assign(playerView, { username, slot: '', q: '', prime: '', weaponType: '', companionType: '', modularKind: '', configStatus: '', helminth: false, shards: false, loaded: { helminth: false, railjack: false, mods: false, arcanes: false, rivens: false, loadouts: false, tasks: false, goals: false } });
  playerModularCache = null;
  playerIsAdminView = false;
  $$('.padm-seg').forEach((b) => { b.hidden = true; });
  $('#playersDirectory').hidden = true;
  $('#playerProfile').hidden = false;
  // Réinitialise segments + filtres sur la section Arsenal.
  $$('#playerSectionSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'arsenal'));
  $$('.player-pane').forEach((p) => { p.hidden = p.id !== 'playerArsenalPane'; });
  for (const seg of ['#playerSlotSeg', '#playerPrimeSeg', '#playerConfigStatusSeg', '#playerModularKind']) $$(`${seg} button`).forEach((b) => b.classList.toggle('on', b.dataset.v === ''));
  $('#playerPrimeSeg').classList.remove('hidden');
  $('#playerWeaponTypeSeg').classList.add('hidden');
  $('#playerCompanionTypeSeg').classList.add('hidden');
  $('#playerModularKind').classList.add('hidden');
  $('#playerFilterHelminth').checked = false; $('#playerFilterShards').checked = false;
  $('#playerFilterHelminth').closest('label').classList.remove('hidden');
  $('#playerFilterShards').closest('label').classList.remove('hidden');
  $('#playerArsenalSearch').value = '';
  $('#playerHero').innerHTML = ''; $('#playerCatalog').innerHTML = '';
  window.scrollTo({ top: 0 });
  try {
    const hero = await api('/api/players/' + encodeURIComponent(username));
    renderPlayerHero(hero);
    playerIsAdminView = !!hero.viewingAsAdmin;
    $$('.padm-seg').forEach((b) => { b.hidden = !playerIsAdminView; });
  } catch (e) {
    playerView.username = null;
    // Invité : pas d'annuaire où retomber (route protégée) → écran vide + invitation à ouvrir
    // l'app. Connecté : on revient à l'annuaire ET on nettoie l'URL (replace, sinon le bouton
    // Retour ramènerait sur le profil mort).
    if (guest) { $('#playerHero').innerHTML = `<p class="empty">${esc(e.message)}</p><p class="empty"><a class="btn" href="/">Open Warframe Buddy →</a></p>`; $('#playerCatalog').innerHTML = ''; return; }
    toast(e.message); backToDirectory(true); return;
  }
  loadPlayerArsenal();
}

function backToDirectory(replace = false) {
  playerView.username = null;
  navigate({ kind: 'players', username: null }, replace);
  showPlayersDirectory();
  renderPlayerGrid($('#playerSearch').value || '');
}

function renderPlayerHero(p) {
  const hero = $('#playerHero'); hero.innerHTML = '';
  hero.append(playerMedallion(p, 'player-hero-ava'));
  const info = document.createElement('div'); info.className = 'player-hero-info';
  info.innerHTML = `
    <span class="player-hero-name">${esc(p.username)}</span>
    <span class="player-hero-tag">${p.isSelf ? 'Your profile' : p.viewingAsAdmin && !p.is_public ? 'Private profile · admin view' : 'Tenno profile'}</span>
    <div class="player-hero-stats">
      <span><b>${p.owned}</b> owned</span>
      <span><b>${p.helminthOwned}</b> subsumed</span>
    </div>
    ${p.configs > 0 ? `<div class="player-hero-cfg-stats">
      <span class="pis-wip">${p.configsWip || 0} in progress</span>
      <span class="pis-sep">·</span>
      <span class="pis-tb">${p.configsToBuild || 0} to build</span>
      <span class="pis-sep">·</span>
      <span class="pis-done">${p.configsDone || 0} done</span>
    </div>` : ''}`;
  hero.append(info);
}

async function loadPlayerArsenal() {
  const f = playerView;
  if (f.slot === 'Modular') return loadPlayerModular();
  const qs = new URLSearchParams();
  if (f.slot) qs.set('slot', f.slot);
  if (f.prime === 'unique') qs.set('unique', '1'); else if (f.prime) qs.set('prime', f.prime);
  if (f.q) qs.set('q', f.q);
  if (f.helminth) qs.set('helminth', '1');
  if (f.shards) qs.set('shards', '1');
  if (f.incarnon) qs.set('incarnon', '1');
  if (f.weaponType) qs.set('weaponType', f.weaponType);
  if (f.companionType) qs.set('companionType', f.companionType);
  try {
    const data = await api(`/api/players/${encodeURIComponent(f.username)}/catalog?` + qs.toString());
    // Sous-segments d'armes / compagnons peuplés depuis la réponse (comme l'arsenal classique).
    if (f.slot === 'Weapon' && data.weaponTypes?.length) {
      $('#playerWeaponTypeSeg').innerHTML = `<button class="${f.weaponType === '' ? 'on' : ''}" data-v="">All types</button>`
        + data.weaponTypes.map((t) => `<button class="${f.weaponType === t ? 'on' : ''}" data-v="${esc(t)}">${esc(WEAPON_TYPE_LABELS[t] ?? t)}</button>`).join('');
    }
    if (f.slot === 'Companion' && data.companionTypes?.length) {
      $('#playerCompanionTypeSeg').innerHTML = `<button class="${f.companionType === '' ? 'on' : ''}" data-v="">All types</button>`
        + data.companionTypes.map((t) => `<button class="${f.companionType === t ? 'on' : ''}" data-v="${esc(t)}">${esc(t)}</button>`).join('');
    }
    let items = data.items;
    if (f.configStatus) {
      items = items.filter((it) => {
        const cs = it.configs;
        if (f.configStatus === 'in_progress') return cs.inProgress > 0;
        if (f.configStatus === 'to_build') return cs.toBuild > 0;
        if (f.configStatus === 'done') return cs.done > 0;
        if (f.configStatus === 'needs_update') return cs.outdated > 0;
        if (f.configStatus === 'auto_import') return cs.autoImport > 0;
        return true;
      });
    }
    const wrap = $('#playerCatalog'); wrap.innerHTML = '';
    $('#playerCatalogEmpty').hidden = items.length > 0;
    for (const it of items) wrap.append(publicCardFor(it));
  } catch (e) { toast(e.message); }
}

// Carte d'arsenal en lecture seule : image + nom + aperçu des configs (cardExtra), SANS
// toggle de possession ni bouton Configs. Si l'item a ≥1 build, la carte est cliquable et
// ouvre le détail COMPLET des builds (modal read-only) ; sinon elle reste inerte.
function publicCardFor(it) {
  const hasBuilds = (it.configs?.list || []).length > 0;
  // Les catégories « porteuses » (frame→exaltées, sentinelle→arme, pet→note) restent cliquables
  // même sans build propre : le modal révèle alors les objets liés et leurs builds.
  const canLink = it.slot === 'Warframe' || it.category === 'Sentinel' || it.category === 'Pet';
  const clickable = hasBuilds || canLink;
  const card = document.createElement('article');
  card.className = 'card owned' + (clickable ? ' player-clickable' : ' player-ro');
  card.appendChild(imgTile(it));
  const body = document.createElement('div'); body.className = 'card-body';
  body.innerHTML = `
    <div class="card-name ${it.is_prime ? 'prime' : ''}">${esc(it.name)}${it.is_prime ? '<span class="badge-prime">Prime</span>' : ''}</div>
    <div class="card-sub">${esc(it.category)}${it.type ? ' · ' + esc(it.type) : ''}${it.mastery_req ? ' · MR' + it.mastery_req : ''}</div>
    ${it.is_incarnon && it.incarnon ? `<span class="card-inc ro on">${INC_EMBLEM}Incarnon</span>` : ''}
    ${cardExtra(it)}`;
  card.appendChild(body);
  if (clickable) card.addEventListener('click', () => openPublicBuild(it));
  return card;
}

// Modal de build en lecture seule : détail complet de chaque config d'un item (build version,
// statut, rôle, lien template, helminth, Archon shards, build gaps) — réutilise les helpers
// d'affichage existants (helmAbilityHTML / shardStrip / buildTagChip). Aucun contrôle d'édition.
const playerBuildModal = $('#playerBuildModal');
function openPublicBuild(it) {
  $('#pbuildImg').replaceWith(Object.assign(imgTile(it, 'modal-img'), { id: 'pbuildImg' }));
  $('#pbuildTitle').innerHTML = `${esc(it.name)}${it.is_prime ? ' <span class="badge-prime">Prime</span>' : ''}`;
  $('#pbuildMeta').textContent = `${it.category}${it.type ? ' · ' + it.type : ''}${it.mastery_req ? ' · MR' + it.mastery_req : ''}`;
  $('#pbuildWiki').href = wikiUrl(it.name);
  const list = it.configs?.list || [];
  const isWf = it.slot === 'Warframe';
  const isMelee = it.category === 'Melee';
  const kuvaBonus = it.kuva_bonus_element ? { type: it.kuva_bonus_element, pct: it.kuva_bonus_pct || 0 } : null;
  renderPublicConfigTabs($('#pbuildBody'), list, (c) => publicBuildConfig(c, isWf, baseStatsOf(it, c.alt_form), isMelee, kuvaBonus, abilitiesOf(it, c.alt_form), publicNativePolFn(it, c.alt_form), it.is_incarnon ? it.incarnon_perks : null));
  renderPublicLinks(it);
  playerBuildModal.hidden = false;
}
// Sélecteur de configs READ-ONLY façon arsenal (mêmes onglets biseautés `.cfg-tabs`/`.cfg-tab`
// que `renderConfigTabs`) : un onglet par build, UNE seule config affichée à la fois — au lieu de
// les empiler verticalement (illisible dès 2-3 builds). Panneau re-câblé à chaque bascule (jauges
// capacité + art des mods + readout de stats). Index actif LOCAL (pas `state.activeConfigId`, qui
// appartient à l'éditeur de l'arsenal — un profil public ne doit pas le polluer).
function renderPublicConfigTabs(host, list, renderFn) {
  host.innerHTML = '';
  if (!list.length) { host.innerHTML = '<p class="empty">No build on record.</p>'; return; }
  const tabs = document.createElement('div');
  tabs.className = 'cfg-tabs';
  tabs.setAttribute('role', 'tablist');
  list.forEach((c, i) => {
    const sev = c.status === 'done' ? 'done' : c.status === 'to_build' ? 'tbuild' : 'wip';
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'cfg-tab' + (i === 0 ? ' active' : '');
    tab.dataset.idx = i;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
    tab.innerHTML = `<span class="cfg-tab-dot ${sev}" aria-hidden="true"></span><span class="cfg-tab-name">${esc(c.name || 'Config')}</span>`;
    tabs.appendChild(tab);
  });
  host.appendChild(tabs);
  const panel = document.createElement('div');
  panel.className = 'cfg-panel';
  panel.setAttribute('role', 'tabpanel');
  host.appendChild(panel);
  const show = (i) => {
    $$('.cfg-tab', tabs).forEach((t, j) => {
      const on = j === i;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panel.innerHTML = renderFn(list[i]);
    wireCapGauges(panel);
    wireCardArt(panel);
    wireBuildStats(panel);
    // Archon shards read-only : peindre chaque socket de l'arc rail (image + couleur/halo via CSSOM,
    // CSP) — même pipeline que l'éditeur, mais SANS picker/clic (cf. shard-field.ro).
    $$('.shard-socket', panel).forEach(paintCrystal);
  };
  $$('.cfg-tab', tabs).forEach((t) => t.addEventListener('click', () => show(+t.dataset.idx)));
  show(0);
}

// Liens read-only dans le dossier Tenno public : exaltées d'une frame (cliquables → leurs
// builds), Beast Claws d'un compagnon, ou note « pas d'arme ». Objet de tuile déjà mis en
// forme par le serveur (configs incluses) → re-clic = openPublicBuild sans round-trip.
async function renderPublicLinks(it) {
  const box = $('#pbuildLinks'); box.innerHTML = ''; box.hidden = true;
  // Modulaires (et objets sans id réel) n'ont pas de liens.
  if (!it.id || !playerView?.username) return;
  let links;
  try { ({ links } = await api(`/api/players/${encodeURIComponent(playerView.username)}/links/${it.id}`)); }
  catch { return; }
  const L = links || {};
  const tile = (t, sub) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'mlink-tile';
    el.append(imgTile(t, 'mlink-img'));
    const n = (t.configs?.list || []).length;
    const meta = document.createElement('div'); meta.className = 'mlink-meta';
    meta.innerHTML = `<span class="mlink-name">${esc(t.name)}${t.is_prime ? '<span class="badge-prime">Prime</span>' : ''}</span><span class="mlink-sub">${esc(n ? `${n} build${n > 1 ? 's' : ''}` : sub)}</span>`;
    el.append(meta);
    el.addEventListener('click', () => openPublicBuild(t));
    return el;
  };
  const group = (label, tiles) => {
    const g = document.createElement('div'); g.className = 'mlink-group';
    const h = document.createElement('span'); h.className = 'mlink-label'; h.textContent = label; g.append(h);
    const row = document.createElement('div'); row.className = 'mlink-row';
    tiles.forEach((el) => row.append(el)); g.append(row);
    return g;
  };
  const parts = [];
  if (L.exalted && L.exalted.length) parts.push(group(L.exalted.length > 1 ? 'Exalted weapons' : 'Exalted weapon',
    L.exalted.map((t) => tile(t, t.category === 'Pet' ? 'Exalted companion' : 'Exalted'))));
  // `L.weapon` ne couvre plus que les Beast Claws (2026-09-07, cf. renderLinks/src/links.mjs).
  if (L.weapon) parts.push(group('Claws', [tile(L.weapon, 'Beast Claws')]));
  if (L.companion) parts.push(group('Equipped by', [tile(L.companion, L.companion.category)]));
  if (L.noWeapon) {
    const note = document.createElement('p'); note.className = 'mlink-note';
    note.textContent = 'This companion fights with innate attacks — no separate weapon to equip.';
    parts.push(note);
  }
  if (!parts.length) return;
  parts.forEach((p) => box.append(p));
  box.hidden = false;
}
function closePlayerBuild() { playerBuildModal.hidden = true; }
// Polarités NATIVES d'un objet public (WFCD `polarities`/`exilusPolarity`) → `nativePolFn` pour
// formaHTML : un slot ne coûte une Forma que si sa polarité diffère de la native. `it.polarities`
// arrive brut (chaîne JSON via SELECT i.* de buildCatalog, ou déjà tableau via le partage). Sans
// données → renvoie null partout (formaHTML n'affiche alors rien, pas de faux compte).
function publicNativePolFn(it, altForm) {
  let pol = it && it.polarities;
  if (typeof pol === 'string') { try { pol = JSON.parse(pol); } catch { pol = []; } }
  if (!Array.isArray(pol)) pol = [];
  const ex = it && it.exilus_polarity;
  const aura = (altForm ? it?.alt_aura_polarity : it?.aura_polarity) || null;
  return (slot) => {
    if (slot === 'stance') return null;
    if (slot === 'aura') return aura;
    if (slot === 'aura2') return null; // 2ᵉ Aura de Jade : jamais de native, cf. nativePolarityFor
    if (slot === 'exilus') return ex || null;
    const i = parseInt(slot.slice(1), 10) - 1;
    return pol[i] || null;
  };
}
function publicBuildConfig(c, isWf, baseStats, isMelee, kuvaBonus, abilities, nativePolFn = null, incarnonCatalog = null) {
  const statusCls = c.status === 'done' ? 'done' : c.status === 'to_build' ? 'tbuild' : 'wip';
  const statusTxt = c.status === 'done' ? 'Build done' : c.status === 'to_build' ? 'To build' : 'In progress';
  const row = (lab, val) => `<div class="pbuild-row"><span class="pbuild-lab">${lab}</span><div class="pbuild-val">${val}</div></div>`;
  const role = c.notes ? `<p class="pbuild-role">${esc(c.notes)}</p>` : '';
  const link = c.template_url ? `<a class="pbuild-link" href="${esc(c.template_url)}" target="_blank" rel="noopener noreferrer">↗ Open build</a>` : '';
  // Helminth : MÊME rangée de tuiles que l'éditeur d'arsenal (`.helm-field`/`.helm-abilities`) — les
  // 4 aptitudes natives, celle subsumée marquée `.replaced` (bordure rouge + ⬡). Read-only : `<span>`
  // (pas `<button>`), aucun picker, classe `.ro` (curseur/hover neutralisés). Rendu pour toute
  // Warframe ayant des aptitudes, comme l'arsenal (plus une simple ligne label-à-gauche).
  // Frame à double forme (Sirius & Orion) : chaque forme a son propre choix Helminth
  // (config.alt_has_helminth/alt_helminth_*) — on lit celui de la forme ACTIVE (c.alt_form).
  const hHas = c.alt_form ? c.alt_has_helminth : c.has_helminth;
  const hSlot = c.alt_form ? c.alt_helminth_slot : c.helminth_slot;
  const hAbility = c.alt_form ? c.alt_helminth_ability : c.helminth_ability;
  const hImage = c.alt_form ? c.alt_helminth_image : c.helminth_image;
  const hDesc = c.alt_form ? c.alt_helminth_desc : c.helminth_desc;
  const helm = (isWf && Array.isArray(abilities) && abilities.length)
    ? `<div class="field full helm-field ro"><span>Helminth</span><div class="helm-abilities">${abilities.map((a, idx) => {
        const rep = hHas && hSlot === idx && hAbility;
        const img = rep ? hImage : a.imageName;
        const name = rep ? hAbility : a.name;
        const desc = rep ? hDesc : a.description;
        return `<span class="helm-tile${rep ? ' replaced' : ''}"${desc ? ` data-tip="${esc(desc)}"` : ''}>
          <span class="helm-plate">${img ? `<img src="${IMG_BASE}${esc(img)}" alt="" loading="lazy">` : ''}${rep ? '<span class="helm-badge" aria-hidden="true">⬡</span>' : ''}</span>
          <span class="helm-name">${esc(name || a.name)}</span>
        </span>`;
      }).join('')}</div></div>`
    : '';
  const tags = (c.tags || []).filter((k) => BUILD_TAG_BY_KEY[k]);
  const tagRow = tags.length ? row('Build gaps', `<div class="pbuild-tags">${tags.map((k) => buildTagChip(k)).join('')}</div>`) : '';
  // Perks Incarnon choisis (lecture seule) : on affiche EVOn → perk dans l'ordre des paliers.
  const perks = c.incarnon_perks && typeof c.incarnon_perks === 'object' ? Object.keys(c.incarnon_perks).sort() : [];
  const incRow = perks.length
    ? row('Incarnon', `<div class="pbuild-inc">${perks.map((t) => `<span class="pbuild-perk"><span class="pbuild-perk-evo">${esc(t)}</span>${esc(c.incarnon_perks[t])}</span>`).join('')}</div>`)
    : '';
  // Rack de mods/arcanes en lecture seule (même rendu que l'éditeur, tuiles non cliquables) —
  // TOUJOURS affiché (grille complète, slots vides inclus) même en brouillon total (0 mod, 0
  // arcane) : demandé explicitement, un onglet de build sans AUCUNE grille visible faisait vide.
  // Frame à double forme (Sirius & Orion) : build (mods/arcanes/réacteur) À PART ENTIÈRE par forme
  // (demande utilisateur « je puisse avoir un build par forme ») — on lit celui de la forme ACTIVE.
  const modLoad = c.alt_form ? c.alt_mod_loadout : c.mod_loadout;
  const hasModSlots = modLoad && Array.isArray(modLoad.slots) && modLoad.slots.length > 0;
  const hasMods = hasModSlots && modLoad.slots.some((s) => s.mod);
  // `nativePolFn` (7ᵉ arg) → la boîte Forma (comptée dans modRackHTML/formaHTML) s'affiche sous le
  // rack COMME dans l'arsenal ; sans lui elle était absente (vue publique). Read-only : chips non
  // interactifs (cf. CSS `.pbuild-body`/`#shareView .mforma-chip`).
  // Réacteur Orokin : PAR BUILD (état du proprio `c.reactor`, non basculable par le visiteur —
  // rendu statique read-only). Vit dans la colonne stats s'il y a un readout, sinon dans le rack
  // (dernier arg `includeReactor`). La jauge de capacité est doublée selon `c.reactor` (data-reactor).
  const reactorOn = (c.alt_form ? c.alt_reactor : c.reactor) === 0 ? 0 : 1;
  const wantReactor = hasMods;
  const reactorInStats = wantReactor && !!baseStats;
  const modRack = hasModSlots ? modRackHTML(modLoad.slots, modLoad.capacity, isWf, isMelee, true, wantReactor && !baseStats, nativePolFn, reactorOn) : '';
  // Readout de stats moddées (même panneau que l'éditeur, calcul pur) — affiché dès que l'objet a
  // des stats de base connues, MÊME sans mods : montre alors les valeurs de BASE (build incomplet
  // reste lisible ; largeurs posées par wireBuildStats). Mods/arcanes vides ≠ raison de cacher la base.
  // Arcanes : `c.arcane_loadout` porte DÉJÀ TOUS les slots (le serveur `resolveArcaneLoadout` mappe
  // sur le bon nombre par type — 2 Warframe, 1 arme… — avec `arcane:null` pour un slot vide). On
  // affiche donc l'ensemble (l'arsenal montre tous les emplacements, le joueur doit voir qu'il reste
  // un slot libre) — le filtre « remplis seulement » de arcRackHTML a été retiré.
  const arcLoad = c.alt_form ? c.alt_arcane_loadout : c.arcane_loadout;
  const arcSlots = Array.isArray(arcLoad) ? arcLoad : [];
  const hasArcaneSlots = arcSlots.length > 0;
  // Aptitudes effectives (native + pouvoir Helminth subsumé à la place de helminth_slot) pour le
  // readout « Ability status effects » — mêmes données que l'éditeur, côté lecture seule.
  const effAbil = (isWf && Array.isArray(abilities) && abilities.length)
    ? abilities.map((a, idx) => (hHas && hSlot === idx && hAbility)
      ? { name: hAbility, description: hDesc }
      : { name: a.name, description: a.description })
    : null;
  // Perks Incarnon (vue lecture seule, cf. incarnonEffFromChoice) : `c.incarnon_perks` déjà un
  // objet (safeJsonObj côté serveur, cf. getSharedBuild/GET /api/items/:id), jamais une arme+frame
  // à la fois (isWf exclut incarnonCatalog en pratique — aucune Warframe n'est is_incarnon).
  const incarnon = incarnonEffFromChoice(incarnonCatalog, c.incarnon_perks);
  const statsPanel = baseStats
    ? (reactorInStats ? reactorToggleHTML(true, true, !!reactorOn, true) : '') + buildStatsPanelHTML(baseStats, modLoad?.slots || [], arcSlots, kuvaBonus, effAbil, isWf ? resolveShardRows(c.archon_shards) : [], incarnon.eff, isWf ? shardStatEffects(c.archon_shards) : null, collectRivenExtraRows(modLoad?.slots || []), incarnon.sources)
    : '';
  // TOUJOURS tous les slots d'arcane (même vides), comme le rack de mods juste au-dessus —
  // l'arsenal montre tous les emplacements même en brouillon total.
  const arcRack = hasArcaneSlots ? arcRackHTML(arcSlots, true) : '';
  // Arcanes + Archon shards NICHÉS DANS la colonne du rack (`.mrack-wrap`), PAS en `.arack-row` après
  // le `.mods-flex`. Raison (mesurée au pixel, arsenal ET joueur) : une `.arack-row` sœur suit la
  // colonne la PLUS HAUTE du flex = la colonne de stats (`.bstat` capé ~520px + scroll interne), bien
  // plus haute que le rack (~346px) → les arcanes « flottent » ~200px SOUS le rack (grand vide). En
  // les plaçant DANS `.mrack-wrap`, ils se collent sous le rack (couronne serrée : arcanes puis arc
  // de shards), la colonne de stats s'étirant librement à gauche. Centrés dans les 640px du rack, donc
  // même position horizontale qu'avant. shards = `.shard-field` (arc, marge négative pour nicher sous
  // les arcanes), read-only ; peints par paintCrystal après insertion (cf. renderPublicConfigTabs).
  const arcInRack = arcRack
    ? `<div class="arack-col arack-inrack"><div class="arack-head">Arcanes</div><div class="arack-wrap">${arcRack}</div></div>`
    : '';
  const shardInRack = (isWf && (c.archon_shards || []).some((s) => s))
    ? `<div class="field full shard-field ro shard-inrack"><div class="arack-col shard-col">${shardRailHTML(c.archon_shards || [])}</div></div>`
    : '';
  // Bloc Mods calqué sur l'éditeur d'arsenal : entête « Mods » pleine largeur, puis `.mods-flex`
  // (stats 300px à gauche + rack 640px à droite). Lecture seule (pas de Reset/Reactor).
  const rackCol = (modRack || arcInRack || shardInRack)
    ? `<div class="mrack-wrap">${modRack}${arcInRack}${shardInRack}</div>` : '';
  const modsBlock = (modRack || statsPanel || arcInRack || shardInRack) ? `<div class="field full mods-field">
      <div class="mods-field-head"><span>Mods</span></div>
      <div class="mods-flex${isWf ? ' mf-frame' : ''}">
        ${statsPanel ? `<aside class="bstat-wrap" aria-label="Build stats">${statsPanel}</aside>` : ''}
        ${rackCol}
      </div>
    </div>` : '';
  return `<div class="pbuild-cfg status-${statusCls}">
    <div class="pbuild-cfg-head">
      <span class="cdot ${c.up_to_date ? 'ok' : 'out'}" data-tip="${c.up_to_date ? 'up to date' : 'needs update'}"></span>
      <span class="pbuild-cfg-name">${esc(c.name)}</span>
      <span class="pill ${statusCls}">${statusTxt}</span>
      <span class="pbuild-cfg-ver">${c.build_version ? `v ${esc(c.build_version)}` : '—'}</span>
    </div>
    ${role}${link}${tagRow}${incRow}${helm}${modsBlock}
  </div>`;
}
// Modulaires d'un profil public (read-only) : même grammaire de carte que l'arsenal du dossier,
// avec la chaîne d'assemblage. Clic → modal de build read-only (réutilise openPublicBuild en
// façonnant l'objet : pas une Warframe → ni helminth/shards/incarnon).
function publicModularCardFor(m) {
  const meta = MODULAR_KINDS[m.kind] || { label: m.kind };
  const hasBuilds = (m.configs?.list || []).length > 0;
  const card = document.createElement('article');
  card.className = 'card owned mod-card' + (hasBuilds ? ' player-clickable' : ' player-ro');
  card.appendChild(imgTile({ name: m.name, image_name: m.image_name }));
  const body = document.createElement('div'); body.className = 'card-body';
  const extra = cardExtra({ owned: true, slot: 'Modular', is_incarnon: false, configs: m.configs });
  body.innerHTML = `
    <div class="card-name">${esc(m.name)}<span class="mod-kind-badge">${esc(meta.label)}</span></div>
    ${modChainCompact(m.parts)}
    ${extra}`;
  card.appendChild(body);
  if (hasBuilds) card.addEventListener('click', () => openPublicBuild({
    name: m.name, category: meta.label, type: null, mastery_req: 0, slot: 'Modular',
    is_prime: false, image_name: m.image_name, configs: m.configs,
  }));
  return card;
}
// Slot « Modular » du profil visité : rendu dans la grille d'arsenal (read-only). Données mises
// en cache au premier chargement, puis filtrées côté client (type / recherche / statut de build)
// via la même `modularPasses` que l'arsenal du propriétaire.
async function loadPlayerModular() {
  if (!playerModularCache) {
    const data = await api(`/api/players/${encodeURIComponent(playerView.username)}/modular`);
    playerModularCache = data.items;
  }
  const items = playerModularCache.filter((m) => modularPasses(m, playerView, false));
  const wrap = $('#playerCatalog'); wrap.innerHTML = '';
  $('#playerCatalogEmpty').hidden = items.length > 0;
  for (const m of items) wrap.appendChild(publicModularCardFor(m));
}

$('#pbuildClose').addEventListener('click', closePlayerBuild);
playerBuildModal.addEventListener('click', (e) => { if (e.target === playerBuildModal) closePlayerBuild(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !playerBuildModal.hidden) closePlayerBuild(); });

async function loadPlayerHelminth() {
  try {
    const { abilities } = await api(`/api/players/${encodeURIComponent(playerView.username)}/helminth`);
    const wrap = $('#playerHelminth'); wrap.innerHTML = '';
    $('#playerHelminthEmpty').hidden = abilities.length > 0;
    for (const a of abilities) wrap.append(playerHelminthCard(a));
  } catch (e) { toast(e.message); }
}

function playerHelminthCard(a) {
  const el = document.createElement('article');
  el.className = 'card hcard owned player-ro';
  el.appendChild(imgTile(a));
  const body = document.createElement('div'); body.className = 'card-body';
  body.innerHTML = `<div class="card-name">${esc(a.name)}</div>${helmAbilityHTML(a.chosen_ability, a.ability_data)}`;
  el.appendChild(body);
  return el;
}

// Railjack d'un profil public : MÊME vue que la page Railjack (schéma + stations cliquables +
// systèmes) mais en LECTURE SEULE. État 100 % LOCAL (prj*) : on ne touche jamais rjConfig/
// rjCatalog ni la sauvegarde → aucun risque d'écrire la config d'autrui sur SON propre compte.
let prjConfig = null, prjCatalog = null, prjSelected = null;
const prjNodeEls = {}, prjCompEls = {};
const prjArm = (k) => (prjConfig.armaments && prjConfig.armaments[k]) || null;
const prjComp = (k) => (prjConfig.components && prjConfig.components[k]) || null;
const prjCrew = (i) => (prjConfig.crew && prjConfig.crew[i]) || null;
const prjRole = (k) => prjCatalog.roles.find((r) => r.key === k) || null;
const prjCompSum = (comp) => prjCatalog.competencies.reduce((s, c) => s + (comp?.[c.key] || 0), 0);
const prjCrewFilled = (c) => !!(c && (c.name || c.role || prjCompSum(c.comp) > 0));
function prjIsSelected(sel) {
  if (!prjSelected || !sel || prjSelected.type !== sel.type) return false;
  return sel.type === 'crew' ? prjSelected.idx === sel.idx : prjSelected.key === sel.key;
}

async function loadPlayerRailjack() {
  const pane = $('#playerRailjackPane');
  try {
    const data = await api(`/api/players/${encodeURIComponent(playerView.username)}/railjack`);
    prjConfig = data.config; prjCatalog = data.catalog; prjSelected = null;
    for (const k in prjNodeEls) delete prjNodeEls[k];
    for (const k in prjCompEls) delete prjCompEls[k];
    const empty = !Object.values(prjConfig.armaments).some(Boolean)
      && !Object.values(prjConfig.components).some(Boolean) && !prjConfig.crew.some(prjCrewFilled);
    if (empty) { pane.innerHTML = '<p class="empty">No Railjack on record.</p>'; return; }
    pane.innerHTML = `
      <div class="player-rj">
        <div class="rj-head"><span class="rj-eyebrow">◇ Tactical overview</span></div>
        <div class="rj-console">
          <div class="rj-stage" id="prjStage">${rjShipMarkup()}<div class="rj-nodes" id="prjNodes"></div></div>
          <div class="rj-side">
            <aside class="rj-panel" id="prjPanel" aria-live="polite"></aside>
            <div class="rj-systems"><div class="rj-systems-head">Ship systems</div><div class="rj-systems-row" id="prjSystems"></div></div>
          </div>
        </div>
      </div>`;
    const host = $('#prjNodes');
    RJ_NODES.forEach((n, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'rj-node ' + (n.type === 'crew' ? 'rj-crew' : 'rj-arm');
      b.style.left = n.x + '%'; b.style.top = n.y + '%'; b.style.setProperty('--i', i);
      b.addEventListener('click', () => prjSelect(n.type === 'crew' ? { type: 'crew', idx: n.idx } : { type: 'arm', key: n.key }));
      prjNodeEls[n.id] = b; host.appendChild(b); prjPaintNode(n);
    });
    const sys = $('#prjSystems');
    prjCatalog.compSlots.forEach((slot) => {
      const c = document.createElement('button'); c.type = 'button'; c.className = 'rj-sys';
      c.addEventListener('click', () => prjSelect({ type: 'comp', key: slot.key }));
      prjCompEls[slot.key] = c; sys.appendChild(c); prjPaintComp(slot.key);
    });
    const stage = $('#prjStage');
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) requestAnimationFrame(() => stage.classList.add('rj-on'));
    else stage.classList.add('rj-on');
    prjRenderPanel();
  } catch (e) { toast(e.message); }
}

function prjPaintNode(n) {
  const el = prjNodeEls[n.id]; if (!el) return;
  let ic, tx, filled, aria;
  if (n.type === 'arm') {
    const slot = prjCatalog.armSlots.find((s) => s.key === n.key);
    const v = prjArm(n.key);
    filled = !!v; ic = v ? '◆' : '◇'; tx = v ? v.model : slot.label;
    aria = `${slot.label}: ${v ? rjArmLabel(v) : 'empty'}`;
  } else {
    const v = prjCrew(n.idx); const role = v && v.role ? prjRole(v.role) : null;
    filled = prjCrewFilled(v); ic = role ? role.code : (v && v.name ? '●' : '＋');
    tx = v && v.name ? v.name : (role ? role.key : `Crew ${RJ_ROMAN[n.idx]}`);
    aria = `Crew ${RJ_ROMAN[n.idx]}: ${filled ? `${role ? role.key : 'unassigned'}${v.name ? ' — ' + v.name : ''}` : 'empty'}`;
  }
  el.classList.toggle('filled', filled);
  el.classList.toggle('active', prjIsSelected(n.type === 'crew' ? { type: 'crew', idx: n.idx } : { type: 'arm', key: n.key }));
  el.title = aria; el.setAttribute('aria-label', aria);
  el.innerHTML = `<span class="rj-node-ic">${esc(ic)}</span><span class="rj-node-tx">${esc(tx)}</span>`;
}
function prjPaintComp(key) {
  const el = prjCompEls[key]; if (!el) return;
  const slot = prjCatalog.compSlots.find((s) => s.key === key); const v = prjComp(key);
  el.classList.toggle('filled', !!v);
  el.classList.toggle('active', prjIsSelected({ type: 'comp', key }));
  el.innerHTML = `<span class="rj-sys-name">${esc(slot.label)}</span>`
    + (v ? `<span class="rj-sys-val">${esc(v.house)} · MK ${esc(v.mk)}</span>` : `<span class="rj-sys-val off">Not installed</span>`);
}
function prjSelect(sel) {
  prjSelected = prjIsSelected(sel) ? null : sel; // re-clic = referme
  RJ_NODES.forEach(prjPaintNode);
  Object.keys(prjCompEls).forEach(prjPaintComp);
  prjRenderPanel();
}
function prjRenderPanel() {
  const p = $('#prjPanel'); if (!p) return;
  if (!prjSelected) return rjRenderSummary(p, prjConfig, prjCatalog, { readonly: true });
  if (prjSelected.type === 'arm') return prjRenderArmDetail(p, prjSelected.key);
  if (prjSelected.type === 'comp') return prjRenderCompDetail(p, prjSelected.key);
  if (prjSelected.type === 'crew') return prjRenderCrewDetail(p, prjSelected.idx);
}
function prjRenderArmDetail(p, key) {
  const slot = prjCatalog.armSlots.find((s) => s.key === key);
  const v = prjArm(key);
  const model = v ? slot.models.find((m) => m.name === v.model) : null;
  p.className = 'rj-panel rj-edit';
  p.innerHTML = `
    <div class="rj-edit-head"><span class="rj-edit-kicker">Armament</span>
      <h3 class="rj-panel-h">${esc(slot.label)}</h3><p class="rj-edit-sub">${esc(slot.sub)}</p></div>
    ${v ? `<div class="rj-ro-fit"><span class="rj-ro-model">${esc(v.model)}</span>${v.mk ? `<span class="rj-ro-tag">${esc(v.house)} · MK ${esc(v.mk)}</span>` : ''}</div>${model ? `<p class="rj-model-desc">${esc(model.desc)}</p>` : ''}`
      : '<p class="rj-model-desc">No weapon fitted in this mount.</p>'}`;
}
function prjRenderCompDetail(p, key) {
  const slot = prjCatalog.compSlots.find((s) => s.key === key);
  const v = prjComp(key);
  const h = v && v.house ? prjCatalog.houses.find((x) => x.key === v.house) : null;
  p.className = 'rj-panel rj-edit';
  p.innerHTML = `
    <div class="rj-edit-head"><span class="rj-edit-kicker">Ship system</span>
      <h3 class="rj-panel-h">${esc(slot.label)}</h3><p class="rj-edit-sub">${esc(slot.sub)}</p></div>
    ${v ? `<div class="rj-ro-fit"><span class="rj-ro-model">${esc(v.house)}</span><span class="rj-ro-tag">MK ${esc(v.mk)}</span></div>${h ? `<p class="rj-model-desc">${esc(h.desc)}</p>` : ''}`
      : '<p class="rj-model-desc">Not installed.</p>'}`;
}
function prjRenderCrewDetail(p, idx) {
  const c = prjCrew(idx);
  const role = c && c.role ? prjRole(c.role) : null;
  const trait = c && c.trait ? (prjCatalog.traits || []).find((t) => t.key === c.trait) : null;
  const rows = prjCatalog.competencies.map((comp) => {
    const val = c?.comp?.[comp.key] || 0;
    const pips = Array.from({ length: prjCatalog.compMax }, (_, k) => `<span class="rj-mini-pip${k < val ? ' on' : ''}"></span>`).join('');
    return `<div class="rj-ro-comp"><span class="rj-ro-comp-lab">${esc(comp.label)}</span><span class="rj-mini-pips">${pips}</span></div>`;
  }).join('');
  p.className = 'rj-panel rj-edit';
  p.innerHTML = `
    <div class="rj-edit-head"><span class="rj-edit-kicker">Crew station ${RJ_ROMAN[idx]}</span>
      <h3 class="rj-panel-h">${esc(c && c.name ? c.name : 'Empty station')}</h3>
      ${role ? `<p class="rj-edit-sub">${esc(role.key)} — ${esc(role.desc)}</p>` : ''}</div>
    <div class="rj-comp-head"><span class="rj-field-lab">Competencies</span><span class="rj-comp-total">Σ ${prjCompSum(c?.comp)}</span></div>
    <div class="rj-ro-comps">${rows}</div>
    ${trait ? `<div class="rj-traits"><span class="rj-field-lab">Elite trait</span>
      <ul class="rj-trait-list"><li>${esc(trait.text)}</li></ul></div>` : ''}`;
}

// ============ PANNEAUX ADMIN (profil consulté en tant qu'admin, is_public contourné) ============
// Lecture seule, aucune écriture — dump compact du contenu, pas une réplique de l'UI éditable de
// ces onglets (interactions/état localStorage de ces onglets appartiennent à LEUR session, on ne
// les réutilise pas ici pour ne rien risquer de mélanger avec la collection de l'admin lui-même).

async function loadPlayerMods() {
  const pane = $('#playerModsPane'); pane.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const { categories, mods } = await api(`/api/players/${encodeURIComponent(playerView.username)}/mods`);
    const owned = mods.filter((m) => m.owned);
    if (!owned.length) { pane.innerHTML = '<p class="empty">No mods collected.</p>'; return; }
    const byCat = new Map(categories.map((c) => [c.key, []]));
    for (const m of owned) for (const c of m.categories) byCat.get(c)?.push(m);
    pane.innerHTML = `<p class="padm-summary">${owned.length}/${mods.length} mods collected</p>` +
      categories.filter((c) => (byCat.get(c.key) || []).length).map((c) => {
        const list = byCat.get(c.key);
        return `<div class="padm-group"><h4>${esc(c.label)} <span class="padm-count">${list.length}</span></h4>
          <div class="padm-chips">${list.map((m) => `<span class="padm-chip${m.maxed ? ' is-maxed' : ''}">${esc(m.name)}</span>`).join('')}</div></div>`;
      }).join('');
  } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

async function loadPlayerArcanes() {
  const pane = $('#playerArcanesPane'); pane.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const { categories, arcanes } = await api(`/api/players/${encodeURIComponent(playerView.username)}/arcanes`);
    const owned = arcanes.filter((a) => a.rank != null);
    if (!owned.length) { pane.innerHTML = '<p class="empty">No arcanes collected.</p>'; return; }
    const byCat = new Map(categories.map((c) => [c.key, []]));
    for (const a of owned) byCat.get(a.category)?.push(a);
    pane.innerHTML = `<p class="padm-summary">${owned.length}/${arcanes.length} arcanes collected</p>` +
      categories.filter((c) => (byCat.get(c.key) || []).length).map((c) => {
        const list = byCat.get(c.key);
        return `<div class="padm-group"><h4>${esc(c.label)} <span class="padm-count">${list.length}</span></h4>
          <div class="padm-chips">${list.map((a) => `<span class="padm-chip${a.rank >= a.max_rank ? ' is-maxed' : ''}">${esc(a.name)} <b>${a.rank}/${a.max_rank}</b></span>`).join('')}</div></div>`;
      }).join('');
  } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

async function loadPlayerRivens() {
  const pane = $('#playerRivensPane'); pane.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const { items } = await api(`/api/players/${encodeURIComponent(playerView.username)}/rivens`);
    if (!items.length) { pane.innerHTML = '<p class="empty">No rivens on record.</p>'; return; }
    pane.innerHTML = `<div class="padm-rivens">${items.map((r) => {
      const grade = r.grade ? `<span class="padm-rv-grade g-${r.grade.grade.toLowerCase()}">${esc(r.grade.grade)}</span><span class="padm-rv-pct">${Math.round((r.grade.quality || 0) * 100)}%</span>` : '<span class="padm-rv-grade">—</span>';
      return `<div class="padm-rv-row">${grade}
        <div class="padm-rv-body"><span class="padm-rv-name">${esc(r.riven_name || r.type_label)}</span>
        <span class="padm-rv-weapon">${esc(r.weapon_name || 'Unassigned')}</span></div></div>`;
    }).join('')}</div>`;
  } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

async function loadPlayerLoadouts() {
  const pane = $('#playerLoadoutsPane'); pane.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const { items } = await api(`/api/players/${encodeURIComponent(playerView.username)}/loadouts`);
    if (!items.length) { pane.innerHTML = '<p class="empty">No loadouts saved.</p>'; return; }
    pane.innerHTML = items.map((l) => `<div class="padm-group"><h4>${esc(l.name)} <span class="padm-count">${l.filled}/${l.total}</span></h4>
      <div class="padm-chips">${l.slots.filter((s) => s.item).map((s) => `<span class="padm-chip">${esc(s.label)}: ${esc(s.item.name)}${s.config ? ` · ${esc(s.config.name)}` : ''}</span>`).join('')}</div></div>`).join('');
  } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

async function loadPlayerTasks() {
  const pane = $('#playerTasksPane'); pane.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const { tasks, state } = await api(`/api/players/${encodeURIComponent(playerView.username)}/tasks`);
    pane.innerHTML = ['daily', 'weekly', 'other'].map((cat) => {
      const list = tasks[cat] || [];
      if (!list.length) return '';
      const done = list.filter((t) => state[t.id]?.checked).length;
      return `<div class="padm-group"><h4>${cat[0].toUpperCase()}${cat.slice(1)} <span class="padm-count">${done}/${list.length}</span></h4>
        <div class="padm-list">${list.map((t) => `<div class="padm-lrow${state[t.id]?.checked ? ' is-done' : ''}"><span class="padm-check">${state[t.id]?.checked ? '✓' : '·'}</span>${esc(t.text)}</div>`).join('')}</div></div>`;
    }).join('');
  } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

async function loadPlayerGoals() {
  const pane = $('#playerGoalsPane'); pane.innerHTML = '<p class="empty">Loading…</p>';
  try {
    const { goals } = await api(`/api/players/${encodeURIComponent(playerView.username)}/goals`);
    if (!goals.length) { pane.innerHTML = '<p class="empty">No goals on record.</p>'; return; }
    pane.innerHTML = ['todo', 'in_progress', 'done'].map((st) => {
      const list = goals.filter((g) => g.status === st);
      if (!list.length) return '';
      const label = st === 'todo' ? 'To do' : st === 'in_progress' ? 'In progress' : 'Done';
      return `<div class="padm-group"><h4>${label} <span class="padm-count">${list.length}</span></h4>
        <div class="padm-list">${list.map((g) => `<div class="padm-lrow"><b>${esc(g.title)}</b> <span class="padm-tag">${esc(g.priority)}</span> <span class="padm-tag">${esc(g.horizon)}</span>${g.progress.total ? ` <span class="padm-count">${g.progress.done}/${g.progress.total} steps</span>` : ''}</div>`).join('')}</div></div>`;
    }).join('');
  } catch (e) { pane.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
}

$('#playerSearch').addEventListener('input', (e) => renderPlayerGrid(e.target.value));
$('#playerBack').addEventListener('click', () => backToDirectory());
$('#playerSectionSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $$('#playerSectionSeg button').forEach((x) => x.classList.toggle('on', x === b));
  const v = b.dataset.v;
  $('#playerArsenalPane').hidden = v !== 'arsenal';
  $('#playerHelminthPane').hidden = v !== 'helminth';
  $('#playerRailjackPane').hidden = v !== 'railjack';
  $('#playerModsPane').hidden = v !== 'mods';
  $('#playerArcanesPane').hidden = v !== 'arcanes';
  $('#playerRivensPane').hidden = v !== 'rivens';
  $('#playerLoadoutsPane').hidden = v !== 'loadouts';
  $('#playerTasksPane').hidden = v !== 'tasks';
  $('#playerGoalsPane').hidden = v !== 'goals';
  if (v === 'helminth' && !playerView.loaded.helminth) { playerView.loaded.helminth = true; loadPlayerHelminth(); }
  if (v === 'railjack' && !playerView.loaded.railjack) { playerView.loaded.railjack = true; loadPlayerRailjack(); }
  if (v === 'mods' && !playerView.loaded.mods) { playerView.loaded.mods = true; loadPlayerMods(); }
  if (v === 'arcanes' && !playerView.loaded.arcanes) { playerView.loaded.arcanes = true; loadPlayerArcanes(); }
  if (v === 'rivens' && !playerView.loaded.rivens) { playerView.loaded.rivens = true; loadPlayerRivens(); }
  if (v === 'loadouts' && !playerView.loaded.loadouts) { playerView.loaded.loadouts = true; loadPlayerLoadouts(); }
  if (v === 'tasks' && !playerView.loaded.tasks) { playerView.loaded.tasks = true; loadPlayerTasks(); }
  if (v === 'goals' && !playerView.loaded.goals) { playerView.loaded.goals = true; loadPlayerGoals(); }
});
// Segments de filtre du profil (mêmes filtres que l'arsenal classique).
function wirePlayerSeg(id, key) {
  $(id).addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$(`${id} button`).forEach((x) => x.classList.toggle('on', x === b));
    playerView[key] = b.dataset.v; loadPlayerArsenal();
  });
}
wirePlayerSeg('#playerPrimeSeg', 'prime');
wirePlayerSeg('#playerWeaponTypeSeg', 'weaponType');
wirePlayerSeg('#playerCompanionTypeSeg', 'companionType');
wirePlayerSeg('#playerModularKind', 'modularKind');
wirePlayerSeg('#playerConfigStatusSeg', 'configStatus');
$('#playerSlotSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $$('#playerSlotSeg button').forEach((x) => x.classList.toggle('on', x === b));
  const v = b.dataset.v;
  playerView.slot = v;
  const isWeapon = v === 'Weapon', isCompanion = v === 'Companion', isWarframe = !v || v === 'Warframe', isModular = v === 'Modular';
  $('#playerWeaponTypeSeg').classList.toggle('hidden', !isWeapon);
  $('#playerCompanionTypeSeg').classList.toggle('hidden', !isCompanion);
  $('#playerModularKind').classList.toggle('hidden', !isModular);
  // Les modulaires n'ont ni variante Prime ni Helminth/Shards : on masque ces filtres.
  $('#playerPrimeSeg').classList.toggle('hidden', isModular);
  $('#playerFilterHelminth').closest('label').classList.toggle('hidden', !isWarframe);
  $('#playerFilterShards').closest('label').classList.toggle('hidden', !isWarframe);
  // Réinitialise les sous-filtres devenus hors de portée.
  if (!isWeapon) { playerView.weaponType = ''; $$('#playerWeaponTypeSeg button').forEach((x) => x.classList.toggle('on', x.dataset.v === '')); }
  if (!isCompanion) { playerView.companionType = ''; $$('#playerCompanionTypeSeg button').forEach((x) => x.classList.toggle('on', x.dataset.v === '')); }
  if (!isModular) { playerView.modularKind = ''; $$('#playerModularKind button').forEach((x) => x.classList.toggle('on', x.dataset.v === '')); }
  if (isModular) { playerView.prime = ''; $$('#playerPrimeSeg button').forEach((x) => x.classList.toggle('on', x.dataset.v === '')); }
  if (!isWarframe) { playerView.helminth = false; playerView.shards = false; $('#playerFilterHelminth').checked = false; $('#playerFilterShards').checked = false; }
  loadPlayerArsenal();
});
$('#playerFilterHelminth').addEventListener('change', (e) => { playerView.helminth = e.target.checked; loadPlayerArsenal(); });
$('#playerFilterShards').addEventListener('change', (e) => { playerView.shards = e.target.checked; loadPlayerArsenal(); });
$('#playerArsenalSearch').addEventListener('input', debounce(() => { playerView.q = $('#playerArsenalSearch').value.trim(); loadPlayerArsenal(); }, 250));


// ============ PROFILE MENU (avatar + import) ============
const profileMenu = $('#profileMenu');
const glyphModal = $('#glyphModal');
let avatarsLoaded = false;
// Le menu Profile reste compact (carte + import). Cliquer l'avatar ouvre le sélecteur de
// glyphs dans un VRAI pop-up (modal plein écran) où les ~230 glyphs respirent vraiment.
function closeProfileMenu() { profileMenu.hidden = true; $('#profileBtn').setAttribute('aria-expanded', 'false'); }
function openGlyphModal() { closeProfileMenu(); glyphModal.hidden = false; loadAvatars(); $('#avatarSearch').focus(); }
function closeGlyphModal() { glyphModal.hidden = true; }
// L'avatar = nom de fichier d'un glyph (servi via /img/) ; sinon, initiale du pseudo. Posé
// sur le rond du bouton (header) ET le grand rond éditable de la carte (qui garde son overlay
// ✎ → l'initiale va dans un span dédié, jamais en textContent du bouton).
function renderProfileAvatar() {
  const av = state.user && state.user.avatar;
  // Un invité porte un pseudo technique (guest-xxxx) : on affiche « Guest » à la place.
  const name = (state.user && state.user.is_guest) ? 'Guest' : ((state.user && state.user.username) || '');
  const letter = (name || '?').charAt(0).toUpperCase();
  const url = av ? `url("${IMG_BASE}${encodeURIComponent(av)}")` : 'none';
  const hdr = $('#profileAva');
  hdr.style.backgroundImage = url; hdr.textContent = av ? '' : letter;
  $('#avatarEditBtn').style.backgroundImage = url;
  $('#avatarEditLetter').textContent = av ? '' : letter;
  $('#profileName').textContent = name;
  $('#profileIdName').textContent = name;
  $('#publicToggle').checked = !!(state.user && state.user.is_public);
  $('#hideExcalPrimeToggle').checked = !!(state.user && state.user.hide_excalibur_prime);
}
let glyphList = [];
async function loadAvatars() {
  if (avatarsLoaded) return; avatarsLoaded = true;
  try {
    const { avatars } = await api('/api/avatars');
    glyphList = avatars || [];
    renderAvatarGrid('');
  } catch (e) { avatarsLoaded = false; $('#avatarGrid').textContent = e.message; }
}
// Grille des glyphs, filtrée par la recherche (par nom). La sélection courante est surlignée.
function renderAvatarGrid(q) {
  const grid = $('#avatarGrid'); grid.innerHTML = '';
  const cur = state.user && state.user.avatar;
  const ql = (q || '').trim().toLowerCase();
  const items = ql ? glyphList.filter((a) => a.name.toLowerCase().includes(ql)) : glyphList;
  if (!items.length) { const p = document.createElement('p'); p.className = 'avatar-loading'; p.textContent = 'No glyph matches.'; grid.append(p); return; }
  const frag = document.createDocumentFragment();
  for (const a of items) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'avatar-cell'; b.title = a.name; b.dataset.img = a.image;
    if (a.image === cur) b.classList.add('on');
    const img = document.createElement('img');
    img.src = IMG_BASE + encodeURIComponent(a.image); img.alt = a.name; img.loading = 'lazy';
    b.append(img);
    b.addEventListener('click', () => setAvatar(a.image));
    frag.append(b);
  }
  grid.append(frag);
}
async function setAvatar(imageName) {
  try {
    await api('/api/profile/avatar', { method: 'PUT', body: { avatar: imageName } });
    if (state.user) state.user.avatar = imageName;
    renderProfileAvatar();
    closeGlyphModal();
    toast('Profile glyph updated');
  } catch (e) { toast(e.message); }
}
$('#profileBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = profileMenu.hidden;
  profileMenu.hidden = !willOpen;
  $('#profileBtn').setAttribute('aria-expanded', String(willOpen));
});
$('#avatarEditBtn').addEventListener('click', openGlyphModal);
$('#glyphClose').addEventListener('click', closeGlyphModal);
glyphModal.addEventListener('click', (e) => { if (e.target === glyphModal) closeGlyphModal(); });
document.addEventListener('click', (e) => { if (!e.target.closest('.profile-wrap')) closeProfileMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!glyphModal.hidden) closeGlyphModal();
  else if (!profileMenu.hidden) closeProfileMenu();
});
$('#avatarSearch').addEventListener('input', (e) => renderAvatarGrid(e.target.value));

// ============ STATUS EFFECTS CHEAT SHEET (bouton dans l'éditeur de build) ============
const statusCodexModal = $('#statusCodexModal');
let statusCodexRendered = false;
function openStatusCodex() {
  if (!statusCodexRendered) { mountStatusCodex($('#statusCodexBody')); statusCodexRendered = true; }
  statusCodexModal.hidden = false;
}
function closeStatusCodex() { statusCodexModal.hidden = true; }
$('#statusCodexClose').addEventListener('click', closeStatusCodex);
$('#statusCodexOpenTab').addEventListener('click', () => window.open('/status-codex.html', '_blank', 'noopener'));
statusCodexModal.addEventListener('click', (e) => { if (e.target === statusCodexModal) closeStatusCodex(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !statusCodexModal.hidden) closeStatusCodex(); });
// Bascule public/privé : agit sur SON profil ; rétabli si le serveur refuse.
$('#publicToggle').addEventListener('change', async (e) => {
  const want = e.target.checked;
  try {
    const r = await api('/api/profile/visibility', { method: 'PUT', body: { public: want } });
    if (state.user) state.user.is_public = r.is_public;
    toast(want ? 'Profile is now public' : 'Profile is now private');
  } catch (err) { e.target.checked = !want; toast(err.message); }
});
// Masque/révèle Excalibur Prime partout (grille Arsenal, Home, compteurs) : le serveur est la
// source de vérité (buildCatalog/home.mjs) → on rafraîchit les vues déjà chargées pour qu'il
// disparaisse/réapparaisse sans reload complet.
$('#hideExcalPrimeToggle').addEventListener('change', async (e) => {
  const want = e.target.checked;
  try {
    const r = await api('/api/profile/hide-excalibur-prime', { method: 'PUT', body: { hide: want } });
    if (state.user) state.user.hide_excalibur_prime = r.hide_excalibur_prime;
    toast(want ? 'Excalibur Prime hidden' : 'Excalibur Prime shown again');
    refreshStats();
    if ($('#view-home')?.classList.contains('active')) loadHome();
    if ($('#view-arsenal')?.classList.contains('active')) loadCatalog();
  } catch (err) { e.target.checked = !want; toast(err.message); }
});

// ============ SUPPRESSION (données de jeu / compte entier) ============
// 2 actions distinctes, chacune sa propre modale de confirmation (confirmDialog, grammaire du
// site) : vider les données GARDE le compte (login/pseudo/avatar), supprimer le compte l'efface
// en entier et déconnecte. Un rechargement complet après coup est le plus sûr — bien plus simple
// et fiable que d'invalider un par un l'état propre à chaque onglet/feuille (Arsenal, Mods,
// Rivens, Loadouts, Railjack, Duviri…) qui ne se réévaluent normalement qu'à l'activation.
$('#wipeDataBtn').addEventListener('click', async () => {
  closeProfileMenu();
  const ok = await confirmDialog(
    'Delete ALL your game data — arsenal, mods, arcanes, rivens, loadouts, builds, Helminth, Railjack, Duviri progress, cosmetics, tasks & goals? Your account, login and profile settings are kept. This cannot be undone.',
    { title: 'Delete game data', confirmLabel: 'Delete data' },
  );
  if (!ok) return;
  try {
    await api('/api/profile/data', { method: 'DELETE' });
    toast('Game data deleted — reloading…');
    setTimeout(() => location.reload(), 700);
  } catch (e) { toast(e.message); }
});
$('#deleteAccountBtn').addEventListener('click', async () => {
  closeProfileMenu();
  const ok = await confirmDialog(
    'Permanently delete your account and everything in it? You will be logged out immediately. This cannot be undone.',
    { title: 'Delete account', confirmLabel: 'Delete account' },
  );
  if (!ok) return;
  try {
    await api('/api/profile', { method: 'DELETE' });
    location.reload();
  } catch (e) { toast(e.message); }
});

// ============ IMPORT ARSENAL (profil public Warframe) ============
// Coche la possession depuis le profil public (sans identifiants) : account ID → fetch
// serveur, ou collage du JSON en repli. N'enlève jamais rien (import additif côté serveur).
const importModal = $('#importModal');
let importPlatform = 'pc';
// Hôtes du profil public par plateforme (miroir de WF_PROFILE_HOSTS côté serveur) — sert
// seulement à construire le lien « ouvrir mon profil » du repli « coller le JSON ».
const IMPORT_HOSTS = { pc: 'https://api.warframe.com', ps4: 'https://api-ps4.warframe.com', xb1: 'https://api-xb1.warframe.com', swi: 'https://api-swi.warframe.com', ios: 'https://api-ios.warframe.com' };
// Lien direct vers le JSON du profil : n'apparaît que si un account ID valide est saisi.
function updateProfileLink() {
  const link = $('#impProfileLink');
  const id = $('#impAccountId').value.trim();
  if (/^[a-f0-9]{24}$/i.test(id)) {
    link.href = `${IMPORT_HOSTS[importPlatform] || IMPORT_HOSTS.pc}/cdn/getProfileViewingData.php?playerId=${id}`;
    link.hidden = false;
  } else { link.hidden = true; }
}
function openImport() {
  $('#impMsg').hidden = true; $('#impResult').hidden = true;
  // Un account ID est permanent : saisi une fois, l'app le retient (pré-rempli ensuite).
  const savedId = localStorage.getItem('importAccountId');
  if (savedId && !$('#impAccountId').value) $('#impAccountId').value = savedId;
  const savedPlat = localStorage.getItem('importPlatform');
  if (savedPlat && IMPORT_HOSTS[savedPlat]) {
    importPlatform = savedPlat;
    [...$('#impPlatform').children].forEach((x) => x.classList.toggle('on', x.dataset.v === savedPlat));
  }
  updateProfileLink();
  importModal.hidden = false; $('#impAccountId').focus();
}
function closeImport() { importModal.hidden = true; }
$('#importClose').addEventListener('click', closeImport);
importModal.addEventListener('click', (e) => { if (e.target === importModal) closeImport(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !importModal.hidden) closeImport(); });
// Le bouton d'import vit désormais dans le menu Profile (header) ; on ferme le menu en l'ouvrant.
$('#importBtn').addEventListener('click', () => { closeProfileMenu(); openImport(); });
$('#impPlatform').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  importPlatform = b.dataset.v;
  [...e.currentTarget.children].forEach((x) => x.classList.toggle('on', x === b));
  updateProfileLink();
});
$('#impAccountId').addEventListener('input', updateProfileLink);

const IMPORT_CAT_LABELS = { Warframe: 'Warframes', Primary: 'Primary', Secondary: 'Secondary', Melee: 'Melee', Archwing: 'Archwing', Sentinel: 'Sentinels', Pet: 'Companions', Amp: 'Amps', Necramech: 'Necramechs', Exalted: 'Exalted' };
function importError(msg) { const m = $('#impMsg'); m.textContent = msg; m.hidden = false; }
// Revue d'import : le profil public liste tout ce qui a compté pour la maîtrise (y compris des
// objets vendus depuis) sans drapeau « possédé maintenant ». On présente donc les candidats dans
// un POP-UP dédié (`#reviewModal`) — beaucoup d'items à gérer → grille multi-colonnes, recherche,
// tout cocher/décocher, pied collant. L'utilisateur décoche ce qu'il n'a plus, puis seuls les
// items cochés sont ajoutés (/api/import/apply). Rien n'est écrit avant validation.
const reviewModal = $('#reviewModal');
const reviewList = $('#reviewList');
// La même modale sert 2 sources d'import (profil public vs fichier d'inventaire complet) : ce
// drapeau dit au bouton Apply quelle fonction appeler — les 2 flux partagent le shell (recherche,
// tout cocher/décocher, groupes repliables) mais pas la logique d'application.
let reviewKind = 'profile';
// Pas de candidat (tout déjà possédé / aucun match) → petit message dans le modal d'import.
function importEmpty(r) {
  const result = $('#impResult'); result.innerHTML = '';
  const p = document.createElement('p'); p.className = 'ir-empty';
  p.textContent = r.matched ? 'Everything on this profile is already in your arsenal.' : 'No catalog items matched this profile.';
  result.append(p); result.hidden = false;
}
// Recalcule le compteur live, l'état du bouton, et l'état (coché/indéterminé) des « tout cocher ».
function reviewUpdate() {
  const total = reviewList.querySelectorAll('.ir-chk').length;
  const checked = reviewList.querySelectorAll('.ir-chk:checked').length;
  $('#reviewCount').textContent = `${checked} of ${total} selected`;
  const apply = $('#reviewApply');
  apply.textContent = checked
    ? (reviewKind === 'inventory' ? `Apply ${checked} change${checked === 1 ? '' : 's'}` : `Add ${checked} item${checked === 1 ? '' : 's'}`)
    : 'Nothing selected';
  apply.disabled = !checked;
  reviewList.querySelectorAll('.ir-group').forEach((sec) => {
    const boxes = [...sec.querySelectorAll('.ir-chk')];
    const on = boxes.filter((b) => b.checked).length;
    const ha = sec.querySelector('.ir-cat-all');
    ha.checked = on === boxes.length; ha.indeterminate = on > 0 && on < boxes.length;
  });
}
function renderReview(r) {
  reviewList.innerHTML = '';
  $('#reviewMeta').textContent = r.profileName ? `From ${r.profileName}` : 'From your public profile';
  $('#reviewHint').textContent = "This is everything you've mastered — it can include gear you've since sold. Untick what you no longer own; only ticked items get added, and nothing you already have is touched.";
  const sbits = [];
  if (r.alreadyOwned) sbits.push(`${r.alreadyOwned} already owned`);
  if (r.unmatched) sbits.push(`${r.unmatched} skipped`);
  $('#reviewSkip').textContent = sbits.join(' · ');

  const byCat = new Map();
  for (const c of (r.candidates || [])) { if (!byCat.has(c.category)) byCat.set(c.category, []); byCat.get(c.category).push(c); }
  const cats = [...byCat.keys()].sort((a, b) => byCat.get(b).length - byCat.get(a).length);
  const frag = document.createDocumentFragment();
  for (const cat of cats) {
    const sec = document.createElement('section'); sec.className = 'ir-group';
    const gh = document.createElement('div'); gh.className = 'ir-group-head';
    const label = IMPORT_CAT_LABELS[cat] || cat;
    const all = document.createElement('input'); all.type = 'checkbox'; all.className = 'ir-cat-all'; all.checked = true;
    all.setAttribute('aria-label', `Select all ${label}`);
    // Le nom + compteur + chevron = bouton d'accordéon (replie/déplie la catégorie)
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'ir-cat-toggle';
    const nm = document.createElement('span'); nm.className = 'ir-cat-name'; nm.textContent = label;
    const ct = document.createElement('span'); ct.className = 'ir-cat-count'; ct.textContent = byCat.get(cat).length;
    const car = document.createElement('span'); car.className = 'ir-cat-caret'; car.textContent = '▾'; car.setAttribute('aria-hidden', 'true');
    toggle.append(nm, ct, car);
    gh.append(all, toggle); sec.append(gh);
    // Même dropdown shadow que les autres barres sticky du site (cf. wireStickyShadow) — ici
    // `.ir-group-head` colle en haut de SON scroll interne (`#reviewList`, pas la page) : la
    // fonction n'a pas besoin d'adaptation, l'IntersectionObserver (root=viewport par défaut)
    // respecte déjà le clip de tout ancêtre `overflow:auto` traversé, `#reviewList` compris.
    wireStickyShadow(gh);
    const items = document.createElement('div'); items.className = 'review-items';
    for (const c of byCat.get(cat)) {
      const row = document.createElement('label'); row.className = 'ir-item';
      const chk = document.createElement('input'); chk.type = 'checkbox'; chk.className = 'ir-chk'; chk.checked = true; chk.dataset.id = c.id;
      const sp = document.createElement('span'); sp.className = 'ir-item-name'; sp.textContent = c.name; sp.title = c.name;
      row.append(chk, sp); items.append(row);
    }
    sec.append(items); frag.append(sec);
  }
  // Pas de groupe « Equipped mods » : le profil public Warframe n'expose AUCUN mod (vérifié sur
  // charge utile réelle — cf. profileOwnedUniqueNames, server.mjs). La possession de mods se
  // saisit à la main dans l'onglet Mods.
  reviewList.append(frag);
  $('#reviewSearch').value = '';
  reviewUpdate();
}
function openReview(r) { closeImport(); reviewKind = 'profile'; renderReview(r); reviewModal.hidden = false; }
function closeReview() { reviewModal.hidden = true; }
async function applyReview() {
  const ids = [...reviewList.querySelectorAll('.ir-chk:checked')].map((b) => Number(b.dataset.id));
  if (!ids.length) return;
  const apply = $('#reviewApply'); const old = apply.textContent; apply.disabled = true; apply.textContent = 'Adding…';
  try {
    const r = await api('/api/import/apply', { method: 'POST', body: { itemIds: ids } });
    // Bug réel corrigé (2026-09-18, signalé « les items new n'étaient pas tous au début de la
    // page ») : `catalogNewSeen`/`catalogNewSeenModular` gèlent le tri d'UN id dès sa 1ʳᵉ rencontre
    // dans la session (cf. leur commentaire plus haut) — un item déjà affiché AVANT cet import (donc
    // déjà figé "pas new") ne remontait jamais en tête même une fois fraîchement marqué `is_new` par
    // CET import, puisque `loadCatalog()` ci-dessous réutilise l'ancienne valeur gelée sans jamais la
    // revisiter. Un import est justement l'évènement qui DOIT rejouer le tri à froid (au même titre
    // qu'un vrai rechargement de page) — vider les 2 Maps juste avant force `loadCatalog()` à
    // recapturer l'état `is_new` réel de chaque id sur ce rendu.
    catalogNewSeen.clear(); catalogNewSeenModular.clear();
    await loadCatalog(); refreshStats();
    toast(r.applied ? `Added ${r.applied} item${r.applied === 1 ? '' : 's'}` : 'Already up to date');
    closeReview();
    // Pastille de notification (2026-09-12) : is_new n'est JAMAIS posé ailleurs qu'à l'import
    // (`applyOwnedItemIds`, routes/account.mjs) — sans ce refresh explicite, le point restait
    // éteint jusqu'au prochain login puisque `refreshNewBadgeDots` n'est sinon appelée qu'au
    // login ou sur `newbadges:cleared` (qui n'a rien à voir avec une APPARITION de badge).
    refreshNewBadgeDots();
  } catch (e) { toast(e.message); apply.disabled = false; apply.textContent = old; }
}

// ============ IMPORT INVENTORY FILE (dump d'inventaire authentifié complet) ============
// Bien plus riche que le profil public : mods/arcanes AVEC rang réel, et surtout les rivens en
// clair (décodés serveur depuis leur fingerprint brut). Réutilise le MÊME `#reviewModal` que
// l'import profil (recherche, tout cocher/décocher, groupes repliables) — seul le rendu des
// lignes et l'application changent (cf. `reviewKind`). Chaque candidat garde son domaine
// (`data-kind`) ; les mods/arcanes/rivens se retrouvent par INDEX dans `invScan` (pas d'id stable
// pour un riven avant sa création), les items par id catalogue comme le flux profil.
let invScan = null;
// Fichier BRUT parsé, conservé pour le RE-SCAN AUTOMATIQUE après application d'assemblages
// modulaires (cf. applyInvReview ci-dessous) — évite de redemander le fichier à l'utilisateur.
// `invChainDepth` compte les relances AUTOMATIQUES d'affilée (borne à 2, réinitialisé à chaque
// scan VOLONTAIRE de l'utilisateur, cf. #impInvRun) — évite une boucle si un scan ne se stabilise
// jamais (ne devrait pas arriver, filet de sécurité).
let invRawInventory = null;
let invChainDepth = 0;
// Railjack (2026-09-07, demandé « importer les éléments ajoutés au railjack ») : candidat UNIQUE
// (armements/composants/Plexus consolidés par le serveur, cf. resolveRailjackImport), pas une
// LISTE — contrairement à tous les autres groupes ci-dessous. Une seule ligne « tout ou rien »
// plutôt qu'un rayon de cases par armement/composant : le serveur fusionne déjà champ par champ
// (un armement/composant NON résolu par ce scan reste inchangé), il n'y a rien à cocher plus finement.
function railjackHasAnything(rj) {
  return !!(rj && (Object.keys(rj.armaments || {}).length || Object.keys(rj.components || {}).length
    || Object.keys((rj.plexus || {}).mods || {}).length || (Array.isArray(rj.crew) && rj.crew.some(Boolean))));
}
function railjackPartLabel(p) {
  return `${p.house && p.house !== 'Sigma' ? p.house + ' ' : ''}${p.model || ''}${p.mk ? ' Mk ' + p.mk : ''}`.trim();
}
function railjackSummary(rj) {
  const bits = [];
  if (rj.armaments.turret) bits.push(`Turret: ${railjackPartLabel(rj.armaments.turret)}`);
  if (rj.armaments.ordnance) bits.push(`Ordnance: ${railjackPartLabel(rj.armaments.ordnance)}`);
  const compNames = { reactor: 'Reactor', engines: 'Engines', shield: 'Shield', plating: 'Plating' };
  for (const [k, label] of Object.entries(compNames)) {
    const c = rj.components[k];
    if (c) bits.push(`${label}: ${c.house && c.house !== 'Sigma' ? c.house + ' ' : ''}Mk ${c.mk}`);
  }
  const modCount = Object.keys(rj.plexus.mods || {}).length;
  if (modCount) bits.push(`Plexus: ${modCount} mod${modCount === 1 ? '' : 's'}`);
  // Équipage (2026-09-07, rôle décodé le même jour via captures réelles — cf. RJ_ASSIGNED_ROLE,
  // src/inventory-import.mjs) : nom connu SEULEMENT pour les 2 Protoframes Jade Shadows, jamais
  // deviné pour un recrutement Ticker normal (compté mais anonyme dans ce résumé).
  const crewCount = (rj.crew || []).filter(Boolean).length;
  if (crewCount) {
    const named = (rj.crew || []).filter(Boolean).map((c) => (c.name || 'Unnamed') + (c.role ? ` (${c.role})` : ''));
    bits.push(`Crew: ${crewCount} member${crewCount === 1 ? '' : 's'} posted${named.length ? ` (${named.join(', ')})` : ''}`);
  }
  return bits.join(' · ') || 'Nothing new found';
}
const INV_REVIEW_GROUPS = [
  { key: 'item', label: 'Items', get: (r) => r.items.candidates, row: (c) => c.name },
  { key: 'mod', label: 'Mods', get: (r) => r.mods.candidates, row: (c) => c.name + (c.maxed ? ' · Maxed' : ' · Owned') },
  { key: 'arcane', label: 'Arcanes', get: (r) => r.arcanes.candidates, row: (c) => `${c.name} — Rank ${c.rank}/${c.maxRank}` },
  { key: 'riven', label: 'Rivens', get: (r) => r.rivens.candidates, row: (c) => c.unresolvedTarget
    ? `${c.weaponName} — ${c.typeLabel} riven, unresolved weapon (no stats — edit later to add them)`
    : `${c.weaponName} — ${c.typeLabel} riven, ${c.grade || '?'} (${c.rollPct == null ? '?' : c.rollPct}%)` },
  { key: 'cosmetic', label: 'Cosmetics', get: (r) => r.cosmetics.candidates, row: (c) => c.name },
  { key: 'glyph', label: 'Glyphs', get: (r) => r.glyphs.candidates, row: (c) => c.name },
  { key: 'honorific', label: 'Honoria', get: (r) => r.honorifics.candidates, row: (c) => c.name },
  { key: 'modular', label: 'Modular builds', get: (r) => r.modular.candidates, row: (c) => `${c.name} (${c.kindLabel})` },
  { key: 'kuvaBonus', label: 'Valence bonus', get: (r) => r.kuvaBonus.candidates, row: (c) => `${c.name} — ${c.element} ${c.pct}% (best-effort, verify in-game)` },
  { key: 'incarnonInstalled', label: 'Incarnon installed', get: (r) => r.incarnonInstalled.candidates, row: (c) => `${c.name} — adapter installed` },
  { key: 'incarnonOwned', label: 'Incarnon adapters owned', get: (r) => r.incarnonOwned.candidates, row: (c) => `${c.name} — adapter owned, not installed` },
  { key: 'helminth', label: 'Helminth fed', get: (r) => r.helminth.candidates, row: (c) => `${c.name} — fed to Helminth` },
  // `updateId` (2026-09-08) : cette config a été résolue comme un REMPLACEMENT en place d'une
  // config existante à la même position (jamais confirmée) plutôt qu'un nouveau build — préfixe ↻
  // (même glyphe que le chip « needs update » déjà utilisé ailleurs) pour que la revue soit honnête
  // sur ce qui va réellement se passer, au lieu d'un simple ajout muet.
  { key: 'config', label: 'Item builds', get: (r) => r.configs.candidates, row: (c) => `${c.updateId ? '↻ ' : ''}${c.itemName} — "${c.name}" (${c.modCount} mod${c.modCount === 1 ? '' : 's'}${c.arcCount ? `, ${c.arcCount} arcane${c.arcCount === 1 ? '' : 's'}` : ''}${c.helminth ? `, Helminth: ${c.helminth.helminth_ability}` : ''}${c.archonShards?.length ? `, ${c.archonShards.length} shard${c.archonShards.length === 1 ? '' : 's'}` : ''}${c.updateId ? ', replaces existing' : ''})` },
  { key: 'modularConfig', label: 'Modular item builds', get: (r) => r.modularConfigs.candidates, row: (c) => `${c.updateId ? '↻ ' : ''}${c.kindLabel} — "${c.name}" (${c.modCount} mod${c.modCount === 1 ? '' : 's'}${c.arcCount ? `, ${c.arcCount} arcane${c.arcCount === 1 ? '' : 's'}` : ''}${c.updateId ? ', replaces existing' : ''})` },
  { key: 'warframeLoadout', label: 'Warframe loadouts', get: (r) => r.warframeLoadouts.candidates, row: (c) => `${c.name} (${c.filled}/8 slots)` },
  { key: 'vehicleLoadout', label: 'Vehicle loadouts', get: (r) => r.vehicleLoadouts.candidates, row: (c) => `${c.name} (${c.filled}/5 slots)` },
  { key: 'railjack', label: 'Railjack', get: (r) => (railjackHasAnything(r.railjack) ? [r.railjack] : []), row: (c) => railjackSummary(c) },
];
function renderInvReview(r) {
  invScan = r;
  reviewList.innerHTML = '';
  $('#reviewMeta').textContent = 'From your inventory file';
  $('#reviewHint').textContent = "This is everything new the file found — mods/arcanes only ever go up (owned, maxed, rank), rivens are decoded exactly from the file. Nothing you already have is touched; only ticked rows are added.";
  const bits = [];
  if (r.items.alreadyOwned) bits.push(`${r.items.alreadyOwned} items already owned`);
  if (r.rivens.alreadyImported) bits.push(`${r.rivens.alreadyImported} rivens already imported`);
  if (r.rivens.unresolved) bits.push(`${r.rivens.unresolved} rivens have an unrecognized weapon — imported anyway, without stats (see "unresolved" tag below)`);
  if (r.modular.alreadyImported) bits.push(`${r.modular.alreadyImported} modular builds already imported`);
  $('#reviewSkip').textContent = bits.join(' · ');
  const frag = document.createDocumentFragment();
  for (const g of INV_REVIEW_GROUPS) {
    const list = g.get(r);
    if (!list.length) continue;
    const sec = document.createElement('section'); sec.className = 'ir-group';
    const gh = document.createElement('div'); gh.className = 'ir-group-head';
    const all = document.createElement('input'); all.type = 'checkbox'; all.className = 'ir-cat-all'; all.checked = true;
    all.setAttribute('aria-label', `Select all ${g.label}`);
    const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'ir-cat-toggle';
    const nm = document.createElement('span'); nm.className = 'ir-cat-name'; nm.textContent = g.label;
    const ct = document.createElement('span'); ct.className = 'ir-cat-count'; ct.textContent = list.length;
    const car = document.createElement('span'); car.className = 'ir-cat-caret'; car.textContent = '▾'; car.setAttribute('aria-hidden', 'true');
    toggle.append(nm, ct, car);
    gh.append(all, toggle); sec.append(gh);
    wireStickyShadow(gh);
    const items = document.createElement('div'); items.className = 'review-items';
    list.forEach((c, idx) => {
      const row = document.createElement('label'); row.className = 'ir-item';
      const chk = document.createElement('input'); chk.type = 'checkbox'; chk.className = 'ir-chk'; chk.checked = true;
      chk.dataset.kind = g.key;
      if (g.key === 'item') chk.dataset.id = c.id; else chk.dataset.idx = idx;
      const sp = document.createElement('span'); sp.className = 'ir-item-name';
      const txt = g.row(c); sp.textContent = txt; sp.title = txt;
      row.append(chk, sp); items.append(row);
    });
    sec.append(items); frag.append(sec);
  }
  reviewList.append(frag);
  $('#reviewSearch').value = '';
  reviewUpdate();
}
function openInvReview(r) { closeImportInv(); reviewKind = 'inventory'; renderInvReview(r); reviewModal.hidden = false; }
// Corrections silencieuses appliquées AU SCAN (routes/account.mjs : reconcileImportedConfigs/
// reconcileImportedModularConfigs/reconcileImportedWarframeLoadouts) — jamais un groupe de revue,
// juste un toast informatif. Factorisé : le scan initial ET le re-scan auto-chaîné (déclenché après
// avoir appliqué des assemblages modulaires, cf. applyInvReview ci-dessous) peuvent CHACUN produire
// ce genre de correctif — `loadoutSlotsFixed` en particulier est le cas typique qui n'arrive QUE sur
// le re-scan chaîné (l'assemblage visé n'existait pas encore au scan précédent), donc les 2 sites
// doivent le montrer, pas seulement le 1er.
function polarityFixToastBits(pf) {
  const bits = [];
  if (!pf) return bits;
  if (pf.slotsFixed) bits.push(`auto-corrected ${pf.slotsFixed} polarity slot${pf.slotsFixed === 1 ? '' : 's'} on ${pf.configsFixed} build${pf.configsFixed === 1 ? '' : 's'}`);
  if (pf.configsReflagged) bits.push(`${pf.configsReflagged} build${pf.configsReflagged === 1 ? '' : 's'} changed since last review`);
  if (pf.loadoutSlotsFixed) bits.push(`filled in ${pf.loadoutSlotsFixed} loadout${pf.loadoutSlotsFixed === 1 ? '' : 's'} with newly-unlocked modular gear`);
  return bits;
}
async function applyInvReview() {
  const rows = [...reviewList.querySelectorAll('.ir-chk:checked')];
  const itemIds = rows.filter((x) => x.dataset.kind === 'item').map((x) => Number(x.dataset.id));
  const mods = rows.filter((x) => x.dataset.kind === 'mod').map((x) => invScan.mods.candidates[Number(x.dataset.idx)]).map((c) => ({ id: c.id, maxed: c.maxed }));
  const arcanes = rows.filter((x) => x.dataset.kind === 'arcane').map((x) => invScan.arcanes.candidates[Number(x.dataset.idx)]).map((c) => ({ id: c.id, rank: c.rank }));
  const rivens = rows.filter((x) => x.dataset.kind === 'riven').map((x) => invScan.rivens.candidates[Number(x.dataset.idx)]).map((c) => ({ itemId: c.itemId, fp: c.fp }));
  const cosmetics = rows.filter((x) => x.dataset.kind === 'cosmetic').map((x) => invScan.cosmetics.candidates[Number(x.dataset.idx)].id);
  const glyphs = rows.filter((x) => x.dataset.kind === 'glyph').map((x) => invScan.glyphs.candidates[Number(x.dataset.idx)].id);
  const honorifics = rows.filter((x) => x.dataset.kind === 'honorific').map((x) => invScan.honorifics.candidates[Number(x.dataset.idx)].id);
  const modular = rows.filter((x) => x.dataset.kind === 'modular').map((x) => invScan.modular.candidates[Number(x.dataset.idx)]).map((c) => ({ oid: c.oid, kind: c.kind, name: c.name, parts: c.parts }));
  const kuvaBonus = rows.filter((x) => x.dataset.kind === 'kuvaBonus').map((x) => invScan.kuvaBonus.candidates[Number(x.dataset.idx)]).map((c) => ({ itemId: c.itemId, element: c.element, pct: c.pct }));
  const incarnonInstalled = rows.filter((x) => x.dataset.kind === 'incarnonInstalled').map((x) => invScan.incarnonInstalled.candidates[Number(x.dataset.idx)].id);
  const incarnonOwned = rows.filter((x) => x.dataset.kind === 'incarnonOwned').map((x) => invScan.incarnonOwned.candidates[Number(x.dataset.idx)].id);
  const helminth = rows.filter((x) => x.dataset.kind === 'helminth').map((x) => invScan.helminth.candidates[Number(x.dataset.idx)].id);
  // Configs/Loadouts : le candidat COMPLET est échoué tel quel (déjà résolu par le scan — mêmes
  // garanties que modular/kuvaBonus ci-dessus, cf. commentaire de resolveRealConfigs côté serveur).
  const configs = rows.filter((x) => x.dataset.kind === 'config').map((x) => invScan.configs.candidates[Number(x.dataset.idx)]);
  const modularConfigs = rows.filter((x) => x.dataset.kind === 'modularConfig').map((x) => invScan.modularConfigs.candidates[Number(x.dataset.idx)]);
  const warframeLoadouts = rows.filter((x) => x.dataset.kind === 'warframeLoadout').map((x) => invScan.warframeLoadouts.candidates[Number(x.dataset.idx)]);
  const vehicleLoadouts = rows.filter((x) => x.dataset.kind === 'vehicleLoadout').map((x) => invScan.vehicleLoadouts.candidates[Number(x.dataset.idx)]);
  // Railjack : candidat UNIQUE (jamais une liste, cf. commentaire de railjackHasAnything) — la
  // seule ligne possible du groupe cochée/décochée décide tout ou rien, le serveur re-fusionne
  // déjà champ par champ (armements/composants) et remplace le Plexus en entier s'il en trouve un.
  const railjack = rows.some((x) => x.dataset.kind === 'railjack') ? invScan.railjack : undefined;
  if (!itemIds.length && !mods.length && !arcanes.length && !rivens.length && !cosmetics.length && !glyphs.length && !honorifics.length && !modular.length && !kuvaBonus.length && !incarnonInstalled.length && !incarnonOwned.length && !helminth.length && !configs.length && !modularConfigs.length && !warframeLoadouts.length && !vehicleLoadouts.length && !railjack) return;
  const apply = $('#reviewApply'); const old = apply.textContent; apply.disabled = true; apply.textContent = 'Applying…';
  try {
    const r = await api('/api/import/inventory/apply', { method: 'POST', body: { itemIds, mods, arcanes, rivens, cosmetics, glyphs, honorifics, modular, kuvaBonus, incarnonInstalled, incarnonOwned, helminth, configs, modularConfigs, warframeLoadouts, vehicleLoadouts, railjack } });
    // Même correctif que applyReview() ci-dessus (2026-09-18) : un import d'inventaire complet est
    // justement la source la plus fréquente de nouveaux `is_new`, sur des ids déjà figés "pas new"
    // par une visite antérieure de la grille DANS CETTE session — sans ce reset, ils resteraient
    // coincés à leur ancienne position malgré leur badge fraîchement posé.
    catalogNewSeen.clear(); catalogNewSeenModular.clear();
    await loadCatalog(); refreshStats();
    // Mods/Arcanes se rechargent de toute façon à chaque activation d'onglet (pas de cache) — on
    // ne force le refetch ici que si le panneau est DÉJÀ affiché derrière la modale.
    if ($('#arPaneMods')?.classList.contains('active')) _lazyMods().then((m) => m.loadMods());
    if ($('#arPaneArcanes')?.classList.contains('active')) _lazyArcanes().then((m) => m.loadArcanes());
    if ($('#acPaneGlyphs')?.classList.contains('active')) _lazyGlyphs().then((m) => m.loadGlyphs());
    if ($('#arPaneHelminth')?.classList.contains('active')) loadHelminth();
    if ($('#arPaneLoadouts')?.classList.contains('active')) loadLoadouts();
    if (r.appliedRailjack && $('#view-railjack')?.classList.contains('active')) loadRailjack();
    const total = r.appliedItems + r.appliedMods + r.appliedArcanes + r.appliedRivens + r.appliedCosmetics + r.appliedGlyphs + r.appliedHonorifics + r.appliedModular + r.appliedKuvaBonus + r.appliedIncarnon + r.appliedHelminth + r.appliedConfigs + r.appliedModularConfigs + r.appliedLoadouts + (r.appliedRailjack ? 1 : 0);
    toast(total ? `Applied ${total} change${total === 1 ? '' : 's'}` : 'Already up to date');
    closeReview();
    // Pastille de notification (2026-09-12) : même correctif que applyReview() ci-dessus — l'import
    // d'inventaire est LA source qui pose `is_new` sur items/configs/configs modulaires, mais rien
    // ne recalculait le point rouge des onglets après l'apply (seulement au login ou à l'effacement).
    refreshNewBadgeDots();
    // Re-scan AUTOMATIQUE si un assemblage modulaire vient d'être créé (2026-09-06, signalé
    // « après réimport toujours pas de configs pour mes modulaires ») : `resolveModularConfigs`
    // (routes/account.mjs) n'a AUCUNE config candidate pour un assemblage tant qu'il n'existe pas
    // encore en base au moment du scan — sans cette relance, l'utilisateur devait deviner qu'il
    // fallait réimporter le MÊME fichier une 2ᵉ fois pour voir apparaître les configs de ses
    // propres modulaires (ou celles d'un loadout nommé qui référence désormais une config tout
    // juste débloquée). Rejoue avec le fichier déjà en mémoire — jamais redemandé à l'utilisateur.
    // ÉTENDU à `appliedModularConfigs` (2026-09-08, demandé « sélectionner auto la config des
    // modulars dans les loadouts comme le reste des items ») : l'assemblage peut déjà exister
    // (donc `appliedModular===0` à CETTE application) alors que c'est sa CONFIG qui vient tout
    // juste d'être appliquée — `reconcileImportedWarframeLoadouts` (routes/account.mjs) ne peut
    // auto-picker cette config dans un loadout déjà créé qu'au PROCHAIN scan, sinon l'utilisateur
    // devrait encore réimporter manuellement une 3ᵉ fois pour voir le build se lier tout seul.
    if ((r.appliedModular > 0 || r.appliedModularConfigs > 0) && invRawInventory && invChainDepth < 2) {
      invChainDepth++;
      try {
        const r2 = await api('/api/import/inventory', { method: 'POST', body: { inventory: invRawInventory } });
        const total2 = INV_REVIEW_GROUPS.reduce((n, g) => n + g.get(r2).length, 0);
        const bits2 = polarityFixToastBits(r2.polarityFixesApplied);
        if (total2) { toast('New modular builds unlocked — review them below'); openInvReview(r2); }
        else if (bits2.length) toast(bits2.join(' · ').replace(/^./, (m) => m.toUpperCase()));
      } catch { /* re-scan silencieux : au pire l'utilisateur réimporte manuellement */ }
    }
  } catch (e) { toast(e.message); apply.disabled = false; apply.textContent = old; }
}
// Câblage (une fois) — le shell du modal est statique, seul #reviewList change à chaque scan.
reviewList.addEventListener('change', (e) => {
  if (e.target.classList.contains('ir-cat-all')) {
    const on = e.target.checked;
    e.target.closest('.ir-group').querySelectorAll('.ir-chk').forEach((b) => { b.checked = on; });
  }
  reviewUpdate();
});
// Replier/déplier une catégorie (clic sur le bouton d'accordéon, pas sur la case)
reviewList.addEventListener('click', (e) => {
  const t = e.target.closest('.ir-cat-toggle');
  if (t) t.closest('.ir-group').classList.toggle('collapsed');
});
$('#reviewSearch').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  reviewList.classList.toggle('searching', !!q); // pendant la recherche, on montre les matchs même dans une catégorie repliée
  reviewList.querySelectorAll('.ir-group').forEach((sec) => {
    // Taper le NOM d'un groupe (« Polarity fixes », « Item builds »…) montre TOUTES ses lignes —
    // signalé confus sinon (cherche « Polarity fixes » → rien, car la recherche ne matchait QUE le
    // texte de chaque ligne, jamais le titre de section sous lequel elles sont rangées).
    const groupMatch = !!q && (sec.querySelector('.ir-cat-name')?.textContent.toLowerCase().includes(q));
    let any = false;
    sec.querySelectorAll('.ir-item').forEach((row) => {
      const match = !q || groupMatch || row.querySelector('.ir-item-name').textContent.toLowerCase().includes(q);
      row.hidden = !match; if (match) any = true;
    });
    sec.hidden = !any;
  });
});
$('#reviewAll').addEventListener('click', () => { reviewList.querySelectorAll('.ir-chk').forEach((b) => { b.checked = true; }); reviewUpdate(); });
$('#reviewNone').addEventListener('click', () => { reviewList.querySelectorAll('.ir-chk').forEach((b) => { b.checked = false; }); reviewUpdate(); });
$('#reviewApply').addEventListener('click', () => (reviewKind === 'inventory' ? applyInvReview() : applyReview()));
$('#reviewClose').addEventListener('click', closeReview);
reviewModal.addEventListener('click', (e) => { if (e.target === reviewModal) closeReview(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !reviewModal.hidden) closeReview(); });
async function runImport(body, btn) {
  $('#impMsg').hidden = true; $('#impResult').hidden = true;
  const old = btn.textContent; btn.disabled = true; btn.textContent = 'Scanning…';
  try {
    const r = await api('/api/import/profile', { method: 'POST', body });
    // L'account ID a marché → on le mémorise (plus besoin de le rechercher).
    if (body.accountId) { localStorage.setItem('importAccountId', body.accountId); localStorage.setItem('importPlatform', importPlatform); }
    if (r.candidates && r.candidates.length) openReview(r);
    else importEmpty(r);
  } catch (e) { importError(e.message); }
  finally { btn.disabled = false; btn.textContent = old; }
}
$('#impRun').addEventListener('click', () => {
  const id = $('#impAccountId').value.trim();
  if (!id) return importError('Enter your account ID, or paste your profile data below.');
  runImport({ accountId: id, platform: importPlatform }, $('#impRun'));
});
$('#impRunJson').addEventListener('click', () => {
  const txt = $('#impJson').value.trim();
  if (!txt) return importError('Paste your profile JSON first.');
  runImport({ profile: txt }, $('#impRunJson'));
});

// ============ IMPORT INVENTORY FILE (modale de sélection + scan) ============
const importInvModal = $('#importInvModal');
function openImportInv() {
  $('#impInvMsg').hidden = true;
  $('#impInvFile').value = '';
  $('#impInvRun').disabled = true;
  importInvModal.hidden = false;
}
function closeImportInv() { importInvModal.hidden = true; }
function importInvError(msg) { const m = $('#impInvMsg'); m.textContent = msg; m.hidden = false; }
$('#importInvBtn').addEventListener('click', () => { closeProfileMenu(); openImportInv(); });
$('#importInvClose').addEventListener('click', closeImportInv);
importInvModal.addEventListener('click', (e) => { if (e.target === importInvModal) closeImportInv(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !importInvModal.hidden) closeImportInv(); });
$('#impInvFile').addEventListener('change', () => { $('#impInvRun').disabled = !$('#impInvFile').files.length; });

// Scan PARTAGÉ (inventaire déjà parsé) → POST /api/import/inventory + ouverture de la revue.
// Réutilisé par « Scan file » (modale, ci-dessous) ET « Refresh last import » (menu profil,
// 2026-09-09, demandé « un bouton de refresh du dernier import qui permet de répéter l'action ») —
// seul `reportError` diffère entre les deux (message inline dans la modale pour le 1er, toast pour
// le 2nd, la modale restant fermée pour ce raccourci). Ne catch RIEN elle-même : l'appelant garde
// son propre try/catch (états de bouton différents des 2 côtés, cf. les 2 sites d'appel).
async function scanInventory(inventory, reportError) {
  invRawInventory = inventory;
  invChainDepth = 0;
  const r = await api('/api/import/inventory', { method: 'POST', body: { inventory } });
  // Bug réel corrigé (2026-09-01, signalé « toggle Incarnon pas mis à jour ») : ce total ne
  // comptait que les 4 PREMIERS domaines ajoutés (items/mods/arcanes/rivens) — un fichier
  // réimporté après qu'un nouveau domaine ait été câblé (cosmetics/glyphs/honorifics/modular/
  // kuvaBonus/incarnon*/helminth) et où ces 4-là sont déjà à jour (0 candidat) tombait sur
  // `total===0` → la revue ne s'ouvrait JAMAIS, les candidats des nouveaux domaines restaient
  // invisibles/jamais appliqués malgré leur présence dans la réponse du scan. `INV_REVIEW_GROUPS`
  // (déjà la liste EXHAUSTIVE des domaines affichés par `renderInvReview`) réutilisée ici pour ne
  // plus jamais désynchroniser ce total d'un domaine ajouté plus tard.
  const total = INV_REVIEW_GROUPS.reduce((n, g) => n + g.get(r).length, 0);
  // Polarités corrigées EN SILENCE + configs RE-SIGNALÉES si leur contenu a changé en jeu
  // (reconcileImportedConfigs, routes/account.mjs — plus de groupe de revue dédié depuis
  // 2026-09-05, cf. commentaire serveur pour le pourquoi des 2 mécanismes), donc averti ici par
  // toast qu'il y ait ou non d'autres candidats à revoir par ailleurs.
  const bits = polarityFixToastBits(r.polarityFixesApplied);
  if (bits.length) toast(bits.join(' · ').replace(/^./, (m) => m.toUpperCase()));
  if (total) openInvReview(r);
  else if (!bits.length) reportError('Nothing new found in this file — everything already matches your current arsenal.');
}
// Révèle « Refresh last import » (masqué tant qu'aucun fichier n'a été scanné dans CETTE session,
// `invRawInventory` reste `null` sinon — pas de fichier à répéter) + son sous-titre nommant le
// fichier, pour que le geste reste explicite (pas un « refresh » anonyme).
function rememberLastImportFile(name) {
  $('#reimportInvSub').textContent = `Re-scan ${name}`;
  $('#reimportInvBtn').hidden = false;
}
$('#impInvRun').addEventListener('click', async () => {
  const file = $('#impInvFile').files[0];
  if (!file) return;
  const btn = $('#impInvRun'); const old = btn.textContent; btn.disabled = true; btn.textContent = 'Reading file…';
  $('#impInvMsg').hidden = true;
  try {
    const text = await file.text();
    let inventory;
    try { inventory = JSON.parse(text); } catch { throw new Error('That file is not valid JSON.'); }
    rememberLastImportFile(file.name);
    btn.textContent = 'Scanning…';
    await scanInventory(inventory, importInvError);
  } catch (e) { importInvError(e.message); }
  finally { btn.disabled = false; btn.textContent = old; }
});
// « Refresh last import » (menu profil) : répète le DERNIER scan (`invRawInventory`, déjà en
// mémoire pour la relance automatique post-modulaire, cf. plus haut) sans rouvrir le sélecteur de
// fichier — pratique pour re-scanner après avoir débloqué/construit quelque chose en jeu. Garde
// SIMPLE `disabled` en vol (pas de swap de texte, le bouton porte un markup riche `pa-ic`/`pa-text`/
// `pa-go` que `textContent=` détruirait) ; erreurs en toast, la modale d'import reste fermée.
$('#reimportInvBtn').addEventListener('click', async () => {
  closeProfileMenu();
  const btn = $('#reimportInvBtn');
  if (btn.disabled || !invRawInventory) return;
  btn.disabled = true;
  try { await scanInventory(invRawInventory, (msg) => toast(msg)); }
  catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
});

start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js'));
}

