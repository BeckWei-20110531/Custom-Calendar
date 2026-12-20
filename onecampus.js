(function () {
  "use strict";

  const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
  const DAY_NAMES = {
    "一": 1, "週一": 1, "周一": 1, "星期一": 1, "monday": 1, "mon": 1,
    "二": 2, "週二": 2, "周二": 2, "星期二": 2, "tuesday": 2, "tue": 2,
    "三": 3, "週三": 3, "周三": 3, "星期三": 3, "wednesday": 3, "wed": 3,
    "四": 4, "週四": 4, "周四": 4, "星期四": 4, "thursday": 4, "thu": 4,
    "五": 5, "週五": 5, "周五": 5, "星期五": 5, "friday": 5, "fri": 5,
    "六": 6, "週六": 6, "周六": 6, "星期六": 6, "saturday": 6, "sat": 6,
    "日": 7, "週日": 7, "周日": 7, "星期日": 7, "星期天": 7, "sunday": 7, "sun": 7
  };

  function asTime(value) {
    const raw = String(value || "").trim();
    const match = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
    if (!match) return "";
    return String(Number(match[1])).padStart(2, "0") + ":" + match[2];
  }

  function asDay(value, fieldName) {
    const raw = String(value == null ? "" : value).trim().toLowerCase();
    if (!raw) return null;
    if (Object.prototype.hasOwnProperty.call(DAY_NAMES, raw)) return DAY_NAMES[raw];
    const numeric = Number(raw);
    if (!Number.isInteger(numeric)) return null;
    if (fieldName === "dayOfWeek" && numeric >= 0 && numeric <= 6) {
      return numeric === 0 ? 7 : numeric;
    }
    return numeric >= 1 && numeric <= 7 ? numeric : null;
  }

  function validDate(value) {
    const date = String(value || "").trim();
    if (!DATE_PATTERN.test(date)) return false;
    const parts = date.split("-").map(Number);
    const parsed = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    return parsed.getUTCFullYear() === parts[0] &&
      parsed.getUTCMonth() === parts[1] - 1 &&
      parsed.getUTCDate() === parts[2];
  }

  function pickFirst(item, keys) {
    for (const key of keys) {
      if (item[key] !== undefined && item[key] !== null && String(item[key]).trim()) {
        return item[key];
      }
    }
    return "";
  }

  function normalizeCourse(item, index) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("第 " + (index + 1) + " 筆課程格式錯誤。");
    }

    const title = String(pickFirst(item, ["title", "name", "courseName", "subject"])).trim();
    const start = asTime(pickFirst(item, ["start", "startTime", "beginTime"]));
    const end = asTime(pickFirst(item, ["end", "endTime", "finishTime"]));
    const dateValue = String(pickFirst(item, ["date", "classDate"])).trim();
    const weekdayField = item.weekday !== undefined ? "weekday" : "dayOfWeek";
    const weekdayValue = item.weekday !== undefined ? item.weekday : item.dayOfWeek;
    const weekday = asDay(weekdayValue, weekdayField);
    const date = dateValue || "";
    const location = String(pickFirst(item, ["location", "room", "classroom"])).trim();
    const teacher = String(pickFirst(item, ["teacher", "instructor"])).trim();
    const sourceId = String(pickFirst(item, ["sourceId", "id", "courseId", "key"])).trim();

    if (!title) throw new Error("第 " + (index + 1) + " 筆課程缺少名稱（name/title）。");
    if (!start || !end || start >= end) throw new Error("第 " + (index + 1) + " 筆「" + title + "」的起訖時間 start/end 無效。");
    if (date) {
      if (!validDate(date)) throw new Error("「" + title + "」的日期格式無效，請使用 YYYY-MM-DD。");
    } else if (!weekday) {
      throw new Error("「" + title + "」需要星期或單日日期。");
    }

    const occurrence = date || ("weekday-" + weekday);
    const fallbackKey = "fallback|" + occurrence + "|" + start + "|" + location.toLowerCase();
    const key = (sourceId || fallbackKey) + "|" + occurrence + "|" + start;
    return {
      key,
      title,
      weekday: date ? null : weekday,
      date: date || null,
      start,
      end,
      location,
      teacher,
      sourceId: sourceId || null
    };
  }

  function findCourseRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== "object") return [];
    if (Array.isArray(payload.courses)) return payload.courses;
    if (Array.isArray(payload.items)) return payload.items;
    if (payload.data && Array.isArray(payload.data.courses)) return payload.data.courses;
    if (payload.data && Array.isArray(payload.data.items)) return payload.data.items;
    return [];
  }

  function normalizeException(item, index, courses, termStart, termEnd) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error("第 " + (index + 1) + " 筆課程異動格式錯誤。");
    }

    const sourceId = String(pickFirst(item, ["sourceId", "courseId"])).trim();
    const date = String(item.date || "").trim();
    const action = String(item.action || "").trim().toLowerCase();
    const matchingCourses = courses.filter(function (course) {
      return course.sourceId === sourceId && Boolean(course.weekday);
    });
    const baseCourse = matchingCourses[0];

    if (!sourceId || !baseCourse) {
      throw new Error("第 " + (index + 1) + " 筆課程異動需要對應到有來源識別碼的每週課程。");
    }
    if (matchingCourses.length > 1) {
      throw new Error("來源識別碼「" + sourceId + "」對應到多堂每週課程，無法判定要異動哪一堂。請為每堂課提供不同的 sourceId。");
    }
    if (!validDate(date)) {
      throw new Error("第 " + (index + 1) + " 筆課程異動日期無效，請使用 YYYY-MM-DD。");
    }
    if ((termStart && date < termStart) || (termEnd && date > termEnd)) {
      throw new Error("第 " + (index + 1) + " 筆課程異動超出學期日期範圍。");
    }
    if (weekdayNumberForDate(date) !== baseCourse.weekday) {
      throw new Error("「" + baseCourse.title + "」的異動日期與原課程星期不符。");
    }
    if (action !== "cancel" && action !== "replace") {
      throw new Error("第 " + (index + 1) + " 筆課程異動只支援 cancel 或 replace。");
    }

    let replacement = null;
    if (action === "replace") {
      const source = item.replacement;
      if (!source || typeof source !== "object" || Array.isArray(source)) {
        throw new Error("「" + baseCourse.title + "」的單日調課缺少 replacement 資料。");
      }
      replacement = normalizeCourse(Object.assign({}, source, {
        date,
        sourceId: String(pickFirst(source, ["sourceId", "id"]) || (sourceId + "-exception-" + date))
      }), index);
    }

    return { sourceId, date, action, replacement };
  }

  function weekdayNumberForDate(dateString) {
    const parts = dateString.split("-").map(Number);
    const day = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])).getUTCDay();
    return day === 0 ? 7 : day;
  }

  function conflictPairs(groups) {
    const conflicts = [];
    for (const [dayKey, rows] of groups) {
      const sorted = rows.slice().sort((left, right) => left.start.localeCompare(right.start));
      for (let index = 0; index < sorted.length; index += 1) {
        const current = sorted[index];
        for (let nextIndex = index + 1; nextIndex < sorted.length; nextIndex += 1) {
          const next = sorted[nextIndex];
          if (next.start >= current.end) break;
          // Include the actual normalized fields so an edited course needs a new review.
          const signature = course => JSON.stringify([course.key, course.title, course.start, course.end, course.location, course.teacher]);
          const id = JSON.stringify([dayKey, ...[signature(current), signature(next)].sort()]);
          const slots = [current, next].map(course => course.sourceId?.startsWith("tschool:") ? course.sourceId.split(":").at(-1) : "");
          const reason = slots.every(Boolean)
            ? (slots[0] === slots[1] ? "兩筆來源課程同為節次 " + slots[0] + "。" :
              "來源節次 " + slots[0] + " 與 " + slots[1] + " 的時段重疊，請核對節次時間。") +
              " 目前資料沒有明確替代或取消關係。"
            : "兩筆課程的上課時間重疊；目前資料沒有明確替代或取消關係。";
          conflicts.push({
            id,
            occurrence: dayKey,
            courses: [current, next],
            reason
          });
        }
      }
    }
    return conflicts;
  }

  function groupByOccurrence(courses) {
    const groups = new Map();
    for (const course of courses) {
      const dayKey = course.date || ("weekday-" + course.weekday);
      if (!groups.has(dayKey)) groups.set(dayKey, []);
      groups.get(dayKey).push(course);
    }
    return groups;
  }

  function detectOverlaps(courses) {
    return conflictPairs(groupByOccurrence(courses)).map(conflict =>
      conflict.occurrence + "：" + conflict.courses.map(course => course.title).join("、"));
  }

  function mergeConsecutiveCourses(courses) {
    const buckets = new Map();
    for (const course of courses) {
      const day = course.date || ("weekday-" + course.weekday);
      const key = JSON.stringify([day, course.title, course.location || "", course.teacher || ""]);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(course);
    }
    const groups = [];
    const minutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
    const slot = course => {
      const match = /:([1-8])$/.exec(course.sourceId || "");
      return match ? Number(match[1]) : null;
    };
    for (const bucket of buckets.values()) {
      bucket.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
      let members = [];
      for (const course of bucket) {
        const previous = members[members.length - 1];
        const gap = previous ? minutes(course.start) - minutes(previous.end) : -1;
        const previousSlot = previous && slot(previous);
        const nextSlot = slot(course);
        // Accept touching periods and ordinary short school breaks. A supplied
        // period number, when present on both rows, must also advance by one.
        const adjacent = previous && gap >= 0 && gap <= 20 &&
          (previousSlot === null || nextSlot === null || nextSlot === previousSlot + 1);
        if (!adjacent && members.length) {
          groups.push({ course: { ...members[0], end: members[members.length - 1].end }, members });
          members = [];
        }
        members.push(course);
      }
      if (members.length) groups.push({ course: { ...members[0], end: members[members.length - 1].end }, members });
    }
    return groups.sort((a, b) => a.course.start.localeCompare(b.course.start) || a.course.title.localeCompare(b.course.title));
  }

  function getOverlapReview(snapshot) {
    const courses = Array.isArray(snapshot?.courses) ? snapshot.courses : [];
    const exceptions = Array.isArray(snapshot?.exceptions) ? snapshot.exceptions : [];
    const weekly = snapshot?.hideUndatedOneCampus ? [] : courses.filter(course => !course.date);
    const groups = groupByOccurrence(courses.filter(course => course.date));
    const start = Date.parse(snapshot?.termStart + "T00:00:00Z");
    const end = Date.parse(snapshot?.termEnd + "T00:00:00Z");
    const bounded = Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= 371 * 86400000;
    if (weekly.length && bounded) {
      // Assess actual occurrences rather than treating a replaced weekly lesson as a conflict.
      for (let day = start; day <= end; day += 86400000) {
        const date = new Date(day).toISOString().slice(0, 10);
        if (!groups.has(date)) groups.set(date, []);
      }
    } else if (weekly.length) {
      for (const [day, rows] of groupByOccurrence(weekly)) groups.set(day, rows);
    }
    const changesByDate = new Map();
    for (const exception of exceptions) {
      if (!changesByDate.has(exception.date)) changesByDate.set(exception.date, []);
      changesByDate.get(exception.date).push(exception);
      if (!groups.has(exception.date)) groups.set(exception.date, []);
    }
    for (const [day, rows] of groups) {
      if (!validDate(day)) continue;
      const changes = changesByDate.get(day) || [];
      const overridden = new Set(changes.map(change => change.sourceId));
      if ((!snapshot.termStart || day >= snapshot.termStart) && (!snapshot.termEnd || day <= snapshot.termEnd)) {
        rows.push(...weekly.filter(course => course.weekday === weekdayNumberForDate(day) && !overridden.has(course.sourceId)));
      }
      rows.push(...changes.map(change => change.replacement).filter(Boolean));
    }
    const approvals = new Set(Array.isArray(snapshot?.confirmedOverlaps) ? snapshot.confirmedOverlaps : []);
    return conflictPairs(groups).map(conflict => ({ ...conflict, confirmed: approvals.has(conflict.id) }));
  }

  function reviewOverlaps(snapshot, confirmedIds = []) {
    const conflicts = getOverlapReview(snapshot);
    const selected = new Set(confirmedIds);
    snapshot.confirmedOverlaps = conflicts.filter(conflict => conflict.confirmed || selected.has(conflict.id)).map(conflict => conflict.id);
    const evidence = snapshot.completeSnapshot === true ? snapshot.completeness : snapshot.coverageEvidence;
    if (verifiedCoverage(evidence, snapshot.termStart, snapshot.termEnd) &&
        (!evidence.termStart || evidence.termStart === snapshot.termStart) &&
        (!evidence.termEnd || evidence.termEnd === snapshot.termEnd)) {
      snapshot.completeness = evidence;
      snapshot.completeSnapshot = true;
      delete snapshot.coverageEvidence;
    } else {
      snapshot.completeSnapshot = false;
      delete snapshot.coverageEvidence;
      if (snapshot.completeness?.status === "term-complete") {
        snapshot.completeness = { ...snapshot.completeness, status: "partial-term", integrity: false, coverageVerified: false };
      }
    }
    return snapshot;
  }

  function normalizeSnapshot(payload) {
    const rows = findCourseRows(payload);
    if (!rows.length) throw new Error("檔案中沒有可匯入的課程。");

    const keys = new Map();
    let duplicatesRemoved = 0;
    for (const course of rows.map(normalizeCourse)) {
      const previous = keys.get(course.key);
      if (previous && JSON.stringify(previous) === JSON.stringify(course)) {
        duplicatesRemoved += 1;
        continue;
      }
      if (previous) throw new Error("課表中有相同識別碼但內容不同的課程：" + course.title + "（" +
        (course.date || "星期 " + course.weekday) + " " + course.start + "，sourceId " + (course.sourceId || "未提供") + "）。");
      keys.set(course.key, course);
    }
    const courses = Array.from(keys.values());

    const metadata = payload.metadata || payload.data || {};
    const termStart = String(payload.termStart || metadata.termStart || "").trim();
    const termEnd = String(payload.termEnd || metadata.termEnd || "").trim();
    if ((termStart && !validDate(termStart)) || (termEnd && !validDate(termEnd))) {
      throw new Error("學期起迄日格式錯誤，請使用 YYYY-MM-DD。");
    }
    if (termStart && termEnd && termStart > termEnd) {
      throw new Error("學期結束日早於開始日，請檢查學期範圍。");
    }

    const rawExceptions = Array.isArray(payload.exceptions)
      ? payload.exceptions
      : (Array.isArray(metadata.exceptions) ? metadata.exceptions : []);
    const exceptions = rawExceptions.map(function (item, index) {
      return normalizeException(item, index, courses, termStart, termEnd);
    });
    const exceptionKeys = new Set();
    for (const exception of exceptions) {
      const key = exception.sourceId + "|" + exception.date;
      if (exceptionKeys.has(key)) throw new Error("同一課程同一天出現多筆異動，請先整理課表。");
      exceptionKeys.add(key);
    }
    const completeness = normalizeCompleteness(payload.completeness, termStart, termEnd);
    return reviewOverlaps({
      source: String(payload.source || metadata.source || "OneCampus"),
      completeness,
      completeSnapshot: completeness.status === "term-complete",
      capturedAt: String(payload.capturedAt || new Date().toISOString()),
      termStart,
      termEnd,
      courses,
      exceptions,
      duplicatesRemoved
    });
  }

  function normalizeCompleteness(value, termStart, termEnd) {
    const raw = value && typeof value === "object" ? value : {};
    const status = raw.status === "single-week" || raw.status === "partial-term" || raw.status === "term-complete"
      ? raw.status
      : "single-week";
    const weeksRead = Array.isArray(raw.weeksRead) ? raw.weeksRead.filter(validDate) : [];
    const weeksExpected = Array.isArray(raw.weeksExpected) ? raw.weeksExpected.filter(validDate) : [];
    const integrity = raw.termStart === termStart && raw.termEnd === termEnd &&
      verifiedCoverage(raw, termStart, termEnd);
    return {
      status: integrity ? "term-complete" : (status === "single-week" && !weeksRead.length ? "single-week" : "partial-term"),
      weeksRead,
      weeksExpected,
      termStart,
      termEnd,
      coverageVerified: integrity,
      integrity
    };
  }

  function verifiedCoverage(value, termStart, termEnd) {
    if (!value || value.status !== "term-complete" || value.integrity !== true || value.coverageVerified !== true ||
        !validDate(termStart) || !validDate(termEnd) || termStart > termEnd ||
        !Array.isArray(value.weeksExpected) || !Array.isArray(value.weeksRead)) return false;
    const first = new Date(termStart + "T00:00:00Z");
    first.setUTCDate(first.getUTCDate() - (first.getUTCDay() + 6) % 7);
    const end = Date.parse(termEnd + "T00:00:00Z");
    const expected = [];
    for (let date = first.getTime(); date <= end && expected.length <= 53; date += 7 * 86400000) {
      expected.push(new Date(date).toISOString().slice(0, 10));
    }
    if (!expected.length || expected.length > 53) return false;
    return [value.weeksExpected, value.weeksRead].every(function (weeks) {
      return weeks.length === expected.length && new Set(weeks).size === expected.length &&
        expected.every(function (week) { return weeks.includes(week); });
    });
  }

  function hasVerifiedTermCoverage(snapshot) {
    const coverage = snapshot?.coverageEvidence || snapshot?.completeness;
    return Boolean(snapshot && (snapshot.completeSnapshot === true || snapshot.coverageEvidence) &&
      (!coverage?.termStart || coverage.termStart === snapshot.termStart) &&
      (!coverage?.termEnd || coverage.termEnd === snapshot.termEnd) &&
      verifiedCoverage(coverage, snapshot.termStart, snapshot.termEnd));
  }

  function validateSyncableSnapshot(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.courses) || !snapshot.courses.length) {
      throw new Error("沒有可同步的課程。");
    }
    const termStart = String(snapshot.termStart || "");
    const termEnd = String(snapshot.termEnd || "");
    if ((termStart && !validDate(termStart)) || (termEnd && !validDate(termEnd)) ||
        (termStart && termEnd && termStart > termEnd)) {
      throw new Error("學期起迄日無效，請重新匯入課表。");
    }
    const keys = new Set();
    const courses = [];
    for (let index = 0; index < snapshot.courses.length; index += 1) {
      const course = normalizeCourse({ ...snapshot.courses[index], key: undefined }, index);
      if (snapshot.courses[index].key && snapshot.courses[index].key !== course.key) {
        throw new Error("第 " + (index + 1) + " 筆課程的來源識別碼與課程資料不一致。");
      }
      if (keys.has(course.key)) throw new Error("課表有重複的課程識別碼，請重新匯入。");
      keys.add(course.key);
      if (!course.date && (!validDate(termStart) || !validDate(termEnd))) {
        throw new Error("每週課程需要有效的學期起迄日，請重新匯入課表。");
      }
      courses.push(course);
    }
    return { ...snapshot, termStart, termEnd, courses };
  }

  window.OneCampusData = {
    normalizeSnapshot,
    detectOverlaps,
    mergeConsecutiveCourses,
    getOverlapReview,
    reviewOverlaps,
    validDate,
    hasVerifiedTermCoverage,
    validateSyncableSnapshot
  };
})();
