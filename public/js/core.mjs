// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
// Aucune dépendance amont : core est la feuille du graphe de modules.

let onUnauthorized = () => {};
// Enregistré par app.js (→ showAuth) : évite que core.mjs référence le code applicatif.
function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => (s ?? '').toString().replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const debounce = (fn, ms = 220) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

async function api(url, opts) {
  // cache:'no-store' → le navigateur ne sert jamais une réponse périmée depuis son cache HTTP.
  // Indispensable pour le polling (/api/alerts) : sinon un refetch peut renvoyer l'ancien état
  // (cycle resté sur « rotating… » jusqu'à un rechargement de page). Toutes nos réponses JSON
  // sont des données dynamiques → no-store est de toute façon le bon comportement partout.
  const init = { cache: 'no-store' };
  if (opts) {
    init.method = opts.method;
    init.headers = { 'Content-Type': 'application/json' };
    init.body = opts.body ? JSON.stringify(opts.body) : undefined;
  }
  const r = await fetch(url, init);
  if (r.status === 401) { onUnauthorized(); throw new Error('Session expired — please log in again.'); }
  if (!r.ok) { let m = 'Error ' + r.status; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
  return r.json();
}

let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 1800);
}

// Confirmation intégrée (remplace window.confirm) → renvoie une Promise<boolean>.
// Modale réutilisable créée à la volée, dans la grammaire visuelle Orokin du site.
let confirmEl, confirmResolve, confirmPrevFocus;
function confirmDialog(message, { title = 'Confirmation', confirmLabel = 'Delete', cancelLabel = 'Cancel', danger = true } = {}) {
  if (!confirmEl) {
    confirmEl = document.createElement('div');
    confirmEl.className = 'modal-backdrop confirm-backdrop';
    confirmEl.id = 'confirmModal';
    confirmEl.hidden = true;
    confirmEl.innerHTML = `<div class="modal modal-narrow confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle">
      <h2 id="confirmTitle" class="confirm-title"></h2>
      <p class="confirm-msg"></p>
      <div class="confirm-actions">
        <button class="btn ghost" type="button" data-act="cancel">Cancel</button>
        <button class="btn" type="button" data-act="ok"></button>
      </div>
    </div>`;
    document.body.appendChild(confirmEl);
    const close = (val) => {
      confirmEl.hidden = true;
      document.removeEventListener('keydown', onKey);
      if (confirmPrevFocus && confirmPrevFocus.focus) confirmPrevFocus.focus();
      const r = confirmResolve; confirmResolve = null; if (r) r(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close(false);
      else if (e.key === 'Enter') close(true);
    };
    confirmEl._close = close; confirmEl._onKey = onKey;
    confirmEl.addEventListener('click', (e) => {
      if (e.target === confirmEl) close(false);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'ok') close(true);
      else if (act === 'cancel') close(false);
    });
  }
  confirmEl.querySelector('.confirm-title').textContent = title;
  confirmEl.querySelector('.confirm-msg').textContent = message;
  confirmEl.querySelector('[data-act="cancel"]').textContent = cancelLabel;
  const ok = confirmEl.querySelector('[data-act="ok"]');
  ok.textContent = confirmLabel;
  ok.classList.toggle('danger', !!danger);
  ok.classList.toggle('primary', !danger);
  confirmPrevFocus = document.activeElement;
  confirmEl.hidden = false;
  document.addEventListener('keydown', confirmEl._onKey);
  ok.focus();
  return new Promise((resolve) => { confirmResolve = resolve; });
}

// Saisie intégrée (remplace window.prompt) → Promise<string|null> (null = annulé/vide).
// Même grammaire Orokin que confirmDialog, avec un champ texte.
let promptEl, promptResolve, promptPrevFocus;
function promptDialog(message, { title = 'Add', confirmLabel = 'Add', cancelLabel = 'Cancel', placeholder = '', maxLength = 40 } = {}) {
  if (!promptEl) {
    promptEl = document.createElement('div');
    promptEl.className = 'modal-backdrop confirm-backdrop';
    promptEl.id = 'promptModal';
    promptEl.hidden = true;
    promptEl.innerHTML = `<div class="modal modal-narrow confirm-modal" role="dialog" aria-modal="true" aria-labelledby="promptTitle">
      <h2 id="promptTitle" class="confirm-title"></h2>
      <p class="confirm-msg"></p>
      <input class="input confirm-input" type="text" autocomplete="off">
      <div class="confirm-actions">
        <button class="btn ghost" type="button" data-act="cancel">Cancel</button>
        <button class="btn primary" type="button" data-act="ok"></button>
      </div>
    </div>`;
    document.body.appendChild(promptEl);
    const input = promptEl.querySelector('.confirm-input');
    const close = (val) => {
      promptEl.hidden = true;
      document.removeEventListener('keydown', promptEl._onKey);
      if (promptPrevFocus && promptPrevFocus.focus) promptPrevFocus.focus();
      const r = promptResolve; promptResolve = null; if (r) r(val);
    };
    promptEl._close = close;
    promptEl._onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Enter') { e.preventDefault(); close(input.value.trim() || null); }
    };
    promptEl.addEventListener('click', (e) => {
      if (e.target === promptEl) return close(null);
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'ok') close(input.value.trim() || null);
      else if (act === 'cancel') close(null);
    });
  }
  const input = promptEl.querySelector('.confirm-input');
  promptEl.querySelector('.confirm-title').textContent = title;
  promptEl.querySelector('.confirm-msg').textContent = message;
  promptEl.querySelector('[data-act="cancel"]').textContent = cancelLabel;
  promptEl.querySelector('[data-act="ok"]').textContent = confirmLabel;
  input.value = '';
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  promptPrevFocus = document.activeElement;
  promptEl.hidden = false;
  document.addEventListener('keydown', promptEl._onKey);
  input.focus();
  return new Promise((resolve) => { promptResolve = resolve; });
}

