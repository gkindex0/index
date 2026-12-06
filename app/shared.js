/* Gedeelde helpers (port van web/app.py), door meerdere routes gebruikt. */
"use strict";
GK.OORDEEL_KLEUR = { kopen: "good", positief: "good", budgetbak: "mid", gemengd: "mid", slopen: "bad", negatief: "bad" };
GK.SOORT_NL = { film: "Films", serie: "Series", muziek: "Muziek", tech: "Tech & gadgets", boek: "Boeken", overig: "Overig" };
GK.STAGE = (t) => `(LOWER(${t}) LIKE '%stagiair%' OR LOWER(${t}) LIKE '%stagiaire%' OR LOWER(${t}) LIKE '%stagair%')`;

GK.verdict_rows = function (where = "1", args = [], limit = 200, offset = 0) {
  const [v_sql, v_args] = GK.vf();
  return GK.q(`SELECT r.*, v.title, v.vdatum AS datum, g.name AS game_name FROM verdicts r
               JOIN videos v ON v.id = r.video_id LEFT JOIN games g ON g.id = r.game_id
               WHERE ${where}${v_sql} ORDER BY datum DESC, r.video_id LIMIT ? OFFSET ?`, ...args, ...v_args, limit, offset);
};
GK.item_links = function (items_json) {
  return GK.jsonlist(items_json).map((it) => {
    const i = String(it.id || "");
    return { href: i.startsWith("http") ? `/bericht?url=${encodeURIComponent(i)}` : `/video/${i}`, titel: it.titel || i };
  });
};
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
GK.wie_zeker = function (wie, first_name, title) {
  if ((wie || "") === "Gamekings") return true;
  const names = new Set([wie, first_name, ...((GK.cfg.KING_ALIASES || {})[first_name || ""] || [])].filter(Boolean));
  for (const n of [...names]) { const w = n.split(/\s+/)[0]; if (w && w.length >= 3) names.add(w); }
  const t = (title || "").toLowerCase();
  return [...names].some((n) => new RegExp("(?<![\\p{L}\\p{N}_])" + reEsc(n.toLowerCase()) + "(?![\\p{L}\\p{N}_])", "u").test(t));
};
GK.toplists = function (where = "1", args = [], order = "l.jaar DESC, l.wie") {
  const lists = GK.q(`SELECT l.*, v.title, v.upload_date, k.first_name FROM toplists l JOIN videos v ON v.id = l.video_id
                      LEFT JOIN kings k ON k.id = l.king_id WHERE ${where} ORDER BY ${order}`, ...args);
  if (!lists.length) return [];
  const by = {};
  for (const L of lists) { L.wie_zeker = GK.wie_zeker(L.wie, L.first_name, L.title); L.items = []; by[L.id] = L; }
  const ids = lists.map((L) => L.id);
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const it of GK.q(`SELECT i.*, g.name game_name, g.image_url, g.cover_id FROM toplist_items i LEFT JOIN games g ON g.id = i.game_id
                           WHERE i.list_id IN (${GK.marks(part)}) ORDER BY i.rang IS NULL, i.rang, i.pos`, ...part)) by[it.list_id].items.push(it);
  }
  return lists;
};
GK.tips = function (where = "1", args = []) {
  return GK.q(`SELECT t.*, v.title, substr(v.vdatum, 1, 4) AS vjaar, k.first_name FROM tips t
               JOIN videos v ON v.id = t.video_id LEFT JOIN kings k ON k.id = t.king_id WHERE ${where}
               ORDER BY CASE t.soort WHEN 'film' THEN 0 WHEN 'serie' THEN 1 WHEN 'muziek' THEN 2
               WHEN 'tech' THEN 3 WHEN 'boek' THEN 4 ELSE 5 END, vjaar DESC, t.video_id, t.rang IS NULL, t.rang, t.pos`, ...args)
    .map((r) => ({ ...r, wie_zeker: GK.wie_zeker(r.wie, r.first_name, r.title) }));
};
GK.by_soort = function (rows) {
  const out = new Map();
  for (const r of rows) { if (!out.has(r.soort)) out.set(r.soort, []); out.get(r.soort).push(r); }
  return [...out.entries()].map(([k, v]) => [GK.SOORT_NL[k] || k, v]);
};
GK.eji_map = function () {
  const out = {};
  for (const r of GK.q("SELECT king_id, jaar, titel, url FROM king_eji ORDER BY jaar")) (out[r.king_id] = out[r.king_id] || []).push(r);
  return out;
};
GK.uitzonderingen = function () {
  const m = GK.cfg.KING_UITZONDERING || {}, out = {};
  for (const r of GK.q("SELECT id, first_name FROM kings")) if (r.first_name in m) out[r.id] = m[r.first_name];
  return out;
};

/* Transcripten: rowid → video (videos.r0/r1 in de meta-database), voor tellingen zonder extra requests. */
let _ranges = null;
GK.ranges = function () {
  if (!_ranges) {
    const rows = GK.q("SELECT id, r0, r1, vdatum, title FROM videos WHERE r0 IS NOT NULL ORDER BY r0");
    _ranges = { r0: Int32Array.from(rows.map((r) => r.r0)), rows };
  }
  return _ranges;
};
GK.videoVanRowid = function (rid) {
  const { r0, rows } = GK.ranges();
  let lo = 0, hi = r0.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (r0[m] <= rid) lo = m; else hi = m - 1; }
  return rows[lo];
};
/* Zoekterm zoals in app.py: gewone woorden elk tussen aanhalingstekens; met " OR/AND/NOT * ongewijzigd. */
GK.ftsTerm = (term) => (/["*]| OR | AND | NOT /.test(term) ? term : term.split(/\s+/).filter(Boolean).map((w) => '"' + w.replace(/"/g, "") + '"').join(" "));
GK.ftsRowids = async function (fts) {        // alle treffers (alleen de index): Int32Array, oplopend = oud → nieuw
  const r = await GK.txq("SELECT rowid r FROM chunks_fts WHERE chunks_fts MATCH " + GK.lit(fts));
  return Int32Array.from(r.map((x) => x.r));
};
/* Fragment met markeringen (char 2/3, zoals snippet()) rond de eerste treffer. */
GK.fragment = function (text, term, width = 220) {
  const words = term.replace(/["()*]|\b(OR|AND|NOT)\b/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return text.slice(0, width);
  const rx = new RegExp("(" + words.map(reEsc).join("|") + ")", "ig");
  const m = text.search(new RegExp(rx.source, "i"));
  const a = Math.max(0, m - Math.floor(width / 3));
  return (a > 0 ? "… " : "") + text.slice(a, a + width).replace(rx, "\x02$1\x03") + (a + width < text.length ? " …" : "");
};
