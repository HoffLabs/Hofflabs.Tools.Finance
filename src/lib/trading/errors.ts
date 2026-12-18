export class TradingError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'TradingError'
    this.code = code
    this.status = status
  }
}

export function isTradingError(error: unknown): error is TradingError {
  return error instanceof TradingError
}
