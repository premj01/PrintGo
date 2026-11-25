import mongoose from "mongoose";

const schema = new mongoose.Schema({
    _id: String, // QR session ID
    email: { type: String, required: true },
    payload: mongoose.Schema.Types.Mixed,
    messageId: String,
    createdAt: { type: Date, default: Date.now },
});
export default mongoose.model("BillDelivery", schema);
