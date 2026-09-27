import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";
import { LanguageProvider } from "@/components/language-provider";
import { isClerkConfigured } from "@/lib/clerk";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  metadataBase: new URL("https://atlastools.vercel.app"),
  title: "ATLAS Tools | Ferramentas para FiveM, UV Map e Assets",
  description:
    "Suíte online para criadores de FiveM editarem UV Maps, texturas, veículos, roupas, tatuagens, props e outros assets com preview 3D e exportação.",
  applicationName: "ATLAS Tools",
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
    },
  },
  openGraph: {
    type: "website",
    locale: "pt_BR",
    url: "/",
    siteName: "ATLAS Tools",
    title: "ATLAS Tools | Ferramentas para FiveM, UV Map e Assets",
    description:
      "Edite UV Maps, texturas, veículos, roupas, tatuagens, props e outros assets FiveM direto no navegador.",
    images: [{ url: "/atlas-logo.png", alt: "ATLAS Tools" }],
  },
  icons: {
    icon: "/atlas-logo.png",
    shortcut: "/atlas-logo.png",
    apple: "/atlas-logo.png",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const content = <LanguageProvider>{children}</LanguageProvider>;
  return (
    <html lang="pt-BR">
      <body className={`${geist.variable} ${geistMono.variable}`}>
        {isClerkConfigured() ? (
          <ClerkProvider
            signInUrl="/sign-in"
            signInFallbackRedirectUrl="/"
            signUpFallbackRedirectUrl="/"
          >
            {content}
          </ClerkProvider>
        ) : content}
      </body>
    </html>
  );
}
