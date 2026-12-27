// ** Custom Components, Hooks, Utils, etc.
import { env } from "@/env";

export const CODE_TTL_MINUTES = 10;

const isCode = (s: string) => /^\d{4,10}$/.test(s);

/** A transactional email: no unsubscribe group, no tracking. */
export const signInCodeMessage = (to: string, code: string) => {
  // The code is ours (digits only), but never put anything else in HTML.
  if (!isCode(code)) throw new Error("Sign-in codes are digits only.");
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    from: { email: env.SENDGRID_FROM_EMAIL, name: "algoRhythm" },
    personalizations: [{ to: [{ email: to }] }],
    // In the subject so it shows in the notification without opening the email.
    subject: `${code} is your algoRhythm code`,
    content: [
      {
        type: "text/plain",
        value: `Your algoRhythm sign-in code:\n\n${spaced}\n\nIt expires in ${CODE_TTL_MINUTES} minutes. If you didn't ask for it, ignore this email: nobody can sign in without the code.`,
      },
      {
        type: "text/html",
        value: `<!doctype html><html><body style="margin:0;padding:0;background:#f4f0e8;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f0e8;"><tr><td align="center" style="padding:32px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border:2px solid #111111;border-radius:16px;"><tr><td style="padding:28px 28px 8px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#111111;"><p style="margin:0 0 4px 0;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#666666;">algoRhythm</p><p style="margin:0 0 20px 0;font-size:20px;font-weight:700;">Your sign-in code</p><p style="margin:0 0 20px 0;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:36px;font-weight:700;letter-spacing:6px;">${spaced}</p><p style="margin:0 0 24px 0;font-size:14px;line-height:20px;color:#444444;">Type it into algoRhythm to sign in. It expires in ${CODE_TTL_MINUTES} minutes.</p></td></tr><tr><td style="padding:0 28px 28px 28px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#777777;">Didn't ask for this? Ignore it. Nobody can sign in without the code.</td></tr></table></td></tr></table></body></html>`,
      },
    ],
    tracking_settings: {
      click_tracking: { enable: false, enable_text: false },
      open_tracking: { enable: false },
    },
    categories: ["sign-in"],
  };
};

export const sendSignInCode = async (
  to: string,
  code: string,
  fetchImpl: typeof fetch = fetch
) => {
  if (!env.SENDGRID_API_KEY || !env.SENDGRID_FROM_EMAIL) {
    if (env.NODE_ENV === "production") {
      throw new Error("SendGrid isn't configured: can't send sign-in codes.");
    }
    console.info(`[auth] sign-in code for ${to}: ${code}`);
    return;
  }
  const res = await fetchImpl("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.SENDGRID_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(signInCodeMessage(to, code)),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`SendGrid ${res.status}: ${detail.slice(0, 300)}`);
  }
};
