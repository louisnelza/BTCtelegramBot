require('dotenv').config();
const { createServer } = require('http');
const axios = require('axios');
const db = require('./db');
const OpenAI = require('openai');

const http = axios.create({ timeout: 10000 });

// Only these Telegram user IDs may use /prompt (it spends your OpenAI credit)
const allowedUsers = new Set(
  (process.env.ALLOWED_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
);
const openAI = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

function registerHandlers(api, ai = openAI) {
  // Log each command and make sure one failed request cannot crash the bot
  function command(regex, handler) {
    api.onText(regex, async (msg, match) => {
      try {
        await db.addLog(
          { name: msg.from.first_name, id: msg.from.id },
          { chat_id: msg.chat.id, id: msg.message_id, text: msg.text }
        );
        await handler(msg, match);
      } catch (err) {
        // Log the message only: full error objects can contain API keys
        console.error(`Command ${regex} failed: ${err.message}`);
        try {
          await api.sendMessage(msg.from.id, 'Sorry, something went wrong. Please try again later.');
        } catch (sendErr) {
          console.error(`Could not send error reply: ${sendErr.message}`);
        }
      }
    });
  }

  command(/\/help/, async msg => {
    await api.sendMessage(msg.from.id, "I can help you in getting the latest information about bitcoin (BTC).");
  });

  command(/\/start/, async msg => {
    await api.sendMessage(msg.from.id, "Hello " + msg.from.first_name + ". They call me BTC Support Bot. " +
      "I can help you in getting the latest information about bitcoin (BTC). " +
      "To help you, here are a few commands.\n/start\n/help\n/btc\n/spread\n/difficulty\n/tx txid\n/prompt text (approved users only)");
  });

  command(/\/difficulty/, async msg => {
    const response = await http.get('https://blockchain.info/q/getdifficulty');
    await api.sendMessage(msg.from.id, "The difficulty is: " + response.data);
  });

  command(/\/tx (.+)/, async (msg, match) => {
    const txid = match[1].trim();
    if (!/^[0-9a-fA-F]{64}$/.test(txid)) {
      await api.sendMessage(msg.from.id, "That is not a valid transaction ID (64 hex characters).");
      return;
    }
    // Not /tx/{id}/status: that reports unknown transactions as merely unconfirmed
    let tx;
    try {
      tx = (await http.get(`https://mempool.space/api/tx/${txid}`)).data;
    } catch (err) {
      if (err.response?.status !== 404) throw err;
      await api.sendMessage(msg.from.id, "Transaction not found.");
      return;
    }
    let confirmations = 0;
    if (tx.status.confirmed) {
      const tip = Number((await http.get('https://mempool.space/api/blocks/tip/height')).data);
      confirmations = tip - tx.status.block_height + 1;
      if (!Number.isInteger(confirmations)) throw new Error('Unexpected block height data');
    }
    await api.sendMessage(msg.from.id, "The transaction has: " + confirmations + " confirmations.");
  });

  command(/\/btc/, async msg => {
    // Each source is independent, so one being down does not hide the others
    const sources = [
      ['Coinbase', 'https://api.coinbase.com/v2/prices/BTC-USD/spot', d => '$' + Number(d.data.amount).toFixed(0)],
      ['Luno', 'https://api.mybitx.com/api/1/ticker?pair=XBTZAR', d => 'R' + parseInt(d.last_trade, 10)],
      ['VALR', 'https://api.valr.com/v1/public/BTCZAR/marketsummary', d => 'R' + parseInt(d.lastTradedPrice, 10)],
    ];
    await Promise.all(sources.map(async ([name, url, format]) => {
      let text;
      try {
        const response = await http.get(url);
        text = `The ${name} rate is: ${format(response.data)}`;
      } catch (err) {
        console.error(`${name} rate failed: ${err.message}`);
        text = `The ${name} rate is unavailable right now.`;
      }
      await api.sendMessage(msg.from.id, text);
    }));
  });

  command(/\/spread/, async msg => {
    // Name the failing source in the logs
    async function get(name, url) {
      try {
        return (await http.get(url)).data;
      } catch (err) {
        throw new Error(`${name} request failed: ${err.message}`);
      }
    }
    const [a, b, c] = await Promise.all([
      get('Bitstamp', 'https://www.bitstamp.net/api/v2/ticker/btcgbp/'),
      get('Luno', 'https://api.mybitx.com/api/1/ticker?pair=XBTZAR'),
      get('Coinbase GBP/ZAR', 'https://api.coinbase.com/v2/exchange-rates?currency=GBP'),
    ]);
    const bitstamp = parseInt(a.last, 10);
    const lunoGBP = parseInt(b.last_trade, 10) / Number(c.data.rates.ZAR);
    const spread = (lunoGBP - bitstamp) / lunoGBP * 100;
    if (!Number.isFinite(spread)) throw new Error('Unexpected price data');
    await api.sendMessage(msg.from.id, `The Bitstamp price is: £${bitstamp}`);
    await api.sendMessage(msg.from.id, `The Luno price in GBP: £${lunoGBP.toFixed(2)}`);
    await api.sendMessage(msg.from.id, `The spread is: ${spread.toFixed(2)}%`);
  });

  command(/\/prompt (.+)/, async (msg, match) => {
    if (!allowedUsers.has(String(msg.from.id))) {
      await api.sendMessage(msg.chat.id, "Sorry, you are not allowed to use /prompt.");
      return;
    }
    if (!ai) {
      await api.sendMessage(msg.chat.id, "/prompt is not configured.");
      return;
    }
    const completion = await ai.chat.completions.create({
      model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
      messages: [{ role: 'user', content: match[1] }],
      max_completion_tokens: 256,
    });
    await api.sendMessage(msg.chat.id, completion.choices[0].message.content || 'No response.');
  });
}

// Hosts such as Render web services fail the deploy unless a port is open.
// The bot itself polls Telegram, so this only answers health checks.
function startHealthServer(port) {
  return createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('OK');
  }).listen(port, '0.0.0.0', () => console.log(`Health check listening on port ${port}`));
}

async function main() {
  const token = process.env.TOKEN;
  if (!token) {
    console.error('Missing TOKEN. Copy .env.example to .env and set your Telegram bot token.');
    process.exit(1);
  }
  if (process.env.PORT) startHealthServer(process.env.PORT);
  // node-telegram-bot-api is ESM-only, so it cannot be loaded with require()
  const { default: TelegramBot } = await import('node-telegram-bot-api');
  registerHandlers(new TelegramBot(token, { polling: true }));
  console.log("BTC Support Bot has started. Start conversations in your Telegram.");
}

if (require.main === module) {
  main().catch(err => {
    console.error(`Bot failed to start: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { registerHandlers };
