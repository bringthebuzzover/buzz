import {
  atTikTokHandle,
  canTikTokConnect,
  isTikTokLinkedStatus,
  normalizeTikTokHandle,
  normalizeTiktokConnectionStatus,
} from "./orgTikTok";

describe("orgTikTok helpers", () => {
  it("normalizes unknown wire values to disabled", () => {
    expect(normalizeTiktokConnectionStatus(undefined)).toBe("disabled");
    expect(normalizeTiktokConnectionStatus("bogus")).toBe("disabled");
  });

  it("classifies linked vs connectable statuses", () => {
    expect(isTikTokLinkedStatus("connected")).toBe(true);
    expect(isTikTokLinkedStatus("reconnect_required")).toBe(true);
    expect(isTikTokLinkedStatus("unlinked")).toBe(false);
    expect(canTikTokConnect("unlinked")).toBe(true);
    expect(canTikTokConnect("disabled")).toBe(false);
  });

  it("formats display handles with @", () => {
    expect(atTikTokHandle("club")).toBe("@club");
    expect(atTikTokHandle("@club")).toBe("@club");
    expect(atTikTokHandle(null)).toBe("—");
  });

  it("normalizes TikTok handles by stripping leading @ and whitespace", () => {
    expect(normalizeTikTokHandle("  @club  ")).toBe("club");
    expect(normalizeTikTokHandle("@@club")).toBe("club");
    expect(normalizeTikTokHandle("  @  ")).toBeNull();
    expect(normalizeTikTokHandle(null)).toBeNull();
  });
});