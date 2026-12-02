import { requirePageUser } from "@/lib/supabase/auth";

export default async function HomePage() {
  await requirePageUser();
  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <h1 className="text-2xl font-semibold">Your library</h1>
      <p className="mt-2 opacity-70">Your books and lessons will appear here.</p>
    </main>
  );
}
