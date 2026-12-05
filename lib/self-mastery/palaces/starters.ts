/**
 * The two starter routes from Unlimited Memory (chapters 6 and 7): places everyone already knows, so a first palace needs no route of one's own.
 * The person adds a copy and can rename, reorder or remove places like any route.
 */
export type StarterKind = "body" | "car";

export const STARTERS: Record<StarterKind, { name: string; blurb: string; places: readonly string[] }> = {
  body: {
    name: "Body List",
    blurb: "From your feet to the top of your head.",
    places: ["Feet", "Knees", "Thighs", "Belt", "Stomach", "Left hand", "Right hand", "Mouth", "Nose", "Top of your head"],
  },
  car: {
    name: "Car List",
    blurb: "Around and through your own car, front to back.",
    places: ["Front grille", "Hood", "Windshield", "Windshield wipers", "Dashboard", "Driver's seat", "Passenger seat", "Back seat", "Roof", "Trunk", "Exhaust pipe", "Tires"],
  },
};

export const STARTER_KINDS = Object.keys(STARTERS) as StarterKind[];

/** The book's advice for a good route of one's own (chapter 9). */
export const ROUTE_TIPS = [
  "Use a place you know well: your home, your office, a walk you take often.",
  "Go in one fixed order, the way you would walk it.",
  "Keep places close together, but clearly apart.",
  "Make places different from each other, so no two get mixed up.",
] as const;
