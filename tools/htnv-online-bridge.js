// =========================================================================
// HTNV ONLINE BRIDGE — Cầu nối Ánh xạ CCCD & Ẩn dữ liệu mẫu sẵn
// Dùng chung cho các biểu mẫu HTML gốc tích hợp vào HTNV Online (Tab 6)
// Giữ nguyên 100% định dạng gốc của từng biểu mẫu A4 / Xuất Word / In ấn
// =========================================================================
(function () {
  if (window.__HTNV_ONLINE_BRIDGE_LOADED__) return;
  window.__HTNV_ONLINE_BRIDGE_LOADED__ = true;

  var toolId = window.__HTNV_TOOL_ID || "";
  var listeners = [];
  var isEmbedded = false;
  try { isEmbedded = (window.parent && window.parent !== window); } catch (e) { isEmbedded = true; }

  // 1. Giả lập window.chrome.webview khi chạy trong HTNV Online (Web/Iframe)
  var hasNativeWebView = !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === "function");
  if (!hasNativeWebView && isEmbedded) {
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage: function (payload) {
        try {
          if (payload && typeof payload === "object" && /^export.*pdf$/i.test(String(payload.type || ""))) {
            window.print();
            return;
          }
          window.parent.postMessage({
            __htnvBridge: true,
            toolId: toolId,
            payload: payload
          }, "*");
        } catch (err) {}
      },
      addEventListener: function (type, fn) {
        if (type === "message" && typeof fn === "function") {
          listeners.push(fn);
        }
      },
      removeEventListener: function (type, fn) {
        if (type === "message") {
          listeners = listeners.filter(function (f) { return f !== fn; });
        }
      }
    };
  }

  function dispatchWebViewMessage(msgObj) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i]({ data: msgObj }); } catch (e) {}
    }
  }

  // 2. Nhận phản hồi tra cứu CCCD hoặc ánh xạ trực tiếp từ HTNV Online
  window.addEventListener("message", function (ev) {
    var d = ev && ev.data;
    if (!d || typeof d !== "object") return;

    if (d.__htnvBridgeReply) {
      if (d.applyCustomer && typeof window.htnvApplyCustomer === "function") {
        try { window.htnvApplyCustomer(d.applyCustomer); } catch (e) {}
      }
      if (d.message) {
        dispatchWebViewMessage(d.message);
      }
      return;
    }

    if (d.__htnvPrefill && d.customer) {
      var c = d.customer;
      var cccd = String(c.soCCCD || c.cccd || "").replace(/\D/g, "").slice(0, 12);

      // Các mẫu dùng window.htnvApplyCustomer (CustomerDossier / BoHoSoGQVL)
      if (typeof window.htnvApplyCustomer === "function") {
        try { window.htnvApplyCustomer(c); } catch (e) {}
        return;
      }

      // Mẫu 02/TGTT
      if (toolId === "mau_02tgtt") {
        dispatchWebViewMessage({ type: "prefillCustomer", customer: c });
        return;
      }

      // Mẫu 10/TGTT
      if (toolId === "mau_10tgtt") {
        dispatchWebViewMessage({ type: "prefillIndividual", customer: c });
        return;
      }

      // Mẫu 03/TGTT (điền vào thành viên 1 hoặc ô đang chọn)
      if (toolId === "mau_03tgtt") {
        var mIdx = typeof d.memberIndex === "number" ? d.memberIndex : 0;
        try {
          if (window.accountState && Array.isArray(window.accountState.members) && window.accountState.members[mIdx]) {
            window.accountState.members[mIdx].soCCCD = cccd;
          }
        } catch (e) {}
        dispatchWebViewMessage({ type: "lookupResult", memberIndex: mIdx, cccd: cccd, customer: c });
        return;
      }

      // Mẫu 01/TGTV & Mẫu 11/TD
      dispatchWebViewMessage({ type: "lookupResult", cccd: cccd, customer: c });
    }
  });

  // 3. Ẩn toàn bộ thông tin khách hàng mẫu sẵn khi mở biểu — chỉ giữ ví dụ gợi ý (placeholder)
  function clearSamplePrefillOnStart() {
    if (window.__HTNV_CUSTOMER_MAPPED__) return;

    function moveValToPlaceholder(id, customHint) {
      var el = document.getElementById(id);
      if (!el) return;
      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        var cur = String(el.value || "").trim();
        if (cur && !el.placeholder) {
          el.placeholder = customHint || ("VD: " + cur);
        } else if (customHint && !el.placeholder) {
          el.placeholder = customHint;
        }
        el.value = "";
      } else if (el.hasAttribute("contenteditable") || el.tagName === "SPAN" || el.tagName === "DIV") {
        el.textContent = "";
      }
    }

    if (toolId === "mau_01tgtv") {
      // Xoá toàn bộ thông tin mẫu "Lò Văn Cường / 08/10/1985 / 011085002797" trên cả bảng nhập & tờ A4
      [
        "inCccd", "inHoTen", "inNgaySinh", "inDanToc", "inDienThoai",
        "inNgayCap", "inNgayHetHan", "inThon", "inXa", "inSoTaiKhoan", "qrCccdInput",
        "fHoTen", "fNgaySinh", "fGioiTinh", "fDanToc", "fNgayCap", "fNgayHetHan",
        "fDienThoai", "fThon", "fXa", "fSoCifTop", "fSoCifBottom", "fSoTaiKhoan",
        "fHoTenPage2", "fHoTenKy", "fNgayKy", "fThangKy"
      ].forEach(function (id) { moveValToPlaceholder(id); });
      document.querySelectorAll(".cccd-box").forEach(function (box) { box.value = ""; });
      if (typeof window.syncPanelToForm === "function") {
        try { window.syncPanelToForm(); } catch (e) {}
      }
      // Đảm bảo ô họ tên, ngày sinh, dân tộc, giới tính trên tờ A4 trống sạch khi chưa nhập
      ["fHoTen", "fNgaySinh", "fGioiTinh", "fDanToc", "fSoCifTop", "fSoCifBottom"].forEach(function (id) {
        var el = document.getElementById(id);
        if (!el) return;
        if (el.tagName === "INPUT") {
          if (!el.placeholder) el.placeholder = "dd/mm/yyyy";
          el.value = "";
        } else {
          el.textContent = "";
        }
      });
    } else if (toolId === "mau_11td") {
      [
        "inCccd", "inToTruong", "inNgayCap", "inTenTo", "inThon", "inXa", "inSoTaiKhoan",
        "fToTruong", "fCccd", "fNgayCap", "fTenTo", "fThon", "fXa", "fSoTaiKhoan"
      ].forEach(function (id) { moveValToPlaceholder(id); });
      if (typeof window.syncPanelToForm === "function") {
        try { window.syncPanelToForm(); } catch (e) {}
      }
    } else if (toolId === "hstd_90") {
      // CustomerDossier.html mặc định nạp customers[0] -> chuyển về form trống hoàn toàn, giữ placeholder gợi ý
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
      // Chuyển mọi ô dữ liệu khách hàng còn sót sang placeholder gợi ý
      document.querySelectorAll("input.vbsp-input[id^='f_'], textarea.vbsp-input[id^='f_']").forEach(function (inp) {
        if (/^(f_pgd|f_tenPgd|f_diaChiPgd|f_tinh|f_noiCap|f_laiSuat|f_thoiHan|f_ngayKy|f_thangKy|f_namKy)/i.test(inp.id)) return;
        var v = String(inp.value || "").trim();
        if (v && !inp.placeholder) inp.placeholder = "VD: " + v;
        inp.value = "";
      });
    }
  }

  // Đánh dấu khi có khách hàng thực được ánh xạ để không bị xoá nhầm
  var origApply = null;
  window.addEventListener("DOMContentLoaded", function () {
    setTimeout(function () {
      clearSamplePrefillOnStart();
      if (isEmbedded) {
        try {
          window.parent.postMessage({ __htnvBridgeReady: true, toolId: toolId }, "*");
        } catch (e) {}
      }
    }, 80);
  });
})();
