-- CreateTable
CREATE TABLE "gst_sales_reports" (
    "id" UUID NOT NULL,
    "label" TEXT,
    "fileName" TEXT NOT NULL,
    "fileSizeBytes" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "sheetName" TEXT NOT NULL,
    "periodFrom" DATE,
    "periodTo" DATE,
    "gstins" TEXT[],
    "rowCount" INTEGER NOT NULL,
    "skippedRows" INTEGER NOT NULL,
    "salesTaxMinor" BIGINT NOT NULL,
    "returnsTaxMinor" BIGINT NOT NULL,
    "summary" JSONB NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "gst_sales_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "gst_sales_reports_createdAt_idx" ON "gst_sales_reports"("createdAt");

-- CreateIndex
CREATE INDEX "gst_sales_reports_label_idx" ON "gst_sales_reports"("label");
