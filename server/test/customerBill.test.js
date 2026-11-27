import { beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { createBillingSnapshot, renderCustomerBill } from "../src/services/customerBill.js";

let row, queries, sends, providerError;
const deliveries = new Map();
mock.module("../src/models/billDelivery.model.js", { defaultExport: {
    async findById(id) { return deliveries.get(id); },
    async findOneAndUpdate({ _id }, update) {
        if (!deliveries.has(_id)) deliveries.set(_id, structuredClone(update.$setOnInsert));
        return structuredClone(deliveries.get(_id));
    },
    async updateOne({ _id }, update) { Object.assign(deliveries.get(_id), update.$set); },
} });
mock.module("../src/config/prisma.js", { defaultExport: { noAuthUser: {
    async findFirst(query) { queries.push(query); return structuredClone(row); },
} } });
mock.module("../src/util/jwt.util.js", { namedExports: {
    verifyToken(token) { if (token === "invalid") throw new Error("Invalid token"); return { userSessionNumber: token }; },
} });
mock.module("resend", { namedExports: { Resend: class {
    emails = { send: async (payload, options) => {
        sends.push({ payload, options });
        return providerError ? { error: { name: "validation_error" } } : { data: { id: "email-test" } };
    } };
} } });
const { default: billingRoutes } = await import("../src/modules/billing/billing.routes.js");

beforeEach(() => {
    process.env.SUPPORT_LINK_SECRET = "receipt-support-test";
    process.env.FRONTEND_URL = "https://frontend.example";
    process.env.RESEND_API_KEY = "test-key-never-sent";
    process.env.RESEND_FROM_EMAIL = "PrintGo <bills@example.com>";
    deliveries.clear();
    queries = []; sends = []; providerError = false;
    row = {
        id: "receipt-123", userSessionNumber: "session-test", kioskId: "KIOSK002",
        fileName: '<script>alert("bad")</script>.pdf', paymentAmount: 11,
        paymentStatus: "success", razorpayPaymentId: "pay-test", razorpayOrderId: "order-test",
        paymentTimestamp: new Date("2026-11-06T08:00:00Z"), paymentMethod: "Razorpay",
        fileConfig: { billing: createBillingSnapshot({ bwPageCount: 3, colorPageCount: 2, totalPages: 5 }) },
    };
});

async function post(body, token = body.sessionId) {
    // Exercise the actual Express router and auth middleware in-process.
    // No network listener, database, or external email service is needed.
    return new Promise((resolve, reject) => {
        const req = {
            method: "POST", url: "/bill-e-customer", body,
            headers: token ? { authorization: `Bearer ${token}` } : {},
        };
        const res = {
            statusCode: 200, headers: {},
            status(code) { this.statusCode = code; return this; },
            set(key, value) { this.headers[key] = value; return this; },
            json(data) { resolve({ status: this.statusCode, body: data, retryAfter: this.headers["Retry-After"] }); },
        };
        billingRoutes.handle(req, res, error => reject(error || new Error("Route not handled")));
    });
}

test("HTML bill uses saved quantities, INR totals, payment details, and escapes document names", () => {
    const bill = renderCustomerBill(row);
    assert.match(bill.html, /Black and white printing/);
    assert.match(bill.html, /Color printing/);
    assert.match(bill.html, /Rs 3\.00/);
    assert.match(bill.html, /Rs 8\.00/);
    assert.match(bill.html, /Rs 11\.00/);
    assert.match(bill.html, /&lt;script&gt;/);
    assert.doesNotMatch(bill.html, /<script>/);
    assert.match(bill.text, /Payment reference: pay-test/);
    assert.match(bill.text, /3 x Rs 1.00 = Rs 3.00/);
});

test("historical or inconsistent breakdowns use the paid total without inventing line items", () => {
    delete row.fileConfig.billing;
    assert.match(renderCustomerBill(row).text, /Document printing: 1 x Rs 11.00/);
    row.fileConfig.billing = createBillingSnapshot({ bwPageCount: 1, colorPageCount: 0, totalPages: 1 });
    assert.match(renderCustomerBill(row).text, /Document printing: 1 x Rs 11.00/);
    row.paymentAmount = null;
    assert.throws(() => renderCustomerBill(row), /Invalid recorded payment amount/);
});

test("partial refunds are described without pretending the initial payment was smaller", () => {
    Object.assign(row, { paymentStatus: "partially_refunded", refundAmount: 8, refundStatus: "processed" });
    const { text } = renderCustomerBill(row);
    assert.match(text, /Partially refunded/);
    assert.match(text, /Total paid: Rs 11.00/);
    assert.match(text, /Refund amount: Rs 8.00/);
});

test("requires authentication and rejects a different session before database access", async () => {
    assert.equal((await post({ sessionId: "auth", email: "a@example.com" }, null)).status, 401);
    assert.equal((await post({ sessionId: "auth", email: "a@example.com" }, "invalid")).status, 401);
    assert.equal((await post({ sessionId: "other", email: "a@example.com" }, "own")).status, 403);
    assert.equal(queries.length, 0);
    assert.equal(sends.length, 0);
});

test("rejects invalid input and multiple recipients", async () => {
    for (const email of ["broken", "a@example.com,b@example.com", "a@example.com\r\nBcc:b@example.com", ["a@example.com"]]) {
        assert.equal((await post({ sessionId: "input", email })).status, 400);
    }
    assert.equal((await post({ sessionId: "input", email: "a@example.com", paymentId: {} })).status, 400);
    assert.equal(sends.length, 0);
});

test("selects only verified payments for the authenticated session and optional payment reference", async () => {
    const result = await post({ sessionId: "lookup", email: " a@example.com ", paymentId: "pay-test", paymentAmount: 1 });
    assert.equal(result.status, 200);
    assert.equal(result.body.messageId, "email-test");
    assert.deepEqual(queries[0].where, {
        userSessionNumber: "lookup", paymentStatus: { in: ["success", "refunded", "partially_refunded"] }, razorpayPaymentId: "pay-test",
    });
    assert.deepEqual(sends[0].payload.to, ["a@example.com"]);
    assert.match(sends[0].payload.html, /Rs 11\.00/);
});

test("does not send a bill for an unpaid/missing session", async () => {
    row = null;
    assert.equal((await post({ sessionId: "missing", email: "a@example.com" })).status, 404);
    assert.equal(sends.length, 0);
});

test("provider failure and missing configuration return actionable failures", async () => {
    providerError = true;
    assert.equal((await post({ sessionId: "provider", email: "a@example.com" })).status, 502);
    delete process.env.RESEND_API_KEY;
    assert.equal((await post({ sessionId: "config", email: "a@example.com" })).status, 503);
});

test("changing the recipient or payment does not send another bill for a session", async () => {
    const sessionId = "repeat-session";
    await post({ sessionId, email: "first@example.com" });
    for (let i = 0; i < 7; i++) {
        const result = await post({ sessionId, email: "second@example.com", paymentId: "different" });
        assert.equal(result.body.alreadySent, true);
        assert.equal(result.body.sentTo, "first@example.com");
    }
    assert.equal(sends.length, 1);
});

test("concurrent recipients share the original payload and provider key", async () => {
    await Promise.all(["first@example.com", "second@example.com"].map(email => post({ sessionId: "parallel", email })));
    assert.deepEqual(sends[0], sends[1]);
});

test("limits failed email requests per session", async () => {
    providerError = true;
    for (let i = 0; i < 5; i++) assert.equal((await post({ sessionId: "limited", email: "a@example.com" })).status, 502);
    const result = await post({ sessionId: "limited", email: "a@example.com" });
    assert.equal(result.status, 429);
    assert.ok(Number(result.retryAfter) > 0);
});


test("the highlighted support link in both receipt formats binds the exact upload and session", async () => {
    const { validSupportLink } = await import("../src/services/supportLink.js");
    const bill = renderCustomerBill(row);
    const url = new URL(bill.text.match(/https:\/\/frontend\.example\/support\/\?[^\s]+/)[0]);
    const query = Object.fromEntries(url.searchParams);
    assert.ok(bill.html.includes(url.href.replaceAll("&", "&amp;")));
    assert.equal(query.receipt, row.id);
    assert.equal(query.id, row.userSessionNumber);
    assert.ok(validSupportLink(query));
    assert.equal(validSupportLink({ ...query, receipt: "other" }), false);
});
