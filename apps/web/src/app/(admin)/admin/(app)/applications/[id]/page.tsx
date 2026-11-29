import type { ApplicationFormOptions, ServiceApplicationSummary } from "@roy/types";
import Link from "next/link";
import { Suspense } from "react";
import { apiGet } from "@/lib/api/server";
import type { PageWithId } from "@/lib/types";
import { ApplicationDetail } from "@/components/admin/applications/application-detail";
import { Skeleton } from "@/components/ui/feedback";

export const metadata = { title: "Service application" };

export default function ApplicationPage(props: PageWithId) {
  return (
    <>
      <Link href="/admin/applications" className="text-xs text-muted hover:text-foreground">← All applications</Link>
      <Suspense fallback={<div className="mt-4 space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-96" /></div>}>
        <Content params={props.params} />
      </Suspense>
    </>
  );
}

async function Content({ params }: PageWithId) {
  const { id } = await params;
  const returnTo = `/admin/applications/${id}`;
  const [app, options] = await Promise.all([
    apiGet<ServiceApplicationSummary>(`/applications/${id}`, { returnTo }),
    apiGet<ApplicationFormOptions>("/applications/form-options", { returnTo }),
  ]);
  return <ApplicationDetail key={app.updatedAt + (app.invoice?.status ?? "")} app={app} whatsappConfigured={options.whatsappConfigured} />;
}
