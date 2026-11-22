const PROD_PRISMA_ORIGIN = "https://pchaves.org/prisma";

function isJsonResponse(res: Response): boolean {
  const ct = (res.headers.get("content-type") || "").toLowerCase();
  return res.ok && ct.includes("json");
}

/**
 * Resolve e executa requisições às rotas `/api/...` do PRISMA:
 * - No domínio `pchaves.org`, consulta mesma origem (`./api/...`);
 * - Em `perfeitochaves.github.io`, vai direto para `https://pchaves.org/prisma/api/...`;
 * - Em preview/localhost, tenta mesma origem (FastAPI local) e faz fallback
 *   transparente para `https://pchaves.org/prisma/api/...` quando estático.
 */
export async function fetchPrismaApi(path: string, init?: RequestInit): Promise<Response> {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  const host = typeof window !== "undefined" ? window.location.hostname : "";

  if (host === "perfeitochaves.github.io") {
    return fetch(`${PROD_PRISMA_ORIGIN}${cleanPath}`, init);
  }

  if (host === "pchaves.org") {
    return fetch(`.${cleanPath}`, init);
  }

  try {
    const localRes = await fetch(`.${cleanPath}`, init);
    if (isJsonResponse(localRes)) {
      return localRes;
    }
  } catch {
    /* preview local ou dev sem FastAPI: usa Worker em produção */
  }

  return fetch(`${PROD_PRISMA_ORIGIN}${cleanPath}`, init);
}
