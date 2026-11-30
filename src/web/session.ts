import { randomBytes } from "crypto";
import { db } from "../db";

/** `__Host-` keeps the cookie on this exact host, over HTTPS, at path `/` (design D6). */
export const SESSION_COOKIE = "__Host-drama_session";
export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
/** Extend a session at most once a day, so a busy user does not write on every request. */
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

export interface WebSession {
  id: string;
  userId: string;
  username: string;
  avatar: string | null;
  createdAt: number;
  expiresAt: number;
}

interface Row {
  id: string;
  user_id: string;
  username: string;
  avatar: string | null;
  created_at: number;
  expires_at: number;
}

function fromRow(row: Row): WebSession {
  return {
    id: row.id,
    userId: row.user_id,
    username: row.username,
    avatar: row.avatar,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

/** A new session with a random 256-bit ID. Drops expired rows on the way. */
export function createSession(user: { id: string; username: string; avatar: string | null }, now: number): WebSession {
  const database = db();
  database.prepare("DELETE FROM web_sessions WHERE expires_at <= ?").run(now);
  const session: WebSession = {
    id: randomBytes(32).toString("base64url"),
    userId: user.id,
    username: user.username,
    avatar: user.avatar,
    createdAt: now,
    expiresAt: now + SESSION_MS,
  };
  database
    .prepare(
      "INSERT INTO web_sessions (id, user_id, username, avatar, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
    .run(session.id, session.userId, session.username, session.avatar, session.createdAt, session.expiresAt);
  return session;
}

/**
 * The live session for this ID, or null. Sliding expiry: a session used more
 * than a day after its last extension gets 30 more days; `refreshed` tells the
 * caller to send the cookie again.
 */
export function getSession(id: string, now: number): { session: WebSession; refreshed: boolean } | null {
  const row = db().prepare("SELECT * FROM web_sessions WHERE id = ?").get(id) as Row | undefined;
  if (!row) return null;
  if (row.expires_at <= now) {
    deleteSession(id);
    return null;
  }
  const session = fromRow(row);
  if (session.expiresAt - now > SESSION_MS - REFRESH_AFTER_MS) return { session, refreshed: false };
  session.expiresAt = now + SESSION_MS;
  db().prepare("UPDATE web_sessions SET expires_at = ? WHERE id = ?").run(session.expiresAt, id);
  return { session, refreshed: true };
}

export function deleteSession(id: string): void {
  db().prepare("DELETE FROM web_sessions WHERE id = ?").run(id);
}

export function avatarUrl(session: WebSession): string | null {
  return session.avatar ? `https://cdn.discordapp.com/avatars/${session.userId}/${session.avatar}.png?size=64` : null;
}
