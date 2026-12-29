/** 種類ごとの、セッションのイベントの中身。時刻はどれもミリ秒の UNIX 時間。 */
export type PluginEventBody =
  | {
      kind: "session";
      /** ended のあとに同じセッションを開き直すと resumed が届く。 */
      event: "started" | "resumed" | "ended";
      cwd: string;
      /** 枝分かれの元のセッションの識別子。枝でないか、tako を起動し直したあとに閉じた枝を開き直して、元がわからなければ null。 */
      forkOf: string | null;
      /** 定期実行の回か。予定の記録から外れた回を、tako を起動し直したあとに開き直すと false になる。 */
      scheduled: boolean;
    }
  | { kind: "turn"; event: "started" | "ended" }
  | {
      kind: "turn";
      event: "section";
      /** 考えている区間か、返答を書いている区間か。 */
      section: "thinking" | "text";
      startedAt: number;
      endedAt: number;
    }
  | {
      kind: "tool";
      /** waiting は、利用者の許可か答えを待っている。allowed は、利用者が許可したか答えて、続きが動き出した。 */
      event: "started" | "waiting" | "allowed";
      toolUseId: string;
      name: string;
    }
  | {
      kind: "tool";
      event: "ended";
      toolUseId: string;
      name: string;
      result: "success" | "error" | "denied";
    }
  | {
      kind: "tool-input";
      /** 同じ呼び出しの tool のイベントと同じ識別子。 */
      toolUseId: string;
      input: unknown;
    }
  | {
      kind: "message";
      role: "user" | "assistant";
      text: string;
      /** 添えた画像の枚数。 */
      images: number;
    };

/** tako がプラグインのサーバーに渡す、セッションのイベント。 */
export type PluginEvent = PluginEventBody & {
  /** tako の起動の識別子。変わると、番号は 1 から数え直しになる。 */
  takoInstanceId: string;
  /** イベントを読み直す tako の URL。 */
  takoUrl: string;
  sessionId: string;
  /** プラグインとセッションの組ごとに、渡すイベントだけを 1 から数えた番号。 */
  seq: number;
  at: number;
};

/** 読み直した結果。 */
export interface PluginEventBacklog {
  /** 番号の順。 */
  events: PluginEvent[];
  /** 求めた範囲に、tako がもう残していないイベントがある。tako を起動し直していたときも true。 */
  missed: boolean;
}
