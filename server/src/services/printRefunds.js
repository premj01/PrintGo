import prisma from "../config/prisma.js";
import { initiateRefund } from "./razorpay.service.js";
import { summarizeSections } from "./printSections.js";
import { pendingS3PrintJobs } from "../state/runtimeStore.js";

const payments = prisma.noAuthUser;

export async function applyRefundResult(refund) {
    const { id, payment_id, amount, status } = refund;
    if (!id || !payment_id || !Number.isSafeInteger(amount) || amount <= 0 ||
        !["pending", "processed", "failed"].includes(status)) return;
    const record = await payments.findFirst({ where: { razorpayPaymentId: payment_id,
        refundAmount: amount / 100, OR: [{ refundId: id }, { id: refund.notes?.recordId || "", refundId: null }] } });
    if (!record) return;
    await payments.updateMany({
        where: { id: record.id, refundStatus: { in: ["requested", "needs-review", "pending"] },
            OR: [{ refundId: id }, { refundId: null }] },
        data: { refundId: id, refundStatus: status, refundTimestamp: record.refundTimestamp || new Date(),
            ...(status === "processed" && { paymentStatus: amount === Math.round(record.paymentAmount * 100)
                ? "refunded" : "partially_refunded" }),
            ...(status === "failed" && { paymentStatus: "success" }) },
    });
}

function settlement(record, reason) {
    const total = Math.round(record.paymentAmount * 100);
    if (!Number.isSafeInteger(total) || total <= 0) return;
    if (reason === "support-admin") return { amount: total, data: {} };
    if (record.isPrinted || ["success", "print-completed"].includes(record.printStatus)) return;
    const config = record.fileConfig || {};
    const failed = ["failed", "print-failed"].includes(record.printStatus);
    const expired = reason === "session-ended";
    // A browser can request a check early. Enforce the waiting period on the server.
    const stalled = reason === "poll-limit" && Date.now() - record.updatedAt.getTime() >= 70000;
    const beforeDispatch = record.printStatus === "pending" &&
        (!record.isPrintStarted || config.awaitingDispatch === true);
    const abandon = expired || (beforeDispatch && (stalled || record.kioskDownloadStatus === "failed"));
    if (config.sections?.length) {
        const outcomesKnown = config.sections.every(part => ["completed", "failed"].includes(part.status));
        if (!config.finished && !abandon && !failed && !(reason === "poll-limit" && outcomesKnown)) return;
        const sections = config.sections.map(part => !config.finished && (abandon || failed) && part.status !== "completed"
            ? { ...part, status: "failed" } : part);
        if (sections.some(part => !Number.isSafeInteger(part.amount) || part.amount <= 0) ||
            sections.reduce((sum, part) => sum + part.amount, 0) !== total) return;
        return { amount: sections.reduce((sum, part) => sum + (part.status === "failed" ? part.amount : 0), 0),
            data: { printStatus: summarizeSections(sections), fileConfig: { ...config, sections, finished: true } } };
    }
    if (failed || abandon) return { amount: total, data: { printStatus: "failed" } };
}

// Claim one upload against its exact DB version before contacting Razorpay.
export async function reconcilePrint(recordId, reason, approval) {
    while (true) {
        const record = await payments.findUnique({ where: { id: recordId } });
        if (!record || record.paymentStatus !== "success" || !record.razorpayPaymentId ||
            record.refundStatus || record.refundId) return record;
        if (reason === "support-admin" && approval?.amount !== record.paymentAmount) return record;
        const plan = settlement(record, reason);
        if (!plan?.amount) return record;
        const changed = await payments.updateMany({
            where: { id: record.id, updatedAt: record.updatedAt, isPrinted: record.isPrinted, paymentStatus: "success",
                refundStatus: null, refundId: null, printStatus: record.printStatus, isPrintStarted: record.isPrintStarted,
                ...(record.fileConfig && { fileConfig: { equals: record.fileConfig } }) },
            data: { ...plan.data, refundAmount: plan.amount / 100, refundStatus: "requested", refundTimestamp: new Date() },
        });
        if (!changed.count) continue;
        const pending = pendingS3PrintJobs[record.userSessionNumber];
        if (pending?.recordId === record.id) delete pendingS3PrintJobs[record.userSessionNumber];
        try {
            const notes = { recordId: record.id, sessionId: record.userSessionNumber, reason,
                ...(approval && { ticketId: approval.ticketId, adminId: approval.adminId }) };
            const refund = await initiateRefund(record.razorpayPaymentId, plan.amount, notes);
            await applyRefundResult({ payment_id: record.razorpayPaymentId, amount: plan.amount, notes, ...refund });
        } catch (error) {
            // A timeout can follow an accepted transfer. A signed webhook can still settle it.
            console.error("Print refund needs review", record.id, error.message);
            await payments.updateMany({ where: { id: record.id, refundStatus: "requested" }, data: { refundStatus: "needs-review" } });
        }
        return payments.findUnique({ where: { id: record.id } });
    }
}

export async function endPrintSession(sessionId, kioskId) {
    if (!sessionId) return;
    delete pendingS3PrintJobs[sessionId];
    const rows = await payments.findMany({ where: { userSessionNumber: sessionId, kioskId,
        paymentStatus: "success", isPrinted: false, refundStatus: null }, select: { id: true } });
    await Promise.all(rows.map(row => reconcilePrint(row.id, "session-ended")));
}
