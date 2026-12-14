#!/usr/bin/env python3
"""Download and normalize NCU micro-program listings and course plans."""

from __future__ import annotations

import csv
from datetime import date
from html.parser import HTMLParser
from io import BytesIO
import json
import re
from pathlib import Path
import urllib.request
from urllib.parse import urljoin

from pypdf import PdfReader


ROOT = Path(__file__).resolve().parent
PAGE_URL = "https://course.ncu.edu.tw/p/412-1014-1239.php?Lang=zh-tw"


def clean(value: str) -> str:
    return " ".join(value.replace("\xa0", " ").split())


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "NCU-MicroProgram-Data/1.0"})
    with urllib.request.urlopen(request, timeout=45) as response:
        return response.read()


class ListingParser(HTMLParser):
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
            self.anchor = {"href": attrs.get("href") or "", "title": attrs.get("title") or "", "text": ""}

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


class DetailParser(HTMLParser):
    """Extract readable text and links from a page's main meditor content."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_content = False
        self.content_depth = 0
        self.skip_depth = 0
        self.parts: list[str] = []
        self.links: list[dict] = []
        self.anchor: dict | None = None
        self.page_title = ""
        self.in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs = dict(attrs)
        if tag == "title":
            self.in_title = True
        if not self.in_content and tag == "div" and "meditor" in (attrs.get("class") or "").split():
            self.in_content = True
            self.content_depth = 1
        elif self.in_content and tag == "div":
            self.content_depth += 1
        if self.in_content and tag in {"script", "style"}:
            self.skip_depth += 1
        if self.in_content and tag == "a":
            self.anchor = {"text": "", "href": attrs.get("href") or ""}
        if self.in_content and tag in {"p", "h1", "h2", "h3", "li", "br"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self.in_title = False
        if self.in_content and tag in {"script", "style"} and self.skip_depth:
            self.skip_depth -= 1
        if tag == "a" and self.anchor is not None:
            self.anchor["text"] = clean(self.anchor["text"])
            self.links.append(self.anchor)
            self.anchor = None
        if self.in_content and tag in {"p", "h1", "h2", "h3", "li", "br"}:
            self.parts.append("\n")
        if self.in_content and tag == "div":
            self.content_depth -= 1
            if self.content_depth == 0:
                self.in_content = False

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.page_title += data
        if self.in_content and not self.skip_depth:
            self.parts.append(data)
            if self.anchor is not None:
                self.anchor["text"] += data

    def text(self) -> str:
        lines = [clean(line) for line in "".join(self.parts).splitlines()]
        return "\n".join(line for line in lines if line)


def parse_listing(page_html: str) -> list[dict]:
    parser = ListingParser()
    parser.feed(page_html)
    programs: list[dict] = []
    for cells in parser.rows:
        if len(cells) < 4:
            continue
        links = [link for cell in cells for link in cell["links"]]
        pdf_link = next((link for link in links if link["href"].lower().endswith(".pdf")), None)
        if not pdf_link:
            continue
        listing_label = clean(cells[0]["text"])
        match = re.match(r"^(\d+)\.\s*(.+)$", listing_label)
        if not match:
            raise ValueError(f"Unrecognized micro-program row: {listing_label}")
        program_no, name = int(match.group(1)), clean(match.group(2))
        code = clean(cells[1]["text"])
        if not re.fullmatch(r"\d{4}", code):
            raise ValueError(f"Unexpected micro-program code for {name}: {code}")

        extra_link = next((link for link in links if link["text"] == "其他資訊"), None)
        pdf_url = urljoin(PAGE_URL, pdf_link["href"])
        programs.append(
            {
                "programNo": program_no,
                "code": code,
                "name": name,
                "listingLabel": listing_label,
                "responsibleUnit": clean(cells[2]["text"]),
                "coursePlanUrl": pdf_url,
                "coursePlanLinkTitle": pdf_link["title"],
                "coursePlanTextFile": f"{Path(pdf_url).stem}.txt",
                "additionalInfoUrl": urljoin(PAGE_URL, extra_link["href"]) if extra_link else "",
                "additionalInfoTextFile": "",
            }
        )
    if not programs:
        raise ValueError("No micro-programs found on source page")
    if len({program["code"] for program in programs}) != len(programs):
        raise ValueError("Duplicate micro-program code in source page")
    return programs


def main() -> None:
    page_bytes = fetch(PAGE_URL)
    page_html = page_bytes.decode("utf-8", errors="replace")
    (ROOT / "source_page.html").write_bytes(page_bytes)
    programs = parse_listing(page_html)

    documents: dict[str, dict] = {}
    for program in programs:
        pdf_bytes = fetch(program["coursePlanUrl"])
        reader = PdfReader(BytesIO(pdf_bytes))
        page_text = [page.extract_text() or "" for page in reader.pages]
        text = "\n\n".join(
            f"--- 第 {index} 頁 ---\n{content.strip()}"
            for index, content in enumerate(page_text, start=1)
        ).strip()
        text_path = ROOT / program["coursePlanTextFile"]
        text_path.write_text(
            f"NCU Micro Program Course Plan\n"
            f"Program: {program['name']}\n"
            f"Code: {program['code']}\n"
            f"Source: {program['coursePlanUrl']}\n"
            f"Pages: {len(reader.pages)}\n\n{text}\n",
            encoding="utf-8",
        )
        documents[program["coursePlanUrl"]] = {
            "file": text_path.name,
            "pages": len(reader.pages),
            "extractedCharacters": len(text),
            "textExtracted": bool(text),
        }

    extra_pages: dict[str, dict] = {}
    for program in programs:
        url = program["additionalInfoUrl"]
        if not url:
            continue
        if url not in extra_pages:
            html_bytes = fetch(url)
            html = html_bytes.decode("utf-8", errors="replace")
            detail = DetailParser()
            detail.feed(html)
            page_id = re.search(r"-(\d+)\.php", url).group(1)
            text_filename = f"other_info_{page_id}.txt"
            html_filename = f"other_info_{page_id}.html"
            (ROOT / html_filename).write_bytes(html_bytes)
            (ROOT / text_filename).write_text(
                f"NCU Micro Program Additional Information\n"
                f"Page title: {clean(detail.page_title)}\n"
                f"Source: {url}\n\n{detail.text()}\n",
                encoding="utf-8",
            )
            extra_pages[url] = {
                "pageTitle": clean(detail.page_title),
                "htmlFile": html_filename,
                "textFile": text_filename,
                "links": [
                    {"text": link["text"], "url": urljoin(url, link["href"])}
                    for link in detail.links
                    if link["href"]
                ],
            }
        program["additionalInfoTextFile"] = extra_pages[url]["textFile"]
        program["additionalInfoPageTitle"] = extra_pages[url]["pageTitle"]
        program["additionalInfoPageTitleMismatch"] = program["name"] not in extra_pages[url]["pageTitle"]

    dataset = {
        "university": "國立中央大學",
        "datasetTitle": "微學程列表",
        "retrieved": date.today().isoformat(),
        "sourcePage": PAGE_URL,
        "programCount": len(programs),
        "programs": programs,
        "coursePlanDocuments": documents,
        "additionalInformationPages": extra_pages,
    }
    (ROOT / "programs.json").write_text(
        json.dumps(dataset, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    columns = [
        "ProgramNo",
        "Code",
        "ProgramName",
        "ResponsibleUnit",
        "CoursePlanURL",
        "CoursePlanTextFile",
        "AdditionalInfoURL",
        "AdditionalInfoPageTitle",
        "AdditionalInfoPageTitleMismatch",
        "AdditionalInfoTextFile",
        "SourcePage",
    ]
    with (ROOT / "sources.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        for program in programs:
            writer.writerow(
                {
                    "ProgramNo": program["programNo"],
                    "Code": program["code"],
                    "ProgramName": program["name"],
                    "ResponsibleUnit": program["responsibleUnit"],
                    "CoursePlanURL": program["coursePlanUrl"],
                    "CoursePlanTextFile": program["coursePlanTextFile"],
                    "AdditionalInfoURL": program["additionalInfoUrl"],
                    "AdditionalInfoPageTitle": program.get("additionalInfoPageTitle", ""),
                    "AdditionalInfoPageTitleMismatch": program.get("additionalInfoPageTitleMismatch", False),
                    "AdditionalInfoTextFile": program["additionalInfoTextFile"],
                    "SourcePage": PAGE_URL,
                }
            )

    no_text = [program["name"] for program in programs if not documents[program["coursePlanUrl"]]["textExtracted"]]
    print(f"Saved {len(programs)} micro-programs and {len(documents)} course-plan text files under {ROOT}")
    print(f"Supplemental detail pages: {len(extra_pages)}; PDFs with no extractable text: {len(no_text)}")
    if no_text:
        print("PDFs requiring OCR: " + ", ".join(no_text))


if __name__ == "__main__":
    main()
