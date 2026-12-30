#!/usr/bin/env python3
"""讀入半測回／1 測回／2 測回觀測資料，轉成導線手簿並檢核。

用法：python3 import_check.py 檔案1 [檔案2 ...] [--c2 6 --ix 8 --st 5 --dial2 90]
      不給檔案時會開啟選檔視窗。結果存為「原檔名_檢核結果.xlsx」，不改動原檔。

支援：
  1. 8 列（或 4 列）格式導線手簿 .xls／.xlsx，未觀測的列留白即可
  2. 代碼格式 .dat（2=測站 3=儀器高 62=後視 5=照準點 6=稜鏡高 7=水平角 8=天頂距 9=斜距）
  3. .csv，欄名：測站,儀器高,測回,盤位,照準點,稜鏡高,水平角,天頂距,斜距
     （盤位填 正／倒；每站第一個照準點視為後視；角度用 DDD.MMSS 或 度°分′秒″）

程式只整理實際讀數。缺少的讀數一律留白並列入「補測清單」，不會推算補入。
"""
import argparse
import csv
import io
import re
import sys
from pathlib import Path

try:
    from openpyxl import load_workbook
    import make_traverse_book as mt
except ImportError as e:
    sys.exit(f"缺少套件或檔案：{e}\n請先執行 pip install openpyxl xlrd，並將 make_traverse_book.py 放在同一資料夾")

FULL, HALF = 1296000, 648000
FACES = "正正倒倒正正倒倒"
H_TARGET = "後前前後後前前後"                      # 水平角各列的照準點
Z_SLOT = [("後", "正"), ("後", "倒"), ("前", "正"), ("前", "倒")] * 2


def text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def number(v):
    """取出數值，例如 'BS: 1.52' -> 1.52；空白回傳 None。"""
    m = re.search(r"-?\d+(?:\.\d+)?", text(v))
    return float(m.group()) if m else None


def split_dms(v):
    """DDD.MMSS(s) 或 度°分′秒″／度-分-秒 -> (度, 分, 秒)。"""
    t = text(v)
    if not t:
        return None
    if re.fullmatch(r"\d+(\.\d*)?", t):
        d, _, f = t.partition(".")
        f = f.ljust(4, "0")
        return int(d), int(f[:2]), tidy(float(f[2:4] + "." + (f[4:] or "0")))
    p = re.findall(r"\d+(?:\.\d+)?", t)
    if len(p) != 3:
        raise ValueError(f"無法判讀角度：{t}")
    return int(p[0]), int(p[1]), tidy(float(p[2]))


def tidy(x):
    x = round(x, 1)
    return int(x) if x.is_integer() else x


def blank(**kw):
    return dict(dict(stn="", bs="", fs="", hi=None, hb=None, hf=None, sb=None, sf=None,
                     H=[None] * 8, Z=[None] * 8, src=""), **kw)


# ---------- 讀檔 ----------
def grids(path):
    """回傳 [(工作表名, 二維陣列)]。依內容而非副檔名判斷新舊格式。"""
    raw = Path(path).read_bytes()
    if raw[:2] == b"PK":
        wb = load_workbook(io.BytesIO(raw), data_only=True)
        return [(s.title, [list(r) for r in s.iter_rows(values_only=True)])
                for s in wb.worksheets if s.sheet_state == "visible"]
    try:
        import xlrd
    except ImportError:
        sys.exit("讀取舊版 .xls 需要 xlrd，請執行 pip install xlrd")
    wb = xlrd.open_workbook(file_contents=raw)
    return [(s.name, [s.row_values(r) for r in range(s.nrows)]) for s in wb.sheets() if s.visibility == 0]


