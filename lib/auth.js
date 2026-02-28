import { randomBytes, createHash } from "crypto";
import { MeshAPI } from "./api.js";

const BASE_AUTH = "https://login.mos.ru";
const BASE_SCHOOL = "https://school.mos.ru";

const BEARER_TOKEN =
  "FqzGn1dTJ9BQCHgV0rmMjtYFIgaFf9TrGVEzgtju-zbtIbeJSkIyDcl0e2QMirTNpEqovTT8NvOLZI0XklVEIw";

const SOFTWARE_STATEMENT =
  "eyJ0eXAiOiJKV1QiLCJibGl0ejpraW5kIjoiU09GVF9TVE0iLCJhbGciOiJSUzI1NiJ9.eyJncmFudF90eXBlcyI6WyJhdXRob3JpemF0aW9uX2NvZGUiLCJwYXNzd29yZCIsImNsaWVudF9jcmVkZW50aWFscyIsInJlZnJlc2hfdG9rZW4iXSwic2NvcGUiOiJiaXJ0aGRheSBibGl0el9jaGFuZ2VfcGFzc3dvcmQgYmxpdHpfYXBpX3VzZWNfY2hnIGJsaXR6X3VzZXJfcmlnaHRzIGNvbnRhY3RzIG9wZW5pZCBwcm9maWxlIGJsaXR6X3JtX3JpZ2h0cyBibGl0el9hcGlfc3lzX3VzZXJfY2hnIGJsaXR6X2FwaV9zeXNfdXNlcnMgYmxpdHpfYXBpX3N5c191c2Vyc19jaGcgc25pbHMgYmxpdHpfYXBpX3N5c191c2VjX2NoZyBibGl0el9xcl9hdXRoIiwianRpIjoiYTVlM2NiMGQtYTBmYi00ZjI1LTk3ODctZTllYzRjOTFjM2ZkIiwic29mdHdhcmVfaWQiOiJkbmV2bmlrLm1vcy5ydSIsInNvZnR3YXJlX3ZlcnNpb24iOiIxIiwicmVzcG9uc2VfdHlwZXMiOlsiY29kZSIsInRva2VuIl0sImlhdCI6MTYzNjcyMzQzOSwiaXNzIjoiaHR0cHM6Ly9sb2dpbi5tb3MucnUiLCJyZWRpcmVjdF91cmlzIjpbImh0dHA6Ly9sb2NhbGhvc3QiLCJzaGVsbDovL2F1dGhwb3J0YWwiLCJkbmV2bmlrLW1lczovL29hdXRoMnJlZGlyZWN0IiwiaHR0cHM6Ly9zY2hvb2wubW9zLnJ1L2F1dGgvbWFpbi9jYWxsYmFjayIsImh0dHBzOi8vc2Nob29sLm1vcy5ydS92MS9vYXV0aC9jYWxsYmFjayIsImh0dHBzOi8vZG5ldm5pay5tb3MucnUvc3VkaXIiLCJodHRwczovL3NjaG9vbC5tb3MucnUvYXV0aC9jYWxsYmFjayIsImh0dHA6Ly9kbmV2bmlrLm1vcy5ydS9zdWRpciJdLCJhdWQiOlsiZG5ldm5pay5tb3MucnUiXX0.EERWGw5RGhLQ1vBiGrdG_eJrCyJEyan-H4UWT1gr4B9ZfP58pyJoVw5wTt8YFqzwbvHNQBnvrYfMCzOkHpsU7TxlETJpbWcWbnV5JI-inzXGyKCic2fAVauVCjos3v6AFiP6Uw6ZXIC6b9kQ5WgRVM66B9UwAB2MKTThTohJP7_MNZJ0RiOd8RLlvF4C7yfuqoGU2-KWLwr78ATniTvYFWszl8jAi_SiD9Ai1GWW4mO9-JQ01f4N9umC5Cy2tYiZhxbaz2rOsAQBBjY6rbCCJbCpb1lyGfs2qhhAB-ODGTq7W7r1WBlAm5EXlPpuW_9pi8uxdxiqjkG3d6xy7h7gtQ";

