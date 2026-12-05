import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Instrument_Sans, Spline_Sans_Mono, Wix_Madefor_Display } from "next/font/google";
import { cn } from "@/lib/utils";

const bodySans = Instrument_Sans({
  subsets: ["latin"],
  variable: "--font-body",
  weight: ["400", "500", "600", "700"],
});

const displaySans = Wix_Madefor_Display({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["600", "700"],
});

const monoSans = Spline_Sans_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["500"],
});

const LOCAL_SITE_URL = "http://localhost:3000";
const PRODUCTION_SITE_URL = "https://baatkhata.onrender.com";
// Production builds never ship localhost in OG/Twitter URLs; local dev keeps it.
const FALLBACK_SITE_URL = process.env.NODE_ENV === "production" ? PRODUCTION_SITE_URL : LOCAL_SITE_URL;

/** Absolute site origin for OG/Twitter URLs. A malformed env value falls back instead of failing every page. */
function resolveSiteUrl(): URL {
  for (const raw of [process.env.NEXT_PUBLIC_SITE_URL, process.env.RENDER_EXTERNAL_URL]) {
    const value = raw?.trim();
    if (!value) continue;
    try {
      return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    } catch {
      // try the next candidate
    }
  }
  return new URL(FALLBACK_SITE_URL);
}

export const metadata: Metadata = {
  metadataBase: resolveSiteUrl(),
  title: "BaatKhata",
};

export const viewport: Viewport = {
  themeColor: "#005c55",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={cn("font-sans", bodySans.variable, displaySans.variable, monoSans.variable)}>
      <body>{children}</body>
    </html>
  );
}
