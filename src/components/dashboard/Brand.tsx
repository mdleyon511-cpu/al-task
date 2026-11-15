import Link from "next/link";

/**
 * OFFICIAL AL TASK LOGO.
 * The finalized logo image must be copied into the project UNCHANGED (no re-export, no resize, no edit):
 *     public/logos/al-task-logo.png
 * (If the original file has another extension, only change the extension below.)
 * It is rendered with a plain <img> on purpose so that no optimizer re-encodes it.
 * The logo is never recreated in SVG/CSS; if the file is missing the browser shows only the alt text.
 */
export const LOGO_SRC = "/logos/al-task-logo.png";
export const LOGO_ALT = "AL Task — SOCIAL MEDIA EXCHANGE";

export function Brand({ href, className = "h-10" }: { href: string; className?: string }) {
  return (
    <Link href={href} className="inline-flex items-center rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600">
      {/* eslint-disable-next-line @next/next/no-img-element -- exact original logo file, must not be re-encoded */}
      <img src={LOGO_SRC} alt={LOGO_ALT} className={`${className} w-auto`} />
    </Link>
  );
}
