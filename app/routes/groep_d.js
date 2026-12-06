/* Groep D: /reizen, /gasten, /geschiedenis, /ontbreekt, /mijn, /auteurs, /auteur, /bericht — port van web/app.py. */
"use strict";

/* Extern script/stylesheet één keer laden (Leaflet). */
GK._d_load = function (tag, attrs) {
  const key = attrs.src || attrs.href;
  GK._d_loaded = GK._d_loaded || {};
  if (!GK._d_loaded[key]) {
    GK._d_loaded[key] = new Promise((ok, fout) => {
      const el = document.createElement(tag);
      Object.assign(el, attrs);
      el.onload = ok; el.onerror = () => { delete GK._d_loaded[key]; fout(new Error("laden mislukt: " + key)); };
      document.head.appendChild(el);
    });
  }
  return GK._d_loaded[key];
};
GK._d_esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
GK._d_int = (x, d) => (/^-?\d+$/.test(String(x ?? "").trim()) ? parseInt(x, 10) : d);   // request.args.get(type=int)

/* ---------- /reizen ---------- */
GK._d_LEAFLET = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/";
GK.route("/reizen", async () => {
  const rows = GK.q("SELECT * FROM trips ORDER BY jaar DESC, maand DESC, plaats").map((r) => ({ ...r, links: GK.item_links(r.items) }));
  const landen = GK.q("SELECT COALESCE(NULLIF(land, ''), 'onbekend') land, COUNT(*) n FROM trips GROUP BY 1 ORDER BY land = 'onbekend', 2 DESC");
  const punten = rows.filter((r) => typeof r.lat === "number" && typeof r.lon === "number")
    .map((r) => ({ lat: r.lat, lon: r.lon, t: `${r.event || r.plaats} (${r.jaar || "?"})`, id: r.id }));
  return { tpl: "reizen.html", ctx: { rows, landen, punten }, after: () => GK._d_kaart(punten) };
});
GK._d_kaart = async function (pts) {
  const el = document.getElementById("kaart");
  if (!el || !pts.length) return;
  await GK._d_load("link", { rel: "stylesheet", href: GK._d_LEAFLET + "leaflet.min.css" });
  await GK._d_load("script", { src: GK._d_LEAFLET + "leaflet.min.js" });
  if (!document.body.contains(el)) return;          // al weg genavigeerd
  const map = L.map(el, { worldCopyJump: true }).setView([35, 10], 2);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 12, attribution: "© OpenStreetMap" }).addTo(map);
  const groep = {};
  pts.forEach((p) => { const k = p.lat.toFixed(1) + "," + p.lon.toFixed(1); (groep[k] = groep[k] || { lat: p.lat, lon: p.lon, l: [] }).l.push(p); });
  Object.values(groep).forEach((g) => {
    // geen href="#reis-x": dat zou de hash-router raken; scrollen via data-reis
    L.circleMarker([g.lat, g.lon], { radius: 4 + Math.min(10, g.l.length), weight: 1, fillOpacity: 0.6 })
      .bindPopup(g.l.map((p) => `<a href="javascript:void 0" data-reis="${p.id}">${GK._d_esc(p.t)}</a>`).join("<br>")).addTo(map);
  });
  const klik = (e) => {
    const a = e.target.closest && e.target.closest("a[data-reis]");
    if (!a) return;
    e.preventDefault();
    const doel = document.getElementById("reis-" + a.dataset.reis);
    if (doel) doel.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  el.addEventListener("click", klik);
  GK.cleanup.push(() => { el.removeEventListener("click", klik); try { map.remove(); } catch (e) { /* */ } });
};

/* ---------- /gasten ---------- */
GK.route("/gasten", async (params, args) => {
  const rol = args.rol || "";
  const rows = GK.q("SELECT * FROM guests WHERE (? = '' OR rol = ?) ORDER BY json_array_length(items) DESC, naam", rol, rol)
    .map((r) => ({ ...r, links: GK.item_links(r.items) }));
  const rollen = GK.q("SELECT rol, COUNT(*) n FROM guests GROUP BY 1 ORDER BY 2 DESC");
  return { tpl: "gasten.html", ctx: { rows, rollen, rol } };
});

/* ---------- /geschiedenis ---------- */
GK.route("/geschiedenis", async () => {
  const rows = GK.q("SELECT * FROM history ORDER BY datum, id")
    .map((r) => ({ ...r, bronnen: GK.jsonlist(r.bron).filter((b) => b && b !== "cijfers") }));
  return { tpl: "geschiedenis.html", ctx: { rows } };
});

