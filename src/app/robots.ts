import type { MetadataRoute } from "next";
import { buildRobotsManifest, getCanonicalSiteOrigin } from "@/lib/seo/core";

export default function robots(): MetadataRoute.Robots {
  return buildRobotsManifest(getCanonicalSiteOrigin());
}
