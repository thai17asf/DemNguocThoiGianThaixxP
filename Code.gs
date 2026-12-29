/**
 * Đếm ngược thời gian — Google Apps Script backend
 * Dán toàn bộ file này vào Apps Script của Google Sheet rồi Triển khai dạng Ứng dụng web (Web app).
 * Hướng dẫn từng bước nằm trong admin.html → mục "Hướng dẫn cài đặt".
 *
 * Cột trong sheet "Timers":
 *   A id | B name | C start | D end | E created | F assetId | G link | H image | I price | J priceNote | K archived | L noTime
 * Sheet cũ 5 cột vẫn đọc được — thiếu cột nào thì tự thêm tiêu đề cột đó.
 */

var SHEET_NAME = "Timers";
var SETTINGS_SHEET = "Settings";
var ADMIN_KEY = "doimatkhau";   // đổi mật khẩu ở đây, rồi dùng y hệt trong admin.html / config.js
var SHEET_HEADERS = ["id", "name", "start", "end", "created", "assetId", "link", "image", "price", "priceNote", "archived", "noTime"];
var MAX_ITEMS = 300;
var MAX_NAME_LEN = 80;
var MAX_TZ_LEN = 64;
var MAX_LINK_LEN = 400;
var MAX_IMAGE_LEN = 500;
var MAX_COVER_DATA_LEN = 48000;
var MAX_PRICE_NOTE_LEN = 120;
var SHOP_USER_ID = "663080719";
var SHOP_GROUP_ID = "755606868";

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || "list";
    if (action === "list") {
      var sh = getSheet_();
      return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
    }
    if (action === "roblox") {
      return json_(lookupRoblox_(e.parameter.id || e.parameter.url || ""));
    }
    if (action === "shop") {
      return json_(shopMeta_());
    }
    return json_({ ok: false, error: "Hành động không hợp lệ." });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function doPost(e) {
  try {
    var body = null;
    if (e && e.postData && e.postData.contents) {
      try { body = JSON.parse(e.postData.contents); } catch (parseErr) { body = null; }
    }
    if (!body || typeof body !== "object") {
      return json_({ ok: false, error: "Dữ liệu gửi không hợp lệ." });
    }

    var action = String(body.action || "");
    if (action === "list") {
      return json_({ ok: true, items: readItems_(getSheet_()), settings: readSettings_() });
    }
    if (action !== "add" && action !== "update" && action !== "delete" && action !== "settings" && action !== "archive" && action !== "covers" && action !== "view") {
      return json_({ ok: false, error: "Hành động không hợp lệ." });
    }
    if (action !== "view" && ADMIN_KEY && String(body.key || "") !== ADMIN_KEY) {
      return json_({ ok: false, error: "Sai mật khẩu quản trị." });
    }

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) {
      return json_({ ok: false, error: "Sheet đang bận, thử lại sau vài giây." });
    }
    try {
      var sh = getSheet_();

      if (action === "view") {
        var viewDay = String(body.day == null ? "" : body.day).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(viewDay)) {
          return json_({ ok: false, error: "Ngày không hợp lệ." });
        }
        var viewsNow = readViews_();
        var nextCount = Math.min((viewsNow[viewDay] || 0) + 1, 999999999);
        writeSetting_("views:" + viewDay, nextCount);
        viewsNow[viewDay] = nextCount;
        return json_({ ok: true, views: viewsNow });
      }

      if (action === "settings") {
        var tz = sanitizeTz_(body.timezone);
        if (tz === null) return json_({ ok: false, error: "Múi giờ không hợp lệ." });
        writeSetting_("timezone", tz);
        var showViews = body.showViews !== false && body.showViews !== 0 && body.showViews !== "0" && body.showViews !== "false";
        writeSetting_("showViews", showViews ? "1" : "0");
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "covers") {
        var covers = sanitizeCovers_(body.covers);
        var shSet = getSettingsSheet_();
        var setLast = shSet.getLastRow();
        if (setLast >= 2) {
          var prevKeys = shSet.getRange(2, 1, setLast - 1, 1).getValues();
          for (var pk = 0; pk < prevKeys.length; pk++) {
            var keyName = String(prevKeys[pk][0] == null ? "" : prevKeys[pk][0]).trim();
            if (keyName.indexOf("cover:") === 0) {
              var dk = keyName.slice(6);
              if (!covers[dk]) writeSetting_(keyName, "");
            }
          }
        }
        writeSetting_("covers", "");
        var ckeys = Object.keys(covers);
        for (var ci = 0; ci < ckeys.length; ci++) {
          writeSetting_("cover:" + ckeys[ci], covers[ckeys[ci]]);
        }
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "archive") {
        var ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
        var wantArchived = cleanArchived_(body.archived);
        var lastRow = sh.getLastRow();
        if (lastRow >= 2 && ids.length) {
          var idSet = {};
          var idCount = 0;
          for (var k = 0; k < ids.length && idCount < MAX_ITEMS; k++) {
            var sid = String(ids[k] == null ? "" : ids[k]).trim();
            if (!sid || idSet[sid]) continue;
            idSet[sid] = true;
            idCount++;
          }
          if (idCount > 0) {
            var archivedCol = SHEET_HEADERS.indexOf("archived") + 1;
            var idColumn = sh.getRange(2, 1, lastRow - 1, 1).getValues();
            var archivedValues = sh.getRange(2, archivedCol, lastRow - 1, 1).getValues();
            var changed = false;
            for (var m = 0; m < idColumn.length; m++) {
              var rid = String(idColumn[m][0] == null ? "" : idColumn[m][0]).trim();
              if (idSet[rid]) {
                archivedValues[m][0] = wantArchived;
                changed = true;
              }
            }
            if (changed) sh.getRange(2, archivedCol, lastRow - 1, 1).setValues(archivedValues);
          }
        }
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "add") {
        var current = readItems_(sh);
        if (current.length >= MAX_ITEMS) {
          return json_({ ok: false, error: "Đã đạt giới hạn " + MAX_ITEMS + " mốc." });
        }
        var fresh = sanitizeItem_(body.item, true);
        if (!fresh || !fresh.id) return json_({ ok: false, error: "Mốc không hợp lệ: cần ngày giờ kết thúc." });
        sh.appendRow(itemRow_(fresh));
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "update") {
        var editId = String(body.id || "").trim();
        var row = findRow_(sh, editId);
        if (row < 0) return json_({ ok: false, error: "Không tìm thấy mốc cần sửa." });
        var updated = sanitizeItem_(body.item, false);
        if (!updated) return json_({ ok: false, error: "Mốc không hợp lệ: cần ngày giờ kết thúc." });
        updated.id = editId;
        if (body.item.archived == null) {
          var existingItems = readItems_(sh);
          for (var u = 0; u < existingItems.length; u++) {
            if (existingItems[u].id === editId) {
              updated.archived = existingItems[u].archived;
              break;
            }
          }
        }
        sh.getRange(row, 1, 1, SHEET_HEADERS.length).setValues([itemRow_(updated)]);
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "delete") {
        var delId = String(body.id || "").trim();
        var delRow = findRow_(sh, delId);
        if (delRow < 0) return json_({ ok: false, error: "Không tìm thấy mốc cần xoá." });
        sh.deleteRow(delRow);
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }
    } finally {
      lock.releaseLock();
    }
    return json_({ ok: false, error: "Hành động không hợp lệ." });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function getSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) sh = ss.insertSheet(SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, SHEET_HEADERS.length).setValues([SHEET_HEADERS]);
    sh.getRange(1, 1, 1, SHEET_HEADERS.length).setFontWeight("bold");
    sh.setFrozenRows(1);
  } else {
    ensureHeaders_(sh);
  }
  ensurePriceNoteText_(sh);
  return sh;
}

