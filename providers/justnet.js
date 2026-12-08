const PROVIDER = "NetMirror";
// net79.cc artik net78.cc'ye 302 yapiyor; mirrorlar donuyor, sirayla denenir.
const BASE_URLS = ["https://net78.cc", "https://net79.cc", "https://netmirrors.vip"];
let BASE_URL = BASE_URLS[0];
const USER_AGENT = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Mobile Safari/537.36";
const REFERER = "https://videodownloader.site/";
const LANGS = {
    arabic: "Arabic", bangla: "Bengali", bengali: "Bengali", chinese: "Chinese",
    english: "English", french: "French", german: "German", gujarati: "Gujarati",
    hindi: "Hindi", indonesian: "Indonesian", italian: "Italian", japanese: "Japanese",
    kannada: "Kannada", korean: "Korean", malayalam: "Malayalam", marathi: "Marathi",
    portuguese: "Portuguese", punjabi: "Punjabi", russian: "Russian", spanish: "Spanish",
    tamil: "Tamil", telugu: "Telugu", thai: "Thai", turkish: "Turkish",
    urdu: "Urdu", vietnamese: "Vietnamese",
};
const HEADERS = {
    "User-Agent": USER_AGENT,
    "Referer": `${BASE_URL}/`,
    "Accept": "application/json, text/plain, */*",
};
const S_HEADERS = {
    "User-Agent": USER_AGENT,
    "Referer": REFERER,
};

const list = (value) => (Array.isArray(value) ? value : []);
const isObject = (value) => value && typeof value === "object";

async function fetchJson(url) {
    try {
        const response = await fetch(url, { method: "GET", headers: HEADERS });
        const body = response && response.ok ? ((await response.text()) || "").trim() : "";
        return body && body.charAt(0) !== "<" ? JSON.parse(body) : null;
    } catch (error) {
        return null;
    }
}

// Site artik embed-tmdb'de token istiyor: {"ok":false,"needToken":true}
// Token, /watch-tmdb/{id} sayfasindaki player-config'in data-et alaninda.
async function fetchEmbedToken(contentId) {
    for (const base of BASE_URLS) {
        try {
            const response = await fetch(`${base}/watch-tmdb/${contentId}`, {
                method: "GET",
                headers: { "User-Agent": USER_AGENT, "Accept": "text/html, */*" },
            });
            if (!response || !response.ok) continue;
            const html = await response.text();
            const et = (String(html).match(/data-et="([^"]+)"/) || [])[1] || "";
            if (et) {
                BASE_URL = base;
                return et;
            }
        } catch (error) {
            // sonraki mirror'i dene
        }
    }
    return "";
}

function getTier(height) {
    const pixels = Number(height) || 0;
    if (pixels >= 2160) return 2160;
    if (pixels >= 1080 && pixels < 1440) return 1080;
    if (pixels >= 720 && pixels < 1080) return 720;
    // 480p ve alti filtrelenir: 720p altindaki tier 0 doner, extractStreams eler.
    return 0;
}

function buildSortPrefix(tier) {
    return [2160, 1080, 720].indexOf(tier).toString(2).padStart(20, "0")
        .replace(/./g, (bit) => (bit === "1" ? "\uFEFF" : "\u200B"));
}

function formatFileSize(bytes) {
    const value = Number(bytes);
    if (!isFinite(value) || value <= 0) return "";
    const gigabytes = value / 1024 ** 3;
    return gigabytes >= 1
        ? `${gigabytes.toFixed(2).replace(/\.?0+$/, "")} GB`
        : `${Math.round(value / 1024 ** 2)} MB`;
}

function selectDubVariants(payload) {
    const preferred = ["Hindi", "Bengali", "Tamil", "Telugu", "Malayalam", "Kannada", "Urdu", "Punjabi", "Gujarati", "Marathi"];
    const rank = (language) => {
        const index = preferred.indexOf(language);
        return index < 0 ? preferred.length : index;
    };

    return list(payload?.variants)
        .filter((variant) => isObject(variant) && variant.isOriginal !== true)
        .map((variant) => ({
            subjectId: String(variant.dubSubjectId || ""),
            detailPath: String(variant.detailPath || ""),
            // API alani "language" (or. "Hindi dub"); eski dosyada bozulan "langUSER_AGENTge" okunuyordu.
            language: (String(variant.language || "").trim().match(/^(.*)\s+dub$/i)?.[1] ?? "")
                .split(/[\s+,&\/|.:;_()\[\]{}-]+/)
                .map((token) => LANGS[token.toLowerCase()])
                .find(Boolean),
        }))
        .filter((variant) => variant.subjectId && variant.detailPath && variant.language)
        .sort((left, right) => rank(left.language) - rank(right.language))
        .filter((variant, index, all) => all.findIndex((other) => other.subjectId === variant.subjectId) === index)
        .slice(0, 4);
}

