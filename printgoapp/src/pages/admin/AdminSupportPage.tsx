import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useAdminAuth } from "@/contexts/AdminAuthContext";
import { categories, errorText, money, supportApi, ticketStates } from "@/services/support";

const base = "/admin/support-tickets";
const field = "block w-full rounded border border-neutral-700 bg-neutral-900 px-3 py-2 text-white";
const button = "rounded border border-neutral-600 px-4 py-2 hover:bg-neutral-800 disabled:opacity-40";
const date = (s: string) => new Date(s).toLocaleString();
type Ticket = { _id: string; recordId: string; sessionId: string; category: string; email: string; message: string;
    status: string; notes: string; createdAt: string; updatedAt: string; __v: number };
type SessionRow = { id: string; fileName: string | null; paymentMethod: string | null; paymentAmount: number | null;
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
    return <section className="max-w-4xl space-y-5"><Link className="text-blue-300 underline" to={base + "?" + params}>Back to support tickets</Link>
        <h1 className="text-2xl font-semibold">Ticket details</h1>
        {error && <p role="alert" className="text-red-300">{error}</p>}{notice && <p role="status">{notice}</p>}
        {!t && !error && <p>Loading ticket…</p>}
        {t && <><p className="break-all text-sm text-neutral-400">Ticket {t._id} · Created {date(t.createdAt)} · Updated {date(t.updatedAt)}</p>
            <form key={t.updatedAt} className="grid gap-4 sm:grid-cols-2" onSubmit={e => void update("", { ...values(e), version: t.__v })}>
                <label>Status<select className={field} name="status" defaultValue={t.status}>{ticketStates.map(x => <option key={x}>{x}</option>)}</select></label>
                <label>Category<select className={field} name="category" defaultValue={t.category}>{categories.map(x => <option key={x}>{x}</option>)}</select></label>
                <label className="sm:col-span-2">Reply email<input className={field} name="email" type="email" required maxLength={254} defaultValue={t.email} /></label>
                <label className="sm:col-span-2">Customer message<textarea className={field} name="message" rows={4} required maxLength={4000} defaultValue={t.message} /></label>
                <label className="sm:col-span-2">Internal notes<textarea className={field} name="notes" rows={3} maxLength={4000} defaultValue={t.notes} /></label>
                <button className={button} disabled={busy}>Save ticket</button></form>
            <h2 className="pt-3 text-xl font-semibold">Session records</h2><p className="break-all text-sm">{t.sessionId}</p>
            {data?.session.map(r => <article key={r.id} className="space-y-3 rounded border border-neutral-700 p-4">
                <h3 className="font-semibold">{r.id === t.recordId ? "Receipt transaction" : "Other session record"} · {r.paymentAmount == null ? "Unpaid" : money(r.paymentAmount)}</h3>
                <details><summary className="cursor-pointer">Transaction and print details</summary>
                    <dl className="my-3 text-sm">{Object.entries(r).map(([k,v]) => <div className="grid grid-cols-[minmax(8rem,1fr)_2fr] gap-2 border-b border-neutral-800 py-1" key={k}>
                        <dt>{k}</dt><dd className="whitespace-pre-wrap break-all">{v == null ? "—" : typeof v === "object" ? JSON.stringify(v, null, 2) : String(v)}</dd></div>)}</dl></details>
                <form key={r.updatedAt} className="grid gap-3 sm:grid-cols-2" onSubmit={e => { const v = values(e); void update("/session/" + r.id, {
                    fileName: v.fileName || null, paymentMethod: v.paymentMethod || null, version: r.updatedAt }); }}>
                    <label>File name<input name="fileName" className={field} maxLength={255} defaultValue={r.fileName || ""} /></label>
                    <label>Payment method<input name="paymentMethod" className={field} maxLength={255} defaultValue={r.paymentMethod || ""} /></label>
                    <button className={button} disabled={busy}>Save session details</button></form>
                {user?.role === "superadmin" && r.id === t.recordId && r.paymentAmount != null && r.paymentAmount > 0 && r.razorpayPaymentId && r.paymentStatus === "success" && !r.refundStatus && !r.refundId &&
                    <button className={button} disabled={busy} onClick={() => {
                        if (window.confirm(`Refund ${money(r.paymentAmount!)} to the original payment method for ${r.razorpayPaymentId}? This submits a real refund.`))
                            void update("/refund", { confirmAmount: r.paymentAmount }, true);
                    }}>Refund {money(r.paymentAmount)}</button>}
            </article>)}</>}
    </section>;
}
export default function AdminSupportPage() {
    const { id } = useParams();
    return id ? <TicketDetail key={id} id={id} /> : <Queue />;
}
