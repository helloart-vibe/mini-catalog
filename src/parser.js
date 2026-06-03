import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE_URL = "https://www.terem-pro.ru";
const START_URL = `${BASE_URL}/catalog/`;
const USER_AGENT = "TeremHouseFinder/1.0 (+local personal catalog cache)";
const DEFAULT_DELAY_MS = 250;

const PRIMARY_SECTIONS = new Set([
  "zakhodi-i-zhivi",
  "premium",
  "kottedzhi",
  "nebolshie-kottedzhi",
  "dachnye-doma",
  "bani",
  "doma-bani",
  "odnoetazhnye-doma",
  "sadovye-doma",
  "proekty-s-mansardoy",
  "modulnyye-doma",
  "doma-iz-gazobloka",
]);

const SECTION_LABELS = {
  "zakhodi-i-zhivi": "Заходи и живи",
  premium: "Большие коттеджи",
  kottedzhi: "Коттеджи",
  "nebolshie-kottedzhi": "Небольшие коттеджи",
  "dachnye-doma": "Дачные дома",
  bani: "Бани",
  "doma-bani": "Дома-бани",
  "odnoetazhnye-doma": "Одноэтажные дома",
  "sadovye-doma": "Садовые дома",
  "proekty-s-mansardoy": "Проекты с мансардой",
  "modulnyye-doma": "Модульные дома",
  "doma-iz-gazobloka": "Дома из газоблока",
};

const SECTION_PRIORITY = [
  "zakhodi-i-zhivi",
  "kottedzhi",
  "nebolshie-kottedzhi",
  "premium",
  "dachnye-doma",
  "bani",
  "doma-bani",
  "odnoetazhnye-doma",
  "sadovye-doma",
  "proekty-s-mansardoy",
  "modulnyye-doma",
  "doma-iz-gazobloka",
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeHtml(value = "") {
  const named = {
    amp: "&",
    nbsp: " ",
    quot: "\"",
    apos: "'",
    lt: "<",
    gt: ">",
    laquo: "«",
    raquo: "»",
    mdash: "-",
    ndash: "-",
    hellip: "...",
    copy: "(c)",
    reg: "(r)",
  };

  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === "#") {
      const code = entity[1]?.toLowerCase() === "x"
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return named[entity] || match;
  });
}

function cleanText(value = "") {
  return decodeHtml(value)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function absoluteUrl(href) {
  return new URL(decodeHtml(href).trim(), BASE_URL).toString();
}

function pathFromUrl(url) {
  return new URL(url).pathname;
}

function sectionFromUrl(url) {
  return pathFromUrl(url).split("/").filter(Boolean)[1] || "";
}

function isCatalogPath(pathname) {
  if (!pathname.startsWith("/catalog/")) return false;
  if (!pathname.endsWith("/")) return false;
  if (pathname.includes(" ")) return false;

  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 1) return true;
  if (segments[0] !== "catalog") return false;
  if (!PRIMARY_SECTIONS.has(segments[1])) return false;
  return segments.length === 2 || segments.length === 3;
}

function collectCatalogLinks(html) {
  const links = new Set();
  const linkRe = /href=["']([^"']+)["']/gi;
  let match;

  while ((match = linkRe.exec(html))) {
    const href = decodeHtml(match[1]);
    if (href.includes("?")) continue;

    try {
      const url = absoluteUrl(href);
      const { hostname, pathname } = new URL(url);
      if (hostname === "www.terem-pro.ru" && isCatalogPath(pathname)) {
        links.add(url);
      }
    } catch {
      continue;
    }
  }

  return links;
}

function getMetaDescription(html) {
  const match = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i);
  return match ? cleanText(match[1]) : "";
}

function getTitle(html) {
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) return cleanText(h1[1]);

  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return title ? cleanText(title[1]) : "";
}

