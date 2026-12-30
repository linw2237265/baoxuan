#!/usr/bin/env python3
"""產生「導線觀測手簿範本 Excel」：每站 8 列、2 測回正倒鏡，附即時檢核與對向檢核。

用法：python3 make_traverse_book.py [輸出.xlsx] [測站數]    （需 openpyxl）
每站列序：第 1 測回 正後視、正前視、倒前視、倒後視；第 2 測回相同。
天頂距列序：後視正、後視倒、前視正、前視倒；第 2 測回相同。
"""
import math
import random
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Protection, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.pagebreak import Break

TOP = 5                                             # 第一站起始列
KAI, MING = "標楷體", "新細明體"
fill = lambda c: PatternFill("solid", fgColor=c)
INP, HEAD, OK, BAD, WAIT = map(fill, ("FFF9DB", "D9E6F2", "C6EFCE", "FFC7CE", "FFEB9C"))
thin, med = Side(style="thin", color="808080"), Side(style="medium")
SIGN = "+0.0;-0.0;0.0"


def cell(ws, ref, v=None, fmt=None, inp=False, bold=False, h="right", font=MING, size=10, bg=None):
    c = ws[ref]
    c.value = v
    c.font = Font(name=font, size=size, bold=bold, color="0000FF" if inp else "000000")
    c.alignment = Alignment(horizontal=h, vertical="center", wrap_text=True)
    if fmt:
        c.number_format = fmt
    if inp:
        c.fill, c.protection = INP, Protection(locked=False)
    elif bg:
        c.fill = bg
    return c


def merge(ws, a, b, *args, **kw):
    """合併前先設好每一格，保留框線與鎖定狀態。"""
    for row in ws[f"{a}:{b}"]:
        for c in row:
            cell(ws, c.coordinate, None, **{k: v for k, v in kw.items() if k in ("inp", "bg")})
    cell(ws, a, *args, **kw)
    ws.merge_cells(f"{a}:{b}")


def wrap(x):
    return f"(MOD({x}+648000,1296000)-648000)"


def dms3(ws, cols, r, src, **kw):
    """把秒值拆成 度|分|秒 三格（四捨五入至 1 秒）。"""
    n = f"MOD(ROUND({src},0),1296000)"
    for col, f, fmt in zip(cols, (f"INT({n}/3600)", f"INT(MOD({n},3600)/60)", f"MOD({n},60)"), ("0", "00", "00")):
        cell(ws, f"{col}{r}", f'=IF(ISNUMBER({src}),{f},"")', fmt, **kw)


