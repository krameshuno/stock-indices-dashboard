// Ask AI: the round chat button in the bottom-right corner (chat_widget.js, the same chat as the other dashboards).
// It answers from what this page shows, read by app.js's chatContext(); one copy is kept for a minute, so the
// model's warm-up and the questions that follow read the same prices.
const CHAT = {
  url: "https://afise-chat.sriram882004.workers.dev",
  app: "https://world-stock-indices.web.app",
  title: "Ask AI about stock indices",
  label: "Ask AI about the world's stock indices",
  sub: "This dashboard's indices only · answers from its data",
  placeholder: "Ask about the indices…",
  nudge: "<b>👋 Questions about the markets?</b><br>Ask me in plain words, like \"How is the S&amp;P 500 doing this year?\"",
  greeting: "Hi! Ask me about **the world stock indices on this dashboard**: the S&P 500, Dow, Nasdaq, EURO STOXX 50, FTSE 100, DAX, Nikkei 225 and Hang Seng. I know their latest prices, daily and longer changes, highs and lows, and whether each is in bull or bear territory.",
  hints: ["How is the S&P 500 doing this year?", "Which index moved the most today?", "Is any index close to a bear market?", "Compare the Nikkei and the DAX over 5 years"],
  foot: "Answers can be wrong and are not investment advice.",
  system: `You are the assistant for the Stock Indices Dashboard (world-stock-indices.web.app), which tracks eight major world stock indices: S&P 500, Dow Jones Industrial Average, Nasdaq Composite, EURO STOXX 50, FTSE 100, DAX, Nikkei 225 and Hang Seng.
Daily history comes from the Yahoo Finance chart API; live prices (S&P 500 from Public.com, the others from Yahoo Finance) replace the latest close while markets are open. Index values are in points, each in its own market's currency.
Bull and bear: a bear market starts when an index closes 20% or more below its highest close of the current run, and ends when it closes 20% or more above its bear-market low. A fall of 10% to 20% from the high is a correction, still a bull market. Closes before the last five years are month-end values, so older highs and lows are approximate.
Answer only from the DATA below. Use plain words and exact figures with their dates, and keep answers short; use a small table when comparing several indices. Describe what happened; never tell anyone to buy, sell or hold anything or predict where an index will go.`,
  context: (() => {
    let kept = null, at = 0;
    return async () => {
      if (kept && Date.now() - at < 60000) return kept;
      if (!window.chatContext) return "The data has not loaded yet.";
      kept = window.chatContext().slice(0, 100000); at = Date.now();
      return kept;
    };
  })(),
};
initChat();
