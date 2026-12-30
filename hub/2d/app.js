/* Интерактивный 2D-план и развёртки стен дома DOMinGO FH-177.
 * Векторный SVG с фильтрами слоёв, размерами и мультитач-зумом.
 */
(function () {
  "use strict";

  var DATA = window.HOUSE_2D_DATA;
  if (!DATA) {
    document.getElementById("data-fallback").hidden = false;
    return;
  }

  var NS = "http://www.w3.org/2000/svg";
  var EL_COLOR = {
    switch: "#FACC15",
    socket: "#60A5FA",
    light: "#FEF08A",
    power_out: "#FB923C",
    low_voltage: "#C084FC",
    panel: "#22C55E",
    sensor: "#2DD4BF",
    outdoor: "#38BDF8",
  };
  var PL_COLOR = {
    cold: "#38BDF8",
    hot: "#EF4444",
    recirc: "#FB7185",
    sewer: "#F59E0B",
    riser: "#FBBF24",
    heating: "#FB923C",
    equipment: "#22C55E",
    sensor: "#2DD4BF",
  };
  var CAT_RU = {
    switch: "Выключатель",
    socket: "Розетка",
    light: "Свет",
    power_out: "Вывод техники",
    low_voltage: "Слаботочка",
    panel: "Щит",
    sensor: "Датчик",
    cold: "ХВС",
    hot: "ГВС",
    recirc: "Рециркуляция",
    sewer: "Канализация",
    riser: "Стояк",
    heating: "Отопление",
    equipment: "Оборудование",
  };
  var LAYER_DEFS = [
    { key: "dims", label: "Размеры и площади", color: "#94A3B8" },
    { key: "furniture", label: "Мебель и оборудование", color: "#8B95A7" },
    { key: "electric", label: "Электрика", color: "#60A5FA" },
    { key: "lights", label: "Свет", color: "#FEF08A" },
    { key: "cables", label: "Кабели", color: "#FACC15" },
    { key: "plumbing", label: "Сантехника и трубы", color: "#38BDF8" },
    { key: "heating", label: "Конвекторы и ТП", color: "#FB923C" },
  ];
  var PRESETS = {
    all: { dims: true, furniture: true, electric: true, lights: true, cables: false, plumbing: true, heating: true },
    electric: { dims: true, furniture: true, electric: true, lights: true, cables: true, plumbing: false, heating: false },
    plumbing: { dims: true, furniture: true, electric: false, lights: false, cables: false, plumbing: true, heating: true },
    furniture: { dims: true, furniture: true, electric: false, lights: false, cables: false, plumbing: false, heating: false },
  };

  // Индексы
  var roomsById = {};
  DATA.rooms.forEach(function (r) { roomsById[r.id] = r; });
  var furnByUid = {};
  DATA.furniture.forEach(function (f) { furnByUid[f.uid] = f; });
  var elById = {};
  DATA.electric.points.forEach(function (p) { elById[p.id] = p; });
  var panelById = {};
  DATA.electric.panels.forEach(function (pn) { panelById[pn.id] = pn; });
  var cabById = {};
  DATA.electric.cables.forEach(function (c) { cabById[c.id] = c; });
  var plById = {};
  DATA.plumbing.points.forEach(function (p) { plById[p.id] = p; });
  var pipeById = {};
  DATA.plumbing.pipes.forEach(function (p) { pipeById[p.id] = p; });
  var convById = {};
  DATA.plumbing.convectors.forEach(function (c) { convById[c.id] = c; });

  var state = {
    mode: "plan",      // "plan" | "elev"
    floor: 1,          // 1 | 2
    activeRoomId: "1.2",
    wall: "N",         // "N" | "E" | "S" | "W"
    layers: Object.assign({}, PRESETS.all),
    preset: "all",
    selected: null,    // { kind, id }
    search: "",
    vb: { x: -1200, y: -12400, w: 12000, h: 14000 },
  };

  var svg = document.getElementById("planSvg");
  var stage = document.getElementById("stage");
  var hoverTip = document.getElementById("hover-tip");
  var inspector = document.getElementById("inspector");

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS(NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (attrs[k] != null) el.setAttribute(k, String(attrs[k]));
      }
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  function fmtM(mm) { return (mm / 1000).toFixed(2).replace(".", ","); }
  function fmtCm(mm) { return Math.round(mm / 10) + " см"; }

  function isSelected(kind, id) {
    return state.selected && state.selected.kind === kind && state.selected.id === id;
  }

  // === ViewBox / Zoom / Pan ===
  function applyViewBox() {
    svg.setAttribute("viewBox", state.vb.x + " " + state.vb.y + " " + state.vb.w + " " + state.vb.h);
  }

  function fitBox(bx, by, bw, bh, padRatio) {
    var pad = padRatio != null ? padRatio : 0.1;
    var sw = Math.max(1, stage.clientWidth);
    var sh = Math.max(1, stage.clientHeight);
    var aspect = sw / sh;
    var tw = bw * (1 + pad * 2);
    var th = bh * (1 + pad * 2);
    if (tw / th > aspect) {
      th = tw / aspect;
    } else {
      tw = th * aspect;
    }
    state.vb = {
      x: bx + bw * 0.5 - tw * 0.5,
      y: by + bh * 0.5 - th * 0.5,
      w: tw,
      h: th,
    };
    applyViewBox();
  }

  function fitCurrent() {
    if (state.mode === "elev") {
      var r = roomsById[state.activeRoomId];
      var ev = r && r.elevations[state.wall];
      if (ev) {
        fitBox(-320, -(ev.heightMm + 360), ev.lengthMm + 640, ev.heightMm + 760, 0.08);
        return;
      }
    }
    if (state.floor === 1) {
      fitBox(-700, -11800, 10700, 14600, 0.06);
    } else {
      fitBox(-700, -11800, 10700, 12500, 0.06);
    }
  }

  function fitRoom(rid) {
    var r = roomsById[rid];
    if (!r) return;
    var b = r.bbox;
    fitBox(b[0], -b[3], b[2] - b[0], b[3] - b[1], 0.25);
  }

  function clientToSvg(cx, cy) {
    var rect = svg.getBoundingClientRect();
    return {
      x: state.vb.x + ((cx - rect.left) / Math.max(1, rect.width)) * state.vb.w,
      y: state.vb.y + ((cy - rect.top) / Math.max(1, rect.height)) * state.vb.h,
    };
  }

  function zoomAt(cx, cy, factor) {
    var pt = clientToSvg(cx, cy);
    var minW = state.mode === "elev" ? 600 : 1200;
    var maxW = 36000;
    var newW = Math.max(minW, Math.min(maxW, state.vb.w * factor));
    var realFactor = newW / state.vb.w;
    state.vb.x = pt.x - (pt.x - state.vb.x) * realFactor;
    state.vb.y = pt.y - (pt.y - state.vb.y) * realFactor;
    state.vb.w = newW;
    state.vb.h = state.vb.h * realFactor;
    applyViewBox();
  }

  function panByPx(dx, dy) {
    var rect = svg.getBoundingClientRect();
    state.vb.x -= (dx / Math.max(1, rect.width)) * state.vb.w;
    state.vb.y -= (dy / Math.max(1, rect.height)) * state.vb.h;
    applyViewBox();
  }

  // Управление мышью и мультитач-жестами (с блокировкой рывка при отрыве пальцев)
  var dragging = false, downX = 0, downY = 0, lastX = 0, lastY = 0, movedPx = 0;
  var multiTouchLock = false, lastMultiTouchEnd = 0, MULTITOUCH_COOLDOWN_MS = 220;
  var activeSingleId = null, touchDist = 0, touchMid = { x: 0, y: 0 };

  function resetTouch(cooldown) {
    multiTouchLock = false;
    dragging = false;
    activeSingleId = null;
    touchDist = 0;
    if (cooldown) lastMultiTouchEnd = performance.now();
  }

  stage.addEventListener("pointerdown", function (e) {
    if (e.pointerType === "touch") return;
    closePopovers();
    dragging = true;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    movedPx = 0;
  });
  window.addEventListener("pointermove", function (e) {
    if (e.pointerType === "touch") return;
    if (dragging) {
      var dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      movedPx += Math.hypot(dx, dy);
      panByPx(dx, dy);
      hoverTip.hidden = true;
    }
  });
  window.addEventListener("pointerup", function (e) {
    if (e.pointerType === "touch" || !dragging) return;
    dragging = false;
    if (movedPx < 6) {
      handleHitAtTarget(e.target);
    }
  });
  stage.addEventListener("wheel", function (e) {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 1.15 : 0.87);
  }, { passive: false });

  stage.addEventListener("touchstart", function (e) {
    closePopovers();
    var now = performance.now();
    if (e.touches.length >= 2) {
      multiTouchLock = true;
      lastMultiTouchEnd = now;
      activeSingleId = null;
      if (e.touches.length === 2) {
        var a = e.touches[0], b = e.touches[1];
        touchDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        touchMid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      }
    } else if (e.touches.length === 1) {
      var t = e.touches[0];
      lastX = downX = t.clientX;
      lastY = downY = t.clientY;
      movedPx = 0;
      activeSingleId = (multiTouchLock || now - lastMultiTouchEnd < MULTITOUCH_COOLDOWN_MS) ? null : t.identifier;
    }
  }, { passive: true });
  stage.addEventListener("touchmove", function (e) {
    e.preventDefault();
    var now = performance.now();
    if (e.touches.length >= 2) {
      multiTouchLock = true;
      lastMultiTouchEnd = now;
      activeSingleId = null;
      if (e.touches.length === 2) {
        var a = e.touches[0], b = e.touches[1];
        var d = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        var m = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
        if (touchDist > 1 && d > 1) {
          zoomAt(m.x, m.y, touchDist / d);
        }
        panByPx(m.x - touchMid.x, m.y - touchMid.y);
        touchDist = d; touchMid = m;
      }
    } else if (e.touches.length === 1) {
      var t = e.touches[0];
      if (multiTouchLock || now - lastMultiTouchEnd < MULTITOUCH_COOLDOWN_MS) {
        lastX = t.clientX; lastY = t.clientY;
        activeSingleId = null;
        return;
      }
      if (activeSingleId === null || activeSingleId !== t.identifier) {
        activeSingleId = t.identifier;
        lastX = t.clientX; lastY = t.clientY;
        return;
      }
      var dx = t.clientX - lastX, dy = t.clientY - lastY;
      lastX = t.clientX; lastY = t.clientY;
      movedPx += Math.hypot(dx, dy);
      panByPx(dx, dy);
    }
  }, { passive: false });
  stage.addEventListener("touchend", function (e) {
    var now = performance.now();
    if (e.touches.length === 0) {
      if (multiTouchLock) {
        multiTouchLock = false;
        lastMultiTouchEnd = now;
        touchDist = 0; activeSingleId = null;
        return;
      }
      if (movedPx < 8 && now - lastMultiTouchEnd >= MULTITOUCH_COOLDOWN_MS && e.changedTouches.length) {
        var ct = e.changedTouches[0];
        var el = document.elementFromPoint(ct.clientX, ct.clientY);
        handleHitAtTarget(el);
      }
      activeSingleId = null; touchDist = 0;
    } else if (e.touches.length === 1) {
      multiTouchLock = true;
      lastMultiTouchEnd = now;
      activeSingleId = null; touchDist = 0;
      lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
    }
  });
  stage.addEventListener("touchcancel", function () { resetTouch(true); });
  window.addEventListener("blur", function () { resetTouch(true); });

  function handleHitAtTarget(el) {
    while (el && el !== svg && el !== document.body) {
      if (el.getAttribute && el.getAttribute("data-hit-kind")) {
        selectItem(el.getAttribute("data-hit-kind"), el.getAttribute("data-hit-id"), false);
        return;
      }
      el = el.parentNode;
    }
  }

  function bindHover(el, kind, id) {
    el.setAttribute("data-hit-kind", kind);
    el.setAttribute("data-hit-id", id);
    el.addEventListener("pointerenter", function (e) {
      if (e.pointerType === "touch") return;
      var info = getItemTooltip(kind, id);
      if (!info) return;
      hoverTip.innerHTML = "<strong>" + esc(info.title) + "</strong>" + (info.sub ? "<span class='tip-sub'>" + esc(info.sub) + "</span>" : "");
      hoverTip.style.left = Math.min(e.clientX + 14, window.innerWidth - 270) + "px";
      hoverTip.style.top = Math.min(e.clientY + 14, window.innerHeight - 70) + "px";
      hoverTip.hidden = false;
    });
    el.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch" || hoverTip.hidden) return;
      hoverTip.style.left = Math.min(e.clientX + 14, window.innerWidth - 270) + "px";
      hoverTip.style.top = Math.min(e.clientY + 14, window.innerHeight - 70) + "px";
    });
    el.addEventListener("pointerleave", function () { hoverTip.hidden = true; });
  }

  function getItemTooltip(kind, id) {
    if (kind === "room") {
      var r = roomsById[id];
      return r ? { title: r.fullName, sub: r.areaM2.toFixed(2).replace(".", ",") + " м², потолок " + fmtCm(r.clearHeight) } : null;
    }
    if (kind === "furn") {
      var f = furnByUid[id];
      return f ? { title: f.name, sub: f.wMm + "×" + f.dMm + "×" + f.hMm + " мм" } : null;
    }
    if (kind === "elec") {
      var p = elById[id];
      return p ? { title: p.title, sub: p.id + (p.dims ? ", " + p.dims.heightLabel : "") } : null;
    }
    if (kind === "panel") {
      var pn = panelById[id];
      return pn ? { title: "Блок: " + pn.composition, sub: pn.pointIds.length + " шт., " + pn.dims.heightLabel } : null;
    }
    if (kind === "cable") {
      var c = cabById[id];
      return c ? { title: c.title, sub: c.cableSpec + ", ~" + c.lengthM + " м" } : null;
    }
    if (kind === "plumb") {
      var pp = plById[id];
      return pp ? { title: pp.title, sub: pp.id + ", " + pp.dims.heightLabel } : null;
    }
    if (kind === "pipe") {
      var pi = pipeById[id];
      return pi ? { title: pi.label, sub: "Ø" + pi.diameter + " мм, ~" + pi.lengthM + " м" } : null;
    }
    if (kind === "conv") {
      var cv = convById[id];
      return cv ? { title: "Конвектор " + cv.id, sub: cv.wMm + "×" + cv.dMm + " мм (" + cv.near + ")" } : null;
    }
    return null;
  }

  // === Отрисовка 2D-плана этажа ===
  function renderPlan() {
    svg.innerHTML = "";
    var fl = state.floor;
    var defs = svgEl("defs", {}, svg);
    var pat = svgEl("pattern", { id: "noUfhPat", width: "160", height: "160", patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
    svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 160, stroke: "rgba(148,163,184,0.32)", "stroke-width": 16 }, pat);

    var gRooms = svgEl("g", {}, svg);
    var gUfh = svgEl("g", {}, svg);
    var gWalls = svgEl("g", {}, svg);
    var gFurn = svgEl("g", {}, svg);
    var gConv = svgEl("g", {}, svg);
    var gPipes = svgEl("g", {}, svg);
    var gCables = svgEl("g", {}, svg);
    var gLights = svgEl("g", {}, svg);
    var gElec = svgEl("g", {}, svg);
    var gPlumb = svgEl("g", {}, svg);
    var gDims = svgEl("g", {}, svg);
    var gOverlay = svgEl("g", {}, svg);

    // 1. Комнаты (полигоны)
    DATA.rooms.filter(function (r) { return r.floor === fl; }).forEach(function (r) {
      if (!r.polygon || r.polygon.length < 3) return;
      var ptsStr = r.polygon.map(function (p) { return p[0] + "," + (-p[1]); }).join(" ");
      var isSel = isSelected("room", r.id) || (state.activeRoomId === r.id && !state.selected);
      var fillCol = r.id === "1.8" ? "#151820" : (r.id.endsWith(".5") || r.id.endsWith(".6") ? "#17212B" : "#1A1E26");
      var poly = svgEl("polygon", {
        points: ptsStr,
        fill: isSel ? "#252F41" : fillCol,
        stroke: isSel ? "#60A5FA" : "rgba(255,255,255,0.06)",
        "stroke-width": isSel ? 24 : 10,
        class: "svg-room",
      }, gRooms);
      bindHover(poly, "room", r.id);

      // Подпись комнаты и площади (единственные постоянные подписи при слое dims)
      if (state.layers.dims) {
        var cx = (r.bbox[0] + r.bbox[2]) * 0.5;
        var cy = -(r.bbox[1] + r.bbox[3]) * 0.5;
        var tName = svgEl("text", {
          x: cx, y: cy - 70,
          "text-anchor": "middle", "dominant-baseline": "middle",
          fill: "rgba(243,244,246,0.78)", "font-size": 195, "font-weight": 600,
          stroke: "rgba(15,17,22,0.88)", "stroke-width": 46, "stroke-linejoin": "round",
          style: "paint-order: stroke;",
          "pointer-events": "none",
        }, gDims);
        tName.textContent = r.shortName;
        if (r.areaM2 > 0) {
          var tArea = svgEl("text", {
            x: cx, y: cy + 165,
            "text-anchor": "middle", "dominant-baseline": "middle",
            fill: "rgba(176,184,198,0.86)", "font-size": 165,
            "font-family": "ui-monospace, Consolas, monospace",
            stroke: "rgba(15,17,22,0.88)", "stroke-width": 42, "stroke-linejoin": "round",
            style: "paint-order: stroke;",
            "pointer-events": "none",
          }, gDims);
          tArea.textContent = r.areaM2.toFixed(1).replace(".", ",") + " м²";
        }
      }
    });

    // 2. Зоны тёплого пола
    if (state.layers.heating) {
      DATA.plumbing.ufhZones.filter(function (z) { return z.floor === fl; }).forEach(function (z) {
        var b = z.bbox;
        svgEl("rect", {
          x: b[0], y: -b[3], width: b[2] - b[0], height: b[3] - b[1],
          fill: z.active ? "rgba(251,146,60,0.12)" : "url(#noUfhPat)",
          stroke: z.active ? "rgba(251,146,60,0.38)" : "rgba(148,163,184,0.38)",
          "stroke-width": 16,
          "stroke-dasharray": z.active ? "none" : "90 70",
          "pointer-events": "none",
        }, gUfh);
      });
    }

    // 3. Стены, колонны, окна, двери
    (DATA.floorWalls[fl] || []).forEach(function (w) {
      var b = w.bbox; // x0,y0,z0,x1,y1,z1
      var k = w.kind;
      if (k === "wall_top") return;
      var fill = k === "column" ? "#64748B" : (k === "glass" ? "#38BDF8" : (k === "door" ? "#D5DAE3" : (k === "frame" ? "#475569" : (k === "rail" ? "#93C5FD" : "#C8CDD6"))));
      var op = k === "glass" ? 0.55 : (k === "door" ? 0.5 : 0.92);
      svgEl("rect", {
        x: b[0], y: -b[4], width: Math.max(24, b[3] - b[0]), height: Math.max(24, b[4] - b[1]),
        fill: fill, "fill-opacity": op,
        "pointer-events": "none",
      }, gWalls);
    });

    // 4. Мебель и оборудование
    if (state.layers.furniture) {
      DATA.furniture.filter(function (f) { return f.floor === fl; }).forEach(function (f) {
        var b = f.bbox;
        var sel = isSelected("furn", f.uid);
        var fill = f.cat === "stair" ? "#6B5A45"
          : (f.cat === "sanitary" || f.cat === "shower" || f.cat === "tub") ? "#2C4C5F"
          : (f.cat === "appliance" || f.cat === "equipment") ? "#2A4352"
          : (f.cat === "bed" || f.cat === "sofa") ? "#34423C"
          : "#303642";
        var rect = svgEl("rect", {
          x: b[0], y: -b[3], width: Math.max(30, b[2] - b[0]), height: Math.max(30, b[3] - b[1]),
          fill: fill, "fill-opacity": sel ? 0.95 : 0.62,
          stroke: sel ? "#FFFFFF" : "rgba(226,232,240,0.28)",
          "stroke-width": sel ? 34 : 14,
          rx: 20, class: "svg-furn",
        }, gFurn);
        bindHover(rect, "furn", f.uid);
      });
    }

    // 5. Конвекторы КЗТО
    if (state.layers.heating) {
      DATA.plumbing.convectors.filter(function (cv) { return cv.floor === fl; }).forEach(function (cv) {
        var b = cv.bbox;
        var sel = isSelected("conv", cv.id);
        var rect = svgEl("rect", {
          x: b[0], y: -b[3], width: Math.max(60, b[2] - b[0]), height: Math.max(60, b[3] - b[1]),
          fill: sel ? "#FDBA74" : "rgba(251,146,60,0.65)",
          stroke: sel ? "#FFFFFF" : "#FDBA74",
          "stroke-width": sel ? 32 : 16,
          rx: 18, class: "svg-hit",
        }, gConv);
        bindHover(rect, "conv", cv.id);
      });
    }

    // 6. Трубы сантехники и отопления
    if (state.layers.plumbing || state.layers.heating) {
      DATA.plumbing.pipes.filter(function (pi) { return pi.floors.indexOf(fl) !== -1; }).forEach(function (pi) {
        var isHeat = pi.system === "heating";
        if (isHeat && !state.layers.heating) return;
        if (!isHeat && !state.layers.plumbing) return;
        var sel = isSelected("pipe", pi.id);
        var ptsStr = pi.pts2D.map(function (p) { return p[0] + "," + (-p[1]); }).join(" ");
        var col = sel ? "#FFFFFF" : (PL_COLOR[pi.system] || "#94A3B8");
        var sw = pi.diameter >= 100 ? 64 : (pi.diameter >= 50 ? 40 : 28);
        svgEl("polyline", {
          points: ptsStr, fill: "none", stroke: col,
          "stroke-width": sel ? sw + 28 : sw,
          "stroke-linecap": "round", "stroke-linejoin": "round",
          "stroke-opacity": sel ? 1 : 0.78, "pointer-events": "none",
        }, gPipes);
        var hit = svgEl("polyline", {
          points: ptsStr, fill: "none", stroke: "transparent",
          "stroke-width": Math.max(150, sw * 2.5), class: "svg-pipe",
        }, gPipes);
        bindHover(hit, "pipe", pi.id);
      });
    }

    // 7. Кабели электрики
    if (state.layers.cables || (state.selected && state.selected.kind === "cable")) {
      DATA.electric.cables.filter(function (c) { return c.floor === fl; }).forEach(function (c) {
        var sel = isSelected("cable", c.id);
        if (!state.layers.cables && !sel) return;
        var col = sel ? "#FFFFFF" : (c.kind === "light" ? "#FACC15" : (c.kind === "lv" ? "#C084FC" : (c.kind === "kzto" ? "#FB923C" : "#60A5FA")));
        c.polylines.forEach(function (plPts) {
          var ptsStr = plPts.map(function (p) { return p[0] + "," + (-p[1]); }).join(" ");
          svgEl("polyline", {
            points: ptsStr, fill: "none", stroke: col,
            "stroke-width": sel ? 52 : 24,
            "stroke-dasharray": c.kind === "light" ? "80 50" : "none",
            "stroke-opacity": sel ? 1 : 0.65, "pointer-events": "none",
          }, gCables);
          var hit = svgEl("polyline", {
            points: ptsStr, fill: "none", stroke: "transparent",
            "stroke-width": 130, class: "svg-cable",
          }, gCables);
          bindHover(hit, "cable", c.id);
        });
      });
    }

    // 8. Свет и LED-ленты
    if (state.layers.lights) {
      DATA.electric.points.filter(function (p) { return p.floor === fl && p.isLight; }).forEach(function (p) {
        var sel = isSelected("elec", p.id);
        var l2 = p.line2D;
        if (l2 && l2.length === 2 && Math.hypot(l2[1][0] - l2[0][0], l2[1][1] - l2[0][1]) > 180) {
          var ln = svgEl("line", {
            x1: l2[0][0], y1: -l2[0][1], x2: l2[1][0], y2: -l2[1][1],
            stroke: sel ? "#FFFFFF" : "#FEF08A",
            "stroke-width": sel ? 84 : 52, "stroke-linecap": "round",
            class: "svg-point",
          }, gLights);
          bindHover(ln, "elec", p.id);
          return;
        }
        var c = svgEl("circle", {
          cx: p.x, cy: -p.y, r: sel ? 115 : 82,
          fill: "#FEF08A", stroke: sel ? "#FFFFFF" : "#111318",
          "stroke-width": sel ? 34 : 18, class: "svg-point",
        }, gLights);
        bindHover(c, "elec", p.id);
      });
    }

    // 9. Электрика (отдельные точки + сгруппированные панели)
    if (state.layers.electric) {
      DATA.electric.points.filter(function (p) { return p.floor === fl && !p.isLight && !p.panelId; }).forEach(function (p) {
        var sel = isSelected("elec", p.id);
        var col = EL_COLOR[p.category] || "#60A5FA";
        var elShape;
        if (p.category === "switch") {
          elShape = svgEl("rect", {
            x: p.x - 85, y: -p.y - 85, width: 170, height: 170, rx: 28,
            fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 38 : 20, class: "svg-point",
          }, gElec);
        } else if (p.category === "panel") {
          elShape = svgEl("rect", {
            x: p.x - 135, y: -p.y - 110, width: 270, height: 220, rx: 28,
            fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 38 : 22, class: "svg-point",
          }, gElec);
        } else if (p.category === "sensor") {
          elShape = svgEl("polygon", {
            points: p.x + "," + (-p.y - 95) + " " + (p.x + 95) + "," + (-p.y) + " " + p.x + "," + (-p.y + 95) + " " + (p.x - 95) + "," + (-p.y),
            fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 36 : 18, class: "svg-point",
          }, gElec);
        } else {
          elShape = svgEl("circle", {
            cx: p.x, cy: -p.y, r: sel ? 105 : 78,
            fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 36 : 20, class: "svg-point",
          }, gElec);
        }
        bindHover(elShape, "elec", p.id);
      });

      DATA.electric.panels.filter(function (pn) { return pn.floor === fl; }).forEach(function (pn) {
        var sel = isSelected("panel", pn.id);
        var isVertWall = pn.wall === "W" || pn.wall === "E";
        var w = isVertWall ? 165 : Math.max(240, Math.min(420, pn.spanMm + 120));
        var h = isVertWall ? Math.max(240, Math.min(420, pn.spanMm + 120)) : 165;
        var g = svgEl("g", { class: "svg-point" }, gElec);
        svgEl("rect", {
          x: pn.x - w * 0.5, y: -pn.y - h * 0.5, width: w, height: h, rx: 40,
          fill: "#111827", stroke: sel ? "#FFFFFF" : (pn.hasVlad ? "#EF4444" : "#94A3B8"),
          "stroke-width": sel ? 42 : 24,
        }, g);
        var cnt = Math.min(pn.pointIds.length, 4);
        for (var i = 0; i < cnt; i++) {
          var m = elById[pn.pointIds[i]];
          var off = cnt > 1 ? ((i / (cnt - 1)) - 0.5) * ((isVertWall ? h : w) - 96) : 0;
          svgEl("circle", {
            cx: isVertWall ? pn.x : pn.x + off,
            cy: isVertWall ? -pn.y + off : -pn.y,
            r: 34, fill: (m && EL_COLOR[m.category]) || "#60A5FA",
          }, g);
        }
        bindHover(g, "panel", pn.id);
      });
    }

    // 10. Сантехточки
    if (state.layers.plumbing) {
      DATA.plumbing.points.filter(function (pp) { return pp.floor === fl && pp.category !== "heating"; }).forEach(function (pp) {
        var sel = isSelected("plumb", pp.id);
        var col = pp.decisionFlag ? "#EF4444" : (PL_COLOR[pp.category] || "#38BDF8");
        var shp = svgEl("circle", {
          cx: pp.x, cy: -pp.y, r: sel ? 105 : 74,
          fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 34 : 18,
          class: "svg-point",
        }, gPlumb);
        bindHover(shp, "plumb", pp.id);
      });
    }

    // 11. Общие габариты дома (при включённом слое размеров)
    if (state.layers.dims) {
      drawDimLineH(gDims, 0, 9250, -11480, "9 250 мм (внутр. ширина)", true);
      drawDimLineV(gDims, 9650, -11130, 0, "11 130 мм");
      // Компас-ориентир
      var comp = svgEl("text", {
        x: 4625, y: -11920, "text-anchor": "middle",
        fill: "rgba(142,149,163,0.7)", "font-size": 190, "pointer-events": "none",
      }, gDims);
      comp.textContent = "Запад (двор)";
    }

    // 12. Подсветка выбранного элемента и связей (выключатель <-> свет)
    if (state.selected && state.selected.kind === "elec") {
      var sp = elById[state.selected.id];
      if (sp && sp.floor === fl) {
        svgEl("circle", { cx: sp.x, cy: -sp.y, r: 190, fill: "none", stroke: "#FFFFFF", "stroke-width": 26, "pointer-events": "none" }, gOverlay);
        if (sp.switchInfo && sp.switchInfo.keys) {
          sp.switchInfo.keys.forEach(function (k) {
            var kCol = k.num === 1 ? "#FACC15" : "#22D3EE";
            (k.targetIds || []).forEach(function (tid) {
              var tp = elById[tid];
              if (!tp || tp.floor !== fl) return;
              drawArc2D(gOverlay, sp.x, -sp.y, tp.x, -tp.y, kCol, false);
            });
            (k.partnerSwitchIds || []).forEach(function (sid) {
              var ps = elById[sid];
              if (!ps || ps.floor !== fl) return;
              drawArc2D(gOverlay, sp.x, -sp.y, ps.x, -ps.y, "#FB923C", true);
            });
          });
        }
        if (sp.controlledBy && sp.controlledBy.length) {
          sp.controlledBy.forEach(function (cb) {
            var sw = elById[cb.switchId];
            if (!sw || sw.floor !== fl) return;
            drawArc2D(gOverlay, sp.x, -sp.y, sw.x, -sw.y, cb.keyNum === 1 ? "#FACC15" : "#22D3EE", false);
          });
        }
      }
    }
    if (state.selected && state.selected.kind === "panel") {
      var spn = panelById[state.selected.id];
      if (spn && spn.floor === fl) {
        svgEl("circle", { cx: spn.x, cy: -spn.y, r: 260, fill: "none", stroke: "#FFFFFF", "stroke-width": 28, "pointer-events": "none" }, gOverlay);
      }
    }
  }

  function drawArc2D(parent, x1, y1, x2, y2, color, dashed) {
    var mx = (x1 + x2) * 0.5;
    var my = (y1 + y2) * 0.5;
    var dx = x2 - x1, dy = y2 - y1;
    var len = Math.max(1, Math.hypot(dx, dy));
    var lift = Math.min(480, len * 0.16);
    var cx = mx - (dy / len) * lift;
    var cy = my + (dx / len) * lift;
    svgEl("path", {
      d: "M " + x1 + " " + y1 + " Q " + cx + " " + cy + " " + x2 + " " + y2,
      fill: "none", stroke: color, "stroke-width": 26,
      "stroke-dasharray": dashed ? "90 60" : "none",
      "stroke-opacity": 0.9, "pointer-events": "none",
    }, parent);
  }

  function drawDimLineH(parent, x0, x1, y, label, topText) {
    svgEl("line", { x1: x0, y1: y, x2: x1, y2: y, stroke: "rgba(148,163,184,0.45)", "stroke-width": 16, "pointer-events": "none" }, parent);
    svgEl("line", { x1: x0, y1: y - 70, x2: x0, y2: y + 70, stroke: "rgba(148,163,184,0.55)", "stroke-width": 16, "pointer-events": "none" }, parent);
    svgEl("line", { x1: x1, y1: y - 70, x2: x1, y2: y + 70, stroke: "rgba(148,163,184,0.55)", "stroke-width": 16, "pointer-events": "none" }, parent);
    var t = svgEl("text", {
      x: (x0 + x1) * 0.5, y: topText ? y - 95 : y + 175,
      "text-anchor": "middle", fill: "rgba(203,213,225,0.78)", "font-size": 175,
      "font-family": "ui-monospace, Consolas, monospace", "pointer-events": "none",
    }, parent);
    t.textContent = label;
  }

  function drawDimLineV(parent, x, y0, y1, label) {
    svgEl("line", { x1: x, y1: y0, x2: x, y2: y1, stroke: "rgba(148,163,184,0.45)", "stroke-width": 16, "pointer-events": "none" }, parent);
    svgEl("line", { x1: x - 70, y1: y0, x2: x + 70, y2: y0, stroke: "rgba(148,163,184,0.55)", "stroke-width": 16, "pointer-events": "none" }, parent);
    svgEl("line", { x1: x - 70, y1: y1, x2: x + 70, y2: y1, stroke: "rgba(148,163,184,0.55)", "stroke-width": 16, "pointer-events": "none" }, parent);
    var cy = (y0 + y1) * 0.5;
    var t = svgEl("text", {
      x: x + 115, y: cy, "text-anchor": "middle", "dominant-baseline": "middle",
      transform: "rotate(-90 " + (x + 115) + " " + cy + ")",
      fill: "rgba(203,213,225,0.78)", "font-size": 175,
      "font-family": "ui-monospace, Consolas, monospace", "pointer-events": "none",
    }, parent);
    t.textContent = label;
  }

  // === Отрисовка интерактивной развёртки стены ===
  function renderElevation() {
    svg.innerHTML = "";
    var r = roomsById[state.activeRoomId];
    if (!r) return;
    var ev = r.elevations[state.wall];
    if (!ev) return;

    var L = ev.lengthMm, H = ev.heightMm;
    var gGrid = svgEl("g", {}, svg);
    var gOp = svgEl("g", {}, svg);
    var gFurn = svgEl("g", {}, svg);
    var gPts = svgEl("g", {}, svg);
    var gOver = svgEl("g", {}, svg);

    // Стена
    svgEl("rect", { x: 0, y: -H, width: L, height: H, fill: "#1A1E26", stroke: "#475569", "stroke-width": 18 }, gGrid);

    // Горизонтальная сетка высот каждые 50 см
    for (var z = 500; z < H; z += 500) {
      svgEl("line", { x1: 0, y1: -z, x2: L, y2: -z, stroke: "rgba(255,255,255,0.06)", "stroke-width": 8, "stroke-dasharray": "40 40" }, gGrid);
      var zl = svgEl("text", { x: -45, y: -z, "text-anchor": "end", "dominant-baseline": "middle", fill: "#6E7686", "font-size": 95, "font-family": "ui-monospace, Consolas, monospace" }, gGrid);
      zl.textContent = (z / 10);
    }
    var fl0 = svgEl("text", { x: -45, y: 0, "text-anchor": "end", "dominant-baseline": "middle", fill: "#8E95A3", "font-size": 95, "font-family": "ui-monospace, Consolas, monospace" }, gGrid);
    fl0.textContent = "0";
    var hl = svgEl("text", { x: -45, y: -H, "text-anchor": "end", "dominant-baseline": "middle", fill: "#8E95A3", "font-size": 95, "font-family": "ui-monospace, Consolas, monospace" }, gGrid);
    hl.textContent = Math.round(H / 10);

    // Общая ширина и углы
    var lenStr = String(L).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
    drawDimLineH(gGrid, 0, L, 150, lenStr + " мм (" + ev.leftLabel + " → " + ev.rightLabel + ")", false);

    // Окна, двери, колонны
    ev.openings.forEach(function (op) {
      var fill = op.kind === "window" ? "rgba(56,189,248,0.22)" : (op.kind === "column" ? "rgba(100,116,139,0.55)" : "rgba(213,218,227,0.14)");
      var stroke = op.kind === "window" ? "#38BDF8" : (op.kind === "column" ? "#94A3B8" : "#CBD5E1");
      svgEl("rect", {
        x: op.u0, y: -op.z1, width: Math.max(20, op.u1 - op.u0), height: Math.max(20, op.z1 - op.z0),
        fill: fill, stroke: stroke, "stroke-width": 16,
      }, gOp);
      if (op.mark) {
        var mt = svgEl("text", {
          x: (op.u0 + op.u1) * 0.5, y: -(op.z0 + op.z1) * 0.5,
          "text-anchor": "middle", "dominant-baseline": "middle",
          fill: "rgba(243,244,246,0.6)", "font-size": 110, "pointer-events": "none",
        }, gOp);
        mt.textContent = op.mark;
      }
    });

    // Мебель вдоль этой стены
    if (state.layers.furniture) {
      ev.furniture.forEach(function (f) {
        var sel = isSelected("furn", f.uid);
        var rect = svgEl("rect", {
          x: f.u0, y: -f.z1, width: Math.max(30, f.u1 - f.u0), height: Math.max(30, f.z1 - f.z0),
          fill: "rgba(100,116,139,0.24)", stroke: sel ? "#FFFFFF" : "rgba(203,213,225,0.4)",
          "stroke-width": sel ? 20 : 10, rx: 16, class: "svg-furn",
        }, gFurn);
        bindHover(rect, "furn", f.uid);
      });
    }

    // Точки и панели на стене
    var selItem = null;
    ev.items.forEach(function (it) {
      if (it.kind === "panel" && !state.layers.electric) return;
      if (it.kind === "plumb" && !state.layers.plumbing) return;
      if (it.kind === "elec") {
        var pt = elById[it.id];
        if (!pt) return;
        if (pt.isLight && !state.layers.lights) return;
        if (!pt.isLight && !state.layers.electric) return;
      }

      var sel = isSelected(it.kind, it.id);
      if (sel) selItem = it;

      if (it.kind === "panel") {
        var pn = panelById[it.id];
        if (!pn) return;
        var pw = pn.orientation === "vertical" ? 130 : Math.max(200, Math.min(440, pn.spanMm + 110));
        var ph = pn.orientation === "vertical" ? Math.max(260, Math.min(520, pn.heightSpanMm + 110)) : 120;
        var gp = svgEl("g", { class: "svg-point" }, gPts);
        svgEl("rect", {
          x: it.u - pw * 0.5, y: -it.z - ph * 0.5, width: pw, height: ph, rx: 22,
          fill: "#111827", stroke: sel ? "#FFFFFF" : (pn.hasVlad ? "#EF4444" : "#94A3B8"),
          "stroke-width": sel ? 24 : 14,
        }, gp);
        var cnt = Math.min(pn.pointIds.length, 4);
        for (var i = 0; i < cnt; i++) {
          var m = elById[pn.pointIds[i]];
          var off = cnt > 1 ? ((i / (cnt - 1)) - 0.5) * ((pn.orientation === "vertical" ? ph : pw) - 70) : 0;
          svgEl("circle", {
            cx: pn.orientation === "vertical" ? it.u : it.u + off,
            cy: pn.orientation === "vertical" ? -it.z + off : -it.z,
            r: 22, fill: (m && EL_COLOR[m.category]) || "#60A5FA",
          }, gp);
        }
        bindHover(gp, "panel", it.id);
      } else if (it.kind === "elec") {
        var ep = elById[it.id];
        if (it.u0 != null && it.u1 != null) {
          var ln = svgEl("line", {
            x1: it.u0, y1: -it.z, x2: it.u1, y2: -it.z,
            stroke: sel ? "#FFFFFF" : "#FEF08A", "stroke-width": sel ? 48 : 32,
            "stroke-linecap": "round", class: "svg-point",
          }, gPts);
          bindHover(ln, "elec", it.id);
        } else {
          var col = EL_COLOR[ep.category] || "#60A5FA";
          var shp;
          if (ep.category === "switch") {
            shp = svgEl("rect", { x: it.u - 52, y: -it.z - 52, width: 104, height: 104, rx: 16, fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 22 : 12, class: "svg-point" }, gPts);
          } else if (ep.category === "panel") {
            shp = svgEl("rect", { x: it.u - 110, y: -it.z - 150, width: 220, height: 300, rx: 20, fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 22 : 12, class: "svg-point" }, gPts);
          } else {
            shp = svgEl("circle", { cx: it.u, cy: -it.z, r: sel ? 68 : 48, fill: col, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 22 : 12, class: "svg-point" }, gPts);
          }
          bindHover(shp, "elec", it.id);
        }
      } else if (it.kind === "plumb") {
        var pp = plById[it.id];
        if (!pp) return;
        var pcol = pp.decisionFlag ? "#EF4444" : (PL_COLOR[pp.category] || "#38BDF8");
        var ps = svgEl("circle", {
          cx: it.u, cy: -it.z, r: sel ? 66 : 46,
          fill: pcol, stroke: sel ? "#FFFFFF" : "#0B0C0F", "stroke-width": sel ? 22 : 12, class: "svg-point",
        }, gPts);
        bindHover(ps, "plumb", it.id);
      }
    });

    // Размерные линии ТОЛЬКО для выбранного элемента на развёртке
    if (selItem) {
      svgEl("circle", { cx: selItem.u, cy: -selItem.z, r: 96, fill: "none", stroke: "#FFFFFF", "stroke-width": 16, "pointer-events": "none" }, gOver);
      // Высота от пола
      svgEl("line", { x1: selItem.u, y1: -selItem.z, x2: selItem.u, y2: 0, stroke: "#FACC15", "stroke-width": 12, "stroke-dasharray": "36 24", "pointer-events": "none" }, gOver);
      var ht = svgEl("text", { x: selItem.u + 50, y: -selItem.z * 0.5, fill: "#FEF08A", "font-size": 100, "font-family": "ui-monospace, Consolas, monospace", "pointer-events": "none" }, gOver);
      ht.textContent = fmtCm(selItem.z);
      // До ближайшего угла
      var distL = selItem.u, distR = L - selItem.u;
      var ux = distL <= distR ? 0 : L;
      var dl = Math.min(distL, distR);
      svgEl("line", { x1: selItem.u, y1: -selItem.z, x2: ux, y2: -selItem.z, stroke: "#38BDF8", "stroke-width": 12, "stroke-dasharray": "36 24", "pointer-events": "none" }, gOver);
      var ut = svgEl("text", { x: (selItem.u + ux) * 0.5, y: -selItem.z - 55, "text-anchor": "middle", fill: "#BAE6FD", "font-size": 100, "font-family": "ui-monospace, Consolas, monospace", "pointer-events": "none" }, gOver);
      ut.textContent = fmtCm(dl);
    }
  }

  function renderCanvas() {
    if (state.mode === "elev") renderElevation();
    else renderPlan();
    syncTopbar();
  }

  // === Инспектор ===
  function renderInspector() {
    if (!state.selected) { inspector.hidden = true; return; }
    var k = state.selected.kind, id = state.selected.id;
    var h = [];

    if (k === "room") {
      var r = roomsById[id];
      if (!r) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + r.floor + " этаж</span><span class='insp-badge'>" + r.areaM2.toFixed(2).replace(".", ",") + " м²</span></div><h3 class='insp-title'>" + esc(r.fullName) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'>");
      h.push("<button class='insp-primary-btn' id='btn-open-elev'>Открыть развёртки стен</button>");
      var roomElCnt = DATA.electric.points.filter(function (p) { return p.roomId === r.id; }).length;
      h.push("<div class='insp-kv'><span class='insp-k'>Габарит</span><span class='insp-v'>" + r.widthMm + "×" + r.depthMm + " мм</span><span class='insp-k'>Потолок</span><span class='insp-v'>" + r.clearHeight + " мм</span><span class='insp-k'>Электрика</span><span class='insp-v'>" + roomElCnt + " точек</span></div>");
      if (r.summaryElec && r.summaryElec.logic) h.push("<div><div class='insp-lbl'>Электрика</div><div class='insp-val'>" + esc(r.summaryElec.logic) + "</div></div>");
      if (r.summaryPlumb && r.summaryPlumb.logic) h.push("<div><div class='insp-lbl'>Сантехника и тепло</div><div class='insp-val'>" + esc(r.summaryPlumb.logic) + "</div></div>");
      h.push("</div>");
    } else if (k === "furn") {
      var f = furnByUid[id];
      if (!f) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + esc(f.roomName) + "</span><span class='insp-badge'>Мебель</span></div><h3 class='insp-title'>" + esc(f.name) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'>");
      h.push("<div class='insp-kv'><span class='insp-k'>Код</span><span class='insp-v'>" + esc(f.id) + "</span><span class='insp-k'>Размеры</span><span class='insp-v'>" + f.wMm + "×" + f.dMm + "×" + f.hMm + " мм</span><span class='insp-k'>От пола</span><span class='insp-v'>" + f.z0 + " .. " + f.z1 + " мм</span></div>");
      if (f.note) h.push("<div><div class='insp-lbl'>Примечание</div><div class='insp-val'>" + esc(f.note) + "</div></div>");
      h.push("</div>");
    } else if (k === "panel") {
      var pn = panelById[id];
      if (!pn) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + esc(pn.roomName) + "</span><span class='insp-badge'>Блок (" + pn.pointIds.length + " шт.)</span>" + (pn.hasVlad ? "<span class='insp-badge is-warn'>Спросить Влада</span>" : "") + "</div><h3 class='insp-title'>" + esc(pn.composition) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'>");
      h.push("<div class='insp-loc'>" + esc(pn.dims.locationText) + "</div>");
      h.push("<div><div class='insp-lbl'>Состав блока</div><div class='insp-members'>");
      pn.pointIds.forEach(function (pid) {
        var m = elById[pid];
        if (!m) return;
        h.push("<button class='search-row' data-jump-kind='elec' data-jump-id='" + esc(m.id) + "'><i class='search-dot' style='background:" + (EL_COLOR[m.category] || "#60A5FA") + "'></i><span class='search-text'>" + esc(m.title) + "</span>" + (m.socketCount > 1 ? "<span class='insp-badge is-qty'>×" + m.socketCount + "</span>" : "") + "<span class='search-code'>" + esc(m.id) + "</span></button>");
      });
      h.push("</div></div></div>");
    } else if (k === "elec") {
      var p = elById[id];
      if (!p) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + esc(p.roomName) + "</span><span class='insp-badge'>" + esc(CAT_RU[p.category] || "Точка") + "</span>" + (p.socketCount > 1 ? "<span class='insp-badge is-qty'>×" + p.socketCount + "</span>" : "") + (p.vladFlag ? "<span class='insp-badge is-warn'>Спросить Влада</span>" : "") + "</div><h3 class='insp-title'>" + esc(p.title) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'>");
      if (p.panelId && panelById[p.panelId]) {
        h.push("<button class='insp-chip' data-jump-kind='panel' data-jump-id='" + esc(p.panelId) + "'>К панели: " + esc(panelById[p.panelId].shortLabel) + "</button>");
      }
      h.push("<div class='insp-loc'>" + esc(p.dims.locationText) + "</div>");
      if (p.vladFlag) h.push("<div class='insp-flag'><strong>" + esc(p.vladFlag.short) + "</strong>" + esc(p.vladFlag.stance || p.vladFlag.question || "") + "</div>");
      if (p.what) h.push("<div><div class='insp-lbl'>Что это</div><div class='insp-val'>" + esc(p.what) + "</div></div>");
      if (p.why) h.push("<div><div class='insp-lbl'>Почему здесь</div><div class='insp-val'>" + esc(p.why) + "</div></div>");
      if (p.switchInfo && p.switchInfo.keys && p.switchInfo.keys.length) {
        h.push("<div><div class='insp-lbl'>Управление</div><div class='insp-chips'>");
        p.switchInfo.keys.forEach(function (ky) {
          (ky.targetIds || []).slice(0, 8).forEach(function (tid) {
            h.push("<button class='insp-chip' data-jump-kind='elec' data-jump-id='" + esc(tid) + "'>" + esc(tid) + "</button>");
          });
        });
        h.push("</div></div>");
      }
      if (p.controlledBy && p.controlledBy.length) {
        h.push("<div><div class='insp-lbl'>Выключатели</div><div class='insp-chips'>");
        p.controlledBy.forEach(function (cb) {
          h.push("<button class='insp-chip' data-jump-kind='elec' data-jump-id='" + esc(cb.switchId) + "'>" + esc(cb.switchId) + " (кл." + cb.keyNum + ")</button>");
        });
        h.push("</div></div>");
      }
      var d = p.details || {};
      h.push("<div class='insp-kv'><span class='insp-k'>Код</span><span class='insp-v'>" + esc(p.id) + "</span>" + (d.group ? "<span class='insp-k'>Группа</span><span class='insp-v'>" + esc(d.group) + "</span>" : "") + (d.cable ? "<span class='insp-k'>Кабель</span><span class='insp-v'>" + esc(d.cable) + "</span>" : "") + (d.breaker ? "<span class='insp-k'>Автомат</span><span class='insp-v'>" + esc(d.breaker) + "</span>" : "") + "</div>");
      h.push("</div>");
    } else if (k === "cable") {
      var cb = cabById[id];
      if (!cb) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + cb.floor + " этаж</span><span class='insp-badge'>~" + cb.lengthM + " м</span></div><h3 class='insp-title'>" + esc(cb.title) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'><div class='insp-kv'><span class='insp-k'>Кабель</span><span class='insp-v'>" + esc(cb.cableSpec) + "</span><span class='insp-k'>Автомат</span><span class='insp-v'>" + esc(cb.breaker) + "</span></div><div class='insp-chips'>" + cb.pointIds.slice(0, 12).map(function (pid) { return "<button class='insp-chip' data-jump-kind='elec' data-jump-id='" + esc(pid) + "'>" + esc(pid) + "</button>"; }).join("") + "</div></div>");
    } else if (k === "plumb") {
      var pp = plById[id];
      if (!pp) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + esc(pp.roomId) + "</span><span class='insp-badge'>" + esc(CAT_RU[pp.category] || pp.category) + "</span>" + (pp.decisionFlag ? "<span class='insp-badge is-warn'>Решение</span>" : "") + "</div><h3 class='insp-title'>" + esc(pp.title) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'><div class='insp-loc'>" + esc(pp.where) + "</div>");
      if (pp.decisionFlag) h.push("<div class='insp-flag'><strong>" + esc(pp.decisionFlag.short) + "</strong>" + esc(pp.decisionFlag.stance) + "</div>");
      h.push("<div><div class='insp-lbl'>Что это</div><div class='insp-val'>" + esc(pp.what) + "</div></div>");
      h.push("<div><div class='insp-lbl'>Почему здесь</div><div class='insp-val'>" + esc(pp.why) + "</div></div>");
      h.push("<div class='insp-kv'><span class='insp-k'>Код</span><span class='insp-v'>" + esc(pp.id) + "</span><span class='insp-k'>Диаметр</span><span class='insp-v'>" + esc(pp.tech.diameter) + "</span><span class='insp-k'>Координаты</span><span class='insp-v'>" + pp.x + ", " + pp.y + ", " + pp.z + "</span></div></div>");
    } else if (k === "pipe") {
      var pi = pipeById[id];
      if (!pi) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>Ø" + pi.diameter + " мм</span><span class='insp-badge'>~" + pi.lengthM + " м</span></div><h3 class='insp-title'>" + esc(pi.label) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'><div class='insp-val'>" + esc(pi.desc) + "</div>" + (pi.slope ? "<div class='insp-kv'><span class='insp-k'>Уклон</span><span class='insp-v'>" + esc(pi.slope) + "</span></div>" : "") + "<div class='insp-chips'>" + pi.pointIds.map(function (pid) { return "<button class='insp-chip' data-jump-kind='plumb' data-jump-id='" + esc(pid) + "'>" + esc(pid) + "</button>"; }).join("") + "</div></div>");
    } else if (k === "conv") {
      var cv = convById[id];
      if (!cv) return;
      h.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-badge'>" + esc(cv.roomName) + "</span><span class='insp-badge'>Конвектор</span></div><h3 class='insp-title'>Конвектор " + esc(cv.id) + "</h3></div><button class='insp-close' id='insp-close'>×</button></div>");
      h.push("<div class='insp-body'><div class='insp-kv'><span class='insp-k'>Тип</span><span class='insp-v'>" + esc(cv.type) + "</span><span class='insp-k'>Габарит</span><span class='insp-v'>" + cv.wMm + "×" + cv.dMm + " мм</span><span class='insp-k'>У окна</span><span class='insp-v'>" + esc(cv.near) + "</span></div>" + (cv.note ? "<div class='insp-val'>" + esc(cv.note) + "</div>" : "") + "</div>");
    }

    inspector.innerHTML = h.join("");
    inspector.hidden = false;

    document.getElementById("insp-close").onclick = function () {
      state.selected = null;
      renderInspector();
      renderCanvas();
    };
    var openElevBtn = document.getElementById("btn-open-elev");
    if (openElevBtn) {
      openElevBtn.onclick = function () { openElevation(id); };
    }
    inspector.querySelectorAll("[data-jump-kind]").forEach(function (b) {
      b.onclick = function () { selectItem(b.getAttribute("data-jump-kind"), b.getAttribute("data-jump-id"), false); };
    });
  }

  // === Действия навигации ===
  function selectItem(kind, id, doFit) {
    if (kind === "room") {
      var r = roomsById[id];
      if (!r) return;
      state.activeRoomId = id;
      state.floor = r.floor;
      state.selected = { kind: "room", id: id };
      if (state.mode === "elev") {
        pickDefaultWall(r);
        fitCurrent();
      } else if (doFit) {
        fitRoom(id);
      }
    } else {
      state.selected = { kind: kind, id: id };
      var targetRoomId = null;
      if (kind === "elec" && elById[id]) targetRoomId = elById[id].roomId;
      else if (kind === "panel" && panelById[id]) targetRoomId = panelById[id].roomId;
      else if (kind === "plumb" && plById[id]) targetRoomId = plById[id].roomId;
      else if (kind === "furn" && furnByUid[id]) targetRoomId = furnByUid[id].roomId;
      else if (kind === "conv" && convById[id]) targetRoomId = convById[id].roomId;
      if (targetRoomId && roomsById[targetRoomId]) {
        state.activeRoomId = targetRoomId;
        state.floor = roomsById[targetRoomId].floor;
      }
      if (kind === "elec" && elById[id] && elById[id].isLight) state.layers.lights = true;
      if ((kind === "elec" || kind === "panel") && !(elById[id] && elById[id].isLight)) state.layers.electric = true;
      if (kind === "plumb") state.layers.plumbing = true;
      if (kind === "furn") state.layers.furniture = true;
      if (kind === "conv") state.layers.heating = true;
      if (kind === "cable") state.layers.cables = true;
      renderLayers();
    }
    if (window.innerWidth <= 900) document.body.classList.remove("sidebar-open");
    renderSidebar();
    renderCanvas();
    renderInspector();
  }

  function pickDefaultWall(r) {
    if (!r || !r.elevations) return;
    if (r.elevations[state.wall] && r.elevations[state.wall].count > 0) return;
    var best = "N", bestCnt = -1;
    ["N", "E", "S", "W"].forEach(function (w) {
      if (r.elevations[w] && r.elevations[w].count > bestCnt) {
        best = w; bestCnt = r.elevations[w].count;
      }
    });
    state.wall = best;
  }

  function openElevation(rid, wall) {
    var r = roomsById[rid || state.activeRoomId] || DATA.rooms[0];
    if (!r) return;
    state.activeRoomId = r.id;
    state.floor = r.floor;
    state.mode = "elev";
    if (wall && r.elevations[wall]) state.wall = wall;
    else pickDefaultWall(r);
    state.selected = null;
    if (window.innerWidth <= 900) document.body.classList.remove("sidebar-open");
    renderSidebar();
    renderCanvas();
    renderInspector();
    fitCurrent();
  }

  // === Слои и боковая панель ===
  function renderLayers() {
    ["layer-list", "layer-list-mobile"].forEach(function (cid) {
      var box = document.getElementById(cid);
      if (!box) return;
      box.innerHTML = LAYER_DEFS.map(function (ld) {
        return "<button type='button' class='layer-toggle" + (state.layers[ld.key] ? " on" : "") + "' data-layer='" + ld.key + "'>" +
          "<span class='layer-box'></span><span>" + esc(ld.label) + "</span>" +
          "<span class='layer-swatch' style='background:" + ld.color + "'></span></button>";
      }).join("");
      box.querySelectorAll("[data-layer]").forEach(function (b) {
        b.onclick = function () {
          var k = b.getAttribute("data-layer");
          state.layers[k] = !state.layers[k];
          state.preset = "";
          renderLayers();
          renderCanvas();
        };
      });
    });
    document.querySelectorAll("[data-preset]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-preset") === state.preset);
    });
  }

  function renderSidebar() {
    var box = document.getElementById("sb-content");
    var q = state.search.trim().toLowerCase();
    if (q) {
      var results = [];
      DATA.electric.points.forEach(function (p) {
        if ((p.id + " " + p.title + " " + p.roomId).toLowerCase().indexOf(q) !== -1) {
          results.push({ kind: "elec", id: p.id, title: p.title, code: p.roomId + " " + p.id, color: EL_COLOR[p.category] || "#60A5FA" });
        }
      });
      DATA.plumbing.points.forEach(function (p) {
        if ((p.id + " " + p.title + " " + p.roomId).toLowerCase().indexOf(q) !== -1) {
          results.push({ kind: "plumb", id: p.id, title: p.title, code: p.roomId + " " + p.id, color: PL_COLOR[p.category] || "#38BDF8" });
        }
      });
      DATA.furniture.forEach(function (f) {
        if ((f.id + " " + f.name + " " + f.roomId).toLowerCase().indexOf(q) !== -1) {
          results.push({ kind: "furn", id: f.uid, title: f.name, code: f.roomId, color: "#8E95A3" });
        }
      });
      box.innerHTML = results.length
        ? results.slice(0, 50).map(function (it) {
            return "<button type='button' class='search-row' data-s-kind='" + it.kind + "' data-s-id='" + esc(it.id) + "'>" +
              "<span class='search-dot' style='background:" + it.color + "'></span>" +
              "<span class='search-text'>" + esc(it.title) + "</span>" +
              "<span class='search-code'>" + esc(it.code) + "</span></button>";
          }).join("")
        : "<div style='padding:12px 8px;color:var(--muted);font-size:12.5px'>Ничего не найдено</div>";
      box.querySelectorAll("[data-s-kind]").forEach(function (b) {
        b.onclick = function () { selectItem(b.getAttribute("data-s-kind"), b.getAttribute("data-s-id"), false); };
      });
      return;
    }

    var h = [];
    [1, 2].forEach(function (fl) {
      h.push("<div class='sb-group-lbl'>" + fl + " этаж</div>");
      DATA.rooms.filter(function (r) { return r.floor === fl; }).forEach(function (r) {
        var act = state.activeRoomId === r.id;
        h.push("<button type='button' class='room-row" + (act ? " active" : "") + "' data-room-id='" + esc(r.id) + "'>" +
          "<span class='room-row-name'>" + esc(r.shortName) + "</span>" +
          "<span class='room-row-meta'>" + (r.areaM2 > 0 ? r.areaM2.toFixed(1).replace(".", ",") + " м²" : "") + "</span></button>");
      });
    });
    box.innerHTML = h.join("");
    box.querySelectorAll("[data-room-id]").forEach(function (b) {
      b.onclick = function () {
        var rid = b.getAttribute("data-room-id");
        if (state.mode === "elev") openElevation(rid);
        else selectItem("room", rid, true);
      };
    });
  }

  function syncTopbar() {
    document.querySelectorAll("[data-mode]").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-mode") === state.mode); });
    document.querySelectorAll("[data-floor]").forEach(function (b) { b.classList.toggle("active", Number(b.getAttribute("data-floor")) === state.floor); });
    document.getElementById("floor-group").hidden = (state.mode !== "plan");
    document.getElementById("wall-group").hidden = (state.mode !== "elev");
    var et = document.getElementById("elev-room-title");
    et.hidden = (state.mode !== "elev");
    if (state.mode === "elev" && roomsById[state.activeRoomId]) {
      var r = roomsById[state.activeRoomId];
      et.textContent = r.shortName;
      document.querySelectorAll("[data-wall]").forEach(function (b) {
        var w = b.getAttribute("data-wall");
        var ev = r.elevations[w];
        b.hidden = !ev;
        b.classList.toggle("active", w === state.wall);
        b.textContent = ev && ev.count ? (w + " (" + ev.count + ")") : w;
      });
    }
  }

  function closePopovers() {
    document.getElementById("layers-popover").hidden = true;
    document.getElementById("btn-layers-popover").classList.remove("active");
  }

  // Standalone link back to Hub (hidden when embedded in iframe)
  (function () {
    var back = document.getElementById("btn-back-hub");
    var inFrame = false;
    try { inFrame = (window.self !== window.top); } catch (e) { inFrame = true; }
    if (!inFrame) back.hidden = false;
  })();

  // События интерфейса
  document.querySelectorAll("[data-mode]").forEach(function (b) {
    b.onclick = function () {
      var m = b.getAttribute("data-mode");
      if (m === "elev") openElevation(state.activeRoomId);
      else {
        state.mode = "plan";
        state.selected = null;
        renderCanvas();
        renderInspector();
        fitCurrent();
      }
    };
  });
  document.querySelectorAll("[data-floor]").forEach(function (b) {
    b.onclick = function () {
      state.floor = Number(b.getAttribute("data-floor"));
      state.selected = null;
      renderSidebar();
      renderCanvas();
      renderInspector();
      fitCurrent();
    };
  });
  document.querySelectorAll("[data-wall]").forEach(function (b) {
    b.onclick = function () {
      state.wall = b.getAttribute("data-wall");
      state.selected = null;
      renderCanvas();
      renderInspector();
      fitCurrent();
    };
  });
  document.querySelectorAll("[data-preset]").forEach(function (b) {
    b.onclick = function () {
      var pr = b.getAttribute("data-preset");
      state.preset = pr;
      state.layers = Object.assign({}, PRESETS[pr]);
      renderLayers();
      renderCanvas();
    };
  });
  document.getElementById("btn-fit").onclick = fitCurrent;
  document.getElementById("btn-toggle-sidebar").onclick = function () {
    closePopovers();
    document.body.classList.toggle("sidebar-open");
  };
  document.getElementById("btn-layers-popover").onclick = function (e) {
    e.stopPropagation();
    document.body.classList.remove("sidebar-open");
    var pop = document.getElementById("layers-popover");
    pop.hidden = !pop.hidden;
    e.currentTarget.classList.toggle("active", !pop.hidden);
  };
  document.getElementById("search-input").addEventListener("input", function (e) {
    state.search = e.target.value;
    renderSidebar();
  });
  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { closePopovers(); document.body.classList.remove("sidebar-open"); }
  });
  window.addEventListener("resize", function () { fitCurrent(); });

  // Инициализация
  renderLayers();
  renderSidebar();
  renderCanvas();
  fitCurrent();

  window.__PLAN2D__ = {
    setFloor: function (fl) { state.floor = Number(fl); state.mode = "plan"; state.selected = null; renderSidebar(); renderCanvas(); renderInspector(); fitCurrent(); },
    setMode: function (m) { if (m === "elev") openElevation(state.activeRoomId); else { state.mode = "plan"; renderCanvas(); fitCurrent(); } },
    selectRoom: function (rid) { selectItem("room", rid, true); },
    openElevation: openElevation,
    setWall: function (w) { state.wall = w; renderCanvas(); fitCurrent(); },
    setLayer: function (k, v) { state.layers[k] = !!v; state.preset = ""; renderLayers(); renderCanvas(); },
    selectItem: selectItem,
    getState: function () { return { mode: state.mode, floor: state.floor, room: state.activeRoomId, wall: state.wall, selected: state.selected }; },
  };
})();
