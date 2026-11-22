"""Extração e parsing de documentos legislativos oficiais (Câmara e Senado).

Utilizado tanto no pipeline assíncrono do GitHub Actions (pypdf) quanto na
validação do proxy de PDFs oficiais em backend/api/routes.py.
"""

from __future__ import annotations

import io
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
import httpx

MAX_OFFICIAL_PDF_BYTES = 4 * 1024 * 1024

OFFICIAL_PDF_ALLOWLIST = (
    re.compile(r"^https://www\.camara\.leg\.br/proposicoesWeb/prop_mostrarintegra\?codteor=\d+$"),
    re.compile(r"^https://legis\.senado\.(?:gov|leg)\.br/sdleg-getter/dadosabertos/documento/[A-Za-z0-9-]+$"),
)

_NORM_CODES: Tuple[Tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"\bC[óo]digo Penal\b", re.I), "Código Penal (DL 2.848/1940)", "urn:lex:br:federal:decreto.lei:1940;2848"),
    (re.compile(r"\bC[óo]digo Civil\b", re.I), "Código Civil (Lei 10.406/2002)", "urn:lex:br:federal:lei:2002;10406"),
    (re.compile(r"\b(?:C[óo]digo Tribut[áa]rio Nacional|CTN)\b", re.I), "Código Tributário Nacional (Lei 5.172/1966)", "urn:lex:br:federal:lei:1966;5172"),
    (re.compile(r"\b(?:Consolida[çc][ãa]o das Leis do Trabalho|CLT)\b", re.I), "CLT (DL 5.452/1943)", "urn:lex:br:federal:decreto.lei:1943;5452"),
    (re.compile(r"\bC[óo]digo de Defesa do Consumidor\b", re.I), "Código de Defesa do Consumidor (Lei 8.078/1990)", "urn:lex:br:federal:lei:1990;8078"),
    (re.compile(r"\bC[óo]digo Eleitoral\b", re.I), "Código Eleitoral (Lei 4.737/1965)", "urn:lex:br:federal:lei:1965;4737"),
    (re.compile(r"\bEstatuto da Crian[çc]a e do Adolescente\b", re.I), "ECA (Lei 8.069/1990)", "urn:lex:br:federal:lei:1990;8069"),
    (re.compile(r"\bC[óo]digo de Processo Civil\b", re.I), "Código de Processo Civil (Lei 13.105/2015)", "urn:lex:br:federal:lei:2015;13105"),
    (re.compile(r"\bC[óo]digo de Processo Penal\b", re.I), "Código de Processo Penal (DL 3.689/1941)", "urn:lex:br:federal:decreto.lei:1941;3689"),
)

_PARAGRAPH_START_RE = re.compile(
    r"^(?:"
    r"[\"“]?\s*Art\.\s*\d|"
    r"§\s*\d|"
    r"Par[áa]grafo\s+[úu]nico|"
    r"[IVXLCDM]+\s*[-–]|"
    r"[a-z]\)\s|"
    r"\d+\.?\s*[A-ZÀ-Ý][a-zà-ÿ]|"
    r"JUSTIFICA[ÇC][ÃA]O\b|"
    r"JUSTIFICATIVA\b|"
    r"EXPOSI[ÇC][ÃA]O DE MOTIVOS\b|"
    r"(?:EMI|EXM|EM)\s+n[º°o.]|"
    r"Senhor(?:a)?\s+Presidente|"
    r"O\s+CONGRESSO\s+NACIONAL|"
    r"As\s+Mesas\s+da\s+C[âa]mara"
    r")",
    re.I,
)

_SECTION_HEADING_LINE_RE = re.compile(
    r"^(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS[^\n]*|(?:EMI|EXM|EM)\s+n[º°o.]?\s*[\d./-]+[^\n]*)$",
    re.I,
)

