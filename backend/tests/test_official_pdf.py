import unittest

from backend.ingestion.official_pdf import (
    clean_legislative_text,
    extract_cited_laws,
    is_allowed_official_pdf_url,
    split_legislative_sections,
)


class TestOfficialPdfHelpers(unittest.TestCase):
    def test_allowlist_valid_and_ssrf_rejected(self):
        self.assertTrue(
            is_allowed_official_pdf_url(
                "https://www.camara.leg.br/proposicoesWeb/prop_mostrarintegra?codteor=3190384"
            )
        )
        self.assertTrue(
            is_allowed_official_pdf_url(
                "https://legis.senado.gov.br/sdleg-getter/dadosabertos/documento/dab86858-f66e-47bb-8d42-571539255f78"
            )
        )
        self.assertTrue(
            is_allowed_official_pdf_url(
                "https://legis.senado.leg.br/sdleg-getter/dadosabertos/documento/abc123-xyz"
            )
        )

        invalid_urls = [
            "",
            "http://www.camara.leg.br/proposicoesWeb/prop_mostrarintegra?codteor=123",
            "https://www.camara.leg.br/proposicoesWeb/prop_mostrarintegra?codteor=123&extra=http://evil",
            "https://evil.com/https://www.camara.leg.br/proposicoesWeb/prop_mostrarintegra?codteor=123",
            "https://127.0.0.1/latest.pdf",
            "https://169.254.169.254/latest/meta-data/",
            "https://legis.senado.gov.br/sdleg-getter/dadosabertos/documento/../../../etc/passwd",
        ]
        for bad in invalid_urls:
            self.assertFalse(is_allowed_official_pdf_url(bad), f"Deveria rejeitar: {bad}")

    def test_clean_legislative_text_removes_noise_and_joins_hyphenation(self):
        raw = (
            "SENADO FEDERAL\n"
            "Gabinete do Senador Exemplo\n"
            "Ala Nilo Coelho - CEP 70.165-900\n"
            "Fone: (61) 3303-1177\n"
            "E-mail: sen.exemplo@senado.leg.br\n"
            "1\n"
            "PROPOSTA DE EMENDA À CONSTITUIÇÃO\n"
            "Art. 1º A Constitui-\nção Federal passa a vigorar.\n"
            "*CD266041629700*\n"
            "Autenticado Eletronicamente\n"
            "JUSTIFICAÇÃO\n"
            "A presente proposta busca maior segurança jurídica.\n"
            "SF/24861.90811-02\n"
        )
        cleaned = clean_legislative_text(raw)
        self.assertNotIn("SENADO FEDERAL", cleaned)
        self.assertNotIn("Gabinete do Senador", cleaned)
        self.assertNotIn("CD266041629700", cleaned)
        self.assertNotIn("SF/24861.90811-02", cleaned)
        self.assertIn("Constituição Federal passa a vigorar.", cleaned)
        self.assertIn("JUSTIFICAÇÃO", cleaned)

    def test_split_sections_with_justificacao(self):
        cleaned = (
            "PROPOSTA DE EMENDA À CONSTITUIÇÃO\n\n"
            "Art. 1º Altera o art. 102 da Constituição Federal.\n\n"
            "JUSTIFICAÇÃO\n\n"
            "Busca reequilibrar competências originárias entre STF e STJ."
        )
        res = split_legislative_sections(cleaned)
        self.assertIsNotNone(res["normativeText"])
        self.assertIn("Art. 1º", res["normativeText"])
        self.assertEqual(
            res["justification"],
            "Busca reequilibrar competências originárias entre STF e STJ.",
        )
        self.assertIsNone(res["rawExcerpt"])

    def test_split_sections_with_exposicao_de_motivos(self):
        cleaned = (
            "Medida Provisória nº 1.290/2026\n\n"
            "Art. 1º Fica instituído programa emergencial.\n\n"
            "EXPOSIÇÃO DE MOTIVOS\n\n"
            "Senhor Presidente, submeto a presente Medida Provisória."
        )
        res = split_legislative_sections(cleaned)
        self.assertIn("Art. 1º", res["normativeText"])
        self.assertIn("Senhor Presidente", res["justification"])
        self.assertIsNone(res["rawExcerpt"])

    def test_split_sections_pl_without_justification(self):
        cleaned = (
            "Altera a Lei nº 14.172, de 10 de junho de 2021.\n\n"
            "Art. 1º O § 3º do art. 2º passa a vigorar até 2028."
        )
        res = split_legislative_sections(cleaned)
        self.assertIsNotNone(res["normativeText"])
        self.assertIsNone(res["justification"])
        self.assertIsNone(res["rawExcerpt"])

    def test_extract_cited_laws(self):
        text = (
            "Altera o inciso I do art. 102 e o art. 105 da Constituição Federal de 1988, "
            "bem como a Lei nº 8.742, de 7 de dezembro de 1993, a Lei Complementar nº 101/2000 "
            "e o Código Penal."
        )
        refs = extract_cited_laws(text)
        urls = [r["url"] for r in refs]
        labels = " | ".join(r["label"] for r in refs)
        self.assertIn("https://normas.leg.br/?urn=urn:lex:br:federal:constituicao:1988-10-05;1988", urls)
        self.assertIn("https://normas.leg.br/?urn=urn:lex:br:federal:lei:1993;8742", urls)
        self.assertIn("https://normas.leg.br/?urn=urn:lex:br:federal:lei.complementar:2000;101", urls)
        self.assertIn("https://normas.leg.br/?urn=urn:lex:br:federal:decreto.lei:1940;2848", urls)
        self.assertIn("art. 102", labels)


if __name__ == "__main__":
    unittest.main()
