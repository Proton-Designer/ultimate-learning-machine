import { Literata } from "next/font/google";

// Book mode's typeface: Literata was drawn for long reading on screens (it is the Play Books face). Self-hosted by
// next/font, so no request goes to Google at read time; Georgia stands in until it loads, and offline.
export const bookFont = Literata({
  subsets: ["latin", "latin-ext"],
  style: ["normal", "italic"],
  display: "swap",
  fallback: ["Georgia", "serif"],
});
