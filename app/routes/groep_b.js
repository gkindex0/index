/* groep b: /kings, /king/:kid, /stagiairs — port van kings(), king() en stagiairs() in web/app.py (zie PORTEREN.md). */
"use strict";

/* "YYYY-MM" van vandaag (Python: dt.date.today().strftime("%Y-%m")). */
GK._b_nu = () => GK.today().slice(0, 7);
GK._b_pad = (y, m) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;

/* "/kings" */
GK.route("/kings", async () => {
  const { q } = GK;
  const [s_sql, s_args] = GK.sf("s", ["king"]);
  let rows = q(`SELECT k.id, k.first_name,
                  (SELECT COUNT(*) FROM site_item_kings_title t JOIN site_items s ON s.url = t.site_url WHERE t.king_id = k.id${s_sql}) titel,
                  (SELECT COUNT(*) FROM site_item_kings sk JOIN site_items s ON s.url = sk.site_url WHERE sk.king_id = k.id${s_sql}) site
                FROM kings k ORDER BY site + titel DESC`, ...s_args, ...s_args);
  const now = GK._b_nu();
  const km = GK.king_months(), kt = GK.king_months(null, true);
  const quarters = GK.months_range(GK.TAG_START, now).filter((m) => +m.slice(5, 7) % 3 === 1);
  const tl = {};
  for (const r of rows) {
    const months = km[r.id] || {}, tmonths = kt[r.id] || {};
    const cells = quarters.map((qs) => {
      const y = +qs.slice(0, 4), mo = +qs.slice(5, 7);
      let n = 0, nt = 0;
      for (let i = 0; i < 3; i++) { const k = GK._b_pad(y, mo + i); n += months[k] || 0; nt += tmonths[k] || 0; }
      return [qs, n, nt];
    });
    const all = {};
    for (const m of new Set([...Object.keys(months), ...Object.keys(tmonths)])) all[m] = (months[m] || 0) + (tmonths[m] || 0);
    const per = GK.periods(all);
    tl[r.id] = { cells, laatst: per.length ? per[per.length - 1].tot : null, sinds: per.length ? per[0].van : null };
  }
  const F = GK.F();
  rows = rows.filter((r) => r.site || r.titel || !("jaar" in F));
  const eji = GK.eji_map(), uitz = GK.uitzonderingen();
  const isK = (r) => r.id in eji || r.id in uitz;
  if (Object.keys(eji).length) rows = [...rows.filter(isK), ...rows.filter((r) => !isK(r))];
  const n_kings = rows.filter(isK).length;
  return { tpl: "kings.html", ctx: { rows, tl, quarters, jaren: GK.year_spans(quarters), now, eji, uitz, n_kings } };
});