function extractStreams(payload, language) {
    if (!payload || payload.ok !== true) return [];

    const entries = list(payload.streams)
        .filter(isObject)
        .map((entry) => ({ url: entry.url, height: entry.resolution, size: entry.size }));
    if (!entries.length) entries.push({ url: payload.mp4, height: payload.resolution, size: 0 });

    return entries
        .map((entry) => ({
            url: String(entry.url || ""),
            tier: getTier(entry.height),
            language: language || "Original",
            size: formatFileSize(entry.size),
        }))
        .filter((stream) => stream.url.startsWith("http") && stream.tier);
}

function extractSubtitles(payload) {
    return list(payload?.captions)
        .filter((caption) => isObject(caption) && caption.url)
        .map((caption) => {
            const path = String(caption.url);
            const language = String(caption.lang || caption.name || "Unknown");
            return {
                url: path.startsWith("http") ? path : `${BASE_URL}${path.startsWith("/") ? path : `/${path}`}`,
                language,
                name: String(caption.name || language),
            };
        })
        .slice(0, 40);
}

function mergeStreamGroups(groups) {
    const streamsByUrl = new Map();
    groups.flat().forEach((stream) => {
        const key = stream.url.split("?")[0];
        const existing = streamsByUrl.get(key);
        if (!existing || (existing.language === "Original" && stream.language !== "Original")) {
            streamsByUrl.set(key, stream);
        }
    });
    return [...streamsByUrl.values()];
}

function returnStream(stream, subtitles) {
    const mainTitle = `${buildSortPrefix(stream.tier)}${PROVIDER} \u2022 ${stream.language}`;
    const qualityUp = `${stream.tier}P`;
    const streamTitle = stream.size || stream.language;
    return {
        name: mainTitle,
        title: mainTitle,
        url: stream.url,
        quality: `${qualityUp} \u2022 ${streamTitle}`,
        type: stream.url.includes(".m3u8") ? "hls" : "mp4",
        headers: S_HEADERS,
        ...(subtitles.length && { subtitles }),
    };
}

async function getStreams(tmdbId, mediaType, season, episode) {
    try {
        const contentId = String(tmdbId);
        const isTvShow = mediaType === "tv";
        if (!/^\d+$/.test(contentId) || (isTvShow && (season == null || episode == null))) return [];

        const type = isTvShow ? "tv" : "movie";
        const query = isTvShow ? `se=${season}&ep=${episode}` : "";
        const variantsUrl = `${BASE_URL}/api/variants-tmdb/${type}/${contentId}${query && `?${query}`}`;

        // Token'i sayfadan al, embed'i cagir; needToken donerse token'i tazele.
        let et = await fetchEmbedToken(contentId);
        const embedBase = `${BASE_URL}/api/embed-tmdb/${contentId}?type=${type}${query && `&${query}`}`;
        const embedUrlFor = (token) => token ? `${embedBase}&et=${encodeURIComponent(token)}` : embedBase;

        let embed = null;
        let variants = null;
        let embedUrl = embedUrlFor(et);
        for (let attempt = 0; attempt < 3 && !embed; attempt += 1) {
            [embed, variants] = await Promise.all([fetchJson(embedUrlFor(et)), fetchJson(variantsUrl)]);
            if (embed && embed.needToken) {
                const fresh = await fetchEmbedToken(contentId);
                if (!fresh || fresh === et) { embed = null; break; }
                et = fresh;
                embed = null;
            }
        }
        if (!embed) return [];
        embedUrl = embedUrlFor(et);

        const dubGroups = await Promise.all(selectDubVariants(variants).map(async (variant) => {
            const dubUrl = `${embedUrl}&dub=${encodeURIComponent(variant.subjectId)}&dubdp=${encodeURIComponent(variant.detailPath)}`;
            const payload = await fetchJson(dubUrl);
            return payload && payload.needToken
                ? extractStreams(await fetchJson(embedUrlFor(await fetchEmbedToken(contentId)) + `&dub=${encodeURIComponent(variant.subjectId)}&dubdp=${encodeURIComponent(variant.detailPath)}`), variant.language)
                : extractStreams(payload, variant.language);
        }));

        const subtitles = extractSubtitles(embed);
        return mergeStreamGroups([extractStreams(embed, ""), ...dubGroups])
            .map((stream) => returnStream(stream, subtitles));
    } catch (error) {
        return [];
    }
}

module.exports = { getStreams };
