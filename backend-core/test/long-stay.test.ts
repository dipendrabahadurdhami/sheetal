// Long-stay prices (backend-core/src/domain/rates.ts longStayTotal), with Shetal Living's 1BK prices: Rs. 4,000 a night; 3+ nights Rs. 3,800;
// 7+ nights Rs. 3,500; 15 nights Rs. 45,000; 30 nights Rs. 75,000.
import { describe, expect, it } from "vitest";
import { longStayOf, longStayTotal } from "../src/domain/rates.js";

const tiers = [{ nights: 3, rate: 3800 }, { nights: 7, rate: 3500 }, { nights: 15, total: 45000 }, { nights: 30, total: 75000 }];
const plain = (n: number) => 4000 * n;

describe("long-stay prices", () => {
  it("uses the night price below the first tier", () => {
    expect(longStayTotal(tiers, 1, plain(1))).toBe(4000);
    expect(longStayTotal(tiers, 2, plain(2))).toBe(8000);
  });
  it("uses the longest tier the stay reaches", () => {
    expect(longStayTotal(tiers, 3, plain(3))).toBe(11400);
    expect(longStayTotal(tiers, 7, plain(7))).toBe(24500);
    expect(longStayTotal(tiers, 15, plain(15))).toBe(45000);
    expect(longStayTotal(tiers, 30, plain(30))).toBe(75000);
  });
  it("shares a total price pro rata for longer stays", () => {
    expect(longStayTotal(tiers, 20, plain(20))).toBe(60000);
    expect(longStayTotal([{ nights: 15, total: 65000 }], 16, 8000 * 16)).toBe(69333);
  });
  it("never charges more than night by night, and ignores bad tiers", () => {
    expect(longStayTotal([{ nights: 3, rate: 9000 }], 3, plain(3))).toBe(12000);
    expect(longStayTotal([{ nights: 1, rate: 1 }, { nights: 5 }], 5, plain(5))).toBe(20000);
    expect(longStayTotal(null, 5, plain(5))).toBe(20000);
    expect(longStayOf([{ nights: 3, rate: "3800" }, "junk", { rate: 1 }])).toEqual([{ nights: 3, rate: 3800, total: null }]);
  });
});
