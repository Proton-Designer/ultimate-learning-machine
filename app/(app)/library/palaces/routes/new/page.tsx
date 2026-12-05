import { requirePageUser } from "@/lib/supabase/auth";
import { RoutePage } from "@/components/palaces/route-page";

export const metadata = { title: "New route · ULM" };

export default async function NewRoutePage() {
  await requirePageUser();
  return <RoutePage />;
}