def station(ws, r):
    R = [r + i for i in range(8)]
    for i, q in enumerate(R):
        cell(ws, f"C{q}", "正正倒倒正正倒倒"[i], h="center")
        for cols in ("DEF", "MNO"):
            for c, fmt in zip(cols, ("0", "00", "00")):
                cell(ws, f"{c}{q}", None, fmt, inp=True)
        for h, (d, m, s) in (("X", "DEF"), ("Y", "MNO")):      # 讀數化秒
            g = f"{d}{q}:{s}{q}"
            cell(ws, f"{h}{q}", f'=IF(COUNTA({g})=0,"",IF(COUNT({g})<3,"ERR",IF(OR({d}{q}<0,{d}{q}>=360,'
                 f'{m}{q}<0,{m}{q}>=60,{s}{q}<0,{s}{q}>=60),"ERR",{d}{q}*3600+{m}{q}*60+{s}{q})))', "0.0")
    # 點名、儀器高、稜鏡高、斜距
    cell(ws, f"B{R[0]}", None, "@", inp=True, bold=True, h="left")
    cell(ws, f"A{R[1]}", None, "@", inp=True, bold=True, h="center")
    cell(ws, f"B{R[1]}", None, "@", inp=True, bold=True, h="left")
    cell(ws, f"A{R[2]}", None, "0.000", inp=True, h="center")
    cell(ws, f"B{R[3]}", f'=IF(B{R[0]}="","",B{R[0]})', bold=True, h="left")
    merge(ws, f"J{R[0]}", f"L{R[0]}", None, '"BS: "0.000', inp=True)
    merge(ws, f"J{R[2]}", f"L{R[2]}", None, '"FS: "0.000', inp=True)
    for i, t in ((0, "SD:"), (1, "HD:"), (2, "SD:"), (3, "HD:"), (4, "△H後:"), (6, "△H前:")):
        cell(ws, f"P{R[i]}", t, h="left", size=9)
    for i in (0, 2):
        cell(ws, f"Q{R[i]}", None, "0.000", inp=True)
    # 夾角
    for i, fs, bs in ((1, 1, 0), (2, 2, 3), (5, 5, 4), (6, 6, 7)):
        cell(ws, f"Z{R[i]}", f'=IF(COUNT(X{R[fs]},X{R[bs]})=2,MOD(X{R[fs]}-X{R[bs]},1296000),"")', "0.0")
        dms3(ws, "GHI", R[i], f"Z{R[i]}")
    for i in (0, 4):
        a, b = f"Z{R[i+1]}", f"Z{R[i+2]}"
        cell(ws, f"AA{R[i]}", f'=IF(COUNT({a},{b})=2,{a}+{wrap(f"{b}-{a}")}/2,"")', "0.00")
    m1, m2, u = f"AA{R[0]}", f"AA{R[4]}", f"U{R[7]}"
    cell(ws, u, f'=IF(COUNT({m1},{m2})=2,ROUND({wrap(f"{m2}-{m1}")},2),"")', SIGN)
    cell(ws, f"AA{R[7]}", f'=IF(ISNUMBER({u}),MOD({m1}+{u}/2,1296000),"")', "0.00")
    dms3(ws, "JKL", R[7], f"AA{R[7]}", bold=True)
    # 2c 差、指標差
    for l, rr in ((1, 2), (0, 3), (5, 6), (4, 7)):
        cell(ws, f"S{R[rr]}", f'=IF(COUNT(X{R[l]},X{R[rr]})=2,ROUND(MOD(X{R[l]}-X{R[rr]},1296000)-648000,1),"")', SIGN)
    for l in (0, 2, 4, 6):
        cell(ws, f"T{R[l+1]}", f'=IF(COUNT(Y{R[l]},Y{R[l+1]})=2,ROUND((Y{R[l]}+Y{R[l+1]}-1296000)/2,2),"")', SIGN)
    # 平均天頂距、平距、高差（後視 i=0、前視 i=2）
    for i, dh in ((0, 4), (2, 6)):
        y = [f"Y{R[i+k]}" for k in (0, 1, 4, 5)]
        z, sd = f"AB{R[i]}", f"Q{R[i]}"
        cell(ws, z, f'=IF(COUNT({",".join(y)})=4,({y[0]}-{y[1]}+{y[2]}-{y[3]}+2592000)/4,'
             f'IF(COUNT({y[0]},{y[1]})=2,({y[0]}-{y[1]}+1296000)/2,IF(ISNUMBER({y[0]}),{y[0]},"")))', "0.00")
        cell(ws, f"Q{R[i+1]}", f'=IF(COUNT({z},{sd})=2,{sd}*SIN(RADIANS({z}/3600)),"")', "0.000")
        cell(ws, f"Q{R[dh]}", f'=IF(COUNT({z},{sd},$A{R[2]},J{R[i]})=4,'
             f'{sd}*COS(RADIANS({z}/3600))+$A{R[2]}-J{R[i]},"")', "0.000")
    # 判定
    s, t, y = f"S{R[0]}:S{R[7]}", f"T{R[0]}:T{R[7]}", lambda i: f"N(Y{R[i]})"
    over = lambda g, lim: f'COUNTIF({g},">"&{lim})+COUNTIF({g},"<"&-{lim})'
    swap = ",".join([f"{y(i)}>648000" for i in (0, 2, 4, 6)]
                    + [f'AND(ISNUMBER(Y{R[i]}),{y(i)}<648000)' for i in (1, 3, 5, 7)])
    txt = (f'IF({over(s, "$T$1")}>0," 2c差","")&IF({over(t, "$T$2")}>0," 指標差","")'
           f'&IF(ISNUMBER({u}),IF(ABS({u})>$T$3," 測回差",""),"")')
    # 只用非重複欄位計數；B 第 4 列為公式不計
    n = (f"(COUNTA(D{R[0]}:F{R[7]},M{R[0]}:O{R[7]},A{R[1]}:A{R[2]},B{R[0]}:B{R[1]},"
         f"J{R[0]},J{R[2]},Q{R[0]},Q{R[2]}))")
    full = f"AND(COUNT(X{R[0]}:Y{R[7]})=16,COUNT(A{R[2]},J{R[0]},J{R[2]},Q{R[0]},Q{R[2]})=5)"
    merge(ws, f"V{R[0]}", f"V{R[7]}",
          f'=IF({n}=0,"",IF(COUNTIF(X{R[0]}:Y{R[7]},"ERR")>0,"錯誤：角度缺格、≥360° 或分秒≥60",'
          f'IF(OR(A{R[1]}="",B{R[0]}="",B{R[1]}=""),"錯誤：缺點名",IF(OR({swap}),"錯誤：天頂距正倒鏡錯置",'
          f'IF(({txt})<>"","重測："&TRIM({txt}),IF({full},"合格","讀數未齊"))))))', h="center", bold=True)
    # 框線
    for i, q in enumerate(R):
        for col in "ABCDEFGHIJKLMNOPQ":
            ws[f"{col}{q}"].border = Border(
                left=med if col == "A" else thin if col in "BCDGJMP" else None,
                right=med if col == "Q" else None,
                top=med if i == 0 else thin if col in "CDEFMNO" or (i == 4 and col > "B") else None,
                bottom=med if i == 7 else None)
        for col in "STUV":
            ws[f"{col}{q}"].border = Border(left=thin, right=thin, top=med if i == 0 else thin,
                                            bottom=med if i == 7 else thin)


