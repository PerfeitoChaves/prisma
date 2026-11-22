import json
import hashlib
import re
import html
import asyncio
from typing import List, Dict, Any, Optional
from datetime import datetime, timezone
import dateutil.parser
import httpx
import feedparser

from backend.config import SOURCES_FILE, REQUEST_TIMEOUT, MAX_ARTICLES_PER_SOURCE
from backend.database import save_article
from backend.analysis.bias_detector import analyze_text_bias
from backend.ingestion.translator import translate_to_pt_async
from backend.ingestion.official_pdf import enrich_camara_proposal, enrich_senado_proposal

SPECTRUM_TO_POLITICAL = {
    "esquerda": "left",
    "centro-esquerda": "center-left",
    "centro": "center",
    "centro-direita": "center-right",
    "direita": "right",
    "independentes": "center",
    "agências internacionais": "center",
    "agencias_internacionais": "center",
    "fontes oficiais": "center",
    "ciência": "center",
    "left": "left",
    "center-left": "center-left",
    "center": "center",
    "center-right": "center-right",
    "right": "right",
}

_CAMARA_TIPO_LABELS = {
    "PEC": "Proposta de Emenda à Constituição",
    "PL": "Projeto de Lei",
    "PLP": "Projeto de Lei Complementar",
    "MPV": "Medida Provisória",
    "MP": "Medida Provisória",
}

def clean_html(raw_html: str) -> str:
    if not raw_html:
        return ""
    # Remove HTML tags
    clean = re.sub(r'<[^>]+>', ' ', raw_html)
    # Unescape entities like &amp;, &quot;, &nbsp;
    clean = html.unescape(clean)
    # Normalize whitespaces
    clean = re.sub(r'\s+', ' ', clean).strip()
    return clean

def load_sources() -> List[Dict[str, Any]]:
    with open(SOURCES_FILE, "r", encoding="utf-8") as f:
        return json.load(f)

def parse_date(entry: Any) -> str:
    if hasattr(entry, "published_parsed") and entry.published_parsed:
        try:
            return datetime(*entry.published_parsed[:6]).isoformat()
        except Exception:
            pass
    if hasattr(entry, "published") and entry.published:
        try:
            return dateutil.parser.parse(entry.published).isoformat()
        except Exception:
            pass
    if hasattr(entry, "updated_parsed") and entry.updated_parsed:
        try:
            return datetime(*entry.updated_parsed[:6]).isoformat()
        except Exception:
            pass
    return datetime.now(timezone.utc).isoformat()

def _parse_iso_or_now(raw: str) -> str:
    """Converte data ISO/textual da API legislativa para ISO ou usa timestamp atual UTC."""
    if raw:
        try:
            return dateutil.parser.parse(str(raw)).isoformat()
        except Exception:
            pass
    return datetime.now(timezone.utc).isoformat()


def _truncate_clean(text: str, limit: int = 135) -> str:
    """Limpa HTML/espaços e trunca em limite de palavra preservando legibilidade."""
    cleaned = clean_html(text)
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[:limit].rsplit(" ", 1)[0].rstrip(".,;:")
    return f"{cut}…"


