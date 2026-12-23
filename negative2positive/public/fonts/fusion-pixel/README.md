# Fusion Pixel

フィルム枠の端文字（CJK）を描く 12px proportional 字体。アプリの UI には使わない
（UI の字体は `../studio/README.md`）。

- 配布元: https://github.com/TakWolf/fusion-pixel-font
- 固定リリース: 2026.09.01
- 配布 ZIP: fusion-pixel-font-12px-proportional-otf.woff2-v2026.09.01.zip
- ZIP SHA-256: 96a105bf90600c9f589629b7e9cf61ab4d498f1a9af33b6ac6f517d217a3393c
- ライセンス: OFL.txt、および LICENSES/ 内の構成フォントのライセンス。

原字体を改変せず、簡体字・繁体字・日本語・韓国語優先の四種類を同梱する。
WOFF2 本体は `negative2positive/src/assets/fonts/fusion-pixel/` に置き、Vite が
内容ハッシュ付きの `/assets/*-[hash].woff2`（immutable キャッシュ）として配信する。
このディレクトリにはライセンスと本 README のみを残す。
外部 CDN は使わず、Web・デスクトップの両方でローカル配信する。

端文字は 12px の原生グリッドで
字形を読み、従来の露光マスクで合成する。プレビューはロード完了後に再描画し、
単体・一括・コンタクトシートの書き出しは字体のロードを待つ。原字体にない
拡張漢字のみシステム字体へフォールバックする。従来の英数字 5×7 字形は維持する。
文字カバレッジは `scripts/inspect-native-pixel-font.py` で同梱 WOFF2 から再生成する。
