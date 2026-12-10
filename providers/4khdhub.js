"use strict";
var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
var __async = (__this, __arguments, generator) => {
  return new Promise((resolve, reject) => {
    var fulfilled = (value) => {
      try {
        step(generator.next(value));
      } catch (e) {
        reject(e);
      }
    };
    var rejected = (value) => {
      try {
        step(generator.throw(value));
      } catch (e) {
        reject(e);
      }
    };
    var step = (x) => x.done ? resolve(x.value) : Promise.resolve(x.value).then(fulfilled, rejected);
    step((generator = generator.apply(__this, __arguments)).next());
  });
};
// Calisan domain: domains.json'dan gunellenir; yedek olarak 4khdhub.one kullanilir.
var BASE_URL = "https://4khdhub.one";
var TMDB_API_KEY = "439c478a771f35c05022f9feabcca01c";
var USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
var PLAY_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36";
var DOMAINS_URL = "https://raw.githubusercontent.com/phisher98/TVVVV/refs/heads/main/domains.json";
var domainCache = { url: BASE_URL, ts: 0 };
function fetchLatestDomain() {
  return __async(this, null, function* () {
    const now = Date.now();
    // Cache'i 10 dk tut (eski domain cok cok eskise sorun olmasin diye kisa)
    if (now - domainCache.ts < 6e5)
      return domainCache.url;
    try {
      const response = yield fetch(DOMAINS_URL, { headers: { "User-Agent": USER_AGENT } });
      const data = yield response.json();
      if (data && data["4khdhub"]) {
        domainCache.url = data["4khdhub"];
        domainCache.ts = now;
      }
    } catch (e) {
    }
    return domainCache.url;
  });
}
function fetchText(_0) {
  return __async(this, arguments, function* (url, options = {}) {
    const retries = options.retries !== void 0 ? options.retries : 3;
    const delay = options.delay !== void 0 ? options.delay : 1e3;
    for (let i = 0; i <= retries; i++) {
      try {
        const response = yield fetch(url, {
          headers: __spreadValues({
            "User-Agent": USER_AGENT
          }, options.headers)
        });
        return yield response.text();
      } catch (err) {
        console.log(`[4KHDHub] Request failed for ${url}: ${err.message}${i < retries ? `, retrying (${i + 1}/${retries})...` : ""}`);
      }
      if (i < retries) {
        yield new Promise((r) => setTimeout(r, delay * Math.pow(2, i)));
      }
    }
    return null;
  });
}
function getTmdbDetails(tmdbId, type) {
  return __async(this, null, function* () {
    const isSeries = type === "series" || type === "tv";
    const endpoint = isSeries ? "tv" : "movie";
    const url = `https://api.themoviedb.org/3/${endpoint}/${tmdbId}?api_key=${TMDB_API_KEY}${isSeries ? "&append_to_response=external_ids" : ""}`;
    console.log(`[4KHDHub] Fetching TMDB details from: ${url}`);
    try {
      const response = yield fetch(url);
      const data = yield response.json();
      if (isSeries) {
        return {
          title: data.name,
          year: data.first_air_date ? parseInt(data.first_air_date.split("-")[0]) : 0,
          imdbId: (data.external_ids && data.external_ids.imdb_id) || "",
          runtime: (data.episode_run_time && data.episode_run_time[0]) || null
        };
      } else {
        return {
          title: data.title,
          year: data.release_date ? parseInt(data.release_date.split("-")[0]) : 0,
          imdbId: data.imdb_id || "",
          runtime: data.runtime != null ? data.runtime : null
        };
      }
    } catch (error) {
      console.log(`[4KHDHub] TMDB request failed: ${error.message}`);
      return null;
    }
  });
}
function atob(input) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
  let str = String(input).replace(/=+$/, "");
  if (str.length % 4 === 1) {
    throw new Error("'atob' failed: The string to be decoded is not correctly encoded.");
  }
  let output = "";
  for (let bc = 0, bs, buffer, i = 0; buffer = str.charAt(i++); ~buffer && (bs = bc % 4 ? bs * 64 + buffer : buffer, bc++ % 4) ? output += String.fromCharCode(255 & bs >> (-2 * bc & 6)) : 0) {
    buffer = chars.indexOf(buffer);
  }
  return output;
}
function rot13Cipher(str) {
  return str.replace(/[a-zA-Z]/g, function(c) {
    return String.fromCharCode((c <= "Z" ? 90 : 122) >= (c = c.charCodeAt(0) + 13) ? c : c - 26);
  });
}
function levenshteinDistance(s, t) {
  if (s === t)
    return 0;
  const n = s.length;
  const m = t.length;
  if (n === 0)
    return m;
  if (m === 0)
    return n;
  const d = [];
  for (let i = 0; i <= n; i++) {
    d[i] = [];
    d[i][0] = i;
  }
  for (let j = 0; j <= m; j++) {
    d[0][j] = j;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = s.charAt(i - 1) === t.charAt(j - 1) ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  return d[n][m];
}
function parseBytes(val) {
  if (typeof val === "number")
    return val;
  if (!val)
    return 0;
  const match = val.match(/^([0-9.]+)\s*([a-zA-Z]+)$/);
  if (!match)
    return 0;
  const num = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  let multiplier = 1;
  if (unit.indexOf("k") === 0)
    multiplier = 1024;
  else if (unit.indexOf("m") === 0)
    multiplier = 1024 * 1024;
  else if (unit.indexOf("g") === 0)
    multiplier = 1024 * 1024 * 1024;
  else if (unit.indexOf("t") === 0)
    multiplier = 1024 * 1024 * 1024 * 1024;
  return num * multiplier;
}
function formatBytes(val) {
  if (val === 0)
    return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  let i = Math.floor(Math.log(val) / Math.log(k));
  if (i < 0)
    i = 0;
  return parseFloat((val / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}
function normalizeTitleWords(value) {
  return String(value || "").toLowerCase().replace(/\[.*?]/g, " ").replace(/\b(the|a|an|directors?|cut)\b/g, " ").replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
}
function titleWordScore(expected, candidate) {
  const want = normalizeTitleWords(expected);
  if (!want.length)
    return 0;
  const have = {};
  normalizeTitleWords(candidate).forEach((w) => {
    have[w] = true;
  });
  let hits = 0;
  want.forEach((w) => {
    if (have[w])
      hits++;
  });
  return hits / want.length;
}
function hostOfUrl(url) {
  const m = /^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\/(?:[^\/?#@]*@)?([^\/?#:]*)/.exec(String(url || "").trim());
  return m ? m[1].toLowerCase() : "";
}
function resolveRelativeUrl(href, base) {
  href = String(href || "").replace(/&amp;/g, "&").trim();
  if (!href)
    return "";
  if (/^https?:\/\//i.test(href))
    return href;
  const bm = /^([a-zA-Z][a-zA-Z0-9+.\-]*:)\/\/([^\/?#]*)([^?#]*)(\?[^#]*)?/.exec(String(base || ""));
  if (!bm)
    return href;
  if (href.indexOf("//") === 0)
    return bm[1] + href;
  const head = bm[1] + "//" + bm[2];
  if (href.charAt(0) === "/")
    return head + href;
  const path = bm[3] || "/";
  const dir = path.substring(0, path.lastIndexOf("/") + 1);
  return head + dir + href;
}
function isDirectFileLink(href, host) {
  if (!href || /^(javascript:|data:|mailto:)/i.test(href))
    return false;
  const cleanPath = href.split(/[?#]/)[0];
  if (/\.(zip|rar)$/i.test(cleanPath))
    return false;
  // Ara sayfa/proxy sayilan hostlar dogrudan dosya degildir.
  if (/hubcloud|gamerxyt|gdflix/i.test(host) || /dl\.php/i.test(href))
    return false;
  // workers.dev: ?id= proxy'leri degil, yolu .mkv/.mp4 ile biten dosya linkleri
  // asagidaki uzanti kontrolunden gecer (son care katmani).
  if (/^pixeldrain\.(com|dev)$/i.test(host))
    return false;
  if (/\.r2\.dev$/.test(host) || /\.r2\.cloudflarestorage\.com$/.test(host) || /(^|\.)fsl-buckets\.life$/.test(host) || host === "video-downloads.googleusercontent.com")
    return true;
  return /\.(mkv|mp4|m4v|webm)$/i.test(cleanPath);
}
var cheerio = require("cheerio-without-node-native");
function fetchPageUrl(name, year, isSeries, season, imdbId) {
  return __async(this, null, function* () {
    const domain = yield fetchLatestDomain();
    // Faz 2: Once WP-JSON uzerinden IMDb ID ile dogrudan post bul.
    if (imdbId) {
      try {
        const wpUrl = `${domain}/wp-json/wp/v2/posts?search=${encodeURIComponent(imdbId)}`;
        console.log(`[4KHDHub] WP-JSON Search URL: ${wpUrl}`);
        const wpText = yield fetchText(wpUrl);
        if (wpText && wpText.trim().charAt(0) === "[") {
          const posts = JSON.parse(wpText);
          if (Array.isArray(posts) && posts.length > 0 && posts[0] && posts[0].link) {
            console.log(`[4KHDHub] Found page via WP-JSON/IMDb: ${posts[0].link}`);
            return posts[0].link;
          }
        }
      } catch (e) {
        console.log(`[4KHDHub] WP-JSON IMDb search failed, falling back to HTML search: ${e.message}`);
      }
    }
    const searchTerm = isSeries && season ? `${name} Season ${season}` : `${name} ${year || ""}`.trim();
    const searchUrl = `${domain}/?s=${encodeURIComponent(searchTerm)}`;
    console.log(`[4KHDHub] Search Request URL: ${searchUrl}`);
    const html = yield fetchText(searchUrl);
    if (!html) {
      console.log("[4KHDHub] Search failed: No HTML response");
      return null;
    }
    const $ = cheerio.load(html);
    const targetType = isSeries ? "Series" : "Movies";
    console.log(`[4KHDHub] Parsing search results for type: ${targetType}`);
    let best = null;
    let bestLev = null;
    $(".movie-card").each((_, el) => {
      const hasFormat = $(el).find(`.movie-card-format:contains("${targetType}")`).length > 0;
      if (!hasFormat)
        return;
      const movieCardTitle = $(el).find(".movie-card-title").text().replace(/\[.*?]/g, "").trim();
      let href = $(el).attr("href");
      if (!href)
        href = $(el).find("a").first().attr("href");
      if (!movieCardTitle || !href)
        return;
      const metaText = $(el).find(".movie-card-meta").text();
      const ym = metaText.match(/\b(19|20)\d{2}\b/);
      const movieCardYear = ym ? parseInt(ym[0], 10) : NaN;
      let score = titleWordScore(name, movieCardTitle);
      if (year && !isNaN(movieCardYear)) {
        if (movieCardYear === +year)
          score += 0.35;
        else if (Math.abs(movieCardYear - year) > 1)
          score -= 0.5;
      }
      if (isSeries && season) {
        const sm = movieCardTitle.match(/(?:season\s*|s)(\d+)/i);
        if (sm) {
          if (parseInt(sm[1], 10) === +season)
            score += 0.4;
          else
            score -= 0.6;
        }
      }
      const distance = levenshteinDistance(movieCardTitle.toLowerCase(), name.toLowerCase());
      console.log(`[4KHDHub] Checking: "${movieCardTitle}" (Score: ${score.toFixed(2)}, Dist: ${distance}) vs "${name}"`);
      const absoluteHref = resolveRelativeUrl(href, domain + "/");
      if (!best || score > best.score)
        best = { url: absoluteHref, score };
      if (distance < 5 && (!year || isNaN(movieCardYear) || Math.abs(movieCardYear - year) <= 1) && (!bestLev || distance < bestLev.distance))
        bestLev = { url: absoluteHref, distance };
    });
    if (best && best.score >= 0.5) {
      console.log(`[4KHDHub] Found page via best card score ${best.score.toFixed(2)}: ${best.url}`);
      return best.url;
    }
    if (bestLev) {
      console.log(`[4KHDHub] Found page via Levenshtein fallback (dist ${bestLev.distance}): ${bestLev.url}`);
      return bestLev.url;
    }
    console.log("[4KHDHub] No matching cards found after filtering");
    return null;
  });
}
var cheerio2 = require("cheerio-without-node-native");
function resolveRedirectUrl(redirectUrl) {
  return __async(this, null, function* () {
    if (redirectUrl.includes("hubcloud.") || redirectUrl.includes("hubdrive.")) {
      return redirectUrl;
    }
    const redirectHtml = yield fetchText(redirectUrl);
    if (!redirectHtml)
      return redirectUrl;
    try {
      const redirectDataMatch = redirectHtml.match(/'o','(.*?)'/);
      if (!redirectDataMatch)
        return redirectUrl;
      const step1 = atob(redirectDataMatch[1]);
      const step2 = atob(step1);
      const step3 = rot13Cipher(step2);
      const step4 = atob(step3);
      const redirectData = JSON.parse(step4);
      if (redirectData && redirectData.o) {
        return atob(redirectData.o);
      }
    } catch (e) {
      console.log(`[4KHDHub] Error resolving redirect: ${e.message}`);
    }
    return redirectUrl;
  });
}
function extractSourceResults($, el, pageUrl) {
  return __async(this, null, function* () {
    const localHtml = $(el).html();
    const sizeMatch = localHtml.match(/([\d.]+ ?[GM]B)/);
    const heightMatch = localHtml.match(/\d{3,}p/);
    const title = $(el).find(".file-title, .episode-file-title").text().trim();
    let height = heightMatch ? parseInt(heightMatch[0]) : 0;
    if (height === 0 && (title.includes("4K") || title.includes("4k") || localHtml.includes("4K") || localHtml.includes("4k"))) {
      height = 2160;
    }
    const meta = {
      bytes: sizeMatch ? parseBytes(sizeMatch[1]) : 0,
      height,
      title
    };
    const hubCloudLink = $(el).find("a").filter((_, a) => {
      const text = $(a).text();
      const href = $(a).attr("href") || "";
      return text.includes("HubCloud") || href.includes("hubcloud.") || href.includes("hubcloud/");
    }).attr("href");
    if (hubCloudLink) {
      const resolved = yield resolveRedirectUrl(resolveRelativeUrl(hubCloudLink, pageUrl || ""));
      return { url: resolved, meta };
    }
    const hubDriveLink = $(el).find("a").filter((_, a) => {
      const text = $(a).text();
      const href = $(a).attr("href") || "";
      return text.includes("HubDrive") || href.includes("hubdrive.") || href.includes("hubdrive/");
    }).attr("href");
    if (hubDriveLink) {
      const resolvedDrive = yield resolveRedirectUrl(resolveRelativeUrl(hubDriveLink, pageUrl || ""));
      if (resolvedDrive) {
        const hubDriveHtml = yield fetchText(resolvedDrive);
        if (hubDriveHtml) {
          const $2 = cheerio2.load(hubDriveHtml);
          const innerCloudLink = $2('a:contains("HubCloud")').attr("href") || $2("a").filter((_, a) => {
            const text = $2(a).text();
            const href = $2(a).attr("href") || "";
            return text.includes("HubCloud") || href.includes("hubcloud.") || href.includes("hubcloud/");
          }).attr("href");
          if (innerCloudLink) {
            return { url: resolveRelativeUrl(innerCloudLink, resolvedDrive), meta };
          }
        }
      }
    }
    return null;
  });
}
function navLinkParam(url) {
  const m = String(url || "").match(/[?&]link=([^&#]+)/);
  if (!m)
    return "";
  try {
    return decodeURIComponent(m[1].replace(/\+/g, "%20"));
  } catch (e) {
    return m[1];
  }
}
function resolveNavLink(navUrl, referer) {
  return __async(this, null, function* () {
    let current = navUrl || "";
    let currentReferer = referer || "";
    const visited = {};
    for (let depth = 0; depth < 6 && current; depth++) {
      if (isDirectFileLink(current, hostOfUrl(current)))
        return current;
      if (/dl\.php/i.test(current)) {
        const paramLink = navLinkParam(current);
        if (paramLink && isDirectFileLink(paramLink, hostOfUrl(paramLink)))
          return paramLink;
        if (paramLink && paramLink !== current) {
          current = paramLink;
          continue;
        }
      }
      if (visited[current])
        break;
      visited[current] = true;
      let response;
      try {
        response = yield fetch(current, { headers: { "User-Agent": PLAY_USER_AGENT, Referer: currentReferer || current }, redirect: "manual" });
      } catch (e) {
        console.log(`[4KHDHub] Nav resolve fetch failed for ${current}: ${e.message}`);
        return "";
      }
      if (!response)
        return "";
      const status = response.status || 0;
      const location = response.headers && typeof response.headers.get === "function" ? response.headers.get("location") : "";
      const finalUrl = response.url || current;
      if (status >= 300 && status < 400 && location) {
        try {
          if (response.body && response.body.cancel)
            yield response.body.cancel();
        } catch (e) {
        }
        currentReferer = current;
        current = resolveRelativeUrl(location, current);
        continue;
      }
      if (/dl\.php/i.test(finalUrl)) {
        const paramLink = navLinkParam(finalUrl);
        if (paramLink && isDirectFileLink(paramLink, hostOfUrl(paramLink)))
          return paramLink;
      }
      if (status >= 400)
        return "";
      if (isDirectFileLink(finalUrl, hostOfUrl(finalUrl)))
        return finalUrl;
      let html = "";
      try {
        html = yield response.text();
      } catch (e) {
      }
      if (!html)
        return "";
      const $nav = cheerio2.load(html);
      let found = "";
      $nav("a").each((_, el) => {
        if (found)
          return;
        const hrefRaw = $nav(el).attr("href");
        if (!hrefRaw)
          return;
        const abs = resolveRelativeUrl(hrefRaw, finalUrl);
        if (isDirectFileLink(abs, hostOfUrl(abs)))
          found = abs;
      });
      if (found)
        return found;
      const varMatch = html.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/) || html.match(/window\.location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/i);
      if (varMatch && varMatch[1]) {
        const next = resolveRelativeUrl(varMatch[1], finalUrl);
        if (next && next !== finalUrl && !visited[next]) {
          currentReferer = finalUrl;
          current = next;
          continue;
        }
      }
      return "";
    }
    return "";
  });
}
function extractHubCloud(hubCloudUrl, baseMeta, refererBase) {
  return __async(this, null, function* () {
    if (!hubCloudUrl)
      return [];
    baseMeta = baseMeta || { bytes: 0, height: 0, title: "" };
    const firstHtml = yield fetchText(hubCloudUrl, { headers: { Referer: refererBase || hubCloudUrl } });
    if (!firstHtml)
      return [];
    const redirectMatch = firstHtml.match(/var\s+url\s*=\s*['"]([^'"]+)['"]/) || firstHtml.match(/id=["']download["'][^>]*href=["']([^'"]+)["']/i) || firstHtml.match(/href=["']([^'"]+)["'][^>]*id=["']download["']/i);
    let linksHtml = firstHtml;
    let finalLinksUrl = hubCloudUrl;
    if (redirectMatch && redirectMatch[1]) {
      finalLinksUrl = resolveRelativeUrl(redirectMatch[1], hubCloudUrl);
      if (finalLinksUrl && finalLinksUrl !== hubCloudUrl) {
        const fetchedHtml = yield fetchText(finalLinksUrl, { headers: { Referer: hubCloudUrl } });
        if (!fetchedHtml)
          return [];
        linksHtml = fetchedHtml;
      }
    }
    const $ = cheerio2.load(linksHtml);
    // Faz 2: Dosya adi/boyutu nihai HubCloud sayfasindan; kalemdeki bilgi yedege duser.
    let sizeText = $("#size").text().trim();
    if (!sizeText) {
      const sizeMatch = linksHtml.match(/<td[^>]*>\s*File\s*Size\s*:\s*<\/td>\s*<td[^>]*>\s*([\d.]+\s*[MGBtbi]+)\s*<\/td>/i) || linksHtml.match(/Size\s*:\s*<\/strong>\s*([\d.]+\s*[MGBtbi]+)/i);
      if (sizeMatch)
        sizeText = sizeMatch[1].trim();
    }
    let fileTitle = $(".card-header").first().text().trim() || $("title").text().trim();
    fileTitle = fileTitle.replace(/\.(mkv|mp4|avi|rar|zip)$/i, "").replace(/\s*4KHDHub\.com$/i, "").trim();
    if (/hubcloud|link generator/i.test(fileTitle))
      fileTitle = "";
    let height = baseMeta.height || 0;
    if (!height && fileTitle) {
      const hm = fileTitle.match(/(2160|1080|720|480)p/i);
      if (hm)
        height = parseInt(hm[1], 10);
      else if (/\b(4k|uhd)\b/i.test(fileTitle))
        height = 2160;
    }
    const currentMeta = {
      bytes: parseBytes(sizeText) || baseMeta.bytes || 0,
      height,
      title: fileTitle || baseMeta.title || ""
    };
    const tier1 = [];
    const tier3 = [];
    const seen = {};
    const navBuckets = { gpdl: "", dlphp: "", pixel: "", hubphp: "" };
    function pushTo(list, source, url) {
      if (!url || seen[url])
        return;
      seen[url] = true;
      list.push({ source, url, meta: currentMeta, referer: finalLinksUrl });
    }
    // Faz 1: Sadece dogrudan dosya linkleri stream olur. hubcloud.cx / 10Gbps /
    // PixelServer ara sayfalari listeye girmez; aksi halde Nuvio player
    // (tarayici degil) bu ara sayfalari oynatamaz. Katmanlar:
    // 1) R2/FSL/googleusercontent whitelist, 2) pixel/gpdl zinciri cozumu,
    // 3) uzanti ile biten diger direkt dosyalar (orn. workers.dev .mkv yolu),
    // arti PixelDrain (varsa her katmana eklenir).
    $("a").each((_, el) => {
      const hrefRaw = $(el).attr("href");
      if (!hrefRaw)
        return;
      const href = resolveRelativeUrl(hrefRaw, finalLinksUrl);
      const host = hostOfUrl(href);
      const elementId = $(el).attr("id") || "";
      if (/gpdl\.hubcloud/i.test(href)) {
        if (!navBuckets.gpdl)
          navBuckets.gpdl = href;
        return;
      }
      if (/dl\.php\?link=/i.test(href)) {
        if (!navBuckets.dlphp)
          navBuckets.dlphp = href;
        return;
      }
      if (/pixel\.hubcloud/i.test(href)) {
        if (!navBuckets.pixel)
          navBuckets.pixel = href;
        return;
      }
      if (/hubcloud\.php\?/i.test(href) || elementId === "download") {
        if (!navBuckets.hubphp)
          navBuckets.hubphp = href;
        return;
      }
      if (!isDirectFileLink(href, host))
        return;
      const cleanHref = href.replace(/ /g, "%20");
      if (/\.r2\.dev$/.test(host) || /\.r2\.cloudflarestorage\.com$/.test(host))
        pushTo(tier1, "R2", cleanHref);
      else if (/(^|\.)fsl-buckets\.life$/.test(host))
        pushTo(tier1, "FSL", cleanHref);
      else if (host === "video-downloads.googleusercontent.com")
        pushTo(tier1, "Google Drive", cleanHref);
      else
        pushTo(tier3, /workers\.dev/i.test(host) ? "Workers" : "Direct", cleanHref);
    });
    const pxlMatch = linksHtml.match(/var\s+pxl\s*=\s*["']https?:\/\/pixeldrain\.[a-z0-9.-]+\/u\/([A-Za-z0-9_-]+)["']/i) || linksHtml.match(/href=["']https?:\/\/pixeldrain\.[a-z0-9.-]+\/u\/([A-Za-z0-9_-]+)["']/i);
    const pixelDrainResult = pxlMatch && pxlMatch[1] && !seen["https://pixeldrain.com/api/file/" + pxlMatch[1]] ? { source: "PixelDrain", url: "https://pixeldrain.com/api/file/" + pxlMatch[1], meta: currentMeta, referer: finalLinksUrl } : null;
    function withPixelDrain(list) {
      return pixelDrainResult ? list.concat([pixelDrainResult]) : list;
    }
    if (tier1.length)
      return withPixelDrain(tier1);
    const navUrl = navBuckets.gpdl || navBuckets.dlphp || navBuckets.pixel || navBuckets.hubphp;
    if (navUrl) {
      const resolvedNav = yield resolveNavLink(navUrl, finalLinksUrl);
      if (resolvedNav && resolvedNav !== navUrl && !seen[resolvedNav]) {
        const nhost = hostOfUrl(resolvedNav);
        let nsource = "Direct";
        if (/\.r2\.dev$/.test(nhost) || /\.r2\.cloudflarestorage\.com$/.test(nhost))
          nsource = "R2";
        else if (/(^|\.)fsl-buckets\.life$/.test(nhost))
          nsource = "FSL";
        else if (nhost === "video-downloads.googleusercontent.com")
          nsource = "Google Drive";
        return withPixelDrain([{ source: nsource, url: resolvedNav.replace(/ /g, "%20"), meta: currentMeta, referer: finalLinksUrl }]);
      }
    }
    if (tier3.length)
      return withPixelDrain(tier3);
    return pixelDrainResult ? [pixelDrainResult] : [];
  });
}
var cheerio3 = require("cheerio-without-node-native");
function getStreams(tmdbId, type, season, episode) {
  return __async(this, null, function* () {
    const tmdbDetails = yield getTmdbDetails(tmdbId, type);
    if (!tmdbDetails)
      return [];
    const { title, year, imdbId, runtime } = tmdbDetails;
    console.log(`[4KHDHub] Search: ${title} (${year})`);
    const isSeries = type === "series" || type === "tv";
    const pageUrl = yield fetchPageUrl(title, year, isSeries, season, imdbId);
    if (!pageUrl) {
      console.log("[4KHDHub] Page not found");
      return [];
    }
    console.log(`[4KHDHub] Found page: ${pageUrl}`);
    const html = yield fetchText(pageUrl);
    if (!html)
      return [];
    const $ = cheerio3.load(html);
    const itemsToProcess = [];
    if (isSeries && season && episode) {
      const seasonStr = "S" + String(season).padStart(2, "0");
      const episodeStr = "Episode-" + String(episode).padStart(2, "0");
      $(".episode-item").each((_, el) => {
        if ($(".episode-title", el).text().includes(seasonStr)) {
          const downloadItems = $(".episode-download-item", el).filter((_2, item) => $(item).text().includes(episodeStr));
          downloadItems.each((_2, item) => {
            itemsToProcess.push(item);
          });
        }
      });
    } else {
      $(".download-item").each((_, el) => {
        itemsToProcess.push(el);
      });
    }
    console.log(`[4KHDHub] Processing ${itemsToProcess.length} items`);
    const originMatch = pageUrl.match(/^https?:\/\/[^/]+/);
    const refererBase = originMatch ? originMatch[0] + "/" : pageUrl;
    const streamPromises = itemsToProcess.map((item) => __async(this, null, function* () {
      try {
        const sourceResult = yield extractSourceResults($, item, pageUrl);
        if (sourceResult && sourceResult.url) {
          console.log(`[4KHDHub] Extracting from HubCloud: ${sourceResult.url}`);
          const extractedLinks = yield extractHubCloud(sourceResult.url, sourceResult.meta, refererBase);
          const firstLinkTitle = (extractedLinks[0] && extractedLinks[0].meta && extractedLinks[0].meta.title) || "";
          const titleInfo = firstLinkTitle && !/hubcloud|link generator/i.test(firstLinkTitle) ? firstLinkTitle : sourceResult.meta.title || "";
          const codecMatch = titleInfo.match(/(HEVC|x265|x264|AV1|VP9)/i);
          const audioMatch = titleInfo.match(/(Dual Audio|Hindi|English|Tamil|Telugu|Multi Audio|AAC|DDP|DTS|Atmos)/gi);
          const hdrMatch = titleInfo.match(/(HDR|DV|Dolby Vision|SDR|10Bit)/gi);
          const extraInfo = [
            codecMatch ? codecMatch[0] : null,
            audioMatch ? audioMatch.join(", ") : null,
            hdrMatch ? hdrMatch.join(", ") : null
          ].filter(Boolean).join(" | ");
          const allLinks = [...extractedLinks];
          return allLinks.map((link) => {
            const linkHeight = (link.meta && link.meta.height) || sourceResult.meta.height || 0;
            const linkBytes = (link.meta && link.meta.bytes) || 0;
            const bitrate = linkBytes && runtime ? `${((linkBytes * 8) / (runtime * 60) / 1000000).toFixed(1)} Mbps` : "";
            const detailLine = [
              linkHeight ? `${linkHeight}p` : "",
              formatBytes(linkBytes || 0),
              bitrate,
              extraInfo
            ].filter(Boolean).join(" | ");
            const titleText = `${(link.meta && link.meta.title) || sourceResult.meta.title || ""}\n${detailLine}`;
            const streamHeaders = {
              "User-Agent": PLAY_USER_AGENT,
              "Referer": link.referer || refererBase
            };
            return {
              name: `4KHDHub - ${link.source}${linkHeight ? ` ${linkHeight}p` : ""}`,
              title: titleText,
              size: titleText,
              description: titleText,
              url: link.url,
              quality: linkHeight ? `${linkHeight}p` : void 0,
              isM3u8: false,
              type: "direct",
              language: "en",
              provider: "4khdhub",
              headers: streamHeaders,
              behaviorHints: {
                bingeGroup: `4khdhub-${link.source}`
              },
              _sortHeight: linkHeight,
              _sortBytes: linkBytes
            };
          });
        }
        return [];
      } catch (err) {
        console.log(`[4KHDHub] Item processing error: ${err.message}`);
        return [];
      }
    }));
    const results = yield Promise.all(streamPromises);
    const flatResults = results.reduce((acc, val) => acc.concat(val), []);
    const seenUrls = {};
    const dedupedResults = [];
    flatResults.forEach((s) => {
      if (s && s.url && !seenUrls[s.url]) {
        seenUrls[s.url] = true;
        dedupedResults.push(s);
      }
    });
    dedupedResults.sort((a, b) => {
      const dh = (b._sortHeight || 0) - (a._sortHeight || 0);
      if (dh)
        return dh;
      return (b._sortBytes || 0) - (a._sortBytes || 0);
    });
    dedupedResults.forEach((s) => {
      delete s._sortHeight;
      delete s._sortBytes;
    });
    return dedupedResults;
  });
}
module.exports = { getStreams };
