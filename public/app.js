const form = document.querySelector("#searchForm");
const input = document.querySelector("#query");
const statusEl = document.querySelector("#status");
const sourceLink = document.querySelector("#sourceLink");
const resultsEl = document.querySelector("#results");
const template = document.querySelector("#resultTemplate");
const filterTemplate = document.querySelector("#filterTemplate");
const filterGrid = document.querySelector("#filterGrid");
const clearFilters = document.querySelector("#clearFilters");
const prevPage = document.querySelector("#prevPage");
const nextPage = document.querySelector("#nextPage");
const pageLabel = document.querySelector("#pageLabel");

let currentQuery = "";
let currentFilters = [];
let currentPage = 1;
let hasMore = false;
let controller = null;
let filterDefinitions = [];
const localAppUrl = "http://127.0.0.1:4173/";
const urlToken = new URLSearchParams(window.location.search).get("token");
if (urlToken) sessionStorage.setItem("lolibrary_access_token", urlToken);
const accessToken = sessionStorage.getItem("lolibrary_access_token") || "";

if (window.location.protocol === "file:") {
  document.body.innerHTML = `
    <main class="shell">
      <section class="toolbar">
        <div>
          <p class="eyebrow">Private Search Helper</p>
          <h1>Lolibrary 辅助检索</h1>
        </div>
        <p class="intro">这个工具需要通过本地服务打开，直接打开 HTML 文件会让搜索变慢或失败。</p>
      </section>
      <p class="empty">
        请使用 <a href="${localAppUrl}">${localAppUrl}</a>
      </p>
    </main>
  `;
  window.location.replace(localAppUrl);
  throw new Error("Use the local server URL instead of file://.");
}

function setStatus(text) {
  statusEl.textContent = text;
}

function showEmpty(text) {
  resultsEl.innerHTML = `<div class="empty">${text}</div>`;
}

function setLoading(loading) {
  form.querySelector("button").disabled = loading;
  prevPage.disabled = loading || currentPage <= 1;
  nextPage.disabled = loading || !hasMore;
}

function renderFilters(filters) {
  filterGrid.textContent = "";
  filterDefinitions = filters;

  if (!filters.length) {
    showFilterMessage("没有读取到筛选项。");
    return;
  }

  filters.forEach((filter, index) => {
    const node = filterTemplate.content.cloneNode(true);
    const filterEl = node.querySelector(".filter");
    const label = node.querySelector(".filter-label");
    const multiSelect = node.querySelector(".multi-select");
    const trigger = node.querySelector(".select-trigger");
    const menu = node.querySelector(".select-menu");
    const radios = node.querySelectorAll('input[type="radio"]');

    filterEl.dataset.filterId = filter.id;
    label.textContent = filter.label;

    if (filter.type === "range") {
      const range = document.createElement("div");
      range.className = "range-filter";
      range.innerHTML = `
        <label>From <input type="number" min="${filter.min}" max="${filter.max}" value="${filter.min}" data-range="min" data-filter-id="${filter.id}" /></label>
        <label>To <input type="number" min="${filter.min}" max="${filter.max}" value="${filter.max}" data-range="max" data-filter-id="${filter.id}" /></label>
      `;
      multiSelect.replaceWith(range);
      node.querySelector('input[value="AND"]').closest("label").remove();
    } else {
      trigger.setAttribute("aria-expanded", "false");
      trigger.setAttribute("aria-label", `${filter.label} filter`);

      const searchInput = document.createElement("input");
      searchInput.className = "select-search";
      searchInput.type = "search";
      searchInput.autocomplete = "off";
      searchInput.placeholder = `Search ${filter.label}`;
      searchInput.setAttribute("aria-label", `Search ${filter.label}`);
      menu.append(searchInput);

      filter.options.forEach((option) => {
        const optionEl = document.createElement("label");
        optionEl.className = "select-option";
        optionEl.dataset.searchText = `${option.label} ${option.value}`.toLowerCase();
        optionEl.innerHTML = `<input type="checkbox" value="${option.value}" data-filter-id="${filter.id}" /> <span></span>`;
        optionEl.querySelector("span").textContent = option.label;
        menu.append(optionEl);
      });
    }

    radios.forEach((radio) => {
      radio.name = filter.matcher;
      radio.dataset.filterId = filter.id;
    });

    filterGrid.append(node);
  });
  updateFilterCounts();
}

