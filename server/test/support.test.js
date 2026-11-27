import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { receiptSupportLink } from "../src/services/supportLink.js";

const ticketId = "609abc12ef34567890abcdef";
const ticket = { _id: ticketId, recordId: "receipt", sessionId: "session", __v: 0 };
const row = { id: "receipt", userSessionNumber: "session", paymentAmount: 7,
    razorpayPaymentId: "pay", paymentStatus: "success", paymentMethod: "UPI", printStatus: "success" };
let role, find, list, refundCalls, writes;
mock.module("../src/config/prisma.js", { defaultExport: { noAuthUser: {
    findFirst: async q => { find = q; return row; }, findMany: async () => [row],
    updateMany: async q => { writes.push(q); return { count: 1 }; },
} } });
mock.module("../src/models/admin.model.js", { defaultExport: {
    findOne: () => ({ select: async () => role && { role } }),
} });
mock.module("../src/models/supportTicket.model.js", { namedExports: {
    categories: ["General query", "Refund request", "Customer support"], statuses: ["new", "pending", "resolved"],
}, defaultExport: {
    findById: () => ({ lean: async () => ticket }),
    findOneAndUpdate: async (key, changes) => { writes.push({ key, changes }); return { id: ticketId, status: "new" }; },
    countDocuments: async () => 18,
    find: filter => {
        list = { filter };
        return { sort() { return this; }, skip(n) { list.skip = n; return this; }, limit(n) { list.limit = n; return this; },
            select() { return this; }, lean: async () => [] };
    },
} });
mock.module("../src/services/printRefunds.js", { namedExports: {
    reconcilePrint: async (...args) => { refundCalls.push(args); return { refundStatus: "pending" }; },
} });
const { default: support } = await import("../src/modules/support/support.routes.js");
const { default: admin } = await import("../src/modules/support/adminSupport.routes.js");
beforeEach(() => {
    process.env.SUPPORT_LINK_SECRET = "test-support";
    process.env.FRONTEND_URL = "https://frontend.example";
    role = "superadmin"; find = undefined; writes = []; refundCalls = [];
});
function call(router, method, url, body = {}, query = {}, user = { id: ticketId, role: "superadmin" }) {
    return new Promise((resolve, reject) => {
        const req = { url, method, query, body, user };
        const res = { code: 200, set() {}, status(n) { this.code = n; return this; },
            sendStatus(code) { resolve({ code }); }, json(data) { resolve({ code: this.code, data }); } };
        router.handle(req, res, err => reject(err || new Error("No route")));
    });
}
test("customer lookup selects only the receipt summary and ticket submission is scoped to that record", async () => {
    const query = Object.fromEntries(new URL(receiptSupportLink(row)).searchParams);
    assert.equal((await call(support, "GET", "/", {}, { ...query, id: "other" })).code, 403);
    assert.equal(find, undefined);
    assert.equal((await call(support, "GET", "/", {}, query)).code, 200);
    assert.equal(find.where.id, "receipt");
    assert.equal(find.select.razorpaySignature, undefined);
    const body = { category: "Refund request", message: "Only part of the document printed.", email: "reply@example.com",
        submissionId: "12688756-ef12-4123-9def-778899991234", status: "resolved", recordId: "other" };
    assert.equal((await call(support, "POST", "/", body, query)).code, 201);
    assert.equal(writes[0].key.recordId, "receipt");
    assert.equal(writes[0].changes.$setOnInsert.status, "new");
    assert.equal((await call(support, "POST", "/", { ...body, email: "" }, query)).code, 400);
});
test("queue applies both filters, stable pagination and the active admin check", async () => {
    const result = await call(admin, "GET", "/", {}, { category: "Refund request", status: "pending", page: "2" });
    assert.equal(result.data.pages, 2); assert.deepEqual(list, { filter: { category: "Refund request", status: "pending" }, skip: 15, limit: 15 });
    role = null;
    assert.equal((await call(admin, "GET", "/")).code, 403);
});
test("ticket and session edits reject identity or timestamp changes", async () => {
    const body = { category: "Refund request", status: "resolved", notes: "Reviewed", email: "reply@example.com", message: "Print failed", version: 0 };
    assert.equal((await call(admin, "PATCH", "/" + ticketId, { ...body, createdAt: "today" })).code, 400);
    assert.equal((await call(admin, "PATCH", "/" + ticketId + "/session/receipt", { id: "other" })).code, 400);
    assert.equal(writes.length, 0);
    assert.equal((await call(admin, "PATCH", "/" + ticketId, body)).code, 200);
    assert.equal(writes[0].changes.$set.status, "resolved");
});
test("refund requires superadmin and confirmation of the linked receipt amount", async () => {
    const path = "/" + ticketId + "/refund";
    role = "service_person";
    assert.equal((await call(admin, "POST", path, { confirmAmount: 7 })).code, 403);
    role = "superadmin";
    assert.equal((await call(admin, "POST", path, { confirmAmount: 8 })).code, 409);
    assert.equal(refundCalls.length, 0);
    assert.equal((await call(admin, "POST", path, { confirmAmount: 7, recordId: "other" })).code, 200);
    assert.deepEqual(find.where, { id: "receipt", userSessionNumber: "session" });
    assert.deepEqual(refundCalls[0], ["receipt", "support-admin", { amount: 7, ticketId, adminId: ticketId }]);
});