def read_book(path, warn):
    out, info = [], {}
    for name, g in grids(path):
        if "範例" in name or "樣式" in name:
            continue
        at = lambda r, c: g[r][c] if r < len(g) and c < len(g[r]) else None
        face = lambda r: text(at(r, 2))

        def ang(r, c):
            p = [text(at(r, c + i)) for i in range(3)]
            if not any(p):
                return None
            if not all(p):
                warn.append(f"{name} 第 {r+1} 列角度缺格，未讀入")
                return None
            try:
                return int(float(p[0])), int(float(p[1])), tidy(float(p[2]))
            except ValueError:
                warn.append(f"{name} 第 {r+1} 列角度無法判讀：{p}")
                return None

        r, found = 0, 0
        while r < len(g):
            if not (face(r) == "正" and face(r + 1) == "正" and (text(at(r, 1)) or text(at(r + 1, 0)))):
                r += 1
                continue
            n = 1
            while n < 8 and face(r + n) == FACES[n] and not (
                    n == 4 and (text(at(r + 5, 0)) or text(at(r + 4, 1)) not in ("", text(at(r, 1))))):
                n += 1
            n = 8 if n == 8 else 4 if n >= 4 else 0
            if not n:
                warn.append(f"{name} 第 {r+1} 列起的鏡位順序不是 正正倒倒，已略過")
                r += 2
                continue
            d = blank(stn=text(at(r + 1, 0)), bs=text(at(r, 1)), fs=text(at(r + 1, 1)), hi=number(at(r + 2, 0)),
                      hb=number(at(r, 9)), hf=number(at(r + 2, 9)), sb=number(at(r, 16)), sf=number(at(r + 2, 16)),
                      src=f"{name} 第 {r+1} 列")
            d["H"] = [ang(r + i, 3) if i < n else None for i in range(8)]
            d["Z"] = [ang(r + i, 12) if i < n else None for i in range(8)]
            for a in (0, 4):                       # 只有正鏡且前視天頂距填在第 2 列
                z = d["Z"]
                if z[a + 1] and z[a + 1][0] < 180 and z[a + 2] is None:
                    z[a + 2], z[a + 1] = z[a + 1], None
            out.append(d)
            found += 1
            r += n
        if found and not info:
            info = {"B1": text(at(0, 1)), "B2": text(at(1, 1)), "G2": text(at(1, 6)), "P2": text(at(1, 15))}
    return out, info


def decode(path):
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", "cp950"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            pass
    raise ValueError("文字編碼不是 UTF-8 或 Big5")


def assemble(setups, warn):
    """setups: [(測站, 儀器高, [(測回, 盤位, 點名, 稜鏡高, 水平角, 天頂距, 斜距)], 來源)] -> 每個前視一筆。"""
    out = []
    for stn, hi, obs, src in setups:
        names = list(dict.fromkeys(o[2] for o in obs))
        if len(names) < 2:
            warn.append(f"{src} 測站 {stn} 少於兩個方向，已略過")
            continue
        for fs in names[1:]:
            d = blank(stn=stn, bs=names[0], fs=fs, hi=hi, src=src)
            sds = {"後": [], "前": []}
            for s, f, p, ht, ha, za, sd in obs:
                if p not in (names[0], fs):
                    continue
                who = "後" if p == names[0] else "前"
                if s not in (1, 2):
                    warn.append(f"{src} 測站 {stn} 第 {s} 測回超出 2 測回，未讀入")
                    continue
                base = 4 * (s - 1)
                i = base + next(k for k in range(4) if FACES[k] == f and H_TARGET[k] == who)
                j = base + Z_SLOT.index((who, f))
                if d["H"][i] is not None and ha is not None:
                    warn.append(f"{src} 測站 {stn} 照準 {p} 第 {s} 測回{f}鏡有重複讀數，採用第一筆")
                    continue
                d["H"][i], d["Z"][j] = ha, za
                k = "hb" if who == "後" else "hf"
                d[k] = ht if d[k] is None else d[k]
                if sd is not None:
                    sds[who].append(sd)
            for who, k in (("後", "sb"), ("前", "sf")):
                v = sds[who]
                if v:
                    d[k] = round(sum(v) / len(v), 4)
                    if max(v) - min(v) > 0.0051:
                        warn.append(f"{stn}→{d['bs'] if who == '後' else fs} 各次斜距相差 {(max(v)-min(v))*1000:.0f} mm")
            out.append(d)
    return out


