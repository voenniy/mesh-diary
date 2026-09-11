#!/usr/bin/env node

/**
 * mesh — CLI для МЭШ дневника
 *
 * mesh login    <ребёнок>            Авторизация через mos.ru
 * mesh schedule <ребёнок> [--days N] Расписание (по умолч. 1 день)
 * mesh marks    <ребёнок> [--days N] Оценки (по умолч. 7 дней)
 * mesh homework <ребёнок> [--days N] Домашка (по умолч. 3 дня)
 * mesh visits   <ребёнок>            Посещения сегодня
 * mesh summary  <ребёнок>            Сводка
 * mesh children                      Список детей
 * mesh refresh  [ребёнок]            Обновить токен
 * mesh setup                         Создать конфиг
 */

import { join } from "path";
import { existsSync } from "fs";
import { createInterface } from "readline";

import { createProxiedFetch } from "./lib/proxy.js";
import { loadConfig, saveConfig, resolveChild, getTokenSource } from "./lib/config.js";
import { createFormatters, printSchedule, printMarks, printHomework, printVisits, printChildren } from "./lib/format.js";
import { refreshMeshToken } from "./lib/token.js";
import { MeshAPI } from "./lib/api.js";
import { authenticate } from "./lib/auth.js";

const __dirname = new URL(".", import.meta.url).pathname;
const CONFIG_PATH = join(__dirname, "config.json");
const EXAMPLE_PATH = join(__dirname, "config.example.json");