_SECTION_SPLIT_RE = re.compile(
    r"(?im)^\s*(?:(?:JUSTIFICA[ÇC][ÃA]O|JUSTIFICATIVA)(?:\s*:)?(?=\s|$)|EXPOSI[ÇC][ÃA]O\s+DE\s+MOTIVOS[^\n]*|(?:EMI|EXM|EM)\s+n[º°o.]?\s*[\d./-]+[^\n]*)"
)

_HEADER_FOOTER_LINE_PATTERNS = (
    re.compile(r"^SENADO FEDERAL$", re.I),
    re.compile(r"^C[ÂA]MARA DOS DEPUTADOS$", re.I),
    re.compile(r"^Gabinete d[oa] Senador.*$", re.I),
    re.compile(r"^Ala\s+.+CEP\s+\d.*$", re.I),
    re.compile(r"^Fone:\s*\(\d{2}\).*$", re.I),
    re.compile(r"^E-?mail:\s*\S+@\S+.*$", re.I),
    re.compile(r"^SF/\d+\.\d+-\d+$", re.I),
    re.compile(r"^\*CD\d+\*.*$"),
    re.compile(r"^input_\d+.*$", re.I),
    re.compile(r"^Autenticado Eletronicamente.*$", re.I),
    re.compile(r"^Apresenta[çc][ãa]o:\s*\d{2}/\d{2}/\d{4}.*$", re.I),
    re.compile(r"^\d{1,3}$"),
)


def is_allowed_official_pdf_url(url: str) -> bool:
    """Valida URL contra allowlist estrita de documentos PDF da Câmara e do Senado."""
    if not url or not isinstance(url, str):
        return False
    candidate = url.strip()
    return any(pattern.match(candidate) for pattern in OFFICIAL_PDF_ALLOWLIST)


def extract_text_from_pdf_bytes(pdf_bytes: bytes, max_pages: int = 12) -> Tuple[str, int]:
    """Extrai texto bruto das primeiras páginas de um PDF oficial."""
    if not pdf_bytes:
        return "", 0
    try:
        from pypdf import PdfReader
    except ImportError:
        return "", 0

    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        total_pages = len(reader.pages)
        chunks: List[str] = []
        for page in reader.pages[:max_pages]:
            txt = page.extract_text() or ""
            if txt.strip():
                chunks.append(txt)
        return "\n".join(chunks), total_pages
    except Exception:
        return "", 0


def _is_noise_line(line: str) -> bool:
    if not line:
        return False
    return any(pat.match(line) for pat in _HEADER_FOOTER_LINE_PATTERNS)


def clean_legislative_text(raw: str) -> str:
    """Remove carimbos repetitivos, une hifenizações e reconstrói parágrafos legislativos."""
    if not raw:
        return ""

    text = (
        raw.replace("\ufb00", "ff")
        .replace("\ufb01", "fi")
        .replace("\ufb02", "fl")
        .replace("\ufb03", "ffi")
        .replace("\ufb04", "ffl")
        .replace("\r\n", "\n")
        .replace("\r", "\n")
    )
    text = re.sub(r"(\w)-\n([a-zà-ÿ])", r"\1\2", text)

    cleaned_lines: List[str] = []
    for raw_line in text.split("\n"):
        line = re.sub(r"[ \t]+", " ", raw_line).strip()
        if _is_noise_line(line):
            continue
        cleaned_lines.append(line)

    paragraphs: List[str] = []
    current = ""
    for line in cleaned_lines:
        if not line:
            if current:
                paragraphs.append(current)
                current = ""
            continue
        if _PARAGRAPH_START_RE.match(line):
            if current:
                paragraphs.append(current)
            current = line
        elif not current:
            current = line
        elif (
            _SECTION_HEADING_LINE_RE.match(current)
            or (
                re.match(r"^(?:PROPOSTA DE EMENDA|PROJETO DE LEI|MEDIDA PROVIS[ÓO]RIA)", current, re.I)
                and len(current) < 95
            )
            or (current.endswith((".", ":", ";", "!", "?", "”", '"')) and line[:1].isupper() and len(current) > 85)
        ):
            paragraphs.append(current)
            current = line
        else:
            current = f"{current} {line}"

    if current:
        paragraphs.append(current)

    normalized = "\n\n".join(p.strip() for p in paragraphs if p.strip())
    return re.sub(r"\n{3,}", "\n\n", normalized).strip()


