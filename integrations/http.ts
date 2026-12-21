export async function bytes(
  url: string,
  options: RequestInit = {},
  limit = 8000000,
) {
  const response = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    cache: "no-store",
  });
  if (!response.ok || !response.body)
    throw Error("provider status " + response.status);
  const reader = response.body.getReader(),
    parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((total += value.length) > limit) {
      await reader.cancel();
      throw Error("size limit");
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}
export async function json(url: string, options?: RequestInit) {
  return JSON.parse((await bytes(url, options)).toString());
}
export function post(data: unknown, headers: Record<string, string> = {}) {
  return {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(data),
  };
}
export async function bridge(method: string, data: object) {
  const url = process.env.SCOUT_BRIDGE_URL,
    token = process.env.SCOUT_BRIDGE_TOKEN;
  if (!url || !token) throw Error("bridge disabled");
  return json(
    url.replace(/\/$/, "") + "/" + method,
    post(data, { authorization: "Bearer " + token }),
  );
}
