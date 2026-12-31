/* Интерактивная 3D-модель электрики дома DOMinGO FH-177.
 * Работает без сборщика и сетевых запросов данных (в том числе через file://).
 */
(function () {
  "use strict";

  var DATA = window.HOUSE_ELEC_DATA;
  if (!DATA) {
    var fb = document.getElementById("webgl-fallback");
    document.getElementById("webgl-fallback-text").textContent = "Не найден data.js. Запустите tools/build_electric_3d_viewer.py.";
    fb.hidden = false;
    return;
  }
  var Notes = window.FH177Notes || null;
  var suppressContextEmit = false;

  // === Константы и координаты ===
  var MM = 0.001;
  var CAT_COLOR = {
    switch: 0xFACC15,
    socket: 0x60A5FA,
    light: 0xFEF08A,
    power_out: 0xFB923C,
    low_voltage: 0xC084FC,
    panel: 0x22C55E,
    sensor: 0x2DD4BF,
    outdoor: 0x38BDF8,
  };
  var CAT_HEX = {
    switch: "#FACC15",
    socket: "#60A5FA",
    light: "#FEF08A",
    power_out: "#FB923C",
    low_voltage: "#C084FC",
    panel: "#22C55E",
    sensor: "#2DD4BF",
    outdoor: "#38BDF8",
  };
  var CAT_LABEL = {
    switch: "Выключатели",
    socket: "Розетки",
    light: "Свет",
    power_out: "Выводы техники и КЗТО",
    low_voltage: "Интернет, ТВ, камеры",
    panel: "Щиты и безопасность",
    sensor: "Датчики",
    outdoor: "Вода (справочно)",
  };

  function to3D(xMm, yMm, zMm) {
    return new THREE.Vector3(xMm * MM, zMm * MM, -yMm * MM);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // === Индексы ===
  var roomsById = {};
  DATA.rooms.forEach(function (r) { roomsById[r.id] = r; });
  var pointsById = {};
  DATA.points.forEach(function (p) { pointsById[p.id] = p; });
  var cablesById = {};
  DATA.cables.forEach(function (c) { cablesById[c.id] = c; });
  var panelsList = Array.isArray(DATA.panels) ? DATA.panels : [];
  var panelsById = {};
  panelsList.forEach(function (pn) { panelsById[pn.id] = pn; });

  function getSocketCount(pt) {
    if (!pt || pt.isLight) return 0;
    if (typeof pt.socketCount === "number" && pt.socketCount >= 1) return pt.socketCount;
    var t = pt.rawType || "";
    if (t !== "socket" && t !== "socket2" && t !== "socket_usb" && t !== "socket_out" && t !== "floor_box") return 0;
    var note = ((pt.details && pt.details.rawNote) || "").toLowerCase();
    var m = note.match(/блок\s+на\s+(\d+)\s*розет/) || note.match(/(\d+)\s*(?:розетк|пост)/) || note.match(/[×xх]\s*(\d+)/);
    if (m) {
      var v = parseInt(m[1], 10);
      if (v >= 1 && v <= 8) return v;
    }
    if (note.indexOf("четверн") !== -1) return 4;
    if (note.indexOf("тройн") !== -1) return 3;
    if (note.indexOf("двойн") !== -1) return 2;
    return t === "socket2" ? 2 : 1;
  }

  function getSocketBadge(pt) {
    var cnt = getSocketCount(pt);
    return cnt > 1 ? ("×" + cnt) : "";
  }

  // === Состояние приложения ===
  var state = {
    floor: "1",           // "1" | "2" | "all" | "0"
    walls: "glass",       // "full" | "glass" | "low"
    showFurn: true,
    cableMode: "off",     // "off" | "active" | "all"
    vladOnly: false,
    sbTab: "rooms",       // "rooms" | "vlad"
    search: "",
    activeRoomId: null,
    selectedPointId: null,
    selectedPanelId: null,
    selectedCableId: null,
    selectedFurnUid: null,
    selectedStructId: null,
    selectedRoomInfoId: null,
    doneRooms: {},
  };

  try {
    var saved = localStorage.getItem("fh177_elec_done_rooms");
    if (saved) state.doneRooms = JSON.parse(saved) || {};
  } catch (e) {}

  function saveDone() {
    try { localStorage.setItem("fh177_elec_done_rooms", JSON.stringify(state.doneRooms)); } catch (e) {}
  }

  // === Инициализация Three.js ===
  var vp = document.getElementById("viewport");
  var labelsLayer = document.getElementById("labels-layer");
  var hoverTip = document.getElementById("hover-tip");

  var scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x14171E, 36, 95);

  var camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.08, 160);
  var renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputEncoding = THREE.sRGBEncoding;
  vp.appendChild(renderer.domElement);

  // Свет
  scene.add(new THREE.HemisphereLight(0xF5F7FA, 0x2B303C, 0.92));
  var sun = new THREE.DirectionalLight(0xFFF6E8, 0.72);
  sun.position.set(16, 22, 14);
  scene.add(sun);
  var fill = new THREE.DirectionalLight(0xC7D8F5, 0.36);
  fill.position.set(-14, 10, -18);
  scene.add(fill);

  // Сетка земли (отмостка)
  var grid = new THREE.GridHelper(34, 34, 0x2C3240, 0x202530);
  grid.position.set(4.6, -0.32, -5.5);
  scene.add(grid);

  // Группы сцены
  var gRooms = { 1: new THREE.Group(), 2: new THREE.Group(), 0: new THREE.Group() };
  var gWalls = { 1: [], 2: [], 0: [] };
  var gFurn = { 1: [], 2: [], 0: [] };
  var gFloors = {};  // roomId -> mesh
  var gPoints = new THREE.Group();
  var gPanels = new THREE.Group();
  var gCables = new THREE.Group();
  var gOverlay = new THREE.Group(); // размерные линии и дуги связей

  scene.add(gRooms[1]);
  scene.add(gRooms[2]);
  scene.add(gRooms[0]);
  scene.add(gPoints);
  scene.add(gPanels);
  scene.add(gCables);
  scene.add(gOverlay);

  var pointMeshes = [];      // hit meshes для raycaster
  var pointVisuals = {};     // pid -> { group, mainMesh, material, halo, baseColor, floor, roomId, isVlad, panelId, socketCount }
  var panelMeshes = [];      // hit meshes для панелей
  var panelVisuals = {};     // panelId -> { group, plateMesh, plateMat, accentMats, halo, panel }
  var cableObjects = {};     // cid -> { group, lineMeshes, hitMeshes, cable }
  var cableHitMeshes = [];
  var furnHitMeshes = [];
  var furnByUid = {};
  var structHitMeshes = [];
  var structById = {};
  var floorHitMeshes = [];
  var activeLabels = [];     // { el, pos3D }

  // === Вспомогательные функции геометрии ===
  function addEdgeOutline(mesh, color, opacity) {
    var eg = new THREE.EdgesGeometry(mesh.geometry, 28);
    var mat = new THREE.LineBasicMaterial({ color: color || 0x4A5160, transparent: opacity < 1, opacity: opacity || 0.38 });
    var lines = new THREE.LineSegments(eg, mat);
    mesh.add(lines);
  }

  function makeBoxMm(x0, y0, z0, x1, y1, z1, mat) {
    var w = Math.max(Math.abs(x1 - x0) * MM, 0.015);
    var h = Math.max(Math.abs(z1 - z0) * MM, 0.015);
    var d = Math.max(Math.abs(y1 - y0) * MM, 0.015);
    var cx = (x0 + x1) * 0.5 * MM;
    var cy = (z0 + z1) * 0.5 * MM;
    var cz = -(y0 + y1) * 0.5 * MM;
    var geo = new THREE.BoxGeometry(w, h, d);
    var mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(cx, cy, cz);
    return mesh;
  }

  // === Построение полов, стен, окон, дверей и мебели ===
  var wallMatFull = new THREE.MeshStandardMaterial({ color: 0xDFDDD6, roughness: 0.9, metalness: 0.02 });
  var wallMatGlass = new THREE.MeshStandardMaterial({ color: 0xD8D8D2, roughness: 0.7, metalness: 0.02, transparent: true, opacity: 0.32, depthWrite: false });
  var colMat = new THREE.MeshStandardMaterial({ color: 0x7A8291, roughness: 0.85, metalness: 0.08 });
  var glassWinMat = new THREE.MeshPhysicalMaterial({ color: 0x7DD3FC, transparent: true, opacity: 0.24, roughness: 0.1, depthWrite: false });
  var frameMat = new THREE.MeshStandardMaterial({ color: 0x4E3A2A, roughness: 0.65 });
  var doorMat = new THREE.MeshStandardMaterial({ color: 0xECEBE7, roughness: 0.7, transparent: true, opacity: 0.45, depthWrite: false });
  var groundMat = new THREE.MeshStandardMaterial({ color: 0x1E232D, roughness: 0.96, side: THREE.DoubleSide });

  // Уличная оболочка и отмостка
  (function buildOutdoorShell() {
    var otm = makeBoxMm(-1425, -1425, DATA.meta.zOutdoorF1 - 40, 10675, 12555, DATA.meta.zOutdoorF1, groundMat);
    addEdgeOutline(otm, 0x3D4657, 0.55);
    gRooms[0].add(otm);

    // Крыльцо (площадка 2380x1740)
    var porch = makeBoxMm(3425, -2125, DATA.meta.zOutdoorF1, 5825, -425, 0, new THREE.MeshStandardMaterial({ color: 0x3A3F4B, roughness: 0.9 }));
    addEdgeOutline(porch, 0x626C80, 0.55);
    gRooms[0].add(porch);

    // Контур дома снаружи (только в режиме Улица)
    var shell = makeBoxMm(-425, -425, DATA.meta.zOutdoorF1, 9675, 11555, DATA.meta.zOutdoorF1 + 6450,
      new THREE.MeshStandardMaterial({ color: 0xC8C4BC, roughness: 0.9, transparent: true, opacity: 0.42, depthWrite: false }));
    addEdgeOutline(shell, 0xE2E0DA, 0.45);
    gRooms[0].add(shell);
  })();

  // Единые бездублевые стены 1 и 2 этажей из DATA.floorWalls
  var railMat = new THREE.MeshStandardMaterial({ color: 0x93C5FD, roughness: 0.25, transparent: true, opacity: 0.45, depthWrite: false });
  [1, 2].forEach(function (fl) {
    var list = (DATA.floorWalls && DATA.floorWalls[fl]) || [];
    var fGrp = gRooms[fl];
    list.forEach(function (seg) {
      var b = seg.bbox;
      var k = seg.kind;
      var mat = k === "column" ? colMat
              : k === "glass" ? glassWinMat
              : k === "frame" ? frameMat
              : k === "door" ? doorMat
              : k === "rail" ? railMat
              : wallMatGlass;
      var m = makeBoxMm(b[0], b[1], b[2], b[3], b[4], b[5], mat);
      var edgeCol = k === "glass" ? 0x7DD3FC : (k === "column" ? 0x9CA3AF : (k === "door" ? 0xCBD5E1 : (k === "rail" ? 0x60A5FA : 0x8F96A3)));
      var edgeOp = k === "glass" ? 0.55 : (k === "frame" ? 0.2 : 0.30);
      addEdgeOutline(m, edgeCol, edgeOp);
      fGrp.add(m);
      if (seg.id && (k === "glass" || k === "door" || k === "opening" || k === "wall" || k === "column")) {
        var sk = k === "glass" ? "window" : (k === "door" ? "door" : (k === "opening" ? "opening" : "wall"));
        var sRec = { id: seg.id, kind: sk, rawKind: k, mark: seg.mark || "", bbox: b, floor: fl };
        structById[seg.id] = sRec;
        m.userData = { kind: sk, id: seg.id };
        structHitMeshes.push(m);
        if (k === "opening") {
          m.material = new THREE.MeshBasicMaterial({ visible: false });
        }
      }
      if (k === "wall" || k === "wall_top" || k === "glass" || k === "door" || k === "opening") {
        gWalls[fl].push({
          mesh: m, z0: b[2], h: Math.max(b[5] - b[2], 1),
          isWall: (k === "wall" || k === "wall_top"),
          isTop: (k === "wall_top"),
          isGlass: (k === "glass" || k === "door"),
        });
      }
    });
  });

  DATA.rooms.forEach(function (room) {
    if (room.floor === 0) return;
    var fGrp = gRooms[room.floor];
    var z0 = room.zBase;

    // 1. Пол комнаты из polygon (в холле 2.7 с реальным вырезом проёма лестницы!)
    if (room.polygon && room.polygon.length >= 3) {
      var shape = new THREE.Shape();
      if (room.id === "2.7") {
        // Реальная площадка пола 2.7 без шахты лестницы (X=0..3250, Y=3540..5725)
        var p27 = [[3250, 3540], [5345, 3540], [5345, 5975], [6130, 5975], [6130, 7084], [3130, 7084], [3130, 5975], [3925, 5975], [3925, 5725], [3250, 5725]];
        p27.forEach(function (pt, idx) {
          if (idx === 0) shape.moveTo(pt[0] * MM, pt[1] * MM);
          else shape.lineTo(pt[0] * MM, pt[1] * MM);
        });
        shape.closePath();
      } else {
        room.polygon.forEach(function (pt, idx) {
          var sx = pt[0] * MM;
          var sy = pt[1] * MM;
          if (idx === 0) shape.moveTo(sx, sy);
          else shape.lineTo(sx, sy);
        });
        shape.closePath();
      }
      var fGeo = new THREE.ShapeGeometry(shape);
      var fMat = new THREE.MeshStandardMaterial({
        color: room.id === "1.5" ? 0x2F3542 : (room.id.endsWith(".6") || room.id.endsWith(".5") ? 0x2A3642 : 0x292D36),
        roughness: 0.92,
        metalness: 0.02,
        side: THREE.DoubleSide,
      });
      var fMesh = new THREE.Mesh(fGeo, fMat);
      fMesh.rotation.x = -Math.PI / 2;
      fMesh.position.y = z0 * MM;
      fMesh.userData = { kind: "room", id: room.id, roomId: room.id };
      fGrp.add(fMesh);
      gFloors[room.id] = fMesh;
      floorHitMeshes.push(fMesh);
    }

    // 2. Мебель и оборудование
    (room.furniture || []).forEach(function (it, fIdx) {
      var bb = it.bbox;
      if (!bb || bb.length < 4) return;
      var col = 0x566074;
      var op = 0.55;
      var cat = it.cat || "";
      if (cat === "stair") { col = 0x9C8468; op = 0.72; }
      else if (cat === "storage") { col = 0x6B7280; op = 0.28; }
      else if (cat === "appliance" || cat === "equipment") { col = 0x4A6375; op = 0.68; }
      else if (cat === "tall" || cat === "base" || cat === "upper") { col = 0x6E6659; op = 0.52; }
      else if (cat === "sanitary" || cat === "shower" || cat === "tub") { col = 0x7BA2B8; op = 0.58; }
      else if (cat === "bed" || cat === "sofa") { col = 0x66736A; op = 0.58; }

      var fUid = it.uid || (room.id + ":" + (it.id || fIdx));
      var fRec = {
        uid: fUid, id: it.id || ("F" + (fIdx + 1)), roomId: room.id, roomName: room.fullName,
        floor: room.floor, cat: cat, name: it.name || it.id || "Элемент",
        bbox: bb, z0: it.z0 || 0, z1: it.z1 || 800, note: it.note || "",
        wMm: it.wMm || Math.abs(bb[2] - bb[0]), dMm: it.dMm || Math.abs(bb[3] - bb[1]), hMm: it.hMm || Math.max(0, (it.z1 || 800) - (it.z0 || 0)),
      };
      furnByUid[fUid] = fRec;

      var fm = makeBoxMm(bb[0], bb[1], z0 + it.z0, bb[2], bb[3], z0 + Math.max(it.z1, it.z0 + 40),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.78, transparent: true, opacity: op, depthWrite: op > 0.65 }));
      addEdgeOutline(fm, 0xCBD5E1, 0.16);
      fm.userData = { kind: "furn", id: fUid };
      fGrp.add(fm);
      gFurn[room.floor].push(fm);
      furnHitMeshes.push(fm);
    });
  });

  // === Построение 3D-маркеров точек ===
  function isWallAlongY(w) {
    return w === "W" || w === "E";
  }

  DATA.points.forEach(function (pt) {
    var grp = new THREE.Group();
    var colHex = CAT_COLOR[pt.category] || 0xFFFFFF;
    var isVlad = !!pt.vladFlag;
    var sockCnt = getSocketCount(pt);
    var baseMat = new THREE.MeshStandardMaterial({
      color: colHex,
      emissive: colHex,
      emissiveIntensity: pt.category === "light" ? 0.55 : 0.22,
      roughness: 0.35,
      metalness: 0.15,
    });

    var isLineSeg = pt.line2D && pt.line2D.length === 2 && (Math.hypot(pt.line2D[1][0] - pt.line2D[0][0], pt.line2D[1][1] - pt.line2D[0][1]) > 180);
    var mainMesh;
    var hitGeo;
    if (isLineSeg) {
      // LED-лента или линейный подвес: строго по центру отрезка [a, b]
      var a = pt.line2D[0], b = pt.line2D[1];
      var midX = (a[0] + b[0]) * 0.5;
      var midY = (a[1] + b[1]) * 0.5;
      pt.x = midX;
      pt.y = midY;
      var lenM = Math.hypot(b[0] - a[0], b[1] - a[1]) * MM;
      var geoL = new THREE.BoxGeometry(Math.max(lenM, 0.2), 0.055, 0.055);
      mainMesh = new THREE.Mesh(geoL, baseMat);
      var ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      mainMesh.rotation.y = ang;
      hitGeo = new THREE.BoxGeometry(Math.max(lenM, 0.35), 0.28, 0.28);
      var hm = new THREE.Mesh(hitGeo, new THREE.MeshBasicMaterial({ visible: false }));
      hm.rotation.y = ang;
      hm.userData = { pointId: pt.id };
      grp.add(hm);
      pointMeshes.push(hm);
    } else if (pt.category === "switch") {
      mainMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.075), baseMat);
      if (isWallAlongY(pt.wall)) mainMesh.rotation.y = Math.PI / 2;
    } else if (pt.category === "panel") {
      mainMesh = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.14), baseMat);
      if (isWallAlongY(pt.wall)) mainMesh.rotation.y = Math.PI / 2;
    } else if (pt.category === "light") {
      mainMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 18), baseMat);
    } else if (pt.category === "socket" && sockCnt > 1) {
      // Многопостовая розетка: плашка + несколько гнёзд рядом
      var gangGroup = new THREE.Group();
      var spacing = 0.115;
      var plateW = Math.max(0.22, sockCnt * spacing + 0.05);
      var plateMat = new THREE.MeshStandardMaterial({ color: 0x1E293B, roughness: 0.6, metalness: 0.2 });
      var plate = new THREE.Mesh(new THREE.BoxGeometry(plateW, 0.14, 0.045), plateMat);
      gangGroup.add(plate);
      var cGeo = new THREE.CylinderGeometry(0.044, 0.044, 0.065, 14);
      for (var gi = 0; gi < Math.min(sockCnt, 4); gi++) {
        var gx = (gi - (Math.min(sockCnt, 4) - 1) * 0.5) * spacing;
        var cm = new THREE.Mesh(cGeo, baseMat);
        cm.rotation.x = Math.PI / 2;
        cm.position.set(gx, 0, 0.015);
        gangGroup.add(cm);
      }
      if (isWallAlongY(pt.wall)) gangGroup.rotation.y = Math.PI / 2;
      mainMesh = gangGroup;
    } else if (pt.category === "socket") {
      mainMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.075, 16), baseMat);
      mainMesh.rotation.x = Math.PI / 2;
      if (isWallAlongY(pt.wall)) mainMesh.rotation.z = Math.PI / 2;
    } else {
      mainMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.095, 1), baseMat);
    }

    grp.position.copy(to3D(pt.x, pt.y, pt.zAbs));
    grp.add(mainMesh);

    // Обычный невидимый хитбокс для удобного клика/тапа
    if (!isLineSeg) {
      var hit = new THREE.Mesh(new THREE.SphereGeometry(sockCnt > 1 ? 0.24 : 0.21, 10, 10), new THREE.MeshBasicMaterial({ visible: false }));
      hit.userData = { pointId: pt.id };
      grp.add(hit);
      pointMeshes.push(hit);
    }

    // Кольцо-ореол для точек с вопросом Владу
    var halo = null;
    if (isVlad) {
      halo = new THREE.Mesh(
        new THREE.RingGeometry(0.15, 0.21, 24),
        new THREE.MeshBasicMaterial({ color: 0xEF4444, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      grp.add(halo);
    }

    gPoints.add(grp);
    pointVisuals[pt.id] = {
      group: grp,
      mainMesh: mainMesh,
      material: baseMat,
      halo: halo,
      baseColor: colHex,
      floor: pt.floor,
      roomId: pt.roomId,
      isVlad: isVlad,
      panelId: pt.panelId || null,
      socketCount: sockCnt,
    };
  });

  // === Единые маркеры настенных панелей (группировка близких точек в одной рамке) ===
  panelsList.forEach(function (pn) {
    var grp = new THREE.Group();
    grp.position.copy(to3D(pn.x, pn.y, pn.zAbs));

    var isVert = pn.orientation === "vertical";
    var plateW = isVert ? 0.24 : Math.max(0.32, Math.min(0.68, pn.spanMm * MM + 0.18));
    var plateH = isVert ? Math.max(0.38, Math.min(0.58, pn.heightSpanMm * MM + 0.18)) : 0.21;
    var plateMat = new THREE.MeshStandardMaterial({
      color: 0x161B24,
      emissive: pn.hasVlad ? 0x7F1D1D : 0x0F172A,
      emissiveIntensity: pn.hasVlad ? 0.45 : 0.35,
      roughness: 0.42,
      metalness: 0.25,
    });
    var plate = new THREE.Mesh(new THREE.BoxGeometry(plateW, plateH, 0.06), plateMat);
    var edgeGeo = new THREE.EdgesGeometry(plate.geometry);
    var edgeMat = new THREE.LineBasicMaterial({ color: pn.hasVlad ? 0xEF4444 : 0x94A3B8, transparent: true, opacity: 0.92 });
    plate.add(new THREE.LineSegments(edgeGeo, edgeMat));
    grp.add(plate);

    var members = (pn.pointIds || []).map(function (id) { return pointsById[id]; }).filter(Boolean);
    var accentMats = [];
    members.forEach(function (m, idx) {
      var mCol = CAT_COLOR[m.category] || 0xF8FAFC;
      var mMat = new THREE.MeshStandardMaterial({ color: mCol, emissive: mCol, emissiveIntensity: 0.5, roughness: 0.3 });
      accentMats.push(mMat);
      var dot = new THREE.Mesh(
        m.category === "switch" ? new THREE.BoxGeometry(0.085, 0.085, 0.04) : new THREE.CylinderGeometry(0.046, 0.046, 0.045, 14),
        mMat
      );
      if (m.category !== "switch") dot.rotation.x = Math.PI / 2;
      var spanStep = isVert ? (plateH - 0.14) : (plateW - 0.14);
      var off = members.length > 1 ? ((idx / (members.length - 1)) - 0.5) * spanStep : 0;
      if (isVert) dot.position.set(0, off, 0.032);
      else dot.position.set(off, 0, 0.032);
      grp.add(dot);
    });

    if (isWallAlongY(pn.wall)) grp.rotation.y = Math.PI / 2;

    var hitWrap = new THREE.Mesh(new THREE.SphereGeometry(Math.max(plateW, plateH) * 0.5 + 0.1, 10, 10), new THREE.MeshBasicMaterial({ visible: false }));
    hitWrap.userData = { panelId: pn.id };
    grp.add(hitWrap);
    panelMeshes.push(hitWrap);

    var halo = null;
    if (pn.hasVlad) {
      halo = new THREE.Mesh(
        new THREE.RingGeometry(Math.max(plateW, plateH) * 0.52, Math.max(plateW, plateH) * 0.52 + 0.055, 28),
        new THREE.MeshBasicMaterial({ color: 0xEF4444, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      grp.add(halo);
    }

    gPanels.add(grp);
    panelVisuals[pn.id] = {
      group: grp,
      plateMesh: plate,
      plateMat: plateMat,
      edgeMat: edgeMat,
      accentMats: accentMats,
      halo: halo,
      panel: pn,
    };
  });

  // === Построение 3D-трасс кабелей ===
  function cableColor(kind) {
    if (kind === "light") return 0xFACC15;
    if (kind === "lv") return 0xC084FC;
    if (kind === "kzto") return 0xFB923C;
    return 0x60A5FA;
  }

  DATA.cables.forEach(function (cab) {
    var cg = new THREE.Group();
    var col = cableColor(cab.kind);
    var lineMeshes = [];
    var hitMeshes = [];

    (cab.segments3D || []).forEach(function (seg) {
      if (!seg || seg.length < 2) return;
      var pts3 = seg.map(function (c) { return to3D(c[0], c[1], c[2]); });
      var geo = new THREE.BufferGeometry().setFromPoints(pts3);
      var mat = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.55 });
      var line = new THREE.Line(geo, mat);
      cg.add(line);
      lineMeshes.push(line);

      // Невидимая трубка для лёгкого клика
      for (var i = 0; i < pts3.length - 1; i++) {
        var p1 = pts3[i], p2 = pts3[i + 1];
        var d = p1.distanceTo(p2);
        if (d < 0.05) continue;
        var curve = new THREE.LineCurve3(p1, p2);
        var hGeo = new THREE.TubeGeometry(curve, 1, 0.065, 4, false);
        var hMesh = new THREE.Mesh(hGeo, new THREE.MeshBasicMaterial({ visible: false }));
        hMesh.userData = { cableId: cab.id };
        cg.add(hMesh);
        hitMeshes.push(hMesh);
        cableHitMeshes.push(hMesh);
      }
    });

    cg.visible = false;
    gCables.add(cg);
    cableObjects[cab.id] = { group: cg, lineMeshes: lineMeshes, hitMeshes: hitMeshes, cable: cab, baseColor: col };
  });

  // === Нативный OrbitController с поддержкой тач-жестов ===
  var camTarget = new THREE.Vector3(4.6, 1.0, -5.5);
  var camSph = new THREE.Spherical(19.5, 0.88, 0.58);
  var animCam = null;

  function applyCamera() {
    var pos = new THREE.Vector3().setFromSpherical(camSph).add(camTarget);
    camera.position.copy(pos);
    camera.lookAt(camTarget);
  }
  applyCamera();

  function flyTo(targetVec, radius, phi, theta) {
    animCam = {
      t0: performance.now(),
      dur: 520,
      fromTarget: camTarget.clone(),
      toTarget: targetVec.clone(),
      fromSph: camSph.clone(),
      toSph: new THREE.Spherical(radius, phi, theta),
    };
  }

  function resetCameraForFloor() {
    if (state.floor === "1") {
      flyTo(new THREE.Vector3(4.6, 1.0, -5.5), 18.0, 0.82, 0.55);
    } else if (state.floor === "2") {
      flyTo(new THREE.Vector3(4.6, 4.2, -5.5), 18.0, 0.82, 0.55);
    } else if (state.floor === "0") {
      flyTo(new THREE.Vector3(4.6, 1.8, -5.5), 24.5, 1.02, 0.72);
    } else {
      flyTo(new THREE.Vector3(4.6, 2.7, -5.5), 23.0, 0.94, 0.62);
    }
  }

  // Управление мышью и тачем
  var dom = renderer.domElement;
  var dragging = false;
  var dragMode = "orbit"; // "orbit" | "pan"
  var lastX = 0, lastY = 0;
  var downX = 0, downY = 0;
  var touchDist = 0;
  var touchMid = { x: 0, y: 0 };
  var multiTouchLock = false;
  var lastMultiTouchEnd = 0;
  var MULTITOUCH_COOLDOWN_MS = 220;
  var activeSingleTouchId = null;

  function resetTouchState(recordCooldown) {
    multiTouchLock = false;
    dragging = false;
    tapStart = null;
    activeSingleTouchId = null;
    touchDist = 0;
    if (recordCooldown) lastMultiTouchEnd = performance.now();
  }

  function panBy(dx, dy) {
    var speed = camSph.radius * 0.0014;
    var right = new THREE.Vector3();
    var up = new THREE.Vector3();
    camera.matrix.extractBasis(right, up, new THREE.Vector3());
    camTarget.addScaledVector(right, -dx * speed);
    camTarget.addScaledVector(up, dy * speed);
    applyCamera();
  }

  dom.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  dom.addEventListener("pointerdown", function (e) {
    document.body.classList.remove("view-menu-open");
    var vmBtn = document.getElementById("btn-view-menu");
    if (vmBtn) vmBtn.classList.remove("active");
    if (e.pointerType === "touch") return;
    animCam = null;
    dragging = true;
    dragMode = (e.button === 2 || e.shiftKey) ? "pan" : "orbit";
    lastX = downX = e.clientX;
    lastY = downY = e.clientY;
  });

  window.addEventListener("pointermove", function (e) {
    if (e.pointerType === "touch") return;
    if (dragging) {
      var dx = e.clientX - lastX;
      var dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (dragMode === "orbit") {
        camSph.theta -= dx * 0.0065;
        camSph.phi = Math.max(0.18, Math.min(Math.PI / 2 - 0.03, camSph.phi - dy * 0.0065));
        applyCamera();
      } else {
        panBy(dx, dy);
      }
      hoverTip.hidden = true;
      return;
    }
    updateHover(e.clientX, e.clientY);
  });

  window.addEventListener("pointerup", function (e) {
    if (e.pointerType === "touch" || !dragging) return;
    dragging = false;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) < 6) {
      handlePick(e.clientX, e.clientY);
    }
  });

  dom.addEventListener("wheel", function (e) {
    e.preventDefault();
    animCam = null;
    camSph.radius = Math.max(2.2, Math.min(48, camSph.radius * (e.deltaY > 0 ? 1.11 : 0.90)));
    applyCamera();
  }, { passive: false });

  // Touch events для iPhone (с блокировкой рывка при выходе из мультитача)
  var tapStart = null;
  dom.addEventListener("touchstart", function (e) {
    closeViewMenu();
    animCam = null;
    var now = performance.now();
    if (e.touches.length >= 2) {
      multiTouchLock = true;
      lastMultiTouchEnd = now;
      tapStart = null;
      activeSingleTouchId = null;
      if (e.touches.length === 2) {
        var a = e.touches[0], b = e.touches[1];
        touchDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        touchMid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      } else {
        touchDist = 0;
      }
    } else if (e.touches.length === 1) {
      var t = e.touches[0];
      lastX = downX = t.clientX;
      lastY = downY = t.clientY;
      if (multiTouchLock || (now - lastMultiTouchEnd < MULTITOUCH_COOLDOWN_MS)) {
        tapStart = null;
        activeSingleTouchId = null;
      } else {
        activeSingleTouchId = t.identifier;
        tapStart = { x: t.clientX, y: t.clientY, t: now };
      }
    }
  }, { passive: true });

  dom.addEventListener("touchmove", function (e) {
    e.preventDefault();
    var now = performance.now();
    if (e.touches.length >= 2) {
      multiTouchLock = true;
      lastMultiTouchEnd = now;
      tapStart = null;
      activeSingleTouchId = null;
      if (e.touches.length === 2) {
        var a = e.touches[0], b = e.touches[1];
        var dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
        var mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
        if (touchDist > 0 && dist > 1) {
          camSph.radius = Math.max(2.2, Math.min(48, camSph.radius * (touchDist / dist)));
        }
        panBy(mid.x - touchMid.x, mid.y - touchMid.y);
        touchDist = dist;
        touchMid = mid;
      }
    } else if (e.touches.length === 1) {
      var t = e.touches[0];
      if (multiTouchLock || (now - lastMultiTouchEnd < MULTITOUCH_COOLDOWN_MS)) {
        lastX = t.clientX;
        lastY = t.clientY;
        tapStart = null;
        activeSingleTouchId = null;
        return;
      }
      if (activeSingleTouchId === null || activeSingleTouchId !== t.identifier) {
        activeSingleTouchId = t.identifier;
        lastX = t.clientX;
        lastY = t.clientY;
        return;
      }
      var dx = t.clientX - lastX;
      var dy = t.clientY - lastY;
      lastX = t.clientX; lastY = t.clientY;
      camSph.theta -= dx * 0.007;
      camSph.phi = Math.max(0.18, Math.min(Math.PI / 2 - 0.03, camSph.phi - dy * 0.007));
      applyCamera();
      if (tapStart && Math.hypot(t.clientX - tapStart.x, t.clientY - tapStart.y) > 8) tapStart = null;
    }
  }, { passive: false });

  dom.addEventListener("touchend", function (e) {
    var now = performance.now();
    if (e.touches.length === 0) {
      if (multiTouchLock) {
        multiTouchLock = false;
        lastMultiTouchEnd = now;
        touchDist = 0;
        tapStart = null;
        activeSingleTouchId = null;
        return;
      }
      if (tapStart && (now - tapStart.t < 420) && (now - lastMultiTouchEnd >= MULTITOUCH_COOLDOWN_MS)) {
        handlePick(tapStart.x, tapStart.y);
      }
      tapStart = null;
      activeSingleTouchId = null;
      touchDist = 0;
    } else if (e.touches.length === 1) {
      multiTouchLock = true;
      lastMultiTouchEnd = now;
      tapStart = null;
      activeSingleTouchId = null;
      touchDist = 0;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
    } else if (e.touches.length === 2) {
      var a = e.touches[0], b = e.touches[1];
      touchDist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
      touchMid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    }
  });

  dom.addEventListener("touchcancel", function () { resetTouchState(true); });
  window.addEventListener("blur", function () { resetTouchState(true); });

  // === Raycasting ===
  var raycaster = new THREE.Raycaster();
  var mouseNDC = new THREE.Vector2();

  function isMeshVisibleInScene(m) {
    var cur = m;
    while (cur) {
      if (!cur.visible) return false;
      cur = cur.parent;
    }
    return true;
  }

  function pickAt(clientX, clientY) {
    var rect = dom.getBoundingClientRect();
    mouseNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    mouseNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(mouseNDC, camera);

    // 1. Сначала панели на стене
    var visPanelHits = panelMeshes.filter(isMeshVisibleInScene);
    var pnHits = raycaster.intersectObjects(visPanelHits, false);
    if (pnHits.length) {
      return { kind: "panel", id: pnHits[0].object.userData.panelId };
    }
    // 2. Потом отдельные точки
    var visPointHits = pointMeshes.filter(isMeshVisibleInScene);
    var hits = raycaster.intersectObjects(visPointHits, false);
    if (hits.length) {
      return { kind: "point", id: hits[0].object.userData.pointId };
    }
    // 3. Потом кабели
    if (state.cableMode !== "off" || state.selectedCableId) {
      var visCabHits = cableHitMeshes.filter(isMeshVisibleInScene);
      var cHits = raycaster.intersectObjects(visCabHits, false);
      if (cHits.length) {
        return { kind: "cable", id: cHits[0].object.userData.cableId };
      }
    }
    // 4. Мебель и оборудование
    if (state.showFurn) {
      var visFurn = furnHitMeshes.filter(isMeshVisibleInScene);
      var fHits = raycaster.intersectObjects(visFurn, false);
      if (fHits.length) {
        return { kind: "furn", id: fHits[0].object.userData.id };
      }
    }
    // 5. Окна, двери, проёмы
    var visOpenings = structHitMeshes.filter(function (m) {
      var k = m.userData.kind;
      return (k === "window" || k === "door" || k === "opening") && isMeshVisibleInScene(m);
    });
    var oHits = raycaster.intersectObjects(visOpenings, false);
    if (oHits.length) {
      return { kind: oHits[0].object.userData.kind, id: oHits[0].object.userData.id };
    }
    // 6. Стены и колонны
    var visWalls = structHitMeshes.filter(function (m) {
      return m.userData.kind === "wall" && isMeshVisibleInScene(m);
    });
    var wHits = raycaster.intersectObjects(visWalls, false);
    if (wHits.length) {
      return { kind: "wall", id: wHits[0].object.userData.id };
    }
    // 7. Пол комнаты
    var visFloors = floorHitMeshes.filter(isMeshVisibleInScene);
    var flHits = raycaster.intersectObjects(visFloors, false);
    if (flHits.length) {
      return { kind: "room", id: flHits[0].object.userData.id };
    }
    return null;
  }

  var STRUCT_RU = { window: "Окно", door: "Дверь", opening: "Проём", wall: "Стена" };

  function updateHover(cx, cy) {
    var res = pickAt(cx, cy);
    if (!res) {
      hoverTip.hidden = true;
      dom.style.cursor = "grab";
      return;
    }
    dom.style.cursor = "pointer";
    if (res.kind === "panel") {
      var pn = panelsById[res.id];
      hoverTip.innerHTML = "<strong>Блок: " + esc(pn.composition) + "</strong><span class='tip-sub'>" + esc(pn.roomName) + ", " + esc(pn.dims.heightLabel) + " (" + pn.pointIds.length + " шт.)</span>";
    } else if (res.kind === "point") {
      var p = pointsById[res.id];
      var qb = getSocketBadge(p);
      hoverTip.innerHTML = "<strong>" + esc(p.title) + (qb ? " <span class='tip-qty'>" + esc(qb) + "</span>" : "") + "</strong><span class='tip-sub'>" + esc(p.roomName) + ", " + esc(p.dims.heightLabel) + "</span>";
    } else if (res.kind === "cable") {
      var c = cablesById[res.id];
      hoverTip.innerHTML = "<strong>" + esc(c.title) + "</strong><span class='tip-sub'>" + esc(c.cableSpec) + ", ~" + c.lengthM + " м</span>";
    } else if (res.kind === "furn") {
      var f = furnByUid[res.id];
      hoverTip.innerHTML = "<strong>" + esc(f.name) + "</strong><span class='tip-sub'>" + esc(f.roomName) + ", " + f.wMm + "×" + f.dMm + "×" + f.hMm + " мм</span>";
    } else if (res.kind === "window" || res.kind === "door" || res.kind === "opening" || res.kind === "wall") {
      var s = structById[res.id];
      hoverTip.innerHTML = "<strong>" + esc(STRUCT_RU[res.kind] || "Стена") + (s && s.mark ? " " + esc(s.mark) : "") + "</strong><span class='tip-sub'>Этаж " + (s ? s.floor : "") + "</span>";
    } else if (res.kind === "room") {
      var r = roomsById[res.id];
      hoverTip.innerHTML = "<strong>" + esc(r.fullName) + "</strong><span class='tip-sub'>Кликните для описания и правок</span>";
    }
    hoverTip.style.left = Math.min(cx + 14, window.innerWidth - 270) + "px";
    hoverTip.style.top = Math.min(cy + 14, window.innerHeight - 70) + "px";
    hoverTip.hidden = false;
  }

  function handlePick(cx, cy) {
    var res = pickAt(cx, cy);
    if (!res) return;
    if (res.kind === "panel") selectPanel(res.id, true);
    else if (res.kind === "point") selectPoint(res.id, true);
    else if (res.kind === "cable") selectCable(res.id);
    else if (res.kind === "furn") selectFurn(res.id, false);
    else if (res.kind === "window" || res.kind === "door" || res.kind === "opening" || res.kind === "wall") selectStruct(res.kind, res.id, false);
    else if (res.kind === "room") selectRoom(res.id);
  }

  // === Обновление видимости этажей, стен, мебели, точек и кабелей ===
  function applySceneVisibility() {
    var f = state.floor;
    gRooms[1].visible = (f === "1" || f === "all");
    gRooms[2].visible = (f === "2" || f === "all");
    gRooms[0].visible = (f === "0" || f === "all");

    // Режим стен
    [1, 2].forEach(function (fl) {
      gWalls[fl].forEach(function (w) {
        if (state.walls === "full") {
          w.mesh.visible = true;
          if (w.isWall) w.mesh.material = wallMatFull;
          w.mesh.scale.y = 1;
          w.mesh.position.y = (w.z0 + w.h * 0.5) * MM;
        } else if (state.walls === "glass") {
          w.mesh.visible = true;
          if (w.isWall) w.mesh.material = wallMatGlass;
          w.mesh.scale.y = 1;
          w.mesh.position.y = (w.z0 + w.h * 0.5) * MM;
        } else {
          // Низкие стены (срез на 1 м от пола)
          if (w.isTop) { w.mesh.visible = false; return; }
          w.mesh.visible = true;
          if (w.isWall) w.mesh.material = wallMatFull;
          var cutH = Math.min(w.h, 950);
          w.mesh.scale.y = cutH / Math.max(w.h, 1);
          w.mesh.position.y = (w.z0 + cutH * 0.5) * MM;
        }
      });
      gFurn[fl].forEach(function (m) { m.visible = state.showFurn; });
    });

    // Подсветка активного пола комнаты
    Object.keys(gFloors).forEach(function (rid) {
      var m = gFloors[rid];
      var base = rid === "1.5" ? 0x2F3542 : (rid.endsWith(".6") || rid.endsWith(".5") ? 0x2A3642 : 0x292D36);
      m.material.color.setHex(rid === state.activeRoomId ? 0x3A475C : base);
    });

    // Определяем список связанных точек (чтобы связи через этаж было видно!)
    var forceVisibleIds = {};
    if (state.selectedPointId && pointsById[state.selectedPointId]) {
      var sp = pointsById[state.selectedPointId];
      forceVisibleIds[sp.id] = true;
      if (sp.switchInfo) {
        sp.switchInfo.keys.forEach(function (k) {
          (k.targetIds || []).forEach(function (id) { forceVisibleIds[id] = true; });
          (k.partnerSwitchIds || []).forEach(function (id) { forceVisibleIds[id] = true; });
        });
      }
      (sp.controlledBy || []).forEach(function (c) { forceVisibleIds[c.switchId] = true; });
      (sp.siblingLightIds || []).forEach(function (id) { forceVisibleIds[id] = true; });
      if (sp.autoControl && sp.autoControl.relatedIds) {
        sp.autoControl.relatedIds.forEach(function (id) { forceVisibleIds[id] = true; });
      }
    }
    if (state.selectedCableId && cablesById[state.selectedCableId]) {
      cablesById[state.selectedCableId].pointIds.forEach(function (id) { forceVisibleIds[id] = true; });
    }
    if (state.selectedPanelId && panelsById[state.selectedPanelId]) {
      (panelsById[state.selectedPanelId].pointIds || []).forEach(function (id) { forceVisibleIds[id] = true; });
    }

    var hasSelection = !!(state.selectedPointId || state.selectedCableId || state.selectedPanelId);
    var activePanelId = state.selectedPanelId || (state.selectedPointId && pointsById[state.selectedPointId] ? pointsById[state.selectedPointId].panelId : null);

    // Видимость отдельных точек (члены сгруппированной панели скрыты за общим маркером)
    DATA.points.forEach(function (pt) {
      var v = pointVisuals[pt.id];
      if (v.panelId) {
        v.group.visible = false;
        if (v.halo) v.halo.visible = false;
        return;
      }
      var floorOk = (f === "all") || (String(pt.floor) === f) || (f === "0" && pt.roomId === "1.8");
      var vladOk = !state.vladOnly || v.isVlad || !!forceVisibleIds[pt.id];
      v.group.visible = (floorOk && vladOk) || !!forceVisibleIds[pt.id];

      // Приглушаем несвязанные при выделении
      var dim = hasSelection && !forceVisibleIds[pt.id];
      v.material.transparent = dim;
      v.material.opacity = dim ? 0.22 : 1.0;
      v.material.emissiveIntensity = (pt.id === state.selectedPointId) ? 0.95 : (dim ? 0.05 : (pt.category === "light" ? 0.55 : 0.22));
      if (v.halo) v.halo.visible = v.group.visible && (!dim || v.isVlad);
    });

    // Видимость объединённых настенных панелей
    panelsList.forEach(function (pn) {
      var pv = panelVisuals[pn.id];
      if (!pv) return;
      var anyForced = (pn.pointIds || []).some(function (id) { return !!forceVisibleIds[id]; });
      var floorOk = (f === "all") || (String(pn.floor) === f);
      var vladOk = !state.vladOnly || pn.hasVlad || anyForced;
      pv.group.visible = (floorOk && vladOk) || anyForced;

      var isSel = activePanelId === pn.id;
      var dim = hasSelection && !isSel && !anyForced;
      pv.plateMat.transparent = dim;
      pv.plateMat.opacity = dim ? 0.24 : 0.96;
      pv.edgeMat.color.setHex(isSel ? 0xFFFFFF : (pn.hasVlad ? 0xEF4444 : 0x94A3B8));
      pv.edgeMat.opacity = dim ? 0.25 : 0.95;
      pv.accentMats.forEach(function (m) {
        m.transparent = dim;
        m.opacity = dim ? 0.22 : 1.0;
      });
      if (pv.halo) pv.halo.visible = pv.group.visible && (!dim || pn.hasVlad);
    });

    // Видимость кабелей
    var selPt = state.selectedPointId ? pointsById[state.selectedPointId] : null;
    DATA.cables.forEach(function (cab) {
      var co = cableObjects[cab.id];
      var floorOk = (f === "all") || (String(cab.floor) === f);
      var show = false;
      var highlight = false;

      if (state.selectedCableId === cab.id) {
        show = true;
        highlight = true;
      } else if (state.cableMode === "all") {
        show = floorOk;
      } else if (state.cableMode === "active") {
        if (selPt && cab.pointIds.indexOf(selPt.id) !== -1) {
          show = true; highlight = true;
        } else if (state.activeRoomId && cab.rooms.indexOf(state.activeRoomId) !== -1 && floorOk) {
          show = true;
        }
      }
      co.group.visible = show;
      co.lineMeshes.forEach(function (l) {
        l.material.opacity = highlight ? 0.98 : (state.selectedCableId ? 0.14 : 0.52);
        l.material.color.setHex(highlight ? 0xFFFFFF : co.baseColor);
      });
    });
  }

  // === Очистка и построение 3D-размеров и дуг связей ===
  function clearOverlay() {
    while (gOverlay.children.length) {
      var ch = gOverlay.children.pop();
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) {
        if (Array.isArray(ch.material)) ch.material.forEach(function (m) { m.dispose(); });
        else ch.material.dispose();
      }
    }
    activeLabels.forEach(function (l) { if (l.el.parentNode) l.el.parentNode.removeChild(l.el); });
    activeLabels = [];
  }

  function addLabel(pos3D, text, cls) {
    var el = document.createElement("div");
    el.className = "dim-label " + (cls || "");
    el.textContent = text;
    labelsLayer.appendChild(el);
    activeLabels.push({ el: el, pos3D: pos3D.clone() });
  }

  function addArc(a, b, colorHex, dashed, lift) {
    var mid = a.clone().lerp(b, 0.5);
    mid.y += (lift != null ? lift : Math.min(0.65, 0.25 + a.distanceTo(b) * 0.12));
    var curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    var pts = curve.getPoints(26);
    if (dashed) {
      var geo = new THREE.BufferGeometry().setFromPoints(pts);
      var mat = new THREE.LineDashedMaterial({ color: colorHex, dashSize: 0.16, gapSize: 0.09, transparent: true, opacity: 0.95 });
      var line = new THREE.Line(geo, mat);
      line.computeLineDistances();
      gOverlay.add(line);
    } else {
      var tGeo = new THREE.TubeGeometry(curve, 24, 0.022, 6, false);
      var tMat = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 0.92 });
      gOverlay.add(new THREE.Mesh(tGeo, tMat));
    }
  }

  function addDimLine(a, b, colorHex, labelText, labelCls) {
    if (a.distanceTo(b) < 0.04) return;
    var geo = new THREE.BufferGeometry().setFromPoints([a, b]);
    var line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: colorHex }));
    gOverlay.add(line);
    // Засечки-шарики на концах
    var sGeo = new THREE.SphereGeometry(0.036, 8, 8);
    var sMat = new THREE.MeshBasicMaterial({ color: colorHex });
    var m1 = new THREE.Mesh(sGeo, sMat); m1.position.copy(a); gOverlay.add(m1);
    var m2 = new THREE.Mesh(sGeo, sMat); m2.position.copy(b); gOverlay.add(m2);
    if (labelText) {
      addLabel(a.clone().lerp(b, 0.5), labelText, labelCls);
    }
  }

  function rebuildOverlayForPoint(pt) {
    clearOverlay();
    if (!pt) return;

    var p3 = to3D(pt.x, pt.y, pt.zAbs);
    var room = roomsById[pt.roomId];
    var zFloor = room ? room.zBase : 0;

    // 1. Выделяющее кольцо вокруг самой точки
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.022, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0xFFFFFF })
    );
    ring.position.copy(p3);
    ring.rotation.x = Math.PI / 2;
    gOverlay.add(ring);

    if (getSocketCount(pt) > 1) {
      addLabel(p3.clone().add(new THREE.Vector3(0, 0.28, 0)), pt.id + " (" + getSocketCount(pt) + " шт.)", "is-pin");
    }

    // 2. Вертикальная размерная линия к полу (или к отмостке для улицы)
    var floor3 = to3D(pt.x, pt.y, zFloor);
    addDimLine(p3, floor3, 0xFACC15, pt.dims.heightLabel, "is-height");

    // 3. Горизонтальные размерные линии к ближайшему углу/двери/стене
    if (pt.dims.wallRef && pt.dims.wallRef.anchor) {
      var anc = pt.dims.wallRef.anchor;
      var zAnc = (pt.floor === 0) ? (DATA.meta.zOutdoorF1 + anc[2]) : (zFloor + anc[2]);
      addDimLine(p3, to3D(anc[0], anc[1], zAnc), 0x38BDF8, pt.dims.wallRef.label, "is-wall");
    }
    if (pt.dims.wallRef2 && pt.dims.wallRef2.anchor) {
      var anc2 = pt.dims.wallRef2.anchor;
      var zAnc2 = (pt.floor === 0) ? (DATA.meta.zOutdoorF1 + anc2[2]) : (zFloor + anc2[2]);
      addDimLine(p3, to3D(anc2[0], anc2[1], zAnc2), 0x38BDF8, pt.dims.wallRef2.label, "is-wall");
    }

    // 4. Связи для ВЫКЛЮЧАТЕЛЯ -> светильники и парные проходные
    if (pt.switchInfo) {
      pt.switchInfo.keys.forEach(function (k) {
        var kCol = k.num === 1 ? 0xFACC15 : 0x22D3EE;
        (k.targetIds || []).forEach(function (tid) {
          var tp = pointsById[tid];
          if (!tp) return;
          var t3 = to3D(tp.x, tp.y, tp.zAbs);
          addArc(p3, t3, kCol, false);
          if (state.floor !== "all" && String(tp.floor) !== state.floor) {
            addLabel(t3.clone().add(new THREE.Vector3(0, 0.25, 0)), (tp.floor === 2 ? "2 эт.: " : (tp.floor === 0 ? "Улица: " : "1 эт.: ")) + tp.id, "is-cross");
          }
        });
        (k.partnerSwitchIds || []).forEach(function (sid) {
          var sp = pointsById[sid];
          if (!sp) return;
          var s3 = to3D(sp.x, sp.y, sp.zAbs);
          addArc(p3, s3, 0xFB923C, true, 0.75);
          addLabel(s3.clone().add(new THREE.Vector3(0, 0.28, 0)), "Пара: " + sid + (sp.floor !== pt.floor ? " (" + sp.floor + " эт.)" : ""), "is-cross");
        });
      });
    }

    // 5. Обратные связи для СВЕТИЛЬНИКА -> выключатели и соседние лампы группы
    if (pt.controlledBy && pt.controlledBy.length) {
      pt.controlledBy.forEach(function (cb) {
        var sw = pointsById[cb.switchId];
        if (!sw) return;
        var s3 = to3D(sw.x, sw.y, sw.zAbs);
        var col = cb.keyNum === 1 ? 0xFACC15 : 0x22D3EE;
        addArc(p3, s3, col, false);
        addLabel(s3.clone().add(new THREE.Vector3(0, 0.26, 0)), sw.id + " (кл." + cb.keyNum + (sw.floor !== pt.floor ? ", " + sw.floor + " эт." : "") + ")", "is-pin");
      });
    }
    if (pt.siblingLightIds && pt.siblingLightIds.length && pt.siblingLightIds.length <= 16) {
      pt.siblingLightIds.forEach(function (sid) {
        var sp = pointsById[sid];
        if (!sp) return;
        var r2 = new THREE.Mesh(
          new THREE.RingGeometry(0.14, 0.19, 20),
          new THREE.MeshBasicMaterial({ color: 0xFEF08A, side: THREE.DoubleSide })
        );
        r2.position.copy(to3D(sp.x, sp.y, sp.zAbs));
        r2.rotation.x = Math.PI / 2;
        gOverlay.add(r2);
      });
    }
    if (pt.autoControl && pt.autoControl.relatedIds) {
      pt.autoControl.relatedIds.forEach(function (rid) {
        var rp = pointsById[rid];
        if (!rp) return;
        addArc(p3, to3D(rp.x, rp.y, rp.zAbs), 0x2DD4BF, true);
      });
    }
  }

  // === Выбор точки, панели, кабеля, комнаты ===
  function rebuildOverlayForPanel(pn) {
    clearOverlay();
    if (!pn) return;
    var p3 = to3D(pn.x, pn.y, pn.zAbs);
    var room = roomsById[pn.roomId];
    var zFloor = room ? room.zBase : 0;

    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.28, 0.024, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0xFFFFFF })
    );
    ring.position.copy(p3);
    ring.rotation.x = Math.PI / 2;
    gOverlay.add(ring);

    addLabel(p3.clone().add(new THREE.Vector3(0, 0.32, 0)), pn.composition, "is-pin");

    addDimLine(p3, to3D(pn.x, pn.y, zFloor), 0xFACC15, pn.dims.heightLabel, "is-height");
    if (pn.dims.wallRef && pn.dims.wallRef.anchor) {
      var anc = pn.dims.wallRef.anchor;
      addDimLine(p3, to3D(anc[0], anc[1], zFloor + anc[2]), 0x38BDF8, pn.dims.wallRef.label, "is-wall");
    }
  }

  function renderInspectorForPanel(pn) {
    var insp = document.getElementById("inspector");
    var html = [];
    html.push("<div class='insp-head'><div>");
    html.push("<div class='insp-badges'>");
    html.push("<span class='badge'>" + esc(pn.roomName) + "</span>");
    html.push("<span class='badge'>Блок (" + pn.pointIds.length + " шт.)</span>");
    if (pn.hasVlad) html.push("<span class='badge is-vlad'>Спросить Влада</span>");
    html.push("</div>");
    html.push("<h3 class='insp-title'>" + esc(pn.composition) + "</h3>");
    html.push("</div><button class='insp-close' id='insp-close-btn' aria-label='Закрыть'>x</button></div>");

    html.push("<div class='insp-body'>");
    html.push("<div class='insp-block'><div class='insp-label'>Центр панели</div><div class='insp-loc'>" + esc(pn.dims.locationText) + "</div></div>");
    html.push("<div class='insp-block'><div class='insp-label'>Состав блока</div><div class='panel-members'>");
    (pn.pointIds || []).forEach(function (id) {
      var m = pointsById[id];
      if (!m) return;
      var qb = getSocketBadge(m);
      html.push("<button class='pt-item' data-member-pt='" + esc(m.id) + "'>" +
        "<i class='dot' style='background:" + (m.vladFlag ? "#EF4444" : CAT_HEX[m.category]) + "'></i>" +
        "<span class='pt-title'>" + esc(m.title) + "</span>" +
        (qb ? "<span class='pt-qty'>" + esc(qb) + "</span>" : "") +
        "<span class='pt-code'>" + esc(m.id) + "</span></button>");
    });
    html.push("</div></div>");
    html.push("</div>");

    insp.innerHTML = html.join("");
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-electric", floor: pn.floor, roomId: pn.roomId, roomName: pn.roomName,
      targetKey: "panel:" + pn.id, itemKind: "panel", itemTypeRu: "Рамка / блок",
      itemId: pn.id, itemTitle: pn.composition, coords: { x: pn.x, y: pn.y, z: pn.z }, wall: pn.wall || "",
    });

    insp.querySelector("#insp-close-btn").onclick = function () {
      state.selectedPanelId = null;
      insp.hidden = true;
      clearOverlay();
      applySceneVisibility();
      renderSidebar();
      emitContextChanged();
    };
    insp.querySelectorAll("[data-member-pt]").forEach(function (btn) {
      btn.onclick = function () { selectPoint(btn.getAttribute("data-member-pt"), false); };
    });
  }

  function clearAllSelections() {
    state.selectedPointId = null;
    state.selectedPanelId = null;
    state.selectedCableId = null;
    state.selectedFurnUid = null;
    state.selectedStructId = null;
    state.selectedRoomInfoId = null;
  }

  function attachNotesToInspector(insp, meta) {
    if (!Notes || !insp || !meta) return;
    var body = insp.querySelector(".insp-body");
    if (body) Notes.renderInspectorBlock(body, meta);
  }

  function highlightBBoxOverlay(bb, zBase) {
    clearOverlay();
    if (!bb || bb.length < 4) return;
    var x0, y0, z0, x1, y1, z1;
    if (bb.length === 6) {
      x0 = bb[0]; y0 = bb[1]; z0 = bb[2]; x1 = bb[3]; y1 = bb[4]; z1 = bb[5];
    } else {
      x0 = bb[0]; y0 = bb[1]; z0 = (zBase || 0); x1 = bb[2]; y1 = bb[3]; z1 = (zBase || 0) + 800;
    }
    var w = Math.max(Math.abs(x1 - x0) * MM, 0.04);
    var h = Math.max(Math.abs(z1 - z0) * MM, 0.04);
    var d = Math.max(Math.abs(y1 - y0) * MM, 0.04);
    var geo = new THREE.BoxGeometry(w + 0.04, h + 0.04, d + 0.04);
    var edges = new THREE.EdgesGeometry(geo);
    var line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xFFFFFF }));
    line.position.set((x0 + x1) * 0.5 * MM, (z0 + z1) * 0.5 * MM, -(y0 + y1) * 0.5 * MM);
    gOverlay.add(line);
  }

  function emitContextChanged() {
    if (suppressContextEmit) return;
    var itemId = null, itemKind = null;
    if (state.selectedPointId) { itemId = state.selectedPointId; itemKind = "elec"; }
    else if (state.selectedPanelId) { itemId = state.selectedPanelId; itemKind = "panel"; }
    else if (state.selectedCableId) { itemId = state.selectedCableId; itemKind = "cable"; }
    else if (state.selectedFurnUid) { itemId = state.selectedFurnUid; itemKind = "furn"; }
    else if (state.selectedStructId && structById[state.selectedStructId]) {
      itemId = state.selectedStructId;
      itemKind = structById[state.selectedStructId].kind;
    } else if (state.selectedRoomInfoId) {
      itemId = state.selectedRoomInfoId;
      itemKind = "room";
    }
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: "fh177:contextChanged",
          floor: state.floor === "all" ? "all" : Number(state.floor),
          roomId: state.activeRoomId || null,
          itemId: itemId,
          itemKind: itemKind,
        }, "*");
      }
    } catch (e) {}
  }

  function selectPanel(panelId, doFly) {
    var pn = panelsById[panelId];
    if (!pn) return;
    clearAllSelections();
    state.selectedPanelId = panelId;
    state.activeRoomId = pn.roomId;

    if (state.floor !== "all" && String(pn.floor) !== state.floor) {
      state.floor = String(pn.floor);
      syncTopbarButtons();
    }

    rebuildOverlayForPanel(pn);
    applySceneVisibility();
    renderInspectorForPanel(pn);
    renderSidebar();

    if (doFly) {
      var target = to3D(pn.x, pn.y, pn.zAbs);
      var isMob = window.innerWidth <= 900;
      if (isMob) target.y -= 0.75;
      flyTo(target, isMob ? 7.8 : 6.4, 0.90, camSph.theta);
    }
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function selectPoint(pid, doFly) {
    var pt = pointsById[pid];
    if (!pt) return;
    clearAllSelections();
    state.selectedPointId = pid;
    state.activeRoomId = pt.roomId;

    // Если точка на другом этаже и не "all", переключаем этаж
    if (state.floor !== "all" && String(pt.floor) !== state.floor) {
      state.floor = String(pt.floor);
      syncTopbarButtons();
    }

    rebuildOverlayForPoint(pt);
    applySceneVisibility();
    renderInspectorForPoint(pt);
    renderSidebar();

    if (doFly) {
      var target = to3D(pt.x, pt.y, pt.zAbs);
      var isMob = window.innerWidth <= 900;
      if (isMob) {
        // Опускаем цель чуть ниже, чтобы точка оказалась в верхней половине экрана над нижней карточкой
        target.y -= 0.75;
      }
      var rad = pt.floor === 0 ? 12.0 : (isMob ? 8.2 : (pt.switchInfo ? 7.8 : 6.6));
      flyTo(target, rad, 0.90, camSph.theta);
    }
    // На мобильном закрываем левую шторку, чтобы было видно 3D и нижнюю карточку
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function selectFurn(uid, doFly) {
    var f = furnByUid[uid];
    if (!f) return;
    clearAllSelections();
    state.selectedFurnUid = uid;
    state.activeRoomId = f.roomId;
    var room = roomsById[f.roomId];
    var zBase = room ? room.zBase : 0;
    if (state.floor !== "all" && String(f.floor) !== state.floor) {
      state.floor = String(f.floor);
      syncTopbarButtons();
    }
    applySceneVisibility();
    highlightBBoxOverlay([f.bbox[0], f.bbox[1], zBase + f.z0, f.bbox[2], f.bbox[3], zBase + f.z1]);
    var insp = document.getElementById("inspector");
    insp.innerHTML =
      "<div class='insp-head'><div><div class='insp-badges'><span class='badge'>" + esc(f.roomName) + "</span><span class='badge'>Мебель</span></div><h3 class='insp-title'>" + esc(f.name) + "</h3></div><button class='insp-close' id='insp-close-btn'>x</button></div>" +
      "<div class='insp-body'>" +
      "<div class='tech-grid'><div class='tech-k'>Код</div><div class='tech-v'>" + esc(f.id) + "</div><div class='tech-k'>Габарит</div><div class='tech-v'>" + f.wMm + "×" + f.dMm + "×" + f.hMm + " мм</div><div class='tech-k'>От пола</div><div class='tech-v'>" + f.z0 + " .. " + f.z1 + " мм</div></div>" +
      (f.note ? "<div class='insp-block'><div class='insp-label'>Примечание</div><div class='insp-text'>" + esc(f.note) + "</div></div>" : "") +
      "</div>";
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-electric", floor: f.floor, roomId: f.roomId, roomName: f.roomName,
      targetKey: "furn:" + f.uid, itemKind: "furn", itemTypeRu: "Мебель",
      itemId: f.id, itemTitle: f.name, coords: { x: (f.bbox[0] + f.bbox[2]) * 0.5, y: (f.bbox[1] + f.bbox[3]) * 0.5, z: f.z1 }, wall: "",
    });
    insp.querySelector("#insp-close-btn").onclick = function () {
      clearAllSelections(); insp.hidden = true; clearOverlay(); applySceneVisibility(); emitContextChanged();
    };
    if (doFly) flyTo(to3D((f.bbox[0] + f.bbox[2]) * 0.5, (f.bbox[1] + f.bbox[3]) * 0.5, zBase + (f.z0 + f.z1) * 0.5), 7.2, 0.85, camSph.theta);
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function selectStruct(kind, segId, doFly) {
    var s = structById[segId];
    if (!s) return;
    clearAllSelections();
    state.selectedStructId = segId;
    if (state.floor !== "all" && String(s.floor) !== state.floor) {
      state.floor = String(s.floor);
      syncTopbarButtons();
    }
    applySceneVisibility();
    highlightBBoxOverlay(s.bbox);
    var lbl = STRUCT_RU[kind] || "Стена";
    var bw = s.bbox[3] - s.bbox[0], bd = s.bbox[4] - s.bbox[1], bh = s.bbox[5] - s.bbox[2];
    var insp = document.getElementById("inspector");
    insp.innerHTML =
      "<div class='insp-head'><div><div class='insp-badges'><span class='badge'>" + s.floor + " этаж</span><span class='badge'>" + esc(lbl) + "</span></div><h3 class='insp-title'>" + esc(lbl + (s.mark ? " " + s.mark : " " + s.id)) + "</h3></div><button class='insp-close' id='insp-close-btn'>x</button></div>" +
      "<div class='insp-body'>" +
      "<div class='tech-grid'><div class='tech-k'>Код</div><div class='tech-v'>" + esc(s.id) + "</div><div class='tech-k'>Габарит</div><div class='tech-v'>" + Math.max(bw, bd) + "×" + Math.min(bw, bd) + "×" + bh + " мм</div><div class='tech-k'>Высота</div><div class='tech-v'>" + s.bbox[2] + " .. " + s.bbox[5] + " мм</div></div>" +
      "</div>";
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-electric", floor: s.floor, roomId: state.activeRoomId || "", roomName: (roomsById[state.activeRoomId] || {}).fullName || "",
      targetKey: kind + ":" + s.id, itemKind: kind, itemTypeRu: lbl,
      itemId: s.mark || s.id, itemTitle: lbl + (s.mark ? " " + s.mark : ""),
      coords: { x: (s.bbox[0] + s.bbox[3]) * 0.5, y: (s.bbox[1] + s.bbox[4]) * 0.5, z: s.bbox[5] }, wall: "",
    });
    insp.querySelector("#insp-close-btn").onclick = function () {
      clearAllSelections(); insp.hidden = true; clearOverlay(); applySceneVisibility(); emitContextChanged();
    };
    if (doFly) flyTo(to3D((s.bbox[0] + s.bbox[3]) * 0.5, (s.bbox[1] + s.bbox[4]) * 0.5, (s.bbox[2] + s.bbox[5]) * 0.5), 7.8, 0.85, camSph.theta);
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function rebuildOverlayForCable(cab) {
    clearOverlay();
    if (!cab) return;
    var col = cab.kind === "light" ? 0xFACC15 : (cab.kind === "lv" ? 0xC084FC : (cab.kind === "kzto" ? 0xFB923C : 0x38BDF8));
    var mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.96 });
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    (cab.segments3D || []).forEach(function (seg) {
      if (!seg || seg.length < 2) return;
      for (var i = 0; i < seg.length - 1; i++) {
        var a = to3D(seg[i][0], seg[i][1], seg[i][2]);
        var b = to3D(seg[i + 1][0], seg[i + 1][1], seg[i + 1][2]);
        if (a.distanceTo(b) < 0.04) continue;
        var tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, 0.036, 6, false), mat);
        gOverlay.add(tube);
        minX = Math.min(minX, a.x, b.x); maxX = Math.max(maxX, a.x, b.x);
        minY = Math.min(minY, a.y, b.y); maxY = Math.max(maxY, a.y, b.y);
        minZ = Math.min(minZ, a.z, b.z); maxZ = Math.max(maxZ, a.z, b.z);
      }
    });
    // Метки на точках линии и у щита (оба щита в котельной 1.5!)
    var hubPos = cab.kind === "lv" ? to3D(6350, 0, 2250) : to3D(6250, 0, 1450);
    addLabel(hubPos.clone().add(new THREE.Vector3(0, 0.35, 0)), cab.kind === "lv" ? "Шкаф SRV15 (СС)" : "Щит ЩР-1", "is-height");
    (cab.pointIds || []).slice(0, 6).forEach(function (pid) {
      var p = pointsById[pid];
      if (!p) return;
      var p3 = to3D(p.x, p.y, p.zAbs);
      var r = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.23, 20), new THREE.MeshBasicMaterial({ color: 0xFFFFFF, side: THREE.DoubleSide }));
      r.position.copy(p3);
      r.rotation.x = Math.PI / 2;
      gOverlay.add(r);
      addLabel(p3.clone().add(new THREE.Vector3(0, 0.28, 0)), p.id, "is-pin");
    });
    if (minX < Infinity) {
      var center = new THREE.Vector3((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
      var span = Math.max(maxX - minX, maxZ - minZ, 4.0);
      flyTo(center, Math.min(20.0, Math.max(9.0, span * 1.45)), 0.82, camSph.theta);
    }
  }

  function selectCable(cid) {
    var cab = cablesById[cid];
    if (!cab) return;
    clearAllSelections();
    state.selectedCableId = cid;
    if (state.cableMode === "off") state.cableMode = "active";
    if (state.floor !== "all" && String(cab.floor) !== state.floor) {
      state.floor = String(cab.floor);
    }
    syncTopbarButtons();
    applySceneVisibility();
    rebuildOverlayForCable(cab);
    renderInspectorForCable(cab);
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function selectRoom(rid) {
    var room = roomsById[rid];
    if (!room) return;
    clearAllSelections();
    state.activeRoomId = rid;
    state.selectedRoomInfoId = rid;
    clearOverlay();

    if (state.floor !== "all" && String(room.floor) !== state.floor) {
      state.floor = String(room.floor);
      syncTopbarButtons();
    }
    applySceneVisibility();
    renderSidebar();

    var insp = document.getElementById("inspector");
    insp.innerHTML =
      "<div class='insp-head'><div><div class='insp-badges'><span class='badge'>" + (room.floor === 0 ? "Улица" : room.floor + " этаж") + "</span><span class='badge'>" + room.pointIds.length + " точек</span></div><h3 class='insp-title'>" + esc(room.fullName) + "</h3></div><button class='insp-close' id='insp-close-btn'>x</button></div>" +
      "<div class='insp-body'>" +
      (room.summary && room.summary.logic ? "<div class='insp-block'><div class='insp-label'>Схема</div><div class='insp-text'>" + esc(room.summary.logic) + "</div></div>" : "") +
      (room.summary && room.summary.focus ? "<div class='insp-block'><div class='insp-label'>На что обратить внимание</div><div class='insp-text'>" + esc(room.summary.focus) + "</div></div>" : "") +
      "</div>";
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-electric", floor: room.floor, roomId: room.id, roomName: room.fullName,
      targetKey: "room:" + room.id, itemKind: "room", itemTypeRu: "Комната",
      itemId: room.id, itemTitle: room.fullName, coords: null, wall: "",
    });
    insp.querySelector("#insp-close-btn").onclick = function () {
      state.selectedRoomInfoId = null; insp.hidden = true; emitContextChanged();
    };

    // Плавный облёт в центр комнаты
    var poly = room.polygon || [];
    if (poly.length) {
      var cx = 0, cy = 0;
      poly.forEach(function (pt) { cx += pt[0]; cy += pt[1]; });
      cx /= poly.length; cy /= poly.length;
      flyTo(to3D(cx, cy, room.zBase + 1000), room.floor === 0 ? 23.0 : 8.8, 0.85, camSph.theta);
    }
    emitContextChanged();
  }

  // === Карточка инспектора (справа / снизу на мобильном) ===
  function renderInspectorForPoint(pt) {
    var insp = document.getElementById("inspector");
    var html = [];
    html.push("<div class='insp-head'><div>");
    html.push("<div class='insp-badges'>");
    var sockCnt = getSocketCount(pt);
    html.push("<span class='badge'>" + esc(pt.roomName) + "</span>");
    html.push("<span class='badge' style='color:" + (CAT_HEX[pt.category] || "#fff") + "'>" + esc(CAT_LABEL[pt.category] || "Точка") + "</span>");
    if (sockCnt > 1) {
      html.push("<span class='badge is-qty'>" + sockCnt + " шт. (×" + sockCnt + ")</span>");
    }
    if (pt.vladFlag) {
      html.push("<span class='badge is-vlad'>Спросить Влада</span>");
    }
    html.push("</div>");
    html.push("<h3 class='insp-title'>" + esc(pt.title) + "</h3>");
    html.push("</div><button class='insp-close' id='insp-close-btn' aria-label='Закрыть'>x</button></div>");

    html.push("<div class='insp-body'>");
    if (pt.panelId && panelsById[pt.panelId]) {
      var parentPn = panelsById[pt.panelId];
      html.push("<div class='insp-block'><button class='chip-btn' data-open-panel='" + esc(parentPn.id) + "'>← К панели: " + esc(parentPn.shortLabel) + "</button></div>");
    }
    if (pt.vladFlag) {
      var vfHtml = "<div class='insp-block'><div class='insp-vlad'><strong>Позиция к встрече: " + esc(pt.vladFlag.short) + "</strong>" + esc(pt.vladFlag.stance || pt.vladFlag.question || "");
      if (pt.vladFlag.stance && pt.vladFlag.question) {
        vfHtml += "<span class='vlad-ask'>" + esc(pt.vladFlag.question) + "</span>";
      }
      vfHtml += "</div></div>";
      html.push(vfHtml);
    }

    html.push("<div class='insp-block'><div class='insp-label'>Где стоит</div><div class='insp-loc'>" + esc(pt.dims.locationText) + "</div></div>");
    html.push("<div class='insp-block'><div class='insp-label'>Что это и зачем</div><div class='insp-text'>" + esc(pt.what) + "</div></div>");
    html.push("<div class='insp-block'><div class='insp-label'>Почему именно здесь</div><div class='insp-text'>" + esc(pt.why) + "</div></div>");

    // Блок клавиш выключателя
    if (pt.switchInfo) {
      html.push("<div class='insp-block'><div class='insp-label'>Клавиши и управление (" + esc(pt.switchInfo.keysCount) + " кл.)</div>");
      html.push("<div class='insp-text' style='font-size:12px;color:#9BA3B4;margin-bottom:6px'>" + esc(pt.switchInfo.mechanismPlain) + "</div>");
      pt.switchInfo.keys.forEach(function (k) {
        html.push("<div class='key-box'>");
        html.push("<div class='key-head'><i class='dot' style='background:" + k.color + "'></i>Клавиша " + k.num + ": " + esc(k.label) + "</div>");
        html.push("<div class='key-chips'>");
        (k.targetIds || []).slice(0, 12).forEach(function (tid) {
          var tp = pointsById[tid];
          if (!tp) return;
          var extra = tid === "E59" ? " (опция)" : "";
          html.push("<button class='chip-btn' data-jump='" + esc(tid) + "'>" + esc(tid + extra) + (tp.floor !== pt.floor ? " (" + (tp.floor === 0 ? "улица" : tp.floor + " эт.") + ")" : "") + "</button>");
        });
        if ((k.targetIds || []).length > 12) html.push("<span class='badge'>+" + (k.targetIds.length - 12) + "</span>");
        (k.partnerSwitchIds || []).forEach(function (sid) {
          var sp = pointsById[sid];
          html.push("<button class='chip-btn is-cross' data-jump='" + esc(sid) + "'>Пара " + esc(sid) + (sp && sp.floor !== pt.floor ? " (" + sp.floor + " эт.)" : "") + "</button>");
        });
        html.push("</div></div>");
      });
      html.push("</div>");
    }

    // Обратные связи светильника
    if (pt.controlledBy && pt.controlledBy.length) {
      html.push("<div class='insp-block'><div class='insp-label'>Чем включается</div><div class='key-chips'>");
      pt.controlledBy.forEach(function (cb) {
        html.push("<button class='chip-btn' data-jump='" + esc(cb.switchId) + "'><i class='dot' style='background:" + cb.color + ";margin-right:4px'></i>" + esc(cb.switchId) + " (кл." + cb.keyNum + ", " + esc(cb.switchRoom) + ")</button>");
      });
      html.push("</div></div>");
    } else if (pt.autoControl) {
      html.push("<div class='insp-block'><div class='insp-label'>Как включается</div><div class='insp-text'>" + esc(pt.autoControl.text) + "</div>");
      if (pt.autoControl.relatedIds && pt.autoControl.relatedIds.length) {
        html.push("<div class='key-chips'>");
        pt.autoControl.relatedIds.forEach(function (rid) {
          html.push("<button class='chip-btn' data-jump='" + esc(rid) + "'>" + esc(rid) + "</button>");
        });
        html.push("</div>");
      }
      html.push("</div>");
    }

    // Кнопка показать кабель
    var cab = DATA.cables.find(function (c) { return c.pointIds.indexOf(pt.id) !== -1; });
    if (cab) {
      html.push("<div class='insp-block'><button class='chip-btn' data-cable='" + esc(cab.id) + "'>Показать трассу кабеля " + esc(cab.group) + " (~" + cab.lengthM + " м)</button></div>");
    }

    // Свёрнутые маловажные подробности
    var d = pt.details;
    html.push("<details class='tech-details'><summary>Маловажные подробности (для электрика)</summary>");
    html.push("<div class='tech-grid'>");
    html.push("<div class='tech-k'>Код точки</div><div class='tech-v'>" + esc(d.id) + "</div>");
    html.push("<div class='tech-k'>Группа</div><div class='tech-v'>" + esc(d.group || "нет") + "</div>");
    if (d.groupName) html.push("<div class='tech-k'>Линия</div><div class='tech-v'>" + esc(d.groupName) + "</div>");
    if (d.cable) html.push("<div class='tech-k'>Кабель</div><div class='tech-v'>" + esc(d.cable) + "</div>");
    if (d.breaker) html.push("<div class='tech-k'>Автомат</div><div class='tech-v'>" + esc(d.breaker) + "</div>");
    html.push("<div class='tech-k'>Координаты</div><div class='tech-v'>" + esc(d.coordsMm) + "</div>");
    if (d.rawNote) html.push("<div class='tech-k'>Из чертежа</div><div class='tech-v' style='font-family:var(--font)'>" + esc(d.rawNote) + "</div>");
    html.push("</div></details>");
    html.push("</div>");

    // Подвал: Пред / След по комнате
    var rIds = (roomsById[pt.roomId] && roomsById[pt.roomId].pointIds) || [];
    var idx = rIds.indexOf(pt.id);
    var prevId = idx > 0 ? rIds[idx - 1] : (rIds.length ? rIds[rIds.length - 1] : null);
    var nextId = idx < rIds.length - 1 ? rIds[idx + 1] : (rIds.length ? rIds[0] : null);
    html.push("<div class='insp-foot'>");
    html.push("<button class='foot-btn' id='btn-prev-pt' data-jump='" + esc(prevId) + "'>Пред. точка</button>");
    html.push("<button class='foot-btn is-accent' id='btn-next-pt' data-jump='" + esc(nextId) + "'>След. точка (" + (idx + 1) + "/" + rIds.length + ")</button>");
    html.push("</div>");

    insp.innerHTML = html.join("");
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-electric", floor: pt.floor, roomId: pt.roomId, roomName: pt.roomName,
      targetKey: "elec:" + pt.id, itemKind: "elec", itemTypeRu: CAT_LABEL[pt.category] || "Точка электрики",
      itemId: pt.id, itemTitle: pt.title, coords: { x: pt.x, y: pt.y, z: pt.z }, wall: pt.wall || "",
    });

    insp.querySelector("#insp-close-btn").onclick = function () {
      state.selectedPointId = null;
      insp.hidden = true;
      clearOverlay();
      applySceneVisibility();
      renderSidebar();
      emitContextChanged();
    };
    insp.querySelectorAll("[data-jump]").forEach(function (btn) {
      btn.onclick = function () { selectPoint(btn.getAttribute("data-jump"), true); };
    });
    insp.querySelectorAll("[data-open-panel]").forEach(function (btn) {
      btn.onclick = function () { selectPanel(btn.getAttribute("data-open-panel"), false); };
    });
    insp.querySelectorAll("[data-cable]").forEach(function (btn) {
      btn.onclick = function () { selectCable(btn.getAttribute("data-cable")); };
    });
  }

  function renderInspectorForCable(cab) {
    var insp = document.getElementById("inspector");
    var html = [];
    html.push("<div class='insp-head'><div>");
    html.push("<div class='insp-badges'><span class='badge'>" + (cab.floor + " этаж") + "</span><span class='badge'>~" + cab.lengthM + " м</span></div>");
    html.push("<h3 class='insp-title'>" + esc(cab.title) + "</h3>");
    html.push("</div><button class='insp-close' id='insp-close-btn'>x</button></div>");

    html.push("<div class='insp-body'>");
    html.push("<div class='insp-block'><div class='insp-label'>Где идёт трасса</div><div class='insp-loc'>" + esc(cab.whereRuns) + "</div></div>");
    html.push("<div class='insp-block'><div class='insp-label'>Почему так сделано</div><div class='insp-text'>" + esc(cab.why) + "</div></div>");
    html.push("<div class='insp-block'><div class='insp-label'>Точки на этой линии (" + cab.pointIds.length + ")</div><div class='key-chips'>");
    cab.pointIds.forEach(function (pid) {
      var p = pointsById[pid];
      if (!p) return;
      html.push("<button class='chip-btn' data-jump='" + esc(pid) + "'>" + esc(pid) + " " + esc(p.title.slice(0, 18)) + "</button>");
    });
    html.push("</div></div>");
    html.push("<details class='tech-details' open><summary>Подробности линии</summary><div class='tech-grid'>");
    html.push("<div class='tech-k'>Кабель</div><div class='tech-v'>" + esc(cab.cableSpec) + "</div>");
    html.push("<div class='tech-k'>Автомат</div><div class='tech-v'>" + esc(cab.breaker) + "</div>");
    html.push("<div class='tech-k'>Ориентир</div><div class='tech-v'>~" + cab.lengthM + " метров (с запасом 15%)</div>");
    html.push("</div></details></div>");

    insp.innerHTML = html.join("");
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-electric", floor: cab.floor, roomId: (cab.rooms && cab.rooms[0]) || "", roomName: "",
      targetKey: "cable:" + cab.id, itemKind: "cable", itemTypeRu: "Кабель",
      itemId: cab.id, itemTitle: cab.title, coords: null, wall: "",
    });
    insp.querySelector("#insp-close-btn").onclick = function () {
      state.selectedCableId = null;
      insp.hidden = true;
      clearOverlay();
      applySceneVisibility();
      emitContextChanged();
    };
    insp.querySelectorAll("[data-jump]").forEach(function (btn) {
      btn.onclick = function () { selectPoint(btn.getAttribute("data-jump"), true); };
    });
  }

  // === Левая панель: Комнаты / Вопросы Владу / Поиск ===
  function renderSidebar() {
    var box = document.getElementById("sb-content");
    var q = state.search.trim().toLowerCase();

    var vladPts = DATA.points.filter(function (p) { return !!p.vladFlag; });
    document.getElementById("vlad-count").textContent = vladPts.length;

    var doneCount = DATA.rooms.filter(function (r) { return !!state.doneRooms[r.id]; }).length;
    document.getElementById("progress-text").textContent = "Разобрано " + doneCount + " из " + DATA.rooms.length;
    document.getElementById("progress-fill").style.width = Math.round((doneCount / DATA.rooms.length) * 100) + "%";

    // Поиск перекрывает вкладки
    if (q) {
      var found = DATA.points.filter(function (p) {
        var hay = (p.id + " " + p.title + " " + p.what + " " + p.roomName + " " + p.group + " " + (p.vladFlag ? p.vladFlag.short : "")).toLowerCase();
        return hay.indexOf(q) !== -1;
      });
      document.getElementById("filter-hint").textContent = "Найдено: " + found.length;
      if (!found.length) {
        box.innerHTML = "<div class='insp-text' style='padding:12px;color:var(--muted)'>Ничего не нашлось. Попробуй: щит, чайник, лестница, В11, КЗТО.</div>";
        return;
      }
      box.innerHTML = found.slice(0, 60).map(function (p) {
        return "<button class='pt-item" + (p.id === state.selectedPointId ? " active" : "") + "' data-pick='" + esc(p.id) + "'>" +
          "<i class='dot' style='background:" + (p.vladFlag ? "#EF4444" : CAT_HEX[p.category]) + "'></i>" +
          "<span class='pt-title'>" + esc(p.title) + "</span>" +
          "<span class='pt-code'>" + esc(p.roomId) + " " + esc(p.id) + "</span></button>";
      }).join("");
      bindSidebarPickers(box);
      return;
    }

    document.getElementById("filter-hint").textContent = "";

    if (state.sbTab === "vlad") {
      var order = { critical: 0, important: 1, check: 2 };
      vladPts.sort(function (a, b) { return (order[a.vladFlag.severity] || 9) - (order[b.vladFlag.severity] || 9); });
      var sevTxt = { critical: "Критично", important: "Важно", check: "Уточнить" };
      box.innerHTML = vladPts.map(function (p) {
        return "<button class='vlad-card' data-pick='" + esc(p.id) + "'>" +
          "<div class='vlad-head'><span class='vlad-sev " + p.vladFlag.severity + "'>" + sevTxt[p.vladFlag.severity] + "</span>" +
          "<span class='pt-code'>" + esc(p.roomId) + " " + esc(p.id) + "</span></div>" +
          "<div class='vlad-title'>" + esc(p.vladFlag.short) + "</div>" +
          "<div class='vlad-q' style='color:#D1FAE5'>" + esc(p.vladFlag.stance || "") + "</div>" +
          "<div class='vlad-q' style='color:#FDE68A;margin-top:4px'>" + esc(p.vladFlag.question || "") + "</div></button>";
      }).join("");
      bindSidebarPickers(box);
      return;
    }

    // Вкладка Комнаты
    var sections = [
      { title: "1 этаж", list: DATA.rooms.filter(function (r) { return r.floor === 1; }) },
      { title: "2 этаж", list: DATA.rooms.filter(function (r) { return r.floor === 2; }) },
      { title: "Улица и участок", list: DATA.rooms.filter(function (r) { return r.floor === 0; }) },
    ];
    var html = [];
    sections.forEach(function (sec) {
      html.push("<div class='sb-section-title'>" + sec.title + "</div>");
      sec.list.forEach(function (r) {
        var done = !!state.doneRooms[r.id];
        html.push("<div class='room-row" + (r.id === state.activeRoomId ? " active" : "") + "' data-room='" + esc(r.id) + "'>" +
          "<button class='room-check" + (done ? " done" : "") + "' data-done='" + esc(r.id) + "' title='Отметить как разобранную'>v</button>" +
          "<span class='room-label'>" + esc(r.shortName) + "</span>" +
          "<span class='room-meta'>" + (r.vladCount ? "<span class='badge-warn'>" + r.vladCount + "</span>" : "") + "<span>" + r.pointIds.length + "</span></span>" +
          "</div>");
      });
    });

    // Разбор выбранной комнаты
    if (state.activeRoomId && roomsById[state.activeRoomId]) {
      var ar = roomsById[state.activeRoomId];
      html.push("<div class='room-detail'>");
      html.push("<h4>" + esc(ar.shortName) + "</h4>");
      if (ar.summary && ar.summary.logic) html.push("<p>" + esc(ar.summary.logic) + "</p>");
      if (ar.summary && ar.summary.focus) html.push("<div class='focus-box'>" + esc(ar.summary.focus) + "</div>");

      var grpOrder = ["switch", "socket", "light", "power_out", "panel", "low_voltage", "sensor", "outdoor"];
      grpOrder.forEach(function (cat) {
        var list = ar.pointIds.map(function (id) { return pointsById[id]; }).filter(function (p) { return p && p.category === cat; });
        if (!list.length) return;
        html.push("<div class='sb-section-title'>" + CAT_LABEL[cat] + " (" + list.length + ")</div>");
        list.forEach(function (p) {
          var qb = getSocketBadge(p);
          html.push("<button class='pt-item" + (p.id === state.selectedPointId ? " active" : "") + "' data-pick='" + esc(p.id) + "'>" +
            "<i class='dot' style='background:" + (p.vladFlag ? "#EF4444" : CAT_HEX[cat]) + "'></i>" +
            "<span class='pt-title'>" + esc(p.title) + "</span>" +
            (qb ? "<span class='pt-qty'>" + esc(qb) + "</span>" : "") +
            "<span class='pt-code'>" + esc(p.id) + "</span></button>");
        });
      });
      html.push("</div>");
    }

    box.innerHTML = html.join("");
    box.querySelectorAll("[data-room]").forEach(function (row) {
      row.onclick = function (e) {
        if (e.target.hasAttribute("data-done")) return;
        selectRoom(row.getAttribute("data-room"));
      };
    });
    box.querySelectorAll("[data-done]").forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var rid = btn.getAttribute("data-done");
        state.doneRooms[rid] = !state.doneRooms[rid];
        saveDone();
        renderSidebar();
      };
    });
    bindSidebarPickers(box);
  }

  function bindSidebarPickers(box) {
    box.querySelectorAll("[data-pick]").forEach(function (btn) {
      btn.onclick = function () { selectPoint(btn.getAttribute("data-pick"), true); };
    });
  }

  // === Встроенный справочник и интерактивный щит ===
  function renderGuide(tab) {
    var body = document.getElementById("guide-body");
    document.querySelectorAll(".m-tab").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-gtab") === tab);
    });

    if (tab === "vlad") {
      var list = [
        ["1. Выключатели В7 и В8 на бетонной колонне", "Твоё решение: несущий бетон НЕ штробим. Либо плоские подрозетники в слое штукатурки/обшивки, либо сдвигаем рамку на 20-30 см на соседний газобетон.", "Уточнить у Влада: фактическую толщину штукатурки на колонне и что удобнее сделать."],
        ["2. Варочная 7 кВт при вводе 15 кВт (E01)", "Твоё решение: кабель 5×4 мм² на 2 фазы (L1+L2) прямо на клеммник без розетки, плюс реле приоритета на посудомойку, стиралку и улицу.", "Уточнить у Влада: какой бренд реле приоритета он ставит и как лучше сбалансировать фазы."],
        ["3. Пучок 6 подземных гильз Г-1..Г-6 из котельной", "Твоё решение: заложить все 6 труб ПНД одним пучком на глубине -70 см с вылетом 2 м до бетонирования отмостки. Септик (Г-4) строго на неотключаемой линии.", "Уточнить у Влада: нужны ли протяжки-проволоки внутри пустых труб и уклон от дома."],
        ["4. Оба щита в котельной (ЩР-1 и слаботочка в SRV15)", "Твоё решение: это уже окончательно (в прихожей сейчас временные). Всё сводим на стену между дверью и окном в котельной 1.5 после плитки.", "Уточнить у Влада: встроенный или навесной шкаф на 72 модуля и как развести пучки при подъёме на 2 этаж."],
        ["5. Диммеры и сцены «Кино» / «Отдых» (гостиная 1.2)", "Твоё решение: диммируемые блоки питания 24 В + глубокие подрозетники 60 мм с отдельным нулём (или кнопки к умным реле в щите).", "Уточнить у Влада: какую схему он чаще обслуживает и где лучше спрятать блоки питания."],
        ["6. Розетка холодильника E04", "Твоё решение: опустить с 205 см вниз в цоколь 10 см, чтобы не зависеть от длины шнура модели и иметь быстрый доступ.", "Уточнить у Влада: согласен ли опустить точку."],
        ["7. Розетка в откосе ОК-10 (E2311)", "Твоё решение: отказаться (портит вид откоса; гирлянду при желании можно включить от розетки у столика).", "Подтвердить с Умаром и вычеркнуть."],
        ["8. Электрокарнизы во всех жилых комнатах", "Твоё решение: кинуть дешёвый кабель 220 В в нишах штор гостиной (E39/E40), спальни родителей (E2315/E2316) и обеих детских ДО натяжного потолка. Моторы можно докупить позже.", "Уточнить у Влада доплату за эти хвосты и откуда удобнее брать питание."],
        ["9. Ночники-облака (L2117/L2217) и датчик холла E2705", "Твоё решение: для облаков вывести 24 В за фигуру и включать своей кнопкой/пультом; от датчика E2705 в холле 2 эт. отказаться (ночью уже есть ступени и автоленты в с/у).", "Уточнить у Влада доступное место под маленькие блоки питания 24 В."],
        ["10. Вытяжки Дмитрия и газ", "Твоё решение: не смешивать зоны ответственности. Влад оставляет хвосты кабеля в с/у под вытяжки Дмитрия и розетку IP44 для датчика газа (50 см от трубы).", "Стыковка с Дмитрием и газовщиками по схеме."],
      ];
      body.innerHTML = "<div class='step-list'>" + list.map(function (it) {
        return "<div class='step-item'><strong>" + esc(it[0]) + "</strong><p style='color:#DCFCE7;margin-bottom:4px'>" + esc(it[1]) + "</p><p style='color:#FDE68A;font-size:12px'>" + esc(it[2]) + "</p></div>";
      }).join("") + "</div>";
      return;
    }

    if (tab === "shield") {
      var sh = DATA.shield;
      var html = [];
      html.push("<p style='margin:0 0 10px;color:#D1D6E0;font-size:13px'><strong>Где стоит:</strong> " + esc(sh.location) + "<br><strong>Ввод:</strong> " + esc(sh.input) + "</p>");
      html.push("<div class='shield-chain'>" + sh.introChain.map(function (c) {
        return "<div class='chain-step'><strong>" + esc(c.name) + "</strong><span>" + esc(c.plain) + "</span></div>";
      }).join("") + "</div>");
      html.push("<div class='phase-row'>" + sh.balance.map(function (b) {
        var pct = Math.min(100, Math.round((b.amp / b.limit) * 100));
        return "<div class='phase-box'><div class='phase-top'><span>Фаза " + b.phase + "</span><span>" + b.kw + " кВт (" + b.amp + " / " + b.limit + " А)</span></div><div class='phase-track'><div class='phase-fill' style='width:" + pct + "%'></div></div></div>";
      }).join("") + "</div>");
      html.push("<p style='margin:0 0 8px;color:var(--muted);font-size:12px'>Нажми на любую линию ниже, чтобы подсветить её кабель прямо на 3D-модели.</p>");
      html.push("<div class='bus-grid'>" + sh.buses.map(function (bus) {
        return "<div class='bus-col'><div class='bus-title' style='color:" + bus.color + "'>" + esc(bus.title) + "</div>" +
          "<div class='bus-sub'>" + esc(bus.subtitle) + "</div>" +
          bus.rows.map(function (r) {
            return "<button class='bus-row' data-shield-grp='" + esc(r.group) + "'>" +
              "<div class='bus-row-top'><span>" + esc(r.group) + "</span><span style='color:var(--muted)'>" + esc(r.phase) + "</span></div>" +
              "<div class='bus-row-desc'>" + esc(r.what) + "</div>" +
              "<div class='bus-row-spec'>" + esc(r.spec) + "</div></button>";
          }).join("") + "</div>";
      }).join("") + "</div>");
      body.innerHTML = html.join("");

      body.querySelectorAll("[data-shield-grp]").forEach(function (btn) {
        btn.onclick = function () {
          var g = btn.getAttribute("data-shield-grp");
          var cab = DATA.cables.find(function (c) { return c.group === g || c.group.indexOf(g) === 0; });
          document.getElementById("guide-modal").hidden = true;
          if (cab) {
            state.cableMode = "active";
            selectCable(cab.id);
          } else {
            selectPoint("E60", true);
          }
        };
      });
      return;
    }

    if (tab === "dict") {
      var terms = [
        ["Щит (ЩР-1)", "Главный шкаф, куда приходит провод с улицы. Внутри делит дом на отдельные безопасные линии (группы) с автоматами."],
        ["Автомат", "Предохранитель: если включили слишком много всего или случилось замыкание, он сам щёлкает и спасает провод от плавления и пожара."],
        ["УЗО и АВДТ", "Защита жизни человека. Если ток «утекает» не туда (например, попала вода или кто-то задел оголённый провод), выключает линию за доли секунды. АВДТ = автомат и УЗО в одном корпусе."],
        ["3 фазы и 15 кВт", "В дом заходят три провода питания, примерно по 5,5 кВт на каждый. Важно разложить мощную технику равномерно, чтобы одна фаза не выбивала весь дом."],
        ["Реле приоритета (РП)", "Умный контроллер в щите: если одновременно включить плиту, духовку и чайник, оно на пару минут ставит на паузу посудомойку или стиралку, чтобы не отрубился свет во всём доме."],
        ["Контактор (мастер-свет)", "Сильное реле в щите, которым управляет клавиша В11 у входной двери. Нажал одну кнопку и погас весь свет в доме (а холодильник и котёл продолжают работать)."],
        ["КУП (уравнивание потенциалов)", "Незаметная коробка в каждом санузле, соединяющая заземление с трубами и металлом. Страховка от удара током в мокрой душевой или ванне."],
        ["Сечение 1,5 / 2,5 / 4 мм²", "Толщина медной жилы: 1,5 идёт на свет, 2,5 на обычные розетки, толстый кабель 5×4 на мощную варочную панель."],
        ["PoE (интернет + питание)", "Один сетевой провод питает потолочный Wi-Fi или уличную камеру без отдельной розетки 220 В рядом."],
        ["RS-485 (у конвекторов)", "Тонкий провод управления от настенного термостата к вентиляторам напольных конвекторов КЗТО под окнами."],
      ];
      body.innerHTML = "<div class='ref-grid'>" + terms.map(function (t) {
        return "<div class='ref-box'><h3>" + esc(t[0]) + "</h3><p>" + esc(t[1]) + "</p></div>";
      }).join("") + "</div>";
      return;
    }

    if (tab === "conduits") {
      body.innerHTML = "<div class='ref-grid'>" +
        "<div class='ref-box'><h3>Что такое гофра и зачем она нужна</h3><p>Гибкая защитная трубка, в которую прячут кабель. Обязательна в полу под стяжкой (защищает от ударов лопатой, бетона и влаги), на чердаке и в сгораемых конструкциях. На гладкой стене из газобетона под штукатурку кабель ВВГнг(А)-LS обычно крепят без гофры.</p></div>" +
        "<div class='ref-box'><h3>Что такое трубы ПНД (гильзы Г-1..Г-6)</h3><p>Жёсткие чёрные пластиковые трубы для земли. Их закладывают из котельной на -70 см с вылетом 2 метра за отмостку сейчас, чтобы потом можно было протянуть кабель к воротам, бане, зарядке авто и септику, НЕ ломая готовую отмостку.</p></div>" +
        "<div class='ref-box'><h3>Где можно и где нельзя штробить</h3><p>В газобетоне канавки (штробы) под провод режут строго вертикально к розеткам (чтобы потом не попасть сверлом, вешая полку). Несущие бетонные колонны и ригели горизонтально штробить ЗАПРЕЩЕНО: ослабляется каркас дома. Именно поэтому выключатели В7 и В8 нужно обсудить с Владом.</p></div>" +
        "<div class='ref-box'><h3>Зачем кабель ВВГнг(А)-LS</h3><p>Это обязательный пожаробезопасный медный кабель: «нг» значит не поддерживает горение, «LS» значит при перегреве почти не даёт едкого дыма. С учётом истории прошлого дома экономить на марке кабеля нельзя.</p></div>" +
        "</div>";
      return;
    }

    if (tab === "order") {
      var steps = [
        ["Этап 1. Срочно до заливки стяжки 1 этажа", "Проложить в полу в гофре 10 линий к конвекторам КЗТО (24 В + заземление + RS-485), кабель к напольному лючку гостиной E37, вывести наружу пучок 6 подземных гильз Г-1..Г-6 (глубина -70 см) и кабель к свету ступеней лестницы (оставить бетонную зону без тёплого пола под опоры лестницы)."],
        ["Этап 2. Черновой монтаж (стены и потолок)", "Штробы в газобетоне, протяжка всех линий по потолку и вертикально к подрозетникам (сначала без механизмов). Фотографируем КАЖДУЮ стену с рулеткой до штукатурки, чтобы потом навсегда знать, где лежит провод."],
        ["Этап 3. Штукатурка, потолки и сборка щита", "После выравнивания стен вмазывают подрозетники (на 1 эт. чистый пол +11 см от ленты, на 2 эт. +12 см от плиты!), монтируют и подписывают щит ЩР-1, выводят хвосты под свет и карнизы до натяжки потолка."],
        ["Этап 4. Чистовой монтаж и приёмка", "Установка чёрных матовых розеток и выключателей Werkel, светильников и камер. Приёмка: Влад оставляет в дверце щита понятную схему (какой автомат за что отвечает), проверяет УЗО кнопкой «Тест» и замеряет сопротивление изоляции."],
      ];
      body.innerHTML = "<div class='step-list'>" + steps.map(function (s) {
        return "<div class='step-item'><strong>" + esc(s[0]) + "</strong><p>" + esc(s[1]) + "</p></div>";
      }).join("") + "</div>";
      return;
    }

    if (tab === "roles") {
      body.innerHTML = "<div class='ref-grid'>" +
        "<div class='ref-box'><h3>Влад (электрик)</h3><p>Щит ЩР-1, все кабели, розетки, выключатели, реле приоритета, заземление, КУП в санузлах, провода под камеры/Wi-Fi/дым/КЗТО и уличные выводы по альбому 27.12.</p></div>" +
        "<div class='ref-box'><h3>Умар и Фарход (сантехника и котельная)</h3><p>Котёл, бойлер, коллекторы тёплого пола, фильтры, трубы воды к уличным кранам К1/К2, стояк канализации, короба инсталляций в санузлах и сама конструкция лестницы.</p></div>" +
        "<div class='ref-box'><h3>Дмитрий (вентиляция и кондиционеры)</h3><p>Вся вытяжка в санузлах, приточно-вытяжная установка и трассы кондиционеров (включая блок внутри кабинета 2.8 над дверью). Влад только подводит кабель питания в указанную Дмитрием точку.</p></div>" +
        "<div class='ref-box'><h3>Газовая организация</h3><p>Проект газа, газовая труба, подключение газового котла и монтаж датчика утечки газа с клапаном (E77). Влад только подводит питание не ближе 50 см от трубы.</p></div>" +
        "</div>";
    }
  }

  // === Синхронизация кнопок верхней панели ===
  function syncTopbarButtons() {
    document.querySelectorAll("[data-floor]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-floor") === state.floor);
    });
    document.querySelectorAll("[data-walls]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-walls") === state.walls);
    });
    document.getElementById("btn-furn").classList.toggle("active", state.showFurn);
    var cabBtn = document.getElementById("btn-cables");
    cabBtn.classList.toggle("active", state.cableMode !== "off");
    cabBtn.textContent = state.cableMode === "off" ? "Кабели: выкл" : (state.cableMode === "active" ? "Кабели: актив." : "Кабели: все");
    document.getElementById("btn-vlad-only").classList.toggle("active", state.vladOnly);
    var vpDot = document.getElementById("vp-dot");
    if (vpDot) {
      vpDot.hidden = !(state.cableMode !== "off" || state.vladOnly || !state.showFurn);
    }
  }

  function closeViewMenu() {
    document.body.classList.remove("view-menu-open");
    var btn = document.getElementById("btn-view-menu");
    if (btn) btn.classList.remove("active");
  }

  function toggleViewMenu() {
    var open = !document.body.classList.contains("view-menu-open");
    if (open && window.innerWidth <= 900) {
      document.body.classList.add("sidebar-closed");
    }
    document.body.classList.toggle("view-menu-open", open);
    var btn = document.getElementById("btn-view-menu");
    if (btn) btn.classList.toggle("active", open);
  }

  // Standalone-ссылка возврата в Пульт (скрыта внутри iframe)
  (function initStandaloneBack() {
    var back = document.getElementById("btn-back-hub");
    if (!back) return;
    var inFrame = false;
    try { inFrame = (window.self !== window.top); } catch (e) { inFrame = true; }
    if (!inFrame) {
      back.href = "../../index.html";
      back.hidden = false;
    }
  })();

  // === События интерфейса ===
  document.querySelectorAll("[data-floor]").forEach(function (btn) {
    btn.onclick = function () {
      state.floor = btn.getAttribute("data-floor");
      syncTopbarButtons();
      applySceneVisibility();
      resetCameraForFloor();
      emitContextChanged();
    };
  });

  function openNotesModal() {
    if (!Notes) return;
    Notes.openModal({
      getFloor: function () { return state.floor; },
      onJump: function (rec) {
        if (!rec) return;
        if (rec.itemKind === "elec" && pointsById[rec.itemId]) { selectPoint(rec.itemId, true); return; }
        if (rec.itemKind === "panel" && panelsById[rec.itemId]) { selectPanel(rec.itemId, true); return; }
        if (rec.itemKind === "cable" && cablesById[rec.itemId]) { selectCable(rec.itemId); return; }
        if (rec.itemKind === "furn" && rec.roomId && furnByUid[rec.roomId + ":" + rec.itemId]) {
          selectFurn(rec.roomId + ":" + rec.itemId, true); return;
        }
        if ((rec.itemKind === "window" || rec.itemKind === "door" || rec.itemKind === "opening" || rec.itemKind === "wall") && rec.targetKey) {
          var rawId = rec.targetKey.slice(rec.targetKey.indexOf(":") + 1);
          if (structById[rawId]) { selectStruct(rec.itemKind, rawId, true); return; }
        }
        if (rec.roomId && roomsById[rec.roomId]) { selectRoom(rec.roomId); return; }
        if (rec.floor != null) {
          state.floor = String(rec.floor);
          syncTopbarButtons(); applySceneVisibility(); resetCameraForFloor();
        }
      },
    });
  }
  var notesBtn = document.getElementById("btn-notes");
  if (notesBtn) notesBtn.onclick = openNotesModal;

  function applyExternalContext(msg) {
    if (!msg) return;
    suppressContextEmit = true;
    try {
      if (msg.floor != null && (msg.floor === "all" || msg.floor === 0 || msg.floor === 1 || msg.floor === 2 || msg.floor === "0" || msg.floor === "1" || msg.floor === "2")) {
        state.floor = String(msg.floor);
        syncTopbarButtons();
        applySceneVisibility();
      }
      if (msg.itemId) {
        if ((msg.itemKind === "elec" || msg.itemKind === "point") && pointsById[msg.itemId]) { selectPoint(msg.itemId, true); return; }
        if (msg.itemKind === "panel" && panelsById[msg.itemId]) { selectPanel(msg.itemId, true); return; }
        if (msg.itemKind === "cable" && cablesById[msg.itemId]) { selectCable(msg.itemId); return; }
        if (msg.itemKind === "furn" && furnByUid[msg.itemId]) { selectFurn(msg.itemId, true); return; }
        if (structById[msg.itemId]) { selectStruct(structById[msg.itemId].kind, msg.itemId, true); return; }
      }
      if (msg.roomId && roomsById[msg.roomId]) { selectRoom(msg.roomId); return; }
      resetCameraForFloor();
    } finally {
      suppressContextEmit = false;
    }
  }
  window.addEventListener("message", function (e) {
    var msg = e && e.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "fh177:setContext") applyExternalContext(msg);
    else if (msg.type === "fh177:openNotes") openNotesModal();
  });

  document.querySelectorAll("[data-walls]").forEach(function (btn) {
    btn.onclick = function () {
      state.walls = btn.getAttribute("data-walls");
      syncTopbarButtons();
      applySceneVisibility();
    };
  });

  document.getElementById("btn-furn").onclick = function () {
    state.showFurn = !state.showFurn;
    syncTopbarButtons();
    applySceneVisibility();
  };

  document.getElementById("btn-cables").onclick = function () {
    state.cableMode = state.cableMode === "off" ? "active" : (state.cableMode === "active" ? "all" : "off");
    syncTopbarButtons();
    applySceneVisibility();
  };

  document.getElementById("btn-vlad-only").onclick = function () {
    state.vladOnly = !state.vladOnly;
    syncTopbarButtons();
    applySceneVisibility();
  };

  document.getElementById("btn-reset-cam").onclick = function () {
    closeViewMenu();
    resetCameraForFloor();
  };

  var viewMenuBtn = document.getElementById("btn-view-menu");
  if (viewMenuBtn) {
    viewMenuBtn.onclick = function (e) {
      e.stopPropagation();
      toggleViewMenu();
    };
  }

  document.getElementById("btn-toggle-sidebar").onclick = function () {
    closeViewMenu();
    document.body.classList.toggle("sidebar-closed");
  };

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      closeViewMenu();
      document.getElementById("guide-modal").hidden = true;
    }
  });

  document.querySelectorAll(".sb-tab").forEach(function (tab) {
    tab.onclick = function () {
      state.sbTab = tab.getAttribute("data-sbtab");
      document.querySelectorAll(".sb-tab").forEach(function (t) { t.classList.toggle("active", t === tab); });
      renderSidebar();
    };
  });

  document.getElementById("search-input").addEventListener("input", function (e) {
    state.search = e.target.value;
    renderSidebar();
  });

  document.getElementById("btn-guide").onclick = function () {
    renderGuide("vlad");
    document.getElementById("guide-modal").hidden = false;
  };
  document.getElementById("guide-close").onclick = function () {
    document.getElementById("guide-modal").hidden = true;
  };
  document.getElementById("guide-modal").addEventListener("click", function (e) {
    if (e.target.id === "guide-modal") e.target.hidden = true;
  });
  document.querySelectorAll(".m-tab").forEach(function (t) {
    t.onclick = function () { renderGuide(t.getAttribute("data-gtab")); };
  });

  window.addEventListener("resize", function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // === Цикл проекции 3D-подписей и рендера ===
  var tmpV = new THREE.Vector3();
  function projectLabels() {
    var w = window.innerWidth, h = window.innerHeight;
    for (var i = 0; i < activeLabels.length; i++) {
      var item = activeLabels[i];
      if (item.el.style.display === "none") continue;
      tmpV.copy(item.pos3D).project(camera);
      if (tmpV.z > 1 || tmpV.z < -1) {
        item.el.style.opacity = "0";
        continue;
      }
      var sx = (tmpV.x * 0.5 + 0.5) * w;
      var sy = (-tmpV.y * 0.5 + 0.5) * h;
      item.el.style.left = sx.toFixed(1) + "px";
      item.el.style.top = sy.toFixed(1) + "px";
      item.el.style.opacity = "1";
    }
  }

  function animate(now) {
    requestAnimationFrame(animate);
    if (animCam) {
      var k = Math.min(1, (now - animCam.t0) / animCam.dur);
      var ease = 1 - Math.pow(1 - k, 3);
      camTarget.lerpVectors(animCam.fromTarget, animCam.toTarget, ease);
      camSph.radius = animCam.fromSph.radius + (animCam.toSph.radius - animCam.fromSph.radius) * ease;
      camSph.phi = animCam.fromSph.phi + (animCam.toSph.phi - animCam.fromSph.phi) * ease;
      camSph.theta = animCam.fromSph.theta + (animCam.toSph.theta - animCam.fromSph.theta) * ease;
      applyCamera();
      if (k >= 1) animCam = null;
    }

    // Мягкая пульсация красных колец вопросов Владу
    var pulse = 1 + Math.sin(now * 0.004) * 0.14;
    for (var pid in pointVisuals) {
      var pv = pointVisuals[pid];
      if (pv.halo && pv.halo.visible) {
        pv.halo.quaternion.copy(camera.quaternion);
        pv.halo.scale.set(pulse, pulse, 1);
      }
    }
    for (var pnid in panelVisuals) {
      var pnv = panelVisuals[pnid];
      if (pnv.halo && pnv.halo.visible) {
        pnv.halo.quaternion.copy(camera.quaternion);
        pnv.halo.scale.set(pulse, pulse, 1);
      }
    }

    renderer.render(scene, camera);
    projectLabels();
  }

  // На мобильном по умолчанию прячем боковую панель, чтобы сразу видеть 3D
  if (window.innerWidth <= 900) {
    document.body.classList.add("sidebar-closed");
  }

  syncTopbarButtons();
  applySceneVisibility();
  renderSidebar();
  resetCameraForFloor();
  if (Notes) Notes.updateBadges();

  // Экспортируем пару методов для удобства отладки и автопроверки
  window.__ELEC_VIEWER__ = {
    selectPoint: selectPoint,
    selectPanel: selectPanel,
    selectCable: selectCable,
    selectFurn: selectFurn,
    selectStruct: selectStruct,
    selectRoom: selectRoom,
    openNotes: openNotesModal,
    getCameraState: function () {
      return {
        theta: camSph.theta,
        phi: camSph.phi,
        radius: camSph.radius,
        target: [camTarget.x, camTarget.y, camTarget.z],
      };
    },
    setWalls: function (w) {
      state.walls = w;
      syncTopbarButtons();
      applySceneVisibility();
    },
    setFurn: function (v) {
      state.showFurn = !!v;
      syncTopbarButtons();
      applySceneVisibility();
    },
    setFloor: function (fl) {
      state.floor = String(fl);
      syncTopbarButtons();
      applySceneVisibility();
      resetCameraForFloor();
    },
    setCableMode: function (m) {
      state.cableMode = m;
      syncTopbarButtons();
      applySceneVisibility();
    },
    openGuide: function (tab) {
      renderGuide(tab || "shield");
      document.getElementById("guide-modal").hidden = false;
    },
    closeGuide: function () {
      document.getElementById("guide-modal").hidden = true;
    },
    toggleViewMenu: toggleViewMenu,
    closeViewMenu: closeViewMenu,
  };

  requestAnimationFrame(animate);
})();
