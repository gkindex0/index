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
      ["/brieven", "Brievenmaandag", "wie de meeste brieven stuurde", n("letters")],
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

  GK.route("/brieven", async (params, args) => {
    const naam = args.naam || "";
    const top = q(`SELECT COALESCE(l.canon, l.naam) naam, l.soort, COUNT(DISTINCT l.video_id) n,
                          MIN(substr(v.vdatum, 1, 4)) van, MAX(substr(v.vdatum, 1, 4)) tot,
                          SUM(l.zekerheid = 'hoog') zeker, GROUP_CONCAT(DISTINCT l.naam) varianten
                   FROM letters l JOIN videos v ON v.id = l.video_id GROUP BY 1, 2 ORDER BY n DESC, naam`);
    const uniek = top.filter((r) => r.soort === "handle" || r.soort === "volledige naam");
    const voornamen = top.filter((r) => r.soort === "voornaam").slice(0, 30);
    const brieven_van = naam ? q(`SELECT l.video_id, l.start_s, l.onderwerp, l.zekerheid, l.naam, v.title, v.vdatum datum
                                  FROM letters l JOIN videos v ON v.id = l.video_id WHERE COALESCE(l.canon, l.naam) = ?
                                  ORDER BY datum`, naam) : [];
    const per_jaar = q(`SELECT substr(v.vdatum, 1, 4) jaar, COUNT(DISTINCT v.id) afl, COUNT(l.video_id) brieven
                        FROM letters_done d JOIN videos v ON v.id = d.video_id LEFT JOIN letters l ON l.video_id = v.id
                        GROUP BY 1 ORDER BY 1`);
    const totaal = q1("SELECT COUNT(*) FROM letters");
    return { tpl: "brieven.html", ctx: { uniek, voornamen, naam, brieven_van, per_jaar, totaal } };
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
