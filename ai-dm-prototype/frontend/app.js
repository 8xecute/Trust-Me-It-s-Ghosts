(() => {
  "use strict";

  let socket = null;
  let scenarioMeta = null;
  let selectedRoleId = "investigator";
  const selectedStartAct = "A";
  let takenRoles = [];
  let myPlayer = null;
  let currentState = null;
  let renderedNpcSignature = "";
  let renderedBoardAct = "";
  let isMuted = false;
  let voiceVolume = Math.max(0, Math.min(1, parseFloat(localStorage.getItem("ai_dm_voice_vol") ?? "1")));
  let ambientVolume = Math.max(0, Math.min(1, parseFloat(localStorage.getItem("ai_dm_ambient_vol") ?? "0.7")));
  let roomLookupTimer = null;
  let roomsPollTimer = null;
  const ACTIVE_SESSION_KEY = "ai_dm_active_session";
  let autoReconnectAttempted = false;

  const audioFX = window.AudioFXEngine ? new window.AudioFXEngine() : null;
  if (audioFX) {
    audioFX.setAmbientVolume(ambientVolume);
    audioFX.setSfxVolume(Math.min(1, ambientVolume + 0.1));
  }

  // Audio Queue & 2D Physical Dice Animation state
  const audioQueue = [];
  let isPlayingQueue = false;
  let activeAudioEl = null;
  let activeSubtitleTimer = null;
  let activeSubtitleFinishFn = null;
  let pendingGapTimer = null;
  let isDiceRolling = false;
  let activeDiceAnimFrame = null;
  let diceAutoCloseTimer = null;
  let diceRollRevealTimer = null;

  // Dossier filtering & mobile tabbed navigation state
  let activeDossierSubtab = "clues";
  let activeClueCategory = "all";
  let clueSearchQuery = "";
  let cluesExpandAll = false;
  let cluesHydrated = false;
  const knownClueIds = new Set();
  let privateWhispersState = { player_id: "", role_id: "", whispers: [] };
  let activeEvidenceItemId = null;
  let deductionDraftAnswers = {};
  let isBoardPingMode = false;
  let lastSeenVoteId = "";
  let boardPingExpiryTimer = null;
  const recentClueIds = new Set();
  const expandedClueIds = new Set();
  const collapsedClueIds = new Set();
  let unreadClueCount = 0;
  let activeMobileTab = "play";
  let isGuidelineDrawerOpen = false;
  let pendingBoardExitNode = null;

  const ACT_EXIT_NODE_IDS = new Set([
    "headman_house",
    "road_to_don_house",
    "c_to_act_d_gate",
    "d_to_act_e_house",
    "e_to_act_f_ritual",
  ]);

  // Push-to-Talk & Click-to-Talk (Web Speech API th-TH primary + Gemini Audio STT fallback)
  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;
  let speechRecognition = null;
  let useWebSpeechFallback = !SpeechRecognitionCtor;
  let isHoldingMic = false;
  let isToggleListening = false;
  let micPressStartTime = 0;
  let preSpeechInputText = "";
  let webSpeechHadResult = false;
  let isTranscribingMic = false;
  let mediaStream = null;
  let mediaRecorder = null;
  let audioChunks = [];
  let recordedMimeType = "audio/webm";
  let maxRecordTimer = null;
  let stopTailTimer = null;

  const $ = (id) => document.getElementById(id);

  const NPC_DISPLAY_LABELS = {
    "ประเสริฐ": "ผู้ใหญ่ประเสริฐ",
    "วิชัย": "วิชัย (ผู้ช่วยผู้ใหญ่)",
    "ต้น": "ต้น (อาสาสมัคร)",
    "ยายบุญมี": "ยายบุญมี (ผู้ดูแลศาล)",
    "แม่แก้ว (นางตานี)": "แม่แก้ว (นางตานี)",
    "ดล": "ดล (พยาน/ผู้สูญหาย)",
    "ผีเงาจมน้ำ": "ผีเงาจมน้ำ",
  };

  const SPEAKER_AVATARS = {
    "ประเสริฐ": "/assets/characters/prasert.png",
    "วิชัย": "/assets/characters/wichai.png",
    "ต้น": "/assets/characters/ton.png",
    "ยายบุญมี": "/assets/characters/boonmee.png",
    "ดล": "/assets/characters/don.png",
    "แม่แก้ว (นางตานี)": "/assets/characters/kaew.png",
    "ผีเงาจมน้ำ": "/assets/characters/drowned_echo.png",
  };

  const CLUE_CATEGORY_META = {
    missing: { label: "คนหาย", cls: "cat-missing" },
    location: { label: "สถานที่", cls: "cat-location" },
    witness: { label: "พยาน/พิรุธ", cls: "cat-witness" },
    occult: { label: "ลี้ลับ", cls: "cat-occult" },
  };

  const CLUE_CATEGORY_BY_ID = {
    missing_names: "missing",
    report_timeline_gap: "missing",
    don_house_location: "missing",
    hostages_found: "missing",
    banana_grove_area: "location",
    headman_files_exist: "location",
    location_headman_house: "location",
    map_two_layers: "location",
    flood_waterway_clue: "location",
    flood_near_grove_clue: "location",
    double_track_clue: "location",
    cart_tracks_to_house: "location",
    evac_gap_discovered: "location",
    flood_timeline_confirmed: "location",
    flood_truth_disclosed: "location",
    prasert_nervous_clue: "witness",
    witnesses_at_house: "witness",
    wichai_hand_scratch: "witness",
    wichai_land_role: "witness",
    wichai_suspected_tell: "witness",
    wichai_evasive_clue: "witness",
    wichai_flood_survivor: "witness",
    ton_saw_person_at_grove: "witness",
    ton_black_bundle_clue: "witness",
    wichai_cart_suspect: "witness",
    don_table_found: "witness",
    don_notebook_found: "witness",
    land_price_pattern: "witness",
    knows_wichai_saved: "witness",
    wichai_kidnapper_confirmed: "witness",
    wichai_debt_evidence: "witness",
    wichai_confronted: "witness",
    kaew_mention: "occult",
    radio_still_alive: "occult",
    radio_no_recording: "occult",
    radio_memory_echo: "occult",
    radio_supernatural_chill: "occult",
    flood_photo_seen: "occult",
    photo_water_anomaly: "occult",
    black_thread_clue: "occult",
    spirit_echo_vision: "occult",
    boonmee_thread_warning: "occult",
    shrine_three_names: "occult",
    shrine_binding_core: "occult",
    kaew_coerced_truth: "occult",
    ritual_bracelet_core: "occult",
    ritual_plan_prepared: "occult",
    ritual_stopped: "occult",
    kaew_reconciled: "occult",
  };

  function getClueCategory(clue) {
    if (clue?.id && CLUE_CATEGORY_BY_ID[clue.id]) return CLUE_CATEGORY_BY_ID[clue.id];
    const txt = `${clue?.label || ""} ${clue?.detail || ""}`;
    if (/(ผี|วิญญาณ|วิทยุ|หยดน้ำ|แม่แก้ว|ชุดเขียว|ขนลุก|ลี้ลับ)/.test(txt)) return "occult";
    if (/(บ้าน|แผนที่|สวนกล้วย|ประตูน้ำ|ลำน้ำ|ทางแยก|พิกัด)/.test(txt)) return "location";
    if (/(คนหาย|รายชื่อ|ดล|นิด|เพิ่ม|เวลาหาย)/.test(txt)) return "missing";
    return "witness";
  }

  function resetDossierTracking() {
    cluesHydrated = false;
    knownClueIds.clear();
    recentClueIds.clear();
    expandedClueIds.clear();
    collapsedClueIds.clear();
    unreadClueCount = 0;
  }

  function setDossierSubtab(subtab) {
    activeDossierSubtab = subtab || "clues";
    document.querySelectorAll(".dossier-subtab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.subtab === activeDossierSubtab);
    });
    document.querySelectorAll(".dossier-subpane").forEach((pane) => {
      pane.classList.toggle("active", pane.id === `dossier-pane-${activeDossierSubtab}`);
    });
  }

  function updateMobileBadges(state) {
    const playDot = $("mobile-badge-play");
    if (playDot) {
      const alertPlay = Boolean(state?.pending_check || state?.combat?.active);
      playDot.classList.toggle("hidden", !alertPlay);
    }
    const cluesBadge = $("mobile-badge-clues");
    if (cluesBadge) {
      const total = (state?.clues_found || []).length;
      if (unreadClueCount > 0) {
        cluesBadge.textContent = `+${unreadClueCount}`;
        cluesBadge.classList.remove("hidden");
        cluesBadge.classList.add("is-new");
      } else if (total > 0) {
        cluesBadge.textContent = String(total);
        cluesBadge.classList.remove("hidden", "is-new");
      } else {
        cluesBadge.classList.add("hidden");
      }
    }
  }

  function setMobileTab(tabName) {
    activeMobileTab = tabName || "play";
    const screen = $("game-screen");
    if (screen) screen.dataset.mobileTab = activeMobileTab;
    document.querySelectorAll(".mobile-nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mobileTab === activeMobileTab);
    });

    if (activeMobileTab === "play") {
      document.querySelector('.stage-tab[data-view="scene"]')?.click();
    } else if (activeMobileTab === "board") {
      document.querySelector('.stage-tab[data-view="board"]')?.click();
      $("mobile-dot-board")?.classList.add("hidden");
    } else if (activeMobileTab === "clues") {
      document.querySelector('.journal-tab[data-tab="clues"]')?.click();
      if (unreadClueCount > 0) {
        unreadClueCount = 0;
        updateMobileBadges(currentState);
      }
    } else if (activeMobileTab === "party") {
      $("mobile-dot-party")?.classList.add("hidden");
      const activeJournal = document.querySelector(".journal-tab.active")?.dataset.tab;
      if (!activeJournal || activeJournal === "clues") {
        document.querySelector('.journal-tab[data-tab="players"]')?.click();
      }
    }

    const topbar = document.querySelector(".topbar");
    const toggleBtn = $("mobile-topbar-toggle");
    if (topbar?.classList.contains("mobile-drawer-open")) {
      topbar.classList.remove("mobile-drawer-open");
      toggleBtn?.setAttribute("aria-expanded", "false");
    }
  }

  function renderCluesDossier(clues, act) {
    const countEl = $("clues-count");
    const listEl = $("clues-list");
    const expandBtn = $("clue-expand-all-btn");
    if (!listEl) return;

    if (countEl) countEl.textContent = String(clues.length);

    if (!cluesHydrated) {
      clues.forEach((c) => knownClueIds.add(c.id));
      cluesHydrated = true;
    } else {
      let addedCount = 0;
      clues.forEach((c) => {
        if (!knownClueIds.has(c.id)) {
          knownClueIds.add(c.id);
          recentClueIds.add(c.id);
          expandedClueIds.add(c.id);
          collapsedClueIds.delete(c.id);
          addedCount += 1;
        }
      });
      if (addedCount > 0 && activeMobileTab !== "clues") {
        unreadClueCount += addedCount;
      }
    }

    const catCounts = { all: clues.length, missing: 0, location: 0, witness: 0, occult: 0 };
    clues.forEach((c) => {
      const cat = getClueCategory(c);
      catCounts[cat] = (catCounts[cat] || 0) + 1;
    });

    const catLabels = {
      all: "ทั้งหมด",
      missing: "คนหาย",
      location: "สถานที่",
      witness: "พยาน/พิรุธ",
      occult: "ลี้ลับ",
    };
    document.querySelectorAll("#clue-filter-chips .clue-filter-chip").forEach((chip) => {
      const cat = chip.dataset.cat || "all";
      const n = catCounts[cat] || 0;
      chip.textContent = n > 0 ? `${catLabels[cat]} (${n})` : catLabels[cat];
      chip.classList.toggle("active", activeClueCategory === cat);
    });

    if (expandBtn) {
      expandBtn.textContent = cluesExpandAll ? "ย่อทั้งหมด" : "ขยายทั้งหมด";
      expandBtn.classList.toggle("hidden", clues.length === 0);
    }

    const q = clueSearchQuery.trim().toLowerCase();
    const newestFirst = [...clues].reverse();
    const filtered = newestFirst.filter((c) => {
      const cat = getClueCategory(c);
      if (activeClueCategory !== "all" && cat !== activeClueCategory) return false;
      if (q && !`${c.label} ${c.detail}`.toLowerCase().includes(q)) return false;
      return true;
    });

    const emptyCluesHint =
      act === "A"
        ? "ยังไม่มีเบาะแส — สอบถามผู้ใหญ่ประเสริฐหรือสำรวจรอบศาลา"
        : act === "B"
          ? "ยังไม่มีเบาะแส — ตรวจแฟ้มบนโต๊ะ หรือพูดคุยกับคนในบ้านผู้ใหญ่"
          : "ยังไม่มีเบาะแสในบทนี้ — สำรวจสภาพแวดล้อมหรือสอบถามผู้เกี่ยวข้อง";

    if (filtered.length === 0) {
      const emptyMsg = clues.length === 0 ? emptyCluesHint : "ไม่พบเบาะแสตามตัวกรองนี้";
      listEl.innerHTML = `<li class="empty-note">${emptyMsg}</li>`;
      return;
    }

    listEl.innerHTML = "";
    filtered.forEach((c, idx) => {
      const cat = getClueCategory(c);
      const catMeta = CLUE_CATEGORY_META[cat] || CLUE_CATEGORY_META.witness;
      const isRecent = recentClueIds.has(c.id);
      const defaultOpen = idx === 0 && collapsedClueIds.size === 0 && !q;
      const isExpanded =
        !collapsedClueIds.has(c.id) &&
        (cluesExpandAll || expandedClueIds.has(c.id) || Boolean(q) || defaultOpen);

      const li = document.createElement("li");
      li.className = `clue-card-item ${isExpanded ? "expanded" : "collapsed"} ${isRecent ? "is-new" : ""}`;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "clue-card-head";
      btn.setAttribute("aria-expanded", isExpanded ? "true" : "false");

      const leftWrap = document.createElement("div");
      leftWrap.className = "clue-head-main";

      const metaRow = document.createElement("div");
      metaRow.className = "clue-meta-row";

      const catPill = document.createElement("span");
      catPill.className = `clue-cat-pill ${catMeta.cls}`;
      catPill.textContent = catMeta.label;
      metaRow.appendChild(catPill);

      if (isRecent) {
        const newTag = document.createElement("span");
        newTag.className = "clue-new-badge";
        newTag.textContent = "ใหม่";
        metaRow.appendChild(newTag);
      }

      const titleEl = document.createElement("strong");
      titleEl.className = "clue-card-title";
      titleEl.textContent = c.label;

      leftWrap.appendChild(metaRow);
      leftWrap.appendChild(titleEl);

      const chevron = document.createElement("span");
      chevron.className = "clue-chevron";
      chevron.setAttribute("aria-hidden", "true");
      chevron.textContent = isExpanded ? "▾" : "▸";

      btn.appendChild(leftWrap);
      btn.appendChild(chevron);

      const detailEl = document.createElement("div");
      detailEl.className = "clue-card-detail";
      detailEl.textContent = c.detail;

      btn.addEventListener("click", () => {
        const nextOpen = !li.classList.contains("expanded");
        if (nextOpen) {
          expandedClueIds.add(c.id);
          collapsedClueIds.delete(c.id);
        } else {
          expandedClueIds.delete(c.id);
          collapsedClueIds.add(c.id);
        }
        li.classList.toggle("expanded", nextOpen);
        li.classList.toggle("collapsed", !nextOpen);
        btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        chevron.textContent = nextOpen ? "▾" : "▸";
      });

      li.appendChild(btn);
      li.appendChild(detailEl);
      listEl.appendChild(li);
    });
  }

  function normalizeRoomCode(val) {
    return (val || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 16) || "BANANA01";
  }

  function tokenStorageKey(roomCode) {
    return `ai_dm_token_${normalizeRoomCode(roomCode)}`;
  }

  function showToast(msg) {
    const container = $("toast-container");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => el.remove(), 4500);
  }

  function unlockBrowserAudio() {
    try {
      audioFX?.unlock();
      const silent = new Audio();
      silent.muted = true;
      silent.play().catch(() => {});
    } catch (_err) {
      // Ignore autoplay probe errors
    }
  }

  function pickSupportedMimeType() {
    if (typeof MediaRecorder === "undefined") return "";
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/mp4",
      "audio/ogg;codecs=opus",
    ];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return "";
  }

  async function refreshRoomRoles(roomCode) {
    const norm = normalizeRoomCode(roomCode);
    const savedToken = localStorage.getItem(tokenStorageKey(norm));
    $("reconnect-banner").classList.toggle("hidden", !savedToken);

    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(norm)}/roles`);
      const data = await res.json();
      takenRoles = data.taken_roles || [];
    } catch (_err) {
      takenRoles = [];
    }
    if (scenarioMeta?.roles) {
      renderRoles(scenarioMeta.roles);
    }
  }

  function renderActiveRooms(rooms) {
    const listEl = $("active-rooms-list");
    if (!listEl) return;
    const selectedCode = normalizeRoomCode($("room-code").value);

    if (!rooms || rooms.length === 0) {
      listEl.innerHTML =
        '<div class="active-rooms-empty">ยังไม่มีห้องเปิดอยู่ตอนนี้ — พิมพ์รหัสห้องใหม่แล้วกดเข้าห้องเพื่อสร้างได้เลย</div>';
      return;
    }

    listEl.innerHTML = "";
    rooms.forEach((rm) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `active-room-card ${rm.room_code === selectedCode ? "selected" : ""}`;
      const isEmptyRoom = rm.online_count === 0;
      const roomAct = rm.act || String(rm.scene_id || "A")[0] || "A";
      const badgeClass = rm.in_combat ? "active-room-badge combat" : "active-room-badge";
      const statusText = isEmptyRoom
        ? "ห้องว่าง"
        : rm.ended
          ? `จบช่วง ${roomAct} แล้ว`
          : rm.in_combat
            ? "กำลังสู้ผี"
            : rm.started
              ? `กำลังเล่น (${rm.scene_id})`
              : "รอเริ่มคดี";

      btn.innerHTML = `
        <div class="active-room-top">
          <span class="active-room-code"></span>
          <span class="${badgeClass}">${statusText}</span>
        </div>
        <div class="active-room-meta"></div>
      `;
      const hasSavedToken = Boolean(localStorage.getItem(tokenStorageKey(rm.room_code)));
      const savedTag = hasSavedToken ? " · เคยเข้าห้องนี้" : "";
      btn.querySelector(".active-room-code").textContent = rm.room_code;
      btn.querySelector(".active-room-meta").textContent =
        isEmptyRoom && rm.closing_in_seconds != null
          ? `ไม่มีผู้เล่นออนไลน์ · ปิดอัตโนมัติใน ${rm.closing_in_seconds} วิ · ${rm.scene_id}${savedTag}`
          : `สมาชิก ${rm.player_count}/${rm.max_players} คน (ออนไลน์ ${rm.online_count}) · ${rm.scene_id}${savedTag}`;

      btn.addEventListener("click", () => {
        $("room-code").value = rm.room_code;
        refreshRoomRoles(rm.room_code);
        listEl.querySelectorAll(".active-room-card").forEach((c) => c.classList.remove("selected"));
        btn.classList.add("selected");
      });
      listEl.appendChild(btn);
    });
  }

  async function loadActiveRooms() {
    if ($("lobby-screen").classList.contains("hidden")) return;
    try {
      const res = await fetch("/api/rooms");
      if (!res.ok) return;
      const data = await res.json();
      renderActiveRooms(data.rooms || []);
    } catch (_err) {
      // Ignore transient poll errors during Render cold start
    }
  }

  async function loadScenarioMeta(attempt = 1) {
    const statusEl = $("lobby-server-status");
    try {
      const res = await fetch("/api/scenario");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      scenarioMeta = await res.json();
      if (statusEl) {
        statusEl.textContent = "เซิร์ฟเวอร์พร้อมใช้งาน";
        statusEl.className = "pill pill-ok";
      }
      updateApiPill(scenarioMeta);
      await Promise.all([refreshRoomRoles($("room-code").value), loadActiveRooms()]);
      if (!roomsPollTimer) {
        roomsPollTimer = setInterval(loadActiveRooms, 8000);
      }
      if (!autoReconnectAttempted) {
        autoReconnectAttempted = true;
        tryAutoReconnect();
      }
    } catch (err) {
      if (attempt < 6) {
        if (statusEl) {
          statusEl.textContent = `กำลังปลุกเซิร์ฟเวอร์ (ครั้งที่ ${attempt}/5)...`;
          statusEl.className = "pill pill-warn";
        }
        setTimeout(() => loadScenarioMeta(attempt + 1), 2500);
      } else {
        if (statusEl) {
          statusEl.textContent = "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ";
          statusEl.className = "pill pill-warn";
        }
        $("role-grid").innerHTML = `<div class="role-loading">โหลดข้อมูลไม่สำเร็จ: ${err.message}</div>`;
      }
    }
  }

  function renderRoles(roles) {
    const grid = $("role-grid");
    grid.innerHTML = "";

    const takenSet = new Set(takenRoles || []);
    if (takenSet.has(selectedRoleId)) {
      const firstOpen = roles.find((r) => !takenSet.has(r.id));
      if (firstOpen) selectedRoleId = firstOpen.id;
    } else if (!roles.some((r) => r.id === selectedRoleId) && roles.length) {
      selectedRoleId = roles[0].id;
    }

    roles.forEach((role) => {
      const isTaken = takenSet.has(role.id);
      const card = document.createElement("div");
      card.className = `role-card ${role.id === selectedRoleId ? "selected" : ""} ${isTaken ? "taken" : ""}`;
      card.dataset.roleId = role.id;

      const statSummary = Object.entries(role.stats || {})
        .filter(([, val]) => val >= 3)
        .map(([k, val]) => `${k} ${val}`)
        .join(" · ");

      card.innerHTML = `
        <img class="role-avatar" src="${role.avatar}" alt="${role.name}" />
        <div>
          <div class="role-name">${role.name}</div>
          <div class="role-sub">${role.subtitle}</div>
          <div class="role-stats">${statSummary} · ท่า: ${role.skill?.name || "-"}</div>
          ${isTaken ? '<span class="role-taken-tag">มีเพื่อนเลือกแล้ว</span>' : ""}
        </div>
      `;
      card.addEventListener("click", () => {
        if (isTaken) {
          showToast(`อาชีพ '${role.name}' มีเพื่อนในห้องเลือกไปแล้ว`);
          return;
        }
        selectedRoleId = role.id;
        grid.querySelectorAll(".role-card").forEach((c) => c.classList.remove("selected"));
        card.classList.add("selected");
      });
      grid.appendChild(card);
    });
  }

  function updateApiPill(status) {
    const pill = $("hud-api-pill");
    if (!pill) return;
    const groqOk = Boolean(status?.groq_configured);
    const geminiOk = Boolean(status?.gemini_configured);
    if (groqOk && geminiOk) {
      pill.textContent = "Voice + AI Ready";
      pill.className = "pill pill-ok";
    } else if (geminiOk) {
      pill.textContent = "Gemini AI พร้อม (พิมพ์แชท)";
      pill.className = "pill pill-ok";
    } else {
      pill.textContent = "โหมดทดสอบออฟไลน์ (ยังไม่ใส่ API Key)";
      pill.className = "pill pill-warn";
    }
  }

  function appendTranscriptLog(speaker, text, kind = "dialogue") {
    const logEl = $("transcript-log");
    const item = document.createElement("div");
    item.className = `log-entry kind-${kind}`;
    item.innerHTML = `
      <div class="log-speaker"></div>
      <div class="log-text"></div>
    `;
    item.querySelector(".log-speaker").textContent = speaker;
    item.querySelector(".log-text").textContent = text;
    logEl.appendChild(item);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function statusTagThai(code) {
    if (code === "ROOTED") return "พันธนาการ (ถอยทัพไม่ได้ 1 รอบ)";
    if (code === "SHAKEN") return "หวาดกลัว (กล่อม/ใช้ท่าอาชีพไม่ได้ 1 รอบ)";
    return code;
  }

  const STAT_EXPLANATIONS = {
    BODY: "BODY (ร่างกาย): ใช้โจมตีกายภาพและต้านทานแรงปะทะ (PDEF)",
    PER: "PER (การสังเกต): ใช้จับพิรุธและสังเกตรายละเอียดในฉาก",
    INT: "INT (เชาวน์ปัญญา): ใช้ตรวจเอกสารและเชื่อมโยงหลักฐาน",
    SOC: "SOC (การเข้าสังคม): ใช้เจรจา ซักถาม และกล่อมวิญญาณ",
    SPI: "SPI (จิตวิญญาณ): ใช้สัมผัสคลื่นผี กล่อม และต้านพลังหลอน (MDEF)",
    RES: "RES (ความต้านทาน): ใช้ลดความเสี่ยงและป้องกันดาเมจทั้งกายและจิต",
  };

  function renderRoleWhisperCard() {
    const card = $("role-whisper-card");
    if (!card) return;
    const privList = privateWhispersState?.whispers || [];
    const sharedList = currentState?.shared_whispers || [];
    if (!privList.length && !sharedList.length) {
      card.classList.add("hidden");
      card.innerHTML = "";
      return;
    }
    card.classList.remove("hidden");
    card.innerHTML = "";

    const head = document.createElement("div");
    head.className = "whisper-card-head";
    const headTitle = document.createElement("span");
    headTitle.textContent = privList.length
      ? "ข้อมูลลับเฉพาะอาชีพของคุณ (เห็นคนเดียว)"
      : "ข้อสังเกตที่เพื่อนร่วมทีมแชร์";
    head.appendChild(headTitle);
    card.appendChild(head);

    if (privList.length) {
      const list = document.createElement("div");
      list.className = "whisper-list";
      privList.forEach((w) => {
        const entry = document.createElement("div");
        entry.className = `whisper-entry ${w.shared ? "is-shared" : ""}`;

        const tEl = document.createElement("div");
        tEl.className = "whisper-entry-title";
        tEl.textContent = w.title;

        const bodyEl = document.createElement("div");
        bodyEl.className = "whisper-entry-text";
        bodyEl.textContent = w.text;

        const actRow = document.createElement("div");
        actRow.className = "whisper-entry-actions";
        if (w.shared) {
          const badge = document.createElement("span");
          badge.className = "status-chip online";
          badge.textContent = "แชร์ให้ทีมแล้ว";
          actRow.appendChild(badge);
        } else {
          const shareBtn = document.createElement("button");
          shareBtn.type = "button";
          shareBtn.className = "btn btn-ghost btn-sm";
          shareBtn.textContent = "แชร์ให้เพื่อนฟัง";
          shareBtn.addEventListener("click", () => {
            if (!socket) return;
            socket.emit("whisper:share", { whisper_id: w.id });
          });
          actRow.appendChild(shareBtn);
        }

        entry.appendChild(tEl);
        entry.appendChild(bodyEl);
        entry.appendChild(actRow);
        list.appendChild(entry);
      });
      card.appendChild(list);
    }

    const othersShared = sharedList.filter((sw) => sw.role_id !== myPlayer?.role_id);
    if (othersShared.length) {
      const strip = document.createElement("div");
      strip.className = "shared-whispers-strip";
      othersShared.slice(-3).forEach((sw) => {
        const line = document.createElement("div");
        line.textContent = `• [${sw.role_name || sw.shared_by}] ${sw.title}: ${sw.text}`;
        strip.appendChild(line);
      });
      card.appendChild(strip);
    }
  }

  function closeEvidenceModal() {
    activeEvidenceItemId = null;
    $("evidence-modal")?.classList.add("hidden");
  }

  function openEvidenceModal(item) {
    const modal = $("evidence-modal");
    if (!modal || !item) return;
    activeEvidenceItemId = item.id;
    const doc = item.doc || null;

    const docTypeLabel = {
      official_form: "เอกสารราชการ / แบบฟอร์มคดี",
      map: "แผนที่ / แผนผังปฏิบัติการ",
      notebook: "สมุดบันทึกส่วนตัว",
      journal: "สมุดบันทึกอพยพ",
      artifact: "วัตถุพยาน / หลักฐานกายภาพ",
      dossier: "แฟ้มเอกสารประกอบคดี",
    }[doc?.doc_type] || "หลักฐานในสำนวน";

    $("evidence-doc-type").textContent = docTypeLabel;
    $("evidence-modal-title").textContent = doc?.doc_header || item.label;

    const sheet = $("evidence-doc-sheet");
    sheet.innerHTML = "";
    if (doc?.doc_stamp) {
      const stamp = document.createElement("div");
      stamp.className = "evidence-doc-stamp";
      stamp.textContent = doc.doc_stamp;
      sheet.appendChild(stamp);
    }
    if (Array.isArray(doc?.doc_meta) && doc.doc_meta.length) {
      const metaGrid = document.createElement("div");
      metaGrid.className = "evidence-doc-meta";
      doc.doc_meta.forEach((m) => {
        const cell = document.createElement("div");
        const b = document.createElement("strong");
        b.textContent = `${m.k}: `;
        cell.appendChild(b);
        cell.appendChild(document.createTextNode(m.v || ""));
        metaGrid.appendChild(cell);
      });
      sheet.appendChild(metaGrid);
    }
    if (Array.isArray(doc?.doc_sections) && doc.doc_sections.length) {
      doc.doc_sections.forEach((sec) => {
        const secWrap = document.createElement("div");
        secWrap.className = "evidence-doc-section";
        if (sec.heading) {
          const h4 = document.createElement("h4");
          h4.textContent = sec.heading;
          secWrap.appendChild(h4);
        }
        if (Array.isArray(sec.lines) && sec.lines.length) {
          const ul = document.createElement("ul");
          sec.lines.forEach((ln) => {
            const li = document.createElement("li");
            li.textContent = ln;
            ul.appendChild(li);
          });
          secWrap.appendChild(ul);
        }
        if (sec.highlight) {
          const hl = document.createElement("div");
          hl.className = "evidence-doc-highlight";
          hl.textContent = sec.highlight;
          secWrap.appendChild(hl);
        }
        sheet.appendChild(secWrap);
      });
    } else {
      const p = document.createElement("p");
      p.textContent = item.detail || "";
      sheet.appendChild(p);
    }

    const qInput = $("evidence-question-input");
    if (qInput) {
      qInput.value = "";
      qInput.placeholder =
        doc?.present_prompt_th || "พิมพ์คำถามเฉพาะเจาะจง (หรือเว้นว่างเพื่อถามตามประเด็นในเอกสาร)";
    }
    const hintEl = $("evidence-present-hint");
    if (hintEl) {
      hintEl.textContent = doc?.can_present_here
        ? "พร้อมใช้ในฉากนี้: กดชูหลักฐานเพื่อซักถามพยานหรือเชื่อมโยงเหตุการณ์ตรงหน้าได้ทันที"
        : "คุณสามารถชูหลักฐานนี้ขึ้นมาสอบถามในฉากปัจจุบัน หรือเก็บไว้อ้างอิงกับพยานที่เกี่ยวข้อง";
    }
    const presentBtn = $("evidence-present-btn");
    if (presentBtn) {
      presentBtn.disabled = Boolean(currentState?.combat?.active || currentState?.ending);
    }
    modal.classList.remove("hidden");
  }

  function closeDeductionModal() {
    $("deduction-modal")?.classList.add("hidden");
  }

  function openDeductionModal() {
    const modal = $("deduction-modal");
    const ded = currentState?.case_deduction;
    if (!modal || !ded) return;

    $("deduction-modal-title").textContent = ded.title || "กระดานสรุปสำนวนคดี";
    $("deduction-modal-subtitle").textContent =
      ded.subtitle || "เลือกคำตอบความจริงทั้ง 3 ข้อโดยอ้างอิงจากหลักฐานของทีม";

    const qWrap = $("deduction-questions-wrap");
    qWrap.innerHTML = "";
    (ded.questions || []).forEach((q) => {
      const card = document.createElement("div");
      card.className = "deduction-q-card";

      const head = document.createElement("div");
      head.className = "deduction-q-head";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = q.prompt;
      const badge = document.createElement("span");
      badge.className = `deduction-proof-badge ${q.has_proof ? "" : "missing"}`;
      badge.textContent = q.has_proof ? "มีหลักฐานรับรองแล้ว" : "ยังขาดหลักฐานยืนยัน";
      head.appendChild(titleSpan);
      head.appendChild(badge);
      card.appendChild(head);

      (q.options || []).forEach((opt) => {
        const lbl = document.createElement("label");
        lbl.className = "deduction-option";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = `ded_q_${q.id}`;
        radio.value = opt.id;
        radio.checked = deductionDraftAnswers[q.id] === opt.id;
        radio.addEventListener("change", () => {
          deductionDraftAnswers[q.id] = opt.id;
        });
        const txt = document.createElement("span");
        txt.textContent = opt.label;
        lbl.appendChild(radio);
        lbl.appendChild(txt);
        card.appendChild(lbl);
      });
      qWrap.appendChild(card);
    });

    const evWrap = $("deduction-evidence-wrap");
    evWrap.innerHTML = "";
    const inv = currentState?.inventory || [];
    const evTitle = document.createElement("div");
    evTitle.style.fontSize = "12px";
    evTitle.style.fontWeight = "600";
    evTitle.textContent = "แนบหลักฐานประกอบสำนวนที่ทีมเก็บได้ (ไม่บังคับ):";
    evWrap.appendChild(evTitle);

    const chips = document.createElement("div");
    chips.className = "deduction-evidence-chips";
    if (!inv.length) {
      const empty = document.createElement("span");
      empty.style.fontSize = "12px";
      empty.textContent = "ยังไม่มีเอกสารในสัมภาระ";
      chips.appendChild(empty);
    } else {
      inv.forEach((it) => {
        const lbl = document.createElement("label");
        lbl.className = "deduction-evidence-chip";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = it.id;
        cb.checked = true;
        lbl.appendChild(cb);
        lbl.appendChild(document.createTextNode(it.label));
        chips.appendChild(lbl);
      });
    }
    evWrap.appendChild(chips);

    const resBanner = $("deduction-result-banner");
    if (resBanner) {
      if (ded.result?.summary_th) {
        resBanner.textContent = `${ded.result.summary_th} (${ded.result.score}/${ded.result.total} ข้อ)`;
        resBanner.classList.remove("hidden");
      } else {
        resBanner.classList.add("hidden");
        resBanner.textContent = "";
      }
    }
    modal.classList.remove("hidden");
  }

  function submitDeductionForm(finalize) {
    const ded = currentState?.case_deduction;
    if (!socket || !ded) return;
    const answers = {};
    for (const q of ded.questions || []) {
      const chosen = deductionDraftAnswers[q.id];
      if (!chosen) {
        showToast("กรุณาเลือกคำตอบสรุปความจริงให้ครบทั้ง 3 ข้อ");
        return;
      }
      answers[q.id] = chosen;
    }
    const evidenceIds = Array.from(
      document.querySelectorAll("#deduction-evidence-wrap input[type='checkbox']:checked")
    ).map((el) => el.value);
    socket.emit("case:submit_deduction", {
      answers,
      evidence_ids: evidenceIds,
      finalize: Boolean(finalize),
    });
    if (finalize) {
      closeDeductionModal();
    }
  }

  function renderDeductionControls(state) {
    const bar = $("deduction-cta-bar");
    if (!bar) return;
    const ded = state?.case_deduction;
    if (!ded?.available || state?.ending) {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }
    bar.classList.remove("hidden");
    bar.innerHTML = "";
    const msg = document.createElement("span");
    msg.textContent = ded.submitted && ded.result
      ? `ส่งผลสรุปคดีแล้ว: ${ded.result.summary_th}`
      : "ถึงฉากปิดคดีแล้ว: เปิดกระดานสรุปความจริง 3 ข้อด้วยหลักฐานที่เก็บมาได้ก่อนปิดคดี";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-primary btn-sm";
    btn.textContent = ded.submitted ? "ดู/แก้กระดานสรุปคดี" : "เปิดกระดานสรุปคดี (3 ข้อ)";
    btn.addEventListener("click", openDeductionModal);
    bar.appendChild(msg);
    bar.appendChild(btn);
  }

  function renderMyCharacter(me) {
    const box = $("my-character-bar");
    if (!me) {
      box.innerHTML = "";
      return;
    }
    const prevDetailsOpen = Boolean(box.querySelector(".stat-legend")?.open);
    const statusChips = (me.statuses || [])
      .map((st) => `<span class="status-chip">${statusTagThai(st)}</span>`)
      .join("");

    const hpPct = Math.max(0, Math.min(100, (me.hp / Math.max(1, me.max_hp)) * 100));
    const sanPct = Math.max(0, Math.min(100, (me.sanity / Math.max(1, me.max_sanity)) * 100));
    const focPct = Math.max(0, Math.min(100, (me.focus / Math.max(1, me.max_focus)) * 100));
    const attrStrip = ["BODY", "PER", "INT", "SOC", "SPI", "RES"]
      .map(
        (k) =>
          `<div class="attr-pill" title="${STAT_EXPLANATIONS[k]}">${k}<b>${me.stats?.[k] ?? 0}</b></div>`
      )
      .join("");

    box.innerHTML = `
      <div class="char-top">
        <img src="${me.avatar}" alt="${me.role_name}" />
        <div class="char-head-info">
          <div class="char-name"></div>
          <div class="char-skill"></div>
          <div class="char-statuses">${statusChips}</div>
        </div>
      </div>
      <div class="char-bars">
        <div class="mini-stat" title="พลังชีวิต (HP): หากเหลือ 0 จะหมดสติในฉากต่อสู้">
          <div class="mini-stat-head"><span class="mini-label-hp">พลังชีวิต</span><strong>${me.hp}/${me.max_hp}</strong></div>
          <div class="mini-bar-track"><div class="mini-bar-fill hp" style="width:${hpPct}%"></div></div>
        </div>
        <div class="mini-stat" title="สติ (Sanity): ลดลงเมื่อเจอเหตุหลอน/ผีโจมตีจิต หากเหลือ 0 จะเสียขวัญ">
          <div class="mini-stat-head"><span class="mini-label-san">สติ</span><strong>${me.sanity}/${me.max_sanity}</strong></div>
          <div class="mini-bar-track"><div class="mini-bar-fill san" style="width:${sanPct}%"></div></div>
        </div>
        <div class="mini-stat" title="โฟกัส (Focus): ใช้จ่าย 1 แต้มเพื่อใช้ท่าประจำอาชีพ (ฟื้นได้ด้วยคำสั่ง ดึงสติ)">
          <div class="mini-stat-head"><span class="mini-label-foc">โฟกัส</span><strong>${me.focus}/${me.max_focus}</strong></div>
          <div class="mini-bar-track"><div class="mini-bar-fill foc" style="width:${focPct}%"></div></div>
        </div>
      </div>
      <div class="char-attr-strip">${attrStrip}</div>
      <div id="party-rest-row" class="party-rest-row"></div>
      <details class="stat-legend compact" ${prevDetailsOpen ? "open" : ""}>
        <summary>คำอธิบายค่าสถานะ</summary>
        <div class="stat-legend-grid">
          <div><b>BODY</b> โจมตีกายภาพและป้องกัน PDEF</div>
          <div><b>PER</b> สังเกตพิรุธและรายละเอียดรอบตัว</div>
          <div><b>INT</b> วิเคราะห์เอกสารและหลักฐาน</div>
          <div><b>SOC</b> เจรจาพยานและกล่อมวิญญาณ</div>
          <div><b>SPI</b> สัมผัสคลื่นผีและต้านพลังหลอน MDEF</div>
          <div><b>RES</b> ต้านทานความเสียหายกายและจิต</div>
          <div><b>HP / สติ / โฟกัส</b> เลือด / ขวัญกำลังใจ / แต้มใช้ท่า</div>
        </div>
      </details>
    `;
    box.querySelector(".char-name").textContent = `${me.name} — ${me.role_name}`;
    box.querySelector(".char-skill").textContent = `ท่าประจำอาชีพ: ${me.skill?.name || "-"}`;

    const restRow = $("party-rest-row");
    const rs = currentState?.rest_status;
    if (restRow && rs) {
      const restBtn = document.createElement("button");
      restBtn.type = "button";
      restBtn.className = "btn btn-ghost btn-sm party-rest-btn";
      restBtn.disabled = !rs.can_rest;
      const bonusTxt = rs.has_driver_bonus ? " (โบนัสคนขับรถ)" : "";
      restBtn.textContent = rs.used_this_act
        ? `ใช้สิทธิ์พักฟื้นประจำ ACT ${rs.act} แล้ว`
        : `พักตั้งสติทั้งทีม (+${rs.hp_gain} HP / +${rs.sanity_gain} สติ / +${rs.focus_gain} โฟกัส)${bonusTxt}`;
      if (!rs.can_rest && !rs.used_this_act) {
        restBtn.title = "ใช้ได้นอกการต่อสู้ เมื่อสมาชิกทีมมี HP/สติ/โฟกัสลดลง (1 ครั้ง/บท)";
      }
      restBtn.addEventListener("click", () => {
        if (!socket || !rs.can_rest) return;
        socket.emit("party:rest", {});
      });
      restRow.appendChild(restBtn);
    }
  }

  function _renderCombatRollCard(rollData, overrideNarration = "") {
    const rollCard = $("combat-roll-card");
    if (!rollCard) return;
    if (!rollData) {
      rollCard.classList.add("hidden");
      return;
    }
    rollCard.classList.remove("hidden", "tier-full", "tier-partial", "tier-failure", "tier-ghost");
    const tierCls = rollData.is_ghost ? "tier-ghost" : `tier-${rollData.tier || "partial"}`;
    rollCard.classList.add(tierCls);

    const dieEl = $("combat-roll-die");
    if (dieEl) {
      dieEl.textContent = rollData.d20 != null ? String(rollData.d20) : "★";
    }
    const tierEl = $("combat-roll-tier");
    if (tierEl) {
      tierEl.textContent = `${rollData.actor} · ${rollData.tier_label || rollData.action_label}`;
    }
    const mathEl = $("combat-roll-math");
    if (mathEl) {
      if (rollData.d20 != null) {
        const modStr = (rollData.modifier || 0) >= 0 ? `+${rollData.modifier || 0}` : String(rollData.modifier || 0);
        const bonusStr = rollData.bonus > 0 ? ` +โบนัส ${rollData.bonus}` : "";
        const reasonStr = rollData.bonus_reason ? ` (${rollData.bonus_reason})` : "";
        mathEl.textContent = `${rollData.action_label} [${rollData.stat}]: D20(${rollData.d20}) ${modStr}${bonusStr} = ${rollData.total} vs ${rollData.dc_label} ${rollData.target_dc}${reasonStr}`;
      } else {
        mathEl.textContent = `${rollData.action_label}${rollData.bonus_reason ? ` · ${rollData.bonus_reason}` : ""}`;
      }
    }
    const narEl = $("combat-roll-narration");
    if (narEl) {
      narEl.textContent = overrideNarration || "";
      narEl.classList.toggle("hidden", !narEl.textContent);
    }
  }

  function renderCombatUI(state, me) {
    const combat = state.combat;
    const active = Boolean(combat && combat.active);
    $("combat-stage").classList.toggle("hidden", !active);
    $("combat-actions-bar").classList.toggle("hidden", !active);
    $("npc-layer").classList.toggle("hidden", active);

    if (!active) return;

    $("scene-bg-img").src = combat.background_image;
    $("combat-enemy-name").textContent = combat.enemy_name;
    if ($("ghost-sprite-img")) {
      $("ghost-sprite-img").src = combat.enemy_sprite || "/assets/characters/drowned_echo.png";
      $("ghost-sprite-img").alt = combat.enemy_name;
    }
    $("combat-round-badge").textContent =
      `รอบที่ ${combat.round_number} • ${combat.phase === "players" ? "ตาผู้สืบสวน" : `ตาของ ${combat.enemy_name}`}`;

    const tags = [];
    if ((combat.ritual_max_steps || 0) > 0) {
      tags.push(
        combat.ritual_shield_up
          ? `เกราะกำไล 3 ชั้น (${combat.ritual_step}/${combat.ritual_max_steps})`
          : "เกราะสลายแล้ว: ปลดกำไลได้เลย!"
      );
    }
    if (combat.ghost_exposed) tags.push("เปิดจุดอ่อน (+2 ทอย)");
    if (combat.party_shield > 0) tags.push(`เกราะทีม +${combat.party_shield}`);
    if ((me?.assisted_bonus || 0) > 0) tags.push(`คุณได้เปรียบ +${me.assisted_bonus}`);
    if (me?.protected_by) tags.push(`${me.protected_by} คุ้มกันอยู่`);
    $("combat-tags").textContent = tags.join(" · ");

    $("combat-hp-text").textContent = `${combat.enemy_hp} / ${combat.enemy_max_hp}`;
    $("combat-hp-fill").style.width = `${(combat.enemy_hp / Math.max(1, combat.enemy_max_hp)) * 100}%`;

    $("combat-soothe-text").textContent = `${combat.soothe_progress} / ${combat.soothe_goal}`;
    $("combat-soothe-fill").style.width = `${(combat.soothe_progress / Math.max(1, combat.soothe_goal)) * 100}%`;

    $("combat-retreat-text").textContent = `${combat.retreat_progress} / ${combat.retreat_goal}`;
    $("combat-retreat-fill").style.width = `${(combat.retreat_progress / Math.max(1, combat.retreat_goal)) * 100}%`;

    const hasRitual = (combat.ritual_max_steps || 0) > 0;
    const ritualRow = $("combat-ritual-row");
    if (ritualRow) {
      ritualRow.classList.toggle("hidden", !hasRitual);
      if (hasRitual) {
        $("combat-ritual-text").textContent = combat.ritual_shield_up
          ? `${combat.ritual_step} / ${combat.ritual_max_steps}`
          : "ครบ 3 ขั้น · รอปลดกำไล!";
        $("combat-ritual-fill").style.width = `${(combat.ritual_step / Math.max(1, combat.ritual_max_steps)) * 100}%`;
      }
    }

    const teleBox = $("combat-telegraph-box");
    if (teleBox) {
      const tele = combat.telegraph;
      if (tele) {
        teleBox.classList.remove("hidden");
        $("combat-telegraph-target").textContent = `เป้าหมาย: ${tele.target_name} (${tele.move_name})`;
        $("combat-telegraph-hint").textContent = tele.hint;
        $("combat-telegraph-tip").textContent = `วิธีแก้ทาง: ${tele.counter_tip}`;
      } else {
        teleBox.classList.add("hidden");
      }
    }

    const turnStrip = $("combat-party-turn-strip");
    if (turnStrip) {
      turnStrip.innerHTML = "";
      (state.players || []).forEach((p) => {
        const chip = document.createElement("div");
        const isTeleTarget = combat.telegraph?.target_id === p.id;
        chip.className = `combat-turn-chip ${p.acted_this_round ? "done" : "ready"} ${isTeleTarget ? "targeted" : ""}`;
        const badges = [];
        if (p.protected_by) badges.push(`🛡 ${p.protected_by}`);
        if ((p.assisted_bonus || 0) > 0) badges.push(`+${p.assisted_bonus} ทอย`);
        if (isTeleTarget && combat.phase === "players") badges.push("ถูกเล็งเป้า");
        chip.textContent = `${p.name}: ${p.hp}/${p.max_hp}HP · สติ ${p.sanity}${badges.length ? ` (${badges.join(", ")})` : ""}`;
        turnStrip.appendChild(chip);
      });
    }

    const latestChronicle = (combat.chronicle || []).slice(-1)[0]?.text || "";
    _renderCombatRollCard(combat.last_roll, latestChronicle);

    const lastLog = (combat.combat_log || []).slice(-1)[0] || "";
    $("combat-last-log").textContent = lastLog;

    const goalBox = $("combat-goal-box");
    const goalTextEl = $("combat-goal-text");
    if (goalBox && goalTextEl) {
      const primaryGoal = state.guideline?.combat_goal || combat.primary_goal_th || "";
      const optGoal = combat.optional_goal_th || "";
      const combinedGoal =
        optGoal && !primaryGoal.includes(optGoal)
          ? `${primaryGoal}${primaryGoal ? " · เสริม: " : ""}${optGoal}`
          : primaryGoal;
      goalBox.classList.toggle("hidden", !combinedGoal);
      goalTextEl.textContent = combinedGoal;
    }

    const pdef = combat.pdef ?? 12;
    const mdef = combat.mdef ?? 13;
    const strikeMod = Math.max(me?.stats?.BODY ?? 0, me?.stats?.SPI ?? 0);
    const strikeStat = (me?.stats?.BODY ?? 0) >= (me?.stats?.SPI ?? 0) ? "BODY" : "SPI";
    const sootheMod = Math.max(me?.stats?.SOC ?? 0, me?.stats?.SPI ?? 0);
    const sootheStat = (me?.stats?.SOC ?? 0) >= (me?.stats?.SPI ?? 0) ? "SOC" : "SPI";
    if ($("combat-strike-hint")) {
      $("combat-strike-hint").textContent = combat.ritual_shield_up
        ? "เกราะ 3 ชั้นกันดาเมจ! คลายเกราะก่อน"
        : `ทอย ${strikeStat} +${strikeMod} vs PDEF ${pdef}`;
    }
    const ritualBtn = $("combat-ritual-btn");
    if (ritualBtn) {
      ritualBtn.classList.toggle("hidden", !hasRitual);
      if (hasRitual) {
        const planPrepared = combat.ritual_plan === "prepared";
        const stepLabels = ["1) คุมแรงสะท้อน", "2) แยกสายคำสั่ง", "3) คลายปมเกราะ"];
        const maxSteps = combat.ritual_max_steps || 3;
        const currentStepNum = Math.min((combat.ritual_step || 0) + 1, maxSteps);
        $("combat-ritual-btn-title").textContent = combat.ritual_shield_up
          ? (planPrepared
              ? `คลายเกราะ (${stepLabels[combat.ritual_step] || "ขั้นต่อไป"})`
              : `คลายเกราะกำไล (ขั้นที่ ${currentStepNum}/${maxSteps})`)
          : "ปลดกำไลขั้นสุดท้าย!";
        $("combat-ritual-btn-desc").textContent = combat.ritual_shield_up
          ? (planPrepared
              ? `ขั้น ${combat.ritual_step}/${maxSteps} · ทอย INT/SPI คลายวงป้องกันตามตำรา`
              : `ขั้นที่ ${currentStepNum}/${maxSteps} — สังเกตจุดเชื่อมสายด้าย (INT/SPI)`)
          : "Controlled Release — หยุดพิธีโดยไม่ฆ่าแม่แก้ว";
      }
    }
    if ($("combat-soothe-hint")) {
      $("combat-soothe-hint").textContent = `ทอย ${sootheStat} +${sootheMod} vs MDEF ${mdef}`;
    }
    if ($("combat-assist-hint")) {
      const targetName = combat.telegraph?.target_name;
      $("combat-assist-hint").textContent = targetName
        ? `ช่วย ${targetName} · เกราะ +2 · ได้เปรียบ +2`
        : "ล้างสถานะ · เกราะ +2 · ได้เปรียบ +2";
    }

    if (me?.skill) {
      $("combat-skill-name").textContent = me.skill.name;
      $("combat-skill-desc").textContent = `${me.skill.description} (1 โฟกัส)`;
    }

    const conscious = me && me.hp > 0 && me.sanity > 0;
    const canAct = Boolean(conscious && !me.acted_this_round && combat.phase === "players");
    const isShaken = Boolean(me?.statuses?.includes("SHAKEN"));
    const isRooted = Boolean(me?.statuses?.includes("ROOTED"));

    let statusMsg = "ตาของคุณ — กดปุ่มคำสั่ง หรือพิมพ์/พูดบรรยายวิธีรับมือ TRPG ด้านล่าง (ใช้ไฟฉาย/สิ่งแวดล้อมได้โบนัส!)";
    if (!conscious) statusMsg = "คุณหมดสติหรือเสียขวัญแล้ว รอเพื่อนร่วมทีมช่วยเหลือ";
    else if (combat.phase !== "players") statusMsg = `กำลังถึงตาของ ${combat.enemy_name}...`;
    else if (me.acted_this_round) statusMsg = "คุณลงมือรอบนี้แล้ว รอเพื่อนร่วมทีมคนอื่น...";
    $("combat-turn-status").textContent = statusMsg;

    document.querySelectorAll(".combat-btn").forEach((btn) => {
      const act = btn.dataset.action;
      let disabled = !canAct;
      if (act === "soothe" && isShaken) disabled = true;
      if (act === "role_skill" && (isShaken || (me?.focus ?? 0) < 1)) disabled = true;
      if (act === "retreat" && isRooted) disabled = true;
      btn.disabled = disabled;
    });

    const rpWrap = $("combat-rp-hints");
    if (rpWrap) {
      rpWrap.innerHTML = "";
      if (canAct && (combat.environment_features || []).length) {
        const prefix = document.createElement("span");
        prefix.className = "rp-hint-label";
        prefix.textContent = "แนวทางสวมบทบาทจากฉาก:";
        rpWrap.appendChild(prefix);
        (combat.environment_features || []).forEach((feat) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "rp-hint-chip";
          btn.title = feat.hint;
          btn.textContent = `+ ${feat.sample}`;
          btn.addEventListener("click", () => {
            const input = $("chat-input");
            if (input && !input.disabled) {
              input.value = feat.sample;
              input.focus();
            }
          });
          rpWrap.appendChild(btn);
        });
      }
    }
  }

  function renderNpcLayer(state) {
    const layer = $("npc-layer");
    if (!layer) return;
    const visibleNpcs = (state.npcs || []).filter((n) => n.visible !== false);
    const sig = visibleNpcs.map((n) => `${n.name}:${n.sprite || ""}`).join("|");
    layer.classList.toggle("multi-npc", visibleNpcs.length >= 2);
    if (sig === renderedNpcSignature) return;
    renderedNpcSignature = sig;
    layer.innerHTML = "";
    visibleNpcs.forEach((npc) => {
      const wrap = document.createElement("div");
      wrap.className = "npc-sprite-wrap";
      wrap.dataset.speaker = npc.name;
      const displayName = NPC_DISPLAY_LABELS[npc.name] || npc.name;
      if (npc.sprite) {
        const img = document.createElement("img");
        img.src = npc.sprite;
        img.alt = displayName;
        img.className = "npc-sprite";
        img.addEventListener("error", () => {
          img.remove();
          if (!wrap.querySelector(".npc-portrait-fallback")) {
            const fb = document.createElement("div");
            fb.className = "npc-portrait-fallback";
            fb.textContent = displayName.slice(0, 1);
            wrap.prepend(fb);
          }
        });
        wrap.appendChild(img);
      } else {
        const fb = document.createElement("div");
        fb.className = "npc-portrait-fallback";
        fb.textContent = displayName.slice(0, 1);
        wrap.appendChild(fb);
      }
      const label = document.createElement("span");
      label.className = "npc-label";
      label.textContent = displayName;
      wrap.appendChild(label);
      layer.appendChild(wrap);
    });
  }

  function renderBoardRoutes(act) {
    const routesLayer = $("board-routes-layer");
    if (!routesLayer || renderedBoardAct === act) return;
    renderedBoardAct = act;
    routesLayer.innerHTML = "";
    const routesByAct = {
      A: [
        { x1: 22, y1: 62, x2: 45, y2: 46, cls: "map-road" },
        { x1: 45, y1: 46, x2: 76, y2: 30, cls: "map-road" },
        { x1: 45, y1: 46, x2: 70, y2: 72, cls: "map-road map-road-danger" },
      ],
      B: [
        { x1: 42, y1: 50, x2: 24, y2: 66, cls: "map-road" },
        { x1: 42, y1: 50, x2: 68, y2: 36, cls: "map-road" },
        { x1: 42, y1: 50, x2: 82, y2: 72, cls: "map-road" },
        { x1: 68, y1: 36, x2: 82, y2: 72, cls: "map-road" },
      ],
      C: [
        { x1: 22, y1: 46, x2: 45, y2: 30, cls: "map-road" },
        { x1: 22, y1: 46, x2: 46, y2: 68, cls: "map-road" },
        { x1: 45, y1: 30, x2: 72, y2: 46, cls: "map-road" },
        { x1: 46, y1: 68, x2: 72, y2: 46, cls: "map-road" },
        { x1: 72, y1: 46, x2: 88, y2: 66, cls: "map-road map-road-danger" },
      ],
      D: [
        { x1: 18, y1: 56, x2: 45, y2: 42, cls: "map-road" },
        { x1: 45, y1: 42, x2: 58, y2: 64, cls: "map-road map-road-danger" },
        { x1: 45, y1: 42, x2: 76, y2: 36, cls: "map-road" },
        { x1: 58, y1: 64, x2: 76, y2: 36, cls: "map-road" },
        { x1: 76, y1: 36, x2: 88, y2: 72, cls: "map-road" },
      ],
      E: [
        { x1: 20, y1: 54, x2: 45, y2: 68, cls: "map-road" },
        { x1: 20, y1: 54, x2: 66, y2: 36, cls: "map-road" },
        { x1: 45, y1: 68, x2: 66, y2: 36, cls: "map-road" },
        { x1: 66, y1: 36, x2: 86, y2: 54, cls: "map-road map-road-danger" },
      ],
      F: [
        { x1: 36, y1: 46, x2: 62, y2: 46, cls: "map-road" },
        { x1: 62, y1: 46, x2: 84, y2: 64, cls: "map-road" },
      ],
    };
    const segments = routesByAct[act] || routesByAct.A;
    segments.forEach((seg) => {
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(seg.x1));
      line.setAttribute("y1", String(seg.y1));
      line.setAttribute("x2", String(seg.x2));
      line.setAttribute("y2", String(seg.y2));
      line.setAttribute("class", seg.cls);
      routesLayer.appendChild(line);
    });
  }

  function renderBoardPings(pings) {
    const layer = $("board-pings-layer");
    if (!layer) return;
    layer.innerHTML = "";
    const nowSec = Date.now() / 1000;
    const active = (pings || []).filter((p) => !p.expires_at || p.expires_at > nowSec);
    active.forEach((p) => {
      const marker = document.createElement("div");
      marker.className = "board-ping-marker";
      marker.style.left = `${p.x}%`;
      marker.style.top = `${p.y}%`;
      const ring = document.createElement("span");
      ring.className = "board-ping-ring";
      const pill = document.createElement("span");
      pill.className = "board-ping-pill";
      pill.textContent = `📍 ${p.player_name}${p.target_name ? ` · ${p.target_name}` : ""}`;
      marker.appendChild(ring);
      marker.appendChild(pill);
      layer.appendChild(marker);
    });
    if (boardPingExpiryTimer) {
      clearTimeout(boardPingExpiryTimer);
      boardPingExpiryTimer = null;
    }
    if (active.length) {
      boardPingExpiryTimer = setTimeout(() => {
        if (currentState) renderBoardPings(currentState.board_pings || []);
      }, 2500);
    }
  }

  function renderPartyVoteBanner(state, me) {
    const banner = $("party-vote-banner");
    if (!banner) return;
    const vote = state?.active_vote;
    if (!vote) {
      lastSeenVoteId = "";
      banner.classList.add("hidden");
      banner.innerHTML = "";
      return;
    }
    if (vote.id && vote.id !== lastSeenVoteId) {
      lastSeenVoteId = vote.id;
      audioFX?.playSfx("vote_chime");
    }
    const myId = me?.id || myPlayer?.id;
    const myChoice = vote.votes?.[myId] || null;
    const isInitiator = myId && vote.initiated_by_id === myId;
    const pct = Math.max(8, Math.min(100, Math.round((vote.yes_count / Math.max(1, vote.required)) * 100)));

    banner.innerHTML = "";
    banner.classList.remove("hidden");

    const top = document.createElement("div");
    top.className = "party-vote-top";
    const kicker = document.createElement("span");
    kicker.className = "party-vote-kicker";
    kicker.textContent = "โหวตทีม (Ready Check)";
    const countSpan = document.createElement("span");
    countSpan.className = "party-vote-count";
    countSpan.textContent = `เห็นด้วย ${vote.yes_count}/${vote.required} (ทีม ${vote.total} คน)`;
    top.appendChild(kicker);
    top.appendChild(countSpan);

    const labelEl = document.createElement("div");
    labelEl.className = "party-vote-label";
    labelEl.textContent = `${vote.initiated_by_name} เสนอ: ${vote.label}`;

    const track = document.createElement("div");
    track.className = "party-vote-track";
    const fill = document.createElement("div");
    fill.className = "party-vote-fill";
    fill.style.width = `${pct}%`;
    track.appendChild(fill);

    const actions = document.createElement("div");
    actions.className = "party-vote-actions";

    const yesBtn = document.createElement("button");
    yesBtn.type = "button";
    yesBtn.className = `btn btn-sm ${myChoice === "yes" ? "btn-primary" : "btn-secondary"}`;
    yesBtn.textContent = myChoice === "yes" ? "✓ พร้อมแล้ว" : "พร้อม / เห็นด้วย";
    yesBtn.disabled = myChoice === "yes";
    yesBtn.addEventListener("click", () => socket?.emit("vote:cast", { choice: "yes" }));

    const noBtn = document.createElement("button");
    noBtn.type = "button";
    noBtn.className = `btn btn-sm ${myChoice === "no" ? "btn-danger" : "btn-ghost"}`;
    noBtn.textContent = myChoice === "no" ? "✗ ยังไม่พร้อม" : "ยังไม่พร้อม";
    noBtn.disabled = myChoice === "no";
    noBtn.addEventListener("click", () => socket?.emit("vote:cast", { choice: "no" }));

    actions.appendChild(yesBtn);
    actions.appendChild(noBtn);

    if (isInitiator) {
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "btn btn-ghost btn-sm";
      cancelBtn.textContent = "ยกเลิก";
      cancelBtn.addEventListener("click", () => socket?.emit("vote:cancel", {}));
      actions.appendChild(cancelBtn);
    }

    banner.appendChild(top);
    banner.appendChild(labelEl);
    banner.appendChild(track);
    banner.appendChild(actions);
  }

  function renderNpcTrustList(act, trustMap, trustEffectsMap) {
    const listEl = $("npc-trust-list");
    const titleEl = $("trust-card-title");
    if (!listEl) return;
    const npcsByAct = {
      A: ["ประเสริฐ"],
      B: ["วิชัย", "ต้น"],
      C: ["ยายบุญมี"],
      D: ["แม่แก้ว"],
      E: ["ดล", "วิชัย"],
      F: ["แม่แก้ว", "ประเสริฐ"],
    };
    const npcs = npcsByAct[act] || ["ประเสริฐ"];
    if (titleEl) {
      const titlesByAct = {
        A: "ท่าทีผู้ใหญ่ประเสริฐ",
        B: "ท่าทีพยานและผู้ช่วย (ACT B)",
        C: "ท่าทียายบุญมี (ACT C)",
        D: "ท่าทีแม่แก้ว (ACT D)",
        E: "ท่าทีดลและวิชัย (ACT E)",
        F: "ท่าทีแม่แก้ว & ประเสริฐ (FINAL)",
      };
      titleEl.textContent = titlesByAct[act] || "ท่าทีตัวละคร";
    }
    listEl.innerHTML = "";
    npcs.forEach((npcName) => {
      const val = Number(trustMap?.[npcName] ?? 0);
      const eff = trustEffectsMap?.[npcName];
      const pct = Math.max(5, Math.min(100, ((val + 3) / 8) * 100));
      const statusLabel = eff?.attitude
        ? `${eff.attitude} (${val > 0 ? `+${val}` : val})`
        : val > 0 ? `เชื่อใจ (+${val})` : val < 0 ? `ระแวง (${val})` : "ปกติ (0)";
      const toneCls = val >= 1 ? "is-positive" : val <= -1 ? "is-negative" : "is-neutral";
      const item = document.createElement("div");
      item.className = `npc-trust-item ${toneCls}`;
      item.innerHTML = `
        <div class="npc-trust-head">
          <span class="npc-trust-name"></span>
          <span class="trust-label"></span>
        </div>
        <div class="trust-track">
          <div class="trust-fill" style="width: ${pct}%"></div>
        </div>
        <div class="trust-effect-note"></div>
      `;
      item.querySelector(".npc-trust-name").textContent =
        NPC_DISPLAY_LABELS[npcName] || (npcName === "แม่แก้ว" ? "แม่แก้ว (นางตานี)" : npcName);
      item.querySelector(".trust-label").textContent = statusLabel;
      item.querySelector(".trust-effect-note").textContent = eff?.effect_th || "";
      listEl.appendChild(item);
    });
  }

  function setGuidelineDrawerOpen(open) {
    isGuidelineDrawerOpen = Boolean(open);
    const banner = $("guideline-banner");
    const drawer = $("guideline-drawer");
    const toggleBtn = $("guideline-toggle-btn");
    banner?.classList.toggle("drawer-open", isGuidelineDrawerOpen);
    drawer?.classList.toggle("hidden", !isGuidelineDrawerOpen);
    toggleBtn?.setAttribute("aria-expanded", isGuidelineDrawerOpen ? "true" : "false");
  }

  function prefillChatInput(promptText) {
    const clean = String(promptText || "").trim();
    if (!clean) return;
    const input = $("chat-input");
    if (!input) return;
    if (input.disabled) {
      showToast("ตอนนี้ช่องคำสั่งยังไม่พร้อมพิมพ์ กรุณารอคิวหรือรอบถัดไป");
      return;
    }
    if (window.innerWidth <= 960 && activeMobileTab !== "play") {
      setMobileTab("play");
    }
    setGuidelineDrawerOpen(false);
    input.value = clean.slice(0, 300);
    input.focus();
    const len = input.value.length;
    input.setSelectionRange(len, len);
    showToast("ใส่แนวทางลงช่องแชทแล้ว — ปรับแต่งหรือกดส่งได้ทันที");
  }

  function emitDossierInspect(targetType, targetId) {
    if (!socket || !targetId) return;
    if (!currentState?.started) {
      showToast("กรุณากดเริ่มบทก่อนสำรวจฉากและหลักฐาน");
      return;
    }
    unlockBrowserAudio();
    socket.emit("dossier:inspect", {
      target_type: targetType,
      target_id: targetId,
    });
  }

  function closeBoardExitConfirm() {
    pendingBoardExitNode = null;
    $("exit-confirm-modal")?.classList.add("hidden");
  }

  function openBoardExitConfirm(node, missingLeads) {
    const modal = $("exit-confirm-modal");
    const titleEl = $("exit-confirm-title");
    const listEl = $("exit-confirm-missing-list");
    if (!modal || !listEl) {
      socket?.emit("board:move", { node_id: node.id });
      return;
    }
    pendingBoardExitNode = node;
    if (titleEl) {
      titleEl.textContent = `ยังไม่ครบเป้าหมายหลักก่อนไป "${node.name}"`;
    }
    listEl.innerHTML = "";
    (missingLeads || []).forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      listEl.appendChild(li);
    });
    modal.classList.remove("hidden");
  }

  function renderLeadList(listEl, leads, emptyText) {
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!leads.length) {
      const li = document.createElement("li");
      li.className = "guideline-empty";
      li.textContent = emptyText;
      listEl.appendChild(li);
      return;
    }
    leads.forEach((lead) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `guideline-lead-btn ${lead.done ? "is-done" : "is-pending"}`;

      const mark = document.createElement("span");
      mark.className = "guideline-lead-check";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = lead.done ? "✓" : "○";

      const label = document.createElement("span");
      label.className = "guideline-lead-label";
      label.textContent = lead.label;

      const cta = document.createElement("span");
      cta.className = "guideline-lead-cta";
      cta.textContent = lead.done
        ? "สำเร็จ"
        : lead.prompt_suggestion
          ? "ใส่ช่องแชท ▸"
          : "";

      btn.appendChild(mark);
      btn.appendChild(label);
      if (cta.textContent) btn.appendChild(cta);
      btn.addEventListener("click", () => {
        prefillChatInput(lead.prompt_suggestion || lead.label);
      });
      li.appendChild(btn);
      listEl.appendChild(li);
    });
  }

  function renderCombineHintsSidebar(combineHints) {
    const card = $("combine-hints-card");
    const listEl = $("combine-hints-list");
    const readyDot = $("items-ready-dot");
    const hasReady = combineHints.some((c) => c.ready && !c.completed);
    readyDot?.classList.toggle("hidden", !hasReady);

    if (!card || !listEl) return;
    if (!combineHints.length) {
      card.classList.add("hidden");
      listEl.innerHTML = "";
      return;
    }
    card.classList.remove("hidden");
    listEl.innerHTML = "";
    combineHints.forEach((ch) => {
      const li = document.createElement("li");
      li.className = `combine-item ${ch.completed ? "is-done" : ch.ready ? "is-ready" : "is-locked"}`;

      const title = document.createElement("span");
      title.className = "combine-item-title";
      title.textContent = ch.title;
      li.appendChild(title);

      if (ch.completed) {
        const badge = document.createElement("span");
        badge.className = "combine-status-tag is-done";
        badge.textContent = "เชื่อมโยงแล้ว ✓";
        li.appendChild(badge);
      } else if (ch.ready) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-primary btn-sm combine-btn";
        btn.textContent = "เชื่อมโยงหลักฐาน";
        btn.addEventListener("click", () => emitDossierInspect("combine", ch.id));
        li.appendChild(btn);
      } else {
        const badge = document.createElement("span");
        badge.className = "combine-status-tag is-locked";
        badge.textContent = "รอหลักฐานประกอบ";
        li.appendChild(badge);
      }
      listEl.appendChild(li);
    });
  }

  function renderGuidelineHUD(state, act) {
    const g = state?.guideline || null;
    const actTitleEl = $("guideline-act-title");
    const sceneGoalEl = $("guideline-scene-goal");
    const statusPill = $("guideline-status-pill");
    const progressEl = $("guideline-progress-count");
    const readyDot = $("guideline-ready-dot");
    const actGoalEl = $("guideline-act-goal");
    const missingNoteEl = $("guideline-missing-note");

    if (actTitleEl) {
      actTitleEl.textContent = g?.act_title || `ช่วง ${act}`;
    }
    if (sceneGoalEl) {
      const displayGoal =
        state?.combat?.active && g?.combat_goal
          ? g.combat_goal
          : g?.scene_goal || g?.act_goal || state?.scene_subtitle || "";
      sceneGoalEl.textContent = displayGoal;
    }

    const isReady = Boolean(g?.ready_to_advance);
    if (statusPill) {
      const rl = (g?.ready_label || "").trim();
      statusPill.className = isReady ? "pill pill-ok" : "pill pill-warn";
      statusPill.textContent = isReady
        ? (rl ? (rl.startsWith("พร้อม") ? rl : `พร้อมไปต่อ: ${rl}`) : "พร้อมไปต่อ")
        : "กำลังสืบสวน";
    }

    const leads = Array.isArray(g?.leads) ? g.leads : [];
    const mainLeads = leads.filter((l) => l.kind === "main");
    const optionalLeads = leads.filter((l) => l.kind !== "main");
    const trackedLeads = mainLeads.length ? mainLeads : leads;
    const doneCount = trackedLeads.filter((l) => l.done).length;

    if (progressEl) {
      progressEl.textContent = trackedLeads.length ? `${doneCount}/${trackedLeads.length}` : "0/0";
      progressEl.classList.toggle("hidden", trackedLeads.length === 0);
    }

    const inspectables = Array.isArray(g?.inspectables) ? g.inspectables : [];
    const combineHints = Array.isArray(g?.combine_hints) ? g.combine_hints : [];
    const hasReadyCombine = combineHints.some((c) => c.ready && !c.completed);
    readyDot?.classList.toggle("hidden", !(isReady || hasReadyCombine));

    if (actGoalEl) {
      actGoalEl.textContent = g?.act_goal
        ? `เป้าหมายช่วงนี้: ${g.act_goal}`
        : g?.scene_goal || "สำรวจพื้นที่และสอบถามข้อมูลสำคัญในฉากนี้";
    }

    const missing = Array.isArray(g?.missing_recommended) ? g.missing_recommended : [];
    if (missingNoteEl) {
      if (missing.length > 0) {
        missingNoteEl.textContent = `เป้าหมายหลักที่แนะนำก่อนข้ามบท: ${missing.join(" · ")}`;
        missingNoteEl.classList.remove("hidden");
      } else {
        missingNoteEl.textContent = "";
        missingNoteEl.classList.add("hidden");
      }
    }

    renderLeadList(
      $("guideline-main-leads"),
      mainLeads,
      "ไม่มีเป้าหมายหลักเพิ่มเติมในฉากนี้"
    );
    renderLeadList(
      $("guideline-optional-leads"),
      optionalLeads,
      "ไม่มีเบาะแสเสริมเพิ่มเติมในฉากนี้"
    );

    const interactiveRow = $("guideline-interactive-row");
    const inspectWrap = $("guideline-inspectables-wrap");
    const inspectList = $("guideline-inspectables-list");
    const combineWrap = $("guideline-combines-wrap");
    const combineList = $("guideline-combines-list");

    if (inspectWrap && inspectList) {
      inspectList.innerHTML = "";
      inspectWrap.classList.toggle("hidden", inspectables.length === 0);
      inspectables.forEach((obj) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `guideline-action-chip ${obj.inspected ? "is-done" : "is-ready"}`;
        btn.textContent = obj.inspected ? `${obj.label} (ดูแล้ว ✓)` : `สำรวจ: ${obj.label}`;
        btn.addEventListener("click", () => emitDossierInspect("scene_object", obj.id));
        inspectList.appendChild(btn);
      });
    }

    if (combineWrap && combineList) {
      combineList.innerHTML = "";
      combineWrap.classList.toggle("hidden", combineHints.length === 0);
      combineHints.forEach((ch) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `guideline-action-chip ${ch.completed ? "is-done" : ch.ready ? "is-ready" : "is-locked"}`;
        btn.disabled = !ch.ready || ch.completed;
        btn.textContent = ch.completed
          ? `${ch.title} (เชื่อมโยงแล้ว ✓)`
          : ch.ready
            ? `เชื่อมโยง: ${ch.title}`
            : `${ch.title} (รอหลักฐานครบ)`;
        btn.addEventListener("click", () => {
          if (ch.ready && !ch.completed) emitDossierInspect("combine", ch.id);
        });
        combineList.appendChild(btn);
      });
    }

    interactiveRow?.classList.toggle(
      "hidden",
      inspectables.length === 0 && combineHints.length === 0
    );

    renderCombineHintsSidebar(combineHints);
  }

  function renderPendingCheckPanel(state, me) {
    const dicePanel = $("dice-panel");
    if (!dicePanel) return;
    if (!state.pending_check || state.combat?.active) {
      dicePanel.classList.add("hidden");
      return;
    }

    const chk = state.pending_check;
    const players = state.players || [];
    const designatedPlayer = players.find(
      (p) =>
        (chk.requested_by_public_id && p.id === chk.requested_by_public_id) ||
        (chk.requested_by_sid && p.sid === chk.requested_by_sid) ||
        (chk.requested_by && p.name === chk.requested_by)
    );
    const designatedConnected = Boolean(designatedPlayer && designatedPlayer.connected);
    const hasDesignatedActor = Boolean(
      chk.requested_by_public_id || chk.requested_by_sid || chk.requested_by
    );
    const isMyPublicId = Boolean(
      me?.id && chk.requested_by_public_id && me.id === chk.requested_by_public_id
    );
    const isMySid = Boolean(
      socket?.id && chk.requested_by_sid && socket.id === chk.requested_by_sid
    );
    const isMyNameFallback = Boolean(
      !chk.requested_by_public_id &&
        !chk.requested_by_sid &&
        chk.requested_by &&
        me?.name === chk.requested_by
    );
    const isRoller =
      !hasDesignatedActor || !designatedConnected || isMyPublicId || isMySid || isMyNameFallback;

    const actorName = chk.requested_by || designatedPlayer?.name || "";
    const lockEl = $("dice-actor-lock");
    if (lockEl) {
      if (actorName) {
        lockEl.textContent = isRoller ? `ผู้ทอย: ${actorName}` : `รอ ${actorName} ทอย`;
        lockEl.className = `dice-actor-lock ${isRoller ? "is-self" : "is-locked"}`;
      } else {
        lockEl.className = "dice-actor-lock hidden";
        lockEl.textContent = "";
      }
    }

    const mod = me?.stats?.[chk.stat] ?? 0;
    const rollerStats = designatedPlayer?.stats?.[chk.stat];
    const effectiveBonus = Number(chk.effective_bonus ?? (chk.focus_committed ? 2 : 0));
    const bonusParts = [];
    if (effectiveBonus > 0) bonusParts.push(`โบนัสเตรียมตัว +${effectiveBonus}`);
    if (chk.assist_mode === "advantage" && chk.assist_by_name) {
      bonusParts.push(`ได้เปรียบ 2d20 (${chk.assist_by_name} ช่วย)`);
    } else if (chk.assist_by_name && !effectiveBonus) {
      bonusParts.push(`${chk.assist_by_name} ช่วย`);
    }
    const attemptPart =
      (chk.attempt || 1) > 1 ? ` · ครั้งที่ ${chk.attempt}/${chk.max_attempts || 2}` : "";
    const trustPart =
      chk.trust_npc && chk.trust_dc_delta
        ? ` · ผลจากความไว้ใจ (${chk.trust_npc} ${chk.trust_dc_delta > 0 ? `+${chk.trust_dc_delta}` : chk.trust_dc_delta} DC)`
        : "";
    const statPart = isRoller
      ? `ค่าสถานะ: ${chk.stat} (${mod >= 0 ? `+${mod}` : mod})`
      : `ค่าสถานะ: ${chk.stat}${rollerStats != null ? ` (${rollerStats >= 0 ? `+${rollerStats}` : rollerStats})` : ""}`;

    $("dice-check-title").textContent = chk.title;
    $("dice-check-meta").textContent =
      `${statPart}${bonusParts.length ? ` · ${bonusParts.join(" · ")}` : ""} | เป้าหมาย DC ${chk.dc}${trustPart}${attemptPart}`;

    const focusBtn = $("dice-focus-btn");
    if (focusBtn) {
      const showFocus = Boolean(isRoller && chk.allow_focus !== false);
      focusBtn.classList.toggle("hidden", !showFocus);
      if (showFocus) {
        const committed = Boolean(chk.focus_committed);
        const myFocus = me?.focus ?? 0;
        focusBtn.classList.toggle("is-active", committed);
        focusBtn.textContent = committed ? "✓ ใช้ 1 โฟกัส (+2)" : "ใช้ 1 โฟกัส (+2)";
        focusBtn.disabled = !committed && myFocus < 1;
        focusBtn.title =
          !committed && myFocus < 1
            ? "โฟกัสไม่พอ (ต้องมีอย่างน้อย 1 แต้ม)"
            : "ทุ่ม 1 โฟกัสเพื่อรับโบนัส +2 (ไม่ซ้อนกับช่วยเพื่อนแบบ +2)";
      }
    }

    const assistBtn = $("dice-assist-btn");
    if (assistBtn) {
      const showAssist = Boolean(!isRoller && chk.allow_assist !== false);
      assistBtn.classList.toggle("hidden", !showAssist);
      if (showAssist) {
        const isAssistingMe = Boolean(
          (socket?.id && chk.assist_by_sid === socket.id) ||
            (me?.name && chk.assist_by_name === me.name)
        );
        const otherAssisting = Boolean(chk.assist_by_name && !isAssistingMe);
        assistBtn.classList.toggle("is-active", isAssistingMe);
        assistBtn.disabled = otherAssisting;
        assistBtn.textContent = isAssistingMe
          ? "✓ กำลังช่วย (ได้เปรียบ 2d20)"
          : otherAssisting
            ? `${chk.assist_by_name} ช่วยอยู่แล้ว`
            : "ช่วยเพื่อน (ได้เปรียบ 2d20)";
      }
    }

    const rollBtn = $("roll-dice-btn");
    if (rollBtn) {
      rollBtn.disabled = !isRoller;
      rollBtn.textContent = !isRoller
        ? `รอ ${actorName || "ผู้ทอย"}...`
        : chk.assist_mode === "advantage"
          ? "ทอย 2d20"
          : "ทอย D20";
    }

    const altWrap = $("dice-alt-stats");
    if (altWrap) {
      const rawAlts = Array.isArray(chk.alt_stats) ? chk.alt_stats : [];
      const baseStat = chk.base_stat || chk.stat;
      const baseDc = chk.base_dc ?? chk.dc;
      const approaches = [];
      if (rawAlts.length > 0) {
        if (!rawAlts.some((a) => a.stat === baseStat)) {
          approaches.push({
            stat: baseStat,
            dc: baseDc,
            label: `วิธีหลัก (${baseStat})`,
          });
        }
        rawAlts.forEach((a) => approaches.push(a));
      }

      altWrap.innerHTML = "";
      if (isRoller && approaches.length > 1) {
        altWrap.classList.remove("hidden");
        const prefix = document.createElement("span");
        prefix.className = "dice-alt-label";
        prefix.textContent = "แนวทาง:";
        altWrap.appendChild(prefix);

        approaches.forEach((app) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `dice-alt-pill ${app.stat === chk.stat ? "active" : ""}`;
          btn.textContent = `${app.label} (${app.stat} · DC ${app.dc})`;
          btn.addEventListener("click", () => {
            if (app.stat === chk.stat) return;
            socket?.emit("dice:prep", { action: "select_stat", stat: app.stat });
          });
          altWrap.appendChild(btn);
        });
      } else {
        altWrap.classList.add("hidden");
      }
    }

    dicePanel.classList.remove("hidden");
  }

  function renderState(state) {
    currentState = state;
    const scenePrefix = String(state.current_scene || "A1")[0];
    const act = state.act || (["A", "B", "C", "D", "E", "F"].includes(scenePrefix) ? scenePrefix : "A");
    const me = (state.players || []).find((p) => p.id === myPlayer?.id || p.sid === socket?.id);
    $("game-screen").classList.toggle("in-combat", Boolean(state.combat?.active));

    $("hud-room-code").textContent = state.room_code;
    $("hud-scene-title").textContent = state.combat?.active
      ? `เผชิญหน้า: ${state.combat.enemy_name}`
      : state.scene_title;
    $("hud-scene-subtitle").textContent = state.combat?.active
      ? (state.guideline?.combat_goal ||
          (state.combat.ritual_max_steps > 0
            ? "ปะทะผลัดเทิร์น 1 Action/รอบ — คลายเกราะกำไล 3 ขั้นแล้วปลดกำไลขั้นสุดท้าย"
            : "ปะทะแบบผลัดเทิร์น 1 Action ต่อรอบ — เลือกว่าจะขับไล่ กล่อม หรือเปิดทางถอย"))
      : state.scene_subtitle;
    $("hud-quota-pill").textContent = `เสียงสด ${state.live_tts_used}/${state.live_tts_limit}`;
    $("demo-combat-btn")?.classList.toggle("hidden", act === "B" || act === "E");
    if ($("reset-room-btn")) {
      $("reset-room-btn").title = `เริ่มเล่นช่วง ACT ${act} ใหม่`;
    }

    renderGuidelineHUD(state, act);
    if (state.ending || state.combat?.active || (pendingBoardExitNode && pendingBoardExitNode.act !== act)) {
      closeBoardExitConfirm();
    }

    if (!state.combat?.active) {
      $("scene-bg-img").src = state.background_image;
    }
    renderNpcLayer(state);

    // Overlays
    $("start-overlay").classList.toggle("hidden", Boolean(state.started));
    if (!state.started) {
      const introCopy = {
        A: ["บทนำ ACT A", "พร้อมเข้าสู่หมู่บ้านหนองตาล", "กดปุ่มด้านล่างเพื่อให้ผู้ดำเนินเกมเริ่มเล่าเปิดคดี A1", "เริ่มบทนำ ACT A"],
        B: ["บทที่ 2 · ACT B", "ก้าวเข้าสู่บ้านผู้ใหญ่บ้าน", "กดปุ่มด้านล่างเพื่อให้ผู้ดำเนินเกมเริ่มเล่าเปิดฉาก B1", "เริ่มบท ACT B"],
        C: ["บทที่ 3 · ACT C", "ก้าวเข้าสู่บ้านดลและพื้นที่ชายสวน", "กดปุ่มด้านล่างเพื่อเริ่มบท ACT C (ระบบซับไตเติ้ล + AI DM)", "เริ่มบท ACT C"],
        D: ["บทที่ 4 · ACT D", "เข้าสู่แนวสวนกล้วยยามค่ำ", "กดปุ่มด้านล่างเพื่อเริ่มบท ACT D (ระบบซับไตเติ้ล + AI DM)", "เริ่มบท ACT D"],
        E: ["บทที่ 5 · ACT E", "ถึงเรือนไม้ร้างท้ายสวนกล้วย", "กดปุ่มด้านล่างเพื่อเริ่มบท ACT E และสำรวจพื้นที่รอบเรือนไม้", "เริ่มบท ACT E"],
        F: ["บทสุดท้าย · FINAL ACT F", "ช่วงคลี่คลายคดีบ้านหนองตาล", "กดปุ่มด้านล่างเพื่อเข้าสู่บทสุดท้ายและสรุปคดี", "เริ่มบทสุดท้าย FINAL"],
      }[act] || ["บทนำ ACT A", "พร้อมเข้าสู่หมู่บ้านหนองตาล", "กดปุ่มด้านล่างเพื่อเริ่มต้น", `เริ่มบท ACT ${act}`];
      $("start-overlay-crest").textContent = introCopy[0];
      $("start-overlay-title").textContent = introCopy[1];
      $("start-overlay-desc").textContent = introCopy[2];
      $("start-game-btn").textContent = introCopy[3];
    }

    const endingOverlay = $("ending-overlay");
    if (state.ending) {
      if (window.innerWidth <= 960 && activeMobileTab !== "play") {
        setMobileTab("play");
      } else if (!$("board-view")?.classList.contains("hidden")) {
        document.querySelector('.stage-tab[data-view="scene"]')?.click();
      }
      endingOverlay.classList.remove("hidden");
      const nextActByEnding = {
        act_a_complete: ["B", "ไปต่อ ACT B: เข้าบ้านผู้ใหญ่บ้าน"],
        act_a_combat_clear: ["B", "ไปต่อ ACT B: เข้าบ้านผู้ใหญ่บ้าน"],
        act_b_complete: ["C", "ไปต่อ ACT C: มุ่งหน้าสู่บ้านดล"],
        act_c_complete: ["D", "ไปต่อ ACT D: มุ่งหน้าเข้าสู่แนวสวนกล้วย"],
        act_d_complete: ["E", "ไปต่อ ACT E: สำรวจเรือนไม้ร้างท้ายสวน"],
        act_e_complete: ["F", "ไปต่อ FINAL ACT F: ช่วงคลี่คลายขั้นสุดท้าย"],
      };
      const nextInfo = nextActByEnding[state.ending.id] || null;
      const endingActLabel = state.ending.id.startsWith("ending_")
        ? "FINAL"
        : `ACT ${act}`;
      const badge = $("ending-badge");
      badge.textContent =
        state.ending.type === "true_ending"
          ? `TRUE ENDING • ${endingActLabel}`
          : `BAD ENDING • ${endingActLabel}`;
      badge.className = `ending-badge ${state.ending.type === "true_ending" ? "true" : "bad"}`;
      $("ending-title").textContent = state.ending.title;
      $("ending-summary").textContent = state.ending.summary;
      const dedSumEl = $("ending-deduction-summary");
      if (dedSumEl) {
        const dedRes = state.case_deduction?.result;
        if (state.ending.id.startsWith("ending_") && dedRes?.summary_th) {
          dedSumEl.textContent = `ผลสรุปสำนวนคดีของทีม: ${dedRes.summary_th} (${dedRes.score}/${dedRes.total} ข้อ · หลักฐานยืนยัน ${dedRes.proven_score}/${dedRes.total} ข้อ)`;
          dedSumEl.classList.remove("hidden");
        } else {
          dedSumEl.classList.add("hidden");
          dedSumEl.textContent = "";
        }
      }

      const canAdvance = Boolean(nextInfo);
      const nextActBtn = $("ending-next-act-btn");
      const resetBtn = $("ending-reset-btn");
      const restartABtn = $("ending-restart-a-btn");
      if (nextActBtn) {
        nextActBtn.classList.toggle("hidden", !canAdvance);
        if (nextInfo) {
          nextActBtn.dataset.targetAct = nextInfo[0];
          nextActBtn.textContent = nextInfo[1];
        }
      }
      restartABtn?.classList.toggle("hidden", act === "A");
      if (resetBtn) {
        resetBtn.textContent = `เล่น ACT ${act} ใหม่อีกครั้ง`;
        resetBtn.className = canAdvance ? "btn btn-secondary" : "btn btn-primary";
      }
    } else {
      endingOverlay.classList.add("hidden");
    }

    renderMyCharacter(me);
    renderCombatUI(state, me);

    // Party strip
    const partyStrip = $("party-strip");
    partyStrip.innerHTML = "";
    (state.players || []).forEach((p) => {
      const chip = document.createElement("div");
      chip.className = "party-chip";
      chip.innerHTML = `<img src="${p.avatar}" alt="${p.role_name}" /><span></span>`;
      chip.querySelector("span").textContent = `${p.name} · HP ${p.hp} · สติ ${p.sanity}`;
      partyStrip.appendChild(chip);
    });

    // Board Map
    renderBoardRoutes(act);
    const nodesLayer = $("board-nodes-layer");
    nodesLayer.innerHTML = "";
    let activeNodeName = state.board_node;
    const visitedScenes = Array.isArray(state.visited_scenes) ? state.visited_scenes : [];
    const missingRecommended = state.guideline?.missing_recommended || [];
    const readyToAdvance = Boolean(state.guideline?.ready_to_advance);

    (state.board_nodes || []).forEach((node) => {
      const isActive = node.id === state.board_node;
      if (isActive) activeNodeName = node.name;
      const isExit = Boolean(node.is_exit || ACT_EXIT_NODE_IDS.has(node.id));
      const isVisited = Boolean(node.visited || visitedScenes.includes(node.scene) || isActive);

      let statusLabel = "เข้าได้";
      let statusCls = "is-open";
      if (isActive) {
        statusLabel = "อยู่ตรงนี้";
        statusCls = "is-current";
      } else if (!node.unlocked) {
        statusLabel = "ล็อก";
        statusCls = "is-locked";
      } else if (isExit) {
        if (readyToAdvance) {
          statusLabel = "พร้อมข้ามบท";
          statusCls = "is-ready";
        } else if (missingRecommended.length > 0) {
          statusLabel = "มีเป้าหมายค้าง";
          statusCls = "is-warn";
        } else {
          statusLabel = "ทางไปต่อ";
          statusCls = "is-exit";
        }
      } else if (isVisited) {
        statusLabel = "สำรวจแล้ว";
        statusCls = "is-visited";
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `board-node-btn ${isActive ? "active" : ""} ${node.unlocked ? "" : "locked"} ${isExit ? "is-exit-node" : ""}`;
      btn.style.left = `${node.x}%`;
      btn.style.top = `${node.y}%`;
      btn.disabled = !node.unlocked || Boolean(state.combat?.active);

      const headEl = document.createElement("div");
      headEl.className = "board-node-head";

      const titleEl = document.createElement("div");
      titleEl.className = "board-node-title";
      titleEl.textContent = node.name;

      const statusEl = document.createElement("span");
      statusEl.className = `board-node-status ${statusCls}`;
      statusEl.textContent = statusLabel;

      const nodePingBtn = document.createElement("button");
      nodePingBtn.type = "button";
      nodePingBtn.className = "board-node-ping-btn";
      nodePingBtn.title = `ปักหมุดชวนเพื่อนมาที่ ${node.name}`;
      nodePingBtn.setAttribute("aria-label", `Ping ${node.name}`);
      nodePingBtn.textContent = "📍";
      nodePingBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (!socket) return;
        socket.emit("board:ping", { node_id: node.id });
      });

      const rightHead = document.createElement("div");
      rightHead.className = "board-node-head-right";
      rightHead.appendChild(statusEl);
      rightHead.appendChild(nodePingBtn);

      headEl.appendChild(titleEl);
      headEl.appendChild(rightHead);

      const subEl = document.createElement("div");
      subEl.className = "board-node-sub";
      subEl.textContent = node.unlocked ? node.subtitle : `${node.subtitle} (ยังไม่ปลดล็อก)`;

      btn.appendChild(headEl);
      btn.appendChild(subEl);

      btn.addEventListener("click", () => {
        if (!socket || !node.unlocked) return;
        if (isBoardPingMode) {
          socket.emit("board:ping", { node_id: node.id });
          return;
        }
        const missing = currentState?.guideline?.missing_recommended || [];
        if (isExit && missing.length > 0) {
          openBoardExitConfirm(node, missing);
          return;
        }
        socket.emit("board:move", { node_id: node.id });
      });
      nodesLayer.appendChild(btn);
    });
    $("board-current-label").textContent = `ตำแหน่งปัจจุบัน: ${activeNodeName}`;
    renderBoardPings(state.board_pings || []);
    renderPartyVoteBanner(state, me);

    // Dice Check panel
    renderPendingCheckPanel(state, me);

    // Quick prompts & final deduction CTA
    renderDeductionControls(state);
    renderRoleWhisperCard();
    const promptsWrap = $("quick-prompts");
    promptsWrap.innerHTML = "";
    if (!state.ending && !state.combat?.active) {
      const promptItems = state.quick_prompt_items || (state.quick_prompts || []).map((t) => ({
        text: t,
        is_deep: false,
      }));
      promptItems.forEach((pItem) => {
        const promptText = pItem.text || "";
        if (!promptText) return;
        const chip = document.createElement("button");
        chip.type = "button";
        const isRepair = pItem.badge === "กู้ความไว้ใจ";
        chip.className = pItem.is_deep
          ? `quick-chip is-deep ${isRepair ? "is-trust-repair" : ""}`
          : "quick-chip";
        if (pItem.is_deep) {
          const tag = document.createElement("span");
          tag.className = "deep-tag";
          tag.textContent = pItem.badge || "เบาะแสปลดล็อก";
          chip.appendChild(tag);
          chip.appendChild(document.createTextNode(promptText));
        } else {
          chip.textContent = promptText;
        }
        chip.addEventListener("click", () => sendTextMessage(promptText));
        promptsWrap.appendChild(chip);
      });
    }

    // Clues, Items, Trust
    renderNpcTrustList(act, state.npc_trust, state.npc_trust_effects);

    const clues = state.clues_found || [];
    renderCluesDossier(clues, act);
    updateMobileBadges(state);

    const items = state.inventory || [];
    $("items-count").textContent = String(items.length);
    const itemsList = $("items-list");
    itemsList.innerHTML = items.length
      ? ""
      : `<li class="empty-note">ยังไม่มีเอกสารหรือไอเท็ม</li>`;
    items.forEach((it) => {
      const li = document.createElement("li");
      li.className = "item-card-row";

      const topRow = document.createElement("div");
      topRow.className = "item-row-top";

      const labelEl = document.createElement("strong");
      labelEl.textContent = it.label;

      const actionsRow = document.createElement("div");
      actionsRow.className = "item-actions-row";

      if (it.doc) {
        const viewBtn = document.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = it.doc.can_present_here
          ? "btn btn-secondary btn-sm item-inspect-btn"
          : "btn btn-ghost btn-sm item-inspect-btn";
        viewBtn.textContent = it.doc.can_present_here ? "ดูเอกสาร / ชูถาม" : "ดูเอกสาร";
        viewBtn.addEventListener("click", () => openEvidenceModal(it));
        actionsRow.appendChild(viewBtn);
      }

      const inspectBtn = document.createElement("button");
      inspectBtn.type = "button";
      inspectBtn.className = "btn btn-ghost btn-sm item-inspect-btn";
      inspectBtn.textContent = "ตรวจสอบ";
      inspectBtn.addEventListener("click", () => emitDossierInspect("inventory", it.id));
      actionsRow.appendChild(inspectBtn);

      topRow.appendChild(labelEl);
      topRow.appendChild(actionsRow);

      const detailEl = document.createElement("span");
      detailEl.textContent = it.detail;

      li.appendChild(topRow);
      li.appendChild(detailEl);
      itemsList.appendChild(li);
    });

    // Players list (full TRPG sheets)
    const playersList = $("players-list");
    playersList.innerHTML = "";
    (state.players || []).forEach((p) => {
      const row = document.createElement("div");
      row.className = "player-row";
      const isMe = p.id === myPlayer?.id;
      const statusText = (p.statuses || []).map(statusTagThai).join(", ");
      const onlineChip = p.connected
        ? '<span class="status-chip online">ออนไลน์</span>'
        : '<span class="status-chip offline">หลุดชั่วคราว</span>';
      const combatBadge = state.combat?.active
        ? `<span class="${p.acted_this_round ? "combat-acted" : "combat-waiting"}"> · ${p.acted_this_round ? "ลงมือแล้ว" : "รอลงมือ"}</span>`
        : "";

      row.innerHTML = `
        <img src="${p.avatar}" alt="${p.role_name}" />
        <div class="player-meta">
          <div class="player-name-row"></div>
          <div class="player-role-row"></div>
          <div class="player-stat-row"></div>
        </div>
      `;
      row.querySelector(".player-name-row").innerHTML =
        `${p.name}${isMe ? " (คุณ)" : ""} ${onlineChip}`;
      row.querySelector(".player-role-row").innerHTML =
        `${p.role_name}${combatBadge}`;
      row.querySelector(".player-stat-row").textContent =
        `HP ${p.hp}/${p.max_hp} · สติ ${p.sanity}/${p.max_sanity} · โฟกัส ${p.focus}/${p.max_focus}` +
        (statusText ? ` · ${statusText}` : "");
      playersList.appendChild(row);
    });

    const tq = state.turn_queue || { busy: false, owner_id: null, owner_name: null, stage: "", items: [] };
    const queueBar = $("turn-queue-bar");
    if (queueBar) {
      if (tq.busy || (tq.items && tq.items.length > 0)) {
        const waitingText =
          tq.items && tq.items.length > 0
            ? `คิวรอ: ${tq.items.map((it, idx) => `${idx + 1}. ${it.player_name}`).join(", ")}`
            : "ไม่มีคิวรอ";
        queueBar.textContent = `${tq.stage || `กำลังถึงคิวของ ${tq.owner_name || "ผู้เล่น"}`} · ${waitingText}`;
        queueBar.classList.remove("hidden");
      } else {
        queueBar.classList.add("hidden");
      }
    }

    const inCombat = Boolean(state.combat?.active);
    const consciousInCombat = Boolean(me && me.hp > 0 && me.sanity > 0);
    const canActInCombat = Boolean(
      inCombat && state.combat.phase === "players" && consciousInCombat && !me.acted_this_round
    );
    if (inCombat && !canActInCombat && (isHoldingMic || isToggleListening)) {
      stopListeningNow();
    }
    const myId = myPlayer?.id;
    const iAmHoldingOrQueued = Boolean(
      myId && (tq.owner_id === myId || (tq.items || []).some((it) => it.player_id === myId))
    );
    updateMicButtonUI(iAmHoldingOrQueued);

    const controlsPanel = document.querySelector(".controls-panel");
    const chatInput = $("chat-input");
    const chatSubmit = $("chat-form")?.querySelector('button[type="submit"]');
    const lockForCombatWait = inCombat && !canActInCombat;
    if (controlsPanel) controlsPanel.classList.toggle("combat-locked", lockForCombatWait);

    const lockChatForMe = lockForCombatWait || iAmHoldingOrQueued;
    if (chatInput) {
      chatInput.disabled = lockChatForMe;
      chatInput.placeholder = lockForCombatWait
        ? "คุณลงมือแล้วหรือถึงตาผี — รอขึ้นรอบถัดไป"
        : inCombat
          ? "บรรยายการกระทำ TRPG ของคุณ (เช่น สาดไฟฉายใส่แอ่งโคลนแล้วคว้าแขนเพื่อนหลบ) หรือกดคำสั่งด้านบน"
          : iAmHoldingOrQueued
            ? "คำสั่งอยู่ในคิว กำลังประมวลผล"
            : tq.busy
              ? `${tq.owner_name || "ผู้เล่นอื่น"} กำลังใช้เทิร์น — พิมพ์เพื่อต่อคิวได้`
              : "พิมพ์คำถามหรือการกระทำ";
    }
    if (chatSubmit) {
      chatSubmit.disabled = lockChatForMe;
      chatSubmit.textContent = iAmHoldingOrQueued
        ? "อยู่ในคิว"
        : tq.busy
          ? "ต่อคิวส่ง"
          : inCombat
            ? "ประกาศแอ็กชัน"
            : "ส่งคำสั่ง";
    }
    document.querySelectorAll(".quick-chip").forEach((chip) => {
      chip.disabled = lockChatForMe;
    });
  }

  function updateMicButtonUI(lockedByOwnTurn = false) {
    const btn = $("ptt-btn");
    const label = $("ptt-label");
    if (currentState?.combat?.active) {
      const me = (currentState.players || []).find((p) => p.id === myPlayer?.id || p.sid === socket?.id);
      const canAct = Boolean(
        currentState.combat.phase === "players" && me && me.hp > 0 && me.sanity > 0 && !me.acted_this_round
      );
      if (!canAct) {
        btn.classList.remove("recording", "locked-other");
        btn.disabled = true;
        label.textContent = "รอตาถัดไปในการต่อสู้";
        return;
      }
    }
    if (isToggleListening) {
      btn.classList.add("recording");
      btn.classList.remove("locked-other");
      btn.disabled = false;
      label.textContent = "กำลังฟังเสียงไทย... (คลิกอีกครั้งหรือกด Space เพื่อหยุด)";
      return;
    }
    if (isHoldingMic) {
      btn.classList.add("recording");
      btn.classList.remove("locked-other");
      btn.disabled = false;
      label.textContent = useWebSpeechFallback
        ? "กำลังบันทึกเสียง... ปล่อยเพื่อส่งถอดเสียง (หรือคลิกสั้นเพื่อเปิดค้าง)"
        : "กำลังฟังเสียงไทยแบบเรียลไทม์... ปล่อยเมื่อพูดจบ";
      return;
    }
    btn.classList.remove("recording");
    if (isTranscribingMic) {
      btn.classList.add("locked-other");
      btn.disabled = true;
      label.textContent = "กำลังถอดเสียงเป็นข้อความ...";
      return;
    }
    if (lockedByOwnTurn) {
      btn.classList.add("locked-other");
      btn.disabled = true;
      label.textContent = "คำสั่งของคุณอยู่ในคิวแล้ว...";
    } else {
      btn.classList.remove("locked-other");
      btn.disabled = false;
      label.textContent = "คลิกหรือกดค้างเพื่อพูด → ลงช่องแชท (Space)";
    }
  }

  function setSpeakingVisual(speaker, active) {
    $("audio-wave").classList.toggle("hidden", !active);
    document.querySelectorAll("#npc-layer .npc-sprite-wrap").forEach((el) => {
      el.classList.toggle("speaking", Boolean(active && el.dataset.speaker === speaker));
    });
    const ghostWrap = $("ghost-sprite-wrap");
    if (ghostWrap) {
      const enemyName = currentState?.combat?.enemy_name;
      const isEnemySpeaker = Boolean(
        active && ((enemyName && speaker === enemyName) || speaker === "ผีเงาจมน้ำ")
      );
      ghostWrap.classList.toggle("speaking", isEnemySpeaker);
    }
    audioFX?.setDucking(active);
  }

  function cancelDiceRollAnimation() {
    if (activeDiceAnimFrame) {
      cancelAnimationFrame(activeDiceAnimFrame);
      activeDiceAnimFrame = null;
    }
    if (diceAutoCloseTimer) {
      clearTimeout(diceAutoCloseTimer);
      diceAutoCloseTimer = null;
    }
    if (diceRollRevealTimer) {
      clearTimeout(diceRollRevealTimer);
      diceRollRevealTimer = null;
    }
    isDiceRolling = false;
    $("dice-tray-overlay")?.classList.add("hidden");
  }

  function playPhysicalDiceRoll(opts, onReveal) {
    cancelDiceRollAnimation();

    const overlay = $("dice-tray-overlay");
    const card = $("dice-tray-card");
    const arena = $("dice-tray-arena");
    const die = $("dice-tray-die");
    const shadow = $("dice-tray-shadow");
    const ring = $("dice-tray-ring");
    const faceNum = $("dice-tray-face-num");
    const statusEl = $("dice-tray-status");
    const mathEl = $("dice-tray-math");
    const badgeEl = $("dice-tray-badge");
    const closeBtn = $("dice-tray-close-btn");

    if (!overlay || !arena || !die || !shadow || !faceNum) {
      if (typeof onReveal === "function") onReveal();
      return;
    }

    isDiceRolling = true;
    const tier = opts.tier || "partial";
    const targetD20 = Number(opts.d20 || 10);

    $("dice-tray-actor").textContent = opts.actor || "ผู้สืบสวน";
    $("dice-tray-title").textContent = opts.title || "กำลังทอยลูกเต๋า D20";
    $("dice-tray-target").textContent = opts.targetLabel || "D20";

    card.classList.remove("tier-full", "tier-partial", "tier-failure");
    die.classList.remove("is-nat20", "is-nat1");
    ring?.classList.add("hidden");
    ring?.classList.remove("tier-full", "tier-partial", "tier-failure");
    mathEl?.classList.add("hidden");
    badgeEl?.classList.add("hidden");
    badgeEl?.classList.remove("tier-full", "tier-partial", "tier-failure");
    closeBtn?.classList.add("hidden");
    statusEl.textContent = "กำลังโยนลูกเต๋า D20 ลงบนถาดสักหลาด...";

    overlay.classList.remove("hidden");

    const arenaW = Math.max(arena.clientWidth || 400, 260);
    const arenaH = Math.max(arena.clientHeight || 176, 140);
    const floorY = arenaH * 0.66;
    const startX = Math.max(46, arenaW * 0.14);
    const rimX = Math.min(arenaW - 48, arenaW * 0.80);
    const endX = arenaW * 0.54;
    const durationMs = 3600;
    const bounceWindows = [
      { start: 0.0, end: 0.30, amp: 54 },
      { start: 0.30, end: 0.56, amp: 32 },
      { start: 0.56, end: 0.77, amp: 17 },
      { start: 0.77, end: 0.91, amp: 7 },
    ];
    const startAngle = -35;
    const totalRotations = 1260;

    let lastBounceIdx = -1;
    let nextFaceChangeAt = 0;
    let shownFace = ((targetD20 + 6) % 20) + 1;
    faceNum.textContent = String(shownFace);

    const startTime = performance.now();
    audioFX?.playSfx("dice_clatter");

    function step(now) {
      const elapsed = now - startTime;
      const u = Math.min(1, elapsed / durationMs);

      // Horizontal trajectory: fast throw rightwards -> slight rim deflection -> settle center
      let x;
      if (u < 0.56) {
        const p = u / 0.56;
        const ease = 1 - Math.pow(1 - p, 2.2);
        x = startX + (rimX - startX) * ease;
      } else {
        const p = (u - 0.56) / 0.44;
        const ease = 1 - Math.pow(1 - p, 2.6);
        x = rimX + (endX - rimX) * ease;
      }

      // Vertical parabolic bounces with decaying amplitude
      let height = 0;
      let activeBounceIdx = bounceWindows.length;
      for (let i = 0; i < bounceWindows.length; i += 1) {
        const bw = bounceWindows[i];
        if (u >= bw.start && u < bw.end) {
          const bp = (u - bw.start) / (bw.end - bw.start);
          height = Math.sin(bp * Math.PI) * bw.amp;
          activeBounceIdx = i;
          break;
        }
      }
      if (activeBounceIdx > lastBounceIdx && activeBounceIdx > 0 && u < 0.94) {
        lastBounceIdx = activeBounceIdx;
        audioFX?.playSfx("dice_clatter");
      }

      // Subtle lateral rock during the roll
      const yBase = floorY + Math.sin(u * Math.PI * 2.5) * (1 - u) * 8;
      const y = yBase - height;

      // Decelerating rotation, snapping upright during final 10%
      let angle;
      if (u < 0.90) {
        const ru = u / 0.90;
        const spinEase = 1 - Math.pow(1 - ru, 2.9);
        angle = startAngle + totalRotations * spinEase;
      } else {
        const settleU = (u - 0.90) / 0.10;
        const wobble = Math.sin(settleU * Math.PI * 2) * (1 - settleU) * 10;
        angle = wobble;
      }

      const bounceSquash = height < 4 && u > 0.25 && u < 0.91 ? 1.07 : 1;
      const dieScaleX = bounceSquash;
      const dieScaleY = bounceSquash > 1 ? 0.93 : 1 + Math.min(0.08, height / 520);

      die.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${angle.toFixed(1)}deg) scale(${dieScaleX.toFixed(3)}, ${dieScaleY.toFixed(3)})`;

      const shadowOffsetX = x + height * 0.35;
      const shadowOffsetY = yBase + 27;
      const shadowScale = Math.max(0.55, 1 - height / 130);
      const shadowOpacity = Math.max(0.28, 0.85 - height / 110);
      shadow.style.transform = `translate(${shadowOffsetX.toFixed(1)}px, ${shadowOffsetY.toFixed(1)}px) scale(${shadowScale.toFixed(3)})`;
      shadow.style.opacity = shadowOpacity.toFixed(2);

      // Slowing face-number cycling that locks onto the authoritative D20 result
      if (u >= 0.88) {
        faceNum.textContent = String(targetD20);
      } else if (elapsed >= nextFaceChangeAt) {
        let next = Math.floor(Math.random() * 20) + 1;
        if (next === shownFace) next = (next % 20) + 1;
        shownFace = next;
        faceNum.textContent = String(shownFace);
        const interval = 45 + Math.pow(u, 2.2) * 260;
        nextFaceChangeAt = elapsed + interval;
      }

      if (u < 1) {
        activeDiceAnimFrame = requestAnimationFrame(step);
        return;
      }

      // Landed & reveal
      activeDiceAnimFrame = null;
      die.style.transform = `translate(${endX.toFixed(1)}px, ${floorY.toFixed(1)}px) rotate(0deg) scale(1, 1)`;
      shadow.style.transform = `translate(${endX.toFixed(1)}px, ${(floorY + 27).toFixed(1)}px) scale(1)`;
      shadow.style.opacity = "0.85";
      faceNum.textContent = String(targetD20);

      if (targetD20 === 20) die.classList.add("is-nat20");
      else if (targetD20 === 1) die.classList.add("is-nat1");

      card.classList.add(`tier-${tier}`);
      if (ring) {
        ring.style.left = `${endX.toFixed(1)}px`;
        ring.style.top = `${floorY.toFixed(1)}px`;
        ring.className = `dice-tray-ring tier-${tier}`;
      }

      audioFX?.playSfx(tier === "failure" ? "dice_fail" : "dice_success");

      const natTag = targetD20 === 20 ? " (NAT 20!)" : targetD20 === 1 ? " (NAT 1!)" : "";
      statusEl.textContent = `ลูกเต๋าหยุดที่ ${targetD20}${natTag}`;
      if (mathEl) {
        mathEl.textContent = opts.mathText || "";
        mathEl.classList.toggle("hidden", !opts.mathText);
      }
      if (badgeEl) {
        badgeEl.textContent = opts.tierLabel || "ผลลัพธ์";
        badgeEl.className = `dice-tray-badge tier-${tier}`;
      }
      closeBtn?.classList.remove("hidden");

      if (typeof onReveal === "function") {
        onReveal();
      }

      isDiceRolling = false;
      diceRollRevealTimer = setTimeout(() => {
        diceRollRevealTimer = null;
        if (!isPlayingQueue && audioQueue.length > 0) {
          processAudioQueue();
        }
      }, 350);

      diceAutoCloseTimer = setTimeout(() => {
        diceAutoCloseTimer = null;
        $("dice-tray-overlay")?.classList.add("hidden");
      }, 1700);
    }

    activeDiceAnimFrame = requestAnimationFrame(step);
  }

  function clearAudioQueue() {
    cancelDiceRollAnimation();
    audioQueue.length = 0;
    if (activeAudioEl) {
      activeAudioEl.pause();
      activeAudioEl = null;
    }
    if (activeSubtitleTimer) {
      clearTimeout(activeSubtitleTimer);
      activeSubtitleTimer = null;
    }
    activeSubtitleFinishFn = null;
    $("subtitle-skip-hint")?.classList.add("hidden");
    $("subtitle-box")?.classList.remove("clickable");
    if (pendingGapTimer) {
      clearTimeout(pendingGapTimer);
      pendingGapTimer = null;
    }
    isPlayingQueue = false;
    setSpeakingVisual("", false);
  }

  function enqueueAudioEvent(ev) {
    audioQueue.push(ev);
    if (!isPlayingQueue && !isDiceRolling) {
      processAudioQueue();
    }
  }

  function scheduleNextQueueItem(prevSpeaker, wasFiller) {
    if (audioQueue.length === 0) {
      processAudioQueue();
      return;
    }
    const nextSpeaker = audioQueue[0]?.character || "DM";
    const gapMs = wasFiller ? 350 : nextSpeaker !== prevSpeaker ? 950 : 750;
    setSpeakingVisual(prevSpeaker, false);
    pendingGapTimer = setTimeout(() => {
      pendingGapTimer = null;
      processAudioQueue();
    }, gapMs);
  }

  function processAudioQueue() {
    if (audioQueue.length === 0) {
      isPlayingQueue = false;
      activeSubtitleFinishFn = null;
      $("subtitle-skip-hint")?.classList.add("hidden");
      $("subtitle-box")?.classList.remove("clickable");
      setSpeakingVisual("", false);
      return;
    }

    isPlayingQueue = true;
    const ev = audioQueue.shift();
    const speaker = ev.character || "DM";
    const subtitle = ev.subtitle || "";

    if (ev.dialogue_id === "a2_radio_dm_intro" || ev.dialogue_id === "a2_radio_voice") {
      audioFX?.playSfx("radio_static");
    }

    const avatarEl = $("subtitle-avatar");
    if (avatarEl) {
      const avatarUrl = SPEAKER_AVATARS[speaker];
      if (avatarUrl) {
        avatarEl.src = avatarUrl;
        avatarEl.classList.remove("hidden");
      } else {
        avatarEl.classList.add("hidden");
      }
    }

    $("subtitle-speaker").textContent = speaker;
    $("subtitle-text").textContent = subtitle;
    setSpeakingVisual(speaker, true);

    let src = null;
    if (ev.audio_url) {
      src = ev.audio_url;
    } else if (ev.audio_base64) {
      src = `data:${ev.mime_type || "audio/wav"};base64,${ev.audio_base64}`;
    }

    if (!isMuted && voiceVolume > 0 && src) {
      $("subtitle-skip-hint")?.classList.add("hidden");
      $("subtitle-box")?.classList.remove("clickable");
      const audio = new Audio(src);
      audio.volume = voiceVolume;
      activeAudioEl = audio;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        if (activeSubtitleTimer) {
          clearTimeout(activeSubtitleTimer);
          activeSubtitleTimer = null;
        }
        activeSubtitleFinishFn = null;
        activeAudioEl = null;
        scheduleNextQueueItem(speaker, Boolean(ev.is_filler));
      };
      activeSubtitleFinishFn = finish;
      audio.addEventListener("ended", finish);
      audio.addEventListener("error", finish);
      activeSubtitleTimer = setTimeout(finish, 45000);
      audio.play().catch(() => {
        const readMs = ev.is_filler ? 800 : Math.min(8500, Math.max(2400, subtitle.length * 60));
        activeSubtitleTimer = setTimeout(finish, readMs);
      });
    } else {
      const finishSubOnly = () => {
        if (activeSubtitleTimer) {
          clearTimeout(activeSubtitleTimer);
          activeSubtitleTimer = null;
        }
        activeSubtitleFinishFn = null;
        $("subtitle-skip-hint")?.classList.add("hidden");
        $("subtitle-box")?.classList.remove("clickable");
        scheduleNextQueueItem(speaker, Boolean(ev.is_filler));
      };
      activeSubtitleFinishFn = finishSubOnly;
      const showSkip = !ev.is_filler && audioQueue.length > 0;
      $("subtitle-skip-hint")?.classList.toggle("hidden", !showSkip);
      $("subtitle-box")?.classList.toggle("clickable", showSkip);
      const readMs = ev.is_filler ? 450 : Math.min(9000, Math.max(2600, subtitle.length * 62));
      activeSubtitleTimer = setTimeout(finishSubOnly, readMs);
    }
  }

  function _canMeActInCombat() {
    if (!currentState?.combat?.active) return true;
    const me = (currentState.players || []).find((p) => p.id === myPlayer?.id || p.sid === socket?.id);
    return Boolean(
      currentState.combat.phase === "players" && me && me.hp > 0 && me.sanity > 0 && !me.acted_this_round
    );
  }

  function sendTextMessage(text) {
    if (currentState?.combat?.active && !_canMeActInCombat()) {
      showToast("ตอนนี้ยังลงมือในรอบนี้ไม่ได้ กรุณารอตาถัดไป");
      return;
    }
    const clean = (text || "").trim();
    if (!clean || !socket) return;
    if (!currentState?.started) {
      socket.emit("game:start", {});
    }
    socket.emit("chat:message", { text: clean });
  }

  function _focusChatInputEnd() {
    const input = $("chat-input");
    if (input && !input.disabled && input.value.trim()) {
      input.focus();
      const len = input.value.length;
      input.setSelectionRange(len, len);
    }
  }

  function startWebSpeechRecognition() {
    if (!SpeechRecognitionCtor || useWebSpeechFallback) return false;
    try {
      const recognition = new SpeechRecognitionCtor();
      recognition.lang = "th-TH";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      const input = $("chat-input");
      preSpeechInputText = input && input.value.trim() ? input.value.trim() : "";
      webSpeechHadResult = false;
      speechRecognition = recognition;

      recognition.onresult = (event) => {
        let finals = "";
        let interims = "";
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const txt = res[0]?.transcript || "";
          if (res.isFinal) {
            finals += `${txt} `;
          } else {
            interims += txt;
          }
        }
        const combinedSpeech = `${finals} ${interims}`.trim().replace(/\s+/g, " ");
        if (combinedSpeech) webSpeechHadResult = true;
        if (input && !input.disabled) {
          const nextVal = preSpeechInputText
            ? combinedSpeech
              ? `${preSpeechInputText} ${combinedSpeech}`
              : preSpeechInputText
            : combinedSpeech;
          input.value = nextVal.slice(0, 300);
        }
      };

      recognition.onerror = (event) => {
        const errCode = event?.error || "";
        if (errCode === "aborted") return;
        isHoldingMic = false;
        isToggleListening = false;
        if (maxRecordTimer) {
          clearTimeout(maxRecordTimer);
          maxRecordTimer = null;
        }
        speechRecognition = null;
        audioFX?.setDucking(isPlayingQueue);
        updateMicButtonUI(false);

        if (errCode === "no-speech") {
          showToast("ไม่ได้ยินเสียงพูดชัดเจน กรุณาลองพูดใหม่อีกครั้ง");
        } else if (
          errCode === "network" ||
          errCode === "service-not-allowed" ||
          errCode === "language-not-supported"
        ) {
          useWebSpeechFallback = true;
          showToast("สลับเป็นโหมดถอดเสียงผ่าน Gemini Audio STT — กดพูดอีกครั้งได้เลย");
        } else if (errCode === "not-allowed" || errCode === "audio-capture") {
          showToast("ไม่สามารถเข้าถึงไมโครโฟนได้ กรุณาอนุญาตสิทธิ์ไมค์ในเบราว์เซอร์");
        } else {
          useWebSpeechFallback = true;
          showToast("ระบบถอดเสียงเบราว์เซอร์ขัดข้อง สลับเป็น Gemini Audio STT ให้แล้ว");
        }
      };

      recognition.onend = () => {
        const wasActive = speechRecognition === recognition;
        if (wasActive) {
          speechRecognition = null;
          isHoldingMic = false;
          isToggleListening = false;
          if (maxRecordTimer) {
            clearTimeout(maxRecordTimer);
            maxRecordTimer = null;
          }
          audioFX?.setDucking(isPlayingQueue);
          updateMicButtonUI(false);
          if (webSpeechHadResult) {
            _focusChatInputEnd();
            showToast("ถอดเสียงลงช่องแชทแล้ว — ตรวจสอบแล้วกด 'ส่งคำสั่ง' หรือ Enter");
          }
        }
      };

      recognition.start();
      maxRecordTimer = setTimeout(() => {
        if (isHoldingMic || isToggleListening) stopListeningNow();
      }, 20000);
      return true;
    } catch (_err) {
      useWebSpeechFallback = true;
      speechRecognition = null;
      return false;
    }
  }

  async function startPushToTalk() {
    if (isHoldingMic || isToggleListening || isTranscribingMic || !socket) return;
    if (currentState?.combat?.active && !_canMeActInCombat()) {
      showToast("ตอนนี้ยังลงมือในรอบนี้ไม่ได้ กรุณารอตาถัดไป");
      return;
    }
    const tq = currentState?.turn_queue || {};
    const myId = myPlayer?.id;
    const iAmHoldingOrQueued = Boolean(
      myId && (tq.owner_id === myId || (tq.items || []).some((it) => it.player_id === myId))
    );
    if (iAmHoldingOrQueued) {
      showToast("คำสั่งของคุณกำลังประมวลผลหรืออยู่ในคิวแล้ว กรุณารอสักครู่");
      return;
    }

    if (stopTailTimer) {
      clearTimeout(stopTailTimer);
      stopTailTimer = null;
    }
    isHoldingMic = true;
    updateMicButtonUI(false);
    audioFX?.setDucking(true);

    // Tier 1: Real-time Google Thai Web Speech API (streams straight to #chat-input)
    if (!useWebSpeechFallback && SpeechRecognitionCtor && startWebSpeechRecognition()) {
      return;
    }

    // Tier 2 Fallback: MediaRecorder -> Backend Gemini Multimodal Audio STT / Groq Whisper
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      isHoldingMic = false;
      audioFX?.setDucking(isPlayingQueue);
      updateMicButtonUI(false);
      showToast("เบราว์เซอร์นี้ไม่รองรับการอัดเสียง กรุณาพิมพ์ในช่องแชทแทน");
      return;
    }

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (!isHoldingMic && !isToggleListening) {
        mediaStream.getTracks().forEach((t) => t.stop());
        mediaStream = null;
        audioFX?.setDucking(isPlayingQueue);
        return;
      }

      const mime = pickSupportedMimeType();
      recordedMimeType = mime || "audio/webm";
      audioChunks = [];
      const recorderOpts = mime
        ? { mimeType: mime, audioBitsPerSecond: 64000 }
        : { audioBitsPerSecond: 64000 };
      mediaRecorder = new MediaRecorder(mediaStream, recorderOpts);

      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunks.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        if (mediaStream) {
          mediaStream.getTracks().forEach((t) => t.stop());
          mediaStream = null;
        }
        audioFX?.setDucking(isPlayingQueue);
        const blob = new Blob(audioChunks, { type: recordedMimeType });
        audioChunks = [];
        if (blob.size < 450) {
          isTranscribingMic = false;
          updateMicButtonUI(false);
          showToast("พูดนานกว่านี้อีกนิดนะครับ หรือใช้คลิกครั้งเดียวเพื่อเปิดไมค์ค้าง");
          return;
        }
        isTranscribingMic = true;
        updateMicButtonUI(false);
        const arrayBuf = await blob.arrayBuffer();
        socket.emit("mic:transcribe", {
          audio: arrayBuf,
          mime_type: blob.type || recordedMimeType,
        });
      };

      mediaRecorder.start(200);
      maxRecordTimer = setTimeout(() => {
        if (isHoldingMic || isToggleListening) stopListeningNow();
      }, 20000);
    } catch (err) {
      isHoldingMic = false;
      isToggleListening = false;
      isTranscribingMic = false;
      audioFX?.setDucking(isPlayingQueue);
      updateMicButtonUI(false);
      showToast(`ไม่สามารถเปิดไมโครโฟนได้: ${err.message}`);
    }
  }

  function stopListeningNow() {
    isHoldingMic = false;
    isToggleListening = false;
    if (maxRecordTimer) {
      clearTimeout(maxRecordTimer);
      maxRecordTimer = null;
    }
    if (stopTailTimer) {
      clearTimeout(stopTailTimer);
      stopTailTimer = null;
    }

    if (speechRecognition) {
      const activeRec = speechRecognition;
      // Delay ~200ms so Web Speech API finalizes the trailing Thai syllable
      stopTailTimer = setTimeout(() => {
        stopTailTimer = null;
        try {
          activeRec.stop();
        } catch (_err) {
          speechRecognition = null;
          audioFX?.setDucking(isPlayingQueue);
          updateMicButtonUI(false);
        }
      }, 200);
      updateMicButtonUI(false);
      return;
    }

    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      isTranscribingMic = true;
      updateMicButtonUI(false);
      // Capture trailing ~250ms so the final Thai syllable isn't clipped on key/mouse release
      stopTailTimer = setTimeout(() => {
        stopTailTimer = null;
        if (mediaRecorder && mediaRecorder.state !== "inactive") {
          mediaRecorder.stop();
        } else {
          isTranscribingMic = false;
          audioFX?.setDucking(isPlayingQueue);
          updateMicButtonUI(false);
        }
      }, 250);
    } else {
      isTranscribingMic = false;
      audioFX?.setDucking(isPlayingQueue);
      updateMicButtonUI(false);
    }
  }

  function handleMicPressStart() {
    if (isToggleListening) {
      stopListeningNow();
      return;
    }
    if (isHoldingMic || isTranscribingMic) return;
    micPressStartTime = Date.now();
    startPushToTalk();
  }

  function handleMicRelease() {
    if (!isHoldingMic) return;
    const elapsed = Date.now() - micPressStartTime;
    if (elapsed < 300) {
      // Quick click (<300ms): keep listening hands-free until clicked again
      isHoldingMic = false;
      isToggleListening = true;
      updateMicButtonUI(false);
      return;
    }
    stopListeningNow();
  }

  function readActiveSession() {
    try {
      const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.room_code || !parsed.player_token) return null;
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  function saveActiveSession(roomCode, playerName, roleId, playerToken) {
    if (!roomCode || !playerToken) return;
    try {
      localStorage.setItem(
        ACTIVE_SESSION_KEY,
        JSON.stringify({
          room_code: normalizeRoomCode(roomCode),
          player_name: playerName || "ผู้สืบสวน",
          role_id: roleId || selectedRoleId || "investigator",
          player_token: playerToken,
        })
      );
    } catch (_err) {
      // ignore storage quota errors
    }
  }

  function clearActiveSession() {
    try {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
    } catch (_err) {
      // ignore
    }
  }

  async function tryAutoReconnect() {
    const sess = readActiveSession();
    if (!sess) return;
    const normCode = normalizeRoomCode(sess.room_code);
    try {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(normCode)}/session?token=${encodeURIComponent(sess.player_token)}`
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data?.can_reconnect) {
        $("room-code").value = data.room_code;
        if (data.player_name) $("player-name").value = data.player_name;
        showToast(`พบห้องเดิม ${data.room_code} กำลังเชื่อมต่อกลับอัตโนมัติ...`);
        connectAndJoin(
          data.player_name || sess.player_name,
          data.room_code,
          data.role_id || sess.role_id,
          data.act || "A",
          { reconnectOnly: true }
        );
      } else {
        clearActiveSession();
        localStorage.removeItem(tokenStorageKey(normCode));
        if (!$("player-name").value.trim() && sess.player_name) {
          $("player-name").value = sess.player_name;
        }
        $("room-code").value = normCode;
        refreshRoomRoles(normCode);
      }
    } catch (_err) {
      // Keep lobby interactive if session check fails transiently
    }
  }

  function stopAllAudioAndMic() {
    if (activeAudioEl) {
      try {
        activeAudioEl.pause();
        activeAudioEl.src = "";
      } catch (_err) {
        // ignore
      }
      activeAudioEl = null;
    }
    audioQueue.length = 0;
    isPlayingQueue = false;
    if (activeSubtitleTimer) {
      clearTimeout(activeSubtitleTimer);
      activeSubtitleTimer = null;
    }
    if (pendingGapTimer) {
      clearTimeout(pendingGapTimer);
      pendingGapTimer = null;
    }
    activeSubtitleFinishFn = null;
    if (speechRecognition) {
      try {
        speechRecognition.abort();
      } catch (_err) {
        // ignore
      }
      speechRecognition = null;
    }
    if (isHoldingMic || isToggleListening) {
      isHoldingMic = false;
      isToggleListening = false;
    }
    if (maxRecordTimer) {
      clearTimeout(maxRecordTimer);
      maxRecordTimer = null;
    }
    if (typeof mediaRecorder !== "undefined" && mediaRecorder && mediaRecorder.state === "recording") {
      try {
        mediaRecorder.stop();
      } catch (_err) {
        // ignore
      }
    }
    audioFX?.setDucking(false);
    audioFX?.setCombatMode?.(false);
    updateMicButtonUI(false);
  }

  function leaveRoomToMenu() {
    const prevRoomCode = currentState?.room_code || normalizeRoomCode($("room-code").value);
    stopAllAudioAndMic();
    clearActiveSession();
    setGuidelineDrawerOpen(false);
    closeBoardExitConfirm();
    closeEvidenceModal();
    closeDeductionModal();
    privateWhispersState = { player_id: "", role_id: "", whispers: [] };
    deductionDraftAnswers = {};
    isBoardPingMode = false;
    lastSeenVoteId = "";
    if (boardPingExpiryTimer) {
      clearTimeout(boardPingExpiryTimer);
      boardPingExpiryTimer = null;
    }
    $("board-ping-mode-btn")?.classList.remove("is-active");
    $("board-ping-mode-btn")?.setAttribute("aria-pressed", "false");
    $("board-canvas-inner")?.classList.remove("ping-mode");
    $("party-vote-banner")?.classList.add("hidden");
    $("mobile-dot-board")?.classList.add("hidden");
    $("mobile-dot-party")?.classList.add("hidden");
    renderRoleWhisperCard();
    $("deduction-cta-bar")?.classList.add("hidden");
    $("ending-overlay")?.classList.add("hidden");
    $("dice-tray-overlay")?.classList.add("hidden");
    $("dice-panel")?.classList.add("hidden");
    $("combat-actions-bar")?.classList.add("hidden");
    document.querySelector(".topbar")?.classList.remove("mobile-drawer-open");
    $("mobile-topbar-toggle")?.setAttribute("aria-expanded", "false");

    const prevSocket = socket;
    socket = null;
    if (prevSocket) {
      try {
        if (prevSocket.connected) {
          prevSocket.emit("room:leave", {});
        }
        prevSocket.disconnect();
      } catch (_err) {
        // ignore
      }
    }

    myPlayer = null;
    currentState = null;
    renderedNpcSignature = "";
    renderedBoardAct = "";
    $("game-screen")?.classList.add("hidden");
    $("lobby-screen")?.classList.remove("hidden");
    if (prevRoomCode) {
      $("room-code").value = prevRoomCode;
      refreshRoomRoles(prevRoomCode);
    }
    loadActiveRooms();
    showToast("ออกจากห้องกลับสู่หน้าเมนูแล้ว");
  }

  function connectAndJoin(playerName, roomCode, roleId, startAct = selectedStartAct, opts = {}) {
    if (socket) socket.disconnect();
    const normCode = normalizeRoomCode(roomCode);
    const savedToken = localStorage.getItem(tokenStorageKey(normCode));
    const isReconnectOnly = Boolean(opts?.reconnectOnly);

    socket = io({
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1200,
    });

    socket.on("connect", () => {
      socket.emit("room:join", {
        player_name: playerName,
        room_code: normCode,
        role_id: roleId,
        player_token: savedToken || null,
        start_act: startAct || "A",
        reconnect_only: isReconnectOnly,
      });
    });

    socket.on("connect_error", () => {
      showToast("กำลังเชื่อมต่อเซิร์ฟเวอร์... หากเพิ่งเปิดบน Render อาจใช้เวลาสักครู่");
    });

    socket.on("room:join_error", (err) => {
      if (isReconnectOnly) {
        clearActiveSession();
        localStorage.removeItem(tokenStorageKey(normCode));
        refreshRoomRoles(normCode);
      }
      showToast(err.message || "ไม่สามารถเข้าห้องได้");
      takenRoles = err.taken_roles || [];
      if (scenarioMeta?.roles) renderRoles(scenarioMeta.roles);
      if (socket) {
        socket.disconnect();
        socket = null;
      }
    });

    socket.on("room:joined", (payload) => {
      myPlayer = payload.player;
      const effectiveToken = payload.player_token || savedToken;
      if (effectiveToken) {
        localStorage.setItem(tokenStorageKey(payload.state.room_code), effectiveToken);
        saveActiveSession(
          payload.state.room_code,
          payload.player?.name || playerName,
          payload.player?.role_id || roleId,
          effectiveToken
        );
      }
      if (payload.reconnected) {
        showToast(`เชื่อมต่อกลับเป็น ${payload.player.name} (${payload.player.role_name}) แล้ว`);
      }
      updateApiPill(payload.api_status);
      resetDossierTracking();
      setGuidelineDrawerOpen(false);
      closeBoardExitConfirm();
      $("lobby-screen").classList.add("hidden");
      $("game-screen").classList.remove("hidden");
      setMobileTab("play");

      const logEl = $("transcript-log");
      logEl.innerHTML = "";
      (payload.history || []).forEach((h) => {
        appendTranscriptLog(h.speaker, h.text, h.kind);
      });
      if (!payload.state?.started) {
        const joinedAct =
          payload.state?.act || String(payload.state?.current_scene || "A1")[0] || "A";
        $("subtitle-speaker").textContent = "ระบบ";
        $("subtitle-text").textContent =
          joinedAct === "A"
            ? "ยินดีต้อนรับสู่แฟ้มคดีบ้านหนองตาล กด 'เริ่มบทนำ ACT A' เพื่อเริ่มฟังเสียงบรรยายจากผู้ดำเนินเกม"
            : `ยินดีต้อนรับสู่แฟ้มคดี ACT ${joinedAct} กดปุ่ม 'เริ่มบท ACT ${joinedAct}' บนหน้าจอเพื่อเริ่มฟังเสียงบรรยาย`;
      }
      renderState(payload.state);
    });

    socket.on("room:state", (state) => {
      renderState(state);
    });

    socket.on("player:transcript", (msg) => {
      appendTranscriptLog(`${msg.speaker} (${msg.role_name})`, msg.text, "player");
    });

    socket.on("dm:audio", (ev) => {
      if (!ev.is_filler && ev.subtitle) {
        appendTranscriptLog(ev.character || "DM", ev.subtitle, ev.mode || "dialogue");
      }
      enqueueAudioEvent(ev);
    });

    socket.on("dm:thinking", (data) => {
      $("thinking-status").textContent = data.active ? data.stage || "กำลังคิด..." : "";
    });

    socket.on("mic:locked", (data) => {
      if (data.sid !== socket.id) {
        updateMicButtonUI(true, data.speaker_name);
      }
    });

    socket.on("mic:unlocked", () => {
      updateMicButtonUI(false);
    });

    socket.on("mic:denied", (data) => {
      if (isHoldingMic) {
        isHoldingMic = false;
        if (mediaRecorder && mediaRecorder.state !== "inactive") {
          mediaRecorder.stop();
        }
      }
      updateMicButtonUI(true, data.holder_name);
      showToast(`ไมค์ถูกใช้งานโดย ${data.holder_name} อยู่`);
    });

    socket.on("mic:transcript", (data) => {
      isTranscribingMic = false;
      const tq = currentState?.turn_queue || {};
      const myId = myPlayer?.id;
      const iAmHoldingOrQueued = Boolean(
        myId && (tq.owner_id === myId || (tq.items || []).some((it) => it.player_id === myId))
      );
      updateMicButtonUI(iAmHoldingOrQueued);

      if (!data?.ok) {
        if (data?.error) showToast(data.error);
        return;
      }
      const text = (data.text || "").trim();
      if (!text) return;

      const input = $("chat-input");
      if (input && !input.disabled) {
        const existing = input.value.trim();
        const combined = existing ? `${existing} ${text}` : text;
        input.value = combined.slice(0, 300);
        input.focus();
        const len = input.value.length;
        input.setSelectionRange(len, len);
      }
      showToast("ถอดเสียงลงช่องแชทแล้ว — ตรวจสอบแล้วกด 'ส่งคำสั่ง' หรือ Enter");
    });

    socket.on("dice:result", (roll) => {
      if (window.innerWidth <= 960 && activeMobileTab !== "play") {
        setMobileTab("play");
      }
      const isBypassed = Boolean(roll.bypassed || roll.d20 == null);
      const rollsArr = Array.isArray(roll.d20_rolls) && roll.d20_rolls.length ? roll.d20_rolls : (roll.d20 != null ? [roll.d20] : []);
      const rollPart =
        rollsArr.length > 1
          ? `2d20 (${rollsArr.join(", ")} → ${roll.d20})`
          : `D20 (${roll.d20})`;
      const modVal = Number(roll.modifier || 0);
      const modSign = modVal >= 0 ? `+${modVal}` : String(modVal);
      const bonusVal = Number(roll.bonus || 0);
      const reasons = Array.isArray(roll.bonus_reasons) ? roll.bonus_reasons.filter(Boolean) : [];
      const bonusPart =
        bonusVal > 0
          ? ` +${bonusVal}${reasons.length ? ` (${reasons.join(", ")})` : ""}`
          : "";

      const renderBannerAndLog = () => {
        const banner = $("dice-result-banner");
        if (banner) {
          banner.className = `dice-result-banner ${roll.tier || "full"}`;
          banner.innerHTML = "";

          const mainLine = document.createElement("div");
          mainLine.className = "dice-banner-main";
          mainLine.textContent = isBypassed
            ? `${roll.rolled_by || "ทีม"} ผ่านเงื่อนไขอัตโนมัติ (ไม่ต้องทอย) — ${roll.tier_label || "สำเร็จ"}`
            : `${roll.rolled_by} ทอย ${roll.stat}: ${rollPart} ${modSign}${bonusPart} = ${roll.total} / DC ${roll.dc} — ${roll.tier_label}`;
          banner.appendChild(mainLine);

          if (roll.consequence_th) {
            const consEl = document.createElement("div");
            consEl.className = "dice-banner-consequence";
            consEl.textContent = `ผลสืบเนื่อง: ${roll.consequence_th}`;
            banner.appendChild(consEl);
          }
          if (roll.can_retry_hint) {
            const retryEl = document.createElement("div");
            retryEl.className = "dice-banner-retry";
            retryEl.textContent = `ลองใหม่ได้: ${roll.can_retry_hint}`;
            banner.appendChild(retryEl);
          }
          banner.classList.remove("hidden");
        }

        const logMsg = isBypassed
          ? `${roll.rolled_by || "ทีม"} ผ่าน ${roll.title} อัตโนมัติ (ไม่ต้องทอย)${roll.consequence_th ? ` · ${roll.consequence_th}` : ""}`
          : `${roll.rolled_by} ทอย ${roll.title} ได้ ${roll.total} (${rollPart} ${modSign}${bonusPart}) vs DC ${roll.dc} — ${roll.tier_label}${roll.consequence_th ? ` · ${roll.consequence_th}` : ""}`;
        appendTranscriptLog("ผลทอย D20", logMsg, "hint");
      };

      if (isBypassed) {
        audioFX?.playSfx("dice_success");
        renderBannerAndLog();
        return;
      }

      const mathSummary = `${roll.stat}: ${rollPart} ${modSign}${bonusPart} = ${roll.total} vs DC ${roll.dc}`;
      playPhysicalDiceRoll(
        {
          actor: roll.rolled_by,
          title: roll.title,
          targetLabel: `${roll.stat} · DC ${roll.dc}`,
          d20: roll.d20,
          tier: roll.tier,
          tierLabel: roll.tier_label,
          mathText: mathSummary,
        },
        renderBannerAndLog
      );
    });

    socket.on("combat:sfx", (data) => {
      if (data?.sfx) audioFX?.playSfx(data.sfx);
    });

    socket.on("combat:roll", (data) => {
      const applyCombatRollVisuals = () => {
        if (data?.roll) {
          _renderCombatRollCard(data.roll, data.narration || "");
        }
        const ghostWrap = $("ghost-sprite-wrap");
        const fx = data?.visual_fx;
        if (ghostWrap && fx && fx !== "miss") {
          ghostWrap.classList.remove("fx-hit", "fx-soothe", "fx-lunge");
          void ghostWrap.offsetWidth;
          const cls = fx === "ghost_hit" ? "fx-hit" : fx === "ghost_soothe" ? "fx-soothe" : fx === "ghost_lunge" ? "fx-lunge" : "";
          if (cls) {
            ghostWrap.classList.add(cls);
            setTimeout(() => ghostWrap.classList.remove(cls), 650);
          }
        }
      };

      const roll = data?.roll;
      if (roll && roll.d20 != null && !roll.is_ghost) {
        if (window.innerWidth <= 960 && activeMobileTab !== "play") {
          setMobileTab("play");
        }
        const modSign = (roll.modifier || 0) >= 0 ? `+${roll.modifier || 0}` : String(roll.modifier || 0);
        const bonusStr = roll.bonus > 0 ? ` +โบนัส ${roll.bonus}` : "";
        const mathSummary = `${roll.action_label} [${roll.stat}]: D20(${roll.d20}) ${modSign}${bonusStr} = ${roll.total} vs ${roll.dc_label} ${roll.target_dc}`;
        playPhysicalDiceRoll(
          {
            actor: roll.actor,
            title: roll.action_label,
            targetLabel: `${roll.stat} · ${roll.dc_label} ${roll.target_dc}`,
            d20: roll.d20,
            tier: roll.tier,
            tierLabel: roll.tier_label,
            mathText: mathSummary,
          },
          applyCombatRollVisuals
        );
      } else {
        applyCombatRollVisuals();
      }
    });

    socket.on("room:act_changed", (payload) => {
      clearAudioQueue();
      setGuidelineDrawerOpen(false);
      closeBoardExitConfirm();
      $("dice-result-banner").classList.add("hidden");
      renderedNpcSignature = "";
      renderedBoardAct = "";
      document.querySelector('.stage-tab[data-view="scene"]')?.click();
      const actLabel = payload?.act || "B";
      const actMsgMap = {
        B: "เข้าสู่บทที่ 2 (ACT B): บ้านผู้ใหญ่บ้าน — ห้องรับแขกและโต๊ะแผนที่",
        C: "เข้าสู่บทที่ 3 (ACT C): บ้านดลและพื้นที่ชายสวน",
        D: "เข้าสู่บทที่ 4 (ACT D): แนวสวนกล้วยยามค่ำ",
        E: "เข้าสู่บทที่ 5 (ACT E): เรือนไม้ร้างท้ายสวนกล้วย",
        F: "เข้าสู่บทสุดท้าย (ACT F): ช่วงคลี่คลายคดีบ้านหนองตาล",
      };
      const msg = actMsgMap[actLabel] || `เข้าสู่ช่วง ACT ${actLabel} แล้ว`;
      appendTranscriptLog("ระบบ", msg, "system");
      showToast(`เข้าสู่ช่วง ACT ${actLabel} แล้ว`);
    });

    socket.on("room:reset_done", (payload) => {
      clearAudioQueue();
      resetDossierTracking();
      setGuidelineDrawerOpen(false);
      closeBoardExitConfirm();
      renderedNpcSignature = "";
      renderedBoardAct = "";
      const actLabel = payload?.act || "A";
      $("dice-result-banner").classList.add("hidden");
      $("subtitle-speaker").textContent = "ระบบ";
      $("subtitle-text").textContent =
        actLabel === "A"
          ? "เริ่มห้องใหม่แล้ว กด 'เริ่มบทนำ ACT A' เพื่อเริ่มต้น"
          : `เริ่มบท ACT ${actLabel} ใหม่แล้ว กดปุ่มเริ่มบทเพื่อดำเนินเรื่องต่อ`;
      const logEl = $("transcript-log");
      logEl.innerHTML = "";
      (payload.history || []).forEach((h) => {
        appendTranscriptLog(h.speaker, h.text, h.kind);
      });
      showToast(`รีเซ็ตห้องเพื่อเริ่ม ACT ${actLabel} ใหม่แล้ว`);
    });

    socket.on("dm:error", (err) => {
      const rollBtn = $("roll-dice-btn");
      if (rollBtn && currentState?.pending_check) {
        renderPendingCheckPanel(
          currentState,
          (currentState.players || []).find((p) => p.id === myPlayer?.id || p.sid === socket?.id)
        );
      } else if (rollBtn) {
        rollBtn.disabled = false;
      }
      showToast(err.message || "เกิดข้อผิดพลาด");
    });

    socket.on("system:notice", (data) => {
      if (data?.message) showToast(data.message);
    });

    socket.on("player:whispers", (payload) => {
      privateWhispersState = payload || { player_id: "", role_id: "", whispers: [] };
      const hasNew = (privateWhispersState.whispers || []).some((w) => w.is_new && !w.shared);
      if (hasNew && window.innerWidth <= 960 && activeMobileTab !== "party") {
        $("mobile-dot-party")?.classList.remove("hidden");
      }
      renderRoleWhisperCard();
    });

    socket.on("board:pinged", (ping) => {
      if (!ping) return;
      audioFX?.playSfx("map_ping");
      if (!currentState) return;
      const list = (currentState.board_pings || []).filter((p) => p.player_id !== ping.player_id);
      list.push(ping);
      currentState.board_pings = list;
      renderBoardPings(list);
      const onBoardDesktop = !$("board-view")?.classList.contains("hidden");
      if (window.innerWidth <= 960 && activeMobileTab !== "board") {
        $("mobile-dot-board")?.classList.remove("hidden");
      } else if (!onBoardDesktop && ping.player_id !== myPlayer?.public_id && ping.player_id !== myPlayer?.id) {
        showToast(`${ping.player_name} ปักหมุดนำทางบนแผนที่: ${ping.target_name}`);
      }
    });
  }

  const SVG_SPEAKER_ON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M15.54 8.46a5 5 0 0 1 0 7.07" /></svg>';
  const SVG_SPEAKER_OFF = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></svg>';
  const SVG_RAIN_ON = '<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" /><path d="M8 19v2" /><path d="M12 17v4" /><path d="M16 19v2" /></svg>';

  function syncAudioControlsUI() {
    const voiceSlider = $("voice-vol-slider");
    const voiceBtn = $("voice-mute-btn");
    const ambSlider = $("ambient-vol-slider");
    const ambBtn = $("ambient-mute-btn");

    if (voiceSlider) voiceSlider.value = String(Math.round(voiceVolume * 100));
    if (voiceBtn) {
      const mutedVoice = isMuted || voiceVolume <= 0;
      voiceBtn.innerHTML = `${mutedVoice ? SVG_SPEAKER_OFF : SVG_SPEAKER_ON}<span>เสียงพูด</span>`;
      voiceBtn.classList.toggle("muted", mutedVoice);
    }
    if (ambSlider) ambSlider.value = String(Math.round(ambientVolume * 100));
    if (ambBtn) {
      const ambOn = audioFX ? audioFX.ambientEnabled && ambientVolume > 0 : false;
      ambBtn.innerHTML = `${ambOn ? SVG_RAIN_ON : SVG_SPEAKER_OFF}<span>บรรยากาศ</span>`;
      ambBtn.classList.toggle("muted", !ambOn);
    }
  }

  function setupUIEvents() {
    syncAudioControlsUI();
    const playerNameInput = $("player-name");
    if (playerNameInput) {
      playerNameInput.value = "";
      window.addEventListener("pageshow", () => {
        playerNameInput.value = "";
      });
    }

    $("refresh-rooms-btn")?.addEventListener("click", () => {
      loadActiveRooms();
    });

    $("random-room-btn").addEventListener("click", () => {
      const num = Math.floor(10 + Math.random() * 89);
      $("room-code").value = `GHOST${num}`;
      refreshRoomRoles($("room-code").value);
    });

    $("room-code").addEventListener("input", (e) => {
      clearTimeout(roomLookupTimer);
      roomLookupTimer = setTimeout(() => refreshRoomRoles(e.target.value), 250);
    });

    $("join-form").addEventListener("submit", (e) => {
      e.preventDefault();
      unlockBrowserAudio();
      const playerName = $("player-name").value.trim() || "ผู้สืบสวน";
      const roomCode = $("room-code").value.trim() || "BANANA01";
      connectAndJoin(playerName, roomCode, selectedRoleId, selectedStartAct);
    });

    $("copy-room-btn").addEventListener("click", async () => {
      if (!currentState?.room_code) return;
      try {
        await navigator.clipboard.writeText(currentState.room_code);
        showToast(`คัดลอกรหัสห้อง ${currentState.room_code} แล้ว`);
      } catch (_err) {
        showToast(`รหัสห้องคือ ${currentState.room_code}`);
      }
    });

    $("start-game-btn").addEventListener("click", () => {
      unlockBrowserAudio();
      socket?.emit("game:start", {});
    });

    $("ambient-mute-btn")?.addEventListener("click", () => {
      unlockBrowserAudio();
      audioFX?.toggleAmbient();
      syncAudioControlsUI();
    });

    $("ambient-vol-slider")?.addEventListener("input", (e) => {
      unlockBrowserAudio();
      ambientVolume = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      localStorage.setItem("ai_dm_ambient_vol", String(ambientVolume));
      if (audioFX) {
        if (ambientVolume > 0 && !audioFX.ambientEnabled) audioFX.setAmbientEnabled(true);
        audioFX.setAmbientVolume(ambientVolume);
        audioFX.setSfxVolume(Math.min(1, ambientVolume + 0.1));
      }
      syncAudioControlsUI();
    });

    $("voice-mute-btn")?.addEventListener("click", () => {
      isMuted = !isMuted;
      if (activeAudioEl) {
        activeAudioEl.volume = isMuted ? 0 : voiceVolume;
      }
      syncAudioControlsUI();
    });

    $("voice-vol-slider")?.addEventListener("input", (e) => {
      voiceVolume = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      localStorage.setItem("ai_dm_voice_vol", String(voiceVolume));
      if (voiceVolume > 0 && isMuted) isMuted = false;
      if (activeAudioEl) {
        activeAudioEl.volume = isMuted ? 0 : voiceVolume;
      }
      syncAudioControlsUI();
    });

    $("demo-combat-btn").addEventListener("click", () => {
      unlockBrowserAudio();
      document.querySelector('.stage-tab[data-view="scene"]')?.click();
      socket?.emit("combat:start_demo", {});
    });

    $("reset-room-btn").addEventListener("click", () => {
      socket?.emit("room:reset", {});
    });

    $("leave-room-btn")?.addEventListener("click", () => {
      leaveRoomToMenu();
    });

    $("ending-menu-btn")?.addEventListener("click", () => {
      leaveRoomToMenu();
    });

    $("ending-next-act-btn")?.addEventListener("click", () => {
      unlockBrowserAudio();
      document.querySelector('.stage-tab[data-view="scene"]')?.click();
      const targetAct = $("ending-next-act-btn")?.dataset.targetAct || "B";
      socket?.emit("room:advance_act", { act: targetAct });
    });

    $("subtitle-box")?.addEventListener("click", () => {
      if (typeof activeSubtitleFinishFn === "function" && !activeAudioEl && audioQueue.length > 0) {
        activeSubtitleFinishFn();
      }
    });

    $("ending-reset-btn").addEventListener("click", () => {
      const curAct = currentState?.act || "A";
      socket?.emit("room:reset", { act: curAct });
    });

    $("ending-restart-a-btn")?.addEventListener("click", () => {
      socket?.emit("room:reset", { act: "A" });
    });

    $("roll-dice-btn").addEventListener("click", () => {
      const btn = $("roll-dice-btn");
      if (btn) btn.disabled = true;
      audioFX?.playSfx("dice_roll");
      socket?.emit("dice:roll", {});
    });

    $("dice-focus-btn")?.addEventListener("click", () => {
      socket?.emit("dice:prep", { action: "toggle_focus" });
    });

    $("dice-assist-btn")?.addEventListener("click", () => {
      socket?.emit("dice:prep", { action: "assist", mode: "advantage" });
    });

    $("dice-tray-close-btn")?.addEventListener("click", () => {
      if (!isDiceRolling) $("dice-tray-overlay")?.classList.add("hidden");
    });

    $("dice-tray-overlay")?.addEventListener("click", (e) => {
      if (e.target === $("dice-tray-overlay") && !isDiceRolling) {
        $("dice-tray-overlay")?.classList.add("hidden");
      }
    });

    document.querySelectorAll(".combat-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const actionId = btn.dataset.action;
        if (!actionId || !socket) return;
        socket.emit("combat:action", { action_id: actionId });
      });
    });

    $("chat-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (speechRecognition) {
        try {
          speechRecognition.abort();
        } catch (_err) {
          // ignore
        }
        speechRecognition = null;
      }
      if (isHoldingMic || isToggleListening) {
        isHoldingMic = false;
        isToggleListening = false;
        if (maxRecordTimer) {
          clearTimeout(maxRecordTimer);
          maxRecordTimer = null;
        }
        audioFX?.setDucking(isPlayingQueue);
        updateMicButtonUI(false);
      }
      const input = $("chat-input");
      const val = input.value.trim();
      if (!val) return;
      input.value = "";
      sendTextMessage(val);
    });

    document.querySelectorAll(".stage-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const view = tab.dataset.view;
        document.querySelectorAll(".stage-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        $("scene-view").classList.toggle("hidden", view !== "scene");
        $("board-view").classList.toggle("hidden", view !== "board");
      });
    });

    document.querySelectorAll(".journal-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.tab;
        document.querySelectorAll(".journal-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        document.querySelectorAll(".journal-pane").forEach((pane) => {
          pane.classList.toggle("active", pane.id === `tab-${target}`);
        });
      });
    });

    document.querySelectorAll(".dossier-subtab").forEach((btn) => {
      btn.addEventListener("click", () => setDossierSubtab(btn.dataset.subtab));
    });

    document.querySelectorAll("#clue-filter-chips .clue-filter-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        activeClueCategory = chip.dataset.cat || "all";
        renderCluesDossier(currentState?.clues_found || [], currentState?.act || "A");
      });
    });

    $("clue-search-input")?.addEventListener("input", (e) => {
      clueSearchQuery = e.target.value || "";
      renderCluesDossier(currentState?.clues_found || [], currentState?.act || "A");
    });

    $("clue-expand-all-btn")?.addEventListener("click", () => {
      cluesExpandAll = !cluesExpandAll;
      collapsedClueIds.clear();
      if (!cluesExpandAll) expandedClueIds.clear();
      renderCluesDossier(currentState?.clues_found || [], currentState?.act || "A");
    });

    document.querySelectorAll(".mobile-nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => setMobileTab(btn.dataset.mobileTab));
    });

    $("mobile-topbar-toggle")?.addEventListener("click", () => {
      const topbar = document.querySelector(".topbar");
      if (!topbar) return;
      const open = topbar.classList.toggle("mobile-drawer-open");
      $("mobile-topbar-toggle")?.setAttribute("aria-expanded", open ? "true" : "false");
    });

    $("guideline-toggle-btn")?.addEventListener("click", () => {
      setGuidelineDrawerOpen(!isGuidelineDrawerOpen);
    });

    $("guideline-close-btn")?.addEventListener("click", () => {
      setGuidelineDrawerOpen(false);
    });

    document.addEventListener("click", (e) => {
      if (!isGuidelineDrawerOpen) return;
      const banner = $("guideline-banner");
      if (banner && !banner.contains(e.target)) {
        setGuidelineDrawerOpen(false);
      }
    });

    $("exit-confirm-cancel-btn")?.addEventListener("click", () => {
      closeBoardExitConfirm();
    });

    $("exit-confirm-proceed-btn")?.addEventListener("click", () => {
      const target = pendingBoardExitNode;
      closeBoardExitConfirm();
      if (target && socket && target.unlocked) {
        socket.emit("board:move", { node_id: target.id });
      }
    });

    $("exit-confirm-modal")?.addEventListener("click", (e) => {
      if (e.target === $("exit-confirm-modal")) {
        closeBoardExitConfirm();
      }
    });

    $("evidence-close-btn")?.addEventListener("click", closeEvidenceModal);
    $("evidence-modal")?.addEventListener("click", (e) => {
      if (e.target === $("evidence-modal")) closeEvidenceModal();
    });
    $("evidence-present-btn")?.addEventListener("click", () => {
      if (!socket || !activeEvidenceItemId) return;
      const question = ($("evidence-question-input")?.value || "").trim();
      socket.emit("evidence:present", {
        item_id: activeEvidenceItemId,
        question,
      });
      closeEvidenceModal();
    });

    $("deduction-close-btn")?.addEventListener("click", closeDeductionModal);
    $("deduction-modal")?.addEventListener("click", (e) => {
      if (e.target === $("deduction-modal")) closeDeductionModal();
    });
    $("deduction-submit-btn")?.addEventListener("click", () => submitDeductionForm(false));
    $("deduction-submit-close-btn")?.addEventListener("click", () => submitDeductionForm(true));

    $("board-ping-mode-btn")?.addEventListener("click", () => {
      isBoardPingMode = !isBoardPingMode;
      const btn = $("board-ping-mode-btn");
      btn?.classList.toggle("is-active", isBoardPingMode);
      btn?.setAttribute("aria-pressed", isBoardPingMode ? "true" : "false");
      $("board-canvas-inner")?.classList.toggle("ping-mode", isBoardPingMode);
      showToast(isBoardPingMode ? "แตะจุดไหนก็ได้บนแผนที่เพื่อปักหมุดชวนเพื่อน" : "ปิดโหมดปักหมุดอิสระแล้ว");
    });

    const _emitCanvasPing = (e) => {
      const canvas = $("board-canvas-inner");
      if (!canvas || !socket) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = Math.max(4, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100));
      const y = Math.max(4, Math.min(96, ((e.clientY - rect.top) / rect.height) * 100));
      socket.emit("board:ping", { x, y });
    };

    $("board-canvas-inner")?.addEventListener("click", (e) => {
      if (!isBoardPingMode) return;
      if (e.target.closest(".board-node-btn")) return;
      _emitCanvasPing(e);
    });

    $("board-canvas-inner")?.addEventListener("contextmenu", (e) => {
      if (e.target.closest(".board-node-btn")) return;
      e.preventDefault();
      _emitCanvasPing(e);
    });

    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (isGuidelineDrawerOpen) setGuidelineDrawerOpen(false);
        if (pendingBoardExitNode) closeBoardExitConfirm();
        if (!$("evidence-modal")?.classList.contains("hidden")) closeEvidenceModal();
        if (!$("deduction-modal")?.classList.contains("hidden")) closeDeductionModal();
      }
    });

    const pttBtn = $("ptt-btn");
    pttBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      handleMicPressStart();
    });
    window.addEventListener("pointerup", () => handleMicRelease());
    window.addEventListener("pointercancel", () => handleMicRelease());

    window.addEventListener("keydown", (e) => {
      if (e.code !== "Space" || e.repeat) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if ($("game-screen").classList.contains("hidden")) return;
      if (currentState?.combat?.active && !_canMeActInCombat()) return;
      e.preventDefault();
      handleMicPressStart();
    });
    window.addEventListener("keyup", (e) => {
      if (e.code === "Space") handleMicRelease();
    });
  }

  setupUIEvents();
  loadScenarioMeta();
})();
