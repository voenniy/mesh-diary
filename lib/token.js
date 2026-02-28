const BASE_AUTH = "https://login.mos.ru";
const BASE_SCHOOL = "https://school.mos.ru";

/**
 * Refresh mesh access token via OAuth refresh_token flow.
 * Pure function — no side effects, no config I/O.
 *
 * @returns {{ token: string, refreshToken: string } | null}
 */
export async function refreshMeshToken({ refreshToken, clientId, clientSecret, fetch: f }) {
  if (!refreshToken || !clientId || !clientSecret) return null;

  try {
    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    const params = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });

    const res = await f(`${BASE_AUTH}/sps/oauth/te?${params}`, {
      method: "POST",
      headers: { Authorization: `Basic ${authHeader}` },
    });
    if (!res.ok) return null;

    const data = await res.json();
    if (!data.access_token) return null;

    const meshRes = await f(`${BASE_SCHOOL}/v3/auth/sudir/auth`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user_authentication_for_mobile_request: {
          mos_access_token: data.access_token,
        },
      }),
    });
    if (!meshRes.ok) return null;

    const meshData = await meshRes.json();
    const token = meshData.user_authentication_for_mobile_response?.mesh_access_token;
    if (!token) return null;

    return { token, refreshToken: data.refresh_token || refreshToken };
  } catch {
    return null;
  }
}
