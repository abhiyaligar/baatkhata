import type { Metadata } from "next";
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

export const metadata: Metadata = {
  title: "BaatKhata",
  icons: {
    icon: [{ url: "/favicon.ico" }, { url: "/icon.svg", type: "image/svg+xml" }],
    shortcut: "/favicon.ico",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={cn("font-sans", bodySans.variable, displaySans.variable, monoSans.variable)}>
      <body>{children}</body>
    </html>
  );
}
