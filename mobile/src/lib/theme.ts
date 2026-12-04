// The web app's dark colours (app/globals.css), so both apps look like one product.
export const colors = {
  background: "#0a0a0c",
  foreground: "#f2efec",
  card: "#131316",
  primary: "#f2efec",
  primaryForeground: "#0a0a0c",
  muted: "#1c1c20",
  mutedForeground: "#9a9aa2",
  border: "rgba(255,255,255,0.10)",
  destructive: "#e85050",
} as const;

export const radius = { sm: 8, md: 10, lg: 16 } as const;
export const space = (n: number) => n * 4;
/** Apple and Google both ask for touch targets of at least 44 points. */
export const TOUCH = 44;
