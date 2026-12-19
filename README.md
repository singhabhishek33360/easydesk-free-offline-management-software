<div align="center">

# 🏨 EasyDesk — Free Offline Business Management Software for Windows

**Free hotel management software that works offline.** Bookings, room calendar, check-in/check-out, guest records, GST/tax invoices, housekeeping, expenses, staff and profit reports — in one simple Windows app. Your data stays on your own computer.

[**⬇ Download for Windows (installer)**](https://github.com/singhabhishek33360/easydesk-free-offline-management-software/releases/latest/download/EasyDesk-Hotel-Setup.exe) &nbsp;·&nbsp; [**⬇ Portable .exe (no install)**](https://github.com/singhabhishek33360/easydesk-free-offline-management-software/releases/latest/download/EasyDesk-Hotel-Portable.exe) &nbsp;·&nbsp; [All releases](https://github.com/singhabhishek33360/easydesk-free-offline-management-software/releases)

![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows) ![Offline](https://img.shields.io/badge/works-100%25%20offline-16a34a) ![Price](https://img.shields.io/badge/price-free-2563eb) ![License](https://img.shields.io/badge/license-MIT-black)

</div>

---

## Why EasyDesk?

Most hotel software (PMS) costs a monthly fee, needs the internet, and is hard for new staff to learn. Reviews of popular tools on G2 and Capterra keep praising the same things — a clear room calendar, live housekeeping status, one guest record, easy invoices — and keep complaining about the same things: monthly cost for small guest houses, slow screens, confusing reports and sign-in problems.

EasyDesk keeps the loved parts and drops the pain:

| | EasyDesk | Typical cloud PMS |
|---|---|---|
| Price | **Free forever** (optional $1 thank-you) | Monthly subscription |
| Internet needed | **No** | Yes |
| Where data is stored | **Your computer** + automatic backup folder you choose | Vendor's server |
| Sign-in / account | **None** | Required |
| Learning time | Minutes | Hours to days |

## ✨ Features — EasyDesk Hotel

**Front desk**
- 📊 **Dashboard** — occupancy %, arrivals and departures today, rooms free tonight, money collected, pending balances, overdue check-outs and no-shows.
- 🗓 **Room calendar (tape chart)** — every room for 7, 14 or 30 days. Click an empty cell to book; colour bars for reserved / checked-in / checked-out; a dot shows unpaid balance.
- 📒 **Bookings** — auto-filled dates, nights and room rate, live total with tax, advance payment, discount, booking source (walk-in, phone, Booking.com, MakeMyTrip, Goibibo, Agoda, Airbnb, OYO…), OTA reference.
- 🚫 **No double bookings** — only free rooms are offered for the chosen dates.
- 🔑 **One-click check-in / check-out** — early or late check-out bills the real nights, asks about any balance, creates the invoice number and marks the room dirty for housekeeping.
- 👥 **Guest records** — returning guests are found by name or phone and their details fill in; stay history, total spend, VIP and blacklist flags, ID proof (Aadhaar, passport…). Editing a guest never changes past bills.
- 🧹 **Housekeeping board** — clean / dirty / inspected / out-of-order, one tap to change, printable list.
- 🧾 **Folio and billing** — one-tap extras (breakfast, laundry, extra bed, pickup…), part payments by cash, UPI, card or bank, printable **tax invoice** (optional CGST + SGST split) and **guest registration card**.

**Owner tools**
- 🛏 Room types and rates, add 10–500 rooms in one go.
- 💸 Expenses by category with totals and charts.
- 🧑‍💼 Staff list, salaries (one click records the salary as an expense), daily attendance (present / absent / leave).
- 📈 Reports for any date range: money collected, expenses, cash profit, **occupancy, ADR, RevPAR**, payments by method, stays by source, invoice/tax register, printable **day-end report**.
- ⚙ Tax rules: none, one rate, or two-slab (e.g. GST by room price), prices including or excluding tax.
- 📤 Export any list to Excel (CSV).

**Safety and access**
- 🔐 **Owner PIN and staff PIN** — staff can run the front desk but can't see money reports, expenses or settings.
- 💾 **Automatic backup** — the Windows app saves your data to `Documents\EasyDesk Hotel Data` on every change, plus a daily copy (last 60 days). Choose any other folder in **Backup & Data**. Pick a folder inside **OneDrive / Google Drive / Dropbox** and you also get a cloud copy, with no extra account.
- ⬆ Restore from a backup file at any time.
- 🌙 Light and dark theme.

## ⬇ Install on Windows

1. Download **[EasyDesk-Hotel-Setup.exe](https://github.com/singhabhishek33360/easydesk-free-offline-management-software/releases/latest/download/EasyDesk-Hotel-Setup.exe)** (or the portable version if you don't want to install).
2. Windows may show *“Windows protected your PC”* because the app is not code-signed yet. Click **More info → Run anyway**.
3. Enter your hotel name and number of rooms, or press **Explore with sample data** to try it first.

Works on Windows 10 and 11 (64-bit). No internet needed after download.

> The `.exe` files are built automatically by GitHub Actions from this source code on every update (see the **Actions** tab), so anyone can check what's inside.

## ⭐ Premium (optional, $1)

Everything you need to run the business is free. Premium is a one-time **$1 (about ₹90)** thank-you that adds your logo on invoices, removes the “Made with EasyDesk” line from printouts and unlocks five accent colours.

Pay by **UPI** (QR code in the app) or **crypto**, then send the payment proof and the device code shown on the app's Premium page to get an unlock code. Unlock is honor-system: the app is open source, so it is kept cheap on purpose.

## 🧩 One engine, many apps

EasyDesk is built so the same engine can power many kinds of business software. The shared part (storage, backups, PIN lock, premium, printing, reports UI) lives in `docs/core`; each app is one folder with its own screens.

| App | Status |
|---|---|
| 🏨 **EasyDesk Hotel** — hotels, guest houses, lodges, homestays, PGs | ✅ Available |
| 🏥 Clinic management | Planned |
| 🦷 Dental clinic management | Planned |
| 💊 Pharmacy / medical store | Planned |
| 🏫 School & coaching institute | Planned |
| 🍽 Restaurant & café | Planned |
| 🏋 Gym & fitness | Planned |
| 🛒 Retail shop & inventory | Planned |
| 💇 Salon & spa | Planned |
| 🏢 Rental property & PG | Planned |

See [TEMPLATE.md](TEMPLATE.md) to build a new app on the same engine.

## 🛠 For developers

```
docs/core/      shared engine: core.js, core.css, config.js (premium + payment settings), qrcode.js
docs/hotel/     EasyDesk Hotel app (index.html + app.js) — also runs in any modern browser
desktop/        Electron wrapper that turns an app into a Windows .exe with auto-backup
tools/          keygen.html — owner tool that makes premium unlock codes
.github/        GitHub Actions: builds the Windows installer + portable .exe and publishes a release
```

Run the desktop app locally:

```
cd desktop
npm install
npm start            # opens EasyDesk Hotel
npm run dist:hotel   # builds the .exe files into desktop/dist (needs Windows, or Linux with Wine for the installer)
```

Tech: plain HTML, CSS and JavaScript (no framework), IndexedDB for storage, Electron for Windows. No tracking, no ads, no network calls.

## 🔒 Privacy

EasyDesk never uploads your data. There is no account, no server and no analytics. A cloud-sync option is planned as an **opt-in** feature only.

## License

MIT — free for personal and commercial use.

---

<sub>Keywords: free hotel management software, offline hotel software for Windows, hotel PMS free download, hotel billing software with GST, lodge management software, guest house software, homestay management, hotel booking software, front desk software, hotel invoice software, room booking system, open source hotel management system.</sub>