def read_dat(path, warn):
    setups = []
    for n, line in enumerate(decode(path).splitlines(), 1):
        kv = dict(re.findall(r"(\d+)=(\S*)", line))
        if "2" in kv:
            setups.append((kv["2"], number(kv.get("3")), [], f"第 {n} 行"))
        elif "5" in kv and setups:
            obs = setups[-1][2]
            f = "倒" if split_dms(kv.get("8")) and split_dms(kv["8"])[0] >= 180 else "正"
            s = 1 + sum(o[1] == f and o[2] == kv["5"] for o in obs)
            obs.append((s, f, kv["5"], number(kv.get("6")), split_dms(kv.get("7")),
                        split_dms(kv.get("8")), number(kv.get("9"))))
        elif line.strip():
            warn.append(f"第 {n} 行無法判讀，未讀入：{line.strip()[:40]}")
    return assemble(setups, warn), {}


def read_csv(path, warn):
    rows = list(csv.DictReader(io.StringIO(decode(path))))
    need = ["測站", "儀器高", "測回", "盤位", "照準點", "稜鏡高", "水平角", "天頂距", "斜距"]
    miss = [c for c in need if not rows or c not in rows[0]]
    if miss:
        raise ValueError(f"CSV 缺少欄位：{'、'.join(miss)}")
    setups = []
    for n, r in enumerate(rows, 2):
        if not text(r["測站"]):
            continue
        if not setups or setups[-1][0] != text(r["測站"]):
            setups.append((text(r["測站"]), number(r["儀器高"]), [], f"第 {n} 行"))
        f = {"正": "正", "倒": "倒", "L": "正", "R": "倒"}.get(text(r["盤位"])[:1].upper())
        if not f:
            raise ValueError(f"第 {n} 行盤位須為 正 或 倒")
        setups[-1][2].append((int(number(r["測回"]) or 1), f, text(r["照準點"]), number(r["稜鏡高"]),
                              split_dms(r["水平角"]), split_dms(r["天頂距"]), number(r["斜距"])))
    return assemble(setups, warn), {}


# ---------- 完整度與補測清單 ----------
sec = lambda a: None if a is None else a[0] * 3600 + a[1] * 60 + a[2]
wrap = lambda x: (x + HALF) % FULL - HALF


def level(d):
    """回傳 (資料程度, 缺漏說明)。"""
    H, Z = d["H"], d["Z"]
    half = [all(v is not None for v in (H[a + i], H[a + j], Z[a + i2], Z[a + j2]))
            for a in (0, 4) for i, j, i2, j2 in ((0, 1, 0, 2), (3, 2, 1, 3))]
    n = sum(v is not None for v in H + Z)
    name = ("2 測回" if all(half) else "1 測回" if half[:2] == [True] * 2 and n == 8 else
            "半測回（僅正鏡）" if half[0] and n == 4 else "不完整")
    miss = []
    for i, v in enumerate(H):
        if v is None:
            miss.append(f"第{i//4+1}測回{FACES[i]}鏡{H_TARGET[i]}視水平角")
    for i, v in enumerate(Z):
        if v is None:
            miss.append(f"第{i//4+1}測回{Z_SLOT[i][0]}視天頂距({Z_SLOT[i][1]})")
    other = [t for k, t in (("stn", "測站名"), ("bs", "後視點名"), ("fs", "前視點名"), ("hi", "儀器高"),
                            ("hb", "後視稜鏡高"), ("hf", "前視稜鏡高"), ("sb", "後視斜距"), ("sf", "前視斜距"))
             if d[k] in (None, "")]
    if name != "不完整":
        miss = [f"尚缺 {len(miss)} 筆讀數"] if miss else []
    return name, "、".join(miss + [f"缺{t}" for t in other])


