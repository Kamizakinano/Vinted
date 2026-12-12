"use strict";
// Vendite (web app): dati salvati in questo browser, backup in un file.
const VERSIONE = "2.18";
const CHIAVE = "vendite-dati", OPZ = "vendite-opzioni";
const STATI = [
  { nome: "In libreria", plur: "In libreria", col: "var(--grey)", btn: "Venduto" },
  { nome: "Da spedire", plur: "Da spedire", col: "var(--o)", btn: "Segna come spedito" },
  { nome: "Spedito", plur: "Spediti", col: "var(--b)", btn: "Segna come pagato" },
  { nome: "Pagato", plur: "Pagati", col: "var(--g)", btn: "" },
];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const eur = v => (v || 0).toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const num = s => { const n = parseFloat(String(s ?? "").replace(/\s|€/g, "").replace(",", ".")); return isFinite(n) ? n : 0; };
const oggiISO = () => new Date().toISOString().slice(0, 10);
const dataBreve = iso => iso ? new Date(iso).toLocaleDateString("it-IT", { day: "numeric", month: "short" }) : "";

// ---------- Dati ----------
let articoli = [];
let opz = { account1: "", account2: "", ultimoAccount: "", siti: "Vinted, Subito, eBay", obiettivo: 150, comm: 0, ricorda: 7, ultimoBackup: null, cambiDopoBackup: 0 };
try { articoli = JSON.parse(localStorage.getItem(CHIAVE)) || []; } catch { articoli = []; }
try { Object.assign(opz, JSON.parse(localStorage.getItem(OPZ)) || {}); } catch {}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

// Le foto stanno in IndexedDB: localStorage ha poco spazio (circa 5 MB).
const fotoDB = new Promise(ok => {
  try {
    const r = indexedDB.open("vendite", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("foto");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ok(null);
  } catch { ok(null); }
});
async function fotoScrivi(cambiati, eliminati) {
  const db = await fotoDB; if (!db) return;
  const t = db.transaction("foto", "readwrite"), st = t.objectStore("foto");
  cambiati.forEach(a => a.foto && a.foto.length ? st.put(a.foto, a.id) : st.delete(a.id));
  eliminati.forEach(id => st.delete(id));
}
fotoDB.then(db => {
  if (!db) return;
  const r = db.transaction("foto").objectStore("foto").openCursor();
  r.onsuccess = () => {
    const c = r.result;
    if (c) { const a = articoli.find(x => x.id === c.key); if (a && !a.foto) a.foto = c.value; c.continue(); }
    else disegna();
  };
});
const senzaFoto = () => JSON.stringify(articoli.map(({ foto, ...resto }) => resto));

/** Salva in locale; se la sincronizzazione è attiva manda online gli articoli cambiati (o eliminati). */
function salva(cambiati = [], eliminati = []) {
  opz.cambiDopoBackup++;
  if (window.cloud) window.cloud.invia(cambiati, eliminati);
  fotoScrivi(cambiati, eliminati);
  localStorage.setItem(CHIAVE, senzaFoto());
  salvaOpz();
  disegna();
}
function salvaOpz() { localStorage.setItem(OPZ, JSON.stringify(opz)); }
// Account Vinted: i nomi li scrive l'utente in Altro. filtroAcc: "" tutti, "-" senza account, oppure il nome.
const accounts = () => [opz.account1, opz.account2].map(x => (x || "").trim()).filter(Boolean);
let filtroAcc = "";
const delAcc = (a, f = filtroAcc) => !f || (f === "-" ? !a.account || !accounts().includes(a.account) : a.account === f);
// Esegue fn vedendo solo gli articoli dell'account scelto (per Conti e Statistiche).
function conFiltro(fn) { const tutti = articoli; articoli = tutti.filter(a => delAcc(a)); try { return fn(); } finally { articoli = tutti; } }
const filtroAccHTML = () => accounts().length ? `<div class="seg" style="margin-bottom:10px">${[["", "Tutti"], ...accounts().map(n => [n, n])].map(([v, t]) => `<button data-acc="${esc(v)}" class="${filtroAcc === v ? "on" : ""}" style="${filtroAcc === v ? "background:var(--ink);color:#fff" : ""}">${esc(t)}</button>`).join("")}</div>` : "";
function riquadriAccount() {
  const nomi = accounts(); if (!nomi.length) return "";
  const oggi = new Date(), col = ["var(--ink)", "var(--p)", "var(--grey)"];
  const voci = [...nomi, "-"].map((n, i) => {
    const l = articoli.filter(a => venduto(a) && delAcc(a, n));
    if (n === "-" && !l.length) return "";
    const mese = l.filter(a => stessoMese(a.dataVendita || a.creato, oggi));
    const on = filtroAcc === n;
    return `<button class="box" data-accbox="${esc(n)}" style="flex:1;min-width:0;text-align:left;padding:10px 12px;border-top:4px solid ${col[Math.min(i, 2)]};${on ? "outline:2px solid var(--ink)" : ""}">
      <b style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${n === "-" ? "Da segnare" : esc(n)}</b>
      ${n === "-" ? `<small style="color:var(--sub);display:block;margin-top:4px">${l.length} ${l.length === 1 ? "vendita" : "vendite"} senza account</small><small style="color:var(--b);font-weight:700">Mostra ›</small></button>` : `<small style="color:var(--sub);display:block">${mese.length} ${mese.length === 1 ? "venduto" : "venduti"} a ${oggi.toLocaleDateString("it-IT", { month: "long" })}</small>
      <b style="display:block;font-size:17px">${eur(mese.reduce((s, a) => s + (a.prezzo || 0), 0))}</b>
      <small style="color:var(--g);font-weight:700;display:block">+${eur(mese.reduce((s, a) => s + guadagno(a), 0))}</small>
      <small style="color:var(--sub)">${l.filter(a => a.stato === 1).length} da spedire</small></button>`}`;
  }).join("");
  return `<div class="lab">Account Vinted${filtroAcc ? ` · <a href="#" data-acc="" style="color:var(--b)">mostra tutti</a>` : ""}</div><div style="display:flex;gap:8px;margin-bottom:6px">${voci}</div>`;
}
const siti = () => opz.siti.split(",").map(s => s.trim()).filter(Boolean);
const guadagno = a => (a.prezzo || 0) - (a.costo || 0) - (a.commissioni || 0);
const venduto = a => a.stato > 0;
// Gli articoli salvati prima della 2.3 non hanno "pubblicato": valgono come già pubblicati.
const pubblicato = a => a.pubblicato !== false;
let filtroLib = 0; // 0 da pubblicare, 1 pubblicati
const incasso = a => (a.prezzo || 0) - (a.commissioni || 0);
const daTrasferire = () => articoli.filter(a => a.stato === 3 && !a.trasferito).sort((x, y) => (y.dataPagamento || "").localeCompare(x.dataPagamento || ""));
const trasferiti = () => articoli.filter(a => a.stato === 3 && a.trasferito).sort((x, y) => (y.dataTrasferimento || "").localeCompare(x.dataTrasferimento || ""));
const GIORNI_FERMO = 21;
const giorniFermo = a => Math.floor((Date.now() - new Date(a.dataPubblicazione || a.creato)) / 864e5);
const fermi = () => articoli.filter(a => !venduto(a) && pubblicato(a)).sort((x, y) => giorniFermo(y) - giorniFermo(x));
/** Giorni lavorativi rimasti per spedire (Vinted ne dà 5 dalla vendita). Negativo = in ritardo. */
function giorniPerSpedire(a, oggi = new Date()) {
  const d = new Date(a.dataVendita || a.creato); d.setHours(0, 0, 0, 0);
  let n = 0;
  while (n < 5) { d.setDate(d.getDate() + 1); if (d.getDay() % 6) n++; }
  const o = new Date(oggi); o.setHours(0, 0, 0, 0);
  let r = 0;
  if (o <= d) { const x = new Date(o); while (x < d) { x.setDate(x.getDate() + 1); if (x.getDay() % 6) r++; } return r; }
  const x = new Date(d); while (x < o) { x.setDate(x.getDate() + 1); if (x.getDay() % 6) r--; } return r;
}
const scadenzaTesto = g => g < 0 ? "⚠️ in ritardo" : g === 0 ? "⚠️ entro oggi" : g === 1 ? "⚠️ entro domani" : `${g} giorni lavorativi`;
const miniFoto = (a, px = 34) => a.foto && a.foto[0] ? `<img class="mini-foto" src="${a.foto[0]}" style="width:${px}px;height:${px}px" alt="">` : "";
const CORRIERI = ["Poste", "InPost", "BRT"];
// Pagina di tracciamento del corriere scelto; senza corriere, 17track li cerca tutti.
const tracciaURL = (c, corr) => {
  const k = encodeURIComponent(c);
  if (corr === "Poste") return "https://www.poste.it/cerca/index.html#/risultati-spedizioni/" + k;
  if (corr === "InPost") return "https://inpost.it/trova-il-tuo-pacco?number=" + k;
  if (corr === "BRT") return "https://vas.brt.it/vas/sped_numspe_par.htm?sped_num=" + k;
  return "https://t.17track.net/it#nums=" + k;
};
const CONDIZIONI = ["Nuovo con cartellino", "Nuovo senza cartellino", "Ottime", "Buone", "Discrete"];
const nuovoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** Cambia stato e segna le date dei passaggi. */
function imposta(a, stato, data) {
  const ora = new Date().toISOString();
  a.stato = stato;
  if (stato === 0) { a.dataVendita = a.dataSpedizione = a.dataPagamento = null; return; }
  if (!a.dataVendita) a.dataVendita = data || ora;
  if (stato >= 2 && !a.dataSpedizione) a.dataSpedizione = ora;
  if (stato === 3 && !a.dataPagamento) a.dataPagamento = ora;
  if (stato < 3) { a.dataPagamento = null; a.trasferito = false; a.dataTrasferimento = null; }
  if (stato < 2) a.dataSpedizione = null;
}
const stessoMese = (iso, d) => { const x = new Date(iso); return x.getFullYear() === d.getFullYear() && x.getMonth() === d.getMonth(); };
const guadagnoMese = d => articoli.filter(a => venduto(a) && stessoMese(a.dataVendita || a.creato, d)).reduce((s, a) => s + guadagno(a), 0);
const daIncassare = () => articoli.filter(a => a.stato === 1 || a.stato === 2).reduce((s, a) => s + (a.prezzo || 0) - (a.commissioni || 0), 0);
const ordinati = () => [...articoli].sort((x, y) => (y.dataVendita || y.creato).localeCompare(x.dataVendita || x.creato));

// ---------- Schede ----------
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => {
  document.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x === b));
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("on", p.id === "p-" + b.dataset.p));
  scrollTo(0, 0);
});

