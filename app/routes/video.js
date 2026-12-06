/* normalize_title() uit gk/util.py: zelfde titel op hoofdletters, accenten en leestekens na */
GK.norm_titel = (t) => (t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " en ")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/* "/video/:vid" — port van video() in web/app.py; transcript uit de transcriptdatabase (rowid-bereik r0..r1). */
GK.route("/video/:vid", async ({ vid }, args) => {
  const { q, q1 } = GK;
  const rows = GK.video_rows("v.id = ?", [vid], { limit: 1, filtered: false });
  if (!rows.length) {
    // een dubbele upload van een video die we al hebben: door naar de hoofdversie (tijdcode alleen mee als ze even lang zijn)
    const hoofd = q(`SELECT d.origineel, ABS(COALESCE(a.duration, 0) - COALESCE(b.duration, 0)) <= 5 AS even_lang FROM video_dubbel d
                     JOIN videos a ON a.id = d.video_id JOIN videos b ON b.id = d.origineel
                     WHERE d.video_id = ? AND d.verborgen = 1`, vid)[0];
    if (!hoofd) GK.abort404();
    const t = args.t && /^\d+$/.test(args.t) && hoofd.even_lang ? `?t=${+args.t}` : "";
    return { tpl: "empty.html", ctx: { title: "Dubbele upload", msg: "Deze video staat twee keer op YouTube; je gaat door naar de versie die hier meetelt…" },
             after: () => location.replace("#/video/" + encodeURIComponent(hoofd.origineel) + t) };
  }
  const v = rows[0];
  v.kings_titel = v.kings.some((k) => k.bron === "titel");      // een naam alleen uit de titel van het item
  const site = q("SELECT s.* FROM video_site vs JOIN site_items s ON s.url = vs.site_url WHERE vs.video_id = ?", vid);
  const games = q(`SELECT g.id, g.name, g.cover_id, g.image_url, g.year, vg.rol FROM video_games vg JOIN games g ON g.id = vg.game_id
                   WHERE vg.video_id = ? ORDER BY CASE vg.rol WHEN 'hoofdonderwerp' THEN 0 WHEN 'besproken' THEN 1 ELSE 2 END, g.name`, vid);
  const seen = new Set(), uniq = [];
  for (const g of games) if (!seen.has(g.id)) { seen.add(g.id); uniq.push(g); }
  const plats = q(`SELECT p.id, p.name FROM platform_links l JOIN platforms p ON p.id = l.platform_id WHERE l.bron = 'video' AND l.ref = ?`, vid);
  const js = q1("SELECT json FROM enrichments WHERE video_id = ?", vid);
  const enr = js ? JSON.parse(js) : null;
  const rng = q("SELECT r0, r1 FROM videos WHERE id = ?", vid)[0];
  const chunks = rng && rng.r0 != null
    ? await GK.txq(`SELECT idx, start_ms, text FROM chunks WHERE id BETWEEN ${+rng.r0} AND ${+rng.r1} ORDER BY idx`) : [];
  const spk = {}; for (const p of (enr && enr.passages) || []) spk[p.p] = p;
  const aanwezig = q(`SELECT p.naam, p.king_id, k.first_name, p.rol, p.zekerheid, p.bewijs FROM video_presence p
                      LEFT JOIN kings k ON k.id = p.king_id WHERE p.video_id = ? AND p.zekerheid IN ('hoog', 'middel')
                      ORDER BY p.zekerheid = 'middel', p.rol != 'presentator', p.naam`, vid);
  const site_ids = v.kings.map((k) => k.id);
  const fmt_naam = v.fmt;
  const buren = {};
  if (fmt_naam && v.upload_date) {
    for (const [key, op, order] of [["vorige", "<", "DESC"], ["volgende", ">", "ASC"]]) {
      buren[key] = q(`SELECT v.id, v.title, v.vdatum AS datum FROM videos v WHERE v.fmt = ? AND v.id != ? AND ${GK.geen_dubbel()}
                      AND (v.vdatum ${op} ? OR (v.vdatum = ? AND v.id ${op} ?)) ORDER BY v.vdatum ${order}, v.id ${order} LIMIT 1`,
                     fmt_naam, vid, v.upload_date, v.upload_date, vid)[0] || null;
    }
    const e = q(`SELECT v.id, v.title, v.vdatum AS datum FROM videos v WHERE v.fmt = ? AND v.vdatum IS NOT NULL AND ${GK.geen_dubbel()}
                 ORDER BY v.vdatum, v.id LIMIT 1`, fmt_naam)[0];
    buren.eerste = e && e.id !== vid ? e : null;
  }
  let zie = [];
  const gids = uniq.filter((g) => ["hoofdonderwerp", "besproken"].includes(g.rol)).slice(0, 3).map((g) => g.id);
  if (gids.length) zie = zie.concat(GK.video_rows(`v.id != ? AND v.id IN (SELECT video_id FROM video_games WHERE game_id IN (${GK.marks(gids)}) AND rol = 'hoofdonderwerp')`,
                                                  [vid, ...gids], { limit: 6, filtered: false }));
  if (v.upload_date && v.kings.length) {
    const kid = v.kings[0].id, ids = [...new Set([...zie.map((z) => z.id), vid])];
    zie = zie.concat(GK.video_rows(`v.id NOT IN (${GK.marks(ids)}) AND v.id IN ${GK.king_vids()} AND v.vdatum BETWEEN date(?, '-7 days') AND date(?, '+7 days')`,
                                   [...ids, ...GK.king_args(kid), v.upload_date, v.upload_date], { limit: 6, filtered: false }));
  }
  const verdict = q("SELECT * FROM verdicts WHERE video_id = ?", vid)[0] || null;
  const start = args.t && /^\d+$/.test(args.t) ? +args.t : null;
  // dubbele uploads (23_dubbel.py): andere uploads van deze video; de uitzending waar dit stuk uit komt; losse stukken hieruit
  const dub = {
    ook: q(`SELECT d.video_id, x.title, x.upload_date, x.channel_url FROM video_dubbel d JOIN videos x ON x.id = d.video_id
            WHERE d.origineel = ? AND d.verborgen = 1 ORDER BY x.upload_date, d.video_id`, vid)
      .map((r) => ({ ...r, titel: GK.norm_titel(r.title) !== GK.norm_titel(v.title) ? r.title : null })),
    uit: q(`SELECT o.id, o.title, d.bewijs FROM video_dubbel d JOIN videos o ON o.id = d.origineel
            WHERE d.video_id = ? AND d.verborgen = 0`, vid)[0] || null,
    delen: q(`SELECT x.id, x.title, d.bewijs FROM video_dubbel d JOIN videos x ON x.id = d.video_id
              WHERE d.origineel = ? AND d.verborgen = 0 ORDER BY x.upload_date, x.id`, vid),
  };
  return { tpl: "video.html", ctx: { v, dub, site: site[0] || null, games: uniq, plats, fmt_naam, buren, zie: zie.slice(0, 10), start, verdict,
    aanwezig, site_ids, v_tips: GK.tips("t.video_id = ?", [vid]), enr, chunks, spk }, after: () => GK.initVideo(vid, start) };
});

