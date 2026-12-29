#!/usr/bin/env python3
"""全測站儀 2 測回水平角與三角高程觀測手簿：模擬數據產生器。

流程：坐標反算理論真值 -> 依觀測順序加入隨機誤差 -> 以「讀數」重新計算手簿
      -> 獨立檢核；任一項超限則整組重測（重新抽樣）。
角度讀數最小單位 1 秒，內部一律以「秒」運算。僅用標準函式庫。

用法：python3 total_station_sim.py [--seed 20250101] [--csv 輸出.csv]
"""
import argparse
import csv
import io
import math
import random

# ---------- 已知條件 ----------
STN = (2650100.000, 215200.000, 105.500)          # N, E, H
HI = 1.520                                        # 儀器高
TARGETS = {                                       # 點名: (N, E, H, 稜鏡高)
    "BS-01": (2650250.500, 215200.000, 106.200, 1.600),
    "FS-01": (2650180.250, 215320.400, 108.150, 1.500),
    "FS-02": (2650020.800, 215290.100, 104.300, 1.500),
}
BS = "BS-01"
CIRCLE = {1: 0, 2: 90 * 3600}                     # 各測回度盤配置（秒）

# ---------- 檢核限制 ----------
LIM_SETTING, LIM_2C, LIM_SET, LIM_INDEX = 5, 6, 5, 8    # 秒
LIM_SD = 0.002                                    # 斜距誤差與較差（公尺）

# ---------- 誤差模型 ----------
SIGMA_HZ, SIGMA_ZA, SIGMA_SD = 1.5, 1.5, 0.0008   # 單次讀數中誤差：秒、秒、公尺
MAX_SYS_2C, MAX_SYS_INDEX = 4.0, 5.0              # 儀器系統性 2c、指標差上限（秒）

FULL, HALF = 360 * 3600, 180 * 3600


def wrap(sec):
    """將角度差化為 -180 度 ~ +180 度。"""
    return (sec + HALF) % FULL - HALF


def dms(sec, nd=0):
    """秒 -> DDD°MM′SS″；先進位再拆解，避免出現 60 秒。"""
    unit = 10 ** nd
    n = math.floor(sec * unit + 0.5) % (FULL * unit)
    d, rem = divmod(n, 3600 * unit)
    m, s = divmod(rem, 60 * unit)
    text = f"{s // unit:02d}" + (f".{s % unit:0{nd}d}" if nd else "")
    return f"{d:03d}°{m:02d}′{text}″"


def theory():
    """坐標反算：方位角、水平夾角、天頂距（秒）與斜距（公尺）。"""
    out = {}
    for name, (n, e, h, v) in TARGETS.items():
        dn, de = n - STN[0], e - STN[1]
        dv = (h + v) - (STN[2] + HI)              # 稜鏡中心 - 儀器中心
        hd = math.hypot(dn, de)
        out[name] = dict(az=math.degrees(math.atan2(de, dn)) % 360 * 3600,
                         za=math.degrees(math.atan2(hd, dv)) * 3600,
                         hd=hd, dv=dv, sd=math.hypot(hd, dv))
    for t in out.values():
        t["hz"] = (t["az"] - out[BS]["az"]) % FULL
    return out


def observe(rng, true):
    """依 正鏡 BS->FS1->FS2、倒鏡 FS2->FS1->BS 的順序產生讀數。"""
    two_c = rng.uniform(-MAX_SYS_2C, MAX_SYS_2C)
    index = rng.uniform(-MAX_SYS_INDEX, MAX_SYS_INDEX)
    names, obs = list(TARGETS), {}
    for s, base in CIRCLE.items():
        orient = base + rng.uniform(-LIM_SETTING, LIM_SETTING)
        for face, order in (("L", names), ("R", names[::-1])):
            for p in order:
                t, o = true[p], obs.setdefault((s, p), {})
                hz = orient + t["hz"] + rng.gauss(0, SIGMA_HZ)
                za = t["za"] + rng.gauss(0, SIGMA_ZA)
                if face == "L":
                    o["HL"] = round(hz + two_c / 2) % FULL
                    o["ZL"] = round(za + index)
                else:
                    o["HR"] = round(hz + HALF - two_c / 2) % FULL
                    o["ZR"] = round(FULL - za + index)
                o["SD" + face] = round(t["sd"] + rng.gauss(0, SIGMA_SD), 3)
    return obs


def reduce_book(obs):
    """只用讀數計算手簿各欄。"""
    for o in obs.values():
        o["2c"] = wrap(o["HL"] - o["HR"] - HALF)
        o["mean"] = (o["HL"] - o["2c"] / 2) % FULL
        o["x"] = (o["ZL"] + o["ZR"] - FULL) / 2
        o["za"] = (o["ZL"] - o["ZR"] + FULL) / 2
        o["SD"] = (o["SDL"] + o["SDR"]) / 2
        o["sdiff"] = round(o["SDL"] - o["SDR"], 3)
    for (s, _), o in obs.items():
        o["zero"] = (o["mean"] - obs[s, BS]["mean"]) % FULL
    for p in TARGETS:
        a, b = obs[1, p], obs[2, p]
        diff = wrap(b["zero"] - a["zero"])
        for o in (a, b):
            o["setdiff"], o["angle"] = diff, (a["zero"] + diff / 2) % FULL
            o["sd_setdiff"] = round(b["SD"] - a["SD"], 4)
    return obs


