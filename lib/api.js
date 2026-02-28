const BASE_SCHOOL = "https://school.mos.ru";
const BASE_API = "https://school.mos.ru/api";
const BASE_DNEVNIK = "https://dnevnik.mos.ru";

function fmt(d) {
  if (typeof d === "string") return d;
  return d.toISOString().slice(0, 10);
}

function qs(params) {
  return Object.entries(params)
    .filter(([, v]) => v != null)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
}

/**
 * MeshAPI — pure API client for school.mos.ru.
 * Receives a fetch function (already proxied) and an onUnauthorized callback.
 * No proxy logic, no config I/O inside.
 */
export class MeshAPI {
  /**
   * @param {object} opts
   * @param {string} opts.token - mesh_access_token
   * @param {string} opts.studentId
   * @param {string} opts.profileId
   * @param {string} opts.personId
   * @param {string} [opts.contractId]
   * @param {function} opts.fetch - proxied fetch function
   * @param {function} [opts.onUnauthorized] - async () => newToken|null
   */
  constructor({ token, studentId, profileId, personId, contractId, fetch: f, onUnauthorized }) {
    this.token = token;
    this.studentId = studentId;
    this.profileId = profileId;
    this.personId = personId;
    this.contractId = contractId;
    this._fetch = f;
    this._onUnauthorized = onUnauthorized || null;
    this._refreshing = null;
  }

  async apiFetch(url, opts = {}) {
    const doFetch = () =>
      this._fetch(url, {
        ...opts,
        headers: {
          "Auth-Token": this.token,
          Authorization: `Bearer ${this.token}`,
          Cookie: `aupdtoken=${this.token}; aupd_token=${this.token}`,
          "X-Mes-Subsystem": "familymp",
          "client-type": "diary-mobile",
          Accept: "application/json, text/plain, */*",
          ...opts.headers,
        },
      });

    let res = await doFetch();

    if (res.status === 401 && this._onUnauthorized) {
      if (!this._refreshing) {
        this._refreshing = this._onUnauthorized().finally(() => {
          this._refreshing = null;
        });
      }
      const newToken = await this._refreshing;
      if (newToken) {
        this.token = newToken;
        res = await doFetch();
      }
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`API ${res.status}: ${url}\n${text.slice(0, 300)}`);
    }
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("json")) {
      throw new Error(`API вернул не JSON (${ct.split(";")[0]}): ${url}`);
    }
    return res.json();
  }

  // --- Расписание ---

  async getSchedule(beginDate, endDate, { expand, mesRole = "student" } = {}) {
    const params = {
      person_ids: this.personId,
      begin_date: fmt(beginDate),
      end_date: fmt(endDate),
      expand: expand || "marks,homework,absence_reason_id,health_status,nonattendance_reason_id",
    };
    const data = await this.apiFetch(
      `${BASE_SCHOOL}/api/eventcalendar/v1/api/events?${qs(params)}`,
      { headers: { "x-mes-role": mesRole } },
    );
    return data.response || data;
  }

  // --- Оценки ---

  async getMarks(fromDate, toDate) {
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
      from_date: fmt(fromDate),
      to_date: fmt(toDate),
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/marks?${qs(params)}`);
    return data.payload || data;
  }

  async getSubjectMarks() {
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/subject_marks/short?${qs(params)}`);
    return data.payload || data;
  }

  // --- Домашние задания ---

  async getHomework(fromDate, toDate) {
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
      from_date: fmt(fromDate),
      to_date: fmt(toDate),
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/homeworks/short?${qs(params)}`);
    return data.payload || data;
  }

  // --- Посещения ---

  async getVisits(fromDate, toDate) {
    if (!this.contractId) return null;
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
      contract_id: this.contractId,
      from_date: fmt(fromDate),
      to_date: fmt(toDate),
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/visits?${qs(params)}`);
    return data.payload || data;
  }

  // --- Профиль ---

  async getProfile() {
    const params = { profile_id: this.profileId };
    return this.apiFetch(`${BASE_API}/family/mobile/v1/profile?${qs(params)}`);
  }

  async getProfileInfo() {
    return this.apiFetch(`${BASE_DNEVNIK}/acl/api/users/profile_info`);
  }

  async getStudentProfiles(personId) {
    return this.apiFetch(
      `${BASE_SCHOOL}/api/ej/core/family/v1/student_profiles?person_id=${personId}`,
    );
  }

  // --- Предметы ---

  async getSubjects() {
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/subjects/list?${qs(params)}`);
    return data.payload || data;
  }

  // --- Уведомления ---

  async getNotifications() {
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/notifications/search?${qs(params)}`);
    return data.payload || data;
  }

  // --- Рейтинг ---

  async getRatingByClass(classUnitId, date) {
    const params = {
      profile_id: this.profileId,
      person_id: this.personId,
      class_unit_id: classUnitId,
      date: fmt(date),
    };
    return this.apiFetch(`${BASE_API}/ej/rating/v1/rank/class?${qs(params)}`);
  }

  // --- Школа ---

  async getSchoolInfo(schoolId, classUnitId) {
    const params = {
      profile_id: this.profileId,
      school_id: schoolId,
      class_unit_id: classUnitId,
    };
    return this.apiFetch(`${BASE_API}/family/mobile/v1/school_info?${qs(params)}`);
  }

  // --- Период ---

  async getPeriodsSchedule(fromDate, toDate) {
    const params = {
      student_id: this.studentId,
      profile_id: this.profileId,
      from_date: fmt(fromDate),
      to_date: fmt(toDate),
    };
    const data = await this.apiFetch(`${BASE_API}/family/mobile/v1/periods_schedules?${qs(params)}`);
    return data.payload || data;
  }
}
