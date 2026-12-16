/* Gamekings-index, statische versie: kern.
 * - meta-database (alles behalve transcripten) volledig in het geheugen via sql.js;
 * - transcripten + zoekindex via sql.js-httpvfs (alleen de benodigde stukjes ophalen);
 * - routes zijn JS-versies van de Flask-routes in web/app.py, met dezelfde SQL waar het kan;
 * - templates zijn de Jinja-templates van het dashboard, gerenderd met Nunjucks.
 * Links in de templates ("/video/x") worden na het renderen hash-links ("#/video/x"): werkt op elke statische host.
 */
"use strict";
const GK = (window.GK = {});
GK.routes = [];              // [{re, keys, fn}]
GK.VAULT = "UCJugRGo4STYMeFr5RoOShtQ";
GK.PER_PAGE = 60;
GK.TAG_START = "2007-01";
const abs = (p) => new URL(p, document.baseURI).href;

/* ---------- Python-achtige hulpmiddelen voor de templates (Jinja → Nunjucks) ---------- */
const def = (obj, name, fn) => Object.defineProperty(obj, name, Object.assign(Object.create(null), { value: fn, enumerable: false, configurable: true, writable: true }));
def(String.prototype, "startswith", function (x) { return Array.isArray(x) ? x.some(p => this.startsWith(p)) : this.startsWith(x); });
def(String.prototype, "endswith", function (x) { return this.endsWith(x); });
def(String.prototype, "lower", function () { return this.toLowerCase(); });
def(String.prototype, "upper", function () { return this.toUpperCase(); });
def(String.prototype, "strip", function () { return this.trim(); });
// dict.get()/.items()/.values()/.keys() NIET op Object.prototype (breekt defineProperty in bibliotheken):
// de templates worden bij het laden herschreven naar filters (pyget/pyitems/...), zie GK.pyTemplate.
GK.pyTemplate = (src) => src.replace(/(\{\{|\{%)([\s\S]*?)(\}\}|%\})/g, (m, a, body, b) =>      // True/False/None → Nunjucks
                              a + body.replace(/\bTrue\b/g, "true").replace(/\bFalse\b/g, "false").replace(/\bNone\b/g, "none") + b)
                            .replace(/\.get\(/g, "|pyget(").replace(/\.items\(\)/g, "|pyitems").replace(/\.values\(\)/g, "|pyvalues")
                            .replace(/\.keys\(\)/g, "|pykeys")
                            .replace(/\[(-?[\w.]*)\s*:\s*(-?[\w.]*)\]/g, (m, a, b) => `|pyslice(${a || "null"}, ${b || "null"})`)
                            .replace(/\bin \(([^()]*,[^()]*)\)/g, "in [$1]");          // Python-tuple → lijst

/* Python: lege lijst/dict is onwaar; JavaScript: waar. Lege lijsten/objecten in de context worden null
   (for-else, |length en pyget kunnen daar tegen). */
GK.pyctx = function conv(x) {
  if (Array.isArray(x)) return x.length ? x.map(conv) : null;
  if (x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype) {
    const k = Object.keys(x); if (!k.length) return null;
    const o = {}; for (const key of k) o[key] = conv(x[key]); return o;
  }
  return x;
};

/* ---------- databases ---------- */
GK.loadMeta = async function (onProgress) {
  const SQL = await initSqlJs({ locateFile: (f) => abs("vendor/sqljs/" + f) });
  const resp = await fetch(abs("data/meta.sqlite3.gz"));
  const total = +resp.headers.get("Content-Length") || 0;
  let loaded = 0;
  const counter = new TransformStream({ transform(chunk, ctl) { loaded += chunk.length; onProgress && onProgress(loaded, total); ctl.enqueue(chunk); } });
  const raw = await new Response(resp.body.pipeThrough(counter).pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  GK.db = new SQL.Database(new Uint8Array(raw));
  GK.db.create_function("regexp", (rx, s) => (s && new RegExp(rx).test(s) ? 1 : 0));
  GK.db.create_function("fmt", (t) => GK.guess_format(t));
  GK.cfg = {};
  for (const r of GK.q("SELECT k, v FROM app_config")) GK.cfg[r.k] = JSON.parse(r.v);
  GK._fmtRes = (GK.cfg.FORMAT_PATTERNS || []).map(([p, n]) => [new RegExp(p, "i"), n]);
};

let _tx = null;
GK.tx = async function () {      // transcriptdatabase pas openen als een pagina hem nodig heeft
  if (!_tx) _tx = createDbWorker([{ from: "jsonconfig", configUrl: abs("data/tx/config.json") }],
                                 abs("vendor/sqlite.worker.js"), abs("vendor/sql-wasm.wasm"));
  return _tx;
};
GK.lit = (x) => (x === null || x === undefined ? "NULL" : typeof x === "number" ? String(x) : "'" + String(x).replace(/'/g, "''") + "'");
GK.txq = async function (sql) { const w = await GK.tx(); return w.db.query(sql); };   // parameters via GK.lit inline

GK.q = function (sql, ...args) {
  const st = GK.db.prepare(sql);
  try {
    st.bind(args.map((a) => (a === undefined ? null : typeof a === "boolean" ? +a : a)));
    const out = [];
    while (st.step()) out.push(st.getAsObject());
    return out;
  } finally { st.free(); }
};
GK.q1 = function (sql, ...args) { const r = GK.q(sql, ...args)[0]; return r ? Object.values(r)[0] : null; };
GK.has_table = (n) => !!GK.q1("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", n) || n === "chunks" || n === "chunks_fts";
GK.marks = (arr) => arr.map(() => "?").join(",") || "NULL";

/* ---------- formats ---------- */
GK.guess_format = function (title) {
  if (!title) return null;
  const t = String(title).replace(/^[ \[]+/, "").replace(/’/g, "'");
  for (const [rx, name] of GK._fmtRes || []) if (rx.test(t)) return name;
  return null;
};

/* ---------- sitebreed filter (localStorage i.p.v. cookie) ---------- */
const FILTER_KEYS = ["jaar", "king", "fmt", "kanaal"];
GK.F = function () {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem("gkf") || "{}"); } catch (e) { raw = {}; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) raw = {};
  const f = {};
  for (const k of FILTER_KEYS) if (raw[k]) f[k] = String(raw[k]);
  if (f.jaar && !/^\d+$/.test(f.jaar)) delete f.jaar;
  if (f.king && !/^-?\d+$/.test(f.king)) delete f.king;
  if (f.kanaal && !["hoofd", "vault"].includes(f.kanaal)) delete f.kanaal;
  return f;
};
GK.setF = (f) => { try { localStorage.setItem("gkf", JSON.stringify(f)); } catch (e) { /* privévenster */ } };

GK.is_news = (a = "s") => `(${a}.nieuws = 1)`;
GK.vdate = (a = "v") => `${a}.vdatum`;
GK.author_sql = (a = "s") => `${a}.author`;
/* Dubbele uploads (23_dubbel.py, tabel video_dubbel): dezelfde video die nog een keer op YouTube staat. Verborgen video's doen
   nergens mee in lijsten en tellingen; #/video/<id> verwijst door naar de hoofdversie. */
GK.dub_sql = () => "(SELECT video_id FROM video_dubbel WHERE verborgen = 1)";
GK.geen_dubbel = (a = "v") => `${a}.id NOT IN ${GK.dub_sql()}`;
/* De video bij een item van gamekings.tv; zijn er meer (dubbele upload), dan de hoofdversie. Ook als het item alleen aan een
   dubbele upload hangt. */
GK.site_vid = (a = "s") => `(SELECT COALESCE((SELECT d_v.origineel FROM video_dubbel d_v WHERE d_v.video_id = vs_v.video_id AND d_v.verborgen = 1), vs_v.video_id)
  FROM video_site vs_v WHERE vs_v.site_url = ${a}.url ORDER BY vs_v.video_id IN ${GK.dub_sql()}, vs_v.via IS NOT NULL, vs_v.video_id LIMIT 1)`;
GK.king_vids = () => "(SELECT video_id FROM video_kings WHERE king_id = ? UNION SELECT vs_k.video_id FROM video_site vs_k JOIN site_item_kings_title t_k ON t_k.site_url = vs_k.site_url WHERE t_k.king_id = ?)";
GK.king_args = (kid) => [kid, kid];

GK.vf = function (a = "v", skip = []) {
  const f = GK.F(), sql = [GK.geen_dubbel(a)], args = [];        // altijd zonder dubbele uploads: elke opname telt één keer
  if (f.jaar && !skip.includes("jaar")) { sql.push(`substr(${a}.vdatum, 1, 4) = ?`); args.push(f.jaar); }
  if (f.king && !skip.includes("king")) { sql.push(`${a}.id IN ${GK.king_vids()}`); args.push(...GK.king_args(+f.king)); }
  if (f.fmt && !skip.includes("fmt")) { sql.push(`${a}.fmt = ?`); args.push(f.fmt); }
  if (f.kanaal && !skip.includes("kanaal")) { sql.push(`${a}.vault = ?`); args.push(f.kanaal === "vault" ? 1 : 0); }
  return [sql.map((s) => " AND " + s).join(""), args];
};
GK.sf = function (a = "s", skip = []) {
  const f = GK.F(), sql = [], args = [];
  if (f.jaar && !skip.includes("jaar")) { sql.push(`substr(${a}.date, 1, 4) = ?`); args.push(f.jaar); }
  if (f.king && !skip.includes("king")) {
    sql.push(`${a}.url IN (SELECT site_url FROM site_item_kings WHERE king_id = ? UNION SELECT site_url FROM site_item_kings_title WHERE king_id = ?)`);
    args.push(+f.king, +f.king);
  }
  if (f.fmt && !skip.includes("fmt")) { sql.push(`${a}.fmt = ?`); args.push(f.fmt); }
  if (f.kanaal && !skip.includes("kanaal")) sql.push("0");
  return [sql.map((s) => " AND " + s).join(""), args];
};

/* flink(jaar=2012) in een template → Nunjucks geeft keyword-argumenten als laatste object mee (__keywords). */
GK.flink = function (...a) {
  let kw = a.length && a[a.length - 1] && typeof a[a.length - 1] === "object" ? { ...a[a.length - 1] } : {};
  delete kw.__keywords;
  const parts = Object.entries(kw).map(([k, v]) => `${k}=${v === null || v === undefined || v === "" ? "" : encodeURIComponent(String(v))}`);
  return "/f?" + parts.join("&") + "&next=" + encodeURIComponent(GK.here.full_path || "/");
};
GK.flink_kv = (k, v) => GK.flink({ [k]: v });

/* ---------- gedeelde gegevens (zoals in app.py) ---------- */
GK.ONZEKERE_KOPPELING = "(vs_o.method = 'fuzzy' AND vs_o.score < 0.9)";
GK.kings_by_video = function (ids) {
  if (!ids.length) return {};
  const m = GK.marks(ids), out = {}, seen = new Set();
  const onzeker = new Set(GK.q(`SELECT vs_o.video_id FROM video_site vs_o WHERE vs_o.video_id IN (${m}) AND ${GK.ONZEKERE_KOPPELING}`, ...ids).map((r) => r.video_id));
  const rows = GK.q(`SELECT vk.video_id, k.id, k.first_name, 'site' bron, 1 zeker FROM video_kings vk JOIN kings k ON k.id = vk.king_id
                     WHERE vk.video_id IN (${m})
                     UNION SELECT vs.video_id, k.id, k.first_name, 'titel', t.zeker FROM video_site vs
                     JOIN site_item_kings_title t ON t.site_url = vs.site_url JOIN kings k ON k.id = t.king_id
                     WHERE vs.video_id IN (${m}) ORDER BY 4 DESC, 3`, ...ids, ...ids);
  for (const r of rows) {
    const key = r.video_id + "|" + r.id;
    if (seen.has(key)) continue;
    seen.add(key);
    (out[r.video_id] = out[r.video_id] || []).push({ video_id: r.video_id, id: r.id, first_name: r.first_name, bron: r.bron,
      zeker: r.zeker && !onzeker.has(r.video_id) ? 1 : 0 });
  }
  return out;
};
GK.video_rows = function (where, args = [], { order = "upload_date DESC, v.id", limit = GK.PER_PAGE, offset = 0, filtered = true } = {}) {
  const [fsql, fargs] = filtered ? GK.vf() : [" AND " + GK.geen_dubbel(), []];     // ook zonder filter: geen dubbele uploads
  const rows = GK.q(`SELECT v.id, v.title, v.vdatum AS upload_date, v.upload_date IS NULL AS datum_van_site, v.upload_date AS yt_date,
                       (SELECT 1 FROM video_site vs_o WHERE vs_o.video_id = v.id AND ${GK.ONZEKERE_KOPPELING}) AS koppeling_onzeker,
                       v.duration, v.view_count, v.format, v.n_words, v.channel_url, v.fmt
                     FROM videos v WHERE (${where})${fsql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, ...fargs, limit, offset);
  const kings = GK.kings_by_video(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, kings: kings[r.id] || [] }));
};
/* Thumbnail alleen van een video over déze ene game (niet van talkshows met een rijtje games: titel-lijst). */
GK.THUMB_VID = `(SELECT vg2.video_id FROM video_games vg2 WHERE vg2.game_id = g.id AND vg2.bron LIKE 'titel-%' AND vg2.bron != 'titel-lijst'
                AND (SELECT COUNT(*) FROM video_games vg3 WHERE vg3.video_id = vg2.video_id AND vg3.bron LIKE 'titel-%') = 1
                ORDER BY CASE vg2.bron WHEN 'titel-review' THEN 0 WHEN 'titel-preview' THEN 1 WHEN 'titel-handson' THEN 2 ELSE 3 END LIMIT 1)`;
/* game_counts → [subquery, args] (in Python via g._gc_args) */
GK.game_counts = function ({ extra_v = "", extra_s = "", args_v = [], args_s = [], skip = [] } = {}) {
  const [v_sql, v_args] = GK.vf("v", skip), [s_sql, s_args] = GK.sf("s", skip);
  const sql = `SELECT game_id, COUNT(*) n FROM (
                 SELECT vg.game_id, 'v:' || vg.video_id k FROM video_games vg JOIN videos v ON v.id = vg.video_id
                 WHERE vg.bron != 'transcript'${extra_v}${v_sql}
                 UNION SELECT sg.game_id, 's:' || sg.site_url FROM site_games sg JOIN site_items s ON s.url = sg.site_url
                 WHERE s.url NOT IN (SELECT site_url FROM video_site) AND NOT ${GK.is_news()}${extra_s}${s_sql}) GROUP BY game_id`;
  return [sql, [...args_v, ...v_args, ...args_s, ...s_args]];
};
GK.months_range = function (start, end) {
  let y = +start.slice(0, 4), m = +start.slice(5, 7); const out = [];
  for (;;) { const k = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`; if (k > end) break; out.push(k); if (m === 12) { y++; m = 1; } else m++; }
  return out;
};
GK.king_months = function (kid = null, titel = false) {
  const tbl = titel ? "site_item_kings_title" : "site_item_kings";
  const sql = `SELECT sk.king_id, substr(s.date, 1, 7) m, COUNT(*) n FROM ${tbl} sk JOIN site_items s ON s.url = sk.site_url
               WHERE s.date IS NOT NULL ${kid ? "AND sk.king_id = ?" : ""} GROUP BY 1, 2`;
  const out = {};
  for (const r of kid ? GK.q(sql, kid) : GK.q(sql)) (out[r.king_id] = out[r.king_id] || {})[r.m] = r.n;
  return out;
};
GK.periods = function (months, gap = 3) {
  const act = Object.keys(months).filter((m) => months[m]).sort();
  if (!act.length) return [];
  const idx = {}; GK.months_range(act[0], act[act.length - 1]).forEach((m, i) => (idx[m] = i));
  const out = []; let start = act[0], prev = act[0];
  for (const m of act.slice(1)) { if (idx[m] - idx[prev] - 1 > gap) { out.push([start, prev]); start = m; } prev = m; }
  out.push([start, prev]);
  return out.map(([a, b]) => ({ van: a, tot: b, n: Object.keys(months).filter((x) => x >= a && x <= b).reduce((s, x) => s + months[x], 0), pauze_na: null }));
};
GK.year_spans = function (months) {
  const out = [];
  for (const m of months) { if (out.length && out[out.length - 1][0] === m.slice(0, 4)) out[out.length - 1][1]++; else out.push([m.slice(0, 4), 1]); }
  return out;
};
GK.count_formats = function ({ v_where = "", v_args = [], s_where = "", s_args = [], skip = ["fmt"] } = {}) {
  const [v_sql, vfa] = GK.vf("v", skip), [s_sql, sfa] = GK.sf("s", skip), fc = {};
  for (const r of GK.q(`SELECT v.fmt f FROM videos v WHERE v.fmt IS NOT NULL${v_where}${v_sql}`, ...v_args, ...vfa)) fc[r.f] = (fc[r.f] || 0) + 1;
  for (const r of GK.q(`SELECT s.fmt f FROM site_items s WHERE s.fmt IS NOT NULL AND s.url NOT IN (SELECT site_url FROM video_site)
                        AND NOT ${GK.is_news()}${s_where}${s_sql}`, ...s_args, ...sfa)) fc[r.f] = (fc[r.f] || 0) + 1;
  return Object.entries(fc).sort((a, b) => b[1] - a[1]);
};
GK.level = (n) => (!n ? 0 : n <= 2 ? 1 : n <= 6 ? 2 : n <= 15 ? 3 : 4);
GK.channel_name = (url) => (url && url.includes(GK.VAULT) ? "Vault" : "Hoofdkanaal");
GK.kingname = (n) => (GK.cfg.KING_DISPLAY || {})[n] || n;
GK.author_king = function (name) {
  const kn = (GK.cfg.AUTHOR_KINGS || {})[name || ""];
  if (!kn) return null;
  return GK.q("SELECT id, first_name FROM kings WHERE first_name = ? ORDER BY id LIMIT 1", kn)[0] || null;
};
GK.king_authors = (first) => Object.entries(GK.cfg.AUTHOR_KINGS || {}).filter(([, k]) => k === first).map(([a]) => a);
GK.today = () => new Date().toISOString().slice(0, 10);
GK.jsonlist = (s) => { try { return s ? JSON.parse(s) : []; } catch (e) { return []; } };

/* ---------- Nunjucks ---------- */
const MAANDEN = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
GK.TEMPLATES = {};
GK.env = null;
GK.setupEnv = function () {
  const Loader = nunjucks.Loader.extend({ getSource: (name) => (name in GK.TEMPLATES ? { src: GK.TEMPLATES[name], path: name, noCache: false } : null) });
  const env = new nunjucks.Environment(new Loader(), { autoescape: true });
  const safe = (s) => new nunjucks.runtime.SafeString(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  env.addFilter("dur", (s) => { if (!s) return ""; s = Math.trunc(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return s >= 3600 ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(x).padStart(2, "0")}`; });
  env.addFilter("num", (n) => Math.round(+n || 0).toLocaleString("nl-NL"));
  env.addFilter("cover", (cid, size = "t_cover_big") => (cid ? `https://images.igdb.com/igdb/image/upload/${size}/${cid}.jpg` : null));
  env.addFilter("vraagtekens", (t) => { const mark = '<span class="onz" title="Niet zeker: afgeleid uit de ondertitels of titels">?</span>';
    return safe(esc(t).replace(/ \(\?\)/g, mark).replace(/\(\?\)/g, mark)); });
  env.addFilter("frag", (t) => safe(esc(t).replace(/\x02/g, "<mark>").replace(/\x03/g, "</mark>")));
  env.addFilter("thumb", (vid, size = "mqdefault") => (vid ? `https://i.ytimg.com/vi/${vid}/${size}.jpg` : null));
  env.addFilter("jsonlist", (x) => { const r = GK.jsonlist(x); return r.length ? r : null; });   // lege lijst is onwaar, zoals in Python
  env.addFilter("kingname", (n) => GK.kingname(n));
  env.addFilter("datum", (d) => (!d ? "datum onbekend" : `${+d.slice(8, 10)} ${MAANDEN[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`));
  env.addFilter("maand", (ym) => (ym ? `${MAANDEN[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}` : ""));
  env.addFilter("pad2", (n) => String(Math.trunc(+n || 0)).padStart(2, "0"));
  env.addFilter("tojson", (x) => safe(JSON.stringify(x)));
  env.addFilter("format", (fmt, ...a) => { let i = 0; return String(fmt).replace(/%(0?)(\d*)(?:\.(\d+))?([dfs%])/g, (m, z, w, p, t) => {
    if (t === "%") return "%"; let v = a[i++]; if (t === "f") v = (+v).toFixed(p ? +p : 6); else if (t === "d") v = String(Math.trunc(+v)); else v = String(v);
    return w ? v.padStart(+w, z ? "0" : " ") : v; }); });
  env.addFilter("map", (arr, what, ...rest) => {             // map('kingname') of map(attribute='x')
    arr = Array.from(arr || []);
    if (what && typeof what === "object" && what.attribute) return arr.map((x) => x?.[what.attribute]);
    const f = env.getFilter(what); return arr.map((x) => f(x, ...rest));
  });
  env.addFilter("max", (arr) => { arr = Array.from(arr || []); return arr.length ? arr.reduce((a, b) => (b > a ? b : a)) : undefined; });
  env.addFilter("min", (arr) => { arr = Array.from(arr || []); return arr.length ? arr.reduce((a, b) => (b < a ? b : a)) : undefined; });
  env.addFilter("unique", (arr) => [...new Set(arr || [])]);
  env.addFilter("pyget", (o, k, d) => { const v = o == null ? undefined : o instanceof Map ? o.get(k) : o[k]; return v === undefined || v === null ? (d === undefined ? null : d) : v; });
  env.addFilter("pyitems", (o) => (o instanceof Map ? [...o.entries()] : Object.entries(o || {})));
  env.addFilter("pyvalues", (o) => (o instanceof Map ? [...o.values()] : Object.values(o || {})));
  env.addFilter("pykeys", (o) => (o instanceof Map ? [...o.keys()] : Object.keys(o || {})));
  env.addFilter("pyslice", (o, a, b) => (o == null ? o : o.slice(a == null ? 0 : a, b == null ? undefined : b)));
  env.addTest("none", (x) => x === null || x === undefined);
  const glob = { channel_name: GK.channel_name, guess_format: GK.guess_format, level: GK.level, author_king: GK.author_king,
    flink: GK.flink, flink_kv: GK.flink_kv, url_for: (_, kw) => "static/" + (kw && kw.filename), range: (a, b, s) => {
      if (b === undefined) { b = a; a = 0; } s = s || 1; const o = []; for (let i = a; s > 0 ? i < b : i > b; i += s) o.push(i); return o; } };
  for (const [k, v] of Object.entries(glob)) env.addGlobal(k, v);
  GK.env = env;
};

/* ---------- router ---------- */
GK.route = function (pattern, fn) {
  const keys = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return "([^/]+)"; }) + "$");
  GK.routes.push({ re, keys, fn });
};
class NotFound extends Error {}
GK.NotFound = NotFound;
GK.abort404 = () => { throw new NotFound(); };

GK.render = function (tpl, ctx) {
  const f = GK.F(), chips = [];
  if (f.jaar) chips.push(["jaar", `Jaar ${f.jaar}`]);
  if (f.king) chips.push(["king", GK.kingname(GK.q1("SELECT first_name FROM kings WHERE id = ?", +f.king) || f.king)]);
  if (f.fmt) chips.push(["fmt", f.fmt]);
  if (f.kanaal) chips.push(["kanaal", f.kanaal === "vault" ? "Vault" : "Hoofdkanaal"]);
  return GK.env.render(tpl, GK.pyctx({ F: f, fchips: chips, request: GK.here, ...ctx }));
};

/* Hash-URL lezen: "#/video/abc?t=12" → {path, args, full_path} */
GK.parseHash = function () {
  const h = location.hash.slice(1) || "/", i = h.indexOf("?");      // alleen op het eerste "?" splitsen
  let path = i < 0 ? h : h.slice(0, i); const qs = i < 0 ? "" : h.slice(i + 1);
  try { path = decodeURIComponent(path); } catch (e) { /* ongeldige codering: laten staan */ }
  const args = Object.fromEntries(new URLSearchParams(qs));        // decodeert de waarden zelf (één keer)
  return { path: path || "/", args, full_path: path + (qs ? "?" + qs : "") };
};

GK.go = async function () {
  const here = GK.parseHash();
  GK.here = here;
  if (here.path === "/f") {                       // filter zetten/wissen, dan terug
    const a = here.args, f = a.wis ? {} : GK.F();
    for (const k of FILTER_KEYS) if (k in a) { const v = (a[k] || "").trim(); if (v) f[k] = v; else delete f[k]; }
    GK.setF(f);
    let nxt = a.next || "/";
    if (!nxt.startsWith("/") || nxt.startsWith("//")) nxt = "/";
    location.replace("#" + nxt);
    return;
  }
  const t0 = performance.now();
  let html;
  try {
    let found = null;
    for (const r of GK.routes) { const m = here.path.match(r.re); if (m) { found = [r, m]; break; } }
    if (!found) throw new NotFound();
    const [r, m] = found;
    const params = {}; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    const out = await r.fn(params, here.args);
    html = GK.render(out.tpl, out.ctx || {});
    GK._after = out.after || null;
  } catch (e) {
    if (!(e instanceof NotFound)) console.error(e);
    html = GK.render("empty.html", e instanceof NotFound ? { title: "Niet gevonden", msg: "Deze pagina bestaat niet." }
                                                         : { title: "Fout", msg: "Er ging iets mis: " + e.message });
    GK._after = null;
  }
  GK.show(html);
  if (GK._after) await GK._after();
  console.log(`[gk] ${here.full_path} in ${Math.round(performance.now() - t0)} ms`);
};

/* Gerenderde template (volledige pagina via base.html) in de body zetten; links → hash-links. */
GK.show = function (html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  document.title = doc.title || "Gamekings-index";
  for (const a of doc.querySelectorAll("a[href]")) {
    const h = a.getAttribute("href");
    if (h.startsWith("/") && !h.startsWith("//")) a.setAttribute("href", "#" + h);
    else if (h.startsWith("?")) a.setAttribute("href", "#" + GK.here.path + h);
  }
  for (const f of doc.querySelectorAll("form")) {          // formulieren → hash-route (zonder action: huidige pagina)
    const h = f.getAttribute("action") || GK.here.path;
    if (h.startsWith("/")) f.setAttribute("data-route", h);
    f.removeAttribute("action");
  }
  (GK.cleanup || []).forEach((fn) => { try { fn(); } catch (e) { /* */ } });
  GK.cleanup = [];
  document.body.replaceChildren(...doc.body.childNodes);
  window.scrollTo(0, 0);
};

document.addEventListener("submit", (e) => {
  const f = e.target, r = f.getAttribute("data-route");
  if (!r) return;
  e.preventDefault();
  const qs = new URLSearchParams(new FormData(f)).toString();
  location.hash = "#" + r + (qs ? "?" + qs : "");
});
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    const q = document.getElementById("q"); if (q) { e.preventDefault(); q.focus(); }
  }
});

GK.start = async function (templateNames) {
  const st = document.getElementById("laden");
  const t0 = performance.now();
  const tpls = Promise.all(templateNames.map(async (n) => { GK.TEMPLATES[n] = GK.pyTemplate(await (await fetch(abs("templates/" + n))).text()); }));
  await GK.loadMeta((a, b) => { if (st) st.textContent = `Archief laden… ${(a / 1e6).toFixed(1)}${b ? " / " + (b / 1e6).toFixed(1) : ""} MB`; });
  await tpls;
  GK.setupEnv();
  GK.loadTime = Math.round(performance.now() - t0);
  console.log(`[gk] opgestart in ${GK.loadTime} ms`);
  window.addEventListener("hashchange", GK.go);
  await GK.go();
};
