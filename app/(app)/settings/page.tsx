import { requirePageUser } from "@/lib/supabase/auth";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";

export const metadata = { title: "Settings · ULM" };

/** A plain page for now: the settings sections (AI keys, review options, notifications) arrive in a later card. */
export default async function SettingsPage() {
  const user = await requirePageUser();
  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title="Settings" description="Your account and how ULM works for you." />
      <section aria-labelledby="account-heading" className="flex flex-col gap-1 rounded-2xl border border-border/40 bg-card p-4">
        <h2 id="account-heading" className="text-sm font-medium">
          Account
        </h2>
        <p className="text-sm text-muted-foreground">{user.email ?? "Signed in"}</p>
      </section>
      <p className="text-sm text-muted-foreground">More settings are coming.</p>
    </PageContainer>
  );
}
