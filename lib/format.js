export function createFormatters(timezone = "Europe/Moscow") {
  const fmtTime = (iso) => {
    if (!iso) return "";
    return new Date(iso).toLocaleTimeString("ru", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: timezone,
    });
  };

  const fmtDay = (iso) => {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString("ru", {
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      timeZone: timezone,
    });
  };

  const fmtDate = (iso) => {
    if (!iso) return "";
    return new Date(iso).toLocaleDateString("ru", {
      day: "2-digit",
      month: "2-digit",
      timeZone: timezone,
    });
  };

  const addDays = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d;
  };

  return { fmtTime, fmtDay, fmtDate, addDays };
}

export function printSchedule(events, { fmtTime, fmtDay }) {
  if (!events?.length) {
    console.log("Нет уроков на этот период.");
    return;
  }
  let curDay = null;
  for (const e of events.sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""))) {
    const day = fmtDay(e.start_at);
    if (day !== curDay) {
      curDay = day;
      console.log(`\n  ${day}`);
      console.log("-".repeat(45));
    }
    const room = e.room_number ? `  к.${e.room_number}` : "";
    console.log(`  ${fmtTime(e.start_at)}-${fmtTime(e.finish_at)}  ${e.subject_name || "?"}${room}`);
  }
}

export function printMarks(subjects, daysBack, { addDays }) {
  if (!subjects?.length) {
    console.log("Нет оценок.");
    return;
  }
  const cutoff = addDays(-daysBack).toISOString().slice(0, 10);
  for (const subj of subjects.sort((a, b) => (a.subject_name || "").localeCompare(b.subject_name || ""))) {
    const allMarks = subj.marks || [];
    const recent = daysBack ? allMarks.filter((m) => (m.date || "") >= cutoff) : allMarks;
    if (!recent.length) continue;
    const avg = subj.average || "\u2014";
    const trend = subj.dynamic === "UP" ? " \u2191" : subj.dynamic === "DOWN" ? " \u2193" : "";
    const str = recent.map((m) => m.value).join(" ");
    console.log(`${subj.subject_name || "?"} (${subj.period || ""}): ${str}  ср.${avg}${trend}`);
    for (const m of recent) {
      const parts = [m.date?.slice(5), m.control_form_name, m.comment].filter(Boolean);
      if (parts.length) console.log(`    ${m.value} — ${parts.join(", ")}`);
    }
  }
}

export function printHomework(events, { fmtDay }) {
  if (!events?.length) {
    console.log("Нет уроков на этот период.");
    return;
  }
  let found = false;
  let curDay = null;
  for (const e of events.sort((a, b) => (a.start_at || "").localeCompare(b.start_at || ""))) {
    const descs = e.homework?.descriptions?.filter(Boolean) || [];
    if (!descs.length) continue;
    found = true;
    const day = fmtDay(e.start_at);
    if (day !== curDay) {
      curDay = day;
      console.log(`\n  ${day}`);
      console.log("-".repeat(45));
    }
    console.log(`  ${e.subject_name || "?"}: ${descs.join("; ")}`);
  }
  if (!found) console.log("Нет домашних заданий на этот период.");
}

export function printVisits(visits, { fmtDate }) {
  if (visits === null) {
    console.log("contract_id не задан — посещения недоступны.");
    return;
  }
  if (!visits?.length) {
    console.log("Нет данных о посещениях сегодня.");
    return;
  }
  for (const day of visits) {
    console.log(`  ${fmtDate(day.date)}:`);
    for (const v of day.visits || []) {
      const inTime = v.in && v.in !== "-" ? v.in : null;
      const outTime = v.out && v.out !== "-" ? v.out : null;
      if (!inTime && !outTime) {
        console.log("    Нет проходов");
      } else {
        if (inTime) console.log(`    Вход:  ${inTime}`);
        if (outTime) console.log(`    Выход: ${outTime}`);
        if (v.duration && v.duration !== "-") console.log(`    В школе: ${v.duration}`);
      }
    }
  }
}

export function printChildren(cfg) {
  console.log("Настроенные дети:\n");
  for (const [, c] of Object.entries(cfg.children)) {
    const tok = c.token && c.token !== "USE_PARENT" ? "да" : c.parent ? `через ${c.parent}` : "НЕТ";
    const ref = c.refresh_token ? "да" : c.parent ? `через ${c.parent}` : "нет";
    console.log(`  ${c.display_name} (${(c.aliases || []).join(", ")})`);
    console.log(`    токен: ${tok}  авто-рефреш: ${ref}`);
    console.log(`    student_id: ${c.student_id || "\u2014"}  person_id: ${c.person_id || "\u2014"}`);
    console.log();
  }
}
