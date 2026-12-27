"""
生成小程序图标资源（参考图风格：薄荷绿线性/面性图标）。
用 8 倍超采样绘制再缩小，保证边缘干净无锯齿。
输出：miniprogram/assets/icons/<name>.png（透明底）
"""
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), '..', 'miniprogram', 'assets', 'icons')
os.makedirs(OUT, exist_ok=True)

S = 8            # 超采样倍数
BASE = 64        # 画布基准边长（最终输出 64px）
W = BASE * S

GREEN = (31, 199, 148, 255)
GREEN_D = (23, 172, 127, 255)
WHITE = (255, 255, 255, 255)
DARK = (59, 53, 90, 255)
PINK = (244, 114, 182, 255)
BLUE = (96, 165, 250, 255)
ORANGE = (251, 146, 60, 255)
GRAY = (148, 163, 184, 255)

LW = int(W * 0.085)      # 线宽
R = W * 0.5              # 画布半径


def new_canvas():
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def save(img, name, size=64):
    path = os.path.join(OUT, name + '.png')
    img.resize((size, size), Image.LANCZOS).save(path)
    return path


def stroke(d, pts, color, width, closed=False, cap=True):
    p = list(pts) + ([pts[0]] if closed else [])
    d.line(p, fill=color, width=width, joint='curve')
    if cap:
        r = width / 2
        for x, y in p:
            d.ellipse([x - r, y - r, x + r, y + r], fill=color)


def round_rect(d, box, radius, fill=None, outline=None, width=1):
    d.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def icon_base(color=GREEN, filled=False):
    """底板：可选圆形薄荷底"""
    img, d = new_canvas()
    if filled:
        d.ellipse([0, 0, W, W], fill=color)
    return img, d


# ---------------- 各功能图标 ----------------
def ic_team():
    """队伍管理：三人小组"""
    img, d = icon_base()
    c = GREEN
    # 中心头
    d.ellipse([W*0.38, W*0.16, W*0.62, W*0.40], fill=c)
    # 左右头
    d.ellipse([W*0.13, W*0.26, W*0.33, W*0.46], fill=c)
    d.ellipse([W*0.67, W*0.26, W*0.87, W*0.46], fill=c)
    # 中心身体
    d.rounded_rectangle([W*0.30, W*0.48, W*0.70, W*0.86], radius=W*0.16, fill=c)
    # 左右身体
    d.rounded_rectangle([W*0.07, W*0.56, W*0.36, W*0.86], radius=W*0.13, fill=c)
    d.rounded_rectangle([W*0.64, W*0.56, W*0.93, W*0.86], radius=W*0.13, fill=c)
    return img


def ic_signup():
    """我的报名：文档 + 勾"""
    img, d = icon_base()
    c = GREEN
    round_rect(d, [W*0.20, W*0.12, W*0.72, W*0.88], radius=W*0.10, outline=c, width=LW)
    # 文档内横线
    for i, y in enumerate([0.30, 0.42, 0.54]):
        d.line([(W*0.30, W*y), (W*0.52, W*y)], fill=c, width=int(LW*0.8))
    # 右下勾
    stroke(d, [(W*0.54, W*0.74), (W*0.64, W*0.84), (W*0.86, W*0.56)], GREEN_D, int(LW*1.25))
    return img


def ic_scorecard():
    """计分表：表格 + 笔"""
    img, d = icon_base()
    c = GREEN
    round_rect(d, [W*0.14, W*0.16, W*0.72, W*0.88], radius=W*0.09, outline=c, width=LW)
    # 表头分隔
    d.line([(W*0.14, W*0.36), (W*0.72, W*0.36)], fill=c, width=LW)
    # 竖线
    d.line([(W*0.43, W*0.36), (W*0.43, W*0.88)], fill=c, width=int(LW*0.7))
    # 横线
    for y in [0.52, 0.68]:
        d.line([(W*0.14, W*y), (W*0.72, W*y)], fill=c, width=int(LW*0.7))
    # 笔
    stroke(d, [(W*0.60, W*0.80), (W*0.90, W*0.50)], GREEN_D, int(LW*1.1))
    d.polygon([(W*0.56, W*0.86), (W*0.66, W*0.76), (W*0.60, W*0.80)], fill=GREEN_D)
    return img


