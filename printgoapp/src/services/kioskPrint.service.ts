import api from "./api";
// import { ENV } from "@/config";
import type {
    KioskAuthResponse,
    MergedPdfMeta,
    PrintStatusPayload,
    S3UploadUrlResponse,
    DownloadStatusResponse,
    CreateOrderResponse,
    VerifyPaymentResponse,
} from "@/types";

export interface StartPrintPayload {
    fileKey: string;
    copies?: number;
    printer?: string | null;
    orientation?: "portrait" | "landscape";
    paperSize?: "A4" | "Letter" | "Legal";
    sides?: "one-sided" | "two-sided-long-edge" | "two-sided-short-edge";
    pageRanges?: string | null;
    fitToPage?: boolean;
    colorMode?: "monochrome" | "color";
    printMeta?: MergedPdfMeta;
}

export const kioskPrintService = {
    async authenticateKioskSession(userSessionNumber: string): Promise<KioskAuthResponse> {
        const response = await api.post<KioskAuthResponse>("/kisokRedirect", {
            userSessionNumber,
        });
        return response.data;
    },

    async requestUploadUrl(file: File, metadata: MergedPdfMeta): Promise<S3UploadUrlResponse> {
        const response = await api.post<S3UploadUrlResponse>("/userdocs/upload-url", {
            fileName: file.name,
            contentType: file.type || "application/pdf",
            size: file.size,
            metadata,
        });

        return response.data;
    },

    async uploadFileToS3(uploadUrl: string, file: File): Promise<void> {
        const response = await fetch(uploadUrl, {
            method: "PUT",
            headers: {
                "Content-Type": "application/pdf",
            },
            body: file,
        });

        if (!response.ok) {
            throw new Error(`S3 upload failed with status ${response.status}`);
        }
    },

    async confirmUploadComplete(fileKey: string, metadata: MergedPdfMeta): Promise<void> {
        await api.post("/userdocs/upload-complete", {
            fileKey,
            metadata,
        });
    },

    async uploadMergedPdf(file: File, metadata: MergedPdfMeta): Promise<{ fileKey: string }> {
        const { uploadUrl, fileKey } = await this.requestUploadUrl(file, metadata);
        await this.uploadFileToS3(uploadUrl, file);
        await this.confirmUploadComplete(fileKey, metadata);

        return { fileKey };
    },

    async startPrint(payload: StartPrintPayload): Promise<{ success: boolean; message: string }> {
        const response = await api.post<{ success: boolean; message: string }>(
            "/userdocs/start-print",
            payload
        );
        return response.data;
    },

    // ── Razorpay Payment Methods ──

    async createPaymentOrder(amount: number, fileKey?: string): Promise<CreateOrderResponse> {
        const response = await api.post<CreateOrderResponse>("/payment/create-order", { amount, fileKey });
        return response.data;
    },

    async verifyPayment(paymentData: {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
    }): Promise<VerifyPaymentResponse> {
        const response = await api.post<VerifyPaymentResponse>("/payment/verify-payment", paymentData);
        return response.data;
    },

    async checkDownloadStatus(): Promise<DownloadStatusResponse> {
        const response = await api.get<DownloadStatusResponse>("/userdocs/download-status", { timeout: 10000 });
        return response.data;
    },

    async getBillRecipient(): Promise<string | null> {
        const response = await api.get<{ sentTo: string | null }>("/bill-e-customer");
        return response.data.sentTo;
    },

    async sendCustomerBill(payload: { email: string; sessionId: string; paymentId?: string }): Promise<{ success: boolean; message: string; sentTo?: string; alreadySent?: boolean }> {
        const response = await api.post<{ success: boolean; message: string; sentTo?: string; alreadySent?: boolean }>("/bill-e-customer", payload);
        return response.data;
    },

    createPrintStatusStream(
        token: string,
        onMessage: (payload: PrintStatusPayload) => void,
        onError?: (error: Error) => void,
        paymentId?: string
    ): { close: () => void } {
        const controller = new AbortController();
        let timer: ReturnType<typeof setTimeout>;
        let attempts = 0;
        const pollStatus = async () => {
            attempts++;
            const config = { signal: controller.signal, timeout: 10000 };
            try {
                const response = attempts === 15
                    ? await api.post<PrintStatusPayload>("/payment/refund", { paymentId }, config)
                    : await api.get<PrintStatusPayload>("/userdocs/print-status", {
                        ...config, params: { token, paymentId, ...(attempts > 5 && { saved: "1" }) },
                    });
                if (controller.signal.aborted) return;
                const status = response.data;
                onMessage(status);
                if (["success", "print-completed"].includes(status.status) || (status.refundStatus && status.refundStatus !== "requested") ||
                    status.status === "needs-review") return;
            } catch {
                if (controller.signal.aborted) return;
                onError?.(new Error(attempts === 15
                    ? "Could not confirm the final print or refund status. Reopen this page to check again."
                    : "Could not fetch print status. Checking again in 5 seconds."));
                if (attempts === 15) return;
            }
            if (attempts < 15) timer = setTimeout(pollStatus, 5000);
            else if (!controller.signal.aborted) onError?.(new Error("Automatic checks have ended. Reopen this page for the latest print and refund status."));
        };
        void pollStatus();
        return { close: () => { controller.abort(); clearTimeout(timer); } };
    },
};
