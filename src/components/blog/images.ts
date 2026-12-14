import type { StaticImageData } from "next/image";
import labTraining from "@/components/blog/images/lab-training.webp";
import tinyNetT810 from "@/components/blog/images/tiny-net-t810.webp";
import unitNetwork from "@/components/blog/images/unit-network.webp";
import unitRewards from "@/components/blog/images/unit-rewards.webp";
import trainingSettings from "@/components/blog/images/training-settings.webp";
import doctrineSearch from "@/components/blog/images/doctrine-search.webp";
import gEvaluation from "@/components/blog/images/g-evaluation.webp";
import g2HeldOut from "@/components/blog/images/g2-held-out.webp";
import copyChoices from "@/components/blog/images/copy-choices.webp";
import type { BlogImage } from "@/lib/blog/posts";

/**
 * #919: the blog's screenshots, taken from the app itself (the Lab and Training, 2026-12-11; #945 the training status
 * page's charts, 2026-12-13), as WebP. Imported, so
 * Next knows their sizes and serves them resized.
 */
export const BLOG_IMAGES: Record<BlogImage, StaticImageData> = {
  "lab-training": labTraining,
  "tiny-net-t810": tinyNetT810,
  "unit-network": unitNetwork,
  "unit-rewards": unitRewards,
  "training-settings": trainingSettings,
  "doctrine-search": doctrineSearch,
  "g-evaluation": gEvaluation,
  "g2-held-out": g2HeldOut,
  "copy-choices": copyChoices,
};