function ensurePriceNoteText_(sh) {
  var noteCol = SHEET_HEADERS.indexOf("priceNote") + 1;
  if (noteCol < 1) return;
  var col = sh.getRange(1, noteCol, Math.max(sh.getMaxRows(), 1), 1);
  if (col.getNumberFormat() !== "@") col.setNumberFormat("@");
}

function ensureHeaders_(sh) {
  var have = sh.getRange(1, 1, 1, SHEET_HEADERS.length).getValues()[0];
  var changed = false;
  for (var i = 0; i < SHEET_HEADERS.length; i++) {
    if (String(have[i] == null ? "" : have[i]).trim() !== SHEET_HEADERS[i]) {
      have[i] = SHEET_HEADERS[i];
      changed = true;
    }
  }
  if (!changed) return;
  sh.getRange(1, 1, 1, SHEET_HEADERS.length).setValues([have]);
  sh.getRange(1, 1, 1, SHEET_HEADERS.length).setFontWeight("bold");
}

function itemRow_(item) {
  return [
    item.id, item.name, item.start, item.end, item.created,
    item.assetId || "", item.link || "", item.image || "",
    item.price == null ? "" : item.price,
    item.priceNote || "",
    item.archived ? 1 : 0,
    item.noTime ? 1 : 0
  ];
}

