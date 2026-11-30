
/* 骑马订拼版核心逻辑（浏览器 / Node 通用） */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Booklet = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var A3_LANDSCAPE = { width: 1190.5511811023622, height: 841.8897637795277 };

  function buildItems(pageCount, options) {
    var mode = options && options.mode === "exam" ? "exam" : "booklet";
    var keepCover = !(options && options.cover === false);
    var keepBack = !(options && options.backCover === false);
    var coverSheet = keepCover || keepBack;
    var items = [];
    var i, start, end, srcPage, isLeft;

    if (mode === "exam") {
      start = keepCover ? 1 : 0;
      end = pageCount * 2 - (keepBack ? 2 : 1);
      for (i = start; i <= end; i++) {
        srcPage = Math.floor(i / 2);
        isLeft = i % 2 === 0;
        items.push({
          type: "half",
          page: srcPage,
          side: isLeft ? "left" : "right",
          label: "P" + (srcPage + 1) + (isLeft ? "左" : "右")
        });
      }
    } else {
      start = keepCover ? 1 : 0;
      end = pageCount - (keepBack ? 2 : 1);
      for (i = start; i <= end; i++) {
        items.push({ type: "page", page: i, label: "P" + (i + 1) });
      }
    }
    return { items: items, coverSheet: coverSheet, keepCover: keepCover, keepBack: keepBack };
  }

  function padItems(items) {
    var pad = (4 - (items.length % 4)) % 4;
    for (var i = 0; i < pad; i++) {
      items.push({ type: "blank", label: "空白" });
    }
    return pad;
  }

  function buildSheets(items) {
    var total = items.length;
    var count = total / 4;
    var sheets = [];
    for (var k = 0; k < count; k++) {
      sheets.push({
        index: k,
        front: { left: items[total - 1 - 2 * k], right: items[2 * k] },
        back: { left: items[2 * k + 1], right: items[total - 2 - 2 * k] }
      });
    }
    return sheets;
  }

  function buildPlan(pageCount, options) {
    var mode = options && options.mode === "exam" ? "exam" : "booklet";
    var bi = buildItems(pageCount, options);
    var items = bi.items;
    if (!items.length && !bi.coverSheet) {
      throw new Error("没有可参与拼版的页面，请检查封面/封底开关或原文件页数。");
    }
    var pad = padItems(items);
    var sheets = buildSheets(items);
    var placed = items.length - pad;

    if (bi.coverSheet) {
      var coverItem, backItem;
      if (mode === "exam") {
        var lastHalf = pageCount * 2 - 1;
        var lp = Math.floor(lastHalf / 2);
        var ll = lastHalf % 2 === 0;
        coverItem = bi.keepCover
          ? { type: "half", page: 0, side: "left", label: "P1左" }
          : { type: "blank", label: "空白" };
        backItem = bi.keepBack
          ? { type: "half", page: lp, side: ll ? "left" : "right", label: "P" + (lp + 1) + (ll ? "左" : "右") }
          : { type: "blank", label: "空白" };
      } else {
        coverItem = bi.keepCover
          ? { type: "page", page: 0, label: "P1" }
          : { type: "blank", label: "空白" };
        backItem = bi.keepBack
          ? { type: "page", page: pageCount - 1, label: "P" + pageCount }
          : { type: "blank", label: "空白" };
      }
      var blank = { type: "blank", label: "空白" };
      var cs = { front: { left: backItem, right: coverItem }, back: { left: blank, right: blank } };
      sheets.unshift(cs);
      placed += (bi.keepCover ? 1 : 0) + (bi.keepBack ? 1 : 0);
    }

    if (!sheets.length) {
      throw new Error("没有可参与拼版的页面，请检查封面/封底开关或原文件页数。");
    }

    var total = sheets.length * 4;
    return {
      mode: mode,
      items: items,
      sheets: sheets,
      stats: {
        sourcePages: pageCount,
        placed: placed,
        content: items.length - pad,
        pad: pad,
        blank: total - placed,
        total: total,
        sheets: sheets.length
      }
    };
  }

  /* 计算某一页（或其中一半）在未旋转坐标下的裁剪框、旋转角度与视觉尺寸 */
  function pieceGeometry(page, item) {
    var rot = (((page.getRotation().angle % 360) + 360) % 360);
    var box = page.getCropBox();
    var x = box.x, y = box.y, w = box.width, h = box.height;
    var bbox;

    if (!item || item.type === "page") {
      bbox = { left: x, bottom: y, right: x + w, top: y + h };
    } else if (rot === 0) {
      bbox = item.side === "left"
        ? { left: x, bottom: y, right: x + w / 2, top: y + h }
        : { left: x + w / 2, bottom: y, right: x + w, top: y + h };
    } else if (rot === 180) {
      bbox = item.side === "left"
        ? { left: x + w / 2, bottom: y, right: x + w, top: y + h }
        : { left: x, bottom: y, right: x + w / 2, top: y + h };
    } else if (rot === 90) {
      /* /Rotate 90 表示顺时针显示，视觉左半 = 原始坐标下半 */
      bbox = item.side === "left"
        ? { left: x, bottom: y, right: x + w, top: y + h / 2 }
        : { left: x, bottom: y + h / 2, right: x + w, top: y + h };
    } else {
      bbox = item.side === "left"
        ? { left: x, bottom: y + h / 2, right: x + w, top: y + h }
        : { left: x, bottom: y, right: x + w, top: y + h / 2 };
    }

    var bboxW = bbox.right - bbox.left;
    var bboxH = bbox.top - bbox.bottom;
    var swap = rot % 180 !== 0;
    return {
      bbox: bbox,
      rotation: (360 - rot) % 360,
      visualWidth: swap ? bboxH : bboxW,
      visualHeight: swap ? bboxW : bboxH
    };
  }

  async function compose(pdfLib, sourceBytes, options, onProgress) {
    var PDFDocument = pdfLib.PDFDocument;
    var degrees = pdfLib.degrees;

    var source = await PDFDocument.load(sourceBytes, { updateMetadata: false });
    var pageCount = source.getPageCount();
    var plan = buildPlan(pageCount, options);
    var out = await PDFDocument.create();
    var pageW = A3_LANDSCAPE.width;
    var pageH = A3_LANDSCAPE.height;
    var slotW = pageW / 2;
    var slotH = pageH;
    var sourcePages = source.getPages();
    var cache = {};

    async function getPiece(item) {
      if (!item || item.type === "blank") return null;
      var key = item.type === "half"
        ? "h" + item.page + "-" + item.side
        : "p" + item.page;
      if (!cache[key]) {
        var page = sourcePages[item.page];
        var geom = pieceGeometry(page, item);
        var embedded = await out.embedPage(page, geom.bbox);
        cache[key] = { embedded: embedded, geom: geom };
      }
      return cache[key];
    }

    async function drawSlot(target, item, offsetX) {
      var piece = await getPiece(item);
      if (!piece) return;
      var geom = piece.geom;
      var scale = Math.min(slotW / geom.visualWidth, slotH / geom.visualHeight);
      var drawW = geom.visualWidth * scale;
      var drawH = geom.visualHeight * scale;
      var cx = offsetX + (slotW - drawW) / 2;
      var cy = (slotH - drawH) / 2;
      var x, y;
      var rot = geom.rotation;
      var boxW = geom.bbox.right - geom.bbox.left;
      var boxH = geom.bbox.top - geom.bbox.bottom;

      if (rot === 90) {
        x = cx + drawW;
        y = cy;
      } else if (rot === 180) {
        x = cx + drawW;
        y = cy + drawH;
      } else if (rot === 270) {
        x = cx;
        y = cy + drawH;
      } else {
        x = cx;
        y = cy;
      }

      target.drawPage(piece.embedded, {
        x: x,
        y: y,
        width: boxW * scale,
        height: boxH * scale,
        rotate: degrees(rot)
      });
    }

    var totalOps = plan.sheets.length * 2;
    var done = 0;

    for (var k = 0; k < plan.sheets.length; k++) {
      var sheet = plan.sheets[k];

      var front = out.addPage([pageW, pageH]);
      await drawSlot(front, sheet.front.left, 0);
      await drawSlot(front, sheet.front.right, slotW);
      done++;
      if (onProgress) onProgress(done, totalOps);

      var back = out.addPage([pageW, pageH]);
      await drawSlot(back, sheet.back.left, 0);
      await drawSlot(back, sheet.back.right, slotW);
      done++;
      if (onProgress) onProgress(done, totalOps);
    }

    var bytes = await out.save();
    return { bytes: bytes, plan: plan, pageCount: pageCount };
  }

  return {
    A3_LANDSCAPE: A3_LANDSCAPE,
    buildPlan: buildPlan,
    compose: compose,
    pieceGeometry: pieceGeometry
  };
});


