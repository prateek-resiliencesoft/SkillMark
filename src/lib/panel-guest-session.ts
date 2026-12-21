import { SignJWT, jwtVerify } from "jose";
import type { SessionUser } from "@/lib/auth-session";

export const PANEL_GUEST_COOKIE = "resiliencesoft_panel_guest";
const PANEL_GUEST_PURPOSE = "panel-guest-session";
const PANEL_GUEST_MAX_AGE = 60 * 60 * 8;

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value || value.length < 32) throw new Error("AUTH_SECRET must be set (32+ chars)");
  return new TextEncoder().encode(value);
}

export type PanelGuestClaims = {
  userId: string;
  roundTwoId: string;
  participantId: string;
  name: string;
};

export async function signPanelGuestSession(claims: PanelGuestClaims): Promise<string> {
  return new SignJWT({
    purpose: PANEL_GUEST_PURPOSE,
    roundTwoId: claims.roundTwoId,
    participantId: claims.participantId,
    name: claims.name,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.userId)
    .setIssuedAt()
    .setExpirationTime(`${PANEL_GUEST_MAX_AGE}s`)
    .sign(secret());
}

export async function verifyPanelGuestSession(token: string | undefined | null): Promise<PanelGuestClaims | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (
      payload.purpose !== PANEL_GUEST_PURPOSE ||
      typeof payload.sub !== "string" ||
      typeof payload.roundTwoId !== "string" ||
      typeof payload.participantId !== "string" ||
      typeof payload.name !== "string"
    ) {
      return null;
    }
    return {
      userId: payload.sub,
      roundTwoId: payload.roundTwoId,
      participantId: payload.participantId,
      name: payload.name,
    };
  } catch {
    return null;
  }
}

export function panelGuestUser(claims: PanelGuestClaims): SessionUser {
  return {
    id: claims.userId,
    email: `panelist+${claims.userId}@guest.invalid`,
    user_metadata: { name: claims.name, panelGuest: true, roundTwoId: claims.roundTwoId },
  };
}
