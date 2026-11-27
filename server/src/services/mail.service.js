import { Resend } from "resend";

export async function sendEmail(payload, idempotencyKey) {
    if (!process.env.RESEND_API_KEY || !payload.from) {
        throw Object.assign(new Error("Email service is not configured."), { statusCode: 503 });
    }
    const resend = new Resend(process.env.RESEND_API_KEY);
    const { data, error } = await resend.emails.send(payload, { idempotencyKey });
    if (error || !data?.id) {
        console.error("Email provider rejected request:", error?.name || "missing_message_id");
        throw Object.assign(new Error("Email submission could not be confirmed. Please retry."), { statusCode: 502 });
    }
    return data.id;
}
