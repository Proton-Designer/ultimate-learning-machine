import { SpeedTest } from "@/components/reader/speed-test";
import { ReaderChrome } from "@/components/reader/reader-chrome";
import { requirePageUser } from "@/lib/supabase/auth";

export const metadata = { title: "Reading speed · ULM" };

// A fixed segment: it wins over /read/[bookId].
export default async function SpeedTestPage() {
  await requirePageUser();
  return (
    <ReaderChrome>
      <SpeedTest />
    </ReaderChrome>
  );
}
