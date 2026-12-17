import { describe, expect, it } from "vitest";
import { normalizeRoleId } from "../../../frontend/src/role-id.js";

describe("normalizeRoleId", () => {
  it("keeps UUID role ids intact", () => {
    const uuid = "133b1285-6e92-449b-a287-56afb4bf74b9";
    expect(normalizeRoleId(uuid)).toBe(uuid);
  });

  it("converts numeric role ids for the legacy database", () => {
    expect(normalizeRoleId("2")).toBe(2);
    expect(normalizeRoleId(2)).toBe(2);
  });
});
