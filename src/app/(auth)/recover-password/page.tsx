import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { VerifyRecoveryCodeForm } from "@/components/auth/AuthForms";
import { linkClass } from "@/components/auth/ui";

export const metadata = { title: "Verify recovery code — AL Task" };

export default function RecoverPasswordPage() {
  return <AuthCard title="Verify recovery code" subtitle="Enter the six-digit code from your password recovery email to continue." footer={<Link className={linkClass} href="/forgot-password">Request another recovery email</Link>}>
    <VerifyRecoveryCodeForm />
  </AuthCard>;
}
