const SOURCE_ORIGIN = "https://lolibrary.org";
const MAX_PAGE = 5;
const MAX_RESULTS = 48;
const FILTER_CACHE_MS = 6 * 60 * 60 * 1000;
const SEARCH_CACHE_MS = Number(process.env.SEARCH_CACHE_SECONDS || 5 * 60) * 1000;
const SEARCH_CACHE_MAX = 80;

let filterCache = null;
const searchCache = new Map();
const pendingSearches = new Map();

export function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("access-control-allow-origin", "*");
  res.end(JSON.stringify(payload));
}

export function handleOptions(req, res) {
  if (req.method !== "OPTIONS") return false;
  res.statusCode = 204;
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-methods", "GET, OPTIONS");
  res.setHeader("access-control-allow-headers", "authorization, content-type");
  res.end();
  return true;
}

export function checkAccess(req, query) {
  const accessToken = process.env.ACCESS_TOKEN || "";
  if (!accessToken) return true;
  const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, "") || query.token;
  return supplied === accessToken;
}

function cleanText(value = "") {
  return decodeEntities(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeEntities(value = "") {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function attr(html, name) {
  const match = html.match(new RegExp(`${name}="([^"]*)"`, "i"));
  return match ? decodeEntities(match[1]) : "";
}

function parseOptions(selectHtml) {
  return [...selectHtml.matchAll(/<option\s+value\s*=\s*"([^"]*)"[^>]*>([\s\S]*?)<\/option>/gi)]
    .map((match) => ({
      value: cleanText(match[1]),
      label: cleanText(match[2]),
    }))
    .filter((option) => option.value && option.label);
}

function extractFilterDefinitions(html) {
  const filters = [];
  const seen = new Set();
  const pattern =
    /<label[^>]*for="([^"]+)"[^>]*>([\s\S]*?)<\/label>[\s\S]*?<select[^>]*name="([^"]+\[\])"[^>]*id="\1"[^>]*>([\s\S]*?)<\/select>/gi;

  for (const match of html.matchAll(pattern)) {
    const id = match[1];
    if (seen.has(id)) continue;
    const options = parseOptions(match[4]);
    if (!options.length) continue;

    seen.add(id);
    filters.push({
      id,
      label: cleanText(match[2]),
      param: match[3].replace(/\[\]$/, ""),
      options,
      matcher: `${id}_matcher`,
    });
  }

  const yearBlock = html.match(/<label[^>]*for="year-slider"[^>]*>([\s\S]*?)<\/label>[\s\S]*?<input[\s\S]*?id="year-slider"[\s\S]*?>/i)?.[0];
  if (yearBlock) {
    const input = yearBlock.match(/<input[\s\S]*?>/i)?.[0] || "";
    const min = Number(attr(input, "data-slider-min"));
    const max = Number(attr(input, "data-slider-max"));
    if (Number.isFinite(min) && Number.isFinite(max)) {
      filters.push({
        id: "year",
        label: "Year",
        param: "year",
        type: "range",
        min,
        max,
        matcher: "year_matcher",
      });
    }
  }

  return filters;
}

async function fetchLolibraryHtml(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "user-agent": "Private Lolibrary search helper; contact: deployed-helper",
        accept: "text/html,application/xhtml+xml",
      },
    });

    const html = await response.text();
    if (!response.ok) throw new Error(`Lolibrary returned HTTP ${response.status}`);
    return html;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getFilterDefinitions() {
  if (filterCache && Date.now() - filterCache.fetchedAt < FILTER_CACHE_MS) {
    return filterCache.filters;
  }

  const html = await fetchLolibraryHtml(new URL("/search", SOURCE_ORIGIN));
  const filters = extractFilterDefinitions(html);
  filterCache = { fetchedAt: Date.now(), filters };
  return filters;
}

function buildAllowedFilterMap(filters) {
  const map = new Map();
  for (const filter of filters) {
    if (!filter.options) continue;
    map.set(filter.id, new Set(filter.options.map((option) => option.value)));
  }
  return map;
}

export function collectSearchFilters(query, definitions) {
  const allowed = buildAllowedFilterMap(definitions);
  const selected = [];

  for (const filter of definitions) {
    if (filter.type === "range") {
      const minValue = query[`${filter.id}_min`];
      const maxValue = query[`${filter.id}_max`];
      if (minValue === undefined || maxValue === undefined) continue;
      const min = Number(minValue);
      const max = Number(maxValue);
      if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
      const start = Math.max(filter.min, Math.min(min, max));
      const end = Math.min(filter.max, Math.max(min, max));
      if (start === filter.min && end === filter.max) continue;
      const matcher = query[filter.matcher];
      selected.push({
        ...filter,
        values: [`${start},${end}`],
        range: { min: start, max: end },
        match: ["OR", "NOT"].includes(matcher) ? matcher : "OR",
      });
      continue;
    }

    const rawValues = Array.isArray(query[filter.id]) ? query[filter.id] : query[filter.id] ? [query[filter.id]] : [];
    const values = rawValues.map((value) => String(value).trim()).filter((value) => allowed.get(filter.id)?.has(value));
    if (!values.length) continue;

    const matcher = query[filter.matcher];
    selected.push({
      ...filter,
      values,
      match: ["OR", "AND", "NOT"].includes(matcher) ? matcher : "OR",
    });
  }

  return selected;
}

function normalizeImage(src) {
  if (!src) return "";
  const decoded = decodeEntities(src);
  if (decoded.startsWith("//")) return `https:${decoded}`;
  if (decoded.startsWith("/")) return `${SOURCE_ORIGIN}${decoded}`;
  return decoded;
}

function extractCardResults(html) {
  const chunks = html.split(/<div class="card">\s*<div class="card-body text-center">/g).slice(1);
  const results = [];

  for (const chunk of chunks) {
    const end = chunk.indexOf('<a class=" btn btn-outline-primary rounded-0"');
    const card = end === -1 ? chunk : chunk.slice(0, end);
    const itemLinkMatch = card.match(/<a href="(https:\/\/lolibrary\.org\/items\/[^"]+)"/i);
    if (!itemLinkMatch) continue;

    const textMutedTitles = [...card.matchAll(/<p class="text-muted(?:[^"]*)"[^>]*title="([^"]*)"/gi)].map((m) =>
      cleanText(m[1]),
    );
    const brandMatch = card.match(/<a href="https:\/\/lolibrary\.org\/brands\/[^"]+" title="([^"]+)"/i);
    const categoryMatch = card.match(/<a href="https:\/\/lolibrary\.org\/categories\/[^"]+" class="category">\s*([^<]+)/i);
    const imageMatch = card.match(/<img\s+src="([^"]+)"/i);
    const titleBlock = card.match(/<p class="mb-0"[^>]*>[\s\S]*?<\/p>/i)?.[0] || "";

    const result = {
      title: cleanText(attr(titleBlock, "title")),
      altTitle: textMutedTitles[0] || "",
      itemNumber: textMutedTitles[1] || "",
      brand: brandMatch ? cleanText(brandMatch[1]) : "",
      category: categoryMatch ? cleanText(categoryMatch[1]) : "",
      image: normalizeImage(imageMatch?.[1] || ""),
      url: decodeEntities(itemLinkMatch[1]),
      source: "Lolibrary",
    };

    if (result.title && result.url) results.push(result);
    if (results.length >= MAX_RESULTS) break;
  }

  return results;
}