// ----- Lightbox carte de mod (partagée) : la carte COMPLÈTE en grand, inclinée selon la
// souris, avec reflet « hologramme ». Utilisée par le Void Trader (Alerts) et l'Acquisition.
// `card` = carte complète (<…>Mod.png), `image` = illustration de repli. Un seul overlay réutilisé.
const _modLbReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let _modLb = null;
function showModCard({ name, card, image, effect, wiki, acqId, acqKind = 'mod' }) {
  if (!_modLb) {
    _modLb = document.createElement('div');
    _modLb.className = 'modal-backdrop modlb';
    _modLb.id = 'modCardLightbox';
    _modLb.hidden = true;
    // Le tilt s'applique au .modlb-card (perspective sur .modlb-stage) ; le reflet suit le curseur.
    // `.modlb-caption` (nom + effet au rang max) sous la carte : renseigné pour une offre qui porte
    // un `effect` (arcane/mod de syndicat), masqué sinon (scans wiki d'Acquisition = image seule).
    _modLb.innerHTML = `<div class="modal modlb-modal" role="dialog" aria-modal="true">
      <button class="modal-close" type="button" data-act="close" aria-label="Close">✕</button>
      <div class="modlb-stage">
        <div class="modlb-card">
          <div class="modlb-art"></div>
          <span class="modlb-glare" aria-hidden="true"></span>
        </div>
      </div>
      <div class="modlb-caption" hidden>
        <span class="modlb-cap-name"></span>
        <span class="modlb-cap-effect"></span>
      </div>
      <div class="modlb-links" hidden></div>
    </div>`;
    document.body.appendChild(_modLb);
    _modLb.addEventListener('click', (e) => {
      if (e.target === _modLb || e.target.closest('[data-act="close"]')) closeModCard();
      const acqBtn = e.target.closest('[data-act="open-acq"]');
      if (acqBtn) {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('acq:open', { detail: { kind: acqBtn.dataset.acqKind || 'mod', id: acqBtn.dataset.acqId } }));
        closeModCard();
      }
    });
    const stage = _modLb.querySelector('.modlb-stage');
    stage.addEventListener('pointermove', _onModLbTilt);
    stage.addEventListener('pointerleave', _resetModLbTilt);
  }
  _modLb.querySelector('.modlb-modal').setAttribute('aria-label', name || 'Mod');
  const art = _modLb.querySelector('.modlb-art');
  if (card || image) {
    const im = document.createElement('img');
    im.alt = name || '';
    im.src = '/img/' + (card || image);
    if (card && image) im.onerror = () => { im.onerror = null; im.src = '/img/' + image; };
    art.replaceChildren(im);
  } else {
    art.innerHTML = '<span class="modlb-noimg" aria-hidden="true">◈</span>';
  }
  const cap = _modLb.querySelector('.modlb-caption');
  if (effect) {
    cap.querySelector('.modlb-cap-name').textContent = name || '';
    cap.querySelector('.modlb-cap-effect').textContent = effect;
    cap.hidden = false;
  } else {
    cap.hidden = true;
  }
  const links = _modLb.querySelector('.modlb-links');
  links.innerHTML = '';
  if (wiki) {
    const a = document.createElement('a');
    a.className = 'modlb-link'; a.href = wiki; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = 'Wiki ↗';
    links.appendChild(a);
  }
  if (acqId != null) {
    const b = document.createElement('button');
    b.className = 'modlb-link'; b.type = 'button'; b.dataset.act = 'open-acq';
    b.dataset.acqId = acqId; b.dataset.acqKind = acqKind;
    b.textContent = 'View in Acquisition →';
    links.appendChild(b);
  }
  links.hidden = !wiki && acqId == null;
  _resetModLbTilt();
  _modLb._prevFocus = document.activeElement;
  _modLb.hidden = false;
  document.addEventListener('keydown', _onModLbKey);
  _modLb.querySelector('[data-act="close"]').focus();
}
// Inclinaison 3D + reflet pilotés par la position du curseur (CSSOM, pas de style inline HTML).
function _onModLbTilt(e) {
  const cardEl = _modLb?.querySelector('.modlb-card');
  if (!cardEl || _modLbReducedMotion()) return;
  const r = e.currentTarget.getBoundingClientRect();
  const px = ((e.clientX - r.left) / r.width) * 2 - 1;   // [-1,1]
  const py = ((e.clientY - r.top) / r.height) * 2 - 1;
  cardEl.style.transform = `rotateY(${px * 10}deg) rotateX(${-py * 10}deg) scale(1.03)`;
  const glare = cardEl.querySelector('.modlb-glare');
  if (glare) {
    glare.style.opacity = '1';
    glare.style.background =
      `radial-gradient(circle at ${(px + 1) * 50}% ${(py + 1) * 50}%, rgba(255,245,210,.4), rgba(255,245,210,.08) 32%, transparent 60%)`;
  }
}
function _resetModLbTilt() {
  const cardEl = _modLb?.querySelector('.modlb-card');
  if (!cardEl) return;
  cardEl.style.transform = '';
  const glare = cardEl.querySelector('.modlb-glare');
  if (glare) glare.style.opacity = '0';
}
function closeModCard() {
  if (!_modLb || _modLb.hidden) return;
  _modLb.hidden = true;
  document.removeEventListener('keydown', _onModLbKey);
  if (_modLb._prevFocus?.focus) _modLb._prevFocus.focus();
}
function _onModLbKey(e) { if (e.key === 'Escape') closeModCard(); }

// ----- Carte de mod COMPOSITE (esprit Overframe/en jeu, remplace les scans wiki) : la carte est
// construite en HTML — art du mod (`image_name`), cadre teinté par rareté, nom, EFFET AU RANG MAX
// (`mod.max_stats`, capturé de WFCD levelStats à l'enrich), ruban de compatibilité, pips de rang,
// et COÛT CALCULÉ (rabais/surcoût de polarité) en bannière intégrée au coin haut-droit. Tout est
// du DOM → le coût s'adapte à la polarité du slot sans jamais recouvrir une image (les scans
// imprimaient le coût de base, faux dès que le slot était polarisé, et leurs 3 familles de cadres
// — régulier 250×364, Amalgam 270×375, Galvanized 291×376 — rendaient tout recouvrement fragile).
// Dimensionnée en container queries (cqw) → même markup du picker (petit) au peek (grand).
// `cost` = {text, cls('discount'|'surcharge'|'bonus'|'neutral'), icon} — polarité de la Forma du
// slot. `stats` = texte multi-lignes (white-space:pre-line). `set` = {name,count,owned,bonus}
// pour un mod de SET (Vigilante, Hawk...) — `owned` = pièces du même set déjà équipées ailleurs
// dans le build COURANT (calculé côté app.js, esprit écran d'arsenal : le bonus de set dépend de
// combien de pièces sont posées, pas du mod seul). Esprit en jeu : le bandeau de compat devient
// « SET: <COMPAT> » (pas le nom du set — le jeu ne le montre pas là) + ruban « SET » en coin, et
// le texte du bonus au palier ATTEINT (owned pièces) s'affiche sous l'effet propre du mod.
// Tranche de pips de rang, partagée carte de mod / carte d'arcane : **`maxRank` pips, PAS
// `maxRank + 1`** — un pip = un RANG GAGNÉ, pas un palier atteint (piège vérifié en zoomant la
// tranche des scans wiki : Aero Periphery, `fusion_limit` 3, en montre 3 ; Vitality, 10, en montre
// 10). Un mod non rangé n'allume donc aucun pip, un mod au max les allume tous ; l'ancien
// `maxRank + 1` / `i <= rank` affichait « 4 » sur un mod à rang max 3 (signalé sur Aero Periphery).
// `maxRank < 1` → pas de tranche du tout (arcane non fusible : un seul rang, rien à jauger).
// Miroir de `pipsHTML` (app.js) pour la plaque compacte du rack : même règle, à garder synchro.
function pipsBarHTML(rank, maxRank) {
  if (!Number.isFinite(maxRank) || maxRank < 1) return '';
  const r = Number.isFinite(rank) ? rank : maxRank;
  return `<span class="wfcard-pips">${Array.from({ length: maxRank }, (_, i) => `<i class="${i < r ? 'on' : ''}"></i>`).join('')}</span>`;
}

// `family` (`modFamily(name)`, public/js/mod-family.mjs — calculée par l'APPELANT, core n'importe
// rien) = famille de cadre en jeu (galvanized/amalgam/umbral/archon/primed) : ces mods ignorent le
// métal de leur rareté et portent un cadre propre + un cimier. Absente → cadre de rareté normal.
// Partagée peek + picker de mods.
function modCardHTML({ name, image, rarity, compat, stats, rank, maxRank, cost, set, family }) {
  const rar = (rarity || 'Common').toLowerCase();
  // Cimier haut-centre : l'ornement qui identifie la famille au premier coup d'œil, comme en jeu
  // (sigil Umbra, couronne à pointes des Archon...). Forme dessinée en CSS par `.wfcard-crest`.
  const crest = family ? '<span class="wfcard-crest" aria-hidden="true"></span>' : '';
  const pips = pipsBarHTML(rank, maxRank);
  const costHtml = cost && cost.text
    ? `<span class="wfcard-cost ${cost.cls || ''}">${esc(cost.text)}${cost.icon ? `<img src="${esc(cost.icon)}" alt="">` : ''}</span>`
    : '';
  const setRibbon = set ? `<span class="wfcard-set" data-tip="${esc(set.name)} set">SET</span>` : '';
  const compatText = compat ? (set ? `SET: ${String(compat).toUpperCase()}` : String(compat).toUpperCase()) : '';
  const owned = set ? Math.min(Math.max(set.owned || 0, 0), (set.bonus || []).length) : 0;
  const bonusText = set && owned > 0 ? set.bonus[owned - 1] : null;
  const setBonusHtml = bonusText
    ? `<span class="wfcard-setbonus">${esc(set.name)} set (${owned}/${set.count}): ${esc(bonusText)}</span>` : '';
  return `<span class="wfcard r-${rar}${family ? ` f-${family}` : ''}">
    <span class="wfcard-art">${image ? `<img src="${IMG_BASE}${esc(image)}" alt="" loading="lazy">` : ''}</span>
    ${crest}
    ${costHtml}
    ${setRibbon}
    <span class="wfcard-body">
      <span class="wfcard-name">${esc(name || '')}</span>
      ${stats ? `<span class="wfcard-stats">${esc(stats)}</span>` : ''}
      ${setBonusHtml}
    </span>
    ${compatText ? `<span class="wfcard-compat">${esc(compatText)}</span>` : ''}
    ${pips}
  </span>`;
}