def _cap_text(text: str, limit: int) -> str:
    cleaned = text.strip()
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[:limit].rsplit(" ", 1)[0].rstrip(",;:")
    return f"{cut}…"


def split_legislative_sections(cleaned: str) -> Dict[str, Optional[str]]:
    """Separa texto normativo (artigos) e justificação/exposição de motivos."""
    if not cleaned:
        return {"normativeText": None, "justification": None, "rawExcerpt": None}

    match = _SECTION_SPLIT_RE.search(cleaned)
    if match:
        before = cleaned[: match.start()].strip()
        after = cleaned[match.end() :].strip()
        return {
            "normativeText": _cap_text(before, 6000) if before else None,
            "justification": _cap_text(after, 5000) if after else None,
            "rawExcerpt": None,
        }

    has_articles = bool(re.search(r"(?m)^(?:\"|“)?Art\.\s*\d", cleaned))
    if has_articles:
        return {
            "normativeText": _cap_text(cleaned, 6000),
            "justification": None,
            "rawExcerpt": None,
        }

    return {
        "normativeText": None,
        "justification": None,
        "rawExcerpt": _cap_text(cleaned, 6000),
    }


def _norm_law_num(num: str) -> str:
    return re.sub(r"\.", "", num).strip()


def extract_cited_laws(text: str) -> List[Dict[str, str]]:
    """Identifica Constituição, ADCT, Leis, LCs, Decretos-Lei e Códigos citados no texto."""
    if not text:
        return []

    refs: List[Dict[str, str]] = []
    seen_urls = set()

    def add_ref(label: str, urn: str) -> None:
        url = f"https://normas.leg.br/?urn={urn}"
        if url in seen_urls or len(refs) >= 6:
            return
        seen_urls.add(url)
        refs.append({"label": label, "url": url})

    # Constituição Federal & ADCT
    if re.search(r"\b(?:Constitui[çc][ãa]o Federal|Constitui[çc][ãa]o da Rep[úu]blica|ADCT|Ato das Disposi[çc][õo]es Constitucionais Transit[óo]rias)\b", text, re.I):
        art_matches = re.findall(r"\bart\.\s*(\d+[A-Za-z-]*)(?!\s*º)", text)
        unique_arts = list(dict.fromkeys(art_matches))[:3]
        has_adct = bool(re.search(r"\b(?:ADCT|Disposi[çc][õo]es Constitucionais Transit[óo]rias)\b", text, re.I))
        base = "Constituição Federal / ADCT" if has_adct else "Constituição Federal de 1988"
        label = f"{base} ({', '.join(f'art. {a}' for a in unique_arts)})" if unique_arts else base
        add_ref(label, "urn:lex:br:federal:constituicao:1988-10-05;1988")

    # Leis Complementares
    lc_re = re.compile(
        r"\b(?:Lei Complementar|LC)\s*(?:n[º°o.]*\s*)?(\d+(?:\.\d+)*)(?:\s*,\s*de\s+[^,\n]{3,35}\s+de\s+|\/)(\d{4})\b",
        re.I,
    )
    for num, year in lc_re.findall(text):
        add_ref(f"Lei Complementar nº {num}/{year}", f"urn:lex:br:federal:lei.complementar:{year};{_norm_law_num(num)}")

    # Leis Ordinárias
    lei_re = re.compile(
        r"(?<!Complementar\s)\bLei\s*(?:n[º°o.]*\s*)?(\d+(?:\.\d+)*)(?:\s*,\s*de\s+[^,\n]{3,35}\s+de\s+|\/)(\d{4})\b",
        re.I,
    )
    for num, year in lei_re.findall(text):
        add_ref(f"Lei nº {num}/{year}", f"urn:lex:br:federal:lei:{year};{_norm_law_num(num)}")

    # Decretos-Lei
    dl_re = re.compile(
        r"\bDecreto-Lei\s*(?:n[º°o.]*\s*)?(\d+(?:\.\d+)*)(?:\s*,\s*de\s+[^,\n]{3,35}\s+de\s+|\/)(\d{4})\b",
        re.I,
    )
    for num, year in dl_re.findall(text):
        add_ref(f"Decreto-Lei nº {num}/{year}", f"urn:lex:br:federal:decreto.lei:{year};{_norm_law_num(num)}")

    # Códigos principais por nome
    for pattern, label, urn in _NORM_CODES:
        if pattern.search(text):
            add_ref(label, urn)

    return refs


