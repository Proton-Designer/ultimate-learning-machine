import type { ReactNode } from "react";
import { LogoMark } from "@/components/shell/logo";

export function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="flex w-full max-w-sm flex-col gap-6 rounded-3xl bg-card p-6">
        <div className="flex flex-col gap-1">
          <LogoMark className="mb-3 size-12" />
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        {children}
      </div>
    </main>
  );
}
