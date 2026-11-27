import axios from "axios";
import { ENV } from "@/config/env";

export const supportApi = axios.create({ baseURL: ENV.API_BASE_URL, timeout: 15000 });
export const categories = ["General query", "Refund request", "Customer support"];
export const ticketStates = ["new", "pending", "resolved"];
export const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(value);
export const errorText = (error: unknown) => axios.isAxiosError(error) && typeof error.response?.data?.message === "string"
    ? error.response.data.message : "The request could not be completed. Please try again.";
