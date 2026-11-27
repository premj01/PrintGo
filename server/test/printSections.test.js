import { test, mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { buildSections } from "../src/services/printSections.js";

let row, refunds, deletions;
function matches(where) {
    return Object.entries(where).every(([key, expected]) => {
        if (key === "OR") return expected.some(matches);
        if (expected?.in) return expected.in.includes(row[key]);
        if (expected?.equals) return JSON.stringify(expected.equals) === JSON.stringify(row[key]);
        if (expected instanceof Date) return +expected === +row[key];
        return row[key] === expected;
    });
}
const table = {
    async findFirst({ where }) { return matches(where) ? structuredClone(row) : null; },
    async findUnique() { return structuredClone(row); },
    async findMany({ where }) { return matches(where) ? [structuredClone(row)] : []; },
    async updateMany({ where, data }) {
        if (!matches(where)) return { count: 0 };
        Object.assign(row, data, { updatedAt: new Date() });
        return { count: 1 };
    },
};
mock.module("../src/util/jwt.util.js", { namedExports: { verifyToken: token => {
    if (token !== "test-session-token") throw new Error("Invalid token");
    return { userSessionNumber: "session" };
} } });
mock.module("../src/config/prisma.js", { defaultExport: { noAuthUser: table } });
mock.module("../src/services/s3Storage.service.js", { namedExports: { deleteObjectByKey: async key => deletions.push(key) } });
mock.module("../src/services/razorpay.service.js", { namedExports: {
    createOrder: async () => {}, verifyPaymentSignature: (_order, _payment, signature) => signature === "verified-test",
    initiateRefund: async (_, amount) => {
        refunds.push(amount);
        return { id: "refund", status: "processed" };
    },
} });
const { recordSectionUpdate } = await import("../src/services/sectionResults.js");
const printers = { bw: { name: "Mono" }, color: { name: "Colour" } };

test("constructs contiguous ranges for the configured queues, skipping empty sections", () => {
    const plan = (bwPageCount, colorPageCount) => buildSections({ bwPageCount, colorPageCount, totalPages: bwPageCount + colorPageCount }, printers)
        .map(s => [s.printer, s.pageRanges, s.amount]);
    assert.deepEqual(plan(3, 2), [["Mono", "1-3", 300], ["Colour", "4-5", 800]]);
    assert.deepEqual(plan(0, 2), [["Colour", "1-2", 800]]);
    assert.deepEqual(plan(1, 0), [["Mono", "1", 100]]);
    assert.throws(() => plan(0, 0));
});

for (const [bw, color, amount, status] of [
    ["completed", "failed", 800, "partially-printed"],
    ["failed", "completed", 300, "partially-printed"],
    ["failed", "failed", 1100, "print-failed"],
    ["completed", "completed", 0, "print-completed"],
    ["completed", "unknown", 0, "needs-review"],
]) {
    test(bw + " B&W and " + color + " color", async () => {
        refunds = [];
        deletions = [];
        const sections = buildSections({ bwPageCount: 3, colorPageCount: 2, totalPages: 5 }, printers);
        row = { id: "batch", userSessionNumber: "session", kioskId: "kiosk", isPrinted: false,
            refundStatus: null, refundId: null, isPrintStarted: true, printStatus: "printing", fileConfig: { sections, fileKey: "merged.pdf", revision: 0 }, updatedAt: new Date(),
            paymentAmount: 11, paymentStatus: "success", razorpayPaymentId: "payment" };
        const snapshot = { sessionId: "session", batchId: "batch", revision: 1, results: [
            { mode: "bw", status: bw }, { mode: "color", status: "queued" },
        ] };
        await recordSectionUpdate("kiosk", snapshot);
        assert.deepEqual(refunds, []);
        assert.deepEqual(deletions, []);
        snapshot.revision++;
        snapshot.results[1].status = color;
        snapshot.finished = true;
        await Promise.all([recordSectionUpdate("kiosk", snapshot), recordSectionUpdate("kiosk", snapshot)]);
        await recordSectionUpdate("kiosk", snapshot);
        assert.equal(row.printStatus, status);
        assert.deepEqual(refunds, amount ? [amount] : []);
        assert.deepEqual(deletions, color === "unknown" ? [] : ["merged.pdf"]);
    });
}

const { reconcilePrint, endPrintSession, applyRefundResult } = await import("../src/services/printRefunds.js");

function paidRow(overrides = {}) {
    refunds = [];
    row = { id: "batch", userSessionNumber: "session", kioskId: "kiosk", isPrinted: false,
        isPrintStarted: false, paymentStatus: "success", printStatus: "pending", refundStatus: null,
        refundId: null, razorpayPaymentId: "payment", paymentAmount: 5, fileConfig: {},
        updatedAt: new Date(Date.now() - 90000), ...overrides };
}
test("rotation and a concurrent final status check claim only the unfinished sections once", async () => {
    const sections = buildSections({ bwPageCount: 1, colorPageCount: 1, totalPages: 2 });
    sections[0].status = "completed";
    sections[1].status = "queued";
    paidRow({ fileConfig: { sections }, printStatus: "printing", isPrintStarted: true });
    await Promise.all([endPrintSession("session", "kiosk"), endPrintSession("session", "kiosk"), reconcilePrint("batch", "poll-limit")]);
    assert.deepEqual(refunds, [400]);
    assert.equal(row.paymentStatus, "partially_refunded");
    assert.equal(row.printStatus, "partially-printed");
});

test("poll limit refunds a stalled pre-dispatch payment and preserves a recent or active print", async () => {
    for (const overrides of [{ updatedAt: new Date() }, { isPrintStarted: true, printStatus: "printing" },
        { isPrinted: true }, { paymentStatus: "pending" }]) {
        paidRow(overrides);
        await reconcilePrint("batch", "poll-limit");
        assert.deepEqual(refunds, []);
    }
    paidRow();
    await reconcilePrint("batch", "poll-limit");
    assert.deepEqual(refunds, [500]);
    assert.equal(row.paymentStatus, "refunded");
});

test("webhook recovers a refund after a timeout and ignores earlier or unrelated events", async () => {
    paidRow({ refundAmount: 5, refundStatus: "needs-review" });
    const refund = { id: "refund", payment_id: "payment", amount: 500, notes: { recordId: "batch" }, status: "processed" };
    await applyRefundResult({ ...refund, notes: {} });
    assert.equal(row.refundId, null);
    await applyRefundResult(refund);
    await applyRefundResult({ ...refund, status: "pending" });
    assert.equal(row.refundStatus, "processed");
    assert.equal(row.paymentStatus, "refunded");
    paidRow({ refundAmount: 5, refundStatus: "pending", refundId: "refund" });
    await applyRefundResult({ ...refund, status: "failed" });
    assert.equal(row.refundStatus, "failed");
    assert.equal(row.paymentStatus, "success");
});

test("only a signed late capture settles a closed QR session, including on redelivery", async () => {
    const { default: paymentRoutes } = await import("../src/modules/payment/payment.routes.js");
    const secret = "test-webhook-secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = secret;
    paidRow({ razorpayOrderId: "order", paymentStatus: "order_created", razorpayPaymentId: null });
    const body = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: {
        order_id: "order", id: "payment", amount: 500, currency: "INR", status: "captured",
    } } } }, null, 2));
    const deliver = signature => new Promise((resolve, reject) => {
        const req = { url: "/webhook", method: "POST", body, get: () => signature };
        paymentRoutes.handle(req, { sendStatus: resolve }, error => reject(error || new Error("Route missing")));
    });
    assert.equal(await deliver("0".repeat(64)), 401);
    assert.equal(row.paymentStatus, "order_created");
    const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
    assert.equal(await deliver(signature), 200);
    assert.equal(await deliver(signature), 200);
    assert.equal(row.paymentStatus, "refunded");
    assert.deepEqual(refunds, [500]);
});

