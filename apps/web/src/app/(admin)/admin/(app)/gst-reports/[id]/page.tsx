import type { GstSalesReportDetail } from "@roy/types";
import Link from "next/link";
import { Suspense } from "react";
import { apiGet } from "@/lib/api/server";
import type { PageWithId } from "@/lib/types";
import { ReportView } from "@/components/admin/gst-reports/report-view";
import { Skeleton } from "@/components/ui/feedback";

export const metadata = { title: "GST sales report" };

export default function GstReportPage(props: PageWithId) {
  return (
    <>
      <Link href="/admin/gst-reports" className="text-xs text-muted hover:text-foreground">← All reports</Link>
      <Suspense fallback={<div className="mt-4 space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-24" /><Skeleton className="h-96" /></div>}>
        <Content params={props.params} />
      </Suspense>
    </>
  );
}

async function Content({ params }: PageWithId) {
  const { id } = await params;
  const report = await apiGet<GstSalesReportDetail>(`/gst-reports/${id}`, { returnTo: `/admin/gst-reports/${id}` });
  return <ReportView report={report} />;
}
