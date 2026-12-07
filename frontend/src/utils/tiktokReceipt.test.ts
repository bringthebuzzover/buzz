import {
  readTikTokReceipt,
  TIKTOK_RECEIPT_KEY,
  writeTikTokReceipt,
} from "./tiktokReceipt";

describe("tiktokReceipt", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("round-trips a new-connection receipt", () => {
    writeTikTokReceipt({ mode: "new", openId: "oid-1" });
    expect(readTikTokReceipt()).toEqual({ mode: "new", openId: "oid-1" });
  });

  it("is single use", () => {
    writeTikTokReceipt({ mode: "new", openId: "oid-1" });
    expect(readTikTokReceipt()).not.toBeNull();
    expect(readTikTokReceipt()).toBeNull();
    expect(window.sessionStorage.getItem(TIKTOK_RECEIPT_KEY)).toBeNull();
  });

  it("returns null when nothing was written", () => {
    expect(readTikTokReceipt()).toBeNull();
  });

  it("rejects a receipt with an unknown mode", () => {
    window.sessionStorage.setItem(
      TIKTOK_RECEIPT_KEY,
      JSON.stringify({ mode: "other", openId: "oid-1" }),
    );
    expect(readTikTokReceipt()).toBeNull();
  });

  it("rejects a receipt without an open id", () => {
    window.sessionStorage.setItem(
      TIKTOK_RECEIPT_KEY,
      JSON.stringify({ mode: "new", openId: "" }),
    );
    expect(readTikTokReceipt()).toBeNull();
  });

  it("rejects malformed JSON instead of throwing", () => {
    window.sessionStorage.setItem(TIKTOK_RECEIPT_KEY, "{not json");
    expect(readTikTokReceipt()).toBeNull();
  });
});
