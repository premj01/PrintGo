import { ArrowLeft, ChevronDown, CreditCard, SlidersHorizontal, RotateCcw } from "lucide-react";
import TicketConversation, { type SupportTicket as Ticket } from "./TicketConversation";
import "./ticket-detail.css";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useAdminAuth } from "@/contexts/AdminAuthContext";
import { categories, errorText, money, supportApi, ticketStates } from "@/services/support";

const base = "/admin/support-tickets";
const field = "block w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-white";
const button = "rounded border border-neutral-600 px-4 py-2 hover:bg-neutral-800 disabled:opacity-40";
const date = (s: string) => new Date(s).toLocaleString();
type SessionRow = { printStatus?: string; kioskId?: string; id: string; fileName: string | null; paymentMethod: string | null; paymentAmount: number | null;
    paymentStatus: string; refundStatus: string | null; refundId: string | null; razorpayPaymentId: string | null; updatedAt: string };
type Detail = { ticket: Ticket; session: SessionRow[] };
type Page = { tickets: Ticket[]; pages: number; total: number };

function Queue() {
    const { token } = useAdminAuth();
    const [params, setParams] = useSearchParams();
    const page = Math.max(1, Number(params.get("page")) || 1);
    const category = params.get("category") || "", status = params.get("status") || "";
    const [data, setData] = useState<Page>();
    const [error, setError] = useState("");
    useEffect(() => {
        const controller = new AbortController();
        setData(undefined); setError("");
        supportApi.get<Page>(base, { params: { page, category, status }, signal: controller.signal,
            headers: { Authorization: `Bearer ${token}` } }).then(r => setData(r.data)).catch(e => {
                if (!controller.signal.aborted) setError(errorText(e));
            });
        return () => controller.abort();
    }, [page, category, status, token]);
    const filter = (key: string, value: string) => { const next = new URLSearchParams(params); next.set(key, value);
        if (key !== "page") next.delete("page"); setParams(next); };
    return <section className="space-y-6"><h1 className="text-3xl font-semibold">Support Tickets</h1>
        <div className="flex flex-wrap gap-4"><label>Category<select className={field} value={category} onChange={e => filter("category", e.target.value)}>
            <option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select></label>
            <label>Status<select className={field} value={status} onChange={e => filter("status", e.target.value)}>
                <option value="">All statuses</option>{ticketStates.map(s => <option key={s}>{s}</option>)}</select></label></div>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p>Loading tickets…</p>}
        {data && <><div className="overflow-x-auto"><table className="w-full text-left text-sm">
            <thead><tr>{["Category", "Reply address", "Status", "Received"].map(h => <th className="py-3 pr-4" key={h}>{h}</th>)}</tr></thead>
            <tbody>{data.tickets.map(t => <tr key={t._id} className="border-t border-neutral-700"><td className="py-3 pr-4">
                <Link className="text-blue-300 underline" to={base + "/" + t._id + "?" + params}>{t.category}</Link></td>
                <td className="pr-4">{t.email}</td><td className="pr-4 capitalize">{t.status}</td><td>{date(t.createdAt)}</td></tr>)}</tbody></table></div>
            {!data.tickets.length && <p>No tickets match these filters.</p>}
            <div className="flex flex-wrap items-center gap-4"><button className={button} disabled={page <= 1} onClick={() => filter("page", String(page - 1))}>Previous</button>
                <span>Page {page} of {data.pages} · {data.total} tickets</span>
                <button className={button} disabled={page >= data.pages} onClick={() => filter("page", String(page + 1))}>Next</button></div></>}
    </section>;
}

