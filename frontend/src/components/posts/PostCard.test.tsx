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

    // Exactly one wrapper may be phone-only and one desktop-only. Matching on
    // the class tokens rather than the whole attribute keeps this stable if the
    // classes are reordered, while still failing if a copy is missing, shown
    // twice, or given the wrong breakpoint.
    const phoneWrappers = view.match(/<div class="[^"]*\bsm:hidden\b[^"]*">/g) ?? [];
    const deskWrappers = view.match(/<div class="[^"]*\bhidden sm:block\b[^"]*">/g) ?? [];
    expect(phoneWrappers).toHaveLength(1);
    expect(deskWrappers).toHaveLength(1);

    // The phone copy must come first, paired with the picture, so a reader on a
    // phone meets the numbers before the caption.
    expect(view.indexOf("sm:hidden")).toBeLessThan(view.indexOf("hidden sm:block"));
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
    // 4:5 is the shape; the width only decides the scale. Stretching would come
    // from the row stretch classes, which must never come back.
    expect(view).toContain("aspect-[4/5]");
    expect(view).not.toContain("self-stretch");
    expect(view).not.toContain("items-stretch");
  });

  it("does not duplicate the tiles when there is no picture to pair them with", () => {
    const view = renderCard(null);
    expect(view.match(/Views/g)).toHaveLength(1);
    expect(view.match(/data-testid="post-insights"/g)).toHaveLength(1);
    // No thumbnail wrapper at all, so the tiles stay in the text column at
    // every width instead of being paired with an image that is not there.
    expect(view.match(/<div class="[^"]*items-start gap-3[^"]*">/g) ?? []).toHaveLength(0);
  });

  it("renders no empty column beside the thumbnail when the post has no metrics", () => {
    const view = renderToStaticMarkup(
      <ul>
        <PostCard
          post={{ platform: "instagram" }}
          thumb="/media/post.jpg"
          caption="Just a picture, no numbers yet"
        />
      </ul>,
    );
    expect(view).not.toContain("post-insights");
    // The phone-only wrapper is what would otherwise leave a gap next to the
    // thumbnail, so it must not be rendered at all. Match the class token, not
    // the bare substring: `max-sm:hidden` is a different rule and must not trip
    // this.
    expect(view).not.toMatch(/<div class="[^"]*\bsm:hidden\b[^"]*">/);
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
    expect(view).toMatch(/<div class="[^"]*\bjustify-end\b[^"]*">/);
    expect(view.indexOf("justify-end")).toBeLessThan(view.indexOf(">Unlink<"));
  });

  it("sizes the phone thumbnail to the tile count it has to sit level with", () => {
    const two = renderToStaticMarkup(
      <ul>
        <PostCard
          post={{ platform: "tiktok", views: 210_000, shares: 890 }}
          thumb="/media/post.jpg"
          caption="TikTok post"
        />
      </ul>,
    );
    const three = renderToStaticMarkup(
      <ul>
        <PostCard
          post={{ platform: "instagram", views: 12_400, shares: 12, reach: 4100 }}
          thumb="/media/post.jpg"
          caption="Instagram post"
        />
      </ul>,
    );
    const one = renderToStaticMarkup(
      <ul>
        <PostCard
          post={{ platform: "instagram", views: 7200 }}
          thumb="/media/post.jpg"
          caption="Views only"
        />
      </ul>,
    );

    // Three tiles stack to ~145px, which at 4:5 needs 116px; two tiles to ~93px,
    // needing 74px. Getting these wrong leaves the picture taller or shorter than
    // the numbers beside it, which is the whole point of the sizing.
    expect(three).toContain("max-sm:w-[7.25rem]");
    expect(two).toContain("max-sm:w-[4.625rem]");
    // A single tile is shorter than any sensible picture, so it keeps the default.
    expect(one).not.toContain("max-sm:w-[");
    // All of them keep 4:5 and the desktop box.
    for (const view of [one, two, three]) {
      expect(view).toContain("aspect-[4/5]");
      expect(view).toContain("sm:h-[120px]");
      expect(view).toContain("sm:w-24");
    }
  });
});
