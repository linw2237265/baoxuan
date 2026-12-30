#!/usr/bin/env python3
"""產生「外業空白手簿 Excel」：現場填讀數，公式即時判定是否超限。

用法：python3 make_field_book.py [輸出.xlsx]    （需 openpyxl）
"""
import csv
import re
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.worksheet.datavalidation import DataValidation

NPT = 6                                  # 每測站方向數（後視 1 + 前視 5）
S1, S2, RES, LOG = 13, 23, 33, 43        # 各區塊第一列資料
FONT = "Microsoft JhengHei"
FILL = {k: PatternFill("solid", fgColor=c) for k, c in dict(
    inp="FFF9DB", head="1F4E78", sub="D9E6F2", calc="F5F5F5",
    ok="C6EFCE", bad="FFC7CE", wait="FFEB9C").items()}
thin = Side(style="thin", color="A6A6A6")
BOX = Border(left=thin, right=thin, top=thin, bottom=thin)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)

# 限差儲存格：名稱 -> (儲存格, 標題, 預設值)
LIMITS = [("c2", "2c 差（″）", 6), ("ix", "指標差（″）", 8), ("st", "測回差（″）", 5),
          ("sd", "斜距正倒鏡較差（mm）", 2), ("ss", "斜距測回間較差（mm）", 2),
          ("dial", "度盤配置偏差提醒（″）", 60),
          ("set2", "第 2 測回度盤配置（DDD.MMSS）", 90)]
LIM = {k: f"$R${3 + i}" for i, (k, _, _) in enumerate(LIMITS)}


def put(ws, ref, value=None, kind=None, fmt=None, bold=False, align=CENTER, color=None):
    c = ws[ref]
    c.value = value
    c.font = Font(name=FONT, size=11, bold=bold or kind == "head",
                  color="FFFFFF" if kind == "head" else color or ("0000FF" if kind == "inp" else "000000"))
    c.alignment = align
    if kind:
        c.fill, c.border = FILL[kind], BOX
    if fmt:
        c.number_format = fmt
    if kind == "inp":
        c.protection = Protection(locked=False)
    return c


def merged(ws, first, last, value=None, kind=None, **kw):
    for row in ws[f"{first}:{last}"]:
        for c in row:
            put(ws, c.coordinate, None, kind)
    put(ws, first, value, kind, **kw)
    ws.merge_cells(f"{first}:{last}")


def bad_angle(c):
    """DDD.MMSS(s) 輸入是否不合法（分、秒 >= 60 或超出範圍）。"""
    return (f"OR({c}<0,{c}>=360,MOD(ROUND({c}*100000,0),1000)>=600,"
            f"MOD(INT(ROUND({c}*100000,0)/1000),100)>=60)")


def to_sec(c):
    n = f"ROUND({c}*100000,0)"
    return (f'=IF({c}="","",IF(NOT(ISNUMBER({c})),"ERR",IF({bad_angle(c)},"ERR",'
            f"INT({n}/100000)*3600+MOD(INT({n}/1000),100)*60+MOD({n},1000)/10)))")


def dms(c):
    t = f"MOD(ROUND({c}*10,0),12960000)"
    return (f'=IF(ISNUMBER({c}),TEXT(INT({t}/36000),"000")&"°"&TEXT(INT(MOD({t},36000)/600),"00")'
            f'&"′"&TEXT(MOD({t},600)/10,"00.0")&"″","")')


HEADS = ["照準點", "判定", "稜鏡高\n(m)", "水平角\nDDD.MMSS", "天頂距\nDDD.MMSS", "斜距\n(m)",
         "水平角\nDDD.MMSS", "天頂距\nDDD.MMSS", "斜距\n(m)", "2c差\n(″)", "指標差\n(″)",
         "正倒鏡\n斜距較差(mm)", "測回差\n(″)", "測回間\n斜距較差(mm)",
         "平均方向值", "歸零方向值", "平均天頂距", "平均斜距\n(m)"]


