/**
 * NetMirror provider — Nuvio (istemci taraflı plugin)
 *
 * Zincir:
 *   netmirror.gg tanitim sayfasi -> "Go to Home" -> net11.cc/home
 *   -> Cloudflare verify2 sayfasi. Sitenin HTML'i bu dogrulama arkasinda
 *   oldugu ve sayfadaki reklam/popup script'leri calistirilmadigi icin
 *   plugin siteyi KAZIMAZ. Bunun yerine NetMirror uygulamasinin kullandigi
 *   NewTV API kesfi kullanilir:
 *     TMDB basligi -> <kesif domainleri>/checknewtv.php -> token_hash (base64)
 *     -> cozulen API tabani (or. tv.imgcdn.kim)
 *     -> /newtv/search.php -> /newtv/post.php (baslik+yil dogrulama)
 *     -> /newtv/player.php -> HLS master m3u8 (coklu ses + altyazi rendisyonu)
 *
 * Notlar:
 *   - Domainler tek tek donuyor; kesif listesi bu yuzden coklu tutulur,
 *     API tabani her calismada checknewtv.php cevabindan cozulur ve
 *     cevap https ile baslamazsa reddedilir.
 *   - Master playlist tek basina dondurulur; ses/altyazi rendisyonlari
 *     playlist icindedir, oynatici Turkce sesi ordan secer.
 *   - Siteden dosya indirilmez, sayfa script'i calistirilmaz; yalnizca
 *     JSON ve m3u8 metin istekleri atilir.
 *
 * Hermes/QuickJS uyumu:
 *   ES5 + Promise bicimi. Yeni nesil sozdizimi ozellikleri ve
 *   Number disindaki yerlesik yardimcilar KULLANILMAZ.
 */
