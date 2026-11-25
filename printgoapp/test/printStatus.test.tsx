import { afterEach, expect, it, vi } from "vitest";
import api from "@/services/api";
import { kioskPrintService } from "@/services/kioskPrint.service";

vi.mock("@/services/api", () => ({ default: { get: vi.fn(), post: vi.fn() } }));
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

it("runs five ordinary checks and ten saved checks including one final refund decision, even after network failures", async () => {
    vi.useFakeTimers();
    vi.mocked(api.get).mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ data: { status: "printing" } });
    vi.mocked(api.post).mockResolvedValue({ data: { status: "failed", refundStatus: "processed" } });
    const message = vi.fn();
    kioskPrintService.createPrintStatusStream("token", message, vi.fn(), "payment");
    await vi.runAllTimersAsync();
    expect(api.get).toHaveBeenCalledTimes(14);
    expect(vi.mocked(api.get).mock.calls.map(([, config]) => config?.params.saved)).toEqual([
        ...Array(5).fill(undefined), ...Array(9).fill("1"),
    ]);
    expect(api.post).toHaveBeenCalledExactlyOnceWith("/payment/refund", { paymentId: "payment" }, expect.anything());
    expect(message).toHaveBeenLastCalledWith({ status: "failed", refundStatus: "processed" });
});

it("stops immediately on completion and ignores responses after the page closes", async () => {
    vi.useFakeTimers();
    vi.mocked(api.get).mockResolvedValue({ data: { status: "print-completed" } });
    const message = vi.fn();
    kioskPrintService.createPrintStatusStream("token", message);
    await vi.runAllTimersAsync();
    const second = kioskPrintService.createPrintStatusStream("token", message);
    second.close();
    await vi.runAllTimersAsync();
    expect(message).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
});
