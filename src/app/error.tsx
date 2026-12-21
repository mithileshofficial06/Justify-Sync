"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button, H1, Label } from "@/components/ui";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-5 px-4 py-16">
      <Label>Page unavailable</Label>
      <H1>This page needs live data</H1>
      <p className="max-w-xl text-sm leading-relaxed text-foreground/80">
        JuriSync could not load it just now. The demo database may be offline. The overview and the knowledge base do not
        depend on it.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => retry()}>Try again</Button>
        <Link href="/knowledge-base" className="font-mono text-xs tracking-widest uppercase underline underline-offset-4 hover:text-accent">
          Knowledge base
        </Link>
        <Link href="/" className="font-mono text-xs tracking-widest uppercase underline underline-offset-4 hover:text-accent">
          Overview
        </Link>
      </div>
    </main>
  );
}
