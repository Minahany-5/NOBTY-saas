import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/session";
import { getAuthContext } from "@/lib/tenant";

export default async function OnboardingLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/onboarding");
  if (user.role === "super_admin") redirect("/admin");

  const ctx = await getAuthContext();
  if (ctx) redirect("/dashboard");

  return <>{children}</>;
}
