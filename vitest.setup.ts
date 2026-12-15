import "@testing-library/jest-dom/vitest";

// next/font/google only works inside a Next build (its runtime index.js is empty), so any page that loads a font (the reader's Literata,
// the root layout's Inter) would crash under vitest. Each font the app uses is a stub with a class name and a family; a test may still mock it itself.
import { vi } from "vitest";
vi.mock("next/font/google", () => {
  const font = (family: string) => () => ({ className: "", variable: "", style: { fontFamily: family } });
  return { Inter: font("Inter"), Literata: font("Literata") }; // add a font here when the app starts using one
});
