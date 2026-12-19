/*
 * EasyDesk suite settings — the ONE file to edit before you publish.
 *
 * Every app in the suite (hotel, clinic, ...) reads this file.
 * The fields marked PLACEHOLDER are empty on purpose. Fill in your own
 * details; nothing here was filled in for you.
 */
window.EASYDESK_CONFIG = {
  brand: 'EasyDesk',

  // Premium is optional. The free version keeps every business feature.
  premiumPriceUSD: 1,
  premiumPriceINR: 90, // approximate local price shown next to the USD price; change it any time

  // Owner's UPI ID (receiving). Leave '' to hide UPI.
  upiId: '9570637789@ibl',
  // Name shown in the buyer's UPI app.
  upiName: 'EasyDesk',

  // Owner's crypto receiving address(es). Leave the list empty to hide crypto.
  // Set "coin" to the exact coin and network this address accepts (for example 'SOL (Solana)'),
  // so buyers send on the right network.
  cryptoWallets: [
    { coin: 'Crypto wallet', address: '55wh76NKQ6b6FpEGhpz3unn9npzSNQFkqEbsnd3gZi3H' }
  ],

  // PLACEHOLDER: where buyers send their payment proof and device code
  // (an email address or a WhatsApp number). Leave '' to hide.
  contact: '',

  // PLACEHOLDER: a private phrase used to make unlock codes. Change it before you
  // sell anything, then use tools/keygen.html with the same phrase.
  // Note: this is an honor-system unlock. The source is open, so a technical
  // user could bypass it. Keep the price small and the free version complete.
  unlockSecret: 'CHANGE-THIS-SECRET-PHRASE',

  // Optional cloud sync. Off by default; no account is ever connected automatically.
  cloud: { enabled: false, provider: '' }
};
