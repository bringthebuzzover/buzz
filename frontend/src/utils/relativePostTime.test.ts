import { relativePostTime } from "./relativePostTime";

const MIN = 60_000;

describe("relativePostTime", () => {
  const now = Date.UTC(2026, 11, 1, 12, 0, 0);

  it("renders each age bucket", () => {
    expect(relativePostTime(now - 30_000, now)).toBe("1m ago");
    expect(relativePostTime(now - 5 * MIN, now)).toBe("5m ago");
    expect(relativePostTime(now - 3 * 60 * MIN, now)).toBe("3h ago");
    expect(relativePostTime(now - 2 * 24 * 60 * MIN, now)).toBe("2d ago");
    expect(relativePostTime(now - 14 * 24 * 60 * MIN, now)).toBe("2w ago");
    expect(relativePostTime(now - 90 * 24 * 60 * MIN, now)).toBe("3mo ago");
    expect(relativePostTime(now - 400 * 24 * 60 * MIN, now)).toBe("1y ago");
  });

  it("never renders a negative or empty age as a broken string", () => {
    expect(relativePostTime(now + MIN, now)).toBe("just now");
    expect(relativePostTime(null, now)).toBe("");
    expect(relativePostTime(Number.NaN, now)).toBe("");
  });
});
