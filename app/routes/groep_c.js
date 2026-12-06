/* groep c: zie PORTEREN.md — /reviews, /toplijsten, /tips, /weetjes, /ontdek, /brieven (port van web/app.py) */
"use strict";
(() => {
  const { q, q1 } = GK;
  const int = (x, d) => { const n = parseInt(x, 10); return Number.isFinite(n) ? n : d; };

  GK.route("/ontdek", async () => {
    const n = (tbl, where = "1") => q1(`SELECT COUNT(*) FROM ${tbl} WHERE ${where}`);
    const tegels = [
      ["/reviews", "Reviews", "het eindoordeel van elke review: kopen, budgetbak of slopen", n("verdicts", "oordeel != 'onbekend'")],
      ["/toplijsten", "Toplijsten", "de eindejaarslijstjes van de kings", n("toplists")],
      ["/tips", "Tips", "films, series, muziek en tech die de kings aanraden", n("tips")],
      ["/geschiedenis", "Geschiedenis", "25 jaar Gamekings op een tijdlijn", n("history")],
      ["/reizen", "Reizen", "beurzen, studiobezoeken en roadtrips", n("trips")],
      ["/gasten", "Gasten", "wie er langskwam: ontwikkelaars, BN'ers, youtubers", n("guests")],
      ["/brieven", "Brievenmaandag", "wie de meeste brieven stuurde en waar ze over gingen", n("letters")],
      ["/woordenboek", "Woordenboek", "stopwoorden, vaste uitspraken en running gags, nageteld", n("woorden")],
      ["/weetjes", "Wist je dat?", "weetjes uit het archief", n("weetjes")],
      ["/stagiairs", "Stagiairs", "de vaste onbekenden van de redactie", null],
      ["/auteurs", "Auteurs", "wie de berichten op gamekings.tv schreef", null],
      ["/ontbreekt", "Wat ontbreekt er?", "welke stukken archief (nog) leeg zijn", null],
    ];
    return { tpl: "ontdek.html", ctx: { tegels } };
  });

  GK.route("/reviews", async (params, args) => {
    const K = GK.OORDEEL_KLEUR;
    const oordeel = args.oordeel || "";
    const page = Math.max(1, int(args.p, 1));
    const [where, wargs] = oordeel in K || oordeel === "onbekend" ? ["r.oordeel = ?", [oordeel]] : ["1", []];
    const rows = GK.verdict_rows(where, wargs, 100, (page - 1) * 100);
    const [v_sql, v_args] = GK.vf();
    const tellers = q(`SELECT r.oordeel, COUNT(*) n FROM verdicts r JOIN videos v ON v.id = r.video_id WHERE 1${v_sql} GROUP BY 1 ORDER BY 2 DESC`, ...v_args);
    const pj = new Map();
    for (const r of q(`SELECT substr(v.vdatum, 1, 4) j, r.oordeel o, COUNT(*) n FROM verdicts r JOIN videos v ON v.id = r.video_id
                       WHERE r.oordeel != 'onbekend'${v_sql} GROUP BY 1, 2`, ...v_args)) {
      if (!pj.has(r.j)) pj.set(r.j, {});
      const d = pj.get(r.j), k = K[r.o] || "mid";
      d[k] = (d[k] || 0) + r.n;
    }
    // sorted(per_jaar.items()): oplopend op jaar
    const per_jaar = [...pj.entries()].sort(([a], [b]) => (a === b ? 0 : a == null ? -1 : b == null ? 1 : a < b ? -1 : 1));
    const streng = q(`SELECT k.id, k.first_name name, COUNT(*) n,
                             SUM(r.oordeel IN ('kopen', 'positief')) good, SUM(r.oordeel IN ('slopen', 'negatief')) bad
                      FROM verdicts r, json_each(r.king_ids) j JOIN kings k ON k.id = j.value
                      WHERE r.oordeel != 'onbekend' GROUP BY k.id HAVING COUNT(*) >= 15 ORDER BY 5 * 1.0 / 3 DESC`)
      .map((r) => ({ ...r, mid: r.n - r.good - r.bad }))
      .sort((a, b) => b.bad / b.n - a.bad / a.n);
    return { tpl: "reviews.html", ctx: { rows, tellers, per_jaar, streng, oordeel, page, kleur: K } };
  });

  // brief_themas(): waar de brieven over gaan (zelfde berekening als in web/app.py)
  const MIN_BRIEVEN_JAAR = 10;
  // vjaar(): jaar voor overzichten per jaar; NULL bij een Vault-herupload zonder koppeling (alleen de herupload-datum bekend)
  const JR = "(CASE WHEN v.dzeker THEN substr(v.vdatum, 1, 4) END)";
  const rond1 = (x) => Math.round(x * 10) / 10;
  GK.brief_themas = () => {
    if (!q1("SELECT COUNT(*) FROM letters WHERE thema IS NOT NULL")) return null;
    const basis = "FROM letters l JOIN videos v ON v.id = l.video_id WHERE l.thema IS NOT NULL";
    const per_jaar = {};
    for (const r of q(`SELECT ${JR} j, COUNT(*) n ${basis} GROUP BY 1`)) if (r.j) per_jaar[r.j] = r.n;
    const jaren = Object.keys(per_jaar).filter((j) => per_jaar[j] >= MIN_BRIEVEN_JAAR).sort();
    const totaal = q1(`SELECT COUNT(*) ${basis}`);
    const reeks = (telling) => jaren.map((j) => [j, telling[j] || 0, rond1(100 * (telling[j] || 0) / per_jaar[j])]);
    const pmax = (r) => Math.max(0, ...r.map((x) => x[2])) || 1;
    const som = (o) => Object.values(o || {}).reduce((a, x) => a + x, 0);

    const tj = {};
    for (const r of q(`SELECT ${JR} j, l.thema t, COUNT(*) n ${basis} GROUP BY 1, 2`)) (tj[r.t] = tj[r.t] || {})[r.j] = r.n;
    const themas = (GK.cfg.BRIEF_THEMAS || []).map(([key, label, uitleg]) => {
      const n = som(tj[key]), r = reeks(tj[key] || {});
      return { key, label, uitleg, n, pct: totaal ? rond1(100 * n / totaal) : 0, per_jaar: r, pmax: pmax(r) };
    });
    themas.sort((a, b) => ((a.key === "overig") - (b.key === "overig")) || (b.n - a.n));

    const pj = {};
    for (const r of q(`SELECT ${JR} j, e.value p, COUNT(*) n FROM letters l JOIN videos v ON v.id = l.video_id,
                       json_each(l.platforms) e WHERE l.thema IS NOT NULL GROUP BY 1, 2`)) (pj[r.p] = pj[r.p] || {})[r.j] = r.n;
    const platforms = (GK.cfg.BRIEF_PLATFORMS || []).filter((p) => som(pj[p])).map((p) => {
      const n = som(pj[p]), r = reeks(pj[p]);
      return { naam: p, n, pct: rond1(100 * n / totaal), per_jaar: r, pmax: pmax(r) };
    }).sort((a, b) => b.n - a.n);

    const games = new Map(), per_j = {};
    const opNaam = (a, b) => (b.n - a.n) || ((a.naam || "") < (b.naam || "") ? -1 : (a.naam || "") > (b.naam || "") ? 1 : 0);
    for (const r of q(`SELECT COALESCE(g.name, json_extract(e.value, '$.naam')) naam, json_extract(e.value, '$.id') gid,
                              ${JR} j, COUNT(*) n
                       FROM letters l JOIN videos v ON v.id = l.video_id, json_each(l.games) e
                       LEFT JOIN games g ON g.id = json_extract(e.value, '$.id') WHERE l.thema IS NOT NULL GROUP BY 1, 2, 3`)) {
      const k = r.gid ? "g" + r.gid : (r.naam || "").toLowerCase();
      if (!games.has(k)) games.set(k, { naam: r.naam, id: r.gid, n: 0, van: r.j, tot: r.j });
      const x = games.get(k);
      x.n += r.n;
      if (r.j) {
        x.van = !x.van || r.j < x.van ? r.j : x.van;
        x.tot = !x.tot || r.j > x.tot ? r.j : x.tot;
        (per_j[r.j] = per_j[r.j] || []).push({ naam: r.naam, id: r.gid, n: r.n });
      }
    }
    const top_games = [...games.values()].sort(opNaam).slice(0, 20);
    const games_per_jaar = Object.keys(per_j).sort().reverse()
      .map((j) => ({ jaar: j, n: per_jaar[j] || 0, games: per_j[j].sort(opNaam).slice(0, 3).filter((x) => x.n >= 2) }))
      .filter((x) => x.games.length);
    return { themas, platforms, top_games, games_per_jaar, jaren, totaal, gmax: top_games.length ? top_games[0].n : 1,
      tmax: Math.max(0, ...themas.map((t) => t.pct)) || 1, pfmax: Math.max(0, ...platforms.map((t) => t.pct)) || 1,
      gevoelig: q1("SELECT COUNT(*) FROM letters WHERE gevoelig = 1"),
      zonder_jaar: totaal - Object.values(per_jaar).reduce((a, x) => a + x, 0),
      zonder: q1("SELECT COUNT(*) FROM letters WHERE thema IS NULL") };
  };

  GK.route("/brieven", async (params, args) => {
    const naam = args.naam || "";
    const thema = args.thema || "";
    const gid = int(args.game, null);
    const top = q(`SELECT COALESCE(l.canon, l.naam) naam, l.soort, COUNT(DISTINCT l.video_id) n,
                          MIN(substr(v.vdatum, 1, 4)) van, MAX(substr(v.vdatum, 1, 4)) tot,
                          SUM(l.zekerheid = 'hoog') zeker, GROUP_CONCAT(DISTINCT l.naam) varianten
                   FROM letters l JOIN videos v ON v.id = l.video_id GROUP BY 1, 2 ORDER BY n DESC, naam`);
    const uniek = top.filter((r) => r.soort === "handle" || r.soort === "volledige naam");
    const voornamen = top.filter((r) => r.soort === "voornaam").slice(0, 30);
    const brieven_van = naam ? q(`SELECT l.video_id, l.start_s, CASE WHEN l.gevoelig = 1 THEN NULL ELSE l.onderwerp END onderwerp,
                                         l.zekerheid, l.naam, v.title, v.vdatum datum
                                  FROM letters l JOIN videos v ON v.id = l.video_id WHERE COALESCE(l.canon, l.naam) = ?
                                  ORDER BY datum`, naam) : [];
    const per_jaar = q(`SELECT ${JR} jaar, COUNT(DISTINCT v.id) afl, COUNT(l.video_id) brieven
                        FROM letters_done d JOIN videos v ON v.id = d.video_id LEFT JOIN letters l ON l.video_id = v.id
                        WHERE ${GK.geen_dubbel()} GROUP BY 1 ORDER BY jaar IS NULL, jaar`);
    const totaal = q1("SELECT COUNT(*) FROM letters");
    const th = GK.brief_themas();
    let brieven_thema = [], thema_label = "";
    if (th && (thema || gid)) {
      let waar, wargs;
      if (gid) {
        waar = "EXISTS (SELECT 1 FROM json_each(l.games) e WHERE json_extract(e.value, '$.id') = ?)"; wargs = [gid];
        thema_label = q1("SELECT name FROM games WHERE id = ?", gid) || "";
      } else {
        waar = "l.thema = ?"; wargs = [thema];
        thema_label = (th.themas.find((t) => t.key === thema) || {}).label || "";
      }
      brieven_thema = q(`SELECT l.video_id, l.start_s, CASE WHEN l.gevoelig = 1 THEN NULL ELSE l.onderwerp END onderwerp,
                                l.gevoelig, v.title, v.vdatum datum
                         FROM letters l JOIN videos v ON v.id = l.video_id WHERE ${waar} ORDER BY datum DESC, l.start_s LIMIT 400`, ...wargs);
    }
    return { tpl: "brieven.html", ctx: { uniek, voornamen, naam, brieven_van, per_jaar, totaal, th, thema, game: gid, thema_label, brieven_thema } };
  });

  GK.route("/weetjes", async () => ({ tpl: "weetjes.html", ctx: { rows: q("SELECT * FROM weetjes ORDER BY soort DESC, id") } }));

  GK.route("/tips", async (params, args) => {
    const soort = args.soort || "";
    const ok = Object.prototype.hasOwnProperty.call(GK.SOORT_NL, soort);
    const rows = GK.tips(ok ? "t.soort = ?" : "1", ok ? [soort] : []);
    const tellers = q("SELECT soort, COUNT(*) n FROM tips GROUP BY 1 ORDER BY 2 DESC");
    return { tpl: "tips.html", ctx: { groepen: GK.by_soort(rows), tellers, soort, soort_nl: GK.SOORT_NL, n: rows.length } };
  });

  GK.route("/toplijsten", async () => {
    const jaar_lijsten = GK.toplists("l.soort = 'jaar' AND l.wie NOT IN ('Gamekings', 'onbekend')", [], "l.jaar DESC, l.wie");
    // Python-dict houdt de invoegvolgorde (jaar aflopend); een JS-object sorteert getalsleutels → lijst van [jaar, lijsten]
    const pj = new Map();
    for (const L of jaar_lijsten) { if (!pj.has(L.jaar)) pj.set(L.jaar, []); pj.get(L.jaar).push(L); }
    const punten = new Map();
    for (const L of jaar_lijsten) {
      for (const it of L.items) {
        if (!it.game_id || !it.rang) continue;
        if (!punten.has(it.game_id)) punten.set(it.game_id, { id: it.game_id, name: it.game_name, image_url: it.image_url,
          cover_id: it.cover_id, p: 0, n: 0, een: 0, wie: [] });
        const d = punten.get(it.game_id);
        d.p += Math.max(1, 11 - it.rang); d.n += 1; d.een += it.rang === 1 ? 1 : 0;
        d.wie.push(`${L.wie} ${L.jaar}`);
      }
    }
    const top = [...punten.values()].sort((a, b) => b.p - a.p || b.een - a.een).slice(0, 24);
    const overig = GK.toplists("NOT (l.soort = 'jaar' AND l.wie NOT IN ('Gamekings', 'onbekend'))", [], "COALESCE(l.jaar, 0) DESC, v.upload_date DESC");
    const n_items = q1("SELECT COUNT(*) FROM toplist_items");
    return { tpl: "toplijsten.html", ctx: { per_jaar: [...pj.entries()], top, overig, n_items, n_lijsten: jaar_lijsten.length + overig.length } };
  });
})();
