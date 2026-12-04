import { AuthScreen } from "@/components/auth/AuthScreen";

export const metadata = { title: "Sign in – FileShare" };

export default function LoginPage() {
  return <AuthScreen initialMode="signin" />;
}
