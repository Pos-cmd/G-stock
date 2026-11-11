import type { AppRouter } from "@G-stock/api/routers/index";
import type { InferRouterOutputs } from "@orpc/server";

type Outputs = InferRouterOutputs<AppRouter>;

export type ProductRow = Outputs["products"]["list"][number];
export type ProductDetail = Outputs["products"]["get"];
export type StockLot = Outputs["stock"]["lots"]["list"][number];
export type StockMovementRow = Outputs["stock"]["movements"]["list"]["items"][number];
export type SupplierRow = Outputs["suppliers"]["list"][number];
export type SupplierDetail = Outputs["suppliers"]["get"];
export type PurchaseOrderRow = Outputs["purchases"]["list"][number];
export type PurchaseOrderDetail = Outputs["purchases"]["get"];
export type PurchaseOrderItemRow = PurchaseOrderDetail["items"][number];
export type CustomerRow = Outputs["customers"]["list"][number];
export type CustomerDetail = Outputs["customers"]["get"];
export type SaleRow = Outputs["sales"]["list"]["items"][number];
export type SaleDetail = Outputs["sales"]["get"];
export type ProductSalesRow = Outputs["sales"]["productSummary"][number];
export type PaymentRow = Outputs["payments"]["list"][number];
export type PaymentLedger = Outputs["payments"]["ledger"];
export type PaymentLedgerDay = PaymentLedger["days"][number];
export type Cashbook = Outputs["payments"]["cashbook"];
export type CashbookEntry = Cashbook["entries"][number];
export type CashbookPeriod = Cashbook["periods"][number];
export type SimulationRow = Outputs["simulations"]["list"][number];
export type SimulationDetail = Outputs["simulations"]["get"];
export type DocumentRow = Outputs["documents"]["list"][number];
export type ComparisonData = Outputs["comparison"]["get"];
