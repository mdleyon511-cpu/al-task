import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "AL Task — Social Media Exchange",
    template: "%s | AL Task",
  },
  description: "AL Task is a human-reviewed social media task marketplace for workers and advertisers.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const reducedMotion = cookieStore.get("al-task-reduced-motion")?.value === "1";
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      data-reduced-motion={reducedMotion ? "true" : undefined}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
