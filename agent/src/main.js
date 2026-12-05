const invoke = window.__TAURI__.core.invoke;
const listen = window.__TAURI__.event.listen;

const $ = (id) => document.getElementById(id);

// ------- Réglages locaux (parole, son, volume) mémorisés sur ce poste -------
const settings = {
  speak: localStorage.getItem("poste.speak") === "1",
  sound: localStorage.getItem("poste.sound") !== "0", // son activé par défaut
  volume: Number(localStorage.getItem("poste.volume") ?? "70"),
};

function saveSettings() {
  localStorage.setItem("poste.speak", settings.speak ? "1" : "0");
  localStorage.setItem("poste.sound", settings.sound ? "1" : "0");
  localStorage.setItem("poste.volume", String(settings.volume));
}

/** Petit son de notification synthétisé (aucun fichier à embarquer). */
function playBeep() {
  if (!settings.sound) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const vol = Math.max(0, Math.min(1, settings.volume / 100)) * 0.3;
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(660, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
    osc.onended = () => ctx.close();
  } catch {}
}

/** Lecture à voix haute (voix française si disponible). */
function speakText(text) {
  if (!settings.speak || !text || !("speechSynthesis" in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-FR";
    u.volume = Math.max(0, Math.min(1, settings.volume / 100));
    const fr = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith("fr"));
    if (fr) u.voice = fr;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch {}
}

// ------- Bannière de message du formateur (persistante, visible même sans son) -------
let notifTimer = null;

function showBanner(title, body) {
  const el = $("notif-banner");
  if (!el) return;
  if ($("notif-title")) $("notif-title").textContent = title;
  if ($("notif-body")) $("notif-body").textContent = body;
  el.classList.remove("hidden");
  // Relance l'animation de pulsation à chaque affichage.
  el.classList.remove("pulse");
  void el.offsetWidth;
  el.classList.add("pulse");
}

function hideBanner() {
  if (notifTimer) {
    clearInterval(notifTimer);
    notifTimer = null;
  }
  $("notif-banner")?.classList.add("hidden");
}

function onNotify(payload) {
  const title = payload?.title || "5pour100";
  const body = payload?.body || "";
  // Le son dépend du réglage du poste ET de l'option du message ; le VISUEL s'affiche dans tous les cas.
  const wantSound = payload?.sound !== false;
  const persistent = payload?.persistent !== false;
  const repeatMs = Number(payload?.repeatMs) || 0;

  showBanner(title, body);
  if (wantSound) playBeep();
  speakText(body ? `${title}. ${body}` : title);

  if (notifTimer) {
    clearInterval(notifTimer);
    notifTimer = null;
  }
  if (repeatMs >= 10000) {
    notifTimer = setInterval(() => {
      showBanner(title, body);
      if (wantSound) playBeep();
    }, repeatMs);
  } else if (!persistent) {
    // Message non persistant : la bannière se referme seule après quelques secondes.
    setTimeout(hideBanner, 8000);
  }
}

function initSettingsUI() {
  const sp = $("opt-speak");
  const sd = $("opt-sound");
  const vol = $("opt-volume");
  if (sp) {
    sp.checked = settings.speak;
    sp.addEventListener("change", () => {
      settings.speak = sp.checked;
      saveSettings();
    });
  }
  if (sd) {
    sd.checked = settings.sound;
    sd.addEventListener("change", () => {
      settings.sound = sd.checked;
      saveSettings();
      if (sd.checked) playBeep();
    });
  }
  if (vol) {
    vol.value = String(settings.volume);
    vol.addEventListener("input", () => {
      settings.volume = Number(vol.value);
      saveSettings();
    });
  }
}

let leaUser = ""; // nom de l'utilisateur connecté sur ce poste, "" si personne
const LEA_EXPIRED_MSG = "Votre session a expiré. Reconnectez-vous pour retrouver votre Léa complète.";

// Session expirée/révoquée (401) : le jeton local est déjà effacé côté Rust ; on repasse en
// « déconnecté » et on affiche l'écran de connexion avec un message clair.
async function onLeaExpired() {
  await refreshLeaAuth();
  const msg = $("lea-login-msg");
  if (msg) {
    msg.textContent = LEA_EXPIRED_MSG;
    msg.className = "msg err";
  }
  $("lea-email")?.focus();
}

// Vérifie la session auprès du serveur (au démarrage puis toutes les heures) : la prolonge tant
// que l'agent tourne (expiration glissante) et détecte une expiration ou une révocation.
async function checkLeaSession() {
  try {
    await invoke("lea_check");
    await refreshLeaAuth();
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) await onLeaExpired();
    else await refreshLeaAuth();
  }
}

