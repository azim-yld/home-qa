/* Единый модуль комментариев и правок для 2D-плана и 3D-вьюеров дома DOMinGO FH-177.
 * Общий ключ localStorage: fh177_interactive_notes_v1
 * Без внешних зависимостей, работает в автономном режиме и внутри iframe Пульта.
 */
(function () {
  "use strict";

  var STORE_KEY = "fh177_interactive_notes_v1";
  var STYLE_ID = "fh177-notes-css";
  var MODAL_ID = "fh177-notes-modal";
  var _modalOpts = null;
  var _modalFilter = "all"; // "all" | "floor"
  var _editingId = null;

  var TYPE_RU = {
    elec: "Точка электрики",
    panel: "Рамка / блок",
    cable: "Трасса кабеля",
    plumb: "Точка сантехники",
    conv: "Конвектор",
    pipe: "Труба",
    furn: "Мебель / оборудование",
    wall: "Стена",
    window: "Окно",
    door: "Дверь",
    opening: "Проём",
    room: "Комната",
    pin: "Метка на плане",
  };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cleanText(s) {
    return String(s == null ? "" : s)
      .replace(/\u2014|\u2013/g, "-")
      .replace(/\r/g, "")
      .trim();
  }

  function readNotes() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function postCount(count) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "fh177:notesUpdated", count: count }, "*");
      }
    } catch (e) {}
  }

  function updateBadges(notes) {
    var list = Array.isArray(notes) ? notes : readNotes();
    var cnt = list.length;
    document.querySelectorAll(".fh-notes-count").forEach(function (el) {
      el.textContent = String(cnt);
    });
    document.querySelectorAll("[data-notes-btn]").forEach(function (btn) {
      btn.classList.toggle("has-notes", cnt > 0);
    });
    postCount(cnt);
    return cnt;
  }

  function writeNotes(notes) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(notes));
    } catch (e) {}
    updateBadges(notes);
    try {
      window.dispatchEvent(new CustomEvent("fh177:notesChanged", { detail: { count: notes.length } }));
    } catch (e) {}
    return notes;
  }

  function makeId() {
    return "n-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  }

  function canonicalKey(kind, id) {
    if (kind === "conv") return "plumb:" + id;
    return String(kind || "item") + ":" + String(id || "");
  }

  function floorLabel(fl) {
    if (fl === 0 || fl === "0") return "Улица";
    if (fl === "all") return "Все";
    return String(fl == null ? "?" : fl);
  }

  function formatCoords(n) {
    var parts = [];
    if (n.coords && typeof n.coords === "object") {
      if (n.coords.x != null && isFinite(n.coords.x)) parts.push("x=" + Math.round(n.coords.x));
      if (n.coords.y != null && isFinite(n.coords.y)) parts.push("y=" + Math.round(n.coords.y));
      if (n.coords.z != null && isFinite(n.coords.z)) parts.push("z=" + Math.round(n.coords.z));
    }
    if (n.wall) parts.push("стена " + n.wall);
    if (n.extraLocation) parts.push(cleanText(n.extraLocation));
    return parts.join(", ");
  }

  function formatNoteForAI(n) {
    var mode = n.mode || "2D";
    var fl = floorLabel(n.floor);
    var roomStr = (n.roomId ? (n.roomName && n.roomName.indexOf(n.roomId) === 0 ? n.roomName : (n.roomId + (n.roomName ? " " + n.roomName : ""))) : (n.roomName || "дом")).trim();
    var typeRu = n.itemTypeRu || TYPE_RU[n.itemKind] || "Объект";
    var itemId = n.itemId || "";
    var loc = formatCoords(n);
    var head = "[Режим: " + mode + " | Этаж " + fl + " | Комната " + roomStr + "] ";
    var subj = typeRu + (itemId ? " " + itemId : "");
    var locPart = loc ? " (" + loc + ")" : "";
    return head + subj + locPart + ": " + cleanText(n.text);
  }

  function formatAllForAI(notes) {
    var list = Array.isArray(notes) ? notes : readNotes();
    if (!list.length) return "";
    return list.map(formatNoteForAI).join("\n");
  }

  function formatShortDate(iso) {
    if (!iso) return "";
    try {
      var d = new Date(iso);
      var dd = String(d.getDate()).padStart(2, "0");
      var mm = String(d.getMonth() + 1).padStart(2, "0");
      var hh = String(d.getHours()).padStart(2, "0");
      var mi = String(d.getMinutes()).padStart(2, "0");
      return dd + "." + mm + " " + hh + ":" + mi;
    } catch (e) {
      return "";
    }
  }

  function copyToClipboard(text) {
    window.__FH177_LAST_COPIED__ = text;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () {
        return true;
      }).catch(function () {
        return fallbackCopy(text);
      });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) {
      return false;
    }
  }

  function addNote(meta, text) {
    var body = cleanText(text);
    if (!body) return null;
    var now = new Date().toISOString();
    var notes = readNotes();
    var targetKey = meta.targetKey || canonicalKey(meta.itemKind, meta.itemId);
    var rec = {
      id: meta.id || makeId(),
      createdAt: now,
      updatedAt: now,
      mode: meta.mode || "2D",
      viewer: meta.viewer || "2d",
      floor: meta.floor != null ? meta.floor : 1,
      roomId: meta.roomId || "",
      roomName: meta.roomName || "",
      targetKey: targetKey,
      itemKind: meta.itemKind || "item",
      itemTypeRu: meta.itemTypeRu || TYPE_RU[meta.itemKind] || "Объект",
      itemId: meta.itemId || "",
      itemTitle: cleanText(meta.itemTitle || meta.itemId || ""),
      coords: meta.coords ? {
        x: meta.coords.x != null ? Math.round(Number(meta.coords.x)) : null,
        y: meta.coords.y != null ? Math.round(Number(meta.coords.y)) : null,
        z: meta.coords.z != null ? Math.round(Number(meta.coords.z)) : null,
      } : null,
      wall: meta.wall || "",
      extraLocation: cleanText(meta.extraLocation || ""),
      text: body,
    };
    notes.unshift(rec);
    writeNotes(notes);
    return rec;
  }

  function updateNote(noteId, text) {
    var body = cleanText(text);
    if (!body) return null;
    var notes = readNotes();
    var found = null;
    for (var i = 0; i < notes.length; i++) {
      if (notes[i].id === noteId) {
        notes[i].text = body;
        notes[i].updatedAt = new Date().toISOString();
        found = notes[i];
        break;
      }
    }
    if (found) writeNotes(notes);
    return found;
  }

  function deleteNote(noteId) {
    var notes = readNotes().filter(function (n) { return n.id !== noteId; });
    writeNotes(notes);
    return notes;
  }

  function getForTarget(targetKey) {
    return readNotes().filter(function (n) { return n.targetKey === targetKey; });
  }

  function nextPinId() {
    var notes = readNotes();
    var maxNum = 0;
    notes.forEach(function (n) {
      if (n.itemKind === "pin" && n.itemId) {
        var m = String(n.itemId).match(/^PIN-(\d+)$/);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
      }
    });
    return "PIN-" + (maxNum + 1);
  }

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      ".fh-notes-box{border-top:1px solid rgba(255,255,255,0.09);padding-top:10px;margin-top:4px;display:flex;flex-direction:column;gap:7px;}",
      ".fh-notes-head{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;font-weight:600;color:#9BA3B4;text-transform:uppercase;letter-spacing:0.04em;}",
      ".fh-notes-list{display:flex;flex-direction:column;gap:6px;}",
      ".fh-note-item{padding:8px 9px;border-radius:8px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.07);display:flex;flex-direction:column;gap:5px;}",
      ".fh-note-meta{font-size:10.5px;color:#8E95A3;font-family:ui-monospace,SF Mono,Consolas,monospace;}",
      ".fh-note-text{font-size:12.5px;color:#F3F4F6;line-height:1.4;white-space:pre-wrap;word-break:break-word;}",
      ".fh-note-actions{display:flex;gap:6px;flex-wrap:wrap;}",
      ".fh-mini-btn{height:24px;padding:0 8px;border-radius:6px;background:rgba(255,255,255,0.08);color:#DCE0E8;font-size:11px;font-weight:500;border:0;cursor:pointer;}",
      ".fh-mini-btn:hover{background:rgba(255,255,255,0.16);color:#fff;}",
      ".fh-mini-btn.is-danger:hover{background:rgba(239,68,68,0.28);color:#FCA5A5;}",
      ".fh-mini-btn.is-jump{background:rgba(56,189,248,0.18);color:#BAE6FD;}",
      ".fh-note-input{width:100%;min-height:60px;max-height:160px;resize:vertical;padding:8px 9px;border-radius:8px;background:rgba(11,12,15,0.75);border:1px solid rgba(255,255,255,0.14);color:#F3F4F6;font:inherit;font-size:12.5px;line-height:1.4;outline:none;}",
      ".fh-note-input:focus{border-color:#22C55E;}",
      ".fh-note-save{height:34px;padding:0 12px;border-radius:8px;background:#22C55E;color:#052e16;font-size:12.5px;font-weight:700;border:0;cursor:pointer;width:100%;}",
      ".fh-note-save:hover{background:#16A34A;}",
      ".fh-notes-btn.has-notes,.notes-btn.has-notes{background:rgba(34,197,94,0.20)!important;color:#86EFAC!important;font-weight:600;}",
      ".fh-modal-bg{position:fixed;inset:0;z-index:90;background:rgba(6,8,12,0.76);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:14px;}",
      ".fh-modal{width:min(680px,100%);max-height:88vh;display:flex;flex-direction:column;border-radius:14px;background:#14171E;border:1px solid rgba(255,255,255,0.14);box-shadow:0 24px 72px rgba(0,0,0,0.65);overflow:hidden;color:#F3F4F6;font:400 13.5px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,system-ui,sans-serif;}",
      ".fh-modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 16px;border-bottom:1px solid rgba(255,255,255,0.09);}",
      ".fh-modal-head h2{margin:0;font-size:16px;font-weight:650;}",
      ".fh-modal-close{width:30px;height:30px;border-radius:8px;background:rgba(255,255,255,0.08);color:#CBD5E1;font-size:16px;border:0;cursor:pointer;}",
      ".fh-modal-close:hover{background:rgba(255,255,255,0.16);color:#fff;}",
      ".fh-modal-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:10px 16px;border-bottom:1px solid rgba(255,255,255,0.07);}",
      ".fh-filter-grp{display:inline-flex;gap:4px;}",
      ".fh-flt-btn{height:28px;padding:0 10px;border-radius:7px;background:rgba(255,255,255,0.05);color:#9BA3B4;font-size:12px;border:0;cursor:pointer;}",
      ".fh-flt-btn.active{background:#2A2F3B;color:#fff;font-weight:600;}",
      ".fh-copy-all{height:32px;padding:0 12px;border-radius:8px;background:#F3F4F6;color:#0B0C0F;font-size:12.5px;font-weight:700;border:0;cursor:pointer;}",
      ".fh-copy-all.is-copied{background:#22C55E;color:#052e16;}",
      ".fh-modal-body{flex:1;overflow-y:auto;padding:12px 16px 16px;display:flex;flex-direction:column;gap:8px;}",
      ".fh-empty{padding:24px 12px;text-align:center;color:#8E95A3;font-size:13px;}",
      ".fh-card{padding:10px 11px;border-radius:10px;background:rgba(255,255,255,0.045);border:1px solid rgba(255,255,255,0.08);display:flex;flex-direction:column;gap:6px;}",
      ".fh-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}",
      ".fh-card-title{font-size:13px;font-weight:600;color:#F3F4F6;}",
      ".fh-card-badges{display:flex;gap:4px;flex-wrap:wrap;}",
      ".fh-badge{font-size:10.5px;padding:2px 6px;border-radius:5px;background:rgba(255,255,255,0.09);color:#D5DAE3;}",
      ".fh-card-ai{font-family:ui-monospace,SF Mono,Consolas,monospace;font-size:11px;color:#9BA3B4;word-break:break-word;}",
      "@media (max-width:900px){.fh-modal-bg{padding:0;align-items:flex-end;}.fh-modal{width:100%;max-height:86vh;border-radius:16px 16px 0 0;}}",
    ].join("\n");
    var st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = css;
    document.head.appendChild(st);
  }

  function renderInspectorBlock(container, targetMeta, opts) {
    if (!container || !targetMeta) return;
    injectStyles();
    opts = opts || {};
    var targetKey = targetMeta.targetKey || canonicalKey(targetMeta.itemKind, targetMeta.itemId);
    var old = container.querySelector(".fh-notes-box");
    if (old) old.remove();

    var box = document.createElement("div");
    box.className = "fh-notes-box";
    var list = getForTarget(targetKey);
    var html = [];
    html.push("<div class='fh-notes-head'><span>Правки и комментарии (" + list.length + ")</span></div>");
    if (list.length) {
      html.push("<div class='fh-notes-list'>");
      list.forEach(function (n) {
        html.push(
          "<div class='fh-note-item' data-fh-note='" + esc(n.id) + "'>" +
            "<div class='fh-note-meta'>" + esc(n.mode) + " | " + esc(formatShortDate(n.updatedAt || n.createdAt)) + "</div>" +
            "<div class='fh-note-text'>" + esc(n.text) + "</div>" +
            "<div class='fh-note-actions'>" +
              "<button type='button' class='fh-mini-btn' data-fh-edit='" + esc(n.id) + "'>Изм.</button>" +
              "<button type='button' class='fh-mini-btn is-danger' data-fh-del='" + esc(n.id) + "'>Удалить</button>" +
            "</div>" +
          "</div>"
        );
      });
      html.push("</div>");
    }
    html.push(
      "<textarea class='fh-note-input' placeholder='" + esc(opts.placeholder || "Комментарий или правка по этому объекту...") + "'></textarea>" +
      "<button type='button' class='fh-note-save'>Сохранить правку</button>"
    );
    box.innerHTML = html.join("");
    container.appendChild(box);

    var ta = box.querySelector(".fh-note-input");
    var saveBtn = box.querySelector(".fh-note-save");
    var editingNoteId = null;

    function doSave() {
      var val = cleanText(ta.value);
      if (!val) {
        ta.focus();
        return;
      }
      var saved;
      if (editingNoteId) {
        saved = updateNote(editingNoteId, val);
        editingNoteId = null;
      } else {
        saved = addNote(targetMeta, val);
      }
      ta.value = "";
      renderInspectorBlock(container, targetMeta, opts);
      if (typeof opts.onSaved === "function" && saved) opts.onSaved(saved);
    }

    saveBtn.onclick = doSave;
    ta.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        doSave();
      }
    });

    box.querySelectorAll("[data-fh-edit]").forEach(function (btn) {
      btn.onclick = function () {
        var nid = btn.getAttribute("data-fh-edit");
        var rec = list.find(function (x) { return x.id === nid; });
        if (!rec) return;
        editingNoteId = nid;
        ta.value = rec.text;
        saveBtn.textContent = "Обновить правку";
        ta.focus();
      };
    });

    box.querySelectorAll("[data-fh-del]").forEach(function (btn) {
      btn.onclick = function () {
        var nid = btn.getAttribute("data-fh-del");
        deleteNote(nid);
        renderInspectorBlock(container, targetMeta, opts);
        if (typeof opts.onDeleted === "function") opts.onDeleted(nid);
      };
    });

    if (opts.autoFocus) {
      setTimeout(function () { try { ta.focus(); } catch (e) {} }, 20);
    }
  }

  function renderModal() {
    var backdrop = document.getElementById(MODAL_ID);
    if (!backdrop || backdrop.hidden) return;
    var all = readNotes();
    var curFloor = _modalOpts && typeof _modalOpts.getFloor === "function" ? _modalOpts.getFloor() : null;
    var filtered = _modalFilter === "floor" && curFloor != null && curFloor !== "all"
      ? all.filter(function (n) { return String(n.floor) === String(curFloor); })
      : all;

    var card = backdrop.querySelector(".fh-modal");
    var html = [];
    html.push(
      "<div class='fh-modal-head'>" +
        "<h2>Все правки и комментарии (" + all.length + ")</h2>" +
        "<button type='button' class='fh-modal-close' id='fh-modal-close' aria-label='Закрыть'>×</button>" +
      "</div>" +
      "<div class='fh-modal-bar'>" +
        "<div class='fh-filter-grp'>" +
          "<button type='button' class='fh-flt-btn" + (_modalFilter === "all" ? " active" : "") + "' data-fh-flt='all'>Все (" + all.length + ")</button>" +
          (curFloor != null && curFloor !== "all"
            ? "<button type='button' class='fh-flt-btn" + (_modalFilter === "floor" ? " active" : "") + "' data-fh-flt='floor'>Этаж " + esc(floorLabel(curFloor)) + "</button>"
            : "") +
        "</div>" +
        "<button type='button' class='fh-copy-all' id='fh-copy-all'" + (all.length ? "" : " disabled style='opacity:0.45;cursor:default'") + ">Скопировать все правки</button>" +
      "</div>" +
      "<div class='fh-modal-body'>"
    );

    if (!filtered.length) {
      html.push("<div class='fh-empty'>Пока нет сохранённых правок. Выберите любой объект на плане или в 3D и оставьте комментарий в инспекторе.</div>");
    } else {
      filtered.forEach(function (n) {
        var isEd = _editingId === n.id;
        html.push("<div class='fh-card' data-fh-card='" + esc(n.id) + "'>");
        html.push(
          "<div class='fh-card-top'>" +
            "<span class='fh-card-title'>" + esc(n.itemTypeRu || TYPE_RU[n.itemKind] || "Объект") + " " + esc(n.itemId || "") + (n.itemTitle && n.itemTitle !== n.itemId ? ", " + esc(n.itemTitle) : "") + "</span>" +
            "<div class='fh-card-badges'>" +
              "<span class='fh-badge'>" + esc(n.mode || "2D") + "</span>" +
              "<span class='fh-badge'>Эт. " + esc(floorLabel(n.floor)) + "</span>" +
              (n.roomId ? "<span class='fh-badge'>" + esc(n.roomId) + "</span>" : "") +
            "</div>" +
          "</div>"
        );
        if (isEd) {
          html.push(
            "<textarea class='fh-note-input' data-fh-ed-ta='" + esc(n.id) + "'>" + esc(n.text) + "</textarea>" +
            "<div class='fh-note-actions'>" +
              "<button type='button' class='fh-mini-btn is-jump' data-fh-ed-save='" + esc(n.id) + "'>Сохранить</button>" +
              "<button type='button' class='fh-mini-btn' data-fh-ed-cancel='1'>Отмена</button>" +
            "</div>"
          );
        } else {
          html.push("<div class='fh-note-text'>" + esc(n.text) + "</div>");
          html.push("<div class='fh-card-ai'>" + esc(formatNoteForAI(n)) + "</div>");
          html.push(
            "<div class='fh-note-actions'>" +
              "<button type='button' class='fh-mini-btn is-jump' data-fh-go='" + esc(n.id) + "'>Перейти</button>" +
              "<button type='button' class='fh-mini-btn' data-fh-m-edit='" + esc(n.id) + "'>Изм.</button>" +
              "<button type='button' class='fh-mini-btn' data-fh-copy-one='" + esc(n.id) + "'>Копировать</button>" +
              "<button type='button' class='fh-mini-btn is-danger' data-fh-m-del='" + esc(n.id) + "'>Удалить</button>" +
            "</div>"
          );
        }
        html.push("</div>");
      });
    }
    html.push("</div>");
    card.innerHTML = html.join("");

    card.querySelector("#fh-modal-close").onclick = closeModal;
    card.querySelectorAll("[data-fh-flt]").forEach(function (b) {
      b.onclick = function () {
        _modalFilter = b.getAttribute("data-fh-flt");
        renderModal();
      };
    });
    var copyAllBtn = card.querySelector("#fh-copy-all");
    if (copyAllBtn && all.length) {
      copyAllBtn.onclick = function () {
        var text = formatAllForAI(filtered.length ? filtered : all);
        copyToClipboard(text).then(function () {
          copyAllBtn.classList.add("is-copied");
          copyAllBtn.textContent = "Скопировано (" + (filtered.length ? filtered.length : all.length) + ")";
          setTimeout(function () {
            copyAllBtn.classList.remove("is-copied");
            copyAllBtn.textContent = "Скопировать все правки";
          }, 1800);
        });
      };
    }
    card.querySelectorAll("[data-fh-go]").forEach(function (b) {
      b.onclick = function () {
        var nid = b.getAttribute("data-fh-go");
        var rec = all.find(function (x) { return x.id === nid; });
        if (!rec) return;
        closeModal();
        if (_modalOpts && typeof _modalOpts.onJump === "function") {
          _modalOpts.onJump(rec);
        }
      };
    });
    card.querySelectorAll("[data-fh-m-edit]").forEach(function (b) {
      b.onclick = function () {
        _editingId = b.getAttribute("data-fh-m-edit");
        renderModal();
      };
    });
    card.querySelectorAll("[data-fh-ed-cancel]").forEach(function (b) {
      b.onclick = function () {
        _editingId = null;
        renderModal();
      };
    });
    card.querySelectorAll("[data-fh-ed-save]").forEach(function (b) {
      b.onclick = function () {
        var nid = b.getAttribute("data-fh-ed-save");
        var ta = card.querySelector("[data-fh-ed-ta='" + nid + "']");
        if (ta) updateNote(nid, ta.value);
        _editingId = null;
        renderModal();
        if (_modalOpts && typeof _modalOpts.onChanged === "function") _modalOpts.onChanged();
      };
    });
    card.querySelectorAll("[data-fh-copy-one]").forEach(function (b) {
      b.onclick = function () {
        var nid = b.getAttribute("data-fh-copy-one");
        var rec = all.find(function (x) { return x.id === nid; });
        if (!rec) return;
        copyToClipboard(formatNoteForAI(rec)).then(function () {
          b.textContent = "Скопировано";
          setTimeout(function () { b.textContent = "Копировать"; }, 1400);
        });
      };
    });
    card.querySelectorAll("[data-fh-m-del]").forEach(function (b) {
      b.onclick = function () {
        var nid = b.getAttribute("data-fh-m-del");
        deleteNote(nid);
        renderModal();
        if (_modalOpts && typeof _modalOpts.onChanged === "function") _modalOpts.onChanged();
      };
    });
  }

  function ensureModal() {
    var backdrop = document.getElementById(MODAL_ID);
    if (backdrop) return backdrop;
    injectStyles();
    backdrop = document.createElement("div");
    backdrop.id = MODAL_ID;
    backdrop.className = "fh-modal-bg";
    backdrop.hidden = true;
    backdrop.innerHTML = "<div class='fh-modal' role='dialog' aria-modal='true'></div>";
    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop) closeModal();
    });
    document.body.appendChild(backdrop);
    return backdrop;
  }

  function openModal(opts) {
    _modalOpts = opts || _modalOpts || {};
    _editingId = null;
    var backdrop = ensureModal();
    backdrop.hidden = false;
    renderModal();
  }

  function closeModal() {
    var backdrop = document.getElementById(MODAL_ID);
    if (backdrop) backdrop.hidden = true;
    _editingId = null;
  }

  function init() {
    injectStyles();
    updateBadges();
  }

  window.addEventListener("storage", function (e) {
    if (e.key === STORE_KEY) {
      updateBadges();
      renderModal();
      try {
        window.dispatchEvent(new CustomEvent("fh177:notesChanged", { detail: { count: readNotes().length } }));
      } catch (err) {}
    }
  });

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeModal();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.FH177Notes = {
    STORE_KEY: STORE_KEY,
    TYPE_RU: TYPE_RU,
    getAll: readNotes,
    getForTarget: getForTarget,
    addNote: addNote,
    updateNote: updateNote,
    deleteNote: deleteNote,
    nextPinId: nextPinId,
    canonicalKey: canonicalKey,
    formatNoteForAI: formatNoteForAI,
    formatAllForAI: formatAllForAI,
    copyToClipboard: copyToClipboard,
    renderInspectorBlock: renderInspectorBlock,
    openModal: openModal,
    closeModal: closeModal,
    updateBadges: updateBadges,
  };
})();
