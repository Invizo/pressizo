import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "../../../components/auth/auth-card";
import { ForgotPasswordForm } from "../../../components/auth/forgot-password-form";
import { currentSession } from "../../../lib/session";

export const metadata: Metadata = { title: "Set a new password", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Someone who is signed in changes their password in Settings. */
export default async function ForgotPasswordPage() {
  if (await currentSession()) redirect("/settings");
  return (
    <AuthCard>
      <ForgotPasswordForm />
    </AuthCard>
  );
}
