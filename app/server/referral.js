import { UNLOCK_LEVEL } from "./progression.js";

/** Public invite codes. Not the session token. */
export const REFERRAL_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_LENGTH = 8;

/** The level an invited friend must reach before the inviter gets a pack. */
export function referralLevelGate(config) {
  const value = Number(config?.referral?.level);
  return Number.isInteger(value) && value >= 1 && value <= 15 ? value : UNLOCK_LEVEL;
}

export function normalizeInviteCode(value) {
  const raw = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (raw.length < 6 || raw.length > 12) return null;
  if ([...raw].some((character) => !REFERRAL_CODE_ALPHABET.includes(character))) return null;
  return raw;
}

export function newReferralCode(random = Math.random) {
  let code = "";
  for (let index = 0; index < REFERRAL_CODE_LENGTH; index += 1) {
    code += REFERRAL_CODE_ALPHABET[Math.floor(random() * REFERRAL_CODE_ALPHABET.length)];
  }
  return code;
}

/** Stable per invitee, and safe to show on the inviter's card. Not a session token. */
export function referralMarker(code) {
  const normalized = normalizeInviteCode(code);
  return normalized ? `referral-${normalized}` : null;
}
