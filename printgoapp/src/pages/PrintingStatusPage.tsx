import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Dialog } from "radix-ui";
import { ChevronDown, CircleCheck, ArrowLeft, ShieldCheck } from "lucide-react";
import { useAutomaticPrint } from "@/hooks/useAutomaticPrint";
import "./printing-status.css";
import { Button } from "@/components/ui/button";
import { STORAGE_KEYS } from "@/config/constants";
import { kioskPrintService } from "@/services";
import CustomerBill from "@/components/CustomerBill";
import type { PrintStatusPayload } from "@/types";

function formatStatus(status?: string): string {
    const statusMap: Record<string, string> = {
        pending: "Waiting for the print job to start",
        waiting: "Waiting for print flow to start",
        "upload-url-issued": "Upload URL generated",
        "uploaded-to-s3": "PDF uploaded to secure storage",
        "kiosk-download-requested": "Kiosk is fetching your PDF",
        "kiosk-download-success": "PDF fetched on kiosk",
        "kiosk-file-ready-awaiting-payment": "PDF ready on kiosk. Waiting for payment confirmation",
        "payment-confirmed-waiting-for-download": "Payment confirmed. Fetching PDF on kiosk",
        "print-requested": "Print request sent to kiosk",
        "printing-started": "Printing started",
        printing: "Printing in progress",
        "print-completed": "Print completed successfully",
        success: "Print completed successfully",
        failed: "Printing failed",
        "print-failed": "Printing failed",
        "partially-printed": "Only part of your document printed",
        "needs-review": "Printer outcome needs review",
        "kiosk-download-failed": "Kiosk failed to fetch PDF",
        "kiosk-download-request-failed": "Could not request kiosk download",
        "print-request-failed": "Could not send print command to kiosk",
    };

    if (!status) return "Waiting for print flow to start";
    return statusMap[status] || status;
}

function PrinterIllustration({ phase }: { phase: string }) {
    return <svg viewBox="0 0 240 168" aria-hidden="true" className={`print-illustration ${phase}`}>
        <ellipse cx="120" cy="150" rx="77" ry="5" fill="#0e282e" opacity=".1" />
        <g stroke="#243c43" strokeWidth="2.5" strokeLinejoin="round">
            <path d="M77 66V19h74l15 15v32" fill="#fffdf8" />
            <path d="M151 19v16h15" fill="#dbe4de" />
            <path d="M90 39h44m-44 9h31" stroke="#a3b6b0" />
            <path d="m55 60 14-12h100l16 12" fill="#93b5ac" />
            <rect x="47" y="59" width="146" height="69" rx="12" fill="#b7cec6" />
            <path d="M48 79h144" stroke="#8ba69e" />
            <circle cx="172" cy="69" r="3" className="printer-lamp" fill="currentColor" stroke="none" />
            <rect x="68" y="98" width="104" height="17" rx="5" fill="#263e42" />
            <g className="printer-paper">
                <path d="M82 105h76l9 38H73z" fill="#fffdf8" />
                <path d="M92 116h46m-48 7h55m-56 7h27" stroke="#89a49c" strokeWidth="2" />
            </g>
        </g>
    </svg>;
}

function sameUpdate(a: PrintStatusPayload | undefined, b: PrintStatusPayload) {
    return a?.status === b.status && a.refundStatus === b.refundStatus &&
        a.kioskDownloadStatus === b.kioskDownloadStatus && a.refundId === b.refundId &&
        JSON.stringify(a.sections) === JSON.stringify(b.sections);
}

