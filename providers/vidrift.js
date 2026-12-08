/**
 * vidrift - VidRift (embed.vidrift.net) saglayicisi - Nuvio
 * Akis (site yenilendi): TMDB -> /api/boot/{movie/{id} | tv/{id}/{s}/{e}}
 *   -> meta (orionStreams[], bigbangUrl+bigbangCodec, evionUrl/vexonUrl,
 *      selfhostUrl, playbackToken, off[]) -> her sunucu icin
 *   /api/source/{path}?token=...&provider=<sunucu>&parent=vidrift.net
 *   -> stream URL'leri (orion: /api/orion/{md5}/master.m3u8, bigbang/evion/
 *      vexon/titan: dogrudan m3u8).
 * Cloudflare: masaustu UA ile /api/* 403 doner; Android mobil UA +
 *   sec-ch-ua*-mobil basliklari + x-embed-parent ile gecer (Mapple'daki
 *   mobil UA hilesi). Embed sayfasi (/embed/*) script fetch'ine bilerek
 *   kapali oldugu icin hic kullanilmaz; altyazilar boot/source yanitlarindan
 *   ve orion subtitleListUrl JSON'undan alinir.
 * Zenginlestirme: her HLS master'i cekilip varyantlar (RESOLUTION/CODECS),
 *   ses rendisyonlari (dublajlar) ve yukseklige gore 2160p 4K / 1440p /
 *   1080p / 720p etiketleri cikarilir; codec master'da yoksa provider
 *   ipucu (bigbangCodec, orion=HEVC) veya ilk segment koklanarak
 *   (fMP4 avcC/hvcC/vp09/av01 kutulari, TS SPS/VPS desenleri) bulunur.
 *   Master'i okunamayan (403/502) kaynaklar varsa elenir.
 *   720p ve alti: listede en az bir 1080+ kaynak varsa dusukler elenir
 *   (koklama/altyazi istekleri de atlanir); 1080+ asla elenmez, hepsi
 *   dusukse hepsi korunur.
 * Medya istekleri Referer: https://embed.vidrift.net/ ile cekilir.
 * Hermes-safe: Promise chains only, no deps.
 */
