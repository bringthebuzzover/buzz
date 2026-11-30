import { tiktokProfileUrl } from "./tiktokProfileUrl";

describe("tiktokProfileUrl", () => {
  it("builds a www.tiktok.com URL and strips a leading @", () => {
    expect(tiktokProfileUrl("@campusclub")).toBe(
      "https://www.tiktok.com/@campusclub",
    );
    expect(tiktokProfileUrl("campusclub")).toBe(
      "https://www.tiktok.com/@campusclub",
    );
  });

  it("returns null for blank handles", () => {
    expect(tiktokProfileUrl(null)).toBeNull();
    expect(tiktokProfileUrl("  ")).toBeNull();
  });
});