// Carte d'ARCANE composite (survol du médaillon `.artile`) : même cadre métallique par rareté que
// `.wfcard` (cohérence visuelle avec les mods) mais art CIRCULAIRE en médaillon (esprit `.artile-ring`,
// une arcane n'est pas une carte plate) + effet au rang max (`arcane.description`) + pips de rang. Pas
// de compat/coût/set (une arcane n'a rien de tout ça). Rendu par showArcanePeek.
function arcaneCardHTML({ name, image, rarity, description, rank, maxRank }) {
  const rar = (rarity || 'Common').toLowerCase();
  const pips = pipsBarHTML(rank, maxRank);
  return `<span class="wfcard arccard r-${rar}">
    <span class="arccard-medallion"><span class="arccard-art">${image ? `<img src="${esc(arcaneImgSrc(image))}" alt="" loading="lazy">` : ''}<span class="arccard-fb">${esc(initials(name || ''))}</span></span></span>
    <span class="wfcard-body">
      <span class="wfcard-name">${esc(name || '')}</span>
      ${description ? `<span class="wfcard-stats">${esc(description)}</span>` : ''}
    </span>
    ${pips}
  </span>`;
}

// ----- Peek de carte de mod (SURVOL, esprit Overframe) : la carte composite SUPERPOSÉE à la
// tuile survolée — CENTRÉE SUR la tuile (elle la recouvre, comme sur Overframe), PAS un tooltip
// à côté. ≠ lightbox showModCard (clic, plein écran, tilt 3D, réservée aux scans d'Acquisition/
// Baro). Un seul élément réutilisé, position fixe clampée au viewport. `pointer-events:none` →
// la souris reste "sur" la tuile en dessous, pas de flicker mouseenter/mouseleave.
let _cardPeek = null;
function _positionPeek(anchorEl, html) {
  if (!_cardPeek) {
    _cardPeek = document.createElement('div');
    _cardPeek.className = 'card-peek';
    _cardPeek.hidden = true;
    document.body.appendChild(_cardPeek);
  }
  _cardPeek.innerHTML = html;
  const img = _cardPeek.querySelector('img');
  if (img) img.onerror = () => { img.remove(); }; // art manquant → zone sombre du cadre, carte lisible
  _cardPeek.hidden = false;
  // Taille connue d'avance (width + aspect-ratio CSS) → positionnable sans attendre l'image.
  // Centrée sur la tuile (la carte la recouvre), clampée au viewport.
  const r = anchorEl.getBoundingClientRect();
  const pw = _cardPeek.offsetWidth, ph = _cardPeek.offsetHeight;
  const left = Math.max(8, Math.min(r.left + r.width / 2 - pw / 2, window.innerWidth - pw - 8));
  const top = Math.max(8, Math.min(r.top + r.height / 2 - ph / 2, window.innerHeight - ph - 8));
  _cardPeek.style.left = left + 'px';
  _cardPeek.style.top = top + 'px';
}
function showCardPeek(anchorEl, data) {
  if (!data || !data.name) return;
  _positionPeek(anchorEl, modCardHTML(data));
}
function showArcanePeek(anchorEl, data) {
  if (!data || !data.name) return;
  _positionPeek(anchorEl, arcaneCardHTML(data));
}
function hideCardPeek() { if (_cardPeek) _cardPeek.hidden = true; }

const IMG_BASE = '/img/';
const WIKI_BASE = 'https://wiki.warframe.com/w/';

// URL de l'art d'une ARCANE. Le `?v=` n'est pas décoratif : c'est le SEUL moyen de sortir un
// navigateur d'un cache empoisonné.
//
// Historique (2026-07-17) : le CDN servait un mauvais fichier pour 5 arcanes (glyphe au lieu du
// médaillon). Le serveur a été réparé (wiki-first, cf. imgSources dans server.mjs) et son cache
// disque purgé — mais les navigateurs avaient stocké le glyphe avec `Cache-Control: immutable`,
// encore FRAIS : ils ne redemandent rien, donc ni le déploiement ni l'ETag ajouté depuis ne les
// délogent. Ctrl+F5 échoue aussi (le Service Worker de la PWA refait la requête et relit le cache
// HTTP), et « Clear site data » ne vide pas le cache HTTP. Une URL différente, si.
//
// `?v=` change l'URL → nouvelle entrée de cache → téléchargement réel. Aucun geste utilisateur,
// vaut pour tous les appareils et tous les visiteurs. Le proxy ignore la query (il ne lit que
// `url.pathname`) : aucun impact serveur, aucun fichier dupliqué sur le disque.
//
// À BUMPER si le contenu d'un art d'arcane change encore sous le même nom de fichier. Inutile
// pour le reste du catalogue (aucune image jamais servie en mauvaise version).
const ARCANE_IMG_V = '2';
const arcaneImgSrc = (image) => `${IMG_BASE}${encodeURIComponent(image)}?v=${ARCANE_IMG_V}`;

// Nom de fichier de la carte de mod wiki « <PageSansEspaces>Mod.png ». La casse compte
// (ex. « Primed Bane of Grineer » → PrimedBaneofGrineerMod.png) : on la prend du wiki_url
// (titre de page exact) quand il existe, sinon on minusculise les petits mots de liaison.
// L'apostrophe est CONSERVÉE (le wiki la garde dans le nom de fichier : « Jade's Judgment »
// → Jade'sJudgmentMod.png) ; le TIRET aussi (vérifié : « Anti-Grav Array » → Anti-GravArrayMod.png,
// « Medi-Pet Kit » → Medi-PetKitMod.png, « Rubedo-Lined Barrel » → Rubedo-LinedBarrelMod.png —
// le wiki garde le tiret interne au mot mais retire l'espace entre mots) ; seuls espaces/
// underscores/ponctuation autre sautent. Partagée par Acquisition et le build creator (rack +
// picker de mods).
// Cas où le nom WFCD ne correspond pas au titre de la page/fichier wiki (vérifié manuellement,
// pas devinable par regex) : 'Primed Charged Chamber' est titré 'Primed Chamber' sur le wiki
// (PrimedChamberMod.png). Garder cette map courte — un seul override par divergence confirmée.
const MOD_CARD_NAME_OVERRIDES = { 'Primed Charged Chamber': 'PrimedChamber' };

