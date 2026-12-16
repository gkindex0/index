/* groep e: /woordenboek en /woord/:slug (port van web/app.py; tabellen uit 22_woordenboek.py) */
"use strict";
(() => {
  const { q, q1 } = GK;
  const J = (s, d) => { try { return s ? JSON.parse(s) : d; } catch (e) { return d; } };
  const komma = (x) => Number(x).toFixed(1).replace(".", ",");

  // woord_rij(): rij uit de tabel woorden met de JSON-kolommen uitgepakt
  const woordRij = (r) => {
    const d = { ...r };
    for (const k of ["varianten", "per_jaar", "kings", "sprekers", "top_videos", "voorbeelden"]) d[k] = J(d[k], []);
    d.antwoord = J(d.antwoord, null);
    d.pmax = Math.max(0, ...d.per_jaar.map((x) => x[2])) || 1;
    d.jaar0 = d.per_jaar.length ? d.per_jaar[0][0] : "";
    d.jaar1 = d.per_jaar.length ? d.per_jaar[d.per_jaar.length - 1][0] : "";
    for (const k of d.kings) k.lift_txt = komma(k.lift);
    d.typisch = d.kings.find((k) => k.lift >= 2 && k.n >= 15) || null;
    return d;
  };
  const meta = () => J(q1("SELECT v FROM woord_meta WHERE k = 'meta'"), {});

  GK.route("/woordenboek", async (params, args) => {
    const sort = args.sort || "n";
    const rows = q("SELECT * FROM woorden ORDER BY volgorde").map(woordRij);
    const sleutel = sort === "naam" ? (a, b) => a.term.toLowerCase().localeCompare(b.term.toLowerCase(), "nl")
      : sort === "eerste" ? (a, b) => (a.eerste || "9999").localeCompare(b.eerste || "9999")
      : (a, b) => b.n - a.n;
    const groepen = q("SELECT * FROM woord_groepen ORDER BY volgorde").map((g) => {
      const ws = rows.filter((w) => w.groep === g.groep);
      if (g.groep !== "jj") ws.sort(sleutel);          // Array.sort is stabiel, net als list.sort in Python
      return { groep: g.groep, titel: g.titel, uitleg: g.uitleg, woorden: ws };
    });
    return { tpl: "woordenboek.html", ctx: { groepen, meta: meta(), sort } };
  });

  GK.route("/woord/:slug", async (params) => {
    const r = q("SELECT * FROM woorden WHERE slug = ?", params.slug);
    if (!r.length) GK.abort404();
    const w = woordRij(r[0]);
    const groep = q("SELECT * FROM woord_groepen WHERE groep = ?", w.groep)[0] || null;
    let momenten = [], n_vraag = 0, n_onderdeel = 0;
    if (w.telt) {
      momenten = q(`SELECT m.*, v.title, v.vdatum AS datum FROM woord_momenten m JOIN videos v ON v.id = m.video_id
                    WHERE m.slug = ? AND m.oordeel = 'ja' AND (? IS NULL OR m.wat = ?)
                    ORDER BY datum, m.start_s`, params.slug, w.moment_wat, w.moment_wat);
      n_vraag = q1("SELECT COUNT(*) FROM woord_momenten WHERE slug = ? AND oordeel = 'vraag'", params.slug);
      n_onderdeel = q1("SELECT COUNT(*) FROM woord_momenten WHERE slug = ? AND oordeel = 'ja' AND ? IS NOT NULL AND wat != ?",
        params.slug, w.moment_wat, w.moment_wat);
    }
    return { tpl: "woord.html", ctx: { w, groep, momenten, n_vraag, n_onderdeel, meta: meta() } };
  });

  // voor de kingpagina (groep_b.js): typische woorden van een king
  GK.king_woorden = (kid) => q("SELECT * FROM king_woorden WHERE king_id = ? ORDER BY lift DESC", kid)
    .map((r) => ({ ...r, lift_txt: komma(r.lift) }));
})();
