// status-codex.mjs — feuille PURE (aucun import) : données + rendu INTERACTIF du "cheat sheet"
// statuts (matrice de combinaison, faiblesses de faction, cartes filtrables/cherchables), affiché
// dans une modale depuis app.js (bouton à côté de "Reset build"). Même design que l'artefact de
// référence (thème "void" propre, scopé .sxc-root côté CSS) — construit en DOM, pas en HTML figé,
// pour que les filtres et la recherche soient de vrais contrôles cliquables.
// `color` (16 types) = champ `DarkModeColor` de wiki.warframe.com/w/Module:DamageTypes/data
// (action=raw, 2026-08-29, demandé « code couleur officiel ») — SOURCE UNIQUE avec les tokens CSS
// `--dmg-*` (style.css :root), les deux doivent rester synchrones.

export const STATUS_DATA = [
  // Physical
  { name: "Impact", cat: "Physical", proc: "Flinch / Stagger", slug: "impact", color: "#80c4c4",
    desc: "Staggers the target's movement and animation. Each proc also raises the <b>Parazon Mercy</b> execution threshold by 8%.",
    dur: "1s", stack: 5, stackNote: "up to 5 procs",
    strong: ["Crowd control", "Execution setup"],
    gen: "Innate on most sidearms, shotguns and many primaries." },
  { name: "Puncture", cat: "Physical", proc: "Weakened", slug: "puncture", color: "#c6b098",
    desc: "Cuts the target's own damage output by <b>40%</b> on the first proc, +10% per stack after, capping at <b>80%</b>.",
    dur: "10s", stack: 5, stackNote: "up to 5 procs (40%→80%)",
    strong: ["Heavy hitters", "Robotic"],
    gen: "Innate on most rifles, snipers and bows." },
  { name: "Slash", cat: "Physical", proc: "Bleed", slug: "slash", color: "#d65a5a",
    desc: "Deals <b>35% of the hit's base damage per second</b> as true damage — ignores armor and shields entirely.",
    dur: "6s", stack: 0, stackNote: "unlimited stacks",
    strong: ["Everything", "High-armor / high-EHP targets"],
    gen: "Innate on most melee weapons and shotguns." },

  // Elemental
  { name: "Heat", cat: "Elemental", proc: "Ignite", slug: "heat", color: "#fb9733",
    desc: "Deals <b>50% base damage/s</b> and strips up to <b>50% of the target's armor</b> for the duration.",
    dur: "6s", stack: 0, stackNote: "unlimited stacks (armor strip refreshes)",
    strong: ["Infested", "Armor strip vs Grineer"],
    gen: "Heat mods (Heated Charge), Ember's kit." },
  { name: "Cold", cat: "Elemental", proc: "Freeze", slug: "cold", color: "#5bbcec",
    desc: "Slows movement/attack speed by <b>50%</b>, +5% per stack up to <b>90%</b>. A 10th stack briefly freezes solid.",
    dur: "6s", stack: 10, stackNote: "up to 10 (50%→90% slow)",
    strong: ["Universal crowd control", "Melee rushers"],
    gen: "Cold mods (Cryo Rounds), Frost's kit." },
  { name: "Electricity", cat: "Elemental", proc: "Chain Stun", slug: "electricity", color: "#b37fe7",
    desc: "Deals <b>50% base damage/s</b>, stuns the target, and arcs to nearby enemies within 3m.",
    dur: "6s", stack: 0, stackNote: "unlimited stacks",
    strong: ["Clustered groups", "Corpus (shield synergy)"],
    gen: "Shock mods (Stormbringer), Volt's kit." },
  { name: "Toxin", cat: "Elemental", proc: "Poison", slug: "toxin", color: "#00cc22",
    desc: "Deals <b>50% base damage/s</b> as true damage applied directly to health — bypasses shields and armor.",
    dur: "6s", stack: 0, stackNote: "unlimited stacks",
    strong: ["Shielded targets", "Armored targets"],
    gen: "Toxin mods (Bane series, Venom), Saryn's kit." },

  // Composite
  { name: "Blast", cat: "Composite", proc: "Detonate", slug: "blast", color: "#dd704e",
    desc: "Each proc primes a <b>30% base damage</b> charge that detonates 1.5s later; up to 10 stacked charges burst together.",
    dur: "1.5s fuse", stack: 10, stackNote: "up to 10, early-triggers the burst",
    strong: ["Grouped enemies", "AoE stagger"],
    gen: "Combine Heat + Cold on the same weapon." },
  { name: "Radiation", cat: "Composite", proc: "Confusion", slug: "radiation", color: "#ceac49",
    desc: "Makes the target attack the nearest unit — allies included — who take <b>100% bonus damage</b>, +50%/stack up to <b>550%</b>.",
    dur: "12s", stack: 10, stackNote: "up to 10 (100%→550% dmg to allies)",
    strong: ["Alloy Armor (Corpus robotics, Narmer)", "Chaos / crowd control"],
    gen: "Combine Heat + Electricity on the same weapon." },
  { name: "Gas", cat: "Composite", proc: "Gas Cloud", slug: "gas", color: "#00cc66",
    desc: "Deals <b>50% base damage/s</b> in an expanding cloud, growing 0.3m per stack — nearby enemies get poisoned too.",
    dur: "6s", stack: 10, stackNote: "up to 10 (radius grows each stack)",
    strong: ["Infested swarms", "Clustered enemies"],
    gen: "Combine Heat + Toxin on the same weapon; pairs with Saryn's Spores." },
  { name: "Corrosive", cat: "Composite", proc: "Corrosion", slug: "corrosive", color: "#93c203",
    desc: "Strips <b>26%</b> of the target's armor on the first proc, +6%/stack, down to a floor of <b>80%</b> reduction.",
    dur: "8s", stack: 10, stackNote: "up to 10 (26%→80% armor reduction)",
    strong: ["Ferrite Armor (Grineer)", "Heavily armored units"],
    gen: "Combine Electricity + Toxin on the same weapon." },
  { name: "Magnetic", cat: "Composite", proc: "Disrupt", slug: "magnetic", color: "#9797e6",
    desc: "Amplifies damage to <b>Shields and Overguard by 100%</b> and halts shield regen, +25%/stack up to <b>325%</b>.",
    dur: "6s", stack: 10, stackNote: "up to 10 (100%→325% dmg to shields/overguard)",
    strong: ["Shielded Corpus", "Overguard (Acolytes, Liches)"],
    gen: "Combine Cold + Electricity on the same weapon." },
  { name: "Viral", cat: "Composite", proc: "Virus", slug: "viral", color: "#f093b9",
    desc: "Amplifies damage dealt to the target's <b>Health by 100%</b>, +25%/stack up to <b>325%</b>.",
    dur: "6s", stack: 10, stackNote: "up to 10 (100%→325% dmg to health)",
    strong: ["Everything with a health pool", "Default meta pick"],
    gen: "Combine Cold + Toxin on the same weapon." },

  // Special
  { name: "Void", cat: "Special", proc: "Bullet Attractor", slug: "void", color: "#15c8ab",
    desc: "Opens a <b>2.5m field</b> around the target that pulls in nearby projectiles — defensive, not offensive.",
    dur: "3s", stack: 0, stackNote: "niche, low stack relevance",
    strong: ["Tactical / defensive use"],
    gen: "Rare — a handful of Void/Old War-tech weapons." },
  { name: "Tau", cat: "Special", proc: "Status Vulnerability", slug: "tau", color: "#f06666",
    desc: "Raises the target's chance to suffer <b>further</b> status procs by 10%/stack, up to <b>100%</b> at 10 stacks.",
    dur: "8s", stack: 10, stackNote: "up to 10 (+10%→100% status chance taken)",
    strong: ["Stacks with any other status build"],
    gen: "Weapons tied to Techrot / Reservoir-era content." },
  { name: "True Damage", cat: "Special", proc: "— none —", slug: "true-damage", color: "#dda700",
    desc: "Unmitigated damage that ignores armor, shields and all resistances. No status proc exists for it.",
    dur: "—", stack: 0, stackNote: "no status effect exists",
    strong: ["Always effective, never resisted"],
    gen: "Parazon finishers, a few innate sources." },
];

