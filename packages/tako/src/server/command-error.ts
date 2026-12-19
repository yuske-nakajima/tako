/** 呼び出し元に理由を返してよい、操作の失敗。 */
export class CommandError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
