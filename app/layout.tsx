import type { Metadata } from "next";
import { ThemeProvider } from "@/shared/context/ThemeContext";
import { MusicPlayerProvider } from "@/shared/context/MusicContext";
import "./globals.css";

export const metadata: Metadata = {
  title: "Meridian",
  description:
    "Desktop-first personal archive and living visual identity platform.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#0c0d10] font-sans text-neutral-100 antialiased selection:bg-[var(--accent)]/30">
        <ThemeProvider>
          <MusicPlayerProvider>{children}</MusicPlayerProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
