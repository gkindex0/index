/* groep a: zie PORTEREN.md — /games, /game/:gid, /consoles, /console/:pid, /formats, /verras (port van web/app.py) */
"use strict";

/* video_rows voor een (lange) lijst id's, in stukken van 500 zoals in app.py */
GK._a_video_rows_ids = function (ids, limit) {
  let out = [];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    out = out.concat(GK.video_rows(`v.id IN (${GK.marks(part)})`, part, { limit }));
  }
  return out;
};

GK.route("/verras", async () => {
  const [v_sql, v_args] = GK.vf();
  const vid = GK.q1(`SELECT v.id FROM videos v WHERE v.n_words > 0${v_sql} ORDER BY random() LIMIT 1`, ...v_args)
           || GK.q1(`SELECT v.id FROM videos v WHERE 1${v_sql} ORDER BY random() LIMIT 1`, ...v_args);
  if (!vid) return { tpl: "empty.html", ctx: { title: "Niets gevonden", msg: "Geen video's binnen dit filter." } };
  return { tpl: "empty.html", ctx: { title: "Verras me", msg: "Willekeurige video kiezen…" },
           after: () => location.replace("#/video/" + encodeURIComponent(vid)) };
});

GK.route("/games", async (params, args) => {
  const zoek = (args.q || "").trim();
  const sort = args.sort || "videos";
  const alleen = args.igdb === "1";
  const order = { videos: "c.n DESC, g.name", naam: "g.name COLLATE NOCASE", jaar: "g.year DESC NULLS LAST, c.n DESC" }[sort] || "c.n DESC";
  const where = [], wargs = [];
  if (zoek) { where.push("g.name LIKE ?"); wargs.push(`%${zoek}%`); }
  if (alleen) where.push("g.verified = 1");
  const [sub, gc_args] = GK.game_counts();
  const rows = GK.q(`SELECT g.id, g.name, g.cover_id, g.image_url, g.year, g.verified, c.n, ${GK.THUMB_VID} thumb_vid
                     FROM (${sub}) c JOIN games g ON g.id = c.game_id
                     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ${order} LIMIT 600`, ...gc_args, ...wargs);
  const totaal = GK.q1(`SELECT COUNT(*) FROM (${sub})`, ...gc_args);
  return { tpl: "games.html", ctx: { rows, zoek, sort, alleen, totaal } };
});