function showFilterMessage(text) {
  filterGrid.innerHTML = `<div class="empty compact">${text}</div>`;
}

function updateFilterCounts() {
  document.querySelectorAll(".filter").forEach((filterEl) => {
    const id = filterEl.dataset.filterId;
    const definition = filterDefinitions.find((filter) => filter.id === id);
    if (definition?.type === "range") {
      const min = Number(filterEl.querySelector('[data-range="min"]').value);
      const max = Number(filterEl.querySelector('[data-range="max"]').value);
      filterEl.dataset.active = min !== definition.min || max !== definition.max ? "true" : "false";
    } else {
      const checked = [...filterEl.querySelectorAll('.select-option input:checked')];
      const triggerText = filterEl.querySelector(".select-trigger span");
      const triggerCount = filterEl.querySelector(".select-trigger strong");
      triggerCount.textContent = checked.length ? String(checked.length) : "";
      triggerText.textContent = checked.length
        ? checked
            .slice(0, 2)
            .map((checkbox) => checkbox.closest(".select-option").querySelector("span").textContent)
            .join(", ")
        : "Tap to filter";
    }
  });
}

function applyOptionSearch(input) {
  const term = input.value.trim().toLowerCase();
  const menu = input.closest(".select-menu");
  let visibleCount = 0;

  menu.querySelectorAll(".select-option").forEach((option) => {
    const checked = option.querySelector("input").checked;
    const matches = !term || option.dataset.searchText.includes(term);
    option.hidden = !matches && !checked;
    if (!option.hidden) visibleCount += 1;
  });

  let empty = menu.querySelector(".select-empty");
  if (!empty) {
    empty = document.createElement("div");
    empty.className = "select-empty";
    empty.textContent = "No matching options";
    menu.append(empty);
  }
  empty.hidden = visibleCount > 0;
}

function collectFilters() {
  return filterDefinitions
    .map((filter) => {
      if (filter.type === "range") {
        const min = Number(document.querySelector(`[data-filter-id="${filter.id}"][data-range="min"]`).value);
        const max = Number(document.querySelector(`[data-filter-id="${filter.id}"][data-range="max"]`).value);
        if (min === filter.min && max === filter.max) return { ...filter, values: [] };
        const match =
          document.querySelector(`input[name="${filter.matcher}"]:checked`)?.value || "OR";
        return { ...filter, values: [`${min},${max}`], range: { min, max }, match };
      }

      const values = [...document.querySelectorAll(`.select-option input[data-filter-id="${filter.id}"]:checked`)].map(
        (checkbox) => checkbox.value,
      );
      const match =
        document.querySelector(`input[name="${filter.matcher}"]:checked`)?.value || "OR";
      return { ...filter, values, match };
    })
    .filter((filter) => filter.values.length);
}

function appendFilters(params, filters) {
  for (const filter of filters) {
    if (filter.type === "range") {
      params.set(`${filter.id}_min`, String(filter.range.min));
      params.set(`${filter.id}_max`, String(filter.range.max));
      params.set(filter.matcher, filter.match);
      continue;
    }

    for (const value of filter.values) {
      params.append(filter.id, value);
    }
    params.set(filter.matcher, filter.match);
  }
}

async function loadFilters() {
  try {
    const response = await fetch(apiPath("/api/filters"));
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "读取筛选项失败。");
    renderFilters(payload.filters);
  } catch (error) {
    showFilterMessage(error.message);
  }
}

function apiPath(path) {
  if (!accessToken) return path;
  const url = new URL(path, window.location.origin);
  url.searchParams.set("token", accessToken);
  return `${url.pathname}${url.search}`;
}

function renderResults(payload) {
  resultsEl.textContent = "";
  pageLabel.textContent = `第 ${payload.page} 页`;
  hasMore = payload.hasMore;
  sourceLink.href = payload.sourceUrl;

  if (!payload.results.length) {
    showEmpty("没有找到结果。可以换一个英文关键词或品牌名试试。");
    return;
  }

  for (const item of payload.results) {
    const node = template.content.cloneNode(true);
    const thumb = node.querySelector(".thumb");
    const img = node.querySelector("img");
    const title = node.querySelector(".title");
    const open = node.querySelector(".open");

    thumb.href = item.url;
    title.href = item.url;
    open.href = item.url;
    title.textContent = item.title;
    img.src = item.image || "";
    img.alt = item.title;

    node.querySelector(".alt").textContent = item.altTitle || "";
    node.querySelector(".brand").textContent = item.brand || "";
    node.querySelector(".category").textContent = item.category || "";
    node.querySelector(".item").textContent = item.itemNumber || "";

    resultsEl.append(node);
  }
}