def book(ws, count):
    ws.sheet_view.showGridLines = False
    k = dict(font=KAI, size=12, h="center", bg=HEAD)
    i = dict(inp=True, h="center", size=12)
    cell(ws, "A1", "工程名稱:", **k); merge(ws, "B1", "Q1", None, **i)
    cell(ws, "A2", "測量人員:", **k); cell(ws, "B2", None, **i)
    merge(ws, "C2", "F2", "測量期間:", **k); merge(ws, "G2", "L2", None, **i)
    merge(ws, "M2", "O2", "測量儀器:", **k); merge(ws, "P2", "Q2", None, **i)
    cell(ws, "A3", "測  站", **k); cell(ws, "A4", "儀器高", **k)
    merge(ws, "B3", "B4", "視 點", **k); merge(ws, "C3", "C4", "鏡位", **k)
    merge(ws, "D3", "L3", "水         平         角", **k)
    for a, b, t in (("D4", "F4", "觀 測 角"), ("G4", "I4", "半測回角"), ("J4", "L4", "測回中數"),
                    ("M3", "O3", "天頂距(正)"), ("M4", "O4", "天頂距(倒)"), ("P3", "Q4", "斜距/平距/高差")):
        merge(ws, a, b, t, **k)
    for r, (t, v) in enumerate((("2c差限差±″", 6), ("指標差限差±″", 8), ("測回差限差±″", 5)), 1):
        cell(ws, f"S{r}", t, size=9, h="center", bg=HEAD)
        cell(ws, f"T{r}", v, inp=True, h="center")
    for col, t in zip("STUV", ("2c差(″)", "指標差(″)", "測回差(″)", "判定")):
        cell(ws, f"{col}4", t, h="center", bold=True, bg=HEAD)
    end = TOP + 8 * count - 1
    v = f"$V${TOP}:$V${end}"
    for r, (t, f) in enumerate((("合格站數", f'=COUNTIF({v},"合格")'),
                                ("重測／錯誤站數", f'=COUNTIF({v},"重測*")+COUNTIF({v},"錯誤*")'),
                                ("讀數未齊站數", f'=COUNTIF({v},"讀數未齊")')), 1):
        cell(ws, f"U{r}", t, size=9, h="center", bg=HEAD)
        cell(ws, f"V{r}", f, "0", h="center", bold=True)
    for col, t in zip(("X", "Y", "Z", "AA", "AB"), ("水平讀數(秒)", "天頂讀數(秒)", "半測回角(秒)", "測回角/中數(秒)", "平均天頂(秒)")):
        cell(ws, f"{col}4", t, h="center", bg=HEAD, size=9)
    cell(ws, "X3", "計算用輔助欄，請勿修改", h="left", size=9)
    for row in ws["A1:Q4"]:
        for c in row:
            c.border = Border(left=thin, right=thin, top=thin, bottom=thin)
    for n in range(count):
        station(ws, TOP + 8 * n)
        if n % 5 == 4 and n < count - 1:
            ws.row_breaks.append(Break(id=TOP + 8 * n + 7))

    def cf(ref, f, bg):
        ws.conditional_formatting.add(ref, FormulaRule(formula=[f], fill=bg, stopIfTrue=True))
    for col, lim in (("S", 1), ("T", 2), ("U", 3)):
        cf(f"{col}{TOP}:{col}{end}", f"AND(ISNUMBER({col}{TOP}),ABS(N({col}{TOP}))>$T${lim})", BAD)
    cf(f"V{TOP}:V{end}", f'V{TOP}="合格"', OK)
    cf(f"V{TOP}:V{end}", f'OR(LEFT(V{TOP},2)="重測",LEFT(V{TOP},2)="錯誤")', BAD)
    cf(f"V{TOP}:V{end}", f'V{TOP}="讀數未齊"', WAIT)

    def dv(cols, **kw):
        d = DataValidation(allow_blank=True, showErrorMessage=True, errorTitle="輸入錯誤", **kw)
        for a, b in cols:
            d.add(f"{a}{TOP}:{b}{end}")
        ws.add_data_validation(d)
    dv([("D", "D"), ("M", "M")], type="whole", operator="between", formula1="0", formula2="359", error="度須為 0～359 的整數。")
    dv([("E", "E"), ("N", "N")], type="whole", operator="between", formula1="0", formula2="59", error="分須為 0～59 的整數。")
    dv([("F", "F"), ("O", "O")], type="decimal", operator="between", formula1="0", formula2="59.9", error="秒須小於 60。")

    for col, w in dict(A=11, B=11, C=5, D=5, E=4, F=4, G=5, H=4, I=4, J=5, K=4, L=4.5, M=5, N=4, O=4.5, P=7,
                       Q=10.5, R=2, S=12, T=10, U=13, V=20, W=2, X=12, Y=12, Z=12, AA=14, AB=12).items():
        ws.column_dimensions[col].width = w
    for r in range(1, end + 1):
        ws.row_dimensions[r].height = 18 if r < TOP else 15
    ws.freeze_panes = f"A{TOP}"
    ws.print_title_rows = "1:4"
    ws.print_area = f"A1:Q{end}"
    ws.page_setup.orientation, ws.page_setup.paperSize = "portrait", 9
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_options.horizontalCentered = True
    ws.page_margins.left = ws.page_margins.right = 0.4
    ws.oddFooter.center.text = "第 &P 頁，共 &N 頁"
    ws.protection.sheet = True
    ws.protection.formatColumns = ws.protection.formatRows = False


