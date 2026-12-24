import { describe, expect, it } from "vitest";
import { add, divide, exact, round, type RoundingMode } from "./exact";

const show = (value: string | number, decimals: number, mode: RoundingMode) =>
  round(exact(value), decimals, mode);

describe("exact decimals", () => {
  it("adds decimals that binary floating point cannot hold", () => {
    expect(0.1 + 0.2).not.toBe(0.3);
    expect(add(exact(0.1), exact(0.2))).toEqual(exact("0.3"));
  });

  it("reads exponents and rejects anything that is not a plain amount", () => {
    expect(exact(1e-7)).toEqual(exact("0.0000001"));
    expect(exact("1e+3")).toEqual(exact("1000"));
    for (const bad of ["", " ", "-1", "abc", NaN, Infinity]) expect(() => exact(bad)).toThrow(RangeError);
  });

  it("rounds exact ties by the chosen mode", () => {
    // 1.005.toFixed(2) is "1.00" because its binary value sits below the tie.
    expect((1.005).toFixed(2)).toBe("1.00");
    expect(show("1.005", 2, "HALF_UP")).toBe("1.01");
    expect(show("1.005", 2, "HALF_EVEN")).toBe("1.00");
    expect(show("1.015", 2, "HALF_EVEN")).toBe("1.02");
    expect(show("1.009", 2, "DOWN")).toBe("1.00");
    expect(show("89.5", 0, "HALF_UP")).toBe("90");
    expect(show("0.05", 1, "HALF_UP")).toBe("0.1");
    expect(show("0", 2, "HALF_UP")).toBe("0.00");
  });

  it("refuses to divide by zero", () => {
    expect(() => divide(exact(1), exact(0))).toThrow(RangeError);
  });
});
