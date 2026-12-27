import { beforeEach, describe, expect, it, vi } from "vitest";

const env: Record<string, string | undefined> = {};
vi.mock("@/env", () => ({ env }));

const { sendSignInCode, signInCodeMessage } =
  await import("@/server/services/accounts/sign-in-email");

beforeEach(() => {
  for (const k of Object.keys(env)) delete env[k];
  Object.assign(env, {
    NODE_ENV: "production",
    SENDGRID_API_KEY: "SG.key",
    SENDGRID_FROM_EMAIL: "hello@example.com",
  });
});

describe("sign-in code email", () => {
  it("sends the code w/o tracking or an unsubscribe group", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    await sendSignInCode("a@b.co", "123456", fetchImpl);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    const body = JSON.parse(init.body as string);
    expect(body.personalizations[0].to[0].email).toBe("a@b.co");
    expect(body.subject).toBe("123456 is your algoRhythm code");
    expect(body.asm).toBeUndefined();
    expect(body.tracking_settings.click_tracking.enable).toBe(false);
    expect(body.content[0].value).toContain("123 456");
    expect(body.content[1].value).toContain("123 456");
  });

  it("only puts digits in the email", () => {
    expect(() => signInCodeMessage("a@b.co", "<script>")).toThrow(/digits/);
  });

  it("refuses to pretend in production w/o SendGrid", async () => {
    env.SENDGRID_API_KEY = undefined;
    await expect(sendSignInCode("a@b.co", "123456")).rejects.toThrow(
      /SendGrid/
    );
  });

  it("logs the code in development w/o SendGrid", async () => {
    env.SENDGRID_API_KEY = undefined;
    env.NODE_ENV = "development";
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    await sendSignInCode("a@b.co", "654321");
    expect(log).toHaveBeenCalledWith(expect.stringContaining("654321"));
  });
});
