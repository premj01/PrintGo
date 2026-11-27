import { sendEmail } from "../../services/mail.service.js";
import express from "express";
import mongoose from "mongoose";
import Ticket, { categories, statuses } from "../../models/supportTicket.model.js";
import Admin from "../../models/admin.model.js";
import prisma from "../../config/prisma.js";
import { reconcilePrint } from "../../services/printRefunds.js";
import { validEmail } from "./support.routes.js";

const router = express.Router();
const records = prisma.noAuthUser;
const omit = { razorpaySignature: true };

router.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!mongoose.isObjectIdOrHexString(req.user?.id) || !["superadmin", "service_person"].includes(req.user.role)) {
        return res.sendStatus(403);
    }
    const admin = await Admin.findOne({ _id: req.user.id, isActive: true }).select("role");
    if (!admin) return res.sendStatus(403);
    req.adminRole = admin.role;
    next();
});
router.get("/", async (req, res) => {
    const { category, status } = req.query;
    const page = Number(req.query.page || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || (category && !categories.includes(category)) ||
        (status && !statuses.includes(status))) return res.status(400).json({ message: "Invalid filters or page." });
    const filter = { ...(category && { category }), ...(status && { status }) };
    const [tickets, total] = await Promise.all([
        Ticket.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * 15).limit(15)
            .select("category status email createdAt").lean(), Ticket.countDocuments(filter),
    ]);
    res.json({ tickets, total, page, pages: Math.max(1, Math.ceil(total / 15)) });
});

router.param("id", async (req, res, next, id) => {
    if (!mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404);
    const ticket = await Ticket.findById(id).lean();
    if (!ticket) return res.sendStatus(404);
    req.ticket = ticket;
    next();
});
router.get("/:id", async (req, res) => {
    const session = await records.findMany({ where: { userSessionNumber: req.ticket.sessionId }, omit, orderBy: { createdAt: "asc" } });
    res.json({ ticket: req.ticket, session });
});
router.patch("/:id", async (req, res) => {
    const { category, status, notes, email, message } = req.body || {};
    if (Object.keys(req.body || {}).some(key => !["category", "status", "notes", "email", "message", "version"].includes(key)) ||
        !Number.isSafeInteger(req.body?.version) || !statuses.includes(status) || !categories.includes(category) || !validEmail(email) ||
        typeof message !== "string" || !message.trim() || message.length > 4000 || typeof notes !== "string" || notes.length > 4000) {
        return res.status(400).json({ message: "Invalid ticket changes." });
    }
    const ticket = await Ticket.findOneAndUpdate({ _id: req.ticket._id, __v: req.body.version ?? -1 }, {
        $set: { category, status, notes, email, message: message.trim() }, $inc: { __v: 1 },
    }, { new: true, runValidators: true });
    if (!ticket) return res.status(409).json({ message: "This ticket changed. Reopen it to see the latest details." });
    res.json(ticket);
});

router.patch("/:id/session/:record", async (req, res) => {
    const { fileName, paymentMethod, version } = req.body || {};
    if (Object.keys(req.body || {}).some(key => !["fileName", "paymentMethod", "version"].includes(key)) ||
        ![fileName, paymentMethod].every(v => v === null || (typeof v === "string" && v.trim().length && v.length <= 255)) ||
        typeof version !== "string" || !Number.isFinite(Date.parse(version))) {
        return res.status(400).json({ message: "Invalid session changes." });
    }
    const changed = await records.updateMany({ where: { id: req.params.record, userSessionNumber: req.ticket.sessionId,
        updatedAt: new Date(version) }, data: { fileName, paymentMethod } });
    if (!changed.count) return res.status(409).json({ message: "Session record changed or unavailable. Reopen the ticket." });
    res.json({ success: true });
});

router.post("/:id/replies", async (req, res) => {
    const { requestId, message, version } = req.body || {};
    if (typeof requestId !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestId) ||
        typeof message !== "string" || !message.trim() || message.length > 4000 || !Number.isSafeInteger(version)) {
        return res.status(400).json({ message: "Enter a message of up to 4,000 characters." });
    }
    const ticket = req.ticket;
    const existingReply = t => t?.replies?.find(r => r.requestId === requestId);
    let reply = existingReply(ticket);
    if (!reply) {
        if (ticket.__v !== version) return res.status(409).json({ message: "The ticket changed. Refresh before sending." });
        if (!process.env.RESEND_FROM_EMAIL || !process.env.RESEND_API_KEY) return res.status(503).json({ message: "Email service is not configured." });
        const draft = { requestId, message: message.trim(), recipient: ticket.email, sender: process.env.RESEND_FROM_EMAIL,
            ticketStatus: ticket.status, operatorId: req.user.id, createdAt: new Date() };
        const saved = await Ticket.findOneAndUpdate({ _id: ticket._id, __v: version, "replies.requestId": { $ne: requestId } },
            { $push: { replies: draft } }, { new: true });
        reply = existingReply(saved || await Ticket.findById(ticket._id).lean());
    }
    if (!reply || reply.message !== message.trim()) return res.status(409).json({ message: "This draft changed. Refresh before sending." });
    if (reply.providerId) return res.json({ sentAt: reply.sentAt });
    if (reply.recipient !== ticket.email || reply.ticketStatus !== ticket.status ||
        Date.now() - new Date(reply.createdAt).getTime() >= 23 * 3600000) {
        return res.status(409).json({ message: "This reply can no longer be retried. Check its delivery before composing another." });
    }
    try {
        const providerId = await sendEmail({ from: reply.sender, to: [reply.recipient],
            subject: `PrintGo support · Ticket ${ticket._id}`,
            text: `${reply.message}\n\nTicket: ${ticket._id}\nStatus: ${reply.ticketStatus}\nPrintGo Support`,
        }, `ticket-reply/${ticket._id}/${requestId}`);
        const sentAt = new Date();
        await Ticket.updateOne({ _id: ticket._id, "replies.requestId": requestId },
            { $set: { "replies.$.sentAt": sentAt, "replies.$.providerId": providerId } });
        res.json({ sentAt });
    } catch (error) {
        res.status(error.statusCode || 502).json({ message: "Email submission is unconfirmed. Retry this reply to check or finish sending." });
    }
});

router.post("/:id/refund", async (req, res) => {
    if (req.adminRole !== "superadmin") return res.sendStatus(403);
    const record = await records.findFirst({ where: { id: req.ticket.recordId, userSessionNumber: req.ticket.sessionId } });
    if (!record || !record.razorpayPaymentId || record.paymentStatus !== "success" || record.refundStatus || record.refundId ||
        !record.paymentAmount || req.body?.confirmAmount !== record.paymentAmount) {
        return res.status(409).json({ message: "This payment has changed or already has a refund. Reopen the ticket." });
    }
    const latest = await reconcilePrint(record.id, "support-admin", { amount: record.paymentAmount, ticketId: String(req.ticket._id), adminId: req.user.id });
    if (!latest?.refundStatus) return res.status(409).json({ message: "Payment is no longer eligible for this refund." });
    res.json({ refundStatus: latest.refundStatus, refundId: latest.refundId });
});
export default router;
