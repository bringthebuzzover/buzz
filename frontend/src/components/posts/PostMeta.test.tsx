/**
 * The metadata line groups into two units — figures, then time — so a narrow
 * card can break between them but never inside "0 likes · 0 comments".
 */
import { renderToString } from "react-dom/server";
import { PostMeta } from "./PostMeta";

const NOW = 1_800_000_000_000;

function render(meta: React.ReactElement) {
  const html = renderToString(meta);
  return {
    html,
    figures: /data-post-meta-figures[^>]*>(.*?)<\/span>/s.exec(html)?.[1] ?? "",
    hasTime: html.includes("data-post-meta-time"),
  };
}

describe("PostMeta", () => {
  it("groups the counts into one unit and the time into another", () => {
    const { html, figures, hasTime } = render(
      <PostMeta platform="tiktok" likes={0} comments={0} postedAt={NOW - 86_400_000} />,
    );

    // The counts are one unwrappable unit.
    expect(figures).toContain("0 likes · 0 comments");
    expect(hasTime).toBe(true);
    // The separator dot is its own item inside the time unit, hidden when the
    // time drops to a row of its own, so it cannot dangle at the end of the
    // figures row.
    const timeUnit = /data-post-meta-time[^>]*>(.*?)<\/span>/s.exec(html)?.[1] ?? "";
    expect(timeUnit).toContain('aria-hidden="true" class="max-sm:hidden"');
  });

  it("keeps the stale marker on one row with its dot attached", () => {
    const { html } = render(
      <PostMeta
        platform="instagram"
        likes={5}
        comments={1}
        postedAt={NOW - 7_200_000}
        metricsStale
        staleTestId="stale"
      />,
    );
    // The dot and the label are one flex item carrying the same phone-row class
    // as the time, so the marker wraps as a whole and never starts a row with a
    // bare "·".
    const staleUnit =
      /<span class="inline-flex items-center gap-x-1\.5 max-sm:basis-full"><span aria-hidden="true" class="max-sm:hidden">· <\/span><span data-testid="stale">/;
    expect(staleUnit.test(html)).toBe(true);
  });

  it("still renders the counts when there is no timestamp", () => {
    const { html, figures, hasTime } = render(
      <PostMeta platform="instagram" likes={12} comments={3} />,
    );

    expect(figures).toContain("12 likes · 3 comments");
    expect(hasTime).toBe(false);
    expect(html).not.toContain("ago");
  });

  it("keeps the platform label and stale marker outside the counting units", () => {
    const { html, figures } = render(
      <PostMeta
        platform="instagram"
        showPlatformLabel
        likes={5}
        comments={1}
        postedAt={NOW - 7_200_000}
        metricsStale
        staleTestId="stale"
      />,
    );

    expect(html).toContain("Instagram");
    expect(html).toContain('data-testid="stale"');
    // Only the counts sit inside the figures unit.
    expect(figures).toContain("5 likes · 1 comments");
    expect(figures).not.toContain("Instagram");
  });

  it("drops the time unit entirely when the post has no timestamp", () => {
    const { html } = render(<PostMeta platform="tiktok" likes={0} comments={0} />);
    expect(html).not.toContain("data-post-meta-time");
  });
});
