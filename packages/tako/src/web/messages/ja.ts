import type { Dictionary } from "../i18n.js";

/** 日本語の文言。 */
export const ja: Dictionary = {
  "language.label": "言語",

  "status.connecting": "接続しています…",
  "status.connected": "tako v{version} に接続しています",
  "status.disconnected":
    "接続が切れました。tako を実行してサーバーを起動し直してください。",

  "nav.schedules": "定期実行",
  "main.empty": "セッションを始めるか、一覧から選んでください。",
  "main.loading": "読み込んでいます…",

  "newSession.title": "新しいセッション",
  "newSession.directory": "ディレクトリー",
  "newSession.prompt": "最初の発言（省略可）",
  "newSession.promptPlaceholder": "⌘ + Enter で始める",
  "newSession.start": "始める",

  "mode.label": "モード",
  "mode.settings": "設定に従う",
  "mode.unknown": "確かめています…",
  "mode.unsupported":
    "Claude Code は設定の {mode} モードで動いています。tako ではこのモードを選べません。ほかのモードを選ぶと切り替わります。",

  "sessions.title": "セッション",
  "sessions.none": "開いているセッションはありません。",
  "sessions.recent": "最近閉じた会話",
  "sessions.others": "ほかのセッション（{count}）",
  "sessions.filter": "題名かパスで絞り込む",
  "sessions.noMatch": "当てはまるセッションはありません。",

  "session.untitled": "無題",
  "session.idle": "待機中",
  "session.running": "実行中",
  "session.stopped": "停止",
  "session.waiting": "確認待ち",
  "session.branch": "枝",
  "session.close": "セッションを閉じる",

  "workspace.branch": "git: {branch}",
  "workspace.readme": "README: {title}",
  "workspace.entries": "{count} 項目",
  "workspace.unreadable": "このディレクトリーは読めません。",

  "branch.list": "この会話の枝",
  "branch.root": "元の会話",
  "branch.switcher": "枝",
  "branch.previous": "前の枝",
  "branch.next": "次の枝",

  "entry.branch": "ここから枝分かれ",
  "entry.imageAlt": "画像 {number}",

  "tool.running": "実行中",
  "tool.waiting": "確認待ち",
  "tool.done": "完了",
  "tool.failed": "失敗",
  "tool.denied": "拒否",
  "tool.input": "入力",
  "tool.output": "出力",

  "shell.running": "実行中",
  "shell.exited": "終了",
  "shell.exitedWith": "終了 {code}",
  "shell.stopped": "停止",
  "shell.pending": "次の発言と一緒に送ります",
  "shell.stop": "止める",

  "permission.label": "{tool} の許可",
  "permission.title": "Claude が {tool} を使おうとしています",
  "permission.description": "説明",
  "permission.command": "コマンド",
  "permission.path": "ファイル",
  "permission.content": "内容",
  "permission.oldString": "置き換え前",
  "permission.newString": "置き換え後",
  "permission.input": "入力",
  "permission.otherInput": "そのほかの入力",
  "permission.editLabel": "入力（JSON、⌘ + Enter で許可）",
  "permission.allow": "許可",
  "permission.allowEdited": "直して許可",
  "permission.deny": "拒否",
  "permission.edit": "入力を直す",
  "permission.cancelEdit": "直すのをやめる",
  "permission.stale":
    "答える前に tako が止まりました。セッションを再開すると、Claude がもう一度確認します。",

  "tasks.title": "裏で動いているタスク",
  "tasks.stop": "止める",

  "composer.message": "発言",
  "composer.placeholder":
    "Claude への発言、または ! で始めてシェルのコマンド（⌘ + Enter で送信）",
  "composer.placeholderStopped":
    "! で始めてシェルのコマンド（⌘ + Enter で実行）",
  "composer.placeholderWaiting":
    "代わりにしてほしいことを書く（⌘ + Enter で、この文を理由に拒否）",
  "composer.denyHint":
    "Claude が答えを待っています。いま送る発言は、確認を拒否して理由として Claude に伝わります。! のコマンドは、答えずに実行します。",
  "composer.stopped": "セッションは止まっています。",
  "composer.resume": "再開",
  "composer.mode": "モード",
  "composer.terminal": "ターミナル",
  "composer.interrupt": "中断",
  "composer.run": "実行",
  "composer.send": "送信",
  "composer.deny": "拒否して送信",
  "composer.images": "添えた画像",
  "composer.imageAlt": "添えた画像 {number}",
  "composer.removeImage": "画像 {number} を外す",

  "image.wrongType": "{name} は PNG、JPEG、GIF、WebP の画像ではありません。",
  "image.tooLarge": "{name} は {limit} MB を超えています。",
  "image.tooMany": "1 回の発言に添えられる画像は {limit} 枚までです。",

  "terminal.title": "ターミナル",
  "terminal.opening": "開いています…",
  "terminal.exited": "シェルが終了しました。",
  "terminal.close": "ターミナルを閉じる",

  "setup.missingClaude": "PATH に Claude Code（claude）が見つかりません。",
  "setup.unauthenticated": "Claude Code にサインインしていません。",
  "setup.howTo":
    "ターミナルで設定してください。Claude Code を入れて claude を実行し、サインインします。tako はその設定を使い、認証の情報を読んだり保存したりしません。",
  "setup.guide": "認証の案内",

  "schedule.intro":
    "tako は決めた時刻にセッションを始めます。許可の確認に tako は答えません。auto モードでは Claude Code が判断し、それ以外ではあなたが答えるまで回が待ちます。",
  "schedule.none": "予定はまだありません。",
  "schedule.addTitle": "予定を足す",
  "schedule.name": "名前",
  "schedule.directory": "ディレクトリー",
  "schedule.prompt": "指示",
  "schedule.frequency": "頻度",
  "schedule.interval": "N 分ごと",
  "schedule.daily": "毎日",
  "schedule.weekly": "毎週",
  "schedule.minutes": "分",
  "schedule.day": "曜日",
  "schedule.time": "時刻",
  "schedule.tools": "ツール（カンマ区切り、空なら既定のまま）",
  "schedule.add": "予定を足す",
  "schedule.fromPlugin": "{plugin} から",
  "schedule.next": "次は {time}",
  "schedule.off": "止めています",
  "schedule.on": "有効",
  "schedule.runNow": "今すぐ実行",
  "schedule.delete": "消す",
  "schedule.details": "指示・ツール・モード",
  "schedule.toolsValue": "ツール: {tools}",
  "schedule.toolsDefault": "既定",
  "schedule.modeValue": "モード: {mode}",

  "frequency.hours": "{hours} 時間ごと",
  "frequency.minutes": "{minutes} 分ごと",
  "frequency.daily": "毎日 {time}",
  "frequency.weekly": "毎週{day} {time}",

  "day.sunday": "日曜日",
  "day.monday": "月曜日",
  "day.tuesday": "火曜日",
  "day.wednesday": "水曜日",
  "day.thursday": "木曜日",
  "day.friday": "金曜日",
  "day.saturday": "土曜日",

  "run.running": "実行中",
  "run.waiting": "許可の確認待ち",
  "run.done": "完了",
  "run.failed": "失敗",
  "run.skipped": "飛ばした",
  "run.result": "結果",
  "run.answer": "答える",
  "run.openSession": "セッションを開く",
};
