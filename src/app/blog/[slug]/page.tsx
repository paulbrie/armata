import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BlogPostView } from "@/components/blog/blog-view";
import { POSTS, postBySlug } from "@/lib/blog/posts";

// Access: anyone (routes-control.ts). Every post is made at build time (generateStaticParams); another slug is a 404,
// so the slug is read before anything streams: a blocking route (a navigation waits for the post, prerendered anyway).
export const instant = false;

export function generateStaticParams() {
  return POSTS.map((post) => ({ slug: post.slug }));
}

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const post = postBySlug((await params).slug);
  return post ? { title: post.title, description: post.summary } : {};
}

export default async function BlogPostPage({ params }: PageProps<"/blog/[slug]">) {
  const post = postBySlug((await params).slug);
  if (!post) notFound();
  return <BlogPostView post={post} others={POSTS.filter((other) => other.slug !== post.slug)} />;
}
