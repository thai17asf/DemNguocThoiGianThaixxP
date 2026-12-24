/**
 * Đếm ngược thời gian — Google Apps Script backend
 * Dán toàn bộ file này vào Apps Script của Google Sheet rồi Triển khai dạng Ứng dụng web (Web app).
 * Hướng dẫn từng bước nằm trong admin.html → mục "Hướng dẫn cài đặt".
 */

var SHEET_NAME = "Timers";
var SETTINGS_SHEET = "Settings";
var ADMIN_KEY = "doimatkhau";   // đổi mật khẩu ở đây, rồi dùng y hệt trong admin.html / config.js
var MAX_ITEMS = 300;
var MAX_NAME_LEN = 80;
var MAX_TZ_LEN = 64;

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || "list";
    if (action !== "list") return json_({ ok: false, error: "Hành động không hợp lệ." });
    var sh = getSheet_();
    return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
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
    if (action !== "add" && action !== "update" && action !== "delete" && action !== "settings") {
      return json_({ ok: false, error: "Hành động không hợp lệ." });
    }
    if (ADMIN_KEY && String(body.key || "") !== ADMIN_KEY) {
      return json_({ ok: false, error: "Sai mật khẩu quản trị." });
    }

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) {
      return json_({ ok: false, error: "Sheet đang bận, thử lại sau vài giây." });
    }
    try {
      var sh = getSheet_();

      if (action === "settings") {
        var tz = sanitizeTz_(body.timezone);
        if (tz === null) return json_({ ok: false, error: "Múi giờ không hợp lệ." });
        writeSetting_("timezone", tz);
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "add") {
        var current = readItems_(sh);
        if (current.length >= MAX_ITEMS) {
          return json_({ ok: false, error: "Đã đạt giới hạn " + MAX_ITEMS + " mốc." });
        }
        var fresh = sanitizeItem_(body.item, true);
        if (!fresh || !fresh.id) return json_({ ok: false, error: "Mốc không hợp lệ: cần ngày giờ kết thúc." });
        sh.appendRow([fresh.id, fresh.name, fresh.start, fresh.end, fresh.created]);
        return json_({ ok: true, items: readItems_(sh), settings: readSettings_() });
      }

      if (action === "update") {
        var editId = String(body.id || "").trim();
        var row = findRow_(sh, editId);
        if (row < 0) return json_({ ok: false, error: "Không tìm thấy mốc cần sửa." });
        var updated = sanitizeItem_(body.item, false);
        if (!updated) return json_({ ok: false, error: "Mốc không hợp lệ: cần ngày giờ kết thúc." });
        updated.id = editId;
        sh.getRange(row, 1, 1, 5).setValues([[updated.id, updated.name, updated.start, updated.end, updated.created]]);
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
    sh.getRange(1, 1, 1, 5).setValues([["id", "name", "start", "end", "created"]]);
    sh.getRange(1, 1, 1, 5).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

function readItems_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, 5).getValues();
  var out = [];
  var seen = {};
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var id = String(r[0] == null ? "" : r[0]).trim();
    var end = toMs_(r[3]);
    if (!id || !isFinite(end)) continue;
    if (seen[id]) { id = Utilities.getUuid(); }
    seen[id] = true;
    var start = toMs_(r[2]);
    if (!isFinite(start) || start > end) start = end;
    var created = toMs_(r[4]);
    if (!isFinite(created)) created = end;
    var name = String(r[1] == null ? "" : r[1]).trim().slice(0, MAX_NAME_LEN) || "Bộ đếm";
    out.push({ id: id, name: name, start: start, end: end, created: created });
  }
  out.sort(function (a, b) { return a.end - b.end || a.created - b.created; });
  return out;
}

function sanitizeItem_(raw, makeId) {
  if (!raw || typeof raw !== "object") return null;
  var end = toMs_(raw.end);
  if (!isFinite(end)) return null;
  var start = toMs_(raw.start);
  if (!isFinite(start) || start > end) start = end;
  var created = toMs_(raw.created);
  if (!isFinite(created)) created = Date.now();
  var name = String(raw.name == null ? "" : raw.name).trim().slice(0, MAX_NAME_LEN) || "Bộ đếm";
  var id = String(raw.id == null ? "" : raw.id).trim().slice(0, 64);
  if (!id && makeId) id = Utilities.getUuid();
  return { id: id, name: name, start: start, end: end, created: created };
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

function readSettings_() {
  var out = { timezone: "" };
  var sh = getSettingsSheet_();
  var last = sh.getLastRow();
  if (last < 2) return out;
  var values = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < values.length; i++) {
    var key = String(values[i][0] == null ? "" : values[i][0]).trim();
    if (key === "timezone" && out.timezone === "") {
      var tz = sanitizeTz_(values[i][1]);
      if (tz) out.timezone = tz;
    }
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
