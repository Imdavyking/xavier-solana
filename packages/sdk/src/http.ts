import { XavierError } from "./types.js";

export function createHttp(baseUrl: string, key: string) {
  return async function request<T>(
    path: string,
    init?: { method?: string; body?: unknown },
  ): Promise<T> {
    const res = await fetch(`${baseUrl}${path}`, {
      method: init?.method ?? "GET",
      headers: { "content-type": "application/json", "x-xavier-key": key },
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: { code?: string };
    } & T;
    if (!res.ok) {
      if (json.error?.code === "unsupported_region")
        throw new XavierError("UNSUPPORTED_REGION");
      if (json.error?.code === "insufficient_liquidity")
        throw new XavierError("TEMPORARILY_UNAVAILABLE");
      throw new XavierError(
        "API_ERROR",
        json.error?.code ?? `HTTP ${res.status}`,
      );
    }
    return json;
  };
}
