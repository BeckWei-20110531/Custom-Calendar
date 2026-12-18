(function () {
  "use strict";

  const STORAGE_KEY = "sync-hub-local-state-v1";
  const ONBOARDING_KEY = "custom-calendar-onboarding-dismissed-v1";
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
    googleButtonLabel: document.getElementById("googleButtonLabel"),
    sidebarGoogleDot: document.getElementById("sidebarGoogleDot"),
    sidebarStatusTitle: document.getElementById("sidebarStatusTitle"),
    sidebarStatusText: document.getElementById("sidebarStatusText"),
    settingsCampusState: document.getElementById("settingsCampusState"),
    campusSetupNote: document.getElementById("campusSetupNote"),
    settingsGoogleState: document.getElementById("settingsGoogleState"),
    googleSetupNote: document.getElementById("googleSetupNote"),
    disconnectGoogleBtn: document.getElementById("disconnectGoogleBtn"),
    contactSearchForm: document.getElementById("contactSearchForm"),
    contactSearchInput: document.getElementById("contactSearchInput"),
    contactSearchButton: document.getElementById("contactSearchButton"),
    directoryAuthBtn: document.getElementById("directoryAuthBtn"),
    contactsAuthBtn: document.getElementById("contactsAuthBtn"),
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
  let authorizingSearch = false;
  const searchIssues = {};
  let recentContactsMemory = { owner: "", candidates: [] };
  let availabilityRevision = 0;
  const initialSlotResults = elements.slotResults.innerHTML;
  let googleBusyByDate = {};
  let googleBusyFetchedAt = "";
  let toastTimer = 0;
  let working = false;
  let pendingRestore = null;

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
        target.textContent = "最新 ZIP：v" + info.version + " · " + builtAt + " · SHA-256 " + info.sha256.slice(0, 12) + "…（已驗證）。已安裝版本不會自動更新；下載新版後請在 chrome://extensions 重新載入。";
      })
      .catch(function () {
        target.textContent = "ZIP 版本資訊尚未通過驗證；請重新打包後再部署。";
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
    return courses.sort(function (left, right) {
      return left.start.localeCompare(right.start);
    });
  }

  function allCourses() {
    return snapshot.courses.concat((snapshot.exceptions || []).map(function (exception) {
      return exception.replacement;
    }).filter(Boolean));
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
    const scheduledCourses = allCourses();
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
        const today = dateString === taipeiDateString(new Date());
        return '<div class="calendar-day-head' + (today ? " today" : "") + '">' +
          '<span>週' + DAY_NAMES[weekdayNumber(dateString) - 1] + '</span>' +
          '<strong>' + dateString.slice(8, 10) + '</strong></div>';
      }).join("") +
      '</div><div class="calendar-body" style="--track-height:' + ((visibleEndHour - visibleStartHour) * HOUR_HEIGHT) + 'px">' + renderTimeAxis() +
      dates.map(renderDayTrack).join("") + '</div>';

    const count = dates.reduce(function (total, dateString) {
      return total + coursesForDate(dateString).length;
    }, 0);
    const busyLoaded = dates.every(function (dateString) {
      return Object.prototype.hasOwnProperty.call(googleBusyByDate, dateString);
    });
    elements.summaryCourseCount.textContent = String(count);
    elements.weekSubheading.textContent = count
      ? "本週共 " + count + " 堂課 · " + (busyLoaded
        ? "Google 忙碌時段已載入" + (googleBusyFetchedAt ? " · " + new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(googleBusyFetchedAt)) : "")
        : "可更新 Google 忙碌時段")
      : "這週沒有已匯入的課程";
  }

  function renderTimeAxis() {
    const labels = [];
    for (let hour = visibleStartHour; hour <= visibleEndHour; hour += 1) {
      const text = String(hour).padStart(2, "0") + ":00";
      labels.push('<span class="time-label" style="top:' + (hour - visibleStartHour) * HOUR_HEIGHT + 'px">' + text + '</span>');
    }
    return '<div class="time-axis" style="height:var(--track-height)">' + labels.join("") + '</div>';
  }

  function renderDayTrack(dateString) {
    const busyEvents = (googleBusyByDate[dateString] || []).map(function (busy) {
      const top = ((busy.start - visibleStartHour * 60) / 60) * HOUR_HEIGHT + 1;
      const height = Math.max(6, ((busy.end - busy.start) / 60) * HOUR_HEIGHT - 2);
      return '<div class="google-busy-slot" style="top:' + top + 'px;height:' + height +
        'px" title="Google 忙碌時段 ' + formatClock(busy.start) + '–' + formatClock(busy.end) +
        '" aria-label="Google 忙碌時段 ' + formatClock(busy.start) + ' 至 ' + formatClock(busy.end) + '"></div>';
    }).join("");
    const events = coursesForDate(dateString).map(function (course) {
      const start = clockMinutes(course.start);
      const end = clockMinutes(course.end);
      const visibleStart = Math.max(start, visibleStartHour * 60);
      const visibleEnd = Math.min(end, visibleEndHour * 60);
      if (visibleEnd <= visibleStart) return "";
      const top = ((visibleStart - visibleStartHour * 60) / 60) * HOUR_HEIGHT + 2;
      const height = Math.max(31, ((visibleEnd - visibleStart) / 60) * HOUR_HEIGHT - 4);
      const location = course.location ? '<small>' + escapeHTML(course.location) + '</small>' : "";
      const time = '<small class="event-time">' + course.start + '–' + course.end + '</small>';
      return '<article class="course-event' + (course.date ? " one-off" : "") +
        '" style="top:' + top + 'px;height:' + height + 'px" title="' +
        escapeHTML(course.title + " " + course.start + "–" + course.end) + '">' +
        '<strong>' + escapeHTML(course.title) + '</strong>' + location + time + '</article>';
    }).join("");
    return '<div class="day-track" style="height:var(--track-height)" data-date="' + dateString + '">' + busyEvents + events + '</div>';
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
    const connected = Boolean(profile && profile.email);
    const imported = hasImportedSchedule();
    const hasWeeklyCourses = imported && snapshot.courses.some(function (course) { return Boolean(course.weekday); });
    const hasTermRange = Boolean(snapshot.termStart && snapshot.termEnd);
    const hasCompleteCoverage = hasVerifiedTermCoverage(snapshot);
    const coverageLabel = hasCompleteCoverage ? "整學期完整" : snapshot.oneCampusTerm ? "已讀取學期課表" : "單週／部分資料";

    elements.googleButtonLabel.textContent = connected ? "重新授權" : "連結 Google";
    elements.summaryGoogleState.textContent = connected ? "已連結" : "未連線";
    elements.calendarStatus.textContent = connected ? profile.email : "尚未連線";
    elements.calendarIndicator.classList.toggle("connected", connected);
    elements.sidebarGoogleDot.classList.toggle("connected", connected);
    elements.sidebarStatusTitle.textContent = connected ? "Google 已連結" : "Google 尚未連線";
    elements.sidebarStatusText.textContent = connected
      ? "忙碌時段查詢與課表日曆已可使用。"
      : "連結後即可讀取忙碌時段並同步課表。";
    elements.settingsGoogleState.textContent = connected ? "已連結" : "未連線";
    elements.settingsGoogleState.classList.toggle("ready", connected);
    elements.disconnectGoogleBtn.hidden = !connected;
    elements.googleSetupNote.textContent = connected
      ? "已連結 " + profile.email + "。Google 授權 Token 僅保存在目前頁面工作階段。"
      : "尚未連線。Google OAuth Client ID 需由網站管理者設定。";

    elements.oneCampusStatus.textContent = imported
      ? (snapshot.courses.length + " 筆課程 · " + coverageLabel)
      : "尚未由小工具同步";
    elements.oneCampusIndicator.classList.toggle("connected", imported && hasCompleteCoverage);
    elements.settingsCampusState.textContent = imported ? "已同步" : "未連線";
    elements.settingsCampusState.classList.toggle("ready", imported && hasCompleteCoverage);
    elements.campusSetupNote.textContent = imported
      ? "來源：" + snapshot.source + " · " + snapshot.courses.length + " 筆課程" +
        (snapshot.capturedAt ? " · " + new Date(snapshot.capturedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", hour12: false }) : "")
      : "目前等待 OneCampus 小工具傳送課表。";

    const ready = connected && imported && hasCompleteCoverage && (!hasWeeklyCourses || hasTermRange);
    elements.syncStatePill.textContent = ready ? "可同步" : (imported ? "需檢查" : "待設定");
    elements.syncStatePill.classList.toggle("ready", ready);
    elements.syncStatePill.classList.toggle("warning", imported && !hasCompleteCoverage);
    elements.syncCalendarBtn.disabled = working;
    elements.syncCalendarBtn.textContent = working ? "同步中…" : "同步課表至 Google 日曆";
    elements.syncFootnote.textContent = !imported
      ? "先在 OneCampus 課表頁使用小工具傳送完整課表，再同步至專屬日曆。"
      : !hasCompleteCoverage
        ? "目前課表已保存在網站。Google 日曆的整學期同步尚未開放。"
        : hasWeeklyCourses && !hasTermRange
          ? "每週課程需要學期起迄日，請重新匯入包含學期範圍的資料。"
        : connected
          ? "只更新同頻建立並標記的課表事件，不會修改其他日曆。"
          : "連結 Google 後即可建立專屬課表日曆。";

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
      elements.sourceNoticeText.innerHTML = "<strong>課表尚未匯入。</strong>在已登入的 OneCampus 課表頁按小工具的「讀取整學期課表」。";
    } else if (imported && !hasCompleteCoverage) {
      elements.demoBadge.hidden = false;
      elements.demoBadge.textContent = snapshot.oneCampusTerm ? "已匯入學期課表" : "資料待確認";
      elements.sourceNotice.hidden = false;
      elements.sourceNoticeText.textContent = snapshot.oneCampusTerm
        ? "已匯入 OneCampus 課表。請使用上一週和下一週查看各週課程。"
        : "目前是單週或部分課程資料。其他既有週次已保留，整學期 Google 同步已暫停。";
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
    if (!history.length) {
      elements.syncHistory.innerHTML = '<p class="empty-history">尚無同步記錄。</p>';
      return;
    }
    elements.syncHistory.innerHTML = history.map(function (entry) {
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

  function setWorking(value) {
    working = Boolean(value);
    elements.syncCalendarBtn.disabled = working;
    elements.syncCalendarBtn.textContent = working ? "同步中…" : "同步課表至 Google 日曆";
    elements.findSlotsBtn.disabled = working;
    elements.contactSearchButton.disabled = working;
    elements.refreshBusyBtn.disabled = working;
    if (working) elements.findSlotsBtn.textContent = "查詢中…";
    else elements.findSlotsBtn.textContent = "搜尋未來 30 天";
    renderSearchPermissions();
  }

  async function connectGoogle() {
    setWorking(true);
    try {
      const previousProfile = window.SyncHubGoogle.getProfile();
      const profile = await window.SyncHubGoogle.connect();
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
      let busyCount = null;
      let busyError = null;
      try {
        busyCount = await fetchGoogleBusyData();
      } catch (error) {
        busyError = error;
      }
      renderConnectionState();
      if (busyError) showToast("Google 已連結，但忙碌時段讀取失敗。", true);
      else showToast("已連結 " + (profile.email || "Google 帳戶") + "，並讀取 " + busyCount + " 段忙碌時段。");
    } catch (error) {
      showToast(error.message || "Google 連線失敗。", true);
    } finally {
      setWorking(false);
      renderConnectionState();
    }
  }

  async function syncCalendar() {
    if (!snapshot || !snapshot.courses.length) {
      showToast("請先使用 OneCampus 小工具傳送課表。", true);
      return;
    }
    if (!hasVerifiedTermCoverage(snapshot)) {
      showToast("目前資料不是經驗證的整學期完整快照；為保護其他週課程及 Google 日曆事件，已停止整學期同步與刪除。", true);
      return;
    }

    setWorking(true);
    try {
      const result = await window.SyncHubGoogle.syncCourses(snapshot);
      lastSyncAt = new Date().toISOString();
      addHistory("課表 → Google 日曆", "新增 " + result.added + " · 更新 " + result.updated + " · 移除 " + result.removed, false);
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
    const completeness = value && value.completeness || {};
    return value && value.completeSnapshot === true &&
      completeness.status === "term-complete" && completeness.integrity === true &&
      completeness.coverageVerified === true && Array.isArray(completeness.weeksExpected) &&
      completeness.weeksExpected.length > 0 && Array.isArray(completeness.weeksRead) &&
      completeness.weeksRead.length === completeness.weeksExpected.length &&
      completeness.weeksExpected.every(function (week) { return completeness.weeksRead.includes(week); }) &&
      Boolean(value.termStart && value.termEnd);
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
    const profile = window.SyncHubGoogle.getProfile();
    if (!profile || !profile.email) {
      showToast("請先連結 Google 帳戶。", true);
      return;
    }
    setWorking(true);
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
    const previousSnapshot = snapshot;
    snapshot = hasVerifiedTermCoverage(normalized)
      ? normalized
      : mergeIncompleteSnapshot(snapshot, normalized);
    stored.snapshot = snapshot;
    const persisted = persistState();
    if (!persisted.ok) {
      snapshot = previousSnapshot;
      stored.snapshot = previousSnapshot;
      throw new Error("網站未能保存課表：" + persisted.error);
    }
    renderAll();
    showToast(hasVerifiedTermCoverage(normalized)
      ? "已匯入經驗證的整學期課表，共 " + normalized.courses.length + " 筆課程。"
      : "已匯入 " + normalized.courses.length + " 筆" + (normalized.completeness.status === "single-week" ? "單週" : "部分週次") + "課程；保留其他既有課程，Google 整學期刪除同步已鎖定。", true);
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
    return {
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
      exceptions: Array.from(exceptions.values())
    };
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
    elements.selectedPeople.innerHTML = selectedContacts.map(function (contact, index) {
      return '<span class="selected-person">' + escapeHTML(contact.name) +
        '<button type="button" data-remove-contact="' + index + '" aria-label="移除 ' + escapeHTML(contact.name) + '">×</button></span>';
    }).join("");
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
    elements.searchConnectGoogleBtn.hidden = state.connected && state.calendar && !searchIssues.calendar;
    elements.searchConnectGoogleBtn.textContent = window.SyncHubGoogle.getProfile() ? "重新連結 Google" : "連結 Google";
    elements.searchConnectGoogleBtn.disabled = authorizingSearch || working;
    const directoryReady = state.directory && !searchIssues.directory?.blocked;
    const contactsReady = state.contacts && !searchIssues.contacts?.blocked;
    elements.directoryAuthBtn.disabled = !state.email || working || authorizingSearch || directoryReady;
    elements.contactsAuthBtn.disabled = !state.email || working || authorizingSearch || contactsReady;
    elements.directoryAuthBtn.textContent = directoryReady ? "學校目錄已授權" : (searchIssues.directory ? "重新授權學校目錄" : "授權學校目錄");
    elements.contactsAuthBtn.textContent = contactsReady ? "個人聯絡人已授權" : (searchIssues.contacts ? "重新授權個人聯絡人" : "授權個人聯絡人");
    const notices = Object.values(searchIssues).map(issue => issue.message);
    elements.searchPermissionStatus.textContent = notices.join(" ") || (!state.email
      ? "請先連結學校 Google 帳號，接著授權學校目錄。"
      : directoryReady ? "學校目錄唯讀授權已取得。可直接輸入姓名搜尋。" : "按「授權學校目錄」開啟組織姓名搜尋。");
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

  async function requestSearchAuthorization(source) {
    if (authorizingSearch || working) return;
    const owner = window.SyncHubGoogle.searchAuthorizationState().email;
    authorizingSearch = true;
    cancelContactSearch();
    delete searchIssues[source];
    renderSearchPermissions();
    setContactSearchStatus("等待 Google 授權…");
    try {
      await window.SyncHubGoogle.authorizePeopleSearch(source);
      setContactSearchStatus("授權完成，可以搜尋。");
    } catch (error) {
      if (window.SyncHubGoogle.searchAuthorizationState().email === owner) {
        searchIssues[source] = { message: error.message || "Google 授權未完成。", blocked: true };
      }
    } finally {
      authorizingSearch = false;
      renderSearchPermissions();
      if (window.SyncHubGoogle.searchAuthorizationState().email !== owner) return;
      if (searchIssues[source]) {
        setContactSearchStatus(searchIssues[source].message, true);
        if (elements.contactSearchInput.value.trim()) scheduleContactSearch(true);
      } else {
        scheduleContactSearch(true);
      }
    }
  }

  function resetAvailabilityResults() {
    availabilityRevision += 1;
    elements.availabilityFeedback.textContent = "";
    elements.slotCount.textContent = "0 個時段";
    elements.slotResults.classList.add("empty-results");
    elements.slotResults.innerHTML = initialSlotResults;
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
    elements.slotCount.textContent = totalSlots + " 個時段";
    elements.slotResults.classList.toggle("empty-results", !available.length);
    if (!available.length) {
      elements.slotResults.innerHTML =
        '<div class="empty-state"><span class="empty-orbit" aria-hidden="true"><i></i><i></i></span>' +
        '<strong>未找到符合條件的時段</strong><p>可縮短最短空檔，或改選列出全部空檔。</p></div>';
      return totalSlots;
    }

    elements.slotResults.innerHTML = available.map(function (day) {
      return '<section class="slot-day"><div class="slot-day-heading"><span>' +
        escapeHTML(dateLabel(day.date, false)) + '</span><small>' + day.slots.length + ' 個時段</small></div>' +
        '<div class="slot-chip-list">' + day.slots.map(function (slot) {
          return '<span class="slot-chip">' + slot.start + ' – ' + slot.end + ' · ' + formatSlotDuration(slot.seconds) + '</span>';
        }).join("") + '</div></section>';
    }).join("");
    return totalSlots;
  }

  async function findAvailableSlots() {
    const profile = window.SyncHubGoogle.getProfile();
    if (!profile || !profile.email) {
      elements.availabilityFeedback.textContent = "請先連結 Google 帳戶。";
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
    setWorking(true);
    elements.availabilityFeedback.textContent = "";
    try {
      const today = taipeiDateString(new Date());
      const dates = Array.from({ length: AVAILABILITY_DAYS }, function (_, index) { return addDays(today, index); }).filter(function (dateString) {
        const day = weekdayNumber(dateString);
        return day >= 1 && day <= 5;
      });
      const lastDate = addDays(today, AVAILABILITY_DAYS);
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
        '<strong>無法確認共同空檔</strong><p>' + escapeHTML(error.message || "請確認 Google 授權與日曆分享狀態。") + '</p></div>';
      elements.slotResults.classList.add("empty-results");
      elements.slotCount.textContent = "無法查詢";
      elements.availabilityFeedback.textContent = "";
    } finally {
      setWorking(false);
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
    if (!state || typeof state !== "object") throw new Error("備份缺少本機課表資料。");
    if (state.snapshot && Array.isArray(state.snapshot.courses) && state.snapshot.courses.length) {
      const schedule = state.snapshot;
      if (schedule.hideUndatedOneCampus) {
        const dated = schedule.courses.filter(function (course) { return course.date; });
        const undated = schedule.courses.filter(function (course) { return !course.date; });
        if (dated.length) window.OneCampusData.normalizeSnapshot({ courses: dated });
        if (undated.length) window.OneCampusData.normalizeSnapshot({ ...schedule, courses: undated });
      } else {
        window.OneCampusData.normalizeSnapshot(schedule);
      }
    }
    for (const key of ["calendarRecords", "googleProfile"]) {
      if (value.appData[key] !== null && value.appData[key] !== undefined) JSON.parse(value.appData[key]);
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
    if (!pendingRestore) return;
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
      restoreStorageValue(GOOGLE_PROFILE_KEY, data.googleProfile);
      restoreStorageValue(ONBOARDING_KEY, data.onboardingDismissed);
      if (localStorage.getItem(STORAGE_KEY) !== JSON.stringify(data.state)) throw new Error("瀏覽器未確認寫入還原資料。");
      stored = loadStoredState();
      snapshot = snapshotForDisplay(stored.snapshot);
      history = Array.isArray(stored.history) ? stored.history.slice(0, 8) : [];
      importReceipts = Array.isArray(stored.importReceipts) ? stored.importReceipts.slice(0, 30) : [];
      lastSyncAt = stored.lastSyncAt || "";
      pendingRestore = null;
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
      showToast("還原失敗，已嘗試保留原本資料：" + (error.message || "未知錯誤"), true);
    }
  }

  function clearLocalSchedule() {
    if (!window.confirm("要清除這台裝置保存的課表與同步記錄嗎？Google 日曆中的課程不會被刪除。")) return;
    snapshot = emptySnapshot;
    stored.snapshot = snapshot;
    history = [];
    lastSyncAt = "";
    persistState();
    renderAll();
    showToast("本機課表資料已清除。");
  }

  function receiveOneCampusExtensionImport(event) {
    const detail = event && event.detail;
    if (!detail || detail.source !== "planner-sync-extension" || !detail.payload || detail.payload.kind !== "courses") return;
    try {
      const courses = Array.isArray(detail.payload.items) ? detail.payload.items : [];
      const importId = String(detail.payload.importId || "").trim();
      if (!importId) throw new Error("匯入資料缺少識別碼，已拒絕保存。");
      const existingReceipt = importReceipts.find(function (receipt) { return receipt.importId === importId; });
      if (existingReceipt) {
        detail.result = Object.assign({ duplicate: true }, existingReceipt);
        return;
      }
      if (!courses.length) throw new Error("匯入資料沒有課程，已保留原有課表。");
      const missingDates = courses.filter(function (course) { return !window.OneCampusData.validDate(course?.date); });
      if (missingDates.length) {
        throw new Error("收到的課程缺少實際上課日期。請更新 OneCampus 小工具，再按「讀取整學期課表」。");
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
      const receipt = {
        importId,
        received: courses.length,
        saved: normalized.courses.length,
        failed: Math.max(0, courses.length - normalized.courses.length),
        added,
        updated,
        skipped: Number(detail.payload.skipped || 0),
        savedAt: new Date().toISOString()
      };
      importReceipts.unshift(receipt);
      importReceipts = importReceipts.slice(0, 30);
      const persistence = persistState();
      if (!persistence.ok) {
        snapshot = previousSnapshot;
        importReceipts = previousReceipts;
        detail.result = { error: "網站未能保存課表：" + persistence.error };
        return;
      }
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
      detail.result = receipt;
      showToast("已由 OneCampus 同步助手更新 " + normalized.courses.length + " 筆課程。");
    } catch (error) {
      detail.result = { error: error.message || "OneCampus 課表無法匯入。" };
    }
  }

  function renderAll() {
    renderCalendar();
    renderTodayLabel();
    renderConnectionState();
    renderHistory();
    renderSelectedContacts();
    resetAvailabilityResults();
  }

  function bindEvents() {
    for (const button of document.querySelectorAll(".nav-item")) {
      button.addEventListener("click", function () { setActiveView(button.dataset.view); });
    }
    for (const button of document.querySelectorAll("[data-open-view]")) {
      button.addEventListener("click", function () { setActiveView(button.dataset.openView); });
    }
    document.getElementById("connectGoogleTop").addEventListener("click", connectGoogle);
    document.getElementById("settingsConnectGoogleBtn").addEventListener("click", connectGoogle);
    document.getElementById("disconnectGoogleBtn").addEventListener("click", function () {
      window.SyncHubGoogle.disconnect();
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
    document.querySelectorAll("[data-connect-google]").forEach(function (button) {
      button.addEventListener("click", connectGoogle);
    });
    const helpDialog = document.getElementById("extensionHelpDialog");
    function showExtensionHelp() { helpDialog.showModal(); }
    document.getElementById("settingsExtensionHelpBtn").addEventListener("click", showExtensionHelp);
    document.getElementById("closeExtensionHelp").addEventListener("click", function () { helpDialog.close(); });
    const firstVisitDialog = document.getElementById("firstVisitDialog");
    document.getElementById("firstVisitDone").addEventListener("click", function () {
      if (document.getElementById("dontShowSetupAgain").checked) {
        try { localStorage.setItem(ONBOARDING_KEY, "true"); } catch (error) { /* Dismiss only for this visit. */ }
      }
      firstVisitDialog.close();
    });
    document.getElementById("firstVisitConnections").addEventListener("click", function () {
      firstVisitDialog.close();
      setActiveView("connections");
    });
    elements.previousWeekBtn.addEventListener("click", function () { weekOffset -= 1; renderCalendar(); });
    elements.nextWeekBtn.addEventListener("click", function () { weekOffset += 1; renderCalendar(); });
    elements.thisWeekBtn.addEventListener("click", function () { weekOffset = 0; renderCalendar(); });
    elements.refreshBusyBtn.addEventListener("click", refreshGoogleBusy);
    document.getElementById("dismissNotice").addEventListener("click", function () {
      elements.sourceNotice.hidden = true;
    });
    elements.directoryAuthBtn.addEventListener("click", () => requestSearchAuthorization("directory"));
    elements.contactsAuthBtn.addEventListener("click", () => requestSearchAuthorization("contacts"));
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
    elements.findSlotsBtn.addEventListener("click", findAvailableSlots);
    elements.exportBackupBtn.addEventListener("click", exportBackup);
    elements.chooseRestoreBtn.addEventListener("click", function () { elements.restoreBackupInput.click(); });
    elements.restoreBackupInput.addEventListener("change", function () {
      const file = elements.restoreBackupInput.files && elements.restoreBackupInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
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
      reader.onerror = function () { showToast("無法讀取備份檔。", true); };
      reader.readAsText(file, "utf-8");
    });
    elements.confirmRestoreBtn.addEventListener("click", confirmRestore);
    elements.cancelRestoreBtn.addEventListener("click", function () {
      pendingRestore = null;
      elements.restoreBackupInput.value = "";
      setRestorePreview("", false);
    });
    document.getElementById("clearDataBtn").addEventListener("click", clearLocalSchedule);
  }

  bindEvents();
  renderSearchPermissions();
  window.addEventListener("study-planner:import", receiveOneCampusExtensionImport);
  receiveOneCampusExtensionPayload();
  window.addEventListener("hashchange", receiveOneCampusExtensionPayload);
  renderAll();
  loadExtensionVersion();
  try {
    if (localStorage.getItem(ONBOARDING_KEY) !== "true") document.getElementById("firstVisitDialog").showModal();
  } catch (error) {
    document.getElementById("firstVisitDialog").showModal();
  }
})();
