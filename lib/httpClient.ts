export interface ParsedApiResponse<T = Record<string, any>> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string;
}

export async function parseJsonResponse<T = Record<string, any>>(
  res: Response,
  fallbackError?: string
): Promise<ParsedApiResponse<T>> {
  let raw = '';
  try {
    raw = await res.text();
  } catch (err) {
    return {
      ok: false,
      status: res.status,
      data: null,
      error:
        err instanceof Error
          ? err.message
          : fallbackError || `Unable to read server response (HTTP ${res.status}).`,
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    if (res.ok) {
      return { ok: true, status: res.status, data: {} as T, error: '' };
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      error:
        fallbackError ||
        `Server returned an empty response (HTTP ${res.status}${
          res.statusText ? ` ${res.statusText}` : ''
        }).`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: unknown; message?: unknown };
    const apiErr =
      typeof parsed?.error === 'string' && parsed.error.trim()
        ? parsed.error.trim()
        : typeof parsed?.message === 'string' && parsed.message.trim()
        ? parsed.message.trim()
        : '';

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data: parsed,
        error:
          apiErr ||
          fallbackError ||
          `Request failed with HTTP ${res.status}${
            res.statusText ? ` (${res.statusText})` : ''
          }.`,
      };
    }

    return { ok: true, status: res.status, data: parsed, error: '' };
  } catch {
    const plainSnippet = trimmed
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    return {
      ok: false,
      status: res.status,
      data: null,
      error:
        plainSnippet && !res.ok
          ? `Server returned non-JSON response (HTTP ${res.status}): ${plainSnippet}`
          : fallbackError ||
            `Server returned an invalid response format (HTTP ${res.status}).`,
    };
  }
}
