"use client";

import type { GstinReportSection, GstSalesReportDetail, GstStateTotals, GstTaxTotals } from "@roy/types";
import { Download, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/api/client";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMinor } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, Stat } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Alert, EmptyState, PageHeader } from "@/components/ui/feedback";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { formatPeriod, rupees } from "./format";

type Tab = "sales" | "returns" | "net";
type Sort = "state" | "tax";

const TABS: { id: Tab; label: string }[] = [
  { id: "sales", label: "Sales" },
  { id: "returns", label: "Returns" },
  { id: "net", label: "Net (sales − returns)" },
];

function subtract(a: GstTaxTotals, b: GstTaxTotals): GstTaxTotals {
  return {
    lines: a.lines + b.lines,
    quantity: a.quantity - b.quantity,
    taxableMinor: a.taxableMinor - b.taxableMinor,
    igstMinor: a.igstMinor - b.igstMinor,
    cgstMinor: a.cgstMinor - b.cgstMinor,
    sgstMinor: a.sgstMinor - b.sgstMinor,
    cessMinor: a.cessMinor - b.cessMinor,
    totalTaxMinor: a.totalTaxMinor - b.totalTaxMinor,
  };
}

const pick = (s: { sales: GstTaxTotals; returns: GstTaxTotals }, tab: Tab) => (tab === "net" ? subtract(s.sales, s.returns) : s[tab]);

export function ReportView({ report }: { report: GstSalesReportDetail }) {
  const [gstin, setGstin] = useState(report.sections[0]?.gstin ?? "");
  const [tab, setTab] = useState<Tab>("sales");
  const [sort, setSort] = useState<Sort>("state");
  const [deleting, setDeleting] = useState(false);
  const section = report.sections.find((s) => s.gstin === gstin) ?? report.sections[0]!;
  const title = report.label ?? report.fileName;

  return (
    <div className="mt-4">
      <PageHeader
        title={title}
        description={`${formatPeriod(report.periodFrom, report.periodTo)} · Flipkart Sales Report · ${report.rowCount.toLocaleString("en-IN")} lines`}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => downloadCsv(report, section)}><Download className="size-4" aria-hidden />CSV</Button>
            <Button variant="secondary" onClick={() => setDeleting(true)} aria-label="Delete report"><Trash2 className="size-4" aria-hidden /><span className="hidden sm:inline">Delete</span></Button>
          </div>
        }
      />

      <p className="-mt-2 mb-5 text-xs text-muted">
        {report.label ? <>File {report.fileName} · </> : null}Uploaded {formatDateTime(report.createdAt)}
        {report.createdBy ? <> by {report.createdBy.fullName}</> : null}
      </p>

      {report.sections.length > 1 ? (
        <div className="mb-5">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Seller GSTIN</p>
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Seller GSTIN">
            {report.sections.map((s) => (
              <button
                key={s.gstin}
                type="button"
                role="tab"
                aria-selected={s.gstin === section.gstin}
                onClick={() => setGstin(s.gstin)}
                className={cn(
                  "rounded-md border px-3 py-2 text-left text-sm transition-colors",
                  s.gstin === section.gstin ? "border-slate-900 bg-slate-900 text-white" : "border-border bg-white hover:bg-slate-50",
                )}
              >
                <span className="font-mono text-xs">{s.gstin}</span>
                <span className={cn("block text-xs", s.gstin === section.gstin ? "text-slate-300" : "text-muted")}>
                  {s.gstinState ?? "Unknown state"} · {(s.sales.lines + s.returns.lines).toLocaleString("en-IN")} lines
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="mb-5 text-sm">
          Seller GSTIN <span className="font-mono">{section.gstin}</span>
          {section.gstinState ? <span className="text-muted"> · {section.gstinState}</span> : null}
        </p>
      )}

      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <Stat label="GST on sales" value={formatMinor(section.sales.totalTaxMinor)} hint={`Taxable ${formatMinor(section.sales.taxableMinor)} · ${section.sales.lines.toLocaleString("en-IN")} lines`} />
        <Stat label="GST on returns" value={formatMinor(section.returns.totalTaxMinor)} hint={`Taxable ${formatMinor(section.returns.taxableMinor)} · ${section.returns.lines.toLocaleString("en-IN")} lines`} />
        <Stat label="Net GST" value={formatMinor(section.sales.totalTaxMinor - section.returns.totalTaxMinor)} hint={`Net taxable ${formatMinor(section.sales.taxableMinor - section.returns.taxableMinor)}`} />
      </div>

      {report.skipped.length ? (
        <Alert tone="warning" className="mb-4">
          Some lines were not counted because they are neither a sale nor a return:{" "}
          {report.skipped.map((s) => `${s.reason} (${s.count})`).join(", ")}.
        </Alert>
      ) : null}

      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-border px-4 pt-3 sm:flex-row sm:items-end sm:justify-between md:px-5">
          <div className="-mb-px flex gap-1 overflow-x-auto" role="tablist" aria-label="Sales or returns">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                  tab === t.id ? "border-slate-900 text-foreground" : "border-transparent text-muted hover:text-foreground",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <label className="mb-2 flex items-center gap-2 text-xs text-muted">
            Sort
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-8 rounded-md border border-border bg-white px-2 text-xs text-foreground">
              <option value="state">State A–Z</option>
              <option value="tax">Highest GST first</option>
            </select>
          </label>
        </div>
        {tab === "returns" ? <ReturnsNote section={section} /> : null}
        <StateTable section={section} tab={tab} sort={sort} />
      </Card>

      <p className="mt-4 text-xs text-muted">
        States are the customer&apos;s delivery state (place of supply). Returns include cancellations, less returns that were later cancelled.
        Cash-back credit and debit notes (the report&apos;s &ldquo;Cash Back Report&rdquo; sheet) are not included.
      </p>

      <DeleteDialog id={report.id} title={title} open={deleting} onClose={() => setDeleting(false)} />
    </div>
  );
}

function ReturnsNote({ section }: { section: GstinReportSection }) {
  if (!section.returnBreakdown.length) return null;
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border bg-slate-50/60 px-4 py-2.5 text-xs text-muted md:px-5">
      {section.returnBreakdown.map((b) => (
        <span key={b.subType}>
          {b.subType}: <span className="tabular-nums text-foreground">{b.totals.lines.toLocaleString("en-IN")}</span> lines, GST{" "}
          <span className="tabular-nums text-foreground">{formatMinor(Math.abs(b.totals.totalTaxMinor))}</span>
          {b.totals.totalTaxMinor > 0 ? " (added back)" : ""}
        </span>
      ))}
    </div>
  );
}

function StateTable({ section, tab, sort }: { section: GstinReportSection; tab: Tab; sort: Sort }) {
  const rows = useMemo(() => {
    const list = section.states
      .filter((s) => (tab === "net" ? s.sales.lines + s.returns.lines > 0 : s[tab].lines > 0))
      .map((s) => ({ s, t: pick(s, tab) }));
    if (sort === "tax") list.sort((a, b) => b.t.totalTaxMinor - a.t.totalTaxMinor);
    return list;
  }, [section, tab, sort]);
  const total = pick(section, tab);
  const showCess = section.states.some((s) => s.sales.cessMinor !== 0 || s.returns.cessMinor !== 0);

  if (!rows.length) {
    return <EmptyState title={tab === "returns" ? "No returns" : "No sales"} description="This report has no lines of this kind for the selected GSTIN." />;
  }

  return (
    <Table>
      <THead>
        <tr>
          <TH>State</TH>
          <TH className="text-right">Lines</TH>
          <TH className="text-right">Taxable value</TH>
          <TH className="text-right">IGST</TH>
          <TH className="text-right">CGST</TH>
          <TH className="text-right">SGST / UTGST</TH>
          {showCess ? <TH className="text-right">Cess</TH> : null}
          <TH className="text-right">Total GST</TH>
        </tr>
      </THead>
      <TBody>
        {rows.map(({ s, t }) => (
          <StateRow key={s.state} state={s} totals={t} showCess={showCess} />
        ))}
      </TBody>
      <tfoot className="border-t-2 border-border bg-slate-50 font-semibold">
        <tr>
          <TD>Total ({rows.length} {rows.length === 1 ? "state" : "states"})</TD>
          <TD className="text-right tabular-nums">{total.lines.toLocaleString("en-IN")}</TD>
          <Amount minor={total.taxableMinor} />
          <Amount minor={total.igstMinor} />
          <Amount minor={total.cgstMinor} />
          <Amount minor={total.sgstMinor} />
          {showCess ? <Amount minor={total.cessMinor} /> : null}
          <Amount minor={total.totalTaxMinor} />
        </tr>
      </tfoot>
    </Table>
  );
}

function StateRow({ state, totals, showCess }: { state: GstStateTotals; totals: GstTaxTotals; showCess: boolean }) {
  return (
    <TR>
      <TD className="whitespace-nowrap">
        {state.state}
        {state.stateCode ? <span className="ml-1.5 text-xs text-muted">({state.stateCode})</span> : null}
      </TD>
      <TD className="text-right tabular-nums">{totals.lines.toLocaleString("en-IN")}</TD>
      <Amount minor={totals.taxableMinor} />
      <Amount minor={totals.igstMinor} />
      <Amount minor={totals.cgstMinor} />
      <Amount minor={totals.sgstMinor} />
      {showCess ? <Amount minor={totals.cessMinor} /> : null}
      <Amount minor={totals.totalTaxMinor} strong />
    </TR>
  );
}

function Amount({ minor, strong }: { minor: number; strong?: boolean }) {
  return (
    <TD className={cn("whitespace-nowrap text-right tabular-nums", minor === 0 && "text-slate-400", strong && "font-medium", minor < 0 && "text-danger")}>
      {rupees(minor)}
    </TD>
  );
}

function downloadCsv(report: GstSalesReportDetail, section: GstinReportSection) {
  const r = (m: number) => (m / 100).toFixed(2);
  const cols = (t: GstTaxTotals) => [t.lines, r(t.taxableMinor), r(t.igstMinor), r(t.cgstMinor), r(t.sgstMinor), r(t.cessMinor), r(t.totalTaxMinor)];
  const head = ["Lines", "Taxable value", "IGST", "CGST", "SGST/UTGST", "Cess", "Total GST"];
  const lines: (string | number)[][] = [
    ["State", "State code", ...head.map((h) => `Sales ${h}`), ...head.map((h) => `Returns ${h}`), "Net taxable value", "Net GST"],
    ...section.states.map((s) => [s.state, s.stateCode ?? "", ...cols(s.sales), ...cols(s.returns), r(s.sales.taxableMinor - s.returns.taxableMinor), r(s.sales.totalTaxMinor - s.returns.totalTaxMinor)]),
    ["Total", "", ...cols(section.sales), ...cols(section.returns), r(section.sales.taxableMinor - section.returns.taxableMinor), r(section.sales.totalTaxMinor - section.returns.totalTaxMinor)],
  ];
  const esc = (v: string | number) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const csv = lines.map((l) => l.map(esc).join(",")).join("\r\n");
  const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const base = (report.label ?? report.fileName.replace(/\.xlsx$/i, "")).replace(/[^\w.-]+/g, "_").slice(0, 60);
  a.href = url;
  a.download = `gst-statewise_${base}_${section.gstin}_${report.periodFrom ?? "report"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function DeleteDialog({ id, title, open, onClose }: { id: string; title: string; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  async function confirm() {
    setPending(true);
    try {
      await api(`/gst-reports/${id}`, { method: "DELETE" });
      toast("success", "Report deleted");
      router.push("/admin/gst-reports");
      router.refresh();
    } catch (err) {
      toast("danger", err instanceof Error ? err.message : "Could not delete");
      setPending(false);
    }
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Delete this report?"
      description={`“${title}” and its state-wise totals will be removed. You can upload the file again later.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={confirm} loading={pending}>Delete</Button></>}
    >
      <p className="text-sm text-muted">The deletion is recorded in the audit log.</p>
    </Dialog>
  );
}
