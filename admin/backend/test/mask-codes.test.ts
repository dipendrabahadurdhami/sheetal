// Staff pages must never show another person's one-time sign-in code.
import { describe, expect, it } from "vitest";
import { maskCodes, mayLookLikeCode } from "../src/modules/mask-codes.js";

describe("maskCodes", () => {
  it("hides the code in a sign-in email subject", () => {
    expect(maskCodes("216915 is your Sheetal sign-in code")).toBe("•••••• is your Sheetal sign-in code");
  });
  it("leaves invoice numbers and amounts with other characters alone", () => {
    expect(maskCodes("Payment to check: INV-2026-0001 (Rs. 300)")).toBe("Payment to check: INV-2026-0001 (Rs. 300)");
  });
  it("treats a digit search as a possible code", () => {
    expect(mayLookLikeCode("2169")).toBe(true);
    expect(mayLookLikeCode("owner@x.test")).toBe(false);
  });
});