function readItems_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, SHEET_HEADERS.length).getValues();
  var out = [];
  var seen = {};
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var id = String(r[0] == null ? "" : r[0]).trim();
    var noTime = cleanArchived_(r[11]);
    var end = noTime ? 0 : toMs_(r[3]);
    if (!id || (!noTime && !isFinite(end))) continue;
    if (seen[id]) { id = Utilities.getUuid(); }
    seen[id] = true;
    var start = noTime ? 0 : toMs_(r[2]);
    if (!noTime && (!isFinite(start) || start > end)) start = end;
    var created = toMs_(r[4]);
    if (!isFinite(created)) created = noTime ? Date.now() : end;
    var name = String(r[1] == null ? "" : r[1]).trim().slice(0, MAX_NAME_LEN) || "Bộ đếm";
    var extra = cleanExtras_({ assetId: r[5], link: r[6], image: r[7], price: r[8], priceNote: r[9], archived: r[10], noTime: r[11] });
    out.push({
      id: id, name: name, start: start, end: end, created: created,
      assetId: extra.assetId, link: extra.link, image: extra.image, price: extra.price,
      priceNote: extra.priceNote, archived: extra.archived, noTime: extra.noTime
    });
  }
  out.sort(function (a, b) { return a.end - b.end || a.created - b.created; });
  return out;
}

function cleanAssetId_(v) {
  var s = String(v == null ? "" : v).trim();
  return /^\d{1,20}$/.test(s) ? s : "";
}

function cleanLink_(v) {
  var s = String(v == null ? "" : v).trim().slice(0, MAX_LINK_LEN);
  if (!s) return "";
  if (!/^https:\/\/(www\.)?roblox\.com\/[^\s"'<>]*$/i.test(s)) return "";
  return s;
}

function cleanImage_(v) {
  var s = String(v == null ? "" : v).trim().slice(0, MAX_IMAGE_LEN);
  if (!s) return "";
  if (!/^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\/[^\s"'<>]*$/i.test(s)) return "";
  return s;
}

function cleanPrice_(v) {
  if (v === "" || v == null) return null;
  var n = Number(v);
  if (!isFinite(n) || n < 0 || n > 1e12) return null;
  return Math.round(n);
}

function cleanPriceNote_(v) {
  return String(v == null ? "" : v).replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_PRICE_NOTE_LEN);
}

function cleanArchived_(v) {
  if (v === true || v === 1) return 1;
  var s = String(v == null ? "" : v).trim().toLowerCase();
  return (s === "1" || s === "true") ? 1 : 0;
}

function cleanExtras_(raw) {
  var assetId = cleanAssetId_(raw.assetId);
  var link = cleanLink_(raw.link);
  if (!link && assetId) link = "https://www.roblox.com/catalog/" + assetId;
  return {
    assetId: assetId,
    link: link,
    image: cleanImage_(raw.image),
    price: cleanPrice_(raw.price),
    priceNote: cleanPriceNote_(raw.priceNote),
    archived: cleanArchived_(raw.archived),
    noTime: cleanArchived_(raw.noTime)
  };
}

function sanitizeItem_(raw, makeId) {
  if (!raw || typeof raw !== "object") return null;
  var extra = cleanExtras_(raw);
  var noTime = extra.noTime;
  var end, start;
  if (noTime) {
    end = 0;
    start = 0;
  } else {
    end = toMs_(raw.end);
    if (!isFinite(end)) return null;
    start = toMs_(raw.start);
    if (!isFinite(start) || start > end) start = end;
  }
  var created = toMs_(raw.created);
  if (!isFinite(created)) created = Date.now();
  var name = String(raw.name == null ? "" : raw.name).trim().slice(0, MAX_NAME_LEN) || "Bộ đếm";
  var id = String(raw.id == null ? "" : raw.id).trim().slice(0, 64);
  if (!id && makeId) id = Utilities.getUuid();
  return {
    id: id, name: name, start: start, end: end, created: created,
    assetId: extra.assetId, link: extra.link, image: extra.image, price: extra.price,
    priceNote: extra.priceNote, archived: extra.archived, noTime: extra.noTime
  };
}

function findRow_(sh, id) {
  if (!id) return -1;
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] == null ? "" : ids[i][0]).trim() === id) return i + 2;
  }
  return -1;
}

