/** クライアント・ブラウザ直呼び出しで共通に使うエラー型。 */
export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code = 'error') {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}
