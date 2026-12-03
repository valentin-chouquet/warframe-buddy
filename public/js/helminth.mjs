// Généré par découpage de app.js (cf. CLAUDE.md « Architecture front »).
import { $, $$, esc, debounce, api, imgTile, refreshStats } from './core.mjs';

// ============ HELMINTH ============
let helminthAll = [];
let helminthInnate = [];
let helminthOwnedFilter = '';
let helminthKindFilter = ''; // '' = tout, 'warframes' = frames seules, 'innate' = innées seules
$('#helminthSearch').addEventListener('input', debounce((e) => renderHelminth(e.target.value.trim().toLowerCase())));
$('#helminthFilterOwned').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $$('button', $('#helminthFilterOwned')).forEach((x) => x.classList.toggle('on', x === b));
  helminthOwnedFilter = b.dataset.v;
  renderHelminth($('#helminthSearch').value.trim().toLowerCase());
});
$('#helminthFilterKind').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $$('button', $('#helminthFilterKind')).forEach((x) => x.classList.toggle('on', x === b));
  helminthKindFilter = b.dataset.v;
  renderHelminth($('#helminthSearch').value.trim().toLowerCase());
});
async function loadHelminth() {
  const d = await api('/api/helminth');
  helminthAll = d.abilities;
  helminthInnate = d.innate || [];
  renderHelminth('');
}

function renderHelminth(q) {
  const ownedOk = (owned) => helminthOwnedFilter === 'owned' ? owned : helminthOwnedFilter === 'unowned' ? !owned : true;
  const frames = helminthAll.filter((a) => {
    if (q && !a.name.toLowerCase().includes(q) && !(a.chosen_ability || '').toLowerCase().includes(q)) return false;
    return ownedOk(a.owned);
  });
  const innate = helminthInnate.filter((a) => {
    if (q && !a.name.toLowerCase().includes(q)) return false;
    return ownedOk(a.owned);
  });
  $('#helminthCount').textContent = `${helminthAll.filter((a) => a.owned).length} / ${helminthAll.length} Warframes subsumed`;
  $('#helminthInnateCount').textContent = `${helminthInnate.filter((a) => a.owned).length} / ${helminthInnate.length} unlocked`;
  const wrap = $('#helminthList'); wrap.innerHTML = '';
  for (const a of frames) wrap.appendChild(helminthCard(a));
  const iwrap = $('#helminthInnateList'); iwrap.innerHTML = '';
  for (const a of innate) iwrap.appendChild(innateCard(a));
  // Filtre de type : masque la grille des Warframes ou la section innées pour un accès direct.
  const showFrames = helminthKindFilter !== 'innate';
  const showInnate = helminthKindFilter !== 'warframes';
  $('#helminthList').classList.toggle('hidden', !showFrames);
  $('#helminthCount').classList.toggle('hidden', !showFrames);
  $('#helminthInnateList').classList.toggle('hidden', !showInnate);
  const innateHead = $('.helm-innate-head');
  innateHead.classList.toggle('hidden', !showInnate);
  innateHead.classList.toggle('solo', helminthKindFilter === 'innate'); // pas de séparateur si seul en haut
}

const stripGameTags = (s) => (s || '').replace(/<[^>]+>/g, '');
function helmAbilityHTML(name, data) {
  if (!name) return '';
  const img = data?.imageName ? `<img class="helm-ab-img" src="/img/${esc(data.imageName)}" alt="${esc(name)}">` : '';
  const desc = data?.description ? `<div class="helm-ab-desc">${esc(stripGameTags(data.description))}</div>` : '';
  return `<div class="helm-ability"><div class="helm-ab-header">${img}<span class="helm-chosen">${esc(name)}</span></div>${desc}</div>`;
}

function helminthCard(a) {
  const el = document.createElement('article');
  el.className = 'card hcard' + (a.owned ? ' owned' : '');
  el.appendChild(imgTile(a));
  const body = document.createElement('div'); body.className = 'card-body';
  body.innerHTML = `<div class="card-name">${esc(a.name)}</div>
    ${helmAbilityHTML(a.chosen_ability, a.ability_data)}`;
  el.appendChild(body);

  const own = document.createElement('label');
  own.className = 'switch card-own'; own.title = a.owned ? 'Subsumed' : 'Not subsumed';
  own.innerHTML = `<input type="checkbox" ${a.owned ? 'checked' : ''}><span></span>`;
  $('input', own).addEventListener('change', async (e) => {
    a.owned = e.target.checked;
    await api('/api/helminth/' + a.id, { method: 'PUT', body: { owned: a.owned } });
    el.classList.toggle('owned', a.owned);
    own.title = a.owned ? 'Subsumed' : 'Not subsumed';
    $('#helminthCount').textContent = `${helminthAll.filter((x) => x.owned).length} / ${helminthAll.length} Warframes subsumed`;
    refreshStats();
  });
  el.appendChild(own);

  return el;
}

// Capacité Helminth innée : pas de Warframe « propriétaire » → le nom de la capacité est le
// titre, et la description tient lieu de corps. Toggle = débloqué auprès de l'Helminth.
function innateCard(a) {
  const el = document.createElement('article');
  el.className = 'card hcard innate' + (a.owned ? ' owned' : '');
  el.appendChild(imgTile(a));
  const body = document.createElement('div'); body.className = 'card-body';
  body.innerHTML = `<div class="card-name">${esc(a.name)}</div>
    <div class="helm-ab-desc">${esc(stripGameTags(a.description || ''))}</div>`;
  el.appendChild(body);

  const own = document.createElement('label');
  own.className = 'switch card-own'; own.title = a.owned ? 'Unlocked' : 'Not unlocked';
  own.innerHTML = `<input type="checkbox" ${a.owned ? 'checked' : ''}><span></span>`;
  $('input', own).addEventListener('change', async (e) => {
    a.owned = e.target.checked;
    await api('/api/helminth-innate/' + a.key, { method: 'PUT', body: { owned: a.owned } });
    el.classList.toggle('owned', a.owned);
    own.title = a.owned ? 'Unlocked' : 'Not unlocked';
    $('#helminthInnateCount').textContent = `${helminthInnate.filter((x) => x.owned).length} / ${helminthInnate.length} unlocked`;
  });
  el.appendChild(own);

  return el;
}

export { loadHelminth, helmAbilityHTML };
