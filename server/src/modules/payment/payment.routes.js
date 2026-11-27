import crypto from "node:crypto";
import { applyRefundResult, reconcilePrint } from "../../services/printRefunds.js";
import { sectionStatus } from "../../services/sectionResults.js";
/**
 * Payment Routes (Razorpay)
 * ─────────────────────────
 * POST /create-order   → Create a Razorpay order for the print job
 * POST /verify-payment → Verify payment signature & mark as paid
 * POST /refund         → Reconcile the authenticated session against saved print results
 * POST /webhook        → Receive signed payment and refund updates
 */

import { buildSections } from "../../services/printSections.js";
import { createBillingSnapshot } from "../../services/customerBill.js";
import express from "express";
import { requireUserAuth } from "../../middleware/userAuth.middleware.js";
import {
    createOrder,
    verifyPaymentSignature,
} from "../../services/razorpay.service.js";
import {
    pendingS3PrintJobs, s3UploadRecords, userSessionIdWithKioskId,
} from "../../state/runtimeStore.js";
import prisma from "../../config/prisma.js";

const router = express.Router();

// ═══════════════════════════════════════════════════════════════════════════════
// POST /create-order — Create a Razorpay order for the current session
// ═══════════════════════════════════════════════════════════════════════════════
router.post("/create-order", requireUserAuth, async (req, res) => {
    try {
        const sessionId = req.userSessionNumber;
        const { amount } = req.body; // amount in Rs (e.g. 5)

        console.log(`\n💳 [payment/create-order] Request received`);
        console.log(`   ├─ sessionId : ${sessionId}`);
        console.log(`   └─ amount    : Rs ${amount}`);

        if (!sessionId) {
            return res.status(401).json({ success: false, message: "Invalid session" });
        }

        if (!amount || amount <= 0) {
            return res.status(400).json({ success: false, message: "Invalid amount" });
        }

        const fileKey = req.body.fileKey || pendingS3PrintJobs[sessionId]?.fileKey;
        const file = fileKey && s3UploadRecords[fileKey];
        if (fileKey && (!file || file.sessionId !== sessionId)) return res.status(409).json({ success: false, message: "Upload does not match this session." });
        if (file?.metadata?.bwPageCount !== undefined) {
            const sections = buildSections(file.metadata);
            if (Math.round(amount * 100) !== sections.reduce((sum, part) => sum + part.amount, 0)) {
                return res.status(400).json({ success: false, message: "Payment amount does not match the merged PDF." });
            }
            if (pendingS3PrintJobs[sessionId]?.supportsSections === false) {
                return res.status(409).json({ success: false, message: "This kiosk needs the section printing update before taking payment." });
            }
        }
        const amountInPaise = Math.round(amount * 100);

        // Razorpay receipt max length is 56 chars — use truncated sessionId + short timestamp
        const shortReceipt = `rcpt_${sessionId.substring(0, 36)}_${Date.now().toString(36)}`;

        const upload = await prisma.noAuthUser.findFirst({
            where: { id: file?.recordId, userSessionNumber: sessionId, isPrintStarted: false, paymentStatus: { in: ["pending", "failed", "order_created"] } },
            orderBy: { createdAt: "desc" },
        });
        if (!upload) return res.status(409).json({ success: false, message: "No prepared upload for payment." });
        if (upload.paymentStatus === "order_created" && upload.razorpayOrderId) {
            if (Math.round(upload.paymentAmount * 100) !== amountInPaise) {
                return res.status(409).json({ success: false, message: "Existing order has a different amount." });
            }
            return res.json({ success: true, orderId: upload.razorpayOrderId, amount: amountInPaise,
                currency: "INR", keyId: process.env.RAZORPAY_KEY_ID });
        }
        const order = await createOrder(amountInPaise, shortReceipt, {
            sessionId,
        });

        const saved = await prisma.noAuthUser.updateMany({
            where: { id: upload.id, paymentStatus: upload.paymentStatus, razorpayOrderId: upload.razorpayOrderId },
            data: {
                razorpayOrderId: order.id,
                paymentAmount: amount,
                paymentMethod: "Razorpay",
                paymentStatus: "order_created",
                ...(file?.metadata?.bwPageCount !== undefined && {
                    fileConfig: { ...upload.fileConfig, billing: createBillingSnapshot(file.metadata) },
                }),
            },
        });

        if (!saved.count) return res.status(409).json({ success: false, message: "Payment order changed. Please retry." });

        return res.json({
            success: true,
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: process.env.RAZORPAY_KEY_ID,
        });
    } catch (err) {
        console.error("❌ [payment/create-order] Error:", err?.message || err?.description || JSON.stringify(err) || String(err));
        return res.status(500).json({ success: false, message: "Failed to create payment order" });
    }
});

