import { createHash } from "node:crypto";
import { Resend } from "resend";


export async function sendCustomerBillEmail(sessionId, payload) {
    if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
        const error = new Error("Bill email service is not configured.");
        error.statusCode = 503;
        throw error;
    }
    const resend = new Resend(process.env.RESEND_API_KEY);
    const digest = createHash("sha256").update(sessionId).digest("hex");
    const { data, error } = await resend.emails.send(payload, { idempotencyKey: `customer-bill/${digest}` });
    if (error || !data?.id) {
        console.error("[bill-e-customer] Email provider rejected request:", error?.name || "missing_message_id");
        const failure = new Error("Could not send your bill. Please try again shortly.");
        failure.statusCode = 502;
        throw failure;
    }
    return data.id;
}
