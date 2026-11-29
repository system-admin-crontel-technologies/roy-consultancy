"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api/client";
import { isApiError } from "@/lib/api/errors";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Alert } from "@/components/ui/feedback";
import { Field, Input, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";

export interface InvoicingSettings {
  paymentInstructions: string;
  footerNote: string;
  defaultGstRatePercent: number;
}

export function InvoicingForm({ initial }: { initial: InvoicingSettings }) {
  const router = useRouter();
  const toast = useToast();
  const [s, setS] = useState({ ...initial, rate: String(initial.defaultGstRatePercent) });
  const [error, setError] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api("/settings/invoicing", { method: "PUT", body: { paymentInstructions: s.paymentInstructions, footerNote: s.footerNote, defaultGstRatePercent: Number(s.rate) } });
      toast("success", "Invoice settings saved");
      router.refresh();
    } catch (err) {
      setError(isApiError(err) ? [err.message, ...err.details] : ["Request failed."]);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card title="Invoices" description="Printed on invoices issued from Service applications. Changes apply to new invoices only.">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {error ? <div className="sm:col-span-2"><Alert tone="danger">{error.map((m, i) => <div key={i}>{m}</div>)}</Alert></div> : null}
        <Field label="Payment details" htmlFor="inv-pay" hint="Bank account, IFSC and UPI ID. Shown on unpaid invoices." className="sm:col-span-2">
          <Textarea id="inv-pay" maxLength={1000} placeholder={"Bank: …  A/c no.: …  IFSC: …\nUPI: …"} value={s.paymentInstructions} onChange={(e) => setS({ ...s, paymentInstructions: e.target.value })} />
        </Field>
        <Field label="Footer note" htmlFor="inv-foot" hint="One line at the bottom of every invoice.">
          <Input id="inv-foot" maxLength={500} placeholder="Thank you for choosing Roy Consultancy." value={s.footerNote} onChange={(e) => setS({ ...s, footerNote: e.target.value })} />
        </Field>
        <Field label="Default GST rate (%)" htmlFor="inv-rate" hint="Pre-filled when staff choose “With GST”.">
          <Input id="inv-rate" inputMode="decimal" value={s.rate} onChange={(e) => setS({ ...s, rate: e.target.value })} />
        </Field>
        <div className="sm:col-span-2"><Button type="submit" loading={pending}>Save invoice settings</Button></div>
      </form>
    </Card>
  );
}
