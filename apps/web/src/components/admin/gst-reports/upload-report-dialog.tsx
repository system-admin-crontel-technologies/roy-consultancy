"use client";

import type { GstSalesReportDetail } from "@roy/types";
import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api/client";
import { isApiError } from "@/lib/api/errors";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Alert } from "@/components/ui/feedback";
import { Field, Input } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";

const MAX_BYTES = 40 * 1024 * 1024;

export function UploadReportButton() {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);

  function close() {
    if (pending) return;
    setOpen(false);
    setLabel("");
    setFile(null);
    setError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return setError(["Choose the Excel file to upload."]);
    if (!/\.xlsx$/i.test(file.name)) return setError(["Upload the report as an .xlsx file. An old .xls file can be saved as .xlsx from Excel."]);
    if (file.size > MAX_BYTES) return setError(["The file is larger than 40 MB."]);
    setPending(true);
    setError(null);
    try {
      const body = new FormData();
      if (label.trim()) body.set("label", label.trim());
      body.set("file", file);
      const report = await api<GstSalesReportDetail>("/gst-reports", { method: "POST", body });
      toast("success", "Report uploaded");
      setPending(false);
      close();
      router.push(`/admin/gst-reports/${report.id}`);
    } catch (err) {
      setError(isApiError(err) ? [err.message, ...err.details] : ["Upload failed."]);
      setPending(false);
    }
  }

  return (
    <>
      <Button onClick={() => setOpen(true)}><Upload className="size-4" aria-hidden />Upload report</Button>
      <Dialog
        open={open}
        onClose={close}
        title="Upload a sales report"
        description="Flipkart's monthly Sales Report (.xlsx), as downloaded from the Seller Hub. Only the state-wise totals are saved, not the file."
        footer={<><Button variant="secondary" onClick={close} disabled={pending}>Cancel</Button><Button type="submit" form="gst-report-upload" loading={pending}>{pending ? "Reading report…" : "Upload"}</Button></>}
      >
        <form id="gst-report-upload" onSubmit={submit} className="space-y-4" noValidate>
          {error ? <Alert tone="danger">{error.map((m, i) => <div key={i}>{m}</div>)}</Alert> : null}
          <Field label="Client / label" htmlFor="gst-report-label" hint="Optional. Helps you find the report later, e.g. the client's business name.">
            <Input id="gst-report-label" maxLength={200} value={label} onChange={(e) => setLabel(e.target.value)} disabled={pending} />
          </Field>
          <Field label="Excel file" htmlFor="gst-report-file" hint={file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "Up to 40 MB."}>
            <input
              id="gst-report-file"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              required
              disabled={pending}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-muted file:mr-3 file:h-10 file:cursor-pointer file:rounded-md file:border file:border-border file:bg-white file:px-4 file:text-sm file:font-medium file:text-foreground hover:file:bg-slate-50"
            />
          </Field>
          {pending ? <p className="text-xs text-muted">Large reports take a few seconds to read.</p> : null}
        </form>
      </Dialog>
    </>
  );
}
