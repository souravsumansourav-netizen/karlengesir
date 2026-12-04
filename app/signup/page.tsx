import { AuthScreen } from "@/components/auth/AuthScreen";

export const metadata = { title: "Create account – FileShare" };

export default function SignupPage() {
  return <AuthScreen initialMode="signup" />;
}