function fetchJson_(url) {
  try {
    var res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true,
      followRedirects: true,
      validateHttpsCertificates: true
    });
    var code = res.getResponseCode();
    if (code < 200 || code >= 300) return null;
    var text = res.getContentText();
    if (!text) return null;
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}

function assetIdFrom_(raw) {
  var s = String(raw == null ? "" : raw).trim();
  if (/^\d{1,20}$/.test(s)) return s;
  var m = s.match(/(?:catalog\/|[?&](?:id|assetId)=)(\d{1,20})/i);
  return m ? m[1] : "";
}

function slugName_(name) {
  var s = String(name || "").replace(/^\/+/, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return s ? "/" + s.slice(0, 60) : "";
}

function lookupRoblox_(raw) {
  var id = assetIdFrom_(raw);
  if (!id) return { ok: false, error: "Link Roblox không hợp lệ." };

  var detail = fetchJson_("https://economy.roblox.com/v2/assets/" + id + "/details");
  if (!detail || !detail.Name) {
    return { ok: false, error: "Không tìm thấy sản phẩm trên Roblox." };
  }

  var imageUrl = "";
  var thumbs = fetchJson_("https://thumbnails.roblox.com/v1/assets?assetIds=" + id + "&size=420x420&format=Png");
  if (thumbs && thumbs.data && thumbs.data[0] && thumbs.data[0].imageUrl) {
    imageUrl = String(thumbs.data[0].imageUrl);
  }

  var price = null;
  if (typeof detail.PriceInRobux === "number") price = detail.PriceInRobux;
  else if (detail.IsForSale === true) price = 0;

  return {
    ok: true,
    item: {
      assetId: id,
      name: String(detail.Name).slice(0, MAX_NAME_LEN),
      price: price,
      isForSale: detail.IsForSale !== false,
      assetTypeId: detail.AssetTypeId || 0,
      imageUrl: imageUrl,
      link: "https://www.roblox.com/catalog/" + id + slugName_(detail.Name)
    }
  };
}

function shopMeta_() {
  var avatarUrl = "";
  var groupIconUrl = "";
  var av = fetchJson_("https://thumbnails.roblox.com/v1/users/avatar?userIds=" + SHOP_USER_ID + "&size=420x420&format=Png&isCircular=true");
  if (av && av.data && av.data[0] && av.data[0].imageUrl) avatarUrl = String(av.data[0].imageUrl);
  var gi = fetchJson_("https://thumbnails.roblox.com/v1/groups/icons?groupIds=" + SHOP_GROUP_ID + "&size=150x150&format=Png");
  if (gi && gi.data && gi.data[0] && gi.data[0].imageUrl) groupIconUrl = String(gi.data[0].imageUrl);
  return { ok: true, avatarUrl: avatarUrl, groupIconUrl: groupIconUrl };
}

function toMs_(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return isFinite(v) ? v : NaN;
  if (typeof v === "string") {
    var s = v.trim();
    if (!s) return NaN;
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
    var parsed = Date.parse(s);
    return isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

function getSettingsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SETTINGS_SHEET);
  if (!sh) sh = ss.insertSheet(SETTINGS_SHEET);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, 2).setValues([["key", "value"]]);
    sh.getRange(1, 1, 1, 2).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

function readViews_() {
  var out = {};
  var sh = getSettingsSheet_();
  var last = sh.getLastRow();
  if (last < 2) return out;
  var values = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < values.length; i++) {
    var key = String(values[i][0] == null ? "" : values[i][0]).trim();
    if (key.indexOf("views:") !== 0) continue;
    var day = key.slice(6);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    var n = Number(values[i][1]);
    if (!isFinite(n) || n < 0) continue;
    out[day] = Math.floor(n);
  }
  return out;
}

