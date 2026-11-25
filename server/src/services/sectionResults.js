import { deleteObjectByKey } from "./s3Storage.service.js";
import prisma from "../config/prisma.js";
import { reconcilePrint } from "./printRefunds.js";
import { printJobStatusBySession, s3UploadRecords } from "../state/runtimeStore.js";
import { summarizeSections } from "./printSections.js";

export function sectionStatus(record) {
    const { sections, fileKey } = record.fileConfig || {};
    return {
        status: record.printStatus, kioskDownloadStatus: record.kioskDownloadStatus, sections, fileKey, kioskId: record.kioskId,
        updatedAt: record.updatedAt.toISOString(), refundStatus: record.refundStatus,
        refundAmount: record.refundAmount, refundId: record.refundId,
    };
}

export async function recordSectionUpdate(kioskId, { batchId, sessionId, revision, results, finished }) {
    if (!Number.isSafeInteger(revision) || revision < 1 || !Array.isArray(results)) return false;
    const record = await prisma.noAuthUser.findFirst({ where: { id: batchId, kioskId, userSessionNumber: sessionId } });
    const config = record?.fileConfig;
    if (!config?.sections || results.length !== config.sections.length) return false;
    if (config.finished) {
        await reconcilePrint(batchId, "printer-result");
        return true;
    }
    if (config.revision >= revision) return true;

    const sections = config.sections.map((part, i) => {
        const result = results[i];
        if (part.mode !== result?.mode || !["waiting", "queued", "completed", "failed", "unknown"].includes(result.status)) {
            throw new Error("Invalid print section result");
        }
        return { ...part, status: result.status, jobId: result.jobId || null, error: result.error || null };
    });
    const status = finished ? summarizeSections(sections) : "printing";
    const done = status !== "printing";
    const changed = await prisma.noAuthUser.updateMany({
        where: { id: batchId, fileConfig: { equals: config } },
        data: {
            fileConfig: { ...config, revision, sections, finished: Boolean(finished && done) }, printStatus: status,
            isPrinted: status === "print-completed", printedAt: status === "print-completed" ? new Date() : null,
        },
    });
    if (!changed.count) return false; // The kiosk retries its latest snapshot until acknowledged.
    if (done && status !== "needs-review") {
        try {
            await deleteObjectByKey(config.fileKey);
            delete s3UploadRecords[config.fileKey];
        } catch (error) {
            if (s3UploadRecords[config.fileKey]) s3UploadRecords[config.fileKey].status = "cleanup-pending";
            console.error("Scheduled cleanup will retry S3 deletion", config.fileKey, error.message);
        }
    }
    if (done) await reconcilePrint(batchId, "printer-result");
    const latest = await prisma.noAuthUser.findUnique({ where: { id: batchId } });
    printJobStatusBySession[sessionId] = sectionStatus(latest);
    return true;
}