async function refreshLeaAuth() {
  try {
    leaUser = (await invoke("lea_me")) || "";
  } catch {
    leaUser = "";
  }
  const logged = !!leaUser;
  $("lea-login")?.classList.toggle("hidden", logged);
  $("lea-account")?.classList.toggle("hidden", !logged);
  if (logged && $("lea-user")) $("lea-user").textContent = leaUser;
  if ($("lea-mode")) $("lea-mode").textContent = logged ? "— votre Léa complète" : "(réponses publiques)";
  if ($("lea-q")) $("lea-q").placeholder = logged ? "Demandez à Léa…" : "Question (infos publiques)…";
  await refreshLogi(logged);
}

// ------- Montrer un logiciel à Léa (lecture, puis gestes faits un par un après « Faire ») -------
let logiDispo = null;
async function refreshLogi(logged) {
  const box = $("logi");
  if (!box) return;
  if (logiDispo === null) {
    try {
      logiDispo = await invoke("lecture_disponible");
    } catch {
      logiDispo = false;
    }
  }
  const show = !!logged && logiDispo;
  box.classList.toggle("hidden", !show);
  if (!show) {
    try { await invoke("lecture_oublier"); } catch {}
    $("logi-gestes").replaceChildren();
    return;
  }
  await loadLogiApps();
}

async function loadLogiApps() {
  const sel = $("logi-app");
  const msg = $("logi-msg");
  const prev = sel.value;
  try {
    const apps = await invoke("lecture_logiciels");
    const opts = [new Option("Choisir un logiciel ouvert…", "")];
    for (const a of apps) opts.push(new Option(a, a));
    sel.replaceChildren(...opts);
    if (prev && apps.includes(prev)) sel.value = prev;
    msg.textContent = "";
  } catch (e) {
    msg.textContent = String(e);
  }
}

async function showLogi() {
  const app = $("logi-app").value;
  const msg = $("logi-msg");
  const list = $("logi-gestes");
  if (!app) {
    msg.textContent = "Choisissez d'abord le logiciel à montrer.";
    return;
  }
  const out = $("lea-answer");
  const btn = $("logi-send");
  btn.disabled = true;
  list.replaceChildren();
  msg.textContent = `Lecture de « ${app} »…`;
  out.textContent = "Léa réfléchit…";
  try {
    const r = await invoke("lecture_montrer", { logiciel: app, question: $("lea-q").value.trim() });
    out.textContent = r.reponse || "—";
    speakText(r.reponse || "");
    $("logi-lu").textContent = r.lu || "";
    $("logi-lu-box").classList.remove("hidden");
    msg.textContent = r.gestes.length
      ? "Léa propose ces gestes. Vérifiez chacun avant de cliquer « Faire »."
      : "";
    r.gestes.forEach((g, i) => {
      const li = document.createElement("li");
      const t = document.createElement("span");
      t.textContent = g.description;
      const ok = document.createElement("button");
      ok.className = "btn";
      ok.type = "button";
      ok.textContent = "Faire";
      const no = document.createElement("button");
      no.className = "btn ghost";
      no.type = "button";
      no.textContent = "Ignorer";
      ok.addEventListener("click", async () => {
        ok.disabled = no.disabled = true;
        try {
          t.textContent = await invoke("lecture_faire", { index: i });
          li.classList.add("fait");
        } catch (e) {
          t.textContent = `${g.description} — ${e}`;
          li.classList.add("echec");
        }
        ok.remove();
        no.remove();
      });
      no.addEventListener("click", () => li.remove());
      li.append(t, ok, no);
      list.append(li);
    });
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) {
      out.textContent = LEA_EXPIRED_MSG;
      await onLeaExpired();
    } else {
      out.textContent = "";
      msg.textContent = String(e);
    }
  } finally {
    btn.disabled = false;
  }
}