GK.route("/game/:gid", async ({ gid }) => {
  const { q } = GK;
  if (!/^\d+$/.test(gid)) GK.abort404();
  gid = +gid;
  const gm = q(`SELECT g.*, ${GK.THUMB_VID} thumb_vid FROM games g WHERE g.id = ?`, gid)[0];
  if (!gm) GK.abort404();
  const by_vid = new Map();
  const rank = { hoofdonderwerp: 0, besproken: 1, genoemd: 2 }, rk = (r) => (r in rank ? rank[r] : 3);
  for (const l of q("SELECT video_id, rol, bron, n FROM video_games WHERE game_id = ?", gid)) {
    if (!by_vid.has(l.video_id)) by_vid.set(l.video_id, { rol: l.rol, n: null });
    const d = by_vid.get(l.video_id);
    if (rk(l.rol) < rk(d.rol)) d.rol = l.rol;
    if (l.bron === "transcript") d.n = l.n;
  }
  const vids = GK._a_video_rows_ids([...by_vid.keys()], 1000).map((v) => ({ ...v, ...by_vid.get(v.id) }));
  const groepen = {};
  for (const r of ["hoofdonderwerp", "besproken", "genoemd"])
    groepen[r] = vids.filter((v) => v.rol === r).sort((a, b) => ((b.upload_date || "") > (a.upload_date || "") ? 1 : (b.upload_date || "") < (a.upload_date || "") ? -1 : 0));
  const kings = new Map();              // "id|naam" → [id, naam, n]
  for (const v of vids) for (const k of v.kings) {
    const key = k.id + "|" + k.first_name;
    if (!kings.has(key)) kings.set(key, [k.id, k.first_name, 0]);
    kings.get(key)[2]++;
  }
  const [s_sql, s_args] = GK.sf();
  for (const r of q(`SELECT k.id, k.first_name, COUNT(DISTINCT sg.site_url) n FROM site_games sg
                     JOIN site_items s ON s.url = sg.site_url
                     JOIN site_item_kings sk ON sk.site_url = sg.site_url JOIN kings k ON k.id = sk.king_id
                     WHERE sg.game_id = ?${s_sql} GROUP BY k.id`, gid, ...s_args)) {
    const key = r.id + "|" + r.first_name;
    if (!kings.has(key)) kings.set(key, [r.id, r.first_name, 0]);
    const e = kings.get(key); e[2] = Math.max(e[2], r.n);
  }
  const alle_site = q(`SELECT s.title, s.date, s.url, sg.rol, ${GK.is_news()} nieuws, s.author auteur,
                              (SELECT GROUP_CONCAT(fn, ', ') FROM (SELECT k.first_name fn FROM site_item_kings sk
                               JOIN kings k ON k.id = sk.king_id WHERE sk.site_url = s.url ORDER BY sk.king_id)) kings
                       FROM site_games sg JOIN site_items s ON s.url = sg.site_url
                       WHERE sg.game_id = ? AND s.url NOT IN (SELECT site_url FROM video_site)${s_sql}
                       ORDER BY s.date DESC LIMIT 300`, gid, ...s_args);
  const in_lijsten = q(`SELECT l.wie, l.king_id, l.jaar, l.soort, l.onderwerp, l.video_id, i.rang, i.start_s, i.citaat,
                               i.zekerheid, i.gehoord, v.title, k.first_name,
                               (SELECT COUNT(*) FROM toplist_items x WHERE x.list_id = l.id AND x.rang IS NOT NULL) lengte
                        FROM toplist_items i JOIN toplists l ON l.id = i.list_id JOIN videos v ON v.id = l.video_id
                        LEFT JOIN kings k ON k.id = l.king_id WHERE i.game_id = ?
                        ORDER BY l.soort != 'jaar', i.rang IS NULL, i.rang, l.jaar DESC`, gid)
    .map((r) => ({ ...r, wie_zeker: GK.wie_zeker(r.wie, r.first_name, r.title) }));
  const oordelen = q(`SELECT r.*, v.vdatum AS datum, v.title FROM verdicts r JOIN videos v ON v.id = r.video_id
                      WHERE r.game_id = ? ORDER BY datum`, gid);
  return { tpl: "game.html", ctx: {
    g: gm, groepen, kings: [...kings.values()].sort((a, b) => b[2] - a[2]),
    site: alle_site.filter((x) => !x.nieuws), nieuws: alle_site.filter((x) => x.nieuws),
    in_lijsten, oordelen, kleur: GK.OORDEEL_KLEUR } };
});

GK.route("/consoles", async () => {
  const [v_sql, v_args] = GK.vf(), [s_sql, s_args] = GK.sf(), news = GK.is_news();
  const rows = GK.q(`SELECT p.id, p.name, p.maker, p.year,
                            SUM(CASE WHEN l.bron = 'video' OR NOT ${news} THEN 1 ELSE 0 END) n,
                            SUM(CASE WHEN l.bron = 'site' AND ${news} THEN 1 ELSE 0 END) nieuws,
                            SUM(CASE WHEN l.rol = 'hoofdonderwerp' THEN 1 ELSE 0 END) hoofd
                     FROM platforms p JOIN platform_links l ON l.platform_id = p.id
                     LEFT JOIN site_items s ON l.bron = 'site' AND s.url = l.ref
                     LEFT JOIN videos v ON l.bron = 'video' AND v.id = l.ref
                     WHERE (l.bron = 'video'${v_sql}) OR (l.bron = 'site'${s_sql})
                     GROUP BY p.id ORDER BY n DESC`, ...v_args, ...s_args);
  const [sj_sql, sj_args] = GK.sf("s", ["jaar"]);
  const per_jaar = GK.q(`SELECT l.platform_id id, substr(s.date, 1, 4) jaar, COUNT(*) n FROM platform_links l
                         JOIN site_items s ON l.bron = 'site' AND s.url = l.ref
                         WHERE s.date IS NOT NULL AND NOT ${news}${sj_sql} GROUP BY 1, 2`, ...sj_args);
  const jaren = [...new Set(per_jaar.map((r) => r.jaar))].sort();
  const pj = {};
  for (const r of per_jaar) (pj[r.id] = pj[r.id] || {})[r.jaar] = r.n;
  return { tpl: "consoles.html", ctx: { rows, jaren, pj } };
});

