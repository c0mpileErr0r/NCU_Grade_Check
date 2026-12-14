#!/usr/bin/env python3
"""Download and normalize NCU 114 academic-year minor requirements."""

from __future__ import annotations

import csv
from datetime import date
from html.parser import HTMLParser
from io import BytesIO
import json
from pathlib import Path
import re
import urllib.request
from urllib.parse import urljoin, urlparse

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parent
PAGE_URL = "https://pdc.adm.ncu.edu.tw/p/426-1019-10.php?Lang=zh-tw"


def clean(value: str) -> str:
    return " ".join(value.replace("\xa0", " ").split())


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "NCU-Minor-Data/1.0"})
    with urllib.request.urlopen(request, timeout=45) as response:
        return response.read()


class MenuParser(HTMLParser):
    """Read the faculty accordion menu and its linked minor PDFs."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.menu_depth = 0
        self.group_depth: int | None = None
        self.group_name = ""
        self.current_li_depth = 0
        self.anchor: dict | None = None
        self.minors: list[dict] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs = dict(attrs)
        if tag == "ul" and "cgmenu" in (attrs.get("class") or "").split():
            self.menu_depth = 1
        elif self.menu_depth and tag == "ul":
            self.menu_depth += 1

        if self.menu_depth and tag == "li":
            classes = (attrs.get("class") or "").split()
            if self.group_depth is None and "list-group-item" in classes:
                self.group_depth = 1
                self.group_name = ""
                self.current_li_depth = 1
            elif self.group_depth is not None:
                self.group_depth += 1

        if self.menu_depth and tag == "a":
            self.anchor = {"href": attrs.get("href") or "", "text": ""}

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self.anchor is not None:
            anchor = {"href": self.anchor["href"], "text": clean(self.anchor["text"])}
            if self.group_depth == 1 and anchor["href"].startswith("javascript:"):
                self.group_name = anchor["text"]
            elif self.group_depth is not None and urlparse(anchor["href"]).path.lower().endswith(".pdf"):
                self.minors.append({"college": self.group_name, **anchor})
            self.anchor = None

        if self.menu_depth and tag == "li" and self.group_depth is not None:
            self.group_depth -= 1
            if self.group_depth == 0:
                self.group_depth = None
                self.group_name = ""
        elif tag == "ul" and self.menu_depth:
            self.menu_depth -= 1

    def handle_data(self, data: str) -> None:
        if self.anchor is not None:
            self.anchor["text"] += data


def parse_minors(page_html: str) -> list[dict]:
    parser = MenuParser()
    parser.feed(page_html)
    minors = []
    for item in parser.minors:
        name = clean(item["text"])
        url = urljoin(PAGE_URL, item["href"])
        filename = Path(urlparse(url).path).name
        if not name or not item["college"] or not re.fullmatch(r"\d+\.pdf", filename):
            raise ValueError(f"Invalid minor entry: {item}")
        minors.append(
            {
                "name": name,
                "college": item["college"],
                "requirementsUrl": url,
                "requirementsTextFile": f"{Path(filename).stem}.txt",
            }
        )
    if not minors:
        raise ValueError("No minor programs found in source page")
    return minors


def main() -> None:
    page_bytes = fetch(PAGE_URL)
    page_html = page_bytes.decode("utf-8", errors="replace")
    (ROOT / "source_page.html").write_bytes(page_bytes)
    minors = parse_minors(page_html)

    documents: dict[str, dict] = {}
    for url in sorted({minor["requirementsUrl"] for minor in minors}):
        pdf_bytes = fetch(url)
        reader = PdfReader(BytesIO(pdf_bytes))
        page_text = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(
            f"--- 第 {index} 頁 ---\n{content.strip()}"
            for index, content in enumerate(page_text, start=1)
        ).strip()
        filename = f"{Path(urlparse(url).path).stem}.txt"
        (ROOT / filename).write_text(
            f"NCU Minor Requirements\n"
            f"Academic year: 114\n"
            f"Source: {url}\n"
            f"Pages: {len(reader.pages)}\n\n{text}\n",
            encoding="utf-8",
        )
        documents[url] = {
            "file": filename,
            "pages": len(reader.pages),
            "extractedCharacters": len(text),
            "textExtracted": bool(text),
        }

    for minor in minors:
        minor["requirementsTextFile"] = documents[minor["requirementsUrl"]]["file"]

    match = re.search(r"(\d{3})學年度", page_html)
    academic_year = int(match.group(1)) if match else None
    dataset = {
        "university": "國立中央大學",
        "academicYear": academic_year,
        "datasetTitle": "國立中央大學各輔系(所)應修科目及規定目次表",
        "retrieved": date.today().isoformat(),
        "sourcePage": PAGE_URL,
        "minorCount": len(minors),
        "uniqueDocumentCount": len(documents),
        "minors": minors,
        "documents": documents,
    }
    (ROOT / "minors.json").write_text(
        json.dumps(dataset, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    columns = ["College", "MinorName", "RequirementsURL", "RequirementsTextFile", "SourcePage"]
    with (ROOT / "sources.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        for minor in minors:
            writer.writerow(
                {
                    "College": minor["college"],
                    "MinorName": minor["name"],
                    "RequirementsURL": minor["requirementsUrl"],
                    "RequirementsTextFile": minor["requirementsTextFile"],
                    "SourcePage": PAGE_URL,
                }
            )

    empty_text = [url for url, document in documents.items() if not document["textExtracted"]]
    print(f"Saved {len(minors)} minor entries and {len(documents)} unique requirement text files under {ROOT}")
    print(f"Academic year: {academic_year}; PDFs with no extractable text: {len(empty_text)}")
    if empty_text:
        print("PDFs requiring OCR: " + ", ".join(empty_text))


if __name__ == "__main__":
    main()
