(function () {
  "use strict";

  const STORAGE_KEY = "sync-hub-local-state-v1";
  const ONBOARDING_KEY = "custom-calendar-onboarding-dismissed-v1";
  const GUIDE_STEP_KEY = "custom-calendar-guide-step-v1";
  const CALENDAR_RECORDS_KEY = "sync-hub-course-calendar-v1";
  const GOOGLE_PROFILE_KEY = "sync-hub-google-profile-v1";
  const BACKUP_FORMAT = "custom-calendar-local-backup";
  const BACKUP_VERSION = 1;
  const DAY_NAMES = ["一", "二", "三", "四", "五", "六", "日"];
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const RECENT_CONTACTS_KEY = "sync-hub-recent-classmates-v1";
  const SEARCH_DELAY = 350;
  const MAX_SEARCH_RESULTS = 24;
  const HOUR_START = 8;
  const HOUR_END = 20;
  const HOUR_HEIGHT = 64;
  const SECOND_MS = 1000;
  const AVAILABILITY_DAYS = 30;
  const AVAILABILITY_START = "08:25";
  const AVAILABILITY_END = "16:55";
  const MAX_MEETING_MINUTES = clockMinutes(AVAILABILITY_END) - clockMinutes(AVAILABILITY_START);
  let visibleStartHour = HOUR_START;
  let visibleEndHour = HOUR_END;

  const elements = {
    calendarGrid: document.getElementById("calendarGrid"),
    weekLabel: document.getElementById("weekLabel"),
    weekSubheading: document.getElementById("weekSubheading"),
    previousWeekBtn: document.getElementById("previousWeekBtn"),
    nextWeekBtn: document.getElementById("nextWeekBtn"),
    thisWeekBtn: document.getElementById("thisWeekBtn"),
    refreshBusyBtn: document.getElementById("refreshBusyBtn"),
    sourceNotice: document.getElementById("sourceNotice"),
    sourceNoticeText: document.querySelector("#sourceNotice p"),
    demoBadge: document.getElementById("demoBadge"),
    summaryCourseCount: document.getElementById("summaryCourseCount"),
    summarySource: document.getElementById("summarySource"),
    summaryGoogleState: document.getElementById("summaryGoogleState"),
    summarySyncTime: document.getElementById("summarySyncTime"),
    summarySyncCaption: document.getElementById("summarySyncCaption"),
    oneCampusStatus: document.getElementById("oneCampusStatus"),
    oneCampusIndicator: document.getElementById("oneCampusIndicator"),
    calendarStatus: document.getElementById("calendarStatus"),
    calendarIndicator: document.getElementById("calendarIndicator"),
    syncStatePill: document.getElementById("syncStatePill"),
    syncCalendarBtn: document.getElementById("syncCalendarBtn"),
    syncFootnote: document.getElementById("syncFootnote"),
    todayLabel: document.getElementById("todayLabel"),
    sidebarGoogleDot: document.getElementById("sidebarGoogleDot"),
    settingsCampusState: document.getElementById("settingsCampusState"),
    campusSetupNote: document.getElementById("campusSetupNote"),
    settingsGoogleState: document.getElementById("settingsGoogleState"),
    googleSetupNote: document.getElementById("googleSetupNote"),
    disconnectGoogleBtn: document.getElementById("disconnectGoogleBtn"),
    contactSearchForm: document.getElementById("contactSearchForm"),
    contactSearchInput: document.getElementById("contactSearchInput"),
    contactSearchButton: document.getElementById("contactSearchButton"),
    searchConnectGoogleBtn: document.getElementById("searchConnectGoogleBtn"),
    searchPermissionStatus: document.getElementById("searchPermissionStatus"),
    contactSearchStatus: document.getElementById("contactSearchStatus"),
    contactResults: document.getElementById("contactResults"),
    selectedPeople: document.getElementById("selectedPeople"),
    meetingDuration: document.getElementById("meetingDuration"),
    customDurationField: document.getElementById("customDurationField"),
    customDuration: document.getElementById("customDuration"),
    findSlotsBtn: document.getElementById("findSlotsBtn"),
    availabilityFeedback: document.getElementById("availabilityFeedback"),
    slotResults: document.getElementById("slotResults"),
    slotCount: document.getElementById("slotCount"),
    toast: document.getElementById("toast"),
    syncHistory: document.getElementById("syncHistory"),
    exportBackupBtn: document.getElementById("exportBackupBtn"),
    chooseRestoreBtn: document.getElementById("chooseRestoreBtn"),
    restoreBackupInput: document.getElementById("restoreBackupInput"),
    restorePreview: document.getElementById("restorePreview"),
    restoreActions: document.getElementById("restoreActions"),
    confirmRestoreBtn: document.getElementById("confirmRestoreBtn"),
    cancelRestoreBtn: document.getElementById("cancelRestoreBtn")
  };

  const emptySnapshot = { source: "尚未匯入", completeSnapshot: false, courses: [] };

  let stored = loadStoredState();
  let snapshot = snapshotForDisplay(stored.snapshot);
  let history = Array.isArray(stored.history) ? stored.history.slice(0, 8) : [];
  let importReceipts = Array.isArray(stored.importReceipts) ? stored.importReceipts.slice(0, 30) : [];
  let lastSyncAt = stored.lastSyncAt || "";
  let weekOffset = 0;
  let selectedContacts = [];
  let searchedContacts = [];
  let searchTimer = 0;
  let searchRevision = 0;
  let searchController = null;
  let composingName = false;
  const searchIssues = {};
  let recentContactsMemory = { owner: "", candidates: [] };
  let availabilityRevision = 0;
  const initialSlotResults = elements.slotResults.innerHTML;
  let googleBusyByDate = {};
  let googleBusyFetchedAt = "";
  let toastTimer = 0;
  let working = false;
  let workKind = "";
  let pendingRestore = null;
  let restoreRevision = 0;
  let noticeDismissed = false;
  const IMPORT_PROTOCOL = 2;
  let lastImportFailure = null;
  let googleConnectionError = "";
  let allowBasicGoogle = false;
  let availableSlots = [];
  let eventDraft = null;
  let guideStep = 0;
  const guideTitles = ["把課表和空檔放在一起", "連結 Google 帳戶", "安裝 OneCampus 小工具", "匯入學校課表", "開始使用客製曆"];
  const campusCommunication = { state: "unknown", version: "", lastReply: 0, lastCheck: 0, nonce: "", timer: 0 };
  const OFFICIAL_ORIGIN = "https://beckwei-20110531.github.io";

  function updateStatusDot(id, state) {
    document.getElementById(id).dataset.state = state;
  }

  function renderProfile(profile, connected) {
    const name = profile?.email ? (profile.name || "Google 使用者") : "訪客";
    const domain = String(profile?.email || "").split("@")[1]?.toLowerCase();
    document.getElementById("profileName").textContent = name;
    document.getElementById("profileInitial").textContent = Array.from(name)[0] || "訪";
    document.getElementById("profileOrganization").textContent = profile?.email
      ? (domain && !["gmail.com", "googlemail.com"].includes(domain) ? domain : "Google 帳戶")
      : "尚未連結帳戶";
    const photo = document.getElementById("profilePhoto");
    let url = "";
    try {
      const source = new URL(profile?.picture || "");
      if (connected && source.protocol === "https:" && (source.hostname === "googleusercontent.com" ||
          source.hostname.endsWith(".googleusercontent.com"))) url = source.href;
    } catch (error) { /* Use the profile initial when no trusted photo is supplied. */ }
    if (url && photo.getAttribute("src") !== url) {
      photo.hidden = false;
      photo.src = url;
    } else if (!url) {
      photo.hidden = true;
      photo.removeAttribute("src");
    }
  }

  function googleStatus(profile, state) {
    if (workKind === "connect" && !state.connected) return { tone: "unknown", label: "授權中" };
    if (state.problem === "revoked") return { tone: "error", label: "授權失效" };
    if (state.problem === "network" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      return { tone: "error", label: "連線異常" };
    }
    if (state.connected) {
      if (state.complete === false || state.canSync === false || state.canReadBusy === false || !state.calendar) return { tone: "warning", label: "部分授權" };
      return { tone: "connected", label: "已連線" };
    }
    if (googleConnectionError) return { tone: "error", label: "連線失敗" };
    return profile?.email ? { tone: "warning", label: "需要授權" } : { tone: "error", label: "尚未連結" };
  }

  function renderCampusCommunication() {
    const { state, version, lastReply } = campusCommunication;
    const labels = { unknown: "未確認", checking: "檢查中", connected: "可通訊", incompatible: "版本待確認", failed: "通訊失敗" };
    const tones = { unknown: "unknown", checking: "warning", connected: "connected", incompatible: "warning", failed: "error" };
    const label = labels[state];
    updateStatusDot("sidebarCampusDot", tones[state]);
    document.getElementById("sidebarCampusState").textContent = label;
    document.getElementById("guideCampusState").textContent = "小工具：" + label + (version ? " · v" + version : "");
    document.getElementById("campusCommunicationDetail").textContent = state === "unknown"
      ? "尚未確認小工具是否已安裝或有網站存取權。安裝新版後請重新整理此頁。"
      : "小工具通訊：" + label + (version ? " · v" + version : "") +
        (lastReply ? " · 上次回覆 " + new Date(lastReply).toLocaleTimeString("zh-TW", { hour12: false }) : "") +
        (state === "failed" ? "。請確認小工具啟用、網站存取權及重新整理後重試。" : "");
    document.getElementById("checkCampusStatusBtn").disabled = state === "checking";
    document.getElementById("guideCheckCampus").disabled = state === "checking";
  }

  function checkCampusCommunication(force = false) {
    if (window.location?.origin !== OFFICIAL_ORIGIN || typeof window.crypto?.getRandomValues !== "function") return;
    if (campusCommunication.nonce || Date.now() - campusCommunication.lastCheck < (force ? 1000 : 15000)) return;
    campusCommunication.lastCheck = Date.now();
    campusCommunication.state = "checking";
    campusCommunication.nonce = Array.from(window.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
    renderCampusCommunication();
    window.postMessage({ type: "custom-calendar:extension-ping", nonce: campusCommunication.nonce }, OFFICIAL_ORIGIN);
    campusCommunication.timer = window.setTimeout(() => {
      campusCommunication.nonce = "";
      campusCommunication.state = campusCommunication.lastReply ? "failed" : "unknown";
      renderCampusCommunication();
    }, 3500);
  }

  function handleCampusReply(event) {
    const reply = event.data;
    if (event.source !== window || event.origin !== OFFICIAL_ORIGIN ||
        reply?.type !== "custom-calendar:extension-pong" || !campusCommunication.nonce ||
        reply.nonce !== campusCommunication.nonce || !/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(reply.version || "")) return;
    window.clearTimeout(campusCommunication.timer);
    campusCommunication.nonce = "";
    campusCommunication.lastReply = Date.now();
    campusCommunication.version = reply.version;
    campusCommunication.state = reply.protocol === 1 ? "connected" : "incompatible";
    renderCampusCommunication();
  }

  function renderGuideState(status, imported, ready) {
    document.getElementById("guideGoogleState").textContent = status.label;
    const connect = document.getElementById("guideConnectGoogle");
    connect.disabled = working || status.tone === "connected";
    const failure = lastImportFailure || (importReceipts[0]?.error ? importReceipts[0] : null);
    document.getElementById("guideImportState").textContent = failure
      ? "最近匯入未完成：" + failure.error + (imported ? "。原有 " + snapshot.courses.length + " 筆課程仍保留。" : "")
      : imported ? "已保存 " + snapshot.courses.length + " 筆課程，可以開始使用。" : "尚未匯入課表";
    document.getElementById("guideSyncCalendar").disabled = working || !ready;
    document.getElementById("guideSyncNote").textContent = ready ? "已可同步到專屬日曆。" : "匯入有效課表並連結 Google 後即可選擇同步。";
  }

  function refreshStoredSchedule() {
    const latest = loadStoredState();
    stored = latest;
    snapshot = snapshotForDisplay(latest.snapshot);
    history = Array.isArray(latest.history) ? latest.history.slice(0, 8) : [];
    importReceipts = Array.isArray(latest.importReceipts) ? latest.importReceipts.slice(0, 30) : [];
    lastSyncAt = latest.lastSyncAt || "";
  }

  function loadStoredState() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (error) {
      return {};
    }
  }

  function persistState() {
    let previousValue = null;
    try {
      previousValue = localStorage.getItem(STORAGE_KEY);
      const output = JSON.stringify({ snapshot, history, lastSyncAt, importReceipts });
      localStorage.setItem(STORAGE_KEY, output);
      const storedValue = localStorage.getItem(STORAGE_KEY);
      if (storedValue !== output) throw new Error("瀏覽器未確認寫入資料。");
      return { ok: true };
    } catch (error) {
      try {
        if (previousValue === null) localStorage.removeItem(STORAGE_KEY);
        else localStorage.setItem(STORAGE_KEY, previousValue);
      } catch (restoreError) {
        // The original storage value could not be restored; retain the primary error below.
      }
      showToast("瀏覽器無法保存資料，請檢查本機儲存空間。", true);
      return { ok: false, error: error.message || "localStorage 保存失敗。" };
    }
  }

  function loadExtensionVersion() {
    const target = document.getElementById("extensionVersion");
    if (!target || !window.fetch) return;
    fetch("./downloads/extension-version.json", { cache: "no-store" })
      .then(function (response) {
        if (!response.ok) throw new Error("版本資訊尚未建立。");
        return response.json();
      })
      .then(function (info) {
        if (!info || !info.version || !info.sha256 || info.verified !== true) throw new Error("ZIP 版本驗證資訊不完整。");
        const builtAt = info.builtAt ? new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(info.builtAt)) : "未知";
        target.textContent = "最新下載版本 v" + info.version + " · " + builtAt + " · SHA-256 " + info.sha256.slice(0, 12) + "…（發布檔已驗證）。";
      })
      .catch(function () {
        target.textContent = "暫時無法確認最新 ZIP 版本，請檢查網路後重新整理頁面。";
      });
  }

  function snapshotForDisplay(saved) {
    return saved && saved.source !== "示範課表" && Array.isArray(saved.courses) ? saved : emptySnapshot;
  }

  function hasImportedSchedule() {
    return snapshot.courses.length > 0 && snapshot.source !== "尚未匯入";
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function taipeiDateString(date) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);
    const values = {};
    for (const part of parts) {
      if (part.type !== "literal") values[part.type] = part.value;
    }
    return values.year + "-" + values.month + "-" + values.day;
  }

  function dateAtNoon(dateString) {
    return new Date(dateString + "T12:00:00+08:00");
  }

  function addDays(dateString, amount) {
    const parts = dateString.split("-").map(Number);
    const next = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + amount, 12));
    return next.toISOString().slice(0, 10);
  }

  function weekdayNumber(dateString) {
    const parts = dateString.split("-").map(Number);
    const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
    return day === 0 ? 7 : day;
  }

  function dateLabel(dateString, includeYear) {
    return new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      year: includeYear ? "numeric" : undefined
    }).format(dateAtNoon(dateString));
  }

  function startOfCurrentWeek() {
    const current = taipeiDateString(new Date());
    return addDays(current, 1 - weekdayNumber(current) + weekOffset * 7);
  }

  function clockMinutes(clock) {
    const parts = String(clock || "").split(":").map(Number);
    return parts[0] * 60 + parts[1];
  }

  function currentWeekDates() {
    const first = startOfCurrentWeek();
    return Array.from({ length: 5 }, function (_, index) {
      return addDays(first, index);
    });
  }

  function classOccursOn(course, dateString) {
    if (course.date) return course.date === dateString;
    if (snapshot.hideUndatedOneCampus) return false;
    if (course.weekday !== weekdayNumber(dateString)) return false;
    if ((snapshot.exceptions || []).some(function (exception) {
      return exception.sourceId === course.sourceId && exception.date === dateString;
    })) return false;
    if (snapshot.termStart && dateString < snapshot.termStart) return false;
    if (snapshot.termEnd && dateString > snapshot.termEnd) return false;
    return true;
  }

  function coursesForDate(dateString) {
    const courses = snapshot.courses.filter(function (course) {
      return classOccursOn(course, dateString);
    });
    for (const exception of (snapshot.exceptions || [])) {
      if (exception.date === dateString && exception.replacement) courses.push(exception.replacement);
    }
    return window.OneCampusData.mergeConsecutiveCourses(courses).map(group => group.course);
  }

  function currentWeekRangeLabel(dates) {
    const first = dateAtNoon(dates[0]);
    const lastDate = dates[dates.length - 1];
    const last = dateAtNoon(lastDate);
    const sameYear = first.getUTCFullYear() === last.getUTCFullYear();
    if (sameYear) {
      const startLabel = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "short", day: "numeric" }).format(first);
      const endLabel = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "short", day: "numeric" }).format(last);
      return startLabel + " – " + endLabel;
    }
    return dateLabel(dates[0], true) + " – " + dateLabel(lastDate, true);
  }

  function renderCalendar() {
    const dates = currentWeekDates();
    const coursesByDate = Object.fromEntries(dates.map(date => [date, coursesForDate(date)]));
    const scheduledCourses = Object.values(coursesByDate).flat();
    const now = new Date();
    const today = taipeiDateString(now);
    const currentMinute = clockMinutesInTaipei(now);
    const starts = scheduledCourses.map(function (course) { return clockMinutes(course.start); });
    const ends = scheduledCourses.map(function (course) { return clockMinutes(course.end); });
    for (const dateString of dates) {
      for (const busy of (googleBusyByDate[dateString] || [])) {
        starts.push(busy.start);
        ends.push(busy.end);
      }
    }
    if (starts.length) visibleStartHour = Math.min(HOUR_START, Math.floor(Math.min.apply(null, starts) / 60));
    else visibleStartHour = HOUR_START;
    if (ends.length) visibleEndHour = Math.max(HOUR_END, Math.ceil(Math.max.apply(null, ends) / 60));
    else visibleEndHour = HOUR_END;

    elements.weekLabel.textContent = currentWeekRangeLabel(dates);
    elements.calendarGrid.innerHTML =
      '<div class="calendar-headers"><span class="calendar-corner"></span>' +
      dates.map(function (dateString) {
        const isToday = dateString === today;
        return '<div class="calendar-day-head' + (isToday ? " today" : "") + '"' + (isToday ? ' aria-current="date"' : '') + '>' +
          '<span>週' + DAY_NAMES[weekdayNumber(dateString) - 1] + '</span>' +
          '<strong>' + dateString.slice(8, 10) + '</strong></div>';
      }).join("") +
      '</div><div class="calendar-body" style="--track-height:' + ((visibleEndHour - visibleStartHour) * HOUR_HEIGHT) + 'px">' + renderTimeAxis() +
      dates.map(date => renderDayTrack(date, coursesByDate[date], date === today ? currentMinute : -1)).join("") + '</div>';

    const count = scheduledCourses.length;
    const busyLoaded = dates.every(function (dateString) {
      return Object.prototype.hasOwnProperty.call(googleBusyByDate, dateString);
    });
    elements.summaryCourseCount.textContent = String(count);
    const weekRead = hasVerifiedTermCoverage(snapshot) && dates[0] <= snapshot.termEnd && dates[4] >= snapshot.termStart;
    elements.weekSubheading.textContent = count
      ? "顯示週共 " + count + " 堂課 · " + (busyLoaded
        ? "Google 忙碌時段已載入" + (googleBusyFetchedAt ? " · " + new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(googleBusyFetchedAt)) : "")
        : "可更新 Google 忙碌時段")
      : (weekRead ? "這週已確認沒有課程" : "這週沒有已匯入的課程，是否為空白週尚待確認") +
        (busyLoaded ? " · Google 忙碌時段已載入" : "");
  }

  function renderTimeAxis() {
    const labels = [];
    for (let hour = visibleStartHour; hour <= visibleEndHour; hour += 1) {
      const text = String(hour).padStart(2, "0") + ":00";
      labels.push('<span class="time-label" style="top:' + (hour - visibleStartHour) * HOUR_HEIGHT + 'px">' + text + '</span>');
    }
    return '<div class="time-axis" style="height:var(--track-height)">' + labels.join("") + '</div>';
  }

  function renderDayTrack(dateString, courses, currentMinute) {
    const busyEvents = (googleBusyByDate[dateString] || []).map(function (busy) {
      const top = ((busy.start - visibleStartHour * 60) / 60) * HOUR_HEIGHT + 1;
      const height = Math.max(6, ((busy.end - busy.start) / 60) * HOUR_HEIGHT - 2);
      return '<div class="google-busy-slot" style="top:' + top + 'px;height:' + height +
        'px" title="Google 忙碌時段 ' + formatClock(busy.start) + '–' + formatClock(busy.end) +
        '" aria-label="Google 忙碌時段 ' + formatClock(busy.start) + ' 至 ' + formatClock(busy.end) + '"></div>';
    }).join("");
    const placements = [];
    let lanes = [], groupStart = 0;
    function finishGroup(endIndex) {
      for (let i = groupStart; i < endIndex; i++) placements[i].width = 100 / lanes.length;
    }
    courses.forEach(function (course, index) {
      const start = clockMinutes(course.start);
      if (lanes.length && lanes.every(end => end <= start)) {
        finishGroup(index);
        groupStart = index;
        lanes = [];
      }
      const lane = lanes.findIndex(function (end) { return end <= start; });
      const position = lane === -1 ? lanes.length : lane;
      lanes[position] = clockMinutes(course.end);
      placements.push({ lane: position });
    });
    finishGroup(courses.length);
    const events = courses.map(function (course, index) {
      const start = clockMinutes(course.start);
      const end = clockMinutes(course.end);
      const visibleStart = Math.max(start, visibleStartHour * 60);
      const visibleEnd = Math.min(end, visibleEndHour * 60);
      if (visibleEnd <= visibleStart) return "";
      const top = ((visibleStart - visibleStartHour * 60) / 60) * HOUR_HEIGHT + 2;
      const height = Math.max(31, ((visibleEnd - visibleStart) / 60) * HOUR_HEIGHT - 4);
      const location = course.location ? '<small>' + escapeHTML(course.location) + '</small>' : "";
      const time = '<small class="event-time">' + escapeHTML(course.start) + '–' + escapeHTML(course.end) + '</small>';
      const { lane, width } = placements[index];
      const horizontal = width < 100 ? ';left:' + (lane * width) + '%;width:calc(' + width + '% - 2px);right:auto' : "";
      return '<article class="course-event' + (course.date ? " one-off" : "") +
        '" tabindex="0" style="top:' + top + 'px;height:' + height + 'px' + horizontal + '" title="' +
        escapeHTML(course.title + " " + course.start + "–" + course.end + (course.location ? " · " + course.location : "")) + '">' +
        '<strong>' + escapeHTML(course.title) + '</strong>' + location + time + '</article>';
    }).join("");
    const nowLine = currentMinute >= visibleStartHour * 60 && currentMinute < visibleEndHour * 60
      ? '<div class="now-line" title="目前時間" style="top:' + ((currentMinute - visibleStartHour * 60) / 60 * HOUR_HEIGHT) + 'px"></div>' : "";
    return '<div class="day-track" style="height:var(--track-height)" data-date="' + dateString + '">' + busyEvents + events + nowLine + '</div>';
  }

  function renderTodayLabel() {
    elements.todayLabel.textContent = new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei",
      month: "long",
      day: "numeric",
      weekday: "long"
    }).format(new Date());
  }

  function renderConnectionState() {
    const google = window.SyncHubGoogle;
    const profile = google.getProfile();
    const remembered = Boolean(profile && profile.email);
    const auth = google.searchAuthorizationState();
    const connected = auth.connected;
    const status = googleStatus(profile, auth);
    const imported = hasImportedSchedule();
    const hasWeeklyCourses = imported && snapshot.courses.some(function (course) { return Boolean(course.weekday); });
    const hasTermRange = Boolean(snapshot.termStart && snapshot.termEnd);
    const hasCompleteCoverage = hasVerifiedTermCoverage(snapshot);
    const pendingOverlaps = window.OneCampusData.getOverlapReview(snapshot).filter(conflict => !conflict.confirmed).length;
    let syncIssue = "";
    if (imported) {
      try { window.OneCampusData.validateSyncableSnapshot(snapshot); }
      catch (error) { syncIssue = error.message || "課程資料無效，請重新匯入。"; }
    }
    const receipt = lastImportFailure || importReceipts[0];
    const coverageLabel = hasCompleteCoverage ? "整學期完整" : snapshot.oneCampusTerm ? "學期資料待驗證" : "單週／部分資料";

    renderProfile(profile, connected);
    updateStatusDot("sidebarGoogleDot", status.tone);
    document.getElementById("sidebarGoogleState").textContent = status.label;
    elements.summaryGoogleState.textContent = status.label;
    elements.calendarStatus.textContent = status.label;
    elements.calendarIndicator.dataset.state = status.tone;
    elements.settingsGoogleState.textContent = status.label;
    elements.settingsGoogleState.classList.toggle("ready", status.tone === "connected");
    elements.disconnectGoogleBtn.hidden = !remembered;
    elements.googleSetupNote.textContent = status.tone === "connected"
      ? "目前帳戶授權有效，可查詢忙碌時間及同步課表。"
      : googleConnectionError || (auth.problem === "revoked" ? "Google 已拒絕目前授權，請重新連結。"
      : auth.problem === "network" ? "Google 請求未成功，請確認網路後重試。"
      : connected ? "請檢查下方個別權限，必要時重新授權。"
      : remembered ? "已記住帳戶。請按「連結 Google 帳戶」重新授權後使用。" : "連結 Google 帳戶即可查詢已分享的忙碌時段。");
    document.getElementById("settingsSwitchGoogleBtn").hidden = !remembered;

    elements.oneCampusStatus.textContent = imported
      ? (snapshot.courses.length + " 筆課程 · " + coverageLabel)
      : receipt?.error ? "已收到資料 · 尚未保存" : "尚未由小工具同步";
    elements.oneCampusIndicator.classList.toggle("connected", imported);
    elements.settingsCampusState.textContent = imported ? "已匯入" : receipt?.error ? "已接收／未保存" : "尚未匯入";
    elements.settingsCampusState.classList.toggle("ready", imported);
    elements.campusSetupNote.textContent = imported
      ? "來源：" + snapshot.source + " · " + snapshot.courses.length + " 筆課程" +
        (snapshot.capturedAt ? " · " + new Date(snapshot.capturedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "")
      : receipt?.error ? "網站已接收 " + receipt.received + " 筆，" + (receipt.phase || "驗證") + "失敗：" + receipt.error : "目前等待 OneCampus 小工具傳送課表。";
    const diagnostic = document.getElementById("importDiagnostic");
    if (diagnostic) {
      diagnostic.textContent = receipt
        ? "最近匯入 " + receipt.importId + " · 收到 " + receipt.received + " 筆 · 保存 " + receipt.saved +
          " 筆 · " + (receipt.error ? (receipt.phase || "驗證") + "失敗：" + receipt.error : "欄位驗證通過；學期讀取：" + (receipt.weeksRead ?? "未提供") + " 週") +
          (receipt.deduplicated ? " · 完全重複 " + receipt.deduplicated + " 筆已合併" : "") +
          (pendingOverlaps ? " · " + pendingOverlaps + " 組重疊已自動並排" : "") +
          " · Google 本次匯入未自動同步；可手動新增／更新" + (hasCompleteCoverage ? "，完整資料可清理本站管理的舊事件" : "，不依缺漏刪除事件")
        : "匯入診斷：尚未收到課表資料。";
    }

    const ready = connected && auth.canSync !== false && imported && !syncIssue;
    elements.syncStatePill.textContent = ready ? "可同步" : (imported ? (syncIssue ? "需檢查" : "待授權") : "待設定");
    elements.syncStatePill.classList.toggle("ready", ready);
    elements.syncStatePill.classList.toggle("warning", imported && !hasCompleteCoverage);
    elements.syncCalendarBtn.disabled = working || !ready;
    elements.syncCalendarBtn.textContent = workKind === "sync" ? "同步中…" : "同步課表至 Google 日曆";
    elements.syncFootnote.textContent = !imported
      ? "先使用 OneCampus 小工具匯入課表，再同步至專屬日曆。"
      : syncIssue ? syncIssue
      : !connected ? "連結 Google 後即可同步已匯入課程。"
      : auth.canSync === false ? "缺少專屬日曆寫入授權，請在連線設定重新授權。"
      : !hasCompleteCoverage
        ? "可新增及更新已匯入課程；學期完整性待驗證時，不會依缺漏刪除既有事件。" +
          (pendingOverlaps ? " 另有 " + pendingOverlaps + " 組不同課程重疊，已保留並排。" : "")
        : "只管理客製曆建立並標記的課表事件。";

    elements.summarySource.textContent = imported
      ? snapshot.source + " · " + coverageLabel
      : "等待 OneCampus 小工具";
    elements.summarySyncTime.textContent = lastSyncAt
      ? new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(lastSyncAt))
      : "尚未同步";
    elements.summarySyncCaption.textContent = lastSyncAt ? "上次同步 " + relativeTime(lastSyncAt) : "同步前會先檢查課程資料";

    if (!imported) {
      elements.demoBadge.hidden = true;
      elements.sourceNotice.hidden = false;
      elements.sourceNoticeText.textContent = receipt?.error ? "網站已接收 " + receipt.received + " 筆資料，但" + (receipt.phase || "驗證") + "失敗：" + receipt.error + " 請確認資料後重試。" : "課表尚未匯入。先使用上方的安裝小工具／匯入指南，即可開始。";
    } else if (imported && !hasCompleteCoverage) {
      elements.demoBadge.hidden = false;
      elements.demoBadge.textContent = "資料待驗證";
      elements.sourceNotice.hidden = false;
      elements.sourceNoticeText.textContent = snapshot.oneCampusTerm
        ? "已匯入 OneCampus 課表，可切換週次查看。可手動同步已保存課程；完整性待驗證時不依缺漏刪除 Google 事件。"
        : "目前是單週或部分課程資料。其他既有週次已保留；可手動新增及更新，未確認缺漏不會用於刪除。";
    } else if (hasWeeklyCourses && !hasTermRange) {
      elements.demoBadge.hidden = false;
      elements.demoBadge.textContent = "缺少學期日期";
      elements.sourceNotice.hidden = false;
      elements.sourceNoticeText.innerHTML = "<strong>週課表缺少學期起迄日。</strong>請在 OneCampus 小工具中填入正確學期日期後重新同步。";
    } else {
      elements.demoBadge.hidden = true;
      elements.sourceNotice.hidden = true;
      elements.sourceNoticeText.textContent = "";
    }
    if (noticeDismissed) elements.sourceNotice.hidden = true;
    renderGuideState(status, imported, ready);
  }

  function relativeTime(value) {
    const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
    const minutes = Math.floor(elapsed / 60000);
    if (minutes < 1) return "剛剛";
    if (minutes < 60) return minutes + " 分鐘前";
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + " 小時前";
    return Math.floor(hours / 24) + " 天前";
  }

  function showToast(message, isError) {
    window.clearTimeout(toastTimer);
    elements.toast.textContent = message;
    elements.toast.classList.toggle("error", Boolean(isError));
    elements.toast.classList.add("visible");
    if (document.getElementById("firstVisitDialog").open) {
      const feedback = document.getElementById("guideFeedback");
      feedback.textContent = message;
      feedback.classList.toggle("error", Boolean(isError));
    }
    toastTimer = window.setTimeout(function () {
      elements.toast.classList.remove("visible");
    }, 4200);
  }

  function addHistory(label, result, failed) {
    history.unshift({
      label,
      result,
      failed: Boolean(failed),
      at: new Date().toISOString()
    });
    history = history.slice(0, 8);
    persistState();
    renderHistory();
  }

  function renderHistory() {
    const entries = history.concat(importReceipts.filter(receipt => receipt && typeof receipt === "object").map(receipt => ({
      label: "OneCampus → 客製曆",
      result: "收到 " + receipt.received + " · 保存 " + receipt.saved +
        (receipt.deduplicated ? " · 合併重複 " + receipt.deduplicated : "") +
        (receipt.pendingOverlaps ? " · 重疊並排 " + receipt.pendingOverlaps : "") +
        (receipt.failed > (receipt.deduplicated || 0) ? " · 未保存 " + (receipt.failed - (receipt.deduplicated || 0)) : "") + (receipt.error ? " · " + receipt.error : ""),
      failed: Boolean(receipt.error || receipt.failed > (receipt.deduplicated || 0)),
      at: receipt.savedAt
    }))).filter(entry => entry && Number.isFinite(Date.parse(entry.at)))
      .sort((left, right) => Date.parse(right.at) - Date.parse(left.at)).slice(0, 8);
    if (!entries.length) {
      elements.syncHistory.innerHTML = '<p class="empty-history">尚無同步記錄。</p>';
      return;
    }
    elements.syncHistory.innerHTML = entries.map(function (entry) {
      const stamp = new Intl.DateTimeFormat("zh-TW", {
        timeZone: "Asia/Taipei",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(new Date(entry.at));
      return '<div class="history-entry"><span>' + escapeHTML(entry.label) + '</span>' +
        '<span class="history-result' + (entry.failed ? " failed" : "") + '">' + escapeHTML(entry.result) + '</span>' +
        '<small>' + stamp + '</small></div>';
    }).join("");
  }

  function setWorking(value, kind = "") {
    working = Boolean(value);
    workKind = working ? kind : "";
    renderConnectionState();
    elements.findSlotsBtn.disabled = working;
    elements.contactSearchButton.disabled = working;
    elements.refreshBusyBtn.disabled = working;
    if (workKind === "availability") elements.findSlotsBtn.textContent = "查詢中…";
    else elements.findSlotsBtn.textContent = "查詢共同空檔";
    elements.refreshBusyBtn.textContent = workKind === "busy" ? "讀取中…" : "更新 Google 忙碌";
    elements.disconnectGoogleBtn.disabled = working;
    renderSearchPermissions();
  }

  async function connectGoogle(options = {}) {
    if (working) return;
    googleConnectionError = "";
    setWorking(true, "connect");
    try {
      const previousProfile = window.SyncHubGoogle.getProfile();
      const profile = await window.SyncHubGoogle.connect(options);
      allowBasicGoogle = false;
      if (previousProfile && previousProfile.email &&
          previousProfile.email.toLowerCase() !== String(profile.email || "").toLowerCase()) {
        googleBusyByDate = {};
        googleBusyFetchedAt = "";
        resetAvailabilityResults();
        clearContactContext();
      }
      delete searchIssues.directory;
      delete searchIssues.contacts;
      delete searchIssues.calendar;
      scheduleContactSearch(true);
      const state = window.SyncHubGoogle.searchAuthorizationState();
      let busyError = null;
      if (state.canReadBusy) {
        try { await fetchGoogleBusyData(); }
        catch (error) { busyError = error; }
      }
      renderConnectionState();
      if (busyError) showToast("Google 忙碌時段讀取失敗：" + (busyError.message || "請重新查詢。"), true);
      else showToast(state.complete ? "Google 所需功能已全部授權。" : "已連結 Google，已取得的功能可使用。可在連線設定補充權限。");
    } catch (error) {
      const restricted = /admin_policy|org_internal|administrator/i.test(String(error.code || "") + " " + error.message);
      const message = restricted ? "學校管理員限制了 Google 授權。可使用已取得的功能，或嘗試基本日曆授權。" :
        error.code === "popup_closed" ? "Google 授權視窗已關閉，請重新連結。" :
        error.code === "popup_failed_to_open" ? "無法開啟授權視窗，請允許瀏覽器彈出式視窗後重試。" :
        error.code === "access_denied" ? "Google 授權未獲同意。可重新連結並選擇需要的權限。" :
        error.message || "Google 連線失敗，請檢查網路後重試。";
      googleConnectionError = message;
      if (!window.SyncHubGoogle.searchAuthorizationState().connected) {
        allowBasicGoogle = !options.basicOnly && (restricted || error.code === "access_denied");
      }
      showToast(message, true);
    } finally {
      setWorking(false);
      renderConnectionState();
    }
  }

  async function syncCalendar() {
    if (working) return;
    if (!snapshot || !snapshot.courses.length) {
      showToast("請先使用 OneCampus 小工具傳送課表。", true);
      return;
    }
    try { window.OneCampusData.validateSyncableSnapshot(snapshot); }
    catch (error) { showToast(error.message || "課程資料無效，請重新匯入。", true); return; }

    const google = window.SyncHubGoogle;
    const profile = google.getProfile();
    const auth = google.searchAuthorizationState();
    if (!auth.connected || auth.canSync === false || !profile?.email) {
      showToast("請先重新連結 Google 帳戶。", true);
      return;
    }
    setWorking(true, "sync");
    try {
      const result = await window.SyncHubGoogle.syncCourses(snapshot);
      lastSyncAt = new Date().toISOString();
      addHistory("課表 → Google 日曆", "新增 " + result.added + " · 更新 " + result.updated + " · 移除 " + result.removed +
        (result.mergedRemoved ? "（其中合併舊節次 " + result.mergedRemoved + "）" : "") +
        (result.deletionSkipped ? " · 完整性待驗證，未依缺漏刪除" : ""), false);
      renderConnectionState();
      showToast("已同步 " + result.total + " 筆課程至「" + result.calendarName + "」。");
    } catch (error) {
      addHistory("課表 → Google 日曆", error.message || "同步失敗", true);
      showToast(error.message || "課表同步失敗。", true);
    } finally {
      setWorking(false);
      renderConnectionState();
    }
  }

  function hasVerifiedTermCoverage(value) {
    return window.OneCampusData.hasVerifiedTermCoverage(value);
  }

  function clockMinutesInTaipei(value) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Taipei",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(new Date(value));
    const values = {};
    for (const part of parts) {
      if (part.type !== "literal") values[part.type] = part.value;
    }
    return Number(values.hour) * 60 + Number(values.minute);
  }

  async function fetchGoogleBusyData() {
    const dates = currentWeekDates();
    const dayAfterWeek = addDays(dates[dates.length - 1], 1);
    const rangeStart = new Date(dates[0] + "T00:00:00+08:00").getTime();
    const rangeEnd = new Date(dayAfterWeek + "T00:00:00+08:00").getTime();
    const response = await window.SyncHubGoogle.queryFreeBusy(
      ["primary"],
      dates[0] + "T00:00:00+08:00",
      dayAfterWeek + "T00:00:00+08:00"
    );
    const record = response.primary || Object.values(response)[0];
    if (!record) throw new Error("Google 沒有回傳忙碌時段。");

    const nextBusy = {};
    for (const dateString of dates) {
      const dayStart = new Date(dateString + "T00:00:00+08:00").getTime();
      const dayEnd = new Date(addDays(dateString, 1) + "T00:00:00+08:00").getTime();
      nextBusy[dateString] = [];
      for (const interval of (record.busy || [])) {
        const startAt = Math.max(new Date(interval.start).getTime(), dayStart);
        const endAt = Math.min(new Date(interval.end).getTime(), dayEnd);
        if (endAt <= startAt || endAt <= rangeStart || startAt >= rangeEnd) continue;
        const startMinute = startAt <= dayStart ? 0 : clockMinutesInTaipei(startAt);
        const endMinute = endAt >= dayEnd ? 24 * 60 : clockMinutesInTaipei(endAt);
        nextBusy[dateString].push({ start: startMinute, end: endMinute });
      }
      nextBusy[dateString].sort(function (left, right) { return left.start - right.start; });
    }
    googleBusyByDate = Object.assign({}, googleBusyByDate, nextBusy);
    googleBusyFetchedAt = new Date().toISOString();
    renderCalendar();
    return Object.values(nextBusy).reduce(function (sum, events) { return sum + events.length; }, 0);
  }

  async function refreshGoogleBusy() {
    if (working) return;
    const profile = window.SyncHubGoogle.getProfile();
    if (!profile || !profile.email || !window.SyncHubGoogle.searchAuthorizationState().canReadBusy) {
      showToast("請在連線設定取得 Google 忙碌時段讀取權限。", true);
      renderConnectionState();
      return;
    }
    setWorking(true, "busy");
    try {
      const count = await fetchGoogleBusyData();
      showToast("已讀取本週 Google 忙碌時段，共 " + count + " 段。");
    } catch (error) {
      showToast(error.message || "讀取 Google 忙碌時段失敗。", true);
    } finally {
      setWorking(false);
    }
  }

  function importOneCampusPayload(payload) {
    const normalized = window.OneCampusData.normalizeSnapshot(payload);
    if (!hasVerifiedTermCoverage(normalized) && normalized.courses.some(course => !course.date)) {
      throw new Error("這批不完整課表缺少實際上課日期，請使用最新版小工具重新匯入。");
    }
    const previousSnapshot = snapshot;
    snapshot = hasVerifiedTermCoverage(normalized) || (!hasImportedSchedule() && normalized.coverageEvidence)
      ? normalized
      : mergeIncompleteSnapshot(snapshot, normalized);
    stored.snapshot = snapshot;
    const persisted = persistState();
    if (!persisted.ok) {
      snapshot = previousSnapshot;
      stored.snapshot = previousSnapshot;
      throw new Error("網站未能保存課表：" + persisted.error);
    }
    noticeDismissed = false;
    renderAll();
    showToast(hasVerifiedTermCoverage(normalized)
      ? "已匯入經驗證的整學期課表，共 " + normalized.courses.length + " 筆課程。"
      : "已匯入 " + normalized.courses.length + " 筆" + (normalized.completeness.status === "single-week" ? "單週" : "部分週次") + "課程；保留其他既有課程，可手動新增及更新 Google 事件，未確認缺漏不會用於刪除。", true);
  }

  function mergeIncompleteSnapshot(previous, incoming) {
    const updatedSlots = new Set(incoming.oneCampusTerm ? incoming.courses.map(function (course) {
      return JSON.stringify([course.date, course.sourceId]);
    }) : []);
    const byKey = new Map((previous.courses || []).map(function (course) { return [course.key, course]; }));
    for (const [key, course] of byKey) {
      if (course.sourceId?.startsWith("tschool:") && updatedSlots.has(JSON.stringify([course.date, course.sourceId]))) {
        byKey.delete(key);
      }
    }
    for (const course of incoming.courses) byKey.set(course.key, course);
    const oldExceptions = previous.exceptions || [];
    const newExceptions = incoming.exceptions || [];
    const exceptions = new Map(oldExceptions.map(function (item) { return [item.sourceId + "|" + item.date, item]; }));
    for (const item of newExceptions) exceptions.set(item.sourceId + "|" + item.date, item);
    return window.OneCampusData.reviewOverlaps({
      source: "OneCampus 混合匯入（含不完整資料）",
      completeSnapshot: false,
      completeness: {
        status: incoming.completeness.status === "single-week" && previous.courses && previous.courses.length ? "partial-term" : incoming.completeness.status,
        weeksRead: Array.from(new Set((previous.completeness && previous.completeness.weeksRead || []).concat(incoming.completeness.weeksRead || []))),
        weeksExpected: incoming.completeness.weeksExpected || [],
        coverageVerified: false,
        integrity: false
      },
      capturedAt: incoming.capturedAt,
      hideUndatedOneCampus: previous.hideUndatedOneCampus || (incoming.oneCampusTerm &&
        /^OneCampus/.test(previous.source) && !hasVerifiedTermCoverage(previous)),
      oneCampusTerm: incoming.oneCampusTerm || previous.oneCampusTerm,
      termStart: previous.termStart || incoming.termStart,
      termEnd: previous.termEnd || incoming.termEnd,
      courses: Array.from(byKey.values()),
      exceptions: Array.from(exceptions.values()),
      confirmedOverlaps: Array.isArray(previous.confirmedOverlaps) ? previous.confirmedOverlaps : []
    });
  }

  function receiveOneCampusExtensionPayload() {
    const match = location.hash.match(/(?:^#|&)onecampus-sync=([^&]+)/);
    if (!match) return;
    try {
      const encoded = decodeURIComponent(match[1]);
      const decoded = decodeURIComponent(Array.prototype.map.call(atob(encoded), function (char) {
        return "%" + char.charCodeAt(0).toString(16).padStart(2, "0");
      }).join(""));
      importOneCampusPayload(JSON.parse(decoded));
      window.history.replaceState(null, "", location.pathname + location.search);
    } catch (error) {
      showToast(error.message || "OneCampus 小工具傳來的課表無法驗證。", true);
    }
  }

  function openOneCampus() {
    window.open("https://app.1campus.net/", "_blank", "noopener,noreferrer");
  }

  function setActiveView(viewName) {
    const viewNames = {
      calendar: "課表總覽",
      availability: "共同空檔",
      connections: "連線設定"
    };
    for (const view of document.querySelectorAll(".view")) {
      const active = view.id === viewName + "View";
      view.classList.toggle("active", active);
      view.hidden = !active;
    }
    for (const button of document.querySelectorAll(".nav-item")) {
      const active = button.dataset.view === viewName;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    document.getElementById("topbarViewName").textContent = viewNames[viewName] || viewNames.calendar;
    if (typeof window.scrollTo === "function") window.scrollTo(0, 0);
  }

  function renderSearchContacts() {
    if (!searchedContacts.length) {
      elements.contactResults.innerHTML = "";
      return;
    }
    elements.contactResults.innerHTML = searchedContacts.map(function (contact, index) {
      const email = contact.email;
      const name = contact.name || email;
      const added = selectedContacts.some(item => item.email === email);
      return '<div class="contact-result">' +
        '<span class="contact-avatar">' + escapeHTML(name.slice(0, 1).toUpperCase()) + '</span>' +
        '<span class="contact-detail"><strong>' + escapeHTML(name) + '</strong><small title="' + escapeHTML(email) + '">' + escapeHTML(email) + '</small>' +
        '<small>' + escapeHTML(contact.sources.join(" · ")) + '</small></span>' +
        '<button class="add-person-button" type="button" data-add-contact="' + index + '"' + (added ? ' disabled aria-label="已加入 ' : ' aria-label="加入 ') +
        escapeHTML(name) + '">' + (added ? "✓" : "+") + '</button>' +
        '</div>';
    }).join("");
  }

  function addSelectedContact(name, email) {
    const cleanedEmail = String(email || "").trim().toLowerCase();
    if (!EMAIL_PATTERN.test(cleanedEmail)) {
      showToast("請輸入有效的 Google 帳號。", true);
      return;
    }
    if (cleanedEmail === window.SyncHubGoogle.getProfile()?.email?.toLowerCase()) {
      showToast("你的主要日曆已自動列入查詢。");
      return;
    }
    if (selectedContacts.some(function (contact) { return contact.email === cleanedEmail; })) {
      showToast("這位同學已加入。");
      return;
    }
    if (selectedContacts.length >= 49) {
      showToast("Google 共用空檔每次最多查詢 49 位同學。", true);
      return;
    }
    const contact = { name: name || cleanedEmail, email: cleanedEmail };
    selectedContacts.push(contact);
    rememberContact(contact);
    renderSelectedContacts();
    renderSearchContacts();
    resetAvailabilityResults();
  }

  function renderSelectedContacts() {
    document.getElementById("selectedPeopleLabel").textContent = "已選同學（" + selectedContacts.length + " 位）";
    elements.selectedPeople.innerHTML = selectedContacts.map(function (contact, index) {
      return '<span class="selected-person" title="' + escapeHTML(contact.email) + '"><span>' + escapeHTML(contact.name) +
        (contact.name === contact.email ? "" : '<small class="selected-email">' + escapeHTML(contact.email) + '</small>') + '</span>' +
        '<button type="button" data-remove-contact="' + index + '" aria-label="移除 ' + escapeHTML(contact.name + " " + contact.email) + '">×</button></span>';
    }).join("");
    renderEventAuthorization(window.SyncHubGoogle.searchAuthorizationState());
  }

  function normalizedSearchText(value) {
    return String(value || "").normalize("NFKC").trim().toLocaleLowerCase("zh-TW");
  }

  function matchesContact(contact, query) {
    const term = normalizedSearchText(query);
    return !term || normalizedSearchText(contact.name).includes(term) || normalizedSearchText(contact.email).includes(term);
  }

  function getRecentContacts() {
    const owner = window.SyncHubGoogle.searchAuthorizationState().email;
    if (!owner) return [];
    let recent = recentContactsMemory;
    try {
      recent = JSON.parse(sessionStorage.getItem(RECENT_CONTACTS_KEY) || "null") || recent;
    } catch (error) { /* Session storage may be unavailable. */ }
    return recent.owner === owner && Array.isArray(recent.candidates)
      ? recent.candidates.filter(item => item && EMAIL_PATTERN.test(String(item.email || ""))).slice(0, 10) : [];
  }

  function rememberContact(contact) {
    const owner = window.SyncHubGoogle.searchAuthorizationState().email;
    if (!owner) return;
    const candidates = [contact, ...getRecentContacts().filter(item => item.email !== contact.email)].slice(0, 10);
    recentContactsMemory = { owner, candidates };
    try { sessionStorage.setItem(RECENT_CONTACTS_KEY, JSON.stringify(recentContactsMemory)); }
    catch (error) { /* Keep only the in-memory selection. */ }
  }

  function setContactSearchStatus(message, failed = false) {
    elements.contactSearchStatus.textContent = message;
    elements.contactSearchStatus.classList.toggle("search-info", !failed);
  }

  function renderSearchPermissions() {
    const state = window.SyncHubGoogle.searchAuthorizationState();
    const remembered = Boolean(window.SyncHubGoogle.getProfile()?.email);
    const needsAuthorization = !state.connected || !state.complete;
    elements.searchConnectGoogleBtn.hidden = !needsAuthorization;
    elements.searchConnectGoogleBtn.textContent = remembered ? "前往 Google 授權設定" : "前往 Google 連線設定";
    elements.searchConnectGoogleBtn.disabled = working;
    const directoryReady = state.directory && !searchIssues.directory?.blocked;
    const contactsReady = state.contacts && !searchIssues.contacts?.blocked;
    const notices = Object.values(searchIssues).map(issue => issue.message);
    if (googleConnectionError && state.connected && !state.complete) notices.unshift(googleConnectionError);
    const permissions = [
      "讀取個人日曆：" + (state.canReadCalendar ? "已授權" : "待授權"),
      "忙碌時間：" + (state.canReadBusy ? "已授權" : "待授權"),
      "課表同步：" + (state.canSync ? "已授權" : "待授權"),
      "已加入的日曆：" + (state.calendar ? "已授權" : "待授權"),
      "學校目錄：" + (state.directory ? (directoryReady ? "已授權" : "已授權，存取受限") : "待授權"),
      "個人聯絡人：" + (state.contacts ? (contactsReady ? "已授權" : "已授權，存取受限") : "待授權"),
      "建立活動及邀請：" + (state.canCreateEvent ? "已授權" : "待授權")
    ];
    document.getElementById("googlePermissionDetail").textContent = permissions.join(" · ") + (notices.length ? "。" + notices.join(" ") : "");
    document.getElementById("guidePermissionDetail").innerHTML = permissions.map(item => "<li>" + escapeHTML(item) + "</li>").join("");
    const actionLabel = !remembered ? "連結 Google 帳戶" : state.connected ? "補充缺少的授權" : "重新連結 Google 帳戶";
    for (const id of ["guideConnectGoogle", "settingsConnectGoogleBtn"]) {
      const button = document.getElementById(id);
      button.textContent = needsAuthorization ? actionLabel : "已完整授權";
      button.disabled = working || !needsAuthorization;
    }
    for (const id of ["guideBasicGoogleBtn", "settingsBasicGoogleBtn"]) {
      const button = document.getElementById(id);
      button.hidden = !allowBasicGoogle || state.connected;
      button.disabled = working;
    }
    document.getElementById("settingsSwitchGoogleBtn").disabled = working;
    elements.disconnectGoogleBtn.disabled = working;
    renderEventAuthorization(state);
    elements.searchPermissionStatus.textContent = notices.join(" ") || (!state.connected
      ? "前往連線設定，連結學校 Google 帳號並選擇授權項目。"
      : directoryReady ? "學校目錄可直接輸入姓名搜尋。" : "學校目錄目前無法搜尋，可使用其他已授權來源或完整信箱。");
    if (state.connected && !state.calendar && !searchIssues.calendar) {
      elements.searchPermissionStatus.textContent += " 已加入的日曆缺少讀取權限，可重新連結 Google。";
    }
  }

  function cancelContactSearch() {
    window.clearTimeout(searchTimer);
    searchController?.abort();
    const revision = ++searchRevision;
    searchedContacts = [];
    renderSearchContacts();
    elements.contactResults.scrollTop = 0;
    return revision;
  }

  function clearContactContext() {
    cancelContactSearch();
    selectedContacts = [];
    renderSelectedContacts();
    elements.contactSearchInput.value = "";
    recentContactsMemory = { owner: "", candidates: [] };
    try { sessionStorage.removeItem(RECENT_CONTACTS_KEY); } catch (error) { /* No session storage. */ }
    for (const key of Object.keys(searchIssues)) delete searchIssues[key];
    setContactSearchStatus("");
    resetAvailabilityResults();
  }

  function mergeSearchCandidates(groups) {
    const result = new Map();
    const ownEmail = window.SyncHubGoogle.getProfile()?.email?.toLowerCase();
    for (const group of groups) {
      for (const item of group.candidates || []) {
        const email = String(item.email || "").trim().toLowerCase();
        if (!EMAIL_PATTERN.test(email) || email === ownEmail) continue;
        const name = String(item.name || email).trim() || email;
        const current = result.get(email);
        if (current) {
          if (!current.sources.includes(group.label)) current.sources.push(group.label);
          if (current.name === email && name !== email) current.name = name;
        } else {
          result.set(email, { name, email, sources: [group.label] });
        }
      }
    }
    searchedContacts = Array.from(result.values()).slice(0, MAX_SEARCH_RESULTS);
    renderSearchContacts();
    elements.contactResults.scrollTop = 0;
  }

  function scheduleContactSearch(immediate = false) {
    const revision = cancelContactSearch();
    const query = elements.contactSearchInput.value.normalize("NFKC").trim();
    if (!query) {
      mergeSearchCandidates([{ label: "最近使用", candidates: getRecentContacts() }]);
      setContactSearchStatus(searchedContacts.length ? "最近選過的同學" : "");
      return;
    }
    if (query.length > 100) {
      setContactSearchStatus("搜尋文字最多 100 字。", true);
      return;
    }
    setContactSearchStatus("搜尋中…");
    if (immediate) return runContactSearch(query, revision);
    searchTimer = window.setTimeout(() => runContactSearch(query, revision), SEARCH_DELAY);
  }

  async function runContactSearch(query, revision) {
    if (revision !== searchRevision) return;
    const google = window.SyncHubGoogle;
    const state = google.searchAuthorizationState();
    const controller = new AbortController();
    searchController = controller;
    const tasks = [];
    if (state.directory && !searchIssues.directory?.blocked) {
      tasks.push({ key: "directory", label: "學校目錄", promise: google.searchDirectoryPeople(query, controller.signal) });
    }
    if (state.contacts && !searchIssues.contacts?.blocked) {
      tasks.push({ key: "contacts", label: "個人聯絡人", promise: google.searchPersonalContacts(query, controller.signal) });
    }
    if (state.calendar && !searchIssues.calendar?.blocked) {
      tasks.push({ key: "calendar", label: "已加入日曆", promise: google.listSubscribedCalendars() });
    }
    const direct = EMAIL_PATTERN.test(query) ? [{
      label: "完整信箱・查詢時驗證日曆權限", candidates: [{ name: query, email: query }]
    }] : [];
    const recent = { label: "最近使用", candidates: getRecentContacts().filter(item => matchesContact(item, query)) };
    mergeSearchCandidates([...direct, recent]);

    const results = await Promise.allSettled(tasks.map(task => task.promise));
    if (revision !== searchRevision || controller.signal.aborted) return;
    const groups = {};
    let more = false;
    let failed = false;
    results.forEach(function (result, index) {
      const task = tasks[index];
      if (result.status === "rejected") {
        failed = true;
        searchIssues[task.key] = { message: result.reason?.message || "搜尋失敗。", blocked: Boolean(result.reason?.blocked) };
        return;
      }
      delete searchIssues[task.key];
      let candidates = task.key === "directory" ? result.value.candidates : result.value;
      if (task.key === "directory") more = result.value.more;
      if (task.key === "calendar") candidates = candidates.filter(item => matchesContact(item, query)).slice(0, 12);
      groups[task.key] = { label: task.label, candidates };
    });
    // Directory matches lead; direct email remains reachable even when fallbacks contain many items.
    mergeSearchCandidates([groups.directory, ...direct, groups.calendar, groups.contacts, recent].filter(Boolean));
    renderSearchPermissions();
    let message = searchedContacts.length ? "找到 " + searchedContacts.length + " 位候選，點「＋」加入。" : "沒有找到符合的人，可輸入完整信箱或縮小搜尋範圍。";
    if (more) message += " 目錄候選較多，請輸入更多文字查找。";
    if (!state.directory || searchIssues.directory?.blocked) message += " 學校目錄尚無法搜尋，仍可使用其他來源。";
    if (failed) message += " 部分搜尋來源無法讀取，原因顯示在上方。";
    setContactSearchStatus(message, failed);
  }

  function resetAvailabilityResults() {
    availabilityRevision += 1;
    availableSlots = [];
    if (eventDraft && !working) {
      const dialog = document.getElementById("eventDialog");
      if (dialog.open) dialog.close();
      eventDraft = null;
    }
    elements.availabilityFeedback.textContent = "";
    elements.slotCount.textContent = "0 個時段";
    elements.slotResults.classList.add("empty-results");
    elements.slotResults.innerHTML = initialSlotResults;
    elements.slotResults.scrollTop = 0;
  }

  function taipeiTime(dateString, clock) {
    return Date.parse(dateString + "T" + clock + ":00+08:00");
  }

  function freeIntervals(dateString, googleBusy, minimumMinutes, now) {
    const dayStart = taipeiTime(dateString, "00:00");
    const windowStart = Math.max(now, taipeiTime(dateString, AVAILABILITY_START));
    const windowEnd = taipeiTime(dateString, AVAILABILITY_END);
    const blocks = googleBusy.concat(coursesForDate(dateString).map(function (course) {
      return { start: taipeiTime(dateString, course.start), end: taipeiTime(dateString, course.end) };
    })).filter(function (block) {
      return block.end > windowStart && block.start < windowEnd;
    }).sort(function (left, right) { return left.start - right.start; });

    const slots = [];
    function addSlot(start, end) {
      const firstSecond = Math.ceil((start - dayStart) / SECOND_MS);
      const lastSecond = Math.floor((end - dayStart) / SECOND_MS);
      const seconds = lastSecond - firstSecond;
      if (seconds > 0 && seconds >= minimumMinutes * 60) {
        slots.push({ start: formatSlotTime(firstSecond), end: formatSlotTime(lastSecond), seconds });
      }
    }

    let cursor = windowStart;
    for (const block of blocks) {
      addSlot(cursor, block.start);
      cursor = Math.max(cursor, block.end);
    }
    addSlot(cursor, windowEnd);
    return slots;
  }

  function formatClock(totalMinutes) {
    return String(Math.floor(totalMinutes / 60)).padStart(2, "0") + ":" +
      String(totalMinutes % 60).padStart(2, "0");
  }

  function formatSlotTime(seconds) {
    const clock = formatClock(Math.floor(seconds / 60));
    return seconds % 60 ? clock + ":" + String(seconds % 60).padStart(2, "0") : clock;
  }

  function formatSlotDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    if (!remainder) return minutes + " 分鐘";
    return (minutes ? minutes + " 分 " : "") + remainder + " 秒";
  }

  function renderSlots(days, duration, calendars) {
    const googleBusy = Object.values(calendars).flatMap(function (calendar) {
      return calendar.busy.map(function (event) {
        return { start: Date.parse(event.start), end: Date.parse(event.end) };
      });
    });
    const now = Date.now();
    const available = days.map(function (date) {
      return { date, slots: freeIntervals(date, googleBusy, duration, now) };
    }).filter(function (day) { return day.slots.length > 0; });

    const totalSlots = available.reduce(function (sum, day) { return sum + day.slots.length; }, 0);
    availableSlots = [];
    elements.slotCount.textContent = totalSlots + " 個時段";
    elements.slotResults.classList.toggle("empty-results", !available.length);
    if (!available.length) {
      elements.slotResults.innerHTML =
        '<div class="empty-state"><span class="empty-orbit" aria-hidden="true"><i></i><i></i></span>' +
        '<strong>未找到符合條件的時段</strong><p>可縮短最短空檔、改選列出全部空檔，或增加查詢日期範圍。</p></div>';
      return totalSlots;
    }

    elements.slotResults.innerHTML = available.map(function (day) {
      return '<section class="slot-day"><div class="slot-day-heading"><span>' +
        escapeHTML(dateLabel(day.date, false)) + '</span><small>' + day.slots.length + ' 個時段</small></div>' +
        '<div class="slot-chip-list">' + day.slots.map(function (slot) {
          const index = availableSlots.push({ ...slot, date: day.date, duration }) - 1;
          return '<button type="button" class="slot-chip" data-event-slot="' + index + '" title="使用此空檔建立 Google 活動">' +
            slot.start + ' – ' + slot.end + ' · ' + formatSlotDuration(slot.seconds) + ' <span aria-hidden="true">＋</span></button>';
        }).join("") + '</div></section>';
    }).join("");
    return totalSlots;
  }

  function renderEventAuthorization(state) {
    const available = Boolean(eventDraft && state.canCreateEvent && state.email === eventDraft.ownerEmail &&
      eventDraft.revision === availabilityRevision);
    document.getElementById("createEventBtn").disabled = working || !available;
    document.getElementById("eventGoogleSettingsBtn").hidden = !eventDraft || Boolean(state.canCreateEvent);
    document.getElementById("eventGoogleSettingsBtn").disabled = working;
    const manual = document.getElementById("manualEventBtn");
    manual.hidden = !state.canCreateEvent || Boolean(state.canReadBusy);
    manual.disabled = working || !selectedContacts.length;
    document.getElementById("cancelEventBtn").disabled = workKind === "event";
    for (const id of ["eventName", "eventStart", "eventEnd"]) document.getElementById(id).disabled = workKind === "event";
    document.getElementById("eventDate").disabled = workKind === "event" || !eventDraft || Boolean(eventDraft.slot);
  }

  function slotDateTime(date, clock) {
    return date + "T" + clock + (clock.length === 5 ? ":00" : "") + "+08:00";
  }

  function openEventSlot(index) {
    const slot = availableSlots[index];
    if (slot) openEventEditor(slot);
  }

  function openEventEditor(slot = null) {
    const state = window.SyncHubGoogle.searchAuthorizationState();
    if (working || !selectedContacts.length || !state.email || (!slot && !state.canCreateEvent)) return;
    const attendees = selectedContacts.filter(contact => contact.email !== state.email);
    if (!attendees.length) return;
    const id = Array.from(window.crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");
    eventDraft = { id, slot, attendees, ownerEmail: state.email, revision: availabilityRevision };
    document.getElementById("eventSlotLabel").textContent = slot
      ? dateLabel(slot.date, true) + " · 可用 " + slot.start + "–" + slot.end + "（台灣時間）"
      : "自行指定日期及時間。尚未查驗同學的共同空檔，請先與受邀者確認時間。";
    document.getElementById("eventName").value = "";
    const date = document.getElementById("eventDate");
    document.getElementById("eventDateField").hidden = Boolean(slot);
    date.min = taipeiDateString(new Date());
    date.value = slot ? slot.date : addDays(date.min, 1);
    const first = document.getElementById("eventStart");
    const last = document.getElementById("eventEnd");
    first.min = last.min = slot?.start || "";
    first.max = last.max = slot?.end || "";
    first.value = slot?.start || "09:00";
    if (slot) {
      const startSeconds = (Date.parse(slotDateTime(slot.date, slot.start)) - taipeiTime(slot.date, "00:00")) / 1000;
      last.value = slot.duration ? formatSlotTime(Math.min(startSeconds + slot.duration * 60, startSeconds + slot.seconds)) : slot.end;
    } else last.value = "10:00";
    document.getElementById("eventAttendees").textContent = attendees.map(person => person.name + (person.name === person.email ? "" : "（" + person.email + "）")).join("、");
    document.getElementById("eventFeedback").textContent = state.canCreateEvent ? "" : "目前缺少活動建立授權，請前往連線設定補充。";
    renderEventAuthorization(state);
    document.getElementById("eventDialog").showModal();
  }

  async function submitEvent(event) {
    event.preventDefault();
    const draft = eventDraft;
    const state = window.SyncHubGoogle.searchAuthorizationState();
    if (working || !draft || draft.revision !== availabilityRevision || !state.canCreateEvent || state.email !== draft.ownerEmail) return;
    const feedback = document.getElementById("eventFeedback");
    const title = document.getElementById("eventName").value.trim();
    const date = draft.slot?.date || document.getElementById("eventDate").value;
    const start = slotDateTime(date, document.getElementById("eventStart").value);
    const end = slotDateTime(date, document.getElementById("eventEnd").value);
    const startMs = Date.parse(start), endMs = Date.parse(end);
    if (!title || !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs ||
        !window.OneCampusData.validDate(date) || startMs <= Date.now() ||
        (draft.slot && (startMs < Date.parse(slotDateTime(date, draft.slot.start)) ||
          endMs > Date.parse(slotDateTime(date, draft.slot.end))))) {
      feedback.textContent = draft.slot ? "請輸入活動名稱及仍在共同空檔內的有效開始、結束時間。" : "請輸入活動名稱及有效的未來日期、開始和結束時間。";
      return;
    }
    setWorking(true, "event");
    feedback.textContent = "正在建立活動並通知成員…";
    try {
      await window.SyncHubGoogle.createEvent({
        id: draft.id, ownerEmail: draft.ownerEmail, title, start, end,
        attendees: draft.attendees.map(person => person.email)
      });
      document.getElementById("eventDialog").close();
      resetAvailabilityResults();
      elements.availabilityFeedback.textContent = "已建立 Google 活動並要求寄送邀請。" + (draft.slot ? "請重新查詢最新共同空檔。" : "");
      showToast("已建立 Google 日曆活動。");
    } catch (error) {
      feedback.textContent = error.message || "建立活動失敗，請確認 Google 日曆後重試。";
    } finally {
      setWorking(false);
    }
  }

  async function findAvailableSlots() {
    if (working) return;
    const profile = window.SyncHubGoogle.getProfile();
    if (!profile || !profile.email || !window.SyncHubGoogle.searchAuthorizationState().canReadBusy) {
      elements.availabilityFeedback.textContent = "請在連線設定取得 Google 忙碌時段讀取權限。";
      renderSearchPermissions();
      return;
    }
    const ownEmail = profile.email.toLowerCase();
    const classmates = selectedContacts.filter(function (contact) { return contact.email !== ownEmail; });
    if (!classmates.length) {
      elements.availabilityFeedback.textContent = "請先搜尋並加入至少一位同學。";
      return;
    }

    const mode = elements.meetingDuration.value;
    const duration = mode === "all" ? 0 : Number(mode === "custom" ? elements.customDuration.value : mode);
    if (mode !== "all" && (!Number.isInteger(duration) || duration < 1 || duration > MAX_MEETING_MINUTES)) {
      elements.availabilityFeedback.textContent = "請輸入 1 至 " + MAX_MEETING_MINUTES + " 的整數分鐘。";
      return;
    }

    resetAvailabilityResults();
    const revision = availabilityRevision;
    setWorking(true, "availability");
    elements.availabilityFeedback.textContent = "";
    try {
      const today = taipeiDateString(new Date());
      const selectedRange = Number(document.getElementById("meetingRange").value);
      const days = [7, 14, 30].includes(selectedRange) ? selectedRange : AVAILABILITY_DAYS;
      const dates = Array.from({ length: days }, function (_, index) { return addDays(today, index); }).filter(function (dateString) {
        const day = weekdayNumber(dateString);
        return day >= 1 && day <= 5;
      });
      const lastDate = addDays(today, days);
      const ids = [ownEmail].concat(classmates.map(function (contact) { return contact.email; }));
      const timeMin = dates[0] + "T00:00:00+08:00";
      const timeMax = lastDate + "T00:00:00+08:00";
      const calendars = await window.SyncHubGoogle.queryFreeBusy(ids, timeMin, timeMax);
      if (revision !== availabilityRevision) return;
      const total = renderSlots(dates, duration, calendars);
      elements.availabilityFeedback.textContent = total
        ? (mode === "all" ? "已列出全部共同空檔。" : "已列出至少 " + duration + " 分鐘的共同空檔。")
        : "查詢範圍內沒有符合條件的共同空檔。";
    } catch (error) {
      if (revision !== availabilityRevision) return;
      elements.slotResults.innerHTML =
        '<div class="empty-state"><span class="empty-orbit" aria-hidden="true"><i></i><i></i></span>' +
        '<strong>無法確認共同空檔</strong><p>' + escapeHTML(error.failedCalendarIds
          ? "無法讀取：" + error.failedCalendarIds.map(id => {
            const person = classmates.find(item => item.email === id);
            return person && person.name !== id ? person.name + "（" + id + "）" : id;
          }).join("、") + "。請對方在 Google 日曆的分享設定授予你至少忙碌／有空權限，再重新查詢。"
          : error.message || "請確認 Google 授權與日曆分享狀態。") + '</p></div>';
      elements.slotResults.classList.add("empty-results");
      elements.slotCount.textContent = "無法查詢";
      elements.availabilityFeedback.textContent = "";
    } finally {
      setWorking(false);
      renderConnectionState();
    }
  }

  function downloadJson(output, filename) {
    const blob = new Blob([JSON.stringify(output, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  function localValue(key) {
    try { return localStorage.getItem(key); } catch (error) { return null; }
  }

  function buildBackup() {
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      createdAt: new Date().toISOString(),
      appData: {
        state: loadStoredState(),
        calendarRecords: localValue(CALENDAR_RECORDS_KEY),
        googleProfile: localValue(GOOGLE_PROFILE_KEY),
        onboardingDismissed: localValue(ONBOARDING_KEY)
      },
      note: "不包含 Google OAuth access token、密碼、Cookie 或 Session。"
    };
  }

  function exportBackup() {
    const stamp = taipeiDateString(new Date()).replace(/-/g, "");
    downloadJson(buildBackup(), "custom-calendar-backup-" + stamp + ".json");
    showToast("已下載完整本機資料備份。備份不包含登入憑證。");
  }

  function setRestorePreview(message, visible) {
    elements.restorePreview.hidden = !visible;
    elements.restoreActions.hidden = !visible;
    elements.restorePreview.textContent = message || "";
  }

  function validateBackup(value) {
    if (!value || value.format !== BACKUP_FORMAT || Number(value.version) !== BACKUP_VERSION || !value.appData || typeof value.appData !== "object") {
      throw new Error("這不是可支援的客製曆完整備份檔。");
    }
    const state = value.appData.state;
    const isObject = item => item && typeof item === "object" && !Array.isArray(item);
    const validTimestamp = item => typeof item === "string" && Number.isFinite(Date.parse(item));
    if (!isObject(state)) throw new Error("備份缺少本機課表資料。");
    if (state.lastSyncAt && !validTimestamp(state.lastSyncAt)) throw new Error("備份同步時間無效。");
    if (state.history !== undefined && (!Array.isArray(state.history) || state.history.some(entry =>
      !isObject(entry) || !validTimestamp(entry.at) || typeof entry.label !== "string" || typeof entry.result !== "string"))) {
      throw new Error("備份同步紀錄格式錯誤。");
    }
    if (state.importReceipts !== undefined && (!Array.isArray(state.importReceipts) || state.importReceipts.some(receipt =>
      !isObject(receipt) || typeof receipt.importId !== "string" || !receipt.importId))) {
      throw new Error("備份匯入紀錄格式錯誤。");
    }
    const schedule = state.snapshot;
    if (schedule !== undefined && schedule !== null) {
      if (!isObject(schedule) || typeof schedule.source !== "string" || !Array.isArray(schedule.courses) ||
          (schedule.exceptions !== undefined && !Array.isArray(schedule.exceptions))) throw new Error("備份課表格式錯誤。");
      if (schedule.completeness !== undefined && (!isObject(schedule.completeness) ||
          ["weeksRead", "weeksExpected"].some(key => schedule.completeness[key] !== undefined &&
            (!Array.isArray(schedule.completeness[key]) || schedule.completeness[key].some(week => !window.OneCampusData.validDate(week)))))) {
        throw new Error("備份課表週次紀錄格式錯誤。");
      }
      const validCourse = course => isObject(course) && typeof course.key === "string" && Boolean(course.key) &&
        typeof course.title === "string" && course.title.trim() &&
        typeof course.start === "string" && typeof course.end === "string" &&
        /^([01]\d|2[0-3]):[0-5]\d$/.test(course.start) && /^([01]\d|2[0-3]):[0-5]\d$/.test(course.end) &&
        course.start < course.end && (course.date ? typeof course.date === "string" && course.date === course.date.trim() && window.OneCampusData.validDate(course.date) :
          Number.isInteger(course.weekday) && course.weekday >= 1 && course.weekday <= 7);
      if (schedule.courses.some(course => !validCourse(course)) ||
          new Set(schedule.courses.map(course => course.key)).size !== schedule.courses.length ||
          (schedule.exceptions || []).some(exception => !isObject(exception) ||
            !window.OneCampusData.validDate(exception.date) || typeof exception.sourceId !== "string" ||
            !["replace", "cancel"].includes(exception.action) || (exception.action === "replace" ? !validCourse(exception.replacement) : Boolean(exception.replacement))) ||
          (schedule.termStart && !window.OneCampusData.validDate(schedule.termStart)) ||
          (schedule.termEnd && !window.OneCampusData.validDate(schedule.termEnd)) ||
          (schedule.termStart && schedule.termEnd && schedule.termStart > schedule.termEnd)) {
        throw new Error("備份課程的日期、時間或異動格式無效。");
      }
      if (!hasVerifiedTermCoverage(schedule) && !schedule.coverageEvidence) {
        schedule.completeSnapshot = false;
        if (schedule.completeness?.status === "term-complete") {
          schedule.completeness = { ...schedule.completeness, status: "partial-term", integrity: false, coverageVerified: false };
        }
      }
      window.OneCampusData.reviewOverlaps(schedule);
    }
    const profile = value.appData.googleProfile == null ? null : JSON.parse(value.appData.googleProfile);
    if (profile && (!isObject(profile) || typeof profile.email !== "string" || !EMAIL_PATTERN.test(profile.email))) {
      throw new Error("備份的 Google 帳戶格式錯誤。");
    }
    const currentEmail = window.SyncHubGoogle.getProfile()?.email;
    if (currentEmail && profile && currentEmail.toLowerCase() !== profile.email.toLowerCase()) {
      throw new Error("備份屬於不同的 Google 帳戶。請在連線設定中斷目前帳戶後，再重新選取備份。");
    }
    const rawRecords = value.appData.calendarRecords == null ? [] : JSON.parse(value.appData.calendarRecords);
    const records = Array.isArray(rawRecords) ? rawRecords : [rawRecords];
    if (records.some(record => !isObject(record) || typeof record.id !== "string" || !record.id ||
        typeof record.email !== "string" || !EMAIL_PATTERN.test(record.email) ||
        ["primary", record.email.toLowerCase()].includes(record.id.toLowerCase()))) {
      throw new Error("備份的專屬日曆設定格式錯誤。");
    }
    return value;
  }

  function describeBackup(backup) {
    const state = backup.appData.state || {};
    const courseCount = state.snapshot && Array.isArray(state.snapshot.courses) ? state.snapshot.courses.length : 0;
    const historyCount = Array.isArray(state.history) ? state.history.length : 0;
    return "備份建立於 " + (backup.createdAt || "未知時間") + "，包含 " + courseCount + " 筆課程、" + historyCount + " 筆同步紀錄及 Google 專屬日曆設定。確認還原前會先下載目前資料的安全備份。";
  }

  function restoreStorageValue(key, value) {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }

  function confirmRestore() {
    if (!pendingRestore || working) return;
    try { validateBackup(pendingRestore); }
    catch (error) { showToast(error.message, true); return; }
    const before = buildBackup();
    downloadJson(before, "custom-calendar-before-restore-" + taipeiDateString(new Date()).replace(/-/g, "") + ".json");
    const rollback = {
      state: localValue(STORAGE_KEY),
      calendarRecords: localValue(CALENDAR_RECORDS_KEY),
      googleProfile: localValue(GOOGLE_PROFILE_KEY),
      onboarding: localValue(ONBOARDING_KEY)
    };
    try {
      const data = pendingRestore.appData;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data.state));
      restoreStorageValue(CALENDAR_RECORDS_KEY, data.calendarRecords);
      // An in-memory authenticated account cannot be replaced by a local backup.
      if (!window.SyncHubGoogle.getProfile()) restoreStorageValue(GOOGLE_PROFILE_KEY, data.googleProfile);
      restoreStorageValue(ONBOARDING_KEY, data.onboardingDismissed);
      if (localStorage.getItem(STORAGE_KEY) !== JSON.stringify(data.state)) throw new Error("瀏覽器未確認寫入還原資料。");
      stored = loadStoredState();
      snapshot = snapshotForDisplay(stored.snapshot);
      history = Array.isArray(stored.history) ? stored.history.slice(0, 8) : [];
      importReceipts = Array.isArray(stored.importReceipts) ? stored.importReceipts.slice(0, 30) : [];
      lastSyncAt = stored.lastSyncAt || "";
      pendingRestore = null;
      noticeDismissed = false;
      setRestorePreview("", false);
      elements.restoreBackupInput.value = "";
      renderAll();
      showToast("已還原本機備份；Google 需要時會要求重新授權。");
    } catch (error) {
      try {
        restoreStorageValue(STORAGE_KEY, rollback.state);
        restoreStorageValue(CALENDAR_RECORDS_KEY, rollback.calendarRecords);
        restoreStorageValue(GOOGLE_PROFILE_KEY, rollback.googleProfile);
        restoreStorageValue(ONBOARDING_KEY, rollback.onboarding);
      } catch (rollbackError) { /* Preserve the primary error. */ }
      stored = loadStoredState();
      snapshot = snapshotForDisplay(stored.snapshot);
      history = Array.isArray(stored.history) ? stored.history.slice(0, 8) : [];
      importReceipts = Array.isArray(stored.importReceipts) ? stored.importReceipts.slice(0, 30) : [];
      lastSyncAt = stored.lastSyncAt || "";
      renderAll();
      showToast("還原失敗，已嘗試保留原本資料：" + (error.message || "未知錯誤"), true);
    }
  }

  function clearLocalSchedule() {
    if (!window.confirm("要清除這台裝置保存的課表與同步記錄嗎？Google 日曆中的課程不會被刪除。")) return;
    const before = { snapshot, history, lastSyncAt, importReceipts };
    snapshot = emptySnapshot;
    history = [];
    lastSyncAt = "";
    importReceipts = [];
    if (!persistState().ok) {
      ({ snapshot, history, lastSyncAt, importReceipts } = before);
      return;
    }
    stored.snapshot = snapshot;
    noticeDismissed = false;
    renderAll();
    showToast("本機課表資料已清除。");
  }

  function receiveOneCampusExtensionImport(event) {
    const detail = event && event.detail;
    if (!detail || detail.source !== "planner-sync-extension" || !detail.payload || detail.payload.kind !== "courses") return;
    checkCampusCommunication();
    const courses = Array.isArray(detail.payload.items) ? detail.payload.items : [];
    const importId = String(detail.payload.importId || "").trim();
    const receivedAt = new Date().toISOString();
    let phase = "驗證";
    lastImportFailure = null;
    noticeDismissed = false;
    refreshStoredSchedule();
    try {
      if (!importId) throw new Error("匯入資料缺少識別碼，已拒絕保存。");
      const existingReceipt = importReceipts.find(function (receipt) { return receipt.importId === importId && !receipt.error; });
      if (existingReceipt) {
        renderAll();
        const pending = window.OneCampusData.getOverlapReview(snapshot).filter(conflict => !conflict.confirmed).length;
        detail.result = Object.assign({ duplicate: true }, existingReceipt, {
          pendingOverlaps: pending,
          displayWarning: importReviewMessage(existingReceipt.deduplicated || 0, pending)
        });
        return;
      }
      if (!courses.length) throw new Error("匯入資料沒有課程，已保留原有課表。");
      const missingDates = courses.filter(function (course) { return !window.OneCampusData.validDate(course?.date); });
      if (missingDates.length) {
        const index = courses.findIndex(course => !window.OneCampusData.validDate(course?.date));
        throw new Error("第 " + (index + 1) + " 筆課程的日期 date 無效，須為 YYYY-MM-DD。");
      }
      const previousSnapshot = snapshot;
      const previousReceipts = importReceipts.slice();
      const { source, termStart, termEnd, weeksRead } = detail.payload;
      const isTermImport = source === "OneCampus 課表 API";
      if (isTermImport && (!window.OneCampusData.validDate(termStart) ||
          !window.OneCampusData.validDate(termEnd) || termStart > termEnd ||
          courses.some(function (course) { return course.date < termStart || course.date > termEnd; }))) {
        throw new Error("課表中的日期與學期範圍不符。");
      }
      const rawSnapshot = {
        source: isTermImport ? source : "OneCampus 同步助手",
        completeSnapshot: false,
        completeness: {
          status: isTermImport || detail.payload.completeness?.status === "partial-term" ? "partial-term" : "single-week",
          weeksRead: isTermImport && Array.isArray(weeksRead) ? weeksRead : [],
          weeksExpected: [], integrity: false, coverageVerified: false
        },
        capturedAt: new Date().toISOString(),
        termStart: isTermImport ? termStart : "",
        termEnd: isTermImport ? termEnd : "",
        courses: courses.map(function (course) {
          return {
            title: course.name,
            date: course.date,
            start: course.start,
            end: course.end,
            location: course.location || "",
            sourceId: course.sourceId || ""
          };
        })
      };
      const normalized = window.OneCampusData.normalizeSnapshot(rawSnapshot);
      if (isTermImport) normalized.oneCampusTerm = { termStart, termEnd };
      const previousKeys = new Set((snapshot.courses || []).map(function (course) { return course.key; }));
      let added = 0;
      let updated = 0;
      for (const course of normalized.courses) {
        if (previousKeys.has(course.key)) updated += 1;
        else added += 1;
      }
      snapshot = mergeIncompleteSnapshot(snapshot, normalized);
      const pendingOverlaps = window.OneCampusData.getOverlapReview(snapshot).filter(conflict => !conflict.confirmed).length;
      const receipt = {
        importId,
        protocol: IMPORT_PROTOCOL,
        receivedAt,
        received: courses.length,
        saved: normalized.courses.length,
        // Preserve the v1.3.4 receipt contract (saved + failed = received).
        // Duplicates are intentionally merged; the website reports them separately.
        failed: Math.max(0, courses.length - normalized.courses.length),
        deduplicated: normalized.duplicatesRemoved,
        pendingOverlaps,
        displayWarning: importReviewMessage(normalized.duplicatesRemoved, pendingOverlaps),
        added,
        updated,
        skipped: Number(detail.payload.skipped || 0),
        weeksRead: normalized.completeness.weeksRead.length,
        googleSync: "not-run",
        savedAt: new Date().toISOString()
      };
      phase = "保存";
      importReceipts = importReceipts.filter(item => item.importId !== importId);
      importReceipts.unshift(receipt);
      importReceipts = importReceipts.slice(0, 30);
      const persistence = persistState();
      if (!persistence.ok) {
        snapshot = previousSnapshot;
        importReceipts = previousReceipts;
        detail.result = { error: "網站未能保存課表：" + persistence.error, phase, importId, received: courses.length, saved: 0 };
        lastImportFailure = detail.result;
        renderConnectionState();
        showToast(detail.result.error, true);
        return;
      }
      // A persisted receipt is authoritative even if rendering later encounters an error.
      detail.result = receipt;
      phase = "畫面更新";
      noticeDismissed = false;
      const firstVisibleCourse = normalized.courses.map(function (course) { return course.date; })
        .sort().find(function (day) { return weekdayNumber(day) <= 5; });
      if (firstVisibleCourse && !currentWeekDates().some(function (day) {
        return normalized.courses.some(function (course) { return course.date === day; });
      })) {
        const targetMonday = addDays(firstVisibleCourse, 1 - weekdayNumber(firstVisibleCourse));
        const distance = dateAtNoon(targetMonday) - dateAtNoon(startOfCurrentWeek());
        weekOffset += Math.round(distance / (7 * 86400000));
      }
      renderAll();
      showToast("已由 OneCampus 同步助手保存 " + normalized.courses.length + " 筆課程。" +
        (normalized.duplicatesRemoved ? " 已合併 " + normalized.duplicatesRemoved + " 筆完全重複資料。" : "") +
        (pendingOverlaps ? " 有 " + pendingOverlaps + " 組不同課程重疊，已並排保留。" : ""));
    } catch (error) {
      if (phase === "畫面更新" && detail.result) {
        detail.result.displayWarning = "資料已保存，但畫面更新失敗，請重新整理。";
        return;
      }
      const message = error.message || "OneCampus 課表無法匯入。";
      const failure = { importId: importId || "rejected-" + receivedAt, received: courses.length, saved: 0, failed: courses.length, error: message, phase, savedAt: receivedAt, googleSync: "not-run" };
      importReceipts = [failure, ...importReceipts.filter(item => item.importId !== importId)].slice(0, 30);
      persistState();
      detail.result = failure;
      renderConnectionState();
      renderHistory();
      showToast(message, true);
    }
  }

  function importReviewMessage(duplicates, pending) {
    const messages = [];
    if (duplicates) messages.push("已合併 " + duplicates + " 筆完全重複課程。");
    if (pending) messages.push("有 " + pending + " 組不同課程重疊，已保留並排顯示。");
    return messages.join(" ");
  }

  function renderAll() {
    renderCalendar();
    renderTodayLabel();
    renderConnectionState();
    renderHistory();
    renderSelectedContacts();
    resetAvailabilityResults();
  }

  function showGuideStep(index, focus = true) {
    guideStep = Math.max(0, Math.min(guideTitles.length - 1, index));
    for (let i = 0; i < guideTitles.length; i++) document.getElementById("guideStep" + i).hidden = i !== guideStep;
    document.getElementById("firstVisitTitle").textContent = guideTitles[guideStep];
    document.getElementById("guideProgressText").textContent = "步驟 " + (guideStep + 1) + " / " + guideTitles.length;
    document.getElementById("guideProgress").value = guideStep + 1;
    document.getElementById("guideBack").disabled = guideStep === 0;
    document.getElementById("guideSkipStep").hidden = guideStep === 0 || guideStep === guideTitles.length - 1;
    document.getElementById("firstVisitDone").textContent = guideStep === guideTitles.length - 1 ? "開始使用客製曆" : "下一步";
    document.getElementById("guideBody").scrollTop = 0;
    document.getElementById("guideFeedback").textContent = "";
    try { localStorage.setItem(GUIDE_STEP_KEY, String(guideStep)); } catch (error) { /* Keep step in memory. */ }
    if (focus) document.getElementById("firstVisitTitle").focus();
  }

  function openGuide() {
    const dialog = document.getElementById("firstVisitDialog");
    if (dialog.open) return;
    let savedStep = 0;
    try { savedStep = Number(localStorage.getItem(GUIDE_STEP_KEY) || 0); } catch (error) { /* Start from the first step. */ }
    showGuideStep(Number.isInteger(savedStep) ? savedStep : 0, false);
    renderConnectionState();
    renderSearchPermissions();
    renderCampusCommunication();
    dialog.showModal();
    document.getElementById("firstVisitTitle").focus();
  }

  function closeGuide(completed = false, view = "") {
    try {
      localStorage.setItem(ONBOARDING_KEY, "true");
      if (completed) localStorage.removeItem(GUIDE_STEP_KEY);
    } catch (error) { /* Dismiss for this visit. */ }
    document.getElementById("firstVisitDialog").close();
    if (view) setActiveView(view);
  }

  async function copyExtensionManager(target) {
    const address = "chrome://extensions/";
    try {
      await navigator.clipboard.writeText(address);
      target.textContent = "已複製";
      if (target.id === "guideCopyExtensions") target.textContent = "已複製管理頁網址";
    } catch (error) {
      if (target.id === "guideCopyExtensions") document.getElementById("guideCopyFeedback").textContent = "請手動複製 chrome://extensions/";
      else target.textContent = "請手動複製上方網址";
    }
  }

  function openConnectionSection(id) {
    setActiveView("connections");
    const heading = document.getElementById(id);
    heading.setAttribute("tabindex", "-1");
    if (typeof heading.focus === "function") heading.focus({ preventScroll: true });
    if (typeof heading.scrollIntoView === "function") heading.scrollIntoView({ block: "center" });
  }

  function refreshConnectionStatus() {
    renderConnectionState();
    renderSearchPermissions();
    checkCampusCommunication();
  }

  function bindEvents() {
    for (const button of document.querySelectorAll(".nav-item")) {
      button.addEventListener("click", function () { setActiveView(button.dataset.view); });
    }
    for (const button of document.querySelectorAll("[data-open-view]")) {
      button.addEventListener("click", function (event) { event.preventDefault(); setActiveView(button.dataset.openView); });
    }
    document.getElementById("settingsConnectGoogleBtn").addEventListener("click", () => connectGoogle());
    document.getElementById("settingsSwitchGoogleBtn").addEventListener("click", () => connectGoogle({ switchAccount: true }));
    for (const id of ["settingsBasicGoogleBtn", "guideBasicGoogleBtn"]) {
      document.getElementById(id).addEventListener("click", () => connectGoogle({ basicOnly: true }));
    }
    document.getElementById("disconnectGoogleBtn").addEventListener("click", function () {
      if (working) return;
      window.SyncHubGoogle.disconnect();
      googleConnectionError = "";
      allowBasicGoogle = false;
      googleBusyByDate = {};
      googleBusyFetchedAt = "";
      clearContactContext();
      renderSearchPermissions();
      renderCalendar();
      renderConnectionState();
      showToast("已中斷 Google 連線。");
    });
    elements.syncCalendarBtn.addEventListener("click", syncCalendar);
    document.getElementById("openOneCampusBtn").addEventListener("click", openOneCampus);
    document.getElementById("settingsOpenCampusBtn").addEventListener("click", openOneCampus);
    elements.searchConnectGoogleBtn.addEventListener("click", () => openConnectionSection("googleSettingsTitle"));
    const helpDialog = document.getElementById("extensionHelpDialog");
    function showExtensionHelp() { if (!helpDialog.open) helpDialog.showModal(); }
    document.getElementById("settingsExtensionHelpBtn").addEventListener("click", showExtensionHelp);
    document.querySelectorAll("[data-extension-help]").forEach(button => button.addEventListener("click", showExtensionHelp));
    document.getElementById("closeExtensionHelp").addEventListener("click", function () { helpDialog.close(); });
    document.getElementById("finishExtensionHelp").addEventListener("click", function () { helpDialog.close(); });
    document.getElementById("helpOpenCampusBtn").addEventListener("click", openOneCampus);
    document.getElementById("helpCopyExtensions").addEventListener("click", event => copyExtensionManager(event.currentTarget));
    const firstVisitDialog = document.getElementById("firstVisitDialog");
    firstVisitDialog.addEventListener("close", function () {
      try { localStorage.setItem(ONBOARDING_KEY, "true"); } catch (error) { /* Dismiss for this visit. */ }
    });
    document.getElementById("setupHelpBtn").addEventListener("click", openGuide);
    document.getElementById("firstVisitClose").addEventListener("click", () => closeGuide());
    document.getElementById("guideSkip").addEventListener("click", () => closeGuide(true));
    document.getElementById("guideSkipStep").addEventListener("click", () => showGuideStep(guideStep + 1));
    document.getElementById("guideBack").addEventListener("click", () => showGuideStep(guideStep - 1));
    document.getElementById("guideDontShow").addEventListener("change", event => {
      if (event.target.checked) {
        try { localStorage.setItem(ONBOARDING_KEY, "true"); } catch (error) { /* Browser storage unavailable. */ }
      }
    });
    document.getElementById("firstVisitDone").addEventListener("click", () => {
      if (guideStep < guideTitles.length - 1) showGuideStep(guideStep + 1);
      else closeGuide(true, "calendar");
    });
    document.getElementById("firstVisitAvailability").addEventListener("click", () => closeGuide(true, "availability"));
    document.getElementById("firstVisitConnections").addEventListener("click", () => closeGuide(true, "connections"));
    document.getElementById("guideConnectGoogle").addEventListener("click", () => connectGoogle());
    document.getElementById("guideSyncCalendar").addEventListener("click", syncCalendar);
    document.getElementById("guideCopyExtensions").addEventListener("click", event => copyExtensionManager(event.currentTarget));
    document.getElementById("googleStatusLink").addEventListener("click", () => openConnectionSection("googleSettingsTitle"));
    document.getElementById("campusStatusLink").addEventListener("click", () => openConnectionSection("campusSettingsTitle"));
    for (const id of ["checkCampusStatusBtn", "guideCheckCampus"]) {
      document.getElementById(id).addEventListener("click", () => checkCampusCommunication(true));
    }
    elements.previousWeekBtn.addEventListener("click", function () { weekOffset -= 1; renderCalendar(); });
    elements.nextWeekBtn.addEventListener("click", function () { weekOffset += 1; renderCalendar(); });
    elements.thisWeekBtn.addEventListener("click", function () { weekOffset = 0; renderCalendar(); });
    elements.refreshBusyBtn.addEventListener("click", refreshGoogleBusy);
    document.getElementById("dismissNotice").addEventListener("click", function () {
      noticeDismissed = true;
      elements.sourceNotice.hidden = true;
    });
    document.getElementById("profilePhoto").addEventListener("error", event => { event.currentTarget.hidden = true; });
    elements.contactSearchForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!composingName) scheduleContactSearch(true);
    });
    elements.contactSearchInput.addEventListener("compositionstart", function () {
      composingName = true;
      cancelContactSearch();
    });
    elements.contactSearchInput.addEventListener("compositionend", function () {
      composingName = false;
      scheduleContactSearch();
    });
    elements.contactSearchInput.addEventListener("input", function (event) {
      if (!composingName && !event.isComposing) scheduleContactSearch();
    });
    elements.contactResults.addEventListener("click", function (event) {
      const button = event.target.closest("[data-add-contact]");
      if (!button) return;
      const contact = searchedContacts[Number(button.dataset.addContact)];
      if (contact) addSelectedContact(contact.name, contact.email);
    });
    elements.selectedPeople.addEventListener("click", function (event) {
      const button = event.target.closest("[data-remove-contact]");
      if (!button) return;
      selectedContacts.splice(Number(button.dataset.removeContact), 1);
      renderSelectedContacts();
      renderSearchContacts();
      resetAvailabilityResults();
    });
    function updateDurationField() {
      elements.customDurationField.hidden = elements.meetingDuration.value !== "custom";
    }
    updateDurationField();
    elements.meetingDuration.addEventListener("change", function () {
      updateDurationField();
      resetAvailabilityResults();
    });
    elements.customDuration.addEventListener("input", resetAvailabilityResults);
    document.getElementById("meetingRange").addEventListener("change", resetAvailabilityResults);
    elements.findSlotsBtn.addEventListener("click", findAvailableSlots);
    document.getElementById("manualEventBtn").addEventListener("click", () => openEventEditor());
    elements.slotResults.addEventListener("click", event => {
      const button = event.target.closest("[data-event-slot]");
      if (button) openEventSlot(Number(button.dataset.eventSlot));
    });
    document.getElementById("eventForm").addEventListener("submit", submitEvent);
    const eventDialog = document.getElementById("eventDialog");
    eventDialog.addEventListener("cancel", event => { if (workKind === "event") event.preventDefault(); });
    eventDialog.addEventListener("close", () => { eventDraft = null; });
    document.getElementById("cancelEventBtn").addEventListener("click", () => eventDialog.close());
    document.getElementById("eventGoogleSettingsBtn").addEventListener("click", () => {
      eventDialog.close();
      openConnectionSection("googleSettingsTitle");
    });
    elements.exportBackupBtn.addEventListener("click", exportBackup);
    elements.chooseRestoreBtn.addEventListener("click", function () { elements.restoreBackupInput.click(); });
    elements.restoreBackupInput.addEventListener("change", function () {
      const revision = ++restoreRevision;
      pendingRestore = null;
      setRestorePreview("", false);
      const file = elements.restoreBackupInput.files && elements.restoreBackupInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        if (revision !== restoreRevision) return;
        try {
          pendingRestore = validateBackup(JSON.parse(String(reader.result || "")));
          setRestorePreview(describeBackup(pendingRestore), true);
        } catch (error) {
          pendingRestore = null;
          setRestorePreview("", false);
          elements.restoreBackupInput.value = "";
          showToast(error.message || "備份檔無法讀取。", true);
        }
      };
      reader.onerror = function () {
        if (revision !== restoreRevision) return;
        elements.restoreBackupInput.value = "";
        showToast("無法讀取備份檔，請重新選擇。", true);
      };
      reader.readAsText(file, "utf-8");
    });
    elements.confirmRestoreBtn.addEventListener("click", confirmRestore);
    elements.cancelRestoreBtn.addEventListener("click", function () {
      restoreRevision++;
      pendingRestore = null;
      elements.restoreBackupInput.value = "";
      setRestorePreview("", false);
    });
    document.getElementById("clearDataBtn").addEventListener("click", clearLocalSchedule);
    window.addEventListener("focus", refreshConnectionStatus);
    window.addEventListener("online", refreshConnectionStatus);
    window.addEventListener("offline", refreshConnectionStatus);
    window.addEventListener("message", handleCampusReply);
    window.addEventListener("custom-calendar:authorization", () => {
      renderConnectionState();
      renderSearchPermissions();
    });
    if (typeof document.addEventListener === "function") document.addEventListener("visibilitychange", () => {
      if (!document.hidden) refreshConnectionStatus();
    });
  }

  bindEvents();
  renderSearchPermissions();
  window.addEventListener("study-planner:import", receiveOneCampusExtensionImport);
  window.addEventListener("study-planner:probe", function (event) {
    if (event.detail) event.detail.protocol = IMPORT_PROTOCOL;
  });
  window.addEventListener("storage", function (event) {
    if (event.key === GOOGLE_PROFILE_KEY || event.key === null) {
      if (window.SyncHubGoogle.refreshRememberedProfile()) {
        googleConnectionError = "";
        googleBusyByDate = {};
        googleBusyFetchedAt = "";
        clearContactContext();
        renderCalendar();
      }
      renderConnectionState();
      renderSearchPermissions();
    }
    if (event.key === STORAGE_KEY || event.key === null) {
      refreshStoredSchedule();
      renderAll();
    }
  });
  receiveOneCampusExtensionPayload();
  window.addEventListener("hashchange", receiveOneCampusExtensionPayload);
  renderAll();
  renderCampusCommunication();
  checkCampusCommunication();
  loadExtensionVersion();
  if (typeof window.setInterval === "function") window.setInterval(function () {
    if (!document.hidden) refreshConnectionStatus();
  }, 30000);
  try {
    const progress = localStorage.getItem(GUIDE_STEP_KEY);
    const previouslyConfigured = hasImportedSchedule() || Boolean(window.SyncHubGoogle.getProfile()?.email);
    if (localStorage.getItem(ONBOARDING_KEY) !== "true" && (progress !== null || !previouslyConfigured)) openGuide();
  } catch (error) {
    openGuide();
  }
})();
