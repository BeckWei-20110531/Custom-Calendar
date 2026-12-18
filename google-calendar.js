(function () {
  "use strict";

  const CALENDAR_ID_KEY = "sync-hub-course-calendar-v1";
  const PROFILE_KEY = "sync-hub-google-profile-v1";
  const CALENDAR_NAME = "客製曆｜OneCampus 課表";
  const TIME_ZONE = "Asia/Taipei";
  const SCOPES = [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/calendar.readonly",
    "https://www.googleapis.com/auth/calendar.freebusy",
    "https://www.googleapis.com/auth/calendar.app.created",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly"
  ].join(" ");

  let accessToken = "";
  let tokenExpiresAt = 0;
  let identity = null;

  function configuredClientId() {
    const config = window.SYNC_HUB_CONFIG || {};
    return String(config.googleClientId || "").trim();
  }

  function loadGoogleIdentity() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      return Promise.resolve();
    }

    return new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.onload = resolve;
      script.onerror = function () {
        reject(new Error("無法載入 Google 登入服務。請檢查網路連線後重試。"));
      };
      document.head.appendChild(script);
    });
  }

  async function requestToken(prompt) {
    const clientId = configuredClientId();
    if (!clientId) {
      throw new Error("網站管理者尚未設定 Google OAuth Client ID。請在 Google Cloud Console 建立 Web 應用程式用戶端，並設定 config.js。");
    }

    await loadGoogleIdentity();
    return new Promise(function (resolve, reject) {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: SCOPES,
        callback: function (response) {
          if (response.error) {
            reject(new Error(response.error_description || response.error));
            return;
          }
          accessToken = response.access_token || "";
          tokenExpiresAt = Date.now() + Number(response.expires_in || 3600) * 1000;
          resolve(accessToken);
        },
        error_callback: function (error) {
          reject(new Error(error.message || "Google 授權未完成。"));
        }
      });

      client.requestAccessToken({ prompt: prompt || "" });
    });
  }

  async function getToken() {
    if (accessToken && Date.now() < tokenExpiresAt - 60000) return accessToken;
    return requestToken("");
  }

  async function connect() {
    const token = await requestToken("consent");
    const response = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: "Bearer " + token }
    });
    if (!response.ok) throw new Error(await apiErrorMessage(response, "讀取 Google 帳戶失敗"));
    identity = await response.json();
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify({
        email: identity.email || "",
        name: identity.name || "",
        connectedAt: new Date().toISOString()
      }));
    } catch (error) {
      // Connection state can still be used for this page session.
    }
    return identity;
  }

  function getProfile() {
    if (identity) return identity;
    try {
      identity = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
      return identity;
    } catch (error) {
      return null;
    }
  }

  function isConnected() {
    return Boolean(getProfile() && getProfile().email);
  }

  function disconnect() {
    if (accessToken && window.google && window.google.accounts && window.google.accounts.oauth2) {
      window.google.accounts.oauth2.revoke(accessToken, function () {});
    }
    accessToken = "";
    tokenExpiresAt = 0;
    identity = null;
    try {
      localStorage.removeItem(PROFILE_KEY);
    } catch (error) {
      // Disconnect from the current page even when local storage is unavailable.
    }
  }

  async function api(url, options, label) {
    const token = await getToken();
    const headers = Object.assign({}, options && options.headers, {
      Authorization: "Bearer " + token
    });
    if (options && options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(url, Object.assign({}, options || {}, { headers }));
    if (!response.ok) throw new Error(await apiErrorMessage(response, label || "Google API 要求失敗"));
    if (response.status === 204) return null;
    return response.json();
  }

  async function apiErrorMessage(response, label) {
    let message = "";
    try {
      const body = await response.json();
      message = body && body.error && body.error.message;
    } catch (error) {
      message = "";
    }
    return label + "（HTTP " + response.status + "）" + (message ? "：" + message : "");
  }

  async function getUserProfile() {
    if (getProfile() && getProfile().email) return getProfile();
    const token = await getToken();
    const response = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: "Bearer " + token }
    });
    if (!response.ok) throw new Error(await apiErrorMessage(response, "讀取 Google 帳戶失敗"));
    identity = await response.json();
    return identity;
  }

  function storedCalendarRecords() {
    try {
      const records = JSON.parse(localStorage.getItem(CALENDAR_ID_KEY) || "[]");
      if (Array.isArray(records)) return records.filter(function (record) {
        return record && record.id && record.email;
      });
      if (records && records.id && records.email) return [records];
      return [];
    } catch (error) {
      return [];
    }
  }

  async function ensureCourseCalendar() {
    const profile = await getUserProfile();
    const ownerEmail = profile.email || "";
    const savedCalendar = storedCalendarRecords().find(function (record) {
      return record.email.toLowerCase() === ownerEmail.toLowerCase();
    });

    if (savedCalendar) {
      try {
        const existing = await api(
          "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(savedCalendar.id),
          {},
          "確認客製曆課表日曆失敗"
        );
        if (existing && existing.id) {
          return { id: savedCalendar.id, summary: existing.summary || CALENDAR_NAME };
        }
      } catch (error) {
        if (!String(error.message).includes("HTTP 404")) throw error;
      }
    }

    const created = await api("https://www.googleapis.com/calendar/v3/calendars", {
      method: "POST",
      body: JSON.stringify({
        summary: CALENDAR_NAME,
        timeZone: TIME_ZONE,
        description: "由客製曆管理的 OneCampus 課表。"
      })
    }, "建立客製曆專屬課表日曆失敗");

    try {
      const records = storedCalendarRecords().filter(function (record) {
        return record.email.toLowerCase() !== ownerEmail.toLowerCase();
      });
      records.push({ id: created.id, email: ownerEmail });
      localStorage.setItem(CALENDAR_ID_KEY, JSON.stringify(records));
    } catch (error) {
      throw new Error("課表日曆已建立，但瀏覽器無法保存日曆 ID。請允許此網站使用本機儲存後重試。");
    }
    return { id: created.id, summary: created.summary || CALENDAR_NAME };
  }

  function isoDay(dateString) {
    const parts = dateString.split("-").map(Number);
    const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
    return day === 0 ? 7 : day;
  }

  function firstCourseDate(termStart, weekday) {
    const parts = termStart.split("-").map(Number);
    const firstDay = isoDay(termStart);
    const offset = (weekday - firstDay + 7) % 7;
    const result = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + offset));
    return result.toISOString().slice(0, 10);
  }

  function dateTimeUtc(dateString, clock) {
    return new Date(dateString + "T" + clock + ":00+08:00")
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(".000", "");
  }

  function eventBody(course, snapshot) {
    let startDate = course.date;
    const body = {
      summary: course.title,
      location: course.location || "",
      description: [
        "課表來源：OneCampus",
        course.teacher ? "教師：" + course.teacher : "",
        "由客製曆同步管理"
      ].filter(Boolean).join("\n"),
      visibility: "private",
      extendedProperties: {
        private: {
          syncHub: "onecampus-v1",
          syncKey: course.key
        }
      }
    };

    if (course.weekday) {
      if (!snapshot.termStart || !snapshot.termEnd) {
        throw new Error("每週課程缺少學期起迄日，請重新匯入包含學期範圍的完整課表。");
      }
      startDate = firstCourseDate(snapshot.termStart, course.weekday);
      if (startDate > snapshot.termEnd) return null;
      const dayCodes = ["", "MO", "TU", "WE", "TH", "FR", "SA", "SU"];
      const recurrence = [
        "RRULE:FREQ=WEEKLY;BYDAY=" + dayCodes[course.weekday] +
          ";UNTIL=" + snapshot.termEnd.replace(/-/g, "") + "T235959Z"
      ];
      const exceptions = (snapshot.exceptions || []).filter(function (exception) {
        return exception.sourceId === course.sourceId;
      });
      for (const exception of exceptions) {
        recurrence.push("EXDATE:" + dateTimeUtc(exception.date, course.start));
      }
      body.recurrence = recurrence;
    }

    body.start = { dateTime: startDate + "T" + course.start + ":00+08:00", timeZone: TIME_ZONE };
    body.end = { dateTime: startDate + "T" + course.end + ":00+08:00", timeZone: TIME_ZONE };
    return body;
  }

  async function listManagedEvents(calendarId) {
    const events = [];
    let pageToken = "";
    do {
      const query = new URLSearchParams({
        maxResults: "250",
        singleEvents: "false",
        privateExtendedProperty: "syncHub=onecampus-v1"
      });
      if (pageToken) query.set("pageToken", pageToken);
      const page = await api(
        "https://www.googleapis.com/calendar/v3/calendars/" +
          encodeURIComponent(calendarId) + "/events?" + query.toString(),
        {},
        "讀取客製曆已同步課程失敗"
      );
      events.push.apply(events, page.items || []);
      pageToken = page.nextPageToken || "";
    } while (pageToken);
    return events;
  }

  function managedKey(event) {
    return event.extendedProperties && event.extendedProperties.private &&
      event.extendedProperties.private.syncKey;
  }

  function sameEvent(existing, desired) {
    const oldStart = existing.start && (existing.start.dateTime || existing.start.date);
    const newStart = desired.start && (desired.start.dateTime || desired.start.date);
    const oldEnd = existing.end && (existing.end.dateTime || existing.end.date);
    const newEnd = desired.end && (desired.end.dateTime || desired.end.date);
    return existing.summary === desired.summary &&
      (existing.location || "") === (desired.location || "") &&
      (existing.description || "") === (desired.description || "") &&
      (existing.visibility || "default") === (desired.visibility || "default") &&
      oldStart === newStart &&
      oldEnd === newEnd &&
      JSON.stringify(existing.recurrence || []) === JSON.stringify(desired.recurrence || []);
  }

  async function deleteManagedEvent(calendarId, eventId) {
    const token = await getToken();
    const response = await fetch(
      "https://www.googleapis.com/calendar/v3/calendars/" +
        encodeURIComponent(calendarId) + "/events/" + encodeURIComponent(eventId),
      {
        method: "DELETE",
        headers: { Authorization: "Bearer " + token }
      }
    );
    if (response.ok || response.status === 404 || response.status === 410) return;
    throw new Error(await apiErrorMessage(response, "移除客製曆課表事件失敗"));
  }

  async function syncCourses(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.courses) || snapshot.courses.length === 0) {
      throw new Error("沒有可同步的課程。");
    }
    const completeness = snapshot.completeness || {};
    const completeCoverage = snapshot.completeSnapshot === true &&
      completeness.status === "term-complete" && completeness.integrity === true &&
      completeness.coverageVerified === true && Array.isArray(completeness.weeksExpected) &&
      completeness.weeksExpected.length > 0 && Array.isArray(completeness.weeksRead) &&
      completeness.weeksRead.length === completeness.weeksExpected.length &&
      completeness.weeksExpected.every(function (week) { return completeness.weeksRead.includes(week); }) &&
      Boolean(snapshot.termStart && snapshot.termEnd);
    if (!completeCoverage) {
      throw new Error("目前資料不是經驗證的整學期完整快照；為保護其他週課程及 Google 日曆事件，已停止整學期同步與刪除。請完成並驗證整學期資料後再試。");
    }

    const desired = new Map();
    for (const course of snapshot.courses) {
      const body = eventBody(course, snapshot);
      if (body) desired.set(course.key, body);
    }
    for (const exception of (snapshot.exceptions || [])) {
      if (!exception.replacement) continue;
      const body = eventBody(exception.replacement, snapshot);
      if (body) desired.set(exception.replacement.key, body);
    }
    if (!desired.size) throw new Error("課程日期都不在學期範圍內，沒有可同步的事件。");

    const calendar = await ensureCourseCalendar();
    const existingEvents = await listManagedEvents(calendar.id);
    const existingByKey = new Map();
    const duplicates = [];
    for (const event of existingEvents) {
      const key = managedKey(event);
      if (!key) continue;
      if (existingByKey.has(key)) duplicates.push(event);
      else existingByKey.set(key, event);
    }

    let added = 0;
    let updated = 0;
    let unchanged = 0;
    for (const [key, body] of desired) {
      const existing = existingByKey.get(key);
      const base = "https://www.googleapis.com/calendar/v3/calendars/" +
        encodeURIComponent(calendar.id) + "/events";
      if (!existing) {
        await api(base, { method: "POST", body: JSON.stringify(body) }, "新增課表事件失敗");
        added += 1;
      } else if (!sameEvent(existing, body)) {
        await api(base + "/" + encodeURIComponent(existing.id), {
          method: "PATCH",
          body: JSON.stringify(body)
        }, "更新課表事件失敗");
        updated += 1;
      } else {
        unchanged += 1;
      }
    }

    let removed = 0;
    for (const [key, event] of existingByKey) {
      if (!desired.has(key)) {
        await deleteManagedEvent(calendar.id, event.id);
        removed += 1;
      }
    }
    for (const event of duplicates) {
      await deleteManagedEvent(calendar.id, event.id);
      removed += 1;
    }

    return {
      calendarName: calendar.summary,
      added,
      updated,
      unchanged,
      removed,
      total: desired.size
    };
  }

  async function queryFreeBusy(calendarIds, timeMin, timeMax) {
    const uniqueIds = Array.from(new Set(calendarIds.map(function (id) {
      return String(id || "").trim();
    }).filter(Boolean)));
    if (!uniqueIds.length) throw new Error("請先選擇至少一位聯絡人。");

    const result = await api("https://www.googleapis.com/calendar/v3/freeBusy", {
      method: "POST",
      body: JSON.stringify({
        timeMin,
        timeMax,
        timeZone: TIME_ZONE,
        items: uniqueIds.map(function (id) { return { id }; })
      })
    }, "查詢日曆忙碌時段失敗");

    const calendarResults = result?.calendars || {};
    const failed = [];
    for (const id of uniqueIds) {
      const record = calendarResults[id];
      if (!record || record.errors?.length || !Array.isArray(record.busy) ||
          record.busy.some(function (range) {
            const start = Date.parse(range?.start);
            const end = Date.parse(range?.end);
            return !Number.isFinite(start) || !Number.isFinite(end) || end <= start;
          })) {
        failed.push(id);
      }
    }
    if (failed.length) {
      throw new Error(
        "無法讀取 " + failed.join("、") +
        " 的忙碌區間。請確認對方已分享「僅顯示忙碌／有空」的日曆權限。"
      );
    }
    return Object.fromEntries(uniqueIds.map(function (id) { return [id, calendarResults[id]]; }));
  }

  function apiStatus(error) {
    const match = String(error && error.message || "").match(/HTTP\s+(\d+)/);
    return match ? Number(match[1]) : 0;
  }

  async function lookupCalendar(calendarId) {
    const id = String(calendarId || "").trim().toLowerCase();
    try {
      const calendar = await api(
        "https://www.googleapis.com/calendar/v3/calendars/" + encodeURIComponent(id),
        {},
        "確認 Google 日曆失敗"
      );
      return { id, status: "accessible", summary: calendar.summary || id, accessRole: calendar.accessRole || "" };
    } catch (error) {
      const status = apiStatus(error);
      if (status === 401) return { id, status: "reauthorize" };
      if (status === 403 || status === 404) {
        // A calendar shared as free/busy can be readable without calendar details.
        const now = Date.now();
        try {
          await queryFreeBusy([id], new Date(now).toISOString(), new Date(now + 86400000).toISOString());
          return { id, status: "accessible", summary: id };
        } catch (busyError) {
          if (apiStatus(busyError) === 401) return { id, status: "reauthorize" };
          return { id, status: "not-found-or-private" };
        }
      }
      return { id, status: "error", message: error.message || "無法確認日曆。" };
    }
  }

  window.SyncHubGoogle = {
    connect,
    disconnect,
    getProfile,
    isConnected,
    ensureCourseCalendar,
    syncCourses,
    queryFreeBusy,
    lookupCalendar
  };

  // Keep an unconditional final integrity gate at the public sync boundary.
  const guardedSyncCourses = window.SyncHubGoogle.syncCourses;
  window.SyncHubGoogle.syncCourses = function (snapshot) {
    const completeness = snapshot && snapshot.completeness || {};
    const verified = snapshot && snapshot.completeSnapshot === true &&
      completeness.status === "term-complete" && completeness.integrity === true &&
      completeness.coverageVerified === true && Array.isArray(completeness.weeksExpected) &&
      completeness.weeksExpected.length > 0 && Array.isArray(completeness.weeksRead) &&
      completeness.weeksRead.length === completeness.weeksExpected.length &&
      completeness.weeksExpected.every(function (week) { return completeness.weeksRead.includes(week); }) &&
      Boolean(snapshot.termStart && snapshot.termEnd);
    if (!verified) return Promise.reject(new Error("目前資料不是經驗證的整學期完整快照；為保護其他週課程及 Google 日曆事件，已停止整學期同步與刪除。"));
    return guardedSyncCourses(snapshot);
  };
})();
