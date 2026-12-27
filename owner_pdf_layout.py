"""Shared print layout for private owner PDFs. No data access."""
from xml.sax.saxutils import escape
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, LongTable, TableStyle, Spacer, KeepTogether

NAVY = HexColor("#102D46")
TEAL = HexColor("#006A64")
GRAY = HexColor("#395369")
WIDTH = A4[0] - 76


def typography():
    st = getSampleStyleSheet()
    for name, size, line, colour in [
        ("Title", 26, 32, NAVY), ("Heading2", 17, 22, TEAL),
        ("Normal", 13, 18, NAVY), ("BodyText", 13, 18, NAVY)
    ]:
        s = st[name]
        s.fontSize, s.leading, s.textColor = size, line, colour
        s.alignment, s.spaceAfter = 0, 7
        s.splitLongWords = 1
    st.add(ParagraphStyle("Note", parent=st["Normal"], fontSize=12, leading=17, textColor=GRAY))
    st.add(ParagraphStyle("Status", parent=st["Normal"], fontName="Helvetica-Bold",
                          fontSize=14, leading=20, textColor=NAVY, backColor=HexColor("#E4F3F1"),
                          borderPadding=10, leftIndent=10, rightIndent=10, spaceBefore=12, spaceAfter=18))
    return st


def grid(rows, fractions, numeric=()):
    def cell(text, i, header):
        style = ParagraphStyle("cell", fontName="Helvetica-Bold" if header or i == 0 else "Helvetica",
                               fontSize=11.5 if header else 12, leading=15,
                               textColor=HexColor("#FFFFFF") if header else NAVY,
                               alignment=2 if i in numeric else 0, splitLongWords=1)
        return Paragraph(escape(str(text if text is not None else "--")), style)
    content = [[cell(v, j, i == 0) for j, v in enumerate(row)] for i, row in enumerate(rows)]
    table = LongTable(content, colWidths=[WIDTH*f/sum(fractions) for f in fractions],
                      repeatRows=1, hAlign="LEFT", splitByRow=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (-1,0), NAVY),
        ("ROWBACKGROUNDS", (0,1), (-1,-1), [HexColor("#F0F5F9"), HexColor("#FFFFFF")]),
        ("VALIGN", (0,0), (-1,-1), "MIDDLE"),
        ("TOPPADDING", (0,0), (-1,-1), 8), ("BOTTOMPADDING", (0,0), (-1,-1), 8),
        ("LINEBELOW", (0,0), (-1,-1), .35, HexColor("#CEDCE5"))
    ]))
    return table


def finish(path, title, label, story):
    def frame(c, doc):
        w,h = A4
        c.saveState()
        c.setFillColor(NAVY)
        c.rect(0,h-45,w,45,fill=1,stroke=0)
        c.setFillColor(HexColor("#FFFFFF"))
        c.setFont("Helvetica-Bold",12)
        c.drawString(38,h-29,"DAILY SCAN")
        c.drawRightString(w-38,h-29,label)
        c.setStrokeColor(TEAL)
        c.line(38,43,w-38,43)
        c.setFillColor(GRAY)
        c.setFont("Helvetica",10)
        c.drawString(38,26,"Private research   /   Times in IST   /   Amounts in INR")
        c.drawRightString(w-38,26,"Page %d" % doc.page)
        c.restoreState()
    doc = SimpleDocTemplate(path, pagesize=A4, title=title, author="Daily Scan",
                            leftMargin=32, rightMargin=32, topMargin=61, bottomMargin=53)
    doc.build(story, onFirstPage=frame, onLaterPages=frame)
