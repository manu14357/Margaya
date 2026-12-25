import type { ReactNode } from "react";
import { MargayaBranding } from "@/components/public-project/margaya-branding";

/** The frame of the public request form and status pages. */
export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh w-full flex-col overflow-y-auto bg-background">
      <main className="flex flex-1 justify-center px-4 py-10">
        <div className="w-full max-w-xl">{children}</div>
      </main>
      <footer className="flex justify-center px-4 py-4 text-muted-foreground text-xs">
        <MargayaBranding />
      </footer>
    </div>
  );
}
