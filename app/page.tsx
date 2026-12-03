import Link from "next/link";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-4xl font-semibold tracking-tight">ULM</h1>
      <p className="text-base opacity-70">Learn from the books you read.</p>
      <div className="mt-4 flex gap-4 text-sm">
        <Link href="/login" className="underline underline-offset-4 max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center max-sm:justify-center">
          Sign in
        </Link>
        <Link href="/signup" className="underline underline-offset-4 max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center max-sm:justify-center">
          Create an account
        </Link>
      </div>
    </main>
  );
}
