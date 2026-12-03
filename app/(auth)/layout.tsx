import { OfflineGuard } from "@/components/offline/offline-guard";

/** The sign-in pages. Whoever lands here is signed out, so nothing kept for use without internet stays in this browser. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <OfflineGuard userId={null} />
      {children}
    </>
  );
}
