// =========================================================================
// HTNV ONLINE - GOOGLE APPS SCRIPT BACKEND (v2.0 - ĐA PGD / MULTI-TENANT)
// Phục vụ tra cứu Khách hàng, Món vay, Tổng hợp Dư nợ, Nợ quá hạn & Kế hoạch
// trên Điện thoại thông minh & Laptop (Nhúng Google Sites vượt CORS bằng JSONP)
//
// CƠ CHẾ ĐA PGD AN TOÀN:
//   1. Mỗi PGD lưu 1 file nén riêng trên Google Drive: htnv_snapshot_<MaPGD>.gz.b64
//      -> PGD nào đẩy dữ liệu lên chỉ cập nhật đúng file của PGD đó, KHÔNG BAO GIỜ ghi đè PGD khác!
//   2. Mỗi tài khoản cán bộ gắn 1 Mã PGD (unitCode):
//      - Cán bộ PGD (VD: unitCode = "006310"): chỉ tải & xem được duy nhất dữ liệu PGD 006310.
//      - Quản trị tổng (role = "admin", unitCode = "*"): xem/chuyển được mọi PGD & cấp tài khoản cho từng PGD.
// =========================================================================
var HTNV_ONLINE_SYNC_TOKEN = "HTNV_ONLINE_2026";
var HTNV_ALLOWED_MASTER_PC = "TOANANH";
var HTNV_DRIVE_FOLDER_NAME = "HTNV_Online_Private_Data";
var HTNV_LEGACY_FILE_NAME = "htnv_online_snapshot.gz.b64";
var HTNV_DEFAULT_UNIT_CODE = "006310";
var HTNV_CHUNK_SIZE = 220000; // ~220KB / gói JSONP
var HTNV_DEFAULT_SUPPORT_CONTACT = "Toàn Anh - 0944064422";

function getSupportContact() {
  try {
    var saved = String(PropertiesService.getScriptProperties().getProperty("HTNV_LOCK_SUPPORT_CONTACT") || "").trim();
    return saved || HTNV_DEFAULT_SUPPORT_CONTACT;
  } catch (e) {
    return HTNV_DEFAULT_SUPPORT_CONTACT;
  }
}

function saveSupportContact(contactStr) {
  var clean = String(contactStr || "").trim();
  if (!clean) clean = HTNV_DEFAULT_SUPPORT_CONTACT;
  try {
    PropertiesService.getScriptProperties().setProperty("HTNV_LOCK_SUPPORT_CONTACT", clean);
  } catch (e) {}
  return clean;
}

function buildAccountLockNoticeText(acc, contactStr) {
  var contact = String(contactStr || "").trim() || getSupportContact();
  var uname = acc && acc.username ? String(acc.username).trim() : "";
  var fname = acc && acc.fullname ? String(acc.fullname).trim() : "";
  var who = uname ? (" (@" + uname + (fname && fname !== uname ? (" - " + fname) : "") + ")") : "";
  return "Tài khoản đăng nhập app HTNV Online" + who + " đã tạm khóa. Liên hệ " + contact + " để được trợ giúp.";
}

function sendAccountLockNotification(acc, contactStr) {
  var contact = String(contactStr || "").trim() ? saveSupportContact(contactStr) : getSupportContact();
  var email = String((acc && acc.email) || "").trim().toLowerCase();
  var phone = String((acc && acc.phone) || "").trim();
  var uname = String((acc && acc.username) || "").trim();
  var fname = String((acc && acc.fullname) || uname).trim();
  var uCode = String((acc && acc.unitCode) || "").trim();
  var nowStr = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");
  var messageText = buildAccountLockNoticeText(acc, contact);

  var emailSent = false;
  var emailError = "";
  if (email) {
    try {
      MailApp.sendEmail({
        to: email,
        subject: "[HTNV Online] Thông báo tạm khóa tài khoản @" + uname,
        body: "Xin chào " + fname + ",\n\n" +
              messageText + "\n\n" +
              "- Tên đăng nhập: @" + uname + "\n" +
              "- Đơn vị (PGD): " + (uCode || "Không xác định") + "\n" +
              "- Thời điểm tạm khóa: " + nowStr + "\n\n" +
              "Trân trọng,\nHTNV Online — NHCSXH Chi nhánh tỉnh Điện Biên."
      });
      emailSent = true;
    } catch (eMail) {
      emailError = String(eMail);
    }
  }

  var smsSent = false;
  var smsError = "";
  if (phone) {
    try {
      var smsWebhook = String(PropertiesService.getScriptProperties().getProperty("HTNV_SMS_WEBHOOK_URL") || "").trim();
      if (smsWebhook) {
        var resp = UrlFetchApp.fetch(smsWebhook, {
          method: "post",
          contentType: "application/json",
          muteHttpExceptions: true,
          payload: JSON.stringify({
            event: "account_locked",
            username: uname,
            fullname: fname,
            unitCode: uCode,
            phone: phone,
            contact: contact,
            message: messageText,
            notifiedAt: nowStr
          })
        });
        var code = resp.getResponseCode();
        if (code >= 200 && code < 300) {
          smsSent = true;
        } else {
          smsError = "HTTP " + code;
        }
      }
    } catch (eSms) {
      smsError = String(eSms);
    }
  }

  return {
    triggered: true,
    username: uname,
    fullname: fname,
    unitCode: uCode,
    email: email,
    emailSent: emailSent,
    emailError: emailError,
    phone: phone,
    smsSent: smsSent,
    smsError: smsError,
    contact: contact,
    messageText: messageText,
    notifiedAt: nowStr
  };
}

function outputJsonOrJsonp(obj, callbackName) {
  var jsonText = JSON.stringify(obj);
  if (callbackName && /^[a-zA-Z0-9_$.]+$/.test(callbackName)) {
    return ContentService.createTextOutput(callbackName + "(" + jsonText + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(jsonText)
    .setMimeType(ContentService.MimeType.JSON);
}

function sanitizeUnitCode(code) {
  var s = String(code || "").trim();
  if (s === "*") return "*";
  return s.replace(/[^a-zA-Z0-9_-]/g, "");
}

function hashPasswordSimple(username, password) {
  var raw = String(username || "").trim().toLowerCase() + "::HTNV_VBSP::" + String(password || "");
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw, Utilities.Charset.UTF_8);
  var hex = [];
  for (var i = 0; i < digest.length; i++) {
    var b = (digest[i] < 0 ? digest[i] + 256 : digest[i]).toString(16);
    hex.push(b.length === 1 ? "0" + b : b);
  }
  return hex.join("");
}

function normalizePosition(pos, username, role) {
  var p = String(pos || "").trim().toLowerCase();
  if (p === "lanh_dao" || p === "truong_td" || p === "truong_kt" || p === "ke_toan" || p === "tin_dung" || p === "thu_quy" || p === "chua_phan_quyen") return p;
  if (p === "truong_bp") return "truong_td";
  if (p === "can_bo") return "tin_dung";
  if (String(username || "").trim().toLowerCase() === "admin" || role === "admin") return "lanh_dao";
  return "tin_dung";
}

function normalizeCanLookup(acc) {
  if (!acc) return false;
  var uname = String(acc.username || "").trim().toLowerCase();
  if (uname === "admin" || acc.role === "admin") return true;
  return acc.canLookup === true;
}

var HTNV_NO_PERMISSION_MSG = "Tài khoản của bạn chưa được phân quyền nên chưa sử dụng được tính năng này!";

function normVnServer(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stripAreaPfxServer(str) {
  return normVnServer(str).replace(/^(xa|phuong|thi tran|tt\.?)\s+/i, "").trim();
}

function isFullPgdAssignedAreaServer(rawArea) {
  var norm = normVnServer(rawArea);
  if (!norm || norm === "chua_phan_quyen" || norm === "none") return false;
  return norm.indexOf("toan quyen") >= 0 || norm === "toan pgd" || norm === "tat ca" || norm === "*";
}

function hasAssignedOfficerPermissionServer(session) {
  if (!session) return false;
  if (isRootAdminSession(session)) return true;
  var pos = normalizePosition(session.position, session.username, session.role);
  if (pos === "chua_phan_quyen" || !pos) return false;
  if (pos === "lanh_dao" || pos === "truong_td" || pos === "truong_kt" || pos === "thu_quy") return true;
  var rawArea = String(session.assignedArea || "").trim();
  if (!rawArea) return false;
  var normArea = normVnServer(rawArea);
  if (!normArea || normArea === "chua_phan_quyen" || normArea === "none") return false;
  return true;
}

function canEditReport4336Server(session) {
  if (!hasAssignedOfficerPermissionServer(session)) return false;
  if (isRootAdminSession(session)) return true;
  var pos = normalizePosition(session.position, session.username, session.role);
  if (pos === "thu_quy") return false;
  return true;
}

function canEdit01TgtvServer(session, reqXa, reqDgd) {
  if (!session) return { ok: false, message: HTNV_NO_PERMISSION_MSG };
  if (isRootAdminSession(session)) return { ok: true, fullArea: true };
  if (!canEditReport4336Server(session)) {
    return { ok: false, message: HTNV_NO_PERMISSION_MSG };
  }
  var pos = normalizePosition(session.position, session.username, session.role);
  if (pos === "truong_kt") return { ok: true, fullArea: true };
  if (pos !== "ke_toan") {
    return { ok: false, message: HTNV_NO_PERMISSION_MSG + " (Chỉ Trưởng BP Kế toán hoặc Cán bộ kế toán được phân quyền mới được tích nhận / ghi chú Mẫu 01/TGTV)." };
  }
  if ((reqXa || reqDgd) && !isAreaAllowedForSessionServer(session, reqXa, reqDgd)) {
    return { ok: false, message: HTNV_NO_PERMISSION_MSG + " (Ngoài xã / điểm GD được phân quyền cho Cán bộ kế toán)." };
  }
  return { ok: true, fullArea: false };
}

function parseTaskAttachmentsMeta(rawJson) {
  if (rawJson === undefined || rawJson === null || rawJson === "") return null;
  try {
    var arr = (typeof rawJson === "string") ? JSON.parse(rawJson) : rawJson;
    if (!Array.isArray(arr)) return [];
    var out = [];
    for (var i = 0; i < arr.length && out.length < 10; i++) {
      var f = arr[i];
      if (!f || typeof f !== "object") continue;
      var fid = String(f.fileId || "").trim().substring(0, 140);
      var fname = String(f.name || "").trim().substring(0, 200);
      if (!fname) continue;
      out.push({
        fileId: fid,
        name: fname,
        size: Number(f.size) || 0,
        mimeType: String(f.mimeType || "application/octet-stream").trim().substring(0, 120),
        uploadedAt: String(f.uploadedAt || "").trim().substring(0, 40)
      });
    }
    return out;
  } catch (eAtt) {
    return null;
  }
}

function resolveTaskUploadMimeType(fileName, rawMime) {
  var low = String(fileName || "").trim().toLowerCase();
  if (/\.pdf$/.test(low)) return "application/pdf";
  if (/\.docx$/.test(low)) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (/\.doc$/.test(low)) return "application/msword";
  if (/\.xlsx$/.test(low)) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (/\.xls$/.test(low)) return "application/vnd.ms-excel";
  if (/\.csv$/.test(low)) return "text/csv";
  if (/\.png$/.test(low)) return "image/png";
  if (/\.(jpg|jpeg)$/.test(low)) return "image/jpeg";
  return String(rawMime || "application/octet-stream").trim();
}

function isAreaAllowedForSessionServer(session, reqXa, reqDgd) {
  if (!hasAssignedOfficerPermissionServer(session)) return false;
  if (isRootAdminSession(session)) return true;
  var pos = normalizePosition(session.position, session.username, session.role);
  if (pos === "lanh_dao" || pos === "truong_td" || pos === "truong_kt") return true;
  var myArea = String(session.assignedArea || "").trim();
  if (isFullPgdAssignedAreaServer(myArea)) return true;
  var xaClean = stripAreaPfxServer(reqXa || "");
  var dgdClean = stripAreaPfxServer(reqDgd || "");
  if (!xaClean && !dgdClean) return true;
  var tokens = myArea.split(/[,;|]/).map(stripAreaPfxServer).filter(function(x) { return !!x; });
  if (tokens.length === 0) return false;
  var hay = (xaClean + " " + dgdClean).trim();
  return tokens.some(function(t) {
    return (hay && hay.indexOf(t) >= 0) || (xaClean && t.indexOf(xaClean) >= 0) || (dgdClean && t.indexOf(dgdClean) >= 0);
  });
}

function getAccountsList() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty("HTNV_ACCOUNTS_JSON");
  if (raw) {
    try {
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Tự chuẩn hoá unitCode, position & canLookup cho các tài khoản cũ
        for (var i = 0; i < parsed.length; i++) {
          if (!parsed[i].unitCode) {
            parsed[i].unitCode = (parsed[i].role === "admin") ? "*" : HTNV_DEFAULT_UNIT_CODE;
          }
          parsed[i].position = normalizePosition(parsed[i].position, parsed[i].username, parsed[i].role);
          parsed[i].canLookup = normalizeCanLookup(parsed[i]);
        }
        return parsed;
      }
    } catch (e) {}
  }
  var defaults = [
    {
      username: "admin",
      fullname: "Quản trị viên toàn chi nhánh",
      role: "admin",
      position: "lanh_dao",
      unitCode: "*",
      canLookup: true,
      active: true,
      passHash: hashPasswordSimple("admin", "vbsp2026")
    }
  ];
  props.setProperty("HTNV_ACCOUNTS_JSON", JSON.stringify(defaults));
  return defaults;
}

function saveAccountsList(list) {
  PropertiesService.getScriptProperties().setProperty("HTNV_ACCOUNTS_JSON", JSON.stringify(list));
}

var HTNV_MULTI_LOGIN_MESSAGE = "Hiện tại đang có nhiều người đang nhập trên một tài khoản hãy kiểm tra";

function createSessionForUser(acc, deviceLabel) {
  var props = PropertiesService.getScriptProperties();
  var token = Utilities.getUuid().replace(/-/g, "") + "_" + Date.now().toString(36);
  var uname = String(acc.username || "").trim().toLowerCase();
  var isRootAdmin = uname === "admin";
  var uCode = sanitizeUnitCode(acc.unitCode || (isRootAdmin ? "*" : HTNV_DEFAULT_UNIT_CODE));
  if (!uCode) uCode = HTNV_DEFAULT_UNIT_CODE;
  var pos = normalizePosition(acc.position, acc.username, isRootAdmin ? "admin" : "user");
  var area = String(acc.assignedArea || "").trim();
  var devLabel = String(deviceLabel || "").trim() || "Thiết bị khác";
  var nowMs = Date.now();
  var nowStr = Utilities.formatDate(new Date(nowMs), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm:ss");
  var activeKey = "ACTIVE_SESS_" + uname;
  var prevTokenToMark = "";

  // Chỉ cho phép 1 phiên đăng nhập duy nhất / tài khoản: nếu đã có máy trước đang đăng nhập thì đánh dấu bị đẩy ra
  try {
    var prevActiveRaw = props.getProperty(activeKey);
    if (prevActiveRaw) {
      var prevActive = JSON.parse(prevActiveRaw);
      if (prevActive && prevActive.prevKickedToken && prevActive.prevKickedToken !== prevActive.token && prevActive.prevKickedToken !== token) {
        try { props.deleteProperty("SESS_" + prevActive.prevKickedToken); } catch (eDelOld) {}
      }
      if (prevActive && prevActive.token && prevActive.token !== token) {
        prevTokenToMark = String(prevActive.token).trim();
        props.setProperty("SESS_" + prevTokenToMark, JSON.stringify({
          username: acc.username,
          kicked: true,
          kickedReason: "multi_login",
          kickedByDevice: devLabel,
          kickedAt: nowMs,
          kickedAtStr: nowStr,
          expiresAt: nowMs + 7 * 24 * 60 * 60 * 1000
        }));
      }
    }
  } catch (ePrev) {}

  var sessionObj = {
    username: acc.username,
    fullname: acc.fullname,
    role: isRootAdmin ? "admin" : "user",
    position: pos,
    assignedArea: area,
    unitCode: uCode,
    canLookup: normalizeCanLookup(acc),
    device: devLabel,
    createdAt: nowMs,
    createdAtStr: nowStr,
    expiresAt: nowMs + 30 * 24 * 60 * 60 * 1000
  };
  props.setProperty("SESS_" + token, JSON.stringify(sessionObj));
  props.setProperty(activeKey, JSON.stringify({
    token: token,
    device: devLabel,
    loginAt: nowMs,
    loginAtStr: nowStr,
    prevKickedToken: prevTokenToMark
  }));
  return {
    token: token,
    user: {
      username: acc.username,
      fullname: acc.fullname,
      role: sessionObj.role,
      position: sessionObj.position,
      assignedArea: sessionObj.assignedArea,
      unitCode: sessionObj.unitCode,
      canLookup: sessionObj.canLookup
    }
  };
}

function verifySessionDetailed(token) {
  if (!token) return { ok: false, kicked: false, message: "Phiên đăng nhập đã hết hạn." };
  var cleanTk = String(token).trim();
  if (!cleanTk) return { ok: false, kicked: false, message: "Phiên đăng nhập đã hết hạn." };
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty("SESS_" + cleanTk);
  if (!raw) return { ok: false, kicked: false, message: "Phiên đăng nhập đã hết hạn." };
  try {
    var s = JSON.parse(raw);
    if (s && s.kicked === true) {
      return {
        ok: false,
        kicked: true,
        message: HTNV_MULTI_LOGIN_MESSAGE,
        kickedByDevice: s.kickedByDevice || "",
        kickedAt: s.kickedAtStr || ""
      };
    }
    if (!s || !s.username || (s.expiresAt && s.expiresAt < Date.now())) {
      return { ok: false, kicked: false, message: "Phiên đăng nhập đã hết hạn." };
    }
    var uname = String(s.username || "").trim().toLowerCase();
    var activeKey = "ACTIVE_SESS_" + uname;
    try {
      var activeRaw = props.getProperty(activeKey);
      if (activeRaw) {
        var activeObj = JSON.parse(activeRaw);
        if (activeObj && activeObj.token && String(activeObj.token).trim() !== cleanTk) {
          return {
            ok: false,
            kicked: true,
            message: HTNV_MULTI_LOGIN_MESSAGE,
            kickedByDevice: activeObj.device || "",
            kickedAt: activeObj.loginAtStr || ""
          };
        }
      } else {
        // Phiên cũ trước khi nâng cấp -> tự nhận làm phiên đang hoạt động để nếu máy thứ 2 đăng nhập sẽ đẩy máy này ra
        props.setProperty(activeKey, JSON.stringify({
          token: cleanTk,
          device: s.device || "",
          loginAt: s.createdAt || Date.now(),
          loginAtStr: s.createdAtStr || "",
          prevKickedToken: ""
        }));
      }
    } catch (eAct) {}
    // Luôn đối chiếu phân quyền mới nhất từ danh sách tài khoản (hiệu lực tức thì khi đổi PGD hoặc khóa TK)
    var accounts = getAccountsList();
    var acc = null;
    for (var i = 0; i < accounts.length; i++) {
      if (String(accounts[i].username || "").trim().toLowerCase() === uname) {
        acc = accounts[i];
        break;
      }
    }
    if (!acc || acc.active === false) {
      props.deleteProperty("SESS_" + cleanTk);
      return { ok: false, kicked: false, message: "Phiên đăng nhập đã hết hạn hoặc tài khoản đã bị khóa." };
    }
    s.fullname = acc.fullname || s.fullname;
    s.role = (uname === "admin") ? "admin" : "user";
    s.position = normalizePosition(acc.position, acc.username, s.role);
    s.assignedArea = String(acc.assignedArea || "").trim();
    var liveUnit = sanitizeUnitCode(acc.unitCode || (uname === "admin" ? "*" : HTNV_DEFAULT_UNIT_CODE));
    if (!liveUnit) liveUnit = HTNV_DEFAULT_UNIT_CODE;
    s.unitCode = liveUnit;
    s.canLookup = normalizeCanLookup(acc);
    return { ok: true, session: s };
  } catch (e) {
    return { ok: false, kicked: false, message: "Phiên đăng nhập đã hết hạn." };
  }
}

function verifySessionToken(token) {
  var res = verifySessionDetailed(token);
  return res.ok ? res.session : null;
}

function buildAuthFailResponse(chk, cb) {
  if (chk && chk.kicked) {
    return outputJsonOrJsonp({
      status: "session_kicked",
      reason: "multi_login",
      message: HTNV_MULTI_LOGIN_MESSAGE,
      kickedByDevice: chk.kickedByDevice || "",
      kickedAt: chk.kickedAt || ""
    }, cb);
  }
  return outputJsonOrJsonp({ status: "auth_required", message: (chk && chk.message) || "Phiên đăng nhập đã hết hạn." }, cb);
}

function isRootAdminSession(s) {
  return !!(s && String(s.username || "").trim().toLowerCase() === "admin" && s.role === "admin");
}

function readDriveJsonHelper(fname, fallbackVal) {
  try {
    var folder = getOrCreatePrivateFolder();
    var it = folder.getFilesByName(fname);
    if (!it.hasNext()) return fallbackVal;
    return JSON.parse(it.next().getBlob().getDataAsString("UTF-8")) || fallbackVal;
  } catch (e) {
    return fallbackVal;
  }
}

function writeDriveJsonHelper(fname, dataObj) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var folder = getOrCreatePrivateFolder();
    var it = folder.getFilesByName(fname);
    var txt = JSON.stringify(dataObj);
    if (it.hasNext()) it.next().setContent(txt);
    else folder.createFile(fname, txt, MimeType.PLAIN_TEXT);
  } finally {
    lock.releaseLock();
  }
}

