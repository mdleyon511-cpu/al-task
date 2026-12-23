import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { VerifySignupCodeForm } from "@/components/auth/AuthForms";
import { linkClass } from "@/components/auth/ui";

export const metadata = { title: "Confirm your email — AL Task" };

export default function ConfirmSignupPage() {
  return <AuthCard title="Confirm your email" subtitle="Enter the six-digit code from your AL Task confirmation email." footer={<Link className={linkClass} href="/login">Back to sign in</Link>}>
    <VerifySignupCodeForm />
  </AuthCard>;
}
