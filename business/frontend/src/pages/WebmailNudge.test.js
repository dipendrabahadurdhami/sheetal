import { describe, expect, it } from "vitest";
import { boxesWithoutWebmail } from "./WebmailNudge";

describe("boxesWithoutWebmail", () => {
  it("lists active mailboxes with no webmail password, for people who manage mail", () => {
    const o = { canManage: true, mailboxes: [{ address: "a@x.com", webmail: false, active: true }, { address: "b@x.com", webmail: true, active: true }, { address: "c@x.com", webmail: false, active: false }] };
    expect(boxesWithoutWebmail(o)).toEqual(["a@x.com"]);
  });
  it("shows nothing to someone who can't manage mail, or when the list is missing", () => {
    expect(boxesWithoutWebmail({ canManage: false, mailboxes: [{ address: "a@x.com", webmail: false }] })).toEqual([]);
    expect(boxesWithoutWebmail(null)).toEqual([]);
  });
});
