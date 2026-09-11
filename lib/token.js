import { appendFileSync } from "fs";
import { join, dirname } from "path";
import { fileURLToPath } from "url";

const BASE_AUTH = "https://login.mos.ru";
const BASE_SCHOOL = "https://school.mos.ru";
const BASE_DNEVNIK = "https://dnevnik.mos.ru";

// Стабильный UA: без него СУДИР пишет в письмах «Устройство: Неизвестное»
// и каждый вход выглядит как вход с нового устройства.
const USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOG_PATH = join(__dirname, "..", "refresh.log");

function log(msg) {
  // Москва (UTC+3, без переходов) — чтобы лог сходился с mtime файлов и письмами mos.ru
  const ts = new Date(Date.now() + 3 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);
  const line = `[${ts} MSK] ${msg}\n`;
  // Под кроном stderr уже перенаправлен в этот же refresh.log — дублировать нечего.
  // На интерактивном запуске, наоборот, хочется видеть ход дела на экране.
  if (process.stderr.isTTY) console.error(line.trimEnd());
  try { appendFileSync(LOG_PATH, line); } catch {}
}

function mask(s, show = 8) {
  if (!s) return "(null)";
  return s.slice(0, show) + "..." + s.slice(-4);
}

/**
 * Получить mos.ru access_token через grant_type=client_credentials.
 *
 * Сценарий Blitz «Повторный вход пользователя». В отличие от refresh_token,
 * НЕ требует живой SSO-сессии и не тратит цепочку ротаций: привязка
 * client_id↔учётка переживает истечение сессии (проверено 11.09.2026 —
 * работал через двое суток после смерти гранта).
 */
async function mosTokenViaClientCredentials({ clientId, clientSecret, fetch: f }) {
  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  log(`  → POST ${BASE_AUTH}/sps/oauth/te (client_credentials)`);

  const res = await f(`${BASE_AUTH}/sps/oauth/te`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "openid profile" }).toString(),
  });

  log(`  ← mos.ru status: ${res.status} ${res.statusText}`);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    log(`  ← mos.ru error body: ${body.slice(0, 300)}`);
    if (body.includes("invalid_client")) log(`  ДИАГНОЗ: client_id аннулирован — нужен полный логин с СМС`);
    return null;
  }

  const data = await res.json();
  if (!data.access_token) {
    log(`  ← нет access_token в ответе (ключи: ${Object.keys(data).join(", ")})`);
    return null;
  }

  log(`  ← access_token: ${mask(data.access_token)} (expires_in ${data.expires_in})`);
  return { accessToken: data.access_token, refreshToken: null };
}

/**
 * Получить mos.ru access_token через grant_type=refresh_token.
 * Запасной путь: работает только пока жива SSO-сессия (24 ч от логина),
 * и каждый вызов ротирует refresh_token.
 */
async function mosTokenViaRefresh({ refreshToken, clientId, clientSecret, fetch: f }) {
  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  log(`  → POST ${BASE_AUTH}/sps/oauth/te (refresh_token ${mask(refreshToken)})`);

  const res = await f(`${BASE_AUTH}/sps/oauth/te`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken }).toString(),
  });

  log(`  ← mos.ru status: ${res.status} ${res.statusText}`);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    log(`  ← mos.ru error body: ${body.slice(0, 300)}`);
    if (body.includes("access_denied")) log(`  ДИАГНОЗ: SSO-сессия mos.ru завершена (живёт 24 ч от логина)`);
    if (body.includes("invalid_client")) log(`  ДИАГНОЗ: client_id аннулирован — нужен полный логин с СМС`);
    return null;
  }

  const data = await res.json();
  if (!data.access_token) return null;

  const rotated = data.refresh_token && data.refresh_token !== refreshToken;
  log(`  ← access_token: ${mask(data.access_token)} (expires_in ${data.expires_in}), ротация: ${rotated ? "ДА" : "нет"}`);
  return { accessToken: data.access_token, refreshToken: data.refresh_token || refreshToken };
}

