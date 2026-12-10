// ** Custom Components, Hooks, Utils, etc.
import { env } from "@/env";

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] ?? c
  );

/** A transactional email: no unsubscribe group, no tracking. */
export const signInMessage = (to: string, url: string) => {
  const link = escapeHtml(url);
  return {
    from: { email: env.SENDGRID_FROM_EMAIL, name: "algoRhythm" },
    personalizations: [{ to: [{ email: to }] }],
    subject: "Your algoRhythm sign-in link",
    content: [
      {
        type: "text/plain",
        value: `Sign in to algoRhythm:\n\n${url}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.`,
      },
      {
        type: "text/html",
        value: `<p>Sign in to algoRhythm:</p><p><a href="${link}">Sign in</a></p><p>The link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.</p>`,
      },
    ],
    tracking_settings: {
      click_tracking: { enable: false, enable_text: false },
      open_tracking: { enable: false },
    },
    categories: ["sign-in"],
  };
};

export const sendSignInLink = async (
  to: string,
  url: string,
  fetchImpl: typeof fetch = fetch
) => {
  if (!env.SENDGRID_API_KEY || !env.SENDGRID_FROM_EMAIL) {
    if (env.NODE_ENV === "production") {
      throw new Error("SendGrid isn't configured: can't send sign-in links.");
    }
    console.info(`[auth] sign-in link for ${to}: ${url}`);
    return;
  }
  const res = await fetchImpl("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.SENDGRID_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(signInMessage(to, url)),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`SendGrid ${res.status}: ${detail.slice(0, 300)}`);
  }
};
