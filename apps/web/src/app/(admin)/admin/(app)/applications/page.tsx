import type { Paginated, ServiceApplicationSummary } from "@roy/types";
import { Plus, Search } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { apiGet } from "@/lib/api/server";
import { formatDate, formatMinor } from "@/lib/format";
import { num, qs, str, type PageWithSearch } from "@/lib/types";
import { APPLICATION_STATUS, INVOICE_STATUS, WHATSAPP_STATUS, displayPhone } from "@/components/admin/applications/labels";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, TableSkeleton } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { Pagination } from "@/components/ui/pagination";

export const metadata = { title: "Service applications" };

const applyLink = (
  <Link href="/admin/applications/new" className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-slate-800">
    <Plus className="size-4" aria-hidden />
    Apply for service
  </Link>
);

export default function ApplicationsPage(props: PageWithSearch) {
  return (
    <>
      <PageHeader
        title="Service applications"
        description="Services applied for on behalf of customers. Each application gets an invoice that can be sent to the customer's WhatsApp."
        actions={applyLink}
      />
      <Suspense fallback={<Card padded={false}><TableSkeleton rows={8} /></Card>}>
        <ApplicationsTable searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

async function ApplicationsTable({ searchParams }: PageWithSearch) {
  const sp = await searchParams;
  const f = { q: str(sp.q) ?? "", status: str(sp.status) ?? "" };
  const page = num(sp.page, 1);
  const query = qs({ ...f, page, pageSize: 25 });
  const data = await apiGet<Paginated<ServiceApplicationSummary>>(`/applications${query}`, { returnTo: `/admin/applications${query}` });
  const filtered = Boolean(f.q || f.status);
  return (
    <Card padded={false}>
      <form className="flex flex-col gap-2 border-b border-border px-4 py-4 sm:flex-row md:px-5" method="get" role="search">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input name="q" type="search" placeholder="Customer, phone, service, APP or INV number" defaultValue={f.q} aria-label="Search applications" className="pl-9" />
        </div>
        <Select name="status" defaultValue={f.status} aria-label="Application status" className="sm:w-44">
          <option value="">Any status</option>
          {Object.entries(APPLICATION_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      {data.items.length === 0 ? (
        filtered ? (
          <EmptyState title="No matching applications" description="Try a different name, number or status." />
        ) : (
          <EmptyState title="No applications yet" description="Apply for a service on a customer's behalf; an invoice is created with it." action={applyLink} />
        )
      ) : (
        <div className="md:overflow-x-auto">
          <table className="w-full text-sm max-md:block">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-muted max-md:hidden">
              <tr>
                <th className="px-4 py-2.5 font-medium">Application</th>
                <th className="px-4 py-2.5 font-medium">Customer</th>
                <th className="px-4 py-2.5 font-medium">Service</th>
                <th className="px-4 py-2.5 text-right font-medium">Invoice</th>
                <th className="px-4 py-2.5 font-medium">Payment</th>
                <th className="px-4 py-2.5 font-medium">WhatsApp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border max-md:block">
              {data.items.map((a) => {
                const st = APPLICATION_STATUS[a.status];
                return (
                  <tr key={a.id} className="relative hover:bg-slate-50/60 max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:px-4 max-md:py-4">
                    <td className="px-4 py-3 align-top max-md:col-span-2 max-md:p-0">
                      <Link href={`/admin/applications/${a.id}`} className="font-medium text-foreground after:absolute after:inset-0 hover:underline">
                        {a.reference}
                      </Link>
                      <div className="mt-1 flex items-center gap-2 text-xs text-muted">
                        <Badge tone={st.tone}>{st.label}</Badge>
                        {formatDate(a.createdAt)}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top max-md:p-0">
                      <div className="font-medium">{a.customerName}</div>
                      <div className="text-xs text-muted">{displayPhone(a.customerPhone)}</div>
                    </td>
                    <td className="px-4 py-3 align-top max-md:p-0 max-md:text-right">{a.serviceName}</td>
                    <td className="px-4 py-3 text-right align-top tabular-nums max-md:p-0 max-md:text-left">
                      {a.invoice ? (
                        <>
                          <div className="font-medium">{formatMinor(a.invoice.totalMinor)}</div>
                          <div className="text-xs text-muted">{a.invoice.number}</div>
                        </>
                      ) : "—"}
                    </td>
                    <td className="px-4 py-3 align-top max-md:p-0 max-md:text-right">
                      {a.invoice ? <Badge tone={INVOICE_STATUS[a.invoice.status].tone}>{INVOICE_STATUS[a.invoice.status].label}</Badge> : null}
                    </td>
                    <td className="px-4 py-3 align-top max-md:hidden">
                      {a.invoice ? <Badge tone={WHATSAPP_STATUS[a.invoice.whatsappStatus].tone}>{WHATSAPP_STATUS[a.invoice.whatsappStatus].label}</Badge> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination page={data.page} pageSize={data.pageSize} total={data.total} hrefFor={(p) => `/admin/applications${qs({ ...f, page: p })}`} />
    </Card>
  );
}
