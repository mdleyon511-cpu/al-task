import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { ForgotPasswordForm } from "@/components/auth/AuthForms";
import { linkClass } from "@/components/auth/ui";

export const metadata = { title: "Forgot password — AL Task" };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title="Reset your password"
      subtitle="Enter your email and we will send a reset link if an account exists."
      footer={<Link className={linkClass} href="/login">Back to sign in</Link>}
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
