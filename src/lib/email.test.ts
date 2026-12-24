import { afterEach, describe, expect, it, vi } from "vitest";

const sendMail = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));

import { sendEmail } from "./email";

const message = { to: "learner@example.invalid", subject: "Grade posted: Lab", text: "x" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendEmail logging", () => {
  it("logs neither recipient nor subject when mail is off", async () => {
    vi.stubEnv("SMTP_HOST", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await sendEmail(message)).toBe(false);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/learner|Grade posted/);
  });

  it("logs only the error code when delivery fails", async () => {
    vi.stubEnv("SMTP_HOST", "smtp.example.invalid");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    sendMail.mockRejectedValue(
      Object.assign(new Error("Rejected: learner@example.invalid"), { code: "EENVELOPE" })
    );
    expect(await sendEmail(message)).toBe(false);
    expect(log.mock.calls).toEqual([["[email] send failed:", "EENVELOPE"]]);
  });
});
