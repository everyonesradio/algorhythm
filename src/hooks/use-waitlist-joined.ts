import { useSyncExternalStore } from "react";

const KEY = "algorhythm:waitlist-joined";
const EVENT = "algorhythm:waitlist-joined";

const read = () => {
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    // Storage can be blocked (private mode, strict settings).
    return false;
  }
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export const markWaitlistJoined = () => {
  try {
    window.localStorage.setItem(KEY, "1");
  } catch {
    // Fall through: the event still hides the banner for this visit.
  }
  window.dispatchEvent(new Event(EVENT));
};

export const useWaitlistJoined = () =>
  useSyncExternalStore(subscribe, read, () => false);
