import { getAccessToken } from "../auth/session";
import { config } from "../config";

// An error answer from the API. `message` is the API's own "error" text when it sent one; `data` is the whole parsed
// body (a scan answer carries more than the text: the result word and the time of the first check-in).
export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;
  constructor(status: number, message: string, data: unknown = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

type Options = { method?: string; body?: unknown };

const send = async (path: string, options: Options, forceRefresh: boolean): Promise<Response> => {
  const token = await getAccessToken(forceRefresh);
  const hasBody = options.body !== undefined;
  return fetch(`${config.apiUrl}${path}`, {
    method: options.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(hasBody && { "Content-Type": "application/json" }) },
    ...(hasBody && { body: JSON.stringify(options.body) }),
  });
};

const errorText = (data: unknown, status: number): string => {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") return data.error;
  return `Request failed (${status})`;
};

// Calls the API with the signed-in user's access token and returns the parsed JSON.
// A 401 can mean the token expired a moment ago: ask Cognito for fresh tokens and try ONCE more.
export const apiFetch = async <T,>(path: string, options: Options = {}): Promise<T> => {
  let res = await send(path, options, false);
  if (res.status === 401) res = await send(path, options, true);
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null; // not JSON (should not happen): fall back to a generic message below
    }
  }
  if (!res.ok) throw new ApiError(res.status, errorText(data, res.status), data);
  return data as T;
};
