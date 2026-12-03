import type { Metadata } from "next";
import { LegalPage } from "@/components/landing/legal-page";
import { freeForever } from "@/lib/legal/free-forever";

export const metadata: Metadata = {
  title: freeForever.metaTitle,
  description: freeForever.metaDescription,
  alternates: { canonical: freeForever.path },
};

export default function FreeForeverPage() {
  return (
    <LegalPage
      document={freeForever}
      related={{ label: "Licensing guide", href: "/docs/platform/licensing" }}
    />
  );
}
