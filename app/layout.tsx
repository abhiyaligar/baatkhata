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

const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL || process.env.RENDER_EXTERNAL_URL || "https://baatkhata.onrender.com";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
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
