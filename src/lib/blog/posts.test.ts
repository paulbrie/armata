import { describe, expect, it } from "vitest";
import { POST_MAX_WORDS, POSTS, postBySlug, postDate, wordCount } from "@/lib/blog/posts";

describe("the blog's posts (#919)", () => {
  it("each is short (1,000 words at most, captions included) and has screenshots", () => {
    for (const post of POSTS) {
      expect(wordCount(post), post.slug).toBeLessThanOrEqual(POST_MAX_WORDS);
      expect(wordCount(post), post.slug).toBeGreaterThan(300);
      const figures = post.body.filter((block) => block.kind === "figure");
      expect(figures.length, post.slug).toBeGreaterThanOrEqual(2);
      for (const figure of figures) expect(figure.alt.length, `${post.slug} ${figure.image}`).toBeGreaterThan(20);
    }
  });

  it("has a slug each, found by it, newest first, dated", () => {
    expect(new Set(POSTS.map((post) => post.slug)).size).toBe(POSTS.length);
    for (const post of POSTS) {
      expect(post.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(postBySlug(post.slug)).toBe(post);
      expect(post.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    expect([...POSTS].sort((a, b) => b.date.localeCompare(a.date))).toEqual(POSTS);
    expect(postBySlug("nope")).toBeUndefined();
    expect(postDate("2026-12-11")).toBe("11 December 2026");
  });

  it("counts words, not punctuation", () => {
    const post = { ...POSTS[0]!, title: "One — two", summary: "three, four.", body: [{ kind: "list" as const, items: ["five six"] }] };
    expect(wordCount(post)).toBe(6);
  });
});
