# Build a new EasyDesk app (clinic, dental, salon, gym…)

Every EasyDesk app = the shared engine in `docs/core` + one folder with its own screens.

## 1. Copy the hotel folder

```
docs/hotel  →  docs/clinic
```

Change `index.html` (title, description) and `manifest.webmanifest` (name), and bump `VERSION` in `sw.js`.

## 2. Describe the app in `app.js`

```js
ED.boot({
  id: 'clinic',                 // storage name; must be unique per app
  name: 'EasyDesk Clinic', icon: '🏥',
  collections: ['patients', 'appointments', 'visits', 'expenses', 'staff'],
  defaults: { name: '', currency: '₹' /* your settings */ },
  topAction: { label: '+ Appointment', onClick: () => appointmentForm() },
  modules: [
    { id: 'dashboard', label: 'Dashboard', icon: '📊', section: 'Front desk', render: dashboard },
    { id: 'patients',  label: 'Patients',  icon: '👥', section: 'Front desk', render: patients },
    { id: 'reports',   label: 'Reports',   icon: '📈', section: 'Manage', ownerOnly: true, render: reports }
  ],
  setupForm: { html: () => ED.form([...]), save: (el, demo) => {} },
  sample: () => { /* push demo rows into ED.data.* */ },
  search: (q) => [ /* {type, title, sub, open} */ ],
  exports: [ { label: 'Patients', run: () => ED.csv('patients', cols, ED.data.patients) } ],
  help: [ { q: 'First steps', a: '...' } ]
});
```

Each `render(container)` draws a page. The engine adds Backup & Data, Security & Look, Premium and Help pages for you, plus PIN lock, owner/staff roles, automatic backups, search and printing.

## 3. Helpers you get for free

| Helper | What it does |
|---|---|
| `ED.data` / `ED.save()` | All app data; call `save()` after a change (stored in IndexedDB, auto-backed up) |
| `ED.form(fields, values)` / `ED.readForm(el)` | Build and read forms |
| `ED.table(cols, rows, opts)` / `ED.bindRows` | Tables with clickable rows and totals |
| `ED.modal({...})`, `ED.confirm()`, `ED.toast()` | Dialogs and messages |
| `ED.print(html)` with `ED.docLogo()` / `ED.docFooter()` | Printable invoices and reports |
| `ED.csv(name, cols, rows)` | Excel export |
| `ED.money`, `ED.today`, `ED.addDays`, `ED.diffDays`, `ED.fmtDate` | Formatting and dates |
| `ED.bars(items)`, `ED.hbar(v, max)` | Simple charts |

## 4. Build the Windows .exe

```
cd desktop
EASYDESK_APP=clinic npx electron-builder --win nsis portable --x64 -c.productName="EasyDesk Clinic" -c.appId=io.easydesk.clinic
```

Add a job for it in `.github/workflows/windows-exe.yml` (copy the `hotel` job, set `EASYDESK_APP`).
