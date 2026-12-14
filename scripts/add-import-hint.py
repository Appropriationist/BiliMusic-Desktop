"""
插入「核对版本」提醒按钮。

背景：自动匹配的导入条目，用户看不出是否匹配对了；要换只能右键或点省略号，
两条路都不显眼。这个按钮把「可能不准」这件事直接摆在行里，点一下打开更换弹窗。

只对 mode === 'automatic' 的条目显示：手动选的是用户自己的选择，不需要再问；
非导入的歌本来就是手选的。
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / 'src' / 'features' / 'library' / 'LibraryView.tsx'

ANCHOR = '                  {!selection.selecting && (\n                    <div className="library-track-actions">\n'

BLOCK = '''                      {/*
                        A matched-but-unverified import.

                        An automatic match is the app's guess: it picked an upload
                        because the title, artist and duration lined up, and most of
                        the time that is right. When it is wrong the row still looks
                        normal — nothing tells the user, and the only way to fix it is
                        to know that 「更换视频」 hides behind the ellipsis.

                        This says so in one icon and opens the replacement dialog
                        directly, skipping the menu step. Shown only for imports
                        matched automatically: a manual choice is the user's own and
                        does not need questioning, and a non-import track was picked by
                        hand in the first place.
                      */}
                      {entry?.mode === 'automatic' && (
                        <button
                          className="icon-action import-unverified"
                          onClick={() => setReplacement(entry)}
                          title="自动匹配的版本可能不准，点此核对"
                          aria-label={`核对「${playlistTrackTitle(track, entry?.song)}」匹配的版本`}
                        >
                          <CircleHelp size={17} />
                        </button>
                      )}
'''


def main() -> None:
    text = TARGET.read_text(encoding='utf-8')
    if 'import-unverified' in text:
        print('already applied')
        return
    if ANCHOR not in text:
        raise SystemExit('anchor not found')
    text = text.replace(ANCHOR, ANCHOR + BLOCK, 1)
    TARGET.write_text(text, encoding='utf-8')
    print('inserted')


if __name__ == '__main__':
    main()
