import { useState } from "react";

import { Button, Card, Screen, T } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

export default function Settings() {
  const { session } = useAuth();
  const [busy, setBusy] = useState(false);
  return (
    <Screen>
      <T tone="title">Settings</T>
      <T tone="muted">Your account and how ULM works for you.</T>
      <Card>
        <T tone="heading">Account</T>
        <T tone="muted">{session?.user.email}</T>
        <Button
          title="Sign out"
          variant="outline"
          busy={busy}
          onPress={async () => {
            setBusy(true);
            await supabase.auth.signOut({ scope: "local" });
            setBusy(false);
          }}
        />
      </Card>
    </Screen>
  );
}
