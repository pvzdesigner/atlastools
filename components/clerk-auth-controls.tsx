"use client";

import { LogIn } from "lucide-react";
import { SignInButton, UserButton } from "@clerk/nextjs";

export function ClerkGoogleSignIn({ enabled = true, compact = false }: { enabled?: boolean; compact?: boolean }) {
  if (!enabled) {
    return <button className={compact ? "v73-google-login compact" : "v73-google-login"} type="button" disabled><LogIn size={15}/> Login indisponível</button>;
  }
  return (
    <SignInButton mode="redirect" forceRedirectUrl="/">
      <button className={compact ? "v73-google-login compact" : "v73-google-login"} type="button">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M21.6 12.227c0-.709-.064-1.391-.182-2.045H12v3.868h5.382a4.6 4.6 0 0 1-1.996 3.018v2.509h3.232c1.89-1.741 2.982-4.309 2.982-7.35Z"/><path fill="currentColor" d="M12 22c2.7 0 4.964-.895 6.618-2.423l-3.232-2.509c-.895.6-2.041.955-3.386.955-2.605 0-4.809-1.759-5.6-4.123H3.059v2.591A9.998 9.998 0 0 0 12 22Z"/><path fill="currentColor" d="M6.4 13.9A6.01 6.01 0 0 1 6.086 12c0-.659.114-1.3.314-1.9V7.509H3.059A9.998 9.998 0 0 0 2 12c0 1.609.386 3.132 1.059 4.491L6.4 13.9Z"/><path fill="currentColor" d="M12 5.977c1.468 0 2.786.505 3.823 1.496l2.868-2.868C16.959 2.991 14.695 2 12 2a9.998 9.998 0 0 0-8.941 5.509L6.4 10.1C7.191 7.736 9.395 5.977 12 5.977Z"/></svg>
        Entrar com Google
      </button>
    </SignInButton>
  );
}

export function ClerkAccountButton({ enabled = true }: { enabled?: boolean }) {
  if (!enabled) return null;
  return (
    <div className="v73-clerk-user" title="Conta Google">
      <UserButton />
    </div>
  );
}
