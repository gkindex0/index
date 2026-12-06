/* "/" — port van home() in web/app.py */
GK.weetje = () => GK.q("SELECT * FROM weetjes ORDER BY RANDOM() LIMIT 1")[0] || null;

GK.route("/", async () => {
  const { q, q1, vf, sf, is_news } = GK;
  const [v_sql, v_args] = vf(), [s_sql, s_args] = sf();
  const [gc, gc_args] = GK.game_counts();
  const s = {
    videos: q1(`SELECT COUNT(*) FROM videos v WHERE 1${v_sql}`, ...v_args),
    uren: (q1(`SELECT SUM(duration) FROM videos v WHERE 1${v_sql}`, ...v_args) || 0) / 3600,
    transcript: q1(`SELECT COUNT(*) FROM videos v WHERE n_words > 0${v_sql}`, ...v_args),
    transcript_uren: (q1(`SELECT SUM(duration) FROM videos v WHERE n_words > 0${v_sql}`, ...v_args) || 0) / 3600,
    woorden: q1(`SELECT SUM(n_words) FROM videos v WHERE 1${v_sql}`, ...v_args),
    games: q1(`SELECT COUNT(*) FROM (${gc})`, ...gc_args),
    games_igdb: q1("SELECT COUNT(*) FROM games WHERE verified=1"),
    site_video: q1(`SELECT COUNT(*) FROM site_items s WHERE NOT ${is_news()}${s_sql}`, ...s_args),
    site_nieuws: q1(`SELECT COUNT(*) FROM site_items s WHERE ${is_news()}${s_sql}`, ...s_args),
    verrijkt: q1("SELECT COUNT(*) FROM enrichments"),
    oordelen: q1(`SELECT COUNT(*) FROM verdicts r JOIN videos v ON v.id = r.video_id WHERE r.oordeel != 'onbekend'${v_sql}`, ...v_args),
  };
  s.pct = (100 * s.transcript) / Math.max(1, s.videos);
  const kanalen = q(`SELECT channel_url, COUNT(*) n, SUM(CASE WHEN n_words > 0 THEN 1 ELSE 0 END) t
                     FROM videos v WHERE ${GK.geen_dubbel()} GROUP BY channel_url ORDER BY n DESC`);
  const [sj_sql, sj_args] = sf("s", ["jaar"]);
  const jaren = q(`SELECT substr(s.date, 1, 4) jaar, COUNT(*) n, SUM(CASE WHEN s.king_ids != '[]' THEN 1 ELSE 0 END) k,
                          SUM(CASE WHEN ${is_news()} THEN 1 ELSE 0 END) nieuws,
                          SUM(CASE WHEN s.kind IN ('premium', 'peepshow') THEN 1 ELSE 0 END) premium,
                          SUM(CASE WHEN s.url IN (SELECT site_url FROM video_site) THEN 1 ELSE 0 END) yt
                   FROM site_items s WHERE s.date IS NOT NULL${sj_sql} GROUP BY jaar ORDER BY jaar`, ...sj_args);
  const jmax = Math.max(1, ...jaren.map((r) => r.n));
  const top_games = q(`SELECT g.id, g.name, g.cover_id, g.image_url, g.year, c.n, ${GK.THUMB_VID} thumb_vid FROM (${gc}) c JOIN games g ON g.id = c.game_id
                       ORDER BY c.n DESC, g.name LIMIT 18`, ...gc_args);
  const consoles = q(`SELECT p.id, p.name, p.maker, p.year, COUNT(*) n FROM platform_links l JOIN platforms p ON p.id = l.platform_id
                      LEFT JOIN videos v ON l.bron = 'video' AND v.id = l.ref LEFT JOIN site_items s ON l.bron = 'site' AND s.url = l.ref
                      WHERE (l.bron = 'video'${v_sql}) OR (l.bron = 'site' AND NOT ${is_news()}${s_sql})
                      GROUP BY p.id ORDER BY n DESC LIMIT 12`, ...v_args, ...s_args);
  const [sk_sql, sk_args] = sf("s", ["king"]);
  const site_kings = q(`SELECT k.id, k.first_name, COUNT(*) n FROM (
                          SELECT sk.king_id, sk.site_url FROM site_item_kings sk UNION SELECT t.king_id, t.site_url FROM site_item_kings_title t
                        ) x JOIN kings k ON k.id = x.king_id JOIN site_items s ON s.url = x.site_url
                        WHERE 1${sk_sql} GROUP BY k.id ORDER BY n DESC LIMIT 16`, ...sk_args);
  const alle = GK.count_formats();
  let formats = alle.slice(0, 14);
  const F = GK.F();
  if (F.fmt && !formats.some(([f]) => f === F.fmt)) formats = formats.concat(alle.filter(([f]) => f === F.fmt));
  const nieuw = GK.video_rows("v.n_words > 0", [], { limit: 8 });
  const vandaag = GK.today();
  const [dj_sql, dj_args] = sf("s", ["jaar"]);
  const deze_dag = q(`SELECT s.date, s.title, s.url, ${is_news()} nieuws, s.author auteur,
                             ${GK.site_vid()} vid
                      FROM site_items s WHERE substr(s.date, 5) = ? AND s.date < ?${dj_sql}
                      ORDER BY nieuws, s.date DESC LIMIT 14`, vandaag.slice(4), vandaag, ...dj_args);
  return { tpl: "home.html", ctx: { s, weetje: GK.weetje(), kanalen, jaren, jmax, top_games, site_kings, consoles, formats,
    n_formats: alle.length, nieuw, deze_dag, vandaag: { day: +vandaag.slice(8, 10), month: +vandaag.slice(5, 7) } } };
});
