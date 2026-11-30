/* Onglet « Archimonstres » : journal d'observations partageable + estimation des apparitions.
 *
 * Règles connues (Methodwakfu, Wakfu 1.92) :
 *  - délai fixe selon le niveau (1 h, 2 h 30, 4 h) qui repart à l'APPARITION, pas à la mort ;
 *  - l'apparition n'a lieu qu'entre deux QE : si une QE est en cours, elle attend sa fin + 1 min ;
 *  - s'ils ne sont pas tués, jusqu'à 4 groupes peuvent s'accumuler.
 *
 * Observations possibles : apparu devant moi (heure exacte), vu (déjà là), tué, pas là.
 * Un « pas là » suivi d'un « vu »/« tué » encadre une apparition entre les deux.
 */
(function () {
  "use strict";
  const { esc, fmtDuration, fmtAgo, toast, alertUser } = WF;

  const KINDS = {
    spawn: { label: "Apparu devant moi", short: "Apparu", icon: "✨" },
    alive: { label: "Vu (déjà là)", short: "Vu", icon: "👁" },
    kill: { label: "Tué", short: "Tué", icon: "⚔" },
    absent: { label: "Pas là", short: "Pas là", icon: "✖" },
  };
  const MIN = 60000;
  const BRACKET_MAX = 20 * MIN; // largeur max d'un encadrement utilisé pour les stats de cycle

  const ARCHIS = (window.ARCHI_DATA?.archis || []);
  const byId = new Map(ARCHIS.map((a) => [a.id, a]));

  const state = WF.load("archi", {
    events: [],   // { id, a, t, k, s (serveur), by (pseudo) }
    pins: [],
    server: "",
    pseudo: "",
    margin: 6,    // minutes de marge pour la QE en cours (+1 min)
    notified: {}, // archiId -> début de fenêtre déjà notifié
    ui: { q: "", cd: "all", sort: "game", route: false, view: "list" },
  });
  const persist = () => WF.save("archi", state);

  let root, listEl, journalEl, statsEl, toolbarEl, viewBtns;
  const rendered = new Map();

  /* ---------- Formats ---------- */
  const fmtCd = (m) => (m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m / 60}h`);
  const clock = (t) => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const dayClock = (t) => {
    const d = new Date(t);
    const today = new Date().toDateString() === d.toDateString();
    return today ? clock(t) : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" }) + " " + clock(t);
  };
  const rid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  const sameServer = (e) => (e.s || "").trim().toLowerCase() === state.server.trim().toLowerCase();

  /* ---------- Analyse ---------- */
  function eventsFor(aid) {
    return state.events.filter((e) => e.a === aid && sameServer(e)).sort((x, y) => x.t - y.t);
  }

  /* Encadrements d'apparitions [lo, hi] déduits des observations. */
  function brackets(evts) {
    const out = [];
    let lastAbsent = null;
    for (const e of evts) {
      if (e.k === "spawn") {
        out.push({ lo: e.t, hi: e.t, exact: true });
        lastAbsent = null;
      } else if (e.k === "absent") {
        lastAbsent = e.t;
      } else if (lastAbsent !== null) {
        out.push({ lo: lastAbsent, hi: e.t, exact: false });
        lastAbsent = null;
      }
    }
    // Deux observations de la même apparition (ex. « apparu » puis « vu ») : on garde la plus précise.
    const merged = [];
    for (const b of out) {
      const p = merged[merged.length - 1];
      if (p && b.lo <= p.hi + 2 * MIN && b.hi - b.lo < MIN) merged[merged.length - 1] = b;
      else merged.push(b);
    }
    return { list: merged, pendingAbsent: lastAbsent };
  }

  function analyze(a, now = Date.now()) {
    const evts = eventsFor(a.id);
    const last = evts[evts.length - 1] || null;
    const { list, pendingAbsent } = brackets(evts);
    const cd = a.cd * MIN;
    const margin = (state.margin + 1) * MIN;
    const res = { evts, last, brackets: list, cd };

    // Présent ? (dernière observation = apparu / vu, et pas trop vieille : il a pu être tué depuis)
    res.alive = !!last && (last.k === "spawn" || last.k === "alive") && now - last.t < Math.min(cd, 90 * MIN);

    const b = list[list.length - 1];
    if (!b) {
      res.kind = evts.length ? "partial" : "none";
      return res;
    }
    res.lastSpawn = b;
    // Fenêtre de la k-ième apparition après la dernière connue.
    let k = 1, lo, hi;
    for (; k < 500; k++) {
      lo = b.lo + k * cd;
      hi = b.hi + k * (cd + margin);
      if (hi >= now) break;
    }
    // Un « pas là » pendant la fenêtre repousse son début (si personne ne l'a tué entre-temps).
    if (pendingAbsent && pendingAbsent > lo && pendingAbsent < hi) lo = pendingAbsent;
    res.k = k;
    res.lo = lo;
    res.hi = hi;
    res.kind = now < lo ? "wait" : "window";
    return res;
  }

  /* Cycles mesurés entre deux apparitions bien encadrées (pour vérifier les délais). */
  function cycles(a) {
    const { list } = brackets(eventsFor(a.id));
    const out = [];
    for (let i = 1; i < list.length; i++) {
      const p = list[i - 1], c = list[i];
      const lo = c.lo - p.hi, hi = c.hi - p.lo, mid = (lo + hi) / 2;
      const n = Math.max(1, Math.round(mid / (a.cd * MIN)));
      if ((hi - lo) / n <= BRACKET_MAX) out.push({ v: mid / n, err: (hi - lo) / n / 2, n });
    }
    return out;
  }

  const median = (xs) => {
    if (!xs.length) return null;
    const s = [...xs].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  /* ---------- Actions ---------- */
  function addEvent(aid, k, agoMin) {
    const t = Date.now() - Math.max(0, agoMin || 0) * MIN;
    state.events.push({ id: rid(), a: aid, t, k, s: state.server.trim(), by: state.pseudo.trim() });
    persist();
    refresh();
    toast(`${KINDS[k].icon} ${byId.get(aid)?.name} : ${KINDS[k].short.toLowerCase()} noté${agoMin ? ` (il y a ${agoMin} min)` : ""}`);
  }

  function deleteEvent(id) {
    state.events = state.events.filter((e) => e.id !== id);
    persist();
    refresh();
  }

  /* ---------- Partage ---------- */
  async function toCode(obj) {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    let out = bytes;
    if ("CompressionStream" in window) {
      const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
      out = new Uint8Array(await new Response(cs).arrayBuffer());
    }
    let bin = "";
    out.forEach((b) => (bin += String.fromCharCode(b)));
    return ("CompressionStream" in window ? "WFA1:" : "WFA0:") + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  async function fromCode(code) {
    code = code.trim();
    if (code.startsWith("{")) return JSON.parse(code);
    const m = code.match(/^WFA([01]):(.+)$/s);
    if (!m) throw new Error("code non reconnu");
    const b64 = m[2].replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
    let bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    if (m[1] === "1") {
      const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      bytes = new Uint8Array(await new Response(ds).arrayBuffer());
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function shareObject() {
    // Format compact : [id, archi, temps (s), type, serveur, pseudo]
    return {
      app: "wakfu-follow", kind: "archi", v: 1,
      e: state.events.map((e) => [e.id, e.a, Math.round(e.t / 1000), e.k, e.s || "", e.by || ""]),
    };
  }

  function mergeShared(obj) {
    if (!obj || obj.app !== "wakfu-follow" || obj.kind !== "archi" || !Array.isArray(obj.e)) throw new Error("données non reconnues");
    const have = new Set(state.events.map((e) => e.id));
    let added = 0;
    for (const r of obj.e) {
      const [id, a, ts, k, s, by] = r;
      if (have.has(id) || !byId.has(a) || !KINDS[k] || !Number.isFinite(ts)) continue;
      state.events.push({ id: String(id), a, t: ts * 1000, k, s: String(s || ""), by: String(by || "").slice(0, 30) });
      have.add(id);
      added++;
    }
    persist();
    refresh();
    return added;
  }

  /* ---------- Rendu ---------- */
  function mount(panel) {
    root = panel;
    const u = state.ui;
    const cds = [...new Set(ARCHIS.map((a) => a.cd))].sort((x, y) => x - y);
    panel.innerHTML = `
      <div class="qe-head">
        <div>
          <h1>Archimonstres</h1>
          <p class="muted">Note ce que tu vois en passant : <b>apparu devant toi</b>, <b>vu</b> (déjà là), <b>tué</b> ou <b>pas là</b>. Le site en déduit une fenêtre d'apparition. Partage tes notes pour que les estimations s'affinent.</p>
        </div>
        <div class="archi-id">
          <label>Serveur <input id="ar-server" maxlength="30" placeholder="ex : Ogrest" value="${esc(state.server)}"></label>
          <label>Pseudo <input id="ar-pseudo" maxlength="30" placeholder="ton pseudo" value="${esc(state.pseudo)}"></label>
          <div class="row">
            <button class="btn" id="ar-share" type="button">Partager mes données</button>
            <button class="btn" id="ar-import" type="button">Importer</button>
          </div>
        </div>
      </div>
      <div class="views" role="tablist">
        <button class="view-btn" data-view="list" type="button" role="tab">Archimonstres</button>
        <button class="view-btn" data-view="journal" type="button" role="tab">Journal <span class="count" id="ar-count"></span></button>
        <button class="view-btn" data-view="stats" type="button" role="tab">Calcul & stats</button>
      </div>
      <div class="toolbar" id="ar-toolbar">
        <input type="search" id="ar-q" placeholder="Chercher un archi ou une zone…" value="${esc(u.q)}" aria-label="Chercher">
        <select id="ar-cd" aria-label="Délai">
          <option value="all">Tous les délais</option>
          ${cds.map((c) => `<option value="${c}" ${String(u.cd) === String(c) ? "selected" : ""}>Délai ${fmtCd(c)}</option>`).join("")}
        </select>
        <select id="ar-sort" aria-label="Tri">
          <option value="game" ${u.sort === "game" ? "selected" : ""}>Ordre des niveaux</option>
          <option value="next" ${u.sort === "next" ? "selected" : ""}>Prochaine apparition d'abord</option>
        </select>
        <label class="switch"><input type="checkbox" id="ar-route" ${u.route ? "checked" : ""}> ★ Ma route seulement</label>
      </div>
      <div class="archi-grid" id="ar-list"></div>
      <div id="ar-journal"></div>
      <div id="ar-stats"></div>
      <p class="muted small source">Liste et délais : <a href="https://methodwakfu.com/pvm/les-archimonstres/" target="_blank" rel="noopener">Methodwakfu</a> via <a href="https://github.com/wakforge/wakforge.github.io" target="_blank" rel="noopener">Wak'Forge</a> (WAKFU 1.92). Seuls les archimonstres d'environnement (sur minuteur) sont listés.</p>

      <dialog id="ar-share-dlg">
        <form method="dialog" class="dlg">
          <h2>Partager mes données</h2>
          <p class="muted small">Envoie ce code (Discord, MP…) : la personne le colle dans « Importer ». Les observations déjà connues ne sont pas dupliquées.</p>
          <textarea id="ar-code-out" rows="5" readonly></textarea>
          <div class="row">
            <button class="btn primary" id="ar-copy" type="button">Copier le code</button>
            <button class="btn" id="ar-dl" type="button">Télécharger en fichier</button>
          </div>
          <div class="dlg-actions"><button class="btn ghost" value="close">Fermer</button></div>
        </form>
      </dialog>

      <dialog id="ar-import-dlg">
        <form method="dialog" class="dlg">
          <h2>Importer des données</h2>
          <p class="muted small">Colle un code de partage, ou choisis un fichier. Les observations sont ajoutées aux tiennes.</p>
          <textarea id="ar-code-in" rows="5" placeholder="WFA1:…"></textarea>
          <label class="btn">Choisir un fichier<input type="file" id="ar-file" accept=".json,.txt,application/json,text/plain" hidden></label>
          <div class="dlg-actions">
            <button class="btn ghost" value="cancel" formnovalidate>Annuler</button>
            <button class="btn primary" id="ar-do-import" type="button">Importer</button>
          </div>
        </form>
      </dialog>`;

    listEl = panel.querySelector("#ar-list");
    journalEl = panel.querySelector("#ar-journal");
    statsEl = panel.querySelector("#ar-stats");
    toolbarEl = panel.querySelector("#ar-toolbar");
    viewBtns = panel.querySelectorAll(".view-btn");

    viewBtns.forEach((b) => b.addEventListener("click", () => { u.view = b.dataset.view; persist(); refresh(); }));
    const bindUi = (sel, key, prop = "value", ev = "input") =>
      panel.querySelector(sel).addEventListener(ev, (e) => { u[key] = e.target[prop]; persist(); refresh(); });
    bindUi("#ar-q", "q");
    bindUi("#ar-cd", "cd", "value", "change");
    bindUi("#ar-sort", "sort", "value", "change");
    bindUi("#ar-route", "route", "checked", "change");
    panel.querySelector("#ar-server").addEventListener("change", (e) => { state.server = e.target.value.trim(); persist(); refresh(); });
    panel.querySelector("#ar-pseudo").addEventListener("change", (e) => { state.pseudo = e.target.value.trim(); persist(); });

    // Partage
    const shareDlg = panel.querySelector("#ar-share-dlg");
    const codeOut = panel.querySelector("#ar-code-out");
    panel.querySelector("#ar-share").addEventListener("click", async () => {
      if (!state.events.length) { toast("Aucune observation à partager pour l'instant"); return; }
      codeOut.value = await toCode(shareObject());
      shareDlg.showModal();
      codeOut.select();
    });
    panel.querySelector("#ar-copy").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(codeOut.value); toast("Code copié"); }
      catch (e) { codeOut.select(); document.execCommand("copy"); toast("Code copié"); }
    });
    panel.querySelector("#ar-dl").addEventListener("click", () => {
      const blob = new Blob([codeOut.value], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `archis-${(state.pseudo || "partage").replace(/\W+/g, "_")}-${new Date().toISOString().slice(0, 10)}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });

    // Import
    const impDlg = panel.querySelector("#ar-import-dlg");
    const codeIn = panel.querySelector("#ar-code-in");
    panel.querySelector("#ar-import").addEventListener("click", () => { codeIn.value = ""; impDlg.showModal(); });
    panel.querySelector("#ar-file").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (f) codeIn.value = await f.text();
      e.target.value = "";
    });
    panel.querySelector("#ar-do-import").addEventListener("click", async () => {
      try {
        const n = mergeShared(await fromCode(codeIn.value));
        impDlg.close();
        toast(n ? `${n} nouvelle${n > 1 ? "s" : ""} observation${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}` : "Rien de nouveau : tout était déjà là");
      } catch (err) {
        toast("Import impossible : " + err.message);
      }
    });

    for (const el of [listEl, journalEl]) el.addEventListener("click", onClick);
    listEl.addEventListener("input", (e) => {
      if (e.target.matches(".ago-in")) e.target.value = e.target.value.replace(/\D/g, "").slice(0, 3);
    });
    refresh();
  }

  function onClick(e) {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === "del") {
      if (confirm("Supprimer cette observation ?")) deleteEvent(btn.dataset.id);
      return;
    }
    const card = btn.closest("[data-archi]");
    const aid = card.dataset.archi;
    if (act === "pin") {
      const i = state.pins.indexOf(aid);
      if (i >= 0) state.pins.splice(i, 1); else state.pins.push(aid);
      persist();
      refresh();
    } else if (KINDS[act]) {
      const inp = card.querySelector(".ago-in");
      const ago = parseInt(inp?.value || "0", 10);
      if (inp) inp.value = "";
      addEvent(aid, act, ago);
    }
  }

  function visible() {
    const u = state.ui;
    const q = u.q.trim().toLowerCase();
    let list = ARCHIS.filter((a) => {
      if (u.route && !state.pins.includes(a.id)) return false;
      if (u.cd !== "all" && String(a.cd) !== String(u.cd)) return false;
      if (q && !a.name.toLowerCase().includes(q) && !a.zone.toLowerCase().includes(q)) return false;
      return true;
    });
    if (u.sort === "next") {
      const now = Date.now();
      const rank = (a) => {
        const r = analyze(a, now);
        if (r.alive) return [0, -r.last.t];
        if (r.kind === "window") return [1, r.hi];
        if (r.kind === "wait") return [2, r.lo];
        return [3, 0];
      };
      list = list.map((a) => [rank(a), a]).sort((x, y) => (x[0][0] - y[0][0]) || (x[0][1] - y[0][1])).map((x) => x[1]);
    }
    return list.filter((a) => state.pins.includes(a.id)).concat(list.filter((a) => !state.pins.includes(a.id)));
  }

  function stateKey(a) {
    const r = analyze(a);
    return [r.kind, r.k, r.lo, r.hi, r.alive, r.evts.length].join("|");
  }

  function predictionHtml(a, r) {
    const now = Date.now();
    const parts = [];
    if (r.alive) {
      parts.push(`<div class="ar-status alive"><span class="dot done"></span><span><b>Présent</b> · ${KINDS[r.last.k].short.toLowerCase()} <span class="ago" data-since="${r.last.t}">${fmtAgo(r.last.t)}</span>${r.last.by ? ` par ${esc(r.last.by)}` : ""}</span></div>`);
    }
    if (r.kind === "none") {
      parts.push(`<div class="ar-status"><span class="dot none"></span><span class="muted">Aucune observation sur ce serveur</span></div>`);
    } else if (r.kind === "partial") {
      parts.push(`<div class="ar-status"><span class="dot none"></span><span class="muted">Pas encore d'apparition encadrée. Note « pas là » puis « vu », ou « apparu devant moi ».</span></div>`);
    } else {
      const width = r.hi - r.lo;
      const unseen = r.k - 1;
      const lastTxt = r.lastSpawn.exact
        ? `à ${dayClock(r.lastSpawn.lo)}`
        : `entre ${dayClock(r.lastSpawn.lo)} et ${clock(r.lastSpawn.hi)}`;
      if (r.kind === "wait") {
        parts.push(`<div class="ar-status"><span class="dot run"></span><span>Prochaine apparition dans <b class="cd" data-end="${r.lo}">${fmtDuration(r.lo - now)}</b> <span class="muted">· entre ${clock(r.lo)} et ${clock(r.hi)}</span></span></div>`);
      } else {
        parts.push(`<div class="ar-status window"><span class="dot window"></span><span><b>Peut apparaître maintenant</b> <span class="muted">· fenêtre jusqu'à ${clock(r.hi)} (<span class="cd" data-end="${r.hi}">${fmtDuration(r.hi - now)}</span>)</span></span></div>`);
      }
      parts.push(`<div class="muted small">Dernière apparition connue ${lastTxt}${unseen ? ` · ${unseen} cycle${unseen > 1 ? "s" : ""} non observé${unseen > 1 ? "s" : ""}` : ""} · précision ±${Math.max(1, Math.round(width / 2 / MIN))} min</div>`);
    }
    return parts.join("");
  }

  function card(a) {
    const r = analyze(a);
    const pinned = state.pins.includes(a.id);
    const hist = r.evts.slice(-6).reverse();
    const cls = r.alive ? "alive" : r.kind;
    return `<article class="archi ${cls}${pinned ? " pinned" : ""}" data-archi="${a.id}">
      <header>
        <button class="pin" data-act="pin" type="button" aria-pressed="${pinned}" title="${pinned ? "Retirer de ma route" : "Ajouter à ma route"}">${pinned ? "★" : "☆"}</button>
        <div class="ar-title">
          <h3>${esc(a.name)}</h3>
          <div class="muted small">${esc(a.zone)}</div>
        </div>
        <span class="tr" title="Niveau ${esc(a.level)} · délai entre deux apparitions">niv. ${esc(a.level)} · ⟳ ${fmtCd(a.cd)}</span>
      </header>
      ${predictionHtml(a, r)}
      <div class="row ar-actions">
        <button class="btn obs spawn" data-act="spawn" type="button" title="Tu l'as vu apparaître : heure exacte">✨ Apparu</button>
        <button class="btn obs" data-act="alive" type="button" title="Il était déjà là quand tu es arrivé">👁 Vu</button>
        <button class="btn obs" data-act="kill" type="button" title="Tu l'as tué (ou vu mourir)">⚔ Tué</button>
        <button class="btn obs" data-act="absent" type="button" title="Tu es passé dans la zone et il n'y était pas">✖ Pas là</button>
        <label class="ago-field" title="Si tu notes en retard"><span>il y a</span><input class="ago-in" inputmode="numeric" maxlength="3" placeholder="0" aria-label="Il y a combien de minutes"><span>min</span></label>
      </div>
      ${hist.length ? `<details class="quests"><summary>Historique (${r.evts.length})</summary><ul class="hist">${hist.map((e) =>
        `<li><span class="k-${e.k}">${KINDS[e.k].icon} ${KINDS[e.k].short}</span> <span class="muted">${dayClock(e.t)}${e.by ? " · " + esc(e.by) : ""}</span></li>`).join("")}</ul></details>` : ""}
    </article>`;
  }

  function renderJournal() {
    const evts = [...state.events].sort((x, y) => y.t - x.t);
    const other = evts.filter((e) => !sameServer(e)).length;
    const shown = evts.filter(sameServer).slice(0, 300);
    journalEl.innerHTML = shown.length
      ? `<p class="muted small">${shown.length} observation${shown.length > 1 ? "s" : ""} sur le serveur « ${esc(state.server || "non renseigné")} »${other ? ` · ${other} sur d'autres serveurs (masquées)` : ""}.</p>
         <div class="table-wrap"><table class="journal">
           <thead><tr><th>Quand</th><th>Archimonstre</th><th>Observation</th><th>Par</th><th></th></tr></thead>
           <tbody>${shown.map((e) => `<tr>
             <td>${dayClock(e.t)}</td>
             <td>${esc(byId.get(e.a)?.name || e.a)}</td>
             <td class="k-${e.k}">${KINDS[e.k].icon} ${KINDS[e.k].label}</td>
             <td>${esc(e.by || "—")}</td>
             <td><button class="btn ghost icon-sm" data-act="del" data-id="${esc(e.id)}" type="button" title="Supprimer">✕</button></td>
           </tr>`).join("")}</tbody>
         </table></div>`
      : `<p class="empty">Aucune observation sur ce serveur pour l'instant.${other ? `<br>${other} observation(s) sur d'autres serveurs : vérifie le champ « Serveur ».` : ""}</p>`;
  }

  function renderStats() {
    const groups = new Map();
    let perArchi = [];
    for (const a of ARCHIS) {
      const cs = cycles(a);
      if (!groups.has(a.cd)) groups.set(a.cd, []);
      groups.get(a.cd).push(...cs.map((c) => c.v));
      if (cs.length) perArchi.push([a, cs]);
    }
    const rows = [...groups.entries()].sort((x, y) => x[0] - y[0]).map(([cd, vs]) => {
      const med = median(vs);
      return `<tr><td>⟳ ${fmtCd(cd)}</td><td>${vs.length}</td>
        <td>${med ? fmtDuration(med) : "—"}</td>
        <td>${vs.length ? fmtDuration(Math.min(...vs)) + " – " + fmtDuration(Math.max(...vs)) : "—"}</td>
        <td>${med ? "+" + Math.round((med - cd * MIN) / MIN) + " min" : "—"}</td></tr>`;
    }).join("");
    perArchi = perArchi.sort((x, y) => y[1].length - x[1].length).slice(0, 20);

    statsEl.innerHTML = `
      <div class="stats-grid">
        <section class="card-box">
          <h2>Cycles mesurés (serveur « ${esc(state.server || "non renseigné")} »)</h2>
          <p class="muted small">Temps réel entre deux apparitions, calculé à partir de vos observations. Il est un peu plus long que le délai officiel, à cause de la QE en cours. Plus vous notez de choses, plus c'est fiable.</p>
          <div class="table-wrap"><table class="journal">
            <thead><tr><th>Délai officiel</th><th>Cycles mesurés</th><th>Médiane</th><th>Min – max</th><th>Retard moyen</th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
          ${perArchi.length ? `<h3 class="sub">Par archimonstre</h3><ul class="hist">${perArchi.map(([a, cs]) =>
            `<li><b>${esc(a.name)}</b> <span class="muted">· ${cs.length} cycle${cs.length > 1 ? "s" : ""} · médiane ${fmtDuration(median(cs.map((c) => c.v)))} (officiel ${fmtCd(a.cd)})</span></li>`).join("")}</ul>` : ""}
        </section>
        <section class="card-box">
          <h2>Réglage de l'estimation</h2>
          <label class="inline">Marge pour la QE en cours :
            <input id="ar-margin" inputmode="numeric" maxlength="2" value="${state.margin}"> min (+1 min)
          </label>
          <p class="muted small">À chaque cycle, l'archi peut arriver jusqu'à cette marge après la fin de son délai. Mets plus si les zones ont souvent des troupeaux (QE de 30 min).</p>
        </section>
        <section class="card-box method">
          <h2>Comment c'est calculé</h2>
          <ol>
            <li><b>Le délai repart à l'apparition</b>, pas à la mort : 1 h, 2 h 30 ou 4 h selon le niveau.</li>
            <li><b>L'archi n'apparaît qu'entre deux QE.</b> Une fois le délai écoulé, il attend la fin de la QE en cours, plus 1 min, et prend la place de la QE suivante. Astuce : si la QE précédente est finie depuis plus d'1 min et qu'aucune nouvelle n'a démarré, l'archi vient sans doute d'apparaître.</li>
            <li><b>Encadrer l'apparition :</b> « ✨ Apparu » donne l'heure exacte. « ✖ Pas là » puis « 👁 Vu » ou « ⚔ Tué » plus tard veut dire qu'il est apparu entre ces deux moments.</li>
            <li><b>Prochaine fenêtre :</b> du <i>début de l'encadrement + délai</i> à la <i>fin de l'encadrement + délai + marge</i>. Si personne ne l'a vu depuis, on enchaîne les cycles, et la fenêtre s'élargit à chaque cycle non observé.</li>
            <li><b>« Pas là » pendant la fenêtre</b> repousse son début (en supposant que personne ne l'a tué juste avant ton passage).</li>
            <li><b>Les cycles mesurés</b> (onglet ci-dessus) comparent les apparitions bien encadrées pour vérifier le délai réel.</li>
          </ol>
          <p class="muted small">Ce n'est qu'une estimation : un archi tué par quelqu'un d'autre sans que personne ne le note peut fausser un « pas là ». Les observations sont propres à chaque serveur : renseigne bien le tien.</p>
        </section>
      </div>`;
    statsEl.querySelector("#ar-margin").addEventListener("change", (e) => {
      const v = parseInt(e.target.value, 10);
      state.margin = Number.isFinite(v) ? Math.min(60, Math.max(0, v)) : 6;
      persist();
      toast(`Marge réglée à ${state.margin} min`);
    });
  }

  function refresh() {
    if (!listEl) return;
    const view = ["list", "journal", "stats"].includes(state.ui.view) ? state.ui.view : "list";
    viewBtns.forEach((b) => { const on = b.dataset.view === view; b.classList.toggle("active", on); b.setAttribute("aria-selected", on); });
    toolbarEl.hidden = listEl.hidden = view !== "list";
    journalEl.hidden = view !== "journal";
    statsEl.hidden = view !== "stats";
    root.querySelector("#ar-count").textContent = state.events.filter(sameServer).length || "";
    rendered.clear();
    if (view === "list") {
      // garde les « il y a X min » en cours de saisie
      const agos = {};
      listEl.querySelectorAll(".ago-in").forEach((i) => { if (i.value) agos[i.closest("[data-archi]").dataset.archi] = i.value; });
      const list = visible();
      listEl.innerHTML = list.length ? list.map(card).join("")
        : `<p class="empty">${state.ui.route ? "Ta route est vide : clique sur ☆ sur un archimonstre pour l'ajouter." : "Aucun archimonstre ne correspond."}</p>`;
      list.forEach((a) => rendered.set(a.id, stateKey(a)));
      for (const [aid, v] of Object.entries(agos)) {
        const i = listEl.querySelector(`[data-archi="${aid}"] .ago-in`);
        if (i) i.value = v;
      }
    } else if (view === "journal") renderJournal();
    else renderStats();
  }

  function tick() {
    const now = Date.now();
    // Alerte quand la fenêtre d'un archi de « Ma route » s'ouvre.
    for (const aid of state.pins) {
      const a = byId.get(aid);
      if (!a) continue;
      const r = analyze(a, now);
      if (r.kind === "window" && !r.alive && state.notified[aid] !== r.lo && now - r.lo < 60000) {
        state.notified[aid] = r.lo;
        persist();
        alertUser("Archimonstre", `${a.name} peut apparaître (${a.zone})`);
      }
    }
    if (!root || root.hidden || state.ui.view !== "list") return;
    for (const [aid, key] of rendered) {
      if (stateKey(byId.get(aid)) !== key) return refresh();
    }
    root.querySelectorAll(".cd").forEach((el) => (el.textContent = fmtDuration(+el.dataset.end - now)));
    if (now % 30000 < 1000) root.querySelectorAll(".ago").forEach((el) => (el.textContent = fmtAgo(+el.dataset.since)));
  }

  /* Utilisé par l'onglet QE : archis d'une zone et état estimé au moment donné. */
  WF.archi = {
    forZone(zid, at = Date.now()) {
      return ARCHIS.filter((a) => (a.qeZones || []).includes(zid)).map((a) => ({ a, r: analyze(a, at) }));
    },
    hasZone(zid) {
      return ARCHIS.some((a) => (a.qeZones || []).includes(zid));
    },
    logSpawn(aid, t) {
      state.events.push({ id: rid(), a: aid, t: Math.min(t, Date.now()), k: "spawn", s: state.server.trim(), by: state.pseudo.trim() });
      persist();
      if (root && !root.hidden) refresh();
    },
    clock,
  };

  WF.registerTab({ id: "archi", label: "Archimonstres", icon: "👑", mount, tick, onShow: refresh });
})();