async function doLeaLogin() {
  const email = $("lea-email").value.trim();
  const password = $("lea-pass").value;
  const code = $("lea-code").value.trim();
  const msg = $("lea-login-msg");
  const btn = $("lea-login-btn");
  if (!email || !password) {
    msg.textContent = "E-mail et mot de passe requis.";
    msg.className = "msg err";
    return;
  }
  btn.disabled = true;
  msg.textContent = "Connexion…";
  msg.className = "msg";
  try {
    await invoke("lea_login", { email, password, code: code || null });
    $("lea-pass").value = "";
    $("lea-code").value = "";
    $("lea-code").classList.add("hidden");
    msg.textContent = "";
    await refreshLeaAuth();
  } catch (e) {
    const err = String(e);
    if (err.includes("2FA_REQUIS")) {
      $("lea-code").classList.remove("hidden");
      $("lea-code").focus();
      msg.textContent = "Entrez votre code de validation (2FA).";
      msg.className = "msg";
    } else {
      msg.textContent = err;
      msg.className = "msg err";
    }
  } finally {
    btn.disabled = false;
  }
}

async function doLeaLogout() {
  try {
    await invoke("lea_logout");
  } catch {}
  await refreshLeaAuth();
}

async function askLea() {
  const q = $("lea-q").value.trim();
  if (!q) return;
  const out = $("lea-answer");
  out.textContent = "Léa réfléchit…";
  try {
    const answer = leaUser
      ? (await invoke("lea_ask_full", { message: q })) || "—"
      : (await invoke("ask_lea", { question: q })) || "—";
    out.textContent = answer;
    speakText(answer); // lecture à voix haute de la réponse (selon le réglage)
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) {
      out.textContent = LEA_EXPIRED_MSG;
      await onLeaExpired();
    } else {
      out.textContent = String(e);
    }
  }
}

// ------- « J'ai un problème » : bilan en lecture seule, Léa, réparations validées une par une -------
async function diagnose() {
  const desc = $("depan-desc").value.trim();
  const msg = $("depan-msg");
  const out = $("depan-answer");
  const reps = $("depan-reps");
  const btn = $("depan-btn");
  if (!desc) {
    msg.textContent = "Décrivez votre problème en quelques mots.";
    return;
  }
  btn.disabled = true;
  reps.replaceChildren();
  out.textContent = "";
  msg.textContent = "Bilan du poste en cours, puis Léa regarde…";
  try {
    const r = await invoke("depannage_diagnostic", { description: desc, adresse: $("depan-url").value.trim() || null });
    out.textContent = r.reponse || "—";
    speakText(r.reponse || "");
    const icon = { ok: "✅", alerte: "⚠️", inconnu: "❔" };
    $("depan-bilan").replaceChildren(
      ...r.bilan.map((l) => {
        const li = document.createElement("li");
        li.textContent = `${icon[l.etat] || "•"} ${l.sujet} : ${l.detail}`;
        return li;
      }),
    );
    $("depan-bilan-box").classList.remove("hidden");
    // « Appeler un humain » : seulement si l'assistance est incluse pour l'espace.
    $("depan-humain-msg").textContent = "";
    $("depan-humain-btn").classList.remove("hidden");
    try {
      $("depan-humain").classList.toggle("hidden", !(await invoke("assistance_disponible")));
    } catch {
      $("depan-humain").classList.add("hidden");
    }
    msg.textContent = r.reparations.length ? "Réparations proposées : vérifiez chacune avant de cliquer « Faire »." : "";
    r.reparations.forEach((rep, i) => {
      const li = document.createElement("li");
      const t = document.createElement("span");
      t.textContent = (rep.admin ? "🔒 " : "") + rep.description;
      const ok = document.createElement("button");
      ok.className = "btn";
      ok.type = "button";
      ok.textContent = "Faire";
      const no = document.createElement("button");
      no.className = "btn ghost";
      no.type = "button";
      no.textContent = "Ignorer";
      ok.addEventListener("click", async () => {
        ok.disabled = no.disabled = true;
        try {
          t.textContent = await invoke("depannage_faire", { index: i });
          li.classList.add("fait");
        } catch (e) {
          t.textContent = `${rep.description} — ${e}`;
          li.classList.add("echec");
        }
        ok.remove();
        no.remove();
      });
      no.addEventListener("click", () => li.remove());
      li.append(t, ok, no);
      reps.append(li);
    });
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) {
      msg.textContent = LEA_EXPIRED_MSG;
      await onLeaExpired();
    } else {
      msg.textContent = String(e);
    }
  } finally {
    btn.disabled = false;
  }
}

