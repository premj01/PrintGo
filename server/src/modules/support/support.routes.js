import express from "express";
import prisma from "../../config/prisma.js";
import { validSupportLink } from "../../services/supportLink.js";
import Ticket, { categories } from "../../models/supportTicket.model.js";

const router = express.Router();
export function validEmail(email) {
    return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
router.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!validSupportLink(req.query)) return res.status(403).json({ message: "Open the support link from your receipt." });
    const row = await prisma.noAuthUser.findFirst({
        where: { id: req.query.receipt, userSessionNumber: req.query.id, paymentStatus: { in: ["success", "refunded", "partially_refunded"] } },
        select: { paymentAmount: true, paymentMethod: true, paymentStatus: true, printStatus: true, refundStatus: true, refundAmount: true },
    });
    if (!row) return res.status(404).json({ message: "Receipt not found." });
    req.transaction = row;
    next();
});
router.get("/", (req, res) => res.json(req.transaction));
router.post("/", async (req, res) => {
    const { category, email, message, submissionId } = req.body || {};
    if (!categories.includes(category) || !validEmail(email) || typeof message !== "string" ||
        !message.trim() || message.length > 4000 || typeof submissionId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(submissionId)) return res.status(400).json({ message: "Check your category, email and message." });
    const key = { recordId: req.query.receipt, submissionId };
    const ticket = await Ticket.findOneAndUpdate(key, { $setOnInsert: { ...key, sessionId: req.query.id,
        category, email: email.trim(), message: message.trim(), status: "new" } }, { upsert: true, new: true });
    res.status(201).json({ ticketId: ticket.id, status: ticket.status });
});
export default router;