async def _download_official_pdf(client: httpx.AsyncClient, pdf_url: str) -> bytes:
    if not is_allowed_official_pdf_url(pdf_url):
        return b""
    try:
        resp = await client.get(
            pdf_url,
            headers={"User-Agent": "Mozilla/5.0 prisma/1.0", "Accept": "application/pdf,*/*"},
            timeout=httpx.Timeout(12.0, connect=6.0),
            follow_redirects=True,
        )
        if resp.status_code != 200:
            return b""
        if len(resp.content) > MAX_OFFICIAL_PDF_BYTES:
            return b""
        content_type = (resp.headers.get("content-type") or "").lower()
        if "pdf" not in content_type and not resp.content.startswith(b"%PDF"):
            return b""
        return resp.content
    except Exception:
        return b""


def _build_official_doc(
    *,
    pdf_url: Optional[str],
    proposal_id: Optional[str],
    house: str,
    authors: List[str],
    status: Optional[str],
    dispatch: Optional[str],
    keywords: List[str],
    raw_text: str,
    page_count: Optional[int],
    ementa: str,
) -> Dict[str, Any]:
    cleaned = clean_legislative_text(raw_text) if raw_text else ""
    sections = split_legislative_sections(cleaned) if cleaned else {"normativeText": None, "justification": None, "rawExcerpt": None}
    cited_laws = extract_cited_laws(f"{ementa}\n{cleaned}")
    return {
        "pdfUrl": pdf_url,
        "proposalId": proposal_id,
        "house": house,
        "authors": authors[:15],
        "status": status,
        "dispatch": dispatch,
        "keywords": keywords[:10],
        "normativeText": sections["normativeText"],
        "justification": sections["justification"],
        "rawExcerpt": sections["rawExcerpt"],
        "pageCount": page_count if page_count else None,
        "citedLaws": cited_laws,
        "extractedAt": datetime.now(timezone.utc).isoformat() if cleaned else None,
    }