def ic_group():
    """微信群：两个气泡"""
    img, d = icon_base()
    c = GREEN
    d.ellipse([W*0.08, W*0.16, W*0.66, W*0.66], outline=c, width=LW)
    d.polygon([(W*0.24, W*0.62), (W*0.20, W*0.80), (W*0.38, W*0.65)], fill=c)
    d.ellipse([W*0.40, W*0.38, W*0.92, W*0.80], fill=GREEN)
    d.polygon([(W*0.62, W*0.76), (W*0.66, W*0.92), (W*0.80, W*0.78)], fill=GREEN)
    # 小圆点
    for x in [0.26, 0.36, 0.46]:
        d.ellipse([W*x - LW*0.5, W*0.38 - LW*0.5, W*x + LW*0.5, W*0.38 + LW*0.5], fill=c)
    return img


def ic_key():
    """修改密码：钥匙"""
    img, d = icon_base()
    c = GREEN
    d.ellipse([W*0.10, W*0.30, W*0.46, W*0.66], outline=c, width=LW)
    d.line([(W*0.40, W*0.48), (W*0.88, W*0.48)], fill=c, width=LW)
    d.line([(W*0.74, W*0.48), (W*0.74, W*0.66)], fill=c, width=int(LW*0.9))
    d.line([(W*0.62, W*0.48), (W*0.62, W*0.62)], fill=c, width=int(LW*0.9))
    return img


def ic_logout():
    """退出登录：箭头出门"""
    img, d = icon_base()
    c = GREEN
    # 门框（开口）
    stroke(d, [(W*0.60, W*0.14), (W*0.20, W*0.14), (W*0.20, W*0.86), (W*0.60, W*0.86)], c, LW)
    # 箭头
    stroke(d, [(W*0.46, W*0.50), (W*0.84, W*0.50)], c, LW)
    stroke(d, [(W*0.66, W*0.32), (W*0.84, W*0.50), (W*0.66, W*0.68)], c, LW)
    return img


def ic_edit():
    """基本资料：文档 + 笔"""
    img, d = icon_base()
    c = GREEN
    round_rect(d, [W*0.16, W*0.10, W*0.66, W*0.90], radius=W*0.09, outline=c, width=LW)
    for y in [0.28, 0.42]:
        d.line([(W*0.26, W*y), (W*0.52, W*y)], fill=c, width=int(LW*0.75))
    stroke(d, [(W*0.52, W*0.86), (W*0.88, W*0.50)], GREEN_D, int(LW*1.15))
    d.polygon([(W*0.48, W*0.90), (W*0.58, W*0.80), (W*0.52, W*0.86)], fill=GREEN_D)
    return img


def ic_opinion():
    """反馈意见：对话气泡 + 感叹"""
    img, d = icon_base()
    c = GREEN
    d.ellipse([W*0.08, W*0.16, W*0.66, W*0.68], outline=c, width=LW)
    d.polygon([(W*0.24, W*0.64), (W*0.20, W*0.82), (W*0.38, W*0.67)], fill=c)
    d.ellipse([W*0.28, W*0.28, W*0.34, W*0.34], fill=c)
    d.rectangle([W*0.285, W*0.38, W*0.335, W*0.50], fill=c)
    # 第二个小气泡
    d.ellipse([W*0.48, W*0.44, W*0.94, W*0.86], fill=GREEN)
    d.polygon([(W*0.68, W*0.82), (W*0.72, W*0.96), (W*0.84, W*0.84)], fill=GREEN)
    return img


def ic_contact():
    """紧急联系人：电话听筒（单层绘制后旋转 -45°）"""
    layer = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    c = GREEN
    # 竖直听筒主体
    d.rounded_rectangle([W*0.40, W*0.20, W*0.60, W*0.80], radius=W*0.10, fill=c)
    # 上下听筒耳（宽扁的圆角块）
    d.rounded_rectangle([W*0.30, W*0.10, W*0.70, W*0.34], radius=W*0.11, fill=c)
    d.rounded_rectangle([W*0.30, W*0.66, W*0.70, W*0.90], radius=W*0.11, fill=c)
    img = layer.rotate(45, resample=Image.BICUBIC, center=(W*0.5, W*0.5))
    return img


