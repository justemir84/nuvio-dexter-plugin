/**
 * vidly - Vidly.pro embed provider for Nuvio
 * Flow: TMDB id -> vidly.pro page (server-rendered) -> extract HLS URL from HTML
 * Hermes-safe: Promise chains only, no async/await, no generators, no deps.
 */
(function () {
  "use strict";

  var BASE_URL = "https://vidly.pro";
  var REQUEST_TIMEOUT = 15000;

  function fetchWithTimeout(url, options, timeout) {
    timeout = timeout || REQUEST_TIMEOUT;
    var timer = null;
    var timeoutPromise = new Promise(function (_, reject) {
      timer = setTimeout(function () { reject(new Error("API Timeout")); }, timeout);
    });
    return Promise.race([fetch(url, options || {}), timeoutPromise]).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function fetchPage(path) {
    var url = BASE_URL + path;
    return fetchWithTimeout(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.167 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9"
      }
    }, REQUEST_TIMEOUT).then(function (res) {
      if (!res || !res.ok) return null;
      return res.text();
    }).catch(function (err) {
      return null;
    });
  }

  function extractStreamUrl(html, mediaType) {
    if (typeof html !== "string" || !html) return null;
    var re = null;
    if (mediaType === "movie") {
      re = /https?:\/\/[^"'\s\\]+\/media\/[^"'\s\\]+\/index\.m3u8/i;
    } else {
      re = /https?:\/\/[^"'\s\\]+\/tvshows\/[^"'\s\\]+\/index\.m3u8/i;
    }
    var m = html.match(re);
    if (m && m[0]) return m[0].replace(/\\+$/, "");
    // fallback: hikari anime-style token url
    var m2 = html.match(/https?:\/\/hikari\.streamrip\.fun\/p\/[^"'\s\\]+/i);
    if (m2 && m2[0]) return m2[0].replace(/\\+$/, "");
    return null;
  }

  function getStreams(tmdbId, mediaType, season, episode) {
    season = (season == null || isNaN(season)) ? 1 : season;
    episode = (episode == null || isNaN(episode)) ? 1 : episode;

    var moviePath = "/movie/" + encodeURIComponent(tmdbId);
    var tvPath = "/tv/" + encodeURIComponent(tmdbId) + "/" + encodeURIComponent(season) + "/" + encodeURIComponent(episode);

    var results = [];
    var seen = {};

    function addFromHtml(html, mt) {
      if (!html) return;
      var url = extractStreamUrl(html, mt);
      if (!url) return;
      if (seen[url]) return;
      seen[url] = true;
      var isHls = /\.m3u8(?:$|[?#])/i.test(url);
      results.push({
        name: "Vidly",
        title: "Vidly",
        url: url,
        quality: "Auto",
        isM3u8: isHls,
        provider: "vidly",
        type: isHls ? "hls" : "direct",
        subtitles: []
      });
    }

    return Promise.all([
      fetchPage(moviePath).then(function (html) { addFromHtml(html, "movie"); }),
      fetchPage(tvPath).then(function (html) { addFromHtml(html, "tv"); })
    ]).then(function () {
      return results;
    }).catch(function (err) {
      return results;
    });
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { getStreams: getStreams };
  } else {
    this.getStreams = getStreams;
  }
})();