test("approved support refund preserves completed printing and uses the automatic refund claim", async () => {
    paidRow({ isPrinted: true, printStatus: "print-completed" });
    await reconcilePrint("batch", "support-admin", { amount: 1 });
    assert.deepEqual(refunds, []);
    await Promise.all([1, 2].map(() => reconcilePrint("batch", "support-admin", { amount: 5 })));
    assert.deepEqual(refunds, [500]);
    assert.equal(row.printStatus, "print-completed");
    assert.equal(row.isPrinted, true);
});

test("later refund notifications preserve the original refund time", async () => {
    const timestamp = new Date("2026-11-01T00:00:00Z");
    paidRow({ refundAmount: 5, refundId: "refund", refundStatus: "pending", refundTimestamp: timestamp });
    await applyRefundResult({ id: "refund", payment_id: "payment", amount: 500, status: "processed" });
    assert.equal(row.refundStatus, "processed");
    assert.deepEqual(row.refundTimestamp, timestamp);
});

test("repeat checkout verification preserves the first successful payment timestamp", async () => {
    const { default: paymentRoutes } = await import("../src/modules/payment/payment.routes.js");
    const { userSessionIdWithKioskId } = await import("../src/state/runtimeStore.js");
    userSessionIdWithKioskId.session = "kiosk";
    try {
        paidRow({ razorpayOrderId: "order", paymentStatus: "order_created", razorpayPaymentId: null });
        const token = "test-session-token";
        const verify = () => new Promise((resolve, reject) => {
            const req = { method: "POST", url: "/verify-payment", headers: { authorization: "Bearer " + token },
                body: { razorpay_order_id: "order", razorpay_payment_id: "payment", razorpay_signature: "verified-test" } };
            paymentRoutes.handle(req, { json: resolve, status() { return this; } }, reject);
        });
        assert.equal((await verify()).success, true);
        assert.ok(row.paymentTimestamp instanceof Date);
        const first = row.paymentTimestamp;
        assert.equal((await verify()).success, true);
        assert.equal(row.paymentTimestamp, first);
    } finally { delete userSessionIdWithKioskId.session; }
});
