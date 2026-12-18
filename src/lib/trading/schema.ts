export const TRADING_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS trading_settings (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  starting_balance_micros TEXT NOT NULL,
  maker_fee_bps INTEGER NOT NULL,
  taker_fee_bps INTEGER NOT NULL,
  slippage_bps INTEGER NOT NULL,
  paper_enabled INTEGER NOT NULL DEFAULT 1,
  live_enabled INTEGER NOT NULL DEFAULT 0,
  live_armed INTEGER NOT NULL DEFAULT 0,
  ai_enabled INTEGER NOT NULL DEFAULT 0,
  ai_base_url TEXT,
  ai_model TEXT,
  ai_api_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trading_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('paper', 'live')),
  cash_micros TEXT NOT NULL,
  starting_balance_micros TEXT NOT NULL,
  realized_pnl_micros TEXT NOT NULL,
  total_fees_micros TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, mode)
);

CREATE TABLE IF NOT EXISTS trading_positions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('paper', 'live')),
  symbol TEXT NOT NULL,
  qty_micros TEXT NOT NULL,
  total_cost_micros TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, mode, symbol)
);

CREATE TABLE IF NOT EXISTS trading_orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('paper', 'live')),
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  order_type TEXT NOT NULL CHECK (order_type IN ('market', 'limit')),
  qty_micros TEXT NOT NULL,
  limit_price_micros TEXT,
  maker_fee_bps INTEGER NOT NULL,
  reserved_cost_micros TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'filled', 'cancelled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trading_fills (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES trading_orders(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('paper', 'live')),
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
  order_type TEXT NOT NULL CHECK (order_type IN ('market', 'limit')),
  liquidity TEXT NOT NULL CHECK (liquidity IN ('maker', 'taker')),
  qty_micros TEXT NOT NULL,
  fill_price_micros TEXT NOT NULL,
  gross_micros TEXT NOT NULL,
  fee_micros TEXT NOT NULL,
  fee_bps INTEGER NOT NULL,
  slippage_micros TEXT NOT NULL,
  slippage_bps INTEGER NOT NULL,
  net_micros TEXT NOT NULL,
  realized_pnl_micros TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_trading_accounts_user ON trading_accounts(user_id);
CREATE INDEX IF NOT EXISTS idx_trading_positions_user_mode ON trading_positions(user_id, mode);
CREATE INDEX IF NOT EXISTS idx_trading_orders_user_mode ON trading_orders(user_id, mode, status);
CREATE INDEX IF NOT EXISTS idx_trading_fills_user_mode ON trading_fills(user_id, mode, created_at);
`.trim()

export function splitSqlStatements(sqlText: string): string[] {
  return sqlText
    .split(';')
    .map(part => part.trim())
    .filter(part => part.length > 0)
}
