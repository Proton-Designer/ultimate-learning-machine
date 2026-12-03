export interface GroupMember {
  userId: string;
  name: string;
  showPoints: boolean;
  points: number | null;
  week: number | null;
}
export interface GroupBook {
  userId: string;
  bookId: string;
  title: string;
  ideas: { title: string; claim: string }[];
  sharedAt: string;
}
export interface Group {
  id: string;
  name: string;
  isOwner: boolean;
  members: GroupMember[];
  books: GroupBook[];
}
/** Members who show their points, most points this week first; then in all; then by name. The others are not ranked. */
export function leaderboard(members: readonly GroupMember[]): GroupMember[] {
  return members
    .filter((m) => m.showPoints && m.points !== null)
    .sort((a, b) => (b.week ?? 0) - (a.week ?? 0) || (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name));
}
