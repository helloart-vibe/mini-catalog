const state = {
  houses: [],
  query: "",
  series: "",
  updatedAt: null,
  staticMode: false,
};

const refs = {
  grid: document.querySelector("#houseGrid"),
  template: document.querySelector("#houseTemplate"),
  search: document.querySelector("#searchInput"),
  series: document.querySelector("#seriesSelect"),
  status: document.querySelector("#statusBox"),
  refresh: document.querySelector("#refreshButton"),
  count: document.querySelector("#countValue"),
  variants: document.querySelector("#variantValue"),
  updated: document.querySelector("#updatedValue"),
};

const COMPACT_CHARACTERISTICS = new Set([
  "Этажи",
  "Комнаты",
  "Санузлы",
  "Техпомещение",
]);

function formatExhibition(value) {
  const metro = value.match(/метро\s+([^.!]+)/i)?.[1]?.trim();
  return metro ? `Представлен в ${metro}` : value;
}

function formatDate(value) {
  if (!value) return "-";
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function buildSearchText(house) {
  return [
    house.series,
    house.title,
    house.description,
    (house.sections || []).map((section) => section.label).join(" "),
    house.variants.map((variant) => [
      variant.name,
      variant.size,
      (variant.characteristics || []).join(" "),
    ].join(" ")).join(" "),
  ].join(" ").toLowerCase();
}

function getFilteredHouses() {
  const query = state.query.trim().toLowerCase();
  return state.houses.filter((house) => {
    const bySeries = !state.series || house.series === state.series;
    const byQuery = !query || buildSearchText(house).includes(query);
    return bySeries && byQuery;
  });
}

function renderSeriesOptions() {
  const current = refs.series.value;
  const series = [...new Set(state.houses.map((house) => house.series).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, "ru"));

  refs.series.innerHTML = '<option value="">Все серии</option>';
  for (const item of series) {
    const option = document.createElement("option");
    option.value = item;
    option.textContent = item;
    refs.series.append(option);
  }
  refs.series.value = current;
}

function renderStats(houses) {
  const variantCount = houses.reduce((sum, house) => sum + house.variants.length, 0);
  refs.count.textContent = String(houses.length);
  refs.variants.textContent = String(variantCount);
  refs.updated.textContent = formatDate(state.updatedAt);
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }
  return response.json();
}

async function loadData() {
  try {
    const data = await fetchJson("api/houses");
    return { data, staticMode: false };
  } catch {
    const data = await fetchJson("data/houses.json");
    return { data, staticMode: true };
  }
}

function formatCharacteristic(item) {
  const [label, ...valueParts] = String(item).split(":");
  const value = valueParts.join(":").trim();
  if (label.trim() === "Выставка" && value) return formatExhibition(value);
  return COMPACT_CHARACTERISTICS.has(label.trim()) && value ? value : item;
}

function renderHouse(house) {
  const node = refs.template.content.firstElementChild.cloneNode(true);
  node.querySelector(".series").textContent = house.series || "Серия";
  node.querySelector("h2").textContent = house.title || house.series;
  const sectionTags = node.querySelector(".section-tags");
  for (const section of house.sections || []) {
    const tag = document.createElement("span");
    tag.className = "section-tag";
    tag.textContent = section.label;
    sectionTags.append(tag);
  }

  const source = node.querySelector(".source-link");
  source.href = house.url;

  const variants = node.querySelector(".variants");
  for (const variant of house.variants) {
    const row = document.createElement("div");
    row.className = "variant";

    const info = document.createElement("div");
    const name = document.createElement("p");
    name.className = "variant-name";
    name.textContent = variant.name;
    const size = document.createElement("div");
    size.className = "variant-size";
    size.textContent = variant.size || "Размер не указан";
    info.append(name, size);

    const characteristics = document.createElement("div");
    characteristics.className = "characteristics";
    for (const item of variant.characteristics || []) {
      const chip = document.createElement("span");
      chip.className = "chip";
      chip.textContent = formatCharacteristic(item);
      characteristics.append(chip);
    }

    row.append(info, characteristics);
    variants.append(row);
  }

  return node;
}

function render() {
  const houses = getFilteredHouses();
  renderStats(houses);
  refs.grid.innerHTML = "";

  if (!houses.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Ничего не найдено";
    refs.grid.append(empty);
    return;
  }

  refs.grid.append(...houses.map(renderHouse));
}

async function loadHouses() {
  refs.status.textContent = "Загрузка данных...";
  const { data, staticMode } = await loadData();
  state.staticMode = staticMode;
  state.houses = data.houses || [];
  state.updatedAt = data.updatedAt;
  refs.refresh.hidden = staticMode;
  refs.status.textContent = staticMode
    ? `Загружено: ${state.houses.length} серий.`
    : data.refresh?.running
    ? "Парсер обновляет данные. Можно пользоваться кэшем, список обновится позже."
    : `Загружено из кэша: ${state.houses.length} серий.`;
  renderSeriesOptions();
  render();
}

async function refresh() {
  if (state.staticMode) return;
  refs.refresh.disabled = true;
  refs.status.textContent = "Запустил обновление данных...";
  await fetch("api/refresh", { method: "POST" });

  const timer = setInterval(async () => {
    const response = await fetch("api/status");
    const status = await response.json();
    if (!status.running) {
      clearInterval(timer);
      refs.refresh.disabled = false;
      await loadHouses();
    }
  }, 1200);
}

refs.search.addEventListener("input", (event) => {
  state.query = event.target.value;
  render();
});

refs.series.addEventListener("change", (event) => {
  state.series = event.target.value;
  render();
});

refs.refresh.addEventListener("click", refresh);

await loadHouses();