async def _build_article(
    client: httpx.AsyncClient,
    source: Dict[str, Any],
    title: str,
    summary: str,
    link: str,
    pub_date: str,
    official_doc: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Monta o registro padronizado de artigo com tradução (se necessário) e métricas de viés."""
    article_id = hashlib.md5(link.encode("utf-8")).hexdigest()
    lang = source.get("language", "pt")
    title_original = title
    summary_original = summary
    if lang != "pt":
        title = await translate_to_pt_async(client, title, lang)
        if summary:
            summary = await translate_to_pt_async(client, summary[:500], lang)

    bias_metrics = analyze_text_bias(title, summary, "pt")
    if lang != "pt":
        orig_bias = analyze_text_bias(title_original, summary_original, lang)
        merged_words = list(dict.fromkeys([*bias_metrics["loaded_words"], *orig_bias["loaded_words"]]))
        bias_metrics["loaded_words"] = merged_words
        if orig_bias["subjectivity_score"] > bias_metrics["subjectivity_score"]:
            bias_metrics["subjectivity_score"] = orig_bias["subjectivity_score"]
        if bias_metrics["sentiment_label"] == "neutral" and orig_bias["sentiment_label"] != "neutral":
            bias_metrics["sentiment_label"] = orig_bias["sentiment_label"]

    spec_raw = source.get("spectrum", "center")
    spec_code = source.get("spectrum_code") or SPECTRUM_TO_POLITICAL.get(
        spec_raw.lower() if isinstance(spec_raw, str) else spec_raw, "center"
    )

    return {
        "id": article_id,
        "source_id": source["id"],
        "source_name": source["name"],
        "title": title,
        "title_original": title_original,
        "link": link,
        "summary": summary,
        "summary_original": summary_original,
        "published_at": pub_date,
        "category": source.get("category", "geral"),
        "spectrum": spec_code,
        "language": lang,
        "loaded_words": bias_metrics["loaded_words"],
        "subjectivity_score": bias_metrics["subjectivity_score"],
        "sentiment_label": bias_metrics["sentiment_label"],
        "official_doc": official_doc,
    }


async def _fetch_camara_api(client: httpx.AsyncClient, source: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Coleta proposições recentes (PECs, PLs, PLPs, MPs) via API Dados Abertos da Câmara."""
    headers = {
        "User-Agent": "Mozilla/5.0 prisma/1.0",
        "Accept": "application/json",
    }
    articles: List[Dict[str, Any]] = []
    feed_url = source.get("rss") or source.get("url")
    try:
        timeout = httpx.Timeout(12.0, connect=6.0)
        resp = await client.get(feed_url, headers=headers, timeout=timeout, follow_redirects=True)
        if resp.status_code != 200:
            print(f"[Collector] Câmara API {source['name']} retornou status {resp.status_code}")
            return articles

        dados = [
            p for p in (resp.json().get("dados") or [])[:MAX_ARTICLES_PER_SOURCE]
            if p.get("id") and clean_html(p.get("ementa") or "")
        ]
        enrich_sem = asyncio.Semaphore(4)

        async def _safe_enrich(prop_id: int, ementa_txt: str) -> Optional[Dict[str, Any]]:
            async with enrich_sem:
                try:
                    return await enrich_camara_proposal(client, int(prop_id), ementa_txt)
                except Exception:
                    return None

        enrich_targets = dados[:10]
        enriched_docs = await asyncio.gather(
            *[_safe_enrich(p["id"], clean_html(p.get("ementa") or "")) for p in enrich_targets],
            return_exceptions=True,
        )

        for idx, prop in enumerate(dados):
            prop_id = prop.get("id")
            ementa = clean_html(prop.get("ementa") or "")
            sigla = str(prop.get("siglaTipo") or "").upper()
            code_sigla = "MP" if sigla == "MPV" else sigla
            numero = prop.get("numero", "")
            ano = prop.get("ano", "")
            code = f"{code_sigla} {numero}/{ano}".strip()
            tipo_extenso = _CAMARA_TIPO_LABELS.get(sigla, sigla or "Proposição")

            title = f"{code} — {_truncate_clean(ementa, 130)}"
            summary = f"{ementa} ({tipo_extenso} registrada na Câmara dos Deputados — {code})."
            link = f"https://www.camara.leg.br/proposicoesWeb/fichadetramitacao?idProposicao={prop_id}"
            pub_date = _parse_iso_or_now(prop.get("dataApresentacao") or "")
            off_doc = (
                enriched_docs[idx]
                if idx < len(enriched_docs) and isinstance(enriched_docs[idx], dict)
                else None
            )
            articles.append(await _build_article(client, source, title, summary, link, pub_date, official_doc=off_doc))
    except Exception as e:
        print(f"[Collector] Erro ao coletar Câmara API {source['name']}: {type(e).__name__} {e}")
    return articles


async def _fetch_senado_api(client: httpx.AsyncClient, source: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Coleta proposições e PECs do ano corrente via API Dados Abertos do Senado Federal."""
    headers = {
        "User-Agent": "Mozilla/5.0 prisma/1.0",
        "Accept": "application/json",
    }
    articles: List[Dict[str, Any]] = []
    feed_url = source.get("rss") or source.get("url")
    if "ano=" not in feed_url:
        sep = "&" if "?" in feed_url else "?"
        feed_url = f"{feed_url}{sep}ano={datetime.now(timezone.utc).year}"

    try:
        timeout = httpx.Timeout(12.0, connect=6.0)
        resp = await client.get(feed_url, headers=headers, timeout=timeout, follow_redirects=True)
        if resp.status_code != 200:
            print(f"[Collector] Senado API {source['name']} retornou status {resp.status_code}")
            return articles

        payload = resp.json()
        if not isinstance(payload, list):
            return articles

        sorted_items = sorted(
            payload,
            key=lambda x: str(x.get("dataUltimaAtualizacao") or x.get("dataApresentacao") or ""),
            reverse=True,
        )[:12]
        valid_items = [
            it for it in sorted_items
            if clean_html(str(it.get("identificacao") or "")) and clean_html(str(it.get("ementa") or ""))
        ]
        enrich_sem = asyncio.Semaphore(4)

        async def _safe_enrich_senado(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
            async with enrich_sem:
                try:
                    raw_id = item.get("id")
                    proc_id = int(raw_id) if raw_id is not None else None
                    return await enrich_senado_proposal(client, proc_id, item)
                except Exception:
                    return None

        enrich_targets = valid_items[:10]
        enriched_docs = await asyncio.gather(
            *[_safe_enrich_senado(it) for it in enrich_targets],
            return_exceptions=True,
        )

        for idx, item in enumerate(valid_items):
            identificacao = clean_html(str(item.get("identificacao") or ""))
            ementa = clean_html(str(item.get("ementa") or ""))

            codigo_materia = item.get("codigoMateria")
            link = (
                f"https://www25.senado.leg.br/web/atividade/materias/-/materia/{codigo_materia}"
                if codigo_materia
                else str(item.get("urlDocumento") or source.get("url") or "")
            )
            if not link:
                continue

            situacao = clean_html(str(item.get("situacaoAtual") or ""))
            autoria = _truncate_clean(str(item.get("autoria") or ""), 120)
            extra_parts = [p for p in [f"Situação: {situacao}" if situacao else "", f"Autoria: {autoria}" if autoria else ""] if p]
            summary = f"{ementa} ({' · '.join(extra_parts)})" if extra_parts else ementa

            title = f"{identificacao} — {_truncate_clean(ementa, 130)}"
            pub_date = _parse_iso_or_now(str(item.get("dataUltimaAtualizacao") or item.get("dataApresentacao") or ""))
            off_doc = (
                enriched_docs[idx]
                if idx < len(enriched_docs) and isinstance(enriched_docs[idx], dict)
                else None
            )
            articles.append(await _build_article(client, source, title, summary, link, pub_date, official_doc=off_doc))
    except Exception as e:
        print(f"[Collector] Erro ao coletar Senado API {source['name']}: {type(e).__name__} {e}")
    return articles


async def fetch_feed(client: httpx.AsyncClient, source: Dict[str, Any]) -> List[Dict[str, Any]]:
    feed_type = source.get("feed_type", "rss")
    if feed_type == "camara_api":
        return await _fetch_camara_api(client, source)
    if feed_type == "senado_api":
        return await _fetch_senado_api(client, source)

    headers = {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept": "application/rss+xml, application/xml, text/xml, */*"
    }
    articles = []
    feed_url = source.get("rss") or source.get("url")
    try:
        timeout = httpx.Timeout(12.0, connect=6.0)
        resp = await client.get(feed_url, headers=headers, timeout=timeout, follow_redirects=True)
        if resp.status_code != 200:
            print(f"[Collector] Fonte {source['name']} retornou status {resp.status_code}")
            return articles

        feed = feedparser.parse(resp.content)
        if not feed.entries:
            print(f"[Collector] Fonte {source['name']} não retornou artigos válidos")
            return articles

        for entry in feed.entries[:MAX_ARTICLES_PER_SOURCE]:
            link = getattr(entry, "link", "")
            if not link:
                continue

            title = clean_html(getattr(entry, "title", ""))
            if not title or len(title) < 5:
                continue

            summary = clean_html(getattr(entry, "summary", "") or getattr(entry, "description", ""))
            pub_date = parse_date(entry)
            articles.append(await _build_article(client, source, title, summary, link, pub_date))

    except Exception as e:
        print(f"[Collector] Erro ao coletar {source['name']}: {type(e).__name__} {e}")

    return articles

async def run_collector() -> Dict[str, Any]:
    sources = load_sources()
    total_collected = 0
    total_saved = 0
    results_by_source = {}
    
    # Throttle concurrency to 12 parallel requests to balance speed and stability
    sem = asyncio.Semaphore(12)
    
    async def fetch_with_sem(client: httpx.AsyncClient, src: Dict[str, Any]):
        async with sem:
            return await fetch_feed(client, src)
            
    async with httpx.AsyncClient() as client:
        tasks = [fetch_with_sem(client, s) for s in sources]
        feed_results = await asyncio.gather(*tasks, return_exceptions=True)
        
        for source, res in zip(sources, feed_results):
            if isinstance(res, list):
                saved_count = 0
                for art in res:
                    if save_article(art):
                        saved_count += 1
                total_collected += len(res)
                total_saved += saved_count
                results_by_source[source["name"]] = {"collected": len(res), "saved": saved_count}
            else:
                results_by_source[source["name"]] = {"error": str(res)}
                
    return {
        "status": "success",
        "total_collected": total_collected,
        "total_saved": total_saved,
        "sources_processed": len(sources),
        "details": results_by_source
    }

if __name__ == "__main__":
    from backend.database import init_db
    init_db()
    res = asyncio.run(run_collector())
    print(f"Coleta concluída: {res['total_saved']} artigos salvos de {res['sources_processed']} fontes.")