async function callHuman() {
  const btn = $("depan-humain-btn");
  const msg = $("depan-humain-msg");
  btn.disabled = true;
  msg.textContent = "Envoi au support…";
  try {
    msg.textContent = await invoke("assistance_appeler");
    btn.classList.add("hidden");
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) {
      msg.textContent = LEA_EXPIRED_MSG;
      await onLeaExpired();
    } else {
      msg.textContent = String(e);
    }
  } finally {
    btn.disabled = false;
  }
}

// ------- Dictée au micro (best-effort : dépend du moteur de la webview) -------
let micRec = null;
function toggleMic() {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $("lea-mic");
  if (!Ctor) {
    if (btn) {
      btn.disabled = true;
      btn.title = "Dictée non disponible sur ce poste";
    }
    return;
  }
  if (micRec) {
    micRec.stop();
    return;
  }
  const rec = new Ctor();
  rec.lang = "fr-FR";
  rec.interimResults = true;
  rec.continuous = false;
  let finalText = "";
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const tr = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalText += tr;
      else interim += tr;
    }
    $("lea-q").value = (finalText + interim).trimStart();
  };
  const stop = () => {
    micRec = null;
    if (btn) btn.classList.remove("primary");
  };
  rec.onend = stop;
  rec.onerror = stop;
  micRec = rec;
  if (btn) btn.classList.add("primary");
  try {
    rec.start();
  } catch {
    stop();
  }
}

function fmtTime(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "—";
  }
}

function applyStatus(st) {
  if (!st) return;
  const chip = $("status-chip");
  const txt = $("status-text");
  if (st.connected) {
    chip.classList.remove("offline");
    txt.textContent = "Connecté";
  } else {
    chip.classList.add("offline");
    txt.textContent = "Hors ligne";
  }
  if (st.lastAction) $("last-action").textContent = st.lastAction;
  if (st.lastSyncMs) $("last-sync").textContent = fmtTime(st.lastSyncMs);
  if (typeof st.jobsTotal === "number") $("jobs-total").textContent = String(st.jobsTotal);
}

async function refresh() {
  const s = await invoke("get_status");
  const paired = $("connected-view");
  const pairing = $("pair-view");
  if (s.paired) {
    pairing.classList.add("hidden");
    paired.classList.remove("hidden");
    $("device-name").textContent = s.device_name || "Ce poste";
    $("server-label").textContent = s.server_url;
    try {
      $("autostart").checked = await invoke("get_autostart");
    } catch {}
  } else {
    paired.classList.add("hidden");
    pairing.classList.remove("hidden");
    if (!$("server").value) $("server").value = s.server_url || "https://my.5pour100.fr";
  }
}

async function doPair() {
  const code = $("code").value.trim();
  const name = $("name").value.trim();
  const server = $("server").value.trim() || "https://my.5pour100.fr";
  const msg = $("pair-msg");
  if (code.length < 6) {
    msg.textContent = "Saisissez le code d'appairage.";
    msg.className = "msg err";
    return;
  }
  const btn = $("pair-btn");
  btn.disabled = true;
  msg.textContent = "Connexion…";
  msg.className = "msg";
  try {
    const ok = await invoke("pair", { code, serverUrl: server, name });
    msg.textContent = ok;
    msg.className = "msg ok";
    await refresh();
  } catch (e) {
    msg.textContent = String(e);
    msg.className = "msg err";
  } finally {
    btn.disabled = false;
  }
}

async function doUnpair() {
  await invoke("unpair");
  const m = $("conn-msg");
  m.textContent = "Poste déconnecté.";
  m.className = "msg";
  await refresh();
}

async function toggleAutostart(e) {
  try {
    await invoke("set_autostart", { enable: e.target.checked });
  } catch (err) {
    e.target.checked = !e.target.checked;
    const m = $("conn-msg");
    m.textContent = "Impossible de modifier le démarrage automatique : " + String(err);
    m.className = "msg err";
  }
}