def recip(ws, src, count):
    """相鄰測站對向檢核：平距較差、高差閉合。"""
    s = f"'{src}'!"
    last = max(7, 5 + count)                        # 只有一站時仍保留一列空範圍
    k = dict(h="center", bg=HEAD, bold=True)
    merge(ws, "A1", "H1", f"相鄰測站對向檢核（{src}）", font=KAI, size=14, h="left", bold=True)
    merge(ws, "A2", "H2", "上一站前視＝本站、本站後視＝上一站時才比對。高差已加球氣差改正（折光係數 0.14）。"
          "超過提醒值時，先查儀器高、稜鏡高是否填錯或前後視對調。", h="left")
    for r, t, v in ((3, "平距較差提醒值 (mm)", 10), (4, "高差閉合提醒值 (mm)", 20)):
        merge(ws, f"A{r}", f"C{r}", t, **k); cell(ws, f"D{r}", v, inp=True, h="center")
    merge(ws, "E3", "H4", f'="需查："&COUNTIF(H7:H{last},"請查*")&" 組；正常："&COUNTIF(H7:H{last},"正常")&" 組"',
          h="center", bold=True)
    for col, t in zip("ABCDEFGH", ("由", "至", "往測平距(m)", "返測平距(m)", "平距較差(mm)", "往測高差(m)", "高差閉合(mm)", "判定")):
        cell(ws, f"{col}6", t, **k)
    for n in range(1, count):
        r, a, b = 6 + n, TOP + 8 * (n - 1), TOP + 8 * n
        link = f'AND({s}A{a+1}<>"",{s}A{b+1}<>"",{s}B{a+1}={s}A{b+1},{s}B{b}={s}A{a+1})'
        cell(ws, f"A{r}", f'=IF({s}A{b+1}="","",{s}A{a+1}&"")', h="center")
        cell(ws, f"B{r}", f'=IF({s}A{b+1}="","",{s}A{b+1}&"")', h="center")
        cell(ws, f"C{r}", f'=IF({link},{s}Q{a+3},"")', "0.000")
        cell(ws, f"D{r}", f'=IF({link},{s}Q{b+1},"")', "0.000")
        cell(ws, f"E{r}", f'=IF(COUNT(C{r},D{r})=2,ROUND((C{r}-D{r})*1000,1),"")', SIGN)
        cell(ws, f"F{r}", f'=IF({link},{s}Q{a+6},"")', "0.000")
        cell(ws, f"G{r}", f'=IF(COUNT(C{r},F{r},{s}Q{b+4})=3,ROUND((F{r}+{s}Q{b+4}+(1-0.14)*C{r}^2/6371000)*1000,1),"")', SIGN)
        cell(ws, f"H{r}", f'=IF(B{r}="","",IF(NOT({link}),"未相接",IF(COUNT(E{r},G{r})<2,"資料未齊",'
             f'IF(ABS(E{r})>$D$3,"請查：平距",IF(ABS(G{r})>$D$4,"請查：高差／儀器高／稜鏡高","正常")))))', h="center", bold=True)
        for col in "ABCDEFGH":
            ws[f"{col}{r}"].border = Border(left=thin, right=thin, top=thin, bottom=thin)
    ref = f"H7:H{last}"
    for f, bg in (('H7="正常"', OK), ('LEFT(H7,2)="請查"', BAD), ('LEN(H7)>0', WAIT)):
        ws.conditional_formatting.add(ref, FormulaRule(formula=[f], fill=bg, stopIfTrue=True))
    for col, w in zip("ABCDEFGH", (11, 11, 13, 13, 13, 13, 13, 30)):
        ws.column_dimensions[col].width = w
    ws.row_dimensions[2].height = 32
    ws.freeze_panes = "A7"
    ws.print_title_rows = "6:6"
    ws.page_setup.paperSize, ws.page_setup.fitToHeight = 9, 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_view.showGridLines = False
    ws.protection.sheet = True


