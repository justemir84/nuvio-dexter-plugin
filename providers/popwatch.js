
(function () {
  "use strict";

  var POPWATCH_API = "https://popwatch.pro/api/tmdb";
  var TMDB_BASE = "https://api.themoviedb.org/3";
  var TMDB_KEY = "90b2cae8d7161e8ba0f3836240d7d352";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36";

  var VIDBOLT = "https://vidbolt.xyz";
  var VIXSRC = "https://vixsrc.to";
  var PUNKFLIX = "https://punkflix.net";
  var CINEZO = "https://player.cinezo.live";
  // vidbolt.js (1.0.6) ile ayni sunucu listesi; "fastva" kaldirildi.
  var PREFERS = ["quantum", "vega", "callisto", "orion", "luna", "dracula", "stray"];

  var TIMEOUT = 12000;
  var MAX_STREAMS = 6;
  var MAX_SUBS = 12;
  // true: cok sesli (tek link + oynatıcıdan dublaj secimi) kaynak yoksa
  // sadece en iyi/orijinal link doner. false: dil basina tek link doner.
  var SINGLE_LINK = false;
  // Bu dillerdeki linkler listede gosterilmez (kucuk harf; " sub" eki yok sayilir).
  // Bos dizi = filtre yok. Ornek: ["russian", "spanish"] da eklenebilir.
  var HIDE_LANGS = ["tamil", "hindi", "arabic", "kannada", "malayalam", "indonesian", "indonesia", "portuguese", "portugues", "português", "kurdish", "kurd", "telugu", "russian", "русский", "rus"];

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || TIMEOUT;
    // Bazi QuickJS/Hermes ortamlarinda setTimeout bulunmayabilir.
    if (typeof setTimeout !== "function") return fetch(url, options || {});
    var timer = null;
    var p = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), p]).then(function (res) {
      if (timer && typeof clearTimeout === "function") clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer && typeof clearTimeout === "function") clearTimeout(timer);
      throw err;
    });
  }

  function pAll(list) {
    return Promise.all(list.map(function (p) {
      return p.then(function (v) { return { ok: true, v: v }; }, function () { return { ok: false, v: null }; });
    }));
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

  function qualityFromHeight(h) {
    if (h >= 2160) return "4K";
    if (h >= 1440) return "1440p";
    if (h >= 1080) return "1080p";
    if (h >= 720) return "720p";
    if (h >= 480) return "480p";
    return "Auto";
  }

  // Metadata: popwatch.pro proxy ve dogrudan TMDB paralel denenir;
  // basligi olan ilk sonuc kullanilir (ardisik bekleme yok).
  // Hata durumunda null doner; asla reject etmez.
  function tmdbLookup(tmdbId, mediaType) {
    var path = mediaType === "tv" ? "/tv/" : "/movie/";
    var popUrl = POPWATCH_API + path + tmdbId + "?language=en-US";
    var directUrl = TMDB_BASE + path + tmdbId + "?api_key=" + TMDB_KEY + "&language=en-US";
    function parse(d) {
      if (!d) return null;
      var title = d.title || d.name || d.original_title || d.original_name || "";
      if (!title) return null;
      return {
        title: title,
        year: String(d.release_date || d.first_air_date || "").substring(0, 4)
      };
    }
    function fetchParse(url) {
      return fetchTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } })
        .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
        .then(parse, function () { return null; });
    }
    var popP = fetchParse(popUrl);
    var dirP = fetchParse(directUrl);
    return Promise.race([popP, dirP]).then(function (info) {
      if (info && info.title) return info;
      return Promise.all([popP, dirP]).then(function (rs) {
        if (rs[0] && rs[0].title) return rs[0];
        if (rs[1] && rs[1].title) return rs[1];
        return null;
      }, function () { return null; });
    }, function () { return null; });
  }

  // --- VidBolt backend -------------------------------------------------------
  // vidbolt.js (1.0.6) akisi: player sayfasindan __vbTok (kisa omurlu oturum
  // token'i) alinir, tum resolve istekleri bu token + Sec-Fetch basliklariyla
  // paralel atilir. Sec-Fetch olmadan Cloudflare 403, token olmadan 429.

  function vidboltPlayerPath(isTv, tmdbId, s, e) {
    return isTv ? "/tv/" + tmdbId + "/" + s + "/" + e : "/movie/" + tmdbId;
  }

  function vidboltFetchToken(isTv, tmdbId, s, e) {
    return fetchTimeout(VIDBOLT + vidboltPlayerPath(isTv, tmdbId, s, e), {
      headers: {
        "User-Agent": UA, Referer: VIDBOLT + "/",
        "Sec-Fetch-Dest": "iframe", "Sec-Fetch-Mode": "navigate", "Sec-Fetch-Site": "same-origin"
      }
    }).then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; }).then(function (txt) {
      var m = String(txt || "").match(/__vbTok="([^"]+)"/);
      return m ? m[1] : "";
    }, function () { return ""; });
  }

  function vidboltResolve(qs, tok) {
    var headers = {
      "User-Agent": UA, Accept: "application/json", Referer: VIDBOLT + "/",
      "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin"
    };
    if (tok) headers["x-vb-token"] = tok;
    return fetchTimeout(VIDBOLT + "/api/resolve?" + qs, { headers: headers })
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  function mediaInfoFromMaster(txt) {
    var out = { audio: [], subs: [] };
    if (!txt) return out;
    var re = /#EXT-X-MEDIA:TYPE=(AUDIO|SUBTITLES)([^\n]*)/g;
    var m;
    while ((m = re.exec(txt)) !== null) {
      var nm = m[2].match(/NAME="([^"]+)"/);
      if (!nm) continue;
      var arr = m[1] === "AUDIO" ? out.audio : out.subs;
      if (arr.indexOf(nm[1]) === -1) arr.push(nm[1]);
    }
    return out;
  }

  // Master icindeki en yuksek goruntu yuksekligi (orn. stray "Auto"
  // master'lar 3840x2160 varyanti da tasiyabiliyor).
  function masterMaxHeight(txt) {
    var best = 0;
    var re = /RESOLUTION=\d+x(\d+)/g;
    var m;
    while ((m = re.exec(String(txt || ""))) !== null) {
      var h = parseInt(m[1], 10) || 0;
      if (h > best) best = h;
    }
    return best;
  }

  // Auto master icinde 2160p varyant varsa kaynak 4K sayilir.
  function rankOf(it) {
    if (it && it.maxH >= 2160) return 5;
    return qRank(it && it.q);
  }

  function cleanLang(l) {
    return String(l || "").replace(/^\s*\d+[\.\)]\s*/, "").trim();
  }

  function isOriginalLang(l) {
    return /english|original|multi/i.test(String(l || ""));
  }

  function baseLang(l) {
    return cleanLang(l).toLowerCase().replace(/\s+sub$/, "").trim();
  }

  function isHiddenLang(l) {
    var b = baseLang(l);
    if (!b) return false;
    for (var i = 0; i < HIDE_LANGS.length; i++) {
      var h = HIDE_LANGS[i];
      if (b === h) return true;
      if (b.length >= 4 && h.indexOf(b) !== -1) return true;
      if (h.length >= 4 && b.indexOf(h) !== -1) return true;
    }
    return false;
  }

  function listPreview(arr, max) {
    arr = arr || [];
    if (arr.length <= max) return arr.join(", ");
    return arr.slice(0, max).join(", ") + " +" + (arr.length - max);
  }

  function vidboltStreams(tmdbId, isTv, s, e) {
    var qs = "type=" + (isTv ? "tv" : "movie") + "&id=" + tmdbId + (isTv ? "&season=" + s + "&episode=" + e : "");

    // Ham kaynaklar: her biri bir oynatma URL'i + varsa master icindeki ses/altyazi listesi.
    // Tum sunucu sonuclari URL ile tekilestirilir; sunucu adi sonucun kendi
    // alanindan, yoksa prefer parametresinden alinir.
    function collect(results) {
      var out = [], seen = {};
      (results || []).forEach(function (res, ri) {
        if (!res || !res.ok || !res.v) return;
        var j = res.v;
        var srv = (((j || {}).stream || {}).server || (ri === 0 ? "" : PREFERS[ri - 1]) || "");
        (((j || {}).stream || {}).sources || []).forEach(function (x) {
          if (!x || !x.url || seen[x.url]) return;
          seen[x.url] = true;
          var mi = mediaInfoFromMaster(x.master || "");
          var q = String(x.quality || x.name || "").trim() || "Auto";
          var kind = String(x.kind || "hls").toLowerCase();
          var lang = cleanLang(x.language);
          if (!lang && mi.audio.length) lang = cleanLang(mi.audio[0]);
          out.push({
            url: x.url,
            q: q,
            kind: kind,
            lang: lang,
            audio: mi.audio,
            subs: mi.subs,
            server: srv,
            maxH: masterMaxHeight(x.master || ""),
            i: out.length
          });
        });
      });
      return out;
    }

    function toStream(it) {
      var multi = it.audio.length > 1;
      var dispAudio = (it.audio || []).filter(function (a) { return !isHiddenLang(a); });
      var dispSubs = (it.subs || []).filter(function (s) { return !isHiddenLang(s); });
      var meta = [];
      if (multi) meta.push("ses: " + listPreview(dispAudio, 8));
      else if (dispAudio.length === 1 && it.lang && it.lang.toLowerCase() !== cleanLang(dispAudio[0]).toLowerCase()) {
        meta.push("ses: " + cleanLang(dispAudio[0]));
      }
      if (dispSubs.length) meta.push("altyazi: " + listPreview(dispSubs, 6));
      var isAuto4k = /^auto$/i.test(String(it.q || "")) && it.maxH >= 2160;
      var label = isAuto4k ? "Auto 4K" : it.q;
      return {
        name: "PopWatch - " + (multi ? "Cok Sesli " : (it.lang ? it.lang + " " : "")) + label,
        title: "",
        _suffix: label + (multi || !it.lang ? "" : " " + it.lang) +
          " [" + (it.kind === "mp4" ? "MP4" : "HLS") + (it.server ? " - " + it.server : "") + "]" +
          (meta.length ? " | " + meta.join(" | ") : "") +
          (multi ? " | oynaticidan ses dili secilebilir" : "") +
          (isAuto4k ? " | 2160p varyanti dahil" : ""),
        url: it.url,
        quality: isAuto4k ? "4K" : it.q,
        isM3u8: it.kind !== "mp4",
        type: it.kind === "mp4" ? "mp4" : "hls",
        headers: { Referer: VIDBOLT + "/", "User-Agent": UA },
        subtitles: [],
        provider: "popwatch"
      };
    }

    function build(items) {
      // Gizlenecek diller: tek dilli linklerden HIDE_LANGS listesindekileri cikar.
      // Cok sesli master'lar korunur (icinde baska diller de var).
      var visible = items.filter(function (x) {
        return x.audio.length > 1 || !isHiddenLang(x.lang);
      });
      if (visible.length) items = visible;

      // Sadece 1080p ve ustu (Auto korunur; 480/720 elenir).
      var high = items.filter(function (x) {
        return /^auto$/i.test(String(x.q || "")) || qRank(x.q) >= 3;
      });
      if (high.length) items = high;

      // 1) Master'inda birden fazla ses parcasi olan kaynak varsa TEK link yeter:
      //    dublaj secimi oynaticinin "ses parcalari" menusunden yapilir.
      //    Istisna: icinde 2160p varyanti olan Auto master'lar (orn. stray)
      //    ayrica link olarak eklenir; cok sesli kaynaklar genellikle 1080p'de
      //    kaliyor, 4K varyanti sadece bu Auto master'larda goruluyor.
      var multi = items.filter(function (x) { return x.audio.length > 1; });
      if (multi.length) {
        multi.sort(function (a, b) {
          var d = rankOf(b) - rankOf(a);
          if (d) return d;
          return b.audio.length - a.audio.length;
        });
        var bestMulti = toStream(multi[0]);
        var outMulti = [bestMulti];
        var seenOut = {};
        seenOut[multi[0].url] = true;
        items.filter(function (x) {
          return /^auto$/i.test(String(x.q || "")) && x.maxH >= 2160 && !seenOut[x.url];
        }).sort(function (a, b) {
          var d = (b.maxH || 0) - (a.maxH || 0);
          if (d) return d;
          return a.i - b.i;
        }).forEach(function (x) {
          if (seenOut[x.url]) return;
          seenOut[x.url] = true;
          outMulti.push(toStream(x));
        });
        return outMulti;
      }

      // 2) Tek link modu: cok sesli kaynak yoksa en iyi (tercihen orijinal) link.
      if (SINGLE_LINK) {
        var one = items.slice().sort(function (a, b) {
          var ea = isOriginalLang(a.lang) ? 0 : 1, eb = isOriginalLang(b.lang) ? 0 : 1;
          if (ea !== eb) return ea - eb;
          return rankOf(b) - rankOf(a);
        })[0];
        return one ? [toStream(one)] : [];
      }

      // 3) Dil basina tek link (en iyi kalite); orijinal dil ilk sirada.
      var byLang = {}, order = [];
      items.forEach(function (it) {
        var key = (it.lang || "original").toLowerCase();
        if (!byLang[key]) { byLang[key] = it; order.push(key); return; }
        var cur = byLang[key];
        var d = rankOf(it) - rankOf(cur);
        if (d > 0 || (d === 0 && cur.kind === "mp4" && it.kind !== "mp4")) byLang[key] = it;
      });
      var picked = order.map(function (k) { return byLang[k]; });
      picked.sort(function (a, b) {
        var ea = isOriginalLang(a.lang) ? 0 : 1, eb = isOriginalLang(b.lang) ? 0 : 1;
        if (ea !== eb) return ea - eb;
        var d = rankOf(b) - rankOf(a);
        if (d) return d;
        return a.i - b.i;
      });
      return picked.slice(0, MAX_STREAMS).map(toStream);
    }

    // Token bir kez alinir; varsayilan resolve + tum prefer sunuculari ayni
    // token'la paralel denenir, sonuclar tek listede birlestirilir.
    return vidboltFetchToken(isTv, tmdbId, s, e).then(function (tok) {
      var tasks = [vidboltResolve(qs, tok)];
      PREFERS.forEach(function (p) { tasks.push(vidboltResolve(qs + "&prefer=" + p, tok)); });
      return pAll(tasks);
    }).then(function (results) {
      return build(collect(results));
    });
  }

  // --- VixSrc backend (yedek) ------------------------------------------------

  function grab(block, key) {
    var m = block.match(new RegExp("['\"]?" + key + "['\"]?\\s*:\\s*'([^']+)'"));
    if (m) return m[1];
    m = block.match(new RegExp("['\"]?" + key + "['\"]?\\s*:\\s*\"([^\"]+)\""));
    if (m) return m[1];
    m = block.match(new RegExp("['\"]?" + key + "['\"]?\\s*:\\s*([0-9]+)"));
    return m ? m[1] : "";
  }

  function parseEmbed(html) {
    var i = String(html || "").indexOf("masterPlaylist");
    var seg = i >= 0 ? String(html).slice(i, i + 700) : "";
    return { url: grab(seg, "url"), token: grab(seg, "token"), expires: grab(seg, "expires"), asn: grab(seg, "asn") };
  }

  function parseSubTracks(master) {
    var lines = String(master || "").split("\n");
    var out = [], seen = {};
    lines.forEach(function (ln) {
      if (ln.indexOf("TYPE=SUBTITLES") < 0) return;
      var name = (ln.match(/NAME="([^"]+)"/) || [])[1] || "";
      var uri = (ln.match(/URI="([^"]+)"/) || [])[1] || "";
      if (!uri) return;
      var key = (name || uri).toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      out.push({ lang: name || "und", uri: uri });
    });
    return out;
  }

  function subVttUrl(sub) {
    return fetchTimeout(sub.uri, { headers: { "User-Agent": UA, Accept: "*/*" } })
      .then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; })
      .then(function (txt) {
        var m = String(txt || "").match(/https?:\/\/[^\s"']+/);
        return m ? { url: m[0], lang: sub.lang } : null;
      });
  }

  function parseAudioTracks(master) {
    var lines = String(master || "").split("\n");
    var out = [], seen = {};
    lines.forEach(function (ln) {
      if (ln.indexOf("TYPE=AUDIO") < 0) return;
      var name = (ln.match(/NAME="([^"]+)"/) || [])[1] || "";
      if (!name) return;
      var k = name.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      out.push(name);
    });
    return out;
  }

  function masterCodec(master) {
    var lines = String(master || "").split("\n"), bestH = -1, bestLine = "", curLine = "", i;
    for (i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (line.indexOf("#EXT-X-STREAM-INF") === 0) {
        curLine = line;
      } else if (line && line.charAt(0) !== "#" && curLine) {
        var m = curLine.match(/RESOLUTION=\d+x(\d+)/);
        var h = m ? parseInt(m[1], 10) : 0;
        if (h >= bestH) { bestH = h; bestLine = curLine; }
        curLine = "";
      }
    }
    var cds = ((bestLine.match(/CODECS="([^"]+)"/i) || [])[1] || "").toLowerCase();
    var dv = /dvh[1e]|dvhe|dav1/.test(cds) ? "DV" : "";
    var v = dv ? "HEVC" : (/hvc1|hev1|hevc/.test(cds) ? "HEVC" : (/avc1|avc3|avc/.test(cds) ? "H.264" : (/av01/.test(cds) ? "AV1" : "")));
    var rng = (bestLine.match(/VIDEO-RANGE=([A-Z0-9]+)/i) || [])[1] || "";
    var hdr = !dv && /^(PQ|HLG)$/i.test(rng) ? "HDR" : "";
    return [v, dv || hdr].filter(function (x) { return !!x; }).join(" ");
  }

  function vixsrcStreams(tmdbId, isTv, s, e) {
    var pageUrl = isTv ? VIXSRC + "/tv/" + tmdbId + "/" + s + "/" + e : VIXSRC + "/movie/" + tmdbId;
    var apiUrl = VIXSRC + "/api/" + (isTv ? "tv/" + tmdbId + "/" + s + "/" + e : "movie/" + tmdbId);
    return fetchTimeout(apiUrl, { headers: { "User-Agent": UA, Accept: "application/json", Referer: pageUrl } })
      .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
      .then(function (j) {
        if (!j || !j.src) return [];
        var embedUrl = j.src.indexOf("http") === 0 ? j.src : VIXSRC + j.src;
        var lang = (embedUrl.match(/lang=([a-z]{2})/) || [])[1] || "en";
        return fetchTimeout(embedUrl, { headers: { "User-Agent": UA, Accept: "text/html", Referer: pageUrl } })
          .then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; })
          .then(function (html) {
            var mp = parseEmbed(html);
            if (!mp.url) return [];
            // Eski "&h=1" parametresi artik 403 veriyor; token/expires encode
            // edilir, varsa asn eklenir (vixsrc.js ile ayni kurulus).
            var sep = mp.url.indexOf("?") >= 0 ? "&" : "?";
            var playlistUrl = mp.url + sep + "token=" + encodeURIComponent(mp.token) + "&expires=" + encodeURIComponent(mp.expires);
            if (mp.asn) playlistUrl += "&asn=" + encodeURIComponent(mp.asn);
            playlistUrl += "&lang=" + encodeURIComponent(lang);
            return fetchTimeout(playlistUrl, { headers: { "User-Agent": UA, Accept: "*/*", Referer: embedUrl } })
              .then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; })
              .then(function (master) {
                if (!master || master.indexOf("#EXTM3U") !== 0) return [];
                var maxH = 0;
                (master.match(/RESOLUTION=\d+x(\d+)/g) || []).forEach(function (rs) {
                  var h = Number((rs.match(/(\d+)$/) || [])[1]) || 0;
                  if (h > maxH) maxH = h;
                });
                var q = qualityFromHeight(maxH);
                var vtag = masterCodec(master);
                var audios = parseAudioTracks(master).slice(0, 4);
                var subTracks = parseSubTracks(master).slice(0, MAX_SUBS).map(subVttUrl);
                return pAll(subTracks).then(function (subsRes) {
                  var subs = subsRes.filter(function (x) { return x.ok && x.v; }).map(function (x) { return x.v; });
                  var langs = subs.map(function (x) { return x.lang; });
                  var parts = [q + (vtag ? " " + vtag : "") + " [HLS]"];
                  if (audios.length) parts.push("ses: " + audios.join(", "));
                  if (langs.length) parts.push("altyazi: " + langs.slice(0, 6).join(", ") + (langs.length > 6 ? " +" + (langs.length - 6) : ""));
                  return [{
                    name: "PopWatch - " + q + (vtag ? " " + vtag : ""),
                    title: "",
                    _suffix: parts.join(" | "),
                    url: playlistUrl,
                    quality: q,
                    isM3u8: true,
                    type: "hls",
                    headers: { Referer: VIXSRC + "/", "User-Agent": UA },
                    subtitles: subs,
                    provider: "popwatch"
                  }];
                });
              });
          });
      });
  }

  // --- Cinezo backend (Jennifer 4K) -----------------------------------------
  // Cinezo embed'i punkflix.net JSON'ini kullanir: quality.resolution
  // (orn. "3840x2024") + stream.hls (imzali, ~4 saat gecerli). HLS ve
  // segmentler yalnizca Referer: player.cinezo.live/embed/... ile acilir;
  // baska referer'ler 403 doner, bu yuzden stream header'ina embed adresi
  // yazilir. URL secimi cinezo oynaticisiyla ayni siradadir:
  // direct_playable ise original, yoksa hls > remux > original.

  var CZ_LANGS = {
    eng: "English", en: "English", hin: "Hindi", hi: "Hindi", tam: "Tamil", ta: "Tamil",
    tel: "Telugu", te: "Telugu", mal: "Malayalam", ml: "Malayalam", kan: "Kannada", kn: "Kannada",
    ben: "Bengali", bn: "Bengali", mar: "Marathi", mr: "Marathi", pan: "Punjabi", pa: "Punjabi",
    urd: "Urdu", ur: "Urdu", ara: "Arabic", ar: "Arabic", tur: "Turkish", tr: "Turkish",
    spa: "Spanish", es: "Spanish", fra: "French", fre: "French", fr: "French",
    deu: "German", ger: "German", de: "German", ita: "Italian", it: "Italian",
    rus: "Russian", ru: "Russian", jpn: "Japanese", ja: "Japanese", kor: "Korean", ko: "Korean",
    zho: "Chinese", chi: "Chinese", zh: "Chinese", por: "Portuguese", pt: "Portuguese",
    ind: "Indonesian", id: "Indonesian", nld: "Dutch", nl: "Dutch", pol: "Polish", pl: "Polish",
    ces: "Czech", cs: "Czech", dan: "Danish", da: "Danish", fin: "Finnish", fi: "Finnish",
    nor: "Norwegian", no: "Norwegian", swe: "Swedish", sv: "Swedish", gre: "Greek", ell: "Greek", el: "Greek",
    heb: "Hebrew", he: "Hebrew", tha: "Thai", th: "Thai", vie: "Vietnamese", vi: "Vietnamese",
    msa: "Malay", ms: "Malay", tgl: "Tagalog", fil: "Filipino", und: "Original"
  };

  function czLangName(code) {
    var c = String(code || "").trim().toLowerCase();
    if (CZ_LANGS[c]) return CZ_LANGS[c];
    if (!c) return "und";
    return c.charAt(0).toUpperCase() + c.slice(1);
  }

  function qualityFromResolution(res) {
    var m = String(res || "").match(/(\d+)x(\d+)/);
    if (!m) return "Auto";
    var w = parseInt(m[1], 10) || 0;
    var h = parseInt(m[2], 10) || 0;
    if (w >= 3840 || h >= 2160) return "4K";
    if (w >= 2560 || h >= 1440) return "1440p";
    if (w >= 1920 || h >= 1080) return "1080p";
    if (w >= 1280 || h >= 720) return "720p";
    if (w >= 854 || h >= 480) return "480p";
    return "360p";
  }

  function cinezoStreams(tmdbId, isTv, s, e) {
    var embedRef = CINEZO + "/embed/" + (isTv ? "tv/" + tmdbId + "/" + s + "/" + e : "movie/" + tmdbId);
    var apiUrl = PUNKFLIX + (isTv ? "/tv/" + tmdbId + "/" + s + "/" + e : "/movie/" + tmdbId) + ".json";
    return fetchTimeout(apiUrl, {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: embedRef }
    }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; }).then(function (j) {
      if (!j) return [];
      var st = j.stream || {};
      var url = (j.direct_playable ? st.original : "") || st.hls || st.remux || st.original || j.url || ((j.source || {}).url) || "";
      if (!url) return [];

      var qual = j.quality || {};
      var q = qualityFromResolution(qual.resolution);
      var codec = String(qual.video_codec || "").toLowerCase();
      var vtag = /h264|avc/.test(codec) ? "H.264" : (/h265|hevc/.test(codec) ? "HEVC" : (/av1/.test(codec) ? "AV1" : ""));
      var hdr = String(qual.hdr || "").trim();
      var hdrTag = hdr && !/^sdr$/i.test(hdr) ? hdr : "";
      var isHls = /\.m3u8($|\?)/.test(url);

      // Ses dilleri (ayni dilin farkli kodekleri tek kayitta birlesir).
      var audioNames = [], seenAu = {};
      ((j.audio || [])).forEach(function (a) {
        if (!a || !a.language) return;
        var nm = czLangName(a.language);
        var k = nm.toLowerCase();
        if (seenAu[k]) return;
        seenAu[k] = true;
        audioNames.push(nm);
      });

      var subs = [], subLangs = [], seenSub = {}, seenLang = {};
      ((j.subtitles || [])).forEach(function (x) {
        if (subs.length >= MAX_SUBS) return;
        if (!x || !x.url || !/^https?:\/\//i.test(x.url) || seenSub[x.url]) return;
        seenSub[x.url] = true;
        var nm = czLangName(x.language || x.lang || "");
        subs.push({ url: x.url, lang: nm });
        var k = nm.toLowerCase();
        if (!seenLang[k]) { seenLang[k] = true; subLangs.push(nm); }
      });

      var p0 = q;
      if (vtag) p0 += " " + vtag;
      if (hdrTag) p0 += " " + hdrTag;
      p0 += " [" + (isHls ? "HLS" : "MP4") + " - cinezo]";
      var parts = [p0];
      if (audioNames.length) parts.push("ses: " + listPreview(audioNames, 8));
      if (subLangs.length) parts.push("altyazi: " + listPreview(subLangs, 6));
      if (audioNames.length > 1) parts.push("oynaticidan ses dili secilebilir");

      return [{
        name: "PopWatch - Cinezo " + q + (hdrTag ? " " + hdrTag : ""),
        title: "",
        _suffix: parts.join(" | "),
        url: url,
        quality: q,
        isM3u8: isHls,
        type: isHls ? "hls" : "mp4",
        headers: { Referer: embedRef, "User-Agent": UA },
        subtitles: subs,
        provider: "popwatch"
      }];
    }, function () { return []; });
  }

  // --- Ana akis --------------------------------------------------------------

  function applyDisplay(streams, display) {
    (streams || []).forEach(function (st) {
      st.title = display + "\n" + (st._suffix || "");
      delete st._suffix;
    });
    return streams || [];
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    var tag = "[popwatch]";
    var isTv = mediaType === "tv";
    var s = season || 1;
    var e = episode || 1;

    function makeDisplay(info) {
      var display = "";
      if (info && info.title) display = info.title + (info.year ? " (" + info.year + ")" : "");
      if (!display) display = "TMDB " + tmdbId;
      if (isTv) display += " S" + (s < 10 ? "0" + s : s) + "E" + (e < 10 ? "0" + e : e);
      return display;
    }

    // TMDB, Cinezo, VidBolt ve VixSrc ayni anda baslar; hicbiri digerinin
    // sonucunu beklemez. Cinezo (Jennifer 4K) ve VidBolt sonuclari kalite
    // sirasina gore birlestirilir (ayni kalitede cinezo once); ikisi de bos
    // kalirsa aramada calisan VixSrc sonucu alinir. Toplam sure en yavas
    // zincirin suresidir (ardisik toplam degil), boylece yavas baglantida
    // bile Nuvio'nun 60 sn plugin siniri asilmaz.
    var displayP = tmdbLookup(tmdbId, mediaType).then(makeDisplay, function () { return makeDisplay(null); });
    var czP = cinezoStreams(tmdbId, isTv, s, e).catch(function () { return []; });
    var vbP = vidboltStreams(tmdbId, isTv, s, e).catch(function () { return []; });
    var vxP = vixsrcStreams(tmdbId, isTv, s, e).catch(function () { return []; });

    return czP.then(function (cz) {
      return vbP.then(function (vb) {
        var czArr = cz || [], vbArr = vb || [];
        if (czArr.length || vbArr.length) {
          var merged = [], seenUrl = {};
          czArr.concat(vbArr).forEach(function (st) {
            if (st && st.url && !seenUrl[st.url]) { seenUrl[st.url] = true; merged.push(st); }
          });
          merged = merged.map(function (st, i) { return { st: st, i: i }; }).sort(function (a, b) {
            var d = qRank(b.st.quality) - qRank(a.st.quality);
            if (d) return d;
            return a.i - b.i;
          }).map(function (x) { return x.st; });
          return displayP.then(function (display) { return applyDisplay(merged, display); });
        }
        return vxP.then(function (vx) {
          return displayP.then(function (display) { return applyDisplay(vx || [], display); });
        });
      });
    }).then(function (out) {
      // Siralama vidboltStreams/build icinde yapilir (orijinal dil + kalite).
      out = out.slice(0, MAX_STREAMS);
      console.log(tag + " Found " + out.length + " streams");
      return out;
    }).catch(function (err) {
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