/* --- Bilan de sécurité du poste --- */
const SECU_LABEL = {
  mises_a_jour: "Mises à jour du système",
  chiffrement: "Chiffrement du disque",
  pare_feu: "Pare-feu",
  antivirus: "Antivirus",
  verrouillage: "Verrouillage de l'écran",
};
function applyPosture(p) {
  const list = $("secu-list");
  if (!list || !p || !Array.isArray(p.checks)) return;
  list.textContent = "";
  for (const c of p.checks) {
    const li = document.createElement("li");
    li.className = "secu-" + c.status;
    const icon = c.status === "ok" ? "✅" : c.status === "alerte" ? "⚠️" : "❔";
    li.textContent = `${icon} ${SECU_LABEL[c.id] || c.id}${c.detail ? " — " + c.detail : ""}`;
    list.appendChild(li);
  }
  const known = p.checks.filter((c) => c.status !== "inconnu");
  const ok = known.filter((c) => c.status === "ok").length;
  $("secu-score").textContent = known.length ? `(${Math.round((100 * ok) / known.length)} / 100)` : "";
}
async function runSecurityCheck() {
  const b = $("secu-btn");
  b.disabled = true;
  b.textContent = "Bilan en cours…";
  try {
    applyPosture(await invoke("security_check"));
  } catch (e) {
    const m = $("conn-msg");
    m.textContent = "Bilan de sécurité : " + String(e);
    m.className = "msg err";
  } finally {
    b.disabled = false;
    b.textContent = "Refaire le bilan";
  }
}

/* --- Bouclier en un clic : rien n'est changé sans « Accepter » ici, puis l'accord du système --- */
function applyBouclier(b) {
  if (!b) return;
  const st = $("boucl-state");
  const ask = $("boucl-ask");
  if (b.applied) st.textContent = b.verified ? "Actif : le DNS de ce poste est protégé." : "Profil prêt : installez-le dans Réglages Système → Profils.";
  else st.textContent = "Non activé sur ce poste.";
  if (b.pending) {
    $("boucl-text").textContent =
      b.pending.action === "retirer"
        ? "Votre espace retire le Bouclier de ce poste. Accepter remet vos réglages DNS d'origine (le système demandera l'accord administrateur)."
        : b.os === "macos"
          ? "Votre espace propose le Bouclier (DNS protecteur contre les sites dangereux et les publicités). Accepter ouvre un profil à installer dans Réglages Système."
          : "Votre espace propose le Bouclier (DNS protecteur contre les sites dangereux et les publicités). Accepter règle le DNS de ce poste ; Windows demandera l'accord administrateur. Vos réglages actuels sont gardés pour pouvoir les remettre.";
    $("boucl-yes").textContent = b.pending.action === "retirer" ? "Remettre mes réglages" : "Accepter";
    ask.hidden = false;
    $("secu").open = true;
  } else {
    ask.hidden = true;
  }
}
async function bouclierAnswer(accept) {
  const yes = $("boucl-yes");
  const no = $("boucl-no");
  const msg = $("boucl-msg");
  yes.disabled = no.disabled = true;
  msg.textContent = accept ? "Réglage en cours, répondez à la demande du système…" : "";
  try {
    const r = await invoke(accept ? "bouclier_accept" : "bouclier_refuse");
    msg.textContent = r.message || "";
    applyBouclier(r.status);
  } catch (e) {
    msg.textContent = String(e);
  } finally {
    yes.disabled = no.disabled = false;
  }
}

/* --- Partage choisi : la personne choisit le fichier, partagé à son nom --- */
async function shareFile() {
  const b = $("share-btn");
  const m = $("share-msg");
  b.disabled = true;
  m.textContent = "";
  try {
    const r = await invoke("share_file", { visibilite: $("share-vis").value });
    if (r.ok) m.textContent = `« ${r.name} » partagé ${r.visibilite === "equipe" ? "avec l'équipe" : "pour vous seulement"}.`;
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) {
      // Session expirée ou révoquée : la section Léa repasse en « déconnecté » pour se reconnecter tout de suite.
      m.textContent = "Votre session a expiré : reconnectez-vous dans la section Léa, puis partagez de nouveau.";
      await onLeaExpired();
    } else {
      m.textContent = String(e);
    }
  } finally {
    b.disabled = false;
  }
}

/* --- Dossiers connectés : export d'un logiciel local envoyé à l'espace --- */
function applyDossiers(list) {
  const ul = $("dos-list");
  if (!ul) return;
  ul.replaceChildren();
  for (const d of list || []) {
    const li = document.createElement("li");
    const pour = d.visibilite === "equipe" ? "équipe" : "moi seulement";
    li.textContent = `${d.label} (${pour}) · ${d.sent} fichier${d.sent > 1 ? "s" : ""} envoyé${d.sent > 1 ? "s" : ""}${d.lastError ? " · " + d.lastError : ""} `;
    li.title = d.path;
    const b = document.createElement("button");
    b.className = "btn ghost small";
    b.type = "button";
    b.textContent = "Déconnecter";
    b.addEventListener("click", () => disconnectDossier(d.id, b));
    li.appendChild(b);
    ul.appendChild(li);
  }
}

