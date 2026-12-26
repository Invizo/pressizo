import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "../../../components/auth/auth-card";
import { RegisterForm } from "../../../components/auth/register-form";
import { currentSession } from "../../../lib/session";

export const metadata: Metadata = { title: "Create your account", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  if (await currentSession()) redirect("/");
  return (
    <AuthCard>
      <RegisterForm />
    </AuthCard>
  );
}
