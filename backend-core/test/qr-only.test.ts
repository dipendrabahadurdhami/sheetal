// Sheetal takes money only by its Fonepay QR for now: in production a new checkout never offers or starts an online gateway.
import { describe, expect, it } from "vitest";
import { checkoutGateways, type Gateways } from "../src/domain/billing.js";

const all: Gateways = {
  esewa: { mode: "live", productCode: "X", secretKey: "s" },
  khalti: { mode: "live", secretKey: "s" },
  fonepay: { mode: "live", merchantCode: "M", secretKey: "s" },
  manual: true,
};

describe("checkoutGateways", () => {
  it("offers only the Fonepay QR (manual with a screenshot) in production", () => {
    expect(checkoutGateways(all, true)).toEqual({ esewa: null, khalti: null, fonepay: null, manual: true });
  });
  it("keeps manual off when staff switched it off", () => {
    expect(checkoutGateways({ ...all, manual: false }, true).manual).toBe(false);
  });
  it("leaves every gateway as it is outside production, so their own tests keep running", () => {
    expect(checkoutGateways(all, false)).toEqual(all);
  });
});

// The payload printed on the owner's Fonepay card (and in website/frontend/public/pay/*.png): its EMV checksum must be right.
describe("Sheetal's Fonepay QR payload", () => {
  const P = "0002010102110216427142002019090026350011fonepay.com071622224100201909055204739953035245802NP5926SHETAL REAL ESTATE PVT LTD6013BUDHANILKANTH6211070720743286304a35a";
  const crc = (s: string) => {
    let c = 0xffff;
    for (const b of Buffer.from(s)) { c ^= b << 8; for (let i = 0; i < 8; i++) c = (c & 0x8000 ? (c << 1) ^ 0x1021 : c << 1) & 0xffff; }
    return c.toString(16).padStart(4, "0");
  };
  it("has a valid checksum and the right terminal", () => {
    expect(crc(P.slice(0, -4))).toBe(P.slice(-4).toLowerCase());
    expect(P).toContain("2222410020190905");
  });
});
