/**
 * Remembers which session report was open on an interview's Sessions tab, so going to
 * Content / Settings / History and back returns to that report instead of the list.
 * Kept per interview (sessionStorage, per browser tab) so another interview never reuses it.
 */

export const SESSION_QUERY_PARAM = "session";
const ROUND_PARAM = "round";
const KEY_PREFIX = "sm:sessions-tab:";

export interface RememberedSession {
  sessionId: string;
  round: string | null;
}

type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ROUND_RE = /^[12]$/;

export function sessionTabKey(interviewId: string): string {
  return `${KEY_PREFIX}${interviewId}`;
}

/** The open session (and round) from a Sessions-tab query string, or null for the list. */
export function readSessionFromSearch(search: string | URLSearchParams): RememberedSession | null {
  const p = new URLSearchParams(typeof search === "string" ? search : search.toString());
  const sessionId = p.get(SESSION_QUERY_PARAM);
  if (!sessionId || !ID_RE.test(sessionId)) return null;
  const round = p.get(ROUND_PARAM);
  return { sessionId, round: round && ROUND_RE.test(round) ? round : null };
}

export function rememberSession(store: KV | null, interviewId: string, value: RememberedSession | null): void {
  if (!store || !interviewId) return;
  try {
    if (value && ID_RE.test(value.sessionId)) store.setItem(sessionTabKey(interviewId), JSON.stringify(value));
    else store.removeItem(sessionTabKey(interviewId));
  } catch {
    /* storage full or disabled: fall back to the list */
  }
}

export function recallSession(store: KV | null, interviewId: string): RememberedSession | null {
  if (!store || !interviewId) return null;
  try {
    const raw = store.getItem(sessionTabKey(interviewId));
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<RememberedSession>;
    if (typeof v?.sessionId !== "string" || !ID_RE.test(v.sessionId)) return null;
    return { sessionId: v.sessionId, round: typeof v.round === "string" && ROUND_RE.test(v.round) ? v.round : null };
  } catch {
    return null;
  }
}

/** Sessions tab link: back to the remembered report when there is one, else the list. */
export function sessionsTabHref(basePath: string, remembered: RememberedSession | null): string {
  if (!remembered) return `${basePath}/sessions`;
  const p = new URLSearchParams({ [SESSION_QUERY_PARAM]: remembered.sessionId });
  if (remembered.round) p.set(ROUND_PARAM, remembered.round);
  return `${basePath}/sessions?${p.toString()}`;
}

/** The query string with the session (and its round) set, or both removed for the list. */
export function withSessionParam(search: string, sessionId: string | null): string {
  const p = new URLSearchParams(search);
  p.delete(ROUND_PARAM);
  if (sessionId) p.set(SESSION_QUERY_PARAM, sessionId);
  else p.delete(SESSION_QUERY_PARAM);
  const s = p.toString();
  return s ? `?${s}` : "";
}

export function browserSessionStore(): KV | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
