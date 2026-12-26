"use strict";

const crypto = require("crypto");

// Server-side only. Never returned to the browser.
const APPS_SCRIPT_URL = process.env.APPS_SCRIPT_URL || "https://script.google.com/macros/s/AKfycbz0XfQkGnHpKgYBMn5ZxkZZbA1Jntx-6nZUNdV0EvG6GNBcGpqySTg7Oo8WyCslgaHK/exec";
const SHEET_ADMIN_KEY = process.env.SHEET_ADMIN_KEY || "doimatkhau";
const ADMIN_PASS = process.env.ADMIN_PASS || "thaixxp";
const ADMIN_PASS_LEGACY = process.env.ADMIN_PASS_LEGACY || "thaixxp@@";
const MAX_BODY = 128 * 1024;
const UPSTREAM_TIMEOUT_MS = 20000;
const SHOP_USER_ID = "663080719";
const SHOP_GROUP_ID = "755606868";

function validTz(tz) {
  if (typeof tz !== "string") return false;
  const z = tz.trim();
  if (!z || z.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(z)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: z }).format(new Date());
    return true;
  } catch (e) {
    return false;
  }
}

function cleanSettings(raw) {
  const tz = raw && typeof raw === "object" && typeof raw.timezone === "string" ? raw.timezone.trim() : "";
  return { timezone: validTz(tz) ? tz : "" };
}

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.end(body);
}

function sameSecret(a, b) {
  const ha = crypto.createHash("sha256").update(String(a || ""), "utf8").digest();
  const hb = crypto.createHash("sha256").update(String(b || ""), "utf8").digest();
  return crypto.timingSafeEqual(ha, hb);
}

function passOk(value) {
  return sameSecret(value, ADMIN_PASS) || sameSecret(value, ADMIN_PASS_LEGACY);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
      resolve(req.body);
      return;
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > MAX_BODY) { reject(new Error("too_large")); return; }
      try { resolve(JSON.parse(req.body.toString("utf8"))); } catch (e) { reject(new Error("bad_json")); }
      return;
    }
    if (typeof req.body === "string") {
      if (Buffer.byteLength(req.body) > MAX_BODY) { reject(new Error("too_large")); return; }
      try { resolve(JSON.parse(req.body)); } catch (e) { reject(new Error("bad_json")); }
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("too_large"));
        try { req.destroy(); } catch (e) { /* ignore */ }
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error("bad_json")); }
    });
    req.on("error", () => reject(new Error("read_error")));
  });
}

