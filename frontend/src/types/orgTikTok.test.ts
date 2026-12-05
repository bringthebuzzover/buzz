import {
  atTikTokHandle,
  canTikTokConnect,
  isTikTokLinkedStatus,
  normalizeTiktokConnectionStatus,
  TIKTOK_CANCELLED,
  tiktokErrorCopy,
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

  it("phrases a cancellation differently from a real failure", () => {
    expect(tiktokErrorCopy(TIKTOK_CANCELLED)).toEqual({
      title: "Connection cancelled",
      body: "You can try connecting your account again.",
    });
    expect(tiktokErrorCopy("This TikTok link expired.")).toEqual({
      title: "Couldn't connect TikTok",
      body: "This TikTok link expired.",
    });
  });
});