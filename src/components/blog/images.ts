import type { StaticImageData } from "next/image";
import labTraining from "@/components/blog/images/lab-training.webp";
import tinyNetT810 from "@/components/blog/images/tiny-net-t810.webp";
import unitNetwork from "@/components/blog/images/unit-network.webp";
import unitRewards from "@/components/blog/images/unit-rewards.webp";
import trainingSettings from "@/components/blog/images/training-settings.webp";
import type { BlogImage } from "@/lib/blog/posts";

/**
 * #919: the blog's screenshots, taken from the app itself (the Lab and Training, 2026-12-11), as WebP. Imported, so
 * Next knows their sizes and serves them resized.
 */
export const BLOG_IMAGES: Record<BlogImage, StaticImageData> = {
  "lab-training": labTraining,
  "tiny-net-t810": tinyNetT810,
  "unit-network": unitNetwork,
  "unit-rewards": unitRewards,
  "training-settings": trainingSettings,
};
