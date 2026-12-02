import { requirePageUser } from "@/lib/supabase/auth";
import { SelfMasteryLibrary } from "@/components/self-mastery/self-mastery-library";

export const metadata = { title: "Library · ULM" };

export default async function LibraryPage() {
  await requirePageUser();
  return <SelfMasteryLibrary />;
}