def check(obs, true):
    """回傳 [(項目, 實測最大絕對值, 限制, 單位, 是否合格)]。"""
    def worst(f):
        return max(abs(f(k, o)) for k, o in obs.items())
    items = [
        ("後視正鏡度盤設定偏差", max(abs(wrap(obs[s, BS]["HL"] - b)) for s, b in CIRCLE.items()),
         LIM_SETTING, "″"),
        ("水平角 2c 差", worst(lambda k, o: o["2c"]), LIM_2C, "″"),
        ("測回差", worst(lambda k, o: o["setdiff"]), LIM_SET, "″"),
        ("天頂距指標差", worst(lambda k, o: o["x"]), LIM_INDEX, "″"),
        ("斜距正倒鏡較差", worst(lambda k, o: o["sdiff"]), LIM_SD, "m"),
        ("斜距測回間較差", worst(lambda k, o: o["sd_setdiff"]), LIM_SD, "m"),
        ("單次斜距對真值誤差", max(worst(lambda k, o: o[c] - true[k[1]]["sd"])
                          for c in ("SDL", "SDR")), LIM_SD, "m"),
    ]
    return [(n, v, lim, u, v <= lim) for n, v, lim, u in items]


HEAD = ["資料性質", "測回數", "照準點", "正鏡水平角", "倒鏡水平角", "2c差(秒)", "平均方向值",
        "歸零方向值", "各測回平均水平夾角", "正鏡天頂距", "倒鏡天頂距", "指標差(秒)", "平均天頂距",
        "正鏡斜距(m)", "倒鏡斜距(m)", "平均斜距(m)"]


def rows(obs):
    for (s, p), o in obs.items():
        yield ["模擬", s, p, dms(o["HL"]), dms(o["HR"]), f"{o['2c']:+d}" if o["2c"] else "0",
               dms(o["mean"], 1), dms(o["zero"], 1), dms(o["angle"], 2),
               dms(o["ZL"]), dms(o["ZR"]), f"{o['x']:+.1f}", dms(o["za"], 1),
               f"{o['SDL']:.3f}", f"{o['SDR']:.3f}", f"{o['SD']:.4f}"]


def md(head, body):
    print("| " + " | ".join(head) + " |\n|" + ":-:|" * len(head))
    for r in body:
        print("| " + " | ".join(map(str, r)) + " |")
    print()


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--seed", type=int, default=20250101, help="亂數種子（相同種子結果相同）")
    ap.add_argument("--csv", help="另存 CSV（UTF-8 BOM，可由 Excel 直接開啟）")
    a = ap.parse_args()

    true, rng = theory(), random.Random(a.seed)
    for tries in range(1, 10001):
        obs = reduce_book(observe(rng, true))
        result = check(obs, true)
        if all(r[-1] for r in result):
            break
    else:
        raise SystemExit("無法產生合格數據，請檢查誤差模型")

    print(f"（模擬數據，非實測；亂數種子 {a.seed}，第 {tries} 次抽樣合格）\n")
    print("### 理論真值\n")
    md(["照準點", "方位角", "水平夾角", "天頂距", "平距(m)", "視線高差(m)", "斜距(m)"],
       [[p, dms(t["az"], 2), dms(t["hz"], 2), dms(t["za"], 2), f"{t['hd']:.4f}",
         f"{t['dv']:+.3f}", f"{t['sd']:.4f}"] for p, t in true.items()])
    print("### 觀測手簿\n")
    md(HEAD, rows(obs))

    print("### 檢核摘要\n")
    md(["檢核項目", "最大絕對值", "限制", "結果"],
       [[n, f"{v:.4f} m" if u == "m" else f"{v:g}{u}", f"±{lim:g} {u}", "合格" if ok else "不合格"]
        for n, v, lim, u, ok in result])
    md(["測回", "照準點", "2c差(″)", "測回差(″)", "指標差(″)",
        "斜距正倒鏡較差(mm)", "斜距測回間較差(mm)"],
       [[s, p, f"{o['2c']:+d}", f"{o['setdiff']:+.1f}", f"{o['x']:+.1f}",
         f"{o['sdiff'] * 1000:+.0f}", f"{o['sd_setdiff'] * 1000:+.1f}"] for (s, p), o in obs.items()])

    print("### 三角高程回算\n")
    body = []
    for p, (_, _, h, v) in TARGETS.items():
        calc = sum(STN[2] + HI + o["SD"] * math.cos(math.radians(o["za"] / 3600)) - v
                   for (_, q), o in obs.items() if q == p) / len(CIRCLE)
        body.append([p, f"{calc:.4f}", f"{h:.3f}", f"{(calc - h) * 1000:+.1f}",
                     f"{wrap(obs[1, p]['angle'] - true[p]['hz']):+.2f}"])
    md(["照準點", "回算高程(m)", "已知高程(m)", "高程差(mm)", "夾角與真值差(″)"], body)

    buf = io.StringIO()
    csv.writer(buf, lineterminator="\n").writerows([HEAD, *rows(obs)])
    print("### CSV\n\n```csv\n" + buf.getvalue() + "```")
    if a.csv:
        with open(a.csv, "w", encoding="utf-8-sig", newline="") as f:
            f.write(buf.getvalue())


if __name__ == "__main__":
    main()