def set_block(ws, no, r0):
    first = no == 1
    merged(ws, f"A{r0-3}", f"R{r0-3}",
           "第 1 測回（後視正鏡置度盤約 0°）" if first else
           f'="第 2 測回（後視正鏡置度盤約 "&TEXT({LIM["set2"]},"0.0000")&"，DDD.MMSS）"', "head", align=LEFT)
    merged(ws, f"A{r0-2}", f"C{r0-2}", "基本資料", "sub", bold=True)
    merged(ws, f"D{r0-2}", f"F{r0-2}", "正鏡（由上往下測 ↓）", "sub", bold=True)
    merged(ws, f"G{r0-2}", f"I{r0-2}", "倒鏡（由下往上測 ↑）", "sub", bold=True)
    merged(ws, f"J{r0-2}", f"N{r0-2}", "即時檢核", "sub", bold=True)
    merged(ws, f"O{r0-2}", f"R{r0-2}", "計算值", "sub", bold=True)
    for col, h in zip("ABCDEFGHIJKLMNOPQR", HEADS):
        put(ws, f"{col}{r0-1}", h, "sub", bold=True)
    for col, h in zip(["T", "U", "V", "W", "X", "Y", "Z", "AA"],
                      ["正鏡水平", "正鏡天頂", "倒鏡水平", "倒鏡天頂", "平均方向", "歸零方向", "平均天頂", "平均斜距"]):
        put(ws, f"{col}{r0-1}", h, "sub")
    for i in range(NPT):
        r, q = r0 + i, S1 + i
        if first:
            put(ws, f"A{r}", None, "inp")
            put(ws, f"C{r}", None, "inp", "0.000")
        else:
            put(ws, f"A{r}", f'=IF(A{q}="","",A{q})', "calc")
            put(ws, f"C{r}", f'=IF(C{q}="","",C{q})', "calc", "0.000")
        for col in "DEGH":
            put(ws, f"{col}{r}", None, "inp", "0.0000#")
        for col in "FI":
            put(ws, f"{col}{r}", None, "inp", "0.000")
        # 輔助欄（單位：秒）
        for h, src in zip("TUVW", "DEGH"):
            put(ws, f"{h}{r}", to_sec(f"{src}{r}"), "calc", "0.0")
        put(ws, f"X{r}", f'=IF(J{r}="","",MOD(T{r}-J{r}/2,1296000))', "calc", "0.00")
        put(ws, f"Y{r}", f'=IF(OR(X{r}="",X${r0}=""),"",MOD(X{r}-X${r0},1296000))', "calc", "0.00")
        put(ws, f"Z{r}", f'=IF(K{r}="","",U{r}-K{r})', "calc", "0.00")
        put(ws, f"AA{r}", f'=IF(L{r}="","",(F{r}+I{r})/2)', "calc", "0.0000")
        # 檢核值
        put(ws, f"J{r}", f'=IF(COUNT(T{r},V{r})=2,ROUND(MOD(T{r}-V{r},1296000)-648000,1),"")', "calc", "+0.0;-0.0;0.0")
        put(ws, f"K{r}", f'=IF(COUNT(U{r},W{r})=2,ROUND((U{r}+W{r}-1296000)/2,2),"")', "calc", "+0.0;-0.0;0.0")
        put(ws, f"L{r}", f'=IF(COUNT(F{r},I{r})=2,ROUND((F{r}-I{r})*1000,2),"")', "calc", "+0.0;-0.0;0.0")
        if first:
            put(ws, f"M{r}", "—", "calc")
            put(ws, f"N{r}", "—", "calc")
        else:
            put(ws, f"M{r}", f'=IF(COUNT(Y{q},Y{r})=2,ROUND(MOD(Y{r}-Y{q}+648000,1296000)-648000,2),"")', "calc", "+0.0;-0.0;0.0")
            put(ws, f"N{r}", f'=IF(COUNT(AA{q},AA{r})=2,ROUND((AA{r}-AA{q})*1000,2),"")', "calc", "+0.0;-0.0;0.0")
        for col, h in zip("OPQ", "XYZ"):
            put(ws, f"{col}{r}", dms(f"{h}{r}"), "calc")
        put(ws, f"R{r}", f'=AA{r}', "calc", "0.0000")
        # 判定
        checks = [("J", "c2", "2c差"), ("K", "ix", "指標差"), ("L", "sd", "正倒鏡斜距")]
        if not first:
            checks += [("M", "st", "測回差"), ("N", "ss", "測回間斜距")]
        over = "&".join(f'IF({c}{r}="","",IF(ABS({c}{r})>{LIM[k]}," {t}",""))' for c, k, t in checks)
        n = f"COUNTA(D{r}:I{r})"
        put(ws, f"B{r}",
            f'=IF(A{r}="",IF({n}>0,"錯誤：缺點名",""),IF({n}=0,"待觀測",'
            f'IF(OR(COUNTIF(T{r}:W{r},"ERR")>0,COUNT(F{r},I{r})<COUNTA(F{r},I{r}),'
            f'AND(F{r}<>"",N(F{r})<=0),AND(I{r}<>"",N(I{r})<=0)),"錯誤：讀數格式",'
            f'IF(OR(N(U{r})>648000,AND(W{r}<>"",N(W{r})<648000)),"錯誤：正倒鏡錯置",'
            f'IF(({over})<>"","重測："&TRIM({over}),'
            f'IF(AND(COUNTA(D{r}:F{r})=3,COUNTA(G{r}:I{r})=0),"待倒鏡",IF({n}<6,"讀數未齊","合格")))))))',
            "calc", bold=True)


