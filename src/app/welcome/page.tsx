import { redirect } from "next/navigation";
import { getHousehold } from "@/lib/household";
import WelcomeForm from "@/components/WelcomeForm";

export const dynamic = "force-dynamic";

export default async function Welcome({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  if (await getHousehold()) {
    // Already set up (or just joined via an email invite). An invite link to another household
    // goes to "Add a property", where they can check and join it.
    redirect(code ? `/properties/new?code=${encodeURIComponent(code)}` : "/");
  }
  return <WelcomeForm initialCode={code ?? ""} />;
}
