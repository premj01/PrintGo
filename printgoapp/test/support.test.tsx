import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import SupportPage from "@/pages/SupportPage";
import AdminSupportPage from "@/pages/admin/AdminSupportPage";
import { supportApi } from "@/services/support";

vi.mock("@/contexts/AdminAuthContext", () => ({ useAdminAuth: () => ({ token: "test", user: { role: "superadmin" } }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it("opens the signed receipt without a kiosk login and submits a categorized ticket", async () => {
    vi.spyOn(supportApi, "get").mockResolvedValue({ data: { paymentAmount: 7, printStatus: "success", paymentMethod: "UPI", paymentStatus: "success" } });
    const post = vi.spyOn(supportApi, "post").mockResolvedValue({ data: { ticketId: "ticket-reference" } });
    render(<MemoryRouter initialEntries={["/support/?id=session&receipt=receipt&key=signature"]}><SupportPage /></MemoryRouter>);
    await screen.findByText("UPI");
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "Refund request" } });
    fireEvent.change(screen.getByRole("textbox", { name: /Email/ }), { target: { value: "customer@example.com" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "The print is unreadable." } });
    fireEvent.click(screen.getByRole("button", { name: "Send ticket" }));
    await screen.findByText("ticket-reference");
    expect(post).toHaveBeenCalledWith("/support?id=session&receipt=receipt&key=signature", expect.objectContaining({ category: "Refund request", email: "customer@example.com" }));
});

it("requires confirmation before submitting the linked receipt refund", async () => {
    vi.spyOn(supportApi, "get").mockResolvedValue({ data: { ticket: { _id: "tick", sessionId: "session", recordId: "upload",
        email: "reply@example.com", category: "Refund request", status: "new", message: "Help", notes: "", __v: 0,
        createdAt: "2026-11-01", updatedAt: "2026-11-01" }, session: [{ id: "upload", paymentAmount: 7, paymentMethod: "UPI",
        paymentStatus: "success", razorpayPaymentId: "pay", fileName: "document.pdf", updatedAt: "2026-11-01" }] } });
    const request = vi.spyOn(supportApi, "request").mockResolvedValue({ data: { refundStatus: "pending" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<MemoryRouter initialEntries={["/admin/support-tickets/tick"]}><Routes><Route path="/admin/support-tickets/:id" element={<AdminSupportPage />} /></Routes></MemoryRouter>);
    const refund = await screen.findByRole("button", { name: /^Refund/ });
    fireEvent.click(refund);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(refund);
    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({ method: "post", url: "/admin/support-tickets/tick/refund", data: { confirmAmount: 7 } })));
    expect(confirm).toHaveBeenCalledTimes(2);
});
