import type { Metadata } from "next";
import { config } from "@studio/core/config";
import { redirect } from "next/navigation";
import { AuthCard, AuthTitle } from "../../../components/auth/auth-card";
import { SignInForm } from "../../../components/auth/sign-in-form";
import { safeReturnPath } from "../../../lib/return-path";
import { currentSession } from "../../../lib/session";
import { signInText } from "../../../lib/sign-in-text";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/** `?next=` is a page of this Studio to go back to, for example the one that asks whether to allow a tool. */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: unknown }> }) {
  const next = safeReturnPath((await searchParams).next);
  if (await currentSession()) redirect(next);
  return (
    <AuthCard>
      <AuthTitle>{signInText.title}</AuthTitle>
      <SignInForm returnTo={next} studioAddress={config().APP_URL} />
    </AuthCard>
  );
}
