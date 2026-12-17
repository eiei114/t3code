import type { Plugin } from "vite-plus";

import { DS_USAGE_API_PATH } from "@t3tools/shared/devProxy";
import { loadDsUsageSnapshot } from "@t3tools/shared/dsUsageQuota";

/** Serves DS quotas from the dev server so the installed desktop app needs no server update. */
export function dsUsageApiPlugin(): Plugin {
  return {
    name: "t3code:ds-usage-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "").split("?")[0];
        if (pathname !== DS_USAGE_API_PATH) return next();
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.setHeader("Allow", "GET");
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Method not allowed" }));
          return;
        }
        const query = new URL(req.url ?? "/", "http://localhost").searchParams;
        const fresh = query.get("fresh") === "1";
        void loadDsUsageSnapshot({ fresh })
          .then((snapshot) => {
            res.statusCode = 200;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(JSON.stringify(snapshot));
          })
          .catch(() => {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.setHeader("Cache-Control", "no-store");
            res.end(JSON.stringify({ error: "Failed to read DS usage." }));
          });
      });
    },
  };
}
