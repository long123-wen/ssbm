"""从 Feather Icons（真实矢量图标库）拉取小程序所需图标，转成 PNG。

Feather 24×24 viewBox、stroke-width 2、圆头圆角 —— 与用户参考图里的图标风格一致。
渲染方式：cairosvg 或 PIL 自绘 stroke。这里用 cairosvg（若不可用则回退）。
"""
import io
import os
import subprocess
import sys

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'miniprogram', 'assets', 'icons')
SVG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '.tmp', 'feather')
os.makedirs(OUT, exist_ok=True)
os.makedirs(SVG_DIR, exist_ok=True)

CDN = 'https://unpkg.com/feather-icons@4.29.0/dist/icons/{name}.svg'

# 业务映射：目标文件名 -> feather 图标名
ICONS = {
    'ic-team': 'users',
    'ic-signup': 'file-text',
    'ic-scorecard': 'clipboard',
    'ic-group': 'message-circle',
    'ic-key': 'key',
    'ic-logout': 'log-out',
    'ic-edit': 'edit-3',
    'ic-opinion': 'message-square',
    'ic-contact': 'phone',
    'ic-notice': 'bell',
    'ic-heart': 'heart',
    'ic-calendar': 'calendar',
    'ic-gift': 'gift',
    'ic-person': 'user',
    # 补充备用
    'ic-award': 'award',
    'ic-shield': 'shield',
    'ic-users-plus': 'user-plus',
    'ic-list': 'list',
    'ic-trophy': 'award',
}

COLOR = '#1FC794'


def fetch(name):
    path = os.path.join(SVG_DIR, name + '.svg')
    if os.path.exists(path) and os.path.getsize(path) > 50:
        return path
    url = CDN.format(name=name)
    try:
        r = subprocess.run(['curl', '-sL', '--max-time', '40', url, '-o', path],
                           capture_output=True, timeout=60)
        if r.returncode == 0 and os.path.exists(path) and os.path.getsize(path) > 50:
            return path
    except Exception as e:
        print('下载失败', name, e)
    return None


def render(svg_path, out_path, size=72, color=COLOR, stroke=1.9):
    """把 feather svg 渲染成指定颜色 PNG。优先 cairosvg，回退自绘。"""
    svg = io.open(svg_path, encoding='utf-8').read()
    # 替换颜色与线宽
    svg = svg.replace('stroke="currentColor"', 'stroke="%s"' % color)
    svg = svg.replace('stroke-width="2"', 'stroke-width="%s"' % stroke)
    try:
        import cairosvg
        cairosvg.svg2png(bytestring=svg.encode('utf-8'),
                         write_to=out_path,
                         output_width=size, output_height=size)
        return True
    except Exception:
        pass
    # 回退：纯 path 解析太复杂，改用 PIL 粗略绘制不可靠 —— 视为失败
    return False


def main():
    ok, fail = [], []
    for target, feather in ICONS.items():
        svg = fetch(feather)
        if not svg:
            fail.append((target, feather, '下载失败'))
            continue
        out = os.path.join(OUT, target + '.png')
        if render(svg, out):
            ok.append(target)
        else:
            fail.append((target, feather, '渲染失败(缺 cairosvg)'))
    print('成功 %d:' % len(ok), ', '.join(ok))
    if fail:
        print('失败 %d:' % len(fail))
        for t, f, why in fail:
            print('  ', t, '<-', f, why)
    return 0 if not fail else 1


if __name__ == '__main__':
    sys.exit(main())