function disegna() { disegnaOrdini(); disegnaLibreria(); disegnaConti(); disegnaStat(); disegnaAltro(); }

// ---------- Conti ----------
let periodoConti = 1; // 0 mese, 1 anno, 2 sempre
function nelPeriodo(iso, p, oggi = new Date()) {
  if (!iso) return false;
  if (p === 2) return true;
  const d = new Date(iso);
  return d.getFullYear() === oggi.getFullYear() && (p === 1 || d.getMonth() === oggi.getMonth());
}
/** Totali di un periodo: vendite contate alla data di vendita, spese alla data d'acquisto. */
function conti(p, oggi = new Date()) {
  const vendute = articoli.filter(a => venduto(a) && nelPeriodo(a.dataVendita, p, oggi));
  const comprati = articoli.filter(a => nelPeriodo(a.creato, p, oggi));
  const somma = (l, f) => l.reduce((s, a) => s + f(a), 0);
  const costo = a => a.costo || 0;
  return {
    vendite: vendute.length, comprati: comprati.length,
    incassato: somma(vendute, incasso), guadagno: somma(vendute, guadagno), speso: somma(comprati, costo),
    spesoVenduti: somma(comprati.filter(venduto), costo),
    spesoDaPub: somma(comprati.filter(a => !venduto(a) && !pubblicato(a)), costo),
    spesoPub: somma(comprati.filter(a => !venduto(a) && pubblicato(a)), costo),
    sulConto: somma(vendute.filter(a => a.stato === 3 && a.trasferito), incasso),
    daTrasf: somma(vendute.filter(a => a.stato === 3 && !a.trasferito), incasso),
    inAttesa: somma(vendute.filter(a => a.stato === 1 || a.stato === 2), incasso),
    commissioni: somma(vendute, a => a.commissioni || 0),
  };
}
function disegnaConti() { conFiltro(disegnaConti2); }
function disegnaConti2() {
  const c = conti(periodoConti), saldo = c.incassato - c.speso;
  const kv = (t, v, col = "") => `<div class="kv"><span>${t}</span><b style="${col ? "color:" + col : ""}">${v}</b></div>`;
  const mesi = [];
  const oggi = new Date();
  for (let k = 0; k < 12; k++) {
    const d = new Date(oggi.getFullYear(), oggi.getMonth() - k, 15), m = conti(0, d);
    if (m.vendite || m.comprati) mesi.push({ d, m });
  }
  $("#conti").innerHTML = `${filtroAccHTML()}<div class="seg">${["Mese", "Anno", "Sempre"].map((t, i) => `<button data-per="${i}" class="${periodoConti === i ? "on" : ""}" style="${periodoConti === i ? "background:var(--ink);color:#fff" : ""}">${t}</button>`).join("")}</div>
    <div class="tot"><div class="box"><small>Incassato</small><b style="color:var(--b)">${eur(c.incassato)}</b><small>${c.vendite} vendite</small></div>
      <div class="box"><small>Speso</small><b style="color:var(--red)">${eur(c.speso)}</b><small>${c.comprati} articoli</small></div></div>
    <div class="box totg" style="position:relative">${c.incassato > 0 ? `<span style="position:absolute;right:14px;top:14px;background:#e6f8ea;color:${c.guadagno >= 0 ? "#1f9e3d" : "var(--red)"};font-weight:800;font-size:15px;border-radius:10px;padding:4px 9px">${Math.round(c.guadagno / c.incassato * 100)}%</span>` : ""}<small>Guadagno sulle vendite</small><b style="color:${c.guadagno >= 0 ? "var(--g)" : "var(--red)"}">${eur(c.guadagno)}</b><small>incassato meno quanto avevi pagato gli articoli venduti</small></div>
    <div class="lab">Speso, diviso</div>
    <div class="box">${kv("Articoli già venduti", eur(c.spesoVenduti))}${kv("Articoli ancora in libreria", eur(c.spesoDaPub + c.spesoPub))}
      ${kv("· da pubblicare", eur(c.spesoDaPub), "var(--sub)")}${kv("· pubblicati", eur(c.spesoPub), "var(--sub)")}</div>
    <div class="lab">Incassato, diviso</div>
    <div class="box">${kv("Già sul conto", eur(c.sulConto), "var(--g)")}${kv("Da trasferire", eur(c.daTrasf), "var(--o)")}
      ${c.inAttesa ? kv("Non ancora pagato", eur(c.inAttesa), "var(--b)") : ""}${kv("Commissioni pagate", eur(c.commissioni), "var(--sub)")}</div>
    <div class="lab">Bilancio</div>
    <div class="box">${kv("Incassato", "+ " + eur(c.incassato), "var(--b)")}${kv("Speso in totale", "− " + eur(c.speso), "var(--red)")}
      ${kv("Saldo", (saldo >= 0 ? "+ " : "− ") + eur(Math.abs(saldo)), saldo >= 0 ? "var(--g)" : "var(--red)")}</div>
    <div class="note">Il saldo conta anche quello che hai comprato e non hai ancora venduto: quando lo vendi, sale.</div>
    <div class="lab">Mese per mese</div>
    <div class="box"><div class="tab4" style="color:var(--sub);font-size:12px"><span>Mese</span><span>Incassato</span><span>Speso</span><span>Guadagno</span></div>
      ${mesi.length ? mesi.map(({ d, m }) => `<div class="tab4"><span>${d.toLocaleDateString("it-IT", { month: "long" }).replace(/^./, x => x.toUpperCase())}${d.getFullYear() !== oggi.getFullYear() ? " " + d.getFullYear() : ""}</span>
        <span>${m.incassato.toFixed(2).replace(".", ",")}</span><span>${m.speso.toFixed(2).replace(".", ",")}</span>
        <b style="text-align:right;color:${m.guadagno >= 0 ? "var(--g)" : "var(--red)"}">${m.guadagno.toFixed(2).replace(".", ",")}</b></div>`).join("")
        : `<div class="tab4"><span style="color:var(--sub)">Ancora nessun dato</span></div>`}</div>`;
}

function disegnaOrdini() {
  const mese = new Date().toLocaleDateString("it-IT", { month: "long" });
  $("#sumOrdini").innerHTML = `<div><small>${mese[0].toUpperCase() + mese.slice(1)}</small><b>${eur(guadagnoMese(new Date()))}</b></div>
    <div><small>Da spedire</small><b style="color:var(--o)">${articoli.filter(a => a.stato === 1).length}</b></div>
    <div><small>Da incassare</small><b>${eur(daIncassare())}</b></div>`;
  $("#accOrdini").innerHTML = riquadriAccount();
  $("#file").innerHTML = [1, 2, 3].map(s => {
    const l = ordinati().filter(a => a.stato === s && delAcc(a));
    return `<div class="sec"><div class="sech" style="color:${STATI[s].col}">● ${STATI[s].plur} <small>(${l.length})</small></div>
      ${l.length ? `<div class="row">${l.map(a => {
        const g = s === 1 ? giorniPerSpedire(a) : null, urg = g !== null && g <= 1;
        return `<button class="cd" style="border-color:${urg ? "var(--red)" : STATI[s].col};${urg ? "background:#fff0ef" : ""}" data-id="${a.id}">
        <span class="cdt">${miniFoto(a, 26)}<b>${esc(a.nome)}</b></span><small>${eur(a.prezzo)} · venduto ${dataBreve(a.dataVendita)}${a.account && accounts().length ? " · " + esc(a.account) : ""}</small>
        ${g !== null ? `<small style="color:${urg ? "var(--red)" : "var(--o)"};font-weight:700">${scadenzaTesto(g)}</small>` : ""}
        ${filtroAcc === "-" ? `<span style="display:flex;gap:6px;margin-top:8px">${accounts().map((n, i) => `<span data-segna="${a.id}" data-nome="${esc(n)}" style="flex:1;text-align:center;background:${i ? "var(--p)" : "var(--ink)"};color:#fff;border-radius:12px;padding:6px 4px;font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(n)}</span>`).join("")}</span>` : ""}
        ${s === 2 && (a.codice || a.corriere) ? `<small>${a.corriere ? esc(a.corriere) + (a.codice ? " · " : "") : ""}${esc(a.codice || "")}${a.codice ? ` · <a href="${tracciaURL(a.codice, a.corriere)}" target="_blank" rel="noopener" style="color:var(--b)">Traccia ›</a>` : ""}</small>` : ""}</button>`;
      }).join("")}</div>`
        : `<div class="empty">Nessuno</div>`}</div>`;
  }).join("");
  const giorni = opz.ultimoBackup ? (Date.now() - new Date(opz.ultimoBackup)) / 864e5 : Infinity;
  const serve = opz.ricorda > 0 && articoli.length > 0 && opz.cambiDopoBackup > 0 && giorni >= opz.ricorda;
  $("#avvisoBackup").innerHTML = serve ? `<div class="warn">💾 <span>${opz.ultimoBackup ? `Ultimo backup ${Math.floor(giorni)} giorni fa` : "Non hai ancora fatto un backup"}</span><button id="backupOra">Salva</button></div>` : "";
  if (serve) $("#backupOra").onclick = salvaBackup;
  // Su iPhone l'app aperta dall'icona nella Home ha dati separati da Safari: lo spieghiamo.
  const daHome = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  $("#avvisoVuoto").innerHTML = articoli.length === 0 ? `<div class="warn" style="display:block;line-height:1.4">📲 <b>${daHome ? "Non vedi i dati inseriti in Safari?" : "Benvenuto!"}</b><br>
    <small style="color:var(--ink)">${daHome
      ? "Su iPhone l'app aperta dall'icona ha un archivio separato da Safari. Per portarli qui: apri il sito in Safari → Altro → <b>Salva backup</b>; poi qui → Altro → <b>Ripristina da un backup</b>. Oppure accedi in Altro → Sincronizzazione: i dati arrivano da soli."
      : "Consiglio: aggiungi l'app alla schermata Home (Condividi → Aggiungi alla schermata Home) e usala sempre da lì, perché Safari e l'icona hanno archivi separati."}</small></div>` : "";
  const dt = daTrasferire();
  $("#avvisoSoldi").innerHTML = dt.length ? `<button class="box kv" id="apriSoldi" style="width:100%;padding:12px 14px"><span>💶 <b>Da trasferire sul conto</b></span><b style="color:var(--o)">${eur(dt.reduce((s, a) => s + incasso(a), 0))} ›</b></button>` : "";
  if (dt.length) $("#apriSoldi").onclick = apriSoldi;
  const vecchi = fermi().filter(a => giorniFermo(a) > GIORNI_FERMO);
  $("#avvisoFermi").innerHTML = vecchi.length ? `<button class="warn fermi" id="vediFermi" style="width:100%;text-align:left;border-left:4px solid var(--o)">⏰
    <span><b>${vecchi.length === 1 ? "1 articolo fermo" : vecchi.length + " articoli fermi"} da più di ${GIORNI_FERMO} giorni</b><br><small>Prova ad abbassare il prezzo del 10%</small></span><span style="color:var(--b);font-weight:700;margin-left:auto">Vedi ›</span></button>` : "";
  if (vecchi.length) $("#vediFermi").onclick = apriFermi;
}

function disegnaLibreria() {
  const lib = articoli.filter(a => !venduto(a)).sort((x, y) => y.creato.localeCompare(x.creato));
  const daPub = lib.filter(a => !pubblicato(a)), pub = lib.filter(pubblicato);
  const mostrati = filtroLib === 0 ? daPub : pub;
  $("#sumLib").innerHTML = `<div><small>Da pubblicare</small><b style="color:var(--p)">${daPub.length}</b></div>
    <div><small>Pubblicati</small><b>${pub.length}</b></div>
    <div><small>Hai speso</small><b>${eur(lib.reduce((s, a) => s + (a.costo || 0), 0))}</b></div>`;
  const seg = `<div class="seg">${[["Da pubblicare", daPub.length, "var(--p)"], ["Pubblicati", pub.length, "var(--ink)"]].map(([t, n, c], i) =>
    `<button data-lib="${i}" class="${filtroLib === i ? "on" : ""}" style="${filtroLib === i ? `background:${c};color:#fff` : ""}">${t} ${n}</button>`).join("")}</div>`;
  const riga = a => {
    const info = ["pagato " + eur(a.costo), a.dove, pubblicato(a) ? giorniFermo(a) + " gg in vendita" : "", pubblicato(a) && a.prezzoRichiesto ? "in vendita a " + eur(a.prezzoRichiesto) : "", dataBreve(a.creato)].filter(Boolean).join(" · ");
    return `<div class="item">${miniFoto(a, 46)}<button class="t" data-id="${a.id}"><b>${esc(a.nome)}</b><small>${esc(info)}</small>
      ${a.note ? `<span class="nota">📝 ${esc(a.note)}</span>` : ""}</button>
      ${pubblicato(a) ? `<button class="pill" data-vendi="${a.id}">Venduto</button>` : `<button class="pill" style="background:var(--p)" data-pubblica="${a.id}">Pubblicato</button>`}</div>`;
  };
  $("#lista").innerHTML = seg + (mostrati.length ? `<div class="box">${mostrati.map(riga).join("")}</div>`
    : `<div class="empty" style="text-align:center;padding:30px 16px">📚<br><b style="color:var(--ink)">${filtroLib === 0 ? "Niente da pubblicare" : "Nessun articolo pubblicato"}</b><br>Tocca ＋ per caricare un articolo, quanto l'hai pagato e le tue note.</div>`);
}

function disegnaStat() { conFiltro(disegnaStat2); }
function disegnaStat2() {
  const oggi = new Date(), mesi = [];
  for (let k = 5; k >= 0; k--) { const d = new Date(oggi.getFullYear(), oggi.getMonth() - k, 1); mesi.push({ d, v: guadagnoMese(d) }); }
  const max = Math.max(1, ...mesi.map(m => m.v));
  const vend = articoli.filter(venduto);
  const sped = vend.filter(a => a.dataSpedizione).map(a => (new Date(a.dataSpedizione) - new Date(a.dataVendita)) / 864e5);
  $("#stat").innerHTML = `${filtroAccHTML()}<div class="box" style="padding:12px 14px"><small>Guadagno ultimi 6 mesi</small>
      <div class="big">${eur(mesi.reduce((s, m) => s + m.v, 0))}</div>
      <div class="bars">${mesi.map((m, i) => `<div><i style="height:${Math.max(0, m.v) / max * 100}%;${i === 5 ? "background:var(--ink)" : ""}"></i>${m.d.toLocaleDateString("it-IT", { month: "short" })}</div>`).join("")}</div></div>
    <button class="box kv" id="statFermi" style="width:100%;padding:12px 14px"><span>⏰ Articoli fermi</span><b style="color:var(--b)">${fermi().length} ›</b></button>
    <div class="lab">Dove sono gli articoli</div>
    <div class="box">${STATI.map((s, i) => `<div class="kv"><span style="color:${s.col}">● ${s.plur}</span><b>${articoli.filter(a => a.stato === i).length}</b></div>`).join("")}
      ${sped.length ? `<div class="kv"><span>Tempo medio di spedizione</span><b>${(sped.reduce((a, b) => a + b, 0) / sped.length).toLocaleString("it-IT", { maximumFractionDigits: 1 })} giorni</b></div>` : ""}</div>
    <div class="mini"><div class="box"><small>Vendite</small><b>${vend.length}</b></div>
      <div class="box"><small>Prezzo medio</small><b>${eur(vend.length ? vend.reduce((s, a) => s + a.prezzo, 0) / vend.length : 0)}</b></div></div>`;
}

function apriCorrieri() {
  apriFoglio(() => {
    const vend = ordinati().filter(venduto), tot = vend.length;
    const conta = c => vend.filter(a => (a.corriere || "") === c).length;
    const voci = [...CORRIERI.map(c => [c, conta(c)]), ["Senza corriere", conta("")]];
    const col = { Poste: "var(--b)", InPost: "var(--o)", BRT: "var(--red)" };
    const top = CORRIERI.map(c => [c, conta(c)]).sort((x, y) => y[1] - x[1])[0];
    const perc = n => tot ? Math.round(n / tot * 100) + "%" : "0%";
    const senza = vend.filter(a => !a.corriere);
    return `<div class="nav"><button data-a="chiudi">‹ Altro</button><span class="tt">Corrieri</span><span style="width:60px"></span></div>
      <div class="tot"><div class="box"><small>Vendite totali</small><b>${tot}</b></div>
        <div class="box"><small>Il più usato</small><b style="color:${top[1] ? col[top[0]] : "var(--sub)"}">${top[1] ? top[0] : "—"}</b><small>${top[1] ? `${top[1]} ${top[1] === 1 ? "vendita" : "vendite"} · ${perc(top[1])}` : "nessun corriere segnato"}</small></div></div>
      <div class="lab">Vendite per corriere</div>
      <div class="box" style="padding:6px 14px">${voci.map(([c, n]) => `<div style="padding:8px 0"><div style="display:flex;justify-content:space-between"><b>${c}</b><span style="color:var(--sub)">${n} ${n === 1 ? "vendita" : "vendite"} · ${perc(n)}</span></div>
        <div style="background:var(--line);border-radius:6px;height:10px;margin-top:6px"><i style="display:block;height:10px;border-radius:6px;width:${tot ? n / tot * 100 : 0}%;background:${col[c] || "var(--grey)"}"></i></div></div>`).join("")}</div>
      <div class="lab">Senza corriere (${senza.length})${senza.length ? " · tocca quello giusto" : ""}</div>
      ${senza.length ? `<div class="box" style="padding:0 14px">${senza.map((a, i) => `<div style="padding:10px 0;${i ? "border-top:1px solid var(--line)" : ""}"><div style="display:flex;justify-content:space-between;gap:8px"><b style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.nome)}</b><span style="color:var(--sub);white-space:nowrap">${eur(a.prezzo)} · ${dataBreve(a.dataVendita)}</span></div>
        <div style="display:flex;gap:6px;margin-top:8px">${CORRIERI.map(c => `<button data-corr="${a.id}" data-c="${c}" style="flex:1;background:var(--line);color:var(--ink);border-radius:12px;padding:6px 0;font-weight:700;font-size:14px">${c}</button>`).join("")}</div></div>`).join("")}</div>` : `<div class="empty">Tutte le vendite hanno il corriere 👍</div>`}`;
  }, s => s.onclick = e => {
    const r = e.target.closest("[data-corr]");
    if (r) { const a = articoli.find(x => x.id === r.dataset.corr); a.corriere = r.dataset.c; salva([a]); mostraFoglio(); toast(a.nome + ": " + a.corriere); disegnaOrdini(); }
    if (e.target.closest("[data-a=chiudi]")) chiudiFoglio();
  });
}

function apriSoldi() {
  apriFoglio(() => {
    const da = daTrasferire(), gia = trasferiti();
    const somma = l => eur(l.reduce((s, a) => s + incasso(a), 0));
    const riga = (a, fatto) => `<button class="item" style="width:100%" data-tr="${a.id}">${miniFoto(a, 40)}<span class="t"><b>${esc(a.nome)}</b>
      <small>${fatto ? "trasferito " + dataBreve(a.dataTrasferimento) : "pagato " + dataBreve(a.dataPagamento)}</small></span>
      <b style="color:${fatto ? "var(--g)" : "var(--ink)"}">${eur(incasso(a))}</b>
      ${fatto ? `<span style="color:var(--g)">✓</span>` : `<span class="dot" style="background:var(--g)">→</span>`}</button>`;
    return `<div class="nav"><button data-a="chiudi">‹ Ordini</button><span class="tt">Soldi</span><span style="width:60px"></span></div>
      <div class="sum" style="grid-template-columns:1fr 1fr"><div><small>Da trasferire</small><b style="color:var(--o)">${somma(da)}</b></div>
        <div><small>Già sul conto</small><b style="color:var(--g)">${somma(gia)}</b></div></div>
      <div class="lab">Da trasferire · tocca quando arriva sul conto</div>
      ${da.length ? `<div class="box">${da.map(a => riga(a, false)).join("")}</div>` : `<div class="empty">Niente da trasferire 👍</div>`}
      <div class="lab">Già trasferiti sul conto</div>
      ${gia.length ? `<div class="box">${gia.map(a => riga(a, true)).join("")}</div>` : `<div class="empty">Ancora nessuno</div>`}
      <div class="note" style="margin-top:8px">Tocca un importo trasferito per riportarlo indietro. L'importo è il prezzo meno le commissioni.</div>`;
  }, s => s.onclick = e => {
    const r = e.target.closest("[data-tr]");
    if (r) {
      const a = articoli.find(x => x.id === r.dataset.tr);
      a.trasferito = !a.trasferito;
      a.dataTrasferimento = a.trasferito ? new Date().toISOString() : null;
      salva([a]); mostraFoglio();
      toast(a.trasferito ? "Spostato in “Già sul conto”" : "Riportato in “Da trasferire”");
      return;
    }
    if (e.target.closest("[data-a]")) chiudiFoglio();
  });
}

function apriFermi() {
  apriFoglio(() => {
    const l = fermi(), soldi = l.reduce((s, a) => s + (a.costo || 0), 0), chiesti = l.reduce((s, a) => s + (a.prezzoRichiesto || 0), 0);
    const pall = g => g > GIORNI_FERMO ? "var(--red)" : g > 14 ? "var(--o)" : "var(--g)";
    return `<div class="nav"><button data-a="chiudi">‹ Indietro</button><span class="tt">Articoli fermi</span><span style="width:60px"></span></div>
      <div class="sum"><div><small>Soldi fermi</small><b>${eur(soldi)}</b></div><div><small>In vendita a</small><b>${eur(chiesti)}</b></div>
        <div><small>Media giorni</small><b>${l.length ? Math.round(l.reduce((s, a) => s + giorniFermo(a), 0) / l.length) : 0}</b></div></div>
      ${l.length ? `<div class="box">${l.map(a => `<button class="item" style="width:100%" data-id="${a.id}">${miniFoto(a, 46)}<span class="t"><b>${esc(a.nome)}</b>
        <small>${giorniFermo(a)} giorni${a.prezzoRichiesto ? " · " + eur(a.prezzoRichiesto) + (giorniFermo(a) > GIORNI_FERMO ? " → prova " + eur(Math.floor(a.prezzoRichiesto * 0.9)) : "") : ""}</small></span>
        <span style="width:11px;height:11px;border-radius:50%;background:${pall(giorniFermo(a))};flex:none"></span></button>`).join("")}</div>`
        : `<div class="empty">Nessun articolo pubblicato in attesa di vendita.</div>`}
      <div class="note">🔴 oltre ${GIORNI_FERMO} giorni · 🟠 oltre 14 · 🟢 recenti. “Soldi fermi” è quanto hai pagato per gli articoli pubblicati e non ancora venduti.</div>`;
  }, s => s.onclick = e => {
    const r = e.target.closest("[data-id]");
    if (r) return apriDettaglio(r.dataset.id);
    if (e.target.closest("[data-a]")) chiudiFoglio();
  });
}

/** Titolo e descrizione da copiare nell'annuncio di Vinted. */
function testoAnnuncio(a) {
  const titolo = [a.nome, a.marca && !a.nome.toLowerCase().includes(a.marca.toLowerCase()) ? a.marca : "", a.taglia ? "taglia " + a.taglia : ""].filter(Boolean).join(" ");
  const righe = [
    [a.nome, a.marca ? `marca ${a.marca}` : "", a.taglia ? `taglia ${a.taglia}` : ""].filter(Boolean).join(", ") + ".",
    a.condizioni ? `Condizioni: ${a.condizioni.toLowerCase()}.` : "",
    a.note ? (a.note.trim()[0].toUpperCase() + a.note.trim().slice(1)).replace(/([^.!?])$/, "$1.") : "",
    "Spedisco entro 1-2 giorni, imballato con cura.",
    "Accetto offerte ragionevoli.",
  ].filter(Boolean);
  return { titolo, descrizione: righe.join("\n") };
}
async function copia(testo) {
  try { await navigator.clipboard.writeText(testo); toast("Copiato"); }
  catch { prompt("Copia questo testo:", testo); }
}
function apriTesto(id) {
  const a = articoli.find(x => x.id === id), t = testoAnnuncio(a);
  apriFoglio(() => `<div class="nav"><button data-a="chiudi">‹ Indietro</button><span class="tt">Testo per Vinted</span><span style="width:60px"></span></div>
    <div class="lab">Titolo</div><div class="box" style="padding:12px 14px"><b>${esc(t.titolo)}</b><button class="copia" data-c="t">Copia</button></div>
    <div class="lab">Descrizione</div><div class="box" style="padding:12px 14px;white-space:pre-wrap;line-height:1.45">${esc(t.descrizione)}<button class="copia" data-c="d">Copia</button></div>
    ${a.prezzoRichiesto ? `<div class="box"><div class="kv"><span>Prezzo che chiederò</span><b>${eur(a.prezzoRichiesto)}</b></div></div>` : ""}
    <div class="note">Puoi cambiare il testo modificando l'articolo (nome, marca, taglia, condizioni, note).</div>
    <button class="btn" style="background:#09807a" data-a="vinted">Copia tutto e apri Vinted</button>`,
    s => s.onclick = e => {
      const c = e.target.closest("[data-c]");
      if (c) return copia(c.dataset.c === "t" ? t.titolo : t.descrizione);
      const b = e.target.closest("[data-a]"); if (!b) return;
      if (b.dataset.a === "chiudi") chiudiFoglio();
      if (b.dataset.a === "vinted") { copia(t.titolo + "\n\n" + t.descrizione); setTimeout(() => location.href = "https://www.vinted.it/items/new", 600); }
    });
}

function disegnaAltro() {
  $("#nomiAccount").textContent = (accounts().join(", ") || "nessuno") + " ›";
  $("#optObiettivo").value = String(opz.obiettivo).replace(".", ",");
  $("#optComm").value = opz.comm ? String(opz.comm).replace(".", ",") : "";
  $("#optRicorda").value = String(opz.ricorda);
  $("#ultimoBackup").textContent = opz.ultimoBackup ? new Date(opz.ultimoBackup).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "mai";
  $("#ultimoBackup").style.color = opz.ultimoBackup && opz.cambiDopoBackup === 0 ? "var(--g)" : "var(--o)";
  const fatto = guadagnoMese(new Date());
  $("#obiettivo").innerHTML = `<div style="padding:12px 0">Obiettivo: <b>${eur(fatto)}</b> su ${eur(opz.obiettivo)}
    <div class="prog"><i style="width:${Math.min(100, Math.max(0, fatto / Math.max(1, opz.obiettivo) * 100))}%"></i></div></div>`;
  $("#versione").textContent = "Vendite " + VERSIONE;
}
$("#apriCorrieri").onclick = apriCorrieri;
$("#apriAccount").onclick = () => apriFoglio(() => `<div class="nav"><button data-a="chiudi">‹ Altro</button><span class="tt">Account</span><span style="width:60px"></span></div>
  <div class="box">${["1", "2"].map(k => `<div class="kv"><span>Account Vinted ${k}</span><input id="optAcc${k}" placeholder="nome" value="${esc(opz["account" + k] || "")}"></div>`).join("")}</div>
  <div class="note" style="margin-top:8px">Scrivi il nome di ogni account. Per toglierne uno, cancella il nome. Se cambi un nome, le vendite già segnate passano al nome nuovo.</div>`,
  s => { s.onclick = e => { if (e.target.closest("[data-a=chiudi]")) chiudiFoglio(); }; s.onchange = e => { const k = e.target.id.replace("optAcc", ""); if (k === "1" || k === "2") cambiaAccount(k, e.target.value); }; });
function cambiaAccount(k, valore) {
  const vecchio = opz["account" + k], nuovo = valore.trim();
  // Se cambi il nome, le vendite già segnate passano al nome nuovo.
  if (vecchio && nuovo && vecchio !== nuovo) { const c = articoli.filter(a => a.account === vecchio); c.forEach(a => a.account = nuovo); if (c.length) salva(c); }
  opz["account" + k] = nuovo; if (opz.ultimoAccount === vecchio) opz.ultimoAccount = nuovo;
  filtroAcc = ""; salvaOpz(); disegna();
}
$("#optObiettivo").onchange = e => { opz.obiettivo = num(e.target.value); salvaOpz(); disegnaAltro(); };
$("#optComm").onchange = e => { opz.comm = num(e.target.value); salvaOpz(); };
$("#optRicorda").onchange = e => { opz.ricorda = +e.target.value; salvaOpz(); disegnaOrdini(); };

// Tocchi su schede e pulsanti nelle liste
document.addEventListener("click", e => {
  if (e.target.closest("#statFermi")) return apriFermi();
  if (e.target.closest("a[href]")) return;
  const sg = e.target.closest("[data-segna]");
  if (sg) {
    const a = articoli.find(x => x.id === sg.dataset.segna);
    a.account = sg.dataset.nome; salva([a]);
    if (!articoli.some(x => venduto(x) && delAcc(x, "-"))) filtroAcc = "";
    disegnaOrdini(); disegnaConti(); disegnaStat(); toast("Segnata su " + a.account); return;
  }
  const ac = e.target.closest("[data-acc],[data-accbox]");
  if (ac) {
    e.preventDefault();
    const v = ac.dataset.accbox ?? ac.dataset.acc;
    filtroAcc = ac.dataset.accbox !== undefined && filtroAcc === v ? "" : v;
    disegnaOrdini(); disegnaConti(); disegnaStat(); return;
  }
  const pr = e.target.closest("[data-per]");
  if (pr) { periodoConti = +pr.dataset.per; return disegnaConti(); }
  const fl = e.target.closest("[data-lib]");
  if (fl) { filtroLib = +fl.dataset.lib; return disegnaLibreria(); }
  const pb = e.target.closest("[data-pubblica]");
  if (pb) {
    const a = articoli.find(x => x.id === pb.dataset.pubblica);
    if (!confirm(`Hai pubblicato "${a.nome}" su Vinted?\n\nPassa tra i Pubblicati.`)) return;
    a.pubblicato = true; a.dataPubblicazione = new Date().toISOString(); salva([a]); toast("Spostato tra i pubblicati");
    return;
  }
  const v = e.target.closest("[data-vendi]");
  if (v) return apriForm(articoli.find(a => a.id === v.dataset.vendi), { vendi: true });
  const d = e.target.closest("[data-id]");
  if (d) return apriDettaglio(d.dataset.id);
});
$("#nuovaVendita").onclick = () => apriForm(null, { stato: 1 });
$("#nuovoArticolo").onclick = () => apriForm(null, { stato: 0 });
$("#apriCerca").onclick = apriCerca;

// ---------- Fogli (finestre che salgono dal basso) ----------
const pila = [];
function apriFoglio(html, dopo) {
  pila.push({ html, dopo });
  mostraFoglio();
}
function mostraFoglio() {
  const s = $("#sheet"), top = pila[pila.length - 1];
  if (!top) { s.classList.remove("on"); document.body.style.overflow = ""; return; }
  s.innerHTML = top.html(); s.scrollTop = 0;
  document.body.style.overflow = "hidden";
  requestAnimationFrame(() => s.classList.add("on"));
  top.dopo && top.dopo(s);
}
function chiudiFoglio() { pila.pop(); mostraFoglio(); }

function apriDettaglio(id) {
  const html = () => {
    const a = articoli.find(x => x.id === id);
    if (!a) return "";
    const st = a.stato === 0 && !pubblicato(a) ? { ...STATI[0], nome: "Da pubblicare", col: "var(--p)" } : a.stato === 0 ? { ...STATI[0], nome: "Pubblicato" } : STATI[a.stato];
    const tappa = (ok, t, d, nota) => `<div class="step"><span class="dot" style="background:${ok ? "var(--g)" : "#d0d4dc"}">${ok ? "✓" : ""}</span><div><b>${t}</b><br><small>${d ? new Date(d).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}${nota ? " · " + esc(nota) : ""}</small></div></div>`;
    return `<div class="nav"><button data-a="chiudi">‹ Indietro</button><button data-a="modifica">Modifica</button></div>
      ${a.foto && a.foto.length ? `<div class="foto-riga">${a.foto.map(f => `<img src="${f}" alt="">`).join("")}</div>` : ""}
      <h1 style="margin:6px 0 8px">${esc(a.nome)}</h1>
      <span class="tag" style="color:${st.col};background:color-mix(in srgb, ${st.col} 15%, transparent)">● ${st.nome}</span>
      <div class="box" style="margin-top:12px">
        <div class="kv"><span>Pagato da te</span><b>${eur(a.costo)}</b></div>
        ${a.marca ? `<div class="kv"><span>Marca</span><b>${esc(a.marca)}</b></div>` : ""}
        ${a.taglia ? `<div class="kv"><span>Taglia</span><b>${esc(a.taglia)}</b></div>` : ""}
        ${a.condizioni ? `<div class="kv"><span>Condizioni</span><b>${esc(a.condizioni)}</b></div>` : ""}
        ${a.dove ? `<div class="kv"><span>Comprato da / dove</span><b>${esc(a.dove)}</b></div>` : ""}
        ${!venduto(a) && a.prezzoRichiesto ? `<div class="kv"><span>Prezzo che chiederò</span><b>${eur(a.prezzoRichiesto)}</b></div>` : ""}
        ${venduto(a) ? `<div class="kv"><span>Venduto a</span><b>${eur(a.prezzo)}</b></div>
        <div class="kv"><span>Commissioni</span><b>${eur(-(a.commissioni || 0))}</b></div>
        ${a.account ? `<div class="kv"><span>Account</span><b>${esc(a.account)}</b></div>` : ""}
        <div class="kv"><span>Guadagno</span><b style="color:${guadagno(a) >= 0 ? "var(--g)" : "var(--red)"}">${eur(guadagno(a))}</b></div>` : ""}
      </div>
      ${a.note ? `<div class="lab">Note</div><div class="box" style="padding:12px 14px;white-space:pre-wrap">${esc(a.note)}</div>` : ""}
      <div class="box">${tappa(true, "Comprato", a.creato)}${venduto(a) ? "" : tappa(pubblicato(a), "Pubblicato", null)}${tappa(venduto(a), "Venduto", a.dataVendita)}${tappa(!!a.dataSpedizione, "Spedito", a.dataSpedizione, [a.corriere, a.codice].filter(Boolean).join(" · "))}${a.codice ? `<a class="kv" style="color:var(--b);text-decoration:none" href="${tracciaURL(a.codice, a.corriere)}" target="_blank" rel="noopener">Traccia il pacco ›</a>` : ""}${tappa(a.stato === 3, "Pagato", a.dataPagamento)}</div>
      ${a.stato === 0 && !pubblicato(a) ? `<button class="btn" data-a="pubblica" style="background:var(--p)">Segna come pubblicato</button>` : st.btn ? `<button class="btn" data-a="avanza" style="background:${STATI[Math.min(3, a.stato + 1)].col}">${st.btn}</button>` : ""}
      ${a.stato === 1 ? `<div class="note" style="margin-top:8px;text-align:center;color:${giorniPerSpedire(a) <= 1 ? "var(--red)" : "var(--sub)"}">Spedizione: ${scadenzaTesto(giorniPerSpedire(a))}</div>` : ""}
      ${a.stato === 0 && pubblicato(a) ? `<button class="del" data-a="spubblica" style="color:var(--p)">↩︎ Non l'ho pubblicato: rimetti tra i Da pubblicare</button>` : ""}
      ${venduto(a) ? "" : `<button class="btn" data-a="testo" style="background:#09807a;margin-top:10px">📝 Testo per Vinted</button>`}
      <button class="btn" data-a="copia" style="background:var(--ink);margin-top:10px">⧉ Duplica annuncio (stesse foto e descrizione)</button>
      <button class="del" data-a="elimina">Elimina</button>`;
  };
  apriFoglio(html, s => s.onclick = e => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    const a = articoli.find(x => x.id === id);
    if (b.dataset.a === "chiudi") chiudiFoglio();
    if (b.dataset.a === "modifica") apriForm(a, {});
    if (b.dataset.a === "spubblica" && confirm(`Rimettere "${a.nome}" tra i Da pubblicare?`)) { a.pubblicato = false; a.dataPubblicazione = null; salva([a]); mostraFoglio(); toast("Rimesso tra i Da pubblicare"); }
    if (b.dataset.a === "pubblica" && confirm(`Hai pubblicato "${a.nome}" su Vinted?`)) { a.pubblicato = true; a.dataPubblicazione = new Date().toISOString(); salva([a]); mostraFoglio(); }
    if (b.dataset.a === "testo") apriTesto(a.id);
    if (b.dataset.a === "copia") apriForm(null, { stato: 0, copia: a });
    if (b.dataset.a === "avanza") { if (a.stato === 0) apriForm(a, { vendi: true }); else { imposta(a, a.stato + 1); salva([a]); mostraFoglio(); } }
    if (b.dataset.a === "elimina" && confirm(`Eliminare "${a.nome}"?`)) { articoli = articoli.filter(x => x !== a); salva([], [a.id]); chiudiFoglio(); }
  });
}

/** Nuova vendita, nuovo articolo, "Venduto" dalla libreria o modifica. */
function apriForm(art, { stato = 1, vendi = false, copia = null }) {
  const nuovo = !art;
  const src = art || copia; // copia: nuovo articolo con gli stessi dati di un altro
  const f = {
    nome: src?.nome || "", costo: src?.costo, prezzo: vendi ? art.prezzoRichiesto : art?.prezzo,
    dove: src?.dove || "", note: src?.note || "", marca: src?.marca || "", taglia: src?.taglia || "", cond: src?.condizioni || "", foto: [...(src?.foto || [])], richiesto: src?.prezzoRichiesto, pub: art ? pubblicato(art) : !copia && filtroLib === 1,
    comm: vendi ? undefined : art?.commissioni, sito: (!vendi && art?.sito) || siti()[0] || "Vinted",
    stato: vendi ? 1 : art ? art.stato : stato, codice: art?.codice || "", corriere: art?.corriere || "",
    account: art?.account || (accounts().includes(opz.ultimoAccount) ? opz.ultimoAccount : accounts()[0] || ""),
    data: (!vendi && art ? (art.stato ? art.dataVendita : art.creato) : null)?.slice(0, 10) || oggiISO(), scelto: null,
  };
  const soloLibreria = nuovo && stato === 0;
  const titolo = vendi ? art.nome : art ? "Modifica" : copia ? "Copia annuncio" : soloLibreria ? "Nuovo articolo" : "Nuova vendita";
  const libreria = () => articoli.filter(a => !venduto(a));
  const n = v => v == null ? "" : String(v).replace(".", ",");
  const html = () => {
    const vend = f.stato > 0, sl = siti().includes(f.sito) ? siti() : [...siti(), f.sito];
    return `<div class="nav"><button data-a="annulla">Annulla</button><span class="tt">${esc(titolo)}</span><button class="ok" data-a="salva" id="ok">Salva</button></div>
      ${nuovo && !soloLibreria && libreria().length ? `<div class="box"><div class="kv"><button style="color:var(--b);width:100%;text-align:left" data-a="libreria">📚 ${f.scelto ? "Dalla libreria: " + esc(f.scelto.nome) : "Scegli dalla libreria ›"}</button></div></div>` : ""}
      ${f.stato === 0 || !nuovo ? `<div class="foto-riga">${f.foto.map((x, i) => `<span class="fwrap"><img src="${x}" alt=""><button data-togli="${i}">✕</button></span>`).join("")}
        ${f.foto.length < 4 ? `<label class="fadd">📷<br>Aggiungi<input type="file" id="fFoto" accept="image/*" multiple hidden></label>` : ""}</div>` : ""}
      <div class="box">
        <div class="kv"><span>Articolo</span><input id="fNome" value="${esc(f.nome)}" placeholder="Nome" autocomplete="off"></div>
        <div class="kv"><span>Pagato da te</span><input id="fCosto" inputmode="decimal" value="${n(f.costo)}" placeholder="0,00 €"></div>
        ${f.stato === 0 || !nuovo ? `<div class="kv"><span>Marca</span><input id="fMarca" value="${esc(f.marca)}" placeholder="facoltativo"></div>
        <div class="kv"><span>Taglia</span><input id="fTaglia" value="${esc(f.taglia)}" placeholder="facoltativo"></div>
        <div class="kv"><span>Condizioni</span><select id="fCond"><option value="">—</option>${CONDIZIONI.map(c => `<option ${c === f.cond ? "selected" : ""}>${c}</option>`).join("")}</select></div>` : ""}
        <div class="kv"><span>Comprato da / dove</span><input id="fDove" value="${esc(f.dove)}" placeholder="facoltativo"></div>
        ${vend ? "" : `<div class="kv"><span>Prezzo che chiederò</span><input id="fRichiesto" inputmode="decimal" value="${n(f.richiesto)}" placeholder="0,00 €"></div>`}
        ${vend ? `<div class="kv"><span>${vendi ? "Venduto a" : "Prezzo di vendita"}</span><input id="fPrezzo" inputmode="decimal" value="${n(f.prezzo)}" placeholder="0,00 €"></div>
        <div class="kv"><span>Commissioni</span><input id="fComm" inputmode="decimal" value="${n(f.comm)}" placeholder="0,00 €"></div>
        ${accounts().length ? `<div class="kv"><span>Account</span><span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${[...accounts(), ...(f.account && !accounts().includes(f.account) ? [f.account] : [])].map(n => `<button data-facc="${esc(n)}" style="border-radius:14px;padding:5px 14px;font-weight:700;${f.account === n ? "background:var(--ink);color:#fff" : "background:var(--line);color:var(--ink)"}">${esc(n)}</button>`).join("")}</span></div>` : ""}` : ""}
        <div class="kv"><span>${vend ? "Venduto il" : "Comprato il"}</span><input type="date" id="fData" value="${f.data}"></div>
        ${vend ? `<div class="kv"><span>Corriere</span><span style="display:flex;gap:5px">${CORRIERI.map(c => `<button data-fcorr="${c}" style="border-radius:14px;padding:5px 11px;font-size:14px;font-weight:700;${f.corriere === c ? "background:var(--ink);color:#fff" : "background:var(--line);color:var(--ink)"}">${c}</button>`).join("")}</span></div>` : ""}
      </div>
      <div class="lab">Note</div>
      <div class="box"><textarea id="fNote" rows="3" placeholder="Es. manca un bottone, prezzo minimo 28 €, taglia L">${esc(f.note)}</textarea></div>
      ${f.stato === 0 ? `<div class="lab">${soloLibreria ? "A che punto sei" : "In libreria"}</div>
      <div class="seg">${["Da pubblicare", "Pubblicato"].map((t, i) => `<button data-pub="${i}" class="${+f.pub === i ? "on" : ""}" style="${+f.pub === i ? `background:${i ? "var(--ink)" : "var(--p)"};color:#fff` : ""}">${t}</button>`).join("")}</div>` : ""}
      ${soloLibreria ? "" : `<div class="lab">${vendi ? "A che punto sei" : "Stato"}</div>
      <div class="seg">${STATI.map((s, i) => vendi && i === 0 ? "" : `<button data-st="${i}" class="${f.stato === i ? "on" : ""}" style="${f.stato === i ? `background:${s.col};color:#fff` : ""}">${s.nome}</button>`).join("")}</div>
      ${f.stato >= 2 ? `<div class="box"><div class="kv"><span>Codice spedizione</span><input id="fCodice" value="${esc(f.codice)}" placeholder="facoltativo"></div></div>` : ""}`}
      ${vend ? `<div class="box"><div class="kv"><span>Guadagno</span><b id="fGuad"></b></div></div>` : ""}`;
  };
  const leggi = () => {
    const v = id => $("#" + id)?.value;
    f.nome = v("fNome") ?? f.nome; f.costo = $("#fCosto") && v("fCosto") !== "" ? num(v("fCosto")) : f.costo;
    if ($("#fPrezzo")) f.prezzo = v("fPrezzo") === "" ? undefined : num(v("fPrezzo"));
    if ($("#fComm")) f.comm = v("fComm") === "" ? undefined : num(v("fComm"));
    if ($("#fData")) f.data = v("fData") || oggiISO();
    if ($("#fCodice")) f.codice = v("fCodice");
    if ($("#fDove")) f.dove = v("fDove").trim();
    if ($("#fMarca")) f.marca = v("fMarca").trim();
    if ($("#fTaglia")) f.taglia = v("fTaglia").trim();
    if ($("#fCond")) f.cond = v("fCond");
    if ($("#fNote")) f.note = v("fNote").trim();
    if ($("#fRichiesto")) f.richiesto = v("fRichiesto") === "" ? undefined : num(v("fRichiesto"));
  };
  const aggiorna = () => {
    $("#ok").disabled = !$("#fNome").value.trim();
    if ($("#fGuad")) {
      const g = num($("#fPrezzo").value) - num($("#fCosto").value) - num($("#fComm").value);
      $("#fGuad").textContent = eur(g); $("#fGuad").style.color = g >= 0 ? "var(--g)" : "var(--red)";
    }
  };
  apriFoglio(html, s => {
    aggiorna();
    s.onchange = async e => {
      if (e.target.id !== "fFoto") return;
      leggi();
      for (const file of [...e.target.files].slice(0, 4 - f.foto.length)) f.foto.push(await riduciFoto(file));
      mostraFoglio();
    };
    s.oninput = e => {
      if (e.target.id === "fPrezzo" && opz.comm > 0 && (nuovo || vendi)) {
        $("#fComm").value = n(Math.round(num(e.target.value) * opz.comm) / 100);
      }
      aggiorna();
    };
    s.onclick = e => {
      const st = e.target.closest("[data-st]");
      if (st) { leggi(); f.stato = +st.dataset.st; mostraFoglio(); return; }
      const tg = e.target.closest("[data-togli]");
      if (tg) { leggi(); f.foto.splice(+tg.dataset.togli, 1); mostraFoglio(); return; }
      const fc = e.target.closest("[data-fcorr]");
      if (fc) { leggi(); f.corriere = f.corriere === fc.dataset.fcorr ? "" : fc.dataset.fcorr; mostraFoglio(); return; }
      const fa = e.target.closest("[data-facc]");
      if (fa) { leggi(); f.account = f.account === fa.dataset.facc ? "" : fa.dataset.facc; mostraFoglio(); return; }
      const pb = e.target.closest("[data-pub]");
      if (pb) { leggi(); f.pub = pb.dataset.pub === "1"; mostraFoglio(); return; }
      const b = e.target.closest("[data-a]"); if (!b) return;
      if (b.dataset.a === "annulla") chiudiFoglio();
      if (b.dataset.a === "libreria") { leggi(); scegliDaLibreria(a => { f.scelto = a; f.nome = a.nome; f.costo = a.costo; f.dove = a.dove || ""; f.note = a.note || ""; f.marca = a.marca || ""; f.taglia = a.taglia || ""; f.cond = a.condizioni || ""; f.foto = [...(a.foto || [])]; if (f.prezzo == null) f.prezzo = a.prezzoRichiesto; }); }
      if (b.dataset.a === "salva") {
        leggi();
        const a = art || f.scelto || { id: nuovoId(), creato: new Date(f.data + "T12:00:00").toISOString(), stato: 0 };
        if (!art && !f.scelto) articoli.push(a);
        a.nome = f.nome.trim(); a.costo = f.costo || 0; a.codice = f.codice; if (f.stato > 0) a.corriere = f.corriere;
        a.dove = f.dove; a.note = f.note; a.marca = f.marca; a.taglia = f.taglia; a.condizioni = f.cond; a.foto = f.foto;
        if (f.stato === 0 && f.pub && !a.dataPubblicazione) a.dataPubblicazione = new Date().toISOString();
        if (f.richiesto != null) a.prezzoRichiesto = f.richiesto; else if (f.stato === 0) delete a.prezzoRichiesto;
        if (f.stato === 0) a.pubblicato = f.pub; else a.pubblicato = true;
        if (f.stato > 0) { a.prezzo = f.prezzo || 0; a.commissioni = f.comm || 0; a.sito = f.sito; if (accounts().length) { a.account = f.account; if (f.account) { opz.ultimoAccount = f.account; salvaOpz(); } } }
        const dataISO = new Date(f.data + "T12:00:00").toISOString();
        if (a.stato !== f.stato) imposta(a, f.stato, dataISO);
        if (f.stato > 0) a.dataVendita = dataISO; else if (art) a.creato = dataISO;
        salva([a]); chiudiFoglio(); if (pila.length) mostraFoglio();
        toast(f.stato > 0 ? "Vendita salvata" : f.pub ? "Articolo tra i pubblicati" : "Articolo da pubblicare");
        if (f.stato === 0) { filtroLib = f.pub ? 1 : 0; disegnaLibreria(); }
      }
    };
  });
}

/** Foto rimpicciolita (lato lungo 640 px, JPEG): pesa circa 50 KB. */
function riduciFoto(file) {
  return new Promise((ok, ko) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 640 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      ok(c.toDataURL("image/jpeg", 0.7));
    };
    img.onerror = ko;
    img.src = url;
  });
}

function scegliDaLibreria(fatto) {
  apriFoglio(() => `<div class="nav"><button data-a="chiudi">‹ Indietro</button><span class="tt">Libreria</span><span style="width:60px"></span></div>
    <div class="box">${articoli.filter(a => !venduto(a)).map(a => `<button class="item" style="width:100%" data-sc="${a.id}"><span class="t"><b>${esc(a.nome)}</b><small>pagato ${eur(a.costo)}</small></span>›</button>`).join("")}</div>`,
    s => s.onclick = e => {
      const c = e.target.closest("[data-sc]");
      if (c) { fatto(articoli.find(a => a.id === c.dataset.sc)); chiudiFoglio(); }
      else if (e.target.closest("[data-a]")) chiudiFoglio();
    });
}

function apriCerca() {
  let testo = "", filtro = 0;
  const risultati = () => ordinati().filter(a => (filtro === 0 || (filtro === 1 && !venduto(a)) || (filtro === 2 && venduto(a)))
    && (!testo.trim() || (a.nome + " " + (a.note || "") + " " + (a.dove || "")).toLowerCase().includes(testo.trim().toLowerCase())));
  const lista = () => { const r = risultati(); return `<div class="lab">${r.length} risultati</div><div class="box">${r.map(a => `<button class="item" style="width:100%" data-id="${a.id}">
      <span class="t"><b>${esc(a.nome)}</b><small>pagato ${eur(a.costo)}${venduto(a) ? " · venduto " + eur(a.prezzo) : ""}</small>${a.note ? `<span class="nota">📝 ${esc(a.note)}</span>` : ""}</span>
      <small style="color:${venduto(a) || pubblicato(a) ? STATI[a.stato].col : "var(--p)"};font-weight:700;flex:none">● ${venduto(a) ? STATI[a.stato].nome : pubblicato(a) ? "Pubblicato" : "Da pubblicare"}</small></button>`).join("")}</div>`; };
  apriFoglio(() => `<div class="nav"><span class="tt">Cerca</span><button data-a="chiudi">Chiudi</button></div>
      <input class="srch" id="cTesto" type="search" placeholder="🔍 Cerca per nome" value="${esc(testo)}">
      <div class="seg">${["Tutti", "Libreria", "Venduti"].map((t, i) => `<button data-f="${i}" class="${filtro === i ? "on" : ""}">${t}</button>`).join("")}</div>
      <div id="cLista">${lista()}</div>`,
    s => {
      setTimeout(() => $("#cTesto")?.focus(), 300);
      s.oninput = e => { if (e.target.id === "cTesto") { testo = e.target.value; $("#cLista").innerHTML = lista(); } };
      s.onclick = e => {
        const fb = e.target.closest("[data-f]");
        if (fb) { filtro = +fb.dataset.f; s.querySelectorAll("[data-f]").forEach(x => x.classList.toggle("on", x === fb)); $("#cLista").innerHTML = lista(); return; }
        const r = e.target.closest("[data-id]");
        if (r) { e.stopPropagation(); return apriDettaglio(r.dataset.id); }
        if (e.target.closest("[data-a]")) chiudiFoglio();
      };
    });
}
// I tocchi dentro il foglio non devono arrivare anche al gestore generale.
$("#sheet").addEventListener("click", e => e.stopPropagation());

// ---------- File: backup, ripristino, esportazione ----------
async function condividi(nome, blob) {
  const file = new File([blob], nome, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
async function salvaBackup() {
  const dati = { app: "Vendite", versione: 1, salvato: new Date().toISOString(), opzioni: { siti: opz.siti, obiettivo: opz.obiettivo, comm: opz.comm, account1: opz.account1, account2: opz.account2 }, articoli };
  const ok = await condividi(`Vendite-backup-${oggiISO()}.json`, new Blob([JSON.stringify(dati, null, 1)], { type: "application/json" }));
  if (ok) { opz.ultimoBackup = new Date().toISOString(); opz.cambiDopoBackup = 0; salvaOpz(); disegna(); toast("Backup pronto: salvalo in File"); }
}
$("#salvaBackup").onclick = salvaBackup;
$("#fileRipristino").onchange = async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.articoli)) throw 0;
    if (!confirm(`Il backup del ${new Date(d.salvato).toLocaleString("it-IT")} contiene ${d.articoli.length} articoli.\nSostituisce i dati di adesso. Continuare?`)) return;
    const vecchi = articoli.map(a => a.id).filter(id => !d.articoli.some(a => a.id === id));
    articoli = d.articoli;
    Object.assign(opz, d.opzioni || {});
    opz.ultimoBackup = d.salvato; salva(articoli, vecchi); opz.cambiDopoBackup = 0; salvaOpz(); disegna();
    toast("Backup ripristinato");
  } catch { alert("Questo file non è un backup di Vendite."); }
};

// Aggiunge articoli da un file (senza cancellare quelli che ci sono già).
$("#fileAggiungi").onchange = async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    const nuovi = (Array.isArray(d) ? d : d.articoli || []).filter(a => a && a.nome && !articoli.some(x => x.id === a.id));
    if (!nuovi.length) return alert("Nessun articolo nuovo in questo file.");
    if (!confirm(`Aggiungere ${nuovi.length} articoli?\n\n${nuovi.slice(0, 8).map(a => "• " + a.nome).join("\n")}${nuovi.length > 8 ? "\n…" : ""}`)) return;
    const ora = new Date().toISOString();
    nuovi.forEach(a => { a.id = a.id || nuovoId(); a.creato = a.creato || ora; a.stato = a.stato || 0; if (a.pubblicato === undefined) a.pubblicato = false; articoli.push(a); });
    salva(nuovi);
    filtroLib = 0;
    toast(`${nuovi.length} articoli aggiunti`);
  } catch { alert("Questo file non contiene articoli di Vendite."); }
};

const righeTabella = () => [["Articolo", "Stato", "Sito", "Comprato il", "Venduto il", "Pagato da te", "Venduto a", "Commissioni", "Guadagno"],
  ...ordinati().map(a => [a.nome, venduto(a) ? STATI[a.stato].nome : pubblicato(a) ? "Pubblicato" : "Da pubblicare", venduto(a) ? a.sito : "", new Date(a.creato), a.dataVendita ? new Date(a.dataVendita) : "",
    a.costo || 0, venduto(a) ? a.prezzo || 0 : "", venduto(a) ? a.commissioni || 0 : "", venduto(a) ? guadagno(a) : ""])];

$("#esportaCsv").onclick = () => {
  const c = v => v instanceof Date ? v.toLocaleDateString("it-IT") : typeof v === "number" ? v.toFixed(2).replace(".", ",") : `"${String(v).replace(/"/g, '""')}"`;
  const testo = "﻿" + righeTabella().map(r => r.map(c).join(";")).join("\r\n");
  condividi(`Vendite ${oggiISO()}.csv`, new Blob([testo], { type: "text/csv" }));
};
$("#esportaXlsx").onclick = () => {
  const vend = righeTabella().filter((r, i) => i === 0 || r[1] !== STATI[0].nome);
  const lib = [["Articolo", "Stato", "Comprato da / dove", "Comprato il", "Pagato da te", "Prezzo che chiederò", "Note"],
    ...articoli.filter(a => !venduto(a)).map(a => [a.nome, pubblicato(a) ? "Pubblicato" : "Da pubblicare", a.dove || "", new Date(a.creato), a.costo || 0, a.prezzoRichiesto ?? "", a.note || ""])];
  const somma = (rows, col) => rows.slice(1).reduce((s, r) => s + (typeof r[col] === "number" ? r[col] : 0), 0);
  vend.push(["Totale", "", "", "", "", somma(vend, 5), somma(vend, 6), somma(vend, 7), somma(vend, 8)]);
  lib.push(["Totale", "", "", "", somma(lib, 4), somma(lib, 5), ""]);
  const blob = creaXlsx([{ nome: "Vendite", righe: vend, larg: [24, 12, 10, 12, 12, 13, 12, 13, 12] }, { nome: "Libreria", righe: lib, larg: [24, 14, 18, 12, 13, 16, 40] }]);
  condividi(`Vendite ${oggiISO()}.xlsx`, blob);
};

// .xlsx scritto a mano: uno zip (senza compressione) con i fogli in XML.
function creaXlsx(fogli) {
  const x = s => esc(s);
  const col = i => String.fromCharCode(65 + i);
  const giorno = d => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 864e5;
  const foglio = f => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${f.larg.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${f.righe.map((r, ri) => {
    const ultima = ri === f.righe.length - 1 && ri > 0;
    return `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = col(ci) + (ri + 1);
      if (ri === 0) return `<c r="${ref}" t="inlineStr" s="1"><is><t>${x(v)}</t></is></c>`;
      if (v instanceof Date) return `<c r="${ref}" s="2"><v>${giorno(v)}</v></c>`;
      if (typeof v === "number") return `<c r="${ref}" s="${ultima ? 4 : 3}"><v>${Math.round(v * 100) / 100}</v></c>`;
      return v === "" ? "" : `<c r="${ref}" t="inlineStr"${ultima ? ' s="5"' : ""}><is><t>${x(v)}</t></is></c>`;
    }).join("")}</row>`;
  }).join("")}</sheetData></worksheet>`;
  const file = {
    "[Content_Types].xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${fogli.map((f, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${fogli.map((f, i) => `<sheet name="${x(f.nome)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${fogli.map((f, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${fogli.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="#,##0.00\\ &quot;€&quot;"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1D2433"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  fogli.forEach((f, i) => file[`xl/worksheets/sheet${i + 1}.xml`] = foglio(f));
  return new Blob([zip(file)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
function crc32(b) {
  let c, t = crc32.t;
  if (!t) { t = crc32.t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } }
  c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = t[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function zip(file) {
  const enc = new TextEncoder(), parti = [], centrale = [];
  let off = 0;
  const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const [nome, testo] of Object.entries(file)) {
    const n = enc.encode(nome), d = enc.encode(testo), crc = crc32(d);
    const comune = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(d.length), ...u32(d.length), ...u16(n.length), ...u16(0)];
    const loc = new Uint8Array([...u32(0x04034b50), ...comune]);
    parti.push(loc, n, d);
    centrale.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...comune, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)]), n);
    off += loc.length + n.length + d.length;
  }
  const lungC = centrale.reduce((s, p) => s + p.length, 0);
  const fine = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(file).length), ...u16(Object.keys(file).length), ...u32(lungC), ...u32(off), ...u16(0)]);
  return new Blob([...parti, ...centrale, fine]);
}

