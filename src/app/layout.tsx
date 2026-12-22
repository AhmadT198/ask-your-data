import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { ToastProvider } from "@/components/Toast";

// Both fonts are under the SIL Open Font License; the licence texts are next to the files.
const display = localFont({ src: "./fonts/gabarito.woff2", weight: "400 900", variable: "--font-gabarito", display: "swap" });
const body = localFont({ src: "./fonts/figtree.woff2", weight: "300 900", variable: "--font-figtree", display: "swap" });

export const metadata: Metadata = {
  title: "Ask Your Data · demo",
  description: "Ask your business data questions in plain English and get the answer, a chart and the query behind it.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body className="min-h-dvh">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 btn btn-primary">Skip to content</a>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