async def enrich_camara_proposal(
    client: httpx.AsyncClient, prop_id: int, ementa: str
) -> Optional[Dict[str, Any]]:
    """Busca metadados detalhados, autores e inteiro teor PDF de uma proposição da Câmara."""
    headers = {"User-Agent": "Mozilla/5.0 prisma/1.0", "Accept": "application/json"}
    detail_url = f"https://dadosabertos.camara.leg.br/api/v2/proposicoes/{prop_id}"
    autores_url = f"https://dadosabertos.camara.leg.br/api/v2/proposicoes/{prop_id}/autores"

    try:
        detail_resp = await client.get(detail_url, headers=headers, timeout=10.0)
        if detail_resp.status_code != 200:
            return None
        dados = (detail_resp.json() or {}).get("dados") or {}
    except Exception:
        return None

    authors: List[str] = []
    try:
        aut_resp = await client.get(autores_url, headers=headers, timeout=8.0)
        if aut_resp.status_code == 200:
            for a in (aut_resp.json() or {}).get("dados") or []:
                nome = str(a.get("nome") or "").strip()
                if nome and nome not in authors:
                    authors.append(nome)
    except Exception:
        pass

    status_info = dados.get("statusProposicao") or {}
    status = str(status_info.get("descricaoSituacao") or "").strip() or None
    dispatch = str(status_info.get("despacho") or "").strip() or None
    if dispatch and len(dispatch) > 450:
        dispatch = _cap_text(dispatch, 450)

    kw_raw = str(dados.get("keywords") or "").strip()
    keywords = [k.strip() for k in kw_raw.split(";") if k.strip()] if kw_raw else []

    raw_pdf_url = str(dados.get("urlInteiroTeor") or "").strip() or None
    pdf_url = raw_pdf_url if (raw_pdf_url and is_allowed_official_pdf_url(raw_pdf_url)) else None

    raw_text = ""
    page_count: Optional[int] = None
    if pdf_url:
        pdf_bytes = await _download_official_pdf(client, pdf_url)
        if pdf_bytes:
            raw_text, pages = extract_text_from_pdf_bytes(pdf_bytes)
            page_count = pages or None

    return _build_official_doc(
        pdf_url=pdf_url,
        proposal_id=str(prop_id),
        house="camara",
        authors=authors,
        status=status,
        dispatch=dispatch,
        keywords=keywords,
        raw_text=raw_text,
        page_count=page_count,
        ementa=ementa,
    )


async def enrich_senado_proposal(
    client: httpx.AsyncClient, processo_id: Optional[int], item: Dict[str, Any]
) -> Optional[Dict[str, Any]]:
    """Busca metadados detalhados, autoria e documento PDF de uma proposição do Senado."""
    headers = {"User-Agent": "Mozilla/5.0 prisma/1.0", "Accept": "application/json"}
    ementa = str(item.get("ementa") or "").strip()
    raw_pdf_url = str(item.get("urlDocumento") or "").strip() or None
    authors: List[str] = []
    keywords: List[str] = []

    if processo_id:
        try:
            detail_resp = await client.get(
                f"https://legis.senado.leg.br/dadosabertos/processo/{processo_id}?v=1",
                headers=headers,
                timeout=10.0,
            )
            if detail_resp.status_code == 200:
                detail = detail_resp.json() or {}
                doc_meta = detail.get("documento") or {}
                if not raw_pdf_url and doc_meta.get("url"):
                    raw_pdf_url = str(doc_meta["url"]).strip()
                idx_raw = str(doc_meta.get("indexacao") or "").strip().strip(".")
                if idx_raw:
                    keywords = [k.strip(" .") for k in idx_raw.split(",") if k.strip(" .")]
                for a in doc_meta.get("autoria") or []:
                    if isinstance(a, dict) and a.get("autor"):
                        nome = str(a["autor"]).strip()
                        partido = str(a.get("siglaPartido") or "").strip()
                        uf = str(a.get("uf") or "").strip()
                        suffix = f" ({'/'.join(p for p in (partido, uf) if p)})" if (partido or uf) else ""
                        label = f"{nome}{suffix}"
                        if label not in authors:
                            authors.append(label)
        except Exception:
            pass

    if not authors and item.get("autoria"):
        authors = [a.strip() for a in str(item["autoria"]).split(",") if a.strip()][:15]

    pdf_url = raw_pdf_url if (raw_pdf_url and is_allowed_official_pdf_url(raw_pdf_url)) else None
    raw_text = ""
    page_count: Optional[int] = None
    if pdf_url:
        pdf_bytes = await _download_official_pdf(client, pdf_url)
        if pdf_bytes:
            raw_text, pages = extract_text_from_pdf_bytes(pdf_bytes)
            page_count = pages or None

    status = str(item.get("situacaoAtual") or "").strip() or None
    return _build_official_doc(
        pdf_url=pdf_url,
        proposal_id=str(processo_id or item.get("codigoMateria") or "") or None,
        house="senado",
        authors=authors,
        status=status,
        dispatch=None,
        keywords=keywords,
        raw_text=raw_text,
        page_count=page_count,
        ementa=ementa,
    )
