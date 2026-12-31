/* Интерактивная 3D-модель сантехники и отопления дома DOMinGO FH-177.
 * Работает оффлайн и через file:// без сборщика и fetch().
 */
(function () {
  "use strict";

  var DATA = window.HOUSE_PLUMB_DATA;
  if (!DATA) {
    var fb = document.getElementById("webgl-fallback");
    document.getElementById("webgl-fallback-text").textContent = "Не найден data.js. Запустите tools/build_plumbing_3d_viewer.py.";
    fb.hidden = false;
    return;
  }
  var Notes = window.FH177Notes || null;
  var suppressContextEmit = false;
  var STRUCT_RU = { window: "Окно", door: "Дверь", opening: "Проём", wall: "Стена" };

  var MM = 0.001;
  var CAT_COLOR = {
    cold: 0x38BDF8,
    hot: 0xEF4444,
    recirc: 0xFB7185,
    sewer: 0xF59E0B,
    riser: 0xFBBF24,
    heating: 0xFB923C,
    equipment: 0x22C55E,
    sensor: 0x2DD4BF,
  };
  var CAT_HEX = {
    cold: "#38BDF8",
    hot: "#EF4444",
    recirc: "#FB7185",
    sewer: "#F59E0B",
    riser: "#FBBF24",
    heating: "#FB923C",
    equipment: "#22C55E",
    sensor: "#2DD4BF",
  };
  var CAT_LABEL = {
    cold: "Холодная вода",
    hot: "Горячая вода",
    recirc: "Рециркуляция и ПС",
    sewer: "Канализация",
    riser: "Стояк СТ-1",
    heating: "Отопление и КЗТО",
    equipment: "Оборудование",
    sensor: "Защита от протечек",
  };
  var PIPE_COLOR = {
    cold: 0x38BDF8,
    hot: 0xEF4444,
    recirc: 0xFB7185,
    sewer: 0xF59E0B,
    heating: 0xFB923C,
  };
  var PIPE_LABEL = {
    cold: "ХВС",
    hot: "ГВС",
    recirc: "Рециркуляция ГВС",
    sewer: "Канализация",
    heating: "Отопление КЗТО",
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

  var roomsById = {};
  DATA.rooms.forEach(function (r) { roomsById[r.id] = r; });
  var pointsById = {};
  DATA.points.forEach(function (p) { pointsById[p.id] = p; });
  var pipesById = {};
  DATA.pipes.forEach(function (p) { pipesById[p.id] = p; });

  var state = {
    floor: "1",            // "1" | "2" | "all" | "0"
    walls: "glass",        // "full" | "glass" | "low"
    pipeMode: "all",       // "all" | "water" | "heating" | "active" | "off"
    showUfh: false,
    showSubfloor: true,
    showFurn: true,
    decisionsOnly: false,
    sbTab: "rooms",
    search: "",
    activeRoomId: null,
    selectedPointId: null,
    selectedPipeId: null,
    selectedFurnUid: null,
    selectedStructId: null,
    selectedRoomInfoId: null,
    doneRooms: {},
  };

  try {
    var saved = localStorage.getItem("fh177_plumb_done_rooms");
    if (saved) state.doneRooms = JSON.parse(saved) || {};
  } catch (e) {}
  function saveDone() {
    try { localStorage.setItem("fh177_plumb_done_rooms", JSON.stringify(state.doneRooms)); } catch (e) {}
  }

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

  scene.add(new THREE.HemisphereLight(0xF5F7FA, 0x2B303C, 0.94));
  var sun = new THREE.DirectionalLight(0xFFF6E8, 0.72);
  sun.position.set(16, 22, 14);
  scene.add(sun);
  var fill = new THREE.DirectionalLight(0xC7D8F5, 0.36);
  fill.position.set(-14, 10, -18);
  scene.add(fill);

  var grid = new THREE.GridHelper(34, 34, 0x2C3240, 0x202530);
  grid.position.set(4.6, -0.34, -5.5);
  scene.add(grid);

  var gRooms = { 1: new THREE.Group(), 2: new THREE.Group(), 0: new THREE.Group() };
  var gWalls = { 1: [], 2: [] };
  var gFurn = { 1: [], 2: [] };
  var gFloors = {};
  var gSubfloor = new THREE.Group();
  var gUfh = { 1: new THREE.Group(), 2: new THREE.Group() };
  var gPoints = new THREE.Group();
  var gPipes = new THREE.Group();
  var gOverlay = new THREE.Group();

  scene.add(gRooms[1]);
  scene.add(gRooms[2]);
  scene.add(gRooms[0]);
  scene.add(gSubfloor);
  scene.add(gUfh[1]);
  scene.add(gUfh[2]);
  scene.add(gPoints);
  scene.add(gPipes);
  scene.add(gOverlay);

  var pointMeshes = [];
  var pointVisuals = {};
  var pipeObjects = {};
  var pipeHitMeshes = [];
  var furnHitMeshes = [];
  var furnByUid = {};
  var structHitMeshes = [];
  var structById = {};
  var floorHitMeshes = [];
  var activeLabels = [];

  function addEdgeOutline(mesh, color, opacity) {
    var eg = new THREE.EdgesGeometry(mesh.geometry, 28);
    var mat = new THREE.LineBasicMaterial({ color: color || 0x4A5160, transparent: opacity < 1, opacity: opacity || 0.34 });
    mesh.add(new THREE.LineSegments(eg, mat));
  }

  function makeBoxMm(x0, y0, z0, x1, y1, z1, mat) {
    var w = Math.max(Math.abs(x1 - x0) * MM, 0.015);
    var h = Math.max(Math.abs(z1 - z0) * MM, 0.015);
    var d = Math.max(Math.abs(y1 - y0) * MM, 0.015);
    var geo = new THREE.BoxGeometry(w, h, d);
    var mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((x0 + x1) * 0.5 * MM, (z0 + z1) * 0.5 * MM, -(y0 + y1) * 0.5 * MM);
    return mesh;
  }

  var wallMatFull = new THREE.MeshStandardMaterial({ color: 0xDFDDD6, roughness: 0.9, metalness: 0.02 });
  var wallMatGlass = new THREE.MeshStandardMaterial({ color: 0xD8D8D2, roughness: 0.7, metalness: 0.02, transparent: true, opacity: 0.28, depthWrite: false });
  var colMat = new THREE.MeshStandardMaterial({ color: 0x7A8291, roughness: 0.85, metalness: 0.08 });
  var glassWinMat = new THREE.MeshPhysicalMaterial({ color: 0x7DD3FC, transparent: true, opacity: 0.22, roughness: 0.1, depthWrite: false });
  var frameMat = new THREE.MeshStandardMaterial({ color: 0x4E3A2A, roughness: 0.65 });
  var doorMat = new THREE.MeshStandardMaterial({ color: 0xECEBE7, roughness: 0.7, transparent: true, opacity: 0.38, depthWrite: false });
  var railMat = new THREE.MeshStandardMaterial({ color: 0x93C5FD, roughness: 0.25, transparent: true, opacity: 0.42, depthWrite: false });
  var groundMat = new THREE.MeshStandardMaterial({ color: 0x1E232D, roughness: 0.96, side: THREE.DoubleSide });

  // Уличная оболочка
  (function buildOutdoorShell() {
    var otm = makeBoxMm(-1425, -1425, DATA.meta.zOutdoorF1 - 40, 10675, 12555, DATA.meta.zOutdoorF1, groundMat);
    addEdgeOutline(otm, 0x3D4657, 0.5);
    gRooms[0].add(otm);
    var porch = makeBoxMm(3425, -2125, DATA.meta.zOutdoorF1, 5825, -425, 0, new THREE.MeshStandardMaterial({ color: 0x3A3F4B, roughness: 0.9 }));
    addEdgeOutline(porch, 0x626C80, 0.5);
    gRooms[0].add(porch);
    var shell = makeBoxMm(-425, -425, DATA.meta.zOutdoorF1, 9675, 11555, DATA.meta.zOutdoorF1 + 6450,
      new THREE.MeshStandardMaterial({ color: 0xC8C4BC, roughness: 0.9, transparent: true, opacity: 0.32, depthWrite: false }));
    addEdgeOutline(shell, 0xE2E0DA, 0.42);
    gRooms[0].add(shell);
  })();

  // Подполье 1 этажа: плита -260 мм и бетонные ленты ростверка
  (function buildSubfloor() {
    var slab = makeBoxMm(-220, -220, -300, 9470, 11350, -260,
      new THREE.MeshStandardMaterial({ color: 0x1A2029, roughness: 0.95, transparent: true, opacity: 0.72 }));
    addEdgeOutline(slab, 0x334155, 0.4);
    gSubfloor.add(slab);
    var ribMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.85, transparent: true, opacity: 0.55, depthWrite: false });
    ((DATA.subfloor && DATA.subfloor.ribbons) || []).forEach(function (rb) {
      var b = rb.bbox;
      var m = makeBoxMm(b[0], b[1], -260, b[2], b[3], 0, ribMat);
      addEdgeOutline(m, 0x94A3B8, 0.38);
      gSubfloor.add(m);
    });
  })();

  // Зоны тёплого пола (1 и 2 этажи)
  (function buildUfhZones() {
    var actMat = new THREE.MeshBasicMaterial({ color: 0xFB923C, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
    var offMat = new THREE.MeshBasicMaterial({ color: 0x94A3B8, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
    (DATA.ufhZones || []).forEach(function (z) {
      var zBase = z.floor === 2 ? DATA.meta.zFloor2 : 0;
      var b = z.bbox;
      var m = makeBoxMm(b[0], b[1], zBase + 14, b[2], b[3], zBase + 26, z.active ? actMat : offMat);
      addEdgeOutline(m, z.active ? 0xFB923C : 0xEF4444, z.active ? 0.48 : 0.68);
      gUfh[z.floor].add(m);
    });
  })();

  // Стены 1 и 2 этажей
  [1, 2].forEach(function (fl) {
    var list = (DATA.floorWalls && DATA.floorWalls[fl]) || [];
    var fGrp = gRooms[fl];
    list.forEach(function (seg) {
      var b = seg.bbox, k = seg.kind;
      var mat = k === "column" ? colMat
              : k === "glass" ? glassWinMat
              : k === "frame" ? frameMat
              : k === "door" ? doorMat
              : k === "rail" ? railMat
              : wallMatGlass;
      var m = makeBoxMm(b[0], b[1], b[2], b[3], b[4], b[5], mat);
      var edgeCol = k === "glass" ? 0x7DD3FC : (k === "column" ? 0x9CA3AF : (k === "door" ? 0xCBD5E1 : (k === "rail" ? 0x60A5FA : 0x8F96A3)));
      addEdgeOutline(m, edgeCol, k === "glass" ? 0.5 : 0.26);
      fGrp.add(m);
      if (seg.id && (k === "glass" || k === "door" || k === "opening" || k === "wall" || k === "column")) {
        var sk = k === "glass" ? "window" : (k === "door" ? "door" : (k === "opening" ? "opening" : "wall"));
        structById[seg.id] = { id: seg.id, kind: sk, rawKind: k, mark: seg.mark || "", bbox: b, floor: fl };
        m.userData = { kind: sk, id: seg.id };
        structHitMeshes.push(m);
        if (k === "opening") m.material = new THREE.MeshBasicMaterial({ visible: false });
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

  // Полы и мебель
  DATA.rooms.forEach(function (room) {
    if (room.floor === 0) return;
    var fGrp = gRooms[room.floor];
    var z0 = room.zBase;
    if (room.polygon && room.polygon.length >= 3) {
      var shape = new THREE.Shape();
      var pts = room.id === "2.7"
        ? [[3250, 3540], [5345, 3540], [5345, 5975], [6130, 5975], [6130, 7084], [3130, 7084], [3130, 5975], [3925, 5975], [3925, 5725], [3250, 5725]]
        : room.polygon;
      pts.forEach(function (pt, idx) {
        if (idx === 0) shape.moveTo(pt[0] * MM, pt[1] * MM);
        else shape.lineTo(pt[0] * MM, pt[1] * MM);
      });
      shape.closePath();
      var fMat = new THREE.MeshStandardMaterial({
        color: room.id === "1.5" ? 0x2F3542 : (room.id.endsWith(".6") || room.id.endsWith(".5") ? 0x2A3A47 : 0x282C35),
        roughness: 0.92,
        transparent: true,
        opacity: room.floor === 1 ? 0.45 : 0.88,
        depthWrite: room.floor !== 1,
        side: THREE.DoubleSide,
      });
      var fMesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), fMat);
      fMesh.rotation.x = -Math.PI / 2;
      fMesh.position.y = z0 * MM;
      fMesh.userData = { kind: "room", id: room.id };
      fGrp.add(fMesh);
      gFloors[room.id] = { mesh: fMesh, floor: room.floor };
      floorHitMeshes.push(fMesh);
    }

    (room.furniture || []).forEach(function (it, fIdx) {
      var bb = it.bbox;
      if (!bb || bb.length < 4) return;
      var col = 0x566074, op = 0.42;
      var cat = it.cat || "";
      if (cat === "convector") { col = 0xFB923C; op = 0.72; }
      else if (cat === "stair") { col = 0x9C8468; op = 0.65; }
      else if (cat === "appliance" || cat === "equipment") { col = 0x3D6372; op = 0.62; }
      else if (cat === "sanitary" || cat === "shower" || cat === "tub") { col = 0x67A3C0; op = 0.56; }
      else if (cat === "tall" || cat === "base" || cat === "upper") { col = 0x6B6458; op = 0.36; }
      var fm = makeBoxMm(bb[0], bb[1], z0 + it.z0, bb[2], bb[3], z0 + Math.max(it.z1, it.z0 + 18),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.78, transparent: true, opacity: op, depthWrite: false }));
      addEdgeOutline(fm, cat === "convector" ? 0xFED7AA : 0xCBD5E1, cat === "convector" ? 0.6 : 0.14);
      if (cat === "convector" && pointsById[it.id]) {
        fm.userData = { kind: "point", id: it.id };
      } else {
        var fUid = it.uid || (room.id + ":" + (it.id || fIdx));
        furnByUid[fUid] = {
          uid: fUid, id: it.id || ("F" + (fIdx + 1)), roomId: room.id, roomName: room.fullName,
          floor: room.floor, cat: cat, name: it.name || it.id || "Элемент",
          bbox: bb, z0: it.z0 || 0, z1: it.z1 || 800, note: it.note || "",
          wMm: it.wMm || Math.abs(bb[2] - bb[0]), dMm: it.dMm || Math.abs(bb[3] - bb[1]), hMm: it.hMm || Math.max(0, (it.z1 || 800) - (it.z0 || 0)),
        };
        fm.userData = { kind: "furn", id: fUid };
      }
      fGrp.add(fm);
      gFurn[room.floor].push(fm);
      furnHitMeshes.push(fm);
    });
  });

  // 3D-маркеры точек
  DATA.points.forEach(function (pt) {
    var grp = new THREE.Group();
    grp.position.copy(to3D(pt.x, pt.y, pt.zAbs));
    var hasFlag = !!pt.decisionFlag;
    var baseColor = hasFlag ? 0xEF4444 : (CAT_COLOR[pt.category] || 0xFFFFFF);
    var mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: baseColor,
      emissiveIntensity: pt.category === "equipment" || hasFlag ? 0.42 : 0.25,
      roughness: 0.35,
      metalness: 0.1,
    });
    var mainMesh;
    if (pt.category === "equipment") {
      mainMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), mat);
    } else if (pt.category === "heating") {
      mainMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.12), mat);
    } else if (pt.category === "sensor") {
      mainMesh = new THREE.Mesh(new THREE.OctahedronGeometry(0.095), mat);
    } else if (pt.category === "sewer" || pt.category === "riser") {
      mainMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.10, 12), mat);
    } else {
      mainMesh = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 14), mat);
    }
    grp.add(mainMesh);

    var hit = new THREE.Mesh(new THREE.SphereGeometry(0.20, 8, 8), new THREE.MeshBasicMaterial({ visible: false }));
    hit.userData = { kind: "point", id: pt.id };
    grp.add(hit);
    pointMeshes.push(hit);

    var halo = null;
    if (hasFlag) {
      halo = new THREE.Mesh(
        new THREE.RingGeometry(0.13, 0.175, 24),
        new THREE.MeshBasicMaterial({ color: 0xEF4444, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
      );
      grp.add(halo);
    }

    gPoints.add(grp);
    pointVisuals[pt.id] = { group: grp, mainMesh: mainMesh, halo: halo, baseColor: baseColor, floor: pt.floor, roomId: pt.roomId, hasFlag: hasFlag };
  });

  // 3D-трассы труб (TubeGeometry, кликабельные)
  DATA.pipes.forEach(function (pipe) {
    if (!pipe.pts || pipe.pts.length < 2) return;
    var grp = new THREE.Group();
    var col = PIPE_COLOR[pipe.system] || 0x94A3B8;
    var radius = pipe.diameter >= 100 ? 0.046 : (pipe.diameter >= 50 ? 0.028 : 0.019);
    var lineMeshes = [];
    for (var i = 0; i < pipe.pts.length - 1; i++) {
      var a = to3D(pipe.pts[i][0], pipe.pts[i][1], pipe.pts[i][2]);
      var b = to3D(pipe.pts[i + 1][0], pipe.pts[i + 1][1], pipe.pts[i + 1][2]);
      if (a.distanceTo(b) < 0.01) continue;
      var curve = new THREE.LineCurve3(a, b);
      var mat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.72 });
      var mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 1, radius, 8, false), mat);
      grp.add(mesh);
      lineMeshes.push(mesh);

      var hitMesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 1, Math.max(radius + 0.035, 0.065), 6, false),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.userData = { kind: "pipe", id: pipe.id };
      grp.add(hitMesh);
      pipeHitMeshes.push(hitMesh);
    }
    gPipes.add(grp);
    pipeObjects[pipe.id] = { group: grp, lineMeshes: lineMeshes, pipe: pipe, baseColor: col };
  });

  // === Управление камерой ===
  var camTarget = new THREE.Vector3(4.6, 0.6, -5.5);
  var camSph = { radius: 18.5, phi: 0.78, theta: 0.42 };
  var animCam = null;

  function applyCamera() {
    var s = Math.sin(camSph.phi);
    camera.position.set(
      camTarget.x + camSph.radius * s * Math.sin(camSph.theta),
      camTarget.y + camSph.radius * Math.cos(camSph.phi),
      camTarget.z + camSph.radius * s * Math.cos(camSph.theta)
    );
    camera.lookAt(camTarget);
  }

  function animateCameraTo(target, radius, phi, theta, dur) {
    animCam = {
      t0: performance.now(),
      dur: dur || 420,
      fromTarget: camTarget.clone(),
      toTarget: target.clone(),
      fromSph: { radius: camSph.radius, phi: camSph.phi, theta: camSph.theta },
      toSph: { radius: radius, phi: phi, theta: theta },
    };
  }

  function resetCameraForFloor() {
    var f = state.floor;
    if (f === "1") animateCameraTo(new THREE.Vector3(4.8, 0.2, -5.5), 16.5, 0.76, 0.50);
    else if (f === "2") animateCameraTo(new THREE.Vector3(4.8, DATA.meta.zFloor2 * MM + 0.3, -5.5), 16.5, 0.76, 0.50);
    else if (f === "0") animateCameraTo(new THREE.Vector3(4.8, 0.9, -5.5), 22.0, 1.05, 0.75);
    else animateCameraTo(new THREE.Vector3(4.8, 2.2, -5.5), 22.5, 0.92, 0.62);
  }

  // Pointer & touch
  var dom = renderer.domElement;
  var dragging = false, dragMode = "orbit", lastX = 0, lastY = 0, downX = 0, downY = 0;

  function panBy(dx, dy) {
    var speed = camSph.radius * 0.0014;
    var right = new THREE.Vector3();
    var up = new THREE.Vector3();
    camera.getWorldDirection(new THREE.Vector3());
    right.setFromMatrixColumn(camera.matrix, 0);
    up.setFromMatrixColumn(camera.matrix, 1);
    camTarget.addScaledVector(right, -dx * speed);
    camTarget.addScaledVector(up, dy * speed);
    applyCamera();
  }

  dom.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  dom.addEventListener("pointerdown", function (e) {
    closeViewMenu();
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
      var dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      if (dragMode === "orbit") {
        camSph.theta -= dx * 0.0065;
        camSph.phi = Math.max(0.18, Math.min(Math.PI / 2 - 0.03, camSph.phi - dy * 0.0065));
        applyCamera();
      } else { panBy(dx, dy); }
      hoverTip.hidden = true;
      return;
    }
    updateHover(e.clientX, e.clientY);
  });
  window.addEventListener("pointerup", function (e) {
    if (e.pointerType === "touch" || !dragging) return;
    dragging = false;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) < 6) handlePick(e.clientX, e.clientY);
  });
  dom.addEventListener("wheel", function (e) {
    e.preventDefault();
    animCam = null;
    camSph.radius = Math.max(2.2, Math.min(48, camSph.radius * (e.deltaY > 0 ? 1.1 : 0.91)));
    applyCamera();
  }, { passive: false });

  var tapStart = null, touchDist = 0, touchMid = { x: 0, y: 0 };
  var multiTouchLock = false, lastMultiTouchEnd = 0, MULTITOUCH_COOLDOWN_MS = 220, activeSingleTouchId = null;

  function resetTouchState(recordCooldown) {
    multiTouchLock = false;
    dragging = false;
    tapStart = null;
    activeSingleTouchId = null;
    touchDist = 0;
    if (recordCooldown) lastMultiTouchEnd = performance.now();
  }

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
      lastX = downX = t.clientX; lastY = downY = t.clientY;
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
        if (touchDist > 0 && dist > 1) camSph.radius = Math.max(2.2, Math.min(48, camSph.radius * (touchDist / dist)));
        panBy(mid.x - touchMid.x, mid.y - touchMid.y);
        touchDist = dist; touchMid = mid;
      }
    } else if (e.touches.length === 1) {
      var t = e.touches[0];
      if (multiTouchLock || (now - lastMultiTouchEnd < MULTITOUCH_COOLDOWN_MS)) {
        lastX = t.clientX; lastY = t.clientY;
        tapStart = null;
        activeSingleTouchId = null;
        return;
      }
      if (activeSingleTouchId === null || activeSingleTouchId !== t.identifier) {
        activeSingleTouchId = t.identifier;
        lastX = t.clientX; lastY = t.clientY;
        return;
      }
      var dx = t.clientX - lastX, dy = t.clientY - lastY;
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
    var visPts = pointMeshes.filter(isMeshVisibleInScene);
    var hp = raycaster.intersectObjects(visPts, false);
    if (hp.length) return hp[0].object.userData;
    var visPipes = pipeHitMeshes.filter(isMeshVisibleInScene);
    var hc = raycaster.intersectObjects(visPipes, false);
    if (hc.length) return hc[0].object.userData;
    if (state.showFurn) {
      var visFurn = furnHitMeshes.filter(isMeshVisibleInScene);
      var hf = raycaster.intersectObjects(visFurn, false);
      if (hf.length) return hf[0].object.userData;
    }
    var visOpenings = structHitMeshes.filter(function (m) {
      var k = m.userData.kind;
      return (k === "window" || k === "door" || k === "opening") && isMeshVisibleInScene(m);
    });
    var ho = raycaster.intersectObjects(visOpenings, false);
    if (ho.length) return ho[0].object.userData;
    var visWalls = structHitMeshes.filter(function (m) {
      return m.userData.kind === "wall" && isMeshVisibleInScene(m);
    });
    var hw = raycaster.intersectObjects(visWalls, false);
    if (hw.length) return hw[0].object.userData;
    var visFloors = floorHitMeshes.filter(isMeshVisibleInScene);
    var hfl = raycaster.intersectObjects(visFloors, false);
    if (hfl.length) return hfl[0].object.userData;
    return null;
  }

  function updateHover(cx, cy) {
    var hit = pickAt(cx, cy);
    if (!hit) { hoverTip.hidden = true; dom.style.cursor = "grab"; return; }
    dom.style.cursor = "pointer";
    if (hit.kind === "point") {
      var pt = pointsById[hit.id];
      hoverTip.innerHTML = esc(pt.title) + "<span class='tip-sub'>" + esc(pt.roomId + " " + pt.id + " (" + pt.dims.heightLabel + ")") + "</span>";
    } else if (hit.kind === "pipe") {
      var pipe = pipesById[hit.id];
      hoverTip.innerHTML = esc(pipe.label) + "<span class='tip-sub'>" + esc(PIPE_LABEL[pipe.system] + ", Ø" + pipe.diameter + " мм, ~" + pipe.lengthM + " м") + "</span>";
    } else if (hit.kind === "furn") {
      var f = furnByUid[hit.id];
      hoverTip.innerHTML = esc(f.name) + "<span class='tip-sub'>" + esc(f.roomName + ", " + f.wMm + "×" + f.dMm + "×" + f.hMm + " мм") + "</span>";
    } else if (hit.kind === "window" || hit.kind === "door" || hit.kind === "opening" || hit.kind === "wall") {
      var s = structById[hit.id];
      hoverTip.innerHTML = esc((STRUCT_RU[hit.kind] || "Стена") + (s && s.mark ? " " + s.mark : "")) + "<span class='tip-sub'>Этаж " + (s ? s.floor : "") + "</span>";
    } else if (hit.kind === "room") {
      var r = roomsById[hit.id];
      hoverTip.innerHTML = esc(r.fullName) + "<span class='tip-sub'>Кликните для описания и правок</span>";
    }
    hoverTip.style.left = Math.min(window.innerWidth - 270, cx + 14) + "px";
    hoverTip.style.top = Math.min(window.innerHeight - 60, cy + 14) + "px";
    hoverTip.hidden = false;
  }

  function handlePick(cx, cy) {
    var hit = pickAt(cx, cy);
    if (!hit) return;
    if (hit.kind === "point") selectPoint(hit.id, true);
    else if (hit.kind === "pipe") selectPipe(hit.id);
    else if (hit.kind === "furn") selectFurn(hit.id, false);
    else if (hit.kind === "window" || hit.kind === "door" || hit.kind === "opening" || hit.kind === "wall") selectStruct(hit.kind, hit.id, false);
    else if (hit.kind === "room") selectRoom(hit.id);
  }

  function applySceneVisibility() {
    var f = state.floor;
    gRooms[1].visible = (f === "1" || f === "all");
    gRooms[2].visible = (f === "2" || f === "all");
    gRooms[0].visible = (f === "0" || f === "all");
    gSubfloor.visible = state.showSubfloor && (f === "1" || f === "all" || f === "0");
    gUfh[1].visible = state.showUfh && (f === "1" || f === "all");
    gUfh[2].visible = state.showUfh && (f === "2" || f === "all");

    // Пол 1 этажа делаем полупрозрачнее, когда включено подполье
    Object.keys(gFloors).forEach(function (rid) {
      var fo = gFloors[rid];
      if (fo.floor === 1) {
        fo.mesh.material.opacity = state.showSubfloor ? 0.34 : 0.86;
        fo.mesh.material.depthWrite = !state.showSubfloor;
      }
    });

    [1, 2].forEach(function (fl) {
      gWalls[fl].forEach(function (w) {
        if (state.walls === "full") {
          w.mesh.visible = true;
          w.mesh.material = w.isWall ? wallMatFull : (w.isGlass ? glassWinMat : w.mesh.material);
          w.mesh.scale.y = 1;
          w.mesh.position.y = (w.z0 + w.h * 0.5) * MM;
        } else if (state.walls === "glass") {
          w.mesh.visible = true;
          w.mesh.material = w.isWall ? wallMatGlass : (w.isGlass ? glassWinMat : w.mesh.material);
          w.mesh.scale.y = 1;
          w.mesh.position.y = (w.z0 + w.h * 0.5) * MM;
        } else {
          if (w.isTop) w.mesh.visible = false;
          else {
            w.mesh.visible = true;
            w.mesh.material = w.isWall ? wallMatFull : (w.isGlass ? glassWinMat : w.mesh.material);
            var hLow = Math.min(w.h, 1100);
            w.mesh.scale.y = hLow / w.h;
            w.mesh.position.y = (w.z0 + hLow * 0.5) * MM;
          }
        }
      });
      gFurn[fl].forEach(function (fm) { fm.visible = state.showFurn; });
    });

    var selPt = state.selectedPointId ? pointsById[state.selectedPointId] : null;
    var activePipeIds = selPt ? selPt.routeIds : [];

    DATA.points.forEach(function (pt) {
      var pv = pointVisuals[pt.id];
      var floorOk = (f === "all") || (String(pt.floor) === f);
      var show = floorOk;
      if (state.decisionsOnly && !pv.hasFlag) show = false;
      if (selPt && pt.id === selPt.id) show = true;
      pv.group.visible = show;
      if (pv.halo) pv.halo.visible = show && pv.hasFlag;
      pv.mainMesh.scale.setScalar(selPt && pt.id === selPt.id ? 1.35 : 1.0);
    });

    DATA.pipes.forEach(function (pipe) {
      var po = pipeObjects[pipe.id];
      if (!po) return;
      var floorOk = (f === "all") || pipe.floors.indexOf(Number(f)) !== -1;
      var show = false, highlight = false;
      if (state.selectedPipeId === pipe.id) {
        show = true; highlight = true;
      } else if (selPt && activePipeIds.indexOf(pipe.id) !== -1) {
        show = true; highlight = true;
      } else if (state.pipeMode === "all") {
        show = floorOk;
      } else if (state.pipeMode === "water") {
        show = floorOk && (pipe.system !== "heating");
      } else if (state.pipeMode === "heating") {
        show = floorOk && (pipe.system === "heating");
      } else if (state.pipeMode === "active") {
        show = (selPt && activePipeIds.indexOf(pipe.id) !== -1) || (state.activeRoomId && floorOk && pipe.pointIds.some(function (id) { return pointsById[id] && pointsById[id].roomId === state.activeRoomId; }));
      }
      po.group.visible = show;
      po.lineMeshes.forEach(function (m) {
        m.material.opacity = highlight ? 0.98 : (state.selectedPipeId || selPt ? 0.20 : 0.72);
        m.material.color.setHex(highlight ? 0xFFFFFF : po.baseColor);
      });
    });
  }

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

  function addDimLine(a, b, colorHex, labelText, labelCls) {
    if (a.distanceTo(b) < 0.04) return;
    gOverlay.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: colorHex })));
    var sGeo = new THREE.SphereGeometry(0.036, 8, 8);
    var sMat = new THREE.MeshBasicMaterial({ color: colorHex });
    var m1 = new THREE.Mesh(sGeo, sMat); m1.position.copy(a); gOverlay.add(m1);
    var m2 = new THREE.Mesh(sGeo, sMat); m2.position.copy(b); gOverlay.add(m2);
    if (labelText) addLabel(a.clone().lerp(b, 0.5), labelText, labelCls);
  }

  function rebuildOverlayForPoint(pt) {
    clearOverlay();
    if (!pt) return;
    var p3 = to3D(pt.x, pt.y, pt.zAbs);
    var room = roomsById[pt.roomId];
    var zFloor = room ? room.zBase : 0;

    var ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.024, 8, 28), new THREE.MeshBasicMaterial({ color: 0xFFFFFF }));
    ring.position.copy(p3);
    ring.rotation.x = Math.PI / 2;
    gOverlay.add(ring);

    addDimLine(p3, to3D(pt.x, pt.y, zFloor), 0xFACC15, pt.dims.heightLabel, "is-height");
    if (pt.dims.wallRef && pt.dims.wallRef.anchor) {
      var a = pt.dims.wallRef.anchor;
      addDimLine(p3, to3D(a[0], a[1], zFloor + a[2]), 0x38BDF8, pt.dims.wallRef.label, "is-wall");
    }
    if (pt.dims.wallRef2 && pt.dims.wallRef2.anchor) {
      var a2 = pt.dims.wallRef2.anchor;
      addDimLine(p3, to3D(a2[0], a2[1], zFloor + a2[2]), 0x38BDF8, pt.dims.wallRef2.label, "is-wall");
    }
  }

  function renderInspectorForPoint(pt) {
    var insp = document.getElementById("inspector");
    var room = roomsById[pt.roomId];
    var list = room ? room.pointIds : [];
    var idx = list.indexOf(pt.id);
    var prevId = idx > 0 ? list[idx - 1] : null;
    var nextId = (idx >= 0 && idx < list.length - 1) ? list[idx + 1] : null;

    var html = [];
    html.push("<div class='insp-head'><div>");
    html.push("<div class='insp-meta'><span class='insp-chip'>" + esc(room ? room.shortName : pt.roomId) + "</span>" +
              "<span class='insp-chip' style='color:" + (CAT_HEX[pt.category] || "#fff") + "'>" + esc(CAT_LABEL[pt.category] || pt.category) + "</span></div>");
    html.push("<h3>" + esc(pt.title) + "</h3></div>");
    html.push("<button class='insp-close' id='insp-close'>x</button></div>");
    html.push("<div class='insp-body'>");
    html.push("<div><div class='insp-lbl'>Где стоит</div><div class='insp-where'>" + esc(pt.where) + "</div></div>");
    html.push("<div><div class='insp-lbl'>Что это и зачем</div><p class='insp-text'>" + esc(pt.what) + "</p></div>");
    html.push("<div><div class='insp-lbl'>Почему именно здесь</div><p class='insp-text'>" + esc(pt.why) + "</p></div>");

    if (pt.decisionFlag) {
      html.push("<div class='insp-flag'><strong>" + esc(pt.decisionFlag.short) + "</strong>" +
                "<div style='color:#DCFCE7;margin-bottom:4px'>" + esc(pt.decisionFlag.stance) + "</div>" +
                "<div style='color:#FDE68A'>" + esc(pt.decisionFlag.question) + "</div></div>");
    }

    if ((pt.routeIds && pt.routeIds.length) || (pt.linkedIds && pt.linkedIds.length)) {
      html.push("<div><div class='insp-lbl'>Связанные трубы и узлы</div><div class='link-list'>");
      (pt.routeIds || []).forEach(function (rid) {
        var pipe = pipesById[rid];
        if (!pipe) return;
        html.push("<button class='link-chip is-pipe' data-pick-pipe='" + esc(rid) + "'>" + esc(pipe.label) + " (~" + pipe.lengthM + " м)</button>");
      });
      (pt.linkedIds || []).forEach(function (lid) {
        var lp = pointsById[lid];
        if (!lp) return;
        html.push("<button class='link-chip' data-pick-pt='" + esc(lid) + "'>" + esc(lid + " " + lp.title) + "</button>");
      });
      html.push("</div></div>");
    }

    html.push("<details class='tech-box'><summary>Подробности для сантехника</summary><div class='tech-grid'>" +
      "<span class='tech-k'>Код</span><span class='tech-v'>" + esc(pt.tech.code) + "</span>" +
      "<span class='tech-k'>Система</span><span class='tech-v'>" + esc(pt.tech.system) + "</span>" +
      "<span class='tech-k'>Диаметр</span><span class='tech-v'>" + esc(pt.tech.diameter) + "</span>" +
      (pt.tech.size ? "<span class='tech-k'>Габарит</span><span class='tech-v'>" + esc(pt.tech.size) + "</span>" : "") +
      "<span class='tech-k'>Координаты</span><span class='tech-v'>X=" + pt.x + ", Y=" + pt.y + ", Z=" + pt.z + " мм</span>" +
      (pt.tech.note ? "<span class='tech-k'>Примечание</span><span class='tech-v'>" + esc(pt.tech.note) + "</span>" : "") +
      "</div></details>");
    html.push("</div>");

    html.push("<div class='insp-nav'>" +
      "<button id='insp-prev'" + (prevId ? "" : " disabled") + ">Пред. точка</button>" +
      "<button class='is-next' id='insp-next'" + (nextId ? "" : " disabled") + ">" + (nextId ? "След. точка (" + (idx + 2) + "/" + list.length + ")" : "Конец комнаты") + "</button>" +
      "</div>");

    insp.innerHTML = html.join("");
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-plumbing", floor: pt.floor, roomId: pt.roomId, roomName: room ? room.fullName : "",
      targetKey: "plumb:" + pt.id, itemKind: "plumb", itemTypeRu: CAT_LABEL[pt.category] || "Сантехника",
      itemId: pt.id, itemTitle: pt.title, coords: { x: pt.x, y: pt.y, z: pt.z }, wall: "",
    });

    document.getElementById("insp-close").onclick = function () {
      insp.hidden = true; clearAllSelections();
      clearOverlay(); applySceneVisibility(); renderSidebar(); emitContextChanged();
    };
    if (prevId) document.getElementById("insp-prev").onclick = function () { selectPoint(prevId, true); };
    if (nextId) document.getElementById("insp-next").onclick = function () { selectPoint(nextId, true); };
    insp.querySelectorAll("[data-pick-pt]").forEach(function (b) { b.onclick = function () { selectPoint(b.getAttribute("data-pick-pt"), true); }; });
    insp.querySelectorAll("[data-pick-pipe]").forEach(function (b) { b.onclick = function () { selectPipe(b.getAttribute("data-pick-pipe")); }; });
  }

  function clearAllSelections() {
    state.selectedPointId = null;
    state.selectedPipeId = null;
    state.selectedFurnUid = null;
    state.selectedStructId = null;
    state.selectedRoomInfoId = null;
  }

  function attachNotesToInspector(insp, meta) {
    if (!Notes || !insp || !meta) return;
    var body = insp.querySelector(".insp-body");
    if (body) Notes.renderInspectorBlock(body, meta);
  }

  function highlightBBoxOverlay(bb) {
    clearOverlay();
    if (!bb || bb.length < 6) return;
    var w = Math.max(Math.abs(bb[3] - bb[0]) * MM, 0.04);
    var h = Math.max(Math.abs(bb[5] - bb[2]) * MM, 0.04);
    var d = Math.max(Math.abs(bb[4] - bb[1]) * MM, 0.04);
    var edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.04, h + 0.04, d + 0.04));
    var line = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: 0xFFFFFF }));
    line.position.set((bb[0] + bb[3]) * 0.5 * MM, (bb[2] + bb[5]) * 0.5 * MM, -(bb[1] + bb[4]) * 0.5 * MM);
    gOverlay.add(line);
  }

  function emitContextChanged() {
    if (suppressContextEmit) return;
    var itemId = null, itemKind = null;
    if (state.selectedPointId) { itemId = state.selectedPointId; itemKind = "plumb"; }
    else if (state.selectedPipeId) { itemId = state.selectedPipeId; itemKind = "pipe"; }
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

  function renderInspectorForPipe(pipe) {
    var insp = document.getElementById("inspector");
    var html = [];
    html.push("<div class='insp-head'><div><div class='insp-meta'><span class='insp-chip'>" + esc(PIPE_LABEL[pipe.system]) + "</span><span class='insp-chip'>Ø" + pipe.diameter + " мм</span></div><h3>" + esc(pipe.label) + "</h3></div><button class='insp-close' id='insp-close'>x</button></div>");
    html.push("<div class='insp-body'>");
    html.push("<div><div class='insp-lbl'>Что за труба</div><p class='insp-text'>" + esc(pipe.desc) + "</p></div>");
    html.push("<div><div class='insp-lbl'>Параметры</div><div class='insp-where'>Длина ~" + pipe.lengthM + " м" + (pipe.slope ? ", уклон " + esc(pipe.slope) : "") + "</div></div>");
    if (pipe.pointIds && pipe.pointIds.length) {
      html.push("<div><div class='insp-lbl'>Подключённые точки</div><div class='link-list'>");
      pipe.pointIds.forEach(function (pid) {
        var p = pointsById[pid];
        if (!p) return;
        html.push("<button class='link-chip' data-pick-pt='" + esc(pid) + "'>" + esc(pid + " " + p.title) + "</button>");
      });
      html.push("</div></div>");
    }
    html.push("</div>");
    insp.innerHTML = html.join("");
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-plumbing", floor: (pipe.floors && pipe.floors[0]) || state.floor,
      roomId: state.activeRoomId || "", roomName: (roomsById[state.activeRoomId] || {}).fullName || "",
      targetKey: "pipe:" + pipe.id, itemKind: "pipe", itemTypeRu: "Труба",
      itemId: pipe.id, itemTitle: pipe.label, coords: null, wall: "",
    });
    document.getElementById("insp-close").onclick = function () {
      insp.hidden = true; clearAllSelections(); applySceneVisibility(); emitContextChanged();
    };
    insp.querySelectorAll("[data-pick-pt]").forEach(function (b) { b.onclick = function () { selectPoint(b.getAttribute("data-pick-pt"), true); }; });
  }

  function selectPoint(pid, moveCamera) {
    var pt = pointsById[pid];
    if (!pt) return;
    clearAllSelections();
    state.selectedPointId = pid;
    state.activeRoomId = pt.roomId;
    if (state.floor !== "all" && String(pt.floor) !== state.floor) {
      state.floor = String(pt.floor);
      syncTopbarButtons();
    }
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    applySceneVisibility();
    rebuildOverlayForPoint(pt);
    renderInspectorForPoint(pt);
    renderSidebar();
    if (moveCamera) animateCameraTo(to3D(pt.x, pt.y, pt.zAbs), 5.6, 0.92, camSph.theta, 460);
    emitContextChanged();
  }

  function selectPipe(pipeId) {
    var pipe = pipesById[pipeId];
    if (!pipe) return;
    clearAllSelections();
    state.selectedPipeId = pipeId;
    clearOverlay();
    if (state.floor !== "all" && pipe.floors.indexOf(Number(state.floor)) === -1) {
      state.floor = String(pipe.floors[0]);
      syncTopbarButtons();
    }
    applySceneVisibility();
    renderInspectorForPipe(pipe);
    if (pipe.pts && pipe.pts.length) {
      var mid = pipe.pts[Math.floor(pipe.pts.length / 2)];
      animateCameraTo(to3D(mid[0], mid[1], mid[2]), 10.0, 0.85, camSph.theta, 460);
    }
    emitContextChanged();
  }

  function selectFurn(uid, moveCamera) {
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
      "<div class='insp-head'><div><div class='insp-meta'><span class='insp-chip'>" + esc(f.roomName) + "</span><span class='insp-chip'>Мебель</span></div><h3>" + esc(f.name) + "</h3></div><button class='insp-close' id='insp-close'>x</button></div>" +
      "<div class='insp-body'>" +
      "<div class='tech-grid'><span class='tech-k'>Код</span><span class='tech-v'>" + esc(f.id) + "</span><span class='tech-k'>Габарит</span><span class='tech-v'>" + f.wMm + "×" + f.dMm + "×" + f.hMm + " мм</span><span class='tech-k'>От пола</span><span class='tech-v'>" + f.z0 + " .. " + f.z1 + " мм</span></div>" +
      (f.note ? "<p class='insp-text'>" + esc(f.note) + "</p>" : "") +
      "</div>";
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-plumbing", floor: f.floor, roomId: f.roomId, roomName: f.roomName,
      targetKey: "furn:" + f.uid, itemKind: "furn", itemTypeRu: "Мебель",
      itemId: f.id, itemTitle: f.name, coords: { x: (f.bbox[0] + f.bbox[2]) * 0.5, y: (f.bbox[1] + f.bbox[3]) * 0.5, z: f.z1 }, wall: "",
    });
    document.getElementById("insp-close").onclick = function () {
      insp.hidden = true; clearAllSelections(); clearOverlay(); applySceneVisibility(); emitContextChanged();
    };
    if (moveCamera) animateCameraTo(to3D((f.bbox[0] + f.bbox[2]) * 0.5, (f.bbox[1] + f.bbox[3]) * 0.5, zBase + (f.z0 + f.z1) * 0.5), 7.2, 0.85, camSph.theta, 440);
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function selectStruct(kind, segId, moveCamera) {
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
      "<div class='insp-head'><div><div class='insp-meta'><span class='insp-chip'>" + s.floor + " этаж</span><span class='insp-chip'>" + esc(lbl) + "</span></div><h3>" + esc(lbl + (s.mark ? " " + s.mark : " " + s.id)) + "</h3></div><button class='insp-close' id='insp-close'>x</button></div>" +
      "<div class='insp-body'><div class='tech-grid'><span class='tech-k'>Код</span><span class='tech-v'>" + esc(s.id) + "</span><span class='tech-k'>Габарит</span><span class='tech-v'>" + Math.max(bw, bd) + "×" + Math.min(bw, bd) + "×" + bh + " мм</span><span class='tech-k'>Высота</span><span class='tech-v'>" + s.bbox[2] + " .. " + s.bbox[5] + " мм</span></div></div>";
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-plumbing", floor: s.floor, roomId: state.activeRoomId || "", roomName: (roomsById[state.activeRoomId] || {}).fullName || "",
      targetKey: kind + ":" + s.id, itemKind: kind, itemTypeRu: lbl,
      itemId: s.mark || s.id, itemTitle: lbl + (s.mark ? " " + s.mark : ""),
      coords: { x: (s.bbox[0] + s.bbox[3]) * 0.5, y: (s.bbox[1] + s.bbox[4]) * 0.5, z: s.bbox[5] }, wall: "",
    });
    document.getElementById("insp-close").onclick = function () {
      insp.hidden = true; clearAllSelections(); clearOverlay(); applySceneVisibility(); emitContextChanged();
    };
    if (moveCamera) animateCameraTo(to3D((s.bbox[0] + s.bbox[3]) * 0.5, (s.bbox[1] + s.bbox[4]) * 0.5, (s.bbox[2] + s.bbox[5]) * 0.5), 7.8, 0.85, camSph.theta, 440);
    if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    emitContextChanged();
  }

  function selectRoom(rid) {
    var r = roomsById[rid];
    if (!r) return;
    clearAllSelections();
    state.activeRoomId = rid;
    state.selectedRoomInfoId = rid;
    clearOverlay();
    state.floor = r.floor === 0 ? "0" : String(r.floor);
    syncTopbarButtons();
    applySceneVisibility();
    renderSidebar();
    var insp = document.getElementById("inspector");
    insp.innerHTML =
      "<div class='insp-head'><div><div class='insp-meta'><span class='insp-chip'>" + (r.floor === 0 ? "Улица" : r.floor + " этаж") + "</span><span class='insp-chip'>" + r.pointIds.length + " точек</span></div><h3>" + esc(r.fullName) + "</h3></div><button class='insp-close' id='insp-close'>x</button></div>" +
      "<div class='insp-body'>" +
      (r.summary && r.summary.logic ? "<div><div class='insp-lbl'>Схема</div><p class='insp-text'>" + esc(r.summary.logic) + "</p></div>" : "") +
      (r.summary && r.summary.focus ? "<div><div class='insp-lbl'>Внимание</div><p class='insp-text'>" + esc(r.summary.focus) + "</p></div>" : "") +
      "</div>";
    insp.hidden = false;
    attachNotesToInspector(insp, {
      mode: "3D", viewer: "3d-plumbing", floor: r.floor, roomId: r.id, roomName: r.fullName,
      targetKey: "room:" + r.id, itemKind: "room", itemTypeRu: "Комната",
      itemId: r.id, itemTitle: r.fullName, coords: null, wall: "",
    });
    document.getElementById("insp-close").onclick = function () {
      state.selectedRoomInfoId = null; insp.hidden = true; emitContextChanged();
    };
    if (r.polygon && r.polygon.length) {
      var cx = 0, cy = 0;
      r.polygon.forEach(function (p) { cx += p[0]; cy += p[1]; });
      cx /= r.polygon.length; cy /= r.polygon.length;
      animateCameraTo(to3D(cx, cy, r.zBase + 600), 9.0, 0.78, 0.45);
    } else {
      resetCameraForFloor();
    }
    emitContextChanged();
  }

  function renderSidebar() {
    var box = document.getElementById("sb-content");
    var decPts = DATA.points.filter(function (p) { return !!p.decisionFlag; });
    document.getElementById("dec-count").textContent = decPts.length;
    var doneCount = DATA.rooms.filter(function (r) { return state.doneRooms[r.id]; }).length;
    document.getElementById("progress-text").textContent = "Разобрано " + doneCount + " из " + DATA.rooms.length;
    document.getElementById("progress-fill").style.width = Math.round((doneCount / DATA.rooms.length) * 100) + "%";

    var q = state.search.trim().toLowerCase();
    if (q) {
      var hits = DATA.points.filter(function (p) {
        return (p.id + " " + p.title + " " + p.what + " " + p.roomId + " " + (p.tech.note || "")).toLowerCase().indexOf(q) !== -1;
      });
      document.getElementById("filter-hint").textContent = "Найдено: " + hits.length;
      box.innerHTML = hits.length
        ? hits.slice(0, 60).map(function (p) {
            return "<button class='pt-item" + (p.id === state.selectedPointId ? " active" : "") + "' data-pick='" + esc(p.id) + "'>" +
              "<i class='dot' style='background:" + (p.decisionFlag ? "#EF4444" : CAT_HEX[p.category]) + "'></i>" +
              "<span class='pt-title'>" + esc(p.title) + "</span><span class='pt-code'>" + esc(p.roomId + " " + p.id) + "</span></button>";
          }).join("")
        : "<div class='room-detail'><p>Ничего не найдено.</p></div>";
      box.querySelectorAll("[data-pick]").forEach(function (b) { b.onclick = function () { selectPoint(b.getAttribute("data-pick"), true); }; });
      return;
    }

    document.getElementById("filter-hint").textContent = "";

    if (state.sbTab === "decisions") {
      var order = { critical: 0, important: 1, check: 2 };
      decPts.sort(function (a, b) { return (order[a.decisionFlag.severity] || 9) - (order[b.decisionFlag.severity] || 9); });
      var sevTxt = { critical: "Критично", important: "Важно", check: "Уточнить" };
      box.innerHTML = decPts.map(function (p) {
        return "<button class='vlad-card' data-pick='" + esc(p.id) + "'>" +
          "<div class='vlad-head'><span class='vlad-sev " + p.decisionFlag.severity + "'>" + sevTxt[p.decisionFlag.severity] + "</span>" +
          "<span class='pt-code'>" + esc(p.roomId + " " + p.id) + "</span></div>" +
          "<div class='vlad-title'>" + esc(p.decisionFlag.short) + "</div>" +
          "<div class='vlad-q' style='color:#D1FAE5'>" + esc(p.decisionFlag.stance) + "</div></button>";
      }).join("");
      box.querySelectorAll("[data-pick]").forEach(function (b) { b.onclick = function () { selectPoint(b.getAttribute("data-pick"), true); }; });
      return;
    }

    var sections = [
      { title: "1 этаж", list: DATA.rooms.filter(function (r) { return r.floor === 1; }) },
      { title: "2 этаж", list: DATA.rooms.filter(function (r) { return r.floor === 2; }) },
      { title: "Улица", list: DATA.rooms.filter(function (r) { return r.floor === 0; }) },
    ];
    var html = [];
    sections.forEach(function (sec) {
      html.push("<div class='sb-section-title'>" + sec.title + "</div>");
      sec.list.forEach(function (r) {
        var done = !!state.doneRooms[r.id];
        html.push("<div class='room-row" + (r.id === state.activeRoomId ? " active" : "") + "' data-room='" + esc(r.id) + "'>" +
          "<button class='room-check" + (done ? " done" : "") + "' data-done='" + esc(r.id) + "'>v</button>" +
          "<span class='room-label'>" + esc(r.shortName) + "</span>" +
          "<span class='room-meta'>" + (r.decisionCount ? "<span class='badge-warn'>" + r.decisionCount + "</span>" : "") + "<span>" + r.pointIds.length + "</span></span></div>");
      });
    });

    if (state.activeRoomId && roomsById[state.activeRoomId]) {
      var ar = roomsById[state.activeRoomId];
      html.push("<div class='room-detail'><h4>" + esc(ar.shortName) + "</h4>");
      if (ar.summary.logic) html.push("<p>" + esc(ar.summary.logic) + "</p>");
      if (ar.summary.focus) html.push("<div class='focus-box'>" + esc(ar.summary.focus) + "</div>");
      ar.pointIds.forEach(function (pid) {
        var p = pointsById[pid];
        if (!p) return;
        html.push("<button class='pt-item" + (p.id === state.selectedPointId ? " active" : "") + "' data-pick='" + esc(p.id) + "'>" +
          "<i class='dot' style='background:" + (p.decisionFlag ? "#EF4444" : CAT_HEX[p.category]) + "'></i>" +
          "<span class='pt-title'>" + esc(p.title) + "</span><span class='pt-code'>" + esc(p.id) + "</span></button>");
      });
      html.push("</div>");
    }

    box.innerHTML = html.join("");
    box.querySelectorAll("[data-room]").forEach(function (row) {
      row.onclick = function (e) { if (!e.target.hasAttribute("data-done")) selectRoom(row.getAttribute("data-room")); };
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
    box.querySelectorAll("[data-pick]").forEach(function (b) { b.onclick = function () { selectPoint(b.getAttribute("data-pick"), true); }; });
  }

  function renderGuide(tab) {
    var body = document.getElementById("guide-body");
    var g = DATA.guide;
    document.querySelectorAll(".m-tab").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-gtab") === tab); });

    if (tab === "decisions") {
      body.innerHTML = "<div class='step-list'>" + g.decisions.map(function (it) {
        return "<div class='step-item'><strong>" + esc(it.title) + "</strong><p style='color:#DCFCE7;margin-bottom:4px'>" + esc(it.stance) + "</p><p style='color:#FDE68A'>" + esc(it.ask) + "</p></div>";
      }).join("") + "</div>";
    } else if (tab === "boiler") {
      body.innerHTML = "<p style='margin:0 0 10px;color:var(--muted);font-size:12.5px'>Нажми на любой узел ниже, чтобы сразу перейти к нему на 3D-модели.</p>" +
        "<div class='bus-grid'>" + g.boilerChains.map(function (ch) {
          return "<div class='bus-col'><div class='bus-title' style='color:" + ch.color + "'>" + esc(ch.title) + "</div>" +
            ch.steps.map(function (s) {
              return "<button class='bus-row' data-jump='" + esc(s.id) + "'><div class='bus-row-top'>" + esc(s.name) + "</div><div class='bus-row-desc'>" + esc(s.plain) + "</div></button>";
            }).join("") + "</div>";
        }).join("") + "</div>";
      body.querySelectorAll("[data-jump]").forEach(function (btn) {
        btn.onclick = function () {
          document.getElementById("guide-modal").hidden = true;
          selectPoint(btn.getAttribute("data-jump"), true);
        };
      });
    } else if (tab === "pie") {
      body.innerHTML = "<div class='ref-grid'>" + g.floorPies.map(function (pie) {
        return "<div class='ref-box'><h3>" + esc(pie.title) + "</h3>" +
          pie.layers.map(function (l) {
            return "<p style='margin-top:8px'><strong style='color:#BAE6FD'>" + esc(l[0]) + "</strong> " + esc(l[1]) + "<br><span style='color:var(--muted);font-size:12px'>" + esc(l[2]) + "</span></p>";
          }).join("") + "</div>";
      }).join("") + "</div>";
    } else if (tab === "dict") {
      body.innerHTML = "<div class='ref-grid'>" + g.dict.map(function (d) {
        return "<div class='ref-box'><h3>" + esc(d[0]) + "</h3><p>" + esc(d[1]) + "</p></div>";
      }).join("") + "</div>";
    } else if (tab === "order") {
      body.innerHTML = "<div class='step-list'>" + g.order.map(function (o) {
        return "<div class='step-item'><strong>" + esc(o[0]) + "</strong><p>" + esc(o[1]) + "</p></div>";
      }).join("") + "</div>";
    } else if (tab === "check") {
      body.innerHTML = "<div class='step-list'>" + g.checklist.map(function (c) {
        return "<div class='step-item'><p style='color:#E5E7EB'>" + esc(c) + "</p></div>";
      }).join("") + "</div>";
    }
  }

  function syncTopbarButtons() {
    document.querySelectorAll("[data-floor]").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-floor") === state.floor); });
    document.querySelectorAll("[data-walls]").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-walls") === state.walls); });
    var pipeNames = { all: "Трубы: все", water: "Трубы: вода", heating: "Трубы: тепло", active: "Трубы: актив.", off: "Трубы: выкл" };
    var pb = document.getElementById("btn-pipes");
    pb.textContent = pipeNames[state.pipeMode] || "Трубы";
    pb.classList.toggle("active", state.pipeMode !== "off");
    document.getElementById("btn-ufh").classList.toggle("active", state.showUfh);
    document.getElementById("btn-subfloor").classList.toggle("active", state.showSubfloor);
    document.getElementById("btn-furn").classList.toggle("active", state.showFurn);
    document.getElementById("btn-decisions-only").classList.toggle("active", state.decisionsOnly);
    var dot = document.getElementById("vp-dot");
    if (dot) dot.hidden = !(state.showUfh || state.decisionsOnly || state.pipeMode !== "all" || !state.showSubfloor || !state.showFurn);
  }

  function closeViewMenu() {
    document.body.classList.remove("view-menu-open");
    var b = document.getElementById("btn-view-menu");
    if (b) b.classList.remove("active");
  }
  function toggleViewMenu() {
    var open = !document.body.classList.contains("view-menu-open");
    if (open && window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
    document.body.classList.toggle("view-menu-open", open);
    var b = document.getElementById("btn-view-menu");
    if (b) b.classList.toggle("active", open);
  }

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

  function openNotesModal() {
    if (!Notes) return;
    Notes.openModal({
      getFloor: function () { return state.floor; },
      onJump: function (rec) {
        if (!rec) return;
        if ((rec.itemKind === "plumb" || rec.itemKind === "conv") && pointsById[rec.itemId]) { selectPoint(rec.itemId, true); return; }
        if (rec.itemKind === "pipe" && pipesById[rec.itemId]) { selectPipe(rec.itemId); return; }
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
        if ((msg.itemKind === "plumb" || msg.itemKind === "conv" || msg.itemKind === "point") && pointsById[msg.itemId]) { selectPoint(msg.itemId, true); return; }
        if (msg.itemKind === "pipe" && pipesById[msg.itemId]) { selectPipe(msg.itemId); return; }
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

  document.querySelectorAll("[data-floor]").forEach(function (btn) {
    btn.onclick = function () { state.floor = btn.getAttribute("data-floor"); syncTopbarButtons(); applySceneVisibility(); resetCameraForFloor(); emitContextChanged(); };
  });
  document.querySelectorAll("[data-walls]").forEach(function (btn) {
    btn.onclick = function () { state.walls = btn.getAttribute("data-walls"); syncTopbarButtons(); applySceneVisibility(); };
  });
  document.getElementById("btn-pipes").onclick = function () {
    var cycle = ["all", "water", "heating", "active", "off"];
    state.pipeMode = cycle[(cycle.indexOf(state.pipeMode) + 1) % cycle.length];
    syncTopbarButtons(); applySceneVisibility();
  };
  document.getElementById("btn-ufh").onclick = function () { state.showUfh = !state.showUfh; syncTopbarButtons(); applySceneVisibility(); };
  document.getElementById("btn-subfloor").onclick = function () { state.showSubfloor = !state.showSubfloor; syncTopbarButtons(); applySceneVisibility(); };
  document.getElementById("btn-furn").onclick = function () { state.showFurn = !state.showFurn; syncTopbarButtons(); applySceneVisibility(); };
  document.getElementById("btn-decisions-only").onclick = function () { state.decisionsOnly = !state.decisionsOnly; syncTopbarButtons(); applySceneVisibility(); };
  document.getElementById("btn-reset-cam").onclick = function () { closeViewMenu(); resetCameraForFloor(); };
  document.getElementById("btn-view-menu").onclick = function (e) { e.stopPropagation(); toggleViewMenu(); };
  document.getElementById("btn-toggle-sidebar").onclick = function () { closeViewMenu(); document.body.classList.toggle("sidebar-closed"); };

  document.querySelectorAll(".sb-tab").forEach(function (t) {
    t.onclick = function () {
      state.sbTab = t.getAttribute("data-sbtab");
      document.querySelectorAll(".sb-tab").forEach(function (x) { x.classList.toggle("active", x === t); });
      renderSidebar();
    };
  });
  document.getElementById("search-input").addEventListener("input", function (e) { state.search = e.target.value; renderSidebar(); });

  document.getElementById("btn-guide").onclick = function () { renderGuide("decisions"); document.getElementById("guide-modal").hidden = false; };
  document.getElementById("guide-close").onclick = function () { document.getElementById("guide-modal").hidden = true; };
  document.getElementById("guide-modal").addEventListener("click", function (e) { if (e.target.id === "guide-modal") e.target.hidden = true; });
  document.querySelectorAll(".m-tab").forEach(function (t) { t.onclick = function () { renderGuide(t.getAttribute("data-gtab")); }; });
  window.addEventListener("keydown", function (e) { if (e.key === "Escape") { closeViewMenu(); document.getElementById("guide-modal").hidden = true; } });
  window.addEventListener("resize", function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  var tmpV = new THREE.Vector3();
  function projectLabels() {
    var w = window.innerWidth, h = window.innerHeight;
    for (var i = 0; i < activeLabels.length; i++) {
      var item = activeLabels[i];
      tmpV.copy(item.pos3D).project(camera);
      if (tmpV.z > 1 || tmpV.z < -1) { item.el.style.opacity = "0"; continue; }
      item.el.style.left = ((tmpV.x * 0.5 + 0.5) * w).toFixed(1) + "px";
      item.el.style.top = ((-tmpV.y * 0.5 + 0.5) * h).toFixed(1) + "px";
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
    var pulse = 1 + Math.sin(now * 0.004) * 0.14;
    for (var pid in pointVisuals) {
      var pv = pointVisuals[pid];
      if (pv.halo && pv.halo.visible) {
        pv.halo.quaternion.copy(camera.quaternion);
        pv.halo.scale.set(pulse, pulse, 1);
      }
    }
    renderer.render(scene, camera);
    projectLabels();
  }

  if (window.innerWidth <= 900) document.body.classList.add("sidebar-closed");
  syncTopbarButtons();
  applySceneVisibility();
  renderSidebar();
  resetCameraForFloor();
  if (Notes) Notes.updateBadges();

  window.__PLUMB_VIEWER__ = {
    selectPoint: selectPoint,
    selectPipe: selectPipe,
    selectFurn: selectFurn,
    selectStruct: selectStruct,
    selectRoom: selectRoom,
    openNotes: openNotesModal,
    setFloor: function (fl) { state.floor = String(fl); syncTopbarButtons(); applySceneVisibility(); resetCameraForFloor(); },
    setUfh: function (v) { state.showUfh = !!v; syncTopbarButtons(); applySceneVisibility(); },
    setSubfloor: function (v) { state.showSubfloor = !!v; syncTopbarButtons(); applySceneVisibility(); },
    setPipeMode: function (m) { state.pipeMode = m; syncTopbarButtons(); applySceneVisibility(); },
    openGuide: function (tab) { renderGuide(tab || "boiler"); document.getElementById("guide-modal").hidden = false; },
    closeGuide: function () { document.getElementById("guide-modal").hidden = true; },
    toggleViewMenu: toggleViewMenu,
    getCameraState: function () {
      return {
        theta: camSph.theta,
        phi: camSph.phi,
        radius: camSph.radius,
        target: [camTarget.x, camTarget.y, camTarget.z],
      };
    },
  };

  requestAnimationFrame(animate);
})();
