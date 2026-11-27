import { createHash } from "node:crypto";
import { sendEmail } from "./mail.service.js";

export function sendCustomerBillEmail(sessionId, payload) {
    const digest = createHash("sha256").update(sessionId).digest("hex");
    return sendEmail(payload, `customer-bill/${digest}`);
}
