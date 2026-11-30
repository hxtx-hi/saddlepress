

(function () {
  "use strict";

  var state = {
    bytes: null, file: null, pageCount: 0, visual: null,
    mode: "booklet", cover: true, backCover: false,
    plan: null, error: "", busy: false, expand: false, lastBlobUrl: null
  };

  var MODE_HINT = {
    booklet: "A4 纵向原稿按骑马订顺序两页拼一面，输出 A3 横向，双面打印后沿中线装订即为一本。",
    exam: "A3 横向原稿（试卷）每页按左右两半拆开，再按骑马订顺序拼成 A3 横版，打印后裁切装订。"
  };
  var SWITCH_HINT = {
    booklet: "第 1 张纸放封面（及可选封底），该张反面留白；其余页面从第 2 张起按骑马订拼版，不足 4 的倍数时自动补白。",
    exam: "第 1 张纸放封面半页（及可选封底半页），该张反面留白；其余半页从第 2 张起按骑马订拼版。"
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  var drop = $("drop"), input = $("fileInput"), uploadMsg = $("uploadMsg"),
      fileChip = $("fileChip"), fileName = $("fileName"), fileMeta = $("fileMeta"), changeBtn = $("changeBtn"),
      modeSeg = $("modeSeg"), modeHint = $("modeHint"), switchHint = $("switchHint"),
      coverChk = $("coverChk"), backChk = $("backChk"),
      planCard = $("planCard"), msgEl = $("msg"), planWrap = $("planWrap"),
      statsEl = $("stats"), padNote = $("padNote"), sheetList = $("sheetList"), moreBtn = $("moreBtn"),
      barMeta = $("barMeta"), dlBtn = $("downloadBtn"), progFill = $("progFill");

  var loadSeq = 0;

  var PDFDocument = window.PDFLib.PDFDocument;

  function near(a, b, t) { return Math.abs(a - b) / b < t; }

  function describeSize(v) {
    if (!v) return "";
    if (near(v.w, 595.28, 0.06) && near(v.h, 841.89, 0.06)) return "A4 纵向";
    if (near(v.w, 841.89, 0.06) && near(v.h, 595.28, 0.06)) return "A4 横向";
    if (near(v.w, 1190.55, 0.06) && near(v.h, 841.89, 0.06)) return "A3 横向";
    if (near(v.w, 841.89, 0.06) && near(v.h, 1190.55, 0.06)) return "A3 纵向";
    return Math.round(v.w) + " × " + Math.round(v.h) + " pt";
  }

  function sizeWarning() {
    if (!state.visual) return "";
    var w = state.visual.w, h = state.visual.h;
    if (state.mode === "booklet") {
      if (!(near(w, 595.28, 0.06) && near(h, 841.89, 0.06))) {
        return "检测到页面不是 A4 纵向（595 × 842 pt）。仍会等比缩放居中拼版，建议使用 A4 纵向原稿。";
      }
    } else if (!(near(w, 1190.55, 0.06) && near(h, 841.89, 0.06))) {
      return "检测到页面不是 A3 横向（1191 × 842 pt）。仍会等比缩放居中拼版，建议使用 A3 横向原稿。";
    }
    return "";
  }

  function outputName() {
    var base = state.file && state.file.name ? state.file.name.replace(/\.pdf$/i, "") : "文档";
    return base + (state.mode === "exam" ? "_试卷骑马订.pdf" : "_骑马订.pdf");
  }

  function setProgress(ratio) {
    progFill.style.width = Math.max(0, Math.min(1, ratio)) * 100 + "%";
  }

  function rebuild() {
    if (state.pageCount > 0) state.error = "";
    state.plan = null;
    if (state.pageCount > 0) {
      try {
        state.plan = Booklet.buildPlan(state.pageCount, {
          mode: state.mode, cover: state.cover, backCover: state.backCover
        });
      } catch (e) {
        state.error = e && e.message ? e.message : "无法生成拼版。";
      }
    }
    render();
  }

  function badgesFor(item) {
    if (!item || item.type !== "page") return [];
    var out = [];
    if (item.page === 0 && state.cover) out.push({ text: "封面", cls: "" });
    if (state.pageCount > 1 && item.page === state.pageCount - 1 && state.backCover) {
      out.push({ text: "封底", cls: " back" });
    }
    return out;
  }

  function slotHTML(item) {
    if (!item || item.type === "blank") {
      return '<div class="slot blank"><span class="lab">空白</span></div>';
    }
    var badges = badgesFor(item);
    var badgeHTML = badges.length
      ? '<div class="badges">' + badges.map(function (b) {
          return '<span class="badge' + b.cls + '">' + b.text + "</span>";
        }).join("") + "</div>"
      : "";
    var thumb = item.type === "page" || item.type === "half"
      ? '<img class="thumb" alt="" data-src="' + esc(state.file ? state.file.name : "") + '" data-page="' + item.page + '" data-side="' + (item.side || "") + '">'
      : "";
    return '<div class="slot">' + thumb + '<span class="lab">' + esc(item.label) + "</span>" + badgeHTML + "</div>";
  }

  function faceHTML(tag, face) {
    return '<div class="face"><div class="face-tag">' + tag + '</div><div class="slots">' +
      slotHTML(face.left) + slotHTML(face.right) + "</div></div>";
  }

  function sheetHTML(sheet, idx, total) {
    return '<div class="sheet">' +
      '<div class="sheet-head"><b>第 ' + (idx + 1) + ' 张</b><span>共 ' + total + ' 张 · 左 / 右</span></div>' +
      '<div class="faces">' + faceHTML("正面", sheet.front) + faceHTML("背面", sheet.back) + "</div>" +
      "</div>";
  }


  /* ---------- 真实页面缩略图（pdf.js） ---------- */
  var thumbDoc = null, thumbName = "", thumbCache = {}, thumbPending = {},
      thumbChain = Promise.resolve(), thumbSeq = 0;

  if (window.pdfjsLib) {
    try {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.js";
    } catch (e) { /* 无法初始化 worker 时由主线索引渲染，不影响功能 */ }
  }

  function thumbKey(item) {
    return state.file ? state.file.name + "#" + state.pageCount + "@" + (item.side || "") + item.page : "";
  }

  /* 换文件时销毁旧文档并清空缓存 */
  function resetThumbs() {
    var seq = ++thumbSeq;
    thumbCache = {}; thumbPending = {}; thumbChain = Promise.resolve();
    if (thumbDoc) {
      try { thumbDoc.destroy(); } catch (e) {}
    }
    thumbDoc = null; thumbName = "";
    return seq;
  }

  function prepareThumbs() {
    resetThumbs();
    if (!window.pdfjsLib || !state.bytes || !state.pageCount) return;
    thumbName = state.file ? state.file.name : "";
    var seq = thumbSeq;
    var copy = state.bytes.slice();
    window.pdfjsLib.getDocument({ data: copy, isEvalSupported: false }).promise
      .then(function (doc) {
        if (seq !== thumbSeq) { try { doc.destroy(); } catch (e) {} return; }
        thumbDoc = doc;
        loadThumbs();
      })
      .catch(function () { /* 缩略图失败不影响拼版本身 */ });
  }

  /* 把某一页（或试卷半页）渲染成 dataURL */
  function renderThumb(item) {
    var doc = thumbDoc;
    if (!doc) return Promise.reject(new Error("no doc"));
    return doc.getPage(item.page + 1).then(function (page) {
      var vw = 340;
      var base = page.getViewport({ scale: 1 });
      var scale = vw / Math.max(base.width, base.height) || 1;
      var viewport = page.getViewport({ scale: scale });
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
        if (!item || item.type === "page") return canvas;
        /* 试卷半页：pdf.js 已按 /Rotate 得到视觉方向，直接按视觉左右裁切 */
        var half = document.createElement("canvas");
        var hw = Math.max(1, Math.round(canvas.width / 2));
        half.width = hw; half.height = canvas.height;
        var hctx = half.getContext("2d");
        hctx.fillStyle = "#fff";
        hctx.fillRect(0, 0, half.width, half.height);
        var sx = item.side === "right" ? canvas.width - hw : 0;
        hctx.drawImage(canvas, sx, 0, hw, canvas.height, 0, 0, hw, canvas.height);
        return half;
      });
    }).then(function (canvas) {
      return canvas.toDataURL("image/jpeg", 0.82);
    });
  }

  /* 串行加载当前可见槽位的缩略图 */
  function loadThumbs() {
    if (!thumbDoc || !state.plan) return;
    var items = [];
    var seen = {};
    state.plan.sheets.forEach(function (sheet) {
      ["front", "back"].forEach(function (f) {
        ["left", "right"].forEach(function (s) {
          var it = sheet[f][s];
          if (!it || (it.type !== "page" && it.type !== "half")) return;
          var key = thumbKey(it);
          if (seen[key]) return;
          seen[key] = 1;
          items.push({ item: it, key: key });
        });
      });
    });
    items.forEach(function (entry) {
      if (thumbCache[entry.key] || thumbPending[entry.key]) return;
      thumbPending[entry.key] = true;
      thumbChain = thumbChain.then(function () {
        if (!thumbDoc || thumbCache[entry.key]) { delete thumbPending[entry.key]; return; }
        return renderThumb(entry.item).then(function (url) {
          thumbCache[entry.key] = url;
          applyThumb(entry.key, url);
        }).catch(function () {}).then(function () {
          delete thumbPending[entry.key];
        });
      });
    });
    /* 已缓存的直接贴上 */
    items.forEach(function (entry) {
      if (thumbCache[entry.key]) applyThumb(entry.key, thumbCache[entry.key]);
    });
  }

  function applyThumb(key, url) {
    var parts = key.split("#");
    if (parts[0] !== (state.file ? state.file.name : "")) return;
    var imgs = document.querySelectorAll("img.thumb");
    for (var i = 0; i < imgs.length; i++) {
      var im = imgs[i];
      if (im.src) continue;
      var it = { page: parseInt(im.getAttribute("data-page"), 10), side: im.getAttribute("data-side") || "" };
      if (thumbKey(it) !== key) continue;
      im.onload = function () { this.classList.add("ok"); };
      im.src = url;
    }
  }

  function renderPlan() {
    var st = state.plan.stats;
    statsEl.innerHTML =
      '<div class="stat"><b>' + st.sourcePages + '</b><span>原件页数</span></div>' +
      '<div class="stat"><b>' + st.placed + '</b><span>拼入' + (state.mode === "exam" ? "半页" : "页数") + '</span></div>' +
      '<div class="stat"><b>' + st.pad + '</b><span>正文补白</span></div>' +
      '<div class="stat"><b>' + st.sheets + '</b><span>用纸张数</span></div>';

    var note = "";
    if (st.pad > 0) {
      note = "正文 " + st.content + (state.mode === "exam" ? " 个半页" : " 页") +
        "，骑马订每张纸正反共 4 页，需补 " + st.pad + " 页空白占满空位；补白不会增加纸张。正文为 4 的倍数时不会补白。";
    }
    padNote.hidden = !note;
    padNote.textContent = note;

    var sheets = state.plan.sheets;
    var visible = state.expand ? sheets : sheets.slice(0, 4);
    sheetList.innerHTML = visible.map(function (s, i) {
      return sheetHTML(s, i, sheets.length);
    }).join("");

    if (sheets.length > 4) {
      moreBtn.hidden = false;
      moreBtn.textContent = state.expand ? "收起预览" : "展开全部 " + sheets.length + " 张预览";
    } else {
      moreBtn.hidden = true;
    }

    loadThumbs();
  }

  function refreshBar() {
    if (state.busy) return;
    var title = "请先选择 PDF 文件";
    var sub = "全部处理都在本机完成，文件不会上传";
    if (state.file && state.error) {
      title = "当前设置无法生成拼版";
      sub = state.error;
    } else if (state.plan) {
      title = "将输出 " + state.plan.stats.sheets + " 张 A3 · 正反 " + (state.plan.stats.sheets * 2) + " 面";
      sub = state.mode === "exam" ? "双面打印后裁开装订" : "双面打印后沿中线装订";
    } else if (state.file && state.pageCount) {
      title = "正在计算拼版…";
      sub = "";
    }
    barMeta.innerHTML = "<b>" + esc(title) + "</b>" + esc(sub);
    var can = !!(state.plan && state.bytes && !state.error);
    dlBtn.disabled = !can;
    dlBtn.textContent = "下载横版 PDF";
  }

  function render() {
    fileChip.hidden = !state.file;
    uploadMsg.hidden = !(state.error && (!state.file || !state.pageCount));
    uploadMsg.textContent = uploadMsg.hidden ? "" : state.error;

    if (!state.file || !state.pageCount) {
      planCard.hidden = true;
      refreshBar();
      return;
    }

    planCard.hidden = false;
    var text = state.error || sizeWarning();
    msgEl.hidden = !text;
    if (text) {
      msgEl.className = "msg " + (state.error ? "err" : "warn");
      msgEl.textContent = text;
    }
    planWrap.hidden = !state.plan;
    if (state.plan) renderPlan();
    refreshBar();
  }

  function updateModeUI() {
    Array.prototype.forEach.call(modeSeg.querySelectorAll("button"), function (btn) {
      var on = btn.getAttribute("data-mode") === state.mode;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    modeHint.textContent = MODE_HINT[state.mode];
    switchHint.textContent = SWITCH_HINT[state.mode];
  }

  async function handleFile(file) {
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      state.file = null; state.bytes = null; state.pageCount = 0; state.plan = null;
      state.error = "请选择 PDF 格式的文件。";
      fileChip.hidden = true;
      render();
      return;
    }

    state.file = file;
    var seq = ++loadSeq;
    state.bytes = null; state.pageCount = 0; state.visual = null;
    state.plan = null; state.error = ""; state.expand = false;
    fileName.textContent = file.name;
    fileMeta.textContent = "正在读取…";
    fileChip.hidden = false;
    uploadMsg.hidden = true;
    dlBtn.disabled = true;
    planCard.hidden = true;

    try {
      var raw = await file.arrayBuffer();
      var buf = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
      var doc = await PDFDocument.load(buf, { updateMetadata: false });
      if (seq !== loadSeq) return;
      var count = doc.getPageCount();
      if (!count) throw new Error("PDF 中没有页面。");
      var p = doc.getPage(0);
      var size = p.getSize();
      var rot = (((p.getRotation().angle % 360) + 360) % 360);
      state.bytes = buf;
      state.pageCount = count;
      state.visual = rot % 180 ? { w: size.height, h: size.width } : { w: size.width, h: size.height };
    } catch (e) {
      if (seq !== loadSeq) return;
      state.bytes = null; state.pageCount = 0; state.visual = null;
      state.error = "无法读取该 PDF，文件可能已加密或损坏。";
    }

    fileMeta.textContent = state.pageCount
      ? state.pageCount + " 页 · " + describeSize(state.visual)
      : "读取失败";
    rebuild();
    if (state.pageCount) prepareThumbs();
  }

  async function download() {
    if (!state.plan || !state.bytes || state.busy) return;
    state.busy = true;
    state.error = "";
    dlBtn.disabled = true;
    dlBtn.textContent = "正在生成 0%";
    barMeta.innerHTML = "<b>正在生成拼版 PDF…</b>页数较多时需要几秒";
    setProgress(0);

    try {
      var res = await Booklet.compose(window.PDFLib, state.bytes, {
        mode: state.mode, cover: state.cover, backCover: state.backCover
      }, function (done, total) {
        var ratio = total ? done / total : 1;
        setProgress(ratio);
        dlBtn.textContent = "正在生成 " + Math.round(ratio * 100) + "%";
      });

      var blob = new Blob([res.bytes], { type: "application/pdf" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = outputName();
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (state.lastBlobUrl) {
        try { URL.revokeObjectURL(state.lastBlobUrl); } catch (e) {}
      }
      state.lastBlobUrl = url;

      setProgress(1);
      barMeta.innerHTML = "<b>已生成，正在下载…</b>共 " + res.plan.stats.sheets +
        " 张 A3，正反 " + (res.plan.stats.sheets * 2) + " 面";
    } catch (e) {
      state.error = "生成失败：" + (e && e.message ? e.message : "未知错误");
      setProgress(0);
      state.busy = false;
      render();
      return;
    }

    state.busy = false;
    dlBtn.textContent = "下载横版 PDF";
    setTimeout(refreshBar, 1600);
  }

  drop.addEventListener("click", function () { input.click(); });
  drop.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
  });
  changeBtn.addEventListener("click", function () { input.click(); });

  ["dragenter", "dragover"].forEach(function (t) {
    drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.add("over"); });
  });
  ["dragleave", "drop"].forEach(function (t) {
    drop.addEventListener(t, function (e) { e.preventDefault(); drop.classList.remove("over"); });
  });
  drop.addEventListener("drop", function (e) {
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  input.addEventListener("change", function () {
    var f = input.files && input.files[0];
    input.value = "";
    if (f) handleFile(f);
  });

  modeSeg.addEventListener("click", function (e) {
    var btn = e.target.closest ? e.target.closest("button[data-mode]") : null;
    if (!btn || btn.getAttribute("data-mode") === state.mode) return;
    state.mode = btn.getAttribute("data-mode");
    state.expand = false;
    updateModeUI();
    rebuild();
  });

  coverChk.addEventListener("change", function () {
    state.cover = coverChk.checked;
    rebuild();
  });
  backChk.addEventListener("change", function () {
    state.backCover = backChk.checked;
    rebuild();
  });

  moreBtn.addEventListener("click", function () {
    state.expand = !state.expand;
    renderPlan();
  });

  dlBtn.addEventListener("click", download);

  updateModeUI();
  render();
})();