function readSettings_() {
  var out = { timezone: "", covers: {}, views: readViews_(), showViews: true };
  var sh = getSettingsSheet_();
  var last = sh.getLastRow();
  if (last < 2) return out;
  var values = sh.getRange(2, 1, last - 1, 2).getValues();
  var legacy = {};
  for (var i = 0; i < values.length; i++) {
    var key = String(values[i][0] == null ? "" : values[i][0]).trim();
    if (key === "timezone" && out.timezone === "") {
      var tz = sanitizeTz_(values[i][1]);
      if (tz) out.timezone = tz;
    }
    if (key === "showViews") {
      var sv = String(values[i][1] == null ? "" : values[i][1]).trim().toLowerCase();
      out.showViews = !(sv === "0" || sv === "false" || sv === "off" || sv === "no");
    }
    if (key === "covers") {
      var rawJson = String(values[i][1] == null ? "" : values[i][1]).trim();
      if (rawJson) {
        try {
          var parsed = sanitizeCovers_(JSON.parse(rawJson));
          var pkeys = Object.keys(parsed);
          for (var p = 0; p < pkeys.length; p++) legacy[pkeys[p]] = parsed[pkeys[p]];
        } catch (err) { /* ignore legacy cell */ }
      }
    }
    if (key.indexOf("cover:") === 0) {
      var dk = key.slice(6);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dk)) {
        var url = cleanCoverImage_(values[i][1]);
        if (url) out.covers[dk] = url;
      }
    }
  }
  var lkeys = Object.keys(legacy);
  for (var l = 0; l < lkeys.length; l++) {
    if (!out.covers[lkeys[l]]) out.covers[lkeys[l]] = legacy[lkeys[l]];
  }
  return out;
}

function cleanCoverImage_(v) {
  var s = String(v == null ? "" : v).trim();
  if (!s) return "";
  if (s.length <= MAX_IMAGE_LEN && /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\/[^\s"'<>]*$/i.test(s)) return s;
  if (s.length <= MAX_COVER_DATA_LEN && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
  return "";
}

function sanitizeCovers_(raw) {
  var out = {};
  if (!raw || typeof raw !== "object") return out;
  var keys = Object.keys(raw);
  for (var i = 0; i < keys.length && i < 400; i++) {
    var k = String(keys[i] == null ? "" : keys[i]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    var url = cleanCoverImage_(raw[keys[i]]);
    if (url) out[k] = url;
  }
  return out;
}

function writeSetting_(key, value) {
  var sh = getSettingsSheet_();
  var last = sh.getLastRow();
  var values = last >= 2 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0] == null ? "" : values[i][0]).trim() === key) {
      sh.getRange(i + 2, 2).setValue(value);
      return;
    }
  }
  sh.appendRow([key, value]);
}

function sanitizeTz_(v) {
  var tz = String(v == null ? "" : v).trim().slice(0, MAX_TZ_LEN);
  if (!tz) return "";
  if (!/^[A-Za-z0-9_+\-\/]+$/.test(tz)) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
  } catch (err) {
    return null;
  }
  return tz;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
