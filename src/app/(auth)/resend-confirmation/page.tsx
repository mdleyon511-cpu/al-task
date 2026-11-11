import Link from "next/link";
import { AuthCard } from "@/components/auth/AuthCard";
import { ResendConfirmationForm } from "@/components/auth/AuthForms";
import { linkClass } from "@/components/auth/ui";

export const metadata = { title: "Resend confirmation — AL Task" };

export default function ResendConfirmationPage() {
  return (
    <AuthCard
      title="Confirm your email"
      subtitle="Enter your email and we will send a new confirmation link if it is waiting to be confirmed."
      footer={<Link className={linkClass} href="/login">Back to sign in</Link>}
    >
      <ResendConfirmationForm />
    </AuthCard>
  );
}
