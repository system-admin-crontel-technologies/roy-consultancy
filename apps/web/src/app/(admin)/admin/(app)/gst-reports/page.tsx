import type { GstSalesReportSummary, Paginated } from "@roy/types";
import { Search } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { apiGet } from "@/lib/api/server";
import { formatDateTime, formatMinor } from "@/lib/format";
import { num, qs, str, type PageWithSearch } from "@/lib/types";
import { formatPeriod } from "@/components/admin/gst-reports/format";
import { UploadReportButton } from "@/components/admin/gst-reports/upload-report-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/ui/feedback";
import { Input } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";

export const metadata = { title: "GST sales reports" };

export default function GstReportsPage(props: PageWithSearch) {
  return (
    <>
      <PageHeader
        title="GST sales reports"
        description="Upload a client's Flipkart monthly Sales Report to see the GST on sales and on returns, state by state."
        actions={<UploadReportButton />}
      />
      <Suspense fallback={<Card padded={false}><TableSkeleton rows={8} /></Card>}>
        <ReportsTable searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function ReportsTable({ searchParams }: PageWithSearch) {
  const sp = await searchParams;
  const q = str(sp.q) ?? "";
  const page = num(sp.page, 1);
  const data = await apiGet<Paginated<GstSalesReportSummary>>(`/gst-reports${qs({ q, page, pageSize: 25 })}`, { returnTo: `/admin/gst-reports${qs({ q, page })}` });
  return (
    <Card padded={false}>
      <form className="flex gap-2 border-b border-border px-4 py-4 md:px-5" method="get" role="search">
        <div className="relative min-w-0 flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input name="q" type="search" placeholder="Search by client, file name or GSTIN" defaultValue={q} aria-label="Search reports" className="pl-9" />
        </div>
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      {data.items.length === 0 ? (
        q ? (
          <EmptyState title="No matching reports" description={`Nothing matches “${q}”.`} />
        ) : (
          <EmptyState title="No reports yet" description="Use “Upload report” to add a Flipkart monthly Sales Report (.xlsx)." />
        )
      ) : (
        <Table>
          <THead>
            <tr>
              <TH>Client / file</TH>
              <TH>Period</TH>
              <TH>Seller GSTIN</TH>
              <TH className="text-right">GST on sales</TH>
              <TH className="text-right">GST on returns</TH>
              <TH>Uploaded</TH>
            </tr>
          </THead>
          <TBody>
            {data.items.map((r) => (
              <TR key={r.id}>
                <TD className="max-w-72">
                  <Link href={`/admin/gst-reports/${r.id}`} className="font-medium text-foreground hover:underline">
                    {r.label ?? r.fileName}
                  </Link>
                  {r.label ? <p className="truncate text-xs text-muted" title={r.fileName}>{r.fileName}</p> : null}
                </TD>
                <TD className="whitespace-nowrap">{formatPeriod(r.periodFrom, r.periodTo)}</TD>
                <TD className="font-mono text-xs">
                  {r.gstins[0]}
                  {r.gstins.length > 1 ? <span className="ml-1 font-sans text-muted">+{r.gstins.length - 1}</span> : null}
                </TD>
                <TD className="whitespace-nowrap text-right tabular-nums">{formatMinor(r.salesTaxMinor)}</TD>
                <TD className="whitespace-nowrap text-right tabular-nums">{formatMinor(r.returnsTaxMinor)}</TD>
                <TD className="whitespace-nowrap text-xs text-muted">
                  {formatDateTime(r.createdAt)}
                  {r.createdBy ? <div>{r.createdBy.fullName}</div> : null}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Pagination page={data.page} pageSize={data.pageSize} total={data.total} hrefFor={(p) => `/admin/gst-reports${qs({ q, page: p })}`} />
    </Card>
  );
}
