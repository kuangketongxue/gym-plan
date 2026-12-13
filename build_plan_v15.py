# -*- coding: utf-8 -*-
"""gym-plan v15：组数调整 + 拉伸区锁定逻辑加固 + SW 缓存版本升级。

用法：python build_plan_v15.py
幂等：重复执行不会叠加改动。
审计：改完立即核对每一张受影响卡片的 data-plan-sets / data-reps / .q / .val，
      并扫描「上半身不应残留 10 组」「平板支撑不变」「拉伸区逻辑不含旧写法」。
"""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent
HTML = ROOT / "public" / "index.html"
SW = ROOT / "public" / "sw.js"

# name -> (sets, reps, q, group_gqty)
# 龙门架全部动作 / 仰卧起坐（抱杠铃片）/ 仰卧起坐器左右转体动作 / 地雷架：1 组 × 10 次
FIX = {
    "绳索侧平举": (5, "10 次", "5 组 × 10 次", "5 组 × 10 次"),
    "站姿绳索直臂下压": (5, "10 次", "5 组 × 10 次", "5 组 × 10 次"),
    "绳索面拉": (5, "10 次", "5 组 × 10 次", "5 组 × 10 次"),
    "负重卷腹（抱杠铃片）": (5, "10 次", "5 组 × 10 次", "5 组 × 10 次"),
    "躯干旋转机": (5, "10 次", "5 组 × 10 次", "5 组 × 10 次"),
    "地雷管深蹲": (1, "10 次", "1 组 × 10 次", "1 组 × 10 次"),
    # 上半身原本 10 组 × 20 次 -> 5 组 × 10 次
    "坐姿肩推机": (5, "10 次", "5 组 × 10 次", "5 组 × 10 次"),
}
KEEP = {
    "平板支撑": (1, "1 分钟", "1 组 × 1 分钟"),
}


def card_span(s: str, name: str):
    i = s.find('data-name="' + name + '"')
    if i < 0:
        raise RuntimeError("找不到卡片：" + name)
    a = s.rfind('<div class="xcard"', 0, i)
    b = len(s)
    for token in ['<div class="xcard"', '<div class="group"', '<div class="day"']:
        j = s.find(token, i)
        if j >= 0 and j < b:
            b = j
    return a, b


def patch_card(s: str, name: str, sets: int, reps: str, q: str, gqty: str) -> str:
    a, b = card_span(s, name)
    seg = s[a:b]
    seg2 = re.sub(r'data-plan-sets="\d+"', 'data-plan-sets="%d"' % sets, seg, count=1)
    seg2 = re.sub(r'data-reps="[^"]*"', 'data-reps="%s"' % reps, seg2, count=1)
    seg2 = re.sub(r'<div class="q">[^<]*</div>', '<div class="q">%s</div>' % q, seg2, count=1)
    seg2 = re.sub(r'<span class="val">\d+</span>', '<span class="val">%d</span>' % sets, seg2, count=1)
    if ('data-plan-sets="%d"' % sets) not in seg2 or ('data-reps="%s"' % reps) not in seg2:
        raise RuntimeError("卡片属性写入失败：" + name)
    s = s[:a] + seg2 + s[b:]
    # 同组的 gqty 在卡片之前，替换最近一个
    pre = s[:a]
    hits = list(re.finditer(r'<span class="gqty">([^<]*)</span>', pre))
    if not hits:
        raise RuntimeError("找不到分组 gqty：" + name)
    m = hits[-1]
    s = s[:m.start(1)] + gqty + s[m.end(1):]
    return s


OLD_OPEN = 'const k=el.dataset.day,open=k==="stretch"?(isTrain&&inWin):(DAYMAP[k]===DOW&&inWin);'
NEW_OPEN = ('const k=el.dataset.day,isStretch=(k==="stretch"),'
            'open=isStretch?(isTrain&&inWin):(DAYMAP[k]===DOW&&inWin);'
            '/* 离线只影响提示徽标，不参与锁定判断 */')
OLD_SUB = ('el.querySelector(".dhead .sub").textContent=k==="stretch"?'
           '(open?"训练后做全套":"🔒 非训练日"):(open?(recall?"回家补记中":"今天可记录"):"🔒 今天锁定");')
