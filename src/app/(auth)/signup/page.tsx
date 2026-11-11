import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { SignUpForm } from "@/components/auth/AuthForms";
import { linkClass } from "@/components/auth/ui";

export const metadata = { title: "Create account — AL Task" };

// No terms/privacy checkbox: no approved legal text exists in the project yet.
export default function SignUpPage() {
  return (
    <AuthCard
      title="Create your account"
      subtitle="One account gives you both Worker and Advertiser access."
      footer={<>Already registered? <Link className={linkClass} href="/login">Sign in</Link></>}
    >
      <SignUpForm />
    </AuthCard>
  );
}