function toast(t) { const el = $("#toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove("on"), 2200); }

/** Usato dalla sincronizzazione quando arrivano dati da un altro dispositivo. */
window.vendite = {
  get articoli() { return articoli; },
  sostituisci(lista) { articoli = lista; fotoScrivi(lista, []); localStorage.setItem(CHIAVE, senzaFoto()); disegna(); if (pila.length && !$("#fNome") && !$("#cTesto")) mostraFoglio(); },
  toast,
};

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
disegna();

// Messaggio speciale: compare una sola volta per telefono, poi non più.
try {
  if (!localStorage.getItem("vendite-amore")) {
    document.body.insertAdjacentHTML("beforeend", `<div id="amore" style="position:fixed;inset:0;background:rgba(29,36,51,.55);display:flex;align-items:center;justify-content:center;z-index:9999"><div style="background:#fff;border-radius:22px;padding:28px 24px;width:280px;text-align:center"><div style="font-size:54px">❤️</div><div style="font-size:24px;font-weight:800;margin:10px 0 20px">Amore ti amo</div><button id="amoreOk" style="width:100%;background:#ff3b5c;color:#fff;border:0;border-radius:14px;padding:14px;font-size:17px;font-weight:700">OK</button></div></div>`);
    document.getElementById("amoreOk").onclick = () => { try { localStorage.setItem("vendite-amore", "1"); } catch {} document.getElementById("amore").remove(); };
  }
} catch {}
