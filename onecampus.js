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

  function detectExceptionOverlaps(courses, exceptions, termStart, termEnd) {
    const dates = new Set();
    for (const course of courses) {
      if (course.date) dates.add(course.date);
    }
    for (const exception of exceptions) dates.add(exception.date);

    const overlaps = [];
    for (const date of dates) {
      const dayNumber = weekdayNumberForDate(date);
      const overriddenSourceIds = new Set(exceptions
        .filter(function (exception) { return exception.date === date; })
        .map(function (exception) { return exception.sourceId; }));
      const dayCourses = courses.filter(function (course) {
        if (course.date) return course.date === date;
        if (course.weekday !== dayNumber || overriddenSourceIds.has(course.sourceId)) return false;
        return (!termStart || date >= termStart) && (!termEnd || date <= termEnd);
      });
      for (const exception of exceptions) {
        if (exception.date === date && exception.replacement) dayCourses.push(exception.replacement);
      }
      dayCourses.sort(function (left, right) { return left.start.localeCompare(right.start); });
      for (let index = 0; index < dayCourses.length; index += 1) {
        for (let nextIndex = index + 1; nextIndex < dayCourses.length; nextIndex += 1) {
          if (dayCourses[nextIndex].start >= dayCourses[index].end) break;
          overlaps.push(date + "：" + dayCourses[index].title + "、" + dayCourses[nextIndex].title);
        }
      }
    }
    return overlaps;
  }

  function detectOverlaps(courses) {
    const groups = new Map();
    for (const course of courses) {
      const dayKey = course.date || ("weekday-" + course.weekday);
      if (!groups.has(dayKey)) groups.set(dayKey, []);
      groups.get(dayKey).push(course);
    }

    const overlaps = [];
    for (const [dayKey, rows] of groups) {
      const sorted = rows.slice().sort((left, right) => left.start.localeCompare(right.start));
      for (let index = 0; index < sorted.length; index += 1) {
        const current = sorted[index];
        for (let nextIndex = index + 1; nextIndex < sorted.length; nextIndex += 1) {
          const next = sorted[nextIndex];
          if (next.start >= current.end) break;
          overlaps.push(dayKey + "：" + current.title + "、" + next.title);
        }
      }
    }
    return overlaps;
  }

  function normalizeSnapshot(payload) {
    const rows = findCourseRows(payload);
    if (!rows.length) throw new Error("檔案中沒有可匯入的課程。");

    const courses = rows.map(normalizeCourse);
    const keys = new Set();
    for (const course of courses) {
      if (keys.has(course.key)) throw new Error("課表中有重複課程識別碼：" + course.title + "（" +
        (course.date || "星期 " + course.weekday) + " " + course.start + "，sourceId " + (course.sourceId || "未提供") + "）。");
      keys.add(course.key);
    }

    const overlaps = detectOverlaps(courses);
    if (overlaps.length) {
      throw new Error("偵測到重疊課程，請先確認資料：" + overlaps.slice(0, 3).join("；"));
    }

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
    const exceptionOverlaps = detectExceptionOverlaps(courses, exceptions, termStart, termEnd);
    if (exceptionOverlaps.length) {
      throw new Error("單日異動與其他課程重疊，請先確認資料：" + exceptionOverlaps.slice(0, 3).join("；"));
    }

    const completeness = normalizeCompleteness(payload.completeness, termStart, termEnd);
    return {
      source: String(payload.source || metadata.source || "OneCampus"),
      completeness,
      completeSnapshot: completeness.status === "term-complete",
      capturedAt: String(payload.capturedAt || new Date().toISOString()),
      termStart,
      termEnd,
      courses,
      exceptions
    };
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
    const coverage = snapshot?.completeness;
    return Boolean(snapshot && snapshot.completeSnapshot === true &&
      (!coverage?.termStart || coverage.termStart === snapshot.termStart) &&
      (!coverage?.termEnd || coverage.termEnd === snapshot.termEnd) &&
      verifiedCoverage(coverage, snapshot.termStart, snapshot.termEnd));
  }

  window.OneCampusData = {
    normalizeSnapshot,
    detectOverlaps,
    validDate,
    hasVerifiedTermCoverage
  };
})();
