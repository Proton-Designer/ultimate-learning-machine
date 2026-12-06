import { requirePageUser } from "@/lib/supabase/auth";
import { RecordRoutePage } from "@/components/palaces/record-route-page";

export const metadata = { title: "Record a walk · ULM" };

/** Records a walk through a place the person knows, with a stop marked at each place, and saves it as a video route. */
export default async function RecordPage() {
  const user = await requirePageUser();
  return <RecordRoutePage userId={user.id} />;
}
