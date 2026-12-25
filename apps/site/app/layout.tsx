import type { Metadata, Viewport } from "next";
import { themeScript } from "@/lib/landing-theme";
import { SITE_URL, sitePath, siteUrl } from "@/lib/site-url";
import "./globals.css";

const siteTitle = "Margaya - Plan the work, ship the work.";
const siteDescription =
  "One open-source workspace for projects and manufacturing: tasks, docs and planning next to work orders, stock and the shop floor, with an optional AI assistant on the model you choose. Run it on your own servers.";

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fafaf7" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0d0d" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: siteTitle,
    template: "%s | Margaya",
  },
  description: siteDescription,
  keywords: [
    "margaya",
    "project management",
    "manufacturing",
    "production planning",
    "open source",
    "kanban",
    "task management",
    "self-hosted",
    "team collaboration",
  ],
  applicationName: "Margaya",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "Margaya",
    title: siteTitle,
    description: siteDescription,
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Margaya",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: siteTitle,
    description: siteDescription,
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: sitePath("/favicon.svg"),
    shortcut: sitePath("/favicon.svg"),
    apple: sitePath("/apple-touch-icon.png"),
  },
  category: "productivity",
  creator: "Margaya",
  publisher: "Margaya",
};

const jsonLd = [
  {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "Margaya",
    url: SITE_URL,
    logo: siteUrl("/logo-512.png"),
    sameAs: ["https://github.com/manu14357/Margaya"],
  },
  {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Margaya",
    url: SITE_URL,
    inLanguage: "en",
  },
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Margaya",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, Linux, macOS, Windows",
    description: siteDescription,
    url: SITE_URL,
    image: siteUrl("/og-image.png"),
    license: "https://github.com/manu14357/Margaya/blob/main/LICENSE",
  },
];

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script
          // biome-ignore lint/security/noDangerouslySetInnerHtml: Applies the stored or system theme before hydration, so the page never flashes the wrong one.
          dangerouslySetInnerHTML={{ __html: themeScript }}
        />
        {children}
        <script
          type="application/ld+json"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: JSON-LD structured data must be inlined as a script tag for search engines to parse.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </body>
    </html>
  );
}
