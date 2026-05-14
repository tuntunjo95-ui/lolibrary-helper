import {
  checkAccess,
  collectSearchFilters,
  fetchLolibrarySearch,
  getFilterDefinitions,
  handleOptions,
  sendJson,
} from "./_lib/lolibrary.js";

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;

  if (!checkAccess(req, req.query)) {
    return sendJson(res, 401, { error: "需要访问口令。" });
  }

  const query = String(req.query.q || "").trim();
  const page = Math.min(Math.max(Number(req.query.page || 1), 1), 5);

  try {
    const filterDefinitions = await getFilterDefinitions();
    const selectedFilters = collectSearchFilters(req.query, filterDefinitions);

    if (query && query.length < 2) {
      return sendJson(res, 400, { error: "关键词至少 2 个字符；或者只用筛选项查询。" });
    }

    if (query.length > 80) {
      return sendJson(res, 400, { error: "关键词太长了，缩短一点再试。" });
    }

    if (!query && !selectedFilters.length) {
      return sendJson(res, 400, { error: "请输入关键词，或至少选择一个筛选项。" });
    }

    const payload = await fetchLolibrarySearch(query, page, selectedFilters);
    return sendJson(res, 200, payload);
  } catch (error) {
    return sendJson(res, 502, {
      error: "暂时无法连接或解析 Lolibrary 搜索结果。",
      detail: error.name === "AbortError" ? "请求超时。" : error.message,
    });
  }
}