def rough(d, dial2):
    """缺漏讀數的 (測回, 鏡位, 視, 點名, 概略水平角, 概略天頂距)；概略值只到分，供尋標與防止照錯點。"""
    H, Z = [sec(v) for v in d["H"]], [sec(v) for v in d["Z"]]
    if all(v is not None for v in H + Z):
        return []
    ang = [wrap(H[f] - H[b]) for b, f in ((0, 1), (3, 2), (4, 5), (7, 6)) if None not in (H[b], H[f])]
    ang = ang[0] if ang else None
    zen = {}
    for i, (who, f) in enumerate(Z_SLOT):
        if Z[i] is not None:
            zen.setdefault(who, Z[i] if f == "正" else FULL - Z[i])
    def dm(x):
        if x is None:
            return "—"
        m = round(x / 60) % 21600
        return f"約 {m // 60}°{m % 60:02d}′"
    out = []
    for i in range(8):
        a, f, who = i // 4 * 4, FACES[i], H_TARGET[i]
        j = a + Z_SLOT.index((who, f))
        if H[i] is not None and Z[j] is not None:
            continue
        base = next((H[a + k] - off for k, off in ((0, 0), (3, HALF)) if H[a + k] is not None), dial2 if a else 0)
        h = None if who == "前" and ang is None else base + (ang if who == "前" else 0) + (HALF if f == "倒" else 0)
        z = zen.get(who)
        out.append((i // 4 + 1, f, who, d["bs"] if who == "後" else d["fs"],
                    dm(h) if H[i] is None else "已有", ("—" if z is None else dm(z if f == "正" else FULL - z))
                    if Z[j] is None else "已有"))
    return out


def oddities(data):
    """不像儀器直接讀數的徵兆，僅提醒。"""
    out = []
    big = [d for d in data if any(v and v[0] >= 360 for v in d["H"] + d["Z"])]
    if big:
        out.append(f"{len(big)} 站有 ≥360° 的讀數，儀器不會顯示這種值：{'、'.join(d['stn'] for d in big[:8])}")
    means = []
    for d in data:
        H = [sec(v) for v in d["H"]]
        if None in H:
            continue
        a = [H[1] - H[0], H[2] - H[3], H[5] - H[4], H[6] - H[7]]
        means.append((sum(wrap(x - a[0]) for x in a) / 4 + a[0]) % 1 == 0)
    if len(means) >= 10 and all(means):
        out.append(f"{len(means)} 站的四個半測回角平均全部剛好是整秒，自然觀測幾乎不會如此，請核對儀器原始檔")
    return out


# ---------- 輸出 ----------
def table(ws, title, note, head, rows, widths):
    from openpyxl.styles import Border
    from openpyxl.utils import get_column_letter as L
    mt.cell(ws, "A1", title, bold=True, h="left", size=14).alignment = mt.Alignment(vertical="center")
    mt.cell(ws, "A2", note, h="left").alignment = mt.Alignment(vertical="center")
    for r, row in enumerate([head, *rows], 4):
        for c, v in enumerate(row, 1):
            inp = v is INPUT
            x = mt.cell(ws, f"{L(c)}{r}", None if inp else v, h="center", inp=inp, bold=r == 4,
                        bg=mt.HEAD if r == 4 else None)
            x.border = Border(left=mt.thin, right=mt.thin, top=mt.thin, bottom=mt.thin)
    for c, w in enumerate(widths, 1):
        ws.column_dimensions[L(c)].width = w
    ws.freeze_panes = "A5"
    ws.print_title_rows = "4:4"
    ws.page_setup.paperSize, ws.page_setup.orientation, ws.page_setup.fitToHeight = 9, "landscape", 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.sheet_view.showGridLines = False


INPUT = object()


