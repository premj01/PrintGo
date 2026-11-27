import mongoose from "mongoose";

export const categories = ["General query", "Refund request", "Customer support"];
export const statuses = ["new", "pending", "resolved"];
const schema = new mongoose.Schema({
    sessionId: { type: String, required: true, immutable: true },
    recordId: { type: String, required: true, immutable: true },
    submissionId: { type: String, required: true, immutable: true },
    category: { type: String, enum: categories, required: true },
    status: { type: String, enum: statuses, default: "new" },
    email: { type: String, required: true, maxlength: 254 },
    message: { type: String, required: true, maxlength: 4000 },
    replies: [{
        _id: false, requestId: String, recipient: String, sender: String, operatorId: String,
        message: String, ticketStatus: String, createdAt: Date, sentAt: Date, providerId: String,
    }],
    notes: { type: String, maxlength: 4000, default: "" },
}, { timestamps: true });
schema.index({ recordId: 1, submissionId: 1 }, { unique: true });
schema.index({ createdAt: -1, _id: -1 });
export default mongoose.model("SupportTicket", schema);