async function search(query, page = 1, filters = collectFilters()) {
  if (controller) controller.abort();
  controller = new AbortController();

  currentQuery = query;
  currentFilters = filters;
  currentPage = page;
  setLoading(true);
  setStatus(filters.length ? "正在按筛选项临时查询 Lolibrary..." : "正在临时查询 Lolibrary...");

  try {
    const params = new URLSearchParams({ q: query, page: String(page) });
    appendFilters(params, filters);
    if (accessToken) params.set("token", accessToken);
    const response = await fetch(`/api/search?${params}`, { signal: controller.signal });
    const payload = await response.json();

    if (!response.ok) {
      throw new Error(payload.error || "搜索失败。");
    }

    renderResults(payload);
    const suffix = filters.length ? `，已用 ${filters.length} 组筛选` : "";
    const cacheNote = payload.cached ? `，内存缓存命中，约 ${payload.cacheTtlSeconds} 秒后过期` : "，已写入短时内存缓存";
    setStatus(`找到 ${payload.resultCount} 条当前页结果${suffix}${cacheNote}。结果不会写入硬盘。`);
  } catch (error) {
    if (error.name === "AbortError") return;
    hasMore = false;
    showEmpty(error.message);
    setStatus("这次查询没有完成。");
  } finally {
    setLoading(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = input.value.trim();
  const filters = collectFilters();
  if (query && query.length < 2) {
    showEmpty("关键词至少 2 个字符；也可以只选择筛选项查询。");
    return;
  }
  if (!query && !filters.length) {
    showEmpty("请输入关键词，或至少选择一个筛选项。");
    return;
  }
  search(query, 1, filters);
});

prevPage.addEventListener("click", () => {
  if ((currentQuery || currentFilters.length) && currentPage > 1) search(currentQuery, currentPage - 1, currentFilters);
});

nextPage.addEventListener("click", () => {
  if ((currentQuery || currentFilters.length) && hasMore) search(currentQuery, currentPage + 1, currentFilters);
});

filterGrid.addEventListener("change", updateFilterCounts);

filterGrid.addEventListener("click", (event) => {
  const trigger = event.target.closest(".select-trigger");
  if (!trigger) return;
  const select = trigger.closest(".multi-select");
  const isOpen = select.classList.toggle("open");
  trigger.setAttribute("aria-expanded", String(isOpen));
  if (isOpen) {
    const search = select.querySelector(".select-search");
    if (search) {
      search.value = "";
      applyOptionSearch(search);
      requestAnimationFrame(() => search.focus());
    }
  }
  document.querySelectorAll(".multi-select.open").forEach((openSelect) => {
    if (openSelect !== select) {
      openSelect.classList.remove("open");
      openSelect.querySelector(".select-trigger").setAttribute("aria-expanded", "false");
    }
  });
});

filterGrid.addEventListener("input", (event) => {
  if (!event.target.classList.contains("select-search")) return;
  applyOptionSearch(event.target);
});

document.addEventListener("click", (event) => {
  if (event.target.closest(".multi-select")) return;
  document.querySelectorAll(".multi-select.open").forEach((openSelect) => {
    openSelect.classList.remove("open");
    openSelect.querySelector(".select-trigger").setAttribute("aria-expanded", "false");
  });
});

clearFilters.addEventListener("click", () => {
  document.querySelectorAll(".select-option input").forEach((checkbox) => {
    checkbox.checked = false;
  });
  filterDefinitions
    .filter((filter) => filter.type === "range")
    .forEach((filter) => {
      document.querySelector(`[data-filter-id="${filter.id}"][data-range="min"]`).value = filter.min;
      document.querySelector(`[data-filter-id="${filter.id}"][data-range="max"]`).value = filter.max;
    });
  document.querySelectorAll('.filter input[value="OR"]').forEach((radio) => {
    radio.checked = true;
  });
  document.querySelectorAll(".multi-select.open").forEach((openSelect) => {
    openSelect.classList.remove("open");
    openSelect.querySelector(".select-trigger").setAttribute("aria-expanded", "false");
  });
  updateFilterCounts();
});

showEmpty("输入关键词后开始查询。");
loadFilters();
