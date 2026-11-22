import type { IncomingMessage, ServerResponse } from "http";
import path from "path";
import { fileURLToPath } from "url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const OFFICIAL_PDF_ALLOWLIST = [
  /^https:\/\/www\.camara\.leg\.br\/proposicoesWeb\/prop_mostrarintegra\?codteor=\d+$/,
  /^https:\/\/legis\.senado\.(?:gov|leg)\.br\/sdleg-getter\/dadosabertos\/documento\/[A-Za-z0-9-]+$/,
];

function createOfficialPdfMiddleware() {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const rawUrl = req.url || "";
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    if (parsed.pathname !== "/api/official-pdf" && parsed.pathname !== "/prisma/api/official-pdf") {
      next();
      return;
    }

    const target = (parsed.searchParams.get("url") || "").trim();
    if (!OFFICIAL_PDF_ALLOWLIST.some((re) => re.test(target))) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "URL oficial não permitida" }));
      return;
    }

    try {
      const upstream = await fetch(target, {
        headers: { "User-Agent": "prisma-official-pdf/1.0", Accept: "application/pdf,*/*" },
        redirect: "follow",
        signal: AbortSignal.timeout(12_000),
      });
      if (!upstream.ok) {
        res.statusCode = 502;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: `Origem retornou HTTP ${upstream.status}` }));
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      const ct = (upstream.headers.get("content-type") || "").toLowerCase();
      if (buf.length > 6 * 1024 * 1024) {
        res.statusCode = 413;
        res.end("PDF exceeds size limit");
        return;
      }
      if (!ct.includes("pdf") && !ct.includes("octet-stream") && buf.subarray(0, 4).toString("latin1") !== "%PDF") {
        res.statusCode = 502;
        res.end("Upstream response is not a PDF");
        return;
      }

      res.statusCode = 200;
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.end(buf);
    } catch {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Falha ao obter PDF oficial" }));
    }
  };
}

function officialPdfProxyPlugin(): Plugin {
  const middleware = createOfficialPdfMiddleware();
  return {
    name: "prisma-official-pdf-proxy",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile(), officialPdfProxyPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  build: {
    outDir: path.resolve(__dirname, "../frontend"),
    emptyOutDir: true,
  },
});
