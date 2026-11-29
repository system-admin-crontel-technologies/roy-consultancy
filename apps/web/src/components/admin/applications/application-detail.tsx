"use client";

import type { ApplicationStatus, InvoiceStatus, ServiceApplicationSummary, WhatsAppSendResult } from "@roy/types";
import { Check, Copy, Download, ExternalLink, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api } from "@/lib/api/client";
import { isApiError } from "@/lib/api/errors";
import { formatDate, formatDateTime, formatMinor } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { APPLICATION_STATUS, INVOICE_STATUS, TAX_MODE_LABEL, WHATSAPP_STATUS, displayPhone } from "./labels";

export function ApplicationDetail({ app, whatsappConfigured }: { app: ServiceApplicationSummary; whatsappConfigured: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const inv = app.invoice;
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [copied, setCopied] = useState(false);
  const pdfUrl = `/api/v1/applications/${app.id}/invoice/pdf`;

  async function run<T>(key: string, fn: () => Promise<T>, ok?: (r: T) => void) {
    setBusy(key);
    try {
      const r = await fn();
      ok?.(r);
      router.refresh();
    } catch (err) {
      toast("danger", isApiError(err) ? err.message : "Request failed.");
    } finally {
      setBusy(null);
    }
  }

  const setStatus = (status: ApplicationStatus) =>
    run("status", () => api(`/applications/${app.id}/status`, { method: "PATCH", body: { status } }), () => toast("success", `Status set to ${APPLICATION_STATUS[status].label.toLowerCase()}`));

  const setInvoiceStatus = (status: InvoiceStatus) =>
    run(`inv-${status}`, () => api(`/applications/${app.id}/invoice/status`, { method: "PATCH", body: { status } }), () => {
      setConfirmCancel(false);
      toast("success", status === "PAID" ? "Invoice marked as paid" : status === "ISSUED" ? "Invoice marked as unpaid" : "Invoice cancelled");
    });

  const sendWhatsApp = () =>
    run("wa", () => api<WhatsAppSendResult>(`/applications/${app.id}/invoice/whatsapp`, { method: "POST", body: {} }), (r) =>
      r.sent ? toast("success", `Invoice sent to ${displayPhone(app.customerPhone)} on WhatsApp`) : toast("danger", r.error ?? "WhatsApp sending failed."),
    );

  async function copyLink() {
    if (!inv) return;
    await navigator.clipboard.writeText(new URL(inv.publicPdfPath, window.location.origin).toString());
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
    toast("success", "Customer link copied");
  }

  const st = APPLICATION_STATUS[app.status];
  return (
    <>
      <div className="mb-6 mt-2 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {app.reference}
            <Badge tone={st.tone}>{st.label}</Badge>
          </h1>
          <p className="mt-1 text-sm text-muted">
            {app.serviceName} for {app.customerName} · applied {formatDateTime(app.createdAt)}
            {app.createdBy ? ` by ${app.createdBy.fullName}` : ""}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted">Status</span>
          <Select value={app.status} onChange={(e) => setStatus(e.target.value as ApplicationStatus)} disabled={busy === "status"} className="w-40">
            {Object.entries(APPLICATION_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </label>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="min-w-0 space-y-6">
          {inv ? (
            <Card
              title={`Invoice ${inv.number}`}
              description={`${TAX_MODE_LABEL[inv.taxMode]}${inv.taxMode !== "NONE" ? ` @ ${inv.taxRateBps / 100}%` : ""} · issued ${formatDate(inv.issueDate, "UTC")}${inv.dueDate ? ` · due ${formatDate(inv.dueDate, "UTC")}` : ""}`}
              actions={<Badge tone={INVOICE_STATUS[inv.status].tone}>{INVOICE_STATUS[inv.status].label}</Badge>}
            >
              <table className="w-full text-sm">
                <tbody className="divide-y divide-border">
                  {inv.lines.map((l, i) => (
                    <tr key={i}>
                      <td className="py-2 pr-4">
                        {l.description}
                        {inv.taxMode !== "NONE" && !l.taxable ? <span className="block text-xs text-muted">No GST</span> : null}
                      </td>
                      <td className="py-2 text-right tabular-nums">{formatMinor(l.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-sm">
                {inv.taxMode !== "NONE" ? (
                  <>
                    <Amount label="Subtotal" minor={inv.subtotalMinor} />
                    {inv.taxMode === "INTRA_STATE" ? (
                      <>
                        <Amount label={`CGST @ ${inv.taxRateBps / 200}%`} minor={inv.cgstMinor} />
                        <Amount label={`SGST @ ${inv.taxRateBps / 200}%`} minor={inv.sgstMinor} />
                      </>
                    ) : (
                      <Amount label={`IGST @ ${inv.taxRateBps / 100}%`} minor={inv.igstMinor} />
                    )}
                  </>
                ) : null}
                <div className="flex items-baseline justify-between pt-1">
                  <dt className="font-medium">Total</dt>
                  <dd className="text-lg font-semibold tabular-nums">{formatMinor(inv.totalMinor)}</dd>
                </div>
              </dl>
              {inv.status === "PAID" && inv.paidAt ? <p className="mt-2 text-xs text-muted">Paid on {formatDateTime(inv.paidAt)}</p> : null}

              <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
                {inv.status === "ISSUED" ? (
                  <Button size="sm" onClick={() => setInvoiceStatus("PAID")} loading={busy === "inv-PAID"}>Mark as paid</Button>
                ) : inv.status === "PAID" ? (
                  <Button size="sm" variant="secondary" onClick={() => setInvoiceStatus("ISSUED")} loading={busy === "inv-ISSUED"}>Mark as unpaid</Button>
                ) : null}
                <a href={pdfUrl} download className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-medium hover:bg-slate-50">
                  <Download className="size-3.5" aria-hidden />Download PDF
                </a>
                <a href={pdfUrl} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-white px-3 text-xs font-medium hover:bg-slate-50 lg:hidden">
                  <ExternalLink className="size-3.5" aria-hidden />Open PDF
                </a>
                {inv.status !== "CANCELLED" ? (
                  <Button size="sm" variant="ghost" className="ml-auto text-danger hover:bg-red-50" onClick={() => setConfirmCancel(true)}>Cancel invoice</Button>
                ) : null}
              </div>
            </Card>
          ) : null}

          {inv ? (
            <Card title="WhatsApp" description={`Invoice PDF to ${displayPhone(app.customerPhone)}`} actions={<Badge tone={WHATSAPP_STATUS[inv.whatsappStatus].tone}>{WHATSAPP_STATUS[inv.whatsappStatus].label}</Badge>}>
              <div className="space-y-3 text-sm">
                {inv.whatsappStatus === "SENT" && inv.whatsappSentAt ? <p className="text-muted">Last sent {formatDateTime(inv.whatsappSentAt)}.</p> : null}
                {inv.whatsappStatus === "FAILED" && inv.whatsappError ? <Alert tone="danger" title="Last attempt failed">{inv.whatsappError}</Alert> : null}
                {!whatsappConfigured ? (
                  <Alert tone="info">WhatsApp is not connected on the server yet, so invoices cannot be sent automatically. Download the PDF, or copy the customer link and share it.</Alert>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={sendWhatsApp} loading={busy === "wa"} disabled={!whatsappConfigured || inv.status === "CANCELLED"}>
                    <Send className="size-3.5" aria-hidden />
                    {inv.whatsappStatus === "SENT" ? "Send again" : "Send on WhatsApp"}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={copyLink} disabled={inv.status === "CANCELLED"}>
                    {copied ? <Check className="size-3.5 text-green-600" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                    Copy customer link
                  </Button>
                </div>
              </div>
            </Card>
          ) : null}

          <Card title="Customer">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <Item label="Name" value={app.customerName} />
              <Item label="WhatsApp" value={<a href={`https://wa.me/${app.customerPhone}`} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">{displayPhone(app.customerPhone)}</a>} />
              <Item label="Email" value={app.customerEmail} />
              <Item label="GSTIN" value={app.customerGstin} mono />
              <Item label="Address" value={app.customerAddress} wide />
              <Item label="Internal notes" value={app.notes} wide />
            </dl>
          </Card>
        </div>

        {inv ? (
          <Card title="Invoice preview" padded={false} className="hidden lg:block">
            <iframe src={`${pdfUrl}#view=FitH&toolbar=0`} title={`Invoice ${inv.number}`} className="h-[52rem] w-full rounded-b-lg" />
          </Card>
        ) : null}
      </div>

      <Dialog
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel this invoice?"
        description="The PDF will show CANCELLED and it can no longer be sent or marked paid. This cannot be undone."
        footer={<><Button variant="secondary" onClick={() => setConfirmCancel(false)}>Keep invoice</Button><Button variant="danger" onClick={() => setInvoiceStatus("CANCELLED")} loading={busy === "inv-CANCELLED"}>Cancel invoice</Button></>}
      >
        <p className="text-sm">Invoice {inv?.number} for {inv ? formatMinor(inv.totalMinor) : ""} to {app.customerName}.</p>
      </Dialog>
    </>
  );
}

function Amount({ label, minor }: { label: string; minor: number }) {
  return (
    <div className="flex justify-between gap-4 text-muted">
      <dt>{label}</dt>
      <dd className="tabular-nums text-foreground">{formatMinor(minor)}</dd>
    </div>
  );
}

function Item({ label, value, mono, wide }: { label: string; value: ReactNode; mono?: boolean; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={`mt-0.5 whitespace-pre-line break-words ${mono ? "font-mono" : ""}`}>{value || "—"}</dd>
    </div>
  );
}
