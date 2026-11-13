import { beforeEach, describe, expect, it, vi } from "vitest";

const { getAccessToken } = vi.hoisted(() => ({ getAccessToken: vi.fn() }));
vi.mock("../src/auth/session", () => ({ getAccessToken }));
vi.mock("../src/config", () => ({ config: { apiUrl: "https://api.test" } }));

import { ApiError, apiFetch } from "../src/api/client";

const reply = (status: number, body: string) => new Response(body, { status });

describe("apiFetch", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    getAccessToken.mockReset().mockResolvedValue("tok");
    vi.stubGlobal("fetch", fetchMock);
  });

  it("sends the access token and returns the parsed JSON", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, '{"ok":true}'));
    expect(await apiFetch<{ ok: boolean }>("/me")).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.test/me");
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(init.body).toBeUndefined();
  });

  it("sends a JSON body with a content type", async () => {
    fetchMock.mockResolvedValueOnce(reply(201, "{}"));
    await apiFetch("/events/e1/tickets", { method: "POST", body: { tierId: "t1" } });
    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.body).toBe('{"tierId":"t1"}');
  });

  it("throws ApiError with the API's own error text", async () => {
    fetchMock.mockResolvedValueOnce(reply(409, '{"error":"Sold out"}'));
    const err = await apiFetch("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).message).toBe("Sold out");
  });

  it("uses a generic message when the body is not JSON", async () => {
    fetchMock.mockResolvedValueOnce(reply(500, "oops"));
    const err = (await apiFetch("/x").catch((e: unknown) => e)) as ApiError;
    expect(err.message).toBe("Request failed (500)");
  });

  it("on 401 refreshes the tokens once and retries", async () => {
    fetchMock.mockResolvedValueOnce(reply(401, '{"message":"Unauthorized"}')).mockResolvedValueOnce(reply(200, '{"a":1}'));
    expect(await apiFetch("/me")).toEqual({ a: 1 });
    expect(getAccessToken.mock.calls).toEqual([[false], [true]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a second 401 is an error (no endless retry)", async () => {
    fetchMock.mockResolvedValue(reply(401, "{}"));
    const err = (await apiFetch("/me").catch((e: unknown) => e)) as ApiError;
    expect(err.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
