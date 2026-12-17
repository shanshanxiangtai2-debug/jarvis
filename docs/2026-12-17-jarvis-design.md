# iPad版ジャービス 設計（短）

## 目的
iPadに話しかけると、ジャービスのような執事口調で声で答えてくれる個人用AIアシスタント。

## 目標 / 非目標
- 目標: 音声入力→Claude→画面表示＋日本語読み上げ。光るリングUI。会話記憶(端末内)。
- 非目標(第1段階): カレンダー・ホーム機器操作(第2段階でショートカット連携)。
- アンチゴール: Mac/App Store必須になること。APIキーが外部に送られること(Anthropic以外)。

## アプローチ
- 採用: 単一HTMLのPWA。Safariの音声認識(webkitSpeechRecognition)＋speechSynthesis＋Claude API直接呼び出し(anthropic-dangerous-direct-browser-access)。
- 不採用: ネイティブアプリ(Mac必須)、ショートカットのみ(UI表現が作れない)、中継サーバー(運用が増える)。

## 決定事項
- 執事口調、呼び名は設定可能(既定「ボス」)。
- APIキー・会話履歴・設定はlocalStorageに保存。
- 認識非対応時はテキスト入力で代替。