async function connectDossier() {
  const b = $("dos-btn");
  const m = $("dos-msg");
  b.disabled = true;
  m.textContent = "";
  try {
    const r = await invoke("dossier_connect", { visibilite: $("dos-vis").value });
    if (r.ok) {
      m.textContent = `« ${r.label} » est connecté : les prochains fichiers qui y arrivent seront envoyés à votre espace.`;
      applyDossiers(r.dossiers);
    }
  } catch (e) {
    if (String(e).includes("SESSION_EXPIREE")) {
      m.textContent = "Votre session a expiré : reconnectez-vous dans la section Léa, puis recommencez.";
      await onLeaExpired();
    } else {
      m.textContent = String(e);
    }
  } finally {
    b.disabled = false;
  }
}

async function disconnectDossier(id, b) {
  b.disabled = true;
  try {
    const r = await invoke("dossier_disconnect", { id });
    $("dos-msg").textContent = r.note || "Dossier déconnecté : plus rien n'en est envoyé.";
    applyDossiers(r.dossiers);
  } catch (e) {
    $("dos-msg").textContent = String(e);
    b.disabled = false;
  }
}

window.addEventListener("DOMContentLoaded", () => {
  $("pair-btn").addEventListener("click", doPair);
  $("unpair-btn").addEventListener("click", doUnpair);
  $("autostart").addEventListener("change", toggleAutostart);
  $("folder-btn").addEventListener("click", () => invoke("open_received_folder"));
  $("display-btn").addEventListener("click", () => invoke("open_display"));
  $("space-btn").addEventListener("click", () => invoke("open_space", { path: "/bureau" }).catch((e) => {
    const m = $("conn-msg");
    m.textContent = "Impossible d'ouvrir l'espace : " + String(e);
    m.className = "msg err";
  }));
  $("secu-btn")?.addEventListener("click", runSecurityCheck);
  $("space-browser")?.addEventListener("click", (e) => {
    e.preventDefault();
    invoke("open_space_browser", { path: "/bureau" });
  });
  $("lea-send")?.addEventListener("click", askLea);
  $("logi-send")?.addEventListener("click", showLogi);
  $("depan-btn")?.addEventListener("click", diagnose);
  $("depan-humain-btn")?.addEventListener("click", callHuman);
  $("logi-refresh")?.addEventListener("click", loadLogiApps);
  $("lea-mic")?.addEventListener("click", toggleMic);
  $("lea-q")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") askLea();
  });
  $("lea-login-btn")?.addEventListener("click", doLeaLogin);
  $("lea-logout-btn")?.addEventListener("click", doLeaLogout);
  $("lea-pass")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doLeaLogin();
  });
  $("lea-code")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doLeaLogin();
  });
  $("notif-ack")?.addEventListener("click", hideBanner);
  refreshLeaAuth();
  checkLeaSession();
  setInterval(checkLeaSession, 60 * 60 * 1000);
  initSettingsUI();
  $("code").addEventListener("keydown", (e) => {
    if (e.key === "Enter") doPair();
  });
  // Mises à jour en direct émises par la boucle de synchronisation.
  listen("status", (ev) => applyStatus(ev.payload));
  // Notifications : son + lecture vocale selon les réglages.
  listen("notify", (ev) => onNotify(ev.payload));
  listen("posture", (ev) => applyPosture(ev.payload));
  listen("bouclier", (ev) => applyBouclier(ev.payload));
  $("share-btn")?.addEventListener("click", shareFile);
  $("dos-btn")?.addEventListener("click", connectDossier);
  listen("dossiers", (ev) => applyDossiers(ev.payload));
  invoke("dossiers_list").then(applyDossiers).catch(() => {});
  $("boucl-yes")?.addEventListener("click", () => bouclierAnswer(true));
  $("boucl-no")?.addEventListener("click", () => bouclierAnswer(false));
  invoke("bouclier_status").then(applyBouclier).catch(() => {});
  refresh();
});
