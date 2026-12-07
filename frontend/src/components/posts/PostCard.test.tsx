import { renderToStaticMarkup } from "react-dom/server";
import PostCard from "./PostCard";
import { PostMeta } from "./PostMeta";

/**
 * Below `sm` the insight tiles move beside the thumbnail and the caption plus
 * the like/time line stay full width under the pair. Desktop keeps the original
 * single column: thumbnail, caption, metrics, tiles.
 *
 * jsdom-free static markup, so only the classes that decide placement are
 * asserted; the visual check lives in the captures, not here.
 */
const post = { platform: "instagram", reach: 3300, views: 7200, shares: 6 };

function renderCard(thumb: string | null = "/media/post.jpg") {
  return renderToStaticMarkup(
    <ul>
      <PostCard
        post={post}
        thumb={thumb}
        hideEmptyThumb={thumb == null}
        caption="Game day essentials unlocked — hoodies from @northwindapparel"
        meta={
          <PostMeta
            platform="instagram"
            likes={640}
            comments={41}
            postedAt={Date.now() - 7 * 24 * 60 * 60 * 1000}
          />
        }
      />
    </ul>,
  );
}

describe("PostCard mobile insights placement", () => {
  it("puts one copy of the tiles beside the thumbnail and one in the text column", () => {
    const view = renderCard();
    // Two copies exist so each breakpoint shows exactly one.
    expect(view.match(/Views/g)).toHaveLength(2);
    expect(view.match(/Reach/g)).toHaveLength(2);

    // The one paired with the picture is phone-only; the column copy is desktop-only.
    const besideThumb = /sm:hidden[^>]*>.*?Views/.test(view);
    expect(besideThumb).toBe(true);
    const inColumn = /hidden sm:block[^>]*>.*?Views/.test(view);
    expect(inColumn).toBe(true);
  });

  it("keeps the caption and the like/time line in one full-width column", () => {
    const view = renderCard();
    const captionAt = view.indexOf("Game day essentials");
    const likesAt = view.indexOf("640 likes");
    const timeAt = view.indexOf("1w ago");
    expect(captionAt).toBeGreaterThan(-1);
    expect(likesAt).toBeGreaterThan(captionAt);
    expect(timeAt).toBeGreaterThan(likesAt);
  });

  it("keeps the thumbnail 4:5 and scales it, rather than stretching it", () => {
    const view = renderCard();
    expect(view).toContain("aspect-[4/5]");
    expect(view).toContain("w-20");
    // Desktop restores the fixed 120px box.
    expect(view).toContain("sm:h-[120px]");
    expect(view).toContain("sm:aspect-auto");
    expect(view).not.toContain("self-stretch");
    expect(view).not.toContain("items-stretch");
  });

  it("does not duplicate the tiles when there is no picture to pair them with", () => {
    const view = renderCard(null);
    expect(view.match(/Views/g)).toHaveLength(1);
    expect(view.match(/data-testid="post-insights"/g)).toHaveLength(1);
    // No thumbnail wrapper, so the tiles stay in the text column at every width.
    expect(view).not.toContain("items-start gap-3");
  });

  it("keeps the row action hard right on phones and in the row on desktop", () => {
    const view = renderToStaticMarkup(
      <ul>
        <PostCard
          post={post}
          thumb="/media/post.jpg"
          caption="Game day essentials unlocked"
          aside={<button type="button">Unlink</button>}
        />
      </ul>,
    );
    // The action is wrapped in a right-justified box: on phones the card is a
    // column, so without this the button would sit left under the caption.
    expect(view).toContain("flex shrink-0 justify-end");
    expect(view.indexOf("justify-end")).toBeLessThan(view.indexOf(">Unlink<"));
  });
});
