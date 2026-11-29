"use client";

import type { ApplicationFormOptions, InvoiceTaxMode, ServiceApplicationSummary } from "@roy/types";
import { Plus, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api/client";
import { isApiError } from "@/lib/api/errors";
import { cn } from "@/lib/cn";
import { formatMinor } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";

interface Line {
  key: number;
  description: string;
  amount: string;
  taxable: boolean;
}

type GstChoice = "NONE" | "GST";
type Supply = "INTRA_STATE" | "INTER_STATE";

/** "1,500.5" -> 150050 paise; null when not a valid non-negative amount with at most 2 decimals. */
function toMinor(value: string): number | null {
  const v = value.replace(/[,\s₹]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  const [r, p = ""] = v.split(".");
  return Number(r) * 100 + Number(p.padEnd(2, "0"));
}

const fromMinor = (minor: number) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));

let nextKey = 1;
const newLine = (description = "", amount = "", taxable = true): Line => ({ key: nextKey++, description, amount, taxable });

export function ApplyForm({ options, suggestions }: { options: ApplicationFormOptions; suggestions: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const sellerState = options.sellerGstin?.slice(0, 2) ?? "19";

  const [customer, setCustomer] = useState({ name: "", phone: "", email: "", gstin: "", address: "" });
  const [serviceId, setServiceId] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [gst, setGst] = useState<GstChoice>("NONE");
  const [supply, setSupply] = useState<Supply>("INTRA_STATE");
  const [rate, setRate] = useState(String(options.defaultGstRatePercent));
  const [lines, setLines] = useState<Line[]>([newLine("Professional fee")]);
  const [dueDate, setDueDate] = useState("");
  const [invoiceNotes, setInvoiceNotes] = useState("");
  const [notes, setNotes] = useState("");
  const [sendNow, setSendNow] = useState(options.whatsappConfigured);
  const [errors, setErrors] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);

  const taxMode: InvoiceTaxMode = gst === "NONE" ? "NONE" : supply;
  const ratePct = Number(rate);
  const rateOk = gst === "NONE" || (Number.isFinite(ratePct) && ratePct > 0 && ratePct <= 40);

  const totals = useMemo(() => {
    const amounts = lines.map((l) => toMinor(l.amount) ?? 0);
    const subtotal = amounts.reduce((a, b) => a + b, 0);
    if (gst === "NONE" || !rateOk) return { subtotal, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: subtotal };
    const taxable = lines.reduce((s, l, i) => s + (l.taxable ? amounts[i]! : 0), 0);
    const bps = Math.round(ratePct * 100);
    if (supply === "INTER_STATE") {
      const igst = Math.round((taxable * bps) / 10_000);
      return { subtotal, taxable, cgst: 0, sgst: 0, igst, total: subtotal + igst };
    }
    const half = Math.round((taxable * bps) / 2 / 10_000);
    return { subtotal, taxable, cgst: half, sgst: half, igst: 0, total: subtotal + 2 * half };
  }, [lines, gst, supply, ratePct, rateOk]);

  function pickService(id: string) {
    setServiceId(id);
    const s = options.services.find((x) => x.id === id);
    if (!s) return;
    setServiceName(s.name);
    if (s.price) {
      const p = s.price;
      const next: Line[] = [newLine(`Professional fee — ${s.name}`, p.professionalFeeMinor ? fromMinor(p.professionalFeeMinor) : "", true)];
      if (p.governmentFeeMinor) next.push(newLine("Government fee", fromMinor(p.governmentFeeMinor), false));
      if (p.thirdPartyChargesMinor) next.push(newLine("Third-party charges", fromMinor(p.thirdPartyChargesMinor), false));
      setLines(next);
      if (p.taxRateBps > 0) {
        setGst("GST");
        setRate(String(p.taxRateBps / 100));
      }
    }
  }

  function setCustomerGstin(value: string) {
    const v = value.toUpperCase();
    setCustomer((c) => ({ ...c, gstin: v }));
    // The first two digits of a GSTIN are the state code: a different state means IGST.
    if (/^\d{2}/.test(v)) setSupply(v.slice(0, 2) === sellerState ? "INTRA_STATE" : "INTER_STATE");
  }

  const updateLine = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: string[] = [];
    const parsed = lines.map((l) => ({ description: l.description.trim(), amountMinor: toMinor(l.amount), taxable: l.taxable }));
    if (parsed.some((l) => l.amountMinor === null)) local.push("Each amount must be a number in rupees, e.g. 1500 or 1500.50.");
    if (parsed.some((l) => !l.description)) local.push("Each invoice line needs a description.");
    if (!rateOk) local.push("Enter a GST rate between 0.01 and 40, or choose Without GST.");
    if (local.length) {
      setErrors(local);
      return;
    }
    setPending(true);
    setErrors(null);
    try {
      const res = await api<{ application: ServiceApplicationSummary; whatsapp: { sent: boolean; error: string | null } | null }>("/applications", {
        body: {
          customerName: customer.name,
          customerPhone: customer.phone,
          customerEmail: customer.email,
          customerGstin: customer.gstin,
          customerAddress: customer.address,
          ...(serviceId ? { serviceId } : {}),
          serviceName,
          notes,
          invoice: {
            taxMode,
            taxRatePercent: gst === "NONE" ? 0 : Math.round(ratePct * 100) / 100,
            dueDate,
            notes: invoiceNotes,
            lines: parsed.map((l) => ({ ...l, amountMinor: l.amountMinor! })),
          },
          sendWhatsApp: sendNow && options.whatsappConfigured,
        },
      });
      const { application, whatsapp } = res;
      if (whatsapp?.sent) toast("success", `${application.reference} created and the invoice was sent on WhatsApp`);
      else if (whatsapp) toast("danger", `${application.reference} created, but WhatsApp sending failed: ${whatsapp.error ?? "unknown error"}`);
      else toast("success", `${application.reference} created with invoice ${application.invoice?.number ?? ""}`);
      router.push(`/admin/applications/${application.id}`);
    } catch (err) {
      setErrors(isApiError(err) ? [err.message, ...err.details] : ["Request failed."]);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-6">
        {errors ? <Alert tone="danger" title="Please fix the following">{errors.map((m, i) => <div key={i}>{m}</div>)}</Alert> : null}

        <Card title="Customer" description="The invoice is sent to this WhatsApp number.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Customer name" htmlFor="c-name">
              <Input id="c-name" required maxLength={200} autoComplete="off" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} />
            </Field>
            <Field label="WhatsApp number" htmlFor="c-phone" hint="10-digit mobile, or +country code for numbers outside India.">
              <Input id="c-phone" required inputMode="tel" maxLength={24} autoComplete="off" placeholder="90516 37505" value={customer.phone} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} />
            </Field>
            <Field label="Email (optional)" htmlFor="c-email">
              <Input id="c-email" type="email" maxLength={200} autoComplete="off" value={customer.email} onChange={(e) => setCustomer({ ...customer, email: e.target.value })} />
            </Field>
            <Field label="Customer GSTIN (optional)" htmlFor="c-gstin" hint="For businesses registered under GST.">
              <Input id="c-gstin" maxLength={15} autoComplete="off" spellCheck={false} className="font-mono uppercase" value={customer.gstin} onChange={(e) => setCustomerGstin(e.target.value)} />
            </Field>
            <Field label="Address (optional)" htmlFor="c-address" className="sm:col-span-2">
              <Textarea id="c-address" maxLength={500} rows={2} className="min-h-16" value={customer.address} onChange={(e) => setCustomer({ ...customer, address: e.target.value })} />
            </Field>
          </div>
        </Card>

        <Card title="Service">
          <div className="grid gap-4 sm:grid-cols-2">
            {options.services.length > 0 ? (
              <Field label="From the service catalogue" htmlFor="s-pick" hint="Fills in the name and the catalogue price.">
                <Select id="s-pick" value={serviceId} onChange={(e) => (e.target.value ? pickService(e.target.value) : setServiceId(""))}>
                  <option value="">Other / not in the catalogue</option>
                  {options.services.map((s) => <option key={s.id} value={s.id}>{s.category} — {s.name}</option>)}
                </Select>
              </Field>
            ) : null}
            <Field label="Service name (printed on the invoice)" htmlFor="s-name" className={options.services.length ? undefined : "sm:col-span-2"}>
              <Input id="s-name" required maxLength={200} list="service-suggestions" value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="e.g. GST registration" />
              <datalist id="service-suggestions">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
            </Field>
            <Field label="Internal notes (optional)" htmlFor="s-notes" hint="Only staff see this; it is not printed." className="sm:col-span-2">
              <Textarea id="s-notes" maxLength={2000} rows={2} className="min-h-16" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card title="Invoice">
          <div className="space-y-5">
            <fieldset>
              <legend className="mb-2 text-sm font-medium">GST</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                <Choice name="gst" checked={gst === "NONE"} onChange={() => setGst("NONE")} title="Without GST" description="Plain invoice, no tax added." />
                <Choice name="gst" checked={gst === "GST"} onChange={() => setGst("GST")} title="With GST" description="Tax invoice with GST on the lines you mark." />
              </div>
            </fieldset>

            {gst === "GST" ? (
              <div className="grid gap-4 rounded-md border border-border bg-slate-50/60 p-4 sm:grid-cols-[1fr_9rem]">
                <Field label="Place of supply" htmlFor="g-supply" hint={customer.gstin.length >= 2 ? "Set from the customer's GSTIN state code; change it if needed." : undefined}>
                  <Select id="g-supply" value={supply} onChange={(e) => setSupply(e.target.value as Supply)}>
                    <option value="INTRA_STATE">Same state as us — CGST + SGST</option>
                    <option value="INTER_STATE">Another state — IGST</option>
                  </Select>
                </Field>
                <Field label="GST rate (%)" htmlFor="g-rate">
                  <Input id="g-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} aria-invalid={!rateOk} />
                </Field>
                {!options.sellerGstin ? (
                  <Alert tone="warning" className="sm:col-span-2">
                    Your GSTIN is not set. A tax invoice should show it — add it under <Link href="/admin/settings" className="underline">Settings</Link> first.
                  </Alert>
                ) : null}
              </div>
            ) : null}

            <div>
              <p className="mb-2 text-sm font-medium">Invoice lines</p>
              <div className="space-y-2">
                {lines.map((l, i) => (
                  <div key={l.key} className="grid grid-cols-[minmax(0,1fr)_7.5rem_auto] items-start gap-2 rounded-md border border-border p-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto_auto] sm:border-0 sm:p-0">
                    <Input aria-label={`Line ${i + 1} description`} placeholder="Description" maxLength={300} value={l.description} onChange={(e) => updateLine(l.key, { description: e.target.value })} className="col-span-3 sm:col-span-1" />
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">₹</span>
                      <Input aria-label={`Line ${i + 1} amount in rupees`} inputMode="decimal" placeholder="0" value={l.amount} onChange={(e) => updateLine(l.key, { amount: e.target.value })} className="pl-7 text-right tabular-nums" aria-invalid={l.amount !== "" && toMinor(l.amount) === null} />
                    </div>
                    <label className={cn("flex h-10 items-center gap-2 whitespace-nowrap px-1 text-xs", gst === "NONE" && "invisible")}>
                      <Checkbox checked={l.taxable} onChange={(e) => updateLine(l.key, { taxable: e.target.checked })} />
                      GST
                    </label>
                    <button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} disabled={lines.length === 1} className="flex size-10 items-center justify-center rounded-md text-muted hover:bg-slate-100 hover:text-danger disabled:invisible" aria-label={`Remove line ${i + 1}`}>
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <Button variant="ghost" size="sm" onClick={() => setLines((ls) => [...ls, newLine("", "", gst === "GST")])} disabled={lines.length >= 20}>
                  <Plus className="size-4" aria-hidden />Add line
                </Button>
                {gst === "GST" ? <p className="text-xs text-muted">Untick GST for government fees and other reimbursements.</p> : null}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Due date (optional)" htmlFor="i-due">
                <Input id="i-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </Field>
              <Field label="Note on the invoice (optional)" htmlFor="i-notes" hint="Printed for the customer.">
                <Input id="i-notes" maxLength={1000} value={invoiceNotes} onChange={(e) => setInvoiceNotes(e.target.value)} placeholder="e.g. Work starts once documents are received." />
              </Field>
            </div>
          </div>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-20 lg:self-start">
        <Card title="Summary">
          <dl className="space-y-2 text-sm">
            <Row label="Subtotal" value={formatMinor(totals.subtotal)} />
            {gst === "GST" ? (
              <>
                <Row label="Taxable value" value={formatMinor(totals.taxable)} muted />
                {supply === "INTRA_STATE" ? (
                  <>
                    <Row label={`CGST @ ${rateOk ? ratePct / 2 : "–"}%`} value={formatMinor(totals.cgst)} />
                    <Row label={`SGST @ ${rateOk ? ratePct / 2 : "–"}%`} value={formatMinor(totals.sgst)} />
                  </>
                ) : (
                  <Row label={`IGST @ ${rateOk ? ratePct : "–"}%`} value={formatMinor(totals.igst)} />
                )}
              </>
            ) : null}
            <div className="flex items-baseline justify-between border-t border-border pt-3">
              <dt className="font-medium">Total</dt>
              <dd className="text-xl font-semibold tabular-nums">{formatMinor(totals.total)}</dd>
            </div>
          </dl>

          <div className="mt-5 space-y-3 border-t border-border pt-4">
            <label className={cn("flex items-start gap-2.5 text-sm", !options.whatsappConfigured && "text-muted")}>
              <Checkbox className="mt-0.5" checked={sendNow && options.whatsappConfigured} disabled={!options.whatsappConfigured} onChange={(e) => setSendNow(e.target.checked)} />
              <span>
                Send the invoice to the customer&apos;s WhatsApp now
                {!options.whatsappConfigured ? (
                  <span className="mt-0.5 block text-xs">WhatsApp is not connected on the server yet. You can still create the invoice and download the PDF.</span>
                ) : null}
              </span>
            </label>
            <Button type="submit" loading={pending} className="w-full">
              {sendNow && options.whatsappConfigured ? <Send className="size-4" aria-hidden /> : null}
              {sendNow && options.whatsappConfigured ? "Create and send invoice" : "Create application and invoice"}
            </Button>
            <Link href="/admin/applications" className="block text-center text-xs text-muted hover:text-foreground">Cancel</Link>
          </div>
          {options.sellerProfileIncomplete ? (
            <p className="mt-4 text-xs text-muted">
              Tip: add your office address and phone under <Link href="/admin/settings" className="underline">Settings</Link> so they print on invoices.
            </p>
          ) : null}
        </Card>
      </aside>
    </form>
  );
}

function Row({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4", muted && "text-muted")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Choice({ name, checked, onChange, title, description }: { name: string; checked: boolean; onChange: () => void; title: string; description: ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-md border px-4 py-3 transition-colors", checked ? "border-accent bg-blue-50/50 ring-2 ring-accent/20" : "border-border hover:bg-slate-50")}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-1 size-4 accent-[var(--accent)]" />
      <span>
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted">{description}</span>
      </span>
    </label>
  );
}
