import { Redirect } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform } from "react-native";

import { Button, Card, Field, Screen, T } from "@/components/ui";
import { useAuth } from "@/lib/auth";
import { configMissing } from "@/lib/config";
import { supabase } from "@/lib/supabase";

// The web's words (lib/auth messages), so a refused sign-in reads the same on both.
const FAILED = "We couldn't sign you in. Check your email and password and try again.";
const TOO_MANY = "Too many attempts. Wait a few minutes and try again.";
const UNAVAILABLE = "ULM can't be reached right now. Wait a moment and try again.";

export default function Login() {
  const { session } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (session) return <Redirect href="/library" />;

  async function signIn() {
    setError(null);
    if (!email.trim() || !password) return setError(FAILED);
    setBusy(true);
    try {
      const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (e) setError(e.status === 429 ? TOO_MANY : !e.status || e.status >= 500 ? UNAVAILABLE : FAILED);
    } catch {
      setError(UNAVAILABLE);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen edges={["top", "bottom"]}>
        <T tone="title" style={{ marginTop: 48 }}>
          ULM
        </T>
        <T tone="muted">Sign in with the same account you use on the web.</T>
        {configMissing ? <T tone="error">This build has no server address. See mobile/README.md.</T> : null}
        <Card style={{ gap: 16 }}>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" />
          <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={signIn} />
          {error ? (
            <T tone="error" accessibilityLiveRegion="polite">
              {error}
            </T>
          ) : null}
          <Button title="Sign in" onPress={signIn} busy={busy} />
        </Card>
        <T tone="small">New here, or forgot your password? Use the web app for now: ulm-gamma.vercel.app</T>
      </Screen>
    </KeyboardAvoidingView>
  );
}