function getAvatarsMap() {
  return readDriveJsonHelper("htnv_avatars.json", {});
}

function saveAvatarForUsername(uname, dataUri) {
  var key = String(uname || "").trim().toLowerCase();
  if (!key) return "";
  var map = getAvatarsMap();
  if (!map || typeof map !== "object") map = {};
  if (!dataUri) delete map[key];
  else map[key] = String(dataUri).substring(0, 65000);
  writeDriveJsonHelper("htnv_avatars.json", map);
  return map[key] || "";
}

function getOrCreatePrivateFolder() {
  var it = DriveApp.getFoldersByName(HTNV_DRIVE_FOLDER_NAME);
  if (it.hasNext()) return it.next();
  return DriveApp.createFolder(HTNV_DRIVE_FOLDER_NAME);
}

function getUnitsIndexObj() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty("HTNV_UNITS_INDEX");
  var idx = {};
  if (raw) {
    try { idx = JSON.parse(raw) || {}; } catch (e) { idx = {}; }
  }
  // Tương thích ngược v1.0: nếu chưa có index nhưng đã có bản lưu cũ thì tự nhận diện
  if (Object.keys(idx).length === 0) {
    var legacyRaw = props.getProperty("HTNV_SNAPSHOT_META");
    if (legacyRaw) {
      try {
        var lm = JSON.parse(legacyRaw);
        if (lm && lm.unitCode) {
          var lc = sanitizeUnitCode(lm.unitCode);
          if (lc && lc !== "*") {
            idx[lc] = {
              unitCode: lc,
              unitName: lm.unitName || ("PGD " + lc),
              snapshotDate: lm.snapshotDate || "",
              syncedAt: lm.syncedAt || lm.uploadedAt || "",
              loanCount: lm.loanCount || 0
            };
          }
        }
      } catch (e2) {}
    }
  }
  return idx;
}

function getBranchUnitsList() {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty("HTNV_BRANCH_UNITS_JSON");
  var map = {};
  if (raw) {
    try {
      var arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (var i = 0; i < arr.length; i++) {
          var c = sanitizeUnitCode(arr[i] && arr[i].unitCode);
          if (c && c !== "*") {
            map[c] = { unitCode: c, unitName: String(arr[i].unitName || ("PGD " + c)).trim() };
          }
        }
      }
    } catch (e) {}
  }
  // Gộp thêm các PGD đã từng đồng bộ trong HTNV_UNITS_INDEX
  var idx = getUnitsIndexObj();
  var idxKeys = Object.keys(idx);
  for (var j = 0; j < idxKeys.length; j++) {
    var u = idx[idxKeys[j]];
    if (u && u.unitCode && u.unitCode !== "*") {
      map[u.unitCode] = {
        unitCode: u.unitCode,
        unitName: u.unitName || (map[u.unitCode] ? map[u.unitCode].unitName : ("PGD " + u.unitCode)),
        synced: true,
        snapshotDate: u.snapshotDate || "",
        loanCount: u.loanCount || 0
      };
    }
  }
  if (!map[HTNV_DEFAULT_UNIT_CODE]) {
    map[HTNV_DEFAULT_UNIT_CODE] = { unitCode: HTNV_DEFAULT_UNIT_CODE, unitName: "PGD Điện Biên Đông" };
  }
  return Object.keys(map).sort().map(function(k) { return map[k]; });
}

function getAvailableUnitsArray(session) {
  var idx = getUnitsIndexObj();
  var keys = Object.keys(idx).sort();
  var out = [];
  for (var i = 0; i < keys.length; i++) {
    var u = idx[keys[i]];
    if (session.unitCode === "*" || session.unitCode === u.unitCode) {
      out.push(u);
    }
  }
  return out;
}

function resolveAuthorizedUnit(session, requestedUnit) {
  if (!session) return "";
  // Cán bộ / Quản trị riêng 1 PGD: khoá cứng theo unitCode của tài khoản
  if (session.unitCode && session.unitCode !== "*") {
    return session.unitCode;
  }
  // Quản trị tổng (unitCode === "*"): được chọn PGD bất kỳ
  var req = sanitizeUnitCode(requestedUnit);
  if (req && req !== "*") return req;
  var avail = getAvailableUnitsArray(session);
  for (var i = 0; i < avail.length; i++) {
    if (avail[i].unitCode === HTNV_DEFAULT_UNIT_CODE) return HTNV_DEFAULT_UNIT_CODE;
  }
  return avail.length > 0 ? avail[0].unitCode : HTNV_DEFAULT_UNIT_CODE;
}

function getSnapshotMetaForUnit(unitCode) {
  var uCode = sanitizeUnitCode(unitCode);
  if (!uCode || uCode === "*") return null;
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty("HTNV_SNAPSHOT_META_" + uCode);
  if (raw) {
    try { return JSON.parse(raw); } catch (e) {}
  }
  // Fallback v1.0 nếu đúng mã PGD của bản cũ
  var legacyRaw = props.getProperty("HTNV_SNAPSHOT_META");
  if (legacyRaw) {
    try {
      var lm = JSON.parse(legacyRaw);
      if (lm && sanitizeUnitCode(lm.unitCode) === uCode) return lm;
    } catch (e2) {}
  }
  return null;
}

function saveSnapshotTextForUnit(unitCode, base64GzipText) {
  var uCode = sanitizeUnitCode(unitCode);
  var fileName = "htnv_snapshot_" + uCode + ".gz.b64";
  var folder = getOrCreatePrivateFolder();
  var files = folder.getFilesByName(fileName);
  var file;
  if (files.hasNext()) {
    file = files.next();
    file.setContent(base64GzipText);
  } else {
    file = folder.createFile(fileName, base64GzipText, MimeType.PLAIN_TEXT);
  }
  return file.getId();
}

function readSnapshotTextForUnit(unitCode) {
  var uCode = sanitizeUnitCode(unitCode);
  if (!uCode || uCode === "*") return "";
  var props = PropertiesService.getScriptProperties();
  var fileId = props.getProperty("HTNV_SNAPSHOT_FILE_ID_" + uCode);
  try {
    if (fileId) return DriveApp.getFileById(fileId).getBlob().getDataAsString("UTF-8");
  } catch (e) {}

  var folder = getOrCreatePrivateFolder();
  var fileName = "htnv_snapshot_" + uCode + ".gz.b64";
  var files = folder.getFilesByName(fileName);
  if (files.hasNext()) {
    var f = files.next();
    props.setProperty("HTNV_SNAPSHOT_FILE_ID_" + uCode, f.getId());
    return f.getBlob().getDataAsString("UTF-8");
  }

  // Fallback đọc file v1.0 nếu trùng unitCode
  var legacyMeta = getSnapshotMetaForUnit(uCode);
  if (legacyMeta) {
    var legacyId = props.getProperty("HTNV_SNAPSHOT_FILE_ID");
    try {
      if (legacyId) return DriveApp.getFileById(legacyId).getBlob().getDataAsString("UTF-8");
    } catch (e2) {}
    var legacyFiles = folder.getFilesByName(HTNV_LEGACY_FILE_NAME);
    if (legacyFiles.hasNext()) {
      return legacyFiles.next().getBlob().getDataAsString("UTF-8");
    }
  }
  return "";
}

function getDesktopLicensesObj() {
  var raw = PropertiesService.getScriptProperties().getProperty("HTNV_DESKTOP_LICENSES_JSON");
  if (raw) {
    try { return JSON.parse(raw) || {}; } catch (e) {}
  }
  return {};
}

function saveDesktopLicensesObj(obj) {
  PropertiesService.getScriptProperties().setProperty("HTNV_DESKTOP_LICENSES_JSON", JSON.stringify(obj || {}));
}

function getDesktopHeartbeatsObj() {
  var raw = PropertiesService.getScriptProperties().getProperty("HTNV_DESKTOP_HEARTBEATS_JSON");
  if (raw) {
    try { return JSON.parse(raw) || {}; } catch (e) {}
  }
  return {};
}

function recordDesktopHeartbeat(unitCode, ver, pc) {
  try {
    var hb = getDesktopHeartbeatsObj();
    hb[unitCode] = {
      unitCode: unitCode,
      lastSeen: Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm"),
      version: String(ver || "").substring(0, 30),
      pc: String(pc || "").substring(0, 40)
    };
    PropertiesService.getScriptProperties().setProperty("HTNV_DESKTOP_HEARTBEATS_JSON", JSON.stringify(hb));
  } catch (e) {}
}

function getUserActivityObj() {
  var raw = PropertiesService.getScriptProperties().getProperty("HTNV_USER_ACTIVITY_JSON");
  if (raw) {
    try { return JSON.parse(raw) || {}; } catch (e) {}
  }
  return {};
}

function getLoginLogsArray() {
  var raw = PropertiesService.getScriptProperties().getProperty("HTNV_LOGIN_LOGS_JSON");
  if (raw) {
    try {
      var arr = JSON.parse(raw);
      if (Array.isArray(arr)) return arr;
    } catch (e) {}
  }
  return [];
}

function recordUserActivity(userObj, deviceLabel, isLoginEvent) {
  try {
    if (!userObj || !userObj.username) return;
    var uname = String(userObj.username).trim().toLowerCase();
    var now = new Date();
    var nowStr = Utilities.formatDate(now, "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm:ss");
    var nowMs = now.getTime();
    var dev = String(deviceLabel || "").trim().substring(0, 40);

    var props = PropertiesService.getScriptProperties();
    var act = getUserActivityObj();
    var cur = act[uname] || {
      username: uname,
      fullname: userObj.fullname || uname,
      unitCode: userObj.unitCode || "",
      loginCount: 0,
      lastLoginAt: "",
      lastLoginMs: 0,
      lastSeenAt: "",
      lastSeenMs: 0,
      device: ""
    };
    cur.fullname = userObj.fullname || cur.fullname;
    cur.unitCode = userObj.unitCode || cur.unitCode;
    cur.lastSeenAt = nowStr;
    cur.lastSeenMs = nowMs;
    if (dev) cur.device = dev;
    if (isLoginEvent) {
      cur.loginCount = (Number(cur.loginCount) || 0) + 1;
      cur.lastLoginAt = nowStr;
      cur.lastLoginMs = nowMs;
    }
    act[uname] = cur;
    props.setProperty("HTNV_USER_ACTIVITY_JSON", JSON.stringify(act));

    if (isLoginEvent) {
      var logs = getLoginLogsArray();
      logs.unshift({
        username: uname,
        fullname: cur.fullname,
        unitCode: cur.unitCode,
        time: nowStr,
        ts: nowMs,
        device: cur.device || "Web"
      });
      if (logs.length > 80) logs = logs.slice(0, 80);
      props.setProperty("HTNV_LOGIN_LOGS_JSON", JSON.stringify(logs));
    }
  } catch (e) {}
}