export const COMBOS = [
  { a: "Heat", b: "Cold", r: "Blast" },
  { a: "Heat", b: "Electricity", r: "Radiation" },
  { a: "Heat", b: "Toxin", r: "Gas" },
  { a: "Cold", b: "Electricity", r: "Magnetic" },
  { a: "Cold", b: "Toxin", r: "Viral" },
  { a: "Electricity", b: "Toxin", r: "Corrosive" },
];

export const FACTIONS = [
  { name: "Grineer", slug: "grineer", vuln: ["Impact", "Corrosive"], res: [] },
  { name: "Corpus", slug: "corpus", vuln: ["Puncture", "Magnetic"], res: [] },
  { name: "Infested", slug: "infested", vuln: ["Slash", "Heat"], res: [] },
  { name: "Orokin", slug: "orokin", vuln: ["Puncture", "Viral"], res: ["Radiation"] },
  { name: "Sentient", slug: "sentient", vuln: ["Cold", "Radiation"], res: ["Corrosive"] },
  { name: "Narmer", slug: "narmer", vuln: ["Slash", "Toxin"], res: ["Magnetic"] },
];

const byName = Object.fromEntries(STATUS_DATA.map((d) => [d.name, d]));
const CAT_ORDER = ["Physical", "Elemental", "Composite", "Special"];
const CATS = ["All", ...CAT_ORDER];
const NS = "http://www.w3.org/2000/svg";