function modCardBase(mod) {
  if (MOD_CARD_NAME_OVERRIDES[mod.name]) return MOD_CARD_NAME_OVERRIDES[mod.name];
  const seg = mod.wiki_url && mod.wiki_url.split('/w/')[1];
  if (seg) return decodeURIComponent(seg).replace(/[^A-Za-z0-9'&-]/g, '');
  return (mod.name || '').replace(/\b(Of|The|And)\b/g, (w) => w.toLowerCase()).replace(/[^A-Za-z0-9'&-]/g, '');
}

// Lien vers la page wiki d'un item (espaces → underscores, puis encodage URL)
function wikiUrl(name) {
  if (!name) return null;
  return WIKI_BASE + encodeURIComponent(name.trim().replace(/\s+/g, '_'));
}

const WEAPON_TYPE_LABELS = {
  Primary: 'Primary',
  Secondary: 'Secondary',
  Melee: 'Melee',
  Archwing: 'Archwing',
  Sentinel: 'Sentinels',
  Exalted: 'Exalted',
};

// Équipements MODULAIRES : miroir front de src/modular.mjs (l'ordre des slots DOIT
// correspondre au serveur). `where` = l'établi en jeu (repère utile au joueur).
const MODULAR_KINDS = {
  kitgun: { label: 'Kitgun', slots: ['Chamber', 'Grip', 'Loader'], where: 'Rude Zuud · Fortuna' },
  amp:    { label: 'Amp', slots: ['Prism', 'Scaffold', 'Brace'], where: 'The Quills · Cetus' },
  zaw:    { label: 'Zaw', slots: ['Strike', 'Grip', 'Link'], where: 'Hok · Cetus' },
  moa:    { label: 'MOA', slots: ['Model', 'Core', 'Gyro', 'Bracket'], where: 'Legs · Fortuna' },
  hound:  { label: 'Hound', slots: ['Head', 'Core', 'Bracket', 'Stabilizer'], where: 'Legs · Orbiter (after a Sister)' },
};
const MODULAR_KIND_ORDER = ['kitgun', 'amp', 'zaw', 'moa', 'hound'];
const state = { mainlineMajor: 0, lines: [], ownedHelminth: [], filters: { slot: '', prime: '', owned: '', q: '', helminth: false, shards: false, incarnon: false, weaponType: '', companionType: '', configStatus: '', modularKind: '' }, openItemId: null, openItemSlot: null, openItemIncarnon: null, openItemUnlocked: false, activeConfigId: null };

// Initiales pour le repli image
function initials(name) { return (name || '?').replace(/\bPrime\b/i, '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }
function imgTile(item, cls = 'card-img') {
  const el = document.createElement('div');
  el.className = cls;
  const fb = document.createElement('span'); fb.className = 'img-fb'; fb.textContent = initials(item.name);
  el.appendChild(fb);
  if (item.image_name) {
    const im = document.createElement('img');
    im.loading = 'lazy'; im.alt = '';
    im.src = IMG_BASE + item.image_name;
    im.onload = () => el.classList.add('has-img');
    im.onerror = () => im.remove();
    el.appendChild(im);
  }
  if (item.is_prime) el.classList.add('prime');
  return el;
}

function renderStats(s) {
  $('#statbar').innerHTML = `
    <div class="stat"><div class="n">${s.items}</div><div class="l">Cataloged items</div></div>
    <div class="stat owned"><div class="n">${s.owned}</div><div class="l">Owned</div></div>
    <div class="stat prime"><div class="n">${s.configs}</div><div class="l">Configs created</div></div>
    <div class="stat helm"><div class="n">${s.helminthOwned}</div><div class="l">Helminth subsumed</div></div>
    <div class="stat incarnon"><div class="n">${s.incarnonUnlocked || 0}<span class="n-of">/${s.incarnonTotal || 0}</span></div><div class="l">Incarnon unlocked</div></div>`;
  const ps = $('#profileIdStats');
  if (ps && s.configs > 0) {
    ps.hidden = false;
    const wip = s.configsWip || 0, tb = s.configsToBuild || 0, done = s.configsDone || 0;
    ps.innerHTML = `<span class="pis-wip">${wip} in progress</span><span class="pis-sep">·</span><span class="pis-tb">${tb} to build</span><span class="pis-sep">·</span><span class="pis-done">${done} done</span>`;
  } else if (ps) {
    ps.hidden = true;
  }
}
async function refreshStats() { renderStats((await api('/api/meta')).stats); }

// ===== Select custom : enrobe un <select> natif pour l'harmoniser au thème =====
function enhanceSelect(sel) {
  if (!sel || sel.dataset.enhanced) return;
  sel.dataset.enhanced = '1';
  // `<select multiple>` (2026-09-14, Bounty Alerts « sélection globale avec exclusion ») : ce
  // composant lit `sel.selectedIndex`/`sel.options[sel.selectedIndex]` PARTOUT (btn.textContent,
  // buildPanel, syncLabel…) — pensé pour un choix UNIQUE, il casserait silencieusement un multi-
  // select en un pseudo-radio (un clic sur une option en désélectionne toutes les autres via
  // `sel.selectedIndex=i`). Marqué "enhanced" quand même pour ne jamais être retesté par
  // `enhanceAll`/le MutationObserver, mais laissé 100% natif — checkboxes de liste, comportement
  // multi-sélection intact, stylé au minimum par CSS (`select[multiple]`) plutôt qu'enrobé.
  if (sel.multiple) return;
  const wrap = document.createElement('div');
  wrap.className = 'csel';
  sel.parentNode.insertBefore(wrap, sel);
  wrap.appendChild(sel);
  if (sel.classList.contains('build-status')) wrap.classList.add('csel-inline');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'csel-btn';
  // recopie les classes du <select> natif pour conserver son style fermé (ex: pastille build-status)
  sel.classList.forEach((c) => btn.classList.add(c));
  // `[data-tip]` (tooltip stylée .tip-pop) ne survivrait pas sur `sel` : `.csel > select{display:
  // none}` le rend inatteignable à la souris, le mouseover délégué ne peut jamais le cibler — reposé
  // sur le bouton visible réellement survolé.
  if (sel.dataset.tip) btn.dataset.tip = sel.dataset.tip;
  const panel = document.createElement('div');
  panel.className = 'csel-panel';
  panel.hidden = true;
  wrap.append(btn, panel);

  const syncLabel = () => {
    const o = sel.options[sel.selectedIndex];
    btn.textContent = o ? o.textContent : '';
    btn.disabled = sel.disabled;
    // reflète les classes d'état qui changent côté natif (ex: build-status done/wip/tbuild)
    ['done', 'wip', 'tbuild'].forEach((c) => btn.classList.toggle(c, sel.classList.contains(c)));
  };
  sel.csync = syncLabel; // permet de resynchroniser après un changement programmatique
  // reflète en direct les changements d'attributs côté natif (disabled, classes d'état)
  new MutationObserver(syncLabel).observe(sel, { attributes: true, attributeFilter: ['disabled', 'class'] });

  let active = -1;
  const opts = () => [...panel.querySelectorAll('.csel-opt:not(.disabled)')];
  const setActive = (i) => {
    const list = opts();
    active = Math.max(0, Math.min(i, list.length - 1));
    list.forEach((el, k) => el.classList.toggle('active', k === active));
    if (list[active]) list[active].scrollIntoView({ block: 'nearest' });
  };

  const buildPanel = () => {
    panel.innerHTML = '';
    [...sel.options].forEach((o, i) => {
      if (o.hidden) return; // option masquée (ex. placeholder « — build version — ») : absente de la liste
      const opt = document.createElement('div');
      opt.className = 'csel-opt' + (i === sel.selectedIndex ? ' sel' : '') + (o.disabled ? ' disabled' : '');
      opt.textContent = o.textContent;
      if (!o.disabled) {
        opt.addEventListener('click', () => {
          sel.selectedIndex = i;
          syncLabel();
          close();
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          btn.focus();
        });
      }
      panel.appendChild(opt);
    });
  };

  const onDoc = (e) => { if (!wrap.contains(e.target)) close(); };
  function open() {
    if (sel.disabled) return;
    buildPanel();
    panel.hidden = false;
    wrap.classList.add('open');
    setActive(sel.selectedIndex);
    document.addEventListener('click', onDoc, true);
  }
  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    wrap.classList.remove('open');
    document.removeEventListener('click', onDoc, true);
  }

  // Un <button> dans un <label> peut recevoir un clic synthétique en doublon : on débounce.
  let lastToggle = 0;
  btn.addEventListener('click', () => {
    const now = Date.now();
    if (now - lastToggle < 250) return;
    lastToggle = now;
    panel.hidden ? open() : close();
  });
  btn.addEventListener('keydown', (e) => {
    if (panel.hidden) {
      if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const el = opts()[active]; if (el) el.click(); }
  });
  syncLabel();
}

// Harmonise TOUS les <select> de la page (statiques + générés dynamiquement).
const enhanceAll = (root) => {
  if (!root || root.nodeType !== 1) return;
  if (root.tagName === 'SELECT') { enhanceSelect(root); return; }
  $$('select:not([data-enhanced])', root).forEach(enhanceSelect);
};
enhanceAll(document.body);
new MutationObserver((muts) => {
  for (const m of muts) m.addedNodes.forEach(enhanceAll);
}).observe(document.body, { childList: true, subtree: true });


// ===== Coût des mods & polarités (miroir front de src/mod-compat.mjs) =====
// Les formules sont vérifiées sur le wiki — cf. le commentaire de src/mod-compat.mjs, qui reste
// l'autorité côté serveur. Elles vivent ICI (et non dans app.js) parce que DEUX consommateurs
// front en ont besoin : le build creator (app.js) et le rack Plexus du Railjack
// (public/js/railjack.mjs), une feuille qui ne peut pas importer app.js (graphe acyclique).
// À GARDER SYNCHRO avec src/mod-compat.mjs.
//
// modDrain : la magnitude augmente de 1 par RANG (pas une progression proportionnelle) ; le
// signe est conservé, car un mod d'Aura a un drain NÉGATIF (il ajoute de la capacité).
function modDrain(baseDrain, fusionLimit, rank) {
  const limit = fusionLimit > 0 ? fusionLimit : 5;
  const r = Math.min(Math.max(rank || 0, 0), limit);
  const base = baseDrain || 0;
  const sign = base < 0 ? -1 : 1;
  return sign * (Math.abs(base) + r);
}
// polarityCost : match −50% (arrondi au-dessus) / polarité différente +25% / slot non polarisé
// inchangé. Omni = joker, match pour TOUT mod SAUF Umbra → NEUTRE (inchangé, ni bonus ni malus,
// ce n'est PAS un mismatch — vérifié wiki).
function polarityCost(drain, slotPol, modPol) {
  if (!slotPol) return drain;
  if (slotPol === 'omni') return modPol === 'umbra' ? drain : Math.ceil(drain / 2);
  return slotPol === modPol ? Math.ceil(drain / 2) : Math.round(drain * 1.25);
}
// auraBonus : capacité RENDUE par un mod en slot Aura (toujours positive) — doublée si match,
// −20% si la polarité diffère.
function auraBonus(drain, slotPol, modPol) {
  const mag = Math.abs(drain);
  if (!slotPol) return mag;
  if (slotPol === 'omni') return modPol === 'umbra' ? mag : mag * 2;
  return slotPol === modPol ? mag * 2 : Math.round(mag * 0.8);
}

// Polarités, dans l'ordre du jeu, et leur icône (servie depuis /icons/polarities/). Ici plutôt
// que dans app.js pour la même raison que polarityCost : railjack.mjs (rack Plexus) en a besoin
// et ne peut pas importer app.js. Omni = joker universel, cf. polarityCost.
const POLARITIES = ['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga', 'umbra', 'omni'];
const POLARITY_ICON = { madurai: 'madurai.svg', vazarin: 'vazarin.svg', naramon: 'naramon.svg', zenurik: 'zenurik.svg', unairu: 'unairu.svg', penjaga: 'penjaga.svg', umbra: 'umbra.svg', omni: 'universal.png' };
const polarityImg = (pol, cls = '') => (pol && POLARITY_ICON[pol]
  ? `<img class="${cls}" src="/icons/polarities/${POLARITY_ICON[pol]}" alt="${pol}" data-tip="${pol} polarity">` : '');

// ===== Tuile de rack (`.mtile`) — PARTAGÉE build creator ↔ rack Plexus du Railjack =====
// Vit ici et non dans app.js parce que `public/js/railjack.mjs` (une FEUILLE) en a besoin et ne
// peut pas importer app.js (graphe acyclique). Core n'importe rien : tout ce qui viendrait d'une
// feuille est passé en DONNÉE par l'appelant, exactement comme `family` pour modCardHTML —
// `s.label` (libellé du slot), `s.family` (modFamily, public/js/mod-family.mjs) et `s.stats`
// (effet AU RANG ÉQUIPÉ : modEffectText côté arsenal, rjPlexEffect côté Plexus).
const HAS_HOVER = matchMedia('(hover: hover)').matches;
// `s.free` = slot dont le mod ne consomme AUCUNE capacité (abilities Battle/Tactical du Plexus) :
// leur `base_drain` vaut 0, donc `modDrain` renverrait le RANG comme coût (un Blackout Pulse R10
// afficherait « 10 »). Le genre du slot décide, jamais le chiffre.
// 'aura2' = 2ᵉ emplacement d'Aura de Jade SEULE (passif unique, cf. DOUBLE_AURA_NAMES/modSlotsFor
// src/mod-compat.mjs) — mirroité ici (core.mjs n'importe rien, cf. graphe acyclique) partout où
// 'aura' pilotait un comportement spécial.
function isAuraSlotKey(slot) { return slot === 'aura' || slot === 'aura2'; }
function modTileCost(s) {
  // Aura (×2 pour Jade), Stance ET Posture (Beast Claws) : bonus de capacité (wiki Polarity —
  // même système, cf. computeCapacity).
  const isBonusSlot = isAuraSlotKey(s.slot) || s.slot === 'stance' || s.slot === 'posture';
  const drain = modDrain(s.mod.base_drain, s.mod.fusion_limit, s.rank);
  // `s.costPolarity` (posé par buildModSlots pour un compagnon-créature réel, cf.
  // companionCreaturePenjagaCost/app.js, 2026-09-07) prime sur `s.polarity` quand présent — repli
  // Penjaga NATIF (slot jamais forma mais mod de Précepte quand même matché en jeu), jamais une
  // réécriture de la vraie donnée stockée (`s.polarity` reste intact ailleurs, ex. Forma-checklist).
  const pol = s.costPolarity !== undefined ? s.costPolarity : s.polarity;
  const cost = isBonusSlot ? auraBonus(drain, pol, s.mod.polarity) : polarityCost(drain, pol, s.mod.polarity);
  // Omni = joker (match n'importe quel mod SAUF Umbra, cf. polarityCost/auraBonus) : le badge
  // affiché doit suivre la MÊME règle, sinon un slot Omni affichait "surcharge" (rouge) alors que
  // le coût réel était bien réduit (bug signalé : "détecte que ça match pas alors que c'est censé
  // être une wildcard"). Umbra dans un slot Omni = NEUTRE (coût inchangé, pas de malus) → badge neutre.
  let cls;
  if (isBonusSlot) cls = 'bonus';
  else if (!pol) cls = 'neutral';
  else if (pol === 'omni') cls = s.mod.polarity === 'umbra' ? 'neutral' : 'discount';
  else cls = pol === s.mod.polarity ? 'discount' : 'surcharge';
  return { cost, cls, sign: isBonusSlot ? '+' : '' };
}
// Rangée de pips (esprit codex en jeu : un pip par rang possible du mod, allumés jusqu'au rang
// actuel) — remplace le badge "rang" : comme le build creator suppose l'objet fini (rang max,
// cf. openModPicker), la rangée est toujours pleine, mais sa LONGUEUR reste informative (un
// Primed a 10 pips, un mod normal 5).
// Pips de rang : **`maxRank` pips, PAS `maxRank + 1`** — un pip = un RANG GAGNÉ, pas un palier
// atteint (piège vérifié en zoomant la tranche des scans wiki : Aero Periphery, `fusion_limit` 3,
// en montre 3 ; Vitality, `fusion_limit` 10, en montre 10). Un mod non rangé n'allume donc aucun
// pip, et un mod au max les allume tous — l'ancien `maxRank + 1` / `i <= rank` affichait « 4 » sur
// un mod à rang max 3 (signalé sur Aero Periphery).
function pipsHTML(rank, maxRank) {
  return `<span class="mtile-pips">${Array.from({ length: maxRank }, (_, i) => `<i class="${i < rank ? 'on' : ''}"></i>`).join('')}</span>`;
}
// Tuile façon OVERFRAME : icône carrée du mod (`mod.image_name`, petit sprite propre — PAS
// le scan de carte wiki complet, qui a le nom du mod imprimé DANS l'image et créait un
// "fantôme" de texte dupliqué derrière notre propre libellé une fois recadré en paysage), plaque
// avec bordure teintée par rareté, BARRE DE POLARITÉ au-dessus de la tuile (`.mtile-polbar`,
// chip icône + caret ▾ — plus de médaillon dans la plaque), coût en badge coin haut-droit
// (vert=rabais/rouge=surcoût/or=neutre/vert=bonus Aura), pips de rang tout en bas. Au
// survol/focus, peek de la CARTE DE MOD COMPLÈTE recouvrant la tuile (scan wiki `data-card`,
// cf. showCardPeek dans core.mjs, câblé par wireCardArt) avec le coût CALCULÉ en badge
// superposé — remplace l'ancien grossissement sur place de la plaque.
function modTileHTML(s, readonly, setCounts) {
  const label = s.label || s.slot;
  // `s.costPolarity` (posé par buildModSlots pour un compagnon-créature réel, 2026-09-07) prime sur
  // `s.polarity` pour l'ICÔNE aussi, pas seulement le coût — un slot Penjaga NATIF (jamais forma)
  // se montre bien polarisé en jeu (esprit « matching-polarity slot », wiki.warframe.com/w/Precept),
  // comme un slot Aura natif. `s.polarity` (Forma VRAIMENT posée) reste intact ailleurs — cf.
  // companionCreaturePenjagaCost/app.js pour la portée exacte de ce repli.
  const dispPol = s.costPolarity !== undefined ? s.costPolarity : s.polarity;
  const polImg = dispPol && POLARITY_ICON[dispPol] ? `<img src="/icons/polarities/${POLARITY_ICON[dispPol]}" alt="${esc(dispPol)}">` : '<span class="mtile-pol-dash" aria-hidden="true">—</span>';
  // Polarité = Forma investie sur le SLOT, indépendante du mod qui l'occupe (ou pas) → barre
  // dédiée AU-DESSUS de la tuile (esprit Overframe : chip polarité + caret ▾, cliquable même sur
  // un slot vide pour ajouter une polarité avant de poser un mod). Un vrai <button> imbriqué
  // exige que la tuile elle-même ne soit PLUS un <button> (piège <button> dans <button>, esprit
  // `.lo-eslot-card`/`.lo-eslot-clear`) → `div role="button"` en édition, `<button>` simple en
  // lecture seule (la barre y est un <span> passif, icône seule si polarité).
  // `s.noPolarity` : slot qui n'accepte AUCUNE Forma (abilities Battle/Tactical du Plexus — pas de
  // polarisation en jeu) → pas de barre de polarité du tout, ni chip cliquable ni placeholder.
  const polbar = s.noPolarity
    ? ''
    : readonly
    ? `<span class="mtile-polbar ro">${dispPol ? polImg : ''}</span>`
    : `<button type="button" class="mtile-polbar mtile-pol-btn" data-slot="${s.slot}" data-tip="${dispPol ? 'Change polarity' : 'Add polarity'}" aria-label="${dispPol ? 'Change polarity, currently ' + esc(dispPol) : 'Add polarity'}">${polImg}<span class="mtile-polbar-caret" aria-hidden="true">▾</span></button>`;
  if (!s.mod) {
    // Pas de chip de rang sur un slot vide (rien à ranger) — la barre garde la seule polarité.
    const body = `<span class="mtile-bar">${polbar}</span><span class="mtile-plate"><span class="mtile-plus" aria-hidden="true">+</span></span><span class="mtile-key">${esc(label)}</span>`;
    const aria = `${esc(label)}: empty${s.polarity ? ', ' + s.polarity + ' polarity' : ''}`;
    return readonly
      ? `<button type="button" class="mtile vacant ro" data-slot="${s.slot}" aria-label="${aria}">${body}</button>`
      : `<div class="mtile vacant" data-slot="${s.slot}" role="button" tabindex="0" aria-label="${aria}">${body}</div>`;
  }
  // Par défaut = PLAQUE COMPACTE façon Arsenal en jeu (nom sur fond teinté rareté, PAS l'art) —
  // carte complète en peek au survol/focus (cf. commentaire plus haut). `data-img` garde le repli
  // icône→initiales géré par `wireCardArt` si le sprite manque.
  const maxR = s.mod.fusion_limit || 5;
  const { cost, cls, sign } = s.free ? { cost: null, cls: 'neutral', sign: '' } : modTileCost(s);
  const rar = (s.mod.rarity || 'Common').toLowerCase();
  // Famille de cadre (Galvanized, Amalgam, Umbral, Archon, Primed — cf. public/js/mod-family.mjs) :
  // en jeu ces mods ignorent le métal de leur rareté. La plaque compacte la porte AUSSI (pas
  // seulement la carte du peek) : le rack doit laisser repérer un Galvanized sans survoler, comme
  // l'écran d'arsenal où l'art de chaque carte est visible.
  const fam = s.family || null;
  // Glyphe de POLARITÉ DU MOD accolé au coût (badge de plaque ET carte du peek) — comme en jeu :
  // la carte porte toujours la polarité du mod ; la couleur du badge dit déjà si le slot matche.
  const modPolIcon = s.mod.polarity && POLARITY_ICON[s.mod.polarity] ? POLARITY_ICON[s.mod.polarity] : '';
  // Icône du mod (`image_name`, sprite carré CDN sans texte) en fond de plaque, assombrie par un
  // dégradé pour rester lisible — DIFFÉRENT de `card` (scan wiki avec nom/desc imprimés) qui reste
  // réservé au peek plein format au survol, jamais utilisé en fond ici (risque de "ghosting").
  // Pièce d'un set (Vigilante, Hawk...) : petit repère vert coin bas-gauche de la plaque compacte
  // (le ruban "SET" complet ne vit que sur la carte composite du peek, trop d'info pour la
  // plaque) — juste assez pour repérer un set mod dans le rack sans survoler.
  const setBadge = s.mod.set_uid ? `<span class="mtile-set" data-tip="${esc(s.mod.set_name || '')} set">◆</span>` : '';
  // Chip de RANG, à côté du chip de polarité dans la barre AU-DESSUS de la plaque (jamais dedans :
  // au survol, le peek de carte recouvre la plaque, qui passe en `opacity:0` — un contrôle placé
  // là serait invisible et inatteignable, même piège que la barre de polarité). Clic → popover
  // `.rankpop` (0..maxR, même patron que openPolarityPicker). Rang sous le max = chip ambré, le
  // build creator assume l'objet fini par défaut : un rang volontairement bas doit se voir.
  const under = s.rank < maxR;
  const rankChip = readonly
    ? `<span class="mtile-rank ro${under ? ' under' : ''}">R${s.rank}</span>`
    : `<button type="button" class="mtile-rank mtile-rank-btn${under ? ' under' : ''}" data-slot="${s.slot}" data-tip="Change rank" aria-label="Change rank, currently ${s.rank} of ${maxR}">R${s.rank}<span class="mtile-polbar-caret" aria-hidden="true">▾</span></button>`;
  const body = `<span class="mtile-bar">${polbar}${rankChip}</span><span class="mtile-plate">
      <span class="mtile-art"><img src="${IMG_BASE}${esc(s.mod.image_name || '')}" alt="" loading="lazy" draggable="false"><span class="mtile-fb">${esc(initials(s.mod.name))}</span></span>
      ${cost == null ? '' : `<span class="mtile-cost ${cls}">${sign}${cost}${modPolIcon ? `<img src="/icons/polarities/${modPolIcon}" alt="${esc(s.mod.polarity)}">` : ''}</span>`}
      ${setBadge}
      <span class="mtile-label">${esc(s.mod.name)}</span>
      ${pipsHTML(s.rank, maxR)}
    </span>`;
  const aria = `${esc(s.mod.name)}, ${cost == null ? 'no capacity cost' : 'cost ' + cost}, rank ${s.rank} of ${maxR}`;
  // Attributs portés pour la carte composite du peek (modCardHTML, cf. wireCardArt) : effet au
  // rang max (`max_stats`), compat, rareté, rang + coût CALCULÉ (rabais/surcoût de polarité —
  // c'est tout l'intérêt du composite : le coût est du DOM, pas un pixel imprimé). set-owned =
  // pièces du même set équipées dans le build ENTIER (setCounts couvre tous les slots, y compris
  // celui-ci — le palier de bonus réel comme en jeu).
  const setOwned = s.mod.set_uid && setCounts ? (setCounts.get(s.mod.set_uid) || 0) : 0;
  // `data-stats` = effet AU RANG ÉQUIPÉ (modEffectText, pas `max_stats` brut) : la carte composite
  // du peek doit montrer ce que le mod fait VRAIMENT dans ce build, cohérent avec le readout.
  const attrs = `data-slot="${s.slot}" data-img="${esc(s.mod.image_name || '')}" data-name="${esc(s.mod.name)}" data-rarity="${esc(s.mod.rarity || 'Common')}" data-compat="${esc(s.mod.compat || '')}" data-stats="${esc(s.stats || '')}" data-rank="${s.rank}" data-maxrank="${maxR}" data-cost="${cost == null ? '—' : sign + cost}" data-cost-cls="${cls}" data-pol-icon="${modPolIcon}" data-set-uid="${esc(s.mod.set_uid || '')}" data-set-name="${esc(s.mod.set_name || '')}" data-set-count="${s.mod.set_count || ''}" data-set-owned="${setOwned}" data-set-bonus="${esc(JSON.stringify(s.mod.set_bonus || []))}" data-family="${fam || ''}"`;
  const famCls = fam ? ` f-${fam}` : '';
  return readonly
    ? `<button type="button" class="mtile filled r-${rar}${famCls} ro" ${attrs} aria-label="${aria}">${body}</button>`
    : `<div class="mtile filled r-${rar}${famCls}" ${attrs} role="button" tabindex="0" draggable="true" aria-label="${aria}">${body}</div>`;
}

function wireCardArt(root) {
  hideCardPeek(); // re-render du rack : la tuile ancrante n'existe plus, pas de mouseleave à venir
  // Art des cartes composites (picker) : sprite manquant → on retire l'image, le cadre sombre
  // de la carte reste lisible (nom/stats/compat sont du DOM, pas des pixels).
  $$('.wfcard-art img', root).forEach((im) => { im.onerror = () => im.remove(); });
  $$('.mtile.filled, .artile.filled', root).forEach((t) => {
    const img = $('.mtile-art img', t);
    const fallbackImg = t.dataset.img || null;
    // Plaque compacte du rack / médaillon d'arcane : icône (`image_name`) → repli initiales.
    if (img) {
      img.onerror = () => {
        if (!img.dataset.triedFallback && fallbackImg && img.src !== IMG_BASE + fallbackImg) {
          img.dataset.triedFallback = '1'; img.src = IMG_BASE + fallbackImg;
        } else { t.classList.add('no-art'); img.onerror = null; }
      };
    }
    if (t.dataset.cost && !t.classList.contains('mpk-mod-card')) {
      // `.peeking` masque la plaque (opacity:0, toujours hit-testable → pas de flicker
      // mouseenter/leave) pendant que la carte composite la recouvre. Survol câblé sur la
      // PLAQUE, pas la tuile entière : la barre de polarité au-dessus doit rester cliquable
      // sans déclencher le peek. Coût = calculé (rabais/surcoût de polarité, cf. modTileHTML).
      const plate = $('.mtile-plate', t);
      let setBonus = [];
      try { setBonus = JSON.parse(t.dataset.setBonus || '[]'); } catch { /* ignore */ }
      const data = {
        name: t.dataset.name, image: t.dataset.img, rarity: t.dataset.rarity,
        compat: t.dataset.compat, stats: t.dataset.stats,
        rank: +t.dataset.rank, maxRank: +t.dataset.maxrank,
        cost: { text: t.dataset.cost, cls: t.dataset.costCls, icon: t.dataset.polIcon ? '/icons/polarities/' + t.dataset.polIcon : null },
        set: t.dataset.setUid ? { name: t.dataset.setName, count: +t.dataset.setCount, owned: +t.dataset.setOwned, bonus: setBonus } : null,
        family: t.dataset.family || null,
      };
      const peek = () => { t.classList.add('peeking'); showCardPeek(plate, data); };
      const unpeek = () => { t.classList.remove('peeking'); hideCardPeek(); };
      if (HAS_HOVER) {
        plate.addEventListener('mouseenter', peek); plate.addEventListener('mouseleave', unpeek);
        // Focus clavier déclenche aussi le peek (accessibilité Tab) — sur tactile, le tap donne le
        // focus à la tuile AVANT le clic sur le bouton de polarité imbriqué, qui stoppe ensuite sa
        // propagation (cf. mtile-pol-btn) : le `click` d'ici ne verrait jamais passer l'évènement et
        // le peek resterait bloqué au-dessus du popover. Sans vrai hover, on saute focus/blur aussi.
        t.addEventListener('focus', peek);
        t.addEventListener('blur', unpeek);
      }
      t.addEventListener('click', unpeek);
    } else if (t.classList.contains('artile') && t.dataset.desc !== undefined) {
      // Médaillon d'arcane : peek stylisé (carte circulaire teintée rareté) au survol/focus,
      // ancré sur l'anneau. Même mécanique `.peeking` que les mods (la carte recouvre la tuile).
      const ring = $('.artile-ring', t) || t;
      const data = {
        name: t.dataset.cardname || t.dataset.name, image: t.dataset.img, rarity: t.dataset.rarity,
        description: t.dataset.desc, rank: +t.dataset.rank, maxRank: +t.dataset.maxrank,
      };
      const peek = () => { t.classList.add('peeking'); showArcanePeek(ring, data); };
      const unpeek = () => { t.classList.remove('peeking'); hideCardPeek(); };
      if (HAS_HOVER) {
        t.addEventListener('mouseenter', peek); t.addEventListener('mouseleave', unpeek);
        t.addEventListener('focus', peek); t.addEventListener('blur', unpeek);
      }
      t.addEventListener('click', unpeek);
    }
  });
}

// Note d'acquisition issue du wiki (texte nettoyé côté enrich, multi-lignes avec puces
// « • » / « – ») : rendu PARTAGÉ (Acquisition ET Cosmetics l'utilisent, 2 feuilles qui ne
// peuvent pas s'importer l'une l'autre — déplacée ici depuis acquisition.mjs le 2026-08-29).
// Marqueurs remplacés par une icône : ⟦cr⟧/⟦du⟧ (monnaie), ⟦pl⟧ (◈),
// ⟦ic:Nom⟧ (ressource → /img/<Nom>.png via le proxy, retirée si absente).
function acqCoinIcon(kind, label) {
  const i = document.createElement('span'); i.className = 'rew-icon acq-coin ' + kind;
  i.title = label; return i;
}
function acqNoteHTML(note) {
  const box = document.createElement('div'); box.className = 'acq-vendor';
  const body = document.createElement('div'); body.className = 'acq-vendor-body';
  for (const raw of note.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const p = document.createElement('p');
    p.className = /^(?:•|–|-)/.test(line) ? 'acq-vendor-li' : 'acq-vendor-how';
    for (const part of line.split(/(⟦(?:cr|du|pl|ic:[^⟧]+)⟧)/)) {
      if (part === '⟦cr⟧') p.appendChild(acqCoinIcon('credits', 'Credits'));
      else if (part === '⟦du⟧') p.appendChild(acqCoinIcon('ducats', 'Ducats'));
      else if (part === '⟦pl⟧') { const s = document.createElement('span'); s.className = 'acq-plat'; s.textContent = ' ◈'; s.title = 'Platinum'; p.appendChild(s); }
      else if (part && part.startsWith('⟦ic:')) {
        const im = document.createElement('img'); im.className = 'acq-resicon'; im.alt = '';
        im.src = IMG_BASE + part.slice(4, -1) + '.png'; im.onerror = () => im.remove();
        p.appendChild(im);
      }
      else if (part) p.appendChild(document.createTextNode(part));
    }
    body.appendChild(p);
  }
  box.appendChild(body);
  return box;
}

// tesseract.js VENDORISÉ dans /vendor/ (CSP `wasm-unsafe-eval`), chargé À LA DEMANDE au 1er scan
// OCR — PARTAGÉ entre les feuilles qui en ont besoin (rivens.mjs, build-import.mjs) : une seule
// copie, un seul `<script>` injecté même si 2 features déclenchent un scan dans la même session.
// UMD → on injecte le `<script>` puis on lit window.Tesseract (un import() ESM d'un script UMD ne
// donne pas d'export).
let tesseractLoading = null;
function ensureTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (tesseractLoading) return tesseractLoading;
  tesseractLoading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = '/vendor/tesseract/tesseract.min.js';
    s.onload = () => res(window.Tesseract);
    s.onerror = () => { tesseractLoading = null; rej(new Error('tesseract load failed')); };
    document.head.appendChild(s);
  });
  return tesseractLoading;
}

// Badge "new" (2026-09-11, demandé « tag new sur une card marquée comme possédée suite à un
// nouvel import… qui s'enlève quand l'écran passe sur la card ») : `.badge-new[data-new-id]`
// trouvés dans `root`, un id part au serveur (débounce 400ms + regroupement par lot Set par kind,
// un clic rapide sur plusieurs cartes ne spamme pas une requête chacune) pour que le badge ne
// revienne pas au prochain chargement. `endpoints` = { kind: {url, key} } — `data-new-kind` sur
// chaque badge choisit l'entrée (défaut 'item' si absent), permet de mêler plusieurs domaines dans
// la MÊME grille (ex. items catalogue + assemblages modulaires côte à côte dans #catalog) avec des
// routes PUT bulk différentes.
// **Disparition au SCROLL retirée (2026-09-15, demandé « enlève le fait de le faire disparaître on
// scroll, enlève-le juste on click sur la card »)** : les 2 versions précédentes (IntersectionObserver
// au passage à l'écran, puis un délai passif pour les cartes déjà visibles au 1er paint) sont
// retirées en entier — le badge ne s'efface plus qu'au clic sur la carte, jamais tout seul. Le
// badge est le 1ᵉʳ enfant de la carte dans les sites qui l'insèrent (`badge.parentElement` = la
// carte cliquable elle-même — `.card`/`.cos-card`/`.mod-card`, jamais un ancêtre plus haut), donc
// UN SEUL listener `click` par carte suffit, pas de sélecteur de carte à connaître ici. **Ne
// concerne pas le badge "New" d'une CONFIG d'item** (`.cfg-tab-new`/`.ccfg-newchip`, éditeur/carte
// catalogue) — mécanisme totalement séparé (s'efface à l'ouverture de la fiche, jamais par ce
// helper), inchangé.
function wireNewBadges(root, endpoints) {
  const els = $$('.badge-new[data-new-id]', root);
  if (!els.length) return;
  const pending = new Map(); // kind -> Set(id)
  let timer = null;
  const flush = () => {
    let sent = false;
    for (const [kind, ids] of pending) {
      const cfg = endpoints[kind];
      if (!cfg || !ids.size) continue;
      api(cfg.url, { method: 'PUT', body: { [cfg.key]: [...ids] } }).catch(() => {});
      sent = true;
    }
    pending.clear();
    // Pastilles "New" des menus/onglets (2026-09-12) : événement DOM générique (une feuille ne
    // peut pas importer app.js) — app.js l'écoute UNE fois au boot et recalcule les pastilles.
    if (sent) document.dispatchEvent(new CustomEvent('newbadges:cleared'));
  };
  const mark = (el) => {
    const kind = el.dataset.newKind || 'item';
    const id = Number(el.dataset.newId);
    if (Number.isInteger(id)) {
      if (!pending.has(kind)) pending.set(kind, new Set());
      pending.get(kind).add(id);
    }
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  };
  const fadeOut = (el) => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(-4px) scale(.9)';
    mark(el);
  };
  // Déclenché au SURVOL de la carte (2026-09-15, demandé « passer d'un effacement au clic à un
  // effacement au passage de la souris ») plutôt qu'au clic — un simple passage suffit, cohérent
  // avec un badge qui signale juste « tu ne l'as pas encore VU ». Le clic reste en plus (jamais
  // retiré) : `mouseenter` ne se déclenche jamais au toucher ni au clavier, un tap/Entrée sur la
  // carte doit donc pouvoir effacer le badge tout seul sur ces appareils.
  for (const el of els) {
    const card = el.parentElement;
    if (card) {
      card.addEventListener('mouseenter', () => fadeOut(el), { once: true });
      card.addEventListener('click', () => fadeOut(el), { once: true });
    }
  }
}

// Chiffre d'un badge de compteur (`.tab-badge`, onglets Alerts/Fissures/Bounty Alerts) rendu en
// <svg><text> plutôt qu'en texte HTML brut (2026-09-17, signalé « le chiffre n'est pas centré dans
// le badge du menu principal »). **1ʳᵉ tentative (retirée) : `text-anchor="middle"` +
// `dominant-baseline="central"`** — centre d'après la largeur d'AVANCE du glyphe (comme le ferait
// n'importe quel centrage flex/texte), pas d'après son ENCRE réellement visible ; mesuré au pixel
// (décodeur PNG + centroïde pondéré de l'encre) que le glyphe « 1 » de la police résolue dans ce
// dépôt (repli `monospace` du Linux headless de test) a son encre décalée d'environ 1,1px à GAUCHE
// de son propre milieu d'avance — un défaut de dessin de CE glyphe précis, que ni l'ancien padding
// CSS ni ce 1ᵉʳ essai SVG ne corrigent par construction (les deux centrent par la même métrique
// d'avance). **Fix retenu : mesure de l'encre RÉELLEMENT rendue via `getBBox()`**, recalculée à
// CHAQUE appel dans le navigateur/police effectivement utilisés (jamais un offset CSS deviné pour
// une seule police, cf. le même écueil déjà rencontré et déjà résolu ainsi pour les glyphes de la
// Spirale Duviri) : la boîte de texte est translatée pour que son centre d'ENCRE (pas d'avance)
// tombe exactement au centre du cadre — se corrige tout seul quel que soit le chiffre affiché et
// quelle que soit la police réellement résolue chez l'utilisateur, contrairement aux 2 approches
// précédentes qui ne pouvaient être justes que par coïncidence pour un glyphe/une police donnés.
function setCountBadge(el, n) {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let svg = el.querySelector(':scope > svg.cbadge-svg');
  let text;
  if (!svg) {
    svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'cbadge-svg');
    svg.setAttribute('aria-hidden', 'true');
    text = document.createElementNS(SVG_NS, 'text');
    svg.appendChild(text);
    el.appendChild(svg);
  } else text = svg.querySelector('text');
  const s = String(n);
  const h = 16; // hauteur du badge lui-même (`.tab-badge{height:16px}`)
  svg.setAttribute('height', String(h)); // posée avant getBBox() (taille définie dès la 1ʳᵉ mesure)
  text.removeAttribute('transform');
  text.setAttribute('x', '0'); text.setAttribute('y', '0');
  text.textContent = s;
  // getBBox() exige l'élément réellement mis en page (pas `display:none` sur un ancêtre) — les
  // appelants lèvent déjà `hidden=false` avant d'appeler cette fonction.
  const bbox = text.getBBox();
  // Bug réel corrigé (2026-09-17, re-signalé « toujours pas centré » après le fix getBBox du même
  // jour) : la largeur du SVG était approximée par caractère (`s.length*7+4`), TOUJOURS plus étroite
  // que `.tab-badge{min-width:16px}` pour un chiffre seul (11 vs 16) — l'élément `<svg>` restait donc
  // un enfant plus PETIT que le badge, recentré dedans par le `justify-content:center` flex du
  // parent. Ce 2ᵉ niveau de centrage répartit le reste de la division (16−11=5px) en 2 moitiés
  // FORCÉMENT inégales à 1px près (2px/3px) — une asymétrie indépendante de toute police/tout
  // navigateur, jamais visible dans CE harnais (dont l'arrondi flex est toujours cohérent avec lui-
  // même d'un run à l'autre) mais potentiellement réelle ailleurs, qu'aucune précision de mesure de
  // l'encre ne peut compenser puisqu'elle se produit à un étage AU-DESSUS de ce calcul. Fix : le SVG
  // occupe désormais EXACTEMENT la largeur dont il a besoin (encre + marge symétrique fixe des 2
  // côtés, jamais moins que `min-width`) — il n'y a alors plus aucun reste à répartir, le badge se
  // dimensionne sur son SEUL enfant (`inline-flex` sans largeur propre), la transformation ci-dessous
  // reste la SEULE chose qui positionne le texte, sans indirection de centrage par-dessus.
  const w = Math.max(16, Math.ceil(bbox.width) + 8);
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  const dx = w / 2 - (bbox.x + bbox.width / 2);
  const dy = h / 2 - (bbox.y + bbox.height / 2);
  text.setAttribute('transform', `translate(${dx},${dy})`);
}

export { $, $$, esc, debounce, api, setUnauthorizedHandler, toast, confirmDialog, promptDialog, showModCard, closeModCard, showCardPeek, showArcanePeek, hideCardPeek, modCardHTML, arcaneCardHTML, modCardBase, IMG_BASE, arcaneImgSrc, WIKI_BASE, wikiUrl, WEAPON_TYPE_LABELS, MODULAR_KINDS, MODULAR_KIND_ORDER, state, initials, imgTile, renderStats, refreshStats, enhanceSelect, modDrain, polarityCost, auraBonus, POLARITIES, POLARITY_ICON, polarityImg, modTileHTML, pipsHTML, wireCardArt, modTileCost, acqNoteHTML, ensureTesseract, wireNewBadges, setCountBadge };
