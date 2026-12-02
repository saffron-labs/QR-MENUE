import { SignupForm } from "@/components/platform/SignupForm";

export const metadata = { title: "Start your restaurant · Saffron Labs" };

export default function SignupPage() {
  return (
    <main className="mx-auto min-h-dvh max-w-md px-5 py-10">
      <SignupForm />
    </main>
  );
}
