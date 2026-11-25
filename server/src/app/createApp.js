import express from "express";
import cors from "cors";
import corsOptions from "../config/cors.js";
import { registerRoutes } from "../routes/index.js";

export function createApp() {
    const app = express();

    app.use("/payment/webhook", express.raw({ type: "application/json" }));
    app.use(express.json());
    // app.use(cors(corsOptions));
    app.use(cors({
        origin: true, // Dynamically reflects the incoming request origin (acts like a wildcard)
        credentials: true
    }));

    registerRoutes(app);


    return app;
}