/* "/king/:kid" */
GK.route("/king/:kid", async ({ kid }, args) => {
  const { q, q1 } = GK;
  if (!/^\d+$/.test(kid)) GK.abort404();
  kid = +kid;
  const k = q("SELECT * FROM kings WHERE id = ?", kid)[0];
  if (!k) GK.abort404();
  const [s_sql, s_args] = GK.sf("s", ["king"]);
  const collega = q(`SELECT k2.id, k2.first_name, COUNT(*) n FROM site_item_kings a JOIN site_item_kings b ON a.site_url = b.site_url
                     JOIN kings k2 ON k2.id = b.king_id JOIN site_items s ON s.url = a.site_url
                     WHERE a.king_id = ? AND b.king_id != ?${s_sql} GROUP BY k2.id ORDER BY n DESC LIMIT 10`, kid, kid, ...s_args);
  const kurls = "(SELECT site_url FROM site_item_kings WHERE king_id = ? UNION SELECT site_url FROM site_item_kings_title WHERE king_id = ?)";
  const kargs = [kid, kid];
  const formats = GK.count_formats({ v_where: ` AND v.id IN ${GK.king_vids()}`, v_args: GK.king_args(kid),
                                     s_where: ` AND s.url IN ${kurls}`, s_args: kargs, skip: ["fmt", "king"] }).slice(0, 10);
  const p = parseInt(args.p, 10);
  const page = Math.max(1, Number.isFinite(p) ? p : 1);
  const [vf_sql, vf_args] = GK.vf("v", ["king"]);
  const n_yt = q1(`SELECT COUNT(*) FROM videos v WHERE v.id IN ${GK.king_vids()}${vf_sql}`, ...GK.king_args(kid), ...vf_args);
  // eigen king-filter niet dubbel toepassen (Python: g.F zonder "king")
  const vids = GK.video_rows(`v.id IN ${GK.king_vids()}${vf_sql}`, [...GK.king_args(kid), ...vf_args],
                             { offset: (page - 1) * GK.PER_PAGE, filtered: false });
  const site_recent = vids.length ? [] : q(`SELECT s.title, s.date, s.url FROM site_items s WHERE s.url IN ${kurls}${s_sql}
                                            ORDER BY s.date DESC LIMIT 25`, ...kargs, ...s_args);
  const tags = GK.king_months(kid)[kid] || {};
  const tmon = GK.king_months(kid, true)[kid] || {};
  const months = {};
  for (const m of new Set([...Object.keys(tags), ...Object.keys(tmon)])) months[m] = (tags[m] || 0) + (tmon[m] || 0);
  const per = GK.periods(months);
  for (let i = 0; i + 1 < per.length; i++) per[i].pauze_na = GK.months_range(per[i].tot, per[i + 1].van).length - 2;
  const strook = GK.months_range(GK.TAG_START, GK._b_nu()).map((m) => [m, tags[m] || 0, tmon[m] || 0]);
  // jaren aflopend: een Map houdt de volgorde (object-sleutels als "2024" zou JS oplopend sorteren)
  const gpj = new Map();
  for (const r of q(`SELECT substr(s.date, 1, 4) jaar, g.id, g.name, MIN(s.date) d, GROUP_CONCAT(DISTINCT sg.bron) bronnen
                     FROM site_items s JOIN site_games sg ON sg.site_url = s.url JOIN games g ON g.id = sg.game_id
                     WHERE s.url IN ${kurls} AND sg.rol = 'hoofdonderwerp' AND s.date IS NOT NULL${s_sql}
                     GROUP BY jaar, g.id ORDER BY jaar DESC, d DESC`, ...kargs, ...s_args)) {
    const soort = (r.bronnen || "").replace(/titel-/g, "").split(",")[0];
    if (!gpj.has(r.jaar)) gpj.set(r.jaar, []);
    gpj.get(r.jaar).push({ ...r, soort });
  }
  let auteur = null;
  const namen = GK.king_authors(k.first_name);
  if (namen.length) {
    const m = GK.marks(namen);
    const rij = q(`SELECT COUNT(*) n, SUM(${GK.is_news()}) nieuws, MIN(s.date) van, MAX(s.date) tot FROM site_items s
                   WHERE s.author IN (${m})${s_sql}`, ...namen, ...s_args)[0];
    const laatste = q(`SELECT s.title, s.date, s.url, ${GK.is_news()} nieuws, s.author auteur FROM site_items s
                       WHERE s.author IN (${m})${s_sql} ORDER BY s.date DESC LIMIT 10`, ...namen, ...s_args);
    auteur = { namen, ...rij, laatste };
  }
  const lijsten = GK.toplists("l.king_id = ?", [kid], "l.soort != 'jaar', COALESCE(l.jaar, 0) DESC, v.upload_date DESC");
  const k_tips = GK.by_soort(GK.tips("t.king_id = ?", [kid]));
  const k_oordelen = q(`SELECT r.oordeel, COUNT(*) n FROM verdicts r, json_each(r.king_ids) j WHERE j.value = ?
                        AND r.oordeel != 'onbekend' GROUP BY 1 ORDER BY 2 DESC`, kid);
  const js = q1("SELECT json FROM profiles WHERE king_id = ?", kid);
  const profiel = js ? JSON.parse(js) : null;
  const k_eji = (GK.eji_map()[kid] || []).map((e) => ({ ...e, vid: q1("SELECT video_id FROM video_site WHERE site_url = ?", e.url) }));
  const hide = GK.cfg.HIDE_ALIASES || [];
  const aliases = hide.includes(k.first_name) ? [] : ((GK.cfg.KING_ALIASES || {})[k.first_name] || []);
  return { tpl: "king.html", ctx: { k_eji, k_uitz: GK.uitzonderingen()[kid] || null, k, auteur, k_tips, profiel, k_oordelen,
    kleur: GK.OORDEEL_KLEUR, periodes: per, strook, strook_jaren: GK.year_spans(strook.map((s) => s[0])),
    gpj: gpj.size ? gpj : null, lijsten, collega, formats, vids, n_yt, page, per_page: GK.PER_PAGE, site_recent, aliases } };
});