GK.route("/console/:pid", async ({ pid }) => {
  const { q } = GK;
  if (!/^\d+$/.test(pid)) GK.abort404();
  pid = +pid;
  const p = q("SELECT * FROM platforms WHERE id = ?", pid)[0];
  if (!p) GK.abort404();
  const rol = new Map(q("SELECT ref, rol FROM platform_links WHERE platform_id = ? AND bron = 'video'", pid).map((r) => [r.ref, r.rol]));
  const vids = GK._a_video_rows_ids([...rol.keys()], 2000);
  const hoofd = vids.filter((v) => rol.get(v.id) === "hoofdonderwerp");
  const overig = vids.filter((v) => rol.get(v.id) !== "hoofdonderwerp");
  const [s_sql, s_args] = GK.sf();
  const site = q(`SELECT s.title, s.date, s.url, l.rol, ${GK.is_news()} nieuws, s.author auteur
                  FROM platform_links l JOIN site_items s ON s.url = l.ref
                  WHERE l.platform_id = ? AND l.bron = 'site'${s_sql} ORDER BY s.date DESC LIMIT 200`, pid, ...s_args);
  const [sj_sql, sj_args] = GK.sf("s", ["jaar"]);
  const per_jaar = q(`SELECT substr(s.date, 1, 4) jaar, COUNT(*) n FROM platform_links l JOIN site_items s ON s.url = l.ref
                      WHERE l.platform_id = ? AND l.bron = 'site' AND s.date IS NOT NULL AND NOT ${GK.is_news()}${sj_sql}
                      GROUP BY jaar ORDER BY jaar`, pid, ...sj_args);
  const jmax = Math.max(1, ...per_jaar.map((r) => r.n));
  return { tpl: "console.html", ctx: { p, hoofd, overig, site, per_jaar, jmax } };
});

GK.route("/formats", async (params, args) => {
  const [v_sql, v_args] = GK.vf("v", ["fmt", "jaar"]), [s_sql, s_args] = GK.sf("s", ["fmt", "jaar"]);
  const per = new Map();                 // fmt → {jaar: n}; jaar null → sleutel "null" (zoals None in Python)
  const add = (f, j) => { if (!f) return; if (!per.has(f)) per.set(f, {}); const d = per.get(f); d[j] = (d[j] || 0) + 1; };
  for (const r of GK.q(`SELECT v.fmt f, substr(v.vdatum, 1, 4) j FROM videos v WHERE 1${v_sql}`, ...v_args)) add(r.f, r.j);
  for (const r of GK.q(`SELECT s.fmt f, substr(s.date, 1, 4) j FROM site_items s
                        WHERE s.url NOT IN (SELECT site_url FROM video_site) AND NOT ${GK.is_news()}${s_sql}`, ...s_args)) add(r.f, r.j);
  const isJaar = (j) => j && j !== "null";
  const jaren = [...new Set([...per.values()].flatMap((d) => Object.keys(d).filter(isJaar)))].sort();
  const eerste = {};
  for (const r of GK.q(`SELECT v.fmt f, v.id FROM videos v WHERE v.fmt IS NOT NULL AND v.vdatum IS NOT NULL
                        AND ${GK.geen_dubbel()} ORDER BY v.vdatum DESC, v.id DESC`)) eerste[r.f] = r.id;   // laatste toewijzing = oudste
  const rows = [...per.entries()].map(([f, d]) => {
    const known = Object.keys(d).filter(isJaar).sort();
    return { naam: f, n: Object.values(d).reduce((a, b) => a + b, 0), per: d, van: known[0] || null,
             tot: known.length ? known[known.length - 1] : null, zonder_jaar: d.null || 0, eerste: eerste[f] || null };
  });
  const sort = args.sort || "n";
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  rows.sort({ naam: (a, b) => cmp(a.naam.toLowerCase(), b.naam.toLowerCase()),
              van: (a, b) => cmp(a.van || "9999", b.van || "9999") || b.n - a.n }[sort] || ((a, b) => b.n - a.n));
  return { tpl: "formats.html", ctx: { rows, jaren, sort } };
});