async function fetchJson(url, options) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    const res = await fetch(url, Object.assign({}, options || {}, { signal: ctrl.signal }));
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok || !data || typeof data !== "object") {
      const err = new Error("upstream");
      err.code = "upstream_error";
      throw err;
    }
    return data;
  } catch (err) {
    if (err && err.code) throw err;
    const e = new Error("upstream");
    e.code = "upstream_error";
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function assetIdFrom(raw) {
  const s = String(raw == null ? "" : raw).trim();
  if (/^\d{1,20}$/.test(s)) return s;
  const m = s.match(/(?:catalog\/|[?&](?:id|assetId)=)(\d{1,20})/i);
  return m ? m[1] : "";
}

function slugName(name) {
  const s = String(name || "").replace(/^\/+/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return s ? "/" + s.slice(0, 60) : "";
}

async function lookupRoblox(raw) {
  const id = assetIdFrom(raw);
  if (!id) return { ok: false, error: "Link Roblox không hợp lệ." };

  const [dRes, tRes] = await Promise.allSettled([
    fetchJson("https://economy.roblox.com/v2/assets/" + id + "/details", { method: "GET", redirect: "follow" }),
    fetchJson("https://thumbnails.roblox.com/v1/assets?assetIds=" + id + "&size=420x420&format=Png", { method: "GET", redirect: "follow" })
  ]);
  const detail = dRes.status === "fulfilled" ? dRes.value : null;
  const thumbs = tRes.status === "fulfilled" ? tRes.value : null;
  if (!detail || !detail.Name) {
    return { ok: false, error: "Không tìm thấy sản phẩm trên Roblox." };
  }

  let imageUrl = "";
  if (thumbs && Array.isArray(thumbs.data) && thumbs.data[0] && thumbs.data[0].imageUrl) {
    imageUrl = String(thumbs.data[0].imageUrl);
  }
  let price = null;
  if (typeof detail.PriceInRobux === "number") price = detail.PriceInRobux;
  else if (detail.IsForSale === true) price = 0;

  return {
    ok: true,
    item: {
      assetId: id,
      name: String(detail.Name).slice(0, 80),
      price,
      isForSale: detail.IsForSale !== false,
      assetTypeId: detail.AssetTypeId || 0,
      imageUrl,
      link: "https://www.roblox.com/catalog/" + id + slugName(detail.Name)
    }
  };
}

async function shopMeta() {
  const [aRes, gRes] = await Promise.allSettled([
    fetchJson("https://thumbnails.roblox.com/v1/users/avatar?userIds=" + SHOP_USER_ID + "&size=420x420&format=Png&isCircular=true", { method: "GET", redirect: "follow" }),
    fetchJson("https://thumbnails.roblox.com/v1/groups/icons?groupIds=" + SHOP_GROUP_ID + "&size=150x150&format=Png", { method: "GET", redirect: "follow" })
  ]);
  const av = aRes.status === "fulfilled" ? aRes.value : null;
  const gi = gRes.status === "fulfilled" ? gRes.value : null;
  return {
    ok: true,
    avatarUrl: av && Array.isArray(av.data) && av.data[0] && av.data[0].imageUrl ? String(av.data[0].imageUrl) : "",
    groupIconUrl: gi && Array.isArray(gi.data) && gi.data[0] && gi.data[0].imageUrl ? String(gi.data[0].imageUrl) : ""
  };
}

async function listItems() {
  const url = APPS_SCRIPT_URL + (APPS_SCRIPT_URL.includes("?") ? "&" : "?") + "action=list&t=" + Date.now();
  const data = await fetchJson(url, { method: "GET", redirect: "follow" });
  if (!data.ok || !Array.isArray(data.items)) {
    const e = new Error("upstream");
    e.code = "upstream_error";
    throw e;
  }
  return { ok: true, items: data.items, settings: cleanSettings(data.settings) };
}

async function mutate(body) {
  const payload = { action: body.action, key: SHEET_ADMIN_KEY };
  if (body.action === "add") payload.item = body.item;
  if (body.action === "update") {
    payload.id = body.id;
    payload.item = body.item;
  }
  if (body.action === "delete") payload.id = body.id;
  if (body.action === "archive") {
    payload.ids = Array.isArray(body.ids) ? body.ids : [];
    payload.archived = body.archived ? 1 : 0;
  }
  if (body.action === "settings") payload.timezone = String(body.timezone || "").trim();

  const data = await fetchJson(APPS_SCRIPT_URL, {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(payload)
  });
  if (!data.ok || !Array.isArray(data.items)) {
    const e = new Error("upstream");
    e.code = "upstream_error";
    throw e;
  }
  return { ok: true, items: data.items, settings: cleanSettings(data.settings) };
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "86400");
      res.end();
      return;
    }
    if (req.method === "GET") {
      const parsed = new URL(req.url || "/", "http://localhost");
      const action = parsed.searchParams.get("action");
      if (action === "roblox") {
        send(res, 200, await lookupRoblox(parsed.searchParams.get("id") || parsed.searchParams.get("url") || ""));
        return;
      }
      if (action === "shop") {
        send(res, 200, await shopMeta());
        return;
      }
      const out = await listItems();
      send(res, 200, out);
      return;
    }
    if (req.method !== "POST") {
      send(res, 405, { ok: false, code: "method_not_allowed", error: "Phương thức không hợp lệ." });
      return;
    }

    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      send(res, 400, { ok: false, code: "bad_request", error: "Dữ liệu gửi không hợp lệ." });
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      send(res, 400, { ok: false, code: "bad_request", error: "Dữ liệu gửi không hợp lệ." });
      return;
    }

    const action = String(body.action || "");
    if (action === "auth") {
      if (passOk(body.password)) {
        send(res, 200, { ok: true });
      } else {
        send(res, 401, { ok: false, code: "bad_password", error: "Sai mật khẩu." });
      }
      return;
    }

    if (action !== "list" && action !== "add" && action !== "update" && action !== "delete" && action !== "settings" && action !== "archive") {
      send(res, 400, { ok: false, code: "bad_request", error: "Hành động không hợp lệ." });
      return;
    }

    if (!passOk(body.password)) {
      send(res, 401, { ok: false, code: "bad_password", error: "Sai mật khẩu." });
      return;
    }

    if (action === "list") {
      const out = await listItems();
      send(res, 200, out);
      return;
    }

    if (action === "update" && !String(body.id || "").trim()) {
      send(res, 400, { ok: false, code: "bad_request", error: "Thiếu mã mốc cần sửa." });
      return;
    }
    if (action === "delete" && !String(body.id || "").trim()) {
      send(res, 400, { ok: false, code: "bad_request", error: "Thiếu mã mốc cần xoá." });
      return;
    }
    if (action === "settings") {
      const tz = String(body.timezone == null ? "" : body.timezone).trim();
      if (tz && !validTz(tz)) {
        send(res, 400, { ok: false, code: "bad_request", error: "Múi giờ không hợp lệ." });
        return;
      }
      body.timezone = tz;
    }
    if (action === "archive") {
      const rawIds = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
      const ids = [];
      for (const rawId of rawIds) {
        const id = String(rawId == null ? "" : rawId).trim().slice(0, 64);
        if (id && !ids.includes(id)) ids.push(id);
        if (ids.length >= 300) break;
      }
      if (!ids.length) {
        send(res, 400, { ok: false, code: "bad_request", error: "Thiếu mã mốc cần lưu trữ." });
        return;
      }
      body.ids = ids;
      body.archived = body.archived ? 1 : 0;
    }

    const out = await mutate(body);
    send(res, 200, out);
  } catch (err) {
    if (err && err.code === "upstream_error") {
      send(res, 502, { ok: false, code: "upstream_error", error: "Máy chủ dữ liệu không phản hồi. Thử lại sau." });
    } else {
      send(res, 500, { ok: false, code: "server_error", error: "Lỗi máy chủ." });
    }
  }
};