def book(ws, title, note):
    ws.sheet_view.showGridLines = False
    put(ws, "A1", title, bold=True, align=Alignment(vertical="center")).font = Font(name=FONT, size=16, bold=True)
    put(ws, "A2", note, align=Alignment(vertical="center"), color="C00000")
    info = [("工程名稱", "測站點號", "日期"), ("觀測者", "儀器型號／序號", "開始時間"),
            ("記錄者", "儀器高(m)", "結束時間"), ("天氣", "測站高程(m)", "氣溫(°C)／氣壓(hPa)")]
    for r, (a, b, c) in enumerate(info, 3):
        put(ws, f"A{r}", a, "sub", bold=True)
        put(ws, f"B{r}", None, "inp")
        merged(ws, f"D{r}", f"E{r}", b, "sub", bold=True)
        merged(ws, f"F{r}", f"G{r}", None, "inp", fmt="0.000" if "(m)" in b else None)
        merged(ws, f"I{r}", f"J{r}", c, "sub", bold=True)
        merged(ws, f"K{r}", f"L{r}", None, "inp",
               fmt={"日期": "yyyy/mm/dd"}.get(c, "hh:mm" if "時間" in c else None))
    for r, (_, label, val) in enumerate(LIMITS, 3):
        merged(ws, f"O{r}", f"Q{r}", "限差 ± " + label if r < 8 else label, "sub", bold=True)
        put(ws, f"R{r}", val, "inp")

    a1, b1, a2, b2 = S1, S1 + NPT - 1, S2, S2 + NPT - 1
    rng1, rng2 = f"B{a1}:B{b1}", f"B{a2}:B{b2}"
    bad = "+".join(f'COUNTIF({g},"{w}*")' for g in (rng1, rng2) for w in ("重測", "錯誤"))
    good = f'(COUNTIF({rng1},"合格")+COUNTIF({rng2},"合格"))'
    need = f"(2*COUNTA(A{a1}:A{b1}))"
    put(ws, "A8", "總判定", "sub", bold=True)
    merged(ws, "B8", "G8", f'=IF({bad}>0,"有超限或錯誤，請勿搬站",IF(A{a1}="","請先填後視點名",'
           f'IF(AND({need}>=4,{good}={need}),"全部合格，可搬站","尚未完成："&{good}&"／"&{need})))',
           "calc", bold=True)
    dial = "&".join(
        f'IF(ISNUMBER(T{r}),IF(ABS(MOD(T{r}-{base}+648000,1296000)-648000)>{LIM["dial"]},"第{k}測回後視度盤偏離配置值 ",""),"")'
        for k, r, base in ((1, a1, 0), (2, a2, "$T$9")))
    put(ws, "T9", to_sec(LIM["set2"]), "calc", "0.0")
    merged(ws, "I8", "N8", "=" + dial, align=LEFT, color="C00000")

    set_block(ws, 1, S1)
    set_block(ws, 2, S2)

    # 成果
    merged(ws, f"A{RES-3}", f"R{RES-3}", "成果（該點兩測回皆合格才顯示）", "head", align=LEFT)
    merged(ws, f"A{RES-2}", f"R{RES-2}",
           "平距 = 斜距 × sin(天頂距)；高差 = 斜距 × cos(天頂距) + 儀器高 − 稜鏡高。未加球氣差與投影尺度改正。",
           "sub", align=LEFT)
    cols = [("A", "B", "照準點"), ("C", "E", "平均水平夾角"), ("F", "H", "平均天頂距"),
            ("I", "J", "平均斜距(m)"), ("K", "L", "平距(m)"), ("M", "N", "高差(m)"), ("O", "P", "高程(m)"),
            ("Q", "R", "備註")]
    for a, b, h in cols:
        merged(ws, f"{a}{RES-1}", f"{b}{RES-1}", h, "sub", bold=True)
    for col, h in zip("TUV", ["平均夾角", "平均天頂", "平均斜距"]):
        put(ws, f"{col}{RES-1}", h, "sub")
    for i in range(NPT):
        r, p, q = RES + i, S1 + i, S2 + i
        ok = f'AND(B{p}="合格",B{q}="合格",ISNUMBER(M{q}))'
        put(ws, f"T{r}", f'=IF({ok},MOD(Y{p}+M{q}/2,1296000),"")', "calc", "0.00")
        put(ws, f"U{r}", f'=IF({ok},(Z{p}+Z{q})/2,"")', "calc", "0.00")
        put(ws, f"V{r}", f'=IF({ok},(AA{p}+AA{q})/2,"")', "calc", "0.0000")
        vals = {"A": f'=IF(A{p}="","",A{p})', "C": dms(f"T{r}"), "F": dms(f"U{r}"), "I": f"=V{r}",
                "K": f'=IF(V{r}="","",V{r}*SIN(RADIANS(U{r}/3600)))',
                "M": f'=IF(OR(V{r}="",$F$5="",C{p}=""),"",V{r}*COS(RADIANS(U{r}/3600))+$F$5-C{p})',
                "O": f'=IF(OR(M{r}="",$F$6=""),"",$F$6+M{r})', "Q": None}
        for a, b, _ in cols:
            merged(ws, f"{a}{r}", f"{b}{r}", vals[a], "inp" if a == "Q" else "calc",
                   fmt="0.000" if a in "KMO" else "0.0000" if a == "I" else None)

    # 重測紀錄
    merged(ws, f"A{LOG-2}", f"R{LOG-2}", "重測紀錄（超限讀數先抄到這裡，再於上方填入重測讀數）", "head", align=LEFT)
    log = [("A", "A", "測回"), ("B", "B", "照準點"), ("C", "D", "正鏡／倒鏡"), ("E", "I", "原讀數"),
           ("J", "O", "重測原因"), ("P", "R", "時間")]
    for a, b, h in log:
        merged(ws, f"{a}{LOG-1}", f"{b}{LOG-1}", h, "sub", bold=True)
        for r in range(LOG, LOG + 5):
            merged(ws, f"{a}{r}", f"{b}{r}", None, "inp")

    # 條件格式
    def cf(ref, formula, kind):
        ws.conditional_formatting.add(ref, FormulaRule(formula=[formula], fill=FILL[kind], stopIfTrue=True))
    for r0 in (S1, S2):
        ref = f"B{r0}:B{r0+NPT-1}"
        cf(ref, f'B{r0}="合格"', "ok")
        cf(ref, f'OR(LEFT(B{r0},2)="重測",LEFT(B{r0},2)="錯誤")', "bad")
        cf(ref, f'LEN(B{r0})>0', "wait")
        for col, k in zip("JKLMN", ("c2", "ix", "sd", "st", "ss")):
            cf(f"{col}{r0}:{col}{r0+NPT-1}", f"AND(ISNUMBER({col}{r0}),ABS({col}{r0})>{LIM[k]})", "bad")
    cf("B8:G8", 'LEFT($B$8,4)="全部合格"', "ok")
    cf("B8:G8", 'LEFT($B$8,3)="有超限"', "bad")
    cf("B8:G8", "TRUE", "wait")

    # 輸入驗證
    c = f"D{S1}"
    ang = DataValidation(type="custom", formula1=f"AND(ISNUMBER({c}),NOT({bad_angle(c)}))", allow_blank=True,
                         showErrorMessage=True, errorTitle="角度格式錯誤",
                         error="請用 DDD.MMSS 輸入，例如 56°18′53″ 輸入 56.1853；分、秒須小於 60。")
    pos = DataValidation(type="decimal", operator="greaterThan", formula1="0", allow_blank=True,
                         showErrorMessage=True, errorTitle="數值錯誤", error="請輸入大於 0 的數值。")
    for r0 in (S1, S2):
        e = r0 + NPT - 1
        ang.add(f"D{r0}:E{e}"); ang.add(f"G{r0}:H{e}")
        pos.add(f"F{r0}:F{e}"); pos.add(f"I{r0}:I{e}")
    pos.add("R3:R8")
    ws.add_data_validation(ang)
    ws.add_data_validation(pos)

    # 版面
    widths = dict(A=10, B=19, C=9, D=13.5, E=13.5, F=10.5, G=13.5, H=13.5, I=10.5, J=9, K=9, L=13, M=9, N=13,
                  O=16, P=16, Q=16, R=12, S=3, T=12, U=12, V=12, W=12, X=12, Y=12, Z=12, AA=12)
    for k, w in widths.items():
        ws.column_dimensions[k].width = w
    for r in range(1, LOG + 5):
        ws.row_dimensions[r].height = 24
    for r in (S1 - 1, S2 - 1):
        ws.row_dimensions[r].height = 54
    ws.row_dimensions[8].height = 30
    put(ws, "T10", "以下為計算用輔助欄（單位：秒／公尺），請勿修改", align=Alignment(vertical="center"))
    ws.freeze_panes = "C1"
    ws.print_area = f"A1:R{LOG+4}"
    ws.page_setup.orientation, ws.page_setup.paperSize = "landscape", 9
    ws.page_setup.fitToWidth = ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_margins.left = ws.page_margins.right = ws.page_margins.top = ws.page_margins.bottom = 0.3
    ws.protection.sheet = True               # 未設密碼，可自行解除
    ws.protection.formatColumns = ws.protection.formatRows = False