function TicketDetail({ id }: { id: string }) {
    const { token, user } = useAdminAuth();
    const [params] = useSearchParams();
    const [data, setData] = useState<Detail>();
    const [reload, setReload] = useState(0);
    const [notice, setNotice] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const url = base + "/" + id;
    useEffect(() => {
        const controller = new AbortController();
        supportApi.get<Detail>(url, { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } })
            .then(r => setData(r.data)).catch(e => { if (!controller.signal.aborted) setError(errorText(e)); });
        return () => controller.abort();
    }, [url, token, reload]);
    async function update(path: string, body: object, refund = false) {
        if (busy) return;
        setBusy(true); setNotice(""); setError("");
        try {
            const response = await supportApi.request({ url: url + path, method: refund ? "post" : "patch", data: body,
                headers: { Authorization: `Bearer ${token}` } });
            setNotice(refund ? "Refund status: " + response.data.refundStatus : "Changes saved.");
            setReload(n => n + 1);
        } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
    }
    function values(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        return Object.fromEntries(new FormData(event.currentTarget));
    }
    const t = data?.ticket;
    const receipt = data?.session.find(r => r.id === t?.recordId);
    const ordered = data ? [...data.session].sort((a, b) => Number(b.id === t?.recordId) - Number(a.id === t?.recordId)) : [];
    return <section className="ticket-case">
        <Link className="case-back" to={base + "?" + params}><ArrowLeft size={15} /> Support tickets</Link>
        {error && <p role="alert" className="case-error">{error}</p>}{notice && <p role="status" className="case-success">{notice}</p>}
        {!t && !error && <p>Loading ticket…</p>}
        {t && <>
            <header className="case-header"><div><div className="case-ref">Ticket #{t._id.slice(-8).toUpperCase()}</div>
                <h1>{t.category}</h1><p className="case-meta">Opened {date(t.createdAt)}</p></div>
                <span className={"case-status status-" + t.status}><i />{t.status}</span></header>
            <div className="case-grid"><div className="case-column">
                <TicketConversation ticket={t} token={token} refresh={() => setReload(n => n + 1)} />
                <details className="case-panel"><summary className="case-panel-title"><SlidersHorizontal size={18} />Session records <span>{ordered.length}</span><ChevronDown size={16} /></summary>
                    <div className="case-inner"><p className="case-meta">Session {t.sessionId}</p>
                        {ordered.map(r => <div className="case-record" key={r.id}><h3>{r.id === t.recordId ? "Receipt transaction" : "Other session record"}</h3>
                            <details><summary>View all fields</summary><dl>{Object.entries(r).map(([k,v]) => <div key={k}><dt>{k}</dt>
                                <dd>{v == null ? "—" : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v)}</dd></div>)}</dl></details>
                            <form key={r.updatedAt} onSubmit={e => { const v = values(e); void update("/session/" + r.id, {
                                fileName: v.fileName || null, paymentMethod: v.paymentMethod || null, version: r.updatedAt }); }}>
                                <label>File name<input name="fileName" maxLength={255} defaultValue={r.fileName || ""} /></label>
                                <label>Payment method<input name="paymentMethod" maxLength={255} defaultValue={r.paymentMethod || ""} /></label>
                                <button className="case-secondary" disabled={busy}>Save session details</button></form>
                        </div>)}</div></details>
            </div><aside className="case-column">
                {receipt && <section className="case-panel"><h2 className="case-panel-title"><CreditCard size={18} />Payment</h2>
                    <div className="case-inner"><strong className="case-amount">{receipt.paymentAmount == null ? "Unpaid" : money(receipt.paymentAmount)}</strong>
                        <dl>{Object.entries({ Method: receipt.paymentMethod, Payment: receipt.paymentStatus, Print: receipt.printStatus,
                            Refund: receipt.refundStatus || "None", Kiosk: receipt.kioskId }).map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v?.replace(/[-_]/g, " ") || "—"}</dd></div>)}</dl>
                        {user?.role === "superadmin" && receipt.paymentAmount != null && receipt.paymentAmount > 0 && receipt.razorpayPaymentId &&
                            receipt.paymentStatus === "success" && !receipt.refundStatus && !receipt.refundId &&
                            <button className="case-refund" disabled={busy} onClick={() => {
                                if (window.confirm(`Refund ${money(receipt.paymentAmount!)} to the original payment method for ${receipt.razorpayPaymentId}? This submits a real refund.`))
                                    void update("/refund", { confirmAmount: receipt.paymentAmount }, true);
                            }}><RotateCcw size={15} /> Refund {money(receipt.paymentAmount)}</button>}
                    </div></section>}
                <section className="case-panel"><h2 className="case-panel-title"><SlidersHorizontal size={18} />Ticket settings</h2>
                    <form key={t.__v} className="case-inner" onSubmit={e => void update("", { ...values(e), version: t.__v })}>
                        <label>Status<select name="status" defaultValue={t.status}>{ticketStates.map(x => <option key={x}>{x}</option>)}</select></label>
                        <label>Category<select name="category" defaultValue={t.category}>{categories.map(x => <option key={x}>{x}</option>)}</select></label>
                        <label>Internal notes<textarea name="notes" rows={3} maxLength={4000} defaultValue={t.notes} /></label>
                        <details><summary>Edit customer details</summary><label>Reply email<input name="email" type="email" required maxLength={254} defaultValue={t.email} /></label>
                            <label>Customer message<textarea name="message" rows={4} required maxLength={4000} defaultValue={t.message} /></label></details>
                        <button className="case-secondary" disabled={busy}>Save ticket</button>
                    </form></section>
            </aside></div>
        </>}
    </section>;
}
export default function AdminSupportPage() {
    const { id } = useParams();
    return id ? <TicketDetail key={id} id={id} /> : <Queue />;
}