/* ---------- /ontbreekt ---------- */
GK.route("/ontbreekt", async () => {
  const { q, q1 } = GK;
  const leeg = () => ({ yt: 0, ok: 0, geen: 0, vertaald: 0, open: 0, site: 0 });
  const per = {};
  for (const r of q(`SELECT substr(v.vdatum, 1, 4) j, COUNT(*) totaal,
                       SUM(f.status = 'ok' AND v.sub_kind != 'auto-translated') ok, SUM(f.status IN ('no_subs', 'sub_failed', 'error')) geen,
                       SUM(v.sub_kind = 'auto-translated') vertaald, SUM(f.id IS NULL) open_
                     FROM videos v LEFT JOIN fetch_log f ON f.id = v.id WHERE ${GK.geen_dubbel()} GROUP BY j ORDER BY j`)) {
    per[r.j || "?"] = { yt: r.totaal, ok: r.ok || 0, geen: r.geen || 0, vertaald: r.vertaald || 0, open: r.open_ || 0, site: 0 };
  }
  for (const r of q(`SELECT substr(s.date, 1, 4) j, COUNT(*) n FROM site_items s WHERE s.kind IN ('videos', 'premium', 'peepshow')
                     AND s.url NOT IN (SELECT site_url FROM video_site) GROUP BY 1`)) {
    (per[r.j || "?"] = per[r.j || "?"] || leeg()).site = r.n;
  }
  const rows = Object.keys(per).sort().map((j) => ({ jaar: j, ...per[j] }));
  const leeftijd = q(`SELECT v.id, v.title FROM fetch_log f JOIN videos v ON v.id = f.id WHERE f.message LIKE '%leeftijd%'
                      AND ${GK.geen_dubbel()}`);
  const interviews = GK.video_rows("v.title LIKE '%indejaars%' AND v.id IN (SELECT id FROM fetch_log WHERE status != 'ok')", [], { limit: 50, filtered: false });
  const premium = q1("SELECT COUNT(*) FROM site_items WHERE kind = 'premium' AND url NOT IN (SELECT site_url FROM video_site)");
  const tot = {};
  for (const k of ["yt", "ok", "geen", "vertaald", "open", "site"]) tot[k] = rows.reduce((s, r) => s + r[k], 0);
  const dubbel = { verborgen: q1("SELECT COUNT(*) FROM video_dubbel WHERE verborgen = 1"),
                   fragment: q1("SELECT COUNT(*) FROM video_dubbel WHERE verborgen = 0") };
  return { tpl: "ontbreekt.html", ctx: { rows, tot, leeftijd, interviews, premium, dubbel } };
});

/* ---------- /mijn (lijstjes in localStorage; titels/datums uit de meta-database i.p.v. /api/videos) ---------- */
GK.route("/mijn", async () => ({ tpl: "mijn.html", ctx: {}, after: GK._d_mijn }));
GK._d_mijn = function () {
  const get = (k) => { try { return JSON.parse(localStorage.getItem(k) || "{}") || {}; } catch (e) { return {}; } };
  const esc = GK._d_esc;
  const mom = Object.values(get("gk_momenten")).sort((a, b) => b.op - a.op);
  const bew = get("gk_bewaard"), gez = get("gk_gezien");
  const ids = [...new Set([...Object.keys(bew), ...Object.keys(gez)])].filter((i) => /^[\w-]{6,20}$/.test(i));
  const tijd = (t) => Math.floor(t / 60) + ":" + String(t % 60).padStart(2, "0");
  const by = {};
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const v of GK.q(`SELECT v.id, v.title, v.vdatum AS datum, v.duration FROM videos v WHERE v.id IN (${GK.marks(part)})`, ...part)) by[v.id] = v;
  }
  // innerHTML na het renderen: links zelf als hash-link schrijven
  document.getElementById("n-mom").textContent = mom.length;
  document.getElementById("momenten").innerHTML = mom.map((m) =>
    `<div class="v"><span class="d">${tijd(+m.t || 0)}</span><a class="t" href="#/video/${esc(m.vid)}?t=${+m.t || 0}">${esc(m.titel)}</a><span></span><span class="x"><span class="frag">${esc(m.tekst)}</span></span></div>`
  ).join("") || '<p class="empty">Nog niets. Klik ☆ naast een regel in een transcript.</p>';
  const lijst = (m) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([id]) => (by[id]
    ? `<div class="v"><span class="d">${esc((by[id].datum || "").slice(0, 10))}</span><a class="t" href="#/video/${esc(id)}">${esc(by[id].title)}</a><span></span></div>` : "")).join("");
  document.getElementById("bewaard").innerHTML = lijst(bew) || '<p class="empty">Nog niets bewaard.</p>';
  document.getElementById("gezien").innerHTML = lijst(gez) || '<p class="empty">Nog niets gemarkeerd.</p>';
  document.getElementById("n-bew").textContent = Object.keys(bew).length;
  document.getElementById("n-gez").textContent = Object.keys(gez).length;
  document.getElementById("export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ momenten: get("gk_momenten"), bewaard: bew, gezien: gez }, null, 1)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "gamekings-mijn-lijstjes.json"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
};

