/* Onglet « Quêtes environnementales » : un minuteur par zone, saisi à la main. */
(function () {
  "use strict";
  const { esc, fmtDuration, fmtAgo, fmtClock, toast, alertUser } = WF;

  const TRANCHES = {
    I: "6-20", II: "21-35", III: "36-50", IV: "51-65", V: "66-80", VI: "81-95", VII: "96-110",
    VIII: "111-125", IX: "126-140", X: "141-155", XI: "156-170", XII: "171-185", XIII: "186-200",
    XIV: "201-215", XV: "216-230", XVI: "231-245",
  };
  const TR_ORDER = Object.keys(TRANCHES);
  const TYPE_LABEL = {
    solo: "Solo", course: "Course", competitif: "Compétitif", collaboratif: "Collab.",
    troupeaux: "Troupeaux", invasion: "Invasion",
  };
  const QUICK = [1, 2, 3, 5, 10, 30];

  const state = WF.load("qe", {
    timers: {},   // zoneId -> { end, start }
    free: {},     // zoneId -> timestamp (libre depuis)
    pins: [],     // zones de « Ma route »
    custom: [],   // zones ajoutées à la main : { id, name, tranche }
    notified: {}, // zoneId -> end déjà notifié
    ui: { q: "", tranche: "all", route: false, sort: "game" },
  });
  const persist = () => WF.save("qe", state);

  let root, listEl, summaryEl;
  const rendered = new Map(); // zoneId -> statut affiché (pour savoir quand redessiner)

  /* ---------- Données ---------- */
  function allZones() {
    const base = (window.QE_DATA?.zones || []).map((z, i) => ({ ...z, idx: i }));
    const custom = state.custom.map((z, i) => ({
      id: z.id, name: z.name, tranche: z.tranche, tranches: [z.tranche], quests: [], custom: true, idx: 1000 + i,
      min: parseInt(TRANCHES[z.tranche]) || 999,
    }));
    return base.concat(custom).sort((a, b) => (a.min - b.min) || (a.idx - b.idx));
  }

  function status(zid, now = Date.now()) {
    const t = state.timers[zid];
    if (t && now < t.end) return { kind: "running", end: t.end };
    if (t) return { kind: "free", since: t.end, auto: true };
    if (state.free[zid]) return { kind: "free", since: state.free[zid] };
    return { kind: "none" };
  }

  /* ---------- Actions ---------- */
  function parseTime(txt) {
    txt = String(txt).trim().replace(",", ".");
    if (!txt) return null;
    let m = txt.match(/^(\d+)\s*[:m'h ]\s*(\d{1,2})\s*s?$/i);
    if (m) return (parseInt(m[1]) * 60 + parseInt(m[2])) * 1000;
    m = txt.match(/^(\d+(?:\.\d+)?)\s*(min|m)?$/i);
    if (m) return Math.round(parseFloat(m[1]) * 60000);
    m = txt.match(/^(\d+)\s*s$/i);
    if (m) return parseInt(m[1]) * 1000;
    return null;
  }

  function startTimer(zid, ms) {
    if (!ms || ms <= 0) { toast("Durée invalide – ex : 4:30 ou 5"); return; }
    const now = Date.now();
    state.timers[zid] = { start: now, end: now + ms };
    delete state.free[zid];
    delete state.notified[zid];
    persist();
    refresh();
  }

  function finish(zid) {
    delete state.timers[zid];
    state.free[zid] = Date.now();
    persist();
    refresh();
  }

  function clearZone(zid) {
    delete state.timers[zid];
    delete state.free[zid];
    persist();
    refresh();
  }

  function addTime(zid, ms) {
    const t = state.timers[zid];
    if (!t) return;
    t.end = Math.max(Date.now(), t.end) + ms;
    delete state.notified[zid];
    persist();
    refresh();
  }

  function togglePin(zid) {
    const i = state.pins.indexOf(zid);
    if (i >= 0) state.pins.splice(i, 1); else state.pins.push(zid);
    persist();
    refresh();
  }

  /* ---------- Rendu ---------- */
  function mount(panel) {
    root = panel;
    const u = state.ui;
    panel.innerHTML = `
      <div class="qe-head">
        <div>
          <h1>Quêtes environnementales</h1>
          <p class="muted">Note le temps restant de la QE en cours quand tu passes dans une zone. Quand elle est finie, la zone redevient libre.</p>
        </div>
        <div class="qe-summary" id="qe-summary" aria-live="polite"></div>
      </div>
      <div class="toolbar">
        <input type="search" id="qe-q" placeholder="Chercher une zone ou une QE…" value="${esc(u.q)}" aria-label="Chercher">
        <select id="qe-tranche" aria-label="Tranche de niveau">
          <option value="all">Toutes les tranches</option>
          ${TR_ORDER.map((t) => `<option value="${t}" ${u.tranche === t ? "selected" : ""}>Tranche ${t} · niv. ${TRANCHES[t]}</option>`).join("")}
        </select>
        <select id="qe-sort" aria-label="Tri">
          <option value="game" ${u.sort === "game" ? "selected" : ""}>Ordre des niveaux</option>
          <option value="next" ${u.sort === "next" ? "selected" : ""}>Prochaine fin d'abord</option>
        </select>
        <label class="switch"><input type="checkbox" id="qe-route" ${u.route ? "checked" : ""}> ★ Ma route seulement</label>
        <button class="btn ghost" id="qe-add-zone" type="button">+ Zone</button>
      </div>
      <div class="zone-grid" id="qe-list"></div>
      <p class="muted small source">Zones et QE : <a href="https://methodwakfu.com/articles/quetes-environnementales" target="_blank" rel="noopener">Methodwakfu</a> (données 1.66, sans les archimonstres). Zone manquante (niv. 200+) ? Ajoute-la avec « + Zone ».</p>
      <dialog id="zone-dialog">
        <form method="dialog" class="dlg">
          <h2>Ajouter une zone</h2>
          <label>Nom de la zone <input name="zname" required maxlength="80" placeholder="ex : Ereboria - Prison maritime"></label>
          <label>Tranche
            <select name="tranche">${TR_ORDER.map((t) => `<option value="${t}" ${t === "XIV" ? "selected" : ""}>${t} · niv. ${TRANCHES[t]}</option>`).join("")}</select>
          </label>
          <div class="dlg-actions">
            <button class="btn ghost" value="cancel" formnovalidate>Annuler</button>
            <button class="btn primary" value="ok">Ajouter</button>
          </div>
        </form>
      </dialog>`;

    listEl = panel.querySelector("#qe-list");
    summaryEl = panel.querySelector("#qe-summary");

    const bindUi = (sel, key, prop = "value", ev = "input") =>
      panel.querySelector(sel).addEventListener(ev, (e) => { u[key] = e.target[prop]; persist(); refresh(); });
    bindUi("#qe-q", "q");
    bindUi("#qe-tranche", "tranche", "value", "change");
    bindUi("#qe-sort", "sort", "value", "change");
    bindUi("#qe-route", "route", "checked", "change");

    const dlg = panel.querySelector("#zone-dialog");
    panel.querySelector("#qe-add-zone").addEventListener("click", () => { dlg.querySelector("form").reset(); dlg.showModal(); });
    dlg.addEventListener("close", () => {
      if (dlg.returnValue !== "ok") return;
      const f = dlg.querySelector("form");
      const name = f.elements.zname.value.trim();
      if (!name) return;
      state.custom.push({ id: "c-" + Date.now().toString(36), name, tranche: f.elements.tranche.value });
      persist();
      refresh();
      toast(`Zone « ${name} » ajoutée`);
    });

    listEl.addEventListener("click", onClick);
    listEl.addEventListener("submit", (e) => {
      e.preventDefault();
      const zid = e.target.closest("[data-zone]").dataset.zone;
      const ms = parseTime(e.target.elements.time.value);
      startTimer(zid, ms);
    });

    refresh();
  }

  function onClick(e) {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const zid = btn.closest("[data-zone]").dataset.zone;
    const act = btn.dataset.act;
    if (act === "quick") startTimer(zid, +btn.dataset.min * 60000);
    else if (act === "finish") finish(zid);
    else if (act === "plus") addTime(zid, 60000);
    else if (act === "minus") addTime(zid, -60000);
    else if (act === "clear") clearZone(zid);
    else if (act === "pin") togglePin(zid);
    else if (act === "delete") {
      const z = state.custom.find((c) => c.id === zid);
      if (z && confirm(`Supprimer la zone « ${z.name} » ?`)) {
        state.custom = state.custom.filter((c) => c.id !== zid);
        state.pins = state.pins.filter((p) => p !== zid);
        clearZone(zid);
      }
    }
  }

  function visibleZones() {
    const u = state.ui;
    const q = u.q.trim().toLowerCase();
    let zones = allZones().filter((z) => {
      if (u.route && !state.pins.includes(z.id)) return false;
      if (u.tranche !== "all" && !z.tranches.includes(u.tranche)) return false;
      if (q && !z.name.toLowerCase().includes(q) && !z.quests.some((x) => x.name.toLowerCase().includes(q))) return false;
      return true;
    });
    if (u.sort === "next") {
      const now = Date.now();
      const rank = (z) => {
        const s = status(z.id, now);
        if (s.kind === "running") return [0, s.end];
        if (s.kind === "free") return [1, s.since];
        return [2, 0];
      };
      zones = zones.map((z) => [rank(z), z]).sort((a, b) => (a[0][0] - b[0][0]) || (a[0][1] - b[0][1])).map((x) => x[1]);
    }
    // Les zones de « Ma route » restent en haut.
    return zones.filter((z) => state.pins.includes(z.id)).concat(zones.filter((z) => !state.pins.includes(z.id)));
  }

  function statusKey(zid) {
    const s = status(zid);
    return s.kind + (s.end || s.since || "");
  }

  function zoneCard(z) {
    const s = status(z.id);
    const pinned = state.pins.includes(z.id);
    let statusHtml;
    if (s.kind === "running") {
      statusHtml = `<span class="dot run"></span><span>QE en cours · fin dans <b class="cd" data-end="${s.end}">${fmtDuration(s.end - Date.now())}</b> <span class="muted">(${fmtClock(s.end)})</span></span>`;
    } else if (s.kind === "free") {
      statusHtml = `<span class="dot free"></span><span>Libre ${s.auto ? "(temps écoulé)" : ""} · <span class="muted ago" data-since="${s.since}">${fmtAgo(s.since)}</span></span>`;
    } else {
      statusHtml = `<span class="dot none"></span><span class="muted">Pas d'info</span>`;
    }

    const actions = s.kind === "running"
      ? `<div class="row">
           <button class="btn primary" data-act="finish" type="button">✓ Finie</button>
           <button class="btn ghost" data-act="minus" type="button" title="Retirer 1 minute">−1 min</button>
           <button class="btn ghost" data-act="plus" type="button" title="Ajouter 1 minute">+1 min</button>
           <button class="btn ghost" data-act="clear" type="button" title="Effacer le minuteur">✕</button>
         </div>`
      : `<form class="row timer-form">
           <input name="time" class="time-in" inputmode="decimal" placeholder="mm:ss" aria-label="Temps restant de la QE" autocomplete="off">
           <button class="btn primary" type="submit">Lancer</button>
           ${s.kind !== "none" ? `<button class="btn ghost" data-act="clear" type="button" title="Remettre à « pas d'info »">✕</button>` : ""}
         </form>
         <div class="row quick">${QUICK.map((m) => `<button class="chip" data-act="quick" data-min="${m}" type="button">${m} min</button>`).join("")}</div>`;

    const quests = z.quests.length
      ? `<details class="quests"><summary>QE possibles ici (${z.quests.length})</summary><ul>${z.quests.map((q) =>
          `<li>${esc(q.name)} ${q.types.map((t) => `<span class="tag t-${t}">${TYPE_LABEL[t] || t}</span>`).join("")}</li>`).join("")}</ul></details>`
      : (z.custom ? `<button class="link danger" data-act="delete" type="button">Supprimer cette zone</button>` : "");

    return `<article class="zone ${s.kind}${pinned ? " pinned" : ""}" data-zone="${esc(z.id)}">
      <header>
        <button class="pin" data-act="pin" type="button" aria-pressed="${pinned}" title="${pinned ? "Retirer de ma route" : "Ajouter à ma route"}">${pinned ? "★" : "☆"}</button>
        <h3>${esc(z.name)}</h3>
        <span class="tr" title="Niveaux ${z.tranches.map((t) => TRANCHES[t]).join(", ")}">${z.tranches.join("·")}</span>
      </header>
      <div class="status">${statusHtml}</div>
      ${actions}
      ${quests}
    </article>`;
  }

  function refresh() {
    if (!listEl) return;
    const zones = visibleZones();
    // Garde le focus si on est en train de taper un temps.
    const active = document.activeElement;
    const focusZone = active && active.classList.contains("time-in") ? active.closest("[data-zone]")?.dataset.zone : null;
    const focusVal = focusZone ? active.value : "";

    listEl.innerHTML = zones.length
      ? zones.map(zoneCard).join("")
      : `<p class="empty">${state.ui.route ? "Ta route est vide : clique sur ☆ sur une zone pour l'ajouter." : "Aucune zone ne correspond."}</p>`;
    rendered.clear();
    zones.forEach((z) => rendered.set(z.id, statusKey(z.id)));

    if (focusZone) {
      const inp = listEl.querySelector(`[data-zone="${CSS.escape(focusZone)}"] .time-in`);
      if (inp) { inp.value = focusVal; inp.focus(); }
    }
    updateSummary();
  }

  function updateSummary() {
    const now = Date.now();
    const running = Object.entries(state.timers).filter(([, t]) => t.end > now).sort((a, b) => a[1].end - b[1].end);
    const names = new Map(allZones().map((z) => [z.id, z.name]));
    if (!running.length) {
      summaryEl.innerHTML = `<span class="muted">Aucune QE en cours</span>`;
      document.title = "Wakfu Follow";
      return;
    }
    const [zid, t] = running[0];
    summaryEl.innerHTML = `<b>${running.length}</b> QE en cours<br><span class="muted">prochaine fin :</span> ${esc(names.get(zid) || zid)} · <b>${fmtDuration(t.end - now)}</b>`;
    document.title = `(${fmtDuration(t.end - now)}) Wakfu Follow`;
  }

  /* Chaque seconde : comptes à rebours, alertes de fin, redessin si un statut change. */
  function tick() {
    const now = Date.now();
    const names = new Map(allZones().map((z) => [z.id, z.name]));
    for (const [zid, t] of Object.entries(state.timers)) {
      if (t.end <= now && state.notified[zid] !== t.end) {
        state.notified[zid] = t.end;
        persist();
        // Pas d'alerte pour un minuteur fini depuis longtemps (page fermée entre-temps).
        if (now - t.end < 60000) alertUser("QE terminée", names.get(zid) || zid);
      }
    }
    if (!root || root.hidden) return;
    let changed = false;
    for (const [zid, key] of rendered) if (statusKey(zid) !== key) { changed = true; break; }
    if (changed) return refresh();
    root.querySelectorAll(".cd").forEach((el) => (el.textContent = fmtDuration(+el.dataset.end - now)));
    if (now % 30000 < 1000) root.querySelectorAll(".ago").forEach((el) => (el.textContent = fmtAgo(+el.dataset.since)));
    updateSummary();
  }

  WF.registerTab({ id: "qe", label: "Quêtes environnementales", icon: "🌿", mount, tick, onShow: refresh });
})();