/** Обменять mos.ru access_token на mesh_access_token. */
async function mosToMesh({ accessToken, fetch: f }) {
  log(`  → POST ${BASE_SCHOOL}/v3/auth/sudir/auth`);

  const res = await f(`${BASE_SCHOOL}/v3/auth/sudir/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify({ user_authentication_for_mobile_request: { mos_access_token: accessToken } }),
  });

  log(`  ← МЭШ status: ${res.status} ${res.statusText}`);

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    log(`  ← МЭШ error body: ${body.slice(0, 300)}`);
    return null;
  }

  const data = await res.json();
  const token = data.user_authentication_for_mobile_response?.mesh_access_token;
  log(`  ← mesh_access_token: ${token ? mask(token) : "ОТСУТСТВУЕТ"}`);
  return token || null;
}

/**
 * Активировать свежий mesh-токен.
 *
 * Обязательный шаг: «Token that haven't been used in this request is not
 * eligible for other requests» (OctoDiary, DSchoolAPI.profilesId). Без него
 * токен формально валиден, но боевые эндпоинты отвечают 401.
 */
async function activate({ token, fetch: f }) {
  log(`  → GET ${BASE_DNEVNIK}/acl/api/users/profile_info (активация)`);

  const res = await f(`${BASE_DNEVNIK}/acl/api/users/profile_info`, {
    headers: {
      "auth-token": token,
      "partner-source-id": "MOBILE",
      "User-Agent": USER_AGENT,
      Accept: "*/*",
    },
  });

  if (!res.ok) {
    log(`  ← активация FAILED: ${res.status}`);
    return false;
  }

  const profiles = await res.json().catch(() => null);
  if (!Array.isArray(profiles) || profiles.length === 0) {
    log(`  ← активация вернула пустой список профилей — токен считаем мёртвым`);
    return false;
  }

  log(`  ← активация OK: ${profiles.map((p) => `${p.id}/${p.type}`).join(", ")}`);
  return true;
}

/** Срок жизни mesh-токена из JWT — для лога. */
function tokenLifetime(token) {
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    const exp = new Date((p.exp + 3 * 3600) * 1000).toISOString().replace("T", " ").slice(0, 19);
    return `TTL ${((p.exp - p.iat) / 3600).toFixed(1)} ч, годен до ${exp} MSK`;
  } catch {
    return "не удалось разобрать JWT";
  }
}

/**
 * Обновить mesh_access_token.
 *
 * Сначала client_credentials (не зависит от SSO-сессии), при неудаче —
 * refresh_token. Полученный токен обязательно активируется; без успешной
 * активации рефреш считается провалившимся и токен не возвращается.
 *
 * @returns {{ token: string, refreshToken: string, via: string } | null}
 */
export async function refreshMeshToken({ refreshToken, clientId, clientSecret, fetch: f }) {
  log(`=== REFRESH START ===`);
  log(`  client_id: ${mask(clientId, 20)} | client_secret: ${mask(clientSecret, 4)}`);

  if (!clientId || !clientSecret) {
    log(`  ABORT: нет client_id/client_secret — нужен полный логин`);
    log(`  RESULT: FAILED (no credentials)`);
    log(`=== REFRESH END ===`);
    return null;
  }

  try {
    let via = "client_credentials";
    let mos = await mosTokenViaClientCredentials({ clientId, clientSecret, fetch: f });

    if (!mos && refreshToken) {
      log(`  client_credentials не сработал, пробую refresh_token`);
      via = "refresh_token";
      mos = await mosTokenViaRefresh({ refreshToken, clientId, clientSecret, fetch: f });
    }

    if (!mos) {
      log(`  RESULT: FAILED (не удалось получить mos access_token)`);
      log(`=== REFRESH END ===`);
      return null;
    }

    const token = await mosToMesh({ accessToken: mos.accessToken, fetch: f });
    if (!token) {
      log(`  RESULT: FAILED (не выдан mesh_access_token)`);
      log(`=== REFRESH END ===`);
      return null;
    }

    if (!(await activate({ token, fetch: f }))) {
      log(`  RESULT: FAILED (активация не прошла)`);
      log(`=== REFRESH END ===`);
      return null;
    }

    log(`  SUMMARY: через ${via}, ${tokenLifetime(token)}`);
    log(`  RESULT: SUCCESS`);
    log(`=== REFRESH END ===`);

    return { token, refreshToken: mos.refreshToken || refreshToken, via };
  } catch (e) {
    log(`  EXCEPTION: ${e.message}`);
    log(`  STACK: ${e.stack?.split("\n").slice(0, 3).join(" | ")}`);
    log(`  RESULT: FAILED (exception)`);
    log(`=== REFRESH END ===`);
    return null;
  }
}