def convert(path, a):
    warn, ext = [], Path(path).suffix.lower()
    reader = {".dat": read_dat, ".csv": read_csv, ".xls": read_book, ".xlsx": read_book, ".xlsm": read_book}.get(ext)
    if not reader:
        raise ValueError(f"不支援 {ext or '無副檔名'}；可用 .xls .xlsx .dat .csv")
    data, info = reader(path, warn)
    if not data:
        raise ValueError("找不到可判讀的測站資料，請確認格式")
    wb = mt.build(len(data))
    ws = wb["導線手簿"]
    for n, d in enumerate(data):
        mt.put_station(ws, n, d)
    for k, v in info.items():
        ws[k] = v or None
    ws["T1"], ws["T2"], ws["T3"] = a.c2, a.ix, a.st

    odd = oddities(data)
    lv = [level(d) for d in data]
    t = wb.create_sheet("資料完整度", 0)
    table(t, "資料完整度與判定", "判定依「導線手簿」公式即時更新。半測回無法檢核 2c 差、指標差、測回差；1 測回無法檢核測回差。",
          ["序", "測站", "後視", "前視", "資料程度", "判定", "缺漏項目", "來源位置"],
          [[n + 1, d["stn"], d["bs"], d["fs"], l, f"='導線手簿'!V{mt.TOP + 8*n}", m, d["src"]]
           for n, (d, (l, m)) in enumerate(zip(data, lv))], (6, 12, 12, 12, 18, 34, 50, 22))
    end = 5 + len(data) - 1
    for f, bg in (('F5="合格"', mt.OK), ('OR(LEFT(F5,2)="重測",LEFT(F5,2)="錯誤")', mt.BAD), ('LEN(F5)>0', mt.WAIT)):
        t.conditional_formatting.add(f"F5:F{end}", mt.FormulaRule(formula=[f], fill=bg, stopIfTrue=True))
    for r, m in enumerate(["【提醒】" + x for x in odd] + ["【讀檔】" + x for x in warn], end + 2):
        c = mt.cell(t, f"A{r}", m, h="left")
        c.alignment = mt.Alignment(vertical="center")
        c.font = mt.Font(name=mt.MING, size=10, color="C00000")

    # 同一站多個前視共用後視，清單不重複列後視
    need = [[*x, INPUT, INPUT, INPUT] for x in dict.fromkeys(
        (d["stn"], *x) for d in data for x in rough(d, a.dial2_sec))]
    if need:
        t2 = wb.create_sheet("補測清單", 1)
        table(t2, "補測清單", "概略角度只到分，僅供尋找方向與防止照錯點，不是觀測值。請現場照準後填入實測讀數，再抄入「導線手簿」。",
              ["測站", "測回", "鏡位", "視", "照準點", "概略水平角", "概略天頂距", "實測水平角", "實測天頂距", "實測斜距(m)"],
              need, (12, 7, 7, 7, 12, 16, 16, 18, 18, 14))
    mt.add_guide(wb)
    wb.active = 0
    out = Path(path).with_name(Path(path).stem + "_檢核結果.xlsx")
    k = 2
    while out.exists():
        out = Path(path).with_name(f"{Path(path).stem}_檢核結果({k}).xlsx")
        k += 1
    wb.save(out)
    count = {}
    for l, _ in lv:
        count[l] = count.get(l, 0) + 1
    print(f"\n{Path(path).name}：讀入 {len(data)} 站（" + "、".join(f"{k} {v}" for k, v in count.items()) + "）")
    print(f"  需補測讀數 {len(need)} 項")
    for m in odd:
        print("  提醒：" + m)
    for m in warn[:20]:
        print("  讀檔：" + m)
    if len(warn) > 20:
        print(f"  其餘 {len(warn)-20} 則讀檔訊息見「資料完整度」工作表")
    print(f"  已存檔：{out}")
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("files", nargs="*")
    p.add_argument("--c2", type=float, default=6, help="2c 差限差（秒）")
    p.add_argument("--ix", type=float, default=8, help="指標差限差（秒）")
    p.add_argument("--st", type=float, default=5, help="測回差限差（秒）")
    p.add_argument("--dial2", default="90", help="第 2 測回度盤配置 DDD.MMSS，用於補測清單")
    a = p.parse_args()
    a.dial2_sec = sec(split_dms(a.dial2))
    if not a.files:
        try:
            import tkinter
            from tkinter import filedialog
            root = tkinter.Tk()
            root.withdraw()
            a.files = filedialog.askopenfilenames(title="選擇觀測資料", filetypes=[("觀測資料", "*.xls *.xlsx *.dat *.csv")])
        except Exception:
            p.error("無法開啟選檔視窗，請在指令後面加上檔案路徑")
    bad = 0
    for f in a.files:
        try:
            convert(f, a)
        except (ValueError, OSError) as e:
            bad += 1
            print(f"\n{Path(f).name}：失敗，{e}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
