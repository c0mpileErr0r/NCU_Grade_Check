#!/usr/bin/env python3
"""Download and normalize NCU fields-of-specialty records and source PDFs."""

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
DATA_DIR = ROOT / "current"
RULES_DIR = DATA_DIR / "rules"
TEXT_DIR = DATA_DIR / "text"
PAGE_URL = "https://course.ncu.edu.tw/p/412-1014-1242.php?Lang=zh-tw"


class TableParser(HTMLParser):
    """Collect physical table cells and anchors without third-party HTML libs."""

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
    request = urllib.request.Request(url, headers={"User-Agent": "NCU-FieldsOfSpecialty-Data/1.0"})
    with urllib.request.urlopen(request, timeout=45) as response:
        return response.read()


def parse_field_name(value: str) -> dict:
    """Keep the source label and split the bilingual name and bracketed note."""
    match = re.match(r"^(.*?)(?:\s*\[([^\]]+)\])?$", value)
    label = clean(match.group(1)) if match else value
    note = clean(match.group(2)) if match and match.group(2) else ""
    parts = label.split(maxsplit=1)
    return {
        "displayName": value,
        "nameZh": parts[0] if parts else value,
        "nameEn": parts[1] if len(parts) > 1 else "",
        "note": note,
    }


def parse_fields(page_html: str) -> list[dict]:
    parser = TableParser()
    parser.feed(page_html)
    fields: list[dict] = []
    current_college = ""

    for cells in parser.rows:
        links = [link for cell in cells for link in cell["links"]]
        rules_link = next(
            (link for link in links if urlparse(link["href"]).path.lower().endswith(".pdf")),
            None,
        )
        if rules_link is None:
            continue

        if len(cells) >= 5:
            current_college = clean(cells[0]["text"])
            field_cell = cells[1]
        elif len(cells) == 4:
            field_cell = cells[0]
        else:
            raise ValueError(f"Unexpected field table row with {len(cells)} cells")

        label = clean(field_cell["text"])
        if not label or not current_college:
            raise ValueError(f"Missing field name or college for {rules_link['href']}")

        source_url = urljoin(PAGE_URL, rules_link["href"])
        source_filename = Path(urlparse(source_url).path).name
        if not re.fullmatch(r"\d+\.pdf", source_filename):
            raise ValueError(f"Unexpected selection rules filename: {source_filename}")

        names = parse_field_name(label)
        fields.append(
            {
                **names,
                "college": current_college,
                "responsibleUnit": clean(cells[-2]["text"]),
                "contact": clean(cells[-1]["text"]),
                "selectionRulesUrl": source_url,
                "selectionRulesLinkTitle": rules_link["title"],
                "selectionRulesLinkTitleMismatch": names["nameZh"] not in rules_link["title"],
                "selectionRulesFile": f"rules/{source_filename}",
                "selectionRulesTextFile": f"{Path(source_filename).stem}.txt",
                "selectionRulesOrganizedTextFile": f"text/{Path(source_filename).stem}.txt",
            }
        )

    if not fields:
        raise ValueError("No fields of specialty found on the source page")
    if len({field["selectionRulesUrl"] for field in fields}) != len(fields):
        raise ValueError("Duplicate source PDF found; check the source table")
    return fields


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    RULES_DIR.mkdir(parents=True, exist_ok=True)
    TEXT_DIR.mkdir(parents=True, exist_ok=True)

    page_bytes = fetch(PAGE_URL)
    page_html = page_bytes.decode("utf-8", errors="replace")
    (DATA_DIR / "source_page.html").write_bytes(page_bytes)
    fields = parse_fields(page_html)

    documents: dict[str, dict] = {}
    for field in fields:
        source_url = field["selectionRulesUrl"]
        filename = Path(urlparse(source_url).path).name
        pdf_path = RULES_DIR / filename
        pdf_path.write_bytes(fetch(source_url))
        reader = PdfReader(str(pdf_path))
        page_text = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(
            f"--- 第 {index} 頁 ---\n{content.strip()}"
            for index, content in enumerate(page_text, start=1)
        ).strip()
        formatted_text = (
            f"NCU Field of Specialty Selection Rules\n"
            f"Source: {source_url}\n"
            f"Pages: {len(reader.pages)}\n\n{text}\n"
        )
        text_path = TEXT_DIR / f"{Path(filename).stem}.txt"
        text_path.write_text(formatted_text, encoding="utf-8")
        (DATA_DIR / text_path.name).write_text(formatted_text, encoding="utf-8")
        documents[source_url] = {
            "file": f"rules/{filename}",
            "textFile": f"text/{text_path.name}",
            "flatTextFile": text_path.name,
            "pages": len(reader.pages),
            "extractedCharacters": len(text),
            "textExtracted": bool(text),
        }

    dataset = {
        "university": "國立中央大學",
        "datasetTitle": "國立中央大學領域專長模組課程",
        "retrieved": date.today().isoformat(),
        "sourcePage": PAGE_URL,
        "fieldCount": len(fields),
        "uniqueRuleDocumentCount": len(documents),
        "fields": fields,
        "documents": documents,
    }
    (DATA_DIR / "fields.json").write_text(
        json.dumps(dataset, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    with (DATA_DIR / "sources.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        columns = [
            "FieldName",
            "NameEnglish",
            "College",
            "ResponsibleUnit",
            "Contact",
            "Notes",
            "SelectionRules",
            "SelectionRulesLinkTitle",
            "SelectionRulesLinkTitleMismatch",
            "SelectionRulesFile",
            "SelectionRulesTextFile",
            "SourcePage",
        ]
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        for field in fields:
            writer.writerow(
                {
                    "FieldName": field["nameZh"],
                    "NameEnglish": field["nameEn"],
                    "College": field["college"],
                    "ResponsibleUnit": field["responsibleUnit"],
                    "Contact": field["contact"],
                    "Notes": field["note"],
                    "SelectionRules": field["selectionRulesUrl"],
                    "SelectionRulesLinkTitle": field["selectionRulesLinkTitle"],
                    "SelectionRulesLinkTitleMismatch": field["selectionRulesLinkTitleMismatch"],
                    "SelectionRulesFile": field["selectionRulesFile"],
                    "SelectionRulesTextFile": field["selectionRulesTextFile"],
                    "SourcePage": PAGE_URL,
                }
            )

    empty_text = [url for url, doc in documents.items() if not doc["textExtracted"]]
    print(
        f"Saved {len(fields)} fields and {len(documents)} rule text files under {DATA_DIR}; "
        f"PDFs with no extractable text: {len(empty_text)}"
    )
    if empty_text:
        print("PDFs requiring OCR:")
        print("\n".join(empty_text))


if __name__ == "__main__":
    main()
