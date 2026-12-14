"""
收尾改名与云同步文案。

两件事：

1. 内置云服务（`CLOUD = ""`）在任何构建里都不可用。界面却把它列成可选项，
   选中后必然失败。用户会以为是网络问题而不是「这个功能没有服务器」。
   把它的名字改成如实的描述，并注明不可用。

2. WebDAV 是唯一真正可用的通道，数据在用户自己的网盘里，不需要我们运营服务。
   它的名字保持「坚果云 / WebDAV」，不改。

脚本用 Python 而不是 PowerShell，因为这个文件的中文在
PowerShell 里会被当成 OEM 码页读进来，替换时匹配不上。
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# 内置云：名字如实写，并标注暂不可用。它本来就连不上，不该冒充品牌服务。
REPLACEMENTS = [
    ('Vidless 云', '内置云（暂不可用）'),
    ('BiliMusic 云', '内置云（暂不可用）'),
]


def main() -> None:
    targets = [
        ROOT / 'src' / 'features' / 'sync' / 'SyncSettings.tsx',
        ROOT / 'src' / 'features' / 'sync' / 'SyncRecovery.tsx',
        ROOT / 'src' / 'features' / 'settings' / 'SettingsView.tsx',
        ROOT / 'src' / 'features' / 'settings' / 'ListeningStatistics.tsx',
    ]
    touched = 0
    for path in targets:
        if not path.exists():
            continue
        text = path.read_text(encoding='utf-8')
        original = text
        for old, new in REPLACEMENTS:
            text = text.replace(old, new)
        if text != original:
            path.write_text(text, encoding='utf-8')
            print(f'changed {path.relative_to(ROOT)}')
            touched += 1
    print(f'{touched} files changed')


if __name__ == '__main__':
    main()
