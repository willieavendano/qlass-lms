import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  requireTeacherInClass: vi.fn(),
  placement: {
    listTargetClasses: vi.fn(),
    listImports: vi.fn(),
    previewPlacement: vi.fn(),
    confirmPlacement: vi.fn(),
    loadSavedUnitsDocument: vi.fn(),
    loadImportDocument: vi.fn(),
  },
}));

vi.mock("@/lib/auth", () => ({ requireSession: mocks.requireSession }));
vi.mock("@/lib/permissions", () => ({ requireTeacherInClass: mocks.requireTeacherInClass }));
vi.mock("@/lib/curriculum-placement", () => {
  class CurriculumRequestError extends Error {
    constructor(readonly status: number, message: string, readonly issues?: unknown[]) {
      super(message);
    }
  }
  return { ...mocks.placement, CurriculumRequestError };
});

import { CurriculumRequestError } from "@/lib/curriculum-placement";
import { resetRateLimits } from "@/lib/ratelimit";
import { GET as getOptions } from "./route";
import { POST as preview } from "./preview/route";
import { POST as confirm } from "./confirm/route";
import { GET as getSaved } from "./saved/route";
import { GET as getImport } from "./imports/[importId]/route";

const params = { id: "class-1", importId: "imp-1" };
const TOKEN = "a".repeat(64);
const post = (body: unknown) =>
  new Request("http://localhost/x", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const get = () => new Request("http://localhost/x");

const endpoints: [string, () => Promise<Response>][] = [
  ["GET options", () => getOptions(get(), { params })],
  ["POST preview", () => preview(post({}), { params })],
  ["POST confirm", () => confirm(post({ token: TOKEN }), { params })],
  ["GET saved", () => getSaved(get(), { params })],
  ["GET import", () => getImport(get(), { params })],
];

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mocks.requireSession.mockResolvedValue({ user: { id: "teacher-1" } });
  mocks.requireTeacherInClass.mockResolvedValue({ role: "TEACHER" });
});

describe("curriculum routes are teacher-only", () => {
  it.each(endpoints)("%s returns 401 without a session", async (_name, call) => {
    mocks.requireSession.mockResolvedValue(new Response("{}", { status: 401 }));
    expect((await call()).status).toBe(401);
    for (const fn of Object.values(mocks.placement)) expect(fn).not.toHaveBeenCalled();
  });

  it.each(endpoints)("%s returns 403 to students and non-members", async (_name, call) => {
    mocks.requireTeacherInClass.mockResolvedValue(null);
    expect((await call()).status).toBe(403);
    expect(mocks.requireTeacherInClass).toHaveBeenCalledWith("teacher-1", "class-1");
    for (const fn of Object.values(mocks.placement)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("GET options", () => {
  it("marks the current class and returns the caller's imports", async () => {
    mocks.placement.listTargetClasses.mockResolvedValue([
      { id: "class-1", name: "Physics", section: "P1" },
      { id: "class-2", name: "Physics", section: "P2" },
    ]);
    mocks.placement.listImports.mockResolvedValue([]);
    const body = await (await getOptions(get(), { params })).json();
    expect(body.targets.map((t: { current: boolean }) => t.current)).toEqual([true, false]);
    expect(mocks.placement.listImports).toHaveBeenCalledWith("teacher-1");
  });
});

describe("preview and confirm", () => {
  it("previews with the session user, never an id from the body", async () => {
    mocks.placement.previewPlacement.mockResolvedValue({ token: TOKEN });
    const res = await preview(post({ userId: "someone-else", targets: [] }), { params });
    expect(res.status).toBe(200);
    expect(mocks.placement.previewPlacement.mock.calls[0][0]).toBe("teacher-1");
  });

  it("requires a preview token to confirm and strips it from the request", async () => {
    expect((await confirm(post({ targets: [] }), { params })).status).toBe(400);
    expect((await confirm(post({ token: "short" }), { params })).status).toBe(400);
    expect(mocks.placement.confirmPlacement).not.toHaveBeenCalled();

    mocks.placement.confirmPlacement.mockResolvedValue({ confirmed: true });
    const res = await confirm(post({ token: TOKEN, timeZone: "UTC" }), { params });
    expect(res.status).toBe(200);
    expect(mocks.placement.confirmPlacement).toHaveBeenCalledWith("teacher-1", { timeZone: "UTC" }, TOKEN);
  });

  it("maps request errors to their status and hides unexpected ones", async () => {
    mocks.placement.previewPlacement.mockRejectedValueOnce(
      new CurriculumRequestError(403, "You can only place a curriculum into active classes you teach.")
    );
    expect((await preview(post({}), { params })).status).toBe(403);

    mocks.placement.confirmPlacement.mockRejectedValueOnce(new CurriculumRequestError(409, "Stale"));
    expect((await confirm(post({ token: TOKEN }), { params })).status).toBe(409);

    mocks.placement.confirmPlacement.mockRejectedValueOnce(new Error("secret database detail"));
    const res = await confirm(post({ token: TOKEN }), { params });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
  });

  it("rejects malformed and oversized bodies before doing any work", async () => {
    expect((await preview(post("{nope"), { params })).status).toBe(400);
    expect((await preview(post(" ".repeat(500_001)), { params })).status).toBe(413);
    expect(mocks.placement.previewPlacement).not.toHaveBeenCalled();
  });

  it("rate limits confirm per teacher", async () => {
    mocks.placement.confirmPlacement.mockResolvedValue({ confirmed: true });
    for (let i = 0; i < 10; i += 1) {
      expect((await confirm(post({ token: TOKEN }), { params })).status).toBe(200);
    }
    expect((await confirm(post({ token: TOKEN }), { params })).status).toBe(429);
  });
});

describe("reuse endpoints", () => {
  it("returns 404 when there is nothing to reuse", async () => {
    mocks.placement.loadSavedUnitsDocument.mockResolvedValue(null);
    mocks.placement.loadImportDocument.mockResolvedValue(null);
    expect((await getSaved(get(), { params })).status).toBe(404);
    expect((await getImport(get(), { params })).status).toBe(404);
    expect(mocks.placement.loadImportDocument).toHaveBeenCalledWith("teacher-1", "imp-1");
  });
});