/**
 * Solve hashcash proof-of-work (mos.ru format: SHA-1, 15 bits).
 * Compatible with OctoDiary Python implementation.
 */
function solveProofOfWork(header) {
  const headerBuf = Buffer.from(header);
  const zeroBits = 15;

  for (let counter = 0; counter < 10_000_000; counter++) {
    const counterHex = counter.toString(16);
    const hash = createHash("sha1")
      .update(Buffer.concat([headerBuf, Buffer.from(counterHex)]))
      .digest();

    let bitCounter = 0;
    let ok = true;
    for (const byte of hash) {
      if (bitCounter >= zeroBits) break;
      const bitsRemain = zeroBits - bitCounter;
      if (bitsRemain >= 8) {
        if (byte === 0x00) {
          bitCounter += 8;
          continue;
        }
        ok = false;
        break;
      }
      for (let bit = bitsRemain - 1; bit >= 0; bit--) {
        bitCounter++;
        if (byte & (0x80 >> bit)) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
    }

    if (ok) return header + counterHex;
  }
  return header + "0";
}

/**
 * Full mos.ru OAuth login flow: device registration, PKCE, password, SMS, token exchange.
 * No readline, no console.log — all I/O through callbacks.
 *
 * @param {object} opts
 * @param {function} opts.fetch - proxied fetch function
 * @param {string} opts.username
 * @param {string} opts.password
 * @param {function} opts.askSmsCode - async () => string (SMS code)
 * @param {function} opts.onProgress - (message: string) => void
 * @returns {{ token, refreshToken, clientId, clientSecret, personId, profileId, studentId }}
 */
export async function authenticate({ fetch: f, username, password, askSmsCode, onProgress }) {
  const log = onProgress || (() => {});

  // Step 1: device registration
  log("Регистрация устройства...");
  const regResp = await f(`${BASE_AUTH}/sps/oauth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${BEARER_TOKEN}`,
    },
    body: JSON.stringify({
      software_id: "dnevnik.mos.ru",
      device_type: "android_phone",
      software_statement: SOFTWARE_STATEMENT,
    }),
  });
  const { client_id, client_secret } = await regResp.json();

  // Step 2: PKCE
  const codeVerifier = randomBytes(60).toString("base64url").slice(0, 80);
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");

  // Step 3: OAuth init + proof-of-work
  log("Инициализация OAuth...");
  const cookieJar = {};
  const fetchC = async (url, opts = {}) => {
    const cookie = Object.entries(cookieJar)
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const res = await f(url, {
      ...opts,
      redirect: "manual",
      headers: { ...opts.headers, Cookie: cookie },
    });
    for (const sc of res.headers.getSetCookie?.() || []) {
      const [kv] = sc.split(";");
      const eq = kv.indexOf("=");
      if (eq > 0) cookieJar[kv.slice(0, eq).trim()] = kv.slice(eq + 1).trim();
    }
    return res;
  };

  const aeParams = new URLSearchParams({
    response_type: "code",
    scope: "birthday contacts openid profile snils blitz_change_password blitz_user_rights blitz_qr_auth",
    access_type: "offline",
    display: "script",
    client_id,
    bip_action_hint: "used_sms",
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    redirect_uri: "dnevnik-mes://oauth2redirect",
  });

  const aeResp = await fetchC(`${BASE_AUTH}/sps/oauth/ae?${aeParams}`);
  const aeData = await aeResp.json();

  const pwItem = aeData.items?.find((i) => i.inquire === "login_with_password");
  let proofOfWork = "";
  if (pwItem?.proofOfWork) {
    log("Решаем proof-of-work...");
    proofOfWork = solveProofOfWork(String(pwItem.proofOfWork));
  }

  // Step 4: password login
  log("Вход по паролю...");
  const loginResp = await fetchC(`${BASE_AUTH}/sps/login/methods/headless/password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: username, password, proofOfWork }),
  });
  let loginData = {};
  try {
    loginData = await loginResp.json();
  } catch {}

  // Step 5: handle response chain
  let refreshToken = "";

  async function handleResponse(resp, data) {
    if (data.errors?.length) {
      throw new Error(
        `Авторизация: ${data.errors[0].code} — ${data.errors[0].text || JSON.stringify(data.errors[0])}`,
      );
    }

    for (const item of data.items || []) {
      if (item.inquire === "ask_to_send_sms" || item.inquire === "go_to_web") {
        const r = await fetchC(`${BASE_AUTH}/sps/login/methods/headless/sms/bind`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        });
        return handleResponse(r, await r.json().catch(() => ({})));
      }
    }

    if (data.inquire === "enter_sms_code") {
      const code = await askSmsCode();
      const r = await fetchC(`${BASE_AUTH}/sps/login/methods/headless/sms/bind`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `sms-code=${code}`,
      });
      const loc = r.headers.get("location") || "";
      if (loc.includes("code="))
        return handleResponse(r, { trust_code: loc.split("code=")[1]?.split("&")[0] });

      const text = await r.text();
      if (text.includes("Доверять")) {
        const tr = await fetchC(`${BASE_AUTH}/sps/login/ur/askToTrust`);
        const tl = tr.headers.get("location") || "";
        return handleResponse(tr, { trust_code: tl.split("code=")[1]?.split("&")[0] });
      }
      return handleResponse(r, JSON.parse(text));
    }

    if (data.trust_code) {
      log("Обмен кода на токен...");
      const auth = Buffer.from(`${client_id}:${client_secret}`).toString("base64");
      const te = new URLSearchParams({
        grant_type: "authorization_code",
        code: data.trust_code,
        redirect_uri: "dnevnik-mes://oauth2redirect",
        code_verifier: codeVerifier,
      });
      const teData = await (
        await f(`${BASE_AUTH}/sps/oauth/te?${te}`, {
          method: "POST",
          headers: { Authorization: `Basic ${auth}` },
        })
      ).json();

      refreshToken = teData.refresh_token || "";

      const mesh = await (
        await f(`${BASE_SCHOOL}/v3/auth/sudir/auth`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            user_authentication_for_mobile_request: {
              mos_access_token: teData.access_token,
            },
          }),
        })
      ).json();
      return mesh.user_authentication_for_mobile_response.mesh_access_token;
    }

    const loc = resp.headers?.get?.("location") || "";
    if (loc.includes("code="))
      return handleResponse(resp, { trust_code: loc.split("code=")[1]?.split("&")[0] });

    throw new Error(`Неожиданный ответ: ${JSON.stringify(data).slice(0, 300)}`);
  }

  const token = await handleResponse(loginResp, loginData);
  if (!token) throw new Error("Не удалось получить токен.");

  // Step 6: extract person_id from JWT, fetch student profile
  let personId = "";
  let profileId = "";
  let studentId = "";

  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64").toString());
    personId = payload.msh || "";
  } catch {}

  if (personId) {
    try {
      log("Получаем профиль ученика...");
      const api = new MeshAPI({ token, profileId: "0", fetch: f });
      const profiles = await api.getStudentProfiles(personId);
      if (Array.isArray(profiles) && profiles.length) {
        const p = profiles[0];
        profileId = String(p.id || "");
        studentId = profileId;
        log(`Ученик: ${p.user_name || p.short_name || "?"}, класс ${p.class_unit?.name || "?"}`);
      }
    } catch (e) {
      log(`Профиль: ${e.message}`);
    }
  }

  return {
    token,
    refreshToken,
    clientId: client_id,
    clientSecret: client_secret,
    personId,
    profileId,
    studentId,
  };
}
