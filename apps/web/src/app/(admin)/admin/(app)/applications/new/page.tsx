import type { ApplicationFormOptions } from "@roy/types";
import Link from "next/link";
import { Suspense } from "react";
import { apiGet } from "@/lib/api/server";
import { SERVICES } from "@/lib/site/content";
import { ApplyForm } from "@/components/admin/applications/apply-form";
import { PageHeader, Skeleton } from "@/components/ui/feedback";

export const metadata = { title: "Apply for service" };

/** Website service titles and their sub-items, offered as suggestions for the service name. */
const SUGGESTIONS = [...new Set(SERVICES.flatMap((s) => [s.title, ...s.items]))];

export default function NewApplicationPage() {
  return (
    <>
      <Link href="/admin/applications" className="text-xs text-muted hover:text-foreground">← All applications</Link>
      <div className="mt-2">
        <PageHeader title="Apply for service" description="Apply on the customer's behalf. An invoice is created with the application and can be sent to their WhatsApp." />
      </div>
      <Suspense fallback={<div className="grid gap-6 lg:grid-cols-[1fr_20rem]"><Skeleton className="h-[36rem]" /><Skeleton className="h-64" /></div>}>
        <Content />
      </Suspense>
    </>
  );
}

async function Content() {
  const options = await apiGet<ApplicationFormOptions>("/applications/form-options", { returnTo: "/admin/applications/new" });
  return <ApplyForm options={options} suggestions={SUGGESTIONS} />;
}
