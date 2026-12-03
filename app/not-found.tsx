import { NotFoundCard } from "@/components/shell/not-found-card";

/**
 * Any address that matches no page (P12). Without this file Next shows its own plain white 404, outside the app's dark styling and with
 * no way home. Private not-found pages (app/(app)/not-found.tsx) keep the app header around the same card.
 */
export default function NotFound() {
  return (
    <main>
      <NotFoundCard />
    </main>
  );
}
