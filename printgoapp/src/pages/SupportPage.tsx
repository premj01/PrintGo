import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router-dom";
import { categories, errorText, money, supportApi } from "@/services/support";
import { Button } from "@/components/ui/button";

interface Transaction { paymentAmount: number; paymentMethod: string; paymentStatus: string; printStatus: string; refundStatus?: string; refundAmount?: number }
const field = "mt-1 w-full rounded-md border border-input bg-background px-3 py-2";
function ReceiptSupport({ search }: { search: string }) {
    const [transaction, setTransaction] = useState<Transaction>();
    const [error, setError] = useState("");
    const [ticket, setTicket] = useState("");
    const [sending, setSending] = useState(false);
    const [submissionId] = useState(() => crypto.randomUUID());
    const url = "/support" + search;
    useEffect(() => {
        const controller = new AbortController();
        supportApi.get(url, { signal: controller.signal }).then(r => setTransaction(r.data)).catch(e => {
            if (!controller.signal.aborted) setError(errorText(e));
        });
        return () => controller.abort();
    }, [url]);
    async function send(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (sending) return;
        setSending(true); setError("");
        const data = new FormData(event.currentTarget);
        try {
            const result = await supportApi.post(url, { category: data.get("category"), email: data.get("email"),
                message: data.get("message"), submissionId });
            setTicket(result.data.ticketId);
        } catch (e) { setError(errorText(e)); } finally { setSending(false); }
    }
    return <main className="mx-auto max-w-2xl px-6 py-12">
        <p className="mb-2 text-sm font-semibold text-muted-foreground">PrintGo</p>
        <h1 className="text-3xl font-semibold tracking-tight">Payment support</h1>
        {error && <p role="alert" className="my-4 text-destructive">{error}</p>}
        {!transaction && !error && <p role="status" className="mt-4">Loading your receipt…</p>}
        {transaction && <>
            <dl className="my-6 grid grid-cols-2 gap-5 border-y border-border py-5">
                {Object.entries({ "Amount paid": money(transaction.paymentAmount), "Payment method": transaction.paymentMethod || "Unavailable",
                    "Payment status": transaction.paymentStatus, "Print job": transaction.printStatus,
                    ...(transaction.refundStatus && { Refund: [transaction.refundAmount && money(transaction.refundAmount), transaction.refundStatus].filter(Boolean).join(" · ") }) })
                    .map(([name, value]) => <div key={name}><dt className="text-xs text-muted-foreground">{name}</dt><dd className="mt-1 font-medium">{String(value).replace(/[-_]/g, " ")}</dd></div>)}
            </dl>
            {ticket ? <section role="status"><h2 className="text-xl font-semibold">Your ticket has been received</h2>
                <p className="mt-2">Ticket reference <code>{ticket}</code>. The support team can reply to the email you provided.</p></section> :
                <form onSubmit={send} className="space-y-5">
                    <label className="block">Category<select name="category" className={field}>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
                    <label className="block">Email<input name="email" type="email" autoComplete="email" required maxLength={254} className={field} aria-describedby="email-help" />
                        <small id="email-help" className="text-muted-foreground">Enter the address where we can reach you about this ticket.</small></label>
                    <label className="block">Message<textarea name="message" required maxLength={4000} rows={5} className={field} /></label>
                    <Button disabled={sending} type="submit">{sending ? "Sending…" : "Send ticket"}</Button>
                </form>}
        </>}
    </main>;
}
export default function SupportPage() {
    const { search } = useLocation();
    return <ReceiptSupport key={search} search={search} />;
}