/* ---------- /auteurs ---------- */
GK.route("/auteurs", async () => {
  const [s_sql, s_args] = GK.sf();
  const a_sql = GK.author_sql(), nws = GK.is_news();
  const rows = GK.q(`SELECT a, COUNT(*) n, SUM(nws) nieuws, MIN(date) van, MAX(date) tot FROM (
                       SELECT ${a_sql} a, ${nws} nws, s.date FROM site_items s WHERE 1${s_sql})
                     WHERE a IS NOT NULL AND a != '' GROUP BY a ORDER BY n DESC`, ...s_args);
  const totaal = GK.q1(`SELECT COUNT(*) FROM site_items s WHERE ${nws}${s_sql}`, ...s_args);
  const bekend = GK.q1(`SELECT COUNT(*) FROM site_items s WHERE ${nws} AND ${a_sql} IS NOT NULL${s_sql}`, ...s_args);
  return { tpl: "auteurs.html", ctx: { rows, totaal, bekend } };
});

/* ---------- /auteur?naam= ---------- */
GK.route("/auteur", async (params, args) => {
  const { q, q1 } = GK;
  const naam = (args.naam || "").trim();
  if (!naam) GK.abort404();
  const a_sql = GK.author_sql(), nws = GK.is_news();
  const [sj_sql, sj_args] = GK.sf("s", ["jaar"]);
  const per_jaar = q(`SELECT substr(s.date, 1, 4) jaar, COUNT(*) n, SUM(${nws}) nieuws FROM site_items s
                      WHERE ${a_sql} = ? AND s.date IS NOT NULL${sj_sql} GROUP BY jaar ORDER BY jaar`, naam, ...sj_args);
  if (!per_jaar.length && !q1(`SELECT 1 FROM site_items s WHERE ${a_sql} = ?`, naam)) GK.abort404();
  const jmax = Math.max(1, ...per_jaar.map((r) => r.n));
  const [s_sql, s_args] = GK.sf();
  const games = q(`SELECT g.id, g.name, COUNT(*) n FROM site_items s JOIN site_games sg ON sg.site_url = s.url
                   JOIN games g ON g.id = sg.game_id WHERE ${a_sql} = ?${s_sql} GROUP BY g.id ORDER BY n DESC LIMIT 30`, naam, ...s_args);
  const page = Math.max(1, GK._d_int(args.p, 1));
  const n = q1(`SELECT COUNT(*) FROM site_items s WHERE ${a_sql} = ?${s_sql}`, naam, ...s_args);
  const items = q(`SELECT s.title, s.date, s.url, s.subtitle, ${nws} nieuws, ${a_sql} auteur,
                          ${GK.site_vid()} vid
                   FROM site_items s WHERE ${a_sql} = ?${s_sql} ORDER BY s.date DESC LIMIT ? OFFSET ?`,
                  naam, ...s_args, GK.PER_PAGE, (page - 1) * GK.PER_PAGE);
  return { tpl: "auteur.html", ctx: { naam, per_jaar, jmax, games, items, n, page, per_page: GK.PER_PAGE, king: GK.author_king(naam) } };
});

/* ---------- /bericht?url= (zonder nieuwstekst: kop/datum/auteur/samenvatting + link naar gamekings.tv) ---------- */
GK.route("/bericht", async (params, args) => {
  const { q, q1 } = GK;
  const url = args.url || "";
  const a_sql = GK.author_sql(), nws = GK.is_news();
  const it = q(`SELECT s.*, ${a_sql} auteur, ${nws} nieuws FROM site_items s WHERE s.url = ?`, url)[0];
  if (!it) GK.abort404();
  const games = q(`SELECT g.id, g.name, sg.rol FROM site_games sg JOIN games g ON g.id = sg.game_id WHERE sg.site_url = ?
                   ORDER BY g.name`, url);
  const plats = q(`SELECT p.id, p.name FROM platform_links l JOIN platforms p ON p.id = l.platform_id
                   WHERE l.bron = 'site' AND l.ref = ?`, url);
  const kings = q("SELECT k.id, k.first_name FROM site_item_kings sk JOIN kings k ON k.id = sk.king_id WHERE sk.site_url = ?", url);
  const vid = q1(`SELECT ${GK.site_vid()} FROM site_items s WHERE s.url = ?`, url);
  const rondom = it.date ? q(`SELECT s.title, s.date, s.url, ${nws} nieuws, ${a_sql} auteur FROM site_items s
                              WHERE s.date = ? AND s.url != ? ORDER BY nieuws, s.title LIMIT 12`, it.date, url) : [];
  return { tpl: "bericht.html", ctx: { it, games, plats, kings, vid, rondom } };
});