export default function PrintingStatusPage() {
    const { state } = useLocation();
    const paymentId = state?.paymentId;
    const navigate = useNavigate();
    const start = useAutomaticPrint(Boolean(paymentId), state?.fileKey, state?.meta, Boolean(state?.alreadyStarted));
    const [events, setEvents] = useState<PrintStatusPayload[]>([]);
    const [streamError, setStreamError] = useState("");
    const [dismissedRefund, setDismissedRefund] = useState("");
    useEffect(() => {
        if (start.requested && state?.fileKey && !state.alreadyStarted) {
            navigate("/printing", { replace: true, state: { ...state, alreadyStarted: true } });
        }
    }, [start.requested, state, navigate]);

    useEffect(() => {
        const token = localStorage.getItem(STORAGE_KEYS.TOKEN);
        if (!token) { navigate("/"); return; }
        const stream = kioskPrintService.createPrintStatusStream(token, payload => {
            setStreamError("");
            setEvents(prev => sameUpdate(prev[0], payload) ? prev : [payload, ...prev].slice(0, 20));
        }, error => setStreamError(error.message), paymentId);
        return () => stream.close();
    }, [navigate, paymentId]);

    const latest = events[0];
    const status = latest?.status || "waiting";
    const done = ["success", "print-completed"].includes(status);
    const attention = /fail|partial|review|error|halt/.test(status);
    const phase = done ? "complete" : attention ? "attention" : "working";
    const refund = latest?.refundStatus;
    const accepted = ["processed", "pending", "refunded"].includes(refund || "");
    const refundKey = accepted ? latest?.refundId || paymentId || latest?.sessionId : "";
    const refundMessage = ["processed", "refunded"].includes(refund || "") ? "Your refund has been processed." : "Your refund was initiated successfully.";
    const refundValue = latest?.refundAmount != null ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(latest.refundAmount) : "";
    const time = (stamp: string) => new Date(stamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

    return <main className="print-monitor mx-auto w-full max-w-3xl px-5 py-8 sm:py-12">
        <header className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Print status</h1>
            {latest?.kioskId && <span className="font-mono text-xs text-muted-foreground">Kiosk · {latest.kioskId}</span>}
        </header>
        <section className="print-display" aria-label="Current print status">
            <PrinterIllustration phase={phase} />
            <div role="status" aria-live="polite" className="min-w-0">
                <div className="print-signal"><i className={phase} />{done ? "Complete" : attention ? "Attention required" : "In progress"}</div>
                <h2 key={status} className="print-headline">{formatStatus(latest?.status)}</h2>
                {latest && <p className="mt-3 text-xs text-slate-600">Updated at {time(latest.updatedAt)}</p>}
            </div>
        </section>
        {start.error && !done && !refund && <div role="alert" className="mt-4 space-y-2"><p>{start.error}</p><Button variant="outline" disabled={start.loading} onClick={() => void start.retry()}>Retry printing</Button></div>}
        {streamError && <p role="status" className="my-4 text-sm">{streamError}</p>}
        {latest?.sections?.map(part => <div key={part.mode} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-4 text-sm">
            <span><strong>{part.mode === "bw" ? "Black and white" : "Color"}</strong><span className="ml-3 text-muted-foreground">Pages {part.pageRanges}</span></span>
            <span className="capitalize">{part.status}</span>
        </div>)}
        {refund && <p role="status" className="my-4 border-l-2 border-current pl-3 text-sm">
            {accepted ? `${refundMessage} ${refundValue}` : refund === "requested" ? "Your refund request is being submitted." :
                "Your refund needs attention. Please contact the kiosk operator with your payment reference."}
        </p>}
        <details className="print-history my-5 border-y border-border">
            <summary className="flex cursor-pointer items-center justify-between py-4 font-medium">Status timeline <ChevronDown size={18} /></summary>
            <ol className="mb-4 space-y-3 text-sm">{events.map((item, index) => <li key={item.updatedAt + index} className="flex items-baseline gap-4">
                <time className="shrink-0 font-mono text-xs text-muted-foreground" dateTime={item.updatedAt}>{time(item.updatedAt)}</time>
                <span>{formatStatus(item.status)}{item.refundStatus && <small className="block text-muted-foreground">Refund · {item.refundStatus}</small>}</span>
            </li>)}</ol>{!latest && <p className="pb-3 text-sm">Waiting for the first update…</p>}
        </details>
        <footer className="flex flex-wrap items-center justify-between gap-4">
            <Button variant="ghost" onClick={() => navigate("/")}><ArrowLeft size={16} /> Home</Button>
            <CustomerBill paymentId={paymentId} />
        </footer>
        <Dialog.Root open={Boolean(refundKey && dismissedRefund !== refundKey)} onOpenChange={open => { if (!open) setDismissedRefund(refundKey || ""); }}>
            <Dialog.Portal><Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-card p-6 text-card-foreground shadow-xl">
                    <ShieldCheck size={32} className="mb-4 text-emerald-600" />
                    <Dialog.Title className="text-xl font-semibold">Don’t worry, your money is safe.</Dialog.Title>
                    <Dialog.Description className="mt-2 text-sm">{refundMessage} {refundValue && `Refund amount: ${refundValue}.`}</Dialog.Description>
                    {latest?.refundId && <p className="mt-3 break-all font-mono text-xs text-muted-foreground">{latest.refundId}</p>}
                    <Dialog.Close asChild><Button className="mt-5"><CircleCheck size={16} /> Got it</Button></Dialog.Close>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </main>;
}