// ═══════════════════════════════════════════════════════════════════════════════
// POST /verify-payment — Verify Razorpay signature & update payment status
// ═══════════════════════════════════════════════════════════════════════════════
router.post("/verify-payment", requireUserAuth, async (req, res) => {
    try {
        const sessionId = req.userSessionNumber;
        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
        } = req.body;

        console.log(`\n🔐 [payment/verify-payment] Request received`);
        console.log(`   ├─ sessionId         : ${sessionId}`);
        console.log(`   ├─ razorpay_order_id  : ${razorpay_order_id}`);
        console.log(`   └─ razorpay_payment_id: ${razorpay_payment_id}`);

        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.status(400).json({ success: false, message: "Missing payment verification fields" });
        }

        const isValid = verifyPaymentSignature(
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        );

        if (!isValid) {
            return res.status(400).json({
                success: false,
                message: "Payment verification failed. Invalid signature.",
            });
        }

        // Persist the verified payment before the client can request printing.
        const verified = await prisma.noAuthUser.updateMany({
            where: { userSessionNumber: sessionId, razorpayOrderId: razorpay_order_id, paymentStatus: "order_created" },
            data: {
                paymentStatus: "success",
                razorpayPaymentId: razorpay_payment_id,
                razorpaySignature: razorpay_signature,
                transactionId: razorpay_payment_id,
                paymentTimestamp: new Date(),
            },
        });
        if (!verified.count) {
            const existing = await prisma.noAuthUser.findFirst({ where: { userSessionNumber: sessionId,
                razorpayOrderId: razorpay_order_id, razorpayPaymentId: razorpay_payment_id,
                paymentStatus: { in: ["success", "refunded", "partially_refunded"] } } });
            if (!existing) return res.status(409).json({ success: false, message: "Payment order does not match this session." });
        }

        await settleClosedOrder(razorpay_order_id);
        return res.json({
            success: true,
            message: "Payment verified successfully",
            paymentId: razorpay_payment_id,
        });
    } catch (err) {
        console.error("❌ [payment/verify-payment] Error:", err?.message || err?.description || String(err));
        return res.status(500).json({ success: false, message: "Payment verification failed" });
    }
});

async function settleClosedOrder(orderId) {
    const record = await prisma.noAuthUser.findFirst({ where: { razorpayOrderId: orderId } });
    if (record && !userSessionIdWithKioskId[record.userSessionNumber]) {
        await reconcilePrint(record.id, "session-ended");
    }
}

router.post("/refund", requireUserAuth, async (req, res) => {
    const record = await prisma.noAuthUser.findFirst({ where: { userSessionNumber: req.userSessionNumber,
        ...(req.body?.paymentId && { razorpayPaymentId: req.body.paymentId }) }, orderBy: { createdAt: "desc" } });
    if (!record) return res.status(404).json({ message: "Print job not found" });
    const latest = await reconcilePrint(record.id, userSessionIdWithKioskId[req.userSessionNumber] ? "poll-limit" : "session-ended");
    return res.json({ sessionId: req.userSessionNumber, ...sectionStatus(latest) });
});

router.post("/webhook", async (req, res) => {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret) return res.sendStatus(503);
    const signature = req.get("x-razorpay-signature") || "";
    if (!Buffer.isBuffer(req.body) || !/^[a-f0-9]{64}$/i.test(signature)) return res.sendStatus(400);
    const expected = crypto.createHmac("sha256", secret).update(req.body).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"))) return res.sendStatus(401);
    const { event, payload } = JSON.parse(req.body.toString("utf8"));
    if (["refund.created", "refund.processed", "refund.failed"].includes(event)) {
        await applyRefundResult(payload.refund.entity);
    } else if (event === "payment.captured") {
        const payment = payload.payment.entity;
        if (payment.order_id && payment.id && payment.currency === "INR" && payment.status === "captured") {
            await prisma.noAuthUser.updateMany({
                where: { razorpayOrderId: payment.order_id, paymentAmount: payment.amount / 100,
                    paymentStatus: { in: ["order_created", "failed"] } },
                data: { paymentStatus: "success", razorpayPaymentId: payment.id,
                    transactionId: payment.id, paymentTimestamp: new Date() },
            });
            // Checkout knows the gateway; the signed capture identifies the funding method.
            const methods = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet",
                emi: "EMI", paylater: "Pay later", bank_transfer: "Bank transfer" };
            if (Object.hasOwn(methods, payment.method)) {
                await prisma.noAuthUser.updateMany({
                    where: { razorpayOrderId: payment.order_id, razorpayPaymentId: payment.id, paymentMethod: "Razorpay" },
                    data: { paymentMethod: methods[payment.method] },
                });
            }
            await settleClosedOrder(payment.order_id);
        }
    }
    return res.sendStatus(200);
});

export default router;
