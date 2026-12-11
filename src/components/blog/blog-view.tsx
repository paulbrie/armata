import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { BLOG_IMAGES } from "@/components/blog/images";
import { postDate, type BlogBlock, type BlogPost } from "@/lib/blog/posts";

/**
 * #919, the blog: its list of posts, and a post. Static (the posts are data, `lib/blog/posts.ts`); one layout for every
 * screen, a column of reading width.
 */

const DISPLAY = "font-[family-name:var(--font-display)] uppercase";
const LINK = "text-primary underline-offset-4 hover:underline focus-visible:underline";

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-xs tracking-[0.22em] text-primary uppercase">{children}</p>;
}

export function BlogIndex({ posts }: { posts: readonly BlogPost[] }) {
  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2">
        <Eyebrow>Progress notes</Eyebrow>
        <h1 className={`${DISPLAY} text-4xl tracking-[0.04em] sm:text-5xl`}>Blog</h1>
        <p className="text-muted-foreground">How small can a commander be? Short notes on what we built, what it did, and what the battles taught it.</p>
      </header>
      <ol className="flex flex-col gap-6" data-testid="blog-posts">
        {posts.map((post) => (
          <li key={post.slug}>
            <article className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[12rem_minmax(0,1fr)] sm:p-5">
              <Link href={`/blog/${post.slug}`} tabIndex={-1} aria-hidden className="block overflow-hidden rounded-lg border">
                <Image src={BLOG_IMAGES[post.cover]} alt="" sizes="(min-width: 640px) 12rem, 100vw" className="h-40 w-full object-cover object-top sm:h-full" />
              </Link>
              <div className="flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">
                  <time dateTime={post.date}>{postDate(post.date)}</time>
                </p>
                <h2 className="text-xl leading-snug font-semibold">
                  <Link href={`/blog/${post.slug}`} className="underline-offset-4 hover:underline focus-visible:underline">
                    {post.title}
                  </Link>
                </h2>
                <p className="text-sm text-muted-foreground">{post.summary}</p>
                <Link href={`/blog/${post.slug}`} className={`${LINK} text-sm`}>
                  Read it<span className="sr-only">: {post.title}</span>
                </Link>
              </div>
            </article>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Block({ block }: { block: BlogBlock }) {
  switch (block.kind) {
    case "h2":
      return <h2 className="mt-4 text-2xl leading-snug font-semibold tracking-tight">{block.text}</h2>;
    case "list":
      return (
        <ul className="flex list-disc flex-col gap-2 pl-5 marker:text-primary">
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "figure":
      return (
        <figure className="my-2 flex flex-col gap-2">
          <a href={BLOG_IMAGES[block.image].src} className="block overflow-hidden rounded-xl border" title="Open the full image">
            <Image src={BLOG_IMAGES[block.image]} alt={block.alt} sizes="(min-width: 768px) 46rem, 100vw" className="h-auto w-full" />
          </a>
          <figcaption className="text-sm text-muted-foreground">{block.caption}</figcaption>
        </figure>
      );
    default:
      return <p>{block.text}</p>;
  }
}

export function BlogPostView({ post, others }: { post: BlogPost; others: readonly BlogPost[] }) {
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10 sm:px-6">
      <Link href="/blog" className={`${LINK} inline-flex items-center gap-1.5 self-start text-sm`}>
        <ArrowLeft aria-hidden className="size-4" />
        All posts
      </Link>
      <header className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          <time dateTime={post.date}>{postDate(post.date)}</time>
        </p>
        <h1 className={`${DISPLAY} text-4xl leading-[1.05] tracking-[0.03em] sm:text-5xl`}>{post.title}</h1>
        <p className="text-lg text-muted-foreground">{post.summary}</p>
      </header>
      <div className="flex flex-col gap-4 leading-relaxed" data-testid="blog-post-body">
        {post.body.map((block, index) => (
          <Block key={index} block={block} />
        ))}
      </div>
      {others.length > 0 && (
        <nav aria-label="More posts" className="mt-6 flex flex-col gap-2 border-t pt-6">
          <p className="text-xs tracking-[0.22em] text-primary uppercase">More posts</p>
          <ul className="flex flex-col gap-1">
            {others.map((other) => (
              <li key={other.slug}>
                <Link href={`/blog/${other.slug}`} className={LINK}>
                  {other.title}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </article>
  );
}
