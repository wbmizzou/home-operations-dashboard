import { requireHousehold } from "@/lib/household";
import WelcomeForm from "@/components/WelcomeForm";

export const dynamic = "force-dynamic";

/** Add another property: start a new one, or join someone else's with an invite code. */
export default async function NewProperty({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const hh = await requireHousehold();
  const { code } = await searchParams;
  return <WelcomeForm initialCode={code ?? ""} adding={{ myName: hh.me ?? "" }} />;
}
