/* "/zoek" — port van zoek() in web/app.py. Transcripttreffers via de zoekindex in de transcriptdatabase;
   tellingen per jaar in de browser (rowid → video); fragmenten alleen voor de getoonde treffers (n, standaard 50).
   "Meest relevant" (bm25) is statisch te traag: valt terug op nieuwste eerst. Nieuws alleen in koppen (geen teksten). */
GK.route("/zoek", async (_, args) => {
  const { q, vf, sf, is_news } = GK;
  const term = (args.q || "").trim(), sort = args.sort || "nieuw", n = Math.min(500, Math.max(50, +args.n || 50));
  let rows = [], fout = null, n_hits = 0, ids = null;
  const [v_sql, v_args] = vf();
  const fts = term ? GK.ftsTerm(term) : "";
  if (term) {
    try { ids = await GK.ftsRowids(fts); } catch (e) { fout = `Deze zoekopdracht begrijpt de zoekmachine niet (${e.message}). Probeer gewone woorden.`; }
  }
  const mag = new Set(q(`SELECT v.id FROM videos v WHERE v.r0 IS NOT NULL${v_sql}`, ...v_args).map((r) => r.id));
  if (ids) {
    const hits = [];
    for (let i = 0; i < ids.length; i++) { const v = GK.videoVanRowid(ids[i]); if (mag.has(v.id)) hits.push(ids[i]); }
    n_hits = hits.length;
    if (sort !== "oud") hits.reverse();
    const top = hits.slice(0, n);
    if (top.length) {
      const tx = await GK.txq(`SELECT id, video_id, start_ms, text FROM chunks WHERE id IN (${top.join(",")})`);
      const byId = {}; for (const r of tx) byId[r.id] = r;
      rows = top.filter((id) => byId[id]).map((id) => { const r = byId[id], v = GK.videoVanRowid(id);
        return { id: r.video_id, title: v.title, upload_date: v.vdatum, start_ms: r.start_ms, frag: GK.fragment(r.text, term) }; });
    }
  }
  const nospace = "%" + term.toLowerCase().replace(/ /g, "") + "%";
  const TITLE = "(v.title LIKE ? OR replace(lower(v.title), ' ', '') LIKE ?)", STITLE = "(s.title LIKE ? OR replace(lower(s.title), ' ', '') LIKE ?)";
  const titels = term ? q(`SELECT v.id, v.title, v.vdatum AS upload_date FROM videos v WHERE ${TITLE}${v_sql} ORDER BY upload_date DESC LIMIT 30`,
                          `%${term}%`, nospace, ...v_args) : [];
  const [s_sql, s_args] = sf();
  const site = term ? q(`SELECT s.title, s.date, s.url FROM site_items s WHERE ${STITLE} AND NOT ${is_news()}
                         AND s.url NOT IN (SELECT site_url FROM video_site)${s_sql} ORDER BY s.date DESC LIMIT 30`, `%${term}%`, nospace, ...s_args) : [];
  const nieuws = term ? q(`SELECT s.title, s.date, s.url, s.subtitle, s.author auteur, NULL frag FROM site_items s
                           WHERE (${STITLE} OR s.subtitle LIKE ?) AND ${is_news()}${s_sql} ORDER BY s.date DESC LIMIT 40`,
                          `%${term}%`, nospace, `%${term}%`, ...s_args) : [];
  let jaren = [], jmax = 1;
  if (term) {
    const [vj_sql, vj_args] = vf("v", ["jaar"]);
    const magJ = new Set(q(`SELECT v.id FROM videos v WHERE 1${vj_sql}`, ...vj_args).map((r) => r.id));
    const per = {}, vids = new Map();
    if (ids) for (let i = 0; i < ids.length; i++) { const v = GK.videoVanRowid(ids[i]); if (magJ.has(v.id)) vids.set(v.id, v.vdatum); }
    for (const r of q(`SELECT v.id, v.vdatum FROM videos v WHERE ${TITLE}${vj_sql}`, `%${term}%`, nospace, ...vj_args)) vids.set(r.id, r.vdatum);
    for (const d of vids.values()) if (d) { const j = d.slice(0, 4); (per[j] = per[j] || { v: 0, n: 0 }).v++; }
    const [sj_sql, sj_args] = sf("s", ["jaar"]);
    for (const r of q(`SELECT substr(s.date, 1, 4) jaar, SUM(CASE WHEN ${is_news()} THEN 0 ELSE 1 END) v, SUM(CASE WHEN ${is_news()} THEN 1 ELSE 0 END) n
                       FROM site_items s WHERE (${STITLE} OR (${is_news()} AND s.subtitle LIKE ?))
                       AND s.url NOT IN (SELECT site_url FROM video_site) AND s.date IS NOT NULL${sj_sql} GROUP BY jaar`,
                      `%${term}%`, nospace, `%${term}%`, ...sj_args)) {
      const d = (per[r.jaar] = per[r.jaar] || { v: 0, n: 0 }); d.v += r.v || 0; d.n += r.n || 0;
    }
    jaren = Object.keys(per).sort().map((j) => ({ jaar: j, ...per[j] }));
    jmax = Math.max(1, ...jaren.map((d) => d.v + d.n));
  }
  const gms = term ? q("SELECT id, name, year FROM games WHERE name LIKE ? LIMIT 12", `%${term}%`) : [];
  const meer = n_hits > rows.length ? `/zoek?q=${encodeURIComponent(term)}&sort=${sort}&n=${n + 100}` : null;
  return { tpl: "zoek.html", ctx: { term, sort, rows, fout, titels, site, nieuws: nieuws.slice(0, 60), gms, jaren, jmax,
    term_fmt: term ? GK.guess_format(term) : null, n_hits, meer, statisch_relevant: sort === "relevant" } };
});