function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}

function buildMatrix() {
  const section = el("div", "sxc-matrix");
  section.innerHTML = `
    <p class="sxc-h"><span>Elemental Combination</span> Matrix</p>
    <p class="sxc-note">Stack two elemental mods (Heat / Cold / Electricity / Toxin) on one weapon and they fuse into a composite instead of applying separately. Four base elements → six possible pairs → six composites.</p>
    <div class="sxc-matrix-grid">
      <div class="sxc-svgwrap"><svg class="sxc-svg" viewBox="0 0 380 380"></svg></div>
      <div class="sxc-legend"></div>
    </div>`;
  const svg = section.querySelector("svg");
  const legend = section.querySelector(".sxc-legend");

  const nodePos = {
    Heat: { x: 190, y: 40 }, Electricity: { x: 340, y: 190 },
    Toxin: { x: 190, y: 340 }, Cold: { x: 40, y: 190 },
  };
  const DIAGONALS = { "Heat|Toxin": { x: 260, y: 190 }, "Cold|Electricity": { x: 190, y: 120 } };
  const quadPoint = (p0, p1, p2, t) => {
    const mt = 1 - t;
    return { x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x, y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y };
  };

  COMBOS.forEach((c) => {
    const p1 = nodePos[c.a], p2 = nodePos[c.b];
    const ctrl = DIAGONALS[c.a + "|" + c.b] || DIAGONALS[c.b + "|" + c.a];
    const path = document.createElementNS(NS, "path");
    const d = ctrl ? `M ${p1.x} ${p1.y} Q ${ctrl.x} ${ctrl.y} ${p2.x} ${p2.y}` : `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`;
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", byName[c.r].color);
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-opacity", "0.6");
    svg.appendChild(path);

    const mid = ctrl ? quadPoint(p1, ctrl, p2, 0.5) : { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const bg = document.createElementNS(NS, "rect");
    bg.setAttribute("x", mid.x - 32); bg.setAttribute("y", mid.y - 11);
    bg.setAttribute("width", 64); bg.setAttribute("height", 14);
    bg.style.fill = "var(--surface-2)"; bg.setAttribute("opacity", "0.92");
    svg.appendChild(bg);
    const label = document.createElementNS(NS, "text");
    label.setAttribute("x", mid.x); label.setAttribute("y", mid.y);
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("font-size", "9.5");
    label.setAttribute("font-family", "ui-monospace,Consolas,monospace");
    label.setAttribute("font-weight", "700");
    label.setAttribute("letter-spacing", "0.03em");
    label.setAttribute("fill", byName[c.r].color);
    label.textContent = c.r.toUpperCase();
    svg.appendChild(label);
  });

  Object.entries(nodePos).forEach(([name, p]) => {
    const color = byName[name].color;
    const circle = document.createElementNS(NS, "circle");
    circle.setAttribute("cx", p.x); circle.setAttribute("cy", p.y); circle.setAttribute("r", 26);
    circle.style.fill = "var(--surface-2)";
    circle.setAttribute("stroke", color);
    circle.setAttribute("stroke-width", "2");
    svg.appendChild(circle);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", p.x); t.setAttribute("y", p.y + 4);
    t.setAttribute("text-anchor", "middle");
    t.setAttribute("font-size", "9");
    t.setAttribute("font-family", "ui-sans-serif,sans-serif");
    t.setAttribute("font-weight", "800");
    t.setAttribute("letter-spacing", "0.02em");
    t.style.fill = "var(--text)";
    t.textContent = name.slice(0, 4).toUpperCase();
    svg.appendChild(t);
  });

  COMBOS.forEach((c) => {
    const row = el("div", "sxc-combo-row");
    row.innerHTML = `<span class="sxc-cdot sxc-c-${byName[c.a].slug}"></span><b>${c.a}</b><span class="op">+</span><b>${c.b}</b>`;
    const eq = el("span", `sxc-eq sxc-c-${byName[c.r].slug}`, c.r);
    eq.style.color = byName[c.r].color;
    eq.style.borderColor = byName[c.r].color;
    row.appendChild(eq);
    legend.appendChild(row);
  });

  return section;
}

function buildFactions() {
  const section = el("div", "sxc-fac-section");
  section.innerHTML = `<div class="sxc-cathead"><h3>Faction Weaknesses</h3><span class="sxc-rule"></span><span class="n">Update 36.0+</span></div>`;
  const grid = el("div", "sxc-fac-grid");
  FACTIONS.forEach((f) => {
    const tag = (n, cls) => `<span class="sxc-fac-tag sxc-c-${byName[n].slug} ${cls || ""}">${n}</span>`;
    const card = el("div", `sxc-fac-card sxc-c-${f.slug}`, `
      <p class="sxc-fac-name"><span class="dot"></span>${f.name}</p>
      <div class="sxc-fac-row"><span class="sxc-fac-label vuln">Weak</span><span class="sxc-fac-tags">${f.vuln.map((n) => tag(n)).join("")}</span></div>
      ${f.res.length ? `<div class="sxc-fac-row"><span class="sxc-fac-label res">Resist</span><span class="sxc-fac-tags">${f.res.map((n) => tag(n, "res")).join("")}</span></div>` : ""}
    `);
    grid.appendChild(card);
  });
  section.appendChild(grid);
  return section;
}

function buildMechanics() {
  const section = el("div", "sxc-mech");
  section.innerHTML = `
    <p class="sxc-h">How Status Effects Work</p>
    <div class="sxc-mech-grid">
      <div class="sxc-mech-card">
        <p class="sxc-mech-t">Status chance is per hit</p>
        <p class="sxc-mech-d">Every bullet, pellet or slash has an independent roll against your weapon's <b>Status Chance</b>. A shotgun with 8 pellets rolls 8 times per trigger pull — multishot works the same way, each extra projectile is its own roll.</p>
      </div>
      <div class="sxc-mech-card">
        <p class="sxc-mech-t">The proc's type is weighted by your damage mix</p>
        <p class="sxc-mech-d">When a roll succeeds, WHICH status lands is picked randomly, weighted by the percentage each damage type makes up of the hit. A build that's 60% Viral / 40% Slash procs Viral status roughly 60% of the time it triggers a status at all.</p>
      </div>
      <div class="sxc-mech-card">
        <p class="sxc-mech-t">Above 100% is extra guaranteed procs</p>
        <p class="sxc-mech-d">100% Status Chance guarantees one proc per hit. Every full 100% above that guarantees another proc on the same hit (220% = 2 guaranteed + 20% chance of a 3rd) — this is why status-chance stacking scales so hard on multishot weapons.</p>
      </div>
      <div class="sxc-mech-card">
        <p class="sxc-mech-t">Stacking vs refreshing</p>
        <p class="sxc-mech-d">DoTs (Heat/Toxin/Gas/Slash…) add a new independent stack that ticks on its own timer — damage stacks, duration doesn't extend the old one. Debuffs with a stack CAP (Cold, Corrosive, Viral, Magnetic, Radiation…) instead refresh their shared duration and increase the magnitude, up to the cap.</p>
      </div>
      <div class="sxc-mech-card">
        <p class="sxc-mech-t">Combining elementals replaces, it doesn't add</p>
        <p class="sxc-mech-d">Two elemental damage types on the same weapon (see the matrix above) fuse into ONE composite type — you never get both parents' procs, only the composite's. This is fixed by weapon loadout, not by target.</p>
      </div>
      <div class="sxc-mech-card">
        <p class="sxc-mech-t">Number of status effects fuels its own mods</p>
        <p class="sxc-mech-d">Mods like Condition Overload scale off the COUNT of distinct status effects currently active on the target, not which ones — a wide elemental spread (not just raw Status Chance) is what makes those mods hit hard.</p>
      </div>
    </div>`;
  return section;
}

function cardHTML(d) {
  const capLabel = d.stack === 0 ? "∞" : d.stack;
  return `
    <p class="sxc-card-name">${d.name}</p>
    <p class="sxc-card-proc">${d.proc}</p>
    <p class="sxc-card-desc">${d.desc}</p>
    <div class="sxc-tags">
      <span class="sxc-tag strong">DUR ${d.dur}</span>
      <span class="sxc-tag">CAP ${capLabel}</span>
    </div>
    <p class="sxc-stack">${d.stackNote}</p>
    <div class="sxc-tags">${d.strong.map((s) => `<span class="sxc-tag strong">${s}</span>`).join("")}</div>
    <p class="sxc-gen"><b>Generate:</b> ${d.gen}</p>`;
}

// Chaque type de statut colore ses propres accents via une classe CSS figée (.sxc-c-<slug>,
// définie côté style.css) — jamais de style="" inline sur les cartes.
export function mountStatusCodex(root) {
  root.innerHTML = "";
  const wrap = el("div", "sxc-root");
  wrap.appendChild(buildMatrix());
  wrap.appendChild(buildFactions());

  // Recherche = un `<input type="search">` NU (aucun wrapper/icône) : même style que
  // `#modsSearch`/`#arcSearch`, la règle globale de champ s'applique directement — demandé
  // 2026-08-29 (« style barre de recherche déjà présent sur le site »), la version précédente
  // (wrapper `.sxc-search` + icône SVG) avait un rendu qui lui était propre, pas celui de la
  // barre de recherche des autres pages.
  const controls = el("div", "sxc-controls");
  controls.innerHTML = `
    <div class="sxc-seg"></div>
    <input type="search" class="sxc-search" placeholder="Search status or faction…" autocomplete="off">
    <div class="sxc-count"></div>`;
  wrap.appendChild(controls);

  const board = el("div");
  wrap.appendChild(board);

  wrap.appendChild(buildMechanics());

  const footer = el("div", "sxc-footer",
    "Numbers reflect wiki.warframe.com data (Status Effect / Damage pages) at time of writing. Digital Extremes tunes these periodically — double-check before build theory-crafting on an edge case.");
  wrap.appendChild(footer);

  root.appendChild(wrap);

  let activeCat = "All";
  let query = "";
  const seg = controls.querySelector(".sxc-seg");
  const searchInput = controls.querySelector("input");
  const countEl = controls.querySelector(".sxc-count");

  CATS.forEach((cat) => {
    const b = el("button", cat === activeCat ? "active" : "", cat);
    b.type = "button";
    b.addEventListener("click", () => {
      activeCat = cat;
      [...seg.children].forEach((x) => x.classList.toggle("active", x === b));
      render();
    });
    seg.appendChild(b);
  });
  searchInput.addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); render(); });

  function render() {
    const visible = STATUS_DATA.filter((d) => {
      if (activeCat !== "All" && d.cat !== activeCat) return false;
      if (!query) return true;
      const hay = (d.name + " " + d.proc + " " + d.desc + " " + d.strong.join(" ") + " " + d.cat).toLowerCase();
      return hay.includes(query);
    });
    countEl.textContent = `${visible.length} / ${STATUS_DATA.length} types`;
    board.innerHTML = "";
    if (!visible.length) {
      const grid = el("div", "sxc-grid");
      grid.appendChild(el("div", "sxc-empty", `No status matches "${query}".`));
      board.appendChild(grid);
      return;
    }
    CAT_ORDER.forEach((cat) => {
      const items = visible.filter((d) => d.cat === cat);
      if (!items.length) return;
      const head = el("div", "sxc-cathead", `<h3>${cat}</h3><span class="sxc-rule"></span><span class="n">${items.length}</span>`);
      const grid = el("div", "sxc-grid");
      items.forEach((d) => grid.appendChild(el("div", `sxc-card sxc-c-${d.slug}`, cardHTML(d))));
      board.appendChild(head);
      board.appendChild(grid);
    });
  }
  render();
}
