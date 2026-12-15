import { requirePageUser } from "@/lib/supabase/auth";
import { OfflineSettings } from "@/components/offline/offline-settings";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { SignOutForm } from "@/components/shell/sign-out-form";
import { AiSettings } from "@/components/settings/ai-settings";
import { ReminderTime } from "@/components/settings/reminder-time";
import { loadAiReminder, type AiReminderState } from "@/lib/settings/ai-reminder";
import { ApiKeySettings } from "@/components/settings/api-key-settings";
import { ReviewSettings } from "@/components/settings/review-settings";
import { AboutYouSettings } from "@/components/settings/about-you";
import { getAboutYou } from "@/app/(app)/settings/about-actions";
import { DeleteAccount } from "@/components/settings/delete-account";
import { NotificationSettings } from "@/components/settings/notification-settings";
import { ConnectedApps, type ConnectionsInitial } from "@/components/settings/connected-apps";
import { getMyConnections } from "@/app/(app)/settings/connection-actions";
import { connectorEnabled } from "@/lib/mcp/enabled";
import { createdText, lastUsedText } from "@/lib/mcp/connection-display";
import { getProfile } from "@/lib/supabase/auth";
import { getApiKeyStatuses } from "@/app/(app)/settings/api-key-actions";
import { getReviewSettings } from "@/app/(app)/settings/review-settings-actions";
import { getNotificationState } from "@/app/(app)/settings/notification-actions";
import { PROVIDERS, PROVIDER_IDS } from "@/lib/ai/providers";
import { isKeyStorageConfigured } from "@/lib/ai/encryption";
import { OpenedTable } from "@/components/usage/opened-table";
import { createClient } from "@/lib/supabase/server";
import { loadOpened, type Opened } from "@/lib/usage/store";

export const metadata = { title: "Settings · ULM" };

function Section({ id, title, children, anchor }: { id: string; title: string; children: React.ReactNode; anchor?: string }) {
  return (
    <section id={anchor} aria-labelledby={id} className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4">
      <h2 id={id} className="text-sm font-medium">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Account, review options, "About you", notifications, AI keys and connected AI apps. Every section reads only the signed-in person's own data. */
async function loadOpenedHere(userId: string): Promise<Opened> {
  try {
    const profile = await getProfile();
    return await loadOpened(await createClient(), userId, (profile as { timezone?: string } | null)?.timezone || "UTC", new Date());
  } catch {
    return { status: "failed" };
  }
}

/** The AI cap, provider/model and reminder time; a failed read hides those two sections' forms rather than showing wrong values. */
async function loadAiReminderHere(userId: string): Promise<AiReminderState | null> {
  try {
    return await loadAiReminder(await createClient(), userId);
  } catch {
    return null;
  }
}

/** The connections with their dates said on the server, in the person's own time zone. */
async function loadConnections(): Promise<ConnectionsInitial> {
  const [state, profile] = await Promise.all([Promise.resolve().then(() => getMyConnections()).catch(() => ({ ok: false as const })), Promise.resolve().then(() => getProfile()).catch(() => null)]);
  if (!state?.ok) return { ok: false };
  const timeZone = (profile as { timezone?: string } | null)?.timezone || "UTC";
  const now = new Date();
  return {
    ok: true,
    connections: state.connections.map((c) => ({
      id: c.id,
      appName: c.appName,
      host: c.host,
      permissions: c.permissions,
      createdText: createdText(c.createdAt, timeZone),
      lastUsedText: lastUsedText(c.lastUsedAt, now, timeZone),
      dormant: c.dormant,
    })),
  };
}

export default async function SettingsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {}) {
  const user = await requirePageUser();
  const params = (await searchParams) ?? {};
  const [keyStatuses, reviewSettings, notificationState, connections, about] = await Promise.all([getApiKeyStatuses(), getReviewSettings(), getNotificationState(), loadConnections(), getAboutYou()]);
  const opened = await loadOpenedHere(user.id);
  const aiReminder = await loadAiReminderHere(user.id);
  const providers = PROVIDER_IDS.map((id) => ({ id, label: PROVIDERS[id].label, consoleUrl: PROVIDERS[id].consoleUrl, unlocks: PROVIDERS[id].unlocks }));

  return (
    <PageContainer className="max-w-2xl">
      <PageHeader title="Settings" description="Your account and how ULM works for you." />
      <Section id="account-heading" title="Account">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{user.email ?? "Signed in"}</p>
          <SignOutForm email={null} userId={user.id} />
        </div>
      </Section>
      <Section id="review-heading" title="Review">
        <ReviewSettings initial={reviewSettings} />
      </Section>
      {about.available === false ? null : (
        <Section id="about-you-heading" anchor="about-you" title="About you">
          {about.available === true ? <AboutYouSettings initial={about.about} /> : <p className="text-sm text-muted-foreground">Couldn&apos;t load this just now. Reload to try again.</p>}
        </Section>
      )}
      <Section id="notifications-heading" title="Notifications">
        <NotificationSettings initial={notificationState} />
        {aiReminder ? <ReminderTime initial={aiReminder.reminderTime} /> : null}
      </Section>
      <Section id="offline-heading" title="Use without internet">
        <OfflineSettings userId={user.id} />
      </Section>
      <Section id="ai-heading" anchor="ai" title="AI: cap, provider and model">
        {aiReminder ? <AiSettings initial={aiReminder} /> : <p className="text-sm text-muted-foreground">Couldn&apos;t load your AI settings. Reload to try again.</p>}
      </Section>
      <Section id="keys-heading" title="AI keys">
        <ApiKeySettings providers={providers} initialStatuses={keyStatuses} storageConfigured={isKeyStorageConfigured()} />
      </Section>
      <Section id="connections-heading" anchor="connected-apps" title="Connected AI apps">
        <ConnectedApps initial={connections} connectorOn={connectorEnabled()} passwordNotice={params.connections === "failed"} sessionsNotice={params.sessions === "failed"} />
      </Section>
      <Section id="opened-heading" title="What you opened in the last 14 days">
        <OpenedTable opened={opened} />
      </Section>
      <Section id="delete-heading" title="Delete account">
        <DeleteAccount userId={user.id} />
      </Section>
    </PageContainer>
  );
}
