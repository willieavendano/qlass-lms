import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  session: vi.fn(), teacher: vi.fn(), listInbox: vi.fn(), getReview: vi.fn(),
  listUnitReviews: vi.fn(), requestReview: vi.fn(), actOnReview: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ requireSession: mocks.session }));
vi.mock("@/lib/permissions", async (orig) => ({
  ...(await orig<typeof import("@/lib/permissions")>()),
  requireTeacherInClass: mocks.teacher,
}));
vi.mock("@/lib/unit-review-service", async (orig) => ({
  ...(await orig<typeof import("@/lib/unit-review-service")>()),
  listInbox: mocks.listInbox, getReview: mocks.getReview, listUnitReviews: mocks.listUnitReviews,
  requestReview: mocks.requestReview, actOnReview: mocks.actOnReview,
}));

import { GET as inbox } from "@/app/api/reviews/route";
import { GET as detail, POST as act } from "@/app/api/reviews/[reviewId]/route";
import { GET as history, POST as ask } from "@/app/api/classes/[id]/agent/runs/[runId]/reviews/route";
import { resetRateLimits } from "@/lib/ratelimit";
import { ReviewError } from "@/lib/unit-review-service";

const post = (body: unknown) => new Request("http://test", { method: "POST", body: JSON.stringify(body) });
const get = () => new Request("http://test");
const unit = { params: { id: "c1", runId: "r1" } };
const one = { params: { reviewId: "v1" } };
const request = { version: "2026-12-24T10:00:00.000Z", reviewerEmail: "kim@example.invalid" };
const service = [mocks.listInbox, mocks.getReview, mocks.listUnitReviews, mocks.requestReview, mocks.actOnReview];

beforeEach(() => {
  vi.resetAllMocks();
  resetRateLimits();
  mocks.session.mockResolvedValue({ user: { id: "u1", systemRole: "TEACHER", email: "u@example.invalid" } });
  mocks.teacher.mockResolvedValue({ role: "TEACHER" });
});

describe("colleague review routes", () => {
  it("returns 401 everywhere without a session and calls nothing", async () => {
    mocks.session.mockImplementation(async () => new Response("{}", { status: 401 }));
    for (const res of [inbox(), detail(get(), one), act(post({}), one), history(get(), unit), ask(post(request), unit)]) {
      expect((await res).status).toBe(401);
    }
    expect(service.every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("returns 403 on a unit's history and requests for anyone who does not teach the class", async () => {
    mocks.teacher.mockResolvedValue(null);
    expect((await history(get(), unit)).status).toBe(403);
    expect((await ask(post(request), unit)).status).toBe(403);
    expect(service.every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("returns 201 for a new request and 200 for a repeat", async () => {
    mocks.requestReview.mockResolvedValueOnce({ id: "v1", created: true }).mockResolvedValueOnce({ id: "v1", created: false });
    expect((await ask(post(request), unit)).status).toBe(201);
    expect((await ask(post(request), unit)).status).toBe(200);
    expect((await ask(post({ ...request, reviewerEmail: "nobody" }), unit)).status).toBe(400);
  });

  it("limits how many addresses one teacher can try", async () => {
    mocks.requestReview.mockRejectedValue(new ReviewError(400, "no"));
    for (let i = 0; i < 30; i += 1) expect((await ask(post(request), unit)).status).toBe(400);
    expect((await ask(post(request), unit)).status).toBe(429);
  });

  it("limits comments per user, but never decisions or withdrawals", async () => {
    const comment = () => act(post({ action: "comment", key: crypto.randomUUID(), body: "Note" }), one);
    for (let i = 0; i < 30; i += 1) expect((await comment()).status).toBe(200);
    expect((await comment()).status).toBe(429);
    expect(mocks.actOnReview).toHaveBeenCalledTimes(30);
    expect((await act(post({ action: "decide", decision: "APPROVED" }), one)).status).toBe(200);
    expect((await act(post({ action: "withdraw" }), one)).status).toBe(200);
    mocks.session.mockResolvedValue({ user: { id: "u2", systemRole: "TEACHER", email: "v@example.invalid" } });
    expect((await comment()).status).toBe(200);
  });

  it("maps service errors and hides unexpected ones", async () => {
    mocks.getReview.mockRejectedValueOnce(new ReviewError(404, "Review not found"));
    expect((await detail(get(), one)).status).toBe(404);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getReview.mockRejectedValueOnce(new Error("private detail"));
    const res = await detail(get(), one);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("private detail");
    expect(JSON.stringify(log.mock.calls)).not.toContain("private detail");
    log.mockRestore();
    expect((await act(post({ action: "publish" }), one)).status).toBe(400);
    expect(mocks.actOnReview).not.toHaveBeenCalled();
  });
});
