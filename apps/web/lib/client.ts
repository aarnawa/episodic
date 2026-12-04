/** Calls from the browser. Everything goes to this site's own /api, which reaches the gateway. */

export class ApiError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;
  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

interface Problem {
  title?: string;
  detail?: string;
  errors?: Array<{ path: string; message: string }>;
}

export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'You seem to be offline. Check your connection and try again.');
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }
  if (!res.ok) {
    const p = (data ?? {}) as Problem;
    const fields = Object.fromEntries((p.errors ?? []).map((e) => [e.path.replace(/^body\./, ''), e.message]));
    const fallback = res.status >= 500 ? 'Something broke on our side. Try again in a moment.' : 'That didn’t work. Try again.';
    throw new ApiError(res.status, p.detail ?? p.title ?? fallback, fields);
  }
  return data as T;
}

export const messageOf = (err: unknown) =>
  err instanceof Error ? err.message : 'Something went wrong. Try again.';
