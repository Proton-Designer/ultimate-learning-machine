import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: "ULM",
  description: "Learn from the books you read.",
  appleWebApp: { capable: true, title: "ULM", statusBarStyle: "black-translucent" },
};

/** viewport-fit=cover lets full-screen pages (the Feed) reach under the phone's notch; safe-area padding keeps controls clear of it. */
export const viewport: Viewport = { themeColor: "#0a0d0b", viewportFit: "cover" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