/* "/videos" — alle video's binnen het filter (totalen op / en /formats linken hierheen); zie videos_page() in app.py */
GK.route("/videos", async (params, args) => {
  const bron = ["alles", "yt", "transcript", "site"].includes(args.bron) ? args.bron : "alles";
  const sort = args.sort === "oud" ? "oud" : "nieuw";
  const page = Math.max(1, parseInt(args.p || "1", 10) || 1);
  const [v_sql, v_args] = GK.vf(), [s_sql, s_args] = GK.sf();
  const delen = [], a = [];
  if (bron !== "site") {
    delen.push(`SELECT 'v' soort, v.id ref, v.vdatum d FROM videos v WHERE 1${bron === "transcript" ? " AND v.n_words > 0" : ""}${v_sql}`);
    a.push(...v_args);
  }
  if (bron === "alles" || bron === "site") {
    const los = bron === "alles" ? " AND s.url NOT IN (SELECT site_url FROM video_site)" : "";
    delen.push(`SELECT 's' soort, s.url ref, s.date d FROM site_items s WHERE NOT ${GK.is_news()}${los}${s_sql}`);
    a.push(...s_args);
  }
  const sub = delen.join(" UNION ALL ");
  const n = GK.q1(`SELECT COUNT(*) FROM (${sub})`, ...a);
  const refs = GK.q(`SELECT soort, ref FROM (${sub}) ORDER BY d IS NULL, d ${sort === "oud" ? "ASC" : "DESC"}, ref LIMIT ? OFFSET ?`,
    ...a, GK.PER_PAGE, (page - 1) * GK.PER_PAGE);
  const vids = refs.filter((r) => r.soort === "v").map((r) => r.ref), urls = refs.filter((r) => r.soort === "s").map((r) => r.ref);
  const rij = new Map();
  for (const v of GK.video_rows(`v.id IN (${GK.marks(vids)})`, vids, { filtered: false })) rij.set("v" + v.id, v);
  for (const r of GK.q(`SELECT s.title, s.date, s.url, 0 nieuws, s.author auteur, ${GK.site_vid()} vid,
                               (SELECT GROUP_CONCAT(fn, ', ') FROM (SELECT k.first_name fn FROM site_item_kings sk
                                JOIN kings k ON k.id = sk.king_id WHERE sk.site_url = s.url ORDER BY sk.king_id)) kings
                        FROM site_items s WHERE s.url IN (${GK.marks(urls)})`, ...urls)) rij.set("s" + r.url, r);
  const groepen = [];                  // opeenvolgende rijen van dezelfde soort bij elkaar
  for (const r of refs) {
    if (!groepen.length || groepen[groepen.length - 1].soort !== r.soort) groepen.push({ soort: r.soort, rijen: [] });
    groepen[groepen.length - 1].rijen.push(rij.get(r.soort + r.ref));
  }
  return { tpl: "videos.html", ctx: { groepen, n, bron, sort, page, per_page: GK.PER_PAGE, los: bron === "alles" && urls.length > 0 } };
});