function extractPagination(html) {
  const pageNumbers = [...html.matchAll(/[?&amp;]page=(\d+)/g)].map((m) => Number(m[1]));
  const maxSeen = pageNumbers.length ? Math.max(...pageNumbers) : 1;
  return { maxSeen };
}

function getCachedSearch(cacheKey) {
  const entry = searchCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > SEARCH_CACHE_MS) {
    searchCache.delete(cacheKey);
    return null;
  }
  searchCache.delete(cacheKey);
  searchCache.set(cacheKey, entry);
  return {
    ...entry.payload,
    cached: true,
    cacheTtlSeconds: Math.max(0, Math.ceil((SEARCH_CACHE_MS - (Date.now() - entry.fetchedAt)) / 1000)),
  };
}

function setCachedSearch(cacheKey, payload) {
  searchCache.set(cacheKey, {
    fetchedAt: Date.now(),
    payload: { ...payload, cached: false, cacheTtlSeconds: Math.ceil(SEARCH_CACHE_MS / 1000) },
  });

  while (searchCache.size > SEARCH_CACHE_MAX) {
    const oldestKey = searchCache.keys().next().value;
    searchCache.delete(oldestKey);
  }
}

export async function fetchLolibrarySearch(queryText, page, selectedFilters) {
  const upstream = new URL("/search", SOURCE_ORIGIN);
  if (queryText) upstream.searchParams.set("search", queryText);
  upstream.searchParams.set("sort", "added_new");
  upstream.searchParams.set("page", String(page));

  for (const filter of selectedFilters) {
    if (filter.type === "range") {
      upstream.searchParams.set(filter.param, filter.values[0]);
      upstream.searchParams.set(filter.matcher, filter.match);
      continue;
    }

    filter.values.forEach((value, index) => {
      upstream.searchParams.append(`${filter.param}[${index}]`, value);
    });
    upstream.searchParams.set(filter.matcher, filter.match);
  }

  const cacheKey = upstream.toString();
  const cached = getCachedSearch(cacheKey);
  if (cached) return cached;
  if (pendingSearches.has(cacheKey)) return pendingSearches.get(cacheKey);

  const request = (async () => {
    const html = await fetchLolibraryHtml(upstream);
    const results = extractCardResults(html);
    const pagination = extractPagination(html);

    const payload = {
      query: queryText,
      page,
      filters: selectedFilters.map((filter) => ({
        id: filter.id,
        label: filter.label,
        values: filter.values,
        range: filter.range,
        match: filter.match,
      })),
      sourceUrl: upstream.toString(),
      results,
      hasMore: pagination.maxSeen > page,
      resultCount: results.length,
      cached: false,
      cacheTtlSeconds: Math.ceil(SEARCH_CACHE_MS / 1000),
      notice:
        "Results are parsed from Lolibrary's public search page. Repeated searches may be cached in memory briefly and are not written to disk.",
    };
    setCachedSearch(cacheKey, payload);
    return payload;
  })();

  pendingSearches.set(cacheKey, request);
  try {
    return await request;
  } finally {
    pendingSearches.delete(cacheKey);
  }
}