(function () {
  "use strict";

  var TMDB_BASE = "https://api.themoviedb.org/3";
  var TMDB_API_KEY_FALLBACK = "439c478a771f35c05022f9feabcca01c";
  var TIMEOUT = 12000;
  var TAG = "[netmirror]";

  var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:136.0) Gecko/20100101 Firefox/136.0 /OS.GatuNewTV v1.0";
  var BASE_HEADERS = {
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "Pragma": "no-cache",
    "Expires": "0",
    "X-Requested-With": "NetmirrorNewTV v1.0",
    "User-Agent": UA,
    "Accept": "application/json, text/plain, */*"
  };

  var OTT_MAP = { netflix: "nf", primevideo: "pv", hotstar: "hs", disney: "hs" };
  var PLATFORMS = ["netflix", "primevideo", "hotstar", "disney"];

  // checknewtv.php ucu barindiran kesif aynalari (donen token_hash cozulup
  // gercek API tabani olarak kullanilir; bu liste dogrudan API DEGILDIR).
  var DISCOVERY_DOMAINS = [
    "https://mobiledetects.com",
    "https://mobiledetect.app",
    "https://mobidetect.art",
    "https://mobidetect.cc",
    "https://mobidetect.ink",
    "https://mobidetect.live",
    "https://mobidetect.pro",
    "https://mobidetect.shop",
    "https://mobidetect.site",
    "https://mobidetect.space",
    "https://mobidetect.store",
    "https://mobidetect.vip",
    "https://mobidetect.wiki",
    "https://mobidetect.xyz",
    "https://mobidetects.art",
    "https://mobidetects.cc",
    "https://mobidetects.info",
    "https://mobidetects.ink",
    "https://mobidetects.live",
    "https://mobidetects.pro",
    "https://mobidetects.store",
    "https://mobidetects.site",
    "https://mobidetects.space",
    "https://mobidetects.top",
    "https://mobidetects.xyz"
  ];

  var TR_MAP = {
    "ı": "i", "İ": "i", "ş": "s", "Ş": "s", "ğ": "g", "Ğ": "g",
    "ü": "u", "Ü": "u", "ö": "o", "Ö": "o", "ç": "c", "Ç": "c",
    "â": "a", "Â": "a", "î": "i", "Î": "i", "û": "u", "Û": "u",
    "é": "e", "è": "e", "ê": "e", "á": "a", "à": "a", "ä": "a",
    "å": "a", "ñ": "n", "ø": "o", "æ": "ae", "ß": "ss"
  };

  var LANG_CODES = {
    english: "en", eng: "en", en: "en",
    turkish: "tr", tur: "tr", tr: "tr",
    german: "de", deu: "de", de: "de",
    spanish: "es", spa: "es", es: "es",
    french: "fr", fra: "fr", fre: "fr", fr: "fr",
    italian: "it", ita: "it", it: "it",
    japanese: "ja", jpn: "ja", ja: "ja",
    korean: "ko", kor: "ko", ko: "ko",
    portuguese: "pt", por: "pt", pt: "pt",
    russian: "ru", rus: "ru", ru: "ru",
    hindi: "hi", hin: "hi", hi: "hi",
    arabic: "ar", ara: "ar", ar: "ar",
    dutch: "nl", nld: "nl", nl: "nl",
    polish: "pl", pol: "pl", pl: "pl",
    bengali: "bn", ben: "bn", bn: "bn",
    tamil: "ta", tam: "ta", ta: "ta",
    telugu: "te", tel: "te", te: "te",
    malayalam: "ml", mal: "ml", ml: "ml",
    kannada: "kn", kan: "kn", kn: "kn",
    chinese: "zh", chi: "zh", zho: "zh", zh: "zh",
    thai: "th", tha: "th", th: "th",
    indonesian: "id", ind: "id", id: "id",
    urdu: "ur", urd: "ur", ur: "ur"
  };

  var resolvedApiUrl = "";
  var resolvedApiPromise = null;

  // ---------------------------------------------------------------- helpers

  function getSettings(settings) {
    if (typeof SCRAPER_SETTINGS !== "undefined" && SCRAPER_SETTINGS) return SCRAPER_SETTINGS;
    return settings || {};
  }

  function getTmdbKey(settings) {
    var s = getSettings(settings);
    return s.tmdbApiKey || (typeof TMDB_API_KEY !== "undefined" ? TMDB_API_KEY : "") || TMDB_API_KEY_FALLBACK;
  }

  function stripMarks(s) {
    return String(s || "").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "");
  }

  function normTitle(s) {
    var src = stripMarks(s).toLowerCase();
    var out = "";
    for (var i = 0; i < src.length; i++) {
      var ch = src.charAt(i);
      if (TR_MAP[ch] !== undefined) out += TR_MAP[ch];
      else if (/[a-z0-9]/.test(ch)) out += ch;
      else out += " ";
    }
    return out.replace(/\s+/g, " ").trim();
  }

  function atobSafe(str) {
    if (typeof atob === "function") {
      try { return atob(str); } catch (e) {}
    }
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    var output = "";
    str = String(str).replace(/[^A-Za-z0-9\+\/=]/g, "");
    function val(c) {
      if (!c || c === "=") return 64;
      return chars.indexOf(c);
    }
    for (var i = 0; i < str.length;) {
      var e1 = val(str.charAt(i++));
      var e2 = val(str.charAt(i++));
      if (e1 < 0 || e2 < 0) break;
      output += String.fromCharCode((e1 << 2) | (e2 >> 4));
      var e3 = val(str.charAt(i++));
      if (e3 < 0) break;
      if (e3 !== 64) output += String.fromCharCode(((e2 & 15) << 4) | (e3 >> 2));
      var e4 = val(str.charAt(i++));
      if (e4 < 0) break;
      if (e4 !== 64) output += String.fromCharCode(((e3 & 3) << 6) | e4);
    }
    return output;
  }

  function resolveUrl(base, rel) {
    rel = String(rel || "");
    if (/^https?:\/\//i.test(rel)) return rel;
    if (/^\/\//.test(rel)) return "https:" + rel;
    var schemeIdx = base.indexOf("://");
    var hostStart = schemeIdx === -1 ? 0 : schemeIdx + 3;
    var pathStart = base.indexOf("/", hostStart);
    if (pathStart === -1) return base + "/" + rel.replace(/^\//, "");
    if (rel.charAt(0) === "/") return base.slice(0, pathStart) + rel;
    var clean = base.split("#")[0].split("?")[0];
    return clean.slice(0, clean.lastIndexOf("/") + 1) + rel;
  }

  function isHttpLink(s) {
    return /^https?:\/\/[^\s"'<>]+$/i.test(String(s || ""));
  }

  function fetchRaw(url, opts, timeout) {
    if (typeof setTimeout !== "function") return fetch(url, opts || {});
    var timer = null;
    var to = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("timeout")); }, timeout || TIMEOUT);
    });
    return Promise.race([fetch(url, opts || {}), to]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function wait(ms) {
    if (typeof setTimeout !== "function") return Promise.resolve();
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function fetchRawRetry(url, opts, timeout, retries) {
    var attempts = retries || 0;
    function run(n) {
      return fetchRaw(url, opts, timeout).catch(function (err) {
        if (n < attempts) return wait(400 * (n + 1)).then(function () { return run(n + 1); });
        throw err;
      });
    }
    return run(0);
  }

  function requestText(url, opts, retries) {
    return fetchRawRetry(url, opts, TIMEOUT, retries === undefined ? 1 : retries)
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.text();
      })
      .catch(function () { return null; });
  }

  function parseJsonText(txt) {
    var t = String(txt || "").trim();
    if (!t || t.charAt(0) === "<") return null;
    try { return JSON.parse(t); } catch (e) { return null; }
  }

  function fetchJson(url, headers) {
    return requestText(url, { headers: headers || BASE_HEADERS }, 1).then(function (txt) {
      return parseJsonText(txt);
    });
  }

  // TMDB gecici hatalarda (429 vb.) artan gecikmeyle 3 deneme yapar.
  function fetchJsonRetry(url, headers, attempt) {
    var n = attempt || 0;
    return requestText(url, { headers: headers }, 0).then(function (txt) {
      var data = parseJsonText(txt);
      if (!data) throw new Error("gecersiz cevap");
      return data;
    }).catch(function () {
      if (n < 2) {
        return wait(600 * (n + 1)).then(function () { return fetchJsonRetry(url, headers, n + 1); });
      }
      return null;
    });
  }

  function mapLang(name, lang) {
    var byName = LANG_CODES[String(name || "").toLowerCase().trim()];
    if (byName) return byName;
    var byLang = LANG_CODES[String(lang || "").toLowerCase().trim()];
    if (byLang) return byLang;
    var raw = String(lang || "").toLowerCase().replace(/[^a-z]/g, "");
    return raw || "und";
  }

  // -------------------------------------------------------------- API kesfi

  function resolveApiUrl() {
    if (resolvedApiUrl) return Promise.resolve(resolvedApiUrl);
    if (resolvedApiPromise) return resolvedApiPromise;
    resolvedApiPromise = new Promise(function (resolve, reject) {
      var remaining = DISCOVERY_DOMAINS.length;
      var done = false;
      function failOne() {
        remaining--;
        if (remaining <= 0 && !done) {
          resolvedApiPromise = null;
          reject(new Error("API tabani bulunamadi"));
        }
      }
      DISCOVERY_DOMAINS.forEach(function (base) {
        requestText(base + "/checknewtv.php", { headers: BASE_HEADERS }, 0).then(function (txt) {
          if (done) return;
          var data = parseJsonText(txt);
          var resolved = "";
          if (data && data.token_hash) resolved = atobSafe(data.token_hash).replace(/\/+$/, "").trim();
          if (isHttpLink(resolved)) {
            done = true;
            resolvedApiUrl = resolved;
            resolve(resolved);
          } else {
            failOne();
          }
        }, function () { failOne(); });
      });
    });
    return resolvedApiPromise;
  }

  function ottHeaders(ott, extra) {
    var h = {};
    for (var k in BASE_HEADERS) h[k] = BASE_HEADERS[k];
    h["Ott"] = ott;
    if (extra) for (var k2 in extra) h[k2] = extra[k2];
    return h;
  }

  // -------------------------------------------------------------- TMDB bilgisi

  function addTitle(titles, value) {
    var clean = stripMarks(value).trim();
    if (!normTitle(clean) || titles.length >= 8) return;
    for (var i = 0; i < titles.length; i++) {
      if (normTitle(titles[i]) === normTitle(clean)) return;
    }
    titles.push(clean);
  }

  function addAlternatives(titles, data, mediaType) {
    if (!data || !data.alternative_titles) return;
    var list = mediaType === "tv" ? data.alternative_titles.results : data.alternative_titles.titles;
    if (!list) return;
    for (var i = 0; i < list.length && titles.length < 8; i++) addTitle(titles, list[i] && list[i].title);
  }

  function fetchTmdbInfo(apiKey, tmdbId, mediaType) {
    function urlFor(lang) {
      return TMDB_BASE + "/" + mediaType + "/" + encodeURIComponent(tmdbId) +
        "?api_key=" + encodeURIComponent(apiKey) +
        "&language=" + lang + "&append_to_response=alternative_titles";
    }
    var headers = { "User-Agent": UA, "Accept": "application/json" };
    return Promise.all([fetchJsonRetry(urlFor("en-US"), headers, 0), fetchJsonRetry(urlFor("tr-TR"), headers, 0)])
      .then(function (arr) {
        var en = arr[0], tr = arr[1];
        var d = en || tr;
        if (!d || d.success === false) return null;
        var isTv = mediaType === "tv";
        var titles = [];
        addTitle(titles, isTv ? d.original_name : d.original_title);
        addTitle(titles, en && (isTv ? en.name : en.title));
        addTitle(titles, tr && (isTv ? tr.name : tr.title));
        addAlternatives(titles, en, mediaType);
        addAlternatives(titles, tr, mediaType);
        if (!titles.length) return null;
        return {
          titles: titles,
          display: stripMarks((en && (isTv ? en.name : en.title)) || (tr && (isTv ? tr.name : tr.title)) || titles[0]),
          year: String((en && (isTv ? en.first_air_date : en.release_date)) || (tr && (isTv ? tr.first_air_date : tr.release_date)) || "").slice(0, 4),
          originalLanguage: d.original_language || ""
        };
      });
  }

  // -------------------------------------------------------------- eslesme

  function scoreTitle(candidate, titles) {
    var a = normTitle(candidate);
    if (!a) return 0;
    var best = 0;
    for (var i = 0; i < titles.length; i++) {
      var b = normTitle(titles[i]);
      if (!b) continue;
      if (a === b) return 100;
      if ((" " + a + " ").indexOf(" " + b + " ") !== -1 || (" " + b + " ").indexOf(" " + a + " ") !== -1) {
        if (best < 70) best = 70;
        continue;
      }
      var ta = a.split(" "), tb = b.split(" "), common = 0;
      for (var j = 0; j < ta.length; j++) {
        if (ta[j].length > 2 && tb.indexOf(ta[j]) !== -1) common++;
      }
      var s = Math.round((60 * common) / Math.max(ta.length, tb.length, 1));
      if (s > best) best = s;
    }
    return best;
  }

  function pickSearchResult(results, titles) {
    if (!results || !results.length) return null;
    var best = null, bestScore = -1;
    for (var i = 0; i < results.length; i++) {
      if (!results[i] || !results[i].id) continue;
      var s = scoreTitle(results[i].t, titles);
      if (s > bestScore) { bestScore = s; best = results[i]; }
    }
    return bestScore >= 50 ? best : null;
  }

  // post.php baslik + yil dogrular (arama sonucu yilsiz doner; yanlis
  // yapim burda elenir, or. ayni adli eski/yeni filmler).
  function validatePost(postData, info) {
    if (!postData || !info) return false;
    var py = parseInt(postData.year, 10) || 0;
    var iy = parseInt(info.year, 10) || 0;
    if (py && iy && Math.abs(py - iy) > 1) return false;
    if (postData.title && scoreTitle(postData.title, info.titles) < 50) return false;
    return true;
  }

  // -------------------------------------------------------------- bolumler

  function parseEpisodes(postData) {
    var episodes = [];
    if (!postData) return episodes;
    var selectedIdx = -1;
    if (postData.season) {
      for (var i = 0; i < postData.season.length; i++) {
        if (postData.season[i] && postData.season[i].selected === true) selectedIdx = i;
      }
    }
    var selectedNum = selectedIdx >= 0 ? selectedIdx + 1 : null;
    if (postData.episodes) {
      postData.episodes.filter(function (e) { return e !== null; }).forEach(function (ep) {
        var epNum = ep.ep ? parseInt(ep.ep, 10) : (ep.epNum ? parseInt(String(ep.epNum).replace("E", ""), 10) : null);
        var sNum = selectedNum || (ep.sNum ? parseInt(String(ep.sNum).replace("S", ""), 10) : null);
        if (ep.id) episodes.push({ id: ep.id, s: sNum, ep: epNum });
      });
    }
    return episodes;
  }

  function fetchEpisodesPage(seasonId, page, seasonNumber, apiBase, ott) {
    var episodes = [];
    if (page > 20) return Promise.resolve(episodes);
    var url = apiBase + "/newtv/episodes.php?id=" + encodeURIComponent(seasonId) + "&page=" + page;
    return fetchJson(url, ottHeaders(ott)).then(function (data) {
      if (!data) return episodes;
      if (data.episodes) {
        data.episodes.filter(function (e) { return e !== null; }).forEach(function (ep) {
          var epNum = ep.ep ? parseInt(ep.ep, 10) : (ep.epNum ? parseInt(String(ep.epNum).replace("E", ""), 10) : null);
          var sNum = seasonNumber || (ep.sNum ? parseInt(String(ep.sNum).replace("S", ""), 10) : null);
          if (ep.id) episodes.push({ id: ep.id, s: sNum, ep: epNum });
        });
      }
      if (data.nextPageShow === 1) {
        return fetchEpisodesPage(seasonId, page + 1, seasonNumber, apiBase, ott).then(function (more) { return episodes.concat(more); });
      }
      return episodes;
    });
  }

  function getAllEpisodes(contentId, postData, ott, apiBase) {
    var episodes = parseEpisodes(postData);
    var selectedIdx = -1, selectedId = null;
    if (postData && postData.season) {
      for (var i = 0; i < postData.season.length; i++) {
        if (postData.season[i] && postData.season[i].selected === true) selectedIdx = i;
      }
      var selectedNum = selectedIdx >= 0 ? selectedIdx + 1 : null;
      if (selectedIdx >= 0) selectedId = postData.season[selectedIdx].id;
      else if (postData.nextPageSeason) selectedId = postData.nextPageSeason;
    }
    var chain = Promise.resolve(episodes);
    if (postData && postData.nextPageShow === 1 && selectedId) {
      chain = chain.then(function (eps) {
        return fetchEpisodesPage(selectedId, 2, selectedNum, apiBase, ott).then(function (more) { return eps.concat(more); });
      });
    }
    if (postData && postData.season) {
      postData.season.forEach(function (season, index) {
        if (!season || !season.id || season.id === selectedId) return;
        chain = chain.then(function (eps) {
          return fetchEpisodesPage(season.id, 1, index + 1, apiBase, ott).then(function (more) { return eps.concat(more); });
        });
      });
    }
    return chain;
  }

  // -------------------------------------------------------------- HLS master

  function parseMaster(pl, masterUrl) {
    var text = String(pl || "");
    var best = 0;
    var re = /RESOLUTION=(\d+)x(\d+)/g, m;
    while ((m = re.exec(text)) !== null) {
      var side = Math.min(parseInt(m[1], 10), parseInt(m[2], 10));
      if (side > best) best = side;
    }
    var quality = "Auto";
    if (best >= 2000) quality = "2160p";
    else if (best >= 1000) quality = "1080p";
    else if (best >= 700) quality = "720p";
    else if (best >= 450) quality = "480p";

    var audios = [], subs = [];
    var mediaRe = /#EXT-X-MEDIA:([^\n]+)/g, mm;
    while ((mm = mediaRe.exec(text)) !== null) {
      var line = mm[1];
      var type = (line.match(/TYPE=([A-Z]+)/) || [])[1] || "";
      var name = ((line.match(/NAME="([^"]+)"/) || [])[1] || "").trim();
      var lang = ((line.match(/LANGUAGE="([^"]+)"/) || [])[1] || "").trim();
      var uri = ((line.match(/URI="([^"]+)"/) || [])[1] || "").trim();
      if (type === "AUDIO" && name) audios.push({ name: name, lang: lang || "und", uri: uri ? resolveUrl(masterUrl, uri) : "" });
      if (type === "SUBTITLES" && uri) subs.push({ label: name || lang, lang: lang, url: resolveUrl(masterUrl, uri) });
    }
    var hasTurkishAudio = false;
    for (var i = 0; i < audios.length; i++) {
      if (/turkish/i.test(audios[i].name) || audios[i].lang === "tur" || audios[i].lang === "tr") hasTurkishAudio = true;
    }
    return { quality: quality, audios: audios, subs: subs, hasTurkishAudio: hasTurkishAudio };
  }

  // -------------------------------------------------------------- platform akisi

  function fetchFromPlatform(platformKey, info, mediaType, season, episode, display) {
    var ott = OTT_MAP[platformKey];
    return resolveApiUrl().then(function (apiBase) {
      function trySearch(idx) {
        if (idx >= info.titles.length) return Promise.resolve(null);
        return fetchJson(apiBase + "/newtv/search.php?s=" + encodeURIComponent(info.titles[idx]), ottHeaders(ott)).then(function (searchData) {
          if (searchData && searchData.searchResult && searchData.searchResult.length) {
            var result = pickSearchResult(searchData.searchResult, info.titles);
            if (result) return { result: result, searchData: searchData };
          }
          return trySearch(idx + 1);
        });
      }
      return trySearch(0).then(function (found) {
        if (!found) return null;
        var result = found.result;
        var contentId = result.id;
        return fetchJson(apiBase + "/newtv/post.php?id=" + encodeURIComponent(contentId), ottHeaders(ott, { Lastep: "", Usertoken: "" })).then(function (postData) {
          if (!postData || !validatePost(postData, info)) return null;
          var isSeries = postData.type === "t" || (postData.episodes && postData.episodes.filter(function (e) { return e !== null; }).length > 0);
          if (!isSeries && mediaType === "tv") return null;
          if (isSeries && mediaType === "movie" && postData.type === "t") return null;
          var targetId = postData.main_id || contentId;
          var chain = Promise.resolve(targetId);
          if (mediaType === "tv") {
            chain = getAllEpisodes(contentId, postData, ott, apiBase).then(function (episodes) {
              var targetEp = null;
              episodes.forEach(function (ep) {
                if (ep && ep.s === season && ep.ep === episode) targetEp = ep;
              });
              if (!targetEp) return null;
              return targetEp.id;
            });
          } else {
            if (isSeries) return null;
          }
          return chain.then(function (tid) {
            if (!tid) return null;
            return fetchJson(apiBase + "/newtv/player.php?id=" + encodeURIComponent(tid), ottHeaders(ott, { Usertoken: "" })).then(function (response) {
              if (!response || !isHttpLink(response.video_link)) return null;
              var masterUrl = response.video_link;
              var referer = isHttpLink(response.referer) ? response.referer : apiBase;
              return requestText(masterUrl, { headers: { "User-Agent": UA, "Referer": referer, "Accept": "*/*" } }, 1).then(function (pl) {
                if (!pl || pl.indexOf("#EXTM3U") === -1) return null;
                var meta = parseMaster(pl, masterUrl);
                var subs = [];
                for (var i = 0; i < meta.subs.length; i++) {
                  var s = meta.subs[i];
                  if (!s.url) continue;
                  subs.push({
                    url: s.url,
                    language: mapLang(s.label, s.lang),
                    name: s.label,
                    headers: { "User-Agent": UA, "Referer": referer }
                  });
                }
                var extras = [];
                if (meta.audios.length) extras.push(meta.audios.length + " ses");
                if (meta.subs.length) extras.push(meta.subs.length + " altyazi");
                var langs = meta.audios.map(function (a) { return a.name; }).join(", ");
                var platformName = platformKey.charAt(0).toUpperCase() + platformKey.slice(1);
                return {
                  name: "NetMirror (" + platformName + ") - " + meta.quality + (meta.hasTurkishAudio ? " [TR Dublaj]" : ""),
                  title: display + "\n" + meta.quality + " [HLS]" + (extras.length ? " | " + extras.join(", ") : "") + (langs ? "\nSes: " + langs : ""),
                  url: masterUrl,
                  quality: meta.quality,
                  isM3u8: true,
                  type: "hls",
                  language: meta.hasTurkishAudio ? "tr" : "en",
                  provider: "netmirror",
                  headers: { "User-Agent": UA, "Referer": referer },
                  subtitles: subs
                };
              });
            });
          });
        });
      });
    }).catch(function () { return null; });
  }

  // -------------------------------------------------------------- getStreams

  function getStreams(tmdbId, mediaType, season, episode, settings) {
    var isTv = mediaType === "tv" || mediaType === "series";
    var mt = isTv ? "tv" : "movie";
    var s = parseInt(season, 10) || 1, e = parseInt(episode, 10) || 1;
    var apiKey = getTmdbKey(settings);
    if (!apiKey || !tmdbId) return Promise.resolve([]);
    return fetchTmdbInfo(apiKey, tmdbId, mt).then(function (info) {
      if (!info || !info.titles.length) {
        console.log(TAG + " TMDB bilgisi alinamadi");
        return [];
      }
      var display = info.display + (info.year ? " (" + info.year + ")" : "") + (isTv ? " S" + s + "E" + e : "");
      console.log(TAG + " Araniyor: " + info.titles.join(" | ") + (info.year ? " (" + info.year + ")" : ""));
      var promises = PLATFORMS.map(function (pk) { return fetchFromPlatform(pk, info, mt, s, e, display); });
      return Promise.all(promises).then(function (results) {
        var out = [], seen = {};
        results.forEach(function (r) {
          if (!r || !r.url || seen[r.url]) return;
          seen[r.url] = true;
          out.push(r);
        });
        function qRank(q) {
          q = String(q || "").toLowerCase();
          if (/2160|4k|uhd/.test(q)) return 5;
          if (/1080|fhd/.test(q)) return 3;
          if (/720|hd/.test(q)) return 2;
          if (/480|sd/.test(q)) return 1;
          return 0;
        }
        out.sort(function (a, b) {
          var at = /dublaj/i.test(a.name) ? 1 : 0, bt = /dublaj/i.test(b.name) ? 1 : 0;
          if (at !== bt) return bt - at;
          return qRank(b.quality) - qRank(a.quality);
        });
        console.log(TAG + " Kaynak bulundu: " + out.length);
        return out;
      });
    }).catch(function () { return []; });
  }

  function onSettings() { return []; }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      getStreams: getStreams,
      onSettings: onSettings,
      // Sadece Node regresyon testleri icin; Nuvio calisma zamaninda kullanilmaz.
      _test: {
        normTitle: normTitle,
        scoreTitle: scoreTitle,
        pickSearchResult: pickSearchResult,
        validatePost: validatePost,
        parseEpisodes: parseEpisodes,
        parseMaster: parseMaster,
        atobSafe: atobSafe,
        resolveUrl: resolveUrl,
        mapLang: mapLang,
        isHttpLink: isHttpLink
      }
    };
  } else {
    this.getStreams = getStreams;
    this.onSettings = onSettings;
  }
})();
