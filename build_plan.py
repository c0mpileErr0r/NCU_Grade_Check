from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.section import WD_SECTION
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.text import WD_BREAK

OUT = 'C:\\Users\\user\\Desktop\\ncu\\大二\\115-1\\設計思考與行動APP程式設計應用\\中央畢業審查系統\\中央畢業審查系統_系統規劃書.docx'
NAVY = "17324D"
TEAL = "12877D"
INK = "243548"
MUTED = "66788A"
PALE = "EEF4F6"
PALE_TEAL = "E8F4F2"
PALE_GOLD = "FBF3E5"
LINE = "D7E1E7"
WHITE = "FFFFFF"
GOLD = "C38B2C"

doc = Document()
sec = doc.sections[0]
sec.page_width = Inches(8.27)
sec.page_height = Inches(11.69)
sec.top_margin = Inches(0.72)
sec.bottom_margin = Inches(0.68)
sec.left_margin = Inches(0.78)
sec.right_margin = Inches(0.78)
sec.header_distance = Inches(0.32)
sec.footer_distance = Inches(0.34)

def set_cell_shading(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = tcPr.find(qn('w:shd'))
    if shd is None:
        shd = OxmlElement('w:shd')
        tcPr.append(shd)
    shd.set(qn('w:fill'), fill)

def set_cell_margins(cell, top=90, start=110, bottom=90, end=110):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    tcMar = tcPr.first_child_found_in('w:tcMar')
    if tcMar is None:
        tcMar = OxmlElement('w:tcMar')
        tcPr.append(tcMar)
    for m, v in [('top', top), ('start', start), ('bottom', bottom), ('end', end)]:
        node = tcMar.find(qn('w:' + m))
        if node is None:
            node = OxmlElement('w:' + m)
            tcMar.append(node)
        node.set(qn('w:w'), str(v))
        node.set(qn('w:type'), 'dxa')

def set_cell_borders(cell, color=LINE, size='5'):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    borders = tcPr.first_child_found_in('w:tcBorders')
    if borders is None:
        borders = OxmlElement('w:tcBorders')
        tcPr.append(borders)
    for edge in ('top', 'left', 'bottom', 'right', 'insideH', 'insideV'):
        tag = 'w:' + edge
        el = borders.find(qn(tag))
        if el is None:
            el = OxmlElement(tag)
            borders.append(el)
        el.set(qn('w:val'), 'single')
        el.set(qn('w:sz'), size)
        el.set(qn('w:color'), color)

def set_repeat_table_header(row):
    trPr = row._tr.get_or_add_trPr()
    tblHeader = OxmlElement('w:tblHeader')
    tblHeader.set(qn('w:val'), 'true')
    trPr.append(tblHeader)

def set_keep_together(row):
    trPr = row._tr.get_or_add_trPr()
    cant = OxmlElement('w:cantSplit')
    trPr.append(cant)

def set_run_font(run, size=10, color=INK, bold=False, name='Microsoft JhengHei'):
    run.font.name = name
    run.font.size = Pt(size)
    run.font.bold = bold
    run.font.color.rgb = RGBColor.from_string(color)
    rPr = run._element.get_or_add_rPr()
    rFonts = rPr.rFonts
    if rFonts is None:
        rFonts = OxmlElement('w:rFonts')
        rPr.insert(0, rFonts)
    rFonts.set(qn('w:eastAsia'), name)

def style_paragraph(p, before=0, after=5, line=1.14, keep=False):
    p.paragraph_format.space_before = Pt(before)
    p.paragraph_format.space_after = Pt(after)
    p.paragraph_format.line_spacing = line
    if keep:
        p.paragraph_format.keep_with_next = True

def add_text(p, text, size=10, color=INK, bold=False):
    r = p.add_run(text)
    set_run_font(r, size, color, bold)
    return r

def add_p(text='', size=10, color=INK, bold=False, before=0, after=5, align=None, style=None):
    p = doc.add_paragraph(style=style)
    if text:
        add_text(p, text, size, color, bold)
    style_paragraph(p, before, after)
    if align is not None:
        p.alignment = align
    return p

def add_heading(text, level=1):
    p = doc.add_paragraph()
    p.style = doc.styles['Heading %d' % level]
    p.paragraph_format.keep_with_next = True
    p.paragraph_format.space_before = Pt(12 if level == 1 else 7)
    p.paragraph_format.space_after = Pt(6 if level == 1 else 4)
    add_text(p, text, 16 if level == 1 else 12, NAVY if level == 1 else TEAL, True)
    return p

def add_bullet(text, level=0):
    p = doc.add_paragraph(style='List Bullet' if level == 0 else 'List Bullet 2')
    p.paragraph_format.left_indent = Inches(0.24 + 0.2 * level)
    p.paragraph_format.first_line_indent = Inches(-0.16)
    style_paragraph(p, 0, 3, 1.12)
    add_text(p, text, 9.5, INK)
    return p

NUMBERING_INDEX = 0

def reset_numbering():
    global NUMBERING_INDEX
    NUMBERING_INDEX = 0

def add_number(text):
    global NUMBERING_INDEX
    NUMBERING_INDEX += 1
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Inches(0.25)
    p.paragraph_format.first_line_indent = Inches(-0.18)
    style_paragraph(p, 0, 4, 1.12)
    add_text(p, str(NUMBERING_INDEX) + '. ' + text, 9.5, INK)
    return p

def make_table(headers, rows, widths=None, font_size=9, header_fill=NAVY, aligns=None):
    table = doc.add_table(rows=1, cols=len(headers))
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    table.style = 'Table Grid'
    hdr = table.rows[0]
    set_repeat_table_header(hdr)
    for i, h in enumerate(headers):
        c = hdr.cells[i]
        if widths:
            c.width = Inches(widths[i])
        set_cell_shading(c, header_fill)
        set_cell_margins(c, 95, 105, 95, 105)
        c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        p = c.paragraphs[0]
        style_paragraph(p, 0, 0, 1.0)
        add_text(p, h, font_size, WHITE, True)
    for ri, row in enumerate(rows):
        cells = table.add_row().cells
        for i, val in enumerate(row):
            c = cells[i]
            if widths:
                c.width = Inches(widths[i])
            c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
            set_cell_margins(c, 85, 105, 85, 105)
            set_cell_borders(c)
            if ri % 2 == 1:
                set_cell_shading(c, 'F8FAFB')
            p = c.paragraphs[0]
            style_paragraph(p, 0, 0, 1.08)
            add_text(p, str(val), font_size, INK, False)
            if aligns and aligns[i] is not None:
                p.alignment = aligns[i]
        set_keep_together(table.rows[-1])
    doc.add_paragraph().paragraph_format.space_after = Pt(1)
    return table

def callout(title, body, fill=PALE_TEAL):
    t = doc.add_table(rows=1, cols=1)
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    c = t.cell(0,0)
    set_cell_shading(c, fill)
    set_cell_borders(c, color=fill, size='0')
    set_cell_margins(c, 130, 150, 130, 150)
    p = c.paragraphs[0]
    style_paragraph(p, 0, 3, 1.05)
    add_text(p, title, 10, TEAL if fill == PALE_TEAL else GOLD, True)
    p2 = c.add_paragraph()
    style_paragraph(p2, 0, 0, 1.15)
    add_text(p2, body, 9.5, INK)
    doc.add_paragraph().paragraph_format.space_after = Pt(1)

# Base styles
normal = doc.styles['Normal']
normal.font.name = 'Microsoft JhengHei'
normal.font.size = Pt(10)
normal.font.color.rgb = RGBColor.from_string(INK)
normal._element.rPr.rFonts.set(qn('w:eastAsia'), 'Microsoft JhengHei')
normal.paragraph_format.space_after = Pt(5)
for sname, sz, col in [('Heading 1',16,NAVY),('Heading 2',12,TEAL),('Heading 3',10.5,NAVY)]:
    s = doc.styles[sname]
    s.font.name = 'Microsoft JhengHei'
    s.font.size = Pt(sz)
    s.font.bold = True
    s.font.color.rgb = RGBColor.from_string(col)
    s._element.rPr.rFonts.set(qn('w:eastAsia'), 'Microsoft JhengHei')

# Header and footer
header = sec.header
hp = header.paragraphs[0]
hp.alignment = WD_ALIGN_PARAGRAPH.LEFT
style_paragraph(hp, 0, 0, 1.0)
add_text(hp, 'NCU  /  中央畢業審查系統', 8.5, MUTED, True)
footer = sec.footer
fp = footer.paragraphs[0]
fp.alignment = WD_ALIGN_PARAGRAPH.RIGHT
style_paragraph(fp, 0, 0, 1.0)
add_text(fp, '系統規劃書  •  版本 1.0  |  ', 8, MUTED)
r = fp.add_run()
fld = OxmlElement('w:fldSimple')
fld.set(qn('w:instr'), 'PAGE')
r._r.addnext(fld)

# Cover and executive summary
p = doc.add_paragraph()
p.paragraph_format.space_before = Pt(26)
p.paragraph_format.space_after = Pt(8)
add_text(p, '系統規劃書', 12, TEAL, True)
p = doc.add_paragraph()
p.paragraph_format.space_after = Pt(5)
add_text(p, '中央畢業審查系統', 28, NAVY, True)
p = doc.add_paragraph()
p.paragraph_format.space_after = Pt(18)
add_text(p, '需求規格　使用流程　資料設計　開發驗收', 11, MUTED)

meta = make_table(['文件版本','日期','文件狀態'], [['1.0','2026 年 11 月 27 日','開發規劃稿｜校方資料介接待確認']], [1.15,1.55,4.45], 9, header_fill=TEAL)

add_heading('規劃摘要', 1)
add_p('本系統協助中央大學學生整合系所、入學年度與已申請學程所適用的修業規定，依學生確認的修課紀錄檢核尚缺課程與學分，並規劃當學期可選修的課程組合。系統先安排當學期主系必修，再依學生設定的學分上限、已排課程與避開時段列出無衝堂的候選組合。學生自行選擇建議，並回到校方選課系統完成選課。', 10, INK, after=8)

callout('核心設計原則', '規則與修課紀錄均可追溯；未確認的解析結果不參與正式檢核；排課建議不超過學生設定上限；系統提供規劃與檢核，不代替校方選課或正式畢業審定。')

add_heading('端到端流程', 2)
make_table(['01 建立資料','02 確認修課紀錄','03 檢核修業進度','04 設定排課條件','05 比較課程組合','06 完成選課'], [[
    '系所、入學年度、已申請學程',
    '貼上文字，確認或修正辨識結果',
    '依適用規定列出尚缺課程與學分',
    '選擇學期、學分上限及避開時段',
    '主系必修優先，檢視無衝堂組合',
    '前往校方選課系統自行選課'
]], [1.08,1.08,1.08,1.08,1.08,1.08], 8.2, header_fill=NAVY)

add_heading('本文件涵蓋', 2)
add_bullet('可開發的功能需求、使用流程、業務規則、資料模型及系統介面邊界。')
add_bullet('排課與畢業檢核的驗收條件、資安與品質要求，以及建議的分階段交付方式。')
add_bullet('校方資料來源、修業規則維護權責及課程可選狀態等尚待確認事項。')

doc.add_page_break()

# 1 Product definition
add_heading('1. 系統定位與目標', 1)
add_heading('1.1 系統目標', 2)
add_p('建立單一學生端入口，整合修業要求、學生確認後的修課紀錄，以及指定學期的開課與上課時間資料，讓學生能在同一流程完成修業進度檢核與排課規劃。')
make_table(['目標','系統提供的能力','建議衡量方式'], [
    ['降低查詢成本','集中呈現各修業項目的規定、已完成項目與尚缺項目。','完成一次進度檢核所需時間；跨系統查詢次數。'],
    ['提高排課效率','依實際開課時段、必修優先順序、避開時段與學分上限產生組合。','產生可用組合所需時間；學生人工比對課表的次數。'],
    ['降低判讀錯誤','使用版本化規則並要求學生確認課程辨識結果；無法判定時標示待確認。','修課紀錄更正率；經人工覆核發現的檢核差異。'],
], [1.25,3.25,2.7], 8.8)
callout('成效目標設定方式', '需求文件尚未指定量化門檻。建議先記錄試辦前基準值，再與學系及教務單位共同訂定查詢時間、跨系統查詢次數與檢核差異的改善目標。', PALE_GOLD)

add_heading('1.2 主要使用者', 2)
make_table(['使用者','主要工作','系統支援'], [
    ['中央大學學生','確認個人修業條件與修課紀錄，規劃未來學期課程。','自助資料設定、修課紀錄辨識與修正、進度檢核、課程組合比較。'],
    ['修業規則維護人員（建議角色）','維護依系所、入學年度與學程版本適用的修業規則。','匯入、版本管理、檢查及發布修業規則。'],
    ['課程資料維護／介接人員（建議角色）','確認開課、節次、課程狀態與資料同步品質。','介接監控、資料異常提示與重新同步。'],
], [1.55,2.55,3.1], 8.7)

# 2 Scope
add_heading('2. 系統範圍與前提', 1)
add_heading('2.1 本期範圍', 2)
for x in [
    '學生自行輸入系所、入學年度及已申請的輔系、微學程、領域專長與學分學程。',
    '學生將修課紀錄貼入文字框；系統辨識課程並提供確認與修正介面。',
    '納入當學期已選上或正在修習的課程，避免重複建議並將時段視為固定占用。',
    '依系所、入學年度及已申請學程套用相應規定，顯示各項目尚缺課程／學分與畢業檢核狀態。',
    '學生選擇規劃學期，系統取得該學期實際開設的課程與時間資料。',
    '依主系必修優先、學分上限、避開時段及不衝堂條件產生多個候選組合。',
    '學生自行選擇建議，並前往校方選課系統完成選課；本期不代送選課。',
]: add_bullet(x)
add_heading('2.2 本期不包含', 2)
for x in [
    '替學生執行正式選課、退選、候補或保證課程名額。',
    '取代教務單位的正式畢業資格認定或個案核准流程。',
    '在未取得可信資料前，自行推定抵免、例外修業、跨班限制或課程替代關係。',
    '依學生未提出的偏好自動決定選課；主系必修以外的候選組合由學生自行比較。',
]: add_bullet(x)
add_heading('2.3 規劃前提', 2)
make_table(['前提','處理方式'], [
    ['修業規定可依年度與學程版本化','每次檢核記錄套用的規則版本；規則缺漏或條件不明時顯示「待確認」。'],
    ['課程資料可以依學期取得','介接校方課程來源；實際 API、檔案格式及更新頻率列為開發前確認事項。'],
    ['文字貼上格式可能不同','解析以課程代碼優先、課名輔助；低信心或重複配對須由學生確認。'],
    ['可選修狀態需有資料依據','若來源無法提供即時名額／資格限制，畫面應說明資料涵蓋範圍，不得宣稱已保證可選。'],
], [2.1,5.1], 8.7)

# 3 User journeys
add_heading('3. 使用流程', 1)
add_heading('3.1 首次使用與修業檢核', 2)
reset_numbering()
for x in [
    '學生建立資料：選擇系所、填寫入學年度，並選擇已申請的輔系、微學程、領域專長及學分學程。',
    '學生貼上修課紀錄；系統解析課程代碼、名稱、學期、學分與修習狀態等可辨識欄位。',
    '學生逐筆確認解析結果；未辨識、重複或低信心項目需修正或標記為待確認。',
    '系統載入適用修業規則，計算各項目完成狀態、尚缺課程／學分及整體畢業檢核狀態。',
    '學生可檢視每一項檢核所引用的規定版本與課程紀錄。',
]: add_number(x)
add_heading('3.2 學期排課規劃', 2)
reset_numbering()
for x in [
    '學生選擇欲規劃的學期，設定期望學分上限及想避開的星期／節次。',
    '系統取得該學期實際開課清單與上課時間，並載入已選上／正在修習課程作為固定課表。',
    '系統先尋找可修習的當學期主系必修課；若必修學分已超過上限，提示學生調整上限。',
    '系統在剩餘時段加入可補足其他修業要求的課程，排除已修、進行中、未開課、時間衝突或落在避開時段的課程。',
    '系統列出符合條件的候選組合，顯示課程、時段、學分、對應修業項目及未納入課程的原因。',
    '學生比較組合後，自行前往校方選課系統完成選課。',
]: add_number(x)

# 4 Functional requirements
add_heading('4. 功能需求', 1)
add_p('下列需求以 MVP（第一階段可交付版本）為基準。MUST 為必須具備，SHOULD 為建議具備。', 9.5, MUTED, after=6)
functional = [
    ['FR-01\nMUST','學生修業資料設定','允許填寫系所、入學年度及已申請的輔系、微學程、領域專長與學分學程；資料不完整時指出必填欄位。'],
    ['FR-02\nMUST','修課紀錄貼上與辨識','提供文字框貼上修課紀錄；辨識課程並呈現配對信心／未知項目，供學生逐筆確認、修正或移除。未確認資料不得作為最終檢核依據。'],
    ['FR-03\nMUST','進行中與已選課程','允許標記當學期已選上或正在修習課程；排課時視為固定時段且不重複推薦。'],
    ['FR-04\nMUST','修業規則套用','依系所、入學年度及申請學程選取有效規則版本；保存版本識別與生效期間。'],
    ['FR-05\nMUST','修業進度與畢業檢核','依修業項目呈現已完成、尚缺、待確認狀態及學分計算；有缺漏或例外條件時不得回傳無條件的「符合畢業資格」。'],
    ['FR-06\nMUST','學期開課資料','讓學生選擇規劃學期；只納入該學期已開設且資料來源標示可選修的課程與班次。顯示資料更新時間。'],
    ['FR-07\nMUST','排課條件設定','可設定期望學分上限、避開星期／節次；既有進行中課程作為不可變更的固定時段。'],
    ['FR-08\nMUST','主系必修優先排課','先嘗試安排該學期可修的主系必修；檢查可修資格、開課時段及衝堂。必修學分超出上限時提示調整，不得靜默超限。'],
    ['FR-09\nMUST','候選組合產生','以剩餘時間安排其他未完成修業要求的課程；候選組合不得時間衝突、不得落入避開時段、不得包含已修／進行中課程，且學分不得超過上限。'],
    ['FR-10\nMUST','組合比較與理由','每組顯示總學分、課表、滿足的修業項目及限制；說明未排入的課程原因（未開課、時段衝突、超出上限或資格不符等）。'],
    ['FR-11\nMUST','完成選課導引','清楚提示系統僅提供規劃；提供校方選課系統入口或可複製課程清單，不執行送出、加退選或名額保留。'],
    ['FR-12\nSHOULD','規則與資料維護','提供受權維護人員匯入、驗證、版本管理及發布修業規則與課程資料的流程；記錄異動者、時間及資料來源。'],
    ['FR-13\nSHOULD','異常狀態與重試','資料來源不可用、版本缺漏或同步失敗時顯示可理解的狀態，保留上次成功同步時間並提供重試，不產生過期資料的肯定性結果。'],
]
make_table(['編號','功能','需求說明與驗收摘要'], functional, [0.82,1.55,4.83], 8.25)

# 5 Business rules and algorithm
doc.add_page_break()
add_heading('5. 業務規則與排課邏輯', 1)
rules = [
    ['BR-01','適用規則','以系所、入學年度與已申請學程查找生效中的修業規則；每個檢核結果保留規則版本。'],
    ['BR-02','修課狀態','已完成課程可抵用相符要求；當學期進行中課程可標示預計完成，但畢業檢核須區分「已完成」與「修習中」。'],
    ['BR-03','必修優先','排課流程先安排當學期可修的主系必修課，再以剩餘時間與學分額度安排其他修業項目課程。'],
    ['BR-04','固定時段','學生標記的當學期已選／正在修習課程，不得被新組合移除；其時段視為已占用。'],
    ['BR-05','候選課程','候選課程須在所選學期實際開課，且未列為已修或進行中；其資格與開課狀態依可取得的校方資料判斷。'],
    ['BR-06','時間限制','同一組合內不得有課程節次重疊；課程不得排入學生設定的避開時段。'],
    ['BR-07','學分限制','建議組合總學分不得超過學生設定上限。若主系必修本身已超限，顯示超出學分與調整入口，不自動突破上限。'],
    ['BR-08','不確定資料','課程辨識、修業規則或資料來源不足以支持判定時，狀態為「待確認」；不得將待確認呈現為已完成或符合畢業資格。'],
    ['BR-09','其他學程順序','主系必修以外不套用未經確認的固定學程優先順序；依限制產生候選組合，由學生自行比較。'],
]
make_table(['編號','規則','定義'], rules, [0.78,1.25,5.17], 8.4)

add_heading('5.1 候選組合產生步驟', 2)
reset_numbering()
for x in [
    '讀取已確認的學生資料、修業規則版本、所選學期開課資料及排課條件。',
    '將已完成與進行中課程映射到修業要求；未完成的主系必修作為第一層候選。',
    '套用開課學期、可修資格、既有課表與避開時段限制，產生主系必修可行安排。',
    '檢查主系必修學分是否超出上限；超出則回傳警示與調整提示。',
    '在剩餘學分額度與空檔中加入其他修業項目課程，生成多組互不衝突的候選課表。',
    '為每組計算學分、課程時段、可補足項目及排除原因，供學生比較。',
]: add_number(x)
callout('建議演算法邊界', 'MVP 可使用約束式搜尋／回溯或整數規劃產生可行組合；不應以「看起來可排」取代完整的節次重疊檢查。若組合數量過大，顯示代表性候選組合並提供排序與篩選；排序方式及顯示上限需在試辦前確認。')

# 6 UX
doc.add_page_break()
add_heading('6. UI／UX 規劃', 1)
add_heading('6.1 資訊架構', 2)
make_table(['主要導覽','子頁／主要任務'], [
    ['總覽','修業進度摘要、尚缺項目、最近使用的排課規劃。'],
    ['畢業審查','各修業項目狀態、尚缺課程／學分、規則依據與待確認項目。'],
    ['排課規劃','選擇學期、設定上限與避開時段、比較候選課表。'],
    ['修課紀錄','貼上紀錄、辨識確認、檢視已修及進行中課程。'],
    ['個人資料','系所、入學年度及已申請學程。'],
], [1.45,5.75], 8.7)
add_heading('6.2 主要畫面規格', 2)
screens = [
    ['S01','個人資料設定','系所、入學年度、已申請學程；以欄位驗證避免無效組合。'],
    ['S02','修課紀錄匯入','大文字貼上區、辨識結果清單、未匹配提示、逐筆確認與修改。'],
    ['S03','修業總覽','畢業檢核總狀態、各學程完成度、尚缺學分及待確認事項。'],
    ['S04','項目明細','顯示規定版本、已完成課程、尚缺課程、替代／例外待人工確認狀態。'],
    ['S05','排課條件','規劃學期、學分上限、避開星期／節次、已選課固定時段。'],
    ['S06','課程組合比較','週課表、總學分、必修標示、補足項目、衝突／排除理由、選定後前往選課系統。'],
]
make_table(['畫面','名稱','必要內容'], screens, [0.65,1.5,5.05], 8.5)
add_heading('6.3 互動與狀態設計', 2)
for x in [
    '將「已完成、修習中、尚缺、待確認」以文字標籤與一致色彩同時表達，不只依賴顏色區分。',
    '修課紀錄辨識後先顯示確認清單；未匹配課程提供搜尋或手動輸入課程代碼的修正方式。',
    '排課結果以週課表與候選組合卡片並列；使用者切換組合時保留條件設定。',
    '每筆規則檢核提供可展開的依據；顯示所用規則版本及課程資料更新時間。',
    '無可行組合時逐項說明原因，提供調整學分上限／避開時段或查看未開課課程的入口。',
    '採響應式版面與鍵盤可操作控制項；表格／課表提供文字替代摘要，符合基本無障礙要求。',
]: add_bullet(x)

# 7 Data model
doc.add_page_break()
add_heading('7. 資料模型規劃', 1)
add_p('以下為邏輯資料模型；正式欄位、保存期限與來源鍵值需依校方資料字典及個資政策確認。', 9.3, MUTED)
entities = [
    ['StudentProfile','系所、入學年度、個人設定','系統內部 student_id；敏感欄位最小化。'],
    ['StudentProgram','學生已申請的輔系／微學程／領域專長／學分學程','連至 StudentProfile；含狀態、申請年度與來源。'],
    ['CourseRecord','課程代碼、課名、學分、學期、成績／狀態、辨識狀態','區分已完成、進行中、已選上、待確認；保存原始貼上來源摘要或匯入批次。'],
    ['RequirementVersion','系所／學程、入學年度區間、生效期間、版本號','建立規則來源、審核者、發布時間及停用時間。'],
    ['RequirementRule','必修課、學分門檻、分類／選修群組、替代規則','支援 AND／OR 群組與特定課程要求；例外規則需明確審核。'],
    ['CourseOffering','學期、課程代碼、班次、教師／開課單位、開課狀態','來源系統 ID、同步時間、可選狀態及資料版本。'],
    ['MeetingTime','班次、星期、節次／起訖時間、教室','一門課可有多筆上課時段；支援跨日或多時段。'],
    ['PlannerPreference','學期、學分上限、避開時段','與學生及規劃批次關聯；可修改並重新產生組合。'],
    ['ScheduleCandidate','候選組合、總學分、課程項目、滿足要求、排除說明','保存生成時間、輸入資料版本與計算規則版本，供重現與除錯。'],
]
make_table(['實體','主要資料','關聯與注意事項'], entities, [1.45,2.65,3.1], 8.1)

add_heading('7.1 關鍵資料品質控制', 2)
for x in [
    '課程以校方課程代碼作為主要比對鍵；課名只作輔助，避免同名課或名稱異動造成誤配。',
    '規則版本、開課資料與學生修課紀錄需保存來源及時間戳，才能說明檢核結果依據。',
    '同一課程重複出現在貼上內容時提示學生合併或確認；不得重複計入學分。',
    '課程抵免、替代或特殊核准須有明確資料欄位或人工確認流程，不以文字相似度自動推定。',
]: add_bullet(x)

# 8 Architecture and integrations
add_heading('8. 系統架構與介接規劃', 1)
make_table(['邏輯元件','責任','介面／邊界'], [
    ['學生端 Web UI','資料設定、修課貼上、檢核檢視、排課條件與組合比較。','HTTPS API；提供鍵盤操作、響應式版面與明確狀態。'],
    ['應用服務 API','驗證請求、管理學生資料、執行檢核與排課服務。','版本化 REST/JSON API；進行授權與輸入驗證。'],
    ['修課紀錄解析服務','將文字分行／辨識成課程候選並回傳信心與錯誤。','輸入文字及學期提示；輸出候選課程與需確認欄位。'],
    ['修業規則引擎','按學生條件選取規則版本，計算學程完成度與畢業檢核。','僅使用已發布規則；結果須帶規則版本與待確認原因。'],
    ['排課服務','依固定課表、時段排除、學分上限與課程要求產生候選組合。','輸入可修課程班次與限制；輸出多組無衝突課表。'],
    ['校方資料介接層','取得課程開課、班次、時段及修業規則資料。','依校方 API 或核准資料匯入實作；記錄同步時間與失敗。'],
    ['資料庫／稽核紀錄','保存設定、規則版本、確認後修課資料與計算結果摘要。','採權限隔離、加密與稽核；保留政策待校方確認。'],
], [1.45,3.15,2.6], 8.2)
add_heading('8.1 建議 API 契約（概念）', 2)
make_table(['方法與路徑','用途','核心回應'], [
    ['POST /api/v1/course-records/parse','解析貼上的修課紀錄','候選課程、配對信心、需修正欄位'],
    ['POST /api/v1/course-records/confirm','確認／修正辨識結果','確認後課程清單與資料版本'],
    ['GET /api/v1/requirements/audit','取得修業檢核','各項目狀態、已修／尚缺、規則版本'],
    ['GET /api/v1/terms/{term}/offerings','取得指定學期開課資料','班次、時間、開課／可選狀態、同步時間'],
    ['POST /api/v1/schedule-candidates','產生課程組合','候選課表、總學分、涵蓋要求與警示'],
], [2.45,2.15,2.6], 8.2)
callout('介接確認事項', '開發前需確認課務資訊網、中央選課系統與修業規則資料的正式來源、授權方式、API／檔案規格、更新頻率、可選狀態與停課資訊。若無即時選課名額資料，畫面應將「實際可選」限定為資料來源可證明的狀態。', PALE_GOLD)

# 9 Nonfunctional and security
add_heading('9. 非功能需求與資安', 1)
nfr = [
    ['NFR-01','正確性','排課結果必須通過節次重疊、避開時段及學分上限檢查；檢核結果附規則版本。'],
    ['NFR-02','可解釋性','每個尚缺項目與排課組合都能查看計算依據、資料更新時間及未納入原因。'],
    ['NFR-03','效能','在一般學生資料量下，檢核與組合產生應於可接受時間完成；正式門檻於技術驗證後訂定。'],
    ['NFR-04','可用性','提供明確載入、無資料、解析失敗、介接中斷及待確認狀態；保留安全重試。'],
    ['NFR-05','相容性','支援校方指定的主流桌面及行動瀏覽器，課表在窄螢幕可切換列表檢視。'],
    ['NFR-06','可維護性','修業規則及課程資料與程式邏輯分離，支援版本發布、回復與差異檢視。'],
    ['SEC-01','最小權限','學生只能存取自己的資料；規則維護與資料介接管理採分離角色。'],
    ['SEC-02','資料保護','傳輸使用 TLS；保存資料採校方核准的加密、備份與金鑰管理方式。'],
    ['SEC-03','資料最小化','只保存完成修業檢核與排課所需資料；原始貼上文字的保存方式與期限須由校方核定。'],
    ['SEC-04','稽核','記錄登入、資料修改、規則發布、檢核與介接事件；避免將完整學業資料寫入一般應用程式日誌。'],
]
make_table(['編號','屬性','要求'], nfr, [0.82,1.2,5.18], 8.2)

# 10 Acceptance
add_heading('10. MVP 驗收條件', 1)
acceptance = [
    ['AT-01','學生資料','輸入系所、入學年度及已申請學程後，系統能指出缺漏欄位並保存設定。'],
    ['AT-02','紀錄解析','貼上測試紀錄後，系統列出辨識課程；未知或低信心資料可修正；未確認資料不進入正式檢核。'],
    ['AT-03','規則套用','同一課程紀錄在不同入學年度／學程規則下，套用正確版本並可查看版本依據。'],
    ['AT-04','修業檢核','各項目能顯示已完成與尚缺課程／學分；規則或紀錄不完整時回報待確認。'],
    ['AT-05','學期課程','選擇規劃學期後，只顯示該期實際開課資料並標示來源更新時間。'],
    ['AT-06','既有課表','已選上／正在修習課程會保留為固定時段，且不被再次推薦。'],
    ['AT-07','排課限制','每組建議均無課程衝堂、不落在避開時段、總學分不超過上限。'],
    ['AT-08','主系必修優先','有可修主系必修時先列入安排；必修學分超限時顯示超出量與調整提示。'],
    ['AT-09','候選說明','候選課表顯示總學分、班次時間、對應修業項目及未納入課程原因。'],
    ['AT-10','選課邊界','學生選擇組合後可前往校方選課系統；本系統不送出選課、不保證名額。'],
    ['AT-11','錯誤處理','校方資料不可取得或規則缺漏時，系統明確告知並不產生肯定性的檢核結果。'],
    ['AT-12','權限與隱私','學生無法讀取他人資料；管理者操作具權限檢查與稽核紀錄。'],
]
make_table(['案例','驗收面向','通過條件'], acceptance, [0.8,1.35,5.05], 8.15)

# 11 Delivery and decisions
add_heading('11. 建議開發階段', 1)
phases = [
    ['0. 校方資料盤點','確認修業規則擁有者、資料來源/API、欄位字典、課程可選狀態與個資政策。','取得可用樣本資料、規則樣本與介接測試方式。'],
    ['1. 基礎資料與修課紀錄','建立學生資料、學程資料、文字貼上辨識及人工確認流程。','使用者能完成資料設定並確認修課清單。'],
    ['2. 修業檢核','建立規則版本模型與各學程進度計算。','以學系／入學年度樣本完成教務覆核。'],
    ['3. 排課引擎','接入學期開課與節次資料，實作必修優先、時間限制與學分上限。','通過代表性課表衝突及超限驗收案例。'],
    ['4. 試辦與正式上線','小範圍試辦、修正資料品質與文案，完成資安與可用性檢查。','完成使用者驗收、權責移交、監控及維運程序。'],
]
make_table(['階段','工作內容','交付／完成條件'], phases, [1.35,3.4,2.45], 8.2)

add_heading('11.1 開發前待確認決策', 2)
decisions = [
    ['D-01','資料來源與權限','課務資訊網／選課系統／修業規則由哪個單位提供？API、批次檔或核准匯出方式為何？'],
    ['D-02','可選課判斷','資料是否包含名額、修課資格、擋修、班級限制、停開及異動狀態？缺少時如何標示？'],
    ['D-03','修業規則治理','由哪些單位維護各系所、入學年度與學程規則？是否需要雙人覆核及版本發布？'],
    ['D-04','畢業檢核效力','系統結果定位為學生自助參考或可作為正式預審？特殊核准與人工覆核如何處理？'],
    ['D-05','課程紀錄解析格式','學生常見貼上來源與格式樣本有哪些？需支援成績單、課務系統或自訂格式？'],
    ['D-06','候選組合呈現','每次顯示幾組？排序是否以補足最多要求、較少空堂或較貼近學分上限為主？'],
    ['D-07','身分與保存政策','是否採校園單一登入？個人修課資料、原始貼上內容與稽核紀錄保存多久？'],
    ['D-08','課程等值與例外','抵免、替代課程、跨系採認及個案核准由何種權威資料提供？未提供時採何種人工確認？'],
]
make_table(['編號','待確認主題','需取得的決策'], decisions, [0.8,1.65,4.75], 8.2)

add_heading('12. 主要風險與因應', 1)
risks = [
    ['修業規則不完整或版本錯置','畢業檢核與課程建議錯誤。','由規則責任單位核定資料；版本化、生效日期與發布覆核；不確定時顯示待確認。'],
    ['開課資料延遲或沒有可選名額','推薦課程在選課時已停開、額滿或不符合資格。','顯示同步時間與資料範圍；在可取得時同步名額／資格；不以排課建議保證選課成功。'],
    ['貼上文字格式多變','辨識錯誤導致錯誤抵免或漏列課程。','課程代碼優先配對；信心提示、人工確認及更正紀錄；未確認項目不計入。'],
    ['課程等值與例外規則未結構化','系統無法可靠處理抵免或特殊核准。','先納入已核定的等值表；其他個案列為人工覆核，不自動推定。'],
    ['候選組合數量過多','頁面難以比較、計算時間增加。','設定候選上限與清楚排序；保留使用者調整條件後重算的能力。'],
    ['學業資料涉及個人隱私','資料被不當存取或超出必要範圍保存。','最小化蒐集、權限隔離、加密與稽核；依校方個資政策設定保存與刪除流程。'],
]
make_table(['風險','影響','因應方式'], risks, [1.8,2.25,3.15], 8.15)

add_heading('附錄 A　建議測試資料情境', 1)
for x in [
    '修課紀錄全部可由課程代碼唯一辨識，且已完成學分足以符合一項要求。',
    '貼上資料有同名異碼、課程代碼缺失、重複課程與未知課程。',
    '當學期主系必修互相衝堂，或必修總學分超過學生設定上限。',
    '其他學程課程均落在避開時段，或與固定的進行中課程衝突，導致無可行組合。',
    '課程規則缺少入學年度版本、學期資料同步失敗或課程開課狀態已異動。',
    '一門課符合多項學程要求，確認學分不可重複計算或須依校方規則分配。',
]: add_bullet(x)

doc.add_page_break()
add_heading('附錄 B　名詞說明', 1)
make_table(['名詞','本文件定義'], [
    ['修業規則版本','針對特定系所／學程、入學年度及生效期間發布的一組學分與課程要求。'],
    ['修課紀錄確認','學生檢查並修正系統由貼上文字辨識出的課程資料後，明確確認可供檢核使用。'],
    ['固定課表','當學期已選上或正在修習的課程時段，排課引擎不得移動或重複安排。'],
    ['候選課程組合','符合目前已知規定、開課資料、時間限制與學分上限的排課建議；不等同已選課。'],
    ['待確認','因資料缺漏、規則不明或需人工核准，系統不能安全地作出肯定判斷的狀態。'],
], [1.75,5.45], 8.7)

# Metadata properties
doc.core_properties.title = '中央畢業審查系統 系統規劃書'
doc.core_properties.subject = '需求規格、系統架構、資料設計與驗收條件'
doc.core_properties.author = '系統規劃'
doc.core_properties.keywords = '中央大學, 畢業審查, 系統規劃, 排課'
doc.save(OUT)
print(OUT)
