import { renderToStaticMarkup } from "react-dom/server";
import PostCard from "./PostCard";

describe("PostCard", () => {
  it.each([
    [false, null, true],
    [true, null, false],
    [true, "/images/post.jpg", true],
  ])("renders the thumbnail for hideEmptyThumb=%s and src=%s", (hideEmptyThumb, thumb, visible) => {
    const view = renderToStaticMarkup(
      <PostCard post={{}} thumb={thumb} caption="Campaign post" hideEmptyThumb={hideEmptyThumb} />,
    );
    expect(view.includes("image-fallback") || view.includes("<img")).toBe(visible);
    expect(view).not.toMatch(/<p(?:\s|>)/);
  });

  it.each(["instagram", "tiktok"])("keeps %s metadata and its available insights", (platform) => {
    const view = renderToStaticMarkup(
      <PostCard
        post={{ platform, views: 120, shares: 3, reach: 100 }}
        thumb={null}
        caption="Campaign post"
        meta={<span>Final figures (account no longer connected)</span>}
      />,
    );
    expect(view).toContain("Final figures (account no longer connected)");
    expect(view).toContain("Views");
    expect(view).toContain("Shares");
    expect(view.includes("Reach")).toBe(platform === "instagram");
  });
});