/* "/stagiairs" — "genoemd per jaar" via de transcript-zoekindex (rowid → video zonder extra requests). */
GK.route("/stagiairs", async () => {
  const { q } = GK;
  const vids = GK.video_rows(GK.STAGE("v.title"), [], { limit: 200, filtered: false }).map((v) => ({ ...v, vacature: false }));
  const site_all = q(`SELECT s.title, s.date, s.url, (SELECT vs.video_id FROM video_site vs WHERE vs.site_url = s.url) vid
                      FROM site_items s WHERE ${GK.STAGE("s.title")}
                      AND s.url NOT IN (SELECT site_url FROM video_site) ORDER BY s.date DESC`);
  const vacatures = site_all.filter((r) => r.title.toLowerCase().includes("zoekt"));
  const site = site_all.filter((r) => !vacatures.includes(r));
  const rids = await GK.ftsRowids("stagiair OR stagiaire OR stagiairs OR stagiaires");
  const perJaar = new Map();               // jaar -> Set(video_id)
  for (const rid of rids) {
    const v = GK.videoVanRowid(rid);
    if (!v) continue;
    const j = v.vdatum ? v.vdatum.slice(0, 4) : null;
    if (!perJaar.has(j)) perJaar.set(j, new Set());
    perJaar.get(j).add(v.id);
  }
  const genoemd = [...perJaar.entries()].map(([jaar, s]) => ({ jaar, n: s.size }))
    .sort((a, b) => (a.jaar === b.jaar ? 0 : a.jaar === null ? -1 : b.jaar === null ? 1 : a.jaar < b.jaar ? -1 : 1));
  const gmax = Math.max(...genoemd.map((r) => r.n), 1);
  const bekend = [];
  for (const [naam, rx, van, tot, kid, uitleg] of GK.cfg.STAGIAIRS || []) {
    let items = q(`SELECT s.title, s.date, s.url, (SELECT vs.video_id FROM video_site vs WHERE vs.site_url = s.url) vid FROM site_items s
                   WHERE s.date >= ? AND s.date < ? AND s.title REGEXP ? ORDER BY s.date`, van, tot, rx);
    if (naam === "Veras") items = items.concat(q(`SELECT s.title, s.date, s.url, (SELECT vs.video_id FROM video_site vs
                   WHERE vs.site_url = s.url) vid FROM site_items s WHERE s.title LIKE '%Veras Fawaz%' ORDER BY s.date`));
    bekend.push({ naam, kid, uitleg, links: items, van: items.length ? items[0].date.slice(0, 4) : van.slice(0, 4),
                  tot: items.length ? items[items.length - 1].date.slice(0, 4) : tot.slice(0, 4) });
  }
  return { tpl: "stagiairs.html", ctx: { vids, site, vacatures, genoemd, gmax, bekend } };
});
