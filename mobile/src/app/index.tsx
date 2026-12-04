import { Redirect } from "expo-router";

import { Loading, Screen } from "@/components/ui";
import { useAuth } from "@/lib/auth";

// Signed in: the library (like the web's home). Signed out: the sign-in screen.
export default function Index() {
  const { session, loading } = useAuth();
  if (loading)
    return (
      <Screen>
        <Loading />
      </Screen>
    );
  return <Redirect href={session ? "/library" : "/login"} />;
}