function getSeriesName(title, description, url) {
  const quoted = [...title.matchAll(/[«"]([^»"]+)[»"]/g)].map((match) => cleanText(match[1]));
  if (quoted.length) return quoted.at(-1);

  const seriesFromDescription = description.match(/серии\s+([^.,!]+?)(?:\s+в\s+городе|\s+под\s+ключ|$)/i);
  if (seriesFromDescription?.[1]) return cleanText(seriesFromDescription[1]);

  const beforeDash = title.split("-")[0]?.trim();
  if (beforeDash) {
    return beforeDash
      .replace(/^(Небольшие|Большие|Дачные|Каменные|Одноэтажные|Двухэтажные)\s+/i, "")
      .replace(/\s+\d+\s+размер.*$/i, "")
      .trim();
  }

  return pathFromUrl(url).split("/").filter(Boolean).at(-1) || url;
}

function extractCards(html, pageUrl) {
  const cards = [];
  const cardRe = /<div class="catalog-item">([\s\S]*?)(?=<div class="catalog-item">|<\/section>)/gi;
  let match;

  while ((match = cardRe.exec(html))) {
    const block = match[1];
    const nameMatch = block.match(/<a[^>]+class=["'][^"']*_name[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!nameMatch) continue;

    const sizeMatch = block.match(/<p[^>]+class=["'][^"']*size[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const imageMatch = block.match(/<img[^>]+src=["']([^"']+)["'][^>]*>/i);
    const size = sizeMatch ? cleanText(sizeMatch[1]) : "";

    const detailUrl = absoluteUrl(nameMatch[1]);
    const detailsUrl = detailUrl.split("?")[0];
    cards.push({
      name: cleanText(nameMatch[2]),
      size,
      characteristics: size ? [`Размер: ${size}`] : [],
      url: detailsUrl || pageUrl,
      detailUrl,
      image: imageMatch ? absoluteUrl(imageMatch[1]) : "",
    });
  }

  return cards;
}

function firstBlock(html, className) {
  const startRe = new RegExp(`<[^>]+class=["'][^"']*${className}[^"']*["'][^>]*>`, "i");
  const startMatch = startRe.exec(html);
  if (!startMatch) return "";

  const start = startMatch.index;
  const nextSection = html.indexOf("</section>", start);
  return nextSection > start ? html.slice(start, nextSection) : html.slice(start, start + 3000);
}

function extractProjectDetail(html) {
  const block = firstBlock(html, "project-chars");
  const detail = {
    description: "",
    area: "",
    floors: "",
    rooms: "",
    bathrooms: "",
    technicalRooms: "",
    exhibition: "",
    characteristics: [],
  };

  if (block) {
    const descriptionMatch = block.match(/<div[^>]+class=["'][^"']*description-descr[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (descriptionMatch) {
      detail.description = cleanText(descriptionMatch[1]);
    }

    const fields = {
      size: "area",
      floor: "floors",
      room: "rooms",
      bathroom: "bathrooms",
      technical_room: "technicalRooms",
    };

    const itemRe = /<li[^>]+class=["']([^"']+)["'][^>]*>([\s\S]*?)<\/li>/gi;
    let match;
    while ((match = itemRe.exec(block))) {
      const classNames = match[1].split(/\s+/);
      const key = classNames.find((name) => fields[name]);
      if (!key) continue;
      detail[fields[key]] = cleanText(match[2]);
    }
  }

  const exhibitionMatch = html.match(/<span[^>]+class=["'][^"']*house_expo__title[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)
    || html.match(/Проект\s+представлен[\s\S]{0,400}?(?:<\/div>|<\/p>|<\/a>)/i);
  if (exhibitionMatch) {
    detail.exhibition = cleanText(exhibitionMatch[1] || exhibitionMatch[0]);
  }

  const labels = [
    ["Площадь", detail.area],
    ["Этажи", detail.floors],
    ["Комнаты", detail.rooms],
    ["Санузлы", detail.bathrooms],
    ["Техпомещение", detail.technicalRooms],
    ["Выставка", detail.exhibition],
  ];

  detail.characteristics = labels
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`);

  return detail;
}

function isSeriesPage(html) {
  return /data-type=["']catalog-item["']/.test(html) || /data-template=["']catalog\.series["']/.test(html);
}

function parseSeriesPage(html, url) {
  const title = getTitle(html);
  const description = getMetaDescription(html);
  const series = getSeriesName(title, description, url);
  const variants = extractCards(html, url);
  const section = sectionFromUrl(url);

  if (!variants.length) return null;

  return {
    id: pathFromUrl(url).split("/").filter(Boolean).join("-"),
    series,
    title,
    description,
    url,
    section,
    sections: section ? [{ slug: section, label: SECTION_LABELS[section] || section, url }] : [],
    variants,
    searchText: cleanText([
      series,
      title,
      description,
      variants.map((item) => `${item.name} ${item.size} ${item.characteristics.join(" ")}`).join(" "),
    ].join(" ")).toLowerCase(),
  };
}

async function enrichVariantDetails(variants, options = {}) {
  const delayMs = Number(options.delayMs || DEFAULT_DELAY_MS);
  const cache = new Map();

  for (const variant of variants) {
    if (!variant.detailUrl) continue;

    try {
      if (!cache.has(variant.detailUrl)) {
        cache.set(variant.detailUrl, extractProjectDetail(await fetchHtml(variant.detailUrl)));
        options.onVariant?.({ variant });
        await sleep(delayMs);
      }

      const detail = cache.get(variant.detailUrl);
      variant.area = detail.area;
      variant.floors = detail.floors;
      variant.rooms = detail.rooms;
      variant.bathrooms = detail.bathrooms;
      variant.technicalRooms = detail.technicalRooms;
      variant.exhibition = detail.exhibition;
      variant.description = detail.description;
      variant.characteristics = detail.characteristics.length
        ? detail.characteristics
        : variant.characteristics;
    } catch (error) {
      variant.detailError = error.message;
    }
  }
}

function refreshSearchText(house) {
  house.searchText = cleanText([
    house.series,
    house.title,
    house.description,
    house.variants.map((item) => [
      item.name,
      item.size,
      item.area,
      item.floors,
      item.rooms,
      item.bathrooms,
      item.technicalRooms,
      item.exhibition,
      item.characteristics.join(" "),
    ].join(" ")).join(" "),
  ].join(" ")).toLowerCase();
}

async function fetchHtml(url) {
  let lastError = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          "Accept": "text/html,application/xhtml+xml",
        },
      });

      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}: ${url}`);
      }

      return response.text();
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await sleep(500 * attempt);
      }
    }
  }

  throw lastError;
}

function sortHouses(houses) {
  return houses.sort((a, b) => a.series.localeCompare(b.series, "ru"));
}

function normalizeKey(value = "") {
  return cleanText(value)
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();
}

function sectionRank(slug) {
  const rank = SECTION_PRIORITY.indexOf(slug);
  return rank === -1 ? SECTION_PRIORITY.length : rank;
}

function variantKey(variant) {
  return normalizeKey([
    variant.name,
    variant.area || variant.size,
  ].filter(Boolean).join("|"));
}

function mergeSections(target, source) {
  const bySlug = new Map((target.sections || []).map((section) => [section.slug, section]));
  for (const section of source.sections || []) {
    if (!bySlug.has(section.slug)) {
      bySlug.set(section.slug, section);
    }
  }
  target.sections = [...bySlug.values()].sort((a, b) => sectionRank(a.slug) - sectionRank(b.slug));
}

function mergeVariants(target, source) {
  const variantsByKey = new Map(target.variants.map((variant) => [variantKey(variant), variant]));

  for (const variant of source.variants) {
    const key = variantKey(variant);
    const existing = variantsByKey.get(key);
    if (!existing) {
      target.variants.push(variant);
      variantsByKey.set(key, variant);
      continue;
    }

    existing.sourceUrls = [...new Set([
      ...(existing.sourceUrls || [existing.url].filter(Boolean)),
      variant.url,
    ].filter(Boolean))];
    existing.detailUrl ||= variant.detailUrl;
    existing.image ||= variant.image;
    existing.description ||= variant.description;
    existing.area ||= variant.area;
    existing.floors ||= variant.floors;
    existing.rooms ||= variant.rooms;
    existing.bathrooms ||= variant.bathrooms;
    existing.technicalRooms ||= variant.technicalRooms;
    existing.exhibition ||= variant.exhibition;
    if ((existing.characteristics || []).length < (variant.characteristics || []).length) {
      existing.characteristics = variant.characteristics;
    }
  }
}

function preferredHouse(current, next) {
  const currentRank = sectionRank(current.section);
  const nextRank = sectionRank(next.section);
  if (nextRank < currentRank) return next;
  if (nextRank > currentRank) return current;
  return (next.variants.length > current.variants.length) ? next : current;
}

function dedupeHouses(houses) {
  const bySeries = new Map();

  for (const house of houses) {
    const key = normalizeKey(house.series);
    const existing = bySeries.get(key);
    if (!existing) {
      bySeries.set(key, house);
      continue;
    }

    const preferred = preferredHouse(existing, house);
    const secondary = preferred === existing ? house : existing;

    mergeSections(preferred, secondary);
    mergeVariants(preferred, secondary);
    preferred.sourceUrls = [...new Set([
      ...(preferred.sourceUrls || [preferred.url]),
      secondary.url,
      ...(secondary.sourceUrls || []),
    ].filter(Boolean))];
    if (!preferred.description && secondary.description) preferred.description = secondary.description;
    refreshSearchText(preferred);

    bySeries.set(key, preferred);
  }

  const result = [...bySeries.values()];
  for (const house of result) {
    house.variants.sort((a, b) => a.name.localeCompare(b.name, "ru", { numeric: true }));
    refreshSearchText(house);
  }

  return sortHouses(result);
}

export async function scrapeTerem(options = {}) {
  const dataFile = options.dataFile || path.join(process.cwd(), "data", "houses.json");
  const delayMs = Number(options.delayMs || process.env.SCRAPE_DELAY_MS || DEFAULT_DELAY_MS);
  const pageLimit = Number(options.limit || process.env.SCRAPE_LIMIT || 0);
  const queue = [START_URL];
  const seen = new Set();
  const housesByUrl = new Map();
  let pagesRead = 0;

  while (queue.length) {
    if (pageLimit && pagesRead >= pageLimit) break;

    const url = queue.shift();
    const pathname = pathFromUrl(url);
    if (seen.has(url) || !isCatalogPath(pathname)) continue;
    seen.add(url);

    let html = "";
    try {
      html = await fetchHtml(url);
    } catch (error) {
      options.onSkip?.({ url, error: error.message });
      continue;
    }

    pagesRead += 1;
    options.onPage?.({ pagesRead, url, queueSize: queue.length, housesFound: housesByUrl.size });

    if (isSeriesPage(html)) {
      const house = parseSeriesPage(html, url);
      if (house) {
        if (options.enrichDetails !== false) {
          await enrichVariantDetails(house.variants, {
            delayMs,
            onVariant: options.onVariant,
          });
          refreshSearchText(house);
        }
        housesByUrl.set(url, house);
      }
    }

    for (const link of collectCatalogLinks(html)) {
      if (!seen.has(link)) queue.push(link);
    }

    await sleep(delayMs);
  }

  const rawHouses = sortHouses([...housesByUrl.values()]);
  const houses = dedupeHouses(rawHouses);
  const payload = {
    updatedAt: new Date().toISOString(),
    source: START_URL,
    pagesRead,
    rawCount: rawHouses.length,
    count: houses.length,
    houses,
  };

  await mkdir(path.dirname(dataFile), { recursive: true });
  await writeFile(dataFile, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  return payload;
}

export async function readCachedHouses(dataFile) {
  return JSON.parse(await readFile(dataFile, "utf8"));
}
