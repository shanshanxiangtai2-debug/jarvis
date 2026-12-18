# JARVIS（iPad用AIアシスタント）

## iPadで使うまで
1. このフォルダをHTTPSで公開する（例: GitHub Pages）。
2. iPadのSafariでそのURLを開き、共有ボタンから「ホーム画面に追加」を選ぶ。
3. 初回は設定画面が開くので、Claude APIキー（console.anthropic.com で発行）と呼び名を入れる。
4. リングをタップして話しかける。初回はマイクの許可を求められる。

## ファイル
- index.html: 画面と動作
- jarvis-core.js: AIへの依頼の組み立て（テスト: `node --test test/*.test.js`）
- sw.js / manifest.webmanifest / icon*: ホーム画面アプリ化用

## カレンダー連携（ショートカット2本が必要）
- 「ジャービス予定追加」: 入力（JSON: title, start, end, location。日時は "YYYY/MM/DD HH:MM"）から予定を作る
- 「ジャービス予定確認」: 入力（"YYYY/MM/DD"）の日の予定を読み上げる
