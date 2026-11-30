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
  const HINT_AFTER = 90 * 1000; // QE finie depuis 1 min 30 sans nouvelle QE -> archi probable

  const state = WF.load("qe", {
    timers: {},   // zoneId -> { end, start }
    free: {},     // zoneId -> timestamp (QE marquée finie à la main)
    pins: [],     // zones de « Ma route »
    custom: [],   // zones ajoutées à la main : { id, name, tranche }
    notified: {}, // zoneId -> end déjà notifié
    archiNoted: {},    // zoneId -> fin de QE pour laquelle un archi a été noté
    hintNotified: {},  // zoneId -> fin de QE pour laquelle l'alerte « va voir » a été donnée
    ui: { q: "", tranche: "all", route: false, sort: "game", view: "zones" },
  });
  const persist = () => WF.save("qe", state);

  let root, listEl, summaryEl, trackedEl, zonesToolbar, viewBtns;
  const rendered = new Map(); // zoneId -> statut affiché (pour savoir quand redessiner)

  /* ---------- Données ---------- */
  let zoneCache = null;
  function allZones() {
    if (zoneCache) return zoneCache;
    const base = (window.QE_DATA?.zones || []).map((z, i) => ({ ...z, idx: i }));
    const custom = state.custom.map((z, i) => ({
      id: z.id, name: z.name, tranche: z.tranche, tranches: [z.tranche], quests: [], custom: true, idx: 1000 + i,
      min: parseInt(TRANCHES[z.tranche]) || 999,
    }));
    zoneCache = base.concat(custom).sort((a, b) => (a.min - b.min) || (a.idx - b.idx));
    return zoneCache;
  }
  const zoneById = (id) => allZones().find((z) => z.id === id);

  /* running = QE en cours ; done = QE terminée (temps écoulé ou « Finie ») ; none = rien de noté */
  function status(zid, now = Date.now()) {
    const t = state.timers[zid];
    if (t && now < t.end) return { kind: "running", end: t.end };
    if (t) return { kind: "done", since: t.end };
    if (state.free[zid]) return { kind: "done", since: state.free[zid] };
    return { kind: "none" };
  }
  const trackedIds = () => allZones().map((z) => z.id).filter((id) => status(id).kind !== "none");

  /* ---------- Actions ---------- */
  function startTimer(zid, ms) {
    if (!ms || ms <= 0) { toast("Indique au moins des minutes ou des secondes"); return; }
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
          <p class="muted">Quand tu passes dans une zone, note le temps restant de la QE en cours (minutes puis secondes, <kbd>Tab</kbd> pour passer d'une case à l'autre, <kbd>Entrée</kbd> pour lancer).</p>
        </div>
        <div class="qe-summary" id="qe-summary" aria-live="polite"></div>
      </div>
      <div class="views" role="tablist">
        <button class="view-btn" data-view="zones" type="button" role="tab">Toutes les zones</button>
        <button class="view-btn" data-view="tracked" type="button" role="tab">Mes QE notées <span class="count" id="qe-count"></span></button>
      </div>
      <div class="toolbar" id="qe-toolbar">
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
      <div class="tracked" id="qe-tracked"></div>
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
    trackedEl = panel.querySelector("#qe-tracked");
    summaryEl = panel.querySelector("#qe-summary");
    zonesToolbar = panel.querySelector("#qe-toolbar");
    viewBtns = panel.querySelectorAll(".view-btn");

    viewBtns.forEach((b) => b.addEventListener("click", () => { u.view = b.dataset.view; persist(); refresh(); }));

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
      zoneCache = null;
      persist();
      refresh();
      toast(`Zone « ${name} » ajoutée`);
    });

    for (const el of [listEl, trackedEl]) {
      el.addEventListener("click", onClick);
      el.addEventListener("submit", onSubmit);
      el.addEventListener("focusin", (e) => { if (e.target.matches(".t-min, .t-sec")) e.target.select(); });
      el.addEventListener("input", (e) => {
        if (e.target.matches(".t-min, .t-sec")) e.target.value = e.target.value.replace(/\D/g, "").slice(0, e.target.maxLength);
      });
    }

    refresh();
  }

  function onSubmit(e) {
    e.preventDefault();
    const f = e.target;
    const zid = f.closest("[data-zone]").dataset.zone;
    const m = parseInt(f.elements.min.value || "0", 10);
    const s = parseInt(f.elements.sec.value || "0", 10);
    if (s > 59) { toast("Les secondes vont de 0 à 59"); f.elements.sec.focus(); return; }
    startTimer(zid, (m * 60 + s) * 1000);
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
    else if (act === "archi") {
      const s = status(zid);
      if (s.kind !== "done" || !WF.archi) return;
      WF.archi.logSpawn(btn.dataset.archi, s.since + 60000);
      state.archiNoted[zid] = s.since;
      persist();
      refresh();
      toast(`✨ Apparition notée vers ${WF.archi.clock(s.since + 60000)} (onglet Archimonstres)`);
    }
    else if (act === "delete") {
      const z = state.custom.find((c) => c.id === zid);
      if (z && confirm(`Supprimer la zone « ${z.name} » ?`)) {
        state.custom = state.custom.filter((c) => c.id !== zid);
        state.pins = state.pins.filter((p) => p !== zid);
        zoneCache = null;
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
        if (s.kind === "done") return [1, s.since];
        return [2, 0];
      };
      zones = zones.map((z) => [rank(z), z]).sort((a, b) => (a[0][0] - b[0][0]) || (a[0][1] - b[0][1])).map((x) => x[1]);
    }
    // Les zones de « Ma route » restent en haut.
    return zones.filter((z) => state.pins.includes(z.id)).concat(zones.filter((z) => !state.pins.includes(z.id)));
  }

  function statusKey(zid) {
    const s = status(zid);
    const hint = s.kind === "done" && Date.now() - s.since >= HINT_AFTER ? "h" + (state.archiNoted[zid] === s.since ? "n" : "") : "";
    return s.kind + (s.end || s.since || "") + hint;
  }

  /* Indice archimonstre : QE finie depuis plus d'1 min 30 dans une zone qui a des archis. */
  function archiHint(zid, s) {
    if (s.kind !== "done" || !WF.archi || !WF.archi.hasZone(zid)) return "";
    if (Date.now() - s.since < HINT_AFTER) return "";
    const spawnT = s.since + 60000;
    const at = WF.archi.clock(spawnT);
    if (state.archiNoted[zid] === s.since) {
      return `<div class="archi-hint ok">✨ Archimonstre noté, apparu vers ${at}. Note la prochaine QE quand elle démarre.</div>`;
    }
    const rank = { window: 0, partial: 1, none: 1, wait: 2 };
    const list = WF.archi.forZone(zid, spawnT).sort((x, y) => rank[x.r.kind] - rank[y.r.kind]);
    const verdict = (r) => {
      if (r.kind === "window") return `<span class="good">dans sa fenêtre : très probable</span>`;
      if (r.kind === "wait") return `<span class="muted">peu probable : attendu entre ${WF.archi.clock(r.lo)} et ${WF.archi.clock(r.hi)}</span>`;
      return `<span class="muted">pas encore de données</span>`;
    };
    return `<div class="archi-hint">
      <div><b>👀 Va voir !</b> QE finie depuis plus d'1 min 30. Si aucune nouvelle QE n'a démarré, un <b>archimonstre</b> est probablement apparu vers <b>${at}</b>.</div>
      <ul>${list.map(({ a, r }) => `<li><span><b>${esc(a.name)}</b> · ${verdict(r)}${r.alive ? ` <span class="muted">(déjà signalé présent)</span>` : ""}</span>
        <button class="btn obs spawn" data-act="archi" data-archi="${esc(a.id)}" type="button" tabindex="-1">✨ C'est lui</button></li>`).join("")}</ul>
      <div class="muted small">Une nouvelle QE a démarré ? Note simplement son temps.</div>
    </div>`;
  }

  function statusHtml(s) {
    if (s.kind === "running") {
      return `<span class="dot run"></span><span>QE en cours · fin dans <b class="cd" data-end="${s.end}">${fmtDuration(s.end - Date.now())}</b> <span class="muted">(${fmtClock(s.end)})</span></span>`;
    }
    if (s.kind === "done") {
      return `<span class="dot done"></span><span><b>Terminée</b> depuis <b class="since-cd" data-since="${s.since}">${fmtDuration(Date.now() - s.since)}</b> <span class="muted">(${fmtClock(s.since)})</span></span>`;
    }
    return `<span class="dot none"></span><span class="muted">Pas d'info</span>`;
  }

  /* Formulaire minutes / secondes. Seuls les deux champs sont dans l'ordre de Tab. */
  function timeForm(compact) {
    return `<form class="row timer-form${compact ? " compact" : ""}" autocomplete="off">
        <label class="t-field"><input name="min" class="t-min" inputmode="numeric" maxlength="3" placeholder="0" aria-label="Minutes"><span>min</span></label>
        <label class="t-field"><input name="sec" class="t-sec" inputmode="numeric" maxlength="2" placeholder="00" aria-label="Secondes"><span>s</span></label>
        <button class="btn primary" type="submit" tabindex="-1">Lancer</button>
      </form>`;
  }

  function runningActions() {
    return `<button class="btn primary" data-act="finish" type="button" tabindex="-1">✓ Finie</button>
      <button class="btn ghost" data-act="minus" type="button" tabindex="-1" title="Retirer 1 minute">−1 min</button>
      <button class="btn ghost" data-act="plus" type="button" tabindex="-1" title="Ajouter 1 minute">+1 min</button>`;
  }

  function zoneCard(z) {
    const s = status(z.id);
    const pinned = state.pins.includes(z.id);

    const actions = s.kind === "running"
      ? `<div class="row">${runningActions()}<button class="btn ghost" data-act="clear" type="button" tabindex="-1" title="Effacer le minuteur">✕</button></div>`
      : `<div class="row">${timeForm()}${s.kind !== "none" ? `<button class="btn ghost" data-act="clear" type="button" tabindex="-1" title="Remettre à « pas d'info »">✕</button>` : ""}</div>
         <div class="row quick">${QUICK.map((m) => `<button class="chip" data-act="quick" data-min="${m}" type="button" tabindex="-1">${m} min</button>`).join("")}</div>`;

    const quests = z.quests.length
      ? `<details class="quests"><summary tabindex="-1">QE possibles ici (${z.quests.length})</summary><ul>${z.quests.map((q) =>
          `<li>${esc(q.name)} ${q.types.map((t) => `<span class="tag t-${t}">${TYPE_LABEL[t] || t}</span>`).join("")}</li>`).join("")}</ul></details>`
      : (z.custom ? `<button class="link danger" data-act="delete" type="button" tabindex="-1">Supprimer cette zone</button>` : "");

    return `<article class="zone ${s.kind}${pinned ? " pinned" : ""}" data-zone="${esc(z.id)}">
      <header>
        <button class="pin" data-act="pin" type="button" tabindex="-1" aria-pressed="${pinned}" title="${pinned ? "Retirer de ma route" : "Ajouter à ma route"}">${pinned ? "★" : "☆"}</button>
        <h3>${esc(z.name)}</h3>
        <span class="tr" title="Niveaux ${z.tranches.map((t) => TRANCHES[t]).join(", ")}">${z.tranches.join("·")}</span>
      </header>
      <div class="status">${statusHtml(s)}</div>
      ${archiHint(z.id, s)}
      ${actions}
      ${quests}
    </article>`;
  }

  /* Écran « Mes QE notées » : une ligne par zone notée, de la plus ancienne fin à la plus lointaine. */
  function trackedRow(z) {
    const s = status(z.id);
    const pinned = state.pins.includes(z.id);
    const actions = s.kind === "running"
      ? `<div class="row">${runningActions()}</div>`
      : `<div class="row">${timeForm(true)}</div>`;
    return `<div class="trow ${s.kind}" data-zone="${esc(z.id)}">
      <div class="trow-name"><span class="pin-mini" aria-hidden="true">${pinned ? "★" : ""}</span><b>${esc(z.name)}</b> <span class="tr">${z.tranches.join("·")}</span></div>
      <div class="status">${statusHtml(s)}</div>
      ${actions}
      <button class="btn ghost icon-sm" data-act="clear" type="button" tabindex="-1" title="Retirer de la liste">✕</button>
      ${archiHint(z.id, s)}
    </div>`;
  }

  function renderTracked() {
    const now = Date.now();
    const zones = trackedIds().map(zoneById).filter(Boolean);
    const when = (z) => { const s = status(z.id, now); return s.end || s.since; };
    zones.sort((a, b) => when(a) - when(b));
    const done = zones.filter((z) => status(z.id, now).kind === "done");
    const running = zones.filter((z) => status(z.id, now).kind === "running");
    trackedEl.innerHTML = zones.length
      ? (done.length ? `<h2 class="tgroup">Terminées · à re-noter quand tu y repasses <span class="count">${done.length}</span></h2>${done.map(trackedRow).join("")}` : "")
        + (running.length ? `<h2 class="tgroup">En cours <span class="count">${running.length}</span></h2>${running.map(trackedRow).join("")}` : "")
      : `<p class="empty">Aucune QE notée pour l'instant.<br>Va dans « Toutes les zones » et note le temps restant d'une QE.</p>`;
    return zones.map((z) => z.id);
  }

  /* Conserve ce qui est en train d'être tapé quand l'écran se redessine. */
  function snapshotInputs(container) {
    const vals = [];
    container.querySelectorAll(".t-min, .t-sec").forEach((i) => {
      if (i.value) vals.push([i.closest("[data-zone]").dataset.zone, i.name, i.value]);
    });
    const a = document.activeElement;
    const focus = a && container.contains(a) && a.matches(".t-min, .t-sec")
      ? [a.closest("[data-zone]").dataset.zone, a.name, a.selectionStart] : null;
    return { vals, focus };
  }
  function restoreInputs(container, snap) {
    const find = (zid, name) => container.querySelector(`[data-zone="${CSS.escape(zid)}"] input[name="${name}"]`);
    snap.vals.forEach(([zid, name, v]) => { const i = find(zid, name); if (i) i.value = v; });
    if (snap.focus) {
      const i = find(snap.focus[0], snap.focus[1]);
      if (i) { i.focus(); try { i.setSelectionRange(snap.focus[2], snap.focus[2]); } catch (e) { /* ignore */ } }
    }
  }

  function refresh() {
    if (!listEl) return;
    const view = state.ui.view === "tracked" ? "tracked" : "zones";
    viewBtns.forEach((b) => { const on = b.dataset.view === view; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
    zonesToolbar.hidden = view !== "zones";
    listEl.hidden = view !== "zones";
    trackedEl.hidden = view !== "tracked";
    root.querySelector("#qe-count").textContent = trackedIds().length || "";

    rendered.clear();
    if (view === "zones") {
      const snap = snapshotInputs(listEl);
      const zones = visibleZones();
      listEl.innerHTML = zones.length
        ? zones.map(zoneCard).join("")
        : `<p class="empty">${state.ui.route ? "Ta route est vide : clique sur ☆ sur une zone pour l'ajouter." : "Aucune zone ne correspond."}</p>`;
      zones.forEach((z) => rendered.set(z.id, statusKey(z.id)));
      restoreInputs(listEl, snap);
    } else {
      const snap = snapshotInputs(trackedEl);
      renderTracked().forEach((id) => rendered.set(id, statusKey(id)));
      restoreInputs(trackedEl, snap);
    }
    updateSummary();
  }

  function updateSummary() {
    const now = Date.now();
    const running = Object.entries(state.timers).filter(([, t]) => t.end > now).sort((a, b) => a[1].end - b[1].end);
    if (!running.length) {
      summaryEl.innerHTML = `<span class="muted">Aucune QE en cours</span>`;
      document.title = "Wakfu Follow";
      return;
    }
    const [zid, t] = running[0];
    summaryEl.innerHTML = `<b>${running.length}</b> QE en cours<br><span class="muted">prochaine fin :</span> ${esc(zoneById(zid)?.name || zid)} · <b>${fmtDuration(t.end - now)}</b>`;
    document.title = `(${fmtDuration(t.end - now)}) Wakfu Follow`;
  }

  /* Chaque seconde : comptes à rebours, alertes de fin, redessin si un statut change. */
  function tick() {
    const now = Date.now();
    for (const [zid, t] of Object.entries(state.timers)) {
      if (t.end <= now && state.notified[zid] !== t.end) {
        state.notified[zid] = t.end;
        persist();
        // Pas d'alerte pour un minuteur fini depuis longtemps (page fermée entre-temps).
        if (now - t.end < 60000) alertUser("QE terminée", zoneById(zid)?.name || zid);
      }
    }
    // 1 min 30 après la fin : « va voir », un archi est peut-être apparu.
    if (WF.archi) {
      for (const zid of trackedIds()) {
        const s = status(zid, now);
        const age = now - (s.since || 0);
        if (s.kind === "done" && age >= HINT_AFTER && age < HINT_AFTER + 60000 &&
            state.hintNotified[zid] !== s.since && state.archiNoted[zid] !== s.since && WF.archi.hasZone(zid)) {
          state.hintNotified[zid] = s.since;
          persist();
          alertUser("Va voir !", `${zoneById(zid)?.name || zid} : QE finie depuis 1 min 30, archimonstre possible`);
        }
      }
    }
    if (!root || root.hidden) return;
    let changed = false;
    for (const [zid, key] of rendered) if (statusKey(zid) !== key) { changed = true; break; }
    if (changed) return refresh();
    root.querySelectorAll(".cd").forEach((el) => (el.textContent = fmtDuration(+el.dataset.end - now)));
    root.querySelectorAll(".since-cd").forEach((el) => (el.textContent = fmtDuration(now - +el.dataset.since)));
    if (now % 30000 < 1000) root.querySelectorAll(".ago").forEach((el) => (el.textContent = fmtAgo(+el.dataset.since)));
    updateSummary();
  }

  WF.registerTab({ id: "qe", label: "Quêtes environnementales", icon: "🌿", mount, tick, onShow: refresh });
})();