def put_station(ws, n, d):
    """填入一站：stn, bs, fs, hi, hb, hf, sb, sf；H、Z 各 8 筆 (度, 分, 秒)。"""
    r = TOP + 8 * n
    for ref, k in ((f"A{r+1}", "stn"), (f"A{r+2}", "hi"), (f"B{r}", "bs"), (f"B{r+1}", "fs"),
                   (f"J{r}", "hb"), (f"J{r+2}", "hf"), (f"Q{r}", "sb"), (f"Q{r+2}", "sf")):
        ws[ref] = d[k]
    for i in range(8):
        for cols, k in (("DEF", "H"), ("MNO", "Z")):
            if d[k][i] is not None:
                for c, v in zip(cols, d[k][i]):
                    ws[f"{c}{r+i}"] = v


def example(ws):
    """由假設坐標模擬 3 站，僅供示範。"""
    rng = random.Random(7)
    P = {"T0": (0, 0, 100), "T1": (80, 15, 102), "T2": (150, 70, 101), "T3": (165, 160, 104), "T4": (240, 210, 106)}
    dms = lambda x: (lambda n: (n // 3600, n % 3600 // 60, n % 60))(round(x) % 1296000)
    names = list(P)
    for n in range(3):
        b, s, f = names[n:n + 3]
        hi, hs, az, za, sd = 1.5 + n / 100, {}, {}, {}, {}
        for t, h in ((b, 1.52), (f, 1.48)):
            dn, de, dh = (P[t][k] - P[s][k] for k in range(3))
            dv, D = dh + h - hi, math.hypot(dn, de)
            hs[t], az[t], za[t] = h, math.degrees(math.atan2(de, dn)) * 3600, math.degrees(math.atan2(D, dv)) * 3600
            sd[t] = round(math.hypot(D, dv) + rng.gauss(0, .0008), 3)
        H, Z = [], []
        for base in (0, 324000):
            for t, face in ((b, 0), (f, 0), (f, 1), (b, 1)):
                H.append(dms(base + az[t] - az[b] + face * 648000 + rng.gauss(0, 1)))
            for t in (b, f):
                Z += [dms(za[t] + 2 + rng.gauss(0, 1)), dms(1296000 - za[t] + 2 + rng.gauss(0, 1))]
        put_station(ws, n, dict(stn=s, bs=b, fs=f, hi=hi, hb=hs[b], hf=hs[f], sb=sd[b], sf=sd[f], H=H, Z=Z))
    ws["B1"] = "範例（模擬數據，不可作為成果）"


GUIDE = [("填寫", "只填淡黃底、藍字的儲存格。角度分「度、分、秒」三格填寫；稜鏡高直接填數字，會自動顯示 BS:／FS:。"),
         ("水平角列序", "每測回：正鏡後視 → 正鏡前視 → 倒鏡前視 → 倒鏡後視。前 4 列為第 1 測回，後 4 列為第 2 測回。"),
         ("天頂距列序", "每測回：後視正 → 後視倒 → 前視正 → 前視倒。與左側水平角的列序不同，請留意。"),
         ("2c 差", "正鏡讀數 −（倒鏡讀數 ± 180°），顯示在倒鏡那一列。"),
         ("指標差", "（天頂距正 + 天頂距倒 − 360°）÷ 2，顯示在天頂距(倒)那一列。"),
         ("測回差", "第 2 測回角 − 第 1 測回角。"),
         ("測回中數", "四個半測回角平均，四捨五入至 1″。"),
         ("高差", "△H = 斜距 × cos(平均天頂距) + 儀器高 − 稜鏡高，未加球氣差改正。只有正鏡時直接用正鏡天頂距計算（含指標差），僅供參考。"),
         ("限差", "預設 2c 差 ±6″、指標差 ±8″、測回差 ±5″，在手簿 T1:T3 修改，請依契約規範設定；等於限差視為合格。"),
         ("對向檢核", "比對相鄰兩站的往返平距與高差，可找出儀器高、稜鏡高填錯。提醒值 10 mm／20 mm 為暫定值，可修改。"),
         ("重測", "超限時應現場重測，原讀數請另行保留，不可直接改數字湊合格。"),
         ("保護", "公式欄已保護但未設密碼，可由「校閱 → 取消保護工作表」解除。")]


def build(count=20):
    wb = Workbook()
    ws = wb.active
    ws.title = "導線手簿"
    book(ws, count)
    recip(wb.create_sheet("對向檢核"), "導線手簿", count)
    return wb


def add_guide(wb):
    g = wb.create_sheet("使用說明")
    g.sheet_view.showGridLines = False
    g.column_dimensions["A"].width, g.column_dimensions["B"].width = 14, 95
    for r, (a, b) in enumerate(GUIDE, 1):
        cell(g, f"A{r}", a, h="center", bold=True, bg=HEAD, size=11)
        cell(g, f"B{r}", b, h="left", size=11)
        g.row_dimensions[r].height = 34


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else str(Path(__file__).with_name("導線觀測手簿範本.xlsx"))
    wb = build(int(sys.argv[2]) if len(sys.argv) > 2 else 20)
    ex = wb.create_sheet("範例（模擬）")
    book(ex, 3)
    example(ex)
    ex.sheet_properties.tabColor = "C00000"
    add_guide(wb)
    wb.save(out)


if __name__ == "__main__":
    main()