def ic_notice():
    """紧急救援：铃铛（圆润钟体）"""
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    c = GREEN
    # 顶部提手
    d.ellipse([W*0.44, W*0.08, W*0.56, W*0.20], fill=c)
    # 钟体：由上到下渐宽的圆角轮廓
    d.pieslice([W*0.18, W*0.18, W*0.82, W*0.82], 180, 360, fill=c)
    d.polygon([(W*0.18, W*0.50), (W*0.82, W*0.50), (W*0.90, W*0.74), (W*0.10, W*0.74)], fill=c)
    # 底座
    d.rounded_rectangle([W*0.04, W*0.72, W*0.96, W*0.86], radius=W*0.07, fill=c)
    # 铃舌
    d.ellipse([W*0.42, W*0.86, W*0.58, W*0.99], fill=c)
    return img


def ic_heart():
    """积分：心形（面性）"""
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.ellipse([W*0.06, W*0.16, W*0.50, W*0.60], fill=PINK)
    d.ellipse([W*0.50, W*0.16, W*0.94, W*0.60], fill=PINK)
    d.polygon([(W*0.08, W*0.44), (W*0.92, W*0.44), (W*0.50, W*0.90)], fill=PINK)
    return img


def ic_calendar():
    """每日签到：日历"""
    img, d = icon_base()
    c = BLUE
    round_rect(d, [W*0.14, W*0.20, W*0.86, W*0.88], radius=W*0.10, fill=c)
    d.rectangle([W*0.14, W*0.40, W*0.86, W*0.52], fill=WHITE)
    # 两个挂环
    d.rectangle([W*0.28, W*0.08, W*0.36, W*0.24], fill=c)
    d.rectangle([W*0.64, W*0.08, W*0.72, W*0.24], fill=c)
    # 格子
    for r in range(2):
        for cidx in range(3):
            x = W*(0.26 + cidx*0.18)
            y = W*(0.58 + r*0.15)
            d.rectangle([x, y, x+W*0.10, y+W*0.08], fill=WHITE)
    return img


def ic_gift():
    """积分商城：礼盒"""
    img, d = icon_base()
    c = ORANGE
    round_rect(d, [W*0.12, W*0.36, W*0.88, W*0.88], radius=W*0.08, fill=c)
    # 盖子
    round_rect(d, [W*0.06, W*0.22, W*0.94, W*0.40], radius=W*0.06, fill=c)
    # 丝带
    d.rectangle([W*0.44, W*0.22, W*0.56, W*0.88], fill=WHITE)
    # 蝴蝶结
    d.ellipse([W*0.26, W*0.06, W*0.50, W*0.26], fill=c)
    d.ellipse([W*0.50, W*0.06, W*0.74, W*0.26], fill=c)
    d.ellipse([W*0.44, W*0.08, W*0.56, W*0.22], fill=GREEN)
    return img


def ic_person():
    """头像占位"""
    img, d = icon_base()
    d.ellipse([W*0.30, W*0.16, W*0.70, W*0.56], fill=GREEN)
    d.pieslice([W*0.14, W*0.56, W*0.86, W*1.10], 180, 360, fill=GREEN)
    return img


ICONS = {
    'ic-team': ic_team,
    'ic-signup': ic_signup,
    'ic-scorecard': ic_scorecard,
    'ic-group': ic_group,
    'ic-key': ic_key,
    'ic-logout': ic_logout,
    'ic-edit': ic_edit,
    'ic-opinion': ic_opinion,
    'ic-contact': ic_contact,
    'ic-notice': ic_notice,
    'ic-heart': ic_heart,
    'ic-calendar': ic_calendar,
    'ic-gift': ic_gift,
    'ic-person': ic_person,
}

if __name__ == '__main__':
    for name, fn in ICONS.items():
        img = fn()
        p = save(img, name)
        print('生成', os.path.basename(p))
    print('全部完成：', len(ICONS), '个图标')
