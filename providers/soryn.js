function getStreams(tmdbId, mediaType, season, episode) {
    var BASE_URL = "https://tv.imgcdn.kim/newtv/";
    var TMDB_API = "https://api.themoviedb.org/3";
    var TMDB_KEY = (typeof TMDB_API_KEY !== "undefined" && TMDB_API_KEY) || "307b7b8ef035c6aa336900aef4e203bd";
    var IS_TV = typeof setTimeout === "undefined" && typeof TextEncoder === "undefined" && typeof crypto === "undefined";
    var A_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0 /OS.GatuNewTV v1.0";
    var S_UA = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";
    var REFERER = "https://net52.cc";
    var PLTFRMS = [
        { ott: "nf", label: "Netflix" },
        { ott: "pv", label: "Prime Video" },
        { ott: "hs", label: "Disney+ Hotstar" }
    ];

    mediaType = String(mediaType || "").toLowerCase().trim();
    if (mediaType === "series" || mediaType === "show" || mediaType === "other") mediaType = "tv";

    function runAll(list, fn) {
        if (!IS_TV) {
            return Promise.all(list.map(function (item) {
                return Promise.resolve().then(function () { return fn(item); }).then(null, function () { return null; });
            }));
        }
        var results = [];
        return list.reduce(function (chain, item) {
            return chain
                .then(function () { return fn(item); })
                .then(function (r) { results.push(r); }, function () { results.push(null); });
        }, Promise.resolve()).then(function () { return results; });
    }

    function toQueryString(params) {
        return Object.keys(params).map(function (key) {
            return encodeURIComponent(key) + "=" + encodeURIComponent(params[key]);
        }).join("&");
    }

    function request(route, ott, params, extraHeaders) {
        var headers = {
            "x-requested-with": "NetmirrorNewTV v1.0",
            "User-Agent": A_UA,
            "Accept": "application/json"
        };
        if (ott) headers.ott = ott;
        if (extraHeaders) {
            Object.keys(extraHeaders).forEach(function (key) {
                headers[key] = extraHeaders[key];
            });
        }
        var query = params ? "?" + toQueryString(params) : "";
        return fetch(BASE_URL + route + query, { headers: headers }).then(function (response) {
            if (!response.ok) return null;
            return response.json();
        }).then(null, function () {
            return null;
        });
    }

    function base64Decode(input) {
        var alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        var data = String(input).replace(/[\t\n\f\r ]/g, "");
        if (data.length % 4 === 0) data = data.replace(/==?$/, "");
        if (data.length % 4 === 1 || /[^A-Za-z0-9+\/]/.test(data)) throw new Error("Invalid base64");
        var out = "";
        var buffer = 0;
        var bits = 0;
        for (var i = 0; i < data.length; i++) {
            buffer = (buffer << 6) | alphabet.indexOf(data.charAt(i));
            bits += 6;
            if (bits === 24) {
                out += String.fromCharCode((buffer >> 16) & 255, (buffer >> 8) & 255, buffer & 255);
                buffer = 0;
                bits = 0;
            }
        }
        if (bits === 12) out += String.fromCharCode((buffer >> 4) & 255);
        if (bits === 18) out += String.fromCharCode((buffer >> 10) & 255, (buffer >> 2) & 255);
        return out;
    }

    function getUserToken() {
        return request("otp.php", null, null, { otp: base64Decode("MTExMTEx") }).then(function (data) {
            if (data && data.status === "ok" && data.usertoken) return String(data.usertoken);
            return "";
        });
    }

    function hasValidStreamToken(link) {
        var match = /[?&]in=([^&#]*)/.exec(String(link || ""));
        if (!match || !match[1]) return false;
        return match[1].toLowerCase().indexOf("unknown") !== 0;
    }

    function normalizeTitle(value) {
        return String(value || "")
            .toLowerCase()
            .replace(/&/g, " and ")
            .replace(/[^a-z0-9]+/g, " ")
            .replace(/^\s+|\s+$/g, "");
    }

    function fetchTmdbInfo(id, type) {
        var isMovie = type === "movie";
        return fetch(TMDB_API + "/" + (isMovie ? "movie" : "tv") + "/" + id + "?api_key=" + encodeURIComponent(TMDB_KEY)).then(function (response) {
            if (!response.ok) return null;
            return response.json().then(function (data) {
                var title = isMovie ? data.title : data.name;
                var originalTitle = isMovie ? data.original_title : data.original_name;
                var titles = [];
                if (title) titles.push(title);
                if (originalTitle && originalTitle !== title) titles.push(originalTitle);
                return {
                    titles: titles,
                    year: parseInt(String(data.release_date || data.first_air_date || "").slice(0, 4), 10) || null
                };
            });
        }).then(null, function () {
            return null;
        });
    }

    function isYearMatch(post, expectedYear) {
        if (!expectedYear) return true;
        var postYear = parseInt(String(post.year || ""), 10);
        if (!postYear) return true;
        return Math.abs(postYear - expectedYear) <= 1;
    }

    function scoreTitleMatch(candidateTitle, expectedTitle) {
        if (candidateTitle === expectedTitle) return 2;
        if (candidateTitle.indexOf(expectedTitle) === 0 || expectedTitle.indexOf(candidateTitle) === 0) return 1;
        return 0;
    }

    function findTitle(ott, info, type) {
        var expectedType = type === "movie" ? "m" : "t";
        var seenIds = [];
        var candidates = [];

        function searchStep(i) {
            if (i >= info.titles.length) return Promise.resolve();
            var title = info.titles[i];
            return request("search.php", ott, { s: title }).then(function (data) {
                if (!data && i === 0) return;
                var results = data && Array.isArray(data.searchResult) ? data.searchResult : [];
                var expectedTitle = normalizeTitle(title);
                for (var j = 0; j < results.length; j++) {
                    var result = results[j];
                    if (!result || !result.id || seenIds.indexOf(result.id) !== -1) continue;
                    seenIds.push(result.id);
                    var score = scoreTitleMatch(normalizeTitle(result.t), expectedTitle);
                    if (score > 0) candidates.push({ id: String(result.id), score: score, index: candidates.length });
                }
                if (candidates.some(function (candidate) { return candidate.score === 2; })) return;
                return searchStep(i + 1);
            });
        }

        function postStep(list, i) {
            if (i >= list.length) return Promise.resolve(null);
            return request("post.php", ott, { id: list[i].id }).then(function (post) {
                if (!post && i === 0) return null;
                if (!post || post.type !== expectedType) return postStep(list, i + 1);
                if (!isYearMatch(post, info.year)) return postStep(list, i + 1);
                return { id: String(post.main_id || list[i].id), post: post };
            });
        }

        return searchStep(0).then(function () {
            candidates.sort(function (a, b) {
                return (b.score - a.score) || (a.index - b.index);
            });
            return postStep(candidates.slice(0, 3), 0);
        });
    }

    function parseSeasonNumber(label, index) {
        var match = /(\d+)/.exec(String(label || "").replace(/\(\s*\d+\s*EP\s*\)/i, ""));
        return match ? parseInt(match[1], 10) : index + 1;
    }

    function findEpisodeId(ott, post, seasonNumber, episodeNumber) {
        var seasons = Array.isArray(post.season) ? post.season : [];
        var targetSeason = null;
        for (var i = 0; i < seasons.length; i++) {
            if (parseSeasonNumber(seasons[i].s, i) === Number(seasonNumber)) {
                targetSeason = seasons[i];
                break;
            }
        }
        if (!targetSeason || !targetSeason.id) return Promise.resolve(null);

        function pageStep(page) {
            if (page > 12) return Promise.resolve(null);
            return request("episodes.php", ott, { id: targetSeason.id, page: String(page) }).then(function (data) {
                if (!data) return null;
                var episodes = Array.isArray(data.episodes) ? data.episodes : [];
                for (var j = 0; j < episodes.length; j++) {
                    var item = episodes[j];
                    if (item && item.id && parseInt(String(item.ep), 10) === Number(episodeNumber)) return String(item.id);
                }
                if (!(Number(data.nextPageShow) === 1 && Number(data.nextPage) > page)) return null;
                return pageStep(page + 1);
            });
        }

        return pageStep(1);
    }

    function getCatalogStreams(catalog, info, token, query) {
        var isMovie = query.mediaType === "movie";
        return findTitle(catalog.ott, info, query.mediaType).then(function (found) {
            if (!found) return [];
            var contentIdPromise = isMovie ? Promise.resolve(found.id) : findEpisodeId(catalog.ott, found.post, query.season, query.episode);
            return contentIdPromise.then(function (contentId) {
                if (!contentId) return [];
                return request("player.php", catalog.ott, { id: contentId }, { usertoken: token }).then(function (player) {
                    if (!player || player.status === "otp" || !hasValidStreamToken(player.video_link)) return [];

                    var masterUrl = String(player.video_link);
                    var streamHeaders = {
                        "Referer": String(player.referer || REFERER),
                        "User-Agent": S_UA
                    };

                    var label = "NetMirror \u2022 " + catalog.label;
                    return [{
                        name: label,
                        title: label,
                        url: masterUrl,
                        quality: "Auto",
                        type: "hls",
                        headers: streamHeaders
                    }];
                });
            });
        });
    }

    function buildQuery() {
        if (!/^\d+$/.test(String(tmdbId))) return null;
        if (mediaType !== "movie" && mediaType !== "tv") return null;
        if (mediaType === "tv" && (season == null || episode == null)) return null;
        return { tmdbId: String(tmdbId), mediaType: mediaType, season: season, episode: episode };
    }

    var query = buildQuery();
    if (!query) return Promise.resolve([]);

    return runAll(["token", "info"], function (kind) {
        return kind === "token" ? getUserToken() : fetchTmdbInfo(query.tmdbId, query.mediaType);
    }).then(function (pair) {
        var token = pair[0];
        var info = pair[1];
        if (!token) return [];
        if (!info || !info.titles.length) return [];

        return runAll(PLTFRMS, function (catalog) {
            return getCatalogStreams(catalog, info, token, query);
        }).then(function (results) {
            var seenUrls = [];
            var streams = [];
            for (var i = 0; i < results.length; i++) {
                var list = results[i] || [];
                for (var j = 0; j < list.length; j++) {
                    if (seenUrls.indexOf(list[j].url) !== -1) continue;
                    seenUrls.push(list[j].url);
                    streams.push(list[j]);
                }
            }
            return streams;
        });
    }).then(null, function () {
        return [];
    });
}

module.exports = { getStreams: getStreams };