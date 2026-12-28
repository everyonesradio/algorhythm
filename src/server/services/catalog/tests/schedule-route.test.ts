import { beforeEach, describe, expect, it, vi } from "vitest";

const runDueJobs = vi.fn(async () => ({ due: 1, open: 1, ran: 1 }));
vi.mock("@lib/prisma", () => ({ default: {} }));
vi.mock("@/server/services/catalog/queue", () => ({ runDueJobs }));
vi.mock("@/server/services/catalog/background", () => ({
  JOB_BUDGET_MS: 1000,
  serverRunnerDeps: () => ({}),
}));
vi.mock("@/utils/logger", () => ({ logger: { info: vi.fn() } }));

const { default: handler } = await import("@/pages/api/schedules/ingest");

const call = async (authorization?: string) => {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  await handler({ headers: { authorization } } as never, res as never);
  return res;
};

describe("ingest schedule route", () => {
  beforeEach(() => {
    runDueJobs.mockClear();
  });

  it("refuses everyone when no secret is configured", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).statusCode).toBe(503);
    expect(runDueJobs).not.toHaveBeenCalled();
  });

  it("refuses a wrong secret", async () => {
    vi.stubEnv("CRON_SECRET", "a-long-enough-secret-value");
    expect((await call("Bearer nope")).statusCode).toBe(401);
    expect(runDueJobs).not.toHaveBeenCalled();
  });

  it("runs due jobs with a time budget for Vercel's scheduler", async () => {
    vi.stubEnv("CRON_SECRET", "a-long-enough-secret-value");
    const res = await call("Bearer a-long-enough-secret-value");
    expect(res.statusCode).toBe(200);
    expect(runDueJobs).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ deadline: expect.any(Number) })
    );
  });
});
