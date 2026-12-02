import { requirePageUser } from "@/lib/supabase/auth";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { ApiKeySettings } from "@/components/settings/api-key-settings";
import { ReviewSettings } from "@/components/settings/review-settings";
import { DeleteAccount } from "@/components/settings/delete-account";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { getApiKeyStatuses } from "@/app/(app)/settings/api-key-actions";
import { getReviewSettings } from "@/app/(app)/settings/review-settings-actions";
import { getNotificationState } from "@/app/(app)/settings/notification-actions";
import { PROVIDERS, PROVIDER_IDS } from "@/lib/ai/providers";
import { isKeyStorageConfigured } from "@/lib/ai/encryption";

export const metadata = { title: "Settings · ULM" };

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4">
      <h2 id={id} className="text-sm font-medium">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Account, review options, notifications and AI keys. Every section reads only the signed-in person's own data. */
export default async function SettingsPage() {
  const user = await requirePageUser();
  const [keyStatuses, reviewSettings, notificationState] = await Promise.all([getApiKeyStatuses(), getReviewSettings(), getNotificationState()]);
  const providers = PROVIDER_IDS.map((id) => ({ id, label: PROVIDERS[id].label, consoleUrl: PROVIDERS[id].consoleUrl, unlocks: PROVIDERS[id].unlocks }));

  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title="Settings" description="Your account and how ULM works for you." />
      <Section id="account-heading" title="Account">
        <p className="text-sm text-muted-foreground">{user.email ?? "Signed in"}</p>
      </Section>
      <Section id="review-heading" title="Review">
        <ReviewSettings initial={reviewSettings} />
      </Section>
      <Section id="notifications-heading" title="Notifications">
        <NotificationSettings initial={notificationState} />
      </Section>
      <Section id="keys-heading" title="AI keys">
        <ApiKeySettings providers={providers} initialStatuses={keyStatuses} storageConfigured={isKeyStorageConfigured()} />
      </Section>
      <Section id="delete-heading" title="Delete account">
        <DeleteAccount />
      </Section>
    </PageContainer>
  );
}
