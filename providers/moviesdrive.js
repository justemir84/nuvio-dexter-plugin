/**
 * moviesdrive - MoviesDrive provider for Nuvio
 * Flow: TMDB -> MoviesDrive WordPress search -> post -> mdrive archive
 *       -> HubCloud -> gamerxyt hubcloud.php -> gpdl (10Gbps) worker
 *       -> cryptonewz dl.php -> dogrudan dosya linki (Google/R2).
 * Domain sik degisir: remote aday + aday listesi wp-json ile dogrulanir
 * (bayat remote domainin olu BASE'e dusmesi engellendi).
 * Codec/dil bilgisi post basligi + HubCloud dosya adindan alinir; dil
 * bilgisi yok ama dublaj/multi isareti varsa "Multi Language" yazilir.
 * Hermes-safe: Promise chains only, no async/await, no generators, no deps.
 */
(function () {
  "use strict";

  // MoviesDrive alan adi sik degisiyor. Ilk calisan adres otomatik secilir.
  // NOT: Uzaktaki domains.json bayatlayabiliyor (olu domain donuyor); bu
  // yuzden remote aday da digerleri gibi dogrulanir, gecemezse aday listesi
  // denenir. Onceden dogrulama gecemeyen remote, olu BASE'e dusup tum
  // adaylari atliyordu.
  var BASE = "https://new6.moviesdrive.cyou";
  var DOMAINS_URL = "https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json";
  function fetchLatestDomain() {
    return fetchTimeout(DOMAINS_URL, { headers: headers(BASE + "/", "application/json") }, 7000).then(function (res) {
      return res.ok ? res.json() : null;
    }, function () { return null; }).then(function (data) {
      return data && data.moviesdrive ? String(data.moviesdrive).replace(/\/+$/, "") : "";
    }, function () { return ""; });
  }
  var BASE_CANDIDATES = [
    "https://new6.moviesdrive.cyou",
    "https://new5.moviesdrive.cyou",
    "https://new7.moviesdrive.cyou",
    "https://new8.moviesdrive.cyou",
    "https://new1.moviesdrive.cyou",
    "https://moviesdrives.bid",
    "https://moviesdrives.mov",
    "https://moviedrive.org",
    "https://new6.moviesdrive.beer",
    "https://new7.moviesdrive.beer",
    "https://new8.moviesdrive.beer",
    "https://new9.moviesdrive.beer",
    "https://new10.moviesdrive.beer",
    "https://new3.moviesdrive.beer",
    "https://new2.moviesdrive.beer",
    "https://new1.moviesdrive.beer"
  ];
  var baseReady = false;
  var TMDB_KEY = "90b2cae8d7161e8ba0f3836240d7d352";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  var TIMEOUT = 12000;
  var MAX_MOVIE_LINKS = 7;
  var MAX_TV_GROUPS = 5;

  var LANG_NAMES = {
    hindi: "Hindi",
    english: "English",
    tamil: "Tamil",
    telugu: "Telugu",
    kannada: "Kannada",
    malayalam: "Malayalam",
    korean: "Korean",
    japanese: "Japanese",
    spanish: "Spanish",
    french: "French",
    german: "German",
    arabic: "Arabic",
    urdu: "Urdu",
    punjabi: "Punjabi",
    bengali: "Bengali",
    marathi: "Marathi",
    gujarati: "Gujarati",
    chinese: "Chinese",
    italian: "Italian",
    russian: "Russian",
    turkish: "Turkish",
    dutch: "Dutch",
    portuguese: "Portuguese"
  };

  function headers(referer, accept) {
    var h = {
      "User-Agent": UA,
      "Accept": accept || "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    };
    if (referer) h["Referer"] = referer;
    return h;
  }

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || TIMEOUT;
    var timer = null;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), timeoutPromise]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function fetchText(url, referer) {
    return fetchTimeout(url, { headers: headers(referer) }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status + " " + url);
      return res.text();
    });
  }

  function fetchJson(url, referer) {
    return fetchTimeout(url, {
      headers: headers(referer, "application/json, text/plain, */*")
    }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status + " " + url);
      return res.json();
    });
  }

  // Yonlendirme sonrasi gercek adresi de dondurur (pixel/dl.php icin gerekli).
  function fetchPage(url, referer) {
    return fetchTimeout(url, { headers: headers(referer) }).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status + " " + url);
      return res.text().then(function (text) {
        return { text: text, url: res.url || url };
      });
    });
  }

  function originOf(url) {
    var m = String(url || "").match(/^(https?:\/\/[^\/]+)/i);
    return m ? m[1] : "";
  }

  // Alan adini dogrula: wp-json yaniti dizi olmali. Yönlendirme varsa
  // gercek (final) origin'i dondurur.
  function tryDomain(candidate) {
    var url = candidate + "/wp-json/wp/v2/posts?per_page=1&_fields=link";
    return fetchTimeout(url, {
      headers: headers(candidate + "/", "application/json, text/plain, */*")
    }, 7000).then(function (res) {
      if (!res.ok) return null;
      return res.text().then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { return null; }
        if (!Array.isArray(data)) return null;
        var link = data[0] && data[0].link;
        return originOf(res.url) || originOf(link) || candidate;
      });
    }, function () { return null; });
  }

  // Alan adi degistiginde yonlendirmeyi takip edip BASE'i gunceller.
  function resolveBase() {
    if (baseReady) return Promise.resolve(BASE);

    return fetchLatestDomain().then(function (remote) {
      var ordered = [];
      function push(c) {
        c = String(c || "").replace(/\/+$/, "");
        if (c && ordered.indexOf(c) === -1) ordered.push(c);
      }
      push(remote);
      BASE_CANDIDATES.forEach(push);
      var chain = Promise.resolve(null);
      ordered.forEach(function (candidate) {
        chain = chain.then(function (found) {
          if (found) return found;
          return tryDomain(candidate);
        });
      });
      return chain;
    }).then(function (found) {
      if (found) BASE = found;
      baseReady = true;
      console.log("[MoviesDrive] Base " + BASE);
      return BASE;
    });
  }

  function codePointToString(cp) {
    if (cp <= 0xFFFF) return String.fromCharCode(cp);
    cp -= 0x10000;
    return String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
  }

  function decodeEntities(s) {
    s = String(s || "");
    s = s.replace(/&#x([0-9a-f]+);/gi, function (_, h) {
      return codePointToString(parseInt(h, 16));
    });
    s = s.replace(/&#(\d+);/g, function (_, d) {
      return codePointToString(parseInt(d, 10));
    });
    var map = {
      amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
      ndash: "-", mdash: "-", hellip: "...", rsquo: "'", lsquo: "'",
      ldquo: '"', rdquo: '"'
    };
    return s.replace(/&([a-z]+);/gi, function (m, n) {
      var v = map[n.toLowerCase()];
      return v === undefined ? m : v;
    });
  }

  function stripTags(html) {
    return decodeEntities(String(html || "").replace(/<[^>]*>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
  }

  function htmlToLines(html) {
    var s = String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<hr\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|h[1-6]|li|tr|td|section|article|header|footer)>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
    s = decodeEntities(s).replace(/\u00a0/g, " ");
    return s.split(/\r?\n/).map(function (line) {
      return line.replace(/\s+/g, " ").trim();
    }).filter(function (line) { return line; });
  }

  function lastLineBefore(html, index) {
    var start = Math.max(0, index - 1400);
    var lines = htmlToLines(html.substring(start, index));
    return lines.length ? lines[lines.length - 1] : "";
  }

  function extractTitle(html) {
    var m = String(html || "").match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return m ? stripTags(m[1]) : "";
  }

  function normalize(s) {
    s = decodeEntities(s).toLowerCase();
    s = s.replace(/[isişğüöçâîû]/g, function (ch) {
      var map = { i: "i", s: "s", "ş": "s", "ğ": "g", "ü": "u", "ö": "o", "ç": "c", "â": "a", "î": "i", "û": "u" };
      return map[ch] || ch;
    });
    s = s.replace(/&/g, " and ").replace(/['’`]/g, "");
    return s.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  }

  function pad2(n) {
    n = parseInt(n, 10) || 0;
    return (n < 10 ? "0" : "") + n;
  }

  function yearOf(title) {
    var s = String(title || "");
    var m = s.match(/\((19|20)\d{2}\)/);
    if (m) return parseInt(m[0].replace(/[^\d]/g, ""), 10);
    m = s.match(/\b(19|20)\d{2}\b/);
    return m ? parseInt(m[0], 10) : 0;
  }

  function seasonNumbers(title) {
    var s = String(title || "").toLowerCase();
    var out = [];
    var m;

    var re = /season\s*(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?/g;
    while ((m = re.exec(s)) !== null) {
      var a = parseInt(m[1], 10);
      var b = m[2] ? parseInt(m[2], 10) : a;
      if (b < a) { var tmp = a; a = b; b = tmp; }
      for (var i = a; i <= b && i <= a + 25; i++) out.push(i);
    }

    re = /\bs(\d{1,2})\s*e\d{1,3}\b/g;
    while ((m = re.exec(s)) !== null) out.push(parseInt(m[1], 10));

    re = /\bs(\d{1,2})\b/g;
    while ((m = re.exec(s)) !== null) out.push(parseInt(m[1], 10));

    var seen = [];
    return out.filter(function (v) {
      if (!v || seen.indexOf(v) !== -1) return false;
      seen.push(v);
      return true;
    });
  }

  function detectQuality(s) {
    s = String(s || "").toLowerCase();
    // Once acik bir "1080p" varsa "UHD BluRay" gibi kaynak etiketleri
    // cozunurlugu yanlislikla 4K'ya cekmemeli.
    var m = s.match(/\b(2160|1440|1080|720|480)p\b/);
    if (m) {
      if (m[1] === "2160") return "4K";
      if (m[1] === "1440") return "2K";
      return m[1] + "p";
    }
    if (/2160|4k|uhd/.test(s)) return "4K";
    if (/1440|2k/.test(s)) return "2K";
    if (/1080|fhd/.test(s)) return "1080p";
    if (/720|hd/.test(s)) return "720p";
    if (/480/.test(s)) return "480p";
    return "Auto";
  }

  function qualityRank(q) {
    q = String(q || "").toLowerCase();
    if (q === "auto") return 2.5;
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1440|2k/.test(q)) return 4;
    if (/1080|fhd/.test(q)) return 3;
    if (/720|hd/.test(q)) return 2;
    if (/480/.test(q)) return 1;
    return 0;
  }

  function parseSize(s) {
    var m = String(s || "").match(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)\b/i);
    return m ? m[1].replace(",", ".") + " " + m[2].toUpperCase() : "";
  }

  function sizeInMb(s) {
    var m = String(s || "").match(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)\b/i);
    if (!m) return 0;
    var n = parseFloat(m[1].replace(",", "."));
    var unit = m[2].toUpperCase();
    if (unit === "TB") return n * 1024 * 1024;
    if (unit === "GB") return n * 1024;
    return n;
  }

  function parseLangs(s) {
    var raw = String(s || "");
    var out = [];
    var re = /\b(hindi|english|tamil|telugu|kannada|malayalam|korean|japanese|spanish|french|german|arabic|urdu|punjabi|bengali|marathi|gujarati|chinese|italian|russian|turkish|dutch|portuguese)\b/gi;
    var m;
    while ((m = re.exec(raw)) !== null) {
      var name = LANG_NAMES[m[1].toLowerCase()];
      if (name && out.indexOf(name) === -1) out.push(name);
    }
    // Belirli diller bulunamadiysa ama dublaj/multi bilgisi varsa genel etiket.
    if (!out.length && /\b(?:multi|dual)\b/i.test(raw) && /\b(?:audio|language|dubbed|subtitles?)\b/i.test(raw)) {
      return "Multi Language";
    }
    return out.join(", ");
  }

  function detectSource(s) {
    var lower = String(s || "").toLowerCase();
    if (/\bremux\b/.test(lower)) return "REMUX";
    if (/\buhd\b/.test(lower) && /\bblu[.\s-]?ray\b/.test(lower)) return "UHD BluRay";
    if (/\bblu[.\s-]?ray\b/.test(lower)) return "BluRay";
    if (/\bweb[.\s-]?dl\b/.test(lower)) return "WEB-DL";
    if (/\bweb[.\s-]?rip\b/.test(lower)) return "WEBRip";
    if (/\bhdtv\b/.test(lower)) return "HDTV";
    if (/\bhd[.\s-]?rip\b/.test(lower)) return "HDRip";
    if (/\bdvd(?:rip|scr)?\b/.test(lower)) return "DVD";
    if (/\bhdcam\b|\bcam\b/.test(lower)) return "CAM";
    if (/\bhq[.\s-]?rip\b/.test(lower)) return "HQ Rip";
    return "";
  }

  function detectCodec(s) {
    var lower = String(s || "").toLowerCase();
    if (/\bav1\b/.test(lower)) return "AV1";
    if (/\b(?:h[.\s-]?265|hevc)\b/.test(lower) || /\bx[.\s-]?265\b/.test(lower)) return "H.265";
    if (/\b(?:h[.\s-]?264|avc)\b/.test(lower) || /\bx[.\s-]?264\b/.test(lower)) return "H.264";
    return "";
  }

  function detectBitDepth(s) {
    var lower = String(s || "").toLowerCase();
    return /\bhi10\b|\b10[.\s-]?bit\b/.test(lower) ? "10-bit" : "";
  }

  function detectHdr(s) {
    var lower = String(s || "").toLowerCase();
    var tags = [];
    if (/\b(?:dolby[\s-]*vision|dovi|dv)\b/.test(lower)) tags.push("Dolby Vision");
    if (/\bhdr[\s-]*10\s*\+/.test(lower) || /\bhdr[\s-]*10\s*plus\b/.test(lower)) tags.push("HDR10+");
    else if (/\bhdr[\s-]*10\b/.test(lower)) tags.push("HDR10");
    else if (/\bhdr\b/.test(lower)) tags.push("HDR");
    if (/\bhlg\b/.test(lower)) tags.push("HLG");
    if (!tags.length && /\bsdr\b/.test(lower)) tags.push("SDR");
    return tags.join(" / ");
  }

  function detectAudio(s) {
    var lower = String(s || "").toLowerCase();
    var codec = "";
    if (/\btrue\s*hd\b/.test(lower)) codec = "TrueHD";
    else if (/\bdts[.\s-]*hd(?:[.\s-]*ma)?\b/.test(lower)) codec = "DTS-HD MA";
    else if (/\bdts\b/.test(lower)) codec = "DTS";
    else if (/\bddp(?:\s*\d+(?:\.\d+)?)?\b|\bdd\+|\be[.\s-]?ac[.\s-]?3\b/.test(lower)) codec = "DDP";
    else if (/\bdd\s*\d+(?:\.\d+)?\b|\bdd\b(?!p)|\bac[.\s-]?3\b/.test(lower)) codec = "DD";
    else if (/\baac\b/.test(lower)) codec = "AAC";
    else if (/\bflac\b/.test(lower)) codec = "FLAC";

    var channels = "";
    var cm = lower.match(/(?:^|[^\d])(7\.1|5\.1|2\.1|2\.0)(?!\d)/);
    if (cm) channels = cm[1];

    var parts = [];
    if (codec) parts.push(codec);
    if (channels) parts.push(channels);
    if (/\batmos\b/.test(lower)) parts.push("Atmos");
    return parts.join(" ");
  }

  function parseMeta(label, qualityOverride) {
    var s = String(label || "");
    var q = qualityOverride && qualityOverride !== "Auto" ? qualityOverride : detectQuality(s);
    return {
      quality: q,
      source: detectSource(s),
      codec: detectCodec(s),
      bitDepth: detectBitDepth(s),
      hdr: detectHdr(s),
      audio: detectAudio(s),
      size: parseSize(s),
      langs: parseLangs(s)
    };
  }

  function unionLangs(a, b) {
    var out = [];
    [a, b].forEach(function (s) {
      String(s || "").split(",").forEach(function (x) {
        x = x.trim();
        if (x && out.indexOf(x) === -1) out.push(x);
      });
    });
    return out.join(", ");
  }

  function mergeMeta(base, extra) {
    if (!extra) return base;
    return {
      quality: extra.quality && extra.quality !== "Auto" ? extra.quality : base.quality,
      source: extra.source || base.source,
      codec: extra.codec || base.codec,
      bitDepth: extra.bitDepth || base.bitDepth,
      hdr: extra.hdr || base.hdr,
      audio: extra.audio || base.audio,
      size: base.size || extra.size,
      langs: unionLangs(base.langs, extra.langs)
    };
  }

  function resolutionLabel(q) {
    return /^(?:4k|uhd)$/i.test(String(q || "")) ? "2160p" : String(q || "");
  }

  function shortHdr(hdr) {
    return String(hdr || "").replace(/Dolby Vision/g, "DV");
  }

  function cleanFileName(name) {
    name = stripTags(name).replace(/\s+/g, " ").trim();
    name = name.replace(/\s*[-–—:]?\s*\[[^\]]*moviesdrive[^\]]*\]\s*[-–—:]?\s*/gi, "");
    name = name.replace(/^\[\[[^\]]*\]\]\s*/, "");
    name = name.replace(/^[\]\s]+/, "");
    name = name.replace(/^copy\s+of\s+/i, "");
    name = name.replace(/\.{2,}/g, ".");
    return name;
  }

  // HubCloud dosya kartindan gercek dosya adi ve boyutunu cikarir.
  function parseHubMeta(html) {
    var s = String(html || "");
    var size = "";
    var m = s.match(/<[^>]*\bid=["']size["'][^>]*>([\s\S]*?)<\//i);
    if (m) size = parseSize(stripTags(m[1]));
    if (!size) {
      m = s.match(/file\s*size[^0-9]{0,40}([\d.,]+\s*(?:TB|GB|MB))/i);
      if (m) size = parseSize(m[1]);
    }

    var fileName = "";
    m = s.match(/<[^>]*\bclass=["'][^"']*\bcard-header\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|h[1-6])>/i);
    if (m) fileName = stripTags(m[1]);
    if (!fileName) {
      m = s.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (m) fileName = stripTags(m[1]);
    }
    fileName = cleanFileName(fileName);
    // pixel/dl.php ara sayfasinin basligi dosya adi degildir.
    if (/^hubcloud\b/i.test(fileName) || /link generator/i.test(fileName)) fileName = "";

    return {
      size: size,
      fileName: fileName,
      meta: fileName ? parseMeta(fileName, "Auto") : null
    };
  }

  // ---------------------------------------------------------------- TMDB

  function tmdbLookup(tmdbId, mediaType) {
    var type = mediaType === "tv" ? "tv" : "movie";
    var url = "https://api.themoviedb.org/3/" + type + "/" + encodeURIComponent(tmdbId) +
      "?api_key=" + TMDB_KEY + "&language=en-US&append_to_response=external_ids,alternative_titles";
    return fetchJson(url).then(function (d) {
      var alt = [];
      var altObj = d.alternative_titles || {};
      var list = altObj.titles || altObj.results || [];
      if (Array.isArray(list)) {
        list.forEach(function (item) {
          var t = item && (item.title || item.name);
          if (t && alt.indexOf(t) === -1) alt.push(t);
        });
      }
      return {
        title: d.name || d.title || d.original_name || d.original_title || "",
        originalTitle: d.original_name || d.original_title || "",
        year: (d.first_air_date || d.release_date || "").substring(0, 4),
        imdbId: (d.external_ids && d.external_ids.imdb_id) || "",
        totalSeasons: d.number_of_seasons || 1,
        altTitles: alt
      };
    });
  }

  // ------------------------------------------------------- site search

  function searchPosts(query) {
    var url = BASE + "/wp-json/wp/v2/posts?search=" + encodeURIComponent(query) +
      "&per_page=50&orderby=relevance&_fields=id,link,title,date";
    return fetchJson(url, BASE + "/").then(function (posts) {
      return Array.isArray(posts) ? posts : [];
    });
  }

  function queryWords(title) {
    var stop = { the: 1, a: 1, an: 1, of: 1, and: 1, or: 1, for: 1, to: 1, in: 1, on: 1, at: 1 };
    var words = normalize(title).split(" ").filter(function (w) {
      return w && !stop[w];
    });
    return words.length ? words : normalize(title).split(" ");
  }

  function scorePost(title, date, info, mediaType, season) {
    var postNorm = " " + normalize(title) + " ";
    var qNorm = normalize(info.title);
    if (!qNorm) return 0;

    var score = 0;
    if (postNorm.indexOf(" " + qNorm + " ") !== -1) {
      score += 100;
    } else {
      var qWords = queryWords(info.title);
      var pWords = postNorm.split(" ");
      var hits = 0;
      qWords.forEach(function (w) {
        if (pWords.indexOf(w) !== -1) hits++;
      });
      var cov = qWords.length ? hits / qWords.length : 0;
      if (cov < 0.6) return 0;
      score += Math.round(cov * 70);
    }

    var py = yearOf(title);
    var iy = parseInt(info.year, 10) || 0;
    if (py && iy) {
      if (py === iy) score += 40;
      else if (Math.abs(py - iy) <= 1) score += 15;
      else score -= 70;
    } else if (iy) {
      score += 5;
    }

    if (mediaType === "movie") {
      if (/\bseason\s*\d|\bs\d{1,2}\s*e\b|\bepisode\s*\d/i.test(title)) score -= 90;
      if (/\bseries\b|\btv show\b/i.test(title)) score -= 30;
    } else {
      var sn = seasonNumbers(title);
      var wanted = parseInt(season, 10) || 1;
      if (sn.length) {
        score += sn.indexOf(wanted) !== -1 ? 30 : -70;
      }
      if (/\bseason\b|\bseries\b|\bepisode\b|\bep\d+\b/i.test(title)) score += 10;
      if (/full movie/i.test(title)) score -= 60;
    }

    if (/web[- ]?dl|bluray|blu[- ]ray/i.test(title)) score += 12;
    if (/2160p|\b4k\b/i.test(title)) score += 8;
    if (/1080p/i.test(title)) score += 5;
    if (/\bcam\b|\bhdtc\b|hq rip|predvd|dvdscr/i.test(title)) score -= 20;

    var t = Date.parse(date || "");
    if (!isNaN(t)) {
      var days = (Date.now() - t) / 86400000;
      if (days < 30) score += 6;
      else if (days < 180) score += 3;
      else if (days > 1800) score -= 3;
    }
    return score;
  }

  function pickPost(posts, info, mediaType, season) {
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < posts.length; i++) {
      var post = posts[i];
      var title = post && post.title && post.title.rendered ? decodeEntities(post.title.rendered) : "";
      var score = scorePost(title, post.date, info, mediaType, season);
      if (score > bestScore) {
        bestScore = score;
        best = post;
      }
    }
    if (bestScore >= 60) {
      console.log("[MoviesDrive] Match (" + bestScore + "): " + decodeEntities(best.title.rendered));
      return best;
    }
    return null;
  }

  function findPost(info, mediaType, season) {
    var queries = [];
    function add(q) {
      q = String(q || "").replace(/\s+/g, " ").trim();
      if (q.length > 1 && queries.indexOf(q) === -1) queries.push(q);
    }

    add(info.title);
    add(info.originalTitle);
    (info.altTitles || []).slice(0, 5).forEach(add);

    var t = String(info.title || "");
    if (t.indexOf(":") !== -1) add(t.split(":")[0]);
    if (t.indexOf(" - ") !== -1) add(t.split(" - ")[0]);

    var words = t.split(/\s+/);
    if (words.length > 4) add(words.slice(0, 4).join(" "));
    if (info.year && t) add(t + " " + info.year);

    var chain = Promise.resolve(null);
    queries.slice(0, 8).forEach(function (query) {
      chain = chain.then(function (found) {
        if (found) return found;
        return searchPosts(query).then(function (posts) {
          return pickPost(posts, info, mediaType, season);
        }).catch(function (err) {
          console.log("[MoviesDrive] Search error (" + query + "): " + (err && err.message));
          return null;
        });
      });
    });
    return chain;
  }

  function fetchPost(post) {
    var url = BASE + "/wp-json/wp/v2/posts/" + post.id + "?_fields=id,link,title,content,date";
    return fetchJson(url, BASE + "/").then(function (full) {
      if (full && full.content && full.content.rendered) return full;
      throw new Error("Post content empty");
    });
  }

  // ---------------------------------------------------- HTML extraction

  function absoluteUrl(url, base) {
    url = decodeEntities(String(url || "").trim());
    if (!url) return "";
    if (/^https?:\/\//i.test(url)) return url;
    if (url.indexOf("//") === 0) return "https:" + url;
    if (url.charAt(0) === "/" && base) {
      var m = String(base).match(/^(https?:\/\/[^\/]+)/i);
      if (m) return m[1] + url;
    }
    if (base && base.charAt(base.length - 1) !== "/" && url.charAt(0) !== "/") {
      return base + "/" + url;
    }
    return base ? base + url : url;
  }

  // Eski postlarda mdrive archive yerine dogrudan HubCloud drive linki olabiliyor.
  function isHubDriveUrl(url) {
    if (!url) return false;
    if (/\/drive\/admin|search-recover/i.test(url)) return false;
    return /hubcloud[^\/]*\/drive\/[a-z0-9]+/i.test(url);
  }

  function extractArchiveLinks(html) {
    var out = [];
    var re = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    var m;
    while ((m = re.exec(html)) !== null) {
      var url = decodeEntities(m[1]);
      var isSearch = /search-recover\.php/i.test(url);
      if (!/\/archive\/\d+/i.test(url) && !isHubDriveUrl(url) && !isSearch) continue;
      var anchor = stripTags(m[2]);
      var context = lastLineBefore(html, m.index);
      out.push({
        url: url, anchor: anchor, context: context, index: m.index,
        kind: isSearch ? "search" : (isHubDriveUrl(url) ? "hub" : "archive")
      });
    }
    return out;
  }

  function b64decode(s) {
    try { if (typeof atob === "function") return atob(String(s || "")); } catch (e) { /* yok */ }
    return "";
  }

  function searchRecoverParams(url) {
    var fromAc = decodeParam(url, "from_ac");
    var qRaw = decodeParam(url, "q");
    var qDec = "";
    if (qRaw && /^[A-Za-z0-9+/=_-]+$/.test(qRaw)) {
      var dec = b64decode(qRaw.replace(/-/g, "+").replace(/_/g, "/"));
      if (dec && /[\x20-\x7e]/.test(dec)) qDec = dec;
    }
    return { fromAc: fromAc, qDecoded: qDec };
  }

  // Search-recover hit'lerinden kalite/boyut/bolum bilgisine en uygununu sec.
  function pickHit(hits, info, cand, season, episode, isTv) {
    var best = null;
    var bestScore = -1e9;
    var qWords = queryWords(info.title);
    (hits || []).forEach(function (hit) {
      if (!hit || !hit.url) return;
      var hm = parseMeta(hit.file_name || "", "Auto");
      var score = 0;
      if (cand.meta.quality && cand.meta.quality !== "Auto" && hm.quality === cand.meta.quality) score += 50;
      else if (cand.meta.quality && cand.meta.quality !== "Auto" && hm.quality !== "Auto") score -= 25;
      var wantSize = sizeInMb(cand.meta.size || "");
      var hitSize = sizeInMb(hit.size || "");
      if (wantSize > 0 && hitSize > 0) {
        var ratio = Math.abs(hitSize - wantSize) / wantSize;
        if (ratio <= 0.12) score += 40;
        else if (ratio <= 0.3) score += 15;
      }
      var normName = " " + normalize(hit.file_name || "") + " ";
      var hitsW = 0;
      qWords.forEach(function (w) { if (normName.indexOf(" " + w + " ") !== -1) hitsW++; });
      var cov = qWords.length ? hitsW / qWords.length : 0;
      score += Math.round(cov * 30);
      if (cov < 0.5) score -= 60;
      if (isTv) {
        var em = String(hit.file_name || "").match(/s(\d{1,2})e(\d{1,3})/i);
        if (em) {
          if (parseInt(em[2], 10) === (parseInt(episode, 10) || 1) &&
              parseInt(em[1], 10) === (parseInt(season, 10) || 1)) score += 60;
          else score -= 1000;
        }
      }
      if (score > bestScore) { bestScore = score; best = hit; }
    });
    return bestScore > 0 ? best : null;
  }

  function resolveSearchRecover(info, cand, season, episode) {
    var isTv = info.mediaType === "tv";
    var params = searchRecoverParams(cand.url);
    var baseM = String(cand.url).match(/^(https?:\/\/[^/]+\/drive\/search-recover\.php)/i);
    if (!baseM) return Promise.resolve(null);
    var apiBase = baseM[1];
    var queries = [];
    function addQ(q) {
      q = String(q || "").replace(/\s+/g, " ").trim();
      if (q && queries.indexOf(q) === -1) queries.push(q);
    }
    if (isTv) addQ(info.title + " S" + pad2(season) + "E" + pad2(episode));
    addQ(info.title);
    addQ(params.qDecoded);

    var chain = Promise.resolve(null);
    queries.forEach(function (q) {
      chain = chain.then(function (found) {
        if (found) return found;
        var u = apiBase + "?api=search&q=" + encodeURIComponent(q) + "&page=1&from_ac=" + encodeURIComponent(params.fromAc || "");
        return fetchTimeout(u, { headers: headers(cand.url, "application/json") }, 9000)
          .then(function (r) { return r.ok ? r.json() : null; }, function () { return null; })
          .then(function (j) {
            if (!j || !j.hits || !j.hits.length) return null;
            var hit = pickHit(j.hits, info, cand, season, episode, isTv);
            if (!hit) return null;
            var hitMeta = parseMeta(hit.file_name || "", "Auto");
            var merged = mergeMeta(enrichMetaFromTitle(cand.meta, hit.file_name || ""), hitMeta);
            return resolveHubcloud(hit.url, apiBase).then(function (resolved) {
              if (!resolved) return null;
              return makeStream(info, merged, resolved, season, episode);
            });
          });
      });
    });
    return chain;
  }

  function sourceRank(label) {
    var s = String(label || "").toLowerCase();
    if (/web[- ]?dl/.test(s)) return 3;
    if (/bluray|blu[- ]ray/.test(s)) return 2;
    if (/hdtc|cam|predvd|dvdscr|hq rip/.test(s)) return -1;
    return 1;
  }

  // Post basligindaki dil/kaynak/codec bilgisini aday meta'sina tamamla
  // (buton metinleri genelde sadece kalite+boyut icerir).
  function enrichMetaFromTitle(meta, postTitle) {
    if (!postTitle) return meta;
    meta.langs = unionLangs(meta.langs, parseLangs(postTitle));
    if (!meta.source) meta.source = detectSource(postTitle);
    if (!meta.codec) meta.codec = detectCodec(postTitle);
    if (!meta.audio) meta.audio = detectAudio(postTitle);
    if (!meta.hdr) meta.hdr = detectHdr(postTitle);
    return meta;
  }

  function buildMovieCandidates(content, postTitle) {
    var links = extractArchiveLinks(content);
    var seen = {};
    var out = [];
    links.forEach(function (link) {
      var label = (link.context + " " + link.anchor).replace(/\s+/g, " ").trim();
      if (/\bzip\b|\bcomplete\b|season pack|\bpack\b/i.test(label)) return;
      if (seen[link.url]) return;
      seen[link.url] = true;
      var anchorQuality = detectQuality(link.anchor);
      var meta = enrichMetaFromTitle(parseMeta(label, anchorQuality), postTitle);
      out.push({ url: link.url, label: label, meta: meta, kind: link.kind });
    });
    out.sort(function (a, b) {
      var d = qualityRank(b.meta.quality) - qualityRank(a.meta.quality);
      if (d) return d;
      d = sourceRank(b.label) - sourceRank(a.label);
      if (d) return d;
      return sizeInMb(a.meta.size) - sizeInMb(b.meta.size);
    });
    return out;
  }

  function buildTvGroups(content, season, episode, postTitle) {
    var links = extractArchiveLinks(content);
    var wantedSeason = parseInt(season, 10) || 1;
    var wantedEpisode = parseInt(episode, 10) || 1;
    var seen = {};
    var all = [];

    links.forEach(function (link) {
      var label = (link.context + " " + link.anchor).replace(/\s+/g, " ").trim();
      if (/\bzip\b|\bcomplete\b|season pack|\bpack\b/i.test(label)) return;
      if (seen[link.url]) return;
      seen[link.url] = true;

      var meta = enrichMetaFromTitle(parseMeta(label, detectQuality(link.anchor)), postTitle);
      var sn = seasonNumbers(label);
      if (sn.length && sn.indexOf(wantedSeason) === -1) return;

      var directEp = 0;
      var m = link.anchor.match(/\b(?:ep|episode|e)\s*0*(\d{1,3})\b/i) ||
        link.anchor.match(/\bs\d{1,2}\s*e(\d{1,3})\b/i);
      if (m) directEp = parseInt(m[1], 10);

      if (directEp) {
        if (directEp !== wantedEpisode) return;
        all.push({ type: "direct", url: link.url, label: label, meta: meta, season: sn, kind: link.kind });
      } else {
        all.push({ type: "group", url: link.url, label: label, meta: meta, season: sn, kind: link.kind });
      }
    });

    // Ayni kalitede hem tek bolum hem sezon grubu varsa tek bolumu tercih et.
    var byQ = {};
    all.forEach(function (g) {
      var key = g.meta.quality + "|" + sourceRank(g.label);
      var cur = byQ[key];
      if (!cur || (cur.type !== "direct" && g.type === "direct")) byQ[key] = g;
    });

    var out = Object.keys(byQ).map(function (k) { return byQ[k]; });
    out.sort(function (a, b) {
      var d = qualityRank(b.meta.quality) - qualityRank(a.meta.quality);
      if (d) return d;
      d = sourceRank(b.label) - sourceRank(a.label);
      if (d) return d;
      if (a.type !== b.type) return a.type === "direct" ? -1 : 1;
      return sizeInMb(a.meta.size) - sizeInMb(b.meta.size);
    });
    return out.slice(0, MAX_TV_GROUPS);
  }

  function findHubcloud(html) {
    var re = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
    var m;
    var fallback = "";
    while ((m = re.exec(html)) !== null) {
      var u = decodeEntities(m[1]);
      if (!/hubcloud/i.test(u)) continue;
      if (/\/drive\/admin|\/login|favicon|\.(png|jpe?g|webp|gif|css|js)(\?|$)/i.test(u)) continue;
      u = absoluteUrl(u, BASE + "/");
      if (/\/drive\/[a-z0-9]+/i.test(u)) return u;
      if (!fallback) fallback = u;
    }
    if (fallback) return fallback;
    var direct = String(html || "").match(/https?:\/\/[^"'\s<>]*hubcloud[^"'\s<>]*\/drive\/[a-z0-9]+/i);
    return direct ? decodeEntities(direct[0]) : null;
  }

  function hrefFromTag(tag) {
    var m = String(tag || "").match(/\bhref=["']([^"']+)["']/i);
    return m ? decodeEntities(m[1]) : "";
  }

  function isFinalFileUrl(url) {
    if (!url) return false;
    // dl.php ve workers.dev proxy'leri ara adimdir: tokenlari tek
    // kullanimlik/oturum bagli olabilir, dogrudan final sayma.
    if (/dl\.php|workers\.dev/i.test(url)) return false;
    if (/hubcloud|gamerxyt|gdflix|pixeldrain\.(?:com|dev)\/u\//i.test(url)) return false;
    if (/video-downloads\.googleusercontent\.com|drive\.google\.com\/uc\?/i.test(url)) return true;
    if (/pixeldrain\.(?:com|dev)\/api\/file\//i.test(url)) return true;
    return /r2\.cloudflarestorage\.com|\.r2\.dev|\.(mkv|mp4|m4v|webm)(\?|$)/i.test(url);
  }

  function decodeParam(url, name) {
    var m = String(url || "").match(new RegExp("[?&]" + name + "=([^&#]*)", "i"));
    if (!m) return "";
    try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
  }

  // pixel.hubcloud -> cryptonewz/dl.php?link=... -> dogrudan video URL'i.
  function finalFromUrl(url) {
    var link = decodeParam(url, "link");
    if (link && isFinalFileUrl(link)) return link;

    var pm = String(url || "").match(/pixeldrain\.(?:com|dev)\/u\/([a-z0-9]+)/i);
    if (pm) return "https://pixeldrain.dev/api/file/" + pm[1] + "?download";
    return "";
  }

  function findFinalUrl(html, base) {
    base = base || BASE + "/";
    var candidates = [];
    var tagRe = /<a\b[^>]*>/gi;
    var m;
    while ((m = tagRe.exec(html)) !== null) {
      var tag = m[0];
      if (!/\bid=["']fsl["']/i.test(tag)) continue;
      var href = hrefFromTag(tag);
      if (href) candidates.push(href);
    }

    var rm = String(html || "").match(/https?:\/\/[^"'\s<>]*r2\.cloudflarestorage\.com[^"'\s<>]*/i);
    if (rm) candidates.push(decodeEntities(rm[0]));

    var hrefRe = /\bhref=["']([^"']+\.(?:mkv|mp4|m4v|webm)(?:\?[^"']*)?)["']/gi;
    while ((m = hrefRe.exec(html)) !== null) candidates.push(decodeEntities(m[1]));

    var srcRe = /<source\b[^>]*\bsrc=["']([^"']+)["']/gi;
    while ((m = srcRe.exec(html)) !== null) candidates.push(decodeEntities(m[1]));

    var gm = String(html || "").match(/https?:\/\/video-downloads\.googleusercontent\.com[^"'\s<>]*/i);
    if (gm) candidates.push(decodeEntities(gm[0]));

    for (var i = 0; i < candidates.length; i++) {
      var url = absoluteUrl(candidates[i], base);
      var unwrapped = finalFromUrl(url);
      if (unwrapped) return unwrapped;
      if (isFinalFileUrl(url)) return url;
    }
    return null;
  }

  // Oncelik: fsl > gpdl (10Gbps) > dl.php > pixel > hubcloud.php > pixeldrain.
  // PixelServer linkleri siklikla olu (404) oldugu icin en son sirada.
  function findNavUrl(html, base) {
    var buckets = { fsl: "", gpdl: "", dlphp: "", pixel: "", hubphp: "", pixeldrain: "" };
    var tagRe = /<a\b[^>]*>/gi;
    var m;
    while ((m = tagRe.exec(html)) !== null) {
      var tag = m[0];
      var href = hrefFromTag(tag);
      if (!href) continue;
      if (/\bid=["']fsl["']/i.test(tag)) { if (!buckets.fsl) buckets.fsl = absoluteUrl(href, base); }
      else if (/gpdl\.hubcloud\.mov\/\?id=/i.test(href)) { if (!buckets.gpdl) buckets.gpdl = absoluteUrl(href, base); }
      else if (/cryptonewz\.online\/dl\.php|\/dl\.php\?link=/i.test(href)) { if (!buckets.dlphp) buckets.dlphp = absoluteUrl(href, base); }
      else if (/pixel\.hubcloud\./i.test(href)) { if (!buckets.pixel) buckets.pixel = absoluteUrl(href, base); }
      else if (/\bid=["']download["']/i.test(tag) || /hubcloud\.php\?/i.test(href)) { if (!buckets.hubphp) buckets.hubphp = absoluteUrl(href, base); }
      else if (/pixeldrain\.(?:com|dev)\/u\//i.test(href)) { if (!buckets.pixeldrain) buckets.pixeldrain = absoluteUrl(href, base); }
    }
    var picked = buckets.fsl || buckets.gpdl || buckets.dlphp || buckets.pixel || buckets.hubphp || buckets.pixeldrain;
    if (picked) return picked;

    var gm = String(html || "").match(/https?:\/\/[^"'\s<>]*(?:gpdl\.hubcloud\.mov\/\?id=[^"'\s<>]*|gamerxyt\.com\/hubcloud\.php[^"'\s<>]*|hubcloud\.php\?[^"'\s<>]*|pixel\.hubcloud\.[^"'\s<>]*)[^"'\s<>]*/i);
    return gm ? decodeEntities(gm[0]) : null;
  }

  // Manuel redirect ile tek adim cek. Dosya govdesini indirmeden
  // Location zincirini takip etmek icin (gpdl -> worker -> dl.php -> dosya).
  function fetchManual(url, ref) {
    var hdrs = headers(ref);
    // Dosya/proxy gorunumlu URL'lerde govdeyi indirme: ilk 1MB yeterli,
    // tek kullanimlik tokenlari da tuketmeyelim.
    if (/workers\.dev|\.(mkv|mp4|m4v|webm)(\?|$)/i.test(url)) hdrs.Range = "bytes=0-1048575";
    return fetchTimeout(url, { headers: hdrs, redirect: "manual" }).then(function (res) {
      var status = (res && res.status) || 0;
      if (status >= 300 && status < 400) {
        var loc = (res.headers && res.headers.get) ? (res.headers.get("location") || "") : "";
        return { status: status, location: loc, text: "", url: url };
      }
      if (status === 0) {
        // redirect:"manual" desteklenmiyor; takip eden istekle devam et.
        return fetchPage(url, ref).then(function (p) {
          return { status: 200, location: "", text: p.text, url: p.url };
        }, function () { return null; });
      }
      if (status >= 400) return { status: status, location: "", text: "", url: url };
      var ctype = (res.headers && res.headers.get) ? (res.headers.get("content-type") || "") : "";
      if (status === 206 || /video|octet-stream|matroska/i.test(ctype)) {
        try { if (res.body && res.body.cancel) res.body.cancel(); } catch (e) { /* yok */ }
        return { status: status, location: "", text: "", url: (res && res.url) || url, binary: true };
      }
      return res.text().then(function (t) {
        return { status: status, location: "", text: t, url: (res && res.url) || url };
      }, function () { return null; });
    }, function () { return null; });
  }

  // PixelDrain api/file linki canli mi? (olu dosya 404 doner)
  function probePixeldrain(url, ref) {
    return fetchTimeout(url, { headers: headers(ref), redirect: "manual" }, 8000).then(function (res) {
      var st = (res && res.status) || 0;
      if (st === 0) return true; // bilinmiyor, eski davranisla kabul et
      return st < 400;
    }, function () { return false; });
  }

  function isPixeldrainApi(url) {
    return /pixeldrain\.(?:com|dev)\/api\/file\//i.test(String(url || ""));
  }

  function resolveHubcloud(url, referer) {
    var visited = {};

    function finish(u, file) { return { url: u, file: file || null }; }

    function step(current, ref, inherited, depth) {
      if (!current || visited[current] || depth > 7) return Promise.resolve(null);
      visited[current] = true;

      if (isFinalFileUrl(current)) return Promise.resolve(finish(current, inherited));
      var direct = finalFromUrl(current);
      if (direct) {
        if (isPixeldrainApi(direct)) {
          return probePixeldrain(direct, ref).then(function (ok) {
            return ok ? finish(direct, inherited) : null;
          });
        }
        return Promise.resolve(finish(direct, inherited));
      }

      return fetchManual(current, ref).then(function (page) {
        if (!page) return null;
        if (page.location) {
          var loc = absoluteUrl(page.location, current);
          if (!loc || loc === current) return null;
          var d2 = finalFromUrl(loc);
          if (d2) {
            if (isPixeldrainApi(d2)) {
              return probePixeldrain(d2, current).then(function (ok) {
                return ok ? finish(d2, inherited) : step(loc, current, inherited, depth + 1);
              });
            }
            return finish(d2, inherited);
          }
          if (isFinalFileUrl(loc)) return finish(loc, inherited);
          return step(loc, current, inherited, depth + 1);
        }
        if (page.binary) return finish(current, inherited);
        if (page.status >= 400) return null;
        var html = page.text || "";
        var file = parseHubMeta(html);
        if (inherited) {
          if (!file.size) file.size = inherited.size;
          if (!file.fileName) file.fileName = inherited.fileName;
          if (!file.meta) file.meta = inherited.meta;
        }
        var fin = findFinalUrl(html, page.url || current) || finalFromUrl(page.url || current);
        if (fin) {
          if (isPixeldrainApi(fin)) {
            return probePixeldrain(fin, page.url || current).then(function (ok) {
              return ok ? finish(fin, file) : null;
            });
          }
          return finish(fin, file);
        }
        var next = findNavUrl(html, page.url || current);
        if (next && next !== current) return step(next, page.url || current, file, depth + 1);
        return null;
      });
    }

    return step(url, referer, null, 0).catch(function (err) {
      console.log("[MoviesDrive] HubCloud error: " + (err && err.message));
      return null;
    });
  }

  function contentRegion(html) {
    var s = String(html || "");
    var m = s.match(/<div[^>]+class=["'][^"']*entry-content[^"']*["'][^>]*>/i);
    if (!m) return s;
    var start = m.index + m[0].length;
    var end = s.indexOf("</article>", start);
    if (end === -1) end = s.length;
    return s.substring(start, end);
  }

  function findEpisodeHub(html, episode) {
    var ep = parseInt(episode, 10) || 1;
    var body = contentRegion(html);
    var marks = [];
    var m;

    var re = /\b(?:EP?|Episode)\s*0*(\d{1,3})\b/gi;
    while ((m = re.exec(body)) !== null) {
      marks.push({ num: parseInt(m[1], 10), index: m.index });
    }
    re = /\bS\d{1,2}\s*E(\d{1,3})\b/gi;
    while ((m = re.exec(body)) !== null) {
      marks.push({ num: parseInt(m[1], 10), index: m.index });
    }

    marks.sort(function (a, b) { return a.index - b.index; });

    for (var i = 0; i < marks.length; i++) {
      if (marks[i].num !== ep) continue;
      var end = body.length;
      for (var j = i + 1; j < marks.length; j++) {
        if (marks[j].index > marks[i].index) { end = marks[j].index; break; }
      }
      var hub = findHubcloud(body.substring(marks[i].index, end));
      if (hub) return hub;
    }

    if (!marks.length) {
      var title = extractTitle(html);
      if (new RegExp("\\b(?:ep|episode|e)\\s*0*" + ep + "\\b", "i").test(title)) {
        return findHubcloud(body);
      }
    }
    return null;
  }

  // --------------------------------------------------------- stream build

  function makeStream(info, meta, resolved, season, episode) {
    var url = resolved && resolved.url ? resolved.url : resolved;
    var file = resolved && resolved.file ? resolved.file : null;
    var m = mergeMeta(meta, file && file.meta ? file.meta : null);
    if (file && file.size) m.size = file.size;
    if (file && file.fileName) m.fileName = file.fileName;

    var display = info.title + (info.year ? " (" + info.year + ")" : "");
    if (info.mediaType === "tv") {
      display += " S" + pad2(season) + "E" + pad2(episode);
    }

    var res = resolutionLabel(m.quality);
    var head = [];
    if (m.source) head.push(m.source);
    if (res) head.push(res);
    var tags = [];
    if (m.codec) tags.push(m.codec);
    if (m.hdr) tags.push(shortHdr(m.hdr));
    var name = "MoviesDrive - " + [head.join(" "), tags.join(" | ")].filter(function (x) {
      return !!x;
    }).join(" | ");

    var bits = [];
    if (res) bits.push(res);
    if (m.source) bits.push(m.source);
    if (m.codec) bits.push(m.codec + (m.bitDepth ? " " + m.bitDepth : ""));
    if (m.hdr) bits.push(m.hdr);
    if (m.audio) bits.push(m.audio);
    if (m.size) bits.push(m.size);
    if (m.langs) bits.push(m.langs);

    var lines = [display];
    if (m.fileName) lines.push(m.fileName);
    if (bits.length) lines.push(bits.join(" | "));

    return {
      name: name,
      title: lines.join("\n"),
      url: url,
      quality: m.quality,
      isM3u8: false,
      provider: "moviesdrive",
      type: "direct",
      subtitles: []
    };
  }

  function qSort(list) {
    var hd = list.filter(function (s) { return qualityRank(s.quality) >= 2.5; });
    var base = hd.length ? hd : list;
    base.sort(function (a, b) { return qualityRank(b.quality) - qualityRank(a.quality); });
    return base;
  }

  function resolveMovieCandidate(info, cand) {
    if (cand.kind === "search") return resolveSearchRecover(info, cand);
    return fetchText(cand.url, BASE + "/").then(function (page) {
      var hub = isHubDriveUrl(cand.url) ? cand.url : findHubcloud(page);
      if (!hub) {
        console.log("[MoviesDrive] No HubCloud link (" + cand.meta.quality + ")");
        return null;
      }
      return resolveHubcloud(hub, cand.url).then(function (resolved) {
        if (!resolved) {
          console.log("[MoviesDrive] Direct link failed (" + cand.meta.quality + ")");
          return null;
        }
        return makeStream(info, cand.meta, resolved);
      });
    }).catch(function (err) {
      console.log("[MoviesDrive] Candidate error (" + cand.meta.quality + "): " + (err && err.message));
      return null;
    });
  }

  function resolveDirectTv(info, group, season, episode) {
    return fetchText(group.url, BASE + "/").then(function (page) {
      var hub = isHubDriveUrl(group.url) ? group.url : findHubcloud(page);
      if (!hub) {
        console.log("[MoviesDrive] No HubCloud link (" + group.meta.quality + ")");
        return null;
      }
      return resolveHubcloud(hub, group.url).then(function (resolved) {
        if (!resolved) return null;
        return makeStream(info, group.meta, resolved, season, episode);
      });
    }).catch(function (err) {
      console.log("[MoviesDrive] Direct episode error: " + (err && err.message));
      return null;
    });
  }

  function resolveTvGroup(info, group, season, episode) {
    return fetchText(group.url, BASE + "/").then(function (page) {
      var pageTitle = extractTitle(page);
      var sn = seasonNumbers(pageTitle);
      if (!sn.length) sn = seasonNumbers(stripTags(page.substring(0, 4000)));
      if (sn.length && sn.indexOf(parseInt(season, 10) || 1) === -1) {
        console.log("[MoviesDrive] Skip wrong season: " + pageTitle);
        return null;
      }
      var hub = findEpisodeHub(page, episode);
      if (!hub) {
        console.log("[MoviesDrive] Episode not found in " + group.meta.quality + " (" + pageTitle + ")");
        return null;
      }
      return resolveHubcloud(hub, group.url).then(function (resolved) {
        if (!resolved) return null;
        return makeStream(info, group.meta, resolved, season, episode);
      });
    }).catch(function (err) {
      console.log("[MoviesDrive] Episode group error: " + (err && err.message));
      return null;
    });
  }

  function resolveWithFallback(list, resolver) {
    var hd = list.filter(function (item) { return qualityRank(item.meta.quality) >= 2.5; });
    var low = list.filter(function (item) { return qualityRank(item.meta.quality) < 2.5; });
    var first = hd.length ? hd.slice(0, MAX_MOVIE_LINKS) : low.slice(0, MAX_MOVIE_LINKS);

    return Promise.all(first.map(resolver)).then(function (results) {
      var streams = results.filter(function (s) { return !!s; });
      if (streams.length || !hd.length || !low.length) return streams;
      console.log("[MoviesDrive] HD failed, trying lower qualities");
      return Promise.all(low.slice(0, MAX_MOVIE_LINKS).map(resolver)).then(function (more) {
        return more.filter(function (s) { return !!s; });
      });
    });
  }

  function dedupeStreams(list) {
    var seen = {};
    return (list || []).filter(function (s) {
      if (!s || !s.url || seen[s.url]) return false;
      seen[s.url] = true;
      return true;
    });
  }

  function resolveMovie(info, content, postTitle) {
    var candidates = buildMovieCandidates(content, postTitle);
    var quals = candidates.map(function (c) { return c.meta.quality; });
    console.log("[MoviesDrive] " + candidates.length + " movie candidates (" + quals.join(", ") + ")");
    if (!candidates.length) return Promise.resolve([]);
    return resolveWithFallback(candidates, function (cand) {
      return resolveMovieCandidate(info, cand);
    }).then(function (streams) {
      streams = dedupeStreams(streams);
      console.log("[MoviesDrive] Found " + streams.length + " streams");
      return qSort(streams);
    });
  }

  function resolveTv(info, content, season, episode, postTitle) {
    var groups = buildTvGroups(content, season, episode, postTitle);
    console.log("[MoviesDrive] " + groups.length + " tv groups for S" + season + "E" + episode);
    if (!groups.length) return Promise.resolve([]);
    return resolveWithFallback(groups, function (group) {
      if (group.kind === "search") return resolveSearchRecover(info, group, season, episode);
      if (group.type === "direct") return resolveDirectTv(info, group, season, episode);
      return resolveTvGroup(info, group, season, episode);
    }).then(function (streams) {
      streams = dedupeStreams(streams);
      console.log("[MoviesDrive] Found " + streams.length + " streams");
      return qSort(streams);
    });
  }

  // ----------------------------------------------------------- entrypoint

  function getStreams(tmdbId, mediaType, season, episode) {
    var type = mediaType === "tv" ? "tv" : "movie";
    season = parseInt(season, 10) || 1;
    episode = parseInt(episode, 10) || 1;
    console.log("[MoviesDrive] Fetching " + type + " " + tmdbId +
      (type === "tv" ? " S" + season + "E" + episode : ""));

    return Promise.all([resolveBase(), tmdbLookup(tmdbId, type)]).then(function (results) {
      var info = results[1];
      info.mediaType = type;
      if (!info.title) throw new Error("TMDB title missing");
      return findPost(info, type, season).then(function (post) {
        if (!post) {
          console.log("[MoviesDrive] No matching post");
          return [];
        }
        return fetchPost(post).then(function (full) {
          var content = full.content && full.content.rendered ? full.content.rendered : "";
          if (!content) return [];
          var postTitle = full.title && full.title.rendered ? decodeEntities(full.title.rendered) : "";
          if (type === "tv") return resolveTv(info, content, season, episode, postTitle);
          return resolveMovie(info, content, postTitle);
        });
      });
    }).catch(function (err) {
      console.log("[MoviesDrive] Error: " + (err && err.message));
      return [];
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
  } else {
    this.getStreams = getStreams;
  }
})();
