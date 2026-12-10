/**
 * kmmovies - KMMovies provider for Nuvio
 * Flow: TMDB -> title/year -> SITE_DOMAIN search -> detail page
 *   movie: w3.magiclinks.lol links -> WATCH ONLINE (r2.dev direct)
 *          / pixeldrain api direct / skydrop -> googleusercontent direct
 *   tv: episodes.magiclinks.lol (<slug>-sNN-<quality>) -> Episode N
 *       -> skydrop -> googleusercontent direct (per-episode files)
 *       season packs (w3 combined/zip) as last-resort fallback
 * Skydrop chain: GET download.php (session cookie) -> POST /resolve/ (JSON)
 *   -> GET /id/ (file-ready page) -> POST /fetch/ (302 -> direct file)
 *
 * Hermes-safe: Promise chains only, no async/await, no generators.
 */
(function () {
  "use strict";

  // Domain değişirse SADECE bu satırı değiştir — dosyanın geri kalanı otomatik uyum sağlar.
  // Güncel kanonik domain: kmmovies.casa (kmmovies.com buraya 302 atıyor; eski zm1 alt-domaini hâlâ çalışıyor ama WP linkleri casa dönüyor).
  var SITE_DOMAIN = "kmmovies.casa";
  var BASE = "https://" + SITE_DOMAIN;
  var SITE_RE = SITE_DOMAIN.replace(/\./g, "\\.");
  var TMDB_KEY = "90b2cae8d7161e8ba0f3836240d7d352";
  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  var TIMEOUT = 12000;
  var MAX_W3 = 8;

  // Domain tek nokta olmasin: adaylar wp-json ping'i ile sirayla dogrulanir,
  // ilk calisan BASE olur (moviesdrive'daki desen). Ilk aday yukaridaki SITE_DOMAIN.
  var BASE_CANDIDATES = [BASE, "https://kmmovies.com", "https://zm1.kmmovies.bond"];
  var basePromise = null;
  function ensureBase() {
    if (basePromise) return basePromise;
    function tryNext(i) {
      if (i >= BASE_CANDIDATES.length) return Promise.resolve(BASE_CANDIDATES[0]);
      var cand = BASE_CANDIDATES[i];
      return fetchTimeout(cand + "/wp-json/wp/v2/posts?per_page=1&_fields=id",
        { headers: headers(cand + "/") }, 6000).then(function (r) {
          if (r && r.ok) {
            BASE = cand;
            SITE_DOMAIN = cand.replace(/^https?:\/\//, "").replace(/\/+$/, "");
            SITE_RE = SITE_DOMAIN.replace(/\./g, "\\.");
            return cand;
          }
          return tryNext(i + 1);
        }, function () { return tryNext(i + 1); });
    }
    basePromise = tryNext(0);
    return basePromise;
  }

  function headers(referer) {
    var h = {
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9"
    };
    if (referer) h["Referer"] = referer;
    return h;
  }

  function fetchTimeout(url, options, timeout) {
    timeout = timeout || TIMEOUT;
    options = options || {};
    var controller = null;
    // Destekleniyorsa timeout'ta alttaki fetch'i de iptal et (telefonda arka planda indirme kalmasin).
    if (typeof AbortController !== "undefined" && !options.signal) {
      try { controller = new AbortController(); options.signal = controller.signal; } catch (e) { controller = null; }
    }
    var timer = null;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) { try { controller.abort(); } catch (e2) {} }
        reject(new Error("Timeout"));
      }, timeout);
    });
    return Promise.race([fetch(url, options), timeoutPromise]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function decodeEntities(s) {
    var str = String(s || "");
    str = str.replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); });
    str = str.replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); });
    return str.replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#0*39;/gi, "'")
      .replace(/&apos;/gi, "'").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&nbsp;/gi, " ");
  }

  function normTitle(s) {
    return decodeEntities(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
  }

  function stripLeadingThe(s) {
    return String(s || "").replace(/^the/, "");
  }

  function wordTokens(s) {
    return decodeEntities(s).toLowerCase().split(/[^a-z0-9]+/).filter(function (w) { return w !== ""; });
  }

  // Post basligindaki yil/aralik: "(2022)" ya da "(2008-2013)"; yoksa baslikta
  // gecen, TMDB basliginin kendisinden olmayan ilk yil token'i ("2001: ..." tuzagi).
  function extractPostYear(postTitle, title) {
    var t = String(postTitle || "");
    var m = t.match(/\((\d{4})(?:\s*[-–—]\s*(\d{4}))?\)/);
    if (m) return { y1: parseInt(m[1], 10), y2: m[2] ? parseInt(m[2], 10) : parseInt(m[1], 10) };
    var tt = wordTokens(title);
    var re = /\b((?:19|20)\d{2})\b/g;
    var ym;
    while ((ym = re.exec(t)) !== null) {
      if (tt.indexOf(ym[1]) !== -1) continue;
      var y = parseInt(ym[1], 10);
      return { y1: y, y2: y };
    }
    return null;
  }

  var WORD_NUMS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
    "first", "second", "third", "fourth", "fifth"];
  var ROMAN_TOKENS = ["ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];

  // Post basliginda TMDB basliginda olmayan sequel isareti var mi?
  // (Chapter 2 / Part 3 / Part One / sondaki VI gibi)
  function hasSequelMismatch(postTitle, title) {
    var pt = wordTokens(postTitle);
    var tt = wordTokens(title);
    var i, next;
    for (i = 0; i < pt.length - 1; i++) {
      if (pt[i] === "chapter" || pt[i] === "part") {
        next = pt[i + 1];
        if (/^\d+$/.test(next) && tt.indexOf(next) === -1) return true;
        if (WORD_NUMS.indexOf(next) !== -1 && tt.indexOf(next) === -1) return true;
      }
    }
    for (i = pt.length - 1; i >= 0; i--) {
      if (/^(?:19|20)\d{2}$/.test(pt[i]) || /^\d{3,4}p$/.test(pt[i])) continue;
      if (ROMAN_TOKENS.indexOf(pt[i]) !== -1 && tt.indexOf(pt[i]) === -1) return true;
      break;
    }
    return false;
  }

  // 0 = eslesme yok; yuksek = daha iyi. Yil + sequel cezasi/bonusu dahili.
  function titleScore(postTitle, title, year, isTv) {
    var a = stripLeadingThe(normTitle(postTitle));
    var b = stripLeadingThe(normTitle(title));
    if (!a || !b || b.length < 3) return 0;
    var base;
    if (a === b) base = 100;
    else if (a.indexOf(b) === 0) base = 90;              // site basligi TMDB basligiyla basliyor
    else if (b.indexOf(a) === 0 && a.length >= 4) base = 70;
    else if (a.indexOf(b) !== -1) base = 50;
    else return 0;
    var score = base;
    var ty = parseInt(year, 10) || null;
    if (ty) {
      var py = extractPostYear(postTitle, title);
      if (py) {
        if (ty >= py.y1 && ty <= py.y2) score += (py.y1 === py.y2 ? 25 : 15);
        // TV sezon postlarinda parantezdeki yil sezonun yili olur ("S02 (2026)"),
        // dizinin premiyer yili (2025) ile uyusmaz; cezayi guclu yerine hafif uygula.
        // (Dexter: Resurrection S02 vakasi: -45 ile esik altinda kalip hic eslesmiyordu.)
        else if (isTv && /\bS\d{1,2}\b/i.test(String(postTitle || ""))) score -= 5;
        else score -= 45;                                  // remake / farkli yil: guclu ceza
      } else {
        score -= 5;
      }
    }
    if (hasSequelMismatch(postTitle, title)) score -= 20;
    return score;
  }

  function parseQuality(label) {
    var s = String(label || "").toLowerCase();
    if (/2160p|2160\b|4k|uhd/.test(s)) return "2160p";
    if (/1080p|1080\b|fhd/.test(s)) return "1080p";
    if (/1440p|1440\b|2k/.test(s)) return "1440p";
    if (/720p|720\b/.test(s)) return "720p";
    if (/480p|480\b/.test(s)) return "480p";
    return "HD";
  }

  function pad2(n) {
    n = parseInt(n, 10);
    return (n < 10 ? "0" : "") + n;
  }

  // --- TMDB -> title + year (30 dk bellek cache'i + tek retry) ---
  var tmdbCache = {};
  function tmdbLookup(tmdbId, mediaType, apiKey, attempt) {
    attempt = attempt || 0;
    var type = mediaType === "tv" ? "tv" : "movie";
    var cacheKey = type + "/" + tmdbId;
    var hit = tmdbCache[cacheKey];
    if (!attempt && hit && Date.now() - hit.ts < 1800000) return Promise.resolve(hit.data);
    var url = "https://api.themoviedb.org/3/" + type + "/" + encodeURIComponent(tmdbId) +
      "?api_key=" + (apiKey || TMDB_KEY) + "&language=en-US";
    return fetchTimeout(url, { headers: { "User-Agent": UA, "Accept": "application/json" } })
      .then(function (r) {
        if (!r.ok) throw new Error("TMDB " + r.status);
        return r.json();
      })
      .then(function (d) {
        var data = {
          title: d.name || d.title || d.original_name || d.original_title || "",
          year: (d.first_air_date || d.release_date || "").substring(0, 4)
        };
        tmdbCache[cacheKey] = { ts: Date.now(), data: data };
        return data;
      })
      .then(null, function (err) {
        if (attempt < 1) return tmdbLookup(tmdbId, mediaType, apiKey, attempt + 1);
        throw err;
      });
  }

  var SKIP_PATH = /\/(category|genre|year|actor|director|writer|quality|tag|trending|browse|request|faq|contact-us|about-us|privacy-policy|disclaimer|dmca|site-disclaimer)\//;

  function slugify(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }

  // --- kmmovies search: WordPress REST API (title + link, yapilandirilmis) ---
  function searchWp(query) {
    var url = BASE + "/wp-json/wp/v2/posts?search=" + encodeURIComponent(query) +
      "&per_page=20&_fields=id,title,link";
    return fetchTimeout(url, { headers: headers(BASE + "/") })
      .then(function (r) {
        if (!r.ok) throw new Error("WP " + r.status);
        return r.text();
      })
      .then(function (txt) {
        var arr;
        try { arr = JSON.parse(txt); } catch (e) { return []; }
        if (!Array.isArray(arr)) return [];
        var out = [];
        for (var i = 0; i < arr.length; i++) {
          var p = arr[i];
          var t = p && p.title && (p.title.rendered || p.title);
          if (t && p.link) {
            out.push({ title: decodeEntities(String(t).replace(/<[^>]+>/g, " ")), url: p.link });
          }
        }
        return out;
      })
      .catch(function () { return []; });
  }

  // --- yedek: /search/<query>/ HTML kartlari (aria-label + href) ---
  function searchHtml(query) {
    var url = BASE + "/search/" + encodeURIComponent(query) + "/";
    return fetchTimeout(url, { headers: headers(BASE + "/") })
      .then(function (r) {
        if (!r.ok) throw new Error("Search " + r.status);
        return r.text();
      })
      .then(function (html) {
        var out = [];
        var re = /<article[^>]*aria-label="([^"]*)"[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"/gi;
        var m;
        while ((m = re.exec(html)) !== null) {
          if (SKIP_PATH.test(m[2])) continue;
          out.push({ title: decodeEntities(m[1]), url: m[2] });
        }
        if (out.length) return out;
        var re2 = new RegExp("<a[^>]+href=\"(https://" + SITE_RE + "/[^\"]+/)\"[^>]*aria-label=\"([^\"]+)\"", "gi");
        while ((m = re2.exec(html)) !== null) {
          if (SKIP_PATH.test(m[1])) continue;
          out.push({ title: decodeEntities(m[2]), url: m[1] });
        }
        return out;
      })
      .catch(function () { return []; });
  }

  function pickBestTitle(posts, title, year, isTv) {
    var best = null, bestScore = 0;
    for (var i = 0; i < posts.length; i++) {
      var s = titleScore(posts[i].title, title, year, isTv);
      if (s > bestScore) { bestScore = s; best = posts[i].url; }
    }
    return bestScore >= 50 ? best : null;
  }

  var detailCache = {};
  function searchDetailUrl(title, year, isTv) {
    var words = String(title).split(/[^A-Za-z0-9]+/).filter(function (w) { return w; });
    var queries = [];
    function addQuery(q) {
      q = String(q || "").trim();
      if (q && queries.indexOf(q) === -1) queries.push(q);
    }
    // REST API bulbosluklu sorgulamayi daha iyi isler
    addQuery(title);
    if (words.length >= 2) addQuery(words.slice(0, 2).join(" "));
    if (words.length >= 3) addQuery(words.slice(0, 3).join(" "));
    // "The X" -> "X" varyantlari
    if (words.length >= 2 && words[0].toLowerCase() === "the") {
      addQuery(words.slice(1).join(" "));
      if (words.length >= 3) addQuery(words.slice(1, 3).join(" "));
    }
    // ayirt edici tek kelimeler (uzundan kisa)
    var singles = words.filter(function (w) { return w.length > 4; })
      .sort(function (a, b) { return b.length - a.length; });
    singles.slice(0, 2).forEach(function (w) { addQuery(w); });

    var cacheKey = normTitle(title) + "|" + (year || "") + "|" + (isTv ? "tv" : "movie");
    var cached = detailCache[cacheKey];
    if (cached && cached.url && Date.now() - cached.ts < 1800000) return Promise.resolve(cached.url);

    var chain = Promise.resolve(null);
    queries.forEach(function (q) {
      chain = chain.then(function (found) {
        if (found) return found;
        return searchWp(q).then(function (posts) {
          var hit = pickBestTitle(posts, title, year, isTv);
          if (hit) return hit;
          return searchHtml(q).then(function (posts2) {
            return pickBestTitle(posts2, title, year, isTv);
          });
        });
      });
    });
    return chain.then(function (found) {
      if (found) detailCache[cacheKey] = { ts: Date.now(), url: found };
      return found;
    });
  }

  // --- detail page: collect w3 + episodes links with labels + season section ---
  function parseDetail(html, pageUrl) {
    var out = { w3: [], episodes: [], kmcloud: [] };
    // Season attribution: content tabs are data-type="episodes-N|combined-N|zip-N"
    // (N = 0-based section index). Page slug says which seasons it covers
    // (e.g. "breaking-bad-s01-s05-..."); map section index -> real season.
    var startS = null;
    var um = String(pageUrl || "").match(/(?:^|[-/])s(\d{1,2})(?:-s\d{1,2})?(?=[-/]|$)/i);
    if (um) startS = parseInt(um[1], 10);
    var marks = [];
    var mre = /data-type="(?:episodes|combined|zip)-(\d+)"/gi;
    var mk;
    while ((mk = mre.exec(html)) !== null) {
      marks.push({ index: mk.index, num: parseInt(mk[1], 10) });
    }
    var re = /<a[^>]+href="(https:\/\/(?:w3|episodes)\.magiclinks\.lol\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    var seenLinks = {};
    var m;
    while ((m = re.exec(html)) !== null) {
      var url = m[1];
      if (seenLinks[url]) continue;
      seenLinks[url] = 1;
      var label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().substring(0, 120);
      var q = parseQuality(label + " " + url);
      var size = "";
      var sm = label.match(/(\d+(?:\.\d+)?\s*(?:MB|GB))/i);
      if (sm) size = sm[1];
      var lastNum = null;
      for (var h = 0; h < marks.length; h++) {
        if (marks[h].index < m.index) lastNum = marks[h].num;
      }
      var season = (lastNum === null || startS === null) ? null : startS + lastNum;
      if (/^https:\/\/w3\.magiclinks\.lol\//.test(url)) {
        out.w3.push({ url: url, label: label, quality: q, size: size, season: season });
      } else {
        out.episodes.push({ url: url, label: label, quality: q, size: size, season: season });
      }
    }
    // Yeni sablon (or. Clayface): magiclinks yerine dogrudan one.kmcloud.lol/s/<id> kisaltmalari.
    // Etiketler kalite/boyut/codec icerir ("1080p AMZN WEB-DL 264 6.03 GB").
    var reKm = /<a[^>]+href="(https:\/\/[a-z0-9.-]*kmcloud\.[a-z]+\/s\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = reKm.exec(html)) !== null) {
      var kurl = m[1].replace(/&amp;/g, "&");
      if (seenLinks[kurl]) continue;
      seenLinks[kurl] = 1;
      var klabel = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().substring(0, 120);
      var kq = parseQuality(klabel + " " + kurl);
      var ksize = "";
      var ksm = klabel.match(/(\d+(?:\.\d+)?\s*(?:MB|GB))/i);
      if (ksm) ksize = ksm[1];
      out.kmcloud.push({ url: kurl, label: klabel, quality: kq, size: ksize, season: null });
    }
    return out;
  }

  // --- w3 page html -> watch-online / pixeldrain / skydrop / hubcloud hrefs ---
  function parseW3(html) {
    var res = { watch: null, watchGeneric: null, download99: null, pixeldrain: [], skydrop: [], hubcloud: [] };
    var m = html.match(/https:\/\/z1\.kmphotos\.cv\/online\.php\?file=[^"'\s<]+/);
    if (m) res.watch = m[0];
    var m99 = html.match(/https:\/\/z1\.kmphotos\.cv\/download99\.php\?file=[^"'\s<]+/);
    if (m99) res.download99 = m99[0];
    var re2 = /https:\/\/pixeldrain\.com\/u\/([A-Za-z0-9]+)/g;
    var p;
    while ((p = re2.exec(html)) !== null) {
      res.pixeldrain.push("https://pixeldrain.com/api/file/" + p[1] + "?download");
    }
    var re3 = /(https:\/\/w\d+\.skydrop\.sbs\/download\.php\?id=[^"'\s<]+)/g;
    var s;
    while ((s = re3.exec(html)) !== null) {
      if (res.skydrop.indexOf(s[1]) === -1) res.skydrop.push(s[1]);
    }
    var re4 = /(https:\/\/hubcloud\.foo\/drive\/[A-Za-z0-9]+)/g;
    var hc;
    while ((hc = re4.exec(html)) !== null) {
      if (res.hubcloud.indexOf(hc[1]) === -1) res.hubcloud.push(hc[1]);
    }
    // Genel katman: buton metnine gore yakala, host sabit olmasin.
    // (WATCH ONLINE -> ayni VIDEO_URL player sablonu; SKYDROP -> sbs/flexplayer vb. clone'lar;
    //  HUBCLOUD -> drive sayfasi). Eski host regex'leri bu kanallari doldurduysa dedup korunur.
    var anchorRe = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    var am;
    while ((am = anchorRe.exec(html)) !== null) {
      var aurl = am[1].replace(/&amp;/g, "&");
      if (!aurl || aurl.charAt(0) === "#") continue;
      var atext = am[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().toUpperCase();
      if (!atext) continue;
      if (atext.indexOf("WATCH ONLINE") !== -1 && !res.watchGeneric) res.watchGeneric = aurl;
      else if (atext.indexOf("SKYDROP") !== -1 && res.skydrop.indexOf(aurl) === -1) res.skydrop.push(aurl);
      else if (atext.indexOf("HUBCLOUD") !== -1 && res.hubcloud.indexOf(aurl) === -1) res.hubcloud.push(aurl);
    }
    return res;
  }

  // --- online.php -> window.VIDEO_URL (r2.dev direct) ---
  function resolveWatchOnline(watchUrl) {
    return fetchTimeout(watchUrl, { headers: headers(BASE + "/") })
      .then(function (r) {
        if (!r.ok) throw new Error("watch " + r.status);
        return r.text();
      })
      .then(function (html) {
        var m = html.match(/window\.VIDEO_URL\s*=\s*"([^"]+)"/);
        if (m) return m[1];
        return null;
      })
      .catch(function () { return null; });
  }

  // --- skydrop (2-stage): GET download.php (session cookie)
  //   -> POST /resolve/ -> JSON { success, ready_url } (pending/busy -> poll)
  //   -> GET ready_url page (/id/, "file ready") -> POST /fetch/
  //   -> 302 Location = direct file (googleusercontent)
  function resolveSkydrop(skyUrl) {
    var om = String(skyUrl || "").match(/^(https?:\/\/[^\/]+)/i);
    var origin = om ? om[1] : "";
    if (!origin) return Promise.resolve(null);
    // Clone'larda yol prefix'li olabilir: /pkmmain/id/?file=... -> prefix "/pkmmain",
    // klasik skydrop.sbs/download.php?id=... -> prefix "" (resolve/fetch kokten).
    var prefix = "";
    var pm = String(skyUrl || "").match(/^https?:\/\/[^\/]+((?:\/[^\/]+)*?)(?:\/download\.php|\/id\/)/i);
    if (pm) prefix = pm[1];
    var jar = {};
    var landingUrl = skyUrl;
    function storeCookie(c) {
      if (!c) return;
      var kv = String(c).split(";")[0].split("=");
      if (kv.length >= 2) jar[kv[0].trim()] = kv.slice(1).join("=").trim();
    }
    function storeCookies(r) {
      try {
        if (!r || !r.headers) return;
        var arr = [];
        if (typeof r.headers.getSetCookie === "function") {
          try { arr = r.headers.getSetCookie() || []; } catch (e) { arr = []; }
        }
        // Nuvio (QuickJS/React Native) exposes only headers.get(), not getSetCookie().
        if (!arr.length && typeof r.headers.get === "function") {
          var sc = r.headers.get("set-cookie") || r.headers.get("Set-Cookie");
          if (sc) arr = String(sc).split(/,(?=\s*[A-Za-z0-9_-]+=)/);
        }
        arr.forEach(storeCookie);
      } catch (e) {}
    }
    function cookieHeader() {
      var parts = [];
      for (var k in jar) parts.push(k + "=" + jar[k]);
      return parts.join("; ");
    }
    function hdr(referer, extra) {
      var h = headers(referer);
      var c = cookieHeader();
      if (c) h["Cookie"] = c;
      if (extra) for (var k in extra) h[k] = extra[k];
      return h;
    }
    function wait(ms) {
      return new Promise(function (res) { setTimeout(res, ms); });
    }
    // 1) landing page sets the download session cookie
    return fetchTimeout(skyUrl, { headers: hdr(BASE + "/") }).then(function (landed) {
      storeCookies(landed);
      landingUrl = (landed && landed.url) || skyUrl;
      // 2) POST /resolve/ -> JSON
      function tryResolve(count) {
        return fetchTimeout(origin + prefix + "/resolve/", {
          method: "POST",
          headers: hdr(landingUrl, { "Origin": origin }),
          body: ""
        }).then(function (r) {
          storeCookies(r);
          return r.text().then(function (t) {
            // Rate-limit (429/503 HTML sayfasi) JSON degil: backoff ile tekrar dene,
            // zinciri hemen kirma. Retry-After varsa ona uy (en fazla 10 sn bekle).
            if ((r.status === 429 || r.status === 503) && count < 5) {
              var ra = 0;
              try { ra = parseInt(r.headers.get("retry-after"), 10) || 0; } catch (e2) { ra = 0; }
              var waitMs = ra > 0 ? Math.min(ra * 1000, 10000) : Math.min(2500 * (count + 1), 8000);
              return wait(waitMs).then(function () { return tryResolve(count + 1); });
            }
            var j = null;
            try { j = JSON.parse(t); } catch (e) { return null; }
            if (j && j.ready_url) return j.ready_url;
            if (count < 4 && j && (j.pending || j.busy)) {
              var ms2 = j.poll_after_ms || j.retry_after_ms ||
                (j.auto_refresh && j.auto_refresh.retry_after_ms) || 2500;
              return wait(Math.min(ms2 || 2500, 5000)).then(function () { return tryResolve(count + 1); });
            }
            return null;
          });
        }, function () { return null; });
      }
      return tryResolve(0);
    }).then(function (ready) {
      if (!ready) return null;
      // some files may resolve straight to the file
      if (/^https?:\/\//.test(ready) && ready.indexOf("skydrop") === -1 && isFileUrl(ready)) return ready;
      var readyAbs = ready.indexOf("http") === 0 ? ready :
        (ready.charAt(0) === "/" ? origin + ready : origin + prefix + "/" + ready);
      // 3) file-ready page (usually /id/)
      return fetchTimeout(readyAbs, { headers: hdr(landingUrl) }).then(function (pg) {
        storeCookies(pg);
        var pgUrl = (pg && pg.url) || readyAbs;
        // 4) form submit -> 302 Location = direct file
        return fetchTimeout(origin + prefix + "/fetch/", {
          method: "POST",
          headers: hdr(pgUrl, { "Origin": origin, "Content-Type": "application/x-www-form-urlencoded" }),
          body: "",
          redirect: "manual"
        }).then(function (r) {
          storeCookies(r);
          var loc = null;
          try { loc = r.headers.get("location"); } catch (e) {}
          if (loc) {
            if (loc.charAt(0) === "/") loc = origin + loc;
            return isFileUrl(loc) ? loc : null;
          }
          if (r.url && r.url !== origin + prefix + "/fetch/" && /^https?:\/\//.test(r.url)) {
            return isFileUrl(r.url) ? r.url : null;
          }
          return null;
        });
      });
    }).catch(function () { return null; });
  }

  function resolveSkydropRetry(url, attempt) {
    attempt = attempt || 0;
    return resolveSkydrop(url).then(function (r) {
      if (r) return r;
      if (attempt < 1) return resolveSkydropRetry(url, attempt + 1);
      return null;
    });
  }

  function isFileUrl(u) {
    u = String(u || "");
    if (new RegExp("skydrop\\.sbs|flexplayer\\.|magiclinks\\.lol|" + SITE_RE + "|kmphotos\\.cv/(online|download99)\\.php|hubcloud\\.|gdtot\\.|skytech\\.|gamerxyt\\.com|pixeldrain\\.com/u/|gofile\\.io|vikingfile\\.com|bzzhr\\.co|transfer\\.it").test(u)) return false;
    return true;
  }

  // --- download99.php: landing sayfa -> ?dl=r2 / ?dl=worker -> direkt dosya ---
  function resolveDownload99(d99Url) {
    var origin = "https://z1.kmphotos.cv";
    return fetchTimeout(d99Url, { headers: headers("https://w3.magiclinks.lol/") })
      .then(function (r) {
        if (!r.ok) throw new Error("d99 " + r.status);
        return r.text();
      })
      .then(function (html) {
        var links = [];
        var re = /href="([^"]+)"/gi;
        var m;
        while ((m = re.exec(html)) !== null) {
          var u = m[1].replace(/&amp;/g, "&");
          if (u.indexOf("dl=") === -1) continue;
          if (u.indexOf("http") !== 0) {
            u = origin + (u.charAt(0) === "/" ? u : "/download99.php" + u);
          }
          if (links.indexOf(u) === -1) links.push(u);
        }
        links.sort(function (a, b) {
          var ra = a.indexOf("dl=r2") !== -1 ? 0 : 1;
          var rb = b.indexOf("dl=r2") !== -1 ? 0 : 1;
          return ra - rb;
        });
        var chain = Promise.resolve(null);
        links.slice(0, 2).forEach(function (u) {
          chain = chain.then(function (found) {
            if (found) return found;
            return fetchTimeout(u, { headers: headers(d99Url), redirect: "manual" })
              .then(function (r) {
                var loc = null;
                try { loc = r.headers.get("location"); } catch (e) {}
                if (loc) {
                  if (loc.charAt(0) === "/") loc = origin + loc;
                  return isFileUrl(loc) ? loc : null;
                }
                var ru = String((r && r.url) || "");
                if (ru && ru !== u && isFileUrl(ru)) return ru;
                return null;
              })
              .catch(function () { return null; });
          });
        });
        return chain;
      })
      .catch(function () { return null; });
  }

  // Genel (hostu sabit olmayan) zincir denemeleri icin liste basina butce:
  // ayni postun tum w3 sayfalari ayni hostlari kullandigindan olu hostu
  // 8 kez denemek sadece sureyi uzatir (Fight Club'da 52 sn olculdu).
  function takeGeneric(budget) {
    if (!budget) return true;
    if (budget.n <= 0) return false;
    budget.n--;
    return true;
  }

  // resolve one w3 link into 0..n direct streams (R2 / Pixeldrain / HubCloud / Skydrop)
  function resolveW3Link(w3, referer, allowSkydrop, budget) {
    return fetchTimeout(w3.url, { headers: headers(referer) })
      .then(function (r) {
        if (!r.ok) throw new Error("w3 " + r.status);
        return r.text();
      })
      .then(function (html) {
        var parsed = parseW3(html);
        var jobs = [];
        var watchUrl = parsed.watch || (parsed.watchGeneric && takeGeneric(budget) ? parsed.watchGeneric : null);
        if (watchUrl) {
          jobs.push(resolveWatchOnline(watchUrl).then(function (direct) {
            return direct ? [{ url: direct, via: "R2", quality: w3.quality, size: w3.size, label: w3.label }] : [];
          }));
        }
        if (parsed.download99) {
          jobs.push(resolveDownload99(parsed.download99).then(function (direct) {
            return direct ? [{ url: direct, via: "R2", quality: w3.quality, size: w3.size, label: w3.label }] : [];
          }));
        }
        parsed.pixeldrain.slice(0, 1).forEach(function (pd) {
          jobs.push(Promise.resolve([{ url: pd, via: "Pixeldrain", quality: w3.quality, size: w3.size, label: w3.label }]));
        });
        return Promise.all(jobs).then(function (arr) {
          var flat = [];
          arr.forEach(function (a) { flat = flat.concat(a); });
          if (flat.length) return flat;
          if (allowSkydrop === false) return flat;
          // last resort 1: skydrop (download.php -> /resolve/ -> /id/ -> /fetch/)
          var lastResort = Promise.resolve(flat);
          if (parsed.skydrop.length) {
            var skyUrl = parsed.skydrop[0];
            var genericSky = skyUrl.indexOf("skydrop.sbs") === -1;
            if (!genericSky || takeGeneric(budget)) {
              // Klasik sbs zinciri 1 kez tumden tekrar denenir; genel clone tek sefer denenir.
              var skyPromise = genericSky ? resolveSkydrop(skyUrl) : resolveSkydropRetry(skyUrl);
              lastResort = skyPromise.then(function (direct) {
                return direct ? [{ url: direct, via: "Drive", quality: w3.quality, size: w3.size, label: w3.label }] : flat;
              });
            }
          }
          // last resort 2: hubcloud (drive -> gamerxyt -> direct) — olu kod olmaktan cikarildi
          return lastResort.then(function (res) {
            if (res.length || !parsed.hubcloud.length || !takeGeneric(budget)) return res;
            return resolveHubcloud(parsed.hubcloud[0], w3.url, w3.quality, w3.size, w3.label).then(function (hc) {
              return hc.length ? hc : res;
            });
          });
        });
      })
      .catch(function () { return []; });
  }

  // Sinirli paralellik (3): sirayi korur, toplam sureyi dusurur (uhdmovies mapLimit deseni).
  function resolveW3List(list, referer, max, allowSkydrop) {
    var picked = list.slice(0, max || MAX_W3);
    var results = new Array(picked.length);
    var index = 0;
    function next() {
      if (index >= picked.length) return Promise.resolve();
      var i = index++;
      return resolveW3Link(picked[i], referer, allowSkydrop, budget).then(function (streams) {
        results[i] = streams || [];
        return next();
      });
    }
    var runners = [];
    var count = Math.min(3, picked.length);
    var budget = { n: 3 };
    for (var k = 0; k < count; k++) runners.push(next());
    return Promise.all(runners).then(function () {
      var flat = [];
      results.forEach(function (a) { flat = flat.concat(a || []); });
      return flat;
    });
  }

  // --- hubcloud: drive page -> gamerxyt redirector -> direct file (workers.dev) ---
  function resolveHubcloud(hubUrl, referer, quality, size, label) {
    return fetchTimeout(hubUrl, { headers: headers(referer) })
      .then(function (r) {
        if (!r.ok) throw new Error("hub " + r.status);
        return r.text();
      })
      .then(function (html) {
        var m = html.match(/https:\/\/gamerxyt\.com\/hubcloud\.php\?[^"'\s<]+/);
        if (!m) return [];
        return fetchTimeout(m[0], { headers: headers(hubUrl) }).then(function (r2) {
          if (!r2.ok) throw new Error("hub2 " + r2.status);
          return r2.text();
        });
      })
      .then(function (html) {
        if (!html) return [];
        var found = [];
        var re = /href="(https?:\/\/[^"]+)"/gi;
        var a;
        while ((a = re.exec(html)) !== null) {
          var u = a[1];
          if (found.indexOf(u) === -1 &&
              /\.(mkv|mp4|avi|mov|webm)(\?|#|$)/i.test(u) &&
              isFileUrl(u)) {
            found.push({ url: u, via: "HubCloud", quality: quality, size: size, label: label });
            if (found.length >= 3) break;
          }
        }
        return found;
      })
      .catch(function () { return []; });
  }

  // --- kmcloud: /s/<id> kisaltma -> landing sayfasi/final dosya ---
  // Not: host Cloudflare JS challenge arkasinda olabiliyor (403 "Just a moment");
  // fetch tabanli cozum o durumda null doner, zorlamayiz.
  function resolveKmcloud(km, referer) {
    return fetchTimeout(km.url, { headers: headers(referer) }).then(function (r) {
      if (!r || !r.ok) return null;
      var finalUrl = String((r && r.url) || "");
      var ct = "";
      try { ct = r.headers.get("content-type") || ""; } catch (e) { ct = ""; }
      // Final adres dogrudan dosyaysa govdeyi okuma (GB'lik akisi metin yapmayiz).
      if (/video\/|octet-stream/i.test(ct)) {
        try { if (r.body && r.body.cancel) r.body.cancel(); } catch (e2) {}
        return (finalUrl && finalUrl !== km.url && isFileUrl(finalUrl)) ? finalUrl : null;
      }
      return r.text().then(function (html) {
        var vm = html.match(/window\.VIDEO_URL\s*=\s*"([^"]+)"/);
        if (vm) return vm[1];
        var re = /href="(https?:\/\/[^"]+\.(?:mkv|mp4|webm)[^"]*)"/gi;
        var a;
        while ((a = re.exec(html)) !== null) {
          var u = a[1].replace(/&amp;/g, "&");
          if (isFileUrl(u)) return u;
        }
        if (finalUrl && finalUrl !== km.url && isFileUrl(finalUrl)) return finalUrl;
        return null;
      });
    }).then(function (direct) {
      return direct ? { url: direct, via: "KMCloud", quality: km.quality, size: km.size, label: km.label } : null;
    }).catch(function () { return null; });
  }

  function resolveKmcloudList(list, referer) {
    var picked = list.slice(0, MAX_W3);
    var chain = Promise.resolve([]);
    picked.forEach(function (km) {
      chain = chain.then(function (acc) {
        return resolveKmcloud(km, referer).then(function (got) {
          if (got) acc.push(got);
          return acc;
        });
      });
    });
    return chain;
  }

  // --- tv: episodes page -> Episode N link ---
  function findEpisodeLink(html, episode) {
    var want = parseInt(episode, 10);
    var parts = String(html).split(/<div class="ep-row"/i);
    for (var i = 1; i < parts.length; i++) {
      var seg = parts[i];
      var nm = seg.match(/<span class="ep-name">\s*Episode\s*0?(\d+)/i);
      if (!nm || parseInt(nm[1], 10) !== want) continue;
      var sk = seg.match(/(https:\/\/w\d+\.skydrop\.sbs\/download\.php\?id=[^"'\s<]+)/);
      if (sk) return sk[1];
      var fm = seg.match(/href="(https?:\/\/[^"]+\.(?:mkv|mp4)[^"]*)"/i);
      if (fm) return fm[1];
      return null;
    }
    return null;
  }

  function resolveEpisode(epPageUrl, episode, referer) {
    return fetchTimeout(epPageUrl, { headers: headers(referer) })
      .then(function (r) {
        if (!r.ok) throw new Error("ep " + r.status);
        return r.text();
      })
      .then(function (html) {
        var link = findEpisodeLink(html, episode);
        if (!link) return null;
        if (/skydrop\.sbs/.test(link)) {
          return resolveSkydropRetry(link).then(function (direct) {
            return direct ? { url: direct, via: "Skydrop" } : null;
          });
        }
        return isFileUrl(link) ? { url: link, via: "Direct" } : null;
      })
      .catch(function () { return null; });
  }

  function codecFromLabel(s) {
    s = String(s || "").toLowerCase();
    return /x265|hevc|h265|h\.265/.test(s) ? "HEVC" : (/x264|h264|h\.264|avc/.test(s) ? "H.264" : "");
  }

  // Slug/label'dan ses bilgisi: "dual-audio-hindi-english" -> Dual/Multi Audio vb.
  function audioTag(text) {
    var t = String(text || "").toLowerCase();
    if (/dual[- ]audio|multi[- ](audio|language)/.test(t)) return "Dual/Multi Audio";
    if (/hindi/.test(t) && /english/.test(t)) return "Hindi-English";
    if (/hindi/.test(t)) return "Hindi";
    if (/english/.test(t)) return "English";
    return "";
  }

  function makeStream(title, quality, url, via, size, label, referer, bingeGroup, audio) {
    var ctag = codecFromLabel(label);
    var h = { "User-Agent": UA };
    if (referer) h["Referer"] = referer;
    var stream = {
      name: "KMMovies - " + quality + (ctag ? " " + ctag : "") + " (" + via + ")",
      title: title + (size ? " | " + size : "") + (ctag ? " | " + ctag : "") + (audio ? " | " + audio : ""),
      url: url,
      quality: quality,
      isM3u8: false,
      provider: "kmmovies",
      type: "direct",
      headers: h,
      subtitles: []
    };
    if (bingeGroup) stream.behaviorHints = { bingeGroup: bingeGroup };
    return stream;
  }

  // Ayni URL ya da ayni gorunum (name+title) tekrarlarini at: kullaniciya
  // birebir ayni gorunen iki "2160p (Drive)" kaydi listelenmesin.
  function dedupeStreams(list) {
    var seenUrl = {}, seenLabel = {}, out = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || !s.url) continue;
      var lk = String(s.name || "") + "|" + String(s.title || "");
      if (seenUrl[s.url] || seenLabel[lk]) continue;
      seenUrl[s.url] = 1;
      seenLabel[lk] = 1;
      out.push(s);
    }
    return out;
  }

  function qRank(q) {
    q = String(q || "").toLowerCase();
    if (q === "auto") return 2.5;
    if (/2160|4k|uhd/.test(q)) return 5;
    if (/1440|2k/.test(q)) return 4;
    if (/1080|fhd/.test(q)) return 3;
    if (/720|hd/.test(q)) return 2;
    if (/480/.test(q)) return 1;
    return 0;
  }
  function qSort(list) {
    var hd = list.filter(function (s) { return qRank(s.quality) >= 2.5; });
    var base = hd.length ? hd : list;
    base.sort(function (a, b) { return qRank(b.quality) - qRank(a.quality); });
    return base;
  }

  // episode page preference: plain > 10bit > special (2008/hq/bluray)
  function epPageRank(u) {
    u = String(u || "").toLowerCase();
    if (/10bit/.test(u)) return 1;
    if (/2008|bluray|hq/.test(u)) return 2;
    return 0;
  }

  function onSettings() {
    return [
      { type: "header", label: "KMMovies" },
      {
        type: "text",
        key: "tmdbApiKey",
        label: "Personal TMDB API key",
        placeholder: "TMDB v3 API key",
        description: "KMMovies basligi ve yilini bulmak icin TMDB kullanir. Bos birakilirsa gomulu TMDB anahtari kullanilir; istersen kendi v3 anahtarini girebilirsin."
      }
    ];
  }

  function getStreams(tmdbId, mediaType, season, episode, settings) {
    var tag = "[KMMovies]";
    settings = (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) || settings || {};
    var tmdbKey = settings.tmdbApiKey || TMDB_KEY;
    console.log(tag + " Fetching " + mediaType + " " + tmdbId +
      (season ? " S" + season + (episode ? "E" + episode : "") : ""));
    var ctx = {};
    return tmdbLookup(tmdbId, mediaType, tmdbKey).then(function (info) {
      if (!info || !info.title) { console.log(tag + " TMDB lookup failed"); return null; }
      ctx.title = info.title;
      ctx.year = info.year;
      console.log(tag + " TMDB: " + info.title + " (" + info.year + ")");
      return ensureBase().then(function () { return searchDetailUrl(info.title, info.year, mediaType === "tv"); });
    }).then(function (detailUrl) {
      if (!detailUrl || typeof detailUrl !== "string") { console.log(tag + " No match on kmmovies"); return []; }
      ctx.detailUrl = detailUrl;
      console.log(tag + " Match: " + detailUrl);
      return fetchTimeout(detailUrl, { headers: headers(BASE + "/") }).then(function (r) {
        if (!r.ok) throw new Error("Detail " + r.status);
        return r.text();
      });
    }).then(function (html) {
      if (!html) return [];
      if (typeof html !== "string") return html; // already streams array from early return
      var parsed = parseDetail(html, ctx.detailUrl);
      var displayBase = ctx.title + (ctx.year ? " (" + ctx.year + ")" : "");
      if (mediaType === "tv") {
        var wantS = parseInt(season || 1, 10);
        var wantE = parseInt(episode || 1, 10);
        var display = displayBase + " S" + pad2(wantS) + "E" + pad2(wantE);
        // 1) per-episode: episodes.magiclinks.lol season+quality pages
        var selRe = new RegExp("(?:^|[-/])s0?" + wantS + "(?:[-/]|$)", "i");
        var epPages = parsed.episodes.filter(function (w) { return selRe.test(w.url); });
        epPages.sort(function (a, b) {
          var d = qRank(b.quality) - qRank(a.quality);
          if (d) return d;
          return epPageRank(a.url) - epPageRank(b.url);
        });
        var picked = [], seenQ = {};
        epPages.forEach(function (w) {
          var qk = w.quality || "HD";
          if (seenQ[qk]) return;
          seenQ[qk] = 1;
          if (picked.length < 3) picked.push(w);
        });
        var binge = "kmmovies-" + tmdbId + "-s" + wantS;
        var audio = audioTag(ctx.detailUrl);
        // Bolum sayfalari bilerek SIRALI: 3 paralelic skydrop /resolve/ burst'u
        // 429 rate-limit tetikleyebiliyor (canlida dogrulandi). Film tarafindaki
        // w3 paralelligi (3) korunuyor; orada da 429 backoff'u var.
        var chain = Promise.resolve([]);
        picked.forEach(function (pg) {
          chain = chain.then(function (acc) {
            if (acc.length >= 3) return acc;
            return resolveEpisode(pg.url, wantE, ctx.detailUrl).then(function (got) {
              console.log(tag + " ep " + pg.quality + " -> " + (got && got.url ? "ok" : "fail"));
              if (got && got.url) {
                acc.push(makeStream(display, pg.quality, got.url, got.via || "Skydrop", pg.size || "", pg.label, ctx.detailUrl, binge, audio));
              }
              return acc;
            });
          });
        });
        return chain.then(function (streams) {
          if (streams.length) {
            var out0 = dedupeStreams(streams.slice().sort(function (a, b) {
              return qRank(b.quality) - qRank(a.quality);
            })).slice(0, 6);
            console.log(tag + " Found " + out0.length + " streams (episode-wise)");
            return out0;
          }
          // 2) last resort: season packs (combined w3 groups)
          var packs = parsed.w3.filter(function (w) {
            return w.season === null || w.season === wantS;
          });
          if (!packs.length) { console.log(tag + " No episode links / packs"); return []; }
          var order = { "2160p": 0, "1080p": 1, "1440p": 2, "720p": 3, "480p": 4, "HD": 5 };
          packs.sort(function (a, b) {
            return (order[a.quality] === undefined ? 5 : order[a.quality]) -
              (order[b.quality] === undefined ? 5 : order[b.quality]);
          });
          var packDisplay = display + " Pack";
          return resolveW3List(packs, ctx.detailUrl, 4, true).then(function (found) {
            var streams2 = dedupeStreams(qSort(found.map(function (f) {
              return makeStream(packDisplay, f.quality, f.url, f.via, f.size, f.label, ctx.detailUrl, binge, audio);
            }))).slice(0, 10);
            console.log(tag + " Found " + streams2.length + " streams (pack)");
            return streams2;
          });
        });
      }
      // movie: w3 links (yeni sablonda kmcloud kisaltmalari)
      if (!parsed.w3.length && !parsed.kmcloud.length) { console.log(tag + " No w3/kmcloud links"); return []; }
      // prefer 4K first, then 1080p, 720p
      var order = { "2160p": 0, "1080p": 1, "1440p": 2, "720p": 3, "480p": 4, "HD": 5 };
      parsed.w3.sort(function (a, b) {
        return (order[a.quality] === undefined ? 5 : order[a.quality]) -
          (order[b.quality] === undefined ? 5 : order[b.quality]);
      });
      function finishMovie(found) {
        var display = displayBase;
        var streams = dedupeStreams(qSort(found.map(function (f) {
          return makeStream(display, f.quality, f.url, f.via, f.size, f.label, ctx.detailUrl, null, audioTag(ctx.detailUrl));
        }))).slice(0, 10);
        console.log(tag + " Found " + streams.length + " streams");
        return streams;
      }
      return resolveW3List(parsed.w3, ctx.detailUrl, MAX_W3).then(function (found) {
        if (found.length || !parsed.kmcloud.length) return finishMovie(found);
        return resolveKmcloudList(parsed.kmcloud, ctx.detailUrl).then(finishMovie);
      });
    }).catch(function (err) {
      console.log(tag + " Error: " + (err && err.message));
      return [];
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams, onSettings: onSettings };
  } else {
    this.getStreams = getStreams;
    this.onSettings = onSettings;
  }
})();
