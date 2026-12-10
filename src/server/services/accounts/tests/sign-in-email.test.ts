import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, string | undefined> = {};
vi.mock("@/env", () => ({ env }));

const { sendSignInLink, signInMessage } =
  await import("@/server/services/accounts/sign-in-email");

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, {
    NODE_ENV: "production",
    SENDGRID_API_KEY: "SG.key",
    SENDGRID_FROM_EMAIL: "hello@example.com",
  });
});

describe("sign-in email", () => {
  it("sends the link w/o tracking or an unsubscribe group", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    await sendSignInLink("a@b.co", "https://x.co/verify?t=1&u=2", fetchImpl);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string);
    expect(body.personalizations[0].to[0].email).toBe("a@b.co");
    expect(body.asm).toBeUndefined();
    expect(body.tracking_settings.click_tracking.enable).toBe(false);
    expect(body.content[1].value).toContain(
      'href="https://x.co/verify?t=1&amp;u=2"'
    );
  });

  it("escapes the link in HTML", () => {
    const msg = signInMessage("a@b.co", 'https://x.co/"><script>');
    expect(msg.content[1].value).not.toContain("<script>");
  });

  it("refuses to pretend in production w/o SendGrid", async () => {
    env.SENDGRID_API_KEY = undefined;
    await expect(sendSignInLink("a@b.co", "https://x.co")).rejects.toThrow(
      /SendGrid/
    );
  });

  it("logs the link in development w/o SendGrid", async () => {
    env.SENDGRID_API_KEY = undefined;
    env.NODE_ENV = "development";
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await sendSignInLink("a@b.co", "https://x.co/link");
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("https://x.co/link")
    );
  });
});
