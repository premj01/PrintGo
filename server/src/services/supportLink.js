import { createHmac, timingSafeEqual } from "node:crypto";

function signature(session, record) {
    return createHmac("sha256", process.env.SUPPORT_LINK_SECRET || process.env.JWT_SECRET)
        .update(JSON.stringify(["receipt-support-v1", session, record])).digest("hex");
}

export function receiptSupportLink(record) {
    const origin = process.env.FRONTEND_URL || (process.env.NODE_ENV !== "production" && "http://localhost:5173");
    if (!origin) throw new Error("Configure FRONTEND_URL for links in customer receipts.");
    const url = new URL("/support/", origin);
    url.searchParams.set("id", record.userSessionNumber);
    url.searchParams.set("receipt", record.id);
    url.searchParams.set("key", signature(record.userSessionNumber, record.id));
    return url.toString();
}

export function validSupportLink({ id, receipt, key }) {
    return typeof id === "string" && id.length > 0 && id.length <= 200 &&
        typeof receipt === "string" && receipt.length > 0 && receipt.length <= 100 &&
        typeof key === "string" && /^[0-9a-f]{64}$/.test(key) &&
        timingSafeEqual(Buffer.from(key, "hex"), Buffer.from(signature(id, receipt), "hex"));
}
