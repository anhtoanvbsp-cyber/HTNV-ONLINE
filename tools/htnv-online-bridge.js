// =========================================================================
// HTNV ONLINE BRIDGE v2 — Cầu nối Ánh xạ CCCD / CIF / Tên KH
// Hoạt động đồng nhất trên: Trình duyệt Web, GitHub Pages, PWA & HTNV Online WebView2
// =========================================================================
(function () {
  if (window.__HTNV_ONLINE_BRIDGE_LOADED__) return;
  window.__HTNV_ONLINE_BRIDGE_LOADED__ = true;

  var toolId = window.__HTNV_TOOL_ID || "";
  var listeners = [];
  var isEmbedded = false;
  try { isEmbedded = (window.parent && window.parent !== window); } catch (e) { isEmbedded = true; }

  var nativeWebView = (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function")
    ? window.chrome.webview
    : null;

  function dispatchBridgeMessage(msgObj) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i]({ data: msgObj }); } catch (e) {}
    }
  }

  // API cầu nối thống nhất (ưu tiên window.parent khi nhúng trong HTNV Online — kể cả khi chạy trong WebView2)
  var bridgeApi = {
    isEmbedded: isEmbedded,
    toolId: toolId,
    postMessage: function (payload) {
      try {
        if (payload && typeof payload === "object" && /^export.*pdf$/i.test(String(payload.type || ""))) {
          window.print();
          return;
        }
        if (isEmbedded) {
          window.parent.postMessage({
            __htnvBridge: true,
            toolId: toolId,
            payload: payload
          }, "*");
          return;
        }
        if (nativeWebView) {
          nativeWebView.postMessage(payload);
        }
      } catch (err) {}
    },
    addEventListener: function (type, fn) {
      if (type === "message" && typeof fn === "function") {
        if (listeners.indexOf(fn) === -1) listeners.push(fn);
        if (!isEmbedded && nativeWebView && typeof nativeWebView.addEventListener === "function") {
          try { nativeWebView.addEventListener("message", fn); } catch (e) {}
        }
      }
    },
    removeEventListener: function (type, fn) {
      if (type === "message") {
        listeners = listeners.filter(function (f) { return f !== fn; });
        if (!isEmbedded && nativeWebView && typeof nativeWebView.removeEventListener === "function") {
          try { nativeWebView.removeEventListener("message", fn); } catch (e) {}
        }
      }
    },
    lookupCccd: function (query, extra) {
      var msg = { type: "lookupCccd", cccd: String(query || "").trim() };
      if (extra && typeof extra === "object") {
        Object.keys(extra).forEach(function (k) { msg[k] = extra[k]; });
      }
      bridgeApi.postMessage(msg);
    },
    searchCustomers: function (query) {
      bridgeApi.postMessage({ type: "searchCustomers", query: String(query || "").trim() });
    }
  };

  window.htnvBridge = bridgeApi;

  // Khi nhúng trong iframe của HTNV Online, luôn ưu tiên giả lập/ghi đè window.chrome.webview nếu trình duyệt cho phép
  if (isEmbedded) {
    try {
      window.chrome = window.chrome || {};
      if (!nativeWebView) {
        window.chrome.webview = bridgeApi;
      } else {
        try {
          Object.defineProperty(window.chrome, "webview", {
            configurable: true,
            get: function () { return bridgeApi; }
          });
        } catch (eDef) {
          try { window.chrome.webview = bridgeApi; } catch (eAssign) {}
        }
      }
    } catch (eChrome) {}
  }

  // Nhận phản hồi tra cứu CCCD / tìm kiếm KH / ánh xạ trực tiếp từ HTNV Online parent
  window.addEventListener("message", function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== "object") return;

    if (d.__htnvUnitInfo && d.unit) {
      window.__HTNV_UNIT_INFO__ = d.unit;
      dispatchBridgeMessage({ type: "unitInfo", unit: d.unit });
      return;
    }

    if (d.__htnvBridgeReply) {
      if (d.applyCustomer && typeof window.htnvApplyCustomer === "function") {
        try { window.htnvApplyCustomer(d.applyCustomer); } catch (e) {}
      }
      if (d.message) {
        if (d.message.customer) window.__HTNV_CUSTOMER_MAPPED__ = true;
        dispatchBridgeMessage(d.message);
      }
      return;
    }

    if (d.__htnvPrefill && d.customer) {
      window.__HTNV_CUSTOMER_MAPPED__ = true;
      var c = d.customer;
      var cccd = String(c.soCCCD || c.cccd || "").replace(/\D/g, "").slice(0, 12);

      if (typeof window.htnvApplyCustomer === "function") {
        try { window.htnvApplyCustomer(c); } catch (e) {}
        return;
      }

      if (toolId === "mau_02tgtt" || toolId === "mau_01tgtv") {
        dispatchBridgeMessage({ type: "prefillCustomer", customer: c });
        return;
      }

      if (toolId === "mau_10tgtt") {
        dispatchBridgeMessage({ type: "prefillIndividual", customer: c });
        return;
      }

      if (toolId === "mau_03tgtt") {
        var mIdx = typeof d.memberIndex === "number" ? d.memberIndex : 0;
        try {
          if (window.accountState && Array.isArray(window.accountState.members) && window.accountState.members[mIdx]) {
            window.accountState.members[mIdx].soCCCD = cccd;
          }
        } catch (e) {}
        dispatchBridgeMessage({ type: "lookupResult", memberIndex: mIdx, cccd: cccd, customer: c });
        return;
      }

      dispatchBridgeMessage({ type: "lookupResult", cccd: cccd, customer: c });
    }
  });

  // Ẩn dữ liệu mẫu cứng cho các biểu mẫu cũ (11/TD, HSTD 9.0) khi chưa ánh xạ KH thực
  function clearLegacySampleOnStart() {
    if (window.__HTNV_CUSTOMER_MAPPED__) return;

    function moveValToPlaceholder(id, customHint) {
      var el = document.getElementById(id);
      if (!el) return;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        var cur = String(el.value || "").trim();
        if (cur && !el.placeholder) el.placeholder = customHint || ("VD: " + cur);
        else if (customHint && !el.placeholder) el.placeholder = customHint;
        el.value = "";
      } else if (el.hasAttribute("contenteditable") || el.tagName === "SPAN" || el.tagName === "DIV") {
        el.textContent = "";
      }
    }

    if (toolId === "mau_11td") {
      [
        "inCccd", "inToTruong", "inNgayCap", "inTenTo", "inThon", "inXa", "inSoTaiKhoan",
        "fToTruong", "fCccd", "fNgayCap", "fTenTo", "fThon", "fXa", "fSoTaiKhoan"
      ].forEach(function (id) { moveValToPlaceholder(id); });
      if (typeof window.syncPanelToForm === "function") {
        try { window.syncPanelToForm(); } catch (e) {}
      }
    } else if (toolId === "hstd_90") {
      if (typeof window.createBlankCustomer === "function") {
        try { window.createBlankCustomer(); } catch (e) {}
      } else if (typeof window.loadCustomerToForm === "function") {
        try {
          window.loadCustomerToForm({
            id: "blank_" + Date.now(),
            soCif: "", hoTen: "", ngaySinh: "", gioiTinh: "", danToc: "",
            cccd: "", ngayCap: "", ngayHetHan: "", noiCap: "Cục Cảnh sát QLHC về TTXH",
            sdt: "", thon: "", xa: "", toTruong: "", soTienVay: "",
            ngayGiaiNgan: "", phuongAn: "", laiSuat: ""
          });
        } catch (e) {}
      }
      document.querySelectorAll("input.vbsp-input[id^='f_'], textarea.vbsp-input[id^='f_']").forEach(function (inp) {
        if (/^(f_pgd|f_tenPgd|f_diaChiPgd|f_tinh|f_noiCap|f_laiSuat|f_thoiHan|f_ngayKy|f_thangKy|f_namKy)/i.test(inp.id)) return;
        var v = String(inp.value || "").trim();
        if (v && !inp.placeholder) inp.placeholder = "VD: " + v;
        inp.value = "";
      });
    }
  }

  window.addEventListener("DOMContentLoaded", function () {
    setTimeout(function () {
      clearLegacySampleOnStart();
      if (isEmbedded) {
        try {
          window.parent.postMessage({ __htnvBridgeReady: true, toolId: toolId }, "*");
        } catch (e) {}
      }
    }, 60);
  });
})();