function doGet(e) {
  var p = (e && e.parameter) ? e.parameter : {};
  var cb = p.callback || "";

  if (p.api === "desktop_check") {
    var dUnit = sanitizeUnitCode(p.unit || HTNV_DEFAULT_UNIT_CODE) || HTNV_DEFAULT_UNIT_CODE;
    recordDesktopHeartbeat(dUnit, p.ver || "", p.pc || "");
    var lics = getDesktopLicensesObj();
    var rule = lics[dUnit] || (dUnit !== HTNV_DEFAULT_UNIT_CODE ? lics["*"] : null);
    var allowed = !(rule && rule.allowed === false);
    var msg = (rule && rule.message) ? String(rule.message) : (allowed ? "" : "Phần mềm HTNV Desktop tại đơn vị (" + dUnit + ") đang tạm khóa. Vui lòng liên hệ Toàn Anh - 0944064422.");
    return outputJsonOrJsonp({
      status: "ok",
      unitCode: dUnit,
      allowed: allowed,
      message: msg
    }, cb);
  }

  if (p.api === "desktop_licenses") {
    var chkLic = verifySessionDetailed(p.tk);
    if (!chkLic.ok) return buildAuthFailResponse(chkLic, cb);
    var sLic = chkLic.session;
    if (!isRootAdminSession(sLic)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được quản lý khóa App Desktop." }, cb);
    }
    return outputJsonOrJsonp({
      status: "ok",
      licenses: getDesktopLicensesObj(),
      heartbeats: getDesktopHeartbeatsObj(),
      branchUnits: getBranchUnitsList()
    }, cb);
  }

  if (p.api === "desktop_set_license") {
    var chkSet = verifySessionDetailed(p.tk);
    if (!chkSet.ok) return buildAuthFailResponse(chkSet, cb);
    var sSet = chkSet.session;
    if (!isRootAdminSession(sSet)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được khóa/mở App Desktop." }, cb);
    }
    var targetUc = sanitizeUnitCode(p.uc || "");
    if (!targetUc) {
      return outputJsonOrJsonp({ status: "error", message: "Thiếu mã PGD cần khóa/mở." }, cb);
    }
    var allowBool = String(p.allow || "1") !== "0";
    var customMsg = String(p.msg || "").trim();
    var licsObj = getDesktopLicensesObj();
    if (allowBool) {
      licsObj[targetUc] = {
        allowed: true,
        message: "",
        updatedAt: Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm")
      };
    } else {
      licsObj[targetUc] = {
        allowed: false,
        message: customMsg || ("Phần mềm HTNV Desktop tại đơn vị (" + targetUc + ") đã tạm khóa. Vui lòng liên hệ Toàn Anh - 0944064422."),
        updatedAt: Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm")
      };
    }
    saveDesktopLicensesObj(licsObj);
    return outputJsonOrJsonp({
      status: "ok",
      unitCode: targetUc,
      allowed: allowBool,
      message: allowBool ? ("🔓 Đã MỞ KHÓA HTNV Desktop cho " + (targetUc === "*" ? "tất cả các PGD khác" : ("PGD " + targetUc))) : ("🔒 Đã KHÓA HTNV Desktop cho " + (targetUc === "*" ? "tất cả các PGD khác" : ("PGD " + targetUc)))
    }, cb);
  }

  if (p.api === "ping") {
    var idxPing = getUnitsIndexObj();
    var unitCodes = Object.keys(idxPing).sort();
    return outputJsonOrJsonp({
      status: "ok",
      version: "v2.0-multi-pgd",
      service: "HTNV_ONLINE",
      unitCount: unitCodes.length,
      units: unitCodes
    }, cb);
  }

  if (p.api === "login") {
    var u = String(p.u || "").trim().toLowerCase();
    var pw = String(p.p || "");
    if (!u || !pw) {
      return outputJsonOrJsonp({ status: "error", message: "Vui lòng nhập đầy đủ tài khoản và mật khẩu." }, cb);
    }
    var accounts = getAccountsList();
    var targetHash = hashPasswordSimple(u, pw);
    var matched = null;
    var lockedAcc = null;
    for (var i = 0; i < accounts.length; i++) {
      if (String(accounts[i].username || "").toLowerCase() === u) {
        if (accounts[i].active === false) {
          lockedAcc = accounts[i];
        } else if (accounts[i].passHash === targetHash) {
          matched = accounts[i];
        }
        break;
      }
    }
    if (lockedAcc) {
      return outputJsonOrJsonp({
        status: "error",
        locked: true,
        message: buildAccountLockNoticeText(lockedAcc, getSupportContact())
      }, cb);
    }
    if (!matched) {
      return outputJsonOrJsonp({ status: "error", message: "Sai tài khoản hoặc mật khẩu." }, cb);
    }
    if (String(p.checkOnly || "") === "1") {
      var isRootChk = String(matched.username || "").trim().toLowerCase() === "admin";
      return outputJsonOrJsonp({
        status: "ok",
        verified: true,
        user: {
          username: matched.username,
          fullname: matched.fullname,
          role: isRootChk ? "admin" : "user",
          position: normalizePosition(matched.position, matched.username, isRootChk ? "admin" : "user"),
          unitCode: sanitizeUnitCode(matched.unitCode || (isRootChk ? "*" : HTNV_DEFAULT_UNIT_CODE)) || HTNV_DEFAULT_UNIT_CODE,
          canLookup: normalizeCanLookup(matched)
        }
      }, cb);
    }
    var sess = createSessionForUser(matched, p.dev || "");
    recordUserActivity(sess.user, p.dev || "", true);
    var activeUnit = resolveAuthorizedUnit(sess.user, p.unit || "");
    return outputJsonOrJsonp({
      status: "ok",
      token: sess.token,
      user: sess.user,
      activeUnit: activeUnit,
      availableUnits: getAvailableUnitsArray(sess.user),
      branchUnits: sess.user.role === "admin" ? getBranchUnitsList() : [],
      meta: getSnapshotMetaForUnit(activeUnit)
    }, cb);
  }

  if (p.api === "session_check") {
    var chkSc = verifySessionDetailed(p.tk);
    if (!chkSc.ok) return buildAuthFailResponse(chkSc, cb);
    return outputJsonOrJsonp({
      status: "ok",
      username: chkSc.session.username,
      canLookup: !!chkSc.session.canLookup,
      position: chkSc.session.position || "tin_dung",
      assignedArea: chkSc.session.assignedArea || "",
      unitCode: chkSc.session.unitCode || "",
      serverNowMs: Date.now()
    }, cb);
  }

  if (p.api === "logout") {
    var cleanLogoutTk = String(p.tk || "").trim();
    if (cleanLogoutTk) {
      var propsOut = PropertiesService.getScriptProperties();
      try {
        var rawOut = propsOut.getProperty("SESS_" + cleanLogoutTk);
        if (rawOut) {
          var sOut = JSON.parse(rawOut);
          if (sOut && sOut.username && !sOut.kicked) {
            var actKeyOut = "ACTIVE_SESS_" + String(sOut.username).trim().toLowerCase();
            var actRawOut = propsOut.getProperty(actKeyOut);
            if (actRawOut) {
              var actObjOut = JSON.parse(actRawOut);
              if (actObjOut && String(actObjOut.token || "").trim() === cleanLogoutTk) {
                propsOut.deleteProperty(actKeyOut);
              }
            }
          }
        }
        propsOut.deleteProperty("SESS_" + cleanLogoutTk);
      } catch (eOut) {}
    }
    return outputJsonOrJsonp({ status: "ok" }, cb);
  }

  if (p.api === "meta") {
    var chkMeta = verifySessionDetailed(p.tk);
    if (!chkMeta.ok) return buildAuthFailResponse(chkMeta, cb);
    var sMeta = chkMeta.session;
    recordUserActivity(sMeta, p.dev || "", false);
    var activeUnitM = resolveAuthorizedUnit(sMeta, p.unit || "");
    var avatarsM = getAvatarsMap();
    return outputJsonOrJsonp({
      status: "ok",
      user: { username: sMeta.username, fullname: sMeta.fullname, role: sMeta.role, position: sMeta.position || "tin_dung", assignedArea: sMeta.assignedArea || "", unitCode: sMeta.unitCode, canLookup: !!sMeta.canLookup, avatar: avatarsM[String(sMeta.username || "").toLowerCase()] || "" },
      activeUnit: activeUnitM,
      availableUnits: getAvailableUnitsArray(sMeta),
      branchUnits: sMeta.role === "admin" ? getBranchUnitsList() : [],
      meta: getSnapshotMetaForUnit(activeUnitM)
    }, cb);
  }

  if (p.api === "chunk") {
    var chkChunk = verifySessionDetailed(p.tk);
    if (!chkChunk.ok) return buildAuthFailResponse(chkChunk, cb);
    var sChunk = chkChunk.session;
    var requestedUnitC = sanitizeUnitCode(p.unit || "");
    if (sChunk.unitCode && sChunk.unitCode !== "*" && requestedUnitC && requestedUnitC !== sChunk.unitCode) {
      return outputJsonOrJsonp({ status: "error", message: "Từ chối truy cập: tài khoản của bạn chỉ được phép xem dữ liệu PGD " + sChunk.unitCode + "." }, cb);
    }
    var activeUnitC = resolveAuthorizedUnit(sChunk, p.unit || "");
    var idx = parseInt(p.i || "0", 10);
    if (isNaN(idx) || idx < 0) idx = 0;
    var text = readSnapshotTextForUnit(activeUnitC);
    if (!text) {
      return outputJsonOrJsonp({ status: "error", message: "Chưa có dữ liệu đồng bộ cho PGD " + activeUnitC + "." }, cb);
    }
    var totalChunks = Math.ceil(text.length / HTNV_CHUNK_SIZE);
    var start = idx * HTNV_CHUNK_SIZE;
    var slice = text.substring(start, start + HTNV_CHUNK_SIZE);
    return outputJsonOrJsonp({
      status: "ok",
      unitCode: activeUnitC,
      i: idx,
      totalChunks: totalChunks,
      data: slice
    }, cb);
  }

  if (p.api === "unit_areas") {
    var chkArea = verifySessionDetailed(p.tk);
    if (!chkArea.ok) return buildAuthFailResponse(chkArea, cb);
    var sArea = chkArea.session;
    if (!isRootAdminSession(sArea)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được lấy danh sách địa bàn PGD." }, cb);
    }
    var targetUnitA = sanitizeUnitCode(p.unit || "") || HTNV_DEFAULT_UNIT_CODE;
    var cacheKeyA = "HTNV_UNIT_AREAS_" + targetUnitA;
    try {
      var cachedA = CacheService.getScriptCache().get(cacheKeyA);
      if (cachedA) {
        return outputJsonOrJsonp({ status: "ok", unitCode: targetUnitA, areas: JSON.parse(cachedA) }, cb);
      }
    } catch (eCache) {}
    var areasOut = [];
    var snapTxtA = readSnapshotTextForUnit(targetUnitA);
    if (snapTxtA) {
      try {
        var snapObjA = JSON.parse(snapTxtA);
        var loansA = (snapObjA && Array.isArray(snapObjA.loans)) ? snapObjA.loans : [];
        var byXaA = {};
        for (var ai = 0; ai < loansA.length; ai++) {
          var lr = loansA[ai];
          var xaName = String((lr && lr[4]) || "").trim();
          var dgdName = String((lr && lr[5]) || "").trim();
          if (!xaName && !dgdName) continue;
          var keyXa = xaName || dgdName;
          if (!byXaA[keyXa]) byXaA[keyXa] = {};
          if (dgdName && dgdName !== keyXa) byXaA[keyXa][dgdName] = true;
        }
        var xaKeys = Object.keys(byXaA).sort(function(a, b) { return a.localeCompare(b, "vi"); });
        for (var xk = 0; xk < xaKeys.length; xk++) {
          var k = xaKeys[xk];
          areasOut.push({
            xa: k,
            dgds: Object.keys(byXaA[k]).sort(function(a, b) { return a.localeCompare(b, "vi"); })
          });
        }
        try {
          CacheService.getScriptCache().put(cacheKeyA, JSON.stringify(areasOut), 600);
        } catch (ePut) {}
      } catch (eA) {}
    }
    return outputJsonOrJsonp({ status: "ok", unitCode: targetUnitA, areas: areasOut }, cb);
  }

  if (p.api === "users_list") {
    var chkList = verifySessionDetailed(p.tk);
    if (!chkList.ok) return buildAuthFailResponse(chkList, cb);
    var sList = chkList.session;
    if (!isRootAdminSession(sList)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được xem và quản trị tài khoản." }, cb);
    }
    var avatarsList = getAvatarsMap();
    var list = getAccountsList()
      .filter(function(a) { return sList.unitCode === "*" || a.unitCode === sList.unitCode; })
      .map(function(a) {
        var uk = String(a.username || "").trim().toLowerCase();
        return {
          username: a.username,
          fullname: a.fullname,
          role: a.role || "user",
          position: normalizePosition(a.position, a.username, a.role),
          assignedArea: String(a.assignedArea || "").trim(),
          unitCode: a.unitCode || HTNV_DEFAULT_UNIT_CODE,
          canLookup: normalizeCanLookup(a),
          email: a.email || "",
          phone: a.phone || "",
          avatar: avatarsList[uk] || "",
          active: a.active !== false
        };
      });
    var otpPending = [];
    try {
      var otpMapRaw = PropertiesService.getScriptProperties().getProperty("HTNV_OTP_MAP_JSON");
      if (otpMapRaw) {
        var otpMap = JSON.parse(otpMapRaw) || {};
        var nowMs = Date.now();
        var oKeys = Object.keys(otpMap);
        for (var oi = 0; oi < oKeys.length; oi++) {
          var rec = otpMap[oKeys[oi]];
          if (rec && rec.expiresAt > nowMs) {
            if (sList.unitCode === "*" || rec.unitCode === sList.unitCode) {
              otpPending.push({
                username: oKeys[oi],
                fullname: rec.fullname || oKeys[oi],
                unitCode: rec.unitCode || "",
                channel: rec.channel || "phone",
                contact: rec.contact || "",
                code: rec.code,
                expiresMin: Math.max(1, Math.ceil((rec.expiresAt - nowMs) / 60000))
              });
            }
          }
        }
      }
    } catch (eOtp) {}
    return outputJsonOrJsonp({
      status: "ok",
      users: list,
      pendingOtps: otpPending,
      userActivity: getUserActivityObj(),
      loginLogs: getLoginLogsArray(),
      serverNowMs: Date.now(),
      branchUnits: getBranchUnitsList(),
      adminUnitCode: sList.unitCode,
      lockSupportContact: getSupportContact()
    }, cb);
  }

  if (p.api === "user_set_province") {
    var chkProv = verifySessionDetailed(p.tk);
    if (!chkProv.ok) return buildAuthFailResponse(chkProv, cb);
    var sProv = chkProv.session;
    if (!isRootAdminSession(sProv)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được cấp/thu hồi quyền xem toàn tỉnh." }, cb);
    }
    var pUser = String(p.u || "").trim().toLowerCase();
    var grantProv = String(p.grant || "1") === "1";
    var fallbackUc = sanitizeUnitCode(p.uc || HTNV_DEFAULT_UNIT_CODE) || HTNV_DEFAULT_UNIT_CODE;
    if (!pUser || pUser === "admin") {
      return outputJsonOrJsonp({ status: "error", message: "Không thể thay đổi quyền tài khoản admin gốc." }, cb);
    }
    var provAccs = getAccountsList();
    var pFound = -1;
    for (var pi = 0; pi < provAccs.length; pi++) {
      if (String(provAccs[pi].username || "").toLowerCase() === pUser) { pFound = pi; break; }
    }
    if (pFound < 0) {
      return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy tài khoản @" + pUser + "." }, cb);
    }
    // Giữ nguyên role = "user" để người được xem toàn tỉnh tuyệt đối KHÔNG vào được mục Quản trị TK
    provAccs[pFound].role = "user";
    if (grantProv) {
      provAccs[pFound].unitCode = "*";
    } else {
      provAccs[pFound].unitCode = (fallbackUc === "*") ? HTNV_DEFAULT_UNIT_CODE : fallbackUc;
    }
    saveAccountsList(provAccs);
    return outputJsonOrJsonp({
      status: "ok",
      message: grantProv
        ? ("🌐 Đã cấp quyền xem toàn tỉnh (không vào Quản trị TK) cho @" + pUser)
        : ("🔒 Đã chuyển @" + pUser + " về chỉ xem PGD " + provAccs[pFound].unitCode)
    }, cb);
  }

  if (p.api === "user_set_lookup") {
    var chkLk = verifySessionDetailed(p.tk);
    if (!chkLk.ok) return buildAuthFailResponse(chkLk, cb);
    var sLk = chkLk.session;
    if (!isRootAdminSession(sLk)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản Quản trị viên mới được cấp/thu hồi quyền tra cứu thông tin khách hàng." }, cb);
    }
    var lkUser = String(p.u || "").trim().toLowerCase();
    var grantLk = String(p.grant || "0") === "1";
    var filterUcLk = sanitizeUnitCode(p.uc || "");
    var lkAccs = getAccountsList();

    if (lkUser === "__all_non_admin__") {
      var changedCnt = 0;
      for (var li = 0; li < lkAccs.length; li++) {
        var lu = String(lkAccs[li].username || "").trim().toLowerCase();
        if (lu === "admin" || lkAccs[li].role === "admin") {
          lkAccs[li].canLookup = true;
          continue;
        }
        if (filterUcLk && filterUcLk !== "*" && String(lkAccs[li].unitCode || "") !== filterUcLk) {
          continue;
        }
        if (Boolean(lkAccs[li].canLookup) !== grantLk) {
          lkAccs[li].canLookup = grantLk;
          changedCnt++;
        }
      }
      saveAccountsList(lkAccs);
      return outputJsonOrJsonp({
        status: "ok",
        changedCount: changedCnt,
        canLookup: grantLk,
        message: grantLk
          ? ("🔍 Đã cấp quyền Tra cứu thông tin khách hàng cho " + changedCnt + " mã cán bộ" + (filterUcLk ? (" (PGD " + filterUcLk + ")") : "") + ".")
          : ("🔒 Đã thu hồi quyền Tra cứu thông tin khách hàng của " + changedCnt + " mã cán bộ — hiện chỉ Quản trị viên được xem.")
      }, cb);
    }

    if (!lkUser || lkUser === "admin") {
      return outputJsonOrJsonp({ status: "error", message: "Tài khoản Quản trị gốc (@admin) luôn mặc định có quyền tra cứu thông tin khách hàng." }, cb);
    }
    var lkFound = -1;
    for (var lj = 0; lj < lkAccs.length; lj++) {
      if (String(lkAccs[lj].username || "").toLowerCase() === lkUser) { lkFound = lj; break; }
    }
    if (lkFound < 0) {
      return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy mã cán bộ @" + lkUser + "." }, cb);
    }
    lkAccs[lkFound].canLookup = grantLk;
    saveAccountsList(lkAccs);
    return outputJsonOrJsonp({
      status: "ok",
      username: lkUser,
      canLookup: grantLk,
      message: grantLk
        ? ("🔍 Đã cấp quyền Tra cứu thông tin khách hàng cho mã cán bộ @" + lkUser + " (" + (lkAccs[lkFound].fullname || lkUser) + ").")
        : ("🚫 Đã thu hồi quyền Tra cứu thông tin khách hàng của mã cán bộ @" + lkUser + ".")
    }, cb);
  }

  if (p.api === "change_password") {
    var chkChg = verifySessionDetailed(p.tk);
    if (!chkChg.ok) return buildAuthFailResponse(chkChg, cb);
    var sChg = chkChg.session;
    var oldPw = String(p.oldpw || "");
    var newPw = String(p.newpw || "");
    var newEm = String(p.em || "").trim().toLowerCase();
    var newPh = String(p.ph || "").trim();
    if (!oldPw || !newPw || newPw.length < 4) {
      return outputJsonOrJsonp({ status: "error", message: "Vui lòng nhập mật khẩu cũ và mật khẩu mới (tối thiểu 4 ký tự)." }, cb);
    }
    var chgAccs = getAccountsList();
    var chgIdx = -1;
    for (var ci = 0; ci < chgAccs.length; ci++) {
      if (String(chgAccs[ci].username || "").toLowerCase() === String(sChg.username || "").toLowerCase()) { chgIdx = ci; break; }
    }
    if (chgIdx < 0) return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy tài khoản." }, cb);
    if (chgAccs[chgIdx].passHash !== hashPasswordSimple(chgAccs[chgIdx].username, oldPw)) {
      return outputJsonOrJsonp({ status: "error", message: "Mật khẩu hiện tại không đúng." }, cb);
    }
    chgAccs[chgIdx].passHash = hashPasswordSimple(chgAccs[chgIdx].username, newPw);
    if (p.em !== undefined) chgAccs[chgIdx].email = newEm;
    if (p.ph !== undefined) chgAccs[chgIdx].phone = newPh;
    saveAccountsList(chgAccs);
    return outputJsonOrJsonp({ status: "ok", message: "✅ Đổi mật khẩu thành công!" }, cb);
  }

  if (p.api === "forgot_password_request") {
    var fUser = String(p.u || "").trim().toLowerCase();
    var fChannel = (String(p.ch || "email").toLowerCase() === "phone") ? "phone" : "email";
    var fContact = String(p.contact || "").trim();
    if (!fUser || !fContact) {
      return outputJsonOrJsonp({ status: "error", message: "Vui lòng nhập tên đăng nhập và Email hoặc Số điện thoại đã đăng ký." }, cb);
    }
    var fAccs = getAccountsList();
    var fAcc = null;
    for (var fi = 0; fi < fAccs.length; fi++) {
      if (String(fAccs[fi].username || "").toLowerCase() === fUser) { fAcc = fAccs[fi]; break; }
    }
    if (!fAcc || fAcc.active === false) {
      return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy tài khoản hoạt động @" + fUser + "." }, cb);
    }
    var normPhone = function(s) { return String(s || "").replace(/[^0-9]/g, ""); };
    if (fChannel === "email") {
      if (!fAcc.email || String(fAcc.email).trim().toLowerCase() !== fContact.toLowerCase()) {
        return outputJsonOrJsonp({ status: "error", message: "Email không khớp với Email đã đăng ký của tài khoản @" + fUser + " (hoặc chưa cài đặt Email)." }, cb);
      }
    } else {
      if (!fAcc.phone || normPhone(fAcc.phone) !== normPhone(fContact)) {
        return outputJsonOrJsonp({ status: "error", message: "Số điện thoại không khớp với SĐT đã đăng ký của tài khoản @" + fUser + " (hoặc chưa cài đặt SĐT)." }, cb);
      }
    }

    var otpCode = String(Math.floor(100000 + Math.random() * 900000));
    var propsOtp = PropertiesService.getScriptProperties();
    var otpStore = {};
    try { otpStore = JSON.parse(propsOtp.getProperty("HTNV_OTP_MAP_JSON") || "{}") || {}; } catch (e0) { otpStore = {}; }
    var nowT = Date.now();
    // Dọn OTP hết hạn
    Object.keys(otpStore).forEach(function(k) { if (!otpStore[k] || otpStore[k].expiresAt <= nowT) delete otpStore[k]; });
    otpStore[fUser] = {
      code: otpCode,
      fullname: fAcc.fullname || fUser,
      unitCode: fAcc.unitCode || "",
      channel: fChannel,
      contact: fContact,
      expiresAt: nowT + 10 * 60 * 1000
    };
    propsOtp.setProperty("HTNV_OTP_MAP_JSON", JSON.stringify(otpStore));

    var mailSent = false;
    var mailErr = "";
    if (fChannel === "email" && fAcc.email) {
      try {
        MailApp.sendEmail({
          to: fAcc.email,
          subject: "[HTNV Online - NHCSXH Điện Biên] Mã kích hoạt đặt lại mật khẩu: " + otpCode,
          body: "Xin chào " + (fAcc.fullname || fUser) + ",\n\n" +
                "Mã xác nhận (OTP) để đặt lại mật khẩu tài khoản @" + fUser + " trên HTNV Online là:\n\n" +
                "    " + otpCode + "\n\n" +
                "Mã có hiệu lực trong 10 phút. Nếu bạn không yêu cầu đổi mật khẩu, vui lòng bỏ qua email này.\n\n" +
                "HTNV Online — NHCSXH Chi nhánh tỉnh Điện Biên."
        });
        mailSent = true;
      } catch (eMail) {
        mailErr = String(eMail);
      }
    } else if (fChannel === "phone") {
      // Nếu tài khoản admin gốc có cài email thì gửi luôn thông báo mã OTP về mail quản trị
      try {
        var adminEmail = "";
        for (var ai = 0; ai < fAccs.length; ai++) {
          if (String(fAccs[ai].username || "").toLowerCase() === "admin" && fAccs[ai].email) {
            adminEmail = fAccs[ai].email;
            break;
          }
        }
        if (adminEmail) {
          MailApp.sendEmail({
            to: adminEmail,
            subject: "[HTNV Online] Cán bộ @" + fUser + " yêu cầu mã OTP qua SĐT " + fContact,
            body: "Cán bộ " + (fAcc.fullname || fUser) + " (@" + fUser + ", PGD " + (fAcc.unitCode || "") + ") vừa yêu cầu đặt lại mật khẩu qua SĐT " + fContact + ".\n\nMã OTP 6 số (hiệu lực 10 phút): " + otpCode + "\n\nBạn có thể gửi mã này qua Zalo/SMS cho cán bộ."
          });
        }
      } catch (eAdmMail) {}
    }

    if (fChannel === "email") {
      if (mailSent) {
        return outputJsonOrJsonp({ status: "ok", channel: "email", message: "✅ Đã gửi mã OTP 6 số tới Email " + fAcc.email + ". Vui lòng kiểm tra hộp thư (kể cả Spam) và nhập mã trong 10 phút." }, cb);
      }
      return outputJsonOrJsonp({ status: "ok", channel: "email_fallback", message: "⚠️ Chưa gửi được Email tự động (" + mailErr + "). Mã OTP đã được chuyển tới mục Quản trị để Admin cấp qua Zalo (hiệu lực 10 phút)." }, cb);
    }
    return outputJsonOrJsonp({
      status: "ok",
      channel: "phone",
      message: "✅ Đã tạo mã kích hoạt 6 số cho SĐT " + fContact + " (hiệu lực 10 phút). Vui lòng liên hệ Quản trị viên (Toàn Anh - 0944064422) để nhận mã OTP kích hoạt qua Zalo/SMS."
    }, cb);
  }

  if (p.api === "forgot_password_reset") {
    var rUser = String(p.u || "").trim().toLowerCase();
    var rOtp = String(p.otp || "").trim();
    var rNewPw = String(p.newpw || "");
    if (!rUser || !rOtp || !rNewPw || rNewPw.length < 4) {
      return outputJsonOrJsonp({ status: "error", message: "Vui lòng nhập đầy đủ Tên đăng nhập, Mã OTP 6 số và Mật khẩu mới (tối thiểu 4 ký tự)." }, cb);
    }
    var propsR = PropertiesService.getScriptProperties();
    var otpStoreR = {};
    try { otpStoreR = JSON.parse(propsR.getProperty("HTNV_OTP_MAP_JSON") || "{}") || {}; } catch (e1) { otpStoreR = {}; }
    var recR = otpStoreR[rUser];
    if (!recR || recR.expiresAt < Date.now()) {
      return outputJsonOrJsonp({ status: "error", message: "Mã OTP không tồn tại hoặc đã hết hạn 10 phút. Vui lòng yêu cầu gửi lại mã." }, cb);
    }
    if (String(recR.code) !== rOtp) {
      return outputJsonOrJsonp({ status: "error", message: "Mã OTP 6 số không đúng. Vui lòng kiểm tra lại." }, cb);
    }
    var rAccs = getAccountsList();
    var rIdx = -1;
    for (var ri = 0; ri < rAccs.length; ri++) {
      if (String(rAccs[ri].username || "").toLowerCase() === rUser) { rIdx = ri; break; }
    }
    if (rIdx < 0) return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy tài khoản @" + rUser + "." }, cb);
    rAccs[rIdx].passHash = hashPasswordSimple(rAccs[rIdx].username, rNewPw);
    saveAccountsList(rAccs);
    delete otpStoreR[rUser];
    propsR.setProperty("HTNV_OTP_MAP_JSON", JSON.stringify(otpStoreR));
    return outputJsonOrJsonp({ status: "ok", message: "✅ Đặt lại mật khẩu thành công cho @" + rUser + "! Hãy đăng nhập bằng mật khẩu mới." }, cb);
  }

  if (p.api === "user_save") {
    var chkSave = verifySessionDetailed(p.tk);
    if (!chkSave.ok) return buildAuthFailResponse(chkSave, cb);
    var sSave = chkSave.session;
    if (!isRootAdminSession(sSave)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được thêm/sửa tài khoản." }, cb);
    }
    var uname = String(p.u || "").trim().toLowerCase();
    var fname = String(p.fn || "").trim();
    // Chỉ duy nhất tài khoản "admin" mới có role = "admin" để vào Quản trị TK
    var role = (uname === "admin") ? "admin" : "user";
    var pwNew = String(p.pw || "");
    var uEmail = String(p.em || "").trim().toLowerCase();
    var uPhone = String(p.ph || "").trim();
    var targetUnitCode = sanitizeUnitCode(p.uc || (uname === "admin" ? "*" : HTNV_DEFAULT_UNIT_CODE));
    if (!targetUnitCode) targetUnitCode = HTNV_DEFAULT_UNIT_CODE;
    if (!uname || !/^[a-z0-9._-]{3,32}$/.test(uname)) {
      return outputJsonOrJsonp({ status: "error", message: "Tên đăng nhập không hợp lệ (3-32 ký tự chữ/số/._-)." }, cb);
    }
    var accs = getAccountsList();
    var foundIdx = -1;
    for (var j = 0; j < accs.length; j++) {
      if (String(accs[j].username || "").toLowerCase() === uname) { foundIdx = j; break; }
    }
    var wasActive = true;
    var lockNotify = null;
    if (foundIdx >= 0) {
      if (sSave.unitCode !== "*" && String(accs[foundIdx].unitCode || "") !== sSave.unitCode) {
        return outputJsonOrJsonp({ status: "error", message: "Bạn chỉ có quyền quản lý tài khoản thuộc PGD " + sSave.unitCode + "." }, cb);
      }
      wasActive = accs[foundIdx].active !== false;
      if (fname) accs[foundIdx].fullname = fname;
      accs[foundIdx].role = (uname === "admin") ? "admin" : role;
      if (p.pos !== undefined) accs[foundIdx].position = normalizePosition(p.pos, uname, accs[foundIdx].role);
      if (p.area !== undefined) accs[foundIdx].assignedArea = String(p.area || "").trim();
      accs[foundIdx].unitCode = (uname === "admin") ? "*" : targetUnitCode;
      accs[foundIdx].canLookup = (uname === "admin")
        ? true
        : (p.lk !== undefined ? (String(p.lk) === "1" || String(p.lk).toLowerCase() === "true") : normalizeCanLookup(accs[foundIdx]));
      accs[foundIdx].active = p.act !== "0";
      if (p.em !== undefined) accs[foundIdx].email = uEmail;
      if (p.ph !== undefined) accs[foundIdx].phone = uPhone;
      if (pwNew) accs[foundIdx].passHash = hashPasswordSimple(uname, pwNew);
      if (wasActive && accs[foundIdx].active === false) {
        lockNotify = sendAccountLockNotification(accs[foundIdx], p.contact || "");
      }
    } else {
      if (!pwNew || pwNew.length < 4) {
        return outputJsonOrJsonp({ status: "error", message: "Mật khẩu tài khoản mới tối thiểu 4 ký tự." }, cb);
      }
      accs.push({
        username: uname,
        fullname: fname || uname,
        role: role,
        position: normalizePosition(p.pos, uname, role),
        assignedArea: String(p.area || "").trim(),
        unitCode: targetUnitCode,
        canLookup: (uname === "admin") ? true : (String(p.lk || "0") === "1" || String(p.lk || "").toLowerCase() === "true"),
        email: uEmail,
        phone: uPhone,
        active: true,
        passHash: hashPasswordSimple(uname, pwNew)
      });
    }
    saveAccountsList(accs);
    return outputJsonOrJsonp({
      status: "ok",
      message: "Đã lưu tài khoản @" + uname + " (PGD: " + targetUnitCode + ")",
      lockNotify: lockNotify
    }, cb);
  }

  if (p.api === "save_lock_contact") {
    var chkCfg = verifySessionDetailed(p.tk);
    if (!chkCfg.ok) return buildAuthFailResponse(chkCfg, cb);
    var sCfg = chkCfg.session;
    if (!isRootAdminSession(sCfg)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được cấu hình liên hệ hỗ trợ." }, cb);
    }
    var savedContact = saveSupportContact(p.contact || "");
    return outputJsonOrJsonp({
      status: "ok",
      lockSupportContact: savedContact,
      message: "✅ Đã lưu thông tin liên hệ khi khóa tài khoản: " + savedContact
    }, cb);
  }

  if (p.api === "user_notify_lock") {
    var chkNoti = verifySessionDetailed(p.tk);
    if (!chkNoti.ok) return buildAuthFailResponse(chkNoti, cb);
    var sNoti = chkNoti.session;
    if (!isRootAdminSession(sNoti)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được gửi thông báo khóa tài khoản." }, cb);
    }
    var nUser = String(p.u || "").trim().toLowerCase();
    var nAccs = getAccountsList();
    var nTarget = null;
    for (var ni = 0; ni < nAccs.length; ni++) {
      if (String(nAccs[ni].username || "").toLowerCase() === nUser) { nTarget = nAccs[ni]; break; }
    }
    if (!nTarget) {
      return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy tài khoản @" + nUser + "." }, cb);
    }
    var nRes = sendAccountLockNotification(nTarget, p.contact || "");
    return outputJsonOrJsonp({
      status: "ok",
      lockNotify: nRes,
      message: "Đã xử lý gửi thông báo tạm khóa cho @" + nUser
    }, cb);
  }

  if (p.api === "user_delete") {
    var chkDel = verifySessionDetailed(p.tk);
    if (!chkDel.ok) return buildAuthFailResponse(chkDel, cb);
    var sDel = chkDel.session;
    if (!isRootAdminSession(sDel)) {
      return outputJsonOrJsonp({ status: "error", message: "Chỉ tài khoản admin mới được xoá tài khoản." }, cb);
    }
    var targetU = String(p.u || "").trim().toLowerCase();
    if (!targetU || targetU === "admin" || targetU === sDel.username) {
      return outputJsonOrJsonp({ status: "error", message: "Không thể xoá tài khoản quản trị đang đăng nhập hoặc tài khoản admin gốc." }, cb);
    }
    var allAccs = getAccountsList();
    for (var d = 0; d < allAccs.length; d++) {
      if (String(allAccs[d].username || "").toLowerCase() === targetU) {
        if (sDel.unitCode !== "*" && String(allAccs[d].unitCode || "") !== sDel.unitCode) {
          return outputJsonOrJsonp({ status: "error", message: "Bạn chỉ có quyền xoá tài khoản thuộc PGD " + sDel.unitCode + "." }, cb);
        }
        break;
      }
    }
    var accsDel = allAccs.filter(function(a) {
      return String(a.username || "").toLowerCase() !== targetU;
    });
    saveAccountsList(accsDel);
    return outputJsonOrJsonp({ status: "ok", deleted: targetU }, cb);
  }

  // =========================================================================
  // MỤC BÁO CÁO, GIAO VIỆC & GIAO NHẬN CHỨNG TỪ (THEO PGD)
  // =========================================================================
  if (p.api === "tasks_list" || p.api === "task_save" || p.api === "task_action" || p.api === "task_delete" || p.api === "task_notif_read") {
    var chkTask = verifySessionDetailed(p.tk);
    if (!chkTask.ok) return buildAuthFailResponse(chkTask, cb);
    var sTask = chkTask.session;
    var taskUnit = resolveAuthorizedUnit(sTask, p.unit || "");
    if (!taskUnit || taskUnit === "*") taskUnit = HTNV_DEFAULT_UNIT_CODE;
    var myPos = normalizePosition(sTask.position, sTask.username, sTask.role);
    var myTaskUser = String(sTask.username || "").trim().toLowerCase();
    var nowTaskDate = new Date();
    var nowTaskStr = Utilities.formatDate(nowTaskDate, "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");
    var todayIsoTask = Utilities.formatDate(nowTaskDate, "Asia/Ho_Chi_Minh", "yyyy-MM-dd");

    var readUnitTasks = function(uc) {
      try {
        var folder = getOrCreatePrivateFolder();
        var fname = "htnv_tasks_" + uc + ".json";
        var it = folder.getFilesByName(fname);
        if (!it.hasNext()) return [];
        var rawTxt = it.next().getBlob().getDataAsString("UTF-8");
        var arr = JSON.parse(rawTxt);
        return Array.isArray(arr) ? arr : [];
      } catch (eRead) {
        return [];
      }
    };
    var saveUnitTasks = function(uc, arr) {
      var lock = LockService.getScriptLock();
      lock.waitLock(15000);
      try {
        var folder = getOrCreatePrivateFolder();
        var fname = "htnv_tasks_" + uc + ".json";
        var it = folder.getFilesByName(fname);
        var jsonStr = JSON.stringify(arr);
        if (it.hasNext()) {
          it.next().setContent(jsonStr);
        } else {
          folder.createFile(fname, jsonStr, MimeType.PLAIN_TEXT);
        }
      } finally {
        lock.releaseLock();
      }
    };
    var readUnitTaskNotifs = function(uc) {
      var arrN = readDriveJsonHelper("htnv_task_notifs_" + uc + ".json", []);
      return Array.isArray(arrN) ? arrN : [];
    };
    var saveUnitTaskNotifs = function(uc, arr) {
      writeDriveJsonHelper("htnv_task_notifs_" + uc + ".json", (Array.isArray(arr) ? arr : []).slice(0, 250));
    };
    var pushPrivateTaskNotif = function(uc, toUser, taskObj, notifType, message, requireAction, alsoSendDm) {
      var targetU = String(toUser || "").trim().toLowerCase();
      if (!targetU) return;
      var actorU = myTaskUser;
      var actorNm = sTask.fullname || sTask.username;
      var nowMsN = Date.now();
      var notifObj = {
        id: "TN_" + nowMsN.toString(36) + "_" + Math.floor(100 + Math.random() * 900),
        taskId: taskObj ? String(taskObj.id || "") : "",
        taskTitle: taskObj ? String(taskObj.title || "") : "",
        type: String(notifType || "info"),
        toUser: targetU,
        fromUser: actorU,
        fromName: actorNm,
        message: String(message || "").trim(),
        requireAction: String(requireAction || "none"),
        at: nowTaskStr,
        ts: nowMsN,
        read: false
      };
      try {
        var nList = readUnitTaskNotifs(uc);
        nList.unshift(notifObj);
        saveUnitTaskNotifs(uc, nList);
      } catch (eNotif) {}

      if (alsoSendDm && targetU !== actorU) {
        try {
          var dmParts = [actorU, targetU].sort();
          var dmRoom = "dm_" + dmParts[0] + "__" + dmParts[1];
          var dms = readDriveJsonHelper("htnv_chat_dms.json", {});
          if (!dms || typeof dms !== "object") dms = {};
          var dmArr = Array.isArray(dms[dmRoom]) ? dms[dmRoom] : [];
          dmArr.push({
            id: "M_" + nowMsN.toString(36) + "_" + Math.floor(100 + Math.random() * 900),
            type: "text",
            from: actorU,
            fromName: actorNm,
            fromPos: myPos,
            fromUnit: sTask.unitCode || uc,
            text: "📋 [GIAO VIỆC] " + (taskObj ? ("\"" + taskObj.title + "\" — ") : "") + message,
            callUrl: "",
            replyTo: null,
            reactions: {},
            pinned: false,
            at: Utilities.formatDate(new Date(nowMsN), "Asia/Ho_Chi_Minh", "HH:mm dd/MM"),
            ts: nowMsN
          });
          dms[dmRoom] = dmArr.slice(-120);
          writeDriveJsonHelper("htnv_chat_dms.json", dms);
        } catch (eDm) {}
      }
    };

    if (p.api === "task_notif_read") {
      var nid = String(p.nid || "").trim();
      var allN = readUnitTaskNotifs(taskUnit);
      var changedN = false;
      for (var ni = 0; ni < allN.length; ni++) {
        if (String(allN[ni].toUser || "").toLowerCase() === myTaskUser) {
          if (!nid || nid === "ALL" || allN[ni].id === nid || allN[ni].taskId === nid) {
            if (!allN[ni].read) {
              allN[ni].read = true;
              changedN = true;
            }
          }
        }
      }
      if (changedN) saveUnitTaskNotifs(taskUnit, allN);
      return outputJsonOrJsonp({ status: "ok" }, cb);
    }

    if (p.api === "tasks_list") {
      var allStaff = getAccountsList()
        .filter(function(a) {
          var uLow = String(a.username || "").trim().toLowerCase();
          return a.active !== false && uLow !== "admin" && String(a.unitCode || HTNV_DEFAULT_UNIT_CODE) === taskUnit;
        })
        .map(function(a) {
          return {
            username: a.username,
            fullname: a.fullname || a.username,
            position: normalizePosition(a.position, a.username, a.role),
            assignedArea: String(a.assignedArea || "").trim(),
            unitCode: a.unitCode || taskUnit
          };
        });
      var unitItems = readUnitTasks(taskUnit).filter(function(it) {
        if (!it) return false;
        var itUc = sanitizeUnitCode(it.unitCode || "");
        if (!itUc) return taskUnit === HTNV_DEFAULT_UNIT_CODE;
        return itUc === taskUnit;
      });
      var myNotifs = readUnitTaskNotifs(taskUnit)
        .filter(function(n) { return String(n.toUser || "").toLowerCase() === myTaskUser; })
        .slice(0, 40);
      return outputJsonOrJsonp({
        status: "ok",
        unitCode: taskUnit,
        myUsername: sTask.username,
        myFullname: sTask.fullname,
        myPosition: myPos,
        myAssignedArea: String(sTask.assignedArea || "").trim(),
        hasPermission: hasAssignedOfficerPermissionServer(sTask),
        staff: allStaff,
        items: unitItems,
        notifs: myNotifs
      }, cb);
    }

    if (p.api === "task_save") {
      if (!hasAssignedOfficerPermissionServer(sTask)) {
        return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
      }
      var tKind = String(p.kind || "giao_viec").trim();
      var tTitle = String(p.title || "").trim();
      if (!tTitle) {
        return outputJsonOrJsonp({ status: "error", message: "Vui lòng nhập tiêu đề nội dung." }, cb);
      }
      var listT = readUnitTasks(taskUnit);
      var tid = String(p.id || "").trim();
      var idxT = -1;
      if (tid) {
        for (var ti = 0; ti < listT.length; ti++) {
          if (listT[ti].id === tid) { idxT = ti; break; }
        }
      }
      var defaultStatus = (tKind === "chung_tu") ? "cho_nhan" : ((tKind === "bao_cao") ? "da_gui" : "moi");
      var remPct = parseInt(p.reminderPct || "30", 10);
      if (isNaN(remPct) || remPct < 10 || remPct > 90) remPct = 30;
      var tStartDate = String(p.startDate || todayIsoTask).trim() || todayIsoTask;
      var tDueDate = String(p.dueDate || "").trim();
      var tAssignee = String(p.assignee || "").trim().toLowerCase();
      var tAssigneeName = String(p.assigneeName || "").trim();
      if (tAssignee) {
        var accCheckT = getAccountsList();
        for (var acti = 0; acti < accCheckT.length; acti++) {
          if (String(accCheckT[acti].username || "").trim().toLowerCase() === tAssignee) {
            var targetUcT = String(accCheckT[acti].unitCode || HTNV_DEFAULT_UNIT_CODE);
            if (targetUcT !== "*" && targetUcT !== taskUnit) {
              return outputJsonOrJsonp({ status: "error", message: "Chỉ được giao việc / giao nhận chứng từ cho cán bộ cùng PGD " + taskUnit + "." }, cb);
            }
            break;
          }
        }
      }
      var parsedAtts = parseTaskAttachmentsMeta(p.attachmentsJson);
      var recObj = {
        id: tid || ("TV_" + Date.now().toString(36) + "_" + Math.floor(100 + Math.random() * 900)),
        kind: tKind,
        unitCode: taskUnit,
        title: tTitle,
        desc: String(p.desc || "").trim(),
        priority: String(p.priority || "thuong").trim(),
        startDate: tStartDate,
        dueDate: tDueDate,
        reminderPct: remPct,
        docCode: String(p.docCode || "").trim(),
        docQty: String(p.docQty || "").trim(),
        fromXa: String(p.fromXa || "").trim(),
        period: String(p.period || "").trim(),
        attachUrl: String(p.attachUrl || "").trim(),
        attachments: parsedAtts || [],
        createdBy: myTaskUser,
        createdByName: sTask.fullname || sTask.username,
        createdByPos: myPos,
        createdAt: nowTaskStr,
        updatedAt: nowTaskStr,
        assignee: tAssignee,
        assigneeName: tAssigneeName,
        assigneePos: String(p.assigneePos || "").trim(),
        subAssignee: "",
        subAssigneeName: "",
        delegatedBy: "",
        delegatedByName: "",
        delegatedAt: "",
        acceptedBy: "",
        acceptedByUser: "",
        acceptedAt: "",
        remindCount: 0,
        lastRemindAt: "",
        lastRemindBy: "",
        lastRemindNote: "",
        pendingProgressReport: false,
        lastProgressAt: "",
        progressHistory: [],
        completionReport: "",
        completionAttachUrl: "",
        completionAttachments: [],
        completedSubmittedAt: "",
        completedSubmittedBy: "",
        progress: Number(p.progress) || 0,
        status: String(p.status || defaultStatus).trim(),
        confirmedBy: "",
        confirmedAt: "",
        approvedBy: "",
        approvedAt: "",
        approvalRating: "",
        approvalNote: "",
        logs: [{ at: nowTaskStr, by: sTask.fullname || sTask.username, text: (tKind === "chung_tu" ? "Lập phiếu giao nhận chứng từ" : (tKind === "bao_cao" ? "Gửi báo cáo mới" : ("Khởi tạo & giao việc (từ " + tStartDate + " đến " + (tDueDate || "—") + ", nhắc mốc " + remPct + "%)"))) + ((parsedAtts && parsedAtts.length > 0) ? (" [Đính kèm " + parsedAtts.length + " file]") : "") }]
      };
      if (idxT >= 0) {
        var old = listT[idxT];
        recObj.attachments = (parsedAtts !== null) ? parsedAtts : (Array.isArray(old.attachments) ? old.attachments : []);
        recObj.createdBy = old.createdBy;
        recObj.createdByName = old.createdByName;
        recObj.createdByPos = old.createdByPos;
        recObj.createdAt = old.createdAt;
        recObj.subAssignee = old.subAssignee || "";
        recObj.subAssigneeName = old.subAssigneeName || "";
        recObj.delegatedBy = old.delegatedBy || "";
        recObj.delegatedByName = old.delegatedByName || "";
        recObj.delegatedAt = old.delegatedAt || "";
        recObj.acceptedBy = old.acceptedBy || "";
        recObj.acceptedByUser = old.acceptedByUser || "";
        recObj.acceptedAt = old.acceptedAt || "";
        recObj.remindCount = Number(old.remindCount) || 0;
        recObj.lastRemindAt = old.lastRemindAt || "";
        recObj.lastRemindBy = old.lastRemindBy || "";
        recObj.lastRemindNote = old.lastRemindNote || "";
        recObj.pendingProgressReport = !!old.pendingProgressReport;
        recObj.lastProgressAt = old.lastProgressAt || "";
        recObj.progressHistory = Array.isArray(old.progressHistory) ? old.progressHistory : [];
        recObj.completionReport = old.completionReport || "";
        recObj.completionAttachUrl = old.completionAttachUrl || "";
        recObj.completionAttachments = Array.isArray(old.completionAttachments) ? old.completionAttachments : [];
        recObj.completedSubmittedAt = old.completedSubmittedAt || "";
        recObj.completedSubmittedBy = old.completedSubmittedBy || "";
        recObj.confirmedBy = old.confirmedBy || "";
        recObj.confirmedAt = old.confirmedAt || "";
        recObj.approvedBy = old.approvedBy || "";
        recObj.approvedAt = old.approvedAt || "";
        recObj.approvalRating = old.approvalRating || "";
        recObj.approvalNote = old.approvalNote || "";
        recObj.logs = Array.isArray(old.logs) ? old.logs : [];
        recObj.logs.unshift({ at: nowTaskStr, by: sTask.fullname || sTask.username, text: "Cập nhật nội dung" });
        listT[idxT] = recObj;
      } else {
        listT.unshift(recObj);
        if (tKind === "giao_viec" && tAssignee) {
          pushPrivateTaskNotif(
            taskUnit,
            tAssignee,
            recObj,
            "new_task",
            "Bạn vừa được giao việc mới (từ " + tStartDate + " đến " + (tDueDate || "—") + ")" + (recObj.attachments.length > 0 ? (" — có " + recObj.attachments.length + " file đính kèm") : "") + ". Vui lòng xác nhận đã nhận việc!",
            "accept",
            true
          );
        }
      }
      if (listT.length > 500) listT = listT.slice(0, 500);
      saveUnitTasks(taskUnit, listT);
      return outputJsonOrJsonp({ status: "ok", item: recObj, message: "✅ Đã lưu & gửi thông báo giao việc!" }, cb);
    }

    if (p.api === "task_action") {
      if (!hasAssignedOfficerPermissionServer(sTask)) {
        return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
      }
      var aId = String(p.id || "").trim();
      var aAct = String(p.act || "").trim();
      var aNote = String(p.note || "").trim();
      var listA = readUnitTasks(taskUnit);
      var aIdx = -1;
      for (var ai = 0; ai < listA.length; ai++) {
        if (listA[ai].id === aId) { aIdx = ai; break; }
      }
      if (aIdx < 0) return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy bản ghi cần cập nhật." }, cb);
      var itemA = listA[aIdx];
      if (!Array.isArray(itemA.logs)) itemA.logs = [];
      if (!Array.isArray(itemA.progressHistory)) itemA.progressHistory = [];
      var actorName = sTask.fullname || sTask.username;
      var currentExecutor = String(itemA.subAssignee || itemA.assignee || "").trim().toLowerCase();
      var currentLeader = String(itemA.delegatedBy || itemA.createdBy || "").trim().toLowerCase();

      if (aAct === "delegate") {
        var delUser = String(p.delegateTo || "").trim().toLowerCase();
        var delName = String(p.delegateName || delUser).trim();
        if (!delUser) return outputJsonOrJsonp({ status: "error", message: "Vui lòng chọn cán bộ quản lý nhận việc." }, cb);
        var accCheckD = getAccountsList();
        for (var acdi = 0; acdi < accCheckD.length; acdi++) {
          if (String(accCheckD[acdi].username || "").trim().toLowerCase() === delUser) {
            var targetUcD = String(accCheckD[acdi].unitCode || HTNV_DEFAULT_UNIT_CODE);
            if (targetUcD !== "*" && targetUcD !== taskUnit) {
              return outputJsonOrJsonp({ status: "error", message: "Chỉ được giao tiếp công việc cho cán bộ cùng PGD " + taskUnit + "." }, cb);
            }
            break;
          }
        }
        itemA.subAssignee = delUser;
        itemA.subAssigneeName = delName;
        itemA.delegatedBy = myTaskUser;
        itemA.delegatedByName = actorName;
        itemA.delegatedAt = nowTaskStr;
        itemA.acceptedBy = "";
        itemA.acceptedByUser = "";
        itemA.acceptedAt = "";
        if (itemA.status !== "hoan_thanh") itemA.status = "moi";
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "Giao tiếp cho cán bộ " + delName + " (chờ xác nhận nhận việc)" + (aNote ? (": " + aNote) : "") });
        pushPrivateTaskNotif(
          taskUnit,
          delUser,
          itemA,
          "new_task",
          "Bạn vừa được giao tiếp công việc mới (hạn " + (itemA.dueDate || "—") + "). Vui lòng xác nhận đã nhận việc!" + (aNote ? (" Ghi chú: " + aNote) : ""),
          "accept",
          true
        );
      } else if (aAct === "accept") {
        itemA.acceptedBy = actorName;
        itemA.acceptedByUser = myTaskUser;
        itemA.acceptedAt = nowTaskStr;
        if (itemA.status === "moi") itemA.status = "dang_lam";
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "✋ Đã xác nhận tiếp nhận công việc" + (aNote ? (" — " + aNote) : "") });
        if (currentLeader && currentLeader !== myTaskUser) {
          pushPrivateTaskNotif(
            taskUnit,
            currentLeader,
            itemA,
            "accept_done",
            actorName + " đã xác nhận tiếp nhận công việc." + (aNote ? (" Ghi chú: " + aNote) : ""),
            "none",
            false
          );
        }
      } else if (aAct === "remind") {
        var remTarget = currentExecutor || String(itemA.assignee || "").trim().toLowerCase();
        if (!remTarget) return outputJsonOrJsonp({ status: "error", message: "Công việc chưa có cán bộ nhận việc để nhắc." }, cb);
        itemA.remindCount = (Number(itemA.remindCount) || 0) + 1;
        itemA.lastRemindAt = nowTaskStr;
        itemA.lastRemindBy = actorName;
        itemA.lastRemindNote = aNote || "Đề nghị cập nhật tiến độ hoàn thành công việc (%)";
        itemA.pendingProgressReport = true;
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "🔔 Nhắc việc & yêu cầu báo tiến độ (lần " + itemA.remindCount + ")" + (aNote ? (": " + aNote) : "") });
        pushPrivateTaskNotif(
          taskUnit,
          remTarget,
          itemA,
          "remind_progress",
          "🔔 Nhắc tiến độ: " + (aNote || "Đề nghị đồng chí báo cáo tiến độ hoàn thành công việc (%) ngay trên ứng dụng."),
          "progress",
          true
        );
      } else if (aAct === "progress") {
        var pct = Math.max(0, Math.min(100, parseInt(p.progress || "0", 10) || 0));
        itemA.progress = pct;
        itemA.lastProgressAt = nowTaskStr;
        itemA.pendingProgressReport = false;
        if (!itemA.acceptedAt && (myTaskUser === currentExecutor)) {
          itemA.acceptedBy = actorName;
          itemA.acceptedByUser = myTaskUser;
          itemA.acceptedAt = nowTaskStr;
        }
        if (p.status) {
          itemA.status = String(p.status).trim();
        } else if (pct >= 100) {
          itemA.status = "cho_duyet";
        } else {
          itemA.status = "dang_lam";
        }
        itemA.progressHistory.unshift({ at: nowTaskStr, by: actorName, progress: pct, note: aNote });
        if (itemA.progressHistory.length > 20) itemA.progressHistory = itemA.progressHistory.slice(0, 20);
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "📈 Báo cáo tiến độ " + pct + "%" + (aNote ? (" — " + aNote) : "") });
        if (currentLeader && currentLeader !== myTaskUser) {
          pushPrivateTaskNotif(
            taskUnit,
            currentLeader,
            itemA,
            "progress_update",
            actorName + " báo cáo tiến độ đạt " + pct + "%" + (aNote ? (": " + aNote) : "."),
            itemA.status === "cho_duyet" ? "approve" : "none",
            false
          );
        }
      } else if (aAct === "submit_completion") {
        itemA.progress = 100;
        itemA.status = "cho_duyet";
        itemA.pendingProgressReport = false;
        itemA.lastProgressAt = nowTaskStr;
        if (!itemA.acceptedAt) {
          itemA.acceptedBy = actorName;
          itemA.acceptedByUser = myTaskUser;
          itemA.acceptedAt = nowTaskStr;
        }
        itemA.completionReport = aNote || "Đã hoàn thành công việc theo yêu cầu.";
        if (p.attachUrl) itemA.completionAttachUrl = String(p.attachUrl).trim();
        var parsedCompAtts = parseTaskAttachmentsMeta(p.completionAttachmentsJson);
        if (parsedCompAtts !== null) itemA.completionAttachments = parsedCompAtts;
        itemA.completedSubmittedAt = nowTaskStr;
        itemA.completedSubmittedBy = actorName;
        itemA.progressHistory.unshift({ at: nowTaskStr, by: actorName, progress: 100, note: "Báo cáo hoàn thành: " + itemA.completionReport });
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "📤 Gửi báo cáo hoàn thành (100%) trình Lãnh đạo duyệt — " + itemA.completionReport });
        var notifyLeaders = {};
        if (itemA.createdBy) notifyLeaders[String(itemA.createdBy).toLowerCase()] = true;
        if (itemA.delegatedBy) notifyLeaders[String(itemA.delegatedBy).toLowerCase()] = true;
        Object.keys(notifyLeaders).forEach(function(lu) {
          if (lu && lu !== myTaskUser) {
            pushPrivateTaskNotif(
              taskUnit,
              lu,
              itemA,
              "completion_submitted",
              "📤 " + actorName + " đã gửi báo cáo hoàn thành công việc, đề nghị Lãnh đạo xem và duyệt: " + itemA.completionReport,
              "approve",
              true
            );
          }
        });
      } else if (aAct === "handover_confirm") {
        var itemAssigneeLow = String(itemA.assignee || "").trim().toLowerCase();
        if (!isRootAdminSession(sTask) && myTaskUser !== itemAssigneeLow && myPos !== "truong_kt" && myPos !== "ke_toan" && myPos !== "lanh_dao") {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
        }
        itemA.status = "da_nhan";
        itemA.progress = 100;
        itemA.confirmedBy = actorName;
        itemA.confirmedAt = nowTaskStr;
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "Đã xác nhận nhận đủ chứng từ" + (aNote ? (" — " + aNote) : "") });
      } else if (aAct === "approve") {
        if (!isRootAdminSession(sTask) && myPos !== "lanh_dao" && myPos !== "truong_td" && myPos !== "truong_kt" && myTaskUser !== String(itemA.createdBy || "").trim().toLowerCase() && myTaskUser !== currentLeader) {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
        }
        itemA.status = "hoan_thanh";
        itemA.progress = 100;
        itemA.pendingProgressReport = false;
        itemA.approvedBy = actorName;
        itemA.approvedAt = nowTaskStr;
        itemA.approvalRating = String(p.rating || "tot").trim();
        itemA.approvalNote = aNote;
        var ratingTxt = itemA.approvalRating === "xuat_sac" ? "Xuất sắc" : (itemA.approvalRating === "hoan_thanh" ? "Hoàn thành" : "Hoàn thành tốt");
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "✅ Đã duyệt hoàn thành (" + ratingTxt + ")" + (aNote ? (" — " + aNote) : "") });
        if (currentExecutor && currentExecutor !== myTaskUser) {
          pushPrivateTaskNotif(
            taskUnit,
            currentExecutor,
            itemA,
            "approved",
            "✅ Lãnh đạo " + actorName + " đã duyệt hoàn thành (" + ratingTxt + ") và lưu vào lịch sử tháng." + (aNote ? (" Nhận xét: " + aNote) : ""),
            "none",
            true
          );
        }
      } else if (aAct === "reject") {
        if (!isRootAdminSession(sTask) && myPos !== "lanh_dao" && myPos !== "truong_td" && myPos !== "truong_kt" && myTaskUser !== String(itemA.createdBy || "").trim().toLowerCase() && myTaskUser !== currentLeader) {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
        }
        itemA.status = "dang_lam";
        itemA.pendingProgressReport = true;
        if (itemA.progress >= 100) itemA.progress = 80;
        itemA.logs.unshift({ at: nowTaskStr, by: actorName, text: "↩️ Yêu cầu bổ sung" + (aNote ? (": " + aNote) : "") });
        if (currentExecutor && currentExecutor !== myTaskUser) {
          pushPrivateTaskNotif(
            taskUnit,
            currentExecutor,
            itemA,
            "rejected",
            "↩️ Lãnh đạo " + actorName + " yêu cầu bổ sung trước khi duyệt hoàn thành" + (aNote ? (": " + aNote) : "."),
            "progress",
            true
          );
        }
      }
      if (itemA.logs.length > 40) itemA.logs = itemA.logs.slice(0, 40);
      itemA.updatedAt = nowTaskStr;
      listA[aIdx] = itemA;
      saveUnitTasks(taskUnit, listA);
      return outputJsonOrJsonp({ status: "ok", item: itemA, message: "✅ Đã cập nhật thành công!" }, cb);
    }

    if (p.api === "task_delete") {
      if (!hasAssignedOfficerPermissionServer(sTask)) {
        return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
      }
      var dId = String(p.id || "").trim();
      var listD = readUnitTasks(taskUnit);
      var targetD = null;
      for (var di = 0; di < listD.length; di++) {
        if (listD[di].id === dId) { targetD = listD[di]; break; }
      }
      if (!targetD) return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy bản ghi cần xóa." }, cb);
      if (myPos !== "lanh_dao" && sTask.role !== "admin" && targetD.createdBy !== myTaskUser) {
        return outputJsonOrJsonp({ status: "error", message: "Chỉ Lãnh đạo hoặc người lập mới được xóa bản ghi này." }, cb);
      }
      var nextD = listD.filter(function(x) { return x.id !== dId; });
      saveUnitTasks(taskUnit, nextD);
      return outputJsonOrJsonp({ status: "ok", deleted: dId, message: "🗑️ Đã xóa bản ghi." }, cb);
    }
  }

  // =========================================================================
  // BÁO CÁO 1 (VB 4336): KIỆN TOÀN & SÁP NHẬP TỔ TK&VV + KẾ TOÁN NHẬN HỒ SƠ
  // =========================================================================
  if (p.api === "report4336_get" || p.api === "report4336_save") {
    var chkR = verifySessionDetailed(p.tk);
    if (!chkR.ok) return buildAuthFailResponse(chkR, cb);
    var sR = chkR.session;
    var rUnit = resolveAuthorizedUnit(sR, p.unit || "");
    if (!rUnit || rUnit === "*") rUnit = HTNV_DEFAULT_UNIT_CODE;
    var rFileName = "htnv_report4336_" + rUnit + ".json";

    var readReport4336Map = function() {
      try {
        var folder = getOrCreatePrivateFolder();
        var it = folder.getFilesByName(rFileName);
        if (!it.hasNext()) return {};
        var parsed = JSON.parse(it.next().getBlob().getDataAsString("UTF-8"));
        return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
      } catch (eR) {
        return {};
      }
    };
    var saveReport4336Map = function(mapObj) {
      var lock = LockService.getScriptLock();
      lock.waitLock(15000);
      try {
        var folder = getOrCreatePrivateFolder();
        var it = folder.getFilesByName(rFileName);
        var txt = JSON.stringify(mapObj);
        if (it.hasNext()) {
          it.next().setContent(txt);
        } else {
          folder.createFile(rFileName, txt, MimeType.PLAIN_TEXT);
        }
      } finally {
        lock.releaseLock();
      }
    };

    if (p.api === "report4336_get") {
      var mergersList = readDriveJsonHelper("htnv_report4336_mergers_" + rUnit + ".json", []);
      var propsR = PropertiesService.getScriptProperties();
      var mergerPeriodStr = String(propsR.getProperty("HTNV_VB4336_MERGER_PERIOD_" + rUnit) || "");
      if (!mergerPeriodStr) {
        try {
          var metaRaw = JSON.parse(propsR.getProperty("HTNV_SNAPSHOT_META_" + rUnit) || "{}");
          mergerPeriodStr = String((metaRaw && metaRaw.vb4336MergerPeriod) || "");
        } catch (eMp) {}
      }
      return outputJsonOrJsonp({
        status: "ok",
        serverVer: "20261207k",
        unitCode: rUnit,
        records: readReport4336Map(),
        mergers: Array.isArray(mergersList) ? mergersList : [],
        mergerPeriod: mergerPeriodStr
      }, cb);
    }

    if (p.api === "report4336_save") {
      if (!canEditReport4336Server(sR)) {
        return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, cb);
      }
      var gcode = String(p.gcode || "").trim();
      if (!gcode) return outputJsonOrJsonp({ status: "error", message: "Thiếu mã Tổ TK&VV." }, cb);
      var myPosR = normalizePosition(sR.position, sR.username, sR.role);
      var saveMode = String(p.mode || "acct").trim();
      var reqXa = String(p.xa || "").trim();
      var reqDgd = String(p.dgd || "").trim();
      var mapR = readReport4336Map();
      var prev = mapR[gcode] || {};
      var prevDocs = prev.docs || {};
      var nowR = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");

      if (saveMode === "acct" || saveMode === "no10b" || saveMode === "note") {
        var allowAdminOverride = (saveMode === "no10b" || saveMode === "note") && isRootAdminSession(sR);
        if (!allowAdminOverride && myPosR !== "truong_kt" && myPosR !== "ke_toan") {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG + " (Chỉ Trưởng BP Kế toán hoặc CB Kế toán được phân quyền mới tích nhận hồ sơ)." }, cb);
        }
        if (!allowAdminOverride && myPosR === "ke_toan" && !isAreaAllowedForSessionServer(sR, reqXa, reqDgd)) {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG + " (Ngoài xã/điểm GD được phân quyền)." }, cb);
        }
      } else if (!isRootAdminSession(sR) && (myPosR === "ke_toan" || myPosR === "tin_dung")) {
        if (!isAreaAllowedForSessionServer(sR, reqXa, reqDgd)) {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG + " (Ngoài xã/điểm GD được phân quyền)." }, cb);
        }
      }

      var acctBool = prev.acctReceived === true;
      var prevHas10CKn = (prevDocs["10C_KN"] !== undefined) ? !!prevDocs["10C_KN"] : !!prevDocs["10C"];
      var prevHas10CCr = (prevDocs["10C_CR"] !== undefined) ? !!prevDocs["10C_CR"] : !!prevDocs["10C"];
      var nextDocs = {
        "10A": !!prevDocs["10A"],
        "10B": !!prevDocs["10B"],
        "10C_KN": prevHas10CKn,
        "10C_CR": prevHas10CCr,
        "10C": !!(prevHas10CKn && prevHas10CCr),
        "10D": !!prevDocs["10D"],
        "11TD": !!prevDocs["11TD"],
        "01BG_02BG": !!prevDocs["01BG_02BG"]
      };
      if (saveMode === "acct" || saveMode === "no10b") {
        var docsObj = {};
        try { docsObj = JSON.parse(String(p.docs || "{}")) || {}; } catch (eD) { docsObj = {}; }
        acctBool = String(p.acct || "0") === "1";
        var in10CKn = (docsObj["10C_KN"] !== undefined) ? !!docsObj["10C_KN"] : !!docsObj["10C"];
        var in10CCr = (docsObj["10C_CR"] !== undefined) ? !!docsObj["10C_CR"] : !!docsObj["10C"];
        nextDocs = {
          "10A": !!docsObj["10A"],
          "10B": !!docsObj["10B"],
          "10C_KN": in10CKn,
          "10C_CR": in10CCr,
          "10C": !!(in10CKn && in10CCr),
          "10D": !!docsObj["10D"],
          "11TD": !!docsObj["11TD"],
          "01BG_02BG": !!docsObj["01BG_02BG"]
        };
      }

      var rawStatus = String(p.st || prev.status || "chua_thuc_hien").trim();
      var finalStatus = (rawStatus === "sap_nhap")
        ? "sap_nhap"
        : ((rawStatus === "kien_toan") ? "kien_toan" : "chua_thuc_hien");
      if (saveMode === "kien_toan" && finalStatus === "kien_toan") {
        var mCheckArr = readDriveJsonHelper("htnv_report4336_mergers_" + rUnit + ".json", []);
        var gNormChk = gcode.replace(/\D+/g, "").replace(/^0+/, "");
        var isAlreadyMerged = Array.isArray(mCheckArr) && mCheckArr.some(function(mr) {
          var nc = String((mr && mr.newCode) || "").replace(/\D+/g, "").replace(/^0+/, "");
          return nc && gNormChk && nc === gNormChk;
        });
        if (isAlreadyMerged) {
          return outputJsonOrJsonp({ status: "error", message: "ℹ️ Tổ " + gcode + " thuộc danh sách Tổ đã sáp nhập (Mục I), không chuyển sang bảng Tổ Kiện toàn." }, cb);
        }
      }
      if (saveMode === "kien_toan") {
        if (finalStatus === "kien_toan") {
          acctBool = !!(nextDocs["10A"] || nextDocs["11TD"]);
        } else {
          acctBool = !!(nextDocs["10A"] || nextDocs["10B"] || nextDocs["10C_KN"] || nextDocs["10C_CR"] || nextDocs["10D"] || nextDocs["11TD"] || nextDocs["01BG_02BG"]);
        }
      }
      var no10bVal = (p.no10B !== undefined)
        ? (String(p.no10B) === "1" || String(p.no10B).toLowerCase() === "true")
        : !!prev.no10B;
      if (finalStatus !== "sap_nhap") no10bVal = false;
      if (no10bVal) nextDocs["10B"] = false;
      var nextExtraNote = (saveMode === "note")
        ? String(p.extraNote !== undefined ? p.extraNote : "").trim()
        : String(prev.extraNote || "");
      var nextExtraNoteBy = String(prev.extraNoteBy || "");
      var nextExtraNoteAt = String(prev.extraNoteAt || "");
      if (saveMode === "note") {
        if (nextExtraNote) {
          nextExtraNoteBy = sR.fullname || sR.username;
          nextExtraNoteAt = nowR;
        } else {
          nextExtraNoteBy = "";
          nextExtraNoteAt = "";
        }
      }
      var gNormSave = gcode.replace(/\D+/g, "").replace(/^0+/, "");
      if (gNormSave) {
        Object.keys(mapR).forEach(function(ek) {
          if (ek !== gcode && String(ek || "").replace(/\D+/g, "").replace(/^0+/, "") === gNormSave) {
            delete mapR[ek];
          }
        });
      }
      mapR[gcode] = {
        status: finalStatus,
        no10B: no10bVal,
        acctReceived: acctBool,
        docs: nextDocs,
        mergeToCode: p.mergeToCode !== undefined ? String(p.mergeToCode || "").trim() : String(prev.mergeToCode || ""),
        mergeToLeader: p.mergeToLeader !== undefined ? String(p.mergeToLeader || "").trim() : String(prev.mergeToLeader || ""),
        soTvSapNhap: p.soTvSapNhap !== undefined ? (parseInt(p.soTvSapNhap || "0", 10) || 0) : (Number(prev.soTvSapNhap) || 0),
        tongTvToMoi: p.tongTvToMoi !== undefined ? (parseInt(p.tongTvToMoi || "0", 10) || 0) : (Number(prev.tongTvToMoi) || 0),
        mergeTo: p.mergeTo !== undefined ? String(p.mergeTo || "").trim() : String(prev.mergeTo || ""),
        note: p.note !== undefined ? String(p.note || "").trim() : String(prev.note || ""),
        extraNote: nextExtraNote,
        extraNoteBy: nextExtraNoteBy,
        extraNoteAt: nextExtraNoteAt,
        updatedBy: sR.fullname || sR.username,
        updatedAt: nowR
      };
      saveReport4336Map(mapR);
      return outputJsonOrJsonp({
        status: "ok",
        serverVer: "20261207k",
        gcode: gcode,
        record: mapR[gcode],
        message: "✅ Đã lưu hồ sơ Tổ " + gcode
      }, cb);
    }
  }

  if (p.api === "report4336_all_units") {
    var chkAll = verifySessionDetailed(p.tk);
    if (!chkAll.ok) return buildAuthFailResponse(chkAll, cb);
    var sAll = chkAll.session;
    var canViewAllUnits4336 = isRootAdminSession(sAll) || sAll.unitCode === "*";
    var branchList = getBranchUnitsList();
    var idxUnits = getUnitsIndexObj();
    var unitMap = {};
    branchList.forEach(function(b) { unitMap[b.unitCode] = b.unitName || ("PGD " + b.unitCode); });
    Object.keys(idxUnits).forEach(function(k) { if (!unitMap[k]) unitMap[k] = (idxUnits[k] && idxUnits[k].unitName) || ("PGD " + k); });
    if (!canViewAllUnits4336) {
      var myOnlyUc4336 = resolveAuthorizedUnit(sAll, "");
      var onlyName4336 = unitMap[myOnlyUc4336] || ("PGD " + myOnlyUc4336);
      unitMap = {};
      unitMap[myOnlyUc4336] = onlyName4336;
    }
    var summaries = [];
    Object.keys(unitMap).sort().forEach(function(uc) {
      var recMap = readDriveJsonHelper("htnv_report4336_" + uc + ".json", {});
      var mArr = readDriveJsonHelper("htnv_report4336_mergers_" + uc + ".json", []);
      var subMergeCnt = Array.isArray(mArr) ? mArr.length : 0;
      var uniqueNewMap = {};
      if (Array.isArray(mArr)) {
        mArr.forEach(function(mr) {
          var nc = String((mr && mr.newCode) || "").trim().replace(/\D+/g, "").replace(/^0+/, "");
          if (nc) uniqueNewMap[nc] = true;
        });
      }
      var keys = Object.keys(recMap || {});
      var mergedCnt = 0, consCnt = 0, fullCnt = 0;
      keys.forEach(function(gk) {
        var r = recMap[gk] || {};
        var cleanGk = String(gk || "").trim().replace(/\D+/g, "").replace(/^0+/, "");
        var isMergedRec = (r.status === "sap_nhap") || (!!cleanGk && !!uniqueNewMap[cleanGk]);
        if (isMergedRec) mergedCnt++;
        else if (r.status === "kien_toan") consCnt++;
        var d = r.docs || {};
        var has10CKn = (d["10C_KN"] !== undefined) ? !!d["10C_KN"] : !!d["10C"];
        var has10CCr = (d["10C_CR"] !== undefined) ? !!d["10C_CR"] : !!d["10C"];
        var isFullRec = (!isMergedRec && r.status === "kien_toan")
          ? (r.acctReceived && d["10A"] && d["11TD"])
          : ((isMergedRec && r.no10B)
            ? (r.acctReceived && d["10A"] && has10CKn && has10CCr && d["10D"] && d["11TD"] && d["01BG_02BG"])
            : (r.acctReceived && d["10A"] && d["10B"] && has10CKn && has10CCr && d["10D"] && d["11TD"] && d["01BG_02BG"]));
        if (isFullRec) fullCnt++;
      });
      var uniqueNewCnt = Object.keys(uniqueNewMap).length;
      summaries.push({
        unitCode: uc,
        unitName: unitMap[uc],
        trackedCount: keys.length,
        mergedCount: Math.max(mergedCnt, uniqueNewCnt),
        subreportMergersCount: subMergeCnt,
        consolidatedCount: consCnt,
        fullDocsCount: fullCnt
      });
    });
    return outputJsonOrJsonp({ status: "ok", summaries: summaries }, cb);
  }

  if (p.api === "report_ttuq_all_units") {
    var chkTtuq = verifySessionDetailed(p.tk);
    if (!chkTtuq.ok) return buildAuthFailResponse(chkTtuq, cb);
    // Mở bảng tổng hợp kết quả rà soát TTUQ toàn tỉnh (10 PGD - chỉ số liệu tổng hợp, không chứa thông tin cá nhân KH) cho mọi tài khoản cùng theo dõi & đánh giá
    var idxTtuq = getUnitsIndexObj();
    var propsTtuq = PropertiesService.getScriptProperties();
    var branchTtuq = getBranchUnitsList();
    var uMapTtuq = {};
    branchTtuq.forEach(function(b) { uMapTtuq[b.unitCode] = b.unitName || ("PGD " + b.unitCode); });
    Object.keys(idxTtuq).forEach(function(k) { if (!uMapTtuq[k]) uMapTtuq[k] = (idxTtuq[k] && idxTtuq[k].unitName) || ("PGD " + k); });
    var ttuqList = [];
    Object.keys(uMapTtuq).sort().forEach(function(uc) {
      var info = idxTtuq[uc] || {};
      var metaObj = null;
      try { metaObj = JSON.parse(propsTtuq.getProperty("HTNV_SNAPSHOT_META_" + uc) || "null"); } catch (eM) {}
      var src = (metaObj && metaObj.ttuqMissingCust !== undefined) ? metaObj : info;
      ttuqList.push({
        unitCode: uc,
        unitName: uMapTtuq[uc],
        snapshotDate: (src && src.snapshotDate) || (info && info.snapshotDate) || "",
        syncedAt: (src && src.syncedAt) || (info && info.syncedAt) || "",
        hasLiveTtuq: src && src.ttuqMissingCust !== undefined && src.ttuqMissingCust !== null,
        ttuqRuleVer: Number((src && src.ttuqRuleVer) || 0),
        totalCust: Number((src && src.ttuqTotalCust) || 0),
        missingCust: Number((src && src.ttuqMissingCust) || 0),
        missingMarriedCust: Number((src && src.ttuqMissingMarriedCust) || 0),
        missingLoans: Number((src && src.ttuqMissingLoans) || 0),
        missingDebt: Number((src && src.ttuqMissingDebt) || 0)
      });
    });
    return outputJsonOrJsonp({ status: "ok", units: ttuqList }, cb);
  }

  // =========================================================================
  // BÁO CÁO 4: QUẢN LÝ MẪU 01/TGTV (MẪU 01/TV · 02/TV · 03/TV) — ĐỒNG BỘ 2 CHIỀU DESKTOP <-> ONLINE
  // =========================================================================
  if (p.api === "tgtv01_get" || p.api === "tgtv01_chunk" || p.api === "tgtv01_save") {
    var isDesktopTgtv = (String(p.syncToken || "") === HTNV_ONLINE_SYNC_TOKEN) && !p.tk;
    var sTgtv = null;
    var tUnit = "";
    if (isDesktopTgtv) {
      tUnit = sanitizeUnitCode(p.unit || HTNV_DEFAULT_UNIT_CODE);
      if (!tUnit || tUnit === "*") tUnit = HTNV_DEFAULT_UNIT_CODE;
    } else {
      var chkTgtv = verifySessionDetailed(p.tk);
      if (!chkTgtv.ok) return buildAuthFailResponse(chkTgtv, cb);
      sTgtv = chkTgtv.session;
      tUnit = resolveAuthorizedUnit(sTgtv, p.unit || "");
      if (!tUnit || tUnit === "*") tUnit = HTNV_DEFAULT_UNIT_CODE;
    }

    var tChecksFile = "htnv_tgtv01_checks_" + tUnit + ".json";
    var tDataFile = "htnv_tgtv01_data_" + tUnit + ".gz.b64";
    var propsTgtv = PropertiesService.getScriptProperties();

    if (p.api === "tgtv01_get") {
      var checksObj = readDriveJsonHelper(tChecksFile, {});
      if (!checksObj || typeof checksObj !== "object" || Array.isArray(checksObj)) checksObj = {};
      var tMeta = null;
      try { tMeta = JSON.parse(propsTgtv.getProperty("HTNV_TGTV01_META_" + tUnit) || "null"); } catch (eTm) { tMeta = null; }
      var inlineGz = "";
      var chunkCountOut = (tMeta && Number(tMeta.chunkCount)) ? Number(tMeta.chunkCount) : 0;
      if (String(p.withData || "0") === "1" && tMeta) {
        try {
          var folderT = getOrCreatePrivateFolder();
          var itD = folderT.getFilesByName(tDataFile);
          if (itD.hasNext()) {
            var gzAll = itD.next().getBlob().getDataAsString("UTF-8");
            chunkCountOut = Math.ceil(gzAll.length / HTNV_CHUNK_SIZE);
            if (gzAll.length <= HTNV_CHUNK_SIZE) {
              inlineGz = gzAll;
            }
          }
        } catch (eRd) {}
      }
      return outputJsonOrJsonp({
        status: "ok",
        serverVer: "20261210_01tgtv",
        unitCode: tUnit,
        checks: checksObj,
        hasSnapshot: !!(tMeta && chunkCountOut > 0),
        snapshotMeta: tMeta,
        chunkCount: chunkCountOut,
        gzipBase64: inlineGz
      }, cb);
    }

    if (p.api === "tgtv01_chunk") {
      var cIdx = parseInt(p.idx || "0", 10) || 0;
      try {
        var folderTc = getOrCreatePrivateFolder();
        var itTc = folderTc.getFilesByName(tDataFile);
        if (!itTc.hasNext()) {
          return outputJsonOrJsonp({ status: "error", message: "Chưa có dữ liệu 01/TGTV trên Cloud cho PGD " + tUnit + "." }, cb);
        }
        var fullGz = itTc.next().getBlob().getDataAsString("UTF-8");
        var totalChunks = Math.ceil(fullGz.length / HTNV_CHUNK_SIZE);
        var startPos = cIdx * HTNV_CHUNK_SIZE;
        var part = fullGz.substring(startPos, startPos + HTNV_CHUNK_SIZE);
        return outputJsonOrJsonp({
          status: "ok",
          unitCode: tUnit,
          idx: cIdx,
          total: totalChunks,
          data: part
        }, cb);
      } catch (eCh) {
        return outputJsonOrJsonp({ status: "error", message: String(eCh) }, cb);
      }
    }

    if (p.api === "tgtv01_save") {
      if (!isDesktopTgtv) {
        var perm01 = canEdit01TgtvServer(sTgtv, String(p.xa || "").trim(), String(p.dgd || "").trim());
        if (!perm01.ok) {
          return outputJsonOrJsonp({ status: "error", message: perm01.message }, cb);
        }
      }
      var makhKey = String(p.makh || "").trim();
      if (!makhKey) {
        return outputJsonOrJsonp({ status: "error", message: "Thiếu mã khách hàng." }, cb);
      }
      var recFlag = String(p.received || "0") === "1" || String(p.received || "").toLowerCase() === "true";
      var noteVal = String(p.note !== undefined ? p.note : "").trim().substring(0, 500);
      var matoVal = String(p.mato || "").trim();
      var actorLabel = isDesktopTgtv
        ? String(p.actor || "HTNV Desktop (Kế toán)").trim()
        : (sTgtv.fullname || sTgtv.username);
      var nowT = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");

      var lockT = LockService.getScriptLock();
      lockT.waitLock(15000);
      try {
        var curMap = readDriveJsonHelper(tChecksFile, {});
        if (!curMap || typeof curMap !== "object" || Array.isArray(curMap)) curMap = {};
        curMap[makhKey] = {
          received: recFlag,
          status: recFlag ? "da_nhan" : "chua_nhan",
          note: noteVal,
          mato: matoVal || String((curMap[makhKey] && curMap[makhKey].mato) || ""),
          updatedBy: actorLabel,
          updatedAt: nowT,
          source: isDesktopTgtv ? "desktop" : "online"
        };
        writeDriveJsonHelper(tChecksFile, curMap);
        return outputJsonOrJsonp({
          status: "ok",
          serverVer: "20261210_01tgtv",
          unitCode: tUnit,
          makh: makhKey,
          record: curMap[makhKey],
          message: recFlag ? "✅ Đã tích Đã nhận 01/TGTV (" + makhKey + ")" : "💾 Đã lưu trạng thái Chưa nhận / Ghi chú (" + makhKey + ")"
        }, cb);
      } finally {
        lockT.releaseLock();
      }
    }
  }

  // =========================================================================
  // NHẮN TIN NHÓM PGD · LIÊN PGD · NHẮN TIN RIÊNG (KIỂU ZALO + ONLINE + MEDIA)
  // =========================================================================
  if (p.api === "chat_sync" || p.api === "chat_send" || p.api === "chat_action") {
    var chkChat = verifySessionDetailed(p.tk);
    if (!chkChat.ok) return buildAuthFailResponse(chkChat, cb);
    var sChat = chkChat.session;
    var cUnit = resolveAuthorizedUnit(sChat, p.unit || "");
    if (!cUnit || cUnit === "*") cUnit = HTNV_DEFAULT_UNIT_CODE;
    var myU = String(sChat.username || "").trim().toLowerCase();
    var myPosC = normalizePosition(sChat.position, sChat.username, sChat.role);
    recordUserActivity(sChat, p.dev || "", false);

    var readJsonDriveFile = readDriveJsonHelper;
    var writeJsonDriveFile = writeDriveJsonHelper;
    var sanitizeRoom = function(rawRoom) {
      var r = String(rawRoom || "").trim().toLowerCase();
      if (r === "branch_all") return "branch_all";
      if (/^pgd_[a-z0-9_-]{2,24}$/.test(r)) return r;
      if (/^dm_[a-z0-9._-]{2,32}__[a-z0-9._-]{2,32}$/.test(r)) {
        var parts = r.slice(3).split("__");
        if (parts.length === 2 && (parts[0] === myU || parts[1] === myU)) {
          parts.sort();
          return "dm_" + parts[0] + "__" + parts[1];
        }
      }
      return "pgd_" + cUnit.toLowerCase();
    };
    var loadRoomArr = function(rId) {
      if (rId === "branch_all") return readJsonDriveFile("htnv_chat_branch_all.json", []);
      if (rId.indexOf("pgd_") === 0) return readJsonDriveFile("htnv_chat_" + rId + ".json", []);
      var dms = readJsonDriveFile("htnv_chat_dms.json", {});
      return (dms && Array.isArray(dms[rId])) ? dms[rId] : [];
    };
    var saveRoomArr = function(rId, arr) {
      if (rId === "branch_all") {
        writeJsonDriveFile("htnv_chat_branch_all.json", arr.slice(-150));
      } else if (rId.indexOf("pgd_") === 0) {
        writeJsonDriveFile("htnv_chat_" + rId + ".json", arr.slice(-150));
      } else {
        var dms = readJsonDriveFile("htnv_chat_dms.json", {});
        if (!dms || typeof dms !== "object") dms = {};
        dms[rId] = arr.slice(-120);
        writeJsonDriveFile("htnv_chat_dms.json", dms);
      }
    };

    var roomId = sanitizeRoom(p.room || ("pgd_" + cUnit.toLowerCase()));

    if (p.api === "chat_send") {
      var msgText = String(p.text || "").trim();
      var msgType = String(p.mtype || "text").trim();
      var callUrl = String(p.callUrl || "").trim();
      var replyObj = null;
      if (p.reply) {
        try { replyObj = JSON.parse(String(p.reply)); } catch (eRep) { replyObj = null; }
      }
      if (!msgText && !callUrl) return outputJsonOrJsonp({ status: "error", message: "Tin nhắn trống." }, cb);
      if (msgText.length > 2500) msgText = msgText.substring(0, 2500);
      var nowMsC = Date.now();
      var atStr = Utilities.formatDate(new Date(nowMsC), "Asia/Ho_Chi_Minh", "HH:mm dd/MM");
      var newMsg = {
        id: "M_" + nowMsC.toString(36) + "_" + Math.floor(100 + Math.random() * 900),
        type: msgType,
        from: myU,
        fromName: sChat.fullname || sChat.username,
        fromPos: myPosC,
        fromUnit: sChat.unitCode || cUnit,
        text: msgText,
        callUrl: callUrl,
        replyTo: replyObj,
        reactions: {},
        pinned: false,
        at: atStr,
        ts: nowMsC
      };
      var arrS = loadRoomArr(roomId);
      arrS.push(newMsg);
      saveRoomArr(roomId, arrS);
      return outputJsonOrJsonp({ status: "ok", room: roomId, message: newMsg, messages: arrS.slice(-80) }, cb);
    }

    if (p.api === "chat_action") {
      var targetId = String(p.mid || "").trim();
      var actType = String(p.act || "").trim();
      var emoji = String(p.emoji || "❤️").trim();
      var arrA = loadRoomArr(roomId);
      var foundA = -1;
      for (var ci = 0; ci < arrA.length; ci++) {
        if (arrA[ci].id === targetId) { foundA = ci; break; }
      }
      if (foundA < 0) return outputJsonOrJsonp({ status: "error", message: "Không tìm thấy tin nhắn." }, cb);
      var mObj = arrA[foundA];
      if (actType === "react") {
        if (!mObj.reactions || typeof mObj.reactions !== "object") mObj.reactions = {};
        if (!Array.isArray(mObj.reactions[emoji])) mObj.reactions[emoji] = [];
        var rIdx = mObj.reactions[emoji].indexOf(myU);
        if (rIdx >= 0) mObj.reactions[emoji].splice(rIdx, 1);
        else mObj.reactions[emoji].push(myU);
        if (mObj.reactions[emoji].length === 0) delete mObj.reactions[emoji];
      } else if (actType === "pin") {
        mObj.pinned = !mObj.pinned;
      } else if (actType === "recall") {
        if (mObj.from !== myU && !isRootAdminSession(sChat)) {
          return outputJsonOrJsonp({ status: "error", message: "Chỉ người gửi mới được thu hồi tin nhắn này." }, cb);
        }
        mObj.recalled = true;
        mObj.text = "Tin nhắn đã được thu hồi";
        mObj.mediaData = "";
        mObj.fileName = "";
        mObj.callUrl = "";
        mObj.pinned = false;
      }
      arrA[foundA] = mObj;
      saveRoomArr(roomId, arrA);
      return outputJsonOrJsonp({ status: "ok", room: roomId, messages: arrA.slice(-80) }, cb);
    }

    // chat_sync
    var nowMsS = Date.now();
    var actObj = getUserActivityObj();
    var avatarsC = getAvatarsMap();
    var allAccsC = getAccountsList().filter(function(a) {
      if (!a || a.active === false) return false;
      var uLower = String(a.username || "").trim().toLowerCase();
      var rLower = String(a.role || "").trim().toLowerCase();
      var ucStr = String(a.unitCode || "").trim();
      // Ẩn tài khoản Quản trị viên khỏi mục Zalo HTNV (Tin nhắn)
      if (uLower === "admin" || rLower === "admin" || ucStr === "*") return false;
      return true;
    });
    var contacts = allAccsC.map(function(a) {
      var uKey = String(a.username || "").trim().toLowerCase();
      var actRec = actObj[uKey] || null;
      var lastMs = actRec && actRec.lastSeenMs ? Number(actRec.lastSeenMs) : 0;
      var isOnline = lastMs > 0 && (nowMsS - lastMs) <= 5 * 60 * 1000;
      return {
        username: uKey,
        fullname: a.fullname || a.username,
        role: a.role || "user",
        position: normalizePosition(a.position, a.username, a.role),
        unitCode: a.unitCode || HTNV_DEFAULT_UNIT_CODE,
        avatar: avatarsC[uKey] || "",
        online: isOnline,
        lastSeenMs: lastMs,
        lastSeenAt: (actRec && actRec.lastSeenAt) || ""
      };
    });

    var pgdRoomKey = "pgd_" + cUnit.toLowerCase();
    var pgdMsgs = readJsonDriveFile("htnv_chat_" + pgdRoomKey + ".json", []);
    var branchMsgs = readJsonDriveFile("htnv_chat_branch_all.json", []);
    var allDms = readJsonDriveFile("htnv_chat_dms.json", {});
    var previews = {};
    var mkPrev = function(arr) {
      if (!Array.isArray(arr) || arr.length === 0) return null;
      var last = arr[arr.length - 1];
      return {
        id: last.id,
        from: last.from,
        fromName: last.fromName,
        type: last.type || "text",
        text: last.text || (last.type === "image" ? "[Hình ảnh]" : (last.type === "audio" ? "[Tin nhắn thoại]" : (last.type === "file" ? ("[Tệp] " + (last.fileName || "")) : (last.type === "video_call" ? "[Cuộc gọi Video]" : "")))),
        at: last.at,
        ts: last.ts
      };
    };
    var pPgd = mkPrev(pgdMsgs); if (pPgd) previews[pgdRoomKey] = pPgd;
    var pBr = mkPrev(branchMsgs); if (pBr) previews["branch_all"] = pBr;
    if (allDms && typeof allDms === "object") {
      Object.keys(allDms).forEach(function(k) {
        if (k.indexOf("dm_") === 0 && (k.indexOf("_" + myU + "__") >= 0 || k.indexOf("__" + myU) === k.length - myU.length - 2)) {
          var pm = mkPrev(allDms[k]);
          if (pm) previews[k] = pm;
        }
      });
    }

    var activeMsgs = [];
    if (roomId === pgdRoomKey) activeMsgs = Array.isArray(pgdMsgs) ? pgdMsgs : [];
    else if (roomId === "branch_all") activeMsgs = Array.isArray(branchMsgs) ? branchMsgs : [];
    else if (roomId.indexOf("dm_") === 0) activeMsgs = (allDms && Array.isArray(allDms[roomId])) ? allDms[roomId] : [];
    else activeMsgs = loadRoomArr(roomId);

    return outputJsonOrJsonp({
      status: "ok",
      unitCode: cUnit,
      room: roomId,
      myUsername: myU,
      myFullname: sChat.fullname || sChat.username,
      myPosition: myPosC,
      myAvatar: avatarsC[myU] || "",
      contacts: contacts,
      roomPreviews: previews,
      messages: activeMsgs.slice(-80),
      serverNowMs: nowMsS
    }, cb);
  }

  return HtmlService.createHtmlOutputFromFile("Index")
    .setTitle("HTNV Online — Tra cứu Khách hàng & Báo cáo PGD")
    .addMetaTag("viewport", "width=device-width, initial-scale=1, maximum-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return outputJsonOrJsonp({ status: "error", message: "Thiếu dữ liệu gửi lên." }, "");
    }
    var payload = JSON.parse(e.postData.contents);

    // ---- CÁC TÁC VỤ POST XÁC THỰC BẰNG PHIÊN ĐĂNG NHẬP (AVATAR · MEDIA CHAT · DS SÁP NHẬP 4336) ----
    if (payload && payload.tk) {
      var chkPost = verifySessionDetailed(payload.tk);
      if (!chkPost.ok) return buildAuthFailResponse(chkPost, "");
      var sPost = chkPost.session;
      var postU = String(sPost.username || "").trim().toLowerCase();
      var postPos = normalizePosition(sPost.position, sPost.username, sPost.role);

      if (payload.action === "saveAvatar") {
        var targetAvUser = String(payload.targetUser || postU).trim().toLowerCase();
        if (targetAvUser !== postU && !isRootAdminSession(sPost)) {
          return outputJsonOrJsonp({ status: "error", message: "Chỉ được đổi ảnh đại diện của chính bạn (hoặc Admin)." }, "");
        }
        var savedAv = saveAvatarForUsername(targetAvUser, String(payload.dataUri || ""));
        return outputJsonOrJsonp({ status: "ok", username: targetAvUser, avatar: savedAv, message: "✅ Đã cập nhật ảnh đại diện!" }, "");
      }

      if (payload.action === "saveReport4336Mergers") {
        if (!canEditReport4336Server(sPost)) {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, "");
        }
        var mUnit = resolveAuthorizedUnit(sPost, payload.unit || "");
        if (!mUnit || mUnit === "*") mUnit = HTNV_DEFAULT_UNIT_CODE;
        var mArr = Array.isArray(payload.mergers) ? payload.mergers : [];
        writeDriveJsonHelper("htnv_report4336_mergers_" + mUnit + ".json", mArr);
        return outputJsonOrJsonp({ status: "ok", unitCode: mUnit, count: mArr.length, message: "✅ Đã lưu DS Tổ Sáp nhập (" + mArr.length + " dòng) cho PGD " + mUnit }, "");
      }

      if (payload.action === "tgtv01_save_batch") {
        var permBatch = canEdit01TgtvServer(sPost, "", "");
        if (!permBatch.ok) {
          return outputJsonOrJsonp({ status: "error", message: permBatch.message }, "");
        }
        var tbUnit = resolveAuthorizedUnit(sPost, payload.unit || "");
        if (!tbUnit || tbUnit === "*") tbUnit = HTNV_DEFAULT_UNIT_CODE;
        var tbItems = Array.isArray(payload.items) ? payload.items : [];
        if (tbItems.length === 0) {
          return outputJsonOrJsonp({ status: "error", message: "Không có dữ liệu cần lưu." }, "");
        }
        var tbFullArea = !!permBatch.fullArea;
        var tbNow = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");
        var tbActor = sPost.fullname || sPost.username;
        var tbFile = "htnv_tgtv01_checks_" + tbUnit + ".json";
        var tbLock = LockService.getScriptLock();
        tbLock.waitLock(15000);
        try {
          var tbMap = readDriveJsonHelper(tbFile, {});
          if (!tbMap || typeof tbMap !== "object" || Array.isArray(tbMap)) tbMap = {};
          var savedCnt = 0;
          for (var ti = 0; ti < tbItems.length; ti++) {
            var itm = tbItems[ti];
            if (!itm) continue;
            var mk = String(itm.makh || "").trim();
            if (!mk) continue;
            if (!tbFullArea && !isAreaAllowedForSessionServer(sPost, String(itm.xa || "").trim(), String(itm.dgd || "").trim())) {
              continue;
            }
            var recB = (itm.received === true || String(itm.received) === "1");
            tbMap[mk] = {
              received: recB,
              status: recB ? "da_nhan" : "chua_nhan",
              note: String(itm.note !== undefined ? itm.note : ((tbMap[mk] && tbMap[mk].note) || "")).trim().substring(0, 500),
              mato: String(itm.mato || ((tbMap[mk] && tbMap[mk].mato) || "")).trim(),
              updatedBy: tbActor,
              updatedAt: tbNow,
              source: "online"
            };
            savedCnt++;
          }
          if (savedCnt === 0) {
            return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG + " (Các tổ được chọn nằm ngoài xã / điểm GD được phân quyền cho Cán bộ kế toán)." }, "");
          }
          writeDriveJsonHelper(tbFile, tbMap);
          return outputJsonOrJsonp({
            status: "ok",
            unitCode: tbUnit,
            savedCount: savedCnt,
            updatedAt: tbNow,
            message: "✅ Đã lưu trạng thái 01/TGTV cho " + savedCnt + " tổ viên!"
          }, "");
        } finally {
          tbLock.releaseLock();
        }
      }

      if (payload.action === "uploadTaskFile") {
        if (!hasAssignedOfficerPermissionServer(sPost)) {
          return outputJsonOrJsonp({ status: "error", message: HTNV_NO_PERMISSION_MSG }, "");
        }
        var origName = String(payload.fileName || "").trim();
        if (!origName || !/\.(doc|docx|xls|xlsx|csv|jpg|jpeg|png|pdf)$/i.test(origName)) {
          return outputJsonOrJsonp({ status: "error", message: "Chỉ hỗ trợ upload file Word (.doc/.docx), Excel (.xls/.xlsx/.csv), Ảnh (.jpg/.png) hoặc PDF (.pdf)!" }, "");
        }
        var rawB64 = String(payload.base64Data || "").trim();
        var commaIdx = rawB64.indexOf(",");
        if (rawB64.indexOf("data:") === 0 && commaIdx > 0) {
          rawB64 = rawB64.slice(commaIdx + 1);
        }
        if (!rawB64) {
          return outputJsonOrJsonp({ status: "error", message: "Dữ liệu file trống, vui lòng chọn lại file." }, "");
        }
        if (rawB64.length > 25000000) {
          return outputJsonOrJsonp({ status: "error", message: "Dung lượng file vượt quá giới hạn 18MB." }, "");
        }
        var tfUnit = resolveAuthorizedUnit(sPost, payload.unit || "");
        if (!tfUnit || tfUnit === "*") tfUnit = HTNV_DEFAULT_UNIT_CODE;
        var tfMime = resolveTaskUploadMimeType(origName, payload.mimeType);
        var tfBytes = Utilities.base64Decode(rawB64);
        var safeOrig = origName.replace(/[^a-zA-Z0-9._\u00C0-\u1EF9 -]/g, "_").substring(0, 140);
        var storeName = "htnv_tf_" + tfUnit + "_" + Date.now() + "_" + safeOrig;
        var tfFolder = getOrCreatePrivateFolder();
        var tfBlob = Utilities.newBlob(tfBytes, tfMime, storeName);
        var tfCreated = tfFolder.createFile(tfBlob);
        var tfAt = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");
        tfCreated.setDescription(JSON.stringify({
          unitCode: tfUnit,
          origName: origName,
          mimeType: tfMime,
          size: tfBytes.length,
          by: postU,
          at: tfAt
        }));
        return outputJsonOrJsonp({
          status: "ok",
          file: {
            fileId: tfCreated.getId(),
            name: origName,
            size: tfBytes.length,
            mimeType: tfMime,
            unitCode: tfUnit,
            uploadedAt: tfAt
          }
        }, "");
      }

      if (payload.action === "downloadTaskFile") {
        var reqFid = String(payload.fileId || "").trim();
        if (!reqFid) {
          return outputJsonOrJsonp({ status: "error", message: "Thiếu mã file đính kèm." }, "");
        }
        var dlUnit = resolveAuthorizedUnit(sPost, payload.unit || "");
        if (!dlUnit || dlUnit === "*") dlUnit = HTNV_DEFAULT_UNIT_CODE;
        var dfObj = DriveApp.getFileById(reqFid);
        var dfName = String(dfObj.getName() || "");
        if (dfName.indexOf("htnv_tf_") !== 0) {
          return outputJsonOrJsonp({ status: "error", message: "Không được phép truy cập tệp này." }, "");
        }
        var descMeta = {};
        try { descMeta = JSON.parse(String(dfObj.getDescription() || "{}")) || {}; } catch (eDm) { descMeta = {}; }
        var fileUnit = String(descMeta.unitCode || "");
        if (!fileUnit) {
          var mPre = dfName.match(/^htnv_tf_([a-zA-Z0-9_-]+)_/);
          if (mPre) fileUnit = mPre[1];
        }
        if (!isRootAdminSession(sPost) && String(sPost.unitCode || "") !== "*" && fileUnit && fileUnit !== dlUnit) {
          return outputJsonOrJsonp({ status: "error", message: "Tệp đính kèm thuộc PGD khác, bạn không có quyền tải!" }, "");
        }
        var dlBlob = dfObj.getBlob();
        var dlBytes = dlBlob.getBytes();
        var outOrigName = String(descMeta.origName || dfName.replace(/^htnv_tf_[^_]+_\d+_/, ""));
        var outMime = resolveTaskUploadMimeType(outOrigName, descMeta.mimeType || dlBlob.getContentType());
        return outputJsonOrJsonp({
          status: "ok",
          fileId: reqFid,
          fileName: outOrigName,
          mimeType: outMime,
          size: dlBytes.length,
          base64Data: Utilities.base64Encode(dlBytes)
        }, "");
      }

      if (payload.action === "chatSendMedia") {
        var mUnitC = resolveAuthorizedUnit(sPost, payload.unit || "");
        if (!mUnitC || mUnitC === "*") mUnitC = HTNV_DEFAULT_UNIT_CODE;
        var rawR = String(payload.room || ("pgd_" + mUnitC.toLowerCase())).trim().toLowerCase();
        var rId = (rawR === "branch_all" || /^pgd_[a-z0-9_-]{2,24}$/.test(rawR)) ? rawR : ("pgd_" + mUnitC.toLowerCase());
        if (/^dm_[a-z0-9._-]{2,32}__[a-z0-9._-]{2,32}$/.test(rawR)) {
          var pts = rawR.slice(3).split("__");
          if (pts.length === 2 && (pts[0] === postU || pts[1] === postU)) {
            pts.sort();
            rId = "dm_" + pts[0] + "__" + pts[1];
          }
        }
        var nowM = Date.now();
        var atM = Utilities.formatDate(new Date(nowM), "Asia/Ho_Chi_Minh", "HH:mm dd/MM");
        var msgM = {
          id: "M_" + nowM.toString(36) + "_" + Math.floor(100 + Math.random() * 900),
          type: String(payload.mtype || "image"),
          from: postU,
          fromName: sPost.fullname || sPost.username,
          fromPos: postPos,
          fromUnit: sPost.unitCode || mUnitC,
          text: String(payload.text || "").substring(0, 2000),
          mediaData: String(payload.mediaData || "").substring(0, 950000),
          fileName: String(payload.fileName || "").substring(0, 180),
          fileSize: String(payload.fileSize || "").substring(0, 32),
          mimeType: String(payload.mimeType || "").substring(0, 80),
          durationSec: Number(payload.durationSec) || 0,
          replyTo: payload.replyTo || null,
          reactions: {},
          pinned: false,
          at: atM,
          ts: nowM
        };
        if (rId === "branch_all" || rId.indexOf("pgd_") === 0) {
          var fnC = rId === "branch_all" ? "htnv_chat_branch_all.json" : ("htnv_chat_" + rId + ".json");
          var aC = readDriveJsonHelper(fnC, []);
          if (!Array.isArray(aC)) aC = [];
          aC.push(msgM);
          if (aC.length > 150) aC = aC.slice(-150);
          writeDriveJsonHelper(fnC, aC);
          return outputJsonOrJsonp({ status: "ok", room: rId, message: msgM, messages: aC.slice(-80) }, "");
        } else {
          var dMap = readDriveJsonHelper("htnv_chat_dms.json", {});
          if (!dMap || typeof dMap !== "object") dMap = {};
          var dArr = Array.isArray(dMap[rId]) ? dMap[rId] : [];
          dArr.push(msgM);
          if (dArr.length > 120) dArr = dArr.slice(-120);
          dMap[rId] = dArr;
          writeDriveJsonHelper("htnv_chat_dms.json", dMap);
          return outputJsonOrJsonp({ status: "ok", room: rId, message: msgM, messages: dArr.slice(-80) }, "");
        }
      }
    }

    if (!payload || String(payload.token || "") !== HTNV_ONLINE_SYNC_TOKEN) {
      return outputJsonOrJsonp({ status: "error", message: "Sai mã bảo mật đồng bộ HTNV Online." }, "");
    }

    if (payload.action === "uploadSnapshot") {
      var senderPc = String(payload.machineName || "").trim().toUpperCase();
      if (HTNV_ALLOWED_MASTER_PC && senderPc !== HTNV_ALLOWED_MASTER_PC) {
        return outputJsonOrJsonp({
          status: "error",
          message: "Từ chối đồng bộ: chỉ máy chủ trung tâm (" + HTNV_ALLOWED_MASTER_PC + ") mới được phép cập nhật dữ liệu HTNV Online."
        }, "");
      }
      var gzB64 = String(payload.gzipBase64 || "");
      var meta = payload.meta || {};
      var uCode = sanitizeUnitCode(meta.unitCode || "");
      if (!uCode || uCode === "*") {
        return outputJsonOrJsonp({ status: "error", message: "Thiếu mã PGD cụ thể (không cho phép đẩy gói toàn tỉnh '*')." }, "");
      }
      if (!gzB64 || gzB64.length < 20) {
        return outputJsonOrJsonp({ status: "error", message: "Dữ liệu gói đồng bộ rỗng." }, "");
      }

      var lock = LockService.getScriptLock();
      lock.waitLock(25000);
      try {
        var fileId = saveSnapshotTextForUnit(uCode, gzB64);
        var chunkCount = Math.ceil(gzB64.length / HTNV_CHUNK_SIZE);
        meta.unitCode = uCode;
        meta.chunkCount = chunkCount;
        meta.payloadBytes = gzB64.length;
        meta.versionHash = uCode + "_" + Utilities.getUuid().substring(0, 10);
        meta.uploadedAt = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");

        var props = PropertiesService.getScriptProperties();
        props.setProperty("HTNV_SNAPSHOT_FILE_ID_" + uCode, fileId);
        props.setProperty("HTNV_SNAPSHOT_META_" + uCode, JSON.stringify(meta));

        var unitsIdx = getUnitsIndexObj();
        unitsIdx[uCode] = {
          unitCode: uCode,
          unitName: meta.unitName || ("PGD " + uCode),
          snapshotDate: meta.snapshotDate || "",
          syncedAt: meta.syncedAt || meta.uploadedAt,
          loanCount: meta.loanCount || 0,
          ttuqRuleVer: meta.ttuqRuleVer !== undefined ? Number(meta.ttuqRuleVer) : undefined,
          ttuqTotalCust: meta.ttuqTotalCust !== undefined ? Number(meta.ttuqTotalCust) : undefined,
          ttuqMissingCust: meta.ttuqMissingCust !== undefined ? Number(meta.ttuqMissingCust) : undefined,
          ttuqMissingMarriedCust: meta.ttuqMissingMarriedCust !== undefined ? Number(meta.ttuqMissingMarriedCust) : undefined,
          ttuqMissingLoans: meta.ttuqMissingLoans !== undefined ? Number(meta.ttuqMissingLoans) : undefined,
          ttuqMissingDebt: meta.ttuqMissingDebt !== undefined ? Number(meta.ttuqMissingDebt) : undefined
        };
        props.setProperty("HTNV_UNITS_INDEX", JSON.stringify(unitsIdx));

        if (Array.isArray(payload.vb4336Mergers)) {
          writeDriveJsonHelper("htnv_report4336_mergers_" + uCode + ".json", payload.vb4336Mergers);
          if (payload.vb4336MergerPeriod) {
            props.setProperty("HTNV_VB4336_MERGER_PERIOD_" + uCode, String(payload.vb4336MergerPeriod));
          }
        }

        if (payload.tgtv01GzipBase64 && String(payload.tgtv01GzipBase64).length > 20) {
          var tGzSnap = String(payload.tgtv01GzipBase64);
          var tDataNameSnap = "htnv_tgtv01_data_" + uCode + ".gz.b64";
          var tFolderSnap = getOrCreatePrivateFolder();
          var tItSnap = tFolderSnap.getFilesByName(tDataNameSnap);
          if (tItSnap.hasNext()) tItSnap.next().setContent(tGzSnap);
          else tFolderSnap.createFile(tDataNameSnap, tGzSnap, MimeType.PLAIN_TEXT);
          var tMetaSnap = payload.tgtv01Meta || {};
          tMetaSnap.unitCode = uCode;
          tMetaSnap.chunkCount = Math.ceil(tGzSnap.length / HTNV_CHUNK_SIZE);
          tMetaSnap.payloadBytes = tGzSnap.length;
          tMetaSnap.uploadedAt = meta.uploadedAt;
          tMetaSnap.versionHash = uCode + "_t01_" + Utilities.getUuid().substring(0, 8);
          props.setProperty("HTNV_TGTV01_META_" + uCode, JSON.stringify(tMetaSnap));
        }

        if (Array.isArray(payload.branchUnits) && payload.branchUnits.length > 0) {
          var cleanBranch = [];
          for (var b = 0; b < payload.branchUnits.length; b++) {
            var bu = payload.branchUnits[b];
            var bc = sanitizeUnitCode(bu && bu.unitCode);
            if (bc && bc !== "*") {
              cleanBranch.push({ unitCode: bc, unitName: String(bu.unitName || ("PGD " + bc)).trim() });
            }
          }
          if (cleanBranch.length > 0) {
            props.setProperty("HTNV_BRANCH_UNITS_JSON", JSON.stringify(cleanBranch));
          }
        }

        return outputJsonOrJsonp({
          status: "ok",
          version: "v2.0-multi-pgd",
          unitCode: uCode,
          chunkCount: chunkCount,
          payloadBytes: gzB64.length,
          uploadedAt: meta.uploadedAt,
          versionHash: meta.versionHash
        }, "");
      } finally {
        lock.releaseLock();
      }
    }

    if (payload.action === "uploadVb4336Mergers") {
      var senderPcM = String(payload.machineName || "").trim().toUpperCase();
      if (HTNV_ALLOWED_MASTER_PC && senderPcM !== HTNV_ALLOWED_MASTER_PC) {
        return outputJsonOrJsonp({
          status: "error",
          message: "Từ chối đồng bộ: chỉ máy chủ trung tâm (" + HTNV_ALLOWED_MASTER_PC + ") mới được đẩy DS Sáp nhập VB4336."
        }, "");
      }
      var mUnitDesk = sanitizeUnitCode(payload.unitCode || "");
      if (!mUnitDesk || mUnitDesk === "*") {
        return outputJsonOrJsonp({ status: "error", message: "Thiếu mã PGD cụ thể." }, "");
      }
      var mRowsDesk = Array.isArray(payload.mergers) ? payload.mergers : [];
      writeDriveJsonHelper("htnv_report4336_mergers_" + mUnitDesk + ".json", mRowsDesk);
      if (payload.period) {
        PropertiesService.getScriptProperties().setProperty("HTNV_VB4336_MERGER_PERIOD_" + mUnitDesk, String(payload.period));
      }
      return outputJsonOrJsonp({
        status: "ok",
        unitCode: mUnitDesk,
        count: mRowsDesk.length,
        message: "✅ Đã đồng bộ " + mRowsDesk.length + " lượt tổ sáp nhập (VB 4336) cho PGD " + mUnitDesk + " lên HTNV Online!"
      }, "");
    }

    if (payload.action === "tgtv01_save_batch") {
      var dUnit = sanitizeUnitCode(payload.unitCode || payload.unit || "");
      if (!dUnit || dUnit === "*") {
        return outputJsonOrJsonp({ status: "error", message: "Thiếu mã PGD cụ thể." }, "");
      }
      var dItems = Array.isArray(payload.items) ? payload.items : [];
      var dActor = String(payload.actor || ("HTNV Desktop (" + (payload.machineName || "Kế toán") + ")")).trim();
      var dNow = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");
      var dFile = "htnv_tgtv01_checks_" + dUnit + ".json";
      var dLock = LockService.getScriptLock();
      dLock.waitLock(15000);
      try {
        var dMap = readDriveJsonHelper(dFile, {});
        if (!dMap || typeof dMap !== "object" || Array.isArray(dMap)) dMap = {};
        var dSaved = 0;
        for (var di = 0; di < dItems.length; di++) {
          var diItem = dItems[di];
          if (!diItem) continue;
          var dMk = String(diItem.makh || "").trim();
          if (!dMk) continue;
          var dRec = (diItem.received === true || String(diItem.received) === "1");
          dMap[dMk] = {
            received: dRec,
            status: dRec ? "da_nhan" : "chua_nhan",
            note: String(diItem.note !== undefined ? diItem.note : ((dMap[dMk] && dMap[dMk].note) || "")).trim().substring(0, 500),
            mato: String(diItem.mato || ((dMap[dMk] && dMap[dMk].mato) || "")).trim(),
            updatedBy: String(diItem.updatedBy || dActor).trim(),
            updatedAt: dNow,
            source: "desktop"
          };
          dSaved++;
        }
        writeDriveJsonHelper(dFile, dMap);
        return outputJsonOrJsonp({
          status: "ok",
          unitCode: dUnit,
          savedCount: dSaved,
          totalTracked: Object.keys(dMap).length,
          updatedAt: dNow,
          message: "✅ Đã đồng bộ " + dSaved + " trạng thái 01/TGTV từ HTNV Desktop lên Cloud!"
        }, "");
      } finally {
        dLock.releaseLock();
      }
    }

    if (payload.action === "tgtv01_upload_data") {
      var upUnit = sanitizeUnitCode(payload.unitCode || (payload.meta && payload.meta.unitCode) || "");
      if (!upUnit || upUnit === "*") {
        return outputJsonOrJsonp({ status: "error", message: "Thiếu mã PGD cụ thể." }, "");
      }
      var upGz = String(payload.gzipBase64 || "");
      if (!upGz || upGz.length < 20) {
        return outputJsonOrJsonp({ status: "error", message: "Dữ liệu 01/TGTV nén rỗng." }, "");
      }
      var upLock = LockService.getScriptLock();
      upLock.waitLock(20000);
      try {
        var upFolder = getOrCreatePrivateFolder();
        var upFileName = "htnv_tgtv01_data_" + upUnit + ".gz.b64";
        var upIt = upFolder.getFilesByName(upFileName);
        if (upIt.hasNext()) upIt.next().setContent(upGz);
        else upFolder.createFile(upFileName, upGz, MimeType.PLAIN_TEXT);

        var upMeta = payload.meta || {};
        upMeta.unitCode = upUnit;
        upMeta.chunkCount = Math.ceil(upGz.length / HTNV_CHUNK_SIZE);
        upMeta.payloadBytes = upGz.length;
        upMeta.uploadedAt = Utilities.formatDate(new Date(), "Asia/Ho_Chi_Minh", "dd/MM/yyyy HH:mm");
        upMeta.versionHash = upUnit + "_t01_" + Utilities.getUuid().substring(0, 8);
        PropertiesService.getScriptProperties().setProperty("HTNV_TGTV01_META_" + upUnit, JSON.stringify(upMeta));

        return outputJsonOrJsonp({
          status: "ok",
          unitCode: upUnit,
          chunkCount: upMeta.chunkCount,
          payloadBytes: upMeta.payloadBytes,
          uploadedAt: upMeta.uploadedAt,
          versionHash: upMeta.versionHash,
          message: "✅ Đã đồng bộ dữ liệu Quản lý 01/TGTV (" + (upMeta.totalMembers || 0) + " tổ viên) lên HTNV Online!"
        }, "");
      } finally {
        upLock.releaseLock();
      }
    }

    return outputJsonOrJsonp({ status: "error", message: "Hành động không hỗ trợ." }, "");
  } catch (err) {
    return outputJsonOrJsonp({ status: "error", message: String(err) }, "");
  }
}
