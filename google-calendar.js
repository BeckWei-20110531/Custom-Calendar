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
  const DIRECTORY_SCOPE = "https://www.googleapis.com/auth/directory.readonly";
  const CONTACTS_SCOPE = "https://www.googleapis.com/auth/contacts.readonly";
  const CALENDAR_LIST_SCOPE = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
  const CALENDAR_READ_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
  const CALENDAR_FREEBUSY_SCOPE = "https://www.googleapis.com/auth/calendar.freebusy";
  const CALENDAR_WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.app.created";
  const SEARCH_LIMIT = 12;

  let accessToken = "";
  let tokenExpiresAt = 0;
  let grantedScopes = new Set();
  let identity = null;
  let verifiedEmail = "";
  let sessionRevision = 0;
  const peopleTokens = new Map();
  let calendarListCache = null;
  let contactWarmup = null;
  let identityScriptPromise = null;
  let calendarProblem = "";

  function notifyAuthorizationChange() {
    if (typeof window.dispatchEvent === "function") window.dispatchEvent(new Event("custom-calendar:authorization"));
  }

  function invalidateCalendarToken(token) {
    if (accessToken !== token) return;
    accessToken = "";
    tokenExpiresAt = 0;
    calendarProblem = "revoked";
    clearSearchSession();
    notifyAuthorizationChange();
  }

  function configuredClientId() {
    const config = window.SYNC_HUB_CONFIG || {};
    return String(config.googleClientId || "").trim();
  }

  function loadGoogleIdentity() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      return Promise.resolve();
    }

    if (identityScriptPromise) return identityScriptPromise;
    identityScriptPromise = new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      const timeout = setTimeout(function () {
        script.remove();
        reject(new Error("Google 登入服務載入逾時，請檢查網路後重試。"));
      }, 15000);
      script.onload = function () { clearTimeout(timeout); resolve(); };
      script.onerror = function () {
        clearTimeout(timeout);
        script.remove();
        reject(new Error("無法載入 Google 登入服務。請檢查網路連線後重試。"));
      };
      document.head.appendChild(script);
    }).catch(function (error) {
      identityScriptPromise = null;
      throw error;
    });
    return identityScriptPromise;
  }

  async function requestToken(prompt, scope = SCOPES, loginHint = "") {
    const clientId = configuredClientId();
    if (!clientId) {
      throw new Error("網站管理者尚未設定 Google OAuth Client ID。請在 Google Cloud Console 建立 Web 應用程式用戶端，並設定 config.js。");
    }

    await loadGoogleIdentity();
    return new Promise(function (resolve, reject) {
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope,
        // Calendar and each People source have independent, least-privilege tokens.
        include_granted_scopes: false,
        login_hint: loginHint || undefined,
        callback: function (response) {
          if (response.error) {
            const error = new Error(response.error_description || response.error);
            error.code = response.error;
            reject(error);
            return;
          }
          if (!response.access_token) {
            reject(new Error("Google 沒有回傳可用的授權。"));
            return;
          }
          resolve(response);
        },
        error_callback: function (error) {
          const failure = new Error(error.message || "Google 授權未完成。");
          failure.code = error.type;
          reject(failure);
        }
      });

      client.requestAccessToken({ prompt: prompt || "" });
    });
  }

  function tokenScopes(response) {
    return new Set(String(response.scope || "").split(/\s+/).filter(Boolean));
  }

  function hasCalendarSession() {
    return Boolean(verifiedEmail && accessToken && Date.now() < tokenExpiresAt - 60000);
  }

  async function readIdentity(token) {
    const response = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: "Bearer " + token },
      cache: "no-store",
      signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) throw new Error(await apiErrorMessage(response, "讀取 Google 帳戶失敗"));
    const profile = await response.json();
    if (!profile?.email) throw new Error("Google 未提供帳戶電子郵件。");
    return profile;
  }

  function clearSearchSession() {
    sessionRevision++;
    peopleTokens.clear();
    calendarListCache = null;
    contactWarmup = null;
  }

  async function authorizeCalendar(prompt, expectedEmail = "") {
    const revision = sessionRevision;
    const response = await requestToken(prompt, SCOPES, expectedEmail);
    const profile = await readIdentity(response.access_token);
    if (revision !== sessionRevision) throw new Error("Google 帳戶連線已變更，請再試一次。");
    const email = String(profile.email).toLowerCase();
    if (expectedEmail && email !== expectedEmail.toLowerCase()) {
      throw new Error("Google 帳戶與原連線不同。請先重新連結 Google 帳戶。");
    }
    if (verifiedEmail !== email) clearSearchSession();
    accessToken = response.access_token;
    tokenExpiresAt = Date.now() + Number(response.expires_in || 3600) * 1000;
    grantedScopes = tokenScopes(response);
    identity = profile;
    verifiedEmail = email;
    calendarProblem = "";
    saveProfile(profile);
    notifyAuthorizationChange();
    return profile;
  }

  async function getToken() {
    if (!hasCalendarSession()) await authorizeCalendar("", getProfile()?.email || "");
    return accessToken;
  }

  async function connect() {
    return authorizeCalendar("select_account consent");
  }

  function saveProfile(profile) {
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify({
        email: profile.email || "",
        name: profile.name || "",
        connectedAt: new Date().toISOString()
      }));
    } catch (error) {
      // Connection state can still be used for this page session.
    }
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
    return hasCalendarSession();
  }

  function disconnect() {
    if (window.google?.accounts?.oauth2) {
      const tokens = new Set([accessToken, ...Array.from(peopleTokens.values(), record => record.token)]);
      for (const token of tokens) {
        if (token) window.google.accounts.oauth2.revoke(token, function () {});
      }
    }
    accessToken = "";
    tokenExpiresAt = 0;
    grantedScopes = new Set();
    verifiedEmail = "";
    calendarProblem = "";
    clearSearchSession();
    identity = null;
    try {
      localStorage.removeItem(PROFILE_KEY);
    } catch (error) {
      // Disconnect from the current page even when local storage is unavailable.
    }
    notifyAuthorizationChange();
  }

  function refreshRememberedProfile() {
    let next;
    try { next = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null"); }
    catch (error) { return false; }
    if (String(next?.email || "").toLowerCase() === String(identity?.email || "").toLowerCase()) return false;
    accessToken = "";
    tokenExpiresAt = 0;
    grantedScopes = new Set();
    verifiedEmail = "";
    calendarProblem = "";
    clearSearchSession();
    identity = next;
    return true;
  }

  async function api(url, options, label) {
    const token = await getToken();
    const owner = verifiedEmail;
    const headers = Object.assign({}, options && options.headers, {
      Authorization: "Bearer " + token
    });
    if (options && options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    let response;
    try {
      response = await fetch(url, Object.assign({}, options || {}, { headers, signal: AbortSignal.timeout(20000) }));
    } catch (error) {
      if (owner === verifiedEmail) {
        calendarProblem = "network";
        notifyAuthorizationChange();
      }
      throw new Error("Google 連線中斷或逾時，請檢查網路後重試。");
    }
    if (owner !== verifiedEmail) throw new Error("Google 帳戶已變更，請重新查詢。");
    if (response.status === 401) {
      invalidateCalendarToken(token);
      throw new Error("Google 授權已過期或撤銷（HTTP 401），請重新連結後重試。");
    }
    if (!response.ok) throw new Error(await apiErrorMessage(response, label || "Google API 要求失敗"));
    if (calendarProblem === "network") {
      calendarProblem = "";
      notifyAuthorizationChange();
    }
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

  function optionalScope(source) {
    if (source === "directory") return DIRECTORY_SCOPE;
    if (source === "contacts") return CONTACTS_SCOPE;
    throw new Error("不支援的 Google 搜尋來源。");
  }

  function searchToken(source) {
    const current = hasCalendarSession();
    if (source === "calendar") {
      return current && (grantedScopes.has(CALENDAR_LIST_SCOPE) || grantedScopes.has(CALENDAR_READ_SCOPE)) ? accessToken : "";
    }
    const scope = optionalScope(source);
    const record = peopleTokens.get(source);
    if (record && record.email === verifiedEmail && Date.now() < record.expiresAt - 60000) return record.token;
    return current && grantedScopes.has(scope) ? accessToken : "";
  }

  function searchAuthorizationState() {
    const connected = hasCalendarSession();
    return {
      email: verifiedEmail,
      connected,
      directory: Boolean(searchToken("directory")),
      contacts: Boolean(searchToken("contacts")),
      calendar: Boolean(searchToken("calendar")),
      canReadBusy: connected && (grantedScopes.has(CALENDAR_FREEBUSY_SCOPE) || grantedScopes.has(CALENDAR_READ_SCOPE)),
      canSync: connected && grantedScopes.has(CALENDAR_WRITE_SCOPE),
      problem: calendarProblem
    };
  }

  function searchLabel(source) {
    return { directory: "學校組織目錄", contacts: "個人聯絡人", calendar: "已加入的日曆" }[source];
  }

  function describeSearchAuthorizationError(error, source) {
    const code = String(error?.code || "");
    if (/admin_policy_enforced|org_internal|admin_policy/i.test(code + " " + error?.message)) {
      return searchLabel(source) + "受到學校管理員的 OAuth 政策限制，請聯絡學校資訊管理員。";
    }
    if (code === "access_denied") return searchLabel(source) + "未獲授權。若 Google 顯示管理員限制，請聯絡學校資訊管理員。";
    if (code === "popup_closed") return searchLabel(source) + "授權視窗已關閉。";
    if (code === "popup_failed_to_open") return "無法開啟 Google 授權視窗，請確認瀏覽器允許彈出式視窗。";
    return searchLabel(source) + "授權失敗：" + (error?.message || "請重新授權。");
  }

  async function authorizePeopleSearch(source) {
    const scope = optionalScope(source);
    const email = verifiedEmail;
    if (!email) throw new Error("請先連結 Google 學校帳號。");
    const revision = sessionRevision;
    try {
      // Optional permissions use their own token. A denied school scope cannot disable the existing Calendar session.
      const response = await requestToken("", "openid email profile " + scope, email);
      const scopes = tokenScopes(response);
      if (!scopes.has(scope)) throw Object.assign(new Error("未同意所需的唯讀權限。"), { code: "access_denied" });
      const profile = await readIdentity(response.access_token);
      if (revision !== sessionRevision || String(profile.email).toLowerCase() !== email) {
        throw new Error("請使用目前已連結的 Google 帳戶授權。");
      }
      peopleTokens.set(source, {
        token: response.access_token, email, expiresAt: Date.now() + Number(response.expires_in || 3600) * 1000
      });
      if (source === "contacts") contactWarmup = null;
    } catch (error) {
      throw new Error(describeSearchAuthorizationError(error, source));
    }
  }

  async function searchApi(url, source, signal) {
    const token = searchToken(source);
    const revision = sessionRevision;
    if (!token) throw new Error(searchLabel(source) + "尚未授權或授權已過期。");
    const timeout = AbortSignal.timeout(15000);
    let response;
    try {
      response = await fetch(url, {
        headers: { Authorization: "Bearer " + token },
        cache: "no-store",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error(searchLabel(source) + (timeout.aborted ? "查詢逾時，請稍後再試。" : "網路連線失敗，請稍後再試。"));
    }
    if (revision !== sessionRevision) throw new Error("Google 帳戶已變更，請重新搜尋。");
    const body = await response.json().catch(() => null);
    if (revision !== sessionRevision) throw new Error("Google 帳戶已變更，請重新搜尋。");
    if (response.ok && body) return body;
    const message = String(body?.error?.message || "");
    const reasons = [body?.error?.status, ...(body?.error?.errors || []).map(item => item.reason),
      ...(body?.error?.details || []).map(item => item.reason)].join(" ");
    if (response.status === 401 || /ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(reasons) || /insufficient authentication scopes/i.test(message)) {
      peopleTokens.delete(source);
      if (source === "calendar" && response.status === 401) {
        invalidateCalendarToken(token);
      } else if (source !== "calendar") grantedScopes.delete(optionalScope(source));
      throw Object.assign(new Error(searchLabel(source) + "授權已失效或缺少所需權限，請重新授權。"), { blocked: true });
    }
    if (/SERVICE_DISABLED|accessNotConfigured/i.test(reasons) || /API has not been used|API is disabled/i.test(message)) {
      throw Object.assign(new Error("網站管理者尚未啟用 " + (source === "calendar" ? "Google Calendar API" : "Google People API") + "。"), { blocked: true });
    }
    if (response.status === 403) {
      const admin = /admin_policy_enforced|admin_policy|administrator|admin restricted|domain policy|directory restriction/i.test(reasons + " " + message);
      throw Object.assign(new Error(searchLabel(source) + (admin
        ? "受到學校管理員的存取政策限制（403），請聯絡學校資訊管理員。"
        : "被 Google 拒絕存取（403），可能與學校管理政策或帳戶權限有關。") + (message ? " Google：" + message : "")), { blocked: true });
    }
    if (response.status === 429) throw new Error(searchLabel(source) + "查詢過於頻繁，請稍後再試。");
    throw new Error(searchLabel(source) + "查詢失敗（HTTP " + response.status + "）" + (message ? "：" + message : "。"));
  }

  function personCandidates(people) {
    return (Array.isArray(people) ? people : []).flatMap(function (person) {
      const name = person.names?.find(item => item.displayName)?.displayName || "";
      return (person.emailAddresses || []).filter(item => typeof item.value === "string")
        .map(item => ({ name: name || item.value, email: item.value }));
    }).slice(0, SEARCH_LIMIT);
  }

  async function searchDirectoryPeople(query, signal) {
    const term = String(query || "").trim();
    if (!term || term.length > 100) return { candidates: [], more: false };
    const params = new URLSearchParams({
      query: term,
      sources: "DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE",
      readMask: "names,emailAddresses",
      fields: "people(names(displayName),emailAddresses(value)),nextPageToken",
      pageSize: String(SEARCH_LIMIT)
    });
    // An explicit search always returns a single small page. There is no directory listing or pagination.
    const result = await searchApi("https://people.googleapis.com/v1/people:searchDirectoryPeople?" + params, "directory", signal);
    return { candidates: personCandidates(result.people), more: Boolean(result.nextPageToken) };
  }

  async function searchPersonalContacts(query, signal) {
    const term = String(query || "").trim();
    if (!term || term.length > 100) return [];
    const url = "https://people.googleapis.com/v1/people:searchContacts?";
    const params = new URLSearchParams({
      readMask: "names,emailAddresses",
      fields: "results(person(names(displayName),emailAddresses(value)))",
      pageSize: String(SEARCH_LIMIT)
    });
    const token = searchToken("contacts");
    if (!token) throw new Error("個人聯絡人尚未授權。");
    // Google's private contacts search requests a cache refresh once for each token.
    if (!contactWarmup || contactWarmup.token !== token) {
      const warmParams = new URLSearchParams(params);
      warmParams.set("query", "");
      warmParams.set("pageSize", "1");
      const warmup = { token };
      warmup.promise = searchApi(url + warmParams, "contacts").catch(error => {
        if (contactWarmup === warmup) contactWarmup = null;
        throw error;
      });
      contactWarmup = warmup;
    }
    await contactWarmup.promise;
    if (signal?.aborted) return [];
    if (searchToken("contacts") !== token) throw new Error("個人聯絡人授權已變更，請重新搜尋。");
    params.set("query", term);
    const result = await searchApi(url + params, "contacts", signal);
    return personCandidates((result.results || []).map(item => item.person).filter(Boolean));
  }

  async function listSubscribedCalendars() {
    const token = searchToken("calendar");
    if (!token) throw new Error("請先連結 Google 帳戶以讀取已加入的日曆。");
    if (calendarListCache?.token === token && Date.now() - calendarListCache.createdAt < 60000) return calendarListCache.promise;
    const promise = (async function () {
      const calendars = [];
      let pageToken = "";
      do {
        if (searchToken("calendar") !== token) throw new Error("Google 帳戶已變更，請重新搜尋。");
        const params = new URLSearchParams({
          minAccessRole: "freeBusyReader", showHidden: "true", maxResults: "250",
          fields: "nextPageToken,items(id,summary,summaryOverride,primary,accessRole)"
        });
        if (pageToken) params.set("pageToken", pageToken);
        const result = await searchApi("https://www.googleapis.com/calendar/v3/users/me/calendarList?" + params, "calendar");
        for (const item of result.items || []) {
          if (item.primary || item.accessRole === "owner" || !item.id) continue;
          calendars.push({ name: item.summaryOverride || item.summary || item.id, email: item.id });
        }
        pageToken = result.nextPageToken || "";
      } while (pageToken);
      return calendars;
    })();
    const entry = { token, createdAt: Date.now(), promise };
    calendarListCache = entry;
    try { return await promise; }
    catch (error) {
      if (calendarListCache === entry) calendarListCache = null;
      throw error;
    }
  }

  async function getUserProfile() {
    await getToken();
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
      if (savedCalendar.id.toLowerCase() === ownerEmail.toLowerCase() || savedCalendar.id.toLowerCase() === "primary") {
        throw new Error("本機專屬日曆設定指向主要日曆，已停止同步。");
      }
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

  function courseIdentity(course) {
    return course.date && course.sourceId?.startsWith("tschool:")
      ? JSON.stringify([course.date, course.sourceId]) : "";
  }

  function eventBody(course, snapshot) {
    let startDate = course.date;
    const inTerm = window.OneCampusData.validDate(snapshot.termStart) &&
      window.OneCampusData.validDate(snapshot.termEnd) &&
      (!course.date || (course.date >= snapshot.termStart && course.date <= snapshot.termEnd));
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
    if (inTerm) body.extendedProperties.private.syncTerm = snapshot.termStart + "|" + snapshot.termEnd;
    const identity = courseIdentity(course);
    if (identity) body.extendedProperties.private.syncIdentity = identity;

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

  function managedIdentity(event) {
    const properties = event.extendedProperties?.private || {};
    if (properties.syncIdentity) return properties.syncIdentity;
    const legacyKey = String(properties.syncKey || "");
    const parts = /^(tschool:.*)\|(\d{4}-\d{2}-\d{2})\|\d{2}:\d{2}$/.exec(legacyKey);
    return parts ? JSON.stringify([parts[2], parts[1]]) : "";
  }

  function belongsToTerm(event, snapshot) {
    const properties = event.extendedProperties?.private || {};
    if (properties.syncHub !== "onecampus-v1") return false;
    if (properties.syncTerm && properties.syncTerm !== "|") {
      return properties.syncTerm === snapshot.termStart + "|" + snapshot.termEnd;
    }
    const start = event.start?.dateTime || event.start?.date || "";
    const date = start.slice(0, 10);
    if (!window.OneCampusData.validDate(date) || date < snapshot.termStart || date > snapshot.termEnd) return false;
    if (!event.recurrence?.length) return true;
    return event.recurrence.some(line => line.startsWith("RRULE:") &&
      line.includes("UNTIL=" + snapshot.termEnd.replace(/-/g, "") + "T235959Z"));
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
    let response;
    try {
      response = await fetch(
        "https://www.googleapis.com/calendar/v3/calendars/" +
          encodeURIComponent(calendarId) + "/events/" + encodeURIComponent(eventId),
        {
          method: "DELETE",
          headers: { Authorization: "Bearer " + token },
          signal: AbortSignal.timeout(20000)
        }
      );
    } catch (error) {
      if (accessToken === token) {
        calendarProblem = "network";
        notifyAuthorizationChange();
      }
      throw error;
    }
    if (response.status === 401) invalidateCalendarToken(token);
    if (response.ok || response.status === 404 || response.status === 410) return;
    throw new Error(await apiErrorMessage(response, "移除客製曆課表事件失敗"));
  }

  async function syncCourses(snapshot) {
    snapshot = window.OneCampusData.validateSyncableSnapshot(snapshot);
    const allowMissingDeletion = window.OneCampusData.hasVerifiedTermCoverage(snapshot);

    const desired = new Map();
    const mergedMembers = new Map();
    for (const { course, members } of window.OneCampusData.mergeConsecutiveCourses(snapshot.courses)) {
      const body = eventBody(course, snapshot);
      if (!body) continue;
      desired.set(course.key, body);
      for (const member of members.slice(1)) mergedMembers.set(member.key, course.key);
    }
    for (const exception of (snapshot.exceptions || [])) {
      if (!exception.replacement) continue;
      const body = eventBody(exception.replacement, snapshot);
      if (body) desired.set(exception.replacement.key, body);
    }
    if (!desired.size) throw new Error("沒有落在有效日期內的可同步課程。");
    const desiredByIdentity = new Map();
    for (const [key, body] of desired) {
      const identity = body.extendedProperties.private.syncIdentity;
      if (!identity) continue;
      desiredByIdentity.set(identity, desiredByIdentity.has(identity) ? null : key);
    }

    const calendar = await ensureCourseCalendar();
    const existingEvents = await listManagedEvents(calendar.id);
    const existingByKey = new Map();
    const duplicates = [];
    const mergedOldEvents = [];
    const exact = [];
    const byIdentity = [];
    const missingCandidates = [];
    for (const event of existingEvents) {
      if (event.extendedProperties?.private?.syncHub !== "onecampus-v1") continue;
      const key = managedKey(event);
      if (!key) continue;
      const target = desired.get(key);
      if (mergedMembers.has(key) && !target) {
        // These keys are present in the imported courses and now share one event.
        mergedOldEvents.push(event);
        continue;
      }
      if (target && (!target.recurrence || belongsToTerm(event, snapshot))) {
        exact.push({ key, event });
        continue;
      }
      const identityKey = desiredByIdentity.get(managedIdentity(event));
      if (identityKey) {
        byIdentity.push({ key: identityKey, event });
        continue;
      }
      if (allowMissingDeletion && belongsToTerm(event, snapshot)) missingCandidates.push({ key, event });
    }
    // Exact keys win over a legacy key whose start time changed.
    for (const candidate of exact.concat(byIdentity, missingCandidates)) {
      if (existingByKey.has(candidate.key)) duplicates.push(candidate.event);
      else existingByKey.set(candidate.key, candidate.event);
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
    let mergedRemoved = 0;
    // A partial import may clean up only managed events for explicitly present,
    // merged lesson segments. Absence of any other course is never deletion evidence.
    for (const event of mergedOldEvents) {
      await deleteManagedEvent(calendar.id, event.id);
      removed += 1;
      mergedRemoved += 1;
    }
    for (const event of duplicates) {
      await deleteManagedEvent(calendar.id, event.id);
      removed += 1;
    }
    if (allowMissingDeletion) {
      for (const [key, event] of existingByKey) {
        if (!desired.has(key)) {
          await deleteManagedEvent(calendar.id, event.id);
          removed += 1;
        }
      }
    }

    return {
      calendarName: calendar.summary,
      added,
      updated,
      unchanged,
      removed,
      mergedRemoved,
      deletionSkipped: !allowMissingDeletion,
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
      throw Object.assign(new Error(
        "無法讀取 " + failed.join("、") +
        " 的忙碌區間。請確認對方已分享「僅顯示忙碌／有空」的日曆權限。"
      ), { failedCalendarIds: failed });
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
    refreshRememberedProfile,
    isConnected,
    ensureCourseCalendar,
    syncCourses,
    queryFreeBusy,
    lookupCalendar,
    searchAuthorizationState,
    authorizePeopleSearch,
    searchDirectoryPeople,
    searchPersonalContacts,
    listSubscribedCalendars
  };

})();
