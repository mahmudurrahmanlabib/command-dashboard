"use client";
import { ThemeProvider as NextThemes } from "next-themes";

/** Dark is the design's default; light and system are in the account menu. */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemes attribute="class" defaultTheme="dark" enableSystem disableTransitionOnChange>
      {children}
    </NextThemes>
  );
}