function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) =>
    rl.question(question, (a) => {
      rl.close();
      resolve(a.trim());
    }),
  );
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];
  const childName = args[1];
  const daysFlag = args.indexOf("--days");
  const daysN = daysFlag > -1 ? parseInt(args[daysFlag + 1]) || 1 : undefined;

  // --- setup (no config needed) ---
  if (cmd === "setup") {
    if (existsSync(CONFIG_PATH)) {
      console.log(`Конфиг уже существует: ${CONFIG_PATH}`);
      return;
    }
    if (existsSync(EXAMPLE_PATH)) {
      const { readFileSync } = await import("fs");
      const template = JSON.parse(readFileSync(EXAMPLE_PATH, "utf-8"));
      saveConfig(CONFIG_PATH, template);
    } else {
      saveConfig(CONFIG_PATH, {
        socks_proxy: "127.0.0.1:1080",
        timezone: "Europe/Moscow",
        children: {},
      });
    }
    console.log(`Создан: ${CONFIG_PATH}\nОтредактируй и используй: mesh login <имя>`);
    return;
  }

  // --- help ---
  if (cmd === "help" || !cmd) {
    console.log(`mesh — CLI для дневника МЭШ

  mesh login    <ребёнок>            Авторизация через mos.ru
  mesh schedule <ребёнок> [--days N] Расписание (по умолч. 1 день)
  mesh marks    <ребёнок> [--days N] Оценки (по умолч. 7 дней)
  mesh homework <ребёнок> [--days N] Домашка (по умолч. 3 дня)
  mesh visits   <ребёнок>            Посещения сегодня
  mesh summary  <ребёнок>            Сводка
  mesh refresh  [ребёнок]            Принудительно обновить токен
  mesh children                      Список детей
  mesh setup                         Создать конфиг`);
    return;
  }

  // --- everything else needs config ---
  const cfg = loadConfig(CONFIG_PATH);
  const f = createProxiedFetch(cfg.socks_proxy);
  const tz = cfg.timezone || "Europe/Moscow";
  const fmt = createFormatters(tz);

  function makeApi(childKey) {
    const child = cfg.children[childKey];
    const { sourceKey, source } = getTokenSource(cfg, childKey);
    return new MeshAPI({
      token: source.token,
      studentId: child.student_id,
      profileId: child.profile_id,
      personId: child.person_id,
      contractId: child.contract_id,
      fetch: f,
      onUnauthorized: async () => {
        const result = await refreshMeshToken({
          refreshToken: source.refresh_token,
          clientId: source.client_id,
          clientSecret: source.client_secret,
          fetch: f,
        });
        if (!result) return null;
        cfg.children[sourceKey].token = result.token;
        cfg.children[sourceKey].refresh_token = result.refreshToken;
        saveConfig(CONFIG_PATH, cfg);
        console.error(`[авто-рефреш] Токен ${cfg.children[sourceKey].display_name} обновлён`);
        return result.token;
      },
    });
  }

  switch (cmd) {
    case "children":
      printChildren(cfg);
      break;

    case "login": {
      if (!childName) throw new Error("mesh login <ребёнок>");
      const [key, child] = resolveChild(cfg, childName);
      console.log(`=== Вход для ${child.display_name} ===\n`);

      const username = await ask("Логин mos.ru (телефон или email): ");
      const password = await ask("Пароль mos.ru: ");
      if (!username || !password) throw new Error("Логин и пароль не могут быть пустыми.");

      const result = await authenticate({
        fetch: f,
        username,
        password,
        askSmsCode: () => ask("Введи SMS-код: "),
        onProgress: (msg) => console.log(msg),
      });

      const c = cfg.children[key];
      c.token = result.token;
      c.refresh_token = result.refreshToken;
      c.client_id = result.clientId;
      c.client_secret = result.clientSecret;
      if (result.profileId) c.profile_id = result.profileId;
      if (result.studentId) c.student_id = result.studentId;
      if (result.personId) c.person_id = result.personId;
      saveConfig(CONFIG_PATH, cfg);

      console.log(`\n${child.display_name} настроен!`);
      console.log(`  profile_id:  ${result.profileId || "\u2014"}`);
      console.log(`  student_id:  ${result.studentId || "\u2014"}`);
      console.log(`  person_id:   ${result.personId || "\u2014"}`);
      console.log(`  auto-refresh: ${result.refreshToken ? "да" : "нет"}`);
      break;
    }

    case "refresh": {
      const keysToRefresh = childName
        ? [resolveChild(cfg, childName)[0]]
        : Object.keys(cfg.children);
      const refreshed = new Set();
      const failed = new Set();
      for (const key of keysToRefresh) {
        const child = cfg.children[key];
        let sourceKey, source;
        try {
          ({ sourceKey, source } = getTokenSource(cfg, key));
        } catch {
          console.log(`${child.display_name}: нет токена, пропуск`);
          continue;
        }
        if (refreshed.has(sourceKey)) {
          if (sourceKey !== key)
            console.log(`${child.display_name}: уже обновлён (через ${cfg.children[sourceKey].display_name})`);
          continue;
        }
        if (failed.has(sourceKey)) {
          if (sourceKey !== key)
            console.log(`${child.display_name}: ❌ зависит от ${cfg.children[sourceKey].display_name} (рефреш не удался)`);
          continue;
        }
        const sourceName = cfg.children[sourceKey].display_name;
        const childName2 = child.display_name;
        const prefix = sourceKey !== key ? `${childName2} (через ${sourceName})` : sourceName;
        const result = await refreshMeshToken({
          refreshToken: source.refresh_token,
          clientId: source.client_id,
          clientSecret: source.client_secret,
          fetch: f,
        });
        if (result) {
          refreshed.add(sourceKey);
          cfg.children[sourceKey].token = result.token;
          cfg.children[sourceKey].refresh_token = result.refreshToken;
          saveConfig(CONFIG_PATH, cfg);
          console.log(`${prefix}: токен обновлён`);
        } else {
          failed.add(sourceKey);
          console.log(`${prefix}: ❌ рефреш не удался`);
        }
      }
      break;
    }

    case "schedule": {
      if (!childName) throw new Error("mesh schedule <ребёнок>");
      const [key] = resolveChild(cfg, childName);
      const api = makeApi(key);
      const events = await api.getSchedule(new Date(), fmt.addDays(daysN ?? 1), { expand: "marks,homework" });
      printSchedule(events, fmt);
      break;
    }

    case "marks": {
      if (!childName) throw new Error("mesh marks <ребёнок>");
      const [key] = resolveChild(cfg, childName);
      const api = makeApi(key);
      const subjects = await api.getSubjectMarks();
      printMarks(subjects, daysN ?? 7, fmt);
      break;
    }

    case "homework": {
      if (!childName) throw new Error("mesh homework <ребёнок>");
      const [key] = resolveChild(cfg, childName);
      const api = makeApi(key);
      const events = await api.getSchedule(new Date(), fmt.addDays(daysN ?? 3));
      printHomework(events, fmt);
      break;
    }

    case "visits": {
      if (!childName) throw new Error("mesh visits <ребёнок>");
      const [key] = resolveChild(cfg, childName);
      const api = makeApi(key);
      const visits = await api.getVisits(new Date(), new Date());
      printVisits(visits, fmt);
      break;
    }

    case "summary": {
      if (!childName) throw new Error("mesh summary <ребёнок>");
      const [key] = resolveChild(cfg, childName);
      const child = cfg.children[key];
      console.log(`=== Сводка: ${child.display_name} ===\n`);

      const now = new Date();
      const dow = now.getDay();
      const daysToNext = dow === 6 ? 2 : dow === 0 ? 1 : 0;

      console.log(daysToNext === 0 ? "── Расписание на сегодня ──" : "── Расписание (ближайший учебный день) ──");
      try {
        const api = makeApi(key);
        const events = await api.getSchedule(new Date(), fmt.addDays(daysToNext), { expand: "marks,homework" });
        printSchedule(events, fmt);
      } catch (e) {
        console.log(`  Ошибка: ${e.message}`);
      }

      console.log("\n── Оценки за неделю ──");
      try {
        const api = makeApi(key);
        const subjects = await api.getSubjectMarks();
        printMarks(subjects, 7, fmt);
      } catch (e) {
        console.log(`  Ошибка: ${e.message}`);
      }

      console.log("\n── Домашка на 3 дня ──");
      try {
        const api = makeApi(key);
        const events = await api.getSchedule(new Date(), fmt.addDays(3));
        printHomework(events, fmt);
      } catch (e) {
        console.log(`  Ошибка: ${e.message}`);
      }
      break;
    }

    default:
      console.error(`Неизвестная команда: ${cmd}`);
      console.error("Запусти: mesh help");
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(`Ошибка: ${e.message}`);
  process.exit(1);
});
