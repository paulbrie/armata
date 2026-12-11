import type { Metadata } from "next";
import { BlogIndex } from "@/components/blog/blog-view";
import { POSTS } from "@/lib/blog/posts";

export const metadata: Metadata = { title: "Blog", description: "Progress notes from the Armata arena: how small can a commander be?" };

// Access: anyone (routes-control.ts). Static: the posts are data (lib/blog/posts.ts).
export default function BlogPage() {
  return <BlogIndex posts={POSTS} />;
}