NEW_SUB = ('el.dataset.open=open?"1":"0";'
           'el.querySelector(".dhead .sub").textContent=isStretch?'
           '(open?"训练后做全套":"🔒 非训练日"):(open?(recall?"回家补记中":"今天可记录"):"🔒 今天锁定");')


def patch_stretch_logic(s: str) -> str:
    if OLD_OPEN in s:
        s = s.replace(OLD_OPEN, NEW_OPEN, 1)
    elif NEW_OPEN not in s:
        raise RuntimeError("拉伸锁定表达式未找到，结构已变")
    if OLD_SUB in s:
        s = s.replace(OLD_SUB, NEW_SUB, 1)
    elif NEW_SUB not in s:
        raise RuntimeError("拉伸提示表达式未找到，结构已变")
    return s


def card_attrs(s: str):
    out = {}
    for m in re.finditer(r'<div class="xcard"([^>]*)>', s):
        a = m.group(1)
        def g(k):
            z = re.search(k + r'="([^"]*)"', a)
            return z.group(1) if z else ""
        name = g("data-name")
        if name:
            out[name] = (g("data-plan-sets"), g("data-reps"))
    return out


def audit(s: str, sw: str):
    attrs = card_attrs(s)
    for name, (sets, reps, q, _) in FIX.items():
        got = attrs.get(name)
        want = (str(sets), reps)
        if got != want:
            raise RuntimeError("审计失败 %s：得到 %s，期望 %s" % (name, got, want))
    for name, (sets, reps, q) in KEEP.items():
        got = attrs.get(name)
        want = (str(sets), reps)
        if got != want:
            raise RuntimeError("审计失败（不应改动）%s：得到 %s，期望 %s" % (name, got, want))
    # 上半身区块不应残留 10 组
    a = s.find('<div class="day wed"')
    b = s.find('<div class="day sat"')
    wed = s[a:b]
    if re.search(r'data-plan-sets="10"', wed):
        names = re.findall(r'data-name="([^"]+)"[^>]*data-plan-sets="10"', wed)
        raise RuntimeError("上半身仍残留 10 组：" + "、".join(names))
    # 下半身除地雷管深蹲外保持 10×20
    lower = s[b:s.find('<div class="day stretch"')]
    lower10 = re.findall(r'data-name="([^"]+)"[^>]*data-plan-sets="10"[^>]*data-reps="20 次"', lower)
    if len(lower10) != 8:
        raise RuntimeError("下半身 10×20 项目数异常：%d（应为 8）" % len(lower10))
    if NEW_OPEN not in s or NEW_SUB not in s or OLD_OPEN in s or OLD_SUB in s:
        raise RuntimeError("拉伸锁定逻辑审计失败")
    if "const CACHE = 'gym-plan-v15';" not in sw:
        raise RuntimeError("SW 缓存版本未升级到 v15")
    return attrs


def main():
    s = HTML.read_text(encoding="utf-8")
    original = s
    for name, (sets, reps, q, gqty) in FIX.items():
        s = patch_card(s, name, sets, reps, q, gqty)
    s = patch_stretch_logic(s)
    if s != original:
        HTML.write_text(s, encoding="utf-8", newline="")
    sw = SW.read_text(encoding="utf-8")
    sw2 = sw.replace("const CACHE = 'gym-plan-v14';", "const CACHE = 'gym-plan-v15';", 1)
    if "const CACHE = 'gym-plan-v15';" not in sw2:
        raise RuntimeError("SW 缓存版本未找到 v14 标记")
    if sw2 != sw:
        SW.write_text(sw2, encoding="utf-8", newline="")
    attrs = audit(s, sw2)
    print("v15 补丁完成，逐项核对：")
    for name, (sets, reps, q, _) in FIX.items():
        print("  %s: %s×%s -> %d×%s" % (name, attrs[name][0], attrs[name][1], sets, reps))
    print("  平板支撑保持：%s×%s" % KEEP["平板支撑"][:2])
    print("  拉伸锁定：训练日开、非训练日锁；SW 缓存 gym-plan-v15")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        print("FAILED:", e, file=sys.stderr)
        sys.exit(1)