(function () {
  "use strict";

  var EMBED = "https://embed.vidrift.net";
  var SITE = EMBED + "/";
  // Mobil UA: Cloudflare /api/* isteklerini masaustu UA ile blokluyor.
  var UA = "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.167 Mobile Safari/537.36";
  var TMDB_KEY = "90b2cae8d7161e8ba0f3836240d7d352";
  var TIMEOUT = 12000;
  var MAX_STREAMS = 12;
  var MAX_SUBS = 40;
  var SOURCE_PROVIDERS = ["orion", "bigbang", "titan", "evion", "vexon"];
  var PROVIDER_ORDER = ["orion", "bigbang", "evion", "vexon", "titan", "megaplay", "selfhost", "vela", "atlas", "lyra"];

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || TIMEOUT;
    var timer = null;
    var p = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), p]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function pAll(list) {
    return Promise.all(list.map(function (p) {
      return p.then(function (v) { return { ok: true, v: v }; }, function () { return { ok: false, v: null }; });
    }));
  }

  function apiHeaders(path) {
    return {
      "User-Agent": UA,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "tr",
      Referer: EMBED + "/embed/" + path,
      Origin: EMBED,
      "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin",
      "sec-ch-ua": '"Chromium";v="152", "Google Chrome";v="152", "Not?A_Brand";v="99"',
      "sec-ch-ua-mobile": "?1", "sec-ch-ua-platform": '"Android"',
      "x-embed-parent": "https://vidrift.net"
    };
  }

  function mediaHeaders() {
    return { Referer: SITE, "User-Agent": UA };
  }

  function absUrl(u) {
    u = String(u || "");
    if (!u) return "";
    if (u.indexOf("http") === 0) return u;
    if (u.indexOf("//") === 0) return "https:" + u;
    if (u.charAt(0) === "/") return EMBED + u;
    return EMBED + "/" + u;
  }

  // Mutlak base'e gore goreli referansi cozer (URL objesi kullanmadan).
  function resolveRef(base, ref) {
    ref = String(ref || "").trim();
    if (!ref) return "";
    if (ref.indexOf("http") === 0) return ref;
    if (ref.indexOf("//") === 0) return "https:" + ref;
    var m = String(base || "").match(/^(https?:\/\/[^/]+)([^?#]*)/);
    if (!m) return ref;
    var origin = m[1];
    if (ref.charAt(0) === "/") return origin + ref;
    var dir = (m[2] || "/").replace(/\/[^/]*$/, "/");
    var parts = (dir + ref).split("/");
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (seg === ".") continue;
      if (seg === "..") { if (out.length > 1) out.pop(); continue; }
      out.push(seg);
    }
    var joined = out.join("/");
    if (joined.charAt(0) !== "/") joined = "/" + joined;
    return origin + joined;
  }

  function qRank(q) {
    q = String(q || "").toLowerCase();
    if (q === "auto") return 2.5;
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1440|2k/.test(q)) return 4;
    if (/1080|fhd/.test(q)) return 3;
    if (/720|hd/.test(q)) return 2;
    if (/480|sd/.test(q)) return 1;
    return 0.5;
  }

  function hLabel(h) {
    h = Number(h) || 0;
    if (h >= 2000) return "2160p 4K";
    if (h >= 1300) return "1440p";
    if (h >= 1000) return "1080p";
    if (h >= 700) return "720p";
    if (h >= 400) return "480p";
    if (h >= 300) return "360p";
    return h > 0 ? h + "p" : "";
  }

  function qualityFromHeight(h) {
    h = Number(h) || 0;
    if (h >= 2000) return "4K";
    if (h >= 1300) return "1440p";
    if (h >= 1000) return "1080p";
    if (h >= 700) return "720p";
    if (h >= 400) return "480p";
    if (h >= 300) return "360p";
    return h > 0 ? "Auto" : "Auto";
  }

  // Codec adini normalize et: "hvc1.1.6..." / "hevc" / "h265" -> HEVC vb.
  function normCodec(c) {
    c = String(c || "").toLowerCase();
    if (!c) return "";
    if (/^(hev|hvc|h265|x265)/.test(c) || /hevc/.test(c)) return "HEVC";
    if (/^(avc|h264|x264)/.test(c) || /h\.?264/.test(c)) return "H.264";
    if (/^av01|^av1/.test(c)) return "AV1";
    if (/^vp09|^vp9/.test(c)) return "VP9";
    if (/^vp08|^vp8/.test(c)) return "VP8";
    return "";
  }

  // CODECS="hvc1.1.6.L93.90,mp4a.40.2" -> {video:"HEVC", audio:"AAC"}
  function codecsFromAttr(attr) {
    var out = { video: "", audio: "" };
    String(attr || "").split(",").forEach(function (t) {
      t = t.trim().toLowerCase();
      if (!t) return;
      var v = normCodec(t);
      if (v && !out.video) { out.video = v; return; }
      if (/^mp4a/.test(t) && !out.audio) out.audio = "AAC";
      else if (/^ac-3/.test(t) && !out.audio) out.audio = "AC3";
      else if (/^ec-3/.test(t) && !out.audio) out.audio = "DD+";
      else if (/^opus/.test(t) && !out.audio) out.audio = "Opus";
    });
    return out;
  }

  function rungHeights(rungs) {
    var hs = [];
    (rungs || []).forEach(function (r) {
      if (!r) return;
      var h = Number(r.height) || 0;
      if (!h && r.resolution) {
        var m = String(r.resolution).match(/x(\d+)/i);
        if (m) h = Number(m[1]) || 0;
      }
      if (!h && r.width) {
        // Sadece genislik verilirse 16:9 varsayimi yerine kendi basina kullanma;
        // yukseklik bilinmiyor demektir, atla.
        h = 0;
      }
      if (h > 0 && hs.indexOf(h) === -1) hs.push(h);
    });
    hs.sort(function (a, b) { return b - a; });
    return hs;
  }

  function rungCodecs(rungs) {
    var out = [];
    (rungs || []).forEach(function (r) {
      if (!r) return;
      var c = normCodec(r.codec || r.videoCodec || r.vcodec || r.codecName || "");
      if (c && out.indexOf(c) === -1) out.push(c);
    });
    return out;
  }

  function heightFromUrl(u) {
    var m = String(u || "").match(/(?:^|\/)(2160|1440|1080|720|480|360|240)(?:\/|[?#]|$)/);
    return m ? Number(m[1]) : 0;
  }

  function candHeight(c) {
    if (c.heights && c.heights.length) {
      var m = 0;
      c.heights.forEach(function (h) { if (h > m) m = h; });
      return m;
    }
    if (c.maxRes) return Number(c.maxRes) || 0;
    return heightFromUrl(c.url || "");
  }

  // Bilinen yuksekligi 1080p altinda olanlari, listede en az bir 1080+
  // kaynak varsa elenecek isaretler. 1080+ hicbir kosulda isaretlenmez;
  // hepsi dusukse hicbiri elenmez (bos liste donmesin).
  function markLow(candidates) {
    var has1080 = false;
    candidates.forEach(function (c) { if (!c.dead && candHeight(c) >= 1000) has1080 = true; });
    if (!has1080) return;
    candidates.forEach(function (c) {
      if (c.dead) return;
      var h = candHeight(c);
      if (h > 0 && h < 1000) c._lowDropped = true;
    });
  }

  // Master/media playlist metnini coz: varyantlar + ses/altyazi rendisyonlari.
  function parsePlaylist(txt) {
    var out = { variants: [], audios: [], subRends: [] };
    if (!txt) return out;
    var lines = String(txt).split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i];
      if (ln.indexOf("#EXT-X-MEDIA:") === 0) {
        var nm = ln.match(/NAME="([^"]+)"/);
        var ty = ln.match(/TYPE=([A-Z]+)/);
        var lg = ln.match(/LANGUAGE="([^"]+)"/);
        var uri = ln.match(/URI="([^"]+)"/);
        var item = { name: nm ? nm[1] : "", lang: lg ? lg[1] : "", uri: uri ? uri[1] : "", def: /DEFAULT=YES/.test(ln) };
        if (ty && ty[1] === "AUDIO") out.audios.push(item);
        else if (ty && ty[1] === "SUBTITLES") out.subRends.push(item);
      } else if (ln.indexOf("#EXT-X-STREAM-INF:") === 0) {
        var rm = ln.match(/RESOLUTION=(\d+)x(\d+)/);
        var cm = ln.match(/CODECS="([^"]+)"/);
        var uri2 = "";
        for (var j = i + 1; j < lines.length && j <= i + 3; j++) {
          if (lines[j] && lines[j].indexOf("#") !== 0) { uri2 = lines[j].trim(); break; }
        }
        var cc = codecsFromAttr(cm ? cm[1] : "");
        out.variants.push({
          w: rm ? Number(rm[1]) : 0, h: rm ? Number(rm[2]) : 0,
          codec: cc.video, audioCodec: cc.audio, uri: uri2
        });
      }
    }
    return out;
  }

  function firstSegmentRef(txt) {
    var mapM = String(txt || "").match(/#EXT-X-MAP:URI="([^"]+)"/);
    if (mapM) return mapM[1];
    var lines = String(txt || "").split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var ln = lines[i].trim();
      if (ln && ln.indexOf("#") !== 0) return ln;
    }
    return "";
  }

  function bytesContain(b, s) {
    // ASCII dize ara (fMP4 kutu adlari: avcC, hvcC, vp09, av01)
    if (!b || !s) return false;
    var n = s.length;
    for (var i = 0; i + n <= b.length; i++) {
      var ok = true;
      for (var j = 0; j < n; j++) { if (b[i + j] !== s.charCodeAt(j)) { ok = false; break; } }
      if (ok) return true;
    }
    return false;
  }

  // Ilk segmentin ilk baytlarindan video codec'i bul.
  function sniffCodec(bytes) {
    var b = bytes;
    if (!b || !b.length) return "";
    if (bytesContain(b, "hvcC")) return "HEVC";
    if (bytesContain(b, "avcC")) return "H.264";
    if (bytesContain(b, "vp09") || bytesContain(b, "vp08")) return "VP9";
    if (bytesContain(b, "av01")) return "AV1";
    // TS: HEVC icin VPS (40) + SPS (42) ikisi de aranir (tek rastgele
    // desen yanlis pozitif uretmesin), yoksa H.264 SPS (67).
    var hasH264 = false, hasVps = false, hasHevcSps = false;
    for (var i = 0; i + 5 < b.length; i++) {
      if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) {
        var nt = b[i + 3];
        if (nt === 0x40) hasVps = true;
        else if (nt === 0x42) hasHevcSps = true;
        else if (nt === 0x67) hasH264 = true;
      }
    }
    if (hasVps && hasHevcSps) return "HEVC";
    return hasH264 ? "H.264" : "";
  }

  function fetchText(url, headers) {
    return fetchTimeout(url, { headers: headers }).then(function (r) {
      return r.ok ? r.text() : "";
    }, function () { return ""; });
  }

  function provLabel(id) {
    id = String(id || "").toLowerCase();
    var map = {
      orion: "Orion", bigbang: "BigBang", titan: "Titan", evion: "Evion",
      vexon: "Vexon", vela: "Vela", atlas: "Atlas", lyra: "Lyra",
      earth: "Earth", megaplay: "MegaPlay", anime: "Anime", animedub: "Anime Dub",
      selfhost: "Selfhost"
    };
    return map[id] || (id ? id.charAt(0).toUpperCase() + id.slice(1) : "Auto");
  }

  // "Orion · Original" -> "Original"; "BigBang 1" -> ""; baska isim aynen.
  function flavorOf(name, providerId) {
    var n = String(name || "").trim();
    if (!n) return "";
    var parts = n.split("·");
    if (parts.length > 1) return parts.slice(1).join("·").trim();
    var pfx = provLabel(providerId);
    if (n.toLowerCase().indexOf(pfx.toLowerCase()) === 0) {
      var rest = n.slice(pfx.length).replace(/^[\s\-0-9]+/, "").trim();
      return rest;
    }
    return n;
  }

  function normSubs(list) {
    var out = [], seen = {};
    (list || []).forEach(function (t) {
      if (!t || !t.url || out.length >= MAX_SUBS) return;
      var u = absUrl(t.url);
      if (!u || seen[u]) return;
      seen[u] = true;
      out.push({ url: u, lang: t.label || t.lang || t.code || "und" });
    });
    return out;
  }

  function isDubFlavor(fl) {
    fl = String(fl || "").trim();
    if (!fl) return false;
    if (/original|multi|auto/i.test(fl)) return false;
    // Dil adi gibi gorunen tek/iki kelimelik flavor'lar dublaj sayilir.
    return fl.length >= 3 && fl.length <= 30 && !/\d/.test(fl);
  }

  function flavorRank(fl) {
    fl = String(fl || "");
    if (/original|english/i.test(fl)) return 0;
    if (/multi/i.test(fl)) return 1;
    if (!fl || /auto/i.test(fl)) return 2;
    return 3;
  }

  function provisionRank(id) {
    var i = PROVIDER_ORDER.indexOf(String(id || "").toLowerCase());
    return i === -1 ? 99 : i;
  }

  function tmdbLookup(tmdbId, isTv) {
    var path = isTv ? "/tv/" : "/movie/";
    return fetchTimeout("https://api.themoviedb.org/3" + path + tmdbId + "?api_key=" + TMDB_KEY + "&language=en-US", {
      headers: { "User-Agent": UA, Accept: "application/json" }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[vidrift]";
    var isTv = mediaType === "tv";
    var s = season || 1;
    var e = episode || 1;
    var path = isTv ? "/tv/" + tmdbId + "/" + s + "/" + e : "/movie/" + tmdbId;
    var tmdbP = tmdbLookup(tmdbId, isTv);

    return fetchTimeout(EMBED + "/api/boot" + path, { headers: apiHeaders(path) })
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
      .then(function (boot) {
        var meta = (boot && boot.meta) || null;
        if (!meta) return { meta: null, extra: [] };

        var off = {};
        (meta.off || []).forEach(function (o) { off[String(o).toLowerCase()] = true; });

        var candidates = [];
        var seenUrl = {};
        var seenBigBang = false;

        function addCandidate(c) {
          if (!c || !c.url) return;
          var abs = absUrl(c.url);
          if (!abs || seenUrl[abs]) return;
          var pid = String(c.providerId || "").toLowerCase();
          if (pid === "bigbang") {
            if (seenBigBang) return; // ayni master'in CDN aynalari tek satir
            seenBigBang = true;
          }
          seenUrl[abs] = true;
          c.url = abs;
          c.providerId = pid;
          c.providerLabel = c.providerLabel || provLabel(pid);
          c.flavor = flavorOf(c.flavorRaw || c.name || "", pid);
          c.heights = c.heights || rungHeights(c.rungs);
          c.rungCodecList = c.rungCodecList || rungCodecs(c.rungs);
          c.subs = c.subs || [];
          c.dead = false;
          candidates.push(c);
        }

        // Boot meta'daki hazir kaynaklar.
        (meta.orionStreams || []).forEach(function (st) {
          addCandidate({
            url: st.url, providerId: "orion", providerLabel: "Orion",
            name: st.name, flavorRaw: st.name, rungs: st.rungs,
            type: st.type, subtitleListUrl: st.subtitleListUrl || "",
            codecHint: "HEVC"
          });
        });
        if (meta.bigbangUrl) {
          addCandidate({
            url: meta.bigbangUrl, providerId: "bigbang", providerLabel: "BigBang",
            flavorRaw: "", rungs: [], type: "hls", codecHint: normCodec(meta.bigbangCodec || ""),
            subs: normSubs(meta.bigbangSubtitles || [])
          });
        }
        if (meta.evionUrl) addCandidate({ url: meta.evionUrl, providerId: "evion", providerLabel: "Evion", type: "hls" });
        if (meta.vexonUrl) addCandidate({ url: meta.vexonUrl, providerId: "vexon", providerLabel: "Vexon", type: "hls" });
        if (meta.selfhostUrl) {
          addCandidate({
            url: meta.selfhostUrl, providerId: "selfhost", providerLabel: "Selfhost",
            type: meta.selfhostKind === "mp4" ? "mp4" : "hls"
          });
        }

        var token = meta.playbackToken || "";
        var jobs = [];
        if (token) {
          var tryProviders = SOURCE_PROVIDERS.slice();
          if (meta.anime) tryProviders.push("megaplay");
          tryProviders.forEach(function (pid) {
            if (off[pid]) return;
            var u = EMBED + "/api/source" + path + "?token=" + encodeURIComponent(token) +
              "&provider=" + pid + "&parent=vidrift.net";
            jobs.push(fetchTimeout(u, { headers: apiHeaders(path) }, 7000).then(function (r) {
              return r.ok ? r.json() : null;
            }, function () { return null; }).then(function (j) {
              if (!j || !j.streams) return;
              var psubs = normSubs(j.subtitles || []);
              (j.streams || []).forEach(function (st) {
                if (!st) return;
                addCandidate({
                  url: st.url || st.proxyUrl || "",
                  providerId: pid,
                  providerLabel: st.provider || provLabel(pid),
                  name: st.name || st.label || "",
                  flavorRaw: st.name || st.label || "",
                  rungs: st.rungs || [],
                  type: st.type || "",
                  subtitleListUrl: st.subtitleListUrl || "",
                  maxRes: j.maxRes || st.maxRes || 0,
                  qualityTop: j.quality || "",
                  codecHint: pid === "orion" ? "HEVC" : (pid === "bigbang" ? normCodec(meta.bigbangCodec || "") : ""),
                  subs: psubs
                });
              });
            }));
          });
        }

        return pAll(jobs).then(function () { return { meta: meta, extra: candidates }; });
      })
      .then(function (payload) {
        var meta = (payload && payload.meta) || null;
        var candidates = (payload && payload.extra) || [];
        if (!meta || !candidates.length) {
          // TMDB basligi icin en azindan bilgi almayi dene (bos donuste gerek yok).
          return [];
        }

        // Her HLS kaynagin master'ini cek: varyant/cozelik/codec/ses bilgisi.
        var enrichJobs = candidates.map(function (c, idx) {
          var isMp4 = c.type === "mp4" || /\.mp4($|[?#])/i.test(c.url);
          c.isMp4 = isMp4;
          if (isMp4) return Promise.resolve(idx);
          return fetchText(c.url, mediaHeaders()).then(function (txt) {
            if (!txt || txt.indexOf("#EXTM3U") !== 0) { c.dead = true; return idx; }
            var pl = parsePlaylist(txt);
            c.playlist = pl;
            c.audios = pl.audios;
            c.subRends = pl.subRends;
            // Yukseklik -> codec eslemesi (varyantlardan)
            var byH = {};
            pl.variants.forEach(function (v) {
              if (v.h > 0) {
                if (!byH[v.h]) byH[v.h] = v.codec || "";
                else if (!byH[v.h] && v.codec) byH[v.h] = v.codec;
              }
            });
            var hs = Object.keys(byH).map(function (k) { return Number(k); });
            hs.sort(function (a, b) { return b - a; });
            if (hs.length) c.heights = hs;
            c.codecByHeight = byH;
            var uniq = [];
            hs.forEach(function (h) { var cc = byH[h]; if (cc && uniq.indexOf(cc) === -1) uniq.push(cc); });
            c.masterCodecs = uniq;
            var ac = "";
            pl.variants.forEach(function (v) { if (!ac && v.audioCodec) ac = v.audioCodec; });
            c.audioCodec = ac;
            if (!c.playlistText) c.playlistText = txt;
            return idx;
          });
        });

        return pAll(enrichJobs).then(function () {
          // 720p ve altini burada ele: elenenlerin segment koklama ve
          // altyazi istekleri atlanir (daha hizli). 1080+ asla elenmez.
          markLow(candidates);
          // Codec'i hala bilinmeyen HLS'lerde ilk segmenti kokla.
          var sniffJobs = candidates.map(function (c) {
            if (c.isMp4 || c.dead || c._lowDropped) return Promise.resolve(null);
            var known = (c.masterCodecs && c.masterCodecs.length) || c.rungCodecList.length || c.codecHint;
            if (known) return Promise.resolve(null);
            var txt = c.playlistText || "";
            var ref = firstSegmentRef(txt);
            if (!ref) return Promise.resolve(null);
            var segUrl = resolveRef(c.url, ref);
            return fetchTimeout(segUrl, { headers: Object.assign({ Range: "bytes=0-65535" }, mediaHeaders()) })
              .then(function (r) { return r.ok ? r.arrayBuffer() : null; }, function () { return null; })
              .then(function (buf) {
                if (!buf) return null;
                var codec = sniffCodec(new Uint8Array(buf));
                if (codec) c.sniffedCodec = codec;
                return null;
              });
          });
          return pAll(sniffJobs).then(function () {
            return { meta: meta, list: candidates };
          });
        });
      })
      .then(function (res2) {
        var candidates = (res2 && res2.list) || [];
        if (!candidates.length) return [];

        // Orion altyazi listelerini cek (subtitleListUrl).
        var subJobs = candidates.map(function (c) {
          if (!c.subtitleListUrl || c.subs.length || c._lowDropped) return Promise.resolve(null);
          return fetchText(absUrl(c.subtitleListUrl), Object.assign({ Accept: "application/json" }, mediaHeaders()))
            .then(function (txt) {
              if (!txt) return null;
              try {
                var j = JSON.parse(txt);
                c.subs = normSubs(j.tracks || j.subtitles || j || []);
              } catch (err) { /* yok say */ }
              return null;
            });
        });

        return pAll(subJobs).then(function () { return candidates; });
      })
      .then(function (candidates) {
        var alive = candidates.filter(function (c) { return !c.dead; });
        var list = alive.length ? alive : candidates;

        var entries = list.map(function (c, i) {
          var heights = (c.heights && c.heights.length) ? c.heights.slice() : [];
          if (!heights.length && c.maxRes) heights = [Number(c.maxRes)];
          if (!heights.length) { var uh = heightFromUrl(c.url); if (uh) heights = [uh]; }
          heights.sort(function (a, b) { return b - a; });
          var maxH = heights.length ? heights[0] : 0;

          // Codec(ler): varyant CODECS > rung > sniff > provider ipucu
          var codecs = [];
          function pushCodec(cc) { if (cc && codecs.indexOf(cc) === -1) codecs.push(cc); }
          (c.masterCodecs || []).forEach(pushCodec);
          (c.rungCodecList || []).forEach(pushCodec);
          pushCodec(c.sniffedCodec || "");
          pushCodec(c.codecHint || "");
          if (c.providerId === "orion" && !codecs.length) pushCodec("HEVC");

          var q = "";
          if (maxH > 0) q = qualityFromHeight(maxH);
          else if (c.qualityTop && qRank(c.qualityTop) > 0.5) q = c.qualityTop;
          else if (heights.length) q = "Auto";
          else q = "Auto";

          return {
            c: c, i: i, heights: heights, maxH: maxH, codecs: codecs, q: q,
            flavor: c.flavor || ""
          };
        });

        // 720p ve alti eleme: listede bir 1080+ varsa bilinen yuksekligi
        // 1080 altindakiler atilir. 1080+ asla atilmaz; hersey dusukse
        // hicbiri atilmaz. Yuksekligi bilinmeyen (0) kaynaklar korunur.
        var has1080p = entries.some(function (en) { return en.maxH >= 1000; });
        if (has1080p) {
          entries = entries.filter(function (en) { return en.maxH === 0 || en.maxH >= 1000; });
        }

        entries.sort(function (a, b) {
          if (b.maxH !== a.maxH) return b.maxH - a.maxH;
          var fa = flavorRank(a.flavor), fb = flavorRank(b.flavor);
          if (fa !== fb) return fa - fb;
          var pa = provisionRank(a.c.providerId), pb = provisionRank(b.c.providerId);
          if (pa !== pb) return pa - pb;
          return a.i - b.i;
        });

        var out = entries.slice(0, MAX_STREAMS).map(function (en) {
          var c = en.c;
          var codecStr = en.codecs.join("/");
          var resParts = [];
          en.heights.slice(0, 8).forEach(function (h) {
            var cc = "";
            if (c.codecByHeight && c.codecByHeight[h]) cc = c.codecByHeight[h];
            else if (en.codecs.length === 1) cc = en.codecs[0];
            var part = hLabel(h) + (cc ? " " + cc : "");
            if (resParts.indexOf(part) === -1 && resParts.length < 6) resParts.push(part);
          });
          var resStr = resParts.length ? resParts.join(" · ") : en.q;
          var head = resStr + (codecStr && !resParts.length ? " " + codecStr : "");

          var flavor = en.flavor;
          var dub = isDubFlavor(flavor);
          var name = "VidRift - " + c.providerLabel +
            (flavor ? " " + flavor : "") + " " + en.q +
            (codecStr ? " " + codecStr : "");

          var line2 = head;
          if (flavor && !/auto|multi/i.test(flavor)) line2 += " · " + flavor + (dub ? " (Dublaj)" : "");
          line2 += " [" + c.providerLabel + " · " + (c.isMp4 ? "MP4" : "HLS") + "]";

          var metaParts = [];
          var audios = c.audios || [];
          if (audios.length) {
            var uniqA = [];
            audios.forEach(function (a) {
              // "English, Mandarin" gibi birlesik adlari ayir, tekrari at;
              // jenerik "Audio" adini gosterme.
              String(a.name || a.lang || "").split(",").forEach(function (n) {
                n = n.trim();
                if (!n || /^(audio|track|und)$/i.test(n)) return;
                if (uniqA.indexOf(n) === -1) uniqA.push(n);
              });
            });
            if (uniqA.length) metaParts.push("ses: " + uniqA.join(", ") + (c.audioCodec ? " (" + c.audioCodec + ")" : ""));
          } else if (dub) {
            metaParts.push("ses: " + flavor + " (Dublaj)");
          } else if (flavor && /multi/i.test(flavor)) {
            metaParts.push("ses: coklu");
          }
          var subs = c.subs || [];
          if (subs.length) {
            var subNames = [];
            subs.forEach(function (s2) { if (subNames.indexOf(s2.lang) === -1) subNames.push(s2.lang); });
            var shown = subNames.slice(0, 6).join(", ");
            if (subNames.length > 6) shown += " +" + (subNames.length - 6);
            metaParts.push("altyazi: " + shown);
          }
          if (metaParts.length) line2 += " | " + metaParts.join(" | ");

          return {
            name: name,
            title: line2,
            url: c.url,
            quality: en.q,
            isM3u8: !c.isMp4,
            type: c.isMp4 ? "mp4" : "hls",
            headers: mediaHeaders(),
            subtitles: subs,
            provider: "vidrift"
          };
        });

        return tmdbP.then(function (info) {
          var disp = "";
          if (info) {
            disp = info.title || info.name || "";
            var yy = String(info.release_date || info.first_air_date || "").slice(0, 4);
            if (disp && yy) disp += " (" + yy + ")";
          }
          if (!disp) disp = "TMDB " + tmdbId;
          if (isTv) disp += " S" + (s < 10 ? "0" + s : s) + "E" + (e < 10 ? "0" + e : e);
          out.forEach(function (o) { o.title = disp + "\n" + o.title; });
          console.log(tag + " Found " + out.length + " streams");
          return out;
        });
      })
      .catch(function (err) {
        console.log(tag + " Error: " + (err && err.message));
        return [];
      });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
  } else {
    this.getStreams = getStreams;
  }
})();
