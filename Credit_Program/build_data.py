#!/usr/bin/env python3
"""Download and normalize NCU 115 academic-year credit-program documents."""

from __future__ import annotations

import csv
import json
import re
import urllib.request
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parent
YEAR_DIR = ROOT / "115"
RULES_DIR = YEAR_DIR / "rules"
TEXT_DIR = YEAR_DIR / "text"
PAGE_URL = "https://course.ncu.edu.tw/p/412-1014-2059.php?Lang=zh-tw"


class TableParser(HTMLParser):
    """Collect physical table cells and their links without third-party HTML libs."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.rows: list[list[dict]] = []
        self.row: list[dict] | None = None
        self.cell: dict | None = None
        self.anchor: dict | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs = dict(attrs)
        if tag == "tr":
            self.row = []
        elif tag == "td" and self.row is not None:
            self.cell = {"text": "", "links": []}
            self.row.append(self.cell)
        elif tag == "a" and self.cell is not None:
            self.anchor = {
                "href": attrs.get("href") or "",
                "title": attrs.get("title") or "",
                "text": "",
            }

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self.anchor is not None:
            self.anchor["text"] = clean(self.anchor["text"])
            assert self.cell is not None
            self.cell["links"].append(self.anchor)
            self.anchor = None
        elif tag == "td":
            self.cell = None
        elif tag == "tr" and self.row is not None:
            self.rows.append(self.row)
            self.row = None

    def handle_data(self, data: str) -> None:
        if self.cell is not None:
            self.cell["text"] += data
            if self.anchor is not None:
                self.anchor["text"] += data


def clean(value: str) -> str:
    return " ".join(value.replace("\xa0", " ").split())


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "NCU-CreditProgram-Data/1.0"})
    with urllib.request.urlopen(request, timeout=45) as response:
        return response.read()


def parse_programs(page_html: str) -> list[dict]:
    parser = TableParser()
    parser.feed(page_html)
    programs: list[dict] = []
    current_unit = ""

    for cells in parser.rows:
        links = [link for cell in cells for link in cell["links"]]
        program_link = next(
            (
                link
                for link in links
                if "學分學程" in link["title"] and "選修辦法" not in link["title"]
            ),
            None,
        )
        if program_link is None:
            continue

        # In the source table, the first unit cell is row-spanned across its
        # programs. Later rows omit that cell, so carry the last explicit unit.
        first_cell_has_program = any(
            "學分學程" in link["title"] and "選修辦法" not in link["title"]
            for link in cells[0]["links"]
        )
        if not first_cell_has_program and clean(cells[0]["text"]):
            current_unit = clean(cells[0]["text"])

        rules_link = next(
            (link for link in links if "選修辦法" in link["title"] or link["text"] == "選修辦法"),
            None,
        )
        # The last three cells are application unit, contact, and cross-system
        # application flag, whether or not the row-spanned unit cell is present.
        tail = [clean(cell["text"]) for cell in cells[-3:]]
        homepage = urljoin(PAGE_URL, program_link["href"])
        rule_url = urljoin(PAGE_URL, rules_link["href"]) if rules_link else ""
        if not rule_url or urlparse(rule_url).path.lower().endswith(".php"):
            raise ValueError(f"Missing selection rules PDF for {program_link['text']}")

        programs.append(
            {
                "name": program_link["text"],
                "unit": current_unit,
                "programUrl": homepage,
                "selectionRulesUrl": rule_url,
                "applicationUnit": tail[0],
                "contact": tail[1],
                "crossUniversityApplication": tail[2].upper() == "V",
            }
        )

    if not programs:
        raise ValueError("No credit programs found on the source page")
    return programs


def main() -> None:
    YEAR_DIR.mkdir(parents=True, exist_ok=True)
    RULES_DIR.mkdir(parents=True, exist_ok=True)
    TEXT_DIR.mkdir(parents=True, exist_ok=True)

    page_bytes = fetch(PAGE_URL)
    page_html = page_bytes.decode("utf-8", errors="replace")
    (YEAR_DIR / "source_page.html").write_bytes(page_bytes)
    programs = parse_programs(page_html)

    unique_rule_urls = sorted({program["selectionRulesUrl"] for program in programs})
    documents: dict[str, dict] = {}
    for rule_url in unique_rule_urls:
        filename = Path(urlparse(rule_url).path).name
        if not re.fullmatch(r"115_[\w-]+\.pdf", filename):
            raise ValueError(f"Unexpected source PDF filename: {filename}")
        pdf_path = RULES_DIR / filename
        pdf_path.write_bytes(fetch(rule_url))
        reader = PdfReader(str(pdf_path))
        page_text = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(
            f"--- 第 {index} 頁 ---\n{content.strip()}"
            for index, content in enumerate(page_text, start=1)
        ).strip()
        text_path = TEXT_DIR / f"{pdf_path.stem}.txt"
        text_path.write_text(
            f"NCU Credit Program Selection Rules\n"
            f"Academic year: 115\n"
            f"Source: {rule_url}\n"
            f"Pages: {len(reader.pages)}\n\n{text}\n",
            encoding="utf-8",
        )
        documents[rule_url] = {
            "file": f"rules/{filename}",
            "textFile": f"text/{text_path.name}",
            "pages": len(reader.pages),
            "extractedCharacters": len(text),
            "textExtracted": bool(text),
        }

    for program in programs:
        program["selectionRulesFile"] = documents[program["selectionRulesUrl"]]["file"]
        program["selectionRulesTextFile"] = documents[program["selectionRulesUrl"]]["textFile"]

    dataset = {
        "university": "國立中央大學",
        "academicYear": 115,
        "retrieved": date.today().isoformat(),
        "sourcePage": PAGE_URL,
        "programCount": len(programs),
        "uniqueRuleDocumentCount": len(documents),
        "programs": programs,
        "documents": documents,
    }
    (YEAR_DIR / "programs.json").write_text(
        json.dumps(dataset, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    with (YEAR_DIR / "sources.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        fields = [
            "ProgramName",
            "Unit",
            "ProgramPage",
            "SelectionRules",
            "SelectionRulesFile",
            "ApplicationUnit",
            "Contact",
            "CrossUniversityApplication",
            "SourcePage",
        ]
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        for program in programs:
            writer.writerow(
                {
                    "ProgramName": program["name"],
                    "Unit": program["unit"],
                    "ProgramPage": program["programUrl"],
                    "SelectionRules": program["selectionRulesUrl"],
                    "SelectionRulesFile": program["selectionRulesFile"],
                    "ApplicationUnit": program["applicationUnit"],
                    "Contact": program["contact"],
                    "CrossUniversityApplication": program["crossUniversityApplication"],
                    "SourcePage": PAGE_URL,
                }
            )

    empty_text = [name for name, doc in documents.items() if not doc["textExtracted"]]
    print(
        f"Saved {len(programs)} programs and {len(documents)} unique rule PDFs "
        f"under {YEAR_DIR}; PDFs with no extractable text: {len(empty_text)}"
    )
    if empty_text:
        print("Scanned PDFs requiring OCR:")
        print("\n".join(empty_text))


if __name__ == "__main__":
    main()
