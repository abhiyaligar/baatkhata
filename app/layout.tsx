import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import { Geist, Plus_Jakarta_Sans } from "next/font/google";
import { cn } from "@/lib/utils";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });
const ownerSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-owner",
  weight: ["500", "600", "700", "800"],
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
    <html lang="en" className={cn("font-sans", geist.variable, ownerSans.variable)}>
      <body>{children}</body>
    </html>
  );
}
