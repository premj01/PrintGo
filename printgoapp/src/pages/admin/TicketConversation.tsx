import { useRef, useState } from "react";
import { Mail, MessageSquare, Send, Check, RotateCw } from "lucide-react";
import { supportApi, errorText } from "@/services/support";

export interface TicketReply { requestId: string; recipient: string; message: string; ticketStatus: string; createdAt: string; sentAt?: string }
export interface SupportTicket { _id: string; recordId: string; sessionId: string; category: string; email: string; message: string;
    status: string; notes: string; createdAt: string; updatedAt: string; __v: number; replies?: TicketReply[] }

const templates: Record<string, string> = {
    "Acknowledgement": "Thanks for contacting PrintGo. We’ve received your message and will review the details of your print job.",
    "Request more information": "Could you tell us which pages were affected and what happened at the kiosk? This will help us investigate your ticket.",
    "Refund review": "We’re reviewing your payment and print results to check your refund request. We’ll update you when the review is complete.",
    "Resolution update": "We’ve marked your ticket as resolved. If you still need help with this print job, please let us know.",
};
const when = (s: string) => new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function TicketConversation({ ticket, token, refresh }: { ticket: SupportTicket; token: string | null; refresh: () => void }) {
    const [template, setTemplate] = useState("");
    const [message, setMessage] = useState("");
    const [feedback, setFeedback] = useState("");
    const [error, setError] = useState("");
    const sending = useRef(false);
    const [busy, setBusy] = useState(false);
    const draftId = useRef("");
    async function send(text: string, requestId: string, history = false) {
        if (sending.current || !text.trim()) return;
        sending.current = true; setBusy(true); setFeedback(""); setError("");
        try {
            await supportApi.post("/admin/support-tickets/" + ticket._id + "/replies", {
                requestId, message: text.trim(), version: ticket.__v,
            }, { headers: { Authorization: `Bearer ${token}` } });
            if (!history || requestId === draftId.current) { setMessage(""); setTemplate(""); draftId.current = ""; }
            setFeedback("Reply sent to " + ticket.email + ".");
            refresh();
        } catch (e) { setError(errorText(e)); refresh(); }
        finally { sending.current = false; setBusy(false); }
    }
    function edit(text: string) { setMessage(text); setFeedback(""); setError(""); draftId.current = ""; }
    return <section className="case-panel">
        <h2 className="case-panel-title"><MessageSquare size={18} /> Conversation</h2>
        <div className="case-thread">
            <article className="case-entry"><span className="case-avatar" aria-hidden="true">{ticket.email.slice(0, 1).toUpperCase()}</span>
                <div><strong>{ticket.email}</strong><small>{when(ticket.createdAt)}</small>
                    <p>{ticket.message}</p></div></article>
            {ticket.replies?.map(r => <article className="case-entry outgoing" key={r.requestId}><span className="case-avatar"><Mail size={16} /></span>
                <div><strong>PrintGo Support</strong><small>{r.sentAt ? "Sent" : "Unconfirmed"} · {when(r.sentAt || r.createdAt)} · To {r.recipient} · {r.ticketStatus}</small>
                    <p>{r.message}</p>
                    {!r.sentAt && r.recipient === ticket.email && r.ticketStatus === ticket.status && <button type="button" className="case-secondary" disabled={busy} onClick={() => void send(r.message, r.requestId, true)}><RotateCw size={14} /> Retry this reply</button>}</div></article>)}
        </div>
        <form className="case-composer" onSubmit={e => { e.preventDefault(); draftId.current ||= crypto.randomUUID(); void send(message, draftId.current); }}>
            <h3><Mail size={17} /> Reply to customer</h3>
            <p className="case-meta">To {ticket.email} · Ticket status: {ticket.status}</p>
            <label>Message template<select value={template} disabled={busy} onChange={e => {
                setTemplate(e.target.value); edit(templates[e.target.value] || "");
            }}><option value="">Custom message</option>{Object.keys(templates).filter(k => k !== "Resolution update" || ticket.status === "resolved")
                .map(k => <option key={k}>{k}</option>)}</select></label>
            <label>Reply message<textarea rows={5} value={message} disabled={busy} maxLength={4000} required
                placeholder="Write a reply, or choose a template above." onChange={e => edit(e.target.value)} /></label>
            <div className="case-send"><small>{message.length.toLocaleString()} / 4,000</small>
                <button type="submit" className="case-primary" disabled={busy || !message.trim()}><Send size={16} />{busy ? "Sending…" : "Send reply"}</button></div>
            {feedback && <p className="case-success" role="status"><Check size={16} />{feedback}</p>}
            {error && <p className="case-error" role="alert">{error}</p>}
        </form>
    </section>;
}
