/* Wakfu Follow – noyau : onglets, sauvegarde navigateur, utilitaires. */
(function () {
  "use strict";

  const PREFIX = "wf:";
  const tabs = [];
  let current = null;

  /* ---------- Sauvegarde (localStorage) ---------- */
  const clone = (o) => JSON.parse(JSON.stringify(o));

  function load(ns, defaults) {
    let saved = null;
    try {
      const raw = localStorage.getItem(PREFIX + ns);
      saved = raw ? JSON.parse(raw) : null;
    } catch (e) { /* stockage indisponible */ }
    return deepMerge(clone(defaults), saved || {});
  }

  function deepMerge(base, extra) {
    for (const k of Object.keys(extra)) {
      const v = extra[k];
      if (v && typeof v === "object" && !Array.isArray(v) && base[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
        deepMerge(base[k], v);
      } else {
        base[k] = v;
      }
    }
    return base;
  }

  function save(ns, value) {
    try {
      localStorage.setItem(PREFIX + ns, JSON.stringify(value));
      return true;
    } catch (e) {
      toast("Impossible d'enregistrer dans ce navigateur (navigation privée ?)");
      return false;
    }
  }

  function exportAll() {
    const out = { app: "wakfu-follow", version: 1, exportedAt: new Date().toISOString(), data: {} };
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX)) out.data[k.slice(PREFIX.length)] = JSON.parse(localStorage.getItem(k));
      }
    } catch (e) { /* ignore */ }
    return out;
  }

  function importAll(obj) {
    if (!obj || obj.app !== "wakfu-follow" || typeof obj.data !== "object") throw new Error("Fichier non reconnu");
    for (const [k, v] of Object.entries(obj.data)) localStorage.setItem(PREFIX + k, JSON.stringify(v));
  }

  function resetAll() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX)) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  }

  /* ---------- Réglages globaux ---------- */
  const settings = load("settings", { notifications: false, sound: true });
  const saveSettings = () => save("settings", settings);

  /* ---------- Utilitaires ---------- */
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function fmtDuration(ms) {
    const neg = ms < 0;
    let s = Math.max(0, Math.round(Math.abs(ms) / 1000));
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const pad = (n) => String(n).padStart(2, "0");
    const txt = h ? `${h}h${pad(m)}` : `${m}:${pad(s)}`;
    return neg ? "-" + txt : txt;
  }

  function fmtAgo(ts) {
    const d = Date.now() - ts;
    if (d < 60e3) return "à l'instant";
    if (d < 3600e3) return `il y a ${Math.floor(d / 60e3)} min`;
    if (d < 86400e3) return `il y a ${Math.floor(d / 3600e3)} h`;
    return `il y a ${Math.floor(d / 86400e3)} j`;
  }

  function fmtClock(ts) {
    return new Date(ts).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  }

  let toastTimer = null;
  function toast(msg) {
    const t = document.getElementById("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  /* Alerte : notification système + petit son. */
  let audioCtx = null;
  function beep() {
    if (!settings.sound) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audioCtx.currentTime;
      [0, 0.18].forEach((off, i) => {
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.frequency.value = i ? 990 : 660;
        g.gain.setValueAtTime(0.0001, t0 + off);
        g.gain.exponentialRampToValueAtTime(0.18, t0 + off + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.16);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0 + off);
        o.stop(t0 + off + 0.17);
      });
    } catch (e) { /* ignore */ }
  }

  function alertUser(title, body) {
    toast(`${title} – ${body}`);
    beep();
    if (settings.notifications && "Notification" in window && Notification.permission === "granted") {
      try { new Notification(title, { body, tag: title + body }); } catch (e) { /* ignore */ }
    }
  }

  /* ---------- Onglets ---------- */
  function registerTab(tab) { tabs.push(tab); }

  function renderNav() {
    const nav = document.getElementById("tabs");
    nav.innerHTML = tabs.map((t) =>
      `<a class="tab" href="#${t.id}" data-tab="${t.id}" role="tab"><span aria-hidden="true">${t.icon || ""}</span> ${esc(t.label)}</a>`
    ).join("") + `<span class="tab tab-soon" title="Les prochains suivis arriveront ici">+ à venir</span>`;
  }

  function show(id) {
    const tab = tabs.find((t) => t.id === id) || tabs[0];
    if (!tab) return;
    document.querySelectorAll("#tabs .tab[data-tab]").forEach((a) => {
      const on = a.dataset.tab === tab.id;
      a.classList.toggle("active", on);
      a.setAttribute("aria-selected", on);
    });
    document.querySelectorAll(".panel").forEach((p) => (p.hidden = p.dataset.tab !== tab.id));
    let panel = document.querySelector(`.panel[data-tab="${tab.id}"]`);
    if (!panel) {
      panel = document.createElement("section");
      panel.className = "panel";
      panel.dataset.tab = tab.id;
      document.getElementById("panels").appendChild(panel);
      tab.mount(panel);
    }
    current = tab;
    if (tab.onShow) tab.onShow();
  }

  /* ---------- Dialogue Réglages / Sauvegarde ---------- */
  function setupSettingsDialog() {
    const dlg = document.getElementById("settings-dialog");
    const notif = dlg.querySelector("#set-notif");
    const sound = dlg.querySelector("#set-sound");

    document.getElementById("open-settings").addEventListener("click", () => {
      notif.checked = settings.notifications;
      sound.checked = settings.sound;
      dlg.showModal();
    });

    notif.addEventListener("change", async () => {
      if (notif.checked) {
        if (!("Notification" in window)) { toast("Notifications non supportées ici"); notif.checked = false; return; }
        const p = await Notification.requestPermission();
        if (p !== "granted") { toast("Notifications refusées par le navigateur"); notif.checked = false; return; }
      }
      settings.notifications = notif.checked;
      saveSettings();
    });
    sound.addEventListener("change", () => { settings.sound = sound.checked; saveSettings(); if (sound.checked) beep(); });

    dlg.querySelector("#btn-export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(exportAll(), null, 1)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `wakfu-follow-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });

    dlg.querySelector("#file-import").addEventListener("change", async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        importAll(JSON.parse(await f.text()));
        location.reload();
      } catch (err) {
        toast("Import impossible : " + err.message);
      }
      e.target.value = "";
    });

    dlg.querySelector("#btn-reset").addEventListener("click", () => {
      if (confirm("Effacer toute ta progression et tous les minuteurs ? (pense à exporter avant)")) {
        resetAll();
        location.reload();
      }
    });
  }

  function start() {
    renderNav();
    setupSettingsDialog();
    window.addEventListener("hashchange", () => show(location.hash.slice(1)));
    show(location.hash.slice(1));
    setInterval(() => tabs.forEach((t) => t.tick && t.tick()), 1000);
  }

  window.WF = { registerTab, start, load, save, esc, fmtDuration, fmtAgo, fmtClock, toast, alertUser, settings };
})();
