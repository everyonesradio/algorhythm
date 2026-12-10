// Handles live at /@handle, so they share the URL space with the app.
const RESERVED = new Set([
  "about",
  "account",
  "admin",
  "algorhythm",
  "api",
  "auth",
  "crate",
  "crates",
  "everyone",
  "help",
  "library",
  "me",
  "null",
  "privacy",
  "root",
  "scan",
  "scan-vinyl",
  "settings",
  "sign-in",
  "signin",
  "support",
  "undefined",
]);

export const HANDLE_RULES =
  "3–30 letters, numbers, dots or underscores, starting and ending with a letter or number.";

export const normalizeHandle = (raw: string) =>
  raw.trim().replace(/^@/, "").toLowerCase();

export type HandleProblem = "invalid" | "reserved";

export const handleProblem = (handle: string): HandleProblem | null => {
  if (!/^[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]$/.test(handle)) return "invalid";
  if (/[._]{2}/.test(handle)) return "invalid";
  if (RESERVED.has(handle)) return "reserved";
  return null;
};
