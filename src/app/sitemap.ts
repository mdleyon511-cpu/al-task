import type { MetadataRoute } from "next";
import { buildPublicSitemap, getCanonicalSiteOrigin } from "@/lib/seo/core";

export default function sitemap(): MetadataRoute.Sitemap {
  return buildPublicSitemap(getCanonicalSiteOrigin());
}
