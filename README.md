# BTCtelegramBot
A Telegram bot for Bitcoin prices and network information.

Demo bot: [@TFCSupportBot](https://t.me/TFCSupportBot)

## Commands

| Command | What it does |
|---|---|
| `/start` | Greeting and list of commands |
| `/help` | Short description of the bot |
| `/btc` | BTC price from Coinbase (USD), Luno (ZAR) and VALR (ZAR) |
| `/spread` | Spread between Luno (converted to GBP) and Bitstamp. Indicative only |
| `/difficulty` | Current network difficulty |
| `/tx <txid>` | Number of confirmations for a transaction, from mempool.space |
| `/prompt <text>` | Ask OpenAI. Approved users only |

## Tests

`npm test` runs the tests. Telegram, the database and HTTP requests are faked, so no tokens or network access are needed.

## Setup
Requires Node.js 18 or later.

1. `cp .env.example .env` and fill in your own values. **Never commit `.env`.**
2. `npm install`
3. `node app.js`

| Variable | Required | Purpose |
|---|---|---|
| `TOKEN` | Yes | Bot token from @BotFather |
| `MONGO_URI` | No | MongoDB message log. Defaults to `mongodb://localhost/botlog` |
| `OPENAI_API_KEY` | For `/prompt` | OpenAI API key |
| `ALLOWED_USER_IDS` | For `/prompt` | Comma-separated Telegram user IDs. If empty, nobody can use it |
| `OPENAI_MODEL` | No | Defaults to `gpt-4o-mini` |
| `PORT` | No | If set, answers health checks on this port |

If a database is connected, the bot stores the sender's name and user ID, the chat ID and the message text for commands.

## Deploying on Render
As a Web Service, set the variables above in the Environment tab. Render provides `PORT`, so the health check starts automatically.

## Security note
An earlier bot token was exposed in this repo's git history and has been revoked.
If you fork this repo, create your own token with @BotFather.