def fill_example(ws):
    """填入 field_book.csv（模擬數據）。"""
    def num(t):
        d, m, s = re.match(r"(\d+)°(\d+)′(\d+)″", t).groups()
        return float(f"{int(d)}.{m}{s}")
    with open(Path(__file__).with_name("field_book.csv"), encoding="utf-8-sig") as f:
        data = list(csv.DictReader(f))
    prism = {"BS-01": 1.6, "FS-01": 1.5, "FS-02": 1.5}
    for i, d in enumerate(data):
        r = (S1 if d["測回數"] == "1" else S2) + i % 3
        if d["測回數"] == "1":
            ws[f"A{r}"], ws[f"C{r}"] = d["照準點"], prism[d["照準點"]]
        for col, k in zip("DEGH", ("正鏡水平角", "正鏡天頂距", "倒鏡水平角", "倒鏡天頂距")):
            ws[f"{col}{r}"] = num(d[k])
        ws[f"F{r}"], ws[f"I{r}"] = float(d["正鏡斜距(m)"]), float(d["倒鏡斜距(m)"])
    ws["B3"], ws["F3"], ws["F5"], ws["F6"] = "範例（模擬）", "STN-01", 1.52, 105.5


GUIDE = [
    ("使用步驟", None),
    ("1", "每個測站使用一張「觀測手簿」。下一站請先複製空白的「觀測手簿」工作表，再改工作表名稱。"),
    ("2", "只填淡黃底、藍字的儲存格，其他欄位由公式計算。"),
    ("3", "先填點名與稜鏡高。第一列固定為後視點，其下最多 5 個前視點；用不到的列留白。"),
    ("4", "正鏡由上往下測，倒鏡由下往上測。第 2 測回的點名與稜鏡高會自動帶入。"),
    ("5", "看「判定」欄：綠色為合格；黃色為未完成；紅色須重測或更正，並會寫明超限項目。"),
    ("6", "看到「全部合格，可搬站」再收儀器。"),
    ("角度輸入", None),
    ("格式", "DDD.MMSS。例：56°18′53″ 輸入 56.1853；0°00′02″ 輸入 0.0002；56°18′53.5″ 輸入 56.18535。"),
    ("計算定義", None),
    ("2c 差", "正鏡水平角 −（倒鏡水平角 ± 180°）"),
    ("指標差", "（正鏡天頂距 + 倒鏡天頂距 − 360°）÷ 2"),
    ("測回差", "第 2 測回歸零方向值 − 第 1 測回歸零方向值"),
    ("斜距較差", "正倒鏡較差 = 正鏡 − 倒鏡；測回間較差 = 第 2 測回平均 − 第 1 測回平均"),
    ("限差", None),
    ("預設值", "2c 差 ±6″、指標差 ±8″、測回差 ±5″、斜距 ±2 mm，為使用者指定值；等於限差視為合格。"),
    ("修改", "各手簿右上角可直接修改，請依契約規範填寫，並在觀測前設定好。"),
    ("度盤提醒", "後視正鏡讀數偏離度盤配置值超過 60″ 時顯示紅字，僅供提醒，不影響判定。第 2 測回預設 90°，若置 270°05′40″ 就填 270.0540。"),
    ("注意事項", None),
    ("重測", "超限讀數請保留在下方「重測紀錄」，再填入重測讀數。"),
    ("後視超限", "後視的水平角會影響該測回所有歸零方向值，重測後請重新查看每一點的判定。"),
    ("工作表保護", "公式欄已保護但未設密碼，可由「校閱 → 取消保護工作表」解除。"),
    ("範例", "「範例（模擬）」工作表為模擬數據，僅示範填寫方式，不可作為成果。"),
]


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else str(Path(__file__).with_name("外業觀測手簿.xlsx"))
    wb = Workbook()
    ws = wb.active
    ws.title = "觀測手簿"
    book(ws, "全測站儀 2 測回水平角與三角高程觀測手簿", "淡黃底為填寫欄；角度以 DDD.MMSS 輸入（56°18′53″ → 56.1853）")
    ex = wb.create_sheet("範例（模擬）")
    book(ex, "範例：全測站儀 2 測回觀測手簿", "本頁為模擬數據，僅示範填寫方式，不可作為測量成果")
    fill_example(ex)
    ex.sheet_properties.tabColor = "C00000"
    g = wb.create_sheet("使用說明")
    g.sheet_view.showGridLines = False
    g.column_dimensions["A"].width, g.column_dimensions["B"].width = 14, 95
    for r, (a, b) in enumerate(GUIDE, 1):
        if b is None:
            merged(g, f"A{r}", f"B{r}", a, "head", align=LEFT)
        else:
            put(g, f"A{r}", a, "sub", bold=True)
            put(g, f"B{r}", b, align=LEFT).border = BOX
        g.row_dimensions[r].height = 24
    g.page_setup.orientation, g.page_setup.paperSize = "landscape", 9
    g.page_setup.fitToHeight = 0
    g.sheet_properties.pageSetUpPr.fitToPage = True
    wb.save(out)


if __name__ == "__main__":
    main()
