import { checkAccess, getFilterDefinitions, handleOptions, sendJson } from "./_lib/lolibrary.js";

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;

  if (!checkAccess(req, req.query)) {
    return sendJson(res, 401, { error: "需要访问口令。" });
  }

  try {
    const filters = await getFilterDefinitions();
    return sendJson(res, 200, { filters });
  } catch (error) {
    return sendJson(res, 502, {
      error: "暂时无法读取 Lolibrary 筛选项。",
      detail: error.name === "AbortError" ? "请求超时。" : error.message,
    });
  }
}