/* Speler, klikbare/meelopende transcriptregels, bewaren/gezien (port van web/static/video.js). */
GK.store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || "{}"); } catch (e) { return {}; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* */ } },
};
GK.initVideo = function (vid, start) {
  const el = document.getElementById("yt");
  if (!el) return;
  const store = GK.store;
  let player = null;
  const make = () => { player = new YT.Player("yt", { videoId: vid, playerVars: { start: start || 0, rel: 0, modestbranding: 1 },
    events: { onReady: () => { if (start) player.seekTo(start, true); } } }); };
  if (window.YT && window.YT.Player) make();
  else { window.onYouTubeIframeAPIReady = make;
    if (!document.getElementById("yt-api")) { const s = document.createElement("script"); s.id = "yt-api"; s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s); } }
  const seek = (t) => {
    if (player && player.seekTo) { player.seekTo(t, true); player.playVideo();
      window.scrollTo({ top: document.querySelector(".player").offsetTop - 10, behavior: "smooth" }); return true; }
    return false;
  };
  const onClick = (e) => {
    const a = e.target.closest("a[data-t]");
    if (a && seek(parseInt(a.dataset.t, 10))) { e.preventDefault(); history.replaceState(null, "", `#/video/${vid}?t=${a.dataset.t}`); }
    const st = e.target.closest(".line .star");
    if (st) {
      const line = st.closest(".line"), m = store.get("gk_momenten"), key = vid + "@" + line.dataset.t;
      if (m[key]) { delete m[key]; st.textContent = "☆"; }
      else { m[key] = { vid, t: +line.dataset.t, tekst: line.querySelector(".txt").textContent.slice(0, 160), titel: document.title.split(" · ")[0], op: Date.now() }; st.textContent = "★"; }
      store.set("gk_momenten", m);
    }
  };
  document.addEventListener("click", onClick);
  const momenten = store.get("gk_momenten");
  const lines = Array.from(document.querySelectorAll(".script .line"));
  for (const l of lines) {
    const b = document.createElement("button"); b.type = "button"; b.className = "star"; b.title = "Bewaar dit moment";
    b.textContent = momenten[vid + "@" + l.dataset.t] ? "★" : "☆"; l.appendChild(b);
  }
  let cur = null;
  const iv = setInterval(() => {
    if (!player || !player.getCurrentTime || player.getPlayerState() !== 1) return;
    const t = player.getCurrentTime(); let hit = null;
    for (const l of lines) { if (+l.dataset.t <= t) hit = l; else break; }
    if (hit && hit !== cur) { if (cur) cur.classList.remove("now"); hit.classList.add("now"); cur = hit;
      const box = hit.closest(".script"); if (box && box.scrollHeight > box.clientHeight) box.scrollTop = hit.offsetTop - box.offsetTop - 60; }
  }, 700);
  const knop = (id, key, aan, uit) => {
    const b = document.getElementById(id); if (!b) return;
    const draw = () => { b.textContent = store.get(key)[vid] ? aan : uit; b.classList.toggle("on", !!store.get(key)[vid]); };
    b.addEventListener("click", () => { const m = store.get(key); if (m[vid]) delete m[vid]; else m[vid] = Date.now(); store.set(key, m); draw(); });
    draw();
  };
  knop("bewaar", "gk_bewaard", "★ Bewaard", "☆ Bewaren");
  knop("gezien", "gk_gezien", "✓ Gezien", "Gezien?");
  GK.cleanup.push(() => { clearInterval(iv); document.removeEventListener("click", onClick); try { player && player.destroy(); } catch (e) { /* */ } });
};
